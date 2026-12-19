/**
 * Suscripción message.sent de Zernio (eco de humano): leer la
 * suscripción, agregar el evento si falta conservando el secreto
 * (que nunca sale en resultados), y la operación one-shot por
 * bandera en D1 que corre el cron.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import type { IntegrationEnv } from '../worker/integrations/types';
import {
  ensureZernioMessageSentSubscription,
  listZernioWebhookSubscriptions,
} from '../worker/integrations/zernio-messenger';
import { processZernioWebhookEnsure } from '../worker/integrations/zernio-webhook-ops';

const API_KEY = 'zernio-api-key-de-prueba-1234567890';
const SUB_SECRET = 'secreto-de-suscripcion-no-exponer';
const WEBHOOK_URL = 'https://app.recepcionmedica.com/api/webhooks/zernio/messenger';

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
    if (/^\s*(SELECT|PRAGMA|WITH)\b/i.test(this.sql)) {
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

class FakeD1 {
  readonly raw = new DatabaseSync(':memory:');
  constructor() {
    this.raw.exec(`
      CREATE TABLE tenants (id TEXT PRIMARY KEY, slug TEXT, name TEXT, status TEXT, timezone TEXT);
      CREATE TABLE settings (
        tenant_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL DEFAULT '{}',
        is_public INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT 'x',
        updated_at TEXT NOT NULL DEFAULT 'x', PRIMARY KEY (tenant_id, key));
      INSERT INTO tenants VALUES ('tenant-1', 'ginecologia', 'G', 'active', 'America/Mexico_City');
    `);
  }
  prepare(sql: string) { return new Stmt(this.raw, sql); }
  async batch() { return []; }
  set(key: string, value: string) {
    this.raw.prepare(
      `INSERT INTO settings (tenant_id, key, value, is_public) VALUES ('tenant-1', ?, ?, 0)`,
    ).run(key, value);
  }
  get(key: string): string | null {
    const row = this.raw.prepare(
      `SELECT value FROM settings WHERE tenant_id = 'tenant-1' AND key = ?`,
    ).get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }
}

function env(db?: FakeD1): IntegrationEnv {
  return {
    DB: (db ?? new FakeD1()) as unknown as D1Database,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    ZERNIO_API_KEY: API_KEY,
    ZERNIO_WEBHOOK_SECRET: 'webhook-secret-de-prueba-1234567890',
  } as IntegrationEnv;
}

function stubZernio(subscriptions: unknown[], onPut?: (body: Record<string, unknown>) => void) {
  let current = subscriptions;
  const fetchMock = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? 'GET';
    if (String(url).includes('/webhooks/settings') && method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ webhooks: current }) };
    }
    if (String(url).includes('/webhooks/settings') && method === 'PUT') {
      const body = JSON.parse(init?.body ?? '{}') as Record<string, unknown>;
      onPut?.(body);
      current = current.map((s) => {
        const row = s as Record<string, unknown>;
        return row._id === body._id ? { ...row, events: body.events } : s;
      });
      return { ok: true, status: 200, json: async () => ({ webhook: {} }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const SUB_SIN_SENT = {
  _id: 'sub-1', name: 'Recepcion Medica Messenger', url: WEBHOOK_URL,
  events: ['message.received', 'account.connected'], secret: SUB_SECRET, isActive: true,
};

describe('ensureZernioMessageSentSubscription', () => {
  it('agrega message.sent conservando el secreto y sin exponerlo', async () => {
    let putBody: Record<string, unknown> | null = null;
    stubZernio([SUB_SIN_SENT], (b) => { putBody = b; });
    const r = await ensureZernioMessageSentSubscription(env(), '/api/webhooks/zernio/messenger');
    expect(r.status).toBe('updated');
    expect(putBody).not.toBeNull();
    expect((putBody as unknown as Record<string, unknown>).events).toContain('message.sent');
    expect((putBody as unknown as Record<string, unknown>).secret).toBe(SUB_SECRET);
    expect(JSON.stringify(r)).not.toContain(SUB_SECRET);
    const target = r.subscriptions.find((s) => s.id === 'sub-1');
    expect(target?.events).toContain('message.sent');
    expect(target?.eventsBefore).toEqual(['message.received', 'account.connected']);
  });

  it('si ya trae message.sent no escribe nada', async () => {
    const fetchMock = stubZernio([{ ...SUB_SIN_SENT, events: ['message.received', 'message.sent'] }]);
    const r = await ensureZernioMessageSentSubscription(env(), '/api/webhooks/zernio/messenger');
    expect(r.status).toBe('already');
    expect(fetchMock.mock.calls.some((c) => (c[1] as { method?: string })?.method === 'PUT')).toBe(false);
  });

  it('sin suscripción a nuestro webhook reporta not_found', async () => {
    stubZernio([{ ...SUB_SIN_SENT, _id: 'sub-9', url: 'https://otro.example/webhook' }]);
    const r = await ensureZernioMessageSentSubscription(env(), '/api/webhooks/zernio/messenger');
    expect(r.status).toBe('not_found');
  });

  it('listar nunca expone el secreto', async () => {
    stubZernio([SUB_SIN_SENT]);
    const r = await listZernioWebhookSubscriptions(env());
    expect(r.status).toBe('ok');
    expect(JSON.stringify(r)).not.toContain(SUB_SECRET);
  });
});

describe('processZernioWebhookEnsure (bandera D1)', () => {
  it('con bandera: actualiza, guarda resultado y borra la bandera', async () => {
    const db = new FakeD1();
    db.set('ops_zernio_webhook_ensure', '{"requested_at":"2026-12-18T23:39:00Z"}');
    stubZernio([SUB_SIN_SENT]);
    await processZernioWebhookEnsure(env(db));
    expect(db.get('ops_zernio_webhook_ensure')).toBeNull();
    const result = JSON.parse(db.get('ops_zernio_webhook_ensure_result') ?? '{}') as {
      status: string;
    };
    expect(result.status).toBe('updated');
  });

  it('sin bandera no llama a Zernio', async () => {
    const db = new FakeD1();
    const fetchMock = stubZernio([SUB_SIN_SENT]);
    await processZernioWebhookEnsure(env(db));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
