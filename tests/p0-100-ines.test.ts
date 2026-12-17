import { describe, expect, it } from 'vitest';
import {
  bookingContinuationFallback,
  bookingFlowState,
  extractCoverageFromText,
  isAffirmativeBookingAcceptance,
  mentionsConsultaSola,
  parseNaturalSlotChoice,
  runAssistant,
  type ToolContext,
} from '../worker/integrations/deepseek';
import { applyBookingIntakeEvent, emptyBookingIntake } from '../worker/integrations/booking-intake';
import { detectAssistantGuardrail, detectAssistantGuardrailWithHistory } from '../worker/integrations/guardrails';
import { validatePatientFullName } from '../worker/lib/patient-name';
import type { IntegrationEnv } from '../worker/integrations/types';

const collected = {
  fullName: 'Paciente Sintética Prueba',
  phone: '4771234567',
  email: 'paciente@example.com',
  coverage: 'Particular',
  visitType: 'Primera vez',
};

describe('P0 100 agentes Inés', () => {
  it('aceptaciones finales mexicanas cuentan solo como aceptación breve', () => {
    for (const text of ['ok gracias', 'está bien', 'perfecto', 'va', 'sale', 'sí perfecto']) {
      expect(isAffirmativeBookingAcceptance(text)).toBe(true);
    }
    expect(isAffirmativeBookingAcceptance('ok pero no')).toBe(false);
  });

  it('cambiar horario después de aceptar invalida privacidad', () => {
    const state = bookingFlowState([
      { role: 'assistant', content: '¿Confirmo su cita del lunes 21 de diciembre a las 6:00 p.m. y el aviso de privacidad? Responda Sí.' },
      { role: 'user', content: 'Sí' },
      { role: 'user', content: 'Mejor quiero el martes 22 de diciembre a las 6:40 p.m.' },
    ], '', collected, '2026-12-17');
    expect(state.slotDate).toBe('2026-12-22');
    expect(state.privacyConfirmed).toBe(false);
    const reply = bookingContinuationFallback([
      { role: 'assistant', content: '¿Confirmo su cita del lunes 21 de diciembre a las 6:00 p.m. y el aviso de privacidad? Responda Sí.' },
      { role: 'user', content: 'Sí' },
    ], 'Mejor quiero el martes 22 de diciembre a las 6:40 p.m.', collected, '2026-12-17');
    expect(reply).toContain('martes 22 de diciembre');
    expect(reply).toContain('aviso de privacidad');
    expect(reply).not.toContain('le registro su cita ahorita');
  });

  it('intake no resucita privacidad al cambiar horario en mismo evento', () => {
    const previous = {
      ...emptyBookingIntake(),
      slotDate: '2026-12-21', slotTime: '18:00', slotLabel: 'lunes 21',
      privacyConfirmedAt: '2026-12-17T12:00:00.000Z',
    };
    const next = applyBookingIntakeEvent(previous, {
      slotDate: '2026-12-22', slotTime: '18:40', slotLabel: 'martes 22',
      privacyConfirmed: true,
    });
    expect(next.privacyConfirmedAt).toBeNull();
  });

  it('pasado mañana es +2, cobertura negada y consulta sola negada', () => {
    expect(parseNaturalSlotChoice('Quiero pasado mañana a las 6:40 p.m.', '2026-12-16')?.date)
      .toBe('2026-12-18');
    expect(extractCoverageFromText('tampoco tengo seguro')).toBe('Particular');
    expect(extractCoverageFromText('ni seguro ni gobierno')).toBe('Particular');
    expect(extractCoverageFromText('tengo seguro pero pago por mi cuenta')).toBeNull();
    expect(mentionsConsultaSola('No quiero la consulta sola, quiero el paquete')).toBe(false);
    expect(mentionsConsultaSola('No quiero el paquete, quiero consulta')).toBe(true);
    expect(mentionsConsultaSola('solo quiero consulta')).toBe(true);
    expect(mentionsConsultaSola('la de mil')).toBe(true);
  });

  it('nombre mexicano largo con partículas valida', () => {
    expect(validatePatientFullName('María Fernanda de la Luz Hernández de los Reyes'))
      .toContain('Hernández');
  });

  it('emergencias nuevas y entre mensajes', () => {
    expect(detectAssistantGuardrail('Necesito una ambulancia')).toBe('emergency');
    expect(detectAssistantGuardrail('Estoy sangrando a chorros')).toBe('emergency');
    expect(detectAssistantGuardrail('Se me está cerrando la garganta')).toBe('emergency');
    expect(detectAssistantGuardrailWithHistory('Estoy sangrando', [
      { role: 'user', content: 'Estoy embarazada de 20 semanas' },
    ])).toBe('emergency');
    expect(detectAssistantGuardrailWithHistory('Gracias', [
      { role: 'user', content: 'Estoy embarazada' },
    ])).not.toBe('emergency');
  });

  it('tenant suspendido no atiende salvo emergencia', async () => {
    const db = {
      prepare(sql: string) {
        const stmt = {
          bind: () => stmt,
          first: async () => sql.includes('FROM tenants') ? { status: 'suspended' } : null,
          all: async () => ({ results: [] }),
          run: async () => ({ meta: { changes: 0 } }),
        };
        return stmt;
      },
    };
    const env = { DB: db, TIMEZONE: 'America/Mexico_City' } as unknown as IntegrationEnv;
    const ctx: ToolContext = { tenantId: 't1', tenantSlug: 'ginecologia', aiSettings: { enabled: true } };
    const result = await runAssistant(env, ctx, '¿Cuánto cuesta?', []);
    expect(result.reply).toContain('no puedo atenderle');
    const emergency = await runAssistant(env, ctx, 'Necesito una ambulancia', []);
    expect(emergency.reply).toContain('911');
  });
});
