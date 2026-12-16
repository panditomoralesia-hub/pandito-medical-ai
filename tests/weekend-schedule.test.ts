import { describe, expect, it } from 'vitest';
import { isWeekendScheduleQuestion } from '../worker/integrations/deepseek';

describe('weekend schedule question', () => {
  it('detecta sábado disponible', () => {
    expect(isWeekendScheduleQuestion('¿El sábado tienen disponible?')).toBe(true);
    expect(isWeekendScheduleQuestion('atienden domingo?')).toBe(true);
    expect(isWeekendScheduleQuestion('quiero cita el fin de semana')).toBe(true);
  });
  it('no secuestra cancelar/resultados', () => {
    expect(isWeekendScheduleQuestion('quiero cancelar mi cita del sábado')).toBe(false);
    expect(isWeekendScheduleQuestion('mis resultados del sábado')).toBe(false);
  });
});
