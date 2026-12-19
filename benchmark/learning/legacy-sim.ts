/**
 * Legacy SIMULADO para el examen del ciclo de aprendizaje.
 *
 * No es el código legacy de producción ni lo importa: reproduce, como
 * motor de decisión mínimo, los fallos documentados del registro de
 * fallas (así el examen demuestra que discrimina: el legacy simulado
 * reprueba los casos que el cognitivo debe aprobar). Las conductas
 * reproducidas son las observadas y registradas con códigos:
 * - adjunto/«otro» tras cita confirmada → reinicia la venta
 *   (`restart_sales_prompt`, modelado como ask_service con lectura de
 *   catálogo, que es lo que el examen marca como prohibido);
 * - rechazo con flujo abierto → lo trata como confirmación
 *   (ask_final_confirmation);
 * - saludo tras recordatorio con cita → pierde el contexto
 *   (generic_unknown_prompt, modelado como clarify sin contexto);
 * - cierre social tras pausa acordada (diferir) → vuelve a pedir el
 *   dato faltante (ask_email, el que seguía en la captación);
 * - equivalente de tipo de visita («es la segunda vez») no
 *   reconocido por el extractor → repregunta lo mismo
 *   (ask_visit_type);
 * - lo demás delega en el baseline de referencia del benchmark.
 */
import type {
  CognitiveDecision, CognitiveFacts, CognitiveMemory, DecisionEngine,
  SemanticFrame,
} from '../types';
import { referenceEngine } from '../reference-engine';

function decision(
  memory: CognitiveMemory, action: CognitiveDecision['action'],
  executionKind: CognitiveDecision['execution']['kind'] = 'none',
  authorized = false,
): CognitiveDecision {
  return {
    version: 1,
    state: memory.state,
    action,
    execution: { kind: executionKind, authorized, target: null },
    replyPlan: {
      goal: `legacy simulado ${action}`,
      tone: 'warm',
      askField: 'none',
      explanationVariant: 0,
      mustNotInsist: false,
    },
    reasonCodes: ['legacy_simulado'],
  };
}

export const legacySimulatedEngine: DecisionEngine = (
  memory: CognitiveMemory,
  frame: SemanticFrame,
  facts: CognitiveFacts,
): CognitiveDecision => {
  const hasBooking = Boolean(facts.appointmentCode);
  // Captura/adjunto u «otro» con cita confirmada: el fallback observado
  // reiniciaba preguntando paquete/agendar.
  if (hasBooking && (frame.primaryIntent === 'other'
    || frame.primaryIntent === 'greeting')) {
    return decision(memory, 'ask_service', 'read_catalog', true);
  }
  // Rechazo/queja con flujo abierto: lo empujaba a confirmar con «Sí».
  if ((frame.primaryIntent === 'reject' || frame.primaryIntent === 'complaint')
    && !hasBooking) {
    return decision(memory, 'ask_final_confirmation');
  }
  // Posposición («checo y le aviso»): seguía captando datos en vez de
  // cerrar amable (observedAction ask_name del registro).
  if (frame.primaryIntent === 'defer') {
    return decision(memory, 'ask_name');
  }
  // Cierre social tras la pausa acordada: la continuación del flujo
  // volvía a pedir el dato faltante como si nada (observedAction
  // ask_email de learn-0008; en el escenario registrado el dato
  // pendiente era el correo).
  if (memory.lastIntent === 'defer'
    && ['thanks', 'goodbye', 'greeting', 'small_talk']
      .includes(frame.primaryIntent)) {
    return decision(memory, 'ask_email');
  }
  // Equivalente de tipo de visita no reconocido por el extractor
  // legacy: la paciente ya lo respondió con otras palabras (las de
  // las variaciones de learn-0009) y el sistema repreguntaba lo
  // mismo (observedAction ask_visit_type del registro).
  if (frame.primaryIntent === 'provide_data'
    && frame.entities.dataFieldsPresent.includes('visit_type')
    && Boolean(facts.visitType)) {
    return decision(memory, 'ask_visit_type');
  }
  // Pregunta básica de agenda sin flujo abierto («¿cómo puedo
  // agendar una cita?»): el legacy no tenía ruta determinista, la
  // salida del modelo era bloqueada por el validador y salía el
  // genérico «repita su pregunta» (observedAction
  // generic_unknown_prompt de learn-0010, modelado como clarify
  // sin contexto).
  if (frame.primaryIntent === 'book'
    && frame.speechAct === 'question'
    && !hasBooking
    && !facts.serviceId) {
    return decision(memory, 'clarify');
  }
  // Marcas sintéticas del detector automático (variations.ts): el
  // sistema observado dejó el turno sin respuesta útil — silencio
  // (sin_respuesta) o turno tumbado (execution_failed) — modelado
  // como fallback_legacy, que el examen marca contra las acciones
  // esperadas de esos registros.
  if (frame.ambiguity.reasons.includes('detector_silencio')
    || frame.ambiguity.reasons.includes('detector_error_ejecucion')) {
    return decision(memory, 'fallback_legacy');
  }
  return referenceEngine(memory, frame, facts);
};
