/**
 * Revisor contextual + antirrepetición por significado.
 *
 * No compara solo texto: firma semántica = acción + objetivo + campo
 * pedido + blanco + tema + tokens salientes. Dos redacciones distintas
 * que piden lo mismo o repiten la misma oferta cuentan como repetición.
 */
import type {
  CognitiveDecision, CognitiveMemory, SemanticFrame,
  SemanticReplyFingerprint,
} from './schema';

const STOP = new Set([
  'para', 'como', 'cuando', 'donde', 'cual', 'quiero', 'puede', 'tiene',
  'gracias', 'favor', 'usted', 'esta', 'este', 'esto', 'cita', 'horario',
  'dia', 'hora', 'consultorio', 'paciente', 'informacion',
]);

export function salientTokens(text: string): string[] {
  const normalized = text.toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ');
  return [...new Set(normalized.split(/\s+/)
    .filter((t) => t.length >= 4 && !STOP.has(t)))].slice(0, 24);
}

export function semanticFingerprint(
  decision: CognitiveDecision,
  reply: string,
  frame: SemanticFrame,
  at = new Date().toISOString(),
): SemanticReplyFingerprint {
  return {
    action: decision.action,
    goalKey: salientTokens(decision.replyPlan.goal).slice(0, 6).join('-'),
    askField: decision.replyPlan.askField,
    targetKey: decision.execution.target ?? frame.consent.target ?? '',
    topicKey: frame.primaryIntent,
    salientTokens: salientTokens(reply),
    at,
  };
}

function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const setB = new Set(b);
  const inter = a.filter((t) => setB.has(t)).length;
  return inter / new Set([...a, ...b]).size;
}

export interface RepetitionVerdict {
  repeated: boolean;
  similarity: number;
  matchedAction: string | null;
  reason: string | null;
}

export function detectSemanticRepetition(
  candidate: SemanticReplyFingerprint,
  recent: SemanticReplyFingerprint[],
): RepetitionVerdict {
  let best: RepetitionVerdict = {
    repeated: false, similarity: 0, matchedAction: null, reason: null,
  };
  for (const prev of recent.slice(-6)) {
    const tokenSim = jaccard(candidate.salientTokens, prev.salientTokens);
    const sameMeaning = candidate.action === prev.action
      && candidate.askField === prev.askField
      && candidate.topicKey === prev.topicKey;
    const sameTarget = Boolean(candidate.targetKey)
      && candidate.targetKey === prev.targetKey;
    const similarity = Math.max(
      tokenSim,
      sameMeaning ? 0.82 : 0,
      sameMeaning && sameTarget ? 0.95 : 0,
    );
    if (similarity > best.similarity) {
      best = {
        repeated: similarity >= 0.72,
        similarity,
        matchedAction: prev.action,
        reason: similarity >= 0.72
          ? (sameMeaning ? 'misma_accion_y_objetivo' : 'significado_similar')
          : null,
      };
    }
  }
  return best;
}

export interface ReviewInput {
  frame: SemanticFrame;
  decision: CognitiveDecision;
  draft: string;
  memory: CognitiveMemory;
  catalogNames?: string[];
  catalogPrices?: string[];
  availabilityVerified?: boolean;
}

export interface ReviewVerdict {
  approved: boolean;
  violations: string[];
  repetition: RepetitionVerdict;
  fingerprint: SemanticReplyFingerprint;
  /** Instrucción de reparación para redacción, nunca para la paciente. */
  repair: string | null;
}

const CLINICAL_CLAIM = /\b(es normal|no es nada|tiene|padece|diagnostico|debe tomar|le receto|su resultado esta (bien|mal))\b/i;
const INSISTENCE = /\b(agende|aparte|reserve|confirme|responda si|que horario le|quiere que le agende)\b/i;
const TUTEO = /\b(tu|te|quieres|puedes|tienes|dime|comparte tu)\b/i;

export function reviewCognitiveReply(input: ReviewInput): ReviewVerdict {
  const { frame, decision, draft, memory } = input;
  const violations: string[] = [];
  const fingerprint = semanticFingerprint(decision, draft, frame);
  const repetition = detectSemanticRepetition(fingerprint, memory.recentReplies);

  if (!draft.trim()) violations.push('respuesta_vacia');
  if ((draft.match(/\?/g) ?? []).length > 1) violations.push('mas_de_una_pregunta');
  if (TUTEO.test(draft) && !/\b(usted|su|le)\b/i.test(draft)) violations.push('tuteo');
  if (CLINICAL_CLAIM.test(draft)
    && ['clinical', 'results'].includes(frame.primaryIntent)) {
    violations.push('afirmacion_clinica');
  }
  if ((decision.replyPlan.mustNotInsist
    || ['close_rejected', 'close_deferred', 'close_politely'].includes(decision.action))
    && INSISTENCE.test(draft)) {
    violations.push('insiste_tras_rechazo_o_pausa');
  }
  if (decision.execution.kind === 'book' && !decision.execution.authorized) {
    violations.push('reserva_sin_autorizacion');
  }
  if (decision.execution.kind === 'book' && !input.availabilityVerified) {
    violations.push('reserva_sin_disponibilidad_verificada');
  }
  if (['cancel', 'reschedule'].includes(decision.execution.kind)
    && !decision.execution.authorized) {
    violations.push('mutacion_sin_autorizacion');
  }
  // Precio en borrador solo si viene del catálogo consultado.
  const prices = draft.match(/\$\s?[\d,]+(?:\.\d{2})?/g) ?? [];
  for (const price of prices) {
    const normalized = price.replace(/\s/g, '');
    const allowed = (input.catalogPrices ?? [])
      .some((p) => p.replace(/\s/g, '').includes(normalized.replace('$', '')));
    if (!allowed) violations.push('precio_fuera_de_catalogo');
  }
  if (repetition.repeated
    && !['emergency_911'].includes(decision.action)) {
    violations.push('repeticion_semantica');
  }
  if (frame.emotion.label === 'confused'
    && decision.action !== 'explain_differently'
    && decision.action !== 'clarify') {
    violations.push('confusion_sin_reexplicar');
  }

  const repair = violations.includes('repeticion_semantica')
    ? 'Cambiar estrategia: reconocer lo ya dicho, acortar y avanzar o cerrar; no repetir oferta/pregunta.'
    : violations.length
      ? 'Reescribir cumpliendo la decisión: usted, una pregunta, sin insistir ni afirmar clínica/precio no verificado.'
      : null;

  return {
    approved: violations.length === 0,
    violations,
    repetition,
    fingerprint,
    repair,
  };
}
