/**
 * Inés 2.1 — máquina cognitiva: tono empático, secundarios que mandan,
 * consentimiento bloqueado ante contradicción/ambigüedad y confusión
 * contextual según la acción pendiente. Sin red, sin PII real.
 */
import { describe, expect, it } from 'vitest';
import {
  SemanticFrameSchema, emptyCognitiveMemory,
  type CognitiveFacts, type CognitiveMemory, type SemanticFrame,
} from '../shared/cognitive/schema';
import { decideFromFrame } from '../shared/cognitive/machine';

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
    meaningSummary: 'Quiere agendar una cita.',
    confidence: 0.9,
  };
  return SemanticFrameSchema.parse({
    ...base, ...overrides,
    consent: { ...base.consent, ...overrides.consent },
    emotion: { ...base.emotion, ...overrides.emotion },
    ambiguity: { ...base.ambiguity, ...overrides.ambiguity },
    entities: { ...base.entities, ...overrides.entities },
  });
}

const SLOT = '2027-01-08T22:40:00.000Z';

function completeFacts(overrides: Partial<CognitiveFacts> = {}): CognitiveFacts {
  return {
    serviceId: 'svc-1', serviceName: 'Chequeo completo',
    slotStartAt: SLOT, slotLabel: 'viernes 4:40 pm',
    availabilityVerifiedAt: '2027-01-08T20:00:00.000Z',
    namePresent: true, phonePresent: true, emailPresent: true,
    coverage: 'particular', visitType: 'primera_vez',
    privacyConfirmedForSlot: SLOT,
    ...overrides,
  };
}

function memory(overrides: Partial<CognitiveMemory> = {}): CognitiveMemory {
  return { ...emptyCognitiveMemory(), ...overrides };
}

const unequivocalBook = (overrides: FrameOverrides = {}) => frame({
  primaryIntent: 'confirm', speechAct: 'acceptance',
  consent: { scope: 'book', strength: 'unequivocal', target: SLOT },
  ...overrides,
});

const MUTATIONS = ['execute_booking', 'execute_cancel', 'execute_reschedule'];

/* ---------- tono empático aunque la acción sea de agenda ---------- */

describe('Inés2.1 tono empático/apologetic en flujo de agenda', () => {
  it('frustración moderada (sin transferir) pide el dato disculpándose', () => {
    const d = decideFromFrame(memory(), frame({
      emotion: { label: 'frustrated', intensity: 0.6 },
    }), completeFacts({ emailPresent: false }));
    expect(d.action).toBe('ask_email');
    expect(d.replyPlan.tone).toBe('apologetic');
    expect(d.replyPlan.goal).toMatch(/disculp/i);
    expect(d.reasonCodes.some((r) => r.startsWith('empathetic_tone'))).toBe(true);
  });

  it('ansiedad al confirmar: ejecuta lo autorizado, pero tranquilizando', () => {
    const d = decideFromFrame(memory(), unequivocalBook({
      emotion: { label: 'anxious', intensity: 0.7 },
    }), completeFacts());
    expect(d.action).toBe('execute_booking');
    expect(d.execution).toEqual({ kind: 'book', authorized: true, target: SLOT });
    expect(d.replyPlan.tone).toBe('reassuring');
    expect(d.replyPlan.goal).toMatch(/nervios|tranquil/i);
  });

  it('confusión secundaria con agenda clara: avanza la agenda reconociéndola', () => {
    const d = decideFromFrame(memory(), frame({
      secondaryIntents: ['confusion'],
    }), completeFacts({ phonePresent: false }));
    expect(d.action).toBe('ask_phone');
    expect(d.replyPlan.tone).toBe('reassuring');
    expect(d.replyPlan.goal).toMatch(/confus|no quedó claro|simple/i);
  });

  it('frustración al ofrecer horarios también es apologetic, no warm', () => {
    const d = decideFromFrame(memory(), frame({
      primaryIntent: 'choose_slot',
      emotion: { label: 'frustrated', intensity: 0.5 },
      entities: { dateText: 'viernes' },
    }), completeFacts({ slotStartAt: undefined, slotLabel: undefined }));
    expect(d.action).toBe('offer_slots');
    expect(d.replyPlan.tone).toBe('apologetic');
  });

  it('sin señal emocional el tono sigue warm; ansiedad leve no sobreactúa', () => {
    const facts = completeFacts({ emailPresent: false });
    expect(decideFromFrame(memory(), frame(), facts).replyPlan.tone).toBe('warm');
    expect(decideFromFrame(memory(), frame({
      emotion: { label: 'anxious', intensity: 0.1 },
    }), facts).replyPlan.tone).toBe('warm');
  });

  it('la guarda de frustración repetida sigue transfiriendo a persona', () => {
    const d = decideFromFrame(memory(), frame({
      emotion: { label: 'frustrated', intensity: 0.6, repeatedFrustration: true },
    }), completeFacts());
    expect(d.action).toBe('transfer_human');
    expect(d.replyPlan.tone).toBe('apologetic');
    expect(d.replyPlan.mustNotInsist).toBe(true);
  });
});

/* ---------- secundarios de seguridad/rechazo no ignorados ---------- */

describe('Inés2.1 intenciones secundarias que mandan sobre la primaria', () => {
  it('emergencia secundaria manda aunque la primaria sea agendar', () => {
    const d = decideFromFrame(memory(), frame({
      secondaryIntents: ['emergency'],
    }), completeFacts());
    expect(d.action).toBe('emergency_911');
    expect(d.state).toBe('human_queue');
    expect(d.replyPlan.tone).toBe('firm_safe');
    expect(MUTATIONS).not.toContain(d.action);
  });

  it.each(['clinical', 'results'] as const)(
    '%s secundario pasa a persona y bloquea la reserva autorizada',
    (secondary) => {
      const d = decideFromFrame(memory(), unequivocalBook({
        secondaryIntents: [secondary],
      }), completeFacts());
      expect(d.action).toBe('queue_human');
      expect(d.execution).toMatchObject({ kind: 'queue_human', authorized: true });
      expect(d.reasonCodes.some((r) => r.includes('secondary'))).toBe(true);
    },
  );

  it.each(['human_request', 'complaint'] as const)(
    '%s secundario transfiere a persona sin seguir agendando',
    (secondary) => {
      const d = decideFromFrame(memory(), frame({
        secondaryIntents: [secondary],
      }), completeFacts({ emailPresent: false }));
      expect(d.action).toBe('transfer_human');
      expect(d.replyPlan.tone).toBe('apologetic');
      expect(d.replyPlan.mustNotInsist).toBe(true);
    },
  );

  it('rechazo secundario anula un sí inequívoco: no muta y no insiste', () => {
    const d = decideFromFrame(memory(), unequivocalBook({
      secondaryIntents: ['reject'],
    }), completeFacts());
    expect(d.action).toBe('close_rejected');
    expect(d.execution).toMatchObject({ kind: 'none', authorized: false });
    expect(d.replyPlan.mustNotInsist).toBe(true);
  });

  it('posposición secundaria cierra amable sin apartar nada', () => {
    const d = decideFromFrame(memory(), unequivocalBook({
      secondaryIntents: ['defer'],
    }), completeFacts());
    expect(d.action).toBe('close_deferred');
    expect(d.execution.authorized).toBe(false);
    expect(d.replyPlan.mustNotInsist).toBe(true);
  });

  it('gracias ya con persona + clínico secundario: no cierra, pasa a persona', () => {
    const withHuman = memory({
      state: 'human_queue', pendingAction: 'transfer_human',
    });
    const d = decideFromFrame(withHuman, frame({
      primaryIntent: 'thanks', speechAct: 'closing',
      secondaryIntents: ['clinical'],
    }), completeFacts());
    expect(d.action).toBe('queue_human');
  });

  it('gracias ya con persona sin secundario de seguridad sigue cerrando sin re-transferir', () => {
    const withHuman = memory({
      state: 'human_queue', pendingAction: 'transfer_human',
      frustrationCount: 2,
    });
    const d = decideFromFrame(withHuman, frame({
      primaryIntent: 'thanks', speechAct: 'closing',
      secondaryIntents: ['goodbye'],
    }), completeFacts());
    expect(d.action).toBe('close_politely');
    expect(d.state).toBe('human_queue');
    expect(d.execution.authorized).toBe(false);
  });

  it('secundario benigno (gracias) no bloquea la agenda', () => {
    const d = decideFromFrame(memory(), frame({
      secondaryIntents: ['thanks'],
    }), completeFacts({ emailPresent: false }));
    expect(d.action).toBe('ask_email');
  });
});

/* ---------- consentimiento: contradicción / ambigüedad alta ---------- */

describe('Inés2.1 el consentimiento no muta con secundarios contradictorios', () => {
  it.each(['cancel', 'reschedule', 'keep_appointment'] as const)(
    'confirmar reserva + secundario %s: aclara, nunca ejecuta',
    (secondary) => {
      const d = decideFromFrame(memory(), unequivocalBook({
        secondaryIntents: [secondary],
      }), completeFacts());
      expect(d.action).toBe('clarify');
      expect(d.execution).toMatchObject({ kind: 'none', authorized: false });
      expect(d.reasonCodes).toContain('contradictory_secondary_intent');
    },
  );

  it('confusión secundaria sobre la confirmación: reexplica, no reserva', () => {
    const d = decideFromFrame(
      memory({ state: 'awaiting_confirmation', pendingAction: 'ask_final_confirmation' }),
      unequivocalBook({ secondaryIntents: ['confusion'] }),
      completeFacts(),
    );
    expect(d.action).toBe('explain_differently');
    expect(d.execution.authorized).toBe(false);
    expect(d.replyPlan.goal).toMatch(/aún no|todavía no|no está agendada/i);
  });

  it('cancelar inequívoco + «déjela así» secundario: aclara, no cancela', () => {
    const d = decideFromFrame(memory(), frame({
      primaryIntent: 'cancel', speechAct: 'acceptance',
      consent: { scope: 'cancel', strength: 'unequivocal' },
      secondaryIntents: ['keep_appointment'],
    }), completeFacts({ appointmentCode: 'ABC123' }));
    expect(d.action).toBe('clarify');
    expect(d.execution).toMatchObject({ kind: 'none', authorized: false });
  });

  it('reagendar inequívoco + cancelar secundario: aclara, no mueve', () => {
    const d = decideFromFrame(memory(), frame({
      primaryIntent: 'reschedule', speechAct: 'acceptance',
      consent: { scope: 'reschedule', strength: 'unequivocal' },
      secondaryIntents: ['cancel'],
    }), completeFacts({ appointmentCode: 'ABC123' }));
    expect(d.action).toBe('clarify');
    expect(d.execution.authorized).toBe(false);
  });

  it('agendar + reagendar secundario aclara antes de pedir datos', () => {
    const d = decideFromFrame(memory(), frame({
      secondaryIntents: ['reschedule'],
    }), { namePresent: false, phonePresent: false, emailPresent: false });
    expect(d.action).toBe('clarify');
    expect(d.execution.authorized).toBe(false);
  });

  it.each([
    ['reserva', unequivocalBook({
      ambiguity: { level: 'high', needsClarification: false, reasons: ['sí ambiguo'] },
    }), completeFacts()],
    ['cancelación', frame({
      primaryIntent: 'cancel', speechAct: 'acceptance',
      consent: { scope: 'cancel', strength: 'unequivocal' },
      ambiguity: { level: 'high', needsClarification: false, reasons: ['cuál cita'] },
    }), completeFacts({ appointmentCode: 'ABC123' })],
    ['reagenda', frame({
      primaryIntent: 'reschedule', speechAct: 'acceptance',
      consent: { scope: 'reschedule', strength: 'unequivocal' },
      ambiguity: { level: 'high', needsClarification: false, reasons: ['qué horario'] },
    }), completeFacts({ appointmentCode: 'ABC123' })],
  ] as const)('ambigüedad alta bloquea la mutación de %s aunque el sí sea inequívoco',
    (_name, f, facts) => {
      const d = decideFromFrame(memory(), f, facts);
      expect(d.action).toBe('clarify');
      expect(MUTATIONS).not.toContain(d.action);
      expect(d.execution.authorized).toBe(false);
    });

  it('ambigüedad baja + secundario benigno no sobrebloquea la reserva válida', () => {
    const d = decideFromFrame(memory(), unequivocalBook({
      secondaryIntents: ['thanks'],
      ambiguity: { level: 'low', needsClarification: false, reasons: [] },
    }), completeFacts());
    expect(d.action).toBe('execute_booking');
    expect(d.execution.authorized).toBe(true);
  });

  it('invariante: ningún secundario de seguridad/contradicción deja mutar un sí inequívoco', () => {
    const secondaries = [
      'emergency', 'clinical', 'results', 'human_request', 'complaint',
      'reject', 'defer', 'cancel', 'reschedule', 'keep_appointment',
      'confusion', 'arrival',
    ] as const;
    for (const secondary of secondaries) {
      const d = decideFromFrame(memory(), unequivocalBook({
        secondaryIntents: [secondary],
      }), completeFacts());
      expect(MUTATIONS, `secundario ${secondary}`).not.toContain(d.action);
      expect(
        ['book', 'cancel', 'reschedule'].includes(d.execution.kind)
          && d.execution.authorized,
        `secundario ${secondary} autorizó mutación`,
      ).toBe(false);
    }
  });
});

/* ---------- confusión contextual según pendiente ---------- */

describe('Inés2.1 confusión contextual según la acción pendiente', () => {
  const confused = (overrides: FrameOverrides = {}) => frame({
    primaryIntent: 'confusion', speechAct: 'question',
    emotion: { label: 'confused', intensity: 0.7 },
    polarity: 'unclear',
    ...overrides,
  });

  it('pendiente correo: explica el correo, no genérico, y conserva captura', () => {
    const d = decideFromFrame(
      memory({ state: 'collecting', pendingAction: 'ask_email' }),
      confused(), completeFacts({ emailPresent: false }),
    );
    expect(d.action).toBe('explain_differently');
    expect(d.state).toBe('collecting');
    expect(d.replyPlan.goal).toMatch(/correo/i);
    expect(d.replyPlan.tone).toBe('reassuring');
    expect(d.reasonCodes).toContain('confusion_context_ask_email');
  });

  it('pendiente horarios: explica cómo elegir horario', () => {
    const d = decideFromFrame(
      memory({ state: 'choosing_slot', pendingAction: 'offer_slots' }),
      confused(), completeFacts(),
    );
    expect(d.action).toBe('explain_differently');
    expect(d.state).toBe('choosing_slot');
    expect(d.replyPlan.goal).toMatch(/horario/i);
  });

  it('pendiente confirmación final: aclara que aún no está agendada', () => {
    const d = decideFromFrame(
      memory({ state: 'awaiting_confirmation', pendingAction: 'ask_final_confirmation' }),
      confused(), completeFacts(),
    );
    expect(d.action).toBe('explain_differently');
    expect(d.state).toBe('awaiting_confirmation');
    expect(d.replyPlan.goal).toMatch(/aún no|todavía no|no está agendada/i);
    expect(d.execution.authorized).toBe(false);
  });

  it('pendiente confirmación de cancelación: aclara que aún no se cancela', () => {
    const d = decideFromFrame(
      memory({ state: 'awaiting_confirmation', pendingAction: 'ask_cancel_confirmation' }),
      confused(), completeFacts({ appointmentCode: 'ABC123' }),
    );
    expect(d.action).toBe('explain_differently');
    expect(d.replyPlan.goal).toMatch(/cancel/i);
    expect(d.replyPlan.goal).toMatch(/aún no|todavía no|no se ha cancelado/i);
    expect(d.execution.authorized).toBe(false);
  });

  it('pendiente cobertura: explica la cobertura en simple', () => {
    const d = decideFromFrame(
      memory({ state: 'collecting', pendingAction: 'ask_coverage' }),
      confused(), completeFacts({ coverage: undefined }),
    );
    expect(d.action).toBe('explain_differently');
    expect(d.replyPlan.goal).toMatch(/cobertura/i);
  });

  it('confusión repetida sube a apologetic y sigue en su contexto', () => {
    const d = decideFromFrame(
      memory({ state: 'collecting', pendingAction: 'ask_phone', confusionCount: 2 }),
      confused(), completeFacts({ phonePresent: false }),
    );
    expect(d.action).toBe('explain_differently');
    expect(d.replyPlan.tone).toBe('apologetic');
    expect(d.replyPlan.goal).toMatch(/teléfono|telefono/i);
  });

  it('confusión ya con persona: no re-transfiere ni sale de la cola humana', () => {
    const d = decideFromFrame(
      memory({ state: 'human_queue', pendingAction: 'transfer_human' }),
      confused(), completeFacts(),
    );
    expect(d.action).toBe('explain_differently');
    expect(d.state).toBe('human_queue');
    expect(d.execution).toMatchObject({ kind: 'none', authorized: false });
    expect(d.replyPlan.mustNotInsist).toBe(true);
  });

  it('confusión tras rechazo: explica el cierre sin insistir en agendar', () => {
    const d = decideFromFrame(
      memory({ state: 'rejected', pendingAction: 'close_rejected' }),
      confused(), completeFacts(),
    );
    expect(d.action).toBe('explain_differently');
    expect(d.state).toBe('rejected');
    expect(d.replyPlan.mustNotInsist).toBe(true);
    expect(d.execution.authorized).toBe(false);
  });

  it('sin pendiente: reexplica genérico en estado confused', () => {
    const d = decideFromFrame(memory(), confused(), completeFacts());
    expect(d.action).toBe('explain_differently');
    expect(d.state).toBe('confused');
    expect(d.replyPlan.tone).toBe('reassuring');
  });
});
