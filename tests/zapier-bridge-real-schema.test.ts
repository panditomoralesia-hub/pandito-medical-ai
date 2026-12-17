/**
 * P0 puente Messenger con esquema REAL (node:sqlite + migraciones
 * 0001/0002/0003), transporte vigente Zernio activo (Zapier retirado):
 * - La respuesta saliente NO debe reutilizar el mid entrante como
 *   external_message_id: uq_messages_external chocaba y la respuesta
 *   se perdía del panel/cola.
 * - Con MESSENGER_TEST_PSID, un PSID fuera del candado no se encola
 *   (sin PII en webhook_events) y las filas ya atoradas (incluidas
 *   históricas transport zapier) se cierran ignored + scrub en el cron.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IntegrationEnv } from '../worker/integrations/types';
import {
  processZapierMessengerQueue,
  webhooksRouter,
} from '../worker/routes/webhooks';

const SECRET = 'secreto-webhook-zernio-de-prueba-123456';
const PAGE_ID = '1121622451045438';
const PSID = '1234567890123456';
const OTHER_PSID = '9999999999999999';

afterEach(() => vi.unstubAllGlobals());

type Row = Record<string, unknown>;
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
    this.raw.prepare(
      `INSERT INTO tenants (id, slug, name, status, timezone)
       VALUES ('tenant-1', 'demo', 'Ginecología Integral Gto', 'active', 'America/Mexico_City')`,
    ).run();
    this.raw.prepare(
      `INSERT INTO integrations (id, tenant_id, provider, status, config_json)
       VALUES ('int-1', 'tenant-1', 'meta_messenger', 'configured', ?)`,
    ).run(JSON.stringify({ page_id: PAGE_ID }));
    this.raw.prepare(
      `INSERT INTO settings (tenant_id, key, value, is_public)
       VALUES ('tenant-1', 'messenger-provider', ?, 0)`,
    ).run(JSON.stringify({ active: 'zernio', shadow: [] }));
  }
  prepare(sql: string) { return new Stmt(this.raw, sql); }
  async batch() { return []; }
  query(sql: string, ...binds: unknown[]): Row[] {
    return (this.raw.prepare(sql).all(...binds.map(norm)) as Row[]).map((r) => ({ ...r }));
  }
  one(sql: string, ...binds: unknown[]): Row | null { return this.query(sql, ...binds)[0] ?? null; }
}

function makeEnv(db: RealD1, extra: Partial<IntegrationEnv> = {}): IntegrationEnv {
  return {
    DB: db as unknown as D1Database,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://recepcionmedica.com',
    META_PAGE_ID: PAGE_ID,
    ZERNIO_API_KEY: 'zernio-api-key-de-prueba-1234567890',
    ZERNIO_WEBHOOK_SECRET: SECRET,
    MESSENGER_TEST_PSID: PSID,
    ...extra,
  };
}

function post(env: IntegrationEnv, body: unknown) {
  const raw = JSON.stringify(body);
  return webhooksRouter.request('/zernio/messenger', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Zernio-Signature': createHmac('sha256', SECRET).update(raw).digest('hex'),
    },
    body: raw,
  }, env as never);
}

const msg = (psid = PSID, id = 'mid.zernio-real-1') => ({
  id: `evt_${id}`,
  event: 'message.received',
  timestamp: new Date().toISOString(),
  account: {
    accountId: 'acc_zernio_1', profileId: 'prof_1',
    platform: 'facebook', pageId: PAGE_ID,
  },
  conversation: {
    id: 'conv_zernio_1', platformConversationId: psid, participantId: psid,
  },
  message: {
    id: `msg_${id}`, conversationId: 'conv_zernio_1',
    platformMessageId: id,
    text: 'Hola, ¿cuánto cuesta el chequeo?',
    attachments: [], sender: { id: psid },
    createdAt: new Date().toISOString(),
  },
});

describe('Puente Zernio P0: esquema real', () => {
  it('respuesta saliente se guarda sin chocar con uq_messages_external', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    const res = await post(makeEnv(db), msg());
    expect(res.status).toBe(202);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('zernio.com');
    expect((init.headers as Record<string, string>)['Idempotency-Key'])
      .toBe('mid.zernio-real-1');

    const inbound = db.one(`SELECT external_message_id, status FROM messages WHERE direction='inbound'`);
    const outbound = db.one(`SELECT external_message_id, status, body, metadata_json FROM messages WHERE direction='outbound'`);
    expect(inbound?.external_message_id).toBe('mid.zernio-real-1');
    expect(outbound).not.toBeNull();
    expect(outbound?.external_message_id).toBeNull();
    expect(outbound?.status).toBe('sent');
    expect(String(outbound?.body).length).toBeGreaterThan(0);
    expect(JSON.parse(String(outbound?.metadata_json)).webhook_event_key).toBe('mid.zernio-real-1');
    expect(JSON.parse(String(outbound?.metadata_json)).delivery).toBe('accepted_by_zernio');

    const event = db.one(`SELECT status, payload_json FROM webhook_events`);
    expect(event?.status).toBe('processed');
    expect(String(event?.payload_json)).not.toContain(PSID);
    expect(String(event?.payload_json)).not.toContain('cuánto cuesta');
  });

  it('PSID fuera del candado: no se encola ni se crea conversación/PII', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    const res = await post(makeEnv(db), msg(OTHER_PSID, 'mid.otra-persona'));
    expect(res.status).toBe(202);
    await expect(res.json()).resolves.toMatchObject({ ignored: 'messenger_test_psid_lock' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.one(`SELECT COUNT(*) AS n FROM webhook_events`)?.n).toBe(0);
    expect(db.one(`SELECT COUNT(*) AS n FROM conversations`)?.n).toBe(0);
    expect(db.one(`SELECT COUNT(*) AS n FROM messages`)?.n).toBe(0);
  });

  it('cron cierra filas atoradas fuera del candado/agotadas y limpia PII', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    const old = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const payload = (psid: string, attempts: number) => JSON.stringify({
      transport: 'zapier', page_id: PAGE_ID, psid,
      text: 'texto privado de prueba', message_id: 'x',
      timestamp: Date.now() - 3600_000, attempts,
    });
    db.raw.prepare(
      `INSERT INTO webhook_events (id, tenant_id, provider, external_event_id, event_type, payload_json, status, created_at)
       VALUES ('ev-lock', 'tenant-1', 'meta_messenger', 'mid.atorado-lock', 'zapier_message', ?, 'received', ?)`,
    ).run(payload(OTHER_PSID, 0), old);
    db.raw.prepare(
      `INSERT INTO webhook_events (id, tenant_id, provider, external_event_id, event_type, payload_json, status, created_at)
       VALUES ('ev-max', 'tenant-1', 'meta_messenger', 'mid.atorado-max', 'zapier_message', ?, 'failed', ?)`,
    ).run(payload(PSID, 5), old);

    await processZapierMessengerQueue(makeEnv(db));
    expect(fetchMock).not.toHaveBeenCalled();
    const rows = db.query(`SELECT status, payload_json FROM webhook_events ORDER BY id`);
    expect(rows.map((r) => r.status)).toEqual(['ignored', 'ignored']);
    for (const r of rows) {
      expect(String(r.payload_json)).not.toContain(OTHER_PSID);
      expect(String(r.payload_json)).not.toContain(PSID);
      expect(String(r.payload_json)).not.toContain('texto privado');
    }
    // Segunda corrida: ya no bloquean ni reaparecen.
    await processZapierMessengerQueue(makeEnv(db));
    expect(db.query(`SELECT status FROM webhook_events WHERE status IN ('received','failed')`)).toEqual([]);
  });

  it('reintento saliente del cron guarda sent con external_message_id NULL', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('error', { status: 500 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    const env = makeEnv(db);
    await post(env, msg(PSID, 'mid.zernio-retry-1'));
    let outbound = db.one(`SELECT status, external_message_id FROM messages WHERE direction='outbound'`);
    expect(outbound?.status).toBe('failed');
    expect(outbound?.external_message_id).toBeNull();

    const summary = await processZapierMessengerQueue(env);
    expect(summary.outbound).toBe(1);
    outbound = db.one(`SELECT status, external_message_id, metadata_json FROM messages WHERE direction='outbound'`);
    expect(outbound?.status).toBe('sent');
    expect(outbound?.external_message_id).toBeNull();
    expect(JSON.parse(String(outbound?.metadata_json)).send_status).toBe('sent');
    expect(JSON.parse(String(outbound?.metadata_json)).delivery).toBe('accepted_by_zernio');
  });

  it('serialización por conversación: con lock vivo el cron difiere sin quemar intento; al liberarse procesa', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    const env = makeEnv(db);
    const old = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const payload = JSON.stringify({
      transport: 'zernio', page_id: PAGE_ID, psid: PSID,
      text: 'Hola, ¿cuánto cuesta el chequeo?',
      message_id: 'mid.zernio-lock-1', timestamp: Date.now(), attempts: 0,
      zernio_account_id: 'acc_zernio_1',
      zernio_conversation_id: 'conv_zernio_1',
    });
    db.raw.prepare(
      `INSERT INTO webhook_events (id, tenant_id, provider, external_event_id, event_type, payload_json, status, created_at)
       VALUES ('ev-lock-conv', 'tenant-1', 'meta_messenger', 'mid.zernio-lock-1', 'zernio_message', ?, 'failed', ?)`,
    ).run(payload, old);
    // Lock vivo de otro mensaje del mismo hilo (misma cubeta hasheada).
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(`tenant-1:${PSID}`),
    );
    const hash = [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const now = new Date().toISOString();
    db.raw.prepare(
      `INSERT INTO rate_limits (bucket_key, count, window_start, expires_at, updated_at)
       VALUES (?, 1, ?, ?, ?)`,
    ).run(`zapier-conv-lock:${hash}`, now, now, now);

    const busy = await processZapierMessengerQueue(env);
    expect(busy.inbound).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
    let event = db.one(`SELECT status, error, payload_json FROM webhook_events WHERE id = 'ev-lock-conv'`);
    expect(event?.status).toBe('failed');
    expect(event?.error).toBe('zernio_conversation_busy');
    expect(JSON.parse(String(event?.payload_json)).attempts).toBe(0);
    expect(db.one(`SELECT COUNT(*) AS n FROM messages`)?.n).toBe(0);

    db.raw.prepare(`DELETE FROM rate_limits WHERE bucket_key = ?`)
      .run(`zapier-conv-lock:${hash}`);
    const done = await processZapierMessengerQueue(env);
    expect(done.inbound).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    event = db.one(`SELECT status, payload_json FROM webhook_events WHERE id = 'ev-lock-conv'`);
    expect(event?.status).toBe('processed');
    expect(String(event?.payload_json)).not.toContain(PSID);
    // El lock se soltó al terminar.
    expect(
      db.one(`SELECT COUNT(*) AS n FROM rate_limits WHERE bucket_key LIKE 'zapier-conv-lock:%'`)?.n,
    ).toBe(0);
  });
});
