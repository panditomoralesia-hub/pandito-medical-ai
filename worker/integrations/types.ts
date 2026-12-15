/**
 * Tipos compartidos de integraciones (Agente 7).
 *
 * El coordinador define `Env` en worker/lib/types.ts; aquí usamos un tipo
 * estructural compatible: cualquier Env con binding DB y los secretos
 * opcionales de abajo es asignable a IntegrationEnv. Todos los secretos son
 * opcionales a propósito: sin ellos cada cliente cae a su adaptador de
 * prueba (registra, NO envía) y lo reporta con honestidad.
 */
export interface IntegrationEnv {
  DB: D1Database;
  /**
   * unknown a propósito, igual que DemoGuardEnv en
   * worker/auth/demo-guard.ts: en runtime una var de wrangler puede
   * llegar booleana/numérica según cómo se declare, y la regla demo
   * debe juzgar el valor real sin coerción (ver demoSignals abajo).
   */
  APP_ENV?: unknown;
  DEMO_MODE?: unknown;
  TIMEZONE?: string;
  /**
   * URL pública base para enlaces de agenda/gestión, ej.
   * https://clinica.example. Debe ser absoluta https:// para que los
   * enlaces enviados por Messenger/correo sean clicables fuera del sitio;
   * sin ella los enlaces quedan relativos (solo sirven dentro del sitio).
   */
  APP_BASE_URL?: string;
  /** Secreto de sesión; si existe, firma el state OAuth de Google. */
  SESSION_SECRET?: string;
  // DeepSeek
  DEEPSEEK_API_KEY?: string;
  DEEPSEEK_MODEL?: string;
  // Meta Messenger
  META_PAGE_ACCESS_TOKEN?: string;
  META_APP_SECRET?: string;
  META_VERIFY_TOKEN?: string;
  META_PAGE_ID?: string;
  // Puente Zapier <-> Messenger (secretos; nunca en código)
  ZAPIER_BRIDGE_SECRET?: string;
  ZAPIER_OUTBOUND_WEBHOOK_URL?: string;
  /** Prueba controlada: si existe, Messenger solo procesa/responde a este PSID. */
  MESSENGER_TEST_PSID?: string;
  // Resend
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
  // Google Calendar (espejo opcional)
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_REDIRECT_URI?: string;
  /** Clave para cifrar tokens OAuth en reposo (AES-GCM). Nunca en el repo. */
  TOKEN_ENCRYPTION_KEY?: string;
}

export type SendStatus =
  | 'sent'
  /** Adaptador de prueba: se registró pero NO se envió nada. */
  | 'test_logged'
  | 'failed'
  /** Messenger: fuera de la ventana de 24 h (o sin registro de ella). */
  | 'skipped_window'
  | 'not_configured';

export interface SendResult {
  status: SendStatus;
  provider: 'messenger' | 'zapier' | 'resend' | 'deepseek' | 'google_calendar';
  /** Explicación honesta y sin secretos de lo que pasó. */
  detail: string;
  providerMessageId?: string;
}

export const nowIso = (): string => new Date().toISOString();
export const newId = (): string => crypto.randomUUID();

/** Señal textual normalizada; no-string = sin señal (nunca coerción). */
function envSignal(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

/**
 * Demo SOLO explícito, misma regla sin coerción que
 * worker/auth/demo-guard.ts:
 *   demo <=> (DEMO_MODE='true' O APP_ENV='demo')
 *            Y NO (DEMO_MODE='false' O APP_ENV='production')
 * - Señal POSITIVA solo string exacto ('true'/'demo', con trim y sin
 *   importar mayúsculas): un DEMO_MODE=true booleano, un 1 o un objeto
 *   con toString() NO cuentan como demo (nada de String()).
 * - Señal NEGATIVA: string explícito ('false'/'production', mismo
 *   trim/case) y además DEMO_MODE=false booleano, porque apagar la
 *   demo debe ganar siempre, igual que en auth.
 * - Cualquier otro valor ('1', 'yes', 'prod', ausente) no es señal.
 *   Sin señal explícita isDemo es false y no hay contradicción: por
 *   contrato las integraciones no ponen freno demo (las cuentas demo
 *   sí quedan bloqueadas en auth, que es fail-closed en esa dirección).
 * - La señal negativa gana ante contradicción: isDemo false, pero
 *   hasContradictoryDemoSignals true y eso frena toda salida externa
 *   (Messenger/Resend/DeepSeek/Google; la única excepción del sistema
 *   es el siteverify de Turnstile, que no vive en este módulo).
 */
function demoSignals(
  env: IntegrationEnv | null | undefined,
): { positive: boolean; negative: boolean } {
  const appEnv = envSignal(env?.APP_ENV);
  const demoMode = envSignal(env?.DEMO_MODE);
  return {
    // Positiva: solo string exacto; true booleano/1/'yes' no abren demo.
    positive: demoMode === 'true' || appEnv === 'demo',
    // Negativa: string explícito o DEMO_MODE=false booleano (apagar gana).
    negative:
      demoMode === 'false' || appEnv === 'production' || env?.DEMO_MODE === false,
  };
}

export function messengerTestPsid(
  env: IntegrationEnv | null | undefined,
): string {
  return typeof env?.MESSENGER_TEST_PSID === 'string'
    ? env.MESSENGER_TEST_PSID.trim()
    : '';
}

export function messengerPsidAllowed(
  env: IntegrationEnv | null | undefined,
  psid: string,
): boolean {
  const testPsid = messengerTestPsid(env);
  return !testPsid || psid === testPsid;
}

export function isDemo(env: IntegrationEnv | null | undefined): boolean {
  const { positive, negative } = demoSignals(env);
  return positive && !negative;
}

/**
 * Señales demo contradictorias (p. ej. DEMO_MODE='true' con
 * APP_ENV='production', o APP_ENV='demo' con DEMO_MODE='false' o con
 * DEMO_MODE=false booleano).
 * isDemo es false (la negativa gana, como en auth), pero para ENVÍOS
 * externos la contradicción es fail-closed: cero salidas a
 * Messenger/Resend/DeepSeek/Google hasta que se corrija la
 * configuración, porque una de las señales pedía demo (no enviar) y
 * no se adivina cuál manda.
 */
export function hasContradictoryDemoSignals(
  env: IntegrationEnv | null | undefined,
): boolean {
  const { positive, negative } = demoSignals(env);
  return positive && negative;
}

/**
 * Nombre de error seguro para logs/detail: solo un identificador
 * simple validado o 'UnknownError' (mismo criterio que el
 * safeErrorName de notifications.ts). Nunca el objeto/mensaje/stack
 * crudos ni un `name` artesanal con texto libre: `err.name` es
 * asignable y podría ecoar PII o un secreto.
 */
const SAFE_ERROR_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

export function errorName(err: unknown): string {
  try {
    const name = err instanceof Error ? err.name : '';
    return typeof name === 'string' && SAFE_ERROR_NAME.test(name)
      ? name
      : 'UnknownError';
  } catch {
    // Un getter de `name` que truena tampoco debe filtrar ni romper logs.
    return 'UnknownError';
  }
}

export function tenantTimezone(env: IntegrationEnv): string {
  return env.TIMEZONE || 'America/Mexico_City';
}

/**
 * Enlace público de agenda.
 *
 * La página pública real es `/` y la reserva es un MODAL (BookingFlow en
 * src/public/PublicApp.tsx); no existe una ruta pública de reserva aparte.
 * Por eso el enlace es `${APP_BASE_URL}/?reservar=1&tenant=<slug>&...`:
 * el coordinador/UI debe leer `reservar=1` (y serviceId/clinicId/doctorId
 * si vienen) al cargar `/` y abrir el modal de reserva con esa
 * preselección. Sin ese cableado en la UI el enlace solo abre el inicio
 * del consultorio (equivalente a `/#agenda`), sin abrir la reserva.
 */
export function bookingUrl(
  env: IntegrationEnv,
  tenantSlug: string,
  params: Record<string, string | undefined> = {},
): string {
  const base = (env.APP_BASE_URL || '').replace(/\/+$/, '');
  const qs = new URLSearchParams({ reservar: '1', tenant: tenantSlug });
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
  return `${base}/?${qs.toString()}`;
}

/* ------------------------------------------------------------------ */
/* Introspección defensiva de esquema                                  */
/*                                                                     */
/* El esquema exacto lo define el agente 2; para no acoplarnos a      */
/* nombres de columna aún no publicados, leemos PRAGMA table_info y   */
/* solo escribimos columnas que existen. Si la tabla no existe, las   */
/* funciones devuelven false/[] en vez de tronar.                      */
/* ------------------------------------------------------------------ */

const columnCache = new WeakMap<object, Map<string, Set<string>>>();
const SAFE_TABLE = /^[a-z_][a-z0-9_]*$/i;

export async function tableColumns(
  env: IntegrationEnv,
  table: string,
): Promise<Set<string>> {
  if (!SAFE_TABLE.test(table)) return new Set();
  let perEnv = columnCache.get(env);
  if (!perEnv) {
    perEnv = new Map();
    columnCache.set(env, perEnv);
  }
  const cached = perEnv.get(table);
  if (cached) return cached;
  let cols = new Set<string>();
  try {
    const { results } = await env.DB.prepare(`PRAGMA table_info(${table})`).all<{
      name: string;
    }>();
    cols = new Set(results.map((r) => r.name));
  } catch {
    cols = new Set();
  }
  perEnv.set(table, cols);
  return cols;
}

/** Inserta solo las columnas que existen en la tabla. false si no se pudo. */
export async function insertRow(
  env: IntegrationEnv,
  table: string,
  data: Record<string, unknown>,
): Promise<boolean> {
  const cols = await tableColumns(env, table);
  if (cols.size === 0) return false;
  const entries = Object.entries(data).filter(
    ([k, v]) => cols.has(k) && v !== undefined,
  );
  if (entries.length === 0) return false;
  const names = entries.map(([k]) => k);
  const sql = `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names
    .map(() => '?')
    .join(', ')})`;
  try {
    await env.DB.prepare(sql)
      .bind(...entries.map(([, v]) => v as string | number | null))
      .run();
    return true;
  } catch (err) {
    console.error(`[integrations] insert ${table} falló (${errorName(err)}).`);
    return false;
  }
}

/** Actualiza por id solo columnas existentes. Devuelve filas afectadas. */
export async function updateRowById(
  env: IntegrationEnv,
  table: string,
  id: string,
  data: Record<string, unknown>,
): Promise<number> {
  const cols = await tableColumns(env, table);
  if (cols.size === 0 || !cols.has('id')) return 0;
  const entries = Object.entries(data).filter(
    ([k, v]) => cols.has(k) && v !== undefined && k !== 'id',
  );
  if (entries.length === 0) return 0;
  const sql = `UPDATE ${table} SET ${entries
    .map(([k]) => `${k} = ?`)
    .join(', ')} WHERE id = ?`;
  try {
    const res = await env.DB.prepare(sql)
      .bind(...entries.map(([, v]) => v as string | number | null), id)
      .run();
    return res.meta.changes ?? 0;
  } catch (err) {
    console.error(`[integrations] update ${table} falló (${errorName(err)}).`);
    return 0;
  }
}

/** SELECT * tenant-scoped tolerante: [] si la tabla no existe. */
export async function selectTenantRows<T extends Record<string, unknown>>(
  env: IntegrationEnv,
  table: string,
  tenantId: string,
  extraWhere = '',
  extraBinds: (string | number)[] = [],
  limit = 200,
): Promise<T[]> {
  if (!SAFE_TABLE.test(table)) return [];
  const cols = await tableColumns(env, table);
  if (cols.size === 0) return [];
  const where: string[] = [];
  const binds: (string | number)[] = [];
  if (cols.has('tenant_id')) {
    where.push('tenant_id = ?');
    binds.push(tenantId);
  }
  if (extraWhere) {
    where.push(extraWhere);
    binds.push(...extraBinds);
  }
  const sql = `SELECT * FROM ${table}${
    where.length ? ` WHERE ${where.join(' AND ')}` : ''
  } LIMIT ${Math.max(1, Math.min(limit, 500))}`;
  try {
    const { results } = await env.DB.prepare(sql).bind(...binds).all<T>();
    return results;
  } catch (err) {
    console.error(`[integrations] select ${table} falló (${errorName(err)}).`);
    return [];
  }
}

/** Primer valor definido entre alias de columna. */
export function pick<T = unknown>(
  row: Record<string, unknown>,
  aliases: string[],
): T | undefined {
  for (const a of aliases) {
    const v = row[a];
    if (v !== undefined && v !== null && v !== '') return v as T;
  }
  return undefined;
}

export function isTruthyFlag(v: unknown): boolean {
  return v === 1 || v === true || v === '1' || v === 'true';
}

/** Fila "activa" si no trae bandera o la trae encendida. */
export function rowIsActive(row: Record<string, unknown>): boolean {
  for (const key of ['is_active', 'active', 'enabled', 'is_enabled']) {
    if (key in row && row[key] !== null && row[key] !== undefined) {
      return isTruthyFlag(row[key]);
    }
  }
  const status = row['status'];
  if (typeof status === 'string') {
    return !['inactive', 'disabled', 'archived', 'deleted'].includes(
      status.toLowerCase(),
    );
  }
  return true;
}
