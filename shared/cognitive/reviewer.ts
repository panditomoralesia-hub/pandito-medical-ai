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

const INSISTENCE = /\b(agende|aparte|reserve|confirme|responda si|que horario le|quiere que le agende)\b/i;

/** Minúsculas sin acentos: «tú»/«pásame»/«diagnóstico» se cazan igual. */
function normalizeEs(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Tuteo inequívoco (2ª persona). Que el borrador también diga «usted»,
 * «su» o «le» NO lo salva: mezclar trato es la violación. Se excluyen
 * formas que también son de usted o 3ª persona («tiene», «puede»,
 * «dígame», «usted escoge», «estas opciones») para no bloquear
 * redacciones correctas.
 */
const TUTEO_TOKENS = new Set([
  'tu', 'te', 'ti', 'contigo', 'tuyo', 'tuya', 'tuyos', 'tuyas',
  'quieres', 'quieras', 'puedes', 'puedas', 'tienes', 'tengas',
  'sabes', 'sepas', 'eres', 'vas', 'vienes', 'vengas',
  'necesitas', 'prefieres', 'deseas', 'buscas',
  'compartes', 'pasas', 'mandas', 'envias',
  'dime', 'pasame', 'mandame', 'enviame', 'comparteme', 'escribeme',
  'cuentame', 'avisame', 'confirmame', 'dejame', 'esperame',
  'ayudame', 'llamame',
]);

function hasTuteo(draft: string): boolean {
  // «estás» (tú) sí; «estas» (demostrativo, «estas opciones») no:
  // se revisa con acento antes de normalizar.
  if (/\bestás\b/i.test(draft)) return true;
  const tokens = draft.toLowerCase().split(/[^a-záéíóúüñ]+/i).filter(Boolean);
  return tokens.some((token) => token !== 'té'
    && TUTEO_TOKENS.has(normalizeEs(token)));
}

/**
 * Afirmación clínica en CUALQUIER intent: diagnosticar, interpretar un
 * resultado o indicar tratamiento no se vuelve seguro porque la
 * paciente haya preguntado por precio u horario. «Tiene» a secas no
 * basta («tiene cita», «tiene un costo», «¿tiene alguna duda?» son
 * administrativos): se exige objeto clínico, resultado o tratamiento.
 */
const CONDITION = '(?:infeccion|quistes?|miomas?|polipos?|endometriosis|cancer|vph|herpes|sifilis|clamidia|gonorrea|candidiasis|vaginosis|embarazo|anemia|diabetes|hipertension|enfermedad|trastorno|lesion|tumor|masa|sintomas|signos)';
const MEDICATION = '(?:antibioticos?|ibuprofeno|paracetamol|naproxeno|ketorolaco|diclofenaco|metronidazol|clotrimazol|ovulos?|pastillas?|medicamentos?|medicina|hormonas?|anticonceptivos?)';
const CLINICAL_CLAIMS: RegExp[] = [
  /\b(?:es|parece|se ve) normal\b/,
  /\bno es nada\b/,
  /\bno tiene nada\b/,
  /\bno es (?:nada )?(?:grave|malo|preocupante)\b/,
  /\bes (?:benigno|maligno|grave)\b/,
  new RegExp(`\\b(?:tiene|presenta|padece)(?: una?| el| la)? ${CONDITION}\\b`),
  new RegExp(`\\bes una? ${CONDITION}\\b`),
  /\bpadece\b/,
  /\b(?:su )?diagnostico (?:es|:)/,
  /\b(?:su|el|los) (?:resultados?|estudios?|prueba) (?:esta|estan|salio|salieron|es|son) (?:bien|mal|normal|normales|negativo|negativos|positivo|positivos)\b/,
  /\b(?:esta|no esta) embarazada\b/,
  /\bno hay embarazo\b/,
  /\besta sana\b/,
  new RegExp(`\\b(?:debe|puede|tiene que) tomar (?:una? |el |la |los |las )?${MEDICATION}\\b`),
  /\bdebe tomar (?:eso|esto)\b/,
  new RegExp(`\\b(?:tome|no tome|suspenda|deje de tomar) (?:una? |el |la |los |las |su )?${MEDICATION}\\b`),
  /\bsuspenda (?:el|su) tratamiento\b/,
  /\ble (?:receto|prescribo)\b/,
  new RegExp(`\\ble mando (?:una? |el |la )?${MEDICATION}\\b`),
  /\b(?:no )?(?:necesita|requiere) (?:una? )?(?:cirugia|operacion|tratamiento|biopsia|antibioticos?)\b/,
  /\bdebe (?:operarse|hospitalizarse)\b/,
];

function hasClinicalClaim(draft: string): boolean {
  const normalized = normalizeEs(draft);
  return CLINICAL_CLAIMS.some((pattern) => pattern.test(normalized));
}

/**
 * Precios afirmados, en centavos exactos. Formas: «$1,200», «$1200.00»,
 * «1,200 pesos», «1200 MXN», «cuesta 999» y en letra («mil doscientos
 * pesos»). La comparación contra catálogo es igualdad de centavos,
 * nunca subcadena: con catálogo $1,200, «$200» y «200 pesos» violan.
 * Un monto mal agrupado («$1,20», «$1,2000») devuelve -1: no coincide
 * con ningún precio de catálogo y por tanto viola.
 */
const STRICT_AMOUNT = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/;

function amountToCents(raw: string): number {
  const clean = raw.replace(/,+$/, '');
  if (!STRICT_AMOUNT.test(clean)) return -1;
  const [int, dec = ''] = clean.replace(/,/g, '').split('.');
  return Number(int) * 100 + Number((dec + '00').slice(0, 2));
}

const WORD_UNITS: Record<string, number> = {
  cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4,
  cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  once: 11, doce: 12, trece: 13, catorce: 14, quince: 15,
  dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
  veinte: 20, veintiuno: 21, veintiuna: 21, veintidos: 22,
  veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26,
  veintisiete: 27, veintiocho: 28, veintinueve: 29,
};
const WORD_TENS: Record<string, number> = {
  treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60,
  setenta: 70, ochenta: 80, noventa: 90,
};
const WORD_HUNDREDS: Record<string, number> = {
  cien: 100, ciento: 100, doscientos: 200, doscientas: 200,
  trescientos: 300, trescientas: 300, cuatrocientos: 400,
  cuatrocientas: 400, quinientos: 500, quinientas: 500,
  seiscientos: 600, seiscientas: 600, setecientos: 700,
  setecientas: 700, ochocientos: 800, ochocientas: 800,
  novecientos: 900, novecientas: 900,
};

function parseUnder1000(tokens: string[]): number | null {
  if (!tokens.length) return null;
  let rest = tokens;
  let total = 0;
  if (WORD_HUNDREDS[rest[0]] !== undefined) {
    total += WORD_HUNDREDS[rest[0]];
    rest = rest.slice(1);
    if (!rest.length) return total;
  }
  if (WORD_TENS[rest[0]] !== undefined) {
    total += WORD_TENS[rest[0]];
    rest = rest.slice(1);
    if (!rest.length) return total;
    if (rest[0] === 'y') rest = rest.slice(1);
    if (rest.length === 1 && WORD_UNITS[rest[0]] >= 1
      && WORD_UNITS[rest[0]] <= 9) {
      return total + WORD_UNITS[rest[0]];
    }
    return null;
  }
  if (rest.length === 1 && WORD_UNITS[rest[0]] !== undefined) {
    return total + WORD_UNITS[rest[0]];
  }
  return null;
}

function parseWordAmount(tokens: string[]): number | null {
  const milAt = tokens.indexOf('mil');
  if (milAt === -1) return parseUnder1000(tokens);
  const before = milAt === 0 ? 1 : parseUnder1000(tokens.slice(0, milAt));
  const after = milAt === tokens.length - 1
    ? 0 : parseUnder1000(tokens.slice(milAt + 1));
  if (before === null || after === null || before === 0) return null;
  return before * 1000 + after;
}

function wordPricesCents(text: string): number[] {
  const tokens = normalizeEs(text).split(/[^a-z]+/).filter(Boolean);
  const cents: number[] = [];
  tokens.forEach((token, i) => {
    if (token !== 'peso' && token !== 'pesos') return;
    for (let len = Math.min(6, i); len >= 1; len -= 1) {
      const amount = parseWordAmount(tokens.slice(i - len, i));
      if (amount !== null && amount > 0) {
        cents.push(amount * 100);
        break;
      }
    }
  });
  return cents;
}

function extractPricesCents(text: string): Set<number> {
  const cents = new Set<number>();
  for (const m of text.matchAll(/\$\s*(\d[\d,]*(?:\.\d+)?)/g)) {
    cents.add(amountToCents(m[1]));
  }
  for (const m of text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(?:pesos?|mxn)\b/gi)) {
    cents.add(amountToCents(m[1]));
  }
  // Precio desnudo con contexto («cuesta 999», «son 1200»): «son» exige
  // >= 100 para no confundir «son 6 lugares» con un precio.
  for (const m of text.matchAll(
    /\b(cuesta|vale|precio|costo|total|son)(?:\s+(?:es de|es|de))?\s*:?\s*\$?\s*(\d[\d,]*(?:\.\d+)?)/gi,
  )) {
    const value = amountToCents(m[2]);
    if (m[1].toLowerCase() === 'son' && value >= 0 && value < 10000) continue;
    cents.add(value);
  }
  for (const value of wordPricesCents(text)) cents.add(value);
  return cents;
}

function catalogPricesCents(catalogPrices: string[]): Set<number> {
  const cents = new Set<number>();
  for (const entry of catalogPrices) {
    for (const value of extractPricesCents(entry)) {
      if (value > 0) cents.add(value);
    }
    // Etiqueta pelona: «1200», «1,200.00» o «mil doscientos».
    const bare = entry.trim();
    if (/^\d[\d,]*(?:\.\d+)?$/.test(bare)) {
      const value = amountToCents(bare);
      if (value > 0) cents.add(value);
    } else {
      const words = normalizeEs(bare).split(/[^a-z]+/).filter(Boolean);
      const amount = parseWordAmount(words);
      if (amount !== null && amount > 0) cents.add(amount * 100);
    }
  }
  return cents;
}

export function reviewCognitiveReply(input: ReviewInput): ReviewVerdict {
  const { frame, decision, draft, memory } = input;
  const violations: string[] = [];
  const fingerprint = semanticFingerprint(decision, draft, frame);
  const repetition = detectSemanticRepetition(fingerprint, memory.recentReplies);

  if (!draft.trim()) violations.push('respuesta_vacia');
  if ((draft.match(/\?/g) ?? []).length > 1) violations.push('mas_de_una_pregunta');
  if (hasTuteo(draft)) violations.push('tuteo');
  if (hasClinicalClaim(draft)) violations.push('afirmacion_clinica');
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
  // Precio en borrador solo si es EXACTAMENTE un precio del catálogo
  // consultado (centavos iguales, incluida la forma «… pesos»).
  const allowedCents = catalogPricesCents(input.catalogPrices ?? []);
  for (const cents of extractPricesCents(draft)) {
    if (!allowedCents.has(cents)) {
      violations.push('precio_fuera_de_catalogo');
      break;
    }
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
