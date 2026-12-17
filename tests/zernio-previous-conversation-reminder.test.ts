/**
 * Regresión 2026-12-17: recordatorios Messenger de hoy 9:00 a. m.
 * murieron en not_configured porque las conversaciones nacieron antes
 * del corte a Zernio y no traían mapeo accountId/conversationId.
 * - Dentro de ventana: descubrir por PSID exacto en el inbox de
 *   Zernio, guardar el mapeo y enviar una sola vez.
 * - Fuera de ventana: skipped_window (rescate a correo), sin llamar
 *   a Zernio ni descubrir nada; nunca HUMAN_AGENT automático.
 * - Ambigüedad o ausencia: not_configured honesto, cero envíos.
 * - Fallo transitorio de la búsqueda: failed reintentable.
 * Datos 100% sintéticos; fetch es stub, cero red real.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { sendMessengerViaTransport } from '../worker/integrations/messenger-transport';
import type { IntegrationEnv } from '../worker/integrations/types';

const PAGE_ID = '1121622451045438';
const PSID = '1234567890123456';
const NOW = new Date('2026-12-17T15:00:00.000Z'); // 9:00 a. m. CST

afterEach(() => vi.unstubAllGlobals());

type Row = Record<string, unknown>;
class Stmt {
  binds: (string | number | null)[] = [];
  constructor(private db: DatabaseSync, private sql: string) {}
  bind(...args: unknown[]) {
    this.binds = args.map((v) =>
      v === undefined || v === null ? null : (v as string | number),
    );
    return this;
  }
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

class MiniD1 {
  readonly raw = new DatabaseSync(':memory:');
  constructor() {
    this.raw.exec(`
      CREATE TABLE settings (tenant_id TEXT, key TEXT, value TEXT, is_public INTEGER,
        PRIMARY KEY (tenant_id, key));
      CREATE TABLE provider_identities (
        id TEXT PRIMARY KEY, tenant_id TEXT, provider TEXT, page_id TEXT,
        psid TEXT, external_account_id TEXT, external_conversation_id TEXT,
        external_profile_id TEXT, conversation_id TEXT,
        created_at TEXT, updated_at TEXT,
        UNIQUE (tenant_id, provider, page_id, psid));
    `);
    this.raw.prepare(
      `INSERT INTO settings VALUES ('tenant-1','messenger-provider',?,0)`,
    ).run(JSON.stringify({ active: 'zernio', shadow: [] }));
  }
  prepare(sql: string) { return new Stmt(this.raw, sql); }
  async batch() { return []; }
  identity() {
    return this.raw.prepare(
      `SELECT external_account_id, external_conversation_id, page_id FROM provider_identities`,
    ).get() as Row | undefined;
  }
}

function makeEnv(db: MiniD1): IntegrationEnv {
  return {
    DB: db as unknown as D1Database,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    META_PAGE_ID: PAGE_ID,
    ZERNIO_API_KEY: 'zernio-api-key-de-prueba-1234567890',
    ZERNIO_WEBHOOK_SECRET: 'zernio-webhook-secret-de-prueba-123456',
  } as IntegrationEnv;
}

const reminder = (lastInboundAt: string) => ({
  tenantId: 'tenant-1',
  transport: 'zernio' as const,
  psid: PSID,
  text: 'Recordatorio sintético de su cita de hoy.',
  pageId: PAGE_ID,
  messageId: 'job-reminder-1',
  idempotencyKey: 'job-reminder-1',
  lastInboundAt,
  now: NOW,
});

const withinWindow = new Date(NOW.getTime() - 2 * 3600_000).toISOString();
const outsideWindow = new Date(NOW.getTime() - 30 * 3600_000).toISOString();

describe('recordatorio Zernio en conversación previa al corte', () => {
  it('descubre por PSID exacto, guarda mapeo y envía una vez', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if ((init?.method ?? 'GET') === 'GET') {
        return new Response(JSON.stringify({
          data: [
            { id: 'conv_otra', accountId: 'acc_1', pageId: PAGE_ID, participantId: '9999999999999999', platform: 'facebook' },
            { id: 'conv_previa', accountId: 'acc_1', pageId: PAGE_ID, participantId: PSID, platform: 'facebook' },
          ],
        }), { status: 200 });
      }
      return new Response('{"id":"out_1"}', { status: 200 });
    }));
    const db = new MiniD1();
    const result = await sendMessengerViaTransport(makeEnv(db), reminder(withinWindow));
    expect(result.status).toBe('sent');
    expect(result.detail).toContain('accepted_by_zernio');
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain('GET https://zernio.com/api/v1/inbox/conversations?platform=facebook&limit=100');
    expect(calls[1]).toBe('POST https://zernio.com/api/v1/inbox/conversations/conv_previa/messages');
    expect(db.identity()).toMatchObject({
      external_account_id: 'acc_1',
      external_conversation_id: 'conv_previa',
      page_id: PAGE_ID,
    });
  });

  it('fuera de ventana: skipped_window sin llamar a Zernio (rescate a correo)', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new MiniD1();
    const result = await sendMessengerViaTransport(makeEnv(db), reminder(outsideWindow));
    expect(result.status).toBe('skipped_window');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.identity()).toBeUndefined();
  });

  it('sin coincidencia o ambigua: not_configured honesto, cero envíos', async () => {
    for (const data of [
      [{ id: 'conv_otra', accountId: 'acc_1', pageId: PAGE_ID, participantId: '9999999999999999', platform: 'facebook' }],
      [
        { id: 'conv_a', accountId: 'acc_1', pageId: PAGE_ID, participantId: PSID, platform: 'facebook' },
        { id: 'conv_b', accountId: 'acc_2', pageId: PAGE_ID, participantId: PSID, platform: 'facebook' },
      ],
      // Misma paciente en otra Page no cuenta.
      [{ id: 'conv_x', accountId: 'acc_1', pageId: '0000000000000000', participantId: PSID, platform: 'facebook' }],
    ]) {
      const fetchMock = vi.fn(async () =>
        new Response(JSON.stringify({ data }), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      const db = new MiniD1();
      const result = await sendMessengerViaTransport(makeEnv(db), reminder(withinWindow));
      expect(result.status).toBe('not_configured');
      expect(fetchMock).toHaveBeenCalledTimes(1); // solo la búsqueda
      expect(db.identity()).toBeUndefined();
      vi.unstubAllGlobals();
    }
  });

  it('búsqueda con HTTP 500: failed reintentable, no enviado', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('error', { status: 500 })));
    const db = new MiniD1();
    const result = await sendMessengerViaTransport(makeEnv(db), reminder(withinWindow));
    expect(result.status).toBe('failed');
    expect(db.identity()).toBeUndefined();
  });
});
