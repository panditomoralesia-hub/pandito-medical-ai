/**
 * Caso Jacqueline 2026-12-17: «No, no tengo cita, pero si se
 * desocupara un espacio agradecería muchísimo me pudiera considerar»
 * e Inés contestó que no manejaban lista de espera. La lista sí
 * existe: debe anotarla en servidor, pedir solo el dato faltante y
 * nunca repetir nombre/teléfono/correo ya dados.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isWaitlistRequest,
  runAssistant,
  validateAssistantReply,
} from '../worker/integrations/deepseek';
import type { IntegrationEnv } from '../worker/integrations/types';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const settings = {
  enabled: true,
  assistantName: 'Inés Carranza',
  mainOffer: {
    name: 'Chequeo ginecológico completo',
    priceCents: 120000,
    priceLabel: '$1,200 MXN',
    pricePermanent: true,
    doctor: 'Dra. Blanca Carranza',
    schedule: {
      days: 'lunes a viernes',
      startTimes: ['16:40', '17:20', '18:00', '18:40', '19:20', '20:00'],
      lastAppointmentEnds: '20:40',
    },
  },
} as never;

const JACQUELINE =
  'No, no tengo cita un pero si se desocupará un espacio enserio agradecería muchisimo me pudiera considerar';

function makeEnv(captured: { sql: string; binds: unknown[] }[] = []) {
  const service = {
    id: 'svc-1', name: 'Chequeo', description: null,
    duration_minutes: 40, buffer_before_minutes: 0,
    buffer_after_minutes: 0, price_cents: 120000, currency: 'MXN',
    clinic_id: 'clinic-1', doctor_id: 'doc-1',
  };
  const prepare = (sql: string) => {
    const stmt = {
      bind: (...binds: unknown[]) => {
        captured.push({ sql, binds });
        return stmt;
      },
      first: async () => {
        if (/FROM tenants/.test(sql)) {
          return {
            id: 'tenant-demo', slug: 'demo', name: 'Demo',
            status: 'active', timezone: 'America/Mexico_City', is_demo: 0,
          };
        }
        if (/FROM services/.test(sql)) return service;
        if (/google_calendar_connections/.test(sql)) return null;
        if (/FROM clinics/.test(sql)) return { id: 'clinic-1' };
        if (/FROM doctors/.test(sql)) return { id: 'doc-1', clinic_id: 'clinic-1' };
        return null;
      },
      all: async () => {
        if (/FROM doctors/.test(sql)) {
          return { results: [{ id: 'doc-1', slot_minutes: 40 }], success: true, meta: { changes: 0 } };
        }
        if (/FROM business_hours/.test(sql)) {
          return {
            results: [{
              clinic_id: 'clinic-1', doctor_id: null, day_of_week: 1,
              open_time: '16:40', close_time: '20:40',
            }],
            success: true, meta: { changes: 0 },
          };
        }
        return { results: [], success: true, meta: { changes: 0 } };
      },
      run: async () => ({ success: true, meta: { changes: 1 } }),
    };
    return stmt;
  };
  return {
    DB: {
      prepare,
      batch: async (stmts: unknown[]) =>
        stmts.map(() => ({ success: true, meta: { changes: 1 } })),
    },
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://app.recepcionmedica.com',
    DEEPSEEK_API_KEY: 'test-key',
  } as unknown as IntegrationEnv;
}

async function reply(
  text: string,
  history: { role: 'user' | 'assistant'; content: string }[] = [],
  captured: { sql: string; binds: unknown[] }[] = [],
) {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const result = await runAssistant(
    makeEnv(captured),
    {
      tenantId: 'tenant-demo',
      tenantSlug: 'demo',
      conversationId: 'conv-jacqueline',
      psid: '1234567890123456',
      aiSettings: settings,
    },
    text,
    history,
  );
  expect(fetchMock).not.toHaveBeenCalled();
  return result.reply;
}

describe('lista de espera Inés', () => {
  it('reconoce el caso Jacqueline y variantes, no la negación', () => {
    expect(isWaitlistRequest(JACQUELINE)).toBe(true);
    expect(isWaitlistRequest('¿Me anota en lista de espera?')).toBe(true);
    expect(isWaitlistRequest('Si alguien cancela, ¿me avisa por favor?')).toBe(true);
    expect(isWaitlistRequest('No quiero lista de espera, gracias')).toBe(false);
    expect(isWaitlistRequest('Quiero cancelar mi cita')).toBe(false);
  });

  it('Jacqueline sin datos: sí hay lista y pide solo el nombre', async () => {
    const out = await reply(JACQUELINE, [
      {
        role: 'assistant',
        content: 'No encontré una cita próxima a su nombre 😊 ¿Me pasa su folio para revisarla?',
      },
    ]);
    expect(out).toContain('Sí la puedo anotar en lista de espera');
    expect(out).toContain('nombre completo');
    expect(out).not.toMatch(/no manejamos|no tenemos lista/i);
  });

  it('con nombre y teléfono ya dados pide solo correo, sin repetir', async () => {
    const out = await reply(JACQUELINE, [
      { role: 'assistant', content: '👩 ¿Me deja su nombre completo?' },
      { role: 'user', content: 'Jacqueline Bravo Vega' },
      { role: 'assistant', content: '📱 ¿Me deja su teléfono de WhatsApp o móvil?' },
      { role: 'user', content: '4730000000' },
    ]);
    expect(out).toContain('correo electrónico');
    expect(out).not.toMatch(/nombre completo|teléfono de WhatsApp/i);
  });

  it('datos completos: confirma privacidad una vez y al Sí anota', async () => {
    const history = [
      { role: 'assistant' as const, content: '👩 ¿Me deja su nombre completo?' },
      { role: 'user' as const, content: 'Jacqueline Bravo Vega' },
      { role: 'assistant' as const, content: '📱 ¿Me deja su teléfono de WhatsApp o móvil?' },
      { role: 'user' as const, content: '4730000000' },
      { role: 'assistant' as const, content: '📧 ¿Me deja su correo electrónico?' },
      { role: 'user' as const, content: 'jacqueline.prueba@example.com' },
    ];
    const ask = await reply(JACQUELINE, history);
    expect(ask).toContain('¿Confirmo anotarla en la lista de espera');
    expect(ask).not.toMatch(/nombre completo|teléfono|correo electrónico\?/i);

    const captured: { sql: string; binds: unknown[] }[] = [];
    const done = await reply('Sí', [
      ...history,
      { role: 'user', content: JACQUELINE },
      { role: 'assistant', content: ask },
    ], captured);
    expect(done).toContain('Ya quedó anotada en lista de espera');
    expect(done).toContain('le avisamos por aquí y por correo');
    expect(done).not.toMatch(/nombre completo|teléfono|correo electrónico\?/i);
    // El alta real en waitlist viajó a D1 con sus datos ya dados.
    const insert = captured.find((c) => /INSERT INTO waitlist/.test(c.sql));
    expect(insert).toBeTruthy();
    expect(insert?.binds).toContain('Jacqueline Bravo Vega');
    expect(insert?.binds).toContain('jacqueline.prueba@example.com');
  });


  it('Jacqueline lunes 21: agenda real manda sobre la lista abierta, sin repetir correo', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-17T16:36:47Z'));
    const out = await reply('Disculpe, si tiene aún agenda pars el lunes 21??', [
      { role: 'user', content: JACQUELINE },
      {
        role: 'assistant',
        content: 'Claro 🙏 Sí la puedo anotar en lista de espera para el jueves 17 de diciembre; si se libera un espacio le avisamos. No necesita repetir datos que ya me dejó.\n👩 ¿Me deja su nombre completo?',
      },
      { role: 'user', content: 'Mi nombre es Jacqueline Bravo Vega' },
      {
        role: 'assistant',
        content: 'Claro 🙏 Sí la puedo anotar en lista de espera para el jueves 17 de diciembre.\n📱 ¿Me deja su teléfono de WhatsApp o móvil?',
      },
      { role: 'user', content: '4730000000' },
      {
        role: 'assistant',
        content: 'Claro 🙏 Sí la puedo anotar en lista de espera para el jueves 17 de diciembre.\n📧 ¿Me deja su correo electrónico? Es para avisarle si se libera el espacio.',
      },
    ]);
    expect(out).toContain('lunes 21 de diciembre');
    expect(out).toMatch(/4:40/);
    expect(out).toContain('Ya tengo su nombre y teléfono');
    expect(out).not.toMatch(/lista de espera|correo electrónico/i);
  });

  it('aviso por WhatsApp: aclara Messenger y no repite el correo', async () => {
    const out = await reply('Si me pudieran avisar por whats app por favor 🙏🏻', [
      { role: 'user', content: JACQUELINE },
      {
        role: 'assistant',
        content: 'Claro 🙏 Sí la puedo anotar en lista de espera para hoy.\n👩 ¿Me deja su nombre completo?',
      },
      { role: 'user', content: 'Jacqueline Bravo Vega' },
      {
        role: 'assistant',
        content: '📱 ¿Me deja su teléfono de WhatsApp o móvil?',
      },
      { role: 'user', content: '4730000000' },
      {
        role: 'assistant',
        content: '📧 ¿Me deja su correo electrónico? Es para avisarle si se libera el espacio.',
      },
    ]);
    expect(out).toContain('en Messenger, no por WhatsApp');
    expect(out).toContain('¿Confirmo anotarla en la lista de espera');
    expect(out).not.toMatch(/correo electrónico\?/i);
  });

  it('continuación de lista no repite la intro completa', async () => {
    const out = await reply('4730000000', [
      { role: 'user', content: JACQUELINE },
      {
        role: 'assistant',
        content: 'Claro 🙏 Sí la puedo anotar en lista de espera para hoy jueves 17 de diciembre; si se libera un espacio le avisamos. No necesita repetir datos que ya me dejó.\n👩 ¿Me deja su nombre completo?',
      },
      { role: 'user', content: 'Jacqueline Bravo Vega' },
      {
        role: 'assistant',
        content: '📱 ¿Me deja su teléfono de WhatsApp o móvil?',
      },
    ]);
    expect(out).toContain('correo electrónico');
    expect(out).not.toContain('Sí la puedo anotar en lista de espera');
    expect(out).not.toContain('No necesita repetir datos que ya me dejó');
  });

  it('validador bloquea negar la lista de espera', () => {
    expect(
      validateAssistantReply(
        'Entiendo su urgencia, pero no manejamos lista de espera ni avisos por cancelaciones.',
        settings as never,
        { requireUsted: true },
      ),
    ).toContain('lista_espera_negada');
  });
});
