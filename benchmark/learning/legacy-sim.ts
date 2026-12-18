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
  return referenceEngine(memory, frame, facts);
};
