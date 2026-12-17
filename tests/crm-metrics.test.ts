import { describe, expect, it } from 'vitest';
import { cleanTags, crmMetrics, deriveCrmStage } from '../worker/crm';

describe('CRM embudo derivado', () => {
  it('nuevo → interesado → agendando sin cita', () => {
    expect(deriveCrmStage({ inboundCount: 1 })).toBe('nuevo');
    expect(deriveCrmStage({ inboundCount: 3 })).toBe('interesado');
    expect(deriveCrmStage({ waitlistWaiting: true })).toBe('interesado');
    expect(deriveCrmStage({ intakeHasSlot: true })).toBe('agendando');
    expect(deriveCrmStage({ intakePhase: 'awaiting_confirmation' })).toBe('agendando');
  });
  it('cita futura manda: agendada vs confirmada', () => {
    expect(deriveCrmStage({ hasFutureAppointment: true, appointmentStatus: 'reserved' })).toBe('agendada');
    expect(deriveCrmStage({ hasFutureAppointment: true, appointmentStatus: 'confirmed' })).toBe('confirmada');
    // Futura activa gana sobre cancelada vieja / intake.
    expect(deriveCrmStage({ hasFutureAppointment: true, appointmentStatus: 'pending', intakeHasSlot: true })).toBe('agendada');
  });
  it('desenlaces pasados', () => {
    expect(deriveCrmStage({ appointmentStatus: 'completed' })).toBe('atendida');
    expect(deriveCrmStage({ appointmentStatus: 'no_show' })).toBe('no_asistio');
    expect(deriveCrmStage({ appointmentStatus: 'cancelled' })).toBe('cancelada');
  });
  it('etapa forzada válida gana; inválida se ignora', () => {
    expect(deriveCrmStage({ stageOverride: 'interesado', appointmentStatus: 'completed' })).toBe('interesado');
    expect(deriveCrmStage({ stageOverride: 'inventada', inboundCount: 1 })).toBe('nuevo');
  });
  it('métricas: conversión real y seguimientos vencidos', () => {
    const m = crmMetrics([
      { stage: 'nuevo' }, { stage: 'interesado' }, { stage: 'agendada' },
      { stage: 'atendida', followUpAt: '2026-12-01T00:00:00Z' },
      { stage: 'cancelada', followUpAt: '2027-01-01T00:00:00Z' },
    ], '2026-12-17T00:00:00Z');
    expect(m.total).toBe(5);
    expect(m.booked).toBe(2);
    expect(m.conversionPct).toBe(40);
    expect(m.followUpsDue).toBe(1);
    expect(crmMetrics([], '2026-12-17T00:00:00Z').conversionPct).toBeNull();
  });
  it('etiquetas limpias con tope', () => {
    expect(cleanTags([' Chequeo ', 'chequeo', '', 42, 'recurrente'])).toEqual(['Chequeo', 'recurrente']);
    expect(cleanTags('no-array')).toEqual([]);
    expect(cleanTags(Array.from({ length: 20 }, (_, i) => `t${i}`))).toHaveLength(10);
  });
});
