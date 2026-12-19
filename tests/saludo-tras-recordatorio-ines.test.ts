/**
 * Captura 2026-12-17: tras el recordatorio de su cita la paciente
 * escribió «Buenas tardes» e Inés contestó «¿Me repite su pregunta
 * para ayudarle bien?». Regla: saludo tras confirmación/recordatorio
 * se responde con el contexto de su cita, sin pedir que repita nada.
 * Y el recordatorio ya no trae la explicación interna de la ventana
 * de 24 h de Messenger. Todo sintético, cero red, cero mensajes.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  appointmentContextGreetingReply,
  contextualFallbackMessage,
  runAssistant,
} from '../worker/integrations/deepseek';
import { buildAppointmentConfirmation } from '../worker/integrations/templates';
import { decideConversationTurn, runSimulator } from '../shared/conversational-engine';
import type { IntegrationEnv } from '../worker/integrations/types';

afterEach(() => {
  vi.unstubAllGlobals();
});

const REMINDER = [
  '⏰ ¡Hola! Le recordamos su cita de hoy 😊',
  '',
  '👩 Paciente: Paciente Sintética Ejemplo',
  '🩺 Servicio: Chequeo ginecológico completo',
  '📅 Fecha: jueves, 18 de diciembre de 2026',
  '🕐 Hora: 8:00 p.m.',
  '📍 Dirección: Plaza Ejemplo 20',
  '🎟️ Folio: PM-SINT01',
  '',
  '💬 ¿Necesita cancelar o reagendar?',
  'Escríbanos por Messenger y le ayudamos 😊',
  '',
  '¡Le esperamos! 🌸',
].join('\n');

const CONFIRMATION = REMINDER.replace(
  '⏰ ¡Hola! Le recordamos su cita de hoy 😊',
  '✅ ¡Listo! Su cita quedó reservada 😊',
);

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

function makeEnv() {
  const prepare = (sql: string) => {
    const stmt = {
      bind: () => stmt,
      first: async () =>
        /FROM tenants/.test(sql)
          ? { id: 'tenant-sint', slug: 'demo', name: 'Demo', status: 'active', timezone: 'America/Mexico_City', is_demo: 0 }
          : null,
      all: async () => ({ results: [], success: true, meta: { changes: 0 } }),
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
  } as unknown as IntegrationEnv;
}

describe('saludo tras recordatorio/confirmación', () => {
  it('caso exacto: «Buenas tardes» tras recordatorio responde con su cita', () => {
    const reply = appointmentContextGreetingReply('Buenas tardes', [
      { role: 'assistant', content: REMINDER },
    ]);
    expect(reply).toBe(
      'Buenas tardes 😊 ¿Todo correcto con su cita del jueves, 18 de diciembre de 2026 a las 8:00 p.m. o necesita algún cambio?',
    );
    expect(reply).not.toMatch(/repita|pregunta|Soy Inés|\$1,200/);
  });

  it('tras confirmación también, con el saludo que ella usó', () => {
    expect(
      appointmentContextGreetingReply('Hola', [
        { role: 'assistant', content: CONFIRMATION },
      ]),
    ).toContain('¿Todo correcto con su cita del jueves, 18 de diciembre de 2026');
    expect(
      appointmentContextGreetingReply('Buenas noches', [
        { role: 'assistant', content: REMINDER },
      ]),
    ).toMatch(/^Buenas noches 😊/);
  });

  it('sin aviso de cita como último mensaje no secuestra el saludo', () => {
    expect(
      appointmentContextGreetingReply('Buenas tardes', [
        { role: 'assistant', content: '👩 ¿Me deja su nombre completo?' },
      ]),
    ).toBeNull();
    expect(appointmentContextGreetingReply('Buenas tardes', [])).toBeNull();
    expect(
      appointmentContextGreetingReply('Buenas tardes, quiero cancelar', [
        { role: 'assistant', content: REMINDER },
      ]),
    ).toBeNull();
  });

  it('runAssistant: no llama al modelo ni pide repetir', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = await runAssistant(
      makeEnv(),
      {
        tenantId: 'tenant-sint',
        tenantSlug: 'demo',
        conversationId: 'conv-sint',
        psid: '1234567890123456',
        aiSettings: settings,
      },
      'Buenas tardes',
      [{ role: 'assistant', content: REMINDER }],
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toContain('Todo correcto con su cita');
    expect(result.reply).not.toMatch(/repita|pregunta para ayudarle/);
  });

  it('motor/simulador: saludo con cita registrada usa contexto', () => {
    const decision = decideConversationTurn('Buenas tardes', {
      appointmentLabel: 'del jueves 18 de diciembre a las 8:00 p.m.',
    });
    expect(decision.intent).toBe('greeting');
    expect(decision.action).toBe('keep_appointment');
    expect(decision.reply).toContain('Todo correcto con su cita');
    expect(decision.reply).not.toMatch(/repita|Soy Inés/);
    expect(decision.invariantViolations).toEqual([]);
    const simulator = runSimulator();
    expect(simulator).toHaveLength(100);
    expect(simulator.every((r) => r.passed)).toBe(true);
  });

  it('recordatorio y confirmación sin explicación interna de 24 h', () => {
    const base = {
      patientName: 'Paciente Sintética Ejemplo',
      serviceName: 'Chequeo ginecológico completo',
      doctorName: 'Dra. Ejemplo Sintética',
      date: 'jueves, 18 de diciembre de 2026',
      time: '8:00 p.m.',
      code: 'PM-SINT01',
      address: 'Plaza Ejemplo 20',
      email: 'paciente.sintetica@ejemplo.mx',
    };
    for (const text of [
      buildAppointmentConfirmation({ ...base, emailNote: true, reminder: true }),
      buildAppointmentConfirmation({ ...base, emailNote: true }),
      buildAppointmentConfirmation({ ...base, remindersNote: true }),
    ]) {
      expect(text).not.toContain('últimas 24 horas');
      expect(text).not.toContain('Por Messenger solo podemos recordarle');
    }
    expect(
      buildAppointmentConfirmation({ ...base, emailNote: true, reminder: true }),
    ).toContain('Este recordatorio también le llega a su correo.');
  });
});

describe('Inés 2.1 y respaldo sin modelo', () => {
  const ctx = {
    tenantId: 'tenant-sint', tenantSlug: 'demo', conversationId: 'conv-sint',
    psid: '1234567890123456', aiSettings: settings,
  };
  const link = 'https://example.test/agenda';
  const welcome = [{ role: 'assistant' as const, content: 'Hola 😊 ¿En qué le puedo ayudar?' }];

  it.each(['¿Cómo puedo agendar una cita?', 'como saco una cita', 'kiero una sita',
    'me puede agendar una cita?', '¿Cómo hago para reservar?', 'quiero cita',
    'quisiera una cita', 'hola, quiero agendar', 'como puedo aser una cita', 'cita por favor'])(
    'da un paso concreto sin modelo: %s', async text => {
      const answer = await contextualFallbackMessage(makeEnv(), ctx, link, settings, text, welcome);
      expect(answer).toMatch(/example\.test\/agenda|qué día/i);
      expect(answer).not.toMatch(/repit|quedó reservada/i);
    },
  );

  it.each(['No quiero una cita', 'quiero cambiar mi cita', 'quiero cancelar mi cita',
    '¿Cómo puedo hacer?', 'ya tengo una cita', 'quiero agendar pero tengo otra duda'])(
    'no ofrece una reserva nueva ante «%s»', async text => {
      const answer = await contextualFallbackMessage(makeEnv(), ctx, link, settings, text, welcome);
      expect(answer).not.toContain(link);
    },
  );

  it.each(['Hola, buenas tardes', 'Buenas tardes', 'Hola buenas noches', 'ola buenas tardes',
    'buenas tardes 😊', 'buen dia', 'buenas', 'Hola!', 'Buenos días', 'Buenas noches'])(
    'con motor activo y recordatorio evita otra llamada: %s', async text => {
      const network = vi.fn(async () => { throw new Error('sin red'); });
      vi.stubGlobal('fetch', network);
      const env = { ...makeEnv(), INES_COGNITIVE_MODE: 'on', DEEPSEEK_API_KEY: 'clave-sintetica-de-prueba' };
      const result = await runAssistant(env, ctx, text, [{ role: 'assistant', content: REMINDER }]);
      expect(result.reply).toContain('18 de diciembre de 2026 a las 8:00 p.m.');
      expect(network).not.toHaveBeenCalled();
    },
  );
});
