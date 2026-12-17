/**
 * QA agenda admin (docs/REVIEW-AGENDA.md): rutas /api/admin/appointments
 * ejercidas de verdad (crear / reagendar / cancelar / PATCH estado / GET),
 * que hasta hoy ningún test cubría (solo contrato de rutas en
 * qa-api-contract y aislamiento estático en qa-tenant).
 *
 * D1 simulado con SQLite real (node:sqlite) + migraciones 0001/0002, en vez
 * de un FakeD1 por patrones de SQL: así los statements nuevos que agregue el
 * arreglo de notificaciones/Google corren tal cual contra el esquema real
 * (UNIQUE de appointment_slots incluido) y el batch es transaccional.
 *
 * Convención HUECO: una conducta pedida por REVIEW-AGENDA (A-01…A-06) que
 * aún no está implementada va como it.fails con comentario HUECO + referencia
 * A-0x. Cuando el arreglo aterrice, ese test empezará a fallar por
 * "expected to fail but passed": ahí se le quita el .fails, no antes.
 * Nunca se fuerza verde falso debilitando la aserción. (Cierre 2026-12-07:
 * los HUECO A-01/A-04/A-06 de este archivo ya están implementados en
 * admin.ts y corren como tests normales.)
 *
 * Avisos inmediatos (confirmación/cancelación/reagendado): admin.ts los
 * despacha tras el commit vía waitUntil(processDueNotificationJobs), y el
 * harness drena waitUntil, así que al asertar ya fueron procesados. Sin
 * credenciales el procesador los deja status='failed' con
 * last_error='test_logged: … NO enviado' (nunca 'sent' falso); los
 * recordatorios futuros sí quedan 'pending'. expectProcessedDemo lo fija.
 *
 * Datos 100% ficticios. Fechas dinámicas: lunes futuro (>= 7 días) en
 * America/Mexico_City, lugares reales 16:40/17:20/… chequeo de 40 min,
 * para que recordatorios mañana/2 h siempre queden en el futuro y el test
 * no caduque.
 */
import { Hono } from 'hono';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { requireSameOrigin } from '../worker/auth/middleware';
import { hashSessionToken } from '../worker/auth/session';
import { addDays, localDateOf, zonedTimeToUtc } from '../worker/booking/availability';
import type { AppEnv, Env } from '../worker/lib/types';
import { adminRouter } from '../worker/routes/admin';

const HOST = 'https://clinica.example';
const TZ = 'America/Mexico_City';
type Row = Record<string, unknown>;

/* ------------------------------------------------------------------ */
/* D1 sobre SQLite real (migraciones del repo)                         */
/* ------------------------------------------------------------------ */

function normalizeBind(v: unknown): string | number | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'bigint') return Number(v);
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
  /** Ejecución síncrona (la usa batch dentro de su transacción). */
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
    const { rows } = this.execSync();
    return (rows[0] as T) ?? null;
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
    for (const file of ['migrations/0001_init.sql', 'migrations/0002_fixes.sql', 'migrations/0003_zernio_provider_identities.sql']) {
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
  /** Lectura directa para aserciones (fuera de la API). */
  query(sql: string, ...binds: unknown[]): Row[] {
    return (this.raw.prepare(sql).all(...binds.map(normalizeBind)) as Row[]).map((r) => ({ ...r }));
  }
  one(sql: string, ...binds: unknown[]): Row | null {
    return this.query(sql, ...binds)[0] ?? null;
  }
  insert(sql: string, ...binds: unknown[]) {
    this.raw.prepare(sql).run(...binds.map(normalizeBind));
  }
}

/* ------------------------------------------------------------------ */
/* Fechas: lunes futuro y lugares de 40 min (16:40–20:00 local)        */
/* ------------------------------------------------------------------ */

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
const slot = (localDate: string, hhmm: string) => zonedTimeToUtc(localDate, hhmm, TZ).toISOString();
const plusMin = (iso: string, min: number) => new Date(Date.parse(iso) + min * 60000).toISOString();

/* ------------------------------------------------------------------ */
/* Mundo: 2 tenants espejo, sesiones reales, app como worker/index.ts  */
/* ------------------------------------------------------------------ */

async function makeWorld(envOver: Record<string, string | undefined> = {}) {
  const db = new SqliteD1();
  for (const t of ['a', 'b'] as const) {
    db.insert(
      `INSERT INTO tenants (id, slug, name, status, timezone) VALUES (?, ?, ?, 'active', ?)`,
      `tenant-${t}`, `tenant-${t}`, `Consultorio ${t.toUpperCase()} (ficticio)`, TZ,
    );
    db.insert(
      `INSERT INTO clinics (id, tenant_id, name, slug, timezone) VALUES (?, ?, ?, 'principal', ?)`,
      `clinic-${t}`, `tenant-${t}`, `Clínica ${t.toUpperCase()}`, TZ,
    );
    db.insert(
      `INSERT INTO doctors (id, tenant_id, clinic_id, full_name, specialty, slot_minutes, is_active)
       VALUES (?, ?, ?, ?, 'Ginecología', 40, 1)`,
      `doctor-${t}`, `tenant-${t}`, `clinic-${t}`, `Dra. Ficticia ${t.toUpperCase()}`,
    );
    db.insert(
      `INSERT INTO services (id, tenant_id, clinic_id, doctor_id, name, slug, price_cents,
                             duration_minutes, buffer_before_minutes, buffer_after_minutes, is_active)
       VALUES (?, ?, ?, ?, 'Chequeo ginecológico completo', 'chequeo', 120000, 40, 0, 0, 1)`,
      `service-${t}`, `tenant-${t}`, `clinic-${t}`, `doctor-${t}`,
    );
    for (let dow = 1; dow <= 5; dow++) {
      db.insert(
        `INSERT INTO business_hours (id, tenant_id, clinic_id, doctor_id, day_of_week, open_time, close_time)
         VALUES (?, ?, ?, NULL, ?, '16:40', '20:40')`,
        `bh-${t}-${dow}`, `tenant-${t}`, `clinic-${t}`, dow,
      );
    }
    db.insert(
      `INSERT INTO settings (tenant_id, key, value, is_public) VALUES (?, 'booking', ?, 0)`,
      `tenant-${t}`, JSON.stringify({ minLeadMinutes: 120, slotMinutes: 40, horizonDays: 60 }),
    );
    db.insert(
      `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role)
       VALUES (?, ?, ?, 'pbkdf2$1$sal$hash-de-prueba', ?, 'clinic_admin')`,
      `user-admin-${t}`, `tenant-${t}`, `admin@${t}.ejemplo.mx`, `Admin ${t.toUpperCase()}`,
    );
  }
  // Paciente A con correo + PSID vinculado; B solo para aislamiento.
  db.insert(
    `INSERT INTO patients (id, tenant_id, full_name, phone, email, messenger_psid, preferred_channel)
     VALUES ('patient-a', 'tenant-a', 'Paciente Ficticia A', '462 000 0001',
             'paciente.a@ejemplo.mx', '1234567890123456', 'email')`,
  );
  db.insert(
    `INSERT INTO patients (id, tenant_id, full_name, phone, email, preferred_channel)
     VALUES ('patient-b', 'tenant-b', 'Paciente Ficticia B', '462 000 0002',
             'paciente.b@ejemplo.mx', 'email')`,
  );

  const cookies = new Map<string, string>();
  for (const t of ['a', 'b'] as const) {
    const token = `token-admin-${t}-0123456789abcdef`;
    db.insert(
      `INSERT INTO sessions (id, user_id, tenant_id, token_hash, expires_at)
       VALUES (?, ?, ?, ?, ?)`,
      `session-${t}`, `user-admin-${t}`, `tenant-${t}`,
      await hashSessionToken(token),
      new Date(Date.now() + 3600000).toISOString(),
    );
    cookies.set(`user-admin-${t}`, `__Host-pm_session=${token}`);
  }
  // Roles para el cierre admin: recepción del tenant A (conversaciones sí;
  // settings/automations/templates adminOnly no) y superadmin sin tenant
  // propio (sin ?tenantId=, requireTenant debe rechazar).
  db.insert(
    `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role)
     VALUES ('user-receptionist-a', 'tenant-a', 'recepcion@a.ejemplo.mx',
             'pbkdf2$1$sal$hash-de-prueba', 'Recepción A', 'receptionist')`,
  );
  db.insert(
    `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role)
     VALUES ('user-superadmin', NULL, 'super@ejemplo.mx',
             'pbkdf2$1$sal$hash-de-prueba', 'Superadmin', 'superadmin')`,
  );
  for (const [userId, tenantId] of [
    ['user-receptionist-a', 'tenant-a'],
    ['user-superadmin', null],
  ] as const) {
    const token = `token-${userId}-0123456789abcdef`;
    db.insert(
      `INSERT INTO sessions (id, user_id, tenant_id, token_hash, expires_at)
       VALUES (?, ?, ?, ?, ?)`,
      `session-${userId}`, userId, tenantId,
      await hashSessionToken(token),
      new Date(Date.now() + 3600000).toISOString(),
    );
    cookies.set(userId, `__Host-pm_session=${token}`);
  }

  const app = new Hono<AppEnv>();
  // Montaje como worker/index.ts (sin googleRouter: no es este alcance).
  app.use('/api/admin/*', requireSameOrigin);
  app.route('/api/admin', adminRouter);
  const env = {
    DB: db as unknown as D1Database,
    APP_ENV: 'test',
    DEMO_MODE: 'false',
    TIMEZONE: TZ,
    ...envOver,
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
    // Espejo Google no bloqueante (waitUntil): se drena para no dejar
    // promesas colgadas entre tests; sin conexión debe ser no-op.
    await Promise.allSettled(waitUntilPromises.splice(0));
    return res;
  }

  let seq = 0;
  /** Cita sembrada directo en DB (como si viniera de web/Messenger). */
  function seedAppointment(over: {
    tenant?: 'a' | 'b';
    startsAt?: string;
    status?: string;
    notifyChannel?: string;
    withSlots?: boolean;
    /** Jobs pending sembrados: 'full' = confirmación+24h+2h, 'reminders' = solo recordatorios. */
    jobs?: 'full' | 'reminders' | 'none';
  } = {}): string {
    seq += 1;
    const t = over.tenant ?? 'a';
    const startsAt = over.startsAt ?? slot(MON, '16:40');
    const endsAt = plusMin(startsAt, 40);
    const status = over.status ?? 'confirmed';
    const id = `cita-semilla-${seq}`;
    db.insert(
      `INSERT INTO appointments (id, tenant_id, clinic_id, doctor_id, service_id, patient_id,
                                 code, starts_at, ends_at, status, notify_channel, source, price_cents)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'web', 120000)`,
      id, `tenant-${t}`, `clinic-${t}`, `doctor-${t}`, `service-${t}`, `patient-${t}`,
      `PM-SEED${seq}`, startsAt, endsAt, status, over.notifyChannel ?? 'email',
    );
    const active = ['pending', 'reserved', 'confirmed', 'waiting', 'in_consultation'].includes(status);
    if (over.withSlots ?? active) {
      for (let i = 0; i < 8; i++) {
        const s = plusMin(startsAt, i * 5);
        db.insert(
          `INSERT INTO appointment_slots (id, tenant_id, appointment_id, doctor_id, clinic_id, slot_start, slot_end)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          `slot-${id}-${i}`, `tenant-${t}`, id, `doctor-${t}`, `clinic-${t}`, s, plusMin(s, 5),
        );
      }
    }
    const jobs = over.jobs ?? 'none';
    if (jobs !== 'none') {
      const plan: [string, string][] = [
        ...(jobs === 'full' ? [['appointment_confirmation', new Date().toISOString()] as [string, string]] : []),
        ['appointment_reminder', zonedTimeToUtc(localDateOf(new Date(startsAt), TZ), '09:00', TZ).toISOString()],
        ['appointment_reminder', plusMin(startsAt, -2 * 60)],
      ];
      plan.forEach(([templateKey, scheduledAt], i) => {
        db.insert(
          `INSERT INTO notification_jobs (id, tenant_id, appointment_id, patient_id, template_key,
                                          channel, recipient, payload_json, scheduled_at, status, idempotency_key)
           VALUES (?, ?, ?, ?, ?, 'email', ?, ?, ?, 'pending', ?)`,
          `job-${id}-${i}`, `tenant-${t}`, id, `patient-${t}`, templateKey,
          `paciente.${t}@ejemplo.mx`,
          JSON.stringify({ appointmentId: id, startsAt }),
          scheduledAt, `seed-${id}-${i}`,
        );
      });
    }
    return id;
  }

  const appt = (id: string) => db.one('SELECT * FROM appointments WHERE id = ?', id);
  const slotsOf = (id: string) =>
    db.query('SELECT * FROM appointment_slots WHERE appointment_id = ? ORDER BY slot_start', id);
  const jobsOf = (id: string) =>
    db.query(
      'SELECT * FROM notification_jobs WHERE appointment_id = ? ORDER BY scheduled_at, template_key, channel',
      id,
    );
  const pendingJobs = (id: string) => jobsOf(id).filter((j) => j.status === 'pending');

  return { db, req, seedAppointment, appt, slotsOf, jobsOf, pendingJobs };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function jsonOf(res: Response): Promise<any> {
  return res.json();
}

/** Aviso inmediato ya despachado por waitUntil sin credenciales: registrado
 *  como prueba (test_logged), jamás enviado ni marcado 'sent'. */
function expectProcessedDemo(job: Row) {
  expect(job.status).toBe('failed');
  expect(String(job.last_error)).toMatch(/test_logged/);
  expect(job.sent_at ?? null).toBeNull();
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

/* ------------------------------------------------------------------ */
/* Crear cita admin                                                    */
/* ------------------------------------------------------------------ */

describe('POST /api/admin/appointments (crear)', () => {
  it('crea chequeo lun 16:40: 201, confirmed, fin +40 min, source admin', async () => {
    const w = await makeWorld();
    const startAt = slot(MON, '16:40');
    const res = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST', body: createBody(startAt),
    });
    expect(res.status).toBe(201);
    const { appointment } = await jsonOf(res);
    expect(appointment.status).toBe('confirmed');
    expect(appointment.starts_at ?? appointment.startsAt).toBe(startAt);
    const row = w.appt(appointment.id)!;
    expect(row.ends_at).toBe(plusMin(startAt, 40));
    expect(row.source).toBe('admin');
    expect(row.tenant_id).toBe('tenant-a');
  });

  it('slot de 40 min = 8 celdas de 5 min; traslape 409 y lugar siguiente libre', async () => {
    const w = await makeWorld();
    const startAt = slot(MON, '16:40');
    const res = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST', body: createBody(startAt),
    });
    expect(res.status).toBe(201);
    const { appointment } = await jsonOf(res);

    const cells = w.slotsOf(appointment.id);
    expect(cells).toHaveLength(8); // 40 min / rejilla de 5 min
    cells.forEach((cell, i) => {
      expect(cell.slot_start).toBe(plusMin(startAt, i * 5));
      expect(cell.slot_end).toBe(plusMin(startAt, i * 5 + 5)); // celda de +5, no +15
      expect(cell.doctor_id).toBe('doctor-a');
      expect(cell.tenant_id).toBe('tenant-a');
    });

    const overlap = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST', body: createBody(startAt),
    });
    expect(overlap.status).toBe(409);
    expect((await jsonOf(overlap)).code).toBe('slot_taken');
    expect(w.db.query('SELECT id FROM appointments WHERE starts_at = ?', startAt)).toHaveLength(1);

    // Tocarse no traslapa: 17:20 (siguiente lugar) sí entra, con sus 8 celdas.
    const next = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST', body: createBody(slot(MON, '17:20')),
    });
    expect(next.status).toBe(201);
    expect(w.slotsOf((await jsonOf(next)).appointment.id)).toHaveLength(8);
  });

  it('A-01: crear genera jobs confirmación + recordatorios mañana mismo día/2 h por correo', async () => {
    const w = await makeWorld();
    const startAt = slot(MON, '16:40');
    const before = Date.now();
    const res = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST', body: createBody(startAt),
    });
    const after = Date.now();
    expect(res.status).toBe(201);
    const { appointment } = await jsonOf(res);

    const jobs = w.jobsOf(appointment.id);
    expect(jobs.map((j) => j.template_key).sort()).toEqual([
      'appointment_confirmation', 'appointment_reminder', 'appointment_reminder',
    ]);
    // Recordatorios futuros pending; confirmación inmediata ya procesada.
    expect(w.pendingJobs(appointment.id).map((j) => j.template_key)).toEqual([
      'appointment_reminder', 'appointment_reminder',
    ]);
    for (const job of jobs) {
      expect(job.channel).toBe('email');
      expect(job.recipient).toBe('paciente.a@ejemplo.mx');
      expect(job.tenant_id).toBe('tenant-a');
      expect(job.patient_id).toBe('patient-a');
      // El token/enlace /manage jamás se persiste en el payload del job.
      expect(String(job.payload_json)).not.toMatch(/manage/i);
    }
    const reminders = jobs.filter((j) => j.template_key === 'appointment_reminder')
      .map((j) => j.scheduled_at).sort();
    expect(reminders).toEqual([zonedTimeToUtc(MON, '09:00', TZ).toISOString(), plusMin(startAt, -2 * 60)]);
    const confirmation = jobs.find((j) => j.template_key === 'appointment_confirmation')!;
    expectProcessedDemo(confirmation);
    expect(Date.parse(String(confirmation.scheduled_at))).toBeGreaterThanOrEqual(before - 1000);
    expect(Date.parse(String(confirmation.scheduled_at))).toBeLessThanOrEqual(after + 1000);
  });

  it('A-01: canal both genera 3 jobs por correo y 3 por Messenger (PSID real)', async () => {
    const w = await makeWorld();
    const res = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST',
      body: createBody(slot(MON, '16:40'), { notifyChannel: 'both' }),
    });
    expect(res.status).toBe(201);
    const id = (await jsonOf(res)).appointment.id;
    const jobs = w.jobsOf(id);
    expect(jobs).toHaveLength(6);
    expect(jobs.filter((j) => j.channel === 'email')).toHaveLength(3);
    expect(jobs.filter((j) => j.channel === 'email')
      .every((j) => j.recipient === 'paciente.a@ejemplo.mx')).toBe(true);
    expect(jobs.filter((j) => j.channel === 'messenger')).toHaveLength(3);
    expect(jobs.filter((j) => j.channel === 'messenger')
      .every((j) => j.recipient === '1234567890123456')).toBe(true);
    // Los 4 recordatorios quedan pending; las 2 confirmaciones inmediatas
    // ya se procesaron sin enviarse: correo test_logged; Messenger sin
    // ventana de 24 h (sin entrante registrado) y sin fallback duplicado
    // porque ya existe el job de correo hermano.
    expect(w.pendingJobs(id)).toHaveLength(4);
    expect(w.pendingJobs(id).every((j) => j.template_key === 'appointment_reminder')).toBe(true);
    const confirmations = jobs.filter((j) => j.template_key === 'appointment_confirmation');
    expect(confirmations).toHaveLength(2);
    expectProcessedDemo(confirmations.find((j) => j.channel === 'email')!);
    const msgConfirmation = confirmations.find((j) => j.channel === 'messenger')!;
    expect(msgConfirmation.status).toBe('failed');
    expect(String(msgConfirmation.last_error)).toMatch(/ventana de 24 h/);
    expect(msgConfirmation.sent_at ?? null).toBeNull();
  });

  it('fecha inválida al crear: 400, no 500, y no crea cita', async () => {
    const w = await makeWorld();
    const res = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST', body: createBody('no-es-fecha'),
    });
    expect(res.status).toBe(400);
    expect(w.db.query('SELECT id FROM appointments')).toHaveLength(0);
  });

  // A-04: crear solo acepta pending/reserved/confirmed (y walk-in pasado).
  it('status inválido o terminal al crear se rechaza 4xx y no crea cita', async () => {
    const w = await makeWorld();
    const starts = ['16:40', '17:20', '18:00', '18:40'];
    // 'inventado' no existe; cancelled/no_show/completed futuro no se crean
    // desde el panel (REVIEW-AGENDA A-04: crear solo pending/reserved/confirmed).
    for (const [i, status] of ['inventado', 'cancelled', 'no_show', 'completed'].entries()) {
      const res = await w.req('/api/admin/appointments', {
        user: 'user-admin-a', method: 'POST',
        body: createBody(slot(MON, starts[i]), { status }),
      });
      expect(res.status, `status=${status}`).toBeGreaterThanOrEqual(400);
      expect(res.status, `status=${status}`).toBeLessThan(500);
    }
    expect(w.db.query('SELECT id FROM appointments')).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ */
/* Cancelar                                                            */
/* ------------------------------------------------------------------ */

describe('cancelar cita admin', () => {
  it('A-01: cancelar cancela los jobs pendientes y encola appointment_cancelled', async () => {
    const w = await makeWorld();
    const id = w.seedAppointment({ jobs: 'full' });
    const before = Date.now();
    const res = await w.req(`/api/admin/appointments/${id}/cancel`, {
      user: 'user-admin-a', method: 'POST', body: {},
    });
    expect(res.status).toBe(200);
    expect(w.appt(id)!.status).toBe('cancelled');
    expect(w.slotsOf(id)).toHaveLength(0); // horario liberado

    const jobs = w.jobsOf(id);
    const seeded = jobs.filter((j) => String(j.idempotency_key).startsWith('seed-'));
    expect(seeded).toHaveLength(3);
    expect(seeded.every((j) => j.status === 'cancelled')).toBe(true);
    expect(w.pendingJobs(id)).toHaveLength(0);
    const notice = jobs.filter((j) => !String(j.idempotency_key).startsWith('seed-'));
    expect(notice).toHaveLength(1);
    expect(notice[0].template_key).toBe('appointment_cancelled');
    expect(notice[0].channel).toBe('email');
    expect(notice[0].recipient).toBe('paciente.a@ejemplo.mx');
    expectProcessedDemo(notice[0]);
    expect(Date.parse(String(notice[0].scheduled_at))).toBeGreaterThanOrEqual(before - 1000);
    expect(Date.parse(String(notice[0].scheduled_at))).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it('A-01: PATCH status=cancelled hace lo mismo que el endpoint de cancelar', async () => {
    const w = await makeWorld();
    const id = w.seedAppointment({ jobs: 'full' });
    const res = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { status: 'cancelled' },
    });
    expect(res.status).toBe(200);
    expect(w.appt(id)!.status).toBe('cancelled');
    expect(w.slotsOf(id)).toHaveLength(0);
    const seeded = w.jobsOf(id).filter((j) => String(j.idempotency_key).startsWith('seed-'));
    expect(seeded.every((j) => j.status === 'cancelled')).toBe(true);
    expect(w.pendingJobs(id)).toHaveLength(0);
    const notice = w.jobsOf(id).filter((j) => !String(j.idempotency_key).startsWith('seed-'));
    expect(notice).toHaveLength(1);
    expect(notice[0].template_key).toBe('appointment_cancelled');
    expectProcessedDemo(notice[0]);
  });

  it('A-01: PATCH a completed/no_show futuro cancela recordatorios, sin aviso nuevo', async () => {
    const w = await makeWorld();
    const cases: [string, string][] = [['completed', '16:40'], ['no_show', '17:20']];
    for (const [status, hhmm] of cases) {
      const id = w.seedAppointment({ startsAt: slot(MON, hhmm), jobs: 'reminders' });
      const res = await w.req(`/api/admin/appointments/${id}`, {
        user: 'user-admin-a', method: 'PATCH', body: { status },
      });
      expect(res.status, status).toBe(200);
      expect(w.appt(id)!.status).toBe(status);
      expect(w.slotsOf(id)).toHaveLength(0);
      // Sin esto llegaría "recuerda tu cita" de una cita ya cerrada (A-01.4).
      expect(w.pendingJobs(id), status).toHaveLength(0);
      expect(w.jobsOf(id).every((j) => j.status === 'cancelled'), status).toBe(true);
    }
  });

  // A-04: la segunda cancelación es 409 y no duplica historial/aviso.
  it('A-04: segunda cancelación responde 409, no reescribe ni duplica aviso', async () => {
    const w = await makeWorld();
    const id = w.seedAppointment({ jobs: 'full' });
    const first = await w.req(`/api/admin/appointments/${id}/cancel`, {
      user: 'user-admin-a', method: 'POST', body: {},
    });
    expect(first.status).toBe(200);
    const jobsAfterFirst = w.jobsOf(id).length;
    const second = await w.req(`/api/admin/appointments/${id}/cancel`, {
      user: 'user-admin-a', method: 'POST', body: {},
    });
    expect(second.status).toBe(409);
    expect(w.appt(id)!.status).toBe('cancelled');
    expect(w.jobsOf(id)).toHaveLength(jobsAfterFirst);
  });

  // A-04: cancelar terminales/en consulta es 422.
  it('A-04: cancelar completed/no_show/in_consultation responde 422', async () => {
    const w = await makeWorld();
    const cases: [string, string][] = [
      ['completed', '16:40'], ['no_show', '17:20'], ['in_consultation', '18:00'],
    ];
    for (const [status, hhmm] of cases) {
      const id = w.seedAppointment({ startsAt: slot(MON, hhmm), status });
      const res = await w.req(`/api/admin/appointments/${id}/cancel`, {
        user: 'user-admin-a', method: 'POST', body: {},
      });
      expect(res.status, status).toBe(422);
      expect(w.appt(id)!.status).toBe(status);
    }
  });
});

/* ------------------------------------------------------------------ */
/* Carreras CAS: cancelar/reagendar atómicos, avisos idempotentes      */
/* ------------------------------------------------------------------ */

describe('carreras admin: CAS/batch sin liberar slots ni duplicar avisos', () => {
  it('doble cancelación concurrente: una gana, un solo aviso, slots liberados una vez', async () => {
    const w = await makeWorld();
    const id = w.seedAppointment({ jobs: 'full' });
    const [r1, r2] = await Promise.all([
      w.req(`/api/admin/appointments/${id}/cancel`, { user: 'user-admin-a', method: 'POST', body: {} }),
      w.req(`/api/admin/appointments/${id}/cancel`, { user: 'user-admin-a', method: 'POST', body: {} }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    const loser = r1.status === 409 ? r1 : r2;
    expect(['already_cancelled', 'appointment_changed']).toContain((await jsonOf(loser)).code);
    expect(w.appt(id)!.status).toBe('cancelled');
    expect(w.slotsOf(id)).toHaveLength(0);
    const fresh = w.jobsOf(id).filter((j) => !String(j.idempotency_key).startsWith('seed-'));
    expect(fresh).toHaveLength(1); // la perdedora no duplicó el aviso…
    expect(fresh[0].template_key).toBe('appointment_cancelled');
    expectProcessedDemo(fresh[0]); // …ni lo canceló: salió a procesarse
    expect(w.pendingJobs(id)).toHaveLength(0);
    const history = w.db.query(
      "SELECT * FROM appointment_status_history WHERE appointment_id = ? AND to_status = 'cancelled'", id,
    );
    expect(history).toHaveLength(1);
  });

  it('cancelar vs reagendar concurrente: gana una y el estado queda consistente', async () => {
    const w = await makeWorld();
    const oldStart = slot(MON, '16:40');
    const newStart = slot(addDays(MON, 1), '16:40');
    const id = w.seedAppointment({ startsAt: oldStart, jobs: 'full' });
    const [cancelRes, patchRes] = await Promise.all([
      w.req(`/api/admin/appointments/${id}/cancel`, { user: 'user-admin-a', method: 'POST', body: {} }),
      w.req(`/api/admin/appointments/${id}`, {
        user: 'user-admin-a', method: 'PATCH', body: { startAt: newStart },
      }),
    ]);
    // Exactamente una gana; la perdedora es 409 (CAS) o 422 si alcanzó
    // a leer la cita ya cancelada (terminal_time_locked).
    expect([cancelRes.status, patchRes.status].filter((s) => s === 200)).toHaveLength(1);
    expect([409, 422]).toContain(cancelRes.status === 200 ? patchRes.status : cancelRes.status);
    const fresh = w.jobsOf(id).filter((j) => !String(j.idempotency_key).startsWith('seed-'));
    if (cancelRes.status === 200) {
      // Ganó cancelar: no resucitan slots ni avisos de reagendado.
      expect(w.appt(id)!.status).toBe('cancelled');
      expect(w.appt(id)!.starts_at).toBe(oldStart);
      expect(w.slotsOf(id)).toHaveLength(0);
      expect(fresh.map((j) => j.template_key)).toEqual(['appointment_cancelled']);
      expect(w.pendingJobs(id)).toHaveLength(0);
    } else {
      // Ganó reagendar: la cancelación perdedora no liberó el horario
      // nuevo ni canceló los recordatorios de la ganadora.
      expect(w.appt(id)!.status).toBe('confirmed');
      expect(w.appt(id)!.starts_at).toBe(newStart);
      const cells = w.slotsOf(id);
      expect(cells).toHaveLength(8);
      expect(cells[0].slot_start).toBe(newStart);
      expect(fresh.filter((j) => j.template_key === 'appointment_cancelled')).toHaveLength(0);
      expect(fresh.filter((j) => j.template_key === 'appointment_rescheduled')).toHaveLength(1);
      expect(w.pendingJobs(id).map((j) => j.template_key)).toEqual([
        'appointment_reminder', 'appointment_reminder',
      ]);
    }
  });

  it('reagendar a horario ocupado falla sin liberar slots ni cancelar avisos', async () => {
    const w = await makeWorld();
    const start = slot(MON, '16:40');
    const id = w.seedAppointment({ startsAt: start, jobs: 'full' });
    w.seedAppointment({ startsAt: slot(MON, '17:20') });
    const res = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { startAt: slot(MON, '17:20') },
    });
    expect(res.status).toBe(409);
    expect(w.appt(id)!.starts_at).toBe(start);
    expect(w.appt(id)!.status).toBe('confirmed');
    const cells = w.slotsOf(id);
    expect(cells).toHaveLength(8);
    expect(cells[0].slot_start).toBe(start);
    // Avisos sembrados intactos y ningún aviso nuevo de la fallida.
    expect(w.pendingJobs(id)).toHaveLength(3);
    expect(w.jobsOf(id).filter((j) => !String(j.idempotency_key).startsWith('seed-'))).toHaveLength(0);
  });

  it('dos reagendados concurrentes al mismo destino: la perdedora conserva horario, slots y avisos', async () => {
    const w = await makeWorld();
    const startA = slot(MON, '16:40');
    const startB = slot(addDays(MON, 1), '16:40');
    const target = slot(MON, '18:00');
    const idA = w.seedAppointment({ startsAt: startA, jobs: 'full' });
    const idB = w.seedAppointment({ startsAt: startB, jobs: 'full' });
    const [rA, rB] = await Promise.all([
      w.req(`/api/admin/appointments/${idA}`, {
        user: 'user-admin-a', method: 'PATCH', body: { startAt: target },
      }),
      w.req(`/api/admin/appointments/${idB}`, {
        user: 'user-admin-a', method: 'PATCH', body: { startAt: target },
      }),
    ]);
    expect([rA.status, rB.status].sort()).toEqual([200, 409]);
    const loserId = rA.status === 409 ? idA : idB;
    const loserStart = rA.status === 409 ? startA : startB;
    const winnerId = rA.status === 200 ? idA : idB;
    expect(w.appt(winnerId)!.starts_at).toBe(target);
    expect(w.slotsOf(winnerId)[0].slot_start).toBe(target);
    // Perdedora intacta: batch revertido / CAS, sin liberar su horario.
    expect(w.appt(loserId)!.starts_at).toBe(loserStart);
    expect(w.appt(loserId)!.status).toBe('confirmed');
    const cells = w.slotsOf(loserId);
    expect(cells).toHaveLength(8);
    expect(cells[0].slot_start).toBe(loserStart);
    expect(w.pendingJobs(loserId)).toHaveLength(3);
    expect(w.jobsOf(loserId).filter((j) => !String(j.idempotency_key).startsWith('seed-'))).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ */
/* Reagendar                                                           */
/* ------------------------------------------------------------------ */

describe('reagendar cita admin (PATCH startAt)', () => {
  it('A-01: reagendar reemplaza jobs (viejos cancelled, nuevos con horario nuevo)', async () => {
    const w = await makeWorld();
    const oldStart = slot(MON, '16:40');
    const newStart = slot(addDays(MON, 1), '16:40');
    const id = w.seedAppointment({ startsAt: oldStart, jobs: 'full' });

    const res = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { startAt: newStart },
    });
    expect(res.status).toBe(200);
    expect(w.appt(id)!.starts_at).toBe(newStart);
    expect(w.appt(id)!.ends_at).toBe(plusMin(newStart, 40));
    const cells = w.slotsOf(id);
    expect(cells).toHaveLength(8);
    expect(cells[0].slot_start).toBe(newStart);

    const seeded = w.jobsOf(id).filter((j) => String(j.idempotency_key).startsWith('seed-'));
    expect(seeded).toHaveLength(3);
    expect(seeded.every((j) => j.status === 'cancelled')).toBe(true);

    const fresh = w.jobsOf(id).filter((j) => !String(j.idempotency_key).startsWith('seed-'));
    expect(fresh.map((j) => j.template_key).sort()).toEqual([
      'appointment_reminder', 'appointment_reminder', 'appointment_rescheduled',
    ]);
    const pending = w.pendingJobs(id);
    expect(pending.map((j) => j.template_key)).toEqual([
      'appointment_reminder', 'appointment_reminder',
    ]);
    expectProcessedDemo(fresh.find((j) => j.template_key === 'appointment_rescheduled')!);
    const reminders = pending.filter((j) => j.template_key === 'appointment_reminder')
      .map((j) => j.scheduled_at).sort();
    expect(reminders).toEqual([zonedTimeToUtc(localDateOf(new Date(newStart), TZ), '09:00', TZ).toISOString(), plusMin(newStart, -2 * 60)]);
    for (const job of fresh) {
      // Ningún aviso pendiente puede seguir anunciando la hora vieja como
      // horario de la cita (previousStartsAt sí puede llevarla, como dato).
      const payload = JSON.parse(String(job.payload_json)) as Row;
      expect(payload.startsAt).toBe(newStart);
      expect(payload.startsAt).not.toBe(oldStart);
    }
  });

  it('A-01: reagendar A→B→A no da falso 409 y deja jobs del horario A', async () => {
    const w = await makeWorld();
    const a = slot(MON, '16:40');
    const b = slot(MON, '17:20');
    const created = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST', body: createBody(a),
    });
    expect(created.status).toBe(201);
    const id = (await jsonOf(created)).appointment.id;

    for (const target of [b, a]) {
      const res = await w.req(`/api/admin/appointments/${id}`, {
        user: 'user-admin-a', method: 'PATCH', body: { startAt: target },
      });
      expect(res.status, `reagendar a ${target}`).toBe(200);
    }
    expect(w.appt(id)!.starts_at).toBe(a);
    expect(w.slotsOf(id)).toHaveLength(8);
    expect(w.slotsOf(id)[0].slot_start).toBe(a);
    const pending = w.pendingJobs(id);
    expect(pending).toHaveLength(2); // solo los recordatorios del horario A
    expect(pending.filter((j) => j.template_key === 'appointment_reminder')
      .map((j) => j.scheduled_at).sort())
      .toEqual([zonedTimeToUtc(MON, '09:00', TZ).toISOString(), plusMin(a, -2 * 60)]);
    // 9 jobs en total: recordatorios A y B cancelados (4); confirmación y
    // los 2 avisos de reagendado procesados demo, nunca enviados (3).
    expect(w.jobsOf(id)).toHaveLength(9);
    expect(w.jobsOf(id).filter((j) => j.status === 'cancelled')).toHaveLength(4);
    const processed = w.jobsOf(id).filter((j) => j.status === 'failed');
    expect(processed.map((j) => j.template_key).sort()).toEqual([
      'appointment_confirmation', 'appointment_rescheduled', 'appointment_rescheduled',
    ]);
    processed.forEach(expectProcessedDemo);
  });

  it('reagendar a horario ocupado: 409 y cita + jobs pendientes intactos', async () => {
    const w = await makeWorld();
    const id = w.seedAppointment({ startsAt: slot(MON, '16:40'), jobs: 'full' });
    w.seedAppointment({ startsAt: slot(MON, '17:20') });
    const res = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { startAt: slot(MON, '17:20') },
    });
    expect(res.status).toBe(409);
    expect(w.appt(id)!.starts_at).toBe(slot(MON, '16:40'));
    expect(w.slotsOf(id)).toHaveLength(8);
    expect(w.slotsOf(id)[0].slot_start).toBe(slot(MON, '16:40'));
    // Los avisos del horario vigente no se cancelan por un reagendado fallido.
    expect(w.pendingJobs(id)).toHaveLength(3);
  });

  // A-04: reagendar sin cambio de estado deja fila de historial.
  it('A-04: reagendar sin cambio de estado deja historial de reagendado', async () => {
    const w = await makeWorld();
    const id = w.seedAppointment({ startsAt: slot(MON, '16:40') });
    const res = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { startAt: slot(MON, '17:20') },
    });
    expect(res.status).toBe(200);
    const history = w.db.query(
      'SELECT * FROM appointment_status_history WHERE appointment_id = ?', id,
    );
    expect(history.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(history)).toMatch(/reagend/i);
  });

  // A-04/A-06: PATCH con startAt inválido es 400, nunca 500.
  it('fecha inválida al reagendar: 400, no 500, y la cita no se mueve', async () => {
    const w = await makeWorld();
    const id = w.seedAppointment({ startsAt: slot(MON, '16:40'), jobs: 'full' });
    const res = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { startAt: 'no-es-fecha' },
    });
    expect(res.status).toBe(400);
    expect(w.appt(id)!.starts_at).toBe(slot(MON, '16:40'));
    expect(w.pendingJobs(id)).toHaveLength(3);
  });
});

/* ------------------------------------------------------------------ */
/* Estados: transiciones y sellos                                      */
/* ------------------------------------------------------------------ */

describe('estados de cita admin (PATCH status)', () => {
  it('transiciones válidas: reserved→confirmed→waiting→in_consultation→completed', async () => {
    const w = await makeWorld();
    const id = w.seedAppointment({ status: 'reserved' });
    for (const status of ['confirmed', 'waiting', 'in_consultation', 'completed']) {
      const res = await w.req(`/api/admin/appointments/${id}`, {
        user: 'user-admin-a', method: 'PATCH', body: { status },
      });
      expect(res.status, status).toBe(200);
      expect(w.appt(id)!.status).toBe(status);
    }
    expect(w.slotsOf(id)).toHaveLength(0); // completed libera el lugar
  });

  // A-04: matriz de transiciones en servidor.
  it('A-04: transiciones inválidas se rechazan 409/422 y el estado no cambia', async () => {
    const w = await makeWorld();
    // Matriz REVIEW-AGENDA A-04. Se evitan reaperturas que la matriz permite
    // a clinic_admin (cancelled/completed/no_show → confirmed futuro).
    const invalid: [string, string][] = [
      ['completed', 'waiting'],
      ['cancelled', 'waiting'],
      ['in_consultation', 'cancelled'],
      ['in_consultation', 'no_show'],
      ['pending', 'completed'],
      ['pending', 'in_consultation'],
      ['pending', 'waiting'],
      ['confirmed', 'pending'],
      ['waiting', 'pending'],
      ['reserved', 'in_consultation'],
      ['reserved', 'completed'],
    ];
    const starts = ['16:40', '17:20', '18:00', '18:40', '19:20', '20:00'];
    for (const [i, [from, to]] of invalid.entries()) {
      const day = addDays(MON, Math.floor(i / starts.length));
      const id = w.seedAppointment({ startsAt: slot(day, starts[i % starts.length]), status: from });
      const res = await w.req(`/api/admin/appointments/${id}`, {
        user: 'user-admin-a', method: 'PATCH', body: { status: to },
      });
      expect([409, 422], `${from} → ${to}`).toContain(res.status);
      expect(w.appt(id)!.status, `${from} → ${to}`).toBe(from);
    }
  });

  it('status inventado en PATCH: 400 y el estado no cambia', async () => {
    const w = await makeWorld();
    const id = w.seedAppointment({ status: 'confirmed' });
    const res = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { status: 'inventado' },
    });
    expect(res.status).toBe(400);
    expect(w.appt(id)!.status).toBe('confirmed');
  });

  // A-01.5: confirmar sin reagendar encola el aviso de confirmación.
  it('A-01: confirmar reserved→confirmed encola confirmación sin duplicar recordatorios', async () => {
    const w = await makeWorld();
    const id = w.seedAppointment({ status: 'reserved', jobs: 'reminders' });
    const res = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { status: 'confirmed' },
    });
    expect(res.status).toBe(200);
    const pending = w.pendingJobs(id);
    expect(pending.filter((j) => j.template_key === 'appointment_reminder')).toHaveLength(2);
    expect(pending).toHaveLength(2);
    const confirmations = w.jobsOf(id)
      .filter((j) => j.template_key === 'appointment_confirmation');
    expect(confirmations).toHaveLength(1);
    expectProcessedDemo(confirmations[0]);
    expect(w.jobsOf(id)).toHaveLength(3);
  });

  // A-04: confirmed_at se sella al crear confirmada y al confirmar.
  it('A-04: sello confirmed_at al crear confirmada y al confirmar', async () => {
    const w = await makeWorld();
    const created = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST', body: createBody(slot(MON, '16:40')),
    });
    expect(created.status).toBe(201);
    const createdId = (await jsonOf(created)).appointment.id;
    expect(w.appt(createdId)!.confirmed_at).toBeTruthy();

    const id = w.seedAppointment({ startsAt: slot(MON, '17:20'), status: 'reserved' });
    const res = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { status: 'confirmed' },
    });
    expect(res.status).toBe(200);
    expect(w.appt(id)!.confirmed_at).toBeTruthy();
  });

  // A-04: cancelled_at/cancellation_reason se sellan al cancelar.
  it('A-04: sellos cancelled_at y cancellation_reason al cancelar', async () => {
    const w = await makeWorld();
    const id = w.seedAppointment({});
    const res = await w.req(`/api/admin/appointments/${id}/cancel`, {
      user: 'user-admin-a', method: 'POST',
      body: { reason: 'La paciente pidió moverla', cancellationReason: 'La paciente pidió moverla' },
    });
    expect(res.status).toBe(200);
    expect(w.appt(id)!.cancelled_at).toBeTruthy();
    expect(w.appt(id)!.cancellation_reason).toBe('La paciente pidió moverla');
  });

  // A-04: completed_at se sella al completar.
  it('A-04: sello completed_at al completar', async () => {
    const w = await makeWorld();
    const id = w.seedAppointment({ status: 'in_consultation' });
    const res = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { status: 'completed' },
    });
    expect(res.status).toBe(200);
    expect(w.appt(id)!.completed_at).toBeTruthy();
  });
});

/* ------------------------------------------------------------------ */
/* GET agenda: validación de query                                     */
/* ------------------------------------------------------------------ */

describe('GET /api/admin/appointments', () => {
  it('rango + status válidos filtran la lista', async () => {
    const w = await makeWorld();
    const confirmedId = w.seedAppointment({ startsAt: slot(MON, '16:40'), status: 'confirmed' });
    w.seedAppointment({ startsAt: slot(MON, '17:20'), status: 'cancelled' });
    const from = slot(MON, '00:00');
    const to = slot(addDays(MON, 1), '00:00');
    const res = await w.req(
      `/api/admin/appointments?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&status=confirmed`,
      { user: 'user-admin-a' },
    );
    expect(res.status).toBe(200);
    const ids = (await jsonOf(res)).appointments.map((a: Row) => a.id);
    expect(ids).toEqual([confirmedId]);
  });

  // A-06: GET con from/to inválidos es 400, nunca 500.
  it('A-06: fecha inválida en from/to responde 400, no 500', async () => {
    const w = await makeWorld();
    for (const qs of ['from=no-es-fecha', 'to=no-es-fecha', 'from=no-es-fecha&to=tampoco']) {
      const res = await w.req(`/api/admin/appointments?${qs}`, { user: 'user-admin-a' });
      expect(res.status, qs).toBe(400);
    }
  });

  // A-06: GET con status inválido es 400, no devuelve todo.
  it('A-06: status inválido en query responde 400, no devuelve todo', async () => {
    const w = await makeWorld();
    w.seedAppointment({});
    const res = await w.req('/api/admin/appointments?status=inventado', { user: 'user-admin-a' });
    expect(res.status).toBe(400);
  });
});

/* ------------------------------------------------------------------ */
/* Aislamiento por tenant                                              */
/* ------------------------------------------------------------------ */

describe('aislamiento por tenant en citas admin', () => {
  it('tenant A no ve, edita ni cancela citas de B; ids de B al crear dan 404', async () => {
    const w = await makeWorld();
    const idB = w.seedAppointment({ tenant: 'b', jobs: 'full' });
    const idA = w.seedAppointment({ startsAt: slot(MON, '17:20') });

    const list = await w.req('/api/admin/appointments', { user: 'user-admin-a' });
    expect(list.status).toBe(200);
    const ids = (await jsonOf(list)).appointments.map((a: Row) => a.id);
    expect(ids).toContain(idA);
    expect(ids).not.toContain(idB);

    const patch = await w.req(`/api/admin/appointments/${idB}`, {
      user: 'user-admin-a', method: 'PATCH',
      body: { status: 'cancelled', startAt: slot(MON, '18:00') },
    });
    expect(patch.status).toBe(404);
    const cancel = await w.req(`/api/admin/appointments/${idB}/cancel`, {
      user: 'user-admin-a', method: 'POST', body: {},
    });
    expect(cancel.status).toBe(404);
    expect(w.appt(idB)!.status).toBe('confirmed');
    expect(w.appt(idB)!.starts_at).toBe(slot(MON, '16:40'));
    expect(w.slotsOf(idB)).toHaveLength(8);
    expect(w.pendingJobs(idB)).toHaveLength(3); // jobs de B intactos

    for (const over of [
      { serviceId: 'service-b' },
      { patientId: 'patient-b' },
      { doctorId: 'doctor-b' },
      { clinicId: 'clinic-b' },
    ]) {
      const res = await w.req('/api/admin/appointments', {
        user: 'user-admin-a', method: 'POST',
        body: createBody(slot(MON, '18:40'), over),
      });
      expect(res.status, JSON.stringify(over)).toBe(404);
    }
    expect(w.db.query("SELECT id FROM appointments WHERE tenant_id = 'tenant-a'")).toHaveLength(1);
  });

  it('?tenantId= de otro tenant con sesión normal: 403; sin sesión: 401', async () => {
    const w = await makeWorld();
    const foreign = await w.req('/api/admin/appointments?tenantId=tenant-b', {
      user: 'user-admin-a',
    });
    expect(foreign.status).toBe(403);
    const anon = await w.req('/api/admin/appointments');
    expect(anon.status).toBe(401);
    const anonCreate = await w.req('/api/admin/appointments', {
      method: 'POST', body: createBody(slot(MON, '16:40')),
    });
    expect(anonCreate.status).toBe(401);
  });
});

/* ------------------------------------------------------------------ */
/* PUT /api/admin/ai-settings: no borrar mainOffer/rules al guardar    */
/* ------------------------------------------------------------------ */

describe('PUT /api/admin/ai-settings (mainOffer/rules/enabled)', () => {
  const OFFER = {
    name: 'Chequeo ginecológico completo', priceCents: 120000, priceLabel: '$1,200 MXN',
    pricePermanent: true, doctor: 'Dra. Ficticia A', includes: ['consulta', 'Papanicolaou'],
    address: 'Calle Ficticia 1, Guanajuato, Gto.', durationMinutes: 40,
    durationConfirmed: true, hoursConfirmed: true,
    schedule: { days: 'lunes a viernes', startTimes: ['16:40', '20:00'], lastAppointmentEnds: '20:40', slotsPerDay: 6 },
    pendingConfirmation: ['cédula profesional', 'teléfono'],
  };
  const RULES = 'Oferta principal PRIMERO: chequeo de $1,200 MXN, precio permanente. Sin diagnósticos.';

  async function seedAi(w: Awaited<ReturnType<typeof makeWorld>>, tenant: 'a' | 'b' = 'a') {
    w.db.insert(
      `INSERT INTO settings (tenant_id, key, value, is_public) VALUES (?, 'ai-settings', ?, 0)`,
      `tenant-${tenant}`,
      JSON.stringify({ enabled: false, provider: 'deepseek', tone: 'cercano', mainOffer: OFFER, rules: RULES }),
    );
  }
  const savedAi = (w: Awaited<ReturnType<typeof makeWorld>>, tenant: 'a' | 'b' = 'a') =>
    JSON.parse(String(w.db.one(
      `SELECT value FROM settings WHERE tenant_id = ? AND key = 'ai-settings'`, `tenant-${tenant}`,
    )!.value)) as Row;
  const putAi = (w: Awaited<ReturnType<typeof makeWorld>>, body: Row, user = 'user-admin-a') =>
    w.req('/api/admin/ai-settings', { user, method: 'PUT', body });

  it('payload sin mainOffer/rules los preserva; enabled omitido queda false', async () => {
    const w = await makeWorld();
    await seedAi(w);
    const res = await putAi(w, { tone: 'cálido', greeting: 'Hola' });
    expect(res.status).toBe(200);
    const saved = savedAi(w);
    expect(saved.mainOffer).toEqual(OFFER);
    expect(saved.rules).toBe(RULES);
    expect(saved.enabled).toBe(false);
    expect(saved.tone).toBe('cálido');
    const { settings } = await jsonOf(res);
    expect(settings.mainOffer).toEqual(OFFER);
    expect(settings.rules).toBe(RULES);
    expect(settings.enabled).toBe(false);
  });

  it('enabled solo true con true explícito ("true"/1/omitido apagan)', async () => {
    const w = await makeWorld();
    await seedAi(w);
    for (const enabled of ['true', 1, 'yes', null]) {
      const res = await putAi(w, { enabled });
      expect(res.status).toBe(200);
      expect(savedAi(w).enabled, `enabled=${JSON.stringify(enabled)}`).toBe(false);
    }
    const on = await putAi(w, { enabled: true });
    expect(on.status).toBe(200);
    expect(savedAi(w).enabled).toBe(true);
    expect(savedAi(w).mainOffer).toEqual(OFFER); // encender tampoco borra la oferta
    const off = await putAi(w, {});
    expect(off.status).toBe(200);
    expect(savedAi(w).enabled).toBe(false);
  });

  it('mainOffer/rules que vienen se validan y sanean con whitelist', async () => {
    const w = await makeWorld();
    await seedAi(w);
    const res = await putAi(w, {
      enabled: true,
      rules: '  Reglas nuevas del consultorio.  ',
      mainOffer: {
        name: '  Chequeo completo  ', priceCents: 120000, pricePermanent: true,
        includes: ['consulta', 42, '  ultrasonido  '],
        schedule: { days: 'lunes a viernes', startTimes: ['16:40'], slotsPerDay: 6, extra: 'fuera' },
        apiKey: 'no-debe-guardarse', priceCentsFloat: 1.5, pendingConfirmation: ['teléfono'],
      },
    });
    expect(res.status).toBe(200);
    const saved = savedAi(w);
    expect(saved.rules).toBe('Reglas nuevas del consultorio.');
    expect(saved.mainOffer).toEqual({
      name: 'Chequeo completo', priceCents: 120000, pricePermanent: true,
      includes: ['consulta', 'ultrasonido'],
      schedule: { days: 'lunes a viernes', startTimes: ['16:40'], slotsPerDay: 6 },
      pendingConfirmation: ['teléfono'],
    });
    expect(JSON.stringify(saved)).not.toMatch(/apiKey|no-debe-guardarse|priceCentsFloat/);
  });

  it('mainOffer/rules inválidos: 400 y lo guardado queda intacto', async () => {
    const w = await makeWorld();
    await seedAi(w);
    for (const body of [
      { mainOffer: 'chequeo' },
      { mainOffer: {} },
      { mainOffer: { priceCents: -5 } },
      { mainOffer: { priceCents: 1200.5 } },
      { rules: '' },
      { rules: '   ' },
      { rules: 42 },
      { rules: 'x'.repeat(8001) },
    ]) {
      const res = await putAi(w, body);
      expect(res.status, JSON.stringify(body).slice(0, 60)).toBe(400);
      expect(savedAi(w).mainOffer).toEqual(OFFER);
      expect(savedAi(w).rules).toBe(RULES);
    }
  });

  it('sin ai-settings previo no inventa mainOffer; GET anuncia enabled false', async () => {
    const w = await makeWorld();
    const get = await w.req('/api/admin/ai-settings', { user: 'user-admin-a' });
    expect(get.status).toBe(200);
    expect((await jsonOf(get)).settings.enabled).toBe(false);
    const res = await putAi(w, { tone: 'cálido' });
    expect(res.status).toBe(200);
    const saved = savedAi(w);
    expect(saved.enabled).toBe(false);
    expect('mainOffer' in saved).toBe(false);
    expect(String(saved.rules)).toMatch(/Sin diagnósticos/);
  });

  it('aislamiento: guardar en A no toca el ai-settings de B', async () => {
    const w = await makeWorld();
    await seedAi(w, 'a');
    await seedAi(w, 'b');
    const res = await putAi(w, { enabled: true, rules: 'Reglas solo de A.' });
    expect(res.status).toBe(200);
    expect(savedAi(w, 'a').rules).toBe('Reglas solo de A.');
    expect(savedAi(w, 'b').rules).toBe(RULES);
    expect(savedAi(w, 'b').enabled).toBe(false);
    expect(savedAi(w, 'b').mainOffer).toEqual(OFFER);
  });
});


/* ------------------------------------------------------------------ */
/* GET /api/admin/dashboard: bandera demo fail-closed (como health)    */
/* ------------------------------------------------------------------ */

describe('GET /api/admin/dashboard demo (demo-guard)', () => {
  it('misma matriz que health: señal negativa gana, sin señal no es demo', async () => {
    const cases: [Record<string, string | undefined>, boolean][] = [
      [{ APP_ENV: 'demo', DEMO_MODE: undefined }, true],
      [{ APP_ENV: 'demo', DEMO_MODE: 'true' }, true],
      [{ APP_ENV: 'test', DEMO_MODE: 'true' }, true],
      [{ APP_ENV: 'production', DEMO_MODE: 'true' }, false],
      [{ APP_ENV: 'demo', DEMO_MODE: 'false' }, false],
      [{ APP_ENV: 'production', DEMO_MODE: 'false' }, false],
      [{ APP_ENV: 'test', DEMO_MODE: 'false' }, false],
      [{ APP_ENV: undefined, DEMO_MODE: undefined }, false],
      [{ APP_ENV: 'staging', DEMO_MODE: '1' }, false],
    ];
    for (const [envOver, demo] of cases) {
      const w = await makeWorld(envOver);
      const res = await w.req('/api/admin/dashboard', { user: 'user-admin-a' });
      expect(res.status, JSON.stringify(envOver)).toBe(200);
      expect((await jsonOf(res)).demo, JSON.stringify(envOver)).toBe(demo);
    }
  });
});

/* ------------------------------------------------------------------ */
/* Cierre auditoría UI/agenda: externalBusy, updatedAt, terminales,    */
/* bloqueos por alcance, reply honesto, automations/templates/contacto */
/* ------------------------------------------------------------------ */

describe('GET /api/admin/appointments externalBusySlots', () => {
  it('devuelve ocupados Google del rango y tenant, sin external_id', async () => {
    const w = await makeWorld();
    const startAt = slot(MON, '16:40');
    w.db.insert(
      `INSERT INTO external_busy_slots (id, tenant_id, doctor_id, starts_at, ends_at, source, external_id)
       VALUES ('busy-a', 'tenant-a', 'doctor-a', ?, ?, 'google_calendar', 'evento-secreto-a')`,
      startAt, plusMin(startAt, 40),
    );
    w.db.insert(
      `INSERT INTO external_busy_slots (id, tenant_id, doctor_id, starts_at, ends_at, source, external_id)
       VALUES ('busy-b', 'tenant-b', 'doctor-b', ?, ?, 'google_calendar', 'evento-secreto-b')`,
      startAt, plusMin(startAt, 40),
    );
    // Traslape parcial con el rango: empieza antes de `from` y sigue dentro
    // (se pinta); el que termina justo en `from` o empieza justo en `to`
    // no traslapa y queda fuera.
    const dayStart = slot(MON, '00:00');
    w.db.insert(
      `INSERT INTO external_busy_slots (id, tenant_id, doctor_id, starts_at, ends_at, source, external_id)
       VALUES ('busy-parcial', 'tenant-a', 'doctor-a', ?, ?, 'google_calendar', 'evento-parcial')`,
      plusMin(dayStart, -60), plusMin(dayStart, 30),
    );
    w.db.insert(
      `INSERT INTO external_busy_slots (id, tenant_id, doctor_id, starts_at, ends_at, source, external_id)
       VALUES ('busy-antes', 'tenant-a', 'doctor-a', ?, ?, 'google_calendar', 'evento-antes')`,
      plusMin(dayStart, -60), dayStart,
    );
    w.db.insert(
      `INSERT INTO external_busy_slots (id, tenant_id, doctor_id, starts_at, ends_at, source, external_id)
       VALUES ('busy-despues', 'tenant-a', 'doctor-a', ?, ?, 'google_calendar', 'evento-despues')`,
      plusMin(dayStart, 24 * 60), plusMin(dayStart, 24 * 60 + 40),
    );
    const from = encodeURIComponent(dayStart);
    const to = encodeURIComponent(plusMin(dayStart, 24 * 60));
    const res = await w.req(`/api/admin/appointments?from=${from}&to=${to}`, { user: 'user-admin-a' });
    expect(res.status).toBe(200);
    const data = await jsonOf(res);
    expect(data.externalBusySlots.map((x: Row) => x.id).sort())
      .toEqual(['busy-a', 'busy-parcial']);
    expect(data.externalBusySlots.find((x: Row) => x.id === 'busy-a')).toMatchObject({
      id: 'busy-a', doctorId: 'doctor-a', startsAt: startAt, endsAt: plusMin(startAt, 40),
    });
    expect(JSON.stringify(data.externalBusySlots)).not.toMatch(/external_id|evento-secreto/);
    expect(data.externalBusyTruncated).toBe(false);
    expect(data.externalBusySlotsTruncated).toBe(false);
    expect(data.truncated).toBe(false);
  });

  it('más de 500 ocupados externos: recorta a 500 y levanta bandera de truncado', async () => {
    const w = await makeWorld();
    const base = slot(MON, '00:00');
    for (let i = 0; i < 501; i++) {
      w.db.insert(
        `INSERT INTO external_busy_slots (id, tenant_id, doctor_id, starts_at, ends_at, source, external_id)
         VALUES (?, 'tenant-a', 'doctor-a', ?, ?, 'google_calendar', ?)`,
        `busy-${i}`, plusMin(base, i), plusMin(base, i + 1), `freebusy-${i}`,
      );
    }
    // Ruido de otro tenant en el mismo rango: no cuenta ni se devuelve.
    w.db.insert(
      `INSERT INTO external_busy_slots (id, tenant_id, doctor_id, starts_at, ends_at, source, external_id)
       VALUES ('busy-b', 'tenant-b', 'doctor-b', ?, ?, 'google_calendar', 'freebusy-b')`,
      base, plusMin(base, 40),
    );
    const from = encodeURIComponent(base);
    const to = encodeURIComponent(plusMin(base, 24 * 60));
    const res = await w.req(`/api/admin/appointments?from=${from}&to=${to}`, { user: 'user-admin-a' });
    expect(res.status).toBe(200);
    const data = await jsonOf(res);
    expect(data.externalBusySlots).toHaveLength(500);
    expect(data.externalBusy).toHaveLength(500);
    expect(data.externalBusyTruncated).toBe(true);
    expect(data.externalBusySlotsTruncated).toBe(true);
    expect(data.truncated).toBe(true);
    expect(data.externalBusySlots.every((x: Row) => x.doctorId === 'doctor-a')).toBe(true);
  });

  it('error en external_busy_slots: GET 500 saneado, nunca lista vacía falsa', async () => {
    const w = await makeWorld();
    w.db.raw.exec('DROP TABLE external_busy_slots');
    const from = encodeURIComponent(slot(MON, '00:00'));
    const to = encodeURIComponent(plusMin(slot(MON, '00:00'), 24 * 60));
    const res = await w.req(`/api/admin/appointments?from=${from}&to=${to}`, { user: 'user-admin-a' });
    expect(res.status).toBe(500);
    const data = await jsonOf(res);
    expect(data.code).toBe('internal_error');
    expect(data.externalBusySlots).toBeUndefined();
    expect(JSON.stringify(data)).not.toMatch(/external_busy_slots|no such table/i);
  });
});

describe('checkBlocked espejo Google propio y fail-closed', () => {
  const seedBusy = (
    w: Awaited<ReturnType<typeof makeWorld>>,
    over: { tenant?: string; doctor?: string; startAt: string; endAt: string; id?: string },
  ) => w.db.insert(
    `INSERT INTO external_busy_slots (id, tenant_id, doctor_id, starts_at, ends_at, source, external_id)
     VALUES (?, ?, ?, ?, ?, 'google_calendar', ?)`,
    over.id ?? 'busy-1', over.tenant ?? 'tenant-a', over.doctor ?? 'doctor-a',
    over.startAt, over.endAt, `freebusy:${over.startAt}:${over.endAt}`,
  );

  it('reagendar traslapando el espejo propio (google_event_id) no se bloquea a sí misma', async () => {
    const w = await makeWorld();
    const startAt = slot(MON, '16:40');
    const id = w.seedAppointment({ startsAt: startAt });
    w.db.insert('UPDATE appointments SET google_event_id = ? WHERE id = ?', 'evt-propio', id);
    seedBusy(w, { startAt, endAt: plusMin(startAt, 40) }); // espejo freeBusy de la propia cita
    const res = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { startAt: slot(MON, '17:00') },
    });
    expect(res.status).toBe(200);
    expect(w.appt(id)!.starts_at).toBe(slot(MON, '17:00'));
    expect(w.slotsOf(id)).toHaveLength(8);
  });

  it('espejo fusionado con ocupado real posterior: restar el propio deja el resto bloqueando', async () => {
    const w = await makeWorld();
    const startAt = slot(MON, '16:40');
    const id = w.seedAppointment({ startsAt: startAt });
    w.db.insert('UPDATE appointments SET google_event_id = ? WHERE id = ?', 'evt-propio', id);
    // freeBusy fusiona espejo 16:40-17:20 + ocupado real 17:20-17:30.
    seedBusy(w, { startAt, endAt: slot(MON, '17:30') });
    const res = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { startAt: slot(MON, '17:00') },
    });
    expect(res.status).toBe(409);
    expect((await jsonOf(res)).code).toBe('blocked');
    expect(w.appt(id)!.starts_at).toBe(startAt); // no se movió
  });

  it('sin google_event_id no se resta nada: el ocupado externo sigue bloqueando', async () => {
    const w = await makeWorld();
    const startAt = slot(MON, '16:40');
    const id = w.seedAppointment({ startsAt: startAt }); // google_event_id NULL
    seedBusy(w, { startAt, endAt: plusMin(startAt, 40) });
    const res = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { startAt: slot(MON, '17:00') },
    });
    expect(res.status).toBe(409);
    expect((await jsonOf(res)).code).toBe('blocked');
    expect(w.appt(id)!.starts_at).toBe(startAt);
  });

  it('cambio de doctora: el espejo propio no resta ocupados de la doctora destino', async () => {
    const w = await makeWorld();
    const startAt = slot(MON, '16:40');
    w.db.insert(
      `INSERT INTO doctors (id, tenant_id, clinic_id, full_name, specialty, slot_minutes, is_active)
       VALUES ('doctor-a2', 'tenant-a', 'clinic-a', 'Dra. Ficticia A2', 'Ginecología', 40, 1)`,
    );
    const id = w.seedAppointment({ startsAt: startAt });
    w.db.insert('UPDATE appointments SET google_event_id = ? WHERE id = ?', 'evt-propio', id);
    // Servicio sin doctora fija: si no, el combo servicio/doctora rechaza
    // antes (422 service_doctor_mismatch) y no se llega al bloqueo.
    w.db.insert(`UPDATE services SET doctor_id = NULL WHERE id = 'service-a'`);
    seedBusy(w, { doctor: 'doctor-a2', startAt, endAt: plusMin(startAt, 40) });
    const res = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { doctorId: 'doctor-a2' },
    });
    expect(res.status).toBe(409);
    expect((await jsonOf(res)).code).toBe('blocked');
    expect(w.appt(id)!.doctor_id).toBe('doctor-a');
  });

  it('crear sobre ocupado externo del tenant: 409; ocupado de otro tenant no bloquea', async () => {
    const w = await makeWorld();
    const startAt = slot(MON, '16:40');
    seedBusy(w, { startAt, endAt: plusMin(startAt, 40) });
    const blocked = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST', body: createBody(startAt),
    });
    expect(blocked.status).toBe(409);
    expect((await jsonOf(blocked)).code).toBe('blocked');

    // Fila contaminada de otro tenant apuntando a la doctora de A: el
    // filtro tenant_id la excluye y el lugar de A sigue libre.
    const otherStart = slot(MON, '18:00');
    seedBusy(w, {
      id: 'busy-cruzado', tenant: 'tenant-b', doctor: 'doctor-a',
      startAt: otherStart, endAt: plusMin(otherStart, 40),
    });
    const ok = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST', body: createBody(otherStart),
    });
    expect(ok.status).toBe(201);
  });

  it('error en external_busy_slots al crear/reagendar: 500 fail-closed, sin mutación', async () => {
    const w = await makeWorld();
    const id = w.seedAppointment({ startsAt: slot(MON, '16:40') });
    w.db.raw.exec('DROP TABLE external_busy_slots');

    const create = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST', body: createBody(slot(MON, '18:00')),
    });
    expect(create.status).toBe(500);
    expect((await jsonOf(create)).code).toBe('internal_error');
    expect(w.db.query('SELECT id FROM appointments')).toHaveLength(1); // solo la semilla

    const move = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { startAt: slot(MON, '17:20') },
    });
    expect(move.status).toBe(500);
    expect(w.appt(id)!.starts_at).toBe(slot(MON, '16:40'));
    expect(w.slotsOf(id)).toHaveLength(8);
  });
});

describe('guarda updatedAt y hora en terminales', () => {
  it('PATCH con updatedAt viejo: 409 appointment_changed sin pisar; con el vigente guarda', async () => {
    const w = await makeWorld();
    const id = w.seedAppointment({});
    // updatedAt no-string o vacío: 400 invalid_updated_at, sin coerción ni
    // mutación (un número no se convierte en guarda válida).
    for (const updatedAt of [123, true, '', '   ', {}]) {
      const bad = await w.req(`/api/admin/appointments/${id}`, {
        user: 'user-admin-a', method: 'PATCH', body: { notes: 'no debe guardar', updatedAt },
      });
      expect(bad.status, JSON.stringify(updatedAt)).toBe(400);
      expect((await jsonOf(bad)).code).toBe('invalid_updated_at');
    }
    expect(w.appt(id)!.notes ?? null).toBeNull();
    const stale = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH',
      body: { notes: 'nota vieja', updatedAt: '2000-01-01T00:00:00.000Z' },
    });
    expect(stale.status).toBe(409);
    expect((await jsonOf(stale)).code).toBe('appointment_changed');
    expect(w.appt(id)!.notes ?? null).toBeNull();
    const current = String(w.appt(id)!.updated_at);
    const ok = await w.req(`/api/admin/appointments/${id}`, {
      user: 'user-admin-a', method: 'PATCH', body: { notes: 'nota nueva', updatedAt: current },
    });
    expect(ok.status).toBe(200);
    expect(w.appt(id)!.notes).toBe('nota nueva');
  });

  it('cancelar con updatedAt viejo: 409 y sigue activa; con el vigente cancela', async () => {
    const w = await makeWorld();
    const id = w.seedAppointment({ startsAt: slot(MON, '17:20') });
    const bad = await w.req(`/api/admin/appointments/${id}/cancel`, {
      user: 'user-admin-a', method: 'POST', body: { updatedAt: 123 },
    });
    expect(bad.status).toBe(400);
    expect((await jsonOf(bad)).code).toBe('invalid_updated_at');
    expect(w.appt(id)!.status).toBe('confirmed');
    const stale = await w.req(`/api/admin/appointments/${id}/cancel`, {
      user: 'user-admin-a', method: 'POST', body: { updatedAt: '2000-01-01T00:00:00.000Z' },
    });
    expect(stale.status).toBe(409);
    expect((await jsonOf(stale)).code).toBe('appointment_changed');
    expect(w.appt(id)!.status).toBe('confirmed');
    const ok = await w.req(`/api/admin/appointments/${id}/cancel`, {
      user: 'user-admin-a', method: 'POST', body: { updatedAt: String(w.appt(id)!.updated_at) },
    });
    expect(ok.status).toBe(200);
    expect(w.appt(id)!.status).toBe('cancelled');
  });

  it('hora distinta en terminal sin reabrir: 422; cerrar activa la reporta ignorada', async () => {
    const w = await makeWorld();
    const done = w.seedAppointment({ status: 'completed', startsAt: slot(MON, '16:40') });
    const res = await w.req(`/api/admin/appointments/${done}`, {
      user: 'user-admin-a', method: 'PATCH', body: { startAt: slot(MON, '17:20') },
    });
    expect(res.status).toBe(422);
    expect((await jsonOf(res)).code).toBe('terminal_time_locked');
    expect(w.appt(done)!.starts_at).toBe(slot(MON, '16:40'));

    const active = w.seedAppointment({ startsAt: slot(MON, '18:00') });
    const closing = await w.req(`/api/admin/appointments/${active}`, {
      user: 'user-admin-a', method: 'PATCH',
      body: { status: 'cancelled', startAt: slot(MON, '18:40') },
    });
    expect(closing.status).toBe(200);
    expect((await jsonOf(closing)).ignoredFields).toEqual(['startAt']);
    expect(w.appt(active)!.starts_at).toBe(slot(MON, '18:00'));
    expect(w.appt(active)!.status).toBe('cancelled');
  });
});

describe('POST /api/admin/blocked-slots conflictos por alcance', () => {
  it('alcance doctora cuenta solo su agenda; alcance clínica cuenta la clínica', async () => {
    const w = await makeWorld();
    const startAt = slot(MON, '16:40');
    w.seedAppointment({ startsAt: startAt });
    w.db.insert(
      `INSERT INTO doctors (id, tenant_id, clinic_id, full_name, specialty, slot_minutes, is_active)
       VALUES ('doctor-a2', 'tenant-a', 'clinic-a', 'Dra. Ficticia A2', 'Ginecología', 40, 1)`,
    );
    w.db.insert(
      `INSERT INTO appointments (id, tenant_id, clinic_id, doctor_id, service_id, patient_id,
                                 code, starts_at, ends_at, status, notify_channel, source, price_cents)
       VALUES ('cita-a2', 'tenant-a', 'clinic-a', 'doctor-a2', 'service-a', 'patient-a',
               'PM-A2', ?, ?, 'confirmed', 'email', 'web', 120000)`,
      startAt, plusMin(startAt, 40),
    );
    const byDoctor = await w.req('/api/admin/blocked-slots', {
      user: 'user-admin-a', method: 'POST',
      body: { doctorId: 'doctor-a', startAt, endAt: plusMin(startAt, 40), reason: 'prueba' },
    });
    expect(byDoctor.status).toBe(201);
    expect((await jsonOf(byDoctor)).conflictingAppointments).toBe(1);
    const byClinic = await w.req('/api/admin/blocked-slots', {
      user: 'user-admin-a', method: 'POST',
      body: { clinicId: 'clinic-a', startAt, endAt: plusMin(startAt, 40), reason: 'prueba' },
    });
    expect(byClinic.status).toBe(201);
    expect((await jsonOf(byClinic)).conflictingAppointments).toBe(2);
  });
});

describe('conversaciones: reply honesto y closed no se reabre', () => {
  function seedConversation(
    w: Awaited<ReturnType<typeof makeWorld>>,
    over: Row = {},
  ): string {
    const id = String(over.id ?? 'conv-1');
    w.db.insert(
      `INSERT INTO conversations (id, tenant_id, patient_id, channel, external_id, status, ai_enabled, ai_paused, unread_count, last_message_at)
       VALUES (?, 'tenant-a', 'patient-a', ?, ?, ?, 1, 0, ?, ?)`,
      id, String(over.channel ?? 'messenger'),
      (over.external_id as string | null) ?? '1234567890123456',
      String(over.status ?? 'open'), Number(over.unread ?? 0), new Date().toISOString(),
    );
    w.db.insert(
      `INSERT INTO messages (id, tenant_id, conversation_id, direction, sender_type, channel, body, status, created_at)
       VALUES (?, 'tenant-a', ?, 'inbound', 'patient', ?, 'Hola', 'received', ?)`,
      `msg-in-${id}`, id, String(over.channel ?? 'messenger'), new Date().toISOString(),
    );
    return id;
  }

  it('demo y contradicción: cero salidas externas, queued_test, nunca sent', async () => {
    for (const envOver of [
      { APP_ENV: 'demo', DEMO_MODE: 'true' },
      { APP_ENV: 'production', DEMO_MODE: 'true' },
      { APP_ENV: 'demo', DEMO_MODE: 'false' },
    ]) {
      const w = await makeWorld({
        ...envOver,
        META_PAGE_ACCESS_TOKEN: 'token-falso-de-prueba',
        RESEND_API_KEY: 're_falso_de_prueba',
        RESEND_FROM_EMAIL: 'citas@ejemplo.mx',
      });
      const convId = seedConversation(w);
      let fetches = 0;
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (async () => { fetches += 1; throw new Error('red prohibida en test'); }) as typeof fetch;
      try {
        const res = await w.req(`/api/admin/conversations/${convId}/reply`, {
          user: 'user-admin-a', method: 'POST', body: { body: 'Respuesta de prueba' },
        });
        expect(res.status, JSON.stringify(envOver)).toBe(201);
        const data = await jsonOf(res);
        expect(data.sent, JSON.stringify(envOver)).toBe(false);
        expect(data.delivery).toBe('queued_test');
        expect(data.message.status).toBe('failed');
        expect(String(data.detail)).toMatch(/No se envió/);
      } finally {
        globalThis.fetch = originalFetch;
      }
      expect(fetches, JSON.stringify(envOver)).toBe(0);
    }
  });

  it('reply manual por Zernio: accepted_by_zernio y metadata completa para reintento', async () => {
    const w = await makeWorld({
      APP_ENV: 'production',
      DEMO_MODE: 'false',
      META_PAGE_ID: '1121622451045438',
      ZERNIO_API_KEY: 'zernio-api-key-de-prueba-1234567890',
      ZERNIO_WEBHOOK_SECRET: 'secreto-webhook-zernio-de-prueba-123456',
    });
    // Transporte activo Zernio + mapeo de la conversación (Zapier
    // retirado: el reply manual sale por el transporte del tenant).
    w.db.insert(
      `INSERT INTO settings (tenant_id, key, value, is_public)
       VALUES ('tenant-a', 'messenger-provider', ?, 0)`,
      JSON.stringify({ active: 'zernio', shadow: [] }),
    );
    w.db.insert(
      `INSERT INTO provider_identities
         (id, tenant_id, provider, page_id, psid, external_account_id,
          external_conversation_id)
       VALUES ('pi-1', 'tenant-a', 'zernio', '1121622451045438',
               '1234567890123456', 'acc_zernio_1', 'conv_zernio_1')`,
    );
    const convId = seedConversation(w);
    const originalFetch = globalThis.fetch;
    let failSend = false;
    globalThis.fetch = (async () =>
      new Response('{}', { status: failSend ? 500 : 200 })) as typeof fetch;
    try {
      const res = await w.req(`/api/admin/conversations/${convId}/reply`, {
        user: 'user-admin-a', method: 'POST', body: { body: 'Respuesta manual' },
      });
      expect(res.status).toBe(201);
      const data = await jsonOf(res);
      expect(data.delivery).toBe('accepted_by_zernio');
      expect(String(data.detail)).toContain('accepted_by_zernio');
      let row = w.db.one(
        `SELECT status, metadata_json FROM messages
          WHERE conversation_id = ? AND direction = 'outbound' ORDER BY created_at DESC LIMIT 1`,
        convId,
      )!;
      expect(row.status).toBe('sent');
      let metadata = JSON.parse(String(row.metadata_json)) as Record<string, unknown>;
      expect(metadata.delivery).toBe('accepted_by_zernio');
      expect(metadata.transport).toBe('zernio');
      expect(metadata.send_status).toBe('sent');
      expect(metadata.zapier_attempts).toBe(1);
      expect(metadata.page_id).toBe('1121622451045438');
      expect(typeof metadata.inbound_at).toBe('string');

      // Si Zernio falla, la fila queda recogible por el cron:
      // transport zernio + send_status failed + attempts/inbound_at.
      failSend = true;
      const res2 = await w.req(`/api/admin/conversations/${convId}/reply`, {
        user: 'user-admin-a', method: 'POST', body: { body: 'Otra respuesta' },
      });
      const data2 = await jsonOf(res2);
      expect(data2.sent).toBe(false);
      expect(data2.delivery).toBe('failed');
      expect(String(data2.detail)).toContain('reintento automático');
      row = w.db.one(
        `SELECT status, metadata_json FROM messages
          WHERE conversation_id = ? AND direction = 'outbound' ORDER BY created_at DESC, rowid DESC LIMIT 1`,
        convId,
      )!;
      expect(row.status).toBe('failed');
      metadata = JSON.parse(String(row.metadata_json)) as Record<string, unknown>;
      expect(metadata.transport).toBe('zernio');
      expect(metadata.send_status).toBe('failed');
      expect(metadata.zapier_attempts).toBe(1);
      expect(typeof metadata.inbound_at).toBe('string');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('sin credenciales correo tampoco finge sent; closed rechaza pause/resume/reply', async () => {
    const w = await makeWorld();
    const emailConv = seedConversation(w, { id: 'conv-email', channel: 'email', external_id: null });
    const res = await w.req(`/api/admin/conversations/${emailConv}/reply`, {
      user: 'user-admin-a', method: 'POST', body: { body: 'Respuesta por correo' },
    });
    expect(res.status).toBe(201);
    const data = await jsonOf(res);
    expect(data.sent).toBe(false);
    expect(data.delivery).toBe('queued_test');
    expect(data.message.status).toBe('failed');

    const closed = seedConversation(w, { id: 'conv-closed', status: 'closed' });
    for (const action of ['pause-ai', 'resume-ai', 'reply']) {
      const r = await w.req(`/api/admin/conversations/${closed}/${action}`, {
        user: 'user-admin-a', method: 'POST', body: { body: 'Hola' },
      });
      expect(r.status, action).toBe(409);
      expect((await jsonOf(r)).code).toBe('conversation_closed');
    }
    const row = w.db.one('SELECT status, ai_paused FROM conversations WHERE id = ?', closed)!;
    expect(row.status).toBe('closed');
    expect(row.ai_paused).toBe(0);
  });

  it('abrir hilo limpia unread_count (GET messages) y mark-read idempotente, con tenant/roles', async () => {
    const w = await makeWorld();
    const convId = seedConversation(w, { id: 'conv-unread', unread: 3 });
    const unreadOf = (id: string) => Number(
      w.db.one('SELECT unread_count FROM conversations WHERE id = ?', id)!.unread_count,
    );

    // La lista sí reporta el badge antes de abrir.
    const list = await w.req('/api/admin/conversations', { user: 'user-admin-a' });
    expect(list.status).toBe(200);
    const listed = (await jsonOf(list)).conversations.find((c: Row) => c.id === convId);
    expect(listed.unreadCount).toBe(3);

    // Otro tenant no abre ni marca: 404 y el unread queda intacto;
    // tampoco puede saltar con ?tenantId= ajeno (tenantScope 403).
    w.db.insert('UPDATE conversations SET unread_count = 5 WHERE id = ?', convId);
    const foreignGet = await w.req(`/api/admin/conversations/${convId}/messages`, { user: 'user-admin-b' });
    expect(foreignGet.status).toBe(404);
    const foreignMark = await w.req(`/api/admin/conversations/${convId}/mark-read`, {
      user: 'user-admin-b', method: 'POST', body: {},
    });
    expect(foreignMark.status).toBe(404);
    const foreignScope = await w.req(`/api/admin/conversations/${convId}/mark-read?tenantId=tenant-a`, {
      user: 'user-admin-b', method: 'POST', body: {},
    });
    expect(foreignScope.status).toBe(403);
    expect(unreadOf(convId)).toBe(5);

    // Superadmin sin ?tenantId= no opera "en el aire"; con tenant sí.
    const superNoTenant = await w.req(`/api/admin/conversations/${convId}/mark-read`, {
      user: 'user-superadmin', method: 'POST', body: {},
    });
    expect(superNoTenant.status).toBe(400);
    expect((await jsonOf(superNoTenant)).code).toBe('tenant_required');
    expect(unreadOf(convId)).toBe(5);

    // Abrir el hilo (lo que la UI ya llama) limpia y devuelve unread 0
    // en `conversation`, de donde la UI parchea el badge.
    const opened = await w.req(`/api/admin/conversations/${convId}/messages`, { user: 'user-admin-a' });
    expect(opened.status).toBe(200);
    const openedData = await jsonOf(opened);
    expect(openedData.messages.length).toBeGreaterThan(0);
    expect(openedData.conversation.unreadCount).toBe(0);
    expect(openedData.conversation.unread_count).toBe(0);
    expect(unreadOf(convId)).toBe(0);

    // mark-read explícito: recepción del tenant puede (misma superficie
    // que lista/hilo/reply), es idempotente y no toca status/ai_paused.
    w.db.insert('UPDATE conversations SET unread_count = 2 WHERE id = ?', convId);
    const marked = await w.req(`/api/admin/conversations/${convId}/mark-read`, {
      user: 'user-receptionist-a', method: 'POST', body: {},
    });
    expect(marked.status).toBe(200);
    const markedData = await jsonOf(marked);
    expect(markedData.ok).toBe(true);
    expect(markedData.conversation.unreadCount).toBe(0);
    expect(markedData.conversation.status).toBe('open');
    expect(unreadOf(convId)).toBe(0);
    const markedAgain = await w.req(`/api/admin/conversations/${convId}/mark-read`, {
      user: 'user-receptionist-a', method: 'POST', body: {},
    });
    expect(markedAgain.status).toBe(200);
    expect((await jsonOf(markedAgain)).conversation.unreadCount).toBe(0);

    // Superadmin con tenant explícito también marca (y solo ese tenant).
    w.db.insert('UPDATE conversations SET unread_count = 1 WHERE id = ?', convId);
    const superMark = await w.req(`/api/admin/conversations/${convId}/mark-read?tenantId=tenant-a`, {
      user: 'user-superadmin', method: 'POST', body: {},
    });
    expect(superMark.status).toBe(200);
    expect(unreadOf(convId)).toBe(0);

    // Cerrada: leer/mark-read limpia el badge pero NO la reabre.
    const closed = seedConversation(w, {
      id: 'conv-closed-unread', status: 'closed', unread: 4, external_id: '9999888877776666',
    });
    const closedOpened = await w.req(`/api/admin/conversations/${closed}/messages`, { user: 'user-admin-a' });
    expect(closedOpened.status).toBe(200);
    const closedData = await jsonOf(closedOpened);
    expect(closedData.conversation.unreadCount).toBe(0);
    expect(closedData.conversation.status).toBe('closed');
    w.db.insert('UPDATE conversations SET unread_count = 2 WHERE id = ?', closed);
    const closedMark = await w.req(`/api/admin/conversations/${closed}/mark-read`, {
      user: 'user-admin-a', method: 'POST', body: {},
    });
    expect(closedMark.status).toBe(200);
    expect((await jsonOf(closedMark)).conversation.status).toBe('closed');
    expect(unreadOf(closed)).toBe(0);
    expect(w.db.one('SELECT status FROM conversations WHERE id = ?', closed)!.status).toBe('closed');
  });
});

describe('automations/templates/settings de contacto', () => {
  it('automations: defaults del motor y PUT parcial con alias no revive apagadas', async () => {
    const w = await makeWorld();
    const get = await w.req('/api/admin/automations', { user: 'user-admin-a' });
    expect(get.status).toBe(200);
    const byKey = Object.fromEntries(
      (await jsonOf(get)).automations.map((a: Row) => [a.key, a]),
    ) as Record<string, Row>;
    expect(byKey.confirmation.enabled).toBe(true);
    expect(byKey.reminder_24h.enabled).toBe(true);
    expect(byKey.reminder_2h.enabled).toBe(true);
    expect(byKey.waitlist_notify.enabled).toBe(false);
    expect(String(byKey.waitlist_notify.description)).toMatch(/Manual/);
    expect(byKey.no_show_followup.enabled).toBe(false);

    const put = await w.req('/api/admin/automations', {
      user: 'user-admin-a', method: 'PUT',
      body: { automations: [{ key: 'reminder24h', channel: 'email', enabled: false }] },
    });
    expect(put.status).toBe(200);
    const after = Object.fromEntries(
      (await jsonOf(put)).automations.map((a: Row) => [a.key, a]),
    ) as Record<string, Row>;
    expect(after.reminder_24h.enabled).toBe(false);
    expect(after.confirmation.enabled).toBe(true);
    expect(after.reminder_2h.enabled).toBe(true);
    const stored = JSON.parse(String(w.db.one(
      `SELECT value FROM settings WHERE tenant_id = 'tenant-a' AND key = 'automations'`,
    )!.value)) as Row;
    expect((stored.reminder_24h as Row).enabled).toBe(false);
    expect('reminder24h' in stored).toBe(false);
  });

  it('templates: claves y variables exactas del motor', async () => {
    const w = await makeWorld();
    const res = await w.req('/api/admin/templates', { user: 'user-admin-a' });
    expect(res.status).toBe(200);
    const templates = (await jsonOf(res)).templates as Row[];
    expect(templates.map((t) => t.key).sort()).toEqual([
      'appointment_cancelled', 'appointment_confirmation', 'appointment_reminder',
      'appointment_rescheduled', 'waitlist_available',
    ]);
    const all = JSON.stringify(templates);
    expect(all).toMatch(/\{\{patient_name\}\}/);
    expect(all).toMatch(/\{\{service_name\}\}/);
    expect(all).toMatch(/\{\{booking_url\}\}/);
    expect(all).not.toMatch(/\{\{(nombre|servicio|fecha|hora|codigo)\}\}/);
  });

  it('settings.site acepta phone/whatsapp de contacto sin habilitar canal whatsapp', async () => {
    const w = await makeWorld();
    const put = await w.req('/api/admin/settings/site', {
      user: 'user-admin-a', method: 'PUT',
      body: { value: { name: 'Ginecología Integral Gto', phone: '956 509 1964', whatsapp: true } },
    });
    expect(put.status).toBe(200);
    expect((await jsonOf(put)).value).toMatchObject({ phone: '956 509 1964', whatsapp: true });
    const row = w.db.one(
      `SELECT is_public FROM settings WHERE tenant_id = 'tenant-a' AND key = 'site'`,
    )!;
    expect(row.is_public).toBe(1);

    const bad = await w.req('/api/admin/settings/site', {
      user: 'user-admin-a', method: 'PUT',
      body: { value: { phone: 'no-es-telefono' } },
    });
    expect(bad.status).toBe(400);
    expect((await jsonOf(bad)).code).toBe('invalid_contact');

    // El contacto no crea canal de avisos: notifyChannel whatsapp cae a email.
    const created = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST',
      body: createBody(slot(MON, '16:40'), { notifyChannel: 'whatsapp' }),
    });
    expect(created.status).toBe(201);
    const { appointment } = await jsonOf(created);
    expect(w.appt(appointment.id)!.notify_channel).toBe('email');
    expect(w.jobsOf(appointment.id).every((j) => j.channel === 'email')).toBe(true);
  });

  it('settings.site.doctorPhotoUrl: /images same-origin o https, público y recortado; resto 400', async () => {
    const w = await makeWorld();
    const putSite = (value: Row, user = 'user-admin-a') => w.req('/api/admin/settings/site', {
      user, method: 'PUT', body: { value },
    });
    const storedSite = () => JSON.parse(String(w.db.one(
      `SELECT value FROM settings WHERE tenant_id = 'tenant-a' AND key = 'site'`,
    )!.value)) as Row;

    // Ruta demo del editor + teléfono confirmado: se guarda público
    // (is_public=1) y recortado, tal como se validó.
    const ok = await putSite({
      name: 'Ginecología Integral Gto',
      phone: ' 956 509 1964 ',
      doctorPhotoUrl: ' /images/dra-blanca-carranza-900x1100.webp ',
    });
    expect(ok.status).toBe(200);
    expect((await jsonOf(ok)).value).toMatchObject({
      phone: '956 509 1964',
      doctorPhotoUrl: '/images/dra-blanca-carranza-900x1100.webp',
    });
    expect(storedSite().doctorPhotoUrl).toBe('/images/dra-blanca-carranza-900x1100.webp');
    expect(w.db.one(
      `SELECT is_public FROM settings WHERE tenant_id = 'tenant-a' AND key = 'site'`,
    )!.is_public).toBe(1);

    // https con host y vacío (quitar foto -> iniciales) también valen.
    const https = await putSite({ doctorPhotoUrl: 'https://cdn.ejemplo.mx/fotos/dra.webp' });
    expect(https.status).toBe(200);
    expect(storedSite().doctorPhotoUrl).toBe('https://cdn.ejemplo.mx/fotos/dra.webp');
    const empty = await putSite({ doctorPhotoUrl: '' });
    expect(empty.status).toBe(200);
    expect(storedSite().doctorPhotoUrl).toBe('');

    // Todo lo demás se rechaza SIN pisar lo guardado: http, protocol-
    // relative, fuera de /images, traversal (crudo y codificado),
    // esquemas peligrosos, credenciales en URL, https sin host,
    // espacios/comillas y tipos no-string. El alias snake igual.
    await putSite({ doctorPhotoUrl: '/images/dra-blanca-carranza-900x1100.webp' });
    const invalid: unknown[] = [
      'http://cdn.ejemplo.mx/foto.webp',
      '//evil.ejemplo.mx/foto.webp',
      '/otra-carpeta/foto.webp',
      '/images/../secreto.webp',
      '/images/%2e%2e/secreto.webp',
      '/images/foto con espacios.webp',
      'javascript:alert(1)',
      'data:image/png;base64,iVBORw0KGgo=',
      'https://usuario:clave@cdn.ejemplo.mx/foto.webp',
      'https:cdn.ejemplo.mx/foto.webp',
      123,
      { url: '/images/foto.webp' },
    ];
    for (const doctorPhotoUrl of invalid) {
      const res = await putSite({ doctorPhotoUrl });
      expect(res.status, JSON.stringify(doctorPhotoUrl)).toBe(400);
      expect((await jsonOf(res)).code, JSON.stringify(doctorPhotoUrl)).toBe('invalid_doctor_photo_url');
      expect(storedSite().doctorPhotoUrl).toBe('/images/dra-blanca-carranza-900x1100.webp');
    }
    const snake = await putSite({ doctor_photo_url: 'http://cdn.ejemplo.mx/foto.webp' });
    expect(snake.status).toBe(400);
    expect((await jsonOf(snake)).code).toBe('invalid_doctor_photo_url');

    // Teléfono de contacto: alias y URL de chat con credenciales o
    // display inflado de separadores tampoco se publican.
    for (const value of [
      { whatsappPhone: 'no-es-telefono' },
      { whatsappUrl: 'https://usuario:clave@wa.me/19565091964' },
      { phone: `956${' '.repeat(40)}509 1964` },
    ]) {
      const res = await putSite(value);
      expect(res.status, JSON.stringify(value)).toBe(400);
      expect((await jsonOf(res)).code).toBe('invalid_contact');
    }

    // Roles sin regresión: recepción no edita settings ni lee
    // automations/templates (adminOnly), aunque sí atiende conversaciones.
    for (const [method, path] of [
      ['PUT', '/api/admin/settings/site'],
      ['GET', '/api/admin/settings/site'],
      ['GET', '/api/admin/automations'],
      ['GET', '/api/admin/templates'],
    ] as const) {
      const res = await w.req(path, {
        user: 'user-receptionist-a', method,
        body: method === 'PUT' ? { value: { phone: '956 509 1964' } } : undefined,
      });
      expect(res.status, `${method} ${path}`).toBe(403);
    }
  });

  it('settings.site messengerUrl/mapUrl: https canónico o vacío en servidor; resto 400 sin pisar', async () => {
    const w = await makeWorld();
    const putSite = (value: Row, user = 'user-admin-a', qs = '') => w.req(
      `/api/admin/settings/site${qs}`, { user, method: 'PUT', body: { value } },
    );
    const storedSite = (tenant: 'a' | 'b' = 'a') => {
      const row = w.db.one(
        `SELECT value FROM settings WHERE tenant_id = ? AND key = 'site'`, `tenant-${tenant}`,
      );
      return row ? JSON.parse(String(row.value)) as Row : null;
    };
    const MESSENGER = 'https://m.me/1121622451045438';
    const MAP = 'https://www.google.com/maps/search/?api=1&query=Plaza+de+la+Paz+20';

    // Válidos con espacios alrededor: se guardan públicos y recortados,
    // tal como se validaron (lo publicado = lo validado).
    const ok = await putSite({
      name: 'Ginecología Integral Gto', phone: '956 509 1964',
      messengerUrl: ` ${MESSENGER} `, mapUrl: ` ${MAP} `,
    });
    expect(ok.status).toBe(200);
    expect((await jsonOf(ok)).value).toMatchObject({ messengerUrl: MESSENGER, mapUrl: MAP });
    expect(storedSite()).toMatchObject({ messengerUrl: MESSENGER, mapUrl: MAP });
    expect(w.db.one(
      `SELECT is_public FROM settings WHERE tenant_id = 'tenant-a' AND key = 'site'`,
    )!.is_public).toBe(1);
    expect(storedSite('b')).toBeNull(); // guardar en A no crea/toca el site de B

    // Vacío/null = sin enlace (válido); alias snake_case válido también.
    for (const value of [
      { messengerUrl: '', mapUrl: '' },
      { messengerUrl: null, mapUrl: null },
      { messenger_url: MESSENGER, map_url: MAP },
    ]) {
      const res = await putSite(value);
      expect(res.status, JSON.stringify(value)).toBe(200);
    }
    await putSite({ name: 'Ginecología Integral Gto', messengerUrl: MESSENGER, mapUrl: MAP });

    // Inválidos: 400 con código claro por campo y SIN pisar lo guardado
    // (ni siquiera el resto del payload). Credenciales en la URL es el
    // hueco que safeHttpsUrl del front dejaba pasar a la copia pública.
    const invalidMessenger: unknown[] = [
      'http://m.me/1121622451045438',
      '//m.me/1121622451045438',
      'javascript:alert(1)',
      'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
      'https:m.me/1121622451045438',
      'https://usuario:clave@m.me/1121622451045438',
      'https://usuario@m.me/1121622451045438',
      'https://@m.me/1121622451045438',
      'https://m.me/1121 621451045438',
      "https://m.me/1121622451045438'",
      'https://m.me/1121622451045438\u0001',
      'https:\\\\m.me\\1121622451045438',
      1121622451045438,
      { url: MESSENGER },
      true,
    ];
    for (const messengerUrl of invalidMessenger) {
      const res = await putSite({ name: 'No debe guardarse', messengerUrl });
      expect(res.status, JSON.stringify(messengerUrl)).toBe(400);
      expect((await jsonOf(res)).code, JSON.stringify(messengerUrl)).toBe('invalid_messenger_url');
      expect(storedSite()).toMatchObject({
        name: 'Ginecología Integral Gto', messengerUrl: MESSENGER, mapUrl: MAP,
      });
    }
    const invalidMap: unknown[] = [
      'http://www.google.com/maps/search/?api=1&query=Plaza',
      '//www.google.com/maps',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'https:www.google.com/maps',
      'https://usuario:clave@www.google.com/maps',
      'https://www.google.com/maps/search/?api=1&query=Plaza de la Paz',
      'https://www.google.com/maps"',
      42,
      [MAP],
    ];
    for (const mapUrl of invalidMap) {
      const res = await putSite({ name: 'No debe guardarse', mapUrl });
      expect(res.status, JSON.stringify(mapUrl)).toBe(400);
      expect((await jsonOf(res)).code, JSON.stringify(mapUrl)).toBe('invalid_map_url');
      expect(storedSite()).toMatchObject({
        name: 'Ginecología Integral Gto', messengerUrl: MESSENGER, mapUrl: MAP,
      });
    }
    // Alias snake_case: misma validación, no es puerta trasera.
    for (const [value, code] of [
      [{ messenger_url: 'https://usuario:clave@m.me/1121622451045438' }, 'invalid_messenger_url'],
      [{ map_url: 'http://www.google.com/maps' }, 'invalid_map_url'],
    ] as const) {
      const res = await putSite(value);
      expect(res.status, JSON.stringify(value)).toBe(400);
      expect((await jsonOf(res)).code).toBe(code);
      expect(storedSite()).toMatchObject({ messengerUrl: MESSENGER, mapUrl: MAP });
    }

    // Roles/tenant sin regresión: recepción 403 (adminOnly antes de
    // validar) y superadmin solo opera el tenant de ?tenantId=.
    const reception = await putSite({ messengerUrl: 'http://m.me/1' }, 'user-receptionist-a');
    expect(reception.status).toBe(403);
    const noTenant = await putSite({ messengerUrl: MESSENGER }, 'user-superadmin');
    expect(noTenant.status).toBe(400);
    expect((await jsonOf(noTenant)).code).toBe('tenant_required');
    const superB = await putSite(
      { messengerUrl: MESSENGER, mapUrl: '' }, 'user-superadmin', '?tenantId=tenant-b',
    );
    expect(superB.status).toBe(200);
    expect(storedSite('b')).toMatchObject({ messengerUrl: MESSENGER, mapUrl: '' });
    expect(storedSite('a')).toMatchObject({ messengerUrl: MESSENGER, mapUrl: MAP });
  });

  it('auditoría admin vía sanitizador de lib/db: metadata útil sin PII/secretos en claro', async () => {
    const w = await makeWorld();
    const put = await w.req('/api/admin/settings/site', {
      user: 'user-admin-a', method: 'PUT',
      body: { value: { phone: '956 509 1964', messengerUrl: 'https://m.me/1121622451045438' } },
    });
    expect(put.status).toBe(200);
    const created = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST', body: createBody(slot(MON, '16:40')),
    });
    expect(created.status).toBe(201);

    const rows = w.db.query(
      `SELECT tenant_id, user_id, action, entity_type, entity_id, metadata_json
         FROM audit_logs ORDER BY created_at, action`,
    );
    const settingsRow = rows.find((r) => r.action === 'settings.update')!;
    expect(settingsRow).toMatchObject({
      tenant_id: 'tenant-a', user_id: 'user-admin-a',
      entity_type: 'settings', entity_id: 'site',
    });
    expect(JSON.parse(String(settingsRow.metadata_json))).toEqual({
      actor_role: 'clinic_admin', via_superadmin: false,
    });
    const apptRow = rows.find((r) => r.action === 'appointment.create')!;
    expect(apptRow.tenant_id).toBe('tenant-a');
    expect(apptRow.entity_type).toBe('appointment');
    const apptMeta = JSON.parse(String(apptRow.metadata_json)) as Row;
    expect(apptMeta).toMatchObject({
      status: 'confirmed', notifyChannel: 'email',
      actor_role: 'clinic_admin', via_superadmin: false,
    });
    expect(apptMeta.startAt).toBe(slot(MON, '16:40')); // fecha ISO no se redacta
    // Ni la paciente (correo/teléfono/PSID/nombre) ni el teléfono de
    // contacto del site quedan en claro en ninguna metadata.
    const allMeta = rows.map((r) => String(r.metadata_json)).join('\n');
    for (const pii of [
      'paciente.a@ejemplo.mx', '462 000 0001', '1234567890123456',
      'Paciente Ficticia A', '956 509 1964', 'admin@a.ejemplo.mx',
    ]) {
      expect(allMeta, pii).not.toContain(pii);
    }
  });
});

describe('onError admin: log saneado sin PII', () => {
  it('err con PII/secreto en mensaje y name artesanal: solo nombre saneado, 500 genérico', async () => {
    const w = await makeWorld();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const originalPrepare = w.db.prepare.bind(w.db);
    let crafted: Error | null = null;
    w.db.prepare = (sql: string) => {
      if (crafted && sql.includes('FROM settings')) throw crafted;
      return originalPrepare(sql);
    };
    try {
      // Name artesanal con PII: no es identificador de clase, sale genérico.
      crafted = new Error('boom paciente@secreto.mx 9565091964 token-secreto');
      crafted.name = 'paciente@secreto.mx';
      const res = await w.req('/api/admin/settings/site', { user: 'user-admin-a' });
      expect(res.status).toBe(500);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = await jsonOf(res);
      expect(body).toEqual({ error: 'Error interno del servidor', code: 'internal_error' });
      expect(spy).toHaveBeenCalledWith('[admin] error no controlado:', 'error_desconocido');

      // Error real: se loguea solo la clase, nunca mensaje/stack.
      spy.mockClear();
      crafted = new TypeError('boom paciente@secreto.mx token-secreto');
      const res2 = await w.req('/api/admin/settings/site', { user: 'user-admin-a' });
      expect(res2.status).toBe(500);
      expect(spy).toHaveBeenCalledWith('[admin] error no controlado:', 'TypeError');

      const logs = spy.mock.calls.map((args) => args.map(String).join(' ')).join('\n');
      expect(logs).not.toContain('paciente@secreto.mx');
      expect(logs).not.toContain('token-secreto');
      expect(logs).not.toContain('9565091964');
      expect(logs).not.toContain('boom');
    } finally {
      crafted = null;
      w.db.prepare = originalPrepare;
      spy.mockRestore();
    }
  });
});

/* Cierre backend admin: integraciones honestas, settings no-objeto     */
/* sin pisar y pagos (alias/currency/idempotency/direction-category).   */
describe('cierre admin: integraciones, settings y pagos', () => {
  const integration = async (w: Awaited<ReturnType<typeof makeWorld>>, provider: string) => {
    const res = await w.req('/api/admin/integrations', { user: 'user-admin-a' });
    expect(res.status).toBe(200);
    const list = (await jsonOf(res)) as Row[];
    return list.find((i) => i.provider === provider)!;
  };

  it('sin claves: DeepSeek cuenta con saldo sin clave y Resend sin dominio, sin fingir conexión', async () => {
    const w = await makeWorld();
    const deepseek = await integration(w, 'deepseek');
    expect(deepseek).toMatchObject({ configured: false, status: 'not_configured' });
    expect(String(deepseek.detail)).toMatch(/cuenta.*saldo/i);
    expect(String(deepseek.detail)).toMatch(/sin DEEPSEEK_API_KEY|no está conectada/i);
    const resend = await integration(w, 'resend');
    expect(resend).toMatchObject({ configured: false, status: 'not_configured' });
    expect(String(resend.detail)).toMatch(/dominio propio verificado/i);
    expect(String(resend.detail)).toMatch(/reply_to no se usa/i);
  });

  it('Resend clave sola / remitente público / onboarding: no configurado; con dominio propio: sin verificar y sin secretos', async () => {
    for (const from of [undefined, 'ginecologiaintegralgto@gmail.com', 'onboarding@resend.dev', 'basura']) {
      const w = await makeWorld({ RESEND_API_KEY: 're_clave-secreta-de-prueba', RESEND_FROM_EMAIL: from });
      const resend = await integration(w, 'resend');
      expect(resend, String(from)).toMatchObject({ configured: false, status: 'not_configured' });
      expect(String(resend.detail)).toMatch(/remitente válido de dominio propio/i);
      expect(JSON.stringify(resend)).not.toContain('re_clave-secreta-de-prueba');
      const test = await w.req('/api/admin/integrations/resend/test', {
        user: 'user-admin-a', method: 'POST', body: {},
      });
      const testBody = await jsonOf(test);
      expect(testBody).toMatchObject({ ok: false, configured: false, status: 'not_configured' });
      expect(String(testBody.detail)).toMatch(/remitente válido de dominio propio/i);
      expect(JSON.stringify(testBody)).not.toContain('re_clave-secreta-de-prueba');
    }
    const okWorld = await makeWorld({
      RESEND_API_KEY: 're_clave-secreta-de-prueba',
      RESEND_FROM_EMAIL: 'Citas <citas@clinica-ejemplo.mx>',
    });
    const ready = await integration(okWorld, 'resend');
    expect(ready).toMatchObject({ configured: true, status: 'configured_not_verified' });
    expect(JSON.stringify(ready)).not.toContain('re_clave-secreta-de-prueba');
    expect(JSON.stringify(ready)).not.toContain('citas@clinica-ejemplo.mx');
  });

  it('DeepSeek clave de espacios no configura; clave real sin verificar; demo bloquea sin gastar', async () => {
    const blank = await makeWorld({ DEEPSEEK_API_KEY: '   ' });
    expect(await integration(blank, 'deepseek')).toMatchObject({ configured: false, status: 'not_configured' });

    const withKey = await makeWorld({ DEEPSEEK_API_KEY: 'sk-clave-secreta-de-prueba' });
    const deepseek = await integration(withKey, 'deepseek');
    expect(deepseek).toMatchObject({ configured: true, status: 'configured_not_verified' });
    expect(String(deepseek.detail)).toMatch(/sin verificar/i);
    expect(JSON.stringify(deepseek)).not.toContain('sk-clave-secreta-de-prueba');
    const ai = await jsonOf(await withKey.req('/api/admin/ai-settings', { user: 'user-admin-a' }));
    expect(ai.configured).toBe(true);
    expect(JSON.stringify(ai)).not.toContain('sk-clave-secreta-de-prueba');

    const demo = await makeWorld({
      DEEPSEEK_API_KEY: 'sk-clave-secreta-de-prueba', APP_ENV: 'demo', DEMO_MODE: 'true',
      RESEND_API_KEY: 're_clave-secreta-de-prueba', RESEND_FROM_EMAIL: 'citas@clinica-ejemplo.mx',
    });
    expect(await integration(demo, 'deepseek')).toMatchObject({ configured: false, status: 'not_configured' });
    expect(String((await integration(demo, 'deepseek')).detail)).toMatch(/demo/i);
    expect(await integration(demo, 'resend')).toMatchObject({ configured: false, status: 'not_configured' });
  });

  it('settings/ai-settings/horarios/automations/templates no-objeto: 400 sin pisar lo guardado', async () => {
    const w = await makeWorld();
    w.db.insert(
      `INSERT INTO settings (tenant_id, key, value, is_public) VALUES ('tenant-a', 'site', ?, 1)`,
      JSON.stringify({ name: 'Ginecología Integral Gto' }),
    );
    w.db.insert(
      `INSERT INTO settings (tenant_id, key, value, is_public) VALUES ('tenant-a', 'ai-settings', ?, 0)`,
      JSON.stringify({ enabled: true, tone: 'cálido', greeting: 'Hola guardado', rules: 'Reglas guardadas' }),
    );
    const stored = (key: string) => JSON.parse(String(
      w.db.one('SELECT value FROM settings WHERE tenant_id = ? AND key = ?', 'tenant-a', key)!.value,
    ));
    const hoursBefore = w.db.query(
      'SELECT id FROM business_hours WHERE tenant_id = ?', 'tenant-a',
    ).length;
    expect(hoursBefore).toBeGreaterThan(0);

    for (const body of ['texto', [1, 2], 42, null, { value: 'texto' }, { value: [1] }]) {
      const res = await w.req('/api/admin/settings/site', {
        user: 'user-admin-a', method: 'PUT', body,
      });
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(stored('site')).toEqual({ name: 'Ginecología Integral Gto' });
    }
    const faqBad = await w.req('/api/admin/settings/faq', {
      user: 'user-admin-a', method: 'PUT', body: { value: { question: '¿?' } },
    });
    expect(faqBad.status).toBe(400);

    for (const body of ['texto', [1], null, { settings: 'texto' }, { settings: [] }, { settings: null }]) {
      const res = await w.req('/api/admin/ai-settings', {
        user: 'user-admin-a', method: 'PUT', body,
      });
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(stored('ai-settings')).toMatchObject({ enabled: true, greeting: 'Hola guardado' });
    }

    for (const body of [{}, 'texto', { businessHours: 'texto' }, { businessHours: [null] }]) {
      const res = await w.req('/api/admin/business-hours', {
        user: 'user-admin-a', method: 'PUT', body,
      });
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(w.db.query('SELECT id FROM business_hours WHERE tenant_id = ?', 'tenant-a'))
        .toHaveLength(hoursBefore);
    }
    for (const [path, body] of [
      ['/api/admin/automations', { automations: [null] }],
      ['/api/admin/templates', { templates: ['texto'] }],
    ] as const) {
      const res = await w.req(path, { user: 'user-admin-a', method: 'PUT', body });
      expect(res.status, path).toBe(400);
    }
  });

  it('pagos: alias en conflicto/largos 400; idempotency replay y conflicto por notes/paidAt', async () => {
    const w = await makeWorld();
    const post = (body: Row) => w.req('/api/admin/payments', {
      user: 'user-admin-a', method: 'POST', body,
    });
    for (const body of [
      { amountCents: 120000, amount_cents: 60000 },
      { amountCents: 120000, paidAt: '2026-12-01T18:00:00.000Z', paid_at: '2026-12-02T18:00:00.000Z' },
      { amountCents: 120000, patientId: 'patient-a', patient_id: 'patient-b' },
      { amountCents: 120000, category: 'x'.repeat(121) },
      { amountCents: 120000, notes: 'x'.repeat(2001) },
    ]) {
      const res = await post(body);
      expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(400);
    }
    expect(w.db.query('SELECT id FROM payments')).toHaveLength(0);

    const payload = {
      amountCents: 120000, method: 'transfer', patientId: 'patient-a',
      category: 'chequeo', notes: 'Pago de prueba',
      paidAt: '2026-12-01T18:00:00.000Z', idempotencyKey: 'cierre-pago-0001',
    };
    const first = await post(payload);
    expect(first.status).toBe(201);
    const firstBody = await jsonOf(first);
    expect(firstBody.payment).toMatchObject({ direction: 'income', category: 'chequeo' });

    const replay = await post(payload);
    expect(replay.status).toBe(200);
    expect(await jsonOf(replay)).toMatchObject({
      idempotentReplay: true, payment: { id: firstBody.payment.id },
    });
    for (const changed of [
      { ...payload, notes: 'Otra nota' },
      { ...payload, paidAt: '2026-12-02T18:00:00.000Z' },
    ]) {
      const conflict = await post(changed);
      expect(conflict.status).toBe(409);
      expect((await jsonOf(conflict)).code).toBe('idempotency_conflict');
    }
    expect(w.db.query('SELECT id FROM payments')).toHaveLength(1);

    // direction/category siempre en lista y ficha (category null explícita).
    w.db.insert(
      `INSERT INTO payments (id, tenant_id, patient_id, amount_cents, currency, method, status, paid_at)
       VALUES ('pago-viejo', 'tenant-a', 'patient-a', 50000, 'MXN', 'cash', 'paid', '2026-12-01T18:00:00.000Z')`,
    );
    const list = await jsonOf(await w.req('/api/admin/payments', { user: 'user-admin-a' }));
    expect(list.payments).toHaveLength(2);
    for (const payment of list.payments) {
      expect(payment.direction).toBe('income');
      expect('category' in payment).toBe(true);
    }
    const detail = await jsonOf(await w.req('/api/admin/patients/patient-a', { user: 'user-admin-a' }));
    expect(detail.payments).toHaveLength(2);
    for (const payment of detail.payments) {
      expect(payment.direction).toBe('income');
      expect('category' in payment).toBe(true);
    }
  });
});

/* Cierre panel: modelo DeepSeek por defecto vigente e integraciones    */
/* honestas (espacios/demo/credenciales incompletas no configuran).     */
describe('cierre panel: modelo DeepSeek e integraciones honestas', () => {
  const integration = async (w: Awaited<ReturnType<typeof makeWorld>>, provider: string) => {
    const res = await w.req('/api/admin/integrations', { user: 'user-admin-a' });
    expect(res.status).toBe(200);
    const list = (await jsonOf(res)) as Row[];
    return list.find((i) => i.provider === provider)!;
  };

  it('ai-settings sin guardar: modelo deepseek-flash, IA apagada y sin afirmar conexión', async () => {
    const w = await makeWorld();
    const ai = await jsonOf(await w.req('/api/admin/ai-settings', { user: 'user-admin-a' }));
    expect(ai.settings.model).toBe('deepseek-flash');
    expect(ai.settings.enabled).toBe(false);
    // Default de modelo no es conexión: sin clave, configured false y
    // modo adaptador de prueba (cuenta con saldo, sin clave cargada).
    expect(ai.configured).toBe(false);
    expect(String(ai.mode)).toMatch(/adaptador de prueba/);
    expect(String(ai.mode)).toMatch(/sin clave cargada/);
  });

  it('modelo retirado guardado o enviado se normaliza a deepseek-flash; id vigente se respeta', async () => {
    const w = await makeWorld();
    w.db.insert(
      `INSERT INTO settings (tenant_id, key, value, is_public) VALUES ('tenant-a', 'ai-settings', ?, 0)`,
      JSON.stringify({ enabled: false, provider: 'deepseek', model: 'deepseek-chat', rules: 'Reglas guardadas' }),
    );
    const get = await jsonOf(await w.req('/api/admin/ai-settings', { user: 'user-admin-a' }));
    expect(get.settings.model).toBe('deepseek-flash');

    for (const model of ['deepseek-chat', 'deepseek-reasoner', '  ', 'modelo con espacios']) {
      const res = await w.req('/api/admin/ai-settings', {
        user: 'user-admin-a', method: 'PUT', body: { model },
      });
      expect(res.status, model).toBe(200);
      expect((await jsonOf(res)).settings.model, model).toBe('deepseek-flash');
    }
    const pro = await w.req('/api/admin/ai-settings', {
      user: 'user-admin-a', method: 'PUT', body: { model: 'deepseek-v4-pro' },
    });
    expect(pro.status).toBe(200);
    expect((await jsonOf(pro)).settings.model).toBe('deepseek-v4-pro');
    const saved = JSON.parse(String(w.db.one(
      `SELECT value FROM settings WHERE tenant_id = 'tenant-a' AND key = 'ai-settings'`,
    )!.value)) as Row;
    expect(saved.model).toBe('deepseek-v4-pro');
    expect(saved.rules).toBe('Reglas guardadas');
  });

  it('Messenger/Turnstile/Google: espacios o credenciales incompletas no configuran; completas sin verificar', async () => {
    const blank = await makeWorld({
      META_PAGE_ACCESS_TOKEN: '   ',
      TURNSTILE_SECRET_KEY: 'secreto-turnstile-prueba', TURNSTILE_SITE_KEY: '  ',
      GOOGLE_CLIENT_ID: 'id-google-prueba', GOOGLE_CLIENT_SECRET: 'secreto-google-prueba',
    });
    expect(await integration(blank, 'messenger'))
      .toMatchObject({ configured: false, status: 'disconnected' });
    expect(await integration(blank, 'turnstile'))
      .toMatchObject({ configured: false, status: 'not_configured' });
    // id+secret sin redirect/clave de cifrado: el motor no sincroniza.
    const google = await integration(blank, 'google_calendar');
    expect(google).toMatchObject({ configured: false, status: 'not_configured' });
    expect(String(google.detail)).toMatch(/credenciales completas/i);
    expect(JSON.stringify(google)).not.toContain('secreto-google-prueba');

    const ready = await makeWorld({
      META_PAGE_ACCESS_TOKEN: 'token-meta-de-prueba',
      TURNSTILE_SECRET_KEY: 'secreto-turnstile-prueba', TURNSTILE_SITE_KEY: 'site-turnstile-prueba',
      GOOGLE_CLIENT_ID: 'id-google-prueba', GOOGLE_CLIENT_SECRET: 'secreto-google-prueba',
      GOOGLE_REDIRECT_URI: 'https://clinica.example/api/admin/google/callback',
      TOKEN_ENCRYPTION_KEY: 'clave-cifrado-de-prueba-0123456789abcdef',
    });
    for (const provider of ['messenger', 'turnstile', 'google_calendar']) {
      const info = await integration(ready, provider);
      // Presencia de credenciales no es conexión verificada.
      expect(info, provider).toMatchObject({ configured: true, status: 'configured_not_verified' });
      expect(JSON.stringify(info), provider).not.toMatch(/token-meta-de-prueba|secreto-/);
    }
  });

  it('demo bloquea Messenger/Google aunque haya credenciales; test reporta el motivo real', async () => {
    const demo = await makeWorld({
      APP_ENV: 'demo', DEMO_MODE: 'true',
      META_PAGE_ACCESS_TOKEN: 'token-meta-de-prueba',
      GOOGLE_CLIENT_ID: 'id-google-prueba', GOOGLE_CLIENT_SECRET: 'secreto-google-prueba',
      GOOGLE_REDIRECT_URI: 'https://clinica.example/api/admin/google/callback',
      TOKEN_ENCRYPTION_KEY: 'clave-cifrado-de-prueba-0123456789abcdef',
    });
    const messenger = await integration(demo, 'messenger');
    expect(messenger).toMatchObject({ configured: false, status: 'not_configured' });
    expect(String(messenger.detail)).toMatch(/demo/i);
    expect(await integration(demo, 'google_calendar'))
      .toMatchObject({ configured: false, status: 'not_configured' });

    const test = await demo.req('/api/admin/integrations/messenger/test', {
      user: 'user-admin-a', method: 'POST', body: {},
    });
    const testBody = await jsonOf(test);
    expect(testBody).toMatchObject({ ok: false, configured: false, status: 'not_configured' });
    // El token existe: no se afirma que falta, el bloqueo es demo.
    expect(String(testBody.detail)).toMatch(/demo/i);
    expect(String(testBody.detail)).not.toMatch(/falta un token/i);
    expect(JSON.stringify(testBody)).not.toContain('token-meta-de-prueba');
  });

  it('pagos: truncated dice la verdad al pasar de 300 movimientos', async () => {
    const w = await makeWorld();
    const insert = (n: number) => w.db.insert(
      `INSERT INTO payments (id, tenant_id, patient_id, amount_cents, currency, method, status, paid_at)
       VALUES (?, 'tenant-a', 'patient-a', 100, 'MXN', 'cash', 'paid', ?)`,
      `pago-trunc-${n}`, new Date(Date.UTC(2026, 0, 1) + n * 60000).toISOString(),
    );
    for (let n = 0; n < 300; n++) insert(n);
    const exact = await jsonOf(await w.req('/api/admin/payments', { user: 'user-admin-a' }));
    expect(exact.payments).toHaveLength(300);
    expect(exact.truncated).toBe(false);
    insert(300);
    const over = await jsonOf(await w.req('/api/admin/payments', { user: 'user-admin-a' }));
    expect(over.payments).toHaveLength(300);
    expect(over.truncated).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Re-auditoría admin 2026-12-07: huecos reales corregidos en admin.ts */
/* ------------------------------------------------------------------ */

describe('re-auditoría admin: automations sin canal WhatsApp', () => {
  it('channel whatsapp guardado = ningún canal: GET apagada sin canales y crear cita no encola', async () => {
    const w = await makeWorld();
    w.db.insert(
      `INSERT INTO settings (tenant_id, key, value, is_public) VALUES ('tenant-a', 'automations', ?, 0)`,
      JSON.stringify({
        confirmation: { enabled: true, channel: 'whatsapp' },
        reminder24h: { enabled: true, channels: ['whatsapp'] },
        reminder2h: { enabled: true, channels: [] },
      }),
    );
    const get = await jsonOf(await w.req('/api/admin/automations', { user: 'user-admin-a' }));
    const byKey = Object.fromEntries(get.automations.map((a: Row) => [a.key, a])) as Record<string, Row>;
    for (const key of ['confirmation', 'reminder_24h', 'reminder_2h']) {
      expect(byKey[key].enabled, key).toBe(false);
      expect(byKey[key].channels, key).toEqual([]);
    }
    // Ni confirmación ni recordatorios: la regla sin canal no revive a correo.
    const created = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST', body: createBody(slot(MON, '16:40')),
    });
    expect(created.status).toBe(201);
    const { appointment, notificationsScheduled } = await jsonOf(created);
    expect(notificationsScheduled).toBe(0);
    expect(w.jobsOf(appointment.id)).toHaveLength(0);

    // PUT con canal no automatizado o enabled basura: 400 sin pisar.
    for (const body of [
      { automations: [{ key: 'confirmation', channel: 'whatsapp', enabled: true }] },
      { automations: [{ key: 'confirmation', channel: 'email', enabled: 'sí' }] },
      { automations: [{ channel: 'email', enabled: true }] },
    ]) {
      const put = await w.req('/api/admin/automations', {
        user: 'user-admin-a', method: 'PUT', body,
      });
      expect(put.status, JSON.stringify(body)).toBe(400);
    }
    const stored = JSON.parse(String(w.db.one(
      `SELECT value FROM settings WHERE tenant_id = 'tenant-a' AND key = 'automations'`,
    )!.value)) as Row;
    expect((stored.confirmation as Row).channel).toBe('whatsapp');
  });
});

describe('re-auditoría admin: ids cruzados nulificados', () => {
  it('meta/servicios/horarios/bloqueos/logs no exponen FK de otro tenant', async () => {
    const w = await makeWorld();
    // Filas contaminadas de A apuntando a clínica/doctora/cita de B.
    w.db.insert(
      `INSERT INTO doctors (id, tenant_id, clinic_id, full_name, specialty, slot_minutes, is_active)
       VALUES ('doctor-cruzada', 'tenant-a', 'clinic-b', 'Dra. Cruzada', 'Ginecología', 40, 1)`,
    );
    w.db.insert(
      `INSERT INTO services (id, tenant_id, clinic_id, doctor_id, name, slug, price_cents,
                             duration_minutes, buffer_before_minutes, buffer_after_minutes, is_active)
       VALUES ('service-cruzado', 'tenant-a', 'clinic-b', 'doctor-b', 'Servicio cruzado',
               'cruzado', 120000, 40, 0, 0, 1)`,
    );
    w.db.insert(
      `INSERT INTO business_hours (id, tenant_id, clinic_id, doctor_id, day_of_week, open_time, close_time)
       VALUES ('bh-cruzado', 'tenant-a', 'clinic-b', 'doctor-b', 1, '09:00', '10:00')`,
    );
    const startAt = slot(MON, '16:40');
    w.db.insert(
      `INSERT INTO blocked_slots (id, tenant_id, clinic_id, doctor_id, starts_at, ends_at, reason)
       VALUES ('blocked-cruzado', 'tenant-a', 'clinic-b', 'doctor-b', ?, ?, 'cruce')`,
      startAt, plusMin(startAt, 40),
    );
    w.db.insert(
      `INSERT INTO external_busy_slots (id, tenant_id, doctor_id, external_id, starts_at, ends_at, source)
       VALUES ('ext-cruzado', 'tenant-a', 'doctor-b', 'ext-cruzado-id', ?, ?, 'google_calendar')`,
      startAt, plusMin(startAt, 40),
    );
    const apptB = w.seedAppointment({ tenant: 'b' });
    w.db.insert(
      `INSERT INTO notification_jobs (id, tenant_id, appointment_id, patient_id, template_key,
                                      channel, recipient, payload_json, scheduled_at, status, idempotency_key)
       VALUES ('job-cruzado', 'tenant-a', ?, 'patient-a', 'appointment_confirmation',
               'email', 'paciente.a@ejemplo.mx', '{}', ?, 'pending', 'job-cruzado-key')`,
      apptB, startAt,
    );

    const meta = await jsonOf(await w.req('/api/admin/meta', { user: 'user-admin-a' }));
    const doc = meta.doctors.find((d: Row) => d.id === 'doctor-cruzada');
    expect(doc.clinic_id ?? doc.clinicId ?? null).toBeNull();
    const svcMeta = meta.services.find((s: Row) => s.id === 'service-cruzado');
    expect(svcMeta.clinic_id ?? svcMeta.clinicId ?? null).toBeNull();
    expect(svcMeta.doctor_id ?? svcMeta.doctorId ?? null).toBeNull();
    expect(JSON.stringify(meta)).not.toContain('clinic-b');
    expect(JSON.stringify(meta)).not.toContain('doctor-b');

    const services = await jsonOf(await w.req('/api/admin/services', { user: 'user-admin-a' }));
    const svc = services.services.find((s: Row) => s.id === 'service-cruzado');
    expect(svc.clinic_id ?? svc.clinicId ?? null).toBeNull();
    expect(svc.doctor_id ?? svc.doctorId ?? null).toBeNull();

    const hours = await jsonOf(await w.req('/api/admin/business-hours', { user: 'user-admin-a' }));
    const bh = hours.businessHours.find((h: Row) => h.id === 'bh-cruzado');
    expect(bh.clinic_id ?? bh.clinicId ?? null).toBeNull();
    expect(bh.doctor_id ?? bh.doctorId ?? null).toBeNull();

    const blocked = await jsonOf(await w.req('/api/admin/blocked-slots', { user: 'user-admin-a' }));
    const bs = blocked.blockedSlots.find((x: Row) => x.id === 'blocked-cruzado');
    expect(bs.clinic_id ?? bs.clinicId ?? null).toBeNull();
    expect(bs.doctor_id ?? bs.doctorId ?? null).toBeNull();

    const agenda = await jsonOf(await w.req(
      `/api/admin/appointments?from=${encodeURIComponent(plusMin(startAt, -60))}&to=${encodeURIComponent(plusMin(startAt, 120))}`,
      { user: 'user-admin-a' },
    ));
    const ext = agenda.externalBusySlots.find((x: Row) => x.id === 'ext-cruzado');
    expect(ext.doctor_id ?? ext.doctorId ?? null).toBeNull();
    expect(JSON.stringify(agenda.blockedSlots)).not.toContain('clinic-b');
    expect(JSON.stringify(agenda.externalBusySlots)).not.toContain('doctor-b');

    // El endpoint lee notification_logs (lo que escribe el procesador al
    // despachar); el job pending cruzado de arriba no es un log. Se siembra
    // también el log cruzado: debe aparecer con appointment_id nulificado,
    // nunca con el id de la cita de B.
    w.db.insert(
      `INSERT INTO notification_logs (id, tenant_id, job_id, appointment_id, template_key,
                                      channel, recipient, provider, status, error)
       VALUES ('log-cruzado', 'tenant-a', 'job-cruzado', ?, 'appointment_confirmation',
               'email', 'paciente.a@ejemplo.mx', 'demo', 'demo', 'test_logged')`,
      apptB,
    );
    const logs = await jsonOf(await w.req('/api/admin/notification-logs', { user: 'user-admin-a' }));
    const log = logs.logs.find((x: Row) => x.id === 'log-cruzado');
    expect(log, 'el log cruzado sí se lista').toBeDefined();
    expect(log!.appointment_id ?? log!.appointmentId ?? null).toBeNull();
    for (const row of logs.logs as Row[]) {
      expect(row.appointment_id ?? row.appointmentId ?? null).not.toBe(apptB);
    }
    expect(JSON.stringify(logs)).not.toContain(apptB);
  });
});

describe('re-auditoría admin: combo activo/compatible al agendar', () => {
  it('servicio inactivo, doctora de otra clínica y servicio de otra doctora: 409/422 sin cita', async () => {
    const w = await makeWorld();
    w.db.insert(
      `INSERT INTO services (id, tenant_id, clinic_id, doctor_id, name, slug, price_cents,
                             duration_minutes, buffer_before_minutes, buffer_after_minutes, is_active)
       VALUES ('service-inactivo', 'tenant-a', 'clinic-a', 'doctor-a', 'Ejemplo inactivo',
               'inactivo', 120000, 40, 0, 0, 0)`,
    );
    w.db.insert(
      `INSERT INTO clinics (id, tenant_id, name, slug, timezone)
       VALUES ('clinic-a2', 'tenant-a', 'Clínica A2', 'a2', ?)`, TZ,
    );
    w.db.insert(
      `INSERT INTO doctors (id, tenant_id, clinic_id, full_name, specialty, slot_minutes, is_active)
       VALUES ('doctor-a2', 'tenant-a', 'clinic-a2', 'Dra. A2', 'Ginecología', 40, 1)`,
    );
    const before = w.db.query(`SELECT id FROM appointments WHERE tenant_id = 'tenant-a'`).length;

    const inactive = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST',
      body: createBody(slot(MON, '16:40'), { serviceId: 'service-inactivo' }),
    });
    expect(inactive.status).toBe(409);
    expect((await jsonOf(inactive)).code).toBe('service_inactive');

    const wrongClinic = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST',
      body: createBody(slot(MON, '16:40'), { doctorId: 'doctor-a2' }),
    });
    expect(wrongClinic.status).toBe(422);
    expect((await jsonOf(wrongClinic)).code).toBe('doctor_clinic_mismatch');

    const wrongDoctor = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST',
      body: createBody(slot(MON, '16:40'), { clinicId: 'clinic-a2', doctorId: 'doctor-a2' }),
    });
    expect(wrongDoctor.status).toBe(422);
    expect(['service_clinic_mismatch', 'service_doctor_mismatch'])
      .toContain((await jsonOf(wrongDoctor)).code);

    expect(w.db.query(`SELECT id FROM appointments WHERE tenant_id = 'tenant-a'`)).toHaveLength(before);

    // Sin clinicId/doctorId: defaults del servicio (clinic-a/doctor-a).
    const ok = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST',
      body: {
        serviceId: 'service-a', patientId: 'patient-a',
        startAt: slot(MON, '16:40'), notifyChannel: 'email',
      },
    });
    expect(ok.status).toBe(201);
    const { appointment } = await jsonOf(ok);
    expect(w.appt(appointment.id)!.clinic_id).toBe('clinic-a');
    expect(w.appt(appointment.id)!.doctor_id).toBe('doctor-a');
  });
});

describe('re-auditoría admin: validación sin coerción silenciosa', () => {
  it('paciente/servicio/horarios/plantillas/settings rechazan basura sin pisar', async () => {
    const w = await makeWorld();

    const badPatient = await w.req('/api/admin/patients/patient-a', {
      user: 'user-admin-a', method: 'PATCH', body: { fullName: '  ', email: 'no-es-correo' },
    });
    expect(badPatient.status).toBe(400);
    const badEmail = await w.req('/api/admin/patients/patient-a', {
      user: 'user-admin-a', method: 'PATCH', body: { email: 'no-es-correo' },
    });
    expect(badEmail.status).toBe(400);
    expect(w.db.one(`SELECT email FROM patients WHERE id = 'patient-a'`)!.email)
      .toBe('paciente.a@ejemplo.mx');

    for (const body of [
      { name: '' }, { priceCents: -5 }, { priceCents: 120000.5 }, { active: 'quizás' },
    ]) {
      const res = await w.req('/api/admin/services/service-a', {
        user: 'user-admin-a', method: 'PATCH', body,
      });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const svc = w.db.one(`SELECT name, price_cents, is_active FROM services WHERE id = 'service-a'`)!;
    expect(svc).toMatchObject({ name: 'Chequeo ginecológico completo', price_cents: 120000, is_active: 1 });

    const hoursBefore = w.db.query(
      `SELECT id FROM business_hours WHERE tenant_id = 'tenant-a'`).length;
    for (const businessHours of [
      [{ clinicId: 'clinic-a', dayOfWeek: 1, openTime: '25:00', closeTime: '26:00' }],
      [{ clinicId: 'clinic-a', dayOfWeek: 1, openTime: '16:99', closeTime: '20:40' }],
      [
        { clinicId: 'clinic-a', dayOfWeek: 1, openTime: '16:40', closeTime: '20:40' },
        { clinicId: 'clinic-a', dayOfWeek: 1, openTime: '17:20', closeTime: '18:00' },
      ],
      [{ clinicId: 'clinic-b', dayOfWeek: 1, openTime: '16:40', closeTime: '20:40' }],
    ]) {
      const res = await w.req('/api/admin/business-hours', {
        user: 'user-admin-a', method: 'PUT', body: { clinicId: 'clinic-a', businessHours },
      });
      expect(res.status, JSON.stringify(businessHours)).toBe(400);
    }
    expect(w.db.query(`SELECT id FROM business_hours WHERE tenant_id = 'tenant-a'`))
      .toHaveLength(hoursBefore);

    const badTemplate = await w.req('/api/admin/templates', {
      user: 'user-admin-a', method: 'PUT',
      body: { templates: [{ key: 'appointment_confirmation', channel: 'whatsapp', body: 'Hola' }] },
    });
    expect(badTemplate.status).toBe(400);
    expect((await jsonOf(badTemplate)).code).toBe('invalid_template_channel');

    for (const [key, value, code] of [
      ['site', { email: 'no-es-correo' }, 'invalid_contact'],
      ['site', { phoneUrl: 'javascript:alert(1)' }, 'invalid_contact'],
      ['site', { apiKey: 'secreto-de-prueba' }, 'settings_secret_not_allowed'],
      ['faq', ['solo texto'], 'invalid_settings_value'],
    ] as const) {
      const res = await w.req(`/api/admin/settings/${key}`, {
        user: 'user-admin-a', method: 'PUT', body: { value },
      });
      expect(res.status, `${key} ${JSON.stringify(value)}`).toBe(400);
      expect((await jsonOf(res)).code).toBe(code);
    }
    // El contacto confirmado sí se guarda (solo contacto visible).
    const okSite = await w.req('/api/admin/settings/site', {
      user: 'user-admin-a', method: 'PUT',
      body: {
        value: {
          phone: '956 509 1964', phoneUrl: 'tel:+19565091964',
          email: 'ginecologiaintegralgto@gmail.com',
        },
      },
    });
    expect(okSite.status).toBe(200);
  });

  it('integrations Google: secreto con espacios internos no configura; clave de cifrado con espacios sí', async () => {
    const base = {
      APP_ENV: 'production', DEMO_MODE: 'false',
      GOOGLE_CLIENT_ID: 'id-google-prueba',
      GOOGLE_REDIRECT_URI: 'https://clinica.example/api/admin/google/callback',
      TOKEN_ENCRYPTION_KEY: 'clave de cifrado con espacios 0123456789',
    };
    const malformed = await makeWorld({ ...base, GOOGLE_CLIENT_SECRET: 'secreto con espacios' });
    const list1 = await jsonOf(await malformed.req('/api/admin/integrations', { user: 'user-admin-a' }));
    const google1 = list1.find((i: Row) => i.provider === 'google_calendar');
    expect(google1).toMatchObject({ configured: false, status: 'not_configured' });
    expect(String(google1.detail)).toMatch(/espacios internos/);
    expect(JSON.stringify(list1)).not.toContain('secreto con espacios');

    const malformedId = await makeWorld({
      ...base, GOOGLE_CLIENT_ID: 'id con espacios', GOOGLE_CLIENT_SECRET: 'secreto-google-prueba',
    });
    const list2 = await jsonOf(await malformedId.req('/api/admin/integrations', { user: 'user-admin-a' }));
    expect(list2.find((i: Row) => i.provider === 'google_calendar'))
      .toMatchObject({ configured: false, status: 'not_configured' });

    const ok = await makeWorld({ ...base, GOOGLE_CLIENT_SECRET: 'secreto-google-prueba' });
    const list3 = await jsonOf(await ok.req('/api/admin/integrations', { user: 'user-admin-a' }));
    expect(list3.find((i: Row) => i.provider === 'google_calendar'))
      .toMatchObject({ configured: true, status: 'configured_not_verified' });
  });
});

/* ------------------------------------------------------------------ */
/* Cierre finanzas/agenda: truncado por lista, tenant fantasma,        */
/* automations y canal messenger en crear/cancelar/reagendar           */
/* ------------------------------------------------------------------ */

describe('GET /api/admin/appointments banderas de truncado por lista', () => {
  it('appointments: 500 exactas no truncan; 501 recorta y solo su bandera sube', async () => {
    const w = await makeWorld();
    const dayStart = slot(MON, '00:00');
    const seedAppt = (i: number) => w.db.insert(
      `INSERT INTO appointments (id, tenant_id, clinic_id, doctor_id, service_id, patient_id,
                                 code, starts_at, ends_at, status, notify_channel, source, price_cents)
       VALUES (?, 'tenant-a', 'clinic-a', 'doctor-a', 'service-a', 'patient-a',
               ?, ?, ?, 'confirmed', 'email', 'web', 120000)`,
      `cita-trunc-${i}`, `PM-TRUNC${i}`, plusMin(dayStart, i), plusMin(dayStart, i + 40),
    );
    for (let i = 0; i < 500; i++) seedAppt(i);
    const range = `from=${encodeURIComponent(dayStart)}&to=${encodeURIComponent(plusMin(dayStart, 24 * 60))}`;
    const exact = await jsonOf(await w.req(`/api/admin/appointments?${range}`, { user: 'user-admin-a' }));
    expect(exact.appointments).toHaveLength(500);
    expect(exact.appointmentsTruncated).toBe(false);
    expect(exact.truncated).toBe(false);

    seedAppt(500);
    const over = await jsonOf(await w.req(`/api/admin/appointments?${range}`, { user: 'user-admin-a' }));
    expect(over.appointments).toHaveLength(500);
    expect(over.appointmentsTruncated).toBe(true);
    expect(over.blockedSlotsTruncated).toBe(false);
    expect(over.externalBusyTruncated).toBe(false);
    expect(over.externalBusySlotsTruncated).toBe(false);
    expect(over.truncated).toBe(true);
  });

  it('blockedSlots: 501 bloqueos recortan a 500 y solo su bandera sube', async () => {
    const w = await makeWorld();
    const dayStart = slot(MON, '00:00');
    for (let i = 0; i < 501; i++) {
      w.db.insert(
        `INSERT INTO blocked_slots (id, tenant_id, clinic_id, doctor_id, starts_at, ends_at, reason)
         VALUES (?, 'tenant-a', 'clinic-a', 'doctor-a', ?, ?, 'prueba')`,
        `bloqueo-trunc-${i}`, plusMin(dayStart, i), plusMin(dayStart, i + 1),
      );
    }
    const range = `from=${encodeURIComponent(dayStart)}&to=${encodeURIComponent(plusMin(dayStart, 24 * 60))}`;
    const data = await jsonOf(await w.req(`/api/admin/appointments?${range}`, { user: 'user-admin-a' }));
    expect(data.blockedSlots).toHaveLength(500);
    expect(data.blockedSlotsTruncated).toBe(true);
    expect(data.appointmentsTruncated).toBe(false);
    expect(data.externalBusyTruncated).toBe(false);
    expect(data.truncated).toBe(true);
  });
});

describe('superadmin con tenant fantasma en agenda', () => {
  it('GET y POST con ?tenantId= inexistente: 404 tenant_not_found, sin crear cita', async () => {
    const w = await makeWorld();
    const ghost = await w.req('/api/admin/appointments?tenantId=tenant-fantasma',
      { user: 'user-superadmin' });
    expect(ghost.status).toBe(404);
    expect((await jsonOf(ghost)).code).toBe('tenant_not_found');

    const before = w.db.query('SELECT id FROM appointments').length;
    const create = await w.req('/api/admin/appointments?tenantId=tenant-fantasma', {
      user: 'user-superadmin', method: 'POST', body: createBody(slot(MON, '16:40')),
    });
    expect(create.status).toBe(404);
    expect(w.db.query('SELECT id FROM appointments')).toHaveLength(before);

    // Sesión normal pidiendo el fantasma: 403, sin filtrar si existe o no.
    const normal = await w.req('/api/admin/appointments?tenantId=tenant-fantasma',
      { user: 'user-admin-a' });
    expect(normal.status).toBe(403);
    // Y el tenant real sí opera para superadmin.
    const real = await w.req('/api/admin/appointments?tenantId=tenant-a',
      { user: 'user-superadmin' });
    expect(real.status).toBe(200);
  });
});

describe('notificaciones con automations y canal messenger/both', () => {
  it('confirmation apagada y recordatorio solo messenger; cancelar/reagendar avisan y despachan ya', async () => {
    const w = await makeWorld();
    w.db.insert(
      `INSERT INTO settings (tenant_id, key, value, is_public) VALUES ('tenant-a', 'automations', ?, 0)`,
      JSON.stringify({
        confirmation: { enabled: false },
        reminder24h: { enabled: true, channels: ['messenger'] },
        reminder2h: { enabled: false },
      }),
    );

    // Crear canal both: sin confirmación (automation apagada), sin
    // recordatorio 2 h, y el de la mañana solo por Messenger (sin correo).
    const created = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST',
      body: createBody(slot(MON, '16:40'), { notifyChannel: 'both' }),
    });
    expect(created.status).toBe(201);
    const { appointment, notificationsScheduled } = await jsonOf(created);
    expect(notificationsScheduled).toBe(1);
    const createdJobs = w.jobsOf(appointment.id);
    expect(createdJobs).toHaveLength(1);
    expect(createdJobs[0]).toMatchObject({
      template_key: 'appointment_reminder', channel: 'messenger', status: 'pending',
      recipient: '1234567890123456',
      scheduled_at: zonedTimeToUtc(MON, '09:00', TZ).toISOString(),
    });

    // Cancelar: el aviso de cancelación no tiene clave de automation, sale
    // por ambos canales y se despacha de inmediato (test_logged, no sent);
    // el recordatorio pendiente queda cancelado.
    const cancelled = await w.req(`/api/admin/appointments/${appointment.id}/cancel`, {
      user: 'user-admin-a', method: 'POST', body: {},
    });
    expect(cancelled.status).toBe(200);
    expect((await jsonOf(cancelled)).notificationsScheduled).toBe(2);
    const afterCancel = w.jobsOf(appointment.id);
    expect(afterCancel.filter((j) => j.template_key === 'appointment_reminder')
      .every((j) => j.status === 'cancelled')).toBe(true);
    const cancelNotices = afterCancel
      .filter((j) => j.template_key === 'appointment_cancelled');
    expect(cancelNotices.map((j) => j.channel).sort()).toEqual(['email', 'messenger']);
    // Despacho inmediato honesto: correo test_logged; Messenger sin ventana
    // de 24 h probada queda failed sin enviar (nunca 'sent' falso).
    for (const job of cancelNotices) {
      if (job.channel === 'email') expectProcessedDemo(job);
      else {
        expect(job.status).toBe('failed');
        expect(String(job.last_error)).toMatch(/ventana de 24 h/);
        expect(job.sent_at ?? null).toBeNull();
      }
    }

    // Reagendar: aviso de reagendado por ambos canales con despacho
    // inmediato + recordatorio 24 h nuevo solo messenger; el viejo se
    // cancela y ningún job usa canal whatsapp.
    const second = await w.req('/api/admin/appointments', {
      user: 'user-admin-a', method: 'POST',
      body: createBody(slot(MON, '17:20'), { notifyChannel: 'both' }),
    });
    expect(second.status).toBe(201);
    const secondId = (await jsonOf(second)).appointment.id as string;
    const moved = await w.req(`/api/admin/appointments/${secondId}`, {
      user: 'user-admin-a', method: 'PATCH', body: { startAt: slot(MON, '18:00') },
    });
    expect(moved.status).toBe(200);
    const jobs = w.jobsOf(secondId);
    expect(jobs.some((j) => j.channel === 'whatsapp')).toBe(false);
    expect(jobs.some((j) => j.template_key === 'appointment_confirmation')).toBe(false);
    const rescheduled = jobs.filter((j) => j.template_key === 'appointment_rescheduled');
    expect(rescheduled.map((j) => j.channel).sort()).toEqual(['email', 'messenger']);
    for (const job of rescheduled) {
      if (job.channel === 'email') expectProcessedDemo(job);
      else {
        expect(job.status).toBe('failed');
        expect(String(job.last_error)).toMatch(/ventana de 24 h/);
        expect(job.sent_at ?? null).toBeNull();
      }
    }
    const reminders = jobs.filter((j) => j.template_key === 'appointment_reminder');
    expect(reminders.filter((j) => j.status === 'cancelled')).toHaveLength(1);
    const pending = reminders.filter((j) => j.status === 'pending');
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      channel: 'messenger',
      scheduled_at: zonedTimeToUtc(MON, '09:00', TZ).toISOString(),
    });
  });
});
