/**
 * API pública — PANDITO MEDICAL AI (agente 3: reservas).
 * Se monta en /api/public (worker/index.ts, coordinador).
 *
 * Contrato:
 *   GET  /site?tenant=demo
 *        (+ availabilityDemo/googleMirrorConnected honestos según el
 *         espejo de Google del tenant —desconectado => demo true— para
 *         que el hero lo sepa antes de reservar; turnstileRequired:
 *         boolean honesto (ver Turnstile abajo) y, solo si la var
 *         pública TURNSTILE_SITE_KEY es utilizable,
 *         turnstileSiteKey:string, el secret jamás sale; y contacto
 *         visible phone/phoneUrl/whatsapp/whatsappUrl SOLO si settings.site
 *         público del tenant lo trae, validado, sin inventar: p. ej.
 *         phone "956 509 1964" => phoneUrl "tel:+19565091964" y
 *         whatsappUrl "https://wa.me/19565091964" si settings lo
 *         declara. También van normalizados en settings.site)
 *   GET  /availability?tenant=&serviceId=&clinicId=&doctorId=&date=
 *        (+ availabilityDemo/googleMirrorConnected honestos según el
 *         espejo de Google del tenant: desconectado => demo true;
 *         + closure: {reason:'vacation', returnDate:'2027-01-04',
 *         message} solo si el tenant es el de vacaciones y la fecha
 *         cae en el cierre 2026-12-24..2027-01-03, si no closure:null;
 *         los lugares no cambian: en vacaciones ya salían 0)
 *   POST /appointments
 *        (coverage?: 'red_medica'|'particular' opcional: se valida
 *         contra el enum —inválido = 400— y se guarda en la cita,
 *         columna coverage de la migración 0011; entra en la huella
 *         de idempotencia y sale en appointment.coverage de la
 *         respuesta, null si no viene. El tipo de visita
 *         (recurrente/primera vez) ya no se pide ni se acepta por
 *         esta vía desde 2026-12-19: la columna visit_type de 0011
 *         queda en la base, siempre NULL en citas web.)
 *        (Idempotency-Key opcional, header o body idempotencyKey,
 *         16-128 caracteres seguros: reintento idéntico devuelve la
 *         cita original 200 {idempotentReplay:true} sin duplicar y
 *         sin manageUrl —el token no se reemite, manda el folio—;
 *         misma clave con datos distintos 409 idempotency_conflict.
 *         El reintento necesita Turnstile fresco si está activo.
 *         Lee settings.automations del tenant —misma semántica que
 *         admin/DeepSeek: confirmación/recordatorios apagados o
 *         fuera de canal no nacen como jobs, vía el filtro pre-batch
 *         de booking— y en creación fresca (nunca en replay)
 *         despacha de inmediato los jobs vencidos de la cita con
 *         processDueNotificationJobs acotado, vía waitUntil, sin
 *         bloquear ni romper el 201; el cron sigue de red.)
 *   GET  /manage/:token
 *        (+ availabilityDemo/googleMirrorConnected del tenant de la
 *         cita, businessHours[] de la clínica y site{address,city,
 *         email[,phone,phoneUrl,whatsapp,whatsappUrl]} del tenant —contacto
 *         solo si settings.site público lo trae—; sin hash del token
 *         ni notas. Los flags/contacto también van en la raíz)
 *   POST /manage/:token/cancel
 *   POST /manage/:token/reschedule {startAt}
 *        (mismo patrón que la creación: snapshot de
 *         settings.automations del tenant DE LA CITA leído justo
 *         antes de mutar y filtro pre-batch a booking —cancelación
 *         y reagendado son transaccionales sin interruptor, pero
 *         los recordatorios del reagendado apagados o fuera de
 *         canal no nacen como jobs— y despacho inmediato acotado a
 *         la cita vía waitUntil tras la mutación exitosa, sin
 *         bloquear ni romper la respuesta; el cron sigue de red.
 *         Reagendar al mismo horario es no-op idempotente de
 *         booking: no nacen jobs y no se re-despacha. El token solo
 *         se usa hasheado para resolver tenant/cita; nunca va en
 *         payload de jobs ni en logs)
 *   POST /waitlist
 * Errores siempre {error, code} en español. WhatsApp es SOLO enlace
 * de contacto visible (wa.me) si settings lo declara: la
 * automatización y los avisos siguen solo por correo/Messenger, sin
 * canal WhatsApp (notifyChannel jamás acepta 'whatsapp'). El
 * teléfono/correo de clinics[] y clinic (manage) también salen
 * validados o null, nunca crudos.
 *
 * Manage token (REVIEW-3 #2): el enlace personal /manage/<token> se
 * entrega SOLO en la respuesta 201 de POST /appointments (comprobante
 * web, en memoria). Nunca se persiste en notification_jobs.payload:
 * los avisos por cron llevan folio + URL genérica de reserva, porque
 * en DB solo vive el hash del token. La paciente debe guardar su
 * enlace del comprobante.
 *
 * Tenant por hostname (worker/lib/tenant-host.ts, hostname de la URL
 * de la petición, nunca X-Forwarded-Host): en
 * <slug>.recepcionmedica.com el slug del host MANDA en /site,
 * /availability, /appointments y /waitlist —el tenant explícito
 * (?tenant=/tenantSlug) se ignora, así el front actual, que por
 * defecto pide tenant=demo, sirve el consultorio del subdominio y
 * nadie reserva ni lee otro consultorio editando el parámetro—. El
 * slug del host es solo candidato: requireTenant/booking lo validan
 * contra la D1 (404 si no existe o está suspendido). En host demo
 * (*.workers.dev/localhost) el slug demo es solo el default si no
 * viene tenant explícito: la demo sigue tal cual, incluido
 * ?tenant=<otro> para previsualizar. En el resto de hosts (marca,
 * app, citas, ajenos) no hay tenant por host y se exige el explícito
 * como hasta ahora. Manage no cambia: manda el token y su cita.
 *
 * Turnstile (worker/auth/demo-guard.ts, decisión canónica
 * isTurnstileRequired/getTurnstileBlocker): fuera de un despliegue
 * demo explícito es obligatorio SIEMPRE; sin llaves utilizables
 * (secret + site key) la reserva y la waitlist se rechazan
 * fail-closed con 503 turnstile_not_configured/misconfigured, nunca
 * se omite la verificación en silencio. En demo explícito sin llaves
 * se omite a propósito para que la demo funcione; en demo con ambas
 * llaves se verifica el token contra Cloudflare igual que fuera.
 * GET /site anuncia turnstileRequired con la misma regla honesta.
 */

import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { Env } from '../lib/types';
import { clientIp, safeErrorName, sha256hex } from '../lib/db';
import { checkLocalRateLimit, checkRateLimit } from '../lib/ratelimit';
import { resolveTenantHost } from '../lib/tenant-host';
import { validatePatientFullName } from '../lib/patient-name';
import { getTurnstileBlocker, isTurnstileRequired } from '../auth/demo-guard';
import {
  DEFAULT_TIMEZONE,
  getAvailability,
  getAvailabilityHonestyFlags,
  isValidDate,
} from '../booking/availability';
import {
  BookingError,
  addToWaitlist,
  cancelByManageToken,
  createAppointment,
  getBookingConfig,
  getManagedAppointment,
  requireTenant,
  rescheduleByManageToken,
  type BookingOptions,
  type TenantRow,
} from '../booking/appointments';
import { vacationClosureFor } from '../booking/vacation-closure';

export const publicRouter = new Hono<{ Bindings: Env }>();

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function fail(c: Context, error: unknown): Response {
  if (error instanceof BookingError) {
    return c.json({ error: error.message, code: error.code }, error.status as 400);
  }
  if (error instanceof z.ZodError) {
    const first = error.issues[0];
    return c.json(
      {
        error: first?.message ?? 'Datos inválidos.',
        code: 'validation_error',
        issues: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
      400,
    );
  }
  // Log sin PII ni token: solo el nombre seguro del error
  // (safeErrorName de lib/db: patrón de clase, si no
  // 'error_desconocido'). El mensaje/stack —y hasta un name
  // manipulado— de un fallo de D1 o fetch puede traer valores
  // ligados (correo, teléfono, /manage/<token>) y los logs no son
  // lugar para eso.
  console.error(`[public] error interno (${safeErrorName(error)})`);
  return c.json({ error: 'Error interno del servidor.', code: 'internal_error' }, 500);
}

async function bookingOptions(
  c: Context<{ Bindings: Env }>,
  notificationJobFilter?: BookingOptions['notificationJobFilter'],
): Promise<BookingOptions> {
  const ip = clientIp(c.req.raw);
  // Hono lanza al leer executionCtx si el runtime no lo inyectó
  // (pruebas, otros adapters): sin ctx el hook de Google va
  // fire-and-forget, pero la reserva no debe tronar 500 por eso.
  let ctx: ExecutionContext | undefined;
  try {
    // Hono y workers-types difieren en el tipo; en runtime es el mismo objeto.
    ctx = c.executionCtx as unknown as ExecutionContext;
  } catch {
    ctx = undefined;
  }
  return {
    env: c.env,
    ctx,
    ipHash: ip ? await sha256hex(ip) : null,
    userAgent: c.req.header('user-agent') ?? null,
    ...(notificationJobFilter ? { notificationJobFilter } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* settings.automations + despacho inmediato (criterio admin/DeepSeek) */
/* ------------------------------------------------------------------ */

/**
 * Alias por kind, en el mismo orden que automationRule en
 * worker/routes/admin.ts y automationAllowsNotification en
 * worker/integrations/deepseek.ts (solo lectura de esos frentes): si
 * conviven reminder24h y reminder_24h manda reminder24h, igual que
 * en admin/DeepSeek. Cancelación/reagendado no tienen alias: son
 * transaccionales sin interruptor, así que el filtro de manage los
 * deja pasar siempre (solo acota los recordatorios del reagendado).
 * Las claves extra del seed (demo/mode/email/whatsapp) no son kinds y no
 * frenan ningún aviso, igual que en admin/DeepSeek: p. ej.
 * automations.email.enabled=false del seed no apaga por sí solo los
 * jobs de correo; manda la regla de cada aviso.
 */
const AUTOMATION_ALIASES: Record<string, string[]> = {
  confirmation: ['confirmation', 'appointment_confirmation'],
  reminder_24h: ['reminder24h', 'reminder_24h', 'reminder-24h'],
  reminder_2h: ['reminder2h', 'reminder_2h', 'reminder-2h'],
  waitlist_available: ['waitlist_notify','waitlist_available','waitlist'],
};

function parseAutomationsSetting(saved: unknown): unknown {
  if (typeof saved !== 'string') return saved ?? null;
  try {
    return JSON.parse(saved) as unknown;
  } catch {
    // JSON corrupto guardado en D1: se devuelve el string crudo como
    // marca de setting explícito ilegible (mismo criterio que
    // DeepSeek); automationAllowsPublicNotification lo trata
    // fail-closed en vez de confundirlo con «sin setting» = todo
    // encendido.
    return saved;
  }
}

/**
 * Valor enabled/entry explícito (mismo criterio que DeepSeek):
 * ausente (undefined/null) = encendido por defecto, como siempre;
 * solo truthy reconocidos (true, 1, 'true'/'1'/'on'/'yes'/'si')
 * encienden. Cualquier otro valor presente ('false'/'False', 0/'0',
 * 'off', 'no', objetos, arreglos) apaga: un setting guardado a mano
 * o por un panel viejo no puede encender avisos que el consultorio
 * creyó apagados.
 */
function automationEnabledValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (value === true || value === 1) return true;
  if (typeof value === 'string') {
    return ['true', '1', 'on', 'yes', 'si', 'sí'].includes(
      value.trim().toLowerCase(),
    );
  }
  return false;
}

/**
 * ¿La regla de automations permite este aviso por este canal?
 * Criterio admin para el canal singular, fail-closed en la pública:
 * sin setting o sin clave = encendido sin restricción de canal (un
 * tenant que nunca abrió el panel no se queda sin avisos); pero un
 * setting explícito ilegible (JSON corrupto), una entrada no-objeto
 * o un enabled no reconocido apagan el aviso (automationEnabledValue,
 * mismo criterio que DeepSeek), nunca se leen como encendido.
 * channel 'both'/'email'/'messenger' (con espacios alrededor, como
 * el str() de admin) acota a ese canal; channels como arreglo de
 * solo 'email'/'messenger' acota igual (arreglo vacío = ningún
 * canal, y channels manda sobre un channel conocido si conviven).
 * Fail-closed ante cualquier canal desconocido en la regla, no solo
 * WhatsApp —que es solo contacto visible, nunca automatización—:
 * channel:'sms'/'whatsapp'/''/otro tipo, channels con algún elemento
 * desconocido aunque también traiga email/messenger (p. ej.
 * ['email','sms']), channels que no es arreglo, o un channel
 * desconocido conviviendo con channels válido, dejan la regla sin
 * NINGÚN canal: nunca caen a «sin restricción» ni a la intersección
 * parcial. Sin campo channel/channels (o en null) sí rige sin
 * restricción, como en admin. Un canal de job que no sea
 * email/messenger tampoco pasa jamás.
 */
export function automationAllowsPublicNotification(
  saved: unknown,
  kind: string,
  channel: string,
): boolean {
  if (channel !== 'email' && channel !== 'messenger') return false;
  const aliases = AUTOMATION_ALIASES[kind];
  if (!aliases) return true;
  const parsed = parseAutomationsSetting(saved);
  // Setting explícito ilegible (JSON corrupto o string suelto): los
  // avisos opcionales se apagan; cancelación/reagendado ya salieron
  // arriba como transaccionales sin interruptor.
  if (typeof parsed === 'string') return false;
  let entry: unknown;
  if (Array.isArray(parsed)) {
    entry = parsed.find(
      (a) =>
        a &&
        typeof a === 'object' &&
        aliases.includes(
          typeof (a as Record<string, unknown>).key === 'string'
            ? ((a as Record<string, unknown>).key as string)
            : '',
        ),
    );
  } else if (parsed && typeof parsed === 'object') {
    for (const alias of aliases) {
      if (alias in (parsed as Record<string, unknown>)) {
        entry = (parsed as Record<string, unknown>)[alias];
        break;
      }
    }
  }
  if (entry === undefined || entry === null) return true;
  if (typeof entry !== 'object' || Array.isArray(entry)) {
    // Entrada explícita no-objeto (booleano, 'false', 0, 'off' o
    // basura de un panel viejo): solo un truthy reconocido enciende;
    // lo demás apaga, nunca se lee como «sin restricción».
    return automationEnabledValue(entry);
  }
  const e = entry as Record<string, unknown>;
  if (!automationEnabledValue(e.enabled)) return false;
  const channelValue = (v: unknown): string =>
    typeof v === 'string' ? v.trim() : '';
  const hasChannels = 'channels' in e && e.channels !== undefined && e.channels !== null;
  const hasChannel = 'channel' in e && e.channel !== undefined && e.channel !== null;
  let channels: Set<string> | null = null;
  if (hasChannels || hasChannel) {
    // Hay especificación de canal: parte de ningún canal y solo la
    // llenan valores conocidos sin ningún desconocido en la regla.
    let unknownChannel = false;
    let specified: Set<string> | null = null;
    if (hasChannels) {
      if (!Array.isArray(e.channels)) {
        unknownChannel = true;
      } else {
        specified = new Set();
        for (const ch of e.channels) {
          const value = channelValue(ch);
          if (value === 'email' || value === 'messenger') specified.add(value);
          else unknownChannel = true;
        }
      }
    }
    if (hasChannel) {
      const value = channelValue(e.channel);
      if (value === 'both') {
        // channels (arreglo) manda si convive con un channel conocido.
        if (!specified) specified = new Set(['email', 'messenger']);
      } else if (value === 'email' || value === 'messenger') {
        if (!specified) specified = new Set([value]);
      } else {
        unknownChannel = true;
      }
    }
    channels = unknownChannel ? new Set() : (specified ?? new Set());
  }
  return channels === null || channels.has(channel);
}

/**
 * Lee settings.automations del tenant (tenant-scoped, nunca de un
 * parámetro del cliente: el tenant se resolvió del slug al crear o
 * de la cita del enlace manage al cancelar/reagendar). Sin fila o
 * con error de D1 devuelve null = todo encendido, el mismo default
 * que admin (getSetting(...).catch(() => null)) y DeepSeek
 * (loadAutomations), para no dejar sin avisos a un tenant que nunca
 * abrió el panel ni romper la reserva/mutación por leer el setting.
 * Una fila presente con JSON ilegible NO es «sin setting»: viaja
 * como string crudo y el filtro la apaga fail-closed.
 */
async function loadAutomations(
  db: D1Database,
  tenantId: string,
): Promise<unknown> {
  try {
    const row = await db
      .prepare(
        "SELECT value FROM settings WHERE tenant_id = ? AND key = 'automations'",
      )
      .bind(tenantId)
      .first<{ value: string }>();
    return row ? parseAutomationsSetting(row.value) : null;
  } catch {
    return null;
  }
}

/**
 * Despacho inmediato tras el commit de una creación fresca o de una
 * mutación manage exitosa (la confirmación/cancelación/reagendado
 * no espera al cron de 5 min), igual que fireDueNotifications del
 * admin: processDueNotificationJobs acotado a la cita, vía
 * waitUntil, sin bloquear la respuesta. Pasa por el procesador
 * existente, así hereda sus guardas: demo explícito o señales
 * contradictorias = test_logged con cero salidas externas aunque
 * haya credenciales, y sin credenciales tampoco se finge envío.
 * Nunca se llama a un proveedor directo ni va el manage token en
 * ningún job/log. Un fallo del despacho no rompe la
 * reserva/mutación: queda logueado sin PII (safeErrorName) y el
 * cron de 5 min es la red de seguridad. Sin executionCtx (pruebas,
 * otros adapters) va fire-and-forget, como en admin.
 */
function fireDueNotifications(
  c: Context<{ Bindings: Env }>,
  appointmentId: string,
): void {
  const promise = (async () => {
    try {
      const mod = await import('../integrations/cron').catch(() => null);
      const fn = mod?.processDueNotificationJobs as
        | ((env: Env, opts: { appointmentId: string }) => Promise<unknown>)
        | undefined;
      if (typeof fn === 'function') await fn(c.env, { appointmentId });
    } catch (error) {
      console.error(
        `[public] despacho inmediato falló (${safeErrorName(error)}); el cron reintenta`,
      );
    }
  })();
  try {
    c.executionCtx.waitUntil(promise);
  } catch {
    void promise;
  }
}

interface ManageAppointmentRef {
  id: string;
  tenantId: string;
  startsAt: string;
}

/**
 * Pre-lectura mínima de la cita del enlace manage, SOLO para saber
 * de qué tenant leer el snapshot de automations, a qué cita acotar
 * el despacho tras cancelar (su respuesta no trae id) y si un
 * reagendado es no-op. El token se usa hasheado (SHA-256 hex, el
 * mismo hash que guarda booking en manage_token_hash) y ni el token
 * ni su hash salen de aquí ni se loguean. Booking sigue siendo la
 * autoridad: re-resuelve el token y lanza los errores canónicos
 * (404 enlace no válido, 410 vencido, 409 ya cancelada…), así que
 * si esta pre-lectura no encuentra la cita o D1 falla se devuelve
 * null y la mutación sigue como antes —sin filtro y, en
 * cancelación, sin despacho inmediato: el cron es la red—, el mismo
 * default "todo encendido" que si falla la lectura de automations.
 * En la práctica null = token inválido y booking responde 404 sin
 * crear jobs. Carrera residual: el snapshot se lee justo antes de
 * mutar, igual que al crear; un cambio de automations (o del
 * horario, para el no-op) entre la pre-lectura y el commit no se
 * refleja en esta operación, pero los jobs nacen filtrados con el
 * snapshot y el despacho/cron pasa por el procesador existente.
 */
async function resolveManageAppointment(
  db: D1Database,
  token: string,
): Promise<ManageAppointmentRef | null> {
  if (!token || token.length < 20) return null;
  try {
    const row = await db
      .prepare(
        'SELECT id, tenant_id, starts_at FROM appointments WHERE manage_token_hash = ?',
      )
      .bind(await sha256hex(token))
      .first<{ id: string; tenant_id: string; starts_at: string }>();
    return row
      ? { id: row.id, tenantId: row.tenant_id, startsAt: row.starts_at }
      : null;
  } catch {
    return null;
  }
}

/**
 * BookingOptions de una mutación manage con el filtro de
 * automations del tenant de la cita (snapshot leído justo antes de
 * mutar). Cancelación/reagendado son transaccionales sin
 * interruptor y el filtro los deja pasar siempre; los recordatorios
 * del reagendado apagados o fuera de canal —incluido cualquier
 * canal desconocido en la regla (channel:'sms'/'whatsapp',
 * channels con desconocidos o vacío) = ningún canal, fail-closed—
 * ni nacen 'pending' en el batch de booking. Sin ref
 * (pre-lectura fallida) va sin filtro, como antes de este cierre.
 */
async function manageMutationOptions(
  c: Context<{ Bindings: Env }>,
  ref: ManageAppointmentRef | null,
): Promise<BookingOptions> {
  if (!ref) return bookingOptions(c);
  const automations = await loadAutomations(c.env.DB, ref.tenantId);
  return bookingOptions(c, (job) =>
    automationAllowsPublicNotification(automations, job.kind, job.channel),
  );
}

/** Freno básico anti-abuso en endpoints públicos de escritura. */
async function rateLimitWrites(
  c: Context<{ Bindings: Env }>,
  bucket: string,
): Promise<Response | null> {
  const ip = clientIp(c.req.raw) || 'sin-ip';
  const result = await checkRateLimit(c.env.DB, `public-${bucket}:${ip}`, 30, 3600);
  if (result.allowed) return null;
  c.header('Retry-After', String(result.retryAfterSeconds));
  return c.json(
    { error: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.', code: 'rate_limited' },
    429,
  );
}

/**
 * Freno anti-abuso en lecturas públicas (ops): antes /site,
 * /availability y GET /manage/:token no tenían tope alguno.
 * - /site y /availability: límite local por isolate (sin escritura
 *   D1 por lectura; ver checkLocalRateLimit) generoso para navegación
 *   legítima tras NAT compartido, pero corta el hammering sostenido
 *   de una IP. Availability calcula slots, tope menor que site.
 * - GET /manage/:token: límite D1 compartido (como las escrituras),
 *   porque es la superficie de sondeo de tokens personales; 60/h por
 *   IP deja abrir el enlace muchas veces y frena la enumeración.
 * La IP va hasheada en la cubeta (ratelimit), nunca en claro ni en log.
 */
async function rateLimitReads(
  c: Context<{ Bindings: Env }>,
  bucket: 'site' | 'availability' | 'manage-read',
): Promise<Response | null> {
  const ip = clientIp(c.req.raw) || 'sin-ip';
  const result =
    bucket === 'manage-read'
      ? await checkRateLimit(c.env.DB, `public-${bucket}:${ip}`, 60, 3600)
      : await checkLocalRateLimit(
          `public-${bucket}:${ip}`,
          bucket === 'site' ? 300 : 120,
          60,
        );
  if (result.allowed) return null;
  c.header('Retry-After', String(result.retryAfterSeconds));
  return c.json(
    { error: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.', code: 'rate_limited' },
    429,
  );
}

/**
 * Turnstile fail-closed en escrituras públicas (reserva y waitlist),
 * con la decisión canónica de worker/auth/demo-guard.ts:
 * - Bloqueante (obligatorio sin llaves utilizables: fuera de demo
 *   explícito sin secret/site key, o alguna llave rota) => 503 con el
 *   código del bloqueante. Nunca se reserva ni se apunta a la
 *   waitlist sin verificación por falta de configuración.
 * - No obligatorio (solo demo explícito sin secret) => se omite
 *   deliberadamente para que la demo funcione sin llaves.
 * - Obligatorio con llaves => sin token 403 turnstile_required y el
 *   token se verifica contra Cloudflare (abajo).
 * Los helpers jamás devuelven valores de llaves, solo códigos; el
 * secret solo se lee aquí para siteverify y nunca sale en respuesta
 * ni en logs.
 */
async function verifyTurnstile(
  c: Context<{ Bindings: Env }>,
  token: string | undefined,
  expectedAction: 'booking' | 'waitlist',
): Promise<void> {
  const blocker = getTurnstileBlocker(c.env);
  if (blocker) {
    throw new BookingError(
      503,
      blocker,
      'La reserva en línea está pausada por una configuración de seguridad incompleta. Contáctanos directamente para agendar.',
    );
  }
  if (!isTurnstileRequired(c.env)) return;
  const rawSecret: unknown = c.env.TURNSTILE_SECRET_KEY;
  const secret = typeof rawSecret === 'string' ? rawSecret.trim() : '';
  if (!secret) {
    // Inalcanzable con la regla actual (obligatorio sin secret
    // utilizable ya es bloqueante arriba); si la regla cambiara, se
    // rechaza igual: jamás pasar sin verificar.
    throw new BookingError(
      503,
      'turnstile_misconfigured',
      'La reserva en línea está pausada por una configuración de seguridad incompleta. Contáctanos directamente para agendar.',
    );
  }
  if (!token) {
    throw new BookingError(403, 'turnstile_required', 'Completa la verificación de seguridad.');
  }
  const body = new FormData();
  body.append('secret', secret);
  body.append('response', token);
  const ip = clientIp(c.req.raw);
  if (ip) body.append('remoteip', ip);
  let success = false;
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body,
      // Sin timeout un siteverify colgado cuelga la reserva entera;
      // al vencer se responde turnstile_failed (reintentable), nunca
      // se deja pasar sin verificar.
      signal: AbortSignal.timeout(5000),
    });
    const data = (await res.json()) as {
      success?: boolean;
      hostname?: unknown;
      action?: unknown;
    };
    success = data.success === true;
    // Si siteverify trae hostname/action, deben ser los de ESTA
    // petición: un token acuñado en otro sitio (o para otra acción,
    // p. ej. waitlist reusado en reserva) no pasa aunque success=true.
    // Ausentes/vacíos no se inventan: compatibilidad con respuestas
    // que no los traen y con JS cacheado sin action en el widget.
    if (success && data.hostname !== undefined && data.hostname !== null && data.hostname !== '') {
      let requestHostname = '';
      try { requestHostname = new URL(c.req.url).hostname.toLowerCase(); } catch { /* sin hostname verificable: abajo falla */ }
      success = typeof data.hostname === 'string'
        && requestHostname !== ''
        && data.hostname.trim().toLowerCase() === requestHostname;
    }
    if (success && data.action !== undefined && data.action !== null && data.action !== '') {
      success = data.action === expectedAction;
    }
  } catch {
    success = false;
  }
  if (!success) {
    throw new BookingError(403, 'turnstile_failed', 'La verificación de seguridad falló. Inténtalo de nuevo.');
  }
}


/**
 * Turnstile para el front (GET /site): turnstileRequired honesto con
 * la misma regla que verifyTurnstile (isTurnstileRequired de
 * demo-guard: fuera de demo explícito siempre true, aunque falten
 * las llaves, para que el front pause la reserva en vez de prometer
 * una verificación imposible; en demo explícito solo si hay secret
 * utilizable). La site key es pública (var TURNSTILE_SITE_KEY) y
 * solo se expone si es utilizable (string sin blancos ni espacios
 * internos, mismo criterio que demo-guard); el secret jamás sale.
 * Env ilegible (getter que lanza): required true y sin site key,
 * nunca un 500 ni un required false de mentira.
 */
function turnstilePublicFields(env: Env): {
  turnstileRequired: boolean;
  turnstileSiteKey?: string;
} {
  let siteKey: string | undefined;
  try {
    const raw: unknown = env.TURNSTILE_SITE_KEY;
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (trimmed && !/[\s\u0000-\u001f\u007f]/.test(trimmed)) siteKey = trimmed;
    }
  } catch {
    siteKey = undefined;
  }
  return {
    turnstileRequired: isTurnstileRequired(env),
    ...(siteKey ? { turnstileSiteKey: siteKey } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Contacto visible (teléfono / WhatsApp) desde settings.site          */
/* ------------------------------------------------------------------ */

export interface PublicContactFields {
  /** Teléfono visible tal como lo declara settings (validado). */
  phone?: string;
  /** Enlace tel: normalizado, p. ej. tel:+19565091964. */
  phoneUrl?: string;
  /** Enlace wa.me normalizado, p. ej. https://wa.me/19565091964. */
  whatsappUrl?: string;
  /** Número WhatsApp visible, p. ej. "956 509 1964" (solo si se declara). */
  whatsapp?: string;
}

/**
 * Contacto confirmado de la Dra. Blanca: 956 509 1964 es de McAllen,
 * EE.UU. (confirmado por Pandito 2026-12-07): internacional +1, nunca
 * +52. Se reconoce también la forma +52 errónea ya guardada en
 * settings/D1 para corregirla al publicar, sin tocar el display.
 */
const CONFIRMED_PHONE_DIGITS = '9565091964';
const CONFIRMED_PHONE_INTL = '19565091964';

/**
 * Dígitos internacionales (sin '+') de un teléfono declarado:
 * el confirmado => +1 (ver arriba); otro 10 dígitos = México (+52);
 * 521+10 (formato viejo) => 52+10; 11–15 dígitos se asumen con código
 * de país. null si no es un teléfono plausible (letras, vacío,
 * longitud fuera de rango): un valor así en settings NO se publica
 * ni se "arregla" inventando.
 */
function phoneDigits(raw: unknown): { display: string; intl: string } | null {
  if (typeof raw !== 'string') return null;
  const display = raw.trim();
  // Solo dígitos y separadores telefónicos; cualquier letra invalida.
  if (!display || !/^\+?[\d\s().-]+$/.test(display)) return null;
  const digits = display.replace(/\D/g, '');
  if (digits === CONFIRMED_PHONE_DIGITS || digits === CONFIRMED_PHONE_INTL
    || digits === `52${CONFIRMED_PHONE_DIGITS}`) {
    return { display, intl: CONFIRMED_PHONE_INTL };
  }
  if (digits.length === 10) return { display, intl: `52${digits}` };
  if (digits.length === 13 && digits.startsWith('521')) {
    return { display, intl: `52${digits.slice(3)}` };
  }
  if (digits.length >= 11 && digits.length <= 15) return { display, intl: digits };
  return null;
}

/**
 * Normaliza un whatsappUrl declarado a https://wa.me/<intl>. Solo se
 * aceptan enlaces wa.me / api.whatsapp.com con número plausible;
 * cualquier otra URL (otro host, javascript:, http:) se descarta.
 */
function normalizeWhatsappUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  let candidate: string | null = null;
  if (url.hostname === 'wa.me') {
    candidate = url.pathname.replace(/\D/g, '');
  } else if (url.hostname === 'api.whatsapp.com') {
    candidate = (url.searchParams.get('phone') ?? '').replace(/\D/g, '');
  } else {
    return null;
  }
  const parsed = phoneDigits(candidate);
  return parsed ? `https://wa.me/${parsed.intl}` : null;
}

/**
 * Contacto público SOLO desde settings.site (ya filtrado
 * is_public=1 y tenant-scoped por quien llama). Sin inventar:
 * - phone/phoneUrl salen solo si settings.phone es un teléfono
 *   válido; el display se respeta tal cual lo declaró el tenant.
 * - whatsappUrl sale solo si settings lo declara explícitamente
 *   (whatsappUrl/whatsapp_url válido, whatsappPhone/whatsapp_phone,
 *   whatsapp como número/URL, o whatsapp/whatsappEnabled === true
 *   junto a un phone válido). Un phone a secas NO implica WhatsApp.
 * Es solo un enlace visible: no crea canal de automatización.
 */
export function publicContactFields(siteSettings: unknown): PublicContactFields {
  const site =
    siteSettings && typeof siteSettings === 'object' && !Array.isArray(siteSettings)
      ? (siteSettings as Record<string, unknown>)
      : {};
  const fields: PublicContactFields = {};
  const phone = phoneDigits(site.phone);
  if (phone) {
    fields.phone = phone.display;
    fields.phoneUrl = `tel:+${phone.intl}`;
  }
  const declaredUrl =
    normalizeWhatsappUrl(site.whatsappUrl) ??
    normalizeWhatsappUrl(site.whatsapp_url) ??
    normalizeWhatsappUrl(site.whatsapp);
  const declaredNumber =
    phoneDigits(site.whatsappPhone) ??
    phoneDigits(site.whatsapp_phone) ??
    phoneDigits(site.whatsapp);
  // Display WhatsApp: el declarado, o derivado del wa.me validado
  // (confirmado +1 y MX 52+10 se agrupan "956 509 1964"); nunca de un
  // phone a secas.
  const displayFromIntl = (intl: string): string =>
    intl === CONFIRMED_PHONE_INTL
      ? '956 509 1964'
      : intl.length === 12 && intl.startsWith('52')
        ? `${intl.slice(2, 5)} ${intl.slice(5, 8)} ${intl.slice(8)}`
        : `+${intl}`;
  if (declaredUrl) {
    fields.whatsappUrl = declaredUrl;
    fields.whatsapp = declaredNumber?.display
      ?? displayFromIntl(declaredUrl.replace(/\D/g, ''));
  } else if (declaredNumber) {
    fields.whatsappUrl = `https://wa.me/${declaredNumber.intl}`;
    fields.whatsapp = declaredNumber.display;
  } else if ((site.whatsapp === true || site.whatsappEnabled === true) && phone) {
    fields.whatsappUrl = `https://wa.me/${phone.intl}`;
    fields.whatsapp = phone.display;
  }
  return fields;
}

/**
 * Teléfono de clínica (clinics.phone) listo para publicar: solo el
 * display declarado si es un teléfono plausible; cualquier otra cosa
 * (letras, vacío, no-string) sale null, nunca cruda ni inventada.
 * Es solo display: el contacto accionable (tel:/wa.me) sigue saliendo
 * únicamente de settings.site público (publicContactFields).
 */
function clinicPhoneOrNull(raw: unknown): string | null {
  return phoneDigits(raw)?.display ?? null;
}

/** Correo de contacto publicable o null (forma básica, sin inventar). */
function contactEmailOrNull(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const email = raw.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/**
 * Copia de settings.site con el contacto normalizado: las claves de
 * contacto crudas se reemplazan por phone/phoneUrl/whatsappUrl
 * validados (o se quitan si settings no trae contacto válido), para
 * que el front nunca renderice un tel:/wa.me sin validar. El resto
 * de settings.site público pasa tal cual, como hasta ahora.
 */
function siteSettingsWithContact(siteSettings: unknown): unknown {
  if (!siteSettings || typeof siteSettings !== 'object' || Array.isArray(siteSettings)) {
    return siteSettings;
  }
  const copy: Record<string, unknown> = { ...(siteSettings as Record<string, unknown>) };
  // Correo de contacto: solo si tiene forma de correo; si settings
  // trae basura, la clave se quita en vez de publicarla como contacto.
  const email = contactEmailOrNull(copy.email);
  if (email) copy.email = email;
  else delete copy.email;
  delete copy.phone;
  delete copy.phoneUrl;
  delete copy.whatsappUrl;
  delete copy.whatsapp_url;
  delete copy.whatsapp;
  delete copy.whatsappPhone;
  delete copy.whatsapp_phone;
  delete copy.whatsappEnabled;
  return { ...copy, ...publicContactFields(siteSettings) };
}

// Todos los mensajes de validación en español: sin mensaje propio,
// zod responde en inglés y ese texto llega tal cual a la paciente.
// Incluye el objeto anidado patient: si llega como string/null/array,
// su error también debe salir en español, no el "Invalid input" de zod.
const tenantSlugSchema = z
  .string({ error: 'Falta el consultorio (tenant).' })
  .trim()
  .min(1, 'Falta el consultorio (tenant).')
  .max(80, 'Tenant inválido.')
  .regex(/^[a-z0-9-]+$/i, 'Tenant inválido.');

/**
 * Slug efectivo de una ruta pública con tenant (ver encabezado):
 * - Host de consultorio (<slug>.recepcionmedica.com o
 *   <slug>.localhost): manda el slug del hostname y el explícito se
 *   ignora por completo, ni siquiera se valida —el front actual pide
 *   tenant=demo por defecto y en el subdominio debe servir ese
 *   consultorio; un ?tenant=/tenantSlug ajeno no lee ni reserva en
 *   otro—. El slug sigue siendo candidato: quien llama lo valida
 *   contra la D1 con requireTenant/booking (404 si no existe o está
 *   suspendido), tenant-host no toca la base.
 * - Host demo (*.workers.dev/localhost): el explícito manda si viene
 *   (demo tal cual, previsualización con ?tenant= incluida); sin
 *   explícito, el default es el tenant demo del seed.
 * - Resto de hosts (marca/app/citas/ajenos): sin tenant por host; el
 *   explícito es obligatorio y se valida como siempre.
 * El hostname sale de la URL de la petición, nunca de cabeceras tipo
 * X-Forwarded-Host que el cliente puede falsificar. Sin slug
 * resolvible: mismo 400 validation_error en español de siempre.
 */
function resolvePublicTenantSlug(
  c: Context<{ Bindings: Env }>,
  explicit: unknown,
): string {
  let hostname = '';
  try {
    hostname = new URL(c.req.url).hostname;
  } catch {
    hostname = '';
  }
  const host = resolveTenantHost(hostname);
  if (host.kind === 'tenant' && host.tenantSlug) return host.tenantSlug;
  if (explicit !== undefined && explicit !== null) {
    return tenantSlugSchema.parse(explicit);
  }
  if (host.kind === 'demo' && host.tenantSlug) return host.tenantSlug;
  throw new BookingError(400, 'validation_error', 'Falta el consultorio (tenant).');
}

/**
 * Tenant público validado contra la D1, con red para el host demo:
 * tras convertir el tenant demo a su slug real (docs/TENANT-REAL.md)
 * el slug 'demo' deja de existir y el default de workers.dev/
 * localhost pediría un tenant inexistente. En host demo, si 'demo'
 * ya no existe y hay exactamente UN tenant trial/active, ese es el
 * consultorio de la URL de demo/preview y se sirve ese (su slug real
 * viaja en la respuesta y el front reserva con él). Con cero o varios
 * tenants no se adivina: 404 como siempre. Un 'demo' suspendido/
 * cancelado NO cae a otro: apagarlo fue decisión, no conversión.
 * Fuera del host demo no hay caída alguna: el slug manda.
 */
async function requirePublicTenant(
  c: Context<{ Bindings: Env }>,
  slug: string,
): Promise<TenantRow> {
  try {
    return await requireTenant(c.env.DB, slug);
  } catch (error) {
    if (
      slug !== 'demo' ||
      !(error instanceof BookingError) ||
      error.code !== 'tenant_not_found'
    ) {
      throw error;
    }
    let hostname = '';
    try {
      hostname = new URL(c.req.url).hostname;
    } catch {
      hostname = '';
    }
    if (resolveTenantHost(hostname).kind !== 'demo') throw error;
    const { results } = await c.env.DB.prepare(
      `SELECT id, slug, name, status, timezone, is_demo FROM tenants
        WHERE status IN ('trial', 'active') LIMIT 2`,
    ).all<TenantRow>();
    if (results.length !== 1) throw error;
    return results[0];
  }
}

const patientSchema = z.object({
  fullName: z
    .string({ error: 'Escribe tu nombre completo.' })
    .trim()
    .max(120, 'Tu nombre es demasiado largo.')
    .refine((value) => validatePatientFullName(value) !== null, {
      error: 'Escribe tu nombre completo.',
    })
    .transform((value) => validatePatientFullName(value) as string),
  phone: z
    .string({ error: 'Escribe un teléfono válido.' })
    .trim()
    .min(7, 'Escribe un teléfono válido.')
    .max(25, 'Escribe un teléfono válido.')
    .optional(),
  email: z.string({ error: 'Escribe un correo válido.' }).trim().email('Escribe un correo válido.').max(254, 'Escribe un correo válido.').optional(),
}, { error: 'Escribe tus datos de paciente.' });

// Reserva pública: correo de paciente OBLIGATORIO siempre (decisión de
// Pandito), también con canal Messenger. El motor de booking lo exige
// igual (email_required); aquí se frena en la puerta con el mismo texto.
// La lista de espera sigue con patientSchema (correo según canal).
const bookingPatientSchema = patientSchema.extend({
  email: z
    .string({ error: 'Escribe un correo válido: es obligatorio para registrar tu cita, aunque elijas avisos por Messenger.' })
    .trim()
    .email('Escribe un correo válido: es obligatorio para registrar tu cita, aunque elijas avisos por Messenger.')
    .max(254, 'Escribe un correo válido: es obligatorio para registrar tu cita, aunque elijas avisos por Messenger.'),
});

// Solo correo/Messenger: 'whatsapp' (u otro canal) se rechaza con
// error honesto en español; WhatsApp es solo contacto visible.
const notifyChannelSchema = z.enum(['email', 'messenger', 'both'], {
  error: 'Canal de aviso inválido: elige correo o Messenger.',
});

/* ------------------------------------------------------------------ */
/* GET /site                                                           */
/* ------------------------------------------------------------------ */

publicRouter.get('/site', async (c) => {
  try {
    const limited = await rateLimitReads(c, 'site');
    if (limited) return limited;
    // Tenant por hostname si el host es de consultorio/demo; si no,
    // el ?tenant= explícito de siempre (resolvePublicTenantSlug).
    const slug = resolvePublicTenantSlug(
      c,
      c.req.query('tenant') ?? c.req.query('tenantSlug'),
    );
    const tenant = await requirePublicTenant(c, slug);
    const db = c.env.DB;

    const [settingsRes, servicesRes, clinicsRes, doctorsRes, hoursRes, honesty] =
      await Promise.all([
        db
          .prepare(
            `SELECT key, value FROM settings
              WHERE tenant_id = ? AND is_public = 1 AND key IN ('site','faq','privacy')`,
          )
          .bind(tenant.id)
          .all<{ key: string; value: string }>(),
        db
          .prepare(
            `SELECT id, clinic_id, doctor_id, name, slug, category, description,
                    price_cents, currency, duration_minutes, color
               FROM services WHERE tenant_id = ? AND is_active = 1
              ORDER BY sort_order, name`,
          )
          .bind(tenant.id)
          .all<Record<string, unknown>>(),
        db
          .prepare(
            `SELECT id, name, slug, address, city, state, postal_code, phone, email, timezone
               FROM clinics WHERE tenant_id = ? AND is_active = 1
              ORDER BY sort_order, name`,
          )
          .bind(tenant.id)
          .all<Record<string, unknown>>(),
        db
          .prepare(
            `SELECT id, clinic_id, full_name, specialty, professional_license, bio, photo_url, color
               FROM doctors WHERE tenant_id = ? AND is_active = 1
              ORDER BY sort_order, full_name`,
          )
          .bind(tenant.id)
          .all<Record<string, unknown>>(),
        db
          .prepare(
            `SELECT id, clinic_id, doctor_id, day_of_week, open_time, close_time
               FROM business_hours WHERE tenant_id = ? AND is_active = 1
              ORDER BY clinic_id, day_of_week, open_time`,
          )
          .bind(tenant.id)
          .all<Record<string, unknown>>(),
        // Honestidad tenant-scoped (mismos flags que /availability,
        // sin tokens): el hero sabe si es demo antes de reservar.
        getAvailabilityHonestyFlags(db, tenant.id),
      ]);

    const settings: Record<string, unknown> = { site: null, faq: null, privacy: null };
    for (const row of settingsRes.results) {
      try {
        settings[row.key] = JSON.parse(row.value);
      } catch {
        settings[row.key] = null;
      }
    }
    // Contacto visible solo si settings.site público lo trae (sin
    // inventar): va en la raíz y normalizado dentro de settings.site.
    const contact = publicContactFields(settings.site);
    settings.site = siteSettingsWithContact(settings.site);

    return c.json({
      tenant: {
        id: tenant.id,
        slug: tenant.slug,
        name: tenant.name,
        timezone: tenant.timezone || DEFAULT_TIMEZONE,
        isDemo: tenant.is_demo === 1,
      },
      settings,
      services: servicesRes.results.map((s) => ({
        id: s.id,
        clinicId: s.clinic_id,
        doctorId: s.doctor_id,
        name: s.name,
        slug: s.slug,
        category: s.category,
        description: s.description,
        priceCents: s.price_cents,
        currency: s.currency,
        durationMinutes: s.duration_minutes,
        color: s.color,
      })),
      clinics: clinicsRes.results.map((cl) => ({
        id: cl.id,
        name: cl.name,
        slug: cl.slug,
        address: cl.address,
        city: cl.city,
        state: cl.state,
        postalCode: cl.postal_code,
        // Contacto de clínica validado: teléfono/correo con forma
        // plausible o null; nunca valores crudos sin validar.
        phone: clinicPhoneOrNull(cl.phone),
        email: contactEmailOrNull(cl.email),
        timezone: cl.timezone,
      })),
      doctors: doctorsRes.results.map((d) => ({
        id: d.id,
        clinicId: d.clinic_id,
        fullName: d.full_name,
        specialty: d.specialty,
        professionalLicense: d.professional_license,
        bio: d.bio,
        photoUrl: d.photo_url,
        color: d.color,
      })),
      businessHours: hoursRes.results.map((h) => ({
        id: h.id,
        clinicId: h.clinic_id,
        doctorId: h.doctor_id,
        dayOfWeek: h.day_of_week,
        openTime: h.open_time,
        closeTime: h.close_time,
      })),
      // Flags honestos siempre (booleanos, sin tokens) para el hero;
      // contacto solo si settings lo trae; turnstileRequired siempre
      // y turnstileSiteKey solo si la var pública existe (ver
      // turnstilePublicFields). Nunca el secret.
      ...honesty,
      ...contact,
      ...turnstilePublicFields(c.env),
    });
  } catch (error) {
    return fail(c, error);
  }
});

/* ------------------------------------------------------------------ */
/* GET /availability                                                   */
/* ------------------------------------------------------------------ */

const availabilityQuerySchema = z.object({
  // Sin tenant: lo resuelve resolvePublicTenantSlug (hostname o
  // ?tenant= explícito), igual que en /site.
  serviceId: z.string({ error: 'Falta el servicio.' }).trim().min(1, 'Falta el servicio.').max(100, 'Servicio inválido.'),
  clinicId: z.string({ error: 'Falta la clínica.' }).trim().min(1, 'Falta la clínica.').max(100, 'Clínica inválida.'),
  doctorId: z.string({ error: 'Doctor inválido.' }).trim().min(1, 'Doctor inválido.').max(100, 'Doctor inválido.').optional(),
  date: z
    .string({ error: 'Falta la fecha (YYYY-MM-DD).' })
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida (YYYY-MM-DD).')
    .refine(isValidDate, 'Fecha inválida.'),
});

publicRouter.get('/availability', async (c) => {
  try {
    const limited = await rateLimitReads(c, 'availability');
    if (limited) return limited;
    const slug = resolvePublicTenantSlug(
      c,
      c.req.query('tenant') ?? c.req.query('tenantSlug'),
    );
    const query = availabilityQuerySchema.parse({
      serviceId: c.req.query('serviceId'),
      clinicId: c.req.query('clinicId'),
      doctorId: c.req.query('doctorId') || undefined,
      date: c.req.query('date'),
    });
    const tenant = await requirePublicTenant(c, slug);
    // Cierre por vacaciones (solo tenant ginecologia, 2026-12-24 a
    // 2027-01-03): campo informativo `closure` para que la página
    // explique por qué no hay lugares; los slots ya salen en 0 por
    // getAvailability/blocked_slots. Otros tenants/fechas: null.
    const closure = vacationClosureFor(tenant.slug, query.date);
    // Honestidad: sin espejo de Google conectado los horarios no
    // reflejan la agenda real (availabilityDemo=true). Tenant-scoped,
    // sin secretos; va en TODAS las respuestas de disponibilidad.
    const honesty = await getAvailabilityHonestyFlags(c.env.DB, tenant.id);

    const service = await c.env.DB.prepare(
      `SELECT id, clinic_id, doctor_id, duration_minutes,
              buffer_before_minutes, buffer_after_minutes
         FROM services WHERE tenant_id = ? AND id = ? AND is_active = 1`,
    )
      .bind(tenant.id, query.serviceId)
      .first<{
        id: string;
        clinic_id: string | null;
        doctor_id: string | null;
        duration_minutes: number;
        buffer_before_minutes: number;
        buffer_after_minutes: number;
      }>();
    if (!service) {
      throw new BookingError(404, 'service_not_found', 'Servicio no encontrado.');
    }
    if (service.clinic_id && service.clinic_id !== query.clinicId) {
      return c.json({ date: query.date, timezone: tenant.timezone, slots: [], closure, ...honesty });
    }
    const doctorId = query.doctorId ?? service.doctor_id ?? undefined;
    if (service.doctor_id && doctorId !== service.doctor_id) {
      return c.json({ date: query.date, timezone: tenant.timezone, slots: [], closure, ...honesty });
    }

    const config = await getBookingConfig(c.env.DB, tenant.id);
    const availability = await getAvailability(c.env.DB, {
      tenantId: tenant.id,
      clinicId: query.clinicId,
      doctorId,
      date: query.date,
      durationMinutes: service.duration_minutes,
      bufferMinutes: service.buffer_after_minutes,
      bufferBeforeMinutes: service.buffer_before_minutes,
      config,
      timeZone: tenant.timezone || DEFAULT_TIMEZONE,
      env: c.env,
    });

    const slots = availability
      .flatMap((a) =>
        a.slots.map((s) => ({
          startAt: s.startAt,
          endAt: s.endAt,
          doctorId: a.doctorId,
          clinicId: a.clinicId,
        })),
      )
      .sort((a, b) => a.startAt.localeCompare(b.startAt));

    return c.json({ date: query.date, timezone: tenant.timezone, slots, closure, ...honesty });
  } catch (error) {
    return fail(c, error);
  }
});

/* ------------------------------------------------------------------ */
/* POST /appointments                                                  */
/* ------------------------------------------------------------------ */

const createAppointmentSchema = z.object({
  // Opcional y sin validar aquí: el slug efectivo lo resuelve
  // resolvePublicTenantSlug (hostname de consultorio manda; demo da
  // default; en el resto el explícito se valida con tenantSlugSchema).
  tenantSlug: z.unknown().optional(),
  serviceId: z.string({ error: 'Falta el servicio.' }).trim().min(1, 'Falta el servicio.').max(100, 'Servicio inválido.'),
  clinicId: z.string({ error: 'Falta la clínica.' }).trim().min(1, 'Falta la clínica.').max(100, 'Clínica inválida.'),
  doctorId: z.string({ error: 'Falta el doctor.' }).trim().min(1, 'Falta el doctor.').max(100, 'Doctor inválido.'),
  startAt: z
    .string({ error: 'Falta la fecha/hora de la cita.' })
    .trim()
    .refine((v) => !Number.isNaN(new Date(v).getTime()), 'Fecha/hora inválida.'),
  patient: bookingPatientSchema,
  // Cobertura declarada por la paciente (0011): opcional; si viene,
  // solo los valores del enum —otro valor es 400 validation_error con
  // el campo en issues— y se guarda en la cita (appointments.coverage).
  // El motor revalida con código invalid_coverage. El tipo de visita
  // ya no forma parte del contrato (2026-12-19): si un cliente viejo
  // lo manda, zod lo descarta y la cita nace con visit_type NULL.
  coverage: z
    .enum(['red_medica', 'particular'], {
      error: 'Cobertura no válida: indica red_medica o particular.',
    })
    .optional(),
  notifyChannel: notifyChannelSchema.default('email'),
  consent: z.literal(true, {
    error: 'Necesitamos tu consentimiento para registrar la cita y enviarte avisos.',
  }),
  notes: z.string({ error: 'La nota debe ser texto.' }).trim().max(500, 'La nota es demasiado larga (máximo 500 caracteres).').optional(),
  // Forma exacta la valida el motor (normalizeBookingIdempotencyKey);
  // aquí solo tipo/tope para responder en español.
  idempotencyKey: z.string({ error: 'Clave de idempotencia no válida.' }).trim().max(128, 'Clave de idempotencia no válida.').optional(),
  turnstileToken: z.string({ error: 'Completa la verificación de seguridad.' }).max(4096, 'Completa la verificación de seguridad.').optional(),
}, { error: 'Datos inválidos: envía la reserva en formato JSON.' });

publicRouter.post('/appointments', async (c) => {
  try {
    const limited = await rateLimitWrites(c, 'booking');
    if (limited) return limited;
    const input = createAppointmentSchema.parse(await c.req.json().catch(() => null));
    const tenantSlug = resolvePublicTenantSlug(c, input.tenantSlug);
    await verifyTurnstile(c, input.turnstileToken, 'booking');

    // Idempotency-Key: header o body; si vienen ambos y difieren es
    // error del cliente (mismo criterio que pagos en admin), no se
    // elige uno en silencio. La forma la valida el motor de booking.
    const headerKey = c.req.header('Idempotency-Key')?.trim() || undefined;
    if (headerKey && input.idempotencyKey && headerKey !== input.idempotencyKey) {
      throw new BookingError(
        400,
        'invalid_idempotency_key',
        'Clave de idempotencia inconsistente.',
      );
    }

    // Automations del tenant, leídas en servidor antes de reservar
    // (snapshot de esta petición; el tenant se resuelve del slug,
    // nunca de un id del cliente). El filtro viaja como opción del
    // servidor a booking y se aplica ANTES del batch: el aviso
    // apagado o fuera de canal ni nace 'pending', así el cron no
    // puede reclamarlo entre el commit y el despacho. La paciente
    // no puede apagar ni encender avisos desde el POST.
    const tenant = await requirePublicTenant(c, tenantSlug);
    const automations = await loadAutomations(c.env.DB, tenant.id);

    const created = await createAppointment(
      c.env.DB,
      {
        // Slug resuelto: en host demo tras la conversión puede ser el
        // slug real aunque el front pidiera el default 'demo'.
        tenantSlug: tenant.slug,
        serviceId: input.serviceId,
        clinicId: input.clinicId,
        doctorId: input.doctorId,
        startAt: new Date(input.startAt).toISOString(),
        patient: input.patient,
        notifyChannel: input.notifyChannel,
        consent: true,
        notes: input.notes,
        coverage: input.coverage,
        idempotencyKey: headerKey ?? input.idempotencyKey,
      },
      await bookingOptions(c, (job) =>
        automationAllowsPublicNotification(automations, job.kind, job.channel),
      ),
    );

    const origin = new URL(c.req.url).origin;
    if (created.replayed) {
      // Replay idempotente: misma cita, sin duplicar. El manage token
      // no se reemite (en DB solo vive su hash), así que no va
      // manageUrl: el comprobante original ya lo traía y el folio
      // identifica la cita ante el consultorio.
      return c.json(
        {
          appointment: created.appointment,
          manageToken: '',
          manageTokenExpiresAt: created.manageTokenExpiresAt,
          idempotentReplay: true,
        },
        200,
      );
    }
    // Creación fresca: despacho inmediato acotado a esta cita, sin
    // bloquear ni romper el 201 si falla (ver fireDueNotifications).
    // En replay idempotente no se re-despacha ni se duplican jobs:
    // el aviso ya salió —o saldrá por cron— de la creación original.
    fireDueNotifications(c, created.appointment.id);
    return c.json(
      {
        appointment: created.appointment,
        manageToken: created.manageToken,
        manageUrl: `${origin}/manage/${created.manageToken}`,
        manageTokenExpiresAt: created.manageTokenExpiresAt,
      },
      201,
    );
  } catch (error) {
    return fail(c, error);
  }
});

/* ------------------------------------------------------------------ */
/* Manage token                                                        */
/* ------------------------------------------------------------------ */

publicRouter.get('/manage/:token', async (c) => {
  try {
    const limited = await rateLimitReads(c, 'manage-read');
    if (limited) return limited;
    const managed = await getManagedAppointment(c.env.DB, c.req.param('token'), {
      env: c.env,
    });
    const a = managed.appointment;
    // Seguro: el token ya resolvió la cita; flags y contacto se leen
    // tenant-scoped con el tenant DE LA CITA (a.tenant_id, nunca un
    // parámetro del cliente) y solo salen booleanos + contacto
    // público validado de settings.site. Sin tokens de Google.
    const [honesty, siteSetting] = await Promise.all([
      getAvailabilityHonestyFlags(c.env.DB, a.tenant_id),
      c.env.DB.prepare(
        `SELECT value FROM settings
          WHERE tenant_id = ? AND key = 'site' AND is_public = 1`,
      )
        .bind(a.tenant_id)
        .first<{ value: string }>(),
    ]);
    let siteSettings: unknown = null;
    try {
      siteSettings = siteSetting ? JSON.parse(siteSetting.value) : null;
    } catch {
      siteSettings = null;
    }
    const contact = publicContactFields(siteSettings);
    return c.json({
      appointment: {
        id: a.id,
        code: a.code,
        startAt: a.starts_at,
        endAt: a.ends_at,
        status: a.status,
        notifyChannel: a.notify_channel,
        priceCents: a.price_cents,
        currency: a.currency,
      },
      service: managed.service,
      // Teléfono de la clínica validado igual que en GET /site:
      // display plausible o null, nunca crudo.
      clinic: { ...managed.clinic, phone: clinicPhoneOrNull(managed.clinic.phone) },
      doctor: managed.doctor,
      patient: managed.patient,
      tenant: managed.tenant,
      // Flags honestos + contacto visible (solo si settings lo trae)
      // también en la raíz, misma forma que GET /site.
      ...honesty,
      ...contact,
      // Horarios de la clínica + contacto público del tenant
      // (address/city/email y phone/phoneUrl/whatsapp/whatsappUrl solo si
      // settings.site lo declara). Sin hash del token ni notas: la
      // fila appointment se mapea campo a campo arriba, nunca se
      // esparce.
      businessHours: managed.businessHours,
      site: {
        ...managed.site,
        email: contactEmailOrNull(managed.site.email),
        ...contact,
      },
    });
  } catch (error) {
    return fail(c, error);
  }
});

publicRouter.post('/manage/:token/cancel', async (c) => {
  try {
    const limited = await rateLimitWrites(c, 'manage');
    if (limited) return limited;
    const token = c.req.param('token');
    // Snapshot de automations del tenant de la cita, justo antes de
    // mutar (ver resolveManageAppointment/manageMutationOptions): la
    // cancelación es transaccional y despacha de inmediato; si la
    // mutación truena (token inválido, ya cancelada…) no se despacha
    // nada y el error sale tal cual, contrato intacto.
    const ref = await resolveManageAppointment(c.env.DB, token);
    const result = await cancelByManageToken(
      c.env.DB,
      token,
      await manageMutationOptions(c, ref),
    );
    if (ref) fireDueNotifications(c, ref.id);
    return c.json(result);
  } catch (error) {
    return fail(c, error);
  }
});

const rescheduleSchema = z.object({
  startAt: z
    .string({ error: 'Falta la fecha/hora de la cita.' })
    .trim()
    .refine((v) => !Number.isNaN(new Date(v).getTime()), 'Fecha/hora inválida.'),
}, { error: 'Datos inválidos: envía la nueva fecha/hora en formato JSON.' });

publicRouter.post('/manage/:token/reschedule', async (c) => {
  try {
    const limited = await rateLimitWrites(c, 'manage');
    if (limited) return limited;
    const input = rescheduleSchema.parse(await c.req.json().catch(() => null));
    const token = c.req.param('token');
    // Mismo patrón que cancelación/creación: snapshot de automations
    // del tenant de la cita justo antes de mutar; el aviso de
    // reagendado es transaccional y los recordatorios apagados o
    // fuera de canal no nacen como jobs (filtro pre-batch).
    const ref = await resolveManageAppointment(c.env.DB, token);
    const result = await rescheduleByManageToken(
      c.env.DB,
      token,
      new Date(input.startAt).toISOString(),
      await manageMutationOptions(c, ref),
    );
    // Despacho inmediato acotado a la cita, salvo no-op idempotente
    // (mismo horario: booking no creó jobs ni tocó los pendientes,
    // igual que el replay de creación no re-despacha). El id sale de
    // la respuesta de booking, así despacha aunque la pre-lectura
    // hubiera fallado; un fallo del despacho no rompe la respuesta.
    const isNoOp =
      ref !== null &&
      new Date(input.startAt).getTime() === new Date(ref.startsAt).getTime();
    if (!isNoOp) fireDueNotifications(c, result.appointment.id);
    return c.json(result);
  } catch (error) {
    return fail(c, error);
  }
});

/* ------------------------------------------------------------------ */
/* POST /waitlist                                                      */
/* ------------------------------------------------------------------ */

const waitlistSchema = z.object({
  // Igual que en reserva: slug efectivo vía resolvePublicTenantSlug.
  tenantSlug: z.unknown().optional(),
  serviceId: z.string({ error: 'Servicio inválido.' }).trim().min(1, 'Servicio inválido.').max(100, 'Servicio inválido.').optional(),
  clinicId: z.string({ error: 'Clínica inválida.' }).trim().min(1, 'Clínica inválida.').max(100, 'Clínica inválida.').optional(),
  doctorId: z.string({ error: 'Doctor inválido.' }).trim().min(1, 'Doctor inválido.').max(100, 'Doctor inválido.').optional(),
  patient: patientSchema,
  preferredDate: z
    .string({ error: 'Fecha inválida (YYYY-MM-DD).' })
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida (YYYY-MM-DD).')
    .refine(isValidDate, 'Fecha inválida.')
    .optional(),
  preferredTime: z.string({ error: 'Hora preferida inválida.' }).trim().max(40, 'Hora preferida inválida.').optional(),
  notifyChannel: notifyChannelSchema.default('email'),
  consent: z.literal(true, {
    error: 'Necesitamos tu consentimiento para avisarte si se libera un espacio.',
  }),
  notes: z.string({ error: 'La nota debe ser texto.' }).trim().max(500, 'La nota es demasiado larga (máximo 500 caracteres).').optional(),
  turnstileToken: z.string({ error: 'Completa la verificación de seguridad.' }).max(4096, 'Completa la verificación de seguridad.').optional(),
}, { error: 'Datos inválidos: envía tus datos en formato JSON.' });

publicRouter.post('/waitlist', async (c) => {
  try {
    const limited = await rateLimitWrites(c, 'waitlist');
    if (limited) return limited;
    const input = waitlistSchema.parse(await c.req.json().catch(() => null));
    const tenantSlug = resolvePublicTenantSlug(c, input.tenantSlug);
    await verifyTurnstile(c, input.turnstileToken, 'waitlist');
    const tenant = await requirePublicTenant(c, tenantSlug);
    const result = await addToWaitlist(
      c.env.DB,
      {
        tenantSlug: tenant.slug,
        serviceId: input.serviceId,
        clinicId: input.clinicId,
        doctorId: input.doctorId,
        patient: input.patient,
        preferredDate: input.preferredDate,
        preferredTime: input.preferredTime,
        notifyChannel: input.notifyChannel,
        consent: true,
        notes: input.notes,
      },
      await bookingOptions(c),
    );
    return c.json({ ok: true, waitlist: result }, 201);
  } catch (error) {
    return fail(c, error);
  }
});
