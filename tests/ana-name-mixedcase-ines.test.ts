/**
 * Caso 2026-12-17: dio «María rosa López García» (una palabra
 * en minúscula), teléfono, correo y «No» = particular, pero Inés
 * volvió a pedir el nombre completo y luego cerró con «Gracias»
 * sin pedir la confirmación. El nombre dado
 * tras pedirlo cuenta aunque venga en mayúsculas/minúsculas mixtas,
 * y un gracias en pleno flujo continúa la cita, no la cierra.
 * Decisión 2026-12-19: la visita (recurrente/primera vez) ya no se
 * pide; tras la cobertura sigue la confirmación final.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bookingContinuationFallback,
  bookingFlowState,
  extractFullNameFromText,
  runAssistant,
} from '../worker/integrations/deepseek';
import type { IntegrationEnv } from '../worker/integrations/types';

afterEach(() => vi.unstubAllGlobals());

const history = [
  {
    role: 'assistant' as const,
    content:
      'Perfecto 😊 Le anoto el miércoles 23 de diciembre a las 4:40 p.m. 👩 ¿Me deja su nombre completo?',
  },
  { role: 'user' as const, content: 'María rosa López García' },
  {
    role: 'assistant' as const,
    content: 'Gracias, María Rosa 😊 📱 ¿Me deja su teléfono de WhatsApp o móvil?',
  },
  { role: 'user' as const, content: '473 0000000' },
  {
    role: 'assistant' as const,
    content:
      'Gracias 😊 📧 ¿Me deja su correo electrónico? Es obligatorio para enviarle su confirmación y recordatorios.',
  },
  { role: 'user' as const, content: 'maria.prueba@example.com' },
  {
    role: 'assistant' as const,
    content: 'Gracias 😊 🏥 ¿Es paciente de RED MEDICA o particular?',
  },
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

async function reply(text: string, hist = history) {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const result = await runAssistant(
    makeEnv(),
    {
      tenantId: 'tenant-demo',
      tenantSlug: 'demo',
      conversationId: 'conv-nombre-mixto',
      psid: '1234567890123456',
      aiSettings: settings,
    },
    text,
    hist,
  );
  expect(fetchMock).not.toHaveBeenCalled();
  return result.reply;
}

describe('Nombre mixto: nombre mixto + gracias en pleno flujo', () => {
  it('nombre tras pedirlo cuenta con mayúsculas/minúsculas mixtas', () => {
    expect(extractFullNameFromText('María rosa López García', true)).toBe(
      'María rosa López García',
    );
    expect(extractFullNameFromText('María rosa', true)).toBe('María rosa');
    // Sin contexto de pedir nombre, una frase mixta no se guarda.
    expect(extractFullNameFromText('Me interesa mucho', true)).toBeNull();
    expect(extractFullNameFromText('Alguna recomendación', true)).toBeNull();
  });

  it('tras «No» sigue confirmación final sin repetir nombre/teléfono/correo', () => {
    const state = bookingFlowState(history, 'No', null, '2026-12-17');
    expect(state.has).toEqual({
      nombre: true,
      telefono: true,
      correo: true,
      cobertura: true,
      visita: false,
    });
    const next = bookingContinuationFallback(history, 'No', null, '2026-12-17');
    expect(next).toContain(
      '¿Confirmo su cita del miércoles 23 de diciembre a las 4:40 p.m. y el aviso de privacidad?',
    );
    expect(next).not.toMatch(/recurrente|primera vez/i);
    expect(next).not.toMatch(/nombre completo|teléfono|correo/i);
  });

  it('runAssistant: «No» = particular + confirmación final, sin repetir datos', async () => {
    const text = await reply('No');
    expect(text).toContain('Lo registro como particular');
    expect(text).toContain(
      '¿Confirmo su cita del miércoles 23 de diciembre a las 4:40 p.m. y el aviso de privacidad?',
    );
    expect(text).not.toMatch(/recurrente|primera vez/i);
    expect(text).not.toMatch(/nombre completo|teléfono|correo electrónico/i);
  });

  it.each(['Gracias', 'Igualmente gracias', 'Buen día'])(
    '«%s» en pleno flujo no cierra: sigue confirmación final',
    async (text) => {
      const hist = [
        ...history,
        { role: 'user' as const, content: 'No' },
        {
          role: 'assistant' as const,
          content:
            'Perfecto 🙏 Lo registro como particular.\n¿Confirmo su cita del miércoles 23 de diciembre a las 4:40 p.m. y el aviso de privacidad? Responda Sí.',
        },
      ];
      const out = await reply(text, hist);
      expect(out).toContain(
        '¿Confirmo su cita del miércoles 23 de diciembre a las 4:40 p.m. y el aviso de privacidad?',
      );
      expect(out).not.toMatch(/recurrente|primera vez/i);
      expect(out).not.toMatch(/excelente día|quedamos al pendiente/i);
      expect(out).not.toMatch(/nombre completo|teléfono|correo/i);
    },
  );

  it('con recurrente dado, sigue confirmación final sin repetir nombre', async () => {
    const hist = [
      ...history,
      { role: 'user' as const, content: 'No' },
      {
        role: 'assistant' as const,
        content:
          'Perfecto 🙏 Lo registro como particular.\nGracias 🙏 Seguimos con el miércoles 23 de diciembre a las 4:40 p.m. 🔁 ¿Es paciente recurrente o es su primera vez?',
      },
      { role: 'user' as const, content: 'Ya e ido con ella' },
      {
        role: 'assistant' as const,
        content: 'Buen día, María Rosa 😊 📝 Solo me falta un dato: 🔁 ¿es paciente recurrente o es su primera vez con la doctora?',
      },
    ];
    const out = await reply('Recurrente', hist);
    expect(out).toContain('¿Confirmo su cita del miércoles 23 de diciembre a las 4:40 p.m. y el aviso de privacidad?');
    expect(out).not.toMatch(/nombre completo|teléfono|correo/i);
  });
});
