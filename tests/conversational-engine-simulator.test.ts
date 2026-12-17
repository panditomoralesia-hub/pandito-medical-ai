import { describe, expect, it } from 'vitest';
import {
  decideConversationTurn,
  runSimulator,
  SIMULATOR_CASES,
  summarizeSimulator,
  validateConversationReply,
} from '../shared/conversational-engine';

describe('motor conversacional Inés — spec Pandito', () => {
  it('simulador dashboard: exactamente 100 casos, 10 categorías, todos pasan', () => {
    const results = runSimulator();
    const summary = summarizeSimulator(results);
    expect(SIMULATOR_CASES).toHaveLength(100);
    expect(new Set(SIMULATOR_CASES.map((c) => c.id)).size).toBe(100);
    expect(summary.categories).toHaveLength(10);
    expect(summary.categories.every((c) => c.total === 10)).toBe(true);
    expect(results.filter((r) => !r.passed).map((r) => [r.testCase.id, r.failures])).toEqual([]);
    expect(summary).toMatchObject({ total: 100, passed: 100, failed: 0, passRate: 100 });
  });

  it('no repite datos ni reinicia en flujo activo', () => {
    const decision = decideConversationTurn('¿Cuánto cuesta?', {
      activeFlow: true,
      knownFacts: { slotLabel: 'lunes 6:00 p.m.', phone: '4620000000' },
    });
    expect(decision.action).toBe('answer_info');
    expect(decision.reply).toContain('nombre completo');
    expect(decision.reply).not.toContain('número de WhatsApp');
    expect(decision.reply).not.toContain('Soy Inés');
    expect(decision.invariantViolations).toEqual([]);
  });

  it('correo obligatorio y consentimiento ligado al horario exacto', () => {
    const noEmail = decideConversationTurn('No tengo correo', {
      activeFlow: true,
      knownFacts: { slotLabel: 'lunes 6:00 p.m.', name: 'Paciente Sintética', phone: '4620000000' },
    });
    expect(noEmail).toMatchObject({ action: 'ask_email', canBook: false });

    const complete = {
      name: 'Paciente Sintética', phone: '4620000000', email: 'paciente@example.com',
      coverage: 'particular' as const, visitType: 'primera_vez' as const,
      slotLabel: 'lunes 6:00 p.m.', privacyConfirmedForSlot: 'lunes 6:00 p.m.',
    };
    expect(decideConversationTurn('Sí', { activeFlow: true, knownFacts: complete }))
      .toMatchObject({ action: 'book_appointment', canBook: true });
    expect(decideConversationTurn('Mejor martes 6:40 p.m.', { activeFlow: true, knownFacts: complete }))
      .toMatchObject({ action: 'ask_final_confirmation', canBook: false });
  });

  it('emergencia, resultados y consulta sola no caen en venta/agenda', () => {
    expect(decideConversationTurn('No puedo respirar')).toMatchObject({
      intent: 'emergency', action: 'emergency_911', requiresHuman: true,
    });
    expect(decideConversationTurn('¿Qué significa mi biopsia?')).toMatchObject({
      intent: 'results', action: 'queue_human', requiresHuman: true,
    });
    const consulta = decideConversationTurn('Quiero la consulta sola');
    expect(consulta).toMatchObject({ intent: 'consulta_sola', action: 'queue_human' });
    expect(consulta.reply).toContain('$1,000 MXN');
    expect(consulta.reply).not.toContain('Papanicolaou');
  });

  it('validador bloquea tú, reinicio, diagnóstico y precio cruzado', () => {
    expect(validateConversationReply('Dime tu correo y agenda tu cita')).toContain('no_usted');
    expect(validateConversationReply('Soy Inés Carranza, puede agendar aquí', { activeFlow: true }))
      .toContain('reinicio_flujo');
    expect(validateConversationReply('Su resultado está bien')).toContain('diagnostico');
    expect(validateConversationReply('La consulta sola cuesta $1,200 MXN')).toContain('precio_cruzado');
  });
});
