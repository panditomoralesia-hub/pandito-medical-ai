/**
 * Hash de contraseñas con PBKDF2-HMAC-SHA256 vía WebCrypto (Worker + Node).
 *
 * FORMATO (contrato con agente 2 / seed-demo.sql):
 *   pbkdf2$<iteraciones>$<saltBase64>$<hashBase64>
 * Parámetros de producción: 300000 iteraciones totales (3x el valor
 * anterior; OWASP recomienda 600000 para PBKDF2-HMAC-SHA256, pero eso
 * duplica la latencia/CPU de cada login en Workers y rompe los
 * timeouts de la suite auth: el mecanismo encadenado permite subirlo
 * cuando se mida CPU en producción), salt aleatorio 16 bytes, clave
 * derivada 32 bytes, base64 estándar con padding.
 *
 * Tope de plataforma: el runtime desplegado de Cloudflare Workers
 * RECHAZA deriveBits PBKDF2 con más de 100000 iteraciones por llamada
 * ("iteration counts above 100000 are not supported"; Node y el
 * workerd local NO lo imponen, así que subir el número a secas pasa
 * los tests y rompe el login en producción). Por eso el total se
 * deriva encadenando bloques de ≤100000: dk0 = PBKDF2(pw, salt, bloque),
 * dk_i = PBKDF2(dk_{i-1}, salt||byte(i), bloque). Cada intento de
 * adivinar paga las 300000 iteraciones en serie, igual que un PBKDF2
 * único de ese total.
 * Compatibilidad: con ≤100000 iteraciones hay un solo bloque y el
 * resultado es PBKDF2 estándar exacto (Node: crypto.pbkdf2Sync(password,
 * salt, 100000, 32, 'sha256')), así los hashes viejos del seed/DB
 * verifican tal cual y se regeneran a 300000 al login (needsRehash).
 */
import { base64ToBytes, bytesToBase64, timingSafeEqual } from '../lib/db';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '../lib/validate';

export const PBKDF2_ITERATIONS = 300_000;
export const PBKDF2_SALT_BYTES = 16;
export const PBKDF2_KEY_BYTES = 32;
/** Máximo por llamada deriveBits en Workers desplegado (ver cabecera). */
export const PBKDF2_MAX_BLOCK_ITERATIONS = 100_000;
/** Techo al verificar: un hash corrupto/malicioso no debe quemar CPU. */
const MAX_VERIFY_ITERATIONS = 1_200_000;

const encoder = new TextEncoder();

async function deriveBlock(
  material: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  keyBytes: number,
): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey('raw', material as BufferSource, 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    keyMaterial,
    keyBytes * 8,
  );
  return new Uint8Array(bits);
}

/**
 * Deriva `iterations` totales encadenando bloques de
 * ≤PBKDF2_MAX_BLOCK_ITERATIONS (tope de Workers). Un solo bloque =
 * PBKDF2 estándar (hashes legados ≤100000 intactos). En bloques
 * siguientes el material es la salida anterior y el salt lleva el
 * índice de bloque, para que ningún bloque se pueda precomputar ni
 * reutilizar entre rondas.
 */
async function derive(password: string, salt: Uint8Array, iterations: number, keyBytes: number): Promise<Uint8Array> {
  let material: Uint8Array = encoder.encode(password);
  let remaining = iterations;
  let block = 0;
  let out: Uint8Array = new Uint8Array(keyBytes);
  while (remaining > 0) {
    const chunk = Math.min(PBKDF2_MAX_BLOCK_ITERATIONS, remaining);
    const blockSalt = block === 0 ? salt : Uint8Array.from([...salt, block & 0xff]);
    out = await deriveBlock(material, blockSalt, chunk, keyBytes);
    material = out;
    remaining -= chunk;
    block += 1;
  }
  return out;
}

export interface HashOptions {
  iterations?: number;
  /** Solo para tests/vectores; en producción dejar que se genere aleatorio. */
  salt?: Uint8Array;
}

export async function hashPassword(password: string, options: HashOptions = {}): Promise<string> {
  // Fail-closed ante parámetros de caller inválidos: nunca emitir un hash
  // débil/corrupto (iteraciones 0/fraccionarias, salt corto, clave vacía).
  // Política de longitud al crear: MIN_PASSWORD_LENGTH..MAX_PASSWORD_LENGTH.
  // Solo aquí: verifyPassword/parseLoginBody aceptan contraseñas legadas
  // más cortas para no bloquear cuentas existentes (ver lib/validate.ts);
  // su rehash al login lanzará y el caller lo trata best-effort.
  if (
    typeof password !== 'string' ||
    password.length < MIN_PASSWORD_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    throw new Error('Contraseña inválida');
  }
  const iterations = options.iterations ?? PBKDF2_ITERATIONS;
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > MAX_VERIFY_ITERATIONS) {
    throw new Error('Iteraciones PBKDF2 inválidas');
  }
  if (
    options.salt !== undefined &&
    (!(options.salt instanceof Uint8Array) || options.salt.length < 8 || options.salt.length > 64)
  ) {
    throw new Error('Salt PBKDF2 inválido');
  }
  const salt = options.salt ?? crypto.getRandomValues(new Uint8Array(PBKDF2_SALT_BYTES));
  const hash = await derive(password, salt, iterations, PBKDF2_KEY_BYTES);
  return `pbkdf2$${iterations}$${bytesToBase64(salt)}$${bytesToBase64(hash)}`;
}

interface ParsedHash {
  iterations: number;
  salt: Uint8Array;
  hash: Uint8Array;
}

export function parsePasswordHash(stored: string): ParsedHash | null {
  if (typeof stored !== 'string') return null;
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return null;
  // Iteraciones solo en decimal canónico: Number() aceptaría '1e5', '+100000',
  // ' 100000' o '0x186a0', que no son el formato del contrato/seed.
  if (!/^(0|[1-9]\d*)$/.test(parts[1])) return null;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > MAX_VERIFY_ITERATIONS) return null;
  try {
    const salt = base64ToBytes(parts[2]);
    const hash = base64ToBytes(parts[3]);
    // Base64 canónico estricto (con padding): atob es permisivo con espacios,
    // padding ausente y bits de relleno no nulos; un hash guardado así no es
    // del formato del contrato y se rechaza en vez de reinterpretarse.
    if (bytesToBase64(salt) !== parts[2] || bytesToBase64(hash) !== parts[3]) return null;
    if (salt.length < 8 || salt.length > 64) return null;
    if (hash.length < 16 || hash.length > 64) return null;
    return { iterations, salt, hash };
  } catch {
    return null;
  }
}

/**
 * Relleno de trabajo PBKDF2: toda verificación cuesta al menos
 * PBKDF2_ITERATIONS, igual que el hash señuelo del login. Sin esto, un
 * hash guardado corrupto (false inmediato) o con iteraciones viejas
 * (p. ej. 1000) respondería mucho más rápido que un email inexistente
 * (señuelo de PBKDF2_ITERATIONS) y el tiempo revelaría que la cuenta existe y el
 * estado de su hash, anulando el señuelo.
 */
const PAD_SALT = new Uint8Array([
  0x70, 0x61, 0x6e, 0x64, 0x69, 0x74, 0x6f, 0x2d, 0x6d, 0x65, 0x64, 0x69, 0x63, 0x61, 0x6c, 0x21,
]);

async function padPbkdf2Work(iterations: number): Promise<void> {
  if (iterations <= 0) return;
  await derive('relleno-de-tiempo-no-es-una-clave', PAD_SALT, iterations, PBKDF2_KEY_BYTES).catch(
    () => undefined,
  );
}

/**
 * Verifica en tiempo constante. Formato inválido -> false (nunca lanza),
 * para que el login responda siempre el mismo error genérico.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  // Nunca lanza (REVIEW-4 M1): un hash corrupto/manipulado o un runtime que
  // rechace los parámetros debe dar el mismo 401 genérico, no un 500 que
  // revele que la cuenta existe.
  try {
    if (
      typeof password !== 'string' ||
      password.length === 0 ||
      password.length > MAX_PASSWORD_LENGTH
    ) {
      await padPbkdf2Work(PBKDF2_ITERATIONS);
      return false;
    }
    const parsed = parsePasswordHash(stored);
    if (!parsed) {
      await padPbkdf2Work(PBKDF2_ITERATIONS);
      return false;
    }
    const derived = await derive(password, parsed.salt, parsed.iterations, parsed.hash.length);
    const ok = timingSafeEqual(derived, parsed.hash);
    if (parsed.iterations < PBKDF2_ITERATIONS) {
      await padPbkdf2Work(PBKDF2_ITERATIONS - parsed.iterations);
    }
    return ok;
  } catch {
    await padPbkdf2Work(PBKDF2_ITERATIONS);
    return false;
  }
}

/** true si el hash usa parámetros viejos y conviene regenerarlo al login. */
export function needsRehash(stored: string): boolean {
  const parsed = parsePasswordHash(stored);
  return (
    !parsed ||
    parsed.iterations < PBKDF2_ITERATIONS ||
    parsed.salt.length !== PBKDF2_SALT_BYTES ||
    parsed.hash.length !== PBKDF2_KEY_BYTES
  );
}

/**
 * Hash señuelo con formato/parámetros reales (salt y hash aleatorios, no
 * corresponde a ninguna contraseña conocida). El login verifica contra él
 * cuando el email no existe, para que el tiempo de respuesta no revele
 * si la cuenta existe.
 */
export const DUMMY_PASSWORD_HASH =
  `pbkdf2$${PBKDF2_ITERATIONS}$` +
  bytesToBase64(new Uint8Array([0x3f, 0x91, 0xc2, 0x08, 0x5a, 0xe7, 0x14, 0xbd, 0x66, 0x2c, 0xf0, 0x49, 0x87, 0x1d, 0xa5, 0x30])) +
  '$' +
  bytesToBase64(
    new Uint8Array([
      0x9c, 0x44, 0x71, 0xe2, 0x08, 0xb6, 0x5d, 0x13, 0xf8, 0x2a, 0xc9, 0x60, 0x37, 0xde, 0x91, 0x4b, 0x02, 0x7f,
      0xa8, 0x55, 0x1c, 0xd3, 0x6e, 0x80, 0x49, 0xb1, 0x26, 0xfa, 0x0d, 0x93, 0x68, 0xc4,
    ]),
  );
