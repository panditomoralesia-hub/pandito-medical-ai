/**
 * Runner del benchmark real DeepSeek con presupuesto duro.
 *
 * Garantías (fail-closed, en este orden por llamada):
 * 1. Se estima la cota superior (entrada en bytes + salida al techo
 *    max_tokens, tarifa pico, margen de seguridad) ANTES de llamar.
 * 2. Si gasto + estimación supera el presupuesto, NO se llama: se
 *    registra `budget_blocked` en el ledger y la corrida se detiene.
 * 3. La reserva se escribe en el ledger JSONL y se hace fsync ANTES
 *    del fetch; un crash deja la reserva contando como gasto.
 * 4. Al volver, se reconcilia con el usage real y solo se carga el
 *    costo real (con pico + margen). Sin usage válido, error HTTP o
 *    de red: se carga la reserva completa y la corrida se detiene,
 *    porque el cobro del proveedor es desconocido.
 * 5. Si el costo real superara la reserva (la cota falló), se carga
 *    el real, se marca `over_reservation` y se detiene de inmediato.
 *
 * Un lock exclusivo junto al ledger impide dos runners gastando sobre
 * el mismo presupuesto. Solo conversaciones ficticias; la clave viaja
 * únicamente en el header Authorization y nunca se registra.
 */
import { appendFileSync, closeSync, existsSync, fsyncSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import {
  actualCostMicroMxn,
  budgetMicroMxn,
  estimateCall,
  microToMxn,
  planTurns,
  reservationFits,
  type BenchmarkConfig,
  type ChatMessage,
  type TurnPlan,
  type Usage,
} from './budget.ts';
import { SYSTEM_PROMPT, type FictionalConversation } from './scenarios.ts';

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<FetchResponseLike>;

export type RunStatus =
  | 'completed'
  | 'budget_blocked'
  | 'plan_infeasible'
  | 'stopped'
  | 'stopped_error';

export interface RunSummary {
  status: RunStatus;
  runId: string;
  plan: TurnPlan;
  conversations: number;
  turnsPerConversation: number | null;
  callsAttempted: number;
  callsSettled: number;
  spentMicroMxn: number;
  spentMxn: number;
  budgetMxn: number;
  remainingMxn: number;
  detail: string;
}

interface LedgerEvent {
  type: string;
  ts: string;
  runId: string;
  [key: string]: unknown;
}

export interface LedgerState {
  /** Gasto cargado + reservas sin liquidar (cuentan como gasto). */
  spentMicroMxn: number;
  settledKeys: Set<string>;
  abortedConversations: Set<string>;
  unsettledReservations: number;
  events: LedgerEvent[];
}

function turnKey(conversationId: string, turn: number): string {
  return `${conversationId}:${turn}`;
}

/**
 * Reconstruye el estado desde el ledger. Una línea corrupta aborta
 * (fail-closed): no se gasta sobre un historial ilegible.
 */
export function readLedger(ledgerPath: string): LedgerState {
  const state: LedgerState = {
    spentMicroMxn: 0,
    settledKeys: new Set(),
    abortedConversations: new Set(),
    unsettledReservations: 0,
    events: [],
  };
  if (!existsSync(ledgerPath)) return state;
  const reservations = new Map<string, number>();
  const lines = readFileSync(ledgerPath, 'utf8').split('\n').filter((l) => l.trim().length > 0);
  for (const [i, line] of lines.entries()) {
    let event: LedgerEvent;
    try {
      event = JSON.parse(line) as LedgerEvent;
    } catch {
      throw new Error(`ledger corrupto en línea ${i + 1}: no se corre sobre historial ilegible`);
    }
    state.events.push(event);
    if (event.type === 'reservation') {
      reservations.set(String(event.reservationId), Number(event.estimatedMicroMxn) || 0);
    } else if (event.type === 'settled' || event.type === 'settled_error') {
      reservations.delete(String(event.reservationId));
      state.spentMicroMxn += Number(event.chargedMicroMxn) || 0;
      state.settledKeys.add(turnKey(String(event.conversationId), Number(event.turn)));
      if (event.type === 'settled_error') {
        state.abortedConversations.add(String(event.conversationId));
      }
    }
  }
  for (const amount of reservations.values()) {
    state.spentMicroMxn += amount;
    state.unsettledReservations += 1;
  }
  return state;
}

class Ledger {
  private fd: number;
  private lockPath: string;
  readonly runId: string;

  constructor(ledgerPath: string, runId: string) {
    this.runId = runId;
    this.lockPath = `${ledgerPath}.lock`;
    let lockFd: number;
    try {
      lockFd = openSync(this.lockPath, 'wx');
    } catch {
      throw new Error(
        `ya hay un runner usando este ledger (lock ${this.lockPath}); si es un lock viejo de un crash, bórralo a mano tras revisar el ledger`,
      );
    }
    writeSync(lockFd, JSON.stringify({ pid: process.pid, runId, ts: new Date().toISOString() }));
    fsyncSync(lockFd);
    closeSync(lockFd);
    this.fd = openSync(ledgerPath, 'a');
  }

  append(event: Record<string, unknown>): void {
    const line = JSON.stringify({ ts: new Date().toISOString(), runId: this.runId, ...event }) + '\n';
    writeSync(this.fd, line);
    fsyncSync(this.fd);
  }

  close(): void {
    try {
      closeSync(this.fd);
    } finally {
      try {
        unlinkSync(this.lockPath);
      } catch {
        /* lock ya retirado */
      }
    }
  }
}

function readResults(resultsPath: string): Map<string, string> {
  const replies = new Map<string, string>();
  if (!existsSync(resultsPath)) return replies;
  for (const line of readFileSync(resultsPath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const row = JSON.parse(line) as { conversationId: string; turn: number; assistant: string };
    replies.set(turnKey(row.conversationId, row.turn), row.assistant);
  }
  return replies;
}

export interface RunOptions {
  cfg: BenchmarkConfig;
  conversations: FictionalConversation[];
  ledgerPath: string;
  resultsPath: string;
  fetchFn: FetchLike;
  apiKey: string;
  /** Turnos fijos 5-20; sin esto se ajustan solos según presupuesto. */
  requestedTurns?: number;
  /** Reanudar un ledger con gasto previo (las reservas sin liquidar cuentan). */
  resume?: boolean;
  /** Archivo centinela: si aparece, se detiene antes de la siguiente llamada. */
  stopFile?: string;
  /** Señal de paro (p. ej. SIGINT); se revisa entre llamadas. */
  shouldStop?: () => boolean;
  runId?: string;
  log?: (message: string) => void;
}

export async function runBenchmark(opts: RunOptions): Promise<RunSummary> {
  const { cfg, conversations } = opts;
  const budgetMicro = budgetMicroMxn(cfg);
  const runId = opts.runId ?? randomUUID();
  const log = opts.log ?? (() => undefined);

  const prior = readLedger(opts.ledgerPath);
  if (prior.spentMicroMxn > 0 && !opts.resume) {
    throw new Error(
      `el ledger ya tiene gasto de $${microToMxn(prior.spentMicroMxn).toFixed(4)} MXN; usa resume para continuar sobre el mismo presupuesto o un ledger nuevo`,
    );
  }
  if (prior.spentMicroMxn > budgetMicro) {
    throw new Error('el gasto previo del ledger ya supera el presupuesto: no se llama a la API');
  }

  const plan = planTurns({
    cfg,
    systemPrompt: SYSTEM_PROMPT,
    userTurnsByConversation: conversations.map((c) => c.userTurns),
    availableMicroMxn: budgetMicro - prior.spentMicroMxn,
    requestedTurns: opts.requestedTurns,
  });

  const ledger = new Ledger(opts.ledgerPath, runId);
  let spent = prior.spentMicroMxn;
  let callsAttempted = 0;
  let callsSettled = 0;

  const summary = (status: RunStatus, detail: string): RunSummary => ({
    status,
    runId,
    plan,
    conversations: conversations.length,
    turnsPerConversation: plan.turnsPerConversation,
    callsAttempted,
    callsSettled,
    spentMicroMxn: spent,
    spentMxn: microToMxn(spent),
    budgetMxn: cfg.budgetMxn,
    remainingMxn: microToMxn(budgetMicro - spent),
    detail,
  });

  try {
    ledger.append({
      type: 'run_started',
      model: cfg.model,
      endpoint: cfg.endpoint,
      budgetMicroMxn: budgetMicro,
      priorSpentMicroMxn: prior.spentMicroMxn,
      unsettledReservationsCountedAsSpent: prior.unsettledReservations,
      conversations: conversations.length,
      requestedTurns: opts.requestedTurns ?? null,
      plannedTurnsPerConversation: plan.turnsPerConversation,
      planEstimatedMicroMxn: plan.estimatedMicroMxn,
      maxTokens: cfg.maxTokens,
      reasoningEffort: cfg.reasoningEffort,
      pricing: cfg.pricing,
      estimation: cfg.estimation,
      fictionalOnly: true,
    });

    if (!plan.feasible || plan.turnsPerConversation === null) {
      const detail =
        `plan inviable: ni ${5} turnos x ${conversations.length} conversaciones caben ` +
        `(estimación $${microToMxn(plan.estimatedMicroMxn).toFixed(2)} MXN > disponible ` +
        `$${microToMxn(plan.availableMicroMxn).toFixed(2)} MXN); cero llamadas a la API`;
      ledger.append({ type: 'plan_infeasible', detail, estimatedMicroMxn: plan.estimatedMicroMxn });
      return summary('plan_infeasible', detail);
    }

    const turnsPerConversation = plan.turnsPerConversation;
    const priorReplies = readResults(opts.resultsPath);
    log(
      `plan: ${conversations.length} conversaciones x ${turnsPerConversation} turnos, ` +
        `estimación $${microToMxn(plan.estimatedMicroMxn).toFixed(2)} / $${cfg.budgetMxn} MXN`,
    );

    for (const conversation of conversations) {
      if (prior.abortedConversations.has(conversation.id)) continue;
      const history: ChatMessage[] = [{ role: 'system', content: SYSTEM_PROMPT }];

      for (let turn = 0; turn < turnsPerConversation; turn++) {
        const key = turnKey(conversation.id, turn);
        const userText = conversation.userTurns[turn];
        history.push({ role: 'user', content: userText });

        if (prior.settledKeys.has(key)) {
          const reply = priorReplies.get(key);
          if (reply === undefined) {
            ledger.append({
              type: 'conversation_aborted',
              conversationId: conversation.id,
              turn,
              detail: 'turno liquidado sin respuesta en resultados: no se reconstruye historial',
            });
            break;
          }
          history.push({ role: 'assistant', content: reply });
          continue;
        }

        if (opts.shouldStop?.() || (opts.stopFile && existsSync(opts.stopFile))) {
          const detail = 'paro solicitado; se detiene antes de la siguiente llamada';
          ledger.append({ type: 'stopped', detail, spentMicroMxn: spent });
          return summary('stopped', detail);
        }

        const estimate = estimateCall(history, cfg);
        if (!reservationFits(spent, estimate.microMxn, budgetMicro)) {
          const detail =
            `bloqueo preventivo en ${conversation.id} turno ${turn}: gasto ` +
            `$${microToMxn(spent).toFixed(4)} + estimación $${microToMxn(estimate.microMxn).toFixed(4)} ` +
            `supera $${cfg.budgetMxn} MXN; no se llamó a la API`;
          ledger.append({
            type: 'budget_blocked',
            conversationId: conversation.id,
            turn,
            spentMicroMxn: spent,
            estimatedMicroMxn: estimate.microMxn,
            budgetMicroMxn: budgetMicro,
            detail,
          });
          return summary('budget_blocked', detail);
        }

        const reservationId = randomUUID();
        // Reserva durable ANTES de la llamada.
        ledger.append({
          type: 'reservation',
          reservationId,
          conversationId: conversation.id,
          category: conversation.category,
          turn,
          estimatedMicroMxn: estimate.microMxn,
          inputTokensUpperBound: estimate.inputTokensUpperBound,
          outputTokensUpperBound: estimate.outputTokensUpperBound,
          spentBeforeMicroMxn: spent,
        });
        callsAttempted += 1;

        const failClosed = (detail: string, extra: Record<string, unknown> = {}): RunSummary => {
          // Cobro desconocido: se carga la reserva completa y se para.
          spent += estimate.microMxn;
          ledger.append({
            type: 'settled_error',
            reservationId,
            conversationId: conversation.id,
            turn,
            chargedMicroMxn: estimate.microMxn,
            estimatedMicroMxn: estimate.microMxn,
            spentMicroMxn: spent,
            detail,
            ...extra,
          });
          return summary('stopped_error', detail);
        };

        let response: FetchResponseLike;
        const callStartedAt = Date.now();
        try {
          response = await opts.fetchFn(cfg.endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${opts.apiKey}`,
            },
            body: JSON.stringify({
              model: cfg.model,
              messages: history,
              max_tokens: cfg.maxTokens,
              temperature: cfg.temperature,
              ...(cfg.reasoningEffort === 'off'
                ? { thinking: { type: 'disabled' } }
                : { thinking: { type: 'enabled' }, reasoning_effort: cfg.reasoningEffort }),
            }),
            signal: AbortSignal.timeout(cfg.timeoutMs),
          });
        } catch (err) {
          return failClosed(
            `error de red/timeout (${err instanceof Error ? err.name : 'desconocido'}): cobro desconocido, se carga la reserva completa y se detiene`,
          );
        }

        if (!response.ok) {
          return failClosed(`HTTP ${response.status}: se carga la reserva completa y se detiene`, {
            httpStatus: response.status,
          });
        }

        let data: {
          choices?: { message?: { content?: unknown }; finish_reason?: unknown }[];
          model?: unknown;
          usage?: Usage;
        };
        try {
          data = (await response.json()) as typeof data;
        } catch {
          return failClosed('respuesta no-JSON: cobro desconocido, se carga la reserva completa y se detiene');
        }

        const content = data.choices?.[0]?.message?.content;
        const actual = actualCostMicroMxn(data.usage, cfg);
        if (typeof content !== 'string' || content.trim().length === 0 || actual === null) {
          return failClosed(
            'respuesta sin contenido o sin usage válido: no se puede reconciliar, se carga la reserva completa y se detiene',
            { modelReported: typeof data.model === 'string' ? data.model : null },
          );
        }
        if (actual.completionTokens > cfg.maxTokens || actual.promptTokens > estimate.inputTokensUpperBound) {
          // La cota superior falló: cargar el real y parar antes de
          // seguir gastando sobre una estimación no confiable.
          spent += actual.microMxn;
          callsSettled += 1;
          ledger.append({
            type: 'settled',
            reservationId,
            conversationId: conversation.id,
            turn,
            chargedMicroMxn: actual.microMxn,
            estimatedMicroMxn: estimate.microMxn,
            overReservation: actual.microMxn > estimate.microMxn,
            usage: {
              promptTokens: actual.promptTokens,
              cacheHitTokens: actual.cacheHitTokens,
              cacheMissTokens: actual.cacheMissTokens,
              completionTokens: actual.completionTokens,
            },
            spentMicroMxn: spent,
            detail: 'usage fuera de la cota estimada: se carga el real y se detiene',
          });
          return summary(
            'stopped_error',
            'usage real fuera de la cota estimada; se cargó el costo real y se detuvo la corrida',
          );
        }

        spent += actual.microMxn;
        callsSettled += 1;
        const finishReasonRaw = data.choices?.[0]?.finish_reason;
        ledger.append({
          type: 'settled',
          reservationId,
          conversationId: conversation.id,
          turn,
          chargedMicroMxn: actual.microMxn,
          estimatedMicroMxn: estimate.microMxn,
          releasedMicroMxn: estimate.microMxn - actual.microMxn,
          usage: {
            promptTokens: actual.promptTokens,
            cacheHitTokens: actual.cacheHitTokens,
            cacheMissTokens: actual.cacheMissTokens,
            completionTokens: actual.completionTokens,
          },
          latencyMs: Date.now() - callStartedAt,
          modelReported: typeof data.model === 'string' ? data.model : null,
          finishReason: typeof finishReasonRaw === 'string' ? finishReasonRaw : null,
          spentMicroMxn: spent,
          remainingMicroMxn: budgetMicro - spent,
        });
        appendFileSync(
          opts.resultsPath,
          JSON.stringify({
            runId,
            conversationId: conversation.id,
            category: conversation.category,
            turn,
            user: userText,
            assistant: content,
            chargedMicroMxn: actual.microMxn,
            latencyMs: Date.now() - callStartedAt,
          }) + '\n',
        );
        history.push({ role: 'assistant', content });
      }
      log(
        `${conversation.id} lista; gasto acumulado $${microToMxn(spent).toFixed(4)} / $${cfg.budgetMxn} MXN`,
      );
    }

    const detail = `corrida completa: ${callsSettled} llamadas liquidadas, gasto $${microToMxn(spent).toFixed(4)} de $${cfg.budgetMxn} MXN`;
    ledger.append({ type: 'run_finished', detail, spentMicroMxn: spent, callsSettled });
    return summary('completed', detail);
  } finally {
    ledger.close();
  }
}
