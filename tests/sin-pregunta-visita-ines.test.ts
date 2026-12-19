/**
 * Regresión permanente — decisión de Pandito 2026-12-19:
 * la pregunta «¿es paciente recurrente o es su primera vez?» se
 * QUITA del flujo de agendado en todas las vías. Caso real: Cristina
 * contestó «Es la segunda vez!» e Inés le volvió a preguntar lo
 * mismo; en vez de seguir puliendo la repregunta, el dato deja de
 * pedirse y de exigirse.
 *
 * Se prueba:
 * 1. Intake durable: con horario + nombre/teléfono/correo/cobertura
 *    (SIN visita) el siguiente paso es la confirmación, y un intake
 *    viejo atorado en pendingQuestion='visitType' se destraba solo.
 * 2. Continuación determinista de Messenger: tras la cobertura, con
 *    todo lo demás, sigue la confirmación de la cita — jamás la
 *    pregunta de visita.
 */
import { describe, expect, it } from 'vitest';
import {
  applyBookingIntakeEvent,
  emptyBookingIntake,
  nextMissingIntakeField,
  sanitizeBookingIntakeState,
} from '../worker/integrations/booking-intake';
import { bookingContinuationFallback } from '../worker/integrations/deepseek';

const SLOT = {
  slotDate: '2026-12-23',
  slotTime: '16:40',
  slotLabel: 'miércoles 23 de diciembre a las 4:40 p.m.',
};

describe('sin pregunta de visita (2026-12-19)', () => {
  it('intake completo sin visita: siguiente paso es confirmación', () => {
    const state = applyBookingIntakeEvent(emptyBookingIntake(), {
      ...SLOT,
      fullName: 'Cristina Ramos Maldonado',
      phone: '4730000000',
      email: 'cristina.ramos@example.com',
      coverage: 'Particular',
    });
    expect(state.visitType).toBeNull();
    expect(nextMissingIntakeField(state)).toBe('confirmation');
    expect(state.phase).toBe('awaiting_confirmation');
  });

  it('intake viejo atorado en visitType se destraba al sanitizar', () => {
    const stuck = {
      ...emptyBookingIntake(),
      ...SLOT,
      pendingQuestion: 'visitType' as const,
    };
    const clean = sanitizeBookingIntakeState(stuck);
    expect(clean.pendingQuestion).toBeNull();
    expect(nextMissingIntakeField(clean)).toBe('fullName');
  });

  it('tras la cobertura sigue la confirmación, nunca la visita', () => {
    const history = [
      { role: 'assistant' as const, content: 'Perfecto 😊 Le anoto el miércoles 23 de diciembre a las 4:40 p.m. 👩 ¿Me deja su nombre completo?' },
      { role: 'user' as const, content: 'Cristina Ramos Maldonado' },
      { role: 'assistant' as const, content: '📱 ¿Me deja su teléfono de WhatsApp o móvil?' },
      { role: 'user' as const, content: '4730000000' },
      { role: 'assistant' as const, content: '📧 ¿Me deja su correo electrónico? Es obligatorio para enviarle su confirmación y recordatorios.' },
      { role: 'user' as const, content: 'cristina.ramos@example.com' },
      { role: 'assistant' as const, content: '🏥 ¿Es paciente de RED MEDICA o particular?' },
    ];
    const next = bookingContinuationFallback(history, 'Particular', null, '2026-12-19');
    expect(next).toBeTruthy();
    expect(next).not.toMatch(/recurrente|primera vez/i);
    expect(next).toMatch(/confirmo su cita|confirmación/i);
  });
});
