/**
 * Guard demo fail-closed (REVIEW-TENANT T1/T2).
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
 * - Las cuentas reales (fuera del dominio demo) nunca se ven afectadas.
 *
 * isDemoAccessBlocked es la única implementación de la regla: la usan
 * el login (worker/routes/auth.ts) y las sesiones ya creadas
 * (requireAuth y getSessionUser con env). Si cambia la regla, cambiar
 * solo aquí: tests/auth.test.ts cubre login y sesión con la misma matriz.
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

/** ¿El email pertenece a una cuenta demo del seed? (insensible a caso). */
export function isDemoAccountEmail(email: unknown): boolean {
  if (typeof email !== 'string') return false;
  // Punto raíz FQDN final ('...panditomedical.ai.') es el mismo dominio:
  // sin quitarlo, una fila con ese email escaparía del guard en sesión
  // (el login ya lo rechaza en normalizeEmail, la sesión no).
  const normalized = email.trim().toLowerCase().replace(/\.+$/, '');
  return normalized.endsWith(DEMO_EMAIL_SUFFIX);
}

/** Señal textual normalizada; no-string = sin señal (nunca coerción). */
function envSignal(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

/**
 * true si la cuenta demo debe bloquearse en este entorno: no hay señal
 * demo explícita (DEMO_MODE='true' o APP_ENV='demo') o hay una señal
 * negativa explícita (APP_ENV='production' o DEMO_MODE='false').
 * Para emails no-demo siempre false.
 */
export function isDemoAccessBlocked(
  env: DemoGuardEnv | null | undefined,
  email: unknown,
): boolean {
  if (!isDemoAccountEmail(email)) return false;
  const appEnv = envSignal(env?.APP_ENV);
  const demoMode = envSignal(env?.DEMO_MODE);
  // Negativa: string explícito o DEMO_MODE=false booleano (apagar gana).
  // Positiva: solo string exacto; true booleano/1/'yes' no abren demo.
  if (appEnv === 'production' || demoMode === 'false' || env?.DEMO_MODE === false) return true;
  return demoMode !== 'true' && appEnv !== 'demo';
}
