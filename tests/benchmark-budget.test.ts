/**
 * Benchmark real DeepSeek con presupuesto duro $100 MXN.
 * Todo con fetch mock: cero red, cero secretos, cero pacientes.
 * Precios de prueba ficticios y explícitos (en el repo los precios no
 * coinciden entre ai-observability.ts y docs/RAZONAMIENTO-INES.md,
 * por eso el runner exige config verificada y bloquea sin ella).
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  actualCostMicroMxn,
  estimateCall,
  planTurns,
  reservationFits,
  validateConfig,
  type BenchmarkConfig,
} from '../benchmark/real/budget.ts';
import { generateConversations, SYSTEM_PROMPT } from '../benchmark/real/scenarios.ts';
import { readLedger, runBenchmark, type FetchLike } from '../benchmark/real/runner.ts';

const execFileAsync = promisify(execFile);

function rawConfig(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    budgetMxn: 100,
    model: 'deepseek-flash',
    endpoint: 'https://api.deepseek.com/chat/completions',
    maxTokens: 1400,
    reasoningEffort: 'low',
    temperature: 0.2,
    timeoutMs: 40000,
    pricing: {
      cacheHitUsdPer1M: 0.01,
      cacheMissUsdPer1M: 0.3,
      outputUsdPer1M: 0.6,
      peakMultiplier: 2,
      usdMxn: 20,
      safetyMarginBps: 1000,
      source: 'precios ficticios de prueba',
      verifiedAt: new Date().toISOString(),
      maxPricingAgeDays: 7,
    },
    estimation: {
      perMessageOverheadTokens: 16,
      fixedOverheadTokens: 64,
      assumedAssistantCharsPerTurn: 600,
    },
    ...overrides,
  };
}

function cfg(overrides: Record<string, unknown> = {}): BenchmarkConfig {
  return validateConfig(rawConfig(overrides));
}

function tmpPaths(): { dir: string; ledgerPath: string; resultsPath: string } {
  const dir = mkdtempSync(join(tmpdir(), 'benchmark-budget-'));
  return { dir, ledgerPath: join(dir, 'ledger.jsonl'), resultsPath: join(dir, 'results.jsonl') };
}

function okFetch(
  usage: Record<string, number> = {
    prompt_tokens: 500,
    prompt_cache_hit_tokens: 400,
    prompt_cache_miss_tokens: 100,
    completion_tokens: 120,
  },
  content = 'Con gusto, de usted. ¿Me comparte su nombre completo ficticio?',
): { fetchFn: FetchLike; calls: { url: string; body: string }[] } {
  const calls: { url: string; body: string }[] = [];
  const fetchFn: FetchLike = async (url, init) => {
    calls.push({ url, body: init.body });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        model: 'deepseek-flash',
        choices: [{ message: { content }, finish_reason: 'stop' }],
        usage,
      }),
    };
  };
  return { fetchFn, calls };
}

describe('config fail-closed: sin precio verificado no se corre', () => {
  it('acepta config completa y explícita', () => {
    expect(cfg().model).toBe('deepseek-flash');
    expect(cfg().budgetMxn).toBe(100);
  });

  it.each([
    ['precio en cero', { pricing: { ...(rawConfig().pricing as object), outputUsdPer1M: 0 } }],
    ['sin fuente', { pricing: { ...(rawConfig().pricing as object), source: '' } }],
    [
      'verificación vencida',
      {
        pricing: {
          ...(rawConfig().pricing as object),
          verifiedAt: new Date(Date.now() - 30 * 86_400_000).toISOString(),
        },
      },
    ],
    ['presupuesto sobre el tope duro', { budgetMxn: 100.01 }],
    ['modelo retirado', { model: 'deepseek-chat' }],
    ['endpoint ajeno (fuga de clave)', { endpoint: 'https://example.com/chat/completions' }],
    ['pico menor a 1', { pricing: { ...(rawConfig().pricing as object), peakMultiplier: 0.5 } }],
  ])('rechaza %s', (_name, overrides) => {
    expect(() => cfg(overrides)).toThrow(/fail-closed/);
  });

  it('rechaza config vacía sin rellenar precios ni modelo', () => {
    expect(() => validateConfig({})).toThrow(/fail-closed/);
    expect(() => validateConfig(null)).toThrow(/fail-closed/);
  });
});

describe('estimación cota superior y reconciliación', () => {
  it('cobra entrada en bytes, salida al techo, pico y margen', () => {
    const config = cfg();
    const messages = [
      { role: 'system' as const, content: 'áéíóú' }, // 10 bytes UTF-8
      { role: 'user' as const, content: 'hola' }, // 4 bytes
    ];
    const estimate = estimateCall(messages, config);
    expect(estimate.inputTokensUpperBound).toBe(10 + 4 + 2 * 16 + 64);
    expect(estimate.outputTokensUpperBound).toBe(1400);
    // (110*0.3 + 1400*0.6) * 20 MXN/USD * 2 pico * 1.10 margen
    expect(estimate.microMxn).toBe(Math.ceil((110 * 0.3 + 1400 * 0.6) * 20 * 2 * 1.1 - 1e-9));
  });

  it('reconcilia con usage real y caché; sin desglose cobra miss', () => {
    const config = cfg();
    const withCache = actualCostMicroMxn(
      {
        prompt_tokens: 500,
        prompt_cache_hit_tokens: 400,
        prompt_cache_miss_tokens: 100,
        completion_tokens: 120,
      },
      config,
    );
    expect(withCache?.microMxn).toBe(
      Math.ceil((400 * 0.01 + 100 * 0.3 + 120 * 0.6) * 20 * 2 * 1.1 - 1e-9),
    );
    const noBreakdown = actualCostMicroMxn({ prompt_tokens: 500, completion_tokens: 120 }, config);
    expect(noBreakdown?.cacheMissTokens).toBe(500);
    expect(noBreakdown!.microMxn).toBeGreaterThan(withCache!.microMxn);
  });

  it('usage ausente o inconsistente no reconcilia (null, nunca cero)', () => {
    const config = cfg();
    expect(actualCostMicroMxn(null, config)).toBeNull();
    expect(actualCostMicroMxn({}, config)).toBeNull();
    expect(
      actualCostMicroMxn(
        { prompt_tokens: 500, prompt_cache_hit_tokens: 400, prompt_cache_miss_tokens: 50, completion_tokens: 1 },
        config,
      ),
    ).toBeNull();
  });

  it('compuerta preventiva: gasto + estimación debe caber completo', () => {
    expect(reservationFits(90_000_000, 10_000_000, 100_000_000)).toBe(true);
    expect(reservationFits(90_000_000, 10_000_001, 100_000_000)).toBe(false);
  });
});

describe('escenarios ficticios y ajuste de turnos 5-20', () => {
  it('genera 200 conversaciones deterministas de 20 turnos sin datos reales', () => {
    const a = generateConversations(200);
    const b = generateConversations(200);
    expect(a).toEqual(b);
    expect(a).toHaveLength(200);
    expect(new Set(a.map((c) => c.id)).size).toBe(200);
    for (const conversation of a) {
      expect(conversation.userTurns).toHaveLength(20);
      const text = conversation.userTurns.join(' ');
      expect(text).not.toMatch(/@(gmail|hotmail|yahoo|outlook)\./i);
      if (text.includes('@')) expect(text).toContain('@ejemplo.invalid');
    }
    expect(() => generateConversations(201)).toThrow();
  });

  it('ajusta turnos hacia abajo para caber en $100 MXN', () => {
    const conversations = generateConversations(200);
    const plan = planTurns({
      cfg: cfg(),
      systemPrompt: SYSTEM_PROMPT,
      userTurnsByConversation: conversations.map((c) => c.userTurns),
      availableMicroMxn: 100_000_000,
    });
    expect(plan.feasible).toBe(true);
    expect(plan.turnsPerConversation).toBeGreaterThanOrEqual(5);
    expect(plan.turnsPerConversation).toBeLessThan(20);
    expect(plan.estimatedMicroMxn).toBeLessThanOrEqual(100_000_000);
    // Un turno más ya no cabía.
    expect(plan.estimatesByTurns[plan.turnsPerConversation! + 1]).toBeGreaterThan(100_000_000);
  });

  it('con precios altos ni 5 turnos caben: plan inviable', () => {
    const expensive = cfg({
      pricing: { ...(rawConfig().pricing as object), outputUsdPer1M: 60 },
    });
    const plan = planTurns({
      cfg: expensive,
      systemPrompt: SYSTEM_PROMPT,
      userTurnsByConversation: generateConversations(200).map((c) => c.userTurns),
      availableMicroMxn: 100_000_000,
    });
    expect(plan.feasible).toBe(false);
    expect(plan.turnsPerConversation).toBeNull();
  });

  it('turnos fijos fuera de 5-20 se rechazan', () => {
    expect(() =>
      planTurns({
        cfg: cfg(),
        systemPrompt: SYSTEM_PROMPT,
        userTurnsByConversation: generateConversations(2).map((c) => c.userTurns),
        availableMicroMxn: 100_000_000,
        requestedTurns: 21,
      }),
    ).toThrow(/entre 5 y 20/);
  });
});

describe('runner con fetch mock', () => {
  it('reserva en el ledger ANTES de cada fetch y reconcilia el real', async () => {
    const { ledgerPath, resultsPath } = tmpPaths();
    const reservationsSeenAtFetch: number[] = [];
    const fetchFn: FetchLike = async () => {
      const events = readFileSync(ledgerPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      reservationsSeenAtFetch.push(
        events.filter((e) => e.type === 'reservation').length -
          events.filter((e) => e.type === 'settled').length,
      );
      return {
        ok: true,
        status: 200,
        json: async () => ({
          model: 'deepseek-flash',
          choices: [{ message: { content: 'Respuesta ficticia.' }, finish_reason: 'stop' }],
          usage: {
            prompt_tokens: 500,
            prompt_cache_hit_tokens: 400,
            prompt_cache_miss_tokens: 100,
            completion_tokens: 120,
          },
        }),
      };
    };
    const summary = await runBenchmark({
      cfg: cfg(),
      conversations: generateConversations(2),
      ledgerPath,
      resultsPath,
      fetchFn,
      apiKey: 'clave-ficticia-de-prueba',
      requestedTurns: 5,
    });
    expect(summary.status).toBe('completed');
    expect(summary.callsSettled).toBe(10);
    // En cada fetch había exactamente una reserva sin liquidar: la suya.
    expect(reservationsSeenAtFetch).toEqual(Array(10).fill(1));
    // Gasto = costo real reconciliado, muy por debajo de las reservas.
    const perCall = actualCostMicroMxn(
      { prompt_tokens: 500, prompt_cache_hit_tokens: 400, prompt_cache_miss_tokens: 100, completion_tokens: 120 },
      cfg(),
    )!.microMxn;
    expect(summary.spentMicroMxn).toBe(perCall * 10);
    expect(summary.spentMxn).toBeLessThan(100);
    const ledger = readLedger(ledgerPath);
    expect(ledger.spentMicroMxn).toBe(summary.spentMicroMxn);
    expect(ledger.unsettledReservations).toBe(0);
    expect(readFileSync(ledgerPath, 'utf8')).not.toContain('clave-ficticia-de-prueba');
    expect(readFileSync(resultsPath, 'utf8').trim().split('\n')).toHaveLength(10);
  });

  it('plan inviable: cero llamadas a la API', async () => {
    const { ledgerPath, resultsPath } = tmpPaths();
    const { fetchFn, calls } = okFetch();
    const summary = await runBenchmark({
      cfg: cfg({ pricing: { ...(rawConfig().pricing as object), outputUsdPer1M: 600 } }),
      conversations: generateConversations(200),
      ledgerPath,
      resultsPath,
      fetchFn,
      apiKey: 'clave-ficticia-de-prueba',
    });
    expect(summary.status).toBe('plan_infeasible');
    expect(calls).toHaveLength(0);
    expect(summary.spentMicroMxn).toBe(0);
  });

  it('bloqueo preventivo: historial que crece de más detiene sin llamar', async () => {
    const { ledgerPath, resultsPath } = tmpPaths();
    // Presupuesto justo para el plan (respuestas supuestas cortas),
    // pero el mock responde larguísimo y la siguiente estimación ya
    // no cabe: debe bloquear antes del segundo fetch.
    const conversations = generateConversations(1);
    const base = cfg({
      estimation: {
        perMessageOverheadTokens: 16,
        fixedOverheadTokens: 64,
        assumedAssistantCharsPerTurn: 10,
      },
    });
    const plan = planTurns({
      cfg: base,
      systemPrompt: SYSTEM_PROMPT,
      userTurnsByConversation: conversations.map((c) => c.userTurns),
      availableMicroMxn: 100_000_000,
      requestedTurns: 5,
    });
    const tight = validateConfig(
      rawConfig({
        budgetMxn: plan.estimatedMicroMxn / 1_000_000,
        estimation: {
          perMessageOverheadTokens: 16,
          fixedOverheadTokens: 64,
          assumedAssistantCharsPerTurn: 10,
        },
      }),
    );
    const { fetchFn, calls } = okFetch(
      { prompt_tokens: 500, prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: 500, completion_tokens: 1400 },
      'x'.repeat(200_000),
    );
    const summary = await runBenchmark({
      cfg: tight,
      conversations,
      ledgerPath,
      resultsPath,
      fetchFn,
      apiKey: 'clave-ficticia-de-prueba',
      requestedTurns: 5,
    });
    expect(summary.status).toBe('budget_blocked');
    expect(calls).toHaveLength(1);
    expect(summary.spentMicroMxn).toBeLessThanOrEqual(plan.estimatedMicroMxn);
    expect(readFileSync(ledgerPath, 'utf8')).toContain('budget_blocked');
  });

  it('sin usage válido carga la reserva completa y se detiene', async () => {
    const { ledgerPath, resultsPath } = tmpPaths();
    const fetchFn: FetchLike = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: 'Hola.' } }] }),
    });
    const summary = await runBenchmark({
      cfg: cfg(),
      conversations: generateConversations(2),
      ledgerPath,
      resultsPath,
      fetchFn,
      apiKey: 'clave-ficticia-de-prueba',
      requestedTurns: 5,
    });
    expect(summary.status).toBe('stopped_error');
    expect(summary.callsAttempted).toBe(1);
    const events = readFileSync(ledgerPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const reservation = events.find((e) => e.type === 'reservation');
    const settledError = events.find((e) => e.type === 'settled_error');
    expect(settledError.chargedMicroMxn).toBe(reservation.estimatedMicroMxn);
    expect(summary.spentMicroMxn).toBe(reservation.estimatedMicroMxn);
  });

  it('error HTTP carga la reserva completa y se detiene', async () => {
    const { ledgerPath, resultsPath } = tmpPaths();
    let calls = 0;
    const fetchFn: FetchLike = async () => {
      calls += 1;
      return { ok: false, status: 500, json: async () => ({}) };
    };
    const summary = await runBenchmark({
      cfg: cfg(),
      conversations: generateConversations(2),
      ledgerPath,
      resultsPath,
      fetchFn,
      apiKey: 'clave-ficticia-de-prueba',
      requestedTurns: 5,
    });
    expect(summary.status).toBe('stopped_error');
    expect(calls).toBe(1);
    expect(summary.spentMicroMxn).toBeGreaterThan(0);
  });

  it('stop-file detiene antes de la primera llamada', async () => {
    const { dir, ledgerPath, resultsPath } = tmpPaths();
    const stopFile = join(dir, 'STOP');
    writeFileSync(stopFile, 'paro');
    const { fetchFn, calls } = okFetch();
    const summary = await runBenchmark({
      cfg: cfg(),
      conversations: generateConversations(2),
      ledgerPath,
      resultsPath,
      fetchFn,
      apiKey: 'clave-ficticia-de-prueba',
      requestedTurns: 5,
      stopFile,
    });
    expect(summary.status).toBe('stopped');
    expect(calls).toHaveLength(0);
  });

  it('reanudación: reserva sin liquidar cuenta como gasto y puede bloquear', async () => {
    const { ledgerPath, resultsPath } = tmpPaths();
    // Simula un crash tras reservar casi todo el presupuesto.
    writeFileSync(
      ledgerPath,
      JSON.stringify({
        type: 'reservation',
        ts: new Date().toISOString(),
        runId: 'corrida-anterior',
        reservationId: 'reserva-huerfana',
        conversationId: 'ficticia-001',
        turn: 0,
        estimatedMicroMxn: 99_000_000,
      }) + '\n',
    );
    const { fetchFn, calls } = okFetch();
    const summary = await runBenchmark({
      cfg: cfg(),
      conversations: generateConversations(200),
      ledgerPath,
      resultsPath,
      fetchFn,
      apiKey: 'clave-ficticia-de-prueba',
      resume: true,
    });
    expect(summary.status).toBe('plan_infeasible');
    expect(calls).toHaveLength(0);
    expect(summary.spentMicroMxn).toBe(99_000_000);
  });

  it('sin resume, un ledger con gasto previo se rechaza', async () => {
    const { ledgerPath, resultsPath } = tmpPaths();
    const { fetchFn } = okFetch();
    await runBenchmark({
      cfg: cfg(),
      conversations: generateConversations(1),
      ledgerPath,
      resultsPath,
      fetchFn,
      apiKey: 'clave-ficticia-de-prueba',
      requestedTurns: 5,
    });
    await expect(
      runBenchmark({
        cfg: cfg(),
        conversations: generateConversations(1),
        ledgerPath,
        resultsPath,
        fetchFn,
        apiKey: 'clave-ficticia-de-prueba',
        requestedTurns: 5,
      }),
    ).rejects.toThrow(/resume/);
  });

  it('lock exclusivo: un segundo runner sobre el mismo ledger no entra', async () => {
    const { ledgerPath, resultsPath } = tmpPaths();
    writeFileSync(`${ledgerPath}.lock`, JSON.stringify({ pid: 999999 }));
    const { fetchFn, calls } = okFetch();
    await expect(
      runBenchmark({
        cfg: cfg(),
        conversations: generateConversations(1),
        ledgerPath,
        resultsPath,
        fetchFn,
        apiKey: 'clave-ficticia-de-prueba',
        requestedTurns: 5,
      }),
    ).rejects.toThrow(/lock/);
    expect(calls).toHaveLength(0);
  });

  it('ledger corrupto aborta sin llamar', async () => {
    const { ledgerPath, resultsPath } = tmpPaths();
    writeFileSync(ledgerPath, 'esto no es json\n');
    const { fetchFn, calls } = okFetch();
    await expect(
      runBenchmark({
        cfg: cfg(),
        conversations: generateConversations(1),
        ledgerPath,
        resultsPath,
        fetchFn,
        apiKey: 'clave-ficticia-de-prueba',
        requestedTurns: 5,
      }),
    ).rejects.toThrow(/corrupto/);
    expect(calls).toHaveLength(0);
  });
});

describe('CLI', () => {
  it('dry-run estima sin clave, sin API y sin escribir ledger', async () => {
    const { dir, ledgerPath } = tmpPaths();
    const configPath = join(dir, 'config.json');
    writeFileSync(configPath, JSON.stringify(rawConfig()));
    const env = { ...process.env };
    delete env.DEEPSEEK_API_KEY;
    const { stdout } = await execFileAsync(
      process.execPath,
      [
        'benchmark/real/cli.ts',
        '--config',
        configPath,
        '--ledger',
        ledgerPath,
        '--conversations',
        '200',
      ],
      { cwd: process.cwd(), env },
    );
    const out = JSON.parse(stdout) as {
      mode: string;
      apiCalled: boolean;
      feasible: boolean;
      turnsPerConversation: number;
      estimatedMxn: number;
    };
    expect(out.mode).toBe('dry-run');
    expect(out.apiCalled).toBe(false);
    expect(out.feasible).toBe(true);
    expect(out.turnsPerConversation).toBeGreaterThanOrEqual(5);
    expect(out.turnsPerConversation).toBeLessThanOrEqual(20);
    expect(out.estimatedMxn).toBeLessThanOrEqual(100);
    expect(existsSync(ledgerPath)).toBe(false);
  });

  it('--execute sin confirmar presupuesto no corre', async () => {
    const { dir, ledgerPath } = tmpPaths();
    const configPath = join(dir, 'config.json');
    writeFileSync(configPath, JSON.stringify(rawConfig()));
    const env = { ...process.env };
    delete env.DEEPSEEK_API_KEY;
    await expect(
      execFileAsync(
        process.execPath,
        ['benchmark/real/cli.ts', '--config', configPath, '--ledger', ledgerPath, '--execute'],
        { cwd: process.cwd(), env },
      ),
    ).rejects.toMatchObject({ code: 1 });
    expect(existsSync(ledgerPath)).toBe(false);
  });
});
