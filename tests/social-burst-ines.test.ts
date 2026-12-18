/**
 * Captura 2026-12-17 20:30: «Hola cómo estás / Bien y tu / Que
 * haciendo» llegaron en <2 s, entraron al debounce, pero cada proceso
 * contestó después del lock: 3 respuestas sociales parecidas.
 * Regla: ráfaga = un turno y una respuesta breve; social repetido en
 * ventana corta no genera otra. Todo sintético, cero red real.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isPureSocialMessage,
  isSocialAssistantReply,
  runAssistant,
} from '../worker/integrations/deepseek';
import { decideConversationTurn, runSimulator } from '../shared/conversational-engine';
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

function makeEnv() {
  const prepare = (sql: string) => {
    const stmt = {
      bind: () => stmt,
      first: async () =>
        /FROM tenants/.test(sql)
          ? { id: 'tenant-sint', slug: 'ginecologia', name: 'Demo', status: 'active', timezone: 'America/Mexico_City', is_demo: 0 }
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

const ctx = {
  tenantId: 'tenant-sint',
  tenantSlug: 'ginecologia',
  conversationId: 'conv-sint',
  psid: '1234567890123456',
  aiSettings: settings,
};

describe('ráfaga social Inés', () => {
  it('detecta solo plática social, no peticiones ni urgencias', () => {
    expect(isPureSocialMessage('Hola cómo estás\nBien y tu\nQue haciendo')).toBe(true);
    expect(isPureSocialMessage('Bien y tu')).toBe(true);
    expect(isPureSocialMessage('¿Qué haciendo?')).toBe(true);
    expect(isPureSocialMessage('Hola, quiero agendar mi cita')).toBe(false);
    expect(isPureSocialMessage('Hola, ¿cuánto cuesta?')).toBe(false);
    expect(isPureSocialMessage('No puedo respirar')).toBe(false);
    expect(isPureSocialMessage('Particular')).toBe(false);
  });

  it('reconoce la respuesta social ya enviada', () => {
    expect(isSocialAssistantReply('¡Muy bien, gracias por preguntar! 😊 Aquí al pendiente del consultorio.')).toBe(true);
    expect(isSocialAssistantReply('Aquí en el consultorio, al pendiente de los mensajes 😊')).toBe(true);
    expect(isSocialAssistantReply('¿Me deja su correo electrónico?')).toBe(false);
    expect(isSocialAssistantReply('Le recordamos su cita de hoy')).toBe(false);
  });

  it('motor: ráfaga una respuesta breve; repetido reciente se suprime', () => {
    const burst = decideConversationTurn('Hola cómo estás\nBien y tu\nQue haciendo');
    expect(burst).toMatchObject({ intent: 'greeting', action: 'answer_info' });
    expect(burst.reply).toContain('Muy bien, gracias');
    expect(burst.reply).not.toMatch(/Soy Inés|repita/);
    const repeated = decideConversationTurn('Que haciendo', { recentSocialReply: true });
    expect(repeated.reply).toBe('');
    expect(repeated.reasonCodes).toContain('social_repetido_suprimido');
    const simulator = runSimulator();
    expect(simulator).toHaveLength(100);
    expect(simulator.every((r) => r.passed)).toBe(true);
  });

  it('runAssistant: turno agrupado responde una vez, sin modelo', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = await runAssistant(
      makeEnv(), ctx,
      'Hola cómo estás\nBien y tu\nQue haciendo',
      [{ role: 'assistant', content: 'Claro 😊 ¿En qué le ayudo?' }],
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toBe(
      'Muy bien, gracias 😊 Aquí al pendiente del consultorio. ¿Le ayudo con información o con su cita?',
    );
  });
});
