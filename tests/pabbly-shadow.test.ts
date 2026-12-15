/**
 * Pabbly modo sombra (autorizado 2026-12-15): registra metadatos
 * redactados y deduplica, sin IA, sin conversación y sin responder.
 * Zapier sigue siendo el transporte real.
 */
import { describe, expect, it } from 'vitest';
import type { IntegrationEnv } from '../worker/integrations/types';
import { webhooksRouter } from '../worker/routes/webhooks';

const SECRET = 'secreto-pabbly-sombra-de-prueba-1234567890';
const PAGE_ID = '1121622451045438';
const PSID = '1234567890123456';

interface Call { sql: string; binds: unknown[] }

function makeDb() {
  const calls: Call[] = [];
  const webhookIds = new Set<string>();
  const rateCounts = new Map<string, number>();
  const db = {
    prepare(sql: string) {
      let binds: unknown[] = [];
      const stmt = {
        bind(...b: unknown[]) { binds = b; return stmt; },
        async first() {
          calls.push({ sql, binds });
          if (sql.includes('INSERT INTO rate_limits')) {
            const key = String(binds[0]);
            const count = (rateCounts.get(key) ?? 0) + 1;
            rateCounts.set(key, count);
            return { count, window_start: String(binds[1]) };
          }
          return null;
        },
        async all() {
          calls.push({ sql, binds });
          if (sql.includes('FROM integrations')) {
            return {
              results: [{
                tenant_id: 'tenant-1',
                slug: 'ginecologia',
                name: 'Ginecología Integral Gto',
                config_json: JSON.stringify({ page_id: PAGE_ID }),
              }],
            };
          }
          return { results: [] };
        },
        async run() {
          calls.push({ sql, binds });
          if (sql.includes('INSERT OR IGNORE INTO webhook_events')) {
            const id = String(binds[2]);
            if (webhookIds.has(id)) return { meta: { changes: 0 } };
            webhookIds.add(id);
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 1 } };
        },
      };
      return stmt;
    },
    async batch() { return []; },
  };
  return { db: db as unknown as D1Database, calls };
}

function makeEnv(db: D1Database, secret: string | undefined = SECRET, omitSecret = false): IntegrationEnv {
  return {
    DB: db,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    META_PAGE_ID: PAGE_ID,
    PABBLY_BRIDGE_SECRET: omitSecret ? undefined : secret,
  } as IntegrationEnv;
}

async function post(env: IntegrationEnv, body: unknown, secret?: string) {
  return webhooksRouter.request(
    '/pabbly/messenger',
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(secret ? { 'x-pandito-pabbly-secret': secret } : {}),
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    },
    env,
  );
}

const base = {
  recipient_id: PAGE_ID,
  sender_id: PSID,
  message_id: 'mid-pabbly-1',
  text: 'Hola, quiero información',
  timestamp: Date.now(),
};

describe('Pabbly modo sombra', () => {
  it('registra metadatos redactados sin texto/PSID en claro y sin responder', async () => {
    const { db, calls } = makeDb();
    const res = await post(makeEnv(db), base, SECRET);
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ shadow: true, recorded: true, duplicate: false, replied: false });
    const insert = calls.find((c) => c.sql.includes('INSERT OR IGNORE INTO webhook_events'));
    expect(insert).toBeTruthy();
    expect(String(insert!.binds[2])).toMatch(/^pabbly-shadow:[0-9a-f]{64}$/);
    const payload = String(insert!.binds[3]);
    expect(payload).not.toContain('Hola');
    expect(payload).not.toContain(PSID);
    expect(JSON.parse(payload)).toMatchObject({ transport: 'pabbly', mode: 'shadow', has_text: true, replied: false });
    // Nada de conversación/mensaje/cita: solo webhook_events + rate_limits + integrations.
    expect(calls.some((c) => /INSERT.*(conversations|messages|appointments)/.test(c.sql))).toBe(false);
  });

  it('deduplica por message_id', async () => {
    const { db } = makeDb();
    const env = makeEnv(db);
    expect((await post(env, base, SECRET)).status).toBe(202);
    const second = await post(env, base, SECRET);
    expect(await second.json()).toMatchObject({ duplicate: true, recorded: false });
  });

  it('deduplica por hash sender+timestamp+text sin message_id y acepta alias', async () => {
    const { db } = makeDb();
    const env = makeEnv(db);
    const body = { page_id: PAGE_ID, psid: PSID, message: 'hola\n"cita"', time: 1797360000 };
    expect((await post(env, body, SECRET)).status).toBe(202);
    const second = await post(env, body, SECRET);
    expect(await second.json()).toMatchObject({ duplicate: true });
  });

  it('acepta adjunto sin texto', async () => {
    const { db, calls } = makeDb();
    const res = await post(makeEnv(db), {
      page_id: PAGE_ID, sender_id: PSID, id: 'mid-foto',
      attachments: [{ type: 'image', url: 'https://example.invalid/x.jpg' }],
      timestamp: Date.now(),
    }, SECRET);
    expect(res.status).toBe(202);
    const insert = calls.find((c) => c.sql.includes('webhook_events'));
    expect(String(insert!.binds[3])).not.toContain('example.invalid');
    expect(JSON.parse(String(insert!.binds[3]))).toMatchObject({ has_attachment: true, attachment_types: ['image'] });
  });

  it('ignora eco y mensajes propios sin registrar', async () => {
    const { db, calls } = makeDb();
    const env = makeEnv(db);
    const echo = await post(env, { ...base, is_echo: true }, SECRET);
    expect(await echo.json()).toMatchObject({ ignored: 'page_message' });
    const own = await post(env, { ...base, sender_id: PAGE_ID }, SECRET);
    expect(await own.json()).toMatchObject({ ignored: 'page_message' });
    expect(calls.some((c) => c.sql.includes('INSERT OR IGNORE INTO webhook_events'))).toBe(false);
  });

  it('fail-closed sin secreto configurado y 401 con secreto malo', async () => {
    const { db } = makeDb();
    expect((await post(makeEnv(db, undefined, true), base, SECRET)).status).toBe(503);
    expect((await post(makeEnv(db), base, 'malo')).status).toBe(401);
    expect((await post(makeEnv(db), base)).status).toBe(401);
  });

  it('rechaza página desconocida, payload inválido y JSON inválido', async () => {
    const { db } = makeDb();
    const env = makeEnv(db);
    expect((await post(env, { ...base, recipient_id: '999999999999' }, SECRET)).status).toBe(404);
    expect((await post(env, { page_id: PAGE_ID }, SECRET)).status).toBe(400);
    expect((await post(env, '{no-json', SECRET)).status).toBe(400);
  });
});
