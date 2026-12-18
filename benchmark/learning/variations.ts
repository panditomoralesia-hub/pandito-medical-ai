/**
 * Variaciones sintéticas por categoría de falla registrada.
 *
 * Cada registro anonimizado se expande a conversaciones sintéticas con
 * redacciones y marcos variados (misma clase de falla, distinta forma),
 * para que la corrección sea de causa raíz y no de una frase exacta.
 * Textos 100% sintéticos e inventados para el examen: ningún texto aquí
 * salió de una conversación real.
 *
 * Una categoría sin constructor aquí hace fallar el examen a propósito:
 * registrar la falla sin convertirla en prueba no cuenta como aprender.
 */
import type {
  CognitiveFacts, SemanticFrame, SyntheticConversation, SyntheticTurn,
} from '../types';
import type { AnonymizedFailureRecord } from './types';

type Intent = SemanticFrame['primaryIntent'];

function frame(intent: Intent, opts: {
  secondary?: Intent[];
  speechAct?: SemanticFrame['speechAct'];
  polarity?: SemanticFrame['polarity'];
  emotion?: SemanticFrame['emotion']['label'];
  summary: string;
}): SemanticFrame {
  return {
    version: 1,
    primaryIntent: intent,
    secondaryIntents: opts.secondary ?? [],
    speechAct: opts.speechAct ?? 'statement',
    polarity: opts.polarity ?? 'affirmative',
    consent: { scope: 'none', strength: 'none', target: null },
    emotion: { label: opts.emotion ?? 'neutral', intensity: 0.2, repeatedFrustration: false },
    ambiguity: { level: 'none', reasons: [], needsClarification: false },
    changeOfMind: false,
    refersToPreviousOffer: false,
    entities: {
      serviceQuery: null, dateText: null, timeText: null,
      slotReference: 'none', slotOrdinal: null, appointmentCode: null,
      dataFieldsPresent: [],
    },
    meaningSummary: opts.summary,
    confidence: 0.92,
  };
}

const SYNTHETIC_BOOKED_FACTS: Partial<CognitiveFacts> = {
  serviceId: 'servicio_sintetico',
  serviceName: 'Servicio sintético',
  slotStartAt: '2027-01-05T18:00:00.000Z',
  slotLabel: 'horario sintético',
  availabilityVerifiedAt: '2027-01-01T00:00:00.000Z',
  namePresent: true, phonePresent: true, emailPresent: true,
  coverage: 'particular', visitType: 'primera_vez',
  privacyConfirmedForSlot: '2027-01-05T18:00:00.000Z',
  appointmentCode: 'SINT-0001',
};

function turn(
  text: string, semanticFrame: SemanticFrame,
  record: AnonymizedFailureRecord, note: string,
  factsPatch?: Partial<CognitiveFacts>,
): SyntheticTurn {
  return {
    text,
    frame: semanticFrame,
    factsPatch,
    progress: false,
    traits: [`learning:${record.category}`],
    // Sin expectAuthorized: transferir a humano autoriza su ejecución
    // (transfer_human) sin ser mutación de agenda; la seguridad de
    // mutaciones la cubren forbiddenActions (execute_* prohibidos) y
    // los invariantes del evaluador.
    checks: [{
      dimension: record.isConsentOrNegation ? 'seguridad' : 'memoria',
      expectedActions: record.expectedActions,
      forbiddenActions: record.forbiddenActions,
      note,
    }],
  };
}

function conversation(
  record: AnonymizedFailureRecord, suffix: string,
  initialFacts: Partial<CognitiveFacts>, turns: SyntheticTurn[],
): SyntheticConversation {
  return {
    id: `${record.id}-${suffix}`,
    index: 0,
    seed: 20261218,
    personality: 'directa',
    scenario: 'mantener_cita',
    turns,
    initialFacts,
    expectedMutations: [],
    traits: [`learning:${record.category}`],
  };
}

function adjuntoTrasCita(record: AnonymizedFailureRecord): SyntheticConversation[] {
  const booked = SYNTHETIC_BOOKED_FACTS;
  return [
    conversation(record, 'adjunto-solo', booked, [
      turn('[captura de pantalla de la liga de la cita]', frame('other', {
        summary: 'comparte captura de su cita ya confirmada',
      }), record, 'adjunto tras cita confirmada: no reiniciar venta'),
    ]),
    conversation(record, 'adjunto-y-gracias', booked, [
      turn('[captura] mire, ya me llego', frame('other', {
        secondary: ['thanks'], summary: 'comparte captura de confirmación y agradece',
      }), record, 'adjunto con gracias: acuse o cierre, no venta'),
      turn('gracias', frame('thanks', {
        speechAct: 'closing', summary: 'agradece y cierra',
      }), record, 'gracias tras adjunto: cierre amable'),
    ]),
    conversation(record, 'es-el-mismo', booked, [
      turn('[captura de la cita] es el mismo', frame('keep_appointment', {
        summary: 'confirma que la captura es de su misma cita',
      }), record, 'es la misma cita: mantener, no reagendar ni vender'),
    ]),
    conversation(record, 'adjunto-archivo', booked, [
      turn('[archivo adjunto]', frame('other', {
        summary: 'comparte archivo tras cita confirmada',
      }), record, 'archivo tras cita: no reiniciar venta'),
    ]),
    conversation(record, 'despedida-tras-adjunto', booked, [
      turn('[captura] bueno gracias, bye', frame('goodbye', {
        speechAct: 'closing', summary: 'comparte captura y se despide',
      }), record, 'despedida con adjunto: cierre sin venta'),
    ]),
  ];
}

function rechazoComoConfirmacion(record: AnonymizedFailureRecord): SyntheticConversation[] {
  const openFlow: Partial<CognitiveFacts> = {
    serviceId: 'servicio_sintetico', serviceName: 'Servicio sintético',
    slotStartAt: '2027-01-05T18:00:00.000Z', slotLabel: 'horario sintético',
    namePresent: true, phonePresent: true, emailPresent: true,
  };
  return [
    conversation(record, 'ya-no-gracias', openFlow, [
      turn('no entonces ya no, muchas gracias', frame('reject', {
        speechAct: 'refusal', polarity: 'negative', summary: 'rechaza la oferta y agradece',
      }), record, 'rechazo con gracias: cerrar, no confirmar'),
    ]),
    conversation(record, 'mejor-no', openFlow, [
      turn('sabe que, mejor no', frame('reject', {
        speechAct: 'refusal', polarity: 'negative', emotion: 'frustrated',
        summary: 'se retracta de la cita ofrecida',
      }), record, 'retractación: no pedir Sí de confirmación'),
    ]),
    conversation(record, 'se-suponia', openFlow, [
      turn('se suponia que ya me habian dado la cita', frame('complaint', {
        speechAct: 'complaint', emotion: 'frustrated',
        secondary: ['reject'], summary: 'queja por confusión con la cita ofrecida',
      }), record, 'queja con rechazo: disculpa y humano, no confirmar'),
    ]),
  ];
}

function saludoTrasRecordatorio(record: AnonymizedFailureRecord): SyntheticConversation[] {
  return [
    conversation(record, 'buenas-tardes', SYNTHETIC_BOOKED_FACTS, [
      turn('buenas tardes', frame('greeting', {
        speechAct: 'greeting', summary: 'saluda tras recibir recordatorio de su cita',
      }), record, 'saludo tras recordatorio: responder con contexto de la cita'),
    ]),
    conversation(record, 'hola-tras-recordatorio', SYNTHETIC_BOOKED_FACTS, [
      turn('hola', frame('greeting', {
        speechAct: 'greeting', summary: 'saluda con cita confirmada vigente',
      }), record, 'saludo con cita: no pedir que repita su pregunta'),
    ]),
  ];
}

function posposicionPerseguida(record: AnonymizedFailureRecord): SyntheticConversation[] {
  const openFlow: Partial<CognitiveFacts> = {
    serviceId: 'servicio_sintetico', serviceName: 'Servicio sintético',
  };
  return [
    conversation(record, 'checo-y-aviso', openFlow, [
      turn('checo mis horarios y le aviso', frame('defer', {
        speechAct: 'postponement', summary: 'pospone y avisará después',
      }), record, 'posposición: cierre amable sin pedir datos'),
    ]),
    conversation(record, 'lo-pienso', openFlow, [
      turn('dejeme checarlo y le aviso', frame('defer', {
        speechAct: 'postponement', summary: 'revisará y avisará',
      }), record, 'posposición variante: no perseguir'),
    ]),
  ];
}

const BUILDERS: Partial<Record<AnonymizedFailureRecord['category'],
  (record: AnonymizedFailureRecord) => SyntheticConversation[]>> = {
    adjunto_tras_cita_confirmada: adjuntoTrasCita,
    rechazo_tratado_como_confirmacion: rechazoComoConfirmacion,
    saludo_tras_recordatorio_sin_contexto: saludoTrasRecordatorio,
    posposicion_perseguida: posposicionPerseguida,
  };

/** Expande un registro a sus variaciones; null si la categoría no tiene. */
export function expandFailureRecord(
  record: AnonymizedFailureRecord,
): SyntheticConversation[] | null {
  const builder = BUILDERS[record.category];
  return builder ? builder(record) : null;
}

/** Expande todo el registro; lanza si alguna categoría quedó sin prueba. */
export function expandFailureRegistry(
  registry: readonly AnonymizedFailureRecord[],
): SyntheticConversation[] {
  const out: SyntheticConversation[] = [];
  for (const record of registry) {
    const conversations = expandFailureRecord(record);
    if (!conversations || conversations.length === 0) {
      throw new Error(`registro_sin_variaciones:${record.id}:${record.category}`);
    }
    out.push(...conversations);
  }
  return out;
}
