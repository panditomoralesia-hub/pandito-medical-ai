/**
 * Cola humana visible y segura (punto 1) — esquema real + Worker real:
 * - «Esperando persona» = pending (derivada/emergencia/pausa) o pausada
 *   con entrante sin respuesta humana enviada; leer el hilo NO la saca
 *   de la cola, y pausada ya respondida/cerrada NO cuentan.
 * - Lista: esperando primero, la que más lleva esperando arriba, con
 *   waiting_since = primer entrante sin responder (un seguimiento no
 *   reinicia la antigüedad). human-queue: solo conteo/antigüedad, sin
 *   PII, tenant-scoped, con sesión; error de DB = 500, nunca 0 fingido.
 * - Responder como persona pausa a Inés ANTES de enviar (verificado en
 *   el fetch saliente) y limpia el pendiente solo si el canal acepta;
 *   si falla, sigue esperando persona con Inés pausada, y si el
 *   reintento Zernio luego sale, el pendiente se limpia ahí.
 * Transporte del mundo: Zernio activo (Zapier retirado).
 * - «Ya atendí · devolver a Inés» (resume-ai) reactiva solo ese hilo y
 *   se frena (409) si hay entrante sin responder, salvo force explícito
 *   de atención fuera del panel.
 * - Entrante nuevo con Inés pausada vuelve a pending sin que la IA
 *   conteste encima. El panel no auto-abre ningún hilo.
 * Sin red real (fetch mock), sin datos reales.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';
import { hashSessionToken } from '../worker/auth/session';
import worker from '../worker/index';
import { processZapierMessengerQueue, webhooksRouter } from '../worker/routes/webhooks';
import type { Env } from '../worker/lib/types';

afterEach(() => vi.unstubAllGlobals());

type Row = Record<string, unknown>;
const HOST = 'https://clinica.example';
const PAGE_ID = '1121622451045438';
const SECRET = 'secreto-webhook-zernio-cola-humana-123456';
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
    for (const f of ['0001_init.sql', '0002_fixes.sql', '0003_zernio_provider_identities.sql']) {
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

  db.insert(
    `INSERT INTO settings (tenant_id, key, value, is_public)
     VALUES ('tenant-a', 'messenger-provider', ?, 0)`,
    JSON.stringify({ active: 'zernio', shadow: [] }),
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
    if (tenant === 'tenant-a') {
      db.insert(
        `INSERT INTO provider_identities
           (id, tenant_id, provider, page_id, psid, external_account_id,
            external_conversation_id, conversation_id)
         VALUES (?, ?, 'zernio', ?, ?, 'acc-zernio-cola', ?, ?)`,
        `pi-${id}`, tenant, PAGE_ID, psid, `conv-zernio-${id}`, id,
      );
    }
  };
  conv('conv-wait-old', 'tenant-a', 'pending', 1, 1, PSID.waitOld, 180, 'Paciente Espera Vieja');
  conv('conv-wait-new', 'tenant-a', 'pending', 1, 0, PSID.waitNew, 10, 'Paciente Espera Nueva');
  conv('conv-paused-unread', 'tenant-a', 'open', 1, 2, PSID.pausedUnread, 60, 'Paciente Pausada Sin Leer');
  conv('conv-attended', 'tenant-a', 'open', 1, 0, PSID.attended, 5, 'Paciente Ya Atendida');
  conv('conv-ai', 'tenant-a', 'open', 0, 0, PSID.ai, 1, 'Paciente Con Inés');
  conv('conv-closed', 'tenant-a', 'closed', 1, 5, '6666666666666666', 30, 'Paciente Cerrada');
  conv('conv-b-wait', 'tenant-b', 'pending', 1, 1, '7777777777777777', 90, 'Paciente Tenant B');
  // Ya atendida de verdad: una persona le respondió (saliente human
  // 'sent' posterior a su entrante) y lleva el hilo con Inés pausada.
  db.insert(
    `INSERT INTO messages
       (id, tenant_id, conversation_id, channel, direction, sender_type, body, status, created_at)
     VALUES ('msg-attended-reply', 'tenant-a', 'conv-attended', 'messenger',
             'outbound', 'human', 'Respuesta humana sintética', 'sent', ?)`,
    ago(4),
  );

  const env: Record<string, unknown> = {
    DB: db as unknown as D1Database,
    MEDIA: { get: async () => null, put: async () => undefined },
    ASSETS: { fetch: async () => new Response('spa', { status: 200 }) },
    APP_ENV: 'production', DEMO_MODE: 'false', TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: HOST, META_PAGE_ID: PAGE_ID,
    ZERNIO_API_KEY: 'zernio-api-key-cola-humana-1234567890',
    ZERNIO_WEBHOOK_SECRET: SECRET,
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
    // Antigüedad = primer entrante sin responder (hace ~3 h), no el
    // updated_at de lectura ni un seguimiento posterior.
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

  it('abrir una pausada sin-leer limpia el badge pero NO la saca de la cola', async () => {
    const { db, req } = await makeWorld();
    expect(convRow(db, 'conv-paused-unread')).toMatchObject({
      status: 'open', ai_paused: 1, unread_count: 2,
    });
    const thread = await jsonOf(
      await req('/api/admin/conversations/conv-paused-unread/messages'));
    // Leído sí (unread 0), atendida no: sigue esperando persona.
    expect((thread.conversation as Row).unreadCount).toBe(0);
    expect((thread.conversation as Row).waitingHuman).toBe(1);
    expect(convRow(db, 'conv-paused-unread')).toMatchObject({ unread_count: 0 });
    const queue = await jsonOf(await req('/api/admin/conversations/human-queue'));
    expect(queue.waitingCount).toBe(3);
    const items = (await jsonOf(await req('/api/admin/conversations')))
      .conversations as Row[];
    expect(items.find((c) => c.id === 'conv-paused-unread')?.waitingHuman).toBe(1);
  });

  it('waiting_since no se reinicia con un mensaje de seguimiento', async () => {
    const { db, req } = await makeWorld();
    // Seguimiento hace 2 min sobre la que lleva ~3 h esperando.
    db.insert(
      `INSERT INTO messages
         (id, tenant_id, conversation_id, channel, direction, sender_type, body, status, created_at)
       VALUES ('msg-wait-old-followup', 'tenant-a', 'conv-wait-old', 'messenger',
               'inbound', 'patient', '¿Hola? (seguimiento sintético)', 'received', ?)`,
      ago(2),
    );
    const items = (await jsonOf(await req('/api/admin/conversations')))
      .conversations as Row[];
    expect(items[0].id).toBe('conv-wait-old'); // sigue siendo la más antigua
    const since = Date.parse(String(items[0].waitingSince));
    expect(Math.abs(Date.now() - 180 * 60_000 - since)).toBeLessThan(60_000);
    const queue = await jsonOf(await req('/api/admin/conversations/human-queue'));
    const oldest = Date.parse(String(queue.oldestWaitingSince));
    expect(Math.abs(Date.now() - 180 * 60_000 - oldest)).toBeLessThan(60_000);
  });

  it('error de DB en human-queue responde 500, no un 0 fingido', async () => {
    const { db, env, req } = await makeWorld();
    env.DB = {
      prepare: (sql: string) => {
        if (sql.includes('waiting_count')) throw new Error('D1 caído (prueba)');
        return db.prepare(sql);
      },
    };
    const res = await req('/api/admin/conversations/human-queue');
    expect(res.status).toBe(500);
    const body = await jsonOf(res);
    expect(body.waitingCount).toBeUndefined();
    expect(body.code).toBe('internal_error');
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
    expect(body.delivery).toBe('accepted_by_zernio');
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

  it('reintento Zernio de respuesta humana exitosa limpia el pendiente', async () => {
    const { db, env, req } = await makeWorld();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('error', { status: 500 })));
    const failed = await req('/api/admin/conversations/conv-wait-old/reply', {
      method: 'POST', body: { body: 'Hola, le atiende una persona.' },
    });
    expect((await jsonOf(failed)).waitingHuman).toBe(true);
    expect(convRow(db, 'conv-wait-old')).toMatchObject({ status: 'pending', ai_paused: 1 });

    // El cron reintenta y Zernio acepta: ya fue atendida, sale de la
    // cola con Inés pausada (la persona sigue llevando el hilo).
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    const summary = await processZapierMessengerQueue(env as never);
    expect(summary.outbound).toBe(1);
    expect(convRow(db, 'conv-wait-old')).toMatchObject({ status: 'open', ai_paused: 1 });
    const queue = await jsonOf(await req('/api/admin/conversations/human-queue'));
    expect(queue.waitingCount).toBe(2);
    // Y devolverla a Inés ya no se frena: no hay entrante sin responder.
    const resume = await req('/api/admin/conversations/conv-wait-old/resume-ai', {
      method: 'POST', body: {},
    });
    expect(resume.status).toBe(200);
    expect(convRow(db, 'conv-wait-old')).toMatchObject({ status: 'open', ai_paused: 0 });
  });

  it('reintento exitoso NO limpia el pendiente si la paciente escribió después de la respuesta', async () => {
    const { db, env, req } = await makeWorld();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('error', { status: 500 })));
    await req('/api/admin/conversations/conv-wait-old/reply', {
      method: 'POST', body: { body: 'Hola, le atiende una persona.' },
    });
    // Entrante nuevo posterior a la respuesta humana aún sin enviar.
    db.insert(
      `INSERT INTO messages
         (id, tenant_id, conversation_id, channel, direction, sender_type, body, status, created_at)
       VALUES ('msg-wait-old-newer', 'tenant-a', 'conv-wait-old', 'messenger',
               'inbound', 'patient', 'Otra duda (sintético)', 'received', ?)`,
      new Date(Date.now() + 1000).toISOString(),
    );
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    await processZapierMessengerQueue(env as never);
    // La respuesta salió, pero el mensaje nuevo sigue esperando persona.
    expect(convRow(db, 'conv-wait-old')).toMatchObject({ status: 'pending', ai_paused: 1 });
    const queue = await jsonOf(await req('/api/admin/conversations/human-queue'));
    expect(queue.waitingCount).toBe(3);
  });

  it('«Ya atendí · devolver a Inés» se frena con entrante sin responder y solo fuerza con confirmación', async () => {
    const { db, req } = await makeWorld();
    // Sin responderle: devolverla la vararía (Inés no contesta mensajes
    // ya guardados) y saldría de la cola. 409 y nada cambia.
    const blocked = await req('/api/admin/conversations/conv-wait-old/resume-ai', {
      method: 'POST', body: {},
    });
    expect(blocked.status).toBe(409);
    expect((await jsonOf(blocked)).code).toBe('unanswered_message');
    expect(convRow(db, 'conv-wait-old')).toMatchObject({ status: 'pending', ai_paused: 1 });
    // Confirmación explícita de atención fuera del panel: sí devuelve.
    const res = await req('/api/admin/conversations/conv-wait-old/resume-ai', {
      method: 'POST', body: { force: true },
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

    const raw = JSON.stringify({
      id: 'evt_cola_humana_1',
      event: 'message.received',
      timestamp: new Date().toISOString(),
      account: {
        accountId: 'acc-zernio-cola', profileId: 'prof_1',
        platform: 'facebook', pageId: PAGE_ID,
      },
      conversation: {
        id: 'conv-zernio-conv-attended',
        platformConversationId: PSID.attended,
        participantId: PSID.attended,
      },
      message: {
        id: 'msg_cola_humana_1',
        conversationId: 'conv-zernio-conv-attended',
        platformMessageId: 'mid.cola-humana-1',
        text: 'Hola, ¿sigue ahí?',
        attachments: [],
        sender: { id: PSID.attended },
        createdAt: new Date().toISOString(),
      },
    });
    const res = await webhooksRouter.request('/zernio/messenger', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Zernio-Signature': createHmac('sha256', SECRET).update(raw).digest('hex'),
      },
      body: raw,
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
    // Ningún hilo se abre solo (auto-abrir marcaba leída a la que más
    // llevaba esperando sin que nadie la eligiera).
    expect(view).not.toContain('didAutoSelect');
    expect(view).not.toContain('setSelectedId(conversations[0]');
    expect(view).toContain('Ningún hilo se abre solo');
    // Devolver con entrante sin responder pide confirmación explícita.
    expect(view).toContain('unanswered_message');
  });
});
