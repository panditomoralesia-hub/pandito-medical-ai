/**
 * Inés 2.1 producción cognitiva — regresiones focales sintéticas.
 * Sin red real ni producción: fetch del intérprete y D1 son dobles en
 * memoria; las tools son espías. Cubre tres raíces:
 * 1) «en la mañana» es franja del día, no mañana siguiente.
 * 2) Un «sí» con ambigüedad/secundarios no sube a inequívoco.
 * 3) reviewViolations bloquea el borrador y cae a fallback seguro,
 *    cola humana o legacy según lo ya ejecutado.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  emptyCognitiveMemory, SemanticFrameSchema,
  type CognitiveFacts, type CognitiveMemory, type SemanticFrame,
} from '../shared/cognitive/schema';
import {
  runCognitiveProduction, type CognitiveProductionDeps,
} from '../worker/cognitive/production';
import type {
  BookingCollectedState, ToolContext,
} from '../worker/integrations/deepseek';
import type { IntegrationEnv } from '../worker/integrations/types';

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
    meaningSummary: 'Mensaje sintético de prueba.',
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

type MemoryOverrides = Partial<Omit<CognitiveMemory, 'facts'>> & {
  facts?: Partial<CognitiveFacts>;
};

function memory(overrides: MemoryOverrides = {}): CognitiveMemory {
  const empty = emptyCognitiveMemory();
  return {
    ...empty,
    ...overrides,
    facts: { ...empty.facts, ...overrides.facts },
  };
}

const SLOT = '2026-12-18T22:40:00.000Z';
const SLOT_LABEL = 'viernes 18 de diciembre a las 4:40 p.m.';

const completeCollected: BookingCollectedState = {
  fullName: 'Maria Sintetica',
  phone: '5550000000',
  email: 'paciente@example.test',
  coverage: 'Particular',
  visitType: 'Primera vez',
};

function finalConfirmationMemory(
  overrides: MemoryOverrides = {},
): CognitiveMemory {
  return memory({
    state: 'awaiting_confirmation',
    pendingAction: 'ask_final_confirmation',
    offeredSlots: [{
      startAt: SLOT,
      label: SLOT_LABEL,
      serviceId: 'svc-1',
      clinicId: 'clinic-1',
      doctorId: 'doctor-1',
    }],
    ...overrides,
    facts: {
      serviceId: 'svc-1',
      serviceName: 'Chequeo completo',
      slotStartAt: SLOT,
      slotLabel: SLOT_LABEL,
      availabilityVerifiedAt: '2026-12-14T18:00:00.000Z',
      namePresent: true,
      phonePresent: true,
      emailPresent: true,
      coverage: 'particular',
      visitType: 'primera_vez',
      ...overrides.facts,
    },
  });
}

interface CatalogRow {
  id: string;
  name: string;
  price: string;
  durationMinutes?: number;
}

interface HarnessOptions {
  frame: SemanticFrame;
  memory?: CognitiveMemory;
  collected?: BookingCollectedState | null;
  services?: CatalogRow[];
  mode?: 'on' | 'shadow';
  /** true/false = cola humana doble; null = sin dependencia de cola. */
  queueResult?: boolean | null;
  toolResults?: Record<string, unknown>;
}

interface FakeStatement {
  sql: string;
  args: unknown[];
  bind: (...args: unknown[]) => FakeStatement;
  first: <T>() => Promise<T | null>;
  run: () => Promise<{ success: boolean }>;
}

function createHarness(options: HarnessOptions) {
  const toolCalls: { name: string; args: Record<string, unknown> }[] = [];
  const savedMemories: CognitiveMemory[] = [];
  const intakeWrites: Record<string, unknown>[] = [];
  let intakeState: string | null = null;
  const seededMemory = options.memory ?? memory();

  const db = {
    prepare(sql: string): FakeStatement {
      const statement: FakeStatement = {
        sql,
        args: [],
        bind(...args: unknown[]) {
          statement.args = args;
          return statement;
        },
        async first<T>() {
          if (sql.includes('cognitive_conversations')) {
            return {
              memory_json: JSON.stringify(seededMemory),
              snapshot_json: null,
            } as T;
          }
          if (sql.includes('booking_intakes')) {
            return (intakeState ? { state_json: intakeState } : null) as T;
          }
          return null;
        },
        async run() {
          if (sql.includes('INSERT INTO booking_intakes')) {
            intakeState = String(statement.args[2]);
            intakeWrites.push(
              JSON.parse(intakeState) as Record<string, unknown>,
            );
          }
          return { success: true };
        },
      };
      return statement;
    },
    async batch(statements: FakeStatement[]) {
      for (const statement of statements) {
        if (statement.sql.includes('INSERT INTO cognitive_conversations')) {
          savedMemories.push(
            JSON.parse(String(statement.args[3])) as CognitiveMemory,
          );
        }
      }
      return [];
    },
  };

  const env = {
    DB: db,
    INES_COGNITIVE_MODE: options.mode ?? 'on',
    DEEPSEEK_API_KEY: 'clave-sintetica-de-prueba',
    TIMEZONE: 'America/Mexico_City',
  } as unknown as IntegrationEnv;

  const ctx: ToolContext = {
    tenantId: 'tenant-sintetico',
    tenantSlug: 'sintetico',
    conversationId: 'conversacion-sintetica',
    clinicName: 'Consultorio Sintético',
    aiSettings: { enabled: true },
  };

  const executeTool: CognitiveProductionDeps['executeTool'] =
    async (_env, _ctx, name, args) => {
      toolCalls.push({ name, args });
      if (options.toolResults && name in options.toolResults) {
        return options.toolResults[name];
      }
      switch (name) {
        case 'get_services':
          return {
            services: options.services ?? [{
              id: 'svc-1',
              name: 'Chequeo completo',
              price: '$1,200 MXN',
              durationMinutes: 40,
            }],
          };
        case 'get_available_slots': {
          const date = String(args.date);
          return {
            slots: [{
              startAt: `${date}T22:40:00.000Z`,
              serviceId: 'svc-1',
              clinicId: 'clinic-1',
              doctorId: 'doctor-1',
            }],
          };
        }
        case 'request_appointment':
          return { created: true, code: 'TEST-123' };
        case 'cancel_appointment':
          return { cancelled: true, code: 'TEST-123' };
        case 'reschedule_appointment':
          return { rescheduled: true, code: 'TEST-123' };
        case 'transfer_to_human':
          return { transferred: true };
        default:
          return {};
      }
    };

  const queueHuman = vi.fn(async () => options.queueResult ?? true);
  const deps: CognitiveProductionDeps = {
    executeTool,
    loadAiSettings: async () => ({ enabled: true }),
    collectCollected: async () => options.collected ?? null,
    reserveCall: async () => true,
    resolveModel: () => 'modelo-sintetico',
    ...(options.queueResult === null ? {} : { queueHuman }),
  };

  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{
        message: { content: JSON.stringify(options.frame) },
      }],
    }),
  })));

  return {
    toolCalls,
    savedMemories,
    intakeWrites,
    queueHuman,
    toolNames: () => toolCalls.map((call) => call.name),
    availabilityDates: () => toolCalls
      .filter((call) => call.name === 'get_available_slots')
      .map((call) => String(call.args.date)),
    run: (text = 'mensaje sintético') =>
      runCognitiveProduction(env, ctx, text, [], deps),
  };
}

beforeEach(() => {
  // Lunes 2026-12-14 12:00 en America/Mexico_City.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-14T18:00:00.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/* ---------- 1) «en la mañana» no es mañana siguiente ---------- */

describe('fecha pedida: franja de mañana vs día siguiente', () => {
  it.each([
    ['en la mañana', '2026-12-14'],
    ['por la mañana', '2026-12-14'],
    ['esta mañana', '2026-12-14'],
    ['viernes en la mañana', '2026-12-18'],
    ['de la mañana del viernes', '2026-12-18'],
    ['mañana en la mañana', '2026-12-15'],
    ['pasado mañana en la mañana', '2026-12-16'],
    ['mañana', '2026-12-15'],
  ])('«%s» consulta disponibilidad del %s', async (dateText, expected) => {
    const harness = createHarness({
      frame: frame({
        primaryIntent: 'book',
        entities: { serviceQuery: 'Chequeo completo', dateText },
      }),
    });

    const result = await harness.run(`quiero cita ${dateText}`);

    expect(result?.handled).toBe(true);
    expect(result?.decisionAction).toBe('offer_slots');
    expect(harness.availabilityDates()[0]).toBe(expected);
  });
});

/* ---------- 2) «sí» ambiguo/con secundarios no sube ---------- */

describe('normalizePendingConfirmation: solo el sí puro sube', () => {
  const yes = (overrides: FrameOverrides = {}) => frame({
    primaryIntent: 'confirm',
    speechAct: 'acceptance',
    polarity: 'affirmative',
    consent: { scope: 'privacy', strength: 'weak' },
    ...overrides,
  });

  it('sí puro a la confirmación final sí reserva', async () => {
    const harness = createHarness({
      frame: yes(),
      memory: finalConfirmationMemory(),
      collected: completeCollected,
    });

    const result = await harness.run('sí');

    expect(result?.handled).toBe(true);
    expect(result?.decisionAction).toBe('execute_booking');
    expect(harness.toolNames()).toContain('request_appointment');
    expect(result?.reply).toContain('TEST-123');
    expect(result?.reviewViolations).toEqual([]);
  });

  it.each([
    ['secundario de precio', yes({ secondaryIntents: ['price_info'] })],
    ['secundario de posponer', yes({ secondaryIntents: ['defer'] })],
    ['ambigüedad baja', yes({
      ambiguity: { level: 'low', reasons: ['dudoso'] },
    })],
    ['necesita aclaración', yes({
      ambiguity: { level: 'low', needsClarification: true },
    })],
    ['cambio de opinión', yes({ changeOfMind: true })],
    ['inequívoco del modelo con secundario', yes({
      secondaryIntents: ['defer'],
      consent: { scope: 'book', strength: 'unequivocal' },
    })],
    ['alcance distinto al pendiente', yes({
      consent: { scope: 'cancel', strength: 'unequivocal' },
    })],
  ])('sí con %s no reserva ni liga privacidad', async (_label, marco) => {
    const harness = createHarness({
      frame: marco,
      memory: finalConfirmationMemory(),
      collected: completeCollected,
    });

    const result = await harness.run('sí, pero…');

    expect(result?.handled).toBe(true);
    expect(result?.decisionAction).not.toBe('execute_booking');
    expect(harness.toolNames()).not.toContain('request_appointment');
    expect(
      harness.savedMemories.at(-1)?.facts.privacyConfirmedForSlot,
    ).toBeUndefined();
    expect(harness.intakeWrites.at(-1)?.privacyConfirmedAt ?? null)
      .toBeNull();
  });

  it('sí con secundario no cancela; sí puro sí cancela', async () => {
    const cancelMemory = () => memory({
      state: 'awaiting_confirmation',
      pendingAction: 'ask_cancel_confirmation',
      facts: { appointmentCode: 'TEST-123' },
    });

    const ambiguous = createHarness({
      frame: yes({
        secondaryIntents: ['human_request'],
        consent: { scope: 'none', strength: 'weak' },
      }),
      memory: cancelMemory(),
    });
    const ambiguousResult = await ambiguous.run('sí, pero quiero una persona');
    expect(ambiguousResult?.decisionAction).not.toBe('execute_cancel');
    expect(ambiguous.toolNames()).not.toContain('cancel_appointment');

    const pure = createHarness({
      frame: yes({ consent: { scope: 'none', strength: 'weak' } }),
      memory: cancelMemory(),
    });
    const pureResult = await pure.run('sí');
    expect(pureResult?.decisionAction).toBe('execute_cancel');
    expect(pure.toolNames()).toContain('cancel_appointment');
  });

  it('sí ambiguo no reagenda', async () => {
    const harness = createHarness({
      frame: yes({
        ambiguity: { level: 'high', reasons: ['no se sabe qué mueve'] },
        consent: { scope: 'reschedule', strength: 'unequivocal' },
      }),
      memory: memory({
        state: 'awaiting_confirmation',
        pendingAction: 'ask_reschedule_confirmation',
        facts: {
          appointmentCode: 'TEST-123',
          slotStartAt: SLOT,
          slotLabel: SLOT_LABEL,
          availabilityVerifiedAt: '2026-12-14T18:00:00.000Z',
        },
      }),
      collected: completeCollected,
    });

    const result = await harness.run('sí, creo');

    expect(result?.decisionAction).not.toBe('execute_reschedule');
    expect(harness.toolNames()).not.toContain('reschedule_appointment');
  });
});

/* ---------- 3) reviewViolations no se ignora ---------- */

describe('revisor: violaciones restantes bloquean el borrador', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  // Catálogo sintético cuyo nombre trae un precio fuera de catálogo:
  // todas las reparaciones del redactor lo repiten y el revisor lo
  // sigue marcando, así el veredicto llega vivo a producción.
  const priceViolationHarness = (options: Partial<HarnessOptions> = {}) =>
    createHarness({
      frame: frame({
        primaryIntent: 'price_info',
        speechAct: 'question',
        entities: { serviceQuery: 'Chequeo' },
      }),
      services: [{
        id: 'svc-1',
        name: 'Chequeo $9,999',
        price: '$1,200 MXN',
        durationMinutes: 40,
      }],
      ...options,
    });

  it('sin mutación: cola humana real y nunca el borrador violado', async () => {
    const harness = priceViolationHarness({ queueResult: true });

    const result = await harness.run('¿cuánto cuesta?');

    expect(result?.handled).toBe(true);
    expect(result?.reason).toBe('review_violations_human_fallback');
    expect(result?.needsHumanQueue).toBe(true);
    expect(result?.reviewViolations).toContain('precio_fuera_de_catalogo');
    expect(result?.reply).not.toContain('9,999');
    expect(harness.queueHuman).toHaveBeenCalledTimes(1);
    expect(harness.savedMemories.at(-1)?.state).toBe('human_queue');
    expect(harness.savedMemories.at(-1)?.pendingAction).toBe('queue_human');
  });

  it('sin cola disponible y sin mutación: fallback legacy (null)', async () => {
    const harness = priceViolationHarness({ queueResult: false });

    const result = await harness.run('¿cuánto cuesta?');

    expect(result).toBeNull();
    expect(harness.queueHuman).toHaveBeenCalledTimes(1);
  });

  it('shadow: no encola ni responde, pero el motivo lo expone', async () => {
    const harness = priceViolationHarness({
      mode: 'shadow',
      queueResult: true,
    });

    const result = await harness.run('¿cuánto cuesta?');

    expect(result?.handled).toBe(false);
    expect(result?.reply).toBeNull();
    expect(result?.reason).toBe('shadow_only_review_violations');
    expect(result?.reviewViolations).toContain('precio_fuera_de_catalogo');
    expect(harness.queueHuman).not.toHaveBeenCalled();
  });

  it('mutación ya ejecutada: confirmación determinista, sin legacy ni cola', async () => {
    const harness = createHarness({
      frame: frame({
        primaryIntent: 'confirm',
        speechAct: 'acceptance',
        consent: { scope: 'privacy', strength: 'weak' },
      }),
      memory: finalConfirmationMemory({
        facts: { slotLabel: 'viernes $9,999' },
      }),
      collected: completeCollected,
      queueResult: true,
    });

    const result = await harness.run('sí');

    expect(harness.toolNames()).toContain('request_appointment');
    expect(result?.handled).toBe(true);
    expect(result?.reason).toBe('review_violations_safe_fallback');
    expect(result?.reviewViolations).toContain('precio_fuera_de_catalogo');
    expect(result?.reply).toContain('Su cita quedó registrada');
    expect(result?.reply).toContain('TEST-123');
    expect(result?.reply).not.toContain('9,999');
    expect(harness.queueHuman).not.toHaveBeenCalled();
  });

  it('rechazo con violación persistente: cierre seguro sin insistir ni encolar', async () => {
    const harness = createHarness({
      frame: frame({
        primaryIntent: 'reject',
        speechAct: 'refusal',
        polarity: 'negative',
        // El rechazo manda en la máquina, pero el revisor marca que
        // el cierre no reexplica la confusión en ninguna reparación.
        emotion: { label: 'confused', intensity: 0.6 },
      }),
      memory: memory({
        state: 'collecting',
        pendingAction: 'ask_date',
      }),
      queueResult: true,
    });

    const result = await harness.run('no, gracias');

    expect(result?.handled).toBe(true);
    expect(result?.reason).toBe('review_violations_safe_fallback');
    expect(result?.reviewViolations).toContain('confusion_sin_reexplicar');
    expect(result?.reply).toBe(
      'Entendido, disculpe la confusión 🙏 No le aparto nada.',
    );
    expect(harness.queueHuman).not.toHaveBeenCalled();
  });
});
