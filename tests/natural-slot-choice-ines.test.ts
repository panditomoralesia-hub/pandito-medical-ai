/**
 * Regresión Nadia 2026-12-16: Inés ofreció viernes 18 (7:20/8:00) y
 * lunes 21 (6:00/6:40/7:20), luego mandó ubicación preguntando si
 * confirmaba alguno. Nadia eligió natural: «Me gustaría la del
 * lunes 21 de diciembre a las 6:40» y Inés pidió que repitiera.
 * La elección se parsea en servidor, manda sobre la lista ofrecida
 * y la respuesta anota el horario pidiendo el siguiente dato.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bookingContinuationFallback,
  bookingFlowState,
  naturalSlotChoiceReply,
  parseNaturalSlotChoice,
  runAssistant,
  type ToolContext,
} from '../worker/integrations/deepseek';
import type { IntegrationEnv } from '../worker/integrations/types';

const TODAY = '2026-12-16'; // miércoles America/Mexico_City

const history = [
  {
    role: 'assistant' as const,
    content:
      'Tengo disponibilidad:\n📅 Viernes 18 de diciembre: 🕐 7:20 p.m. y 8:00 p.m.\n📅 Lunes 21 de diciembre: 🕐 6:00 p.m., 6:40 p.m. y 7:20 p.m.\n\n¿Cuál horario le acomoda?',
  },
  {
    role: 'assistant' as const,
    content:
      'Nos encontramos en 📍 Plaza de la Paz núm. 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto. 😊 ¿Le confirmo alguno de los horarios que le compartí?',
  },
];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('elección natural de horario (Nadia 2026-12-16)', () => {
  it('caso exacto: «Me gustaría la del lunes 21… a las 6:40»', () => {
    const userText = 'Me gustaría la del lunes 21 de diciembre a las 6:40';
    expect(parseNaturalSlotChoice(userText, TODAY)).toEqual({
      label: 'lunes 21 de diciembre a las 6:40 p.m.',
      date: '2026-12-21',
      time: '18:40',
    });
    const state = bookingFlowState(history, userText, null, TODAY);
    expect(state.active).toBe(true);
    // No se queda con el primer horario ofrecido (viernes 18 7:20).
    expect(state.slotLabel).toBe('lunes 21 de diciembre a las 6:40 p.m.');
    expect(state.slotDate).toBe('2026-12-21');
    expect(state.slotTime).toBe('18:40');

    const reply = naturalSlotChoiceReply(history, userText, null, TODAY);
    expect(reply).toContain('Le anoto el lunes 21 de diciembre a las 6:40 p.m.');
    expect(reply).toContain('¿Me deja su nombre completo?');
    expect(reply).not.toContain('p.m..');
    expect(reply).not.toMatch(/repita|911|\$1,200|agendar aquí/i);
    // La continuación de captura ya no repite el horario: solo
    // acuse corto y siguiente pregunta (2026-12-17).
    const continuation = bookingContinuationFallback(history, userText, null, TODAY);
    expect(continuation).toContain('nombre completo');
    expect(continuation).not.toContain('lunes 21');
    expect(continuation).not.toContain('Seguimos con el');
  });

  it('runAssistant responde determinista sin modelo', async () => {
    vi.useFakeTimers();
    // 2026-12-16 20:27 CST = 2026-12-17 02:27 UTC.
    vi.setSystemTime(new Date('2026-12-17T02:27:00Z'));
    const fetchMock = vi.fn(async () => {
      throw new Error('no debe llamar al modelo');
    });
    vi.stubGlobal('fetch', fetchMock);
    const db = {
      prepare() {
        const stmt = {
          bind: () => stmt,
          first: async () => null,
          all: async () => ({ results: [] }),
          run: async () => ({ meta: { changes: 0 } }),
        };
        return stmt;
      },
    };
    const env = {
      DB: db,
      TIMEZONE: 'America/Mexico_City',
      APP_BASE_URL: 'https://app.recepcionmedica.com',
    } as unknown as IntegrationEnv;
    const ctx: ToolContext = {
      tenantId: 'tenant-test',
      tenantSlug: 'ginecologia',
      clinicName: 'Ginecología Integral Gto',
      aiSettings: { enabled: true },
    };
    const result = await runAssistant(
      env,
      ctx,
      'Me gustaría la del lunes 21 de diciembre a las 6:40',
      history,
    );
    expect(result.status).toBe('ok');
    expect(result.reply).toContain('lunes 21 de diciembre a las 6:40 p.m.');
    expect(result.reply).toContain('nombre completo');
    expect(result.reply).not.toContain('repita');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('variantes naturales de elección', () => {
    const variants: [string, string, string][] = [
      ['Me gustaría agendar el lunes 21 de diciembre 6:40 pm', '2026-12-21', '18:40'],
      ['Quiero el lunes 21 a las 6:40', '2026-12-21', '18:40'],
      ['Prefiero la del viernes 18 de diciembre a las 8', '2026-12-18', '20:00'],
      ['La del lunes a las 6', '2026-12-21', '18:00'],
      ['Lunes a las 6:40', '2026-12-21', '18:40'],
      ['Me queda el 21 de diciembre a las 7:20 p.m.', '2026-12-21', '19:20'],
      ['Quisiera el 21/12 a las 18:40', '2026-12-21', '18:40'],
      ['Agéndeme el jueves 17 de diciembre a las 5:20', '2026-12-17', '17:20'],
    ];
    for (const [text, date, time] of variants) {
      const parsed = parseNaturalSlotChoice(text, TODAY);
      expect(parsed?.date, text).toBe(date);
      expect(parsed?.time, text).toBe(time);
    }
  });

  it('con datos parciales pide solo el siguiente, sin repetir', () => {
    const collected = { fullName: 'Paciente Sintética Prueba' };
    const reply = naturalSlotChoiceReply(
      history,
      'Me gustaría la del lunes 21 de diciembre a las 6:40',
      collected,
      TODAY,
    );
    expect(reply).toContain('Le anoto el lunes 21 de diciembre a las 6:40 p.m.');
    expect(reply).toContain('teléfono de WhatsApp o móvil');
    expect(reply).not.toContain('nombre completo');
  });

  it('la elección se conserva en el siguiente turno', () => {
    const nextHistory = [
      ...history,
      { role: 'user' as const, content: 'Me gustaría la del lunes 21 de diciembre a las 6:40' },
      {
        role: 'assistant' as const,
        content:
          'Perfecto 😊 Le anoto el lunes 21 de diciembre a las 6:40 p.m. 👩 ¿Me deja su nombre completo?',
      },
    ];
    const state = bookingFlowState(
      nextHistory,
      'Ana María López García',
      null,
      TODAY,
    );
    expect(state.active).toBe(true);
    expect(state.slotDate).toBe('2026-12-21');
    expect(state.slotTime).toBe('18:40');
    expect(
      bookingContinuationFallback(
        nextHistory,
        'Ana María López García',
        null,
        TODAY,
      ),
    ).toContain('teléfono de WhatsApp o móvil');
  });

  it('no confunde pregunta, cancelación, fin de semana ni hora inválida', () => {
    const notChoices = [
      '¿Tienen el lunes 21 de diciembre a las 6:40?',
      '¿Hay disponibilidad el lunes 21 a las 6:40?',
      'Quiero cancelar mi cita del lunes 21 de diciembre a las 6:40',
      'Quiero cambiar mi cita al lunes 21 de diciembre a las 6:40',
      'Me gustaría el sábado 19 de diciembre a las 6:40',
      'Me gustaría el lunes 21 de diciembre a las 6:30',
      'Me gustaría el lunes 14 de diciembre a las 6:40',
      '¿Cuánto cuesta el chequeo?',
    ];
    for (const text of notChoices) {
      expect(parseNaturalSlotChoice(text, TODAY), text).toBeNull();
    }
  });
});
