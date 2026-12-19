/**
 * Operación one-shot disparada por bandera en D1 (settings):
 *   key 'ops_human_reply' presente con value JSON
 *   { conversation_id, text }  →  el cron envía ESE mensaje como
 *   persona (sender_type='human') por el transporte Messenger activo
 *   del tenant (hoy Zernio), con la misma semántica que el botón
 *   «Responder» del panel: Inés se pausa en el hilo ANTES de enviar,
 *   el mensaje se registra antes de salir y solo un 'sent' confirmado
 *   por el proveedor lo marca enviado. Escribe el resultado
 *   sanitizado (sin texto, sin PSID) en 'ops_human_reply_result' y
 *   borra la bandera. Sin bandera no hace nada.
 *
 * Uso previsto: atenciones puntuales ordenadas por Pandito cuando el
 * panel no está a la mano. La bandera la escribe un operador con
 * acceso D1; este módulo nunca expone secretos.
 */
import {
  loadMessengerProvider,
  sendMessengerViaTransport,
} from './messenger-transport';
import type { IntegrationEnv } from './types';

const FLAG_KEY = 'ops_human_reply';
const RESULT_KEY = 'ops_human_reply_result';

function nowIso(): string {
  return new Date().toISOString();
}

function uid(): string {
  return crypto.randomUUID();
}

interface FlagPayload {
  conversation_id?: unknown;
  text?: unknown;
}

async function writeResult(
  env: IntegrationEnv,
  tenantId: string,
  result: Record<string, unknown>,
): Promise<void> {
  const payload = JSON.stringify({ ...result, ran_at: nowIso() }).slice(0, 8000);
  await env.DB.prepare(
    `INSERT INTO settings (tenant_id, key, value, is_public, updated_at)
     VALUES (?, ?, ?, 0, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(tenant_id, key) DO UPDATE SET
       value = excluded.value, updated_at = excluded.updated_at`,
  ).bind(tenantId, RESULT_KEY, payload).run().catch(() => undefined);
  await env.DB.prepare(
    'DELETE FROM settings WHERE tenant_id = ? AND key = ?',
  ).bind(tenantId, FLAG_KEY).run().catch(() => undefined);
}

export async function processHumanReplyOps(env: IntegrationEnv): Promise<void> {
  let flags: { results?: Array<{ tenant_id: string; value: string }> } | null = null;
  try {
    flags = await env.DB.prepare(
      'SELECT tenant_id, value FROM settings WHERE key = ?',
    ).bind(FLAG_KEY).all<{ tenant_id: string; value: string }>();
  } catch {
    return; // Sin tabla/bandera legible no hay operación pendiente.
  }
  for (const flag of flags?.results ?? []) {
    const tenant = flag.tenant_id;
    let parsed: FlagPayload;
    try {
      parsed = JSON.parse(flag.value) as FlagPayload;
    } catch {
      await writeResult(env, tenant, { status: 'failed', detail: 'flag_json_invalido' });
      continue;
    }
    const conversationId = typeof parsed.conversation_id === 'string' ? parsed.conversation_id.trim() : '';
    const text = typeof parsed.text === 'string' ? parsed.text.trim() : '';
    if (!conversationId || !text || text.length > 2000) {
      await writeResult(env, tenant, { status: 'failed', detail: 'flag_sin_conversacion_o_texto' });
      continue;
    }
    try {
      await runHumanReply(env, tenant, conversationId, text);
    } catch (err) {
      await writeResult(env, tenant, {
        status: 'failed',
        detail: `error_inesperado:${err instanceof Error ? err.name : 'unknown'}`,
        conversation_id: conversationId,
      });
    }
  }
}

async function runHumanReply(
  env: IntegrationEnv,
  tenant: string,
  conversationId: string,
  text: string,
): Promise<void> {
  const db = env.DB;
  const conv = await db.prepare(
    'SELECT id, patient_id, channel, status, external_id FROM conversations WHERE tenant_id = ? AND id = ?',
  ).bind(tenant, conversationId).first<{
    id: string; patient_id: string | null; channel: string; status: string; external_id: string | null;
  }>();
  if (!conv) {
    await writeResult(env, tenant, { status: 'failed', detail: 'conversacion_no_encontrada', conversation_id: conversationId });
    return;
  }
  if (conv.status === 'closed') {
    await writeResult(env, tenant, { status: 'failed', detail: 'conversacion_cerrada', conversation_id: conversationId });
    return;
  }
  if (conv.channel !== 'messenger') {
    await writeResult(env, tenant, { status: 'failed', detail: 'canal_no_messenger', conversation_id: conversationId });
    return;
  }
  // Responder como persona toma la conversación: Inés se pausa ANTES
  // de enviar (fail-closed, igual que el panel).
  await db.prepare(
    'UPDATE conversations SET ai_paused = 1, updated_at = ? WHERE tenant_id = ? AND id = ?',
  ).bind(nowIso(), tenant, conversationId).run();

  let psid: string | null = null;
  if (conv.patient_id) {
    const patient = await db.prepare(
      'SELECT messenger_psid FROM patients WHERE tenant_id = ? AND id = ?',
    ).bind(tenant, conv.patient_id).first<{ messenger_psid: string | null }>().catch(() => null);
    if (patient?.messenger_psid && /^\d{5,}$/.test(patient.messenger_psid.trim())) {
      psid = patient.messenger_psid.trim();
    }
  }
  if (!psid && conv.external_id && /^\d{5,}$/.test(conv.external_id.trim())) {
    psid = conv.external_id.trim();
  }
  if (!psid) {
    await writeResult(env, tenant, { status: 'failed', detail: 'sin_psid_valido', conversation_id: conversationId });
    return;
  }
  const lastInbound = await db.prepare(
    `SELECT MAX(created_at) AS last_at FROM messages
      WHERE tenant_id = ? AND conversation_id = ? AND direction = 'inbound'`,
  ).bind(tenant, conversationId).first<{ last_at: string | null }>().catch(() => null);

  const replyStartedAt = nowIso();
  const msgId = uid();
  await db.prepare(
    `INSERT INTO messages (id, tenant_id, conversation_id, direction, sender_type, sender_user_id, channel, body, metadata_json, status, created_at)
     VALUES (?, ?, ?, 'outbound', 'human', NULL, 'messenger', ?, ?, 'failed', ?)`,
  ).bind(msgId, tenant, conversationId, text, JSON.stringify({ delivery: 'queued_test' }), replyStartedAt).run();

  const provider = await loadMessengerProvider(env, tenant, psid);
  const pageId = (env as { META_PAGE_ID?: string }).META_PAGE_ID;
  let result: { status: string; detail: string; providerMessageId?: string };
  try {
    result = await sendMessengerViaTransport(env, {
      tenantId: tenant,
      transport: provider.active,
      psid,
      text,
      pageId,
      messageId: msgId,
      idempotencyKey: msgId,
      lastInboundAt: lastInbound?.last_at ?? null,
    });
  } catch {
    result = { status: 'failed', detail: 'No se pudo completar el envío por el canal.' };
  }
  const sent = result.status === 'sent';
  const delivery = sent && provider.active === 'zernio'
    ? 'accepted_by_zernio'
    : sent ? 'sent'
    : result.status === 'test_logged' || result.status === 'not_configured' ? 'queued_test'
    : 'failed';
  await db.prepare(
    'UPDATE messages SET external_message_id = ?, metadata_json = ?, status = ? WHERE tenant_id = ? AND id = ?',
  ).bind(
    sent ? (result.providerMessageId ?? null) : null,
    JSON.stringify({
      delivery,
      providerStatus: result.status,
      send_status: result.status,
      detail: result.detail,
      transport: provider.active,
      provider: provider.active,
      page_id: pageId ?? null,
      inbound_at: lastInbound?.last_at ?? null,
      manual_reply: true,
      ops_human_reply: true,
    }),
    sent ? 'sent' : 'failed',
    tenant, msgId,
  ).run();
  if (sent) {
    await db.prepare(
      `UPDATE conversations SET status = 'open', last_message_at = ?, updated_at = ?
        WHERE tenant_id = ? AND id = ? AND status = 'pending'
          AND NOT EXISTS (
            SELECT 1 FROM messages m
             WHERE m.tenant_id = conversations.tenant_id
               AND m.conversation_id = conversations.id
               AND m.direction = 'inbound' AND m.created_at > ?)`,
    ).bind(nowIso(), nowIso(), tenant, conversationId, replyStartedAt).run().catch(() => undefined);
  }
  await db.prepare(
    'UPDATE conversations SET last_message_at = ?, updated_at = ? WHERE tenant_id = ? AND id = ?',
  ).bind(nowIso(), nowIso(), tenant, conversationId).run().catch(() => undefined);

  await writeResult(env, tenant, {
    status: sent ? 'sent' : 'failed',
    delivery,
    provider_status: result.status,
    transport: provider.active,
    message_id: msgId,
    conversation_id: conversationId,
  });
}
