/**
 * Helpers de base de datos (D1) compartidos.
 *
 * ESQUEMA ESPERADO (agente 2, migrations/0001_init.sql) para auth:
 *   users(id TEXT PK, tenant_id TEXT NULL, email TEXT UNIQUE,
 *         password_hash TEXT, role TEXT, is_active INTEGER DEFAULT 1,
 *         created_at TEXT, updated_at TEXT)
 *   sessions(id TEXT PK, user_id TEXT, token_hash TEXT UNIQUE,
 *            expires_at TEXT, created_at TEXT)
 *   audit_logs(id TEXT PK, tenant_id TEXT NULL, user_id TEXT NULL,
 *              action TEXT, entity_type TEXT NULL, entity_id TEXT NULL,
 *              metadata_json TEXT, ip_hash TEXT NULL, created_at TEXT)
 *   rate_limits(bucket_key TEXT PK, count INTEGER, window_start TEXT,
 *               expires_at TEXT)
 * Las lecturas de users son defensivas (SELECT *) para tolerar columnas
 * extra; los INSERT usan solo las columnas mínimas de arriba.
 */

export function id(): string {
  return crypto.randomUUID();
}

export function nowIso(date: Date = new Date()): string {
  return date.toISOString();
}

const encoder = new TextEncoder();

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

/** SHA-256 en hex. Acepta texto (UTF-8) o bytes. */
export async function sha256hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === 'string' ? encoder.encode(input) : input;
  const digest = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return bytesToHex(new Uint8Array(digest));
}

/** Base64 estándar (con padding) de bytes, sin depender de Node Buffer. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** Decodifica base64 estándar. Lanza si el formato es inválido. */
export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Base64url sin padding (para tokens de sesión en cookie). */
export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Comparación en tiempo constante para bytes de igual longitud. */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/**
 * Nombre de error seguro para logs: solo la clase (p. ej. "TypeError"),
 * nunca el mensaje, stack ni causa, que pueden ecoar PSID, texto de
 * mensajes, emails o secretos según el error de DB/red que lo originó.
 * Allowlist estricta de clases conocidas (JS, DOMException de
 * Workers/fetch/crypto y las propias del proyecto): `err.name` es
 * asignable, así que un patrón PascalCase genérico dejaba pasar un
 * nombre artesanal con PII/secreto en una sola palabra
 * (p. ej. "PacienteFicticia" o una clave pegada como name). Todo lo
 * demás se registra como el código genérico 'error_desconocido'.
 */
const SAFE_ERROR_NAMES = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'ReferenceError',
  'EvalError',
  'URIError',
  'AggregateError',
  'DOMException',
  'AbortError',
  'TimeoutError',
  'NetworkError',
  'OperationError',
  'DataError',
  'EncodingError',
  'ConstraintError',
  'InvalidAccessError',
  'InvalidCharacterError',
  'InvalidModificationError',
  'InvalidNodeTypeError',
  'InvalidStateError',
  'NamespaceError',
  'NotFoundError',
  'NotReadableError',
  'NotSupportedError',
  'QuotaExceededError',
  'SecurityError',
  'TransactionInactiveError',
  'VersionError',
  'ApiError',
  'BookingError',
]);

export function safeErrorName(err: unknown): string {
  return err instanceof Error && SAFE_ERROR_NAMES.has(err.name)
    ? err.name
    : 'error_desconocido';
}

/** CURP (18 chars): identificador personal, jamás un id opaco legítimo. */
const CURP_SHAPE = /^[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d$/i;
/** RFC (12/13 chars): tampoco es un id opaco (la CURP ya va aparte). */
const RFC_SHAPE = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/i;
/** Prefijos de credencial conocidos (API keys/tokens de proveedores). */
const CREDENTIAL_PREFIX =
  /^(?:sk|pk|rk|ghp|gho|ghu|ghs|ghr|github[-_]pat|xox[baprs]|glpat|hf|dop[-_]v1|shpat)[-_]/i;
const CREDENTIAL_WORD =
  /(?:^|[-_.])(?:password|passwd|secret|token|bearer|clave|credential|api[-_]?key)(?:[-_.]|$)/i;

/**
 * Forma personal/credencial disfrazada de etiqueta, ya sin separadores:
 * CURP/RFC con guiones (XXXX-000000-HXXXXX-00), hash hex largo, corrida
 * de 7+ dígitos (teléfono/NSS/CLABE/tarjeta aunque vaya tras un prefijo
 * slug) o token con entropía (20+ con mayúscula+minúscula+dígito; los
 * slugs/ids legítimos son minúscula con guiones o uuid, ya exceptuado).
 */
function hasPersonalOrCredentialShape(value: string): boolean {
  const compact = value.replace(/[-_.]/g, '');
  return (
    CURP_SHAPE.test(compact) ||
    RFC_SHAPE.test(compact) ||
    /^[0-9a-f]{32,}$/i.test(compact) ||
    /\d{7,}/.test(value) ||
    CREDENTIAL_PREFIX.test(value) ||
    CREDENTIAL_WORD.test(value) ||
    /^AKIA[0-9A-Z]{16}$/.test(value) ||
    /^AIza[0-9A-Za-z_-]{35}$/.test(value) ||
    (value.length >= 20 && /[A-Z]/.test(value) && /[a-z]/.test(value) && /\d/.test(value))
  );
}

/**
 * Acción de auditoría segura: los callers pasan literales estáticos
 * ('auth.login_failed'), pero se valida el formato por si un caller
 * futuro interpolará datos de la petición. Aplica al log Y al valor
 * persistido en audit_logs: una acción con PII/secretos interpolados
 * se guarda como 'accion_desconocida', no en claro. Segmentos que
 * empiezan con letra y sin forma personal/credencial: 'auth.4620000001'
 * o una CURP como segmento no pasan.
 */
const SAFE_AUDIT_ACTION =
  /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*(?:\.[a-z][a-z0-9]*(?:_[a-z0-9]+)*)*$/;

function safeAuditAction(action: unknown): string {
  return typeof action === 'string' &&
    action.length <= 64 &&
    SAFE_AUDIT_ACTION.test(action) &&
    !hasPersonalOrCredentialShape(action)
    ? action
    : 'accion_desconocida';
}

const SAFE_ENTITY_TYPE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

function safeEntityType(value: string | null | undefined): string | null {
  return typeof value === 'string' &&
    value.length <= 64 &&
    SAFE_ENTITY_TYPE.test(value) &&
    !hasPersonalOrCredentialShape(value)
    ? value
    : null;
}

/**
 * Allowlist estricta de ids de auditoría (tenant/user/entity): solo
 * uuid canónico o slug que empieza con letra (tenant-demo, user-1,
 * google_calendar, site, PM-DEMO01). Todo lo demás se guarda NULL, no
 * en claro: email (con @ o como dominio con puntos), teléfono/CLABE/
 * tarjeta/NSS con o sin separadores (empiezan con dígito o suman 10+
 * dígitos), IP v4/v6 (puntos/dos puntos), JWT (puntos, empiece o no
 * con eyJ), credencial usuario:secreto (dos puntos), CURP/RFC con o
 * sin guiones y tokens (prefijo de credencial, hex largo o entropía
 * mayúscula+minúscula+dígito en 20+). Un id que no cumple pierde la
 * atribución en auditoría (fail-safe), nunca se persiste disfrazado.
 */
const SAFE_AUDIT_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_AUDIT_SLUG = /^[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)*$/;

function safeAuditId(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 64) return null;
  if (SAFE_AUDIT_UUID.test(value)) return value;
  if (!SAFE_AUDIT_SLUG.test(value)) return null;
  if (hasPersonalOrCredentialShape(value)) return null;
  // Teléfono/CLABE/tarjeta repartidos en segmentos slug
  // (tel-XXX-XXX-XXXX suma 10 dígitos) y token de una sola pieza
  // larga sin separadores: los slugs legítimos no llegan ahí.
  const digitCount = value.replace(/\D/g, '').length;
  if (digitCount >= 10) return null;
  if (!/[-_]/.test(value) && value.length >= 32) return null;
  return value;
}

export interface AuditEntry {
  tenantId?: string | null;
  userId?: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  /** Solo datos no sensibles (nunca contraseñas, tokens ni datos clínicos). */
  metadata?: Record<string, unknown> | null;
  ip?: string | null;
}

/**
 * Registra en audit_logs. Nunca lanza: un fallo de auditoría no debe tumbar
 * la operación principal (login, etc.), pero queda en logs del Worker.
 */
/**
 * Claves que jamás deben persistirse en audit_logs.metadata_json:
 * secretos y PII directa. Única excepción: `email_hash` (SHA-256 del
 * email intentado, para correlacionar fuerza bruta sin guardar el
 * email en claro).
 */
// Incluye variantes en español y clínicas (correo, celular, paciente,
// notas, diagnóstico, CURP/RFC/NSS): la plataforma es MX y un caller que
// pase `correo`/`notas` no debe colar PII por no usar el nombre en inglés.
// También las formas cortas (name/apellido, mail, tel/movil, domicilio,
// contacto, nacimiento, pasaporte, expediente): `name`/`tel` a secas
// persistían nombre y teléfono aunque `full_name`/`telefono` no.
// Segunda pasada: credenciales con otro nombre (clave/llave, bearer,
// jwt, session, auth, firma, codigo de verificación), financieros
// (clabe/tarjeta/card/cuenta/iban) y PII/clínica directa (ubicacion,
// coordenadas, sexo/genero, sangre, alergias, medicamento, embarazo,
// sintomas, tratamiento, receta, historial, salud).
// otp/rfc/nss/tel/pin/ip/dob/ssn/gps/lat/lng/ine/edad van acotados a
// segmento completo: como subcadena, `nss` descartaba la clave legítima
// notificationsScheduled (…tio-nsS-cheduled), `tel` descartaría
// hotel/satellite y `ip`/`pin`/`ine` descartarían shipping/machine.
// Tercera pasada: la denegación se prueba también sobre la clave con
// camelCase partido en segmentos (clientIp -> client_ip, otpCode ->
// otp_code, rfcCliente -> rfc_cliente): sin eso, el segmento corto al
// final/inicio de un camelCase escapaba y persistía IP/código/RFC.
// Y credenciales/PII con otro nombre que faltaban: pwd/passphrase,
// access_key, cvv/cvc, passport, postal, gender, enfermedad,
// padecimiento, sanguineo, peso/altura, huella/biometria.
// Cuarta pasada: contenedores de credencial/texto libre que persistían
// en claro bajo clave "benigna" (dsn, connectionString, webhookUrl con
// el secreto en la ruta, descripcion/summary/content/motivo/subject)
// y url/link/salt/text/wa como segmento completo.
// Quinta pasada: parámetros de URL/OAuth como clave (state, q, query,
// search, path, referer): `state` es el nonce anti-CSRF de OAuth y
// `q`/`query`/`search` traen texto libre buscado (puede ser nombre de
// paciente); persistían en claro porque solo url/link estaban
// denegadas. state/query/search van como subcadena (oauth_state,
// searchQuery, oauthstate); q/path/referer como segmento completo
// para no descartar quantity/status/patologia. `status` no contiene
// `state`, así que el estado de una cita sigue auditable.
const AUDIT_METADATA_DENY =
  /password|passwd|passphrase|pwd|contrase|clave|llave|secret|token|bearer|jwt|session|auth|firma|signature|psid|api[_-]?key|access[_-]?key|authorization|cookie|credential|private[_-]?key|mfa|totp|hotp|cvv|cvc|state|query|search|(?<![a-záéíóúñ])(?:otp|rfc|nss|tel|pin|ip|dob|ssn|gps|lat|lng|ine|edad|age|zip|seed|hash|url|link|salt|text|wa|dsn|q|path|referer|referrer|redirect)(?![a-záéíóúñ])|recovery[_-]?code|reset[_-]?code|access[_-]?code|security[_-]?code|codigo|código|verificacion|verificación|verification|clabe|tarjeta|card|cuenta|iban|email|mail|correo|phone|telefono|celular|movil|móvil|whats[a]pp|name|nombre|apellido|patient|paciente|address|direccion|domicilio|ubicacion|ubicación|coordenada|contacto|nacimiento|birth|genero|género|gender|sexo|sangre|sanguineo|alergi|medicamento|embarazo|sintoma|síntoma|tratamiento|receta|historial|clinical|salud|enfermedad|padecimiento|peso|altura|weight|height|huella|biometr|pasaporte|passport|postal|expediente|curp|diagnos|notas?|comentario|body|message[_-]?text|connection[_-]?string|webhook|descripcion|descripción|description|summary|resumen|content|contenido|texto|motivo|subject|asunto|titulo|título|title|observacion|observación/i;

/** clientIp -> client_ip, RFCCliente -> RFC_Cliente (para segmentos). */
function auditKeySegments(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2');
}

function isDeniedAuditKey(key: string): boolean {
  return AUDIT_METADATA_DENY.test(key) || AUDIT_METADATA_DENY.test(auditKeySegments(key));
}

/**
 * Claves de metadata legítimas: identificadores cortos (reason, bucket,
 * actor_role, notificationsScheduled). Una clave con forma de email,
 * espacios o longitud libre es PII disfrazada de clave y se descarta
 * entera, igual que una clave denegada.
 */
const SAFE_AUDIT_METADATA_KEY = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

/** email_hash solo persiste si de verdad es un SHA-256 hex (sha256hex). */
const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * Un valor string bajo una clave benigna (p. ej. reason) tampoco debe
 * persistir PII/secretos en claro: se redactan dentro del texto el
 * patrón email (con o sin punto en el dominio), CURP, RFC, teléfono
 * (3-3-4, MX 2-4-4 con lada 52 opcional y entre paréntesis (55), 3-4-4,
 * tarjeta 4-4-4-4 o 10+ dígitos corridos: NSS/CLABE/tarjeta sin
 * agrupar), IP v4/v6, credenciales en URL, `Bearer ...`,
 * `Basic <base64>` (usuario:contraseña), JWT pelado (eyJ...x.y, sus
 * segmentos cortos no llegaban al token largo), hashes de contraseña
 * (pbkdf2$.../bcrypt/argon2), `clave=secreto` y afines
 * (auth/session/cookie/otp/pin/code=...) y tokens largos (hex 32+ o
 * base64url 40+, p. ej. un token de sesión bajo una clave inocua).
 * Los códigos/razones legítimos no traen '@' ni esas formas; los
 * lookarounds evitan mutilar un uuid cuyo último segmento salga todo
 * dígitos (va precedido de '-') y las fechas ISO (la 'T' y los ':'
 * rompen los grupos de dígitos; la IPv6 exige letra hex o '::' para
 * no comerse la hora 22:18:35 de una fecha).
 */
const AUDIT_EMAIL_IN_VALUE = /[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+/g;
// CURP/RFC también con separadores entre grupos (XXXX-010101-XX1).
const AUDIT_RFC_IN_VALUE = /\b[A-ZÑ&]{3,4}[-_ ]?\d{6}[-_ ]?[A-Z0-9]{3}\b/gi;
const AUDIT_CURP_IN_VALUE =
  /\b[A-Z]{4}[-_ ]?\d{6}[-_ ]?[HM][-_ ]?[A-Z]{5}[-_ ]?[A-Z0-9][-_ ]?\d\b/gi;
// Grupos con separador (incl. '/') también tras prefijo slug
// (tel-XXX-XXX-XXXX, tarjeta-XXXX-XXXX-XXXX-XXXX): el lookbehind solo
// excluye alfanumérico, no '-'. Un uuid no calza esos grupos (segmentos
// 8-4-4-4-12) y la corrida de 10+ dígitos sí excluye '-' para no
// comerse el último segmento todo-dígitos de un uuid.
const AUDIT_PHONE_IN_VALUE =
  /(?<![0-9A-Za-z])(?:\+?\d{1,3}[\s.\-/]?)?(?:\(\d{3}\)|\d{3})[\s.\-/]\d{3}[\s.\-/]\d{4}(?![0-9A-Za-z])|(?<![0-9A-Za-z])(?:\+?52[\s.\-/]?)?(?:\(\d{2}\)|\d{2})[\s.\-/]?\d{4}[\s.\-/]\d{4}(?![0-9A-Za-z])|(?<![0-9A-Za-z])\d{3}[\s.\-/]\d{4}[\s.\-/]\d{4}(?![0-9A-Za-z])|(?<![0-9A-Za-z])\d{4}[\s.\-/]\d{4}[\s.\-/]\d{4}[\s.\-/]\d{4}(?![0-9A-Za-z])|(?<![0-9A-Za-z-])\d{10,}(?![0-9A-Za-z-])/g;
const AUDIT_IPV4_IN_VALUE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const AUDIT_IPV6_IN_VALUE =
  /\b[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?\b|::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?\b|\b(?=[0-9a-f:]*[a-f])[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){2,7}\b|\b(?:\d{1,4}:){7}\d{1,4}\b/gi;
// Credenciales en URL de cualquier esquema (postgres://, mysql://…),
// no solo http(s): un DSN bajo clave benigna persistía usuario/clave.
const AUDIT_URL_CREDENTIALS_IN_VALUE =
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]+(?::[^\s/@]*)?@[^\s]*/gi;
// Toda URL absoluta en un valor se redacta entera: la ruta y el query
// pueden traer state/code de OAuth, q/query con texto buscado, ids de
// gestión o el secreto de un webhook, y ninguna razón legítima de
// auditoría necesita una URL (las claves url/link ya están denegadas).
// Igual la ruta relativa con query/fragmento (/callback?state=…,
// /buscar?q=…) y el query string pelado (?state=…&q=…).
const AUDIT_URL_IN_VALUE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;
const AUDIT_RELATIVE_URL_IN_VALUE =
  /(^|[\s"'(<])\/[^\s"'<>]*[?#][^\s"'<>]*/g;
const AUDIT_QUERY_STRING_IN_VALUE = /\?[^\s"'<>]*=[^\s"'<>]*/g;
const AUDIT_BEARER_IN_VALUE = /\bbearer\s+\S+/gi;
const AUDIT_BASIC_IN_VALUE = /\bbasic\s+[A-Za-z0-9+/=_-]{8,}/gi;
// JWT pelado aunque el header no empiece con eyJ (segmentos largos) y
// API keys con prefijo de proveedor aunque sean cortas.
const AUDIT_JWT_IN_VALUE =
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b|\b[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const AUDIT_CREDENTIAL_PREFIX_IN_VALUE =
  /\b(?:sk|pk|rk|ghp|gho|ghu|ghs|ghr|github[-_]pat|xox[baprs]|glpat|hf|dop[-_]v1|shpat)[-_][A-Za-z0-9_-]{8,}\b|\bAKIA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{35}\b/g;
const AUDIT_PASSWORD_HASH_IN_VALUE = /\bpbkdf2\$\S+|\$2[aby]\$\d{2}\$\S+|\$argon2\S+/gi;
// clave=secreto también con prefijo compuesto (client_secret=,
// access_token=, pm_session=) y en JSON entrecomillado
// ("password": "..."): el \b anterior no calzaba tras '_' ni comilla.
// También state/q/query/search sueltos (state=…, "q": "…"): sin URL
// alrededor, el nonce OAuth y el texto buscado persistían en claro.
const AUDIT_KEY_VALUE_SECRET_IN_VALUE =
  /(?:^|[\s;,&?{[(])["']?[A-Za-z0-9_-]*?(?:api[_-]?key|access[_-]?key|secret|token|password|passwd|passphrase|pwd|clave|contrasena|contraseña|authorization|auth|cookie|session|otp|pin|code|codigo|código|state|query|search|q)["']?\s*[:=]\s*["']?\S+/gi;
// Código de verificación en texto ("otp es 123456", "codigo 123456").
const AUDIT_OTP_IN_VALUE =
  /(?<![A-Za-záéíóúñ])(?:otp|pin|codigo|código|code|clave)(?![A-Za-záéíóúñ])[^\d]{0,12}\d{4,8}\b/gi;
// Token largo hex/base64 (con +/= estándar, no solo base64url) y token
// con entropía de 24+ (mayúscula+minúscula+dígito): un uuid en
// minúscula (36, sin mayúscula) y los slugs/fechas legítimos no calzan.
const AUDIT_LONG_TOKEN_IN_VALUE =
  /\b[0-9a-f]{32,}\b|[A-Za-z0-9+/_-]{40,}={0,2}|\b(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{24,}\b/gi;

function redactAuditString(value: string): string {
  if (SAFE_AUDIT_UUID.test(value)) return value;
  return value
    .replace(AUDIT_EMAIL_IN_VALUE, '[redactado]')
    .replace(AUDIT_CURP_IN_VALUE, '[redactado]')
    .replace(AUDIT_RFC_IN_VALUE, '[redactado]')
    .replace(AUDIT_IPV4_IN_VALUE, '[redactado]')
    .replace(AUDIT_IPV6_IN_VALUE, '[redactado]')
    .replace(AUDIT_PHONE_IN_VALUE, '[redactado]')
    .replace(AUDIT_URL_CREDENTIALS_IN_VALUE, '[redactado]')
    .replace(AUDIT_URL_IN_VALUE, '[redactado]')
    .replace(AUDIT_RELATIVE_URL_IN_VALUE, '$1[redactado]')
    .replace(AUDIT_QUERY_STRING_IN_VALUE, '[redactado]')
    .replace(AUDIT_BEARER_IN_VALUE, '[redactado]')
    .replace(AUDIT_BASIC_IN_VALUE, '[redactado]')
    .replace(AUDIT_JWT_IN_VALUE, '[redactado]')
    .replace(AUDIT_CREDENTIAL_PREFIX_IN_VALUE, '[redactado]')
    .replace(AUDIT_PASSWORD_HASH_IN_VALUE, '[redactado]')
    .replace(AUDIT_KEY_VALUE_SECRET_IN_VALUE, '[redactado]')
    .replace(AUDIT_OTP_IN_VALUE, '[redactado]')
    .replace(AUDIT_LONG_TOKEN_IN_VALUE, '[redactado]')
    .slice(0, AUDIT_METADATA_MAX_STRING);
}

const AUDIT_METADATA_MAX_DEPTH = 4;
const AUDIT_METADATA_MAX_ITEMS = 50;
const AUDIT_METADATA_MAX_STRING = 512;
const AUDIT_METADATA_MAX_JSON = 4096;

function sanitizeAuditValue(value: unknown, depth: number): unknown {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    // Un número de 10+ dígitos (entero o con decimales, p. ej.
    // 4620000001.5) es teléfono/NSS/CLABE disfrazado de conteo (los
    // conteos/montos legítimos auditados son mucho menores); no
    // persistirlo en claro.
    if (Math.abs(value) >= 1_000_000_000) return null;
    return value;
  }
  if (typeof value === 'string') {
    return redactAuditString(value);
  }
  if (depth >= AUDIT_METADATA_MAX_DEPTH) return null;
  if (Array.isArray(value)) {
    return value
      .slice(0, AUDIT_METADATA_MAX_ITEMS)
      .map((item) => sanitizeAuditValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(
      0,
      AUDIT_METADATA_MAX_ITEMS,
    )) {
      if (!SAFE_AUDIT_METADATA_KEY.test(key)) continue;
      // La clave misma con forma CURP/RFC/token/credencial (una CURP
      // como clave calzaba el patrón de identificador y se persistía).
      if (key !== 'email_hash' && hasPersonalOrCredentialShape(key)) continue;
      if (key === 'email_hash') {
        // Única excepción a la denegación de `mail`: solo si el valor es
        // un SHA-256 hex real; un teléfono/nombre bajo email_hash es
        // PII disfrazada y se descarta como cualquier clave denegada.
        if (typeof item === 'string' && SHA256_HEX.test(item)) out[key] = item;
        continue;
      }
      if (isDeniedAuditKey(key)) continue;
      const clean = sanitizeAuditValue(item, depth + 1);
      if (clean !== undefined) out[key] = clean;
    }
    return out;
  }
  // undefined/function/symbol/bigint: no persistir.
  return undefined;
}

function sanitizeAuditMetadata(
  metadata: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return {};
  // Defensa en profundidad recursiva: aunque un caller futuro pase algo
  // sensible anidado, no queda persistido. La recursión acotada también
  // neutraliza objetos circulares (JSON.stringify ya no puede lanzar).
  return sanitizeAuditValue(metadata, 0) as Record<string, unknown>;
}

export async function audit(db: D1Database, entry: AuditEntry): Promise<void> {
  try {
    const metadataJson = JSON.stringify(sanitizeAuditMetadata(entry.metadata));
    await db
      .prepare(
        `INSERT INTO audit_logs
           (id, tenant_id, user_id, action, entity_type, entity_id, metadata_json, ip_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id(),
        safeAuditId(entry.tenantId),
        safeAuditId(entry.userId),
        safeAuditAction(entry.action),
        safeEntityType(entry.entityType),
        safeAuditId(entry.entityId),
        metadataJson.length <= AUDIT_METADATA_MAX_JSON
          ? metadataJson
          : JSON.stringify({ truncated: true }),
        // La IP se guarda hasheada (columna ip_hash del esquema), no en
        // claro, y solo si de verdad es una IP: hashear cualquier string
        // ('unknown', un email pasado por error) persistía un hash
        // correlacionable de un dato que no es IP.
        await auditIpHash(entry.ip),
        nowIso(),
      )
      .run();
  } catch (err) {
    console.error('audit() falló:', safeAuditAction(entry?.action), safeErrorName(err));
  }
}

/**
 * IP del cliente: SOLO cf-connecting-ip, que Cloudflare sobrescribe en
 * cada petición. X-Forwarded-For NO se usa como respaldo: es un header
 * que el cliente puede falsificar, y confiar en él permitiría rotar IPs
 * falsas para evadir el rate limit de login y envenenar la auditoría.
 * Sin Cloudflare delante (dev local) devuelve 'unknown': todos comparten
 * cubeta de rate limit, que es fail-closed, no abierto.
 */
export function clientIp(req: Request): string {
  return canonicalIp(req.headers.get('cf-connecting-ip')?.trim() ?? '') ?? 'unknown';
}

/** IP canónica o null si el string no es una IPv4/IPv6 válida. */
function canonicalIp(cf: string): string | null {
  // IPv4/IPv6 sin zona: solo hex, puntos y dos puntos, longitud acotada.
  if (cf.length === 0 || cf.length > 45 || !/^[0-9a-fA-F:.]+$/.test(cf)) return null;
  if (!cf.includes(':')) {
    // IPv4 estricta: 4 octetos 0-255 sin ceros a la izquierda. Sin esto,
    // '999.1.1.1' o '010.0.0.1' (octal en algunos parsers) abrían
    // cubetas de rate limit distintas para la misma IP real.
    const octets = cf.split('.');
    const valid =
      octets.length === 4 &&
      octets.every(
        (octet) =>
          /^(0|[1-9]\d{0,2})$/.test(octet) && Number(octet) <= 255,
      );
    return valid ? cf : null;
  }
  // IPv6 canónica vía URL: grafías equivalentes (2001:0db8:0:...:1 y
  // 2001:db8::1, mayúsculas, IPv4-mapeada) caen en la misma cubeta y el
  // mismo hash de auditoría; basura con ':' ('::::', '1::2::3') no pasa.
  try {
    const hostname = new URL(`http://[${cf}]/`).hostname;
    const canonical = hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return canonical.includes(':') ? canonical : null;
  } catch {
    return null;
  }
}

async function auditIpHash(ip: string | null | undefined): Promise<string | null> {
  const canonical = typeof ip === 'string' ? canonicalIp(ip.trim()) : null;
  return canonical ? sha256hex(canonical) : null;
}
