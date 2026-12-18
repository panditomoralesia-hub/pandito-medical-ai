import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  assistantNameForTenant,
  followupEligible,
  followupText,
  FOLLOWUP_TEXT,
  looksIncomplete,
} from '../worker/integrations/incomplete-followup';

const base = {
  inboundAt: '2027-01-04T14:00:00.000Z', // 08:00 Mexico City
  outboundAt: '2027-01-04T14:05:00.000Z',
  body: '¿Me comparte su nombre completo y correo para agendar?',
  timezone: 'America/Mexico_City',
};
describe('seguimiento conversación incompleta', () => {
  it('eligible after 3h, inside 24h, prudent hour', () => {
    expect(followupEligible({ ...base, now: new Date('2027-01-04T18:00:00Z') })).toBe(true);
  });
  it('not before 3h, not at/after 23h buffer, not madrugada/night', () => {
    expect(followupEligible({ ...base, now: new Date('2027-01-04T16:00:00Z') })).toBe(false);
    expect(followupEligible({ ...base, now: new Date('2027-01-05T13:30:00Z') })).toBe(false);
    expect(followupEligible({ ...base, inboundAt:'2027-01-04T02:00:00Z', outboundAt:'2027-01-04T02:05:00Z', now: new Date('2027-01-04T08:00:00Z') })).toBe(false);
  });
  it('only incomplete booking questions, never booked/human/results', () => {
    expect(looksIncomplete('¿Qué día le queda bien?')).toBe(true);
    expect(looksIncomplete('Su cita quedó confirmada, folio PM-1')).toBe(false);
    expect(looksIncomplete('El equipo le atenderá por resultados')).toBe(false);
  });
  it('solo info + cierre ¿desea agendar? NO se sigue; solo dato faltante', () => {
    // Quien solo pidió información no recibe seguimiento.
    expect(looksIncomplete('El chequeo cuesta $1,200 MXN. ¿Desea agendar?')).toBe(false);
    expect(looksIncomplete('Estamos en Plaza de la Paz 20. ¿Quiere que le agende una cita?')).toBe(false);
    expect(looksIncomplete('Atendemos lunes a viernes. ¿Alguna otra duda? Quedo atenta 😊')).toBe(false);
    expect(looksIncomplete('Hola 😊 ¿Quiere información del chequeo o agendar su cita?')).toBe(false);
    expect(looksIncomplete('Con gusto. ¿Le agendo una cita?')).toBe(false);
    // Dato faltante concreto sí se sigue, también junto a info.
    expect(looksIncomplete('El chequeo cuesta $1,200. ¿Me comparte su nombre completo?')).toBe(true);
    expect(looksIncomplete('¿Me comparte su correo electrónico?')).toBe(true);
    expect(looksIncomplete('¿Cuál es su teléfono o WhatsApp?')).toBe(true);
    expect(looksIncomplete('Tengo lunes 6:40 y 7:20 p.m. ¿Cuál le queda bien?')).toBe(true);
    expect(looksIncomplete('¿La anoto para el lunes a las 6:40 p.m.?')).toBe(true);
    expect(looksIncomplete('¿Viene por RED MÉDICA o es particular?')).toBe(true);
    expect(looksIncomplete('¿Es su primera vez o ya ha venido antes?')).toBe(true);
    expect(looksIncomplete('¿Acepta el aviso de privacidad?')).toBe(true);
  });
  it('nombre de asistente por tenant, sin inventar identidad ajena', () => {
    expect(assistantNameForTenant('{"assistantName":"María Fernanda"}', 'otra-clinica'))
      .toBe('María Fernanda');
    expect(followupText('María Fernanda')).toContain('Hola, soy María Fernanda.');
    // Respaldo etapa 1: Inés. Tenant propio sin nombre: sin presentación.
    expect(assistantNameForTenant('{}', 'ginecologia')).toBe('Inés');
    expect(assistantNameForTenant(null, null)).toBe('Inés');
    expect(assistantNameForTenant('{"rules":"reglas propias"}', 'otra-clinica')).toBeNull();
    expect(assistantNameForTenant('{"mainOffer":{"name":"X"}}', 'ginecologia')).toBeNull();
    expect(followupText(null)).toMatch(/^Hola\. Solo le escribo/);
    // Nombre envenenado/ilegible nunca entra al texto.
    expect(assistantNameForTenant('{"assistantName":"https://ejemplo.test"}', 'otra')).toBeNull();
    expect(assistantNameForTenant('no-json', 'otra')).toBeNull();
    const src = readFileSync('worker/integrations/incomplete-followup.ts', 'utf8');
    expect(src).toContain("LEFT JOIN settings s ON s.tenant_id = c.tenant_id AND s.key = 'ai-settings'");
    expect(src).toContain('assistantNameForTenant(c.ai_settings, c.tenant_slug)');
  });
  it('copy amable, sin promo ni presión', () => {
    expect(FOLLOWUP_TEXT).toContain('Si por ahora no, no pasa nada');
    expect(FOLLOWUP_TEXT).not.toMatch(/\$\d|promoción|descuento|últimos lugares/);
  });
  it('SQL guards: one/cooldown, ai not paused, no future appointment, recheck', () => {
    const src = readFileSync('worker/integrations/incomplete-followup.ts', 'utf8');
    expect(src).toContain("c.ai_paused=0");
    expect(src).toContain('incomplete_followup');
    expect(src).toContain('FOLLOWUP_COOLDOWN_MS');
    expect(src).toContain('has_appointment');
    expect(src).toContain('INSERT OR IGNORE');
    expect(src).toContain('lastInboundAt: c.inbound_at');
  });
  it('failed followup keeps claim as dead_letter, never retry-loop', () => {
    const src = readFileSync('worker/integrations/incomplete-followup.ts', 'utf8');
    // Auditoría 2026-12-17: borrar el claim al fallar reintentaba
    // cada 5 min hasta cerrar la ventana de 23h.
    expect(src).toContain("'$.send_status','dead_letter'");
    expect(src).not.toContain(
      "await env.DB.prepare('DELETE FROM messages WHERE id=?').bind(claimId).run();\n      summary.failed++",
    );
  });
});
