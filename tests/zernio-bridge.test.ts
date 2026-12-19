/**
 * Zernio sombra/piloto (autorizado 2026-12-16): firma HMAC, sombra sin
 * responder, activo responde una sola vez por Zernio, standby/adjunto
 * seguros y Zapier retirado (webhook 410; setting histórico
 * active:'zapier' se mapea a Zernio, nunca lo reactiva).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IntegrationEnv } from '../worker/integrations/types';
import { webhooksRouter } from '../worker/routes/webhooks';
import { sendZernioMessengerMessage } from '../worker/integrations/zernio-messenger';

const API_KEY = 'zernio-api-key-de-prueba-1234567890';
const WEBHOOK_SECRET = 'zernio-webhook-secret-de-prueba-123456';
const ZAPIER_SECRET = 'secreto-puente-zapier-de-prueba-123456';
const PAGE_ID = '1121622451045438';
const PSID = '1234567890123456';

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
  constructor(withZernioTable = true) {
    this.raw.exec('PRAGMA foreign_keys = ON;');
    const files = withZernioTable
      ? ['0001_init.sql', '0002_fixes.sql', '0003_zernio_provider_identities.sql']
      : ['0001_init.sql', '0002_fixes.sql'];
    for (const f of files) {
      this.raw.exec(readFileSync(join(process.cwd(), 'migrations', f), 'utf8'));
    }
    this.raw.prepare(
      `INSERT INTO tenants (id, slug, name, status, timezone)
       VALUES ('tenant-1', 'ginecologia', 'Ginecología Integral Gto', 'active', 'America/Mexico_City')`,
    ).run();
    this.raw.prepare(
      `INSERT INTO integrations (id, tenant_id, provider, status, config_json)
       VALUES ('int-1', 'tenant-1', 'meta_messenger', 'configured', ?)`,
    ).run(JSON.stringify({ page_id: PAGE_ID }));
  }
  prepare(sql: string) { return new Stmt(this.raw, sql); }
  async batch() { return []; }
  setProvider(value: unknown) {
    this.raw.prepare(
      `INSERT INTO settings (tenant_id, key, value, is_public)
       VALUES ('tenant-1', 'messenger-provider', ?, 0)
       ON CONFLICT (tenant_id, key) DO UPDATE SET value = excluded.value`,
    ).run(JSON.stringify(value));
  }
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
    ZERNIO_API_KEY: API_KEY,
    ZERNIO_WEBHOOK_SECRET: WEBHOOK_SECRET,
    ZAPIER_BRIDGE_SECRET: ZAPIER_SECRET,
    ZAPIER_OUTBOUND_WEBHOOK_URL: 'https://hooks.zapier.com/hooks/catch/123456/abcdef/',
    ...extra,
  } as IntegrationEnv;
}

const event = (over: Record<string, unknown> = {}) => ({
  id: 'evt_zernio_1',
  event: 'message.received',
  timestamp: new Date().toISOString(),
  account: {
    accountId: 'acc_zernio_1',
    profileId: 'prof_1',
    platform: 'facebook',
    pageId: PAGE_ID,
  },
  profiles: [{ id: 'prof_1', externalId: 'ginecologia' }],
  conversation: {
    id: 'conv_zernio_1',
    platformConversationId: PSID,
    participantId: PSID,
  },
  message: {
    id: 'msg_zernio_1',
    conversationId: 'conv_zernio_1',
    platformMessageId: 'mid.zernio-1',
    text: 'Hola, ¿cuánto cuesta el chequeo?',
    attachments: [],
    sender: { id: PSID },
    createdAt: new Date().toISOString(),
  },
  ...over,
});

function postZernio(env: IntegrationEnv, body: unknown, secret = WEBHOOK_SECRET) {
  const raw = JSON.stringify(body);
  const signature = createHmac('sha256', secret).update(raw).digest('hex');
  return webhooksRouter.request('/zernio/messenger', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Zernio-Signature': signature,
    },
    body: raw,
  }, env as never);
}

describe('Zernio sombra por defecto', () => {
  it('registra metadatos redactados, guarda mapeo y no responde', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    const res = await postZernio(makeEnv(db), event());
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ shadow: true, recorded: true, replied: false });
    expect(fetchMock).not.toHaveBeenCalled();
    const row = db.one(`SELECT event_type, payload_json FROM webhook_events`);
    expect(row?.event_type).toBe('zernio_shadow');
    expect(String(row?.payload_json)).not.toContain('cuánto cuesta');
    expect(String(row?.payload_json)).not.toContain(PSID);
    expect(JSON.parse(String(row?.payload_json))).toMatchObject({
      transport: 'zernio', mode: 'shadow', replied: false,
      platform_message_id_present: true,
    });
    expect(db.one(`SELECT COUNT(*) AS n FROM conversations`)?.n).toBe(0);
    const identity = db.one(
      `SELECT external_account_id, external_conversation_id FROM provider_identities`,
    );
    expect(identity).toMatchObject({
      external_account_id: 'acc_zernio_1',
      external_conversation_id: 'conv_zernio_1',
    });
    // Redelivery: duplicado sin segundo registro.
    const again = await postZernio(makeEnv(db), event());
    expect(await again.json()).toMatchObject({ duplicate: true, recorded: false });
  });

  it('sombra no responde y el webhook Zapier retirado da 410 sin encolar', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    await postZernio(makeEnv(db), event());
    const zap = await webhooksRouter.request('/zapier/messenger', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Pandito-Zapier-Secret': ZAPIER_SECRET,
      },
      body: JSON.stringify({
        text: 'Hola, ¿cuánto cuesta el chequeo?',
        page_id: PAGE_ID, psid: PSID,
        message_id: 'mid.zernio-1', timestamp: Date.now(),
      }),
    }, makeEnv(db) as never);
    expect(zap.status).toBe(410);
    expect(await zap.json()).toMatchObject({ code: 'bridge_retired' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.one(`SELECT COUNT(*) AS n FROM conversations`)?.n).toBe(0);
  });

  it('firma mala 401, sin secreto 503, tenant mismatch 202 ignorado, standby no responde', async () => {
    const db = new RealD1();
    expect((await postZernio(makeEnv(db), event(), 'secreto-malo-12345678901234')).status).toBe(401);
    expect((await postZernio(makeEnv(db, { ZERNIO_WEBHOOK_SECRET: undefined }), event())).status).toBe(503);
    const mismatch = event({ profiles: [{ id: 'prof_x', externalId: 'otro-consultorio' }] });
    const mismatchRes = await postZernio(makeEnv(db), mismatch);
    expect(mismatchRes.status).toBe(202);
    expect(await mismatchRes.json()).toMatchObject({ ignored: 'tenant_mismatch', replied: false });
    db.setProvider({ active: 'zernio', shadow: [] });
    const standby = event({ id: 'evt_standby', metadata: { standby: true } });
    const res = await postZernio(makeEnv(db), standby);
    expect(await res.json()).toMatchObject({ standby: true, replied: false });
    expect(db.one('SELECT ai_paused, status FROM conversations')).toMatchObject({ ai_paused: 1, status: 'pending' });
  });

  it('sombra sobrevive sin tabla provider_identities (pre-migración)', async () => {
    const db = new RealD1(false);
    const res = await postZernio(makeEnv(db), event());
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ shadow: true, replied: false });
  });
});

describe('Zernio activo (piloto)', () => {
  it('responde una sola vez por Zernio y Zapier retirado da 410', async () => {
    const fetchMock = vi.fn(async () => new Response('{"id":"out_1"}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    db.setProvider({ active: 'zernio', shadow: [] });
    const res = await postZernio(makeEnv(db), event());
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ queued: true, replied: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://zernio.com/api/v1/inbox/conversations/conv_zernio_1/messages');
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe('mid.zernio-1');
    expect(JSON.parse(String(init.body))).toMatchObject({ accountId: 'acc_zernio_1' });
    const outbound = db.one(
      `SELECT status, metadata_json FROM messages WHERE direction='outbound'`,
    );
    expect(outbound?.status).toBe('sent');
    expect(JSON.parse(String(outbound?.metadata_json))).toMatchObject({
      transport: 'zernio', delivery: 'accepted_by_zernio',
    });
    // Redelivery mismo evento: duplicado, sin segunda respuesta.
    const again = await postZernio(makeEnv(db), event());
    expect(await again.json()).toMatchObject({ duplicate: true, replied: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Zapier retirado: 410, sin doble respuesta.
    const zap = await webhooksRouter.request('/zapier/messenger', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Pandito-Zapier-Secret': ZAPIER_SECRET,
      },
      body: JSON.stringify({
        text: 'Hola otra vez', page_id: PAGE_ID, psid: PSID,
        message_id: 'mid.zapier-dup', timestamp: Date.now(),
      }),
    }, makeEnv(db) as never);
    expect(zap.status).toBe(410);
    expect(await zap.json()).toMatchObject({ code: 'bridge_retired' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ráfaga social 20:30: 3 saludos seguidos = 1 respuesta; repetido espaciado se suprime', async () => {
    const fetchMock = vi.fn(async () => new Response('{"id":"out_social"}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    db.setProvider({ active: 'zernio', shadow: [] });
    db.raw.prepare(
      `INSERT INTO settings (tenant_id, key, value, is_public) VALUES ('tenant-1','ai-settings',?,0)`,
    ).run(JSON.stringify({ enabled: true, assistantName: 'Inés Carranza' }));
    const env = makeEnv(db, {
      INES_DEBOUNCE_MS: '60',
      DEEPSEEK_API_KEY: 'clave-falsa-de-prueba',
    } as Partial<IntegrationEnv>);
    const social = (n: number, text: string) => event({
      id: `evt_social_${n}`,
      message: {
        id: `msg_social_${n}`, conversationId: 'conv_zernio_1',
        platformMessageId: `mid.social-${n}`, text,
        attachments: [], sender: { id: PSID },
        createdAt: new Date().toISOString(),
      },
    });
    const responses = await Promise.all([
      postZernio(env, social(1, 'Hola cómo estás')),
      postZernio(env, social(2, 'Bien y tu')),
      postZernio(env, social(3, 'Que haciendo')),
    ]);
    expect(responses.map((r) => r.status)).toEqual([202, 202, 202]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(db.one(`SELECT COUNT(*) AS n FROM messages WHERE direction='outbound'`)?.n).toBe(1);
    expect(db.query(`SELECT status, error FROM webhook_events ORDER BY created_at`)).toEqual([
      { status: 'processed', error: null },
      { status: 'ignored', error: 'coalesced_into_batch' },
      { status: 'ignored', error: 'coalesced_into_batch' },
    ]);
    const inbound = db.one(`SELECT body FROM messages WHERE direction='inbound' ORDER BY created_at LIMIT 1`);
    expect(String(inbound?.body)).toContain('Hola cómo estás');
    expect(String(inbound?.body)).toContain('Que haciendo');

    // Espaciado pero dentro de la ventana social corta: sin otra respuesta.
    const again = await postZernio(env, social(4, 'Que haciendo'));
    expect(again.status).toBe(202);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(db.one(`SELECT COUNT(*) AS n FROM messages WHERE direction='outbound'`)?.n).toBe(1);
    const suppressed = db.one(
      `SELECT metadata_json FROM messages WHERE direction='inbound' ORDER BY created_at DESC LIMIT 1`,
    );
    expect(JSON.parse(String(suppressed?.metadata_json))).toMatchObject({
      social_repeat_suppressed: true,
    });
  });

  it('responde con el contexto del recordatorio aunque DeepSeek no esté configurado', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response('{"id":"out_prueba"}', { status: 200 }),
    );
    fetchMock.mockResolvedValueOnce(new Response('{"id":"out_recordatorio"}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    db.setProvider({ active: 'zernio', shadow: [] });
    const env = makeEnv(db);
    await postZernio(env, event());
    db.raw.prepare(`UPDATE messages SET body = ? WHERE direction = 'outbound'`).run(
      'Le recordamos su cita 😊\n📅 Fecha: lunes, 21 de diciembre\n🕐 Hora: 5:20 p.m.',
    );
    fetchMock.mockClear();

    const initial = event();
    const response = await postZernio(env, event({
      id: 'evt_saludo_sin_modelo',
      message: {
        ...initial.message,
        id: 'msg_saludo_sin_modelo',
        platformMessageId: 'mid.saludo-sin-modelo',
        text: 'Buenas tardes',
      },
    }));

    expect(response.status).toBe(202);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, request] = fetchMock.mock.calls[0];
    expect(url).toContain('zernio.com');
    expect(JSON.parse(String(request.body))).toMatchObject({
      message: 'Buenas tardes 😊 ¿Todo correcto con su cita del lunes, 21 de diciembre a las 5:20 p.m. o necesita algún cambio?',
    });
  });

  it('adjunto sin texto activo deriva a humano sin interpretarlo', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    db.setProvider({ active: 'zernio', shadow: [] });
    const body = event({
      id: 'evt_foto',
      message: {
        id: 'msg_foto', conversationId: 'conv_zernio_1',
        platformMessageId: 'mid.foto-1', text: '',
        attachments: [{ type: 'image', url: 'https://example.invalid/x.jpg' }],
        sender: { id: PSID }, createdAt: new Date().toISOString(),
      },
    });
    const res = await postZernio(makeEnv(db), body);
    expect(res.status).toBe(202);
    const inbound = db.one(`SELECT body FROM messages WHERE direction='inbound'`);
    expect(String(inbound?.body)).not.toContain('example.invalid');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('filtra plataforma/dirección y candado exacto de cuenta', async () => {
    const db = new RealD1();
    const ig = event({
      id: 'evt_ig',
      message: {
        id: 'msg_ig', conversationId: 'conv_zernio_1',
        platform: 'instagram', direction: 'incoming',
        platformMessageId: 'mid.ig-1', text: 'hola',
        sender: { id: PSID }, createdAt: new Date().toISOString(),
      },
    });
    expect(await (await postZernio(makeEnv(db), ig)).json())
      .toMatchObject({ ignored: 'platform_or_direction', replied: false });
    db.setProvider({
      active: 'zapier', shadow: ['zernio'],
      zernio_account_id: 'acc_esperada', zernio_profile_id: 'prof_1',
    });
    expect(await (await postZernio(makeEnv(db), event({ id: 'evt_lock' }))).json())
      .toMatchObject({ ignored: 'account_mismatch', replied: false });
  });

  it('piloto allowlist con setting histórico active zapier: atiende Zernio y Zapier da 410', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    const pilotHmac = createHmac('sha256', WEBHOOK_SECRET)
      .update(`pilot-psid:${PSID}`).digest('hex');
    db.setProvider({
      active: 'zapier', shadow: ['zernio'],
      zernio_account_id: 'acc_zernio_1', zernio_profile_id: 'prof_1',
      pilot_psid_hmacs: [pilotHmac],
    });
    const res = await postZernio(makeEnv(db), event());
    expect(await res.json()).toMatchObject({ queued: true, replied: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown as [string])[0]))
      .toContain('zernio.com');
    const zap = await webhooksRouter.request('/zapier/messenger', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Pandito-Zapier-Secret': ZAPIER_SECRET,
      },
      body: JSON.stringify({
        text: 'Hola', page_id: PAGE_ID, psid: PSID,
        message_id: 'mid.pilot-zapier', timestamp: Date.now(),
      }),
    }, makeEnv(db) as never);
    expect(zap.status).toBe(410);
    expect(await zap.json()).toMatchObject({ code: 'bridge_retired' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sin rollback a Zapier: active zapier histórico se mapea a Zernio y atiende', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    // Setting anterior al retiro: active zapier -> zernio y shadow
    // zernio deja de ser sombra (es el activo); Zapier no revive.
    db.setProvider({ active: 'zapier', shadow: ['zernio'] });
    const res = await postZernio(makeEnv(db), event());
    expect(await res.json()).toMatchObject({ queued: true, replied: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown as [string])[0]))
      .toContain('zernio.com');
    const outbound = db.one(
      `SELECT metadata_json FROM messages WHERE direction='outbound'`,
    );
    expect(JSON.parse(String(outbound?.metadata_json))).toMatchObject({
      transport: 'zernio', delivery: 'accepted_by_zernio',
    });
  });
});

describe('Envío Zernio directo', () => {
  const base = {
    accountId: 'acc_1', conversationId: 'conv_1', psid: PSID,
    text: 'Hola', idempotencyKey: 'k-1',
    lastInboundAt: new Date().toISOString(),
  };
  it('sin clave not_configured; fuera de ventana blocked; demo test_logged', async () => {
    const db = new RealD1();
    expect((await sendZernioMessengerMessage(
      makeEnv(db, { ZERNIO_API_KEY: undefined }), base,
    )).status).toBe('not_configured');
    expect((await sendZernioMessengerMessage(makeEnv(db), {
      ...base, lastInboundAt: new Date(Date.now() - 25 * 3600_000).toISOString(),
    })).status).toBe('skipped_window');
    expect((await sendZernioMessengerMessage(
      makeEnv(db, { DEMO_MODE: 'true' }), base,
    )).status).toBe('test_logged');
  });

  it('timeout tras despachar = unknown_maybe_sent (reintento misma clave)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    const db = new RealD1();
    const result = await sendZernioMessengerMessage(makeEnv(db), base);
    expect(result.status).toBe('unknown_maybe_sent');
    expect(result.provider).toBe('zernio');
  });
});

describe('Zernio v2 Standard Webhooks', () => {
  it('acepta whsec_ base64 con webhook-id/timestamp/signature y envelope data.object', async () => {
    const db = new RealD1();
    const secretBytes = Buffer.alloc(32, 7);
    const secret = `whsec_${secretBytes.toString('base64')}`;
    const body = {
      id: 'evt_v2_1', type: 'message.received', apiVersion: 2, payloadVersion: 2,
      createdAt: new Date().toISOString(),
      data: {
        accountId: 'acc_zernio_1', pageId: PAGE_ID, zernioMessageId: 'zmsg1',
        conversation: { id: 'conv_zernio_1', platformConversationId: PSID, participantId: PSID },
        object: { id: 'mid.v2-1', type: 'message', conversationId: 'conv_zernio_1', accountId: 'acc_zernio_1', text: 'Hola v2', attachments: [], sender: { id: PSID }, createdAt: new Date().toISOString(), platform: 'facebook', direction: 'incoming' },
      },
    };
    const raw = JSON.stringify(body);
    const ts = String(Math.floor(Date.now()/1000));
    const sig = createHmac('sha256', secretBytes).update(`evt_v2_1.${ts}.${raw}`).digest('base64');
    const res = await webhooksRouter.request('/zernio/messenger', {
      method: 'POST',
      headers: { 'Content-Type':'application/json', 'webhook-id':'evt_v2_1', 'webhook-timestamp':ts, 'webhook-signature':`v1,${sig}` },
      body: raw,
    }, makeEnv(db, { ZERNIO_WEBHOOK_SECRET: secret }) as never);
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ shadow: true, replied: false });
    // Timestamp viejo = 401 fail-closed.
    const oldTs = String(Math.floor(Date.now()/1000)-3600);
    const oldSig = createHmac('sha256', secretBytes).update(`evt_v2_1.${oldTs}.${raw}`).digest('base64');
    const old = await webhooksRouter.request('/zernio/messenger', {
      method: 'POST',
      headers: { 'Content-Type':'application/json', 'webhook-id':'evt_v2_1', 'webhook-timestamp':oldTs, 'webhook-signature':`v1,${oldSig}` },
      body: raw,
    }, makeEnv(db, { ZERNIO_WEBHOOK_SECRET: secret }) as never);
    expect(old.status).toBe(401);
  });
});

describe('Zernio humano externo (Lucy 2026-12-17)', () => {
  it('message.received con sender=página pausa con external_human; eco propio no pausa', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    // Columnas de la migración 0009 ya en producción.
    db.raw.exec(
      'ALTER TABLE conversations ADD COLUMN pause_reason TEXT;' +
      'ALTER TABLE conversations ADD COLUMN paused_at TEXT;',
    );
    db.setProvider({ active: 'zernio', shadow: [] });
    const human = event({
      id: 'evt_human_page',
      message: {
        id: 'msg_human_1', conversationId: 'conv_zernio_1',
        platformMessageId: 'mid.human-1',
        text: 'Espérame tantito, le reviso su caso.',
        attachments: [], sender: { id: PAGE_ID },
        recipient: { id: PSID },
        createdAt: new Date().toISOString(),
      },
    });
    const res = await postZernio(makeEnv(db), human);
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ external_human: true, replied: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      db.one('SELECT ai_paused, status, pause_reason, paused_at FROM conversations'),
    ).toMatchObject({ ai_paused: 1, status: 'open', pause_reason: 'external_human' });
    expect(
      db.one('SELECT paused_at FROM conversations')?.paused_at,
    ).toBeTruthy();
    expect(
      db.one(`SELECT sender_type FROM messages WHERE direction='outbound'`),
    ).toMatchObject({ sender_type: 'human' });

    // Eco propio de Inés (mismo cuerpo reciente / mid ya guardado):
    // no se registra como humano ni cambia la pausa.
    db.raw.prepare(
      `INSERT INTO messages (id, tenant_id, conversation_id, channel, direction, sender_type, external_message_id, body, metadata_json, status, created_at)
       SELECT 'msg-own', tenant_id, id, 'messenger', 'outbound', 'ai', 'mid.own-1', 'Respuesta de Inés sintética', '{}', 'sent', ?
       FROM conversations`,
    ).run(new Date().toISOString());
    const echo = event({
      id: 'evt_own_echo',
      event: 'message.sent',
      message: {
        id: 'msg_own_echo', conversationId: 'conv_zernio_1',
        platformMessageId: 'mid.own-1',
        text: 'Respuesta de Inés sintética',
        attachments: [], sender: { id: PAGE_ID },
        recipient: { id: PSID },
        createdAt: new Date().toISOString(),
      },
    });
    const echoRes = await postZernio(makeEnv(db), echo);
    expect(await echoRes.json()).toMatchObject({ ignored: 'own_echo', replied: false });
    expect(
      db.one(`SELECT COUNT(*) AS n FROM messages WHERE sender_type='human'`)?.n,
    ).toBe(1);
  });

  it('variante sender_type human / is_echo también pausa sin responder', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    db.setProvider({ active: 'zernio', shadow: [] });
    const human = event({
      id: 'evt_human_type',
      message: {
        id: 'msg_human_2', conversationId: 'conv_zernio_1',
        platformMessageId: 'mid.human-2',
        text: 'Le atiendo yo directamente.',
        attachments: [], sender: { id: PSID }, sender_type: 'human',
        is_echo: true,
        createdAt: new Date().toISOString(),
      },
    });
    const res = await postZernio(makeEnv(db), human);
    expect(await res.json()).toMatchObject({ external_human: true, replied: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.one('SELECT ai_paused FROM conversations')).toMatchObject({ ai_paused: 1 });
  });
});
