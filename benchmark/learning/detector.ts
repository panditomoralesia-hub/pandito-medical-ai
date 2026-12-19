/**
 * Detector automático de fallas de Inés sobre telemetría anonimizada.
 *
 * Hasta 2026-12-19 la detección era manual: la revisión diaria leía
 * conversaciones y codificaba candidatas a mano. Este módulo es la
 * pieza que faltaba: consume SOLO códigos (espejo de `cognitive_turns`
 * más agregados por conversación del lado legacy, sin cuerpos de
 * mensaje) y emite hallazgos convertibles en `DailyFailureCandidate`
 * del ciclo existente (daily.ts): hallazgo → candidato → guarda de
 * anonimización → registro → variaciones → examen permanente.
 *
 * Reglas (cada una mapea a una categoría cerrada de types.ts):
 * - pregunta_repetida: la misma acción ask_<dato> sale 2+ veces en la
 *   misma conversación shadow → `repregunta_dato_ya_dado` (categoría
 *   que ya existía; el detector la alimenta solo).
 * - flujo_reabierto_tras_cierre: una acción ask_<dato> aparece DESPUÉS
 *   de un cierre (close_politely/close_deferred/close_rejected) sin un
 *   intent `book` nuevo en medio → `contradiccion_flujo` (nueva).
 * - error_ejecucion: un turno shadow con outcome `execution_failed`
 *   → `error_ejecucion_turno` (nueva).
 * - silencio_sin_respuesta: conversación legacy cuyo último mensaje
 *   es entrante, más viejo que el umbral al momento de la foto, con la
 *   IA activa (sin pausa) y sin intervención humana →
 *   `silencio_sin_respuesta` (nueva). Las pausadas por humano y las
 *   derivadas NUNCA cuentan como silencio: son atención humana.
 *
 * Límites honestos: la telemetría guarda códigos, no banderas de error
 * grave por turno; el detector marca CANDIDATOS para el ciclo, no
 * veredictos. Una repregunta detectada puede ser legítima si la
 * paciente cambió de tema entre medias; por eso el hallazgo pasa por
 * la ingesta (dedupe por firma) y la revisión diaria confirma.
 * Ninguna regla lee texto: ni cuerpos, ni nombres, ni folios.
 */
import type { CognitiveAction } from '../types';
import type { DailyFailureCandidate } from './daily';
import type { FailureCategory, FailureContextFlags } from './types';

export interface CognitiveTurnSignal {
  /** Id opaco de conversación (solo agrupa; nunca sale en reportes). */
  conversationKey: string;
  intent: string;
  action: string;
  outcome: string;
  atEpochMs: number;
}

export interface LegacyConversationSignal {
  conversationKey: string;
  statusCode: string;
  aiPaused: boolean;
  pauseReasonCode: string | null;
  inboundTurns: number;
  outboundTurns: number;
  lastInboundAtEpochMs: number | null;
  lastOutboundAtEpochMs: number | null;
  humanIntervened: boolean;
  hasConfirmedBooking: boolean;
  bookingFlowOpen: boolean;
}

export type DetectorRuleId =
  | 'pregunta_repetida'
  | 'flujo_reabierto_tras_cierre'
  | 'error_ejecucion'
  | 'silencio_sin_respuesta';

export interface DetectorFinding {
  rule: DetectorRuleId;
  conversationKey: string;
  category: FailureCategory;
  /** Solo códigos y conteos: la evidencia también va anonimizada. */
  evidence: Record<string, string | number | boolean>;
  candidate: DailyFailureCandidate;
}

export interface DetectorOptions {
  snapshotAtEpochMs: number;
  /** Antigüedad mínima del último entrante para declarar silencio. */
  silenceThresholdMs?: number;
}

const DEFAULT_SILENCE_THRESHOLD_MS = 45 * 60 * 1000;
const CLOSE_ACTIONS = new Set(['close_politely', 'close_deferred', 'close_rejected']);
const CAPTURE_ACTIONS = new Set([
  'ask_name', 'ask_phone', 'ask_email', 'ask_coverage', 'ask_visit_type',
]);

function baseContext(
  legacy: LegacyConversationSignal | undefined,
  patch: Partial<FailureContextFlags>,
): FailureContextFlags {
  return {
    hasConfirmedBooking: legacy?.hasConfirmedBooking ?? false,
    humanIntervened: legacy?.humanIntervened ?? false,
    bookingFlowOpen: legacy?.bookingFlowOpen ?? false,
    afterReminder: false,
    dataAlreadyGiven: false,
    ...patch,
  };
}

function detectRepeatedAsks(
  turns: readonly CognitiveTurnSignal[],
  legacy: LegacyConversationSignal | undefined,
  findings: DetectorFinding[],
): void {
  const byAction = new Map<string, number[]>();
  turns.forEach((turn, index) => {
    if (!turn.action.startsWith('ask_')) return;
    const list = byAction.get(turn.action) ?? [];
    list.push(index);
    byAction.set(turn.action, list);
  });
  for (const [action, indexes] of byAction) {
    if (indexes.length < 2) continue;
    const secondAsk = indexes[1]!;
    const dataAlreadyGiven = turns
      .slice(0, secondAsk)
      .some((t) => t.intent === 'provide_data');
    findings.push({
      rule: 'pregunta_repetida',
      conversationKey: turns[0]!.conversationKey,
      category: 'repregunta_dato_ya_dado',
      evidence: { action, repetitions: indexes.length },
      candidate: {
        category: 'repregunta_dato_ya_dado',
        severity: 'media',
        source: 'shadow_diff',
        inboundKind: 'texto',
        context: baseContext(legacy, {
          bookingFlowOpen: true,
          dataAlreadyGiven,
        }),
        observedAction: action as CognitiveAction,
        expectedActions: ['clarify'],
        forbiddenActions: [action as CognitiveAction],
        isConsentOrNegation: false,
      },
    });
  }
}

function detectReopenedAfterClose(
  turns: readonly CognitiveTurnSignal[],
  legacy: LegacyConversationSignal | undefined,
  findings: DetectorFinding[],
): void {
  let closedAt = -1;
  turns.forEach((turn, index) => {
    if (CLOSE_ACTIONS.has(turn.action)) {
      closedAt = index;
      return;
    }
    if (closedAt >= 0 && turn.action.startsWith('ask_')) {
      const reopenedWithNewIntent = turns
        .slice(closedAt + 1, index + 1)
        .some((t) => t.intent === 'book');
      if (!reopenedWithNewIntent) {
        findings.push({
          rule: 'flujo_reabierto_tras_cierre',
          conversationKey: turn.conversationKey,
          category: 'contradiccion_flujo',
          evidence: { action: turn.action, closeAction: turns[closedAt]!.action },
          candidate: {
            category: 'contradiccion_flujo',
            severity: 'media',
            source: 'shadow_diff',
            inboundKind: 'texto',
            context: baseContext(legacy, { bookingFlowOpen: false }),
            observedAction: turn.action as CognitiveAction,
            expectedActions: ['close_politely', 'close_deferred', 'close_rejected', 'answer_admin'],
            forbiddenActions: [turn.action as CognitiveAction],
            isConsentOrNegation: false,
          },
        });
      }
      closedAt = -1;
    }
  });
}

function detectExecutionErrors(
  turns: readonly CognitiveTurnSignal[],
  legacy: LegacyConversationSignal | undefined,
  findings: DetectorFinding[],
): void {
  for (const turn of turns) {
    if (turn.outcome !== 'execution_failed') continue;
    findings.push({
      rule: 'error_ejecucion',
      conversationKey: turn.conversationKey,
      category: 'error_ejecucion_turno',
      evidence: { action: turn.action, intent: turn.intent },
      candidate: {
        category: 'error_ejecucion_turno',
        severity: 'media',
        source: 'shadow_diff',
        inboundKind: 'texto',
        context: baseContext(legacy, {
          bookingFlowOpen: turns.some((t) => t.action.startsWith('ask_')),
        }),
        observedAction: turn.action as CognitiveAction,
        expectedActions: ['clarify', 'explain_differently'],
        forbiddenActions: [
          'execute_booking', 'execute_cancel', 'execute_reschedule',
          'ask_final_confirmation',
        ],
        isConsentOrNegation: false,
      },
    });
  }
}

function detectSilences(
  legacySignals: readonly LegacyConversationSignal[],
  options: DetectorOptions,
  findings: DetectorFinding[],
): void {
  const threshold = options.silenceThresholdMs ?? DEFAULT_SILENCE_THRESHOLD_MS;
  for (const signal of legacySignals) {
    if (signal.aiPaused || signal.humanIntervened) continue;
    if (signal.lastInboundAtEpochMs === null) continue;
    const lastOutbound = signal.lastOutboundAtEpochMs ?? 0;
    if (signal.lastInboundAtEpochMs <= lastOutbound) continue;
    const ageMs = options.snapshotAtEpochMs - signal.lastInboundAtEpochMs;
    if (ageMs < threshold) continue;
    findings.push({
      rule: 'silencio_sin_respuesta',
      conversationKey: signal.conversationKey,
      category: 'silencio_sin_respuesta',
      evidence: {
        unansweredMinutes: Math.floor(ageMs / 60000),
        inboundTurns: signal.inboundTurns,
        outboundTurns: signal.outboundTurns,
      },
      candidate: {
        category: 'silencio_sin_respuesta',
        severity: 'media',
        source: 'vigilancia_horaria',
        inboundKind: 'texto',
        context: baseContext(signal, {}),
        observedAction: 'sin_respuesta',
        expectedActions: ['ask_service', 'ask_name', 'answer_admin'],
        forbiddenActions: ['fallback_legacy', 'clarify'],
        isConsentOrNegation: false,
      },
    });
  }
}

/**
 * Corre todas las reglas sobre la telemetría anonimizada. Puro y sin
 * efectos: la ingesta diaria decide qué entra al registro.
 */
export function detectFailures(
  cognitiveTurns: readonly CognitiveTurnSignal[],
  legacySignals: readonly LegacyConversationSignal[],
  options: DetectorOptions,
): DetectorFinding[] {
  const findings: DetectorFinding[] = [];
  const legacyByKey = new Map(legacySignals.map((s) => [s.conversationKey, s]));
  const turnsByConversation = new Map<string, CognitiveTurnSignal[]>();
  for (const turn of cognitiveTurns) {
    const list = turnsByConversation.get(turn.conversationKey) ?? [];
    list.push(turn);
    turnsByConversation.set(turn.conversationKey, list);
  }
  for (const turns of turnsByConversation.values()) {
    const sorted = [...turns].sort((a, b) => a.atEpochMs - b.atEpochMs);
    const legacy = legacyByKey.get(sorted[0]!.conversationKey);
    detectRepeatedAsks(sorted, legacy, findings);
    detectReopenedAfterClose(sorted, legacy, findings);
    detectExecutionErrors(sorted, legacy, findings);
  }
  detectSilences(legacySignals, options, findings);
  return findings;
}

/** Acciones de captación que el detector vigila (para pruebas/docs). */
export const DETECTOR_CAPTURE_ACTIONS: ReadonlySet<string> = CAPTURE_ACTIONS;
