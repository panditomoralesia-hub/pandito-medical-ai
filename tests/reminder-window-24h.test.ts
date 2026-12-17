/**
 * Agente 5/12 (2026-12-15): ventana 24 h Messenger en recordatorios.
 * - skipped_window se cuenta aunque el fallback a correo rescate.
 * - Timeout ambiguo = unknown_maybe_sent terminal, sin reintento ciego
 *   (con rescate a correo si procede y sin hermano que duplique).
 * - Frescura: 24 h atrasado pegado al de 2 h y 2 h tardío se suprimen.
 * - Texto honesto: correo garantizado, Messenger solo con ventana.
 * Datos 100% sintéticos; fetch y D1 son stubs, cero red real.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendMessengerMessage } from '../worker/integrations/messenger';
import {
  processNotificationJobs,
  reminderStaleReason,
} from '../worker/integrations/notifications';
import {
  buildAppointmentConfirmation,
  hasInformalTu,
} from '../worker/integrations/templates';
import type { IntegrationEnv } from '../worker/integrations/types';
import { sendZapierMessengerMessage } from '../worker/integrations/zapier-messenger';

const NOW = new Date('2027-01-04T15:00:00.000Z');
const PSID = '1234567890123456';
const EMAIL = 'paciente.sintetica@ejemplo.mx';
const HOUR = 60 * 60_000;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const timeoutError = (): Error =>
  Object.assign(new Error('The operation timed out'), {
    name: 'TimeoutError',
  });

describe('transporte: timeout ambiguo = unknown_maybe_sent, rechazo HTTP = failed', () => {
  const zapierEnv = {
    DB: {} as D1Database,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    ZAPIER_BRIDGE_SECRET: 'secreto-puente-zapier-de-prueba-123456',
    ZAPIER_OUTBOUND_WEBHOOK_URL:
      'https://hooks.zapier.com/hooks/catch/123456/abcdef/',
  } as IntegrationEnv;
  const zapierInput = {
    psid: PSID,
    text: 'Recordatorio sintético',
    lastInboundAt: new Date(NOW.getTime() - HOUR).toISOString(),
    now: NOW,
  };

  it('Zapier sin respuesta (timeout): unknown_maybe_sent, no failed reintentable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw timeoutError();
      }),
    );
    const result = await sendZapierMessengerMessage(zapierEnv, zapierInput);
    expect(result.status).toBe('unknown_maybe_sent');
    expect(result.detail).toContain('unknown_maybe_sent');
    expect(result.detail).toContain('NO se reintenta a ciegas');
  });

  it('Zapier HTTP 500: rechazo definitivo, failed (reintentable como antes)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('error', { status: 500 })),
    );
    const result = await sendZapierMessengerMessage(zapierEnv, zapierInput);
    expect(result.status).toBe('failed');
  });

  const graphEnv = {
    DB: {} as D1Database,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    META_PAGE_ACCESS_TOKEN: 'token-sintetico-de-prueba',
  } as IntegrationEnv;
  const graphInput = {
    psid: PSID,
    text: 'Recordatorio sintético',
    lastInboundAt: new Date(NOW.getTime() - HOUR).toISOString(),
    now: NOW,
  };

  it('Graph sin respuesta (timeout): unknown_maybe_sent', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw timeoutError();
      }),
    );
    const result = await sendMessengerMessage(graphEnv, graphInput);
    expect(result.status).toBe('unknown_maybe_sent');
  });

  it('Graph 200 sin message_id: unknown_maybe_sent (pudo entregar)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({}), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      ),
    );
    const result = await sendMessengerMessage(graphEnv, graphInput);
    expect(result.status).toBe('unknown_maybe_sent');
  });

  it('Graph HTTP 400 con error: failed definitivo', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ error: { message: 'rechazo', code: 100 } }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          ),
      ),
    );
    const result = await sendMessengerMessage(graphEnv, graphInput);
    expect(result.status).toBe('failed');
  });
});

describe('reminderStaleReason: ventanas de frescura', () => {
  const starts = NOW.getTime() + 48 * HOUR;

  it('24 h a tiempo o moderadamente atrasado (>3 h de adelanto): sale', () => {
    expect(
      reminderStaleReason('reminder_24h', null, starts, starts - 24 * HOUR),
    ).toBeNull();
    expect(
      reminderStaleReason('reminder_24h', null, starts, starts - 4 * HOUR),
    ).toBeNull();
  });

  it('24 h atrasado hasta <=3 h de la cita: suprimido (pegado al de 2 h)', () => {
    expect(
      reminderStaleReason('reminder_24h', null, starts, starts - 2.5 * HOUR),
    ).toContain('pegado al recordatorio de 2 h');
    expect(
      reminderStaleReason('reminder_24h', null, starts, starts - 3 * HOUR),
    ).not.toBeNull();
  });

  it('2 h con >=15 min de adelanto sale; con <15 min se suprime', () => {
    expect(
      reminderStaleReason('reminder_2h', null, starts, starts - 30 * 60_000),
    ).toBeNull();
    expect(
      reminderStaleReason('reminder_2h', null, starts, starts - 15 * 60_000),
    ).toBeNull();
    expect(
      reminderStaleReason('reminder_2h', null, starts, starts - 10 * 60_000),
    ).toContain('menos de 15 min');
  });

  it('sin kind (fila vieja) infiere del adelanto programado; otro kind no suprime', () => {
    const scheduled24 = new Date(starts - 24 * HOUR).toISOString();
    expect(
      reminderStaleReason(undefined, scheduled24, starts, starts - 2 * HOUR),
    ).not.toBeNull();
    const scheduled2 = new Date(starts - 2 * HOUR).toISOString();
    expect(
      reminderStaleReason(null, scheduled2, starts, starts - 5 * 60_000),
    ).not.toBeNull();
    expect(
      reminderStaleReason('confirmation', null, starts, starts - 60_000),
    ).toBeNull();
  });
});

describe('texto honesto de canales', () => {
  const base = {
    patientName: 'Paciente Sintética Ejemplo',
    serviceName: 'Chequeo sintético',
    doctorName: 'Dra. Ejemplo Sintética',
    date: 'miércoles, 6 de enero de 2027',
    time: '4:40 p.m.',
    code: 'PM-SINT01',
    address: 'Plaza Ejemplo 20',
    email: EMAIL,
  };

  it('confirmación por Messenger: correo garantizado, Messenger condicionado a 24 h', () => {
    const text = buildAppointmentConfirmation({ ...base, emailNote: true });
    expect(text).toContain(
      'Su confirmación y sus recordatorios le llegan a su correo.',
    );
    expect(text).toContain(
      'Por Messenger solo podemos recordarle si nos escribió en las últimas 24 horas.',
    );
    expect(hasInformalTu(text)).toBe(false);
  });

  it('recordatorio por Messenger no dice «su confirmación»', () => {
    const text = buildAppointmentConfirmation({
      ...base,
      emailNote: true,
      reminder: true,
    });
    expect(text).toContain('Este recordatorio también le llega a su correo.');
    expect(text).not.toContain('Su confirmación también');
    expect(hasInformalTu(text)).toBe(false);
  });

  it('confirmación por correo: recordatorios por correo, Messenger condicionado', () => {
    const text = buildAppointmentConfirmation({
      ...base,
      remindersNote: true,
    });
    expect(text).toContain(
      'Sus recordatorios le llegarán por este correo; por Messenger solo si nos escribió en las últimas 24 horas.',
    );
    expect(hasInformalTu(text)).toBe(false);
  });
});

/* Procesador con D1 falso: un job Messenger por escenario. */

interface Scenario {
  templateKey: string;
  kind: string;
  startsAt: Date;
  scheduledAt: Date;
  lastInboundAt: Date | null;
  patientEmail: string | null;
}

function makeDb(s: Scenario) {
  const job: Record<string, unknown> = {
    id: 'job-sint-1',
    tenant_id: 'tenant-sint',
    appointment_id: 'appt-sint',
    patient_id: 'pat-sint',
    template_key: s.templateKey,
    channel: 'messenger',
    recipient: PSID,
    payload_json: JSON.stringify({
      kind: s.kind,
      startsAt: s.startsAt.toISOString(),
    }),
    scheduled_at: s.scheduledAt.toISOString(),
    status: 'pending',
    attempts: 0,
    max_attempts: 3,
    idempotency_key: 'appt-sint:sint:messenger',
    locked_at: null,
  };
  const state: Record<string, unknown> = {
    status: 'confirmed',
    starts_at: s.startsAt.toISOString(),
    notify_channel: 'messenger',
    consent_given: 1,
    patient_id: 'pat-sint',
    patient_email: s.patientEmail,
    patient_psid: PSID,
    tenant_slug: 'clinica-sint',
  };
  const finishes: unknown[][] = [];
  const logs: unknown[][] = [];
  const db = {
    prepare(sql: string) {
      let binds: unknown[] = [];
      const stmt = {
        bind(...b: unknown[]) {
          binds = b;
          return stmt;
        },
        async first() {
          if (sql.includes('FROM notification_templates')) return null;
          if (sql.includes('AS tenant_slug')) return state;
          if (sql.includes('FROM consents')) return null;
          if (sql.includes('FROM messages')) {
            if (sql.includes("m.direction = 'outbound'")) return null;
            return s.lastInboundAt
              ? { at: s.lastInboundAt.toISOString() }
              : null;
          }
          if (sql.includes('FROM notification_logs')) return null;
          if (sql.includes('FROM tenants')) {
            return { slug: 'clinica-sint', timezone: 'America/Mexico_City' };
          }
          if (sql.includes('SELECT a.code')) {
            return {
              code: 'PM-SINT01',
              starts_at: s.startsAt.toISOString(),
              service_name: 'Chequeo sintético',
              clinic_name: 'Consultorio Ejemplo',
              clinic_address: 'Plaza Ejemplo 20',
              clinic_phone: null,
              clinic_email: null,
              doctor_name: 'Dra. Ejemplo Sintética',
              patient_name: 'Paciente Sintética Ejemplo',
              patient_email: EMAIL,
            };
          }
          return null;
        },
        async all() {
          if (sql.includes("channel = 'email'")) return { results: [] };
          if (sql.includes('FROM notification_jobs')) {
            return { results: [job] };
          }
          return { results: [] };
        },
        async run() {
          if (sql.includes('INSERT INTO notification_logs')) {
            logs.push(binds);
          }
          if (
            sql.includes('UPDATE notification_jobs') &&
            sql.includes('SET status = ?')
          ) {
            finishes.push(binds);
          }
          return {
            meta: {
              changes: sql.includes("SET status = 'processing'") ? 1 : 0,
            },
          };
        },
      };
      return stmt;
    },
  };
  return { db: db as unknown as D1Database, finishes, logs };
}

function makeEnv(db: D1Database): IntegrationEnv {
  return {
    DB: db,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    APP_BASE_URL: 'https://clinica.example',
    ZAPIER_BRIDGE_SECRET: 'secreto-puente-zapier-de-prueba-123456',
    ZAPIER_OUTBOUND_WEBHOOK_URL:
      'https://hooks.zapier.com/hooks/catch/123456/abcdef/',
    RESEND_API_KEY: 'clave-resend-prueba-local',
    RESEND_FROM_EMAIL: 'Consultorio Ejemplo <citas@clinica.example>',
  };
}

const resendOk = async (): Promise<Response> =>
  new Response(JSON.stringify({ id: 'msg-sint' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

describe('procesador: métricas y terminales de ventana/timeout/frescura', () => {
  it('recordatorio 24 h atrasado a 2.5 h de la cita: staleReminder, cero fetch', async () => {
    const fetchMock = vi.fn(resendOk);
    vi.stubGlobal('fetch', fetchMock);
    const { db, finishes } = makeDb({
      templateKey: 'appointment_reminder',
      kind: 'reminder_24h',
      startsAt: new Date(NOW.getTime() + 2.5 * HOUR),
      scheduledAt: new Date(NOW.getTime() - 21.5 * HOUR),
      lastInboundAt: new Date(NOW.getTime() - HOUR),
      patientEmail: EMAIL,
    });
    const summary = await processNotificationJobs(makeEnv(db), NOW);
    expect(summary).toMatchObject({
      processed: 1,
      sent: 0,
      cancelled: 1,
      staleReminder: 1,
      skippedWindow: 0,
      unknownMaybeSent: 0,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(finishes[0]?.[0]).toBe('cancelled');
    expect(String(finishes[0]?.[3])).toContain('pegado al recordatorio');
  });

  it('fuera de ventana con rescate a correo: skippedWindow cuenta igual', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('api.resend.com');
      return resendOk();
    });
    vi.stubGlobal('fetch', fetchMock);
    const { db } = makeDb({
      templateKey: 'appointment_confirmation',
      kind: 'confirmation',
      startsAt: new Date(NOW.getTime() + 48 * HOUR),
      scheduledAt: NOW,
      lastInboundAt: new Date(NOW.getTime() - 25 * HOUR),
      patientEmail: EMAIL,
    });
    const summary = await processNotificationJobs(makeEnv(db), NOW);
    expect(summary).toMatchObject({
      sent: 1,
      skipped: 0,
      skippedWindow: 1,
      fallbackEmail: 1,
      unknownMaybeSent: 0,
      retried: 0,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('timeout Zapier sin correo de rescate: unknown terminal, sin reintento', async () => {
    const fetchMock = vi.fn(async () => {
      throw timeoutError();
    });
    vi.stubGlobal('fetch', fetchMock);
    const { db, finishes } = makeDb({
      templateKey: 'appointment_confirmation',
      kind: 'confirmation',
      startsAt: new Date(NOW.getTime() + 48 * HOUR),
      scheduledAt: NOW,
      lastInboundAt: new Date(NOW.getTime() - HOUR),
      patientEmail: null,
    });
    const summary = await processNotificationJobs(makeEnv(db), NOW);
    expect(summary).toMatchObject({
      sent: 0,
      failed: 1,
      retried: 0,
      unknownMaybeSent: 1,
      skippedWindow: 0,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(finishes[0]?.[0]).toBe('failed');
    expect(String(finishes[0]?.[3])).toContain('unknown_maybe_sent');
  });

  it('timeout Zapier con rescate a correo: sent por correo, unknown contado, sin reenviar Messenger', async () => {
    const urls: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      urls.push(url);
      if (url.includes('hooks.zapier.com')) throw timeoutError();
      return resendOk();
    });
    vi.stubGlobal('fetch', fetchMock);
    const { db, finishes } = makeDb({
      templateKey: 'appointment_confirmation',
      kind: 'confirmation',
      startsAt: new Date(NOW.getTime() + 48 * HOUR),
      scheduledAt: NOW,
      lastInboundAt: new Date(NOW.getTime() - HOUR),
      patientEmail: EMAIL,
    });
    const summary = await processNotificationJobs(makeEnv(db), NOW);
    expect(summary).toMatchObject({
      sent: 1,
      failed: 0,
      retried: 0,
      unknownMaybeSent: 1,
      fallbackEmail: 1,
    });
    expect(urls.filter((u) => u.includes('hooks.zapier.com'))).toHaveLength(1);
    expect(urls.filter((u) => u.includes('api.resend.com'))).toHaveLength(1);
    expect(finishes[0]?.[0]).toBe('sent');
    expect(String(finishes[0]?.[3])).toContain('unknown_maybe_sent');
  });
});
