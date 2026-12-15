/**
 * QA extra (REVIEW-3 / REVIEW-MANAGE) — pruebas puras del motor de reservas.
 *
 * Dos tipos:
 * 1. Cobertura de comportamiento correcto no probado en booking.test.ts.
 * 2. Caracterización de bugs aún abiertos: fijan el comportamiento ACTUAL
 *    para que, al corregirlos, el test truene y se actualice a propósito.
 *    Están marcados con "BUG REVIEW-3".
 *
 * Actualización rejilla 5 min (agente 11): las 3 caracterizaciones del
 * bug REVIEW-3 #1 (rejilla de 15 desalineada) quedaron obsoletas al
 * materializar appointment_slots en celdas atómicas de 5 min
 * (GRID_SLOT_MINUTES); ahora afirman el comportamiento CORREGIDO:
 * ocupaciones traslapadas siempre comparten celda y el UNIQUE frena.
 * Ver docs/REVIEW-MANAGE.md.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  GRID_SLOT_MINUTES,
  candidateStepMinutes,
  generateSlots,
  isGridAlignedMs,
  normalizeStepMinutes,
  parseBookingConfig,
  slotStartsFor,
  utcToZonedParts,
  windowsForDoctor,
  zonedTimeToUtc,
  type BusinessHourRow,
} from '../worker/booking/availability';
import {
  bookingIdempotencyAppointmentId,
  generateManageToken,
  hashToken,
  isManageTokenExpired,
  manageTokenExpiresAt,
  normalizePhone,
  notificationIdempotencyKey,
  parseManagedSiteContact,
  planNotificationJobs,
  sanitizeNotificationPayload,
} from '../worker/booking/appointments';
import { publicRouter } from '../worker/routes/public';

const TZ = 'America/Mexico_City';
// Lunes 2027-01-04 08:00 hora CDMX = 14:00 UTC.
const NOW = new Date('2027-01-04T14:00:00.000Z');
const MONDAY = '2027-01-04';
const MIN = 60_000;

describe('REVIEW-3 #1 CORREGIDO: rejilla atómica global de 5 min', () => {
  it('GRID_SLOT_MINUTES es 5 y todo paso de candidatos se normaliza a múltiplo de 5', () => {
    expect(GRID_SLOT_MINUTES).toBe(5);
    expect(normalizeStepMinutes(40)).toBe(40); // chequeo real
    expect(normalizeStepMinutes(20)).toBe(20);
    expect(normalizeStepMinutes(7)).toBe(10);
    expect(normalizeStepMinutes(1)).toBe(5);
    expect(parseBookingConfig({ slotMinutes: 7 }).slotMinutes).toBe(10);
    expect(parseBookingConfig({ slotMinutes: 10 }).slotMinutes).toBe(10);
    expect(parseBookingConfig({ slotMinutes: 20 }).slotMinutes).toBe(20);
  });

  it('ventana que abre 09:10 genera inicios :10/:25, ambos en la rejilla de 5', () => {
    const slots = generateSlots({
      date: MONDAY,
      timeZone: TZ,
      windows: [{ startTime: '09:10', endTime: '12:00' }],
      durationMinutes: 30,
      bufferMinutes: 0,
      config: { minLeadMinutes: 0 },
      now: NOW,
    });
    // 09:10 local = 15:10 UTC. Antes esto desaliniaba la rejilla de 15;
    // con celdas de 5, :10 y :25 son puntos válidos de la rejilla común.
    expect(slots[0]?.startAt).toBe('2027-01-04T15:10:00.000Z');
    expect(slots[1]?.startAt).toBe('2027-01-04T15:25:00.000Z');
    for (const slot of slots) {
      expect(isGridAlignedMs(new Date(slot.startAt).getTime())).toBe(true);
    }
  });

  it('ventana que abre fuera de rejilla (09:12) redondea al siguiente punto de 5 (09:15)', () => {
    const slots = generateSlots({
      date: MONDAY,
      timeZone: TZ,
      windows: [{ startTime: '09:12', endTime: '12:00' }],
      durationMinutes: 30,
      bufferMinutes: 0,
      config: { minLeadMinutes: 0 },
      now: NOW,
    });
    expect(slots[0]?.startAt).toBe('2027-01-04T15:15:00.000Z'); // 09:15 local
  });

  it('dos citas traslapadas SIEMPRE comparten celda de 5: el UNIQUE las frena en carrera', () => {
    const nine = zonedTimeToUtc(MONDAY, '09:00', TZ).getTime();
    // Cita A 09:00-09:30 y cita B 09:10-09:40 (traslape de 20 min).
    // Caracterización obsoleta afirmaba intersección vacía con rejilla
    // de 15; con celdas de 5 comparten 09:10/09:15/09:20/09:25.
    const a = slotStartsFor(nine, 30, 0, 15);
    const b = slotStartsFor(nine + 10 * MIN, 30, 0, 15);
    expect(a).toHaveLength(6); // 30 min / 5
    expect(a.filter((s) => b.includes(s))).toEqual([
      nine + 10 * MIN,
      nine + 15 * MIN,
      nine + 20 * MIN,
      nine + 25 * MIN,
    ]);
    // Pegadas sin traslape (09:30) no comparten: se puede reservar.
    const c = slotStartsFor(nine + 30 * MIN, 30, 0, 15);
    expect(a.filter((s) => c.includes(s))).toEqual([]);
  });

  it('doctor con slot_minutes=20 ya no desalinea: paso en rejilla y celdas compartidas', () => {
    const slots = generateSlots({
      date: MONDAY,
      timeZone: TZ,
      windows: [{ startTime: '09:00', endTime: '12:00' }],
      durationMinutes: 30,
      bufferMinutes: 0,
      stepMinutes: 20,
      config: { minLeadMinutes: 0 },
      now: NOW,
    });
    expect(slots.map((s) => s.startAt)).toContain('2027-01-04T15:20:00.000Z'); // 09:20 local
    const nine = zonedTimeToUtc(MONDAY, '09:00', TZ).getTime();
    // A 09:00-09:30 y B 09:20-09:50 traslapan 10 min: comparten las
    // celdas 09:20 y 09:25 aunque el paso de candidatos sea 20.
    const a = slotStartsFor(nine, 30, 0, 20);
    const b = slotStartsFor(nine + 20 * MIN, 30, 0, 20);
    expect(a.filter((s) => b.includes(s))).toEqual([nine + 20 * MIN, nine + 25 * MIN]);
  });

  it('config slotMinutes != 15 ya no rompe el candado: la materialización ignora el paso', () => {
    const nine = zonedTimeToUtc(MONDAY, '09:00', TZ).getTime();
    // slotStartsFor ignora slotMinutes a propósito (siempre 5): A 09:00
    // y B 09:15 con "slots de 10" comparten 09:15/09:20/09:25.
    const a = slotStartsFor(nine, 30, 0, 10);
    const b = slotStartsFor(nine + 15 * MIN, 30, 0, 10);
    expect(a.filter((s) => b.includes(s))).toEqual([
      nine + 15 * MIN,
      nine + 20 * MIN,
      nine + 25 * MIN,
    ]);
    // Ni siquiera un paso absurdo cambia las celdas materializadas.
    expect(slotStartsFor(nine, 30, 0, 999)).toEqual(a);
    expect(slotStartsFor(nine, 30, 0, 1)).toEqual(a);
  });

  it('horario real: chequeo 40 min, ventana 16:40-20:40 = exactamente 6 lugares 16:40-20:00', () => {
    // Primera cita 16:40, última 20:00, cierre 20:40 (seed-demo lun-vie).
    // Paso = max(slot_minutes doctor=40, duración+buffers=40).
    expect(candidateStepMinutes(40, 40, 0, 0)).toBe(40);
    // Aunque el doctor quedara en el default 15, manda duración+buffers.
    expect(candidateStepMinutes(15, 40, 0, 0)).toBe(40);
    for (const doctorSlot of [40, 15]) {
      const slots = generateSlots({
        date: MONDAY,
        timeZone: TZ,
        windows: [{ startTime: '16:40', endTime: '20:40' }],
        durationMinutes: 40,
        bufferMinutes: 0,
        stepMinutes: candidateStepMinutes(doctorSlot, 40, 0, 0),
        config: { minLeadMinutes: 0 },
        now: NOW,
      });
      expect(slots.map((s) => s.startAt)).toEqual([
        '2027-01-04T22:40:00.000Z', // 16:40 local
        '2027-01-04T23:20:00.000Z', // 17:20
        '2027-01-05T00:00:00.000Z', // 18:00
        '2027-01-05T00:40:00.000Z', // 18:40
        '2027-01-05T01:20:00.000Z', // 19:20
        '2027-01-05T02:00:00.000Z', // 20:00 (última, termina 20:40)
      ]);
      expect(slots).toHaveLength(6);
      expect(slots.at(-1)?.endAt).toBe('2027-01-05T02:40:00.000Z'); // 20:40 local
      // Cada chequeo materializa 8 celdas de 5 y los 6 lugares no se
      // pisan entre sí (48 celdas distintas = ventana completa).
      const cells = slots.flatMap((s) =>
        slotStartsFor(new Date(s.startAt).getTime(), 40, 0, GRID_SLOT_MINUTES),
      );
      expect(cells).toHaveLength(48);
      expect(new Set(cells).size).toBe(48);
    }
  });

  it('con un lugar ocupado (17:20) quedan 5 y no se inventa un inicio intermedio', () => {
    const busyStart = zonedTimeToUtc(MONDAY, '17:20', TZ).getTime();
    const slots = generateSlots({
      date: MONDAY,
      timeZone: TZ,
      windows: [{ startTime: '16:40', endTime: '20:40' }],
      durationMinutes: 40,
      bufferMinutes: 0,
      stepMinutes: candidateStepMinutes(40, 40, 0, 0),
      busy: [{ startMs: busyStart, endMs: busyStart + 40 * MIN }],
      config: { minLeadMinutes: 0 },
      now: NOW,
    });
    expect(slots).toHaveLength(5);
    expect(slots.map((s) => s.startAt)).not.toContain('2027-01-04T23:20:00.000Z');
  });
});

describe('config de reservas: rangos con tope', () => {
  it('horizonDays/minLeadMinutes extremos se acotan y los flotantes se truncan a entero', () => {
    expect(parseBookingConfig({ horizonDays: 36500 }).horizonDays).toBe(365);
    expect(parseBookingConfig({ minLeadMinutes: 0 }).minLeadMinutes).toBe(0);
    expect(parseBookingConfig({ minLeadMinutes: 999999 }).minLeadMinutes).toBe(30 * 24 * 60);
    expect(parseBookingConfig({ horizonDays: 1.5 }).horizonDays).toBe(1);
    expect(parseBookingConfig({ minLeadMinutes: 90.9 }).minLeadMinutes).toBe(90);
    // Negativos y strings sí caen al default.
    expect(parseBookingConfig({ horizonDays: -5 }).horizonDays).toBe(60);
    expect(parseBookingConfig({ minLeadMinutes: '30' }).minLeadMinutes).toBe(120);
  });

  it('horizonDays=0 solo permite hoy', () => {
    const base = {
      timeZone: TZ,
      windows: [{ startTime: '09:00', endTime: '12:00' }],
      durationMinutes: 30,
      bufferMinutes: 0,
      config: { minLeadMinutes: 0, horizonDays: 0 },
      now: NOW,
    };
    expect(generateSlots({ ...base, date: MONDAY }).length).toBeGreaterThan(0);
    expect(generateSlots({ ...base, date: '2027-01-05' })).toEqual([]);
  });
});

describe('timezone: bordes DST y ventanas inválidas', () => {
  it('hora ambigua de otoño (2021-10-31 01:30) elige la primera ocurrencia (CDT)', () => {
    expect(zonedTimeToUtc('2021-10-31', '01:30', TZ).toISOString()).toBe(
      '2021-10-31T06:30:00.000Z',
    );
  });

  it('BUG REVIEW-3: hora inexistente de primavera se desplaza en silencio', () => {
    // 2021-04-04 02:30 local no existió (02:00 -> 03:00). El resultado
    // mapea de vuelta a 01:30 local: corrimiento silencioso de 1 h.
    // Hoy México no usa DST, pero un tenant en otra zona sí puede caer.
    const utc = zonedTimeToUtc('2021-04-04', '02:30', TZ);
    expect(utc.toISOString()).toBe('2021-04-04T07:30:00.000Z');
    expect(utcToZonedParts(utc, TZ).hour).toBe(1);
  });

  it('ventana con close_time inválido (29:00, lo acepta el GLOB del esquema) se ignora en silencio', () => {
    const slots = generateSlots({
      date: MONDAY,
      timeZone: TZ,
      windows: [{ startTime: '09:00', endTime: '29:00' }],
      durationMinutes: 30,
      bufferMinutes: 0,
      config: { minLeadMinutes: 0 },
      now: NOW,
    });
    expect(slots).toEqual([]);
  });

  it('cierre 24:00: último inicio respeta duración+buffer', () => {
    const slots = generateSlots({
      date: MONDAY,
      timeZone: TZ,
      windows: [{ startTime: '22:00', endTime: '24:00' }],
      durationMinutes: 30,
      bufferMinutes: 15,
      config: { minLeadMinutes: 0 },
      now: NOW,
    });
    // Ocupación 45 min: último inicio 23:15 local = 05:15 UTC del día 5.
    expect(slots.at(-1)?.startAt).toBe('2027-01-05T05:15:00.000Z');
  });
});

describe('buffers y ventanas traslapadas', () => {
  it('buffer previo: el primer inicio se desplaza y la ocupación cabe en la ventana', () => {
    const slots = generateSlots({
      date: MONDAY,
      timeZone: TZ,
      windows: [{ startTime: '09:00', endTime: '10:00' }],
      durationMinutes: 30,
      bufferMinutes: 0,
      bufferBeforeMinutes: 15,
      config: { minLeadMinutes: 0 },
      now: NOW,
    });
    // Inicios 09:15 y 09:30 local (ocupación 09:00-09:45 y 09:15-10:00).
    expect(slots.map((s) => s.startAt)).toEqual([
      '2027-01-04T15:15:00.000Z',
      '2027-01-04T15:30:00.000Z',
    ]);
  });

  it('dos ventanas traslapadas desfasadas caen en la misma rejilla de 5 (sin duplicados)', () => {
    const slots = generateSlots({
      date: MONDAY,
      timeZone: TZ,
      windows: [
        { startTime: '09:00', endTime: '10:00' },
        { startTime: '09:10', endTime: '10:10' },
      ],
      durationMinutes: 30,
      bufferMinutes: 0,
      config: { minLeadMinutes: 0 },
      now: NOW,
    });
    const starts = slots.map((s) => s.startAt);
    expect(starts).toContain('2027-01-04T15:00:00.000Z'); // 09:00
    expect(starts).toContain('2027-01-04T15:10:00.000Z'); // 09:10 (misma rejilla de 5)
    expect(new Set(starts).size).toBe(starts.length);
    for (const startAt of starts) expect(isGridAlignedMs(new Date(startAt).getTime())).toBe(true);
  });

  it('windowsForDoctor ignora filas de otra clínica y de otro doctor', () => {
    const rows: BusinessHourRow[] = [
      { clinic_id: 'c2', doctor_id: 'd1', day_of_week: 1, open_time: '08:00', close_time: '20:00' },
      { clinic_id: 'c1', doctor_id: 'd2', day_of_week: 1, open_time: '08:00', close_time: '20:00' },
      { clinic_id: 'c1', doctor_id: null, day_of_week: 1, open_time: '09:00', close_time: '14:00' },
    ];
    expect(windowsForDoctor(rows, 'c1', 'd1', 1)).toEqual([
      { startTime: '09:00', endTime: '14:00' },
    ]);
  });
});

describe('manage token: expiración derivada, borde exacto', () => {
  it('en el instante exacto de vencimiento aún sirve; 1 ms después no', () => {
    const endsAt = '2027-01-04T15:30:00.000Z';
    const expiry = new Date('2027-01-11T15:30:00.000Z');
    expect(manageTokenExpiresAt(endsAt)).toBe('2027-01-11T15:30:00.000Z'); // fin + 7 días
    expect(isManageTokenExpired(endsAt, expiry)).toBe(false);
    expect(isManageTokenExpired(endsAt, new Date(expiry.getTime() + 1))).toBe(true);
  });

  it('reagendar extiende la vigencia (se deriva de ends_at, sin columna propia)', () => {
    // Caracterización REVIEW-MANAGE: el mismo token sirve tras reagendar
    // y su vencimiento se mueve con el nuevo fin; no hay rotación ni
    // revocación. Si se agrega manage_token_expires_at, actualizar aquí.
    const before = manageTokenExpiresAt('2027-01-04T23:20:00.000Z');
    const after = manageTokenExpiresAt('2027-01-11T23:20:00.000Z');
    expect(after > before).toBe(true);
    expect(isManageTokenExpired('2027-01-11T23:20:00.000Z', new Date(before))).toBe(false);
  });

  it('token: 32 bytes aleatorios en base64url (43 chars), único por emisión', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => generateManageToken()));
    expect(tokens.size).toBe(50);
    for (const token of tokens) {
      expect(token).toHaveLength(43);
      expect(token).toMatch(/^[A-Za-z0-9_-]+$/); // seguro en URL, sin padding
    }
  });

  it('en DB solo va el hash SHA-256 hex, nunca el token en claro', async () => {
    const token = generateManageToken();
    const hash = await hashToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(token);
    expect(await hashToken(token)).toBe(hash); // determinista: lookup por hash
    expect(await hashToken(generateManageToken())).not.toBe(hash);
  });

  it('sanitizeNotificationPayload quita toda clave de manage token/enlace', () => {
    const clean = sanitizeNotificationPayload({
      appointmentId: 'a1',
      code: 'PM-ABC123',
      manageToken: 'secreto',
      manage_token: 'secreto',
      manageUrl: 'https://x/manage/secreto',
      manage_url: 'https://x/manage/secreto',
      managePath: '/manage/secreto',
      manage_path: '/manage/secreto',
    });
    expect(clean).toEqual({ appointmentId: 'a1', code: 'PM-ABC123' });
  });
});

describe('planNotificationJobs + idempotencia al reagendar (REVIEW-3 #5 corregido)', () => {
  it('reagendar A->B->A repite scheduledAt, pero la generación por operación evita el choque UNIQUE', () => {
    // El plan puro sí repite kind/canal/scheduledAt al volver al horario
    // original; el arreglo REVIEW-3 #5 está en la clave: incluye una
    // generación (nonce) por operación, así no choca con los jobs
    // cancelados del horario original.
    const start = '2027-01-06T15:00:00.000Z';
    const created = planNotificationJobs(start, 'email', NOW, 'created');
    const rescheduled = planNotificationJobs(start, 'email', NOW, 'rescheduled');
    const reminders = (jobs: typeof created) =>
      jobs.filter((j) => j.kind.startsWith('reminder'));
    expect(reminders(rescheduled).map((j) => `${j.kind}:${j.channel}:${j.scheduledAt}`)).toEqual(
      reminders(created).map((j) => `${j.kind}:${j.channel}:${j.scheduledAt}`),
    );
    const job = reminders(created)[0];
    expect(notificationIdempotencyKey('appt-1', job, 'gen-1')).not.toBe(
      notificationIdempotencyKey('appt-1', job, 'gen-2'),
    );
    expect(notificationIdempotencyKey('appt-1', job, 'gen-1')).toBe(
      notificationIdempotencyKey('appt-1', job, 'gen-1'),
    );
  });

  it('recordatorio exactamente en "ahora" se omite; confirmación siempre va', () => {
    // Cita en exactamente 2 h: el recordatorio de 2 h cae en NOW.
    const jobs = planNotificationJobs('2027-01-04T16:00:00.000Z', 'email', NOW);
    expect(jobs.map((j) => j.kind)).toEqual(['confirmation']);
  });
});

describe('normalización de teléfono: bordes', () => {
  it('BUG REVIEW-3: teléfono sin dígitos normaliza a cadena vacía (no null)', () => {
    // upsertPatient guarda '' y COALESCE('', phone) borra el teléfono
    // previo si el paciente se encontró por correo.
    expect(normalizePhone('-------')).toBe('');
    expect(normalizePhone('abcdefg')).toBe('');
  });

  it('formato viejo 521 + 10 dígitos no se normaliza (queda de 13)', () => {
    expect(normalizePhone('+52 1 477 881 1965')).toBe('5214778811965');
  });
});

/* ------------------------------------------------------------------ */
/* Auditoría pública: flags honestos, manage completo, Turnstile       */
/* ------------------------------------------------------------------ */

interface CapturedQuery {
  sql: string;
  binds: unknown[];
}

class PublicFakeStatement {
  binds: unknown[] = [];
  constructor(
    private db: PublicFakeDb,
    private sql: string,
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
    return { meta: { changes: 1 } };
  }
}

class PublicFakeDb {
  queries: CapturedQuery[] = [];
  firstHandler: ((sql: string, binds: unknown[]) => unknown) | null = null;
  allHandler: ((sql: string, binds: unknown[]) => unknown[]) | null = null;
  prepare(sql: string): PublicFakeStatement {
    return new PublicFakeStatement(this, sql);
  }
  asD1(): D1Database {
    return this as unknown as D1Database;
  }
}

const PUBLIC_TENANT = {
  id: 'tenant-1',
  slug: 'demo',
  name: 'Consultorio Ejemplo',
  status: 'active',
  timezone: TZ,
  is_demo: 1,
};

// Despliegue de estos casos: demo explícito (tenant demo). Turnstile
// fail-closed: en demo sin llaves no se exige token; fuera de demo es
// obligatorio y sin ambas llaves la escritura es 503. Los casos de
// producción pisan APP_ENV/DEMO_MODE vía vars, explícito.
const DEMO_ENV = { APP_ENV: 'demo', DEMO_MODE: 'true' };

async function publicGet(
  db: PublicFakeDb,
  path: string,
  vars: Record<string, string> = {},
): Promise<{ status: number; body: Record<string, unknown>; text: string }> {
  const env = { DB: db.asD1(), ...DEMO_ENV, ...vars } as never;
  const res = await publicRouter.request(`http://ejemplo.test${path}`, {}, env);
  const text = await res.text();
  return { status: res.status, body: JSON.parse(text) as Record<string, unknown>, text };
}

/** DB falsa de disponibilidad: ventana 16:40-20:40, chequeo de 40. */
function wirePublicAvailability(
  db: PublicFakeDb,
  opts: {
    connections?: { status: string; has_tokens: number }[] | 'throw';
    integrationStatus?: string | null;
    serviceClinicId?: string;
    date: string;
  },
): void {
  const weekday = new Date(`${opts.date}T12:00:00Z`).getUTCDay();
  db.firstHandler = (sql) => {
    if (sql.includes('FROM tenants')) return PUBLIC_TENANT;
    if (sql.includes('FROM services')) {
      return {
        id: 'service-1',
        clinic_id: opts.serviceClinicId ?? 'clinic-1',
        doctor_id: 'doctor-1',
        duration_minutes: 40,
        buffer_before_minutes: 0,
        buffer_after_minutes: 0,
      };
    }
    if (sql.includes('FROM integrations')) {
      return opts.integrationStatus ? { status: opts.integrationStatus } : null;
    }
    if (sql.includes('FROM settings')) {
      return { value: JSON.stringify({ minLeadMinutes: 0, slotMinutes: 40 }) };
    }
    return null;
  };
  db.allHandler = (sql) => {
    if (sql.includes('FROM google_calendar_connections')) {
      if (opts.connections === 'throw') throw new Error('no such table');
      return opts.connections ?? [];
    }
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
    return [];
  };
}

function futureDate(daysAhead = 7): string {
  return new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

describe('auditoría pública: GET /availability con flags honestos', () => {
  const path = (date: string) =>
    `/availability?tenant=demo&serviceId=service-1&clinicId=clinic-1&doctorId=doctor-1&date=${date}`;

  it('Google desconectado => availabilityDemo true, googleMirrorConnected false (slots intactos)', async () => {
    const date = futureDate();
    const db = new PublicFakeDb();
    wirePublicAvailability(db, { date, connections: [], integrationStatus: 'disconnected' });
    const { status, body } = await publicGet(db, path(date));
    expect(status).toBe(200);
    expect(body.availabilityDemo).toBe(true);
    expect(body.googleMirrorConnected).toBe(false);
    expect(body.date).toBe(date);
    expect(body.timezone).toBe(TZ);
    expect(Array.isArray(body.slots)).toBe(true);
    expect((body.slots as unknown[]).length).toBe(6); // 16:40…20:00 cada 40
    // Tenant isolation: ambas consultas de Google llevan tenant_id.
    const googleQueries = db.queries.filter(
      (q) => q.sql.includes('google_calendar_connections') || q.sql.includes('FROM integrations'),
    );
    expect(googleQueries.length).toBeGreaterThan(0);
    for (const q of googleQueries) {
      expect(q.sql).toContain('tenant_id = ?');
      expect(q.binds).toEqual(['tenant-1']);
      // Solo status + booleano de tokens: jamás el valor cifrado ni config.
      expect(q.sql).not.toContain('config_json');
      expect(q.sql).not.toMatch(/SELECT[^;]*encrypted_tokens\s*(,|FROM)/);
    }
  });

  it('Google conectado (status + tokens) => demo false, mirror true', async () => {
    const date = futureDate();
    const db = new PublicFakeDb();
    wirePublicAvailability(db, {
      date,
      connections: [{ status: 'connected', has_tokens: 1 }],
      integrationStatus: 'disconnected', // espejo viejo: manda la conexión real
    });
    const { body } = await publicGet(db, path(date));
    expect(body.availabilityDemo).toBe(false);
    expect(body.googleMirrorConnected).toBe(true);
  });

  it('connected sin tokens, o tabla sin migrar sin espejo, no finge conectado', async () => {
    const date = futureDate();
    for (const opts of [
      { connections: [{ status: 'connected', has_tokens: 0 }], integrationStatus: 'connected' },
      { connections: 'throw' as const, integrationStatus: null },
      { connections: [{ status: 'error', has_tokens: 1 }], integrationStatus: 'connected' },
    ]) {
      const db = new PublicFakeDb();
      wirePublicAvailability(db, { date, ...opts });
      const { body } = await publicGet(db, path(date));
      expect(body.availabilityDemo).toBe(true);
      expect(body.googleMirrorConnected).toBe(false);
    }
    // Sin filas de conexión, el espejo integrations conectado sí cuenta.
    const db = new PublicFakeDb();
    wirePublicAvailability(db, { date, connections: [], integrationStatus: 'connected' });
    const { body } = await publicGet(db, path(date));
    expect(body.availabilityDemo).toBe(false);
    expect(body.googleMirrorConnected).toBe(true);
  });

  it('los flags van también en la respuesta slots: [] por clínica incompatible', async () => {
    const date = futureDate();
    const db = new PublicFakeDb();
    wirePublicAvailability(db, { date, connections: [], serviceClinicId: 'clinic-otra' });
    const { status, body } = await publicGet(db, path(date));
    expect(status).toBe(200);
    expect(body.slots).toEqual([]);
    expect(body.availabilityDemo).toBe(true);
    expect(body.googleMirrorConnected).toBe(false);
  });
});

describe('auditoría pública: GET /manage/:token con businessHours, site, flags y contacto', () => {
  it('agrega horarios, site{address,city,email,phone,whatsapp}, flags booleanos, sin hash ni notas', async () => {
    const db = new PublicFakeDb();
    db.firstHandler = (sql) => {
      // GET /manage/:token pasa por el rate limit D1 manage-read:
      // RETURNING válido = permitido (sin fila sería fail-closed 429).
      if (sql.includes('rate_limits')) {
        return { count: 1, window_start: new Date().toISOString() };
      }
      if (sql.includes('manage_token_hash')) {
        // Fila adversaria: aunque trajera hash/notas, la ruta mapea
        // campo a campo y nada de eso sale.
        return {
          id: 'appt-1',
          tenant_id: 'tenant-1',
          clinic_id: 'clinic-1',
          doctor_id: 'doctor-1',
          service_id: 'service-1',
          patient_id: 'patient-1',
          code: 'PM-ABC123',
          starts_at: '2099-01-04T23:20:00.000Z',
          ends_at: '2099-01-05T00:00:00.000Z',
          status: 'reserved',
          notify_channel: 'email',
          google_event_id: null,
          price_cents: 120000,
          currency: 'MXN',
          created_at: NOW.toISOString(),
          updated_at: NOW.toISOString(),
          manage_token_hash: 'HASH-SECRETO-NO-SALE',
          notes: 'NOTA-INTERNA-NO-SALE',
          internal_notes: 'OTRA-NOTA-NO-SALE',
        };
      }
      if (sql.includes('FROM services')) {
        return { id: 'service-1', name: 'Chequeo', duration_minutes: 40, price_cents: 120000, currency: 'MXN' };
      }
      if (sql.includes('FROM clinics')) {
        return { id: 'clinic-1', name: 'Consultorio', address: 'Calle Clínica 1', phone: null };
      }
      if (sql.includes('FROM doctors')) {
        return { id: 'doctor-1', full_name: 'Dra. Ejemplo', specialty: 'Ginecología' };
      }
      if (sql.includes('FROM patients')) return { full_name: 'Paciente Ejemplo' };
      if (sql.includes('FROM tenants')) {
        return { id: 'tenant-1', slug: 'demo', name: 'Consultorio Ejemplo', timezone: TZ };
      }
      if (sql.includes('FROM settings')) {
        return {
          value: JSON.stringify({
            address: 'Plaza Ejemplo 20',
            city: 'Ciudad Ejemplo',
            email: 'contacto@ejemplo.test',
            // Contacto declarado por el tenant (ficticio): solo así
            // salen phone/phoneUrl/whatsapp/whatsappUrl, normalizados.
            phone: '555 010 2030',
            whatsapp: '555 010 2030',
            internalNote: 'NOTA-SITE-NO-SALE',
          }),
        };
      }
      return null;
    };
    db.allHandler = (sql) => {
      if (sql.includes('FROM business_hours')) {
        return [
          { id: 'bh-1', clinic_id: 'clinic-1', doctor_id: null, day_of_week: 1, open_time: '16:40', close_time: '20:40' },
          { id: 'bh-2', clinic_id: 'clinic-1', doctor_id: 'doctor-1', day_of_week: 2, open_time: '16:40', close_time: '20:40' },
        ];
      }
      return [];
    };

    const { status, body, text } = await publicGet(db, `/manage/${'t'.repeat(32)}`);
    expect(status).toBe(200);
    // Contrato exacto: claves de siempre + flags honestos + contacto
    // declarado en settings.site. Ni una clave más (sin hash/notas).
    expect(Object.keys(body).sort()).toEqual(
      [
        'appointment',
        'availabilityDemo',
        'businessHours',
        'clinic',
        'doctor',
        'googleMirrorConnected',
        'patient',
        'phone',
        'phoneUrl',
        'service',
        'site',
        'tenant',
        'whatsapp',
        'whatsappUrl',
      ].sort(),
    );
    // Flags booleanos (sin espejo Google en el fake: demo honesto).
    expect(body.availabilityDemo).toBe(true);
    expect(body.googleMirrorConnected).toBe(false);
    expect(typeof body.availabilityDemo).toBe('boolean');
    expect(typeof body.googleMirrorConnected).toBe('boolean');
    // Contacto solo el declarado en settings, normalizado.
    expect(body.phone).toBe('555 010 2030');
    expect(body.phoneUrl).toBe('tel:+525550102030');
    expect(body.whatsapp).toBe('555 010 2030');
    expect(body.whatsappUrl).toBe('https://wa.me/525550102030');
    expect(body.businessHours).toEqual([
      { id: 'bh-1', clinicId: 'clinic-1', doctorId: null, dayOfWeek: 1, openTime: '16:40', closeTime: '20:40' },
      { id: 'bh-2', clinicId: 'clinic-1', doctorId: 'doctor-1', dayOfWeek: 2, openTime: '16:40', closeTime: '20:40' },
    ]);
    expect(body.site).toEqual({
      address: 'Plaza Ejemplo 20',
      city: 'Ciudad Ejemplo',
      email: 'contacto@ejemplo.test',
      phone: '555 010 2030',
      phoneUrl: 'tel:+525550102030',
      whatsapp: '555 010 2030',
      whatsappUrl: 'https://wa.me/525550102030',
    });
    expect(text).not.toContain('HASH-SECRETO-NO-SALE');
    expect(text).not.toContain('NOTA-INTERNA-NO-SALE');
    expect(text).not.toContain('OTRA-NOTA-NO-SALE');
    expect(text).not.toContain('NOTA-SITE-NO-SALE');
    expect(text).not.toContain('manage_token_hash');
    expect(text).not.toContain('internalNote');
    // Tenant isolation en horarios y settings: tenant de la cita.
    const hoursQuery = db.queries.find((q) => q.sql.includes('FROM business_hours'));
    expect(hoursQuery?.sql).toContain('tenant_id = ?');
    expect(hoursQuery?.sql).toContain('clinic_id = ?');
    expect(hoursQuery?.binds).toEqual(['tenant-1', 'clinic-1']);
    // TODAS las lecturas de settings.site (booking + ruta) van
    // tenant-scoped con el tenant DE LA CITA y solo filas públicas.
    const siteQueries = db.queries.filter((q) => q.sql.includes('FROM settings'));
    expect(siteQueries.length).toBeGreaterThan(0);
    for (const q of siteQueries) {
      expect(q.sql).toContain('tenant_id = ?');
      expect(q.sql).toContain("key = 'site'");
      expect(q.sql).toContain('is_public = 1');
      expect(q.binds).toEqual(['tenant-1']);
    }
    // Flags honestos también tenant-scoped, sin leer tokens/config.
    const googleQueries = db.queries.filter(
      (q) => q.sql.includes('google_calendar_connections') || q.sql.includes('FROM integrations'),
    );
    expect(googleQueries.length).toBeGreaterThan(0);
    for (const q of googleQueries) {
      expect(q.sql).toContain('tenant_id = ?');
      expect(q.binds).toEqual(['tenant-1']);
      expect(q.sql).not.toContain('config_json');
      expect(q.sql).not.toMatch(/SELECT[^;]*encrypted_tokens\s*(,|FROM)/);
    }
  });

  it('parseManagedSiteContact: solo 3 campos string, resto null', () => {
    expect(parseManagedSiteContact(null)).toEqual({ address: null, city: null, email: null });
    expect(parseManagedSiteContact('no-json')).toEqual({ address: null, city: null, email: null });
    expect(
      parseManagedSiteContact({ address: '  Calle 1 ', city: 42, email: '', extra: 'x' }),
    ).toEqual({ address: 'Calle 1', city: null, email: null });
  });
});

describe('auditoría pública: GET /site expone Turnstile sin secret', () => {
  function wireSite(db: PublicFakeDb): void {
    db.firstHandler = (sql) => (sql.includes('FROM tenants') ? PUBLIC_TENANT : null);
    db.allHandler = () => [];
  }

  it('demo sin llaves: sin turnstileSiteKey y turnstileRequired false', async () => {
    const db = new PublicFakeDb();
    wireSite(db);
    const { status, body } = await publicGet(db, '/site?tenant=demo');
    expect(status).toBe(200);
    expect(body.turnstileRequired).toBe(false);
    expect('turnstileSiteKey' in body).toBe(false);
  });

  it('demo con solo site key pública: se expone, pero no se exige token', async () => {
    const db = new PublicFakeDb();
    wireSite(db);
    const { body } = await publicGet(db, '/site?tenant=demo', {
      TURNSTILE_SITE_KEY: 'site-key-publica-ejemplo',
    });
    expect(body.turnstileSiteKey).toBe('site-key-publica-ejemplo');
    expect(body.turnstileRequired).toBe(false);
  });

  it('demo con secret: required true y el secret jamás sale (con o sin site key)', async () => {
    const cases: Record<string, string>[] = [
      { TURNSTILE_SITE_KEY: 'site-key-publica-ejemplo', TURNSTILE_SECRET_KEY: 'SECRET-NO-SALE' },
      { TURNSTILE_SECRET_KEY: 'SECRET-NO-SALE' },
    ];
    for (const vars of cases) {
      const db = new PublicFakeDb();
      wireSite(db);
      const { body, text } = await publicGet(db, '/site?tenant=demo', vars);
      expect(body.turnstileRequired).toBe(true);
      expect(text).not.toContain('SECRET-NO-SALE');
      if ('TURNSTILE_SITE_KEY' in vars) {
        expect(body.turnstileSiteKey).toBe('site-key-publica-ejemplo');
      } else {
        expect('turnstileSiteKey' in body).toBe(false);
      }
    }
  });

  it('demo con llaves en blanco cuentan como ausentes', async () => {
    const db = new PublicFakeDb();
    wireSite(db);
    const { body } = await publicGet(db, '/site?tenant=demo', {
      TURNSTILE_SITE_KEY: '   ',
      TURNSTILE_SECRET_KEY: '   ',
    });
    expect(body.turnstileRequired).toBe(false);
    expect('turnstileSiteKey' in body).toBe(false);
  });

  it('fuera de demo: turnstileRequired true aunque falten llaves (fail-closed, el front pausa)', async () => {
    const prod = { APP_ENV: 'production', DEMO_MODE: 'false' };
    const cases: Array<{
      vars: Record<string, string>; siteKey: string | null;
    }> = [
      { vars: { ...prod }, siteKey: null },
      { vars: { ...prod, TURNSTILE_SITE_KEY: 'site-key-publica-ejemplo' }, siteKey: 'site-key-publica-ejemplo' },
      { vars: { ...prod, TURNSTILE_SITE_KEY: '   ', TURNSTILE_SECRET_KEY: '   ' }, siteKey: null },
    ];
    for (const { vars, siteKey } of cases) {
      const db = new PublicFakeDb();
      wireSite(db);
      const { status, body } = await publicGet(db, '/site?tenant=demo', vars);
      expect(status, JSON.stringify(vars)).toBe(200);
      expect(body.turnstileRequired, JSON.stringify(vars)).toBe(true);
      if (siteKey) expect(body.turnstileSiteKey).toBe(siteKey);
      else expect('turnstileSiteKey' in body).toBe(false);
    }
  });
});

describe('cierre público: logs sin PII/token y validación en español', () => {
  it('error interno 500 en español y el log no lleva mensaje, correo ni token', async () => {
    const db = new PublicFakeDb();
    db.firstHandler = () => {
      throw new Error('fallo D1 con ana@ejemplo.com y /manage/token-secreto-123');
    };
    const logSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const { status, body, text } = await publicGet(db, '/site?tenant=demo');
      expect(status).toBe(500);
      expect(body).toMatchObject({ error: 'Error interno del servidor.', code: 'internal_error' });
      expect(text).not.toContain('ana@ejemplo.com');
      const logged = logSpy.mock.calls.flat().map(String).join(' ');
      expect(logged).toContain('[public] error interno');
      expect(logged).not.toContain('ana@ejemplo.com');
      expect(logged).not.toContain('token-secreto-123');
      expect(logged).not.toContain('fallo D1');
    } finally {
      logSpy.mockRestore();
    }
  });

  it('validación con tope de longitud responde en español, no el default de zod', async () => {
    const db = new PublicFakeDb();
    const longId = 's'.repeat(101);
    const { status, body } = await publicGet(
      db,
      `/availability?tenant=demo&serviceId=${longId}&clinicId=clinic-1&date=2027-01-04`,
    );
    expect(status).toBe(400);
    expect(body.code).toBe('validation_error');
    expect(body.error).toBe('Servicio inválido.');
  });
});

describe('cierre público: Idempotency-Key al crear cita', () => {
  const KEY = 'clave-cliente-1234567890';
  const BODY = {
    tenantSlug: 'demo',
    serviceId: 'service-1',
    clinicId: 'clinic-1',
    doctorId: 'doctor-1',
    startAt: '2027-01-04T22:40:00.000Z',
    patient: { fullName: 'Ana Existente', phone: '4771112233', email: 'ana@ejemplo.com' },
    notifyChannel: 'email',
    consent: true,
  };

  async function publicPost(
    db: PublicFakeDb,
    body: unknown,
    headers: Record<string, string> = {},
    vars: Record<string, string> = {},
  ): Promise<{ status: number; body: Record<string, any>; text: string }> {
    const env = { DB: db.asD1(), ...DEMO_ENV, ...vars } as never;
    const res = await publicRouter.request(
      'http://ejemplo.test/appointments',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      },
      env,
    );
    const text = await res.text();
    return { status: res.status, body: JSON.parse(text), text };
  }

  /** Cita ya creada bajo la clave: el POST debe ser replay, no duplicado. */
  function wireReplay(db: PublicFakeDb): void {
    db.firstHandler = (sql) => {
      if (sql.includes('rate_limits')) {
        return { count: 1, window_start: new Date().toISOString() };
      }
      if (sql.includes('FROM tenants')) return PUBLIC_TENANT;
      if (sql.includes('FROM appointments')) {
        return {
          id: 'appt-original',
          clinic_id: 'clinic-1',
          doctor_id: 'doctor-1',
          service_id: 'service-1',
          patient_id: 'patient-1',
          code: 'PM-ABC123',
          starts_at: BODY.startAt,
          ends_at: '2027-01-04T23:20:00.000Z',
          status: 'reserved',
          notify_channel: 'email',
          service_name: 'Chequeo ginecológico completo',
        };
      }
      if (sql.includes('FROM patients')) {
        return {
          full_name: 'Ana Existente',
          phone: '4771112233',
          email: 'ana@ejemplo.com',
        };
      }
      return null;
    };
  }

  it('reintento con header Idempotency-Key: 200 replay, sin manageUrl ni duplicar', async () => {
    const db = new PublicFakeDb();
    wireReplay(db);
    const { status, body } = await publicPost(db, BODY, { 'Idempotency-Key': KEY });
    expect(status).toBe(200);
    expect(body.idempotentReplay).toBe(true);
    expect(body.appointment.code).toBe('PM-ABC123');
    expect(body.manageToken).toBe('');
    expect('manageUrl' in body).toBe(false);
    // La búsqueda fue por el id determinista tenant+clave (la clave en
    // claro no viaja a la DB).
    const lookup = db.queries.find((q) => q.sql.includes('FROM appointments'));
    expect(lookup?.binds[0]).toBe(
      await bookingIdempotencyAppointmentId('tenant-1', KEY),
    );
    expect(lookup?.binds.map(String).join('|')).not.toContain(KEY);
  });

  it('header y body con claves distintas: 400 en español, sin crear nada', async () => {
    const db = new PublicFakeDb();
    wireReplay(db);
    const { status, body } = await publicPost(
      db,
      { ...BODY, idempotencyKey: 'otra-clave-1234567890' },
      { 'Idempotency-Key': KEY },
    );
    expect(status).toBe(400);
    expect(body.code).toBe('invalid_idempotency_key');
    expect(body.error).toContain('inconsistente');
  });

  it('clave débil en body: 400 invalid_idempotency_key, no se ignora en silencio', async () => {
    const db = new PublicFakeDb();
    wireReplay(db);
    const { status, body } = await publicPost(db, { ...BODY, idempotencyKey: 'reserva-1' });
    expect(status).toBe(400);
    expect(body.code).toBe('invalid_idempotency_key');
    expect(body.error).toContain('Clave de idempotencia');
  });

  it('fuera de demo sin llaves Turnstile: 503 fail-closed antes del replay; una sola llave => 503 misconfigured', async () => {
    const prod = { APP_ENV: 'production', DEMO_MODE: 'false' };
    for (const [vars, code] of [
      [{ ...prod }, 'turnstile_not_configured'],
      [{ ...prod, TURNSTILE_SECRET_KEY: 'SECRET-NO-SALE' }, 'turnstile_misconfigured'],
    ] as const) {
      const db = new PublicFakeDb();
      wireReplay(db);
      const { status, body, text } = await publicPost(
        db, BODY, { 'Idempotency-Key': KEY }, vars,
      );
      expect(status, code).toBe(503);
      expect(body.code, code).toBe(code);
      expect(text).not.toContain('SECRET-NO-SALE');
      // Ni replay ni creación: frena antes de buscar la cita.
      expect(db.queries.some((q) => q.sql.includes('FROM appointments')), code).toBe(false);
    }
  });
});
