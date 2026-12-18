/**
 * «Checo mis horarios y te aviso» (2026-12-17): Inés ofreció varios
 * horarios del lunes 4 de enero, la paciente NO eligió ninguno y
 * aun así Inés contestó como si hubiera elegido el primero (5:20)
 * y le pidió el nombre completo. Regla: si la paciente dice que
 * checa/revisa/consulta/piensa y avisa, cierre amable sin presionar,
 * sin pedir datos y sin dar por elegido ningún horario. Sintético.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  bookingFlowState,
  isBookingDeferralSignal,
  parseAssistantOfferedSlots,
  runAssistant,
} from '../worker/integrations/deepseek';
import { decideConversationTurn } from '../shared/conversational-engine';
import { looksIncomplete } from '../worker/integrations/incomplete-followup';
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

function makeEnv() {
  const prepare = (sql: string) => {
    const stmt = {
      bind: () => stmt,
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
) {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const result = await runAssistant(
    makeEnv(),
    {
      tenantId: 'tenant-demo',
      tenantSlug: 'demo',
      conversationId: 'conv-checo-aviso',
      psid: '1234567890123456',
      aiSettings: settings,
    },
    text,
    history,
  );
  expect(fetchMock).not.toHaveBeenCalled();
  return result;
}

const OFFER =
  'Con gusto 😊 Estaremos de vacaciones del 24 de diciembre al 3 de ' +
  'enero; regresamos el lunes 4 de enero. Para ese día 📅 lunes 4 de ' +
  'enero de 2027 tengo: 🕐 5:20, 6:00, 6:40 y 7:20 p.m. ¿Cuál le acomoda?';

const HISTORY: { role: 'user' | 'assistant'; content: string }[] = [
  { role: 'user', content: 'Quiero agendar pero entrando el año' },
  { role: 'assistant', content: OFFER },
];

describe('checo y aviso: Inés no presiona', () => {
  it('reconoce la señal de diferir, con typos y variantes', () => {
    for (const text of [
      'Checo mis horarios y te aviso',
      'checo y le aviso',
      'Reviso mi agenda y le confirmo',
      'Déjeme checar y le aviso',
      'dejame rebisar y te abiso',
      'Lo pienso y le aviso',
      'Lo consulto con mi esposo y te aviso',
      'Pregunto en mi trabajo y le confirmo',
      'Luego te aviso',
      'Más tarde le aviso',
      'Necesito checar mis horarios',
      'Voy a revisar y le aviso',
      'Todavía no sé, le aviso',
      'Permítame revisar mi agenda',
    ]) {
      expect(isBookingDeferralSignal(text), text).toBe(true);
    }
  });

  it('no confunde elección, datos, llegada ni preguntas concretas', () => {
    for (const text of [
      'Checo, pero apárteme el lunes a las 5:20',
      'El lunes a las 6:00, por favor',
      'Sí, ese mero',
      'Cuando llegue le aviso',
      'Cuando esté por ahí le aviso',
      '¿Cuánto cuesta el chequeo?',
      '¿Dónde se ubican?',
      'Quiero agendar mi chequeo',
      'Checo mis resultados, ¿ya están?',
      'Le aviso si se libera un espacio',
      'Gracias',
    ]) {
      expect(isBookingDeferralSignal(text), text).toBe(false);
    }
  });

  it('la lista ofrecida no se convierte en horario elegido', () => {
    const offered = parseAssistantOfferedSlots(OFFER, '2026-12-17');
    expect(offered.map((s) => `${s.date} ${s.time}`)).toEqual([
      '2027-01-04 17:20',
      '2027-01-04 18:00',
      '2027-01-04 18:40',
      '2027-01-04 19:20',
    ]);
    const state = bookingFlowState(
      HISTORY,
      'Checo mis horarios y te aviso',
      null,
      '2026-12-17',
    );
    expect(state.slotDate).toBeNull();
    expect(state.slotTime).toBeNull();
    expect(state.slotLabel).toBeNull();
  });

  it('caso exacto: cierra amable, sin pedir nombre ni asumir 5:20', async () => {
    const result = await reply('Checo mis horarios y te aviso', HISTORY);
    expect(result.reply).toBe(
      'Claro, con gusto 😊 Cuando revise me avisa y le confirmo el horario que le acomode.',
    );
    expect(result.reply).not.toMatch(
      /nombre completo|teléfono|correo|seguimos con|5:20|apartad/i,
    );
    expect(result.transferredToHuman).toBe(false);
    expect(result.toolsUsed).toEqual([]);
    // Y el seguimiento automático no la persigue tras diferir.
    expect(looksIncomplete(result.reply)).toBe(false);
  });

  it('diferir a mitad de datos tampoco sigue pidiendo el dato', async () => {
    const result = await reply('Déjeme checar y le aviso', [
      { role: 'user', content: 'Quiero el lunes a las 6:00 p.m.' },
      {
        role: 'assistant',
        content: 'Perfecto 😊 Le anoto el lunes a las 6:00 p.m.\n👩 ¿Me deja su nombre completo?',
      },
    ]);
    expect(result.reply).toContain('Cuando revise me avisa');
    expect(result.reply).not.toMatch(/nombre completo|teléfono|correo/i);
  });

  it('motor conversacional: cierre sin presionar en flujo activo', () => {
    const decision = decideConversationTurn('Checo mis horarios y te aviso', {
      activeFlow: true,
      knownFacts: { slotLabel: 'lunes 4 de enero 5:20 p.m.' },
    });
    expect(decision.action).toBe('close_politely');
    expect(decision.canBook).toBe(false);
    expect(decision.reply).toContain('Cuando revise me avisa');
    expect(decision.reply).not.toMatch(/nombre|teléfono|correo|5:20/i);
    expect(decision.invariantViolations).toEqual([]);
  });

  it('el webhook enruta el diferir como determinista (IA apagada/sin clave)', () => {
    const webhooks = readFileSync(
      join(process.cwd(), 'worker/routes/webhooks.ts'),
      'utf8',
    );
    expect(webhooks).toContain('isBookingDeferralSignal(text)');
  });
});
