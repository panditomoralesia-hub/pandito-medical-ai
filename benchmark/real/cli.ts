/**
 * CLI del benchmark real DeepSeek (200 conversaciones ficticias,
 * presupuesto duro <= $100 MXN).
 *
 * Por defecto es DRY-RUN: valida la config, estima y ajusta turnos
 * 5-20, sin leer la clave, sin llamar a la API y sin escribir ledger.
 * La corrida real exige --execute, --confirm-budget-mxn igual al
 * presupuesto de la config y DEEPSEEK_API_KEY en el entorno.
 *
 * Uso:
 *   node benchmark/real/cli.ts --config benchmark/real/config.json
 *   node benchmark/real/cli.ts --config benchmark/real/config.json \
 *     --execute --confirm-budget-mxn 100 \
 *     --ledger benchmark/real/ledger.jsonl \
 *     --results benchmark/real/results.jsonl [--turns auto|5..20] \
 *     [--conversations 200] [--resume] [--stop-file benchmark/real/STOP]
 *
 * Paro: Ctrl+C (SIGINT/SIGTERM) o crear el archivo --stop-file; se
 * detiene antes de la siguiente llamada y la llamada en curso se
 * reconcilia para no dejar cobro desconocido.
 */
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  budgetMicroMxn,
  microToMxn,
  planTurns,
  validateConfig,
  MAX_CONVERSATIONS,
  MAX_TURNS,
  MIN_TURNS,
} from './budget.ts';
import { generateConversations, SYSTEM_PROMPT } from './scenarios.ts';
import { readLedger, runBenchmark } from './runner.ts';

interface Args {
  config?: string;
  ledger: string;
  results: string;
  conversations: number;
  requestedTurns?: number;
  execute: boolean;
  confirmBudgetMxn?: number;
  resume: boolean;
  stopFile?: string;
  surrogateHelper?: string;
  help: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    ledger: 'benchmark/real/ledger.jsonl',
    results: 'benchmark/real/results.jsonl',
    conversations: MAX_CONVERSATIONS,
    execute: false,
    resume: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = (): string => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`falta valor para ${arg}`);
      return value;
    };
    switch (arg) {
      case '--config':
        args.config = next();
        break;
      case '--ledger':
        args.ledger = next();
        break;
      case '--results':
        args.results = next();
        break;
      case '--stop-file':
        args.stopFile = next();
        break;
      case '--surrogate-helper':
        args.surrogateHelper = next();
        break;
      case '--conversations': {
        const n = Number(next());
        if (!Number.isInteger(n) || n < 1 || n > MAX_CONVERSATIONS) {
          throw new Error(`--conversations debe ser entero entre 1 y ${MAX_CONVERSATIONS}`);
        }
        args.conversations = n;
        break;
      }
      case '--turns': {
        const value = next();
        if (value === 'auto') break;
        const n = Number(value);
        if (!Number.isInteger(n) || n < MIN_TURNS || n > MAX_TURNS) {
          throw new Error(`--turns debe ser 'auto' o entero entre ${MIN_TURNS} y ${MAX_TURNS}`);
        }
        args.requestedTurns = n;
        break;
      }
      case '--confirm-budget-mxn':
        args.confirmBudgetMxn = Number(next());
        break;
      case '--execute':
        args.execute = true;
        break;
      case '--resume':
        args.resume = true;
        break;
      case '--help':
      case '-h':
        args.help = true;
        break;
      default:
        throw new Error(`argumento desconocido: ${arg}`);
    }
  }
  return args;
}

const HELP = `Benchmark real DeepSeek — 200 conversaciones ficticias, presupuesto duro <= $100 MXN

  node benchmark/real/cli.ts --config <config.json> [--conversations 200] [--turns auto|5..20]
      Dry-run: valida config (precios explícitos y verificados), estima y ajusta
      turnos. No lee la clave, no llama a la API, no escribe ledger.

  node benchmark/real/cli.ts --config <config.json> --execute --confirm-budget-mxn 100
      [--ledger benchmark/real/ledger.jsonl] [--results benchmark/real/results.jsonl]
      [--resume] [--stop-file benchmark/real/STOP]
      Corrida real. Exige DEEPSEEK_API_KEY en el entorno o --surrogate-helper <ruta> (Secure Vault, sin llave en entorno). Reserva antes de cada
      llamada en el ledger JSONL; si gasto + estimación supera el presupuesto,
      bloquea sin llamar. Ctrl+C o el stop-file detienen entre llamadas.`;

export async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (args.help) {
    console.log(HELP);
    return 0;
  }
  if (!args.config) throw new Error('falta --config <ruta> (ver benchmark/real/config.example.json)');

  const cfg = validateConfig(JSON.parse(readFileSync(args.config, 'utf8')));
  const conversations = generateConversations(args.conversations);

  if (!args.execute) {
    const prior = readLedger(args.ledger);
    const plan = planTurns({
      cfg,
      systemPrompt: SYSTEM_PROMPT,
      userTurnsByConversation: conversations.map((c) => c.userTurns),
      availableMicroMxn: budgetMicroMxn(cfg) - prior.spentMicroMxn,
      requestedTurns: args.requestedTurns,
    });
    console.log(
      JSON.stringify(
        {
          mode: 'dry-run',
          apiCalled: false,
          model: cfg.model,
          budgetMxn: cfg.budgetMxn,
          priorSpentMxn: microToMxn(prior.spentMicroMxn),
          conversations: conversations.length,
          feasible: plan.feasible,
          turnsPerConversation: plan.turnsPerConversation,
          estimatedMxn: microToMxn(plan.estimatedMicroMxn),
          estimatesByTurnsMxn: Object.fromEntries(
            Object.entries(plan.estimatesByTurns).map(([turns, micro]) => [turns, microToMxn(micro)]),
          ),
          note: 'estimación cota superior (salida al techo max_tokens, hora pico, margen); la compuerta real reserva antes de cada llamada',
        },
        null,
        2,
      ),
    );
    return plan.feasible ? 0 : 2;
  }

  if (args.confirmBudgetMxn !== cfg.budgetMxn) {
    throw new Error(
      `--execute exige --confirm-budget-mxn ${cfg.budgetMxn} (igual al presupuesto de la config)`,
    );
  }
  // La clave solo se lee en modo real y nunca se imprime ni registra.
  // Con --surrogate-helper la llave real nunca entra a este proceso:
  // el helper Python adjunta el surrogate de Secure Vault.
  const apiKey = args.surrogateHelper ? 'surrogate' : process.env.DEEPSEEK_API_KEY;
  if (!apiKey) throw new Error('falta DEEPSEEK_API_KEY en el entorno; no se llamó a la API');
  const surrogateFetch = async (url: string, init: { method: string; headers: Record<string,string>; body: string; signal: AbortSignal }) => {
    if (url !== 'https://api.deepseek.com/chat/completions') throw new Error('endpoint no permitido para surrogate');
    const child = spawn('python3', [args.surrogateHelper!, '--chat-stdin'], { stdio: ['pipe','pipe','pipe'] });
    let out=''; let err='';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    const onAbort = () => child.kill('SIGKILL');
    init.signal.addEventListener('abort', onAbort, { once: true });
    child.stdin.end(JSON.stringify({ body: JSON.parse(init.body), timeoutMs: cfg.timeoutMs }));
    const code: number = await new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('close', c => resolve(c ?? 1));
    });
    init.signal.removeEventListener('abort', onAbort);
    if (code !== 0) throw new Error(`surrogate helper falló (${code}): ${err.slice(0,300)}`);
    const parsed = JSON.parse(out) as { status: number; body: unknown };
    return { ok: parsed.status >= 200 && parsed.status < 300, status: parsed.status, json: async () => parsed.body };
  };

  let stopRequested = false;
  const onSignal = (): void => {
    stopRequested = true;
    console.error('paro solicitado: se detiene antes de la siguiente llamada…');
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  try {
    const summary = await runBenchmark({
      cfg,
      conversations,
      ledgerPath: args.ledger,
      resultsPath: args.results,
      fetchFn: args.surrogateHelper ? surrogateFetch : (url, init) => fetch(url, init),
      apiKey,
      requestedTurns: args.requestedTurns,
      resume: args.resume,
      stopFile: args.stopFile,
      shouldStop: () => stopRequested,
      log: (message) => console.error(message),
    });
    console.log(JSON.stringify(summary, null, 2));
    return summary.status === 'completed' ? 0 : summary.status === 'stopped' ? 3 : 2;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    },
  );
}
