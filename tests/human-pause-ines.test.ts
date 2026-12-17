/** Pausa humana + typing de Inés (2026-12-16). Sin red real. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { humanTypingPauseMs } from '../worker/integrations/human-pause';
import { sendMessengerTypingOn } from '../worker/integrations/messenger';
import { sendZapierMessengerMessage } from '../worker/integrations/zapier-messenger';
import type { IntegrationEnv } from '../worker/integrations/types';

afterEach(() => vi.unstubAllGlobals());

describe('humanTypingPauseMs', () => {
  it('respuesta corta instantánea espera ~1.6s, no sale robot', () => {
    const ms = humanTypingPauseMs({ text: 'Sí 😊 $1,200 MXN', elapsedMs: 0 });
    expect(ms).toBeGreaterThanOrEqual(1400);
    expect(ms).toBeLessThanOrEqual(2000);
  });
  it('respuesta larga espera más, con tope 4.5s', () => {
    const short = humanTypingPauseMs({ text: 'Hola', elapsedMs: 0 });
    const long = humanTypingPauseMs({ text: 'x'.repeat(900), elapsedMs: 0 });
    expect(long).toBeGreaterThan(short);
    expect(long).toBeLessThanOrEqual(4500);
  });
  it('descuenta lo que ya tardó la IA: respiro mínimo', () => {
    expect(humanTypingPauseMs({ text: 'Hola', elapsedMs: 11000 })).toBe(350);
  });
  it('urgente/emergencia no espera', () => {
    expect(humanTypingPauseMs({ text: 'Llame al 911', urgent: true })).toBe(0);
  });
  it('semilla varía sin salirse de rango', () => {
    for (const seed of ['a', 'evt-123', 'mid-xyz', 'otro']) {
      const ms = humanTypingPauseMs({ text: 'Confirmo su cita', elapsedMs: 0, seed });
      expect(ms).toBeGreaterThanOrEqual(1000);
      expect(ms).toBeLessThanOrEqual(4500);
    }
  });
});

const PSID = '1234567890123456';

describe('typing_on Meta directo', () => {
  it('manda sender_action typing_on con token y ventana', async () => {
    const fetchMock = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const env = {
      APP_ENV: 'production', DEMO_MODE: 'false',
      META_PAGE_ACCESS_TOKEN: 'token-de-prueba',
    } as IntegrationEnv;
    const ok = await sendMessengerTypingOn(env, { psid: PSID, lastInboundAt: new Date() });
    expect(ok).toBe(true);
    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    expect(body).toEqual({ recipient: { id: PSID }, sender_action: 'typing_on' });
  });
  it('sin token no manda nada y no truena', async () => {
    const fetchMock = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const env = { APP_ENV: 'production', DEMO_MODE: 'false' } as IntegrationEnv;
    expect(await sendMessengerTypingOn(env, { psid: PSID, lastInboundAt: new Date() })).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('payload Zapier trae typing (Zap actual lo ignora)', () => {
  it('incluye sender_action/typing/typing_ms sin cambiar text/recipient', async () => {
    const fetchMock = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const env = {
      APP_ENV: 'production', DEMO_MODE: 'false',
      ZAPIER_BRIDGE_SECRET: 'secreto-puente-zapier-de-prueba-123456',
      ZAPIER_OUTBOUND_WEBHOOK_URL: 'https://hooks.zapier.com/hooks/catch/123456/abcdef/',
    } as IntegrationEnv;
    const r = await sendZapierMessengerMessage(env, {
      psid: PSID, text: 'Hola 😊', lastInboundAt: new Date(), typingMs: 1800,
    });
    expect(r.status).toBe('sent');
    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    expect(body.recipient_id).toBe(PSID);
    expect(body.text).toBe('Hola 😊');
    expect(body.sender_action).toBe('typing_on');
    expect(body.typing).toBe(true);
    expect(body.typing_ms).toBe(1800);
  });
});
