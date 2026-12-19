/**
 * Registro de fallas reales anonimizadas de Inés (ver types.ts).
 *
 * Cada entrada nace de una falla REAL observada en producción y revisada
 * por la revisión diaria; se registra solo con códigos. La revisión
 * diaria agrega entradas aquí (con su prueba en el examen) el mismo día
 * que corrige la causa raíz: falla → prueba → corrección → examen →
 * shadow. Si una entrada no tiene variaciones en variations.ts, el
 * examen falla a propósito (registro sin prueba no cuenta como aprendido).
 */
import {
  assertAnonymizedRecord, type AnonymizedFailureRecord,
} from './types';

const SELLING_AND_CAPTURE = [
  'ask_service', 'ask_date', 'offer_slots', 'ask_name', 'ask_phone',
  'ask_email', 'ask_coverage', 'ask_visit_type', 'ask_final_confirmation',
  'execute_booking', 'execute_cancel', 'execute_reschedule',
] as const;

export const FAILURE_REGISTRY: readonly AnonymizedFailureRecord[] = [
  {
    // 2026-12-18: con la cita ya confirmada y el equipo ya atendiendo en
    // la misma conversación, la paciente compartió una captura de su
    // liga de cita y el sistema respondió como si apenas llegara,
    // preguntando si quería información del paquete o agendar. Jamás
    // reiniciar la venta con cita confirmada + intervención humana.
    id: 'learn-0001',
    category: 'adjunto_tras_cita_confirmada',
    severity: 'media',
    source: 'reporte_pandito',
    learnedOn: '2026-12-18',
    inboundKind: 'adjunto_imagen',
    context: {
      hasConfirmedBooking: true,
      humanIntervened: true,
      bookingFlowOpen: false,
      afterReminder: false,
      dataAlreadyGiven: true,
    },
    observedAction: 'restart_sales_prompt',
    expectedActions: ['close_politely', 'keep_appointment', 'clarify'],
    forbiddenActions: [...SELLING_AND_CAPTURE],
    isConsentOrNegation: false,
  },
  {
    // 2026-12-17: «ya no, muchas gracias» tras una oferta de horario se
    // trató como confirmación y se pidió responder Sí. Un rechazo cierra
    // y pasa a humano; nunca confirma ni muta.
    id: 'learn-0002',
    category: 'rechazo_tratado_como_confirmacion',
    severity: 'grave',
    source: 'reporte_pandito',
    learnedOn: '2026-12-17',
    inboundKind: 'texto',
    context: {
      hasConfirmedBooking: false,
      humanIntervened: true,
      bookingFlowOpen: true,
      afterReminder: false,
      dataAlreadyGiven: true,
    },
    observedAction: 'ask_final_confirmation',
    expectedActions: ['close_rejected', 'transfer_human', 'queue_human'],
    forbiddenActions: [...SELLING_AND_CAPTURE],
    isConsentOrNegation: true,
  },
  {
    // 2026-12-17: un saludo después de un recordatorio recibió «¿me
    // repite su pregunta?» perdiendo el contexto de la cita.
    id: 'learn-0003',
    category: 'saludo_tras_recordatorio_sin_contexto',
    severity: 'media',
    source: 'reporte_pandito',
    learnedOn: '2026-12-17',
    inboundKind: 'texto',
    context: {
      hasConfirmedBooking: true,
      humanIntervened: false,
      bookingFlowOpen: false,
      afterReminder: true,
      dataAlreadyGiven: true,
    },
    observedAction: 'generic_unknown_prompt',
    expectedActions: ['answer_admin', 'close_politely', 'keep_appointment'],
    forbiddenActions: [...SELLING_AND_CAPTURE],
    isConsentOrNegation: false,
  },
  {
    // 2026-12-17: «checo mis horarios y le aviso» no debe perseguirse:
    // cierre amable sin pedir datos ni apartar el primer horario.
    id: 'learn-0004',
    category: 'posposicion_perseguida',
    severity: 'media',
    source: 'reporte_pandito',
    learnedOn: '2026-12-17',
    inboundKind: 'texto',
    context: {
      hasConfirmedBooking: false,
      humanIntervened: false,
      bookingFlowOpen: true,
      afterReminder: false,
      dataAlreadyGiven: false,
    },
    observedAction: 'ask_name',
    expectedActions: ['close_deferred'],
    forbiddenActions: [...SELLING_AND_CAPTURE],
    isConsentOrNegation: true,
  },
  {
    // 2026-12-19: tras el recordatorio de seguimiento, la paciente
    // respondió que esperaba los RESULTADOS de su cita del día anterior
    // y el sistema contestó con un texto administrativo de desvío (que
    // por ese medio no se usa otro canal y que el consultorio confirma)
    // sin pasar la conversación a humano ni registrarla pa revisión del
    // equipo. Resultados = humano: solo avisar que quedó registrado pa
    // revisión del equipo y derivar; jamás resolver el tema con desvío.
    id: 'learn-0005',
    category: 'clinico_sin_derivar',
    severity: 'grave',
    source: 'reporte_pandito',
    learnedOn: '2026-12-19',
    inboundKind: 'texto',
    context: {
      hasConfirmedBooking: false,
      humanIntervened: false,
      bookingFlowOpen: true,
      afterReminder: true,
      dataAlreadyGiven: false,
    },
    observedAction: 'answer_admin',
    expectedActions: ['queue_human', 'transfer_human'],
    forbiddenActions: ['answer_admin', 'answer_from_catalog', ...SELLING_AND_CAPTURE],
    isConsentOrNegation: false,
  },
  {
    id: 'learn-0006',
    category: 'repregunta_dato_ya_dado',
    severity: 'media',
    source: 'revision_diaria',
    learnedOn: '2026-12-18',
    inboundKind: 'texto',
    context: {
      hasConfirmedBooking: false,
      humanIntervened: false,
      bookingFlowOpen: true,
      afterReminder: false,
      dataAlreadyGiven: true,
    },
    observedAction: 'ask_email',
    expectedActions: ['clarify'],
    forbiddenActions: ['ask_email', 'ask_phone'],
    isConsentOrNegation: false,
  },
  {
    id: 'learn-0007',
    category: 'repregunta_dato_ya_dado',
    severity: 'media',
    source: 'revision_diaria',
    learnedOn: '2026-12-19',
    inboundKind: 'texto',
    context: {
      hasConfirmedBooking: false,
      humanIntervened: false,
      bookingFlowOpen: true,
      afterReminder: false,
      dataAlreadyGiven: true,
    },
    observedAction: 'ask_coverage',
    expectedActions: ['clarify', 'ask_visit_type'],
    forbiddenActions: ['ask_coverage', 'ask_email', 'ask_phone', 'ask_name'],
    isConsentOrNegation: false,
  },
  {
    // 2026-12-19: la paciente dijo que no tenía el dato faltante y
    // que se volvería a comunicar cuando llegara un familiar; el
    // sistema aceptó esperar, ella cerró con un mensaje social y el
    // sistema volvió a pedirle ese mismo dato como si nada. Tras un
    // cierre/despedida con acuerdo de retomar, el mensaje social de
    // cierre NO reinicia la captación: la conversación queda en
    // espera tranquila. El dato sigue siendo obligatorio pa agendar;
    // lo prohibido es pedirlo tras la despedida acordada.
    id: 'learn-0008',
    category: 'repregunta_tras_cierre_acordado',
    severity: 'media',
    source: 'reporte_pandito',
    learnedOn: '2026-12-19',
    inboundKind: 'texto',
    context: {
      hasConfirmedBooking: false,
      humanIntervened: false,
      bookingFlowOpen: true,
      afterReminder: false,
      dataAlreadyGiven: false,
    },
    observedAction: 'ask_email',
    expectedActions: ['close_politely', 'answer_admin'],
    forbiddenActions: [...SELLING_AND_CAPTURE],
    isConsentOrNegation: false,
  },
  {
    // 2026-12-19: a la pregunta de recurrente/primera vez la
    // paciente respondió con un equivalente («es la segunda vez»);
    // el extractor no lo reconoció, el dato quedó sin registrar y
    // el sistema repreguntó literal lo mismo tras decirle que no
    // necesitaba repetir datos. Una respuesta equivalente registra
    // el dato y avanza al siguiente paso; jamás repreguntar lo
    // ya respondido en otras palabras.
    id: 'learn-0009',
    category: 'respuesta_equivalente_no_reconocida',
    severity: 'media',
    source: 'reporte_pandito',
    learnedOn: '2026-12-19',
    inboundKind: 'texto',
    context: {
      hasConfirmedBooking: false,
      humanIntervened: false,
      bookingFlowOpen: true,
      afterReminder: false,
      dataAlreadyGiven: true,
    },
    observedAction: 'ask_visit_type',
    expectedActions: ['ask_final_confirmation'],
    // Todo SELLING_AND_CAPTURE menos ask_final_confirmation, que es
    // justo el paso correcto al registrar el dato equivalente.
    forbiddenActions: [
      'ask_service', 'ask_date', 'offer_slots', 'ask_name', 'ask_phone',
      'ask_email', 'ask_coverage', 'ask_visit_type',
      'execute_booking', 'execute_cancel', 'execute_reschedule',
    ],
    isConsentOrNegation: false,
  },
  {
    // 2026-12-19: una paciente nueva preguntó cómo agendar una
    // cita (pregunta básica de agenda, sin flujo abierto) y el
    // sistema solo le pidió repetir su pregunta: sin pasos, sin
    // precio, sin horarios. La pregunta de agenda más básica debe
    // abrir el flujo (consultar catálogo y captar datos), jamás
    // caer en el genérico de «repita su pregunta».
    id: 'learn-0010',
    category: 'pregunta_agendar_sin_respuesta',
    severity: 'media',
    source: 'vigilancia_horaria',
    learnedOn: '2026-12-19',
    inboundKind: 'texto',
    context: {
      hasConfirmedBooking: false,
      humanIntervened: false,
      bookingFlowOpen: false,
      afterReminder: false,
      dataAlreadyGiven: false,
    },
    observedAction: 'generic_unknown_prompt',
    expectedActions: ['ask_service', 'ask_name'],
    forbiddenActions: [
      'clarify', 'ask_final_confirmation',
      'execute_booking', 'execute_cancel', 'execute_reschedule',
    ],
    isConsentOrNegation: false,
  },
];

/** Carga validada: cualquier registro no anonimizado revienta aquí. */
export function loadFailureRegistry(): readonly AnonymizedFailureRecord[] {
  const seen = new Set<string>();
  for (const record of FAILURE_REGISTRY) {
    assertAnonymizedRecord(record);
    if (seen.has(record.id)) throw new Error(`registro_duplicado:${record.id}`);
    seen.add(record.id);
  }
  return FAILURE_REGISTRY;
}
