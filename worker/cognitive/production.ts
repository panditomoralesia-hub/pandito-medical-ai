/**
 * Integración de producción de Inés 2.0 (motor cognitivo).
 *
 * Adaptador entre el orquestador cognitivo (interpretar -> decidir
 * XState -> ejecutar -> redactar -> revisar) y los servicios que ya
 * mandan en producción: executeTool (catálogo/disponibilidad/reserva/
 * cancelación/reagendado/transferencia con sus guardas de identidad,
 * correo obligatorio, consentimiento verificado en servidor, CAS e
 * idempotencia), loadAiSettings, el intake durable y el hold temporal.
 *
 * Las dependencias de deepseek.ts entran inyectadas desde el hook de
 * runAssistant: este módulo no importa deepseek.ts en runtime (solo
 * tipos), así no hay ciclo de imports y el hook queda mínimo.
 *
 * Modos (env INES_COGNITIVE_MODE, ver types.ts):
 * - off (default y cualquier valor no reconocido): no se llama nada;
 *   runAssistant sigue legacy tal cual.
 * - shadow: interpreta/decide/revisa y guarda memoria cognitiva, pero
 *   NO ejecuta mutaciones ni responde; la respuesta visible es legacy.
 *   La única lectura es el catálogo real (get_services, solo lectura)
 *   que el orquestador consulta antes de decidir. loadFacts usa el
 *   mismo collectedWithKnownPatient que legacy corre en ese turno, así
 *   que el intake se persiste igual que sin shadow, ni una vez más.
 * - on: responde el motor cognitivo; si el intérprete devuelve null
 *   (sin clave, tope diario, error del modelo o JSON inválido) se
 *   devuelve null y runAssistant cae a legacy.
 *
 * Los guardrails actuales de emergencia/clínico/results/humano/
 * llegada/rechazo corren ANTES del hook en runAssistant y mandan sobre
 * este motor en cualquier modo. Aquí además se respeta el fail-closed
 * de siempre: demo o señales contradictorias, IA apagada en
 * ai-settings, clave inválida o sin conversación = null (legacy).
 */
import { APPOINTMENT_HOLD_MARKER_PREFIX } from '../booking/appointments';
import { localDateOf, zonedTimeToUtc } from '../booking/availability';
import {
  applyBookingIntakeEvent,
  loadBookingIntake,
  saveBookingIntake,
} from '../integrations/booking-intake';
import type {
  AiSettings,
  BookingCollectedState,
  BookingFlowState,
  MessengerHoldOutcome,
  ToolContext,
} from '../integrations/deepseek';
import {
  errorName,
  hasContradictoryDemoSignals,
  isDemo,
  tenantTimezone,
  type IntegrationEnv,
} from '../integrations/types';
import type {
  CognitiveDecision,
  CognitiveFacts,
  CognitiveMemory,
  OfferedSlotRef,
  SemanticFrame,
} from '../../shared/cognitive/schema';
import { createDeepSeekInterpreter } from './interpreter';
import { runCognitiveTurn } from './orchestrator';
import { createD1CognitiveStore } from './store';
import type { CatalogService, ExecutionOutcome } from './writer';

export type InesCognitiveMode = 'off' | 'shadow' | 'on';

/**
 * Modo efectivo: solo los strings exactos 'shadow'/'on' (trim, sin
 * importar mayúsculas) encienden algo. Ausente, booleano, número o
 * cualquier otro valor = off: una var mal copiada nunca activa el
 * motor cognitivo sobre pacientes reales.
 */
export function resolveInesCognitiveMode(
  env: IntegrationEnv | null | undefined,
): InesCognitiveMode {
  const raw = env?.INES_COGNITIVE_MODE;
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return value === 'shadow' || value === 'on' ? value : 'off';
}

/** Servicios existentes de deepseek.ts, inyectados por el hook. */
export interface CognitiveProductionDeps {
  executeTool: (
    env: IntegrationEnv,
    ctx: ToolContext,
    name: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>;
  loadAiSettings: (
    env: IntegrationEnv,
    tenantId: string,
  ) => Promise<AiSettings | null>;
  /**
   * collectedWithKnownPatient de legacy: extrae y persiste el intake
   * durable del turno (nombre/teléfono/correo/cobertura/visita/horario)
   * sin devolver valores al modelo; aquí solo se leen booleanos,
   * categorías y el horario ya guardado.
   */
  collectCollected: () => Promise<BookingCollectedState | null>;
  /** Reserva una llamada contra el tope diario DeepSeek del tenant. */
  reserveCall: () => Promise<boolean>;
  /** Modelo efectivo (resolveDeepSeekModel: sin nombres retirados). */
  resolveModel: (env: IntegrationEnv) => string;
  /** Redacción legacy (sanitizeTextForDeepSeek) antes del intérprete. */
  sanitizeText?: (text: string) => string;
  /** Respuesta administrativa determinista legacy, si aplica. */
  adminAnswer?: (frame: SemanticFrame) => string | undefined;
  /** Hold temporal legacy; solo se invoca en modo on. */
  ensureHold?: (
    flow: BookingFlowState,
    collected: BookingCollectedState | null,
  ) => Promise<MessengerHoldOutcome>;
  /** Cola humana sin pausar (resultados/clínico/llegada en camino). */
  queueHuman?: () => Promise<boolean>;
}

export interface CognitiveProductionResult {
  /** true solo en modo on con respuesta cognitiva lista para enviar. */
  handled: boolean;
  reply: string | null;
  toolsUsed: string[];
  transferredToHuman: boolean;
  needsHumanQueue: boolean;
  /** Motivo interno (shadow_only, cognitive_reply, ...), sin PII. */
  reason: string;
  decisionAction: string | null;
  /** Violaciones del revisor que bloquearon el borrador, si hubo. */
  reviewViolations?: string[];
}

const BOOKING_INTENTS = new Set([
  'book', 'provide_data', 'choose_slot', 'confirm',
]);

/**
 * Acciones tras las que la memoria cognitiva quedó deliberadamente
 * sin horario (cambio de servicio/horario, rechazo, cancelar/
 * reagendar): el intake durable NO puede resucitar el horario viejo
 * en el turno siguiente. Fuera de estas acciones (captura de datos,
 * confirmación, información) el intake sí es continuidad legítima
 * cuando la memoria aún no trae horario (p. ej. elección legacy).
 */
const SLOTLESS_PENDING_ACTIONS = new Set([
  'ask_service',
  'ask_date',
  'offer_slots',
  'ask_reschedule_slot',
  'ask_reschedule_target',
  'ask_reschedule_confirmation',
  'ask_cancel_target',
  'ask_cancel_confirmation',
  'close_rejected',
  'close_deferred',
]);

/** ISO normalizado o undefined si no es un instante válido. */
function normalizeSlotStartAt(
  value: string | null | undefined,
): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/**
 * Horario del intake durable como instante exacto, o undefined si el
 * intake no trae fecha+hora válidas. La privacidad del intake solo
 * vale para ESTE instante, nunca para otro horario de la memoria.
 */
function intakeSlotStartAt(
  collected: BookingCollectedState | null,
  timeZone: string,
): string | undefined {
  if (!collected?.slotDate || !collected?.slotTime) return undefined;
  try {
    return zonedTimeToUtc(
      collected.slotDate,
      collected.slotTime,
      timeZone,
    ).toISOString();
  } catch {
    return undefined;
  }
}

/** Horario ofrecido que la paciente eligió este turno, si se resuelve. */
function findOfferedSlotChoice(
  frame: SemanticFrame,
  offeredSlots: OfferedSlotRef[],
): OfferedSlotRef | undefined {
  const ref = frame.entities.slotReference;
  if (ref === 'first') return offeredSlots[0];
  if (ref === 'last') return offeredSlots[offeredSlots.length - 1];
  if (ref === 'ordinal' && frame.entities.slotOrdinal) {
    return offeredSlots[frame.entities.slotOrdinal - 1];
  }
  const timeText = frame.entities.timeText ?? '';
  const timeMatch = timeText.match(/(\d{1,2}):(\d{2})/);
  if (timeMatch) {
    const wanted = `${Number(timeMatch[1])}:${timeMatch[2]}`;
    const byTime = offeredSlots.find((slot) => {
      const labelTime = slot.label.match(/(\d{1,2}):(\d{2})/);
      return labelTime
        && `${Number(labelTime[1])}:${labelTime[2]}` === wanted;
    });
    if (byTime) return byTime;
  }
  if (timeText) {
    const wanted = normalizeText(timeText);
    return offeredSlots.find((slot) =>
      normalizeText(slot.label).includes(wanted));
  }
  return undefined;
}

/** ¿La consulta de servicio nombra el servicio ya resuelto? */
function serviceQueryMatchesCurrent(
  query: string,
  serviceName: string | undefined,
): boolean {
  if (!serviceName) return false;
  const wanted = normalizeText(query).trim();
  const current = normalizeText(serviceName).trim();
  if (!wanted || !current) return false;
  if (wanted === current || current.includes(wanted)
    || wanted.includes(current)) return true;
  const wantedTokens = wanted.split(/\s+/).filter((t) => t.length >= 3);
  const currentTokens = new Set(current.split(/\s+/));
  return wantedTokens.length > 0
    && wantedTokens.every((token) => currentTokens.has(token));
}

interface SlotChangeSignal {
  /**
   * El horario anterior ya no es el elegido (eligió otro, eligió uno
   * fuera de la oferta o corrigió el día): loadFacts no lo carga ni
   * le pone privacidad/hold; el orquestador asienta el nuevo o
   * limpia, igual que resolveChosenSlot.
   */
  invalidated: boolean;
  /**
   * Pidió otro servicio (o uno aún sin resolver) en un turno de
   * agenda: el catálogo del orquestador decide si el horario sigue
   * valiendo, pero mientras tanto la privacidad/hold del servicio
   * anterior no se re-ligan a este turno.
   */
  serviceChangePending: boolean;
}

function slotChangeSignal(
  frame: SemanticFrame | null,
  memory: CognitiveMemory,
  candidateSlotStartAt: string | undefined,
): SlotChangeSignal {
  const none: SlotChangeSignal = {
    invalidated: false,
    serviceChangePending: false,
  };
  if (!frame || !candidateSlotStartAt) return none;
  const booking = BOOKING_INTENTS.has(frame.primaryIntent);
  const slotIntent = booking || frame.primaryIntent === 'reschedule';
  const correction = frame.changeOfMind || frame.speechAct === 'correction';
  const serviceQuery = frame.entities.serviceQuery ?? '';
  const serviceChangePending = Boolean(serviceQuery)
    && (booking || correction)
    && !serviceQueryMatchesCurrent(serviceQuery, memory.facts.serviceName);
  if (!slotIntent) return { invalidated: false, serviceChangePending };

  const explicitChoice = [
    'first', 'last', 'ordinal', 'exact_time', 'date_time',
  ].includes(frame.entities.slotReference)
    || Boolean(frame.entities.timeText);
  if (!explicitChoice) {
    return {
      invalidated: correction && Boolean(frame.entities.dateText),
      serviceChangePending,
    };
  }
  const chosen = findOfferedSlotChoice(frame, memory.offeredSlots);
  if (!chosen) {
    return {
      invalidated: correction
        || frame.primaryIntent === 'choose_slot'
        || frame.primaryIntent === 'reschedule',
      serviceChangePending,
    };
  }
  return {
    invalidated: normalizeSlotStartAt(chosen.startAt) !== candidateSlotStartAt,
    serviceChangePending,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function addDaysIso(dateIso: string, days: number): string {
  const date = new Date(`${dateIso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function slotLabelEs(startAt: string, timeZone: string): string {
  const date = new Date(startAt);
  const day = new Intl.DateTimeFormat('es-MX', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(date);
  const time = new Intl.DateTimeFormat('es-MX', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
  return `${day} a las ${time}`;
}

/** Fecha local YYYY-MM-DD y hora local HH:MM de un startAt ISO. */
function localSlotParts(
  startAt: string,
  timeZone: string,
): { date: string; time: string } | null {
  const date = new Date(startAt);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const hour = parts.find((p) => p.type === 'hour')?.value ?? '';
  const minute = parts.find((p) => p.type === 'minute')?.value ?? '';
  if (!hour || !minute) return null;
  return { date: localDateOf(date, timeZone), time: `${hour}:${minute}` };
}

const WEEKDAY_INDEX: Record<string, number> = {
  domingo: 0,
  lunes: 1,
  martes: 2,
  miercoles: 3,
  jueves: 4,
  viernes: 5,
  sabado: 6,
};
const MONTH_INDEX: Record<string, number> = {
  enero: 0,
  febrero: 1,
  marzo: 2,
  abril: 3,
  mayo: 4,
  junio: 5,
  julio: 6,
  agosto: 7,
  septiembre: 8,
  setiembre: 8,
  octubre: 9,
  noviembre: 10,
  diciembre: 11,
};

/**
 * Fecha pedida en el marco semántico -> YYYY-MM-DD local. El intérprete
 * solo entrega el texto («viernes», «19 de diciembre», «mañana»); el
 * calendario lo resuelve el servidor, nunca el modelo. null = sin fecha
 * clara (el puerto de disponibilidad busca el próximo día con lugares).
 */
function resolveRequestedDate(
  frame: SemanticFrame,
  facts: CognitiveFacts,
  timeZone: string,
): string | null {
  const today = localDateOf(new Date(), timeZone);
  const rawText = normalizeText(frame.entities.dateText ?? '');
  if (rawText) {
    const iso = rawText.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
    if (/\bpasado manana\b/.test(rawText)) return addDaysIso(today, 2);
    if (/\b(?:la\s+)?manana\s+siguiente\b/.test(rawText)
      || /\bdia\s+siguiente\b/.test(rawText)) {
      return addDaysIso(today, 1);
    }
    if (/\besta manana\b/.test(rawText)) return today;
    // «en/por/de la mañana» es franja del día, no el día siguiente:
    // se retira esa frase antes de buscar un «mañana» suelto. Así,
    // «viernes en la mañana» resuelve el viernes y «mañana en la
    // mañana» conserva el primer «mañana» como día siguiente.
    const text = rawText
      .replace(
        /\b(?:en|por|a|durante)\s+(?:la|las|una)\s+mananas?\b/g,
        ' ',
      )
      .replace(/\bde\s+la\s+manana\b/g, ' ')
      .replace(/\b(?:la|una|esa)\s+mananas?\b/g, ' ');
    if (/\bmanana\b/.test(text)) return addDaysIso(today, 1);
    if (/\bhoy\b/.test(text)) return today;
    const dayMonth = text.match(
      /\b(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s+de\s+(\d{4}))?\b/,
    );
    if (dayMonth) {
      const day = Number(dayMonth[1]);
      const month = MONTH_INDEX[dayMonth[2]];
      const year = dayMonth[3]
        ? Number(dayMonth[3])
        : Number(today.slice(0, 4));
      let candidate = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (!dayMonth[3] && candidate < today) {
        candidate = `${year + 1}-${candidate.slice(5)}`;
      }
      return candidate;
    }
    const weekdayMatch = text.match(
      /\b(domingo|lunes|martes|miercoles|jueves|viernes|sabado)\b(?:\s+(\d{1,2}))?/,
    );
    if (weekdayMatch) {
      const wantedWeekday = WEEKDAY_INDEX[weekdayMatch[1]];
      const wantedDay = weekdayMatch[2] ? Number(weekdayMatch[2]) : null;
      for (let offset = 0; offset < 62; offset += 1) {
        const candidate = addDaysIso(today, offset);
        const weekday = new Date(`${candidate}T00:00:00Z`).getUTCDay();
        if (weekday !== wantedWeekday) continue;
        if (wantedDay !== null && Number(candidate.slice(8, 10)) !== wantedDay) {
          continue;
        }
        return candidate;
      }
    }
    const bareDay = text.match(/\b(?:el|dia)\s+(\d{1,2})\b/);
    if (bareDay) {
      const wantedDay = Number(bareDay[1]);
      for (let offset = 0; offset < 62; offset += 1) {
        const candidate = addDaysIso(today, offset);
        if (Number(candidate.slice(8, 10)) === wantedDay) return candidate;
      }
    }
  }
  if (facts.slotStartAt) {
    const parts = localSlotParts(facts.slotStartAt, timeZone);
    if (parts && parts.date >= today) return parts.date;
  }
  return null;
}

/**
 * Un turno solo es inequívoco para normalizar si trae una sola
 * intención y ninguna señal de ambigüedad. Cualquier intención
 * secundaria (precio, rechazo, posponer, humano, otro servicio…)
 * puede cambiar el objeto del «sí»; ante eso se repregunta, no se
 * sube el consentimiento. El umbral de confianza es el mismo que la
 * máquina usa para pedir aclaración.
 */
function isUnambiguousSingleIntent(frame: SemanticFrame): boolean {
  return frame.secondaryIntents.length === 0
    && frame.ambiguity.level === 'none'
    && frame.ambiguity.reasons.length === 0
    && !frame.ambiguity.needsClarification
    && frame.confidence >= 0.45;
}

const PENDING_CONFIRMATION_SCOPES: Record<string, string[]> = {
  ask_final_confirmation: ['none', 'book', 'privacy'],
  ask_cancel_confirmation: ['none', 'cancel'],
  ask_reschedule_confirmation: ['none', 'reschedule', 'slot_choice'],
};

/** «Sí» puro a la pregunta pendiente: sin secundarios ni cambio. */
function isPurePendingConfirmation(
  frame: SemanticFrame,
  pending: string,
): boolean {
  const scopes = PENDING_CONFIRMATION_SCOPES[pending];
  return Boolean(scopes)
    && isUnambiguousSingleIntent(frame)
    && frame.polarity === 'affirmative'
    && frame.speechAct === 'acceptance'
    && !frame.changeOfMind
    && scopes.includes(frame.consent.scope);
}

/**
 * Normalización determinista del marco según la pregunta pendiente.
 * Un «sí» puro y afirmativo a la pregunta exacta que Inés acaba de
 * hacer (confirmación final/cancelar/reagendar) es consentimiento
 * inequívoco de ESE objeto; sin esto el intérprete puede etiquetarlo
 * confirm/privacy y la máquina no ejecutaría o lo metería al flujo de
 * reserva. Con ambigüedad, intenciones secundarias, cambio de
 * opinión o un alcance de consentimiento distinto, nunca se sube:
 * si el modelo ya lo marcó inequívoco, se baja a explícito para que
 * la máquina repregunte en vez de ejecutar. Negación, posposición o
 * polaridad mezclada tampoco se normalizan.
 */
function normalizePendingConfirmation(
  frame: SemanticFrame,
  memory: CognitiveMemory,
): SemanticFrame {
  const pending = memory.pendingAction;
  if (!pending) return frame;
  const pureConfirmation = isPurePendingConfirmation(frame, pending);
  // Confirmación pendiente + «sí» no puro: tampoco se respeta un
  // inequívoco que ya trajera el modelo. Bajarlo a explícito hace
  // que la máquina repregunte la confirmación exacta; el resto del
  // marco (secundarios incluidos) queda intacto para que mande.
  if (
    PENDING_CONFIRMATION_SCOPES[pending]
    && !pureConfirmation
    && frame.consent.strength === 'unequivocal'
  ) {
    return {
      ...frame,
      consent: { ...frame.consent, strength: 'explicit' },
    };
  }
  if (pureConfirmation && frame.primaryIntent === 'confirm') {
    if (pending === 'ask_final_confirmation') {
      return {
        ...frame,
        consent: {
          scope: 'book',
          strength: 'unequivocal',
          target: frame.consent.target ?? memory.facts.slotLabel ?? null,
        },
      };
    }
    if (pending === 'ask_cancel_confirmation') {
      return {
        ...frame,
        primaryIntent: 'cancel',
        consent: {
          scope: 'cancel',
          strength: 'unequivocal',
          target: frame.consent.target ?? memory.facts.appointmentCode ?? null,
        },
      };
    }
    if (pending === 'ask_reschedule_confirmation') {
      return {
        ...frame,
        primaryIntent: 'reschedule',
        consent: {
          scope: 'reschedule',
          strength: 'unequivocal',
          target: frame.consent.target ?? memory.facts.slotLabel ?? null,
        },
      };
    }
  }
  // Dio el folio tras pedirle qué cita: sigue el flujo de cancelar/
  // reagendar, pero aún falta su confirmación inequívoca.
  if (
    pending === 'ask_cancel_target' &&
    isUnambiguousSingleIntent(frame) &&
    frame.entities.appointmentCode &&
    frame.polarity !== 'negative'
  ) {
    return {
      ...frame,
      primaryIntent: 'cancel',
      consent: { scope: 'cancel', strength: 'explicit', target: frame.entities.appointmentCode },
    };
  }
  if (
    pending === 'ask_reschedule_target' &&
    isUnambiguousSingleIntent(frame) &&
    frame.entities.appointmentCode &&
    frame.polarity !== 'negative'
  ) {
    return {
      ...frame,
      primaryIntent: 'reschedule',
      consent: { scope: 'reschedule', strength: 'explicit', target: frame.entities.appointmentCode },
    };
  }
  // Eligió horario tras pedirle el nuevo horario: aún falta confirmar.
  if (
    pending === 'ask_reschedule_slot' &&
    isUnambiguousSingleIntent(frame) &&
    frame.primaryIntent === 'choose_slot' &&
    frame.polarity === 'affirmative'
  ) {
    return {
      ...frame,
      primaryIntent: 'reschedule',
      consent: { scope: 'reschedule', strength: 'explicit', target: frame.consent.target },
    };
  }
  return frame;
}

/**
 * Respuesta segura cuando el revisor dejó violaciones tras las
 * reparaciones del orquestador: el borrador violado nunca se envía.
 * Solo devuelve texto determinista cuando el hecho ya quedó
 * confirmado en servidor (mutación/cola/transferencia exitosa) o
 * cuando cerrar sin insistir es lo seguro (rechazo, pausa,
 * emergencia, cita que sigue igual). En cualquier otro caso devuelve
 * null y el llamador decide entre cola humana o fallback legacy,
 * según si ya se intentó una mutación.
 */
function safeReplyForReviewViolations(
  action: string | undefined,
  outcome: ExecutionOutcome | null,
): string | null {
  if (outcome?.ok) {
    if (outcome.kind === 'book') {
      return `Listo 😊 Su cita quedó registrada.${outcome.appointmentCode ? `\n🎟️ Folio: ${outcome.appointmentCode}` : ''}`;
    }
    if (outcome.kind === 'cancel') {
      return 'Listo 😊 Su cita quedó cancelada.';
    }
    if (outcome.kind === 'reschedule') {
      return 'Listo 😊 Su cita quedó reagendada.';
    }
    if (outcome.kind === 'transfer_human') {
      return 'Claro 🙏 Le paso con una persona del equipo; en cuanto puedan le continúan por aquí.';
    }
    if (outcome.kind === 'queue_human') {
      return 'Gracias por avisarme 🙏 Ya lo dejé con el equipo para que lo revisen y le contesten por aquí.';
    }
  }
  if (action === 'emergency_911') {
    return 'Por favor llame ahora al 911 🚨 Si puede, pida a alguien cercano que la acompañe.';
  }
  if (action === 'close_rejected') {
    return 'Entendido, disculpe la confusión 🙏 No le aparto nada.';
  }
  if (action === 'close_deferred') {
    return 'Claro 😊 Lo dejamos en pausa y usted me avisa cuando quiera retomarlo.';
  }
  if (action === 'close_politely') {
    return 'Con gusto 😊 Gracias por escribir.';
  }
  if (action === 'keep_appointment') {
    return 'Perfecto 😊 Su cita sigue igual, no cancelo nada.';
  }
  return null;
}

export async function runCognitiveProduction(
  env: IntegrationEnv,
  ctx: ToolContext,
  userText: string,
  history: { role: 'user' | 'assistant'; content: string }[],
  deps: CognitiveProductionDeps,
): Promise<CognitiveProductionResult | null> {
  const mode = resolveInesCognitiveMode(env);
  if (mode === 'off') return null;
  // Sin conversación no hay memoria cognitiva ni intake que atar:
  // legacy atiende (llamadas directas/simulador sin conversación).
  if (!ctx.conversationId) return null;
  // Fail-closed igual que legacy: demo/contradicción = cero salidas.
  if (isDemo(env) || hasContradictoryDemoSignals(env)) return null;
  const apiKey = (env.DEEPSEEK_API_KEY || '').trim();
  if (!apiKey || /\s/.test(apiKey)) return null;

  const timeZone = tenantTimezone(env);
  const toolsUsed: string[] = [];
  const noteTool = (name: string) => {
    if (!toolsUsed.includes(name)) toolsUsed.push(name);
  };

  // Estado capturado por los puertos en este turno (solo servidor).
  let capturedFrame: SemanticFrame | null = null;
  let capturedCollected: BookingCollectedState | null = null;
  const saved: { memory: CognitiveMemory | null; snapshot: unknown } = {
    memory: null,
    snapshot: null,
  };
  /** Hechos tal como entraron este turno, antes de invalidaciones. */
  let previousFacts: CognitiveFacts | null = null;
  /** loadFacts adoptó el horario del intake (memoria sin horario). */
  let intakeSlotAdopted = false;
  let offeredRefs: OfferedSlotRef[] = [];
  let transferredToHuman = false;
  let needsHumanQueue = false;
  const mutation: { outcome: ExecutionOutcome | null } = { outcome: null };

  try {
    const settings =
      ctx.aiSettings !== undefined
        ? ctx.aiSettings
        : await deps.loadAiSettings(env, ctx.tenantId);
    // IA apagada por tenant: el motor cognitivo tampoco llama al modelo.
    if (settings?.enabled !== true) return null;
    const toolCtx: ToolContext = { ...ctx, aiSettings: settings };

    const interpreter = createDeepSeekInterpreter(
      { ...env, DEEPSEEK_MODEL: deps.resolveModel(env) },
      {
        reserveCall: deps.reserveCall,
        onModelCall: (info) => {
          ctx.onModelCall?.({
            round: 0,
            startedAt: new Date(Date.now() - info.ms).toISOString(),
            durationMs: info.ms,
            modelRequested: deps.resolveModel(env),
            httpStatus: info.status ?? null,
            outcome: info.ok ? 'ok_final' : 'http_error',
            errorCode: info.ok ? null : `http_${info.status ?? 'network'}`,
          });
        },
      },
    );

    const baseStore = createD1CognitiveStore(env);
    const store = {
      load: async (tenantId: string, conversationId: string) => {
        const loaded = await baseStore.load(tenantId, conversationId);
        offeredRefs = [...loaded.memory.offeredSlots];
        previousFacts = { ...loaded.memory.facts };
        return loaded;
      },
      save: async (
        tenantId: string,
        conversationId: string,
        memory: CognitiveMemory,
        snapshot: unknown,
        turn: { intent: string; action: string; outcome: string },
      ) => {
        saved.memory = memory;
        saved.snapshot = snapshot;
        await baseStore.save(tenantId, conversationId, memory, snapshot, turn);
      },
    };

    const readCatalog = async (): Promise<CatalogService[]> => {
      noteTool('get_services');
      const result = await deps.executeTool(env, toolCtx, 'get_services', {});
      const services = isRecord(result) && Array.isArray(result.services)
        ? result.services
        : [];
      return services.flatMap((service) => {
        if (!isRecord(service)) return [];
        const id = str(service.id);
        const name = str(service.name);
        if (!id || !name) return [];
        return [{
          id,
          name,
          description: str(service.description) ?? null,
          priceLabel: str(service.price) ?? '',
          durationMinutes:
            typeof service.durationMinutes === 'number'
              ? service.durationMinutes
              : undefined,
        }];
      });
    };

    const fetchSlots = async (
      date: string,
      serviceId?: string,
    ): Promise<OfferedSlotRef[]> => {
      noteTool('get_available_slots');
      const result = await deps.executeTool(
        env,
        toolCtx,
        'get_available_slots',
        { date, ...(serviceId ? { serviceId } : {}) },
      );
      const slots = isRecord(result) && Array.isArray(result.slots)
        ? result.slots
        : [];
      return slots.flatMap((slot) => {
        if (!isRecord(slot)) return [];
        const startAt = str(slot.startAt);
        const slotServiceId = str(slot.serviceId) ?? serviceId;
        if (!startAt || !slotServiceId) return [];
        return [{
          startAt: new Date(startAt).toISOString(),
          label: slotLabelEs(startAt, timeZone),
          serviceId: slotServiceId,
          clinicId: str(slot.clinicId),
          doctorId: str(slot.doctorId),
        }];
      });
    };

    const readAvailability = async (
      frame: SemanticFrame,
      facts: CognitiveFacts,
    ): Promise<OfferedSlotRef[]> => {
      // Defensa en profundidad: en shadow jamás se consulta agenda
      // para ofrecer (el orquestador tampoco lo pide en shadow).
      if (mode !== 'on') return [];
      const requested = resolveRequestedDate(frame, facts, timeZone);
      if (requested) {
        const slots = await fetchSlots(requested, facts.serviceId);
        offeredRefs = slots;
        return slots;
      }
      // Sin fecha clara: próximo día con lugares reales (cruza el
      // cierre de vacaciones si hace falta; la disponibilidad ya
      // devuelve cero en días cerrados).
      const today = localDateOf(new Date(), timeZone);
      for (let offset = 0; offset < 21; offset += 1) {
        const slots = await fetchSlots(
          addDaysIso(today, offset),
          facts.serviceId,
        );
        if (slots.length) {
          offeredRefs = slots;
          return slots;
        }
      }
      offeredRefs = [];
      return [];
    };

    /** ¿El horario elegido es su propio hold temporal vigente? */
    const ownHoldAt = async (startAt: string): Promise<boolean> => {
      try {
        const row = await env.DB.prepare(
          `SELECT a.id FROM appointments a JOIN patients p ON p.id = a.patient_id
            WHERE a.tenant_id = ? AND a.starts_at = ?
              AND a.status = 'pending'
              AND a.internal_notes LIKE '${APPOINTMENT_HOLD_MARKER_PREFIX}%'
              AND ((? IS NOT NULL AND p.messenger_psid = ?)
                   OR (? IS NOT NULL AND lower(p.email) = lower(?))
                   OR (? IS NOT NULL AND p.phone = ?))
            LIMIT 1`,
        )
          .bind(
            ctx.tenantId,
            new Date(startAt).toISOString(),
            ctx.psid ?? null,
            ctx.psid ?? null,
            capturedCollected?.email ?? null,
            capturedCollected?.email ?? null,
            capturedCollected?.phone ?? null,
            capturedCollected?.phone ?? null,
          )
          .first<{ id: string }>();
        return Boolean(row);
      } catch {
        return false;
      }
    };

    const loadFacts = async (
      memory: CognitiveMemory,
    ): Promise<CognitiveFacts> => {
      const collected = await deps.collectCollected().catch(() => null);
      capturedCollected = collected;
      const facts: CognitiveFacts = {
        serviceId: memory.facts.serviceId,
        serviceName: memory.facts.serviceName,
        namePresent: Boolean(collected?.fullName),
        phonePresent: Boolean(collected?.phone),
        emailPresent: Boolean(collected?.email),
        coverage:
          collected?.coverage === 'RED MEDICA'
            ? 'red_medica'
            : collected?.coverage
              ? 'particular'
              : undefined,
        visitType:
          collected?.visitType === 'Recurrente'
            ? 'recurrente'
            : collected?.visitType
              ? 'primera_vez'
              : undefined,
        appointmentCode: memory.facts.appointmentCode,
      };

      // Horario: memoria cognitiva manda. El intake durable solo
      // rellena cuando la memoria no trae horario Y no quedó
      // deliberadamente sin él: tras un cambio de servicio/horario
      // (o rechazo/cancelar/reagendar) la memoria se limpió a
      // propósito y el intake viejo no resucita ese horario.
      const memorySlotStartAt = normalizeSlotStartAt(
        memory.facts.slotStartAt,
      );
      const durableSlotStartAt = intakeSlotStartAt(collected, timeZone);
      const memoryDeliberatelySlotless =
        SLOTLESS_PENDING_ACTIONS.has(memory.pendingAction ?? '')
        || memory.state === 'rejected'
        || memory.state === 'deferred';
      let slotStartAt = memorySlotStartAt
        && new Date(memorySlotStartAt).getTime() > Date.now()
        ? memorySlotStartAt
        : undefined;
      let slotLabel = slotStartAt ? memory.facts.slotLabel : undefined;
      if (!slotStartAt && durableSlotStartAt
        && !memoryDeliberatelySlotless) {
        slotStartAt = durableSlotStartAt;
        slotLabel = collected?.slotLabel
          ?? slotLabelEs(slotStartAt, timeZone);
        intakeSlotAdopted =
          new Date(slotStartAt).getTime() > Date.now();
      }
      // Cambio de horario/servicio ESTE turno: el horario anterior
      // no se carga como vigente ni recibe privacidad/hold antes de
      // que el orquestador asiente el nuevo o lo limpie.
      const change = slotChangeSignal(
        capturedFrame,
        memory,
        slotStartAt ?? memorySlotStartAt ?? durableSlotStartAt,
      );
      if (change.invalidated) {
        slotStartAt = undefined;
        slotLabel = undefined;
      }
      if (slotStartAt && new Date(slotStartAt).getTime() > Date.now()) {
        facts.slotStartAt = new Date(slotStartAt).toISOString();
        facts.slotLabel = slotLabel ?? slotLabelEs(slotStartAt, timeZone);
        // Disponibilidad verificada: memoria reciente (<10 min) o
        // reverificación real contra get_available_slots / su hold.
        const verifiedAt = memory.facts.availabilityVerifiedAt;
        const recentlyVerified =
          memorySlotStartAt === facts.slotStartAt &&
          verifiedAt &&
          Date.now() - new Date(verifiedAt).getTime() < 10 * 60_000;
        if (recentlyVerified) {
          facts.availabilityVerifiedAt = verifiedAt;
        } else if (mode === 'on') {
          const parts = localSlotParts(facts.slotStartAt, timeZone);
          const slots = parts
            ? await fetchSlots(parts.date, facts.serviceId).catch(() => [])
            : [];
          const stillFree = slots.some(
            (slot) => slot.startAt === facts.slotStartAt,
          );
          if (stillFree || (await ownHoldAt(facts.slotStartAt))) {
            facts.availabilityVerifiedAt = new Date().toISOString();
            const ref = slots.find(
              (slot) => slot.startAt === facts.slotStartAt,
            );
            if (ref && !offeredRefs.some((r) => r.startAt === ref.startAt)) {
              offeredRefs = [...offeredRefs, ref];
            }
          }
        } else if (verifiedAt && memorySlotStartAt === facts.slotStartAt) {
          // Shadow no reverifica agenda: conserva la marca previa.
          facts.availabilityVerifiedAt = verifiedAt;
        }
      }

      // Privacidad confirmada SOLO para este horario exacto: la del
      // intake vale únicamente si el slot del intake es el mismo
      // instante (un horario nuevo no hereda la del anterior), la de
      // memoria si nombra este instante, o el «sí» afirmativo de
      // este turno a la confirmación final de este mismo horario.
      // Con cambio de servicio pendiente de resolver contra catálogo
      // no se re-liga: el orquestador decide y, si el servicio no
      // cambió, su confirmación final la vuelve a ligar.
      if (facts.slotStartAt && !change.serviceChangePending) {
        // Solo el «sí» puro ya normalizado a inequívoco liga la
        // privacidad; uno ambiguo/con secundarios queda sin ligar
        // aunque sea afirmativo, igual que en la máquina.
        const pendingFinal =
          memory.pendingAction === 'ask_final_confirmation' &&
          memorySlotStartAt === facts.slotStartAt &&
          capturedFrame?.primaryIntent === 'confirm' &&
          capturedFrame.polarity === 'affirmative' &&
          capturedFrame.speechAct === 'acceptance' &&
          capturedFrame.consent.strength === 'unequivocal' &&
          ['book', 'privacy'].includes(capturedFrame.consent.scope);
        const intakePrivacyForThisSlot =
          Boolean(collected?.privacyConfirmed)
          && durableSlotStartAt === facts.slotStartAt;
        if (
          intakePrivacyForThisSlot ||
          pendingFinal ||
          normalizeSlotStartAt(memory.facts.privacyConfirmedForSlot)
            === facts.slotStartAt
        ) {
          facts.privacyConfirmedForSlot = facts.slotStartAt;
        }
      }

      // Hold temporal solo en on y solo si este turno sigue agendando
      // afirmativamente con horario verificado y datos completos.
      if (
        mode === 'on' &&
        !change.serviceChangePending &&
        deps.ensureHold &&
        capturedFrame &&
        BOOKING_INTENTS.has(capturedFrame.primaryIntent) &&
        capturedFrame.polarity === 'affirmative' &&
        facts.slotStartAt &&
        facts.availabilityVerifiedAt &&
        facts.namePresent &&
        facts.phonePresent &&
        facts.emailPresent &&
        facts.coverage &&
        facts.visitType
      ) {
        const parts = localSlotParts(facts.slotStartAt, timeZone);
        if (parts) {
          const hold = await deps
            .ensureHold(
              {
                active: true,
                slotLabel: facts.slotLabel ?? null,
                slotDate: parts.date,
                slotTime: parts.time,
                privacyConfirmed: Boolean(facts.privacyConfirmedForSlot),
                has: {
                  nombre: facts.namePresent,
                  telefono: facts.phonePresent,
                  correo: facts.emailPresent,
                  cobertura: Boolean(facts.coverage),
                  visita: Boolean(facts.visitType),
                },
              },
              collected,
            )
            .catch((): MessengerHoldOutcome => ({ status: 'skip' }));
          if (hold.status === 'taken') {
            // Se ocupó justo ahora: sin verificación la máquina ofrece
            // alternativas reales en vez de confirmar un lugar muerto.
            facts.availabilityVerifiedAt = undefined;
            facts.privacyConfirmedForSlot = undefined;
          }
        }
      }
      return facts;
    };

    /** Combo servicio/clínica/doctora del horario, sin inventar. */
    const resolveSlotCombo = async (
      facts: CognitiveFacts,
    ): Promise<{ serviceId: string; clinicId: string; doctorId: string } | null> => {
      if (!facts.slotStartAt) return null;
      const ref = offeredRefs.find(
        (slot) => slot.startAt === facts.slotStartAt && slot.clinicId && slot.doctorId,
      );
      if (ref?.clinicId && ref.doctorId) {
        return {
          serviceId: facts.serviceId ?? ref.serviceId,
          clinicId: ref.clinicId,
          doctorId: ref.doctorId,
        };
      }
      const parts = localSlotParts(facts.slotStartAt, timeZone);
      if (parts) {
        const slots = await fetchSlots(parts.date, facts.serviceId).catch(
          () => [],
        );
        const match = slots.find(
          (slot) => slot.startAt === facts.slotStartAt && slot.clinicId && slot.doctorId,
        );
        if (match?.clinicId && match.doctorId) {
          return {
            serviceId: facts.serviceId ?? match.serviceId,
            clinicId: match.clinicId,
            doctorId: match.doctorId,
          };
        }
      }
      // Su hold/cita en ese horario trae el combo exacto.
      try {
        const row = await env.DB.prepare(
          `SELECT a.service_id, a.clinic_id, a.doctor_id
             FROM appointments a JOIN patients p ON p.id = a.patient_id
            WHERE a.tenant_id = ? AND a.starts_at = ?
              AND a.status NOT IN ('cancelled', 'completed', 'no_show')
              AND ((? IS NOT NULL AND p.messenger_psid = ?)
                   OR (? IS NOT NULL AND lower(p.email) = lower(?))
                   OR (? IS NOT NULL AND p.phone = ?))
            ORDER BY a.created_at DESC LIMIT 1`,
        )
          .bind(
            ctx.tenantId,
            facts.slotStartAt,
            ctx.psid ?? null,
            ctx.psid ?? null,
            capturedCollected?.email ?? null,
            capturedCollected?.email ?? null,
            capturedCollected?.phone ?? null,
            capturedCollected?.phone ?? null,
          )
          .first<{ service_id: string; clinic_id: string; doctor_id: string }>();
        if (row) {
          return {
            serviceId: row.service_id,
            clinicId: row.clinic_id,
            doctorId: row.doctor_id,
          };
        }
      } catch {
        // Sin combo verificable no se reserva: outcome fallido honesto.
      }
      return null;
    };

    /**
     * Registra en el intake el horario + privacidad que la máquina ya
     * autorizó, para que la guarda de consentimiento de
     * request_appointment (intake.privacyConfirmedAt del horario
     * exacto) lo verifique igual que en legacy. Dos pasos: cambiar de
     * horario invalida la privacidad anterior en el reducer, así que
     * primero se asienta el horario y luego el consentimiento.
     */
    const recordBookingConsentInIntake = async (
      facts: CognitiveFacts,
    ): Promise<void> => {
      if (!ctx.conversationId || !facts.slotStartAt) return;
      const parts = localSlotParts(facts.slotStartAt, timeZone);
      if (!parts) return;
      const current = await loadBookingIntake(
        env,
        ctx.tenantId,
        ctx.conversationId,
      );
      const withSlot = applyBookingIntakeEvent(current, {
        slotDate: parts.date,
        slotTime: parts.time,
        slotLabel: facts.slotLabel ?? null,
        source: 'cognitive',
      });
      const withConsent = applyBookingIntakeEvent(withSlot, {
        privacyConfirmed: true,
        source: 'cognitive',
      });
      await saveBookingIntake(env, ctx.tenantId, ctx.conversationId, withConsent);
    };

    const execute = async (
      decision: CognitiveDecision,
      frame: SemanticFrame,
      facts: CognitiveFacts,
    ): Promise<ExecutionOutcome> => {
      const kind = decision.execution.kind;
      // Defensa en profundidad: shadow nunca ejecuta, aunque el
      // orquestador ya no llama este puerto en shadow.
      if (mode !== 'on' || !decision.execution.authorized) {
        return { kind, ok: false, detail: 'not_authorized' };
      }
      let outcome: ExecutionOutcome;
      if (kind === 'book') {
        const combo = await resolveSlotCombo(facts);
        const patientName = capturedCollected?.fullName ?? undefined;
        if (!combo || !facts.slotStartAt || !patientName) {
          outcome = { kind, ok: false, detail: 'slot_combo_unresolved' };
        } else {
          await recordBookingConsentInIntake(facts).catch(() => undefined);
          noteTool('request_appointment');
          const result = await deps.executeTool(
            env,
            toolCtx,
            'request_appointment',
            {
              serviceId: combo.serviceId,
              clinicId: combo.clinicId,
              doctorId: combo.doctorId,
              startAt: facts.slotStartAt,
              // Solo valida plausibilidad en servidor; el nombre real
              // se resuelve del intake/ficha y no sale al modelo.
              patientName,
              consentConfirmed: true,
            },
          );
          const record = isRecord(result) ? result : {};
          outcome = {
            kind,
            ok: record.created === true,
            appointmentCode: str(record.code),
            detail: str(record.error),
          };
        }
      } else if (kind === 'cancel') {
        const appointmentCode =
          facts.appointmentCode ??
          frame.entities.appointmentCode ??
          decision.execution.target ??
          undefined;
        noteTool('cancel_appointment');
        const result = await deps.executeTool(
          env,
          toolCtx,
          'cancel_appointment',
          { ...(appointmentCode ? { appointmentCode } : {}) },
        );
        const record = isRecord(result) ? result : {};
        outcome = {
          kind,
          ok: record.cancelled === true,
          appointmentCode: str(record.code) ?? appointmentCode,
          detail: str(record.error),
        };
      } else if (kind === 'reschedule') {
        const appointmentCode =
          facts.appointmentCode ??
          frame.entities.appointmentCode ??
          undefined;
        if (!facts.slotStartAt) {
          outcome = { kind, ok: false, detail: 'new_slot_missing' };
        } else {
          noteTool('reschedule_appointment');
          const result = await deps.executeTool(
            env,
            toolCtx,
            'reschedule_appointment',
            {
              ...(appointmentCode ? { appointmentCode } : {}),
              newStartAt: facts.slotStartAt,
            },
          );
          const record = isRecord(result) ? result : {};
          outcome = {
            kind,
            ok: record.rescheduled === true || record.unchanged === true,
            appointmentCode: str(record.code) ?? appointmentCode,
            detail: str(record.error),
          };
        }
      } else if (kind === 'queue_human') {
        const queued = deps.queueHuman
          ? await deps.queueHuman().catch(() => false)
          : false;
        needsHumanQueue = true;
        outcome = { kind, ok: queued };
      } else if (kind === 'transfer_human') {
        noteTool('transfer_to_human');
        const result = await deps.executeTool(
          env,
          toolCtx,
          'transfer_to_human',
          { reason: frame.primaryIntent },
        );
        const record = isRecord(result) ? result : {};
        transferredToHuman = record.transferred === true;
        outcome = {
          kind,
          ok: transferredToHuman,
          detail: str(record.error),
        };
      } else {
        outcome = { kind, ok: false, detail: 'unsupported_execution' };
      }
      if (outcome.ok && ['book', 'cancel', 'reschedule', 'transfer_human'].includes(kind)) {
        mutation.outcome = outcome;
      }
      return outcome;
    };

    const todayLabel = `${new Intl.DateTimeFormat('es-MX', {
      timeZone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date())} (${localDateOf(new Date(), timeZone)})`;

    const result = await runCognitiveTurn(
      {
        interpret: async (input) => {
          const sanitize = deps.sanitizeText ?? ((text: string) => text);
          const frame = await interpreter({
            ...input,
            text: sanitize(input.text),
            history: input.history.map((entry) => ({
              role: entry.role,
              content: sanitize(entry.content),
            })),
          });
          if (!frame) return null;
          capturedFrame = normalizePendingConfirmation(frame, input.memory);
          return capturedFrame;
        },
        store,
        readCatalog,
        readAvailability,
        execute,
        loadFacts,
        adminAnswer: deps.adminAnswer
          ? async (frame) => deps.adminAnswer?.(frame)
          : undefined,
      },
      {
        tenantId: ctx.tenantId,
        conversationId: ctx.conversationId,
        text: userText,
        history,
        todayLabel,
        clinicName: ctx.clinicName,
        mode,
      },
    );

    // Intérprete sin marco: fallback legacy completo.
    if (!result.frame) return null;

    if (mode === 'on' && result.handled && result.reply) {
      // Sincroniza el intake durable con lo que el motor ya decidió,
      // para que un fallback legacy posterior no repita datos ni
      // resucite un horario rechazado/ya reservado.
      await syncIntakeAfterTurn(
        env,
        ctx,
        result.decision?.action,
        saved.memory,
        result.outcome,
        previousFacts,
        intakeSlotAdopted,
      ).catch(() => undefined);
      // Revisor: si tras las reparaciones quedan violaciones, el
      // borrador no se envía ni se ignora el veredicto. Hecho ya
      // ejecutado o cierre seguro = texto determinista; si no, cola
      // humana real; solo sin mutación intentada y sin cola se cae
      // a legacy (null), que atiende el turno con sus guardas.
      if (result.reviewViolations.length > 0) {
        console.error(
          '[cognitive] respuesta bloqueada por revisor:',
          result.reviewViolations.join(','),
        );
        const action = result.decision?.action;
        const safeReply = safeReplyForReviewViolations(
          action,
          result.outcome,
        );
        if (safeReply) {
          return {
            handled: true,
            reply: safeReply,
            toolsUsed,
            transferredToHuman,
            needsHumanQueue,
            reason: 'review_violations_safe_fallback',
            decisionAction: action ?? null,
            reviewViolations: result.reviewViolations,
          };
        }
        const queued = deps.queueHuman
          ? await deps.queueHuman().catch(() => false)
          : false;
        if (queued) {
          needsHumanQueue = true;
          // La memoria guardada por el orquestador aún describe la
          // acción bloqueada; se asienta que ahora manda una persona
          // para que el siguiente turno no reanude el flujo solo.
          const memoryToUpdate = saved.memory;
          if (memoryToUpdate && memoryToUpdate.state !== 'human_queue') {
            await store.save(
              ctx.tenantId,
              ctx.conversationId,
              {
                ...memoryToUpdate,
                state: 'human_queue',
                pendingAction: 'queue_human',
                updatedAt: new Date().toISOString(),
              },
              saved.snapshot,
              {
                intent: result.frame.primaryIntent,
                action: 'queue_human',
                outcome: 'review_violations_human_fallback',
              },
            ).catch(() => undefined);
          }
          return {
            handled: true,
            reply: action === 'acknowledge_arrival'
              ? 'Gracias por avisar 😊 Ya le aviso al equipo que llegó; por favor espere un momento en recepción.'
              : 'Disculpe 🙏 Prefiero no darle una respuesta que no sea segura, así que lo dejo con el equipo para que lo revisen y le contesten por aquí.',
            toolsUsed,
            transferredToHuman,
            needsHumanQueue,
            reason: 'review_violations_human_fallback',
            decisionAction: action ?? null,
            reviewViolations: result.reviewViolations,
          };
        }
        const mutationAttempted = Boolean(result.outcome)
          && ['book', 'cancel', 'reschedule', 'transfer_human', 'queue_human']
            .includes(result.outcome?.kind ?? '');
        if (mutationAttempted) {
          // Ya se intentó mutar/derivar: legacy podría duplicarlo.
          // Se responde honesto sin prometer cola que no se registró.
          needsHumanQueue = true;
          return {
            handled: true,
            reply: action === 'acknowledge_arrival'
              ? 'Gracias por avisar 🙏 No pude registrarlo en cola ahorita; por favor acérquese a recepción para que le atiendan.'
              : 'Disculpe 🙏 No pude completarlo ni registrarlo con el equipo ahorita. ¿Me deja su mensaje por aquí y vuelve a escribir en un momento?',
            toolsUsed,
            transferredToHuman,
            needsHumanQueue,
            reason: 'review_violations_safe_fallback',
            decisionAction: action ?? null,
            reviewViolations: result.reviewViolations,
          };
        }
        return null;
      }
      let reply = result.reply;
      // Honestidad de derivación: el redactor promete persona/cola sin
      // ver el outcome; si D1 no lo registró, no se promete.
      if (
        result.decision?.action === 'transfer_human' &&
        !transferredToHuman
      ) {
        reply =
          'Disculpe 🙏 No pude pasarla con una persona ahorita. ¿Me deja su mensaje por aquí y lo revisamos en cuanto se restablezca?';
      } else if (
        (result.decision?.action === 'queue_human' ||
          result.decision?.action === 'acknowledge_arrival') &&
        result.outcome &&
        !result.outcome.ok
      ) {
        reply = `${reply}\nDisculpe, no pude registrarlo en cola ahorita; por favor acérquese a recepción o vuelva a escribir en un momento.`;
      }
      // Notas administrativas deterministas que el catálogo no trae
      // (consulta sola, aviso de vacaciones): se anexan tal cual las
      // redactó legacy, solo si la respuesta no las menciona ya.
      const note = deps.adminAnswer?.(result.frame);
      if (
        note &&
        result.decision?.action === 'answer_from_catalog' &&
        ((note.includes('consulta sola') && !reply.includes('consulta sola')) ||
          (note.includes('vacaciones') && !reply.includes('vacaciones')))
      ) {
        reply = `${reply}\n${note}`;
      }
      return {
        handled: true,
        reply,
        toolsUsed,
        transferredToHuman,
        needsHumanQueue,
        reason: result.reason,
        decisionAction: result.decision?.action ?? null,
        reviewViolations: result.reviewViolations,
      };
    }

    // Shadow: ya interpretó/decidió/guardó memoria; responde legacy.
    // Sin efectos de cola/ejecución, pero las violaciones quedan en
    // el motivo/resultado para que no pasen desapercibidas.
    return {
      handled: false,
      reply: null,
      toolsUsed: [],
      transferredToHuman: false,
      needsHumanQueue: false,
      reason: result.reviewViolations.length > 0
        ? 'shadow_only_review_violations'
        : result.reason,
      decisionAction: result.decision?.action ?? null,
      reviewViolations: result.reviewViolations,
    };
  } catch (err) {
    console.error(
      '[cognitive] integración de producción falló:',
      errorName(err),
    );
    // Si una mutación ya quedó ejecutada, NO se cae a legacy: legacy
    // podría duplicar la acción o contradecirla. Se responde honesto
    // con el resultado ya confirmado en servidor.
    if (mutation.outcome?.ok) {
      return {
        handled: true,
        reply:
          mutation.outcome.kind === 'book'
            ? `Listo 😊 Su cita quedó registrada.${mutation.outcome.appointmentCode ? `\n🎟️ Folio: ${mutation.outcome.appointmentCode}` : ''}`
            : mutation.outcome.kind === 'cancel'
              ? 'Listo 😊 Su cita quedó cancelada.'
              : mutation.outcome.kind === 'reschedule'
                ? 'Listo 😊 Su cita quedó reagendada.'
                : 'Claro 🙏 Le paso con una persona del equipo; en cuanto puedan le continúan por aquí.',
        toolsUsed,
        transferredToHuman,
        needsHumanQueue,
        reason: 'cognitive_mutation_recovered',
        decisionAction: null,
      };
    }
    return null;
  }
}

async function syncIntakeAfterTurn(
  env: IntegrationEnv,
  ctx: ToolContext,
  action: string | undefined,
  memory: CognitiveMemory | null,
  outcome: ExecutionOutcome | null,
  previousFacts: CognitiveFacts | null,
  intakeSlotAdopted: boolean,
): Promise<void> {
  if (!ctx.conversationId || !action) return;
  const current = await loadBookingIntake(env, ctx.tenantId, ctx.conversationId);
  const save = (state: ReturnType<typeof applyBookingIntakeEvent>) =>
    saveBookingIntake(env, ctx.tenantId, ctx.conversationId, state);
  if (action === 'close_rejected') {
    await save(applyBookingIntakeEvent(current, {
      clearSlot: true,
      source: 'cognitive',
    }));
    return;
  }
  if (outcome?.ok && outcome.kind === 'book') {
    await save(applyBookingIntakeEvent(current, {
      phase: 'booked',
      source: 'cognitive',
    }));
    return;
  }
  if (outcome?.ok && outcome.kind === 'cancel') {
    await save(applyBookingIntakeEvent(current, {
      phase: 'cancelled',
      source: 'cognitive',
    }));
    return;
  }
  if (outcome?.ok && outcome.kind === 'reschedule') {
    await save(applyBookingIntakeEvent(current, {
      phase: 'booked',
      source: 'cognitive',
    }));
    return;
  }

  const slotStartAt = normalizeSlotStartAt(memory?.facts.slotStartAt);
  if (!slotStartAt || new Date(slotStartAt).getTime() <= Date.now()) {
    // La memoria quedó sin horario: si este turno lo invalidó
    // (había horario al entrar, o loadFacts lo adoptó del intake y
    // el orquestador lo limpió por cambio de servicio/horario) o la
    // acción resultante es de las que quedan deliberadamente sin
    // horario, el intake se limpia también. Sin esto, el horario y
    // la privacidad viejos resucitaban en el siguiente turno (o en
    // un fallback legacy) aunque la memoria ya los hubiera soltado.
    const invalidatedThisTurn =
      Boolean(normalizeSlotStartAt(previousFacts?.slotStartAt))
      || intakeSlotAdopted;
    const deliberatelySlotless = SLOTLESS_PENDING_ACTIONS.has(action);
    if (
      (invalidatedThisTurn || deliberatelySlotless)
      && (current.slotDate || current.slotTime || current.privacyConfirmedAt)
    ) {
      await save(applyBookingIntakeEvent(current, {
        clearSlot: true,
        source: 'cognitive',
      }));
    }
    return;
  }

  const parts = localSlotParts(slotStartAt, tenantTimezone(env));
  if (!parts) return;
  const pendingQuestion =
    action === 'ask_final_confirmation'
      ? 'confirmation' as const
      : action === 'ask_name'
        ? 'fullName' as const
        : action === 'ask_phone'
          ? 'phone' as const
          : action === 'ask_email'
            ? 'email' as const
            : action === 'ask_coverage'
              ? 'coverage' as const
              : action === 'ask_visit_type'
                ? 'visitType' as const
                : undefined;
  const slotEvent = {
    slotDate: parts.date,
    slotTime: parts.time,
    slotLabel: memory?.facts.slotLabel ?? null,
    pendingQuestion,
    source: 'cognitive',
  };
  let next = applyBookingIntakeEvent(current, slotEvent);

  // Privacidad del intake solo sobrevive si la memoria la confirma
  // para este horario exacto. Si este turno cambió horario/servicio
  // o la memoria soltó la privacidad, la del intake se limpia
  // aunque el instante coincida (p. ej. mismo horario, otro
  // servicio): clearSlot + reasentar el horario, porque el reducer
  // no tiene un evento de solo-privacidad. Al revés, si la memoria
  // ya la confirmó para este slot exacto, se asienta en el intake
  // en un segundo paso (tras el horario, como en
  // recordBookingConsentInIntake).
  const privacyConfirmedForSlot =
    normalizeSlotStartAt(memory?.facts.privacyConfirmedForSlot)
    === slotStartAt;
  const previousSlotStartAt = normalizeSlotStartAt(
    previousFacts?.slotStartAt,
  );
  const privacyInvalidated = !privacyConfirmedForSlot
    && Boolean(current.privacyConfirmedAt)
    && (
      Boolean(normalizeSlotStartAt(previousFacts?.privacyConfirmedForSlot))
      || (previousSlotStartAt !== undefined
        && previousSlotStartAt !== slotStartAt)
      || (Boolean(previousFacts?.serviceId)
        && previousFacts?.serviceId !== memory?.facts.serviceId)
      || intakeSlotAdopted
    );
  if (privacyInvalidated) {
    next = applyBookingIntakeEvent(next, {
      clearSlot: true,
      source: 'cognitive',
    });
    next = applyBookingIntakeEvent(next, slotEvent);
  } else if (privacyConfirmedForSlot && !next.privacyConfirmedAt) {
    next = applyBookingIntakeEvent(next, {
      privacyConfirmed: true,
      source: 'cognitive',
    });
  }
  await save(next);
}
