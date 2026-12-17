import { describe, expect, it } from 'vitest';
import {
  bookingContinuationFallback,
  bookingFlowState,
  isAffirmativeBookingAcceptance,
  finalBookingConfirmationQuestion,
  isPrivacyNoticeQuestion,
  offerFallbackMessage,
  runAssistant,
  systemPrompt,
  type ToolContext,
} from '../worker/integrations/deepseek';
import type { IntegrationEnv } from '../worker/integrations/types';
import { isConsecutiveDuplicateReply } from '../worker/routes/webhooks';

const history = [
  { role: 'assistant' as const, content: 'Perfecto 🙏 Seguimos con el miércoles 16 de diciembre a las 6:40 p.m. 🔁 ¿Es paciente recurrente o es su primera vez?' },
  { role: 'user' as const, content: 'Es primera vez' },
  { role: 'assistant' as const, content: 'Gracias 😊 Solo falta un detalle: ¿acepta el aviso de privacidad para poder apartar su cita de hoy a las 6:40 p.m.?' },
];
const collected = {
  fullName: 'Paciente Sintética Prueba',
  phone: '4771234567',
  email: 'paciente@example.com',
  coverage: 'Particular',
  visitType: 'Primera vez',
};

describe('aviso de privacidad en flujo (Abril 2026-12-16)', () => {
  it('reconoce pregunta, no aceptación', () => {
    expect(isPrivacyNoticeQuestion('Cuál es el aviso de privacidad?')).toBe(true);
    expect(isPrivacyNoticeQuestion('¿Qué dice el aviso de privacidad?')).toBe(true);
    expect(isPrivacyNoticeQuestion('Pásame el link del aviso de privacidad')).toBe(true);
    expect(isPrivacyNoticeQuestion('Sí, acepto el aviso de privacidad')).toBe(false);
    expect(isPrivacyNoticeQuestion('Me lo comparte por favor', history)).toBe(true);
    expect(isPrivacyNoticeQuestion('Compártamelo por favor', history)).toBe(true);
    expect(isPrivacyNoticeQuestion('Me lo comparte por favor', [
      { role: 'assistant', content: '¿Me deja su correo electrónico?' },
    ])).toBe(false);
  });

  it('«Me lo comparte» explica, da link y conserva la cita (Erika)', () => {
    const erikaHistory = [
      { role: 'assistant' as const, content: 'Seguimos con el viernes 18 de diciembre a las 7:20 p.m. ¿Es paciente recurrente o es su primera vez?' },
      { role: 'user' as const, content: 'Es primera vez' },
      { role: 'assistant' as const, content: 'Perfecto 😊 Solo me falta un detalle: ¿me confirma que acepta el aviso de privacidad para dejar registrada su cita?' },
    ];
    const reply = bookingContinuationFallback(
      erikaHistory,
      'Me lo comparte por favor',
      collected,
      '2026-12-16',
    );
    expect(reply).toContain('https://recepcionmedica.com/privacidad');
    expect(reply).toContain('viernes 18 de diciembre a las 7:20 p.m.');
    expect(reply).toContain('¿Confirmo su cita del viernes 18 de diciembre a las 7:20 p.m. y el aviso de privacidad? Responda Sí.');
  });

  it('explica breve, da link y conserva hoy 6:40 p.m.', () => {
    const reply = bookingContinuationFallback(
      history,
      'Cuál es el aviso de privacidad?',
      collected,
      '2026-12-16',
    );
    expect(reply).toContain('En resumen');
    expect(reply).toContain('https://recepcionmedica.com/privacidad');
    expect(reply).toContain('miércoles 16 de diciembre a las 6:40 p.m.');
    expect(reply).toContain('¿Confirmo su cita del miércoles 16 de diciembre a las 6:40 p.m. y el aviso de privacidad? Responda Sí.');
    expect(reply).not.toMatch(/911|\$1,200|Soy Inés/);
  });

  it('runAssistant responde determinista sin modelo', async () => {
    const db = {
      prepare() {
        const stmt = {
          bind: () => stmt,
          first: async () => null,
          all: async () => ({ results: [] }),
          run: async () => ({ meta: { changes: 0 } }),
        };
        return stmt;
      },
    };
    const env = {
      DB: db,
      TIMEZONE: 'America/Mexico_City',
      APP_BASE_URL: 'https://app.recepcionmedica.com',
    } as unknown as IntegrationEnv;
    const ctx: ToolContext = {
      tenantId: 'tenant-test',
      tenantSlug: 'ginecologia',
      clinicName: 'Ginecología Integral Gto',
      aiSettings: { enabled: true },
    };
    const result = await runAssistant(env, ctx, 'Cuál es el aviso de privacidad?', history);
    expect(result.status).toBe('ok');
    expect(result.reply).toContain('https://recepcionmedica.com/privacidad');
    expect(result.reply).toContain('6:40 p.m.');
  });

  it('un «sí» anterior no es consentimiento; «Si» tras el aviso sí', () => {
    const before = bookingFlowState([
      { role: 'assistant', content: '¿Le acomoda el lunes 21 de diciembre a las 6:00 p.m.?' },
      { role: 'user', content: 'Si' },
      { role: 'assistant', content: '¿Me da su visto bueno del aviso de privacidad para apartarla?' },
    ], '', collected, '2026-12-16');
    expect(before.privacyConfirmed).toBe(false);
    const after = bookingFlowState([
      { role: 'assistant', content: '¿Me da su visto bueno del aviso de privacidad para apartar su cita del lunes 21 de diciembre a las 6:00 p.m.?' },
    ], 'Si', collected, '2026-12-16');
    expect(after.privacyConfirmed).toBe(true);
    expect(isAffirmativeBookingAcceptance('Si')).toBe(true);
    expect(isAffirmativeBookingAcceptance('sí, acepto')).toBe(true);
    expect(isAffirmativeBookingAcceptance('sí claro, soy María López')).toBe(false);
    expect(isAffirmativeBookingAcceptance('no')).toBe(false);
  });

  it('dedupe no suprime explicación tras pedir aceptación', () => {
    const reply = bookingContinuationFallback(
      history,
      'Cuál es el aviso de privacidad?',
      collected,
      '2026-12-16',
    )!;
    expect(isConsecutiveDuplicateReply(
      history[2].content,
      reply,
      '2026-12-16T21:50:00.000Z',
      new Date('2026-12-16T21:51:00.000Z'),
      'Cuál es el aviso de privacidad?',
    )).toBe(false);
  });

  it('privacidad invisible: saludo corto y UNA confirmación cita+aviso', () => {
    expect(offerFallbackMessage('https://app.recepcionmedica.com/?reservar=1'))
      .toContain('🔒 Sus datos son privados.');
    const prompt = systemPrompt(
      { tenantId: 't', tenantSlug: 'ginecologia', clinicName: 'Ginecología Integral Gto' },
      { TIMEZONE: 'America/Mexico_City' } as unknown as IntegrationEnv,
      { enabled: true },
    );
    expect(prompt).toContain('🔒 Sus datos son privados.');
    expect(prompt).toContain('UNA sola confirmación breve');
    expect(prompt).toContain('la liga del aviso va en la confirmación');
    expect(finalBookingConfirmationQuestion('lunes 21 de diciembre a las 6:00 p.m.'))
      .toBe('¿Confirmo su cita del lunes 21 de diciembre a las 6:00 p.m. y el aviso de privacidad? Responda Sí.');
    // Con todos los datos, la continuación pide solo esa confirmación.
    const reply = bookingContinuationFallback([
      { role: 'assistant', content: 'Le anoto el lunes 21 de diciembre a las 6:00 p.m. 🔁 ¿Es paciente recurrente o es su primera vez?' },
    ], 'Es primera vez', collected, '2026-12-16');
    expect(reply).toBe('Perfecto 😊 ¿Confirmo su cita del lunes 21 de diciembre a las 6:00 p.m. y el aviso de privacidad? Responda Sí.');
  });

  it('tras el Sí no hay segunda confirmación ni dedupe de la confirmación con folio', () => {
    const asked = 'Perfecto 😊 ¿Confirmo su cita del lunes 21 de diciembre a las 6:00 p.m. y el aviso de privacidad? Responda Sí.';
    const reply = bookingContinuationFallback([
      { role: 'assistant', content: asked },
    ], 'Si', collected, '2026-12-16');
    expect(reply).not.toContain('¿Confirmo');
    expect(reply).not.toContain('¿Me confirma');
    const confirmation = [
      '✅ ¡Listo! Su cita quedó reservada 😊',
      '📅 Fecha: lunes, 21 de diciembre de 2026',
      '🎟️ Folio: PM-SINT01',
      '🔒 Sus datos son privados. Aviso: https://recepcionmedica.com/privacidad',
    ].join('\n');
    expect(isConsecutiveDuplicateReply(
      asked,
      confirmation,
      '2026-12-16T21:50:00.000Z',
      new Date('2026-12-16T21:51:00.000Z'),
      'Si',
    )).toBe(false);
    // La misma confirmación idéntica sí es duplicado.
    expect(isConsecutiveDuplicateReply(
      confirmation,
      confirmation,
      '2026-12-16T21:50:00.000Z',
      new Date('2026-12-16T21:51:00.000Z'),
      'Si',
    )).toBe(true);
  });
});
