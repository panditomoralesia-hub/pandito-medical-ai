/**
 * Pruebas puras del motor de reservas (agente 3): slots, traslapes,
 * duraciones/buffers, bloqueos, anticipación mínima, horizonte y
 * timezone America/Mexico_City sin librerías. Sin DB: la capa D1 se
 * prueba en integración (QA/coordinador).
 */
import { describe, expect, it, vi } from 'vitest';

// Espejo Google mockeado: appointments.ts lo importa dinámicamente;
// aquí solo se verifica que cancelar/reagendar refresquen ocupados.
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
import {
  GRID_SLOT_MINUTES,
  addDays,
  alignUpToGridMs,
  candidateStepMinutes,
  generateSlots,
  getAvailability,
  isBookableStart,
  isGridAlignedMs,
  localDateOf,
  normalizeStepMinutes,
  occupancyMinutes,
  overlaps,
  parseBookingConfig,
  slotStartsFor,
  timeZoneOffsetMs,
  weekdayOf,
  windowsForDoctor,
  zonedTimeToUtc,
  type BusinessHourRow,
} from '../worker/booking/availability';
import {
  BookingError,
  addToWaitlist,
  bookingIdempotencyAppointmentId,
  cancelByManageToken,
  createAppointment,
  filterPlannedNotificationJobs,
  generateAppointmentCode,
  hashToken,
  isManageTokenExpired,
  isUniqueViolation,
  manageTokenExpiresAt,
  normalizeBookingIdempotencyKey,
  normalizeEmail,
  normalizePhone,
  notificationIdempotencyKey,
  planNotificationJobs,
  planPatientContactFill,
  rescheduleByManageToken,
  resolvePatientForBooking,
  sanitizeBookingAuditMetadata,
  sanitizeNotificationPayload,
  uniqueViolationTarget,
} from '../worker/booking/appointments';

const TZ = 'America/Mexico_City';
// Lunes 2027-01-04 08:00 hora CDMX = 14:00 UTC (UTC-6, sin DST).
const NOW = new Date('2027-01-04T14:00:00.000Z');
const MONDAY = '2027-01-04';

describe('timezone America/Mexico_City sin librerías', () => {
  it('convierte hora local a UTC con offset -6 (México ya no usa DST)', () => {
    expect(zonedTimeToUtc(MONDAY, '09:00', TZ).toISOString()).toBe(
      '2027-01-04T15:00:00.000Z',
    );
    // En verano tampoco hay DST desde 2022: sigue UTC-6.
    expect(zonedTimeToUtc('2026-06-15', '09:00', TZ).toISOString()).toBe(
      '2026-06-15T15:00:00.000Z',
    );
    expect(timeZoneOffsetMs(NOW, TZ)).toBe(-6 * 60 * 60 * 1000);
  });

  it('resuelve DST histórico vía Intl (2021 sí había horario de verano)', () => {
    // 2021-07-01: DST vigente, UTC-5.
    expect(zonedTimeToUtc('2021-07-01', '09:00', TZ).toISOString()).toBe(
      '2021-07-01T14:00:00.000Z',
    );
    // 2021-01-15: horario estándar, UTC-6.
    expect(zonedTimeToUtc('2021-01-15', '09:00', TZ).toISOString()).toBe(
      '2021-01-15T15:00:00.000Z',
    );
  });

  it('medianoche local y fecha local de un instante UTC', () => {
    expect(zonedTimeToUtc(MONDAY, '00:00', TZ).toISOString()).toBe(
      '2027-01-04T06:00:00.000Z',
    );
    expect(localDateOf(new Date('2027-01-04T05:59:00.000Z'), TZ)).toBe('2027-01-03');
    expect(localDateOf(new Date('2027-01-04T06:00:00.000Z'), TZ)).toBe(MONDAY);
  });

  it('weekday y addDays de calendario', () => {
    expect(weekdayOf(MONDAY)).toBe(1); // lunes
    expect(weekdayOf('2027-01-03')).toBe(0); // domingo
    expect(addDays('2027-01-31', 1)).toBe('2027-02-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('config de reservas (settings booking)', () => {
  it('defaults y normalización', () => {
    expect(parseBookingConfig(null)).toEqual({
      minLeadMinutes: 120,
      slotMinutes: 15,
      horizonDays: 60,
    });
    expect(
      parseBookingConfig('{"minLeadMinutes":30,"slotMinutes":15,"horizonDays":90}'),
    ).toEqual({ minLeadMinutes: 30, slotMinutes: 15, horizonDays: 90 });
    // slotMinutes = paso de candidatos: múltiplo de 5 (rejilla atómica).
    expect(parseBookingConfig({ slotMinutes: 40 }).slotMinutes).toBe(40);
    expect(parseBookingConfig({ slotMinutes: 7 }).slotMinutes).toBe(10);
    expect(parseBookingConfig({ slotMinutes: 0 }).slotMinutes).toBe(15);
    expect(parseBookingConfig('no-json').minLeadMinutes).toBe(120);
  });
});

describe('traslapes y ocupación', () => {
  it('intervalos semiabiertos: tocarse no traslapa', () => {
    expect(overlaps({ startMs: 0, endMs: 10 }, { startMs: 10, endMs: 20 })).toBe(false);
    expect(overlaps({ startMs: 0, endMs: 10 }, { startMs: 9, endMs: 20 })).toBe(true);
    expect(overlaps({ startMs: 5, endMs: 6 }, { startMs: 0, endMs: 20 })).toBe(true);
  });

  it('ocupación = duración + buffer; celdas atómicas de 5 min', () => {
    expect(occupancyMinutes(30, 15)).toBe(45);
    expect(GRID_SLOT_MINUTES).toBe(5);
    const start = zonedTimeToUtc(MONDAY, '09:00', TZ).getTime();
    // 30 min + 15 buffer -> 9 celdas de 5 (09:00…09:40), sea cual sea
    // el slotMinutes que pase el caller (15/40 se ignoran).
    const cells = slotStartsFor(start, 30, 15, 15);
    expect(cells).toHaveLength(9);
    expect(cells[0]).toBe(start);
    expect(cells.at(-1)).toBe(start + 40 * 60_000);
    expect(slotStartsFor(start, 30, 15, 40)).toEqual(cells);
    // 30 + 10 -> 8 celdas (40 min bloqueados).
    expect(slotStartsFor(start, 30, 10, 15)).toHaveLength(8);
    // Buffer previo desplaza la primera celda antes del inicio.
    const withBefore = slotStartsFor(start, 30, 0, 15, 15);
    expect(withBefore[0]).toBe(start - 15 * 60_000);
    expect(withBefore).toHaveLength(9); // 15 + 30 = 45 min
  });
});

describe('generateSlots', () => {
  const windows = [{ startTime: '09:00', endTime: '12:00' }];

  it('candidatos cada 15 min; la ocupación completa cabe en la ventana', () => {
    const slots = generateSlots({
      date: MONDAY,
      timeZone: TZ,
      windows,
      durationMinutes: 30,
      bufferMinutes: 0,
      config: { minLeadMinutes: 0 },
      now: NOW,
    });
    // 09:00..11:30 local cada 15 = 11 candidatos; primero 15:00 UTC.
    expect(slots).toHaveLength(11);
    expect(slots[0]).toMatchObject({
      startAt: '2027-01-04T15:00:00.000Z',
      endAt: '2027-01-04T15:30:00.000Z',
    });
    expect(slots.at(-1)?.startAt).toBe('2027-01-04T17:30:00.000Z'); // 11:30 local
  });

  it('buffer posterior recorta el último inicio posible', () => {
    const slots = generateSlots({
      date: MONDAY,
      timeZone: TZ,
      windows,
      durationMinutes: 30,
      bufferMinutes: 15,
      config: { minLeadMinutes: 0 },
      now: NOW,
    });
    // Ocupación 45 min: último inicio 11:15 local.
    expect(slots.at(-1)?.startAt).toBe('2027-01-04T17:15:00.000Z');
    expect(slots[0]?.busyUntil).toBe('2027-01-04T15:45:00.000Z');
  });

  it('bloqueos y citas existentes eliminan candidatos que traslapan', () => {
    const busy = [
      {
        // Cita existente 09:30-10:15 local (con buffer).
        startMs: zonedTimeToUtc(MONDAY, '09:30', TZ).getTime(),
        endMs: zonedTimeToUtc(MONDAY, '10:15', TZ).getTime(),
      },
    ];
    const slots = generateSlots({
      date: MONDAY,
      timeZone: TZ,
      windows,
      durationMinutes: 30,
      bufferMinutes: 15,
      busy,
      config: { minLeadMinutes: 0 },
      now: NOW,
    });
    const starts = slots.map((s) => s.startAt);
    // 09:00 ocupa hasta 09:45 -> traslapa; 10:15 ya es libre.
    expect(starts).not.toContain('2027-01-04T15:00:00.000Z');
    expect(starts).not.toContain('2027-01-04T16:00:00.000Z'); // 10:00 local
    expect(starts).toContain('2027-01-04T16:15:00.000Z'); // 10:15 local
  });

  it('vacaciones (bloqueo de todo el día) dejan cero slots', () => {
    const slots = generateSlots({
      date: MONDAY,
      timeZone: TZ,
      windows,
      durationMinutes: 30,
      bufferMinutes: 0,
      busy: [
        {
          startMs: zonedTimeToUtc(MONDAY, '00:00', TZ).getTime(),
          endMs: zonedTimeToUtc('2027-01-05', '00:00', TZ).getTime(),
        },
      ],
      config: { minLeadMinutes: 0 },
      now: NOW,
    });
    expect(slots).toEqual([]);
  });

  it('anticipación mínima configurable', () => {
    // NOW = 08:00 local; con 120 min el primer inicio es 10:00 local.
    const slots = generateSlots({
      date: MONDAY,
      timeZone: TZ,
      windows,
      durationMinutes: 30,
      bufferMinutes: 0,
      config: { minLeadMinutes: 120 },
      now: NOW,
    });
    expect(slots[0]?.startAt).toBe('2027-01-04T16:00:00.000Z');
  });

  it('horizonte máximo y fechas pasadas', () => {
    const base = {
      timeZone: TZ,
      windows,
      durationMinutes: 30,
      bufferMinutes: 0,
      config: { minLeadMinutes: 0, horizonDays: 60 },
      now: NOW,
    };
    expect(generateSlots({ ...base, date: '2027-01-03' })).toEqual([]); // ayer
    expect(generateSlots({ ...base, date: addDays(MONDAY, 60) }).length).toBeGreaterThan(0);
    expect(generateSlots({ ...base, date: addDays(MONDAY, 61) })).toEqual([]);
  });

  it('dos ventanas (mañana/tarde) y paso de doctor de 30 min', () => {
    const slots = generateSlots({
      date: MONDAY,
      timeZone: TZ,
      windows: [
        { startTime: '09:00', endTime: '10:00' },
        { startTime: '16:00', endTime: '17:00' },
      ],
      durationMinutes: 30,
      bufferMinutes: 0,
      stepMinutes: 30,
      config: { minLeadMinutes: 0 },
      now: NOW,
    });
    expect(slots.map((s) => s.startAt)).toEqual([
      '2027-01-04T15:00:00.000Z', // 09:00
      '2027-01-04T15:30:00.000Z', // 09:30
      '2027-01-04T22:00:00.000Z', // 16:00
      '2027-01-04T22:30:00.000Z', // 16:30
    ]);
  });

  it('isBookableStart revalida el inicio exacto', () => {
    const slots = generateSlots({
      date: MONDAY,
      timeZone: TZ,
      windows,
      durationMinutes: 30,
      bufferMinutes: 0,
      config: { minLeadMinutes: 0 },
      now: NOW,
    });
    expect(isBookableStart('2027-01-04T15:00:00.000Z', slots)).toBe(true);
    expect(isBookableStart('2027-01-04T15:07:00.000Z', slots)).toBe(false);
    expect(isBookableStart('basura', slots)).toBe(false);
  });
});

describe('windowsForDoctor (business_hours clínica vs doctor)', () => {
  const rows: BusinessHourRow[] = [
    { clinic_id: 'c1', doctor_id: null, day_of_week: 1, open_time: '09:00', close_time: '14:00' },
    { clinic_id: 'c1', doctor_id: 'd1', day_of_week: 1, open_time: '10:00', close_time: '13:00' },
    { clinic_id: 'c1', doctor_id: null, day_of_week: 2, open_time: '09:00', close_time: '14:00' },
  ];
  it('el horario propio del doctor sustituye al de la clínica', () => {
    expect(windowsForDoctor(rows, 'c1', 'd1', 1)).toEqual([
      { startTime: '10:00', endTime: '13:00' },
    ]);
    expect(windowsForDoctor(rows, 'c1', 'd2', 1)).toEqual([
      { startTime: '09:00', endTime: '14:00' },
    ]);
    expect(windowsForDoctor(rows, 'c1', 'd1', 3)).toEqual([]); // miércoles cerrado
  });
});

describe('folio, token y normalización', () => {
  it('folio legible sin caracteres ambiguos', () => {
    let seed = 0;
    const code = generateAppointmentCode(() => {
      seed = (seed + 0.137) % 1;
      return seed;
    });
    expect(code).toMatch(/^PM-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
  });

  it('hash SHA-256 del manage token (nunca el token en DB)', async () => {
    const hash = await hashToken('token-de-prueba');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(await hashToken('token-de-prueba'));
    expect(hash).not.toBe(await hashToken('otro-token'));
  });

  it('expiración del manage token: 7 días tras el fin de la cita', () => {
    const endsAt = '2027-01-04T15:30:00.000Z';
    expect(manageTokenExpiresAt(endsAt)).toBe('2027-01-11T15:30:00.000Z');
    expect(isManageTokenExpired(endsAt, new Date('2027-01-11T15:29:00.000Z'))).toBe(false);
    expect(isManageTokenExpired(endsAt, new Date('2027-01-12T00:00:00.000Z'))).toBe(true);
  });

  it('teléfono/correo normalizados para upsert', () => {
    expect(normalizePhone('+52 (477) 881-1965')).toBe('4778811965');
    expect(normalizePhone('477 881 1965')).toBe('4778811965');
    expect(normalizeEmail('  Ana@Ejemplo.COM ')).toBe('ana@ejemplo.com');
  });

  it('detecta violación UNIQUE (candado anti-sobreposición)', () => {
    expect(
      isUniqueViolation(new Error('UNIQUE constraint failed: appointment_slots.doctor_id')),
    ).toBe(true);
    expect(isUniqueViolation(new Error('otra cosa'))).toBe(false);
  });
});

describe('planNotificationJobs (confirmación + mañana mismo día + 2h)', () => {
  it('canal both: 3 momentos x 2 canales, sin WhatsApp', () => {
    const jobs = planNotificationJobs('2027-01-06T22:40:00.000Z', 'both', NOW); // 4:40 p. m. local
    expect(jobs).toHaveLength(6);
    expect(new Set(jobs.map((j) => j.channel))).toEqual(new Set(['email', 'messenger']));
    expect(jobs.filter((j) => j.kind === 'reminder_24h')[0]?.scheduledAt).toBe(
      '2027-01-06T15:00:00.000Z', // 9:00 a. m. local del mismo día
    );
    expect(jobs.filter((j) => j.kind === 'reminder_2h')[0]?.scheduledAt).toBe(
      '2027-01-06T20:40:00.000Z',
    );
    expect(jobs.filter((j) => j.kind === 'confirmation')[0]?.scheduledAt).toBe(
      NOW.toISOString(),
    );
  });

  it('reserva cercana: se omiten recordatorios ya vencidos', () => {
    // Cita en 3 h: el de la mañana ya no aplica, el de 2 h sigue vigente.
    const jobs = planNotificationJobs('2027-01-04T17:00:00.000Z', 'email', NOW);
    expect(jobs.map((j) => j.kind)).toEqual(['confirmation', 'reminder_2h']);
  });

  it('reagendar usa plantilla de cambio de horario', () => {
    const jobs = planNotificationJobs('2027-01-06T22:40:00.000Z', 'messenger', NOW, 'rescheduled');
    expect(jobs[0]).toMatchObject({
      templateKey: 'appointment_rescheduled',
      kind: 'rescheduled',
      channel: 'messenger',
    });
  });
});

/* ------------------------------------------------------------------ */
/* REVIEW-3 #1 + horario real: rejilla atómica de 5 min                */
/* ------------------------------------------------------------------ */

describe('REVIEW-3 #1: rejilla global de 5 min y horario real 16:40-20:40', () => {
  it('chequeo 40 min lun-vie 16:40-20:40 genera exactamente 6 lugares', () => {
    const slots = generateSlots({
      date: MONDAY,
      timeZone: TZ,
      windows: [{ startTime: '16:40', endTime: '20:40' }],
      durationMinutes: 40,
      bufferMinutes: 0,
      // Paso = slot_minutes del doctor (40, seed real) o, si quedara
      // en 15, duración+buffers (candidateStepMinutes): ambos dan 40.
      stepMinutes: candidateStepMinutes(40, 40, 0, 0),
      config: { minLeadMinutes: 0 },
      now: NOW,
    });
    expect(slots.map((s) => s.startAt)).toEqual([
      '2027-01-04T22:40:00.000Z', // 16:40 local
      '2027-01-04T23:20:00.000Z', // 17:20
      '2027-01-05T00:00:00.000Z', // 18:00
      '2027-01-05T00:40:00.000Z', // 18:40
      '2027-01-05T01:20:00.000Z', // 19:20
      '2027-01-05T02:00:00.000Z', // 20:00 (última cita, termina 20:40)
    ]);
    expect(slots).toHaveLength(6);
    expect(slots.at(-1)?.endAt).toBe('2027-01-05T02:40:00.000Z');
    expect(candidateStepMinutes(15, 40, 0, 0)).toBe(40);
    expect(candidateStepMinutes(15, 30, 0, 15)).toBe(45);
    expect(candidateStepMinutes(60, 30)).toBe(60);
  });

  it('open_time no alineado se redondea al siguiente punto de la rejilla de 5', () => {
    const slots = generateSlots({
      date: MONDAY,
      timeZone: TZ,
      windows: [{ startTime: '16:42', endTime: '20:40' }],
      durationMinutes: 40,
      bufferMinutes: 0,
      stepMinutes: 40,
      config: { minLeadMinutes: 0 },
      now: NOW,
    });
    expect(slots[0]?.startAt).toBe('2027-01-04T22:45:00.000Z'); // 16:45 local
    for (const slot of slots) {
      expect(isGridAlignedMs(new Date(slot.startAt).getTime())).toBe(true);
    }
    expect(alignUpToGridMs(zonedTimeToUtc(MONDAY, '16:42', TZ).getTime())).toBe(
      zonedTimeToUtc(MONDAY, '16:45', TZ).getTime(),
    );
  });

  it('paso del doctor se normaliza a múltiplo de 5 (40 y 20 se respetan, 7 -> 10)', () => {
    expect(normalizeStepMinutes(40)).toBe(40);
    expect(normalizeStepMinutes(20)).toBe(20);
    expect(normalizeStepMinutes(7)).toBe(10);
    expect(normalizeStepMinutes(undefined)).toBe(15);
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
    // Paso 20 ya cae en la rejilla de 5: candidatos :00/:20/:40…
    expect(slots.map((s) => s.startAt)).toContain('2027-01-04T15:20:00.000Z');
    for (const slot of slots) {
      expect(isGridAlignedMs(new Date(slot.startAt).getTime())).toBe(true);
    }
  });

  it('dos ventanas desfasadas no intercalan rejillas: todo inicio es múltiplo de 5', () => {
    const slots = generateSlots({
      date: MONDAY,
      timeZone: TZ,
      windows: [
        { startTime: '16:40', endTime: '20:40' },
        { startTime: '16:42', endTime: '20:40' },
      ],
      durationMinutes: 40,
      bufferMinutes: 0,
      stepMinutes: 40,
      config: { minLeadMinutes: 0 },
      now: NOW,
    });
    const starts = slots.map((s) => s.startAt);
    expect(new Set(starts).size).toBe(starts.length); // sin duplicados
    for (const startAt of starts) {
      expect(isGridAlignedMs(new Date(startAt).getTime())).toBe(true);
    }
  });

  it('anti-sobreposición: ocupaciones traslapadas siempre comparten celda de 5', () => {
    const start1640 = zonedTimeToUtc(MONDAY, '16:40', TZ).getTime();
    // Chequeo 16:40-17:20 = 8 celdas atómicas.
    const a = slotStartsFor(start1640, 40, 0, 40);
    expect(a).toHaveLength(8);
    expect(a[0]).toBe(start1640);
    expect(a.at(-1)).toBe(start1640 + 35 * 60_000);
    // Otra cita 17:00-17:40 traslapa y comparte celdas: el UNIQUE frena.
    const b = slotStartsFor(start1640 + 20 * 60_000, 40, 0, 15);
    expect(a.filter((s) => b.includes(s)).length).toBeGreaterThan(0);
    // Incluso con inicio fuera de rejilla (16:42) se cubre desde 16:40.
    const c = slotStartsFor(start1640 + 2 * 60_000, 40, 0, 15);
    expect(c[0]).toBe(start1640);
    expect(a.filter((s) => c.includes(s)).length).toBeGreaterThan(0);
    // La siguiente cita pegada (17:20) NO comparte celda: puede reservar.
    const d = slotStartsFor(start1640 + 40 * 60_000, 40, 0, 40);
    expect(a.filter((s) => d.includes(s))).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* REVIEW-3 #2/#5: payload sin token e idempotencia con generación     */
/* ------------------------------------------------------------------ */

describe('REVIEW-3 #2/#5: payload sin manage token, idempotencia A-B-A', () => {
  it('sanitizeNotificationPayload quita toda clave de token/enlace personal', () => {
    const clean = sanitizeNotificationPayload({
      appointmentId: 'appt-1',
      appointmentCode: 'PM-ABC123',
      code: 'PM-ABC123',
      managePath: '/manage/secreto',
      manage_path: '/manage/secreto',
      manageUrl: 'https://x/manage/secreto',
      manage_url: 'https://x/manage/secreto',
      manageToken: 'secreto',
      manage_token: 'secreto',
    });
    expect(clean).toEqual({
      appointmentId: 'appt-1',
      appointmentCode: 'PM-ABC123',
      code: 'PM-ABC123',
    });
    expect(JSON.stringify(clean)).not.toContain('secreto');
  });

  it('la generación distingue claves A-B-A y es determinista dentro de la operación', () => {
    const job = planNotificationJobs('2027-01-06T15:00:00.000Z', 'email', NOW)[1];
    const original = notificationIdempotencyKey('appt-1', job, 'gen-original');
    const backAgain = notificationIdempotencyKey('appt-1', job, 'gen-reagendado');
    expect(original).not.toBe(backAgain);
    expect(notificationIdempotencyKey('appt-1', job, 'gen-original')).toBe(original);
  });
});

/* ------------------------------------------------------------------ */
/* Auditoría booking: metadata sin PII/secretos (allowlist estricta)   */
/* ------------------------------------------------------------------ */

describe('sanitizeBookingAuditMetadata: allowlist sin PII ni secretos', () => {
  it('conserva solo las claves seguras de booking con forma válida', () => {
    expect(
      sanitizeBookingAuditMetadata({
        code: 'PM-ABC123',
        startsAt: '2027-01-04T22:40:00.000Z',
        doctorId: 'doctor-1',
        serviceId: 'service-1',
        via: 'patient_link',
        from: '2027-01-04T23:20:00.000Z',
        to: '2027-01-05T00:00:00.000Z',
        preferredDate: '2027-01-05',
      }),
    ).toEqual({
      code: 'PM-ABC123',
      startsAt: '2027-01-04T22:40:00.000Z',
      doctorId: 'doctor-1',
      serviceId: 'service-1',
      via: 'patient_link',
      from: '2027-01-04T23:20:00.000Z',
      to: '2027-01-05T00:00:00.000Z',
      preferredDate: '2027-01-05',
    });
    expect(sanitizeBookingAuditMetadata({ preferredDate: null })).toEqual({
      preferredDate: null,
    });
  });

  it('descarta correo, teléfono, PSID, nombres, notas, secretos y manage* (también anidados)', () => {
    const clean = sanitizeBookingAuditMetadata({
      code: 'PM-ABC123',
      email: 'ana@ejemplo.com',
      patientEmail: 'ana@ejemplo.com',
      email_hash: 'a'.repeat(64),
      phone: '4771112233',
      telefono: '4771112233',
      whatsapp: '4771112233',
      messengerPsid: 'psid-secreto',
      psid: 'psid-secreto',
      fullName: 'Ana Existente',
      patient_name: 'Ana Existente',
      nombre: 'Ana Existente',
      doctorName: 'Dra. Ejemplo',
      notes: 'nota clínica privada',
      manageToken: 'token-secreto',
      manage_token: 'token-secreto',
      manageUrl: 'https://ejemplo.test/manage/token-secreto',
      'Manage-Url': 'https://ejemplo.test/manage/token-secreto',
      token: 'token-secreto',
      secret: 'secreto',
      password: 'secreto',
      apiKey: 'secreto',
      authorization: 'Bearer secreto',
      nested: { email: 'ana@ejemplo.com', manageToken: 'token-secreto' },
      lista: [{ phone: '4771112233' }, 'ana@ejemplo.com'],
    });
    expect(clean).toEqual({ code: 'PM-ABC123' });
    const json = JSON.stringify(clean);
    for (const leaked of [
      'ana@ejemplo.com',
      '4771112233',
      'psid-secreto',
      'Ana Existente',
      'token-secreto',
      '/manage/',
      'secreto',
    ]) {
      expect(json).not.toContain(leaked);
    }
  });

  it('un valor con PII bajo una clave segura tampoco pasa el validador de forma', () => {
    expect(
      sanitizeBookingAuditMetadata({
        code: 'ana@ejemplo.com',
        doctorId: '4771112233', // teléfono pelado, no id opaco
        serviceId: 'Ana Existente', // nombre con espacios
        startsAt: 'Ana Existente',
        from: '/manage/token-secreto',
        to: '2027-01-05', // fecha sin hora no es ISO de cita
        via: 'manage_token', // la vía ya no se nombra así
        preferredDate: '4771112233',
      }),
    ).toEqual({});
    // Ni el hash del manage token como "id".
    expect(sanitizeBookingAuditMetadata({ doctorId: 'b'.repeat(64) })).toEqual({});
    expect(sanitizeBookingAuditMetadata({ via: 'https://x/manage/secreto' })).toEqual({});
  });

  it('no muta el original y un objeto circular no truena', () => {
    const metadata: Record<string, unknown> = { code: 'PM-ABC123', email: 'ana@ejemplo.com' };
    metadata.self = metadata;
    expect(sanitizeBookingAuditMetadata(metadata)).toEqual({ code: 'PM-ABC123' });
    expect(metadata.email).toBe('ana@ejemplo.com');
    expect(() => JSON.stringify(sanitizeBookingAuditMetadata(metadata))).not.toThrow();
  });
});

/* ------------------------------------------------------------------ */
/* Fake D1 mínimo para probar statements sin DB real                   */
/* ------------------------------------------------------------------ */

interface CapturedStatement {
  sql: string;
  binds: unknown[];
}

class FakeStatement implements CapturedStatement {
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
    return (this.db.firstHandler?.(this.sql, this.binds) ?? null) as T | null;
  }
  async all<T>(): Promise<{ results: T[] }> {
    return { results: (this.db.allHandler?.(this.sql, this.binds) ?? []) as T[] };
  }
  async run(): Promise<{ meta: { changes: number } }> {
    this.db.runs.push(this);
    return { meta: { changes: 1 } };
  }
}

class FakeDb {
  runs: CapturedStatement[] = [];
  batchStatements: CapturedStatement[] = [];
  /** Todos los batch intentados (para reintentos por colisión). */
  allBatches: CapturedStatement[][] = [];
  /** changes del primer statement del batch (la guarda). */
  batchFirstChanges = 1;
  /** changes por statement; si viene, manda sobre batchFirstChanges. */
  batchChanges: number[] | null = null;
  /** Puede lanzar (UNIQUE simulado) según el número de batch. */
  batchHandler:
    | ((statements: CapturedStatement[], call: number) => void)
    | null = null;
  firstHandler: ((sql: string, binds: unknown[]) => unknown) | null = null;
  allHandler: ((sql: string, binds: unknown[]) => unknown[]) | null = null;
  prepare(sql: string): FakeStatement {
    return new FakeStatement(this, sql);
  }
  async batch(statements: FakeStatement[]): Promise<{ meta: { changes: number } }[]> {
    this.batchStatements = statements;
    this.allBatches.push(statements);
    this.batchHandler?.(statements, this.allBatches.length);
    return statements.map((_, i) => ({
      meta: {
        changes: this.batchChanges
          ? (this.batchChanges[i] ?? 1)
          : i === 0
            ? this.batchFirstChanges
            : 1,
      },
    }));
  }
  asD1(): D1Database {
    return this as unknown as D1Database;
  }
}

const TENANT = {
  id: 'tenant-1',
  slug: 'demo',
  name: 'Ginecología Integral, GTO',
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

/** Handlers de disponibilidad real: lun 16:40-20:40, doctor paso 40. */
function wireAvailability(db: FakeDb): void {
  db.allHandler = (sql) => {
    if (sql.includes('FROM doctors')) return [{ id: 'doctor-1', slot_minutes: 40 }];
    if (sql.includes('FROM business_hours')) {
      return [
        {
          clinic_id: 'clinic-1',
          doctor_id: null,
          day_of_week: 1,
          open_time: '16:40',
          close_time: '20:40',
        },
      ];
    }
    return []; // bloqueos, slots ocupados, externos
  };
}

describe('REVIEW-3 #2/#3: crear cita no persiste token ni sobrescribe paciente', () => {
  it('payload solo con appointmentId+folio; paciente existente intacto; 8 celdas de 5', async () => {
    const db = new FakeDb();
    wireAvailability(db);
    const existingPatient = {
      id: 'patient-1',
      full_name: 'Ana Existente',
      phone: '4771112233',
      email: 'ana@ejemplo.com',
      messenger_psid: null,
    };
    db.firstHandler = (sql) => {
      if (sql.includes('FROM tenants')) return TENANT;
      if (sql.includes('FROM services')) return SERVICE;
      if (sql.includes('FROM clinics')) return { id: 'clinic-1' };
      if (sql.includes('FROM doctors')) return { id: 'doctor-1', clinic_id: 'clinic-1' };
      if (sql.includes('FROM settings')) {
        return { value: JSON.stringify({ minLeadMinutes: 0, slotMinutes: 15 }) };
      }
      if (sql.includes('FROM patients') && sql.includes('email = ?')) return existingPatient;
      if (sql.includes('FROM patients')) return null; // teléfono aportado: de nadie
      return null;
    };

    const created = await createAppointment(
      db.asD1(),
      {
        tenantSlug: 'demo',
        serviceId: 'service-1',
        clinicId: 'clinic-1',
        doctorId: 'doctor-1',
        startAt: '2027-01-04T22:40:00.000Z', // 16:40 local
        // Formulario con OTRO nombre y OTRO teléfono, mismo correo:
        patient: { fullName: 'Nombre Ajeno', phone: '4779998877', email: 'ANA@ejemplo.com' },
        notifyChannel: 'email',
        consent: true,
      },
      { now: NOW },
    );
    expect(created.manageToken.length).toBeGreaterThan(20);

    // Ningún bind del batch contiene el token en claro.
    const allBinds = db.batchStatements.flatMap((st) => st.binds.map(String));
    expect(allBinds.join('|')).not.toContain(created.manageToken);
    expect(allBinds.join('|')).not.toContain('/manage/');

    // Sin UPDATE a patients: contacto existente no se sobrescribe ni
    // se rellena (ya tenía teléfono y correo).
    expect(db.batchStatements.some((st) => st.sql.includes('UPDATE patients'))).toBe(false);
    expect(db.runs.some((st) => st.sql.includes('UPDATE patients'))).toBe(false);

    // Jobs: payload con appointmentId+folio, sin claves manage*;
    // destinatario y nombre son los del paciente EXISTENTE.
    const jobStmts = db.batchStatements.filter((st) =>
      st.sql.includes('INSERT INTO notification_jobs'),
    );
    expect(jobStmts.length).toBeGreaterThan(0);
    for (const st of jobStmts) {
      const payload = JSON.parse(String(st.binds[7])) as Record<string, unknown>;
      expect(payload.appointmentId).toBe(created.appointment.id);
      expect(payload.code).toBe(created.appointment.code);
      expect(payload.patient_name).toBe('Ana Existente');
      for (const key of Object.keys(payload)) {
        expect(key.toLowerCase()).not.toContain('manage');
      }
      expect(st.binds[6]).toBe('ana@ejemplo.com'); // recipient
    }

    // Celdas atómicas: 8 slots de 5 min, 16:40…17:15 local.
    const slotStmts = db.batchStatements.filter((st) =>
      st.sql.includes('INSERT INTO appointment_slots'),
    );
    expect(slotStmts).toHaveLength(8);
    expect(slotStmts[0].binds[5]).toBe('2027-01-04T22:40:00.000Z');
    expect(slotStmts[0].binds[6]).toBe('2027-01-04T22:45:00.000Z'); // slot_end +5
    expect(slotStmts.at(-1)?.binds[5]).toBe('2027-01-04T23:15:00.000Z');

    // Auditoría en el mismo batch atómico, metadata allowlist sin
    // PII: ni correo/teléfono/nombre (existente o del formulario)
    // ni token/manage en claro.
    const auditStmts = db.batchStatements.filter((st) =>
      st.sql.includes('INSERT INTO audit_logs'),
    );
    expect(auditStmts).toHaveLength(1);
    expect(auditStmts[0].binds[3]).toBe('appointment.create');
    const metadataJson = String(auditStmts[0].binds[6]);
    expect(JSON.parse(metadataJson)).toEqual({
      code: created.appointment.code,
      startsAt: '2027-01-04T22:40:00.000Z',
      doctorId: 'doctor-1',
      serviceId: 'service-1',
    });
    for (const leaked of [
      'ana@ejemplo.com',
      '4771112233',
      '4779998877',
      'Ana Existente',
      'Nombre Ajeno',
      created.manageToken,
      '/manage/',
    ]) {
      expect(metadataJson).not.toContain(leaked);
    }
  });
});

describe('REVIEW-3 #3: resolvePatientForBooking nunca sobrescribe contacto', () => {
  const existing = {
    id: 'patient-1',
    full_name: 'Ana Existente',
    phone: '4771112233',
    email: null,
    messenger_psid: null,
  };

  it('plan puro: solo rellena vacíos y no fusiona datos de otra fila', () => {
    const plan = planPatientContactFill(
      existing,
      { phone: '4779998877', email: 'nuevo@ejemplo.com' },
      { phoneTakenByOther: false, emailTakenByOther: true },
    );
    expect(plan.phoneToFill).toBeNull(); // ya tenía teléfono
    expect(plan.emailToFill).toBeNull(); // correo de otra paciente
    expect(plan.effective).toMatchObject({
      full_name: 'Ana Existente',
      phone: '4771112233',
      email: null,
    });
  });

  it('rellena correo vacío dentro del batch (statement condicionado), sin tocar nombre/teléfono', async () => {
    const db = new FakeDb();
    db.firstHandler = (sql) => {
      if (sql.includes('email = ?')) return null; // correo libre
      if (sql.includes('phone = ?')) return existing;
      return null;
    };
    const resolved = await resolvePatientForBooking(
      db.asD1(),
      'tenant-1',
      { fullName: 'Nombre Ajeno', phone: '477 111 2233', email: 'ana@ejemplo.com' },
      'email',
      NOW.toISOString(),
    );
    expect(resolved.patient).toMatchObject({
      full_name: 'Ana Existente',
      phone: '4771112233',
      email: 'ana@ejemplo.com',
    });
    expect(resolved.fillStatement).not.toBeNull();
    const fill = resolved.fillStatement as unknown as CapturedStatement;
    expect(fill.sql).toContain('UPDATE patients');
    expect(fill.sql).toContain("email IS NULL OR email = ''");
    expect(fill.sql).toContain('NOT EXISTS');
    expect(fill.sql).not.toContain('full_name =');
    expect(fill.sql).not.toContain('preferred_channel');
    // Nada se ejecutó aún: el relleno va en el batch del caller.
    expect(db.runs).toHaveLength(0);
  });

  it('correo aportado de otra fila: no rellena, no fusiona, no truena', async () => {
    const db = new FakeDb();
    db.firstHandler = (sql) => {
      if (sql.includes('email = ?')) {
        return { ...existing, id: 'patient-2', email: 'otra@ejemplo.com' };
      }
      if (sql.includes('phone = ?')) return existing;
      return null;
    };
    // Ojo: buscar por correo encuentra primero a patient-2; el camino
    // de conflicto se prueba con planPatientContactFill arriba. Aquí
    // se verifica que ni así se sobrescribe a la fila encontrada.
    const resolved = await resolvePatientForBooking(
      db.asD1(),
      'tenant-1',
      { fullName: 'Nombre Ajeno', phone: '4779998877', email: 'otra@ejemplo.com' },
      'email',
      NOW.toISOString(),
    );
    expect(resolved.patient.full_name).toBe('Ana Existente');
    expect(resolved.patient.phone).toBe('4771112233');
    expect(resolved.fillStatement).toBeNull();
  });

  it('paciente nuevo: teléfono sin dígitos se guarda null, nunca cadena vacía', async () => {
    const db = new FakeDb();
    db.firstHandler = () => null;
    const resolved = await resolvePatientForBooking(
      db.asD1(),
      'tenant-1',
      { fullName: 'Paciente Nueva', phone: '-------', email: 'Nueva@Ejemplo.com' },
      'email',
      NOW.toISOString(),
    );
    expect(resolved.patient.phone).toBeNull();
    expect(resolved.patient.email).toBe('nueva@ejemplo.com');
    // El INSERT va preparado para el batch del caller, NO ejecutado:
    // si la reserva truena no queda paciente huérfana.
    expect(db.runs).toEqual([]);
    const insert = resolved.insertStatement as unknown as CapturedStatement;
    expect(insert.sql).toContain('INSERT INTO patients');
    expect(insert.binds).toContain(null);
    expect(insert.binds).not.toContain('');
  });
});

/* ------------------------------------------------------------------ */
/* REVIEW-3 #4/#5: guardas de estado e idempotencia al reagendar       */
/* ------------------------------------------------------------------ */

const MANAGE_TOKEN = 'token-de-prueba-suficientemente-largo';
const APPOINTMENT_ROW = {
  id: 'appt-1',
  tenant_id: 'tenant-1',
  clinic_id: 'clinic-1',
  doctor_id: 'doctor-1',
  service_id: 'service-1',
  patient_id: 'patient-1',
  code: 'PM-ABC123',
  starts_at: '2027-01-04T23:20:00.000Z', // 17:20 local
  ends_at: '2027-01-05T00:00:00.000Z',
  status: 'reserved',
  notify_channel: 'email',
  google_event_id: null,
  price_cents: 120000,
  currency: 'MXN',
  created_at: NOW.toISOString(),
  updated_at: NOW.toISOString(),
};

function wireManage(db: FakeDb): void {
  wireAvailability(db);
  db.firstHandler = (sql) => {
    if (sql.includes('manage_token_hash')) return APPOINTMENT_ROW;
    if (sql.includes('FROM tenants')) return TENANT;
    if (sql.includes('FROM services')) return SERVICE;
    if (sql.includes('FROM settings')) {
      return { value: JSON.stringify({ minLeadMinutes: 0 }) };
    }
    if (sql.includes('FROM patients')) {
      return {
        id: 'patient-1',
        full_name: 'Ana Existente',
        phone: '4771112233',
        email: 'ana@ejemplo.com',
        messenger_psid: null,
      };
    }
    return null;
  };
}

describe('REVIEW-3 #4: guarda de estado en cancelar/reagendar', () => {
  it('cancelar: UPDATE con estado+starts_at y secundarios condicionados; si pierde, 409', async () => {
    const db = new FakeDb();
    wireManage(db);
    db.batchFirstChanges = 0; // otra operación ganó la carrera
    await expect(
      cancelByManageToken(db.asD1(), MANAGE_TOKEN, { now: NOW }),
    ).rejects.toMatchObject({ status: 409, code: 'appointment_changed' });
    const [first, ...rest] = db.batchStatements;
    expect(first.sql).toContain("status IN ('pending', 'reserved', 'confirmed', 'waiting')");
    expect(first.sql).toContain('starts_at = ?');
    for (const st of rest) expect(st.sql).toContain('EXISTS (SELECT 1 FROM appointments');
  });

  it('cancelar ganando la guarda funciona y el payload no lleva token', async () => {
    const db = new FakeDb();
    wireManage(db);
    const result = await cancelByManageToken(db.asD1(), MANAGE_TOKEN, { now: NOW });
    expect(result).toEqual({ ok: true, code: 'PM-ABC123' });
    const allBinds = db.batchStatements.flatMap((st) => st.binds.map(String));
    expect(allBinds.join('|')).not.toContain(MANAGE_TOKEN);
    // Auditoría condicionada a la guarda, metadata sin PII/manage:
    // via es enum 'patient_link', jamás 'manage_token' ni el token.
    const auditStmt = db.batchStatements.find((st) =>
      st.sql.includes('INSERT INTO audit_logs'),
    );
    expect(auditStmt?.sql).toContain('EXISTS (SELECT 1 FROM appointments');
    const metadataJson = String(auditStmt?.binds[6]);
    expect(JSON.parse(metadataJson)).toEqual({ code: 'PM-ABC123', via: 'patient_link' });
    expect(metadataJson).not.toContain('manage');
    expect(metadataJson).not.toContain('ana@ejemplo.com');
    expect(metadataJson).not.toContain('4771112233');
    expect(metadataJson).not.toContain('Ana Existente');
  });

  it('reagendar A-B-A: claves de jobs distintas por generación y payload sin token', async () => {
    const keysPerRun: string[][] = [];
    for (let run = 0; run < 2; run++) {
      const db = new FakeDb();
      wireManage(db);
      // Mismo destino (18:00 local) y mismo "ahora" en ambas corridas:
      // sin generación, los recordatorios repetirían idempotency_key.
      const result = await rescheduleByManageToken(
        db.asD1(),
        MANAGE_TOKEN,
        '2027-01-05T00:00:00.000Z',
        { now: NOW },
      );
      expect(result.appointment.startAt).toBe('2027-01-05T00:00:00.000Z');
      const [first, ...rest] = db.batchStatements;
      expect(first.sql).toContain("status IN ('pending', 'reserved', 'confirmed', 'waiting')");
      expect(first.sql).toContain('starts_at = ?');
      for (const st of rest) expect(st.sql).toContain('EXISTS (SELECT 1 FROM appointments');
      const allBinds = db.batchStatements.flatMap((st) => st.binds.map(String));
      expect(allBinds.join('|')).not.toContain(MANAGE_TOKEN);
      expect(allBinds.join('|')).not.toContain('/manage/');
      keysPerRun.push(
        db.batchStatements
          .filter((st) => st.sql.includes('INSERT INTO notification_jobs'))
          .map((st) => String(st.binds[10])),
      );
    }
    expect(keysPerRun[0].length).toBeGreaterThan(0);
    for (const key of keysPerRun[0]) expect(keysPerRun[1]).not.toContain(key);
  });

  it('reagendar perdiendo la guarda (cita cancelada en carrera) responde 409', async () => {
    const db = new FakeDb();
    wireManage(db);
    db.batchFirstChanges = 0;
    await expect(
      rescheduleByManageToken(db.asD1(), MANAGE_TOKEN, '2027-01-05T00:00:00.000Z', {
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(BookingError);
  });
});

/* ------------------------------------------------------------------ */
/* Ocupado externo Google 30+10: empalme real, no igualdad de inicio  */
/* ------------------------------------------------------------------ */

describe('external_busy_slots (Google) bloquea por empalme real 30+10', () => {
  // Chequeo de plataforma: 40 min, ventana 16:40-20:40 (wireAvailability),
  // candidatos 16:40/17:20/18:00/18:40/19:20/20:00 local.
  const ALL_STARTS = [
    '2027-01-04T22:40:00.000Z', // 16:40 local
    '2027-01-04T23:20:00.000Z', // 17:20
    '2027-01-05T00:00:00.000Z', // 18:00
    '2027-01-05T00:40:00.000Z', // 18:40
    '2027-01-05T01:20:00.000Z', // 19:20
    '2027-01-05T02:00:00.000Z', // 20:00
  ];

  interface ExternalRow {
    doctor_id: string;
    starts_at: string;
    ends_at: string;
  }

  /** Fila external_busy_slots desde horas locales (sin nombres reales). */
  function external(startLocal: string, endLocal: string, doctorId = 'doctor-1'): ExternalRow {
    return {
      doctor_id: doctorId,
      starts_at: zonedTimeToUtc(MONDAY, startLocal, TZ).toISOString(),
      ends_at: zonedTimeToUtc(MONDAY, endLocal, TZ).toISOString(),
    };
  }

  async function availabilityWithExternal(externalRows: ExternalRow[]) {
    const db = new FakeDb();
    wireAvailability(db);
    const baseAll = db.allHandler;
    let externalSql = '';
    let externalBinds: unknown[] = [];
    db.allHandler = (sql, binds) => {
      if (sql.includes('FROM external_busy_slots')) {
        externalSql = sql;
        externalBinds = binds;
        return externalRows;
      }
      return baseAll?.(sql, binds) ?? [];
    };
    const [doctor] = await getAvailability(db.asD1(), {
      tenantId: 'tenant-1',
      clinicId: 'clinic-1',
      doctorId: 'doctor-1',
      date: MONDAY,
      durationMinutes: 40,
      bufferMinutes: 0,
      config: { minLeadMinutes: 0 },
      timeZone: TZ,
      now: NOW,
    });
    return {
      starts: doctor.slots.map((s) => s.startAt),
      externalSql,
      externalBinds,
    };
  }

  it('sin ocupados externos salen los 6 candidatos del chequeo de 40', async () => {
    const { starts } = await availabilityWithExternal([]);
    expect(starts).toEqual(ALL_STARTS);
  });

  it('cita externa de 30 min 16:40-17:10 bloquea 16:40 pero no 17:20', async () => {
    // Calendario real: 30 min de cita + 10 de separación; la siguiente
    // cita real empieza 17:20, justo donde empieza el candidato libre.
    const { starts } = await availabilityWithExternal([external('16:40', '17:10')]);
    expect(starts).toEqual(ALL_STARTS.slice(1));
    expect(starts).not.toContain(ALL_STARTS[0]); // 16:40-17:20 se empalma
    expect(starts).toContain(ALL_STARTS[1]); // 17:20 ya no se empalma
  });

  it('cadena 30+10 (16:40-17:10 y 17:20-17:50) bloquea 16:40 y 17:20', async () => {
    const { starts } = await availabilityWithExternal([
      external('16:40', '17:10'),
      external('17:20', '17:50'),
    ]);
    expect(starts).toEqual(ALL_STARTS.slice(2)); // libre desde 18:00
  });

  it('ocupado parcial 17:00-17:30 bloquea 16:40 y 17:20 aunque no coincida el inicio', async () => {
    const { starts } = await availabilityWithExternal([external('17:00', '17:30')]);
    expect(starts).toEqual(ALL_STARTS.slice(2));
    expect(starts).not.toContain(ALL_STARTS[0]); // 16:40-17:20 toca 17:00-17:20
    expect(starts).not.toContain(ALL_STARTS[1]); // 17:20-18:00 toca 17:20-17:30
  });

  it('ocupado que termina justo al inicio del candidato no bloquea', async () => {
    // Termina 16:40, justo cuando abre la ventana: los 6 quedan libres.
    const before = await availabilityWithExternal([external('16:00', '16:40')]);
    expect(before.starts).toEqual(ALL_STARTS);
    // Ocupado de 40 min 16:40-17:20: bloquea 16:40, pero termina justo
    // al inicio del candidato 17:20 y ese queda libre.
    const exact = await availabilityWithExternal([external('16:40', '17:20')]);
    expect(exact.starts).toEqual(ALL_STARTS.slice(1));
    // Simétrico: ocupado que empieza justo cuando termina el candidato
    // 16:40-17:20 (empieza 17:20) no lo bloquea; bloquea el de 17:20.
    const after = await availabilityWithExternal([external('17:20', '17:50')]);
    expect(after.starts).toEqual([ALL_STARTS[0], ...ALL_STARTS.slice(2)]);
  });

  it('ocupado externo de otro doctor no bloquea a este doctor', async () => {
    const { starts } = await availabilityWithExternal([
      external('16:40', '17:10', 'doctor-2'),
    ]);
    expect(starts).toEqual(ALL_STARTS);
  });

  it('la consulta D1 trae ocupados por empalme con el día, no por inicio exacto', async () => {
    const { externalSql, externalBinds } = await availabilityWithExternal([
      external('17:00', '17:30'),
    ]);
    expect(externalSql).toContain('starts_at < ?');
    expect(externalSql).toContain('ends_at > ?');
    expect(externalSql).not.toContain('starts_at = ?');
    // Binds: tenant, fin del día local e inicio del día local (UTC).
    expect(externalBinds).toEqual([
      'tenant-1',
      '2027-01-05T06:00:00.000Z',
      '2027-01-04T06:00:00.000Z',
    ]);
  });
});

/* ------------------------------------------------------------------ */
/* Cierre: identidad por correo, waitlist idempotente, clínica doctor */
/* ------------------------------------------------------------------ */

describe('cierre booking: identidad, waitlist y disponibilidad por clínica', () => {
  it('correo nuevo + teléfono de otra fila con otro correo = paciente nueva, no la dueña del teléfono', async () => {
    const db = new FakeDb();
    db.firstHandler = (sql) => {
      if (sql.includes('email = ?')) return null; // correo aportado no existe
      if (sql.includes('phone = ?')) {
        return {
          id: 'patient-1',
          full_name: 'Ana Existente',
          phone: '4771112233',
          email: 'ana@ejemplo.com',
          messenger_psid: null,
        };
      }
      return null;
    };
    const resolved = await resolvePatientForBooking(
      db.asD1(),
      'tenant-1',
      { fullName: 'Beatriz Nueva', phone: '477 111 2233', email: 'bea@ejemplo.com' },
      'email',
      NOW.toISOString(),
    );
    // No hereda id/nombre/correo ajenos: los avisos van a su correo.
    expect(resolved.patient.id).not.toBe('patient-1');
    expect(resolved.patient).toMatchObject({
      full_name: 'Beatriz Nueva',
      phone: '4771112233',
      email: 'bea@ejemplo.com',
    });
    // INSERT preparado para el batch, aún sin ejecutar (sin huérfana).
    expect(db.runs).toEqual([]);
    expect(
      (resolved.insertStatement as unknown as CapturedStatement).sql,
    ).toContain('INSERT INTO patients');
    expect(resolved.fillStatement).toBeNull();
  });

  it('waitlist: reintento idéntico devuelve la fila en espera sin duplicar ni re-consentir', async () => {
    const db = new FakeDb();
    db.firstHandler = (sql) => {
      if (sql.includes('FROM tenants')) return TENANT;
      if (sql.includes('FROM patients')) {
        return {
          id: 'patient-1',
          full_name: 'Ana Existente',
          phone: '4771112233',
          email: 'ana@ejemplo.com',
          messenger_psid: null,
        };
      }
      if (sql.includes('FROM waitlist')) return { id: 'waitlist-1' };
      return null;
    };
    const result = await addToWaitlist(
      db.asD1(),
      {
        tenantSlug: 'demo',
        patient: { fullName: 'Ana Existente', phone: '4771112233', email: 'ana@ejemplo.com' },
        preferredDate: '2027-01-05',
        preferredTime: '16:40',
        notifyChannel: 'email',
        consent: true,
      },
      { now: NOW },
    );
    expect(result).toEqual({ id: 'waitlist-1', status: 'waiting' });
    expect(db.batchStatements).toEqual([]); // sin INSERT ni consents nuevos
  });

  it('waitlist nueva: auditoría entity_type waitlist y metadata solo preferredDate, sin PII', async () => {
    const db = new FakeDb();
    db.firstHandler = (sql) => {
      if (sql.includes('FROM tenants')) return TENANT;
      if (sql.includes('FROM patients')) {
        return {
          id: 'patient-1',
          full_name: 'Ana Existente',
          phone: '4771112233',
          email: 'ana@ejemplo.com',
          messenger_psid: 'psid-secreto',
        };
      }
      return null; // sin duplicado en waitlist
    };
    const result = await addToWaitlist(
      db.asD1(),
      {
        tenantSlug: 'demo',
        patient: { fullName: 'Ana Existente', phone: '4771112233', email: 'ana@ejemplo.com' },
        preferredDate: '2027-01-05',
        notifyChannel: 'email',
        consent: true,
      },
      { now: NOW },
    );
    expect(result.status).toBe('waiting');
    const auditStmt = db.batchStatements.find((st) =>
      st.sql.includes('INSERT INTO audit_logs'),
    );
    expect(auditStmt?.binds[3]).toBe('waitlist.create');
    expect(auditStmt?.binds[4]).toBe('waitlist');
    expect(auditStmt?.binds[5]).toBe(result.id);
    const metadataJson = String(auditStmt?.binds[6]);
    expect(JSON.parse(metadataJson)).toEqual({ preferredDate: '2027-01-05' });
    for (const leaked of ['ana@ejemplo.com', '4771112233', 'Ana Existente', 'psid-secreto']) {
      expect(metadataJson).not.toContain(leaked);
    }
  });

  it('waitlist: canal correo sin correo válido se rechaza (email_required)', async () => {
    const db = new FakeDb();
    db.firstHandler = (sql) => (sql.includes('FROM tenants') ? TENANT : null);
    await expect(
      addToWaitlist(
        db.asD1(),
        {
          tenantSlug: 'demo',
          patient: { fullName: 'Ana Existente', phone: '4771112233', email: 'ana@' },
          notifyChannel: 'email',
          consent: true,
        },
        { now: NOW },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'email_required' });
    expect(db.batchStatements).toEqual([]);
  });

  it('crear cita: correo obligatorio si el canal lo incluye; Messenger solo sin correo sí', async () => {
    // Decisión de Pandito 2026-12-15: correo «si tiene». Canal
    // email/both sin correo válido no agenda; Messenger solo sí
    // (la web sigue exigiéndolo en su validación).
    for (const patient of [
      { fullName: 'Ana Nueva', phone: '4771112233' },
      { fullName: 'Ana Nueva', phone: '4771112233', email: '' },
      { fullName: 'Ana Nueva', phone: '4771112233', email: 'ana@' },
      { fullName: 'Ana Nueva', phone: '4771112233', email: 'ana@ejemplo' },
    ]) {
      for (const notifyChannel of ['email', 'both'] as const) {
        const db = new FakeDb();
        await expect(
          createAppointment(
            db.asD1(),
            {
              tenantSlug: 'demo',
              serviceId: 'service-1',
              clinicId: 'clinic-1',
              doctorId: 'doctor-1',
              startAt: '2027-01-04T22:40:00.000Z',
              patient,
              notifyChannel,
              consent: true,
            },
            { now: NOW },
          ),
        ).rejects.toMatchObject({
          status: 400,
          code: 'email_required',
          message:
            'Escribe un correo válido: es obligatorio para registrar tu cita, aunque elijas avisos por Messenger.',
        });
        expect(db.allBatches).toEqual([]);
        expect(db.runs).toEqual([]);
      }
    }
  });

  it('getAvailability con doctorId exige compatibilidad de clínica (o clinic_id NULL)', async () => {
    const db = new FakeDb();
    wireAvailability(db);
    const baseAll = db.allHandler;
    let doctorSql = '';
    let doctorBinds: unknown[] = [];
    db.allHandler = (sql, binds) => {
      if (sql.includes('FROM doctors')) {
        doctorSql = sql;
        doctorBinds = binds;
      }
      return baseAll?.(sql, binds) ?? [];
    };
    await getAvailability(db.asD1(), {
      tenantId: 'tenant-1',
      clinicId: 'clinic-1',
      doctorId: 'doctor-1',
      date: MONDAY,
      durationMinutes: 40,
      bufferMinutes: 0,
      config: { minLeadMinutes: 0 },
      timeZone: TZ,
      now: NOW,
    });
    expect(doctorSql).toContain('(clinic_id = ? OR clinic_id IS NULL)');
    expect(doctorBinds).toEqual(['tenant-1', 'doctor-1', 'clinic-1']);
  });

  it('sanitizeNotificationPayload: anidados, variantes de caso y token en texto tampoco salen', () => {
    const clean = sanitizeNotificationPayload({
      code: 'PM-ABC123',
      ManageUrl: 'https://x/manage/secreto',
      'manage-token': 'secreto',
      booking_url: 'https://phishing.test/',
      nested: { manage_url: 'https://x/manage/secreto', nota: 'ver /manage/secreto123' },
      lista: [{ managePath: '/manage/secreto' }, 'ok'],
    });
    expect(clean).toEqual({
      code: 'PM-ABC123',
      nested: { nota: 'ver /manage/[redactado]' },
      lista: [{}, 'ok'],
    });
    expect(JSON.stringify(clean)).not.toContain('secreto');
  });
});

/* ------------------------------------------------------------------ */
/* Cierre: espejo propio al reagendar, fail-closed y refresco Google  */
/* ------------------------------------------------------------------ */

describe('cierre booking: espejo propio, external_busy fail-closed, refresco', () => {
  const ALL_STARTS = [
    '2027-01-04T22:40:00.000Z', // 16:40 local
    '2027-01-04T23:20:00.000Z', // 17:20 (horario actual de la cita)
    '2027-01-05T00:00:00.000Z', // 18:00
    '2027-01-05T00:40:00.000Z', // 18:40
    '2027-01-05T01:20:00.000Z', // 19:20
    '2027-01-05T02:00:00.000Z', // 20:00
  ];

  /** Disponibilidad excluyendo appt-1 (17:20-18:00 local). */
  async function availabilityExcludingOwn(opts: {
    googleEventId: string | null;
    external: { doctor_id: string; starts_at: string; ends_at: string }[] | Error;
  }): Promise<string[]> {
    const db = new FakeDb();
    wireAvailability(db);
    const baseAll = db.allHandler;
    db.allHandler = (sql, binds) => {
      if (sql.includes('FROM external_busy_slots')) {
        if (opts.external instanceof Error) throw opts.external;
        return opts.external;
      }
      return baseAll?.(sql, binds) ?? [];
    };
    db.firstHandler = (sql) => {
      if (sql.includes('FROM appointments')) {
        return {
          doctor_id: 'doctor-1',
          starts_at: '2027-01-04T23:20:00.000Z',
          ends_at: '2027-01-05T00:00:00.000Z',
          google_event_id: opts.googleEventId,
        };
      }
      return null;
    };
    const [doctor] = await getAvailability(db.asD1(), {
      tenantId: 'tenant-1',
      clinicId: 'clinic-1',
      doctorId: 'doctor-1',
      date: MONDAY,
      durationMinutes: 40,
      bufferMinutes: 0,
      config: { minLeadMinutes: 0 },
      timeZone: TZ,
      now: NOW,
      excludeAppointmentId: 'appt-1',
    });
    return doctor.slots.map((s) => s.startAt);
  }

  const externalRow = (startLocal: string, endLocal: string) => ({
    doctor_id: 'doctor-1',
    starts_at: zonedTimeToUtc(MONDAY, startLocal, TZ).toISOString(),
    ends_at: zonedTimeToUtc(MONDAY, endLocal, TZ).toISOString(),
  });

  it('reagendar no se bloquea por su propio espejo (intervalo exacto)', async () => {
    const starts = await availabilityExcludingOwn({
      googleEventId: 'evt-espejo-1',
      external: [externalRow('17:20', '18:00')],
    });
    expect(starts).toEqual(ALL_STARTS);
  });

  it('espejo fusionado con ocupado real: se resta lo propio y lo ajeno sigue bloqueando', async () => {
    // freeBusy fusiona espejo 17:20-18:00 + ocupado real 17:50-18:30
    // en 17:20-18:30. Restar lo propio deja 18:00-18:30: el lugar
    // actual 17:20 queda libre, pero 18:00 sigue bloqueado.
    const starts = await availabilityExcludingOwn({
      googleEventId: 'evt-espejo-1',
      external: [externalRow('17:20', '18:30')],
    });
    expect(starts).toEqual([
      ALL_STARTS[0],
      ALL_STARTS[1],
      ALL_STARTS[3],
      ALL_STARTS[4],
      ALL_STARTS[5],
    ]);
  });

  it('sin google_event_id el ocupado en su horario es ajeno y bloquea (fail-closed)', async () => {
    const starts = await availabilityExcludingOwn({
      googleEventId: null,
      external: [externalRow('17:20', '18:00')],
    });
    expect(starts).not.toContain(ALL_STARTS[1]);
    expect(starts).toHaveLength(5);
  });

  it('error D1 en external_busy_slots se propaga; solo se tolera tabla sin migrar', async () => {
    await expect(
      availabilityExcludingOwn({
        googleEventId: 'evt-espejo-1',
        external: new Error('D1_ERROR: database is locked'),
      }),
    ).rejects.toThrow('database is locked');
    const starts = await availabilityExcludingOwn({
      googleEventId: 'evt-espejo-1',
      external: new Error('no such table: external_busy_slots'),
    });
    expect(starts).toEqual(ALL_STARTS);
  });

  /** ctx falso que captura la promesa de waitUntil para esperarla. */
  function captureCtx(): { ctx: never; done: () => Promise<unknown> } {
    let captured: Promise<unknown> = Promise.resolve();
    return {
      ctx: {
        waitUntil: (p: Promise<unknown>) => {
          captured = p;
        },
      } as never,
      done: () => captured,
    };
  }

  it('cancelar refresca external_busy_slots tras borrar el espejo', async () => {
    googleMirror.syncAppointment.mockClear();
    googleMirror.syncBusySlots.mockClear();
    const db = new FakeDb();
    wireManage(db);
    const { ctx, done } = captureCtx();
    const env = { DB: db.asD1() } as never;
    const result = await cancelByManageToken(db.asD1(), MANAGE_TOKEN, {
      now: NOW,
      env,
      ctx,
    });
    expect(result.ok).toBe(true);
    await done();
    expect(googleMirror.syncAppointment).toHaveBeenCalledWith(env, 'appt-1', 'delete');
    expect(googleMirror.syncBusySlots).toHaveBeenCalledWith(env, 'tenant-1', 'doctor-1');
  });

  it('reagendar refresca ocupados aunque el syncHook truene', async () => {
    googleMirror.syncAppointment.mockClear();
    googleMirror.syncBusySlots.mockClear();
    const db = new FakeDb();
    wireManage(db);
    const { ctx, done } = captureCtx();
    const env = { DB: db.asD1() } as never;
    const result = await rescheduleByManageToken(
      db.asD1(),
      MANAGE_TOKEN,
      '2027-01-05T00:00:00.000Z', // 18:00 local
      {
        now: NOW,
        env,
        ctx,
        syncHook: async () => {
          throw new Error('Google caído');
        },
      },
    );
    expect(result.appointment.startAt).toBe('2027-01-05T00:00:00.000Z');
    await done();
    // El refresco reimporta la verdad de Google igual (fail-closed).
    expect(googleMirror.syncBusySlots).toHaveBeenCalledWith(env, 'tenant-1', 'doctor-1');
  });

  it('reagendar con tenant suspendido se rechaza; servicio desactivado sí deja reagendar', async () => {
    const suspendedDb = new FakeDb();
    wireManage(suspendedDb);
    const baseFirst = suspendedDb.firstHandler;
    suspendedDb.firstHandler = (sql, binds) =>
      sql.includes('FROM tenants')
        ? { ...TENANT, status: 'suspended' }
        : (baseFirst?.(sql, binds) ?? null);
    await expect(
      rescheduleByManageToken(suspendedDb.asD1(), MANAGE_TOKEN, '2027-01-05T00:00:00.000Z', {
        now: NOW,
      }),
    ).rejects.toMatchObject({ status: 404, code: 'tenant_not_found' });
    expect(suspendedDb.batchStatements).toEqual([]);

    const inactiveDb = new FakeDb();
    wireManage(inactiveDb);
    const baseFirst2 = inactiveDb.firstHandler;
    let serviceSql = '';
    inactiveDb.firstHandler = (sql, binds) => {
      if (sql.includes('FROM services')) {
        serviceSql = sql;
        return { ...SERVICE, is_active: 0 };
      }
      return baseFirst2?.(sql, binds) ?? null;
    };
    const result = await rescheduleByManageToken(
      inactiveDb.asD1(),
      MANAGE_TOKEN,
      '2027-01-05T00:00:00.000Z',
      { now: NOW },
    );
    expect(result.appointment.startAt).toBe('2027-01-05T00:00:00.000Z');
    expect(serviceSql).not.toContain('is_active = 1');
  });

  it('waitlist: fecha preferida pasada se rechaza en español y no inserta', async () => {
    const db = new FakeDb();
    db.firstHandler = (sql) => (sql.includes('FROM tenants') ? TENANT : null);
    await expect(
      addToWaitlist(
        db.asD1(),
        {
          tenantSlug: 'demo',
          patient: { fullName: 'Ana Existente', email: 'ana@ejemplo.com' },
          preferredDate: '2027-01-03', // ayer local (NOW = 2027-01-04 08:00)
          notifyChannel: 'email',
          consent: true,
        },
        { now: NOW },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'invalid_preferred_date' });
    expect(db.batchStatements).toEqual([]);
  });

  it('waitlist: guarda el nombre efectivo del expediente, no el del formulario', async () => {
    const db = new FakeDb();
    db.firstHandler = (sql) => {
      if (sql.includes('FROM tenants')) return TENANT;
      if (sql.includes('FROM patients')) {
        return {
          id: 'patient-1',
          full_name: 'Ana Existente',
          phone: '4771112233',
          email: 'ana@ejemplo.com',
          messenger_psid: null,
        };
      }
      return null; // sin duplicado en waitlist
    };
    const result = await addToWaitlist(
      db.asD1(),
      {
        tenantSlug: 'demo',
        patient: { fullName: 'Nombre Ajeno', email: 'ana@ejemplo.com' },
        preferredDate: '2027-01-05',
        notifyChannel: 'email',
        consent: true,
      },
      { now: NOW },
    );
    expect(result.status).toBe('waiting');
    const insert = db.batchStatements.find((st) => st.sql.includes('INSERT INTO waitlist'));
    expect(insert?.binds[6]).toBe('Ana Existente');
    expect(insert?.binds.map(String)).not.toContain('Nombre Ajeno');
  });
});

/* ------------------------------------------------------------------ */
/* Cierre final: concurrencia waitlist, idempotencia cliente,         */
/* paciente huérfano, colisión de folio, external_busy fail-closed    */
/* ------------------------------------------------------------------ */

describe('cierre final booking: idempotencia, folio, huérfanos, waitlist', () => {
  const CREATE_INPUT = {
    tenantSlug: 'demo',
    serviceId: 'service-1',
    clinicId: 'clinic-1',
    doctorId: 'doctor-1',
    startAt: '2027-01-04T22:40:00.000Z', // 16:40 local, primer lugar
    patient: { fullName: 'Ana Nueva', phone: '4771112233', email: 'ana@ejemplo.com' },
    notifyChannel: 'email' as const,
    consent: true as const,
  };
  const EXISTING_PATIENT = {
    id: 'patient-1',
    full_name: 'Ana Existente',
    phone: '4771112233',
    email: 'ana@ejemplo.com',
    messenger_psid: null,
  };

  /** Tenant/servicio/clínica/doctor/settings + disponibilidad 16:40. */
  function wireCreate(db: FakeDb, patient: unknown): void {
    wireAvailability(db);
    db.firstHandler = (sql) => {
      if (sql.includes('FROM tenants')) return TENANT;
      if (sql.includes('FROM services')) return SERVICE;
      if (sql.includes('FROM clinics')) return { id: 'clinic-1' };
      if (sql.includes('FROM doctors')) return { id: 'doctor-1', clinic_id: 'clinic-1' };
      if (sql.includes('FROM settings')) {
        return { value: JSON.stringify({ minLeadMinutes: 0, slotMinutes: 15 }) };
      }
      if (sql.includes('FROM patients')) return patient;
      return null;
    };
  }

  it('uniqueViolationTarget distingue folio/slot/paciente/id; clave débil se rechaza', async () => {
    expect(
      uniqueViolationTarget(new Error('UNIQUE constraint failed: appointments.code')),
    ).toBe('code');
    expect(
      uniqueViolationTarget(
        new Error('UNIQUE constraint failed: appointment_slots.doctor_id, appointment_slots.slot_start'),
      ),
    ).toBe('slot');
    expect(
      uniqueViolationTarget(new Error("UNIQUE constraint failed: index 'uq_patients_tenant_email'")),
    ).toBe('patient');
    expect(
      uniqueViolationTarget(new Error('UNIQUE constraint failed: appointments.id')),
    ).toBe('appointment_id');
    expect(uniqueViolationTarget(new Error('database is locked'))).toBeNull();

    expect(normalizeBookingIdempotencyKey(undefined)).toBeNull();
    expect(normalizeBookingIdempotencyKey('  ')).toBeNull();
    expect(() => normalizeBookingIdempotencyKey('reserva-1')).toThrowError(
      expect.objectContaining({ status: 400, code: 'invalid_idempotency_key' }),
    );
    // Id determinista tenant-scoped con forma UUID v5.
    const key = 'clave-cliente-1234567890';
    const id1 = await bookingIdempotencyAppointmentId('tenant-1', key);
    expect(id1).toBe(await bookingIdempotencyAppointmentId('tenant-1', key));
    expect(id1).not.toBe(await bookingIdempotencyAppointmentId('tenant-2', key));
    expect(id1).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('colisión de folio: regenera y reintenta en la misma petición, sin paciente huérfana', async () => {
    const db = new FakeDb();
    wireCreate(db, null); // paciente nueva
    db.batchHandler = (_stmts, call) => {
      if (call === 1) {
        throw new Error('D1_ERROR: UNIQUE constraint failed: appointments.code');
      }
    };
    const created = await createAppointment(db.asD1(), CREATE_INPUT, { now: NOW });
    expect(db.allBatches).toHaveLength(2);
    // La paciente nueva viajó DENTRO de ambos batch (nunca suelta):
    // el batch revertido por el folio no dejó huérfana.
    for (const batch of db.allBatches) {
      expect(batch[0].sql).toContain('INSERT INTO patients');
    }
    expect(db.runs).toEqual([]);
    const secondAppt = db.allBatches[1].find((st) =>
      st.sql.includes('INSERT INTO appointments'),
    );
    expect(created.appointment.code).toBe(secondAppt?.binds[6]);
    expect(created.replayed).toBeUndefined();
  });

  it('UNIQUE de appointment_slots sí es slot_taken y no reintenta ni deja paciente', async () => {
    const db = new FakeDb();
    wireCreate(db, null);
    db.batchHandler = () => {
      throw new Error(
        'UNIQUE constraint failed: appointment_slots.doctor_id, appointment_slots.slot_start',
      );
    };
    await expect(
      createAppointment(db.asD1(), CREATE_INPUT, { now: NOW }),
    ).rejects.toMatchObject({ status: 409, code: 'slot_taken' });
    expect(db.allBatches).toHaveLength(1);
    expect(db.runs).toEqual([]); // paciente iba en el batch revertido
  });

  it('carrera de correo de paciente nueva: re-resuelve a la ganadora y reserva', async () => {
    const db = new FakeDb();
    let patientWon = false;
    wireAvailability(db);
    db.firstHandler = (sql) => {
      if (sql.includes('FROM tenants')) return TENANT;
      if (sql.includes('FROM services')) return SERVICE;
      if (sql.includes('FROM clinics')) return { id: 'clinic-1' };
      if (sql.includes('FROM doctors')) return { id: 'doctor-1', clinic_id: 'clinic-1' };
      if (sql.includes('FROM settings')) {
        return { value: JSON.stringify({ minLeadMinutes: 0 }) };
      }
      if (sql.includes('FROM patients')) return patientWon ? EXISTING_PATIENT : null;
      return null;
    };
    db.batchHandler = (_stmts, call) => {
      if (call === 1) {
        patientWon = true; // la otra reserva creó a la paciente
        throw new Error("UNIQUE constraint failed: index 'uq_patients_tenant_email'");
      }
    };
    const created = await createAppointment(db.asD1(), CREATE_INPUT, { now: NOW });
    expect(created.appointment.code).toMatch(/^PM-/);
    expect(db.allBatches).toHaveLength(2);
    // Segundo batch ya sin INSERT de paciente: usa la fila ganadora.
    expect(
      db.allBatches[1].some((st) => st.sql.includes('INSERT INTO patients')),
    ).toBe(false);
    const appt = db.allBatches[1].find((st) => st.sql.includes('INSERT INTO appointments'));
    expect(appt?.binds[5]).toBe('patient-1');
  });

  /** DB con una cita ya creada bajo la clave de idempotencia. */
  async function wireReplay(
    db: FakeDb,
    key: string,
    rowOverrides: Record<string, unknown> = {},
  ): Promise<string> {
    const appointmentId = await bookingIdempotencyAppointmentId('tenant-1', key);
    db.firstHandler = (sql) => {
      if (sql.includes('FROM tenants')) return TENANT;
      if (sql.includes('FROM appointments')) {
        return {
          id: appointmentId,
          clinic_id: 'clinic-1',
          doctor_id: 'doctor-1',
          service_id: 'service-1',
          patient_id: 'patient-1',
          code: 'PM-ABC123',
          starts_at: CREATE_INPUT.startAt,
          ends_at: '2027-01-04T23:20:00.000Z',
          status: 'reserved',
          notify_channel: 'email',
          service_name: SERVICE.name,
          ...rowOverrides,
        };
      }
      if (sql.includes('FROM patients')) return EXISTING_PATIENT;
      return null;
    };
    return appointmentId;
  }

  it('idempotency-key: reintento idéntico es replay sin duplicar ni reemitir token', async () => {
    const db = new FakeDb();
    const key = 'clave-cliente-1234567890';
    const appointmentId = await wireReplay(db, key);
    const replay = await createAppointment(
      db.asD1(),
      { ...CREATE_INPUT, idempotencyKey: key },
      { now: NOW },
    );
    expect(replay.replayed).toBe(true);
    expect(replay.appointment).toMatchObject({ id: appointmentId, code: 'PM-ABC123' });
    expect(replay.manageToken).toBe(''); // solo vive el hash: no se reemite
    expect(db.allBatches).toEqual([]); // sin cita/paciente/consents/jobs nuevos
    expect(db.runs).toEqual([]);
  });

  it('idempotency-key: misma clave con otro horario o contacto es 409 sin filtrar folio', async () => {
    const key = 'clave-cliente-1234567890';
    const dbHorario = new FakeDb();
    await wireReplay(dbHorario, key, { starts_at: '2027-01-04T23:20:00.000Z' });
    await expect(
      createAppointment(dbHorario.asD1(), { ...CREATE_INPUT, idempotencyKey: key }, { now: NOW }),
    ).rejects.toMatchObject({ status: 409, code: 'idempotency_conflict' });

    const dbContacto = new FakeDb();
    await wireReplay(dbContacto, key);
    await expect(
      createAppointment(
        dbContacto.asD1(),
        {
          ...CREATE_INPUT,
          idempotencyKey: key,
          patient: { fullName: 'Otra Persona', phone: '4770001122', email: 'otra@ejemplo.com' },
        },
        { now: NOW },
      ),
    ).rejects.toMatchObject({ status: 409, code: 'idempotency_conflict' });
    expect(dbContacto.allBatches).toEqual([]);
  });

  it('idempotency-key concurrente: la perdedora del UNIQUE de id devuelve el replay ganador', async () => {
    const db = new FakeDb();
    const key = 'clave-cliente-1234567890';
    const appointmentId = await bookingIdempotencyAppointmentId('tenant-1', key);
    wireAvailability(db);
    let appointmentLookups = 0;
    db.firstHandler = (sql) => {
      if (sql.includes('FROM tenants')) return TENANT;
      if (sql.includes('FROM appointments')) {
        appointmentLookups++;
        if (appointmentLookups === 1) return null; // aún no existe
        return {
          id: appointmentId,
          clinic_id: 'clinic-1',
          doctor_id: 'doctor-1',
          service_id: 'service-1',
          patient_id: 'patient-1',
          code: 'PM-XYZ789',
          starts_at: CREATE_INPUT.startAt,
          ends_at: '2027-01-04T23:20:00.000Z',
          status: 'reserved',
          notify_channel: 'email',
          service_name: SERVICE.name,
        };
      }
      if (sql.includes('FROM services')) return SERVICE;
      if (sql.includes('FROM clinics')) return { id: 'clinic-1' };
      if (sql.includes('FROM doctors')) return { id: 'doctor-1', clinic_id: 'clinic-1' };
      if (sql.includes('FROM settings')) {
        return { value: JSON.stringify({ minLeadMinutes: 0 }) };
      }
      if (sql.includes('FROM patients')) return EXISTING_PATIENT;
      return null;
    };
    db.batchHandler = () => {
      throw new Error('UNIQUE constraint failed: appointments.id');
    };
    const result = await createAppointment(
      db.asD1(),
      { ...CREATE_INPUT, idempotencyKey: key },
      { now: NOW },
    );
    expect(result.replayed).toBe(true);
    expect(result.appointment.id).toBe(appointmentId);
    expect(db.allBatches).toHaveLength(1); // un solo intento de batch
  });

  it('waitlist concurrente: INSERT guardado NOT EXISTS; la perdedora devuelve la ganadora', async () => {
    const db = new FakeDb();
    let waitlistLookups = 0;
    db.firstHandler = (sql) => {
      if (sql.includes('FROM tenants')) return TENANT;
      if (sql.includes('FROM patients')) return EXISTING_PATIENT;
      if (sql.includes('FROM waitlist')) {
        waitlistLookups++;
        // Pre-consulta: aún no hay duplicado. Tras el batch guardado
        // (0 filas), la ganadora ya existe.
        return waitlistLookups === 1 ? null : { id: 'waitlist-ganadora' };
      }
      return null;
    };
    db.batchChanges = [0, 0, 0, 0]; // el NOT EXISTS frenó el INSERT
    const result = await addToWaitlist(
      db.asD1(),
      {
        tenantSlug: 'demo',
        patient: { fullName: 'Ana Existente', phone: '4771112233', email: 'ana@ejemplo.com' },
        preferredDate: '2027-01-05',
        preferredTime: '16:40',
        notifyChannel: 'email',
        consent: true,
      },
      { now: NOW },
    );
    expect(result).toEqual({ id: 'waitlist-ganadora', status: 'waiting' });
    const insert = db.batchStatements.find((st) => st.sql.includes('INSERT INTO waitlist'));
    expect(insert?.sql).toContain('WHERE NOT EXISTS');
    expect(insert?.sql).toContain("status = 'waiting'");
    // Consents y auditoría condicionados a que la fila entró: la
    // perdedora no deja duplicados.
    for (const st of db.batchStatements.filter(
      (s) => s.sql.includes('INSERT INTO consents') || s.sql.includes('INSERT INTO audit_logs'),
    )) {
      expect(st.sql).toContain('EXISTS (SELECT 1 FROM waitlist');
    }
  });

  it('waitlist con paciente nueva: su INSERT va en el batch, sin huérfana si truena', async () => {
    const db = new FakeDb();
    db.firstHandler = (sql) => {
      if (sql.includes('FROM tenants')) return TENANT;
      return null; // paciente nueva, sin duplicado en waitlist
    };
    const result = await addToWaitlist(
      db.asD1(),
      {
        tenantSlug: 'demo',
        patient: { fullName: 'Ana Nueva', phone: '4771112233', email: 'ana@ejemplo.com' },
        preferredDate: '2027-01-05',
        notifyChannel: 'email',
        consent: true,
      },
      { now: NOW },
    );
    expect(result.status).toBe('waiting');
    expect(db.runs).toEqual([]);
    expect(db.batchStatements[0].sql).toContain('INSERT INTO patients');
    expect(db.batchStatements[1].sql).toContain('INSERT INTO waitlist');
    expect(db.batchStatements[1].sql).toContain('WHERE NOT EXISTS');
  });

  it('external_busy corrupto bloquea el día completo (fail-closed, no se ignora)', async () => {
    const db = new FakeDb();
    wireAvailability(db);
    const baseAll = db.allHandler;
    db.allHandler = (sql, binds) => {
      if (sql.includes('FROM external_busy_slots')) {
        return [{ doctor_id: 'doctor-1', starts_at: 'basura', ends_at: 'basura' }];
      }
      return baseAll?.(sql, binds) ?? [];
    };
    const [doctor] = await getAvailability(db.asD1(), {
      tenantId: 'tenant-1',
      clinicId: 'clinic-1',
      doctorId: 'doctor-1',
      date: MONDAY,
      durationMinutes: 40,
      bufferMinutes: 0,
      config: { minLeadMinutes: 0 },
      timeZone: TZ,
      now: NOW,
    });
    expect(doctor.slots).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Filtro de automations: el aviso apagado ni nace 'pending'           */
/* ------------------------------------------------------------------ */

describe('notificationJobFilter: filtro antes del batch (crear/cancelar)', () => {
  // Martes 16:40 local: el plan completo es confirmación +
  // mañana del mismo día 9:00 + 2 h por canal elegido.
  const FUTURE_START = '2027-01-05T22:40:00.000Z';
  const EXISTING_BOTH = {
    id: 'patient-1',
    full_name: 'Ana Existente',
    phone: '4771112233',
    email: 'ana@ejemplo.com',
    messenger_psid: 'psid-ejemplo',
  };

  function wireCreateBoth(db: FakeDb, service: typeof SERVICE = SERVICE): void {
    wireAvailability(db);
    const baseAll = db.allHandler;
    db.allHandler = (sql, binds) => {
      if (sql.includes('FROM business_hours')) {
        // Ventana 16:40-20:40 el día que pida la consulta (mar aquí).
        return [
          {
            clinic_id: 'clinic-1',
            doctor_id: null,
            day_of_week: Number(binds[2]),
            open_time: '16:40',
            close_time: '20:40',
          },
        ];
      }
      return baseAll?.(sql, binds) ?? [];
    };
    db.firstHandler = (sql) => {
      if (sql.includes('FROM tenants')) return TENANT;
      if (sql.includes('FROM services')) return service;
      if (sql.includes('FROM clinics')) return { id: 'clinic-1' };
      if (sql.includes('FROM doctors')) return { id: 'doctor-1', clinic_id: 'clinic-1' };
      if (sql.includes('FROM settings')) {
        return { value: JSON.stringify({ minLeadMinutes: 0, slotMinutes: 15 }) };
      }
      if (sql.includes('FROM patients')) return EXISTING_BOTH;
      return null;
    };
  }

  const CREATE_BOTH = {
    tenantSlug: 'demo',
    serviceId: 'service-1',
    clinicId: 'clinic-1',
    doctorId: 'doctor-1',
    startAt: FUTURE_START,
    patient: { fullName: 'Ana Existente', phone: '4771112233', email: 'ana@ejemplo.com' },
    notifyChannel: 'both' as const,
    consent: true as const,
  };

  async function createBoth(opts: Parameters<typeof createAppointment>[2] = {}) {
    const db = new FakeDb();
    wireCreateBoth(db);
    const created = await createAppointment(db.asD1(), CREATE_BOTH, { now: NOW, ...opts });
    return { db, created };
  }

  function jobStatementsOf(db: FakeDb): CapturedStatement[] {
    return db.batchStatements.filter((st) =>
      st.sql.includes('INSERT INTO notification_jobs'),
    );
  }

  /** kind:canal de cada INSERT de job, en orden del batch. */
  function jobKindChannels(db: FakeDb): string[] {
    return jobStatementsOf(db).map((st) => {
      const payload = JSON.parse(String(st.binds[7])) as { kind: string };
      return `${payload.kind}:${String(st.binds[5])}`;
    });
  }

  it('sin filtro van todos: confirmación + mañana mismo día + 2 h x email/messenger, pending', async () => {
    const { db, created } = await createBoth();
    expect(created.appointment.startAt).toBe(FUTURE_START);
    expect(jobKindChannels(db)).toEqual([
      'confirmation:email',
      'confirmation:messenger',
      'reminder_24h:email',
      'reminder_24h:messenger',
      'reminder_2h:email',
      'reminder_2h:messenger',
    ]);
    const jobs = jobStatementsOf(db);
    for (const st of jobs) expect(st.binds[9]).toBe('pending');
    // Momentos: confirmación ahora, 9:00 a. m. del día de la cita y 2 h antes.
    expect(jobs[0].binds[8]).toBe(NOW.toISOString());
    expect(jobs[2].binds[8]).toBe('2027-01-05T15:00:00.000Z');
    expect(jobs[4].binds[8]).toBe('2027-01-05T20:40:00.000Z');
    // Canal solo email/messenger: jamás WhatsApp en el batch.
    const allBinds = db.batchStatements.flatMap((st) => st.binds.map(String));
    expect(allBinds.join('|').toLowerCase()).not.toContain('whatsapp');
  });

  it('filtro que apaga reminder_2h y messenger: esos INSERT no van en el batch', async () => {
    const seen: string[] = [];
    const { db, created } = await createBoth({
      notificationJobFilter: (job) => {
        seen.push(`${job.kind}:${job.channel}`);
        return job.kind !== 'reminder_2h' && job.channel !== 'messenger';
      },
    });
    // El predicado vio el plan completo (6) antes de insertar.
    expect(seen).toHaveLength(6);
    expect(seen).toContain('reminder_2h:messenger');
    // Solo nacen confirmación y recordatorio de la mañana por correo: el
    // aviso apagado no existe ni como 'pending' para el cron.
    expect(jobKindChannels(db)).toEqual(['confirmation:email', 'reminder_24h:email']);
    for (const st of jobStatementsOf(db)) {
      expect(st.binds[5]).toBe('email');
      expect(String(st.binds[7])).not.toContain('reminder_2h');
    }
    // La reserva entra completa igual: cita, 8 celdas y auditoría.
    expect(created.manageToken.length).toBeGreaterThan(20);
    expect(
      db.batchStatements.some((st) => st.sql.includes('INSERT INTO appointments')),
    ).toBe(true);
    expect(
      db.batchStatements.filter((st) => st.sql.includes('INSERT INTO appointment_slots')),
    ).toHaveLength(8);
    expect(
      db.batchStatements.filter((st) => st.sql.includes('INSERT INTO audit_logs')),
    ).toHaveLength(1);
  });

  it('predicado que truena: ese aviso no se inserta pero la reserva no se cae', async () => {
    // Truena solo en reminder_2h: fail-closed por job, resto intacto.
    const selective = await createBoth({
      notificationJobFilter: (job) => {
        if (job.kind === 'reminder_2h') throw new Error('automations caído');
        return true;
      },
    });
    expect(selective.created.appointment.code).toMatch(/^PM-/);
    expect(jobKindChannels(selective.db)).toEqual([
      'confirmation:email',
      'confirmation:messenger',
      'reminder_24h:email',
      'reminder_24h:messenger',
    ]);

    // Truena siempre: cero jobs, pero la cita y sus celdas sí entran.
    const always = await createBoth({
      notificationJobFilter: () => {
        throw new Error('automations caído');
      },
    });
    expect(always.created.appointment.code).toMatch(/^PM-/);
    expect(jobStatementsOf(always.db)).toEqual([]);
    expect(
      always.db.batchStatements.filter((st) =>
        st.sql.includes('INSERT INTO appointment_slots'),
      ),
    ).toHaveLength(8);
  });

  it('filterPlannedNotificationJobs puro: sin filtro identidad; solo true literal pasa', () => {
    const jobs = planNotificationJobs(FUTURE_START, 'both', NOW);
    expect(jobs).toHaveLength(6);
    expect(filterPlannedNotificationJobs(jobs)).toBe(jobs);
    expect(filterPlannedNotificationJobs(jobs, () => true)).toHaveLength(6);
    expect(filterPlannedNotificationJobs(jobs, () => false)).toEqual([]);
    // Un truthy que no sea true (bug del caller) no enciende avisos.
    expect(
      filterPlannedNotificationJobs(jobs, () => 1 as unknown as boolean),
    ).toEqual([]);
    // Si truena en un canal, el otro sigue pasando.
    const onlyEmail = filterPlannedNotificationJobs(jobs, (job) => {
      if (job.channel === 'messenger') throw new Error('boom');
      return true;
    });
    expect(onlyEmail.map((j) => `${j.kind}:${j.channel}`)).toEqual([
      'confirmation:email',
      'reminder_24h:email',
      'reminder_2h:email',
    ]);
  });

  it('cancelar con filtro: aviso de cancelación solo por el canal permitido', async () => {
    const db = new FakeDb();
    wireManage(db);
    const baseFirst = db.firstHandler;
    db.firstHandler = (sql, binds) => {
      if (sql.includes('manage_token_hash')) {
        return { ...APPOINTMENT_ROW, notify_channel: 'both' };
      }
      if (sql.includes('FROM patients')) return EXISTING_BOTH;
      return baseFirst?.(sql, binds) ?? null;
    };
    const result = await cancelByManageToken(db.asD1(), MANAGE_TOKEN, {
      now: NOW,
      notificationJobFilter: (job) => job.channel !== 'messenger',
    });
    expect(result).toEqual({ ok: true, code: 'PM-ABC123' });
    expect(jobKindChannels(db)).toEqual(['cancelled:email']);
    // El filtro no frena la cancelación de avisos pendientes previos.
    expect(
      db.batchStatements.some(
        (st) =>
          st.sql.includes('UPDATE notification_jobs') &&
          st.sql.includes("status = 'cancelled'"),
      ),
    ).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Huecos corregidos: disponibilidad fail-closed, waitlist solo        */
/* teléfono, validación runtime y servicio corrupto                    */
/* ------------------------------------------------------------------ */

describe('huecos booking: fail-closed, waitlist solo-teléfono, validación', () => {
  const ALL_STARTS = [
    '2027-01-04T22:40:00.000Z', // 16:40 local
    '2027-01-04T23:20:00.000Z', // 17:20
    '2027-01-05T00:00:00.000Z', // 18:00
    '2027-01-05T00:40:00.000Z', // 18:40
    '2027-01-05T01:20:00.000Z', // 19:20
    '2027-01-05T02:00:00.000Z', // 20:00
  ];

  async function slotsWithBusy(busy: {
    blocked?: unknown[];
    slots?: unknown[];
  }): Promise<{ starts: string[]; blockedSql: string; blockedBinds: unknown[] }> {
    const db = new FakeDb();
    wireAvailability(db);
    const baseAll = db.allHandler;
    let blockedSql = '';
    let blockedBinds: unknown[] = [];
    db.allHandler = (sql, binds) => {
      if (sql.includes('FROM blocked_slots')) {
        blockedSql = sql;
        blockedBinds = binds;
        return busy.blocked ?? [];
      }
      if (sql.includes('FROM appointment_slots')) return busy.slots ?? [];
      return baseAll?.(sql, binds) ?? [];
    };
    const [doctor] = await getAvailability(db.asD1(), {
      tenantId: 'tenant-1',
      clinicId: 'clinic-1',
      doctorId: 'doctor-1',
      date: MONDAY,
      durationMinutes: 40,
      bufferMinutes: 0,
      config: { minLeadMinutes: 0 },
      timeZone: TZ,
      now: NOW,
    });
    return { starts: doctor.slots.map((s) => s.startAt), blockedSql, blockedBinds };
  }

  it('blocked_slots/appointment_slots corruptos bloquean el día (fail-closed)', async () => {
    // Bloqueo con fechas no parseables: no se ignora en silencio.
    const blockedGarbage = await slotsWithBusy({
      blocked: [{ doctor_id: 'doctor-1', starts_at: 'basura', ends_at: 'basura' }],
    });
    expect(blockedGarbage.starts).toEqual([]);
    // Bloqueo con fin <= inicio también es corrupto y bloquea el día.
    const blockedReversed = await slotsWithBusy({
      blocked: [
        {
          doctor_id: 'doctor-1',
          starts_at: '2027-01-04T23:20:00.000Z',
          ends_at: '2027-01-04T22:40:00.000Z',
        },
      ],
    });
    expect(blockedReversed.starts).toEqual([]);
    // Celda atómica con slot_start corrupto: bloquea el día de la doctora.
    const slotGarbage = await slotsWithBusy({
      slots: [{ doctor_id: 'doctor-1', starts_at: 'basura', ends_at: 'basura' }],
    });
    expect(slotGarbage.starts).toEqual([]);
    // Corrupto de OTRA doctora no castiga a esta: los 6 quedan libres.
    const otherDoctor = await slotsWithBusy({
      blocked: [{ doctor_id: 'doctor-2', starts_at: 'basura', ends_at: 'basura' }],
      slots: [{ doctor_id: 'doctor-2', starts_at: 'basura', ends_at: 'basura' }],
    });
    expect(otherDoctor.starts).toEqual(ALL_STARTS);
  });

  it('bloqueo de la doctora capturado en otra clínica bloquea también aquí', async () => {
    // La consulta trae bloqueos CON doctor de cualquier clínica
    // (doctor_id IS NOT NULL) y solo deja fuera el bloqueo sin
    // doctor de otra sede; la fila devuelta bloquea por empalme.
    const { starts, blockedSql, blockedBinds } = await slotsWithBusy({
      blocked: [
        {
          doctor_id: 'doctor-1',
          starts_at: '2027-01-04T22:40:00.000Z', // 16:40 local
          ends_at: '2027-01-04T23:20:00.000Z', // 17:20 local
        },
      ],
    });
    expect(blockedSql).toContain(
      '(clinic_id = ? OR clinic_id IS NULL OR doctor_id IS NOT NULL)',
    );
    expect(blockedBinds).toEqual([
      'tenant-1',
      'clinic-1',
      '2027-01-05T06:00:00.000Z',
      '2027-01-04T06:00:00.000Z',
    ]);
    expect(starts).toEqual(ALL_STARTS.slice(1)); // 16:40 bloqueado, resto libre
  });

  it('waitlist concurrente solo-teléfono: perdedora sin paciente huérfana', async () => {
    const db = new FakeDb();
    let waitlistLookups = 0;
    db.firstHandler = (sql) => {
      if (sql.includes('FROM tenants')) return TENANT;
      if (sql.includes('FROM waitlist')) {
        waitlistLookups++;
        // Pre-consulta: aún no hay duplicado. Tras perder la guarda,
        // la fila ganadora (mismo teléfono, otra paciente) ya existe.
        return waitlistLookups === 1 ? null : { id: 'waitlist-ganadora' };
      }
      return null; // paciente nueva: nadie con ese teléfono todavía
    };
    // Batch: paciente entra (1), waitlist frenada por NOT EXISTS (0),
    // consents y auditoría condicionados tampoco entran (0).
    db.batchChanges = [1, 0, 0, 0, 0];
    const result = await addToWaitlist(
      db.asD1(),
      {
        tenantSlug: 'demo',
        // Solo teléfono, sin correo: no hay UNIQUE que frene la
        // carrera; la llave de duplicado casa por teléfono.
        patient: { fullName: 'Ana Nueva', phone: '477 111 2233' },
        preferredDate: '2027-01-05',
        notifyChannel: 'messenger',
        consent: true,
      },
      { now: NOW },
    );
    expect(result).toEqual({ id: 'waitlist-ganadora', status: 'waiting' });

    const [patientInsert, waitlistInsert] = db.batchStatements;
    expect(patientInsert.sql).toContain('INSERT INTO patients');
    expect(patientInsert.binds[3]).toBe('4771112233'); // teléfono normalizado
    expect(patientInsert.binds[4]).toBeNull(); // sin correo
    // La guarda anti-duplicado incluye el teléfono como identidad
    // cuando no hay correo (binds duplicados al final del INSERT).
    expect(waitlistInsert.sql).toContain('WHERE NOT EXISTS');
    expect(waitlistInsert.sql).toContain('phone = ?');
    expect(waitlistInsert.binds.filter((b) => b === '4771112233')).toHaveLength(3);

    // Sin huérfana: la paciente recién insertada se borra si quedó
    // sin referencias (waitlist/citas/consents), por su id y tenant.
    expect(db.runs).toHaveLength(1);
    expect(db.runs[0].sql).toContain('DELETE FROM patients');
    expect(db.runs[0].sql).toContain('NOT EXISTS (SELECT 1 FROM waitlist');
    expect(db.runs[0].sql).toContain('NOT EXISTS (SELECT 1 FROM appointments');
    expect(db.runs[0].sql).toContain('NOT EXISTS (SELECT 1 FROM consents');
    expect(db.runs[0].binds[0]).toBe(patientInsert.binds[0]);
    expect(db.runs[0].binds[1]).toBe('tenant-1');
    // Consents/auditoría de la perdedora iban condicionados a su fila.
    for (const st of db.batchStatements.filter(
      (s) => s.sql.includes('INSERT INTO consents') || s.sql.includes('INSERT INTO audit_logs'),
    )) {
      expect(st.sql).toContain('EXISTS (SELECT 1 FROM waitlist');
    }
  });

  it('validación runtime: consentimiento, canal sin WhatsApp y nombre', async () => {
    const base = {
      tenantSlug: 'demo',
      serviceId: 'service-1',
      clinicId: 'clinic-1',
      doctorId: 'doctor-1',
      startAt: '2027-01-05T22:40:00.000Z',
      patient: { fullName: 'Ana Nueva', phone: '4771112233', email: 'ana@ejemplo.com' },
      notifyChannel: 'email',
      consent: true,
    };
    const cases: { patch: Record<string, unknown>; code: string; message: string }[] = [
      {
        patch: { consent: false },
        code: 'consent_required',
        message: 'Necesitamos tu consentimiento para registrar la cita y enviarte avisos.',
      },
      {
        patch: { consent: 'true' }, // string no es consentimiento
        code: 'consent_required',
        message: 'Necesitamos tu consentimiento para registrar la cita y enviarte avisos.',
      },
      {
        patch: { notifyChannel: 'whatsapp' }, // canal imposible: sin WhatsApp
        code: 'invalid_notify_channel',
        message: 'Canal de avisos no válido (solo correo o Messenger).',
      },
      {
        patch: { patient: { fullName: '   ', email: 'ana@ejemplo.com' } },
        code: 'invalid_patient',
        message: 'Escribe tu nombre completo.',
      },
      {
        patch: { patient: { fullName: 42, email: 'ana@ejemplo.com' } },
        code: 'invalid_patient',
        message: 'Escribe tu nombre completo.',
      },
    ];
    for (const { patch, code, message } of cases) {
      const db = new FakeDb();
      const error = await createAppointment(
        db.asD1(),
        { ...base, ...patch } as never,
        { now: NOW },
      ).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BookingError);
      expect(error).toMatchObject({ status: 400, code });
      expect((error as Error).message).toBe(message);
      // Nada se fabricó: ni cita, ni paciente, ni consents, ni jobs.
      expect(db.allBatches).toEqual([]);
      expect(db.runs).toEqual([]);
    }
    // La misma validación protege la lista de espera.
    const db = new FakeDb();
    await expect(
      addToWaitlist(
        db.asD1(),
        {
          tenantSlug: 'demo',
          patient: { fullName: 'Ana Nueva', phone: '4771112233' },
          notifyChannel: 'whatsapp',
          consent: true,
        } as never,
        { now: NOW },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'invalid_notify_channel' });
    expect(db.allBatches).toEqual([]);
  });

  it('servicio corrupto: 422 en español y no se reserva nada', async () => {
    const corrupt: Record<string, unknown>[] = [
      { duration_minutes: 0 },
      { duration_minutes: -40 },
      { duration_minutes: Number.NaN },
      { duration_minutes: '40' },
      { buffer_before_minutes: -5 },
      { buffer_after_minutes: -1 },
      { price_cents: -120000 },
    ];
    for (const patch of corrupt) {
      const db = new FakeDb();
      wireAvailability(db);
      db.firstHandler = (sql) => {
        if (sql.includes('FROM tenants')) return TENANT;
        if (sql.includes('FROM services')) return { ...SERVICE, ...patch };
        return null;
      };
      const error = await createAppointment(
        db.asD1(),
        {
          tenantSlug: 'demo',
          serviceId: 'service-1',
          clinicId: 'clinic-1',
          doctorId: 'doctor-1',
          startAt: '2027-01-04T22:40:00.000Z',
          patient: { fullName: 'Ana Nueva', email: 'ana@ejemplo.com' },
          notifyChannel: 'email',
          consent: true,
        },
        { now: NOW },
      ).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BookingError);
      expect(error).toMatchObject({ status: 422, code: 'service_invalid' });
      expect((error as Error).message).toBe(
        'Ese servicio tiene una configuración no válida. Contacta al consultorio.',
      );
      expect(db.allBatches).toEqual([]);
      expect(db.runs).toEqual([]);
    }
  });
});
