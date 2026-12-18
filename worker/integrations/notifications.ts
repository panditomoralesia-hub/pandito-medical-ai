/**
 * Procesador de notification_jobs (cron cada 5 min) + encolado idempotente.
 *
 * - Dedupe: notification_jobs.idempotency_key UNIQUE (INSERT OR IGNORE al
 *   encolar) + dedupe en memoria del lote.
 * - Plantillas {{variables}}: tabla notification_templates del tenant;
 *   si no hay fila, textos por defecto de templates.ts.
 * - Reintentos: máx. job.max_attempts (default 3, respetado aunque sea
 *   mayor, con tope de cordura 10 ante una fila corrupta) con backoff
 *   rápido 1/5/15 min (cron cada 5). Agotados, el job queda failed
 *   terminal tipo DLQ: last_error empieza con 'dead_letter:' y el
 *   resumen lo cuenta en deadLetter, visible en el panel (Sistema)
 *   como «Falló definitivo · sin reintentos»; el esquema no tiene un
 *   status dead_letter y no se inventa sin migración. Un job pending
 *   con intentos ya agotados no se envía. Un job que truena no tumba el
 *   lote (try/catch por job con reintento) y un claim atorado >30 min
 *   cuenta como intento al liberarse, para que un job veneno no gire
 *   para siempre.
 * - Revalidación al enviar (REVIEW-NOTIFICATIONS N-09): un job ligado a
 *   cita relee el estado de la cita tras el claim y antes de enviar.
 *   Cita cancelled/completed/no_show => el job se cancela sin enviar
 *   (recordatorio/confirmación obsoletos), salvo el aviso
 *   appointment_cancelled, que solo sale si la cita sigue cancelada
 *   (si fue reactivada/completada, ese aviso sería falso y también se
 *   cancela). Recordatorio cuya cita ya empezó o cuyo horario cambió
 *   desde que se programó tampoco sale. Si no se puede revalidar por
 *   error de DB, no se envía a ciegas: se reintenta con backoff.
 * - Messenger fuera de la ventana de 24 h o sin PSID válido
 *   (skipped_window, N-10): fallback a correo SOLO si hay correo válido
 *   en la ficha de la paciente de esa cita, consentimiento positivo de
 *   avisos (appointments.consent_given=1 o consentimiento
 *   'notifications' otorgado) sin revocación posterior, y no existe ya
 *   un job de correo hermano para el mismo aviso (notify_channel=both
 *   ya encola correo: duplicar sería spam). Sin correo/consentimiento
 *   no se inventa destino: el job queda skipped como antes. El log del
 *   fallback lleva canal/recipient de correo, no de Messenger.
 * - Frescura de recordatorios: el de la mañana del mismo día que se atrasó hasta quedar
 *   a <=3 h de la cita no sale (quedaría pegado al de 2 h, dos avisos
 *   seguidos); el de 2 h con la cita a <15 min tampoco (ya no sirve
 *   para prepararse). Ambos cuentan en summary.staleReminder y se
 *   cancelan con motivo visible, en cualquier canal. La confirmación
 *   por correo sigue siendo el aviso garantizado; Messenger solo
 *   recuerda si la ventana de 24 h está abierta (texto honesto en
 *   templates.buildAppointmentConfirmation).
 * - Timeout ambiguo (unknown_maybe_sent): Zapier/Graph sin respuesta
 *   pudo aceptar el mensaje; NO se reintenta a ciegas (duplicaría).
 *   Se intenta el mismo rescate a correo que skipped_window (guarda
 *   anti-duplicado de hermano); sin rescate queda failed terminal
 *   visible con prefijo unknown_maybe_sent y conteo propio. Igual un
 *   claim Messenger atorado >30 min sin log 'sent': terminal
 *   unknown_maybe_sent en vez de liberarse a reintento (correo sí se
 *   libera: su Idempotency-Key deduplica). Métricas del resumen:
 *   skippedWindow cuenta todo skipped_window aunque el fallback a
 *   correo rescate el aviso (antes desaparecía del conteo).
 * - Inmediatez (N-07): este procesador solo corre cuando alguien lo
 *   llama. Hoy lo llama el cron cada 5 min, así que la "confirmación
 *   inmediata" puede esperar hasta 5 min. Despacharla al momento
 *   requiere que las rutas que crean/cancelan/reagendan (public, admin,
 *   deepseek; fuera del alcance de este archivo) llamen tras el commit
 *   `ctx.waitUntil(processDueNotificationJobs(env, { appointmentId }))`
 *   (ver integrations/cron.ts); el cron queda como red de seguridad.
 *   Aquí ya se acepta ese filtro por cita para acotar el despacho.
 * - Lista de espera (waitlist_available, P0): job sin appointment_id
 *   (la cita liberada puede estar cancelada) con waitlistId y
 *   releasedAppointmentId en payload. Al enviar se revalida la espera
 *   (contacted/waiting, consentimiento sin revocación, canal vigente),
 *   que el horario siga futuro y libre para esa doctora, y el
 *   destinatario se refresca de la ficha/lista. Messenger respeta la
 *   ventana de 24 h; fuera de ella/sin PSID, el fallback a correo
 *   existente también rescata este aviso si hay correo válido,
 *   consentimiento y no hay job correo hermano. El despacho acotado
 *   por appointmentId incluye el aviso cuyo releasedAppointmentId es
 *   esa cita, para que salga al momento y no hasta el cron. El cuerpo
 *   es determinista (fecha/hora del espacio y «no queda apartado»),
 *   aunque la plantilla guardada sea vieja; plantilla desactivada sí
 *   lo frena.
 * - Canal email vía Resend, messenger vía Send API respetando ventana 24 h.
 * - Defensa en profundidad (REVIEW-NOTIFICATIONS N-05/N-06): el payload se
 *   sanea al encolar (ninguna clave manage… ni booking_url, ni anidada, ni un
 *   token tras /manage/ en un texto) y buildVars solo copia una allowlist
 *   de variables; {{booking_url}} siempre lo genera el servidor como URL
 *   pública de reserva, nunca sale del payload. El token del comprobante
 *   no se persiste (solo su hash), así que buildVars deja {{manage_url}}
 *   como texto honesto y el enlace real se resuelve SOLO en el cuerpo de
 *   un correo de confirmación/recordatorio/reagendado ya revalidado
 *   (consentimiento/canal/destinatario vigentes): token determinista
 *   HMAC con secreto fuerte del servidor (SESSION_SECRET o, en su
 *   defecto, TOKEN_ENCRYPTION_KEY; dominio propio, atado a
 *   tenant/cita/paciente), URL https de APP_BASE_URL y activación de su
 *   hash en appointments.manage_token_hash recién DESPUÉS de que Resend
 *   confirma el envío. Así demo/sin configurar/sin secreto fuerte no
 *   deriva ni rota nada (cero envíos, texto honesto), un fallo de Resend
 *   no invalida el enlace del comprobante, los reintentos y correos
 *   posteriores llevan el MISMO enlace (dedupe intacto). Desde el
 *   arreglo 2026-12-15 la cita NACE con ese mismo token determinista
 *   (booking/manage-token), así que el enlace del correo es el del
 *   comprobante/Messenger y activar su hash es un no-op: antes el
 *   comprobante llevaba un token aleatorio y el correo lo rotaba,
 *   dejando el primer enlace «no válido». El token nunca va en payload, asunto, logs ni detail: solo en
 *   el cuerpo del correo a la paciente; en Messenger queda el texto
 *   honesto. Si la cita cambió entre el envío y la activación, no se
 *   activa (el comprobante sigue válido) y queda nota sin token.
 * - Sin credenciales: el adaptador registra y NO envía. El esquema 0001 no
 *   permite status 'test_logged' en jobs (CHECK pending/processing/sent/
 *   failed/cancelled) ni en logs (sent/failed/skipped/demo), así que se
 *   mapea honestamente: log status='demo', provider='demo', y job
 *   status='failed' con last_error='test_logged: ... NO enviado'.
 *   Nunca se marca 'sent' algo que no salió.
 * - Consentimiento revalidado también en el job primario: una
 *   revocación posterior de 'notifications' cancela recordatorio/
 *   confirmación/reagendado (el aviso de cancelación sí sale: la
 *   paciente debe saber que el consultorio canceló) y también un job
 *   solo-paciente sin cita (p. ej. lista de espera). El destinatario
 *   se refresca desde la ficha (correo/PSID actuales) al enviar.
 * - Plantilla desactivada (is_active=0) no cae a la default: no se
 *   envía. Variable faltante o cuerpo vacío tampoco sale en blanco:
 *   job failed con la lista de variables (sin valores). El correo NO
 *   lleva reply_to: el correo de contacto del consultorio
 *   (clinics.email) es solo contacto, no remitente ni reply_to hoy
 *   (sin autorización explícita); Resend además rechaza reply_to de
 *   buzón público. {{clinic_email}} en una plantilla sí puede mostrar
 *   ese contacto en el cuerpo, tenant-scoped desde la ficha.
 * - Canal revalidado al enviar: si notify_channel cambió tras encolar
 *   y ya no incluye el canal del job (o es desconocido), el job se
 *   cancela sin enviar (salvo el aviso de cancelación). La clave de
 *   idempotencia se namespacea por tenant al encolar y un job con log
 *   'sent' previo nunca se reenvía (crash entre envío y cierre).
 * - Sin WhatsApp (solo email/messenger: rechazo en runtime al encolar
 *   y cancelación en el procesador si una fila trae otro canal)
 *   y logs sin PII/secretos: a Workers Logs solo va el nombre del
 *   error saneado (safeErrorName), nunca el objeto/mensaje crudo.
 */
import { metaPageId } from './messenger';
import { validatePatientFullName } from '../lib/patient-name';
import {
  loadMessengerProvider,
  sendMessengerViaTransport,
} from './messenger-transport';
import { isResendConfigured, sendEmail } from './resend';
import {
  deriveManageToken,
  hashManageToken,
  strongManageSecret,
} from '../booking/manage-token';
import {
  addDays,
  localDateOf,
  utcToZonedParts,
  zonedTimeToUtc,
} from '../booking/availability';
import {
  DEFAULT_TEMPLATES,
  MAX_ATTEMPTS,
  buildAppointmentConfirmation,
  buildWaitlistAvailable,
  dedupeJobs,
  hasInformalTu,
  maskEmail,
  nextRetryAt,
  renderTemplate,
  type ReminderLabel,
} from './templates';
import {
  bookingUrl,
  newId,
  tenantPublicOrigin,
  nowIso,
  tenantTimezone,
  type IntegrationEnv,
  type SendResult,
} from './types';

/** Nombre de error seguro para logs/detail: identificador simple o genérico. */
function safeErrorName(err: unknown): string {
  try {
    const name = err instanceof Error ? err.name : '';
    return typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name)
      ? name
      : 'UnknownError';
  } catch {
    // Un getter de `name` que truena no debe tumbar el lote ni filtrar.
    return 'UnknownError';
  }
}

/** template_key para mensajes: una fila envenenada no ecoa PII a logs/DB. */
function safeTemplateKey(key: string | null | undefined): string {
  return key && /^[a-z0-9_-]{1,64}$/i.test(key) ? key : '[inválida]';
}

/** Redacta cualquier token de gestión pegado en un texto/variable. */
function redactManageTokens(text: string): string {
  return text
    .replace(/(\/manage\/)[A-Za-z0-9._~-]+/gi, '$1[redactado]')
    .replace(/(%2fmanage%2f)[A-Za-z0-9._~-]+/gi, '$1[redactado]')
    .replace(/(manage%2f)[A-Za-z0-9._~-]+/gi, '$1[redactado]')
    .replace(/(manage\/)[A-Za-z0-9._~-]+/gi, '$1[redactado]')
    .replace(
      /(\bmanage(?:[_-]|%5f)?token\b["']?\s*[:=]\s*["']?)[^\s"'&,}]+/gi,
      '$1[redactado]',
    )
    .replace(/(^|[\s?&#;])([A-Za-z0-9_-]*token=)[^&\s]+/gi, '$1$2[redactado]')
    // Formas pegadas en un texto que el patrón token= no alcanzaba:
    // JSON ("token":"…"), token codificado (token%3D…) tras fragmento.
    .replace(/(["'][A-Za-z0-9_-]*token["']\s*:\s*["'])[^"']+/gi, '$1[redactado]')
    .replace(/([A-Za-z0-9_-]*token%3d)[^&\s]+/gi, '$1[redactado]');
}

export interface EnqueueInput {
  tenantId: string;
  appointmentId?: string | null;
  patientId?: string | null;
  templateKey: string;
  channel: 'email' | 'messenger';
  recipient: string;
  payload?: Record<string, unknown>;
  scheduledAt: string;
  idempotencyKey: string;
}

/**
 * Clave prohibida en payload_json: cualquier variante de manage*
 * (manage_url, manageUrl, Manage-Path, manage_token…), cualquier
 * clave con token o terminada en url/link (booking_url incluido).
 * El token personal daría control de la cita a quien lea la DB y un
 * booking_url del payload sería un enlace arbitrario (phishing) en un
 * aviso "del consultorio". Misma lista que booking
 * (sanitizeNotificationPayload en worker/booking/appointments.ts) más
 * booking_url y variantes de caso/separador: booking sanea al crear el
 * job y aquí se sanea otra vez al encolar, venga de quien venga.
 */
function isForbiddenPayloadKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  return (
    normalized.startsWith('manage') ||
    normalized.includes('token') ||
    normalized.endsWith('url') ||
    normalized.endsWith('link')
  );
}

function sanitizePayloadValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') {
    // Un token pegado dentro de un texto tampoco se persiste.
    return redactManageTokens(value);
  }
  // Payload circular o anidado a propósito: sin tope, la recursión
  // tronaba con stack overflow en quien encola. Más allá de 10 niveles
  // no hay dato de aviso legítimo: se descarta, no se persiste.
  if (depth > 10) return null;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizePayloadValue(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (
        !isForbiddenPayloadKey(k) &&
        k !== '__proto__' &&
        k !== 'constructor' &&
        k !== 'prototype'
      ) {
        clean[k] = sanitizePayloadValue(v, depth + 1);
      }
    }
    return clean;
  }
  return value;
}

/** Copia del payload sin claves manage… ni booking_url (recursivo). */
export function sanitizeNotificationPayload(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  // Un caller JS con array/string/null no persiste eso como payload_json
  // "objeto": sin payload utilizable, {} honesto.
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {};
  }
  return sanitizePayloadValue(payload) as Record<string, unknown>;
}

/**
 * ¿El recipient parece un PSID de Messenger y no el teléfono de
 * referencia que booking deja cuando aún no hay PSID? Los PSID reales
 * son numéricos largos; un teléfono MX (10 dígitos, 12 con lada 52,
 * 13 con 521) o un correo nunca son PSID. Se aceptan también ids
 * alfanuméricos cortos (p. ej. de prueba), pero jamás algo con forma
 * de teléfono/correo: no se inventa destinatario.
 */
export function isValidMessengerPsid(
  recipient: string | null | undefined,
): boolean {
  const value = typeof recipient === 'string' ? recipient.trim() : '';
  if (!value || value.includes('@')) return false;
  const digits = value.replace(/\D/g, '');
  const phoneLike = /^\+?[\d\s().-]+$/.test(value) && digits.length <= 13;
  if (phoneLike) return false;
  return /^[A-Za-z0-9_-]{5,}$/.test(value);
}

/**
 * Encola un job; si la idempotency_key ya existe, no duplica.
 * Sin WhatsApp: solo existen los canales 'email' y 'messenger'. El tipo
 * ya lo exige, pero un caller JS/casteado podría pasar 'whatsapp' en
 * runtime: se rechaza sin tocar DB (created:false, sin inventar canal
 * ni caer a Messenger con un teléfono como destinatario).
 */
export async function enqueueNotification(
  env: IntegrationEnv,
  input: EnqueueInput,
): Promise<{ created: boolean; idempotencyKey: string }> {
  if (input.channel !== 'email' && input.channel !== 'messenger') {
    return { created: false, idempotencyKey: input.idempotencyKey };
  }
  // Sin tenant/plantilla/clave no hay job válido: una clave vacía
  // chocaría en el UNIQUE con cualquier otro job sin clave y se
  // tragaría avisos de otros tenants como "duplicado".
  const scheduledMs =
    typeof input.scheduledAt === 'string'
      ? new Date(input.scheduledAt).getTime()
      : NaN;
  const tenantId =
    typeof input.tenantId === 'string' ? input.tenantId.trim() : '';
  const templateKey =
    typeof input.templateKey === 'string' ? input.templateKey.trim() : '';
  const rawKey =
    typeof input.idempotencyKey === 'string'
      ? input.idempotencyKey.trim()
      : '';
  if (!tenantId || !templateKey || !rawKey || Number.isNaN(scheduledMs)) {
    return { created: false, idempotencyKey: input.idempotencyKey };
  }
  // Clave namespaceada por tenant (N-03): un caller que no incluya el
  // tenant en su clave (p. ej. notificationDedupeKey sin tenantId) no
  // puede colisionar con el job de otro tenant en el UNIQUE global ni
  // compartir Idempotency-Key de Resend entre consultorios. Todo se
  // guarda recortado: tenant_id con espacios no matcheaba ningún join
  // tenant-scoped y la clave con espacios no deduplicaba contra la
  // misma clave sin espacios.
  const storedKey = rawKey.startsWith(`${tenantId}:`)
    ? rawKey
    : `${tenantId}:${rawKey}`;
  const appointmentId =
    typeof input.appointmentId === 'string' && input.appointmentId.trim()
      ? input.appointmentId.trim()
      : null;
  const patientId =
    typeof input.patientId === 'string' && input.patientId.trim()
      ? input.patientId.trim()
      : null;
  const recipient =
    typeof input.recipient === 'string' ? input.recipient.trim() : '';
  // ON CONFLICT solo sobre la clave: un INSERT OR IGNORE también
  // tragaba violaciones FK/CHECK indistinguibles de un duplicado.
  const res = await env.DB.prepare(
    `INSERT INTO notification_jobs
       (id, tenant_id, appointment_id, patient_id, template_key, channel,
        recipient, payload_json, scheduled_at, status, attempts, max_attempts,
        idempotency_key, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?, ?)
     ON CONFLICT(idempotency_key) DO NOTHING`,
  )
    .bind(
      newId(),
      tenantId,
      appointmentId,
      patientId,
      templateKey,
      input.channel,
      recipient,
      JSON.stringify(sanitizeNotificationPayload(input.payload ?? {})),
      // Normalizado a ISO-Z: la comparación lexicográfica de vencidos
      // y la ventana del hermano correo asumen ese formato.
      new Date(scheduledMs).toISOString(),
      MAX_ATTEMPTS,
      storedKey,
      nowIso(),
      nowIso(),
    )
    .run();
  return {
    created: (res.meta.changes ?? 0) > 0,
    idempotencyKey: storedKey,
  };
}

interface JobRow {
  id: string;
  tenant_id: string;
  appointment_id: string | null;
  patient_id: string | null;
  template_key: string | null;
  channel: 'email' | 'messenger';
  recipient: string;
  payload_json: string;
  scheduled_at: string;
  status: string;
  attempts: number;
  max_attempts: number;
  idempotency_key: string | null;
  locked_at?: string | null;
  created_at?: string | null;
}

export interface ProcessSummary {
  processed: number;
  sent: number;
  testLogged: number;
  failed: number;
  retried: number;
  cancelled: number;
  skipped: number;
  duplicates: number;
  /** Jobs Messenger rescatados por fallback a correo (enviado o intentado). */
  fallbackEmail: number;
  /** Jobs que agotaron reintentos en esta corrida (DLQ: failed terminal). */
  deadLetter: number;
  /**
   * Jobs Messenger fuera de la ventana de 24 h (skipped_window) en esta
   * corrida, INCLUIDOS los rescatados por fallback a correo: es la
   * métrica de cuánto aviso no pudo salir por Messenger. skipped solo
   * cuenta los que además no se rescataron.
   */
  skippedWindow: number;
  /**
   * Envíos Messenger ambiguos (timeout sin respuesta / claim atorado)
   * que pudieron llegar: terminales sin reintento ciego, rescatados o
   * no por correo. >0 = revisar last_error unknown_maybe_sent.
   */
  unknownMaybeSent: number;
  /** Recordatorios suprimidos por frescura (mañana pegado al de 2 h, 2 h tardío). */
  staleReminder: number;
  /** Recordatorios movidos a las 9:00 a. m. por caer en horario nocturno. */
  deferredQuietHours: number;
}

export interface ProcessOptions {
  /**
   * Acota el lote a los jobs vencidos de una cita: es el despacho
   * inmediato tras crear/cancelar/reagendar vía waitUntil en rutas
   * (ver cabecera). Incluye el aviso waitlist_available cuyo
   * releasedAppointmentId es esa cita (su appointment_id va NULL).
   * Sin esto procesa todos los vencidos (cron).
   */
  appointmentId?: string;
}

function parseJson(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function formatDateTime(iso: string, timeZone: string): { date: string; time: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: '', time: '' };
  const date = new Intl.DateTimeFormat('es-MX', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(d);
  const time = new Intl.DateTimeFormat('es-MX', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(d);
  return { date, time };
}

/**
 * Únicas claves del payload que pueden llegar a una plantilla. Todo lo
 * demás (manage_url/managePath/booking_url envenenados en una fila
 * vieja o insertada a mano, claves internas…) se ignora aunque el
 * saneo de enqueue no lo hubiera alcanzado.
 */
const PAYLOAD_VAR_ALLOWLIST = new Set([
  'patient_name',
  'code',
  'appointment_code',
  'service_name',
  'serviceName',
  'clinic_name',
  'clinic_address',
  'clinic_phone',
  'doctor_name',
  'date',
  'time',
  'appointment_date',
  'appointment_time',
  'kind',
  'reminder_label',
]);

/** Zona IANA utilizable o null: una zona inválida no debe tumbar el lote. */
function validTimezone(tz: unknown): string | null {
  if (typeof tz !== 'string' || !tz.trim()) return null;
  try {
    new Intl.DateTimeFormat('es-MX', { timeZone: tz.trim() });
    return tz.trim();
  } catch {
    return null;
  }
}

interface WaitlistState {
  id: string;
  patient_id: string | null;
  full_name: string;
  phone: string | null;
  email: string | null;
  notify_channel: string;
  consent_given: number;
  status: string;
  patient_full_name: string | null;
  patient_phone: string | null;
  patient_email: string | null;
  patient_psid: string | null;
  service_name: string | null;
  clinic_name: string | null;
  clinic_address: string | null;
  doctor_name: string | null;
}

function payloadId(
  payload: Record<string, unknown>,
  key: string,
): string | null {
  const value = payload[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * Espera actual del job waitlist_available (tenant-scoped), con ficha
 * y nombres del servicio/clínica/doctora del espacio liberado (ids del
 * payload; la espera pudo anotarse sin fijarlos). Sin waitlistId
 * utilizable o sin fila en el tenant devuelve null; error de DB se
 * propaga para reintentar, nunca enviar a ciegas.
 */
async function loadWaitlistState(
  env: IntegrationEnv,
  job: JobRow,
  payload: Record<string, unknown>,
): Promise<WaitlistState | null> {
  const waitlistId = payloadId(payload, 'waitlistId');
  if (!waitlistId) return null;
  const state = await env.DB.prepare(
    `SELECT w.id, w.patient_id, w.full_name, w.phone, w.email,
            w.notify_channel, w.consent_given, w.status,
            p.full_name AS patient_full_name, p.phone AS patient_phone,
            p.email AS patient_email, p.messenger_psid AS patient_psid,
            s.name AS service_name, cl.name AS clinic_name,
            cl.address AS clinic_address, d.full_name AS doctor_name
       FROM waitlist w
       LEFT JOIN patients p
         ON p.id = w.patient_id AND p.tenant_id = w.tenant_id
       LEFT JOIN services s
         ON s.id = COALESCE(?, w.service_id) AND s.tenant_id = w.tenant_id
       LEFT JOIN clinics cl
         ON cl.id = COALESCE(?, w.clinic_id) AND cl.tenant_id = w.tenant_id
       LEFT JOIN doctors d
         ON d.id = COALESCE(?, w.doctor_id) AND d.tenant_id = w.tenant_id
      WHERE w.tenant_id = ? AND w.id = ?`,
  )
    .bind(
      payloadId(payload, 'serviceId'),
      payloadId(payload, 'clinicId'),
      payloadId(payload, 'doctorId'),
      job.tenant_id,
      waitlistId,
    )
    .first<WaitlistState>();
  return state ?? null;
}

/**
 * ¿El espacio liberado sigue libre para esa doctora? Otra cita activa
 * o celdas appointment_slots que traslapen (excluyendo la cita que lo
 * liberó, que al reagendar puede seguir cerca) lo ocupan: avisar
 * sería ofrecer un lugar ya tomado. Horario/ids inválidos = no libre
 * (fail-closed); error de DB se propaga para reintentar.
 */
async function waitlistSlotStillFree(
  env: IntegrationEnv,
  job: JobRow,
  payload: Record<string, unknown>,
): Promise<boolean> {
  const doctorId = payloadId(payload, 'doctorId');
  const releasedAppointmentId = payloadId(payload, 'releasedAppointmentId');
  const startsAt =
    typeof payload.startsAt === 'string' ? payload.startsAt : '';
  const endsAt = typeof payload.endsAt === 'string' ? payload.endsAt : '';
  const startsMs = new Date(startsAt).getTime();
  const endsMs = new Date(endsAt).getTime();
  if (
    !doctorId ||
    !Number.isFinite(startsMs) ||
    !Number.isFinite(endsMs) ||
    endsMs <= startsMs
  ) {
    return false;
  }
  const row = await env.DB.prepare(
    `SELECT
       EXISTS (
         SELECT 1 FROM appointments a
          WHERE a.tenant_id = ? AND a.doctor_id = ?
            AND a.status IN ('pending', 'reserved', 'confirmed',
                             'waiting', 'in_consultation')
            AND a.starts_at < ? AND a.ends_at > ?
            AND (? IS NULL OR a.id <> ?)
       ) AS appointment_busy,
       EXISTS (
         SELECT 1 FROM appointment_slots sl
          WHERE sl.tenant_id = ? AND sl.doctor_id = ?
            AND sl.slot_start < ? AND sl.slot_end > ?
            AND (? IS NULL OR sl.appointment_id <> ?)
       ) AS slot_busy`,
  )
    .bind(
      job.tenant_id,
      doctorId,
      new Date(endsMs).toISOString(),
      new Date(startsMs).toISOString(),
      releasedAppointmentId,
      releasedAppointmentId,
      job.tenant_id,
      doctorId,
      new Date(endsMs).toISOString(),
      new Date(startsMs).toISOString(),
      releasedAppointmentId,
      releasedAppointmentId,
    )
    .first<{ appointment_busy: number; slot_busy: number }>();
  return row?.appointment_busy !== 1 && row?.slot_busy !== 1;
}

/** Variables de plantilla desde payload + cita/servicio/clínica/doctora/paciente. */
async function buildVars(
  env: IntegrationEnv,
  job: JobRow,
  payload: Record<string, unknown>,
): Promise<Record<string, string>> {
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (
      PAYLOAD_VAR_ALLOWLIST.has(k) &&
      (typeof v === 'string' || typeof v === 'number')
    ) {
      // Ninguna variable del payload (nombre, fecha, teléfono…) lleva
      // URL: un enlace pegado ahí sería phishing en un aviso "del
      // consultorio". Los únicos enlaces son los del servidor (abajo).
      vars[k] = String(v).replace(/https?:\/\/\S+/gi, '[redactado]');
    }
  }
  // Sin fila de tenant no se inventa slug 'demo' para el enlace: el
  // aviso llevaría a la agenda de otro consultorio. Un error de DB
  // aquí se propaga y el job se reintenta, no sale con datos viejos
  // del payload como si fueran actuales.
  let tenantSlug: string | null = null;
  const tenant = await env.DB.prepare(
    'SELECT slug, timezone FROM tenants WHERE id = ?',
  )
    .bind(job.tenant_id)
    .first<{ slug: string; timezone: string }>();
  if (tenant && typeof tenant.slug === 'string' && tenant.slug.trim()) {
    tenantSlug = tenant.slug.trim();
  }
  // La zona del tenant manda sobre la del payload (que puede venir de
  // la IA con la zona del env); cada candidata se valida para que una
  // zona inválida no explote Intl y tumbe el lote.
  const timeZone =
    validTimezone(tenant?.timezone) ??
    validTimezone(payload.timezone) ??
    validTimezone(tenantTimezone(env)) ??
    'America/Mexico_City';
  // Inicio real para {{reminder_label}}: ficha manda sobre payload.
  let appointmentStartsAt: string | null =
    typeof payload.startsAt === 'string' ? payload.startsAt : null;

  if (job.template_key === 'waitlist_available') {
    // La ficha/lista actuales mandan sobre la foto del payload; el
    // horario ofrecido sale de payload.startsAt (abajo), nunca de la
    // cita que liberó el espacio ni de su paciente/folio.
    const waitlist = await loadWaitlistState(env, job, payload);
    if (waitlist) {
      const str = (v: unknown): string =>
        typeof v === 'string' ? v : '';
      if (str(waitlist.service_name)) {
        vars.service_name = str(waitlist.service_name);
      }
      if (str(waitlist.clinic_name)) {
        vars.clinic_name = str(waitlist.clinic_name);
      }
      if (str(waitlist.clinic_address)) {
        vars.clinic_address = str(waitlist.clinic_address);
      }
      if (str(waitlist.doctor_name)) {
        vars.doctor_name = str(waitlist.doctor_name);
      }
      const validPatientName = validatePatientFullName(
        waitlist.patient_full_name || waitlist.full_name,
      );
      if (validPatientName) vars.patient_name = validPatientName;
      const masked = maskEmail(
        str(waitlist.patient_email) || str(waitlist.email),
      );
      if (masked) vars.patient_email_masked = masked;
      delete vars.code;
      delete vars.appointment_code;
    }
  } else if (job.appointment_id) {
    // Joins tenant-scoped: una cita corrupta que apunte a servicio/
    // clínica/doctora/paciente de otro tenant no filtra esos nombres.
    const row = await env.DB.prepare(
      `SELECT a.code, a.starts_at, a.ends_at,
              s.name AS service_name, c.name AS clinic_name,
              c.address AS clinic_address, c.phone AS clinic_phone,
              c.email AS clinic_email,
              d.full_name AS doctor_name, p.full_name AS patient_name,
              p.email AS patient_email
         FROM appointments a
         LEFT JOIN services s ON s.id = a.service_id AND s.tenant_id = a.tenant_id
         LEFT JOIN clinics c ON c.id = a.clinic_id AND c.tenant_id = a.tenant_id
         LEFT JOIN doctors d ON d.id = a.doctor_id AND d.tenant_id = a.tenant_id
         LEFT JOIN patients p ON p.id = a.patient_id AND p.tenant_id = a.tenant_id
        WHERE a.id = ? AND a.tenant_id = ?`,
    )
      .bind(job.appointment_id, job.tenant_id)
      .first<Record<string, string | null>>();
    if (row) {
      // Solo strings de la ficha: un valor corrupto no-string tronaba
      // en redactManageTokens y quemaba los reintentos del job.
      const str = (v: unknown): string =>
        typeof v === 'string' ? v : '';
      if (str(row.code)) vars.code = str(row.code);
      if (str(row.service_name)) vars.service_name = str(row.service_name);
      if (str(row.clinic_name)) vars.clinic_name = str(row.clinic_name);
      if (str(row.clinic_address)) vars.clinic_address = str(row.clinic_address);
      if (str(row.clinic_phone)) vars.clinic_phone = str(row.clinic_phone);
      // Contacto para el cuerpo si la plantilla lo pide; nunca
      // remitente ni reply_to, y no sale del payload.
      if (str(row.clinic_email)) vars.clinic_email = str(row.clinic_email);
      if (str(row.doctor_name)) vars.doctor_name = str(row.doctor_name);
      // La ficha manda sobre el payload: nombre corregido tras reservar.
      const validPatientName = validatePatientFullName(row.patient_name);
      if (validPatientName) vars.patient_name = validPatientName;
      // Correo solo enmascarado para plantillas/confirmación: el
      // completo jamás entra a vars (no debe ecoar en un aviso).
      const masked = maskEmail(str(row.patient_email));
      if (masked) vars.patient_email_masked = masked;
      if (row.starts_at) {
        appointmentStartsAt = row.starts_at;
        const { date, time } = formatDateTime(row.starts_at, timeZone);
        vars.date = date;
        vars.time = time;
      }
    }
  }
  if (
    typeof payload.startsAt === 'string' &&
    (!vars.date || job.template_key === 'waitlist_available')
  ) {
    const { date, time } = formatDateTime(payload.startsAt, timeZone);
    vars.date = date;
    vars.time = time;
  }
  // Alias para plantillas con nombres largos.
  vars.appointment_code = vars.code ?? vars.appointment_code ?? '';
  vars.appointment_date = vars.date ?? '';
  vars.appointment_time = vars.time ?? '';
  // Enlaces SIEMPRE generados por el servidor, nunca del payload: un
  // manage_url/booking_url en payload_json (fila vieja o envenenada)
  // no se honra. {{booking_url}} es solo la página pública de reserva.
  // {{manage_url}} aquí queda como texto honesto sin URL: el enlace
  // seguro real no se deriva en buildVars (aún no se revalidó
  // consentimiento/canal ni se sabe si el canal final será correo);
  // prepareEmailManageLink lo sustituye/agrega solo en el cuerpo del
  // correo ya revalidado, nunca en Messenger ni en el asunto. Sin
  // APP_BASE_URL absoluta no se manda un enlace relativo inclicable en
  // correo/Messenger como si fuera válido.
  const publicBookingUrl =
    tenantSlug && /^https?:\/\//i.test((env.APP_BASE_URL || '').trim())
      ? bookingUrl(env, tenantSlug)
      : 'el sitio web del consultorio';
  vars.booking_url = publicBookingUrl;
  vars.manage_url = 'el enlace seguro de su comprobante de reserva';
  vars.patient_name = validatePatientFullName(vars.patient_name) ?? 'paciente';
  vars.clinic_name = vars.clinic_name ?? 'su consultorio';
  vars.doctor_name = vars.doctor_name ?? 'su doctora';
  vars.service_name = vars.service_name ?? vars.serviceName ?? 'su cita';
  // Dirección siempre respaldada: sin dirección cargada va el nombre
  // del consultorio, nunca una línea 📍 vacía ni missing que mate el
  // aviso (las plantillas default usan {{clinic_address}}).
  vars.clinic_address = vars.clinic_address ?? vars.clinic_name;
  // {{reminder_label}} SIEMPRE derivada en servidor (kind + fecha
  // real + zona del tenant): pisa cualquier reminder_label que
  // trajera el payload y queda garantizada para la plantilla
  // default de recordatorio (de hoy vs en 2 horas).
  vars.reminder_label = reminderLabel(
    payload.kind,
    appointmentStartsAt,
    new Date(),
    timeZone,
  );
  // Defensa en profundidad: ni una variable del payload/ficha puede
  // llevar un token /manage/ pegado hasta la plantilla.
  for (const k of Object.keys(vars)) vars[k] = redactManageTokens(vars[k]);
  return vars;
}

type LoadedTemplate = { subject: string; body: string } | 'inactive' | null;

/**
 * Plantilla del tenant, default si no hay fila, 'inactive' si el
 * consultorio la desactivó (is_active=0: no se envía ni se cae a la
 * default, que sería mandar justo lo que apagaron) y null si no hay
 * ni fila ni default. Un error de DB se propaga: el job se reintenta
 * en vez de salir con la plantilla default por un fallo transitorio.
 */
async function loadTemplate(
  env: IntegrationEnv,
  job: JobRow,
  channel: 'email' | 'messenger' = job.channel,
): Promise<LoadedTemplate> {
  const key = job.template_key ?? '';
  const row = await env.DB.prepare(
    `SELECT subject, body, is_active FROM notification_templates
      WHERE tenant_id = ? AND key = ? AND channel = ?`,
  )
    .bind(job.tenant_id, key, channel)
    .first<{ subject: string | null; body: string; is_active: number }>();
  if (row) {
    if (row.is_active !== 1) return 'inactive';
    const subject = typeof row.subject === 'string' ? row.subject : '';
    const body = typeof row.body === 'string' ? row.body : '';
    // Plantilla sembrada del demo (marcador exacto del seed): su copy
    // dice «(Mensaje demo…)» y no trae el orden con emojis. Si ese
    // tenant sale de demo, la paciente no debe recibir texto demo:
    // se usa la default (emojis ordenados, sin demo ni link largo).
    // Una plantilla editada por el admin ya no trae el marcador y se
    // respeta tal cual; sin default para la clave, se respeta la fila.
    if (/\(Mensaje demo\b/.test(body) && DEFAULT_TEMPLATES[key]) {
      return DEFAULT_TEMPLATES[key];
    }
    // Usted siempre (Punto 3): una plantilla guardada en D1 con trato
    // de tú («tu cita», «te esperamos»…) no sale así; cae a la default
    // en usted de esa clave. Así el trato se corrige en código sin
    // tener que reescribir D1 en vivo ni pisar el resto del copy que
    // el admin haya editado en usted. Sin default, se respeta la fila.
    if (
      DEFAULT_TEMPLATES[key] &&
      (hasInformalTu(subject) || hasInformalTu(body))
    ) {
      return DEFAULT_TEMPLATES[key];
    }
    // body/subject corruptos no-string: plantilla vacía (failed
    // honesto en el procesador), no TypeError con reintentos.
    return { subject, body };
  }
  return DEFAULT_TEMPLATES[key] ?? null;
}

async function writeLog(
  env: IntegrationEnv,
  job: JobRow,
  status: 'sent' | 'failed' | 'skipped' | 'demo',
  provider: string,
  detail: string,
  providerMessageId?: string,
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO notification_logs
       (id, tenant_id, job_id, appointment_id, template_key, channel,
        recipient, provider, provider_message_id, status, error, sent_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      newId(),
      job.tenant_id,
      job.id,
      job.appointment_id,
      // Una template_key envenenada no ecoa PII ni siquiera a la DB de logs.
      safeTemplateKey(job.template_key),
      job.channel,
      job.recipient,
      provider,
      providerMessageId ?? null,
      status,
      status === 'sent' ? null : detail,
      // sent_at solo si de verdad salió: un log demo/skipped/failed
      // con sent_at hacía que la API expusiera como enviado algo que no salió.
      status === 'sent' ? nowIso() : null,
      nowIso(),
    )
    .run()
    .catch((err) =>
      console.error(`[notifications] log falló (${safeErrorName(err)}).`),
    );
}

/**
 * Cierra el job solo si sigue en el estado esperado y con el locked_at
 * de nuestro claim (N-09): un proceso tardío cuyo claim ya fue liberado
 * y retomado por otro no pisa el estado que dejó el otro (p. ej.
 * sent -> cancelled). Los duplicados del lote aún están 'pending'.
 * Un error de DB aquí no tumba el resto del lote: el job queda en
 * 'processing' y la limpieza de claims atorados lo resuelve a los
 * 30 min (correo se libera: su Idempotency-Key cubre el reintento;
 * Messenger sin log 'sent' terminaliza unknown_maybe_sent, sin
 * reintento ciego que duplique).
 */
async function finishJob(
  env: IntegrationEnv,
  job: JobRow,
  status: 'sent' | 'failed' | 'cancelled' | 'pending',
  patch: {
    attempts?: number;
    scheduledAt?: string;
    lastError?: string | null;
    sentAt?: string | null;
    expectedStatus?: 'pending' | 'processing';
  },
): Promise<void> {
  await env.DB.prepare(
    `UPDATE notification_jobs
        SET status = ?, attempts = ?, scheduled_at = ?, last_error = ?,
            sent_at = ?, recipient = ?, locked_at = NULL, updated_at = ?
      WHERE id = ? AND status = ? AND locked_at IS ?`,
  )
    .bind(
      status,
      patch.attempts ?? job.attempts,
      patch.scheduledAt ?? job.scheduled_at,
      patch.lastError ?? null,
      patch.sentAt ?? null,
      // Destinatario refrescado desde la ficha (si aplicó) queda en la
      // fila; en fallback se pasa el job original y se conserva el suyo.
      job.recipient,
      nowIso(),
      job.id,
      patch.expectedStatus ?? 'processing',
      job.locked_at ?? null,
    )
    .run()
    .catch((err) =>
      console.error(`[notifications] finishJob falló (${safeErrorName(err)}).`),
    );
}

/** Último mensaje entrante de Messenger para validar ventana de 24 h. */
async function lastInboundAt(
  env: IntegrationEnv,
  tenantId: string,
  psid: string,
): Promise<string | null> {
  // Sin try/catch: un error de DB NO es "fuera de ventana". Tragarlo
  // como null disparaba el fallback a correo sin saber si Messenger
  // estaba disponible; quien llama reintenta en vez de desviar el aviso.
  const row = await env.DB.prepare(
    `SELECT m.created_at AS at
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
      WHERE c.tenant_id = ? AND c.channel = 'messenger'
        AND c.external_id = ? AND m.direction = 'inbound'
      ORDER BY m.created_at DESC LIMIT 1`,
  )
    .bind(tenantId, psid)
    .first<{ at: string }>();
  return row?.at ?? null;
}

/* ------------------------------------------------------------------ */
/* Revalidación de estado de la cita al enviar (N-09)                  */
/* ------------------------------------------------------------------ */

const TERMINAL_APPOINTMENT_STATUSES = new Set(['cancelled', 'completed', 'no_show']);
const ACTIVE_APPOINTMENT_STATUSES = new Set([
  'pending',
  'reserved',
  'confirmed',
  'waiting',
  'in_consultation',
]);

interface AppointmentState {
  // Slug del tenant de la cita: el enlace manage sale en su subdominio
  // público (tenantPublicOrigin), nunca en app. (panel, 404 ahí).
  tenant_slug: string | null;
  status: string;
  starts_at: string;
  notify_channel: string;
  consent_given: number;
  patient_id: string;
  patient_email: string | null;
  patient_psid: string | null;
}

/**
 * Motivo para NO enviar un job según el estado actual de su cita, o
 * null si puede salir. Pura y exportada para poder probarla sin D1.
 * - appointment_cancelled solo sale si la cita sigue 'cancelled'.
 * - Cualquier otro aviso con cita cancelled/completed/no_show es
 *   obsoleto (recordatorio tras cancelar/completar/no presentarse).
 * - Estado desconocido: fail-closed, no se envía a ciegas.
 */
export function appointmentJobBlockReason(
  templateKey: string | null | undefined,
  appointmentStatus: string,
): string | null {
  // Solo se ecoan estados conocidos: un status corrupto con PII no
  // debe acabar en detail/last_error/logs.
  const known =
    TERMINAL_APPOINTMENT_STATUSES.has(appointmentStatus) ||
    ACTIVE_APPOINTMENT_STATUSES.has(appointmentStatus);
  if (templateKey === 'appointment_cancelled') {
    if (appointmentStatus === 'cancelled') return null;
    return known
      ? `La cita ya no está cancelada (estado '${appointmentStatus}'); no se envió un aviso de cancelación falso.`
      : 'La cita ya no está cancelada (estado desconocido); no se envió un aviso de cancelación falso.';
  }
  if (TERMINAL_APPOINTMENT_STATUSES.has(appointmentStatus)) {
    return `La cita está en estado '${appointmentStatus}'; aviso obsoleto, no se envió.`;
  }
  if (!known) {
    return 'Estado de cita desconocido; no se envió sin poder revalidar.';
  }
  return null;
}

/**
 * Relee la cita del job (tenant-scoped) con el correo de su paciente.
 * `state: null` sin error = la cita no existe en ese tenant (job
 * huérfano/corrupto: no se envía). Error de DB se devuelve aparte para
 * reintentar en vez de cancelar un aviso quizá válido.
 */
async function loadAppointmentState(
  env: IntegrationEnv,
  job: JobRow,
): Promise<{ state: AppointmentState | null; error?: string }> {
  try {
    const state = await env.DB.prepare(
      `SELECT t.slug AS tenant_slug, a.status, a.starts_at,
              a.notify_channel, a.consent_given,
              a.patient_id, p.email AS patient_email,
              p.messenger_psid AS patient_psid
         FROM appointments a
         LEFT JOIN tenants t ON t.id = a.tenant_id
         LEFT JOIN patients p
           ON p.id = a.patient_id AND p.tenant_id = a.tenant_id
        WHERE a.id = ? AND a.tenant_id = ?`,
    )
      .bind(job.appointment_id, job.tenant_id)
      .first<AppointmentState>();
    return { state: state ?? null };
  } catch (err) {
    // Solo el nombre saneado del error: el mensaje crudo de DB puede
    // ecoar binds/valores (PII) y este texto acaba en detail/DB.
    return { state: null, error: safeErrorName(err) };
  }
}

// Estricta (sin espacios/controles/comas ni display name): la puerta
// final sigue siendo la validación de Resend al enviar.
const EMAIL_RECIPIENT_RE =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

/**
 * Último consentimiento 'notifications' de la paciente: true otorgado
 * vigente, false negado/revocado, null sin registro. El desempate por
 * rowid evita que una revocación y un otorgamiento del mismo segundo
 * se lean en orden arbitrario. Error de DB se propaga (fail-closed en
 * quien llama: reintentar o no mandar, nunca asumir consentimiento).
 */
async function latestNotificationsConsent(
  env: IntegrationEnv,
  tenantId: string,
  patientId: string,
): Promise<boolean | null> {
  const row = await env.DB.prepare(
    `SELECT granted, revoked_at FROM consents
      WHERE tenant_id = ? AND patient_id = ? AND type = 'notifications'
      ORDER BY created_at DESC, granted_at DESC, rowid DESC LIMIT 1`,
  )
    .bind(tenantId, patientId)
    .first<{ granted: number; revoked_at: string | null }>();
  if (!row) return null;
  return row.granted === 1 && !row.revoked_at;
}


/**
 * Ventanas de frescura de recordatorios (pura, exportada para tests):
 * - reminder_24h (clave histórica; hoy es el de las 9:00 a. m. del
 *   mismo día): solo sale si la cita aún está a >3 h. Atrasado hasta
 *   <=3 h quedaría pegado al recordatorio de 2 h (dos avisos casi
 *   seguidos, el segundo a <=1 h); se suprime y el de 2 h cubre.
 * - reminder_2h: solo sale si la cita está a >=15 min. Más tarde ya no
 *   da tiempo de prepararse/llegar y solo interrumpe.
 * El kind del payload manda (lo escribe el servidor al encolar); en
 * filas viejas sin kind se infiere del adelanto programado
 * (starts_at - scheduled_at: >=5 h = mañana, <=4 h = 2 h). Ojo:
 * scheduled_at se mueve con reintentos, por eso la inferencia es solo
 * respaldo. Sin kind ni adelanto claro no se suprime por frescura (la
 * guarda de cita ya empezada sigue aplicando aparte).
 */
export const REMINDER_24H_MIN_LEAD_MS = 3 * 60 * 60_000;
export const REMINDER_2H_MIN_LEAD_MS = 15 * 60_000;

export function reminderStaleReason(
  kind: unknown,
  scheduledAtIso: string | null | undefined,
  startsMs: number,
  nowMs: number,
): string | null {
  if (!Number.isFinite(startsMs) || !Number.isFinite(nowMs)) return null;
  let effective: 'reminder_24h' | 'reminder_2h' | null =
    kind === 'reminder_24h' || kind === 'reminder_2h' ? kind : null;
  if (!effective && typeof scheduledAtIso === 'string') {
    const plannedLeadMs = startsMs - new Date(scheduledAtIso).getTime();
    if (Number.isFinite(plannedLeadMs)) {
      if (plannedLeadMs >= 5 * 60 * 60_000) effective = 'reminder_24h';
      else if (plannedLeadMs > 0 && plannedLeadMs <= 4 * 60 * 60_000) {
        effective = 'reminder_2h';
      }
    }
  }
  const leadMs = startsMs - nowMs;
  if (effective === 'reminder_24h' && leadMs <= REMINDER_24H_MIN_LEAD_MS) {
    return 'Recordatorio de la mañana atrasado: la cita ya está a 3 h o menos y saldría pegado al recordatorio de 2 h; no se envió para no duplicar avisos seguidos.';
  }
  if (effective === 'reminder_2h' && leadMs < REMINDER_2H_MIN_LEAD_MS) {
    return 'Recordatorio de 2 h demasiado tardío: la cita empieza en menos de 15 min; no se envió.';
  }
  return null;
}


/**
 * Etiqueta {{reminder_label}} del recordatorio, derivada EN SERVIDOR
 * (nunca del payload: un reminder_label envenenado se pisa en
 * buildVars): el de 2 h dice «en 2 horas»; el de la mañana del mismo
 * día (kind histórico reminder_24h) dice «de hoy» si la cita es hoy
 * en la zona del tenant, «de mañana» si un job viejo sale la víspera
 * y «próxima» en cualquier otro caso (kind desconocido, fecha
 * ilegible o más lejos). Así la plantilla distingue hoy vs 2 h sin
 * que la paciente reciba un «hoy» falso.
 */
export function reminderLabel(
  kind: unknown,
  startsAtIso: string | null | undefined,
  now: Date,
  timeZone: string,
): ReminderLabel {
  if (kind === 'reminder_2h') return 'en 2 horas';
  const startsMs =
    typeof startsAtIso === 'string' ? new Date(startsAtIso).getTime() : NaN;
  if (!Number.isFinite(startsMs) || !Number.isFinite(now.getTime())) {
    return 'próxima';
  }
  // Sin kind claro, una cita a <=4 h es el recordatorio corto.
  if (kind !== 'reminder_24h' && startsMs - now.getTime() <= 4 * 60 * 60_000
    && startsMs > now.getTime()) {
    return 'en 2 horas';
  }
  try {
    const tz = validTimezone(timeZone) ?? 'America/Mexico_City';
    const today = localDateOf(now, tz);
    const startDate = localDateOf(new Date(startsMs), tz);
    if (startDate === today) return 'de hoy';
    if (startDate === addDays(today, 1)) return 'de mañana';
  } catch { /* zona ilegible: etiqueta genérica */ }
  return 'próxima';
}

/**
 * Horario nocturno de recordatorios (21:00–08:00 local): un job viejo
 * de «24 h antes», un reintento o un backlog NO sale de noche; se
 * mueve a las 9:00 a. m. local siguiente (si cayó la noche anterior,
 * eso ya es la mañana del día de la cita). Si moverlo lo dejaría a
 * <15 min de la cita, devuelve null y la frescura lo suprime.
 */
export function reminderQuietHoursDeferral(
  now: Date,
  timeZone: string,
  startsMs?: number | null,
): Date | null {
  if (!Number.isFinite(now.getTime())) return null;
  let parts;
  try {
    parts = utcToZonedParts(now, timeZone);
  } catch {
    return null;
  }
  const minutes = parts.hour * 60 + parts.minute;
  if (minutes >= 8 * 60 && minutes < 21 * 60) return null;
  const today = localDateOf(now, timeZone);
  const targetDate = minutes >= 21 * 60 ? addDays(today, 1) : today;
  const target = zonedTimeToUtc(targetDate, '09:00', timeZone);
  if (
    typeof startsMs === 'number' &&
    Number.isFinite(startsMs) &&
    startsMs - target.getTime() < 15 * 60_000
  ) {
    return null;
  }
  return target;
}

type JobRevalidation =
  | {
      kind: 'ok';
      state: AppointmentState | null;
      waitlist?: WaitlistState | null;
    }
  | { kind: 'blocked'; reason: string; staleReminder?: boolean }
  | { kind: 'retry'; detail: string };

/**
 * Revalidación completa de un job contra el estado ACTUAL (cita,
 * paciente, consentimiento, canal, horario). Se corre tras el claim y
 * OTRA VEZ justo antes de llamar al proveedor: entre la primera
 * lectura y el envío se cargan plantilla/variables (varias consultas),
 * y una cancelación/revocación/cambio de canal en ese intervalo no
 * debe recibir un aviso ya obsoleto. Error de DB = reintentar, nunca
 * enviar a ciegas ni cancelar un aviso quizá válido.
 */
async function revalidateJob(
  env: IntegrationEnv,
  job: JobRow,
  payload: Record<string, unknown>,
  now: Date,
): Promise<JobRevalidation> {
  if (job.template_key === 'waitlist_available') {
    let waitlist: WaitlistState | null;
    try {
      waitlist = await loadWaitlistState(env, job, payload);
    } catch (err) {
      return {
        kind: 'retry',
        detail: `No se pudo revalidar la lista de espera (${safeErrorName(err)}); no se envió.`,
      };
    }
    if (!waitlist) {
      return {
        kind: 'blocked',
        reason:
          'La espera del aviso no existe en este tenant; no se envió a un destinatario huérfano.',
      };
    }
    if (job.patient_id && waitlist.patient_id !== job.patient_id) {
      return {
        kind: 'blocked',
        reason:
          'La paciente de la espera ya no coincide con la del aviso; no se envió.',
      };
    }
    if (waitlist.status !== 'contacted' && waitlist.status !== 'waiting') {
      return {
        kind: 'blocked',
        reason:
          'La espera ya no está activa para este aviso; no se envió.',
      };
    }
    if (waitlist.consent_given !== 1) {
      return {
        kind: 'blocked',
        reason:
          'La espera no trae consentimiento vigente para avisos; no se envió.',
      };
    }
    const allowedChannels =
      waitlist.notify_channel === 'both'
        ? ['email', 'messenger']
        : waitlist.notify_channel === 'email' ||
            waitlist.notify_channel === 'messenger'
          ? [waitlist.notify_channel]
          : [];
    if (!allowedChannels.includes(job.channel)) {
      return {
        kind: 'blocked',
        reason:
          'El canal de aviso de la espera ya no incluye este canal; no se envió.',
      };
    }
    const startsMs =
      typeof payload.startsAt === 'string'
        ? new Date(payload.startsAt).getTime()
        : NaN;
    if (!Number.isFinite(startsMs) || startsMs <= now.getTime()) {
      return {
        kind: 'blocked',
        reason:
          'El espacio liberado ya empezó o tiene horario inválido; aviso obsoleto, no se envió.',
      };
    }
    if (waitlist.patient_id) {
      let consent: boolean | null;
      try {
        consent = await latestNotificationsConsent(
          env,
          job.tenant_id,
          waitlist.patient_id,
        );
      } catch (err) {
        return {
          kind: 'retry',
          detail: `No se pudo verificar el consentimiento de avisos (${safeErrorName(err)}); no se envió.`,
        };
      }
      if (consent === false) {
        return {
          kind: 'blocked',
          reason: 'Consentimiento de avisos revocado; no se envió.',
        };
      }
    }
    let stillFree: boolean;
    try {
      stillFree = await waitlistSlotStillFree(env, job, payload);
    } catch (err) {
      return {
        kind: 'retry',
        detail: `No se pudo verificar si el espacio sigue libre (${safeErrorName(err)}); no se envió.`,
      };
    }
    if (!stillFree) {
      return {
        kind: 'blocked',
        reason:
          'El espacio liberado ya fue ocupado; no se envió un aviso falso.',
      };
    }
    return { kind: 'ok', state: null, waitlist };
  }
  if (!job.appointment_id) {
    // Job solo-paciente: la
    // revocación de avisos también lo bloquea. Sin registro no bloquea
    // (mismo criterio que el job primario); error de DB = reintentar.
    if (job.patient_id && job.template_key !== 'appointment_cancelled') {
      let consent: boolean | null;
      try {
        consent = await latestNotificationsConsent(
          env,
          job.tenant_id,
          job.patient_id,
        );
      } catch (err) {
        return {
          kind: 'retry',
          detail: `No se pudo verificar el consentimiento de avisos (${safeErrorName(err)}); no se envió.`,
        };
      }
      if (consent === false) {
        return { kind: 'blocked', reason: 'Consentimiento de avisos revocado; no se envió.' };
      }
    }
    return { kind: 'ok', state: null };
  }
  const { state, error } = await loadAppointmentState(env, job);
  if (error) {
    return {
      kind: 'retry',
      detail: `No se pudo revalidar el estado de la cita (${error}); no se envió.`,
    };
  }
  if (!state) {
    return {
      kind: 'blocked',
      reason: 'La cita del aviso no existe en este tenant; no se envió a un destinatario huérfano.',
    };
  }
  // La cita cambió de paciente (o la fila es corrupta): el aviso nació
  // para otra persona; mandarlo con los datos/destinatario de la nueva
  // filtraría la cita a quien no la reservó.
  if (job.patient_id && state.patient_id !== job.patient_id) {
    return {
      kind: 'blocked',
      reason: 'La paciente de la cita ya no coincide con la del aviso; no se envió.',
    };
  }
  let blockReason = appointmentJobBlockReason(job.template_key, state.status);
  const startsMs = new Date(state.starts_at).getTime();
  if (!blockReason && Number.isNaN(startsMs)) {
    // Horario corrupto: fecha/hora del aviso serían inventadas o vacías.
    blockReason = 'La cita tiene un horario inválido; no se envió sin poder revalidar.';
  }
  if (
    !blockReason &&
    (job.template_key === 'appointment_reminder' ||
      job.template_key === 'appointment_confirmation' ||
      job.template_key === 'appointment_rescheduled')
  ) {
    const plannedMs =
      typeof payload.startsAt === 'string'
        ? new Date(payload.startsAt).getTime()
        : NaN;
    if (startsMs <= now.getTime()) {
      blockReason =
        job.template_key === 'appointment_reminder'
          ? 'La cita ya empezó; recordatorio obsoleto, no se envió.'
          : 'La cita ya empezó; aviso obsoleto, no se envió.';
    } else if (
      job.template_key === 'appointment_reminder' &&
      !Number.isNaN(plannedMs) &&
      Math.abs(startsMs - plannedMs) > 60_000
    ) {
      // Reagendada tras programar este recordatorio: el aviso del
      // horario nuevo lo cubren los jobs del reagendado; este
      // llegaría a destiempo/duplicado.
      blockReason =
        'La cita cambió de horario desde que se programó este recordatorio; no se envió (el horario nuevo tiene sus propios avisos).';
    } else if (job.template_key === 'appointment_reminder') {
      // Frescura: 24 h atrasado pegado al de 2 h / 2 h ya tardío se
      // suprimen en cualquier canal (también correo: dos correos
      // seguidos son el mismo spam). Métrica staleReminder aparte.
      const stale = reminderStaleReason(
        payload.kind,
        job.scheduled_at,
        startsMs,
        now.getTime(),
      );
      if (stale) {
        return { kind: 'blocked', reason: stale, staleReminder: true };
      }
    }
  }
  if (!blockReason && job.template_key !== 'appointment_cancelled') {
    // Revocación posterior de avisos: tampoco sale el job primario.
    // Sin registro no se bloquea (captura admin); el aviso de
    // cancelación queda exento. Error de DB = reintentar.
    let consent: boolean | null;
    try {
      consent = await latestNotificationsConsent(
        env,
        job.tenant_id,
        state.patient_id,
      );
    } catch (err) {
      return {
        kind: 'retry',
        detail: `No se pudo verificar el consentimiento de avisos (${safeErrorName(err)}); no se envió.`,
      };
    }
    if (consent === false) {
      blockReason = 'Consentimiento de avisos revocado; no se envió.';
    }
  }
  if (!blockReason && job.template_key !== 'appointment_cancelled') {
    // Preferencia de canal revalidada: si notify_channel cambió tras
    // encolar y ya no incluye este canal, no se manda por un canal que
    // la paciente ya no eligió. Valor desconocido = fail-closed. El
    // fallback Messenger->correo es la única excepción documentada, y
    // solo tras skipped_window con consentimiento.
    const allowedChannels =
      state.notify_channel === 'both'
        ? ['email', 'messenger']
        : state.notify_channel === 'email' ||
            state.notify_channel === 'messenger'
          ? [state.notify_channel]
          : [];
    if (!allowedChannels.includes(job.channel)) {
      blockReason =
        'El canal de aviso de la cita ya no incluye este canal; no se envió.';
    }
  }
  return blockReason
    ? { kind: 'blocked', reason: blockReason }
    : { kind: 'ok', state };
}

/**
 * Destinatario desde la ficha ACTUAL, no la foto guardada en el job.
 * - Correo: la ficha manda por completo. Si el correo se corrigió, va
 *   al nuevo; si se borró o quedó inválido, NO se manda al viejo (pudo
 *   ser de otra persona o ya no querer avisos ahí): recipient vacío y
 *   el procesador cancela sin enviar.
 * - Messenger: un PSID válido en ficha manda sobre el del job (identidad
 *   vinculada corregida). Sin PSID en ficha se conserva el del job: la
 *   recepcionista DeepSeek encola con el PSID de la conversación aunque
 *   aún no esté vinculado a la ficha, y ese destino sí es real.
 */
function refreshRecipient(
  job: JobRow,
  state: AppointmentState | null,
  waitlist?: WaitlistState | null,
): void {
  if (waitlist) {
    if (job.channel === 'email') {
      const patientEmail =
        typeof waitlist.patient_email === 'string'
          ? waitlist.patient_email.trim()
          : '';
      const waitlistEmail =
        typeof waitlist.email === 'string' ? waitlist.email.trim() : '';
      const email = EMAIL_RECIPIENT_RE.test(patientEmail)
        ? patientEmail
        : waitlistEmail;
      job.recipient = EMAIL_RECIPIENT_RE.test(email) ? email : '';
    }
    if (
      job.channel === 'messenger' &&
      isValidMessengerPsid(waitlist.patient_psid)
    ) {
      job.recipient = (waitlist.patient_psid as string).trim();
    }
    return;
  }
  if (!state) return;
  if (job.channel === 'email') {
    const email =
      typeof state.patient_email === 'string'
        ? state.patient_email.trim()
        : '';
    job.recipient = EMAIL_RECIPIENT_RE.test(email) ? email : '';
  }
  if (job.channel === 'messenger' && isValidMessengerPsid(state.patient_psid)) {
    job.recipient = (state.patient_psid as string).trim();
  }
}

/**
 * Correo destino para el fallback de un job Messenger que no pudo salir
 * (fuera de ventana 24 h / sin PSID), o null si no procede. Fail-closed
 * en cada duda; jamás se inventa destino:
 * - Jobs ligados a cita y el aviso waitlist_available (su cita va en
 *   payload como releasedAppointmentId, no en appointment_id).
 * - Correo válido en la ficha de la paciente DE ESA cita/espera
 *   (tenant-scoped vía loadAppointmentState/loadWaitlistState; en la
 *   espera también vale el correo anotado en la lista), no el
 *   recipient del job ni un payload. En lista de espera además: canal
 *   Messenger vigente en la lista, consentimiento de la espera sin
 *   revocación, horario futuro y espacio todavía libre, y payload sin
 *   fallbackEmailAllowed=false (filtro de canales apagó el correo).
 * - Consentimiento positivo de avisos: consent_given=1 en la cita o
 *   último consentimiento 'notifications' otorgado; una revocación /
 *   no otorgamiento posterior bloquea aunque consent_given siga en 1.
 *   Sin consentimiento positivo (p. ej. captura admin sin registro) no
 *   hay fallback: la paciente pidió Messenger, no correo.
 * - notify_channel='both'/'email' ya encola su propio job de correo:
 *   si existe un hermano correo vivo del mismo aviso (misma cita o
 *   misma espera, plantilla y kind, momento programado ±3 h para cubrir su
 *   reprogramación por reintento) no se duplica. Con 'messenger' el fallback
 *   solo rescata un aviso imposible por ese canal, amparado en el
 *   consentimiento de avisos; no cambia la preferencia general.
 * - La cita se revalida otra vez aquí: si se canceló/completó mientras
 *   se intentaba Messenger, tampoco sale por correo (salvo el aviso de
 *   cancelación con la cita aún cancelada).
 */
/** ¿Un job correo hermano vivo ya cubre este aviso? (anti-duplicado). */
async function emailSiblingBlocks(
  env: IntegrationEnv,
  job: JobRow,
  scopeSql: string,
  scopeBinds: unknown[],
): Promise<boolean> {
  // No basta scheduled_at exacto: si el job de correo falló y se
  // reprogramó (+5/+30/+120 min), su scheduled_at ya no coincide y el
  // fallback duplicaba el aviso cuando ese reintento salía. Se compara
  // kind del payload y una ventana de ±3 h (los recordatorios 24 h/2 h
  // distan 22 h). Un hermano 'failed' terminal ya no va a salir: no
  // bloquea el rescate; 'pending'/'processing'/'sent' sí.
  const { results: siblings } = await env.DB.prepare(
    `SELECT scheduled_at, payload_json, status FROM notification_jobs
      WHERE tenant_id = ? AND ${scopeSql} AND channel = 'email'
        AND COALESCE(template_key, '') = COALESCE(?, '')
        AND id != ? AND status IN ('pending', 'processing', 'sent')`,
  )
    .bind(job.tenant_id, ...scopeBinds, job.template_key, job.id)
    .all<{ scheduled_at: string; payload_json: string; status: string }>();
  const jobKind = parseJson(job.payload_json).kind;
  const jobMs = new Date(job.scheduled_at).getTime();
  return siblings.some((sibling) => {
    const siblingKind = parseJson(sibling.payload_json).kind;
    if (
      typeof jobKind === 'string' &&
      typeof siblingKind === 'string' &&
      jobKind !== siblingKind
    ) {
      return false;
    }
    const siblingMs = new Date(sibling.scheduled_at).getTime();
    if (Number.isNaN(siblingMs) || Number.isNaN(jobMs)) return true;
    return Math.abs(siblingMs - jobMs) <= 3 * 60 * 60_000;
  });
}

async function emailFallbackRecipient(
  env: IntegrationEnv,
  job: JobRow,
  now: Date,
): Promise<{
  email: string | null;
  verifyError?: boolean;
  state?: AppointmentState;
}> {
  // verifyError = no se PUDO verificar (DB): quien llama reintenta el
  // job en vez de matar el aviso como skipped terminal por un fallo
  // transitorio. email null sin verifyError = no procede, definitivo.
  if (job.channel !== 'messenger') return { email: null };
  if (job.template_key === 'waitlist_available') {
    const payload = parseJson(job.payload_json);
    if (payload.fallbackEmailAllowed === false) return { email: null };
    let waitlist: WaitlistState | null;
    try {
      waitlist = await loadWaitlistState(env, job, payload);
    } catch {
      return { email: null, verifyError: true };
    }
    if (!waitlist) return { email: null };
    if (job.patient_id && waitlist.patient_id !== job.patient_id) {
      return { email: null };
    }
    if (waitlist.status !== 'contacted' && waitlist.status !== 'waiting') {
      return { email: null };
    }
    if (waitlist.consent_given !== 1) return { email: null };
    if (
      waitlist.notify_channel !== 'messenger' &&
      waitlist.notify_channel !== 'both'
    ) {
      return { email: null };
    }
    const startsMs =
      typeof payload.startsAt === 'string'
        ? new Date(payload.startsAt).getTime()
        : NaN;
    if (!Number.isFinite(startsMs) || startsMs <= now.getTime()) {
      return { email: null };
    }
    const patientEmail =
      typeof waitlist.patient_email === 'string'
        ? waitlist.patient_email.trim()
        : '';
    const waitlistEmail =
      typeof waitlist.email === 'string' ? waitlist.email.trim() : '';
    const email = EMAIL_RECIPIENT_RE.test(patientEmail)
      ? patientEmail
      : waitlistEmail;
    if (!EMAIL_RECIPIENT_RE.test(email)) return { email: null };
    if (waitlist.patient_id) {
      let notificationsConsent: boolean | null;
      try {
        notificationsConsent = await latestNotificationsConsent(
          env,
          job.tenant_id,
          waitlist.patient_id,
        );
      } catch {
        return { email: null, verifyError: true };
      }
      if (notificationsConsent === false) return { email: null };
    }
    try {
      if (!(await waitlistSlotStillFree(env, job, payload))) {
        return { email: null };
      }
      const waitlistId = payloadId(payload, 'waitlistId');
      if (
        waitlistId &&
        (await emailSiblingBlocks(
          env,
          job,
          `json_extract(payload_json, '$.waitlistId') = ?`,
          [waitlistId],
        ))
      ) {
        return { email: null };
      }
    } catch {
      return { email: null, verifyError: true };
    }
    return { email };
  }
  if (!job.appointment_id) return { email: null };
  const { state, error } = await loadAppointmentState(env, job);
  if (error) return { email: null, verifyError: true };
  if (!state) return { email: null };
  if (job.patient_id && state.patient_id !== job.patient_id) return { email: null };
  if (appointmentJobBlockReason(job.template_key, state.status)) return { email: null };
  // Misma revalidación de horario que el job primario: horario
  // inválido no sale por ningún canal y un recordatorio/confirmación/
  // reagendado cuya cita ya empezó tampoco se rescata por correo.
  const startsMs = new Date(state.starts_at).getTime();
  if (Number.isNaN(startsMs)) return { email: null };
  if (
    (job.template_key === 'appointment_reminder' ||
      job.template_key === 'appointment_confirmation' ||
      job.template_key === 'appointment_rescheduled') &&
    startsMs <= now.getTime()
  ) {
    return { email: null };
  }
  if (!['email', 'messenger', 'both'].includes(state.notify_channel)) return { email: null };
  const email =
    typeof state.patient_email === 'string' ? state.patient_email.trim() : '';
  if (!EMAIL_RECIPIENT_RE.test(email)) return { email: null };

  let notificationsConsent: boolean | null;
  try {
    notificationsConsent = await latestNotificationsConsent(
      env,
      job.tenant_id,
      state.patient_id,
    );
  } catch {
    return { email: null, verifyError: true }; // sin verificar revocación, no se manda
  }
  // Como en el job primario, el aviso de cancelación queda exento de
  // la revocación (pero sigue exigiendo consentimiento positivo previo).
  if (notificationsConsent === false && job.template_key !== 'appointment_cancelled') {
    return { email: null };
  }
  if (state.consent_given !== 1 && notificationsConsent !== true) return { email: null };

  try {
    const blocks = await emailSiblingBlocks(env, job, 'appointment_id = ?', [
      job.appointment_id,
    ]);
    if (blocks) return { email: null }; // ya hay aviso por correo: no duplicar
  } catch {
    return { email: null, verifyError: true }; // sin descartar duplicado, no se manda
  }
  // state: la foto revalidada (cita/paciente/horario) con la que se
  // autorizó este correo; el enlace seguro se ata a ella al activar.
  return { email, state };
}

/* ------------------------------------------------------------------ */
/* Enlace seguro cancelar/reagendar en correo                          */
/* ------------------------------------------------------------------ */

/** Texto honesto de {{manage_url}} cuando no procede enlace real. */
const MANAGE_URL_HONEST_TEXT = 'el enlace seguro de su comprobante de reserva';

/** Avisos donde cancelar/reagendar esta cita tiene sentido. */
const MANAGE_LINK_TEMPLATES = new Set([
  'appointment_confirmation',
  'appointment_reminder',
  'appointment_rescheduled',
]);

/** Estados que booking acepta cancelar/reagendar en línea. */
const MANAGE_LINK_STATUSES = new Set([
  'pending',
  'reserved',
  'confirmed',
  'waiting',
]);

interface EmailManageLink {
  /** Cuerpo final del correo (con el enlace ya insertado). */
  body: string;
  /** Hash SHA-256 hex del token, para activar tras el envío. */
  tokenHash: string;
  patientId: string;
  startsAt: string;
}

function strongServerSecret(env: IntegrationEnv): string {
  return strongManageSecret(env);
}

/** Origen https público del tenant o null (sin credenciales/path).
 *  Con APP_BASE_URL en app. (panel) el origen es el subdominio del
 *  consultorio (tenantPublicOrigin): /manage en app. es 404. */
function manageLinkOrigin(env: IntegrationEnv, tenantSlug: string | null): string | null {
  const raw = tenantPublicOrigin(env, tenantSlug ?? '');
  if (!raw) return null;
  try {
    const url = new URL(raw);
    // Bearer token solo por https y a la raíz del sitio (la ruta
    // /manage/:token vive ahí); credenciales/query/hash/path en la
    // base serían configuración errónea, no un enlace que inventar.
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.pathname !== '/' && url.pathname !== '')
    ) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * Prepara el cuerpo de un correo con su enlace seguro, o null si no
 * procede (queda el texto honesto y no se toca la cita):
 * - Solo confirmación/recordatorio/reagendado de una cita futura en
 *   estado cancelable en línea, con la paciente revalidada coincidiendo
 *   con la del job. Quien llama ya revalidó consentimiento, canal y
 *   destinatario (job primario o fallback): aquí no se reabre esa
 *   puerta ni se inventa destino.
 * - Solo si Resend está configurado para envío REAL
 *   (isResendConfigured: demo/contradicción/sin key/sin remitente
 *   válido = false): en demo no se deriva token ni se rota el hash,
 *   cero envíos como hasta hoy.
 * - Token determinista HMAC-SHA256 con clave derivada del secreto
 *   fuerte del servidor y dominio propio, atado a tenant/cita/paciente:
 *   reintentos del mismo job y correos posteriores llevan el mismo
 *   enlace (la Idempotency-Key de Resend sigue cubriendo el reintento
 *   con el mismo cuerpo), y cambiar de paciente cambia el token. El
 *   token no se persiste en ningún lado: solo viaja en este cuerpo y
 *   su hash se activa tras el envío (activateEmailManageLink).
 * - Si la plantilla ya trae {{manage_url}} (texto honesto renderizado)
 *   se sustituye por la URL; si no (plantillas por defecto), se agrega
 *   la línea de cancelar/reagendar al final. Nunca va en el asunto.
 */
async function prepareEmailManageLink(
  env: IntegrationEnv,
  job: JobRow,
  state: AppointmentState | null,
  subject: string,
  body: string,
  now: Date,
): Promise<EmailManageLink | null> {
  if (
    !job.appointment_id ||
    !state ||
    !MANAGE_LINK_TEMPLATES.has(job.template_key ?? '') ||
    !MANAGE_LINK_STATUSES.has(state.status) ||
    (job.patient_id !== null && job.patient_id !== state.patient_id) ||
    !(new Date(state.starts_at).getTime() > now.getTime()) ||
    !isResendConfigured(env)
  ) {
    return null;
  }
  const origin = manageLinkOrigin(env, state.tenant_slug);
  const secret = strongServerSecret(env);
  if (!origin || !secret) return null;

  // Misma derivación con la que la cita nació (booking/manage-token):
  // el enlace del correo ES el del comprobante/Messenger, no uno nuevo
  // que rote el hash y mate el anterior (bug 2026-12-15).
  const token = await deriveManageToken(
    secret,
    job.tenant_id,
    job.appointment_id,
    state.patient_id,
  );
  const manageUrl = `${origin}/manage/${token}`;
  const finalBody = body.includes(MANAGE_URL_HONEST_TEXT)
    ? body.split(MANAGE_URL_HONEST_TEXT).join(manageUrl)
    : `${body}\n\n🔗 O use su enlace seguro:\n${manageUrl}\nEs el mismo enlace seguro de su comprobante; guárdelo para cancelar o reagendar.`;
  // Mismos topes que sendEmail: si el cuerpo con enlace no cupiera, se
  // manda el aviso sin enlace (texto honesto) en vez de quemar el job
  // contra la validación del proveedor.
  if (subject.length > 998 || finalBody.length > 200_000) return null;

  const tokenHash = await hashManageToken(token);
  return {
    body: finalBody,
    tokenHash,
    patientId: state.patient_id,
    startsAt: state.starts_at,
  };
}

/**
 * Activa el enlace del correo recién enviado: guarda SOLO el hash del
 * token (mismo SHA-256 hex que booking) en la cita, condicionado a que
 * siga siendo la misma cita/paciente/horario en estado cancelable. Se
 * llama únicamente tras un 'sent' de Resend: si el correo no salió, el
 * enlace del comprobante sigue válido; si la cita cambió en el
 * intervalo, no se pisa nada ('stale') y el comprobante sigue válido.
 * Un error de DB se propaga: quien llama reintenta el job y la
 * Idempotency-Key de Resend evita duplicar el correo mientras la
 * activación se reintenta con el mismo enlace determinista.
 */
async function activateEmailManageLink(
  env: IntegrationEnv,
  job: JobRow,
  link: EmailManageLink,
): Promise<'activated' | 'stale'> {
  const res = await env.DB.prepare(
    `UPDATE appointments SET manage_token_hash = ?
      WHERE id = ? AND tenant_id = ? AND patient_id = ? AND starts_at = ?
        AND status IN ('pending', 'reserved', 'confirmed', 'waiting')`,
  )
    .bind(
      link.tokenHash,
      job.appointment_id,
      job.tenant_id,
      link.patientId,
      link.startsAt,
    )
    .run();
  return (res.meta.changes ?? 0) > 0 ? 'activated' : 'stale';
}

/**
 * Clave de idempotencia para Resend: la del job recortada o, si una
 * fila vieja/corrupta trae clave vacía o de solo espacios, el id del
 * job. Sin esto Resend recibía clave vacía, omitía el header
 * Idempotency-Key y un crash tras enviar duplicaba el correo al
 * reintentar; el id es estable entre reintentos del mismo job.
 */
function jobIdempotencyKey(job: JobRow): string {
  const key =
    typeof job.idempotency_key === 'string' ? job.idempotency_key.trim() : '';
  return key || job.id;
}


/**
 * Inés ya mandó esta confirmación como respuesta inmediata (mismo
 * folio y encabezado) antes de que venciera el job diferido. Sin
 * esto, Teresa recibió dos confirmaciones idénticas: una del job
 * despachado al reservar y otra de la respuesta (2026-12-16).
 */
async function messengerConfirmationAlreadyReplied(
  env: IntegrationEnv,
  job: JobRow,
  code: string,
): Promise<boolean> {
  if (
    job.channel !== 'messenger' ||
    (job.template_key !== 'appointment_confirmation' &&
      job.template_key !== 'appointment_rescheduled') ||
    !code ||
    !isValidMessengerPsid(job.recipient)
  ) return false;
  const phrase =
    job.template_key === 'appointment_rescheduled'
      ? '%cita quedó reagendada%'
      : '%cita quedó reservada%';
  const sinceMs = Date.parse(job.created_at ?? job.scheduled_at);
  const since = new Date(
    (Number.isFinite(sinceMs) ? sinceMs : Date.now()) - 5 * 60_000,
  ).toISOString();
  const row = await env.DB.prepare(
    `SELECT m.id
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
      WHERE c.tenant_id = ? AND c.channel = 'messenger'
        AND c.external_id = ?
        AND m.direction = 'outbound' AND m.status = 'sent'
        AND m.created_at >= ?
        AND m.body LIKE ? AND m.body LIKE ?
      ORDER BY m.created_at DESC LIMIT 1`,
  )
    .bind(job.tenant_id, job.recipient, since, phrase, `%${code}%`)
    .first<{ id: string }>();
  return Boolean(row);
}

export async function processNotificationJobs(
  env: IntegrationEnv,
  now: Date = new Date(),
  opts: ProcessOptions = {},
): Promise<ProcessSummary> {
  const summary: ProcessSummary = {
    processed: 0,
    sent: 0,
    testLogged: 0,
    failed: 0,
    retried: 0,
    cancelled: 0,
    skipped: 0,
    duplicates: 0,
    fallbackEmail: 0,
    deadLetter: 0,
    skippedWindow: 0,
    unknownMaybeSent: 0,
    staleReminder: 0,
    deferredQuietHours: 0,
  };
  // Un `now` inválido de un caller no debe tronar antes del try: se
  // procesa con la hora real (el cron siempre pasa una válida).
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    now = new Date();
  }
  const nowIsoStr = now.toISOString();
  // Alcance del despacho acotado: jobs de la cita + aviso de lista de
  // espera que esa cita liberó (appointment_id NULL a propósito). La
  // rama por payload se limita a template_key='waitlist_available':
  // un job de otro tipo con releasedAppointmentId en el payload (fila
  // corrupta o futura) no entra al despacho acotado de esta cita.
  const appointmentScopeSql =
    "(? IS NULL OR appointment_id = ? OR (template_key = 'waitlist_available' AND json_extract(payload_json, '$.releasedAppointmentId') = ?))";
  const appointmentScopeBinds = [
    opts.appointmentId ?? null,
    opts.appointmentId ?? null,
    opts.appointmentId ?? null,
  ];

  // 1) Cancela avisos pendientes obsoletos por estado de la cita y
  //    libera claims atorados >30 min. Obsoleto = cita
  //    cancelled/completed/no_show con aviso que no sea el de
  //    cancelación de una cita aún cancelada, o aviso de cancelación
  //    cuya cita ya no está cancelada (reactivada/completada: sería
  //    falso). COALESCE: con template_key NULL, `!=` daba NULL y el job
  //    sobrevivía a la limpieza (N-09). Esto es solo la red previa: la
  //    revalidación tras el claim (paso 3) cubre lo que cambie entre
  //    esta limpieza y el envío, y los jobs en 'processing'.
  try {
    const cancelled = await env.DB.prepare(
      `UPDATE notification_jobs SET status = 'cancelled', updated_at = ?
        WHERE status = 'pending'
          AND ${appointmentScopeSql}
          AND COALESCE(template_key, '') <> 'waitlist_available'
          AND EXISTS (
            SELECT 1 FROM appointments a
             WHERE a.id = notification_jobs.appointment_id
               AND a.tenant_id = notification_jobs.tenant_id
               AND (
                 (a.status IN ('cancelled', 'completed', 'no_show')
                  AND NOT (a.status = 'cancelled'
                           AND COALESCE(notification_jobs.template_key, '')
                               = 'appointment_cancelled'))
                 OR (COALESCE(notification_jobs.template_key, '')
                       = 'appointment_cancelled'
                     AND a.status != 'cancelled')
               )
          )`,
    )
      .bind(nowIsoStr, ...appointmentScopeBinds)
      .run();
    summary.cancelled += cancelled.meta.changes ?? 0;
    // Claim Messenger atorado >30 min SIN log 'sent': el proceso pudo
    // morir con el mensaje ya aceptado por Zapier/Graph y sin dejar
    // rastro. Liberarlo a reintento duplicaría a la paciente, así que
    // queda failed terminal unknown_maybe_sent (visible en el panel
    // para seguimiento humano; el hermano correo, si existe, sigue su
    // curso). Con log 'sent' sí se libera: la guarda anti-duplicado
    // del lote lo cierra como sent sin reenviar.
    const stuckMessenger = await env.DB.prepare(
      `UPDATE notification_jobs
          SET attempts = MAX(COALESCE(attempts, 0), 0) + 1,
              status = 'failed',
              last_error = 'unknown_maybe_sent: claim Messenger atorado más de 30 min sin confirmación; el aviso pudo llegar y no se reintentó a ciegas para no duplicarlo.',
              locked_at = NULL, updated_at = ?
        WHERE status IN ('processing') AND channel = 'messenger'
          AND locked_at IS NOT NULL AND locked_at < ?
          AND ${appointmentScopeSql}
          AND NOT EXISTS (
            SELECT 1 FROM notification_logs l
             WHERE l.job_id = notification_jobs.id AND l.status = 'sent'
          )`,
    )
      .bind(
        nowIsoStr,
        new Date(now.getTime() - 30 * 60_000).toISOString(),
        ...appointmentScopeBinds,
      )
      .run();
    summary.unknownMaybeSent += stuckMessenger.meta.changes ?? 0;
    summary.failed += stuckMessenger.meta.changes ?? 0;
    // Claim atorado >30 min (proceso muerto a mitad): se libera
    // contando el intento; agotados los intentos queda failed en vez
    // de girar para siempre. En correo la Idempotency-Key cubre el
    // posible reenvío; en Messenger solo llegan aquí los que ya
    // tienen log 'sent' (arriba terminalizaron los ambiguos).
    await env.DB.prepare(
      // attempts/max_attempts acotados como tras el claim: una fila
      // corrupta (max_attempts 0/nulo/enorme, attempts negativo) no
      // mata el job al primer claim atorado ni lo deja girar siempre.
      `UPDATE notification_jobs
          SET attempts = MAX(COALESCE(attempts, 0), 0) + 1,
              status = CASE WHEN MAX(COALESCE(attempts, 0), 0) + 1
                                 >= MIN(MAX(COALESCE(max_attempts, 3), 1), 10)
                            THEN 'failed' ELSE 'pending' END,
              last_error = CASE WHEN MAX(COALESCE(attempts, 0), 0) + 1
                                 >= MIN(MAX(COALESCE(max_attempts, 3), 1), 10)
                            THEN 'dead_letter: claim atorado más de 30 min; intentos agotados, no se reintentará.'
                            ELSE last_error END,
              locked_at = NULL, updated_at = ?
        WHERE status = 'processing' AND locked_at IS NOT NULL
          AND locked_at < ?
          AND ${appointmentScopeSql}`,
    )
      .bind(
        nowIsoStr,
        new Date(now.getTime() - 30 * 60_000).toISOString(),
        ...appointmentScopeBinds,
      )
      .run();
  } catch (err) {
    console.error(`[notifications] limpieza previa falló (${safeErrorName(err)}).`);
  }

  // 2) Jobs vencidos. Prioridad (N-07): cancelación/confirmación/
  //    reagendado antes que recordatorios, para que un backlog no
  //    entierre el aviso que la paciente espera ya. Con
  //    opts.appointmentId el lote se acota a esa cita (despacho
  //    inmediato vía waitUntil en rutas, ver cabecera).
  let jobs: JobRow[] = [];
  try {
    const { results } = await env.DB.prepare(
      `SELECT * FROM notification_jobs
        WHERE status = 'pending' AND scheduled_at <= ?
          AND ${appointmentScopeSql}
        ORDER BY CASE COALESCE(template_key, '')
                   WHEN 'appointment_cancelled' THEN 0
                   WHEN 'appointment_confirmation' THEN 1
                   WHEN 'appointment_rescheduled' THEN 1
                   WHEN 'waitlist_available' THEN 1
                   WHEN 'appointment_reminder' THEN 2
                   ELSE 3
                 END,
                 scheduled_at ASC
        LIMIT 50`,
    )
      .bind(nowIsoStr, ...appointmentScopeBinds)
      .all<JobRow>();
    // Defensa en profundidad: D1 no devuelve filas nulas, pero una fila
    // null/corrupta (sin id utilizable) no debe tronar dedupeJobs —
    // que corre fuera del try por job — ni tumbar el resto del lote.
    jobs = (results ?? []).filter(
      (job): job is JobRow =>
        Boolean(job) &&
        typeof job === 'object' &&
        typeof job.id === 'string' &&
        job.id.length > 0,
    );
  } catch (err) {
    console.error(`[notifications] no se pudieron leer jobs (${safeErrorName(err)}).`);
    return summary;
  }

  // Reintento con backoff respetando job.max_attempts (también si es
  // mayor que el default: antes un tope fijo de templates lo ignoraba
  // y el backoff de 120 min era inalcanzable) o failed honesto.
  const retryOrFail = async (
    job: JobRow,
    detail: string,
    provider: string,
    logJob: JobRow = job,
  ): Promise<void> => {
    const attempts = job.attempts + 1;
    await writeLog(env, logJob, 'failed', provider, detail);
    if (attempts < (job.max_attempts || MAX_ATTEMPTS)) {
      summary.retried++;
      await finishJob(env, job, 'pending', {
        attempts,
        scheduledAt: nextRetryAt(now, attempts).toISOString(),
        lastError: detail,
      });
    } else {
      // DLQ visible: failed terminal con prefijo dead_letter en
      // last_error (el panel lo muestra como fallo definitivo sin
      // reintentos) y conteo propio en el resumen del cron.
      summary.failed++;
      summary.deadLetter++;
      await finishJob(env, job, 'failed', {
        attempts,
        lastError: `dead_letter: intentos agotados (${attempts}/${job.max_attempts || MAX_ATTEMPTS}); no se reintentará. Último error: ${detail}`,
      });
    }
  };

  // Aplica revalidateJob y cierra el job si bloquea/reintenta.
  // proceed=false = ya quedó cerrado/reprogramado, no enviar.
  const applyRevalidation = async (
    job: JobRow,
    payload: Record<string, unknown>,
  ): Promise<{ proceed: boolean; state: AppointmentState | null }> => {
    const check = await revalidateJob(env, job, payload, now);
    if (check.kind === 'retry') {
      await retryOrFail(job, check.detail, 'none');
      return { proceed: false, state: null };
    }
    if (check.kind === 'blocked') {
      summary.cancelled++;
      if (check.staleReminder) summary.staleReminder++;
      await writeLog(env, job, 'skipped', 'none', check.reason);
      await finishJob(env, job, 'cancelled', { lastError: check.reason });
      return { proceed: false, state: null };
    }
    refreshRecipient(job, check.state, check.waitlist);
    return { proceed: true, state: check.state };
  };

  // Correo sin destinatario válido tras refrescar de la ficha: se
  // cancela terminal, no se queman reintentos contra Resend ni se
  // manda al correo viejo guardado en el job.
  const cancelInvalidEmailRecipient = async (job: JobRow): Promise<boolean> => {
    if (job.channel !== 'email' || EMAIL_RECIPIENT_RE.test(job.recipient)) {
      return false;
    }
    const detail =
      'Sin correo válido en la ficha de la paciente; no se envió al destinatario guardado en el aviso.';
    summary.cancelled++;
    await writeLog(env, job, 'skipped', 'none', detail);
    await finishJob(env, job, 'cancelled', { lastError: detail });
    return true;
  };

  const { kept, duplicates } = dedupeJobs(jobs);
  for (const dup of duplicates) {
    summary.duplicates++;
    await finishJob(env, dup, 'cancelled', {
      lastError: 'Duplicado por idempotency_key en el mismo lote; no se envió.',
      expectedStatus: 'pending',
    });
  }

  for (const job of kept) {
    // Claim atómico: solo un proceso lo toma.
    const claim = await env.DB.prepare(
      `UPDATE notification_jobs SET status = 'processing', locked_at = ?, updated_at = ?
        WHERE id = ? AND status = 'pending' AND scheduled_at <= ?`,
    )
      .bind(nowIsoStr, nowIsoStr, job.id, nowIsoStr)
      .run()
      .catch(() => null);
    if (!claim || (claim.meta.changes ?? 0) === 0) continue;
    job.locked_at = nowIsoStr; // guarda de finishJob contra procesos tardíos
    summary.processed++;
    // Fila corrupta: attempts/max_attempts/recipient no utilizables se
    // normalizan tras el claim para que retryOrFail/finishJob no
    // escriban NaN ni truenen y tumben el resto del lote.
    job.attempts =
      Number.isFinite(job.attempts) && job.attempts > 0
        ? Math.floor(job.attempts)
        : 0;
    job.max_attempts =
      Number.isFinite(job.max_attempts) && job.max_attempts > 0
        ? Math.min(10, Math.floor(job.max_attempts))
        : MAX_ATTEMPTS;
    if (typeof job.recipient !== 'string') job.recipient = '';

    // Try/catch por job: uno veneno (zona inválida, plantilla/DB que
    // truena) se reintenta/falla solo y no tumba el resto del lote ni
    // queda en 'processing' hasta la limpieza de claims atorados.
    try {
    // Canal desconocido/WhatsApp en una fila (el CHECK del esquema y
    // enqueue ya lo impiden; defensa en profundidad): se cancela sin
    // enviar y sin caer a Messenger con el teléfono como PSID. La
    // automatización es solo Messenger + correo; el teléfono del
    // consultorio es contacto visible, no canal. Sin writeLog: el
    // CHECK de notification_logs también exige email/messenger.
    if (job.channel !== 'email' && job.channel !== 'messenger') {
      summary.cancelled++;
      await finishJob(env, job, 'cancelled', {
        lastError:
          'Canal de notificación no soportado (solo email/messenger; WhatsApp no es canal de automatización); no se envió.',
      });
      continue;
    }
    // Anti-duplicado tras crash: si un intento anterior ya envió y dejó
    // log 'sent' pero murió antes de cerrar el job (claim liberado a
    // los 30 min), no se reenvía. En correo la Idempotency-Key ya
    // cubría; Messenger no tiene idempotencia del proveedor. Si no se
    // puede verificar, se reintenta en vez de arriesgar un duplicado.
    let priorSent: { id: string } | null;
    try {
      priorSent = await env.DB.prepare(
        `SELECT id FROM notification_logs
          WHERE job_id = ? AND status = 'sent' LIMIT 1`,
      )
        .bind(job.id)
        .first<{ id: string }>();
    } catch (err) {
      await retryOrFail(
        job,
        `No se pudo verificar si el aviso ya se había enviado (${safeErrorName(err)}); no se reenvió.`,
        'none',
      );
      continue;
    }
    if (priorSent) {
      summary.sent++;
      await finishJob(env, job, 'sent', {
        attempts: job.attempts + 1,
        sentAt: nowIso(),
        lastError:
          'Ya constaba enviado en notification_logs; no se reenvió (anti-duplicado).',
      });
      continue;
    }
    if (job.attempts >= job.max_attempts) {
      // Pending con intentos ya agotados (max_attempts bajado, fila
      // corrupta, liberación manual): enviar sería un intento extra
      // fuera del tope. Failed honesto sin tocar al proveedor.
      const detail =
        'dead_letter: intentos agotados antes de enviar; no se hizo un intento extra ni se reintentará.';
      summary.failed++;
      summary.deadLetter++;
      await writeLog(env, job, 'failed', 'none', detail);
      await finishJob(env, job, 'failed', {
        attempts: job.attempts,
        lastError: detail,
      });
      continue;
    }
    const payload = parseJson(job.payload_json);

    // 3) Revalidación de estado de la cita (N-09) tras el claim; se
    //    repite justo antes de enviar (paso 3b). Destinatario también
    //    se refresca desde la ficha en cada pasada.
    const initialCheck = await applyRevalidation(job, payload);
    if (!initialCheck.proceed) continue;
    // Recordatorios nunca de noche: jobs viejos de 24 h antes,
    // reintentos o backlog que caigan 21:00–08:00 local se mueven a
    // las 9:00 a. m. (la mañana del día de la cita si era la noche
    // anterior), sin gastar intento. Confirmación/cancelación
    // transaccionales no se mueven: la paciente las espera al momento.
    if (
      job.template_key === 'appointment_reminder' ||
      payload.kind === 'reminder_24h' ||
      payload.kind === 'reminder_2h'
    ) {
      const tz =
        typeof payload.timezone === 'string' && payload.timezone.trim()
          ? payload.timezone.trim()
          : tenantTimezone(env);
      const startsMs = initialCheck.state?.starts_at
        ? new Date(initialCheck.state.starts_at).getTime()
        : typeof payload.startsAt === 'string'
          ? new Date(payload.startsAt).getTime()
          : null;
      const deferTo = reminderQuietHoursDeferral(now, tz, startsMs);
      if (deferTo) {
        summary.deferredQuietHours++;
        await finishJob(env, job, 'pending', {
          attempts: job.attempts,
          scheduledAt: deferTo.toISOString(),
          lastError:
            'Recordatorio movido a las 9:00 a. m. local: no se envían recordatorios de noche.',
        });
        continue;
      }
      // Si era de noche y moverlo ya no sirve (<15 min para la cita),
      // la frescura de revalidateJob ya lo habría suprimido; si aun
      // así sigue vivo (cita muy noche), no se manda de madrugada.
      const localMinutes = (() => {
        try {
          const p = utcToZonedParts(now, tz);
          return p.hour * 60 + p.minute;
        } catch {
          return 12 * 60;
        }
      })();
      if (localMinutes >= 21 * 60 || localMinutes < 8 * 60) {
        const reason =
          'Recordatorio en horario nocturno y moverlo a las 9:00 a. m. ya no servía para esta cita; no se envió de noche.';
        summary.cancelled++;
        summary.staleReminder++;
        await writeLog(env, job, 'skipped', 'none', reason);
        await finishJob(env, job, 'cancelled', { lastError: reason });
        continue;
      }
    }
    if (await cancelInvalidEmailRecipient(job)) continue;
    if (
      job.channel === 'messenger' &&
      payload.messengerPsidPending === true &&
      isValidMessengerPsid(job.recipient)
    ) {
      // El recipient ya fue corregido a un PSID real (p. ej. al vincular
      // la paciente que reservó vía IA) pero el flag quedó vivo en el
      // payload: sin limpiarlo, el job moría skipped_window terminal
      // aunque ya hubiera destinatario. Se limpia en memoria y en DB;
      // si el recipient sigue siendo el teléfono de referencia o vacío,
      // el flag se respeta y no se inventa destino (abajo).
      delete payload.messengerPsidPending;
      await env.DB.prepare(
        `UPDATE notification_jobs
            SET payload_json = json_remove(payload_json, '$.messengerPsidPending'),
                updated_at = ?
          WHERE id = ? AND status = 'processing'`,
      )
        .bind(nowIso(), job.id)
        .run()
        .catch(() => undefined);
    }
    const template = await loadTemplate(env, job);
    if (template === 'inactive') {
      const detail = `Plantilla '${safeTemplateKey(job.template_key)}' desactivada para canal ${job.channel}; no se envió.`;
      summary.cancelled++;
      await writeLog(env, job, 'skipped', 'none', detail);
      await finishJob(env, job, 'cancelled', { lastError: detail });
      continue;
    }
    if (!template || !template.body.trim()) {
      const detail = !template
        ? `Sin plantilla '${safeTemplateKey(job.template_key)}' para canal ${job.channel}.`
        : `Plantilla '${safeTemplateKey(job.template_key)}' con cuerpo vacío; no se envió.`;
      summary.failed++;
      await writeLog(env, job, 'failed', 'none', detail);
      await finishJob(env, job, 'failed', {
        attempts: job.attempts + 1,
        lastError: detail,
      });
      continue;
    }
    const vars = await buildVars(env, job, payload);
    const renderedBody = renderTemplate(template.body, vars);
    const renderedSubject = renderTemplate(
      template.subject || 'Aviso de su cita',
      vars,
    );
    // El asunto solo existe en correo: una variable faltante en el
    // subject de una plantilla Messenger no debe matar un aviso cuyo
    // cuerpo está completo (el fallback a correo valida su asunto).
    const isConfirmation =
      job.template_key === 'appointment_confirmation' ||
      job.template_key === 'appointment_rescheduled' ||
      job.template_key === 'appointment_reminder';
    const isWaitlistAvailable =
      job.template_key === 'waitlist_available';
    const missing = [
      ...new Set([
        ...renderedBody.missing,
        ...(job.channel === 'email' ? renderedSubject.missing : []),
        // La confirmación determinista exige fecha/hora/folio reales
        // aunque la plantilla guardada no los referencie: sin ellos no
        // sale una confirmación incompleta.
        ...(isConfirmation
          ? (['date', 'time', 'code'] as const).filter((k) => !vars[k])
          : []),
        // Igual el aviso de espacio liberado: sin fecha/hora/enlace
        // reales no sale un «se liberó algo» inútil.
        ...(isWaitlistAvailable
          ? (['date', 'time', 'booking_url'] as const).filter(
              (k) => !vars[k],
            )
          : []),
      ]),
    ];
    if (missing.length > 0 || !renderedBody.text) {
      // No sale un aviso en blanco ("Hola , su cita el a las"): failed
      // con nombres de variable, nunca valores.
      const detail = missing.length
        ? `Faltan variables de plantilla (${missing.join(', ')}); no se envió un aviso incompleto.`
        : 'La plantilla renderizó un cuerpo vacío; no se envió.';
      summary.failed++;
      await writeLog(env, job, 'failed', 'none', detail);
      await finishJob(env, job, 'failed', {
        attempts: job.attempts + 1,
        lastError: detail,
      });
      continue;
    }
    // Confirmación/reagendado deterministas (Punto 3): el cuerpo lo
    // arma el servidor con datos reales (paciente, servicio, doctora,
    // fecha, hora, dirección, folio, correo enmascarado y requisitos
    // exactos), en usted, aunque la plantilla en D1 sea vieja o traiga
    // otro orden. La plantilla ya validó variables (missing arriba) y
    // su asunto se respeta si viene en usted (loadTemplate). En
    // Messenger se avisa que también llega al correo; en el propio
    // correo esa línea sobra.
    const body = redactManageTokens(
      isConfirmation
        ? buildAppointmentConfirmation({
            patientName: vars.patient_name,
            serviceName: vars.service_name,
            doctorName: vars.doctor_name,
            date: vars.date,
            time: vars.time,
            code: vars.code,
            address: vars.clinic_address,
            clinicName: vars.clinic_name,
            emailMasked: vars.patient_email_masked,
            emailNote: job.channel === 'messenger',
            remindersNote: job.channel === 'email',
            rescheduled: job.template_key === 'appointment_rescheduled',
            reminder: job.template_key === 'appointment_reminder',
            reminderLabel: vars.reminder_label,
          })
        : isWaitlistAvailable
          ? buildWaitlistAvailable({
              patientName: vars.patient_name,
              serviceName: vars.service_name,
              doctorName: vars.doctor_name,
              date: vars.date,
              time: vars.time,
              address: vars.clinic_address,
              clinicName: vars.clinic_name,
              bookingUrl: vars.booking_url,
            })
          : renderedBody.text,
    );
    // Asunto en una línea: un nombre con saltos no rompe encabezados
    // ni quema reintentos contra la validación de Resend.
    const subject =
      redactManageTokens(renderedSubject.text)
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim() || 'Aviso de su cita';
    // 3b) Revalidación inmediata pre-envío: plantilla/variables ya se
    //     cargaron; si la cita se canceló, se revocó el consentimiento,
    //     cambió el canal/paciente o el destinatario de la ficha en ese
    //     intervalo, este aviso ya no sale (o sale al destino nuevo).
    const finalCheck = await applyRevalidation(job, payload);
    if (!finalCheck.proceed) continue;
    if (await cancelInvalidEmailRecipient(job)) continue;
    if (
      await messengerConfirmationAlreadyReplied(env, job, vars.code ?? '')
    ) {
      const detail =
        'Confirmación ya enviada en la respuesta inmediata de Messenger con el mismo folio; no se duplicó.';
      summary.duplicates++;
      await writeLog(env, job, 'skipped', 'none', detail);
      await finishJob(env, job, 'sent', {
        attempts: job.attempts + 1,
        sentAt: nowIso(),
        lastError: detail,
      });
      continue;
    }
    if (
      payload.messengerPsidPending === true &&
      isValidMessengerPsid(job.recipient)
    ) {
      // PSID vinculado durante la carga de plantilla: el flag ya no
      // debe matar el job como skipped_window (limpieza en memoria;
      // el job se cierra en esta pasada).
      delete payload.messengerPsidPending;
    }
    // Sin reply_to: clinics.email es solo contacto, no remitente ni
    // reply_to hoy (ver cabecera). No se pasa replyTo a Resend.
    // Enlace seguro: solo en el cuerpo del correo ya revalidado
    // (finalCheck: consentimiento/canal/destinatario vigentes) y solo
    // si Resend enviará de verdad; se activa tras el 'sent'. En
    // Messenger/demo/sin secreto fuerte queda el texto honesto.
    let manageLinkStale = false;
    let result: SendResult;
    if (job.channel === 'email') {
      const manageLink = await prepareEmailManageLink(
        env,
        job,
        finalCheck.state,
        subject,
        body,
        now,
      );
      result = await sendEmail(env, {
        to: job.recipient,
        subject,
        text: manageLink?.body ?? body,
        idempotencyKey: jobIdempotencyKey(job),
      });
      if (result.status === 'sent' && manageLink) {
        try {
          manageLinkStale =
            (await activateEmailManageLink(env, job, manageLink)) === 'stale';
        } catch (err) {
          // El correo salió pero el enlace aún no se activó: reintentar
          // el job (misma Idempotency-Key y mismo enlace determinista,
          // Resend no duplica) en vez de marcar sent con enlace muerto.
          // Sin token ni cuerpo en el detail.
          await retryOrFail(
            job,
            `Correo enviado pero no se pudo activar el enlace seguro (${safeErrorName(err)}); se reintentará sin duplicar el correo.`,
            'resend',
          );
          continue;
        }
      }
    } else if (
      payload.messengerPsidPending === true ||
      !isValidMessengerPsid(job.recipient)
    ) {
      // Booking deja el teléfono como referencia cuando aún no hay PSID:
      // no se inventa destino ni se manda al teléfono como si fuera PSID.
      result = {
        status: 'skipped_window',
        provider: 'messenger',
        detail:
          'Sin PSID válido de Messenger del paciente todavía; no se envió (no se inventa destinatario).',
      };
    } else {
      let last: string | null;
      try {
        last = await lastInboundAt(env, job.tenant_id, job.recipient);
      } catch (err) {
        // Ventana desconocida por error de DB no es skipped_window:
        // no se desvía a correo ni se manda a ciegas; se reintenta.
        await retryOrFail(
          job,
          `No se pudo verificar la ventana de 24 h de Messenger (${safeErrorName(err)}); no se envió.`,
          'meta_messenger',
        );
        continue;
      }
      // Selector por tenant (legado Zapier/Meta sin settings; Zernio
      // activo = solo Zernio, sin fallback silencioso a otro puente).
      const provider = await loadMessengerProvider(env, job.tenant_id, job.recipient);
      result = await sendMessengerViaTransport(env, {
        tenantId: job.tenant_id,
        transport: provider.active,
        psid: job.recipient,
        text: body,
        pageId: metaPageId(env),
        messageId: job.id,
        idempotencyKey: job.id,
        lastInboundAt: last,
        now,
      });
    }

    // 4) Fallback a correo (N-10): Messenger imposible (fuera de la
    //    ventana de 24 h o sin PSID válido) no tiene por qué matar el
    //    aviso si la paciente dejó correo y consentimiento de avisos.
    //    emailFallbackRecipient es fail-closed (correo en ficha,
    //    consentimiento positivo sin revocación, sin job correo
    //    hermano que duplique, cita revalidada). skipped_window y
    //    unknown_maybe_sent (timeout ambiguo: pudo llegar, no se
    //    reintenta Messenger) comparten este rescate; un fallo
    //    transitorio definitivo de Graph/Zapier (HTTP de rechazo) se
    //    reintenta por Messenger y un test_logged es falta de
    //    configuración, no ventana. El resultado/log pasa a ser el del
    //    correo (canal/recipient reales del intento), con clave de
    //    idempotencia derivada y estable entre reintentos del job.
    //    Métricas: skippedWindow/unknownMaybeSent cuentan el evento
    //    aunque el rescate a correo salve el aviso.
    if (result.status === 'skipped_window') summary.skippedWindow++;
    const messengerUnknown =
      result.status === 'unknown_maybe_sent' && job.channel === 'messenger';
    if (messengerUnknown) summary.unknownMaybeSent++;
    const messengerProvider =
      result.provider === 'zapier' ? 'zapier' : result.provider === 'zernio' ? 'zernio' : 'meta_messenger';
    let effectiveJob = job;
    // Cierre terminal de un unknown sin rescate: failed visible, sin
    // reintento (reintentar el job reenviaría Messenger a ciegas).
    const closeUnknownTerminal = async (
      detail: string,
      logJob: JobRow = job,
      provider: string = messengerProvider,
    ): Promise<void> => {
      summary.failed++;
      await writeLog(env, logJob, 'failed', provider, detail);
      await finishJob(env, job, 'failed', {
        attempts: job.attempts + 1,
        lastError: detail.startsWith('unknown_maybe_sent')
          ? detail
          : `unknown_maybe_sent: ${detail}`,
      });
    };
    if (
      (result.status === 'skipped_window' || messengerUnknown) &&
      job.channel === 'messenger'
    ) {
      const fallback = await emailFallbackRecipient(env, job, now);
      if (fallback.verifyError) {
        if (messengerUnknown) {
          // No se pudo verificar el rescate y reintentar el job
          // reenviaría Messenger a ciegas: terminal visible.
          await closeUnknownTerminal(
            `${result.detail} Tampoco se pudo verificar el fallback a correo; queda para seguimiento humano, sin reintento.`,
          );
        } else {
          // No se pudo verificar consentimiento/duplicado/cita por un
          // fallo de DB: reintentar el job (Messenger seguirá fuera de
          // ventana y el fallback se reevalúa) en vez de perder el
          // aviso como skipped terminal.
          await retryOrFail(
            job,
            'No se pudo verificar el fallback a correo; no se envió y se reintentará.',
            'meta_messenger',
          );
        }
        continue;
      }
      const fallbackEmail = fallback.email;
      const loadedEmailTemplate = fallbackEmail
        ? await loadTemplate(env, job, 'email')
        : null;
      // Plantilla de correo desactivada o incompleta: no hay fallback
      // (no se usa la de Messenger para saltarse el apagado).
      const emailTemplate =
        loadedEmailTemplate === 'inactive'
          ? null
          : (loadedEmailTemplate ?? template);
      const renderedEmailBody = emailTemplate
        ? renderTemplate(emailTemplate.body, vars)
        : null;
      const renderedEmailSubject = emailTemplate
        ? renderTemplate(emailTemplate.subject || 'Aviso de su cita', vars)
        : null;
      if (
        fallbackEmail &&
        emailTemplate &&
        renderedEmailBody &&
        renderedEmailSubject &&
        renderedEmailBody.text &&
        renderedEmailBody.missing.length === 0 &&
        renderedEmailSubject.missing.length === 0
      ) {
        // Revalidación inmediata pre-envío del fallback (como el 3b del
        // job primario): cargar la plantilla de correo tomó consultas y
        // una revocación de consentimiento, un cambio de cita/paciente
        // o un job correo hermano creado en el intervalo no debe
        // recibir este correo ni su enlace seguro.
        const recheck = await emailFallbackRecipient(env, job, now);
        if (recheck.verifyError) {
          if (messengerUnknown) {
            await closeUnknownTerminal(
              `${result.detail} Tampoco se pudo verificar el fallback a correo; queda para seguimiento humano, sin reintento.`,
            );
          } else {
            await retryOrFail(
              job,
              'No se pudo verificar el fallback a correo; no se envió y se reintentará.',
              'meta_messenger',
            );
          }
          continue;
        }
        // Lista de espera no trae AppointmentState ni enlace manage:
        // su recheck ya revalidó espera/consentimiento/espacio libre.
        if (recheck.email && (recheck.state || isWaitlistAvailable)) {
          summary.fallbackEmail++;
          const emailBody = redactManageTokens(
            isConfirmation
              ? buildAppointmentConfirmation({
                  patientName: vars.patient_name,
                  serviceName: vars.service_name,
                  doctorName: vars.doctor_name,
                  date: vars.date,
                  time: vars.time,
                  code: vars.code,
                  address: vars.clinic_address,
                  clinicName: vars.clinic_name,
                  emailMasked: vars.patient_email_masked,
                  remindersNote: true,
                  rescheduled:
                    job.template_key === 'appointment_rescheduled',
                  reminder: job.template_key === 'appointment_reminder',
                  reminderLabel: vars.reminder_label,
                })
              : isWaitlistAvailable
                ? buildWaitlistAvailable({
                    patientName: vars.patient_name,
                    serviceName: vars.service_name,
                    doctorName: vars.doctor_name,
                    date: vars.date,
                    time: vars.time,
                    address: vars.clinic_address,
                    clinicName: vars.clinic_name,
                    bookingUrl: vars.booking_url,
                  })
                : renderedEmailBody.text,
          );
          const emailSubject =
            redactManageTokens(renderedEmailSubject.text)
              .replace(/[\u0000-\u001f\u007f]+/g, ' ')
              .replace(/\s+/g, ' ')
              .trim() || 'Aviso de su cita';
          const manageLink = await prepareEmailManageLink(
            env,
            job,
            recheck.state ?? null,
            emailSubject,
            emailBody,
            now,
          );
          const emailResult = await sendEmail(env, {
            to: recheck.email,
            subject: emailSubject,
            text: manageLink?.body ?? emailBody,
            // Tampoco en fallback: sin reply_to de contacto.
            idempotencyKey: `${jobIdempotencyKey(job)}:fallback-email`,
          });
          effectiveJob = { ...job, channel: 'email', recipient: recheck.email };
          if (emailResult.status === 'sent' && manageLink) {
            try {
              manageLinkStale =
                (await activateEmailManageLink(env, job, manageLink)) ===
                'stale';
            } catch (err) {
              if (messengerUnknown) {
                // El correo de rescate SÍ salió, pero reintentar el
                // job reenviaría Messenger a ciegas: terminal visible
                // (el enlace del comprobante sigue válido).
                await closeUnknownTerminal(
                  `${result.detail} Fallback a correo enviado, pero no se pudo activar el enlace seguro (${safeErrorName(err)}); no se reintenta el job para no duplicar Messenger.`,
                  effectiveJob,
                  'resend',
                );
              } else {
                await retryOrFail(
                  job,
                  `Correo enviado pero no se pudo activar el enlace seguro (${safeErrorName(err)}); se reintentará sin duplicar el correo.`,
                  'resend',
                  effectiveJob,
                );
              }
              continue;
            }
          }
          result = {
            ...emailResult,
            detail:
              `Messenger no disponible (${result.detail}) ` +
              `Fallback a correo: ${emailResult.detail}`,
          };
        }
      }
    }

    if (result.status === 'sent') {
      summary.sent++;
      // Zapier no es Meta: el log dice provider='zapier' y el job
      // conserva la nota accepted_by_zapier en last_error (visible en
      // Sistema); un 2xx del Catch Hook no confirma entrega final en
      // Messenger y no se presenta como envío confirmado por Meta.
      const acceptedByZapier = result.provider === 'zapier';
      const acceptedByZernio = result.provider === 'zernio';
      await writeLog(
        env, effectiveJob, 'sent',
        result.provider === 'resend'
          ? 'resend'
          : acceptedByZapier
            ? 'zapier'
            : acceptedByZernio
              ? 'zernio'
              : 'meta_messenger',
        result.detail, result.providerMessageId,
      );
      await finishJob(env, job, 'sent', {
        attempts: job.attempts + 1,
        sentAt: nowIso(),
        // Rastro del fallback en la fila del job (su channel sigue
        // siendo 'messenger') y, si la cita cambió entre el envío y la
        // activación, del enlace no activado (sin token: el del
        // comprobante sigue válido). Sin nada de eso, sent limpio.
        lastError:
          [
            acceptedByZapier
              ? 'accepted_by_zapier: aceptado por el Catch Hook de Zapier; entrega final en Messenger no confirmada.'
              : acceptedByZernio
                ? 'accepted_by_zernio: aceptado por Zernio; entrega final en Messenger no confirmada.'
                : null,
            effectiveJob.channel !== job.channel
              ? messengerUnknown
                ? 'unknown_maybe_sent: Messenger pudo recibir el aviso (sin respuesta del proveedor); no se reintentó por Messenger y se rescató por correo.'
                : 'Enviado por fallback a correo: Messenger fuera de la ventana de 24 h o sin PSID válido.'
              : null,
            manageLinkStale
              ? 'La cita cambió tras el envío; el enlace seguro del correo no se activó y sigue válido el del comprobante.'
              : null,
          ]
            .filter(Boolean)
            .join(' ') || null,
      });
    } else if (result.status === 'test_logged' || result.status === 'not_configured') {
      // Adaptador de prueba: registrado, NO enviado. Terminal, sin reintento.
      summary.testLogged++;
      await writeLog(env, effectiveJob, 'demo', 'demo', `test_logged: ${result.detail}`);
      await finishJob(env, job, 'failed', {
        attempts: job.attempts + 1,
        lastError: `test_logged: ${result.detail}`,
      });
    } else if (result.status === 'skipped_window') {
      summary.skipped++;
      await writeLog(env, job, 'skipped', messengerProvider, result.detail);
      await finishJob(env, job, 'failed', {
        attempts: job.attempts + 1,
        lastError: result.detail,
      });
    } else if (messengerUnknown) {
      // Unknown sin rescate a correo (o con rescate fallido): terminal
      // visible, NUNCA retryOrFail — reintentar el job reenviaría
      // Messenger a ciegas y duplicaría si sí llegó. El detail ya trae
      // el prefijo unknown_maybe_sent y, si hubo intento de correo, su
      // resultado.
      await closeUnknownTerminal(
        result.detail,
        effectiveJob,
        effectiveJob.channel === 'email' ? 'resend' : messengerProvider,
      );
    } else {
      await retryOrFail(
        job,
        result.detail,
        result.provider === 'resend'
          ? 'resend'
          : result.provider === 'zapier'
            ? 'zapier'
            : result.provider === 'zernio'
              ? 'zernio'
              : 'meta_messenger',
        effectiveJob,
      );
    }
    } catch (err) {
      // Solo nombre saneado: el error crudo puede traer PII/secretos.
      await retryOrFail(
        job,
        `Error inesperado procesando el aviso (${safeErrorName(err)}); no se confirmó envío.`,
        'none',
      );
    }
  }
  return summary;
}
