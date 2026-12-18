/**
 * Punto 3 (2026-12-15): confirmación determinista con requisitos y
 * usted siempre. Datos 100% sintéticos locales; sin red real (fetch
 * mockeado), sin D1 real, sin mensajes a pacientes.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bookingContinuationFallback,
  validateAssistantReply,
} from '../worker/integrations/deepseek';
import { processNotificationJobs } from '../worker/integrations/notifications';
import {
  DEFAULT_TEMPLATES,
  STUDY_REQUIREMENTS_LINES,
  buildAppointmentConfirmation,
  hasInformalTu,
  maskEmail,
  renderTemplate,
} from '../worker/integrations/templates';
import type { IntegrationEnv } from '../worker/integrations/types';

const read = (rel: string): string =>
  readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const SYNTHETIC = {
  patientName: 'Paciente Sintética Ejemplo',
  serviceName: 'Chequeo ginecológico completo',
  doctorName: 'Dra. Ejemplo Sintética',
  date: 'miércoles, 6 de enero de 2027',
  time: '4:40 p.m.',
  code: 'PM-SINT01',
  address: 'Plaza Ejemplo 20, consultorio 1, Col. Centro',
  email: 'paciente.sintetica@ejemplo.mx',
};

describe('buildAppointmentConfirmation', () => {
  it('confirmación ordenada con emojis, requisitos exactos y correo enmascarado', () => {
    const text = buildAppointmentConfirmation({
      ...SYNTHETIC,
      emailNote: true,
    });
    expect(text).toBe(
      [
        '✅ ¡Listo! Su cita quedó reservada 😊',
        '',
        '👩 Paciente: Paciente Sintética Ejemplo',
        '🩺 Servicio: Chequeo ginecológico completo',
        '👩‍⚕️ Doctora: Dra. Ejemplo Sintética',
        '📅 Fecha: miércoles, 6 de enero de 2027',
        '🕐 Hora: 4:40 p.m.',
        '📍 Dirección: Plaza Ejemplo 20, consultorio 1, Col. Centro',
        '🎟️ Folio: PM-SINT01',
        '📧 Correo: p***@ejemplo.mx',
        '',
        '📌 Requisitos para su estudio, por favor:',
        '🚫🩸 No venir menstruando',
        '🚫🧴 No lavado vaginal',
        '🚫💑 No relaciones sexuales 48 horas antes',
        '🚫💊 No crema ni óvulos vaginales',
        '',
        '📩 Su confirmación y sus recordatorios le llegan a su correo.',
        '💬 Por Messenger solo podemos recordarle si nos escribió en las últimas 24 horas.',
        '',
        '🔒 Sus datos son privados. Aviso: https://recepcionmedica.com/privacidad',
        '',
        '💬 ¿Necesita cancelar o reagendar?',
        'Escríbanos por Messenger y le ayudamos 😊',
        '',
        '¡Le esperamos! 🌸',
      ].join('\n'),
    );
    // Nunca el correo completo; nunca tú/te.
    expect(text).not.toContain('paciente.sintetica@ejemplo.mx');
    expect(hasInformalTu(text)).toBe(false);
    expect(STUDY_REQUIREMENTS_LINES).toEqual([
      '🚫🩸 No venir menstruando',
      '🚫🧴 No lavado vaginal',
      '🚫💑 No relaciones sexuales 48 horas antes',
      '🚫💊 No crema ni óvulos vaginales',
    ]);
  });

  it('sin correo no muestra línea de correo; reagendado y recordatorio en usted con requisitos', () => {
    const sinCorreo = buildAppointmentConfirmation({
      ...SYNTHETIC,
      email: null,
    });
    expect(sinCorreo).not.toContain('📧 Correo:');
    const reagendada = buildAppointmentConfirmation({
      ...SYNTHETIC,
      rescheduled: true,
    });
    expect(reagendada).toContain('🔄 ¡Listo! Su cita quedó reagendada 😊');
    expect(reagendada).toContain('🚫🧴 No lavado vaginal');
    const recordatorio = buildAppointmentConfirmation({
      ...SYNTHETIC,
      reminder: true,
    });
    expect(recordatorio).toContain('⏰ ¡Hola! Le recordamos su cita 😊');
    expect(recordatorio).toContain(
      '🚫💑 No relaciones sexuales 48 horas antes',
    );
    expect(reagendada).toContain(
      '🔒 Sus datos son privados. Aviso: https://recepcionmedica.com/privacidad',
    );
    expect(recordatorio).not.toContain('recepcionmedica.com/privacidad');
    expect(hasInformalTu(reagendada)).toBe(false);
    expect(hasInformalTu(recordatorio)).toBe(false);
  });

  it('maskEmail enmascara e invalida sin ecoar', () => {
    expect(maskEmail('Ana.Sintetica@Ejemplo.MX')).toBe('a***@ejemplo.mx');
    expect(maskEmail('a@ejemplo.mx')).toBe('a***@ejemplo.mx');
    expect(maskEmail('no-es-correo')).toBe('');
    expect(maskEmail('')).toBe('');
    expect(maskEmail(null)).toBe('');
    expect(maskEmail(123)).toBe('');
  });
});

describe('usted siempre: plantillas, KB y validador', () => {
  it('las 5 plantillas default salen en usted y confirmación/recordatorio/reagendado traen requisitos', () => {
    const vars = {
      patient_name: SYNTHETIC.patientName,
      service_name: SYNTHETIC.serviceName,
      doctor_name: SYNTHETIC.doctorName,
      clinic_name: 'Consultorio Ejemplo',
      clinic_address: SYNTHETIC.address,
      date: SYNTHETIC.date,
      time: SYNTHETIC.time,
      code: SYNTHETIC.code,
      booking_url: 'https://ejemplo.test/?reservar=1',
      reminder_label: 'en 2 horas',
    };
    for (const [key, tpl] of Object.entries(DEFAULT_TEMPLATES)) {
      expect(hasInformalTu(tpl.subject), `${key} subject`).toBe(false);
      expect(hasInformalTu(tpl.body), `${key} body`).toBe(false);
      const rendered = renderTemplate(tpl.body, vars);
      expect(rendered.missing, key).toEqual([]);
      expect(hasInformalTu(rendered.text), `${key} render`).toBe(false);
    }
    for (const key of [
      'appointment_confirmation',
      'appointment_reminder',
      'appointment_rescheduled',
    ]) {
      for (const line of STUDY_REQUIREMENTS_LINES) {
        expect(DEFAULT_TEMPLATES[key].body, key).toContain(line);
      }
    }
  });

  it('hasInformalTu detecta tú claro e ignora variables, URLs y correos', () => {
    expect(hasInformalTu('Tu cita quedó lista, te esperamos')).toBe(true);
    expect(hasInformalTu('¿Quieres que te ayude?')).toBe(true);
    expect(hasInformalTu('Escríbenos por Messenger')).toBe(true);
    expect(hasInformalTu('Su cita quedó lista, le esperamos')).toBe(false);
    expect(hasInformalTu('Escríbanos por Messenger y le ayudamos')).toBe(false);
    expect(
      hasInformalTu('Hola {{patient_name}}, su folio es {{code}}'),
    ).toBe(false);
    expect(hasInformalTu('Agende en https://ejemplo.test/tu-cita')).toBe(false);
  });

  it('validador bloquea tú/te/puedes/escríbenos/llama inicial y deja pasar usted', () => {
    const facts = { appointmentActionConfirmed: true, requireUsted: true };
    for (const bad of [
      'Tu cita quedó reservada, te esperamos.',
      '¿Puedes venir el miércoles?',
      'Escríbenos por Messenger y te ayudamos.',
      'Llama al 911 si es emergencia.',
      'Para tu estudio, por favor: no venir menstruando.',
    ]) {
      expect(validateAssistantReply(bad, null, facts), bad).toContain(
        'trato_tu',
      );
    }
    const ok = buildAppointmentConfirmation(SYNTHETIC);
    expect(
      validateAssistantReply(ok, null, {
        ...facts,
        allowedTexts: [SYNTHETIC.address, SYNTHETIC.code],
      }),
    ).toEqual([]);
  });

  it('KB-FAQ: respuestas paciente en usted y requisitos exactos presentes', () => {
    const kb = read('docs/KB-FAQ.md');
    const patientLines = kb
      .split('\n')
      .filter((line) => line.startsWith('> '))
      .join('\n');
    // La línea de tono cita «tú, tu ni te» como prohibición; fuera de
    // ella ninguna respuesta paciente trae trato de tú.
    const sinNota = patientLines.replace(/nunca tú, tu ni te[^\n]*/g, '');
    expect(hasInformalTu(sinNota)).toBe(false);
    for (const line of STUDY_REQUIREMENTS_LINES) {
      expect(kb).toContain(line);
    }
  });

  it('flujo activo: fallback pide correo obligatorio en usted, sin reiniciar saludo/precio/liga', () => {
    const reply = bookingContinuationFallback(
      [
        { role: 'user', content: 'Quiero agendar' },
        {
          role: 'assistant',
          content:
            'Perfecto 😊 Para el miércoles 6 de enero a las 4:40 p. m. ¿Me deja su nombre completo?',
        },
        { role: 'user', content: 'Paciente Sintética Ejemplo' },
        {
          role: 'assistant',
          content: '📱 ¿Me deja su teléfono de WhatsApp o móvil?',
        },
      ],
      '477 000 0000',
      { fullName: 'Paciente Sintética Ejemplo', phone: '4770000000' },
    );
    expect(reply).toContain('¿Me deja su correo electrónico?');
    expect(reply).toContain('Es obligatorio');
    expect(reply).not.toMatch(/hola|soy inés|\$1,200|https?:|911/i);
    expect(hasInformalTu(reply ?? '')).toBe(false);
  });
});

/* Integración sintética: procesador con D1 falso y fetch mockeado. */

const NOW = new Date('2027-01-04T15:00:00.000Z');
const STARTS = '2027-01-06T22:40:00.000Z';

type Row = Record<string, unknown>;

function makeDb(templateRow: Row | null) {
  const job: Row = {
    id: 'job-sint-1',
    tenant_id: 'tenant-sint',
    appointment_id: 'appt-sint',
    patient_id: 'pat-sint',
    template_key: 'appointment_confirmation',
    channel: 'email',
    recipient: 'paciente.sintetica@ejemplo.mx',
    payload_json: JSON.stringify({ kind: 'confirmation', startsAt: STARTS }),
    scheduled_at: NOW.toISOString(),
    status: 'pending',
    attempts: 0,
    max_attempts: 3,
    idempotency_key: 'appt-sint:confirmation:email:sint',
    locked_at: null,
  };
  const state: Row = {
    status: 'confirmed',
    starts_at: STARTS,
    notify_channel: 'both',
    consent_given: 1,
    patient_id: 'pat-sint',
    patient_email: 'paciente.sintetica@ejemplo.mx',
    patient_psid: null,
    tenant_slug: 'clinica-sint',
  };
  const db = {
    prepare(sql: string) {
      let binds: unknown[] = [];
      const stmt = {
        bind(...b: unknown[]) {
          binds = b;
          return stmt;
        },
        async first() {
          if (sql.includes('FROM notification_templates')) return templateRow;
          if (sql.includes('AS tenant_slug')) return state;
          if (sql.includes('FROM consents')) return null;
          if (sql.includes('FROM tenants')) {
            return { slug: 'clinica-sint', timezone: 'America/Mexico_City' };
          }
          if (sql.includes('SELECT a.code')) {
            return {
              code: SYNTHETIC.code,
              starts_at: STARTS,
              service_name: SYNTHETIC.serviceName,
              clinic_name: 'Consultorio Ejemplo',
              clinic_address: SYNTHETIC.address,
              clinic_phone: null,
              clinic_email: null,
              doctor_name: SYNTHETIC.doctorName,
              patient_name: SYNTHETIC.patientName,
              patient_email: SYNTHETIC.email,
            };
          }
          return null;
        },
        async all() {
          if (sql.includes('FROM notification_jobs')) {
            return { results: [job] };
          }
          return { results: [] };
        },
        async run() {
          void binds;
          return {
            meta: { changes: sql.includes("status = 'processing'") ? 1 : 0 },
          };
        },
      };
      return stmt;
    },
  };
  return db as unknown as D1Database;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('procesador: confirmación determinista aunque D1 traiga tú', () => {
  it('plantilla guardada en tú no sale: correo en usted con requisitos y correo enmascarado', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: 'msg-sint' }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    const env: IntegrationEnv = {
      DB: makeDb({
        subject: 'Tu cita {{code}}',
        body: 'Hola {{patient_name}}, tu cita es el {{date}}. Te esperamos, escríbenos.',
        is_active: 1,
      }),
      APP_ENV: 'production',
      DEMO_MODE: 'false',
      APP_BASE_URL: 'https://clinica.example',
      RESEND_API_KEY: 'clave-resend-prueba-local',
      RESEND_FROM_EMAIL: 'Consultorio Ejemplo <citas@clinica.example>',
    };
    const summary = await processNotificationJobs(env, NOW);
    expect(summary).toMatchObject({ sent: 1, failed: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    const body = JSON.parse(init.body as string) as Record<string, string>;
    expect(body.subject).toBe('✅ Su cita quedó reservada · PM-SINT01');
    expect(body.text).toContain('👩 Paciente: Paciente Sintética Ejemplo');
    expect(body.text).toContain('📧 Correo: p***@ejemplo.mx');
    expect(body.text).not.toContain('paciente.sintetica@ejemplo.mx');
    for (const line of STUDY_REQUIREMENTS_LINES) {
      expect(body.text).toContain(line);
    }
    expect(hasInformalTu(body.text)).toBe(false);
    expect(hasInformalTu(body.subject)).toBe(false);
  });
});
