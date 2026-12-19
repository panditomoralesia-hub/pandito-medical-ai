/**
 * Evaluación diaria de shadow (Inés 2.1 vs activa) — el corredor que
 * la revisión diaria de las ~09:08 CST corre cada día.
 *
 * Junta las dos piezas que ya existían por separado:
 * - `shadow-report.ts`: el tablero acumulado (turnos, conversaciones,
 *   errores graves, inválidas, latencia, costo, compuerta 30–50).
 * - `detector.ts`: los hallazgos automáticos sobre la telemetría
 *   anonimizada, que salen como candidatos del ciclo de aprendizaje.
 *
 * REGLA DE HONESTIDAD DEL CONTEO: la telemetría (`cognitive_turns`)
 * guarda códigos, NO banderas de error grave por turno ni la acción
 * que legacy envió. Por eso este módulo distingue tres números y
 * jamás los mezcla:
 * - observadas: conversaciones distintas en la telemetría.
 * - limpias por telemetría: sin fallas de ejecución y sin hallazgos
 *   del detector. Es un filtro automático, NO una validación.
 * - validadas: las que la revisión humana ya contó con la metodología
 *   documentada (baseline que se pasa como entrada). SOLO este número
 *   mueve la compuerta de activación, y llegar a 30–50 solo autoriza
 *   PEDIR el sí de Pandito: este módulo nunca enciende nada.
 *
 * Flujo diario (ver DAILY-EVAL.md):
 *   1. `node scripts/fetch-shadow-signals.mjs` baja las señales
 *      anonimizadas (códigos y agregados, sin cuerpos de mensaje).
 *   2. `bun run benchmark/learning/cli.ts --daily-eval --signals <f>
 *      --date <hoy> --baseline <validadas>` corre esta evaluación,
 *      escribe `daily-log/EVAL-<hoy>.md` y, con `--inbox-out`, deja
 *      los candidatos en `inbox/<hoy>.json` pa la ingesta del ciclo.
 *   3. `ingest.ts` procesa el inbox como siempre.
 */
import {
  detectFailures,
  type CognitiveTurnSignal,
  type DetectorFinding,
  type LegacyConversationSignal,
} from './detector';
import type { DailyFailureCandidate } from './daily';
import {
  buildShadowReport,
  type ShadowReport,
  type ShadowTurnRow,
} from './shadow-report';

export interface DailyEvalInput {
  cognitiveTurns: readonly CognitiveTurnSignal[];
  legacySignals: readonly LegacyConversationSignal[];
  snapshotAtEpochMs: number;
  /** Conversaciones limpias ya validadas por revisión humana. */
  validatedCleanBaseline: number;
  silenceThresholdMs?: number;
}

export interface DailyEvalResult {
  kind: 'ines-daily-shadow-eval';
  snapshotAt: string;
  observedConversations: number;
  observedTurns: number;
  shadow: ShadowReport;
  findings: DetectorFinding[];
  candidates: DailyFailureCandidate[];
  telemetryCleanConversations: number;
  pendingReviewConversations: number;
  validatedClean: number;
}

export function runDailyShadowEval(input: DailyEvalInput): DailyEvalResult {
  const rows: ShadowTurnRow[] = input.cognitiveTurns.map((turn) => ({
    conversationKey: turn.conversationKey,
    intent: turn.intent,
    cognitiveAction: turn.action,
    legacyAction: null,
    outcome: turn.outcome,
    // La telemetría no guarda «intérprete inválido»; el outcome más
    // cercano que sí guarda es execution_failed (el turno se cayó al
    // camino seguro). Se mapea así y se documenta, no se inventa.
    interpreterInvalid: turn.outcome === 'execution_failed',
    // seriousError queda null a propósito: las banderas de error
    // grave NO viven en la telemetría; las pone la revisión humana.
    seriousError: null,
    latencyMs: null,
    costMxn: null,
  }));
  const shadow = buildShadowReport(rows);
  const findings = detectFailures(input.cognitiveTurns, input.legacySignals, {
    snapshotAtEpochMs: input.snapshotAtEpochMs,
    silenceThresholdMs: input.silenceThresholdMs,
  });
  const dirtyKeys = new Set(findings.map((f) => f.conversationKey));
  const failedKeys = new Set(
    input.cognitiveTurns
      .filter((t) => t.outcome === 'execution_failed')
      .map((t) => t.conversationKey),
  );
  const observed = new Set(input.cognitiveTurns.map((t) => t.conversationKey));
  let telemetryClean = 0;
  for (const key of observed) {
    if (!dirtyKeys.has(key) && !failedKeys.has(key)) telemetryClean++;
  }
  return {
    kind: 'ines-daily-shadow-eval',
    snapshotAt: new Date(input.snapshotAtEpochMs).toISOString(),
    observedConversations: observed.size,
    observedTurns: input.cognitiveTurns.length,
    shadow,
    findings,
    candidates: findings.map((f) => f.candidate),
    telemetryCleanConversations: telemetryClean,
    pendingReviewConversations: dirtyKeys.size,
    validatedClean: input.validatedCleanBaseline,
  };
}

/** Tablero diario en texto plano (solo códigos y conteos). */
export function renderDailyEvalMarkdown(
  result: DailyEvalResult, date: string,
): string {
  const byRule = new Map<string, number>();
  for (const f of result.findings) {
    byRule.set(f.rule, (byRule.get(f.rule) ?? 0) + 1);
  }
  const gate = result.validatedClean >= 30
    ? 'UMBRAL DE VALIDADAS ALCANZADO — pedir el sí de Pandito (nunca activar solo)'
    : `aún no (${result.validatedClean}/30 validadas)`;
  const lines = [
    `# Evaluación diaria shadow — ${date}`,
    '',
    `- Foto de telemetría: ${result.snapshotAt}`,
    `- Conversaciones observadas (acumulado shadow): ${result.observedConversations}`,
    `- Turnos observados: ${result.observedTurns}`,
    `- Limpias por telemetría (sin hallazgos ni fallas de ejecución): ${result.telemetryCleanConversations}`,
    `- Con hallazgos del detector (pendientes de revisión): ${result.pendingReviewConversations}`,
    `- Conversaciones limpias VALIDADAS por revisión humana: ${result.validatedClean}`,
    `- Compuerta de activación: ${gate}`,
    '',
    '## Hallazgos del detector',
    '',
    ...(result.findings.length === 0
      ? ['- Ninguno en esta corrida.']
      : [...byRule.entries()].map(([rule, n]) => `- ${rule}: ${n}`)),
    '',
    '## Límite honesto',
    '',
    'La telemetría guarda códigos (intent/action/outcome), no la acción',
    'que legacy envió por turno, ni latencia/costo, ni banderas de error',
    'grave. El conteo crudo del tablero shadow cuenta como «limpia» toda',
    'conversación sin esas banderas, así que SOBRECUENTA: el número que',
    'vale pa la compuerta es el de validadas por revisión humana, y los',
    'hallazgos del detector son candidatos pa esa revisión, no veredictos.',
    '',
    'Sin datos personales: este tablero solo guarda códigos y conteos.',
    '',
  ];
  return lines.join('\n');
}
