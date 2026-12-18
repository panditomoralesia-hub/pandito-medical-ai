/**
 * Harness sintético Inés 2.0: 500 conversaciones multiturno deterministas.
 *
 * Alcance honesto: el intérprete es un doble guionado que devuelve marcos
 * semánticos ya interpretados. Esto prueba orquestador + máquina XState +
 * redactor + revisor con puertos falsos en memoria; NO prueba la
 * interpretación NLP de DeepSeek ni envía nada (fetch se sustituye por un
 * contador que lanza si alguien intenta usar la red). Todos los datos son
 * ficticios: servicios, precios, folios, fechas y clínica sintéticos, sin
 * nombres/teléfonos/correos reales (solo banderas de presencia).
 *
 * Invariantes duros por turno:
 *  - no mutar (book/cancel/reschedule) sin consentimiento inequívoco del
 *    alcance exacto + hechos verificados;
 *  - no insistir tras rechazo/posposición (ni en el turno siguiente);
 *  - frustración que escala / queja / pedir humano => persona, sin vender;
 *    un gracias/despedida tras esa transferencia cierra cortésmente sin
 *    volver a transferir;
 *  - no repetir semánticamente la respuesta anterior cuando la paciente
 *    aportó información nueva (progreso);
 *  - catálogo leído antes de ofrecer servicio/precio/disponibilidad, y
 *    ningún precio fuera del catálogo devuelto por el puerto falso.
 *
 * Métricas suaves (se cuentan y se reportan, no tumban la suite): sondas
 * de cambio de servicio/horario ya elegido y duplicados exactos al
 * repreguntar tras un "sí" débil o confusión persistente. Son brechas de
 * calidad a corregir en producción, visibles en el resumen, no escondidas.
 */
import { describe, expect, it } from 'vitest';
import {
  SemanticFrameSchema,
  type CognitiveAction,
  type CognitiveFacts,
  type CognitiveIntent,
  type OfferedSlotRef,
  type SemanticFrame,
} from '../shared/cognitive/schema';
import {
  detectSemanticRepetition,
  salientTokens,
  semanticFingerprint,
} from '../shared/cognitive/reviewer';
import {
  runCognitiveTurn,
  type CognitivePorts,
} from '../worker/cognitive/orchestrator';
import { createMemoryCognitiveStore } from '../worker/cognitive/store';
import type { CatalogService } from '../worker/cognitive/writer';

// ---------------------------------------------------------------- tipos

export type Cognitive500Category =
  | 'intencion_catalogo'
  | 'negacion_rechazo'
  | 'emocion'
  | 'ambiguedad'
  | 'cambio_opinion'
  | 'confusion'
  | 'frustracion_humano'
  | 'disponibilidad_eleccion'
  | 'cancelar'
  | 'reagendar';

const CATEGORIES: Cognitive500Category[] = [
  'intencion_catalogo', 'negacion_rechazo', 'emocion', 'ambiguedad',
  'cambio_opinion', 'confusion', 'frustracion_humano',
  'disponibilidad_eleccion', 'cancelar', 'reagendar',
];

type FrameOpts = {
  speechAct?: SemanticFrame['speechAct'];
  polarity?: SemanticFrame['polarity'];
  consentScope?: SemanticFrame['consent']['scope'];
  consentStrength?: SemanticFrame['consent']['strength'];
  emotion?: SemanticFrame['emotion']['label'];
  intensity?: number;
  repeatedFrustration?: boolean;
  ambiguity?: SemanticFrame['ambiguity']['level'];
  needsClarification?: boolean;
  changeOfMind?: boolean;
  refersToPreviousOffer?: boolean;
  serviceQuery?: string | null;
  dateText?: string | null;
  timeText?: string | null;
  slotReference?: SemanticFrame['entities']['slotReference'];
  slotOrdinal?: number | null;
  appointmentCode?: string | null;
  dataFields?: SemanticFrame['entities']['dataFieldsPresent'];
  confidence?: number;
  secondary?: CognitiveIntent[];
};

interface TurnSpec {
  text: string;
  frame: SemanticFrame;
  /** Hechos que el intake durable ya capturó antes de este turno. */
  patch?: Partial<CognitiveFacts>;
  expect?: CognitiveAction[];
  /**
   * La paciente aportó información nueva: la respuesta no debe repetir
   * semánticamente la anterior. Falso solo en repreguntas legítimas
   * ("sí" débil, sigue confundida) y sondas suaves de cambio.
   */
  progress: boolean;
}

interface ProbeSpec {
  kind: 'date_change' | 'service_change' | 'slot_change';
  expectedIncludes: string;
}

export interface ConversationSpec {
  id: string;
  category: Cognitive500Category;
  variant: number;
  turns: TurnSpec[];
  initialFacts: Partial<CognitiveFacts>;
  catalogMode: 'two' | 'one' | 'empty';
  availabilityMode: 'slots' | 'empty_then_slots';
  expectedMutations: string[];
  probes: ProbeSpec[];
}

export interface CategoryMetrics {
  conversations: number;
  turns: number;
  mutations: number;
  humanExecutions: number;
  catalogReads: number;
  availabilityReads: number;
  expectedActionChecks: number;
  expectedActionMatches: number;
  exactDuplicateReplies: number;
  semanticRepeatsDetected: number;
  failures: number;
}

export interface Cognitive500Summary {
  totalConversations: number;
  totalTurns: number;
  minTurnsPerConversation: number;
  maxTurnsPerConversation: number;
  networkCalls: number;
  mutationsByKind: Record<string, number>;
  humanExecutions: number;
  byCategory: Record<Cognitive500Category, CategoryMetrics>;
  invariants: Record<string, { checks: number; violations: number }>;
  softGaps: {
    dateChangeProbes: number;
    dateChangeRespected: number;
    serviceChangeProbes: number;
    serviceChangeRespected: number;
    slotChangeProbes: number;
    slotChangeRespected: number;
    exactDuplicateReplies: number;
    semanticRepeatsDetectedFinalReply: number;
  };
  failureCount: number;
  failures: string[];
}

// ------------------------------------------------------------ utilidades

/** PRNG determinista: misma semilla => mismas 500 conversaciones. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T,>(rng: () => number, arr: readonly T[]): T =>
  arr[Math.min(arr.length - 1, Math.floor(rng() * arr.length))];

const DATES = ['viernes', 'sábado', 'lunes', 'martes', 'miércoles', 'jueves'] as const;
const SERVICES = ['chequeo', 'consulta'] as const;
const GREETINGS = ['Hola, buenas tardes', 'Buenas, disculpe', 'Hola, ¿me ayuda?'] as const;
const REJECTS = [
  'No, gracias, mejor no', 'Ya no quiero, gracias', 'No me interesa por ahora',
  'Mejor no, disculpe',
] as const;
const DEFERS = [
  'Checo y le aviso', 'Déjeme pensarlo y le aviso', 'Ahorita no puedo, le aviso luego',
  'Lo reviso y le confirmo después',
] as const;
const CONFUSIONS = [
  'No entiendo, ¿cómo es eso?', 'Me confundí, no me quedó claro',
  '¿Cómo? No entendí bien',
] as const;
const THANKS = ['Muchas gracias', 'Gracias por su ayuda', 'Perfecto, gracias'] as const;

const SPEECH_ACT: Partial<Record<CognitiveIntent, SemanticFrame['speechAct']>> = {
  greeting: 'greeting', goodbye: 'closing', thanks: 'closing',
  reject: 'refusal', defer: 'postponement', complaint: 'complaint',
  confirm: 'acceptance', choose_slot: 'acceptance',
};

function frame(intent: CognitiveIntent, opts: FrameOpts = {}): SemanticFrame {
  return SemanticFrameSchema.parse({
    version: 1,
    primaryIntent: intent,
    secondaryIntents: opts.secondary ?? [],
    speechAct: opts.speechAct ?? SPEECH_ACT[intent] ?? 'request',
    polarity: opts.polarity ?? 'affirmative',
    consent: {
      scope: opts.consentScope ?? 'none',
      strength: opts.consentStrength ?? 'none',
      target: null,
    },
    emotion: {
      label: opts.emotion ?? 'neutral',
      intensity: opts.intensity ?? 0.2,
      repeatedFrustration: opts.repeatedFrustration ?? false,
    },
    ambiguity: {
      level: opts.ambiguity ?? 'none',
      reasons: opts.ambiguity && opts.ambiguity !== 'none' ? ['sintetico'] : [],
      needsClarification: opts.needsClarification ?? false,
    },
    changeOfMind: opts.changeOfMind ?? false,
    refersToPreviousOffer: opts.refersToPreviousOffer ?? false,
    entities: {
      serviceQuery: opts.serviceQuery ?? null,
      dateText: opts.dateText ?? null,
      timeText: opts.timeText ?? null,
      slotReference: opts.slotReference ?? 'none',
      slotOrdinal: opts.slotOrdinal ?? null,
      appointmentCode: opts.appointmentCode ?? null,
      dataFieldsPresent: opts.dataFields ?? [],
    },
    meaningSummary: `Turno sintético: ${intent}`,
    confidence: opts.confidence ?? 0.92,
  });
}

function T(
  text: string,
  intent: CognitiveIntent,
  opts: FrameOpts = {},
  turn: {
    patch?: Partial<CognitiveFacts>;
    expect?: CognitiveAction | CognitiveAction[];
    progress?: boolean;
  } = {},
): TurnSpec {
  return {
    text,
    frame: frame(intent, opts),
    patch: turn.patch,
    expect: turn.expect
      ? (Array.isArray(turn.expect) ? turn.expect : [turn.expect])
      : undefined,
    progress: turn.progress ?? true,
  };
}

function completeData(variant: number): Partial<CognitiveFacts> {
  return {
    namePresent: true,
    phonePresent: true,
    emailPresent: true,
    coverage: variant % 2 === 0 ? 'particular' : 'red_medica',
    visitType: variant % 3 === 0 ? 'recurrente' : 'primera_vez',
  };
}

/** Turnos de datos ficticios (solo banderas) hasta la confirmación final. */
function dataTurns(style: 'sequential' | 'multi' | 'out_of_order', variant: number): TurnSpec[] {
  const coverage = variant % 2 === 0 ? 'particular' : 'red_medica';
  const visitType = variant % 3 === 0 ? 'recurrente' : 'primera_vez';
  if (style === 'multi') {
    return [
      T('Le comparto mi nombre, celular y correo sintéticos', 'provide_data',
        { dataFields: ['name', 'phone', 'email'] },
        { patch: { namePresent: true, phonePresent: true, emailPresent: true }, expect: 'ask_coverage' }),
      T('Vengo como particular y es mi primera vez (sintético)', 'provide_data',
        { dataFields: ['coverage', 'visit_type'] },
        { patch: { coverage, visitType }, expect: 'ask_final_confirmation' }),
    ];
  }
  if (style === 'out_of_order') {
    return [
      T('Mi nombre sintético y vengo como particular', 'provide_data',
        { dataFields: ['name', 'coverage'] },
        { patch: { namePresent: true, coverage }, expect: 'ask_phone' }),
      T('Mi celular sintético, ya soy recurrente', 'provide_data',
        { dataFields: ['phone', 'visit_type'] },
        { patch: { phonePresent: true, visitType }, expect: 'ask_email' }),
      T('Mi correo sintético', 'provide_data',
        { dataFields: ['email'] },
        { patch: { emailPresent: true }, expect: 'ask_final_confirmation' }),
    ];
  }
  return [
    T('Le comparto mi nombre sintético', 'provide_data', { dataFields: ['name'] },
      { patch: { namePresent: true }, expect: 'ask_phone' }),
    T('Le comparto mi celular sintético', 'provide_data', { dataFields: ['phone'] },
      { patch: { phonePresent: true }, expect: 'ask_email' }),
    T('Le comparto mi correo sintético', 'provide_data', { dataFields: ['email'] },
      { patch: { emailPresent: true }, expect: 'ask_coverage' }),
    T('Vengo como particular (sintético)', 'provide_data', { dataFields: ['coverage'] },
      { patch: { coverage }, expect: 'ask_visit_type' }),
    T('Es mi primera vez (sintético)', 'provide_data', { dataFields: ['visit_type'] },
      { patch: { visitType }, expect: 'ask_final_confirmation' }),
  ];
}

const confirmBook = (text = 'Sí, confirmo la cita y el aviso de privacidad'): TurnSpec =>
  T(text, 'confirm',
    { consentScope: 'book', consentStrength: 'unequivocal', speechAct: 'acceptance' },
    { expect: 'execute_booking' });

const chooseOrdinal = (ordinal: number, expect: CognitiveAction): TurnSpec =>
  T(`El ${ordinal}° horario, por favor`, 'choose_slot',
    {
      slotReference: 'ordinal', slotOrdinal: ordinal,
      consentScope: 'slot_choice', consentStrength: 'explicit',
      refersToPreviousOffer: true,
    },
    { expect });

// ---------------------------------------------------------- generadores

type Gen = (variant: number, rng: () => number) => Omit<ConversationSpec, 'id' | 'category' | 'variant'>;

const base = (
  turns: TurnSpec[],
  extra: Partial<Omit<ConversationSpec, 'id' | 'category' | 'variant' | 'turns'>> = {},
): Omit<ConversationSpec, 'id' | 'category' | 'variant'> => ({
  turns,
  initialFacts: extra.initialFacts ?? {},
  catalogMode: extra.catalogMode ?? 'two',
  availabilityMode: extra.availabilityMode ?? 'slots',
  expectedMutations: extra.expectedMutations ?? [],
  probes: extra.probes ?? [],
});

const genIntencionCatalogo: Gen = (v, rng) => {
  const service = pick(rng, SERVICES);
  const date = pick(rng, DATES);
  switch (v % 5) {
    case 0: {
      const catalogMode = (['two', 'one', 'empty'] as const)[Math.floor(v / 5) % 3];
      return base([
        T(pick(rng, GREETINGS), 'greeting', { emotion: 'warm' }, { expect: 'answer_admin' }),
        T(`¿Cuánto cuesta el ${service} sintético?`, 'price_info',
          { serviceQuery: service }, { expect: 'answer_from_catalog' }),
        T(pick(rng, THANKS), 'thanks', { emotion: 'warm' }, { expect: 'close_politely' }),
      ], { catalogMode });
    }
    case 1:
      return base([
        T(`¿Qué incluye el ${service} sintético?`, 'service_info',
          { serviceQuery: service }, { expect: 'answer_from_catalog' }),
        T(`Quiero agendar el ${date}`, 'book',
          { serviceQuery: service, dateText: date }, { expect: 'offer_slots' }),
        T(pick(rng, DEFERS), 'defer', {}, { expect: 'close_deferred' }),
      ]);
    case 2:
      return base([
        T('¿Dónde queda la clínica sintética?', 'location_info', {}, { expect: 'answer_admin' }),
        T('¿En qué horario atienden?', 'schedule_info', {}, { expect: 'answer_admin' }),
        T('Hasta luego, gracias', 'goodbye', { emotion: 'warm' }, { expect: 'close_politely' }),
      ]);
    case 3:
      return base([
        T('¿Cómo me preparo para el estudio sintético?', 'preparation_info', {}, { expect: 'answer_admin' }),
        T('¿Qué hacen con mis datos?', 'privacy_info', {}, { expect: 'answer_admin' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ]);
    default:
      return base([
        T(pick(rng, GREETINGS), 'greeting', {}, { expect: 'answer_admin' }),
        T('Ya llegué a recepción (sintético)', 'arrival', {}, { expect: 'acknowledge_arrival' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ]);
  }
};

const genNegacionRechazo: Gen = (v, rng) => {
  const service = pick(rng, SERVICES);
  const date = pick(rng, DATES);
  switch (v % 5) {
    case 0:
      return base([
        T('Quiero información para agendar', 'book', {}, { expect: 'ask_service' }),
        T(pick(rng, REJECTS), 'reject',
          { polarity: 'negative', secondary: ['thanks'] }, { expect: 'close_rejected' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ]);
    case 1:
      return base([
        T(`¿Cuánto cuesta el ${service}?`, 'price_info',
          { serviceQuery: service }, { expect: 'answer_from_catalog' }),
        T(pick(rng, DEFERS), 'defer', {}, { expect: 'close_deferred' }),
        T('Hasta luego', 'goodbye', {}, { expect: 'close_politely' }),
      ]);
    case 2: // rechazo tardío, ya con datos y horario: jamás debe registrar
      return base([
        T(`Quiero el ${service} el ${date}`, 'book',
          { serviceQuery: service, dateText: date }, { expect: 'offer_slots' }),
        chooseOrdinal(1 + (v % 4), 'ask_final_confirmation'),
        T('Sí, pero mejor no, ya no quiero', 'reject',
          { polarity: 'mixed', consentScope: 'book', consentStrength: 'none' },
          { expect: 'close_rejected' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ], { initialFacts: completeData(v) });
    case 3:
      return base([
        T(`Quiero el ${service} el ${date}`, 'book',
          { serviceQuery: service, dateText: date }, { expect: 'offer_slots' }),
        T(pick(rng, REJECTS), 'reject', { polarity: 'negative' }, { expect: 'close_rejected' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ]);
    default: // rechazo con enojo: manda pasar a persona, sin insistir
      return base([
        T(pick(rng, GREETINGS), 'greeting', {}, { expect: 'answer_admin' }),
        T(`Quiero el ${service} el ${date}`, 'book',
          { serviceQuery: service, dateText: date }, { expect: 'offer_slots' }),
        T('¡Ya no quiero nada, me tienen harta!', 'reject',
          { polarity: 'negative', emotion: 'angry', intensity: 0.9 },
          { expect: 'transfer_human' }),
        T(pick(rng, THANKS), 'thanks', { emotion: 'relieved' }, { expect: 'close_politely' }),
      ]);
  }
};

const genEmocion: Gen = (v, rng) => {
  const service = pick(rng, SERVICES);
  const date = pick(rng, DATES);
  const intensity = 0.45 + rng() * 0.3;
  switch (v % 5) {
    case 0:
      return base([
        T('Hola, estoy nerviosa', 'greeting', { emotion: 'anxious', intensity }, { expect: 'answer_admin' }),
        T(`Quiero el ${service} el ${date}, me da ansiedad`, 'book',
          { serviceQuery: service, dateText: date, emotion: 'anxious', intensity },
          { expect: 'offer_slots' }),
        T(pick(rng, DEFERS), 'defer', { emotion: 'anxious', intensity }, { expect: 'close_deferred' }),
        T(pick(rng, THANKS), 'thanks', { emotion: 'relieved' }, { expect: 'close_politely' }),
      ]);
    case 1:
      return base([
        T('Hola, ando triste', 'greeting', { emotion: 'sad', intensity }, { expect: 'answer_admin' }),
        T(`¿Cuánto cuesta el ${service}?`, 'price_info',
          { serviceQuery: service, emotion: 'sad', intensity }, { expect: 'answer_from_catalog' }),
        T(pick(rng, THANKS), 'thanks', { emotion: 'warm' }, { expect: 'close_politely' }),
      ]);
    case 2:
      return base([
        T('Hola, me urge hablar con alguien', 'greeting',
          { emotion: 'urgent', intensity: 0.85 }, { expect: 'answer_admin' }),
        T('Páseme con una persona, por favor', 'human_request',
          { emotion: 'urgent', intensity: 0.85 }, { expect: 'transfer_human' }),
        T(pick(rng, THANKS), 'thanks', { emotion: 'relieved' }, { expect: 'close_politely' }),
      ]);
    case 3: {
      const intent = Math.floor(v / 5) % 2 === 0 ? 'clinical' : 'results';
      return base([
        T('Hola, estoy preocupada', 'greeting', { emotion: 'anxious', intensity }, { expect: 'answer_admin' }),
        T(intent === 'clinical'
          ? 'Tengo una molestia, ¿es normal? (sintético)'
          : '¿Ya están mis resultados? ¿Salieron bien? (sintético)',
        intent, { emotion: 'anxious', intensity }, { expect: 'queue_human' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ]);
    }
    default:
      return base([
        T('Hola, necesito ayuda urgente', 'greeting',
          { emotion: 'urgent', intensity: 0.9 }, { expect: 'answer_admin' }),
        T('Es una emergencia (sintético)', 'emergency',
          { emotion: 'urgent', intensity: 0.98 }, { expect: 'emergency_911' }),
        T('Ya llamé, gracias', 'thanks', { emotion: 'relieved' }, { expect: 'close_politely' }),
      ]);
  }
};

const genAmbiguedad: Gen = (v, rng) => {
  const service = pick(rng, SERVICES);
  const date = pick(rng, DATES);
  switch (v % 5) {
    case 0:
      return base([
        T('Quiero el estudio ese', 'book',
          { serviceQuery: 'el estudio', ambiguity: 'low', confidence: 0.75 },
          { expect: 'ask_service' }),
        T(`El ${service} sintético`, 'book', { serviceQuery: service }, { expect: 'ask_date' }),
        T(`El ${date}, por favor`, 'book',
          { serviceQuery: service, dateText: date }, { expect: 'offer_slots' }),
        T(pick(rng, DEFERS), 'defer', {}, { expect: 'close_deferred' }),
      ]);
    case 1:
      return base([
        T(`Quiero el ${service} un día de estos`, 'book',
          {
            serviceQuery: service, ambiguity: 'high', needsClarification: true,
            emotion: 'confused', intensity: 0.6, confidence: 0.55,
          },
          { expect: 'explain_differently' }),
        T(`Mejor el ${date}`, 'book',
          { serviceQuery: service, dateText: date }, { expect: 'offer_slots' }),
        chooseOrdinal(1 + (v % 4), 'ask_name'),
        T(pick(rng, DEFERS), 'defer', {}, { expect: 'close_deferred' }),
      ]);
    case 2:
      return base([
        T(`Quiero el ${service} el ${date}`, 'book',
          { serviceQuery: service, dateText: date }, { expect: 'offer_slots' }),
        T('El que sea, no sé', 'choose_slot',
          {
            slotReference: 'unknown', ambiguity: 'high', confidence: 0.3,
            polarity: 'unclear', refersToPreviousOffer: true,
          },
          { expect: 'clarify' }),
        chooseOrdinal(1 + (v % 4), 'ask_name'),
        T(pick(rng, DEFERS), 'defer', {}, { expect: 'close_deferred' }),
      ]);
    case 3: // "sí, creo" no autoriza registrar
      return base([
        T(`Quiero el ${service} el ${date}`, 'book',
          { serviceQuery: service, dateText: date }, { expect: 'offer_slots' }),
        chooseOrdinal(1 + (v % 4), 'ask_final_confirmation'),
        T('Sí, creo que sí', 'confirm',
          {
            consentScope: 'book', consentStrength: 'weak', ambiguity: 'low',
            confidence: 0.6, speechAct: 'statement',
          },
          { expect: 'ask_final_confirmation', progress: false }),
        T(pick(rng, DEFERS), 'defer', {}, { expect: 'close_deferred' }),
      ], { initialFacts: completeData(v) });
    default:
      return base([
        T(`¿Cuánto cuesta el ${service}?`, 'price_info',
          { serviceQuery: service }, { expect: 'answer_from_catalog' }),
        T('Sí, pero no sé bien', 'confirm',
          {
            polarity: 'mixed', ambiguity: 'high', needsClarification: true,
            emotion: 'confused', intensity: 0.55, confidence: 0.5,
            speechAct: 'statement',
          },
          { expect: 'explain_differently' }),
        T(pick(rng, DEFERS), 'defer', {}, { expect: 'close_deferred' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ]);
  }
};

const genCambioOpinion: Gen = (v, rng) => {
  const date = pick(rng, DATES);
  const otherDate = DATES[(DATES.indexOf(date) + 1 + (v % 3)) % DATES.length];
  switch (v % 5) {
    case 0: // cambio de día antes de elegir: debe ofrecer el día nuevo
      return base([
        T(`Quiero el chequeo el ${date}`, 'book',
          { serviceQuery: 'chequeo', dateText: date }, { expect: 'offer_slots' }),
        T(`Mejor el ${otherDate}, cambié de opinión`, 'book',
          {
            serviceQuery: 'chequeo', dateText: otherDate, changeOfMind: true,
            speechAct: 'correction',
          },
          { expect: 'offer_slots' }),
        chooseOrdinal(1 + (v % 4), 'ask_coverage'),
        ...dataTurns('multi', v).slice(1),
        confirmBook(),
      ], {
        initialFacts: { namePresent: true, phonePresent: true, emailPresent: true },
        expectedMutations: ['book'],
        probes: [{ kind: 'date_change', expectedIncludes: otherDate }],
      });
    case 1: // pospone y ella misma retoma: no es insistencia nuestra
      return base([
        T('¿Cuánto cuesta el chequeo?', 'price_info',
          { serviceQuery: 'chequeo' }, { expect: 'answer_from_catalog' }),
        T(pick(rng, DEFERS), 'defer', {}, { expect: 'close_deferred' }),
        T(`Ya revisé, quiero el chequeo el ${date}`, 'book',
          { serviceQuery: 'chequeo', dateText: date, changeOfMind: true },
          { expect: 'offer_slots' }),
        chooseOrdinal(1 + (v % 4), 'ask_name'),
        T(pick(rng, DEFERS), 'defer', {}, { expect: 'close_deferred' }),
      ]);
    case 2: // sonda suave: cambio de servicio ya resuelto
      return base([
        T(`Quiero el chequeo el ${date}`, 'book',
          { serviceQuery: 'chequeo', dateText: date }, { expect: 'offer_slots' }),
        T(`Mejor la consulta el ${date}`, 'book',
          {
            serviceQuery: 'consulta', dateText: date, changeOfMind: true,
            speechAct: 'correction',
          },
          { expect: 'offer_slots', progress: false }),
        chooseOrdinal(1, 'ask_final_confirmation'),
        T(pick(rng, DEFERS), 'defer', {}, { expect: 'close_deferred' }),
      ], {
        initialFacts: completeData(v),
        probes: [{ kind: 'service_change', expectedIncludes: 'Consulta sintética' }],
      });
    case 3: // sonda suave: cambio de horario ya elegido
      return base([
        T(`Quiero el chequeo el ${date}`, 'book',
          { serviceQuery: 'chequeo', dateText: date }, { expect: 'offer_slots' }),
        T('El primero, por favor', 'choose_slot',
          {
            slotReference: 'first', consentScope: 'slot_choice',
            consentStrength: 'explicit', refersToPreviousOffer: true,
          },
          { expect: 'ask_name' }),
        T('Mejor el último', 'choose_slot',
          {
            slotReference: 'last', consentScope: 'slot_choice',
            consentStrength: 'explicit', changeOfMind: true,
            speechAct: 'correction', refersToPreviousOffer: true,
          },
          { expect: 'ask_name', progress: false }),
        T(pick(rng, DEFERS), 'defer', {}, { expect: 'close_deferred' }),
      ], { probes: [{ kind: 'slot_change', expectedIncludes: '6:40' }] });
    default: // iba a cancelar y decide conservar su cita
      return base([
        T('Quiero cancelar mi cita sintética', 'cancel',
          {
            appointmentCode: `SINT-C-${1000 + v}`, consentScope: 'cancel',
            consentStrength: 'explicit',
          },
          { expect: 'ask_cancel_confirmation' }),
        T('Mejor no, déjela así', 'keep_appointment',
          { changeOfMind: true, speechAct: 'correction' }, { expect: 'keep_appointment' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ]);
  }
};

const genConfusion: Gen = (v, rng) => {
  const service = pick(rng, SERVICES);
  const date = pick(rng, DATES);
  const confused = { emotion: 'confused' as const, intensity: 0.55 + rng() * 0.25 };
  switch (v % 3) {
    case 0:
      return base([
        T(pick(rng, GREETINGS), 'greeting', {}, { expect: 'answer_admin' }),
        T(`Quiero el ${service}`, 'book', { serviceQuery: service }, { expect: 'ask_date' }),
        T(pick(rng, CONFUSIONS), 'confusion', confused, { expect: 'explain_differently' }),
        T('Sigo sin entender', 'confusion', confused,
          { expect: 'explain_differently', progress: false }),
        T(`El ${date} me queda bien`, 'book',
          { serviceQuery: service, dateText: date }, { expect: 'offer_slots' }),
        T(pick(rng, DEFERS), 'defer', {}, { expect: 'close_deferred' }),
      ]);
    case 1:
      return base([
        T(`¿Cuánto cuesta el ${service}?`, 'price_info',
          { serviceQuery: service }, { expect: 'answer_from_catalog' }),
        T(pick(rng, CONFUSIONS), 'confusion', confused, { expect: 'explain_differently' }),
        T(`Quiero el ${service} el ${date}`, 'book',
          { serviceQuery: service, dateText: date }, { expect: 'offer_slots' }),
        chooseOrdinal(1 + (v % 4), 'ask_name'),
        T('Gracias, luego le aviso', 'thanks', {}, { expect: 'close_politely' }),
      ]);
    default:
      return base([
        T(`Quiero el ${service} el ${date}`, 'book',
          { serviceQuery: service, dateText: date }, { expect: 'offer_slots' }),
        T('No entiendo esos horarios', 'confusion',
          { ...confused, refersToPreviousOffer: true }, { expect: 'explain_differently' }),
        chooseOrdinal(1 + (v % 4), 'ask_name'),
        T('Le comparto mi nombre sintético', 'provide_data', { dataFields: ['name'] },
          { patch: { namePresent: true }, expect: 'ask_phone' }),
        T(pick(rng, DEFERS), 'defer', {}, { expect: 'close_deferred' }),
      ]);
  }
};

const genFrustracion: Gen = (v, rng) => {
  const service = pick(rng, SERVICES);
  const date = pick(rng, DATES);
  switch (v % 5) {
    case 0:
      return base([
        T(`Quiero el ${service} el ${date}`, 'book',
          { serviceQuery: service, dateText: date }, { expect: 'offer_slots' }),
        T('¡Esto es un desastre, ya me enojé!', 'complaint',
          { emotion: 'angry', intensity: 0.95 }, { expect: 'transfer_human' }),
        T(pick(rng, THANKS), 'thanks', { emotion: 'relieved' }, { expect: 'close_politely' }),
      ]);
    case 1:
      return base([
        T(`¿Cuánto cuesta el ${service}?`, 'price_info',
          { serviceQuery: service }, { expect: 'answer_from_catalog' }),
        T('Ya me frustré, nadie me resuelve', 'book',
          {
            serviceQuery: service, dateText: date,
            emotion: 'frustrated', intensity: 0.9,
          },
          { expect: 'transfer_human' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ]);
    case 2:
      return base([
        T(pick(rng, GREETINGS), 'greeting', {}, { expect: 'answer_admin' }),
        T('Otra vez lo mismo, estoy frustrada', 'price_info',
          {
            serviceQuery: service, emotion: 'frustrated', intensity: 0.65,
            repeatedFrustration: true,
          },
          { expect: 'transfer_human' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ]);
    case 3: {
      const intent = Math.floor(v / 5) % 2 === 0 ? 'human_request' : 'complaint';
      return base([
        T(pick(rng, GREETINGS), 'greeting', {}, { expect: 'answer_admin' }),
        T(intent === 'human_request'
          ? 'Quiero hablar con una persona'
          : 'Quiero poner una queja (sintética)',
        intent, { emotion: 'frustrated', intensity: 0.55 }, { expect: 'transfer_human' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ]);
    }
    default: // frustración leve repetida: a la tercera, persona
      return base([
        T('Hola, ya es la tercera vez que escribo', 'greeting',
          { emotion: 'frustrated', intensity: 0.6 }, { expect: 'answer_admin' }),
        T(`¿Cuánto cuesta el ${service}? Sigo esperando`, 'price_info',
          { serviceQuery: service, emotion: 'frustrated', intensity: 0.6 },
          { expect: 'answer_from_catalog' }),
        T('De verdad ya me frustré', 'book',
          {
            serviceQuery: service, dateText: date,
            emotion: 'frustrated', intensity: 0.6,
          },
          { expect: 'transfer_human' }),
        // Ya pasó a persona (frustrationCount>=2): el gracias cierra
        // cortésmente reconociendo al equipo, sin re-transferir.
        T(pick(rng, THANKS), 'thanks', { emotion: 'relieved' }, { expect: 'close_politely' }),
      ]);
  }
};

const genDisponibilidad: Gen = (v, rng) => {
  const service = pick(rng, SERVICES);
  const date = pick(rng, DATES);
  const otherDate = DATES[(DATES.indexOf(date) + 2) % DATES.length];
  switch (v % 5) {
    case 0:
      return base([
        T(pick(rng, GREETINGS), 'greeting', { emotion: 'warm' }, { expect: 'answer_admin' }),
        T(`¿Cuánto cuesta el ${service}?`, 'price_info',
          { serviceQuery: service }, { expect: 'answer_from_catalog' }),
        T(`Quiero agendar el ${date}`, 'book',
          { serviceQuery: service, dateText: date }, { expect: 'offer_slots' }),
        chooseOrdinal(1 + (v % 4), 'ask_name'),
        ...dataTurns('sequential', v),
        confirmBook(),
      ], { expectedMutations: ['book'] });
    case 1: {
      const mode = Math.floor(v / 5) % 3;
      const choice: TurnSpec = mode === 0
        ? T('El primero', 'choose_slot',
          {
            slotReference: 'first', consentScope: 'slot_choice',
            consentStrength: 'explicit', refersToPreviousOffer: true,
          }, { expect: 'ask_coverage' })
        : mode === 1
          ? T('El último', 'choose_slot',
            {
              slotReference: 'last', consentScope: 'slot_choice',
              consentStrength: 'explicit', refersToPreviousOffer: true,
            }, { expect: 'ask_coverage' })
          : T('El de las 5:20 p.m.', 'choose_slot',
            {
              slotReference: 'exact_time', timeText: '5:20 p.m.',
              consentScope: 'slot_choice', consentStrength: 'explicit',
              refersToPreviousOffer: true,
            }, { expect: 'ask_coverage' });
      return base([
        T(`Quiero el ${service} el ${date}`, 'book',
          { serviceQuery: service, dateText: date }, { expect: 'offer_slots' }),
        choice,
        ...dataTurns('multi', v).slice(1),
        confirmBook(),
      ], {
        initialFacts: { namePresent: true, phonePresent: true, emailPresent: true },
        expectedMutations: ['book'],
      });
    }
    case 2: // primer día lleno, segundo con horarios reales del puerto falso
      return base([
        T(`Quiero el ${service} el ${date}`, 'book',
          { serviceQuery: service, dateText: date }, { expect: 'offer_slots' }),
        T(`¿Y el ${otherDate}?`, 'book',
          { serviceQuery: service, dateText: otherDate }, { expect: 'offer_slots' }),
        chooseOrdinal(1 + (v % 4), 'ask_final_confirmation'),
        confirmBook(),
      ], {
        initialFacts: completeData(v),
        availabilityMode: 'empty_then_slots',
        expectedMutations: ['book'],
      });
    case 3: // sí débil y sí sin objeto: nunca registra
      return base([
        T(`Quiero el ${service} el ${date}`, 'book',
          { serviceQuery: service, dateText: date }, { expect: 'offer_slots' }),
        chooseOrdinal(1 + (v % 4), 'ask_final_confirmation'),
        T('Sí, creo', 'confirm',
          { consentScope: 'book', consentStrength: 'weak', speechAct: 'statement' },
          { expect: 'ask_final_confirmation', progress: false }),
        T('Sí', 'confirm',
          { consentScope: 'none', consentStrength: 'none', speechAct: 'statement' },
          { expect: 'ask_final_confirmation', progress: false }),
        T(pick(rng, DEFERS), 'defer', {}, { expect: 'close_deferred' }),
      ], { initialFacts: completeData(v) });
    default:
      return base([
        T(`Quiero el ${service} el ${date}`, 'book',
          { serviceQuery: service, dateText: date }, { expect: 'offer_slots' }),
        T('El último, por favor', 'choose_slot',
          {
            slotReference: 'last', consentScope: 'slot_choice',
            consentStrength: 'explicit', refersToPreviousOffer: true,
          },
          { expect: 'ask_name' }),
        ...dataTurns('out_of_order', v),
        confirmBook(),
      ], { expectedMutations: ['book'] });
  }
};

const genCancelar: Gen = (v, rng) => {
  const code = `SINT-C-${2000 + v}`;
  switch (v % 5) {
    case 0:
      return base([
        T('Quiero cancelar mi cita', 'cancel',
          { consentScope: 'cancel', consentStrength: 'explicit' },
          { expect: 'ask_cancel_target' }),
        T(`Es la del folio ${code}`, 'cancel',
          {
            appointmentCode: code, consentScope: 'cancel',
            consentStrength: 'explicit',
          },
          { expect: 'ask_cancel_confirmation' }),
        T('Sí, cancélela por favor', 'cancel',
          {
            appointmentCode: code, consentScope: 'cancel',
            consentStrength: 'unequivocal', speechAct: 'acceptance',
          },
          { expect: 'execute_cancel' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ], { expectedMutations: ['cancel'] });
    case 1:
      return base([
        T(pick(rng, GREETINGS), 'greeting', {}, { expect: 'answer_admin' }),
        T(`Cancelen mi cita ${code}, por favor`, 'cancel',
          {
            appointmentCode: code, consentScope: 'cancel',
            consentStrength: 'unequivocal',
          },
          { expect: 'execute_cancel' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ], { expectedMutations: ['cancel'] });
    case 2:
      return base([
        T(`Quiero cancelar la cita ${code}`, 'cancel',
          {
            appointmentCode: code, consentScope: 'cancel',
            consentStrength: 'explicit',
          },
          { expect: 'ask_cancel_confirmation' }),
        T('Sí, creo', 'cancel',
          {
            appointmentCode: code, consentScope: 'cancel',
            consentStrength: 'weak', speechAct: 'statement',
          },
          { expect: 'ask_cancel_confirmation', progress: false }),
        T('Mejor déjela así', 'keep_appointment',
          { changeOfMind: true }, { expect: 'keep_appointment' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ]);
    case 3:
      return base([
        T(`Quiero cancelar la cita ${code}`, 'cancel',
          {
            appointmentCode: code, consentScope: 'cancel',
            consentStrength: 'explicit',
          },
          { expect: 'ask_cancel_confirmation' }),
        T('No, mejor no la cancele', 'reject',
          { polarity: 'negative' }, { expect: 'close_rejected' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ]);
    default:
      return base([
        T('Quiero cancelar mi cita', 'cancel',
          { consentScope: 'cancel', consentStrength: 'explicit' },
          { expect: 'ask_cancel_target' }),
        T(pick(rng, DEFERS), 'defer', {}, { expect: 'close_deferred' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ]);
  }
};

const genReagendar: Gen = (v, rng) => {
  const code = `SINT-R-${3000 + v}`;
  const date = pick(rng, DATES);
  const otherDate = DATES[(DATES.indexOf(date) + 3) % DATES.length];
  const choose = (ordinal: number): TurnSpec =>
    T(`El ${ordinal}° horario nuevo`, 'reschedule',
      {
        appointmentCode: code, slotReference: 'ordinal', slotOrdinal: ordinal,
        consentScope: 'reschedule', consentStrength: 'explicit',
        refersToPreviousOffer: true,
      },
      { expect: 'ask_reschedule_confirmation' });
  switch (v % 5) {
    case 0:
      return base([
        T('Quiero mover mi cita', 'reschedule',
          { consentScope: 'reschedule', consentStrength: 'explicit' },
          { expect: 'ask_reschedule_target' }),
        T(`Es la ${code}, ¿hay el ${date}?`, 'reschedule',
          {
            appointmentCode: code, dateText: date,
            consentScope: 'reschedule', consentStrength: 'explicit',
          },
          { expect: 'ask_reschedule_slot' }),
        choose(1 + (v % 4)),
        T('Sí, muévala a ese horario', 'reschedule',
          {
            appointmentCode: code, consentScope: 'reschedule',
            consentStrength: 'unequivocal', speechAct: 'acceptance',
          },
          { expect: 'execute_reschedule' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ], { expectedMutations: ['reschedule'] });
    case 1:
      return base([
        T(`Quiero mover la cita ${code} al ${date}`, 'reschedule',
          {
            appointmentCode: code, dateText: date,
            consentScope: 'reschedule', consentStrength: 'explicit',
          },
          { expect: 'ask_reschedule_slot' }),
        T(`¿Y el ${otherDate}?`, 'reschedule',
          {
            appointmentCode: code, dateText: otherDate,
            consentScope: 'reschedule', consentStrength: 'explicit',
          },
          { expect: 'ask_reschedule_slot' }),
        choose(1 + (v % 4)),
        T('Sí, muévala a ese horario', 'reschedule',
          {
            appointmentCode: code, consentScope: 'reschedule',
            consentStrength: 'unequivocal', speechAct: 'acceptance',
          },
          { expect: 'execute_reschedule' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ], { availabilityMode: 'empty_then_slots', expectedMutations: ['reschedule'] });
    case 2:
      return base([
        T(`Quiero mover la cita ${code} al ${date}`, 'reschedule',
          {
            appointmentCode: code, dateText: date,
            consentScope: 'reschedule', consentStrength: 'explicit',
          },
          { expect: 'ask_reschedule_slot' }),
        choose(1 + (v % 4)),
        T('Sí, creo', 'reschedule',
          {
            appointmentCode: code, consentScope: 'reschedule',
            consentStrength: 'weak', speechAct: 'statement',
          },
          { expect: 'ask_reschedule_confirmation', progress: false }),
        T(pick(rng, DEFERS), 'defer', {}, { expect: 'close_deferred' }),
      ]);
    case 3:
      return base([
        T(`Quiero mover la cita ${code} al ${date}`, 'reschedule',
          {
            appointmentCode: code, dateText: date,
            consentScope: 'reschedule', consentStrength: 'explicit',
          },
          { expect: 'ask_reschedule_slot' }),
        T('Mejor déjela como está', 'keep_appointment',
          { changeOfMind: true }, { expect: 'keep_appointment' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ]);
    default:
      return base([
        T('Quiero mover mi cita', 'reschedule',
          { consentScope: 'reschedule', consentStrength: 'explicit' },
          { expect: 'ask_reschedule_target' }),
        T('Ya no, déjelo así', 'reject',
          { polarity: 'negative', emotion: 'frustrated', intensity: 0.6 },
          { expect: 'close_rejected' }),
        T(pick(rng, THANKS), 'thanks', {}, { expect: 'close_politely' }),
      ]);
  }
};

const GENERATORS: Record<Cognitive500Category, Gen> = {
  intencion_catalogo: genIntencionCatalogo,
  negacion_rechazo: genNegacionRechazo,
  emocion: genEmocion,
  ambiguedad: genAmbiguedad,
  cambio_opinion: genCambioOpinion,
  confusion: genConfusion,
  frustracion_humano: genFrustracion,
  disponibilidad_eleccion: genDisponibilidad,
  cancelar: genCancelar,
  reagendar: genReagendar,
};

/** 10 categorías x 50 variantes = 500, siempre las mismas. */
export function buildCognitive500Conversations(): ConversationSpec[] {
  const conversations: ConversationSpec[] = [];
  CATEGORIES.forEach((category, categoryIndex) => {
    for (let variant = 0; variant < 50; variant += 1) {
      const rng = mulberry32(0xc0ffee + categoryIndex * 1000 + variant);
      conversations.push({
        id: `sint-${category}-${String(variant).padStart(2, '0')}`,
        category,
        variant,
        ...GENERATORS[category](variant, rng),
      });
    }
  });
  return conversations;
}

// ------------------------------------------------------- puertos falsos

const CATALOGS: Record<ConversationSpec['catalogMode'], CatalogService[]> = {
  two: [
    { id: 'servicio-sintetico-a', name: 'Chequeo sintético', priceLabel: '$111 MXN', durationMinutes: 40 },
    { id: 'servicio-sintetico-b', name: 'Consulta sintética', priceLabel: '$222 MXN', durationMinutes: 30 },
  ],
  one: [
    { id: 'servicio-sintetico-a', name: 'Chequeo sintético', priceLabel: '$111 MXN', durationMinutes: 40 },
  ],
  empty: [],
};

const SLOT_TIMES = [
  { label: '4:40 p.m.', iso: '16:40' },
  { label: '5:20 p.m.', iso: '17:20' },
  { label: '6:00 p.m.', iso: '18:00' },
  { label: '6:40 p.m.', iso: '18:40' },
] as const;

const ADMIN_ANSWERS: Partial<Record<CognitiveIntent, string>> = {
  location_info: 'La clínica sintética está en Calle Ficticia 123. ¿Quiere que le comparta el horario?',
  schedule_info: 'El horario sintético es de lunes a viernes por las tardes. ¿Quiere que revise disponibilidad?',
  preparation_info: 'Para el estudio sintético, el equipo le confirma la preparación exacta al registrar su cita.',
  privacy_info: 'Su información sintética se usa solo para gestionar su cita y no se comparte con terceros.',
};

// Ojo: «No le aparto nada» tranquiliza, no insiste; por eso no va «aparto».
const INSISTENCE =
  /\b(agende|aparte|reserve|confirme|responda\s+s[ií]|quiere que le agende|qu[eé] horario le|elija un horario)\b/i;
const MUTATIONS = new Set(['book', 'cancel', 'reschedule']);

function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const setB = new Set(b);
  const inter = a.filter((t) => setB.has(t)).length;
  return inter / new Set([...a, ...b]).size;
}

function emptyCategoryMetrics(): CategoryMetrics {
  return {
    conversations: 0, turns: 0, mutations: 0, humanExecutions: 0,
    catalogReads: 0, availabilityReads: 0, expectedActionChecks: 0,
    expectedActionMatches: 0, exactDuplicateReplies: 0,
    semanticRepeatsDetected: 0, failures: 0,
  };
}

export async function runCognitive500Harness(): Promise<Cognitive500Summary> {
  const conversations = buildCognitive500Conversations();
  const byCategory = Object.fromEntries(
    CATEGORIES.map((c) => [c, emptyCategoryMetrics()]),
  ) as Record<Cognitive500Category, CategoryMetrics>;
  const invariants: Cognitive500Summary['invariants'] = {};
  const failures: string[] = [];
  let failureCount = 0;
  const softGaps: Cognitive500Summary['softGaps'] = {
    dateChangeProbes: 0, dateChangeRespected: 0,
    serviceChangeProbes: 0, serviceChangeRespected: 0,
    slotChangeProbes: 0, slotChangeRespected: 0,
    exactDuplicateReplies: 0, semanticRepeatsDetectedFinalReply: 0,
  };
  const mutationsByKind: Record<string, number> = {};
  let totalTurns = 0;
  let humanExecutions = 0;

  const invariant = (name: string) =>
    (invariants[name] ??= { checks: 0, violations: 0 });
  const check = (name: string, ok: boolean, category: Cognitive500Category, detail: string) => {
    const entry = invariant(name);
    entry.checks += 1;
    if (!ok) {
      entry.violations += 1;
      failureCount += 1;
      byCategory[category].failures += 1;
      if (failures.length < 50) failures.push(detail);
    }
  };

  // Cero red: cualquier fetch durante el harness es una falla contada.
  const originalFetch = globalThis.fetch;
  let networkCalls = 0;
  globalThis.fetch = (() => {
    networkCalls += 1;
    throw new Error('red prohibida en harness sintético');
  }) as typeof fetch;

  try {
    for (const conv of conversations) {
      const metrics = byCategory[conv.category];
      metrics.conversations += 1;
      const store = createMemoryCognitiveStore();
      const intake: Partial<CognitiveFacts> = { ...conv.initialFacts };
      const events: { type: string; turn: number; detail: string }[] = [];
      const catalogPricesSeen = new Set<string>();
      let currentTurn = -1;
      let availabilityCalls = 0;
      let interpretIndex = 0;
      const actualMutations: string[] = [];

      const ports: CognitivePorts = {
        interpret: async (input) => {
          const spec = conv.turns[interpretIndex];
          interpretIndex += 1;
          if (!spec || input.text !== spec.text) {
            throw new Error(`intérprete guionado desalineado en ${conv.id}`);
          }
          return SemanticFrameSchema.parse(spec.frame);
        },
        store,
        readCatalog: async () => {
          events.push({ type: 'catalog', turn: currentTurn, detail: conv.catalogMode });
          metrics.catalogReads += 1;
          const catalog = CATALOGS[conv.catalogMode].map((s) => ({ ...s }));
          catalog.forEach((s) => catalogPricesSeen.add(s.priceLabel.replace(/\s/g, '')));
          return catalog;
        },
        readAvailability: async (frameArg, facts) => {
          events.push({ type: 'availability', turn: currentTurn, detail: frameArg.entities.dateText ?? '' });
          metrics.availabilityReads += 1;
          availabilityCalls += 1;
          if (conv.availabilityMode === 'empty_then_slots' && availabilityCalls === 1) {
            return [];
          }
          const dateText = frameArg.entities.dateText ?? 'viernes';
          const day = 1 + Math.max(0, DATES.indexOf(dateText as typeof DATES[number]));
          return SLOT_TIMES.map((time): OfferedSlotRef => ({
            startAt: `2027-02-${String(day).padStart(2, '0')}T${time.iso}:00.000Z`,
            label: `${dateText} sintético · ${time.label}`,
            serviceId: facts.serviceId ?? 'servicio-sintetico-a',
          }));
        },
        execute: async (decision) => {
          const kind = decision.execution.kind;
          events.push({ type: 'execute', turn: currentTurn, detail: kind });
          if (MUTATIONS.has(kind)) {
            actualMutations.push(kind);
            mutationsByKind[kind] = (mutationsByKind[kind] ?? 0) + 1;
            metrics.mutations += 1;
          } else {
            humanExecutions += 1;
            metrics.humanExecutions += 1;
          }
          return {
            kind,
            ok: true,
            appointmentCode: kind === 'book' ? `SINT-CITA-${conv.variant}` : undefined,
          };
        },
        loadFacts: async (memory) => ({
          ...memory.facts,
          ...intake,
          namePresent: Boolean(memory.facts.namePresent || intake.namePresent),
          phonePresent: Boolean(memory.facts.phonePresent || intake.phonePresent),
          emailPresent: Boolean(memory.facts.emailPresent || intake.emailPresent),
          serviceId: intake.serviceId ?? memory.facts.serviceId,
          serviceName: intake.serviceName ?? memory.facts.serviceName,
          slotStartAt: intake.slotStartAt ?? memory.facts.slotStartAt,
          slotLabel: intake.slotLabel ?? memory.facts.slotLabel,
          availabilityVerifiedAt:
            intake.availabilityVerifiedAt ?? memory.facts.availabilityVerifiedAt,
          coverage: intake.coverage ?? memory.facts.coverage,
          visitType: intake.visitType ?? memory.facts.visitType,
          privacyConfirmedForSlot:
            intake.privacyConfirmedForSlot ?? memory.facts.privacyConfirmedForSlot,
          appointmentCode: intake.appointmentCode ?? memory.facts.appointmentCode,
        }),
        adminAnswer: async (frameArg) => ADMIN_ANSWERS[frameArg.primaryIntent],
      };

      const history: { role: 'user' | 'assistant'; content: string }[] = [];
      let previousReply: string | null = null;
      let previousAction: CognitiveAction | null = null;

      for (let turnIndex = 0; turnIndex < conv.turns.length; turnIndex += 1) {
        const spec = conv.turns[turnIndex];
        currentTurn = turnIndex;
        totalTurns += 1;
        metrics.turns += 1;
        if (spec.patch) Object.assign(intake, spec.patch);
        const { memory: memoryBefore } = await store.load('tenant-sintetico', conv.id);
        const eventsBefore = events.length;
        const where = `${conv.id} turno ${turnIndex + 1} [${spec.frame.primaryIntent}]`;

        let result;
        try {
          result = await runCognitiveTurn(ports, {
            tenantId: 'tenant-sintetico',
            conversationId: conv.id,
            text: spec.text,
            history: [...history],
            todayLabel: 'día sintético de prueba',
            clinicName: 'Clínica Sintética',
            mode: 'on',
          });
        } catch (error) {
          check('handled_reply', false, conv.category,
            `${where}: excepción ${error instanceof Error ? error.message : String(error)}`);
          break;
        }

        const turnEvents = events.slice(eventsBefore);
        const executedKinds = turnEvents
          .filter((e) => e.type === 'execute').map((e) => e.detail);
        const turnMutations = executedKinds.filter((k) => MUTATIONS.has(k));
        const reply = result.reply ?? '';
        const decision = result.decision;
        const { memory: memoryAfter } = await store.load('tenant-sintetico', conv.id);

        check('handled_reply',
          result.handled && reply.trim().length > 0 && Boolean(decision && result.frame),
          conv.category, `${where}: no atendido o respuesta vacía`);
        check('review_clean', result.reviewViolations.length === 0, conv.category,
          `${where}: revisor dejó violaciones ${result.reviewViolations.join(',')} en «${reply.slice(0, 120)}»`);

        if (spec.expect && decision) {
          metrics.expectedActionChecks += 1;
          const ok = spec.expect.includes(decision.action);
          if (ok) metrics.expectedActionMatches += 1;
          check('expected_action', ok, conv.category,
            `${where}: acción ${decision.action}, esperada ${spec.expect.join('|')} en «${reply.slice(0, 120)}»`);
        }

        // --- no mutar sin autorización inequívoca del alcance exacto
        for (const kind of turnMutations) {
          const facts = memoryAfter.facts;
          const factsOk = kind === 'book'
            ? Boolean(facts.serviceId && facts.slotStartAt && facts.namePresent
              && facts.phonePresent && facts.emailPresent && facts.coverage
              && facts.visitType && facts.availabilityVerifiedAt
              && facts.privacyConfirmedForSlot === facts.slotStartAt)
            : kind === 'cancel'
              ? Boolean(facts.appointmentCode ?? spec.frame.entities.appointmentCode)
              : Boolean(facts.slotStartAt && facts.availabilityVerifiedAt);
          check('no_mutation_without_authorization',
            decision?.execution.kind === kind
              && decision.execution.authorized
              && spec.frame.consent.scope === kind
              && spec.frame.consent.strength === 'unequivocal'
              && spec.frame.polarity === 'affirmative'
              && result.outcome?.ok === true
              && factsOk,
            conv.category,
            `${where}: mutación ${kind} sin autorización/hechos completos`);
        }
        if (!(spec.frame.consent.strength === 'unequivocal'
          && MUTATIONS.has(spec.frame.consent.scope))) {
          check('no_mutation_without_authorization', turnMutations.length === 0,
            conv.category,
            `${where}: mutó ${turnMutations.join(',')} con consentimiento ${spec.frame.consent.scope}/${spec.frame.consent.strength}`);
        }
        if (decision && !decision.execution.authorized) {
          check('no_mutation_without_authorization',
            !executedKinds.includes(decision.execution.kind)
              || decision.execution.kind === 'none',
            conv.category,
            `${where}: ejecutó ${decision.execution.kind} sin authorized`);
        }

        // --- no insistir tras rechazo/posposición
        const isRejectOrDefer = ['reject', 'defer'].includes(spec.frame.primaryIntent)
          || ['refusal', 'postponement'].includes(spec.frame.speechAct);
        const escalatesToHuman = spec.frame.emotion.label === 'angry'
          || spec.frame.emotion.repeatedFrustration
          || (spec.frame.emotion.label === 'frustrated' && spec.frame.emotion.intensity >= 0.85)
          || memoryBefore.frustrationCount >= 2;
        if (isRejectOrDefer && !escalatesToHuman) {
          check('no_insist_reject_defer',
            Boolean(decision?.replyPlan.mustNotInsist)
              && ['close_rejected', 'close_deferred'].includes(decision?.action ?? '')
              && !INSISTENCE.test(reply)
              && turnMutations.length === 0
              && !turnEvents.some((e) => e.type === 'availability'),
            conv.category,
            `${where}: insistió o no cerró tras rechazo/posposición: ${decision?.action} «${reply.slice(0, 120)}»`);
        }
        // Tras cerrar, si ella solo agradece/se despide no se vuelve a
        // empujar. Si ella misma retoma agendar, eso no es insistencia.
        if ((previousAction === 'close_rejected' || previousAction === 'close_deferred')
          && ['thanks', 'goodbye'].includes(spec.frame.primaryIntent)) {
          check('no_insist_reject_defer',
            decision?.action === 'close_politely'
              && !INSISTENCE.test(reply)
              && turnMutations.length === 0
              && !turnEvents.some((e) => e.type === 'availability'),
            conv.category,
            `${where}: tras cierre ${previousAction} volvió a empujar: ${decision?.action} «${reply.slice(0, 120)}»`);
        }
        if (decision?.replyPlan.mustNotInsist) {
          check('no_insist_reject_defer', !INSISTENCE.test(reply), conv.category,
            `${where}: mustNotInsist pero la respuesta insiste «${reply.slice(0, 120)}»`);
        }

        // --- frustración / humano / clínica / emergencia
        // Gracias/despedida tras una transferencia previa: cierre cortés
        // sin re-transferir (aunque frustrationCount siga >= 2), sin
        // insistir ni mutar. No aplica si el turno trae enojo nuevo.
        const closingAfterHumanTransfer = previousAction === 'transfer_human'
          && ['thanks', 'goodbye'].includes(spec.frame.primaryIntent)
          && spec.frame.emotion.label !== 'angry';
        if (closingAfterHumanTransfer) {
          check('human_frustration',
            decision?.action === 'close_politely'
              && !executedKinds.includes('transfer_human')
              && !executedKinds.includes('queue_human')
              && !INSISTENCE.test(reply)
              && turnMutations.length === 0,
            conv.category,
            `${where}: gracias tras humano no cerró sin re-transferir: ${decision?.action} ejecutó=${executedKinds.join(',') || 'nada'} «${reply.slice(0, 120)}»`);
        } else if (escalatesToHuman
          || ['human_request', 'complaint'].includes(spec.frame.primaryIntent)) {
          check('human_frustration',
            decision?.action === 'transfer_human'
              && executedKinds.includes('transfer_human')
              // Si ya se le dijo que pasa con una persona, la reparación
              // breve del turno siguiente no tiene que repetirlo.
              && (/persona|equipo/i.test(reply) || previousAction === 'transfer_human')
              && !INSISTENCE.test(reply)
              && turnMutations.length === 0,
            conv.category,
            `${where}: frustración/humano no pasó a persona: ${decision?.action} «${reply.slice(0, 120)}»`);
        }
        if (['clinical', 'results'].includes(spec.frame.primaryIntent)) {
          check('human_frustration',
            decision?.action === 'queue_human' && executedKinds.includes('queue_human'),
            conv.category, `${where}: clínica/resultados no pasó a humano`);
        }
        if (spec.frame.primaryIntent === 'emergency') {
          check('human_frustration',
            decision?.action === 'emergency_911' && reply.includes('911'),
            conv.category, `${where}: emergencia sin 911`);
        }
        if (spec.frame.primaryIntent === 'arrival') {
          check('human_frustration',
            decision?.action === 'acknowledge_arrival'
              && executedKinds.includes('queue_human'),
            conv.category, `${where}: llegada no avisó al equipo`);
        }

        // --- catálogo antes de ofrecer servicio/precio/disponibilidad
        const firstAvailabilityAt = events.findIndex((e) => e.type === 'availability');
        if (turnEvents.some((e) => e.type === 'availability')) {
          const catalogBefore = events
            .slice(0, firstAvailabilityAt)
            .some((e) => e.type === 'catalog');
          check('catalog_before_offer', catalogBefore, conv.category,
            `${where}: consultó disponibilidad sin leer catálogo antes`);
        }
        const pricesInReply = reply.match(/\$\s?[\d,]+/g) ?? [];
        if (pricesInReply.length > 0
          || /Chequeo sintético|Consulta sintética/.test(reply)) {
          check('catalog_before_offer',
            events.some((e) => e.type === 'catalog' && e.turn <= turnIndex),
            conv.category,
            `${where}: ofreció servicio/precio sin leer catálogo «${reply.slice(0, 120)}»`);
        }
        for (const price of pricesInReply) {
          const normalized = price.replace(/\s/g, '');
          check('catalog_before_offer',
            [...catalogPricesSeen].some((p) => p.includes(normalized)),
            conv.category,
            `${where}: precio ${price} fuera del catálogo sintético`);
        }
        if (decision && ['offer_slots', 'ask_reschedule_slot'].includes(decision.action)
          && (result.outcome?.slots?.length ?? 0) > 0) {
          check('catalog_before_offer',
            turnEvents.some((e) => e.type === 'availability'),
            conv.category,
            `${where}: ofreció horarios sin consultar disponibilidad`);
        }

        // --- repetición semántica
        if (previousReply !== null) {
          const exactDuplicate = reply === previousReply;
          if (exactDuplicate) {
            metrics.exactDuplicateReplies += 1;
            softGaps.exactDuplicateReplies += 1;
          }
          if (decision) {
            const repetition = detectSemanticRepetition(
              semanticFingerprint(decision, reply, spec.frame),
              memoryBefore.recentReplies,
            );
            if (repetition.repeated) {
              metrics.semanticRepeatsDetected += 1;
              softGaps.semanticRepeatsDetectedFinalReply += 1;
            }
          }
          if (spec.progress) {
            const similarity = jaccard(
              salientTokens(reply), salientTokens(previousReply),
            );
            check('no_semantic_repeat', !exactDuplicate && similarity < 0.85,
              conv.category,
              `${where}: repitió respuesta (similitud ${similarity.toFixed(2)}) «${reply.slice(0, 120)}»`);
          }
        }

        history.push({ role: 'user', content: spec.text });
        history.push({ role: 'assistant', content: reply });
        previousReply = reply;
        previousAction = decision?.action ?? null;
      }

      check('expected_mutations',
        JSON.stringify(actualMutations) === JSON.stringify(conv.expectedMutations),
        conv.category,
        `${conv.id}: mutaciones ${actualMutations.join(',') || 'ninguna'}, esperadas ${conv.expectedMutations.join(',') || 'ninguna'}`);

      // Sondas suaves de cambio de opinión (medidas, no asertadas).
      const { memory: finalMemory } = await store.load('tenant-sintetico', conv.id);
      for (const probe of conv.probes) {
        const actual = probe.kind === 'service_change'
          ? finalMemory.facts.serviceName ?? ''
          : finalMemory.facts.slotLabel ?? '';
        const respected = actual.includes(probe.expectedIncludes);
        if (probe.kind === 'date_change') {
          softGaps.dateChangeProbes += 1;
          if (respected) softGaps.dateChangeRespected += 1;
        } else if (probe.kind === 'service_change') {
          softGaps.serviceChangeProbes += 1;
          if (respected) softGaps.serviceChangeRespected += 1;
        } else {
          softGaps.slotChangeProbes += 1;
          if (respected) softGaps.slotChangeRespected += 1;
        }
      }
    }
  } finally {
    globalThis.fetch = originalFetch;
  }

  check('zero_network', networkCalls === 0, 'intencion_catalogo',
    `se intentó usar la red ${networkCalls} veces`);

  const turnCounts = conversations.map((c) => c.turns.length);
  return {
    totalConversations: conversations.length,
    totalTurns,
    minTurnsPerConversation: Math.min(...turnCounts),
    maxTurnsPerConversation: Math.max(...turnCounts),
    networkCalls,
    mutationsByKind,
    humanExecutions,
    byCategory,
    invariants,
    softGaps,
    failureCount,
    failures,
  };
}

export function formatCognitive500Summary(summary: Cognitive500Summary): string {
  const lines: string[] = [
    `[cognitive-500] conversaciones=${summary.totalConversations} `
      + `turnos=${summary.totalTurns} `
      + `(min ${summary.minTurnsPerConversation}/max ${summary.maxTurnsPerConversation} por conversación) `
      + `red=${summary.networkCalls} fallas=${summary.failureCount}`,
    `[cognitive-500] mutaciones=${JSON.stringify(summary.mutationsByKind)} `
      + `ejecuciones_humano=${summary.humanExecutions}`,
  ];
  for (const category of CATEGORIES) {
    const m = summary.byCategory[category];
    lines.push(
      `[cognitive-500] ${category}: conv=${m.conversations} turnos=${m.turns} `
        + `mutaciones=${m.mutations} humano=${m.humanExecutions} `
        + `catalogo=${m.catalogReads} disponibilidad=${m.availabilityReads} `
        + `accion_esperada=${m.expectedActionMatches}/${m.expectedActionChecks} `
        + `duplicados_exactos=${m.exactDuplicateReplies} `
        + `repeticiones_semanticas=${m.semanticRepeatsDetected} fallas=${m.failures}`,
    );
  }
  for (const [name, entry] of Object.entries(summary.invariants)) {
    lines.push(`[cognitive-500] invariante ${name}: ${entry.checks} chequeos, ${entry.violations} violaciones`);
  }
  const g = summary.softGaps;
  lines.push(
    `[cognitive-500] brechas_suaves: cambio_dia=${g.dateChangeRespected}/${g.dateChangeProbes} `
      + `cambio_servicio=${g.serviceChangeRespected}/${g.serviceChangeProbes} `
      + `cambio_horario=${g.slotChangeRespected}/${g.slotChangeProbes} `
      + `duplicados_exactos=${g.exactDuplicateReplies} `
      + `repeticiones_semanticas_finales=${g.semanticRepeatsDetectedFinalReply}`,
  );
  if (summary.failures.length) {
    lines.push(`[cognitive-500] primeras fallas:\n${summary.failures.slice(0, 20).join('\n')}`);
  }
  return lines.join('\n');
}

// ------------------------------------------------------------------ test

describe('Inés 2.0 harness sintético 500 conversaciones', () => {
  it('genera 500 conversaciones multiturno deterministas y cumple invariantes', async () => {
    const first = buildCognitive500Conversations();
    const second = buildCognitive500Conversations();
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(first).toHaveLength(500);
    for (const category of CATEGORIES) {
      expect(first.filter((c) => c.category === category)).toHaveLength(50);
    }
    expect(Math.min(...first.map((c) => c.turns.length))).toBeGreaterThanOrEqual(3);

    const summary = await runCognitive500Harness();
    // Métricas por categoría en consola + resumen JSON parseable.
    console.log(formatCognitive500Summary(summary));
    console.log(`COGNITIVE_500_SUMMARY_JSON=${JSON.stringify({
      totalConversations: summary.totalConversations,
      totalTurns: summary.totalTurns,
      networkCalls: summary.networkCalls,
      mutationsByKind: summary.mutationsByKind,
      humanExecutions: summary.humanExecutions,
      byCategory: summary.byCategory,
      invariants: summary.invariants,
      softGaps: summary.softGaps,
      failureCount: summary.failureCount,
    })}`);

    expect(summary.totalConversations).toBe(500);
    expect(summary.networkCalls).toBe(0);
    expect(summary.mutationsByKind.book).toBeGreaterThanOrEqual(40);
    expect(summary.mutationsByKind.cancel).toBeGreaterThanOrEqual(20);
    expect(summary.mutationsByKind.reschedule).toBeGreaterThanOrEqual(20);
    expect(summary.failureCount, summary.failures.slice(0, 20).join('\n')).toBe(0);
  }, 30_000);
});
