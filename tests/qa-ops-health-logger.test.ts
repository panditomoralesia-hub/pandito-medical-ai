// QA ops (frente H, 2026-12-15): health/readiness, redacción de logs,
// rate limits de lectura pública y respaldo verificable sin tocar
// producción. Todo sintético: DB falsas, sin red, sin D1 real, sin
// deploy. El candado demo no se toca: /api/health sigue liveness sin
// ping y /api/ready es la readiness separada con SELECT 1 acotado.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Env } from '../worker/lib/types';
import {
  isSensitiveLogKey,
  logError,
  redactLogString,
  redactLogValue,
  redactUrlForLog,
} from '../worker/lib/logger';
import {
  __clearMemoryRateLimits,
  checkLocalRateLimit,
} from '../worker/lib/ratelimit';
import { publicRouter } from '../worker/routes/public';
import {
  exportEncryptedBackupToR2,
  getBackupConfigurationStatus,
  type BackupEnv,
} from '../worker/integrations/backup';

const cronMock = vi.hoisted(() => vi.fn());
vi.mock('../worker/integrations/cron', () => ({
  processNotificationJobs: cronMock,
}));

import worker from '../worker/index';

const execFileAsync = promisify(execFile);
const ctx = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

beforeEach(() => {
  cronMock.mockReset();
  cronMock.mockResolvedValue(undefined);
  __clearMemoryRateLimits();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/* ---------------- Logger: redacción URL / texto / objetos ---------------- */

describe('ops logger: redacción de URL code/state/token/q y PII', () => {
  it('callback OAuth: code/state fuera, parámetro operativo conservado', () => {
    const out = redactUrlForLog(
      'https://app.recepcionmedica.com/api/admin/google/callback?code=4/0secreto&state=estado-secreto&tenant=demo',
    );
    expect(out).toContain('code=[redactado]');
    expect(out).toContain('state=[redactado]');
    expect(out).toContain('tenant=demo');
    expect(out).not.toContain('secreto');
  });

  it('q/token/email, userinfo, fragmento y /manage/<token> fuera', () => {
    const out = redactUrlForLog(
      'https://usuario:clave@clinica.example/manage/token-personal-123?q=Nombre+Paciente&token=abc&email=a@b.example&date=2026-12-15#seccion-secreta',
    );
    expect(out).toContain('/manage/[redactado]');
    expect(out).toContain('q=[redactado]');
    expect(out).toContain('token=[redactado]');
    expect(out).toContain('email=[redactado]');
    expect(out).toContain('date=2026-12-15');
    for (const leak of ['usuario', 'clave', 'token-personal', 'Nombre', 'Paciente', 'a@b.example', 'seccion-secreta']) {
      expect(out, leak).not.toContain(leak);
    }
  });

  it('URL relativa y claves compuestas (verification_code, patientEmail)', () => {
    const out = redactUrlForLog(
      '/api/admin/patients?verification_code=123456&patientEmail=a@b.example&status=active',
    );
    expect(out).toBe(
      '/api/admin/patients?verification_code=[redactado]&patientEmail=[redactado]&status=active',
    );
    expect(isSensitiveLogKey('code')).toBe(true);
    expect(isSensitiveLogKey('state')).toBe(true);
    expect(isSensitiveLogKey('q')).toBe(true);
    expect(isSensitiveLogKey('tenant')).toBe(false);
    expect(isSensitiveLogKey('status')).toBe(false);
  });

  it('texto libre: URL, clave=valor, correo, teléfono y Bearer redactados', () => {
    const out = redactLogString(
      'falló https://x.example/cb?code=secreto1&state=secreto2 q=NombrePaciente correo a@b.example tel 477 123 4567 Authorization: Bearer secreto3',
    );
    for (const leak of ['secreto1', 'secreto2', 'NombrePaciente', 'a@b.example', '477', 'secreto3']) {
      expect(out, leak).not.toContain(leak);
    }
    expect(out).toContain('[redactado]');
  });

  it('objetos: claves sensibles/PII fuera, Error solo nombre, circular acotado', () => {
    const circular: Record<string, unknown> = { status: 'failed', count: 3 };
    circular.self = circular;
    const out = redactLogValue({
      status: 'failed',
      code: 'oauth-secreto',
      q: 'Nombre Paciente',
      patient: { name: 'Nombre Paciente', phone: '4771234567' },
      nested: { access_token: 'secreto', tenant: 'demo' },
      err: new Error('mensaje con a@b.example y token secreto'),
      big: 4771234567,
      circular,
    }) as Record<string, unknown>;
    const text = JSON.stringify(out);
    for (const leak of ['oauth-secreto', 'Nombre', '4771234567', 'a@b.example', 'mensaje con']) {
      expect(text, leak).not.toContain(leak);
    }
    expect(out.status).toBe('failed');
    expect(out.code).toBe('[redactado]');
    expect(out.q).toBe('[redactado]');
    expect((out.nested as Record<string, unknown>).tenant).toBe('demo');
    expect(text).toContain('[circular]');
  });

  it('logError emite una sola línea redactada y nunca lanza', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    logError('[ops] fallo ?code=secreto', {
      url: 'https://x.example/cb?state=secreto2',
      q: 'Nombre',
    });
    expect(spy).toHaveBeenCalledTimes(1);
    const line = String(spy.mock.calls[0][0]);
    expect(line).not.toContain('secreto');
    expect(line).not.toContain('Nombre');
    expect(line).toContain('[redactado]');
  });

  it('logError con throw no-Error: jamás ecoa el valor lanzado', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    logError('[ops] error no controlado:', 'secreto-crudo-lanzado');
    logError('[ops] error no controlado:', 4771234567);
    const lines = spy.mock.calls.map((call) => String(call[0])).join('\n');
    expect(lines).not.toContain('secreto-crudo-lanzado');
    expect(lines).not.toContain('4771234567');
    expect(lines).toContain('error_desconocido');
  });
});

/* ---------------- Readiness: ping D1 sin filtrar ---------------- */

function readyEnv(db: unknown): Env {
  return {
    DB: db,
    MEDIA: { get: async () => null, put: async () => ({}) },
    ASSETS: { fetch: async () => new Response('SPA') },
    APP_ENV: 'demo',
    DEMO_MODE: 'true',
    TIMEZONE: 'America/Mexico_City',
  } as unknown as Env;
}

const callReady = (env: Env, url = 'https://clinica.example/api/ready', init: RequestInit = {}) =>
  worker.fetch(new Request(url, init), env, ctx);

describe('ops readiness: GET /api/ready ping D1 acotado y sin detalle', () => {
  it('D1 contesta SELECT 1: 200 mínimo, no-store, sin env/demo/integraciones', async () => {
    const prepare = vi.fn((sql: string) => {
      expect(sql).toBe('SELECT 1 AS ok');
      return { first: async () => ({ ok: 1 }) };
    });
    const res = await callReady(readyEnv({ prepare }));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await res.json()).toEqual({
      ok: true,
      service: 'pandito-medical-ai',
      checks: { db: true },
    });
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it('health sigue liveness sin ping (prepare intacto)', async () => {
    const prepare = vi.fn(() => ({ first: async () => ({ ok: 1 }) }));
    const res = await worker.fetch(
      new Request('https://clinica.example/api/health'),
      readyEnv({ prepare }),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(prepare).not.toHaveBeenCalled();
  });

  it('D1 truena: 503 genérico, ni respuesta ni log ecoan el error', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const db = {
      prepare: () => ({
        first: async () => {
          throw new Error('secreto-d1 con a@b.example');
        },
      }),
    };
    const res = await callReady(readyEnv(db));
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({
      ok: false,
      service: 'pandito-medical-ai',
      checks: { db: false },
    });
    expect(text).not.toContain('secreto');
    for (const call of spy.mock.calls) {
      expect(String(call[0])).not.toContain('secreto');
      expect(String(call[0])).not.toContain('a@b.example');
    }
  });

  it('binding ausente, statement mal formado o fila corrupta: 503', async () => {
    for (const db of [
      undefined,
      {},
      { prepare: () => null },
      { prepare: () => ({ first: async () => ({ ok: 0 }) }) },
      { prepare: () => ({ first: async () => null }) },
    ]) {
      const res = await callReady(readyEnv(db));
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ ok: false, checks: { db: false } });
    }
  });

  it('ping colgado: timeout 1.5 s y 503, sin esperar al infinito', async () => {
    vi.useFakeTimers();
    const db = { prepare: () => ({ first: () => new Promise(() => undefined) }) };
    const pending = callReady(readyEnv(db));
    await vi.advanceTimersByTimeAsync(1_500);
    const res = await pending;
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, checks: { db: false } });
  });

  it('coalescido + caché 2 s por binding: un solo ping; binding nuevo repite', async () => {
    let calls = 0;
    const db = {
      prepare: () => {
        calls += 1;
        return { first: async () => ({ ok: 1 }) };
      },
    };
    const env = readyEnv(db);
    const [a, b] = await Promise.all([callReady(env), callReady(env)]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect((await callReady(env)).status).toBe(200);
    expect(calls).toBe(1);
    // Otro binding no hereda el resultado cacheado ajeno.
    expect((await callReady(readyEnv(db))).status).toBe(200);
    expect(calls).toBe(1); // mismo objeto DB: sigue siendo el mismo binding
    const otherDb = {
      prepare: () => {
        calls += 1;
        return { first: async () => ({ ok: 1 }) };
      },
    };
    expect((await callReady(readyEnv(otherDb))).status).toBe(200);
    expect(calls).toBe(2);
  });

  it('superficies: marca/app/consultorio pasan, citas. 404, POST 404', async () => {
    const db = { prepare: () => ({ first: async () => ({ ok: 1 }) }) };
    for (const host of [
      'recepcionmedica.com',
      'app.recepcionmedica.com',
      'ginecologia-integral.recepcionmedica.com',
    ]) {
      const res = await callReady(readyEnv(db), `https://${host}/api/ready`);
      expect(res.status, host).toBe(200);
    }
    const reserved = await callReady(
      readyEnv(db),
      'https://citas.recepcionmedica.com/api/ready',
    );
    expect(reserved.status).toBe(404);
    const wrongMethod = await callReady(readyEnv(db), 'https://clinica.example/api/ready', {
      method: 'POST',
    });
    expect(wrongMethod.status).toBe(404);
    expect(await wrongMethod.json()).toEqual({
      error: 'Ruta no encontrada',
      code: 'not_found',
    });
  });
});

/* ---------------- Rate limits públicos de lectura ---------------- */

describe('ops rate limits: lecturas públicas con tope', () => {
  it('checkLocalRateLimit: permite hasta el tope, deniega después e inválidos', async () => {
    for (let i = 0; i < 3; i++) {
      expect((await checkLocalRateLimit('public-test:1.2.3.4', 3, 60)).allowed).toBe(true);
    }
    const deniedResult = await checkLocalRateLimit('public-test:1.2.3.4', 3, 60);
    expect(deniedResult.allowed).toBe(false);
    expect(deniedResult.retryAfterSeconds).toBeGreaterThan(0);
    expect((await checkLocalRateLimit('public-test:5.6.7.8', 3, 60)).allowed).toBe(true);
    expect((await checkLocalRateLimit('', 3, 60)).allowed).toBe(false);
    expect((await checkLocalRateLimit('public-test:x', 0, 60)).allowed).toBe(false);
  });

  it('GET /availability: 120/min por IP (local), la 121 es 429 + Retry-After', async () => {
    const env = readyEnv({
      prepare: () => {
        throw new Error('db falsa: la lectura tras el freno no importa aquí');
      },
    });
    const headers = { 'cf-connecting-ip': '203.0.113.10' };
    const path =
      '/availability?tenant=demo&serviceId=s1&clinicId=c1&date=2026-12-16';
    let last: Response | undefined;
    for (let i = 0; i < 121; i++) {
      last = await publicRouter.request(path, { headers }, env);
      if (i < 120) expect(last.status, `intento ${i + 1}`).not.toBe(429);
    }
    expect(last!.status).toBe(429);
    expect(last!.headers.get('retry-after')).toBeTruthy();
    expect(await last!.json()).toMatchObject({ code: 'rate_limited' });
  });

  it('GET /manage/:token: 60/h por IP en D1, la 61 es 429 sin resolver token', async () => {
    let rateCount = 0;
    let tokenQueries = 0;
    const db = {
      prepare: (sql: string) => ({
        bind: () => ({
          first: async () => {
            if (sql.includes('rate_limits')) {
              rateCount += 1;
              return { count: rateCount, window_start: new Date().toISOString() };
            }
            tokenQueries += 1;
            return null;
          },
          all: async () => ({ results: [] }),
          run: async () => ({ meta: { changes: 1 } }),
        }),
      }),
    };
    const env = readyEnv(db);
    const headers = { 'cf-connecting-ip': '203.0.113.11' };
    let last: Response | undefined;
    let queriesAt60 = 0;
    for (let i = 0; i < 61; i++) {
      last = await publicRouter.request(
        '/manage/token-sintetico-1234567890',
        { headers },
        env,
      );
      if (i < 60) expect(last.status, `intento ${i + 1}`).not.toBe(429);
      if (i === 59) queriesAt60 = tokenQueries;
    }
    expect(last!.status).toBe(429);
    expect(last!.headers.get('retry-after')).toBeTruthy();
    expect(await last!.json()).toMatchObject({ code: 'rate_limited' });
    // La petición limitada ni siquiera sondea el token contra D1.
    expect(queriesAt60).toBeGreaterThan(0);
    expect(tokenQueries).toBe(queriesAt60);
  });

  it('GET /site también va tras el freno de lecturas (cableado)', () => {
    const src = readFileSync(join(process.cwd(), 'worker/routes/public.ts'), 'utf8');
    expect(src).toContain("rateLimitReads(c, 'site')");
    expect(src).toContain("rateLimitReads(c, 'availability')");
    expect(src).toContain("rateLimitReads(c, 'manage-read')");
  });
});

/* ---------------- Backup: local verificable + R2 inerte ---------------- */

describe('ops backup: export local cifrado verificable, R2 fail-closed', () => {
  it('scripts/backup-local.mjs self-test sintético pasa 7/7 sin red ni D1', async () => {
    const { stdout } = await execFileAsync(
      process.execPath,
      ['scripts/backup-local.mjs', 'self-test'],
      { cwd: process.cwd(), timeout: 30_000 },
    );
    expect(stdout).toContain('SELF-TEST OK: 7/7');
    expect(stdout).not.toContain('passphrase de respaldo:');
  }, 35_000);

  it('sin configuración explícita el respaldo R2 está desactivado y no toca D1/R2', async () => {
    const status = getBackupConfigurationStatus({} as BackupEnv, 'export');
    expect(status.enabled).toBe(false);
    expect(status.reasons).toContain('backup_disabled');

    const prepare = vi.fn(() => {
      throw new Error('no debe leerse D1');
    });
    const head = vi.fn(async () => null);
    const put = vi.fn(async () => ({}));
    const result = await exportEncryptedBackupToR2({
      DB: { prepare },
      BACKUPS: { head, put },
    } as unknown as BackupEnv);
    expect(result.status).toBe('disabled');
    expect(prepare).not.toHaveBeenCalled();
    expect(head).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });
});
