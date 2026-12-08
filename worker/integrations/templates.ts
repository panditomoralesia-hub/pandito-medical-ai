/**
 * Plantillas de notificación y lógica pura de dedupe/reintentos.
 * Plantillas con variables {{variable}}; las de la tabla `templates`
 * (si existen) tienen prioridad sobre estos textos por defecto.
 */

export interface RenderResult {
  text: string;
  missing: string[];
}

const VAR_RE = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

export function renderTemplate(
  template: string,
  vars: Record<string, string | number | undefined | null>,
): RenderResult {
  const missing: string[] = [];
  // Placeholder malformado ({{patient-name}}, {{patient.name}}) o sin
  // cerrar también es faltante: antes quedaba literal en el aviso que
  // recibía la paciente y el procesador lo mandaba igual. Se escanea la
  // plantilla ANTES de sustituir: un {{...}} dentro de un valor
  // insertado (p. ej. un nombre) no se re-procesa ni cuenta aquí.
  const rest = template.replace(VAR_RE, '');
  for (const match of rest.matchAll(/\{\{([^{}]*)\}\}/g)) {
    const name = match[1].trim();
    missing.push(
      /^[A-Za-z0-9_.-]{1,64}$/.test(name) ? name : 'placeholder_inválido',
    );
  }
  if (/\{\{/.test(rest.replace(/\{\{[^{}]*\}\}/g, ''))) {
    missing.push('placeholder_inválido');
  }
  const text = template.replace(VAR_RE, (_m, key: string) => {
    // Solo variables reales (propias): sin esto, {{constructor}} o
    // {{toString}} heredaban de Object.prototype, no contaban como
    // faltantes y el aviso salía con el código de la función en vez
    // de fallar cerrado en el procesador.
    const v = Object.prototype.hasOwnProperty.call(vars, key)
      ? vars[key]
      : undefined;
    if (v === undefined || v === null || v === '') {
      // Nombre acotado: missing acaba en detail/logs, sin texto libre.
      missing.push(key.slice(0, 64));
      return '';
    }
    return String(v);
  });
  return { text: text.replace(/[ \t]{2,}/g, ' ').trim(), missing };
}

export interface DefaultTemplate {
  subject: string;
  body: string;
}

/**
 * Textos por defecto en español MX. Variables alineadas con el seed
 * ({{code}}, {{date}}, {{time}}, {{doctor_name}}...); el procesador de
 * notificaciones también provee alias appointment_code/appointment_date/
 * appointment_time. Sin datos clínicos, solo administrativos.
 *
 * Copy honesto (REVIEW-NOTIFICATIONS N-05): el enlace personal de
 * gestión no se persiste, así que ningún aviso por cron puede llevarlo;
 * {{booking_url}} es solo la página pública de reserva y NO cancela ni
 * reagenda esta cita. Por eso el texto deriva al enlace seguro que la
 * paciente recibió al reservar (comprobante web / chat) o, si lo
 * perdió, al consultorio con su folio. Nada de "Gestiona tu cita aquí"
 * apuntando al enlace genérico.
 */
export const DEFAULT_TEMPLATES: Record<string, DefaultTemplate> = {
  appointment_confirmation: {
    subject: 'Tu cita quedó reservada · {{code}}',
    body: 'Hola {{patient_name}}, tu cita de {{service_name}} con {{doctor_name}} quedó reservada para el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Guarda el enlace seguro que recibiste al reservar: con él puedes cancelar o reagendar. Si lo pierdes, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}}',
  },
  appointment_reminder: {
    subject: 'Recordatorio: tu cita es pronto · {{code}}',
    body: 'Hola {{patient_name}}, te recordamos tu cita de {{service_name}} el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Si necesitas cancelar o reagendar, usa el enlace seguro que recibiste al reservar; si lo perdiste, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}}',
  },
  appointment_cancelled: {
    subject: 'Tu cita fue cancelada · {{code}}',
    body: 'Hola {{patient_name}}, tu cita del {{date}} a las {{time}} (folio {{code}}) fue cancelada. Puedes agendar de nuevo aquí: {{booking_url}}',
  },
  appointment_rescheduled: {
    subject: 'Tu cita cambió de horario · {{code}}',
    body: 'Hola {{patient_name}}, tu cita de {{service_name}} ahora es el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Guarda el enlace seguro que recibiste al reservar: con él puedes cancelar o reagendar. Si lo pierdes, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}}',
  },
  waitlist_available: {
    subject: 'Se liberó un espacio — {{clinic_name}}',
    body: 'Hola {{patient_name}}, se liberó un espacio para {{service_name}} en {{clinic_name}}. Si te conviene, puedes agendar aquí: {{booking_url}}',
  },
};

/* ------------------------------------------------------------------ */
/* Dedupe e idempotencia (lógica pura)                                 */
/* ------------------------------------------------------------------ */

/** Clave determinista: mismo evento+cita+canal+momento => misma clave. */
export function buildDedupeKey(parts: (string | number | undefined | null)[]): string {
  return parts
    .map((p) => String(p ?? '').trim().toLowerCase().replace(/[^a-z0-9@._-]+/g, '-'))
    .filter(Boolean)
    .join(':');
}

/**
 * Clave de idempotencia para notification_jobs.idempotency_key (UNIQUE).
 * Semántica alineada con booking: tenant + cita + tipo/momento + canal +
 * instante programado completo (recordatorio 24 h y 2 h son jobs
 * distintos). Pasar tenantId siempre que se tenga; si falta, el segmento
 * 'sin-tenant' lo hace explícito y enqueueNotification namespacea la
 * clave almacenada por tenant de todos modos (N-03).
 */
export function notificationDedupeKey(input: {
  tenantId?: string;
  appointmentId?: string | null;
  type: string;
  channel: string;
  scheduledFor?: string | null;
}): string {
  return buildDedupeKey([
    input.tenantId?.trim() ? input.tenantId : 'sin-tenant',
    input.appointmentId ?? 'sin-cita',
    input.type,
    input.channel,
    input.scheduledFor ?? 'inmediata',
  ]);
}

export interface Dedupable {
  /** Columna real en DB (notification_jobs.idempotency_key). */
  idempotency_key?: string | null;
  dedupe_key?: string | null;
  dedupeKey?: string | null;
}

/**
 * Conserva el primero de cada clave; los sin clave siempre pasan.
 * Robusta ante filas corruptas aunque se le llame directo (la ruta real
 * del procesador ya filtra en notifications.ts las filas sin id string
 * utilizable, pero esta función pura no debe tronar por su cuenta):
 * - filas null/undefined/no-objeto se descartan (ni kept ni duplicates:
 *   mandarlas a cualquiera de las dos listas tronaría aguas abajo al
 *   leer job.id, p. ej. al cancelar el duplicado);
 * - la clave es la primera utilizable en orden de prioridad
 *   (idempotency_key > dedupe_key > dedupeKey): un valor corrupto
 *   (no-string o vacío) no bloquea el fallback ni crea colisiones
 *   falsas entre filas distintas.
 */
export function dedupeJobs<T extends Dedupable>(jobs: T[]): { kept: T[]; duplicates: T[] } {
  const seen = new Set<string>();
  const kept: T[] = [];
  const duplicates: T[] = [];
  if (!Array.isArray(jobs)) return { kept, duplicates };
  for (const job of jobs) {
    if (!job || typeof job !== 'object' || Array.isArray(job)) continue;
    const rawKey = [job.idempotency_key, job.dedupe_key, job.dedupeKey].find(
      (candidate): candidate is string =>
        typeof candidate === 'string' && candidate.trim().length > 0,
    );
    // Clave de solo espacios = sin clave (no colisiona con otras así) y
    // la comparación va recortada: ' clave-1 ' y 'clave-1' son el mismo
    // aviso aunque una fila vieja traiga espacios.
    const key = rawKey?.trim();
    if (key && seen.has(key)) {
      duplicates.push(job);
    } else {
      if (key) seen.add(key);
      kept.push(job);
    }
  }
  return { kept, duplicates };
}

/* ------------------------------------------------------------------ */
/* Reintentos con backoff (máx. 3 intentos)                            */
/* ------------------------------------------------------------------ */

export const MAX_ATTEMPTS = 3;
const BACKOFF_MINUTES = [5, 30, 120];

export function backoffMinutes(attempt: number): number {
  // NaN/Infinity (attempts corrupto en una fila) no debe dar undefined:
  // nextRetryAt saldría Invalid Date y su toISOString() tumbaría el
  // lote entero del procesador, no solo ese job.
  const safe = Number.isFinite(attempt) ? Math.floor(attempt) : 1;
  const idx = Math.min(Math.max(safe, 1), BACKOFF_MINUTES.length) - 1;
  return BACKOFF_MINUTES[idx];
}

export function nextRetryAt(from: Date, attempt: number): Date {
  const base =
    from instanceof Date && Number.isFinite(from.getTime())
      ? from.getTime()
      : Date.now();
  return new Date(base + backoffMinutes(attempt) * 60_000);
}

export function shouldRetry(attemptsSoFar: number): boolean {
  return attemptsSoFar < MAX_ATTEMPTS;
}
