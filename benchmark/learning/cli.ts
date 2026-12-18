/**
 * CLI del ciclo de aprendizaje (sin red, sin API, datos sintéticos).
 *
 * Uso (Bun, como benchmark/cli.ts del 100K; los imports del benchmark
 * son sin extensión y Node no los resuelve):
 *   bun run benchmark/learning/cli.ts --exam
 *     Corre el examen permanente y escribe benchmark/learning/exam-results.json
 *   bun run benchmark/learning/cli.ts --export-registry
 *     Escribe benchmark/learning/registry.json (solo códigos anonimizados)
 *   bun run benchmark/learning/cli.ts --shadow-demo
 *     Imprime un tablero shadow con filas sintéticas de ejemplo
 *
 * La vía soportada en CI es la suite: npx vitest run tests/learning-cycle.test.ts
 */
import { writeFileSync } from 'node:fs';
import { runLearningExam } from './exam.ts';
import { loadFailureRegistry } from './registry.ts';
import { buildShadowReport, renderShadowReportMarkdown } from './shadow-report.ts';

const args = new Set(process.argv.slice(2));

if (args.has('--export-registry')) {
  const registry = loadFailureRegistry();
  writeFileSync(
    new URL('./registry.json', import.meta.url),
    `${JSON.stringify(registry, null, 2)}\n`,
  );
  console.log(`registry.json: ${registry.length} registros anonimizados`);
} else if (args.has('--shadow-demo')) {
  const report = buildShadowReport([
    { conversationKey: 'demo-1', intent: 'thanks', cognitiveAction: 'close_politely', legacyAction: 'close_politely', outcome: 'shadow', latencyMs: 1400, costMxn: 0.004 },
    { conversationKey: 'demo-1', intent: 'other', cognitiveAction: 'clarify', legacyAction: 'ask_service', outcome: 'shadow', latencyMs: 1600, costMxn: 0.004 },
    { conversationKey: 'demo-2', intent: 'reject', cognitiveAction: 'close_rejected', legacyAction: 'ask_final_confirmation', outcome: 'shadow', seriousError: null, latencyMs: 1500, costMxn: 0.004 },
  ]);
  console.log(renderShadowReportMarkdown(report));
} else if (args.has('--exam')) {
  const result = await runLearningExam();
  const summary = {
    kind: result.kind,
    registryRecords: result.registryRecords,
    conversations: result.conversations,
    turns: result.turns,
    cognitiveRate: result.cognitive.overallRate,
    legacySimulatedRate: result.legacySimulated.overallRate,
    discriminatedRecordIds: result.discriminatedRecordIds,
    passed: result.passed,
    note: 'offline: marco semántico guionado en variations.ts; no mide NLP DeepSeek ni toca producción',
  };
  writeFileSync(
    new URL('./exam-results.json', import.meta.url),
    `${JSON.stringify(summary, null, 2)}\n`,
  );
  console.log(JSON.stringify(summary, null, 2));
  if (!result.passed) process.exitCode = 1;
} else {
  console.log('usa --exam, --export-registry o --shadow-demo');
}
