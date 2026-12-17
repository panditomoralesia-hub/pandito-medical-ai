/**
 * Selector de transporte Messenger por tenant + mapeo de identidades
 * de proveedor (Zernio piloto 2026-12-16).
 *
 * settings key `messenger-provider` (is_public=0), JSON:
 *   { "active": "zapier" | "zernio" | "meta",
 *     "shadow": ["zernio"] }
 *
 * Reglas fail-closed:
 * - Sin fila o JSON inválido: comportamiento legado exacto. Si el
 *   puente Zapier está configurado (aunque parcial) manda Zapier;
 *   si no, Meta directo. Desplegar este código no cambia producción.
 * - active='zernio': solo Zernio atiende ese tenant. Zapier/Meta
 *   entrantes se ignoran para no responder doble; si Zernio no está
 *   configurado, not_configured honesto, sin fallback silencioso.
 * - Rollback: active='zapier' y reactivar el Zap entrante.
 * - shadow: el proveedor en sombra solo registra metadatos redactados.
 */
import { isWithin24hWindow, sendMessengerMessage } from './messenger';
import {
  sendZapierMessengerMessage,
  zapierBridgeSecret,
  zapierOutboundUrl,
} from './zapier-messenger';
import {
  discoverZernioIdentity,
  sendZernioMessengerMessage,
  zernioHmacHex,
  zernioWebhookSecret,
} from './zernio-messenger';
import {
  newId,
  nowIso,
  type IntegrationEnv,
  type SendResult,
} from './types';

export type MessengerTransport = 'meta' | 'zapier' | 'zernio';

export interface MessengerProviderSetting {
  active: MessengerTransport;
  shadow: MessengerTransport[];
  /** true si vino de settings; false = legado derivado del entorno. */
  explicit: boolean;
  /** Candado exacto opcional de cuenta/profile Zernio del tenant. */
  zernioAccountId?: string;
  zernioProfileId?: string;
  /** true si el PSID consultado está en la allowlist piloto Zernio. */
  pilotPsid?: boolean;
}

const TRANSPORTS = new Set<string>(['meta', 'zapier', 'zernio']);

export function parseMessengerProviderSetting(
  raw: string | null | undefined,
): {
  active?: MessengerTransport;
  shadow: MessengerTransport[];
  zernioAccountId?: string;
  zernioProfileId?: string;
  pilotPsidHmacs: string[];
} {
  if (!raw) return { shadow: [], pilotPsidHmacs: [] };
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { shadow: [], pilotPsidHmacs: [] };
    }
    const active =
      typeof value.active === 'string' && TRANSPORTS.has(value.active)
        ? (value.active as MessengerTransport)
        : undefined;
    const shadow = Array.isArray(value.shadow)
      ? [
          ...new Set(
            value.shadow.filter(
              (item): item is MessengerTransport =>
                typeof item === 'string' && TRANSPORTS.has(item),
            ),
          ),
        ]
      : [];
    const cleanId = (item: unknown) =>
      typeof item === 'string' && item.trim()
        ? item.trim().slice(0, 256)
        : undefined;
    const pilotPsidHmacs = Array.isArray(value.pilot_psid_hmacs)
      ? value.pilot_psid_hmacs.filter(
          (item): item is string =>
            typeof item === 'string' && /^[0-9a-f]{64}$/i.test(item),
        ).map((item) => item.toLowerCase())
      : [];
    return {
      active,
      shadow,
      zernioAccountId: cleanId(value.zernio_account_id),
      zernioProfileId: cleanId(value.zernio_profile_id),
      pilotPsidHmacs,
    };
  } catch {
    return { shadow: [], pilotPsidHmacs: [] };
  }
}

export function legacyMessengerTransport(
  env: IntegrationEnv | null | undefined,
): MessengerTransport {
  return zapierBridgeSecret(env) || zapierOutboundUrl(env)
    ? 'zapier'
    : 'meta';
}

export async function loadMessengerProvider(
  env: IntegrationEnv,
  tenantId: string,
  psid?: string,
): Promise<MessengerProviderSetting> {
  let raw: string | null = null;
  try {
    const row = await env.DB.prepare(
      "SELECT value FROM settings WHERE tenant_id = ? AND key = 'messenger-provider'",
    )
      .bind(tenantId)
      .first<{ value: string }>();
    raw = row?.value ?? null;
  } catch {
    // DB caída al leer el flag: legado, nunca activar Zernio a ciegas.
    raw = null;
  }
  const parsed = parseMessengerProviderSetting(raw);
  let pilotPsid = false;
  const secret = zernioWebhookSecret(env);
  if (psid && secret && parsed.pilotPsidHmacs.length > 0) {
    const digest = await zernioHmacHex(secret, `pilot-psid:${psid}`);
    pilotPsid = parsed.pilotPsidHmacs.includes(digest);
  }
  if (parsed.active) {
    return {
      // Piloto allowlist: solo ese PSID lo atiende Zernio; el resto del
      // tenant sigue con el transporte activo (Zapier) y Zapier ignora
      // al PSID piloto para no responder doble.
      active: pilotPsid && parsed.shadow.includes('zernio')
        ? 'zernio'
        : parsed.active,
      shadow: parsed.shadow.filter((item) => item !== parsed.active),
      explicit: true,
      zernioAccountId: parsed.zernioAccountId,
      zernioProfileId: parsed.zernioProfileId,
      pilotPsid,
    };
  }
  return {
    active: legacyMessengerTransport(env),
    shadow: parsed.shadow,
    explicit: false,
    zernioAccountId: parsed.zernioAccountId,
    zernioProfileId: parsed.zernioProfileId,
    pilotPsid,
  };
}

export interface ProviderIdentity {
  accountId: string;
  conversationId: string;
  pageId: string;
  psid: string;
}

/**
 * Guarda/actualiza el mapeo Zernio de una conversación. La tabla la
 * crea migrations/0003_zernio_provider_identities.sql; si aún no está
 * aplicada en un entorno, el error propaga solo en modo activo (el
 * caller sombra lo traga: sombra jamás rompe el transporte real).
 */
export async function upsertProviderIdentity(
  env: IntegrationEnv,
  input: {
    tenantId: string;
    provider: MessengerTransport;
    pageId: string;
    psid: string;
    accountId: string;
    conversationId: string;
    profileId?: string;
    conversationRowId?: string | null;
  },
): Promise<void> {
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO provider_identities
       (id, tenant_id, provider, page_id, psid, external_account_id,
        external_conversation_id, external_profile_id, conversation_id,
        created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tenant_id, provider, page_id, psid) DO UPDATE SET
       external_account_id = excluded.external_account_id,
       external_conversation_id = excluded.external_conversation_id,
       external_profile_id = COALESCE(excluded.external_profile_id, provider_identities.external_profile_id),
       conversation_id = COALESCE(excluded.conversation_id, provider_identities.conversation_id),
       updated_at = excluded.updated_at`,
  )
    .bind(
      newId(),
      input.tenantId,
      input.provider,
      input.pageId,
      input.psid,
      input.accountId,
      input.conversationId,
      input.profileId ?? null,
      input.conversationRowId ?? null,
      now,
      now,
    )
    .run();
}

export async function loadProviderIdentity(
  env: IntegrationEnv,
  tenantId: string,
  provider: MessengerTransport,
  psid: string,
  pageId?: string,
): Promise<ProviderIdentity | null> {
  try {
    const row = pageId
      ? await env.DB.prepare(
          `SELECT external_account_id, external_conversation_id, page_id, psid
             FROM provider_identities
            WHERE tenant_id = ? AND provider = ? AND psid = ? AND page_id = ?
            ORDER BY updated_at DESC LIMIT 1`,
        )
          .bind(tenantId, provider, psid, pageId)
          .first<{
            external_account_id: string;
            external_conversation_id: string;
            page_id: string;
            psid: string;
          }>()
      : await env.DB.prepare(
          `SELECT external_account_id, external_conversation_id, page_id, psid
             FROM provider_identities
            WHERE tenant_id = ? AND provider = ? AND psid = ?
            ORDER BY updated_at DESC LIMIT 1`,
        )
          .bind(tenantId, provider, psid)
          .first<{
            external_account_id: string;
            external_conversation_id: string;
            page_id: string;
            psid: string;
          }>();
    if (!row) return null;
    return {
      accountId: row.external_account_id,
      conversationId: row.external_conversation_id,
      pageId: row.page_id,
      psid: row.psid,
    };
  } catch {
    // Tabla aún no migrada = sin mapeo, not_configured honesto arriba.
    return null;
  }
}

export interface SendViaTransportInput {
  tenantId: string;
  transport: MessengerTransport;
  psid: string;
  text: string;
  pageId?: string;
  messageId?: string;
  idempotencyKey?: string;
  lastInboundAt?: string | Date | null;
  now?: Date;
  /** Mapeo ya conocido (entrante Zernio en curso); si falta se busca. */
  zernioAccountId?: string;
  zernioConversationId?: string;
}

/** Único despacho saliente Messenger: Inés, recordatorios y panel. */
export async function sendMessengerViaTransport(
  env: IntegrationEnv,
  input: SendViaTransportInput,
): Promise<SendResult> {
  if (input.transport === 'zernio') {
    let accountId = input.zernioAccountId;
    let conversationId = input.zernioConversationId;
    if (!accountId || !conversationId) {
      const identity = await loadProviderIdentity(
        env,
        input.tenantId,
        'zernio',
        input.psid,
        input.pageId,
      );
      accountId = identity?.accountId;
      conversationId = identity?.conversationId;
    }
    if (
      (!accountId || !conversationId) &&
      isWithin24hWindow(input.lastInboundAt, input.now ?? new Date())
    ) {
      // Conversación previa al corte a Zernio (sin mapeo guardado):
      // descubrirla en el inbox de Zernio por PSID exacto y guardar
      // el mapeo, para que recordatorios/panel/resultados no mueran
      // en not_configured. Fuera de ventana no se descubre nada:
      // sendZernioMessengerMessage devuelve skipped_window y el
      // aviso cae a correo. Fallo transitorio de la búsqueda =
      // failed reintentable (nunca se marca enviado sin enviar).
      const provider = await loadMessengerProvider(
        env,
        input.tenantId,
        input.psid,
      );
      const found = await discoverZernioIdentity(env, {
        psid: input.psid,
        pageId: input.pageId,
        accountLock: provider.zernioAccountId,
        profileLock: provider.zernioProfileId,
      });
      if (found.status === 'found') {
        accountId = found.accountId;
        conversationId = found.conversationId;
        if (found.pageId) {
          try {
            await upsertProviderIdentity(env, {
              tenantId: input.tenantId,
              provider: 'zernio',
              pageId: found.pageId,
              psid: input.psid,
              accountId: found.accountId,
              conversationId: found.conversationId,
              profileId: provider.zernioProfileId,
            });
          } catch {
            // Guardar el mapeo es optimización; el envío de hoy no
            // depende de que la tabla acepte la fila.
          }
        }
      } else if (found.status === 'failed') {
        return { status: 'failed', provider: 'zernio', detail: found.detail };
      } else if (found.status === 'ambiguous' || found.status === 'not_found') {
        return {
          status: 'not_configured',
          provider: 'zernio',
          detail: `${found.detail} Respuesta NO enviada y sin fallback silencioso.`,
        };
      }
      // not_configured (sin clave/demo/prueba): lo reporta el envío.
    }
    return sendZernioMessengerMessage(env, {
      psid: input.psid,
      text: input.text,
      accountId,
      conversationId,
      pageId: input.pageId,
      messageId: input.messageId,
      idempotencyKey: input.idempotencyKey,
      lastInboundAt: input.lastInboundAt,
      now: input.now,
    });
  }
  if (input.transport === 'zapier') {
    return sendZapierMessengerMessage(env, {
      psid: input.psid,
      text: input.text,
      pageId: input.pageId,
      messageId: input.messageId,
      idempotencyKey: input.idempotencyKey,
      lastInboundAt: input.lastInboundAt,
      now: input.now,
    });
  }
  return sendMessengerMessage(env, {
    psid: input.psid,
    text: input.text,
    lastInboundAt: input.lastInboundAt,
    now: input.now,
  });
}
