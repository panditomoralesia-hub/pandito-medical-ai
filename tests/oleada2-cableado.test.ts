/**
 * Oleada 2 — cableado de pendientes (sin red real, sin D1 real):
 * - Disponibilidad consume getGoogleBusyFreshness: doctora conectada
 *   con busy stale/nunca sincronizado => cero slots SOLO de ella;
 *   sin conexión, fresca o en demo no bloquea.
 * - Guardrail completo en guardrails.ts (webhook + runAssistant):
 *   el suplemento que antes solo vivía en deepseek.ts clasifica
 *   emergencia sin IA.
 * - Tope diario DeepSeek por tenant/día en runAssistant
 *   (DEEPSEEK_DAILY_CALL_CAP, default prudente 500, fallback honesto).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAvailability } from '../worker/booking/availability';
import {
  DEFAULT_DEEPSEEK_DAILY_CALL_CAP,
  resolveDeepSeekDailyCallCap,
  runAssistant,
} from '../worker/integrations/deepseek';
import {
  EMERGENCY_MESSAGE,
  detectAssistantGuardrail,
  detectGuardrail,
} from '../worker/integrations/guardrails';
import type { IntegrationEnv } from '../worker/integrations/types';

afterEach(() => vi.unstubAllGlobals());

/* ------------------------------------------------------------------ */
/* Disponibilidad + frescura Google                                    */
/* ------------------------------------------------------------------ */

// Lunes 2027-01-04 08:00 CDMX; ventana real 16:40-20:40, chequeo 40.
const NOW = new Date('2027-01-04T14:00:00.000Z');
const DATE = '2027-01-04';
const agoMin = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();

interface ConnRow {
  status: string;
  last_sync_at: string | null;
  has_tokens: number;
}

function availabilityDb(connections: Record<string, ConnRow | null>) {
  const db = {
    prepare(sql: string) {
      let binds: unknown[] = [];
      const stmt = {
        bind(...b: unknown[]) {
          binds = b;
          return stmt;
        },
        async first() {
          if (sql.includes('FROM google_calendar_connections')) {
            return connections[String(binds[1])] ?? null;
          }
          return null;
        },
        async all() {
          if (sql.includes('FROM doctors')) {
            return {
              results: [
                { id: 'doctor-1', slot_minutes: 40 },
                { id: 'doctor-2', slot_minutes: 40 },
              ],
            };
          }
          if (sql.includes('FROM business_hours')) {
            return {
              results: [
                {
                  clinic_id: 'clinic-1',
                  doctor_id: null,
                  day_of_week: 1,
                  open_time: '16:40',
                  close_time: '20:40',
                },
              ],
            };
          }
          return { results: [] };
        },
        async run() {
          return { meta: { changes: 1 } };
        },
      };
      return stmt;
    },
  };
  return db as unknown as D1Database;
}

function availability(
  connections: Record<string, ConnRow | null>,
  envExtra: Partial<IntegrationEnv> = {},
  doctorId?: string,
) {
  const db = availabilityDb(connections);
  const env: IntegrationEnv = {
    DB: db,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    ...envExtra,
  };
  return getAvailability(db, {
    tenantId: 'tenant-1',
    clinicId: 'clinic-1',
    doctorId,
    date: DATE,
    durationMinutes: 40,
    bufferMinutes: 0,
    config: { minLeadMinutes: 0 },
    timeZone: 'America/Mexico_City',
    now: NOW,
    env,
  });
}

describe('oleada2: disponibilidad consume frescura Google por doctora', () => {
  it('conectada stale => cero slots de ella; la no conectada sigue ofreciendo', async () => {
    const result = await availability({
      'doctor-1': { status: 'connected', last_sync_at: agoMin(31), has_tokens: 1 },
      'doctor-2': null,
    });
    expect(result).toHaveLength(2);
    expect(result[0].doctorId).toBe('doctor-1');
    expect(result[0].slots).toEqual([]);
    expect(result[1].doctorId).toBe('doctor-2');
    expect(result[1].slots).toHaveLength(6);
  });

  it('conectada fresca y desconectada ofrecen los 6 lugares', async () => {
    const result = await availability({
      'doctor-1': { status: 'connected', last_sync_at: agoMin(5), has_tokens: 1 },
      'doctor-2': { status: 'disconnected', last_sync_at: null, has_tokens: 0 },
    });
    expect(result[0].slots).toHaveLength(6);
    expect(result[1].slots).toHaveLength(6);
  });

  it('conectada que nunca sincronizó => cero slots (fail-closed)', async () => {
    const result = await availability(
      { 'doctor-1': { status: 'connected', last_sync_at: null, has_tokens: 1 } },
      {},
      'doctor-1',
    );
    expect(result[0].slots).toEqual([]);
  });

  it('en demo el espejo stale no bloquea la disponibilidad de ejemplo', async () => {
    const result = await availability(
      { 'doctor-1': { status: 'connected', last_sync_at: agoMin(600), has_tokens: 1 } },
      { APP_ENV: 'demo', DEMO_MODE: 'true' },
      'doctor-1',
    );
    expect(result[0].slots).toHaveLength(6);
  });

  it('error con tokens: busy reciente no rompe; al envejecer bloquea', async () => {
    const fresh = await availability(
      { 'doctor-1': { status: 'error', last_sync_at: agoMin(5), has_tokens: 1 } },
      {},
      'doctor-1',
    );
    expect(fresh[0].slots).toHaveLength(6);
    const stale = await availability(
      { 'doctor-1': { status: 'error', last_sync_at: agoMin(31), has_tokens: 1 } },
      {},
      'doctor-1',
    );
    expect(stale[0].slots).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Guardrail completo sin IA                                           */
/* ------------------------------------------------------------------ */

describe('oleada2: guardrail suplementario vive en guardrails.ts', () => {
  it('frases suplementarias son emergencia aunque la base no las viera', () => {
    const frases = [
      'estoy en parto',
      'tengo sangre en la orina',
      'se me salio el cordon',
      'cara torcida y no puedo mover el brazo',
      'enbarazada y estoy sangando',
      'I cant breathe',
    ];
    for (const frase of frases) {
      expect(detectAssistantGuardrail(frase), frase).toBe('emergency');
    }
    // Prueba de que es el suplemento: la base sola no ve «en parto».
    expect(detectGuardrail('estoy en parto')).toBeNull();
  });

  it('administrativo sigue pasando (no todo parto/sangre bloquea)', () => {
    expect(detectAssistantGuardrail('¿atienden partos? quiero una cita')).toBeNull();
    expect(
      detectAssistantGuardrail('¿el chequeo incluye análisis de sangre?'),
    ).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Tope diario DeepSeek por tenant                                     */
/* ------------------------------------------------------------------ */

function capEnv(cap: string | undefined): { env: IntegrationEnv; fetches: () => number } {
  const buckets = new Map<string, { count: number; window_start: string }>();
  const db = {
    prepare(sql: string) {
      let binds: unknown[] = [];
      const stmt = {
        bind(...b: unknown[]) {
          binds = b;
          return stmt;
        },
        async first() {
          if (sql.includes('INSERT INTO rate_limits')) {
            const [key, now, , , cutoff] = binds.map(String);
            const existing = buckets.get(key);
            if (!existing || existing.window_start <= cutoff) {
              buckets.set(key, { count: 1, window_start: now });
            } else {
              existing.count += 1;
            }
            const row = buckets.get(key)!;
            return { count: row.count, window_start: row.window_start };
          }
          return null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          return { meta: { changes: 1 } };
        },
      };
      return stmt;
    },
  };
  let fetchCount = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      fetchCount += 1;
      return Response.json({
        choices: [{ message: { role: 'assistant', content: 'Hola 😊' } }],
      });
    }),
  );
  return {
    env: {
      DB: db as unknown as D1Database,
      APP_ENV: 'production',
      DEMO_MODE: 'false',
      TIMEZONE: 'America/Mexico_City',
      APP_BASE_URL: 'https://clinica.example',
      DEEPSEEK_API_KEY: 'clave-falsa-de-prueba',
      DEEPSEEK_DAILY_CALL_CAP: cap,
    },
    fetches: () => fetchCount,
  };
}

const ctxFor = (tenantId: string) => ({
  tenantId,
  tenantSlug: 'demo',
  clinicName: 'Ginecología Integral Gto',
  aiSettings: { enabled: true },
});

describe('oleada2: tope diario DeepSeek por tenant/día', () => {
  it('resolución prudente: default 500, inválido 500, 0 explícito 0, techo 10000', () => {
    const base = capEnv(undefined).env;
    expect(DEFAULT_DEEPSEEK_DAILY_CALL_CAP).toBe(500);
    expect(resolveDeepSeekDailyCallCap(base)).toBe(500);
    for (const bad of ['', '  ', 'abc', '-3', '1.5', '10 llamadas']) {
      expect(
        resolveDeepSeekDailyCallCap({ ...base, DEEPSEEK_DAILY_CALL_CAP: bad }),
        bad,
      ).toBe(500);
    }
    expect(resolveDeepSeekDailyCallCap({ ...base, DEEPSEEK_DAILY_CALL_CAP: '0' })).toBe(0);
    expect(resolveDeepSeekDailyCallCap({ ...base, DEEPSEEK_DAILY_CALL_CAP: '25' })).toBe(25);
    expect(
      resolveDeepSeekDailyCallCap({ ...base, DEEPSEEK_DAILY_CALL_CAP: '999999' }),
    ).toBe(10_000);
  });

  it('al topar no llama más y responde fallback honesto; otro tenant no hereda el tope', async () => {
    const { env, fetches } = capEnv('2');
    const ctx = ctxFor('tenant-cap-a');
    expect((await runAssistant(env, ctx, 'Hola')).status).toBe('ok');
    expect((await runAssistant(env, ctx, 'Hola de nuevo')).status).toBe('ok');
    const capped = await runAssistant(env, ctx, '¿Cuánto cuesta el chequeo?');
    expect(capped.status).toBe('fallback');
    expect(capped.detail).toMatch(/tope diario/i);
    expect(capped.reply).toMatch(/chequeo/i);
    expect(fetches()).toBe(2);
    // Por tenant: otro consultorio conserva su propio presupuesto.
    expect((await runAssistant(env, ctxFor('tenant-cap-b'), 'Hola')).status).toBe('ok');
    expect(fetches()).toBe(3);
  });

  it('cap 0 = cero llamadas, pero la emergencia sigue saliendo (911)', async () => {
    const { env, fetches } = capEnv('0');
    const capped = await runAssistant(env, ctxFor('tenant-cap-cero'), 'Hola');
    expect(capped.status).toBe('fallback');
    expect(fetches()).toBe(0);
    const emergency = await runAssistant(
      env,
      ctxFor('tenant-cap-cero'),
      'estoy en parto',
    );
    expect(emergency.status).toBe('guardrail');
    expect(emergency.reply).toBe(EMERGENCY_MESSAGE);
    expect(emergency.reply).toContain('911');
    expect(fetches()).toBe(0);
  });
});
