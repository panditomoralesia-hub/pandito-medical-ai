/**
 * TOTP RFC 6238 (HOTP RFC 4226 + ventana de tiempo), HMAC-SHA1 vía WebCrypto.
 * Probado contra los vectores oficiales del RFC en tests/auth.test.ts.
 *
 * ESTADO: librería lista, endpoints MFA NO expuestos todavía (decisión
 * deliberada, ver nota en worker/routes/auth.ts). Para activarlo falta:
 * 1) columna para el secreto CIFRADO en reposo (p. ej. users.mfa_secret_enc
 *    con AES-GCM y clave en SESSION_SECRET/secret dedicado) — guardar el
 *    secreto TOTP en claro en D1 anularía el segundo factor si la DB se filtra;
 * 2) códigos de recuperación de un solo uso (hasheados);
 * 3) paso MFA en el login (sesión parcial) y rate limit de verificación;
 * 4) flujo UI de enrolamiento con confirmación antes de activar.
 * Exponer setup/verify sin eso sería inseguro e incompleto.
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input: string): Uint8Array {
  // Tope de entrada: un secreto legítimo es de decenas de chars; sin
  // tope, un string gigante quema CPU/memoria al decodificar.
  if (typeof input !== 'string' || input.length > 512) {
    throw new Error('Secreto base32 inválido');
  }
  const clean = input.toUpperCase().replace(/[\s=-]/g, '');
  // Longitudes base32 válidas mod 8: 0,2,4,5,7. 1/3/6 (y vacío) no
  // codifican bytes completos: rechazar en vez de decodificar a medias.
  if (clean.length === 0 || [1, 3, 6].includes(clean.length % 8)) {
    throw new Error('Secreto base32 inválido');
  }
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error('Secreto base32 inválido');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

/** Secreto nuevo de 20 bytes en base32 (160 bits, recomendado por RFC 4226). */
export function generateTotpSecret(): string {
  return base32Encode(crypto.getRandomValues(new Uint8Array(20)));
}

/** Secreto decodificado con entropía mínima (80 bits; el generado es 160). */
function decodeTotpSecret(secretBase32: string): Uint8Array {
  const secret = base32Decode(secretBase32);
  if (secret.length < 10 || secret.length > 64) {
    throw new Error('Secreto TOTP con longitud inválida');
  }
  return secret;
}

interface NormalizedTotpOptions {
  atMs: number;
  periodSeconds: number;
  digits: number;
}

/**
 * Parámetros acotados fail-closed: digits fuera de 6-8 (p. ej. 0, donde
 * la comparación degeneraba a match), period/atMs no finitos o negativos
 * jamás producen/verifican un código.
 */
function normalizeTotpOptions(options: TotpOptions): NormalizedTotpOptions {
  const digits = options.digits ?? 6;
  const periodSeconds = options.periodSeconds ?? 30;
  const atMs = options.atMs ?? Date.now();
  if (!Number.isInteger(digits) || digits < 6 || digits > 8) {
    throw new Error('Dígitos TOTP inválidos');
  }
  if (!Number.isInteger(periodSeconds) || periodSeconds < 5 || periodSeconds > 300) {
    throw new Error('Periodo TOTP inválido');
  }
  // Techo 9999-12-31: más allá el contador HOTP deja de ser exacto.
  if (!Number.isFinite(atMs) || atMs < 0 || atMs > 253_402_300_799_999) {
    throw new Error('Momento TOTP inválido');
  }
  return { atMs, periodSeconds, digits };
}

/**
 * URI otpauth:// para QR de apps autenticadoras. CONTIENE EL SECRETO:
 * solo para mostrar el QR al enrolar; jamás loguearla ni persistirla.
 */
export function totpUri(secretBase32: string, account: string, issuer = 'PANDITO MEDICAL AI'): string {
  decodeTotpSecret(secretBase32); // valida antes de incrustar el secreto
  // Acotados y sin controles: la URI va a un QR; una cuenta/emisor
  // gigantes o con saltos de línea no son un enrolamiento legítimo.
  if (
    typeof account !== 'string' ||
    account.trim().length === 0 ||
    account.length > 256 ||
    /[\u0000-\u001f\u007f]/.test(account)
  ) {
    throw new Error('Cuenta TOTP inválida');
  }
  if (
    typeof issuer !== 'string' ||
    issuer.trim().length === 0 ||
    issuer.length > 128 ||
    /[\u0000-\u001f\u007f]/.test(issuer)
  ) {
    throw new Error('Emisor TOTP inválido');
  }
  const normalizedSecret = secretBase32.toUpperCase().replace(/[\s=-]/g, '');
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret: normalizedSecret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

async function hotp(secret: Uint8Array, counter: number, digits: number): Promise<string> {
  const counterBytes = new Uint8Array(8);
  // Contador de 64 bits big-endian (counter cabe en 53 bits seguros).
  let remaining = counter;
  for (let i = 7; i >= 0; i--) {
    counterBytes[i] = remaining & 0xff;
    remaining = Math.floor(remaining / 256);
  }
  const key = await crypto.subtle.importKey('raw', secret as BufferSource, { name: 'HMAC', hash: 'SHA-1' }, false, [
    'sign',
  ]);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, counterBytes as BufferSource));
  const offset = mac[mac.length - 1] & 0x0f;
  const binary =
    ((mac[offset] & 0x7f) << 24) | ((mac[offset + 1] & 0xff) << 16) | ((mac[offset + 2] & 0xff) << 8) | (mac[offset + 3] & 0xff);
  return String(binary % 10 ** digits).padStart(digits, '0');
}

export interface TotpOptions {
  /** Momento a evaluar (ms epoch). Default: ahora. */
  atMs?: number;
  periodSeconds?: number;
  digits?: number;
}

export async function generateTotp(secretBase32: string, options: TotpOptions = {}): Promise<string> {
  const { atMs, periodSeconds, digits } = normalizeTotpOptions(options);
  const counter = Math.floor(atMs / 1000 / periodSeconds);
  return hotp(decodeTotpSecret(secretBase32), counter, digits);
}

/**
 * Verifica un código aceptando ±windowSteps pasos (default 1 = ±30s por
 * desfase de reloj). Comparación en tiempo constante sobre los dígitos.
 * Nota para cuando se active: registrar el último paso usado por usuario
 * para impedir reuso del mismo código dentro de su ventana.
 */
export async function verifyTotp(
  secretBase32: string,
  code: string,
  options: TotpOptions & { windowSteps?: number } = {},
): Promise<boolean> {
  // Nunca lanza y nunca acepta parámetros degenerados: ventana acotada
  // (un windowSteps enorme sería DoS y ampliaría la ventana de replay),
  // secreto con entropía mínima y opciones normalizadas; cualquier
  // fallo de runtime = false, no 500 ni match accidental.
  try {
    const { atMs, periodSeconds, digits } = normalizeTotpOptions(options);
    const windowSteps = options.windowSteps ?? 1;
    if (!Number.isInteger(windowSteps) || windowSteps < 0 || windowSteps > 2) return false;
    if (typeof code !== 'string' || !new RegExp(`^\\d{${digits}}$`).test(code)) return false;
    const secret = decodeTotpSecret(secretBase32);
    const counter = Math.floor(atMs / 1000 / periodSeconds);
    let matched = false;
    for (let step = -windowSteps; step <= windowSteps; step++) {
      if (counter + step < 0) continue;
      const candidate = await hotp(secret, counter + step, digits);
      let diff = 0;
      for (let i = 0; i < digits; i++) diff |= candidate.charCodeAt(i) ^ code.charCodeAt(i);
      if (diff === 0) matched = true;
    }
    return matched;
  } catch {
    return false;
  }
}
