/**
 * Logger con redacción obligatoria — PANDITO MEDICAL AI (ops).
 *
 * Workers Logs es un destino más: todo lo que se loguea debe tratarse
 * como si saliera del perímetro. Este módulo es la puerta única para
 * loguear valores que puedan traer datos de la petición:
 *
 * - URLs: se quitan credenciales embebidas (userinfo) y el fragmento;
 *   los parámetros sensibles (code/state del callback OAuth de Google,
 *   token y afines, y q/query/search de búsqueda, que puede traer el
 *   nombre de una paciente) salen como [redactado]. El token de
 *   /manage/<token> y cualquier segmento de ruta con forma de token
 *   largo también se redactan. El resto de la ruta y los parámetros
 *   operativos (tenant, fecha, status) se conservan para depurar.
 * - Texto libre: pares clave=valor / "clave": "valor" sensibles,
 *   Bearer/Basic, JWT, API keys con prefijo de proveedor, correos,
 *   CURP/RFC y teléfonos/números largos se redactan dentro del texto.
 * - Objetos: recursión acotada (profundidad/ítems/longitud), claves
 *   sensibles o de PII/texto libre (nombre, paciente, notas, mensaje…)
 *   con valor [redactado], circulares neutralizados y Error reducido
 *   a su nombre de allowlist (safeErrorName de lib/db): jamás mensaje
 *   ni stack, que pueden ecoar la petición.
 *
 * logInfo/logWarn/logError nunca lanzan: si ni redactar/console se
 * puede, se tragan — el contrato de la respuesta no depende del log.
 * Los callers con mensajes fijos sin datos pueden seguir usando
 * console.* directo; en cuanto un valor venga de la petición, de un
 * proveedor o de un error, pasa por aquí (o solo safeErrorName).
 */
import { safeErrorName } from './db';

export const REDACTED = '[redactado]';

const MAX_LOG_STRING = 512;
const MAX_LOG_DEPTH = 4;
const MAX_LOG_ITEMS = 30;

/** Claves exactas (normalizadas: minúsculas, sin separadores) que
 *  jamás se loguean en claro. `code`/`state` son el callback OAuth,
 *  `q`/`query`/`search` la búsqueda libre (posible nombre de
 *  paciente) y el resto credenciales/PII directa. */
const SENSITIVE_LOG_KEYS = new Set([
  'code', 'state', 'q', 'query', 'search',
  'token', 'accesstoken', 'refreshtoken', 'idtoken', 'turnstiletoken',
  'secret', 'clientsecret', 'password', 'passwd', 'pwd', 'passphrase',
  'apikey', 'accesskey', 'privatekey', 'credential', 'credentials',
  'auth', 'authorization', 'cookie', 'session', 'otp', 'pin',
  'signature', 'firma', 'hubverifytoken', 'verifytoken',
  'email', 'correo', 'mail', 'phone', 'telefono', 'celular', 'movil',
  'curp', 'rfc', 'nss', 'psid', 'whatsapp',
  'name', 'nombre', 'apellido', 'patient', 'paciente',
  'address', 'direccion', 'domicilio', 'notas', 'nota', 'notes',
  'message', 'mensaje', 'text', 'texto', 'body', 'content', 'contenido',
]);

/** Subcadenas que delatan credencial/PII aunque la clave sea compuesta
 *  (p. ej. `google_refresh_token`, `patientEmail`, `x-api-key`). */
const SENSITIVE_LOG_KEY_PARTS =
  /token|secret|password|passwd|passphrase|apikey|accesskey|privatekey|credential|authorization|cookie|session|otp|curp|psid|email|correo|telefono|celular|paciente|patient/;

function normalizeLogKey(key: string): string {
  return key
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function isSensitiveLogKey(key: unknown): boolean {
  if (typeof key !== 'string' || key.length === 0 || key.length > 128) {
    return true;
  }
  const normalized = normalizeLogKey(key);
  if (SENSITIVE_LOG_KEYS.has(normalized)) return true;
  if (SENSITIVE_LOG_KEY_PARTS.test(normalized)) return true;
  // verification_code / oauth_state / reset_code: el sufijo manda.
  return /(?:code|state)$/.test(normalized) && normalized.length > 4;
}

/** Segmento de ruta con forma de token: largo y con mezcla de clases,
 *  o hex/base64url muy largo. Los slugs y uuid cortos se conservan. */
function isTokenLikeSegment(segment: string): boolean {
  if (segment.length >= 32 && /^[0-9a-f]+$/i.test(segment)) return true;
  if (segment.length >= 40 && /^[A-Za-z0-9+/_-]+={0,2}$/.test(segment)) return true;
  return (
    segment.length >= 24 &&
    /[A-Z]/.test(segment) &&
    /[a-z]/.test(segment) &&
    /\d/.test(segment) &&
    /^[A-Za-z0-9._~-]+$/.test(segment)
  );
}

function redactPathname(pathname: string): string {
  const segments = pathname.split('/');
  return segments
    .map((segment, i) => {
      if (!segment) return segment;
      // /manage/<token> siempre, aunque el token sea corto.
      if (segments[i - 1]?.toLowerCase() === 'manage') return REDACTED;
      let decoded = segment;
      try {
        decoded = decodeURIComponent(segment);
      } catch {
        return REDACTED;
      }
      return isTokenLikeSegment(decoded) ? REDACTED : segment;
    })
    .join('/');
}

/**
 * URL lista para log: sin userinfo, sin fragmento, query sensible
 * redactada y token /manage/ fuera. Acepta absoluta o relativa; si ni
 * parsear se puede, devuelve [redactado] entero (fail-closed: una URL
 * rota puede traer el secreto en cualquier posición).
 */
export function redactUrlForLog(input: unknown): string {
  if (typeof input !== 'string' || input.length === 0 || input.length > 4096) {
    return REDACTED;
  }
  let url: URL;
  let absolute = true;
  try {
    url = new URL(input);
  } catch {
    try {
      url = new URL(input, 'http://log.invalid');
      absolute = false;
    } catch {
      return REDACTED;
    }
  }
  const query = [...url.searchParams.entries()]
    .slice(0, MAX_LOG_ITEMS)
    .map(([key, value]) => {
      const safeKey = encodeURIComponent(key.slice(0, 64));
      const safeValue = isSensitiveLogKey(key)
        ? REDACTED
        : encodeURIComponent(redactLogString(value).slice(0, 128));
      return `${safeKey}=${safeValue}`;
    })
    .join('&');
  const base = absolute
    ? `${url.protocol}//${url.host}${redactPathname(url.pathname)}`
    : redactPathname(url.pathname);
  return `${base}${query ? `?${query}` : ''}${url.hash ? `#${REDACTED}` : ''}`;
}

const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+|\/[A-Za-z0-9._~/-]*\?[^\s"'<>]+/gi;
const KEY_VALUE_IN_TEXT =
  /(["']?)([A-Za-z][A-Za-z0-9_-]{0,63})\1(\s*[:=]\s*)(["']?)([^\s&,;"']+)\4/g;
const BEARER_IN_TEXT = /\bbearer\s+\S+/gi;
const BASIC_IN_TEXT = /\bbasic\s+[A-Za-z0-9+/=_-]{8,}/gi;
const JWT_IN_TEXT =
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b|\b[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const CREDENTIAL_PREFIX_IN_TEXT =
  /\b(?:sk|pk|rk|ghp|gho|ghu|ghs|ghr|github[-_]pat|xox[baprs]|glpat|hf|dop[-_]v1|shpat)[-_][A-Za-z0-9_-]{8,}\b|\bAKIA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{35}\b/g;
const EMAIL_IN_TEXT = /[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+/g;
const CURP_IN_TEXT = /\b[A-Z]{4}[-_ ]?\d{6}[-_ ]?[HM][-_ ]?[A-Z]{5}[-_ ]?[A-Z0-9][-_ ]?\d\b/gi;
const RFC_IN_TEXT = /\b[A-ZÑ&]{3,4}[-_ ]?\d{6}[-_ ]?[A-Z0-9]{3}\b/gi;
const MANAGE_IN_TEXT = /(\/manage\/)[A-Za-z0-9._~-]+/g;
/** Teléfono agrupado o corrida larga de dígitos (NSS/CLABE/tarjeta).
 *  Las fechas ISO y folios cortos no calzan. */
const PHONE_IN_TEXT =
  /(?<![0-9A-Za-z])(?:\+?\d{1,3}[\s.\-/]?)?(?:\(\d{3}\)|\d{3})[\s.\-/]\d{3}[\s.\-/]\d{4}(?![0-9A-Za-z])|(?<![0-9A-Za-z])(?:\+?52[\s.\-/]?)?(?:\(\d{2}\)|\d{2})[\s.\-/]?\d{4}[\s.\-/]\d{4}(?![0-9A-Za-z])|(?<![0-9A-Za-z-])\d{10,}(?![0-9A-Za-z-])/g;
const LONG_TOKEN_IN_TEXT =
  /\b[0-9a-f]{32,}\b|[A-Za-z0-9+/_-]{40,}={0,2}|\b(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{24,}\b/g;

/** Texto libre listo para log: URLs redactadas como URL, pares
 *  clave=valor sensibles, credenciales y PII con forma conocida. */
export function redactLogString(value: unknown): string {
  if (typeof value !== 'string') return REDACTED;
  let out = value.replace(/[\u0000-\u001f\u007f]/g, ' ');
  out = out.replace(URL_IN_TEXT, (match) => {
    // La puntuación de cierre de la frase no es parte de la URL.
    const trailing = match.match(/[)\].,;]+$/)?.[0] ?? '';
    const core = trailing ? match.slice(0, -trailing.length) : match;
    return `${redactUrlForLog(core)}${trailing}`;
  });
  // Bearer/Basic ANTES que clave=valor: en «Authorization: Bearer x»
  // el par clave=valor solo taparía la palabra Bearer y dejaría x.
  out = out
    .replace(BEARER_IN_TEXT, `Bearer ${REDACTED}`)
    .replace(BASIC_IN_TEXT, `Basic ${REDACTED}`);
  out = out.replace(
    KEY_VALUE_IN_TEXT,
    (match, quote: string, key: string, sep: string, valueQuote: string) =>
      isSensitiveLogKey(key)
        ? `${quote}${key}${quote}${sep}${valueQuote}${REDACTED}${valueQuote}`
        : match,
  );
  out = out
    .replace(MANAGE_IN_TEXT, `$1${REDACTED}`)
    .replace(JWT_IN_TEXT, REDACTED)
    .replace(CREDENTIAL_PREFIX_IN_TEXT, REDACTED)
    .replace(EMAIL_IN_TEXT, REDACTED)
    .replace(CURP_IN_TEXT, REDACTED)
    .replace(RFC_IN_TEXT, REDACTED)
    .replace(PHONE_IN_TEXT, REDACTED)
    .replace(LONG_TOKEN_IN_TEXT, REDACTED);
  return out.length > MAX_LOG_STRING
    ? `${out.slice(0, MAX_LOG_STRING)}…`
    : out;
}

function redactValueInner(
  value: unknown,
  depth: number,
  seen: WeakSet<object>,
): unknown {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    // Un número de 10+ dígitos es teléfono/NSS/CLABE disfrazado de
    // conteo; los conteos/status legítimos son mucho menores.
    return Number.isFinite(value) && Math.abs(value) < 1_000_000_000
      ? value
      : REDACTED;
  }
  if (typeof value === 'string') return redactLogString(value);
  if (value instanceof Error) return { error: safeErrorName(value) };
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? REDACTED : value.toISOString();
  }
  if (typeof value !== 'object') return '[omitido]';
  if (depth >= MAX_LOG_DEPTH) return '[truncado]';
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value
        .slice(0, MAX_LOG_ITEMS)
        .map((item) => redactValueInner(item, depth + 1, seen));
    }
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value).slice(0, MAX_LOG_ITEMS)) {
      // La clave misma puede ser PII (un correo como clave): solo
      // identificadores cortos sobreviven como clave.
      if (!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(key)) continue;
      out[key] = isSensitiveLogKey(key)
        ? REDACTED
        : redactValueInner(item, depth + 1, seen);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/** Valor arbitrario listo para log (objeto/array/string/Error). */
export function redactLogValue(value: unknown): unknown {
  try {
    return redactValueInner(value, 0, new WeakSet());
  } catch {
    // Getter artesanal que truena al leer: nada sale.
    return REDACTED;
  }
}

function logLine(
  level: 'info' | 'warn' | 'error',
  prefix: string,
  value?: unknown,
): void {
  try {
    const safePrefix = redactLogString(String(prefix)).slice(0, 160);
    if (value === undefined) {
      console[level](safePrefix);
      return;
    }
    const rendered =
      typeof value === 'string'
        ? redactLogString(value)
        : JSON.stringify(redactLogValue(value));
    console[level](`${safePrefix} ${rendered ?? REDACTED}`);
  } catch {
    // Sin log posible: la operación principal no depende de esto.
  }
}

export function logInfo(prefix: string, value?: unknown): void {
  logLine('info', prefix, value);
}

export function logWarn(prefix: string, value?: unknown): void {
  logLine('warn', prefix, value);
}

/**
 * Log de error: el segundo argumento es el error (o un objeto de
 * detalle), NO texto libre. Un throw no-Error (string/número/objeto
 * artesanal lanzado) jamás se ecoa: string/número salen como
 * error_desconocido igual que safeErrorName, y un objeto pasa por la
 * redacción completa. Para texto fijo sin datos, logWarn/logInfo.
 */
export function logError(prefix: string, value?: unknown): void {
  if (
    value !== undefined &&
    !(value instanceof Error) &&
    (typeof value !== 'object' || value === null)
  ) {
    logLine('error', prefix, { error: safeErrorName(value) });
    return;
  }
  logLine('error', prefix, value);
}
