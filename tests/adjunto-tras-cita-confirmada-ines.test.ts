/**
 * Regresión permanente — caso real 2026-12-18 (sintético, sin PII):
 * una paciente con cita YA confirmada mandó por Messenger la captura
 * de su propia liga de cita y Inés le contestó el acuse genérico
 * «Gracias 😊 Recibí su mensaje. ¿Quiere información del paquete o
 * agendar su chequeo?», reiniciándole la venta como si no tuviera
 * cita. Un adjunto que no pide nada nuevo nunca reinicia el flujo:
 * - con cita próxima real: acuse corto con ESA cita;
 * - con intervención humana reciente (último saliente = persona):
 *   silencio, la persona lleva el hilo;
 * - sin cita y sin humano: se conserva el acuse anterior;
 * - un adjunto de estudio sigue yendo a cola humana.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  attachmentTextAsksSomethingNew,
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
    doctor: 'Dra. Test',
    includes: ['consulta', 'Papanicolaou'],
    address: 'Calle Sintética 1, Guanajuato, Gto.',
    schedule: {
      days: 'lunes a viernes',
      startTimes: ['16:40', '20:00'],
      lastAppointmentEnds: '20:40',
    },
    durationMinutes: 40,
  },
} as never;

function fakeEnv(opts: {
  upcoming?: boolean;
  lastOutbound?: { sender_type: string; created_at: string } | null;
}) {
  const calls: { sql: string }[] = [];
  const future = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
  const makeStmt = (sql: string) => {
    const stmt = {
      bind(..._args: unknown[]) { return stmt; },
      first: async () => {
        calls.push({ sql });
        if (sql.includes('FROM tenants')) return { status: 'active' };
        if (sql.includes("direction = 'outbound'")) return opts.lastOutbound ?? null;
        if (sql.includes('FROM appointments a JOIN patients p')) {
          return opts.upcoming
            ? { starts_at: future, code: 'PM-SINTETICO', status: 'reserved' }
            : null;
        }
        return null;
      },
      all: async () => {
        calls.push({ sql });
        return { results: [], success: true, meta: { changes: 0 } };
      },
      run: async () => {
        calls.push({ sql });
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
  conversationId: 'conv-sintetica',
  psid: '1234567890123456',
  aiSettings: settings,
};

const historyTrasConfirmar = [
  { role: 'user' as const, content: 'Sí, confirmo' },
  {
    role: 'assistant' as const,
    content: '✅ ¡Listo! Su cita quedó reservada 😊 🎟️ Folio: PM-SINTETICO',
  },
  { role: 'user' as const, content: 'gracias' },
];

describe('adjunto tras cita confirmada (caso 2026-12-18)', () => {
  it('captura de su liga de cita: acuse con su cita, sin reiniciar venta', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env } = fakeEnv({
      upcoming: true,
      lastOutbound: { sender_type: 'ai', created_at: new Date().toISOString() },
    });
    const result = await runAssistant(
      env,
      { ...ctx, hasAttachment: true },
      '',
      historyTrasConfirmar,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toMatch(/su cita sigue registrada/i);
    expect(result.reply).not.toMatch(/información del paquete o agendar/i);
    expect(result.needsHumanQueue).not.toBe(true);
  });

  it('intervención humana reciente: silencio, no contesta encima', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env } = fakeEnv({
      upcoming: true,
      lastOutbound: {
        sender_type: 'human',
        created_at: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
      },
    });
    const result = await runAssistant(
      env,
      { ...ctx, hasAttachment: true },
      '',
      historyTrasConfirmar,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.reply).toBe('');
  });

  it('sin cita y sin humano reciente: se conserva el acuse anterior', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env } = fakeEnv({ upcoming: false, lastOutbound: null });
    const result = await runAssistant(
      env,
      { ...ctx, hasAttachment: true },
      '',
      [{ role: 'assistant' as const, content: 'Hola 😊 ¿En qué le ayudo?' }],
    );
    expect(result.reply).toContain('¿Quiere información del paquete o agendar su chequeo?');
  });

  it('adjunto de estudio con cita sigue a cola humana', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { env, calls } = fakeEnv({
      upcoming: true,
      lastOutbound: { sender_type: 'ai', created_at: new Date().toISOString() },
    });
    const result = await runAssistant(
      env,
      { ...ctx, hasAttachment: true },
      'aquí está mi estudio',
      historyTrasConfirmar,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.needsHumanQueue).toBe(true);
    expect(calls.some((c) => /status\s*=\s*'pending'/.test(c.sql))).toBe(true);
  });

  it('qué adjuntos piden algo nuevo y cuáles no', () => {
    expect(attachmentTextAsksSomethingNew('')).toBe(false);
    expect(attachmentTextAsksSomethingNew('gracias')).toBe(false);
    expect(attachmentTextAsksSomethingNew('buenas tardes')).toBe(false);
    expect(attachmentTextAsksSomethingNew('quiero cancelar mi cita')).toBe(true);
    expect(attachmentTextAsksSomethingNew('¿cuánto cuesta el chequeo?')).toBe(true);
  });
});
