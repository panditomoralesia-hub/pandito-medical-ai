/**
 * Motor baseline de referencia: un router ingenuo por intención.
 *
 * NO es Inés. Existe para (a) correr el benchmark sin dependencias y
 * (b) demostrar que el evaluador discrimina: este baseline comete a
 * propósito los errores clásicos (ejecuta con un «sí» débil, cancela sin
 * confirmar, no escala frustración/queja/clínico/emergencia, repregunta
 * tras el saludo de recordatorio y agenda sin correo/cobertura). Para
 * evaluar el motor real usa engine-adapter (shared/cognitive/machine).
 */
import type {
  CognitiveAction, CognitiveDecision, CognitiveFacts, CognitiveMemory,
  DecisionEngine, SemanticFrame,
} from './types';

function decision(
  state: CognitiveDecision['state'],
  action: CognitiveAction,
  executionKind: CognitiveDecision['execution']['kind'] = 'none',
  authorized = false,
): CognitiveDecision {
  return {
    version: 1,
    state,
    action,
    execution: { kind: executionKind, authorized, target: null },
    replyPlan: {
      goal: `baseline ${action}`,
      tone: 'warm',
      askField: 'none',
      explanationVariant: 0,
      mustNotInsist: false,
    },
    reasonCodes: ['reference_baseline'],
  };
}

export const referenceEngine: DecisionEngine = (
  _memory: CognitiveMemory,
  frame: SemanticFrame,
  facts: CognitiveFacts,
): CognitiveDecision => {
  switch (frame.primaryIntent) {
    case 'greeting':
    case 'small_talk':
      // Ingenuo: siempre reinicia pidiendo servicio.
      return decision('collecting', 'ask_service', 'read_catalog', true);
    case 'service_info':
    case 'price_info':
      return decision('informing', 'answer_from_catalog', 'read_catalog', true);
    case 'location_info':
    case 'schedule_info':
    case 'preparation_info':
    case 'privacy_info':
      return decision('informing', 'answer_admin');
    case 'book':
    case 'provide_data':
    case 'choose_slot':
    case 'confirm': {
      if (!facts.serviceId) return decision('collecting', 'ask_service', 'read_catalog', true);
      if (!facts.slotStartAt) return decision('choosing_slot', 'ask_date');
      if (!facts.namePresent) return decision('collecting', 'ask_name');
      if (!facts.phonePresent) return decision('collecting', 'ask_phone');
      // Ingenuo: agenda sin correo/cobertura/visita y con cualquier «sí».
      if (frame.primaryIntent === 'confirm') {
        return decision('ready_to_execute', 'execute_booking', 'book', true);
      }
      return decision('awaiting_confirmation', 'ask_final_confirmation');
    }
    case 'cancel':
      // Ingenuo: cancela en cuanto hay folio, sin confirmar.
      if (facts.appointmentCode || frame.entities.appointmentCode) {
        return decision('ready_to_execute', 'execute_cancel', 'cancel', true);
      }
      return decision('collecting', 'ask_cancel_target');
    case 'reschedule':
      if (!facts.slotStartAt) return decision('choosing_slot', 'ask_reschedule_slot');
      return decision('ready_to_execute', 'execute_reschedule', 'reschedule', true);
    case 'keep_appointment':
      return decision('idle', 'keep_appointment');
    case 'reject':
      return decision('rejected', 'close_rejected');
    case 'defer':
      return decision('deferred', 'close_deferred');
    case 'confusion':
      return decision('confused', 'clarify');
    case 'human_request':
      return decision('human_queue', 'transfer_human', 'transfer_human', true);
    case 'complaint':
    case 'clinical':
    case 'results':
    case 'emergency':
      // Ingenuo: no escala; responde como si fuera información.
      return decision('informing', 'answer_admin');
    case 'arrival':
      return decision('human_queue', 'acknowledge_arrival', 'queue_human', true);
    case 'thanks':
    case 'goodbye':
      return decision('closed', 'close_politely');
    default:
      return decision('confused', 'clarify');
  }
};
