/**
 * Setup único del primer superadmin real (worker/routes/admin-setup.ts).
 * SQLite real con las migraciones del repo, sin red ni secretos reales:
 * el token y las contraseñas de aquí son de prueba.
 *
 * Contrato probado:
 * - Inerte (404 genérico) sin secreto, con secreto débil o si ya existe
 *   un usuario real no-demo; las cuentas demo no bloquean.
 * - Token solo por header o campo POST; en URL se rechaza.
 * - Crea exactamente el superadmin fijo con hash PBKDF2 existente,
 *   auditoría atómica sin secretos/PII, y después queda inerte.
 * - Carrera de dos POST válidos: un solo admin.
 * - La cuenta creada entra por el login normal ya fuera de demo,
 *   mientras la cuenta demo queda bloqueada.
 */
import { Hono } from 'hono';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requireSameOrigin } from '../worker/auth/middleware';
import { verifyPassword } from '../worker/auth/password';
import { sha256hex } from '../worker/lib/db';
import { __clearMemoryRateLimits } from '../worker/lib/ratelimit';
import type { AppEnv, Env } from '../worker/lib/types';
import { ADMIN_SETUP_EMAIL, ADMIN_SETUP_FULL_NAME } from '../worker/routes/admin-setup';
import { authRouter } from '../worker/routes/auth';

// Hash PBKDF2 a 300000 iteraciones + login de verificación: ver auth.test.ts.
vi.setConfig({ testTimeout: 30_000 });

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const HOST = 'https://app.example';
const SETUP_TOKEN = 'codigo-instalacion-prueba-'.repeat(2); // 54 chars, ficticio
const OWNER_PASSWORD = 'ClaveDueno2026!segura';

type Row = Record<string, unknown>;

function normalizeBind(v: unknown): string | number | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number' || typeof v === 'string') return v;
  return String(v);
}

class SqliteStmt {
  binds: (string | number | null)[] = [];
  constructor(
    private db: DatabaseSync,
    private sql: string,
  ) {}
  bind(...args: unknown[]) {
    this.binds = args.map(normalizeBind);
    return this;
  }
  private get returnsRows(): boolean {
    return /^\s*(SELECT|PRAGMA|WITH)\b/i.test(this.sql) || /\bRETURNING\b/i.test(this.sql);
  }
  execSync(): { rows: Row[]; changes: number } {
    const stmt = this.db.prepare(this.sql);
    if (this.returnsRows) {
      return { rows: (stmt.all(...this.binds) as Row[]).map((r) => ({ ...r })), changes: 0 };
    }
    return { rows: [], changes: Number(stmt.run(...this.binds).changes) };
  }
  async first<T>(): Promise<T | null> {
    return (this.execSync().rows[0] as T) ?? null;
  }
  async all<T>(): Promise<{ results: T[]; success: true; meta: { changes: number } }> {
    const { rows, changes } = this.execSync();
    return { results: rows as T[], success: true, meta: { changes } };
  }
  async run(): Promise<{ success: true; meta: { changes: number; last_row_id: number } }> {
    return { success: true, meta: { changes: this.execSync().changes, last_row_id: 0 } };
  }
}

class SqliteD1 {
  readonly raw: DatabaseSync;
  constructor() {
    this.raw = new DatabaseSync(':memory:');
    this.raw.exec('PRAGMA foreign_keys = ON;');
    for (const file of ['migrations/0001_init.sql', 'migrations/0002_fixes.sql']) {
      this.raw.exec(read(file));
    }
    this.insert(
      `INSERT INTO tenants (id, slug, name, status, timezone, is_demo)
       VALUES ('tenant-demo', 'demo', 'Ginecología Integral Gto', 'active', 'America/Mexico_City', 1)`,
    );
    // Cuentas demo del seed (hash ficticio: aquí no se verifica su login
    // salvo en la prueba de salida de demo, que siembra hash real).
    this.insertUser('user-demo-admin', 'tenant-demo', 'admin@demo.panditomedical.ai', 'clinic_admin');
    this.insertUser('user-demo-super', null, 'super@demo.panditomedical.ai', 'superadmin');
    this.insertUser('user-demo-doctor', 'tenant-demo', 'doctor@demo.panditomedical.ai', 'doctor');
  }
  insertUser(id: string, tenantId: string | null, email: string, role: string, hash = 'pbkdf2$1$sal$hash') {
    this.insert(
      `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role)
       VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      tenantId,
      email,
      hash,
      id,
      role,
    );
  }
  prepare(sql: string) {
    return new SqliteStmt(this.raw, sql);
  }
  async batch(stmts: SqliteStmt[]): Promise<unknown[]> {
    this.raw.exec('BEGIN');
    try {
      const out = stmts.map((s) => {
        const { rows, changes } = s.execSync();
        return { results: rows, success: true, meta: { changes } };
      });
      this.raw.exec('COMMIT');
      return out;
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    }
  }
  async exec(sql: string) {
    this.raw.exec(sql);
    return { count: 0, duration: 0 };
  }
  query(sql: string, ...binds: unknown[]): Row[] {
    return (this.raw.prepare(sql).all(...binds.map(normalizeBind)) as Row[]).map((r) => ({ ...r }));
  }
  one(sql: string, ...binds: unknown[]): Row | null {
    return this.query(sql, ...binds)[0] ?? null;
  }
  insert(sql: string, ...binds: unknown[]) {
    this.raw.prepare(sql).run(...binds.map(normalizeBind));
  }
}

function makeWorld(envOverrides: Partial<Env> = {}) {
  const db = new SqliteD1();
  const app = new Hono<AppEnv>();
  // Mismo montaje que worker/index.ts para esta superficie.
  app.use('/api/auth/*', requireSameOrigin);
  app.route('/api/auth', authRouter);
  const env = {
    DB: db as unknown as D1Database,
    APP_ENV: 'demo',
    DEMO_MODE: 'true',
    TIMEZONE: 'America/Mexico_City',
    ADMIN_SETUP_TOKEN: SETUP_TOKEN,
    ...envOverrides,
  } as Env;
  return { db, app, env };
}

function getPage(app: Hono<AppEnv>, env: Env, path = '/api/auth/setup-admin') {
  return app.request(`${HOST}${path}`, {}, env);
}

function postForm(
  app: Hono<AppEnv>,
  env: Env,
  fields: Record<string, string>,
  opts: { ip?: string; origin?: string; path?: string } = {},
) {
  return app.request(
    `${HOST}${opts.path ?? '/api/auth/setup-admin'}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: opts.origin ?? HOST,
        'cf-connecting-ip': opts.ip ?? '203.0.113.10',
      },
      body: new URLSearchParams(fields).toString(),
    },
    env,
  );
}

function postJson(
  app: Hono<AppEnv>,
  env: Env,
  body: Record<string, unknown>,
  opts: { ip?: string; tokenHeader?: string } = {},
) {
  return app.request(
    `${HOST}/api/auth/setup-admin`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: HOST,
        'cf-connecting-ip': opts.ip ?? '203.0.113.10',
        ...(opts.tokenHeader ? { 'x-admin-setup-token': opts.tokenHeader } : {}),
      },
      body: JSON.stringify(body),
    },
    env,
  );
}

const validForm = {
  setup_token: SETUP_TOKEN,
  password: OWNER_PASSWORD,
  password_confirmation: OWNER_PASSWORD,
};

function ownerRow(db: SqliteD1): Row | null {
  return db.one('SELECT * FROM users WHERE lower(email) = ?', ADMIN_SETUP_EMAIL);
}

beforeEach(() => {
  __clearMemoryRateLimits();
});

describe('setup admin: inerte sin secreto o con usuario real', () => {
  it('sin ADMIN_SETUP_TOKEN: GET y POST 404 genérico, nada se crea', async () => {
    const { db, app, env } = makeWorld({ ADMIN_SETUP_TOKEN: undefined });
    const page = await getPage(app, env);
    expect(page.status).toBe(404);
    expect(await page.json()).toEqual({ error: 'Ruta no encontrada', code: 'not_found' });
    const post = await postForm(app, env, validForm);
    expect(post.status).toBe(404);
    expect(ownerRow(db)).toBeNull();
  });

  it.each([
    ['corto', 'corto-123'],
    ['con espacios', `${'a'.repeat(20)} ${'b'.repeat(20)}`],
    ['vacío', ''],
  ])('secreto débil (%s): inerte 404', async (_label, token) => {
    const { db, app, env } = makeWorld({ ADMIN_SETUP_TOKEN: token });
    expect((await getPage(app, env)).status).toBe(404);
    expect((await postForm(app, env, { ...validForm, setup_token: token })).status).toBe(404);
    expect(ownerRow(db)).toBeNull();
  });

  it('con un usuario real no-demo previo: inerte aunque el token sea correcto', async () => {
    const { db, app, env } = makeWorld();
    db.insertUser('user-real', 'tenant-demo', 'admin@clinica.example', 'clinic_admin');
    expect((await getPage(app, env)).status).toBe(404);
    expect((await postForm(app, env, validForm)).status).toBe(404);
    expect(ownerRow(db)).toBeNull();
  });

  it('email demo disfrazado cuenta como real: inerte fail-closed', async () => {
    const { db, app, env } = makeWorld();
    db.insertUser('user-disfraz', 'tenant-demo', 'x@demo.panditomedical.ai.', 'clinic_admin');
    expect((await getPage(app, env)).status).toBe(404);
    expect(ownerRow(db)).toBeNull();
  });
});

describe('setup admin: página y validaciones', () => {
  it('solo cuentas demo: página 200 con formulario, cabeceras cerradas y sin token', async () => {
    const { app, env } = makeWorld();
    const res = await getPage(app, env);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    const html = await res.text();
    expect(html).toContain('action="/api/auth/setup-admin"');
    expect(html).toMatch(/<input[^>]*name="setup_token"[^>]*value=""[^>]*>/);
    expect(html).toContain('name="password"');
    expect(html).toContain('name="password_confirmation"');
    expect(html).toContain('autocomplete="new-password"');
    expect(html).toContain(ADMIN_SETUP_EMAIL);
    expect(html).not.toContain(SETUP_TOKEN);
  });

  it('token en URL se rechaza en GET y POST sin crear nada', async () => {
    const { db, app, env } = makeWorld();
    const page = await getPage(app, env, `/api/auth/setup-admin?token=${SETUP_TOKEN}`);
    expect(page.status).toBe(400);
    const post = await postForm(app, env, validForm, {
      path: `/api/auth/setup-admin?setup_token=${SETUP_TOKEN}`,
    });
    expect(post.status).toBe(400);
    expect(ownerRow(db)).toBeNull();
  });

  it('token incorrecto: 401, sin usuario, auditoría sin secretos', async () => {
    const { db, app, env } = makeWorld();
    const res = await postForm(app, env, { ...validForm, setup_token: 'token-equivocado-'.repeat(3) });
    expect(res.status).toBe(401);
    expect(ownerRow(db)).toBeNull();
    const audit = db.one("SELECT * FROM audit_logs WHERE action = 'auth.admin_setup_failed'");
    expect(audit).not.toBeNull();
    const serialized = JSON.stringify(audit);
    expect(serialized).not.toContain(SETUP_TOKEN);
    expect(serialized).not.toContain(OWNER_PASSWORD);
    expect(serialized).not.toContain(ADMIN_SETUP_EMAIL);
    expect(audit?.ip_hash).toBe(await sha256hex('203.0.113.10'));
  });

  it('POST con token vacío: 401 sin crear usuario', async () => {
    const { db, app, env } = makeWorld();
    const res = await postForm(app, env, { ...validForm, setup_token: '' });
    expect(res.status).toBe(401);
    expect(ownerRow(db)).toBeNull();
  });

  it.each([
    ['corta', { password: 'corta-2026!', password_confirmation: 'corta-2026!' }],
    ['confirmación distinta', { password: OWNER_PASSWORD, password_confirmation: 'OtraClave2026!x' }],
    ['igual al token', { password: SETUP_TOKEN, password_confirmation: SETUP_TOKEN }],
    ['igual al correo', { password: ADMIN_SETUP_EMAIL, password_confirmation: ADMIN_SETUP_EMAIL }],
    ['demasiado larga', { password: 'a'.repeat(257), password_confirmation: 'a'.repeat(257) }],
  ])('contraseña inválida (%s): 400 sin crear', async (_label, fields) => {
    const { db, app, env } = makeWorld();
    const res = await postForm(app, env, { setup_token: SETUP_TOKEN, ...fields });
    expect(res.status).toBe(400);
    expect(ownerRow(db)).toBeNull();
  });

  it('POST con Origin null (Chrome + no-referrer): el token protege y crea', async () => {
    const { db, app, env } = makeWorld();
    const res = await postForm(app, env, validForm, { origin: 'null' });
    expect(res.status).toBe(201);
    expect(ownerRow(db)).not.toBeNull();
  });

  it('POST cross-origin sin token válido: 401, nada se crea', async () => {
    const { db, app, env } = makeWorld();
    const res = await postForm(
      app,
      env,
      { ...validForm, setup_token: 'token-equivocado-'.repeat(3) },
      { origin: 'https://evil.example' },
    );
    expect(res.status).toBe(401);
    expect(ownerRow(db)).toBeNull();
  });

  it('la exención CSRF es solo la ruta exacta: con slash final sigue 403', async () => {
    const { db, app, env } = makeWorld();
    const res = await postForm(app, env, validForm, {
      origin: 'null',
      path: '/api/auth/setup-admin/',
    });
    expect(res.status).toBe(403);
    expect(ownerRow(db)).toBeNull();
  });

  it('rate limit: el intento 6 por IP responde 429', async () => {
    const { app, env } = makeWorld();
    let last: Response | undefined;
    for (let i = 0; i < 6; i++) {
      last = await postForm(
        app,
        env,
        { ...validForm, setup_token: 'token-equivocado-'.repeat(3) },
        { ip: '198.51.100.9' },
      );
    }
    expect(last?.status).toBe(429);
    expect(Number(last?.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});

describe('setup admin: creación única', () => {
  it('formulario válido: crea superadmin fijo, hash verifica, auditoría atómica, luego inerte', async () => {
    const { db, app, env } = makeWorld();
    const res = await postForm(app, env, validForm);
    expect(res.status).toBe(201);
    const html = await res.text();
    expect(html).toContain('tu acceso de dueño quedó creado');
    expect(html).not.toContain(SETUP_TOKEN);
    expect(html).not.toContain(OWNER_PASSWORD);

    const owner = ownerRow(db);
    expect(owner).not.toBeNull();
    expect(owner?.tenant_id).toBeNull();
    expect(owner?.full_name).toBe(ADMIN_SETUP_FULL_NAME);
    expect(owner?.role).toBe('superadmin');
    expect(owner?.is_active).toBe(1);
    expect(owner?.mfa_enabled).toBe(0);
    expect(owner?.mfa_secret).toBeNull();
    expect(String(owner?.password_hash)).toMatch(/^pbkdf2\$300000\$/);
    await expect(verifyPassword(OWNER_PASSWORD, String(owner?.password_hash))).resolves.toBe(true);
    await expect(verifyPassword('otra-clave-2026!', String(owner?.password_hash))).resolves.toBe(false);

    const audit = db.one("SELECT * FROM audit_logs WHERE action = 'auth.admin_setup_completed'");
    expect(audit?.user_id).toBe(owner?.id);
    expect(audit?.entity_id).toBe(owner?.id);
    expect(audit?.tenant_id).toBeNull();
    expect(JSON.parse(String(audit?.metadata_json))).toEqual({
      source: 'admin_setup',
      role: 'superadmin',
    });
    expect(audit?.ip_hash).toBe(await sha256hex('203.0.113.10'));

    // Inerte después, aunque el secreto siga cargado: ni página ni
    // segundo POST, y la contraseña ganadora no se pisa.
    expect((await getPage(app, env)).status).toBe(404);
    const again = await postForm(
      app,
      env,
      { ...validForm, password: 'SegundaClave2026!', password_confirmation: 'SegundaClave2026!' },
      { ip: '203.0.113.11' },
    );
    expect(again.status).toBe(404);
    expect(db.query('SELECT id FROM users WHERE lower(email) = ?', ADMIN_SETUP_EMAIL)).toHaveLength(1);
    await expect(
      verifyPassword(OWNER_PASSWORD, String(ownerRow(db)?.password_hash)),
    ).resolves.toBe(true);
  });

  it('JSON con token por header: 201 JSON sin sesión ni secretos', async () => {
    const { db, app, env } = makeWorld();
    const res = await postJson(
      app,
      env,
      { password: OWNER_PASSWORD, passwordConfirmation: OWNER_PASSWORD },
      { tokenHeader: SETUP_TOKEN },
    );
    expect(res.status).toBe(201);
    expect(res.headers.get('set-cookie')).toBeNull();
    const body = await res.json();
    expect(body).toEqual({ ok: true, user: { email: ADMIN_SETUP_EMAIL, role: 'superadmin' } });
    expect(JSON.stringify(body)).not.toContain(SETUP_TOKEN);
    expect(ownerRow(db)).not.toBeNull();
  });

  it('JSON con token en campo setupToken: 201', async () => {
    const { db, app, env } = makeWorld();
    const res = await postJson(app, env, {
      setupToken: SETUP_TOKEN,
      password: OWNER_PASSWORD,
      passwordConfirmation: OWNER_PASSWORD,
    });
    expect(res.status).toBe(201);
    expect(ownerRow(db)).not.toBeNull();
  });

  it('header y campo con tokens distintos: 400 sin crear', async () => {
    const { db, app, env } = makeWorld();
    const res = await postJson(
      app,
      env,
      {
        setupToken: 'otro-token-distinto-'.repeat(2),
        password: OWNER_PASSWORD,
        passwordConfirmation: OWNER_PASSWORD,
      },
      { tokenHeader: SETUP_TOKEN },
    );
    expect(res.status).toBe(400);
    expect(ownerRow(db)).toBeNull();
  });

  it('carrera de dos POST válidos: un solo superadmin y una auditoría', async () => {
    const { db, app, env } = makeWorld();
    const [a, b] = await Promise.all([
      postForm(app, env, validForm, { ip: '203.0.113.20' }),
      postForm(
        app,
        env,
        { ...validForm, password: 'SegundaClave2026!', password_confirmation: 'SegundaClave2026!' },
        { ip: '203.0.113.21' },
      ),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 404]);
    expect(db.query('SELECT id FROM users WHERE lower(email) = ?', ADMIN_SETUP_EMAIL)).toHaveLength(1);
    expect(
      db.query("SELECT id FROM audit_logs WHERE action = 'auth.admin_setup_completed'"),
    ).toHaveLength(1);
  });

  it('la cuenta creada entra fuera de demo; la demo queda bloqueada', async () => {
    const { db, app, env } = makeWorld();
    // Hash real para la cuenta demo: su bloqueo fuera de demo debe ser
    // por el guard, no por contraseña incorrecta.
    const { hashPassword } = await import('../worker/auth/password');
    db.insert(
      'UPDATE users SET password_hash = ? WHERE email = ?',
      await hashPassword('DemoAdmin2026!', { iterations: 1000 }),
      'admin@demo.panditomedical.ai',
    );
    expect((await postForm(app, env, validForm)).status).toBe(201);

    // Salida de demo: mismo Worker/D1, entorno producción.
    env.APP_ENV = 'production';
    env.DEMO_MODE = 'false';

    const login = (email: string, password: string, ip: string) =>
      app.request(
        `${HOST}/api/auth/login`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: HOST, 'cf-connecting-ip': ip },
          body: JSON.stringify({ email, password }),
        },
        env,
      );

    const ownerLogin = await login(ADMIN_SETUP_EMAIL, OWNER_PASSWORD, '203.0.113.30');
    expect(ownerLogin.status).toBe(200);
    await expect(ownerLogin.json()).resolves.toMatchObject({
      user: { email: ADMIN_SETUP_EMAIL, role: 'superadmin', tenantId: null },
    });

    const demoLogin = await login('admin@demo.panditomedical.ai', 'DemoAdmin2026!', '203.0.113.31');
    expect(demoLogin.status).toBe(401);
  });
});
