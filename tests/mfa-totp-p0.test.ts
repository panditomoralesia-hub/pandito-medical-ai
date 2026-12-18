/**
 * MFA TOTP P0: enrolamiento opcional por cuenta, secreto cifrado,
 * login paso 2 con challenge, anti-replay y revocación de sesiones.
 * Sin datos reales; D1 falso mínimo con las consultas de auth/MFA.
 */
import { Hono } from 'hono';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { encryptTotpSecret } from '../worker/auth/mfa';
import { hashPassword } from '../worker/auth/password';
import { generateTotp } from '../worker/auth/totp';
import type { AppEnv, Env } from '../worker/lib/types';
import { authRouter } from '../worker/routes/auth';

vi.setConfig({ testTimeout: 60_000 });

type Row = Record<string, unknown>;
const PASSWORD = 'ClaveMfa2026!';
const TOKEN_KEY = 'clave-cifrado-mfa-prueba-0123456789abcdef';

class FakeD1 {
  users: Row[] = [];
  sessions = new Map<string, Row>();
  auditLog: Row[] = [];
  rateLimits = new Map<string, Row>();

  prepare(sql: string) {
    const db = this;
    const statement = {
      bind(...args: unknown[]) {
        return {
          async first<T>(): Promise<T | null> {
            if (sql.includes('INSERT INTO rate_limits')) {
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
            if (sql.includes('FROM sessions')) {
              const session = db.sessions.get(String(args[0]));
              if (!session) return null;
              const user = db.users.find((u) => u.id === session.user_id);
              if (!user) return null;
              return {
                ...user,
                __session_expires_at: session.expires_at,
                __session_revoked_at: session.revoked_at ?? null,
                __session_last_seen_at: session.last_seen_at ?? null,
              } as T;
            }
            if (sql.includes('FROM users WHERE lower(email)')) {
              const found = db.users.find(
                (u) => String(u.email).toLowerCase() === String(args[0]).toLowerCase(),
              );
              if (!found) return null;
              const cols = sql
                .slice(sql.indexOf('SELECT') + 'SELECT'.length, sql.indexOf('FROM'))
                .split(',')
                .map((col) => col.trim());
              return Object.fromEntries(cols.map((col) => [col, found[col]])) as T;
            }
            if (sql.includes('FROM users WHERE id = ?')) {
              const found = db.users.find((u) => u.id === String(args[0]));
              if (!found) return null;
              return {
                ...found,
                mfa_secret_present: found.mfa_secret ? 1 : 0,
              } as T;
            }
            throw new Error(`FakeD1.first sin soporte: ${sql}`);
          },
          async all<T>(): Promise<{ results: T[] }> {
            if (sql.includes('FROM sessions') && sql.includes('user_id = ?')) {
              const rows = [...db.sessions.values()]
                .filter(
                  (r) =>
                    r.user_id === String(args[0]) &&
                    !r.revoked_at &&
                    Date.parse(String(r.expires_at)) > Date.now(),
                )
                .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
              return { results: rows as T[] };
            }
            throw new Error(`FakeD1.all sin soporte: ${sql}`);
          },
          async run(): Promise<{ success: true; meta: { changes: number } }> {
            const done = (changes: number) => ({ success: true as const, meta: { changes } });
            if (sql.includes('INSERT INTO sessions')) {
              const [id, user_id, token_hash, expires_at, created_at, last_seen_at] = args;
              db.sessions.set(String(token_hash), {
                id, user_id, token_hash, expires_at, created_at,
                last_seen_at: last_seen_at ?? null, revoked_at: null,
              });
              return done(1);
            }
            if (sql.includes('DELETE FROM sessions') && sql.includes('LIMIT')) {
              const cutoffMs = Date.parse(String(args[0]));
              const limit = Number(args[1]);
              const dead = [...db.sessions.entries()]
                .filter(([, s]) => {
                  if (s.revoked_at) return true;
                  const expMs = Date.parse(String(s.expires_at));
                  return Number.isFinite(expMs) && expMs <= cutoffMs;
                })
                .slice(0, limit);
              for (const [key] of dead) db.sessions.delete(key);
              return done(dead.length);
            }
            if (sql.includes('DELETE FROM sessions WHERE user_id = ?')) {
              let changes = 0;
              for (const [key, r] of [...db.sessions.entries()]) {
                if (r.user_id === String(args[0]) && key !== String(args[1])) {
                  db.sessions.delete(key);
                  changes += 1;
                }
              }
              return done(changes);
            }
            if (sql.includes('UPDATE sessions SET last_seen_at')) {
              const row = db.sessions.get(String(args[1]));
              if (row && !row.revoked_at) row.last_seen_at = args[0];
              return done(row ? 1 : 0);
            }
            if (sql.includes('DELETE FROM sessions')) {
              return done(db.sessions.delete(String(args[0])) ? 1 : 0);
            }
            if (sql.includes('INSERT INTO audit_logs')) {
              const [id, tenant_id, user_id, action, entity_type, entity_id, metadata] = args;
              db.auditLog.push({ id, tenant_id, user_id, action, entity_type, entity_id, metadata });
              return done(1);
            }
            if (sql.includes('DELETE FROM rate_limits')) {
              return done(db.rateLimits.delete(String(args[0])) ? 1 : 0);
            }
            if (sql.includes('UPDATE users SET mfa_secret = ?')) {
              const [encrypted, , userId, passwordHash, previousSecret] = args;
              const user = db.users.find((u) => u.id === userId);
              const currentSecret = typeof user?.mfa_secret === 'string' ? user.mfa_secret : null;
              if (!user || user.password_hash !== passwordHash || currentSecret !== previousSecret) {
                return done(0);
              }
              user.mfa_secret = encrypted;
              user.mfa_enabled = 0;
              return done(1);
            }
            if (sql.includes('UPDATE users SET mfa_enabled = 1')) {
              const [, userId, passwordHash, secret] = args;
              const user = db.users.find((u) => u.id === userId);
              if (!user || user.password_hash !== passwordHash || user.mfa_secret !== secret) {
                return done(0);
              }
              user.mfa_enabled = 1;
              return done(1);
            }
            if (sql.includes('UPDATE users SET mfa_secret = NULL')) {
              const [, userId, passwordHash, secret] = args;
              const user = db.users.find((u) => u.id === userId);
              if (!user || user.password_hash !== passwordHash || user.mfa_secret !== secret) {
                return done(0);
              }
              user.mfa_secret = null;
              user.mfa_enabled = 0;
              return done(1);
            }
            if (sql.includes('UPDATE users SET password_hash')) {
              const conFecha = sql.includes('updated_at');
              const userId = conFecha ? args[2] : args[1];
              const oldHash = conFecha ? args[3] : args[2];
              const user = db.users.find((u) => u.id === userId);
              if (user && user.password_hash === oldHash) {
                user.password_hash = args[0];
                return done(1);
              }
              return done(0);
            }
            throw new Error(`FakeD1.run sin soporte: ${sql}`);
          },
        };
      },
      all<T>() { return statement.bind().all<T>(); },
      first<T>() { return statement.bind().first<T>(); },
      run() { return statement.bind().run(); },
    };
    return statement;
  }
}

let passwordHash = '';
beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
});

function makeWorld(envOverrides: Partial<Env> = {}) {
  const db = new FakeD1();
  db.users = [
    {
      id: 'user-admin', tenant_id: 'tenant-real', email: 'admin@clinica.example',
      password_hash: passwordHash, role: 'clinic_admin', is_active: 1,
      mfa_secret: null, mfa_enabled: 0,
    },
    {
      id: 'user-sin-mfa', tenant_id: 'tenant-real', email: 'recepcion@clinica.example',
      password_hash: passwordHash, role: 'receptionist', is_active: 1,
      mfa_secret: null, mfa_enabled: 0,
    },
    {
      id: 'user-demo', tenant_id: 'tenant-demo', email: 'admin@demo.panditomedical.ai',
      password_hash: passwordHash, role: 'clinic_admin', is_active: 1,
      mfa_secret: null, mfa_enabled: 0,
    },
  ];
  const app = new Hono<AppEnv>();
  app.route('/api/auth', authRouter);
  const env = {
    DB: db as unknown as D1Database,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    TOKEN_ENCRYPTION_KEY: TOKEN_KEY,
    ...envOverrides,
  } as Env;
  return { db, app, env };
}

let ipSeq = 10;
function nextIp(): string {
  ipSeq += 1;
  return `203.0.113.${ipSeq}`;
}

async function post(
  world: ReturnType<typeof makeWorld>,
  path: string,
  body: unknown,
  cookie?: string,
): Promise<Response> {
  return world.app.request(
    path,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'cf-connecting-ip': nextIp(),
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    },
    world.env,
  );
}

async function get(
  world: ReturnType<typeof makeWorld>,
  path: string,
  cookie: string,
): Promise<Response> {
  return world.app.request(path, { headers: { cookie } }, world.env);
}

function sessionCookie(res: Response): string {
  const match = (res.headers.get('set-cookie') ?? '').match(/__Host-pm_session=([^;]+)/);
  if (!match) throw new Error('Sin cookie de sesión');
  return `__Host-pm_session=${match[1]}`;
}

function hasSessionCookie(res: Response): boolean {
  return /__Host-pm_session=[A-Za-z0-9_-]{20,}/.test(res.headers.get('set-cookie') ?? '');
}

async function login(world: ReturnType<typeof makeWorld>, email = 'admin@clinica.example') {
  return post(world, '/api/auth/login', { email, password: PASSWORD });
}

/** Enrola y confirma MFA; devuelve secreto y cookie vigente tras rotar. */
async function enroll(world: ReturnType<typeof makeWorld>, cookie: string) {
  const setup = await post(world, '/api/auth/mfa/setup', { password: PASSWORD }, cookie);
  expect(setup.status).toBe(200);
  const setupBody = (await setup.json()) as Row;
  const secret = String(setupBody.secret);
  const code = await generateTotp(secret);
  const confirm = await post(
    world, '/api/auth/mfa/confirm', { password: PASSWORD, code }, cookie,
  );
  expect(confirm.status).toBe(200);
  return { secret, code, cookie: sessionCookie(confirm), confirm };
}

async function wrongCode(secret: string): Promise<string> {
  const now = Date.now();
  const valid = new Set(
    await Promise.all([-30_000, 0, 30_000].map((d) => generateTotp(secret, { atMs: now + d }))),
  );
  for (const candidate of ['000000', '111111', '222222', '333333', '444444', '555555']) {
    if (!valid.has(candidate)) return candidate;
  }
  throw new Error('sin código inválido');
}

describe('MFA TOTP P0', () => {
  it('cuenta sin MFA entra como siempre; reporte: opcional, no obligatorio', async () => {
    const world = makeWorld();
    const res = await login(world, 'recepcion@clinica.example');
    expect(res.status).toBe(200);
    const cookie = sessionCookie(res);

    const me = await get(world, '/api/auth/me', cookie);
    const meBody = (await me.json()) as Row;
    expect(meBody.security).toMatchObject({
      mfaEnabled: false,
      mfaAvailable: true,
      mfaRequired: false,
      mfaEnrollmentEnabled: true,
      mfaPendingEnrollment: false,
    });
    const sessions = await get(world, '/api/auth/sessions', cookie);
    expect(((await sessions.json()) as Row).mfa).toMatchObject({
      enabled: false, available: true, required: false,
      enrollmentEnabled: true, pendingEnrollment: false,
    });
    const status = await get(world, '/api/auth/mfa', cookie);
    expect(((await status.json()) as Row).mfa).toMatchObject({ enabled: false, required: false });
  });

  it('setup exige contraseña, guarda secreto CIFRADO pendiente y no bloquea el login', async () => {
    const world = makeWorld();
    const cookie = sessionCookie(await login(world));

    const anon = await post(world, '/api/auth/mfa/setup', { password: PASSWORD });
    expect(anon.status).toBe(401);

    const wrong = await post(world, '/api/auth/mfa/setup', { password: 'mala-clave-2026!' }, cookie);
    expect(wrong.status).toBe(401);
    expect(((await wrong.json()) as Row).code).toBe('current_password_invalid');
    expect(world.db.users[0].mfa_secret).toBeNull();

    const setup = await post(world, '/api/auth/mfa/setup', { password: PASSWORD }, cookie);
    expect(setup.status).toBe(200);
    const body = (await setup.json()) as Row;
    const secret = String(body.secret);
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(String(body.otpauthUri)).toContain('otpauth://totp/');
    expect(String(body.otpauthUri)).toContain(secret);
    expect(body).toMatchObject({ enabled: false, pendingEnrollment: true });

    const stored = String(world.db.users[0].mfa_secret);
    expect(stored).toMatch(/^v1\./);
    expect(stored).not.toContain(secret);
    expect(world.db.users[0].mfa_enabled).toBe(0);

    // Pendiente de confirmar: el login sigue directo (sin paso 2).
    const again = await login(world);
    expect(again.status).toBe(200);
    expect(((await again.json()) as Row).user).toBeTruthy();

    const status = await get(world, '/api/auth/mfa', cookie);
    expect(((await status.json()) as Row).mfa).toMatchObject({
      enabled: false, pendingEnrollment: true, required: false,
    });
  });

  it('confirm con código activa, rota la sesión actual y revoca las demás', async () => {
    const world = makeWorld();
    const cookie1 = sessionCookie(await login(world));
    const cookie2 = sessionCookie(await login(world));

    const setup = await post(world, '/api/auth/mfa/setup', { password: PASSWORD }, cookie1);
    const secret = String(((await setup.json()) as Row).secret);

    const bad = await post(
      world, '/api/auth/mfa/confirm',
      { password: PASSWORD, code: await wrongCode(secret) }, cookie1,
    );
    expect(bad.status).toBe(401);
    expect(((await bad.json()) as Row).code).toBe('mfa_invalid');
    expect(world.db.users[0].mfa_enabled).toBe(0);

    const badPassword = await post(
      world, '/api/auth/mfa/confirm',
      { password: 'mala-clave-2026!', code: await generateTotp(secret) }, cookie1,
    );
    expect(badPassword.status).toBe(401);
    expect(world.db.users[0].mfa_enabled).toBe(0);

    const confirm = await post(
      world, '/api/auth/mfa/confirm',
      { password: PASSWORD, code: await generateTotp(secret) }, cookie1,
    );
    expect(confirm.status).toBe(200);
    expect((await confirm.json()) as Row).toMatchObject({ ok: true, enabled: true, otherSessionsRevoked: 1 });
    expect(world.db.users[0].mfa_enabled).toBe(1);

    const cookieNueva = sessionCookie(confirm);
    expect(cookieNueva).not.toBe(cookie1);
    expect((await get(world, '/api/auth/me', cookie1)).status).toBe(401);
    expect((await get(world, '/api/auth/me', cookie2)).status).toBe(401);
    const me = await get(world, '/api/auth/me', cookieNueva);
    expect(me.status).toBe(200);
    expect(((await me.json()) as Row).security).toMatchObject({
      mfaEnabled: true, mfaPendingEnrollment: false, mfaRequired: false,
    });
    expect(world.db.auditLog.some((a) => a.action === 'auth.mfa_enabled')).toBe(true);

    // Ya activado: setup no rota el secreto en silencio.
    const again = await post(world, '/api/auth/mfa/setup', { password: PASSWORD }, cookieNueva);
    expect(again.status).toBe(409);
    expect(((await again.json()) as Row).code).toBe('mfa_already_enabled');
  });

  it('login paso 2: challenge sin sesión, código válido entra, replay no', async () => {
    const world = makeWorld();
    const cookie = sessionCookie(await login(world));
    const { secret } = await enroll(world, cookie);

    // Contraseña incorrecta: 401 genérico, sin challenge que revele MFA.
    const wrongPassword = await post(world, '/api/auth/login', {
      email: 'admin@clinica.example', password: 'mala-clave-2026!',
    });
    expect(wrongPassword.status).toBe(401);
    expect(((await wrongPassword.json()) as Row).code).toBe('invalid_credentials');
    expect(hasSessionCookie(wrongPassword)).toBe(false);

    // Contraseña correcta: paso 2, todavía sin sesión.
    const step1 = await login(world);
    expect(step1.status).toBe(200);
    const step1Body = (await step1.json()) as Row;
    expect(step1Body).toMatchObject({ mfaRequired: true, expiresInSeconds: 300 });
    expect(step1Body.user).toBeUndefined();
    expect(hasSessionCookie(step1)).toBe(false);
    const challenge = String(step1Body.challenge);

    const bad = await post(world, '/api/auth/login/mfa', {
      challenge, code: await wrongCode(secret),
    });
    expect(bad.status).toBe(401);
    expect(((await bad.json()) as Row).code).toBe('mfa_invalid');
    expect(hasSessionCookie(bad)).toBe(false);

    const code = await generateTotp(secret);
    const step2 = await post(world, '/api/auth/login/mfa', { challenge, code });
    expect(step2.status).toBe(200);
    expect(((await step2.json()) as Row).user).toMatchObject({ email: 'admin@clinica.example' });
    const cookieNueva = sessionCookie(step2);
    expect((await get(world, '/api/auth/me', cookieNueva)).status).toBe(200);

    // Replay del mismo challenge+código: no abre otra sesión.
    const replay = await post(world, '/api/auth/login/mfa', { challenge, code });
    expect(replay.status).toBe(401);
    expect(hasSessionCookie(replay)).toBe(false);

    // Replay del código en login de un paso: tampoco.
    const oneShotReplay = await post(world, '/api/auth/login', {
      email: 'admin@clinica.example', password: PASSWORD, mfaCode: code,
    });
    expect(oneShotReplay.status).toBe(401);
    expect(((await oneShotReplay.json()) as Row).code).toBe('mfa_invalid');
    expect(hasSessionCookie(oneShotReplay)).toBe(false);
  });

  it('challenge manipulado o ligado a estado viejo no sirve', async () => {
    const world = makeWorld();
    const cookie = sessionCookie(await login(world));
    const { secret } = await enroll(world, cookie);
    const code = await generateTotp(secret);

    const step1 = await login(world);
    const challenge = String(((await step1.json()) as Row).challenge);
    // Manipular un carácter central: el último de base64url puede
    // caer en bits de relleno y decodificar a los mismos bytes.
    const mid = Math.floor(challenge.length / 2);
    const tampered = `${challenge.slice(0, mid)}${challenge[mid] === 'A' ? 'B' : 'A'}${challenge.slice(mid + 1)}`;
    const bad = await post(world, '/api/auth/login/mfa', { challenge: tampered, code });
    expect(bad.status).toBe(401);
    expect(((await bad.json()) as Row).code).toBe('mfa_challenge_invalid');

    // Si la contraseña cambia tras emitir el challenge, muere con ella.
    world.db.users[0].password_hash = await hashPassword('OtraClave2026!');
    const stale = await post(world, '/api/auth/login/mfa', { challenge, code });
    expect(stale.status).toBe(401);
    expect(((await stale.json()) as Row).code).toBe('mfa_challenge_invalid');
    expect(hasSessionCookie(stale)).toBe(false);
  });

  it('disable exige contraseña+código, borra secreto y revoca las demás sesiones', async () => {
    const world = makeWorld();
    const cookie = sessionCookie(await login(world));
    const enrolled = await enroll(world, cookie);

    // Segunda sesión legítima vía paso 2.
    const step1 = await login(world);
    const challenge = String(((await step1.json()) as Row).challenge);
    const step2 = await post(world, '/api/auth/login/mfa', {
      challenge, code: await generateTotp(enrolled.secret),
    });
    const cookie2 = sessionCookie(step2);

    const badPassword = await post(
      world, '/api/auth/mfa/disable',
      { password: 'mala-clave-2026!', code: await generateTotp(enrolled.secret) },
      enrolled.cookie,
    );
    expect(badPassword.status).toBe(401);
    const badCode = await post(
      world, '/api/auth/mfa/disable',
      { password: PASSWORD, code: await wrongCode(enrolled.secret) },
      enrolled.cookie,
    );
    expect(badCode.status).toBe(401);
    expect(world.db.users[0].mfa_enabled).toBe(1);

    const disable = await post(
      world, '/api/auth/mfa/disable',
      { password: PASSWORD, code: await generateTotp(enrolled.secret) },
      enrolled.cookie,
    );
    expect(disable.status).toBe(200);
    expect((await disable.json()) as Row).toMatchObject({ ok: true, enabled: false, otherSessionsRevoked: 1 });
    expect(world.db.users[0].mfa_enabled).toBe(0);
    expect(world.db.users[0].mfa_secret).toBeNull();

    const cookieNueva = sessionCookie(disable);
    expect((await get(world, '/api/auth/me', enrolled.cookie)).status).toBe(401);
    expect((await get(world, '/api/auth/me', cookie2)).status).toBe(401);
    expect((await get(world, '/api/auth/me', cookieNueva)).status).toBe(200);
    expect(world.db.auditLog.some((a) => a.action === 'auth.mfa_disabled')).toBe(true);

    // Sin MFA otra vez: login directo.
    const direct = await login(world);
    expect(direct.status).toBe(200);
    expect(((await direct.json()) as Row).user).toBeTruthy();
  });

  it('sin clave de cifrado: no se enrola en claro y quien no tiene MFA entra igual', async () => {
    const world = makeWorld({ TOKEN_ENCRYPTION_KEY: undefined });
    const cookie = sessionCookie(await login(world));
    const setup = await post(world, '/api/auth/mfa/setup', { password: PASSWORD }, cookie);
    expect(setup.status).toBe(503);
    expect(((await setup.json()) as Row).code).toBe('mfa_not_configured');
    expect(world.db.users[0].mfa_secret).toBeNull();

    const status = await get(world, '/api/auth/mfa', cookie);
    expect(((await status.json()) as Row).mfa).toMatchObject({
      enabled: false, available: false, required: false,
    });

    // MFA activado pero sin clave para descifrar: fail-closed, sin sesión.
    const withKey = makeWorld();
    world.db.users[0].mfa_secret = await encryptTotpSecret(
      withKey.env, 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
    );
    world.db.users[0].mfa_enabled = 1;
    const blocked = await login(world);
    expect(blocked.status).toBe(403);
    expect(((await blocked.json()) as Row).code).toBe('mfa_not_available');
    expect(hasSessionCookie(blocked)).toBe(false);
  });

  it('flag MFA_ENROLLMENT_ENABLED=false apaga enrolar, no el MFA ya activado ni el login sin MFA', async () => {
    const world = makeWorld();
    const cookie = sessionCookie(await login(world));
    const { secret, cookie: enrolledCookie } = await enroll(world, cookie);
    expect(enrolledCookie).toBeTruthy();

    const flagged = { ...world, env: { ...world.env, MFA_ENROLLMENT_ENABLED: 'false' } as Env };
    // Login paso 2 sigue operativo con el flag apagado.
    const step1 = await login(flagged);
    expect(step1.status).toBe(200);
    const challenge = String(((await step1.json()) as Row).challenge);
    const step2 = await post(flagged, '/api/auth/login/mfa', {
      challenge, code: await generateTotp(secret),
    });
    expect(step2.status).toBe(200);

    // Cuenta sin MFA entra directo y no puede enrolar con el flag apagado.
    const direct = await login(flagged, 'recepcion@clinica.example');
    expect(direct.status).toBe(200);
    const recepcionCookie = sessionCookie(direct);
    const setup = await post(flagged, '/api/auth/mfa/setup', { password: PASSWORD }, recepcionCookie);
    expect(setup.status).toBe(403);
    expect(((await setup.json()) as Row).code).toBe('mfa_enrollment_disabled');
    const status = await get(flagged, '/api/auth/mfa', recepcionCookie);
    expect(((await status.json()) as Row).mfa).toMatchObject({
      enabled: false, available: true, required: false, enrollmentEnabled: false,
    });
  });

  it('mfa_enabled inválido o activado sin secreto: fail-closed sin sesión', async () => {
    const world = makeWorld();
    world.db.users[0].mfa_enabled = 2;
    const invalid = await login(world);
    expect(invalid.status).toBe(403);
    expect(((await invalid.json()) as Row).code).toBe('mfa_not_available');
    expect(hasSessionCookie(invalid)).toBe(false);

    world.db.users[0].mfa_enabled = 1;
    world.db.users[0].mfa_secret = null;
    const missing = await login(world);
    expect(missing.status).toBe(403);
    expect(((await missing.json()) as Row).code).toBe('mfa_not_available');
    expect(hasSessionCookie(missing)).toBe(false);

    world.db.users[0].mfa_secret = 'v1.corrupto.corrupto';
    const corrupt = await login(world);
    expect(corrupt.status).toBe(403);
    expect(hasSessionCookie(corrupt)).toBe(false);
  });

  it('cuenta demo no enrola MFA ni en despliegue demo', async () => {
    const world = makeWorld({ APP_ENV: 'demo', DEMO_MODE: 'true' });
    const res = await login(world, 'admin@demo.panditomedical.ai');
    expect(res.status).toBe(200);
    const cookie = sessionCookie(res);
    const setup = await post(world, '/api/auth/mfa/setup', { password: PASSWORD }, cookie);
    expect(setup.status).toBe(403);
    expect(((await setup.json()) as Row).code).toBe('demo_mfa_readonly');
    expect(world.db.users[2].mfa_secret).toBeNull();
  });

  it('con MFA activado se puede cambiar la contraseña y el paso 2 sigue', async () => {
    const world = makeWorld();
    const cookie = sessionCookie(await login(world));
    const enrolled = await enroll(world, cookie);

    const change = await post(
      world, '/api/auth/change-password',
      { currentPassword: PASSWORD, newPassword: 'ClaveNueva2026!' },
      enrolled.cookie,
    );
    expect(change.status).toBe(200);

    const step1 = await post(world, '/api/auth/login', {
      email: 'admin@clinica.example', password: 'ClaveNueva2026!',
    });
    expect(step1.status).toBe(200);
    const body = (await step1.json()) as Row;
    expect(body.mfaRequired).toBe(true);
    const step2 = await post(world, '/api/auth/login/mfa', {
      challenge: String(body.challenge), code: await generateTotp(enrolled.secret),
    });
    expect(step2.status).toBe(200);
    expect(hasSessionCookie(step2)).toBe(true);
  });
});
