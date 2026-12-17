/**
 * Aviso real de lista de espera P0 (waitlist_available).
 *
 * Todo sintético: SQLite en memoria con migraciones 0001+0002, nombres,
 * correos y PSID inventados, y fetch mockeado solo para Resend/Graph.
 * Cubre cancelar/reagendar por enlace manage, FIFO compatible e
 * idempotente, ventana Messenger de 24 h, fallback a correo y
 * revalidación de que el espacio siga libre antes de enviar.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  cancelByManageToken,
  createAppointment,
  enqueueWaitlistAvailable,
  rescheduleByManageToken,
} from '../worker/booking/appointments';
import { processNotificationJobs } from '../worker/integrations/notifications';
import type { IntegrationEnv } from '../worker/integrations/types';
import type { Env } from '../worker/lib/types';

afterEach(() => vi.unstubAllGlobals());

type Row = Record<string, unknown>;
const norm = (v: unknown): string | number | null =>
  v === undefined || v === null
    ? null
    : typeof v === 'boolean'
      ? v
        ? 1
        : 0
      : typeof v === 'number' || typeof v === 'string'
        ? v
        : String(v);

class Stmt {
  binds: (string | number | null)[] = [];
  constructor(
    private db: DatabaseSync,
    private sql: string,
  ) {}
  bind(...args: unknown[]) {
    this.binds = args.map(norm);
    return this;
  }
  execSync(): number {
    if (/^\s*(SELECT|PRAGMA|WITH)\b/i.test(this.sql)) {
      this.db.prepare(this.sql).all(...this.binds);
      return 0;
    }
    return Number(this.db.prepare(this.sql).run(...this.binds).changes);
  }
  private rows(): Row[] {
    const stmt = this.db.prepare(this.sql);
    if (
      /^\s*(SELECT|PRAGMA|WITH)\b/i.test(this.sql) ||
      /\bRETURNING\b/i.test(this.sql)
    ) {
      return (stmt.all(...this.binds) as Row[]).map((r) => ({ ...r }));
    }
    stmt.run(...this.binds);
    return [];
  }
  async first<T>() {
    return (this.rows()[0] as T) ?? null;
  }
  async all<T>() {
    return {
      results: this.rows() as T[],
      success: true,
      meta: { changes: 0 },
    };
  }
  async run() {
    return {
      success: true,
      meta: { changes: this.execSync(), last_row_id: 0 },
    };
  }
}

class SyntheticD1 {
  readonly raw = new DatabaseSync(':memory:');
  constructor() {
    this.raw.exec('PRAGMA foreign_keys = ON;');
    for (const f of ['0001_init.sql', '0002_fixes.sql']) {
      this.raw.exec(
        readFileSync(join(process.cwd(), 'migrations', f), 'utf8'),
      );
    }
  }
  prepare(sql: string) {
    return new Stmt(this.raw, sql);
  }
  async batch(stmts: Stmt[]) {
    this.raw.exec('BEGIN');
    try {
      const out = stmts.map((s) => ({
        success: true,
        meta: { changes: s.execSync(), last_row_id: 0 },
      }));
      this.raw.exec('COMMIT');
      return out;
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    }
  }
  one(sql: string, ...binds: unknown[]): Row | null {
    const rows = this.raw.prepare(sql).all(...binds.map(norm)) as Row[];
    return rows[0] ? { ...rows[0] } : null;
  }
  all(sql: string, ...binds: unknown[]): Row[] {
    return (this.raw.prepare(sql).all(...binds.map(norm)) as Row[]).map(
      (r) => ({ ...r }),
    );
  }
  insert(sql: string, ...binds: unknown[]) {
    this.raw.prepare(sql).run(...binds.map(norm));
  }
}

const TENANT = 'tenant-sintetico-espera';
const SLUG = 'clinica-sintetica-espera';
const NOW = new Date('2027-01-04T14:00:00.000Z'); // lunes 08:00 local
const SLOT_START = '2027-01-04T22:40:00.000Z'; // 16:40 local
const SLOT_END = '2027-01-04T23:20:00.000Z'; // 17:20 local
const NEXT_START = '2027-01-04T23:20:00.000Z'; // 17:20 local
const PSID = '1234567890123456';

function makeWorld() {
  const db = new SyntheticD1();
  db.insert(
    `INSERT INTO tenants (id, slug, name, status, timezone, is_demo)
     VALUES (?, ?, 'Clínica Sintética Espera', 'active',
             'America/Mexico_City', 0)`,
    TENANT,
    SLUG,
  );
  db.insert(
    `INSERT INTO clinics (id, tenant_id, name, slug, address, city, phone, email)
     VALUES ('clinic-espera', ?, 'Clínica Sintética Espera', 'principal',
             'Calle Inventada 456', 'Ciudad Ejemplo', '462 000 0200',
             'contacto@clinica-sintetica.example'),
            ('clinic-otra', ?, 'Clínica Sintética Otra', 'otra',
             'Calle Inventada 789', 'Ciudad Ejemplo', '462 000 0201',
             'otra@clinica-sintetica.example')`,
    TENANT,
    TENANT,
  );
  db.insert(
    `INSERT INTO doctors (id, tenant_id, clinic_id, full_name, specialty, slot_minutes)
     VALUES ('doctor-espera', ?, 'clinic-espera', 'Dra. Sintética Espera',
             'Especialidad de prueba', 40),
            ('doctor-otra', ?, 'clinic-otra', 'Dra. Sintética Otra',
             'Especialidad de prueba', 40)`,
    TENANT,
    TENANT,
  );
  db.insert(
    `INSERT INTO services (id, tenant_id, clinic_id, doctor_id, name, slug,
                           price_cents, duration_minutes, sort_order)
     VALUES ('service-espera', ?, 'clinic-espera', 'doctor-espera',
             'Consulta sintética', 'consulta-sintetica', 50000, 40, 1),
            ('service-otro', ?, 'clinic-otra', 'doctor-otra',
             'Consulta sintética otra', 'consulta-sintetica-otra',
             50000, 40, 2)`,
    TENANT,
    TENANT,
  );
  for (let dow = 1; dow <= 5; dow++) {
    db.insert(
      `INSERT INTO business_hours (id, tenant_id, clinic_id, doctor_id,
                                   day_of_week, open_time, close_time)
       VALUES (?, ?, 'clinic-espera', NULL, ?, '16:00', '21:00')`,
      `bh-espera-${dow}`,
      TENANT,
      dow,
    );
  }
  db.insert(
    'INSERT INTO settings (tenant_id, key, value, is_public) VALUES (?, ?, ?, 0)',
    TENANT,
    'booking',
    JSON.stringify({ minLeadMinutes: 60, slotMinutes: 40, horizonDays: 60 }),
  );
  const env = {
    DB: db as unknown as D1Database,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://clinica-sintetica.example',
    RESEND_API_KEY: 'resend-falso-de-prueba',
    RESEND_FROM_EMAIL: 'Clínica Sintética <avisos@citas.example.com>',
    META_PAGE_ACCESS_TOKEN: 'token-falso-de-prueba',
    SESSION_SECRET: 'secreto-sintetico-solo-para-pruebas-2027',
  } as unknown as Env & IntegrationEnv;
  return { db, env };
}

function insertPatient(
  db: SyntheticD1,
  id: string,
  fullName: string,
  email: string | null,
  psid: string | null = null,
) {
  db.insert(
    `INSERT INTO patients (id, tenant_id, full_name, phone, email,
                           preferred_channel, messenger_psid)
     VALUES (?, ?, ?, '462 000 0299', ?, 'both', ?)`,
    id,
    TENANT,
    fullName,
    email,
    psid,
  );
}

interface WaitlistSeed {
  id: string;
  createdAt: string;
  patientId?: string | null;
  fullName?: string;
  email?: string | null;
  phone?: string | null;
  channel?: 'email' | 'messenger' | 'both';
  consent?: 0 | 1;
  status?: string;
  preferredDate?: string | null;
  preferredTime?: string | null;
  serviceId?: string | null;
  clinicId?: string | null;
  doctorId?: string | null;
}

function insertWaitlist(db: SyntheticD1, seed: WaitlistSeed) {
  db.insert(
    `INSERT INTO waitlist (
       id, tenant_id, clinic_id, service_id, doctor_id, patient_id,
       full_name, phone, email, preferred_date, preferred_time,
       notify_channel, consent_given, consent_at, status,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    seed.id,
    TENANT,
    seed.clinicId === undefined ? 'clinic-espera' : seed.clinicId,
    seed.serviceId === undefined ? 'service-espera' : seed.serviceId,
    seed.doctorId === undefined ? 'doctor-espera' : seed.doctorId,
    seed.patientId ?? null,
    seed.fullName ?? 'Espera Sintetica Ejemplo',
    seed.phone === undefined ? '462 000 0288' : seed.phone,
    seed.email === undefined ? `${seed.id}@example.com` : seed.email,
    seed.preferredDate === undefined ? '2027-01-04' : seed.preferredDate,
    seed.preferredTime ?? null,
    seed.channel ?? 'email',
    seed.consent ?? 1,
    seed.createdAt,
    seed.status ?? 'waiting',
    seed.createdAt,
    seed.createdAt,
  );
}

async function createSlotAppointment(
  env: Env & IntegrationEnv,
  email = 'titular.sintetica@example.com',
  startAt = SLOT_START,
) {
  return createAppointment(
    env.DB,
    {
      tenantSlug: SLUG,
      serviceId: 'service-espera',
      clinicId: 'clinic-espera',
      doctorId: 'doctor-espera',
      startAt,
      notifyChannel: 'email',
      consent: true,
      patient: {
        fullName: 'Titular Sintetica Ejemplo',
        phone: '462 000 0277',
        email,
      },
    },
    { env, now: NOW },
  );
}

function waitlistJobs(db: SyntheticD1): Row[] {
  return db.all(
    `SELECT * FROM notification_jobs
      WHERE tenant_id = ? AND template_key = 'waitlist_available'
      ORDER BY channel ASC`,
    TENANT,
  );
}

function waitlistStatus(db: SyntheticD1, id: string): unknown {
  return db.one('SELECT status FROM waitlist WHERE id = ?', id)?.status;
}

function mockProviders() {
  const emails: Row[] = [];
  const messenger: Row[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : (input as Request).url,
      );
      const host = new URL(url).hostname;
      const payload = JSON.parse(String(init?.body ?? '{}')) as Row;
      if (host === 'api.resend.com') {
        emails.push(payload);
        return new Response(
          JSON.stringify({ id: 'email-sintetico-espera' }),
          { status: 200 },
        );
      }
      if (host === 'graph.facebook.com') {
        messenger.push(payload);
        return new Response(
          JSON.stringify({ message_id: 'mensaje-sintetico-espera' }),
          { status: 200 },
        );
      }
      throw new Error(`fetch a host no permitido en prueba sintética: ${url}`);
    }),
  );
  return { emails, messenger };
}

function insertInbound(db: SyntheticD1, patientId: string, at: string) {
  db.insert(
    `INSERT INTO conversations (
       id, tenant_id, patient_id, channel, external_id, status,
       last_message_at, created_at, updated_at
     ) VALUES ('conv-espera', ?, ?, 'messenger', ?, 'open', ?, ?, ?)`,
    TENANT,
    patientId,
    PSID,
    at,
    at,
    at,
  );
  db.insert(
    `INSERT INTO messages (
       id, tenant_id, conversation_id, channel, direction, sender_type,
       body, status, created_at
     ) VALUES ('msg-espera', ?, 'conv-espera', 'messenger', 'inbound',
               'patient', 'Mensaje sintético', 'received', ?)`,
    TENANT,
    at,
  );
}

describe('lista de espera P0: aviso al liberarse un espacio', () => {
  it('cancelar encola solo a la primera espera FIFO compatible, por sus canales', async () => {
    const { db, env } = makeWorld();
    insertPatient(
      db,
      'patient-first',
      'Primera Espera Ejemplo',
      'primera.espera@example.com',
      PSID,
    );
    insertWaitlist(db, {
      id: 'w-other-service',
      createdAt: '2027-01-04T13:01:00.000Z',
      serviceId: 'service-otro',
      channel: 'both',
    });
    insertWaitlist(db, {
      id: 'w-other-date',
      createdAt: '2027-01-04T13:02:00.000Z',
      preferredDate: '2027-01-05',
      channel: 'both',
    });
    insertWaitlist(db, {
      id: 'w-booked',
      createdAt: '2027-01-04T13:03:00.000Z',
      status: 'booked',
      channel: 'both',
    });
    insertWaitlist(db, {
      id: 'w-first',
      createdAt: '2027-01-04T13:04:00.000Z',
      patientId: 'patient-first',
      fullName: 'Primera Espera Ejemplo',
      email: 'primera.espera@example.com',
      channel: 'both',
      preferredTime: '16:40',
    });
    insertWaitlist(db, {
      id: 'w-second',
      createdAt: '2027-01-04T13:05:00.000Z',
      channel: 'email',
    });

    const created = await createSlotAppointment(env);
    await cancelByManageToken(db as unknown as D1Database, created.manageToken, {
      env,
      now: NOW,
    });

    const jobs = waitlistJobs(db);
    expect(jobs.map((j) => j.channel)).toEqual(['email', 'messenger']);
    expect(jobs.every((j) => j.appointment_id === null)).toBe(true);
    expect(jobs.every((j) => j.patient_id === 'patient-first')).toBe(true);
    expect(new Set(jobs.map((j) => j.idempotency_key)).size).toBe(2);
    for (const job of jobs) {
      const payload = JSON.parse(String(job.payload_json)) as Row;
      expect(payload.kind).toBe('waitlist_available');
      expect(payload.waitlistId).toBe('w-first');
      expect(payload.releasedAppointmentId).toBe(created.appointment.id);
      expect(payload.startsAt).toBe(SLOT_START);
      expect(payload.endsAt).toBe(SLOT_END);
    }
    expect(waitlistStatus(db, 'w-first')).toBe('contacted');
    expect(waitlistStatus(db, 'w-second')).toBe('waiting');
    expect(waitlistStatus(db, 'w-other-service')).toBe('waiting');
    expect(waitlistStatus(db, 'w-other-date')).toBe('waiting');

    // Reintentar la misma cancelación no duplica ni quema a la segunda.
    await expect(
      cancelByManageToken(db as unknown as D1Database, created.manageToken, {
        env,
        now: NOW,
      }),
    ).rejects.toThrow();
    expect(waitlistJobs(db)).toHaveLength(2);
    expect(waitlistStatus(db, 'w-second')).toBe('waiting');
  });

  it('reagendar ofrece el horario viejo; reagendar al mismo no ofrece nada', async () => {
    const { db, env } = makeWorld();
    insertWaitlist(db, {
      id: 'w-other-date',
      createdAt: '2027-01-04T13:01:00.000Z',
      preferredDate: '2027-01-05',
    });
    insertWaitlist(db, {
      id: 'w-compatible',
      createdAt: '2027-01-04T13:02:00.000Z',
      preferredTime: '16:40',
    });

    const created = await createSlotAppointment(env);
    await rescheduleByManageToken(
      db as unknown as D1Database,
      created.manageToken,
      SLOT_START,
      { env, now: NOW },
    );
    expect(waitlistJobs(db)).toHaveLength(0);
    expect(waitlistStatus(db, 'w-compatible')).toBe('waiting');

    const moved = await rescheduleByManageToken(
      db as unknown as D1Database,
      created.manageToken,
      NEXT_START,
      { env, now: NOW },
    );
    expect(moved.appointment.startAt).toBe(NEXT_START);
    const jobs = waitlistJobs(db);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].channel).toBe('email');
    const payload = JSON.parse(String(jobs[0].payload_json)) as Row;
    expect(payload.waitlistId).toBe('w-compatible');
    expect(payload.startsAt).toBe(SLOT_START);
    expect(waitlistStatus(db, 'w-compatible')).toBe('contacted');
    expect(waitlistStatus(db, 'w-other-date')).toBe('waiting');
  });

  it('FIFO salta sin consentimiento, revocadas, incompatibles e inalcanzables; mismo evento es idempotente', async () => {
    const { db } = makeWorld();
    insertPatient(
      db,
      'patient-revoked',
      'Revocada Sintetica Ejemplo',
      'revocada.sintetica@example.com',
    );
    db.insert(
      `INSERT INTO consents (
         id, tenant_id, patient_id, type, granted, granted_at,
         revoked_at, created_at
       ) VALUES ('consent-revoked', ?, 'patient-revoked', 'notifications',
                 0, ?, ?, ?)`,
      TENANT,
      NOW.toISOString(),
      NOW.toISOString(),
      NOW.toISOString(),
    );
    const seeds: WaitlistSeed[] = [
      {
        id: 'w-no-consent',
        createdAt: '2027-01-04T13:01:00.000Z',
        consent: 0,
      },
      {
        id: 'w-revoked',
        createdAt: '2027-01-04T13:02:00.000Z',
        patientId: 'patient-revoked',
        email: 'revocada.sintetica@example.com',
      },
      {
        id: 'w-wrong-time',
        createdAt: '2027-01-04T13:03:00.000Z',
        preferredTime: '17:20',
      },
      {
        id: 'w-wrong-clinic',
        createdAt: '2027-01-04T13:04:00.000Z',
        clinicId: 'clinic-otra',
      },
      {
        id: 'w-wrong-doctor',
        createdAt: '2027-01-04T13:05:00.000Z',
        doctorId: 'doctor-otra',
      },
      {
        id: 'w-unreachable',
        createdAt: '2027-01-04T13:06:00.000Z',
        channel: 'messenger',
        email: null,
      },
      {
        id: 'w-reachable',
        createdAt: '2027-01-04T13:07:00.000Z',
        channel: 'email',
      },
      {
        id: 'w-next',
        createdAt: '2027-01-04T13:08:00.000Z',
        channel: 'email',
      },
    ];
    for (const seed of seeds) insertWaitlist(db, seed);

    const released = {
      tenantId: TENANT,
      appointmentId: 'cita-liberada-sintetica',
      clinicId: 'clinic-espera',
      doctorId: 'doctor-espera',
      serviceId: 'service-espera',
      patientId: 'patient-titular-sintetica',
      startsAt: SLOT_START,
      endsAt: SLOT_END,
      timezone: 'America/Mexico_City',
      eventId: 'evento-liberacion-sintetico',
    };
    const [a, b] = await Promise.all([
      enqueueWaitlistAvailable(db as unknown as D1Database, released, {
        now: NOW,
      }),
      enqueueWaitlistAvailable(db as unknown as D1Database, released, {
        now: NOW,
      }),
    ]);
    const again = await enqueueWaitlistAvailable(
      db as unknown as D1Database,
      released,
      { now: NOW },
    );

    expect([a, b].filter((r) => r?.created)).toHaveLength(1);
    expect(again?.duplicate).toBe(true);
    expect(waitlistJobs(db)).toHaveLength(1);
    expect(waitlistStatus(db, 'w-reachable')).toBe('contacted');
    expect(waitlistStatus(db, 'w-next')).toBe('waiting');
    // La inalcanzable no se quema: sigue esperando otro espacio.
    expect(waitlistStatus(db, 'w-unreachable')).toBe('waiting');
    expect(waitlistStatus(db, 'w-no-consent')).toBe('waiting');
    expect(waitlistStatus(db, 'w-revoked')).toBe('waiting');
  });

  it('Messenger dentro de 24 h sale al momento con fecha, hora y enlace', async () => {
    const { db, env } = makeWorld();
    insertPatient(
      db,
      'patient-messenger',
      'Messenger Sintetica Ejemplo',
      'messenger.sintetica@example.com',
      PSID,
    );
    insertWaitlist(db, {
      id: 'w-messenger',
      createdAt: '2027-01-04T13:01:00.000Z',
      patientId: 'patient-messenger',
      fullName: 'Messenger Sintetica Ejemplo',
      email: 'messenger.sintetica@example.com',
      channel: 'messenger',
    });
    insertInbound(db, 'patient-messenger', '2027-01-04T13:00:00.000Z');
    const { messenger } = mockProviders();

    const created = await createSlotAppointment(env);
    await cancelByManageToken(db as unknown as D1Database, created.manageToken, {
      env,
      now: NOW,
    });
    const summary = await processNotificationJobs(env, NOW, {
      appointmentId: created.appointment.id,
    });

    expect(summary.sent).toBeGreaterThanOrEqual(1);
    expect(messenger).toHaveLength(1);
    const text = String(
      (messenger[0].message as Row | undefined)?.text ?? '',
    );
    expect(text).toContain('lunes, 4 de enero de 2027');
    expect(text).toMatch(/4:40/);
    expect(text).toContain('no queda apartado');
    expect(text).toContain(
      'https://clinica-sintetica.example/?reservar=1&tenant=clinica-sintetica-espera',
    );
    expect(waitlistJobs(db)[0].status).toBe('sent');
  });

  it('Messenger fuera de 24 h cae a correo con consentimiento y sin duplicar', async () => {
    const { db, env } = makeWorld();
    insertPatient(
      db,
      'patient-fallback',
      'Fallback Sintetica Ejemplo',
      'fallback.sintetica@example.com',
      PSID,
    );
    insertWaitlist(db, {
      id: 'w-fallback',
      createdAt: '2027-01-04T13:01:00.000Z',
      patientId: 'patient-fallback',
      fullName: 'Fallback Sintetica Ejemplo',
      email: 'fallback.sintetica@example.com',
      channel: 'messenger',
    });
    // Último entrante hace 25 h: fuera de la ventana de Messenger.
    insertInbound(db, 'patient-fallback', '2027-01-03T13:00:00.000Z');
    const { emails, messenger } = mockProviders();

    const created = await createSlotAppointment(env);
    await cancelByManageToken(db as unknown as D1Database, created.manageToken, {
      env,
      now: NOW,
    });
    const summary = await processNotificationJobs(env, NOW, {
      appointmentId: created.appointment.id,
    });

    expect(messenger).toHaveLength(0);
    expect(summary.skippedWindow).toBeGreaterThanOrEqual(1);
    expect(summary.fallbackEmail).toBe(1);
    const fallbackEmail = emails.find((e) =>
      JSON.stringify(e.to).includes('fallback.sintetica@example.com'),
    );
    expect(fallbackEmail).toBeDefined();
    expect(String(fallbackEmail?.text ?? '')).toContain('no queda apartado');
    expect(String(fallbackEmail?.text ?? '')).toMatch(/4:40/);
    const job = waitlistJobs(db)[0];
    expect(job.status).toBe('sent');
    const log = db.one(
      `SELECT channel, recipient FROM notification_logs
        WHERE job_id = ? AND status = 'sent' ORDER BY created_at DESC LIMIT 1`,
      job.id,
    );
    expect(log?.channel).toBe('email');
    expect(log?.recipient).toBe('fallback.sintetica@example.com');
  });

  it('si el espacio se ocupa antes de procesar, el aviso no sale', async () => {
    const { db, env } = makeWorld();
    insertWaitlist(db, {
      id: 'w-email',
      createdAt: '2027-01-04T13:01:00.000Z',
      email: 'espera.ocupado@example.com',
      channel: 'email',
    });
    const { emails } = mockProviders();

    const created = await createSlotAppointment(env);
    await cancelByManageToken(db as unknown as D1Database, created.manageToken, {
      env,
      now: NOW,
    });
    expect(waitlistJobs(db)).toHaveLength(1);

    // Otra paciente toma el espacio antes de que salga el aviso.
    await createSlotAppointment(env, 'segunda.titular@example.com');
    const summary = await processNotificationJobs(env, NOW, {
      appointmentId: created.appointment.id,
    });

    expect(summary.cancelled).toBeGreaterThanOrEqual(1);
    expect(waitlistJobs(db)[0].status).toBe('cancelled');
    expect(
      emails.some((e) =>
        JSON.stringify(e.to).includes('espera.ocupado@example.com'),
      ),
    ).toBe(false);
  });
});
