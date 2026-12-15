/**
 * Rate limit básico de ventana fija.
 *
 * Primario: tabla D1 rate_limits(bucket_key TEXT PK, count INTEGER, window_start TEXT, expires_at TEXT)
 * — compartido entre isolates del Worker.
 * Fallback: memoria del isolate si D1 falla o la tabla aún no existe
 * (mejor limitar por isolate que no limitar; se registra el fallo).
 *
 * Atómico (REVIEW-4 A4): el incremento es UNA sola sentencia
 * INSERT ... ON CONFLICT DO UPDATE ... RETURNING, así una ráfaga paralela
 * no puede leer el mismo count y rebasar el límite. La ventana vencida se
 * reinicia dentro de la misma sentencia (CASE sobre window_start).
 * La clave se guarda hasheada (SHA-256) para no almacenar emails/IPs en claro.
 *
 * Fail-closed: parámetros inválidos, binding D1 ausente, fallo al hashear
 * o un RETURNING corrupto DENIEGAN (nunca lanzan al caller, que podría
 * fallar abierto, y nunca acuñan una cubeta fresca en memoria). Solo un
 * error de transporte de D1 cae al fallback en memoria, que también
 * limita y deniega claves nuevas si está lleno de cubetas vigentes.
 * Los logs llevan solo un nombre de error de allowlist (safeErrorName),
 * jamás la clave ni el mensaje crudo, y van con tope de frecuencia para
 * que un flood no se convierta en flood de logs.
 */
import { nowIso, sha256hex } from './db';
import { logError } from './logger';

export interface RateLimitResult {
  allowed: boolean;
  /** Intentos restantes en la ventana (0 si bloqueado). */
  remaining: number;
  /** Segundos para reintentar si está bloqueado. */
  retryAfterSeconds: number;
}

interface MemoryEntry {
  count: number;
  windowStartMs: number;
  /** Ventana propia de la cubeta: podar con la ventana de OTRA cubeta
   * reiniciaría contadores largos antes de tiempo. */
  windowSeconds: number;
}
const memory = new Map<string, MemoryEntry>();

/** Tope del fallback en memoria: sin él, claves rotadas lo harían crecer sin fin. */
const MEMORY_MAX_ENTRIES = 10_000;

/** SHA-256 hex exacto: si el helper devolviera otra cosa, no se persiste. */
const HASHED_KEY_SHAPE = /^[0-9a-f]{64}$/;
/** Caracteres de control en la clave: colisiones/confusión de cubetas. */
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
/** Desfase de reloj tolerado antes de tratar window_start como corrupto. */
const CLOCK_SKEW_MS = 60_000;

function isValidKey(key: unknown): key is string {
  return (
    typeof key === 'string' &&
    key.length > 0 &&
    key.length <= 512 &&
    key.trim().length > 0 &&
    !CONTROL_CHARS.test(key)
  );
}

function denied(retryAfterSeconds: number): RateLimitResult {
  return { allowed: false, remaining: 0, retryAfterSeconds };
}

/** Log sin PII y con tope: 1 por minuto e isolate; lib/logger reduce
 *  el error a su nombre de allowlist y redacta el resto. */
let lastLogMs = 0;
function logFailure(kind: string, err: unknown): void {
  const nowMs = Date.now();
  if (nowMs - lastLogMs < 60_000) return;
  lastLogMs = nowMs;
  logError(`rate_limits ${kind}:`, err);
}

let lastPruneMs = 0;
function pruneMemory(nowMs: number): void {
  if (memory.size < MEMORY_MAX_ENTRIES) return;
  // Con la memoria llena de cubetas vigentes, escanear las 10k en cada
  // clave nueva sería amplificación de CPU para quien rota claves: se
  // poda como mucho cada 5 s y mientras tanto la clave nueva se deniega
  // (fail-closed; a lo sumo espera unos segundos tras vencer ventanas).
  if (nowMs - lastPruneMs < 5_000) return;
  lastPruneMs = nowMs;
  for (const [key, entry] of memory) {
    if (nowMs - entry.windowStartMs >= entry.windowSeconds * 1000) memory.delete(key);
  }
  // NUNCA evictar cubetas vigentes: rotar 10k claves falsas borraría el
  // contador del atacante y le daría ventana nueva (bypass del fallback).
  // Si sigue lleno, checkMemory rechaza claves nuevas (fail-closed)
  // hasta que venzan las ventanas existentes.
}

function checkMemory(key: string, limit: number, windowSeconds: number, nowMs: number): RateLimitResult {
  const entry = memory.get(key);
  // La ventana efectiva es la MAYOR vista para la cubeta: si este caller
  // pide una ventana más larga que la que creó la cubeta, no debe
  // reiniciarse al vencer la corta (en D1 el cutoff largo ya la conserva;
  // aquí se iguala). Una ventana más corta nunca acorta la vigente.
  const effectiveWindow = entry ? Math.max(entry.windowSeconds, windowSeconds) : windowSeconds;
  if (!entry || nowMs - entry.windowStartMs >= effectiveWindow * 1000) {
    if (!entry) {
      pruneMemory(nowMs);
      if (memory.size >= MEMORY_MAX_ENTRIES) {
        return { allowed: false, remaining: 0, retryAfterSeconds: windowSeconds };
      }
    }
    memory.set(key, { count: 1, windowStartMs: nowMs, windowSeconds });
    return { allowed: true, remaining: limit - 1, retryAfterSeconds: 0 };
  }
  // La ventana de la cubeta solo se ALARGA, nunca se acorta: si un
  // caller reusa la clave con una ventana mayor, reiniciar con la
  // corta original daría intentos extra antes de tiempo. (En D1 la
  // ventana larga ya manda vía cutoff; aquí se iguala el criterio.)
  if (windowSeconds > entry.windowSeconds) entry.windowSeconds = windowSeconds;
  // Tope al contador (máximo límite válido + 1): no crecer sin fin ante
  // un flood sostenido, sin subcontar si otro caller usa un límite mayor.
  if (entry.count <= 10_000) entry.count += 1;
  if (entry.count > limit) {
    const retry = Math.ceil((entry.windowStartMs + entry.windowSeconds * 1000 - nowMs) / 1000);
    // Tope en la ventana, como en D1: un reloj que retrocede no debe
    // producir un Retry-After mayor que la propia ventana.
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.min(Math.max(retry, 1), entry.windowSeconds),
    };
  }
  return { allowed: true, remaining: limit - entry.count, retryAfterSeconds: 0 };
}

/**
 * Cuenta un intento para `key` y dice si está permitido.
 * Llamar ANTES de procesar (p. ej. antes de verificar la contraseña).
 *
 * Una sola sentencia atómica en D1 (REVIEW-4 A4): inserta count=1 o, si la
 * cubeta ya existe, incrementa — o reinicia a 1 si la ventana ya venció
 * (window_start <= ahora - ventana). RETURNING devuelve el count ya
 * incrementado, sin lectura previa que pueda quedar obsoleta en paralelo.
 */
export async function checkRateLimit(
  db: D1Database,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  // Parámetros inválidos = fail-closed, nunca "sin límite": enteros
  // acotados y clave no vacía (una clave vacía compartiría cubeta global
  // y un límite fraccionario/gigante sería un bug del caller).
  if (
    !isValidKey(key) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 10_000 ||
    !Number.isInteger(windowSeconds) ||
    windowSeconds < 1 ||
    windowSeconds > 86_400 ||
    // Binding ausente o de forma inesperada = mala configuración:
    // denegar, no degradar en silencio al límite por isolate.
    !db ||
    typeof db.prepare !== 'function'
  ) {
    return denied(60);
  }
  let hashedKey: string;
  try {
    hashedKey = await sha256hex(key);
  } catch (err) {
    // Sin hash no se guarda la clave en claro ni se deja pasar: denegar.
    logFailure('hash falló, denegando', err);
    return denied(60);
  }
  if (!HASHED_KEY_SHAPE.test(hashedKey)) {
    logFailure('hash con forma inesperada, denegando', new Error('hash_shape'));
    return denied(60);
  }
  const nowMs = Date.now();
  const now = nowIso(new Date(nowMs));
  const expires = nowIso(new Date(nowMs + windowSeconds * 1000));
  // Ventana vencida <=> window_start <= cutoff (equivalente a
  // ahora - window_start >= ventana, como la versión anterior).
  const cutoff = nowIso(new Date(nowMs - windowSeconds * 1000));
  try {
    const row = await db
      .prepare(
        `INSERT INTO rate_limits (bucket_key, count, window_start, expires_at, updated_at)
         VALUES (?, 1, ?, ?, ?)
         ON CONFLICT(bucket_key) DO UPDATE SET
           count = CASE WHEN rate_limits.window_start <= ? THEN 1 ELSE rate_limits.count + 1 END,
           window_start = CASE WHEN rate_limits.window_start <= ? THEN excluded.window_start ELSE rate_limits.window_start END,
           expires_at = CASE WHEN rate_limits.window_start <= ? THEN excluded.expires_at ELSE rate_limits.expires_at END,
           updated_at = excluded.updated_at
         RETURNING count, window_start`,
      )
      .bind(hashedKey, now, expires, now, cutoff, cutoff, cutoff)
      .first<{ count: number; window_start: string }>();
    // RETURNING corrupto (sin fila, count no entero, window_start no
    // parseable o en el futuro más allá del desfase de reloj) DENIEGA:
    // caer a memoria acuñaría una cubeta fresca y saltaría el contador
    // real. Solo los errores de transporte de D1 usan el fallback.
    const windowStartMs =
      row && typeof row.window_start === 'string' ? Date.parse(row.window_start) : Number.NaN;
    if (
      !row ||
      !Number.isInteger(row.count) ||
      row.count < 1 ||
      Number.isNaN(windowStartMs) ||
      windowStartMs > nowMs + CLOCK_SKEW_MS
    ) {
      logFailure('RETURNING corrupto, denegando', new Error('returning_shape'));
      return denied(windowSeconds);
    }
    if (row.count > limit) {
      const retry = Math.ceil((windowStartMs + windowSeconds * 1000 - nowMs) / 1000);
      // Tope en la ventana: un window_start futuro/corrupto en D1 no debe
      // producir un Retry-After de años que el cliente obedezca.
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.min(Math.max(retry, 1), windowSeconds),
      };
    }
    return { allowed: true, remaining: Math.max(limit - row.count, 0), retryAfterSeconds: 0 };
  } catch (err) {
    logFailure('D1 falló, usando memoria', err);
    return checkMemory(hashedKey, limit, windowSeconds, nowMs);
  }
}

/**
 * Rate limit SOLO en memoria del isolate, sin tocar D1.
 *
 * Para lecturas públicas baratas (GET /site, /availability): usar el
 * limitador D1 ahí convertiría cada lectura en una escritura y el
 * propio freno sería amplificación de carga bajo abuso. Este freno
 * por isolate no es un límite global (Cloudflare reparte isolates),
 * pero corta el scraping/hammering desde una IP que cae en el mismo
 * isolate sin costo de base. Las escrituras y lo sensible (login,
 * manage, reservas) siguen con checkRateLimit en D1, compartido.
 *
 * Misma disciplina que el principal: clave hasheada (nunca IP en
 * claro en memoria), parámetros inválidos o fallo al hashear
 * DENIEGAN (fail-closed), mapa acotado sin evictar cubetas vigentes.
 */
export async function checkLocalRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  if (
    !isValidKey(key) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 10_000 ||
    !Number.isInteger(windowSeconds) ||
    windowSeconds < 1 ||
    windowSeconds > 86_400
  ) {
    return denied(60);
  }
  let hashedKey: string;
  try {
    hashedKey = await sha256hex(key);
  } catch (err) {
    logFailure('local: hash falló, denegando', err);
    return denied(60);
  }
  if (!HASHED_KEY_SHAPE.test(hashedKey)) {
    logFailure('local: hash con forma inesperada, denegando', new Error('hash_shape'));
    return denied(60);
  }
  return checkMemory(hashedKey, limit, windowSeconds, Date.now());
}

/** Limpia el contador (p. ej. tras un login exitoso). Nunca lanza. */
export async function resetRateLimit(db: D1Database, key: string): Promise<void> {
  if (!isValidKey(key)) return;
  let hashedKey: string;
  try {
    hashedKey = await sha256hex(key);
  } catch (err) {
    logFailure('reset: hash falló', err);
    return;
  }
  if (!HASHED_KEY_SHAPE.test(hashedKey)) return;
  memory.delete(hashedKey);
  if (!db || typeof db.prepare !== 'function') return;
  try {
    await db.prepare('DELETE FROM rate_limits WHERE bucket_key = ?').bind(hashedKey).run();
  } catch (err) {
    // La cubeta D1 sobrevive: el siguiente check sigue contando contra
    // ella (fail-closed), no se acuña ventana nueva por el fallo.
    logFailure('reset D1 falló', err);
  }
}

/** Solo para tests: limpia el fallback en memoria. */
export function __clearMemoryRateLimits(): void {
  memory.clear();
  lastLogMs = 0;
  lastPruneMs = 0;
}
