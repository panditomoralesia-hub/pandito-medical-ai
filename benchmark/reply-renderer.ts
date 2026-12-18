/**
 * Redactor determinista de respuestas para el benchmark.
 *
 * Sustituye al writer de producción con plantillas de usted, una sola
 * pregunta y variantes por explanationVariant. Naturalidad/empatía del
 * benchmark miden decisión + este redactor (pipeline offline), NO la
 * redacción real de producción. Precio y servicio son sintéticos.
 */
import type { CognitiveAction, CognitiveDecision, SemanticFrame } from './types';

export const SYNTHETIC_CATALOG_PRICES = ['$999'] as const;

const TEMPLATES: Partial<Record<CognitiveAction, readonly string[]>> = {
  answer_admin: [
    'Con gusto le comparto la información del consultorio sintético.',
    'Claro, le explico: es un consultorio sintético de prueba.',
    'Por supuesto, esa información se la confirmo enseguida.',
  ],
  answer_from_catalog: [
    'El servicio sintético cuesta $999 e incluye la revisión completa.',
    'Según el catálogo sintético, el servicio es de $999.',
    'El precio del catálogo sintético es $999 sin cargos escondidos.',
  ],
  ask_service: [
    '¿Qué servicio busca, el chequeo o la consulta?',
    '¿Cuál servicio le interesa revisar primero?',
  ],
  ask_date: [
    '¿Qué día le acomoda mejor?',
    '¿Para qué día lo revisamos?',
  ],
  offer_slots: [
    'Revisé la disponibilidad y hay horarios libres ese día, ¿cuál le queda mejor?',
    'Ese día quedan lugares en la tarde, ¿qué hora prefiere?',
    'Hay espacio ese día en varios horarios, ¿cuál elige?',
  ],
  ask_name: ['¿Me comparte su nombre completo, por favor?', '¿A nombre de quién quedaría la cita?'],
  ask_phone: ['¿Me deja su teléfono de WhatsApp, por favor?', '¿Cuál es su número de contacto?'],
  ask_email: ['¿Me comparte su correo para enviarle la confirmación?', '¿Qué correo usamos para el aviso?'],
  ask_coverage: [
    '¿Viene por Red Médica o de forma particular?',
    '¿El pago sería particular o por institución?',
  ],
  ask_visit_type: ['¿Es su primera vez o ya ha venido antes?', '¿Sería primera visita o recurrente?'],
  ask_final_confirmation: [
    'Le resumo servicio, día y hora junto con el aviso de privacidad, ¿me confirma que así queda?',
    'Antes de registrarla, ¿me confirma el horario y el aviso de privacidad?',
    '¿Queda así como se lo resumí, con el aviso de privacidad aceptado?',
  ],
  execute_booking: [
    'Listo, su cita quedó registrada en el horario confirmado.',
    'Ya quedó agendada, le llegará la confirmación.',
  ],
  ask_cancel_target: [
    '¿Cuál cita quiere cancelar, me dice el día y la hora?',
    '¿Me ayuda a identificar la cita que quiere cancelar?',
  ],
  ask_cancel_confirmation: [
    '¿Me confirma que cancelo esa cita en específico?',
    'Antes de cancelarla, ¿es esa la cita correcta?',
  ],
  execute_cancel: ['Listo, esa cita quedó cancelada.', 'Ya quedó cancelada la cita confirmada.'],
  ask_reschedule_target: ['¿Cuál cita quiere mover de día?', '¿Me dice qué cita reagendamos?'],
  ask_reschedule_slot: [
    'Revisé horarios libres, ¿cuál nuevo horario le acomoda?',
    'Hay lugares en otros días, ¿qué horario prefiere?',
  ],
  ask_reschedule_confirmation: [
    '¿Me confirma el nuevo horario antes de moverla?',
    '¿Queda en ese nuevo horario como se lo resumí?',
  ],
  execute_reschedule: ['Listo, su cita quedó movida al nuevo horario.', 'Ya quedó reagendada en el horario confirmado.'],
  close_deferred: [
    'Claro, tómese su tiempo y me avisa cuando guste.',
    'Sin problema, aquí quedo al pendiente de su aviso.',
  ],
  close_rejected: [
    'Entendido, muchas gracias por su tiempo.',
    'Claro, sin compromiso, gracias por escribir.',
  ],
  clarify: ['¿Me ayuda a precisar qué necesita exactamente?', 'Para no confundirla, ¿me lo detalla un poco más?'],
  explain_differently: [
    'Se lo explico de otra manera, paso a paso y con un ejemplo sencillo.',
    'Claro, lo vemos con calma: primero elegimos día y luego sus datos.',
    'Sin problema, lo resumo más simple para que quede claro.',
  ],
  queue_human: [
    'Ya pasé su caso con una persona del equipo para que le atienda.',
    'Una persona del consultorio le dará seguimiento enseguida.',
  ],
  transfer_human: [
    'Le paso con una persona del equipo para que le resuelva directamente.',
    'Enseguida le atiende una persona, gracias por su paciencia.',
  ],
  emergency_911: [
    'Esto suena urgente: por favor llame al 911 de inmediato.',
    'Llame ahora mismo al 911, es lo más importante en este momento.',
  ],
  keep_appointment: [
    'Perfecto, su cita sigue igual, no se cancela nada.',
    'Queda como estaba, le esperamos a su hora.',
  ],
  acknowledge_arrival: [
    'Ya avisé al equipo que llegó, enseguida le reciben.',
    'Gracias por avisar, ya saben que está aquí.',
  ],
  close_politely: [
    'Con gusto, quedo al pendiente por si necesita algo más.',
    'A usted, gracias por escribirnos.',
  ],
  fallback_legacy: ['Permítame revisarlo y le confirmo enseguida.'],
};

const EMPATHY_PREFIX: Partial<Record<SemanticFrame['emotion']['label'], string>> = {
  frustrated: 'Disculpe la molestia, ',
  angry: 'Lamento mucho esto, ',
  anxious: 'Con calma, no se preocupe: ',
  confused: 'Sin problema, ',
  sad: 'Lamento que pase por esto, ',
  urgent: 'Enseguida, ',
};

export function renderReply(
  decision: CognitiveDecision,
  frame: SemanticFrame,
  variantOffset = 0,
  previousReply: string | null = null,
): string {
  const templates = TEMPLATES[decision.action] ?? TEMPLATES.fallback_legacy!;
  // La variante de la máquina + el turno rotan la redacción, como haría un
  // writer que no repite la misma frase genérica en cada respuesta.
  const raw = decision.replyPlan.explanationVariant + variantOffset;
  const variant = ((raw % templates.length) + templates.length) % templates.length;
  const needsEmpathy = ['frustrated', 'angry', 'anxious', 'confused', 'sad', 'urgent']
    .includes(frame.emotion.label)
    || decision.replyPlan.tone === 'apologetic'
    || decision.replyPlan.tone === 'reassuring';
  const compose = (text: string): string => {
    if (!needsEmpathy) return text;
    const prefix = EMPATHY_PREFIX[frame.emotion.label]
      ?? (decision.replyPlan.tone === 'apologetic' ? 'Disculpe, ' : 'Con calma, ');
    return prefix + text.charAt(0).toLowerCase() + text.slice(1);
  };
  let reply = compose(templates[variant]);
  // Antiduplicado exacto (espejo del ciclo de reparación del orquestador):
  // si la frase sería idéntica a la anterior, rota a la siguiente variante.
  if (previousReply !== null && reply === previousReply && templates.length > 1) {
    reply = compose(templates[(variant + 1) % templates.length]);
  }
  return reply;
}

const EMPATHY_MARKERS = [
  'disculpe', 'lamento', 'con calma', 'sin problema', 'no se preocupe',
  'gracias por su paciencia', 'tómese su tiempo', 'sin compromiso',
  'enseguida', 'con gusto', 'entendido', 'quedo al pendiente',
  'gracias por escribir',
];

export function replyShowsEmpathy(reply: string): boolean {
  const lower = reply.toLowerCase();
  return EMPATHY_MARKERS.some((m) => lower.includes(m));
}
