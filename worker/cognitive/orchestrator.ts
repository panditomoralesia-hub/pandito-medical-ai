/**
 * Orquestador Inés 2.0: interpretación -> decisión XState -> ejecución
 * de dominio -> redacción -> revisor contextual -> memoria D1.
 * Cada capa es un puerto inyectable: producción usa DeepSeek + tools
 * actuales; el harness sintético usa los mismos puertos con dobles.
 */
import { transitionCognitive } from '../../shared/cognitive/machine';
import {
  reviewCognitiveReply, salientTokens,
} from '../../shared/cognitive/reviewer';
import type {
  CognitiveDecision, CognitiveFacts, CognitiveMemory, OfferedSlotRef,
  SemanticFrame,
} from '../../shared/cognitive/schema';
import type { SemanticInterpreter } from './interpreter';
import type { CognitiveStore } from './store';
import {
  repairCognitiveReply, writeCognitiveReply,
  type CatalogService, type ExecutionOutcome,
} from './writer';

export interface CognitivePorts {
  interpret: SemanticInterpreter;
  store: CognitiveStore;
  /** Catálogo real activo del tenant; nunca oferta inventada. */
  readCatalog: () => Promise<CatalogService[]>;
  /** Disponibilidad real; devuelve refs verificadas para elegir. */
  readAvailability: (
    frame: SemanticFrame, facts: CognitiveFacts,
  ) => Promise<OfferedSlotRef[]>;
  /** Ejecuta solo acciones autorizadas por la máquina. */
  execute: (
    decision: CognitiveDecision, frame: SemanticFrame, facts: CognitiveFacts,
  ) => Promise<ExecutionOutcome>;
  /** Hechos del servidor (intake durable), sin valores de contacto. */
  loadFacts: (memory: CognitiveMemory) => Promise<CognitiveFacts>;
  adminAnswer?: (
    frame: SemanticFrame, facts: CognitiveFacts,
  ) => Promise<string | undefined>;
}

export interface CognitiveTurnInput {
  tenantId: string;
  conversationId: string;
  text: string;
  history: { role: 'user' | 'assistant'; content: string }[];
  todayLabel: string;
  clinicName?: string;
  /** shadow: interpreta/decide/revisa, no ejecuta ni responde. */
  mode: 'shadow' | 'on';
}

export interface CognitiveTurnResult {
  handled: boolean;
  reply: string | null;
  frame: SemanticFrame | null;
  decision: CognitiveDecision | null;
  outcome: ExecutionOutcome | null;
  reviewViolations: string[];
  reason: string;
}

const BOOKING_INTENTS = new Set([
  'book', 'provide_data', 'choose_slot', 'confirm',
]);

/**
 * Acciones que cierran el contexto de agenda/cancelación. Los hechos
 * del turno terminal se conservan en la memoria guardada (auditoría y
 * sincronización del intake en producción los leen de ahí), pero se
 * limpian al abrir el siguiente turno, antes de interpretar y de
 * cargar hechos: un «sí» o un «quiero otra» posterior jamás resucita
 * servicio, horario, privacidad ni folio de un flujo ya cerrado.
 * Las banderas de datos ya dados se conservan para no repreguntar.
 */
const TERMINAL_PENDING_ACTIONS = new Set([
  'execute_booking', 'execute_cancel', 'execute_reschedule',
  'close_rejected', 'close_deferred', 'close_politely',
  'keep_appointment', 'transfer_human', 'queue_human',
  'acknowledge_arrival', 'emergency_911',
]);

function cleanTerminalContext(memory: CognitiveMemory): CognitiveMemory {
  if (!memory.pendingAction
    || !TERMINAL_PENDING_ACTIONS.has(memory.pendingAction)) {
    return memory;
  }
  return {
    ...memory,
    // Con una persona el estado sigue siendo human_queue (un gracias
    // posterior cierra sin re-transferir); el resto vuelve a idle.
    state: memory.state === 'human_queue' ? 'human_queue' : 'idle',
    facts: {
      namePresent: memory.facts.namePresent,
      phonePresent: memory.facts.phonePresent,
      emailPresent: memory.facts.emailPresent,
      coverage: memory.facts.coverage,
      visitType: memory.facts.visitType,
    },
    offeredSlots: [],
    pendingAction: null,
    frustrationCount: 0,
    confusionCount: 0,
    lastMeaningSummary: null,
  };
}

/** Una oferta/verificación de hace más de esto ya no verifica sola. */
const SLOT_VERIFICATION_FRESH_MS = 10 * 60_000;

function timeMs(value: string | null | undefined): number | undefined {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Horario pasado o ilegible: no se elige ni se confirma. */
function isPastSlot(startAt: string | undefined, nowMs: number): boolean {
  const parsed = timeMs(startAt);
  return parsed === undefined || parsed <= nowMs;
}

function isFreshTimestamp(
  value: string | null | undefined, nowMs: number,
): boolean {
  const parsed = timeMs(value);
  return parsed !== undefined
    && nowMs - parsed <= SLOT_VERIFICATION_FRESH_MS;
}

/**
 * ¿La oferta vigente se presentó hace poco? La marca es la respuesta
 * que ofreció horarios (no se refresca con turnos intermedios); sin
 * esa marca se usa la última actualización de memoria.
 */
function offerIsFresh(memory: CognitiveMemory, nowMs: number): boolean {
  const offerReply = [...memory.recentReplies].reverse()
    .find((r) => r.action === 'offer_slots'
      || r.action === 'ask_reschedule_slot');
  return isFreshTimestamp(offerReply?.at ?? memory.updatedAt, nowMs);
}

function normalizeText(text: string): string {
  return text.toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

/**
 * Resuelve el servicio pedido contra el catálogo real. Solo devuelve un
 * servicio si la coincidencia es clara y única; ante empate o sin
 * coincidencia no inventa (devuelve undefined).
 */
function matchCatalogService(
  catalog: CatalogService[], query: string,
): CatalogService | undefined {
  const wanted = normalizeText(query);
  if (!wanted) return undefined;
  const wantedTokens = wanted.split(' ').filter((t) => t.length >= 3);
  let best: CatalogService | undefined;
  let bestScore = 0;
  let tied = false;
  for (const service of catalog) {
    const name = normalizeText(service.name);
    const nameTokens = new Set(name.split(' '));
    let score = 0;
    if (name === wanted) score = 100;
    else if (name.startsWith(wanted)) score = 80;
    else if (name.includes(wanted)) score = 70;
    else if (wanted.includes(name)) score = 60;
    else if (wantedTokens.length
      && wantedTokens.every((t) => nameTokens.has(t))) score = 50;
    if (score > bestScore) {
      best = service;
      bestScore = score;
      tied = false;
    } else if (score > 0 && score === bestScore) {
      tied = true;
    }
  }
  return bestScore >= 50 && !tied ? best : undefined;
}

/** Limpia horario + verificación + privacidad ligada a ese horario. */
function clearSlot(facts: CognitiveFacts): CognitiveFacts {
  return {
    ...facts,
    slotStartAt: undefined,
    slotLabel: undefined,
    availabilityVerifiedAt: undefined,
    privacyConfirmedForSlot: undefined,
  };
}

interface ServiceResolution {
  facts: CognitiveFacts;
  /** Cambió (o se invalidó) el servicio ya resuelto. */
  changed: boolean;
}

/**
 * Cambio de servicio ya resuelto: si en un turno de agenda pide otro
 * servicio que sí está en catálogo, manda el nuevo y se limpia el
 * horario/privacidad del anterior (eran de otro servicio). Pedir solo
 * información de otro servicio no destruye la elección en curso.
 */
function resolveService(
  frame: SemanticFrame,
  memory: CognitiveMemory,
  facts: CognitiveFacts,
  catalog: CatalogService[],
): ServiceResolution {
  if (!catalog.length) return { facts, changed: false };
  const booking = BOOKING_INTENTS.has(frame.primaryIntent);
  const correction = frame.changeOfMind || frame.speechAct === 'correction';
  const query = frame.entities.serviceQuery ?? '';
  const match = query
    ? matchCatalogService(catalog, query)
    : catalog.length === 1 && !facts.serviceId ? catalog[0] : undefined;

  if (match) {
    if (!facts.serviceId) {
      // Adoptar servicio con un horario ya elegido solo si ese horario
      // salió de una oferta de este mismo servicio; si no, se limpia.
      const slotBelongsToService = facts.slotStartAt
        && memory.offeredSlots.some((s) =>
          s.startAt === facts.slotStartAt && s.serviceId === match.id);
      const adopted = { ...facts, serviceId: match.id, serviceName: match.name };
      return {
        facts: facts.slotStartAt && !slotBelongsToService
          ? clearSlot(adopted) : adopted,
        changed: Boolean(facts.slotStartAt && !slotBelongsToService),
      };
    }
    if (match.id === facts.serviceId) {
      return {
        facts: { ...facts, serviceName: match.name },
        changed: false,
      };
    }
    if (booking || correction) {
      memory.offeredSlots = [];
      return {
        facts: clearSlot({
          ...facts, serviceId: match.id, serviceName: match.name,
        }),
        changed: true,
      };
    }
    return { facts, changed: false };
  }

  // Pidió agendar un servicio que no matchea el catálogo: jamás se
  // auto-adopta el único servicio activo ni se mantiene el anterior
  // en silencio. Se limpia servicio/horario/oferta y se pregunta
  // desde el catálogo real (el writer aclara que ese no aparece).
  // Pedir solo información de otro servicio no destruye la elección.
  if (query && booking) {
    memory.offeredSlots = [];
    return {
      facts: clearSlot({
        ...facts, serviceId: undefined, serviceName: undefined,
      }),
      changed: true,
    };
  }
  // El servicio guardado ya no está en el catálogo activo y sigue
  // agendando: no se ofrece ni se confirma algo inactivo.
  if (booking && facts.serviceId
    && !catalog.some((s) => s.id === facts.serviceId)) {
    memory.offeredSlots = [];
    // Sustituir por el único activo solo si no nombró otro servicio:
    // con consulta sin match se pregunta, no se auto-adopta.
    if (catalog.length === 1 && !query) {
      return {
        facts: clearSlot({
          ...facts,
          serviceId: catalog[0].id,
          serviceName: catalog[0].name,
        }),
        changed: true,
      };
    }
    return {
      facts: clearSlot({
        ...facts, serviceId: undefined, serviceName: undefined,
      }),
      changed: true,
    };
  }
  // Nombre siempre desde catálogo cuando el id sigue activo.
  const current = catalog.find((s) => s.id === facts.serviceId);
  return {
    facts: current ? { ...facts, serviceName: current.name } : facts,
    changed: false,
  };
}

interface SlotResolution {
  facts: CognitiveFacts;
  /** La elección nueva reemplaza/invalida la anterior. */
  changed: boolean;
}

function findOfferedSlot(
  frame: SemanticFrame, offeredSlots: OfferedSlotRef[],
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
    const byTime = offeredSlots.find((s) => {
      const labelTime = s.label.match(/(\d{1,2}):(\d{2})/);
      return labelTime
        && `${Number(labelTime[1])}:${labelTime[2]}` === wanted;
    });
    if (byTime) return byTime;
  }
  if (timeText) {
    const wanted = normalizeText(timeText);
    return offeredSlots.find((s) =>
      normalizeText(s.label).includes(wanted));
  }
  return undefined;
}

/**
 * Cambio de horario ya elegido: una elección explícita nueva (primero/
 * último/ordinal/hora) reemplaza la anterior y limpia la privacidad
 * ligada al horario viejo. Si la elección nueva no está en la oferta
 * vigente, se invalida la anterior en vez de mantenerla en silencio.
 *
 * Elegir NO reverifica solo: la elección solo cuenta como verificada
 * si la oferta se presentó hace poco (la disponibilidad se leyó
 * entonces). Una oferta vieja deja el horario como preferencia sin
 * verificar y la máquina vuelve a leer disponibilidad real antes de
 * confirmar; un horario ya pasado ni siquiera se adopta.
 */
function resolveChosenSlot(
  frame: SemanticFrame,
  memory: CognitiveMemory,
  facts: CognitiveFacts,
  catalog?: CatalogService[],
): SlotResolution {
  const slotIntents = new Set([...BOOKING_INTENTS, 'reschedule']);
  if (!slotIntents.has(frame.primaryIntent)) return { facts, changed: false };
  const nowMs = Date.now();
  const ref = frame.entities.slotReference;
  const explicitChoice = ['first', 'last', 'ordinal', 'exact_time', 'date_time']
    .includes(ref) || Boolean(frame.entities.timeText);
  const correction = frame.changeOfMind || frame.speechAct === 'correction';

  if (!explicitChoice) {
    // Horario guardado ya pasado: no se confirma un lugar muerto.
    if (facts.slotStartAt && isPastSlot(facts.slotStartAt, nowMs)) {
      memory.offeredSlots = memory.offeredSlots
        .filter((s) => !isPastSlot(s.startAt, nowMs));
      return { facts: clearSlot(facts), changed: true };
    }
    // Corrección de día con horario ya elegido: ese horario era del
    // día anterior; se limpia y se ofrece el día nuevo.
    if (correction && frame.entities.dateText && facts.slotStartAt) {
      return { facts: clearSlot(facts), changed: true };
    }
    // Verificación vieja: un «sí» tardío no registra con la marca de
    // hace horas; se reverifica disponibilidad y se repregunta la
    // confirmación completa (privacidad incluida).
    if (facts.slotStartAt && facts.availabilityVerifiedAt
      && !isFreshTimestamp(facts.availabilityVerifiedAt, nowMs)) {
      return {
        facts: {
          ...facts,
          availabilityVerifiedAt: undefined,
          privacyConfirmedForSlot: undefined,
        },
        changed: true,
      };
    }
    return { facts, changed: false };
  }

  const chosen = findOfferedSlot(frame, memory.offeredSlots);
  if (!chosen) {
    if (((correction || frame.primaryIntent === 'choose_slot'
      || frame.primaryIntent === 'reschedule') && facts.slotStartAt)
      || (facts.slotStartAt && isPastSlot(facts.slotStartAt, nowMs))) {
      return { facts: clearSlot(facts), changed: true };
    }
    return { facts, changed: false };
  }
  if (isPastSlot(chosen.startAt, nowMs)) {
    memory.offeredSlots = memory.offeredSlots
      .filter((s) => !isPastSlot(s.startAt, nowMs));
    return { facts: clearSlot(facts), changed: true };
  }
  const freshOffer = offerIsFresh(memory, nowMs);
  if (chosen.startAt === facts.slotStartAt) {
    const stillVerified = freshOffer
      || isFreshTimestamp(facts.availabilityVerifiedAt, nowMs);
    return {
      facts: {
        ...facts,
        slotLabel: chosen.label,
        availabilityVerifiedAt: stillVerified
          ? facts.availabilityVerifiedAt ?? new Date(nowMs).toISOString()
          : undefined,
        privacyConfirmedForSlot: stillVerified
          ? facts.privacyConfirmedForSlot : undefined,
      },
      changed: !stillVerified,
    };
  }
  const catalogName = catalog?.find((s) => s.id === chosen.serviceId)?.name;
  return {
    facts: {
      ...facts,
      slotStartAt: chosen.startAt,
      slotLabel: chosen.label,
      serviceId: chosen.serviceId,
      serviceName: catalogName
        ?? (chosen.serviceId === facts.serviceId ? facts.serviceName : undefined),
      // Solo la oferta reciente verifica; la stale se reverifica
      // contra disponibilidad real antes de confirmar.
      availabilityVerifiedAt: freshOffer
        ? new Date(nowMs).toISOString() : undefined,
      // Privacidad del horario anterior no cubre el nuevo.
      privacyConfirmedForSlot: undefined,
    },
    changed: Boolean(facts.slotStartAt),
  };
}

function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const setB = new Set(b);
  const inter = a.filter((t) => setB.has(t)).length;
  return inter / new Set([...a, ...b]).size;
}

export async function runCognitiveTurn(
  ports: CognitivePorts,
  input: CognitiveTurnInput,
): Promise<CognitiveTurnResult> {
  const loaded = await ports.store.load(
    input.tenantId, input.conversationId,
  );
  const snapshot = loaded.snapshot;
  // Contexto terminal del turno anterior se limpia antes de
  // interpretar y de cargar hechos (ver TERMINAL_PENDING_ACTIONS).
  const memory = cleanTerminalContext(loaded.memory);
  const rawFrame = await ports.interpret({
    text: input.text, history: input.history, memory,
    todayLabel: input.todayLabel,
  });
  if (!rawFrame) {
    return {
      handled: false, reply: null, frame: null, decision: null,
      outcome: null, reviewViolations: [], reason: 'interpreter_unavailable',
    };
  }

  // "Sí" a una confirmación pendiente hereda su objeto del estado, no
  // de una regex: la máquina sabe qué preguntó.
  let frame: SemanticFrame = rawFrame.primaryIntent === 'confirm'
    && rawFrame.consent.strength === 'unequivocal'
    ? {
      ...rawFrame,
      primaryIntent: memory.pendingAction === 'ask_cancel_confirmation'
        ? 'cancel'
        : memory.pendingAction === 'ask_reschedule_confirmation'
          ? 'reschedule' : 'book',
      consent: {
        ...rawFrame.consent,
        scope: memory.pendingAction === 'ask_cancel_confirmation'
          ? 'cancel'
          : memory.pendingAction === 'ask_reschedule_confirmation'
            ? 'reschedule' : 'book',
      },
    }
    : rawFrame;
  let facts = await ports.loadFacts(memory);

  // Catálogo antes de ofrecer: si pide servicio/precio, quiere agendar
  // o nombra un servicio en un turno de agenda, se lee el catálogo real
  // y se resuelve contra él; sin coincidencia no se inventa.
  let catalog: CatalogService[] | undefined;
  const explicitSlotChoice = (['first', 'last', 'ordinal', 'exact_time', 'date_time']
    .includes(frame.entities.slotReference)
    || Boolean(frame.entities.timeText))
    && memory.offeredSlots.length > 0;
  const needsCatalog = ['service_info', 'price_info', 'book']
    .includes(frame.primaryIntent)
    // Al elegir horario de una oferta vigente el servicio viene en la
    // ref del horario; no hace falta releer catálogo ese turno.
    || (!facts.serviceId
      && !(frame.primaryIntent === 'reschedule' && explicitSlotChoice))
    || (facts.serviceId && !facts.serviceName
      && (BOOKING_INTENTS.has(frame.primaryIntent)
        || ['service_info', 'price_info'].includes(frame.primaryIntent)))
    || (BOOKING_INTENTS.has(frame.primaryIntent)
      && Boolean(frame.entities.serviceQuery));
  let serviceChanged = false;
  if (needsCatalog) {
    catalog = await ports.readCatalog().catch(() => []);
    const resolved = resolveService(frame, memory, facts, catalog);
    facts = resolved.facts;
    serviceChanged = resolved.changed;
  }

  const slotResolution = resolveChosenSlot(frame, memory, facts, catalog);
  facts = slotResolution.facts;
  // Confirmación final: el sí inequívoco a la pregunta pendiente liga
  // privacidad+cita a ese slot exacto. Si este turno cambió servicio u
  // horario, la privacidad anterior no se re-liga al nuevo: se vuelve
  // a preguntar la confirmación completa.
  if (!serviceChanged && !slotResolution.changed
    && memory.pendingAction === 'ask_final_confirmation'
    && facts.slotStartAt
    && frame.polarity === 'affirmative'
    && frame.consent.strength === 'unequivocal'
    && ['book', 'privacy'].includes(frame.consent.scope)) {
    facts = { ...facts, privacyConfirmedForSlot: facts.slotStartAt };
  }
  if (frame.entities.appointmentCode) {
    // Folio corregido reemplaza al anterior, siempre: el viejo no
    // queda como blanco de cancelación/reagendado.
    const previousCode = facts.appointmentCode;
    const codeChanged = Boolean(previousCode
      && previousCode !== frame.entities.appointmentCode);
    facts = { ...facts, appointmentCode: frame.entities.appointmentCode };
    if (codeChanged && frame.primaryIntent === 'cancel') {
      // Servicio/horario en memoria eran de la cita del folio viejo:
      // no se presentan como datos de la cita corregida.
      facts = clearSlot({
        ...facts, serviceId: undefined, serviceName: undefined,
      });
    }
    // Si el folio cambió sobre una confirmación pendiente (o como
    // corrección), el sí anterior era para otra cita: se repregunta
    // la confirmación con el folio nuevo antes de mutar.
    const reconfirm = codeChanged
      && (memory.pendingAction === 'ask_cancel_confirmation'
        || memory.pendingAction === 'ask_reschedule_confirmation'
        || frame.changeOfMind
        || frame.speechAct === 'correction');
    if (reconfirm && frame.consent.strength === 'unequivocal') {
      frame = {
        ...frame,
        consent: { ...frame.consent, strength: 'explicit' },
      };
    }
  }

  const transition = transitionCognitive(memory, frame, facts, snapshot);
  const decision = transition.decision;
  let outcome: ExecutionOutcome | null = null;

  if (input.mode === 'on' && decision.execution.kind !== 'none'
    && decision.execution.authorized) {
    if (decision.execution.kind === 'read_catalog') {
      outcome = { kind: 'read_catalog', ok: Boolean(catalog?.length), catalog };
    } else if (decision.execution.kind === 'read_availability') {
      // Disponibilidad real, sin horarios ya pasados: esos no se
      // ofrecen ni reverifican una elección anterior.
      const slots = (await ports.readAvailability(frame, facts)
        .catch(() => []))
        .filter((s) => !isPastSlot(s.startAt, Date.now()));
      outcome = {
        kind: 'read_availability', ok: slots.length > 0,
        slots: slots.map((s) => ({ startAt: s.startAt, label: s.label })),
      };
      memory.offeredSlots = slots;
      // Reverificación: si el horario ya elegido sigue en la oferta
      // real, queda verificado. No se auto-elige desde la oferta nueva:
      // la respuesta la presenta y ella escoge.
      const stillOffered = facts.slotStartAt
        ? slots.find((s) => s.startAt === facts.slotStartAt)
        : undefined;
      if (stillOffered) {
        facts = {
          ...facts,
          slotLabel: stillOffered.label,
          availabilityVerifiedAt: new Date().toISOString(),
        };
      }
    } else {
      outcome = await ports.execute(decision, frame, facts).catch(() => ({
        kind: decision.execution.kind, ok: false,
      }));
    }
  }

  const adminAnswer = decision.action === 'answer_admin'
    ? await ports.adminAnswer?.(frame, facts).catch(() => undefined)
    : undefined;
  const writerInput = {
    frame, decision, facts,
    outcome: outcome ?? (catalog ? { kind: 'read_catalog', ok: true, catalog } : undefined),
    clinicName: input.clinicName, adminAnswer,
  };
  const reviewArgs = {
    frame, decision, memory,
    catalogPrices: catalog?.map((s) => s.priceLabel),
    availabilityVerified: Boolean(facts.availabilityVerifiedAt),
  };
  let draft = writeCognitiveReply(writerInput);
  let review = reviewCognitiveReply({ ...reviewArgs, draft });
  let effectiveVariant = decision.replyPlan.explanationVariant;
  if (!review.approved) {
    // Reparación: cada intento redacta distinto y se re-revisa con el
    // historial REAL (nunca vacío). Se acepta la primera reparación
    // que difiere del borrador y pasa el revisor; una repregunta
    // legítima (misma acción pendiente tras un «sí» débil) con
    // redacción realmente distinta no cuenta como repetición
    // bloqueante, pero cualquier otra violación sí se reporta.
    const originalDraft = draft;
    const previousTokens = memory.recentReplies.at(-1)?.salientTokens ?? [];
    const seen = new Set<string>([originalDraft]);
    let best: {
      draft: string;
      violations: string[];
      fingerprint: typeof review.fingerprint;
      variant: number;
      score: [number, number, number];
    } | null = null;
    for (let attempt = 1; attempt <= 8; attempt += 1) {
      const candidate = repairCognitiveReply(writerInput, attempt);
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      const candidateReview = reviewCognitiveReply({
        ...reviewArgs, draft: candidate,
      });
      const tokenSimilarity = jaccard(
        salientTokens(candidate), previousTokens,
      );
      const onlyRepetition = candidateReview.violations.length > 0
        && candidateReview.violations
          .every((v) => v === 'repeticion_semantica');
      const legitimateReask = onlyRepetition && tokenSimilarity < 0.72
        && (decision.action === memory.pendingAction
          || candidateReview.repetition.reason === 'misma_accion_y_objetivo');
      const violations = legitimateReask ? [] : candidateReview.violations;
      const score: [number, number, number] = [
        violations.filter((v) => v !== 'repeticion_semantica').length,
        violations.length,
        tokenSimilarity,
      ];
      const variant = (decision.replyPlan.explanationVariant + attempt) % 10;
      if (!best
        || score[0] < best.score[0]
        || (score[0] === best.score[0] && score[1] < best.score[1])
        || (score[0] === best.score[0] && score[1] === best.score[1]
          && score[2] < best.score[2])) {
        best = {
          draft: candidate,
          violations,
          fingerprint: candidateReview.fingerprint,
          variant,
          score,
        };
      }
      if (violations.length === 0) break;
    }
    if (best) {
      draft = best.draft;
      effectiveVariant = best.variant;
      review = {
        ...review,
        approved: best.violations.length === 0,
        violations: best.violations,
        fingerprint: best.fingerprint,
      };
    }
  }

  const thanksAfterHuman = decision.reasonCodes
    .includes('thanks_after_human_no_retransfer');
  // Cierre terminal: la oferta se suelta de inmediato; los hechos se
  // limpian al abrir el siguiente turno (cleanTerminalContext). Una
  // ejecución fallida no cierra: conserva contexto para la persona.
  const terminalClose = TERMINAL_PENDING_ACTIONS.has(decision.action)
    && (!decision.action.startsWith('execute_') || outcome?.ok === true);
  const nextMemory: CognitiveMemory = {
    ...memory,
    state: decision.state,
    facts,
    offeredSlots: terminalClose ? [] : memory.offeredSlots,
    pendingAction: decision.action,
    frustrationCount: thanksAfterHuman
      ? 0
      : frame.emotion.label === 'frustrated'
        || frame.emotion.label === 'angry'
        ? memory.frustrationCount + 1 : 0,
    confusionCount: frame.primaryIntent === 'confusion'
      || frame.emotion.label === 'confused'
      ? memory.confusionCount + 1 : memory.confusionCount,
    // La variante efectiva (incluida la de reparación) se persiste
    // acotada; la máquina la avanza al repreguntar la misma acción.
    explanationVariant: effectiveVariant % 10,
    lastIntent: frame.primaryIntent,
    lastMeaningSummary: frame.meaningSummary,
    recentReplies: [...memory.recentReplies, review.fingerprint].slice(-8),
    updatedAt: new Date().toISOString(),
  };
  await ports.store.save(
    input.tenantId, input.conversationId, nextMemory, transition.snapshot,
    {
      intent: frame.primaryIntent, action: decision.action,
      outcome: input.mode === 'shadow' ? 'shadow'
        : outcome ? (outcome.ok ? 'executed' : 'execution_failed') : 'replied',
    },
  );

  return {
    handled: input.mode === 'on',
    reply: input.mode === 'on' ? draft : null,
    frame, decision, outcome,
    reviewViolations: review.violations,
    reason: input.mode === 'shadow' ? 'shadow_only' : 'cognitive_reply',
  };
}
