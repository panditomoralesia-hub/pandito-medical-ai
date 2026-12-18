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
