/**
 * Puente Zapier <-> Messenger (autorizado por Pandito el 2026-12-14).
 * Sin red real ni datos reales: fetch y D1 son stubs.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IntegrationEnv } from '../worker/integrations/types';
import {
  sendZapierMessengerMessage,
  truncateForMessenger,
} from '../worker/integrations/zapier-messenger';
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

interface DbOptions {
  knownPage?: boolean;
  conversationStatus?: string;
  aiPaused?: number;
  aiEnabled?: number;
  humanRepliedAfter?: number;
  senderType?: string;
  replyAttempts?: number;
}

function makeDb(options: DbOptions = {}) {
  const calls: Call[] = [];
  const webhookIds = new Set<string>();
  const rateCounts = new Map<string, number>();
  const locks = new Map<string, string>();
  let conversation: Record<string, unknown> | null = null;
  let outbound: { body: string; metadata_json: string } | null = null;
  let lastMetadata: string | null = null;

  const handler = (sql: string, binds: unknown[]) => {
    if (sql.includes('INSERT INTO rate_limits') && sql.includes('RETURNING')) {
      const key = String(binds[0]);
      const count = (rateCounts.get(key) ?? 0) + 1;
      rateCounts.set(key, count);
      return { first: { count, window_start: String(binds[1]) } };
    }
    if (sql.includes('INSERT OR IGNORE INTO rate_limits')) {
      const key = String(binds[0]);
      if (locks.has(key)) return { changes: 0 };
      locks.set(key, String(binds[1]));
      return { changes: 1 };
    }
    if (sql.includes('SELECT window_start FROM rate_limits')) {
      const token = locks.get(String(binds[0]));
      return { first: token ? { window_start: token } : null };
    }
    if (sql.includes('DELETE FROM rate_limits')) {
      locks.delete(String(binds[0]));
      return { changes: 1 };
    }
    if (sql.includes('UPDATE messages SET metadata_json')) {
      lastMetadata = String(binds[0]);
      if (outbound) outbound.metadata_json = lastMetadata;
      return { changes: 1 };
    }
    if (sql.includes('UPDATE messages') && sql.includes('SET status = ?')) {
      lastMetadata = String(binds[2]);
      if (outbound) outbound.metadata_json = lastMetadata;
      return { changes: 1 };
    }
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
      if (!outbound) return { all: [] };
      const metadata = JSON.parse(outbound.metadata_json) as Record<string, unknown>;
      if (options.replyAttempts !== undefined) {
        metadata.zapier_attempts = options.replyAttempts;
      }
      return {
        all: [{
          id: 'msg-out-1',
          tenant_id: 'tenant-1',
          body: outbound.body,
          metadata_json: JSON.stringify(metadata),
          sender_type: options.senderType ?? 'system',
          created_at: new Date().toISOString(),
          psid: PSID,
          conversation_status: options.conversationStatus ?? 'open',
          ai_enabled: options.aiEnabled ?? 1,
          ai_paused: options.aiPaused ?? 0,
          human_replied_after: options.humanRepliedAfter ?? 0,
        }],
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
    get lastMetadata() { return lastMetadata; },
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
    // Solo la cubeta de rate limit por IP: nada encolado ni procesado.
    expect(calls.every((c) => c.sql.includes('rate_limits'))).toBe(true);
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

    const okMeta = JSON.parse(stub.outbound!.metadata_json) as Record<string, unknown>;
    expect(okMeta.delivery).toBe('accepted_by_zapier');
    expect(String(okMeta.detail)).toContain('accepted_by_zapier');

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

describe('Zapier bridge: reintento respeta conversación y DLQ', () => {
  async function failedReply(options: DbOptions) {
    const fetchMock = vi.fn(async () => new Response('error', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    const stub = makeDb(options);
    const env = makeEnv(stub.db);
    const res = await postZapier(env, example());
    expect(res.status).toBe(202);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    return { fetchMock, stub, env };
  }

  it('pausa/toma humana: la respuesta automática no se reenvía y queda cancelled visible', async () => {
    const options: DbOptions = {};
    const { fetchMock, stub, env } = await failedReply(options);
    options.aiPaused = 1;
    const summary = await processZapierMessengerQueue(env);
    expect(summary.outbound).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const metadata = JSON.parse(stub.lastMetadata!) as Record<string, unknown>;
    expect(metadata.send_status).toBe('cancelled');
    expect(metadata.delivery).toBe('failed');
    expect(String(metadata.detail)).toContain('persona tomó la conversación');
  });

  it('conversación cerrada: ni la respuesta manual se reenvía', async () => {
    const options: DbOptions = { senderType: 'human' };
    const { fetchMock, stub, env } = await failedReply(options);
    options.conversationStatus = 'closed';
    await processZapierMessengerQueue(env);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const metadata = JSON.parse(stub.lastMetadata!) as Record<string, unknown>;
    expect(metadata.send_status).toBe('cancelled');
    expect(String(metadata.detail)).toContain('cerrada');
  });

  it('respuesta manual con pausa sí se reintenta (la escribió la persona)', async () => {
    const options: DbOptions = { senderType: 'human', aiPaused: 1 };
    const { fetchMock, stub, env } = await failedReply(options);
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    const summary = await processZapierMessengerQueue(env);
    expect(summary.outbound).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const metadata = JSON.parse(stub.lastMetadata!) as Record<string, unknown>;
    expect(metadata.send_status).toBe('sent');
    expect(metadata.delivery).toBe('accepted_by_zapier');
  });

  it('intentos agotados: dead_letter terminal, no test_logged', async () => {
    const options: DbOptions = { replyAttempts: 5 };
    const { fetchMock, stub, env } = await failedReply(options);
    await processZapierMessengerQueue(env);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const metadata = JSON.parse(stub.lastMetadata!) as Record<string, unknown>;
    expect(metadata.send_status).toBe('dead_letter');
    expect(metadata.delivery).toBe('failed');
    expect(String(metadata.detail)).toContain('dead_letter');
  });
});

describe('Zapier bridge: rate limit y truncado', () => {
  it('rate limit por PSID: el mensaje 21 en un minuto da 429 sin encolar', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const stub = makeDb();
    const env = makeEnv(stub.db);
    for (let i = 0; i < 20; i++) {
      const res = await postZapier(env, { ...example(), message_id: `mid.rl-${i}` });
      expect(res.status).toBe(202);
    }
    const blocked = await postZapier(env, { ...example(), message_id: 'mid.rl-20' });
    expect(blocked.status).toBe(429);
    await expect(blocked.json()).resolves.toMatchObject({ code: 'rate_limited' });
    expect(blocked.headers.get('retry-after')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(20);
  });

  it('truncado honesto: sufijo visible, límite 2000 y sin partir emoji', () => {
    const long = `${'palabra '.repeat(300)}final`;
    const cut = truncateForMessenger(long);
    expect(cut.truncated).toBe(true);
    expect(cut.text.length).toBeLessThanOrEqual(2000);
    expect(cut.text.endsWith('… (mensaje recortado)')).toBe(true);
    const emoji = truncateForMessenger(`${'a'.repeat(1999)}🌸🌸🌸`);
    expect(emoji.text).not.toMatch(/[\uD800-\uDBFF]…/);
    expect(truncateForMessenger('corto')).toEqual({ text: 'corto', truncated: false });
  });

  it('aviso largo por Zapier sale recortado y el detail lo dice', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { db } = makeDb();
    const result = await sendZapierMessengerMessage(makeEnv(db), {
      psid: PSID,
      text: 'aviso '.repeat(500),
      lastInboundAt: new Date().toISOString(),
    });
    expect(result.status).toBe('sent');
    expect(result.detail).toContain('accepted_by_zapier');
    expect(result.detail).toContain('recortado');
    const sent = JSON.parse(
      String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    ) as Record<string, unknown>;
    expect(String(sent.text).length).toBeLessThanOrEqual(2000);
    expect(String(sent.text)).toContain('mensaje recortado');
  });
});
