/**
 * Regresión Lucy 2026-12-17 22:19 CST (datos sintéticos): tras la
 * confusión del horario ocupado escribió «No entonces ya no muchas
 * gracias ....... Se supone k me avían dado la cita x k tenían el dia
 * y la hora disponible» e Inés contestó pidiendo confirmar ese mismo
 * horario. Rechazo/frustración manda antes que gracias, confusión,
 * hold, continuación, modelo y confirmación: disculpa, humano con
 * pausa, sin pedir Sí, sin ofrecer alternativas y sin inventar cita.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bookingContinuationFallback,
  bookingFlowState,
  contextualFallbackMessage,
  isBookingRejectionFrustrationSignal,
  runAssistant,
  type ToolContext,
} from '../worker/integrations/deepseek';
import type { IntegrationEnv } from '../worker/integrations/types';
import { decideConversationTurn } from '../shared/conversational-engine';

const TODAY = '2026-12-17';
const LUCY =
  'No entonces ya no muchas gracias ....... Se supone k me avían dado la cita x k tenían el dia y la hora disponible';

const COLLECTED = {
  fullName: 'Ana María López García',
  phone: '4770000000',
  email: 'paciente.sintetica@example.com',
  coverage: 'RED MEDICA',
  visitType: 'Primera vez',
  slotDate: '2026-12-18',
  slotTime: '20:00',
  slotLabel: 'viernes 18 de diciembre a las 8:00 p.m.',
};

const history = [
  {
    role: 'assistant' as const,
    content:
      'Perfecto 😊 Solo falta su confirmación: ¿Confirmo su cita del viernes 18 de diciembre a las 8:00 p.m. y el aviso de privacidad? Responda Sí.',
  },
];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function fakeEnv() {
  const statements: { sql: string; binds: unknown[] }[] = [];
  const db = {
    prepare(sql: string) {
      const stmt = {
        binds: [] as unknown[],
        bind(...args: unknown[]) {
          stmt.binds = args;
          statements.push({ sql, binds: args });
          return stmt;
        },
        first: async () => null,
        all: async () => ({ results: [] }),
        run: async () => ({ meta: { changes: 1 } }),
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
    conversationId: 'conv-test',
    psid: '123456789012345',
    aiSettings: { enabled: true },
  };
  return { env, ctx, statements };
}

describe('Lucy: rechazo/frustración nunca confirma', () => {
  it('detecta las frases de rechazo y queja de disponibilidad', () => {
    for (const text of [
      LUCY,
      'No entonces ya no',
      'Ya no muchas gracias',
      'Mejor ya no',
      'Ya no quiero la cita',
      'Ya no quiero agendar',
      'Se supone que me habían dado la cita',
      'Se supone k me avían dado la cita x k tenían el dia y la hora disponible',
      'Me dijeron que estaba disponible y ahora resulta que no',
      'Qué confusión, primero me dicen que sí hay lugar y luego que no',
    ]) {
      expect(isBookingRejectionFrustrationSignal(text), text).toBe(true);
    }
  });

  it('no dispara con síntomas, correo ni cancelación real', () => {
    for (const text of [
      'Ya no sangro',
      'Ya no tengo dolor',
      'No tengo correo',
      'Ya no tengo correo',
      'Ya no puedo ir a mi cita',
      'Ya no podré ir',
      'No voy a poder ir a mi cita',
      'Quiero cancelar mi cita',
      'Muchas gracias',
      'No quiero la consulta sola, quiero el paquete',
      'No quiero cancelar mi cita',
    ]) {
      expect(isBookingRejectionFrustrationSignal(text), text).toBe(false);
    }
  });

  it('continuación y estado limpian el slot muerto, nunca confirman', () => {
    expect(
      bookingContinuationFallback(history, LUCY, COLLECTED, TODAY),
    ).toBeNull();
    const state = bookingFlowState(history, LUCY, COLLECTED, TODAY);
    expect(state.slotDate).toBeNull();
    expect(state.slotTime).toBeNull();
    expect(state.slotLabel).toBeNull();
  });

  it('motor compartido: humano con pausa, sin pedir Sí', () => {
    const decision = decideConversationTurn(LUCY, {
      activeFlow: true,
      knownFacts: {
        name: 'Paciente Sintética',
        phone: '4620000000',
        email: 'paciente@example.com',
        coverage: 'red_medica',
        visitType: 'primera_vez',
        slotLabel: 'viernes 18 de diciembre a las 8:00 p.m.',
      },
    });
    expect(decision).toMatchObject({
      intent: 'human',
      action: 'pause_for_human',
      requiresHuman: true,
      canBook: false,
    });
    expect(decision.reply).toMatch(/disculpe|perdón/i);
    expect(decision.reply).not.toMatch(/confirmo su cita|responda sí/i);
    expect(decision.invariantViolations).toEqual([]);
  });

  it('runAssistant: disculpa + pausa humana, sin modelo ni alternativas', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-18T04:19:00Z')); // 22:19 CST
    const fetchMock = vi.fn(async () => {
      throw new Error('no debe llamar al modelo');
    });
    vi.stubGlobal('fetch', fetchMock);
    const { env, ctx, statements } = fakeEnv();
    const result = await runAssistant(env, ctx, LUCY, history);
    expect(result.transferredToHuman).toBe(true);
    expect(result.reply).toMatch(/disculpe|perdón/i);
    expect(result.reply).toMatch(/persona del equipo|equipo/i);
    expect(result.reply).not.toMatch(
      /confirmo su cita|responda sí|horarios reales|cuál le acomoda|folio/i,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      statements.some((s) => /UPDATE conversations[\s\S]*ai_paused = 1/.test(s.sql)),
    ).toBe(true);
    // Intake muerto limpio sin borrar datos: se guarda sin slot.
    const intakeSave = statements.find((s) =>
      /INSERT INTO booking_intakes/.test(s.sql),
    );
    expect(intakeSave).toBeTruthy();
    const saved = JSON.parse(String(intakeSave?.binds[2] ?? '{}'));
    expect(saved.slotDate).toBeNull();
    expect(saved.slotTime).toBeNull();
    expect(saved.pendingQuestion).toBeNull();
  });

  it('🤨 tras rechazo/confusión tampoco ofrece: escala a humano', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-18T04:25:00Z'));
    const fetchMock = vi.fn(async () => {
      throw new Error('no debe llamar al modelo');
    });
    vi.stubGlobal('fetch', fetchMock);
    const { env, ctx } = fakeEnv();
    const result = await runAssistant(env, ctx, '🤨🤨', [
      ...history,
      { role: 'user' as const, content: LUCY },
      {
        role: 'assistant' as const,
        content:
          'Perfecto 😊 ¿Confirmo su cita del viernes 18 de diciembre a las 8:00 p.m.? Responda Sí.',
      },
    ]);
    expect(result.transferredToHuman).toBe(true);
    expect(result.reply).not.toMatch(
      /confirmo su cita|responda sí|horarios reales|cuál le acomoda/i,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Martha 22:19: rechazo no confirma ni repite oferta martes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-18T04:19:00Z')); // 22:19 CST
    const fetchMock = vi.fn(async () => {
      throw new Error('no debe llamar al modelo');
    });
    vi.stubGlobal('fetch', fetchMock);
    const { env, ctx } = fakeEnv();
    const martha =
      'Ya no, se suponía que me habían dado la cita porque tenían el día y la hora disponibles';
    expect(isBookingRejectionFrustrationSignal(martha)).toBe(true);
    const result = await runAssistant(env, ctx, martha, [
      {
        role: 'assistant',
        content:
          'El viernes 18 de diciembre a las 8:00 p.m. se ocupó. El único lugar es el martes 22 de diciembre a las 8:00 p.m. ¿Cuál le acomoda?',
      },
      { role: 'user', content: '🤨🤨' },
      {
        role: 'assistant',
        content:
          'El único lugar es el martes 22 de diciembre a las 8:00 p.m. ¿Cuál le acomoda?',
      },
    ]);
    expect(result.transferredToHuman).toBe(true);
    expect(result.reply).toMatch(/disculpe|perdón/i);
    expect(result.reply).not.toMatch(
      /confirmo su cita|responda sí|martes 22|único lugar|cuál le acomoda|folio/i,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('contextualFallback (IA apagada) tampoco confirma', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-18T04:19:00Z'));
    const { env, ctx } = fakeEnv();
    const reply = await contextualFallbackMessage(
      env,
      ctx,
      'https://app.recepcionmedica.com/agendar',
      { enabled: false },
      LUCY,
      history,
    );
    expect(reply).toMatch(/disculpe|perdón/i);
    expect(reply).not.toMatch(/confirmo su cita|responda sí/i);
  });
});
