/**
 * Cola humana visible y segura (punto 1) — esquema real + Worker real:
 * - «Esperando persona» = pending (derivada/emergencia/pausa) o pausada
 *   con sin-leer; pausada ya respondida y cerrada NO cuentan.
 * - Lista: esperando primero, la que más lleva esperando arriba, con
 *   waiting_since = último entrante. human-queue: solo conteo/antigüedad,
 *   sin PII, tenant-scoped, con sesión.
 * - Responder como persona pausa a Inés ANTES de enviar (verificado en
 *   el fetch saliente) y limpia el pendiente solo si el canal acepta;
 *   si falla, sigue esperando persona con Inés pausada.
 * - «Ya atendí · devolver a Inés» (resume-ai) reactiva solo ese hilo.
 * - Entrante nuevo con Inés pausada vuelve a pending sin que la IA
 *   conteste encima.
 * Sin red real (fetch mock), sin datos reales.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hashSessionToken } from '../worker/auth/session';
import worker from '../worker/index';
import { webhooksRouter } from '../worker/routes/webhooks';
import type { Env } from '../worker/lib/types';

afterEach(() => vi.unstubAllGlobals());

type Row = Record<string, unknown>;
const HOST = 'https://clinica.example';
const PAGE_ID = '1121622451045438';
const SECRET = 'secreto-puente-zapier-cola-humana-123';
const norm = (v: unknown): string | number | null =>
  v === undefined || v === null ? null
    : typeof v === 'boolean' ? (v ? 1 : 0)
    : typeof v === 'number' || typeof v === 'string' ? v
    : String(v);

class Stmt {
  binds: (string | number | null)[] = [];
  constructor(private db: DatabaseSync, private sql: string) {}
  bind(...args: unknown[]) { this.binds = args.map(norm); return this; }
  private rows(): Row[] {
    const stmt = this.db.prepare(this.sql);
    if (/^\s*(SELECT|PRAGMA|WITH)\b/i.test(this.sql) || /\bRETURNING\b/i.test(this.sql)) {
      return (stmt.all(...this.binds) as Row[]).map((r) => ({ ...r }));
    }
    stmt.run(...this.binds);
    return [];
  }
  async first<T>() { return (this.rows()[0] as T) ?? null; }
  async all<T>() { return { results: this.rows() as T[], success: true, meta: { changes: 0 } }; }
  async run() {
    const changes = Number(this.db.prepare(this.sql).run(...this.binds).changes);
    return { success: true, meta: { changes, last_row_id: 0 } };
  }
}

class RealD1 {
  readonly raw = new DatabaseSync(':memory:');
  constructor() {
    this.raw.exec('PRAGMA foreign_keys = ON;');
    for (const f of ['0001_init.sql', '0002_fixes.sql']) {
      this.raw.exec(readFileSync(join(process.cwd(), 'migrations', f), 'utf8'));
    }
  }
  prepare(sql: string) { return new Stmt(this.raw, sql); }
  async batch(stmts: Stmt[]) {
    this.raw.exec('BEGIN');
    try {
      const out = stmts.map(() => ({
        success: true, meta: { changes: 0, last_row_id: 0 },
      }));
      for (const s of stmts) await s.run();
      this.raw.exec('COMMIT');
      return out;
    } catch (err) { this.raw.exec('ROLLBACK'); throw err; }
  }
  query(sql: string, ...binds: unknown[]): Row[] {
    return (this.raw.prepare(sql).all(...binds.map(norm)) as Row[]).map((r) => ({ ...r }));
  }
  one(sql: string, ...binds: unknown[]): Row | null { return this.query(sql, ...binds)[0] ?? null; }
  insert(sql: string, ...binds: unknown[]) { this.raw.prepare(sql).run(...binds.map(norm)); }
}

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const PSID = {
  waitOld: '1111111111111111',
  waitNew: '2222222222222222',
  pausedUnread: '3333333333333333',
  attended: '4444444444444444',
  ai: '5555555555555555',
};

async function makeWorld() {
  const db = new RealD1();
  for (const t of ['a', 'b']) {
    db.insert(
      `INSERT INTO tenants (id, slug, name, status, timezone)
       VALUES (?, ?, ?, 'active', 'America/Mexico_City')`,
      `tenant-${t}`, `consultorio-${t}`, `Consultorio ${t.toUpperCase()} ficticio`,
    );
  }
  db.insert(
    `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, mfa_enabled)
     VALUES ('user-rec-a', 'tenant-a', 'recepcion@ejemplo.mx', 'hash-ficticio', 'Recepción', 'receptionist', 0)`,
  );
  const token = 'token-cola-humana-0123456789abcdef';
  db.insert(
    `INSERT INTO sessions (id, user_id, tenant_id, token_hash, expires_at)
     VALUES ('session-rec-a', 'user-rec-a', 'tenant-a', ?, ?)`,
    await hashSessionToken(token), new Date(Date.now() + 3600_000).toISOString(),
  );
  db.insert(
    `INSERT INTO integrations (id, tenant_id, provider, status, config_json)
     VALUES ('int-a', 'tenant-a', 'meta_messenger', 'configured', ?)`,
    JSON.stringify({ page_id: PAGE_ID }),
  );

  const conv = (
    id: string, tenant: string, status: string, paused: number, unread: number,
    psid: string, inboundMinAgo: number, name: string,
  ) => {
    db.insert(
      `INSERT INTO patients (id, tenant_id, full_name, messenger_psid)
       VALUES (?, ?, ?, ?)`,
      `patient-${id}`, tenant, name, psid,
    );
    db.insert(
      `INSERT INTO conversations
         (id, tenant_id, patient_id, channel, external_id, status, ai_enabled,
          ai_paused, unread_count, last_message_at, created_at, updated_at)
       VALUES (?, ?, ?, 'messenger', ?, ?, 1, ?, ?, ?, ?, ?)`,
      id, tenant, `patient-${id}`, psid, status, paused, unread,
      ago(inboundMinAgo), ago(inboundMinAgo + 5), ago(inboundMinAgo),
    );
    db.insert(
      `INSERT INTO messages
         (id, tenant_id, conversation_id, channel, direction, sender_type, body, status, created_at)
       VALUES (?, ?, ?, 'messenger', 'inbound', 'patient', ?, 'received', ?)`,
      `msg-${id}`, tenant, id, `Mensaje privado de ${name}`, ago(inboundMinAgo),
    );
  };
  conv('conv-wait-old', 'tenant-a', 'pending', 1, 1, PSID.waitOld, 180, 'Paciente Espera Vieja');
  conv('conv-wait-new', 'tenant-a', 'pending', 1, 0, PSID.waitNew, 10, 'Paciente Espera Nueva');
  conv('conv-paused-unread', 'tenant-a', 'open', 1, 2, PSID.pausedUnread, 60, 'Paciente Pausada Sin Leer');
  conv('conv-attended', 'tenant-a', 'open', 1, 0, PSID.attended, 5, 'Paciente Ya Atendida');
  conv('conv-ai', 'tenant-a', 'open', 0, 0, PSID.ai, 1, 'Paciente Con Inés');
  conv('conv-closed', 'tenant-a', 'closed', 1, 5, '6666666666666666', 30, 'Paciente Cerrada');
  conv('conv-b-wait', 'tenant-b', 'pending', 1, 1, '7777777777777777', 90, 'Paciente Tenant B');

  const env: Record<string, unknown> = {
    DB: db as unknown as D1Database,
    MEDIA: { get: async () => null, put: async () => undefined },
    ASSETS: { fetch: async () => new Response('spa', { status: 200 }) },
    APP_ENV: 'production', DEMO_MODE: 'false', TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: HOST, META_PAGE_ID: PAGE_ID,
    ZAPIER_BRIDGE_SECRET: SECRET,
    ZAPIER_OUTBOUND_WEBHOOK_URL: 'https://hooks.zapier.com/hooks/catch/123456/abcdef/',
    SESSION_SECRET: 'secreto-sesion-prueba-cola-humana',
  };
  const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
  async function req(path: string, opts: { method?: string; body?: unknown; auth?: boolean } = {}) {
    const method = opts.method ?? 'GET';
    const headers: Record<string, string> = {};
    if (opts.auth !== false) headers.cookie = `__Host-pm_session=${token}`;
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (method !== 'GET') headers.origin = HOST;
    return worker.fetch(
      new Request(`${HOST}${path}`, {
        method, headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      }),
      env as unknown as Env,
      ctx,
    );
  }
  return { db, env, req };
}
const jsonOf = async (res: Response) => JSON.parse(await res.text()) as Row;
const convRow = (db: RealD1, id: string) =>
  db.one('SELECT status, ai_paused, unread_count FROM conversations WHERE id = ?', id);

describe('cola humana: lista, contador y orden', () => {
  it('esperando primero (más antigua arriba), flags y antigüedad; cerrada/atendida no cuentan', async () => {
    const { req } = await makeWorld();
    const res = await req('/api/admin/conversations');
    expect(res.status).toBe(200);
    const body = await jsonOf(res);
    const items = body.conversations as Row[];
    expect(items.slice(0, 3).map((c) => c.id)).toEqual([
      'conv-wait-old', 'conv-paused-unread', 'conv-wait-new',
    ]);
    const byId = Object.fromEntries(items.map((c) => [c.id, c]));
    expect(byId['conv-wait-old'].waitingHuman).toBe(1);
    expect(byId['conv-paused-unread'].waitingHuman).toBe(1);
    expect(byId['conv-attended'].waitingHuman).toBe(0);
    expect(byId['conv-ai'].waitingHuman).toBe(0);
    expect(byId['conv-closed'].waitingHuman).toBe(0);
    expect(byId['conv-b-wait']).toBeUndefined();
    // Antigüedad = último entrante (hace ~3 h), no el updated_at de lectura.
    const since = Date.parse(String(byId['conv-wait-old'].waitingSince));
    expect(Math.abs(Date.now() - 180 * 60_000 - since)).toBeLessThan(60_000);
    expect(byId['conv-attended'].waitingSince).toBeNull();
  });

  it('human-queue: solo conteo/antigüedad, sin PII, tenant-scoped y con sesión', async () => {
    const { req } = await makeWorld();
    const res = await req('/api/admin/conversations/human-queue');
    expect(res.status).toBe(200);
    const text = await res.text();
    const body = JSON.parse(text) as Row;
    expect(body.waitingCount).toBe(3); // tenant B no cuenta
    const oldest = Date.parse(String(body.oldestWaitingSince));
    expect(Math.abs(Date.now() - 180 * 60_000 - oldest)).toBeLessThan(60_000);
    expect(text).not.toContain('Paciente');
    expect(text).not.toContain('Mensaje privado');
    expect(text).not.toContain(PSID.waitOld);

    const anon = await req('/api/admin/conversations/human-queue', { auth: false });
    expect(anon.status).toBe(401);
  });
});

describe('cola humana: responder como persona y devolver a Inés', () => {
  it('reply aceptado: Inés pausada ANTES de enviar, pendiente limpio, otros hilos intactos', async () => {
    const { db, req } = await makeWorld();
    let pausedAtSend: unknown = null;
    const fetchMock = vi.fn(async () => {
      pausedAtSend = convRow(db, 'conv-wait-new')?.ai_paused;
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await req('/api/admin/conversations/conv-wait-new/reply', {
      method: 'POST', body: { body: 'Hola, le atiende una persona del consultorio.' },
    });
    expect(res.status).toBe(201);
    const body = await jsonOf(res);
    expect(body.delivery).toBe('accepted_by_zapier');
    expect(body.aiPaused).toBe(true);
    expect(body.waitingHuman).toBe(false);
    expect(pausedAtSend).toBe(1); // pausada antes del envío: no contesta encima
    expect(convRow(db, 'conv-wait-new')).toMatchObject({ status: 'open', ai_paused: 1 });
    expect(convRow(db, 'conv-wait-old')).toMatchObject({ status: 'pending', ai_paused: 1 });

    const queue = await jsonOf(await req('/api/admin/conversations/human-queue'));
    expect(queue.waitingCount).toBe(2);
  });

  it('reply fallido: Inés queda pausada y la paciente sigue esperando persona', async () => {
    const { db, req } = await makeWorld();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('error', { status: 500 })));
    const res = await req('/api/admin/conversations/conv-wait-old/reply', {
      method: 'POST', body: { body: 'Hola, le atiende una persona.' },
    });
    expect(res.status).toBe(201);
    const body = await jsonOf(res);
    expect(body.sent).toBe(false);
    expect(body.waitingHuman).toBe(true);
    expect(String(body.detail)).toContain('sigue esperando persona');
    expect(convRow(db, 'conv-wait-old')).toMatchObject({ status: 'pending', ai_paused: 1 });
  });

  it('«Ya atendí · devolver a Inés» reactiva solo ese hilo y limpia el pendiente', async () => {
    const { db, req } = await makeWorld();
    const res = await req('/api/admin/conversations/conv-wait-old/resume-ai', {
      method: 'POST', body: {},
    });
    expect(res.status).toBe(200);
    const body = await jsonOf(res);
    expect(body.waitingHuman).toBe(false);
    expect(String(body.detail)).toContain('devuelta a Inés');
    expect(String(body.detail)).toContain('no diagnostica');
    expect(convRow(db, 'conv-wait-old')).toMatchObject({ status: 'open', ai_paused: 0 });
    // Solo ese hilo: la otra esperando sigue igual.
    expect(convRow(db, 'conv-wait-new')).toMatchObject({ status: 'pending', ai_paused: 1 });
    const queue = await jsonOf(await req('/api/admin/conversations/human-queue'));
    expect(queue.waitingCount).toBe(2);
  });

  it('pause-ai deja el hilo esperando persona', async () => {
    const { db, req } = await makeWorld();
    const res = await req('/api/admin/conversations/conv-ai/pause-ai', {
      method: 'POST', body: {},
    });
    expect(res.status).toBe(200);
    const body = await jsonOf(res);
    expect(body.waitingHuman).toBe(true);
    expect(convRow(db, 'conv-ai')).toMatchObject({ status: 'pending', ai_paused: 1 });
  });
});

describe('cola humana: entrante nuevo con Inés pausada', () => {
  it('vuelve a pending (esperando persona) y la IA no contesta encima', async () => {
    const { db, env } = await makeWorld();
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(convRow(db, 'conv-attended')).toMatchObject({ status: 'open', ai_paused: 1, unread_count: 0 });

    const res = await webhooksRouter.request('/zapier/messenger', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Pandito-Zapier-Secret': SECRET },
      body: JSON.stringify({
        text: 'Hola, ¿sigue ahí?',
        page_id: PAGE_ID,
        psid: PSID.attended,
        message_id: 'mid.cola-humana-1',
        timestamp: Date.now(),
      }),
    }, { ...env, MESSENGER_TEST_PSID: PSID.attended } as never);
    expect(res.status).toBe(202);
    expect(convRow(db, 'conv-attended')).toMatchObject({
      status: 'pending', ai_paused: 1, unread_count: 1,
    });
    expect(fetchMock).not.toHaveBeenCalled(); // ninguna respuesta automática encima
  });
});

describe('cola humana: UI', () => {
  it('badge fuera de Conversaciones y botón de devolver en el hilo', () => {
    const shell = readFileSync(join(process.cwd(), 'src/admin/AdminApp.tsx'), 'utf8');
    expect(shell).toContain('esperando persona');
    expect(shell).toContain('humanQueue');
    const view = readFileSync(
      join(process.cwd(), 'src/admin/views/Conversations.tsx'), 'utf8');
    expect(view).toContain('Esperando persona');
    expect(view).toContain('Ya atendí · devolver a Inés');
    expect(view).toContain('waitingHuman');
  });
});
