/**
 * Transporte Messenger vía Zapier (puente autorizado por Pandito el
 * 2026-12-14). Este módulo NO habla con la Graph API: entrega la respuesta
 * al Catch Hook del segundo Zap y Zapier ejecuta «Send Message From Page».
 *
 * Seguridad/alcance:
 * - La URL saliente y el secreto compartido viven solo en Worker Secrets.
 * - Solo se acepta una URL https de hooks.zapier.com (anti-SSRF si el
 *   secreto se carga mal); nunca se loguea la URL, el secreto, el PSID ni
 *   el texto.
 * - Demo explícita o señales demo contradictorias: cero salidas externas,
 *   igual que Messenger/Resend/DeepSeek/Google.
 * - Un 2xx de Zapier significa «Catch Hook aceptó el payload», no prueba
 *   de entrega final en Messenger; el detail lo dice así.
 */
import { isValidMessengerPsid, isWithin24hWindow } from './messenger';
import {
  errorName,
  hasContradictoryDemoSignals,
  isDemo,
  messengerPsidAllowed,
  type IntegrationEnv,
  type SendResult,
} from './types';

export interface SendZapierMessengerInput {
  psid: string;
  text: string;
  pageId?: string;
  /** ID del mensaje entrante (o clave determinista si Zapier no lo expone). */
  messageId?: string;
  /** Clave estable para correlacionar/reintentar sin duplicar la cita. */
  idempotencyKey?: string;
  lastInboundAt?: string | Date | null;
  now?: Date;
}

function usableSecret(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** URL Catch Hook válida: https + host exacto de Zapier, sin credenciales. */
export function zapierOutboundUrl(
  env: IntegrationEnv | null | undefined,
): string | undefined {
  const raw = usableSecret(env?.ZAPIER_OUTBOUND_WEBHOOK_URL);
  if (!raw || /\s/.test(raw)) return undefined;
  try {
    const url = new URL(raw);
    if (
      url.protocol !== 'https:' ||
      url.hostname !== 'hooks.zapier.com' ||
      url.username ||
      url.password ||
      !url.pathname.startsWith('/hooks/catch/')
    ) {
      return undefined;
    }
    return url.toString();
  } catch {
    return undefined;
  }
}

export function zapierBridgeSecret(
  env: IntegrationEnv | null | undefined,
): string {
  const secret = usableSecret(env?.ZAPIER_BRIDGE_SECRET);
  // Un secreto corto o con espacios no protege el endpoint: fail-closed.
  return secret.length >= 24 && !/\s/.test(secret) ? secret : '';
}

/** ¿Puente listo para una salida real (fuera de demo y con ambos secretos)? */
export function isZapierMessengerConfigured(
  env: IntegrationEnv | null | undefined,
): boolean {
  return Boolean(
    zapierBridgeSecret(env) &&
      zapierOutboundUrl(env) &&
      !isDemo(env) &&
      !hasContradictoryDemoSignals(env),
  );
}

export async function sendZapierMessengerMessage(
  env: IntegrationEnv,
  input: SendZapierMessengerInput,
): Promise<SendResult> {
  const psid = typeof input?.psid === 'string' ? input.psid.trim() : '';
  const text = typeof input?.text === 'string' ? input.text.trim() : '';
  if (!isValidMessengerPsid(psid) || !text) {
    return {
      status: 'failed',
      provider: 'zapier',
      detail: 'Destinatario o texto de Messenger inválido; no se envió a Zapier.',
    };
  }
  if (!messengerPsidAllowed(env, psid)) {
    return {
      status: 'test_logged',
      provider: 'zapier',
      detail:
        'Prueba controlada activa: destinatario fuera de MESSENGER_TEST_PSID; respuesta NO enviada a Zapier.',
    };
  }
  if (isDemo(env) || hasContradictoryDemoSignals(env)) {
    return {
      status: 'test_logged',
      provider: 'zapier',
      detail:
        'Respuesta de prueba registrada, NO enviada a Zapier (demo explícita o señales demo contradictorias).',
    };
  }
  const secret = zapierBridgeSecret(env);
  const url = zapierOutboundUrl(env);
  if (!secret || !url) {
    return {
      status: 'not_configured',
      provider: 'zapier',
      detail:
        'Puente Zapier no configurado (faltan ZAPIER_BRIDGE_SECRET y/o ZAPIER_OUTBOUND_WEBHOOK_URL válidos); respuesta NO enviada.',
    };
  }
  if (!isWithin24hWindow(input.lastInboundAt, input.now ?? new Date())) {
    return {
      status: 'skipped_window',
      provider: 'zapier',
      detail:
        'Fuera de la ventana de 24 h de Messenger o sin prueba de ella; no se envió a Zapier.',
    };
  }

  const pageId =
    typeof input.pageId === 'string' && /^\d+$/.test(input.pageId.trim())
      ? input.pageId.trim()
      : undefined;
  const messageId =
    typeof input.messageId === 'string' && input.messageId.trim()
      ? input.messageId.trim().slice(0, 256)
      : undefined;
  const idempotencyKey =
    typeof input.idempotencyKey === 'string' && input.idempotencyKey.trim()
      ? input.idempotencyKey.trim().slice(0, 256)
      : messageId;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Pandito-Zapier-Secret': secret,
      },
      body: JSON.stringify({
        // Nombres redundantes a propósito: en el Zap se mapea recipient_id
        // -> Recipient Id y text -> Text; psid/reply_text quedan como
        // alias legibles si Zapier renombra los campos al probar.
        psid,
        recipient_id: psid,
        text: text.slice(0, 2000),
        reply_text: text.slice(0, 2000),
        ...(pageId ? { page_id: pageId } : {}),
        ...(messageId ? { message_id: messageId } : {}),
        ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
        // El segundo Zap debe filtrar por este valor antes de enviar; así
        // conocer solo la URL Catch Hook no basta para mandar como Página.
        bridge_secret: secret,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return {
        status: 'failed',
        provider: 'zapier',
        detail: `Zapier Catch Hook respondió ${res.status}; respuesta no aceptada y queda para reintento.`,
      };
    }
    return {
      status: 'sent',
      provider: 'zapier',
      detail:
        'Respuesta aceptada por el Catch Hook de Zapier (entrega final en Messenger no confirmada por esta respuesta).',
      // Catch Hook no devuelve el mid saliente de Messenger. NO reutilizar
      // idempotencyKey/messageId como providerMessageId: es el id del
      // entrante y messages tiene UNIQUE(channel, external_message_id);
      // guardarlo en la respuesta chocaba con la fila inbound y la
      // respuesta se perdía del panel/cola. La correlación vive en
      // metadata.webhook_event_key y en el payload idempotency_key.
    };
  } catch (err) {
    return {
      status: 'failed',
      provider: 'zapier',
      detail: `Error de red al entregar a Zapier (${errorName(err)}); respuesta queda para reintento.`,
    };
  }
}
