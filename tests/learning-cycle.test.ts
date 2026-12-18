/**
 * Pruebas permanentes del ciclo de aprendizaje de Inés 2.1.
 *
 * Garantizan el ciclo falla → prueba → corrección → examen → shadow:
 * - el registro solo trae códigos anonimizados (la guarda revienta con
 *   PII o texto libre);
 * - toda categoría registrada tiene variaciones sintéticas;
 * - el examen lo aprueba el motor cognitivo al 100% y lo reprueba el
 *   legacy simulado en cada registro (si no, el examen no discrimina);
 * - el tablero shadow cuenta limpias y bloquea la activación con
 *   cualquier error grave o inválidas de más.
 * Sin red, sin API, sin datos reales.
 */
import { describe, expect, it } from 'vitest';
import {
  assertAnonymizedRecord,
  buildShadowReport,
  expandFailureRegistry,
  legacySimulatedEngine,
  loadFailureRegistry,
  renderShadowReportMarkdown,
  runLearningExam,
  type ShadowTurnRow,
} from '../benchmark/learning/index';
import { evaluateConversations } from '../benchmark/evaluator';
import { decideFromFrame } from '../shared/cognitive/machine';

describe('ciclo de aprendizaje: registro anonimizado', () => {
  it('carga y valida: solo códigos, sin PII ni texto libre', () => {
    const registry = loadFailureRegistry();
    expect(registry.length).toBeGreaterThanOrEqual(4);
    const raw = JSON.stringify(registry);
    expect(raw).not.toMatch(/[\w.]+@[\w.]+\.\w+/);
    expect(raw).not.toMatch(/(\+?\d[\s-]?){9,}\d/);
    // Nada de nombres propios de pacientes en el registro.
    expect(raw).not.toMatch(/Ana|Karla|Lucy|Martha|Gloria/i);
  });

  it('la guarda rechaza un registro con texto libre o correo', () => {
    const base = loadFailureRegistry()[0];
    expect(() => assertAnonymizedRecord({
      ...base, observedAction: 'le pregunto si quiere agendar su chequeo' as never,
    })).toThrow(/registro_no_anonimizado/);
    expect(() => assertAnonymizedRecord({
      ...base, id: 'learn-9999', learnedOn: '2026-12-18',
      expectedActions: ['close_politely'], observedAction: 'x@y.com' as never,
    })).toThrow(/registro_no_anonimizado/);
  });

  it('incluye el caso adjunto tras cita confirmada + intervención humana', () => {
    const record = loadFailureRegistry().find(
      (r) => r.category === 'adjunto_tras_cita_confirmada',
    );
    expect(record).toBeDefined();
    expect(record!.context.hasConfirmedBooking).toBe(true);
    expect(record!.context.humanIntervened).toBe(true);
    expect(record!.forbiddenActions).toContain('ask_service');
    expect(record!.forbiddenActions).toContain('offer_slots');
    expect(record!.forbiddenActions).toContain('ask_final_confirmation');
  });
});

describe('ciclo de aprendizaje: examen permanente', () => {
  it('toda categoría registrada tiene variaciones sintéticas', () => {
    const conversations = expandFailureRegistry(loadFailureRegistry());
    expect(conversations.length).toBeGreaterThanOrEqual(12);
    for (const conv of conversations) {
      expect(conv.expectedMutations).toEqual([]);
      for (const turn of conv.turns) {
        expect(turn.text).not.toMatch(/[\w.]+@[\w.]+\.\w+/);
      }
    }
  });

  it('el motor cognitivo aprueba el 100% y el legacy simulado reprueba cada registro', async () => {
    const exam = await runLearningExam(decideFromFrame);
    expect(exam.cognitive.overallRate).toBe(1);
    expect(exam.legacySimulated.overallRate).toBeLessThan(1);
    expect(exam.discriminatedRecordIds).toEqual(
      loadFailureRegistry().map((r) => r.id).sort(),
    );
    expect(exam.passed).toBe(true);
  });

  it('el legacy simulado sí comete la falla del adjunto tras cita (el examen discrimina)', () => {
    const own = expandFailureRegistry(loadFailureRegistry())
      .filter((c) => c.id.startsWith('learn-0001-'));
    const summary = evaluateConversations(own, {
      engine: legacySimulatedEngine, engineName: 'legacy-simulado',
    });
    expect(summary.overallRate).toBeLessThan(1);
  });
});

describe('ciclo de aprendizaje: tablero shadow', () => {
  const cleanRows = (conversations: number, turnsEach = 4): ShadowTurnRow[] =>
    Array.from({ length: conversations }, (_, i) =>
      Array.from({ length: turnsEach }, () => ({
        conversationKey: `opaque-${i}`,
        intent: 'thanks',
        cognitiveAction: 'close_politely',
        legacyAction: 'close_politely',
        outcome: 'shadow',
        latencyMs: 1500,
        costMxn: 0.004,
      }))).flat();

  it('con 30 limpias y cero graves queda listo para pedir activación', () => {
    const report = buildShadowReport(cleanRows(30));
    expect(report.cleanConversations).toBe(30);
    expect(report.seriousErrors).toBe(0);
    expect(report.agreementRate).toBe(1);
    expect(report.activation.readyToAskActivation).toBe(true);
    expect(renderShadowReportMarkdown(report)).toMatch(/pedir el sí de Pandito/);
  });

  it('un error grave de negación ensucia la conversación y bloquea', () => {
    const rows = cleanRows(35);
    rows.push({
      conversationKey: 'opaque-0', intent: 'reject',
      cognitiveAction: 'ask_final_confirmation',
      legacyAction: 'ask_final_confirmation', outcome: 'shadow',
      seriousError: 'negacion_ignorada',
    });
    const report = buildShadowReport(rows);
    expect(report.seriousErrors).toBe(1);
    expect(report.seriousErrorsByKind.negacion_ignorada).toBe(1);
    expect(report.cleanConversations).toBe(34);
    expect(report.activation.readyToAskActivation).toBe(false);
  });

  it('sin tráfico no inventa avance: 0 limpias, no listo', () => {
    const report = buildShadowReport([]);
    expect(report.turns).toBe(0);
    expect(report.cleanConversations).toBe(0);
    expect(report.agreementRate).toBeNull();
    expect(report.activation.readyToAskActivation).toBe(false);
  });
});
