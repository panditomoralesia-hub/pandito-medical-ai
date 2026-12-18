/**
 * Plantillas de notificación y lógica pura de dedupe/reintentos.
 * Plantillas con variables {{variable}}; las de la tabla `templates`
 * (si existen) tienen prioridad sobre estos textos por defecto.
 */

import { patientNameForDisplay } from '../lib/patient-name';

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

/* ------------------------------------------------------------------ */
/* Usted siempre + confirmación determinista (Punto 3, 2026-12-15)     */
/* ------------------------------------------------------------------ */

/**
 * Requisitos exactos del estudio, un requisito por línea. Única fuente:
 * confirmación Messenger/correo, reagendado y KB dicen lo mismo, sin
 * que el modelo los reescriba ni omita alguno.
 */
export const STUDY_REQUIREMENTS_LINES: readonly string[] = [
  '🚫🩸 No venir menstruando',
  '🚫🧴 No lavado vaginal',
  '🚫💑 No relaciones sexuales 48 horas antes',
  '🚫💊 No crema ni óvulos vaginales',
];

export const STUDY_REQUIREMENTS_BLOCK = [
  '📌 Requisitos para su estudio, por favor:',
  ...STUDY_REQUIREMENTS_LINES,
].join('\n');

/** Privacidad invisible/simple: la liga va en la confirmación, sin
 * convertirla en un paso extra que trabe el agendado. */
export const PRIVACY_NOTICE_URL = 'https://recepcionmedica.com/privacidad';
export const PRIVACY_CONFIRMATION_LINE =
  `🔒 Sus datos son privados. Aviso: ${PRIVACY_NOTICE_URL}`;

/** Correo enmascarado para mostrar: `a***@dominio.mx`; inválido = ''. */
export function maskEmail(email: unknown): string {
  if (typeof email !== 'string') return '';
  const clean = email.trim().toLowerCase();
  const match = clean.match(/^([^@\s]{1,64})@([^@\s]+\.[^@\s]+)$/);
  if (!match) return '';
  const [, local, domain] = match;
  return `${local.charAt(0)}***@${domain}`;
}

const INFORMAL_TU_RE =
  /\b(tú|tu|tus|te|ti|contigo|puedes|quieres|necesitas|tienes|eres|estás|vienes|escríbenos|escribenos|respóndeme|respondeme|llámanos|llamanos|déjanos|dejanos|ayudarte|agendarte|confirmarte|recordarte|avisarte|escribirte|llamarte|saludarte|atenderte|orientarte|pasarte)\b/i;

/**
 * ¿El texto trae trato de tú claro? Para plantillas se revisa el texto
 * sin variables {{...}} ni URLs/correos: un valor insertado (nombre,
 * servicio) no debe tumbar la plantilla, y el copy fijo sí debe salir
 * en usted siempre. Una plantilla guardada en D1 con tú no se envía:
 * el procesador cae a la default en usted (notifications.ts).
 */
export function hasInformalTu(text: string): boolean {
  const stripped = String(text ?? '')
    .replace(/\{\{[^{}]*\}\}/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\S+@\S+/g, ' ');
  return INFORMAL_TU_RE.test(stripped);
}

export interface AppointmentConfirmationInput {
  patientName?: string | null;
  serviceName?: string | null;
  doctorName?: string | null;
  date?: string | null;
  time?: string | null;
  code?: string | null;
  /** Dirección completa; si falta, nombre del consultorio. */
  address?: string | null;
  clinicName?: string | null;
  /** Correo completo: solo se muestra enmascarado. */
  email?: string | null;
  /** Ya enmascarado (buildVars); manda sobre `email`. */
  emailMasked?: string | null;
  /** «también le llega a su correo» (Messenger, no en el propio correo). */
  emailNote?: boolean;
  /**
   * Nota honesta de recordatorios en el propio correo de
   * confirmación/reagendado: el correo es el canal garantizado;
   * Messenger solo puede recordar dentro de la ventana de 24 h desde
   * el último mensaje de la paciente, así que nunca se promete
   * recordatorio por Messenger sin esa condición.
   */
  remindersNote?: boolean;
  rescheduled?: boolean;
  reminder?: boolean;
  /**
   * Etiqueta del recordatorio: «de hoy» (mañana del mismo día),
   * «en 2 horas» (2 h antes), «de mañana» o «próxima». La deriva el
   * servidor (notifications.reminderLabel); aquí solo se acepta la
   * lista cerrada, cualquier otro texto cae al saludo genérico para
   * que un valor envenenado no entre al aviso.
   */
  reminderLabel?: string | null;
}

export const REMINDER_LABELS = [
  'de hoy',
  'en 2 horas',
  'de mañana',
  'próxima',
] as const;
export type ReminderLabel = (typeof REMINDER_LABELS)[number];

export function cleanReminderLabel(
  value: unknown,
): ReminderLabel | null {
  return typeof value === 'string' &&
    (REMINDER_LABELS as readonly string[]).includes(value.trim())
    ? (value.trim() as ReminderLabel)
    : null;
}

const cleanLine = (v: string | null | undefined): string =>
  String(v ?? '').replace(/\s+/g, ' ').trim();

/**
 * Confirmación de cita determinista, clara y ordenada con emojis:
 * paciente, servicio, doctora, fecha, hora, dirección, folio, correo
 * enmascarado (si se muestra) y requisitos exactos. La arma el
 * servidor con datos reales de la cita; el modelo no la redacta, así
 * nunca mezcla tú/usted ni omite un requisito. Campos vacíos se
 * omiten (el procesador bloquea antes si falta una variable clave).
 */
export function buildAppointmentConfirmation(
  input: AppointmentConfirmationInput,
): string {
  const patient = input.patientName?.trim()
    ? patientNameForDisplay(input.patientName)
    : '';
  const service = cleanLine(input.serviceName);
  const doctor = cleanLine(input.doctorName);
  const date = cleanLine(input.date);
  const time = cleanLine(input.time);
  const code = cleanLine(input.code);
  const address = cleanLine(input.address) || cleanLine(input.clinicName);
  const masked = cleanLine(input.emailMasked) || maskEmail(input.email);
  const reminderLabel = input.reminder
    ? cleanReminderLabel(input.reminderLabel)
    : null;
  const lines: string[] = [
    input.reminder
      ? reminderLabel
        ? `⏰ ¡Hola! Le recordamos su cita ${reminderLabel} 😊`
        : '⏰ ¡Hola! Le recordamos su cita 😊'
      : input.rescheduled
        ? '🔄 ¡Listo! Su cita quedó reagendada 😊'
        : '✅ ¡Listo! Su cita quedó reservada 😊',
    '',
  ];
  if (patient) lines.push(`👩 Paciente: ${patient}`);
  if (service) lines.push(`🩺 Servicio: ${service}`);
  if (doctor) lines.push(`👩‍⚕️ Doctora: ${doctor}`);
  if (date) lines.push(`📅 Fecha: ${date}`);
  if (time) lines.push(`🕐 Hora: ${time}`);
  if (address) lines.push(`📍 Dirección: ${address}`);
  if (code) lines.push(`🎟️ Folio: ${code}`);
  if (masked) lines.push(`📧 Correo: ${masked}`);
  lines.push('', STUDY_REQUIREMENTS_BLOCK, '');
  if (input.emailNote && masked) {
    // Texto honesto de canales: correo garantizado; Messenger solo si
    // la ventana de 24 h sigue abierta cuando toque recordar. En un
    // recordatorio por Messenger no se dice «su confirmación».
    lines.push(
      input.reminder
        ? '📩 Este recordatorio también le llega a su correo.'
        : '📩 Su confirmación y sus recordatorios le llegan a su correo.',
      '💬 Por Messenger solo podemos recordarle si nos escribió en las últimas 24 horas.',
      '',
    );
  } else if (input.remindersNote && !input.reminder) {
    lines.push(
      '📩 Sus recordatorios le llegarán por este correo; por Messenger solo si nos escribió en las últimas 24 horas.',
      '',
    );
  }
  if (!input.reminder) lines.push(PRIVACY_CONFIRMATION_LINE, '');
  lines.push(
    '💬 ¿Necesita cancelar o reagendar?',
    'Escríbanos por Messenger y le ayudamos 😊',
    '',
    '¡Le esperamos! 🌸',
  );
  return lines.join('\n');
}

export interface WaitlistAvailableInput {
  patientName?: string | null;
  serviceName?: string | null;
  doctorName?: string | null;
  date?: string | null;
  time?: string | null;
  address?: string | null;
  clinicName?: string | null;
  bookingUrl?: string | null;
}

/**
 * Aviso real de lista de espera, armado en servidor con el horario que
 * se liberó. No aparta el espacio: decir lo contrario crearía una cita
 * fantasma si otra paciente reserva primero. La plantilla guardada en
 * D1 puede ser vieja y no traer fecha/hora; por eso notifications usa
 * este cuerpo determinista (respetando plantilla desactivada), igual
 * que la confirmación.
 */
export function buildWaitlistAvailable(
  input: WaitlistAvailableInput,
): string {
  const patient = input.patientName?.trim()
    ? patientNameForDisplay(input.patientName)
    : '';
  const service = cleanLine(input.serviceName);
  const doctor = cleanLine(input.doctorName);
  const date = cleanLine(input.date);
  const time = cleanLine(input.time);
  const address = cleanLine(input.address) || cleanLine(input.clinicName);
  const bookingUrl = cleanLine(input.bookingUrl);
  const lines: string[] = [
    patient ? `🌸 ¡Hola, ${patient}!` : '🌸 ¡Hola!',
    'Se liberó un espacio 😊',
    '',
  ];
  if (service) lines.push(`🩺 Servicio: ${service}`);
  if (doctor) lines.push(`👩‍⚕️ Doctora: ${doctor}`);
  if (date) lines.push(`📅 Fecha: ${date}`);
  if (time) lines.push(`🕐 Hora: ${time}`);
  if (address) lines.push(`📍 Dirección: ${address}`);
  lines.push(
    '',
    '⚠️ El espacio no queda apartado: se confirma a quien complete primero su reserva.',
    '',
    '🔗 Agende aquí:',
    bookingUrl || 'el sitio web del consultorio',
    '',
    '💬 Si prefiere, respóndanos por Messenger y le ayudamos 😊',
  );
  return lines.join('\n');
}

/**
 * Textos por defecto en español MX. Variables alineadas con el seed
 * ({{code}}, {{date}}, {{time}}, {{doctor_name}}...); el procesador de
 * notificaciones también provee alias appointment_code/appointment_date/
 * appointment_time. Sin datos clínicos, solo administrativos.
 *
 * Copy honesto (REVIEW-NOTIFICATIONS N-05): confirmación,
 * recordatorio, cancelación y reagendado NO traen {{booking_url}}
 * (enlace largo innecesario; la paciente ya tiene cita o la canceló)
 * ni prometen gestionar con un enlace genérico. Solo lista de espera
 * conserva {{booking_url}}, porque ahí sí es la acción. En correo de
 * confirmación/recordatorio/reagendado, notifications PUEDE agregar al
 * final su propio enlace seguro de cancelar/reagendar (solo si la cita
 * sigue futura y cancelable en línea y el envío real procede); esa
 * línea agregada dice que el enlace del correo sustituye al del
 * comprobante, y al activarse el del comprobante deja de valer. Por
 * eso ningún default deriva al enlace del comprobante como si siguiera
 * vigente ni promete un enlace en este aviso: si notifications no lo
 * agrega (demo, sin envío real, cita no cancelable o canal Messenger),
 * esa promesa sería falsa. El cierre deriva a Messenger, verdadero en
 * ambos canales. Ningún default usa
 * {{manage_url}}: esa variable legada se resuelve a una frase sin URL
 * en el procesador y, si apareciera, notifications sustituiría esa
 * frase por la URL sin agregar la línea que avisa la sustitución.
 *
 * Tono cálido sin inventar políticas: nada de anticipación de llegada,
 * documentos, ayuno, plazos ni costos de cancelar/reagendar, porque eso
 * lo define cada consultorio. Solo variables administrativas que el
 * procesador siempre provee o respalda con texto genérico
 * (patient_name, service_name, doctor_name, clinic_name, date, time,
 * code; booking_url solo en lista de espera). clinic_address sí va:
 * buildVars la respalda siempre (dirección o nombre del consultorio),
 * así no bloquea por `missing`; clinic_phone/clinic_email no van.
 */
export const DEFAULT_TEMPLATES: Record<string, DefaultTemplate> = {
  // Usted siempre (Punto 3): ningún default trae tú/te. La confirmación
  // que sale por correo/Messenger la arma buildAppointmentConfirmation
  // en el procesador (misma forma + correo enmascarado si existe); esta
  // plantilla es el espejo visible en el panel y valida variables.
  appointment_confirmation: {
    subject: '✅ Su cita quedó reservada · {{code}}',
    body: [
      '✅ ¡Listo! Su cita quedó reservada 😊',
      '',
      '👩 Paciente: {{patient_name}}',
      '🩺 Servicio: {{service_name}}',
      '👩‍⚕️ Doctora: {{doctor_name}}',
      '📅 Fecha: {{date}}',
      '🕐 Hora: {{time}}',
      '📍 Dirección: {{clinic_address}}',
      '🎟️ Folio: {{code}}',
      '',
      STUDY_REQUIREMENTS_BLOCK,
      '',
      PRIVACY_CONFIRMATION_LINE,
      '',
      '💬 ¿Necesita cancelar o reagendar?',
      'Escríbanos por Messenger y le ayudamos 😊',
      '',
      '¡Le esperamos! 🌸',
    ].join('\n'),
  },
  appointment_reminder: {
    // {{reminder_label}} lo garantiza el procesador (de hoy / en 2
    // horas / de mañana / próxima, derivado en servidor del kind y
    // la fecha real; nunca del payload).
    subject: '⏰ Recordatorio de su cita {{reminder_label}} · {{code}}',
    body: [
      '⏰ ¡Hola, {{patient_name}}!',
      'Le recordamos su cita {{reminder_label}} 😊',
      '',
      '👩 Paciente: {{patient_name}}',
      '🩺 Servicio: {{service_name}}',
      '👩‍⚕️ Doctora: {{doctor_name}}',
      '📅 Fecha: {{date}}',
      '🕐 Hora: {{time}}',
      '📍 Dirección: {{clinic_address}}',
      '🎟️ Folio: {{code}}',
      '',
      STUDY_REQUIREMENTS_BLOCK,
      '',
      '💬 ¿Necesita cancelar o reagendar?',
      'Escríbanos por Messenger y le ayudamos 😊',
      '',
      '¡Le esperamos! 🌸',
    ].join('\n'),
  },
  appointment_cancelled: {
    subject: '❌ Su cita fue cancelada · {{code}}',
    body: [
      '❌ Hola, {{patient_name}}.',
      'Su cita fue cancelada.',
      '',
      '📅 Fecha: {{date}}',
      '🕐 Hora: {{time}}',
      '📍 Dirección: {{clinic_address}}',
      '🎟️ Folio: {{code}}',
      '',
      '💬 Cuando quiera agendar otra,',
      'escríbanos por Messenger 😊',
    ].join('\n'),
  },
  appointment_rescheduled: {
    subject: '🔄 Su cita cambió de horario · {{code}}',
    body: [
      '🔄 ¡Listo! Su cita quedó reagendada 😊',
      '',
      '👩 Paciente: {{patient_name}}',
      '🩺 Servicio: {{service_name}}',
      '👩‍⚕️ Doctora: {{doctor_name}}',
      '📅 Fecha: {{date}}',
      '🕐 Hora: {{time}}',
      '📍 Dirección: {{clinic_address}}',
      '🎟️ Folio: {{code}}',
      '',
      STUDY_REQUIREMENTS_BLOCK,
      '',
      PRIVACY_CONFIRMATION_LINE,
      '',
      '💬 ¿Necesita cancelar o reagendar?',
      'Escríbanos por Messenger y le ayudamos 😊',
      '',
      '¡Le esperamos! 🌸',
    ].join('\n'),
  },
  waitlist_available: {
    subject: '🌸 Se liberó un espacio — {{clinic_name}}',
    body: [
      '🌸 ¡Hola, {{patient_name}}!',
      'Se liberó un espacio 😊',
      '',
      '🩺 Servicio: {{service_name}}',
      '👩‍⚕️ Doctora: {{doctor_name}}',
      '📅 Fecha: {{date}}',
      '🕐 Hora: {{time}}',
      '📍 Dirección: {{clinic_address}}',
      '',
      '⚠️ El espacio no queda apartado: se confirma a quien complete primero su reserva.',
      '',
      '🔗 Agende aquí:',
      '{{booking_url}}',
      '',
      '💬 Si prefiere, respóndanos por Messenger y le ayudamos 😊',
    ].join('\n'),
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
/* Reintentos con backoff rápido (máx. 3 intentos por defecto)       */
/* ------------------------------------------------------------------ */

export const MAX_ATTEMPTS = 3;
// Rápido a propósito (2026-12-15): con el cron cada 5 min, un fallo
// transitorio reintenta en ~1 min (siguiente tick), luego ~5 y ~15;
// antes 5/30/120 con cron de 15 dejaba una confirmación hasta 2 h en
// cola. Intentos extra (job.max_attempts > 3) repiten el último tramo.
const BACKOFF_MINUTES = [1, 5, 15];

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
