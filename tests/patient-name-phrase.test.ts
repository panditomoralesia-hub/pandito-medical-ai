import { describe, expect, it } from 'vitest';
import {
  addToWaitlist,
  convertAppointmentHold,
  createAppointment,
  createAppointmentHold,
  planPatientContactFill,
} from '../worker/booking/appointments';
import {
  applyBookingIntakeEvent,
  emptyBookingIntake,
  nextMissingIntakeField,
} from '../worker/integrations/booking-intake';
import {
  bookingFlowState,
  extractFullNameFromText,
} from '../worker/integrations/deepseek';
import { googleMirrorSummary } from '../worker/integrations/google-calendar';
import { buildAppointmentConfirmation } from '../worker/integrations/templates';
import {
  isPlausiblePatientNameArg,
  patientNameForDisplay,
  validatePatientFullName,
} from '../worker/lib/patient-name';
import { matchPatientsByName } from '../worker/routes/results';

const PHRASE = 'Alguna recomendación';
const REAL_NAME = 'Citlali Fernanda Pacheco López';

describe('nombre paciente: «Alguna recomendación» nunca es identidad', () => {
  it('secuencia real: afirmación, nombre completo y pregunta lateral', () => {
    const history = [
      {
        role: 'assistant' as const,
        content: 'Gracias 🙏 ¿Me deja su nombre completo?',
      },
      { role: 'user' as const, content: 'Claro que si' },
      { role: 'user' as const, content: REAL_NAME },
    ];
    expect(extractFullNameFromText('Claro que si', true)).toBeNull();
    expect(extractFullNameFromText(REAL_NAME, true)).toBe(REAL_NAME);
    expect(extractFullNameFromText('Alguna recomendación?', true)).toBeNull();
    expect(
      bookingFlowState(history, 'Alguna recomendación?', null, '2026-12-15')
        .has.nombre,
    ).toBe(true);
  });

  it('validador central rechaza frases y acepta nombres reales', () => {
    for (const bad of [
      PHRASE,
      '¿Alguna recomendación?',
      'Claro que sí',
      'Nombre pendiente',
      'Inés Carranza',
      'Blanca Carranza Sánchez',
      'Paciente anonimizado',
    ]) {
      expect(validatePatientFullName(bad), bad).toBeNull();
      expect(isPlausiblePatientNameArg(bad), bad).toBe(false);
    }
    expect(validatePatientFullName(REAL_NAME)).toBe(REAL_NAME);
    expect(validatePatientFullName('ana maría de la cruz lópez')).toBe(
      'Ana María de la Cruz López',
    );
    expect(validatePatientFullName('Abril Mayo López')).toBe(
      'Abril Mayo López',
    );
    expect(patientNameForDisplay(PHRASE)).toBe('Nombre pendiente');
  });

  it('intake legado contaminado vuelve a pedir nombre, sin inventarlo', () => {
    const legacy = {
      ...emptyBookingIntake(),
      fullName: PHRASE,
      phone: '4730000000',
      email: 'paciente@example.com',
      coverage: 'Particular' as const,
      visitType: 'Primera vez' as const,
      slotDate: '2026-12-23',
      slotTime: '16:40',
      phase: 'awaiting_confirmation' as const,
      sources: { fullName: 'chat' as const },
    };
    const clean = applyBookingIntakeEvent(legacy, {});
    expect(clean.fullName).toBeNull();
    expect(clean.phase).toBe('collecting');
    expect(nextMissingIntakeField(clean)).toBe('fullName');
    expect(
      applyBookingIntakeEvent(emptyBookingIntake(), { fullName: PHRASE })
        .fullName,
    ).toBeNull();
  });

  it('motor rechaza la frase en cita, apartado y lista de espera', async () => {
    const db = {
      prepare() {
        throw new Error('no debe tocar DB');
      },
    } as unknown as D1Database;
    const patient = { fullName: PHRASE, email: 'paciente@example.com' };
    await expect(
      createAppointment(db, {
        tenantSlug: 'demo',
        serviceId: 'service',
        clinicId: 'clinic',
        doctorId: 'doctor',
        startAt: '2027-01-04T22:40:00.000Z',
        patient,
        notifyChannel: 'email',
        consent: true,
      }),
    ).rejects.toMatchObject({ code: 'invalid_patient' });
    await expect(
      createAppointmentHold(db, {
        tenantSlug: 'demo',
        serviceId: 'service',
        clinicId: 'clinic',
        doctorId: 'doctor',
        startAt: '2027-01-04T22:40:00.000Z',
        patient,
      }),
    ).rejects.toMatchObject({ code: 'invalid_patient' });
    await expect(
      addToWaitlist(db, {
        tenantSlug: 'demo',
        patient,
        notifyChannel: 'email',
        consent: true,
      }),
    ).rejects.toMatchObject({ code: 'invalid_patient' });
  });

  it('solo repara nombre inválido; nunca renombra una ficha válida', () => {
    const legacy = {
      id: 'p1',
      full_name: PHRASE,
      phone: '4730000000',
      email: 'paciente@example.com',
      messenger_psid: null,
    };
    const repaired = planPatientContactFill(
      legacy,
      { fullName: REAL_NAME, phone: null, email: null },
      { phoneTakenByOther: false, emailTakenByOther: false },
    );
    expect(repaired.nameToFill).toBe(REAL_NAME);
    expect(repaired.effective.full_name).toBe(REAL_NAME);

    const valid = { ...legacy, full_name: 'Ana María López García' };
    const untouched = planPatientContactFill(
      valid,
      { fullName: REAL_NAME, phone: null, email: null },
      { phoneTakenByOther: false, emailTakenByOther: false },
    );
    expect(untouched.nameToFill).toBeNull();
    expect(untouched.effective.full_name).toBe(valid.full_name);
  });

  it('confirmación, Google y resultados no repiten ni emparejan la frase', () => {
    const confirmation = buildAppointmentConfirmation({
      patientName: PHRASE,
      serviceName: 'Chequeo ginecológico completo',
      doctorName: 'Dra. Blanca Carranza Sánchez',
      date: 'jueves 17 de diciembre',
      time: '8:00 p.m.',
      code: 'PM-TEST',
    });
    expect(confirmation).toContain('Paciente: Nombre pendiente');
    expect(confirmation).not.toContain(PHRASE);

    const summary = googleMirrorSummary({
      startsAtMs: Date.parse('2026-12-18T02:00:00.000Z'),
      timeZone: 'America/Mexico_City',
      patientName: PHRASE,
      source: 'messenger',
      serviceName: 'Chequeo ginecológico completo',
    });
    expect(summary).toContain('Nombre pendiente');
    expect(summary).not.toContain(PHRASE);

    expect(
      matchPatientsByName(PHRASE, [{ id: 'p1', full_name: PHRASE }])
        .matchStatus,
    ).toBe('unmatched');
  });

  it('apartado legado exige nombre real y lo repara al convertir', async () => {
    const now = new Date('2026-12-17T12:00:00.000Z');
    const statements: { sql: string; binds: unknown[] }[] = [];
    const db = {
      prepare(sql: string) {
        const stmt = {
          sql,
          binds: [] as unknown[],
          bind(...binds: unknown[]) {
            stmt.binds = binds;
            return stmt;
          },
          async first() {
            if (sql.includes('FROM tenants')) {
              return {
                id: 'tenant',
                slug: 'demo',
                name: 'Demo',
                status: 'active',
                timezone: 'America/Mexico_City',
                is_demo: 0,
              };
            }
            if (sql.includes('FROM appointments')) {
              return {
                id: 'hold',
                tenant_id: 'tenant',
                clinic_id: 'clinic',
                doctor_id: 'doctor',
                service_id: 'service',
                patient_id: 'patient',
                starts_at: '2026-12-18T02:00:00.000Z',
                ends_at: '2026-12-18T02:40:00.000Z',
                internal_notes:
                  'hold:messenger:v1 expires_at=2026-12-17T12:15:00.000Z',
                created_at: now.toISOString(),
                code: 'PM-HOLD',
                status: 'pending',
                notify_channel: 'email',
              };
            }
            if (sql.includes('FROM services')) {
              return {
                id: 'service',
                tenant_id: 'tenant',
                clinic_id: 'clinic',
                doctor_id: 'doctor',
                name: 'Chequeo ginecológico completo',
                price_cents: 120000,
                currency: 'MXN',
                duration_minutes: 40,
                buffer_before_minutes: 0,
                buffer_after_minutes: 0,
                is_active: 1,
              };
            }
            if (sql.includes('FROM patients')) {
              return {
                id: 'patient',
                full_name: PHRASE,
                phone: '4730000000',
                email: 'paciente@example.com',
                messenger_psid: null,
              };
            }
            return null;
          },
          async all() {
            return { results: [] };
          },
          async run() {
            return { success: true, meta: { changes: 1 } };
          },
        };
        return stmt;
      },
      async batch(batch: { sql: string; binds: unknown[] }[]) {
        statements.push(...batch);
        return batch.map(() => ({ success: true, meta: { changes: 1 } }));
      },
    } as unknown as D1Database;

    await expect(
      convertAppointmentHold(
        db,
        {
          tenantSlug: 'demo',
          holdId: 'hold',
          notifyChannel: 'email',
          consent: true,
        },
        { now },
      ),
    ).rejects.toMatchObject({ code: 'invalid_patient' });

    const converted = await convertAppointmentHold(
      db,
      {
        tenantSlug: 'demo',
        holdId: 'hold',
        notifyChannel: 'email',
        consent: true,
        patientFullName: REAL_NAME,
      },
      { now },
    );
    expect(converted?.appointment.status).toBe('reserved');
    const repair = statements.find((s) =>
      s.sql.includes('UPDATE patients'),
    );
    expect(repair?.binds).toContain(REAL_NAME);
    expect(repair?.binds).toContain(PHRASE);
    expect(JSON.stringify(statements.map((s) => s.binds))).not.toContain(
      `"patient_name":"${PHRASE}"`,
    );
  });
});
