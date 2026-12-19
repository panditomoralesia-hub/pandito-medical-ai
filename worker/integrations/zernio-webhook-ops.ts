/**
 * Operación one-shot disparada por bandera en D1 (settings):
 *   key 'ops_zernio_webhook_ensure' presente  →  el cron garantiza que
 *   la suscripción de Zernio que apunta a nuestro webhook de Messenger
 *   incluya `message.sent` (eco de humano de Business Suite), escribe el
 *   resultado sanitizado en 'ops_zernio_webhook_ensure_result' y borra
 *   la bandera. Sin bandera no hace nada (cero llamadas a Zernio).
 *
 * El resultado NUNCA incluye secretos: solo id/nombre/URL/eventos de
 * las suscripciones y el estado de la operación.
 */
import { ensureZernioMessageSentSubscription } from './zernio-messenger';
import type { IntegrationEnv } from './types';

type OpsEnv = IntegrationEnv;

const FLAG_KEY = 'ops_zernio_webhook_ensure';
const RESULT_KEY = 'ops_zernio_webhook_ensure_result';
export const ZERNIO_MESSENGER_WEBHOOK_URL_PART = '/api/webhooks/zernio/messenger';

export async function processZernioWebhookEnsure(env: OpsEnv): Promise<void> {
  let flags: { results?: Array<{ tenant_id: string }> } | null = null;
  try {
    flags = await env.DB.prepare(
      'SELECT tenant_id FROM settings WHERE key = ?',
    ).bind(FLAG_KEY).all<{ tenant_id: string }>();
  } catch {
    return; // Sin tabla/bandera legible no hay operación pendiente.
  }
  const tenantIds = (flags?.results ?? []).map((r) => r.tenant_id);
  for (const tenantId of tenantIds) {
    let result: unknown;
    try {
      result = await ensureZernioMessageSentSubscription(
        env,
        ZERNIO_MESSENGER_WEBHOOK_URL_PART,
      );
    } catch (err) {
      result = {
        status: 'failed',
        detail: `Error inesperado: ${err instanceof Error ? err.name : 'unknown'}`,
        subscriptions: [],
      };
    }
    const payload = JSON.stringify({
      ...(result as Record<string, unknown>),
      ran_at: new Date().toISOString(),
    }).slice(0, 8000);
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
}
