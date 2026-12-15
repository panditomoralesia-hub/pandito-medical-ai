/**
 * Definición RED MEDICA (Pandito, 2026-12-15): institución de
 * gobierno o seguro; particular paga por su cuenta. Sin inventar
 * convenios, descuentos ni cobertura. Al agendar se pregunta igual.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isRedMedicaDefinitionQuestion,
  RED_MEDICA_EXPLANATION,
  runAssistant,
} from '../worker/integrations/deepseek';
import type { IntegrationEnv } from '../worker/integrations/types';

afterEach(() => vi.unstubAllGlobals());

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

function makeEnv(): IntegrationEnv {
  const stmt = {
    bind: () => stmt,
    first: async () => null,
    all: async () => ({ results: [], success: true, meta: { changes: 0 } }),
    run: async () => ({ success: true, meta: { changes: 0 } }),
  };
  return {
    DB: { prepare: () => stmt, batch: async () => [] },
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://app.recepcionmedica.com',
    DEEPSEEK_API_KEY: 'test-key-not-real',
  } as unknown as IntegrationEnv;
}

const ctx = {
  tenantId: 'tenant-demo',
  tenantSlug: 'demo',
  conversationId: 'conv-red',
  psid: '1234567890123456',
  aiSettings: settings,
};

describe('definición RED MEDICA', () => {
  it.each([
    '¿Qué es RED MEDICA?',
    '¿Qué significa particular?',
    'No entiendo lo de RED MEDICA',
    '¿Cuál es la diferencia entre RED MEDICA y particular?',
    '¿RED MEDICA tiene convenio o descuento?',
  ])('pregunta definición: %s', (text) => {
    expect(isRedMedicaDefinitionQuestion(text)).toBe(true);
  });

  it.each(['RED MEDICA', 'particular', 'soy de RED MEDICA', 'pago particular'])(
    'respuesta directa, no definición: %s',
    (text) => {
      expect(
        isRedMedicaDefinitionQuestion(text, [
          { role: 'assistant', content: '🏥 ¿Es paciente de RED MEDICA o particular?' },
        ]),
      ).toBe(false);
    },
  );

  it('en flujo activo explica breve y vuelve a preguntar igual, cero DeepSeek', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = await runAssistant(makeEnv(), ctx, '¿Qué es eso?', [
      { role: 'user', content: 'Paciente Prueba' },
      { role: 'assistant', content: '🏥 ¿Es paciente de RED MEDICA o particular?' },
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toContain(RED_MEDICA_EXPLANATION);
    expect(result.reply).toContain('institución de gobierno o por un seguro');
    expect(result.reply).toContain('Particular es si paga por su cuenta');
    expect(result.reply).toContain('¿Su cita sería por RED MEDICA o particular?');
    expect(result.reply).not.toMatch(/convenio|descuento|cobertura|tú|quieres|puedes/i);
  });

  it('convenio/cobertura: no inventa y lo dice claro', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = await runAssistant(
      makeEnv(),
      ctx,
      '¿RED MEDICA tiene convenio, descuento o cobertura?',
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toContain(RED_MEDICA_EXPLANATION);
    expect(result.reply).toContain(
      'No tengo confirmado ningún convenio, descuento ni cobertura específica',
    );
  });

  it('solo información: explica sin insistir en agendar', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = await runAssistant(makeEnv(), ctx, '¿Qué es RED MEDICA?');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toBe(RED_MEDICA_EXPLANATION);
  });
});
