/**
 * Guard demo fail-closed (REVIEW-TENANT T1/T2) + puerta de producción.
 *
 * Las cuentas demo del seed (@demo.panditomedical.ai, incluida la
 * superadmin) tienen contraseñas documentadas: solo pueden operar en un
 * despliegue demo explícito. Regla única para login y sesiones:
 *
 *   permitido  <=>  (DEMO_MODE='true' O APP_ENV='demo')
 *                   Y NO (DEMO_MODE='false' O APP_ENV='production')
 *
 * - Fail-closed: si faltan ambas vars, están vacías o traen valores no
 *   estándar ('0', '1', 'yes', 'prod', 'staging', 'development', 'test'
 *   por sí solos), la cuenta demo NO entra y su sesión se revoca. Olvidar
 *   las vars en un despliegue ya no deja la demo abierta.
 * - Una señal negativa explícita gana ante una contradicción:
 *   APP_ENV='production' bloquea aunque DEMO_MODE='true', y
 *   DEMO_MODE='false' bloquea aunque APP_ENV='demo'.
 * - Comparación insensible a mayúsculas y espacios alrededor; cualquier
 *   otro valor no cuenta como señal explícita.
 * - Tipos no-string en env (vars de wrangler pueden llegar booleanas o
 *   numéricas según cómo se declaren): la señal POSITIVA solo la da el
 *   string exacto ('true'/'demo'); un DEMO_MODE=true booleano NO abre
 *   la demo. La señal NEGATIVA sí acepta además DEMO_MODE=false
 *   booleano, porque apagar la demo debe ganar siempre (fail-closed en
 *   ambas direcciones para las cuentas demo).
 * - Env ilegible (getter que lanza, proxy roto): la cuenta demo se
 *   bloquea y Turnstile se considera obligatorio; nunca se asume demo
 *   ni se omite la verificación por un error de lectura.
 * - Las cuentas reales (fuera del dominio demo) nunca se ven afectadas.
 *
 * isDemoAccessBlocked es la única implementación de la regla: la usan
 * el login (worker/routes/auth.ts) y las sesiones ya creadas
 * (requireAuth y getSessionUser con env). Si cambia la regla, cambiar
 * solo aquí: tests/auth.test.ts cubre login y sesión con la misma matriz.
 *
 * Turnstile obligatorio fuera de demo (bloqueante de producción):
 * isTurnstileRequired/getTurnstileBlocker son la decisión canónica que
 * debe consumir la ruta pública (worker/routes/public.ts): fuera de un
 * despliegue demo explícito —incluido env ausente, no estándar o con
 * señales contradictorias— Turnstile es obligatorio y la falta de
 * llaves utilizables es un bloqueante fail-closed (rechazar la
 * escritura pública), nunca una omisión silenciosa. En demo explícito
 * solo es obligatorio si hay secret utilizable (siteverify actual).
 * Estos helpers jamás devuelven el valor de ninguna llave, solo códigos.
 *
 * getProductionEnvBlockers resume la puerta de entorno para producción:
 * demo explícitamente apagada (APP_ENV='production' Y
 * DEMO_MODE='false', strings) y Turnstile configurado. Lista vacía NO
 * basta para producción: además hay que eliminar/desactivar las cuentas
 * demo sembradas en la D1 real y cerrar el resto de bloqueantes
 * (docs/SECURITY-PRIVACY.md); este módulo no puede ver la base de datos.
 */

/** Dominio de las cuentas demo sembradas con contraseñas conocidas. */
export const DEMO_EMAIL_SUFFIX = '@demo.panditomedical.ai';

/**
 * Vars de entorno que deciden si el despliegue es demo explícito.
 * unknown a propósito: en runtime pueden no ser string (boolean/number
 * de una var mal declarada) y la regla debe juzgar el valor real, no
 * el tipo declarado en Env.
 */
export interface DemoGuardEnv {
  APP_ENV?: unknown;
  DEMO_MODE?: unknown;
}

/** Vars de Turnstile juzgadas por la puerta de producción (sin valores). */
export interface TurnstileGuardEnv extends DemoGuardEnv {
  TURNSTILE_SECRET_KEY?: unknown;
  TURNSTILE_SITE_KEY?: unknown;
}

/** ¿El email pertenece a una cuenta demo del seed? (insensible a caso). */
export function isDemoAccountEmail(email: unknown): boolean {
  if (typeof email !== 'string') return false;
  // Clasificación fail-closed: NFKC pliega variantes fullwidth
  // ('＠', '．') a ASCII, los puntos ideográficos cuentan como '.',
  // y se retiran invisibles (zero-width/BOM), controles y espacios en
  // cualquier posición, para que una fila o un login disfrazado con
  // esos caracteres no escape del guard. Solo clasifica: un email real
  // válido no contiene esos caracteres, así que ninguna cuenta real
  // queda marcada demo por esta normalización. Un subdominio
  // (x@sub.demo.panditomedical.ai) NO es cuenta demo del seed.
  const normalized = email
    .normalize('NFKC')
    .replace(/[。｡]/g, '.')
    .replace(/[\s\u0000-\u001f\u007f\u200b-\u200d\u2060\ufeff]/g, '')
    .toLowerCase()
    // Punto raíz FQDN final ('...panditomedical.ai.') es el mismo dominio:
    // sin quitarlo, una fila con ese email escaparía del guard en sesión
    // (el login ya lo rechaza en normalizeEmail, la sesión no).
    .replace(/\.+$/, '');
  return normalized.endsWith(DEMO_EMAIL_SUFFIX);
}

/** Señal textual normalizada; no-string = sin señal (nunca coerción). */
function envSignal(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

/** Centinela de lectura de env fallida (getter/proxy que lanza). */
const UNREADABLE = Symbol('env-unreadable');

/** Lee una var sin propagar errores: ilegible = centinela, no excepción. */
function readEnv(
  env: DemoGuardEnv | TurnstileGuardEnv | null | undefined,
  key: 'APP_ENV' | 'DEMO_MODE' | 'TURNSTILE_SECRET_KEY' | 'TURNSTILE_SITE_KEY',
): unknown {
  try {
    return (env as Record<string, unknown> | null | undefined)?.[key];
  } catch {
    return UNREADABLE;
  }
}

/**
 * true si la cuenta demo debe bloquearse en este entorno: no hay señal
 * demo explícita (DEMO_MODE='true' o APP_ENV='demo') o hay una señal
 * negativa explícita (APP_ENV='production' o DEMO_MODE='false').
 * Para emails no-demo siempre false. Env ilegible bloquea (fail-closed).
 */
export function isDemoAccessBlocked(
  env: DemoGuardEnv | null | undefined,
  email: unknown,
): boolean {
  if (!isDemoAccountEmail(email)) return false;
  try {
    const appEnv = envSignal(env?.APP_ENV);
    const demoMode = envSignal(env?.DEMO_MODE);
    // Negativa: string explícito o DEMO_MODE=false booleano (apagar gana).
    // Positiva: solo string exacto; true booleano/1/'yes' no abren demo.
    if (appEnv === 'production' || demoMode === 'false' || env?.DEMO_MODE === false) return true;
    return demoMode !== 'true' && appEnv !== 'demo';
  } catch {
    // Env ilegible: no se puede probar que sea demo explícito.
    return true;
  }
}

/**
 * true solo en despliegue demo explícito (misma regla que deja entrar
 * a las cuentas demo). Env ausente/no estándar/contradictorio/ilegible
 * => false: todo lo que no sea demo probado se trata como fuera de demo.
 */
export function isExplicitDemoDeployment(
  env: DemoGuardEnv | null | undefined,
): boolean {
  return !isDemoAccessBlocked(env, `guard${DEMO_EMAIL_SUFFIX}`);
}

/**
 * Señales demo contradictorias (positiva y negativa a la vez) o env
 * ilegible: en ambos casos no se puede afirmar el entorno y el freno
 * fail-closed manda (cuentas demo bloqueadas, Turnstile obligatorio,
 * cero salidas externas en integraciones).
 */
export function hasContradictoryDemoSignals(
  env: DemoGuardEnv | null | undefined,
): boolean {
  const rawAppEnv = readEnv(env, 'APP_ENV');
  const rawDemoMode = readEnv(env, 'DEMO_MODE');
  if (rawAppEnv === UNREADABLE || rawDemoMode === UNREADABLE) return true;
  const appEnv = envSignal(rawAppEnv);
  const demoMode = envSignal(rawDemoMode);
  const positive = demoMode === 'true' || appEnv === 'demo';
  const negative =
    appEnv === 'production' || demoMode === 'false' || rawDemoMode === false;
  return positive && negative;
}

/**
 * Llave de Turnstile utilizable: string no vacío tras trim y sin
 * espacios ni controles internos (una llave real no los contiene; si
 * los trae es configuración rota, no una llave que Cloudflare acepte).
 * Nunca se devuelve ni se registra el valor, solo este booleano.
 */
function isUsableTurnstileKey(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.trim() !== '' &&
    !/[\s\u0000-\u001f\u007f]/.test(value.trim())
  );
}

/** Var presente con algo (aunque sea inutilizable); blanco/ausente = no. */
function isPresent(value: unknown): boolean {
  if (value === UNREADABLE) return true;
  if (value === undefined || value === null) return false;
  return !(typeof value === 'string' && value.trim() === '');
}

/**
 * Turnstile obligatorio: SIEMPRE fuera de demo explícito (producción,
 * staging, env ausente/no estándar/contradictorio/ilegible), aunque
 * falte el secret — la falta es bloqueante, no permiso para omitirlo.
 * En demo explícito, obligatorio solo si hay secret utilizable, para
 * conservar el siteverify actual cuando la demo sí lo configura.
 */
export function isTurnstileRequired(
  env: TurnstileGuardEnv | null | undefined,
): boolean {
  if (!isExplicitDemoDeployment(env)) return true;
  return isUsableTurnstileKey(readEnv(env, 'TURNSTILE_SECRET_KEY'));
}

export type TurnstileBlocker =
  | 'turnstile_not_configured'
  | 'turnstile_misconfigured';

/**
 * Bloqueante de Turnstile o null si puede operar:
 * - null: no es obligatorio (demo explícito sin secret) o ambas llaves
 *   (secret + site key) son utilizables.
 * - 'turnstile_not_configured': obligatorio y ninguna llave presente.
 * - 'turnstile_misconfigured': obligatorio y falta una llave, o alguna
 *   presente es inutilizable (no-string, blanco con la otra presente,
 *   espacios internos, env ilegible). Sin site key el front no puede
 *   obtener token; sin secret el servidor no puede verificar: en ambos
 *   casos la escritura pública debe rechazarse (fail-closed), no pasar
 *   sin verificación.
 */
export function getTurnstileBlocker(
  env: TurnstileGuardEnv | null | undefined,
): TurnstileBlocker | null {
  if (!isTurnstileRequired(env)) return null;
  const secret = readEnv(env, 'TURNSTILE_SECRET_KEY');
  const siteKey = readEnv(env, 'TURNSTILE_SITE_KEY');
  if (isUsableTurnstileKey(secret) && isUsableTurnstileKey(siteKey)) return null;
  if (!isPresent(secret) && !isPresent(siteKey)) return 'turnstile_not_configured';
  return 'turnstile_misconfigured';
}

export type ProductionEnvBlocker =
  | 'demo_enabled'
  | 'demo_signals_contradictory'
  | 'demo_not_explicitly_disabled'
  | TurnstileBlocker;

/**
 * Puerta de entorno para producción (solo env, sin tocar DB ni secretos):
 * - 'demo_enabled': despliegue demo explícito; las cuentas demo del seed
 *   podrían entrar. Incompatible con producción.
 * - 'demo_signals_contradictory': positiva y negativa a la vez (o env
 *   ilegible); corregir la configuración antes de cualquier dato real.
 * - 'demo_not_explicitly_disabled': demo bloqueada en la práctica pero
 *   sin la pareja canónica APP_ENV='production' + DEMO_MODE='false'
 *   (strings): producción exige demo apagada explícita, no por omisión.
 * - Bloqueante de Turnstile si aplica (obligatorio fuera de demo).
 * Lista vacía = entorno listo en este frente; NO sustituye eliminar las
 * cuentas demo de la D1 real ni el resto de bloqueantes de producción.
 */
export function getProductionEnvBlockers(
  env: TurnstileGuardEnv | null | undefined,
): ProductionEnvBlocker[] {
  const blockers: ProductionEnvBlocker[] = [];
  if (isExplicitDemoDeployment(env)) {
    blockers.push('demo_enabled');
  } else if (hasContradictoryDemoSignals(env)) {
    blockers.push('demo_signals_contradictory');
  } else {
    const appEnv = envSignal(readEnv(env, 'APP_ENV'));
    const demoMode = envSignal(readEnv(env, 'DEMO_MODE'));
    if (appEnv !== 'production' || demoMode !== 'false') {
      blockers.push('demo_not_explicitly_disabled');
    }
  }
  const turnstile = getTurnstileBlocker(env);
  if (turnstile) blockers.push(turnstile);
  return blockers;
}
