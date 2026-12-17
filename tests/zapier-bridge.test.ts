/**
 * Zapier retirado (2026-12-17): webhook /zapier/messenger = 410
 * bridge_retired aunque el entorno traiga credenciales Zapier, el
 * selector mapea active:'zapier' histórico a Zernio (shadow zapier se
 * descarta, legado sin setting = Meta) y el envío por transporte
 * zapier devuelve not_configured sin llamar a la red.
 * Lo genérico del puente (reintento del cron respeta conversación y
 * DLQ, truncado honesto) se sigue probando sobre Zernio, el transporte
 * vigente. Sin red real ni datos reales: fetch y D1 son stubs.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IntegrationEnv } from '../worker/integrations/types';
import { truncateForMessenger } from '../worker/integrations/zapier-messenger';
import {
  legacyMessengerTransport,
  loadMessengerProvider,
  parseMessengerProviderSetting,
  sendMessengerViaTransport,
} from '../worker/integrations/messenger-transport';
import { sendZernioMessengerMessage } from '../worker/integrations/zernio-messenger';
import {
  processZapierMessengerQueue,
  webhooksRouter,
} from '../worker/routes/webhooks';

const SECRET = 'secreto-puente-zapier-de-prueba-123456';
const PAGE_ID = '1121622451045438';
const PSID = '1234567890123456';
const CATCH_HOOK = 'https://hooks.zapier.com/hooks/catch/123456/abcdef/';
const ZERNIO_KEY = 'zernio-api-key-de-prueba-1234567890';

afterEach(() => {
  vi.unstubAllGlobals();
});

interface Call { sql: string; binds: unknown[] }

interface DbOptions {
  providerSetting?: string;
  seedFailedReply?: boolean;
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
  let outbound: { body: string; metadata_json: string } | null =
    options.seedFailedReply
      ? {
          body: 'Respuesta sintética de Inés',
          metadata_json: JSON.stringify({
            transport: 'zernio',
            send_status: 'failed',
            delivery: 'failed',
            transport_attempts: 1,
            zapier_attempts: 1,
            inbound_at: new Date().toISOString(),
            page_id: PAGE_ID,
            zernio_account_id: 'acc_zernio_1',
            zernio_conversation_id: 'conv_zernio_1',
            webhook_event_key: 'mid.zernio-prueba-1',
          }),
        }
      : null;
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
    if (sql.includes('FROM settings')) {
      return {
        first: options.providerSetting
          ? { value: options.providerSetting }
          : null,
      };
    }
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
    // Credenciales Zapier presentes a propósito: ni así revive.
    ZAPIER_BRIDGE_SECRET: SECRET,
    ZAPIER_OUTBOUND_WEBHOOK_URL: CATCH_HOOK,
    ZERNIO_API_KEY: ZERNIO_KEY,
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

describe('Zapier retirado: endpoint entrante 410', () => {
  it('410 bridge_retired con secreto válido, inválido, página propia o desconocida; nada se encola ni sale', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const variants: Array<{
      body: unknown;
      secret?: string;
      extra?: Partial<IntegrationEnv>;
    }> = [
      { body: example() },
      { body: example(), secret: 'secreto-equivocado-1234567890' },
      { body: { ...example(), psid: PAGE_ID } },
      { body: example(), extra: { META_PAGE_ID: '999999999999999' } },
      // Duplicado/redelivery de un Zap viejo: también 410, sin reenvío.
      { body: example() },
    ];
    for (const variant of variants) {
      const { db, calls } = makeDb();
      const res = await postZapier(
        makeEnv(db, variant.extra),
        variant.body,
        variant.secret,
      );
      expect(res.status).toBe(410);
      await expect(res.json()).resolves.toMatchObject({
        code: 'bridge_retired',
      });
      expect(
        calls.some((c) => c.sql.includes('INSERT OR IGNORE INTO webhook_events')),
      ).toBe(false);
      expect(calls.some((c) => c.sql.includes('INSERT INTO messages'))).toBe(false);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Zapier retirado: selector de transporte', () => {
  it("active zapier histórico se mapea a Zernio y shadow zapier se descarta", () => {
    expect(
      parseMessengerProviderSetting(
        JSON.stringify({ active: 'zapier', shadow: ['zapier', 'zernio'] }),
      ),
    ).toMatchObject({ active: 'zernio', shadow: ['zernio'] });
    expect(
      parseMessengerProviderSetting(
        JSON.stringify({ active: 'meta', shadow: ['zapier'] }),
      ),
    ).toMatchObject({ active: 'meta', shadow: [] });
  });

  it('legado sin setting = Meta, aunque el entorno traiga Zapier configurado', async () => {
    const { db } = makeDb();
    const env = makeEnv(db);
    expect(legacyMessengerTransport(env)).toBe('meta');
    await expect(loadMessengerProvider(env, 'tenant-1')).resolves.toMatchObject({
      active: 'meta',
      explicit: false,
    });
  });

  it('setting histórico active zapier carga como Zernio explícito', async () => {
    const { db } = makeDb({
      providerSetting: JSON.stringify({ active: 'zapier', shadow: ['zapier'] }),
    });
    await expect(
      loadMessengerProvider(makeEnv(db), 'tenant-1'),
    ).resolves.toMatchObject({ active: 'zernio', shadow: [], explicit: true });
  });

  it('envío por transporte zapier: not_configured sin llamar a la red', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { db } = makeDb();
    const result = await sendMessengerViaTransport(makeEnv(db), {
      tenantId: 'tenant-1',
      transport: 'zapier',
      psid: PSID,
      text: 'Hola',
      pageId: PAGE_ID,
      lastInboundAt: new Date().toISOString(),
    });
    expect(result.status).toBe('not_configured');
    expect(result.provider).toBe('zapier');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('respuesta Zernio fallida queda para reintento del cron sin re-correr la IA', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const stub = makeDb({ seedFailedReply: true });
    const summary = await processZapierMessengerQueue(makeEnv(stub.db));
    expect(summary.outbound).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'https://zernio.com/api/v1/inbox/conversations/conv_zernio_1/messages',
    );
    expect((init.headers as Record<string, string>)['Idempotency-Key'])
      .toBe('mid.zernio-prueba-1');
    const sent = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(sent.accountId).toBe('acc_zernio_1');
    expect(sent.message).toBe(stub.outbound!.body);
    const metadata = JSON.parse(stub.lastMetadata!) as Record<string, unknown>;
    expect(metadata.send_status).toBe('sent');
    expect(metadata.delivery).toBe('accepted_by_zernio');
  });
});

describe('Puente vigente (Zernio): reintento respeta conversación y DLQ', () => {
  async function failedReply(options: DbOptions) {
    // Fila saliente Zernio ya fallida (primer intento 500): el cron es
    // quien reintenta; ningún fetch previo en este escenario.
    const fetchMock = vi.fn(async () => new Response('error', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    options.seedFailedReply = true; // mismo objeto: el stub lee aiPaused/status en vivo
    const stub = makeDb(options);
    const env = makeEnv(stub.db);
    expect(fetchMock).not.toHaveBeenCalled();
    return { fetchMock, stub, env };
  }

  it('pausa/toma humana: la respuesta automática no se reenvía y queda cancelled visible', async () => {
    const options: DbOptions = {};
    const { fetchMock, stub, env } = await failedReply(options);
    options.aiPaused = 1;
    const summary = await processZapierMessengerQueue(env);
    expect(summary.outbound).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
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
    expect(fetchMock).not.toHaveBeenCalled();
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
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const metadata = JSON.parse(stub.lastMetadata!) as Record<string, unknown>;
    expect(metadata.send_status).toBe('sent');
    expect(metadata.delivery).toBe('accepted_by_zernio');
  });

  it('intentos agotados: dead_letter terminal, no test_logged', async () => {
    const options: DbOptions = { replyAttempts: 5 };
    const { fetchMock, stub, env } = await failedReply(options);
    await processZapierMessengerQueue(env);
    expect(fetchMock).not.toHaveBeenCalled();
    const metadata = JSON.parse(stub.lastMetadata!) as Record<string, unknown>;
    expect(metadata.send_status).toBe('dead_letter');
    expect(metadata.delivery).toBe('failed');
    expect(String(metadata.detail)).toContain('dead_letter');
  });
});

describe('Truncado honesto (transporte vigente)', () => {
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

  it('aviso largo por Zernio sale recortado y el detail lo dice', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { db } = makeDb();
    const result = await sendZernioMessengerMessage(makeEnv(db), {
      psid: PSID,
      accountId: 'acc_zernio_1',
      conversationId: 'conv_zernio_1',
      text: 'aviso '.repeat(500),
      lastInboundAt: new Date().toISOString(),
    });
    expect(result.status).toBe('sent');
    expect(result.detail).toContain('accepted_by_zernio');
    expect(result.detail).toContain('recortado');
    const sent = JSON.parse(
      String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    ) as { message: string };
    expect(sent.message.length).toBeLessThanOrEqual(2000);
    expect(sent.message).toContain('mensaje recortado');
  });
});
