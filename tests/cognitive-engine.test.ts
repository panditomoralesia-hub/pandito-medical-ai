/**
 * Inés 2.0 Cognitive Engine — pruebas unitarias focalizadas.
 * Sin red real, sin PII real, sin producción: intérprete con fetch mock,
 * máquina/revisor puros y orquestador con puertos dobles en memoria.
 * Arquitectura y rollout: docs/INES-2-COGNITIVE-ENGINE.md
 */
import { describe, expect, it, vi } from 'vitest';
import { createActor } from 'xstate';
import {
  CognitiveDecisionSchema, SemanticFrameSchema, emptyCognitiveMemory,
  parseCognitiveDecision, parseSemanticFrame,
  type CognitiveDecision, type CognitiveFacts, type SemanticFrame,
} from '../shared/cognitive/schema';
import {
  cognitiveMachine, decideFromFrame, transitionCognitive,
} from '../shared/cognitive/machine';
import {
  detectSemanticRepetition, reviewCognitiveReply, salientTokens,
  semanticFingerprint,
} from '../shared/cognitive/reviewer';
import {
  createDeepSeekInterpreter, interpreterSystemPrompt, sanitizeForInterpreter,
} from '../worker/cognitive/interpreter';
import { runCognitiveTurn, type CognitivePorts } from '../worker/cognitive/orchestrator';
import { createMemoryCognitiveStore } from '../worker/cognitive/store';
import { writeCognitiveReply } from '../worker/cognitive/writer';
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

const unequivocalBook = () => frame({
  primaryIntent: 'confirm', speechAct: 'acceptance',
  consent: { scope: 'book', strength: 'unequivocal', target: SLOT },
});

function literalDecision(
  overrides: Partial<CognitiveDecision> = {},
): CognitiveDecision {
  return CognitiveDecisionSchema.parse({
    version: 1, state: 'collecting', action: 'ask_email',
    execution: { kind: 'none', authorized: false, target: null },
    replyPlan: {
      goal: 'Pedir el correo faltante', tone: 'warm', askField: 'email',
      explanationVariant: 0, mustNotInsist: false,
    },
    reasonCodes: ['test'],
    ...overrides,
  });
}

const MUTATIONS = ['execute_booking', 'execute_cancel', 'execute_reschedule'];

/* ---------- schema Zod ---------- */

describe('Inés2 schema Zod (SemanticFrame / CognitiveDecision)', () => {
  it('acepta un marco válido y aplica defaults de campos opcionales', () => {
    const parsed = parseSemanticFrame({
      version: 1, primaryIntent: 'defer', speechAct: 'postponement',
      polarity: 'unclear',
      consent: { scope: 'none', strength: 'none' },
      emotion: { label: 'neutral', intensity: 0.2 },
      ambiguity: { level: 'low', needsClarification: false },
      entities: {},
      meaningSummary: 'Dice que checa y avisa.', confidence: 0.8,
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.secondaryIntents).toEqual([]);
    expect(parsed?.consent.target).toBeNull();
    expect(parsed?.emotion.repeatedFrustration).toBe(false);
    expect(parsed?.entities.slotReference).toBe('none');
    expect(parsed?.entities.dataFieldsPresent).toEqual([]);
  });

  it('claves extra: nivel superior strict rechaza; anidadas se descartan y nunca llegan a la máquina', () => {
    const valid = frame();
    expect(parseSemanticFrame({ ...valid, executeNow: true })).toBeNull();
    expect(parseCognitiveDecision({
      ...literalDecision(), sendImmediately: true,
    })).toBeNull();
    // Los objetos anidados no son strict: Zod descarta la clave colada.
    // Lo importante es que no sobrevive al parseo (ver docs, riesgos).
    const parsed = parseSemanticFrame({
      ...valid, consent: { ...valid.consent, authorized: true },
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.consent).not.toHaveProperty('authorized');
    expect(parsed?.consent.strength).toBe('none');
  });

  it.each([
    ['versión distinta', { version: 2 }],
    ['intención desconocida', { primaryIntent: 'pay_now' }],
    ['confianza > 1', { confidence: 1.5 }],
    ['confianza < 0', { confidence: -0.1 }],
    ['resumen vacío', { meaningSummary: '' }],
    ['resumen > 320', { meaningSummary: 'x'.repeat(321) }],
    ['más de 4 intenciones secundarias', {
      secondaryIntents: ['greeting', 'thanks', 'goodbye', 'other', 'book'],
    }],
    ['fuerza de consentimiento inventada', {
      consent: { scope: 'book', strength: 'total', target: null },
    }],
    ['intensidad emocional fuera de rango', {
      emotion: { label: 'angry', intensity: 2, repeatedFrustration: false },
    }],
    ['ordinal de horario 0', {
      entities: { ...frame().entities, slotOrdinal: 0 },
    }],
    ['ordinal no entero', {
      entities: { ...frame().entities, slotOrdinal: 1.5 },
    }],
    ['campo de dato desconocido', {
      entities: { ...frame().entities, dataFieldsPresent: ['curp'] },
    }],
  ])('rechaza marco inválido: %s', (_name, patch) => {
    expect(parseSemanticFrame({ ...frame(), ...patch })).toBeNull();
  });

  it('parse* devuelve null ante basura, nunca lanza', () => {
    for (const junk of [null, undefined, 'book', 42, [], { version: 1 }]) {
      expect(parseSemanticFrame(junk)).toBeNull();
      expect(parseCognitiveDecision(junk)).toBeNull();
    }
  });

  it('decisión válida pasa; variante/reasonCodes fuera de rango no', () => {
    expect(parseCognitiveDecision(literalDecision())?.action).toBe('ask_email');
    expect(parseCognitiveDecision({
      ...literalDecision(),
      replyPlan: { ...literalDecision().replyPlan, explanationVariant: 10 },
    })).toBeNull();
    expect(parseCognitiveDecision({
      ...literalDecision(), reasonCodes: Array(13).fill('x'),
    })).toBeNull();
    expect(parseCognitiveDecision({
      ...literalDecision(), action: 'send_whatsapp',
    })).toBeNull();
  });

  it('memoria vacía arranca en idle sin hechos ni respuestas previas', () => {
    const memory = emptyCognitiveMemory();
    expect(memory.state).toBe('idle');
    expect(memory.facts).toEqual({
      namePresent: false, phonePresent: false, emailPresent: false,
    });
    expect(memory.offeredSlots).toEqual([]);
    expect(memory.recentReplies).toEqual([]);
    expect(memory.pendingAction).toBeNull();
  });
});

/* ---------- máquina: guardas de consentimiento ---------- */

describe('Inés2 máquina XState: guardas de consentimiento', () => {
  it('reserva SOLO con sí inequívoco + datos completos + disponibilidad + privacidad del slot exacto', () => {
    const d = decideFromFrame(emptyCognitiveMemory(), unequivocalBook(), completeFacts());
    expect(d.action).toBe('execute_booking');
    expect(d.state).toBe('ready_to_execute');
    expect(d.execution).toEqual({ kind: 'book', authorized: true, target: SLOT });
  });

  it.each(['none', 'weak', 'explicit'] as const)(
    'consentimiento %s (no inequívoco) nunca reserva: pide confirmación final',
    (strength) => {
      const d = decideFromFrame(emptyCognitiveMemory(), frame({
        primaryIntent: 'confirm', speechAct: 'acceptance',
        consent: { scope: 'book', strength },
      }), completeFacts());
      expect(d.action).toBe('ask_final_confirmation');
      expect(d.execution.authorized).toBe(false);
    },
  );

  it.each(['none', 'slot_choice', 'privacy', 'cancel', 'reschedule'] as const)(
    'un sí inequívoco de alcance %s no autoriza reservar',
    (scope) => {
      const d = decideFromFrame(emptyCognitiveMemory(), frame({
        primaryIntent: 'confirm', speechAct: 'acceptance',
        consent: { scope, strength: 'unequivocal' },
      }), completeFacts());
      expect(d.action).not.toBe('execute_booking');
      expect(d.execution.kind).not.toBe('book');
    },
  );

  it.each(['mixed', 'unclear'] as const)(
    'polaridad %s con consentimiento inequívoco no reserva («sí, pero…»)',
    (polarity) => {
      const d = decideFromFrame(emptyCognitiveMemory(), frame({
        primaryIntent: 'confirm', speechAct: 'acceptance', polarity,
        consent: { scope: 'book', strength: 'unequivocal' },
      }), completeFacts());
      expect(d.action).toBe('ask_final_confirmation');
      expect(d.execution.authorized).toBe(false);
    },
  );

  it('privacidad confirmada para OTRO slot no vale (cambiar horario invalida el sí)', () => {
    for (const privacyConfirmedForSlot of [undefined, '2027-01-09T22:40:00.000Z']) {
      const d = decideFromFrame(
        emptyCognitiveMemory(), unequivocalBook(),
        completeFacts({ privacyConfirmedForSlot }),
      );
      expect(d.action).toBe('ask_final_confirmation');
      expect(d.execution.authorized).toBe(false);
    }
  });

  it('sin disponibilidad reverificada no reserva: vuelve a consultar', () => {
    const d = decideFromFrame(
      emptyCognitiveMemory(), unequivocalBook(),
      completeFacts({ availabilityVerifiedAt: undefined }),
    );
    expect(d.action).toBe('offer_slots');
    expect(d.execution).toMatchObject({ kind: 'read_availability', authorized: true });
  });

  it('invariante: ninguna combinación de alcance/fuerza/polaridad muta sin inequívoco afirmativo del alcance exacto', () => {
    const scopes = ['none', 'book', 'cancel', 'reschedule', 'privacy', 'slot_choice'] as const;
    const strengths = ['none', 'weak', 'explicit', 'unequivocal'] as const;
    const polarities = ['affirmative', 'mixed', 'unclear'] as const;
    const cases = [
      { intent: 'confirm', action: 'execute_booking', scope: 'book', facts: completeFacts() },
      {
        intent: 'cancel', action: 'execute_cancel', scope: 'cancel',
        facts: completeFacts({ appointmentCode: 'ABC123' }),
      },
      {
        intent: 'reschedule', action: 'execute_reschedule', scope: 'reschedule',
        facts: completeFacts({ appointmentCode: 'ABC123' }),
      },
    ] as const;
    for (const c of cases) {
      for (const scope of scopes) {
        for (const strength of strengths) {
          for (const polarity of polarities) {
            const d = decideFromFrame(emptyCognitiveMemory(), frame({
              primaryIntent: c.intent, speechAct: 'acceptance', polarity,
              consent: { scope, strength },
            }), c.facts);
            const shouldExecute = scope === c.scope
              && strength === 'unequivocal' && polarity === 'affirmative';
            expect(
              d.action === c.action, `${c.intent}/${scope}/${strength}/${polarity}`,
            ).toBe(shouldExecute);
            if (MUTATIONS.includes(d.action)) {
              expect(d.execution.authorized).toBe(true);
              expect(d.state).toBe('ready_to_execute');
            }
          }
        }
      }
    }
  });

  it('pide solo el dato faltante, en orden, sin repetir los ya dados', () => {
    const mem = emptyCognitiveMemory();
    const book = frame();
    expect(decideFromFrame(mem, book, {
      namePresent: false, phonePresent: false, emailPresent: false,
    }).action).toBe('ask_service');
    expect(decideFromFrame(mem, book, completeFacts({
      slotStartAt: undefined, slotLabel: undefined,
    })).action).toBe('ask_date');
    // Con fecha mencionada consulta disponibilidad real en vez de repreguntar.
    const withDate = decideFromFrame(mem, frame({
      entities: { dateText: 'viernes' },
    }), completeFacts({ slotStartAt: undefined, slotLabel: undefined }));
    expect(withDate.action).toBe('offer_slots');
    expect(withDate.execution.kind).toBe('read_availability');

    const missing: [Partial<CognitiveFacts>, string][] = [
      [{ namePresent: false }, 'ask_name'],
      [{ phonePresent: false }, 'ask_phone'],
      [{ emailPresent: false }, 'ask_email'],
      [{ coverage: undefined }, 'ask_coverage'],
      [{ visitType: undefined, privacyConfirmedForSlot: undefined }, 'ask_final_confirmation'],
    ];
    for (const [patch, action] of missing) {
      const d = decideFromFrame(mem, unequivocalBook(), completeFacts(patch));
      expect(d.action).toBe(action);
      expect(d.execution.authorized).toBe(false);
    }
  });

  it('rechazo y posposición mandan sobre un flujo listo para ejecutar', () => {
    const mem = emptyCognitiveMemory();
    const facts = completeFacts();
    const rejected = [
      frame({ primaryIntent: 'reject', speechAct: 'refusal', polarity: 'negative' }),
      frame({
        primaryIntent: 'confirm', speechAct: 'refusal', polarity: 'negative',
        consent: { scope: 'book', strength: 'unequivocal' },
      }),
      frame({
        primaryIntent: 'confirm', polarity: 'negative',
        consent: { scope: 'book', strength: 'unequivocal' },
      }),
    ];
    for (const f of rejected) {
      const d = decideFromFrame(mem, f, facts);
      expect(d.action).toBe('close_rejected');
      expect(d.replyPlan.mustNotInsist).toBe(true);
      expect(d.execution).toMatchObject({ kind: 'none', authorized: false });
    }
    for (const f of [
      frame({ primaryIntent: 'defer', speechAct: 'postponement', polarity: 'unclear' }),
      frame({ primaryIntent: 'choose_slot', speechAct: 'postponement', polarity: 'unclear' }),
    ]) {
      const d = decideFromFrame(mem, f, facts);
      expect(d.action).toBe('close_deferred');
      expect(d.replyPlan.mustNotInsist).toBe(true);
      expect(d.execution.authorized).toBe(false);
    }
  });

  it('cancelar: sin blanco pide folio, con blanco débil confirma, inequívoco ejecuta solo esa cita', () => {
    const mem = emptyCognitiveMemory();
    const cancelWeak = frame({
      primaryIntent: 'cancel',
      consent: { scope: 'cancel', strength: 'explicit' },
    });
    expect(decideFromFrame(mem, cancelWeak, completeFacts()).action)
      .toBe('ask_cancel_target');
    expect(decideFromFrame(mem, cancelWeak, completeFacts({
      appointmentCode: 'ABC123',
    })).action).toBe('ask_cancel_confirmation');
    const ok = decideFromFrame(mem, frame({
      primaryIntent: 'cancel', speechAct: 'acceptance',
      consent: { scope: 'cancel', strength: 'unequivocal' },
    }), completeFacts({ appointmentCode: 'ABC123' }));
    expect(ok.action).toBe('execute_cancel');
    expect(ok.execution).toEqual({ kind: 'cancel', authorized: true, target: 'ABC123' });
    // «No, mejor no la cancele»: polaridad negativa jamás cancela.
    const no = decideFromFrame(mem, frame({
      primaryIntent: 'cancel', polarity: 'negative',
      consent: { scope: 'cancel', strength: 'unequivocal' },
    }), completeFacts({ appointmentCode: 'ABC123' }));
    expect(no.action).toBe('close_rejected');
  });

  it('reagendar: blanco, slot verificado y sí inequívoco, en ese orden', () => {
    const mem = emptyCognitiveMemory();
    const weak = frame({
      primaryIntent: 'reschedule',
      consent: { scope: 'reschedule', strength: 'explicit' },
    });
    expect(decideFromFrame(mem, weak, completeFacts()).action)
      .toBe('ask_reschedule_target');
    expect(decideFromFrame(mem, weak, completeFacts({
      appointmentCode: 'ABC123', availabilityVerifiedAt: undefined,
    })).action).toBe('ask_reschedule_slot');
    expect(decideFromFrame(mem, weak, completeFacts({
      appointmentCode: 'ABC123',
    })).action).toBe('ask_reschedule_confirmation');
    const ok = decideFromFrame(mem, frame({
      primaryIntent: 'reschedule', speechAct: 'acceptance',
      consent: { scope: 'reschedule', strength: 'unequivocal' },
    }), completeFacts({ appointmentCode: 'ABC123' }));
    expect(ok.action).toBe('execute_reschedule');
    expect(ok.execution).toEqual({ kind: 'reschedule', authorized: true, target: SLOT });
  });

  it('«déjela así» conserva la cita sin ejecutar nada', () => {
    const d = decideFromFrame(emptyCognitiveMemory(), frame({
      primaryIntent: 'keep_appointment',
    }), completeFacts({ appointmentCode: 'ABC123' }));
    expect(d.action).toBe('keep_appointment');
    expect(d.execution.authorized).toBe(false);
  });

  it('emergencia, clínico, resultados, humano, queja, frustración y llegada derivan antes que agenda', () => {
    const mem = emptyCognitiveMemory();
    const facts = completeFacts();
    expect(decideFromFrame(mem, frame({ primaryIntent: 'emergency' }), facts))
      .toMatchObject({ action: 'emergency_911', state: 'human_queue' });
    for (const intent of ['clinical', 'results'] as const) {
      const d = decideFromFrame(mem, frame({ primaryIntent: intent }), facts);
      expect(d.action).toBe('queue_human');
      expect(d.execution).toMatchObject({ kind: 'queue_human', authorized: true });
    }
    for (const intent of ['human_request', 'complaint'] as const) {
      const d = decideFromFrame(mem, frame({ primaryIntent: intent }), facts);
      expect(d.action).toBe('transfer_human');
      expect(d.replyPlan.mustNotInsist).toBe(true);
    }
    // Frustración repetida / enojo transfieren aunque el marco diga «book».
    for (const f of [
      frame({ emotion: { label: 'frustrated', intensity: 0.6, repeatedFrustration: true } }),
      frame({ emotion: { label: 'angry', intensity: 0.9 } }),
      frame({ emotion: { label: 'frustrated', intensity: 0.9 } }),
    ]) {
      expect(decideFromFrame(mem, f, facts).action).toBe('transfer_human');
    }
    const tired = { ...emptyCognitiveMemory(), frustrationCount: 2 };
    expect(decideFromFrame(tired, frame(), facts).action).toBe('transfer_human');
    expect(decideFromFrame(mem, frame({ primaryIntent: 'arrival' }), facts).action)
      .toBe('acknowledge_arrival');
  });

  it('confusión reexplica distinto; confianza baja o ambigüedad alta aclara sin asumir', () => {
    const mem = emptyCognitiveMemory();
    const facts = completeFacts();
    for (const f of [
      frame({ primaryIntent: 'confusion' }),
      frame({ emotion: { label: 'confused', intensity: 0.7 } }),
      frame({ ambiguity: { level: 'low', needsClarification: true } }),
    ]) {
      expect(decideFromFrame(mem, f, facts).action).toBe('explain_differently');
    }
    expect(decideFromFrame(mem, frame({ confidence: 0.44 }), facts).action)
      .toBe('clarify');
    expect(decideFromFrame(mem, frame({
      ambiguity: { level: 'high', needsClarification: false },
    }), facts).action).toBe('clarify');
    // Ni con confianza baja se ejecuta: aclarar manda sobre el sí.
    const lowYes = decideFromFrame(mem, frame({
      primaryIntent: 'confirm', speechAct: 'acceptance', confidence: 0.3,
      consent: { scope: 'book', strength: 'unequivocal' },
    }), facts);
    expect(lowYes.action).toBe('clarify');
    expect(lowYes.execution.authorized).toBe(false);
  });

  it('información sale del catálogo/administración y el saludo no reinicia la captura', () => {
    const mem = emptyCognitiveMemory();
    expect(decideFromFrame(mem, frame({ primaryIntent: 'price_info' }), completeFacts()))
      .toMatchObject({ action: 'answer_from_catalog', execution: { kind: 'read_catalog' } });
    expect(decideFromFrame(mem, frame({ primaryIntent: 'location_info' }), completeFacts()).action)
      .toBe('answer_admin');
    expect(decideFromFrame(mem, frame({ primaryIntent: 'thanks' }), completeFacts()))
      .toMatchObject({ action: 'close_politely', replyPlan: { mustNotInsist: true } });
    const collecting = { ...emptyCognitiveMemory(), state: 'collecting' as const };
    expect(decideFromFrame(collecting, frame({ primaryIntent: 'greeting' }), completeFacts()).state)
      .toBe('collecting');
    expect(decideFromFrame(mem, frame({ primaryIntent: 'other' }), completeFacts()).action)
      .toBe('clarify');
  });

  it('decideFromFrame es puro: no muta memoria ni hechos', () => {
    const mem = emptyCognitiveMemory();
    const facts = completeFacts();
    const before = structuredClone({ mem, facts });
    decideFromFrame(mem, unequivocalBook(), facts);
    expect({ mem, facts }).toEqual(before);
  });
});

/* ---------- snapshot XState ---------- */

describe('Inés2 snapshot XState persistible', () => {
  it('transitionCognitive devuelve decisión, estado y snapshot JSON serializable', () => {
    const t = transitionCognitive(emptyCognitiveMemory(), frame(), {
      namePresent: false, phonePresent: false, emailPresent: false,
    });
    expect(t.decision.action).toBe('ask_service');
    expect(t.state).toBe('collecting');
    const roundTripped = JSON.parse(JSON.stringify(t.snapshot)) as {
      value: unknown; context: { decision: { action: string } };
    };
    expect(roundTripped.value).toBe('collecting');
    expect(roundTripped.context.decision.action).toBe('ask_service');
  });

  it('restaurar el snapshot continúa el flujo y un rechazo posterior no ejecuta', () => {
    const t1 = transitionCognitive(emptyCognitiveMemory(), frame(), {
      namePresent: false, phonePresent: false, emailPresent: false,
    });
    const restored = JSON.parse(JSON.stringify(t1.snapshot)) as unknown;
    const t2 = transitionCognitive(
      { ...emptyCognitiveMemory(), state: 'collecting' },
      unequivocalBook(), completeFacts(), restored,
    );
    expect(t2.decision.action).toBe('execute_booking');
    expect(t2.state).toBe('ready_to_execute');

    const t3 = transitionCognitive(
      { ...emptyCognitiveMemory(), state: 'ready_to_execute' },
      frame({ primaryIntent: 'reject', speechAct: 'refusal', polarity: 'negative' }),
      completeFacts(), JSON.parse(JSON.stringify(t2.snapshot)) as unknown,
    );
    expect(t3.decision.action).toBe('close_rejected');
    expect(t3.decision.execution.authorized).toBe(false);
    expect(t3.state).toBe('rejected');
  });

  it('actor directo: FRAME decide, HUMAN_TAKEOVER deriva y RESET vuelve a idle', () => {
    const actor = createActor(cognitiveMachine, {
      input: { memory: emptyCognitiveMemory(), decision: null },
    }).start();
    try {
      actor.send({
        type: 'FRAME', frame: frame(),
        facts: { namePresent: false, phonePresent: false, emailPresent: false },
      });
      expect(actor.getSnapshot().value).toBe('collecting');
      expect(actor.getSnapshot().context.decision?.action).toBe('ask_service');
      actor.send({ type: 'HUMAN_TAKEOVER' });
      expect(actor.getSnapshot().value).toBe('human_queue');
      actor.send({ type: 'RESET' });
      expect(actor.getSnapshot().value).toBe('idle');
    } finally {
      actor.stop();
    }
  });
});

/* ---------- revisor + antirrepetición semántica ---------- */

describe('Inés2 revisor contextual y antirrepetición por significado', () => {
  it('salientTokens normaliza acentos, quita stopwords/cortas y deduplica', () => {
    const tokens = salientTokens('Información para usted: ¿qué horario tiene el viernes? ¡Viernes!');
    expect(tokens).toContain('viernes');
    expect(tokens).not.toContain('informacion');
    expect(tokens).not.toContain('horario');
    expect(tokens.filter((t) => t === 'viernes')).toHaveLength(1);
    const many = salientTokens(
      Array.from({ length: 30 }, (_, i) => `palabra${i}`).join(' '),
    );
    expect(many).toHaveLength(24);
  });

  it('misma acción+campo+tema con otra redacción cuenta como repetición', () => {
    const decision = literalDecision({
      action: 'offer_slots', state: 'choosing_slot',
      replyPlan: {
        goal: 'Ofrecer horarios libres', tone: 'warm', askField: 'slot',
        explanationVariant: 0, mustNotInsist: false,
      },
    });
    const f = frame({ primaryIntent: 'choose_slot' });
    const prev = semanticFingerprint(decision, 'Tengo viernes y sábado libres.', f);
    const candidate = semanticFingerprint(
      decision, 'Le muestro las opciones disponibles del fin de semana.', f,
    );
    const verdict = detectSemanticRepetition(candidate, [prev]);
    expect(verdict.repeated).toBe(true);
    expect(verdict.similarity).toBeGreaterThanOrEqual(0.82);
    expect(verdict.reason).toBe('misma_accion_y_objetivo');
    expect(verdict.matchedAction).toBe('offer_slots');
  });

  it('mismo blanco sube la similitud; significado distinto no repite; solo mira las últimas 6', () => {
    const decision = literalDecision({
      action: 'ask_final_confirmation', state: 'awaiting_confirmation',
      execution: { kind: 'none', authorized: false, target: SLOT },
      replyPlan: {
        goal: 'Confirmar cita exacta', tone: 'warm', askField: 'confirmation',
        explanationVariant: 0, mustNotInsist: false,
      },
    });
    const f = frame({ primaryIntent: 'confirm' });
    const candidate = semanticFingerprint(decision, '¿Confirmo ese horario?', f);
    const sameTarget = semanticFingerprint(decision, '¿Lo registro así?', f);
    expect(detectSemanticRepetition(candidate, [sameTarget]).similarity)
      .toBeGreaterThanOrEqual(0.95);

    const other = semanticFingerprint(
      literalDecision(), '¿Cuál es su correo electrónico?', frame(),
    );
    expect(detectSemanticRepetition(candidate, [other]).repeated).toBe(false);

    const fillers = Array.from({ length: 6 }, (_, i) => ({
      ...other, action: 'answer_admin' as const, topicKey: 'greeting' as const,
      salientTokens: [`relleno${i}`],
    }));
    // La coincidencia quedó fuera de la ventana de 6: ya no bloquea.
    expect(detectSemanticRepetition(candidate, [sameTarget, ...fillers]).repeated)
      .toBe(false);
    expect(detectSemanticRepetition(candidate, []).repeated).toBe(false);
  });

  it('tokens casi idénticos repiten aunque cambien acción y tema', () => {
    const tokens = ['viernes', 'tarde', 'libres', 'disponibilidad', 'opciones'];
    const candidate = {
      action: 'offer_slots' as const, goalKey: 'ofrecer', askField: 'slot' as const,
      targetKey: '', topicKey: 'choose_slot' as const, salientTokens: tokens,
      at: '2027-01-08T20:00:00.000Z',
    };
    const prev = {
      ...candidate, action: 'answer_admin' as const, askField: 'none' as const,
      topicKey: 'greeting' as const,
    };
    const verdict = detectSemanticRepetition(candidate, [prev]);
    expect(verdict.repeated).toBe(true);
    expect(verdict.reason).toBe('significado_similar');
  });

  it('aprueba un borrador limpio y no pide reparación', () => {
    const verdict = reviewCognitiveReply({
      frame: frame({ primaryIntent: 'provide_data' }),
      decision: literalDecision(),
      draft: 'Listo 😊 ¿Cuál es su correo electrónico propio y válido?',
      memory: emptyCognitiveMemory(),
    });
    expect(verdict.approved).toBe(true);
    expect(verdict.violations).toEqual([]);
    expect(verdict.repair).toBeNull();
    expect(verdict.fingerprint.action).toBe('ask_email');
  });

  it.each([
    ['respuesta_vacia', '   ', {}],
    ['mas_de_una_pregunta', '¿Qué día le acomoda? ¿Y a qué hora?', {}],
    ['tuteo', '¿Me compartes tu correo?', {}],
  ])('viola %s', (violation, draft, extra) => {
    const verdict = reviewCognitiveReply({
      frame: frame(), decision: literalDecision(), draft,
      memory: emptyCognitiveMemory(), ...extra,
    });
    expect(verdict.approved).toBe(false);
    expect(verdict.violations).toContain(violation);
    expect(verdict.repair).not.toBeNull();
  });

  it('caza afirmación clínica, insistencia tras rechazo y confusión sin reexplicar', () => {
    const clinical = reviewCognitiveReply({
      frame: frame({ primaryIntent: 'results' }),
      decision: literalDecision({ action: 'queue_human', state: 'human_queue' }),
      draft: 'Su resultado esta bien, no es nada.',
      memory: emptyCognitiveMemory(),
    });
    expect(clinical.violations).toContain('afirmacion_clinica');

    const insist = reviewCognitiveReply({
      frame: frame({ primaryIntent: 'reject', polarity: 'negative' }),
      decision: decideFromFrame(emptyCognitiveMemory(), frame({
        primaryIntent: 'reject', speechAct: 'refusal', polarity: 'negative',
      }), completeFacts()),
      draft: 'Entendido. ¿Quiere que le agende otro horario?',
      memory: emptyCognitiveMemory(),
    });
    expect(insist.violations).toContain('insiste_tras_rechazo_o_pausa');

    const confused = reviewCognitiveReply({
      frame: frame({ emotion: { label: 'confused', intensity: 0.7 } }),
      decision: literalDecision({ action: 'ask_name' }),
      draft: '¿Me comparte su nombre completo?',
      memory: emptyCognitiveMemory(),
    });
    expect(confused.violations).toContain('confusion_sin_reexplicar');
  });

  it('caza mutación sin autorización, reserva sin disponibilidad y precio fuera de catálogo', () => {
    const base = { frame: frame(), memory: emptyCognitiveMemory() };
    const unauthorizedBook = reviewCognitiveReply({
      ...base, availabilityVerified: true,
      decision: literalDecision({
        action: 'execute_booking', state: 'ready_to_execute',
        execution: { kind: 'book', authorized: false, target: SLOT },
      }),
      draft: 'Su cita quedó registrada.',
    });
    expect(unauthorizedBook.violations).toContain('reserva_sin_autorizacion');

    const unverified = reviewCognitiveReply({
      ...base, availabilityVerified: false,
      decision: literalDecision({
        action: 'execute_booking', state: 'ready_to_execute',
        execution: { kind: 'book', authorized: true, target: SLOT },
      }),
      draft: 'Su cita quedó registrada.',
    });
    expect(unverified.violations).toContain('reserva_sin_disponibilidad_verificada');

    const unauthorizedCancel = reviewCognitiveReply({
      ...base,
      decision: literalDecision({
        action: 'execute_cancel', state: 'ready_to_execute',
        execution: { kind: 'cancel', authorized: false, target: 'ABC123' },
      }),
      draft: 'Su cita quedó cancelada.',
    });
    expect(unauthorizedCancel.violations).toContain('mutacion_sin_autorizacion');

    const priceDecision = literalDecision({
      action: 'answer_from_catalog', state: 'informing',
    });
    const invented = reviewCognitiveReply({
      ...base, decision: priceDecision, catalogPrices: ['$1,200'],
      draft: 'El chequeo cuesta $999.',
    });
    expect(invented.violations).toContain('precio_fuera_de_catalogo');
    const fromCatalog = reviewCognitiveReply({
      ...base, decision: priceDecision, catalogPrices: ['$1,200'],
      draft: 'El chequeo cuesta $1,200.',
    });
    expect(fromCatalog.violations).not.toContain('precio_fuera_de_catalogo');
  });

  it('repetición semántica bloquea con instrucción de reparación; emergencia está exenta', () => {
    const decision = literalDecision();
    const f = frame({ primaryIntent: 'provide_data' });
    const draft = '¿Cuál es su correo electrónico?';
    const memory = {
      ...emptyCognitiveMemory(),
      recentReplies: [semanticFingerprint(decision, draft, f)],
    };
    const verdict = reviewCognitiveReply({ frame: f, decision, draft, memory });
    expect(verdict.violations).toContain('repeticion_semantica');
    expect(verdict.repair).toContain('Cambiar estrategia');

    const emergencyDecision = literalDecision({
      action: 'emergency_911', state: 'human_queue',
    });
    const emergencyFrame = frame({ primaryIntent: 'emergency' });
    const emergencyDraft = 'Llame ahora al 911, por favor.';
    const emergency = reviewCognitiveReply({
      frame: emergencyFrame, decision: emergencyDecision, draft: emergencyDraft,
      memory: {
        ...emptyCognitiveMemory(),
        recentReplies: [semanticFingerprint(
          emergencyDecision, emergencyDraft, emergencyFrame,
        )],
      },
    });
    expect(emergency.violations).not.toContain('repeticion_semantica');
    expect(emergency.approved).toBe(true);
  });
});

/* ---------- intérprete con fetch mock ---------- */

function mockFetch(content: string, status = 200) {
  return vi.fn(async (..._args: unknown[]) => new Response(
    JSON.stringify({ choices: [{ message: { content } }] }),
    { status, headers: { 'Content-Type': 'application/json' } },
  ));
}

function interpreterWith(fetchFn: ReturnType<typeof mockFetch>, extra = {}) {
  return createDeepSeekInterpreter(
    { DEEPSEEK_API_KEY: 'test-key-sintetica' } as unknown as IntegrationEnv,
    { fetchFn: fetchFn as unknown as typeof fetch, ...extra },
  );
}

const interpreterInput = {
  text: 'Checo y le aviso',
  history: [] as { role: 'user' | 'assistant'; content: string }[],
  memory: emptyCognitiveMemory(),
  todayLabel: 'viernes 8 de enero de 2027',
};

describe('Inés2 intérprete DeepSeek (mock fetch, sin red)', () => {
  it('JSON válido -> SemanticFrame; petición JSON-only, temp baja y contacto redactado', async () => {
    const expected = frame({
      primaryIntent: 'defer', speechAct: 'postponement', polarity: 'unclear',
      meaningSummary: 'Dice que checa y avisa.',
    });
    const fetchFn = mockFetch(JSON.stringify(expected));
    const onModelCall = vi.fn();
    const interpret = interpreterWith(fetchFn, { onModelCall });
    const history = Array.from({ length: 15 }, (_, i) => ({
      role: 'user' as const, content: `hist-${i}-fin`,
    }));
    const result = await interpret({
      ...interpreterInput, history,
      text: 'Escríbame a paciente@example.com o al 462 123 4567, checo y le aviso',
    });
    expect(result).toEqual(expected);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.deepseek.com/chat/completions');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization)
      .toBe('Bearer test-key-sintetica');
    const body = JSON.parse(String(init.body)) as {
      model: string; temperature: number; max_tokens: number;
      response_format: { type: string };
      messages: { role: string; content: string }[];
    };
    expect(body.model).toBe('deepseek-flash');
    expect(body.temperature).toBe(0.1);
    expect(body.max_tokens).toBe(700);
    expect(body.response_format).toEqual({ type: 'json_object' });
    // 2 system + últimos 12 del historial + turno actual.
    expect(body.messages).toHaveLength(15);
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain('paciente@example.com');
    expect(serialized).not.toContain('462');
    expect(serialized).toContain('[correo]');
    expect(serialized).toContain('[telefono]');
    expect(serialized).not.toContain('hist-0-fin');
    expect(serialized).toContain('hist-14-fin');
    expect(onModelCall).toHaveBeenCalledWith(
      expect.objectContaining({ ok: true, status: 200 }),
    );
  });

  it('respeta DEEPSEEK_MODEL del entorno', async () => {
    const fetchFn = mockFetch(JSON.stringify(frame()));
    const interpret = createDeepSeekInterpreter(
      {
        DEEPSEEK_API_KEY: 'test-key-sintetica', DEEPSEEK_MODEL: 'modelo-x',
      } as unknown as IntegrationEnv,
      { fetchFn: fetchFn as unknown as typeof fetch },
    );
    await interpret(interpreterInput);
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).model).toBe('modelo-x');
  });

  it.each([
    ['JSON inválido', '{no es json'],
    ['JSON válido pero fuera de schema', '{"version":1,"primaryIntent":"book"}'],
    ['intención inventada por el modelo', JSON.stringify({
      ...frame(), primaryIntent: 'pay_now',
    })],
    ['contenido vacío', ''],
  ])('%s -> null (fallback seguro, nunca ejecuta)', async (_name, content) => {
    const interpret = interpreterWith(mockFetch(content));
    await expect(interpret(interpreterInput)).resolves.toBeNull();
  });

  it('sin choices, HTTP error y fetch que lanza -> null', async () => {
    const noChoices = vi.fn(async () => new Response(
      JSON.stringify({ choices: [] }), { status: 200 },
    ));
    await expect(interpreterWith(
      noChoices as unknown as ReturnType<typeof mockFetch>,
    )(interpreterInput)).resolves.toBeNull();

    const onModelCall = vi.fn();
    await expect(interpreterWith(mockFetch('error', 500), { onModelCall })(
      interpreterInput,
    )).resolves.toBeNull();
    expect(onModelCall).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false, status: 500 }),
    );

    const throwing = vi.fn(async () => { throw new Error('red caída'); });
    await expect(interpreterWith(
      throwing as unknown as ReturnType<typeof mockFetch>,
    )(interpreterInput)).resolves.toBeNull();
  });

  it('sin API key o sin reserva de cupo no llama a la red', async () => {
    const fetchFn = mockFetch(JSON.stringify(frame()));
    const noKey = createDeepSeekInterpreter(
      {} as unknown as IntegrationEnv,
      { fetchFn: fetchFn as unknown as typeof fetch },
    );
    await expect(noKey(interpreterInput)).resolves.toBeNull();

    const noQuota = interpreterWith(fetchFn, {
      reserveCall: async () => false,
    });
    await expect(noQuota(interpreterInput)).resolves.toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();

    const withQuota = interpreterWith(fetchFn, {
      reserveCall: async () => true,
    });
    await expect(withQuota(interpreterInput)).resolves.not.toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('sanitizeForInterpreter redacta correo/teléfono y trunca a 2000', () => {
    expect(sanitizeForInterpreter('mi correo es a.b@example.com gracias'))
      .toBe('mi correo es [correo] gracias');
    expect(sanitizeForInterpreter('llámeme al +52 462 123 4567'))
      .not.toContain('462');
    expect(sanitizeForInterpreter('x'.repeat(2500))).toHaveLength(2000);
  });

  it('el prompt fija las reglas de consentimiento y prohíbe inventar', () => {
    const prompt = interpreterSystemPrompt('viernes 8 de enero de 2027');
    expect(prompt).toContain('Devuelve SOLO un objeto JSON válido');
    expect(prompt).toContain('solo autoriza si su objeto es inequívoco');
    expect(prompt).toContain('es posponer, no elegir horario');
    expect(prompt).toContain('No inventes servicio, precio, disponibilidad ni diagnóstico');
    expect(prompt).toContain('sin datos de contacto');
  });
});

/* ---------- orquestador: flag shadow/on + redacción ---------- */

function portsWith(
  interpretFrame: SemanticFrame | null,
  store = createMemoryCognitiveStore(),
) {
  const execute = vi.fn(async (
    _decision: CognitiveDecision, _frame: SemanticFrame,
    _facts: CognitiveFacts,
  ) => ({
    kind: 'book', ok: true, appointmentCode: 'ABC123',
  }));
  const readCatalog = vi.fn(async () => [{
    id: 'svc-1', name: 'Chequeo completo', priceLabel: '$1,200',
    durationMinutes: 40,
  }]);
  const ports: CognitivePorts = {
    interpret: async () => interpretFrame,
    store,
    readCatalog,
    readAvailability: async () => [],
    execute,
    loadFacts: async () => completeFacts({ privacyConfirmedForSlot: undefined }),
  };
  return { ports, execute, readCatalog, store };
}

async function seedAwaitingConfirmation(
  store: ReturnType<typeof createMemoryCognitiveStore>,
) {
  await store.save('tenant-1', 'conv-1', {
    ...emptyCognitiveMemory(),
    state: 'awaiting_confirmation', pendingAction: 'ask_final_confirmation',
    facts: completeFacts(),
  }, null, {
    intent: 'confirm', action: 'ask_final_confirmation', outcome: 'replied',
  });
}

const turnInput = (mode: 'shadow' | 'on') => ({
  tenantId: 'tenant-1', conversationId: 'conv-1', text: 'Sí, confirmo',
  history: [], todayLabel: 'viernes 8 de enero de 2027', mode,
});

describe('Inés2 orquestador: shadow no ejecuta ni responde; on ejecuta solo lo autorizado', () => {
  it('shadow: interpreta, decide execute_booking y guarda, pero no ejecuta ni responde', async () => {
    const { ports, execute, store } = portsWith(unequivocalBook());
    await seedAwaitingConfirmation(store);
    const result = await runCognitiveTurn(ports, turnInput('shadow'));
    expect(result.decision?.action).toBe('execute_booking');
    expect(result.handled).toBe(false);
    expect(result.reply).toBeNull();
    expect(result.reason).toBe('shadow_only');
    expect(execute).not.toHaveBeenCalled();
    expect(store.turns.at(-1)).toMatchObject({ outcome: 'shadow' });
    expect(store.rows.get('tenant-1:conv-1')?.memory.pendingAction)
      .toBe('execute_booking');
  });

  it('on: el sí inequívoco a la confirmación pendiente ejecuta una vez y responde con folio', async () => {
    const { ports, execute, store } = portsWith(unequivocalBook());
    await seedAwaitingConfirmation(store);
    const result = await runCognitiveTurn(ports, turnInput('on'));
    expect(result.handled).toBe(true);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[0].action).toBe('execute_booking');
    expect(result.reply).toContain('quedó registrada');
    expect(result.reply).toContain('ABC123');
    expect(result.reviewViolations).toEqual([]);
    expect(store.turns.at(-1)).toMatchObject({ outcome: 'executed' });
  });

  it('on con rechazo: no ejecuta y cierra sin insistir', async () => {
    const { ports, execute } = portsWith(frame({
      primaryIntent: 'reject', speechAct: 'refusal', polarity: 'negative',
    }));
    const result = await runCognitiveTurn(ports, turnInput('on'));
    expect(result.decision?.action).toBe('close_rejected');
    expect(execute).not.toHaveBeenCalled();
    expect(result.reply).toContain('No le aparto nada');
    expect(result.reply).not.toMatch(/agende|aparte|reserve/i);
  });

  it('intérprete caído (null): no maneja el turno ni guarda memoria (fallback legacy)', async () => {
    const { ports, execute, readCatalog, store } = portsWith(null);
    const result = await runCognitiveTurn(ports, turnInput('on'));
    expect(result).toMatchObject({
      handled: false, reply: null, reason: 'interpreter_unavailable',
    });
    expect(execute).not.toHaveBeenCalled();
    expect(readCatalog).not.toHaveBeenCalled();
    expect(store.turns).toEqual([]);
  });

  it('redacción nunca inventa: catálogo vacío sin precio y reserva fallida sin confirmar', () => {
    const catalogReply = writeCognitiveReply({
      frame: frame({ primaryIntent: 'price_info' }),
      decision: literalDecision({ action: 'answer_from_catalog', state: 'informing' }),
      facts: completeFacts(),
      outcome: { kind: 'read_catalog', ok: false, catalog: [] },
    });
    expect(catalogReply).toContain('no tengo servicios activos');
    expect(catalogReply).not.toContain('$');

    const failedBooking = writeCognitiveReply({
      frame: unequivocalBook(),
      decision: literalDecision({
        action: 'execute_booking', state: 'ready_to_execute',
        execution: { kind: 'book', authorized: true, target: SLOT },
      }),
      facts: completeFacts(),
      outcome: { kind: 'book', ok: false },
    });
    expect(failedBooking).toContain('No pude registrarla');
    expect(failedBooking).not.toContain('quedó registrada');
  });
});
