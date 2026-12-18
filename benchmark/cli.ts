/**
 * CLI del benchmark: imprime el resumen JSON en stdout.
 *
 * Ejemplos (desde la raíz del proyecto):
 *   bun run benchmark/cli.ts --count 100000 --seed 20261218
 *   bun run benchmark/cli.ts --count 100000 --engine shared   # requiere deps
 *   bun run benchmark/cli.ts --count 5000 --offset 5000 --out /tmp/resumen.json
 *
 * Sin red ni API. El motor `reference` es el baseline ingenuo (NO es Inés);
 * `shared` evalúa decideFromFrame de shared/cognitive/machine.
 */
import { writeFileSync } from 'node:fs';
import { runBenchmark } from './evaluator';
import { referenceEngine } from './reference-engine';
import { loadSharedCognitiveEngine } from './engine-adapter';
import type { DecisionEngine } from './types';

function arg(name: string): string | undefined {
  const prefix = `--${name}=`;
  const inline = process.argv.find((a) => a.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

async function main(): Promise<void> {
  const count = Number(arg('count') ?? 100_000);
  const offset = Number(arg('offset') ?? 0);
  const seed = arg('seed') ?? '20261218';
  const engineName = arg('engine') ?? 'reference';
  const out = arg('out');
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error(`--count inválido: ${arg('count')}`);
  }
  let engine: DecisionEngine;
  let label: string;
  if (engineName === 'shared') {
    engine = await loadSharedCognitiveEngine();
    label = 'shared-cognitive-decideFromFrame';
  } else if (engineName === 'reference') {
    engine = referenceEngine;
    label = 'reference-baseline';
  } else {
    throw new Error(`--engine debe ser reference|shared, no ${engineName}`);
  }
  const summary = runBenchmark({
    seed: Number.isNaN(Number(seed)) ? seed : Number(seed),
    count,
    offset,
    engine,
    engineName: label,
    onProgress: (done, total) => {
      process.stderr.write(`\r${done}/${total} conversaciones`);
    },
  });
  process.stderr.write('\n');
  const json = JSON.stringify(summary, null, 2);
  if (out) writeFileSync(out, `${json}\n`);
  process.stdout.write(`${json}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
