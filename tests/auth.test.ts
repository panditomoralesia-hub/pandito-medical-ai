/**
 * Tests de auth (agente 4). Sin datos reales: usuarios demo del contrato.
 * Incluye compatibilidad del formato seed: hash calculado con Node
 * crypto.pbkdf2Sync (como lo genera agente 2) verificado por WebCrypto.
 */
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { isDemoAccessBlocked, isDemoAccountEmail } from '../worker/auth/demo-guard';
import { rbacDenies, requireAuth, requireRole, requireSameOrigin, tenantScope } from '../worker/auth/middleware';
import {
  DUMMY_PASSWORD_HASH,
  hashPassword,
  needsRehash,
  parsePasswordHash,
  PBKDF2_ITERATIONS,
  PBKDF2_MAX_BLOCK_ITERATIONS,
  verifyPassword,
} from '../worker/auth/password';
import {
  generateSessionToken,
  getSessionUser,
  hashSessionToken,
  SESSION_IDLE_SECONDS,
  SESSION_TTL_SECONDS,
} from '../worker/auth/session';
import { base32Encode, generateTotp, totpUri, verifyTotp } from '../worker/auth/totp';
import { audit, clientIp, sha256hex } from '../worker/lib/db';
import { ApiError, jsonError } from '../worker/lib/errors';
import { __clearMemoryRateLimits, checkRateLimit } from '../worker/lib/ratelimit';
import { normalizeEmail, readJsonBody } from '../worker/lib/validate';
import type { AppEnv, Env } from '../worker/lib/types';
import { authRouter } from '../worker/routes/auth';

// PBKDF2 a 300000 iteraciones es coste intencional: varios tests hacen
// múltiples logins/verificaciones y el default de 5s se queda corto
// (sobre todo con CPU compartida entre frentes en paralelo).
vi.setConfig({ testTimeout: 30_000 });

/** Hash tal como lo genera el seed (agente 2): Node pbkdf2Sync sha256. */
function seedHash(password: string): string {
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, 100_000, 32, 'sha256');
  return `pbkdf2$100000$${salt.toString('base64')}$${hash.toString('base64')}`;
}

type Row = Record<string, unknown>;

/** D1 falso mínimo: solo las consultas que usa auth. */
class FakeD1 {
  users: Row[] = [];
  tenants: Row[] = [
    { id: 'tenant-demo', slug: 'demo', name: 'Consultorio Demo', status: 'active', is_demo: 1 },
    { id: 'tenant-real', slug: 'real', name: 'Consultorio Real', status: 'active', is_demo: 0 },
  ];
  sessions = new Map<string, Row>(); // token_hash -> fila
  auditLog: Row[] = [];
  rateLimits = new Map<string, Row>();
  lastRateLimitSql = '';
  lastLoginSql = '';
  lastRehashSql = '';
  lastCleanupSql = '';
  failCleanup = false;
  failSessionDelete = false;

  prepare(sql: string) {
    const db = this;
    const statement = {
      bind(...args: unknown[]) {
        return {
          async first<T>(): Promise<T | null> {
            if (sql.includes('FROM users WHERE lower(email)')) {
              db.lastLoginSql = sql;
              const found = db.users.find(
                (u) => String(u.email).toLowerCase() === String(args[0]).toLowerCase(),
              );
              if (!found) return null;
              // Proyección como D1 real: solo vuelven las columnas del
              // SELECT (con SELECT * volvería también mfa_secret).
              const cols = sql
                .slice(sql.indexOf('SELECT') + 'SELECT'.length, sql.indexOf('FROM'))
                .split(',')
                .map((col) => col.trim());
              if (cols.includes('*')) return found as T;
              return Object.fromEntries(cols.map((col) => [col, found[col]])) as T;
            }
            if (sql.includes('FROM tenants')) {
              // tenantScope (superadmin): existencia real del tenant.
              const found = db.tenants.find((t) => t.id === String(args[0]));
              return (found ? { id: found.id } : null) as T;
            }
            if (sql.includes('FROM users WHERE id = ?')) {
              // Cuenta propia (/me, change-password, sessions): por id.
              const found = db.users.find((u) => u.id === String(args[0]));
              return (found ? { ...found } : null) as T;
            }
            if (sql.includes('FROM sessions')) {
              const session = db.sessions.get(String(args[0]));
              if (!session) return null;
              const user = db.users.find((u) => u.id === session.user_id);
              if (!user) return null;
              return { ...user, __session_expires_at: session.expires_at, __session_revoked_at: session.revoked_at ?? null, __session_last_seen_at: session.last_seen_at ?? null, __session_created_at: session.created_at ?? null } as T;
            }
            if (sql.includes('INSERT INTO rate_limits')) {
              // Emula la sentencia atómica INSERT ... ON CONFLICT DO UPDATE
              // ... RETURNING: mutación síncrona, como una sola sentencia D1.
              db.lastRateLimitSql = sql;
              const [key, now, , , cutoff] = args.map(String);
              const existing = db.rateLimits.get(key);
              if (!existing || String(existing.window_start) <= cutoff) {
                db.rateLimits.set(key, { key, count: 1, window_start: now });
              } else {
                existing.count = Number(existing.count) + 1;
              }
              const row = db.rateLimits.get(key)!;
              return { count: row.count, window_start: row.window_start } as T;
            }
            throw new Error(`FakeD1.first sin soporte: ${sql}`);
          },
          async all<T>(): Promise<{ results: T[] }> {
            if (sql.includes('FROM sessions') && sql.includes('user_id = ?')) {
              const rows = [...db.sessions.values()]
                .filter((r) => r.user_id === String(args[0]) && !r.revoked_at
                  && Date.parse(String(r.expires_at)) > Date.now())
                .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
              return { results: rows as T[] };
            }
            if (sql.includes('FROM tenants')) {
              return { results: [...db.tenants].sort((a, b) => String(a.name).localeCompare(String(b.name))) as T[] };
            }
            throw new Error(`FakeD1.all sin soporte: ${sql}`);
          },
          async run(): Promise<{ success: true; meta: { changes: number } }> {
            if (sql.includes('INSERT INTO sessions')) {
              const [id, user_id, token_hash, expires_at, created_at, last_seen_at] = args;
              db.sessions.set(String(token_hash), { id, user_id, token_hash, expires_at, created_at, last_seen_at: last_seen_at ?? null });
            } else if (sql.includes('DELETE FROM sessions') && sql.includes('LIMIT')) {
              // Limpieza oportunista acotada: emula datetime(expires_at)
              // <= datetime(?) OR revoked_at, con tope LIMIT ?. Un
              // expires_at corrupto (Date.parse NaN) no se borra.
              db.lastCleanupSql = sql;
              if (db.failCleanup) throw new Error('D1 caído en limpieza');
              const cutoffMs = Date.parse(String(args[0]));
              const limit = Number(args[1]);
              const dead = [...db.sessions.entries()]
                .filter(([, s]) => {
                  if (s.revoked_at) return true;
                  const expMs = Date.parse(String(s.expires_at));
                  return Number.isFinite(expMs) && expMs <= cutoffMs;
                })
                .sort((a, b) => String(a[1].expires_at).localeCompare(String(b[1].expires_at)))
                .slice(0, limit);
              for (const [tokenHash] of dead) db.sessions.delete(tokenHash);
            } else if (sql.includes('DELETE FROM sessions WHERE user_id = ?')) {
              // Revocar las demás: todas las del usuario menos keepHash.
              let changes = 0;
              for (const [key, r] of [...db.sessions.entries()]) {
                if (r.user_id === String(args[0]) && key !== String(args[1])) {
                  db.sessions.delete(key); changes += 1;
                }
              }
              return { success: true, meta: { changes } };
            } else if (sql.includes('DELETE FROM sessions WHERE id = ?')) {
              let changes = 0;
              for (const [key, r] of [...db.sessions.entries()]) {
                if (r.id === String(args[0]) && r.user_id === String(args[1])) {
                  db.sessions.delete(key); changes += 1;
                }
              }
              return { success: true, meta: { changes } };
            } else if (sql.includes('UPDATE sessions SET last_seen_at')) {
              const row = db.sessions.get(String(args[1]));
              if (row && !row.revoked_at) row.last_seen_at = args[0];
              return { success: true, meta: { changes: row ? 1 : 0 } };
            } else if (sql.includes('UPDATE sessions SET expires_at')) {
              // Renovación deslizante: extiende la expiración de la fila viva.
              const row = db.sessions.get(String(args[1]));
              if (row && !row.revoked_at) row.expires_at = args[0];
              return { success: true, meta: { changes: row ? 1 : 0 } };
            } else if (sql.includes('DELETE FROM sessions')) {
              if (db.failSessionDelete) throw new Error('D1 caído en borrado de sesión');
              const existed = db.sessions.delete(String(args[0]));
              return { success: true, meta: { changes: existed ? 1 : 0 } };
            } else if (sql.includes('INSERT INTO audit_logs')) {
              const [id, tenant_id, user_id, action, entity_type, entity_id, metadata, ip, created_at] = args;
              db.auditLog.push({ id, tenant_id, user_id, action, entity_type, entity_id, metadata, ip, created_at });
            } else if (sql.includes('DELETE FROM rate_limits')) {
              db.rateLimits.delete(String(args[0]));
            } else if (sql.includes('UPDATE users SET password_hash')) {
              // Rehash/change-password CAS: solo si el hash sigue siendo el viejo.
              db.lastRehashSql = sql;
              const conFecha = sql.includes('updated_at');
              const upgraded = args[0];
              const userId = conFecha ? args[2] : args[1];
              const oldHash = conFecha ? args[3] : args[2];
              const user = db.users.find((u) => u.id === userId);
              if (user && (oldHash === undefined || user.password_hash === oldHash)) {
                user.password_hash = upgraded;
                return { success: true, meta: { changes: 1 } };
              }
              return { success: true, meta: { changes: 0 } };
            } else {
              throw new Error(`FakeD1.run sin soporte: ${sql}`);
            }
            return { success: true, meta: { changes: 1 } };
          },
        };
      },
      // D1 real: all/first/run también sin bind() previo.
      all<T>() { return statement.bind().all<T>(); },
      first<T>() { return statement.bind().first<T>(); },
      run() { return statement.bind().run(); },
    };
    return statement;
  }
}

function makeApp(db: FakeD1, envOverrides: Partial<Env> = {}) {
  const app = new Hono<AppEnv>();
  app.route('/api/auth', authRouter);
  app.get('/api/admin/ping', requireAuth, tenantScope, requireRole('clinic_admin'), (c) =>
    c.json({ tenantId: c.get('tenantId'), role: c.get('user').role }),
  );
  const env = {
    DB: db as unknown as D1Database,
    APP_ENV: 'test',
    DEMO_MODE: 'true',
    TIMEZONE: 'America/Mexico_City',
    ...envOverrides,
  } as Env;
  return { app, env };
}

async function login(
  app: Hono<AppEnv>,
  env: Env,
  email: string,
  password: string,
  ip = '203.0.113.10',
): Promise<Response> {
  return app.request(
    '/api/auth/login',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
      body: JSON.stringify({ email, password }),
    },
    env,
  );
}

function sessionCookie(res: Response): string {
  const header = res.headers.get('set-cookie') ?? '';
  const match = header.match(/__Host-pm_session=([^;]+)/);
  if (!match) throw new Error(`Sin cookie de sesión: ${header}`);
  return `__Host-pm_session=${match[1]}`;
}

describe('password PBKDF2', () => {
  it('hash con formato del contrato y verificación correcta/incorrecta', async () => {
    const stored = await hashPassword('DemoAdmin2026!');
    expect(stored).toMatch(/^pbkdf2\$300000\$[A-Za-z0-9+/]+={0,2}\$[A-Za-z0-9+/]+={0,2}$/);
    const parsed = parsePasswordHash(stored);
    expect(parsed?.salt.length).toBe(16);
    expect(parsed?.hash.length).toBe(32);
    await expect(verifyPassword('DemoAdmin2026!', stored)).resolves.toBe(true);
    await expect(verifyPassword('otra-clave', stored)).resolves.toBe(false);
  });

  it('salt aleatorio: dos hashes de la misma contraseña difieren', async () => {
    const [a, b] = await Promise.all([
      hashPassword('misma-clave-2026!'),
      hashPassword('misma-clave-2026!'),
    ]);
    expect(a).not.toBe(b);
  });

  it('compatible con el seed: pbkdf2Sync de Node verifica con WebCrypto', async () => {
    const stored = seedHash('DemoAdmin2026!');
    await expect(verifyPassword('DemoAdmin2026!', stored)).resolves.toBe(true);
    await expect(verifyPassword('DemoSuper2026!', stored)).resolves.toBe(false);
  });

  it('hashes malformados devuelven false sin lanzar', async () => {
    for (const bad of ['', 'texto', 'pbkdf2$abc$x$y', 'pbkdf2$999999999$AAAA$AAAA', 'bcrypt$10$x$y']) {
      await expect(verifyPassword('x', bad)).resolves.toBe(false);
    }
  });

  it('nunca lanza aunque derive() falle (REVIEW-4 M1): false, no 500', async () => {
    const stored = await hashPassword('clave-larga-2026!', { iterations: 1000 });
    // Entradas que hacen lanzar a TextEncoder/WebCrypto en runtime.
    await expect(
      verifyPassword(Symbol('x') as unknown as string, stored),
    ).resolves.toBe(false);
    await expect(verifyPassword('clave', null as unknown as string)).resolves.toBe(false);
    await expect(verifyPassword('clave', undefined as unknown as string)).resolves.toBe(false);
  });
});

describe('token de sesión', () => {
  it('aleatorio, base64url de 43 chars; en DB va su SHA-256 hex', async () => {
    const token = generateSessionToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateSessionToken()).not.toBe(token);
    const hash = await hashSessionToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(await sha256hex(token));
    expect(hash).not.toBe(token);
  });
});

describe('TOTP RFC 6238', () => {
  // Secreto de los vectores del RFC: ASCII "12345678901234567890" (SHA-1).
  const secret = base32Encode(new TextEncoder().encode('12345678901234567890'));

  it('vectores oficiales (8 dígitos)', async () => {
    expect(secret).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    const vectors: Array<[number, string]> = [
      [59, '94287082'],
      [1111111109, '07081804'],
      [1111111111, '14050471'],
      [1234567890, '89005924'],
      [2000000000, '69279037'],
      [20000000000, '65353130'],
    ];
    for (const [seconds, expected] of vectors) {
      await expect(generateTotp(secret, { atMs: seconds * 1000, digits: 8 })).resolves.toBe(expected);
    }
  });

  it('verifica con ventana ±1 paso y rechaza fuera de ventana / formato malo', async () => {
    const atMs = 1_700_000_000_000;
    const code = await generateTotp(secret, { atMs });
    await expect(verifyTotp(secret, code, { atMs })).resolves.toBe(true);
    await expect(verifyTotp(secret, code, { atMs: atMs + 30_000 })).resolves.toBe(true);
    await expect(verifyTotp(secret, code, { atMs: atMs + 90_000 })).resolves.toBe(false);
    await expect(verifyTotp(secret, '12345', { atMs })).resolves.toBe(false);
    await expect(verifyTotp('!!!', code, { atMs })).resolves.toBe(false);
  });
});

describe('rutas /api/auth + middleware', () => {
  const db = new FakeD1();
  let app: Hono<AppEnv>;
  let env: Env;

  beforeAll(async () => {
    __clearMemoryRateLimits();
    db.users = [
      {
        id: 'user-admin-demo',
        tenant_id: 'tenant-demo',
        email: 'admin@demo.panditomedical.ai',
        password_hash: seedHash('DemoAdmin2026!'),
        role: 'clinic_admin',
        is_active: 1,
      },
      {
        id: 'user-super-demo',
        tenant_id: null,
        email: 'super@demo.panditomedical.ai',
        password_hash: seedHash('DemoSuper2026!'),
        role: 'superadmin',
        is_active: 1,
      },
      {
        id: 'user-mfa',
        tenant_id: 'tenant-demo',
        email: 'mfa@clinica.example',
        password_hash: await hashPassword('ClaveMfa2026!', { iterations: 1000 }),
        role: 'clinic_admin',
        is_active: 1,
        mfa_enabled: 1,
      },
      {
        id: 'user-real',
        tenant_id: 'tenant-demo',
        email: 'admin@clinica.example',
        password_hash: await hashPassword('ClaveReal2026!', { iterations: 1000 }),
        role: 'clinic_admin',
        is_active: 1,
        mfa_enabled: 0,
      },
      {
        id: 'user-recep-demo',
        tenant_id: 'tenant-demo',
        email: 'recepcion@demo.panditomedical.ai',
        password_hash: await hashPassword('DemoRecep2026!', { iterations: 1000 }),
        role: 'receptionist',
        is_active: 1,
      },
    ];
    ({ app, env } = makeApp(db));
  });

  it('login ok: user del contrato, cookie HttpOnly/Secure/Lax, hash en DB, auditoría', async () => {
    const res = await login(app, env, 'Admin@Demo.PanditoMedical.ai', 'DemoAdmin2026!');
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      user: {
        id: 'user-admin-demo',
        email: 'admin@demo.panditomedical.ai',
        role: 'clinic_admin',
        tenantId: 'tenant-demo',
      },
    });
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Lax');
    const token = sessionCookie(res).split('=')[1];
    expect([...db.sessions.keys()]).toContain(await sha256hex(token));
    expect([...db.sessions.keys()]).not.toContain(token);
    expect(db.auditLog.some((a) => a.action === 'auth.login_success')).toBe(true);

    const me = await app.request('/api/auth/me', { headers: { cookie: sessionCookie(res) } }, env);
    expect(me.status).toBe(200);
  });

  it('email inexistente y contraseña mala: mismo 401 genérico', async () => {
    const unknown = await login(app, env, 'nadie@demo.panditomedical.ai', 'lo-que-sea');
    const wrong = await login(app, env, 'admin@demo.panditomedical.ai', 'clave-mala');
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(await unknown.json()).toEqual(await wrong.json());
    expect(db.auditLog.filter((a) => a.action === 'auth.login_failed').length).toBeGreaterThanOrEqual(2);
  });

  it('cuerpo inválido -> 400; /me sin cookie -> 401', async () => {
    const bad = await app.request(
      '/api/auth/login',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"email":1}' },
      env,
    );
    expect(bad.status).toBe(400);
    const me = await app.request('/api/auth/me', {}, env);
    expect(me.status).toBe(401);
  });

  it('logout revoca la sesión', async () => {
    const res = await login(app, env, 'admin@demo.panditomedical.ai', 'DemoAdmin2026!');
    const cookie = sessionCookie(res);
    const out = await app.request('/api/auth/logout', { method: 'POST', headers: { cookie } }, env);
    expect(out.status).toBe(200);
    const me = await app.request('/api/auth/me', { headers: { cookie } }, env);
    expect(me.status).toBe(401);
  });

  it('aislamiento tenant: otro tenant 403, propio 200, superadmin con ?tenantId= 200', async () => {
    const admin = await login(app, env, 'admin@demo.panditomedical.ai', 'DemoAdmin2026!');
    const adminCookie = sessionCookie(admin);
    const other = await app.request(
      '/api/admin/ping?tenantId=tenant-otro',
      { headers: { cookie: adminCookie } },
      env,
    );
    expect(other.status).toBe(403);
    const own = await app.request(
      '/api/admin/ping?tenantId=tenant-demo',
      { headers: { cookie: adminCookie } },
      env,
    );
    expect(own.status).toBe(200);

    const superRes = await login(app, env, 'super@demo.panditomedical.ai', 'DemoSuper2026!');
    const asSuper = await app.request(
      '/api/admin/ping?tenantId=tenant-demo',
      { headers: { cookie: sessionCookie(superRes) } },
      env,
    );
    expect(asSuper.status).toBe(200);
    await expect(asSuper.json()).resolves.toEqual({ tenantId: 'tenant-demo', role: 'superadmin' });
  });

  it('requireRole: receptionist no pasa clinic_admin', async () => {
    const res = await login(app, env, 'recepcion@demo.panditomedical.ai', 'DemoRecep2026!');
    const ping = await app.request('/api/admin/ping', { headers: { cookie: sessionCookie(res) } }, env);
    expect(ping.status).toBe(403);
  });

  it('rate limit: intento 11 en 15 min por IP+email -> 429 con Retry-After', async () => {
    let last: Response | undefined;
    for (let i = 0; i < 11; i++) {
      last = await login(app, env, 'victima@demo.panditomedical.ai', 'mala', '198.51.100.7');
    }
    expect(last?.status).toBe(429);
    expect(Number(last?.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});

/** DB sembrada reutilizable: demo admin/super, usuario real y MFA. */
async function seededDb(): Promise<FakeD1> {
  const db = new FakeD1();
  db.users = [
    {
      id: 'user-admin-demo',
      tenant_id: 'tenant-demo',
      email: 'admin@demo.panditomedical.ai',
      password_hash: await hashPassword('DemoAdmin2026!', { iterations: 1000 }),
      role: 'clinic_admin',
      is_active: 1,
      mfa_enabled: 0,
    },
    {
      id: 'user-super-demo',
      tenant_id: null,
      email: 'super@demo.panditomedical.ai',
      password_hash: await hashPassword('DemoSuper2026!', { iterations: 1000 }),
      role: 'superadmin',
      is_active: 1,
      mfa_enabled: 0,
    },
    {
      id: 'user-real',
      tenant_id: 'tenant-demo',
      email: 'admin@clinica.example',
      password_hash: await hashPassword('ClaveReal2026!', { iterations: 1000 }),
      role: 'clinic_admin',
      is_active: 1,
      mfa_enabled: 0,
    },
    {
      id: 'user-mfa',
      tenant_id: 'tenant-demo',
      email: 'mfa@clinica.example',
      password_hash: await hashPassword('ClaveMfa2026!', { iterations: 1000 }),
      role: 'clinic_admin',
      is_active: 1,
      mfa_enabled: 1,
    },
  ];
  return db;
}

describe('endurecimiento REVIEW-4: guard demo, MFA, CSRF, rate limit atómico', () => {
  it('guard C1: APP_ENV=production rechaza demo (incluso superadmin) con 401 genérico', async () => {
    const db = await seededDb();
    const { app, env } = makeApp(db, { APP_ENV: 'production', DEMO_MODE: 'true' });
    const res = await login(app, env, 'super@demo.panditomedical.ai', 'DemoSuper2026!', '203.0.113.21');
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({
      error: 'Credenciales inválidas',
      code: 'invalid_credentials',
    });
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(db.sessions.size).toBe(0);
    // Usuario real sí entra en producción.
    const real = await login(app, env, 'admin@clinica.example', 'ClaveReal2026!', '203.0.113.22');
    expect(real.status).toBe(200);
  });

  it('guard C1: DEMO_MODE=false rechaza demo aunque APP_ENV no sea production', async () => {
    const db = await seededDb();
    const { app, env } = makeApp(db, { APP_ENV: 'demo', DEMO_MODE: 'false' });
    const res = await login(app, env, 'admin@demo.panditomedical.ai', 'DemoAdmin2026!', '203.0.113.23');
    expect(res.status).toBe(401);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(db.sessions.size).toBe(0);
  });

  it('guard C1: en demo (APP_ENV=demo, DEMO_MODE=true) la cuenta demo sí entra', async () => {
    const db = await seededDb();
    const { app, env } = makeApp(db, { APP_ENV: 'demo', DEMO_MODE: 'true' });
    const res = await login(app, env, 'admin@demo.panditomedical.ai', 'DemoAdmin2026!', '203.0.113.24');
    expect(res.status).toBe(200);
  });

  it('MFA M2 fail-closed: mfa_enabled=1 + contraseña correcta -> 403 claro, sin sesión', async () => {
    const db = await seededDb();
    const { app, env } = makeApp(db);
    const res = await login(app, env, 'mfa@clinica.example', 'ClaveMfa2026!', '203.0.113.25');
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string; code: string };
    expect(body.code).toBe('mfa_not_available');
    expect(body.error).toContain('MFA');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(db.sessions.size).toBe(0);
    expect(db.auditLog.some((a) => a.action === 'auth.login_mfa_not_available')).toBe(true);
    // Contraseña incorrecta: 401 genérico, no revela que tiene MFA.
    const wrong = await login(app, env, 'mfa@clinica.example', 'mala', '203.0.113.26');
    expect(wrong.status).toBe(401);
    await expect(wrong.json()).resolves.toEqual({
      error: 'Credenciales inválidas',
      code: 'invalid_credentials',
    });
  });

  it('login SELECT explícito: sin SELECT * ni mfa_secret (mínimo privilegio)', async () => {
    const db = await seededDb();
    // Secreto presente en la fila: la consulta no debe pedirlo.
    db.users[2].mfa_secret = 'secreto-que-no-debe-cargarse';
    db.users[2].full_name = 'Admin Clínica';
    const { app, env } = makeApp(db);
    const res = await login(app, env, 'admin@clinica.example', 'ClaveReal2026!', '203.0.113.27');
    expect(res.status).toBe(200);
    expect(db.lastLoginSql).not.toContain('*');
    expect(db.lastLoginSql).not.toContain('mfa_secret');
    expect(db.lastLoginSql).not.toContain('full_name');
    for (const col of ['id', 'tenant_id', 'email', 'password_hash', 'role', 'is_active', 'mfa_enabled']) {
      expect(db.lastLoginSql).toContain(col);
    }
  });

  it('CSRF M4: requireSameOrigin en mutaciones auth/admin, GET sin Origin pasa', async () => {
    const db = await seededDb();
    const app = new Hono<AppEnv>();
    // Así lo debe montar el coordinador: solo auth/admin, antes de routers.
    app.use('/api/auth/*', requireSameOrigin);
    app.use('/api/admin/*', requireSameOrigin);
    app.route('/api/auth', authRouter);
    app.post('/api/admin/ping', (c) => c.json({ ok: true }));
    const env = {
      DB: db as unknown as D1Database,
      APP_ENV: 'demo',
      DEMO_MODE: 'true',
      TIMEZONE: 'America/Mexico_City',
    } as Env;
    const post = (path: string, headers: Record<string, string>) =>
      app.request(
        `http://localhost${path}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers },
          body: JSON.stringify({ email: 'admin@demo.panditomedical.ai', password: 'mala' }),
        },
        env,
      );

    // Sin Origin ni Referer en mutación -> 403 csrf_forbidden.
    const noOrigin = await post('/api/auth/login', {});
    expect(noOrigin.status).toBe(403);
    await expect(noOrigin.json()).resolves.toMatchObject({ code: 'csrf_forbidden' });
    // Origin ajeno -> 403 (también en admin).
    expect((await post('/api/auth/login', { origin: 'https://evil.example' })).status).toBe(403);
    expect((await post('/api/admin/ping', { origin: 'https://evil.example' })).status).toBe(403);
    expect((await post('/api/admin/ping', {})).status).toBe(403);
    // Origin "null" e inválido -> 403. Origin ajeno no se rescata con Referer bueno.
    expect((await post('/api/auth/login', { origin: 'null' })).status).toBe(403);
    expect(
      (await post('/api/auth/login', { origin: 'https://evil.example', referer: 'http://localhost/' }))
        .status,
    ).toBe(403);
    // Mismo host (Origin o Referer) -> pasa el CSRF (login responde 401 por clave mala).
    expect((await post('/api/auth/login', { origin: 'http://localhost' })).status).toBe(401);
    expect((await post('/api/auth/login', { referer: 'http://localhost/login' })).status).toBe(401);
    expect((await post('/api/admin/ping', { origin: 'http://localhost' })).status).toBe(200);
    // GET sin Origin se tolera: llega al handler (401 de auth, no 403 CSRF).
    const get = await app.request('http://localhost/api/auth/me', {}, env);
    expect(get.status).toBe(401);
  });

  it('rate limit A4 atómico: ráfaga paralela no rebasa el límite; ventana vencida reinicia', async () => {
    const db = new FakeD1();
    const d1 = db as unknown as D1Database;
    const results = await Promise.all(
      Array.from({ length: 15 }, () => checkRateLimit(d1, 'login:203.0.113.30:x@example', 10, 900)),
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(10);
    expect(results.filter((r) => !r.allowed)).toHaveLength(5);
    expect([...db.rateLimits.values()][0].count).toBe(15);
    // Una sola sentencia atómica con RETURNING (sin SELECT previo).
    expect(db.lastRateLimitSql).toContain('ON CONFLICT(bucket_key) DO UPDATE');
    expect(db.lastRateLimitSql).toContain('RETURNING count, window_start');
    expect(db.lastRateLimitSql).not.toContain('SELECT');
    // Ventana vencida: la misma sentencia reinicia a count=1.
    const row = [...db.rateLimits.values()][0];
    row.window_start = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const after = await checkRateLimit(d1, 'login:203.0.113.30:x@example', 10, 900);
    expect(after).toEqual({ allowed: true, remaining: 9, retryAfterSeconds: 0 });
    expect([...db.rateLimits.values()][0].count).toBe(1);
  });
});

describe('guard demo fail-closed (REVIEW-TENANT T1/T2)', () => {
  // makeApp trae APP_ENV='test' + DEMO_MODE='true' por defecto: aquí cada
  // caso parte de ambas vars AUSENTES y solo pone las que declara.
  function appWithEnv(db: FakeD1, vars: { APP_ENV?: string; DEMO_MODE?: string }) {
    return makeApp(db, {
      APP_ENV: undefined,
      DEMO_MODE: undefined,
      ...vars,
    } as unknown as Partial<Env>);
  }

  let ipCounter = 40;
  const nextIp = () => `203.0.113.${ipCounter++}`;

  it('T1 login demo: solo entra con DEMO_MODE=true o APP_ENV=demo explícitos', async () => {
    const db = await seededDb();
    const allowed: Array<{ APP_ENV?: string; DEMO_MODE?: string }> = [
      { DEMO_MODE: 'true' },
      { APP_ENV: 'demo' },
      { APP_ENV: 'demo', DEMO_MODE: 'true' },
      { APP_ENV: 'test', DEMO_MODE: 'true' },
      { APP_ENV: 'staging', DEMO_MODE: 'true' },
      { APP_ENV: 'demo', DEMO_MODE: '0' },
      { APP_ENV: ' Demo ', DEMO_MODE: '' },
      { APP_ENV: '', DEMO_MODE: ' TRUE ' },
    ];
    for (const vars of allowed) {
      const { app, env } = appWithEnv(db, vars);
      const res = await login(app, env, 'admin@demo.panditomedical.ai', 'DemoAdmin2026!', nextIp());
      expect(res.status, JSON.stringify(vars)).toBe(200);
      expect(res.headers.get('set-cookie')).toContain('pm_session=');
    }
  });

  // Timeout explícito (default 5s): los 12 casos de la matriz hacen login
  // completo y cada bloqueo paga la verificación PBKDF2 de costo real
  // (~4.7s la matriz aislada); bajo la suite completa en paralelo rebasaba
  // los 5s y el test era flaky. No reducir casos: es la cobertura
  // fail-closed del guard demo.
  it('T1 login demo: sin señal explícita o con señal negativa -> 401 genérico, sin sesión', async () => {
    const db = await seededDb();
    const blocked: Array<{ APP_ENV?: string; DEMO_MODE?: string }> = [
      {},
      { APP_ENV: '', DEMO_MODE: '' },
      { APP_ENV: 'prod' },
      { APP_ENV: 'staging', DEMO_MODE: '0' },
      { APP_ENV: 'development' },
      { APP_ENV: 'test' },
      { DEMO_MODE: '1' },
      { DEMO_MODE: 'yes' },
      { APP_ENV: 'production', DEMO_MODE: 'true' },
      { APP_ENV: 'demo', DEMO_MODE: 'false' },
      { APP_ENV: ' Production ' },
      { DEMO_MODE: ' FALSE ' },
    ];
    for (const vars of blocked) {
      const { app, env } = appWithEnv(db, vars);
      const sessionsBefore = db.sessions.size;
      const res = await login(app, env, 'super@demo.panditomedical.ai', 'DemoSuper2026!', nextIp());
      expect(res.status, JSON.stringify(vars)).toBe(401);
      await expect(res.json()).resolves.toEqual({
        error: 'Credenciales inválidas',
        code: 'invalid_credentials',
      });
      expect(res.headers.get('set-cookie')).toBeNull();
      expect(db.sessions.size).toBe(sessionsBefore);
    }
    // Cada bloqueo quedó auditado como demo_blocked (sin revelar al cliente).
    const blockedAudits = db.auditLog.filter(
      (a) =>
        a.action === 'auth.login_failed' &&
        String(a.metadata).includes('"reason":"demo_blocked"'),
    );
    expect(blockedAudits).toHaveLength(blocked.length);
  }, 30_000);

  it('T1: el usuario real entra aunque falten las vars demo', async () => {
    const db = await seededDb();
    const { app, env } = appWithEnv(db, {});
    const res = await login(app, env, 'admin@clinica.example', 'ClaveReal2026!', nextIp());
    expect(res.status).toBe(200);
  });

  it('T2 requireAuth: sesión demo se revoca al salir de demo (401, fila borrada, cookie limpia, auditoría)', async () => {
    const db = await seededDb();
    const flips: Array<{ APP_ENV?: string; DEMO_MODE?: string }> = [
      { APP_ENV: 'production', DEMO_MODE: 'false' },
      {},
      { APP_ENV: 'staging', DEMO_MODE: '0' },
      { APP_ENV: 'demo', DEMO_MODE: 'false' },
      { APP_ENV: 'production', DEMO_MODE: 'true' },
    ];
    for (const vars of flips) {
      // Sesión creada en demo explícito...
      const demo = appWithEnv(db, { APP_ENV: 'demo', DEMO_MODE: 'true' });
      const loginRes = await login(
        demo.app,
        demo.env,
        'admin@demo.panditomedical.ai',
        'DemoAdmin2026!',
        nextIp(),
      );
      expect(loginRes.status).toBe(200);
      const cookie = sessionCookie(loginRes);
      const tokenHash = await sha256hex(cookie.split('=')[1]);
      expect(db.sessions.has(tokenHash)).toBe(true);

      // ...y el despliegue deja de ser demo: requireAuth revoca.
      const flipped = appWithEnv(db, vars);
      const me = await flipped.app.request('/api/auth/me', { headers: { cookie } }, flipped.env);
      expect(me.status, JSON.stringify(vars)).toBe(401);
      await expect(me.json()).resolves.toMatchObject({ code: 'unauthorized' });
      expect(db.sessions.has(tokenHash)).toBe(false);
      const cleared = me.headers.get('set-cookie') ?? '';
      expect(cleared).toContain('pm_session=');
      expect(cleared).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);

      // Revocada de verdad: ni volviendo a demo revive la cookie.
      const back = await demo.app.request('/api/auth/me', { headers: { cookie } }, demo.env);
      expect(back.status).toBe(401);
    }
    const revocations = db.auditLog.filter((a) => a.action === 'auth.demo_session_revoked');
    expect(revocations).toHaveLength(flips.length);
    expect(revocations.every((a) => a.user_id === 'user-admin-demo')).toBe(true);
  });

  it('T2 requireAuth: sesión demo sigue válida con una sola señal explícita; la real sobrevive al flip', async () => {
    const db = await seededDb();
    const demo = appWithEnv(db, { APP_ENV: 'demo', DEMO_MODE: 'true' });
    const loginRes = await login(
      demo.app,
      demo.env,
      'super@demo.panditomedical.ai',
      'DemoSuper2026!',
      nextIp(),
    );
    const demoCookie = sessionCookie(loginRes);
    for (const vars of [{ DEMO_MODE: 'true' }, { APP_ENV: 'demo' }]) {
      const { app, env } = appWithEnv(db, vars);
      const ping = await app.request(
        '/api/admin/ping?tenantId=tenant-demo',
        { headers: { cookie: demoCookie } },
        env,
      );
      expect(ping.status, JSON.stringify(vars)).toBe(200);
    }

    const realRes = await login(demo.app, demo.env, 'admin@clinica.example', 'ClaveReal2026!', nextIp());
    const realCookie = sessionCookie(realRes);
    for (const vars of [{ APP_ENV: 'production', DEMO_MODE: 'false' }, {}]) {
      const { app, env } = appWithEnv(db, vars);
      const me = await app.request('/api/auth/me', { headers: { cookie: realCookie } }, env);
      expect(me.status, JSON.stringify(vars)).toBe(200);
    }
    expect(db.auditLog.some((a) => a.action === 'auth.demo_session_revoked')).toBe(false);
  });

  it('T2 getSessionUser con env revoca la sesión demo fuera de demo; logout también', async () => {
    const db = await seededDb();
    const demo = appWithEnv(db, { APP_ENV: 'demo', DEMO_MODE: 'true' });
    const loginRes = await login(
      demo.app,
      demo.env,
      'admin@demo.panditomedical.ai',
      'DemoAdmin2026!',
      nextIp(),
    );
    const token = sessionCookie(loginRes).split('=')[1];
    const d1 = db as unknown as D1Database;
    await expect(getSessionUser(d1, token, { APP_ENV: 'demo' })).resolves.toMatchObject({
      email: 'admin@demo.panditomedical.ai',
    });
    await expect(getSessionUser(d1, token, {})).resolves.toBeNull();
    expect(db.sessions.size).toBe(0);
    expect(db.auditLog.some((a) => a.action === 'auth.demo_session_revoked')).toBe(true);

    // Logout con cookie demo tras el flip: 200, sesión borrada, revocación auditada.
    const again = await login(
      demo.app,
      demo.env,
      'admin@demo.panditomedical.ai',
      'DemoAdmin2026!',
      nextIp(),
    );
    const cookie = sessionCookie(again);
    const prod = appWithEnv(db, { APP_ENV: 'production', DEMO_MODE: 'false' });
    const out = await prod.app.request(
      '/api/auth/logout',
      { method: 'POST', headers: { cookie } },
      prod.env,
    );
    expect(out.status).toBe(200);
    expect(db.sessions.size).toBe(0);
    const me = await demo.app.request('/api/auth/me', { headers: { cookie } }, demo.env);
    expect(me.status).toBe(401);
  });
});

describe('cierre: MFA unificado, body acotado, auditoría sin PII, rate limit fail-closed', () => {
  it('MFA login: todo mfa_enabled no apagado explícito -> 403 sin sesión (misma regla que sesión)', async () => {
    const db = await seededDb();
    const variants: Array<[string, unknown]> = [
      ['mfa2@clinica.example', 2],
      ['mfatrue@clinica.example', ' TRUE '],
      ['mfanull@clinica.example', null],
      ['mfayes@clinica.example', 'yes'],
      ['mfaempty@clinica.example', ''],
    ];
    for (const [email, mfa] of variants) {
      db.users.push({
        id: `user-${email}`,
        tenant_id: 'tenant-demo',
        email,
        password_hash: await hashPassword('ClaveMfa2026!', { iterations: 1000 }),
        role: 'clinic_admin',
        is_active: 1,
        mfa_enabled: mfa,
      });
    }
    db.users.push({
      id: 'user-mfa-off',
      tenant_id: 'tenant-demo',
      email: 'mfaoff@clinica.example',
      password_hash: await hashPassword('ClaveMfa2026!', { iterations: 1000 }),
      role: 'clinic_admin',
      is_active: 1,
      mfa_enabled: ' false ',
    });
    const { app, env } = makeApp(db);
    let ip = 80;
    for (const [email] of variants) {
      const res = await login(app, env, email, 'ClaveMfa2026!', `203.0.113.${ip++}`);
      expect(res.status, email).toBe(403);
      await expect(res.json()).resolves.toMatchObject({ code: 'mfa_not_available' });
      expect(res.headers.get('set-cookie')).toBeNull();
    }
    expect(db.sessions.size).toBe(0);
    const off = await login(app, env, 'mfaoff@clinica.example', 'ClaveMfa2026!', '203.0.113.90');
    expect(off.status).toBe(200);
  });

  it('login Content-Type: media type exacto, jsonx no pasa y charset sí', async () => {
    const db = await seededDb();
    const { app, env } = makeApp(db);
    const post = (contentType: string) =>
      app.request(
        '/api/auth/login',
        {
          method: 'POST',
          headers: { 'content-type': contentType, 'cf-connecting-ip': '203.0.113.91' },
          body: JSON.stringify({ email: 'admin@clinica.example', password: 'mala' }),
        },
        env,
      );
    expect((await post('application/jsonx')).status).toBe(400);
    expect((await post('text/plain; application/json')).status).toBe(400);
    expect((await post('application/json; charset=utf-8')).status).toBe(401);
  });

  it('readJsonBody: cancela el stream al rebasar el tope sin Content-Length', async () => {
    let cancelled = false;
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(8192).fill(0x61));
      },
      cancel() {
        cancelled = true;
      },
    });
    const req = new Request('http://localhost/login', {
      method: 'POST',
      body: stream,
      // Node exige duplex para cuerpos stream.
      duplex: 'half',
    } as unknown as RequestInit);
    await expect(readJsonBody(req, 16_384)).resolves.toBeNull();
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThanOrEqual(4);

    const ok = new Request('http://localhost/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'a@b.example', password: 'x' }),
    });
    await expect(readJsonBody(ok)).resolves.toMatchObject({ email: 'a@b.example' });
  });

  it('normalizeEmail rechaza controles/delimitadores y dominios corruptos', () => {
    for (const bad of [
      'a@b..com',
      '<x>@b.com',
      'a b@c.com',
      'a@-b.com',
      'a@b-.com',
      '.a@b.com',
      'a.@b.com',
      'a@b.com\u0000',
      'a@@b.com',
    ]) {
      expect(normalizeEmail(bad), bad).toBeNull();
    }
    expect(normalizeEmail(' Admin@Clinica.Example ')).toBe('admin@clinica.example');
  });

  it('rehash PBKDF2 con CAS: sube a 300000 y no pisa un hash cambiado', async () => {
    const db = await seededDb();
    const { app, env } = makeApp(db);
    const res = await login(app, env, 'admin@clinica.example', 'ClaveReal2026!', '203.0.113.92');
    expect(res.status).toBe(200);
    expect(db.lastRehashSql).toContain('AND password_hash = ?');
    const stored = String(db.users.find((u) => u.id === 'user-real')?.password_hash);
    expect(stored).toMatch(/^pbkdf2\$300000\$/);
    await expect(verifyPassword('ClaveReal2026!', stored)).resolves.toBe(true);
  });

  it('contraseña >256: hashPassword la rechaza y verifyPassword devuelve false', async () => {
    const long = 'x'.repeat(257);
    await expect(hashPassword(long)).rejects.toThrow();
    const stored = await hashPassword('clave-larga-2026!', { iterations: 1000 });
    await expect(verifyPassword(long, stored)).resolves.toBe(false);
  });

  it('auditoría: metadata anidada sin secretos/PII, email_hash sí, ids/acción validados', async () => {
    const db = new FakeD1();
    const d1 = db as unknown as D1Database;
    await audit(d1, {
      tenantId: 'tenant-demo',
      userId: 'user-1',
      action: 'auth.login_failed',
      entityType: 'user',
      entityId: 'victima@example.com',
      metadata: {
        email: 'victima@example.com',
        email_hash: 'f'.repeat(64),
        nested: { password: 'secreto', reason: 'ok', deep: { token: 'abc123' } },
        list: [{ secret: 's3cr3t', ok: 1 }],
        phone: '5551234567',
      },
      ip: '203.0.113.93',
    });
    const row = db.auditLog[0];
    const metadata = String(row.metadata);
    expect(metadata).not.toContain('victima@example.com');
    expect(metadata).not.toContain('secreto');
    expect(metadata).not.toContain('abc123');
    expect(metadata).not.toContain('s3cr3t');
    expect(metadata).not.toContain('5551234567');
    expect(metadata).toContain('"reason":"ok"');
    expect(metadata).toContain('"email_hash"');
    expect(row.entity_id).toBeNull();
    expect(String(row.ip)).toMatch(/^[0-9a-f]{64}$/);

    await audit(d1, { action: 'auth.login victima@example.com', metadata: {} });
    expect(db.auditLog[1].action).toBe('accion_desconocida');
  });

  it('login_failed audita email_hash, nunca el email en claro', async () => {
    const db = await seededDb();
    const { app, env } = makeApp(db);
    const res = await login(app, env, 'nadie@clinica.example', 'mala', '203.0.113.94');
    expect(res.status).toBe(401);
    const failed = db.auditLog.filter((a) => a.action === 'auth.login_failed');
    expect(failed).toHaveLength(1);
    expect(String(failed[0].metadata)).toContain('"email_hash"');
    expect(String(failed[0].metadata)).not.toContain('nadie@clinica.example');
  });

  it('clientIp: normaliza IPv6 a minúsculas e ignora X-Forwarded-For', () => {
    const v6 = new Request('http://localhost/', {
      headers: { 'cf-connecting-ip': '2001:DB8::1' },
    });
    expect(clientIp(v6)).toBe('2001:db8::1');
    const spoof = new Request('http://localhost/', {
      headers: { 'x-forwarded-for': '1.2.3.4' },
    });
    expect(clientIp(spoof)).toBe('unknown');
  });

  it('rate limit: parámetros inválidos fail-closed', async () => {
    const db = new FakeD1();
    const d1 = db as unknown as D1Database;
    for (const [key, limit, window] of [
      ['', 10, 900],
      ['k', 0, 900],
      ['k', 1.5, 900],
      ['k', 10, 0],
      ['k', 10, 90.5],
      ['k', Number.POSITIVE_INFINITY, 900],
    ] as Array<[string, number, number]>) {
      const result = await checkRateLimit(d1, key, limit, window);
      expect(result.allowed).toBe(false);
    }
  });

  it('rate limit fallback memoria lleno: no evicta cubetas vigentes (sin bypass)', async () => {
    __clearMemoryRateLimits();
    const down = {
      prepare() {
        throw new Error('D1 caído');
      },
    } as unknown as D1Database;
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      for (let i = 0; i < 10_000; i++) {
        const result = await checkRateLimit(down, `flood:${i}`, 1, 900);
        expect(result.allowed).toBe(true);
      }
      // Clave nueva con la memoria llena: fail-closed, no evictar.
      const fresh = await checkRateLimit(down, 'flood:nueva', 1, 900);
      expect(fresh.allowed).toBe(false);
      // La primera cubeta sigue contando: no fue evictada ni reiniciada.
      const firstAgain = await checkRateLimit(down, 'flood:0', 1, 900);
      expect(firstAgain.allowed).toBe(false);
    } finally {
      spy.mockRestore();
      __clearMemoryRateLimits();
    }
  }, 30_000);

  it('CSRF: Origin con path o credenciales -> 403; Referer con path pasa', async () => {
    const app = new Hono<AppEnv>();
    app.use('/api/admin/*', requireSameOrigin);
    app.post('/api/admin/ping', (c) => c.json({ ok: true }));
    const env = { DB: new FakeD1() } as unknown as Env;
    const post = (headers: Record<string, string>) =>
      app.request('http://localhost/api/admin/ping', { method: 'POST', headers }, env);
    expect((await post({ origin: 'http://localhost/path' })).status).toBe(403);
    expect((await post({ origin: 'http://user@localhost' })).status).toBe(403);
    expect((await post({ origin: 'http://localhost?x=1' })).status).toBe(403);
    expect((await post({ origin: 'http://localhost' })).status).toBe(200);
    expect((await post({ referer: 'http://localhost/admin?x=1' })).status).toBe(200);
  });

  it('tenantScope: tenantId con formato inválido -> 403 incluso para superadmin', async () => {
    const db = await seededDb();
    const { app, env } = makeApp(db);
    const superRes = await login(app, env, 'super@demo.panditomedical.ai', 'DemoSuper2026!', '203.0.113.95');
    const cookie = sessionCookie(superRes);
    for (const bad of ['a%20b', '..%2Fetc', 'tenant%40evil']) {
      const res = await app.request(`/api/admin/ping?tenantId=${bad}`, { headers: { cookie } }, env);
      expect(res.status, bad).toBe(403);
    }
    const ok = await app.request('/api/admin/ping?tenantId=tenant-demo', { headers: { cookie } }, env);
    expect(ok.status).toBe(200);
  });

  it('verifyPassword: hash corrupto o viejo cuesta como el señuelo (sin oráculo de timing)', async () => {
    const oldHash = await hashPassword('ClaveVieja2026!', { iterations: 1000 });
    for (const stored of ['texto-corrupto', oldHash]) {
      const start = performance.now();
      await expect(verifyPassword('mala', stored)).resolves.toBe(false);
      // Relleno a 300000 iteraciones: muy por encima del retorno inmediato
      // (~0ms) que delataría cuenta existente con hash corrupto/viejo.
      expect(performance.now() - start).toBeGreaterThanOrEqual(5);
    }
    // El relleno no altera el resultado correcto con hash viejo.
    await expect(verifyPassword('ClaveVieja2026!', oldHash)).resolves.toBe(true);
  });

  it('auditoría: claves PII en español y email en valor benigno no se persisten', async () => {
    const db = new FakeD1();
    const d1 = db as unknown as D1Database;
    await audit(d1, {
      action: 'auth.login_failed',
      metadata: {
        correo: 'victima@example.com',
        celular: '4620000001',
        paciente_nombre: 'Paciente Ficticia',
        notas: 'texto clínico',
        diagnostico: 'reservado',
        curp: 'XXXX000000XXXXXX00',
        nested: { whatsapp: '4620000002', otp: '123456' },
        reason: 'fallo para victima@example.com desde consola',
        bucket: 'ip_email',
      },
    });
    const metadata = String(db.auditLog[0].metadata);
    for (const pii of [
      'victima@example.com',
      '4620000001',
      '4620000002',
      'Paciente Ficticia',
      'texto clínico',
      'reservado',
      'XXXX000000XXXXXX00',
      '123456',
    ]) {
      expect(metadata, pii).not.toContain(pii);
    }
    expect(metadata).toContain('[redactado]');
    expect(metadata).toContain('"bucket":"ip_email"');
  });

  it('rate limit: Retry-After con tope ante window_start futuro corrupto', async () => {
    const db = new FakeD1();
    const d1 = db as unknown as D1Database;
    const key = 'login:203.0.113.99:x@example';
    db.rateLimits.set(await sha256hex(key), {
      key,
      count: 10,
      window_start: new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString(),
    });
    const result = await checkRateLimit(d1, key, 10, 900);
    expect(result.allowed).toBe(false);
    expect(result.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(result.retryAfterSeconds).toBeLessThanOrEqual(900);
  });

  it('TOTP: secreto gigante no verifica ni genera', async () => {
    await expect(verifyTotp('A'.repeat(600), '123456')).resolves.toBe(false);
    await expect(generateTotp('A'.repeat(600))).rejects.toThrow();
  });
});

describe('cierre residuales: longitud mínima, limpieza de sesiones, rate limit logout', () => {
  it('hashPassword exige 12+ al crear; seed demo cumple; legada corta sigue verificando y entrando', async () => {
    await expect(hashPassword('corta-2026!'.slice(0, 11))).rejects.toThrow();
    await expect(hashPassword('doce-caract!')).resolves.toMatch(/^pbkdf2\$300000\$/);
    // Contraseñas del seed demo (14/14/15): la política no las rompe.
    for (const demo of ['DemoAdmin2026!', 'DemoSuper2026!', 'DemoDoctor2026!']) {
      const stored = await hashPassword(demo, { iterations: 1000 });
      await expect(verifyPassword(demo, stored)).resolves.toBe(true);
    }
    // Cuenta legada con contraseña corta y hash viejo: verify y login
    // siguen pasando (la política es solo al crear); el rehash se omite
    // best-effort y el hash guardado queda como estaba.
    const salt = randomBytes(16);
    const legacyHash = `pbkdf2$1000$${salt.toString('base64')}$${pbkdf2Sync('corta2026', salt, 1000, 32, 'sha256').toString('base64')}`;
    await expect(verifyPassword('corta2026', legacyHash)).resolves.toBe(true);
    const db = await seededDb();
    db.users.push({
      id: 'user-legado',
      tenant_id: 'tenant-demo',
      email: 'legado@clinica.example',
      password_hash: legacyHash,
      role: 'receptionist',
      is_active: 1,
      mfa_enabled: 0,
    });
    const { app, env } = makeApp(db);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const res = await login(app, env, 'legado@clinica.example', 'corta2026', '203.0.113.120');
      expect(res.status).toBe(200);
      const me = await app.request('/api/auth/me', { headers: { cookie: sessionCookie(res) } }, env);
      expect(me.status).toBe(200);
    } finally {
      spy.mockRestore();
    }
    expect(db.users.find((u) => u.id === 'user-legado')?.password_hash).toBe(legacyHash);
  });

  it('limpieza oportunista al login: borra expiradas/revocadas acotada, conserva vivas y corruptas', async () => {
    const db = await seededDb();
    const past = new Date(Date.now() - 60_000).toISOString();
    const future = new Date(Date.now() + 60_000).toISOString();
    const put = (key: string, row: Row) =>
      db.sessions.set(key, { id: `id-${key}`, user_id: 'user-real', token_hash: key, ...row });
    put('expirada', { expires_at: past, revoked_at: null });
    put('revocada', { expires_at: future, revoked_at: past });
    put('viva', { expires_at: future, revoked_at: null });
    put('corrupta', { expires_at: 'no-es-fecha', revoked_at: null });
    const { app, env } = makeApp(db);
    const res = await login(app, env, 'admin@clinica.example', 'ClaveReal2026!', '203.0.113.121');
    expect(res.status).toBe(200);
    expect(db.lastCleanupSql).toContain('LIMIT ?');
    expect(db.lastCleanupSql).toContain('datetime(expires_at)');
    expect(db.sessions.has('expirada')).toBe(false);
    expect(db.sessions.has('revocada')).toBe(false);
    expect(db.sessions.has('viva')).toBe(true);
    expect(db.sessions.has('corrupta')).toBe(true);
    // La sesión recién creada sobrevive a su propia limpieza.
    const token = sessionCookie(res).split('=')[1];
    expect(db.sessions.has(await sha256hex(token))).toBe(true);

    // Acotada: 150 expiradas, un login borra como máximo 100.
    for (let i = 0; i < 150; i++) put(`vieja-${i}`, { expires_at: past, revoked_at: null });
    const again = await login(app, env, 'admin@clinica.example', 'ClaveReal2026!', '203.0.113.122');
    expect(again.status).toBe(200);
    const remaining = [...db.sessions.keys()].filter((k) => k.startsWith('vieja-'));
    expect(remaining).toHaveLength(50);
  });

  it('limpieza que falla no tumba el login (best-effort)', async () => {
    const db = await seededDb();
    db.failCleanup = true;
    const { app, env } = makeApp(db);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const res = await login(app, env, 'admin@clinica.example', 'ClaveReal2026!', '203.0.113.123');
      expect(res.status).toBe(200);
      const me = await app.request('/api/auth/me', { headers: { cookie: sessionCookie(res) } }, env);
      expect(me.status).toBe(200);
    } finally {
      spy.mockRestore();
    }
  });

  it('rate limit logout: 30 en 15 min por IP ok, el 31 -> 429 + Retry-After y cookie limpia', async () => {
    const db = await seededDb();
    const { app, env } = makeApp(db);
    const logout = (ip: string) =>
      app.request(
        '/api/auth/logout',
        { method: 'POST', headers: { 'cf-connecting-ip': ip, cookie: '__Host-pm_session=token-invalido-pero-largo' } },
        env,
      );
    for (let i = 0; i < 30; i++) {
      expect((await logout('198.51.100.50')).status).toBe(200);
    }
    const limited = await logout('198.51.100.50');
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    await expect(limited.json()).resolves.toMatchObject({ code: 'rate_limited' });
    // Aun limitado, la cookie se limpia: nadie queda con sesión puesta.
    const cleared = limited.headers.get('set-cookie') ?? '';
    expect(cleared).toContain('pm_session=');
    expect(cleared).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);
    // Otra IP no hereda el límite; /me no se limita (401 normal sin sesión).
    expect((await logout('198.51.100.51')).status).toBe(200);
    for (let i = 0; i < 35; i++) {
      const me = await app.request(
        '/api/auth/me',
        { headers: { 'cf-connecting-ip': '198.51.100.50' } },
        env,
      );
      expect(me.status).toBe(401);
    }
  });
});

describe('cierre re-auditoría: auditoría sin PII por claves cortas, clave-email ni email_hash falso', () => {
  it('name/tel/mail/movil/domicilio/apellido/contacto, email como clave y email_hash no-hash no se persisten', async () => {
    const db = new FakeD1();
    const d1 = db as unknown as D1Database;
    await audit(d1, {
      // Teléfono y CURP como "ids": PII, no ids opacos.
      tenantId: '4620000001',
      userId: 'user-1',
      action: 'auth.login_failed',
      entityType: 'user',
      entityId: 'XXXX000000HXXXXX00',
      metadata: {
        name: 'Paciente Ficticia',
        apellido: 'Ficticio',
        tel: '4620000003',
        mail: 'victima2',
        movil: '4620000004',
        domicilio: 'Calle Ficticia 123',
        contacto: '4620000005',
        'victima@example.com': 'como-clave',
        // email_hash solo persiste si es un SHA-256 hex real.
        email_hash: '4620000006-no-es-hash',
        reason: 'curp XXXX000000HXXXXX00 tel +52 462 000 0001 o (462) 000-0002',
        nested: { name: 'Anidada Ficticia', email_hash: 'tampoco-es-hash' },
        // Legítimo: debe sobrevivir (nss acotado no mata notificationsScheduled).
        bucket: 'ip_email',
        actor_role: 'clinic_admin',
        notificationsScheduled: 3,
        conversationId: '123e4567-e89b-12d3-a456-426614174000',
        fecha: '2026-12-07T22:18:35.640Z',
      },
    });
    const row = db.auditLog[0];
    expect(row.tenant_id).toBeNull();
    expect(row.entity_id).toBeNull();
    const metadata = String(row.metadata);
    for (const pii of [
      'Paciente Ficticia',
      'Ficticio',
      '4620000001',
      '4620000003',
      '4620000004',
      '4620000005',
      '4620000006',
      'victima2',
      'victima@example.com',
      'Calle Ficticia 123',
      'XXXX000000HXXXXX00',
      '462 000 0001',
      '000-0002',
      'Anidada Ficticia',
      'tampoco-es-hash',
    ]) {
      expect(metadata, pii).not.toContain(pii);
    }
    expect(metadata).toContain('[redactado]');
    expect(metadata).toContain('"bucket":"ip_email"');
    expect(metadata).toContain('"actor_role":"clinic_admin"');
    expect(metadata).toContain('"notificationsScheduled":3');
    expect(metadata).toContain('"conversationId":"123e4567-e89b-12d3-a456-426614174000"');
    expect(metadata).toContain('"fecha":"2026-12-07T22:18:35.640Z"');

    // email_hash real (SHA-256 hex) sí persiste: es la única excepción.
    await audit(d1, {
      action: 'auth.login_failed',
      metadata: { email_hash: await sha256hex('victima@example.com') },
    });
    expect(String(db.auditLog[1].metadata)).toContain('"email_hash"');
    expect(String(db.auditLog[1].metadata)).not.toContain('victima@example.com');
  });
});

describe('segunda re-auditoría lib/auth: env no-string, auditoría, clientIp, revocación única', () => {
  it('guard demo: tipos no-string en env no abren demo; DEMO_MODE=false booleano sí apaga', () => {
    const demo = 'admin@demo.panditomedical.ai';
    // Positiva solo con string exacto: boolean/number/objeto no cuentan.
    expect(isDemoAccessBlocked({ DEMO_MODE: true }, demo)).toBe(true);
    expect(isDemoAccessBlocked({ DEMO_MODE: 1 }, demo)).toBe(true);
    expect(isDemoAccessBlocked({ APP_ENV: { toString: () => 'demo' } }, demo)).toBe(true);
    expect(isDemoAccessBlocked({ APP_ENV: 'demo', DEMO_MODE: 'true' }, demo)).toBe(false);
    // Negativa gana también en booleano: apagar la demo es fail-closed.
    expect(isDemoAccessBlocked({ APP_ENV: 'demo', DEMO_MODE: false }, demo)).toBe(true);
    expect(isDemoAccessBlocked({ DEMO_MODE: true }, 'admin@clinica.example')).toBe(false);
    // Punto raíz FQDN no escapa del guard; subdominio no es cuenta demo.
    expect(isDemoAccountEmail('admin@demo.panditomedical.ai.')).toBe(true);
    expect(isDemoAccountEmail('admin@sub.demo.panditomedical.ai')).toBe(false);
  });

  it('auditoría: clave/session/clabe/ip/síntomas y valores MX (2-4-4, RFC, CLABE, tarjeta, bearer) no se persisten', async () => {
    const db = new FakeD1();
    const d1 = db as unknown as D1Database;
    await audit(d1, {
      tenantId: 'a'.repeat(64),
      userId: 'user-1',
      action: 'auth.login_failed',
      entityType: 'user',
      entityId: 'XXXX010101XX1',
      metadata: {
        clave: 'clave-secreta-ficticia',
        session_id: 'sesion-ficticia',
        auth_code: 'codigo-ficticio',
        codigo_verificacion: '123456',
        clabe: '002010077777777771',
        tarjeta: '4111111111111111',
        cuenta_bancaria: '0123456789',
        ip: '203.0.113.9',
        ubicacion: 'Calle Ficticia 123',
        sintomas: 'dolor ficticio',
        medicamento: 'medicamento ficticio',
        reason:
          'tel 55 1234 5678 y +52 55 9876 5432, rfc XXXX010101XX1, ' +
          'clabe 002010077777777771, tarjeta 4111 1111 1111 1111, ' +
          'correo victima@interno, Bearer token-ficticio-largo, ' +
          'url https://usuario:secreto@host.example/x, token=supersecreto123',
        detalle: 'b'.repeat(43),
        conteo: 4778811965,
        bucket: 'ip_email',
        amountCents: 120000,
        conversationId: '123e4567-e89b-12d3-a456-426614174000',
        fecha: '2026-12-07T22:18:35.640Z',
      },
    });
    const row = db.auditLog[0];
    expect(row.tenant_id).toBeNull();
    expect(row.entity_id).toBeNull();
    const metadata = String(row.metadata);
    for (const pii of [
      'clave-secreta-ficticia',
      'sesion-ficticia',
      'codigo-ficticio',
      '002010077777777771',
      '4111111111111111',
      '4111 1111',
      '0123456789',
      '203.0.113.9',
      'Calle Ficticia 123',
      'dolor ficticio',
      'medicamento ficticio',
      '55 1234 5678',
      '55 9876 5432',
      'XXXX010101XX1',
      'victima@interno',
      'token-ficticio-largo',
      'usuario:secreto',
      'supersecreto123',
      'b'.repeat(43),
      '4778811965',
    ]) {
      expect(metadata, pii).not.toContain(pii);
    }
    expect(metadata).toContain('[redactado]');
    expect(metadata).toContain('"bucket":"ip_email"');
    expect(metadata).toContain('"amountCents":120000');
    expect(metadata).toContain('"conversationId":"123e4567-e89b-12d3-a456-426614174000"');
    expect(metadata).toContain('"fecha":"2026-12-07T22:18:35.640Z"');
  });

  it('clientIp: IPv4 estricta e IPv6 canónica (grafías equivalentes, misma cubeta)', () => {
    const req = (ip: string) =>
      new Request('http://localhost/', { headers: { 'cf-connecting-ip': ip } });
    expect(clientIp(req('203.0.113.10'))).toBe('203.0.113.10');
    expect(clientIp(req('999.1.1.1'))).toBe('unknown');
    expect(clientIp(req('010.0.0.1'))).toBe('unknown');
    expect(clientIp(req('1.2.3'))).toBe('unknown');
    expect(clientIp(req('::::'))).toBe('unknown');
    expect(clientIp(req('1::2::3'))).toBe('unknown');
    expect(clientIp(req('2001:0DB8:0000:0000:0000:0000:0000:0001'))).toBe('2001:db8::1');
    expect(clientIp(req('::ffff:203.0.113.10'))).toBe(clientIp(req('::ffff:cb00:710a')));
    expect(clientIp(req('::ffff:203.0.113.10'))).not.toBe('unknown');
  });

  it('revocación de sesión MFA inválido: audita una sola vez y un DELETE que falla no inunda audit_logs', async () => {
    const db = new FakeD1();
    const d1 = db as unknown as D1Database;
    db.users = [
      {
        id: 'user-mfa',
        tenant_id: 'tenant-demo',
        email: 'mfa@clinica.example',
        role: 'clinic_admin',
        is_active: 1,
        mfa_enabled: 2,
      },
    ];
    const putSession = async () => {
      const token = generateSessionToken();
      const tokenHash = await hashSessionToken(token);
      db.sessions.set(tokenHash, {
        id: 'session-1',
        user_id: 'user-mfa',
        token_hash: tokenHash,
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        revoked_at: null,
      });
      return token;
    };
    const token = await putSession();
    expect(await getSessionUser(d1, token)).toBeNull();
    expect(db.auditLog.filter((a) => a.action === 'auth.session_revoked_mfa')).toHaveLength(1);
    // Segunda presentación: la fila ya no existe, no se re-audita.
    expect(await getSessionUser(d1, token)).toBeNull();
    expect(db.auditLog.filter((a) => a.action === 'auth.session_revoked_mfa')).toHaveLength(1);

    // Con el DELETE caído, reintentar la cookie no genera auditoría.
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      db.failSessionDelete = true;
      const token2 = await putSession();
      expect(await getSessionUser(d1, token2)).toBeNull();
      expect(await getSessionUser(d1, token2)).toBeNull();
      expect(db.auditLog.filter((a) => a.action === 'auth.session_revoked_mfa')).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('totpUri: cuenta/emisor acotados y sin controles', () => {
    const secret = base32Encode(new Uint8Array(20).fill(7));
    expect(totpUri(secret, 'admin@clinica.example')).toContain('otpauth://totp/');
    expect(() => totpUri(secret, 'a'.repeat(257))).toThrow();
    expect(() => totpUri(secret, 'admin@clinica.example', 'Emisor\nFalso')).toThrow();
  });

  it('jsonError: ApiError con status no-error cae a 500 genérico sin ecoar el mensaje', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const app = new Hono<AppEnv>();
      app.get('/bad', (c) => jsonError(c, new ApiError(200, 'mensaje que no debe salir', 'x')));
      app.get('/ok', (c) => jsonError(c, new ApiError(403, 'Sin permiso', 'forbidden')));
      const bad = await app.request('/bad');
      expect(bad.status).toBe(500);
      expect(await bad.text()).not.toContain('mensaje que no debe salir');
      const ok = await app.request('/ok');
      expect(ok.status).toBe(403);
      await expect(ok.json()).resolves.toEqual({ error: 'Sin permiso', code: 'forbidden' });
    } finally {
      spy.mockRestore();
    }
  });
});

describe('frente E: cuenta propia, sesiones, picker, RBAC, idle, PBKDF2 300k', () => {
  it('PBKDF2: 300000 totales en bloques ≤100000 (tope Workers), dummy alineado', async () => {
    expect(PBKDF2_ITERATIONS).toBe(300_000);
    expect(PBKDF2_MAX_BLOCK_ITERATIONS).toBe(100_000);
    expect(parsePasswordHash(DUMMY_PASSWORD_HASH)?.iterations).toBe(PBKDF2_ITERATIONS);
    const stored = await hashPassword('ClaveNueva2026!');
    expect(parsePasswordHash(stored)?.iterations).toBe(300_000);
    expect(needsRehash(stored)).toBe(false);
    await expect(verifyPassword('ClaveNueva2026!', stored)).resolves.toBe(true);
  }, 30_000);

  it('PBKDF2 compatibilidad: hash viejo de 100000 (seed) verifica y pide rehash', async () => {
    const legacy = seedHash('DemoAdmin2026!');
    expect(parsePasswordHash(legacy)?.iterations).toBe(100_000);
    expect(needsRehash(legacy)).toBe(true);
    await expect(verifyPassword('DemoAdmin2026!', legacy)).resolves.toBe(true);
    await expect(verifyPassword('otra-clave-2026!', legacy)).resolves.toBe(false);
  }, 30_000);

  it('change-password: exige actual, rota sesión, revoca las demás, vieja deja de servir', async () => {
    const db = await seededDb();
    const { app, env } = makeApp(db);
    const login1 = await login(app, env, 'admin@clinica.example', 'ClaveReal2026!', '203.0.113.201');
    const cookie1 = sessionCookie(login1);
    const login2 = await login(app, env, 'admin@clinica.example', 'ClaveReal2026!', '203.0.113.202');
    const cookie2 = sessionCookie(login2);
    const change = (cookie: string, body: unknown) =>
      app.request('/api/auth/change-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify(body),
      }, env);

    const wrong = await change(cookie1, { currentPassword: 'no-es-esta-2026!', newPassword: 'ClaveNueva2026!' });
    expect(wrong.status).toBe(401);
    expect((await wrong.json() as Row).code).toBe('current_password_invalid');
    const short = await change(cookie1, { currentPassword: 'ClaveReal2026!', newPassword: 'corta' });
    expect(short.status).toBe(400);
    const same = await change(cookie1, { currentPassword: 'ClaveReal2026!', newPassword: 'ClaveReal2026!' });
    expect(same.status).toBe(400);

    const ok = await change(cookie1, { currentPassword: 'ClaveReal2026!', newPassword: 'ClaveNueva2026!' });
    expect(ok.status).toBe(200);
    expect((await ok.json() as Row).otherSessionsRevoked).toBe(1);
    const cookieNueva = sessionCookie(ok);
    expect(cookieNueva).not.toBe(cookie1);
    // Sesión anterior de este navegador y la del otro dispositivo: muertas.
    expect((await app.request('/api/auth/me', { headers: { cookie: cookie1 } }, env)).status).toBe(401);
    expect((await app.request('/api/auth/me', { headers: { cookie: cookie2 } }, env)).status).toBe(401);
    const me = await app.request('/api/auth/me', { headers: { cookie: cookieNueva } }, env);
    expect(me.status).toBe(200);
    const meBody = await me.json() as Row;
    // MFA honesto: no disponible, no activado, sin simular enrolamiento.
    expect((meBody.security as Row).mfaAvailable).toBe(false);
    expect((meBody.security as Row).mfaEnabled).toBe(false);
    expect((meBody.security as Row).idleTimeoutSeconds).toBe(SESSION_IDLE_SECONDS);
    expect(db.auditLog.some((a) => a.action === 'auth.account_updated')).toBe(true);
    // La vieja ya no entra; la nueva sí.
    expect((await login(app, env, 'admin@clinica.example', 'ClaveReal2026!', '203.0.113.203')).status).toBe(401);
    expect((await login(app, env, 'admin@clinica.example', 'ClaveNueva2026!', '203.0.113.204')).status).toBe(200);
  }, 60_000);

  it('change-password: sin sesión 401 y cuenta demo bloqueada (candado)', async () => {
    const db = await seededDb();
    const { app, env } = makeApp(db);
    const anon = await app.request('/api/auth/change-password', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'x'.repeat(12), newPassword: 'ClaveNueva2026!' }),
    }, env);
    expect(anon.status).toBe(401);
    const demo = await login(app, env, 'admin@demo.panditomedical.ai', 'DemoAdmin2026!', '203.0.113.205');
    const res = await app.request('/api/auth/change-password', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: sessionCookie(demo) },
      body: JSON.stringify({ currentPassword: 'DemoAdmin2026!', newPassword: 'ClaveNueva2026!' }),
    }, env);
    expect(res.status).toBe(403);
    expect((await res.json() as Row).code).toBe('demo_password_readonly');
  }, 30_000);

  it('sesiones propias: listar sin token_hash, revocar otras, ajena 404, actual limpia cookie', async () => {
    const db = await seededDb();
    const { app, env } = makeApp(db);
    const cookie1 = sessionCookie(await login(app, env, 'admin@clinica.example', 'ClaveReal2026!', '203.0.113.211'));
    const cookie2 = sessionCookie(await login(app, env, 'admin@clinica.example', 'ClaveReal2026!', '203.0.113.212'));
    // Sesión de OTRA cuenta: no debe listarse ni poder revocarse.
    db.sessions.set('hash-ajeno', {
      id: 'sesion-ajena', user_id: 'user-mfa', token_hash: 'hash-ajeno',
      expires_at: new Date(Date.now() + 86400_000).toISOString(),
      created_at: new Date().toISOString(), last_seen_at: new Date().toISOString(),
    });

    const list = await app.request('/api/auth/sessions', { headers: { cookie: cookie1 } }, env);
    expect(list.status).toBe(200);
    const text = await list.text();
    expect(text).not.toContain('token_hash');
    expect(text).not.toContain('hash-ajeno');
    const body = JSON.parse(text) as Row;
    const sessions = body.sessions as Row[];
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((s) => s.current)).toHaveLength(1);
    expect((body.mfa as Row).available).toBe(false);
    expect(body.idleTimeoutSeconds).toBe(SESSION_IDLE_SECONDS);

    const ajena = await app.request('/api/auth/sessions/sesion-ajena', {
      method: 'DELETE', headers: { cookie: cookie1 },
    }, env);
    expect(ajena.status).toBe(404);
    expect(db.sessions.has('hash-ajeno')).toBe(true);

    const others = await app.request('/api/auth/sessions/revoke-others', {
      method: 'POST', headers: { cookie: cookie1 },
    }, env);
    expect(others.status).toBe(200);
    expect((await others.json() as Row).revoked).toBe(1);
    expect((await app.request('/api/auth/me', { headers: { cookie: cookie2 } }, env)).status).toBe(401);
    expect((await app.request('/api/auth/me', { headers: { cookie: cookie1 } }, env)).status).toBe(200);
    expect(db.sessions.has('hash-ajeno')).toBe(true);

    const currentId = String(sessions.find((s) => s.current)?.id);
    const del = await app.request(`/api/auth/sessions/${currentId}`, {
      method: 'DELETE', headers: { cookie: cookie1 },
    }, env);
    expect(del.status).toBe(200);
    expect((await del.json() as Row).current).toBe(true);
    expect(del.headers.get('set-cookie') ?? '').toContain('__Host-pm_session=');
    expect((await app.request('/api/auth/me', { headers: { cookie: cookie1 } }, env)).status).toBe(401);
  }, 60_000);

  it('tenants: solo superadmin lista consultorios para el picker', async () => {
    const db = await seededDb();
    const { app, env } = makeApp(db);
    const sup = sessionCookie(await login(app, env, 'super@demo.panditomedical.ai', 'DemoSuper2026!', '203.0.113.221'));
    const res = await app.request('/api/auth/tenants', { headers: { cookie: sup } }, env);
    expect(res.status).toBe(200);
    const body = await res.json() as Row;
    const ids = (body.tenants as Row[]).map((t) => t.id);
    expect(ids).toContain('tenant-demo');
    expect(ids).toContain('tenant-real');
    expect((body.tenants as Row[]).find((t) => t.id === 'tenant-demo')?.isDemo).toBe(true);

    const admin = sessionCookie(await login(app, env, 'admin@clinica.example', 'ClaveReal2026!', '203.0.113.222'));
    expect((await app.request('/api/auth/tenants', { headers: { cookie: admin } }, env)).status).toBe(403);
    expect((await app.request('/api/auth/tenants', {}, env)).status).toBe(401);
  }, 60_000);

  it('RBAC mínimo: doctor/recepción fuera de finanzas/integraciones/usuarios/settings', () => {
    for (const role of ['doctor', 'receptionist'] as const) {
      for (const path of [
        '/api/admin/finance/summary', '/api/admin/integrations',
        '/api/admin/integrations/deepseek/test', '/api/admin/users',
        '/api/admin/users/123', '/api/admin/settings/site',
        '/api/admin/automations', '/api/admin/ai-settings',
        '/api/admin/knowledge-base', '/api/admin/patients/export.csv',
      ]) {
        expect(rbacDenies(role, 'GET', path), `${role} ${path}`).toBe(true);
      }
      // Su trabajo diario no se bloquea aquí.
      expect(rbacDenies(role, 'GET', '/api/admin/appointments')).toBe(false);
      expect(rbacDenies(role, 'GET', '/api/admin/dashboard')).toBe(false);
      expect(rbacDenies(role, 'GET', '/api/auth/sessions')).toBe(false);
    }
    // Pagos: recepción registra, no lista; doctor ni registra.
    expect(rbacDenies('receptionist', 'POST', '/api/admin/payments')).toBe(false);
    expect(rbacDenies('receptionist', 'GET', '/api/admin/payments')).toBe(true);
    expect(rbacDenies('doctor', 'POST', '/api/admin/payments')).toBe(true);
    // Admin y superadmin pasan; variantes cosméticas no esquivan.
    expect(rbacDenies('clinic_admin', 'GET', '/api/admin/finance/summary')).toBe(false);
    expect(rbacDenies('superadmin', 'GET', '/api/admin/users')).toBe(false);
    expect(rbacDenies('doctor', 'GET', '/api/admin//finance/summary/')).toBe(true);
    expect(rbacDenies('doctor', 'GET', '/api/admin/%66inance/summary')).toBe(true);
  });

  it('RBAC en requireAuth: recepción recibe 403 en finanzas aunque la ruta no pida rol', async () => {
    const db = await seededDb();
    db.users.push({
      id: 'user-recep-real', tenant_id: 'tenant-demo', email: 'recepcion@clinica.example',
      password_hash: await hashPassword('ClaveRecep2026!', { iterations: 1000 }),
      role: 'receptionist', is_active: 1, mfa_enabled: 0,
    });
    const app = new Hono<AppEnv>();
    app.route('/api/auth', authRouter);
    // Ruta admin SIN requireRole a propósito: la barrera es requireAuth.
    app.get('/api/admin/finance/summary', requireAuth, tenantScope, (c) => c.json({ ok: true }));
    app.get('/api/admin/appointments', requireAuth, tenantScope, (c) => c.json({ ok: true }));
    const { env } = makeApp(db);
    const cookie = sessionCookie(await login(app, env, 'recepcion@clinica.example', 'ClaveRecep2026!', '203.0.113.231'));
    expect((await app.request('/api/admin/finance/summary', { headers: { cookie } }, env)).status).toBe(403);
    expect((await app.request('/api/admin/appointments', { headers: { cookie } }, env)).status).toBe(200);
  }, 60_000);

  it('idle timeout: sin actividad mayor al idle revoca; legada sin last_seen recibe gracia y toque', async () => {
    const db = await seededDb();
    const { app, env } = makeApp(db);
    const cookie = sessionCookie(await login(app, env, 'admin@clinica.example', 'ClaveReal2026!', '203.0.113.241'));
    const row = [...db.sessions.values()].find((s) => s.user_id === 'user-real')!;
    // Legada: last_seen_at NULL -> entra y queda tocada.
    row.last_seen_at = null;
    expect((await app.request('/api/auth/me', { headers: { cookie } }, env)).status).toBe(200);
    expect(typeof row.last_seen_at).toBe('string');
    // Toque acotado: actividad reciente no reescribe.
    const reciente = new Date(Date.now() - 60_000).toISOString();
    row.last_seen_at = reciente;
    expect((await app.request('/api/auth/me', { headers: { cookie } }, env)).status).toBe(200);
    expect(row.last_seen_at).toBe(reciente);
    // Inactividad mayor al idle: revoca, borra y audita.
    row.last_seen_at = new Date(Date.now() - (SESSION_IDLE_SECONDS + 60) * 1000).toISOString();
    expect((await app.request('/api/auth/me', { headers: { cookie } }, env)).status).toBe(401);
    expect([...db.sessions.values()].some((s) => s.user_id === 'user-real')).toBe(false);
    expect(db.auditLog.some((a) => a.action === 'auth.session_revoked_idle')).toBe(true);
  }, 60_000);

  it('sesión de 30 días: TTL y cookie al login, renovación deslizante al usarla', async () => {
    const db = await seededDb();
    const { app, env } = makeApp(db);
    const loginRes = await login(app, env, 'admin@clinica.example', 'ClaveReal2026!', '203.0.113.251');
    const cookie = sessionCookie(loginRes);
    // La cookie nace con Max-Age del TTL completo (30 días).
    expect(loginRes.headers.get('set-cookie') ?? '').toContain(`Max-Age=${SESSION_TTL_SECONDS}`);
    const row = [...db.sessions.values()].find((s) => s.user_id === 'user-real')!;
    const ttlMs = Date.parse(String(row.expires_at)) - Date.parse(String(row.created_at));
    expect(ttlMs).toBeGreaterThan((SESSION_TTL_SECONDS - 120) * 1000);
    expect(ttlMs).toBeLessThanOrEqual(SESSION_TTL_SECONDS * 1000);
    // Recién nacida no se renueva: queda casi todo el TTL.
    expect((await app.request('/api/auth/me', { headers: { cookie } }, env)).status).toBe(200);
    // A media vida (queda menos del umbral) y con el toque ya vencido,
    // usarla la extiende al TTL completo y reemite la cookie.
    row.expires_at = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
    row.last_seen_at = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const me = await app.request('/api/auth/me', { headers: { cookie } }, env);
    expect(me.status).toBe(200);
    const remaining = Date.parse(String(row.expires_at)) - Date.now();
    expect(remaining).toBeGreaterThan((SESSION_TTL_SECONDS - 300) * 1000);
    expect(me.headers.get('set-cookie') ?? '').toContain(`Max-Age=${SESSION_TTL_SECONDS}`);
    // Y sigue siendo revocable: logout la mata igual que antes.
    const out = await app.request('/api/auth/logout', {
      method: 'POST', headers: { cookie },
    }, env);
    expect(out.status).toBe(200);
    expect((await app.request('/api/auth/me', { headers: { cookie } }, env)).status).toBe(401);
  }, 60_000);
});
