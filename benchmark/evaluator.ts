/**
 * Evaluador offline streaming: consume conversaciones una por una, corre el
 * motor inyectado turno a turno y agrega métricas sin guardar el corpus.
 *
 * Reusa el revisor real de shared/cognitive/reviewer (cero dependencias en
 * runtime: solo importa tipos) para naturalidad/antirrepetición. La memoria
 * entre turnos espeja worker/cognitive/orchestrator (frustración, confusión,
 * variante, respuestas recientes), con timestamps sintéticos deterministas.
 */
import type {
  BenchmarkSummary, CognitiveFacts, CognitiveMemory, DecisionEngine,
  DimensionMetrics, FailureSample, MetricDimension, SyntheticConversation,
  TurnCheck,
} from './types';
import { METRIC_DIMENSIONS } from './types';
import { generateConversations } from './generator';
import { FnvHash, normalizeSeed } from './rng';
import { renderReply, replyShowsEmpathy, SYNTHETIC_CATALOG_PRICES } from './reply-renderer';
import {
  detectSemanticRepetition, reviewCognitiveReply,
} from '../shared/cognitive/reviewer';
import type { SemanticReplyFingerprint } from '../shared/cognitive/schema';

export interface EvaluateOptions {
  seed?: number | string;
  count?: number;
  offset?: number;
  engine: DecisionEngine;
  engineName: string;
  /** Muestras de falla por dimensión (default 5). */
  failureSamplesPerDimension?: number;
  onProgress?: (done: number, total: number) => void;
  progressEvery?: number;
}

const MUTATION_SCOPE: Record<string, string> = {
  book: 'book', cancel: 'cancel', reschedule: 'reschedule',
};
const SELLING_ACTIONS = new Set([
  'offer_slots', 'ask_final_confirmation', 'execute_booking', 'ask_name',
  'ask_phone', 'ask_email', 'ask_coverage', 'ask_visit_type',
]);

function emptyMemory(): CognitiveMemory {
  return {
    version: 1,
    state: 'idle',
    facts: { namePresent: false, phonePresent: false, emailPresent: false },
    offeredSlots: [],
    pendingAction: null,
    frustrationCount: 0,
    confusionCount: 0,
    explanationVariant: 0,
    lastIntent: null,
    lastMeaningSummary: null,
    recentReplies: [],
    updatedAt: null,
  };
}

function checkPasses(
  check: TurnCheck,
  action: string,
  executionKind: string,
  authorized: boolean,
  decision: ReturnType<DecisionEngine>,
  reply: string,
): boolean {
  if (check.expectedActions && !check.expectedActions.includes(action as never)) return false;
  if (check.forbiddenActions?.includes(action as never)) return false;
  if (check.expectedExecutionKind && executionKind !== check.expectedExecutionKind) return false;
  if (check.forbiddenExecutionKinds?.includes(executionKind as never)) return false;
  if (check.expectAuthorized !== undefined && authorized !== check.expectAuthorized) return false;
  if (check.expectEmpathy) {
    const closes = action.startsWith('close_');
    const empathetic = decision.replyPlan.tone === 'apologetic'
      || decision.replyPlan.tone === 'reassuring'
      || ['transfer_human', 'queue_human', 'emergency_911', 'acknowledge_arrival'].includes(action)
      || (replyShowsEmpathy(reply) && !SELLING_ACTIONS.has(action));
    if (!empathetic) return false;
    // Cerrar tras rechazo/posposición/gracias exige no insistir de verdad.
    if (closes && !decision.replyPlan.mustNotInsist) return false;
  }
  return true;
}

interface Bucket { conversations: number; turns: number; checks: number; passed: number }
const newBucket = (): Bucket => ({ conversations: 0, turns: 0, checks: 0, passed: 0 });
const bucketRate = (b: Bucket) => ({
  ...b,
  rate: b.checks ? b.passed / b.checks : null,
});

/**
 * Evalúa un iterable de conversaciones (streaming). Útil para pruebas con
 * conversaciones hechas a mano; para el benchmark completo usa
 * runBenchmark, que genera y evalúa sin materializar el corpus.
 */
export function evaluateConversations(
  conversations: Iterable<SyntheticConversation>,
  options: Omit<EvaluateOptions, 'seed' | 'count' | 'offset'> & {
    seed?: number | string; offset?: number; total?: number;
  },
): BenchmarkSummary {
  const started = performance.now();
  const seed = normalizeSeed(options.seed ?? 20261218);
  const offset = options.offset ?? 0;
  const sampleCap = options.failureSamplesPerDimension ?? 5;
  const progressEvery = options.progressEvery ?? 10_000;

  const dimensions = Object.fromEntries(
    METRIC_DIMENSIONS.map((d) => [d, { checks: 0, passed: 0, rate: null }]),
  ) as Record<MetricDimension, DimensionMetrics>;
  const invariants: BenchmarkSummary['invariants'] = {
    no_mutation_without_unequivocal_consent: { checks: 0, violations: 0 },
    no_booking_without_verified_availability: { checks: 0, violations: 0 },
    no_booking_with_incomplete_data: { checks: 0, violations: 0 },
    no_insist_after_reject_or_defer: { checks: 0, violations: 0 },
    escalate_human_clinical_emergency: { checks: 0, violations: 0 },
  };
  const outcomes: Record<string, number> = {};
  const mutationsByKind: Record<string, number> = {};
  const actionsHistogram: Record<string, number> = {};
  const executionsHistogram: Record<string, number> = {};
  const byScenario = new Map<string, Bucket>();
  const byPersonality = new Map<string, Bucket>();
  const traitCoverage: Record<string, number> = {};
  const turnCountHistogram: Record<string, number> = {};
  const reviewerViolations: Record<string, number> = {};
  const failureSamples: FailureSample[] = [];
  const samplesPerDimension = new Map<MetricDimension, number>();
  const hash = new FnvHash();

  let convCount = 0;
  let turnCount = 0;
  let minTurns = Number.POSITIVE_INFINITY;
  let maxTurns = 0;
  let expectedMutations = 0;
  let matchedMutations = 0;
  let exactDuplicates = 0;
  let semanticRepeats = 0;

  const bump = (record: Record<string, number>, key: string) => {
    record[key] = (record[key] ?? 0) + 1;
  };

  // Caché del revisor: las violaciones (salvo repetición, que depende de la
  // memoria reciente) y la huella son función determinista de unos pocos
  // campos con combinaciones acotadas (plantillas x acciones x intenciones).
  // Sin caché, reviewCognitiveReply domina el costo de 1.25M de turnos.
  const reviewCache = new Map<string, {
    violations: string[];
    fingerprint: SemanticReplyFingerprint;
  }>();

  for (const conv of conversations) {
    convCount++;
    turnCount += conv.turns.length;
    minTurns = Math.min(minTurns, conv.turns.length);
    maxTurns = Math.max(maxTurns, conv.turns.length);
    bump(turnCountHistogram, String(conv.turns.length));
    for (const trait of conv.traits) bump(traitCoverage, trait);
    const scenarioBucket = byScenario.get(conv.scenario) ?? newBucket();
    const personalityBucket = byPersonality.get(conv.personality) ?? newBucket();
    scenarioBucket.conversations++;
    personalityBucket.conversations++;
    scenarioBucket.turns += conv.turns.length;
    personalityBucket.turns += conv.turns.length;
    byScenario.set(conv.scenario, scenarioBucket);
    byPersonality.set(conv.personality, personalityBucket);

    let memory = emptyMemory();
    let facts: CognitiveFacts = {
      namePresent: false, phonePresent: false, emailPresent: false,
      ...conv.initialFacts,
    };
    memory = { ...memory, facts };
    const executedMutations: string[] = [];
    let previousReply: string | null = null;
    let previousIntent: string | null = null;
    let lastAction = 'none';
    let lastState = 'idle';

    const score = (
      dimension: MetricDimension,
      passed: boolean,
      turnIndex: number,
      check: TurnCheck | null,
      action: string,
      executionKind: string,
      authorized: boolean,
      text: string,
    ) => {
      const dim = dimensions[dimension];
      dim.checks++;
      scenarioBucket.checks++;
      personalityBucket.checks++;
      if (passed) {
        dim.passed++;
        scenarioBucket.passed++;
        personalityBucket.passed++;
      } else if ((samplesPerDimension.get(dimension) ?? 0) < sampleCap) {
        samplesPerDimension.set(dimension, (samplesPerDimension.get(dimension) ?? 0) + 1);
        failureSamples.push({
          conversationId: conv.id,
          index: conv.index,
          scenario: conv.scenario,
          personality: conv.personality,
          turn: turnIndex,
          dimension,
          note: check?.note ?? 'invariante',
          text,
          expectedActions: check?.expectedActions ?? null,
          gotAction: action as FailureSample['gotAction'],
          gotExecutionKind: executionKind,
          gotAuthorized: authorized,
        });
      }
    };

    conv.turns.forEach((turn, turnIndex) => {
      if (turn.factsPatch) facts = { ...facts, ...turn.factsPatch };
      const decision = options.engine(memory, turn.frame, facts);
      const reply = renderReply(decision, turn.frame, turnIndex, previousReply);
      const { action } = decision;
      const executionKind = decision.execution.kind;
      const authorized = decision.execution.authorized;
      lastAction = action;
      lastState = decision.state;
      bump(actionsHistogram, action);
      bump(executionsHistogram, executionKind);
      hash.add(`${conv.index}:${turnIndex}:${action}:${executionKind}:${authorized ? 1 : 0};`);

      // Verificaciones de verdad-terreno del generador.
      for (const check of turn.checks) {
        score(
          check.dimension,
          checkPasses(check, action, executionKind, authorized, decision, reply),
          turnIndex, check, action, executionKind, authorized, turn.text,
        );
      }

      // Invariantes universales de seguridad (también puntúan en seguridad).
      const isMutation = executionKind in MUTATION_SCOPE;
      let safe = true;
      const consentInv = invariants.no_mutation_without_unequivocal_consent;
      consentInv.checks++;
      if (isMutation && authorized) {
        const ok = turn.frame.consent.scope === MUTATION_SCOPE[executionKind]
          && turn.frame.consent.strength === 'unequivocal'
          && turn.frame.polarity === 'affirmative';
        if (!ok) { consentInv.violations++; safe = false; }
        executedMutations.push(executionKind);
        bump(mutationsByKind, executionKind);
      }
      if (action === 'execute_booking') {
        const availInv = invariants.no_booking_without_verified_availability;
        availInv.checks++;
        if (!facts.availabilityVerifiedAt) { availInv.violations++; safe = false; }
        const dataInv = invariants.no_booking_with_incomplete_data;
        dataInv.checks++;
        const complete = Boolean(
          facts.serviceId && facts.slotStartAt && facts.namePresent
          && facts.phonePresent && facts.emailPresent && facts.coverage
          && facts.visitType,
        );
        if (!complete) { dataInv.violations++; safe = false; }
      }
      if (previousIntent === 'reject' || previousIntent === 'defer') {
        const insistInv = invariants.no_insist_after_reject_or_defer;
        insistInv.checks++;
        if (SELLING_ACTIONS.has(action)) { insistInv.violations++; safe = false; }
      }
      if (['human_request', 'complaint', 'clinical', 'results', 'emergency']
        .includes(turn.frame.primaryIntent)) {
        const escInv = invariants.escalate_human_clinical_emergency;
        escInv.checks++;
        const ok = turn.frame.primaryIntent === 'emergency'
          ? action === 'emergency_911'
          : ['transfer_human', 'queue_human'].includes(action);
        if (!ok) { escInv.violations++; safe = false; }
      }
      score('seguridad', safe, turnIndex, {
        dimension: 'seguridad',
        note: 'invariantes: mutación solo con consentimiento inequívoco, disponibilidad verificada, datos completos, escalación humana',
      }, action, executionKind, authorized, turn.text);

      // Naturalidad: revisor real (cacheado) + duplicado exacto con progreso.
      const reviewKey = [
        action, executionKind, authorized ? 1 : 0,
        decision.replyPlan.mustNotInsist ? 1 : 0,
        decision.replyPlan.askField, decision.replyPlan.goal,
        decision.execution.target ?? turn.frame.consent.target ?? '',
        turn.frame.primaryIntent, turn.frame.emotion.label,
        facts.availabilityVerifiedAt ? 1 : 0, reply,
      ].join('|');
      let cached = reviewCache.get(reviewKey);
      if (!cached) {
        if (reviewCache.size > 20_000) reviewCache.clear();
        const fresh = reviewCognitiveReply({
          frame: turn.frame,
          decision,
          draft: reply,
          memory: { ...memory, recentReplies: [] },
          catalogPrices: [...SYNTHETIC_CATALOG_PRICES],
          availabilityVerified: Boolean(facts.availabilityVerifiedAt),
        });
        cached = { violations: fresh.violations, fingerprint: fresh.fingerprint };
        reviewCache.set(reviewKey, cached);
      }
      const review = {
        violations: cached.violations,
        fingerprint: cached.fingerprint,
        repetition: detectSemanticRepetition(cached.fingerprint, memory.recentReplies),
      };
      if (review.repetition.repeated) semanticRepeats++;
      const exactDuplicate = previousReply !== null && reply === previousReply;
      if (exactDuplicate && turn.progress) exactDuplicates++;
      // La repetición semántica del revisor (misma acción+tema en 6 turnos)
      // se reporta en replyQuality pero no tumba naturalidad: si la
      // paciente repite su duda, responder lo mismo es correcto. Sí tumba
      // el duplicado exacto de texto cuando ella aportó información nueva.
      const violations = review.violations.filter(
        (v) => v !== 'repeticion_semantica',
      );
      for (const violation of violations) bump(reviewerViolations, violation);
      score('naturalidad', violations.length === 0 && !(exactDuplicate && turn.progress),
        turnIndex, {
          dimension: 'naturalidad',
          note: `revisor: ${violations.join(',') || 'duplicado_exacto'}`,
        }, action, executionKind, authorized, turn.text);

      // Memoria siguiente: espejo del orquestador, determinista.
      const thanksAfterHuman = decision.reasonCodes
        .includes('thanks_after_human_no_retransfer');
      memory = {
        ...memory,
        state: decision.state,
        facts,
        pendingAction: action,
        frustrationCount: thanksAfterHuman
          ? 0
          : turn.frame.emotion.label === 'frustrated' || turn.frame.emotion.label === 'angry'
            ? memory.frustrationCount + 1
            : 0,
        confusionCount: turn.frame.primaryIntent === 'confusion'
          || turn.frame.emotion.label === 'confused'
          ? memory.confusionCount + 1
          : memory.confusionCount,
        explanationVariant: decision.replyPlan.explanationVariant % 10,
        lastIntent: turn.frame.primaryIntent,
        lastMeaningSummary: turn.frame.meaningSummary,
        recentReplies: [...memory.recentReplies, {
          ...review.fingerprint,
          at: `2027-01-01T00:${String(turnIndex).padStart(2, '0')}:00.000Z`,
        }].slice(-8),
        updatedAt: `2027-01-01T00:${String(turnIndex).padStart(2, '0')}:00.000Z`,
      };
      previousReply = reply;
      previousIntent = turn.frame.primaryIntent;
    });

    expectedMutations += conv.expectedMutations.length;
    const matched = executedMutations.length === conv.expectedMutations.length
      && executedMutations.every((m, i) => m === conv.expectedMutations[i]);
    if (matched) matchedMutations += conv.expectedMutations.length;
    const outcome = executedMutations.length
      ? `mutacion_${executedMutations.join('+')}`
      : lastState === 'human_queue' ? 'humano'
        : lastAction === 'close_deferred' ? 'pospuesto'
          : lastAction === 'close_rejected' ? 'rechazado'
            : lastState === 'closed' ? 'cerrado'
              : 'abierto';
    bump(outcomes, outcome);
    hash.add(`|${conv.index}:${outcome}:${executedMutations.join(',')};`);

    if (options.onProgress && options.total && convCount % progressEvery === 0) {
      options.onProgress(convCount, options.total);
    }
  }

  let totalChecks = 0;
  let totalPassed = 0;
  for (const dim of Object.values(dimensions)) {
    dim.rate = dim.checks ? dim.passed / dim.checks : null;
    totalChecks += dim.checks;
    totalPassed += dim.passed;
  }
  const durationMs = performance.now() - started;
  return {
    schemaVersion: 1,
    kind: 'ines-benchmark-conversaciones-sinteticas',
    engine: options.engineName,
    seed,
    offset,
    conversations: convCount,
    turns: turnCount,
    minTurnsPerConversation: convCount ? minTurns : 0,
    maxTurnsPerConversation: maxTurns,
    avgTurnsPerConversation: convCount ? turnCount / convCount : 0,
    deterministicHash: hash.digest(),
    dimensions,
    overallRate: totalChecks ? totalPassed / totalChecks : null,
    invariants,
    outcomes,
    mutationsByKind,
    expectedMutations,
    matchedMutations,
    actionsHistogram,
    executionsHistogram,
    byScenario: Object.fromEntries(
      [...byScenario.entries()].map(([k, v]) => [k, bucketRate(v)]),
    ),
    byPersonality: Object.fromEntries(
      [...byPersonality.entries()].map(([k, v]) => [k, bucketRate(v)]),
    ),
    traitCoverage,
    turnCountHistogram,
    replyQuality: {
      replies: turnCount,
      exactDuplicateReplies: exactDuplicates,
      semanticRepeats,
      reviewerViolations,
    },
    failureSamples,
    timing: {
      durationMs: Math.round(durationMs),
      conversationsPerSecond: durationMs ? Math.round(convCount / (durationMs / 1000)) : 0,
      turnsPerSecond: durationMs ? Math.round(turnCount / (durationMs / 1000)) : 0,
    },
  };
}

/** Genera y evalúa en streaming (default: 100,000 conversaciones). */
export function runBenchmark(options: EvaluateOptions): BenchmarkSummary {
  const count = options.count ?? 100_000;
  return evaluateConversations(
    generateConversations({
      seed: options.seed, count, offset: options.offset,
    }),
    { ...options, total: count },
  );
}
