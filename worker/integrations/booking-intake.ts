/**
 * Intake durable de agendado (raíz 2026-12-17).
 *
 * Antes cada turno reconstruía nombre/teléfono/correo/cobertura/visita
 * escaneando el historial: si un extractor no reconocía un dato en ese
 * turno, Inés lo volvía a pedir (o el dedupe lo volvía silencio).
 * Ahora el estado vive en D1 por tenant+conversación y solo avanza:
 * un campo poblado nunca se pierde ni se re-pregunta; solo una
 * corrección explícita lo sobrescribe. El historial queda como
 * respaldo/backfill, no como fuente de verdad.
 */
import type { IntegrationEnv } from './types';
import { nowIso } from './types';
import { validatePatientFullName } from '../lib/patient-name';

export type IntakeField =
  | 'fullName'
  | 'phone'
  | 'email'
  | 'coverage'
  | 'visitType';

export type IntakePendingQuestion =
  | 'slot'
  | 'fullName'
  | 'phone'
  | 'email'
  | 'coverage'
  | 'visitType'
  | 'confirmation'
  | null;

export interface BookingIntakeState {
  version: 1;
  slotDate: string | null;
  slotTime: string | null;
  slotLabel: string | null;
  fullName: string | null;
  phone: string | null;
  email: string | null;
  coverage: string | null;
  visitType: string | null;
  privacyConfirmedAt: string | null;
  pendingQuestion: IntakePendingQuestion;
  phase: 'collecting' | 'awaiting_confirmation' | 'booked' | 'cancelled';
  sources: Partial<Record<IntakeField | 'slot' | 'privacy', string>>;
  updatedAt: string | null;
}

export interface BookingIntakeEvent {
  fullName?: string | null;
  phone?: string | null;
  email?: string | null;
  coverage?: string | null;
  visitType?: string | null;
  slotDate?: string | null;
  slotTime?: string | null;
  slotLabel?: string | null;
  privacyConfirmed?: boolean;
  /** Rechazo/frustración: limpia slot+privacidad+pregunta, conserva datos. */
  clearSlot?: boolean;
  pendingQuestion?: IntakePendingQuestion;
  phase?: BookingIntakeState['phase'];
  /** Campos que la paciente corrigió explícitamente: sí sobrescriben. */
  corrections?: Partial<Record<IntakeField, boolean>>;
  source?: string;
  now?: Date;
}

export function emptyBookingIntake(): BookingIntakeState {
  return {
    version: 1,
    slotDate: null,
    slotTime: null,
    slotLabel: null,
    fullName: null,
    phone: null,
    email: null,
    coverage: null,
    visitType: null,
    privacyConfirmedAt: null,
    pendingQuestion: null,
    phase: 'collecting',
    sources: {},
    updatedAt: null,
  };
}

const FIELDS: IntakeField[] = [
  'fullName',
  'phone',
  'email',
  'coverage',
  'visitType',
];

/**
 * Campos OBLIGATORIOS del intake (decisión de Pandito 2026-12-19):
 * la visita (recurrente/primera vez) YA NO se pregunta ni se exige en
 * ninguna vía. Si la paciente la dice sola se guarda como dato
 * voluntario (sigue en FIELDS), pero nunca bloquea el avance ni la
 * confirmación.
 */
const REQUIRED_FIELDS: IntakeField[] = [
  'fullName',
  'phone',
  'email',
  'coverage',
];

function clean(value: string | null | undefined): string | null {
  const v = value?.trim();
  return v ? v : null;
}

/**
 * Una frase conversacional guardada por una versión vieja no es un
 * dato poblado: se descarta y el nombre vuelve a pendiente. Sin esto,
 * la monotonicidad del intake conservaba «Alguna recomendación» para
 * siempre aunque el extractor ya la rechazara.
 */
export function sanitizeBookingIntakeState(
  state: BookingIntakeState,
): BookingIntakeState {
  // Intakes viejos pudieron quedar esperando la visita: ese paso ya no
  // existe (2026-12-19), la pregunta pendiente se descarta y el flujo
  // avanza al siguiente dato obligatorio o a la confirmación.
  const base: BookingIntakeState =
    state.pendingQuestion === 'visitType'
      ? { ...state, pendingQuestion: null }
      : state;
  const fullName = validatePatientFullName(base.fullName);
  if (fullName === base.fullName) return base;
  const sources = { ...base.sources };
  if (!fullName) delete sources.fullName;
  return {
    ...base,
    fullName,
    sources,
    phase:
      !fullName && base.phase === 'awaiting_confirmation'
        ? 'collecting'
        : base.phase,
    pendingQuestion:
      !fullName && base.slotDate && base.phase !== 'booked' && base.phase !== 'cancelled'
        ? 'fullName'
        : base.pendingQuestion,
  };
}

/**
 * Reducer único y monotónico. Invariantes:
 * - campo poblado + evento sin ese campo = se conserva;
 * - campo poblado + valor distinto sin corrección = se conserva
 *   (un tercero o un extractor dudoso no pisa el dato bueno);
 * - corrección explícita = sobrescribe;
 * - cambiar de horario invalida la privacidad ya aceptada para el
 *   horario anterior (hay que confirmar el nuevo);
 * - cancelar/reservar limpia horario+privacidad+pregunta pendiente,
 *   pero conserva identidad/contacto para la siguiente cita.
 */
export function applyBookingIntakeEvent(
  previous: BookingIntakeState,
  event: BookingIntakeEvent,
): BookingIntakeState {
  const now = event.now ?? new Date();
  const sanitizedPrevious = sanitizeBookingIntakeState(previous);
  const next: BookingIntakeState = {
    ...sanitizedPrevious,
    sources: { ...sanitizedPrevious.sources },
  };
  const source = event.source ?? 'chat';
  for (const field of FIELDS) {
    const value =
      field === 'fullName'
        ? validatePatientFullName(event.fullName)
        : clean(event[field]);
    if (!value) continue;
    if (!next[field] || event.corrections?.[field]) {
      if (next[field] !== value) {
        next[field] = value;
        next.sources[field] = source;
      }
    }
  }
  const slotDate = clean(event.slotDate);
  const slotTime = clean(event.slotTime);
  let slotChangedFromPrevious = false;
  if (slotDate && slotTime) {
    const changed =
      next.slotDate !== slotDate || next.slotTime !== slotTime;
    if (changed) {
      slotChangedFromPrevious = Boolean(sanitizedPrevious.slotDate && sanitizedPrevious.slotTime);
      next.slotDate = slotDate;
      next.slotTime = slotTime;
      next.slotLabel = clean(event.slotLabel) ?? next.slotLabel;
      next.sources.slot = source;
      if (sanitizedPrevious.slotDate && sanitizedPrevious.slotTime) {
        next.privacyConfirmedAt = null;
        delete next.sources.privacy;
      }
      if (next.phase === 'booked' || next.phase === 'cancelled') {
        next.phase = 'collecting';
      }
    } else if (clean(event.slotLabel)) {
      next.slotLabel = clean(event.slotLabel);
    }
  }
  // Cambiar horario y traer consentimiento viejo en el MISMO evento no resucita privacidad.
  if (event.privacyConfirmed && !slotChangedFromPrevious && !next.privacyConfirmedAt) {
    next.privacyConfirmedAt = now.toISOString();
    next.sources.privacy = source;
  }
  if (event.clearSlot) {
    next.slotDate = null;
    next.slotTime = null;
    next.slotLabel = null;
    next.privacyConfirmedAt = null;
    next.pendingQuestion = null;
    delete next.sources.slot;
    delete next.sources.privacy;
    if (next.phase === 'awaiting_confirmation') next.phase = 'collecting';
  }
  if (event.pendingQuestion !== undefined) {
    next.pendingQuestion = event.pendingQuestion;
  }
  if (event.phase) next.phase = event.phase;
  if (next.phase === 'booked' || next.phase === 'cancelled') {
    next.slotDate = null;
    next.slotTime = null;
    next.slotLabel = null;
    next.privacyConfirmedAt = null;
    next.pendingQuestion = null;
    delete next.sources.slot;
    delete next.sources.privacy;
  } else if (
    next.slotDate &&
    REQUIRED_FIELDS.every((f) => next[f]) &&
    !next.privacyConfirmedAt
  ) {
    next.phase = 'awaiting_confirmation';
    if (next.pendingQuestion === null) next.pendingQuestion = 'confirmation';
  } else if (next.phase === 'awaiting_confirmation' && next.privacyConfirmedAt) {
    next.phase = 'collecting';
  }
  next.updatedAt = now.toISOString();
  return next;
}

/** Primer dato faltante en orden fijo; null = solo falta confirmar. */
export function nextMissingIntakeField(
  state: BookingIntakeState,
): IntakeField | 'slot' | 'confirmation' | null {
  if (!state.slotDate || !state.slotTime) return 'slot';
  for (const field of REQUIRED_FIELDS) {
    if (field === 'fullName' && !validatePatientFullName(state.fullName)) {
      return field;
    }
    if (!state[field]) return field;
  }
  if (!state.privacyConfirmedAt) return 'confirmation';
  return null;
}

export function intakeQuestionFor(
  missing: ReturnType<typeof nextMissingIntakeField>,
  slotLabel: string | null,
): string | null {
  switch (missing) {
    case 'fullName':
      return '👩 ¿Me deja su nombre completo?';
    case 'phone':
      return '📱 ¿Me deja su teléfono móvil?';
    case 'email':
      return '📧 ¿Me deja su correo electrónico? Es obligatorio para enviarle su confirmación y recordatorios.';
    case 'coverage':
      return '🏥 ¿Es paciente de RED MEDICA o particular?';
    case 'confirmation':
      return slotLabel
        ? `¿Confirmo su cita del ${slotLabel} y el aviso de privacidad? Responda Sí.`
        : '¿Confirmo el aviso de privacidad para continuar? Responda Sí.';
    case 'slot':
      return '¿Qué día y horario le acomoda para su chequeo?';
    default:
      return null;
  }
}

/**
 * Expiración suave: un intake incompleto de hace >7 días no debe
 * resucitar horario/privacidad viejos. Identidad/contacto se quedan
 * (son de la paciente), horario y consentimiento se piden de nuevo.
 */
export function expireStaleBookingIntake(
  state: BookingIntakeState,
  now = new Date(),
  maxAgeMs = 7 * 24 * 60 * 60 * 1000,
): BookingIntakeState {
  if (!state.updatedAt) return state;
  const updated = Date.parse(state.updatedAt);
  if (!Number.isFinite(updated) || now.getTime() - updated <= maxAgeMs) {
    return state;
  }
  return {
    ...state,
    slotDate: null,
    slotTime: null,
    slotLabel: null,
    privacyConfirmedAt: null,
    pendingQuestion: null,
    phase: 'collecting',
    sources: Object.fromEntries(
      Object.entries(state.sources).filter(
        ([k]) => k !== 'slot' && k !== 'privacy',
      ),
    ) as BookingIntakeState['sources'],
  };
}

export const BOOKING_INTAKES_DDL = `CREATE TABLE IF NOT EXISTS booking_intakes (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  state_json TEXT NOT NULL DEFAULT '{}',
  phase TEXT NOT NULL DEFAULT 'collecting'
    CHECK (phase IN ('collecting','awaiting_confirmation','booked','cancelled')),
  pending_question TEXT,
  slot_date TEXT,
  slot_time TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (tenant_id, conversation_id)
)`;

function parseState(raw: string | null | undefined): BookingIntakeState {
  if (!raw) return emptyBookingIntake();
  try {
    const parsed = JSON.parse(raw) as Partial<BookingIntakeState>;
    return sanitizeBookingIntakeState({
      ...emptyBookingIntake(),
      ...parsed,
      version: 1,
      sources:
        parsed.sources && typeof parsed.sources === 'object'
          ? parsed.sources
          : {},
    });
  } catch {
    return emptyBookingIntake();
  }
}

/**
 * Carga el intake durable. Si la tabla aún no existe (deploy antes
 * que migración), la crea: el código nunca debe depender de que la
 * migración haya corrido para no repetir datos. Cualquier error de
 * DB devuelve estado vacío y el flujo histórico sigue de respaldo.
 */
export async function loadBookingIntake(
  env: IntegrationEnv,
  tenantId: string,
  conversationId: string | null | undefined,
): Promise<BookingIntakeState> {
  if (!conversationId) return emptyBookingIntake();
  const query = () =>
    env.DB.prepare(
      `SELECT state_json FROM booking_intakes
        WHERE tenant_id = ? AND conversation_id = ?`,
    )
      .bind(tenantId, conversationId)
      .first<{ state_json: string }>();
  try {
    const row = await query();
    return expireStaleBookingIntake(parseState(row?.state_json));
  } catch {
    try {
      await env.DB.prepare(BOOKING_INTAKES_DDL).run();
      const row = await query();
      return expireStaleBookingIntake(parseState(row?.state_json));
    } catch (err) {
      // Nunca silencioso (auditoría 2026-12-17: tabla vacía en prod
      // sin forma de saber si era deploy o fallo): solo nombre del
      // error, jamás datos de la paciente.
      console.error(
        '[booking-intake] cargar falló:',
        err instanceof Error ? err.name : 'unknown',
      );
      return emptyBookingIntake();
    }
  }
}

export async function saveBookingIntake(
  env: IntegrationEnv,
  tenantId: string,
  conversationId: string | null | undefined,
  state: BookingIntakeState,
): Promise<void> {
  if (!conversationId) return;
  state = sanitizeBookingIntakeState(state);
  const upsert = () =>
    env.DB.prepare(
      `INSERT INTO booking_intakes
         (tenant_id, conversation_id, state_json, phase, pending_question,
          slot_date, slot_time, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(tenant_id, conversation_id) DO UPDATE SET
         state_json = excluded.state_json,
         phase = excluded.phase,
         pending_question = excluded.pending_question,
         slot_date = excluded.slot_date,
         slot_time = excluded.slot_time,
         updated_at = excluded.updated_at`,
    )
      .bind(
        tenantId,
        conversationId,
        JSON.stringify(state),
        state.phase,
        state.pendingQuestion,
        state.slotDate,
        state.slotTime,
        state.updatedAt ?? nowIso(),
      )
      .run();
  try {
    await upsert();
  } catch {
    try {
      await env.DB.prepare(BOOKING_INTAKES_DDL).run();
      await upsert();
    } catch (err) {
      // Persistir es mejora de raíz, no debe tumbar la respuesta:
      // el escaneo de historial sigue como respaldo este turno.
      // Pero no en silencio: solo nombre del error, sin PII.
      console.error(
        '[booking-intake] guardar falló:',
        err instanceof Error ? err.name : 'unknown',
      );
    }
  }
}
