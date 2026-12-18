import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  bookingFlowState, isAffirmativeSlotAcceptance, isSlotOfferRejection,
  offeredSlotChoiceFromUser, parseAssistantOfferedSlots,
} from '../worker/integrations/deepseek';
import { computeCostMicrousd } from '../worker/integrations/ai-observability';
import { decideConversationTurn } from '../shared/conversational-engine';

const today = '2026-12-17';
const offeredText = 'Ese horario acaba de ocuparse. Tengo estos horarios reales:\nViernes 18 de diciembre:\n• 6:40 p.m.\n• 8:00 p.m.\nLunes 21 de diciembre:\n• 8:00 p.m.';

describe('segunda oleada Inés anti-loop Martha', () => {
  it('aceptaciones naturales y ordinales eligen sin adivinar fecha', () => {
    const offered = parseAssistantOfferedSlots(offeredText, today);
    expect(offered).toHaveLength(3);
    expect(offeredSlotChoiceFromUser('la segunda', offered)?.time).toBe('20:00');
    expect(offeredSlotChoiceFromUser('el último', offered)?.date).toBe('2026-12-21');
    expect(offeredSlotChoiceFromUser('8 porfa', offered)).toBeNull(); // ambiguo entre días
    expect(offeredSlotChoiceFromUser('el viernes a las 8 porfa', offered)?.date).toBe('2026-12-18');
    expect(offeredSlotChoiceFromUser('¿y el lunes a las 8?', offered)).toBeNull();
    expect(isAffirmativeSlotAcceptance('sí porfa')).toBe(true);
    expect(isAffirmativeSlotAcceptance('apártemelo')).toBe(true);
    expect(isAffirmativeSlotAcceptance('ese mero')).toBe(true);
  });
  it('rechazo limpia slot y no resucita durable', () => {
    expect(isSlotOfferRejection('ninguno')).toBe(true);
    expect(isSlotOfferRejection('otro día')).toBe(true);
    const state = bookingFlowState(
      [{ role: 'assistant', content: offeredText }], 'ninguno',
      { slotDate: '2026-12-18', slotTime: '19:20', slotLabel: 'viernes 18' } as never, today,
    );
    expect(state.slotDate).toBeNull();
  });
  it('oferta humana simple se parsea', () => {
    const offered = parseAssistantOfferedSlots('Tengo libre el viernes 18 de diciembre a las 8:00 p.m., ¿le queda bien?', today);
    expect(offered[0]?.time).toBe('20:00');
  });
  it('costo DeepSeek sin doble cobro reasoning y usage inválido honesto', () => {
    const ok = computeCostMicrousd({ prompt_tokens: 1000, prompt_cache_hit_tokens: 800, prompt_cache_miss_tokens: 200, completion_tokens: 500, completion_tokens_details: { reasoning_tokens: 400 } });
    expect(ok.status).toBe('computed'); expect(ok.cost).toBeGreaterThan(0);
    expect(computeCostMicrousd(null).cost).toBeNull();
    expect(computeCostMicrousd({ prompt_tokens: 10, prompt_cache_hit_tokens: 8, prompt_cache_miss_tokens: 8, completion_tokens: 1 }).status).toBe('invalid_usage');
  });
  it('property: motor nunca pide correo ya dado ni agenda sin consentimiento', () => {
    fc.assert(fc.property(
      fc.constantFrom('quiero cita', 'precio?', 'hola', 'gracias', 'quiero agendar el viernes'),
      fc.boolean(),
      (text, hasEmail) => {
        const d = decideConversationTurn(text, { knownFacts: hasEmail ? { email: 'a@example.com' } : {} });
        if (hasEmail) expect(d.missing).not.toContain('email'); expect(d.canBook).toBe(false);
        expect(d).toBeTruthy();
      },
    ), { seed: 20261217, numRuns: 100 });
  });
});
