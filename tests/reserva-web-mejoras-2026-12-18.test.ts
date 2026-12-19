/**
 * Mejoras de la reserva web pública 2026-12-18 (frente PRUEBAS).
 *
 * Especificación que se prueba (la implementación corre en frentes
 * paralelos; estas pruebas se escriben contra la especificación y el
 * estilo de la suite: FakeDb de qa-public/qa-booking-extra y lectura
 * de fuente de BookingFlow como qa-pricing/qa-contact):
 *
 * 1. Disponibilidad en vacaciones: GET /availability del tenant
 *    ginecologia en fecha cerrada (2026-12-28) devuelve slots vacíos
 *    Y un campo `closure` con reason 'vacation' y returnDate
 *    '2027-01-04'; en fecha normal (2026-12-21) closure es
 *    null/ausente.
 * 2. Creación pública de cita con coverage='red_medica' persiste la
 *    cobertura en la cita (visible en los binds del INSERT batch a
 *    D1); con coverage inválido responde 400. El tipo de visita
 *    (recurrente/primera vez) ya no se pide ni se acepta por la web
 *    desde 2026-12-19 (decisión de Pandito): un payload que lo traiga
 *    se ignora y la cita nace con visit_type NULL.
 * 3. Fuente de src/public/BookingFlow.tsx: textos de los 4 requisitos
 *    del estudio (menstruando, lavado vaginal, 48 horas, óvulos),
 *    etiqueta «RED MÉDICA» SIN selector de primera vez/recurrente, y
 *    referencia a `closure` para el aviso de vacaciones.
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Espejo Google mockeado (mismo patrón que booking.test.ts): la
// disponibilidad de prueba es la local de la plataforma.
const googleMirror = vi.hoisted(() => ({
  syncAppointment: vi.fn(async () => ({ status: 'synced' })),
  syncBusySlots: vi.fn(async () => ({ status: 'synced' })),
}));
vi.mock('../worker/integrations/google-calendar', () => ({
  syncAppointment: googleMirror.syncAppointment,
  syncBusySlots: googleMirror.syncBusySlots,
  getGoogleBusyFreshness: vi.fn(async () => ({
    applicable: false, fresh: false, blocksAvailability: false,
    busySyncedAt: null, ageMs: null, maxAgeMs: 1_800_000,
    connectionError: false, reason: 'not_connected',
  })),
}));
import { publicRouter } from '../worker/routes/public';

const TZ = 'America/Mexico_City';

/* ------------------------------------------------------------------ */
/* Fake D1 (patrón qa-public): captura queries y batches               */
/* ------------------------------------------------------------------ */

interface CapturedQuery {
  sql: string;
  binds: unknown[];
}

class FakeStatement implements CapturedQuery {
  binds: unknown[] = [];
  constructor(
    private db: FakeDb,
    public sql: string,
  ) {}
  bind(...binds: unknown[]): this {
    this.binds = binds;
    return this;
  }
  async first<T>(): Promise<T | null> {
    this.db.queries.push({ sql: this.sql, binds: this.binds });
    return (this.db.firstHandler?.(this.sql, this.binds) ?? null) as T | null;
  }
  async all<T>(): Promise<{ results: T[] }> {
    this.db.queries.push({ sql: this.sql, binds: this.binds });
    return { results: (this.db.allHandler?.(this.sql, this.binds) ?? []) as T[] };
  }
  async run(): Promise<{ meta: { changes: number } }> {
    this.db.queries.push({ sql: this.sql, binds: this.binds });
    return { meta: { changes: 1 } };
  }
}

class FakeDb {
  queries: CapturedQuery[] = [];
  batches: CapturedQuery[][] = [];
  firstHandler: ((sql: string, binds: unknown[]) => unknown) | null = null;
  allHandler: ((sql: string, binds: unknown[]) => unknown[]) | null = null;
  prepare(sql: string): FakeStatement {
    return new FakeStatement(this, sql);
  }
  async batch(statements: FakeStatement[]): Promise<{ meta: { changes: number } }[]> {
    this.batches.push(
      statements.map((s) => ({ sql: s.sql, binds: s.binds })),
    );
    return statements.map(() => ({ meta: { changes: 1 } }));
  }
  asD1(): D1Database {
    return this as unknown as D1Database;
  }
  /** Todos los binds que salieron hacia D1 en batches (la «fila»). */
  batchBinds(): unknown[] {
    return this.batches.flatMap((batch) => batch.flatMap((st) => st.binds));
  }
}

const TENANT_GINECOLOGIA = {
  id: 'tenant-1',
  slug: 'ginecologia',
  name: 'Ginecología Integral Gto',
  status: 'active',
  timezone: TZ,
  is_demo: 1,
};

const SERVICE = {
  id: 'service-1',
  tenant_id: 'tenant-1',
  clinic_id: 'clinic-1',
  doctor_id: 'doctor-1',
  name: 'Chequeo ginecológico completo',
  price_cents: 120000,
  currency: 'MXN',
  duration_minutes: 40,
  buffer_before_minutes: 0,
  buffer_after_minutes: 0,
  is_active: 1,
};

// Demo explícito: sin llaves Turnstile no se exige token (patrón de
// qa-public/qa-booking-extra).
const DEMO_ENV = { APP_ENV: 'demo', DEMO_MODE: 'true' };

/**
 * Cablea la DB falsa para el tenant ginecologia: ventana real del
 * chequeo lun–vie 16:40–20:40, paso 40, anticipación mínima 0.
 * `date` decide el day_of_week de la fila de business_hours.
 */
function wireGinecologia(db: FakeDb, date: string): void {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  db.firstHandler = (sql) => {
    if (sql.includes('rate_limits')) {
      return { count: 1, window_start: new Date().toISOString() };
    }
    if (sql.includes('FROM tenants')) return TENANT_GINECOLOGIA;
    if (sql.includes('FROM services')) return SERVICE;
    if (sql.includes('FROM clinics')) return { id: 'clinic-1' };
    if (sql.includes('FROM doctors')) return { id: 'doctor-1', clinic_id: 'clinic-1' };
    if (sql.includes('FROM settings')) {
      // booking: sin anticipación mínima; automations: objeto sin
      // reglas = todo encendido (mismo default que la suite).
      return { value: JSON.stringify({ minLeadMinutes: 0, slotMinutes: 40, horizonDays: 60 }) };
    }
    return null; // pacientes (nadie), integrations, etc.
  };
  db.allHandler = (sql) => {
    if (sql.includes('FROM doctors')) return [{ id: 'doctor-1', slot_minutes: 40 }];
    if (sql.includes('FROM business_hours')) {
      return [
        {
          clinic_id: 'clinic-1',
          doctor_id: null,
          day_of_week: weekday,
          open_time: '16:40',
          close_time: '20:40',
        },
      ];
    }
    return []; // bloqueos, slots ocupados, externos, conexiones Google
  };
}

async function publicGet(
  db: FakeDb,
  path: string,
): Promise<{ status: number; body: Record<string, any>; text: string }> {
  const env = { DB: db.asD1(), ...DEMO_ENV } as never;
  const res = await publicRouter.request(`http://ejemplo.test${path}`, {}, env);
  const text = await res.text();
  return { status: res.status, body: JSON.parse(text) as Record<string, any>, text };
}

async function publicPost(
  db: FakeDb,
  path: string,
  body: unknown,
): Promise<{ status: number; body: Record<string, any>; text: string }> {
  const env = { DB: db.asD1(), ...DEMO_ENV } as never;
  const res = await publicRouter.request(
    `http://ejemplo.test${path}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
    env,
  );
  const text = await res.text();
  return { status: res.status, body: JSON.parse(text) as Record<string, any>, text };
}

/* ------------------------------------------------------------------ */
/* 1. Disponibilidad en vacaciones: campo closure                      */
/* ------------------------------------------------------------------ */

describe('reserva web: disponibilidad en vacaciones expone closure', () => {
  const path = (date: string) =>
    `/availability?tenant=ginecologia&serviceId=service-1&clinicId=clinic-1&doctorId=doctor-1&date=${date}`;

  it('2026-12-28 (cerrado por vacaciones): slots vacíos y closure vacation con regreso 2027-01-04', async () => {
    const db = new FakeDb();
    wireGinecologia(db, '2026-12-28');
    const { status, body } = await publicGet(db, path('2026-12-28'));
    expect(status).toBe(200);
    expect(body.date).toBe('2026-12-28');
    expect(body.slots).toEqual([]);
    expect(body.closure).toMatchObject({
      reason: 'vacation',
      returnDate: '2027-01-04',
    });
  });

  it('2026-12-21 (lunes normal): hay lugares y closure es null/ausente', async () => {
    const db = new FakeDb();
    wireGinecologia(db, '2026-12-21');
    const { status, body } = await publicGet(db, path('2026-12-21'));
    expect(status).toBe(200);
    expect(body.date).toBe('2026-12-21');
    // Ventana 16:40–20:40 con chequeo de 40 min: 6 lugares reales.
    expect((body.slots as unknown[]).length).toBe(6);
    expect(body.closure ?? null).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* 2. Creación pública: coverage y visitType persisten                 */
/* ------------------------------------------------------------------ */

describe('reserva web: crear cita persiste coverage; la visita ya no se pide (2026-12-19)', () => {
  // Lunes 2026-12-21 16:40 hora CDMX = 22:40 UTC.
  const START_AT = '2026-12-21T22:40:00.000Z';
  const baseBody = {
    tenantSlug: 'ginecologia',
    serviceId: 'service-1',
    clinicId: 'clinic-1',
    doctorId: 'doctor-1',
    startAt: START_AT,
    patient: {
      fullName: 'Ana López',
      phone: '4620000000',
      email: 'ana@ejemplo.test',
    },
    notifyChannel: 'email',
    consent: true,
  };

  it("coverage='red_medica' queda en la cita y visitType ya no se pide: se ignora si viene", async () => {
    const db = new FakeDb();
    wireGinecologia(db, '2026-12-21');
    const { status, body, text } = await publicPost(db, '/appointments', {
      ...baseBody,
      coverage: 'red_medica',
      // Cliente viejo que aún manda el dato eliminado: no debe
      // validarse ni persistirse (la columna queda NULL).
      visitType: 'primera_vez',
    });
    expect(status).toBe(201);
    expect(body.appointment.startAt).toBe(START_AT);

    // Persistencia: la cobertura viaja en los binds del batch que
    // escribe la cita en D1, o la respuesta la devuelve.
    const persisted = db.batchBinds().map(String);
    const inDb = persisted.includes('red_medica');
    const inResponse = text.includes('red_medica');
    expect(
      inDb || inResponse,
      `coverage no persistió: binds=${JSON.stringify(persisted)} respuesta=${text}`,
    ).toBe(true);
    // El tipo de visita NO viaja a la cita ni a la respuesta.
    expect(persisted).not.toContain('primera_vez');
    expect(text).not.toContain('primera_vez');
    if (inDb) {
      const appointmentWrites = db.batches
        .flat()
        .filter((st) => /INTO appointments|UPDATE appointments/i.test(st.sql));
      const writeBinds = appointmentWrites.flatMap((st) => st.binds.map(String));
      expect(writeBinds).toContain('red_medica');
      expect(writeBinds).not.toContain('primera_vez');
    }
  });

  it('sin coverage también agenda: la visita no se exige en la web', async () => {
    const db = new FakeDb();
    wireGinecologia(db, '2026-12-21');
    const { status } = await publicPost(db, '/appointments', { ...baseBody });
    expect(status).toBe(201);
  });

  it('coverage inválido responde 400 y no escribe ninguna cita', async () => {
    const db = new FakeDb();
    wireGinecologia(db, '2026-12-21');
    const { status, body } = await publicPost(db, '/appointments', {
      ...baseBody,
      coverage: 'seguro_inventado',
    });
    expect(status).toBe(400);
    expect(body.error).toBeTruthy();
    const writes = db.batches
      .flat()
      .filter((st) => /INTO appointments/i.test(st.sql));
    expect(writes).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* 3. Front: requisitos del estudio, etiquetas y aviso de vacaciones   */
/* ------------------------------------------------------------------ */

describe('reserva web: BookingFlow.tsx trae requisitos, coverage y closure (sin visita)', () => {
  const source = readFileSync(
    join(process.cwd(), 'src/public/BookingFlow.tsx'),
    'utf8',
  );

  it('muestra los 4 requisitos del estudio', () => {
    expect(source).toContain('menstruando');
    expect(source).toContain('lavado vaginal');
    expect(source).toMatch(/48 horas|48 h/);
    expect(source).toContain('óvulos');
  });

  it('ofrece la etiqueta RED MÉDICA y ya NO trae selector de primera vez/recurrente', () => {
    expect(source).toContain('RED MÉDICA');
    expect(source).not.toContain('bk-visit-type');
    expect(source).not.toContain('¿Es tu primera vez con la doctora?');
    expect(source).not.toMatch(/visitType/);
  });

  it('referencia closure para el aviso de vacaciones', () => {
    expect(source).toContain('closure');
  });
});
