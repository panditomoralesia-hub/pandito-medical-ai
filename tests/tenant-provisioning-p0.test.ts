/**
 * Provisionador tenant P0 + ai-settings fail-closed.
 *
 * SQLite real con las migraciones del repo y sesiones reales, montando
 * adminRouter como worker/index.ts. Contrato probado:
 * - Solo superadmin crea consultorios (clinic_admin/doctor 403, sin
 *   sesión 401, ?tenantId= 400) y nada se crea en los rechazos.
 * - El alta es transaccional: tenant trial + clínica + doctor
 *   placeholder inactivo + servicio inactivo sin precio + horarios
 *   plantilla inactivos + settings genéricos + auditoría, en un batch;
 *   un fallo a mitad revierte todo.
 * - Nada se hereda del primer consultorio: sin su identidad, precios,
 *   teléfono ni oferta en ninguna fila sembrada; ai-settings nace
 *   enabled=false, sin mainOffer/assistantName y con rules propias
 *   (barrera contra el respaldo etapa 1 de deepseek.ts), y
 *   automations nace todo apagado.
 * - Slug validado (reservados incl. 'ginecologia', punycode, guiones)
 *   e idempotencia: misma clave+payload = replay created=false;
 *   slug ocupado por otra petición = 409 sin tocar lo existente.
 * - GET ai-settings fail-closed: enabled corrupto ("true") se anuncia
 *   false; PUT sin enabled apaga y preserva las rules genéricas sin
 *   resucitar mainOffer.
 */
import { Hono } from 'hono';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { requireSameOrigin } from '../worker/auth/middleware';
import { hashSessionToken } from '../worker/auth/session';
import { parseAiSettings } from '../worker/integrations/deepseek';
import type { AppEnv, Env } from '../worker/lib/types';
import { adminRouter } from '../worker/routes/admin';
import { provisionTenant } from '../worker/tenant-provisioning';

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const HOST = 'https://app.example';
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
    readonly sql: string,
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
  /** Si se pone, batch() truena al llegar a un statement con este texto. */
  failOnSqlIncludes: string | null = null;
  constructor() {
    this.raw = new DatabaseSync(':memory:');
    this.raw.exec('PRAGMA foreign_keys = ON;');
    for (const file of ['migrations/0001_init.sql', 'migrations/0002_fixes.sql']) {
      this.raw.exec(read(file));
    }
    // Primer consultorio existente: el alta no debe tocarlo ni heredarlo.
    this.insert(
      `INSERT INTO tenants (id, slug, name, status, timezone, is_demo)
       VALUES ('tenant-demo', 'demo', 'Ginecología Integral Gto', 'active', 'America/Mexico_City', 1)`,
    );
    this.insertUser('user-super', null, 'super@ejemplo.mx', 'superadmin');
    this.insertUser('user-admin-demo', 'tenant-demo', 'admin@ejemplo.mx', 'clinic_admin');
    this.insertUser('user-doctor-demo', 'tenant-demo', 'doctor@ejemplo.mx', 'doctor');
  }
  insertUser(id: string, tenantId: string | null, email: string, role: string) {
    this.insert(
      `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role)
       VALUES (?, ?, ?, 'pbkdf2$1$sal$hash-de-prueba', ?, ?)`,
      id, tenantId, email, id, role,
    );
  }
  prepare(sql: string) {
    return new SqliteStmt(this.raw, sql);
  }
  async batch(stmts: SqliteStmt[]): Promise<unknown[]> {
    this.raw.exec('BEGIN');
    try {
      const out = stmts.map((s) => {
        if (this.failOnSqlIncludes && s.sql.includes(this.failOnSqlIncludes)) {
          throw new Error('fallo inyectado de prueba');
        }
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

async function makeWorld() {
  const db = new SqliteD1();
  const cookies = new Map<string, string>();
  for (const [userId, tenantId] of [
    ['user-super', null],
    ['user-admin-demo', 'tenant-demo'],
    ['user-doctor-demo', 'tenant-demo'],
  ] as const) {
    const token = `token-${userId}-0123456789abcdef`;
    db.insert(
      `INSERT INTO sessions (id, user_id, tenant_id, token_hash, expires_at)
       VALUES (?, ?, ?, ?, ?)`,
      `session-${userId}`, userId, tenantId,
      await hashSessionToken(token),
      new Date(Date.now() + 3600000).toISOString(),
    );
    cookies.set(userId, `__Host-pm_session=${token}`);
  }
  const app = new Hono<AppEnv>();
  app.use('/api/admin/*', requireSameOrigin);
  app.route('/api/admin', adminRouter);
  const env = {
    DB: db as unknown as D1Database,
    APP_ENV: 'test',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
  } as unknown as Env;

  async function req(
    path: string,
    opts: { user?: string; method?: string; body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<Response> {
    const method = opts.method ?? 'GET';
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.user) headers.cookie = cookies.get(opts.user)!;
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (method !== 'GET') headers.origin = HOST;
    return app.request(
      `${HOST}${path}`,
      { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined },
      env,
    );
  }
  const create = (body: unknown, user = 'user-super', headers?: Record<string, string>) =>
    req('/api/admin/tenants', { user, method: 'POST', body, headers });
  return { db, req, create };
}

const VALID = {
  slug: 'clinica-nueva',
  name: 'Clínica Nueva Ejemplo',
  city: 'León',
  state: 'Gto.',
  idempotencyKey: 'alta-clinica-nueva-0001',
};

describe('provisionador tenant P0', () => {
  it('superadmin crea el consultorio completo y fail-closed en un batch', async () => {
    const { db, create } = await makeWorld();
    const res = await create(VALID);
    expect(res.status).toBe(201);
    const body = await res.json() as Row;
    expect(body.created).toBe(true);
    const tenant = body.tenant as Row;
    expect(tenant).toMatchObject({ slug: 'clinica-nueva', name: 'Clínica Nueva Ejemplo', status: 'trial', isDemo: false });
    expect(body.doctor).toMatchObject({ fullName: 'Por configurar', isActive: false, placeholder: true });
    expect(body.service).toMatchObject({ slug: 'consulta-general', isActive: false, priceCents: 0 });
    expect(body.provisioning).toMatchObject({ aiEnabled: false, automationsEnabled: false, serviceActive: false });

    const tid = String(tenant.id);
    expect(db.one('SELECT status, is_demo FROM tenants WHERE id = ?', tid))
      .toMatchObject({ status: 'trial', is_demo: 0 });
    expect(db.query('SELECT * FROM clinics WHERE tenant_id = ?', tid)).toHaveLength(1);
    expect(db.one('SELECT full_name, is_active FROM doctors WHERE tenant_id = ?', tid))
      .toMatchObject({ full_name: 'Por configurar', is_active: 0 });
    expect(db.one('SELECT price_cents, is_active, duration_minutes FROM services WHERE tenant_id = ?', tid))
      .toMatchObject({ price_cents: 0, is_active: 0, duration_minutes: 30 });
    const hours = db.query(
      'SELECT day_of_week, open_time, close_time, is_active FROM business_hours WHERE tenant_id = ? ORDER BY day_of_week', tid,
    );
    expect(hours).toHaveLength(5);
    expect(hours.every((h) => h.is_active === 0 && h.open_time === '09:00' && h.close_time === '17:00')).toBe(true);
    expect(hours.map((h) => h.day_of_week)).toEqual([1, 2, 3, 4, 5]);

    const settings = new Map(
      db.query('SELECT key, value, is_public FROM settings WHERE tenant_id = ?', tid)
        .map((r) => [String(r.key), r]),
    );
    expect([...settings.keys()].sort()).toEqual(
      ['ai-settings', 'automations', 'booking', 'faq', 'privacy', 'provisioning', 'site'],
    );
    expect(settings.get('site')?.is_public).toBe(1);
    expect(settings.get('ai-settings')?.is_public).toBe(0);
    expect(settings.get('provisioning')?.is_public).toBe(0);

    // ai-settings fail-closed: apagada, sin oferta ni identidad heredada,
    // con rules propias (parseAiSettings del motor las ve: el respaldo
    // etapa 1 de deepseek.ts no entra porque rules no está vacío).
    const ai = JSON.parse(String(settings.get('ai-settings')?.value)) as Row;
    expect(ai.enabled).toBe(false);
    expect(ai.canBook).toBe(false);
    expect(ai.canReschedule).toBe(false);
    expect('mainOffer' in ai).toBe(false);
    expect('assistantName' in ai).toBe(false);
    expect(String(ai.rules)).toContain('Clínica Nueva Ejemplo');
    const parsed = parseAiSettings(ai);
    expect(parsed?.enabled).toBe(false);
    expect(parsed?.mainOffer).toBeUndefined();
    expect(parsed?.rules).toBeTruthy();

    const automations = JSON.parse(String(settings.get('automations')?.value)) as Record<string, Row>;
    for (const rule of Object.values(automations)) {
      expect(rule).toMatchObject({ enabled: false, channels: [] });
    }

    // Nada del primer consultorio en ninguna fila sembrada.
    const seeded = JSON.stringify([
      db.query('SELECT * FROM tenants WHERE id = ?', tid),
      db.query('SELECT * FROM clinics WHERE tenant_id = ?', tid),
      db.query('SELECT * FROM doctors WHERE tenant_id = ?', tid),
      db.query('SELECT * FROM services WHERE tenant_id = ?', tid),
      db.query('SELECT value FROM settings WHERE tenant_id = ?', tid),
    ]);
    for (const heredado of ['Ginecolog', 'Blanca', 'Inés', 'Carranza', '956', '1200', '1,200', 'Papanicolaou', 'Plaza de la Paz']) {
      expect(seeded, `no debe heredar «${heredado}»`).not.toContain(heredado);
    }

    const audit = db.one(
      "SELECT action, entity_type, user_id, metadata_json FROM audit_logs WHERE tenant_id = ? AND action = 'tenant.provision'", tid,
    );
    expect(audit).toMatchObject({ entity_type: 'tenant', user_id: 'user-super' });
    expect(String(audit?.metadata_json)).toContain('clinica-nueva');
    expect(String(audit?.metadata_json)).not.toContain('Clínica Nueva');
  });

  it('con doctorName el doctor nace activo con su nombre, pero servicio e IA siguen apagados', async () => {
    const { db, create } = await makeWorld();
    const res = await create({
      ...VALID, slug: 'otra-clinica', doctorName: 'Dra. Ejemplo Ficticia',
      specialty: 'Medicina interna', email: 'contacto@otra.ejemplo.mx', phone: '477 000 0000',
      idempotencyKey: 'alta-otra-clinica-0001',
    });
    expect(res.status).toBe(201);
    const body = await res.json() as Row;
    expect(body.doctor).toMatchObject({ fullName: 'Dra. Ejemplo Ficticia', isActive: true, placeholder: false });
    const tid = String((body.tenant as Row).id);
    expect(db.one('SELECT is_active FROM services WHERE tenant_id = ?', tid)?.is_active).toBe(0);
    const site = JSON.parse(String(db.one(
      "SELECT value FROM settings WHERE tenant_id = ? AND key = 'site'", tid,
    )?.value)) as Row;
    expect(site).toMatchObject({
      doctorName: 'Dra. Ejemplo Ficticia', email: 'contacto@otra.ejemplo.mx',
      phone: '477 000 0000', whatsapp: '', doctorPhotoUrl: '', messengerUrl: '',
    });
  });

  it('solo superadmin: clinic_admin y doctor 403, sin sesión 401, ?tenantId= 400; nada se crea', async () => {
    const { db, req, create } = await makeWorld();
    expect((await create(VALID, 'user-admin-demo')).status).toBe(403);
    expect((await create(VALID, 'user-doctor-demo')).status).toBe(403);
    expect((await req('/api/admin/tenants', { method: 'POST', body: VALID })).status).toBe(401);
    const scoped = await req('/api/admin/tenants?tenantId=tenant-demo', {
      user: 'user-super', method: 'POST', body: VALID,
    });
    expect(scoped.status).toBe(400);
    expect(((await scoped.json()) as Row).code).toBe('tenant_scope_not_allowed');
    expect(db.query("SELECT id FROM tenants WHERE slug = 'clinica-nueva'")).toHaveLength(0);
  });

  it('valida slug, campos y whitelist estricta sin crear nada', async () => {
    const { db, create } = await makeWorld();
    const badSlugs = ['app', 'demo', 'ginecologia', 'citas', 'xn--clinica', '-clinica',
      'clinica-', 'clinica--nueva', 'clinica nueva', 'ab', 'a'.repeat(64), '12345', 'clínica'];
    for (const slug of badSlugs) {
      const res = await create({ ...VALID, slug });
      expect(res.status, `slug «${slug}»`).toBe(400);
      expect(((await res.json()) as Row).code).toBe('invalid_slug');
    }
    for (const [body, code] of [
      [{ slug: 'clinica-x' }, 'invalid_tenant_name'],
      [{ ...VALID, slug: 'clinica-x', timezone: 'Marte/Olympus' }, 'invalid_timezone'],
      [{ ...VALID, slug: 'clinica-x', email: 'no-es-correo' }, 'invalid_email'],
      [{ ...VALID, slug: 'clinica-x', phone: 'abc' }, 'invalid_phone'],
      [{ ...VALID, slug: 'clinica-x', status: 'active' }, 'unknown_field'],
      [{ ...VALID, slug: 'clinica-x', isDemo: true }, 'unknown_field'],
      [{ ...VALID, slug: 'clinica-x', enabled: true }, 'unknown_field'],
      [{ ...VALID, slug: 'clinica-x', idempotencyKey: 'corta' }, 'invalid_idempotency_key'],
    ] as const) {
      const res = await create(body);
      expect(res.status, code).toBe(400);
      expect(((await res.json()) as Row).code).toBe(code);
    }
    expect(db.query("SELECT id FROM tenants WHERE slug LIKE 'clinica%'")).toHaveLength(0);

    // Mayúsculas se normalizan a la etiqueta DNS en minúsculas.
    const ok = await create({ ...VALID, slug: 'Clinica-Mayusculas', idempotencyKey: 'alta-mayusculas-0001' });
    expect(ok.status).toBe(201);
    expect(((await ok.json()) as Row).tenant).toMatchObject({ slug: 'clinica-mayusculas' });
  });

  it('idempotencia: replay con misma clave+payload; conflicto 409 en cualquier otra repetición', async () => {
    const { db, create } = await makeWorld();
    const first = await create(VALID);
    expect(first.status).toBe(201);
    const firstBody = await first.json() as Row;

    const replay = await create(VALID);
    expect(replay.status).toBe(200);
    const replayBody = await replay.json() as Row;
    expect(replayBody.created).toBe(false);
    expect((replayBody.tenant as Row).id).toBe((firstBody.tenant as Row).id);
    expect(db.query("SELECT id FROM tenants WHERE slug = 'clinica-nueva'")).toHaveLength(1);
    expect(db.query('SELECT id FROM clinics WHERE tenant_id = ?', String((firstBody.tenant as Row).id))).toHaveLength(1);
    expect(db.query(
      "SELECT id FROM audit_logs WHERE action = 'tenant.provision'",
    )).toHaveLength(1);

    // Misma clave, otro payload: conflicto, no pisa lo creado.
    const diffPayload = await create({ ...VALID, name: 'Otro Nombre Distinto' });
    expect(diffPayload.status).toBe(409);
    expect(((await diffPayload.json()) as Row).code).toBe('tenant_slug_conflict');
    // Otra clave, mismo payload: conflicto.
    expect((await create({ ...VALID, idempotencyKey: 'otra-clave-distinta-1' })).status).toBe(409);
    // Sin clave: conflicto (no replay silencioso).
    const { idempotencyKey: _omit, ...sinClave } = VALID;
    expect((await create(sinClave)).status).toBe(409);
    // Slug del tenant existente (demo ya es reservado; uno creado sin
    // clave tampoco se puede reclamar después con clave).
    expect(db.one("SELECT name FROM tenants WHERE slug = 'clinica-nueva'")?.name)
      .toBe('Clínica Nueva Ejemplo');

    // La clave también puede venir por encabezado.
    const viaHeader = await create(
      { slug: 'clinica-header', name: 'Clínica Header Ejemplo' },
      'user-super',
      { 'idempotency-key': 'alta-header-00001' },
    );
    expect(viaHeader.status).toBe(201);
    const headerReplay = await create(
      { slug: 'clinica-header', name: 'Clínica Header Ejemplo' },
      'user-super',
      { 'idempotency-key': 'alta-header-00001' },
    );
    expect(headerReplay.status).toBe(200);
    expect(((await headerReplay.json()) as Row).created).toBe(false);
  });

  it('transaccional: un fallo a mitad del batch revierte el alta completa', async () => {
    const { db } = await makeWorld();
    db.failOnSqlIncludes = 'INSERT INTO audit_logs';
    await expect(provisionTenant(
      db as unknown as D1Database,
      { slug: 'clinica-fallo', name: 'Clínica Fallo Ejemplo' },
      { userId: 'user-super' },
    )).rejects.toThrow('fallo inyectado');
    expect(db.query("SELECT id FROM tenants WHERE slug = 'clinica-fallo'")).toHaveLength(0);
    expect(db.query('SELECT id FROM clinics')).toHaveLength(0);
    expect(db.query('SELECT tenant_id FROM settings')).toHaveLength(0);
  });

  it('ai-settings del tenant nuevo: GET apagada, corrupta se anuncia false, PUT sin enabled no hereda oferta', async () => {
    const { db, req, create } = await makeWorld();
    const created = await create(VALID);
    expect(created.status).toBe(201);
    const tenantId = String((((await created.json()) as Row).tenant as Row).id);
    expect(tenantId).toBeTruthy();

    const get = () => req(`/api/admin/ai-settings?tenantId=${tenantId}`, { user: 'user-super' });
    const before = await (await get()).json() as Row;
    expect((before.settings as Row).enabled).toBe(false);
    expect('mainOffer' in (before.settings as Row)).toBe(false);
    expect(String((before.settings as Row).rules)).toContain('Clínica Nueva Ejemplo');

    // enabled corrupto guardado a mano: el GET no lo anuncia encendido.
    db.insert(
      "UPDATE settings SET value = ? WHERE tenant_id = ? AND key = 'ai-settings'",
      JSON.stringify({ enabled: 'true', rules: 'Reglas propias de prueba.' }),
      tenantId,
    );
    const corrupt = await (await get()).json() as Row;
    expect((corrupt.settings as Row).enabled).toBe(false);

    // PUT sin enabled: apaga y preserva rules sin resucitar mainOffer.
    const put = await req(`/api/admin/ai-settings?tenantId=${tenantId}`, {
      user: 'user-super', method: 'PUT', body: { tone: 'amable' },
    });
    expect(put.status).toBe(200);
    const saved = JSON.parse(String(db.one(
      "SELECT value FROM settings WHERE tenant_id = ? AND key = 'ai-settings'", tenantId,
    )?.value)) as Row;
    expect(saved.enabled).toBe(false);
    expect(saved.rules).toBe('Reglas propias de prueba.');
    expect('mainOffer' in saved).toBe(false);
  });
});
