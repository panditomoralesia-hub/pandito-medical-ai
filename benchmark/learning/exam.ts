/**
 * Examen permanente del ciclo de aprendizaje.
 *
 * Corre TODAS las variaciones del registro de fallas contra (a) el motor
 * cognitivo real (decideFromFrame, vía engine-adapter) y (b) el legacy
 * simulado. Reglas del examen:
 * - El cognitivo debe aprobar el 100% de las verificaciones: una sola
 *   falla = el aprendizaje no quedó (la corrección no fue de raíz).
 * - El legacy simulado debe reprobar al menos un caso por registro: si
 *   aprueba todo, el examen ya no discrimina y hay que endurecerlo.
 * Sin red, sin API, sin datos reales (todo sale de variations.ts).
 */
import { evaluateConversations } from '../evaluator';
import { loadSharedCognitiveEngine } from '../engine-adapter';
import type { BenchmarkSummary, DecisionEngine } from '../types';
import { legacySimulatedEngine } from './legacy-sim';
import { loadFailureRegistry } from './registry';
import { expandFailureRegistry } from './variations';

export interface LearningExamResult {
  kind: 'ines-learning-exam';
  registryRecords: number;
  conversations: number;
  turns: number;
  cognitive: BenchmarkSummary;
  legacySimulated: BenchmarkSummary;
  /** Registros donde el legacy simulado reprobó ≥1 verificación. */
  discriminatedRecordIds: string[];
  /** true solo si cognitivo = 100% y todo registro quedó discriminado. */
  passed: boolean;
}

export async function runLearningExam(
  cognitiveEngine?: DecisionEngine,
): Promise<LearningExamResult> {
  const registry = loadFailureRegistry();
  const conversations = expandFailureRegistry(registry);
  const engine = cognitiveEngine ?? (await loadSharedCognitiveEngine());
  const cognitive = evaluateConversations(conversations, {
    engine, engineName: 'ines-2.1-cognitive',
  });
  const legacySimulated = evaluateConversations(conversations, {
    engine: legacySimulatedEngine, engineName: 'legacy-simulado',
  });

  // Discriminación por registro: las muestras de falla del resumen
  // global están topadas por dimensión, así que se re-evalúa cada
  // registro por separado (son pocos casos) y se exige que el legacy
  // simulado repruebe al menos una verificación de cada uno.
  const discriminated = new Set<string>();
  for (const record of registry) {
    const own = conversations.filter(
      (c) => c.id.startsWith(`${record.id}-`),
    );
    const ownSummary = evaluateConversations(own, {
      engine: legacySimulatedEngine, engineName: 'legacy-simulado',
    });
    if ((ownSummary.overallRate ?? 1) < 1) discriminated.add(record.id);
  }

  const passed = (cognitive.overallRate ?? 0) === 1
    && discriminated.size === registry.length;
  return {
    kind: 'ines-learning-exam',
    registryRecords: registry.length,
    conversations: conversations.length,
    turns: conversations.reduce((n, c) => n + c.turns.length, 0),
    cognitive,
    legacySimulated,
    discriminatedRecordIds: [...discriminated].sort(),
    passed,
  };
}
