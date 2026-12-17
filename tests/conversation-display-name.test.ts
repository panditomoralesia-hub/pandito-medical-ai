/**
 * Bandeja «Contacto, contacto, contacto» (2026-12-17): la lista solo
 * mostraba patients.full_name vía patient_id, que solo se enlaza al
 * agendar. Zernio sí manda sender.name/participantName y se tiraba.
 * Ahora se guarda en conversations.display_name (0007) y la lista
 * resuelve ficha > intake > perfil. Datos sintéticos.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IntegrationEnv } from '../worker/integrations/types';
import { webhooksRouter } from '../worker/routes/webhooks';
import { cleanDisplayName } from '../worker/lib/patient-name';

const API_KEY = 'zernio-api-key-de-prueba-1234567890';
const WEBHOOK_SECRET = 'zernio-webhook-secret-de-prueba-123456';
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
  constructor() {
    this.raw.exec('PRAGMA foreign_keys = ON;');
    for (const f of [
      '0001_init.sql', '0002_fixes.sql',
      '0003_zernio_provider_identities.sql', '0006_booking_intakes.sql',
      '0007_conversation_display_name.sql',
    ]) {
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
    this.raw.prepare(
      `INSERT INTO settings (tenant_id, key, value, is_public)
       VALUES ('tenant-1', 'messenger-provider', ?, 0)`,
    ).run(JSON.stringify({ active: 'zernio', shadow: [] }));
  }
  prepare(sql: string) { return new Stmt(this.raw, sql); }
  async batch() { return []; }
  one(sql: string, ...binds: unknown[]): Row | null {
    return (this.raw.prepare(sql).all(...binds.map(norm)) as Row[])
      .map((r) => ({ ...r }))[0] ?? null;
  }
}

function makeEnv(db: RealD1): IntegrationEnv {
  return {
    DB: db as unknown as D1Database,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://recepcionmedica.com',
    META_PAGE_ID: PAGE_ID,
    ZERNIO_API_KEY: API_KEY,
    ZERNIO_WEBHOOK_SECRET: WEBHOOK_SECRET,
  } as IntegrationEnv;
}

function postZernio(env: IntegrationEnv, body: unknown) {
  const raw = JSON.stringify(body);
  const signature = createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex');
  return webhooksRouter.request('/zernio/messenger', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Zernio-Signature': signature },
    body: raw,
  }, env as never);
}

const event = (sender: Record<string, unknown>, mid: string) => ({
  id: `evt_${mid}`,
  event: 'message.received',
  timestamp: new Date().toISOString(),
  account: { accountId: 'acc_1', profileId: 'prof_1', platform: 'facebook', pageId: PAGE_ID },
  profiles: [{ id: 'prof_1', externalId: 'ginecologia' }],
  conversation: {
    id: 'conv_zernio_1', platformConversationId: PSID, participantId: PSID,
    participantName: 'Nombre Participante Sintético',
  },
  message: {
    id: `msg_${mid}`, conversationId: 'conv_zernio_1',
    platformMessageId: mid, text: 'Hola, ¿cuánto cuesta el chequeo?',
    attachments: [], sender, createdAt: new Date().toISOString(),
  },
});

describe('nombre de perfil en la bandeja', () => {
  it('cleanDisplayName acepta apodo de una palabra y rechaza basura', () => {
    expect(cleanDisplayName('  Ana   Rosa ')).toBe('Ana Rosa');
    expect(cleanDisplayName('Lupita')).toBe('Lupita');
    expect(cleanDisplayName('')).toBeNull();
    expect(cleanDisplayName('12345')).toBeNull();
    expect(cleanDisplayName(null)).toBeNull();
    expect(cleanDisplayName('a'.repeat(200))?.length).toBe(80);
  });

  it('webhook Zernio guarda sender.name aunque no haya ficha ni cita', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"id":"out_1"}', { status: 200 })));
    const db = new RealD1();
    const res = await postZernio(makeEnv(db), event(
      { id: PSID, name: 'María Sintética' }, 'mid.display-1',
    ));
    expect(res.status).toBe(202);
    const conv = db.one('SELECT patient_id, display_name FROM conversations');
    expect(conv?.patient_id).toBeNull();
    expect(conv?.display_name).toBe('María Sintética');
  });

  it('sin sender.name cae a conversation.participantName', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"id":"out_1"}', { status: 200 })));
    const db = new RealD1();
    const res = await postZernio(makeEnv(db), event({ id: PSID }, 'mid.display-2'));
    expect(res.status).toBe(202);
    expect(db.one('SELECT display_name FROM conversations')?.display_name)
      .toBe('Nombre Participante Sintético');
  });

  it('la UI ya no rotula «Contacto» y usa displayName', () => {
    const ui = readFileSync('src/admin/views/Conversations.tsx', 'utf8');
    expect(ui).toContain('displayName');
    expect(ui).toContain('Sin nombre aún');
    expect(ui).not.toContain("?? 'Contacto'");
  });
});
