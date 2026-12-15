/**
 * Guarda admin frescura Google + business_hours (agente 4/12):
 * POST/PATCH /api/admin/appointments no pueden agendar domingo/03:00
 * ni sobre un busy de Google stale (>30 min), igual que la ruta
 * pública. Override fuera de horario solo clinic_admin/superadmin y
 * jamás salta el stale; cancelar/cerrar/notas nunca rebotan por la
 * agenda; el walk-in completed pasado es registro histórico.
 * Más la canonicalización de selección Google: alias primary vs su
 * id real, duplicados por capitalización y destino siempre en busy.
 *
 * D1 simulado con SQLite real + migraciones, datos 100% ficticios.
 */
import { Hono } from 'hono';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { requireSameOrigin } from '../worker/auth/middleware';
import { hashSessionToken } from '../worker/auth/session';
import { addDays, zonedTimeToUtc } from '../worker/booking/availability';
import {
  canonicalizeGoogleCalendarSelection,
  normalizeGoogleCalendarSelection,
  saveGoogleCalendarSelection,
} from '../worker/integrations/google-calendar';
import type { IntegrationEnv } from '../worker/integrations/types';
import type { AppEnv, Env } from '../worker/lib/types';
import { adminRouter } from '../worker/routes/admin';

const HOST = 'https://clinica.example';
const TZ = 'America/Mexico_City';
type Row = Record<string, unknown>;

function normalizeBind(v: unknown): string | number | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number' || typeof v === 'string') return v;
  return String(v);
}

class SqliteStmt {
  binds: (string | number | null)[] = [];
  constructor(
    private db: DatabaseSync,
    private sql: string,
  ) {}
  bind(...args: unknown[]) {
    this.binds = args.map(normalizeBind);
    return this;
  }
  private get returnsRows(): boolean {
    return /^\s*(SELECT|PRAGMA|WITH)\b/i.test(this.sql) || /\bRETURNING\b/i.test(this.sql);
  }
  execSync(): { rows: Row[]; changes: number } {
    const stmt = this.db.prepare(this.sql);
    if (this.returnsRows) {
      const rows = (stmt.all(...this.binds) as Row[]).map((r) => ({ ...r }));
      return { rows, changes: 0 };
    }
    const r = stmt.run(...this.binds);
    return { rows: [], changes: Number(r.changes) };
  }
  async first<T>(): Promise<T | null> {
    return (this.execSync().rows[0] as T) ?? null;
  }
  async all<T>(): Promise<{ results: T[]; success: true; meta: { changes: number } }> {
    const { rows, changes } = this.execSync();
    return { results: rows as T[], success: true, meta: { changes } };
  }
  async run(): Promise<{ success: true; meta: { changes: number; last_row_id: number } }> {
    const { changes } = this.execSync();
    return { success: true, meta: { changes, last_row_id: 0 } };
  }
}

class SqliteD1 {
  readonly raw: DatabaseSync;
  constructor() {
    this.raw = new DatabaseSync(':memory:');
    this.raw.exec('PRAGMA foreign_keys = ON;');
    for (const file of ['migrations/0001_init.sql', 'migrations/0002_fixes.sql']) {
      this.raw.exec(readFileSync(join(process.cwd(), file), 'utf8'));
    }
  }
  prepare(sql: string) {
    return new SqliteStmt(this.raw, sql);
  }
  async batch(stmts: SqliteStmt[]): Promise<unknown[]> {
    this.raw.exec('BEGIN');
    try {
      const out = stmts.map((s) => {
        const { rows, changes } = s.execSync();
        return { results: rows, success: true, meta: { changes } };
      });
      this.raw.exec('COMMIT');
      return out;
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    }
  }
  async exec(sql: string) {
    this.raw.exec(sql);
    return { count: 0, duration: 0 };
  }
  query(sql: string, ...binds: unknown[]): Row[] {
    return (this.raw.prepare(sql).all(...binds.map(normalizeBind)) as Row[]).map(
      (r) => ({ ...r }),
    );
  }
  one(sql: string, ...binds: unknown[]): Row | null {
    return this.query(sql, ...binds)[0] ?? null;
  }
  insert(sql: string, ...binds: unknown[]) {
    this.raw.prepare(sql).run(...binds.map(normalizeBind));
  }
}

function futureMonday(): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  });
  for (let i = 7; i <= 14; i++) {
    const local = fmt.format(new Date(Date.now() + i * 86400000));
    if (new Date(`${local}T12:00:00Z`).getUTCDay() === 1) return local;
  }
  throw new Error('sin lunes futuro');
}
const MON = futureMonday();
const SUN = addDays(MON, -1);
const slot = (date: string, hhmm: string) => zonedTimeToUtc(date, hhmm, TZ).toISOString();

async function makeWorld() {
  const db = new SqliteD1();
  db.insert(
    `INSERT INTO tenants (id, slug, name, status, timezone)
     VALUES ('tenant-a', 'tenant-a', 'Consultorio A (ficticio)', 'active', ?)`,
    TZ,
  );
  db.insert(
    `INSERT INTO clinics (id, tenant_id, name, slug, timezone)
     VALUES ('clinic-a', 'tenant-a', 'Clínica A', 'principal', ?)`,
    TZ,
  );
  db.insert(
    `INSERT INTO doctors (id, tenant_id, clinic_id, full_name, specialty, slot_minutes, is_active)
     VALUES ('doctor-a', 'tenant-a', 'clinic-a', 'Dra. Ficticia A', 'Ginecología', 40, 1)`,
  );
  db.insert(
    `INSERT INTO services (id, tenant_id, clinic_id, doctor_id, name, slug, price_cents,
                           duration_minutes, buffer_before_minutes, buffer_after_minutes, is_active)
     VALUES ('service-a', 'tenant-a', 'clinic-a', 'doctor-a', 'Chequeo', 'chequeo',
             120000, 40, 0, 0, 1)`,
  );
  for (let dow = 1; dow <= 5; dow++) {
    db.insert(
      `INSERT INTO business_hours (id, tenant_id, clinic_id, doctor_id, day_of_week, open_time, close_time)
       VALUES (?, 'tenant-a', 'clinic-a', NULL, ?, '16:40', '20:40')`,
      `bh-a-${dow}`, dow,
    );
  }
  db.insert(
    `INSERT INTO patients (id, tenant_id, full_name, phone, email, preferred_channel)
     VALUES ('patient-a', 'tenant-a', 'Paciente Ficticia A', '462 000 0001',
             'paciente.a@ejemplo.mx', 'email')`,
  );
  const cookies = new Map<string, string>();
  for (const [userId, role] of [
    ['user-admin-a', 'clinic_admin'],
    ['user-receptionist-a', 'receptionist'],
  ] as const) {
    db.insert(
      `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role)
       VALUES (?, 'tenant-a', ?, 'pbkdf2$1$sal$hash-de-prueba', ?, ?)`,
      userId, `${userId}@a.ejemplo.mx`, userId, role,
    );
    const token = `token-${userId}-0123456789abcdef`;
    db.insert(
      `INSERT INTO sessions (id, user_id, tenant_id, token_hash, expires_at)
       VALUES (?, ?, 'tenant-a', ?, ?)`,
      `session-${userId}`, userId, await hashSessionToken(token),
      new Date(Date.now() + 3600000).toISOString(),
    );
    cookies.set(userId, `__Host-pm_session=${token}`);
  }

  const app = new Hono<AppEnv>();
  app.use('/api/admin/*', requireSameOrigin);
  app.route('/api/admin', adminRouter);
  const env = {
    DB: db as unknown as D1Database,
    APP_ENV: 'test',
    DEMO_MODE: 'false',
    TIMEZONE: TZ,
  } as unknown as Env;
  const waitUntilPromises: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(p: Promise<unknown>) { waitUntilPromises.push(p); },
    passThroughOnException() {},
  } as unknown as ExecutionContext;

  async function req(
    path: string,
    opts: { user?: string; method?: string; body?: unknown } = {},
  ): Promise<Response> {
    const method = opts.method ?? 'GET';
    const headers: Record<string, string> = {};
    if (opts.user) headers.cookie = cookies.get(opts.user)!;
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (method !== 'GET') headers.origin = HOST;
    const res = await app.request(
      `${HOST}${path}`,
      { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined },
      env,
      ctx,
    );
    await Promise.allSettled(waitUntilPromises.splice(0));
    return res;
  }

  /** Conexión Google conectada con busy sincronizado hace `ageMin`. */
  function setGoogleBusyAge(ageMin: number | null) {
    db.raw.exec('DELETE FROM google_calendar_connections');
    if (ageMin === null) return;
    db.insert(
      `INSERT INTO google_calendar_connections
         (id, tenant_id, doctor_id, calendar_id, encrypted_tokens, status, last_sync_at)
       VALUES ('gcc-a', 'tenant-a', 'doctor-a', 'primary', 'cifrado-ficticio',
               'connected', ?)`,
      new Date(Date.now() - ageMin * 60000).toISOString(),
    );
  }

  let seq = 0;
  function seedAppointment(startsAt: string): string {
    seq += 1;
    const id = `cita-semilla-${seq}`;
    const endsAt = new Date(Date.parse(startsAt) + 40 * 60000).toISOString();
    db.insert(
      `INSERT INTO appointments (id, tenant_id, clinic_id, doctor_id, service_id, patient_id,
                                 code, starts_at, ends_at, status, notify_channel, source, price_cents)
       VALUES (?, 'tenant-a', 'clinic-a', 'doctor-a', 'service-a', 'patient-a',
               ?, ?, ?, 'confirmed', 'email', 'web', 120000)`,
      id, `PM-SEED${seq}`, startsAt, endsAt,
    );
    for (let i = 0; i < 8; i++) {
      const s = new Date(Date.parse(startsAt) + i * 5 * 60000).toISOString();
      db.insert(
        `INSERT INTO appointment_slots (id, tenant_id, appointment_id, doctor_id, clinic_id, slot_start, slot_end)
         VALUES (?, 'tenant-a', ?, 'doctor-a', 'clinic-a', ?, ?)`,
        `slot-${id}-${i}`, id, s, new Date(Date.parse(s) + 5 * 60000).toISOString(),
      );
    }
    return id;
  }

  return { db, req, setGoogleBusyAge, seedAppointment };
}

function createBody(startAt: string, over: Row = {}): Row {
  return {
    serviceId: 'service-a',
    clinicId: 'clinic-a',
    doctorId: 'doctor-a',
    patientId: 'patient-a',
    startAt,
    notifyChannel: 'email',
    ...over,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function jsonOf(res: Response): Promise<any> {
  return res.json();
}

describe('admin: business_hours al crear/reagendar', () => {
  it('domingo y 03:00 se rechazan 422 sin crear cita ni paciente huérfano', async () => {
    const w = await makeWorld();
    for (const startAt of [slot(SUN, '16:40'), slot(MON, '03:00'), slot(MON, '20:20')]) {
      const res = await w.req('/api/admin/appointments', {
        user: 'user-admin-a', method: 'POST',
        body: createBody(startAt, {
          patientId: undefined,
          patient: { fullName: 'Paciente Nueva Ficticia', email: 'nueva@ejemplo.mx' },
        }),
      });
      expect(res.status, startAt).toBe(422);
      expect((await jsonOf(res)).code).toBe('outside_business_hours');
    }
    expect(w.db.query('SELECT id FROM appointments')).toHaveLength(0);
    expect(
      w.db.query("SELECT id FROM patients WHERE email = 'nueva@ejemplo.mx'"),
    ).toHaveLength(0);
  });

  it('último lugar 20:00 (termina 20:40) sí entra sin conexión Google', async () => {
    const w = await makeWorld();
    const res = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST', body: createBody(slot(MON, '20:00')),
    });
    expect(res.status).toBe(201);
  });

  it('override fuera de horario: admin sí (auditado), recepción no', async () => {
    const w = await makeWorld();
    const denied = await w.req('/api/admin/appointments', {
      user: 'user-receptionist-a', method: 'POST',
      body: createBody(slot(SUN, '16:40'), { allowOutsideBusinessHours: true }),
    });
    expect(denied.status).toBe(422);
    const ok = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST',
      body: createBody(slot(SUN, '16:40'), { allowOutsideBusinessHours: true }),
    });
    expect(ok.status).toBe(201);
    const audit = w.db.one(
      "SELECT metadata_json FROM audit_logs WHERE action = 'appointment.create' ORDER BY created_at DESC LIMIT 1",
    );
    expect(String(audit?.metadata_json)).toContain('outsideBusinessHoursOverride');
  });

  it('reagendar a domingo/03:00 rebota 422 y la cita no se mueve', async () => {
    const w = await makeWorld();
    const id = w.seedAppointment(slot(MON, '16:40'));
    for (const startAt of [slot(SUN, '16:40'), slot(MON, '03:00')]) {
      const res = await w.req(`/api/admin/appointments/${id}`, {
        user: 'user-admin-a', method: 'PATCH', body: { startAt },
      });
      expect(res.status, startAt).toBe(422);
      expect((await jsonOf(res)).code).toBe('outside_business_hours');
      expect(w.db.one('SELECT starts_at FROM appointments WHERE id = ?', id)?.starts_at)
        .toBe(slot(MON, '16:40'));
    }
    const ok = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { startAt: slot(MON, '17:20') },
    });
    expect(ok.status).toBe(200);
  });
});

describe('admin: frescura Google al crear/reagendar', () => {
  it('busy stale >30 min: crear 409 google_busy_stale, ni con override', async () => {
    const w = await makeWorld();
    w.setGoogleBusyAge(31);
    for (const over of [{}, { allowOutsideBusinessHours: true }]) {
      const res = await w.req('/api/admin/appointments', {
        user: 'user-admin-a', method: 'POST',
        body: createBody(slot(MON, '16:40'), over),
      });
      expect(res.status).toBe(409);
      expect((await jsonOf(res)).code).toBe('google_busy_stale');
    }
    expect(w.db.query('SELECT id FROM appointments')).toHaveLength(0);
  });

  it('busy fresco (5 min) deja crear; nunca sincronizado bloquea', async () => {
    const w = await makeWorld();
    w.setGoogleBusyAge(5);
    const ok = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST', body: createBody(slot(MON, '16:40')),
    });
    expect(ok.status).toBe(201);
    w.db.raw.exec(
      'UPDATE google_calendar_connections SET last_sync_at = NULL',
    );
    const blocked = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST', body: createBody(slot(MON, '17:20')),
    });
    expect(blocked.status).toBe(409);
    expect((await jsonOf(blocked)).code).toBe('google_busy_stale');
  });

  it('reagendar con stale rebota; cancelar y editar notas con stale sí pasan', async () => {
    const w = await makeWorld();
    const id = w.seedAppointment(slot(MON, '16:40'));
    w.setGoogleBusyAge(45);
    const move = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { startAt: slot(MON, '17:20') },
    });
    expect(move.status).toBe(409);
    expect((await jsonOf(move)).code).toBe('google_busy_stale');
    const notes = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { notes: 'nota ficticia' },
    });
    expect(notes.status).toBe(200);
    const cancel = await w.req(`/api/admin/appointments/${id}/cancel`, {
      user: 'user-admin-a', method: 'POST', body: {},
    });
    expect(cancel.status).toBe(200);
  });

  it('walk-in completed pasado (domingo) es registro histórico: entra aun con stale', async () => {
    const w = await makeWorld();
    w.setGoogleBusyAge(90);
    const pastSunday = slot(addDays(SUN, -14), '16:40');
    const res = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST',
      body: createBody(pastSunday, { status: 'completed' }),
    });
    expect(res.status).toBe(201);
  });
});

describe('selección Google: alias, capitalización y destino en busy', () => {
  const GINE = 'ginecologia@group.calendar.google.com';
  const calendars = [
    { id: 'dra@example.com', primary: true },
    { id: GINE, primary: false },
  ];

  it('normalize deduplica por capitalización y Primary -> primary', () => {
    expect(
      normalizeGoogleCalendarSelection({
        busy_calendar_ids: ['Primary', 'DRA@example.com', 'dra@EXAMPLE.com', GINE],
        write_calendar_id: GINE,
      }),
    ).toEqual({
      busyCalendarIds: ['primary', 'DRA@example.com', GINE],
      writeCalendarId: GINE,
    });
  });

  it('normalize mete el destino en busy si quedó fuera', () => {
    expect(
      normalizeGoogleCalendarSelection({
        busy_calendar_ids: [GINE],
        write_calendar_id: 'primary',
      }),
    ).toEqual({ busyCalendarIds: [GINE, 'primary'], writeCalendarId: 'primary' });
    expect(
      normalizeGoogleCalendarSelection({ busy_calendar_ids: [], write_calendar_id: GINE }),
    ).toEqual({ busyCalendarIds: [GINE], writeCalendarId: GINE });
  });

  it('canonicalize colapsa primary + su correo conservando la representación vigente', () => {
    // Vigente primary; la UI resuelve el alias a correo y lo manda así.
    expect(
      canonicalizeGoogleCalendarSelection(
        { busyCalendarIds: ['dra@example.com', GINE], writeCalendarId: 'dra@example.com' },
        calendars,
        { busyCalendarIds: ['primary', GINE], writeCalendarId: 'primary' },
      ),
    ).toEqual({ busyCalendarIds: ['primary', GINE], writeCalendarId: 'primary' });
    // Vigente correo; llega primary: se conserva el correo.
    expect(
      canonicalizeGoogleCalendarSelection(
        { busyCalendarIds: ['primary', 'dra@example.com', GINE], writeCalendarId: 'primary' },
        calendars,
        { busyCalendarIds: ['dra@example.com', GINE], writeCalendarId: 'dra@example.com' },
      ),
    ).toEqual({
      busyCalendarIds: ['dra@example.com', GINE],
      writeCalendarId: 'dra@example.com',
    });
    // Sin vigente en principal: destino fuera de busy se agrega.
    expect(
      canonicalizeGoogleCalendarSelection(
        { busyCalendarIds: ['primary'], writeCalendarId: GINE },
        calendars,
        null,
      ),
    ).toEqual({ busyCalendarIds: ['primary', GINE], writeCalendarId: GINE });
  });

  it('guardar primary->correo no registra destino viejo ni invalida frescura', async () => {
    const executed: string[] = [];
    let savedConfig: Row | null = null;
    const previousConfig = JSON.stringify({
      calendars: {
        'doctor-1': {
          busy_calendar_ids: ['primary', GINE],
          write_calendar_id: 'primary',
          // Legado de la migración fantasma: alias del destino vigente.
          previous_write_calendar_ids: ['dra@example.com'],
        },
      },
    });
    const db = {
      prepare(sql: string) {
        executed.push(sql);
        let binds: unknown[] = [];
        const stmt = {
          bind(...args: unknown[]) { binds = args; return stmt; },
          async first() {
            return sql.includes('FROM integrations')
              ? { config_json: previousConfig, status: 'connected' }
              : null;
          },
          async all() { return { results: [] }; },
          async run() {
            if (sql.includes('INSERT INTO integrations')) {
              savedConfig = JSON.parse(String(binds[3])) as Row;
            }
            return { meta: { changes: 1 } };
          },
        };
        return stmt;
      },
    };
    const ok = await saveGoogleCalendarSelection(
      { DB: db } as unknown as IntegrationEnv,
      'tenant-1',
      'doctor-1',
      { busyCalendarIds: ['dra@example.com', GINE], writeCalendarId: 'dra@example.com' },
      { primaryCalendarId: 'dra@example.com' },
    );
    expect(ok).toBe(true);
    const entry = ((savedConfig as Row | null)?.calendars as Row)['doctor-1'] as Row;
    expect(entry.previous_write_calendar_ids).toBeUndefined();
    expect(
      executed.some((sql) => sql.includes('SET last_sync_at = NULL')),
    ).toBe(false);
  });
});
