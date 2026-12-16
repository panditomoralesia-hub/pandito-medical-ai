/**
 * Enlace manage correo/comprobante/Messenger (bug Pandito 2026-12-15).
 *
 * Viaje sintético completo, sin pacientes ni red real:
 * crear cita (token del comprobante) → procesar el job de correo con
 * Resend mockeado y capturar el cuerpo → el enlace del correo debe ser
 * EL MISMO token del comprobante, en el subdominio del consultorio
 * (nunca app.) → abrir manage con ese enlace → reagendar con el token
 * del comprobante → cancelar con el token del correo.
 *
 * Antes: el comprobante llevaba un token aleatorio y el correo derivaba
 * otro y rotaba el hash al enviarse, así que el primer enlace quedaba
 * «no válido». D1 = SQLite en memoria con migraciones 0001+0002 y datos
 * inventados; fetch solo a api.resend.com (mock que captura el cuerpo).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  cancelByManageToken,
  createAppointment,
  getManagedAppointment,
  rescheduleByManageToken,
} from '../worker/booking/appointments';
import { getAvailability } from '../worker/booking/availability';
import { processNotificationJobs } from '../worker/integrations/notifications';
import type { IntegrationEnv } from '../worker/integrations/types';
import type { Env } from '../worker/lib/types';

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
    if (/^\s*(SELECT|PRAGMA|WITH)\b/i.test(this.sql) || /\bRETURNING\b/i.test(this.sql)) {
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

class SyntheticD1 {
  readonly raw = new DatabaseSync(':memory:');
  constructor() {
    this.raw.exec('PRAGMA foreign_keys = ON;');
    for (const f of ['0001_init.sql', '0002_fixes.sql']) {
      this.raw.exec(readFileSync(join(process.cwd(), 'migrations', f), 'utf8'));
    }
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
    } catch (err) { this.raw.exec('ROLLBACK'); throw err; }
  }
  one(sql: string, ...binds: unknown[]): Row | null {
    const rows = this.raw.prepare(sql).all(...binds.map(norm)) as Row[];
    return rows[0] ? { ...rows[0] } : null;
  }
  insert(sql: string, ...binds: unknown[]) {
    this.raw.prepare(sql).run(...binds.map(norm));
  }
}

const TENANT = 'tenant-sintetico-manage';
const SLUG = 'clinica-sintetica-manage';

function futureWeekday(offsetDays = 8): string {
  const d = new Date(Date.now() + offsetDays * 24 * 3600_000);
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function makeWorld() {
  const db = new SyntheticD1();
  db.insert(
    `INSERT INTO tenants (id, slug, name, status, timezone, is_demo)
     VALUES (?, ?, 'Clínica Sintética Manage', 'active', 'America/Mexico_City', 0)`,
    TENANT, SLUG,
  );
  db.insert(
    `INSERT INTO clinics (id, tenant_id, name, slug, address, city, phone, email)
     VALUES ('clinic-manage', ?, 'Clínica Sintética Manage', 'principal',
             'Calle Inventada 123', 'Ciudad Ejemplo', '462 000 0100',
             'contacto@clinica-sintetica.example')`,
    TENANT,
  );
  db.insert(
    `INSERT INTO doctors (id, tenant_id, clinic_id, full_name, specialty, slot_minutes)
     VALUES ('doctor-manage', ?, 'clinic-manage', 'Dra. Sintética Ejemplo',
             'Especialidad de prueba', 40)`,
    TENANT,
  );
  db.insert(
    `INSERT INTO services (id, tenant_id, clinic_id, doctor_id, name, slug,
                           price_cents, duration_minutes, sort_order)
     VALUES ('service-manage', ?, 'clinic-manage', 'doctor-manage',
             'Consulta sintética', 'consulta-sintetica', 50000, 40, 1)`,
    TENANT,
  );
  for (let dow = 1; dow <= 5; dow++) {
    db.insert(
      `INSERT INTO business_hours (id, tenant_id, clinic_id, doctor_id,
                                   day_of_week, open_time, close_time)
       VALUES (?, ?, 'clinic-manage', NULL, ?, '09:00', '13:00')`,
      `bh-manage-${dow}`, TENANT, dow,
    );
  }
  const settings: Record<string, unknown> = {
    site: { name: 'Clínica Sintética Manage' },
    booking: { minLeadMinutes: 120, slotMinutes: 15, horizonDays: 60 },
    automations: {
      email: {
        enabled: true, provider: 'resend', status: 'configured',
        apiKeyConfigured: true, domainVerified: true,
        domain: 'citas.example.com',
      },
      confirmation: { enabled: true, channels: ['email', 'messenger'] },
      reminder24h: { enabled: true, channels: ['email', 'messenger'] },
      reminder2h: { enabled: true, channels: ['email', 'messenger'] },
    },
  };
  for (const [key, value] of Object.entries(settings)) {
    db.insert(
      'INSERT INTO settings (tenant_id, key, value, is_public) VALUES (?, ?, ?, ?)',
      TENANT, key, JSON.stringify(value), key === 'site' ? 1 : 0,
    );
  }
  const env = {
    DB: db as unknown as D1Database,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    // Panel en app.: el enlace manage debe salir en el subdominio del
    // consultorio, nunca en app. (ahí /manage es 404 por host-gate).
    APP_BASE_URL: 'https://app.recepcionmedica.com',
    RESEND_API_KEY: ['re', 'sintetica', 'no', 'real', '000000'].join('_'),
    RESEND_FROM_EMAIL: 'Clínica Sintética <avisos@citas.example.com>',
    SESSION_SECRET: ['secreto', 'sesion', 'sintetico', 'manage', 'no', 'real'].join('-'),
  } as unknown as Env & IntegrationEnv;
  return { db, env };
}

describe('enlace manage correo = comprobante (2026-12-15)', () => {
  it('crear → correo mock → mismo enlace → reagendar y cancelar con él', async () => {
    const { db, env } = makeWorld();
    const date = futureWeekday();
    const [doctorAvail] = await getAvailability(env.DB, {
      tenantId: TENANT, clinicId: 'clinic-manage', doctorId: 'doctor-manage',
      date, durationMinutes: 40, bufferMinutes: 0,
      timeZone: 'America/Mexico_City',
    });
    expect(doctorAvail.slots.length).toBeGreaterThanOrEqual(3);
    const startAt = doctorAvail.slots[0].startAt;
    const newStartAt = doctorAvail.slots[2].startAt;

    const created = await createAppointment(
      env.DB,
      {
        tenantSlug: SLUG,
        serviceId: 'service-manage',
        clinicId: 'clinic-manage',
        doctorId: 'doctor-manage',
        startAt,
        notifyChannel: 'email',
        consent: true,
        source: 'messenger',
        patient: {
          fullName: 'Paciente Sintetica Ejemplo',
          phone: '462 000 0199',
          email: 'paciente.manage@example.com',
        },
      },
      { env },
    );
    const comprobanteToken = created.manageToken;
    expect(comprobanteToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const hashAntes = db.one(
      'SELECT manage_token_hash AS h FROM appointments WHERE id = ?',
      created.appointment.id,
    )?.h;

    // Correo de confirmación con Resend mockeado: se captura el cuerpo.
    const cuerpos: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(
        typeof input === 'string' ? input
          : input instanceof URL ? input.href
          : (input as Request).url,
      );
      if (new URL(url).hostname !== 'api.resend.com') {
        throw new Error(`fetch a host no permitido en prueba sintética: ${url}`);
      }
      const payload = JSON.parse(String(init?.body ?? '{}')) as Row;
      cuerpos.push(String(payload.text ?? payload.html ?? ''));
      return new Response(JSON.stringify({ id: 'email-sintetico-manage' }), {
        status: 200,
      });
    }));
    const summary = await processNotificationJobs(env, new Date(), {
      appointmentId: created.appointment.id,
    } as never);
    expect(summary.sent).toBeGreaterThanOrEqual(1);
    expect(cuerpos.length).toBeGreaterThanOrEqual(1);

    const enlace = cuerpos.join('\n').match(
      /https:\/\/[^\s]+\/manage\/([A-Za-z0-9_-]+)/,
    );
    expect(enlace, 'el correo debe traer enlace /manage/').not.toBeNull();
    const correoUrl = enlace![0];
    const correoToken = enlace![1];
    // Host del consultorio, no el panel; y el MISMO token del comprobante.
    expect(correoUrl.startsWith(`https://${SLUG}.recepcionmedica.com/manage/`)).toBe(true);
    expect(correoToken).toBe(comprobanteToken);
    expect(cuerpos.join('\n')).not.toContain('sustituye al del comprobante');
    // Activar el hash tras enviar ya no rota nada.
    const hashDespues = db.one(
      'SELECT manage_token_hash AS h FROM appointments WHERE id = ?',
      created.appointment.id,
    )?.h;
    expect(hashDespues).toBe(hashAntes);

    // Abrir manage con el enlace del correo: tenant real, sin demo.
    const seen = await getManagedAppointment(env.DB, correoToken);
    expect(seen.appointment.id).toBe(created.appointment.id);
    expect(seen.tenant.isDemo).toBe(false);

    // Reagendar con el token del comprobante/Messenger (el que antes
    // moría al salir el correo) y cancelar con el del correo.
    const moved = await rescheduleByManageToken(
      env.DB, comprobanteToken, newStartAt, { env },
    );
    expect(moved.appointment.startAt).toBe(newStartAt);
    const cancelled = await cancelByManageToken(env.DB, correoToken, { env });
    expect(cancelled.ok).toBe(true);
    const after = await getManagedAppointment(env.DB, comprobanteToken);
    expect(after.appointment.status).toBe('cancelled');
  });

  it('enlace recortado o inventado: mensaje en usted sin filtrar la cita', async () => {
    const { env } = makeWorld();
    await expect(
      getManagedAppointment(env.DB, 'token-recortado-inventado-123456'),
    ).rejects.toMatchObject({
      status: 404,
      code: 'manage_not_found',
      message: 'Este enlace ya no es válido o está incompleto.',
    });
  });
});
