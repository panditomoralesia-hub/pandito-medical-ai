/**
 * Decisión de Pandito (2026-12-16): recordatorio la mañana del MISMO
 * día a hora decente, no la noche anterior; más el de 2 h antes si
 * aplica. Y ningún recordatorio sale de noche (21:00–08:00 local):
 * jobs viejos de «24 h antes»/reintentos se mueven a las 9:00 a. m.
 */
import { describe, expect, it } from 'vitest';
import {
  planNotificationJobs,
  reminderScheduleMs,
} from '../worker/booking/appointments';
import {
  reminderLabel,
  reminderQuietHoursDeferral,
} from '../worker/integrations/notifications';
import {
  DEFAULT_TEMPLATES,
  buildAppointmentConfirmation,
  renderTemplate,
} from '../worker/integrations/templates';

const TZ = 'America/Mexico_City'; // UTC-6 en diciembre

describe('planNotificationJobs: mañana del mismo día + 2 h', () => {
  it('cita jueves 17 dic 8:00 p. m. agendada de madrugada: recordatorios jue 9:00 a. m. y 6:00 p. m., nada la noche anterior', () => {
    const now = new Date('2026-12-16T06:27:00.000Z'); // mié 12:27 a. m. local
    const jobs = planNotificationJobs(
      '2026-12-18T02:00:00.000Z', // jue 17 8:00 p. m. local
      'both',
      now,
      'created',
      TZ,
    );
    const byKind = (kind: string) =>
      jobs.filter((j) => j.kind === kind).map((j) => j.scheduledAt);
    expect(byKind('confirmation')).toEqual([
      '2026-12-16T06:27:00.000Z',
      '2026-12-16T06:27:00.000Z',
    ]);
    // Clave interna histórica reminder_24h = 9:00 a. m. del mismo día.
    expect(byKind('reminder_24h')).toEqual([
      '2026-12-17T15:00:00.000Z',
      '2026-12-17T15:00:00.000Z',
    ]);
    expect(byKind('reminder_2h')).toEqual([
      '2026-12-18T00:00:00.000Z',
      '2026-12-18T00:00:00.000Z',
    ]);
  });

  it('cita hoy 4:40 p. m. agendada anoche: hoy 9:00 a. m. y 2:40 p. m.', () => {
    const now = new Date('2026-12-16T04:00:00.000Z'); // mar 10:00 p. m. local
    const { morningMs, twoHoursMs } = reminderScheduleMs(
      '2026-12-16T22:40:00.000Z',
      now,
      TZ,
    );
    expect(new Date(morningMs!).toISOString()).toBe('2026-12-16T15:00:00.000Z');
    expect(new Date(twoHoursMs!).toISOString()).toBe('2026-12-16T20:40:00.000Z');
  });

  it('agendada el mismo día después de las 9: solo el de 2 h', () => {
    const now = new Date('2026-12-17T17:00:00.000Z'); // jue 11:00 a. m.
    const jobs = planNotificationJobs('2026-12-18T02:00:00.000Z', 'email', now, 'created', TZ);
    expect(jobs.map((j) => j.kind)).toEqual(['confirmation', 'reminder_2h']);
  });

  it('cita a mediodía: 9:00 a. m. y 10:00 a. m. (1 h entre ambos)', () => {
    const now = new Date('2026-12-16T15:00:00.000Z');
    const { morningMs, twoHoursMs } = reminderScheduleMs(
      '2026-12-17T18:00:00.000Z', // jue 12:00 local
      now,
      TZ,
    );
    expect(new Date(morningMs!).toISOString()).toBe('2026-12-17T15:00:00.000Z');
    expect(new Date(twoHoursMs!).toISOString()).toBe('2026-12-17T16:00:00.000Z');
  });

  it('cita 11:30 a. m.: sin mañana pegado, solo 2 h (9:30 a. m.)', () => {
    const now = new Date('2026-12-16T15:00:00.000Z');
    const { morningMs, twoHoursMs } = reminderScheduleMs(
      '2026-12-17T17:30:00.000Z',
      now,
      TZ,
    );
    expect(morningMs).toBeNull();
    expect(new Date(twoHoursMs!).toISOString()).toBe('2026-12-17T15:30:00.000Z');
  });

  it('cita 9:30 a. m.: el de 2 h no despierta 7:30, sale 8:00 a. m.', () => {
    const now = new Date('2026-12-16T15:00:00.000Z');
    const { morningMs, twoHoursMs } = reminderScheduleMs(
      '2026-12-17T15:30:00.000Z',
      now,
      TZ,
    );
    expect(morningMs).toBeNull();
    expect(new Date(twoHoursMs!).toISOString()).toBe('2026-12-17T14:00:00.000Z');
  });

  it('cita 8:10 a. m.: ningún recordatorio de madrugada', () => {
    const now = new Date('2026-12-16T15:00:00.000Z');
    const { morningMs, twoHoursMs } = reminderScheduleMs(
      '2026-12-17T14:10:00.000Z',
      now,
      TZ,
    );
    expect(morningMs).toBeNull();
    expect(twoHoursMs).toBeNull();
  });

  it('zona inválida cae a America/Mexico_City, no truena', () => {
    const now = new Date('2026-12-16T06:27:00.000Z');
    const jobs = planNotificationJobs(
      '2026-12-18T02:00:00.000Z',
      'email',
      now,
      'created',
      'Zona/Inventada',
    );
    expect(jobs.find((j) => j.kind === 'reminder_24h')?.scheduledAt).toBe(
      '2026-12-17T15:00:00.000Z',
    );
  });
});

describe('reminderQuietHoursDeferral: nada de noche', () => {
  const startsThu20 = new Date('2026-12-18T02:00:00.000Z').getTime();

  it('job viejo de 24 h antes venciendo 8:00 p. m. la noche anterior: se mueve a 9:00 a. m. del día de la cita', () => {
    // mié 16 8:00 p. m. local = 2026-12-17T02:00Z; aún no es noche
    // (antes de 21:00) — pero el plan nuevo ya no crea ese job. Si un
    // reintento cae 10:30 p. m., sí se mueve:
    const defer = reminderQuietHoursDeferral(
      new Date('2026-12-17T04:30:00.000Z'), // mié 10:30 p. m. local
      TZ,
      startsThu20,
    );
    expect(defer?.toISOString()).toBe('2026-12-17T15:00:00.000Z');
  });

  it('12:27 a. m. del día de la cita: se mueve a hoy 9:00 a. m.', () => {
    const defer = reminderQuietHoursDeferral(
      new Date('2026-12-17T06:27:00.000Z'),
      TZ,
      startsThu20,
    );
    expect(defer?.toISOString()).toBe('2026-12-17T15:00:00.000Z');
  });

  it('en horario decente no se mueve', () => {
    expect(
      reminderQuietHoursDeferral(new Date('2026-12-17T15:00:00.000Z'), TZ, startsThu20),
    ).toBeNull();
    expect(
      reminderQuietHoursDeferral(new Date('2026-12-18T00:00:00.000Z'), TZ, startsThu20),
    ).toBeNull(); // 6:00 p. m. local, el de 2 h
  });

  it('si moverlo ya no sirve (<15 min para la cita): null, la frescura suprime', () => {
    const startsEarly = new Date('2026-12-17T15:10:00.000Z').getTime(); // 9:10 a. m.
    expect(
      reminderQuietHoursDeferral(new Date('2026-12-17T06:27:00.000Z'), TZ, startsEarly),
    ).toBeNull();
  });
});

describe('reminder_label: hoy vs 2 h en la plantilla', () => {
  const startsThu20 = '2026-12-18T02:00:00.000Z'; // jue 17 8:00 p. m. local
  it('mañana del mismo día = de hoy; 2 h antes = en 2 horas', () => {
    const morning = new Date('2026-12-17T15:00:00.000Z'); // jue 9:00 a. m.
    expect(reminderLabel('reminder_24h', startsThu20, morning, TZ)).toBe('de hoy');
    const twoHours = new Date('2026-12-18T00:00:00.000Z'); // jue 6:00 p. m.
    expect(reminderLabel('reminder_2h', startsThu20, twoHours, TZ)).toBe('en 2 horas');
  });
  it('job viejo la víspera no dice hoy falso; sin kind/fecha, genérica', () => {
    const eve = new Date('2026-12-17T02:00:00.000Z'); // mié 8:00 p. m. local
    expect(reminderLabel('reminder_24h', startsThu20, eve, TZ)).toBe('de mañana');
    expect(reminderLabel(undefined, null, eve, TZ)).toBe('próxima');
    expect(reminderLabel('reminder_24h', 'no-fecha', eve, TZ)).toBe('próxima');
    // Sin kind pero a 2 h: recordatorio corto.
    expect(
      reminderLabel(undefined, startsThu20, new Date('2026-12-18T00:00:00.000Z'), TZ),
    ).toBe('en 2 horas');
  });
  it('plantilla default y cuerpo determinista llevan la etiqueta', () => {
    const vars = {
      patient_name: 'María Fernanda', service_name: 'Chequeo',
      doctor_name: 'Dra. Ejemplo', clinic_name: 'Consultorio',
      clinic_address: 'Plaza 20', date: 'jueves 17 de diciembre',
      time: '8:00 p.m.', code: 'PM-1', reminder_label: 'en 2 horas',
    };
    const tpl = DEFAULT_TEMPLATES.appointment_reminder;
    expect(renderTemplate(tpl.subject, vars).text)
      .toBe('⏰ Recordatorio de su cita en 2 horas · PM-1');
    expect(renderTemplate(tpl.body, vars).text)
      .toContain('Le recordamos su cita en 2 horas 😊');
    expect(renderTemplate(tpl.body, vars).missing).toEqual([]);
    const body = buildAppointmentConfirmation({
      patientName: vars.patient_name, serviceName: vars.service_name,
      doctorName: vars.doctor_name, date: vars.date, time: vars.time,
      code: vars.code, address: vars.clinic_address,
      reminder: true, reminderLabel: 'de hoy',
    });
    expect(body).toContain('⏰ ¡Hola! Le recordamos su cita de hoy 😊');
    // Etiqueta envenenada no entra: saludo genérico.
    const poisoned = buildAppointmentConfirmation({
      patientName: vars.patient_name, date: vars.date, time: vars.time,
      code: vars.code, reminder: true,
      reminderLabel: 'hoy https://ejemplo.test',
    });
    expect(poisoned).toContain('⏰ ¡Hola! Le recordamos su cita 😊');
    expect(poisoned).not.toContain('ejemplo.test');
  });
});
