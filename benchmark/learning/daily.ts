/**
 * Ingesta diaria del ciclo de aprendizaje (conexión con la revisión
 * diaria de Inés, ~09:08 CST).
 *
 * La revisión diaria detecta las fallas reales del día anterior y las
 * deja como CANDIDATOS en `benchmark/learning/inbox/YYYY-MM-DD.json`
 * (solo códigos, ver types.ts). Este módulo decide qué pasa con cada
 * candidato, sin excepciones:
 *
 * - rechazado: la guarda de anonimización lo tumbó (texto libre, correo,
 *   teléfono, código fuera de lista). Nunca entra al registro.
 * - duplicado: la misma clase de falla (categoría + acción observada +
 *   banderas de contexto) ya está registrada; no se duplica.
 * - pendiente_variaciones: válido y nuevo, pero su categoría aún no
 *   tiene constructor de variaciones en variations.ts. Registrarlo sin
 *   prueba rompería el examen a propósito, así que queda anotado en la
 *   bitácora diaria como trabajo de corrección: primero se crean las
 *   variaciones (paso «Sintetizar» del ciclo), luego se reintenta.
 * - aceptado: válido, nuevo y con variaciones; se agrega al registro
 *   con el siguiente id secuencial y el examen corre enseguida.
 *
 * Nada de esto entrena modelos ni guarda datos personales: solo mueve
 * códigos entre el inbox, el registro y la bitácora.
 */
import {
  assertAnonymizedRecord,
  FAILURE_CATEGORIES,
  type AnonymizedFailureRecord,
} from './types';
import { expandFailureRecord } from './variations';

/** Candidato de la revisión diaria: un registro sin id (se asigna). */
export type DailyFailureCandidate = Omit<AnonymizedFailureRecord, 'id' | 'learnedOn'> & {
  learnedOn?: string;
};

export interface RejectedCandidate {
  index: number;
  category: string;
  reason: string;
}

export interface DailyIngestPlan {
  accepted: AnonymizedFailureRecord[];
  duplicates: { index: number; existingId: string; category: string }[];
  pendingVariations: { index: number; category: string }[];
  rejected: RejectedCandidate[];
}

/** Firma de «misma clase de falla»: categoría + acción + contexto. */
export function failureSignature(
  record: Pick<AnonymizedFailureRecord, 'category' | 'observedAction' | 'context'>,
): string {
  const c = record.context;
  return [
    record.category,
    record.observedAction,
    c.hasConfirmedBooking, c.humanIntervened, c.bookingFlowOpen,
    c.afterReminder, c.dataAlreadyGiven,
  ].join('|');
}

function nextId(registry: readonly AnonymizedFailureRecord[], offset: number): string {
  let max = 0;
  for (const record of registry) {
    const n = Number(record.id.replace('learn-', ''));
    if (Number.isFinite(n) && n > max) max = n;
  }
  return `learn-${String(max + 1 + offset).padStart(4, '0')}`;
}

/**
 * Clasifica los candidatos del día contra el registro vigente.
 * Pura y sin efectos: la CLI aplica el plan sobre los archivos.
 */
export function planDailyIngest(
  candidates: readonly DailyFailureCandidate[],
  registry: readonly AnonymizedFailureRecord[],
  date: string,
): DailyIngestPlan {
  const plan: DailyIngestPlan = {
    accepted: [], duplicates: [], pendingVariations: [], rejected: [],
  };
  const signatures = new Map(registry.map((r) => [failureSignature(r), r.id]));
  let acceptedCount = 0;

  candidates.forEach((candidate, index) => {
    const category = typeof candidate?.category === 'string'
      ? candidate.category : 'sin_categoria';
    if (!FAILURE_CATEGORIES.includes(category as never)) {
      plan.rejected.push({ index, category, reason: 'categoria_fuera_de_lista' });
      return;
    }
    const provisional: AnonymizedFailureRecord = {
      ...candidate,
      id: 'learn-0000',
      learnedOn: candidate.learnedOn ?? date,
    };
    try {
      assertAnonymizedRecord(provisional);
    } catch (error) {
      plan.rejected.push({
        index,
        category,
        reason: error instanceof Error ? error.message : 'guarda_anonimizacion',
      });
      return;
    }
    const signature = failureSignature(provisional);
    const existingId = signatures.get(signature);
    if (existingId) {
      plan.duplicates.push({ index, existingId, category });
      return;
    }
    if (!expandFailureRecord(provisional)) {
      plan.pendingVariations.push({ index, category });
      return;
    }
    const record: AnonymizedFailureRecord = {
      ...provisional,
      id: nextId(registry, acceptedCount),
    };
    acceptedCount += 1;
    signatures.set(signature, record.id);
    plan.accepted.push(record);
  });

  return plan;
}

/** Literal TS de un registro, en el formato de registry.ts. */
export function renderRegistryEntry(record: AnonymizedFailureRecord): string {
  const actions = (list: readonly string[]) =>
    `[${list.map((a) => `'${a}'`).join(', ')}]`;
  const c = record.context;
  return [
    '  {',
    `    id: '${record.id}',`,
    `    category: '${record.category}',`,
    `    severity: '${record.severity}',`,
    `    source: '${record.source}',`,
    `    learnedOn: '${record.learnedOn}',`,
    `    inboundKind: '${record.inboundKind}',`,
    '    context: {',
    `      hasConfirmedBooking: ${c.hasConfirmedBooking},`,
    `      humanIntervened: ${c.humanIntervened},`,
    `      bookingFlowOpen: ${c.bookingFlowOpen},`,
    `      afterReminder: ${c.afterReminder},`,
    `      dataAlreadyGiven: ${c.dataAlreadyGiven},`,
    '    },',
    `    observedAction: '${record.observedAction}',`,
    `    expectedActions: ${actions(record.expectedActions)},`,
    `    forbiddenActions: ${actions(record.forbiddenActions)},`,
    `    isConsentOrNegation: ${record.isConsentOrNegation},`,
    '  },',
  ].join('\n');
}

const REGISTRY_END_MARKER = '\n];\n\n/** Carga validada';

/**
 * Inserta registros aceptados al final de FAILURE_REGISTRY en el
 * fuente de registry.ts. Lanza si el marcador no aparece exactamente
 * una vez (fuente cambiado a mano: no adivinar dónde pegar).
 */
export function appendRecordsToRegistrySource(
  source: string,
  records: readonly AnonymizedFailureRecord[],
): string {
  if (records.length === 0) return source;
  const first = source.indexOf(REGISTRY_END_MARKER);
  if (first === -1 || source.indexOf(REGISTRY_END_MARKER, first + 1) !== -1) {
    throw new Error('registry_ts: marcador_de_cierre_no_unico');
  }
  const entries = records.map(renderRegistryEntry).join('\n');
  return source.replace(
    REGISTRY_END_MARKER,
    `\n${entries}${REGISTRY_END_MARKER}`,
  );
}

/** Bitácora diaria del ciclo: solo códigos y conteos, jamás datos. */
export function renderDailyLogMarkdown(
  date: string,
  plan: DailyIngestPlan,
  exam: { passed: boolean; cognitiveRate: number | null; registryRecords: number } | null,
): string {
  const lines = [
    `# Ciclo de aprendizaje — ingesta diaria ${date}`,
    '',
    `- Aceptadas al registro: ${plan.accepted.length}` +
      (plan.accepted.length
        ? ` (${plan.accepted.map((r) => `${r.id}:${r.category}`).join(', ')})`
        : ''),
    `- Duplicadas (ya registradas): ${plan.duplicates.length}` +
      (plan.duplicates.length
        ? ` (${plan.duplicates.map((d) => `${d.category}→${d.existingId}`).join(', ')})`
        : ''),
    `- Pendientes de variaciones: ${plan.pendingVariations.length}` +
      (plan.pendingVariations.length
        ? ` (${plan.pendingVariations.map((p) => p.category).join(', ')}) — crear variaciones en variations.ts y reintentar; no entran al registro sin prueba.`
        : ''),
    `- Rechazadas por la guarda: ${plan.rejected.length}` +
      (plan.rejected.length
        ? ` (${plan.rejected.map((r) => `${r.category}:${r.reason}`).join(', ')})`
        : ''),
    exam
      ? `- Examen permanente tras la ingesta: ${exam.passed ? 'VERDE' : 'ROJO'} ` +
        `(cognitivo ${exam.cognitiveRate === null ? 's/d' : `${Math.round(exam.cognitiveRate * 100)}%`}, ` +
        `${exam.registryRecords} registros)`
      : '- Examen permanente: no corrido en esta ingesta.',
    '',
    'Sin datos personales: esta bitácora solo guarda códigos y conteos.',
    '',
  ];
  return lines.join('\n');
}
