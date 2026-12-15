/**
 * Google Calendar como ESPEJO OPCIONAL (decisión de Pandito 2026-12-07).
 *
 * La plataforma es la fuente de verdad:
 * - Lectura: freebusy del calendario de la doctora se copia a
 *   `external_busy_slots` (source='google_calendar') para bloquear esos
 *   horarios en la disponibilidad.
 * - Escritura: las citas de la plataforma se copian a Google
 *   (crear/actualizar/borrar al reagendar/cancelar), idempotente por
 *   `google_event_id` determinista derivado del id de la cita.
 *
 * Seguridad:
 * - Scopes mínimos: calendar.events (escribir eventos) +
 *   calendar.freebusy (ocupado/libre sin ver detalles).
 * - Tokens OAuth cifrados AES-GCM (v1.<ivB64>.<cipherB64>) con
 *   TOKEN_ENCRYPTION_KEY y guardados en
 *   google_calendar_connections.encrypted_tokens (migración 0002, una fila
 *   por tenant+doctora); nunca en claro en D1 ni en el repo.
 * - Sin GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET/GOOGLE_REDIRECT_URI o sin
 *   TOKEN_ENCRYPTION_KEY fuerte (>=32 sin contar espacios): adaptador
 *   desactivado; sync/connect reportan
 *   not_configured y no sale nada a Google. Única excepción:
 *   disconnectGoogleCalendar siempre purga lo local y, si los tokens
 *   guardados aún se pueden descifrar, intenta la revocación remota
 *   best-effort (revocar no necesita client_secret y dejar el grant
 *   vivo sería peor). La plataforma funciona sin Google.
 *
 * Multi-calendario:
 * - freeBusy consulta TODOS los calendarios de bloqueo configurados
 *   por doctora (busy_calendar_ids en integrations.config_json) y los
 *   eventos espejo se escriben en UN destino (write_calendar_id).
 * - Sin configuración nueva el comportamiento es el histórico:
 *   bloqueo y escritura en `primary`. Así la ocupación puede vivir
 *   en un secundario (p. ej. GINECOLOGIA INTEGRAL) sin perder bloqueos,
 *   eligiendo ese calendario en el panel tras conectar.
 * - Listar calendarios pide calendar.calendarlist.readonly; es
 *   OPCIONAL para conexiones viejas (sin ese scope el espejo sigue
 *   operando en primary/config guardada y el panel pide reconectar
 *   solo para poder listar/elegir).
 * - Tampoco se verifica que la cuenta que consiente sea la del
 *   consultorio (no hay login_hint ni correo esperado): consentir con
 *   otra cuenta conecta el primary de esa otra cuenta.
 * - freeBusy solo ve intervalos ocupados opacos: eventos de todo el
 *   día marcados "libre" (default en Google) no bloquean. Vacaciones
 *   como evento all-day transparente no frenan la reserva.
 * - Los eventos espejo son opacos a propósito (la doctora ve su
 *   horario ocupado en Google), así que freeBusy los devuelve como
 *   busy y external_busy_slots incluye la propia cita. Mitigación:
 *   syncAppointment refresca busy tras un update/delete exitoso, así
 *   el fantasma del horario viejo se limpia sin esperar al cron; un
 *   reagendado que traslape el horario anterior aún puede chocar
 *   contra el busy propio ANTES de guardarse (la disponibilidad no
 *   excluye el ocupado externo de la propia cita). Hacerlos
 *   transparentes evitaría el eco pero mostraría "libre" en Google;
 *   es decisión de producto, no se cambia en silencio.
 * - Demo explícito o señales demo contradictorias (isDemo /
 *   hasContradictoryDemoSignals en types.ts, misma política fail-closed
 *   que Messenger/Resend): cero salidas externas. Aunque hubiera
 *   credenciales y conexión guardada NO se hace freeBusy, ni se crean/
 *   actualizan/borran eventos, ni se intercambia/refresca/revoca token
 *   OAuth; sync/connect reportan test_logged honesto y getGoogleAuthUrl
 *   devuelve null. Desconectar sí purga lo local (tokens/bloqueos) sin
 *   intentar la revocación remota. Producción sin contradicción
 *   conserva el comportamiento real.
 */
import {
  hasContradictoryDemoSignals,
  isDemo,
  newId,
  nowIso,
  tenantTimezone,
  type IntegrationEnv,
} from './types';

/**
 * Nombre de error seguro para logs: solo identificador de clase simple.
 * Nunca el objeto/mensaje/stack (pueden ecoar tokens o PII) ni un
 * `name` artesanal con texto libre. Mismo criterio que routes/google.
 */
function safeErrorName(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  return /^[A-Z][A-Za-z0-9]{0,63}$/.test(name) ? name : 'error_desconocido';
}

export const GOOGLE_REQUIRED_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.freebusy',
];
export const GOOGLE_CALENDAR_LIST_SCOPE =
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly';
/** Scopes pedidos al consentir; calendarlist es opcional al validar. */
export const GOOGLE_SCOPES = [
  ...GOOGLE_REQUIRED_SCOPES,
  GOOGLE_CALENDAR_LIST_SCOPE,
];

export interface GoogleCalendarSelection {
  busyCalendarIds: string[];
  writeCalendarId: string;
}
export const DEFAULT_GOOGLE_CALENDAR_SELECTION: GoogleCalendarSelection = {
  busyCalendarIds: ['primary'],
  writeCalendarId: 'primary',
};
const MAX_BUSY_CALENDARS = 20;
/** ID de calendario Google: primary, correo o id@group.calendar.google.com. */
export function isValidGoogleCalendarId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= 256 &&
    value === value.trim() &&
    !/[\s/\\?#]/.test(value)
  );
}
export function normalizeGoogleCalendarSelection(
  raw: unknown,
): GoogleCalendarSelection {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const busyRaw = Array.isArray(obj.busy_calendar_ids)
    ? obj.busy_calendar_ids
    : Array.isArray(obj.busyCalendarIds)
      ? obj.busyCalendarIds
      : [];
  const busy = [...new Set(busyRaw.filter(isValidGoogleCalendarId))].slice(
    0,
    MAX_BUSY_CALENDARS,
  );
  const writeRaw = obj.write_calendar_id ?? obj.writeCalendarId;
  return {
    busyCalendarIds: busy.length ? busy : ['primary'],
    writeCalendarId: isValidGoogleCalendarId(writeRaw) ? writeRaw : 'primary',
  };
}
function selectionFromConfigJson(
  configJson: string | null | undefined,
  doctorId: string,
): GoogleCalendarSelection {
  try {
    const parsed = configJson ? JSON.parse(configJson) : null;
    const calendars =
      parsed && typeof parsed === 'object' ? parsed.calendars : null;
    const entry =
      calendars && typeof calendars === 'object'
        ? calendars[doctorId]
        : null;
    return normalizeGoogleCalendarSelection(entry);
  } catch {
    return { ...DEFAULT_GOOGLE_CALENDAR_SELECTION };
  }
}
export async function loadGoogleCalendarSelection(
  env: IntegrationEnv,
  tenantId: string,
  doctorId: string,
): Promise<GoogleCalendarSelection> {
  try {
    const row = await env.DB.prepare(
      `SELECT config_json FROM integrations
        WHERE tenant_id = ? AND provider = 'google_calendar'`,
    )
      .bind(tenantId)
      .first<{ config_json: string | null }>();
    return selectionFromConfigJson(row?.config_json, doctorId);
  } catch {
    return { ...DEFAULT_GOOGLE_CALENDAR_SELECTION };
  }
}
export async function saveGoogleCalendarSelection(
  env: IntegrationEnv,
  tenantId: string,
  doctorId: string,
  selection: GoogleCalendarSelection,
): Promise<boolean> {
  const clean = normalizeGoogleCalendarSelection({
    busy_calendar_ids: selection.busyCalendarIds,
    write_calendar_id: selection.writeCalendarId,
  });
  try {
    const row = await env.DB.prepare(
      `SELECT config_json, status FROM integrations
        WHERE tenant_id = ? AND provider = 'google_calendar'`,
    )
      .bind(tenantId)
      .first<{ config_json: string | null; status: string }>();
    let config: Record<string, unknown> = {};
    try {
      const parsed = row?.config_json ? JSON.parse(row.config_json) : null;
      if (parsed && typeof parsed === 'object') config = parsed;
    } catch { /* config corrupta: se reemplaza */ }
    const calendars =
      config.calendars && typeof config.calendars === 'object'
        ? { ...(config.calendars as Record<string, unknown>) }
        : {};
    calendars[doctorId] = {
      busy_calendar_ids: clean.busyCalendarIds,
      write_calendar_id: clean.writeCalendarId,
    };
    config = {
      ...config,
      note: 'Espejo opcional; tokens cifrados en google_calendar_connections.encrypted_tokens',
      calendars,
    };
    await env.DB.prepare(
      `INSERT INTO integrations (id, tenant_id, provider, status, config_json, created_at, updated_at)
       VALUES (?, ?, 'google_calendar', ?, ?, ?, ?)
       ON CONFLICT (tenant_id, provider) DO UPDATE SET
         config_json = excluded.config_json,
         updated_at = excluded.updated_at`,
    )
      .bind(
        newId(), tenantId, row?.status ?? 'disconnected',
        JSON.stringify(config), nowIso(), nowIso(),
      )
      .run();
    // Puntero visible de la doctora = destino de escritura elegido.
    await env.DB.prepare(
      'UPDATE doctors SET google_calendar_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ?',
    ).bind(clean.writeCalendarId, nowIso(), doctorId, tenantId).run()
      .catch(() => undefined);
    return true;
  } catch (err) {
    console.error(`[google-calendar] no se pudo guardar selección (${safeErrorName(err)}).`);
    return false;
  }
}

export type GoogleStatus =
  | 'synced'
  | 'deleted'
  | 'not_configured'
  | 'no_connection'
  | 'failed'
  /** Demo/contradicción: registrado como prueba, cero salidas a Google. */
  | 'test_logged';

export interface GoogleSyncResult {
  status: GoogleStatus;
  detail: string;
  googleEventId?: string;
  count?: number;
  /**
   * Código cerrado y sin detalle de Google para que las rutas mapeen a
   * su enum de ?reason= sin reflejar `detail` en URL/auditoría.
   */
  code?:
    | 'missing_scopes'
    | 'no_refresh_token'
    | 'doctor_not_found'
    | 'save_failed'
    | 'connection_changed'
    | 'token_exchange_failed';
}

/** Longitud mínima de TOKEN_ENCRYPTION_KEY (misma regla que las rutas). */
export const MIN_TOKEN_ENCRYPTION_KEY_LENGTH = 32;

/**
 * Credenciales presentes y utilizables (vacío/solo-espacios no configura
 * nada; clave de cifrado débil tampoco). La exigencia de >=32 vive AQUÍ,
 * no solo en las rutas admin: cron/booking llaman al adaptador directo y
 * una clave débil cargada en el Worker no debe sincronizar por esa vía.
 * Id/secret/redirect con espacios INTERNOS (secreto mal copiado, p. ej.
 * con un salto de línea en medio) tampoco configuran: Google los
 * rechazaría siempre y reportar "configurado" sería mentir
 * (configured = puede operar de verdad). La clave de cifrado sí puede
 * llevar espacios internos (frase de paso para derivar AES), pero los
 * espacios NO cuentan para el mínimo de 32: "a" + 30 espacios + "b"
 * mide 32 y es una clave de 2 caracteres, no una frase de paso.
 * Única excepción: disconnectGoogleCalendar no pasa por
 * este chequeo, para poder descifrar con la clave (débil o no) que
 * cifró los tokens guardados, revocar el grant y purgar lo local.
 */
function usableCredential(value: string | undefined): boolean {
  const trimmedValue = value?.trim() ?? '';
  return trimmedValue.length > 0 && !/\s/.test(trimmedValue);
}

/** Caracteres que no son espacio: los espacios no dan entropía. */
function nonWhitespaceLength(value: string | undefined): number {
  return (value ?? '').replace(/\s/g, '').length;
}

function googleCredentialsPresent(env: IntegrationEnv): boolean {
  return Boolean(
    usableCredential(env.GOOGLE_CLIENT_ID) &&
      usableCredential(env.GOOGLE_CLIENT_SECRET) &&
      usableCredential(env.GOOGLE_REDIRECT_URI) &&
      nonWhitespaceLength(env.TOKEN_ENCRYPTION_KEY) >=
        MIN_TOKEN_ENCRYPTION_KEY_LENGTH,
  );
}

/** Secreto sin espacios de borde (un \n al cargar el secret no rompe). */
function trimmed(value: string | undefined): string {
  return value?.trim() ?? '';
}

/**
 * ¿Configurado PARA SINCRONIZAR DE VERDAD? En demo explícito o con
 * señales demo contradictorias es false aunque existan credenciales y
 * conexión: quien consulte esto (cron/panel/rutas) no debe prometer un
 * sync que este adaptador va a registrar solo como prueba.
 */
export function isGoogleConfigured(env: IntegrationEnv): boolean {
  return (
    googleCredentialsPresent(env) &&
    !isDemo(env) &&
    !hasContradictoryDemoSignals(env)
  );
}

const NOT_CONFIGURED: GoogleSyncResult = {
  status: 'not_configured',
  detail:
    'Google Calendar no configurado (faltan GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET/GOOGLE_REDIRECT_URI/TOKEN_ENCRYPTION_KEY); espejo desactivado, la plataforma sigue siendo la fuente de verdad.',
};

/** Demo explícito o contradicción: cero salidas externas a Google. */
function externalCallsBlocked(env: IntegrationEnv): boolean {
  return isDemo(env) || hasContradictoryDemoSignals(env);
}

/**
 * Resultado honesto cuando el freno demo/contradicción bloquea una
 * salida a Google: test_logged (nunca synced/deleted fingido), con el
 * motivo en detail. Sin PII en el log: ni tenant/doctora ni ids.
 */
function blockedResult(env: IntegrationEnv, action: string): GoogleSyncResult {
  console.log(
    isDemo(env)
      ? '[google-calendar:test-adapter] NO sincronizado (modo demo explícito).'
      : '[google-calendar:test-adapter] NO sincronizado (señales demo contradictorias).',
  );
  return {
    status: 'test_logged',
    detail: isDemo(env)
      ? `Modo demo explícito: NO se realizó ${action} en Google Calendar (cero salidas externas, aunque exista configuración o conexión guardada); la plataforma sigue siendo la fuente de verdad.`
      : `Señales demo contradictorias (DEMO_MODE/APP_ENV): NO se realizó ${action} en Google Calendar hasta corregir la configuración (cero salidas externas); la plataforma sigue siendo la fuente de verdad.`,
  };
}

/* ------------------------------------------------------------------ */
/* Cifrado de tokens (AES-GCM)                                         */
/* ------------------------------------------------------------------ */

function b64encode(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function b64decode(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Deriva la clave AES-256 desde el secreto (SHA-256 del valor). */
async function encryptionKey(env: IntegrationEnv): Promise<CryptoKey> {
  const secret = trimmed(env.TOKEN_ENCRYPTION_KEY);
  if (!secret) {
    throw new Error('TOKEN_ENCRYPTION_KEY no configurado');
  }
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(secret),
  );
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}

/** Formato: v1.<iv base64>.<ciphertext base64> */
export async function encryptToken(
  env: IntegrationEnv,
  plaintext: string,
): Promise<string> {
  const key = await encryptionKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plaintext),
  );
  return `v1.${b64encode(iv)}.${b64encode(new Uint8Array(ct))}`;
}

export async function decryptToken(
  env: IntegrationEnv,
  encrypted: string,
): Promise<string> {
  const parts = encrypted.split('.');
  const [version, ivB64, ctB64] = parts;
  if (parts.length !== 3 || version !== 'v1' || !ivB64 || !ctB64) {
    throw new Error('Formato de token cifrado no reconocido');
  }
  const key = await encryptionKey(env);
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64decode(ivB64) },
    key,
    b64decode(ctB64),
  );
  return new TextDecoder().decode(pt);
}

/**
 * Id de evento determinista (idempotencia): mismo appointmentId => mismo
 * google_event_id, así reintentos no duplican eventos. Google exige ids
 * en alfabeto base32hex [0-9a-v]; el hex de SHA-256 es subconjunto válido.
 */
export async function googleEventIdFor(appointmentId: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`pandito-medical-ai:${appointmentId}`),
  );
  const hex = [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `pmai${hex.slice(0, 40)}`;
}


/** Borra la selección de calendarios de una doctora (al desconectar). */
export async function clearGoogleCalendarSelection(
  env: IntegrationEnv,
  tenantId: string,
  doctorId: string,
): Promise<void> {
  try {
    const row = await env.DB.prepare(
      `SELECT config_json FROM integrations
        WHERE tenant_id = ? AND provider = 'google_calendar'`,
    ).bind(tenantId).first<{ config_json: string | null }>();
    if (!row?.config_json) return;
    const parsed = JSON.parse(row.config_json) as Record<string, unknown>;
    const calendars =
      parsed.calendars && typeof parsed.calendars === 'object'
        ? { ...(parsed.calendars as Record<string, unknown>) }
        : null;
    if (!calendars || !(doctorId in calendars)) return;
    delete calendars[doctorId];
    await env.DB.prepare(
      `UPDATE integrations SET config_json = ?, updated_at = ?
        WHERE tenant_id = ? AND provider = 'google_calendar'`,
    ).bind(
      JSON.stringify({ ...parsed, calendars }), nowIso(), tenantId,
    ).run();
  } catch { /* best-effort: ids viejos fallan cerrado en freeBusy */ }
}

/* ------------------------------------------------------------------ */
/* Almacenamiento: google_calendar_connections (migración 0002)        */
/* encrypted_tokens = AES-GCM v1.<iv>.<cipher> de JSON                 */
/* {accessToken, refreshToken, expiresAt}; nunca tokens en claro.      */
/* ------------------------------------------------------------------ */

interface DoctorConnection {
  /** Destino único de escritura (compat: antes siempre primary). */
  calendarId: string;
  busyCalendarIds: string[];
  writeCalendarId: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
  /** Scopes realmente concedidos (si Google los reportó al conectar). */
  scopes?: string[];
  /**
   * Valor cifrado tal como se leyó de D1 (snapshot). Las escrituras del
   * refresh (guardar tokens rotados, marcar 'error' por invalid_grant)
   * se condicionan a que la fila siga teniendo ESTE valor: si mientras
   * el refresh estaba en vuelo alguien desconectó y reconectó (tokens
   * nuevos de otro grant), el resultado del grant viejo no debe pisar
   * ni marcar en error la conexión nueva.
   */
  encryptedSnapshot?: string;
}

/**
 * Lee y descifra la conexión. Para sincronizar solo sirve una fila
 * 'connected': una marcada 'error' (refresh muerto) o en cualquier otro
 * estado no debe seguir intentando salidas a Google desde booking/cron
 * mientras el panel pide reconectar. disconnect sí puede leerla en
 * cualquier estado (allowAnyStatus) para intentar revocar el grant.
 * La forma descifrada se valida: sin refresh token utilizable no se
 * manda basura al endpoint de tokens, se trata como sin conexión.
 */
async function loadConnection(
  env: IntegrationEnv,
  tenantId: string,
  doctorId: string,
  opts: { allowAnyStatus?: boolean } = {},
): Promise<DoctorConnection | null> {
  try {
    const row = await env.DB.prepare(
      `SELECT calendar_id, encrypted_tokens, status, scopes
         FROM google_calendar_connections
        WHERE tenant_id = ? AND doctor_id = ?`,
    )
      .bind(tenantId, doctorId)
      .first<{ calendar_id: string | null; encrypted_tokens: string | null; status: string; scopes: string | null }>();
    if (!row?.encrypted_tokens) return null;
    if (!opts.allowAnyStatus && row.status !== 'connected') return null;
    const parsed = JSON.parse(
      await decryptToken(env, row.encrypted_tokens),
    ) as Partial<Omit<DoctorConnection, 'calendarId'>>;
    if (
      typeof parsed.accessToken !== 'string' ||
      !parsed.accessToken ||
      /\s/.test(parsed.accessToken) ||
      typeof parsed.refreshToken !== 'string' ||
      !parsed.refreshToken ||
      /\s/.test(parsed.refreshToken) ||
      typeof parsed.expiresAt !== 'string' ||
      !Number.isFinite(new Date(parsed.expiresAt).getTime())
    ) {
      return null;
    }
    const selection = await loadGoogleCalendarSelection(env, tenantId, doctorId);
    let grantedScopes: string[] | undefined;
    try {
      const parsedScopes = row.scopes ? JSON.parse(row.scopes) : null;
      if (Array.isArray(parsedScopes)) {
        grantedScopes = parsedScopes.filter(
          (x): x is string => typeof x === 'string',
        );
      }
    } catch { /* scopes ilegibles: se asumen los requeridos históricos */ }
    return {
      calendarId: selection.writeCalendarId,
      busyCalendarIds: selection.busyCalendarIds,
      writeCalendarId: selection.writeCalendarId,
      scopes: grantedScopes,
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken,
      expiresAt: parsed.expiresAt,
      encryptedSnapshot: row.encrypted_tokens,
    };
  } catch (err) {
    console.error(`[google-calendar] no se pudo leer la conexión (${safeErrorName(err)}).`);
    return null;
  }
}

/**
 * Guarda la conexión recién consentida SOLO si la fila sigue siendo el
 * snapshot leído antes del intercambio OAuth (expected=null: no había
 * fila). El WHERE del DO UPDATE hace atómica la comparación: un
 * check-then-upsert dejaba una ventana en la que una desconexión o
 * reconexión concurrente quedaba pisada por este grant (resucitar lo
 * desconectado o reemplazar el grant nuevo dejando el suyo huérfano).
 * changes=0 => la fila ya es otra ('changed', no se guardó nada).
 */
async function saveConnection(
  env: IntegrationEnv,
  tenantId: string,
  doctorId: string,
  conn: DoctorConnection,
  expected: { encrypted_tokens: string | null; status: string } | null,
): Promise<{ outcome: 'saved' | 'changed' | 'failed'; encrypted: string | null }> {
  try {
    const encrypted = await encryptToken(
      env,
      JSON.stringify({
        accessToken: conn.accessToken,
        refreshToken: conn.refreshToken,
        expiresAt: conn.expiresAt,
      }),
    );
    const result = await env.DB.prepare(
      `INSERT INTO google_calendar_connections
         (id, tenant_id, doctor_id, calendar_id, encrypted_tokens, scopes,
          status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (tenant_id, doctor_id) DO UPDATE SET
         calendar_id = excluded.calendar_id,
         encrypted_tokens = excluded.encrypted_tokens,
         scopes = excluded.scopes,
         status = excluded.status,
         updated_at = excluded.updated_at
       WHERE google_calendar_connections.encrypted_tokens IS ?
         AND google_calendar_connections.status IS ?`,
    )
      .bind(
        newId(),
        tenantId,
        doctorId,
        conn.calendarId,
        encrypted,
        JSON.stringify(conn.scopes ?? GOOGLE_REQUIRED_SCOPES),
        'connected',
        nowIso(),
        nowIso(),
        expected?.encrypted_tokens ?? null,
        expected?.status ?? null,
      )
      .run();
    return (result?.meta?.changes ?? 0) > 0
      ? { outcome: 'saved', encrypted }
      : { outcome: 'changed', encrypted: null };
  } catch (err) {
    console.error(`[google-calendar] no se pudo guardar la conexión (${safeErrorName(err)}).`);
    return { outcome: 'failed', encrypted: null };
  }
}

/**
 * Persiste tokens refrescados SOLO si la fila sigue 'connected' con
 * exactamente los tokens que se leyeron (snapshot). Un upsert aquí
 * resucitaría una desconexión (o un 'error') concurrente: el sync leyó
 * la conexión, alguien desconectó y purgó, y el refresh guardaba los
 * tokens de vuelta. Y sin el snapshot, una reconexión concurrente
 * (grant nuevo ya guardado) quedaría pisada por los tokens del grant
 * viejo que este refresh acababa de renovar. Si la fila ya no es la
 * misma no se guarda nada; el access token en memoria muere con esta
 * llamada.
 */
async function saveRefreshedTokens(
  env: IntegrationEnv,
  tenantId: string,
  doctorId: string,
  conn: DoctorConnection,
): Promise<string | null> {
  try {
    const encrypted = await encryptToken(
      env,
      JSON.stringify({
        accessToken: conn.accessToken,
        refreshToken: conn.refreshToken,
        expiresAt: conn.expiresAt,
      }),
    );
    const result = await env.DB.prepare(
      `UPDATE google_calendar_connections
          SET encrypted_tokens = ?, updated_at = ?
        WHERE tenant_id = ? AND doctor_id = ?
          AND status = 'connected' AND encrypted_tokens = ?`,
    )
      .bind(encrypted, nowIso(), tenantId, doctorId, conn.encryptedSnapshot ?? null)
      .run();
    // El snapshot vigente tras el refresh (null si la fila ya no era la
    // leída: desconexión/reconexión concurrente). Quien sincroniza lo
    // usa para no guardar resultados del grant viejo sobre el nuevo.
    return (result?.meta?.changes ?? 0) > 0 ? encrypted : null;
  } catch (err) {
    console.error(`[google-calendar] no se pudo guardar el refresh (${safeErrorName(err)}).`);
    return null;
  }
}

/**
 * Fila cruda de conexión (snapshot para carreras). Lanza si D1 falla:
 * quien compara snapshots debe distinguir "sin fila" de "no se pudo
 * leer" y fallar cerrado, no asumir que nada cambió.
 */
async function readConnectionRow(
  env: IntegrationEnv,
  tenantId: string,
  doctorId: string,
): Promise<{ encrypted_tokens: string | null; status: string } | null> {
  const row = await env.DB.prepare(
    `SELECT encrypted_tokens, status FROM google_calendar_connections
      WHERE tenant_id = ? AND doctor_id = ?`,
  )
    .bind(tenantId, doctorId)
    .first<{ encrypted_tokens: string | null; status: string }>();
  return row ?? null;
}

async function touchLastSync(
  env: IntegrationEnv,
  tenantId: string,
  doctorId: string,
  encryptedSnapshot?: string | null,
): Promise<void> {
  // Solo sobre la MISMA conexión viva que sincronizó (snapshot): un
  // sync que termina tras una desconexión/reconexión concurrente no
  // debe resucitar last_sync_at en la fila purgada, fingir
  // sincronización reciente en una marcada 'error', ni atribuirle el
  // sync del grant viejo a la conexión nueva. Snapshot null explícito
  // (grant no identificable) no toca nada: fail-closed.
  if (encryptedSnapshot === null) return;
  await env.DB.prepare(
    `UPDATE google_calendar_connections
        SET last_sync_at = ?, updated_at = ?
      WHERE tenant_id = ? AND doctor_id = ?
        AND status = 'connected' AND encrypted_tokens IS NOT NULL
        AND (? IS NULL OR encrypted_tokens = ?)`,
  )
    .bind(
      nowIso(),
      nowIso(),
      tenantId,
      doctorId,
      encryptedSnapshot ?? null,
      encryptedSnapshot ?? null,
    )
    .run()
    .catch(() => undefined);
}

/** Espejo no sensible del estado en integrations (para el panel admin). */
async function mirrorIntegrationStatus(
  env: IntegrationEnv,
  tenantId: string,
): Promise<void> {
  try {
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM google_calendar_connections
        WHERE tenant_id = ? AND status = 'connected' AND encrypted_tokens IS NOT NULL`,
    )
      .bind(tenantId)
      .first<{ n: number }>();
    const connected = (row?.n ?? 0) > 0;
    const existing = await env.DB.prepare(
      `SELECT config_json FROM integrations
        WHERE tenant_id = ? AND provider = 'google_calendar'`,
    ).bind(tenantId).first<{ config_json: string | null }>().catch(() => null);
    let calendars: unknown;
    try {
      const parsed = existing?.config_json ? JSON.parse(existing.config_json) : null;
      if (parsed && typeof parsed === 'object') calendars = parsed.calendars;
    } catch { /* sin selección previa */ }
    await env.DB.prepare(
      `INSERT INTO integrations (id, tenant_id, provider, status, config_json, created_at, updated_at)
       VALUES (?, ?, 'google_calendar', ?, ?, ?, ?)
       ON CONFLICT (tenant_id, provider) DO UPDATE SET
         status = excluded.status, config_json = excluded.config_json,
         updated_at = excluded.updated_at`,
    )
      .bind(
        newId(),
        tenantId,
        connected ? 'connected' : 'disconnected',
        JSON.stringify({
          note: 'Espejo opcional; tokens cifrados en google_calendar_connections.encrypted_tokens',
          ...(calendars ? { calendars } : {}),
        }),
        nowIso(),
        nowIso(),
      )
      .run();
  } catch {
    /* el panel es secundario; la conexión manda */
  }
}

/* ------------------------------------------------------------------ */
/* OAuth (expuesto por worker/routes/google.ts)                        */
/*                                                                     */
/*  - POST connect: sesión admin + doctora del tenant efectivo,        */
/*    devuelve getGoogleAuthUrl para navegación top-level.             */
/*  - GET callback: sesión admin + verifyGoogleOAuthState(state) y     */
/*    solo entonces connectGoogleCalendar con el tenant/doctor que     */
/*    devuelve el state verificado (nunca valores del query string),   */
/*    tras revalidar tenant del usuario y canOperate sobre la doctora. */
/* El state va firmado con HMAC y expira en 10 min: nunca pasar        */
/* tenantId/doctorId en claro como state (CSRF de vinculación).        */
/* Sin userId en el state a propósito: quien puede completar el        */
/* callback (clinic_admin del tenant, o la propia doctora enlazada)    */
/* también podría iniciar su propio connect, así que atarlo al         */
/* iniciador no cierra un ataque real y sí rompería el traspaso        */
/* admin->doctora dentro del mismo tenant. El nonce da unicidad, no    */
/* anti-replay (no hay almacén de nonces): reusar un state vigente     */
/* exige sesión válida del tenant y un code nuevo de Google (el code   */
/* es de un solo uso), es decir, lo mismo que iniciar el flujo.        */
/* Sin PKCE: el intercambio exige client_secret en servidor; PKCE      */
/* correcto pediría guardar el verifier server-side entre connect y    */
/* callback (tabla nueva), no en el state visible en la URL.           */
/* ------------------------------------------------------------------ */

export const GOOGLE_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

function b64urlEncode(bytes: Uint8Array): string {
  return b64encode(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  return b64decode(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
}

async function oauthStateSignature(
  env: IntegrationEnv,
  payloadB64: string,
): Promise<string | null> {
  // Solo un secreto FUERTE firma el state (>=32 sin contar espacios,
  // misma regla que la clave de cifrado): un SESSION_SECRET corto no
  // debe degradar la firma cuando TOKEN_ENCRYPTION_KEY sí es fuerte
  // (isGoogleConfigured ya la exige), y si ninguno es fuerte no se
  // emite ni se acepta state (fail-closed). SESSION_SECRET fuerte se
  // prefiere para que rotar la clave de cifrado no invalide states en
  // vuelo; la clave HMAC se deriva con dominio propio, nunca es el
  // secreto crudo ni la clave AES.
  const sessionSecret = trimmed(env.SESSION_SECRET);
  const tokenKey = trimmed(env.TOKEN_ENCRYPTION_KEY);
  const secret =
    nonWhitespaceLength(sessionSecret) >= MIN_TOKEN_ENCRYPTION_KEY_LENGTH
      ? sessionSecret
      : nonWhitespaceLength(tokenKey) >= MIN_TOKEN_ENCRYPTION_KEY_LENGTH
        ? tokenKey
        : '';
  if (!secret) return null;
  const keyMaterial = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`google-oauth-state-key:v1\0${secret}`),
  );
  const key = await crypto.subtle.importKey(
    'raw',
    keyMaterial,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`google-oauth-state:v1.${payloadB64}`),
  );
  return b64urlEncode(new Uint8Array(sig));
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * State OAuth firmado: v1.<payload b64url>.<firma HMAC b64url>, con
 * tenant/doctor, nonce aleatorio y expiración de 10 minutos. null si no
 * hay secreto para firmar (fail-closed).
 */
export async function createGoogleOAuthState(
  env: IntegrationEnv,
  ref: { tenantId: string; doctorId: string },
  nowMs: number = Date.now(),
): Promise<string | null> {
  const tenantId = ref.tenantId?.trim() ?? '';
  const doctorId = ref.doctorId?.trim() ?? '';
  if (!tenantId || !doctorId || tenantId.length > 256 || doctorId.length > 256) {
    return null;
  }
  const payload = b64urlEncode(
    new TextEncoder().encode(
      JSON.stringify({
        tenantId,
        doctorId,
        nonce: crypto.randomUUID(),
        exp: nowMs + GOOGLE_OAUTH_STATE_TTL_MS,
      }),
    ),
  );
  const sig = await oauthStateSignature(env, payload);
  return sig ? `v1.${payload}.${sig}` : null;
}

/**
 * Verifica firma (tiempo constante) y expiración del state. Devuelve el
 * tenant/doctor firmados o null si algo no cuadra. El callback debe usar
 * SOLO estos valores, tras validar además la sesión admin.
 */
export async function verifyGoogleOAuthState(
  env: IntegrationEnv,
  state: string | null | undefined,
  nowMs: number = Date.now(),
): Promise<{ tenantId: string; doctorId: string } | null> {
  if (!state || state.length > 2048) return null;
  const parts = state.split('.');
  if (parts.length !== 3) return null;
  const [version, payload, sig] = parts;
  if (version !== 'v1' || !payload || !sig) return null;
  const expected = await oauthStateSignature(env, payload);
  if (!expected || !timingSafeEqualStr(expected, sig)) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(b64urlDecode(payload))) as {
      tenantId?: unknown;
      doctorId?: unknown;
      nonce?: unknown;
      exp?: unknown;
    };
    if (
      typeof parsed.tenantId !== 'string' ||
      !parsed.tenantId ||
      parsed.tenantId !== parsed.tenantId.trim() ||
      parsed.tenantId.length > 256 ||
      typeof parsed.doctorId !== 'string' ||
      !parsed.doctorId ||
      parsed.doctorId !== parsed.doctorId.trim() ||
      parsed.doctorId.length > 256 ||
      typeof parsed.nonce !== 'string' ||
      !parsed.nonce ||
      typeof parsed.exp !== 'number' ||
      !Number.isFinite(parsed.exp) ||
      parsed.exp <= nowMs ||
      // Un state legítimo expira en 10 min; uno con exp lejano no salió
      // de createGoogleOAuthState (margen de reloj de 1 min).
      parsed.exp > nowMs + GOOGLE_OAUTH_STATE_TTL_MS + 60_000
    ) {
      return null;
    }
    return { tenantId: parsed.tenantId, doctorId: parsed.doctorId };
  } catch {
    return null;
  }
}

/**
 * URL de autorización de Google con state HMAC generado aquí dentro.
 * null si Google no está configurado para sincronizar de verdad (sin
 * credenciales, en demo explícito o con señales contradictorias: en
 * demo ni siquiera se inicia el flujo OAuth externo) o si no hay
 * secreto para firmar.
 */
export async function getGoogleAuthUrl(
  env: IntegrationEnv,
  ref: { tenantId: string; doctorId: string },
): Promise<string | null> {
  if (!isGoogleConfigured(env)) return null;
  const state = await createGoogleOAuthState(env, ref);
  if (!state) return null;
  const qs = new URLSearchParams({
    client_id: trimmed(env.GOOGLE_CLIENT_ID),
    redirect_uri: trimmed(env.GOOGLE_REDIRECT_URI),
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${qs.toString()}`;
}

interface GoogleTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: string;
  /** Scopes concedidos si Google los reportó (consent granular). */
  grantedScopes?: string[];
}

/**
 * Resultado interno del token endpoint. `invalidGrant` solo es true si
 * Google respondió error=invalid_grant (se lee únicamente ese campo y
 * se compara contra el literal; error_description y cualquier token del
 * cuerpo se descartan sin guardar, responder ni loguear).
 */
type TokenRequestResult =
  | { tokens: GoogleTokens; invalidGrant: false }
  | { tokens: null; invalidGrant: boolean };

async function tokenRequest(
  env: IntegrationEnv,
  body: Record<string, string>,
): Promise<TokenRequestResult> {
  // Última barrera: en demo/contradicción ningún intercambio ni refresh
  // de token sale a Google, aunque un caller futuro olvide el guard.
  if (externalCallsBlocked(env)) return { tokens: null, invalidGrant: false };
  try {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: trimmed(env.GOOGLE_CLIENT_ID),
        client_secret: trimmed(env.GOOGLE_CLIENT_SECRET),
        ...body,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json().catch(() => ({}))) as {
      access_token?: unknown;
      refresh_token?: unknown;
      expires_in?: unknown;
      scope?: unknown;
      error?: unknown;
    };
    if (
      !res.ok ||
      typeof data.access_token !== 'string' ||
      !data.access_token ||
      /\s/.test(data.access_token)
    ) {
      // Solo el status: el cuerpo puede ecoar error_description/PII.
      console.error(`[google-calendar] token endpoint respondió ${res.status}`);
      // invalid_grant de Google es 400; un 5xx con ese texto en el
      // cuerpo es transitorio y no debe matar la conexión.
      return {
        tokens: null,
        invalidGrant: res.status === 400 && data.error === 'invalid_grant',
      };
    }
    const expiresIn =
      typeof data.expires_in === 'number' &&
      Number.isFinite(data.expires_in) &&
      data.expires_in > 0
        ? Math.min(data.expires_in, 86_400)
        : 3600;
    return {
      invalidGrant: false,
      tokens: {
        accessToken: data.access_token,
        refreshToken:
          typeof data.refresh_token === 'string' &&
          data.refresh_token &&
          !/\s/.test(data.refresh_token)
            ? data.refresh_token
            : undefined,
        expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
        // scope vacío/omitido = no reportado (OAuth: omitido significa
        // "los mismos pedidos"); no confundir con consent granular vacío.
        grantedScopes:
          typeof data.scope === 'string' && data.scope.trim()
            ? data.scope.split(/\s+/).filter(Boolean)
            : undefined,
      },
    };
  } catch {
    return { tokens: null, invalidGrant: false };
  }
}

/**
 * Revocación remota best-effort del grant. Última barrera demo/
 * contradicción aquí dentro (como tokenRequest): aunque un caller
 * futuro olvide el freno, en demo cero salidas externas. Nunca loguea
 * el token ni la respuesta.
 */
async function revokeGoogleGrant(
  env: IntegrationEnv,
  token: string,
): Promise<void> {
  if (externalCallsBlocked(env)) return;
  try {
    await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    /* best-effort; el borrado local manda */
  }
}

export interface ConnectionRef {
  tenantId: string;
  doctorId: string;
  /** Ignorado: manda la selección guardada en panel (default primary). */
  calendarId?: string;
}

/**
 * Intercambia el código OAuth y guarda tokens cifrados.
 * Solo debe llamarse desde el callback admin autenticado, con el
 * tenant/doctor del state HMAC verificado (verifyGoogleOAuthState).
 * Aquí se revalida fail-closed que la doctora exista en ese tenant.
 */
export async function connectGoogleCalendar(
  env: IntegrationEnv,
  ref: ConnectionRef,
  code: string,
): Promise<GoogleSyncResult> {
  if (!googleCredentialsPresent(env)) return NOT_CONFIGURED;
  if (externalCallsBlocked(env)) return blockedResult(env, 'la conexión OAuth');
  const doctor = await env.DB.prepare(
    'SELECT id, is_active FROM doctors WHERE id = ? AND tenant_id = ?',
  )
    .bind(ref.doctorId, ref.tenantId)
    .first<{ id: string; is_active: number }>()
    .catch(() => null);
  if (!doctor || doctor.is_active !== 1) {
    return {
      status: 'failed',
      code: 'doctor_not_found',
      detail: 'La doctora no existe o no está activa en ese tenant; no se conectó nada.',
    };
  }
  // Snapshot de la fila antes del intercambio: si durante el canje
  // alguien desconectó una conexión viva u otro callback conectó un
  // grant nuevo, este resultado ya no debe pisar ese estado (resucitar
  // lo desconectado o reemplazar el grant recién guardado dejando el
  // suyo huérfano). El guardado lo exige atómicamente (saveConnection).
  // Si el snapshot no se pudo leer se falla cerrado ANTES de canjear
  // el código: sin snapshot no hay forma de no pisar una reconexión.
  const snapshotBefore = await readConnectionRow(
    env,
    ref.tenantId,
    ref.doctorId,
  ).catch(() => undefined);
  if (snapshotBefore === undefined) {
    return {
      status: 'failed',
      code: 'save_failed',
      detail:
        'No se pudo leer el estado actual de la conexión; no se intercambió el código OAuth. Reintenta.',
    };
  }
  // invalidGrant aquí es código malo/expirado, NO refresh muerto: no se
  // marca 'error' ninguna conexión previa por un intercambio fallido.
  const { tokens } = await tokenRequest(env, {
    code,
    redirect_uri: trimmed(env.GOOGLE_REDIRECT_URI),
    grant_type: 'authorization_code',
  });
  if (!tokens) {
    return {
      status: 'failed',
      code: 'token_exchange_failed',
      detail: 'Google rechazó el código OAuth.',
    };
  }
  if (!tokens.refreshToken) {
    // El grant ya existe en Google aunque no se guarde nada: revocarlo
    // para que el reintento con prompt=consent sí devuelva refresh
    // token, en vez de dejar un acceso vivo sin registrar.
    await revokeGoogleGrant(env, tokens.accessToken);
    return {
      status: 'failed',
      code: 'no_refresh_token',
      detail:
        'Google no devolvió refresh token; revoca el acceso en la cuenta y reintenta (se pide prompt=consent).',
    };
  }
  // Consent granular: la doctora puede desmarcar un permiso. Si Google
  // reporta los scopes concedidos y falta alguno, no se guarda una
  // conexión "connected" que luego fallará 403 en freeBusy/eventos.
  // Si no los reporta (scope es opcional en la respuesta OAuth cuando
  // coincide con lo pedido) se acepta y el primer sync lo probará.
  if (
    tokens.grantedScopes &&
    !GOOGLE_REQUIRED_SCOPES.every((scope) => tokens.grantedScopes?.includes(scope))
  ) {
    // Igual que sin refresh token: no dejar vivo un grant parcial que
    // la plataforma no registró; revocar y reintentar con consent pleno.
    await revokeGoogleGrant(env, tokens.refreshToken);
    return {
      status: 'failed',
      code: 'missing_scopes',
      detail:
        'Google no concedió todos los permisos del espejo (eventos + ocupado/libre); no se conectó nada. Reintenta aceptando todos los permisos.',
    };
  }
  // calendarId del caller se ignora: manda la selección guardada en
  // panel (default primary). Reconectar no borra la selección previa.
  const selection = await loadGoogleCalendarSelection(env, ref.tenantId, ref.doctorId);
  const calendarId = selection.writeCalendarId;
  const saved = await saveConnection(
    env,
    ref.tenantId,
    ref.doctorId,
    {
      calendarId,
      busyCalendarIds: selection.busyCalendarIds,
      writeCalendarId: selection.writeCalendarId,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      // Sin scope reportado se asumen los pedidos (incl. calendarlist):
      // guardar solo los requeridos hacía que el selector pidiera
      // reconectar pese a haber aceptado los 3 permisos.
      scopes: tokens.grantedScopes ?? [...GOOGLE_SCOPES],
    },
    snapshotBefore,
  );
  if (saved.outcome !== 'saved') {
    // Tokens no persistidos (la fila ya era otra conexión o D1 falló):
    // revocar el grant recién creado en vez de dejarlo vivo e
    // invisible para la plataforma, sin tocar la conexión vigente.
    await revokeGoogleGrant(env, tokens.refreshToken);
    return saved.outcome === 'changed'
      ? {
          status: 'failed',
          code: 'connection_changed',
          detail:
            'La conexión cambió durante el intercambio OAuth (desconexión o reconexión concurrente); no se guardó este grant y se revocó en Google. Revisa el estado y reintenta si hace falta.',
        }
      : {
          status: 'failed',
          code: 'save_failed',
          detail: 'No se pudo guardar la conexión en D1.',
        };
  }
  await mirrorIntegrationStatus(env, ref.tenantId);
  // Puntero de la doctora solo si ESTA conexión sigue vigente: una
  // desconexión concurrente posterior al guardado ya lo limpió y no
  // debe resucitar como 'primary' sin conexión detrás.
  await env.DB.prepare(
    `UPDATE doctors SET google_calendar_id = ?, updated_at = ?
      WHERE id = ? AND tenant_id = ?
        AND EXISTS (SELECT 1 FROM google_calendar_connections
                     WHERE tenant_id = ? AND doctor_id = ?
                       AND status = 'connected' AND encrypted_tokens = ?)`,
  )
    .bind(
      calendarId,
      nowIso(),
      ref.doctorId,
      ref.tenantId,
      ref.tenantId,
      ref.doctorId,
      saved.encrypted,
    )
    .run()
    .catch(() => undefined);
  return { status: 'synced', detail: 'Calendario conectado; tokens guardados cifrados.' };
}

/**
 * Refresh en vuelo por tenant+doctora (solo memoria del isolate): el
 * backfill dispara syncAppointment en chunks y cron/booking pueden
 * coincidir; sin dedupe cada uno golpeaba el endpoint de tokens con el
 * mismo refresh token (5 veces contra un grant muerto antes de que el
 * primero marcara 'error', y con rotación el último en guardar podía
 * pisar al válido). Quien llega con un refresh en curso comparte su
 * resultado; la entrada se borra al asentarse.
 */
interface ValidAccessToken {
  token: string;
  calendarId: string;
  busyCalendarIds: string[];
  writeCalendarId: string;
  scopes?: string[];
  /**
   * encrypted_tokens del grant del que salió el token (tras guardar un
   * refresh, el nuevo valor; si el guardado condicional no aplicó, el
   * snapshot viejo, para que el caller detecte que la fila ya es otra
   * conexión y no guarde resultados del grant viejo sobre ella).
   */
  encryptedSnapshot: string | null;
}

const refreshInFlight = new Map<string, Promise<ValidAccessToken | null>>();

/**
 * Access token válido para una doctora, refrescando si expiró.
 * forceRefresh: tras un 401 de Google con token aún "vigente" (revocado
 * o reloj corrido) se refresca una vez y el caller reintenta una vez.
 */
async function getValidAccessToken(
  env: IntegrationEnv,
  tenantId: string,
  doctorId: string,
  opts: { forceRefresh?: boolean } = {},
): Promise<ValidAccessToken | null> {
  // Defensa en profundidad: syncBusySlots/syncAppointment ya devuelven
  // test_logged antes de llegar aquí; si algo llamara directo, en demo/
  // contradicción tampoco se refresca el token contra Google.
  if (externalCallsBlocked(env)) return null;
  const conn = await loadConnection(env, tenantId, doctorId);
  if (!conn) return null;
  if (
    !opts.forceRefresh &&
    new Date(conn.expiresAt).getTime() > Date.now() + 60_000
  ) {
    return {
      token: conn.accessToken,
      calendarId: conn.calendarId,
      busyCalendarIds: conn.busyCalendarIds,
      writeCalendarId: conn.writeCalendarId,
      scopes: conn.scopes,
      encryptedSnapshot: conn.encryptedSnapshot ?? null,
    };
  }
  const flightKey = `${tenantId}\u0000${doctorId}`;
  const inFlight = refreshInFlight.get(flightKey);
  if (inFlight) return inFlight;
  const refresh = async (): Promise<ValidAccessToken | null> => {
  const { tokens, invalidGrant } = await tokenRequest(env, {
    refresh_token: conn.refreshToken,
    grant_type: 'refresh_token',
  });
  if (!tokens) {
    if (invalidGrant) {
      // Refresh muerto (revocado/caducado): definitivo. Se marca 'error'
      // aquí mismo para que sea VISIBLE en el panel también cuando quien
      // sincroniza es el cron o booking, no solo el sync manual; sin
      // esto la fila seguiría 'connected' y el cron reintentaría cada
      // 15 min contra un grant muerto. Solo desde 'connected' y con los
      // mismos tokens leídos (snapshot): si durante el refresh alguien
      // desconectó y reconectó, el invalid_grant es del grant viejo y
      // no debe marcar en error la conexión nueva. Tokens cifrados se
      // conservan hasta desconectar/reconectar y los bloqueos previos
      // quedan intactos. Log solo con el código genérico cerrado, y
      // solo si de verdad se marcó (changes > 0).
      try {
        const marked = await env.DB.prepare(
          `UPDATE google_calendar_connections
              SET status = 'error', updated_at = ?
            WHERE tenant_id = ? AND doctor_id = ? AND status = 'connected'
              AND encrypted_tokens = ?`,
        )
          .bind(nowIso(), tenantId, doctorId, conn.encryptedSnapshot ?? null)
          .run();
        if ((marked?.meta?.changes ?? 0) > 0) {
          await mirrorIntegrationStatus(env, tenantId);
          console.error(
            '[google-calendar] conexión marcada en error, requiere reconectar (invalid_grant).',
          );
        }
      } catch (err) {
        console.error(
          `[google-calendar] no se pudo marcar la conexión en error (${safeErrorName(err)}).`,
        );
      }
    }
    return null;
  }
  conn.accessToken = tokens.accessToken;
  conn.expiresAt = tokens.expiresAt;
  // Google a veces rota el refresh token: guardar el nuevo si vino.
  if (tokens.refreshToken) conn.refreshToken = tokens.refreshToken;
  const savedSnapshot = await saveRefreshedTokens(env, tenantId, doctorId, conn);
  return {
    token: conn.accessToken,
    calendarId: conn.calendarId,
    busyCalendarIds: conn.busyCalendarIds,
    writeCalendarId: conn.writeCalendarId,
    scopes: conn.scopes,
    encryptedSnapshot: savedSnapshot ?? conn.encryptedSnapshot ?? null,
  };
  };
  const promise = refresh().catch(() => null);
  refreshInFlight.set(flightKey, promise);
  try {
    return await promise;
  } finally {
    if (refreshInFlight.get(flightKey) === promise) {
      refreshInFlight.delete(flightKey);
    }
  }
}

/**
 * Desconexión: revoca en Google (best-effort) y purga lo local.
 * La purga (tokens, bloqueos busy, doctors.google_calendar_id) es
 * idempotente y corre aunque no haya fila de conexión
 * (busy huérfanos de una conexión ya borrada no deben seguir
 * bloqueando), aunque los tokens no se puedan descifrar (clave
 * rotada/perdida) y aunque falten credenciales OAuth. Si alguna parte
 * de la purga falla se reporta failed, no un deleted fingido.
 * En demo/contradicción cero salidas externas: no se intenta la
 * revocación remota, pero la purga local sí se hace y el detail lo
 * dice con honestidad. Los eventos ya copiados a Google no se borran.
 */
export async function disconnectGoogleCalendar(
  env: IntegrationEnv,
  tenantId: string,
  doctorId: string,
): Promise<GoogleSyncResult> {
  // Snapshot crudo ANTES de revocar (la revocación puede tardar hasta
  // el timeout): la purga se condiciona a que la fila siga siendo la
  // misma. Si mientras tanto alguien reconectó un grant nuevo, esta
  // desconexión vieja no debe purgar los tokens/bloqueos de la
  // conexión nueva; se reporta connection_changed y la nueva manda.
  const row = await readConnectionRow(env, tenantId, doctorId).catch(
    () => undefined,
  );
  // allowAnyStatus: una conexión en 'error' también tiene grant que revocar.
  const conn = await loadConnection(env, tenantId, doctorId, {
    allowAnyStatus: true,
  });
  const snapshot = conn?.encryptedSnapshot ?? row?.encrypted_tokens ?? null;
  const blocked = externalCallsBlocked(env);
  if (blocked && conn) {
    // Sin PII en el log: ni tenant/doctora ni token.
    console.log(
      isDemo(env)
        ? '[google-calendar:test-adapter] revocación remota NO intentada (modo demo explícito); purga local sí.'
        : '[google-calendar:test-adapter] revocación remota NO intentada (señales demo contradictorias); purga local sí.',
    );
  }
  if (conn && !blocked) {
    await revokeGoogleGrant(env, conn.refreshToken);
  }
  // ¿La fila ya es otra conexión viva? (reconexión durante la revocación)
  const connectionChanged = async (): Promise<boolean> => {
    const current = await readConnectionRow(env, tenantId, doctorId).catch(
      () => undefined,
    );
    return Boolean(
      current &&
        current.status === 'connected' &&
        current.encrypted_tokens &&
        current.encrypted_tokens !== snapshot,
    );
  };
  // Si la fila no se pudo leer y tampoco se cargó conexión, no se sabe
  // si quedan tokens guardados: no se finge un deleted (fail-closed).
  // Si sí hay snapshot (fila leída o conexión cargada tras un fallo de
  // la primera lectura), la purga condicional de abajo lo resuelve.
  let purged = row !== undefined || snapshot !== null;
  if (row || snapshot !== null) {
    try {
      const result = await env.DB.prepare(
        `UPDATE google_calendar_connections
            SET calendar_id = NULL, encrypted_tokens = NULL, scopes = NULL,
                status = 'disconnected', last_sync_at = NULL, updated_at = ?
          WHERE tenant_id = ? AND doctor_id = ?
            AND encrypted_tokens IS ?`,
      )
        .bind(nowIso(), tenantId, doctorId, snapshot)
        .run();
      if ((result?.meta?.changes ?? 0) === 0 && (await connectionChanged())) {
        await mirrorIntegrationStatus(env, tenantId);
        return {
          status: 'failed',
          code: 'connection_changed',
          detail:
            'La conexión cambió durante la desconexión (reconexión concurrente); no se purgó la conexión nueva.',
        };
      }
    } catch (err) {
      console.error(`[google-calendar] no se pudo purgar la conexión (${safeErrorName(err)}).`);
      purged = false;
    }
  }
  // Busy/doctora solo se limpian si no hay una conexión viva DISTINTA
  // de la que se está desconectando (sus bloqueos no son huérfanos).
  const noOtherLiveConnection = `(SELECT COUNT(*) FROM google_calendar_connections
     WHERE tenant_id = ? AND doctor_id = ? AND status = 'connected'
       AND encrypted_tokens IS NOT ?) = 0`;
  try {
    await env.DB.prepare(
      `DELETE FROM external_busy_slots
        WHERE tenant_id = ? AND doctor_id = ? AND source = 'google_calendar'
          AND ${noOtherLiveConnection}`,
    )
      .bind(tenantId, doctorId, tenantId, doctorId, snapshot)
      .run();
  } catch (err) {
    // Sin tabla de conexiones migrada no puede haber conexión viva que
    // proteger: purga incondicional de los bloqueos huérfanos.
    if (err instanceof Error && /no such table/i.test(err.message)) {
      await env.DB.prepare(
        "DELETE FROM external_busy_slots WHERE tenant_id = ? AND doctor_id = ? AND source = 'google_calendar'",
      )
        .bind(tenantId, doctorId)
        .run()
        .catch(() => {
          purged = false;
        });
    } else {
      console.error(`[google-calendar] no se pudieron purgar bloqueos (${safeErrorName(err)}).`);
      purged = false;
    }
  }
  try {
    await env.DB.prepare(
      `UPDATE doctors SET google_calendar_id = NULL, updated_at = ?
        WHERE id = ? AND tenant_id = ? AND ${noOtherLiveConnection}`,
    )
      .bind(nowIso(), doctorId, tenantId, tenantId, doctorId, snapshot)
      .run();
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) {
      await env.DB.prepare(
        'UPDATE doctors SET google_calendar_id = NULL, updated_at = ? WHERE id = ? AND tenant_id = ?',
      )
        .bind(nowIso(), doctorId, tenantId)
        .run()
        .catch(() => {
          purged = false;
        });
    } else {
      console.error(`[google-calendar] no se pudo limpiar la doctora (${safeErrorName(err)}).`);
      purged = false;
    }
  }
  if (!(await connectionChanged())) {
    await clearGoogleCalendarSelection(env, tenantId, doctorId);
  }
  await mirrorIntegrationStatus(env, tenantId);
  if (await connectionChanged()) {
    return {
      status: 'failed',
      code: 'connection_changed',
      detail:
        'La conexión cambió durante la desconexión (reconexión concurrente); no se purgó la conexión nueva.',
    };
  }
  if (!purged) {
    return {
      status: 'failed',
      detail: 'No se pudo borrar por completo la conexión local de Google.',
    };
  }
  if (!row && !conn) {
    return {
      status: 'no_connection',
      detail:
        'No había calendario conectado; bloqueos locales de Google purgados si existían.',
    };
  }
  return {
    status: 'deleted',
    detail: blocked
      ? isDemo(env)
        ? 'Calendario desconectado localmente y tokens borrados; en modo demo explícito NO se intentó la revocación remota en Google (cero salidas externas).'
        : 'Calendario desconectado localmente y tokens borrados; con señales demo contradictorias NO se intentó la revocación remota en Google (cero salidas externas).'
      : 'Calendario desconectado y tokens borrados (revocación remota best-effort).',
  };
}

/* ------------------------------------------------------------------ */
/* Lectura: freebusy -> external_busy_slots                            */
/* ------------------------------------------------------------------ */

export interface GoogleCalendarListItem {
  id: string;
  summary: string;
  primary: boolean;
  accessRole: string;
}
export type GoogleCalendarListResult =
  | { status: 'synced'; calendars: GoogleCalendarListItem[]; selection: GoogleCalendarSelection }
  | { status: Exclude<GoogleStatus, 'synced'>; detail: string; code?: GoogleSyncResult['code'] | 'missing_calendar_list_scope' };

/** Lista calendarios de la cuenta conectada (scope calendarlist). */
export async function listGoogleCalendars(
  env: IntegrationEnv,
  tenantId: string,
  doctorId: string,
): Promise<GoogleCalendarListResult> {
  if (!googleCredentialsPresent(env)) return { status: 'not_configured', detail: NOT_CONFIGURED.detail };
  if (externalCallsBlocked(env)) {
    const blocked = blockedResult(env, 'listar calendarios de Google');
    return { status: 'test_logged', detail: blocked.detail };
  }
  const auth = await getValidAccessToken(env, tenantId, doctorId);
  if (!auth) {
    return { status: 'no_connection', detail: 'La doctora no ha conectado su Google Calendar.' };
  }
  if (auth.scopes && !auth.scopes.includes(GOOGLE_CALENDAR_LIST_SCOPE)) {
    return {
      status: 'failed',
      code: 'missing_calendar_list_scope',
      detail:
        'La conexión actual no incluye permiso para listar calendarios; reconecta aceptando ese permiso para elegir calendarios. El espejo sigue operando con la selección guardada.',
    };
  }
  try {
    const fetchList = async (token: string) =>
      fetch(
        'https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader&maxResults=250',
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(15_000),
        },
      );
    let res = await fetchList(auth.token);
    if (res.status === 401) {
      const refreshed = await getValidAccessToken(env, tenantId, doctorId, {
        forceRefresh: true,
      });
      if (!refreshed) {
        return { status: 'no_connection', detail: 'Google rechazó el acceso guardado y el refresh falló.' };
      }
      res = await fetchList(refreshed.token);
    }
    if (res.status === 403) {
      return {
        status: 'failed',
        code: 'missing_calendar_list_scope',
        detail:
          'Google no permitió listar calendarios con esta conexión; reconecta aceptando el permiso de lista de calendarios.',
      };
    }
    if (!res.ok) {
      return { status: 'failed', detail: `Google respondió ${res.status} al listar calendarios.` };
    }
    const data = (await res.json().catch(() => ({}))) as {
      items?: { id?: unknown; summary?: unknown; primary?: unknown; accessRole?: unknown }[];
    };
    const calendars = (Array.isArray(data.items) ? data.items : [])
      .filter((item) => isValidGoogleCalendarId(item?.id))
      .map((item) => ({
        id: item.id as string,
        summary:
          typeof item.summary === 'string' && item.summary.trim()
            ? item.summary.trim().slice(0, 200)
            : (item.id as string),
        primary: item.primary === true,
        accessRole:
          typeof item.accessRole === 'string' ? item.accessRole : 'reader',
      }));
    return {
      status: 'synced',
      calendars,
      selection: {
        busyCalendarIds: auth.busyCalendarIds,
        writeCalendarId: auth.writeCalendarId,
      },
    };
  } catch (err) {
    return {
      status: 'failed',
      detail: `Error de red al listar calendarios (${safeErrorName(err)}).`,
    };
  }
}

/** Horizonte de reserva por defecto (settings.booking.horizonDays). */
export const DEFAULT_BOOKING_HORIZON_DAYS = 60;

/**
 * Días a sincronizar: horizonte de reserva del tenant + 1 de margen, para
 * que todo el horizonte ofrecido (60 días en el seed) considere el Google
 * Calendar de la doctora. Un daysAhead explícito solo puede ampliar.
 */
async function busySyncDays(
  env: IntegrationEnv,
  tenantId: string,
  requested?: number,
): Promise<number> {
  let horizon = DEFAULT_BOOKING_HORIZON_DAYS;
  try {
    const row = await env.DB.prepare(
      "SELECT value FROM settings WHERE tenant_id = ? AND key = 'booking'",
    )
      .bind(tenantId)
      .first<{ value: string }>();
    if (row) {
      const parsed = JSON.parse(row.value) as { horizonDays?: unknown };
      if (
        typeof parsed.horizonDays === 'number' &&
        Number.isFinite(parsed.horizonDays) &&
        parsed.horizonDays >= 1
      ) {
        horizon = Math.min(Math.floor(parsed.horizonDays), 365);
      }
    }
  } catch {
    /* sin settings legibles se usa el horizonte por defecto */
  }
  const asked =
    typeof requested === 'number' && Number.isFinite(requested) && requested > 0
      ? Math.floor(requested)
      : 0;
  // Tope duro: un daysAhead absurdo no debe pedir años a freeBusy.
  return Math.min(Math.max(asked, horizon + 1), 366);
}

export async function syncBusySlots(
  env: IntegrationEnv,
  tenantId: string,
  doctorId: string,
  daysAhead?: number,
): Promise<GoogleSyncResult> {
  if (!googleCredentialsPresent(env)) return NOT_CONFIGURED;
  // Antes de leer/refrescar tokens: en demo/contradicción ni freeBusy
  // ni refresh salen a Google, aunque hubiera conexión guardada. Los
  // bloqueos previos quedan intactos.
  if (externalCallsBlocked(env)) {
    return blockedResult(env, 'la sincronización de bloqueos freeBusy');
  }
  const auth = await getValidAccessToken(env, tenantId, doctorId);
  if (!auth) {
    return {
      status: 'no_connection',
      detail:
        'La doctora no ha conectado su Google Calendar (o el refresh falló); sin bloqueos externos.',
    };
  }
  const days = await busySyncDays(env, tenantId, daysAhead);
  const timeMin = new Date();
  const timeMax = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  type FreeBusyData = {
    calendars?: Record<
      string,
      { busy?: { start: string; end: string }[]; errors?: unknown[] }
    >;
  };
  const fetchFreeBusy = async (
    token: string,
  ): Promise<{ res: Response; data: FreeBusyData }> => {
    const res = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        timeMin: timeMin.toISOString(),
        timeMax: timeMax.toISOString(),
        timeZone: tenantTimezone(env),
        items: auth.busyCalendarIds.map((id) => ({ id })),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json().catch(() => ({}))) as FreeBusyData;
    return { res, data };
  };
  let busy: { startsAt: string; endsAt: string }[] = [];
  // Snapshot del grant que responde freeBusy: si la fila cambia en
  // vuelo (desconexión/reconexión/rotación ajena), el resultado es de
  // otra conexión y no se guarda sobre la nueva.
  let authSnapshot = auth.encryptedSnapshot;
  try {
    let { res, data } = await fetchFreeBusy(auth.token);
    if (res.status === 401) {
      // Access token revocado/corregido pese a no haber expirado según
      // D1: un refresh forzado y un solo reintento. Si el refresh muere
      // es no_connection (la ruta clasifica invalid_grant y marca
      // error); los bloqueos previos quedan intactos en todo caso.
      const refreshed = await getValidAccessToken(env, tenantId, doctorId, {
        forceRefresh: true,
      });
      if (!refreshed) {
        return {
          status: 'no_connection',
          detail:
            'Google rechazó el acceso guardado y el refresh falló; bloqueos previos intactos.',
        };
      }
      authSnapshot = refreshed.encryptedSnapshot;
      ({ res, data } = await fetchFreeBusy(refreshed.token));
    }
    if (!res.ok) {
      return {
        status: 'failed',
        detail: `freeBusy respondió ${res.status}; bloqueos previos intactos.`,
      };
    }
    // FAIL-CLOSED: Google puede responder 200 con error por calendario
    // (sin acceso, id inválido). Eso NO significa "sin ocupados": si
    // CUALQUIER calendario de bloqueo falta o trae errors, no se tocan
    // los bloqueos existentes, o se abrirían horarios ocupados.
    // Cada id pedido debe venir en la respuesta, con el alias
    // 'primary' resuelto a su clave real (ver emparejado abajo).
    const entryPairs = data.calendars ? Object.entries(data.calendars) : [];
    const requested = auth.busyCalendarIds;
    const calendars: { busy?: { start: string; end: string }[]; errors?: unknown[] }[] = [];
    let invalidCalendar = false;
    const usedKeys = new Set<string>();
    for (const id of requested) {
      // Google resuelve el alias 'primary' (y la capitalización) a la
      // clave real (correo) en la respuesta: con varios calendarios la
      // búsqueda exacta por 'primary' fallaba y el sync quedaba
      // fail-closed para siempre. Exacto primero, luego sin importar
      // mayúsculas, y para 'primary' la única entrada sobrante.
      let pair = entryPairs.find(([key]) => key === id && !usedKeys.has(key))
        ?? entryPairs.find(
          ([key]) => key.toLowerCase() === id.toLowerCase() && !usedKeys.has(key),
        );
      if (!pair && id === 'primary') {
        const remaining = entryPairs.filter(
          ([key]) => !usedKeys.has(key)
            && !requested.some(
              (other) => other !== id
                && key.toLowerCase() === other.toLowerCase(),
            ),
        );
        const remainingRequested = requested.filter(
          (other) => other !== id
            && !entryPairs.some(
              ([key]) => key.toLowerCase() === other.toLowerCase(),
            ),
        );
        // Solo si sobra exactamente una entrada y ningún otro pedido
        // queda sin emparejar: si falta un calendario de verdad, las
        // cuentas no cuadran y sigue fail-closed.
        if (remaining.length === 1 && remainingRequested.length === 0) {
          pair = remaining[0];
        }
      }
      if (pair) usedKeys.add(pair[0]);
      const entry = pair?.[1];
      if (
        !entry ||
        typeof entry !== 'object' ||
        (entry.errors !== undefined &&
          (!Array.isArray(entry.errors) || entry.errors.length > 0)) ||
        !Array.isArray(entry.busy)
      ) {
        invalidCalendar = true;
        break;
      }
      calendars.push(entry);
    }
    if (invalidCalendar) {
      console.error(
        '[google-calendar] freeBusy sin datos válidos para algún calendario de bloqueo; bloqueos previos intactos.',
      );
      return {
        status: 'failed',
        detail:
          'freeBusy devolvió error para algún calendario de bloqueo o no lo incluyó; no se tocaron los bloqueos existentes.',
      };
    }
    const allBusy = calendars.flatMap((entry) => entry.busy ?? []);
    const seen = new Set<string>();
    for (const slot of allBusy) {
      // Solo strings ISO: new Date(null) es epoch y colaría un
      // intervalo de 1970 como si fuera un ocupado real.
      const startMs =
        typeof slot?.start === 'string' ? new Date(slot.start).getTime() : NaN;
      const endMs =
        typeof slot?.end === 'string' ? new Date(slot.end).getTime() : NaN;
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
        return {
          status: 'failed',
          detail:
            'freeBusy devolvió un intervalo inválido; no se tocaron los bloqueos existentes.',
        };
      }
      const startsAt = new Date(startMs).toISOString();
      const endsAt = new Date(endMs).toISOString();
      // Intervalos tal cual (30+10 bloquea por empalme en disponibilidad,
      // nunca por igualdad de inicio); duplicados exactos se cuentan una vez.
      const key = `${startsAt}:${endsAt}`;
      if (seen.has(key)) continue;
      seen.add(key);
      busy.push({ startsAt, endsAt });
    }
  } catch (err) {
    return {
      status: 'failed',
      detail: `Error de red en freeBusy (${safeErrorName(err)}); bloqueos previos intactos.`,
    };
  }

  // La conexión debe seguir siendo EL MISMO grant que respondió: si
  // desconectaron (y purgaron) o reconectaron otra cuenta mientras
  // freeBusy estaba en vuelo, estos ocupados no se guardan (ni se
  // borran los de la conexión nueva) y no se finge un sync.
  const currentRow = await readConnectionRow(env, tenantId, doctorId).catch(
    () => undefined,
  );
  if (
    !currentRow ||
    currentRow.status !== 'connected' ||
    !authSnapshot ||
    currentRow.encrypted_tokens !== authSnapshot
  ) {
    return {
      status: 'no_connection',
      detail:
        'La conexión con Google cambió durante la sincronización; no se guardaron bloqueos nuevos.',
    };
  }
  // Reemplazo en batch: borrar bloqueos previos de Google y reinsertar.
  // freeBusy no da ids de evento: external_id determinista por intervalo.
  // Cada sentencia exige la misma conexión (snapshot) que respondió:
  // si alguien desconectó (y purgó) mientras freeBusy estaba en vuelo,
  // el batch no resucita bloqueos huérfanos de una conexión ya borrada.
  const stillConnected = `EXISTS (SELECT 1 FROM google_calendar_connections
     WHERE tenant_id = ? AND doctor_id = ?
       AND status = 'connected' AND encrypted_tokens = ?)`;
  try {
    const stmts: D1PreparedStatement[] = [
      env.DB.prepare(
        `DELETE FROM external_busy_slots
          WHERE tenant_id = ? AND doctor_id = ? AND source = 'google_calendar'
            AND ${stillConnected}`,
      ).bind(tenantId, doctorId, tenantId, doctorId, authSnapshot),
    ];
    for (const slot of busy) {
      stmts.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO external_busy_slots
             (id, tenant_id, doctor_id, starts_at, ends_at, source, external_id, created_at)
           SELECT ?, ?, ?, ?, ?, 'google_calendar', ?, ?
            WHERE ${stillConnected}`,
        ).bind(
          newId(),
          tenantId,
          doctorId,
          slot.startsAt,
          slot.endsAt,
          `freebusy:${slot.startsAt}:${slot.endsAt}`,
          nowIso(),
          tenantId,
          doctorId,
          authSnapshot,
        ),
      );
    }
    const results = await env.DB.batch(stmts);
    // Si había intervalos y ninguno se insertó, la conexión dejó de
    // estar conectada a mitad del sync (el DELETE previo del mismo
    // batch hace imposible un INSERT OR IGNORE duplicado legítimo):
    // no se finge un sync que no guardó nada.
    if (busy.length > 0 && Array.isArray(results) && results.length > 1) {
      const inserted = results
        .slice(1)
        .reduce((sum, r) => sum + (r?.meta?.changes ?? 0), 0);
      const metaKnown = results
        .slice(1)
        .every((r) => typeof r?.meta?.changes === 'number');
      if (metaKnown && inserted === 0) {
        return {
          status: 'no_connection',
          detail:
            'La conexión con Google cambió durante la sincronización; no se guardaron bloqueos nuevos.',
        };
      }
    }
  } catch (err) {
    return {
      status: 'failed',
      detail: `No se pudieron guardar los bloqueos (${safeErrorName(err)}).`,
    };
  }
  await touchLastSync(env, tenantId, doctorId, authSnapshot);
  return {
    status: 'synced',
    detail: `${busy.length} bloqueos ocupados sincronizados desde Google (${days} días).`,
    count: busy.length,
  };
}

/* ------------------------------------------------------------------ */
/* Escritura: cita -> evento espejo (idempotente)                      */
/* ------------------------------------------------------------------ */

export type AppointmentSyncAction = 'create' | 'update' | 'delete' | 'upsert';

/** Forma del evento que dispara worker/booking (CalendarSyncEvent). */
export interface CalendarSyncEventLike {
  action: 'created' | 'cancelled' | 'rescheduled';
  tenantId: string;
  appointmentId: string;
  doctorId?: string;
  clinicId?: string;
  startsAt?: string;
  endsAt?: string;
  googleEventId?: string | null;
}

/**
 * Título del evento espejo con el formato que ya usa el consultorio:
 * `8:00 pm Nombre Completo /Messenger/correo/Paquete Promoción`.
 * El chequeo completo se nombra como lo conoce la doctora en su
 * agenda; otros servicios conservan su nombre real. Sin correo en
 * ficha se omite ese segmento (nunca se inventa contacto).
 */
export function googleMirrorSummary(input: {
  startsAtMs: number;
  timeZone: string;
  patientName?: string | null;
  patientEmail?: string | null;
  source?: string | null;
  notes?: string | null;
  hasMessengerPsid?: boolean;
  serviceName?: string | null;
}): string {
  const time = new Intl.DateTimeFormat('es-MX', {
    timeZone: input.timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
    .format(new Date(input.startsAtMs))
    .replace(/\s*a\.\s*m\./i, ' am')
    .replace(/\s*p\.\s*m\./i, ' pm')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  const name = input.patientName?.replace(/\s+/g, ' ').trim() || 'Paciente';
  const source = (input.source ?? '').toLowerCase();
  const channel =
    source === 'messenger' ||
    input.hasMessengerPsid ||
    /messenger/i.test(input.notes ?? '')
      ? 'Messenger'
      : source === 'admin'
        ? 'Consultorio'
        : 'En línea';
  const email = input.patientEmail?.trim().toLowerCase();
  const service = input.serviceName?.trim();
  const packageLabel =
    !service || /chequeo ginecol[oó]gico completo/i.test(service)
      ? 'Paquete Promoción'
      : service;
  return `${time} ${name} /${channel}/${email ? `${email}/` : ''}${packageLabel}`;
}

/**
 * Copia una cita al Google Calendar de su doctora.
 * Acepta (env, appointmentId, action) y también (env, eventoDeBooking).
 * - create/upsert: POST con id determinista; si Google dice 409 (ya
 *   existe, incluso como tumba de un evento borrado), se actualiza con
 *   PATCH y status:'confirmed' para resucitarlo. Nunca duplica.
 * - update: PATCH; si no existe (404) o fue borrado (410), se crea
 *   (y si ese POST choca 409 con la tumba, PATCH confirmed).
 * - delete/cancelled: DELETE; 404/410 se consideran éxito y se
 *   desenlaza google_event_id (si la cita se reactiva, el id
 *   determinista se recalcula igual; desenlazar evita que la
 *   reconciliación repita el delete en cada sync manual).
 * - Un 401 con token aún vigente fuerza un refresh y un reintento.
 * El evento NO lleva datos clínicos ni notas: título con nombre/
 * canal/correo/paquete y descripción con folio, servicio y contacto
 * de la ficha, como la agenda que ya usa el consultorio.
 */
export async function syncAppointment(
  env: IntegrationEnv,
  appointmentId: string,
  action: AppointmentSyncAction,
): Promise<GoogleSyncResult>;
export async function syncAppointment(
  env: IntegrationEnv,
  event: CalendarSyncEventLike,
): Promise<GoogleSyncResult>;
export async function syncAppointment(
  env: IntegrationEnv,
  idOrEvent: string | CalendarSyncEventLike,
  maybeAction?: AppointmentSyncAction,
): Promise<GoogleSyncResult> {
  if (!googleCredentialsPresent(env)) return NOT_CONFIGURED;
  // Antes de leer la cita/tokens: en demo/contradicción no se crea,
  // actualiza ni borra ningún evento en Google, aunque hubiera
  // conexión guardada.
  if (externalCallsBlocked(env)) {
    return blockedResult(env, 'la sincronización del evento espejo');
  }

  let appointmentId: string;
  let action: AppointmentSyncAction;
  if (typeof idOrEvent === 'string') {
    appointmentId = idOrEvent;
    action = maybeAction ?? 'upsert';
  } else {
    appointmentId = idOrEvent.appointmentId;
    action =
      idOrEvent.action === 'cancelled'
        ? 'delete'
        : idOrEvent.action === 'rescheduled'
          ? 'update'
          : 'create';
  }

  let appt: Record<string, unknown> | null = null;
  try {
    appt = await env.DB.prepare('SELECT * FROM appointments WHERE id = ?')
      .bind(appointmentId)
      .first<Record<string, unknown>>();
  } catch {
    appt = null;
  }
  if (!appt) {
    return { status: 'failed', detail: 'Cita no encontrada; nada que sincronizar.' };
  }
  const tenantId = String(appt.tenant_id ?? '');
  const doctorId = String(appt.doctor_id ?? '');
  if (!tenantId || !doctorId) {
    return { status: 'failed', detail: 'La cita no trae tenant/doctora; no se sincronizó.' };
  }
  // La forma evento trae tenant/doctora del caller: si no coinciden con
  // la cita real es un evento cruzado/erróneo, no se sincroniza nada
  // en el calendario de otra doctora.
  if (
    typeof idOrEvent !== 'string' &&
    ((idOrEvent.tenantId && idOrEvent.tenantId !== tenantId) ||
      (idOrEvent.doctorId && idOrEvent.doctorId !== doctorId))
  ) {
    return {
      status: 'failed',
      detail: 'El evento no coincide con el tenant/doctora de la cita; no se sincronizó.',
    };
  }
  const auth = await getValidAccessToken(env, tenantId, doctorId);
  if (!auth) {
    return {
      status: 'no_connection',
      detail: 'La doctora no ha conectado Google Calendar; cita solo en la plataforma.',
    };
  }
  // Snapshot del grant que va a escribir/borrar: tras la llamada a
  // Google se exige que la fila siga siendo ESE grant (como freeBusy).
  // Sin esto, una reconexión en vuelo dejaba el espejo escrito en la
  // cuenta vieja y se reportaba synced/deleted sobre la conexión
  // nueva, cuyo calendario nunca recibió (o sigue teniendo) el evento.
  let authSnapshot = auth.encryptedSnapshot;
  const calendarId = encodeURIComponent(auth.calendarId);
  const eventId =
    (typeof appt.google_event_id === 'string' && appt.google_event_id) ||
    (await googleEventIdFor(appointmentId));
  const base = `https://www.googleapis.com/calendar/v3/calendars/${calendarId}/events`;
  const eventUrl = `${base}/${encodeURIComponent(eventId)}`;
  const headersFor = (token: string) => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  });

  if (action === 'delete' || appt.status === 'cancelled') {
    const doDelete = (token: string) =>
      fetch(eventUrl, {
        method: 'DELETE',
        headers: headersFor(token),
        signal: AbortSignal.timeout(15_000),
      });
    try {
      let res = await doDelete(auth.token);
      if (res.status === 401) {
        const refreshed = await getValidAccessToken(env, tenantId, doctorId, {
          forceRefresh: true,
        });
        if (!refreshed) {
          return {
            status: 'no_connection',
            detail: 'Google rechazó el acceso guardado y el refresh falló.',
            googleEventId: eventId,
          };
        }
        authSnapshot = refreshed.encryptedSnapshot;
        res = await doDelete(refreshed.token);
      }
      if (res.ok || res.status === 404 || res.status === 410) {
        const currentConn = await readConnectionRow(
          env,
          tenantId,
          doctorId,
        ).catch(() => undefined);
        if (currentConn === undefined) {
          // No se pudo verificar de qué grant era el borrado: no se
          // desenlaza ni se finge deleted (fail-closed, reintento
          // idempotente por id determinista).
          return {
            status: 'failed',
            code: 'connection_changed',
            detail:
              'No se pudo verificar la conexión tras borrar el evento espejo; se reconciliará en el siguiente sync.',
            googleEventId: eventId,
          };
        }
        if (
          currentConn?.status === 'connected' &&
          currentConn.encrypted_tokens &&
          currentConn.encrypted_tokens !== authSnapshot
        ) {
          // Se borró en la cuenta del grant viejo y ya hay otra
          // conexión viva: su espejo (mismo id) puede seguir ahí. No
          // desenlazar ni reportar deleted; el reintento borra en la
          // cuenta vigente.
          return {
            status: 'failed',
            code: 'connection_changed',
            detail:
              'La conexión con Google cambió durante el borrado del evento espejo; se reconciliará en el siguiente sync.',
            googleEventId: eventId,
          };
        }
        // Desenlazar solo si el enlace sigue siendo este evento: si la
        // cita se reactivó y ya enlazó otro espejo, no se le quita.
        await env.DB.prepare(
          'UPDATE appointments SET google_event_id = NULL, updated_at = ? WHERE id = ? AND google_event_id = ?',
        )
          .bind(nowIso(), appointmentId, eventId)
          .run()
          .catch(() => undefined);
        await touchLastSync(env, tenantId, doctorId, authSnapshot);
        // Refrescar busy aquí mismo: el espejo borrado no debe seguir
        // bloqueando como fantasma hasta el cron, venga el delete de
        // admin, booking o la IA (antes solo algunos callers refrescaban).
        // Best-effort y fail-closed: si freeBusy falla, syncBusySlots
        // conserva los bloqueos previos y el cron reconcilia.
        await syncBusySlots(env, tenantId, doctorId).catch(() => undefined);
        return {
          status: 'deleted',
          detail: 'Evento espejo borrado de Google (o ya no existía).',
          googleEventId: eventId,
        };
      }
      return {
        status: 'failed',
        detail: `Google respondió ${res.status} al borrar el evento.`,
        googleEventId: eventId,
      };
    } catch (err) {
      return {
        status: 'failed',
        detail: `Error de red al borrar evento (${safeErrorName(err)}).`,
      };
    }
  }

  const startMs = new Date(String(appt.starts_at ?? '')).getTime();
  const endMs = new Date(String(appt.ends_at ?? '')).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return { status: 'failed', detail: 'La cita no trae un horario válido; no se sincronizó.' };
  }
  let serviceName: string | undefined;
  try {
    // Solo el servicio del tenant de la cita: un service_id cruzado no
    // debe filtrar el nombre de un servicio de otro consultorio al
    // Google Calendar de la doctora.
    const svc = await env.DB.prepare(
      'SELECT name FROM services WHERE id = ? AND tenant_id = ?',
    )
      .bind(String(appt.service_id ?? ''), tenantId)
      .first<{ name: string }>();
    serviceName = svc?.name;
  } catch {
    serviceName = undefined;
  }
  // Título como los eventos que ya usa el consultorio en Google
  // (decisión de Pandito 2026-12-15): hora nombre /Messenger/correo/
  // Paquete Promoción. Solo datos administrativos de la ficha del
  // mismo tenant; nunca notas ni datos clínicos.
  let patient: {
    full_name: string | null;
    phone: string | null;
    email: string | null;
    messenger_psid: string | null;
  } | null = null;
  try {
    patient = await env.DB.prepare(
      `SELECT full_name, phone, email, messenger_psid
         FROM patients WHERE id = ? AND tenant_id = ?`,
    )
      .bind(String(appt.patient_id ?? ''), tenantId)
      .first<{
        full_name: string | null;
        phone: string | null;
        email: string | null;
        messenger_psid: string | null;
      }>();
  } catch {
    patient = null;
  }
  const code = String(appt.code ?? appointmentId.slice(0, 8));
  const summary = googleMirrorSummary({
    startsAtMs: startMs,
    timeZone: tenantTimezone(env),
    patientName: patient?.full_name,
    patientEmail: patient?.email,
    source: typeof appt.source === 'string' ? appt.source : null,
    notes: typeof appt.notes === 'string' ? appt.notes : null,
    hasMessengerPsid: Boolean(patient?.messenger_psid),
    serviceName,
  });
  const descriptionLines = [
    `Cita registrada en la plataforma (fuente de verdad). Folio: ${code}.`,
    serviceName ? `Servicio: ${serviceName}.` : null,
    patient?.phone?.trim() ? `Teléfono: ${patient.phone.trim()}.` : null,
    patient?.email?.trim() ? `Correo: ${patient.email.trim()}.` : null,
    'Sin datos clínicos en este evento.',
  ].filter((line): line is string => Boolean(line));
  const eventBody = {
    id: eventId,
    // confirmed: si el espejo fue borrado en Google, el PATCH sobre la
    // tumba debe resucitarlo; sin esto Google puede reportar ok y el
    // evento seguir cancelado/invisible.
    status: 'confirmed',
    summary,
    description: descriptionLines.join(' '),
    start: { dateTime: new Date(startMs).toISOString(), timeZone: tenantTimezone(env) },
    end: { dateTime: new Date(endMs).toISOString(), timeZone: tenantTimezone(env) },
    extendedProperties: {
      private: { pandito_appointment_id: appointmentId, pandito_tenant_id: tenantId },
    },
  };

  // Secuencia idempotente completa; reejecutarla tras un 401/refresh no
  // duplica porque el id es determinista y 409 cae a PATCH.
  const upsert = async (token: string): Promise<Response> => {
    const headers = headersFor(token);
    const body = JSON.stringify(eventBody);
    const post = () =>
      fetch(base, { method: 'POST', headers, body, signal: AbortSignal.timeout(15_000) });
    const patch = () =>
      fetch(eventUrl, { method: 'PATCH', headers, body, signal: AbortSignal.timeout(15_000) });
    if (action === 'update') {
      let res = await patch();
      if (res.status === 404 || res.status === 410) {
        res = await post();
        if (res.status === 409) res = await patch();
      }
      return res;
    }
    let res = await post();
    if (res.status === 409) res = await patch();
    return res;
  };

  let usedToken = auth.token;
  try {
    let res = await upsert(auth.token);
    if (res.status === 401) {
      const refreshed = await getValidAccessToken(env, tenantId, doctorId, {
        forceRefresh: true,
      });
      if (!refreshed) {
        return {
          status: 'no_connection',
          detail: 'Google rechazó el acceso guardado y el refresh falló.',
          googleEventId: eventId,
        };
      }
      usedToken = refreshed.token;
      authSnapshot = refreshed.encryptedSnapshot;
      res = await upsert(refreshed.token);
    }
    if (!res.ok) {
      return {
        status: 'failed',
        detail: `Google respondió ${res.status} al guardar el evento espejo.`,
        googleEventId: eventId,
      };
    }
  } catch (err) {
    return {
      status: 'failed',
      detail: `Error de red al guardar evento (${safeErrorName(err)}).`,
    };
  }

  // Revalidación post-escritura: la cita o la conexión pudieron
  // cambiar mientras Google respondía. Sin esto, un create en vuelo
  // resucitaba el espejo de una cita cancelada (fantasma que además
  // bloquea vía freeBusy), escribía en Google tras una desconexión, o
  // dejaba el espejo en la cuenta vieja tras una reconexión reportando
  // synced sobre la conexión nueva.
  // allowRefresh solo cuando la conexión vigente sigue siendo el grant
  // que escribió: refrescar cargaría el grant NUEVO y el DELETE caería
  // en su calendario, borrando un espejo que ya es de la conexión
  // vigente. Con grant cambiado se limpia solo con el token viejo.
  const deleteMirrorBestEffort = async (
    allowRefresh: boolean,
  ): Promise<void> => {
    try {
      let res = await fetch(eventUrl, {
        method: 'DELETE',
        headers: headersFor(usedToken),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 401 && allowRefresh) {
        const refreshed = await getValidAccessToken(env, tenantId, doctorId, {
          forceRefresh: true,
        });
        if (refreshed) {
          res = await fetch(eventUrl, {
            method: 'DELETE',
            headers: headersFor(refreshed.token),
            signal: AbortSignal.timeout(15_000),
          });
        }
      }
    } catch {
      /* best-effort; la reconciliación/backfill limpia el fantasma */
    }
  };
  const currentConn = await readConnectionRow(env, tenantId, doctorId).catch(
    () => undefined,
  );
  if (currentConn === undefined) {
    // Sin poder verificar que la fila sigue siendo el grant que
    // escribió no se enlaza ni se finge synced (fail-closed); el
    // reintento es idempotente por id determinista.
    return {
      status: 'failed',
      code: 'connection_changed',
      detail:
        'No se pudo verificar la conexión tras escribir el evento espejo; se reconciliará en el siguiente sync.',
      googleEventId: eventId,
    };
  }
  if (
    currentConn?.status === 'connected' &&
    currentConn.encrypted_tokens &&
    currentConn.encrypted_tokens !== authSnapshot
  ) {
    // El espejo quedó en la cuenta del grant viejo y ya manda otra
    // conexión: limpiar best-effort con el token viejo (nunca
    // refrescar a través del grant nuevo), no enlazar ni tocar
    // last_sync_at de la nueva; el reintento escribe en la vigente.
    await deleteMirrorBestEffort(false);
    return {
      status: 'failed',
      code: 'connection_changed',
      detail:
        'La conexión con Google cambió durante la sincronización; el evento espejo se borró best-effort de la cuenta anterior y se reconciliará en el siguiente sync.',
      googleEventId: eventId,
    };
  }
  if (
    !currentConn ||
    currentConn.status !== 'connected' ||
    !currentConn.encrypted_tokens
  ) {
    await deleteMirrorBestEffort(false);
    await env.DB.prepare(
      'UPDATE appointments SET google_event_id = NULL, updated_at = ? WHERE id = ? AND google_event_id = ?',
    )
      .bind(nowIso(), appointmentId, eventId)
      .run()
      .catch(() => undefined);
    return {
      status: 'no_connection',
      detail:
        'La conexión con Google se desconectó durante la sincronización; el evento espejo se borró best-effort.',
      googleEventId: eventId,
    };
  }
  // Enlace condicional a la cita tal como se leyó (tenant/doctora/
  // horario, no cancelada): si cambió en vuelo no se enlaza un espejo
  // viejo como si fuera el vigente.
  const linkResult = await env.DB.prepare(
    `UPDATE appointments SET google_event_id = ?, updated_at = ?
      WHERE id = ? AND tenant_id = ? AND doctor_id = ?
        AND status <> 'cancelled' AND starts_at = ? AND ends_at = ?`,
  )
    .bind(
      eventId,
      nowIso(),
      appointmentId,
      tenantId,
      doctorId,
      String(appt.starts_at ?? ''),
      String(appt.ends_at ?? ''),
    )
    .run()
    .catch(() => null);
  if (linkResult && (linkResult.meta?.changes ?? 0) === 0) {
    const currentAppt = await env.DB.prepare(
      'SELECT * FROM appointments WHERE id = ?',
    )
      .bind(appointmentId)
      .first<Record<string, unknown>>()
      .catch(() => null);
    if (
      !currentAppt ||
      currentAppt.status === 'cancelled' ||
      String(currentAppt.tenant_id ?? '') !== tenantId ||
      String(currentAppt.doctor_id ?? '') !== doctorId
    ) {
      // Cancelada/borrada/re-asignada: el espejo recién escrito es un
      // fantasma en este calendario; se borra best-effort. Aquí la
      // conexión verificada sigue siendo el grant que escribió, así
      // que el refresh de limpieza es de ese mismo grant.
      await deleteMirrorBestEffort(true);
    }
    // Solo cambió el horario: no se borra (el sync del reagendado ya
    // pudo corregirlo o lo corregirá con PATCH sobre el mismo id).
    return {
      status: 'failed',
      detail:
        'La cita cambió durante la sincronización con Google; se reconciliará en el siguiente sync.',
      googleEventId: eventId,
    };
  }
  await touchLastSync(env, tenantId, doctorId, authSnapshot);
  if (action === 'update') {
    // Reagendado: el ocupado fantasma del horario viejo (eco del propio
    // espejo en freeBusy) no debe seguir bloqueando el lugar liberado
    // hasta el cron, venga el update de admin, booking o la IA. No se
    // hace en create (los slots locales ya bloquean) ni en upsert (el
    // backfill de connect/sync refresca busy una sola vez al final).
    // Best-effort y fail-closed, igual que tras delete.
    await syncBusySlots(env, tenantId, doctorId).catch(() => undefined);
  }
  return {
    status: 'synced',
    detail: 'Cita copiada al Google Calendar de la doctora.',
    googleEventId: eventId,
  };
}
