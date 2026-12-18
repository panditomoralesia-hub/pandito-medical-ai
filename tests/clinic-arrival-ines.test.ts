/**
 * Llegada al consultorio (2026-12-17): una paciente escribió «Ya
 * estoy por aquí» en pleno flujo de lista de espera e Inés le siguió
 * pidiendo el correo en vez de avisar al equipo. Regla determinista:
 * ya llegó = derivar a humano con pausa (mismo mecanismo que
 * humano/queja/pago) y nunca pedir datos; viene en camino = cola
 * humana sin pausar + pedir aviso al llegar. Todo sintético, cero
 * red (fetch mockeado y nunca llamado), sin datos reales.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  clinicArrivalSignal,
  runAssistant,
  transferToHumanAllowed,
} from '../worker/integrations/deepseek';
import type { IntegrationEnv } from '../worker/integrations/types';

afterEach(() => {
  vi.unstubAllGlobals();
});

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

function makeEnv(captured: { sql: string; binds: unknown[] }[] = []) {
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
        return null;
      },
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
      conversationId: 'conv-llegada',
      psid: '1234567890123456',
      aiSettings: settings,
    },
    text,
    history,
  );
  expect(fetchMock).not.toHaveBeenCalled();
  return result;
}

describe('llegada al consultorio Inés', () => {
  it('reconoce llegada ya en el consultorio, con acentos y typos', () => {
    for (const text of [
      'Ya estoy por aquí',
      'ya estoy por aqui',
      'Ya llegué',
      'ya llege',
      'ya yegue 🙏',
      'Llegué',
      'Ya estoy aquí',
      'estoy aqui',
      'Aquí estoy',
      'Estoy en el consultorio',
      'estoy en la sala de espera',
      'ya estoy en recepcion',
      'Ya vine',
      'ya bine a mi cita',
      'Acabo de llegar',
      'Hola, ya ando por aki',
      'estoi en el consultorio',
      'llevo 20 minutos esperando',
      'Ya llegamos',
    ]) {
      expect(clinicArrivalSignal(text), text).toBe('arrived');
    }
    expect(transferToHumanAllowed('Ya estoy por aquí')).toBe(true);
  });

  it('en camino no es llegada: señal aparte, sin pausa', () => {
    for (const text of [
      'Voy para allá',
      'estoy por llegar',
      'voy en camino',
      'ya casi llego',
      'voy llegando al consultorio',
      'llego en 10 minutos',
      'ya voy',
    ]) {
      expect(clinicArrivalSignal(text), text).toBe('en_route');
    }
    expect(transferToHumanAllowed('voy para allá')).toBe(false);
  });

  it('falsos positivos: futuro, otro lugar, negación, relato, doctora', () => {
    for (const text of [
      'Cuando esté por ahí le aviso',
      'cuando llegue le aviso',
      'Si llego tarde, ¿me atienden?',
      '¿A qué hora llego?',
      'Voy para allá mañana',
      'El lunes voy para allá',
      'Ya llegué a mi casa',
      'estoy en mi casa',
      'estoy por llegar a mi casa',
      'Todavía no llego',
      'No he llegado',
      'Ayer llegué tarde, ¿me reagenda?',
      '¿Ya llegó la doctora?',
      'Estoy esperando que me confirmen la cita',
      'Quiero agendar mi chequeo',
      '¿Cuánto cuesta el paquete?',
    ]) {
      expect(clinicArrivalSignal(text), text).toBeNull();
    }
  });

  it('caso exacto: «Ya estoy por aquí» en lista de espera deriva y no pide correo', async () => {
    const captured: { sql: string; binds: unknown[] }[] = [];
    const result = await reply('Ya estoy por aquí', [
      {
        role: 'user',
        content: 'Si se desocupa un espacio, ¿me pudiera considerar?',
      },
      {
        role: 'assistant',
        content:
          'Claro 🙏 Sí la puedo anotar en lista de espera para hoy; si se libera un espacio le avisamos.\n👩 ¿Me deja su nombre completo?',
      },
      { role: 'user', content: 'Mariana Torres Vega' },
      {
        role: 'assistant',
        content: 'Perfecto 🙏\n📱 ¿Me deja su teléfono de WhatsApp o móvil?',
      },
      { role: 'user', content: '4730000000' },
      {
        role: 'assistant',
        content:
          'Perfecto 🙏\n📧 ¿Me deja su correo electrónico? Es para avisarle si se libera el espacio.',
      },
    ], captured);
    expect(result.reply).toContain('Aviso al equipo que usted ya llegó');
    expect(result.reply).not.toMatch(/correo|nombre completo|teléfono|lista de espera/i);
    expect(result.transferredToHuman).toBe(true);
    expect(result.toolsUsed).toEqual(['transfer_to_human']);
    // Misma derivación existente: pausa + pending en D1.
    const pause = captured.find(
      (c) => /UPDATE conversations/.test(c.sql) && /ai_paused = 1/.test(c.sql),
    );
    expect(pause).toBeTruthy();
    expect(pause?.sql).toMatch(/status = 'pending'/);
    expect(pause?.binds).toContain('conv-llegada');
  });

  it('llegada sin flujo previo: acuse breve en usted, sin hora exacta', async () => {
    const result = await reply('Ya llegué, estoy en la sala de espera');
    expect(result.reply).toBe(
      'Perfecto 🙏 Aviso al equipo que usted ya llegó para que la atiendan en cuanto puedan. Gracias por su paciencia.',
    );
    expect(result.transferredToHuman).toBe(true);
  });

  it('en camino: cola humana sin pausar y pide aviso al llegar', async () => {
    const captured: { sql: string; binds: unknown[] }[] = [];
    const result = await reply('Voy para allá, estoy por llegar', [], captured);
    expect(result.reply).toContain('viene en camino');
    expect(result.reply).toContain('Cuando llegue, ¿me avisa por aquí');
    expect(result.reply).not.toMatch(/correo|nombre completo|teléfono/i);
    expect(result.transferredToHuman).toBe(false);
    expect(result.needsHumanQueue).toBe(true);
    // Cola sin pausa: pending con ai_paused = 0, nunca ai_paused = 1.
    const queue = captured.find(
      (c) => /UPDATE conversations/.test(c.sql) && /status = 'pending'/.test(c.sql),
    );
    expect(queue).toBeTruthy();
    expect(queue?.sql).toMatch(/ai_paused = 0/);
    expect(
      captured.some((c) => /ai_paused = 1/.test(c.sql)),
    ).toBe(false);
  });

  it('negativo en lista de espera no secuestra el flujo', async () => {
    const result = await reply('Cuando esté por ahí le aviso', [
      {
        role: 'user',
        content: 'Si se desocupa un espacio, ¿me pudiera considerar?',
      },
      {
        role: 'assistant',
        content:
          'Claro 🙏 Sí la puedo anotar en lista de espera para hoy.\n👩 ¿Me deja su nombre completo?',
      },
      { role: 'user', content: 'Mariana Torres Vega' },
      {
        role: 'assistant',
        content: 'Perfecto 🙏\n📱 ¿Me deja su teléfono de WhatsApp o móvil?',
      },
      { role: 'user', content: '4730000000' },
    ]);
    // Sigue la lista de espera (pide el correo), no deriva como llegada.
    expect(result.reply).toContain('correo electrónico');
    expect(result.transferredToHuman).toBe(false);
  });

  it('el webhook enruta la llegada como determinista (IA apagada/sin clave)', () => {
    const webhooks = readFileSync(
      join(process.cwd(), 'worker/routes/webhooks.ts'),
      'utf8',
    );
    expect(webhooks).toContain('clinicArrivalSignal(text)');
  });
});
