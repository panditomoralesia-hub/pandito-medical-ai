/**
 * Captura 2026-12-16: flyer del anuncio tratado como «archivo para
 * revisión» y «Este paquete sigue disponible» contestado pidiendo
 * repetir la pregunta. Sintético, cero red/PII.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isClinicalAttachmentContext,
  isPackageAvailabilityQuestion,
  runAssistant,
} from '../worker/integrations/deepseek';
import type { IntegrationEnv } from '../worker/integrations/types';

afterEach(() => vi.unstubAllGlobals());

const settings = {
  enabled: true,
  assistantName: 'Inés Carranza',
  mainOffer: {
    name: 'Chequeo ginecológico completo',
    priceCents: 120000,
    priceLabel: '$1,200 MXN',
    pricePermanent: true,
    doctor: 'Dra. Blanca Carranza',
    includes: [
      'consulta', 'Papanicolaou', 'ultrasonido pélvico',
      'ultrasonido endovaginal', 'revisión de mamas',
      'detección de cáncer cérvico uterino',
      'detección de cáncer ovárico',
    ],
    address:
      'Plaza de la Paz núm. 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto.',
    schedule: {
      days: 'lunes a viernes',
      startTimes: ['16:40', '17:20', '18:00', '18:40', '19:20', '20:00'],
      lastAppointmentEnds: '20:40',
    },
    durationMinutes: 40,
  },
} as never;

function fakeEnv() {
  const calls: { sql: string; binds: unknown[] }[] = [];
  const makeStmt = (sql: string) => {
    const stmt = {
      binds: [] as unknown[],
      bind(...args: unknown[]) { stmt.binds = args; return stmt; },
      first: async () => null,
      all: async () => {
        calls.push({ sql, binds: stmt.binds });
        return { results: [], success: true, meta: { changes: 0 } };
      },
      run: async () => {
        calls.push({ sql, binds: stmt.binds });
        return { success: true, meta: { changes: 1 } };
      },
    };
    return stmt;
  };
  const env = {
    DB: { prepare: makeStmt, batch: async () => [] },
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://app.recepcionmedica.com',
    [['DEEPSEEK', 'API', 'KEY'].join('_')]: 'clave-sintetica',
  } as unknown as IntegrationEnv;
  return { env, calls };
}

const ctx = {
  tenantId: 'tenant-demo',
  tenantSlug: 'demo',
  conversationId: 'conv-flyer',
  psid: '1234567890123456',
  aiSettings: settings,
};

const assistantOfferHistory = [
  {
    role: 'assistant' as const,
    content:
      'Hola 😊 El chequeo incluye consulta, Papanicolaou, ultrasonido pélvico y endovaginal por $1,200 MXN.',
  },
];

describe('flyer/anuncio no es archivo clínico', () => {
  it('adjunto sin texto tras oferta de Inés: neutro, sin cola', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env, calls } = fakeEnv();
    const result = await runAssistant(
      env,
      { ...ctx, hasAttachment: true },
      '',
      assistantOfferHistory,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.needsHumanQueue).not.toBe(true);
    expect(result.reply).toMatch(/recibí su mensaje/i);
    expect(result.reply).not.toMatch(/archivo|revisión del equipo|registrado/i);
    expect(calls.some((c) => /status\s*=\s*'pending'/.test(c.sql))).toBe(false);
  });

  it('adjunto del anuncio + pregunta paquete: sí $1,200, sin cola', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env, calls } = fakeEnv();
    const result = await runAssistant(
      env,
      { ...ctx, hasAttachment: true },
      'Este paquete sigue disponible',
      assistantOfferHistory,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.needsHumanQueue).not.toBe(true);
    expect(result.reply).toMatch(/^Sí 😊/);
    expect(result.reply).toContain('$1,200 MXN');
    expect(result.reply).not.toMatch(/archivo|revisión|repita/i);
    expect(calls.some((c) => /status\s*=\s*'pending'/.test(c.sql))).toBe(false);
  });

  it('contexto clínico solo lo marca la paciente, no Inés', () => {
    expect(isClinicalAttachmentContext('', assistantOfferHistory)).toBe(false);
    expect(
      isClinicalAttachmentContext('es el flyer del anuncio, ¿sigue el paquete?', []),
    ).toBe(false);
    expect(
      isClinicalAttachmentContext('¿el paquete incluye Papanicolaou?', []),
    ).toBe(false);
    expect(isClinicalAttachmentContext('aquí está mi estudio', [])).toBe(true);
    expect(
      isClinicalAttachmentContext('', [
        { role: 'user', content: 'le mando mis resultados' },
      ]),
    ).toBe(true);
  });

  it('adjunto de estudio real sigue a cola humana', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env, calls } = fakeEnv();
    const result = await runAssistant(
      env,
      { ...ctx, hasAttachment: true },
      'aquí está mi estudio',
      [],
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.needsHumanQueue).toBe(true);
    expect(result.reply).toMatch(/archivo|registrado/i);
    expect(calls.some((c) => /status\s*=\s*'pending'/.test(c.sql))).toBe(true);
  });
});

describe('paquete disponible determinista', () => {
  it.each([
    'Este paquete sigue disponible',
    '¿sigue disponible el paquete?',
    'todavía tienen la promoción',
    '¿la promo sigue vigente?',
    'aún está disponible el paquete de 1200',
  ])('intent: %s', (text) => {
    expect(isPackageAvailabilityQuestion(text)).toBe(true);
  });

  it('captura exacta tras error de archivo: sí, sin pedir repetir', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env } = fakeEnv();
    const result = await runAssistant(
      env,
      ctx,
      'Este paquete sigue disponible',
      [
        ...assistantOfferHistory,
        {
          role: 'assistant',
          content:
            'Gracias 🙏 Recibí su archivo. Quedó registrado para revisión del equipo.',
        },
      ],
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toMatch(/^Sí 😊/);
    expect(result.reply).toContain('$1,200 MXN');
    expect(result.reply).not.toMatch(/repita|archivo|revisión/i);
  });
});
