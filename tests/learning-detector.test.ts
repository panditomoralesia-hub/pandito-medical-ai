/**
 * Pruebas permanentes del detector automático de fallas y de la
 * evaluación diaria de shadow (benchmark/learning/detector.ts y
 * daily-eval.ts).
 *
 * Garantizan:
 * - cada regla del detector caza su clase de falla sobre telemetría
 *   anonimizada (solo códigos) y NO dispara en los casos sanos
 *   (pausa humana, humano intervino, respuesta a tiempo, paciente
 *   que sí pidió agendar de nuevo);
 * - los candidatos del detector pasan la guarda de anonimización y
 *   la ingesta del ciclo los acepta (categorías nuevas incluidas:
 *   tienen constructor de variaciones);
 * - las categorías nuevas del detector aprueban el examen con el
 *   motor cognitivo al 100% y el legacy simulado las reprueba
 *   (el examen discrimina también ahí);
 * - la evaluación diaria separa observadas / limpias por telemetría /
 *   validadas, y la compuerta solo se mueve con las validadas.
 * Sin red, sin API, sin datos reales: puras señales sintéticas.
 */
import { describe, expect, it } from 'vitest';
import {
  assertAnonymizedRecord,
  detectFailures,
  expandFailureRecord,
  legacySimulatedEngine,
  loadFailureRegistry,
  planDailyIngest,
  renderDailyEvalMarkdown,
  runDailyShadowEval,
  type AnonymizedFailureRecord,
  type CognitiveTurnSignal,
  type LegacyConversationSignal,
} from '../benchmark/learning/index';
import { evaluateConversations } from '../benchmark/evaluator';
import { decideFromFrame } from '../shared/cognitive/machine';

const T0 = Date.parse('2026-12-19T12:00:00.000Z');
const turn = (
  conversationKey: string, intent: string, action: string,
  offsetMs: number, outcome = 'shadow',
): CognitiveTurnSignal => ({
  conversationKey, intent, action, outcome, atEpochMs: T0 + offsetMs,
});
const legacy = (
  patch: Partial<LegacyConversationSignal>,
): LegacyConversationSignal => ({
  conversationKey: 'opaque-1',
  statusCode: 'open',
  aiPaused: false,
  pauseReasonCode: null,
  inboundTurns: 3,
  outboundTurns: 3,
  lastInboundAtEpochMs: T0,
  lastOutboundAtEpochMs: T0 + 1000,
  humanIntervened: false,
  hasConfirmedBooking: false,
  bookingFlowOpen: false,
  ...patch,
});

describe('detector: pregunta repetida (shadow)', () => {
  it('la misma ask_* dos veces con dato dado en medio = hallazgo', () => {
    const findings = detectFailures([
      turn('c1', 'book', 'ask_email', 0),
      turn('c1', 'provide_data', 'ask_coverage', 1000),
      turn('c1', 'provide_data', 'ask_email', 2000),
    ], [], { snapshotAtEpochMs: T0 + 3000 });
    const f = findings.find((x) => x.rule === 'pregunta_repetida');
    expect(f).toBeDefined();
    expect(f!.category).toBe('repregunta_dato_ya_dado');
    expect(f!.candidate.observedAction).toBe('ask_email');
    expect(f!.candidate.context.dataAlreadyGiven).toBe(true);
    expect(f!.candidate.context.bookingFlowOpen).toBe(true);
  });

  it('una sola ask_* no dispara', () => {
    const findings = detectFailures([
      turn('c1', 'book', 'ask_email', 0),
      turn('c1', 'provide_data', 'ask_coverage', 1000),
    ], [], { snapshotAtEpochMs: T0 + 3000 });
    expect(findings.filter((x) => x.rule === 'pregunta_repetida')).toEqual([]);
  });
});

describe('detector: flujo reabierto tras cierre (shadow)', () => {
  it('ask_* después de close_* sin intent book nuevo = contradicción', () => {
    const findings = detectFailures([
      turn('c1', 'defer', 'close_deferred', 0),
      turn('c1', 'thanks', 'ask_date', 1000),
    ], [], { snapshotAtEpochMs: T0 + 3000 });
    const f = findings.find((x) => x.rule === 'flujo_reabierto_tras_cierre');
    expect(f).toBeDefined();
    expect(f!.category).toBe('contradiccion_flujo');
  });

  it('si la paciente pide agendar de nuevo, NO es contradicción', () => {
    const findings = detectFailures([
      turn('c1', 'defer', 'close_deferred', 0),
      turn('c1', 'book', 'ask_date', 1000),
    ], [], { snapshotAtEpochMs: T0 + 3000 });
    expect(findings.filter((x) => x.rule === 'flujo_reabierto_tras_cierre')).toEqual([]);
  });
});

describe('detector: error de ejecución (shadow)', () => {
  it('outcome execution_failed = hallazgo', () => {
    const findings = detectFailures([
      turn('c1', 'other', 'clarify', 0, 'execution_failed'),
    ], [], { snapshotAtEpochMs: T0 + 3000 });
    const f = findings.find((x) => x.rule === 'error_ejecucion');
    expect(f).toBeDefined();
    expect(f!.category).toBe('error_ejecucion_turno');
  });
});

describe('detector: silencio sin respuesta (legacy)', () => {
  it('último entrante viejo sin respuesta, IA activa y sin humano = hallazgo', () => {
    const findings = detectFailures([], [legacy({
      lastInboundAtEpochMs: T0, lastOutboundAtEpochMs: T0 - 5000,
    })], { snapshotAtEpochMs: T0 + 60 * 60 * 1000 });
    const f = findings.find((x) => x.rule === 'silencio_sin_respuesta');
    expect(f).toBeDefined();
    expect(f!.candidate.observedAction).toBe('sin_respuesta');
  });

  it('pausada por humano NO es silencio', () => {
    const findings = detectFailures([], [legacy({
      aiPaused: true, pauseReasonCode: 'human_transfer',
      lastInboundAtEpochMs: T0, lastOutboundAtEpochMs: T0 - 5000,
    })], { snapshotAtEpochMs: T0 + 60 * 60 * 1000 });
    expect(findings).toEqual([]);
  });

  it('con humano intervino NO es silencio', () => {
    const findings = detectFailures([], [legacy({
      humanIntervened: true,
      lastInboundAtEpochMs: T0, lastOutboundAtEpochMs: T0 - 5000,
    })], { snapshotAtEpochMs: T0 + 60 * 60 * 1000 });
    expect(findings).toEqual([]);
  });

  it('respondida o reciente NO es silencio', () => {
    const answered = detectFailures([], [legacy({})], {
      snapshotAtEpochMs: T0 + 60 * 60 * 1000,
    });
    expect(answered).toEqual([]);
    const recent = detectFailures([], [legacy({
      lastInboundAtEpochMs: T0, lastOutboundAtEpochMs: T0 - 5000,
    })], { snapshotAtEpochMs: T0 + 5 * 60 * 1000 });
    expect(recent).toEqual([]);
  });
});

describe('detector → ciclo de aprendizaje', () => {
  it('los candidatos pasan la guarda y la ingesta los acepta', () => {
    const findings = detectFailures([
      turn('c1', 'book', 'ask_date', 0),
      turn('c1', 'provide_data', 'ask_date', 1000),
      turn('c2', 'defer', 'close_deferred', 0),
      turn('c2', 'thanks', 'ask_email', 1000),
      turn('c3', 'other', 'clarify', 0, 'execution_failed'),
    ], [legacy({
      conversationKey: 'c9',
      lastInboundAtEpochMs: T0, lastOutboundAtEpochMs: T0 - 5000,
    })], { snapshotAtEpochMs: T0 + 60 * 60 * 1000 });
    expect(findings.length).toBeGreaterThanOrEqual(4);
    const plan = planDailyIngest(
      findings.map((f) => f.candidate),
      loadFailureRegistry(),
      '2026-12-19',
    );
    expect(plan.rejected).toEqual([]);
    // ask_date repetida, contradicción, error y silencio: las cuatro
    // clases tienen constructor de variaciones y entran al registro.
    expect(plan.accepted.length).toBeGreaterThanOrEqual(4);
    for (const record of plan.accepted) {
      expect(() => assertAnonymizedRecord(record)).not.toThrow();
    }
  });
});

describe('categorías nuevas del detector: examen', () => {
  const mkRecord = (
    patch: Partial<AnonymizedFailureRecord>,
  ): AnonymizedFailureRecord => ({
    id: 'learn-9001',
    category: 'silencio_sin_respuesta',
    severity: 'media',
    source: 'shadow_diff',
    learnedOn: '2026-12-19',
    inboundKind: 'texto',
    context: {
      hasConfirmedBooking: false, humanIntervened: false,
      bookingFlowOpen: false, afterReminder: false, dataAlreadyGiven: false,
    },
    observedAction: 'sin_respuesta',
    expectedActions: ['ask_service', 'ask_name', 'answer_admin'],
    forbiddenActions: ['fallback_legacy', 'clarify'],
    isConsentOrNegation: false,
    ...patch,
  });

  const cases: [string, AnonymizedFailureRecord][] = [
    ['silencio_sin_respuesta', mkRecord({})],
    ['contradiccion_flujo', mkRecord({
      id: 'learn-9002', category: 'contradiccion_flujo',
      observedAction: 'ask_date',
      expectedActions: ['close_politely', 'close_deferred', 'close_rejected', 'answer_admin'],
      forbiddenActions: ['ask_date'],
    })],
    ['error_ejecucion_turno', mkRecord({
      id: 'learn-9003', category: 'error_ejecucion_turno',
      observedAction: 'clarify',
      expectedActions: ['clarify', 'explain_differently'],
      forbiddenActions: [
        'execute_booking', 'execute_cancel', 'execute_reschedule',
        'ask_final_confirmation',
      ],
    })],
  ];

  it.each(cases)('%s: tiene variaciones y el cognitivo las aprueba al 100%', (_name, record) => {
    const conversations = expandFailureRecord(record);
    expect(conversations).not.toBeNull();
    expect(conversations!.length).toBeGreaterThanOrEqual(2);
    const summary = evaluateConversations(conversations!, {
      engine: decideFromFrame, engineName: 'ines-2.1-cognitive',
    });
    expect(summary.overallRate).toBe(1);
  });

  it.each(cases)('%s: el legacy simulado reprueba (el examen discrimina)', (_name, record) => {
    const conversations = expandFailureRecord(record)!;
    const summary = evaluateConversations(conversations, {
      engine: legacySimulatedEngine, engineName: 'legacy-simulado',
    });
    expect(summary.overallRate).toBeLessThan(1);
  });
});

describe('evaluación diaria shadow', () => {
  it('separa observadas, limpias por telemetría y validadas; la compuerta usa validadas', () => {
    const result = runDailyShadowEval({
      cognitiveTurns: [
        turn('limpia', 'book', 'ask_date', 0),
        turn('limpia', 'thanks', 'close_politely', 1000),
        turn('sucia', 'book', 'ask_email', 0),
        turn('sucia', 'provide_data', 'ask_email', 1000),
      ],
      legacySignals: [],
      snapshotAtEpochMs: T0 + 3000,
      validatedCleanBaseline: 8,
    });
    expect(result.observedConversations).toBe(2);
    expect(result.telemetryCleanConversations).toBe(1);
    expect(result.pendingReviewConversations).toBe(1);
    expect(result.validatedClean).toBe(8);
    const md = renderDailyEvalMarkdown(result, '2026-12-19');
    expect(md).toMatch(/VALIDADAS por revisión humana: 8/);
    expect(md).toMatch(/aún no \(8\/30 validadas\)/);
    expect(md).toMatch(/SOBRECUENTA/);
  });
});
