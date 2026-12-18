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
  CognitiveAction, CognitiveDecision, CognitiveFacts, CognitiveMemory,
  CognitiveStateName, SemanticFrame,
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
  if (!facts.visitType) return 'ask_visit_type';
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

/**
 * Núcleo de decisión puro. XState lo envuelve para persistir estado y
 * rechazar transiciones imposibles; las guardas viven aquí y en la
 * máquina, no en el prompt del modelo.
 */
export function decideFromFrame(
  memory: CognitiveMemory,
  frame: SemanticFrame,
  facts: CognitiveFacts,
): CognitiveDecision {
  const intent = frame.primaryIntent;
  const frustrated = frame.emotion.repeatedFrustration
    || memory.frustrationCount >= 2
    || (frame.emotion.label === 'frustrated' && frame.emotion.intensity >= 0.85)
    || frame.emotion.label === 'angry';

  if (intent === 'emergency') {
    return decision(memory, 'human_queue', 'emergency_911',
      'Indicar 911 de inmediato, sin diagnosticar', ['emergency_first'],
      { tone: 'firm_safe' });
  }
  // «Gracias»/despedida cuando ya está con una persona: cerrar amable
  // SIN re-transferir ni re-ejecutar la cola humana. El estado se queda
  // en human_queue (la persona sigue dueña); la frustración acumulada
  // no convierte un agradecimiento en otra transferencia.
  const alreadyWithHuman = memory.state === 'human_queue'
    || ['transfer_human', 'queue_human', 'acknowledge_arrival', 'emergency_911']
      .includes(memory.pendingAction ?? '');
  if ((intent === 'thanks' || intent === 'goodbye') && alreadyWithHuman) {
    return decision(memory, 'human_queue', 'close_politely',
      'Agradecer y cerrar; el equipo ya lo tiene, no re-transferir',
      ['thanks_after_human_no_retransfer'], { mustNotInsist: true });
  }
  if (intent === 'clinical' || intent === 'results') {
    return decision(memory, 'human_queue', 'queue_human',
      'Acusar y pasar a persona sin interpretar resultados ni síntomas',
      ['clinical_to_human'], { executionKind: 'queue_human', authorized: true });
  }
  if (intent === 'human_request' || intent === 'complaint' || frustrated) {
    return decision(memory, 'human_queue', 'transfer_human',
      'Disculparse y pasar con una persona; no seguir vendiendo ni agendando',
      [frustrated ? 'repeated_frustration' : 'human_requested'],
      { executionKind: 'transfer_human', authorized: true, tone: 'apologetic', mustNotInsist: true });
  }
  if (intent === 'arrival') {
    return decision(memory, 'human_queue', 'acknowledge_arrival',
      'Avisar al equipo que ya llegó; no pedir datos', ['clinic_arrival'],
      { executionKind: 'queue_human', authorized: true });
  }
  // Rechazo y posposición mandan sobre cualquier flujo abierto. Un "sí"
  // mezclado con negación jamás se lee como autorización.
  if (intent === 'reject' || frame.speechAct === 'refusal'
    || (frame.polarity === 'negative' && frame.consent.scope !== 'none')) {
    return decision(memory, 'rejected', 'close_rejected',
      'Aceptar el no, disculparse si hubo confusión y cerrar sin insistir',
      ['rejection_respected'], { tone: 'apologetic', mustNotInsist: true });
  }
  if (intent === 'defer' || frame.speechAct === 'postponement') {
    return decision(memory, 'deferred', 'close_deferred',
      'Cerrar amable y dejar que ella avise; no apartar ni pedir datos',
      ['deferral_respected'], { mustNotInsist: true });
  }
  if (intent === 'confusion' || frame.emotion.label === 'confused'
    || frame.ambiguity.needsClarification) {
    return decision(memory, 'confused', 'explain_differently',
      'Explicar lo mismo de otra manera, más simple y con un ejemplo',
      ['confusion_reexplain'], { tone: 'reassuring' });
  }
  if (frame.confidence < 0.45 || frame.ambiguity.level === 'high') {
    return decision(memory, 'confused', 'clarify',
      'Preguntar una sola cosa para desambiguar, sin asumir', ['low_confidence']);
  }

  if (intent === 'cancel') {
    const unequivocal = frame.consent.scope === 'cancel'
      && frame.consent.strength === 'unequivocal'
      && frame.polarity === 'affirmative';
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
      && frame.polarity === 'affirmative';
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
      && frame.polarity === 'affirmative';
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
