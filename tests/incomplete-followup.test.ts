import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { followupEligible, FOLLOWUP_TEXT, looksIncomplete } from '../worker/integrations/incomplete-followup';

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
