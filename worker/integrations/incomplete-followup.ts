import { loadMessengerProvider, sendMessengerViaTransport } from './messenger-transport';
import { hasContradictoryDemoSignals, isDemo, newId, type IntegrationEnv } from './types';

export const FOLLOWUP_AFTER_MS = 3 * 60 * 60_000;
export const FOLLOWUP_WINDOW_MS = 23 * 60 * 60_000; // buffer before Messenger 24h closes
export const FOLLOWUP_COOLDOWN_MS = 7 * 24 * 60 * 60_000;
export const FOLLOWUP_TEXT =
  'Hola, soy Inés. Solo le escribo por si desea continuar con su cita. ' +
  'Si gusta, respóndame por aquí y seguimos donde nos quedamos. ' +
  'Si por ahora no, no pasa nada.';

interface Candidate {
  id: string; tenant_id: string; patient_id: string | null; external_id: string;
  timezone: string | null; inbound_id: string; inbound_at: string;
  outbound_id: string; outbound_at: string; outbound_body: string;
}

export function isPrudentHour(now: Date, timezone: string | null): boolean {
  try {
    const hour = Number(new Intl.DateTimeFormat('en-US', {
      timeZone: timezone || 'America/Mexico_City', hour: 'numeric', hourCycle: 'h23',
    }).format(now));
    return hour >= 9 && hour < 20;
  } catch { return false; }
}

export function looksIncomplete(body: string): boolean {
  const text = body.toLowerCase();
  if (/cita (quedó|quedo|confirmada|agendada)|folio|equipo le atender|resultados|gracias por (escribir|su mensaje)/.test(text)) return false;
  return /[?¿]/.test(body) || /(me comparte|me confirma|qué día|que dia|cuál|desea agendar|para agendar|nombre completo|correo|teléfono|telefono)/.test(text);
}

export function followupEligible(input: {
  now: Date; inboundAt: string; outboundAt: string; body: string; timezone: string | null;
}): boolean {
  const inbound = Date.parse(input.inboundAt), outbound = Date.parse(input.outboundAt), now = input.now.getTime();
  return Number.isFinite(inbound) && Number.isFinite(outbound)
    && outbound > inbound
    && now - outbound >= FOLLOWUP_AFTER_MS
    && now - inbound < FOLLOWUP_WINDOW_MS
    && isPrudentHour(input.now, input.timezone)
    && looksIncomplete(input.body);
}

async function candidates(env: IntegrationEnv, now: Date): Promise<Candidate[]> {
  const inboundAfter = new Date(now.getTime() - FOLLOWUP_WINDOW_MS).toISOString();
  const outboundBefore = new Date(now.getTime() - FOLLOWUP_AFTER_MS).toISOString();
  const cooldownAfter = new Date(now.getTime() - FOLLOWUP_COOLDOWN_MS).toISOString();
  const { results } = await env.DB.prepare(`
    SELECT c.id, c.tenant_id, c.patient_id, c.external_id, t.timezone,
      i.id AS inbound_id, i.created_at AS inbound_at,
      o.id AS outbound_id, o.created_at AS outbound_at, o.body AS outbound_body
    FROM conversations c
    JOIN tenants t ON t.id = c.tenant_id
    JOIN messages i ON i.id = (
      SELECT id FROM messages WHERE conversation_id=c.id AND direction='inbound' AND sender_type='patient'
      ORDER BY created_at DESC, id DESC LIMIT 1)
    JOIN messages o ON o.id = (
      SELECT id FROM messages WHERE conversation_id=c.id AND direction='outbound' AND sender_type='ai'
      ORDER BY created_at DESC, id DESC LIMIT 1)
    WHERE c.channel='messenger' AND c.status='open'
      AND c.ai_enabled=1 AND c.ai_paused=0 AND c.external_id IS NOT NULL
      AND i.created_at > ? AND o.created_at > i.created_at AND o.created_at <= ?
      AND NOT EXISTS (
        SELECT 1 FROM messages f WHERE f.conversation_id=c.id AND f.direction='outbound'
          AND f.metadata_json LIKE '%"kind":"incomplete_followup"%'
          AND f.created_at > ?)
      AND NOT EXISTS (
        SELECT 1 FROM appointments a WHERE c.patient_id IS NOT NULL AND a.patient_id=c.patient_id
          AND a.tenant_id=c.tenant_id AND a.status IN ('pending','reserved','confirmed','waiting')
          AND a.starts_at > ?)
    ORDER BY o.created_at ASC LIMIT 20`)
    .bind(inboundAfter, outboundBefore, cooldownAfter, now.toISOString())
    .all<Candidate>();
  return results ?? [];
}

async function stillEligible(env: IntegrationEnv, c: Candidate, now: Date): Promise<boolean> {
  const row = await env.DB.prepare(`
    SELECT c.ai_enabled, c.ai_paused, c.status,
      (SELECT id FROM messages WHERE conversation_id=c.id AND direction='inbound' AND sender_type='patient'
       ORDER BY created_at DESC, id DESC LIMIT 1) AS inbound_id,
      EXISTS(SELECT 1 FROM appointments a WHERE c.patient_id IS NOT NULL AND a.patient_id=c.patient_id
        AND a.tenant_id=c.tenant_id AND a.status IN ('pending','reserved','confirmed','waiting')
        AND a.starts_at > ?) AS has_appointment
    FROM conversations c WHERE c.id=? AND c.tenant_id=?`)
    .bind(now.toISOString(), c.id, c.tenant_id)
    .first<{ ai_enabled: number; ai_paused: number; status: string; inbound_id: string; has_appointment: number }>();
  return !!row && row.ai_enabled === 1 && row.ai_paused === 0 && row.status === 'open'
    && row.inbound_id === c.inbound_id && !row.has_appointment;
}

export async function processIncompleteFollowups(
  env: IntegrationEnv, now = new Date(),
): Promise<{ checked: number; sent: number; skipped: number; failed: number }> {
  const summary = { checked: 0, sent: 0, skipped: 0, failed: 0 };
  if (isDemo(env) || hasContradictoryDemoSignals(env)) return summary;
  for (const c of await candidates(env, now)) {
    summary.checked++;
    if (!followupEligible({ now, inboundAt: c.inbound_at, outboundAt: c.outbound_at, body: c.outbound_body, timezone: c.timezone })
      || !(await stillEligible(env, c, now))) { summary.skipped++; continue; }

    const claimId = newId();
    const dedupe = `incomplete-followup:${c.id}:${c.inbound_id}`;
    const inserted = await env.DB.prepare(`
      INSERT OR IGNORE INTO messages
        (id, tenant_id, conversation_id, channel, direction, sender_type,
         external_message_id, body, metadata_json, status, created_at)
      VALUES (?, ?, ?, 'messenger', 'outbound', 'ai', ?, ?, ?, 'failed', ?)`)
      .bind(claimId, c.tenant_id, c.id, dedupe, FOLLOWUP_TEXT,
        JSON.stringify({ kind: 'incomplete_followup', inbound_id: c.inbound_id, window: '24h' }),
        now.toISOString()).run();
    if (!inserted.meta?.changes) { summary.skipped++; continue; }

    // Final cancellation check after claiming: a reply/human pause/booking wins.
    if (!(await stillEligible(env, c, now))) {
      await env.DB.prepare('DELETE FROM messages WHERE id=?').bind(claimId).run();
      summary.skipped++; continue;
    }
    const provider = await loadMessengerProvider(env, c.tenant_id, c.external_id);
    const result = await sendMessengerViaTransport(env, {
      tenantId: c.tenant_id, transport: provider.active, psid: c.external_id,
      text: FOLLOWUP_TEXT, messageId: claimId, idempotencyKey: dedupe,
      lastInboundAt: c.inbound_at, now,
    });
    if (result.status === 'sent') {
      // Metadata honesta de entrega: accepted_by_zernio/zapier no es
      // entrega final confirmada en Messenger.
      const delivery = result.provider === 'zernio' ? 'accepted_by_zernio'
        : result.provider === 'zapier' ? 'accepted_by_zapier' : 'sent';
      await env.DB.prepare(
        "UPDATE messages SET status='sent', metadata_json=json_set(metadata_json,'$.transport',?,'$.delivery',?) WHERE id=?",
      ).bind(result.provider ?? provider.active, delivery, claimId).run();
      await env.DB.prepare('UPDATE conversations SET last_message_at=?, updated_at=? WHERE id=?')
        .bind(now.toISOString(), now.toISOString(), c.id).run();
      summary.sent++;
    } else if (result.status === 'unknown_maybe_sent') {
      // Keep claim: never retry blindly / insist.
      summary.failed++;
    } else {
      // Keep the failed claim too (auditoría 2026-12-17): deleting it
      // made the cron retry every 5 min until the 23h window closed
      // (e.g. pre-Zernio conversations with no discoverable identity:
      // not_configured on every tick). Rule is max 1 followup and no
      // insisting, so one attempt per inbound; the kept row also
      // feeds the 7-day cooldown and stays visible as failed.
      // send_status='dead_letter' (not the raw result status): the
      // outbound retry queue only takes 'failed'/'not_configured',
      // and this followup must never be resent by that queue.
      await env.DB.prepare(
        "UPDATE messages SET metadata_json=json_set(metadata_json,'$.transport',?,'$.delivery','failed','$.send_status','dead_letter','$.send_result',?) WHERE id=?",
      ).bind(result.provider ?? provider.active, result.status, claimId).run()
        .catch(() => undefined);
      summary.failed++;
    }
  }
  return summary;
}
