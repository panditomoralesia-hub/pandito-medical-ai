/**
 * Creación / cancelación / reagendado de citas — PANDITO MEDICAL AI.
 *
 * Anti-sobreposición atómica:
 * 1. Se revalida la disponibilidad en el servidor (nunca se confía en el
 *    cliente) con getAvailability() justo antes de insertar.
 * 2. La cita y sus appointment_slots (celdas atómicas de 5 min, duración+buffers) se
 *    insertan en UN batch D1 (transacción). UNIQUE(doctor_id, slot_start)
 *    es el candado: si dos reservas simultáneas pelean el mismo horario,
 *    una gana y la otra viola el UNIQUE, su batch completo se revierte
 *    (sin cita huérfana ni jobs) y respondemos 409 slot_taken.
 * 3. Cancelar/reagendar borra los slots viejos en el mismo batch que
 *    actualiza la cita: el horario se libera atómicamente.
 *
 * Manage token: aleatorio de 32 bytes (base64url); en DB solo su hash
 * SHA-256 (appointments.manage_token_hash). El esquema no trae columna de
 * expiración, así que la vigencia se deriva: el enlace sirve hasta
 * 7 días después del fin de la cita (al reagendar se extiende solo).
 * Si el coordinador agrega manage_token_expires_at, se cambia aquí.
 *
 * REVIEW-3 #2 (token fuera de notification_jobs): el token en claro
 * NUNCA se persiste en payload_json ni en ninguna fila. El payload de
 * los jobs lleva solo appointmentId + folio (code) y datos de la cita;
 * jobStatements además sanea cualquier clave manage* que un caller
 * intente colar. Consecuencia honesta de UX: la variable {{manage_url}}
 * de las plantillas ya no puede llevar el enlace personal en
 * confirmación/recordatorios que salen por cron (el procesador no
 * conoce el token, solo su hash): notifications.ts cae a la URL
 * genérica de reserva del tenant y el aviso lleva el folio. El enlace
 * personal /manage/<token> se entrega SOLO en memoria en el momento
 * de reservar: el comprobante web (respuesta 201 de POST
 * /appointments, ver routes/public.ts) y la respuesta inmediata de
 * Messenger/IA. La paciente debe guardarlo; si lo pierde, el
 * consultorio la atiende con su folio. Alternativa futura si se
 * quiere el enlace en recordatorios: cifrar el token (AES-GCM) en una
 * columna aparte y descifrar al enviar, nunca en claro en payload.
 *
 * REVIEW-3 #3 (paciente): desde lo público nunca se sobrescribe el
 * nombre/teléfono/correo de un paciente existente sin verificación de
 * identidad; a lo sumo se rellenan campos vacíos, y esa mutación va
 * dentro del mismo batch que crea la cita (ver resolvePatientForBooking).
 *
 * Cierre booking (sin migración nueva):
 * - Paciente NUEVO tampoco se inserta antes del batch: su INSERT viaja
 *   en el mismo batch que la cita/lista de espera, así un batch que
 *   truena (slot_taken, folio, correo en carrera) no deja paciente
 *   huérfano sin cita ni consentimiento.
 * - Lista de espera: el INSERT va guardado con NOT EXISTS del duplicado
 *   en espera (por paciente o por contacto: correo, o teléfono sin
 *   correo) y consents/auditoría condicionados a que la fila entró;
 *   dos POST simultáneos idénticos ya no duplican aunque no haya
 *   UNIQUE en el esquema (D1 serializa los batch; la perdedora
 *   inserta 0 filas y devuelve la fila ganadora; el INSERT de su
 *   paciente nueva lleva la misma guarda, así que ni nace huérfana
 *   ni queda visible entre el batch y una limpieza posterior).
 * - Idempotency-Key del cliente al crear cita: el id de la cita se
 *   deriva determinista de tenant+clave (la PK es el candado, sin
 *   columna nueva). Reintento idéntico = replay de la cita original
 *   sin duplicar ni re-consentir; misma clave con datos distintos =
 *   409 idempotency_conflict. El manage token NO se reemite en el
 *   replay (en DB solo vive su hash): va vacío y manda el folio.
 * - Colisión de folio (UNIQUE appointments.code) o de hash de token:
 *   se regenera y se reintenta dentro de la misma petición; ya no se
 *   disfraza de slot_taken. Solo el UNIQUE de appointment_slots es
 *   slot_taken (o replay si la ganadora era el mismo reintento).
 * - Automations: BookingOptions.notificationJobFilter (predicado
 *   kind+canal del servidor) filtra los jobs ANTES del batch; el
 *   aviso apagado ni nace 'pending', así el cron no puede
 *   reclamarlo entre el commit y una cancelación posterior. Sin
 *   opción van todos (pública/admin/DeepSeek hoy, sin cambio).
 *
 * REVIEW-3 #4/#5 (medios): cancelar/reagendar llevan guarda de estado
 * + starts_at leído dentro del batch y todos los statements
 * secundarios van condicionados a que la guarda haya ganado, para que
 * una carrera cancelar-vs-reagendar no resucite slots ni avisos. La
 * idempotency_key de los jobs incluye una generación por operación,
 * así reagendar A->B->A no choca con los jobs cancelados del horario
 * original (antes: falso 409 slot_taken). Cierre: el UPDATE principal
 * también exige el updated_at leído (sin eso, un A->B->A entre la
 * lectura y el batch dejaba pasar una escritura vieja), la guarda se
 * distingue con un sello único sub-ms por operación (sin eso, doble
 * cancelar/reagendar en el mismo milisegundo ejecutaba los
 * secundarios de la perdedora), reagendar al mismo horario es no-op
 * idempotente, y tras cancelar/reagendar se refresca
 * external_busy_slots para que el espejo de Google no deje el lugar
 * liberado bloqueado como ocupado fantasma.
 *
 * Google Calendar (espejo opcional, decisión de Pandito): tras crear /
 * cancelar / reagendar se dispara un hook NO bloqueante hacia
 * integrations/google-calendar (syncAppointment) si el módulo existe.
 * Si falla o no está conectado, la cita local manda y NO se revierte.
 *
 * Lista de espera (P0): al cancelar/reagendar por enlace manage, el
 * horario liberado se ofrece en el MISMO batch a la primera espera
 * FIFO compatible (fecha local/servicio, y clínica/doctora/hora si la
 * espera las fijó), con consentimiento y canal alcanzable. La espera
 * pasa a 'contacted' con un claim guardado y nacen jobs
 * waitlist_available idempotentes por evento de liberación; el job va
 * sin appointment_id (la cita liberada puede estar cancelada y el
 * procesador no debe tratarlo como aviso obsoleto de esa cita) y con
 * releasedAppointmentId en payload para despacho inmediato acotado.
 * Messenger respeta la ventana de 24 h en notifications y, si no
 * puede salir, ese procesador rescata por correo cuando hay correo y
 * consentimiento. El espacio NO se aparta para la espera.
 *
 * Sin WhatsApp: canales de aviso solo 'email' | 'messenger' | 'both'.
 */

import { PRIVACY_NOTICE_VERSION } from '../lib/legal-version';
import {
  patientNameForDisplay,
  validatePatientFullName,
} from '../lib/patient-name';
import { deriveManageToken, strongManageSecret } from './manage-token';
import type { Env } from '../lib/types';
import {
  DEFAULT_TIMEZONE,
  GRID_SLOT_MINUTES,
  MINUTE_MS,
  getAvailability,
  isBookableStart,
  isValidDate,
  localDateOf,
  parseBookingConfig,
  slotStartsFor,
  utcToZonedParts,
  zonedTimeToUtc,
  type BookingConfig,
} from './availability';

export type NotifyChannel = 'email' | 'messenger' | 'both';
/**
 * Cobertura declarada en la reserva web (migración 0011, columnas
 * appointments.coverage / visit_type, ambas NULLABLES): 'red_medica'
 * = RED MÉDICA (institución de gobierno o seguro comprado),
 * 'particular' = paga por su cuenta. Solo la ruta pública los
 * captura; admin/Messenger/holds dejan NULL (no declarado).
 */
export type AppointmentCoverage = 'red_medica' | 'particular';
export type AppointmentVisitType = 'primera_vez' | 'recurrente';

export const APPOINTMENT_COVERAGES: readonly AppointmentCoverage[] = [
  'red_medica',
  'particular',
];
export const APPOINTMENT_VISIT_TYPES: readonly AppointmentVisitType[] = [
  'primera_vez',
  'recurrente',
];

/**
 * Valida coverage/visitType si vienen (ausentes = null, válido):
 * un valor fuera del enum es 400 con código propio, nunca se guarda
 * recortado ni se ignora en silencio. Misma defensa en runtime que
 * assertBookingInputBasics para callers que se salten el tipo.
 */
function assertCoverageVisitType(input: {
  coverage?: unknown;
  visitType?: unknown;
}): void {
  if (
    input.coverage !== undefined &&
    input.coverage !== null &&
    !(APPOINTMENT_COVERAGES as readonly unknown[]).includes(input.coverage)
  ) {
    throw new BookingError(
      400,
      'invalid_coverage',
      'Cobertura no válida: indica red_medica o particular.',
    );
  }
  if (
    input.visitType !== undefined &&
    input.visitType !== null &&
    !(APPOINTMENT_VISIT_TYPES as readonly unknown[]).includes(input.visitType)
  ) {
    throw new BookingError(
      400,
      'invalid_visit_type',
      'Tipo de visita no válido: indica primera_vez o recurrente.',
    );
  }
}
export type AppointmentStatus =
  | 'pending'
  | 'reserved'
  | 'confirmed'
  | 'waiting'
  | 'in_consultation'
  | 'completed'
  | 'cancelled'
  | 'no_show';

export class BookingError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = 'BookingError';
  }
}

const slotTaken = () =>
  new BookingError(
    409,
    'slot_taken',
    'Ese horario acaba de ocuparse. Elige otro, por favor.',
  );

/**
 * Validación en runtime de lo que el tipo promete: los callers de
 * hoy validan (zod en pública, consentConfirmed en DeepSeek), pero
 * el motor no debe fabricar consentimientos ni jobs de un canal
 * imposible si un caller futuro pasa consent=false o
 * notifyChannel='whatsapp' saltándose el tipo. Sin WhatsApp.
 */
function assertBookingInputBasics(input: {
  patient?: { fullName?: unknown } | null;
  notifyChannel?: unknown;
  consent?: unknown;
}): void {
  if (!input || input.consent !== true) {
    throw new BookingError(
      400,
      'consent_required',
      'Necesitamos tu consentimiento para registrar la cita y enviarte avisos.',
    );
  }
  if (
    input.notifyChannel !== 'email' &&
    input.notifyChannel !== 'messenger' &&
    input.notifyChannel !== 'both'
  ) {
    throw new BookingError(
      400,
      'invalid_notify_channel',
      'Canal de avisos no válido (solo correo o Messenger).',
    );
  }
  const fullName = validatePatientFullName(input.patient?.fullName);
  if (!fullName) {
    throw new BookingError(400, 'invalid_patient', 'Escribe tu nombre completo.');
  }
  // Normaliza una sola vez para que waitlist/resolve no guarden la
  // variante cruda que el validador ya limpió.
  (input.patient as { fullName: string }).fullName = fullName;
}

function assertPatientFullName(patient: { fullName?: unknown } | null | undefined): string {
  const fullName = validatePatientFullName(patient?.fullName);
  if (!fullName) {
    throw new BookingError(400, 'invalid_patient', 'Escribe tu nombre completo.');
  }
  return fullName;
}

/**
 * Correo de paciente: OBLIGATORIO en el motor sin excepción de
 * canal (decisión de Pandito 2026-12-15): también con avisos solo
 * por Messenger, sin correo válido no nace la cita. La lista de
 * espera conserva su regla por canal (addToWaitlist).
 */
function assertPatientEmailRequired(input: {
  patient?: { email?: unknown } | null;
  notifyChannel?: unknown;
}): void {
  void input.notifyChannel;
  if (!cleanEmail(input.patient?.email as string | undefined)) {
    throw new BookingError(
      400,
      'email_required',
      'Escribe un correo válido: es obligatorio para registrar tu cita, aunque elijas avisos por Messenger.',
    );
  }
}

/* ------------------------------------------------------------------ */
/* Utilidades puras                                                    */
/* ------------------------------------------------------------------ */

export function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  // México: quita lada país 52 si viene con 12 dígitos.
  return digits.length === 12 && digits.startsWith('52') ? digits.slice(2) : digits;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

// Sin caracteres ambiguos (0/O, 1/I/L) para dictar el folio por teléfono.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Folio legible tipo PM-7K3QX9. */
export function generateAppointmentCode(
  random: () => number = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32,
): string {
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
  }
  return `PM-${suffix}`;
}

export function generateManageToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(token),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Vigencia del enlace /manage: hasta 7 días después del fin de la cita. */
export function manageTokenExpiresAt(endsAtIso: string): string {
  const endMs = new Date(endsAtIso).getTime();
  // ends_at corrupto: vigencia epoch (vencido), nunca RangeError ni
  // un enlace eterno por comparar contra NaN.
  if (Number.isNaN(endMs)) return new Date(0).toISOString();
  return new Date(endMs + 7 * 24 * 60 * MINUTE_MS).toISOString();
}

export function isManageTokenExpired(endsAtIso: string, now: Date): boolean {
  // Fail-closed: fin no parseable = enlace vencido, no vigente.
  return !(now.getTime() <= new Date(manageTokenExpiresAt(endsAtIso)).getTime());
}

export interface PlannedJob {
  /** Clave de plantilla (worker/integrations/templates.ts, agente 7). */
  templateKey: string;
  /**
   * Momento lógico: distingue recordatorio de la mañana del mismo día
   * vs 2 h (misma plantilla). `reminder_24h` se conserva como clave
   * interna histórica para no romper automatizaciones ya guardadas;
   * ya NO significa «24 h antes» ni sale la noche anterior.
   */
  kind:
    | 'confirmation'
    | 'reminder_24h'
    | 'reminder_2h'
    | 'rescheduled'
    | 'cancelled'
    | 'waitlist_available';
  channel: 'email' | 'messenger';
  scheduledAt: string;
}

export type NotificationJobKind = PlannedJob['kind'];

/**
 * Filtro opcional de automations aplicado ANTES de insertar los
 * jobs en el batch de la cita: devuelve true si el aviso
 * (kind+canal) está permitido. Sin filtro (pública/admin/DeepSeek
 * hoy) se insertan todos, comportamiento de siempre. Con filtro,
 * el job apagado ni siquiera nace 'pending', así el cron no puede
 * reclamarlo en la ventana entre el commit y una cancelación
 * posterior (carrera automations de la recepcionista IA). Uso
 * previsto desde DeepSeek, con su snapshot de settings.automations
 * leído antes de reservar:
 *   notificationJobFilter: (job) =>
 *     automationAllowsNotification(automations, job.kind, job.channel)
 * Es opción del servidor (BookingOptions), nunca dato del cliente:
 * la paciente no puede apagar ni encender avisos desde el POST.
 */
export type NotificationJobFilter = (job: PlannedJob) => boolean;

/**
 * Aplica el filtro de automations a los jobs planeados. Sin filtro
 * devuelve la lista tal cual. Fail-closed por job: si el predicado
 * truena, ese aviso no se inserta (no sale un aviso que la regla
 * quizá apagó) pero la reserva no se cae por un error del filtro.
 */
export function filterPlannedNotificationJobs(
  jobs: PlannedJob[],
  filter?: NotificationJobFilter,
): PlannedJob[] {
  if (!filter) return jobs;
  return jobs.filter((job) => {
    try {
      return filter(job) === true;
    } catch {
      return false;
    }
  });
}

/** Recordatorio principal: 9:00 a. m. local del MISMO día de la cita. */
export const SAME_DAY_REMINDER_LOCAL_TIME = '09:00';
/** Ningún recordatorio se programa antes de las 8:00 ni desde las 21:00 local. */
export const REMINDER_SAFE_START_LOCAL_TIME = '08:00';
export const REMINDER_SAFE_END_LOCAL_TIME = '21:00';

function validTimeZoneOrDefault(timeZone: string | null | undefined): string {
  const candidate = typeof timeZone === 'string' ? timeZone.trim() : '';
  if (!candidate) return DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date(0));
    return candidate;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

/**
 * Momentos de recordatorio (decisión de Pandito, 2026-12-16):
 * 1) mañana del mismo día, 9:00 a. m. local — nunca la noche anterior;
 * 2) 2 h antes si todavía sirve y cae en horario decente.
 * El de la mañana solo nace si aún no pasa, deja >=3 h para prepararse
 * y no queda pegado al de 2 h (al menos 1 h entre ambos). Para citas
 * muy temprano/tarde, el de 2 h se acota a 8:00–21:00 local del mismo
 * día; si al acotarlo ya no deja 15 min, se omite en vez de despertar
 * a la paciente de madrugada.
 */
export function reminderScheduleMs(
  startsAtIso: string,
  now: Date,
  timeZone: string = DEFAULT_TIMEZONE,
): { morningMs: number | null; twoHoursMs: number | null } {
  const startMs = new Date(startsAtIso).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(now.getTime())) {
    return { morningMs: null, twoHoursMs: null };
  }
  const tz = validTimeZoneOrDefault(timeZone);
  const startDate = localDateOf(new Date(startMs), tz);
  const safeStartMs = zonedTimeToUtc(startDate, REMINDER_SAFE_START_LOCAL_TIME, tz).getTime();
  const safeEndMs = zonedTimeToUtc(startDate, REMINDER_SAFE_END_LOCAL_TIME, tz).getTime();
  let twoHoursMs = Math.min(
    Math.max(startMs - 2 * 60 * MINUTE_MS, safeStartMs),
    safeEndMs,
  );
  if (twoHoursMs <= now.getTime() || startMs - twoHoursMs < 15 * MINUTE_MS) {
    twoHoursMs = Number.NaN;
  }
  const morningMs = zonedTimeToUtc(startDate, SAME_DAY_REMINDER_LOCAL_TIME, tz).getTime();
  const morningUseful =
    morningMs > now.getTime() &&
    startMs - morningMs >= 3 * 60 * MINUTE_MS &&
    (!Number.isFinite(twoHoursMs) || twoHoursMs - morningMs >= 60 * MINUTE_MS);
  return {
    morningMs: morningUseful ? morningMs : null,
    twoHoursMs: Number.isFinite(twoHoursMs) ? twoHoursMs : null,
  };
}

/**
 * Jobs de aviso de una cita: confirmación inmediata + recordatorio
 * 9:00 a. m. del mismo día + recordatorio 2 h antes (si aplica), por
 * cada canal elegido. Ya no hay recordatorio 24 h / noche anterior.
 */
export function planNotificationJobs(
  startsAtIso: string,
  notifyChannel: NotifyChannel,
  now: Date,
  kind: 'created' | 'rescheduled' = 'created',
  timeZone: string = DEFAULT_TIMEZONE,
): PlannedJob[] {
  const channels: ('email' | 'messenger')[] =
    notifyChannel === 'both' ? ['email', 'messenger'] : [notifyChannel];
  const reminders = reminderScheduleMs(startsAtIso, now, timeZone);
  const plan: { templateKey: string; kind: PlannedJob['kind']; atMs: number }[] = [
    {
      templateKey:
        kind === 'created' ? 'appointment_confirmation' : 'appointment_rescheduled',
      kind: kind === 'created' ? 'confirmation' : 'rescheduled',
      atMs: now.getTime(),
    },
    ...(reminders.morningMs === null
      ? []
      : [{
          templateKey: 'appointment_reminder',
          kind: 'reminder_24h' as const,
          atMs: reminders.morningMs,
        }]),
    ...(reminders.twoHoursMs === null
      ? []
      : [{
          templateKey: 'appointment_reminder',
          kind: 'reminder_2h' as const,
          atMs: reminders.twoHoursMs,
        }]),
  ];
  const jobs: PlannedJob[] = [];
  for (const item of plan) {
    for (const channel of channels) {
      jobs.push({
        templateKey: item.templateKey,
        kind: item.kind,
        channel,
        scheduledAt: new Date(item.atMs).toISOString(),
      });
    }
  }
  return jobs;
}

export function isUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /UNIQUE constraint failed/i.test(message);
}

/**
 * Qué UNIQUE tronó en el batch de crear cita. Importa porque no todo
 * UNIQUE es "horario ocupado": una colisión de folio (appointments.code,
 * 30^6 combinaciones) o del hash del manage token se resuelve
 * regenerando y reintentando en la misma petición, y la del correo
 * del paciente (uq_patients_tenant_email) re-resolviendo al paciente
 * ganador. Solo appointment_slots es slot_taken de verdad.
 * D1/SQLite nombra la columna (appointments.code) o el índice
 * (index 'uq_patients_tenant_email') en el mensaje.
 */
export type UniqueViolationTarget =
  | 'slot'
  | 'code'
  | 'appointment_id'
  | 'manage_token'
  | 'patient'
  | 'other';

export function uniqueViolationTarget(error: unknown): UniqueViolationTarget | null {
  if (!isUniqueViolation(error)) return null;
  const message = error instanceof Error ? error.message : String(error);
  if (/appointment_slots/i.test(message)) return 'slot';
  if (/appointments\.code/i.test(message)) return 'code';
  if (/appointments\.id\b/i.test(message)) return 'appointment_id';
  if (/manage_token_hash/i.test(message)) return 'manage_token';
  if (/patients|uq_patients/i.test(message)) return 'patient';
  return 'other';
}

/* ------------------------------------------------------------------ */
/* Idempotency-Key del cliente al crear cita (sin migración)           */
/* ------------------------------------------------------------------ */

/**
 * Valida la clave de idempotencia que manda el cliente (header
 * Idempotency-Key o body idempotencyKey). Ausente/vacía = null (flujo
 * de siempre). Presente pero débil o con caracteres raros = 400: no
 * se ignora en silencio, porque el cliente creería que su reintento
 * está protegido y no lo estaría. Mínimo 16 caracteres seguros: la
 * clave debe ser un UUID o equivalente generado por el cliente, no
 * un contador ("1", "reserva-1") que otra persona pueda adivinar.
 */
export function normalizeBookingIdempotencyKey(
  raw: string | null | undefined,
): string | null {
  if (raw == null) return null;
  const key = raw.trim();
  if (!key) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{15,127}$/.test(key)) {
    throw new BookingError(
      400,
      'invalid_idempotency_key',
      'Clave de idempotencia no válida (16-128 caracteres seguros).',
    );
  }
  return key;
}

/**
 * Id determinista de la cita para una Idempotency-Key: UUID con forma
 * v5 derivado de SHA-256(tenantId + clave). Sin columna nueva, la PK
 * de appointments es el candado atómico: dos POST simultáneos con la
 * misma clave intentan insertar el MISMO id y solo uno gana; el
 * reintento posterior encuentra la fila por id y la devuelve como
 * replay. Tenant-scoped: la misma clave en otro consultorio deriva
 * otro id y ni colisiona ni filtra. La clave en claro no se guarda
 * en ninguna fila ni en auditoría.
 */
export async function bookingIdempotencyAppointmentId(
  tenantId: string,
  idempotencyKey: string,
): Promise<string> {
  const hex = await hashToken(`pandito-booking-idempotency:v1:${tenantId}:${idempotencyKey}`);
  const variant = '89ab'[parseInt(hex[16], 16) % 4];
  return (
    `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-` +
    `${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
  );
}

/**
 * Claves que jamás deben persistirse en notification_jobs.payload_json
 * (REVIEW-3 #2): el manage token en claro daría control total de la
 * cita a quien lea la DB, un respaldo o un log admin.
 */
const FORBIDDEN_PAYLOAD_KEYS = [
  'managePath',
  'manage_path',
  'manageUrl',
  'manage_url',
  'manageToken',
  'manage_token',
] as const;

/**
 * Clave prohibida en payload_json: cualquier variante de manage*
 * (manageToken, manage_token, Manage-Url, managePath…) o booking_url
 * (enlace arbitrario = phishing en un aviso "del consultorio").
 * Misma regla que integrations/notifications.ts al encolar: booking
 * sanea al crear el job y notifications sanea otra vez.
 */
function isForbiddenPayloadKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  return (
    normalized.startsWith('manage') ||
    normalized === 'bookingurl' ||
    (FORBIDDEN_PAYLOAD_KEYS as readonly string[]).includes(key)
  );
}

function sanitizePayloadValue(value: unknown): unknown {
  if (typeof value === 'string') {
    // Un token pegado dentro de un texto tampoco se persiste.
    return value.replace(/(\/manage\/)[A-Za-z0-9._~-]+/g, '$1[redactado]');
  }
  if (Array.isArray(value)) return value.map(sanitizePayloadValue);
  if (value && typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (!isForbiddenPayloadKey(k)) clean[k] = sanitizePayloadValue(v);
    }
    return clean;
  }
  return value;
}

/**
 * Copia del payload sin ninguna clave de manage token/enlace personal
 * (recursivo: anidados y variantes de caso/separador también salen;
 * no muta el original).
 */
export function sanitizeNotificationPayload(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  return sanitizePayloadValue(payload) as Record<string, unknown>;
}

/**
 * Clave de idempotencia de un job. Incluye `generation` (un nonce por
 * operación crear/cancelar/reagendar): sin ella, reagendar de vuelta
 * al horario original (A->B->A) repetía la clave de los recordatorios
 * cancelados y el UNIQUE revertía todo el batch con falso slot_taken
 * (REVIEW-3 #5). Dentro de una misma operación la clave sigue siendo
 * determinista por cita+kind+canal+momento.
 */
export function notificationIdempotencyKey(
  appointmentId: string,
  job: PlannedJob,
  generation: string,
): string {
  return `${appointmentId}:${job.kind}:${job.channel}:${job.scheduledAt}:${generation}`;
}

/* ------------------------------------------------------------------ */
/* Hook opcional Google Calendar (no bloqueante)                       */
/* ------------------------------------------------------------------ */

export interface CalendarSyncEvent {
  action: 'created' | 'cancelled' | 'rescheduled';
  tenantId: string;
  appointmentId: string;
  doctorId: string;
  clinicId: string;
  startsAt: string;
  endsAt: string;
  googleEventId: string | null;
}

export type CalendarSyncHook = (event: CalendarSyncEvent) => Promise<void>;

export interface BookingOptions {
  env?: Env;
  /** Para no perder el hook al terminar la respuesta (ctx.waitUntil). */
  ctx?: ExecutionContext;
  /** Inyectable en pruebas / si el coordinador prefiere cablearlo a mano. */
  syncHook?: CalendarSyncHook;
  now?: Date;
  /** Hash de IP para consentimientos/auditoría (nunca IP en claro). */
  ipHash?: string | null;
  userAgent?: string | null;
  /**
   * Filtro de automations (ver NotificationJobFilter): los jobs que
   * no pasen no se insertan en el batch. Aplica a crear/cancelar/
   * reagendar según lo que pase el caller; sin opción, todos.
   */
  notificationJobFilter?: NotificationJobFilter;
}

function fireCalendarSync(event: CalendarSyncEvent, opts: BookingOptions): void {
  const run = async () => {
    const action =
      event.action === 'created'
        ? 'create'
        : event.action === 'rescheduled'
          ? 'update'
          : 'delete';
    try {
      if (opts.syncHook) {
        await opts.syncHook(event);
      } else if (opts.env) {
        // Import dinámico: si el módulo de integraciones (agente 7) no
        // existe o Google no está conectado, la cita local manda.
        // Interfaz de agente 7: syncAppointment(env, appointmentId, action)
        // con action 'create' | 'update' | 'delete' | 'upsert'.
        // @ts-ignore - módulo opcional de integraciones (agente 7)
        const mod = await import('../integrations/google-calendar').catch(() => null);
        const fn = mod?.syncAppointment as
          | ((env: Env, appointmentId: string, action: string) => Promise<unknown>)
          | undefined;
        if (typeof fn === 'function') {
          await fn(opts.env, event.appointmentId, action);
        }
      }
    } catch {
      // Espejo opcional: un fallo de Google jamás revierte la cita local.
    }
    // Tras cancelar/reagendar hay que refrescar external_busy_slots
    // (igual que routes/admin.ts tras 'delete'): si no, el ocupado
    // fantasma del horario viejo sigue bloqueando el lugar liberado
    // hasta el cron, aunque appointment_slots ya se borraron en el
    // batch. Se intenta SIEMPRE que haya env —también si el sync
    // tronó o vino por syncHook— porque el refresco reimporta la
    // verdad de Google: si el borrado/movimiento falló allá, el
    // ocupado vuelve y el lugar sigue bloqueado (fail-closed); si
    // funcionó, el fantasma desaparece. Sin env (hook manual en
    // pruebas) el hook es responsable del refresco. Al crear no hace
    // falta: los slots locales ya bloquean ese horario. Es
    // best-effort en waitUntil: si freeBusy falla, syncBusySlots
    // conserva los ocupados previos y el cron reconcilia después.
    if (action !== 'create' && opts.env) {
      try {
        // @ts-ignore - módulo opcional de integraciones (agente 7)
        const mod = await import('../integrations/google-calendar').catch(() => null);
        const refresh = mod?.syncBusySlots as
          | ((env: Env, tenantId: string, doctorId: string) => Promise<unknown>)
          | undefined;
        if (typeof refresh === 'function') {
          await refresh(opts.env, event.tenantId, event.doctorId);
        }
      } catch {
        // Refresco opcional: la cita local ya quedó; manda el cron.
      }
    }
  };
  const promise = run();
  if (opts.ctx) opts.ctx.waitUntil(promise);
  else void promise;
}

/* ------------------------------------------------------------------ */
/* Filas de DB                                                         */
/* ------------------------------------------------------------------ */

export interface TenantRow {
  id: string;
  slug: string;
  name: string;
  status: string;
  timezone: string;
  is_demo: number;
}

interface ServiceRow {
  id: string;
  tenant_id: string;
  clinic_id: string | null;
  doctor_id: string | null;
  name: string;
  price_cents: number;
  currency: string;
  duration_minutes: number;
  buffer_before_minutes: number;
  buffer_after_minutes: number;
  is_active: number;
}

export interface AppointmentRow {
  id: string;
  tenant_id: string;
  clinic_id: string;
  doctor_id: string;
  service_id: string;
  patient_id: string;
  code: string;
  starts_at: string;
  ends_at: string;
  status: AppointmentStatus;
  notify_channel: NotifyChannel;
  google_event_id: string | null;
  price_cents: number;
  currency: string;
  created_at: string;
  updated_at: string;
}

export async function getTenantBySlug(
  db: D1Database,
  slug: string,
): Promise<TenantRow | null> {
  return db
    .prepare(
      `SELECT id, slug, name, status, timezone, is_demo FROM tenants WHERE slug = ?`,
    )
    .bind(slug)
    .first<TenantRow>();
}

export async function requireTenant(db: D1Database, slug: string): Promise<TenantRow> {
  const tenant = await getTenantBySlug(db, slug);
  if (!tenant || tenant.status === 'suspended' || tenant.status === 'cancelled') {
    throw new BookingError(404, 'tenant_not_found', 'Consultorio no encontrado.');
  }
  return tenant;
}

export async function getBookingConfig(
  db: D1Database,
  tenantId: string,
): Promise<BookingConfig> {
  const row = await db
    .prepare(`SELECT value FROM settings WHERE tenant_id = ? AND key = 'booking'`)
    .bind(tenantId)
    .first<{ value: string }>();
  return parseBookingConfig(row?.value ?? null);
}

async function requireService(
  db: D1Database,
  tenantId: string,
  serviceId: string,
  // Solo al reagendar una cita ya existente: si el consultorio
  // desactivó el servicio después de reservar, la paciente aún debe
  // poder mover su cita (duración/buffers salen de la misma fila).
  // Crear cita o anotarse en espera sí exige servicio activo.
  opts: { allowInactive?: boolean } = {},
): Promise<ServiceRow> {
  const service = await db
    .prepare(
      `SELECT * FROM services WHERE tenant_id = ? AND id = ?${
        opts.allowInactive ? '' : ' AND is_active = 1'
      }`,
    )
    .bind(tenantId, serviceId)
    .first<ServiceRow>();
  if (!service) {
    throw new BookingError(404, 'service_not_found', 'Servicio no encontrado.');
  }
  // Config corrupta del servicio (duración 0/negativa/NaN, buffers
  // negativos, precio negativo) se rechaza aquí en español, en vez
  // de ofrecer lugares imposibles o tronar el CHECK del batch con
  // un 500 sin explicación.
  const validNumber = (v: number, min: number, exclusive = false) =>
    typeof v === 'number' && Number.isFinite(v) && (exclusive ? v > min : v >= min);
  if (
    !validNumber(service.duration_minutes, 0, true) ||
    !validNumber(service.buffer_before_minutes, 0) ||
    !validNumber(service.buffer_after_minutes, 0) ||
    !validNumber(service.price_cents, 0)
  ) {
    throw new BookingError(
      422,
      'service_invalid',
      'Ese servicio tiene una configuración no válida. Contacta al consultorio.',
    );
  }
  return service;
}

/**
 * Valida clínica/doctora contra el tenant (y su compatibilidad entre sí
 * y con el servicio). En reserva ambos ids son obligatorios; en lista
 * de espera son opcionales e independientes, así que solo se valida el
 * que venga: un id de otro tenant (o inactivo) se rechaza igual que en
 * reserva, nunca se inserta tal cual.
 */
async function requireClinicDoctor(
  db: D1Database,
  tenantId: string,
  clinicId: string | undefined,
  doctorId: string | undefined,
  service: ServiceRow | null,
): Promise<void> {
  if (clinicId) {
    const clinic = await db
      .prepare(
        `SELECT id FROM clinics WHERE tenant_id = ? AND id = ? AND is_active = 1`,
      )
      .bind(tenantId, clinicId)
      .first();
    if (!clinic) throw new BookingError(404, 'clinic_not_found', 'Clínica no encontrada.');
  }

  let doctor: { id: string; clinic_id: string | null } | null = null;
  if (doctorId) {
    doctor = await db
      .prepare(
        `SELECT id, clinic_id FROM doctors
          WHERE tenant_id = ? AND id = ? AND is_active = 1`,
      )
      .bind(tenantId, doctorId)
      .first<{ id: string; clinic_id: string | null }>();
    if (!doctor) throw new BookingError(404, 'doctor_not_found', 'Doctor no encontrado.');
  }

  if (doctor?.clinic_id && clinicId && doctor.clinic_id !== clinicId) {
    throw new BookingError(
      422,
      'doctor_clinic_mismatch',
      'Ese doctor no atiende en la clínica elegida.',
    );
  }
  if (service?.clinic_id && clinicId && service.clinic_id !== clinicId) {
    throw new BookingError(
      422,
      'service_clinic_mismatch',
      'Ese servicio no se ofrece en la clínica elegida.',
    );
  }
  // Sin clinicId explícito, la clínica de la doctora tampoco puede
  // contradecir la clínica fija del servicio.
  if (service?.clinic_id && doctor?.clinic_id && service.clinic_id !== doctor.clinic_id) {
    throw new BookingError(
      422,
      'service_clinic_mismatch',
      'Ese servicio no se ofrece en la clínica de ese doctor.',
    );
  }
  if (service?.doctor_id && doctorId && service.doctor_id !== doctorId) {
    throw new BookingError(
      422,
      'service_doctor_mismatch',
      'Ese servicio solo lo realiza otro doctor.',
    );
  }
}

/* ------------------------------------------------------------------ */
/* Paciente (upsert por tenant + email/teléfono)                       */
/* ------------------------------------------------------------------ */

export interface PatientInput {
  fullName: string;
  phone?: string;
  email?: string;
}

interface PatientRow {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  messenger_psid: string | null;
}

/**
 * Contacto limpio para identidad: correo normalizado o null; teléfono
 * solo dígitos (con lada 52/521 de México retirada) o null si no trae
 * dígitos suficientes. Antes un teléfono como "-------" normalizaba a
 * '' y COALESCE('', phone) BORRABA el teléfono previo (REVIEW-3 #15).
 */
function cleanEmail(email: string | undefined): string | null {
  if (typeof email !== 'string' || !email) return null;
  const normalized = normalizeEmail(email);
  // Forma mínima entregable (local@dominio.tld, sin espacios): un
  // "correo" como "ana@" o "ana@ejemplo" no debe pasar como identidad
  // ni como destinatario de avisos (job con recipient inútil).
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) ? normalized : null;
}

function cleanPhone(phone: string | undefined): string | null {
  if (!phone) return null;
  let digits = normalizePhone(phone);
  // Formato viejo móvil México: 521 + 10 dígitos.
  if (digits.length === 13 && digits.startsWith('521')) digits = digits.slice(3);
  return digits.length >= 7 ? digits : null;
}

export interface PatientContactPlan {
  /** Solo repara una ficha legada cuyo nombre no valida; nunca renombra una válida. */
  nameToFill: string | null;
  phoneToFill: string | null;
  emailToFill: string | null;
  /** Paciente efectivo para avisos: datos existentes + rellenos. */
  effective: PatientRow;
}

/**
 * Decisión pura REVIEW-3 #3: de un paciente EXISTENTE no se cambia
 * nombre, teléfono, correo ni canal sin verificación de identidad
 * (quien conozca el correo/teléfono de otra persona no puede
 * secuestrar su contacto desde el formulario público). Solo se
 * rellenan campos vacíos, y ni eso si el dato aportado ya pertenece a
 * OTRA fila (correo de A + teléfono de B no fusiona a B sobre A).
 */
export function planPatientContactFill(
  existing: PatientRow,
  input: { fullName?: string | null; phone: string | null; email: string | null },
  conflicts: { phoneTakenByOther: boolean; emailTakenByOther: boolean },
): PatientContactPlan {
  const nameToFill =
    !validatePatientFullName(existing.full_name) && input.fullName
      ? validatePatientFullName(input.fullName)
      : null;
  const phoneToFill =
    !existing.phone?.trim() && input.phone && !conflicts.phoneTakenByOther
      ? input.phone
      : null;
  const emailToFill =
    !existing.email?.trim() && input.email && !conflicts.emailTakenByOther
      ? input.email
      : null;
  return {
    nameToFill,
    phoneToFill,
    emailToFill,
    effective: {
      ...existing,
      // full_name existente si valida: el formulario no renombra a otra
      // persona. Si era una frase legada, se repara con el válido.
      full_name: nameToFill ?? existing.full_name,
      phone: existing.phone?.trim() ? existing.phone : phoneToFill,
      email: existing.email?.trim() ? existing.email : emailToFill,
    },
  };
}

export interface ResolvedPatient {
  patient: PatientRow;
  /**
   * Statement de relleno de campos vacíos para incluir en el MISMO
   * batch que crea la cita/lista de espera (null si no hay nada que
   * rellenar o el paciente es nuevo). Así, si la reserva falla por
   * slot_taken, tampoco queda mutación del paciente sin consentimiento.
   */
  fillStatement: D1PreparedStatement | null;
  /**
   * INSERT del paciente NUEVO, también para el MISMO batch del caller
   * (null si ya existía). Antes el paciente nuevo se insertaba suelto
   * antes del batch: si el batch tronaba (slot_taken en carrera,
   * colisión de folio) quedaba un paciente huérfano con su correo/
   * teléfono guardados sin cita ni consentimiento. Ahora o entra
   * todo (paciente + cita + slots + consents) o no entra nada. Si
   * otra reserva gana la carrera del UNIQUE de correo, el batch
   * completo se revierte y el caller re-resuelve y reintenta.
   */
  insertStatement: D1PreparedStatement | null;
}

/**
 * Resuelve el paciente-contacto sin sobrescribir datos existentes
 * (REVIEW-3 #3). El esquema garantiza UNIQUE(tenant, email); el
 * teléfono puede compartirse (familia). Se busca por correo y luego
 * por teléfono normalizado:
 * - Si existe: se reutiliza tal cual; solo se prepara el relleno de
 *   campos vacíos (dentro del batch del caller, con guardas NOT
 *   EXISTS para que una carrera no viole el UNIQUE de correo ni
 *   fusione el contacto de otra fila: sin 500 por duplicado).
 * - Si no existe: NO se inserta aquí; se devuelve el INSERT preparado
 *   (insertStatement) para que viaje en el batch atómico del caller
 *   y no quede paciente huérfano si la reserva truena. La carrera del
 *   UNIQUE de correo la resuelve el caller re-resolviendo tras el
 *   batch revertido (a la fila ganadora tampoco se le sobrescribe).
 * No se toca preferred_channel ni is_active de un paciente existente.
 */
export async function resolvePatientForBooking(
  db: D1Database,
  tenantId: string,
  patient: PatientInput,
  notifyChannel: NotifyChannel,
  nowIso: string,
): Promise<ResolvedPatient> {
  const fullName = assertPatientFullName(patient);
  const email = cleanEmail(patient.email);
  const phone = cleanPhone(patient.phone);
  const cols = 'id, full_name, phone, email, messenger_psid';

  const byEmail = async (): Promise<PatientRow | null> =>
    email
      ? db
          .prepare(`SELECT ${cols} FROM patients WHERE tenant_id = ? AND email = ?`)
          .bind(tenantId, email)
          .first<PatientRow>()
      : null;
  const byPhone = async (): Promise<PatientRow | null> =>
    phone
      ? db
          .prepare(
            `SELECT ${cols} FROM patients
              WHERE tenant_id = ? AND phone = ?
              ORDER BY updated_at DESC LIMIT 1`,
          )
          .bind(tenantId, phone)
          .first<PatientRow>()
      : null;

  const existingResult = async (existing: PatientRow): Promise<ResolvedPatient> => {
    const [emailRow, phoneRow] = await Promise.all([
      email && existing.email !== email ? byEmail() : Promise.resolve(null),
      phone && existing.phone !== phone ? byPhone() : Promise.resolve(null),
    ]);
    const plan = planPatientContactFill(
      existing,
      { fullName, phone, email },
      {
        phoneTakenByOther: !!phoneRow && phoneRow.id !== existing.id,
        emailTakenByOther: !!emailRow && emailRow.id !== existing.id,
      },
    );
    if (!plan.nameToFill && !plan.phoneToFill && !plan.emailToFill) {
      return { patient: plan.effective, fillStatement: null, insertStatement: null };
    }
    // Relleno condicionado en SQL: solo si el campo sigue vacío al
    // ejecutar el batch y el dato no apareció en otra fila mientras
    // tanto. Nunca sobrescribe un valor presente.
    const fillStatement = plan.nameToFill
      ? db
          .prepare(
            `UPDATE patients
                SET full_name = CASE WHEN full_name = ? THEN ? ELSE full_name END,
                    phone = CASE
                      WHEN (phone IS NULL OR phone = '') AND ? IS NOT NULL
                       AND NOT EXISTS (SELECT 1 FROM patients p2
                                        WHERE p2.tenant_id = ? AND p2.phone = ? AND p2.id <> ?)
                      THEN ? ELSE phone END,
                    email = CASE
                      WHEN (email IS NULL OR email = '') AND ? IS NOT NULL
                       AND NOT EXISTS (SELECT 1 FROM patients p2
                                        WHERE p2.tenant_id = ? AND p2.email = ? AND p2.id <> ?)
                      THEN ? ELSE email END,
                    updated_at = ?
              WHERE id = ? AND tenant_id = ?`,
          )
          .bind(
            existing.full_name, plan.nameToFill,
            plan.phoneToFill, tenantId, plan.phoneToFill, existing.id, plan.phoneToFill,
            plan.emailToFill, tenantId, plan.emailToFill, existing.id, plan.emailToFill,
            nowIso, existing.id, tenantId,
          )
      : db
          .prepare(
            `UPDATE patients
                SET phone = CASE
                      WHEN (phone IS NULL OR phone = '') AND ? IS NOT NULL
                       AND NOT EXISTS (SELECT 1 FROM patients p2
                                        WHERE p2.tenant_id = ? AND p2.phone = ? AND p2.id <> ?)
                      THEN ? ELSE phone END,
                    email = CASE
                      WHEN (email IS NULL OR email = '') AND ? IS NOT NULL
                       AND NOT EXISTS (SELECT 1 FROM patients p2
                                        WHERE p2.tenant_id = ? AND p2.email = ? AND p2.id <> ?)
                      THEN ? ELSE email END,
                    updated_at = ?
              WHERE id = ? AND tenant_id = ?`,
          )
          .bind(
            plan.phoneToFill, tenantId, plan.phoneToFill, existing.id, plan.phoneToFill,
            plan.emailToFill, tenantId, plan.emailToFill, existing.id, plan.emailToFill,
            nowIso, existing.id, tenantId,
          );
    return { patient: plan.effective, fillStatement, insertStatement: null };
  };

  const emailMatch = await byEmail();
  if (emailMatch) return existingResult(emailMatch);
  const phoneMatch = await byPhone();
  // Identidad por correo: si el formulario trae un correo que NO
  // existe y el teléfono pertenece a una fila con OTRO correo, es
  // otra persona (teléfono compartido/familiar), no la dueña del
  // teléfono. Antes se reutilizaba esa fila y la confirmación
  // (folio, fecha, servicio) salía al correo ajeno con el nombre
  // ajeno. Se crea paciente nueva con su correo; el teléfono puede
  // repetirse. Si la fila del teléfono no tiene correo, sí es la
  // misma persona y se le rellena (existingResult).
  if (phoneMatch && !(email && phoneMatch.email?.trim() && normalizeEmail(phoneMatch.email) !== email)) {
    return existingResult(phoneMatch);
  }

  // Paciente nuevo: el INSERT se PREPARA, no se ejecuta. Viaja en el
  // batch atómico del caller (cita/lista de espera): si ese batch
  // truena no queda paciente huérfano, y si otra reserva gana la
  // carrera del UNIQUE de correo el caller re-resuelve (ya existirá
  // la fila ganadora, sin sobrescribirle nada) y reintenta.
  const id = crypto.randomUUID();
  const insertStatement = db
    .prepare(
      `INSERT INTO patients
         (id, tenant_id, full_name, phone, email, preferred_channel, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, tenantId, fullName, phone, email, notifyChannel, nowIso, nowIso);
  return {
    patient: { id, full_name: fullName, phone, email, messenger_psid: null },
    fillStatement: null,
    insertStatement,
  };
}

/**
 * Compatibilidad: resuelve y aplica inserción/relleno de inmediato.
 * Los flujos de reserva usan resolvePatientForBooking para meter el
 * statement en el batch atómico de la cita (sin paciente huérfano).
 */
export async function upsertPatient(
  db: D1Database,
  tenantId: string,
  patient: PatientInput,
  notifyChannel: NotifyChannel,
  nowIso: string,
): Promise<PatientRow> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const resolved = await resolvePatientForBooking(db, tenantId, patient, notifyChannel, nowIso);
    try {
      if (resolved.insertStatement) await resolved.insertStatement.run();
      if (resolved.fillStatement) await resolved.fillStatement.run();
      return resolved.patient;
    } catch (error) {
      // Carrera del UNIQUE de correo: re-resolver usa la fila ganadora
      // sin sobrescribirle nada (mismo camino seguro que un existente).
      if (!isUniqueViolation(error) || attempt === 2) throw error;
    }
  }
  throw new Error('upsertPatient: reintentos agotados');
}

/* ------------------------------------------------------------------ */
/* Statements compartidos                                              */
/* ------------------------------------------------------------------ */

/**
 * Guarda optimista dentro del batch (REVIEW-3 #4): condición sobre la
 * fila appointments TAL COMO QUEDA tras el UPDATE principal de
 * cancelar/reagendar (estado/horario/updated_at nuevos). Los
 * statements secundarios se condicionan con EXISTS sobre esa guarda:
 * si otra operación ganó la carrera y el UPDATE principal no cambió
 * nada, tampoco se borran/insertan slots, jobs, historial ni
 * auditoría de la operación perdedora.
 */
export interface BatchGuard {
  /** Condición SQL sobre la tabla guarda, con placeholders ?. */
  conditionSql: string;
  binds: unknown[];
  /** Tabla de la guarda (default appointments; waitlist en su alta). */
  table?: 'appointments' | 'waitlist';
}

/**
 * Sello único por operación para cancelled_at/updated_at de
 * cancelar/reagendar: ISO de `now` + nonce sub-ms. La guarda del
 * batch distingue a la operación ganadora por ese sello; con el
 * nowIso pelado (resolución de 1 ms), dos cancelaciones en el mismo
 * milisegundo —o dos reagendados al mismo destino en el mismo ms—
 * hacían que la guarda de la perdedora coincidiera con la fila ya
 * movida por la ganadora y sus statements secundarios SÍ se
 * ejecutaban (jobs duplicados, historial/auditoría duplicados y
 * cancelación de los avisos pendientes de la ganadora) aunque al
 * final respondiera 409. El sello sigue siendo ISO válido y
 * Date.parse lo trunca a ms; jobs/historial/auditoría conservan el
 * nowIso normal.
 */
function operationStamp(now: Date): string {
  const nonce = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  return `${now.toISOString().slice(0, -1)}${String(nonce).padStart(6, '0')}Z`;
}

function guardExistsSql(guard: BatchGuard): string {
  return `EXISTS (SELECT 1 FROM ${guard.table ?? 'appointments'} WHERE ${guard.conditionSql})`;
}

/**
 * INSERT con valores, opcionalmente condicionado a la guarda:
 * sin guarda `INSERT ... VALUES (...)`; con guarda
 * `INSERT ... SELECT ... WHERE EXISTS (...)` (0 filas si perdió).
 */
function insertStatement(
  db: D1Database,
  insertPrefix: string,
  values: unknown[],
  guard?: BatchGuard,
): D1PreparedStatement {
  const placeholders = values.map(() => '?').join(', ');
  if (!guard) {
    return db.prepare(`${insertPrefix} VALUES (${placeholders})`).bind(...values);
  }
  return db
    .prepare(`${insertPrefix} SELECT ${placeholders} WHERE ${guardExistsSql(guard)}`)
    .bind(...values, ...guard.binds);
}

function slotStatements(
  db: D1Database,
  args: {
    tenantId: string;
    appointmentId: string;
    doctorId: string;
    clinicId: string;
    startMs: number;
    service: ServiceRow;
    config: BookingConfig;
    nowIso: string;
    guard?: BatchGuard;
  },
): D1PreparedStatement[] {
  // Celdas atómicas de la rejilla global de 5 min, siempre (REVIEW-3 #1):
  // slotStartsFor ignora config.slotMinutes a propósito.
  const starts = slotStartsFor(
    args.startMs,
    args.service.duration_minutes,
    args.service.buffer_after_minutes,
    GRID_SLOT_MINUTES,
    args.service.buffer_before_minutes,
  );
  return starts.map((slotStartMs) =>
    insertStatement(
      db,
      `INSERT INTO appointment_slots
         (id, tenant_id, appointment_id, doctor_id, clinic_id, slot_start, slot_end, created_at)`,
      [
        crypto.randomUUID(),
        args.tenantId,
        args.appointmentId,
        args.doctorId,
        args.clinicId,
        new Date(slotStartMs).toISOString(),
        new Date(slotStartMs + GRID_SLOT_MINUTES * MINUTE_MS).toISOString(),
        args.nowIso,
      ],
      args.guard,
    ),
  );
}

function jobStatements(
  db: D1Database,
  args: {
    tenantId: string;
    appointmentId: string;
    patient: PatientRow;
    jobs: PlannedJob[];
    payload: Record<string, unknown>;
    nowIso: string;
    guard?: BatchGuard;
    /** Generación por operación para la idempotency_key (REVIEW-3 #5). */
    generation?: string;
    /** Filtro de automations: el job apagado ni nace 'pending'. */
    jobFilter?: NotificationJobFilter;
  },
): D1PreparedStatement[] {
  const generation = args.generation ?? crypto.randomUUID();
  // REVIEW-3 #2: el payload persistido jamás lleva manage token ni
  // enlace personal, aunque un caller lo intente pasar.
  const safePayload = sanitizeNotificationPayload(args.payload);
  return filterPlannedNotificationJobs(args.jobs, args.jobFilter).map((job) => {
    // Destinatario: correo o PSID de Messenger. Si el paciente aún no
    // escribió por Messenger no hay PSID: el job queda con su teléfono
    // como referencia y payload.messengerPsidPending=true para que el
    // cron (agente 7) lo marque skipped/demo en vez de inventar destino.
    const recipient =
      job.channel === 'email'
        ? (args.patient.email ?? '')
        : (args.patient.messenger_psid ?? args.patient.phone ?? '');
    return insertStatement(
      db,
      `INSERT INTO notification_jobs
         (id, tenant_id, appointment_id, patient_id, template_key, channel,
          recipient, payload_json, scheduled_at, status, idempotency_key,
          created_at, updated_at)`,
      [
        crypto.randomUUID(),
        args.tenantId,
        args.appointmentId,
        args.patient.id,
        job.templateKey,
        job.channel,
        recipient,
        JSON.stringify({
          ...safePayload,
          appointmentId: args.appointmentId,
          kind: job.kind,
          patient_name: patientNameForDisplay(args.patient.full_name),
          ...(job.channel === 'messenger' && !args.patient.messenger_psid
            ? { messengerPsidPending: true }
            : {}),
        }),
        job.scheduledAt,
        'pending',
        notificationIdempotencyKey(args.appointmentId, job, generation),
        args.nowIso,
        args.nowIso,
      ],
      args.guard,
    );
  });
}

function historyStatement(
  db: D1Database,
  tenantId: string,
  appointmentId: string,
  fromStatus: AppointmentStatus | null,
  toStatus: AppointmentStatus,
  reason: string,
  nowIso: string,
  guard?: BatchGuard,
): D1PreparedStatement {
  return insertStatement(
    db,
    `INSERT INTO appointment_status_history
       (id, tenant_id, appointment_id, from_status, to_status, changed_by, reason, created_at)`,
    [crypto.randomUUID(), tenantId, appointmentId, fromStatus, toStatus, null, reason, nowIso],
    guard,
  );
}

/**
 * Metadata de auditoría de booking: ALLOWLIST estricta, no denylist.
 *
 * lib/db.ts ya sanea audit_logs (sanitizeAuditMetadata/safeAuditId)
 * pero no los exporta y su `audit()` inserta fuera del batch; aquí
 * la auditoría debe viajar en el MISMO batch atómico que la cita
 * (con su guarda anti-carrera), así que reutilizar `audit()`
 * rompería la atomicidad. En su lugar se ESPEJAN las reglas de
 * lib/db.ts dentro de la allowlist, antes de construir el
 * statement: solo sobreviven las claves conocidas de booking y solo
 * si el valor tiene la forma esperada (folio PM-XXXXXX, ISO UTC, id
 * opaco, fecha, vía enum, conteo acotado). Todo lo demás se
 * descarta en silencio (fail-closed): correo, teléfono, PSID,
 * nombre de paciente/doctora, notas, secretos, tokens y cualquier
 * clave manage* —también anidado o con variantes de caso/separador,
 * porque simplemente no está en la allowlist—. Las claves que
 * lib/db.ts deniega (clave/llave/bearer/jwt/session_id/auth_code/
 * clabe/tarjeta/cuenta/iban/ip/ubicacion/salud y los segmentos
 * pin/dob/ssn/gps/lat/lng/ine/edad, entre otras) aquí caen por no
 * estar en la allowlist; la única que se rescata es
 * notificationsScheduled, como conteo numérico acotado (en lib el
 * segmento `nss` acotado no la mata; aquí entra por allowlist, no
 * como texto libre). Y un valor con PII/secreto colado bajo una
 * clave segura (un correo como `code`, un RFC/teléfono/token como
 * `doctorId`, una URL /manage/… como `via`) no pasa el validador de
 * forma —que espeja los patrones de valor de lib/db.ts— y se
 * descarta igual. Fecha ISO y UUID legítimos sobreviven.
 */
const BOOKING_AUDIT_CODE = /^PM-[A-Z0-9]{6}$/;
// Id opaco (uuid/slug): sin @ ni espacios, así un correo (con o sin
// punto en el dominio), un nombre completo, una URL con
// credenciales o un "Bearer …" jamás pasan como "id".
const BOOKING_AUDIT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const BOOKING_AUDIT_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const BOOKING_AUDIT_ACTION = /^[a-z][a-z0-9_.]{0,63}$/;
const BOOKING_AUDIT_VIA = new Set(['web', 'patient_link', 'messenger', 'admin']);
const BOOKING_AUDIT_MAX_JSON = 4096;
// Espejo de lib/db.ts safeAuditId: CURP/RFC no son ids opacos, un
// hex largo (32+, p. ej. el hash del manage token) o un JWT como
// "id" es un secreto disfrazado.
const BOOKING_AUDIT_CURP = /^[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d$/i;
const BOOKING_AUDIT_RFC = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/i;
const BOOKING_AUDIT_JWT = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
// Espejo de lib/db.ts redactAuditString, aplicado como rechazo del
// id entero: PII/secreto DENTRO del valor (teléfono 3-3-4, MX 2-4-4
// con lada 52 opcional, 3-4-4, tarjeta 4-4-4-4 o 10+ dígitos
// corridos —NSS/CLABE 18/tarjeta 16 sin agrupar—, credenciales en
// URL, `Bearer …`, `token=secreto`/`clave:secreto` y tokens largos
// hex 32+/base64url 40+, p. ej. el manage token de 43). Los
// lookarounds de lib evitan mutilar un UUID cuyo último segmento
// salga todo dígitos (va precedido de '-'). Varias formas ya son
// imposibles por el charset del id (@, espacios, /, =); se espejan
// igual para que la regla no dependa solo del charset.
const BOOKING_AUDIT_PII_IN_ID =
  /[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+|(?<![0-9A-Za-z-])(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}(?![0-9A-Za-z-])|(?<![0-9A-Za-z-])(?:\+?52[\s.-]?)?\d{2}[\s.-]\d{4}[\s.-]\d{4}(?![0-9A-Za-z-])|(?<![0-9A-Za-z-])\d{3}[\s.-]\d{4}[\s.-]\d{4}(?![0-9A-Za-z-])|(?<![0-9A-Za-z-])\d{4}[\s.-]\d{4}[\s.-]\d{4}[\s.-]\d{4}(?![0-9A-Za-z-])|(?<![0-9A-Za-z-])\d{10,}(?![0-9A-Za-z-])|https?:\/\/[^\s/@]+(?::[^\s/@]*)?@[^\s]*|\bbearer\s+\S+|\b(?:api[_-]?key|secret|token|password|passwd|clave|llave|bearer|jwt|session|auth)\s*[:=]\s*\S+|\b[0-9a-f]{32,}\b|\b[A-Za-z0-9_-]{40,}\b/i;

// UUID legítimo (los ids reales de tenant/doctor/servicio/cita):
// sobrevive aunque todos sus segmentos salgan dígitos, caso en el
// que la regla de teléfono con separadores lo mataría.
const BOOKING_AUDIT_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isSafeBookingAuditId(value: unknown): value is string {
  if (typeof value !== 'string' || !BOOKING_AUDIT_ID.test(value)) return false;
  if (BOOKING_AUDIT_UUID.test(value)) return true;
  return (
    // Un teléfono pelado o con separadores (477-111-2233, MX
    // 55-1234-5678, tarjeta 4111-1111-1111-1111) no es id.
    !/^\d{7,}$/.test(value) &&
    !(/^[0-9][0-9 .()-]*$/.test(value) && value.replace(/\D/g, '').length >= 7) &&
    // Espejo lib/db.ts: CURP, RFC, JWT, hex/token largo y demás
    // PII/secretos dentro del valor tampoco se auditan como "id"
    // (aplica igual a doctorId/serviceId y a tenant_id/entity_id).
    !BOOKING_AUDIT_CURP.test(value) &&
    !BOOKING_AUDIT_RFC.test(value) &&
    !BOOKING_AUDIT_JWT.test(value) &&
    !BOOKING_AUDIT_PII_IN_ID.test(value)
  );
}

function isSafeBookingAuditIso(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    BOOKING_AUDIT_ISO.test(value) &&
    !Number.isNaN(new Date(value).getTime())
  );
}

/**
 * Copia de la metadata con SOLO las claves seguras de booking
 * (code, startsAt, doctorId, serviceId, via, from, to,
 * preferredDate, notificationsScheduled) y valores con forma
 * válida. No muta el original; objetos anidados/arreglos nunca
 * sobreviven (ningún validador los acepta), así que tampoco puede
 * colarse PII en profundidad ni tronar JSON.stringify con
 * referencias circulares.
 */
export function sanitizeBookingAuditMetadata(
  metadata: Record<string, unknown>,
): Record<string, unknown> {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return {};
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata).slice(0, 50)) {
    switch (key) {
      case 'code':
        if (typeof value === 'string' && BOOKING_AUDIT_CODE.test(value)) clean.code = value;
        break;
      case 'startsAt':
      case 'from':
      case 'to':
        if (isSafeBookingAuditIso(value)) clean[key] = value;
        break;
      case 'doctorId':
      case 'serviceId':
        if (isSafeBookingAuditId(value)) clean[key] = value;
        break;
      case 'via':
        if (typeof value === 'string' && BOOKING_AUDIT_VIA.has(value)) clean.via = value;
        break;
      case 'preferredDate':
        if (value === null || (typeof value === 'string' && isValidDate(value))) {
          clean.preferredDate = value;
        }
        break;
      case 'notificationsScheduled':
        // Conteo de avisos programados, no texto libre: solo entero
        // acotado (mismo espíritu que lib/db.ts, donde el segmento
        // `nss` acotado no mata esta clave y un entero de 10+
        // dígitos se descarta por parecer teléfono/CLABE). Un
        // string, negativo, fraccionario o enorme se descarta.
        if (
          typeof value === 'number' &&
          Number.isInteger(value) &&
          value >= 0 &&
          value <= 10_000
        ) {
          clean.notificationsScheduled = value;
        }
        break;
      default:
        // Fuera de la allowlist: email/phone/psid/token/manage*/nombre/
        // notas/secretos, las claves denegadas en lib/db.ts (clave/
        // llave/bearer/jwt/session_id/auth_code/clabe/tarjeta/cuenta/
        // iban/ip/ubicacion/salud), los segmentos pin/dob/ssn/gps/lat/
        // lng/ine/edad y cualquier clave futura sin revisar.
        break;
    }
  }
  return clean;
}

function auditStatement(
  db: D1Database,
  tenantId: string,
  action: string,
  entityId: string,
  metadata: Record<string, unknown>,
  opts: BookingOptions,
  nowIso: string,
  guard?: BatchGuard,
  entityType: 'appointment' | 'waitlist' = 'appointment',
): D1PreparedStatement {
  const metadataJson = JSON.stringify(sanitizeBookingAuditMetadata(metadata));
  return insertStatement(
    db,
    `INSERT INTO audit_logs
       (id, tenant_id, user_id, action, entity_type, entity_id, metadata_json, ip_hash, created_at)`,
    [
      crypto.randomUUID(),
      // Mismo criterio que lib/db audit(): un "id" con forma de
      // correo/teléfono no se persiste; la acción debe ser literal
      // seguro y el ip_hash solo se guarda si de verdad es un hash
      // SHA-256 hex (nunca una IP en claro pasada por error).
      isSafeBookingAuditId(tenantId) ? tenantId : null,
      null,
      BOOKING_AUDIT_ACTION.test(action) ? action : 'accion_desconocida',
      entityType,
      isSafeBookingAuditId(entityId) ? entityId : null,
      metadataJson.length <= BOOKING_AUDIT_MAX_JSON
        ? metadataJson
        : JSON.stringify({ truncated: true }),
      opts.ipHash && /^[0-9a-f]{64}$/i.test(opts.ipHash) ? opts.ipHash : null,
      nowIso,
    ],
    guard,
  );
}

function consentStatements(
  db: D1Database,
  tenantId: string,
  patientId: string,
  appointmentId: string | null,
  opts: BookingOptions,
  nowIso: string,
  guard?: BatchGuard,
): D1PreparedStatement[] {
  // Consentimiento de privacidad + avisos (correo/Messenger).
  // ip_hash solo si de verdad es hash SHA-256 hex (mismo criterio que
  // auditoría: una IP en claro pasada por error no se persiste).
  const ipHash =
    opts.ipHash && /^[0-9a-f]{64}$/i.test(opts.ipHash) ? opts.ipHash : null;
  return (['privacy', 'notifications'] as const).map((type) =>
    insertStatement(
      db,
      `INSERT INTO consents
         (id, tenant_id, patient_id, appointment_id, type, granted, version, ip_hash, user_agent, granted_at, created_at)`,
      [
        crypto.randomUUID(),
        tenantId,
        patientId,
        appointmentId,
        type,
        1,
        // Qué versión del aviso aceptó (legal-version.ts); sin esto la
        // evidencia de consentimiento no acredita el texto vigente.
        PRIVACY_NOTICE_VERSION,
        ipHash,
        opts.userAgent ? opts.userAgent.slice(0, 512) : null,
        nowIso,
        nowIso,
      ],
      guard,
    ),
  );
}

/* ------------------------------------------------------------------ */
/* Aviso real de lista de espera al liberarse un horario (P0)          */
/* ------------------------------------------------------------------ */

export interface ReleasedWaitlistSlot {
  tenantId: string;
  /** Cita que liberó el horario (cancelada o movida); no es la cita de la espera. */
  appointmentId: string;
  clinicId: string;
  doctorId: string;
  serviceId: string;
  /** Paciente que liberó: no se le ofrece su propio horario. */
  patientId?: string | null;
  startsAt: string;
  endsAt: string;
  timezone?: string | null;
  /**
   * Identidad del evento de liberación para idempotencia. Cancelar/
   * reagendar pasan su sello único de operación: un reintento del
   * mismo evento no duplica ni quema a la siguiente espera, y una
   * liberación posterior del mismo horario sí es evento nuevo.
   */
  eventId?: string;
}

export interface PreparedWaitlistAvailable {
  statements: D1PreparedStatement[];
  candidateId: string | null;
  channels: ('email' | 'messenger')[];
  /** Índice del claim dentro de statements (0 si hay candidata). */
  claimIndex: number;
  eventKeyPrefix: string;
}

interface WaitlistCandidateRow {
  id: string;
  patient_id: string | null;
  full_name: string;
  phone: string | null;
  email: string | null;
  notify_channel: string;
  patient_full_name: string | null;
  patient_phone: string | null;
  patient_email: string | null;
  messenger_psid: string | null;
  service_name: string | null;
  clinic_name: string | null;
  clinic_address: string | null;
  doctor_name: string | null;
}

const EMPTY_WAITLIST_AVAILABLE: PreparedWaitlistAvailable = {
  statements: [],
  candidateId: null,
  channels: [],
  claimIndex: -1,
  eventKeyPrefix: '',
};

/** Espejo de notifications.isValidMessengerPsid (booking no importa integrations). */
function isUsableMessengerPsid(value: string | null | undefined): boolean {
  const psid = typeof value === 'string' ? value.trim() : '';
  if (!psid || psid.includes('@')) return false;
  const digits = psid.replace(/\D/g, '');
  const phoneLike = /^\+?[\d\s().-]+$/.test(psid) && digits.length <= 13;
  return !phoneLike && /^[A-Za-z0-9_-]{5,}$/.test(psid);
}

function waitlistEventKeyPrefix(released: ReleasedWaitlistSlot): string {
  const eventId =
    released.eventId?.trim() ||
    `${released.appointmentId}:${new Date(released.startsAt).toISOString()}`;
  return `${released.tenantId}:waitlist_available:${eventId}:`;
}

/**
 * Prepara claim + jobs de la primera espera FIFO compatible para un
 * horario liberado, para viajar en el batch de cancelar/reagendar
 * (con su guarda) o en un batch propio (enqueueWaitlistAvailable).
 *
 * Compatibilidad: tenant, status waiting, consentimiento de la lista
 * sin revocación posterior de avisos, fecha local exacta o sin fecha,
 * servicio/clínica/doctora exactos o sin fijar, hora preferida exacta
 * HH:MM o sin hora (texto libre no se auto-avisa: queda manual), y
 * canal alcanzable según notify_channel y el filtro de automations:
 * correo válido, PSID real, o Messenger sin PSID pero con correo para
 * el fallback de notifications (solo si el correo también está
 * permitido; el fallback no salta un canal apagado).
 *
 * Atomicidad/idempotencia: el claim waiting->contacted exige que no
 * exista ya un job de este evento y, si viene guarda de la cita, que
 * esta operación haya ganado cancelar/reagendar. Los jobs solo nacen
 * si el claim de ESTA operación ganó (sello único en updated_at) y su
 * idempotency_key es determinista por evento+canal. Si la candidata
 * preseleccionada fue tomada en la carrera, el claim cambia 0 filas y
 * el caller puede reintentar con la siguiente (enqueue... lo hace).
 */
export async function prepareWaitlistAvailableStatements(
  db: D1Database,
  released: ReleasedWaitlistSlot,
  opts: {
    now?: Date;
    guard?: BatchGuard;
    jobFilter?: NotificationJobFilter;
    ipHash?: string | null;
  } = {},
): Promise<PreparedWaitlistAvailable> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const startsMs = new Date(released.startsAt).getTime();
  const endsMs = new Date(released.endsAt).getTime();
  if (
    !released.tenantId?.trim() ||
    !released.appointmentId?.trim() ||
    !released.clinicId?.trim() ||
    !released.doctorId?.trim() ||
    !released.serviceId?.trim() ||
    !Number.isFinite(startsMs) ||
    !Number.isFinite(endsMs) ||
    endsMs <= startsMs ||
    startsMs <= now.getTime()
  ) {
    return EMPTY_WAITLIST_AVAILABLE;
  }
  const startsAt = new Date(startsMs).toISOString();
  const endsAt = new Date(endsMs).toISOString();
  const timeZone = validTimeZoneOrDefault(released.timezone);
  const localDate = localDateOf(new Date(startsMs), timeZone);
  const parts = utcToZonedParts(new Date(startsMs), timeZone);
  const localTime = `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
  const localTimeShort = `${parts.hour}:${String(parts.minute).padStart(2, '0')}`;

  const planned: PlannedJob[] = (['email', 'messenger'] as const).map(
    (channel) => ({
      templateKey: 'waitlist_available',
      kind: 'waitlist_available' as const,
      channel,
      scheduledAt: nowIso,
    }),
  );
  const allowed = new Set(
    filterPlannedNotificationJobs(planned, opts.jobFilter).map(
      (job) => job.channel,
    ),
  );
  if (allowed.size === 0) return EMPTY_WAITLIST_AVAILABLE;

  const emailExpr = `COALESCE(NULLIF(trim(p.email), ''), w.email)`;
  const emailUsableSql =
    `(${emailExpr} LIKE '%_@_%._%' AND ${emailExpr} NOT LIKE '% %')`;
  const psidUsableSql =
    `(p.messenger_psid IS NOT NULL AND length(trim(p.messenger_psid)) >= 5 ` +
    `AND p.messenger_psid NOT LIKE '%@%' ` +
    `AND NOT (length(trim(p.messenger_psid)) <= 13 ` +
    `AND trim(p.messenger_psid) NOT GLOB '*[^0-9]*'))`;
  const reachable: string[] = [];
  if (allowed.has('email')) {
    reachable.push(
      `(w.notify_channel IN ('email', 'both') AND ${emailUsableSql})`,
    );
  }
  if (allowed.has('messenger')) {
    reachable.push(
      allowed.has('email')
        ? `(w.notify_channel IN ('messenger', 'both') AND (${psidUsableSql} ` +
            `OR (w.notify_channel = 'messenger' AND ${emailUsableSql})))`
        : `(w.notify_channel IN ('messenger', 'both') AND ${psidUsableSql})`,
    );
  }

  const { results } = await db
    .prepare(
      `SELECT w.id, w.patient_id, w.full_name, w.phone, w.email,
              w.notify_channel,
              p.full_name AS patient_full_name, p.phone AS patient_phone,
              p.email AS patient_email, p.messenger_psid,
              s.name AS service_name, cl.name AS clinic_name,
              cl.address AS clinic_address, d.full_name AS doctor_name
         FROM waitlist w
         LEFT JOIN patients p
           ON p.id = w.patient_id AND p.tenant_id = w.tenant_id
         LEFT JOIN services s
           ON s.id = ? AND s.tenant_id = w.tenant_id
         LEFT JOIN clinics cl
           ON cl.id = ? AND cl.tenant_id = w.tenant_id
         LEFT JOIN doctors d
           ON d.id = ? AND d.tenant_id = w.tenant_id
        WHERE w.tenant_id = ? AND w.status = 'waiting'
          AND w.consent_given = 1
          AND (w.preferred_date IS NULL OR w.preferred_date = ?)
          AND (w.service_id IS NULL OR w.service_id = ?)
          AND (w.clinic_id IS NULL OR w.clinic_id = ?)
          AND (w.doctor_id IS NULL OR w.doctor_id = ?)
          AND (w.preferred_time IS NULL OR trim(w.preferred_time) = ''
               OR trim(w.preferred_time) IN (?, ?))
          AND (? IS NULL OR w.patient_id IS NULL OR w.patient_id <> ?)
          AND NOT EXISTS (
            SELECT 1 FROM consents c
             WHERE c.tenant_id = w.tenant_id
               AND c.patient_id = w.patient_id
               AND c.type = 'notifications'
               AND (c.granted <> 1 OR c.revoked_at IS NOT NULL)
               AND NOT EXISTS (
                 SELECT 1 FROM consents c2
                  WHERE c2.tenant_id = c.tenant_id
                    AND c2.patient_id = c.patient_id
                    AND c2.type = 'notifications'
                    AND (c2.created_at > c.created_at
                         OR (c2.created_at = c.created_at
                             AND c2.rowid > c.rowid))
               )
          )
          AND (${reachable.join(' OR ')})
        ORDER BY w.created_at ASC, w.rowid ASC
        LIMIT 25`,
    )
    .bind(
      released.serviceId,
      released.clinicId,
      released.doctorId,
      released.tenantId,
      localDate,
      released.serviceId,
      released.clinicId,
      released.doctorId,
      localTime,
      localTimeShort,
      released.patientId ?? null,
      released.patientId ?? null,
    )
    .all<WaitlistCandidateRow>();

  let candidate: WaitlistCandidateRow | null = null;
  let channels: ('email' | 'messenger')[] = [];
  let email: string | null = null;
  let psid: string | null = null;
  for (const row of results ?? []) {
    if (!row || typeof row.id !== 'string' || !row.id) continue;
    const notify = row.notify_channel;
    if (notify !== 'email' && notify !== 'messenger' && notify !== 'both') {
      continue;
    }
    const rowEmail =
      cleanEmail(row.patient_email ?? undefined) ??
      cleanEmail(row.email ?? undefined);
    const rowPsid = isUsableMessengerPsid(row.messenger_psid)
      ? (row.messenger_psid as string).trim()
      : null;
    const rowChannels: ('email' | 'messenger')[] = [];
    if (
      allowed.has('email') &&
      (notify === 'email' || notify === 'both') &&
      rowEmail
    ) {
      rowChannels.push('email');
    }
    if (
      allowed.has('messenger') &&
      (notify === 'messenger' || notify === 'both') &&
      (rowPsid ||
        (notify === 'messenger' && allowed.has('email') && rowEmail))
    ) {
      rowChannels.push('messenger');
    }
    if (rowChannels.length === 0) continue;
    candidate = row;
    channels = rowChannels;
    email = rowEmail;
    psid = rowPsid;
    break;
  }
  if (!candidate) return EMPTY_WAITLIST_AVAILABLE;

  const eventKeyPrefix = waitlistEventKeyPrefix(released);
  const claimStamp = operationStamp(now);
  const guardSql = opts.guard ? ` AND ${guardExistsSql(opts.guard)}` : '';
  const guardBinds = opts.guard?.binds ?? [];
  // Un solo literal con tenant_id: la guarda del claim es tenant-scoped
  // y así también la ve la auditoría estática de queries (qa-tenant).
  const claimExistsSql =
    `EXISTS (SELECT 1 FROM waitlist
      WHERE tenant_id = ? AND id = ? AND status = 'contacted'
        AND updated_at = ?)`;
  const claimBinds = [released.tenantId, candidate.id, claimStamp];

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE waitlist SET status = 'contacted', updated_at = ?
          WHERE tenant_id = ? AND id = ? AND status = 'waiting'
            AND consent_given = 1
            AND NOT EXISTS (
              SELECT 1 FROM notification_jobs
               WHERE tenant_id = ?
                 AND substr(idempotency_key, 1, length(?)) = ?
            )${guardSql}`,
      )
      .bind(
        claimStamp,
        released.tenantId,
        candidate.id,
        released.tenantId,
        eventKeyPrefix,
        eventKeyPrefix,
        ...guardBinds,
      ),
  ];

  const payload = sanitizeNotificationPayload({
    kind: 'waitlist_available',
    waitlistId: candidate.id,
    releasedAppointmentId: released.appointmentId,
    serviceId: released.serviceId,
    clinicId: released.clinicId,
    doctorId: released.doctorId,
    startsAt,
    endsAt,
    timezone: timeZone,
    patient_name: patientNameForDisplay(
      candidate.patient_full_name || candidate.full_name,
    ),
    service_name: candidate.service_name ?? '',
    serviceName: candidate.service_name ?? '',
    clinic_name: candidate.clinic_name ?? '',
    clinic_address: candidate.clinic_address ?? candidate.clinic_name ?? '',
    doctor_name: candidate.doctor_name ?? '',
    // El fallback Messenger->correo de notifications no debe saltar un
    // canal correo apagado por automations.
    fallbackEmailAllowed: allowed.has('email'),
  });

  for (const channel of channels) {
    const recipient =
      channel === 'email'
        ? (email ?? '')
        : (psid ?? candidate.patient_phone ?? candidate.phone ?? '');
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO notification_jobs
             (id, tenant_id, appointment_id, patient_id, template_key,
              channel, recipient, payload_json, scheduled_at, status,
              idempotency_key, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
            WHERE ${claimExistsSql}${guardSql}`,
        )
        .bind(
          crypto.randomUUID(),
          released.tenantId,
          null,
          candidate.patient_id,
          'waitlist_available',
          channel,
          recipient,
          JSON.stringify({
            ...payload,
            ...(channel === 'messenger' && !psid
              ? { messengerPsidPending: true }
              : {}),
          }),
          nowIso,
          'pending',
          `${eventKeyPrefix}${channel}`,
          nowIso,
          nowIso,
          ...claimBinds,
          ...guardBinds,
        ),
    );
  }

  const metadataJson = JSON.stringify(
    sanitizeBookingAuditMetadata({
      preferredDate: localDate,
      notificationsScheduled: channels.length,
    }),
  );
  statements.push(
    db
      .prepare(
        `INSERT INTO audit_logs
           (id, tenant_id, user_id, action, entity_type, entity_id,
            metadata_json, ip_hash, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
          WHERE ${claimExistsSql}${guardSql}`,
      )
      .bind(
        crypto.randomUUID(),
        isSafeBookingAuditId(released.tenantId) ? released.tenantId : null,
        null,
        'waitlist.available',
        'waitlist',
        isSafeBookingAuditId(candidate.id) ? candidate.id : null,
        metadataJson,
        opts.ipHash && /^[0-9a-f]{64}$/i.test(opts.ipHash)
          ? opts.ipHash
          : null,
        nowIso,
        ...claimBinds,
        ...guardBinds,
      ),
  );

  return {
    statements,
    candidateId: candidate.id,
    channels,
    claimIndex: 0,
    eventKeyPrefix,
  };
}

/**
 * Encola el aviso en batch propio (rutas que ya commitearon la
 * liberación: admin/Inés cuando se cableen, o reintento tras perder
 * el claim dentro del batch de manage). Idempotente por evento: si ya
 * hay job del evento devuelve duplicate sin quemar a la siguiente
 * espera; si la candidata fue tomada en la carrera, prueba la
 * siguiente FIFO (máx. 3).
 */
export async function enqueueWaitlistAvailable(
  db: D1Database,
  released: ReleasedWaitlistSlot,
  opts: {
    now?: Date;
    jobFilter?: NotificationJobFilter;
    ipHash?: string | null;
  } = {},
): Promise<{
  candidateId: string | null;
  channels: ('email' | 'messenger')[];
  created: boolean;
  duplicate?: boolean;
} | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const prepared = await prepareWaitlistAvailableStatements(
      db,
      released,
      opts,
    );
    if (!prepared.candidateId) return null;
    const results = await db.batch(prepared.statements);
    if ((results[prepared.claimIndex]?.meta?.changes ?? 0) > 0) {
      return {
        candidateId: prepared.candidateId,
        channels: prepared.channels,
        created: true,
      };
    }
    const existing = await db
      .prepare(
        `SELECT payload_json FROM notification_jobs
          WHERE tenant_id = ?
            AND substr(idempotency_key, 1, length(?)) = ?
          LIMIT 1`,
      )
      .bind(
        released.tenantId,
        prepared.eventKeyPrefix,
        prepared.eventKeyPrefix,
      )
      .first<{ payload_json: string }>()
      .catch(() => null);
    if (existing) {
      let candidateId: string | null = null;
      try {
        const payload = JSON.parse(existing.payload_json) as {
          waitlistId?: unknown;
        };
        candidateId =
          typeof payload.waitlistId === 'string' ? payload.waitlistId : null;
      } catch {
        candidateId = null;
      }
      return { candidateId, channels: [], created: false, duplicate: true };
    }
    // Claim perdido sin job del evento: la candidata cambió de estado
    // en la carrera; la siguiente FIFO aún puede recibir este espacio.
  }
  return null;
}

/** Preparación best-effort para manage: un fallo de lista no bloquea cancelar/reagendar. */
async function prepareWaitlistAvailableSafe(
  db: D1Database,
  released: ReleasedWaitlistSlot,
  opts: {
    now: Date;
    guard: BatchGuard;
    jobFilter?: NotificationJobFilter;
    ipHash?: string | null;
  },
): Promise<PreparedWaitlistAvailable> {
  try {
    return await prepareWaitlistAvailableStatements(db, released, opts);
  } catch {
    return EMPTY_WAITLIST_AVAILABLE;
  }
}

/**
 * Tras el batch ganador de manage: si el claim en batch no entró
 * (candidata tomada en la carrera o apareció después de preseleccionar),
 * un reintento post-commit idempotente ofrece el espacio a la
 * siguiente FIFO. Best-effort: la cancelación/reagendado ya commiteó.
 */
async function retryWaitlistAvailableAfterCommit(
  db: D1Database,
  released: ReleasedWaitlistSlot,
  prepared: PreparedWaitlistAvailable,
  claimChanges: number | null,
  opts: BookingOptions,
  now: Date,
): Promise<void> {
  if (prepared.candidateId && (claimChanges ?? 0) > 0) return;
  try {
    await enqueueWaitlistAvailable(db, released, {
      now,
      jobFilter: opts.notificationJobFilter,
      ipHash: opts.ipHash,
    });
  } catch {
    // El cron/panel siguen viendo la lista; no se revierte la cita.
  }
}

/** Revalidación servidor: el inicio pedido debe seguir reservable. */
async function assertBookable(
  db: D1Database,
  args: {
    tenant: TenantRow;
    clinicId: string;
    doctorId: string;
    service: ServiceRow;
    startAtIso: string;
    config: BookingConfig;
    now: Date;
    excludeAppointmentId?: string;
    env?: Env;
  },
): Promise<void> {
  const startMs = new Date(args.startAtIso).getTime();
  if (Number.isNaN(startMs)) {
    throw new BookingError(400, 'invalid_start', 'Fecha/hora de inicio inválida.');
  }
  const timeZone = args.tenant.timezone || DEFAULT_TIMEZONE;
  const date = localDateOf(new Date(startMs), timeZone);
  const [availability] = await getAvailability(db, {
    tenantId: args.tenant.id,
    clinicId: args.clinicId,
    doctorId: args.doctorId,
    date,
    durationMinutes: args.service.duration_minutes,
    bufferMinutes: args.service.buffer_after_minutes,
    bufferBeforeMinutes: args.service.buffer_before_minutes,
    config: args.config,
    timeZone,
    now: args.now,
    excludeAppointmentId: args.excludeAppointmentId,
    env: args.env,
  });
  if (!availability || !isBookableStart(args.startAtIso, availability.slots)) {
    throw slotTaken();
  }
}

/* ------------------------------------------------------------------ */
/* Crear cita                                                          */
/* ------------------------------------------------------------------ */

export interface CreateAppointmentInput {
  tenantSlug: string;
  serviceId: string;
  clinicId: string;
  doctorId: string;
  startAt: string; // ISO UTC
  patient: PatientInput;
  notifyChannel: NotifyChannel;
  consent: true;
  notes?: string;
  /**
   * Cobertura declarada (solo reserva web): si viene se valida contra
   * el enum y se guarda en appointments.coverage (migración 0011);
   * si no viene, la columna queda NULL como en admin/Messenger.
   */
  coverage?: AppointmentCoverage | null;
  /** Tipo de visita declarado (solo reserva web); ver coverage. */
  visitType?: AppointmentVisitType | null;
  /** Origen administrativo de la reserva (web por defecto). */
  source?: 'web' | 'messenger' | 'admin';
  /**
   * Clave de idempotencia del cliente (UUID generado al abrir el
   * formulario, reutilizado solo en reintentos de ESTA reserva).
   * Con ella, un reintento idéntico devuelve la cita original
   * (replayed=true, manageToken vacío) en vez de duplicar o rebotar
   * slot_taken contra su propio horario.
   */
  idempotencyKey?: string;
}

export interface CreatedAppointment {
  appointment: {
    id: string;
    code: string;
    startAt: string;
    endAt: string;
    status: AppointmentStatus;
    serviceName: string;
    doctorId: string;
    clinicId: string;
    /** Cobertura guardada en la cita (null = no declarada). */
    coverage: AppointmentCoverage | null;
    /** Tipo de visita guardado en la cita (null = no declarado). */
    visitType: AppointmentVisitType | null;
  };
  /** Vacío en replay idempotente: el token no se reemite (solo hash). */
  manageToken: string;
  manageTokenExpiresAt: string;
  /** true si es el replay de una reserva ya creada con la misma clave. */
  replayed?: boolean;
}

const idempotencyConflict = () =>
  new BookingError(
    409,
    'idempotency_conflict',
    'Esa clave de idempotencia ya se usó con datos distintos. Inicia una reserva nueva.',
  );

/**
 * Replay idempotente: si ya existe la cita derivada de la clave,
 * verifica que sea LA MISMA reserva (servicio/clínica/doctor/horario/
 * canal y contacto de la paciente) y la devuelve sin duplicar cita,
 * paciente, consents ni jobs. Misma clave con datos distintos es
 * 409 idempotency_conflict sin filtrar datos de la cita original.
 * El manage token no se reemite: en DB solo vive su hash y rotarlo
 * invalidaría el enlace del primer comprobante; el replay lleva el
 * folio y el consultorio atiende con él si el enlace se perdió.
 */
/**
 * coverage/visit_type guardados de una cita (migración 0011), para la
 * huella de idempotencia y la respuesta del replay. Lectura separada
 * y tolerante: una DB aún sin la migración (pruebas con esquema
 * parcial 0001/0002) devuelve nulls en vez de tronar la reserva; otro
 * error de D1 sí se propaga.
 */
async function readAppointmentCoverageVisitType(
  db: D1Database,
  tenantId: string,
  appointmentId: string,
): Promise<{ coverage: AppointmentCoverage | null; visitType: AppointmentVisitType | null }> {
  try {
    const row = await db
      .prepare(
        `SELECT coverage, visit_type FROM appointments
          WHERE id = ? AND tenant_id = ?`,
      )
      .bind(appointmentId, tenantId)
      .first<{
        coverage: AppointmentCoverage | null;
        visit_type: AppointmentVisitType | null;
      }>();
    return {
      coverage: row?.coverage ?? null,
      visitType: row?.visit_type ?? null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/no such column/i.test(message)) return { coverage: null, visitType: null };
    throw error;
  }
}

async function findIdempotentReplay(
  db: D1Database,
  tenant: TenantRow,
  appointmentId: string,
  input: CreateAppointmentInput,
  startsAt: string,
): Promise<CreatedAppointment | null> {
  const row = await db
    .prepare(
      `SELECT a.id, a.clinic_id, a.doctor_id, a.service_id, a.patient_id,
              a.code, a.starts_at, a.ends_at, a.status, a.notify_channel,
              s.name AS service_name
         FROM appointments a
         LEFT JOIN services s ON s.id = a.service_id AND s.tenant_id = a.tenant_id
        WHERE a.id = ? AND a.tenant_id = ?`,
    )
    .bind(appointmentId, tenant.id)
    .first<{
      id: string;
      clinic_id: string;
      doctor_id: string;
      service_id: string;
      patient_id: string;
      code: string;
      starts_at: string;
      ends_at: string;
      status: AppointmentStatus;
      notify_channel: NotifyChannel;
      service_name: string | null;
    }>();
  if (!row) return null;

  // Huella de la reserva: servicio/clínica/doctor/horario/canal Y
  // coverage/visitType declarados (0011). Misma clave con una
  // cobertura o tipo de visita distinto es OTRA reserva: 409.
  const storedCoverage = await readAppointmentCoverageVisitType(
    db,
    tenant.id,
    row.id,
  );
  const sameBooking =
    row.clinic_id === input.clinicId &&
    row.doctor_id === input.doctorId &&
    row.service_id === input.serviceId &&
    row.starts_at === startsAt &&
    row.notify_channel === input.notifyChannel &&
    storedCoverage.coverage === (input.coverage ?? null) &&
    storedCoverage.visitType === (input.visitType ?? null);
  if (!sameBooking) throw idempotencyConflict();

  // Contacto: el correo/teléfono aportado debe ser el de la paciente
  // de la cita original (quien adivine la clave sin ser la paciente
  // no obtiene ni el folio). Sin correo ni teléfono (Messenger solo
  // nombre) se compara el nombre guardado.
  const patient = await db
    .prepare(
      `SELECT full_name, phone, email FROM patients WHERE id = ? AND tenant_id = ?`,
    )
    .bind(row.patient_id, tenant.id)
    .first<{ full_name: string; phone: string | null; email: string | null }>();
  const email = cleanEmail(input.patient.email);
  const phone = cleanPhone(input.patient.phone);
  // Basta UN contacto que coincida, no ambos: al crear, un correo/
  // teléfono distinto al del expediente NO se sobrescribe (REVIEW-3
  // #3), así que exigir ambos hacía que el reintento idéntico de una
  // paciente existente (formulario con otro teléfono que el guardado)
  // rebotara idempotency_conflict en vez de replay. Y no se pierde
  // seguridad: quien conoce la clave y un contacto ya podía omitir
  // el otro campo y pasar igual. El nombre solo casa cuando el
  // reintento no trae contacto o la paciente no tiene ninguno
  // guardado (Messenger solo nombre).
  const emailMatches =
    !!email && patient?.email != null && normalizeEmail(patient.email) === email;
  const phoneMatches =
    !!phone && patient?.phone != null && cleanPhone(patient.phone) === phone;
  const nameMatches =
    patient?.full_name.trim().toLowerCase() ===
    input.patient.fullName.trim().toLowerCase();
  const patientHasContact = !!(patient?.email?.trim() || patient?.phone?.trim());
  const contactMatches =
    emailMatches ||
    phoneMatches ||
    (nameMatches && ((!email && !phone) || !patientHasContact));
  if (!patient || !contactMatches) throw idempotencyConflict();

  return {
    appointment: {
      id: row.id,
      code: row.code,
      startAt: row.starts_at,
      endAt: row.ends_at,
      status: row.status,
      serviceName: row.service_name ?? '',
      doctorId: row.doctor_id,
      clinicId: row.clinic_id,
      coverage: storedCoverage.coverage,
      visitType: storedCoverage.visitType,
    },
    manageToken: '',
    manageTokenExpiresAt: manageTokenExpiresAt(row.ends_at),
    replayed: true,
  };
}

export async function createAppointment(
  db: D1Database,
  input: CreateAppointmentInput,
  opts: BookingOptions = {},
): Promise<CreatedAppointment> {
  assertBookingInputBasics(input);
  assertPatientEmailRequired(input);
  assertCoverageVisitType(input);
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const tenant = await requireTenant(db, input.tenantSlug);

  const startMs = new Date(input.startAt).getTime();
  if (Number.isNaN(startMs)) {
    throw new BookingError(400, 'invalid_start', 'Fecha/hora de inicio inválida.');
  }
  const startsAt = new Date(startMs).toISOString();

  // Idempotencia ANTES de revalidar disponibilidad: en el reintento
  // el horario ya está ocupado por la propia cita original y
  // assertBookable rebotaría slot_taken contra sí misma. También va
  // antes de exigir servicio activo: si el consultorio lo desactivó
  // tras la primera reserva, el replay sigue devolviendo su cita.
  const idempotencyKey = normalizeBookingIdempotencyKey(input.idempotencyKey);
  const idempotentAppointmentId = idempotencyKey
    ? await bookingIdempotencyAppointmentId(tenant.id, idempotencyKey)
    : null;
  if (idempotentAppointmentId) {
    const replay = await findIdempotentReplay(
      db,
      tenant,
      idempotentAppointmentId,
      input,
      startsAt,
    );
    if (replay) return replay;
  }

  const service = await requireService(db, tenant.id, input.serviceId);
  await requireClinicDoctor(db, tenant.id, input.clinicId, input.doctorId, service);
  const config = await getBookingConfig(db, tenant.id);
  // Hold temporal vencido de otra paciente: se libera aquí mismo, sin
  // esperar al cron, para que nunca bloquee una reserva real.
  await releaseExpiredAppointmentHolds(db, { tenantId: tenant.id, now }).catch(
    () => 0,
  );

  const endsAt = new Date(startMs + service.duration_minutes * MINUTE_MS).toISOString();

  // Intentos acotados para colisiones recuperables dentro de la misma
  // petición: folio/hash de token (regenerar), correo de paciente en
  // carrera (re-resolver a la ganadora) e id sin clave (regenerar).
  // Cada intento revalida disponibilidad y re-resuelve paciente; el
  // batch revertido no deja nada (ni paciente huérfano).
  const MAX_ATTEMPTS = 3;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    // Nunca confiar en el cliente: revalidar contra DB en este instante.
    await assertBookable(db, {
      tenant,
      clinicId: input.clinicId,
      doctorId: input.doctorId,
      service,
      // ISO normalizado (el que se guarda), no el crudo del cliente:
      // un formato equivalente (+00:00, sin milisegundos) no debe
      // rebotar slot_taken si la comparación de lugares es textual.
      startAtIso: startsAt,
      config,
      now,
      env: opts.env,
    });

    // Paciente existente: no se sobrescribe su contacto (REVIEW-3 #3);
    // relleno de vacíos o INSERT de paciente nueva van dentro del
    // batch de abajo (sin huérfanos si el batch truena).
    const resolvedPatient = await resolvePatientForBooking(
      db,
      tenant.id,
      input.patient,
      input.notifyChannel,
      nowIso,
    );
    const patient = resolvedPatient.patient;

    const appointmentId = idempotentAppointmentId ?? crypto.randomUUID();
    const code = generateAppointmentCode();
    // Un solo enlace por cita (bug 2026-12-15): con secreto fuerte el
    // token nace determinista (misma derivación del correo), así el
    // enlace del comprobante/Messenger y el del correo de confirmación
    // son EL MISMO y el correo ya no rota el hash matando el primero.
    // Sin secreto (demo/pruebas) aleatorio como siempre; el correo no
    // deriva enlace sin ese secreto. En reintento por colisión de hash
    // (attempt>0) se regenera aleatorio: el determinista repetiría la
    // colisión; ese caso rarísimo sí rotaría al llegar el correo.
    const manageSecret = attempt === 0 ? strongManageSecret(opts.env) : '';
    const manageToken = manageSecret
      ? await deriveManageToken(manageSecret, tenant.id, appointmentId, patient.id)
      : generateManageToken();
    const manageTokenHash = await hashToken(manageToken);

    const jobs = planNotificationJobs(startsAt, input.notifyChannel, now, 'created', tenant.timezone || DEFAULT_TIMEZONE);
    // REVIEW-3 #2: payload SIN manage token/enlace personal. Solo
    // appointmentId + folio; {{manage_url}} en plantillas caerá a la URL
    // genérica de reserva y el enlace personal va solo en el
    // comprobante web / respuesta inmediata (en memoria, no en DB).
    const payload = {
      appointmentId,
      appointmentCode: code,
      appointment_code: code,
      code,
      serviceName: service.name,
      service_name: service.name,
      startsAt,
      endsAt,
      timezone: tenant.timezone || DEFAULT_TIMEZONE,
    };

    // coverage/visit_type (0011): las columnas se agregan AL FINAL de
    // la lista y de los binds SOLO si la reserva los trae (ruta
    // pública). Sin ellos el INSERT queda idéntico al histórico:
    // admin/Messenger no los capturan (NULL por default) y las DB de
    // prueba con esquema parcial (0001/0002) siguen reservando igual.
    const coverage = input.coverage ?? null;
    const visitType = input.visitType ?? null;
    const withCoverageVisitType = coverage !== null || visitType !== null;
    const appointmentInsert = db
      .prepare(
        withCoverageVisitType
          ? `INSERT INTO appointments
               (id, tenant_id, clinic_id, doctor_id, service_id, patient_id, code,
                starts_at, ends_at, status, notify_channel, consent_given, consent_at,
                manage_token_hash, source, price_cents, currency, notes,
                created_at, updated_at, coverage, visit_type)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'reserved', ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          : `INSERT INTO appointments
               (id, tenant_id, clinic_id, doctor_id, service_id, patient_id, code,
                starts_at, ends_at, status, notify_channel, consent_given, consent_at,
                manage_token_hash, source, price_cents, currency, notes,
                created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'reserved', ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        appointmentId,
        tenant.id,
        input.clinicId,
        input.doctorId,
        service.id,
        patient.id,
        code,
        startsAt,
        endsAt,
        input.notifyChannel,
        nowIso,
        manageTokenHash,
        input.source ?? 'web',
        service.price_cents,
        service.currency,
        input.notes ?? null,
        nowIso,
        nowIso,
        ...(withCoverageVisitType ? [coverage, visitType] : []),
      );

    const statements: D1PreparedStatement[] = [
      // Paciente primero: las FK de cita/consents/jobs lo referencian.
      ...(resolvedPatient.insertStatement ? [resolvedPatient.insertStatement] : []),
      ...(resolvedPatient.fillStatement ? [resolvedPatient.fillStatement] : []),
      appointmentInsert,
      ...slotStatements(db, {
        tenantId: tenant.id,
        appointmentId,
        doctorId: input.doctorId,
        clinicId: input.clinicId,
        startMs,
        service,
        config,
        nowIso,
      }),
      ...consentStatements(db, tenant.id, patient.id, appointmentId, opts, nowIso),
      historyStatement(db, tenant.id, appointmentId, null, 'reserved', 'Reserva web', nowIso),
      ...jobStatements(db, {
        tenantId: tenant.id,
        appointmentId,
        patient,
        jobs,
        payload,
        nowIso,
        // Automations: el aviso apagado no nace 'pending' en el
        // batch (sin opción del caller, van todos como siempre).
        jobFilter: opts.notificationJobFilter,
      }),
      auditStatement(
        db,
        tenant.id,
        'appointment.create',
        appointmentId,
        { code, startsAt, doctorId: input.doctorId, serviceId: service.id },
        opts,
        nowIso,
      ),
    ];

    try {
      // Batch D1 = transacción: o entra todo o no entra nada.
      await db.batch(statements);
    } catch (error) {
      const target = uniqueViolationTarget(error);
      if (!target) throw error;
      if (target === 'slot' || target === 'appointment_id' || target === 'other') {
        // Carrera contra el mismo reintento (o contra otra reserva):
        // si la ganadora es esta misma clave, es replay, no error.
        if (idempotentAppointmentId) {
          const replay = await findIdempotentReplay(
            db,
            tenant,
            idempotentAppointmentId,
            input,
            startsAt,
          );
          if (replay) return replay;
        }
        if (target === 'appointment_id' && attempt < MAX_ATTEMPTS - 1) {
          continue; // id aleatorio colisionó sin clave: regenerar
        }
        throw slotTaken();
      }
      // code / manage_token / patient: recuperable regenerando o
      // re-resolviendo en el siguiente intento.
      if (attempt < MAX_ATTEMPTS - 1) continue;
      throw new BookingError(
        409,
        target === 'patient' ? 'patient_conflict' : 'code_collision',
        target === 'patient'
          ? 'Tu registro acaba de actualizarse. Inténtalo de nuevo, por favor.'
          : 'No pudimos generar tu folio de cita. Inténtalo de nuevo, por favor.',
      );
    }

    fireCalendarSync(
      {
        action: 'created',
        tenantId: tenant.id,
        appointmentId,
        doctorId: input.doctorId,
        clinicId: input.clinicId,
        startsAt,
        endsAt,
        googleEventId: null,
      },
      opts,
    );

    return {
      appointment: {
        id: appointmentId,
        code,
        startAt: startsAt,
        endAt: endsAt,
        status: 'reserved',
        serviceName: service.name,
        doctorId: input.doctorId,
        clinicId: input.clinicId,
        coverage,
        visitType,
      },
      manageToken,
      manageTokenExpiresAt: manageTokenExpiresAt(endsAt),
    };
  }
  // Inalcanzable: el loop siempre retorna o lanza en el último intento.
  throw slotTaken();
}


/* ------------------------------------------------------------------ */
/* Hold temporal Messenger (caso Abril 2026-12-16)                     */
/*                                                                     */
/* Problema raíz: la paciente elegía horario, daba todos sus datos y  */
/* al preguntar por el aviso de privacidad / confirmar, el horario ya */
/* lo había tomado otra persona: no había folio porque la cita solo   */
/* nacía al final (request_appointment -> createAppointment).         */
/*                                                                     */
/* Diseño mínimo sin migración: el hold ES una cita status='pending'  */
/* con sus appointment_slots (el UNIQUE doctor+slot ya bloquea la     */
/* disponibilidad de todas las vías), marcada en internal_notes con   */
/* `hold:messenger:v1 expires_at=<ISO UTC>`. Mientras es hold:        */
/* consent_given=0, sin filas en consents, sin notification_jobs, sin */
/* espejo Google (syncAppointment/reconciliación lo saltan) y sin     */
/* folio: code lleva un placeholder HOLD-… que nunca se le muestra a  */
/* la paciente ni sirve como folio (findOwn* lo excluye). El folio    */
/* PM-…, el manage token real, los consents, los jobs y el espejo     */
/* Google nacen SOLO al convertir, tras el consentimiento, en UN      */
/* batch atómico pending->reserved con guarda CAS: doble confirmación */
/* = una conversión y un replay con el mismo folio, jobs una vez.     */
/*                                                                     */
/* Expiración: 15 min desde que se aparta; cada mensaje de la         */
/* paciente en el flujo lo renueva (preguntar no pierde el horario),  */
/* con tope duro de 45 min desde su creación para no bloquear la      */
/* agenda eternamente. Al vencer se libera (cancelled + borrar slots  */
/* en el mismo batch guardado) desde el cron de 5 min y, de forma     */
/* perezosa, antes de crear otro hold/reserva o listar horarios: un   */
/* hold vencido nunca bloquea a otra paciente aunque el cron no haya  */
/* pasado todavía.                                                    */
/* ------------------------------------------------------------------ */

export const APPOINTMENT_HOLD_TTL_MS = 15 * MINUTE_MS;
export const APPOINTMENT_HOLD_MAX_MS = 45 * MINUTE_MS;
export const APPOINTMENT_HOLD_MARKER_PREFIX = 'hold:messenger:v1 expires_at=';
/** SQL: la fila es un hold temporal (no una cita pending del panel). */
export const APPOINTMENT_HOLD_SQL =
  `(status = 'pending' AND internal_notes LIKE '${APPOINTMENT_HOLD_MARKER_PREFIX}%')`;
const HOLD_EXPIRY_SQL = `substr(internal_notes, ${APPOINTMENT_HOLD_MARKER_PREFIX.length + 1}, 24)`;

export function appointmentHoldExpiresAt(internalNotes: unknown): string | null {
  if (typeof internalNotes !== 'string') return null;
  if (!internalNotes.startsWith(APPOINTMENT_HOLD_MARKER_PREFIX)) return null;
  const iso = internalNotes.slice(
    APPOINTMENT_HOLD_MARKER_PREFIX.length,
    APPOINTMENT_HOLD_MARKER_PREFIX.length + 24,
  );
  return Number.isNaN(new Date(iso).getTime()) ? null : iso;
}

export function isAppointmentHold(row: {
  status?: unknown;
  internal_notes?: unknown;
}): boolean {
  return row.status === 'pending' && appointmentHoldExpiresAt(row.internal_notes) !== null;
}

export interface AppointmentHold {
  id: string;
  tenantId: string;
  clinicId: string;
  doctorId: string;
  serviceId: string;
  patientId: string;
  startAt: string;
  endAt: string;
  expiresAt: string;
  createdAt: string;
}

interface HoldRow {
  id: string;
  tenant_id: string;
  clinic_id: string;
  doctor_id: string;
  service_id: string;
  patient_id: string;
  starts_at: string;
  ends_at: string;
  internal_notes: string | null;
  created_at: string;
}

const HOLD_COLS =
  'id, tenant_id, clinic_id, doctor_id, service_id, patient_id, starts_at, ends_at, internal_notes, created_at';

function holdFromRow(row: HoldRow): AppointmentHold | null {
  const expiresAt = appointmentHoldExpiresAt(row.internal_notes);
  if (!expiresAt) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    clinicId: row.clinic_id,
    doctorId: row.doctor_id,
    serviceId: row.service_id,
    patientId: row.patient_id,
    startAt: row.starts_at,
    endAt: row.ends_at,
    expiresAt,
    createdAt: row.created_at,
  };
}

/**
 * Libera holds vencidos (o uno concreto si `appointmentId` viene, p.
 * ej. la paciente cambió de horario): cancelled + borrar slots +
 * historial + auditoría en un batch por hold, todo guardado por el
 * sello de ESTA operación. Si en el camino el hold se convirtió a
 * reserved (la paciente confirmó justo a tiempo), el UPDATE cambia 0
 * filas y los secundarios guardados no tocan nada: nunca se cancela
 * una cita ya confirmada. Devuelve cuántos se liberaron.
 */
export async function releaseExpiredAppointmentHolds(
  db: D1Database,
  opts: { tenantId?: string; appointmentId?: string; now?: Date; limit?: number } = {},
): Promise<number> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const limit = Math.min(Math.max(1, Math.floor(opts.limit ?? 50) || 50), 200);
  const { results } = await db
    .prepare(
      `SELECT ${HOLD_COLS} FROM appointments
        WHERE ${APPOINTMENT_HOLD_SQL}
          AND (${HOLD_EXPIRY_SQL} <= ? OR starts_at <= ?)
          AND (? IS NULL OR tenant_id = ?)
          AND (? IS NULL OR id = ?)
        ORDER BY starts_at ASC LIMIT ${limit}`,
    )
    .bind(
      nowIso,
      nowIso,
      opts.tenantId ?? null,
      opts.tenantId ?? null,
      opts.appointmentId ?? null,
      opts.appointmentId ?? null,
    )
    .all<HoldRow>()
    .catch(() => ({ results: [] as HoldRow[] }));
  let released = 0;
  for (const row of results ?? []) {
    const stamp = operationStamp(now);
    const guard: BatchGuard = {
      conditionSql: 'id = ? AND tenant_id = ? AND status = ? AND updated_at = ?',
      binds: [row.id, row.tenant_id, 'cancelled', stamp],
    };
    try {
      const batch = await db.batch([
        db
          .prepare(
            `UPDATE appointments
                SET status = 'cancelled', cancelled_at = ?,
                    cancellation_reason = 'hold_expired', updated_at = ?
              WHERE id = ? AND tenant_id = ? AND ${APPOINTMENT_HOLD_SQL}
                AND (${HOLD_EXPIRY_SQL} <= ? OR starts_at <= ?)`,
          )
          .bind(stamp, stamp, row.id, row.tenant_id, nowIso, nowIso),
        db
          .prepare(
            `DELETE FROM appointment_slots
              WHERE tenant_id = ? AND appointment_id = ? AND ${guardExistsSql(guard)}`,
          )
          .bind(row.tenant_id, row.id, ...guard.binds),
        historyStatement(
          db, row.tenant_id, row.id, 'pending', 'cancelled',
          'Apartado temporal vencido sin confirmación', nowIso, guard,
        ),
        auditStatement(
          db, row.tenant_id, 'appointment.hold_expired', row.id,
          { startsAt: row.starts_at, via: 'messenger' }, {}, nowIso, guard,
        ),
      ]);
      if ((batch[0]?.meta?.changes ?? 0) > 0) {
        released += 1;
        if (row.starts_at > nowIso) await enqueueWaitlistAvailable(db, {
          tenantId: row.tenant_id, appointmentId: row.id, clinicId: row.clinic_id,
          doctorId: row.doctor_id, serviceId: row.service_id, patientId: row.patient_id,
          startsAt: row.starts_at, endsAt: row.ends_at, eventId: `hold-expired:${row.id}:${stamp}`,
        }, { now }).catch(() => null);
      }
    } catch {
      // Un hold que truena no frena la liberación de los demás; el
      // próximo cron / intento perezoso lo retoma.
    }
  }
  return released;
}

/** Libera UN hold vivo concreto (cambio de horario de la paciente). */
export async function releaseAppointmentHold(
  db: D1Database,
  tenantId: string,
  appointmentId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const nowIso = now.toISOString();
  const stamp = operationStamp(now);
  const guard: BatchGuard = {
    conditionSql: 'id = ? AND tenant_id = ? AND status = ? AND updated_at = ?',
    binds: [appointmentId, tenantId, 'cancelled', stamp],
  };
  try {
    const batch = await db.batch([
      db
        .prepare(
          `UPDATE appointments
              SET status = 'cancelled', cancelled_at = ?,
                  cancellation_reason = 'hold_released', updated_at = ?
            WHERE id = ? AND tenant_id = ? AND ${APPOINTMENT_HOLD_SQL}`,
        )
        .bind(stamp, stamp, appointmentId, tenantId),
      db
        .prepare(
          `DELETE FROM appointment_slots
            WHERE tenant_id = ? AND appointment_id = ? AND ${guardExistsSql(guard)}`,
        )
        .bind(tenantId, appointmentId, ...guard.binds),
      historyStatement(
        db, tenantId, appointmentId, 'pending', 'cancelled',
        'Apartado temporal liberado (cambio de horario)', nowIso, guard,
      ),
      auditStatement(
        db, tenantId, 'appointment.hold_released', appointmentId,
        { via: 'messenger' }, {}, nowIso, guard,
      ),
    ]);
    return (batch[0]?.meta?.changes ?? 0) > 0;
  } catch {
    return false;
  }
}

/**
 * Renueva la expiración de un hold vivo sin pasar el tope duro desde
 * su creación. Si ya venció o llegó al tope, no revive: devuelve null
 * y el caller libera/re-aparta contra disponibilidad real.
 */
export async function renewAppointmentHold(
  db: D1Database,
  hold: AppointmentHold,
  now: Date = new Date(),
): Promise<AppointmentHold | null> {
  const createdMs = new Date(hold.createdAt).getTime();
  const capMs = Number.isNaN(createdMs)
    ? now.getTime() + APPOINTMENT_HOLD_TTL_MS
    : createdMs + APPOINTMENT_HOLD_MAX_MS;
  const expiresMs = Math.min(now.getTime() + APPOINTMENT_HOLD_TTL_MS, capMs);
  if (expiresMs <= now.getTime()) return null;
  const expiresAt = new Date(expiresMs).toISOString();
  const res = await db
    .prepare(
      `UPDATE appointments SET internal_notes = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ? AND ${APPOINTMENT_HOLD_SQL}
          AND ${HOLD_EXPIRY_SQL} > ? AND starts_at > ?`,
    )
    .bind(
      `${APPOINTMENT_HOLD_MARKER_PREFIX}${expiresAt}`,
      now.toISOString(),
      hold.id,
      hold.tenantId,
      now.toISOString(),
      now.toISOString(),
    )
    .run()
    .catch(() => null);
  return (res?.meta?.changes ?? 0) > 0 ? { ...hold, expiresAt } : null;
}

export interface CreateAppointmentHoldInput {
  tenantSlug: string;
  serviceId: string;
  clinicId: string;
  doctorId: string;
  startAt: string;
  patient: PatientInput;
  notes?: string;
}

/**
 * Aparta el horario SIN confirmar: pending + slots en un batch, sin
 * consentimiento, sin jobs, sin folio y sin Google. Revalida
 * disponibilidad en servidor igual que createAppointment; si otra
 * paciente ganó el horario lanza BookingError slot_taken.
 */
export async function createAppointmentHold(
  db: D1Database,
  input: CreateAppointmentHoldInput,
  opts: BookingOptions = {},
): Promise<AppointmentHold> {
  assertPatientFullName(input.patient);
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const tenant = await requireTenant(db, input.tenantSlug);
  const startMs = new Date(input.startAt).getTime();
  if (Number.isNaN(startMs) || startMs <= now.getTime()) throw slotTaken();
  const startsAt = new Date(startMs).toISOString();
  // Un hold vencido ajeno no bloquea este apartado aunque el cron de
  // 5 min aún no haya pasado.
  await releaseExpiredAppointmentHolds(db, { tenantId: tenant.id, now }).catch(
    () => 0,
  );
  const service = await requireService(db, tenant.id, input.serviceId);
  await requireClinicDoctor(db, tenant.id, input.clinicId, input.doctorId, service);
  const config = await getBookingConfig(db, tenant.id);
  const endsAt = new Date(startMs + service.duration_minutes * MINUTE_MS).toISOString();
  const expiresAt = new Date(now.getTime() + APPOINTMENT_HOLD_TTL_MS).toISOString();

  for (let attempt = 0; attempt < 3; attempt++) {
    await assertBookable(db, {
      tenant,
      clinicId: input.clinicId,
      doctorId: input.doctorId,
      service,
      startAtIso: startsAt,
      config,
      now,
      env: opts.env,
    });
    const resolvedPatient = await resolvePatientForBooking(
      db, tenant.id, input.patient, 'both', nowIso,
    );
    const appointmentId = crypto.randomUUID();
    // Placeholder interno, jamás folio: no se muestra a la paciente y
    // al convertir se reemplaza por el PM-… real en el mismo UPDATE.
    const placeholderCode = `HOLD-${appointmentId.replace(/-/g, '').slice(0, 12).toUpperCase()}`;
    // Hash de un token que nadie conoce: /manage no abre un hold.
    const manageTokenHash = await hashToken(generateManageToken());
    const statements: D1PreparedStatement[] = [
      ...(resolvedPatient.insertStatement ? [resolvedPatient.insertStatement] : []),
      ...(resolvedPatient.fillStatement ? [resolvedPatient.fillStatement] : []),
      db
        .prepare(
          `INSERT INTO appointments
             (id, tenant_id, clinic_id, doctor_id, service_id, patient_id, code,
              starts_at, ends_at, status, notify_channel, consent_given, consent_at,
              manage_token_hash, source, price_cents, currency, notes, internal_notes,
              created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'both', 0, NULL,
                   ?, 'messenger', ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          appointmentId,
          tenant.id,
          input.clinicId,
          input.doctorId,
          service.id,
          resolvedPatient.patient.id,
          placeholderCode,
          startsAt,
          endsAt,
          manageTokenHash,
          service.price_cents,
          service.currency,
          input.notes ?? null,
          `${APPOINTMENT_HOLD_MARKER_PREFIX}${expiresAt}`,
          nowIso,
          nowIso,
        ),
      ...slotStatements(db, {
        tenantId: tenant.id,
        appointmentId,
        doctorId: input.doctorId,
        clinicId: input.clinicId,
        startMs,
        service,
        config,
        nowIso,
      }),
      historyStatement(
        db, tenant.id, appointmentId, null, 'pending',
        'Apartado temporal Messenger (sin confirmar)', nowIso,
      ),
      auditStatement(
        db, tenant.id, 'appointment.hold_create', appointmentId,
        { startsAt, doctorId: input.doctorId, serviceId: service.id, via: 'messenger' },
        opts, nowIso,
      ),
    ];
    try {
      await db.batch(statements);
    } catch (error) {
      const target = uniqueViolationTarget(error);
      if (target === 'slot') throw slotTaken();
      if (target && attempt < 2) continue; // paciente/código en carrera: re-resolver
      throw error;
    }
    return {
      id: appointmentId,
      tenantId: tenant.id,
      clinicId: input.clinicId,
      doctorId: input.doctorId,
      serviceId: service.id,
      patientId: resolvedPatient.patient.id,
      startAt: startsAt,
      endAt: endsAt,
      expiresAt,
      createdAt: nowIso,
    };
  }
  throw slotTaken();
}

export interface ConvertAppointmentHoldInput {
  tenantSlug: string;
  holdId: string;
  notifyChannel: NotifyChannel;
  /** Solo true tras aceptación explícita del aviso de privacidad. */
  consent: true;
  /** Nombre real del chat para reparar una ficha legada inválida. */
  patientFullName?: string;
  notes?: string;
}

/**
 * Convierte el hold en cita reserved SOLO con consentimiento: folio,
 * manage token, consents, jobs e historial nacen en el mismo batch
 * guardado por CAS (pending + marcador + no vencido). Devuelve null
 * si el hold ya no está vivo (venció/se liberó): el caller puede
 * intentar la reserva normal contra disponibilidad real. Si otra
 * confirmación simultánea ganó, devuelve replay con el MISMO folio
 * sin duplicar jobs/consents. El espejo Google se dispara aquí, nunca
 * al apartar.
 */
export async function convertAppointmentHold(
  db: D1Database,
  input: ConvertAppointmentHoldInput,
  opts: BookingOptions = {},
): Promise<CreatedAppointment | null> {
  if (input.consent !== true) {
    throw new BookingError(
      400,
      'consent_required',
      'Necesitamos tu consentimiento para registrar la cita y enviarte avisos.',
    );
  }
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const tenant = await requireTenant(db, input.tenantSlug);
  const row = await db
    .prepare(
      `SELECT ${HOLD_COLS}, code, status, notify_channel FROM appointments
        WHERE id = ? AND tenant_id = ?`,
    )
    .bind(input.holdId, tenant.id)
    .first<HoldRow & { code: string; status: AppointmentStatus; notify_channel: NotifyChannel }>();
  if (!row) return null;
  if (row.status !== 'pending') {
    // Replay de una conversión ya ganada (doble «sí» / reentrega).
    if (row.status === 'reserved' || row.status === 'confirmed') {
      const service = await db
        .prepare('SELECT name FROM services WHERE id = ? AND tenant_id = ?')
        .bind(row.service_id, tenant.id)
        .first<{ name: string }>()
        .catch(() => null);
      return {
        appointment: {
          id: row.id,
          code: row.code,
          startAt: row.starts_at,
          endAt: row.ends_at,
          status: row.status,
          serviceName: service?.name ?? '',
          doctorId: row.doctor_id,
          clinicId: row.clinic_id,
          // Hold de Messenger: coverage/visitType viven en el intake
          // del chat, no en la cita (columnas 0011 quedan NULL).
          coverage: null,
          visitType: null,
        },
        manageToken: '',
        manageTokenExpiresAt: manageTokenExpiresAt(row.ends_at),
        replayed: true,
      };
    }
    return null;
  }
  const hold = holdFromRow(row);
  if (!hold) return null; // pending del panel: no es hold, no se convierte aquí
  if (
    new Date(hold.expiresAt).getTime() <= now.getTime() ||
    new Date(hold.startAt).getTime() <= now.getTime()
  ) {
    await releaseExpiredAppointmentHolds(db, {
      tenantId: tenant.id, appointmentId: hold.id, now,
    }).catch(() => 0);
    return null;
  }
  const service = await requireService(db, tenant.id, hold.serviceId, {
    allowInactive: true,
  });
  const patient = await db
    .prepare(
      'SELECT id, full_name, phone, email, messenger_psid FROM patients WHERE id = ? AND tenant_id = ?',
    )
    .bind(hold.patientId, tenant.id)
    .first<PatientRow>();
  if (!patient) return null;
  const repairedName = validatePatientFullName(patient.full_name)
    ? null
    : validatePatientFullName(input.patientFullName);
  if (!validatePatientFullName(patient.full_name) && !repairedName) {
    throw new BookingError(400, 'invalid_patient', 'Escribe tu nombre completo.');
  }
  const effectivePatient = repairedName
    ? { ...patient, full_name: repairedName }
    : patient;

  for (let attempt = 0; attempt < 3; attempt++) {
    const code = generateAppointmentCode();
    const manageSecret = attempt === 0 ? strongManageSecret(opts.env) : '';
    const manageToken = manageSecret
      ? await deriveManageToken(manageSecret, tenant.id, hold.id, patient.id)
      : generateManageToken();
    const manageTokenHash = await hashToken(manageToken);
    const jobs = planNotificationJobs(
      hold.startAt, input.notifyChannel, now, 'created',
      tenant.timezone || DEFAULT_TIMEZONE,
    );
    const payload = {
      appointmentId: hold.id,
      appointmentCode: code,
      appointment_code: code,
      code,
      serviceName: service.name,
      service_name: service.name,
      startsAt: hold.startAt,
      endsAt: hold.endAt,
      timezone: tenant.timezone || DEFAULT_TIMEZONE,
    };
    const stamp = operationStamp(now);
    const guard: BatchGuard = {
      conditionSql: 'id = ? AND tenant_id = ? AND status = ? AND updated_at = ?',
      binds: [hold.id, tenant.id, 'reserved', stamp],
    };
    let changes = 0;
    try {
      const batch = await db.batch([
        db
          .prepare(
            `UPDATE appointments
                SET status = 'reserved', code = ?, manage_token_hash = ?,
                    consent_given = 1, consent_at = ?, notify_channel = ?,
                    notes = COALESCE(?, notes), internal_notes = NULL,
                    updated_at = ?
              WHERE id = ? AND tenant_id = ? AND ${APPOINTMENT_HOLD_SQL}
                AND ${HOLD_EXPIRY_SQL} > ? AND starts_at > ?`,
          )
          .bind(
            code, manageTokenHash, nowIso, input.notifyChannel,
            input.notes ?? null, stamp, hold.id, tenant.id, nowIso, nowIso,
          ),
                ...(repairedName
          ? [
              db
                .prepare(
                  `UPDATE patients
                      SET full_name = ?, updated_at = ?
                    WHERE id = ? AND tenant_id = ? AND full_name = ?
                      AND EXISTS (
                        SELECT 1 FROM appointments
                         WHERE id = ? AND tenant_id = ? AND status = 'reserved'
                           AND updated_at = ?
                      )`,
                )
                .bind(
                  repairedName, nowIso, patient.id, tenant.id,
                  patient.full_name, hold.id, tenant.id, stamp,
                ),
            ]
          : []),
        ...consentStatements(db, tenant.id, patient.id, hold.id, opts, nowIso, guard),
        historyStatement(
          db, tenant.id, hold.id, 'pending', 'reserved',
          'Reserva Messenger confirmada (apartado convertido)', nowIso, guard,
        ),
        ...jobStatements(db, {
          tenantId: tenant.id,
          appointmentId: hold.id,
          patient: effectivePatient,
          jobs,
          payload,
          nowIso,
          guard,
          jobFilter: opts.notificationJobFilter,
        }),
        auditStatement(
          db, tenant.id, 'appointment.create', hold.id,
          { code, startsAt: hold.startAt, doctorId: hold.doctorId, serviceId: service.id, via: 'messenger' },
          opts, nowIso, guard,
        ),
      ]);
      changes = batch[0]?.meta?.changes ?? 0;
    } catch (error) {
      const target = uniqueViolationTarget(error);
      if ((target === 'code' || target === 'manage_token') && attempt < 2) continue;
      throw error;
    }
    if (changes === 0) {
      // Otra confirmación ganó entre la lectura y el batch (o venció
      // justo ahí): re-leer una vez y devolver replay/null sin
      // duplicar nada ni recursar.
      const current = await db
        .prepare(
          `SELECT ${HOLD_COLS}, code, status FROM appointments
            WHERE id = ? AND tenant_id = ?`,
        )
        .bind(hold.id, tenant.id)
        .first<HoldRow & { code: string; status: AppointmentStatus }>()
        .catch(() => null);
      if (current && (current.status === 'reserved' || current.status === 'confirmed')) {
        return {
          appointment: {
            id: current.id,
            code: current.code,
            startAt: current.starts_at,
            endAt: current.ends_at,
            status: current.status,
            serviceName: service.name,
            doctorId: current.doctor_id,
            clinicId: current.clinic_id,
            coverage: null,
            visitType: null,
          },
          manageToken: '',
          manageTokenExpiresAt: manageTokenExpiresAt(current.ends_at),
          replayed: true,
        };
      }
      return null;
    }
    fireCalendarSync(
      {
        action: 'created',
        tenantId: tenant.id,
        appointmentId: hold.id,
        doctorId: hold.doctorId,
        clinicId: hold.clinicId,
        startsAt: hold.startAt,
        endsAt: hold.endAt,
        googleEventId: null,
      },
      opts,
    );
    return {
      appointment: {
        id: hold.id,
        code,
        startAt: hold.startAt,
        endAt: hold.endAt,
        status: 'reserved',
        serviceName: service.name,
        doctorId: hold.doctorId,
        clinicId: hold.clinicId,
        coverage: null,
        visitType: null,
      },
      manageToken,
      manageTokenExpiresAt: manageTokenExpiresAt(hold.endAt),
    };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Manage token: ver / cancelar / reagendar                            */
/* ------------------------------------------------------------------ */

export interface ManagedBusinessHour {
  id: string;
  clinicId: string;
  doctorId: string | null;
  dayOfWeek: number;
  openTime: string;
  closeTime: string;
}

/** Contacto público del tenant: SOLO estos tres campos de settings.site. */
export interface ManagedSiteContact {
  address: string | null;
  city: string | null;
  email: string | null;
}

export interface ManagedAppointment {
  appointment: AppointmentRow;
  service: { id: string; name: string; durationMinutes: number; priceCents: number; currency: string };
  clinic: { id: string; name: string; address: string | null; phone: string | null };
  doctor: { id: string; fullName: string; specialty: string | null };
  patient: { fullName: string };
  // isDemo = tenants.is_demo: el banner DEMO de /manage solo se retira
  // con false explícito; sin fila de tenant se asume demo (fail-closed).
  tenant: { id: string; slug: string; name: string; timezone: string; isDemo: boolean };
  /** Horarios activos de la clínica de la cita (mismo tenant). */
  businessHours: ManagedBusinessHour[];
  /** settings.site público del tenant, reducido a address/city/email. */
  site: ManagedSiteContact;
}

/**
 * Extrae address/city/email del JSON público settings.site. Cualquier
 * otra clave (notas internas, teléfonos por confirmar, etc.) se
 * descarta; valores no-string o vacíos quedan null. Nunca devuelve el
 * objeto completo.
 */
export function parseManagedSiteContact(raw: unknown): ManagedSiteContact {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      value = null;
    }
  }
  const obj =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const field = (key: 'address' | 'city' | 'email'): string | null => {
    const v = obj[key];
    return typeof v === 'string' && v.trim() ? v.trim() : null;
  };
  return { address: field('address'), city: field('city'), email: field('email') };
}

async function findByManageToken(
  db: D1Database,
  token: string,
  now: Date,
): Promise<AppointmentRow> {
  if (!token || token.length < 20) {
    throw new BookingError(404, 'manage_not_found', 'Este enlace ya no es válido o está incompleto.');
  }
  const hash = await hashToken(token);
  // Columnas explícitas = exactamente AppointmentRow: el hash del token
  // (y notes/internal_notes/consent_*) jamás sale de esta lectura, así
  // ningún caller puede filtrarlo al devolver o esparcir la fila.
  const appointment = await db
    .prepare(
      `SELECT id, tenant_id, clinic_id, doctor_id, service_id, patient_id,
              code, starts_at, ends_at, status, notify_channel,
              google_event_id, price_cents, currency, created_at, updated_at
         FROM appointments WHERE manage_token_hash = ?`,
    )
    .bind(hash)
    .first<AppointmentRow>();
  if (!appointment) {
    throw new BookingError(404, 'manage_not_found', 'Este enlace ya no es válido o está incompleto.');
  }
  if (isManageTokenExpired(appointment.ends_at, now)) {
    throw new BookingError(
      410,
      'manage_expired',
      'Este enlace ya venció. Escríbanos por Messenger o pida que le reenviemos su confirmación por correo con un enlace vigente.',
    );
  }
  return appointment;
}

export async function getManagedAppointment(
  db: D1Database,
  token: string,
  opts: BookingOptions = {},
): Promise<ManagedAppointment> {
  const now = opts.now ?? new Date();
  const appointment = await findByManageToken(db, token, now);
  const [service, clinic, doctor, patient, tenant, hours, siteSetting] = await Promise.all([
    db
      .prepare(
        `SELECT id, name, duration_minutes, price_cents, currency FROM services WHERE id = ? AND tenant_id = ?`,
      )
      .bind(appointment.service_id, appointment.tenant_id)
      .first<{ id: string; name: string; duration_minutes: number; price_cents: number; currency: string }>(),
    db
      .prepare(`SELECT id, name, address, phone FROM clinics WHERE id = ? AND tenant_id = ?`)
      .bind(appointment.clinic_id, appointment.tenant_id)
      .first<{ id: string; name: string; address: string | null; phone: string | null }>(),
    db
      .prepare(`SELECT id, full_name, specialty FROM doctors WHERE id = ? AND tenant_id = ?`)
      .bind(appointment.doctor_id, appointment.tenant_id)
      .first<{ id: string; full_name: string; specialty: string | null }>(),
    db
      .prepare(`SELECT full_name FROM patients WHERE id = ? AND tenant_id = ?`)
      .bind(appointment.patient_id, appointment.tenant_id)
      .first<{ full_name: string }>(),
    db
      .prepare(`SELECT id, slug, name, timezone, is_demo FROM tenants WHERE id = ?`)
      .bind(appointment.tenant_id)
      .first<{ id: string; slug: string; name: string; timezone: string; is_demo: number }>(),
    // Horarios de la clínica de la cita, siempre del mismo tenant:
    // la vista manage decide días con consulta sin adivinar fines de
    // semana. Misma forma que GET /site (businessHours).
    db
      .prepare(
        `SELECT id, clinic_id, doctor_id, day_of_week, open_time, close_time
           FROM business_hours
          WHERE tenant_id = ? AND clinic_id = ? AND is_active = 1
          ORDER BY day_of_week, open_time`,
      )
      .bind(appointment.tenant_id, appointment.clinic_id)
      .all<{
        id: string;
        clinic_id: string;
        doctor_id: string | null;
        day_of_week: number;
        open_time: string;
        close_time: string;
      }>(),
    // Contacto SOLO desde settings.site público del tenant (nunca
    // desde clinics: no resucitar datos demo/por confirmar).
    db
      .prepare(
        `SELECT value FROM settings
          WHERE tenant_id = ? AND key = 'site' AND is_public = 1`,
      )
      .bind(appointment.tenant_id)
      .first<{ value: string }>(),
  ]);
  return {
    appointment,
    service: {
      id: service?.id ?? appointment.service_id,
      name: service?.name ?? '',
      durationMinutes: service?.duration_minutes ?? 0,
      priceCents: appointment.price_cents,
      currency: appointment.currency,
    },
    clinic: clinic ?? { id: appointment.clinic_id, name: '', address: null, phone: null },
    doctor: {
      id: doctor?.id ?? appointment.doctor_id,
      fullName: doctor?.full_name ?? '',
      specialty: doctor?.specialty ?? null,
    },
    patient: { fullName: patientNameForDisplay(patient?.full_name) },
    tenant: tenant
      ? {
          id: tenant.id,
          slug: tenant.slug,
          name: tenant.name,
          timezone: tenant.timezone,
          isDemo: tenant.is_demo === 1,
        }
      : {
          id: appointment.tenant_id,
          slug: '',
          name: '',
          timezone: DEFAULT_TIMEZONE,
          isDemo: true,
        },
    businessHours: hours.results.map((h) => ({
      id: h.id,
      clinicId: h.clinic_id,
      doctorId: h.doctor_id,
      dayOfWeek: h.day_of_week,
      openTime: h.open_time,
      closeTime: h.close_time,
    })),
    site: parseManagedSiteContact(siteSetting?.value ?? null),
  };
}

const CANCELLABLE: AppointmentStatus[] = ['pending', 'reserved', 'confirmed', 'waiting'];
const CANCELLABLE_SQL = CANCELLABLE.map((st) => `'${st}'`).join(', ');

const appointmentChanged = () =>
  new BookingError(
    409,
    'appointment_changed',
    'Esta cita acaba de cambiar. Recarga el enlace e inténtalo de nuevo.',
  );

function assertCancellable(appointment: AppointmentRow, now: Date): void {
  if (appointment.status === 'cancelled') {
    throw new BookingError(409, 'already_cancelled', 'Esta cita ya está cancelada.');
  }
  if (!CANCELLABLE.includes(appointment.status)) {
    throw new BookingError(
      422,
      'not_cancellable',
      'Esta cita ya no se puede modificar en línea. Contacta al consultorio.',
    );
  }
  // starts_at corrupto (NaN) tampoco se modifica en línea.
  if (!(new Date(appointment.starts_at).getTime() > now.getTime())) {
    throw new BookingError(
      422,
      'already_started',
      'La cita ya comenzó o ya pasó. Contacta al consultorio.',
    );
  }
}

async function patientForJobs(
  db: D1Database,
  tenantId: string,
  patientId: string,
): Promise<PatientRow> {
  const patient = await db
    .prepare(
      `SELECT id, full_name, phone, email, messenger_psid FROM patients
        WHERE id = ? AND tenant_id = ?`,
    )
    .bind(patientId, tenantId)
    .first<PatientRow>();
  return patient ?? { id: patientId, full_name: '', phone: null, email: null, messenger_psid: null };
}

export async function cancelByManageToken(
  db: D1Database,
  token: string,
  opts: BookingOptions = {},
): Promise<{ ok: true; code: string }> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const appointment = await findByManageToken(db, token, now);
  assertCancellable(appointment, now);
  const patient = await patientForJobs(db, appointment.tenant_id, appointment.patient_id);

  const cancelJobs: PlannedJob[] = (
    appointment.notify_channel === 'both'
      ? (['email', 'messenger'] as const)
      : [appointment.notify_channel]
  ).map((channel) => ({
    templateKey: 'appointment_cancelled',
    kind: 'cancelled' as const,
    channel,
    scheduledAt: nowIso,
  }));

  // Guarda de estado dentro del batch (REVIEW-3 #4): el UPDATE solo
  // gana si la cita sigue cancelable, en el horario leído y sin
  // cambios desde la lectura (updated_at leído: cierra el ciclo
  // A->B->A, donde starts_at vuelve a coincidir pero la cita ya
  // cambió dos veces). Todo lo demás va condicionado a la fila ya
  // cancelada por ESTA operación (sello único, ver operationStamp).
  // Si reagendar/cancelar ganó la carrera, este batch no toca slots
  // ni jobs y respondemos 409.
  const stamp = operationStamp(now);
  const guard: BatchGuard = {
    conditionSql:
      "id = ? AND tenant_id = ? AND status = 'cancelled' AND cancelled_at = ? AND updated_at = ?",
    binds: [appointment.id, appointment.tenant_id, stamp, stamp],
  };
  // Lista de espera: la zona del tenant define la fecha local del
  // espacio liberado. Tenant suspendido/cancelado no ofrece espacios;
  // cancelar la cita sí sigue permitido siempre.
  const tenant = await db
    .prepare(
      `SELECT id, slug, name, status, timezone, is_demo FROM tenants WHERE id = ?`,
    )
    .bind(appointment.tenant_id)
    .first<TenantRow>()
    .catch(() => null);
  const releasedSlot: ReleasedWaitlistSlot = {
    tenantId: appointment.tenant_id,
    appointmentId: appointment.id,
    clinicId: appointment.clinic_id,
    doctorId: appointment.doctor_id,
    serviceId: appointment.service_id,
    patientId: appointment.patient_id,
    startsAt: appointment.starts_at,
    endsAt: appointment.ends_at,
    timezone: tenant?.timezone || DEFAULT_TIMEZONE,
    eventId: stamp,
  };
  const waitlistAvailable =
    tenant && tenant.status !== 'suspended' && tenant.status !== 'cancelled'
      ? await prepareWaitlistAvailableSafe(db, releasedSlot, {
          now,
          guard,
          jobFilter: opts.notificationJobFilter,
          ipHash: opts.ipHash,
        })
      : EMPTY_WAITLIST_AVAILABLE;
  let results: D1Result[];
  try {
    const statements: D1PreparedStatement[] = [
      db
        .prepare(
          `UPDATE appointments
              SET status = 'cancelled', cancelled_at = ?, updated_at = ?
            WHERE id = ? AND tenant_id = ?
              AND status IN (${CANCELLABLE_SQL}) AND starts_at = ? AND updated_at = ?`,
        )
        .bind(
          stamp,
          stamp,
          appointment.id,
          appointment.tenant_id,
          appointment.starts_at,
          appointment.updated_at,
        ),
      // Libera el horario en la misma transacción (solo si ganamos).
      db
        .prepare(
          `DELETE FROM appointment_slots
            WHERE tenant_id = ? AND appointment_id = ? AND ${guardExistsSql(guard)}`,
        )
        .bind(appointment.tenant_id, appointment.id, ...guard.binds),
      // Cancela avisos pendientes (confirmación/recordatorios).
      db
        .prepare(
          `UPDATE notification_jobs SET status = 'cancelled', updated_at = ?
            WHERE tenant_id = ? AND appointment_id = ? AND status = 'pending' AND ${guardExistsSql(guard)}`,
        )
        .bind(nowIso, appointment.tenant_id, appointment.id, ...guard.binds),
      ...jobStatements(db, {
        tenantId: appointment.tenant_id,
        appointmentId: appointment.id,
        patient,
        jobs: cancelJobs,
        payload: {
          appointmentId: appointment.id,
          appointmentCode: appointment.code,
          code: appointment.code,
          startsAt: appointment.starts_at,
          endsAt: appointment.ends_at,
        },
        nowIso,
        guard,
        jobFilter: opts.notificationJobFilter,
      }),
      historyStatement(
        db,
        appointment.tenant_id,
        appointment.id,
        appointment.status,
        'cancelled',
        'Cancelada por paciente (enlace manage)',
        nowIso,
        guard,
      ),
      auditStatement(
        db,
        appointment.tenant_id,
        'appointment.cancel',
        appointment.id,
        // via enum sin la palabra manage/token: la metadata de
        // auditoría no lleva ni el enlace ni su nombre (ver allowlist).
        { code: appointment.code, via: 'patient_link' },
        opts,
        nowIso,
        guard,
      ),
      // Primera espera FIFO compatible: claim + jobs en el mismo
      // batch guardado; si esta cancelación pierde, no se ofrece nada.
      ...waitlistAvailable.statements,
    ];
    results = await db.batch(statements);
  } catch (error) {
    // Doble cancelación en el mismo milisegundo: la guarda de jobs
    // puede chocar UNIQUE; para la paciente es "ya está cancelada".
    if (isUniqueViolation(error)) {
      throw new BookingError(409, 'already_cancelled', 'Esta cita ya está cancelada.');
    }
    throw error;
  }
  if (!results[0]?.meta?.changes) throw appointmentChanged();
  const waitlistClaimIndex =
    results.length - waitlistAvailable.statements.length;
  if (
    tenant &&
    tenant.status !== 'suspended' &&
    tenant.status !== 'cancelled'
  ) {
    await retryWaitlistAvailableAfterCommit(
      db,
      releasedSlot,
      waitlistAvailable,
      waitlistAvailable.candidateId
        ? (results[waitlistClaimIndex]?.meta?.changes ?? 0)
        : null,
      opts,
      now,
    );
  }

  fireCalendarSync(
    {
      action: 'cancelled',
      tenantId: appointment.tenant_id,
      appointmentId: appointment.id,
      doctorId: appointment.doctor_id,
      clinicId: appointment.clinic_id,
      startsAt: appointment.starts_at,
      endsAt: appointment.ends_at,
      googleEventId: appointment.google_event_id,
    },
    opts,
  );

  return { ok: true, code: appointment.code };
}

export async function rescheduleByManageToken(
  db: D1Database,
  token: string,
  newStartAtIso: string,
  opts: BookingOptions = {},
): Promise<{ appointment: { id: string; code: string; startAt: string; endAt: string; status: AppointmentStatus } }> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const appointment = await findByManageToken(db, token, now);
  assertCancellable(appointment, now);

  // Reagendar al mismo horario es no-op idempotente: un reintento de
  // la misma petición (doble clic, red) no debe cancelar los avisos
  // pendientes ni duplicar jobs/historial/auditoría de un cambio que
  // no ocurrió.
  const requestedStartMs = new Date(newStartAtIso).getTime();
  if (
    !Number.isNaN(requestedStartMs) &&
    requestedStartMs === new Date(appointment.starts_at).getTime()
  ) {
    return {
      appointment: {
        id: appointment.id,
        code: appointment.code,
        startAt: new Date(appointment.starts_at).toISOString(),
        endAt: new Date(appointment.ends_at).toISOString(),
        status: appointment.status,
      },
    };
  }

  const tenant = await db
    .prepare(`SELECT id, slug, name, status, timezone, is_demo FROM tenants WHERE id = ?`)
    .bind(appointment.tenant_id)
    .first<TenantRow>();
  // Tenant suspendido/cancelado: no se reagenda (misma respuesta que
  // requireTenant al crear, sin filtrar el estado). Cancelar sí se
  // permite siempre: liberar el horario nunca debe bloquearse.
  if (!tenant || tenant.status === 'suspended' || tenant.status === 'cancelled') {
    throw new BookingError(404, 'tenant_not_found', 'Consultorio no encontrado.');
  }
  const service = await requireService(db, tenant.id, appointment.service_id, {
    allowInactive: true,
  });
  const config = await getBookingConfig(db, tenant.id);

  if (Number.isNaN(requestedStartMs)) {
    throw new BookingError(400, 'invalid_start', 'Fecha/hora de inicio inválida.');
  }
  const startMs = requestedStartMs;
  // ISO normalizado (el que se guarda), no el crudo del cliente:
  // un formato equivalente no debe rebotar slot_taken falso.
  const startsAt = new Date(startMs).toISOString();

  // Revalidar en servidor excluyendo los slots actuales de esta cita.
  await assertBookable(db, {
    tenant,
    clinicId: appointment.clinic_id,
    doctorId: appointment.doctor_id,
    service,
    startAtIso: startsAt,
    config,
    now,
    excludeAppointmentId: appointment.id,
    env: opts.env,
  });
  const endsAt = new Date(startMs + service.duration_minutes * MINUTE_MS).toISOString();
  const patient = await patientForJobs(db, appointment.tenant_id, appointment.patient_id);
  const jobs = planNotificationJobs(startsAt, appointment.notify_channel, now, 'rescheduled', tenant.timezone || DEFAULT_TIMEZONE);

  // Guarda de estado dentro del batch (REVIEW-3 #4): el UPDATE solo
  // gana si la cita sigue cancelable, en el horario leído y sin
  // cambios desde la lectura (updated_at leído: cierra A->B->A);
  // slots, jobs, historial y auditoría van condicionados a la fila
  // ya movida por ESTA operación (starts_at nuevo + sello único,
  // ver operationStamp). Si cancelar ganó la carrera, no se
  // resucitan slots ni avisos de una cita cancelada y respondemos
  // 409.
  const stamp = operationStamp(now);
  const guard: BatchGuard = {
    conditionSql:
      `id = ? AND tenant_id = ? AND status IN (${CANCELLABLE_SQL}) ` +
      'AND starts_at = ? AND updated_at = ?',
    binds: [appointment.id, tenant.id, startsAt, stamp],
  };
  // El horario ANTERIOR queda liberado: se ofrece a la primera espera
  // FIFO compatible en el mismo batch guardado del reagendado.
  const releasedSlot: ReleasedWaitlistSlot = {
    tenantId: tenant.id,
    appointmentId: appointment.id,
    clinicId: appointment.clinic_id,
    doctorId: appointment.doctor_id,
    serviceId: appointment.service_id,
    patientId: appointment.patient_id,
    startsAt: appointment.starts_at,
    endsAt: appointment.ends_at,
    timezone: tenant.timezone || DEFAULT_TIMEZONE,
    eventId: stamp,
  };
  const waitlistAvailable = await prepareWaitlistAvailableSafe(
    db,
    releasedSlot,
    {
      now,
      guard,
      jobFilter: opts.notificationJobFilter,
      ipHash: opts.ipHash,
    },
  );
  let results: D1Result[];
  try {
    const statements: D1PreparedStatement[] = [
      db
        .prepare(
          `UPDATE appointments SET starts_at = ?, ends_at = ?, updated_at = ?
            WHERE id = ? AND tenant_id = ?
              AND status IN (${CANCELLABLE_SQL}) AND starts_at = ? AND updated_at = ?`,
        )
        .bind(
          startsAt,
          endsAt,
          stamp,
          appointment.id,
          tenant.id,
          appointment.starts_at,
          appointment.updated_at,
        ),
      // Borrar slots viejos e insertar los nuevos en la misma
      // transacción: si el nuevo horario se ocupó en la carrera, el
      // UNIQUE revierte TODO el batch y la cita conserva su horario.
      db
        .prepare(
          `DELETE FROM appointment_slots
            WHERE tenant_id = ? AND appointment_id = ? AND ${guardExistsSql(guard)}`,
        )
        .bind(tenant.id, appointment.id, ...guard.binds),
      ...slotStatements(db, {
        tenantId: tenant.id,
        appointmentId: appointment.id,
        doctorId: appointment.doctor_id,
        clinicId: appointment.clinic_id,
        startMs,
        service,
        config,
        nowIso,
        guard,
      }),
      db
        .prepare(
          `UPDATE notification_jobs SET status = 'cancelled', updated_at = ?
            WHERE tenant_id = ? AND appointment_id = ? AND status = 'pending' AND ${guardExistsSql(guard)}`,
        )
        .bind(nowIso, tenant.id, appointment.id, ...guard.binds),
      ...jobStatements(db, {
        tenantId: tenant.id,
        appointmentId: appointment.id,
        patient,
        jobs,
        // REVIEW-3 #2: sin manage token en el payload, solo folio.
        payload: {
          appointmentId: appointment.id,
          appointmentCode: appointment.code,
          code: appointment.code,
          serviceName: service.name,
          startsAt,
          endsAt,
          previousStartsAt: appointment.starts_at,
          timezone: tenant.timezone || DEFAULT_TIMEZONE,
        },
        nowIso,
        guard,
        jobFilter: opts.notificationJobFilter,
      }),
      historyStatement(
        db,
        tenant.id,
        appointment.id,
        appointment.status,
        appointment.status,
        `Reagendada por paciente: ${appointment.starts_at} -> ${startsAt}`,
        nowIso,
        guard,
      ),
      auditStatement(
        db,
        tenant.id,
        'appointment.reschedule',
        appointment.id,
        { code: appointment.code, from: appointment.starts_at, to: startsAt },
        opts,
        nowIso,
        guard,
      ),
      ...waitlistAvailable.statements,
    ];
    results = await db.batch(statements);
  } catch (error) {
    if (isUniqueViolation(error)) throw slotTaken();
    throw error;
  }
  if (!results[0]?.meta?.changes) throw appointmentChanged();
  const waitlistClaimIndex =
    results.length - waitlistAvailable.statements.length;
  await retryWaitlistAvailableAfterCommit(
    db,
    releasedSlot,
    waitlistAvailable,
    waitlistAvailable.candidateId
      ? (results[waitlistClaimIndex]?.meta?.changes ?? 0)
      : null,
    opts,
    now,
  );

  fireCalendarSync(
    {
      action: 'rescheduled',
      tenantId: tenant.id,
      appointmentId: appointment.id,
      doctorId: appointment.doctor_id,
      clinicId: appointment.clinic_id,
      startsAt,
      endsAt,
      googleEventId: appointment.google_event_id,
    },
    opts,
  );

  return {
    appointment: {
      id: appointment.id,
      code: appointment.code,
      startAt: startsAt,
      endAt: endsAt,
      status: appointment.status,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Lista de espera                                                     */
/* ------------------------------------------------------------------ */

export interface WaitlistInput {
  tenantSlug: string;
  serviceId?: string;
  clinicId?: string;
  doctorId?: string;
  patient: PatientInput;
  preferredDate?: string; // YYYY-MM-DD local
  preferredTime?: string;
  notifyChannel: NotifyChannel;
  consent: true;
  notes?: string;
}

export async function addToWaitlist(
  db: D1Database,
  input: WaitlistInput,
  opts: BookingOptions = {},
): Promise<{ id: string; status: 'waiting' }> {
  assertBookingInputBasics(input);
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const tenant = await requireTenant(db, input.tenantSlug);
  // Ids opcionales: vacío/espacios = no vino. Los que vengan se validan
  // contra el tenant ANTES de tocar paciente o insertar: sin esto, un
  // POST público podía anotar en la waitlist del tenant A una clínica o
  // doctora del tenant B (las FK solo exigen que el id exista).
  const serviceId = input.serviceId?.trim() || undefined;
  const clinicId = input.clinicId?.trim() || undefined;
  const doctorId = input.doctorId?.trim() || undefined;
  const service = serviceId ? await requireService(db, tenant.id, serviceId) : null;
  await requireClinicDoctor(db, tenant.id, clinicId, doctorId, service);

  // Fecha preferida válida y no pasada (hora local del tenant): una
  // fecha de ayer en la lista es ruido que nadie va a poder atender.
  // Sin tope futuro: esperar un lugar lejano sí es legítimo.
  const preferredDateInput = input.preferredDate?.trim() || null;
  if (preferredDateInput) {
    if (!isValidDate(preferredDateInput)) {
      throw new BookingError(400, 'invalid_preferred_date', 'Fecha preferida inválida.');
    }
    const todayLocal = localDateOf(now, tenant.timezone || DEFAULT_TIMEZONE);
    if (preferredDateInput < todayLocal) {
      throw new BookingError(
        400,
        'invalid_preferred_date',
        'La fecha preferida ya pasó. Elige una fecha de hoy en adelante.',
      );
    }
  }

  // Mismo criterio que crear cita: canal correo sin correo válido =
  // aviso imposible; no se anota a nadie inalcanzable en la lista.
  if (
    (input.notifyChannel === 'email' || input.notifyChannel === 'both') &&
    !cleanEmail(input.patient.email)
  ) {
    throw new BookingError(
      400,
      'email_required',
      'Para avisarte por correo necesitamos tu correo.',
    );
  }

  const preferredDate = preferredDateInput;
  const preferredTime = input.preferredTime?.trim() || null;

  // Idempotencia de reintento Y concurrencia, sin UNIQUE en el esquema:
  // - Reintento secuencial: la pre-consulta encuentra la fila en espera
  //   y se devuelve sin nuevos consentimientos/auditoría.
  // - Dos POST simultáneos idénticos: ambos pasan la pre-consulta,
  //   pero el INSERT va guardado con NOT EXISTS del duplicado DENTRO
  //   del batch (D1 serializa los batch como transacciones SQLite: la
  //   segunda ve la fila de la primera e inserta 0 filas). Consents y
  //   auditoría van condicionados a que la fila entró, así la
  //   perdedora no deja consents/auditoría duplicados, y devuelve la
  //   fila ganadora. Solo dedupe contra status='waiting': si ya la
  //   contactaron, anotarse de nuevo crea fila nueva.
  // - Paciente nueva: su INSERT viaja en el mismo batch (sin huérfana
  //   si el batch truena); la carrera del UNIQUE de correo revierte
  //   todo y se re-resuelve a la ganadora en el siguiente intento,
  //   donde la pre-consulta ya encuentra su fila de espera.
  // - Paciente nueva SOLO con teléfono (sin correo): no hay UNIQUE
  //   que frene la carrera y cada POST crearía su propia fila de
  //   paciente, así que la llave de duplicado también casa por
  //   contacto (correo, o teléfono cuando no hay correo: con correo
  //   el teléfono puede ser familiar compartido de otra persona y
  //   no debe bloquearla). El INSERT de la paciente nueva lleva la
  //   misma guarda NOT EXISTS: si pierde la carrera ni nace, sin
  //   huérfana visible entre el batch y una limpieza posterior.
  const MAX_ATTEMPTS = 3;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const resolvedPatient = await resolvePatientForBooking(
      db,
      tenant.id,
      input.patient,
      input.notifyChannel,
      nowIso,
    );
    const patient = resolvedPatient.patient;
    // Llave de identidad para el dedupe concurrente (ver arriba):
    // correo manda; el teléfono solo identifica si no hay correo.
    const emailIdentity = patient.email ? normalizeEmail(patient.email) : null;
    const phoneIdentity = emailIdentity ? null : patient.phone;
    // El tenant_id va LITERAL en cada query que usa esta llave (no
    // escondido en el fragmento): la llave casa por paciente/correo/
    // teléfono SOLO dentro del tenant y de la misma
    // clínica/doctora/servicio/fecha/hora preferidas, así un duplicado
    // en otro consultorio ni bloquea ni se revela aquí. duplicateBinds
    // abre con tenant.id para ese primer `tenant_id = ?`.
    const duplicateWhere =
      `status = 'waiting'
         AND (patient_id = ?
              OR (? IS NOT NULL AND lower(email) = ?)
              OR (? IS NOT NULL AND phone = ?))
         AND service_id IS ? AND clinic_id IS ? AND doctor_id IS ?
         AND preferred_date IS ? AND preferred_time IS ?`;
    const duplicateBinds = [
      tenant.id,
      patient.id,
      emailIdentity,
      emailIdentity,
      phoneIdentity,
      phoneIdentity,
      serviceId ?? null,
      clinicId ?? null,
      doctorId ?? null,
      preferredDate,
      preferredTime,
    ];

    const findDuplicate = () =>
      db
        .prepare(
          `SELECT id FROM waitlist
            WHERE tenant_id = ? AND ${duplicateWhere}
            ORDER BY created_at ASC LIMIT 1`,
        )
        .bind(...duplicateBinds)
        .first<{ id: string }>();

    const duplicate = await findDuplicate();
    if (duplicate) {
      if (resolvedPatient.fillStatement) await resolvedPatient.fillStatement.run();
      return { id: duplicate.id, status: 'waiting' };
    }

    const id = crypto.randomUUID();
    const guard: BatchGuard = {
      table: 'waitlist',
      conditionSql: 'id = ? AND tenant_id = ?',
      binds: [id, tenant.id],
    };
    // Paciente nueva: su INSERT va guardado con el MISMO NOT EXISTS
    // del duplicado que el alta en lista. Sin la guarda, la perdedora
    // de la carrera dejaba su paciente commiteada y visible hasta el
    // borrado posterior: otro POST podía resolverla en esa ventana y
    // tronar por FK cuando el borrado ganaba, o la huérfana quedaba
    // si el borrado fallaba. Con la guarda ni nace (el alta en lista
    // lleva la misma condición, así que tampoco referencia una
    // paciente inexistente).
    const guardedPatientInsert = resolvedPatient.insertStatement
      ? db
          .prepare(
            `INSERT INTO patients
               (id, tenant_id, full_name, phone, email, preferred_channel, created_at, updated_at)
             SELECT ?, ?, ?, ?, ?, ?, ?, ?
              WHERE NOT EXISTS (
                SELECT 1 FROM waitlist
                 WHERE tenant_id = ? AND ${duplicateWhere}
              )`,
          )
          .bind(
            patient.id,
            tenant.id,
            patient.full_name,
            patient.phone,
            patient.email,
            input.notifyChannel,
            nowIso,
            nowIso,
            ...duplicateBinds,
          )
      : null;
    const patientStatements = [
      ...(guardedPatientInsert ? [guardedPatientInsert] : []),
      ...(resolvedPatient.fillStatement ? [resolvedPatient.fillStatement] : []),
    ];

    let results: D1Result[];
    try {
      results = await db.batch([
        ...patientStatements,
        db
          .prepare(
            `INSERT INTO waitlist
               (id, tenant_id, clinic_id, service_id, doctor_id, patient_id,
                full_name, phone, email, preferred_date, preferred_time,
                notify_channel, consent_given, consent_at, status, notes,
                created_at, updated_at)
             SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'waiting', ?, ?, ?
              WHERE NOT EXISTS (
                SELECT 1 FROM waitlist
                 WHERE tenant_id = ? AND ${duplicateWhere}
              )`,
          )
          .bind(
            id,
            tenant.id,
            clinicId ?? null,
            serviceId ?? null,
            doctorId ?? null,
            patient.id,
            // Nombre EFECTIVO (el del expediente si ya existía), no el del
            // formulario: igual que en jobs, quien conozca el correo de
            // otra persona no le cambia el nombre en la lista (REVIEW-3 #3).
            patient.full_name,
            patient.phone,
            patient.email,
            preferredDate,
            preferredTime,
            input.notifyChannel,
            nowIso,
            input.notes ?? null,
            nowIso,
            nowIso,
            // Guarda anti-duplicado concurrente (misma llave que la
            // pre-consulta, incluido el contacto).
            ...duplicateBinds,
          ),
        ...consentStatements(db, tenant.id, patient.id, null, opts, nowIso, guard),
        auditStatement(
          db,
          tenant.id,
          'waitlist.create',
          id,
          { preferredDate },
          opts,
          nowIso,
          guard,
          'waitlist',
        ),
      ]);
    } catch (error) {
      // Carrera del UNIQUE de correo del paciente nuevo: el batch se
      // revirtió completo; re-resolver encuentra a la ganadora.
      if (uniqueViolationTarget(error) === 'patient' && attempt < MAX_ATTEMPTS - 1) {
        continue;
      }
      throw error;
    }

    const waitlistChanges = results[patientStatements.length]?.meta?.changes ?? 0;
    if (waitlistChanges > 0) return { id, status: 'waiting' };

    // Insertó 0 filas: otro POST idéntico ganó la carrera. La
    // paciente nueva ni nació (su INSERT llevaba la misma guarda),
    // así que este borrado es solo red de seguridad por si alguna
    // ruta futura la insertara: borra únicamente si quedó sin
    // ninguna referencia. El id es un UUID recién creado que solo
    // conoce esta petición. Si el borrado falla, manda devolver la
    // fila ganadora.
    if (resolvedPatient.insertStatement) {
      await db
        .prepare(
          `DELETE FROM patients
            WHERE id = ? AND tenant_id = ?
              AND NOT EXISTS (SELECT 1 FROM waitlist WHERE patient_id = ?)
              AND NOT EXISTS (SELECT 1 FROM appointments WHERE patient_id = ?)
              AND NOT EXISTS (SELECT 1 FROM consents WHERE patient_id = ?)`,
        )
        .bind(patient.id, tenant.id, patient.id, patient.id, patient.id)
        .run()
        .catch(() => undefined);
    }

    // Devolver la fila ganadora (sin consents/auditoría propios:
    // iban condicionados).
    const winner = await findDuplicate();
    if (winner) return { id: winner.id, status: 'waiting' };
    // La ganadora desapareció entre el batch y la consulta (p. ej. la
    // contactaron/cancelaron al instante): reintentar el alta.
  }
  throw new BookingError(
    409,
    'waitlist_conflict',
    'Tu registro en lista de espera acaba de cambiar. Inténtalo de nuevo, por favor.',
  );
}
