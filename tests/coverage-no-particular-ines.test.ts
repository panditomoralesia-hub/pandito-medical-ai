/**
 * Caso 2026-12-17: Inés preguntó «¿Es paciente de RED MEDICA o
 * particular?», la paciente contestó «No» y quedó en silencio: el
 * «No» no se registraba y la aclaración repetida la suprimía el
 * anti-duplicado. En ese contexto «No» niega RED MEDICA = particular;
 * sigue la confirmación final (decisión 2026-12-19: la visita ya no
 * se pide) sin repetir nombre/teléfono/correo.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bookingContinuationFallback,
  bookingFlowState,
  deterministicAdminReply,
  extractCoverageFromAnswer,
  extractCoverageFromText,
  runAssistant,
} from '../worker/integrations/deepseek';
import type { IntegrationEnv } from '../worker/integrations/types';

afterEach(() => vi.unstubAllGlobals());

const ASK = 'Gracias 🙏 🏥 ¿Es paciente de RED MEDICA o particular?';
const history = [
  {
    role: 'assistant' as const,
    content:
      'Perfecto 😊 Le anoto el viernes 18 de diciembre a las 7:20 p.m. 👩 ¿Me deja su nombre completo?',
  },
  { role: 'user' as const, content: 'Ana López García' },
  {
    role: 'assistant' as const,
    content: 'Perfecto, gracias 🙏 📱 ¿Me deja su teléfono de WhatsApp o móvil?',
  },
  { role: 'user' as const, content: '4730000000' },
  {
    role: 'assistant' as const,
    content:
      'Gracias 🙏 📧 ¿Me deja su correo electrónico? Es obligatorio para enviarle su confirmación y recordatorios.',
  },
  { role: 'user' as const, content: 'ana.prueba@example.com' },
  { role: 'assistant' as const, content: ASK },
];

const settings = {
  enabled: true,
  assistantName: 'Inés Carranza',
  mainOffer: {
    name: 'Chequeo ginecológico completo',
    priceCents: 120000,
    priceLabel: '$1,200 MXN',
    pricePermanent: true,
    doctor: 'Dra. Blanca Carranza',
    schedule: {
      days: 'lunes a viernes',
      startTimes: ['16:40', '17:20', '18:00', '18:40', '19:20', '20:00'],
      lastAppointmentEnds: '20:40',
    },
  },
} as never;

function makeEnv(): IntegrationEnv {
  const stmt = {
    bind: () => stmt,
    first: async () => null,
    all: async () => ({ results: [], success: true, meta: { changes: 0 } }),
    run: async () => ({ success: true, meta: { changes: 0 } }),
  };
  return {
    DB: { prepare: () => stmt, batch: async () => [] },
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://app.recepcionmedica.com',
    DEEPSEEK_API_KEY: 'test-key-not-real',
  } as unknown as IntegrationEnv;
}

describe('«No» a RED MEDICA/particular = particular', () => {
  it.each([
    'No',
    'no',
    'No.',
    'No gracias',
    'No tengo seguro',
    'Sin seguro',
    'No vengo de gobierno',
  ])('en contexto registra particular: %s', (text) => {
    expect(extractCoverageFromAnswer(text, ASK)).toBe('Particular');
  });

  it('fuera de contexto un «no» no registra nada', () => {
    expect(extractCoverageFromText('No')).toBeNull();
    expect(
      extractCoverageFromAnswer('No', '¿Me deja su nombre completo?'),
    ).toBeNull();
    expect(extractCoverageFromAnswer('No', '')).toBeNull();
  });

  it('un «sí» ambiguo no se adivina como RED MEDICA', () => {
    expect(extractCoverageFromAnswer('Sí', ASK)).toBeNull();
    expect(extractCoverageFromAnswer('No sé', ASK)).toBeNull();
  });

  it('estado: cobertura ✓ y sigue confirmación final sin repetir datos', () => {
    const state = bookingFlowState(history, 'No', null, '2026-12-17');
    expect(state.active).toBe(true);
    expect(state.has).toEqual({
      nombre: true,
      telefono: true,
      correo: true,
      cobertura: true,
      visita: false,
    });
    const next = bookingContinuationFallback(history, 'No', null, '2026-12-17');
    expect(next).toContain(
      '¿Confirmo su cita del viernes 18 de diciembre a las 7:20 p.m. y el aviso de privacidad?',
    );
    expect(next).not.toMatch(/recurrente|primera vez/i);
    expect(next).not.toMatch(
      /nombre completo|teléfono|correo electrónico|RED MEDICA o particular/i,
    );
  });

  it('admin determinista confirma particular y la continuación sigue confirmación final', () => {
    expect(deterministicAdminReply('No', history, true)).toBe(
      'Perfecto 🙏 Lo registro como particular.',
    );
    const next = bookingContinuationFallback(history, 'No', null, '2026-12-17');
    expect(next).toContain('¿Confirmo su cita');
    expect(next).not.toMatch(/recurrente|primera vez/i);
  });

  it('runAssistant contesta sin DeepSeek: particular + confirmación final', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = await runAssistant(
      makeEnv(),
      {
        tenantId: 'tenant-demo',
        tenantSlug: 'demo',
        conversationId: 'conv-no-particular',
        psid: '1234567890123456',
        aiSettings: settings,
      },
      'No',
      history,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toContain('Lo registro como particular');
    expect(result.reply).toContain(
      '¿Confirmo su cita del viernes 18 de diciembre a las 7:20 p.m. y el aviso de privacidad?',
    );
    expect(result.reply).not.toMatch(/recurrente|primera vez/i);
    expect(result.reply).not.toMatch(
      /nombre completo|teléfono|correo electrónico|RED MEDICA o particular/i,
    );
  });
});
