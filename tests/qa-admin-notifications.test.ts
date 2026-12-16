/**
 * QA notificaciones admin (REVIEW-NOTIFICATIONS N-01 + REVIEW-AGENDA A-01/A-02).
 * Funcional con D1 simulado en memoria (sin red): se monta adminRouter real
 * con auth y Google Calendar mockeados. Sin credenciales Resend/Messenger
 * aquí solo se verifica el encolado de notification_jobs; el envío queda en
 * el procesador (test_logged si no hay credenciales, nunca 'sent' falso).
 */
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const google = vi.hoisted(() => {
  const calls: { id: string; action: string; doctorAtCall: string | null }[] = [];
  const holder: { doctorOf: ((id: string) => string | null) | null } = { doctorOf: null };
  return {
    calls,
    holder,
    syncAppointment: vi.fn(async (_env: unknown, id: string, action: string) => {
      calls.push({ id, action, doctorAtCall: holder.doctorOf?.(id) ?? null });
      return { status: 'synced' };
    }),
    syncBusySlots: vi.fn(async () => ({ status: 'synced' })),
  };
});

vi.mock('../worker/integrations/google-calendar', () => ({
  syncAppointment: google.syncAppointment,
  syncBusySlots: google.syncBusySlots,
  getGoogleBusyFreshness: vi.fn(async () => ({
    applicable: false, fresh: false, blocksAvailability: false,
    busySyncedAt: null, ageMs: null, maxAgeMs: 1_800_000,
    connectionError: false, reason: 'not_connected',
  })),
}));

const cron = vi.hoisted(() => ({
  processDueNotificationJobs: vi.fn(async () => ({ processed: 0 })),
}));
vi.mock('../worker/integrations/cron', () => ({
  processDueNotificationJobs: cron.processDueNotificationJobs,
}));

vi.mock('../worker/auth/middleware', () => ({
  requireAuth: async (c: any, next: any) => {
    c.set('user', {
      id: 'user-1', email: 'admin@test.mx',
      role: c.req.header('x-role') || 'clinic_admin',
      tenantId: c.req.header('x-tenant') || 'tenant-1',
    });
    await next();
  },
  tenantScope: async (c: any, next: any) => {
    c.set('tenantId', c.req.header('x-tenant') || 'tenant-1');
    await next();
  },
  requireRole: (...roles: string[]) => async (c: any, next: any) => {
    const role = c.get('user')?.role;
    if (role === 'superadmin' || roles.includes(role)) return next();
    return c.json({ error: 'Sin permiso', code: 'forbidden' }, 403);
  },
}));

import { adminRouter } from '../worker/routes/admin';

/* ------------------------------------------------------------------ */
/* D1 simulado: solo las queries que tocan citas/paciente detalle      */
/* ------------------------------------------------------------------ */

type Row = Record<string, any>;
const SCHEMA: Record<string, string[]> = {
  appointments: ['id', 'tenant_id', 'clinic_id', 'doctor_id', 'service_id', 'patient_id', 'code', 'starts_at', 'ends_at', 'status', 'notify_channel', 'consent_given', 'consent_at', 'source', 'price_cents', 'currency', 'notes', 'created_by', 'created_at', 'updated_at', 'google_event_id', 'confirmed_at', 'cancelled_at', 'cancellation_reason', 'completed_at'],
  patients: ['id', 'tenant_id', 'full_name', 'phone', 'email', 'preferred_channel', 'messenger_psid', 'notes', 'is_active', 'created_at', 'updated_at'],
  appointment_slots: ['id', 'tenant_id', 'appointment_id', 'doctor_id', 'clinic_id', 'slot_start', 'slot_end', 'created_at'],
  notification_jobs: ['id', 'tenant_id', 'appointment_id', 'patient_id', 'template_key', 'channel', 'recipient', 'payload_json', 'scheduled_at', 'status', 'attempts', 'max_attempts', 'idempotency_key', 'created_at', 'updated_at'],
  consents: ['id', 'tenant_id', 'patient_id', 'appointment_id', 'type', 'granted', 'revoked_at', 'granted_at', 'created_at'],
  settings: ['id', 'tenant_id', 'key', 'value', 'is_public', 'updated_at'],
  appointment_status_history: ['id', 'tenant_id', 'appointment_id', 'from_status', 'to_status', 'changed_by', 'reason', 'created_at'],
  audit_logs: ['id', 'tenant_id', 'user_id', 'actor_id', 'action', 'entity', 'entity_type', 'entity_id', 'metadata_json', 'created_at'],
  blocked_slots: ['id', 'tenant_id', 'clinic_id', 'doctor_id', 'starts_at', 'ends_at', 'reason', 'created_at'],
  doctors: ['id', 'tenant_id', 'clinic_id', 'full_name', 'name', 'specialty', 'is_active'],
  services: ['id', 'tenant_id', 'clinic_id', 'doctor_id', 'slug', 'name', 'category', 'description', 'duration_minutes', 'buffer_before_minutes', 'buffer_after_minutes', 'price_cents', 'currency', 'show_price', 'is_active', 'sort_order', 'created_at', 'updated_at'],
  clinics: ['id', 'tenant_id', 'name', 'is_active'],
  payments: ['id', 'tenant_id', 'appointment_id', 'patient_id', 'amount_cents', 'currency', 'method', 'status', 'paid_at', 'notes', 'created_at'],
};

const SERVICE: Row = {
  id: 'svc-1', tenant_id: 'tenant-1', clinic_id: 'clinic-1', doctor_id: 'doctor-1',
  name: 'Chequeo ginecológico completo', category: null, description: null,
  price_cents: 120000, currency: 'MXN', duration_minutes: 40,
  buffer_before_minutes: 0, buffer_after_minutes: 0, is_active: 1, sort_order: 0,
};

class FakeDb {
  patients: Row[] = [];
  appointments: Row[] = [];
  jobs: Row[] = [];
  consents: Row[] = [];
  slots: Row[] = [];
  externalBusy: Row[] = [];
  externalBusyError = false;
  payments: Row[] = [];
  services: Row[] = [];
  settings = new Map<string, string>();
  executedSql: string[] = [];
  executed: { sql: string; binds: any[] }[] = [];

  prepare(sql: string) {
    this.executedSql.push(sql);
    const db = this;
    let binds: any[] = [];
    const stmt = {
      bind(...args: any[]) { binds = args; db.executed.push({ sql, binds: args }); return stmt; },
      async first() { return db.first(sql, binds); },
      async all() { return { results: db.all(sql, binds) }; },
      async run() { return { meta: { changes: db.run(sql, binds) } }; },
    };
    return stmt;
  }
  async batch(stmts: any[]) {
    const out = [];
    for (const s of stmts) out.push(await s.run());
    return out;
  }

  private joinedAppt(a: Row): Row {
    const p = this.patients.find((x) => x.id === a.patient_id);
    return {
      ...a, start_at: a.starts_at, end_at: a.ends_at,
      patient_name: p?.full_name ?? null, patient_phone: p?.phone ?? null, patient_email: p?.email ?? null,
      service_name: SERVICE.name, service_duration: 40, service_price_cents: 120000,
      clinic_name: 'Consultorio', doctor_name: 'Dra. Ejemplo',
    };
  }

  first(sql: string, b: any[]): Row | null {
    const s = sql.replace(/\s+/g, ' ');
    if (s.includes('FROM settings')) {
      const v = this.settings.get(`${b[0]}:${b[1]}`);
      return v === undefined ? null : { value: v };
    }
    if (s.includes('FROM consents')) {
      const rows = this.consents
        .filter((x) => x.tenant_id === b[0] && x.patient_id === b[1] && x.type === 'notifications')
        .sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)));
      return rows[0] ?? null;
    }
    if (s.includes('FROM services')) { const stored = this.services.find((x) => x.tenant_id === b[0] && x.id === b[1]); if (stored) return { ...stored }; return b[0] === 'tenant-1' && (b[1] === undefined || b[1] === 'svc-1') ? { ...SERVICE } : null; }
    if (s.includes('FROM clinics')) return b[0] === 'tenant-1' ? { id: 'clinic-1', tenant_id: 'tenant-1', name: 'Consultorio' } : null;
    if (s.includes('FROM doctors')) {
      if (b[0] !== 'tenant-1') return null;
      const id = ['doctor-1', 'doctor-2'].includes(b[1]) ? b[1] : 'doctor-1';
      return { id, tenant_id: 'tenant-1', clinic_id: 'clinic-1', full_name: 'Dra. Ejemplo' };
    }
    if (s.includes('FROM patients')) {
      const [tenant, key] = b;
      const found = this.patients.find((p) => p.tenant_id === tenant && (
        s.includes('lower(email)') ? String(p.email ?? '').toLowerCase() === String(key).toLowerCase()
          : s.includes('phone=?') || s.includes('phone = ?') ? p.phone === key
            : p.id === key));
      return found ? { ...found } : null;
    }
    if (s.includes('FROM notification_jobs')) {
      const j = this.jobs.find((x) => x.tenant_id === b[0] && x.appointment_id === b[1]
        && x.template_key === 'appointment_confirmation'
        && ['pending', 'processing', 'sent'].includes(x.status));
      return j ? { id: j.id } : null;
    }
    if (s.includes('FROM blocked_slots') || s.includes('FROM external_busy_slots')) return null;
    if (s.includes('FROM appointments a')) {
      const a = s.includes('a.patient_id = ?')
        ? this.appointments.find((x) => x.tenant_id === b[0] && x.patient_id === b[1])
        : this.appointments.find((x) => x.tenant_id === b[0] && x.id === b[1]);
      return a ? this.joinedAppt(a) : null;
    }
    if (s.includes('FROM appointments') && s.includes('status IN')) {
      // checkOverlap: tenant, doctor, ...activos, endIso, startIso, excludeId
      const [tenant, doctor] = b;
      const end = b[b.length - 3]; const start = b[b.length - 2]; const exclude = b[b.length - 1];
      const hit = this.appointments.find((a) => a.tenant_id === tenant && a.doctor_id === doctor
        && ['pending', 'reserved', 'confirmed', 'waiting', 'in_consultation'].includes(a.status)
        && a.starts_at < end && a.ends_at > start && a.id !== exclude);
      return hit ? { id: hit.id } : null;
    }
    if (s.includes('FROM appointments')) {
      const a = this.appointments.find((x) => x.tenant_id === b[0] && x.id === b[1]);
      return a ? { ...a } : null;
    }
    return null;
  }

  all(sql: string, b: any[]): Row[] {
    const pragma = sql.match(/PRAGMA table_info\((\w+)\)/);
    if (pragma) return (SCHEMA[pragma[1]] ?? []).map((name) => ({ name }));
    if (sql.includes('FROM external_busy_slots')) {
      if (this.externalBusyError) throw new Error('external_busy_slots no disponible (prueba)');
      // checkBlocked: tenant, doctor, endIso, startIso.
      // GET agenda: tenant, toIso, fromIso (+ LIMIT 501 en el SQL).
      const rows = sql.includes('doctor_id=?')
        ? this.externalBusy.filter((x) => x.tenant_id === b[0] && x.doctor_id === b[1]
          && x.starts_at < b[2] && x.ends_at > b[3])
        : this.externalBusy.filter((x) => x.tenant_id === b[0]
          && x.starts_at < b[1] && x.ends_at > b[2]);
      return rows
        .sort((x, y) => String(x.starts_at).localeCompare(String(y.starts_at))
          || String(x.id).localeCompare(String(y.id)))
        .slice(0, sql.includes('LIMIT 501') ? 501 : rows.length)
        // Proyección del SELECT real: nunca external_id/source/tenant_id.
        .map((x) => ({
          id: x.id, doctor_id: x.doctor_id, starts_at: x.starts_at, ends_at: x.ends_at,
          start_at: x.starts_at, end_at: x.ends_at,
        }));
    }
    if (sql.includes('FROM payments')) {
      return this.payments.filter((p) => p.tenant_id === b[0] && p.patient_id === b[1]);
    }
    if (sql.includes('FROM appointments a')) return [];
    return [];
  }

  /** Guarda CAS de batch: EXISTS (SELECT 1 FROM appointments WHERE …)
   *  con binds al final; se evalúa contra la fila actual (IS = igualdad
   *  null-safe), igual que SQLite. Sin guarda en el SQL => true. */
  private guardSatisfied(s: string, b: any[]): boolean {
    const m = s.match(/EXISTS \(SELECT 1 FROM appointments WHERE (.+)\)$/);
    if (!m) return true;
    const conds = m[1].split(' AND ').map((x) => x.trim());
    const guardBinds = b.slice(b.length - conds.filter((x) => x.includes('?')).length);
    let bi = 0;
    const checks = conds.map((cond) => {
      const [col, raw] = cond.split(/ IS |=/).map((x) => x.trim());
      const expected = raw === '?' ? guardBinds[bi++] : raw.replace(/^'|'$/g, '');
      return { col, expected: expected ?? null };
    });
    return this.appointments.some((a) =>
      checks.every(({ col, expected }) => (a[col] ?? null) === expected));
  }

  run(sql: string, b: any[]): number {
    const s = sql.replace(/\s+/g, ' ').trim();
    const insert = s.match(/^INSERT (OR IGNORE )?INTO (\w+) \(([^)]+)\) (VALUES|SELECT)/);
    if (insert) {
      const [, orIgnore, table, colsRaw, form] = insert;
      if (!this.guardSatisfied(s, b)) return 0; // perdió la carrera CAS
      const cols = colsRaw.split(',').map((x) => x.trim());
      const row: Row = {};
      // Literales (p. ej. 'pending') no consumen bind; la forma SELECT
      // guardada trae los binds de la guarda después de los valores.
      const valuesRaw = form === 'VALUES'
        ? s.slice(s.indexOf('VALUES')).match(/\(([^)]+)\)/)?.[1] ?? ''
        : s.slice(s.indexOf(' SELECT ') + 8, s.indexOf(' WHERE EXISTS'));
      const values = valuesRaw.split(',').map((x) => x.trim());
      let bi = 0;
      cols.forEach((col, i) => {
        const v = values[i] ?? '?';
        row[col] = v === '?' ? (b[bi++] ?? null) : v.replace(/^'|'$/g, '');
      });
      const target: Record<string, Row[]> = {
        patients: this.patients, appointments: this.appointments,
        notification_jobs: this.jobs, consents: this.consents, appointment_slots: this.slots, services: this.services,
      };
      const arr = target[table];
      if (!arr) return 1;
      if (orIgnore && table === 'notification_jobs'
        && arr.some((j) => j.idempotency_key && j.idempotency_key === row.idempotency_key)) return 0;
      arr.push(row);
      return 1;
    }
    if (s.startsWith('UPDATE notification_jobs')) {
      if (!this.guardSatisfied(s, b)) return 0;
      const [, tenant, appointmentId] = b;
      let changes = 0;
      for (const j of this.jobs) {
        if (j.tenant_id === tenant && j.appointment_id === appointmentId && j.status === 'pending') {
          j.status = 'cancelled'; changes++;
        }
      }
      return changes;
    }
    if (s.startsWith('UPDATE appointments')) {
      const setPart = s.slice(s.indexOf('SET') + 3, s.indexOf('WHERE')).trim();
      const tenant = b[b.length - 2]; const id = b[b.length - 1];
      const a = this.appointments.find((x) => x.tenant_id === tenant && x.id === id);
      if (!a) return 0;
      // CAS: WHERE status IS ? AND starts_at IS ? AND updated_at IS ?
      // (binds tras los del SET, antes de tenant/id). Si la fila ya
      // cambió, 0 cambios como en SQLite.
      if (s.includes('status IS ?')) {
        const setBinds = (setPart.match(/\?/g) ?? []).length;
        const [expStatus, expStarts, expUpdated] = b.slice(setBinds, setBinds + 3);
        if ((a.status ?? null) !== (expStatus ?? null)
          || (a.starts_at ?? null) !== (expStarts ?? null)
          || (a.updated_at ?? null) !== (expUpdated ?? null)) return 0;
      }
      let bi = 0;
      for (const assign of setPart.split(',').map((x) => x.trim())) {
        const [col, raw] = assign.split('=').map((x) => x.trim());
        a[col] = raw === '?' ? b[bi++] : raw.replace(/^'|'$/g, '');
      }
      return 1;
    }
    if (s.startsWith('UPDATE services')) {
      const setPart = s.slice(s.indexOf('SET') + 3, s.indexOf('WHERE')).trim();
      const id = b[b.length - 2]; const tenant = b[b.length - 1];
      const svc = this.services.find((x) => x.tenant_id === tenant && x.id === id);
      if (!svc) return 0;
      let bi = 0;
      for (const assign of setPart.split(',').map((x) => x.trim())) {
        const [col, raw] = assign.split('=').map((x) => x.trim());
        svc[col] = raw === '?' ? b[bi++] : raw.replace(/^'|'$/g, '');
      }
      return 1;
    }
    if (s.startsWith('DELETE FROM appointment_slots')) {
      if (!this.guardSatisfied(s, b)) return 0;
      const before = this.slots.length;
      this.slots = this.slots.filter((x) => !(x.tenant_id === b[0] && x.appointment_id === b[1]));
      return before - this.slots.length;
    }
    return 0;
  }
}

/* ------------------------------------------------------------------ */
/* Semillas y helper HTTP                                              */
/* ------------------------------------------------------------------ */

const DAY = 86400000;
const startIn = (days: number) => {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(22, 40, 0, 0); // 4:40 p. m. America/Mexico_City
  return d;
};
const morningOf = (start: Date) => {
  const d = new Date(start);
  d.setUTCHours(15, 0, 0, 0); // 9:00 a. m. local del mismo día
  return d.toISOString();
};

function seedPatient(db: FakeDb, over: Row = {}): Row {
  const p = {
    id: 'pat-1', tenant_id: 'tenant-1', full_name: 'Ana Ejemplo',
    phone: '4621234567', email: 'ana@example.com', preferred_channel: 'email',
    messenger_psid: null, notes: null, is_active: 1,
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...over,
  };
  db.patients.push(p);
  return p;
}
function seedAppointment(db: FakeDb, over: Row = {}): Row {
  const start = startIn(3);
  const a = {
    id: 'appt-1', tenant_id: 'tenant-1', clinic_id: 'clinic-1', doctor_id: 'doctor-1',
    service_id: 'svc-1', patient_id: 'pat-1', code: 'PM-TEST1',
    starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 40 * 60000).toISOString(),
    status: 'confirmed', notify_channel: 'email', consent_given: 0, consent_at: null,
    source: 'admin', price_cents: 120000, currency: 'MXN', notes: null,
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...over,
  };
  db.appointments.push(a);
  return a;
}
function seedJob(db: FakeDb, over: Row = {}): Row {
  const j = {
    id: `job-${db.jobs.length + 1}`, tenant_id: 'tenant-1', appointment_id: 'appt-1',
    patient_id: 'pat-1', template_key: 'appointment_reminder', channel: 'email',
    recipient: 'ana@example.com', payload_json: '{"kind":"reminder_24h"}',
    scheduled_at: startIn(2).toISOString(), status: 'pending',
    idempotency_key: `seed-${db.jobs.length + 1}`,
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...over,
  };
  db.jobs.push(j);
  return j;
}

function seedExternalBusy(db: FakeDb, over: Row = {}): Row {
  const start = startIn(3);
  const x = {
    id: `busy-${db.externalBusy.length + 1}`, tenant_id: 'tenant-1', doctor_id: 'doctor-1',
    starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 40 * 60000).toISOString(),
    source: 'google_calendar', external_id: `freebusy-${db.externalBusy.length + 1}`, ...over,
  };
  db.externalBusy.push(x);
  return x;
}

async function req(db: FakeDb, method: string, path: string, body?: Row, headers: Row = {}) {
  const app = new Hono();
  app.route('/api/admin', adminRouter);
  const waits: Promise<unknown>[] = [];
  const res = await app.request(`http://test${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Origin: 'http://test', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, { DB: db, TIMEZONE: 'America/Mexico_City', DEMO_MODE: 'true' } as any, {
    waitUntil: (p: Promise<unknown>) => { waits.push(p); },
    passThroughOnException: () => undefined,
  } as any);
  await Promise.allSettled(waits);
  await new Promise((r) => setTimeout(r, 0));
  await Promise.allSettled(waits);
  const json = await res.clone().json().catch(() => null) as Row | null;
  return { res, json };
}

const kinds = (db: FakeDb) => db.jobs
  .filter((j) => j.status === 'pending')
  .map((j) => `${JSON.parse(j.payload_json).kind}:${j.channel}`)
  .sort();

beforeEach(() => {
  google.calls.length = 0;
  google.holder.doctorOf = null;
  google.syncAppointment.mockClear();
  google.syncBusySlots.mockClear();
  cron.processDueNotificationJobs.mockClear();
});

/* ------------------------------------------------------------------ */
/* Crear                                                               */
/* ------------------------------------------------------------------ */

describe('crear cita desde admin programa jobs', () => {
  it('email: confirmación + mañana mismo día + 2 h en el batch, sin token manage, Google create', async () => {
    const db = new FakeDb();
    seedPatient(db);
    const start = startIn(3);
    const { res, json } = await req(db, 'POST', '/api/admin/appointments', {
      serviceId: 'svc-1', clinicId: 'clinic-1', doctorId: 'doctor-1',
      startAt: start.toISOString(), patientId: 'pat-1', notifyChannel: 'email',
    });
    expect(res.status).toBe(201);
    expect(json?.notificationsScheduled).toBe(3);
    expect(kinds(db)).toEqual(['confirmation:email', 'reminder_24h:email', 'reminder_2h:email']);
    const byKind = Object.fromEntries(db.jobs.map((j) => [JSON.parse(j.payload_json).kind, j]));
    expect(byKind.reminder_24h.scheduled_at).toBe(morningOf(start));
    expect(byKind.reminder_2h.scheduled_at).toBe(new Date(start.getTime() - 2 * 3600000).toISOString());
    expect(byKind.confirmation.template_key).toBe('appointment_confirmation');
    for (const j of db.jobs) {
      expect(j.tenant_id).toBe('tenant-1');
      expect(j.recipient).toBe('ana@example.com');
      expect(j.payload_json).not.toMatch(/manage/i);
      expect(j.idempotency_key).toContain(j.appointment_id);
    }
    expect(new Set(db.jobs.map((j) => j.idempotency_key)).size).toBe(3);
    expect(google.calls).toEqual([{ id: db.appointments[0].id, action: 'create', doctorAtCall: null }]);
    // Despacho inmediato tras commit (sin esperar cron), acotado a la cita.
    expect(cron.processDueNotificationJobs).toHaveBeenCalledWith(
      expect.anything(), { appointmentId: db.appointments[0].id });
    expect(db.appointments[0].confirmed_at).toBeTruthy();
  });

  it('both + automations: respeta enabled/channels por aviso', async () => {
    const db = new FakeDb();
    seedPatient(db, { messenger_psid: '1234567890123456', preferred_channel: 'both' });
    db.settings.set('tenant-1:automations', JSON.stringify({
      confirmation: { enabled: true, channels: ['email', 'messenger'] },
      reminder24h: { enabled: true, channels: ['email'] },
      reminder2h: { enabled: false, channels: ['email', 'messenger'] },
    }));
    const { res } = await req(db, 'POST', '/api/admin/appointments', {
      serviceId: 'svc-1', startAt: startIn(3).toISOString(), patientId: 'pat-1', notifyChannel: 'both',
    });
    expect(res.status).toBe(201);
    expect(kinds(db)).toEqual(['confirmation:email', 'confirmation:messenger', 'reminder_24h:email']);
    const msg = db.jobs.find((j) => j.channel === 'messenger');
    expect(msg?.recipient).toBe('1234567890123456');
  });

  it('solo-teléfono con canal messenger explícito: sin PSID no hay job Messenger (ni al teléfono)', async () => {
    const db = new FakeDb();
    seedPatient(db, { email: null });
    const { res, json } = await req(db, 'POST', '/api/admin/appointments', {
      serviceId: 'svc-1', startAt: startIn(3).toISOString(),
      patient: { fullName: 'Ana Ejemplo', phone: '4621234567', email: '' },
      notifyChannel: 'messenger', // lo que manda la UI si no hay correo
    });
    expect(res.status).toBe(201);
    expect(json?.notificationsScheduled).toBe(0);
    expect(db.jobs).toEqual([]);
    expect(cron.processDueNotificationJobs).not.toHaveBeenCalled();
  });

  it('consent=false explícito y consentimiento revocado: no se programa nada', async () => {
    const db = new FakeDb();
    seedPatient(db);
    const r1 = await req(db, 'POST', '/api/admin/appointments', {
      serviceId: 'svc-1', startAt: startIn(3).toISOString(), patientId: 'pat-1',
      notifyChannel: 'email', consent: false,
    });
    expect(r1.json?.notificationsScheduled).toBe(0);
    expect(db.jobs).toEqual([]);

    const db2 = new FakeDb();
    seedPatient(db2);
    db2.consents.push({
      id: 'c1', tenant_id: 'tenant-1', patient_id: 'pat-1', appointment_id: null,
      type: 'notifications', granted: 0, revoked_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    });
    const r2 = await req(db2, 'POST', '/api/admin/appointments', {
      serviceId: 'svc-1', startAt: startIn(3).toISOString(), patientId: 'pat-1', notifyChannel: 'email',
    });
    expect(r2.json?.notificationsScheduled).toBe(0);
    expect(db2.jobs).toEqual([]);
  });

  it('A-04: crear status inventado/terminal futuro 400; completed pasado sí (walk-in, sin jobs)', async () => {
    const db = new FakeDb();
    seedPatient(db);
    for (const status of ['inventado', 'cancelled', 'no_show', 'completed', 'waiting', 'in_consultation']) {
      const { res } = await req(db, 'POST', '/api/admin/appointments', {
        serviceId: 'svc-1', startAt: startIn(3).toISOString(), patientId: 'pat-1',
        notifyChannel: 'email', status,
      });
      expect(res.status, status).toBe(400);
    }
    expect(db.appointments).toEqual([]);
    const past = await req(db, 'POST', '/api/admin/appointments', {
      serviceId: 'svc-1', startAt: startIn(-1).toISOString(), patientId: 'pat-1',
      notifyChannel: 'email', status: 'completed',
    });
    expect(past.res.status).toBe(201);
    expect(past.json?.notificationsScheduled).toBe(0);
    expect(db.jobs).toEqual([]);
    expect(db.appointments[0].completed_at).toBeTruthy();
    expect(google.calls).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Cancelar / reagendar / cerrar                                       */
/* ------------------------------------------------------------------ */

describe('cancelar, reagendar y cerrar desde admin', () => {
  it('cancel: cancela pending, crea appointment_cancelled, Google delete + refresh busy; repetir es idempotente', async () => {
    const db = new FakeDb();
    seedPatient(db);
    seedAppointment(db);
    seedJob(db); // reminder pending
    seedJob(db, { template_key: 'appointment_confirmation', payload_json: '{"kind":"confirmation"}' });
    seedJob(db, { status: 'sent', payload_json: '{"kind":"confirmation"}' });

    const { res, json } = await req(db, 'POST', '/api/admin/appointments/appt-1/cancel');
    expect(res.status).toBe(200);
    expect(json?.notificationsScheduled).toBe(1);
    expect(db.appointments[0].status).toBe('cancelled');
    const cancelledJobs = db.jobs.filter((j) => j.template_key === 'appointment_cancelled');
    expect(cancelledJobs).toHaveLength(1);
    expect(cancelledJobs[0].status).toBe('pending');
    expect(cancelledJobs[0].recipient).toBe('ana@example.com');
    expect(cancelledJobs[0].payload_json).not.toMatch(/manage/i);
    // Los pending viejos quedaron cancelados; el sent no se toca.
    expect(db.jobs.filter((j) => j.status === 'pending')).toHaveLength(1);
    expect(db.jobs.find((j) => j.id === 'job-3')?.status).toBe('sent');
    expect(google.calls).toEqual([{ id: 'appt-1', action: 'delete', doctorAtCall: null }]);
    expect(google.syncBusySlots).toHaveBeenCalledWith(expect.anything(), 'tenant-1', 'doctor-1');

    expect(db.appointments[0].cancelled_at).toBeTruthy();
    expect(cron.processDueNotificationJobs).toHaveBeenCalledWith(
      expect.anything(), { appointmentId: 'appt-1' });
    const again = await req(db, 'POST', '/api/admin/appointments/appt-1/cancel');
    expect(again.res.status).toBe(409); // A-04 already_cancelled
    expect(db.jobs.filter((j) => j.template_key === 'appointment_cancelled')).toHaveLength(1);
  });

  it('PATCH status=cancelled: mismo aviso que el endpoint cancel', async () => {
    const db = new FakeDb();
    seedPatient(db);
    const appt = seedAppointment(db);
    seedJob(db);
    const { res, json } = await req(db, 'PATCH', '/api/admin/appointments/appt-1', {
      status: 'cancelled', startAt: appt.starts_at, notes: '',
    });
    expect(res.status).toBe(200);
    expect(json?.notificationsScheduled).toBe(1);
    expect(db.jobs.find((j) => j.id === 'job-1')?.status).toBe('cancelled');
    expect(kinds(db)).toEqual(['cancelled:email']);
    expect(google.calls.map((x) => x.action)).toEqual(['delete']);
  });

  it('reagendar: cancela recordatorios viejos y programa aviso + mañana/2 h nuevos, Google update', async () => {
    const db = new FakeDb();
    seedPatient(db);
    seedAppointment(db);
    seedJob(db);
    seedJob(db, { payload_json: '{"kind":"reminder_2h"}' });
    const newStart = startIn(5);
    const { res, json } = await req(db, 'PATCH', '/api/admin/appointments/appt-1', {
      status: 'confirmed', startAt: newStart.toISOString(), notes: '',
    });
    expect(res.status).toBe(200);
    expect(json?.notificationsScheduled).toBe(3);
    expect(db.jobs.filter((j) => ['job-1', 'job-2'].includes(j.id)).every((j) => j.status === 'cancelled')).toBe(true);
    expect(kinds(db)).toEqual(['reminder_24h:email', 'reminder_2h:email', 'rescheduled:email']);
    const reminder = db.jobs.find((j) => j.status === 'pending' && JSON.parse(j.payload_json).kind === 'reminder_24h');
    expect(reminder?.scheduled_at).toBe(morningOf(newStart));
    expect(JSON.parse(reminder!.payload_json).startsAt).toBe(newStart.toISOString());
    expect(reminder!.payload_json).not.toMatch(/manage/i);
    expect(google.calls.map((x) => x.action)).toEqual(['update']);
  });

  it('completed/no_show futuro: cancela recordatorios pending, sin aviso nuevo, Google delete', async () => {
    for (const status of ['completed', 'no_show']) {
      google.calls.length = 0;
      const db = new FakeDb();
      seedPatient(db);
      const appt = seedAppointment(db);
      seedJob(db);
      seedJob(db, { payload_json: '{"kind":"reminder_2h"}' });
      const { res, json } = await req(db, 'PATCH', '/api/admin/appointments/appt-1', {
        status, startAt: appt.starts_at, notes: '',
      });
      expect(res.status).toBe(200);
      expect(json?.notificationsScheduled).toBe(0);
      expect(db.jobs.every((j) => j.status === 'cancelled')).toBe(true);
      expect(google.calls.map((x) => x.action)).toEqual(['delete']);
    }
  });

  it('cambio de doctora: delete con la doctora anterior ANTES del UPDATE y upsert después', async () => {
    const db = new FakeDb();
    seedPatient(db);
    seedAppointment(db);
    // Servicio sin doctora fija: con doctor_id fijo el combo rechaza el
    // cambio (422 service_doctor_mismatch) antes del espejo Google.
    db.services.push({ ...SERVICE, doctor_id: null });
    google.holder.doctorOf = (id) => db.appointments.find((a) => a.id === id)?.doctor_id ?? null;
    const { res } = await req(db, 'PATCH', '/api/admin/appointments/appt-1', { doctorId: 'doctor-2' });
    expect(res.status).toBe(200);
    expect(db.appointments[0].doctor_id).toBe('doctor-2');
    expect(google.calls).toEqual([
      { id: 'appt-1', action: 'delete', doctorAtCall: 'doctor-1' },
      { id: 'appt-1', action: 'upsert', doctorAtCall: 'doctor-2' },
    ]);
  });

  it('reagendar traslapando el espejo propio (google_event_id): resta el intervalo y reprograma jobs', async () => {
    const db = new FakeDb();
    seedPatient(db);
    const appt = seedAppointment(db, { google_event_id: 'evt-propio' });
    seedJob(db);
    seedExternalBusy(db, { starts_at: appt.starts_at, ends_at: appt.ends_at });
    const newStart = new Date(Date.parse(appt.starts_at) + 20 * 60000);
    const { res, json } = await req(db, 'PATCH', '/api/admin/appointments/appt-1', {
      status: 'confirmed', startAt: newStart.toISOString(), notes: '',
    });
    expect(res.status).toBe(200);
    expect(json?.notificationsScheduled).toBe(3);
    expect(db.appointments[0].starts_at).toBe(newStart.toISOString());
    expect(kinds(db)).toEqual(['reminder_24h:email', 'reminder_2h:email', 'rescheduled:email']);
    expect(google.calls.map((x) => x.action)).toEqual(['update']);
  });

  it('sin google_event_id el ocupado externo bloquea el reagendado y los jobs quedan intactos', async () => {
    const db = new FakeDb();
    seedPatient(db);
    const appt = seedAppointment(db); // google_event_id ausente
    seedJob(db);
    seedExternalBusy(db, { starts_at: appt.starts_at, ends_at: appt.ends_at });
    const newStart = new Date(Date.parse(appt.starts_at) + 20 * 60000);
    const { res, json } = await req(db, 'PATCH', '/api/admin/appointments/appt-1', {
      status: 'confirmed', startAt: newStart.toISOString(), notes: '',
    });
    expect(res.status).toBe(409);
    expect(json?.code).toBe('blocked');
    expect(db.appointments[0].starts_at).toBe(appt.starts_at);
    expect(db.jobs[0].status).toBe('pending');
    expect(google.calls).toEqual([]);
  });

  it('error en external_busy_slots: crear/reagendar/GET fail-closed 500, sin mutación ni vacío falso', async () => {
    const db = new FakeDb();
    seedPatient(db);
    const appt = seedAppointment(db, { google_event_id: 'evt-propio' });
    seedJob(db);
    db.externalBusyError = true;

    const create = await req(db, 'POST', '/api/admin/appointments', {
      serviceId: 'svc-1', clinicId: 'clinic-1', doctorId: 'doctor-1',
      startAt: startIn(5).toISOString(), patientId: 'pat-1', notifyChannel: 'email',
    });
    expect(create.res.status).toBe(500);
    expect(create.json?.code).toBe('internal_error');
    expect(db.appointments).toHaveLength(1);

    const move = await req(db, 'PATCH', '/api/admin/appointments/appt-1', {
      status: 'confirmed', startAt: startIn(5).toISOString(), notes: '',
    });
    expect(move.res.status).toBe(500);
    expect(db.appointments[0].starts_at).toBe(appt.starts_at);
    expect(db.jobs[0].status).toBe('pending');
    expect(google.calls).toEqual([]);

    const from = encodeURIComponent(startIn(2).toISOString());
    const to = encodeURIComponent(startIn(4).toISOString());
    const list = await req(db, 'GET', `/api/admin/appointments?from=${from}&to=${to}`);
    expect(list.res.status).toBe(500);
    expect(list.json?.externalBusySlots).toBeUndefined();
  });

  it('GET agenda: externalBusy tenant-scoped, sin external_id y bandera si pasa el LIMIT', async () => {
    const db = new FakeDb();
    const base = startIn(3);
    for (let i = 0; i < 501; i++) {
      seedExternalBusy(db, {
        id: `busy-${i}`,
        starts_at: new Date(base.getTime() + i * 60000).toISOString(),
        ends_at: new Date(base.getTime() + (i + 1) * 60000).toISOString(),
        external_id: `secreto-${i}`,
      });
    }
    seedExternalBusy(db, { id: 'busy-otro', tenant_id: 'tenant-2', external_id: 'secreto-otro' });
    const from = encodeURIComponent(new Date(base.getTime() - 60000).toISOString());
    const to = encodeURIComponent(new Date(base.getTime() + 24 * 3600000).toISOString());
    const { res, json } = await req(db, 'GET', `/api/admin/appointments?from=${from}&to=${to}`);
    expect(res.status).toBe(200);
    expect(json?.externalBusySlots).toHaveLength(500);
    expect(json?.externalBusyTruncated).toBe(true);
    expect(json?.externalBusySlotsTruncated).toBe(true);
    expect(json?.truncated).toBe(true);
    expect(JSON.stringify(json?.externalBusySlots)).not.toMatch(/external_id|secreto/);
  });

  it('tenant ajeno no cancela ni toca jobs de otro consultorio', async () => {
    const db = new FakeDb();
    seedPatient(db);
    seedAppointment(db);
    seedJob(db);
    const { res } = await req(db, 'POST', '/api/admin/appointments/appt-1/cancel', undefined, { 'x-tenant': 'tenant-2' });
    expect(res.status).toBe(404);
    expect(db.appointments[0].status).toBe('confirmed');
    expect(db.jobs[0].status).toBe('pending');
    expect(google.calls).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Pagos en detalle de paciente por rol (qa-tenant 3b)                 */
/* ------------------------------------------------------------------ */

describe('detalle de paciente: pagos solo clinic_admin/superadmin', () => {
  it('receptionist/doctor no ven pagos (ni se consulta la tabla); admin y superadmin sí', async () => {
    const db = new FakeDb();
    seedPatient(db);
    seedAppointment(db);
    db.payments.push({
      id: 'pay-1', tenant_id: 'tenant-1', appointment_id: 'appt-1', patient_id: 'pat-1',
      amount_cents: 120000, currency: 'MXN', method: 'cash', status: 'paid',
      paid_at: new Date().toISOString(), notes: null, created_at: new Date().toISOString(),
    });
    for (const role of ['receptionist', 'doctor']) {
      db.executedSql.length = 0;
      const { res, json } = await req(db, 'GET', '/api/admin/patients/pat-1', undefined, { 'x-role': role });
      expect(res.status).toBe(200);
      expect(json?.patient?.id).toBe('pat-1');
      expect(json?.payments).toEqual([]);
      expect(db.executedSql.some((sql) => sql.includes('FROM payments'))).toBe(false);
    }
    for (const role of ['clinic_admin', 'superadmin']) {
      const { res, json } = await req(db, 'GET', '/api/admin/patients/pat-1', undefined, { 'x-role': role });
      expect(res.status).toBe(200);
      expect(json?.payments).toHaveLength(1);
      expect(json?.payments[0].amountCents ?? json?.payments[0].amount_cents).toBe(120000);
    }
  });
});

/* ------------------------------------------------------------------ */
/* Estático: patrones reutilizados                                     */
/* ------------------------------------------------------------------ */

describe('patrones en admin.ts', () => {
  it('jobs con INSERT OR IGNORE tenant-scoped, cancel pending tenant-scoped y Google por import dinámico', () => {
    const src = readFileSync(new URL('../worker/routes/admin.ts', import.meta.url), 'utf8');
    expect(src).toContain('INSERT OR IGNORE INTO notification_jobs');
    expect(src).toMatch(/UPDATE notification_jobs SET status = 'cancelled'[\s\S]*?WHERE tenant_id = \? AND appointment_id = \? AND status = 'pending'/);
    expect(src).toContain("await import('../integrations/google-calendar')");
    expect(src).toContain('planNotificationJobs');
    expect(src).toContain('notificationIdempotencyKey');
    // El payload de jobs se construye por allowlist: sin claves manage.
    const helper = src.slice(src.indexOf('async function planAdminNotificationJobs'), src.indexOf('async function cancelPendingJobsStmt'));
    expect(helper).not.toMatch(/manage(Path|Url|Token|_)/);
  });

  it('auditoría admin delega en audit() de lib/db: sin metadata_json crudo en admin.ts', () => {
    const src = readFileSync(new URL('../worker/routes/admin.ts', import.meta.url), 'utf8');
    expect(src).toContain("import { audit as auditLog, safeErrorName } from '../lib/db'");
    const helper = src.slice(src.indexOf('async function audit(c: Ctx'), src.indexOf('// ---------- Settings'));
    expect(helper).toContain('await auditLog(c.env.DB, {');
    expect(helper).not.toContain("insertRow(c.env.DB, 'audit_logs'");
    expect(helper).not.toMatch(/metadata_json: JSON\.stringify/);
    // Enlaces públicos de settings.site validados en servidor (el front
    // safeHttpsUrl dejaba credenciales en la copia pública).
    expect(src).toContain('sitePublicUrlError(value)');
    expect(src).toContain('invalid_messenger_url');
    expect(src).toContain('invalid_map_url');
  });

  it('crear cita audita vía lib/db: metadata con actor/estado, sin correo/teléfono/PSID', async () => {
    const db = new FakeDb();
    seedPatient(db, { messenger_psid: '1234567890123456' });
    const { res } = await req(db, 'POST', '/api/admin/appointments', {
      serviceId: 'svc-1', clinicId: 'clinic-1', doctorId: 'doctor-1',
      startAt: startIn(3).toISOString(), patientId: 'pat-1', notifyChannel: 'email',
    });
    expect(res.status).toBe(201);
    const auditInserts = db.executed.filter((e) => e.sql.includes('INSERT INTO audit_logs'));
    expect(auditInserts).toHaveLength(1);
    // Binds de lib/db audit(): id, tenant, user, action, entity_type,
    // entity_id, metadata_json, ip_hash, created_at.
    const [, tenantId, , action, entityType, , metadataJson] = auditInserts[0].binds;
    expect(tenantId).toBe('tenant-1');
    expect(action).toBe('appointment.create');
    expect(entityType).toBe('appointment');
    const metadata = JSON.parse(String(metadataJson)) as Row;
    expect(metadata).toMatchObject({
      status: 'confirmed', notifyChannel: 'email',
      actor_role: 'clinic_admin', via_superadmin: false,
    });
    for (const pii of ['ana@example.com', '4621234567', '1234567890123456', 'Ana Ejemplo']) {
      expect(String(metadataJson), pii).not.toContain(pii);
    }
  });
});

/* ------------------------------------------------------------------ */
/* A-04 transiciones/sellos, A-01.5, A-06, duración %5, mes local     */
/* ------------------------------------------------------------------ */

describe('A-04/A-01.5/A-06 en admin', () => {
  it('transiciones inválidas 409 sin cambiar estado; cancelar terminales 422', async () => {
    const db = new FakeDb();
    seedPatient(db);
    const cases: [string, string][] = [
      ['completed', 'waiting'], ['cancelled', 'waiting'], ['in_consultation', 'cancelled'],
      ['pending', 'completed'], ['confirmed', 'pending'], ['reserved', 'completed'],
    ];
    cases.forEach(([from], i) => seedAppointment(db, {
      id: `appt-t${i}`, status: from,
      starts_at: startIn(3 + i).toISOString(), ends_at: new Date(startIn(3 + i).getTime() + 40 * 60000).toISOString(),
    }));
    for (const [i, [from, to]] of cases.entries()) {
      const { res } = await req(db, 'PATCH', `/api/admin/appointments/appt-t${i}`, { status: to });
      expect(res.status, `${from}->${to}`).toBe(409);
      expect(db.appointments[i].status).toBe(from);
    }
    for (const status of ['completed', 'no_show', 'in_consultation']) {
      const id = `appt-c-${status}`;
      seedAppointment(db, { id, status, starts_at: startIn(10).toISOString(), ends_at: new Date(startIn(10).getTime() + 40 * 60000).toISOString() });
      const { res } = await req(db, 'POST', `/api/admin/appointments/${id}/cancel`, {});
      expect(res.status, status).toBe(422);
    }
  });

  it('reapertura terminal->confirmed solo admin con inicio futuro; limpia sellos y reprograma jobs', async () => {
    const db = new FakeDb();
    seedPatient(db);
    seedAppointment(db, { status: 'cancelled', cancelled_at: new Date().toISOString(), cancellation_reason: 'x' });
    const denied = await req(db, 'PATCH', '/api/admin/appointments/appt-1', { status: 'confirmed' }, { 'x-role': 'receptionist' });
    expect(denied.res.status).toBe(409);
    const { res } = await req(db, 'PATCH', '/api/admin/appointments/appt-1', { status: 'confirmed' });
    expect(res.status).toBe(200);
    expect(db.appointments[0].status).toBe('confirmed');
    expect(db.appointments[0].cancelled_at).toBeNull();
    expect(db.appointments[0].cancellation_reason).toBeNull();
    expect(db.appointments[0].confirmed_at).toBeTruthy();
    expect(kinds(db)).toEqual(['confirmation:email', 'reminder_24h:email', 'reminder_2h:email']);
    expect(google.calls.map((x) => x.action)).toEqual(['upsert']);
  });

  it('A-01.5: reserved->confirmed encola confirmación sin duplicar recordatorios ni confirmación previa', async () => {
    const db = new FakeDb();
    seedPatient(db);
    seedAppointment(db, { status: 'reserved' });
    seedJob(db);
    seedJob(db, { payload_json: '{"kind":"reminder_2h"}' });
    const { res, json } = await req(db, 'PATCH', '/api/admin/appointments/appt-1', { status: 'confirmed' });
    expect(res.status).toBe(200);
    expect(json?.notificationsScheduled).toBe(1);
    expect(kinds(db)).toEqual(['confirmation:email', 'reminder_24h:email', 'reminder_2h:email']);
    expect(db.appointments[0].confirmed_at).toBeTruthy();
    expect(cron.processDueNotificationJobs).toHaveBeenCalledWith(expect.anything(), { appointmentId: 'appt-1' });

    const db2 = new FakeDb();
    seedPatient(db2);
    seedAppointment(db2, { status: 'reserved' });
    seedJob(db2, { template_key: 'appointment_confirmation', payload_json: '{"kind":"confirmation"}' });
    const again = await req(db2, 'PATCH', '/api/admin/appointments/appt-1', { status: 'confirmed' });
    expect(again.json?.notificationsScheduled).toBe(0);
    expect(db2.jobs.filter((j) => j.template_key === 'appointment_confirmation')).toHaveLength(1);
  });

  it('sellos cancelled_at/reason y completed_at; historial de reagendado', async () => {
    const db = new FakeDb();
    seedPatient(db);
    seedAppointment(db);
    const cancel = await req(db, 'POST', '/api/admin/appointments/appt-1/cancel', { reason: 'La paciente pidió moverla' });
    expect(cancel.res.status).toBe(200);
    expect(db.appointments[0].cancelled_at).toBeTruthy();
    expect(db.appointments[0].cancellation_reason).toBe('La paciente pidió moverla');

    const db2 = new FakeDb();
    seedPatient(db2);
    seedAppointment(db2, { status: 'in_consultation' });
    await req(db2, 'PATCH', '/api/admin/appointments/appt-1', { status: 'completed' });
    expect(db2.appointments[0].completed_at).toBeTruthy();

    const db3 = new FakeDb();
    seedPatient(db3);
    seedAppointment(db3);
    const history: Row[] = [];
    const origRun = db3.run.bind(db3);
    db3.run = (sql: string, b: any[]) => {
      if (sql.includes('appointment_status_history')) history.push({ sql, binds: b });
      return origRun(sql, b);
    };
    const resched = await req(db3, 'PATCH', '/api/admin/appointments/appt-1', { startAt: startIn(4).toISOString() });
    expect(resched.res.status).toBe(200);
    expect(JSON.stringify(history)).toMatch(/Reagendada en panel/);
  });

  it('A-06: GET from/to/status inválidos 400; PATCH startAt inválido 400 sin mover la cita', async () => {
    const db = new FakeDb();
    seedPatient(db);
    seedAppointment(db);
    for (const qs of ['from=no-es-fecha', 'to=no-es-fecha', 'status=inventado']) {
      const { res } = await req(db, 'GET', `/api/admin/appointments?${qs}`);
      expect(res.status, qs).toBe(400);
    }
    const before = db.appointments[0].starts_at;
    const { res } = await req(db, 'PATCH', '/api/admin/appointments/appt-1', { startAt: 'no-es-fecha' });
    expect(res.status).toBe(400);
    expect(db.appointments[0].starts_at).toBe(before);
  });

  it('duración de servicio múltiplo de 5 exacto: 40 no se vuelve 45; 42/buffer 7 se rechazan', async () => {
    const db = new FakeDb();
    const created = await req(db, 'POST', '/api/admin/services', { name: 'Chequeo', durationMinutes: 40, bufferMinutes: 10 });
    expect(created.res.status).toBe(201);
    expect(db.services[0].duration_minutes).toBe(40);
    expect(db.services[0].buffer_after_minutes).toBe(10);
    const bad = await req(db, 'POST', '/api/admin/services', { name: 'Malo', durationMinutes: 42 });
    expect(bad.res.status).toBe(400);
    expect(bad.json?.code).toBe('invalid_duration');
    expect(db.services).toHaveLength(1);
    const id = db.services[0].id;
    const badBuffer = await req(db, 'PATCH', `/api/admin/services/${id}`, { bufferMinutes: 7 });
    expect(badBuffer.res.status).toBe(400);
    const patched = await req(db, 'PATCH', `/api/admin/services/${id}`, { durationMinutes: 40, bufferMinutes: 0 });
    expect(patched.res.status).toBe(200);
    expect(db.services[0].duration_minutes).toBe(40);
    expect(db.services[0].buffer_after_minutes).toBe(0);
  });

  it('dashboard/finanzas: corte de mes America/Mexico_City [inicio local, inicio siguiente)', async () => {
    const db = new FakeDb();
    const local = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
    const [y, m] = local.split('-').map(Number);
    // Mexico City UTC-6 todo el año (sin horario de verano desde 2022).
    const start = new Date(Date.UTC(y, m - 1, 1, 6)).toISOString();
    const end = new Date(Date.UTC(y, m, 1, 6)).toISOString();
    const dash = await req(db, 'GET', '/api/admin/dashboard');
    expect(dash.res.status).toBe(200);
    const dashBinds = db.executed.map((e) => e.binds);
    expect(dashBinds.some((b) => b.includes(start) && b.includes(end))).toBe(true);
    expect(dashBinds.flat()).not.toContain(`${y}-${String(m).padStart(2, '0')}-01T00:00:00.000Z`);
    db.executed.length = 0;
    const fin = await req(db, 'GET', '/api/admin/finance/summary');
    expect(fin.res.status).toBe(200);
    expect(db.executed.some((e) => e.binds.includes(start) && e.binds.includes(end))).toBe(true);
    // Serie byMonth con meses locales, último = mes actual local.
    expect(fin.json?.byMonth?.at(-1)?.month).toBe(`${y}-${String(m).padStart(2, '0')}`);
  });
});
