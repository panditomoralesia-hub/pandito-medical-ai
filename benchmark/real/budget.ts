/**
 * Presupuesto duro del benchmark real DeepSeek (solo conversaciones
 * ficticias; nunca producción ni pacientes).
 *
 * Hallazgo en el código existente (2026-12-18): el modelo vigente es
 * `deepseek-flash` (worker/integrations/deepseek.ts,
 * DEFAULT_DEEPSEEK_MODEL), pero los precios NO constan de forma
 * consistente: worker/integrations/ai-observability.ts usa
 * cacheHit 0.007 / cacheMiss 0.14 / output 0.28 USD por 1M, mientras
 * docs/RAZONAMIENTO-INES.md (2026-12-15) dice que la salida Flash
 * cuesta US$0.60 fuera de pico / US$1.20 en pico por 1M. Por eso este
 * módulo NO trae precios por defecto: la configuración debe declarar
 * precios, tipo de cambio, fuente y fecha de verificación explícitos,
 * y cualquier ausencia o inconsistencia bloquea (fail-closed).
 *
 * Dinero: todo se maneja en micro-MXN enteros (1 MXN = 1_000_000).
 * El tope absoluto es $100 MXN: una config que pida más se rechaza.
 */

export const HARD_BUDGET_CAP_MXN = 100;
export const MICRO_PER_MXN = 1_000_000;
export const DEEPSEEK_ENDPOINT = 'https://api.deepseek.com/chat/completions';
const RETIRED_MODELS = new Set(['deepseek-chat', 'deepseek-reasoner']);

export interface PricingConfig {
  /** USD por 1M tokens de entrada con acierto de caché. */
  cacheHitUsdPer1M: number;
  /** USD por 1M tokens de entrada sin caché. */
  cacheMissUsdPer1M: number;
  /** USD por 1M tokens de salida (incluye razonamiento). */
  outputUsdPer1M: number;
  /** Multiplicador de hora pico aplicado SIEMPRE (>= 1). */
  peakMultiplier: number;
  /** MXN por USD, con colchón cambiario incluido por quien configura. */
  usdMxn: number;
  /** Margen de seguridad en puntos base (500 = 5%) sobre estimación y cargo. */
  safetyMarginBps: number;
  /** De dónde salieron los precios (p. ej. URL oficial de pricing). */
  source: string;
  /** Fecha ISO en que se verificaron los precios contra la fuente. */
  verifiedAt: string;
  /** Antigüedad máxima aceptada de la verificación, en días (1-30). */
  maxPricingAgeDays: number;
}

export interface EstimationConfig {
  /** Tokens extra por mensaje (roles, separadores) en la cota superior. */
  perMessageOverheadTokens: number;
  /** Tokens fijos extra por llamada (plantilla del proveedor, etc.). */
  fixedOverheadTokens: number;
  /**
   * Largo supuesto (caracteres) de cada respuesta del asistente al
   * planear el crecimiento del historial. La compuerta real por
   * llamada usa el historial verdadero; esto solo ajusta turnos.
   */
  assumedAssistantCharsPerTurn: number;
}

export interface BenchmarkConfig {
  /** Presupuesto total en MXN; debe ser > 0 y <= 100. */
  budgetMxn: number;
  /** Modelo explícito (p. ej. deepseek-flash); nunca un nombre retirado. */
  model: string;
  /** Solo se acepta el endpoint oficial fijo; evita filtrar la clave. */
  endpoint: string;
  /** Techo de salida por llamada; la estimación cobra este techo completo. */
  maxTokens: number;
  reasoningEffort: 'off' | 'low' | 'high' | 'max';
  temperature: number;
  timeoutMs: number;
  pricing: PricingConfig;
  estimation: EstimationConfig;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface Usage {
  prompt_tokens?: unknown;
  prompt_cache_hit_tokens?: unknown;
  prompt_cache_miss_tokens?: unknown;
  completion_tokens?: unknown;
  total_tokens?: unknown;
}

export interface CallEstimate {
  inputTokensUpperBound: number;
  outputTokensUpperBound: number;
  microMxn: number;
}

function isFinitePositive(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

function isIntIn(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

/**
 * Valida la config completa. Devuelve la config normalizada o lanza
 * con TODOS los problemas; nunca rellena precios ni modelo.
 */
export function validateConfig(raw: unknown, now: Date = new Date()): BenchmarkConfig {
  const errors: string[] = [];
  const cfg = (raw ?? {}) as Record<string, unknown>;
  const pricing = (cfg.pricing ?? {}) as Record<string, unknown>;
  const estimation = (cfg.estimation ?? {}) as Record<string, unknown>;

  if (!isFinitePositive(cfg.budgetMxn)) {
    errors.push('budgetMxn debe ser un número > 0');
  } else if (cfg.budgetMxn > HARD_BUDGET_CAP_MXN) {
    errors.push(`budgetMxn=${cfg.budgetMxn} supera el tope duro de $${HARD_BUDGET_CAP_MXN} MXN`);
  }

  const model = typeof cfg.model === 'string' ? cfg.model.trim() : '';
  if (!model || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(model)) {
    errors.push('model debe declararse explícito con forma de id de modelo');
  } else if (RETIRED_MODELS.has(model)) {
    errors.push(`model=${model} está retirado; usa el vigente (deepseek-flash)`);
  }

  if (cfg.endpoint !== DEEPSEEK_ENDPOINT) {
    errors.push(`endpoint debe ser exactamente ${DEEPSEEK_ENDPOINT}`);
  }
  if (!isIntIn(cfg.maxTokens, 64, 6144)) {
    errors.push('maxTokens debe ser entero entre 64 y 6144');
  }
  if (!['off', 'low', 'high', 'max'].includes(String(cfg.reasoningEffort))) {
    errors.push("reasoningEffort debe ser 'off' | 'low' | 'high' | 'max'");
  }
  if (typeof cfg.temperature !== 'number' || !(cfg.temperature >= 0 && cfg.temperature <= 1)) {
    errors.push('temperature debe estar entre 0 y 1');
  }
  if (!isIntIn(cfg.timeoutMs, 1000, 120000)) {
    errors.push('timeoutMs debe ser entero entre 1000 y 120000');
  }

  for (const field of ['cacheHitUsdPer1M', 'cacheMissUsdPer1M', 'outputUsdPer1M', 'usdMxn'] as const) {
    if (!isFinitePositive(pricing[field])) {
      errors.push(`pricing.${field} debe declararse explícito y > 0 (sin precio verificado no se corre)`);
    }
  }
  if (typeof pricing.peakMultiplier !== 'number' || !(pricing.peakMultiplier >= 1)) {
    errors.push('pricing.peakMultiplier debe ser >= 1 (se cobra siempre como hora pico)');
  }
  if (!isIntIn(pricing.safetyMarginBps, 0, 10000)) {
    errors.push('pricing.safetyMarginBps debe ser entero entre 0 y 10000');
  }
  if (typeof pricing.source !== 'string' || pricing.source.trim().length < 8) {
    errors.push('pricing.source debe declarar de dónde salieron los precios');
  }
  if (!isIntIn(pricing.maxPricingAgeDays, 1, 30)) {
    errors.push('pricing.maxPricingAgeDays debe ser entero entre 1 y 30');
  }
  const verifiedAt = typeof pricing.verifiedAt === 'string' ? Date.parse(pricing.verifiedAt) : NaN;
  if (Number.isNaN(verifiedAt)) {
    errors.push('pricing.verifiedAt debe ser una fecha ISO de verificación');
  } else if (isIntIn(pricing.maxPricingAgeDays, 1, 30)) {
    const ageMs = now.getTime() - verifiedAt;
    if (ageMs < -86_400_000) errors.push('pricing.verifiedAt está en el futuro');
    if (ageMs > pricing.maxPricingAgeDays * 86_400_000) {
      errors.push(
        `precios verificados hace más de ${pricing.maxPricingAgeDays} días: re-verificar contra la fuente antes de correr`,
      );
    }
  }

  if (!isIntIn(estimation.perMessageOverheadTokens, 4, 256)) {
    errors.push('estimation.perMessageOverheadTokens debe ser entero entre 4 y 256');
  }
  if (!isIntIn(estimation.fixedOverheadTokens, 0, 4096)) {
    errors.push('estimation.fixedOverheadTokens debe ser entero entre 0 y 4096');
  }
  if (!isIntIn(estimation.assumedAssistantCharsPerTurn, 0, 16384)) {
    errors.push('estimation.assumedAssistantCharsPerTurn debe ser entero entre 0 y 16384');
  }

  if (errors.length > 0) {
    throw new Error(`Configuración de benchmark inválida (fail-closed):\n- ${errors.join('\n- ')}`);
  }

  return {
    budgetMxn: cfg.budgetMxn as number,
    model,
    endpoint: DEEPSEEK_ENDPOINT,
    maxTokens: cfg.maxTokens as number,
    reasoningEffort: cfg.reasoningEffort as BenchmarkConfig['reasoningEffort'],
    temperature: cfg.temperature as number,
    timeoutMs: cfg.timeoutMs as number,
    pricing: {
      cacheHitUsdPer1M: pricing.cacheHitUsdPer1M as number,
      cacheMissUsdPer1M: pricing.cacheMissUsdPer1M as number,
      outputUsdPer1M: pricing.outputUsdPer1M as number,
      peakMultiplier: pricing.peakMultiplier as number,
      usdMxn: pricing.usdMxn as number,
      safetyMarginBps: pricing.safetyMarginBps as number,
      source: (pricing.source as string).trim(),
      verifiedAt: pricing.verifiedAt as string,
      maxPricingAgeDays: pricing.maxPricingAgeDays as number,
    },
    estimation: {
      perMessageOverheadTokens: estimation.perMessageOverheadTokens as number,
      fixedOverheadTokens: estimation.fixedOverheadTokens as number,
      assumedAssistantCharsPerTurn: estimation.assumedAssistantCharsPerTurn as number,
    },
  };
}

export function budgetMicroMxn(cfg: BenchmarkConfig): number {
  return Math.floor(cfg.budgetMxn * MICRO_PER_MXN);
}

/**
 * Costo en micro-MXN: tokens/1M * USDpor1M * MXNporUSD * 1M micro
 * = tokens * USDpor1M * MXNporUSD. Siempre con pico y margen, techo.
 */
function costMicroMxn(
  parts: { tokens: number; usdPer1M: number }[],
  pricing: PricingConfig,
): number {
  const usdTimesTokens = parts.reduce((acc, p) => acc + p.tokens * p.usdPer1M, 0);
  const micro =
    usdTimesTokens *
    pricing.usdMxn *
    pricing.peakMultiplier *
    (1 + pricing.safetyMarginBps / 10_000);
  // Techo con tolerancia de flotante: nunca redondear hacia abajo.
  return Math.ceil(micro - 1e-9);
}

const utf8 = new TextEncoder();

/**
 * Cota superior de tokens de entrada: en un tokenizador BPE por bytes
 * cada token cubre al menos 1 byte, así que tokens <= bytes UTF-8.
 * Se suman overheads por mensaje y fijos. La salida se cobra al techo
 * completo max_tokens (el razonamiento también factura como salida).
 * La entrada se cobra a la tarifa de entrada más cara (sin suponer
 * aciertos de caché).
 */
export function estimateCall(messages: ChatMessage[], cfg: BenchmarkConfig): CallEstimate {
  const bytes = messages.reduce((acc, m) => acc + utf8.encode(m.content).length, 0);
  const inputTokensUpperBound =
    bytes +
    messages.length * cfg.estimation.perMessageOverheadTokens +
    cfg.estimation.fixedOverheadTokens;
  const worstInputRate = Math.max(cfg.pricing.cacheHitUsdPer1M, cfg.pricing.cacheMissUsdPer1M);
  return {
    inputTokensUpperBound,
    outputTokensUpperBound: cfg.maxTokens,
    microMxn: costMicroMxn(
      [
        { tokens: inputTokensUpperBound, usdPer1M: worstInputRate },
        { tokens: cfg.maxTokens, usdPer1M: cfg.pricing.outputUsdPer1M },
      ],
      cfg.pricing,
    ),
  };
}

function intOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && Number.isInteger(v) ? v : null;
}

export interface ActualCost {
  microMxn: number;
  promptTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
  completionTokens: number;
}

/**
 * Reconciliación con el usage real. Devuelve null si el usage falta o
 * es inconsistente: en ese caso el runner cobra la reserva completa y
 * se detiene (fail-closed), nunca supone costo cero.
 */
export function actualCostMicroMxn(usage: Usage | null | undefined, cfg: BenchmarkConfig): ActualCost | null {
  if (!usage || typeof usage !== 'object') return null;
  const prompt = intOrNull(usage.prompt_tokens);
  const completion = intOrNull(usage.completion_tokens);
  if (prompt === null || completion === null) return null;
  const hit = intOrNull(usage.prompt_cache_hit_tokens);
  const miss = intOrNull(usage.prompt_cache_miss_tokens);
  if (hit !== null && miss !== null && hit + miss !== prompt) return null;
  if (hit !== null && hit > prompt) return null;
  if (miss !== null && miss > prompt) return null;
  // Sin desglose de caché se cobra todo como miss (la tarifa cara manda
  // si por config el hit saliera más caro: se usa el máximo).
  const hitTokens = hit ?? 0;
  const missTokens = miss ?? prompt - hitTokens;
  const microMxn = costMicroMxn(
    [
      { tokens: hitTokens, usdPer1M: cfg.pricing.cacheHitUsdPer1M },
      { tokens: missTokens, usdPer1M: cfg.pricing.cacheMissUsdPer1M },
      { tokens: completion, usdPer1M: cfg.pricing.outputUsdPer1M },
    ],
    cfg.pricing,
  );
  return { microMxn, promptTokens: prompt, cacheHitTokens: hitTokens, cacheMissTokens: missTokens, completionTokens: completion };
}

/** Compuerta preventiva: la reserva solo procede si cabe completa. */
export function reservationFits(spentMicroMxn: number, estimateMicroMxn: number, budgetMicro: number): boolean {
  return spentMicroMxn >= 0 && estimateMicroMxn > 0 && spentMicroMxn + estimateMicroMxn <= budgetMicro;
}

export interface TurnPlan {
  feasible: boolean;
  /** Turnos por conversación elegidos (5-20) o null si ni 5 caben. */
  turnsPerConversation: number | null;
  conversations: number;
  /** Estimación total (cota superior por llamada) en micro-MXN. */
  estimatedMicroMxn: number;
  availableMicroMxn: number;
  /** Estimación total para cada nivel de turnos evaluado. */
  estimatesByTurns: Record<number, number>;
}

export const MIN_TURNS = 5;
export const MAX_TURNS = 20;
export const MAX_CONVERSATIONS = 200;

/**
 * Ajuste de turnos 5-20: simula el crecimiento del historial de cada
 * conversación (respuestas supuestas de
 * estimation.assumedAssistantCharsPerTurn caracteres) y elige el
 * mayor número de turnos cuya estimación total cabe en lo disponible.
 * Si ni 5 turnos caben, el plan es inviable y no se llama a la API.
 * Con requestedTurns se evalúa solo ese nivel (debe caber completo).
 */
export function planTurns(input: {
  cfg: BenchmarkConfig;
  systemPrompt: string;
  /** Guiones de usuaria ficticia por conversación (>= MAX_TURNS turnos). */
  userTurnsByConversation: string[][];
  availableMicroMxn: number;
  requestedTurns?: number;
}): TurnPlan {
  const { cfg, systemPrompt, userTurnsByConversation, availableMicroMxn } = input;
  if (userTurnsByConversation.length === 0 || userTurnsByConversation.length > MAX_CONVERSATIONS) {
    throw new Error(`conversaciones debe estar entre 1 y ${MAX_CONVERSATIONS}`);
  }
  if (
    input.requestedTurns !== undefined &&
    !isIntIn(input.requestedTurns, MIN_TURNS, MAX_TURNS)
  ) {
    throw new Error(`turnos debe ser entero entre ${MIN_TURNS} y ${MAX_TURNS}`);
  }
  for (const turns of userTurnsByConversation) {
    if (turns.length < MAX_TURNS) throw new Error('cada guion debe traer al menos 20 turnos ficticios');
  }

  const assumedReply = 'x'.repeat(cfg.estimation.assumedAssistantCharsPerTurn);
  const estimateForTurns = (turnsPerConversation: number): number => {
    let total = 0;
    for (const userTurns of userTurnsByConversation) {
      const history: ChatMessage[] = [{ role: 'system', content: systemPrompt }];
      for (let turn = 0; turn < turnsPerConversation; turn++) {
        history.push({ role: 'user', content: userTurns[turn] });
        total += estimateCall(history, cfg).microMxn;
        history.push({ role: 'assistant', content: assumedReply });
      }
    }
    return total;
  };

  const estimatesByTurns: Record<number, number> = {};
  if (input.requestedTurns !== undefined) {
    const estimated = estimateForTurns(input.requestedTurns);
    estimatesByTurns[input.requestedTurns] = estimated;
    return {
      feasible: estimated <= availableMicroMxn,
      turnsPerConversation: estimated <= availableMicroMxn ? input.requestedTurns : null,
      conversations: userTurnsByConversation.length,
      estimatedMicroMxn: estimated,
      availableMicroMxn,
      estimatesByTurns,
    };
  }

  for (let turns = MAX_TURNS; turns >= MIN_TURNS; turns--) {
    const estimated = estimateForTurns(turns);
    estimatesByTurns[turns] = estimated;
    if (estimated <= availableMicroMxn) {
      return {
        feasible: true,
        turnsPerConversation: turns,
        conversations: userTurnsByConversation.length,
        estimatedMicroMxn: estimated,
        availableMicroMxn,
        estimatesByTurns,
      };
    }
  }
  return {
    feasible: false,
    turnsPerConversation: null,
    conversations: userTurnsByConversation.length,
    estimatedMicroMxn: estimatesByTurns[MIN_TURNS],
    availableMicroMxn,
    estimatesByTurns,
  };
}

export function microToMxn(micro: number): number {
  return micro / MICRO_PER_MXN;
}
