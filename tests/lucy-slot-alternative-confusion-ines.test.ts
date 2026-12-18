/**
 * Regresión Lucy 2026-12-17 (datos sintéticos): el viernes 18 a las
 * 7:20 p.m. se ocupó, Inés ofreció solo 8:00 p.m. en lista y la
 * paciente aceptó «Esta bien a las 8». El flujo no tomó ese horario,
 * volvió a intentar el 7:20 y repitió el mismo bloque ante «???!»
 * y el sticker 🤷🏻‍♀️. La aceptación de la lista manda, la confusión
 * se explica simple y ningún dato se vuelve a pedir.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bookingConfusionReply,
  bookingFlowState,
  isBookingConfusionSignal,
  offeredSlotChoiceReply,
  parseAssistantOfferedSlots,
  parseNaturalSlotChoice,
  runAssistant,
  type ToolContext,
} from '../worker/integrations/deepseek';
import type { IntegrationEnv } from '../worker/integrations/types';

const TODAY = '2026-12-17'; // jueves America/Mexico_City

const OFFER_ONE =
  'Disculpe 🙏 El horario del viernes 18 de diciembre a las 7:20 p.m. acaba de ocuparse y ya no se lo puedo apartar.\n' +
  'El viernes 18 de diciembre tengo estos horarios reales:\n' +
  '• 8:00 p.m.\n' +
  'Ya tengo sus datos, no necesita repetirlos. ¿Cuál le acomoda?';

const OFFER_ONE_SIMPLE =
  'Disculpe 🙏 El horario del viernes 18 de diciembre a las 7:20 p.m. acaba de ocuparse y ya no se lo puedo apartar.\n' +
  'El único lugar disponible es el viernes 18 de diciembre a las 8:00 p.m.\n' +
  'Ya tengo sus datos, no necesita repetirlos. ¿Le aparto ese horario? Responda Sí o No.';

const COLLECTED = {
  fullName: 'Ana María López García',
  phone: '4770000000',
  email: 'paciente.sintetica@example.com',
  coverage: 'RED MEDICA',
  visitType: 'Primera vez',
  slotDate: '2026-12-18',
  slotTime: '19:20',
  slotLabel: 'viernes 18 de diciembre a las 7:20 p.m.',
};

const history = [
  {
    role: 'assistant' as const,
    content:
      'Perfecto 😊 Le anoto el viernes 18 de diciembre a las 7:20 p.m. 👩 ¿Me deja su nombre completo?',
  },
  { role: 'user' as const, content: 'Ana María López García' },
  {
    role: 'assistant' as const,
    content: 'Gracias 🙏 🔁 ¿Es paciente recurrente o es su primera vez?',
  },
  { role: 'user' as const, content: 'Primera vez' },
  { role: 'assistant' as const, content: OFFER_ONE },
];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Lucy: alternativa ofrecida aceptada + confusión', () => {
  it('parsea solo el 8:00 ofrecido, nunca el 7:20 ocupado', () => {
    expect(parseAssistantOfferedSlots(OFFER_ONE, TODAY)).toEqual([
      {
        label: 'viernes 18 de diciembre a las 8:00 p.m.',
        date: '2026-12-18',
        time: '20:00',
      },
    ]);
    expect(parseAssistantOfferedSlots(OFFER_ONE_SIMPLE, TODAY)).toEqual([
      {
        label: 'viernes 18 de diciembre a las 8:00 p.m.',
        date: '2026-12-18',
        time: '20:00',
      },
    ]);
  });

  it('«Esta bien a las 8» manda sobre el intake durable 7:20', () => {
    const state = bookingFlowState(
      history,
      'Esta bien a las 8',
      COLLECTED,
      TODAY,
    );
    expect(state.active).toBe(true);
    expect(state.slotDate).toBe('2026-12-18');
    expect(state.slotTime).toBe('20:00');
    expect(state.has).toEqual({
      nombre: true,
      telefono: true,
      correo: true,
      cobertura: true,
      visita: true,
    });

    const reply = offeredSlotChoiceReply(
      history,
      'Esta bien a las 8',
      COLLECTED,
      TODAY,
    );
    // Resumen final: horario una sola vez, sin «Le anoto…» + resumen.
    expect(reply).toContain('¿Confirmo su cita del viernes 18 de diciembre a las 8:00 p.m.');
    expect(reply?.match(/viernes 18/g)).toHaveLength(1);
    expect(reply).toContain('aviso de privacidad');
    expect(reply).not.toMatch(
      /7:20|acaba de ocuparse|nombre completo|teléfono|correo electrónico|RED MEDICA o particular|recurrente/i,
    );
  });

  it('variantes de aceptación de la lista; pregunta no elige', () => {
    for (const text of ['Sí', 'Si está bien', 'a las 8', 'la de las 8', '8:00', '8']) {
      const state = bookingFlowState(history, text, COLLECTED, TODAY);
      expect(state.slotTime, text).toBe('20:00');
    }
    const question = bookingFlowState(
      history,
      '¿A las 8 hay lugar?',
      COLLECTED,
      TODAY,
    );
    expect(question.slotTime).toBe('19:20');
  });

  it('con varias opciones la hora explícita elige y el «sí» no adivina', () => {
    const multiHistory = [
      ...history.slice(0, -1),
      {
        role: 'assistant' as const,
        content:
          'El viernes 18 de diciembre tengo estos horarios reales:\n• 6:40 p.m.\n• 8:00 p.m.\n¿Cuál le acomoda?',
      },
    ];
    expect(
      bookingFlowState(multiHistory, 'la de las 8', COLLECTED, TODAY)
        .slotTime,
    ).toBe('20:00');
    expect(
      bookingFlowState(multiHistory, 'Sí', COLLECTED, TODAY).slotTime,
    ).toBe('19:20');
  });

  it('relato humano «me dijeron k quedó… viernes a las 8» manda', () => {
    expect(
      parseNaturalSlotChoice(
        'Me dijeron k quedó la cita para el viernes a las 8',
        TODAY,
      ),
    ).toMatchObject({ date: '2026-12-18', time: '20:00' });
  });

  it('«???!» y 🤷🏻‍♀️ se explican simple, sin repetir el bloque', () => {
    for (const text of ['???!', '🤷🏻‍♀️', 'no entiendo']) {
      expect(isBookingConfusionSignal(text), text).toBe(true);
      const reply = bookingConfusionReply(history, text, COLLECTED, TODAY);
      expect(reply, text).toContain('Se lo explico simple');
      expect(reply, text).toContain('viernes 18 de diciembre a las 8:00 p.m.');
      expect(reply, text).toContain('Responda Sí o No');
      expect(reply, text).not.toMatch(/horarios reales|¿Cuál le acomoda/);
    }
  });

  it('confusión tras aceptar resume solo la confirmación', () => {
    const acceptedHistory = [
      ...history,
      { role: 'user' as const, content: 'Esta bien a las 8' },
      {
        role: 'assistant' as const,
        content:
          'Perfecto 😊 Le anoto el viernes 18 de diciembre a las 8:00 p.m. Solo falta su confirmación: ¿Confirmo su cita del viernes 18 de diciembre a las 8:00 p.m. y el aviso de privacidad? Responda Sí.',
      },
    ];
    const reply = bookingConfusionReply(
      acceptedHistory,
      '🤷🏻‍♀️',
      { ...COLLECTED, slotTime: '20:00' },
      TODAY,
    );
    expect(reply).toContain('su cita sería el viernes 18 de diciembre a las 8:00 p.m.');
    expect(reply).toContain('responda Sí');
    expect(reply).not.toMatch(/7:20|acaba de ocuparse|horarios reales/);
  });

  it('runAssistant: aceptación determinista sin modelo ni repetición', async () => {
    vi.useFakeTimers();
    // 2026-12-17 13:45 CST = 19:45 UTC.
    vi.setSystemTime(new Date('2026-12-17T19:45:00Z'));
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
    // Historial con datos sintéticos completos en el chat.
    const fullHistory = [
      history[0],
      history[1],
      { role: 'user' as const, content: '4770000000' },
      { role: 'user' as const, content: 'paciente.sintetica@example.com' },
      { role: 'user' as const, content: 'IMSS' },
      history[2],
      history[3],
      history[4],
    ];
    const result = await runAssistant(
      env,
      ctx,
      'Esta bien a las 8',
      fullHistory,
    );
    expect(result.status).toBe('ok');
    expect(result.reply).toContain('8:00 p.m.');
    expect(result.reply).toContain('aviso de privacidad');
    expect(result.reply).not.toMatch(/acaba de ocuparse|¿Cuál le acomoda/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
