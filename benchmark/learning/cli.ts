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
 *   bun run benchmark/learning/cli.ts --daily-eval --signals <f.json>
 *       --date YYYY-MM-DD --baseline <validadas> [--inbox-out]
 *     Evaluación diaria shadow (daily-eval.ts) sobre las señales
 *     anonimizadas que baja scripts/fetch-shadow-signals.mjs: escribe
 *     daily-log/EVAL-<date>.md y, con --inbox-out, los candidatos del
 *     detector en inbox/<date>.json (si ya existe, escribe
 *     inbox/<date>.detector.json pa no pisar candidatos humanos).
 *
 * La vía soportada en CI es la suite: npx vitest run tests/learning-cycle.test.ts
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { runLearningExam } from './exam.ts';
import { loadFailureRegistry } from './registry.ts';
import { buildShadowReport, renderShadowReportMarkdown } from './shadow-report.ts';
import { renderDailyEvalMarkdown, runDailyShadowEval } from './daily-eval.ts';
import type {
  CognitiveTurnSignal, LegacyConversationSignal,
} from './detector.ts';

const args = new Set(process.argv.slice(2));
const argValue = (flag: string): string | undefined => {
  const argv = process.argv.slice(2);
  const idx = argv.indexOf(flag);
  return idx >= 0 ? argv[idx + 1] : undefined;
};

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
} else if (args.has('--daily-eval')) {
  const signalsPath = argValue('--signals');
  const date = argValue('--date')
    ?? new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
  const baseline = Number(argValue('--baseline') ?? '0');
  if (!signalsPath || !existsSync(signalsPath)) {
    console.error('daily-eval: falta --signals <archivo.json> válido');
    process.exit(1);
  }
  const raw = JSON.parse(readFileSync(signalsPath, 'utf8')) as {
    snapshot_at?: string;
    cog_turns?: {
      conv: string; intent: string; action: string; outcome: string;
      created_at: string;
    }[];
    legacy_signals?: {
      conv: string; status: string; ai_paused: number; pause_reason: string | null;
      inbound_n: number; outbound_n: number;
      last_in: string | null; last_out: string | null;
      human_out: number; appts: number;
    }[];
  };
  const epoch = (iso: string | null | undefined): number | null =>
    (iso ? Date.parse(iso) : null);
  const cognitiveTurns: CognitiveTurnSignal[] = (raw.cog_turns ?? []).map((t) => ({
    conversationKey: t.conv,
    intent: t.intent,
    action: t.action,
    outcome: t.outcome,
    atEpochMs: epoch(t.created_at) ?? 0,
  }));
  const legacySignals: LegacyConversationSignal[] = (raw.legacy_signals ?? []).map((s) => ({
    conversationKey: s.conv,
    statusCode: s.status,
    aiPaused: s.ai_paused === 1,
    pauseReasonCode: s.pause_reason,
    inboundTurns: s.inbound_n,
    outboundTurns: s.outbound_n,
    lastInboundAtEpochMs: epoch(s.last_in),
    lastOutboundAtEpochMs: epoch(s.last_out),
    humanIntervened: s.human_out > 0,
    hasConfirmedBooking: s.appts > 0,
    // Aproximación por código: 'pending' = captación abierta en el
    // panel. Documentado en DAILY-EVAL.md; no es un dato clínico.
    bookingFlowOpen: s.status === 'pending',
  }));
  const result = runDailyShadowEval({
    cognitiveTurns,
    legacySignals,
    snapshotAtEpochMs: epoch(raw.snapshot_at) ?? Date.now(),
    validatedCleanBaseline: Number.isFinite(baseline) ? baseline : 0,
  });
  const markdown = renderDailyEvalMarkdown(result, date);
  writeFileSync(new URL(`./daily-log/EVAL-${date}.md`, import.meta.url), markdown);
  if (args.has('--inbox-out')) {
    const inboxUrl = new URL(`./inbox/${date}.json`, import.meta.url);
    const target = existsSync(inboxUrl)
      ? new URL(`./inbox/${date}.detector.json`, import.meta.url)
      : inboxUrl;
    writeFileSync(target, `${JSON.stringify(result.candidates, null, 2)}\n`);
    console.log(`daily-eval: candidatos del detector en ${target.pathname}`);
  }
  console.log(markdown);
} else {
  console.log('usa --exam, --export-registry, --shadow-demo o --daily-eval');
}
