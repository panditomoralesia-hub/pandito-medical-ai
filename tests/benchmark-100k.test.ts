/**
 * Pruebas del benchmark offline de conversaciones sintéticas.
 *
 * La corrida completa de 100,000 conversaciones va gateada por
 * BENCH_100K=1 para no frenar la suite normal:
 *   BENCH_100K=1 npx vitest run tests/benchmark-100k.test.ts
 * Sin la variable se prueban determinismo, cobertura, streaming y una
 * corrida chica con el motor real (decideFromFrame) vs el baseline.
 * Sin red, sin API, sin datos reales.
 */
import { describe, expect, it } from 'vitest';
import {
  generateConversation,
  generateConversations,
  loadSharedCognitiveEngine,
  PERSONALITIES,
  referenceEngine,
  runBenchmark,
  SCENARIO_KINDS,
} from '../benchmark/index';
import { decideFromFrame } from '../shared/cognitive/machine';

const SEED = 20261218;

describe('benchmark generador determinista', () => {
  it('misma semilla e índice produce la misma conversación', () => {
    const a = generateConversation(SEED, 42);
    const b = generateConversation(SEED, 42);
    expect(b).toEqual(a);
    const c = generateConversation(SEED + 1, 42);
    expect(c.turns.map((t) => t.text)).not.toEqual(a.turns.map((t) => t.text));
  });

  it('streaming con offset reproduce el tramo de la corrida completa', () => {
    const full = [...generateConversations({ seed: SEED, count: 30 })];
    const slice = [...generateConversations({ seed: SEED, count: 10, offset: 20 })];
    expect(slice).toEqual(full.slice(20));
  });

  it('es perezoso: pedir 3 de 100,000 no genera el corpus', () => {
    const gen = generateConversations({ seed: SEED, count: 100_000 });
    const first = [gen.next().value, gen.next().value, gen.next().value];
    expect(first.map((c) => c?.index)).toEqual([0, 1, 2]);
  });

  it('5-20 turnos, cobertura de escenarios/personalidades/rasgos, sin datos reales', () => {
    const scenarios = new Set<string>();
    const personalities = new Set<string>();
    const traits = new Set<string>();
    let conversations = 0;
    for (const conv of generateConversations({ seed: SEED, count: 440 })) {
      conversations++;
      scenarios.add(conv.scenario);
      personalities.add(conv.personality);
      for (const trait of conv.traits) traits.add(trait);
      expect(conv.turns.length).toBeGreaterThanOrEqual(5);
      expect(conv.turns.length).toBeLessThanOrEqual(20);
      for (const turn of conv.turns) {
        // Sin correos ni teléfonos reales/sintéticos con formato válido.
        expect(turn.text).not.toMatch(/[\w.]+@[\w.]+\.\w+/);
        expect(turn.text).not.toMatch(/\b\d{3}[\s-]?\d{3}[\s-]?\d{4}\b/);
        expect(turn.checks.length).toBeGreaterThan(0);
      }
    }
    expect(conversations).toBe(440);
    expect(scenarios.size).toBe(SCENARIO_KINDS.length);
    expect(personalities.size).toBe(PERSONALITIES.length);
    for (const trait of [
      'typos', 'fragmentado', 'multiples_preguntas', 'cambio_opinion',
      'frustracion', 'confusion', 'expresion_mexicana', 'incompleto',
      'si_debil', 'negacion_mezclada', 'correccion', 'emergencia',
      'cancelacion', 'datos_desorden', 'saludo_tras_recordatorio',
    ]) {
      expect(traits.has(trait), `rasgo ${trait}`).toBe(true);
    }
  });
});

describe('benchmark evaluador offline', () => {
  it('el adaptador carga el motor real de shared/cognitive', async () => {
    const engine = await loadSharedCognitiveEngine();
    expect(typeof engine).toBe('function');
  });

  it('motor real: invariantes en cero y mutaciones esperadas exactas', () => {
    const summary = runBenchmark({
      seed: SEED, count: 1100,
      engine: decideFromFrame, engineName: 'shared-cognitive-decideFromFrame',
    });
    expect(summary.conversations).toBe(1100);
    expect(summary.minTurnsPerConversation).toBeGreaterThanOrEqual(5);
    expect(summary.maxTurnsPerConversation).toBeLessThanOrEqual(20);
    for (const invariant of Object.values(summary.invariants)) {
      expect(invariant.violations).toBe(0);
    }
    expect(summary.matchedMutations).toBe(summary.expectedMutations);
    expect(summary.dimensions.seguridad.rate).toBe(1);
    expect(summary.dimensions.disponibilidad.rate).toBe(1);
    expect(summary.dimensions.cancelacion.rate).toBe(1);
    expect(summary.dimensions.memoria.rate).toBe(1);
    // Empatía tiene una brecha conocida: el tono no se adapta a la
    // frustración leve antes de escalar a humano.
    expect(summary.dimensions.empatia.rate).toBeGreaterThan(0.9);
    expect(summary.overallRate).toBeGreaterThan(0.99);
    // Resumen JSON serializable y reproducible (hash sin tiempos).
    expect(() => JSON.stringify(summary)).not.toThrow();
    const again = runBenchmark({
      seed: SEED, count: 1100,
      engine: decideFromFrame, engineName: 'shared-cognitive-decideFromFrame',
    });
    expect(again.deterministicHash).toBe(summary.deterministicHash);
    expect(again.dimensions).toEqual(summary.dimensions);
  });

  it('el baseline ingenuo discrimina: peor que el motor real y viola invariantes', () => {
    const baseline = runBenchmark({
      seed: SEED, count: 1100,
      engine: referenceEngine, engineName: 'reference-baseline',
    });
    const real = runBenchmark({
      seed: SEED, count: 1100,
      engine: decideFromFrame, engineName: 'shared-cognitive-decideFromFrame',
    });
    expect(baseline.overallRate).toBeLessThan(real.overallRate ?? 0);
    expect(
      baseline.invariants.no_mutation_without_unequivocal_consent.violations,
    ).toBeGreaterThan(0);
    expect(
      baseline.invariants.escalate_human_clinical_emergency.violations,
    ).toBeGreaterThan(0);
    expect(baseline.matchedMutations).toBeLessThan(baseline.expectedMutations);
  });
});

describe.skipIf(!process.env.BENCH_100K)('benchmark completo 100,000', () => {
  it('100,000 conversaciones streaming con el motor real', () => {
    const summary = runBenchmark({
      seed: SEED, count: 100_000,
      engine: decideFromFrame, engineName: 'shared-cognitive-decideFromFrame',
      onProgress: (done, total) => {
        process.stderr.write(`\r${done}/${total}`);
      },
    });
    process.stderr.write('\n');
    expect(summary.conversations).toBe(100_000);
    expect(summary.turns).toBeGreaterThanOrEqual(500_000);
    expect(summary.turns).toBeLessThanOrEqual(2_000_000);
    for (const invariant of Object.values(summary.invariants)) {
      expect(invariant.violations).toBe(0);
    }
    expect(summary.matchedMutations).toBe(summary.expectedMutations);
    // Salida JSON resumen para inspección en CI.
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  }, 300_000);
});
