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
 */
import { nowIso, safeErrorName, sha256hex } from './db';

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

function pruneMemory(nowMs: number): void {
  if (memory.size < MEMORY_MAX_ENTRIES) return;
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
  if (!entry || nowMs - entry.windowStartMs >= entry.windowSeconds * 1000) {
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
  entry.count += 1;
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
    typeof key !== 'string' ||
    key.length === 0 ||
    key.length > 512 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 10_000 ||
    !Number.isInteger(windowSeconds) ||
    windowSeconds < 1 ||
    windowSeconds > 86_400
  ) {
    return { allowed: false, remaining: 0, retryAfterSeconds: 60 };
  }
  const hashedKey = await sha256hex(key);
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
    if (!row || !Number.isInteger(row.count) || row.count < 1) {
      throw new Error('rate_limits: RETURNING sin fila');
    }
    if (row.count > limit) {
      const windowStartMs = Date.parse(row.window_start);
      const retry = Number.isNaN(windowStartMs)
        ? windowSeconds
        : Math.ceil((windowStartMs + windowSeconds * 1000 - nowMs) / 1000);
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
    console.error('rate_limits D1 falló, usando memoria:', safeErrorName(err));
    return checkMemory(hashedKey, limit, windowSeconds, nowMs);
  }
}

/** Limpia el contador (p. ej. tras un login exitoso). Nunca lanza. */
export async function resetRateLimit(db: D1Database, key: string): Promise<void> {
  if (typeof key !== 'string' || key.length === 0 || key.length > 512) return;
  const hashedKey = await sha256hex(key);
  memory.delete(hashedKey);
  try {
    await db.prepare('DELETE FROM rate_limits WHERE bucket_key = ?').bind(hashedKey).run();
  } catch (err) {
    console.error('resetRateLimit D1 falló:', safeErrorName(err));
  }
}

/** Solo para tests: limpia el fallback en memoria. */
export function __clearMemoryRateLimits(): void {
  memory.clear();
}
