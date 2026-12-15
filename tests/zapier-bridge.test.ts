/**
 * Puente Zapier <-> Messenger (autorizado por Pandito el 2026-12-14).
 * Sin red real ni datos reales: fetch y D1 son stubs.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IntegrationEnv } from '../worker/integrations/types';
import { sendZapierMessengerMessage } from '../worker/integrations/zapier-messenger';
import {
  processZapierMessengerQueue,
  webhooksRouter,
} from '../worker/routes/webhooks';

const SECRET = 'secreto-puente-zapier-de-prueba-123456';
const PAGE_ID = '1121622451045438';
const PSID = '1234567890123456';
const CATCH_HOOK = 'https://hooks.zapier.com/hooks/catch/123456/abcdef/';

afterEach(() => {
  vi.unstubAllGlobals();
});

interface Call { sql: string; binds: unknown[] }

function makeDb(options: { knownPage?: boolean } = {}) {
  const calls: Call[] = [];
  const webhookIds = new Set<string>();
  let conversation: Record<string, unknown> | null = null;
  let outbound: { body: string; metadata_json: string } | null = null;

  const handler = (sql: string, binds: unknown[]) => {
    if (sql.includes('FROM integrations')) {
      return {
        all: options.knownPage === false
          ? []
          : [{
              tenant_id: 'tenant-1',
              slug: 'demo',
              name: 'Ginecología Integral Gto',
              config_json: JSON.stringify({ page_id: PAGE_ID }),
            }],
      };
    }
    if (sql.includes('INSERT OR IGNORE INTO webhook_events')) {
      const id = String(binds[2]);
      if (webhookIds.has(id)) return { changes: 0 };
      webhookIds.add(id);
      return { changes: 1 };
    }
    if (sql.includes('FROM webhook_events') && sql.includes('external_event_id = ?')) {
      return {
        first: {
          tenant_id: 'tenant-1',
          status: 'processed',
          created_at: new Date().toISOString(),
          payload_json: JSON.stringify({ transport: 'zapier' }),
        },
      };
    }
    if (sql.includes('FROM conversations') && sql.includes('external_id = ?')) {
      return { first: conversation };
    }
    if (sql.includes('FROM patients')) return { first: null };
    if (sql.includes('INSERT OR IGNORE INTO conversations')) {
      conversation = {
        id: binds[0],
        patient_id: null,
        ai_enabled: 1,
        ai_paused: 0,
      };
      return { changes: 1 };
    }
    if (sql.includes('FROM settings')) return { first: null };
    if (sql.includes('SELECT ai_enabled, ai_paused FROM conversations')) {
      return { first: { ai_enabled: 1, ai_paused: 0 } };
    }
    if (sql.includes('INSERT INTO messages') && sql.includes("'outbound'")) {
      outbound = { body: String(binds[5]), metadata_json: String(binds[6]) };
      return { changes: 1 };
    }
    if (sql.includes('FROM messages m') && sql.includes("json_extract(m.metadata_json, '$.transport')")) {
      return {
        all: outbound
          ? [{
              id: 'msg-out-1',
              tenant_id: 'tenant-1',
              body: outbound.body,
              metadata_json: outbound.metadata_json,
              psid: PSID,
            }]
          : [],
      };
    }
    if (sql.includes('FROM webhook_events') && sql.includes("status = 'failed'")) {
      return { all: [] };
    }
    return { changes: 1, first: null, all: [] };
  };

  const db = {
    prepare(sql: string) {
      let binds: unknown[] = [];
      const stmt = {
        bind(...b: unknown[]) {
          binds = b;
          return stmt;
        },
        async first() {
          calls.push({ sql, binds });
          return handler(sql, binds).first ?? null;
        },
        async all() {
          calls.push({ sql, binds });
          return { results: handler(sql, binds).all ?? [] };
        },
        async run() {
          calls.push({ sql, binds });
          return { meta: { changes: handler(sql, binds).changes ?? 1 } };
        },
      };
      return stmt;
    },
    async batch() {
      return [];
    },
  };
  return {
    db: db as unknown as D1Database,
    calls,
    get outbound() { return outbound; },
  };
}

function makeEnv(db: D1Database, extra: Partial<IntegrationEnv> = {}): IntegrationEnv {
  return {
    DB: db,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://recepcionmedica.com',
    META_PAGE_ID: PAGE_ID,
    ZAPIER_BRIDGE_SECRET: SECRET,
    ZAPIER_OUTBOUND_WEBHOOK_URL: CATCH_HOOK,
    ...extra,
  };
}

function postZapier(env: IntegrationEnv, body: unknown, secret = SECRET) {
  return webhooksRouter.request(
    '/zapier/messenger',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Pandito-Zapier-Secret': secret,
      },
      body: JSON.stringify(body),
    },
    env as never,
  );
}

const example = () => ({
  text: 'Hola, ¿cuánto cuesta el chequeo?',
  page_id: PAGE_ID,
  psid: PSID,
  message_id: 'mid.zapier-prueba-1',
  timestamp: Date.now(),
});

describe('Zapier bridge: endpoint entrante', () => {
  it('rechaza secreto inválido y no encola', async () => {
    const { db, calls } = makeDb();
    const res = await postZapier(makeEnv(db), example(), 'secreto-equivocado-1234567890');
    expect(res.status).toBe(401);
    expect(calls.some((c) => c.sql.includes('INSERT OR IGNORE INTO webhook_events'))).toBe(false);
  });

  it('ignora mensajes de la propia página', async () => {
    const { db, calls } = makeDb();
    const res = await postZapier(makeEnv(db), { ...example(), psid: PAGE_ID });
    expect(res.status).toBe(202);
    await expect(res.json()).resolves.toMatchObject({ ignored: 'page_message' });
    expect(calls).toHaveLength(0);
  });

  it('página desconocida: 404 fail-closed, sin caer a otro tenant', async () => {
    const { db } = makeDb({ knownPage: false });
    const res = await postZapier(makeEnv(db, { META_PAGE_ID: '999999999999999' }), example());
    expect(res.status).toBe(404);
  });

  it('encola, responde por Catch Hook y el duplicado no reenvía', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const stub = makeDb();
    const env = makeEnv(stub.db);

    const first = await postZapier(env, example());
    expect(first.status).toBe(202);
    await expect(first.json()).resolves.toMatchObject({ queued: true, duplicate: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(CATCH_HOOK);
    const sent = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(sent.recipient_id).toBe(PSID);
    expect(sent.psid).toBe(PSID);
    expect(typeof sent.text).toBe('string');
    expect(sent.page_id).toBe(PAGE_ID);
    expect(sent.idempotency_key).toBe('mid.zapier-prueba-1');
    expect(sent.bridge_secret).toBe(SECRET);
    // Nunca Graph directo en el transporte Zapier.
    expect(String(url)).not.toContain('graph.facebook.com');

    const duplicate = await postZapier(env, example());
    expect(duplicate.status).toBe(202);
    await expect(duplicate.json()).resolves.toMatchObject({ duplicate: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('si el Catch Hook falla, la respuesta queda para reintento del cron sin re-correr la IA', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('error', { status: 500 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const stub = makeDb();
    const env = makeEnv(stub.db);

    const res = await postZapier(env, example());
    expect(res.status).toBe(202);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(stub.outbound).not.toBeNull();
    const metadata = JSON.parse(stub.outbound!.metadata_json) as Record<string, unknown>;
    expect(metadata.transport).toBe('zapier');
    expect(metadata.send_status).toBe('failed');
    expect(metadata.zapier_attempts).toBe(1);

    const summary = await processZapierMessengerQueue(env);
    expect(summary.outbound).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const retryBody = JSON.parse(String((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body)) as Record<string, unknown>;
    expect(retryBody.text).toBe(stub.outbound!.body);
    expect(retryBody.idempotency_key).toBe('mid.zapier-prueba-1');
  });
});

describe('Zapier bridge: remitente saliente', () => {
  it('en demo no sale a la red', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { db } = makeDb();
    const result = await sendZapierMessengerMessage(
      makeEnv(db, { APP_ENV: 'demo', DEMO_MODE: 'true' }),
      { psid: PSID, text: 'Hola', lastInboundAt: new Date().toISOString() },
    );
    expect(result.status).toBe('test_logged');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('URL que no es Catch Hook de Zapier: not_configured, cero fetch', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { db } = makeDb();
    const result = await sendZapierMessengerMessage(
      makeEnv(db, { ZAPIER_OUTBOUND_WEBHOOK_URL: 'https://example.com/hooks/catch/1/2/' }),
      { psid: PSID, text: 'Hola', lastInboundAt: new Date().toISOString() },
    );
    expect(result.status).toBe('not_configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fuera de ventana de 24 h: skipped_window, cero fetch', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { db } = makeDb();
    const result = await sendZapierMessengerMessage(makeEnv(db), {
      psid: PSID,
      text: 'Hola',
      lastInboundAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
    });
    expect(result.status).toBe('skipped_window');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('prueba controlada: PSID fuera de MESSENGER_TEST_PSID no sale a la red', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { db } = makeDb();
    const result = await sendZapierMessengerMessage(
      makeEnv(db, { MESSENGER_TEST_PSID: '9999999999999999' }),
      { psid: PSID, text: 'Hola', lastInboundAt: new Date().toISOString() },
    );
    expect(result.status).toBe('test_logged');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
