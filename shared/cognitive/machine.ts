/**
 * Decisión XState de Inés 2.0.
 *
 * La máquina recibe un marco semántico ya validado por Zod + hechos del
 * servidor. Sus guardas son la autoridad para mutar: sin consentimiento
 * inequívoco, datos completos, servicio de catálogo y disponibilidad
 * verificada, jamás produce execute_booking/cancel/reschedule.
 * El snapshot del actor se persiste en D1 (worker/cognitive/store.ts).
 */
import { assign, createActor, setup } from 'xstate';
import type {
  CognitiveAction, CognitiveDecision, CognitiveFacts, CognitiveIntent,
  CognitiveMemory, CognitiveStateName, SemanticFrame,
} from './schema';
import { CognitiveDecisionSchema } from './schema';

export interface CognitiveMachineContext {
  memory: CognitiveMemory;
  decision: CognitiveDecision | null;
}

export type CognitiveMachineEvent =
  | { type: 'FRAME'; frame: SemanticFrame; facts: CognitiveFacts }
  | { type: 'EXECUTION_OK'; action: CognitiveAction }
  | { type: 'EXECUTION_FAILED'; action: CognitiveAction }
  | { type: 'SYNC_MEMORY'; memory: CognitiveMemory }
  | { type: 'HUMAN_TAKEOVER' }
  | { type: 'RESET' };

function missingField(facts: CognitiveFacts): CognitiveAction | null {
  if (!facts.serviceId) return 'ask_service';
  if (!facts.slotStartAt) return 'ask_date';
  if (!facts.namePresent) return 'ask_name';
  if (!facts.phonePresent) return 'ask_phone';
  if (!facts.emailPresent) return 'ask_email';
  if (!facts.coverage) return 'ask_coverage';
  // El tipo de visita es opcional y solo se registra si lo aporta la persona.
  return null;
}

function askFieldFor(action: CognitiveAction): CognitiveDecision['replyPlan']['askField'] {
  switch (action) {
    case 'ask_service': return 'service';
    case 'ask_date': return 'date';
    case 'offer_slots': case 'ask_reschedule_slot': return 'slot';
    case 'ask_name': return 'name';
    case 'ask_phone': return 'phone';
    case 'ask_email': return 'email';
    case 'ask_coverage': return 'coverage';
    case 'ask_visit_type': return 'visit_type';
    case 'ask_final_confirmation':
    case 'ask_cancel_confirmation':
    case 'ask_reschedule_confirmation': return 'confirmation';
    case 'ask_cancel_target': return 'cancel_target';
    case 'ask_reschedule_target': return 'reschedule_target';
    case 'clarify': case 'explain_differently': return 'clarification';
    default: return 'none';
  }
}

function decision(
  memory: CognitiveMemory,
  state: CognitiveStateName,
  action: CognitiveAction,
  goal: string,
  reasonCodes: string[],
  opts: Partial<{
    executionKind: CognitiveDecision['execution']['kind'];
    authorized: boolean;
    target: string | null;
    tone: CognitiveDecision['replyPlan']['tone'];
    mustNotInsist: boolean;
  }> = {},
): CognitiveDecision {
  return CognitiveDecisionSchema.parse({
    version: 1,
    state,
    action,
    execution: {
      kind: opts.executionKind ?? 'none',
      authorized: opts.authorized ?? false,
      target: opts.target ?? null,
    },
    replyPlan: {
      goal,
      tone: opts.tone ?? 'warm',
      askField: askFieldFor(action),
      // Repetir la acción pendiente (p. ej. repreguntar la confirmación
      // tras un «sí» débil) avanza la variante: la redacción debe diferir,
      // nunca duplicar el texto anterior. Acotada a 0..9 (schema).
      explanationVariant: (
        ((memory.explanationVariant % 10) + 10) % 10
        + (memory.pendingAction === action ? 1 : 0)
      ) % 10,
      mustNotInsist: opts.mustNotInsist ?? false,
    },
    reasonCodes,
  });
}

type Tone = CognitiveDecision['replyPlan']['tone'];

/** Secundarios que jamás se ignoran: mandan igual que si fueran primarios. */
function secondaryHas(frame: SemanticFrame, ...intents: CognitiveIntent[]): boolean {
  return intents.some((i) => frame.secondaryIntents.includes(i));
}

function anyIntent(frame: SemanticFrame, ...intents: CognitiveIntent[]): boolean {
  return intents.includes(frame.primaryIntent) || secondaryHas(frame, ...intents);
}

/**
 * Secundario que contradice la instrucción primaria (p. ej. confirmar
 * reserva y a la vez cancelar / «déjela así»). Con contradicción el
 * consentimiento no muta: se aclara cuál de las dos cosas quiere.
 * «confirm» secundario no contradice: es el «sí» de la primaria.
 */
const CONTRADICTORY_SECONDARY: Partial<Record<CognitiveIntent, CognitiveIntent[]>> = {
  book: ['cancel', 'reschedule', 'keep_appointment'],
  provide_data: ['cancel', 'reschedule', 'keep_appointment'],
  choose_slot: ['cancel', 'reschedule', 'keep_appointment'],
  confirm: ['cancel', 'reschedule', 'keep_appointment'],
  cancel: ['book', 'choose_slot', 'reschedule', 'keep_appointment'],
  reschedule: ['book', 'cancel', 'keep_appointment'],
  keep_appointment: ['cancel', 'reschedule'],
};

function contradictorySecondary(frame: SemanticFrame): CognitiveIntent | null {
  const opposing = CONTRADICTORY_SECONDARY[frame.primaryIntent] ?? [];
  return frame.secondaryIntents.find((i) => opposing.includes(i)) ?? null;
}

/**
 * Tono empático que debe viajar en la decisión aunque la acción sea de
 * agenda (pedir dato, ofrecer horarios, incluso ejecutar lo autorizado):
 * frustración -> disculpa; ansiedad/confusión -> tranquilizar. La
 * confusión repetida también sube a disculpa. Señales leves no fuerzan.
 */
function empatheticTone(
  memory: CognitiveMemory,
  frame: SemanticFrame,
): { tone: Tone; reason: string; prefix: string } | null {
  const { label, intensity, repeatedFrustration } = frame.emotion;
  const frustrated = repeatedFrustration
    || label === 'angry'
    || (label === 'frustrated' && intensity >= (memory.frustrationCount >= 1 ? 0.15 : 0.3));
  if (frustrated) {
    return {
      tone: 'apologetic',
      reason: 'empathetic_tone_frustration',
      prefix: 'Disculparse breve y reconocer la molestia sin culparla; luego: ',
    };
  }
  if (memory.confusionCount >= 2
    && (label === 'confused' || frame.primaryIntent === 'confusion'
      || secondaryHas(frame, 'confusion'))) {
    return {
      tone: 'apologetic',
      reason: 'empathetic_tone_repeated_confusion',
      prefix: 'Disculparse porque no ha quedado claro y explicarlo más simple; luego: ',
    };
  }
  if (label === 'anxious' && intensity >= 0.35) {
    return {
      tone: 'reassuring',
      reason: 'empathetic_tone_anxiety',
      prefix: 'Reconocer su nerviosismo y tranquilizarla sin prometer resultados; luego: ',
    };
  }
  if (label === 'confused' || frame.primaryIntent === 'confusion'
    || secondaryHas(frame, 'confusion')) {
    return {
      tone: 'reassuring',
      reason: 'empathetic_tone_confusion',
      prefix: 'Reconocer que no quedó claro y decirlo simple, con un ejemplo; luego: ',
    };
  }
  if (label === 'sad' && intensity >= 0.5) {
    return {
      tone: 'reassuring',
      reason: 'empathetic_tone_sadness',
      prefix: 'Responder con empatía y sin prisa; luego: ',
    };
  }
  return null;
}

/**
 * Aplica el tono empático sobre la decisión ya guardada: nunca cambia
 * acción, estado ni autorización; solo tono, objetivo y motivo. La
 * emergencia conserva firm_safe (911 primero, sin rodeos) y un tono ya
 * apologetic no se reescribe.
 */
function withEmpatheticTone(
  base: CognitiveDecision,
  memory: CognitiveMemory,
  frame: SemanticFrame,
): CognitiveDecision {
  if (base.action === 'emergency_911' || base.replyPlan.tone === 'firm_safe') {
    return base;
  }
  const empathy = empatheticTone(memory, frame);
  if (!empathy) return base;
  const current = base.replyPlan.tone;
  const upgrades = current === 'warm' || current === 'brief'
    || (current === 'reassuring' && empathy.tone === 'apologetic');
  if (!upgrades) return base;
  return CognitiveDecisionSchema.parse({
    ...base,
    replyPlan: {
      ...base.replyPlan,
      tone: empathy.tone,
      goal: `${empathy.prefix}${base.replyPlan.goal}`.slice(0, 240),
    },
    reasonCodes: [...base.reasonCodes, empathy.reason].slice(0, 12),
  });
}

/**
 * Confusión según lo que estaba pendiente: reexplicar ESE paso (el dato,
 * el horario, la confirmación), conservando el estado del flujo, en vez
 * de un genérico que pierde el contexto. Con persona o tras un cierre,
 * no re-transferir ni insistir.
 */
function confusionContext(memory: CognitiveMemory): {
  state: CognitiveStateName; goal: string; mustNotInsist: boolean;
} {
  switch (memory.pendingAction) {
    case 'ask_service':
      return { state: 'collecting', mustNotInsist: false,
        goal: 'Explicar simple qué servicios hay y preguntar cuál busca, sin precios inventados' };
    case 'ask_date': case 'offer_slots': case 'ask_reschedule_slot':
      return { state: 'choosing_slot', mustNotInsist: false,
        goal: 'Explicar simple los horarios ofrecidos y cómo elegir uno, con un ejemplo' };
    case 'ask_name':
      return { state: 'collecting', mustNotInsist: false,
        goal: 'Explicar simple que se pide su nombre completo para la cita y volver a pedir solo eso' };
    case 'ask_phone':
      return { state: 'collecting', mustNotInsist: false,
        goal: 'Explicar simple que se pide su teléfono móvil/WhatsApp para avisarle de la cita y volver a pedir solo eso' };
    case 'ask_email':
      return { state: 'collecting', mustNotInsist: false,
        goal: 'Explicar simple que el correo propio y válido es obligatorio para confirmarle la cita y volver a pedir solo eso' };
    case 'ask_coverage':
      return { state: 'collecting', mustNotInsist: false,
        goal: 'Explicar simple la cobertura: si paga por su cuenta es particular y si viene de institución o seguro es RED MÉDICA' };
    case 'ask_visit_type':
      return { state: 'collecting', mustNotInsist: false,
        goal: 'Explicar simple si es su primera vez en el consultorio o ya es paciente recurrente' };
    case 'ask_final_confirmation':
      return { state: 'awaiting_confirmation', mustNotInsist: false,
        goal: 'Explicar simple que aún no está agendada: solo se registra si confirma servicio, fecha, hora y aviso de privacidad' };
    case 'ask_cancel_target':
      return { state: 'collecting', mustNotInsist: false,
        goal: 'Explicar simple qué cita quiere cancelar: pedir fecha/hora o folio, aún no se cancela nada' };
    case 'ask_cancel_confirmation':
      return { state: 'awaiting_confirmation', mustNotInsist: false,
        goal: 'Explicar simple qué cita se cancelaría y que aún no se ha cancelado: solo con su sí se cancela' };
    case 'ask_reschedule_target':
      return { state: 'collecting', mustNotInsist: false,
        goal: 'Explicar simple qué cita quiere mover: pedir fecha/hora o folio, aún no se mueve nada' };
    case 'ask_reschedule_confirmation':
      return { state: 'awaiting_confirmation', mustNotInsist: false,
        goal: 'Explicar simple el nuevo horario y que aún no se ha movido: solo con su sí se reagenda' };
    case 'transfer_human': case 'queue_human':
    case 'acknowledge_arrival': case 'emergency_911':
      return { state: 'human_queue', mustNotInsist: true,
        goal: 'Tranquilizar: ya está con el equipo y una persona le ayuda; no re-transferir ni pedir datos' };
    case 'close_rejected':
      return { state: 'rejected', mustNotInsist: true,
        goal: 'Explicar simple que no se apartó nada y cerrar sin insistir en agendar' };
    case 'close_deferred':
      return { state: 'deferred', mustNotInsist: true,
        goal: 'Explicar simple que queda en pausa y ella avisa cuando quiera; no apartar ni insistir' };
    case 'close_politely':
      return { state: 'closed', mustNotInsist: true,
        goal: 'Cerrar amable explicando simple, sin insistir en agendar' };
    case 'answer_from_catalog': case 'answer_admin':
      return { state: 'informing', mustNotInsist: false,
        goal: 'Explicar lo mismo de otra manera, más simple y con un ejemplo, sin empujar agenda' };
    default:
      return { state: 'confused', mustNotInsist: false,
        goal: 'Explicar lo mismo de otra manera, más simple y con un ejemplo' };
  }
}

/**
 * Núcleo de decisión puro. XState lo envuelve para persistir estado y
 * rechazar transiciones imposibles; las guardas viven aquí y en la
 * máquina, no en el prompt del modelo.
 */
function decideCore(
  memory: CognitiveMemory,
  frame: SemanticFrame,
  facts: CognitiveFacts,
): CognitiveDecision {
  const intent = frame.primaryIntent;
  const frustrated = frame.emotion.repeatedFrustration
    || memory.frustrationCount >= 2
    || (frame.emotion.label === 'frustrated' && frame.emotion.intensity >= 0.85)
    || frame.emotion.label === 'angry';

  // Emergencia manda venga como primaria o secundaria: un «quiero
  // agendar» con emergencia secundaria jamás sigue a la agenda.
  if (anyIntent(frame, 'emergency')) {
    return decision(memory, 'human_queue', 'emergency_911',
      'Indicar 911 de inmediato, sin diagnosticar',
      intent === 'emergency'
        ? ['emergency_first']
        : ['emergency_first', 'secondary_emergency'],
      { tone: 'firm_safe' });
  }
  // «Gracias»/despedida cuando ya está con una persona: cerrar amable
  // SIN re-transferir ni re-ejecutar la cola humana. El estado se queda
  // en human_queue (la persona sigue dueña); la frustración acumulada
  // no convierte un agradecimiento en otra transferencia. Pero un
  // secundario clínico/de persona en ese mismo turno no se ignora:
  // cae a las ramas de abajo en vez de cerrar.
  const alreadyWithHuman = memory.state === 'human_queue'
    || ['transfer_human', 'queue_human', 'acknowledge_arrival', 'emergency_911']
      .includes(memory.pendingAction ?? '');
  const safetySecondary = secondaryHas(
    frame, 'clinical', 'results', 'human_request', 'complaint',
  );
  if ((intent === 'thanks' || intent === 'goodbye')
    && alreadyWithHuman && !safetySecondary) {
    return decision(memory, 'human_queue', 'close_politely',
      'Agradecer y cerrar; el equipo ya lo tiene, no re-transferir',
      ['thanks_after_human_no_retransfer'], { mustNotInsist: true });
  }
  if (anyIntent(frame, 'clinical', 'results')) {
    const secondaryOnly = intent !== 'clinical' && intent !== 'results';
    return decision(memory, 'human_queue', 'queue_human',
      'Acusar y pasar a persona sin interpretar resultados ni síntomas',
      secondaryOnly
        ? ['clinical_to_human', 'secondary_clinical_or_results']
        : ['clinical_to_human'],
      { executionKind: 'queue_human', authorized: true });
  }
  if (anyIntent(frame, 'human_request', 'complaint') || frustrated) {
    const secondaryOnly = intent !== 'human_request' && intent !== 'complaint'
      && secondaryHas(frame, 'human_request', 'complaint');
    return decision(memory, 'human_queue', 'transfer_human',
      'Disculparse y pasar con una persona; no seguir vendiendo ni agendando',
      [
        frustrated ? 'repeated_frustration' : 'human_requested',
        ...(secondaryOnly ? ['secondary_human_request'] : []),
      ],
      { executionKind: 'transfer_human', authorized: true, tone: 'apologetic', mustNotInsist: true });
  }
  if (anyIntent(frame, 'arrival')) {
    return decision(memory, 'human_queue', 'acknowledge_arrival',
      'Avisar al equipo que ya llegó; no pedir datos',
      intent === 'arrival' ? ['clinic_arrival'] : ['clinic_arrival', 'secondary_arrival'],
      { executionKind: 'queue_human', authorized: true });
  }
  // Rechazo y posposición mandan sobre cualquier flujo abierto, también
  // como secundarios: un «sí, confírmela… mejor no» jamás se lee como
  // autorización.
  if (anyIntent(frame, 'reject') || frame.speechAct === 'refusal'
    || (frame.polarity === 'negative' && frame.consent.scope !== 'none')) {
    return decision(memory, 'rejected', 'close_rejected',
      'Aceptar el no, disculparse si hubo confusión y cerrar sin insistir',
      secondaryHas(frame, 'reject')
        ? ['rejection_respected', 'secondary_rejection']
        : ['rejection_respected'],
      { tone: 'apologetic', mustNotInsist: true });
  }
  if (anyIntent(frame, 'defer') || frame.speechAct === 'postponement') {
    return decision(memory, 'deferred', 'close_deferred',
      'Cerrar amable y dejar que ella avise; no apartar ni pedir datos',
      secondaryHas(frame, 'defer')
        ? ['deferral_respected', 'secondary_deferral']
        : ['deferral_respected'],
      { mustNotInsist: true });
  }
  // Confusión: reexplicar el paso pendiente, no un genérico. La
  // confusión secundaria solo detiene el flujo cuando hay un
  // consentimiento que mutaría (confirmar/cancelar/reagendar); con
  // agenda clara avanza reconociéndola en el tono (withEmpatheticTone).
  const mutationAdjacent = ['confirm', 'cancel', 'reschedule'].includes(intent);
  if (intent === 'confusion' || frame.emotion.label === 'confused'
    || frame.ambiguity.needsClarification
    || (mutationAdjacent && secondaryHas(frame, 'confusion'))) {
    const ctx = confusionContext(memory);
    return decision(memory, ctx.state, 'explain_differently', ctx.goal,
      [
        'confusion_reexplain',
        `confusion_context_${memory.pendingAction ?? 'none'}`,
        ...(secondaryHas(frame, 'confusion') && intent !== 'confusion'
          ? ['secondary_confusion_blocks_consent'] : []),
      ],
      { tone: 'reassuring', mustNotInsist: ctx.mustNotInsist });
  }
  // Ambigüedad alta / confianza baja: aclarar antes de cualquier
  // mutación, aunque el consentimiento venga «inequívoco».
  if (frame.confidence < 0.45 || frame.ambiguity.level === 'high') {
    return decision(memory, 'confused', 'clarify',
      'Preguntar una sola cosa para desambiguar, sin asumir ni ejecutar nada',
      frame.ambiguity.level === 'high'
        ? ['high_ambiguity_no_mutation']
        : ['low_confidence']);
  }
  // Secundario contradictorio con la primaria: aclarar cuál de las dos
  // cosas quiere; el consentimiento no muta con la contradicción viva.
  const contradictory = contradictorySecondary(frame);
  if (contradictory) {
    return decision(memory, 'confused', 'clarify',
      'Reconocer que mencionó dos cosas distintas y preguntar cuál quiere, sin ejecutar nada',
      ['contradictory_secondary_intent', `contradicts_${contradictory}`],
      { tone: 'reassuring' });
  }

  // Defensa en profundidad en el punto de mutación: aunque las ramas de
  // arriba ya aclaran, un consentimiento con ambigüedad alta, confianza
  // baja o confusión secundaria jamás cuenta como inequívoco.
  const consentUnambiguous = (frame.ambiguity.level as string) !== 'high'
    && !frame.ambiguity.needsClarification
    && frame.confidence >= 0.45
    && !secondaryHas(frame, 'confusion', 'reject', 'defer');

  if (intent === 'cancel') {
    const unequivocal = frame.consent.scope === 'cancel'
      && frame.consent.strength === 'unequivocal'
      && frame.polarity === 'affirmative'
      && consentUnambiguous;
    if (!facts.appointmentCode && !frame.entities.appointmentCode) {
      return decision(memory, 'collecting', 'ask_cancel_target',
        'Pedir fecha/hora o folio de la cita a cancelar', ['cancel_target_missing']);
    }
    if (!unequivocal) {
      return decision(memory, 'awaiting_confirmation', 'ask_cancel_confirmation',
        'Confirmar una vez la cita exacta antes de cancelar', ['cancel_needs_unequivocal']);
    }
    return decision(memory, 'ready_to_execute', 'execute_cancel',
      'Cancelar solo la cita confirmada', ['cancel_authorized'],
      { executionKind: 'cancel', authorized: true, target: facts.appointmentCode ?? frame.entities.appointmentCode });
  }

  if (intent === 'reschedule') {
    const unequivocal = frame.consent.scope === 'reschedule'
      && frame.consent.strength === 'unequivocal'
      && frame.polarity === 'affirmative'
      && consentUnambiguous;
    if (!facts.appointmentCode && !frame.entities.appointmentCode) {
      return decision(memory, 'collecting', 'ask_reschedule_target',
        'Pedir qué cita quiere mover', ['reschedule_target_missing']);
    }
    if (!facts.slotStartAt || !facts.availabilityVerifiedAt) {
      return decision(memory, 'choosing_slot', 'ask_reschedule_slot',
        'Consultar disponibilidad real y ofrecer solo horarios libres',
        ['reschedule_needs_verified_slot'], { executionKind: 'read_availability', authorized: true });
    }
    if (!unequivocal) {
      return decision(memory, 'awaiting_confirmation', 'ask_reschedule_confirmation',
        'Confirmar una vez el nuevo horario exacto', ['reschedule_needs_unequivocal']);
    }
    return decision(memory, 'ready_to_execute', 'execute_reschedule',
      'Mover solo la cita confirmada al horario verificado', ['reschedule_authorized'],
      { executionKind: 'reschedule', authorized: true, target: facts.slotStartAt });
  }

  if (intent === 'keep_appointment') {
    return decision(memory, 'idle', 'keep_appointment',
      'Confirmar que su cita sigue igual; no cancelar nada', ['keep_appointment']);
  }

  const bookingIntents = new Set([
    'book', 'provide_data', 'choose_slot', 'confirm',
  ]);
  if (bookingIntents.has(intent)) {
    const missing = missingField(facts);
    if (missing === 'ask_service') {
      return decision(memory, 'collecting', 'ask_service',
        'Consultar catálogo real y preguntar qué servicio busca',
        ['catalog_first'], { executionKind: 'read_catalog', authorized: true });
    }
    if (missing === 'ask_date') {
      return decision(memory, 'choosing_slot',
        frame.entities.dateText ? 'offer_slots' : 'ask_date',
        frame.entities.dateText
          ? 'Consultar disponibilidad real de esa fecha'
          : 'Preguntar qué día le acomoda',
        ['slot_missing'],
        frame.entities.dateText
          ? { executionKind: 'read_availability', authorized: true }
          : {});
    }
    if (missing) {
      return decision(memory, 'collecting', missing,
        'Pedir solo el dato faltante, sin repetir los ya dados',
        [`missing_${missing}`]);
    }
    if (!facts.availabilityVerifiedAt) {
      return decision(memory, 'choosing_slot', 'offer_slots',
        'Reverificar disponibilidad antes de confirmar', ['availability_unverified'],
        { executionKind: 'read_availability', authorized: true });
    }
    const privacyOk = facts.privacyConfirmedForSlot === facts.slotStartAt;
    const unequivocal = frame.consent.scope === 'book'
      && frame.consent.strength === 'unequivocal'
      && frame.polarity === 'affirmative'
      && consentUnambiguous;
    if (!privacyOk || !unequivocal) {
      return decision(memory, 'awaiting_confirmation', 'ask_final_confirmation',
        'Una sola confirmación: servicio, fecha, hora y aviso de privacidad',
        ['final_confirmation_required']);
    }
    return decision(memory, 'ready_to_execute', 'execute_booking',
      'Registrar la cita autorizada en el horario verificado', ['booking_authorized'],
      { executionKind: 'book', authorized: true, target: facts.slotStartAt });
  }

  if (['service_info', 'price_info'].includes(intent)) {
    return decision(memory, 'informing', 'answer_from_catalog',
      'Responder solo con servicios y precios del catálogo real',
      ['catalog_answer'], { executionKind: 'read_catalog', authorized: true });
  }
  if (['location_info', 'schedule_info', 'preparation_info', 'privacy_info'].includes(intent)) {
    return decision(memory, 'informing', 'answer_admin',
      'Responder la duda administrativa sin empujar agenda', ['admin_answer']);
  }
  if (intent === 'thanks' || intent === 'goodbye') {
    return decision(memory, 'closed', 'close_politely',
      'Cerrar amable sin insistir en agendar', ['polite_close'],
      { mustNotInsist: true });
  }
  if (intent === 'greeting' || intent === 'small_talk') {
    return decision(memory, memory.state === 'collecting' ? 'collecting' : 'idle',
      'answer_admin', 'Saludar con contexto, sin reiniciar ni repetir',
      ['greeting_with_context']);
  }
  return decision(memory, 'confused', 'clarify',
    'Aclarar con una pregunta breve', ['other_intent']);
}

/**
 * Decisión pública: núcleo guardado + tono empático. La frustración,
 * ansiedad o confusión de la paciente se reconoce en el tono aunque la
 * acción resultante sea de agenda; las guardas de mutación no cambian.
 */
export function decideFromFrame(
  memory: CognitiveMemory,
  frame: SemanticFrame,
  facts: CognitiveFacts,
): CognitiveDecision {
  return withEmpatheticTone(decideCore(memory, frame, facts), memory, frame);
}

const STATES: CognitiveStateName[] = [
  'idle', 'informing', 'collecting', 'choosing_slot',
  'awaiting_confirmation', 'ready_to_execute', 'deferred', 'rejected',
  'confused', 'human_queue', 'closed', 'blocked',
];

export const cognitiveMachine = setup({
  types: {} as {
    context: CognitiveMachineContext;
    events: CognitiveMachineEvent;
    input: CognitiveMachineContext;
  },
}).createMachine({
  id: 'ines-cognitive',
  context: ({ input }) => input,
  initial: 'idle',
  states: Object.fromEntries(STATES.map((s) => [s, {}])),
  on: {
    FRAME: STATES.map((state) => ({
      guard: ({ context, event }: { context: CognitiveMachineContext; event: CognitiveMachineEvent }) =>
        event.type === 'FRAME'
        && decideFromFrame(context.memory, event.frame, event.facts).state === state,
      target: `.${state}`,
      actions: assign({
        decision: ({ context, event }: { context: CognitiveMachineContext; event: CognitiveMachineEvent }) =>
          event.type === 'FRAME'
            ? decideFromFrame(context.memory, event.frame, event.facts)
            : context.decision,
      }),
    })),
    SYNC_MEMORY: { actions: assign({ memory: ({ event }) => event.type === 'SYNC_MEMORY' ? event.memory : undefined as never }) },
    HUMAN_TAKEOVER: { target: '.human_queue' },
    RESET: { target: '.idle' },
  },
});

export interface CognitiveTransition {
  decision: CognitiveDecision;
  snapshot: unknown;
  state: CognitiveStateName;
}

/** Corre un turno y devuelve snapshot serializable para D1. */
export function transitionCognitive(
  memory: CognitiveMemory,
  frame: SemanticFrame,
  facts: CognitiveFacts,
  persistedSnapshot?: unknown,
): CognitiveTransition {
  const actor = createActor(cognitiveMachine, {
    input: { memory, decision: null },
    ...(persistedSnapshot ? { snapshot: persistedSnapshot as never } : {}),
  }).start();
  try {
    // Snapshot restaurado trae memoria del turno anterior: sincronizar
    // la fresca de D1 antes de decidir (frustración/variante al día).
    actor.send({ type: 'SYNC_MEMORY', memory });
    actor.send({ type: 'FRAME', frame, facts });
    const snap = actor.getSnapshot();
    const decision = snap.context.decision
      ?? decideFromFrame(memory, frame, facts);
    return {
      decision,
      snapshot: actor.getPersistedSnapshot(),
      state: decision.state,
    };
  } finally {
    actor.stop();
  }
}
