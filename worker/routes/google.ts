/**
 * Rutas admin de Google Calendar (espejo OPCIONAL; la plataforma/D1 es la
 * fuente de verdad). Implementa el diseño de docs/REVIEW-GOOGLE.md.
 *
 * MONTAJE EXACTO (coordinador, en worker/index.ts, a nivel app — NO dentro
 * de adminRouter, porque el callback necesita su propio check de sesión con
 * redirect y adminRouter respondería 401 JSON antes):
 *
 *   import { googleRouter } from './routes/google';
 *   app.use('/api/admin/*', requireSameOrigin);   // ya existe; va antes
 *   app.route('/api/admin/google', googleRouter); // antes de adminRouter
 *   app.route('/api/admin', adminRouter);
 *
 * Con ese montaje las rutas finales son:
 *   GET  /api/admin/google/status
 *   POST /api/admin/google/connect     {doctorId}
 *   GET  /api/admin/google/callback    (?code&state | ?error&state)
 *   POST /api/admin/google/disconnect  {doctorId}
 *   POST /api/admin/google/sync        {doctorId}
 * y GOOGLE_REDIRECT_URI debe ser exactamente
 *   https://<host>/api/admin/google/callback
 * (registrado así en Google Cloud; si no coincide, status/connect lo dicen
 * con redirectUriValid=false / 503 en vez de mandar a un error de Google).
 *
 * Seguridad:
 * - requireAuth + tenantScope en todo menos callback (check propio).
 * - Roles: clinic_admin/superadmin operan cualquier doctora de su tenant
 *   efectivo; doctor solo su propia fila (doctors.user_id = user.id);
 *   receptionist nunca (403).
 * - Callback: sesión + state HMAC verificado + tenant del state == tenant
 *   del usuario (superadmin exceptuado) + canOperate sobre la doctora del
 *   state. Nunca se usa tenant/doctor de otro parámetro (anti login-CSRF
 *   de vinculación, REVIEW-GOOGLE P1-2).
 * - Ninguna respuesta incluye tokens, encrypted_tokens ni valores de
 *   secretos; de configuración solo NOMBRES de variables faltantes.
 * - Logs solo con contexto estático + nombre de error/código genérico:
 *   nunca mensaje, stack, causa ni detalle de Google (pueden ecoar
 *   secretos o PII). Si el refresh muere con invalid_grant, el sync
 *   manual marca la conexión 'error' para que el panel pida reconectar,
 *   sin filtrar el detalle de Google en respuesta, auditoría ni logs.
 * - Sin los 4 secretos (o redirect URI inválido) todo es honesto:
 *   configured=false / 503 google_not_configured. Desconectar sí funciona
 *   sin secretos: la purga local corre igual (P1-3), condicionada
 *   al snapshot para no borrar una reconexión concurrente.
 * - Multi-calendario: freeBusy lee TODOS los busy_calendar_ids
 *   elegidos en panel y los espejos se escriben en UN write_calendar_id
 *   (default primary sin selección). GET/POST /calendars lista y guarda
 *   la selección validando ids contra la cuenta conectada.
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import { requireAuth, tenantScope } from '../auth/middleware';
import { getSessionUser, readSessionCookie } from '../auth/session';
import {
  canonicalizeGoogleCalendarSelection,
  connectGoogleCalendar,
  decryptToken,
  disconnectGoogleCalendar,
  encryptToken,
  getGoogleAuthUrl,
  getGoogleCalendarHealth,
  GOOGLE_SCOPES,
  isValidGoogleCalendarId,
  listGoogleCalendars,
  clearGoogleCalendarSelection,
  loadGoogleCalendarSelection,
  saveGoogleCalendarSelection,
  isGoogleConfigured,
  syncAppointment,
  syncBusySlots,
  verifyGoogleOAuthState,
  type GoogleSyncResult,
} from '../integrations/google-calendar';
import { hasContradictoryDemoSignals, isDemo } from '../integrations/types';
import { audit, safeErrorName } from '../lib/db';
import { checkRateLimit } from '../lib/ratelimit';
import type { AppEnv, AuthUser } from '../lib/types';

export const googleRouter = new Hono<AppEnv>();

type Ctx = Context<AppEnv>;

/** Pathname exacto que debe tener GOOGLE_REDIRECT_URI con este montaje. */
const CALLBACK_PATHNAME = '/api/admin/google/callback';
const GOOGLE_SECRET_NAMES = [
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REDIRECT_URI',
  'TOKEN_ENCRYPTION_KEY',
] as const;
/** REVIEW-GOOGLE P2-3: clave de cifrado débil = no configurado. */
const MIN_TOKEN_KEY_LENGTH = 32;
const MAX_DOCTOR_ID_LENGTH = 128;
const MAX_OAUTH_CODE_LENGTH = 2048;
const BACKFILL_LIMIT = 100;
const ACTIVE_APPOINTMENT_STATUSES = [
  'pending',
  'reserved',
  'confirmed',
  'waiting',
  'in_consultation',
] as const;

// Sin caché de datos sensibles en ninguna respuesta de este router.
googleRouter.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
});
/**
 * Único canal de log de este router: contexto ESTÁTICO (literal del
 * código, jamás datos de la petición) + nombre de la clase de error.
 * Nunca el objeto error, su mensaje, stack o causa: un error de DB/red/
 * Google puede ecoar tokens, secretos o datos de pacientes. El nombre
 * además se valida como identificador de clase (PascalCase alfanumérico)
 * por si algún error trae un `name` artesanal con datos sensibles.
 */
function logGoogleError(context: string, err: unknown): void {
  const name = safeErrorName(err);
  const safeName = /^[A-Z][A-Za-z0-9]{0,63}$/.test(name) ? name : 'error_desconocido';
  console.error(`[google-routes] ${context} (${safeName}).`);
}

/** Igual que logGoogleError pero con código genérico cerrado (sin detalle). */
function logGoogleCode(context: string, code: string): void {
  const safeCode = /^[a-z][a-z0-9_]{0,63}$/.test(code) ? code : 'error_generico';
  console.error(`[google-routes] ${context} (${safeCode}).`);
}

googleRouter.onError((err, c) => {
  logGoogleError('error interno en rutas Google', err);
  return c.json({ error: 'Error interno del servidor', code: 'internal_error' }, 500);
});

/* ------------------------------------------------------------------ */
/* Configuración honesta (solo nombres, nunca valores)                 */
/* ------------------------------------------------------------------ */

function missingGoogleConfig(env: Ctx['env']): string[] {
  const missing: string[] = [];
  for (const name of GOOGLE_SECRET_NAMES) {
    const value = env[name]?.trim() ?? '';
    if (!value) {
      missing.push(name);
    } else if (
      name === 'TOKEN_ENCRYPTION_KEY' &&
      value.replace(/\s/g, '').length < MIN_TOKEN_KEY_LENGTH
    ) {
      // Presente pero demasiado débil para derivar la clave AES (P2-3):
      // los espacios internos no cuentan para el mínimo (misma regla
      // que isGoogleConfigured en el adaptador). Se reporta como
      // faltante (nombre) para que se reemplace por una aleatoria de
      // verdad (openssl rand -base64 32).
      missing.push(name);
    } else if (name !== 'TOKEN_ENCRYPTION_KEY' && /\s/.test(value)) {
      // Id/secret/redirect con espacios internos = secreto mal copiado:
      // Google lo rechazaría siempre, así que no puede operar y se
      // reporta como faltante (solo el nombre), igual que en el
      // adaptador (isGoogleConfigured). La clave de cifrado sí admite
      // espacios internos (frase de paso AES), sin que cuenten para
      // el mínimo de 32.
      missing.push(name);
    }
  }
  return missing;
}

/**
 * Redirect URI válido para ESTA petición: URL parseable, https (http solo
 * localhost/127.0.0.1 en dev), pathname exacto del callback y mismo host
 * que la petición (la cookie de sesión es host-only: si el callback cae
 * en otro host no habrá sesión y el connect moriría tras el consent).
 */
function isRedirectUriValid(env: Ctx['env'], requestUrl: string): boolean {
  const raw = env.GOOGLE_REDIRECT_URI?.trim();
  if (!raw) return false;
  let redirect: URL;
  let request: URL;
  try {
    redirect = new URL(raw);
    request = new URL(requestUrl);
  } catch {
    return false;
  }
  const isLocalhost =
    redirect.hostname === 'localhost' || redirect.hostname === '127.0.0.1';
  if (redirect.protocol !== 'https:' && !(redirect.protocol === 'http:' && isLocalhost)) {
    return false;
  }
  if (redirect.pathname !== CALLBACK_PATHNAME) return false;
  if (redirect.host.toLowerCase() !== request.host.toLowerCase()) return false;
  // Sin query/fragmento ni credenciales embebidas: el callback recibe
  // code/state de Google y un redirect con ?x=1 o #frag solo puede ser
  // un error de registro que Google rechazaría o duplicaría parámetros.
  if (redirect.search || redirect.hash || redirect.username || redirect.password) {
    return false;
  }
  return true;
}

interface GoogleConfigInfo {
  configured: boolean;
  missing: string[];
  redirectUriValid: boolean;
  /**
   * Demo explícito o señales demo contradictorias: cero salidas
   * externas aunque haya secretos y conexión guardada. Se reporta como
   * booleano genérico (sin decir cuál señal) para que el panel no
   * anuncie "faltan secretos" ni "conectado" en ese estado.
   */
  demoBlocked: boolean;
}

function googleConfig(c: Ctx): GoogleConfigInfo {
  const missing = missingGoogleConfig(c.env);
  const redirectUriValid = isRedirectUriValid(c.env, c.req.url);
  return {
    configured: missing.length === 0 && redirectUriValid && isGoogleConfigured(c.env),
    missing,
    redirectUriValid,
    demoBlocked: isDemo(c.env) || hasContradictoryDemoSignals(c.env),
  };
}

/* ------------------------------------------------------------------ */
/* Autorización común                                                  */
/* ------------------------------------------------------------------ */

interface DoctorRow {
  id: string;
  tenant_id: string;
  user_id: string | null;
  full_name: string;
  is_active: number;
}

/** clinic_admin/superadmin: cualquier doctora; doctor: solo la suya. */
function canOperateGoogle(user: AuthUser, doctor: Pick<DoctorRow, 'user_id'>): boolean {
  if (user.role === 'superadmin' || user.role === 'clinic_admin') return true;
  if (user.role === 'doctor') return doctor.user_id !== null && doctor.user_id === user.id;
  return false; // receptionist nunca
}

function fail(c: Ctx, status: 400 | 403 | 404 | 409 | 429 | 500 | 502 | 503, error: string, code: string, extra?: Record<string, unknown>) {
  return c.json({ error, code, ...(extra ?? {}) }, status);
}

function requireTenant(c: Ctx): string | Response {
  const tenant = c.get('tenantId') ?? null;
  if (tenant) return tenant;
  return c.get('user')?.role === 'superadmin'
    ? fail(c, 400, 'Superadmin: indica el consultorio con ?tenantId=.', 'tenant_required')
    : fail(c, 403, 'Tu usuario no tiene un consultorio asignado.', 'no_tenant');
}

async function findDoctor(
  c: Ctx,
  tenantId: string,
  doctorId: string,
): Promise<DoctorRow | null> {
  try {
    const row = await c.env.DB.prepare(
      'SELECT id, tenant_id, user_id, full_name, is_active FROM doctors WHERE id = ? AND tenant_id = ?',
    )
      .bind(doctorId, tenantId)
      .first<DoctorRow>();
    return row ?? null;
  } catch (err) {
    logGoogleError('no se pudo leer la doctora', err);
    return null;
  }
}

async function readDoctorId(c: Ctx): Promise<string | null> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return null;
  }
  if (!body || typeof body !== 'object') return null;
  // Solo doctorId: tenantId/calendarId del body se ignoran a propósito
  // (tenant efectivo y 'primary' mandan; ver cabecera).
  const doctorId = (body as Record<string, unknown>).doctorId;
  if (typeof doctorId !== 'string') return null;
  const trimmed = doctorId.trim();
  if (!trimmed || trimmed.length > MAX_DOCTOR_ID_LENGTH) return null;
  return trimmed;
}

interface DoctorAction {
  tenantId: string;
  doctor: DoctorRow;
}

/**
 * Preludio común de connect/disconnect/sync: rol, tenant, doctorId,
 * existencia en el tenant y permiso sobre esa doctora.
 * requireActive solo en connect (desconectar/sincronizar una doctora
 * inactiva debe seguir siendo posible, sobre todo purgar sus tokens).
 */
async function resolveDoctorAction(
  c: Ctx,
  opts: { requireActive: boolean },
): Promise<DoctorAction | Response> {
  const user = c.get('user');
  if (user.role === 'receptionist') {
    return fail(c, 403, 'Tu rol no puede operar Google Calendar.', 'forbidden');
  }
  const tenantId = requireTenant(c);
  if (typeof tenantId !== 'string') return tenantId;
  const doctorId = await readDoctorId(c);
  if (!doctorId) {
    return fail(c, 400, 'Indica la doctora con doctorId.', 'doctor_required');
  }
  const doctor = await findDoctor(c, tenantId, doctorId);
  if (!doctor || (opts.requireActive && doctor.is_active !== 1)) {
    return fail(c, 404, 'Doctora no encontrada en este consultorio.', 'doctor_not_found');
  }
  if (!canOperateGoogle(user, doctor)) {
    return fail(c, 403, 'No tienes permiso sobre el Google Calendar de esta doctora.', 'forbidden');
  }
  return { tenantId, doctor };
}

async function auditGoogle(
  c: Ctx,
  user: AuthUser,
  tenantId: string,
  action: string,
  doctorId: string,
  metadata?: Record<string, unknown>,
): Promise<void> {
  await audit(c.env.DB, {
    tenantId,
    userId: user.id,
    action,
    entityType: 'google_calendar',
    entityId: doctorId,
    metadata: {
      doctorId,
      actorRole: user.role,
      viaSuperadmin: user.role === 'superadmin',
      ...(metadata ?? {}),
    },
  });
}

async function rateLimitOrNull(
  c: Ctx,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<Response | null> {
  const result = await checkRateLimit(c.env.DB, key, limit, windowSeconds);
  if (result.allowed) return null;
  c.header('Retry-After', String(result.retryAfterSeconds));
  return fail(
    c,
    429,
    'Demasiados intentos seguidos. Espera un momento e inténtalo de nuevo.',
    'rate_limited',
  );
}

/* ------------------------------------------------------------------ */
/* Backfill acotado de citas futuras (REVIEW-GOOGLE P1-5c)             */
/* El adaptador aún no expone backfill/reconciliación; se hace aquí    */
/* con syncAppointment (idempotente por google_event_id determinista,  */
/* repetir nunca duplica). Si el adaptador lo expone, el coordinador   */
/* puede sustituir este helper por esa función.                        */
/* ------------------------------------------------------------------ */

interface BackfillResult {
  attempted: number;
  synced: number;
  failed: number;
}

async function backfillFutureAppointments(
  c: Ctx,
  tenantId: string,
  doctorId: string,
): Promise<BackfillResult> {
  let ids: string[] = [];
  try {
    const placeholders = ACTIVE_APPOINTMENT_STATUSES.map(() => '?').join(', ');
    // Activas futuras (copiar) + canceladas futuras con espejo aún
    // enlazado (limpiar el fantasma si el delete de la cancelación
    // falló en su momento; syncAppointment borra y desenlaza).
    const rows = await c.env.DB.prepare(
      `SELECT id FROM appointments
        WHERE tenant_id = ? AND doctor_id = ? AND starts_at >= ?
          AND (status IN (${placeholders})
               OR (status = 'cancelled' AND google_event_id IS NOT NULL))
        ORDER BY starts_at ASC
        LIMIT ${BACKFILL_LIMIT}`,
    )
      .bind(
        tenantId,
        doctorId,
        new Date().toISOString(),
        ...ACTIVE_APPOINTMENT_STATUSES,
      )
      .all<{ id: string }>();
    ids = (rows.results ?? []).map((r) => r.id).filter((id) => typeof id === 'string');
  } catch (err) {
    logGoogleError('backfill: no se pudieron leer citas futuras', err);
    return { attempted: 0, synced: 0, failed: 0 };
  }
  let synced = 0;
  let failed = 0;
  // Concurrencia acotada: no disparar 100 llamadas a Google a la vez.
  for (let i = 0; i < ids.length; i += 5) {
    const chunk = ids.slice(i, i + 5);
    const results = await Promise.allSettled(
      chunk.map((id) => syncAppointment(c.env, id, 'upsert')),
    );
    let systemic = false;
    for (const result of results) {
      if (
        result.status === 'fulfilled' &&
        (result.value.status === 'synced' || result.value.status === 'deleted')
      ) {
        synced += 1;
      } else {
        failed += 1;
        // Freno sistémico: sin conexión/configuración (refresh muerto,
        // demo) cada cita repetiría el mismo refresh fallido contra
        // Google. Se corta el backfill; las no intentadas cuentan como
        // fallidas para que el resumen siga siendo honesto.
        if (
          result.status === 'fulfilled' &&
          (result.value.status === 'no_connection' ||
            result.value.status === 'not_configured' ||
            result.value.status === 'test_logged')
        ) {
          systemic = true;
        }
      }
    }
    if (systemic) {
      failed += ids.length - (i + chunk.length);
      break;
    }
  }
  return { attempted: ids.length, synced, failed };
}

/* ------------------------------------------------------------------ */
/* GET /status                                                         */
/* ------------------------------------------------------------------ */

interface StatusRow extends DoctorRow {
  conn_calendar_id: string | null;
  conn_encrypted_tokens: string | null;
  conn_status: string | null;
  conn_last_sync_at: string | null;
  busy_slots: number;
}

type DoctorGoogleStatus = 'not_configured' | 'disconnected' | 'connected' | 'error';

/**
 * Estado derivado por doctora. Los tokens cifrados se descifran SOLO en
 * memoria del Worker para detectar clave rotada/corrupción (=> error,
 * reconectar); el valor nunca sale en la respuesta ni en logs.
 */
async function deriveDoctorStatus(
  c: Ctx,
  configured: boolean,
  row: StatusRow,
): Promise<DoctorGoogleStatus> {
  if (!configured) return 'not_configured';
  if (row.conn_status === 'error') return 'error';
  if (row.conn_encrypted_tokens) {
    try {
      const parsed = JSON.parse(
        await decryptToken(c.env, row.conn_encrypted_tokens),
      ) as { refreshToken?: unknown };
      if (
        typeof parsed.refreshToken !== 'string' ||
        !parsed.refreshToken ||
        /\s/.test(parsed.refreshToken)
      ) {
        return 'error';
      }
    } catch {
      return 'error';
    }
    // Tokens descifrables pero fila no 'connected' (disconnected con
    // tokens, disabled, configured): estado inconsistente, hay que
    // desconectar/reconectar; no se finge conectado.
    return row.conn_status === 'connected' ? 'connected' : 'error';
  }
  // 'connected' sin tokens es corrupción, no desconexión limpia.
  return row.conn_status === 'connected' ? 'error' : 'disconnected';
}

googleRouter.get('/status', requireAuth, tenantScope, async (c) => {
  const user = c.get('user');
  if (user.role === 'receptionist') {
    return fail(c, 403, 'Tu rol no puede ver el estado de Google Calendar.', 'forbidden');
  }
  const tenantId = requireTenant(c);
  if (typeof tenantId !== 'string') return tenantId;
  const config = googleConfig(c);

  // Rol doctor: la lista se limita a su propia fila.
  const ownOnly = user.role === 'doctor';
  let rows: StatusRow[] = [];
  try {
    const result = await c.env.DB.prepare(
      `SELECT d.id, d.tenant_id, d.user_id, d.full_name, d.is_active,
              g.calendar_id AS conn_calendar_id,
              g.encrypted_tokens AS conn_encrypted_tokens,
              g.status AS conn_status,
              g.last_sync_at AS conn_last_sync_at,
              (SELECT COUNT(*) FROM external_busy_slots b
                WHERE b.tenant_id = d.tenant_id AND b.doctor_id = d.id
                  AND b.source = 'google_calendar') AS busy_slots
         FROM doctors d
         LEFT JOIN google_calendar_connections g
           ON g.tenant_id = d.tenant_id AND g.doctor_id = d.id
        WHERE d.tenant_id = ?${ownOnly ? ' AND d.user_id = ?' : ''}
        ORDER BY d.sort_order, d.full_name`,
    )
      .bind(...(ownOnly ? [tenantId, user.id] : [tenantId]))
      .all<StatusRow>();
    rows = result.results ?? [];
  } catch (err) {
    // Tabla de conexiones/busy aún sin migrar: se reportan las doctoras
    // como no conectadas en vez de tumbar el panel.
    logGoogleError('status: consulta completa falló, usando doctoras', err);
    try {
      const result = await c.env.DB.prepare(
        `SELECT id, tenant_id, user_id, full_name, is_active FROM doctors
          WHERE tenant_id = ?${ownOnly ? ' AND user_id = ?' : ''}
          ORDER BY sort_order, full_name`,
      )
        .bind(...(ownOnly ? [tenantId, user.id] : [tenantId]))
        .all<DoctorRow>();
      rows = (result.results ?? []).map((d) => ({
        ...d,
        conn_calendar_id: null,
        conn_encrypted_tokens: null,
        conn_status: null,
        conn_last_sync_at: null,
        busy_slots: 0,
      }));
    } catch (err2) {
      logGoogleError('status: no se pudieron leer doctoras', err2);
      rows = [];
    }
  }

  const doctors = await Promise.all(
    rows.map(async (row) => {
      const status = await deriveDoctorStatus(c, config.configured, row);
      const selection = await loadGoogleCalendarSelection(c.env, tenantId, row.id);
      // Salud completa del espejo (frescura busy que bloquea
      // disponibilidad, alerta OAuth preventiva y espejos
      // pendientes) para que el panel avise ANTES de que la agenda
      // se cierre por stale o el refresh token caduque. Se construye
      // campo por campo: jamás tokens (ni cifrados), ni valores de
      // secretos; solo estados, marcas de tiempo y conteos.
      const health = await getGoogleCalendarHealth(c.env, tenantId, row.id);
      return {
        doctorId: row.id,
        doctorName: row.full_name,
        isActive: row.is_active === 1,
        connected: status === 'connected',
        status,
        calendarId: selection.writeCalendarId,
        busyCalendarIds: selection.busyCalendarIds,
        writeCalendarId: selection.writeCalendarId,
        lastSyncAt: row.conn_last_sync_at ?? null,
        busySlots: typeof row.busy_slots === 'number' ? row.busy_slots : 0,
        canOperate: canOperateGoogle(user, row),
        health: {
          busy: {
            applicable: health.busy.applicable,
            fresh: health.busy.fresh,
            blocksAvailability: health.busy.blocksAvailability,
            busySyncedAt: health.busy.busySyncedAt,
            ageMs: health.busy.ageMs,
            maxAgeMs: health.busy.maxAgeMs,
            connectionError: health.busy.connectionError,
            reason: health.busy.reason,
          },
          oauth: {
            connected: health.oauth.connected,
            status: health.oauth.status,
            accessTokenExpiresAt: health.oauth.accessTokenExpiresAt,
            accessTokenExpiresSoon: health.oauth.accessTokenExpiresSoon,
            refreshTokenIssuedAt: health.oauth.refreshTokenIssuedAt,
            refreshTokenAgeDays: health.oauth.refreshTokenAgeDays,
            oauthAlert: health.oauth.oauthAlert,
            reconnectRecommended: health.oauth.reconnectRecommended,
          },
          pendingMirrors: health.pendingMirrors,
          previousWriteCalendarIds: health.previousWriteCalendarIds,
        },
      };
    }),
  );

  return c.json({
    configured: config.configured,
    missing: config.missing,
    redirectUriValid: config.redirectUriValid,
    demoBlocked: config.demoBlocked,
    scopes: [...GOOGLE_SCOPES],
    doctors,
  });
});

/* ------------------------------------------------------------------ */
/* POST /connect                                                       */
/* ------------------------------------------------------------------ */

googleRouter.post('/connect', requireAuth, tenantScope, async (c) => {
  const action = await resolveDoctorAction(c, { requireActive: true });
  if (action instanceof Response) return action;
  const { tenantId, doctor } = action;

  const config = googleConfig(c);
  if (!config.configured) {
    return fail(
      c,
      503,
      config.demoBlocked
        ? 'Google Calendar está desactivado en este despliegue (modo demo o configuración contradictoria): cero salidas externas y la plataforma sigue siendo la fuente de verdad.'
        : 'Google Calendar no está configurado en el servidor; el espejo está desactivado y la plataforma sigue funcionando sin él.',
      'google_not_configured',
      {
        missing: config.missing,
        redirectUriValid: config.redirectUriValid,
        demoBlocked: config.demoBlocked,
      },
    );
  }
  const limited = await rateLimitOrNull(c, `google:connect:${c.get('user').id}`, 10, 600);
  if (limited) return limited;

  const authUrl = await getGoogleAuthUrl(c.env, { tenantId, doctorId: doctor.id });
  if (!authUrl) {
    // Configurado según el chequeo pero sin URL (p. ej. no se pudo firmar
    // el state): honesto 503, nunca un botón que lleva a un error.
    return fail(
      c,
      503,
      config.demoBlocked
        ? 'Google Calendar está desactivado en este despliegue (modo demo o configuración contradictoria): cero salidas externas y la plataforma sigue siendo la fuente de verdad.'
        : 'Google Calendar no está configurado en el servidor; el espejo está desactivado y la plataforma sigue funcionando sin él.',
      'google_not_configured',
      {
        missing: config.missing,
        redirectUriValid: config.redirectUriValid,
        demoBlocked: config.demoBlocked,
      },
    );
  }
  await auditGoogle(c, c.get('user'), tenantId, 'google.connect_start', doctor.id);
  // La UI navega top-level a authUrl; la doctora consiente con SU cuenta.
  return c.json({ authUrl });
});

/* ------------------------------------------------------------------ */
/* GET /callback (check de sesión propio, siempre redirect)            */
/* ------------------------------------------------------------------ */

function callbackRedirect(params: Record<string, string>): Response {
  const qs = new URLSearchParams(params).toString();
  return new Response(null, {
    status: 302,
    headers: {
      Location: `/admin?${qs}#sistema`,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

const CALLBACK_FAILURE_REASONS = new Set([
  'not_configured',
  'doctor_not_found',
  'token_exchange_failed',
  'no_refresh_token',
  'missing_scopes',
  'save_failed',
  'connection_changed',
]);

/**
 * Enum cerrado para ?reason=; jamás se refleja detail ni parámetros de
 * Google en la URL. El adaptador emite `code` cerrado
 * (missing_scopes/no_refresh_token/doctor_not_found/save_failed/
 * token_exchange_failed) y aquí solo se acepta si está en el enum.
 * test_logged (demo explícito o señales demo contradictorias: el
 * adaptador frenó toda salida externa y ni siquiera intentó el
 * intercambio) => not_configured, el mismo código honesto que ya dan
 * status/connect/sync en ese estado; nunca token_exchange_failed,
 * porque no hubo intercambio que pudiera fallar. El detail del
 * adaptador (demo vs. contradicción) no se refleja en URL ni auditoría.
 */
function callbackFailureReason(result: GoogleSyncResult): string {
  const code = (result as { code?: unknown }).code;
  if (typeof code === 'string' && CALLBACK_FAILURE_REASONS.has(code)) return code;
  if (result.status === 'not_configured' || result.status === 'test_logged') {
    return 'not_configured';
  }
  return 'token_exchange_failed';
}

googleRouter.get('/callback', async (c) => {
  // 1. Sesión propia: sin sesión no se intercambia el código y se vuelve
  //    al panel con un motivo accionable (no un 401 JSON tras el consent).
  //    Se pasa c.env para el guard demo fail-closed: una sesión demo fuera
  //    de un despliegue demo explícito se revoca aquí igual que en
  //    requireAuth (este callback no pasa por ese middleware).
  const user = await getSessionUser(c.env.DB, readSessionCookie(c), c.env).catch(() => null);
  if (!user) {
    return callbackRedirect({ google: 'error', reason: 'session_expired' });
  }

  const state = c.req.query('state');
  const verified = await verifyGoogleOAuthState(c.env, state).catch(() => null);

  // 2. Cancelación/error de Google: no se toca DB. Auditoría solo si el
  //    state verifica, pertenece al tenant del usuario (o superadmin) y
  //    el usuario puede operar esa doctora (una receptionist con un
  //    state filtrado no debe poder ensuciar la auditoría).
  if (c.req.query('error')) {
    if (verified && (user.role === 'superadmin' || verified.tenantId === user.tenantId)) {
      const doctor = await findDoctor(c, verified.tenantId, verified.doctorId);
      if (doctor && canOperateGoogle(user, doctor)) {
        await auditGoogle(c, user, verified.tenantId, 'google.connect_cancelled', verified.doctorId);
      }
    }
    return callbackRedirect({ google: 'cancelled' });
  }

  // 3. State HMAC válido y vigente; tenant/doctor SOLO de ahí.
  if (!verified) {
    return callbackRedirect({ google: 'error', reason: 'invalid_state' });
  }

  // 4. Autorización contra el state (P1-2): un admin de otro tenant no
  //    puede vincular el Google de la víctima a su doctora.
  if (user.role !== 'superadmin' && verified.tenantId !== user.tenantId) {
    await auditGoogle(c, user, verified.tenantId, 'google.connect_forbidden', verified.doctorId, {
      userTenantId: user.tenantId,
    });
    return callbackRedirect({ google: 'error', reason: 'forbidden' });
  }
  const doctor = await findDoctor(c, verified.tenantId, verified.doctorId);
  // Inactiva entre connect y callback (ventana del state): no conectar.
  if (!doctor || doctor.is_active !== 1) {
    return callbackRedirect({ google: 'error', reason: 'doctor_not_found' });
  }
  if (!canOperateGoogle(user, doctor)) {
    await auditGoogle(c, user, verified.tenantId, 'google.connect_forbidden', verified.doctorId);
    return callbackRedirect({ google: 'error', reason: 'forbidden' });
  }

  // 5. Código presente y de longitud razonable.
  const code = c.req.query('code') ?? '';
  if (!code || code.length > MAX_OAUTH_CODE_LENGTH || /\s/.test(code)) {
    return callbackRedirect({ google: 'error', reason: 'missing_code' });
  }

  // 6. Intercambio y guardado cifrado (calendarId omitido: 'primary').
  const result = await connectGoogleCalendar(
    c.env,
    { tenantId: verified.tenantId, doctorId: verified.doctorId },
    code,
  );
  if (result.status !== 'synced') {
    const reason = callbackFailureReason(result);
    await auditGoogle(c, user, verified.tenantId, 'google.connect_failed', verified.doctorId, {
      reason,
    });
    return callbackRedirect({ google: 'error', reason });
  }

  await auditGoogle(c, user, verified.tenantId, 'google.connected', verified.doctorId);
  // Backfill de citas futuras y luego busy (P2-1: refrescar ocupados ya
  // con los espejos creados), sin bloquear el redirect.
  const background = (async () => {
    await backfillFutureAppointments(c, verified.tenantId, verified.doctorId);
    await syncBusySlots(c.env, verified.tenantId, verified.doctorId);
  })().catch((err) => {
    logGoogleError('sync tras conectar falló', err);
  });
  try {
    c.executionCtx.waitUntil(background);
  } catch {
    // Sin executionCtx (tests/otros runtimes): la promesa ya corre.
    void background;
  }
  const params: Record<string, string> = { google: 'connected', doctorId: verified.doctorId };
  if (user.role === 'superadmin') params.tenantId = verified.tenantId;
  return callbackRedirect(params);
});

/* ------------------------------------------------------------------ */
/* POST /disconnect                                                    */
/* ------------------------------------------------------------------ */

/**
 * Espejo honesto en integrations para el panel (best-effort): connected
 * solo si alguna doctora del tenant sigue conectada con tokens; en caso
 * contrario disconnected. Sin valores sensibles en config_json.
 */
async function mirrorIntegrationsStatus(c: Ctx, tenantId: string): Promise<void> {
  const now = new Date().toISOString();
  try {
    const row = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM google_calendar_connections
        WHERE tenant_id = ? AND status = 'connected' AND encrypted_tokens IS NOT NULL`,
    )
      .bind(tenantId)
      .first<{ n: number }>();
    await c.env.DB.prepare(
      `INSERT INTO integrations (id, tenant_id, provider, status, config_json, created_at, updated_at)
       VALUES (?, ?, 'google_calendar', ?, ?, ?, ?)
       ON CONFLICT (tenant_id, provider) DO UPDATE SET
         status = excluded.status, config_json = excluded.config_json,
         updated_at = excluded.updated_at`,
    )
      .bind(
        crypto.randomUUID(),
        tenantId,
        (row?.n ?? 0) > 0 ? 'connected' : 'disconnected',
        JSON.stringify({
          note: 'Espejo opcional; tokens cifrados en google_calendar_connections.encrypted_tokens',
        }),
        now,
        now,
      )
      .run();
  } catch {
    /* el panel es secundario; el estado por doctora manda */
  }
}

/**
 * Purga local idempotente (P1-3): tokens, busy slots y
 * doctors.google_calendar_id fuera aunque el adaptador no pueda descifrar
 * (clave rotada/ausente) o responda no_connection. Condicionada al
 * snapshot leído antes de desconectar: si durante la revocación/purga
 * alguien reconectó un grant nuevo, esta purga no lo borra (ni sus
 * bloqueos) y se reporta 'changed'. Batch atómico; si una tabla aún no
 * existe se aplica el resto. 'failed' solo si la purga real falló.
 */
async function purgeGoogleConnection(
  c: Ctx,
  tenantId: string,
  doctorId: string,
  snapshot: string | null,
): Promise<'purged' | 'changed' | 'failed'> {
  const now = new Date().toISOString();
  const noOtherLiveConnection = `(SELECT COUNT(*) FROM google_calendar_connections
     WHERE tenant_id = ? AND doctor_id = ? AND status = 'connected'
       AND encrypted_tokens IS NOT ?) = 0`;
  const stmts = [
    c.env.DB.prepare(
      `UPDATE google_calendar_connections
          SET encrypted_tokens = NULL, calendar_id = NULL, scopes = NULL,
              status = 'disconnected', last_sync_at = NULL, updated_at = ?
        WHERE tenant_id = ? AND doctor_id = ?
          AND encrypted_tokens IS ?`,
    ).bind(now, tenantId, doctorId, snapshot),
    c.env.DB.prepare(
      `DELETE FROM external_busy_slots
        WHERE tenant_id = ? AND doctor_id = ? AND source = 'google_calendar'
          AND ${noOtherLiveConnection}`,
    ).bind(tenantId, doctorId, tenantId, doctorId, snapshot),
    c.env.DB.prepare(
      `UPDATE doctors SET google_calendar_id = NULL, updated_at = ?
        WHERE id = ? AND tenant_id = ? AND ${noOtherLiveConnection}`,
    ).bind(now, doctorId, tenantId, tenantId, doctorId, snapshot),
  ];
  // Sin tabla de conexiones migrada no hay conexión viva que proteger:
  // busy/doctora se purgan incondicional (la guarda por snapshot
  // referencia esa tabla y tronaría).
  const unguardedFallbacks = [
    null,
    c.env.DB.prepare(
      "DELETE FROM external_busy_slots WHERE tenant_id = ? AND doctor_id = ? AND source = 'google_calendar'",
    ).bind(tenantId, doctorId),
    c.env.DB.prepare(
      'UPDATE doctors SET google_calendar_id = NULL, updated_at = ? WHERE id = ? AND tenant_id = ?',
    ).bind(now, doctorId, tenantId),
  ];
  try {
    await c.env.DB.batch(stmts);
  } catch {
    // Batch atómico: si falló no se aplicó nada; reintentar por sentencia
    // tolerando tablas sin migrar (ahí no puede haber tokens que purgar).
    for (const [index, stmt] of stmts.entries()) {
      try {
        await stmt.run();
      } catch (err) {
        if (err instanceof Error && /no such table/i.test(err.message)) {
          const fallback = unguardedFallbacks[index];
          if (fallback) await fallback.run().catch(() => undefined);
          continue;
        }
        logGoogleError('purga de desconexión falló', err);
        return 'failed';
      }
    }
  }
  await clearGoogleCalendarSelection(c.env, tenantId, doctorId);
  await mirrorIntegrationsStatus(c, tenantId);
  const current = await findConnection(c, tenantId, doctorId);
  if (
    current?.status === 'connected' &&
    current.encrypted_tokens &&
    current.encrypted_tokens !== snapshot
  ) {
    return 'changed';
  }
  if (
    current?.status === 'connected' &&
    current.encrypted_tokens &&
    current.encrypted_tokens === snapshot
  ) {
    // Sigue viva la misma conexión que se quería purgar: no se finge.
    return 'failed';
  }
  return 'purged';
}

googleRouter.post('/disconnect', requireAuth, tenantScope, async (c) => {
  const action = await resolveDoctorAction(c, { requireActive: false });
  if (action instanceof Response) return action;
  const { tenantId, doctor } = action;

  // Snapshot antes de revocar: la purga de abajo se condiciona a él
  // para no borrar una reconexión concurrente.
  const before = await findConnection(c, tenantId, doctor.id);
  const snapshot = before?.encrypted_tokens ?? null;
  // Revocación remota best-effort vía adaptador (si puede descifrar);
  // la garantía "desconexión borra tokens" la da la purga local de abajo,
  // también sin secretos Google en el servidor.
  const adapterResult = await disconnectGoogleCalendar(
    c.env,
    tenantId,
    doctor.id,
  ).catch((err) => {
    logGoogleError('disconnect del adaptador falló', err);
    return null;
  });
  if (adapterResult?.code === 'connection_changed') {
    return fail(
      c,
      409,
      'La conexión con Google cambió durante la desconexión (reconexión concurrente); no se borró la conexión nueva. Revisa el estado actual.',
      'google_connection_changed',
    );
  }
  const purged = await purgeGoogleConnection(c, tenantId, doctor.id, snapshot);
  if (purged === 'changed') {
    return fail(
      c,
      409,
      'La conexión con Google cambió durante la desconexión (reconexión concurrente); no se borró la conexión nueva. Revisa el estado actual.',
      'google_connection_changed',
    );
  }
  if (purged !== 'purged') {
    return fail(
      c,
      500,
      'No se pudo borrar la conexión local de Google. Inténtalo de nuevo.',
      'disconnect_failed',
    );
  }
  await auditGoogle(c, c.get('user'), tenantId, 'google.disconnected', doctor.id);
  const demoBlocked = isDemo(c.env) || hasContradictoryDemoSignals(c.env);
  return c.json({
    ok: true,
    status: 'disconnected',
    demoBlocked,
    detail: demoBlocked
      ? 'Google Calendar desconectado localmente: tokens y bloqueos borrados de la plataforma y los horarios que Google bloqueaba quedan libres. En este despliegue (modo demo o configuración contradictoria) NO se intentó la revocación remota en Google (cero salidas externas): si el acceso sigue vivo en la cuenta de la doctora, hay que revocarlo desde su cuenta de Google. Los eventos ya copiados a Google no se borran de ahí. Las citas de la plataforma no se tocan.'
      : 'Google Calendar desconectado: tokens y bloqueos borrados de la plataforma; los horarios que Google bloqueaba quedan libres. Los eventos ya copiados a Google no se borran de ahí, pero dejan de actualizarse. Las citas de la plataforma no se tocan.',
  });
});

/* ------------------------------------------------------------------ */
/* POST /sync ("Sincronizar ahora", prueba real de conexión)           */
/* ------------------------------------------------------------------ */

interface ConnectionRow {
  calendar_id: string | null;
  encrypted_tokens: string | null;
  status: string;
  last_sync_at: string | null;
}

async function findConnection(
  c: Ctx,
  tenantId: string,
  doctorId: string,
): Promise<ConnectionRow | null> {
  try {
    const row = await c.env.DB.prepare(
      `SELECT calendar_id, encrypted_tokens, status, last_sync_at
         FROM google_calendar_connections
        WHERE tenant_id = ? AND doctor_id = ?`,
    )
      .bind(tenantId, doctorId)
      .first<ConnectionRow>();
    return row ?? null;
  } catch {
    return null;
  }
}

/**
 * Veredicto cuando el adaptador reporta no_connection pese a que el
 * pre-chequeo vio fila 'connected' con tokens. El adaptador ya marca
 * 'error' si su refresh muere con invalid_grant (también vía cron);
 * esta sonda mínima clasifica el resto para la respuesta del sync
 * manual. Solo se lee el campo `error` y se compara contra el literal
 * invalid_grant; error_description se descarta sin guardar, responder
 * ni loguear. Si la sonda refresca bien y Google rota el refresh
 * token, el nuevo se guarda cifrado (condicional, sin resucitar una
 * desconexión ni pisar una reconexión concurrente): descartarlo
 * dejaría guardado un refresh token ya invalidado por la rotación.
 * - invalid_grant: refresh token muerto (revocado/caducado): definitivo.
 * - unusable_tokens: tokens indescifrables o sin refresh token: definitivo.
 * - transient: red, 5xx, invalid_client (config del servidor) o refresh
 *   que en la sonda sí funciona: NO se marca error, se puede reintentar.
 */
type RefreshFailureVerdict = 'invalid_grant' | 'unusable_tokens' | 'transient';

async function classifyRefreshFailure(
  c: Ctx,
  tenantId: string,
  doctorId: string,
  connection: ConnectionRow,
): Promise<RefreshFailureVerdict> {
  // Mismo freno que el adaptador: en demo/contradicción cero salidas
  // externas, la sonda tampoco sale (el gate de /sync ya lo impide).
  if (!isGoogleConfigured(c.env)) return 'transient';
  if (!connection.encrypted_tokens) return 'unusable_tokens';
  let refreshToken: string;
  try {
    const parsed = JSON.parse(
      await decryptToken(c.env, connection.encrypted_tokens),
    ) as { refreshToken?: unknown };
    if (
      typeof parsed.refreshToken !== 'string' ||
      !parsed.refreshToken ||
      /\s/.test(parsed.refreshToken)
    ) {
      return 'unusable_tokens';
    }
    refreshToken = parsed.refreshToken;
  } catch {
    return 'unusable_tokens';
  }
  const clientId = c.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = c.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return 'transient';
  try {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json().catch(() => null)) as {
      error?: unknown;
      access_token?: unknown;
      refresh_token?: unknown;
      expires_in?: unknown;
    } | null;
    if (res.ok) {
      const rotated =
        typeof data?.refresh_token === 'string' &&
        data.refresh_token &&
        !/\s/.test(data.refresh_token)
          ? data.refresh_token
          : null;
      if (
        rotated &&
        rotated !== refreshToken &&
        typeof data?.access_token === 'string' &&
        data.access_token &&
        !/\s/.test(data.access_token)
      ) {
        const expiresIn =
          typeof data?.expires_in === 'number' &&
          Number.isFinite(data.expires_in) &&
          data.expires_in > 0
            ? Math.min(data.expires_in, 86_400)
            : 3600;
        try {
          const encrypted = await encryptToken(
            c.env,
            JSON.stringify({
              accessToken:
                typeof data?.access_token === 'string' ? data.access_token : '',
              refreshToken: rotated,
              expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
            }),
          );
          await c.env.DB.prepare(
            `UPDATE google_calendar_connections
                SET encrypted_tokens = ?, updated_at = ?
              WHERE tenant_id = ? AND doctor_id = ?
                AND status = 'connected' AND encrypted_tokens = ?`,
          )
            .bind(
              encrypted,
              new Date().toISOString(),
              tenantId,
              doctorId,
              connection.encrypted_tokens,
            )
            .run();
        } catch (err) {
          logGoogleError('no se pudo guardar el refresh rotado', err);
        }
      }
      return 'transient';
    }
    return res.status === 400 && data?.error === 'invalid_grant'
      ? 'invalid_grant'
      : 'transient';
  } catch {
    return 'transient';
  }
}

/**
 * Estado honesto persistente: la conexión pasa a 'error' (el panel pide
 * reconectar y /status deja de fingir 'connected'). Los tokens cifrados
 * se conservan hasta desconectar/reconectar; last_sync_at queda como la
 * última sincronización buena. Solo desde 'connected' y con los mismos
 * tokens del pre-chequeo (snapshot): si durante el sync alguien
 * desconectó y reconectó, el veredicto era del grant viejo y no debe
 * marcar en error la conexión nueva.
 */
async function markConnectionError(
  c: Ctx,
  tenantId: string,
  doctorId: string,
  encryptedSnapshot: string | null,
): Promise<boolean> {
  let marked = false;
  try {
    const result = await c.env.DB.prepare(
      `UPDATE google_calendar_connections
          SET status = 'error', updated_at = ?
        WHERE tenant_id = ? AND doctor_id = ? AND status = 'connected'
          AND encrypted_tokens = ?`,
    )
      .bind(new Date().toISOString(), tenantId, doctorId, encryptedSnapshot)
      .run();
    marked = (result?.meta?.changes ?? 0) > 0;
  } catch (err) {
    logGoogleError('no se pudo marcar la conexión en error', err);
    return false;
  }
  if (marked) await mirrorIntegrationsStatus(c, tenantId);
  return marked;
}


/* ------------------------------------------------------------------ */
/* GET/POST /calendars (selector multi-calendario)                     */
/* ------------------------------------------------------------------ */

async function resolveDoctorQuery(c: Ctx): Promise<DoctorAction | Response> {
  const user = c.get('user');
  if (user.role === 'receptionist') {
    return fail(c, 403, 'Tu rol no puede operar Google Calendar.', 'forbidden');
  }
  const tenantId = requireTenant(c);
  if (typeof tenantId !== 'string') return tenantId;
  const doctorId = c.req.query('doctorId')?.trim() ?? '';
  if (!doctorId || doctorId.length > MAX_DOCTOR_ID_LENGTH) {
    return fail(c, 400, 'Indica la doctora con doctorId.', 'doctor_required');
  }
  const doctor = await findDoctor(c, tenantId, doctorId);
  if (!doctor) {
    return fail(c, 404, 'Doctora no encontrada en este consultorio.', 'doctor_not_found');
  }
  if (!canOperateGoogle(user, doctor)) {
    return fail(c, 403, 'No tienes permiso sobre el Google Calendar de esta doctora.', 'forbidden');
  }
  return { tenantId, doctor };
}

googleRouter.get('/calendars', requireAuth, tenantScope, async (c) => {
  const action = await resolveDoctorQuery(c);
  if (action instanceof Response) return action;
  const { tenantId, doctor } = action;
  const config = googleConfig(c);
  if (!config.configured) {
    return fail(c, 503, 'Google Calendar no está configurado en el servidor.', 'google_not_configured', {
      missing: config.missing, redirectUriValid: config.redirectUriValid, demoBlocked: config.demoBlocked,
    });
  }
  const result = await listGoogleCalendars(c.env, tenantId, doctor.id);
  if (result.status !== 'synced') {
    const code = 'code' in result ? result.code : undefined;
    return fail(
      c,
      result.status === 'no_connection' ? 409 : 502,
      result.detail,
      code === 'missing_calendar_list_scope'
        ? 'google_calendar_list_scope_missing'
        : result.status === 'no_connection' ? 'no_connection' : 'google_calendar_list_failed',
    );
  }
  return c.json({ calendars: result.calendars, selection: result.selection });
});

googleRouter.post('/calendars', requireAuth, tenantScope, async (c) => {
  let body: Record<string, unknown> = {};
  try {
    const parsed = await c.req.json();
    if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
  } catch { /* doctor_required abajo */ }
  const user = c.get('user');
  if (user.role === 'receptionist') {
    return fail(c, 403, 'Tu rol no puede operar Google Calendar.', 'forbidden');
  }
  const tenantId = requireTenant(c);
  if (typeof tenantId !== 'string') return tenantId;
  const doctorId = typeof body.doctorId === 'string' ? body.doctorId.trim() : '';
  if (!doctorId || doctorId.length > MAX_DOCTOR_ID_LENGTH) {
    return fail(c, 400, 'Indica la doctora con doctorId.', 'doctor_required');
  }
  const doctor = await findDoctor(c, tenantId, doctorId);
  if (!doctor) return fail(c, 404, 'Doctora no encontrada en este consultorio.', 'doctor_not_found');
  if (!canOperateGoogle(user, doctor)) {
    return fail(c, 403, 'No tienes permiso sobre el Google Calendar de esta doctora.', 'forbidden');
  }
  const busyRaw = body.busyCalendarIds;
  const writeRaw = body.writeCalendarId;
  if (
    !Array.isArray(busyRaw) || busyRaw.length < 1 || busyRaw.length > 20 ||
    !busyRaw.every(isValidGoogleCalendarId) ||
    !isValidGoogleCalendarId(writeRaw)
  ) {
    return fail(c, 400, 'Elige al menos un calendario de bloqueo y un calendario destino válidos.', 'invalid_calendar_selection');
  }
  const busyCalendarIds = [...new Set(busyRaw as string[])];
  const writeCalendarId = writeRaw as string;
  const config = googleConfig(c);
  if (!config.configured) {
    return fail(c, 503, 'Google Calendar no está configurado en el servidor.', 'google_not_configured', {
      missing: config.missing, redirectUriValid: config.redirectUriValid, demoBlocked: config.demoBlocked,
    });
  }
  // Validar contra la cuenta real: ids inventados/ajenos no se guardan
  // y el destino debe permitir escritura (owner/writer).
  const listed = await listGoogleCalendars(c.env, tenantId, doctor.id);
  if (listed.status !== 'synced') {
    const code = 'code' in listed ? listed.code : undefined;
    return fail(
      c,
      listed.status === 'no_connection' ? 409 : 502,
      listed.detail,
      code === 'missing_calendar_list_scope'
        ? 'google_calendar_list_scope_missing'
        : listed.status === 'no_connection' ? 'no_connection' : 'google_calendar_list_failed',
    );
  }
  // Identidad sin importar capitalización: Google resuelve el id a
  // su clave real, así que 'Primary' o el correo en otra
  // capitalización son el mismo calendario, no uno inventado.
  const byKey = new Map(
    listed.calendars.map((cal) => [cal.id.toLowerCase(), cal]),
  );
  const primaryCal = listed.calendars.find((cal) => cal.primary);
  // 'primary' es alias válido aunque la lista traiga el correo como id.
  const known = (id: string) =>
    id.toLowerCase() === 'primary' ? !!primaryCal : byKey.has(id.toLowerCase());
  const writeCal = writeCalendarId.toLowerCase() === 'primary'
    ? primaryCal
    : byKey.get(writeCalendarId.toLowerCase());
  if (
    !busyCalendarIds.every(known) || !writeCal ||
    !['owner', 'writer'].includes(writeCal.accessRole)
  ) {
    return fail(c, 400, 'Algún calendario elegido no existe en la cuenta conectada o el destino no permite escritura.', 'invalid_calendar_selection');
  }
  // Canonicalizar contra la lista real antes de guardar: alias
  // primary + su correo en busy rompía freeBusy fail-closed, un
  // destino fuera de busy dejaba los espejos invisibles para el
  // bloqueo, y cambiar solo la representación del destino registraba
  // una migración fantasma que borraba los espejos vigentes. La
  // selección efectiva (ya canonicalizada) es la que se responde.
  const previousSelection = await loadGoogleCalendarSelection(
    c.env, tenantId, doctor.id,
  );
  const selection = canonicalizeGoogleCalendarSelection(
    { busyCalendarIds, writeCalendarId },
    listed.calendars,
    previousSelection,
  );
  const saved = await saveGoogleCalendarSelection(
    c.env, tenantId, doctor.id, selection,
    { primaryCalendarId: primaryCal?.id ?? null },
  );
  if (!saved) {
    return fail(c, 500, 'No se pudo guardar la selección de calendarios.', 'google_calendar_save_failed');
  }
  const sync = await syncBusySlots(c.env, tenantId, doctor.id);
  await auditGoogle(c, user, tenantId, 'google.calendars_selected', doctor.id, {
    busyCalendars: selection.busyCalendarIds.length,
    writeCalendarIsPrimary:
      selection.writeCalendarId === 'primary' ||
      (!!primaryCal &&
        selection.writeCalendarId.toLowerCase() === primaryCal.id.toLowerCase()),
    syncOk: sync.status === 'synced',
  });
  return c.json({
    ok: true,
    selection,
    busySlots: sync.count ?? null,
    syncOk: sync.status === 'synced',
    detail: sync.status === 'synced'
      ? 'Calendarios guardados y bloqueos sincronizados.'
      : 'Calendarios guardados, pero la sincronización de bloqueos falló; los bloqueos previos quedan intactos y se reintentará.',
  });
});

googleRouter.post('/sync', requireAuth, tenantScope, async (c) => {
  const action = await resolveDoctorAction(c, { requireActive: false });
  if (action instanceof Response) return action;
  const { tenantId, doctor } = action;

  const config = googleConfig(c);
  if (!config.configured) {
    return fail(
      c,
      503,
      config.demoBlocked
        ? 'Google Calendar está desactivado en este despliegue (modo demo o configuración contradictoria): cero salidas externas, no hay nada que sincronizar.'
        : 'Google Calendar no está configurado en el servidor; no hay nada que sincronizar.',
      'google_not_configured',
      {
        missing: config.missing,
        redirectUriValid: config.redirectUriValid,
        demoBlocked: config.demoBlocked,
      },
    );
  }
  const connection = await findConnection(c, tenantId, doctor.id);
  if (!connection || connection.status !== 'connected' || !connection.encrypted_tokens) {
    return fail(
      c,
      409,
      connection?.status === 'error'
        ? 'La conexión con Google está en error; hay que reconectar el calendario de la doctora.'
        : 'La doctora no ha conectado su Google Calendar; no hay nada que sincronizar.',
      'no_connection',
    );
  }
  const limited = await rateLimitOrNull(
    c,
    `google:sync:${tenantId}:${doctor.id}`,
    1,
    60,
  );
  if (limited) return limited;

  // Backfill/reconciliación de citas futuras primero y busy después
  // (P2-1); el busy es fail-closed en el adaptador: si Google falla, los
  // bloqueos previos quedan intactos y aquí se responde 502 honesto.
  const backfill = await backfillFutureAppointments(c, tenantId, doctor.id);
  const result = await syncBusySlots(c.env, tenantId, doctor.id);
  // no_connection aquí ya no es "nunca conectó" (el pre-chequeo vio la
  // fila connected con tokens): es refresh/descifrado fallido. Se
  // clasifica sin filtrar detalle; solo lo definitivo marca 'error'.
  let refreshReason: 'invalid_grant' | 'unusable_tokens' | 'refresh_transient' | null =
    null;
  if (result.status === 'no_connection') {
    // Si el adaptador ya marcó 'error' durante este sync fue por
    // invalid_grant (es la única vía que marca error ahí): no se
    // re-golpea el endpoint de tokens con una sonda sobre un grant
    // muerto ya clasificado. La sonda solo corre si la fila sigue
    // 'connected' (descifrado imposible o fallo transitorio).
    const fresh = await findConnection(c, tenantId, doctor.id);
    const verdict: RefreshFailureVerdict =
      fresh?.status === 'error'
        ? 'invalid_grant'
        : await classifyRefreshFailure(c, tenantId, doctor.id, connection);
    if (verdict === 'transient') {
      refreshReason = 'refresh_transient';
    } else {
      refreshReason = verdict;
      const marked = await markConnectionError(
        c,
        tenantId,
        doctor.id,
        connection.encrypted_tokens,
      );
      // Solo se anuncia la marca si aplicó o si el adaptador ya la
      // había marcado en este sync: si una reconexión ganó la carrera,
      // la conexión nueva no quedó en error y no se anuncia.
      if (marked || fresh?.status === 'error') {
        logGoogleCode('conexión marcada en error, requiere reconectar', verdict);
      }
    }
  }
  await auditGoogle(c, c.get('user'), tenantId, 'google.sync_manual', doctor.id, {
    ok: result.status === 'synced',
    busySlots: result.count ?? null,
    appointmentsSynced: backfill.synced,
    appointmentsFailed: backfill.failed,
    ...(refreshReason ? { reason: refreshReason } : {}),
  });
  if (result.status === 'no_connection') {
    if (refreshReason === 'refresh_transient') {
      return fail(
        c,
        502,
        'No se pudo renovar el acceso a Google en este intento; la conexión sigue registrada y los bloqueos previos quedan intactos. Reintenta en unos minutos y, si persiste, reconecta el calendario de la doctora.',
        'google_sync_failed',
        {
          ok: false,
          appointmentsSynced: backfill.synced,
          appointmentsFailed: backfill.failed,
        },
      );
    }
    return fail(
      c,
      409,
      'Google ya no acepta el acceso guardado de la doctora (pudo revocarse o caducar); la conexión quedó marcada en error. Reconecta su calendario para volver a sincronizar.',
      'google_reconnect_required',
      {
        ok: false,
        status: 'error',
        appointmentsSynced: backfill.synced,
        appointmentsFailed: backfill.failed,
      },
    );
  }
  if (result.status === 'not_configured') {
    return fail(
      c,
      503,
      'Google Calendar no está configurado en el servidor; no hay nada que sincronizar.',
      'google_not_configured',
      {
        missing: config.missing,
        redirectUriValid: config.redirectUriValid,
        demoBlocked: config.demoBlocked,
      },
    );
  }
  if (result.status !== 'synced') {
    return fail(c, 502, result.detail, 'google_sync_failed', {
      ok: false,
      appointmentsSynced: backfill.synced,
      appointmentsFailed: backfill.failed,
    });
  }
  const after = await findConnection(c, tenantId, doctor.id);
  return c.json({
    ok: true,
    busySlots: result.count ?? 0,
    lastSyncAt: after?.last_sync_at ?? new Date().toISOString(),
    appointmentsSynced: backfill.synced,
    appointmentsFailed: backfill.failed,
    detail:
      backfill.failed > 0
        ? `${result.detail} ${backfill.synced} citas futuras reconciliadas; ${backfill.failed} no se pudieron reconciliar y se reintentarán en la próxima sincronización.`
        : `${result.detail} ${backfill.synced} citas futuras reconciliadas con el calendario de la doctora.`,
  });
});
