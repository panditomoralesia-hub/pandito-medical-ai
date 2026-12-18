/**
 * Inés 2.1 — orquestador + writer: regresiones focalizadas.
 * Sin red ni PII: puertos dobles en memoria, datos sintéticos.
 * Cubre: servicio único sin auto-adoptar ante consulta sin match,
 * folio corregido que reemplaza, limpieza de contexto terminal,
 * elección de horario stale/pasado sin reverificar sola, y writer
 * con emoción/tono, sin prometer apartado y cancelación con datos.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  CognitiveDecisionSchema, SemanticFrameSchema, emptyCognitiveMemory,
  type CognitiveDecision, type CognitiveFacts, type CognitiveMemory,
  type OfferedSlotRef, type SemanticFrame,
} from '../shared/cognitive/schema';
import {
  runCognitiveTurn, type CognitivePorts,
} from '../worker/cognitive/orchestrator';
import { createMemoryCognitiveStore } from '../worker/cognitive/store';
import {
  repairCognitiveReply, writeCognitiveReply, type CatalogService,
} from '../worker/cognitive/writer';

/* ---------- fábricas sintéticas ---------- */

type FrameOverrides = Partial<Omit<SemanticFrame,
  'consent' | 'emotion' | 'ambiguity' | 'entities'>> & {
  consent?: Partial<SemanticFrame['consent']>;
  emotion?: Partial<SemanticFrame['emotion']>;
  ambiguity?: Partial<SemanticFrame['ambiguity']>;
  entities?: Partial<SemanticFrame['entities']>;
};

function frame(overrides: FrameOverrides = {}): SemanticFrame {
  const base: SemanticFrame = {
    version: 1,
    primaryIntent: 'book',
    secondaryIntents: [],
    speechAct: 'request',
    polarity: 'affirmative',
    consent: { scope: 'none', strength: 'none', target: null },
    emotion: { label: 'neutral', intensity: 0, repeatedFrustration: false },
    ambiguity: { level: 'none', reasons: [], needsClarification: false },
    changeOfMind: false,
    refersToPreviousOffer: false,
    entities: {
      serviceQuery: null, dateText: null, timeText: null,
      slotReference: 'none', slotOrdinal: null, appointmentCode: null,
      dataFieldsPresent: [],
    },
    meaningSummary: 'Turno sintético 2.1.',
    confidence: 0.92,
  };
  return SemanticFrameSchema.parse({
    ...base, ...overrides,
    consent: { ...base.consent, ...overrides.consent },
    emotion: { ...base.emotion, ...overrides.emotion },
    ambiguity: { ...base.ambiguity, ...overrides.ambiguity },
    entities: { ...base.entities, ...overrides.entities },
  });
}

const CATALOG: CatalogService[] = [{
  id: 'svc-chequeo', name: 'Chequeo completo', priceLabel: '$1,200',
  durationMinutes: 40,
}];

const inHours = (hours: number) =>
  new Date(Date.now() + hours * 3_600_000).toISOString();
const agoMinutes = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

function slotRef(startAt: string, label = 'viernes 4:40 pm'): OfferedSlotRef {
  return { startAt, label, serviceId: 'svc-chequeo' };
}

function completeFacts(
  overrides: Partial<CognitiveFacts> = {},
): CognitiveFacts {
  const slot = inHours(48);
  return {
    serviceId: 'svc-chequeo', serviceName: 'Chequeo completo',
    slotStartAt: slot, slotLabel: 'viernes 4:40 pm',
    availabilityVerifiedAt: new Date().toISOString(),
    namePresent: true, phonePresent: true, emailPresent: true,
    coverage: 'particular', visitType: 'primera_vez',
    privacyConfirmedForSlot: slot,
    ...overrides,
  };
}

function literalDecision(
  overrides: Partial<CognitiveDecision> = {},
): CognitiveDecision {
  return CognitiveDecisionSchema.parse({
    version: 1, state: 'collecting', action: 'ask_email',
    execution: { kind: 'none', authorized: false, target: null },
    replyPlan: {
      goal: 'Pedir el dato faltante', tone: 'warm', askField: 'email',
      explanationVariant: 0, mustNotInsist: false,
    },
    reasonCodes: ['test'],
    ...overrides,
  });
}

interface Harness {
  ports: CognitivePorts;
  store: ReturnType<typeof createMemoryCognitiveStore>;
  execute: ReturnType<typeof vi.fn>;
  readAvailability: ReturnType<typeof vi.fn>;
  setFrame: (next: SemanticFrame) => void;
  seed: (memory: Partial<CognitiveMemory>) => Promise<void>;
  memory: () => CognitiveMemory;
  turn: (text?: string) => ReturnType<typeof runCognitiveTurn>;
}

function harness(options: {
  catalog?: CatalogService[];
  availability?: OfferedSlotRef[];
} = {}): Harness {
  const store = createMemoryCognitiveStore();
  let currentFrame = frame();
  const execute = vi.fn(async (
    decision: CognitiveDecision, _frame: SemanticFrame,
    _facts: CognitiveFacts,
  ) => ({
    kind: decision.execution.kind, ok: true,
    appointmentCode: decision.execution.kind === 'book'
      ? 'NUEVO-1' : undefined,
  }));
  const readAvailability = vi.fn(async () => options.availability ?? []);
  const ports: CognitivePorts = {
    interpret: async () => currentFrame,
    store,
    readCatalog: async () => options.catalog ?? CATALOG,
    readAvailability,
    execute,
    // Hechos desde la memoria guardada: así la limpieza terminal
    // se observa tal como la vería el siguiente turno.
    loadFacts: async (memory) => ({ ...memory.facts }),
  };
  return {
    ports, store, execute, readAvailability,
    setFrame: (next) => { currentFrame = next; },
    seed: async (memory) => {
      await store.save('tenant-1', 'conv-1', {
        ...emptyCognitiveMemory(), ...memory,
        facts: memory.facts ?? emptyCognitiveMemory().facts,
      }, null, { intent: 'book', action: 'ask_date', outcome: 'replied' });
    },
    memory: () => store.rows.get('tenant-1:conv-1')!.memory,
    turn: (text = 'mensaje sintético') => runCognitiveTurn(ports, {
      tenantId: 'tenant-1', conversationId: 'conv-1', text,
      history: [], todayLabel: 'día sintético', mode: 'on',
    }),
  };
}

/* ---------- servicio único sin match ---------- */

describe('2.1 servicio único: no auto-adoptar si la consulta no matchea', () => {
  it('pide un servicio fuera de catálogo: pregunta y no adopta el único activo', async () => {
    const h = harness();
    h.setFrame(frame({ entities: { serviceQuery: 'ultrasonido solo' } }));
    const result = await h.turn('Quiero agendar un ultrasonido solo');
    expect(result.decision?.action).toBe('ask_service');
    expect(h.memory().facts.serviceId).toBeUndefined();
    expect(result.reply).toMatch(/no me aparece activo|no tengo confirmado/i);
    expect(result.reply).toContain('Chequeo completo');
    expect(result.reply).toMatch(/quiere ese|le sirve ese|empezamos con ese/i);
    expect(h.execute).not.toHaveBeenCalled();
  });

  it('con servicio y horario ya elegidos, pedir otro fuera de catálogo limpia ambos', async () => {
    const h = harness();
    const facts = completeFacts();
    await h.seed({
      state: 'awaiting_confirmation',
      pendingAction: 'ask_final_confirmation',
      facts,
      offeredSlots: [slotRef(facts.slotStartAt!)],
    });
    h.setFrame(frame({ entities: { serviceQuery: 'biopsia' } }));
    const result = await h.turn('Mejor quiero agendar una biopsia');
    expect(result.decision?.action).toBe('ask_service');
    expect(h.memory().facts.serviceId).toBeUndefined();
    expect(h.memory().facts.slotStartAt).toBeUndefined();
    expect(h.memory().facts.privacyConfirmedForSlot).toBeUndefined();
    expect(h.memory().offeredSlots).toEqual([]);
  });

  it('sin nombrar servicio sí adopta el único activo y pide fecha', async () => {
    const h = harness();
    h.setFrame(frame());
    const result = await h.turn('Quiero agendar una cita');
    expect(result.decision?.action).toBe('ask_date');
    expect(h.memory().facts.serviceId).toBe('svc-chequeo');
  });

  it('writer: precio de servicio sin match aclara y ofrece el activo como opción', () => {
    const reply = writeCognitiveReply({
      frame: frame({
        primaryIntent: 'price_info', speechAct: 'question',
        entities: { serviceQuery: 'ultrasonido solo' },
      }),
      decision: literalDecision({
        action: 'answer_from_catalog', state: 'informing',
      }),
      facts: completeFacts(),
      outcome: { kind: 'read_catalog', ok: true, catalog: CATALOG },
    });
    expect(reply).toMatch(/no me aparece activo|no tengo confirmado|no aparece/i);
    expect(reply).toContain('Chequeo completo: $1,200');
    expect(reply).toMatch(/quiere ese servicio activo/i);
  });
});

/* ---------- folio corregido ---------- */

describe('2.1 folio corregido reemplaza al anterior', () => {
  it('corrección sobre confirmación pendiente: repregunta con el folio nuevo, no cancela el viejo', async () => {
    const h = harness();
    await h.seed({
      state: 'awaiting_confirmation',
      pendingAction: 'ask_cancel_confirmation',
      facts: completeFacts({ appointmentCode: 'VIEJO-9' }),
    });
    h.setFrame(frame({
      primaryIntent: 'cancel', speechAct: 'correction', changeOfMind: true,
      consent: { scope: 'cancel', strength: 'unequivocal' },
      entities: { appointmentCode: 'NUEVO-7' },
    }));
    const result = await h.turn('Sí, pero el folio correcto es NUEVO-7');
    expect(result.decision?.action).toBe('ask_cancel_confirmation');
    expect(h.execute).not.toHaveBeenCalled();
    expect(result.reply).toContain('NUEVO-7');
    expect(result.reply).not.toContain('VIEJO-9');
    expect(h.memory().facts.appointmentCode).toBe('NUEVO-7');
    // Datos de la cita del folio viejo no se presentan como del nuevo.
    expect(h.memory().facts.slotStartAt).toBeUndefined();
    expect(h.memory().facts.serviceName).toBeUndefined();

    // El sí siguiente cancela el folio corregido, no el anterior.
    h.setFrame(frame({
      primaryIntent: 'confirm', speechAct: 'acceptance',
      consent: { scope: 'cancel', strength: 'unequivocal' },
    }));
    const confirmed = await h.turn('Sí, confirmo');
    expect(confirmed.decision?.action).toBe('execute_cancel');
    expect(h.execute).toHaveBeenCalledTimes(1);
    expect(h.execute.mock.calls[0]?.[2].appointmentCode).toBe('NUEVO-7');
    expect(confirmed.reply).toContain('NUEVO-7');
  });

  it('folio nuevo sin confirmación pendiente reemplaza y se confirma ese', async () => {
    const h = harness();
    await h.seed({
      facts: {
        namePresent: false, phonePresent: false, emailPresent: false,
        appointmentCode: 'VIEJO-9',
      },
    });
    h.setFrame(frame({
      primaryIntent: 'cancel',
      entities: { appointmentCode: 'NUEVO-7' },
    }));
    const result = await h.turn('Quiero cancelar la cita NUEVO-7');
    expect(result.decision?.action).toBe('ask_cancel_confirmation');
    expect(result.reply).toContain('con folio NUEVO-7');
    expect(h.memory().facts.appointmentCode).toBe('NUEVO-7');
  });
});

/* ---------- contexto terminal ---------- */

describe('2.1 limpieza de contexto terminal', () => {
  it('tras registrar, el siguiente turno no resucita servicio/horario/privacidad', async () => {
    const h = harness();
    const facts = completeFacts();
    await h.seed({
      state: 'awaiting_confirmation',
      pendingAction: 'ask_final_confirmation',
      facts,
      offeredSlots: [slotRef(facts.slotStartAt!)],
    });
    h.setFrame(frame({
      primaryIntent: 'confirm', speechAct: 'acceptance',
      consent: { scope: 'book', strength: 'unequivocal' },
    }));
    const booked = await h.turn('Sí, confirmo');
    expect(booked.decision?.action).toBe('execute_booking');
    expect(h.memory().offeredSlots).toEqual([]);

    // «Quiero otra cita»: empieza de cero en servicio/horario (el
    // único activo se adopta de nuevo, pero sin horario ni privacidad
    // de la cita ya registrada) y no vuelve a ejecutar sola.
    h.setFrame(frame());
    const again = await h.turn('Quiero otra cita');
    expect(again.decision?.action).toBe('ask_date');
    expect(h.memory().facts.slotStartAt).toBeUndefined();
    expect(h.memory().facts.privacyConfirmedForSlot).toBeUndefined();
    expect(h.execute).toHaveBeenCalledTimes(1);
    // Datos ya dados no se repreguntan.
    expect(h.memory().facts.namePresent).toBe(true);
    expect(h.memory().facts.emailPresent).toBe(true);
  });

  it('tras cancelar, otro «cancela mi cita» sin folio pide el blanco, no reusa el folio', async () => {
    const h = harness();
    await h.seed({
      state: 'awaiting_confirmation',
      pendingAction: 'ask_cancel_confirmation',
      facts: completeFacts({ appointmentCode: 'ABC-1' }),
    });
    h.setFrame(frame({
      primaryIntent: 'confirm', speechAct: 'acceptance',
      consent: { scope: 'cancel', strength: 'unequivocal' },
    }));
    const cancelled = await h.turn('Sí, cancela');
    expect(cancelled.decision?.action).toBe('execute_cancel');
    expect(h.execute).toHaveBeenCalledTimes(1);

    h.setFrame(frame({ primaryIntent: 'cancel' }));
    const again = await h.turn('Cancela mi cita');
    expect(again.decision?.action).toBe('ask_cancel_target');
    expect(h.execute).toHaveBeenCalledTimes(1);
    expect(h.memory().facts.appointmentCode).toBeUndefined();
  });

  it('tras posponer, retomar no conserva horario ni privacidad anteriores', async () => {
    const h = harness();
    const facts = completeFacts();
    await h.seed({
      state: 'awaiting_confirmation',
      pendingAction: 'ask_final_confirmation',
      facts,
      offeredSlots: [slotRef(facts.slotStartAt!)],
    });
    h.setFrame(frame({
      primaryIntent: 'defer', speechAct: 'postponement', polarity: 'unclear',
    }));
    const deferred = await h.turn('Déjeme pensarlo');
    expect(deferred.decision?.action).toBe('close_deferred');
    expect(h.memory().offeredSlots).toEqual([]);
    expect(deferred.reply).toMatch(/no le aparto|no queda nada apartado|sin apartar/i);

    h.setFrame(frame({ entities: { serviceQuery: 'chequeo' } }));
    const resumed = await h.turn('Ya revisé, quiero el chequeo');
    expect(resumed.decision?.action).toBe('ask_date');
    expect(h.memory().facts.slotStartAt).toBeUndefined();
    expect(h.memory().facts.privacyConfirmedForSlot).toBeUndefined();
  });
});

/* ---------- horario stale / pasado ---------- */

describe('2.1 elección de horario stale o pasado no reverifica sola', () => {
  it('oferta vieja: elegir no verifica; se lee disponibilidad real antes de confirmar', async () => {
    const chosen = slotRef(inHours(48));
    const h = harness({ availability: [chosen] });
    await h.seed({
      state: 'choosing_slot',
      pendingAction: 'offer_slots',
      facts: completeFacts({
        slotStartAt: undefined, slotLabel: undefined,
        availabilityVerifiedAt: undefined,
        privacyConfirmedForSlot: undefined,
      }),
      offeredSlots: [chosen],
      updatedAt: agoMinutes(180),
      recentReplies: [{
        action: 'offer_slots', goalKey: 'ofrecer', askField: 'slot',
        targetKey: '', topicKey: 'book', salientTokens: ['viernes'],
        at: agoMinutes(180),
      }],
    });
    h.setFrame(frame({
      primaryIntent: 'choose_slot', speechAct: 'acceptance',
      consent: { scope: 'slot_choice', strength: 'explicit' },
      entities: { slotReference: 'first' },
    }));
    const result = await h.turn('El primero');
    // No salta a confirmación final con la oferta vieja: reverifica.
    expect(result.decision?.action).toBe('offer_slots');
    expect(h.readAvailability).toHaveBeenCalledTimes(1);
    expect(h.execute).not.toHaveBeenCalled();
    expect(result.reply).toContain('viernes 4:40 pm');
  });

  it('oferta reciente: elegir sí cuenta como verificado y pasa a confirmación', async () => {
    const chosen = slotRef(inHours(48));
    const h = harness({ availability: [chosen] });
    await h.seed({
      state: 'choosing_slot',
      pendingAction: 'offer_slots',
      facts: completeFacts({
        slotStartAt: undefined, slotLabel: undefined,
        availabilityVerifiedAt: undefined,
        privacyConfirmedForSlot: undefined,
      }),
      offeredSlots: [chosen],
      updatedAt: new Date().toISOString(),
    });
    h.setFrame(frame({
      primaryIntent: 'choose_slot', speechAct: 'acceptance',
      consent: { scope: 'slot_choice', strength: 'explicit' },
      entities: { slotReference: 'first' },
    }));
    const result = await h.turn('El primero');
    expect(result.decision?.action).toBe('ask_final_confirmation');
    expect(h.readAvailability).not.toHaveBeenCalled();
    expect(h.memory().facts.availabilityVerifiedAt).toBeTruthy();
  });

  it('horario ya pasado: no se adopta ni se confirma, se pide otro día', async () => {
    const past = slotRef(inHours(-2), 'hoy 9:00 am');
    const h = harness();
    await h.seed({
      state: 'choosing_slot',
      pendingAction: 'offer_slots',
      facts: completeFacts({
        slotStartAt: undefined, slotLabel: undefined,
        availabilityVerifiedAt: undefined,
        privacyConfirmedForSlot: undefined,
      }),
      offeredSlots: [past],
      updatedAt: new Date().toISOString(),
    });
    h.setFrame(frame({
      primaryIntent: 'choose_slot', speechAct: 'acceptance',
      consent: { scope: 'slot_choice', strength: 'explicit' },
      entities: { slotReference: 'first' },
    }));
    const result = await h.turn('El primero');
    expect(result.decision?.action).toBe('ask_date');
    expect(h.memory().facts.slotStartAt).toBeUndefined();
    expect(h.memory().offeredSlots).toEqual([]);
    expect(result.reply).not.toContain('hoy 9:00 am');
    expect(h.execute).not.toHaveBeenCalled();
  });

  it('verificación vieja con sí tardío: no registra, reverifica primero', async () => {
    const facts = completeFacts({
      availabilityVerifiedAt: agoMinutes(180),
    });
    const h = harness({
      availability: [slotRef(facts.slotStartAt!)],
    });
    await h.seed({
      state: 'awaiting_confirmation',
      pendingAction: 'ask_final_confirmation',
      facts,
      offeredSlots: [slotRef(facts.slotStartAt!)],
      updatedAt: agoMinutes(180),
    });
    h.setFrame(frame({
      primaryIntent: 'confirm', speechAct: 'acceptance',
      consent: { scope: 'book', strength: 'unequivocal' },
    }));
    const result = await h.turn('Sí, confirmo');
    expect(result.decision?.action).toBe('offer_slots');
    expect(h.readAvailability).toHaveBeenCalledTimes(1);
    expect(h.execute).not.toHaveBeenCalled();
    // Privacidad anterior no se re-liga sin repreguntar.
    expect(h.memory().facts.privacyConfirmedForSlot).toBeUndefined();
  });
});

/* ---------- writer: emoción/tono, apartado, cancelación ---------- */

describe('2.1 writer emoción y tono', () => {
  it.each([
    ['anxious', /entiendo su preocupación|puede dar pendiente|cómo se siente/i],
    ['sad', /lamento mucho que se sienta así|siento que ande así|cómo se siente/i],
    ['frustrated', /entiendo su molestia|lamento la vuelta|esto desespera/i],
    ['urgent', /entiendo la urgencia|voy directo|de inmediato/i],
    ['confused', /perdón por la confusión|no quedó claro|paso a paso/i],
  ] as const)('emoción %s se reconoce antes de pedir el dato', (label, pattern) => {
    const reply = writeCognitiveReply({
      frame: frame({ emotion: { label, intensity: 0.8 } }),
      decision: literalDecision(),
      facts: completeFacts(),
    });
    expect(reply).toMatch(pattern);
    expect(reply).toContain('correo');
    expect(reply.match(/\?/g)).toHaveLength(1);
  });

  it('tono apologetic sin emoción marcada también se disculpa', () => {
    const reply = writeCognitiveReply({
      frame: frame({ primaryIntent: 'reject', speechAct: 'refusal' }),
      decision: literalDecision({
        action: 'close_rejected', state: 'rejected',
        replyPlan: {
          goal: 'Cerrar sin insistir', tone: 'apologetic',
          askField: 'none', explanationVariant: 1, mustNotInsist: true,
        },
      }),
      facts: completeFacts(),
    });
    expect(reply).toMatch(/^Disculpe 🙏 /);
    expect(reply).not.toMatch(/\bagende\b|\breserve\b/i);
  });

  it('emergencia va directa al 911 sin preámbulo emocional', () => {
    const reply = writeCognitiveReply({
      frame: frame({
        primaryIntent: 'emergency',
        emotion: { label: 'urgent', intensity: 1 },
      }),
      decision: literalDecision({
        action: 'emergency_911', state: 'human_queue',
        replyPlan: {
          goal: 'Indicar 911', tone: 'firm_safe', askField: 'none',
          explanationVariant: 0, mustNotInsist: false,
        },
      }),
      facts: completeFacts(),
    });
    expect(reply).toMatch(/^Por favor llame ahora al 911/);
  });

  it('la reparación también lleva el reconocimiento emocional', () => {
    const reply = repairCognitiveReply({
      frame: frame({ emotion: { label: 'anxious', intensity: 0.8 } }),
      decision: literalDecision({
        action: 'close_deferred', state: 'deferred',
        replyPlan: {
          goal: 'Cerrar sin insistir', tone: 'warm', askField: 'none',
          explanationVariant: 0, mustNotInsist: true,
        },
      }),
      facts: completeFacts(),
    }, 1);
    expect(reply).toMatch(/preocupación|pendiente|cómo se siente/i);
    expect(reply).not.toMatch(/\bagende\b|\breserve\b/i);
  });
});

describe('2.1 writer no promete apartado', () => {
  it('al pedir nombre, la preferencia no queda apartada en ninguna variante', () => {
    for (let variant = 0; variant < 3; variant += 1) {
      const reply = writeCognitiveReply({
        frame: frame({ primaryIntent: 'choose_slot' }),
        decision: literalDecision({
          action: 'ask_name',
          replyPlan: {
            goal: 'Pedir nombre', tone: 'warm', askField: 'name',
            explanationVariant: variant, mustNotInsist: false,
          },
        }),
        facts: completeFacts(),
      });
      expect(reply).toContain('viernes 4:40 pm');
      expect(reply).toMatch(/no queda apartado|sin apartarlo|aún sin registrar/i);
      expect(reply).not.toMatch(/queda elegido/i);
    }
  });

  it('al posponer no promete confirmar el horario después', () => {
    for (let variant = 0; variant < 3; variant += 1) {
      const reply = writeCognitiveReply({
        frame: frame({ primaryIntent: 'defer', speechAct: 'postponement' }),
        decision: literalDecision({
          action: 'close_deferred', state: 'deferred',
          replyPlan: {
            goal: 'Cerrar sin insistir', tone: 'warm', askField: 'none',
            explanationVariant: variant, mustNotInsist: true,
          },
        }),
        facts: completeFacts(),
      });
      expect(reply).toMatch(/no le aparto|no queda nada apartado|sin apartar/i);
      expect(reply).not.toMatch(/le confirmo el horario/i);
    }
  });
});

describe('2.1 writer confirmación de cancelación con datos disponibles', () => {
  const facts = () => completeFacts({ appointmentCode: 'ABC-1' });

  it('pregunta por la cita exacta: servicio, horario y folio', () => {
    for (let variant = 0; variant < 4; variant += 1) {
      const reply = writeCognitiveReply({
        frame: frame({ primaryIntent: 'cancel' }),
        decision: literalDecision({
          action: 'ask_cancel_confirmation', state: 'awaiting_confirmation',
          replyPlan: {
            goal: 'Confirmar cancelación', tone: 'warm',
            askField: 'confirmation', explanationVariant: variant,
            mustNotInsist: false,
          },
        }),
        facts: facts(),
      });
      expect(reply).toContain('Chequeo completo');
      expect(reply).toContain('viernes 4:40 pm');
      expect(reply).toContain('con folio ABC-1');
      expect(reply.match(/\?/g)).toHaveLength(1);
    }
  });

  it('cancelación ejecutada nombra la cita cancelada con su folio', () => {
    const reply = writeCognitiveReply({
      frame: frame({ primaryIntent: 'cancel' }),
      decision: literalDecision({
        action: 'execute_cancel', state: 'ready_to_execute',
        execution: { kind: 'cancel', authorized: true, target: 'ABC-1' },
      }),
      facts: facts(),
      outcome: { kind: 'cancel', ok: true },
    });
    expect(reply).toContain('cancelada');
    expect(reply).toContain('con folio ABC-1');
  });

  it('reagendado confirma folio y nuevo horario', () => {
    const reply = writeCognitiveReply({
      frame: frame({ primaryIntent: 'reschedule' }),
      decision: literalDecision({
        action: 'ask_reschedule_confirmation',
        state: 'awaiting_confirmation',
        replyPlan: {
          goal: 'Confirmar reagendado', tone: 'warm',
          askField: 'confirmation', explanationVariant: 0,
          mustNotInsist: false,
        },
      }),
      facts: facts(),
    });
    expect(reply).toContain('con folio ABC-1');
    expect(reply).toContain('viernes 4:40 pm');
  });

  it('sin datos no inventa: se refiere a la cita que indicó', () => {
    const reply = writeCognitiveReply({
      frame: frame({ primaryIntent: 'cancel' }),
      decision: literalDecision({
        action: 'ask_cancel_confirmation', state: 'awaiting_confirmation',
      }),
      facts: {
        namePresent: false, phonePresent: false, emailPresent: false,
      },
    });
    expect(reply).toContain('la cita que me indicó');
    expect(reply).not.toContain('folio');
  });
});
