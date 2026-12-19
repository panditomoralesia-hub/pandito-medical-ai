/**
 * Pruebas de la ingesta diaria del ciclo de aprendizaje: la conexión
 * entre la revisión diaria (~09:08 CST) y el registro permanente.
 *
 * Garantizan que la revisión puede alimentar el registro SOLO con
 * códigos: la guarda tumba texto libre/correos/teléfonos, lo ya
 * registrado no se duplica, lo que no tiene variaciones queda
 * pendiente (registrar sin prueba rompería el examen a propósito) y
 * lo aceptado entra con id secuencial en un registry.ts válido.
 */
import { describe, expect, it } from 'vitest';
import {
  appendRecordsToRegistrySource,
  assertAnonymizedRecord,
  failureSignature,
  loadFailureRegistry,
  planDailyIngest,
  renderDailyLogMarkdown,
  renderRegistryEntry,
  type DailyFailureCandidate,
} from '../benchmark/learning/index';

const DATE = '2026-12-19';

/** Siguiente id esperado según el registro vigente (no fijo: el
 * registro crece cada día que el ciclo aprende algo nuevo). */
function nextId(): string {
  const max = Math.max(...loadFailureRegistry().map(
    (r) => Number(r.id.replace('learn-', '')),
  ));
  return `learn-${String(max + 1).padStart(4, '0')}`;
}

function candidate(
  overrides: Partial<DailyFailureCandidate> = {},
): DailyFailureCandidate {
  return {
    category: 'posposicion_perseguida',
    severity: 'media',
    source: 'revision_diaria',
    inboundKind: 'texto',
    context: {
      hasConfirmedBooking: false,
      humanIntervened: false,
      bookingFlowOpen: true,
      afterReminder: false,
      dataAlreadyGiven: false,
    },
    // Distinta a la de learn-0004 (ask_name): misma categoría, otra firma.
    observedAction: 'offer_slots',
    expectedActions: ['close_deferred'],
    forbiddenActions: ['ask_name', 'offer_slots', 'execute_booking'],
    isConsentOrNegation: true,
    ...overrides,
  };
}

describe('ingesta diaria: clasificación de candidatas', () => {
  it('acepta una falla nueva con variaciones y le asigna el siguiente id', () => {
    const plan = planDailyIngest([candidate()], loadFailureRegistry(), DATE);
    expect(plan.rejected).toEqual([]);
    expect(plan.duplicates).toEqual([]);
    expect(plan.pendingVariations).toEqual([]);
    expect(plan.accepted).toHaveLength(1);
    expect(plan.accepted[0].id).toBe(nextId());
    expect(plan.accepted[0].learnedOn).toBe(DATE);
    expect(plan.accepted[0].source).toBe('revision_diaria');
    expect(() => assertAnonymizedRecord(plan.accepted[0])).not.toThrow();
  });

  it('detecta duplicada contra el registro (misma firma que learn-0004)', () => {
    const registry = loadFailureRegistry();
    const seed = registry.find((r) => r.id === 'learn-0004')!;
    const plan = planDailyIngest([{
      category: seed.category,
      severity: seed.severity,
      source: 'revision_diaria',
      inboundKind: seed.inboundKind,
      context: { ...seed.context },
      observedAction: seed.observedAction as DailyFailureCandidate['observedAction'],
      expectedActions: [...seed.expectedActions],
      forbiddenActions: [...seed.forbiddenActions],
      isConsentOrNegation: seed.isConsentOrNegation,
    }], registry, DATE);
    expect(plan.accepted).toEqual([]);
    expect(plan.duplicates).toEqual([
      { index: 0, existingId: 'learn-0004', category: seed.category },
    ]);
    expect(failureSignature(seed)).toContain(seed.category);
  });

  it('rechaza candidatas con correo, teléfono o texto libre (guarda dura)', () => {
    const registry = loadFailureRegistry();
    const withEmail = planDailyIngest(
      [candidate({ observedAction: 'paciente@ejemplo.com' as never })],
      registry, DATE,
    );
    expect(withEmail.accepted).toEqual([]);
    expect(withEmail.rejected[0].reason).toMatch(/registro_no_anonimizado/);

    const withFreeText = planDailyIngest(
      [candidate({ observedAction: 'le volvio a preguntar su nombre completo' as never })],
      registry, DATE,
    );
    expect(withFreeText.rejected).toHaveLength(1);

    const badCategory = planDailyIngest(
      [candidate({ category: 'la paciente se enojo mucho' as never })],
      registry, DATE,
    );
    expect(badCategory.rejected[0].reason).toBe('categoria_fuera_de_lista');
  });

  it('categoría válida sin variaciones queda pendiente, no entra al registro', () => {
    // respuesta_duplicada_rafaga aún no tiene constructor en
    // variations.ts (repregunta_dato_ya_dado ya lo tiene desde el
    // 2026-12-19, por eso ya no sirve como ejemplo de pendiente).
    const plan = planDailyIngest(
      [candidate({
        category: 'respuesta_duplicada_rafaga',
        observedAction: 'duplicate_reply',
        expectedActions: ['clarify'],
        forbiddenActions: ['ask_name'],
        isConsentOrNegation: false,
        context: {
          hasConfirmedBooking: false,
          humanIntervened: false,
          bookingFlowOpen: true,
          afterReminder: false,
          dataAlreadyGiven: false,
        },
      })],
      loadFailureRegistry(), DATE,
    );
    expect(plan.accepted).toEqual([]);
    expect(plan.pendingVariations).toEqual([
      { index: 0, category: 'respuesta_duplicada_rafaga' },
    ]);
  });

  it('dos candidatas nuevas el mismo día reciben ids consecutivos sin chocar', () => {
    const plan = planDailyIngest([
      candidate(),
      candidate({ observedAction: 'ask_phone' }),
    ], loadFailureRegistry(), DATE);
    const first = Number(nextId().replace('learn-', ''));
    expect(plan.accepted.map((r) => r.id)).toEqual([
      `learn-${String(first).padStart(4, '0')}`,
      `learn-${String(first + 1).padStart(4, '0')}`,
    ]);
  });
});

describe('ingesta diaria: escritura al registro y bitácora', () => {
  it('el literal generado pasa la guarda y la inserción conserva el fuente', () => {
    const plan = planDailyIngest([candidate()], loadFailureRegistry(), DATE);
    const entry = renderRegistryEntry(plan.accepted[0]);
    expect(entry).toContain(`id: '${nextId()}'`);
    const fakeSource = 'const X = [\n  {},\n];\n\n/** Carga validada */\n';
    const out = appendRecordsToRegistrySource(fakeSource, plan.accepted);
    expect(out).toContain("category: 'posposicion_perseguida'");
    expect(out.indexOf(nextId())).toBeLessThan(out.indexOf('];'));
    expect(() => appendRecordsToRegistrySource('sin marcador', plan.accepted))
      .toThrow(/marcador_de_cierre_no_unico/);
    expect(appendRecordsToRegistrySource(fakeSource, [])).toBe(fakeSource);
  });

  it('la bitácora diaria solo trae códigos y conteos', () => {
    const plan = planDailyIngest([candidate()], loadFailureRegistry(), DATE);
    const log = renderDailyLogMarkdown(DATE, plan, {
      passed: true, cognitiveRate: 1, registryRecords: 5,
    });
    expect(log).toContain('Aceptadas al registro: 1');
    expect(log).toContain('Examen permanente tras la ingesta: VERDE');
    expect(log).not.toMatch(/[\w.]+@[\w.]+\.\w+/);
    expect(log).not.toMatch(/(\+?\d[\s-]?){9,}\d/);
  });
});
