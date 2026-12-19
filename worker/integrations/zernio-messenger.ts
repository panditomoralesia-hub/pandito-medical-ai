/**
 * Transporte Messenger vía Zernio (piloto autorizado por Pandito el
 * 2026-12-16). Zernio conecta la Facebook Page con su app autorizada y
 * expone inbox por webhook/API; este módulo solo envía texto a una
 * conversación Zernio ya mapeada (accountId + conversationId).
 *
 * Seguridad/alcance:
 * - API key y secreto de webhook viven solo en Worker Secrets.
 * - Host fijo https://zernio.com (anti-SSRF); nunca se loguea clave,
 *   PSID, IDs de conversación ni texto.
 * - Demo explícita o señales contradictorias: cero salidas externas.
 * - Ventana Messenger 24 h obligatoria; nunca HUMAN_AGENT automático.
 * - Idempotency-Key determinista: reintentar el mismo envío no duplica.
 * - 2xx = aceptado por Zernio, no entrega final confirmada en Messenger.
 */
import { isValidMessengerPsid, isWithin24hWindow } from './messenger';
import { cleanDisplayName } from '../lib/patient-name';
import { truncateForMessenger, MESSENGER_TEXT_LIMIT } from './zapier-messenger';
import {
  errorName,
  hasContradictoryDemoSignals,
  isDemo,
  messengerPsidAllowed,
  type IntegrationEnv,
  type SendResult,
} from './types';

export interface SendZernioMessengerInput {
  psid: string;
  text: string;
  accountId?: string;
  conversationId?: string;
  pageId?: string;
  messageId?: string;
  idempotencyKey?: string;
  lastInboundAt?: string | Date | null;
  now?: Date;
}

function usableSecret(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function zernioApiKey(
  env: IntegrationEnv | null | undefined,
): string {
  const key = usableSecret(env?.ZERNIO_API_KEY);
  return key.length >= 16 && !/\s/.test(key) ? key : '';
}

export function zernioWebhookSecret(
  env: IntegrationEnv | null | undefined,
): string {
  const secret = usableSecret(env?.ZERNIO_WEBHOOK_SECRET);
  return secret.length >= 24 && !/\s/.test(secret) ? secret : '';
}

export function isZernioMessengerConfigured(
  env: IntegrationEnv | null | undefined,
): boolean {
  return Boolean(
    zernioApiKey(env) &&
      zernioWebhookSecret(env) &&
      !isDemo(env) &&
      !hasContradictoryDemoSignals(env),
  );
}

function cleanId(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, 256) : '';
}

export async function sendZernioMessengerMessage(
  env: IntegrationEnv,
  input: SendZernioMessengerInput,
): Promise<SendResult> {
  const psid = cleanId(input?.psid);
  const text = typeof input?.text === 'string' ? input.text.trim() : '';
  const accountId = cleanId(input?.accountId);
  const conversationId = cleanId(input?.conversationId);
  if (!isValidMessengerPsid(psid) || !text) {
    return {
      status: 'failed',
      provider: 'zernio',
      detail: 'Destinatario o texto de Messenger inválido; no se envió a Zernio.',
    };
  }
  if (!messengerPsidAllowed(env, psid)) {
    return {
      status: 'test_logged',
      provider: 'zernio',
      detail:
        'Prueba controlada activa: destinatario fuera de MESSENGER_TEST_PSID; respuesta NO enviada a Zernio.',
    };
  }
  if (isDemo(env) || hasContradictoryDemoSignals(env)) {
    return {
      status: 'test_logged',
      provider: 'zernio',
      detail:
        'Respuesta de prueba registrada, NO enviada a Zernio (demo explícita o señales demo contradictorias).',
    };
  }
  // Ventana primero: una conversación previa al corte a Zernio (sin
  // mapeo) cuyo último entrante ya pasó de 24 h es skipped_window, no
  // not_configured. Así el recordatorio cae al rescate por correo de
  // notifications.ts en vez de morir como fallo de configuración, y
  // nunca se intenta HUMAN_AGENT automático fuera de ventana.
  if (!isWithin24hWindow(input.lastInboundAt, input.now ?? new Date())) {
    return {
      status: 'skipped_window',
      provider: 'zernio',
      detail:
        'Fuera de la ventana de 24 h de Messenger o sin prueba de ella; no se envió a Zernio ni se usó HUMAN_AGENT automático.',
    };
  }
  const apiKey = zernioApiKey(env);
  if (!apiKey || !accountId || !conversationId) {
    return {
      status: 'not_configured',
      provider: 'zernio',
      detail:
        'Zernio no configurado para esta conversación (falta ZERNIO_API_KEY válida o mapeo accountId/conversationId); respuesta NO enviada y sin fallback silencioso.',
    };
  }

  const idempotencyKey =
    cleanId(input.idempotencyKey) || cleanId(input.messageId);
  const outbound = truncateForMessenger(text);
  try {
    const res = await fetch(
      `https://zernio.com/api/v1/inbox/conversations/${encodeURIComponent(conversationId)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          ...(idempotencyKey
            ? { 'Idempotency-Key': idempotencyKey.slice(0, 255) }
            : {}),
        },
        body: JSON.stringify({
          accountId,
          message: outbound.text,
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) {
      // No se lee el cuerpo: puede ecoar datos de la conversación.
      return {
        status: 'failed',
        provider: 'zernio',
        detail: `Zernio respondió ${res.status}; respuesta no aceptada y queda para reintento.${outbound.truncated ? ` El texto supera ${MESSENGER_TEXT_LIMIT} caracteres y saldría recortado con aviso visible.` : ''}`,
      };
    }
    let providerMessageId: string | undefined;
    try {
      const data = (await res.json()) as Record<string, unknown>;
      const message =
        data.message && typeof data.message === 'object'
          ? (data.message as Record<string, unknown>)
          : data;
      const candidate =
        message.platformMessageId ?? message.id ?? data.id;
      if (typeof candidate === 'string' && candidate.trim()) {
        providerMessageId = candidate.trim().slice(0, 256);
      }
    } catch {
      // 2xx sin JSON legible sigue siendo aceptación de Zernio.
    }
    return {
      status: 'sent',
      provider: 'zernio',
      detail:
        'accepted_by_zernio: respuesta aceptada por Zernio (entrega final en Messenger no confirmada por esta respuesta).' +
        (outbound.truncated
          ? ` Texto recortado a ${MESSENGER_TEXT_LIMIT} caracteres con aviso visible al final.`
          : ''),
      ...(providerMessageId ? { providerMessageId } : {}),
    };
  } catch (err) {
    // Idempotency-Key hace seguro reintentar con la misma clave; aun así
    // el estado honesto es unknown_maybe_sent hasta confirmar.
    return {
      status: 'unknown_maybe_sent',
      provider: 'zernio',
      detail: `unknown_maybe_sent: sin respuesta de Zernio (${errorName(err)}); pudo aceptar el mensaje. Reintentar solo con la misma Idempotency-Key.`,
    };
  }
}

export type ZernioIdentityDiscovery =
  | { status: 'found'; accountId: string; conversationId: string; pageId: string }
  | { status: 'not_found' | 'ambiguous' | 'failed' | 'not_configured'; detail: string };

/**
 * Descubre el mapeo Zernio de una conversación que nació antes del
 * corte (p. ej. atendida por Zapier): al conectar la Page, Zernio
 * reproduce el historial de Meta (hasta 500 conversaciones) y
 * GET /v1/inbox/conversations las lista con participantId = PSID.
 * Solo se acepta coincidencia EXACTA y única de PSID (+ pageId y
 * candado de cuenta/profile del tenant cuando existen); cero o
 * varias coincidencias = no se adivina destinatario. La respuesta
 * trae nombres/último mensaje de otras conversaciones: se filtra en
 * memoria y no se guarda ni loguea nada salvo los IDs de ruteo de la
 * coincidencia. Llamar solo dentro de la ventana de 24 h: fuera de
 * ella no hace falta descubrir nada (skipped_window + correo).
 */
export async function discoverZernioIdentity(
  env: IntegrationEnv,
  input: {
    psid: string;
    pageId?: string;
    accountLock?: string;
    profileLock?: string;
  },
): Promise<ZernioIdentityDiscovery> {
  const psid = cleanId(input?.psid);
  if (!isValidMessengerPsid(psid) || isDemo(env) || hasContradictoryDemoSignals(env)) {
    return { status: 'not_configured', detail: 'Sin descubrimiento Zernio (PSID inválido o demo).' };
  }
  if (!messengerPsidAllowed(env, psid)) {
    return { status: 'not_configured', detail: 'Sin descubrimiento Zernio (prueba controlada).' };
  }
  const apiKey = zernioApiKey(env);
  if (!apiKey) {
    return { status: 'not_configured', detail: 'Falta ZERNIO_API_KEY válida; no se descubrió mapeo.' };
  }
  const params = new URLSearchParams({ platform: 'facebook', limit: '100' });
  const accountLock = cleanId(input.accountLock);
  const profileLock = cleanId(input.profileLock);
  if (accountLock) params.set('accountId', accountLock);
  if (profileLock) params.set('profileId', profileLock);
  let data: unknown;
  try {
    const res = await fetch(
      `https://zernio.com/api/v1/inbox/conversations?${params.toString()}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) {
      return {
        status: 'failed',
        detail: `Zernio respondió ${res.status} al buscar la conversación previa; queda para reintento.`,
      };
    }
    data = await res.json().catch(() => null);
  } catch (err) {
    return {
      status: 'failed',
      detail: `Sin respuesta de Zernio al buscar la conversación previa (${errorName(err)}); queda para reintento.`,
    };
  }
  const rows = Array.isArray((data as { data?: unknown })?.data)
    ? ((data as { data: unknown[] }).data)
    : Array.isArray(data)
      ? data
      : [];
  const pageId = cleanId(input.pageId);
  const matches = new Map<string, { accountId: string; conversationId: string; pageId: string }>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const item = row as Record<string, unknown>;
    if (cleanId(item.participantId) !== psid) continue;
    const platform = cleanId(item.platform).toLowerCase();
    if (platform && platform !== 'facebook') continue;
    const itemPageId = cleanId(item.pageId);
    if (pageId && itemPageId && itemPageId !== pageId) continue;
    const accountId = cleanId(item.accountId);
    const conversationId = cleanId(item.id);
    if (!accountId || !conversationId) continue;
    if (accountLock && accountId !== accountLock) continue;
    matches.set(`${accountId}:${conversationId}`, {
      accountId,
      conversationId,
      pageId: itemPageId || pageId,
    });
  }
  if (matches.size === 1) {
    const [found] = [...matches.values()];
    return { status: 'found', ...found };
  }
  if (matches.size > 1) {
    return {
      status: 'ambiguous',
      detail: 'Zernio devolvió más de una conversación para esta paciente; no se adivina destinatario.',
    };
  }
  return {
    status: 'not_found',
    detail: 'La conversación previa no apareció en el inbox de Zernio; sin mapeo no se envía.',
  };
}

/** Verifica firma Zernio v1 (hex crudo) o v2 Standard Webhooks. */
export async function verifyZernioSignature(
  rawBody: Uint8Array,
  signatureHeader: string | null | undefined | Record<string,string|null|undefined>,
  secret: string,
  nowMs = Date.now(),
): Promise<boolean> {
  if (!secret) return false;
  const headers = typeof signatureHeader === 'object' && signatureHeader !== null ? signatureHeader : null;
  const hmac = async (keyBytes: Uint8Array, data: Uint8Array) => {
    const key = await crypto.subtle.importKey('raw', keyBytes as BufferSource, {name:'HMAC',hash:'SHA-256'}, false, ['sign']);
    return new Uint8Array(await crypto.subtle.sign('HMAC', key, data as BufferSource));
  };
  const equal = (a: Uint8Array, b: Uint8Array) => {
    let diff = a.length ^ b.length;
    for (let i=0;i<Math.max(a.length,b.length);i++) diff |= (a[i]??0) ^ (b[i]??0);
    return diff === 0;
  };
  const decodeB64=(v:string)=>{try{return Uint8Array.from(atob(v),c=>c.charCodeAt(0));}catch{return null;}};
  const keyCandidates:Uint8Array[]=[new TextEncoder().encode(secret)];
  const bare=secret.replace(/^whsec_/,'');
  if(/^[A-Za-z0-9+/]+={0,2}$/.test(bare)){const d=decodeB64(bare);if(d&&d.length>=16)keyCandidates.push(d);}
  if(/^[0-9a-f]+$/i.test(secret)&&secret.length%2===0){const d=Uint8Array.from(secret.match(/../g)!.map(h=>parseInt(h,16)));if(d.length>=16)keyCandidates.push(d);}
  const v1raw=headers?(headers['x-zernio-signature']??headers['x-late-signature']??''):signatureHeader as string|null|undefined??'';
  const v1=v1raw.trim().toLowerCase().replace(/^sha256=/,'');
  if (/^[0-9a-f]{64}$/.test(v1)) {
    for(const kb of keyCandidates){
      const mac=await hmac(kb,rawBody);
      const expected=[...mac].map(b=>b.toString(16).padStart(2,'0')).join('');
      if(equal(new TextEncoder().encode(expected),new TextEncoder().encode(v1)))return true;
    }
    return false;
  }
  if (!headers) return false;
  const id = headers['webhook-id']?.trim() ?? '';
  const timestamp = headers['webhook-timestamp']?.trim() ?? '';
  const signature = headers['webhook-signature']?.trim() ?? '';
  if (!id || !/^\d+$/.test(timestamp) || !signature) return false;
  if (Math.abs(nowMs/1000 - Number(timestamp)) > 300) return false;
  const prefix = new TextEncoder().encode(`${id}.${timestamp}.`);
  const signed = new Uint8Array(prefix.length + rawBody.length);
  signed.set(prefix); signed.set(rawBody, prefix.length);
  for(const kb of keyCandidates){
    const expected=await hmac(kb,signed);
    const ok=signature.split(/\s+/).some(part=>{
      if(!part.startsWith('v1,'))return false;
      const encoded=part.slice(3);
      if(!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))return false;
      const d=decodeB64(encoded);return Boolean(d&&equal(expected,d));
    });
    if(ok)return true;
  }
  return false;
}

/** HMAC-SHA256 hex con clave (huellas sombra sin sal débil). */
export async function zernioHmacHex(
  secret: string,
  value: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign(
      'HMAC',
      key,
      new TextEncoder().encode(value) as BufferSource,
    ),
  );
  return [...mac].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}


/**
 * Nombres de perfil del inbox Zernio para rellenar conversaciones que
 * nacieron antes de capturar sender.name (la bandeja decía
 * «Contacto»). Lista facebook (tope 100) y devuelve PSID ->
 * participantName limpio; la respuesta trae también último mensaje y
 * otros datos: se filtra en memoria y solo salen nombre+PSID de
 * coincidencias facebook. Sin clave/demo/fallo: null (la lista del
 * panel sigue sin nombres, nunca se rompe por esto).
 */
export async function listZernioParticipantNames(
  env: IntegrationEnv,
  input: { accountLock?: string; profileLock?: string; pageId?: string } = {},
): Promise<Map<string, string> | null> {
  if (isDemo(env) || hasContradictoryDemoSignals(env)) return null;
  const apiKey = zernioApiKey(env);
  if (!apiKey) return null;
  const params = new URLSearchParams({ platform: 'facebook', limit: '100' });
  const accountLock = cleanId(input.accountLock);
  const profileLock = cleanId(input.profileLock);
  if (accountLock) params.set('accountId', accountLock);
  if (profileLock) params.set('profileId', profileLock);
  let data: unknown;
  try {
    const res = await fetch(
      `https://zernio.com/api/v1/inbox/conversations?${params.toString()}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) return null;
    data = await res.json().catch(() => null);
  } catch {
    return null;
  }
  const rows = Array.isArray((data as { data?: unknown })?.data)
    ? ((data as { data: unknown[] }).data)
    : Array.isArray(data)
      ? data
      : [];
  const pageId = cleanId(input.pageId);
  const names = new Map<string, string>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const item = row as Record<string, unknown>;
    const psid = cleanId(item.participantId);
    if (!isValidMessengerPsid(psid)) continue;
    const platform = cleanId(item.platform).toLowerCase();
    if (platform && platform !== 'facebook') continue;
    const itemPageId = cleanId(item.pageId);
    if (pageId && itemPageId && itemPageId !== pageId) continue;
    if (accountLock && cleanId(item.accountId) !== accountLock) continue;
    const participant = item.participant && typeof item.participant === 'object'
      ? (item.participant as Record<string, unknown>)
      : {};
    const name = cleanDisplayName(
      item.participantName ?? item.participant_name ?? participant.name,
    );
    if (name && !names.has(psid)) names.set(psid, name);
  }
  return names;
}

/* ------------------------------------------------------------------ */
/* Suscripción de webhooks de Zernio (message.sent)                    */
/*                                                                     */
/* El eco de humano (Business Suite / Page Inbox) solo llega si la     */
/* suscripción de Zernio incluye el evento `message.sent`. Estas       */
/* funciones leen la suscripción con la API key del Worker y, si       */
/* falta el evento en la suscripción que apunta a nuestro webhook,     */
/* lo agregan por PUT conservando nombre, URL y secreto almacenado.    */
/* El secreto de la suscripción NUNCA se devuelve ni se loguea: solo   */
/* viaja de vuelta a Zernio en el PUT cuando ya existía.               */
/* ------------------------------------------------------------------ */

export interface ZernioWebhookSubscriptionInfo {
  id: string;
  name: string;
  url: string;
  events: string[];
  isActive: boolean;
}

interface ZernioWebhookSubscriptionRaw extends ZernioWebhookSubscriptionInfo {
  secret: string;
}

function parseZernioWebhookSubscriptions(data: unknown): ZernioWebhookSubscriptionRaw[] {
  const rows = Array.isArray((data as { webhooks?: unknown })?.webhooks)
    ? ((data as { webhooks: unknown[] }).webhooks)
    : Array.isArray((data as { data?: unknown })?.data)
      ? ((data as { data: unknown[] }).data)
      : Array.isArray(data)
        ? data
        : [];
  const out: ZernioWebhookSubscriptionRaw[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const item = row as Record<string, unknown>;
    const id = cleanId(item._id ?? item.id);
    const url = typeof item.url === 'string' ? item.url.trim().slice(0, 512) : '';
    if (!id || !url) continue;
    const events = Array.isArray(item.events)
      ? item.events.filter((e): e is string => typeof e === 'string').slice(0, 200)
      : [];
    out.push({
      id,
      name: typeof item.name === 'string' ? item.name.slice(0, 100) : '',
      url,
      events,
      isActive: item.isActive !== false,
      secret: typeof item.secret === 'string' ? item.secret : '',
    });
  }
  return out;
}

async function fetchZernioWebhookSubscriptions(
  env: IntegrationEnv,
): Promise<
  | { status: 'ok'; subscriptions: ZernioWebhookSubscriptionRaw[] }
  | { status: 'not_configured' | 'failed'; detail: string }
> {
  if (isDemo(env) || hasContradictoryDemoSignals(env)) {
    return { status: 'not_configured', detail: 'Demo o señales contradictorias; no se tocó Zernio.' };
  }
  const apiKey = zernioApiKey(env);
  if (!apiKey) {
    return { status: 'not_configured', detail: 'Falta ZERNIO_API_KEY válida.' };
  }
  try {
    const res = await fetch('https://zernio.com/api/v1/webhooks/settings', {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return { status: 'failed', detail: `Zernio respondió ${res.status} al leer webhooks.` };
    }
    const data: unknown = await res.json().catch(() => null);
    return { status: 'ok', subscriptions: parseZernioWebhookSubscriptions(data) };
  } catch (err) {
    return { status: 'failed', detail: `Sin respuesta de Zernio al leer webhooks (${errorName(err)}).` };
  }
}

/** Lista sanitizada (sin secretos) de las suscripciones de webhook. */
export async function listZernioWebhookSubscriptions(
  env: IntegrationEnv,
): Promise<
  | { status: 'ok'; subscriptions: ZernioWebhookSubscriptionInfo[] }
  | { status: 'not_configured' | 'failed'; detail: string }
> {
  const r = await fetchZernioWebhookSubscriptions(env);
  if (r.status !== 'ok') return r;
  return {
    status: 'ok',
    subscriptions: r.subscriptions.map(({ secret: _secret, ...rest }) => rest),
  };
}

export interface ZernioEnsureMessageSentResult {
  status: 'already' | 'updated' | 'not_found' | 'not_configured' | 'failed';
  detail: string;
  subscriptions: Array<
    ZernioWebhookSubscriptionInfo & { eventsBefore?: string[] }
  >;
}

/**
 * Garantiza que la suscripción que apunta a `webhookUrlPart`
 * (p. ej. '/api/webhooks/zernio/messenger') incluya `message.sent`.
 * Si ya lo trae, no escribe nada. Si falta, PUT con los eventos
 * actuales + message.sent, conservando nombre/URL/secreto.
 */
export async function ensureZernioMessageSentSubscription(
  env: IntegrationEnv,
  webhookUrlPart: string,
): Promise<ZernioEnsureMessageSentResult> {
  const listed = await fetchZernioWebhookSubscriptions(env);
  if (listed.status !== 'ok') {
    return { status: listed.status, detail: listed.detail, subscriptions: [] };
  }
  const sanitized = (s: ZernioWebhookSubscriptionRaw): ZernioWebhookSubscriptionInfo => ({
    id: s.id, name: s.name, url: s.url, events: s.events, isActive: s.isActive,
  });
  const target = listed.subscriptions.find((s) => s.url.includes(webhookUrlPart));
  if (!target) {
    return {
      status: 'not_found',
      detail: 'Ninguna suscripción de Zernio apunta a nuestro webhook de Messenger.',
      subscriptions: listed.subscriptions.map(sanitized),
    };
  }
  if (target.events.includes('message.sent')) {
    return {
      status: 'already',
      detail: 'La suscripción ya incluía message.sent.',
      subscriptions: listed.subscriptions.map(sanitized),
    };
  }
  const apiKey = zernioApiKey(env);
  const eventsAfter = [...target.events, 'message.sent'];
  try {
    const res = await fetch('https://zernio.com/api/v1/webhooks/settings', {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        _id: target.id,
        name: target.name || 'Recepcion Medica Messenger',
        url: target.url,
        events: eventsAfter,
        ...(target.secret ? { secret: target.secret } : {}),
        isActive: true,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return {
        status: 'failed',
        detail: `Zernio respondió ${res.status} al actualizar la suscripción.`,
        subscriptions: listed.subscriptions.map(sanitized),
      };
    }
  } catch (err) {
    return {
      status: 'failed',
      detail: `Sin respuesta de Zernio al actualizar la suscripción (${errorName(err)}).`,
      subscriptions: listed.subscriptions.map(sanitized),
    };
  }
  // Releer para verificar el estado final real.
  const after = await fetchZernioWebhookSubscriptions(env);
  const finalSubs =
    after.status === 'ok' ? after.subscriptions : listed.subscriptions;
  const finalTarget = finalSubs.find((s) => s.id === target.id);
  const ok = Boolean(finalTarget?.events.includes('message.sent'));
  return {
    status: ok ? 'updated' : 'failed',
    detail: ok
      ? 'Se agregó message.sent a la suscripción y se verificó releyendo.'
      : 'El PUT respondió OK pero al releer message.sent no aparece.',
    subscriptions: finalSubs.map((s) =>
      s.id === target.id
        ? { ...sanitized(s), eventsBefore: target.events }
        : sanitized(s),
    ),
  };
}
