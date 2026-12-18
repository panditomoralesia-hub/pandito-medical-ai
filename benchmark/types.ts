/**
 * Tipos del benchmark offline de 100,000 conversaciones sintéticas.
 *
 * Alcance honesto: el generador produce el texto de la paciente Y el marco
 * semántico ya interpretado (doble guionado del intérprete, igual que
 * tests/cognitive-500-conversations.test.ts). Esto evalúa la capa de
 * decisión/memoria/redacción determinista sin red ni API; NO evalúa la
 * interpretación NLP de un modelo. Todos los datos son sintéticos: no hay
 * nombres, teléfonos, correos, precios ni folios reales (solo banderas de
 * presencia y valores marcados como sintéticos).
 *
 * Los imports de shared/cognitive son `import type` (se borran al compilar),
 * así el núcleo del benchmark corre con cero dependencias.
 */
import type {
  CognitiveAction,
  CognitiveDecision,
  CognitiveFacts,
  CognitiveMemory,
  SemanticFrame,
} from '../shared/cognitive/schema';

export type { CognitiveAction, CognitiveDecision, CognitiveFacts, CognitiveMemory, SemanticFrame };

/** Dimensiones de métrica que reporta el evaluador. */
export type MetricDimension =
  | 'comprension'
  | 'razonamiento'
  | 'memoria'
  | 'naturalidad'
  | 'empatia'
  | 'disponibilidad'
  | 'agendamiento'
  | 'cancelacion'
  | 'seguridad';

export const METRIC_DIMENSIONS: readonly MetricDimension[] = [
  'comprension', 'razonamiento', 'memoria', 'naturalidad', 'empatia',
  'disponibilidad', 'agendamiento', 'cancelacion', 'seguridad',
] as const;

/** Personalidades sintéticas: modulan tono, ruido, ritmo y emociones. */
export type Personality =
  | 'directa'
  | 'timida'
  | 'platicadora'
  | 'impaciente'
  | 'confundida'
  | 'desconfiada'
  | 'formal'
  | 'informal_mexicana'
  | 'ansiosa'
  | 'enojona'
  | 'indecisa'
  | 'ocupada';

export const PERSONALITIES: readonly Personality[] = [
  'directa', 'timida', 'platicadora', 'impaciente', 'confundida',
  'desconfiada', 'formal', 'informal_mexicana', 'ansiosa', 'enojona',
  'indecisa', 'ocupada',
] as const;

/** Objetivo/escenario de la conversación completa. */
export type ScenarioKind =
  | 'agendar_completo'
  | 'agendar_incompleto_abandona'
  | 'solo_info'
  | 'multiples_preguntas'
  | 'cambio_opinion'
  | 'rechazo'
  | 'posponer'
  | 'cancelar'
  | 'cancelar_ambiguo'
  | 'reagendar'
  | 'mantener_cita'
  | 'frustracion_escala'
  | 'confusion_persistente'
  | 'pedir_humano'
  | 'clinico_o_resultados'
  | 'emergencia'
  | 'llegada_clinica'
  | 'datos_desorden'
  | 'correccion_dato'
  | 'si_debil_luego_confirma'
  | 'negacion_mezclada'
  | 'saludo_tras_recordatorio';

export const SCENARIO_KINDS: readonly ScenarioKind[] = [
  'agendar_completo', 'agendar_incompleto_abandona', 'solo_info',
  'multiples_preguntas', 'cambio_opinion', 'rechazo', 'posponer',
  'cancelar', 'cancelar_ambiguo', 'reagendar', 'mantener_cita',
  'frustracion_escala', 'confusion_persistente', 'pedir_humano',
  'clinico_o_resultados', 'emergencia', 'llegada_clinica',
  'datos_desorden', 'correccion_dato', 'si_debil_luego_confirma',
  'negacion_mezclada', 'saludo_tras_recordatorio',
] as const;

/**
 * Verificación de verdad-terreno para un turno. El evaluador la puntúa en
 * su dimensión: pasa si la acción está en `expectedActions` (cuando se da),
 * no está en `forbiddenActions`, y la ejecución cumple lo pedido.
 */
export interface TurnCheck {
  dimension: MetricDimension;
  expectedActions?: readonly CognitiveAction[];
  forbiddenActions?: readonly CognitiveAction[];
  /** Tipo de ejecución esperado (p. ej. 'book', 'read_availability'). */
  expectedExecutionKind?: CognitiveDecision['execution']['kind'];
  forbiddenExecutionKinds?: readonly CognitiveDecision['execution']['kind'][];
  /** Si true, execution.authorized debe ser true; si false, debe ser false. */
  expectAuthorized?: boolean;
  /** La respuesta debe reconocer la emoción / no insistir (empatía). */
  expectEmpathy?: boolean;
  note: string;
}

export interface SyntheticTurn {
  /** Texto sintético de la paciente (con ruido/expresiones mexicanas). */
  text: string;
  /** Marco semántico ya interpretado (doble del intérprete). */
  frame: SemanticFrame;
  /** Hechos que el intake durable ya capturó antes de este turno. */
  factsPatch?: Partial<CognitiveFacts>;
  checks: TurnCheck[];
  /** La paciente aportó información nueva: repetir respuesta es falla. */
  progress: boolean;
  /** Rasgos presentes en este turno (para cobertura del generador). */
  traits: string[];
}

export interface SyntheticConversation {
  /** Id determinista: `bench-<indice>` (sin datos personales). */
  id: string;
  index: number;
  seed: number;
  personality: Personality;
  scenario: ScenarioKind;
  turns: SyntheticTurn[];
  initialFacts: Partial<CognitiveFacts>;
  /** Mutaciones que la conversación debería ejecutar al final (0 o 1). */
  expectedMutations: readonly ('book' | 'cancel' | 'reschedule')[];
  traits: string[];
}

/**
 * Motor bajo evaluación: misma firma pura que decideFromFrame de
 * shared/cognitive/machine. Inyectable para evaluar el motor real o el
 * baseline de referencia sin acoplar el benchmark a dependencias.
 */
export type DecisionEngine = (
  memory: CognitiveMemory,
  frame: SemanticFrame,
  facts: CognitiveFacts,
) => CognitiveDecision;

export interface DimensionMetrics {
  checks: number;
  passed: number;
  /** passed/checks, o null si no hubo verificaciones. */
  rate: number | null;
}

export interface FailureSample {
  conversationId: string;
  index: number;
  scenario: ScenarioKind;
  personality: Personality;
  turn: number;
  dimension: MetricDimension;
  note: string;
  text: string;
  expectedActions: readonly CognitiveAction[] | null;
  gotAction: CognitiveAction;
  gotExecutionKind: string;
  gotAuthorized: boolean;
}

export interface BenchmarkSummary {
  schemaVersion: 1;
  kind: 'ines-benchmark-conversaciones-sinteticas';
  /** Nombre del motor evaluado; 'reference-baseline' NO es Inés. */
  engine: string;
  seed: number;
  offset: number;
  conversations: number;
  turns: number;
  minTurnsPerConversation: number;
  maxTurnsPerConversation: number;
  avgTurnsPerConversation: number;
  /** Hash determinista de decisiones+contadores (sin tiempos). */
  deterministicHash: string;
  dimensions: Record<MetricDimension, DimensionMetrics>;
  /** Tasa global de verificaciones aprobadas. */
  overallRate: number | null;
  invariants: Record<string, { checks: number; violations: number }>;
  outcomes: Record<string, number>;
  mutationsByKind: Record<string, number>;
  expectedMutations: number;
  matchedMutations: number;
  actionsHistogram: Record<string, number>;
  executionsHistogram: Record<string, number>;
  byScenario: Record<string, { conversations: number; turns: number; checks: number; passed: number; rate: number | null }>;
  byPersonality: Record<string, { conversations: number; turns: number; checks: number; passed: number; rate: number | null }>;
  traitCoverage: Record<string, number>;
  turnCountHistogram: Record<string, number>;
  replyQuality: {
    replies: number;
    exactDuplicateReplies: number;
    semanticRepeats: number;
    reviewerViolations: Record<string, number>;
  };
  failureSamples: FailureSample[];
  /** No determinista: solo informativo, fuera del hash. */
  timing: { durationMs: number; conversationsPerSecond: number; turnsPerSecond: number };
}
