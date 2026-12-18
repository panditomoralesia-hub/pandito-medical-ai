/**
 * Observabilidad Inés sin PII: turnos, llamadas DeepSeek (tokens,
 * latencia, costo estimado) e incidentes operativos. Nunca guarda
 * texto, nombre, correo, teléfono, PSID ni folio. Toda escritura es
 * best-effort: la telemetría jamás rompe la respuesta a la paciente.
 */
import type { IntegrationEnv } from './types';

export interface AiModelCallRecord {
  round: number;
  startedAt: string;
  durationMs: number;
  modelRequested?: string | null;
  modelReported?: string | null;
  reasoningEffort?: string | null;
  httpStatus?: number | null;
  finishReason?: string | null;
  outcome: string;
  errorCode?: string | null;
  usage?: {
    prompt_tokens?: unknown; prompt_cache_hit_tokens?: unknown;
    prompt_cache_miss_tokens?: unknown; completion_tokens?: unknown;
    total_tokens?: unknown;
    completion_tokens_details?: { reasoning_tokens?: unknown } | null;
  } | null;
}

/** Precios DeepSeek flash USD/1M tokens (verificar al reconciliar). */
export const DEEPSEEK_PRICING_VERSION = 'deepseek-flash-2026-12';
const PRICE = { cacheHit: 0.007, cacheMiss: 0.14, output: 0.28 };

function intOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null;
}
export function computeCostMicrousd(u: AiModelCallRecord['usage']): { cost: number | null; status: string } {
  if (!u) return { cost: null, status: 'missing_usage' };
  const hit = intOrNull(u.prompt_cache_hit_tokens);
  const miss = intOrNull(u.prompt_cache_miss_tokens);
  const prompt = intOrNull(u.prompt_tokens);
  const completion = intOrNull(u.completion_tokens);
  if (prompt === null || completion === null) return { cost: null, status: 'invalid_usage' };
  const hitV = hit ?? 0;
  const missV = miss ?? Math.max(0, prompt - hitV);
  if (hit !== null && miss !== null && hit + miss !== prompt) return { cost: null, status: 'invalid_usage' };
  const usd = (hitV * PRICE.cacheHit + missV * PRICE.cacheMiss + completion * PRICE.output) / 1e6;
  return { cost: Math.round(usd * 1e6), status: 'computed' };
}

export async function sha256hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export function newObsId(): string {
  return crypto.randomUUID();
}

export async function recordAiTurn(
  env: IntegrationEnv,
  input: {
    tenantId: string; turnKey: string; transport?: string | null;
    startedAt: string; finishedAt: string; route: string;
    assistantStatus: string; outcome: string; fallbackReason?: string | null;
    errorCode?: string | null; modelCalls: AiModelCallRecord[];
    toolCalls: number; totalMs: number; sendStatus?: string | null;
  },
): Promise<void> {
  try {
    const turnId = newObsId();
    const hash = await sha256hex(`${input.tenantId}:${input.turnKey}`);
    const localDate = input.startedAt.slice(0, 10);
    const modelMs = input.modelCalls.reduce((a, c) => a + c.durationMs, 0);
    await env.DB.prepare(
      `INSERT OR IGNORE INTO ai_turns
       (id,tenant_id,turn_key_hash,local_date,transport,started_at,finished_at,route,assistant_status,outcome,fallback_reason,error_code,model_calls,tool_calls,total_ms,model_ms_total,send_status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(turnId, input.tenantId, hash, localDate, input.transport ?? null,
      input.startedAt, input.finishedAt, input.route, input.assistantStatus,
      input.outcome, input.fallbackReason ?? null, input.errorCode ?? null,
      input.modelCalls.length, input.toolCalls, Math.round(input.totalMs),
      modelMs || null, input.sendStatus ?? null).run();
    for (const call of input.modelCalls) {
      const { cost, status } = computeCostMicrousd(call.usage);
      const u = call.usage;
      await env.DB.prepare(
        `INSERT INTO ai_model_calls
         (id,tenant_id,turn_id,round,started_at,duration_ms,model_requested,model_reported,reasoning_effort,http_status,finish_reason,outcome,error_code,prompt_tokens,cache_hit_tokens,cache_miss_tokens,completion_tokens,reasoning_tokens,total_tokens,usage_status,cost_microusd,pricing_version,cost_status)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).bind(newObsId(), input.tenantId, turnId, call.round, call.startedAt,
        Math.round(call.durationMs), call.modelRequested ?? null,
        call.modelReported && /^[a-z0-9._-]{1,64}$/i.test(call.modelReported) ? call.modelReported : null,
        call.reasoningEffort ?? null, call.httpStatus ?? null,
        call.finishReason && /^[a-z_]{1,32}$/.test(call.finishReason) ? call.finishReason : null,
        call.outcome, call.errorCode ?? null,
        intOrNull(u?.prompt_tokens), intOrNull(u?.prompt_cache_hit_tokens),
        intOrNull(u?.prompt_cache_miss_tokens), intOrNull(u?.completion_tokens),
        intOrNull(u?.completion_tokens_details?.reasoning_tokens),
        intOrNull(u?.total_tokens), u ? (status === 'computed' ? 'reported' : 'invalid') : 'missing',
        cost, DEEPSEEK_PRICING_VERSION, status).run().catch(() => undefined);
    }
  } catch { /* telemetría nunca rompe la respuesta */ }
}

export async function openOpsIncident(
  env: IntegrationEnv, tenantId: string, conversationId: string | null,
  kind: string, dedupeKey: string,
): Promise<void> {
  try {
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO ops_incidents (id,tenant_id,conversation_id,kind,dedupe_key,status,first_seen_at,last_seen_at)
       VALUES (?,?,?,?,?,'open',?,?)
       ON CONFLICT(tenant_id,dedupe_key) DO UPDATE SET last_seen_at=excluded.last_seen_at, status='open', resolved_at=NULL`,
    ).bind(newObsId(), tenantId, conversationId, kind, dedupeKey, now, now).run();
    if (conversationId) {
      await env.DB.prepare(
        `UPDATE conversations SET attention_reason=?, attention_since=COALESCE(attention_since,?)
          WHERE tenant_id=? AND id=?`,
      ).bind(kind, now, tenantId, conversationId).run().catch(() => undefined);
    }
  } catch { /* best effort */ }
}

/**
 * Watchdog de silencios: entrante sin respuesta >5 min, saliente
 * terminal fallido y eventos agotados entran a incidentes + atención
 * en conversación (badge humano). No reenvía nada a ciegas.
 */
export async function processConversationWatchdog(env: IntegrationEnv): Promise<{ incidents: number }> {
  let incidents = 0;
  try {
    const cutoff = new Date(Date.now() - 5 * 60_000).toISOString();
    const { results } = await env.DB.prepare(
      `SELECT c.tenant_id, c.id AS conversation_id, MIN(m.created_at) AS since
         FROM conversations c JOIN messages m
           ON m.tenant_id=c.tenant_id AND m.conversation_id=c.id AND m.direction='inbound'
        WHERE c.status!='closed' AND m.created_at < ?
          AND COALESCE(json_extract(m.metadata_json,'$.social_repeat_suppressed'),0) != 1
          AND NOT EXISTS (SELECT 1 FROM messages o WHERE o.tenant_id=c.tenant_id
            AND o.conversation_id=c.id AND o.direction='outbound' AND o.created_at>m.created_at)
        GROUP BY c.tenant_id, c.id LIMIT 25`,
    ).bind(cutoff).all<{ tenant_id: string; conversation_id: string; since: string }>();
    for (const r of results) {
      await openOpsIncident(env, r.tenant_id, r.conversation_id, 'inbound_unanswered', `unanswered:${r.conversation_id}:${r.since}`);
      await env.DB.prepare(
        `UPDATE conversations SET status='pending', updated_at=? WHERE tenant_id=? AND id=? AND status='open'`,
      ).bind(new Date().toISOString(), r.tenant_id, r.conversation_id).run().catch(() => undefined);
      incidents += 1;
    }
    const { results: failed } = await env.DB.prepare(
      `SELECT tenant_id, conversation_id, id FROM messages
        WHERE direction='outbound' AND status='failed' AND created_at < ?
          AND json_extract(metadata_json,'$.send_status') IN ('dead_letter','skipped_window','unknown_maybe_sent','not_configured')
        ORDER BY created_at ASC LIMIT 25`,
    ).bind(cutoff).all<{ tenant_id: string; conversation_id: string; id: string }>();
    for (const r of failed) {
      await openOpsIncident(env, r.tenant_id, r.conversation_id, 'outbound_terminal_failed', `outbound:${r.id}`);
      incidents += 1;
    }
    // Auto-resume seguro: solo pausa por humano externo >2h sin
    // entrante posterior sin responder.
    const resumeCutoff = new Date(Date.now() - 2 * 3600_000).toISOString();
    await env.DB.prepare(
      `UPDATE conversations SET ai_paused=0, pause_reason=NULL, paused_at=NULL, resume_after=NULL, updated_at=?
        WHERE ai_paused=1 AND pause_reason='external_human' AND paused_at IS NOT NULL AND paused_at < ?
          AND status!='closed'
          AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.tenant_id=conversations.tenant_id
            AND m.conversation_id=conversations.id AND m.direction='inbound' AND m.created_at>conversations.paused_at)`,
    ).bind(new Date().toISOString(), resumeCutoff).run().catch(() => undefined);
  } catch { /* watchdog best effort */ }
  return { incidents };
}
