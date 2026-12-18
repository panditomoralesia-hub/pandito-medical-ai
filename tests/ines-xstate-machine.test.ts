import { describe, expect, it } from 'vitest';
import { validateInesDecisionWithXState } from '../shared/ines-xstate-machine';
import { SIMULATOR_CASES, decideConversationTurn } from '../shared/conversational-engine';

describe('XState motor Inés', () => {
  it('los 100 casos del simulador son transiciones válidas', () => {
    for (const c of SIMULATOR_CASES) {
      const d = decideConversationTurn(c.input, c.context);
      expect(d.invariantViolations.filter((v) => v.startsWith('xstate')), c.id).toEqual([]);
    }
  });
  it('rechaza reservar sin estar lista', () => {
    expect(validateInesDecisionWithXState({
      stage: 'collecting', action: 'book_appointment',
      canBook: true, requiresHuman: false, missingCount: 2,
    })).toContain('xstate_canbook_sin_listo');
  });
  it('rechaza humano fuera de cola y confirmación con faltantes', () => {
    expect(validateInesDecisionWithXState({
      stage: 'informing', action: 'answer_info',
      canBook: false, requiresHuman: true, missingCount: 0,
    })).toContain('xstate_humano_fuera_de_cola');
    expect(validateInesDecisionWithXState({
      stage: 'final_confirmation', action: 'ask_final_confirmation',
      canBook: false, requiresHuman: false, missingCount: 1,
    })).toContain('xstate_confirmacion_con_faltantes');
  });
  it('acepta la reserva lista completa', () => {
    expect(validateInesDecisionWithXState({
      stage: 'ready_to_book', action: 'book_appointment',
      canBook: true, requiresHuman: false, missingCount: 0,
    })).toEqual([]);
  });
});
