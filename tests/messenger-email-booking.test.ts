/**
 * Correo dejado por Messenger -> cita (esquema real + seed):
 * la secretaria pide correo siempre; el modelo nunca lo ve, el
 * backend lo extrae del mensaje entrante, lo guarda en la ficha,
 * la cita nace 'both' y nacen jobs email+messenger de
 * confirmación/recordatorios. Correo OBLIGATORIO: sin correo
 * válido no se agenda nada.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  executeTool,
  extractEmailFromText,
  extractFullNameFromText,
  extractPhoneFromText,
} from '../worker/integrations/deepseek';
import type { IntegrationEnv } from '../worker/integrations/types';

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
  execSync(): number {
    if (/^\s*(SELECT|PRAGMA|WITH)\b/i.test(this.sql)) {
      this.db.prepare(this.sql).all(...this.binds);
      return 0;
    }
    return Number(this.db.prepare(this.sql).run(...this.binds).changes);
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
    return { success: true, meta: { changes: this.execSync(), last_row_id: 0 } };
  }
}

class RealD1 {
  readonly raw = new DatabaseSync(':memory:');
  constructor() {
    this.raw.exec('PRAGMA foreign_keys = ON;');
    for (const f of ['0001_init.sql', '0002_fixes.sql', 'seed-demo.sql']) {
      this.raw.exec(readFileSync(join(process.cwd(), 'migrations', f), 'utf8'));
    }
    // Automations como quedan en vivo tras activar correo.
    const row = this.one(
      `SELECT value FROM settings WHERE tenant_id='tenant-demo' AND key='automations'`,
    );
    const automations = JSON.parse(String(row?.value));
    automations.email = {
      enabled: true, provider: 'resend', status: 'configured',
      apiKeyConfigured: true, domainVerified: true,
      domain: 'citas.recepcionmedica.com',
    };
    for (const k of ['confirmation', 'reminder24h', 'reminder2h']) {
      automations[k] = { enabled: true, channels: ['email', 'messenger'] };
    }
    this.raw.prepare(
      `UPDATE settings SET value=? WHERE tenant_id='tenant-demo' AND key='automations'`,
    ).run(JSON.stringify(automations));
  }
  prepare(sql: string) { return new Stmt(this.raw, sql); }
  async batch(stmts: Stmt[]) {
    this.raw.exec('BEGIN');
    try {
      const out = stmts.map((s) => ({
        success: true, meta: { changes: s.execSync(), last_row_id: 0 },
      }));
      this.raw.exec('COMMIT');
      return out;
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    }
  }
  query(sql: string, ...binds: unknown[]): Row[] {
    return (this.raw.prepare(sql).all(...binds.map(norm)) as Row[]).map((r) => ({ ...r }));
  }
  one(sql: string, ...binds: unknown[]): Row | null { return this.query(sql, ...binds)[0] ?? null; }
}

const PSID = '1234567890123456';

function makeEnv(db: RealD1): IntegrationEnv {
  return {
    DB: db as unknown as D1Database,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://app.recepcionmedica.com',
    META_PAGE_ID: '1121622451045438',
    MESSENGER_TEST_PSID: PSID,
    ZAPIER_BRIDGE_SECRET: 'secreto-puente-zapier-de-prueba-123456',
    ZAPIER_OUTBOUND_WEBHOOK_URL: 'https://hooks.zapier.com/hooks/catch/123456/abcdef/',
    RESEND_API_KEY: 're_clave_de_prueba_no_real',
    RESEND_FROM_EMAIL: 'Ginecología Integral <avisos@citas.recepcionmedica.com>',
  } as IntegrationEnv;
}

function futureSlotIso(): string {
  const d = new Date(Date.now() + 10 * 24 * 3600 * 1000);
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  // 16:40 America/Mexico_City = 22:40 UTC (sin horario de verano).
  d.setUTCHours(22, 40, 0, 0);
  return d.toISOString();
}

function setupConversation(db: RealD1, inbound: string[]) {
  db.raw.prepare(
    `INSERT INTO conversations (id, tenant_id, channel, external_id, status)
     VALUES ('conv-1', 'tenant-demo', 'messenger', ?, 'open')`,
  ).run(PSID);
  inbound.forEach((body, i) => {
    db.raw.prepare(
      `INSERT INTO messages (id, tenant_id, conversation_id, channel, direction, sender_type, body, status, created_at)
       VALUES (?, 'tenant-demo', 'conv-1', 'messenger', 'inbound', 'patient', ?, 'received', ?)`,
    ).run(`msg-${i}`, body, new Date(Date.now() - (inbound.length - i) * 60000).toISOString());
  });
}

async function book(db: RealD1) {
  const service = db.one(
    `SELECT id, clinic_id, doctor_id FROM services
      WHERE tenant_id='tenant-demo' AND is_active=1 ORDER BY sort_order LIMIT 1`,
  );
  return executeTool(
    makeEnv(db),
    {
      tenantId: 'tenant-demo', tenantSlug: 'demo',
      conversationId: 'conv-1', psid: PSID,
      aiSettings: { enabled: true },
    },
    'request_appointment',
    {
      serviceId: service?.id, clinicId: service?.clinic_id,
      doctorId: service?.doctor_id, startAt: futureSlotIso(),
      patientName: 'Oscar Morales Carranza', consentConfirmed: true,
    },
  ) as Promise<Record<string, unknown>>;
}

describe('correo de Messenger guardado en la cita', () => {
  it('extractEmailFromText: último válido, excluye consultorio/remitente', () => {
    expect(extractEmailFromText('mi correo es Ana.Perez@Gmail.com gracias'))
      .toBe('ana.perez@gmail.com');
    expect(extractEmailFromText('escríbanme a ginecologiaintegralgto@gmail.com'))
      .toBeNull();
    expect(extractEmailFromText('no quiero dar correo')).toBeNull();
    expect(extractEmailFromText('viejo@x.com, mejor nuevo@y.mx'))
      .toBe('nuevo@y.mx');
  });

  it('con correo en el chat: ficha + cita both + jobs email/messenger + Resend', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
      String(url).includes('api.resend.com')
        ? new Response(JSON.stringify({ id: 'email-test-1' }), { status: 200 })
        : new Response('{}', { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    setupConversation(db, [
      'Hola quiero agendar mi chequeo',
      'Oscar Javier Morales Carranza',
      'mi teléfono es 477 123 4567',
      'mi correo es paciente.prueba@example.com',
    ]);
    const result = await book(db);
    expect(result.created).toBe(true);
    expect(result.emailSaved).toBe(true);
    expect(result.fullNameSaved).toBe(true);
    expect(result.phoneSaved).toBe(true);
    expect(JSON.stringify(result)).not.toContain('paciente.prueba@example.com');

    const patient = db.one(
      `SELECT p.full_name, p.phone, p.email, p.preferred_channel, p.messenger_psid, a.notify_channel, a.source
         FROM appointments a JOIN patients p ON p.id = a.patient_id
        WHERE a.code = ?`,
      result.code,
    );
    expect(patient?.full_name).toBe('Oscar Javier Morales Carranza');
    expect(patient?.phone).toBe('4771234567');
    expect(patient?.email).toBe('paciente.prueba@example.com');
    expect(patient?.source).toBe('messenger');
    expect(patient?.preferred_channel).toBe('both');
    expect(patient?.messenger_psid).toBe(PSID);
    expect(patient?.notify_channel).toBe('both');

    const jobs = db.query(
      `SELECT channel, recipient, status, payload_json FROM notification_jobs
        WHERE appointment_id = (SELECT id FROM appointments WHERE code = ?)
        ORDER BY channel, scheduled_at`,
      result.code,
    );
    const emailJobs = jobs.filter((j) => j.channel === 'email');
    const messengerJobs = jobs.filter((j) => j.channel === 'messenger');
    expect(emailJobs.length).toBeGreaterThanOrEqual(3);
    expect(messengerJobs.length).toBeGreaterThanOrEqual(3);
    expect(emailJobs.every((j) => j.recipient === 'paciente.prueba@example.com')).toBe(true);
    expect(messengerJobs.every((j) => j.recipient === PSID)).toBe(true);
    // Confirmación por correo despachada de inmediato vía Resend.
    const resendCalls = fetchMock.mock.calls.filter(([u]) =>
      String(u).includes('api.resend.com'),
    );
    expect(resendCalls.length).toBe(1);
    const sent = JSON.parse(String((resendCalls[0] as unknown as [string, RequestInit])[1].body));
    expect(JSON.stringify(sent.to)).toContain('paciente.prueba@example.com');
    expect(emailJobs.some((j) => j.status === 'sent')).toBe(true);
  });

  it('sin correo en el chat: NO agenda, pide correo obligatorio', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    setupConversation(db, [
      'Hola quiero agendar',
      'Oscar Javier Morales Carranza',
      '477 123 4567',
      'no tengo correo, gracias',
    ]);
    const before = db.one(
      `SELECT COUNT(*) AS n FROM appointments WHERE tenant_id='tenant-demo'`,
    );
    const result = await book(db);
    expect(result.created).toBe(false);
    expect(result.emailRequired).toBe(true);
    expect(String(result.error)).toMatch(/obligatorio/i);
    expect(String(result.error)).toMatch(/correo/i);
    const after = db.one(
      `SELECT COUNT(*) AS n FROM appointments WHERE tenant_id='tenant-demo'`,
    );
    expect(after?.n).toBe(before?.n);
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('api.resend.com')))
      .toBe(false);
  });

  it('correo inválido en el chat: tampoco agenda', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    const db = new RealD1();
    setupConversation(db, [
      'Hola quiero agendar',
      'Oscar Javier Morales Carranza',
      '477 123 4567',
      'mi correo es ana@correo',
    ]);
    const result = await book(db);
    expect(result.created).toBe(false);
    expect(result.emailRequired).toBe(true);
  });
  it('extractores: nombre completo y teléfono en servidor', () => {
    expect(extractFullNameFromText('Oscar Javier Morales Carranza'))
      .toBe('Oscar Javier Morales Carranza');
    expect(extractFullNameFromText('me llamo ana maría lópez garcía'))
      .toBe('Ana María López García');
    expect(extractFullNameFromText('quiero agendar una cita')).toBeNull();
    expect(extractPhoneFromText('mi teléfono es 477 123 4567')).toBe('4771234567');
    expect(extractPhoneFromText('+52 477 123 4567')).toBe('4771234567');
    expect(extractPhoneFromText('llamen al 956 509 1964')).toBeNull();
  });

  it('sin nombre completo o sin teléfono: NO agenda', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    const db1 = new RealD1();
    setupConversation(db1, [
      'Hola quiero agendar',
      '477 123 4567',
      'mi correo es paciente.prueba@example.com',
    ]);
    const noName = await executeTool(
      makeEnv(db1),
      {
        tenantId: 'tenant-demo', tenantSlug: 'demo',
        conversationId: 'conv-1', psid: PSID,
        aiSettings: { enabled: true },
      },
      'request_appointment',
      {
        serviceId: db1.one(`SELECT id FROM services WHERE tenant_id='tenant-demo' AND is_active=1 ORDER BY sort_order LIMIT 1`)?.id,
        clinicId: db1.one(`SELECT clinic_id FROM services WHERE tenant_id='tenant-demo' AND is_active=1 ORDER BY sort_order LIMIT 1`)?.clinic_id,
        doctorId: db1.one(`SELECT doctor_id FROM services WHERE tenant_id='tenant-demo' AND is_active=1 ORDER BY sort_order LIMIT 1`)?.doctor_id,
        startAt: futureSlotIso(), patientName: 'Oscar', consentConfirmed: true,
      },
    ) as Record<string, unknown>;
    expect(noName.created).toBe(false);
    expect(noName.fullNameRequired).toBe(true);

    const db2 = new RealD1();
    setupConversation(db2, [
      'Hola quiero agendar',
      'Oscar Javier Morales Carranza',
      'mi correo es paciente.prueba@example.com',
    ]);
    const noPhone = await book(db2);
    expect(noPhone.created).toBe(false);
    expect(noPhone.phoneRequired).toBe(true);
  });

});
