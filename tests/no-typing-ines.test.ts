/** Inés responde normal: sin pausa artificial ni typing (2026-12-16). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendZapierMessengerMessage } from '../worker/integrations/zapier-messenger';
import type { IntegrationEnv } from '../worker/integrations/types';

afterEach(() => vi.unstubAllGlobals());

describe('respuesta normal sin escribiendo', () => {
  it('payload Zapier no trae sender_action ni campos typing', async () => {
    const fetchMock = vi.fn(async (_url: unknown, _init?: RequestInit) =>
      new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const env = {
      APP_ENV: 'production',
      DEMO_MODE: 'false',
      ZAPIER_BRIDGE_SECRET: 'secreto-de-prueba-suficientemente-largo',
      ZAPIER_OUTBOUND_WEBHOOK_URL:
        'https://hooks.zapier.com/hooks/catch/123456/abcdef/',
    } as IntegrationEnv;
    const r = await sendZapierMessengerMessage(env, {
      psid: '1234567890123456',
      text: 'Hola 😊',
      lastInboundAt: new Date(),
    });
    expect(r.status).toBe('sent');
    const body = JSON.parse(
      String((fetchMock.mock.calls[0][1] as RequestInit).body),
    );
    expect(body.recipient_id).toBe('1234567890123456');
    expect(body.text).toBe('Hola 😊');
    expect(body).not.toHaveProperty('sender_action');
    expect(body).not.toHaveProperty('typing');
    expect(body).not.toHaveProperty('typing_ms');
  });
});
