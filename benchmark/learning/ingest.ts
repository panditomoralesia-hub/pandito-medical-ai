/**
 * CLI de ingesta diaria del ciclo de aprendizaje (sin red, sin API).
 *
 * La revisión diaria (~09:08 CST) deja los candidatos del día en
 * `benchmark/learning/inbox/YYYY-MM-DD.json`: un arreglo JSON de
 * candidatos SOLO con códigos (ver daily.ts y types.ts). Esta CLI:
 *
 *   1. Lee el inbox del día (si no hay archivo, el día va sin fallas
 *      nuevas: bitácora en cero y examen igual, como verificación).
 *   2. Clasifica cada candidato con la guarda de anonimización:
 *      aceptado / duplicado / pendiente de variaciones / rechazado.
 *   3. Agrega los aceptados a registry.ts y regenera registry.json.
 *   4. Corre el examen permanente tras la ingesta (cli.ts --exam).
 *   5. Escribe la bitácora en benchmark/learning/daily-log/YYYY-MM-DD.md
 *      y mueve el inbox a inbox/processed/ para no reprocesarlo.
 *
 * Uso:
 *   bun run benchmark/learning/ingest.ts [--date YYYY-MM-DD] [--dry-run]
 *   npm run learning:daily -- --date 2026-12-19
 *
 * Sale con código 1 si alguna candidata fue rechazada por la guarda o
 * si el examen quedó en rojo: la revisión diaria debe enterarse.
 * Con --dry-run no toca archivos (solo imprime el plan y la bitácora).
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync, mkdirSync, readFileSync, renameSync, writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appendRecordsToRegistrySource,
  planDailyIngest,
  renderDailyLogMarkdown,
  type DailyFailureCandidate,
} from './daily.ts';
import { loadFailureRegistry } from './registry.ts';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const dateArg = args[args.indexOf('--date') + 1];
const date = /^\d{4}-\d{2}-\d{2}$/.test(dateArg ?? '')
  ? dateArg!
  : new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });

const inboxPath = `${here}/inbox/${date}.json`;
const registryPath = `${here}/registry.ts`;
const registryJsonPath = `${here}/registry.json`;
const logPath = `${here}/daily-log/${date}.md`;

let candidates: DailyFailureCandidate[] = [];
if (existsSync(inboxPath)) {
  const parsed: unknown = JSON.parse(readFileSync(inboxPath, 'utf8'));
  if (!Array.isArray(parsed)) {
    console.error(`inbox_invalido: ${inboxPath} no es un arreglo JSON`);
    process.exit(1);
  }
  candidates = parsed as DailyFailureCandidate[];
}

const registry = loadFailureRegistry();
const plan = planDailyIngest(candidates, registry, date);

if (!dryRun) {
  if (plan.accepted.length > 0) {
    const source = readFileSync(registryPath, 'utf8');
    writeFileSync(registryPath, appendRecordsToRegistrySource(source, plan.accepted));
    const updated = [...registry, ...plan.accepted];
    writeFileSync(registryJsonPath, `${JSON.stringify(updated, null, 2)}\n`);
  }
  mkdirSync(`${here}/daily-log`, { recursive: true });
  mkdirSync(`${here}/inbox/processed`, { recursive: true });
}

// El examen corre DESPUÉS de escribir el registro: proceso aparte,
// porque el módulo ya cargado en memoria trae el registro anterior.
const examRun = spawnSync(
  'bun', ['run', `${here}/cli.ts`, '--exam'],
  { encoding: 'utf8', cwd: `${here}/../..` },
);
let exam: { passed: boolean; cognitiveRate: number | null; registryRecords: number } | null = null;
if (examRun.status === 0 || existsSync(`${here}/exam-results.json`)) {
  try {
    const results = JSON.parse(readFileSync(`${here}/exam-results.json`, 'utf8')) as {
      passed: boolean; cognitiveRate: number; registryRecords: number;
    };
    exam = {
      passed: results.passed,
      cognitiveRate: results.cognitiveRate,
      registryRecords: results.registryRecords,
    };
  } catch {
    exam = null;
  }
}

const log = renderDailyLogMarkdown(date, plan, exam);
if (!dryRun) {
  writeFileSync(logPath, log);
  if (existsSync(inboxPath)) {
    renameSync(inboxPath, `${here}/inbox/processed/${date}.json`);
  }
}
console.log(log);

if (plan.rejected.length > 0) {
  console.error('ingesta: hubo candidatas rechazadas por la guarda; revisar la bitácora.');
  process.exitCode = 1;
}
if (!exam?.passed) {
  console.error('ingesta: el examen permanente NO quedó en verde.');
  process.exitCode = 1;
}
