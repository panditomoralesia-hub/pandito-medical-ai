/**
 * Regresión 2026-12-16: Inés dijo «martes 16» siendo miércoles 16.
 * El día de semana lo calcula SIEMPRE el servidor desde la fecha
 * local (America/Mexico_City); el modelo nunca lo infiere de la
 * fecha ISO, y el validador bloquea combinaciones día+fecha falsas.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bookingContinuationFallback,
  bookingFlowState,
  dateLabelEs,
  replyHasWrongWeekdayDate,
  resolveDayMonthNearToday,
  systemPrompt,
  validateAssistantReply,
  weekdayNameEsForDate,
  type ToolContext,
} from '../worker/integrations/deepseek';
import type { IntegrationEnv } from '../worker/integrations/types';

const TODAY = '2026-12-16'; // miércoles en America/Mexico_City

afterEach(() => {
  vi.useRealTimers();
});

describe('día de semana determinista (America/Mexico_City)', () => {
  it('calcula el día desde la fecha local, sin inferencia del modelo', () => {
    expect(weekdayNameEsForDate('2026-12-16')).toBe('miércoles');
    expect(weekdayNameEsForDate('2026-12-17')).toBe('jueves');
    expect(weekdayNameEsForDate('2026-12-15')).toBe('martes');
    expect(weekdayNameEsForDate('2024-02-29')).toBe('jueves');
    expect(weekdayNameEsForDate('2026-02-31')).toBeNull();
    expect(weekdayNameEsForDate('16/12/2026')).toBeNull();
    expect(dateLabelEs(TODAY, true)).toBe('miércoles 16 de diciembre de 2026');
    expect(dateLabelEs('2026-12-17')).toBe('jueves 17 de diciembre');
  });

  it('resuelve día/mes sin año a la fecha real más cercana (borde dic→ene)', () => {
    expect(resolveDayMonthNearToday(16, 12, TODAY)).toBe('2026-12-16');
    expect(resolveDayMonthNearToday(2, 1, '2026-12-30')).toBe('2027-01-02');
    expect(resolveDayMonthNearToday(30, 12, '2027-01-02')).toBe('2026-12-30');
    expect(resolveDayMonthNearToday(31, 2, TODAY)).toBeNull();
  });

  it('el prompt entrega hoy y el calendario ya resueltos, no solo la fecha ISO', () => {
    vi.useFakeTimers();
    // 18:00 UTC = 12:00 CST del miércoles 16 de diciembre de 2026.
    vi.setSystemTime(new Date('2026-12-16T18:00:00Z'));
    const ctx = {
      tenantId: 'tenant-demo',
      clinicName: 'Ginecología Integral Gto',
      aiSettings: { enabled: true },
    } as ToolContext;
    const env = { TIMEZONE: 'America/Mexico_City' } as IntegrationEnv;
    const prompt = systemPrompt(ctx, env, { enabled: true } as never);
    expect(prompt).toContain('Hoy es miércoles 16 de diciembre de 2026');
    expect(prompt).toContain('jueves 17 de diciembre de 2026');
    expect(prompt).toContain('NUNCA calcules ni adivines el día de semana');
    expect(prompt).not.toContain('Hoy es 2026-12-16 (America/Mexico_City).');
  });

  it('detecta el caso exacto y sus variantes falsas', () => {
    const wrong = [
      'Hoy es martes 16 de diciembre 😊',
      'Su cita es el martes 16 de diciembre a las 7:20 p. m.',
      'Su cita es el martes 16 de diciembre de 2026.',
      'Su cita es el martes 16.',
      'Su cita es el martes 16/12.',
      'Su cita es el martes 16/12/2026.',
      'Su cita es el martes 2026-12-16.',
      'Su cita es el 2026-12-16 (martes).',
      'Hoy es martes.',
      'Mañana es miércoles.', // mañana 17 es jueves
      'El jueves 16 de diciembre le confirmo.',
    ];
    for (const reply of wrong) {
      expect(replyHasWrongWeekdayDate(reply, TODAY), reply).toBe(true);
    }
  });

  it('deja pasar fechas correctas y días sin fecha acompañante', () => {
    const right = [
      'Hoy es miércoles 16 de diciembre 😊',
      'Su cita es el miércoles 16 de diciembre a las 7:20 p. m.',
      'Su cita es el jueves 17 de diciembre a las 8:00 p. m.',
      'Su cita es el jueves 17/12/2026.',
      'Hoy es miércoles y mañana es jueves.',
      'Atendemos de lunes a viernes, de 4:40 a 8:00 p. m.',
      '¿Le acomoda el martes de la próxima semana?',
      'La última cita es a las 8:00 p. m. y termina 8:40 p. m.',
    ];
    for (const reply of right) {
      expect(replyHasWrongWeekdayDate(reply, TODAY), reply).toBe(false);
    }
  });

  it('el validador bloquea «martes 16» y deja pasar «miércoles 16»', () => {
    const facts = { requireUsted: true, todayLocal: TODAY };
    expect(
      validateAssistantReply(
        'Claro 😊 Hoy es martes 16 de diciembre. ¿Quiere agendar su chequeo?',
        { enabled: true } as never,
        facts,
      ),
    ).toContain('dia_semana_incorrecto');
    expect(
      validateAssistantReply(
        'Claro 😊 Hoy es miércoles 16 de diciembre. ¿Quiere agendar su chequeo?',
        { enabled: true } as never,
        facts,
      ),
    ).not.toContain('dia_semana_incorrecto');
  });

  it('slotLabel recalcula el día: no copia «martes 16» del historial', () => {
    const history = [
      {
        role: 'assistant' as const,
        content:
          'Perfecto 😊 Para el martes 16 de diciembre a las 7:20 p. m. ¿Me deja su nombre completo?',
      },
    ];
    const state = bookingFlowState(history, 'Ana Prueba', null, TODAY);
    expect(state.slotLabel).toBe('miércoles 16 de diciembre a las 7:20 p.m.');
    const continuation = bookingContinuationFallback(
      history,
      'Ana Prueba',
      null,
      TODAY,
    );
    // El estado recalcula el día; la captura ya no repite horario.
    expect(continuation).not.toContain('miércoles 16 de diciembre');
    expect(continuation).not.toContain('martes 16');
  });

  it('«Hoy a las 8» conserva el horario elegido hoy', () => {
    const history = [
      { role: 'assistant' as const, content: 'Para hoy tengo 6:40 p. m. y 8:00 p. m. ¿Cuál le acomoda?' },
      { role: 'user' as const, content: 'A las 8' },
      { role: 'assistant' as const, content: 'Le aparto el chequeo de hoy a las 8:00 p. m. ¿Me deja su nombre completo?' },
      { role: 'user' as const, content: 'Ana Prueba López' },
      { role: 'assistant' as const, content: '¿Me deja su teléfono de WhatsApp o móvil?' },
      { role: 'user' as const, content: '4730000000' },
      { role: 'assistant' as const, content: 'El horario de las 8:00 p. m. sigue disponible. ¿Me deja su correo electrónico?' },
      { role: 'user' as const, content: 'ana.prueba@example.com' },
      { role: 'assistant' as const, content: '¿Es paciente de RED MEDICA o particular?' },
      { role: 'user' as const, content: 'Particular' },
      { role: 'assistant' as const, content: '¿Es paciente recurrente o es su primera vez?' },
      { role: 'user' as const, content: 'Primera vez' },
      { role: 'assistant' as const, content: 'Perfecto 🙏 Ya tengo sus datos. ¿Qué día y horario le acomoda para su chequeo?' },
    ];
    const collected = {
      fullName: 'Ana Prueba López', phone: '4730000000',
      email: 'ana.prueba@example.com', coverage: 'particular',
      visitType: 'primera vez',
    };
    const state = bookingFlowState(history, 'Hoy a las 8', collected, TODAY);
    expect(state.slotLabel).toBe('miércoles 16 de diciembre a las 8:00 p.m.');
    expect(bookingContinuationFallback(history, 'Hoy a las 8', collected, TODAY))
      .toContain('¿Confirmo su cita del miércoles 16 de diciembre a las 8:00 p.m. y el aviso de privacidad? Responda Sí.');
  });
});
