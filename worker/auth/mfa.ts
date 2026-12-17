/**
 * MFA TOTP operativo (P0), opcional por cuenta.
 *
 * Política deliberada: MFA NO es obligatorio para las cuentas actuales
 * (required=false en el reporte). Solo entra al segundo paso quien lo
 * enroló y confirmó explícitamente; las cuentas sin MFA siguen con el
 * login de contraseña de siempre. MFA_ENROLLMENT_ENABLED='false' es el
 * kill-switch de enrolamientos nuevos: no apaga el MFA ya activado ni
 * deja pasar solo con contraseña a quien ya lo tiene.
 *
 * El secreto TOTP jamás se guarda en claro: users.mfa_secret guarda el
 * ciphertext AES-GCM de la utilidad existente de tokens
 * (encryptToken/decryptToken, TOKEN_ENCRYPTION_KEY fuerte >=32 sin
 * contar espacios), con prefijo de dominio dentro del plaintext para
 * que un ciphertext de otro uso no sea intercambiable. Sin clave fuerte
 * el enrolamiento se niega (503) en vez de degradar a texto plano.
 *
 * Login paso 2: tras validar la contraseña se emite un challenge
 * firmado HMAC (5 min, ligado a usuario + huella del password_hash +
 * huella del ciphertext MFA: cambiar contraseña o desactivar/reenrolar
 * MFA lo invalida). El challenge no es una sesión y no da acceso a nada
 * por sí solo; el endpoint paso 2 lo consume una sola vez al acertar.
 */
import { decryptToken, encryptToken } from '../integrations/google-calendar';
import { bytesToBase64Url, sha256hex } from '../lib/db';

export interface MfaEnv {
  DB: D1Database;
  TOKEN_ENCRYPTION_KEY?: string;
  MFA_ENROLLMENT_ENABLED?: unknown;
}

export const MFA_CHALLENGE_TTL_SECONDS = 5 * 60;

const SECRET_PLAINTEXT_PREFIX = 'totp:v1:';
/** Secreto base32 generado: 20 bytes = 32 chars; se acepta 16..64. */
const SECRET_BASE32_RE = /^[A-Z2-7]{16,64}$/;

export type MfaState = 'off' | 'on' | 'invalid';

/**
 * Clasifica users.mfa_enabled sin coerciones peligrosas:
 * - 'on': 1/true/'1'/'true' (únicos valores que activan el paso 2).
 * - 'off': 0/false/'0'/'false'/ausente (cuentas actuales sin MFA).
 * - 'invalid': todo lo demás (null, 2, 'yes', '') = fila corrupta,
 *   fail-closed en login y sesión, nunca "apagado" por accidente.
 */
export function mfaState(row: Record<string, unknown> | null | undefined): MfaState {
  if (!row || row.mfa_enabled === undefined) return 'off';
  const value = row.mfa_enabled;
  if (value === 1 || value === true) return 'on';
  if (value === 0 || value === false) return 'off';
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === '1' || normalized === 'true') return 'on';
    if (normalized === '0' || normalized === 'false') return 'off';
  }
  return 'invalid';
}

/** Clave de cifrado utilizable: >=32 caracteres sin contar espacios. */
export function isMfaEncryptionConfigured(env: MfaEnv): boolean {
  return (env.TOKEN_ENCRYPTION_KEY ?? '').replace(/\s/g, '').length >= 32;
}

/**
 * Kill-switch de enrolamiento: solo el string exacto 'false' lo apaga.
 * Ausente/otro valor = enrolamiento permitido (capacidad operativa),
 * siempre que el cifrado esté configurado.
 */
export function isMfaEnrollmentEnabled(env: MfaEnv): boolean {
  return env.MFA_ENROLLMENT_ENABLED !== 'false';
}

export interface MfaReport {
  enabled: boolean;
  /** Hay flujo MFA utilizable (cifrado configurado). */
  available: boolean;
  /** Política actual: nunca obligatorio para cuentas existentes. */
  required: false;
  enrollmentEnabled: boolean;
  /** Secreto pendiente de confirmación (mfa_enabled=0 con secreto). */
  pendingEnrollment: boolean;
}

/** Reporte honesto para /me y /sessions; jamás incluye el secreto. */
export function mfaReport(
  env: MfaEnv,
  row: Record<string, unknown> | null | undefined,
): MfaReport {
  const state = mfaState(row);
  const secretPresent =
    row?.mfa_secret_present === 1 ||
    row?.mfa_secret_present === true ||
    (typeof row?.mfa_secret === 'string' && row.mfa_secret.length > 0);
  return {
    enabled: state === 'on',
    available: isMfaEncryptionConfigured(env),
    required: false,
    enrollmentEnabled: isMfaEnrollmentEnabled(env),
    pendingEnrollment: state === 'off' && secretPresent,
  };
}

/** Código tecleado: se aceptan espacios/guiones de agrupación. */
export function normalizeTotpCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/[\s-]/g, '');
  return /^\d{6}$/.test(clean) ? clean : null;
}

/** Cifra el secreto base32 para users.mfa_secret. Lanza sin clave. */
export async function encryptTotpSecret(env: MfaEnv, secretBase32: string): Promise<string> {
  if (!SECRET_BASE32_RE.test(secretBase32)) throw new Error('Secreto TOTP inválido');
  return encryptToken(env, `${SECRET_PLAINTEXT_PREFIX}${secretBase32}`);
}

/**
 * Descifra users.mfa_secret. null ante cualquier problema (sin clave,
 * ciphertext ajeno/corrupto, plaintext sin prefijo de dominio o secreto
 * con forma inválida): el caller falla cerrado, nunca deja pasar.
 */
export async function decryptTotpSecret(
  env: MfaEnv,
  encrypted: unknown,
): Promise<string | null> {
  if (typeof encrypted !== 'string' || encrypted.length === 0 || encrypted.length > 512) {
    return null;
  }
  if (!isMfaEncryptionConfigured(env)) return null;
  try {
    const plaintext = await decryptToken(env, encrypted);
    if (!plaintext.startsWith(SECRET_PLAINTEXT_PREFIX)) return null;
    const secret = plaintext.slice(SECRET_PLAINTEXT_PREFIX.length);
    return SECRET_BASE32_RE.test(secret) ? secret : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Challenge de login paso 2 (firmado, efímero, sin sesión)            */
/* ------------------------------------------------------------------ */

export interface MfaChallengePayload {
  v: 1;
  sub: string;
  exp: number;
  nonce: string;
  /** Huella del password_hash vigente al emitir. */
  ph: string;
  /** Huella del ciphertext MFA vigente al emitir. */
  mh: string;
}

async function challengeKey(env: MfaEnv): Promise<CryptoKey> {
  const secret = (env.TOKEN_ENCRYPTION_KEY ?? '').trim();
  if (!secret) throw new Error('TOKEN_ENCRYPTION_KEY no configurado');
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`pandito-medical-ai:mfa-challenge:v1:${secret}`),
  );
  return crypto.subtle.importKey('raw', digest, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

function base64UrlDecode(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) return null;
  try {
    const b64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** Huella corta para ligar el challenge al estado vigente de la cuenta. */
export async function mfaFingerprint(value: string): Promise<string> {
  return (await sha256hex(value)).slice(0, 32);
}

export async function createMfaChallenge(
  env: MfaEnv,
  input: { userId: string; passwordHash: string; mfaSecretCiphertext: string },
): Promise<string> {
  const payload: MfaChallengePayload = {
    v: 1,
    sub: input.userId,
    exp: Math.floor(Date.now() / 1000) + MFA_CHALLENGE_TTL_SECONDS,
    nonce: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16))),
    ph: await mfaFingerprint(input.passwordHash),
    mh: await mfaFingerprint(input.mfaSecretCiphertext),
  };
  const body = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await challengeKey(env);
  const signature = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)),
  );
  return `${body}.${bytesToBase64Url(signature)}`;
}

/** Verifica firma + forma + vigencia. null ante cualquier problema. */
export async function verifyMfaChallenge(
  env: MfaEnv,
  challenge: unknown,
): Promise<MfaChallengePayload | null> {
  if (typeof challenge !== 'string' || challenge.length < 20 || challenge.length > 1024) {
    return null;
  }
  const parts = challenge.split('.');
  if (parts.length !== 2) return null;
  const [body, signatureB64] = parts;
  const signature = base64UrlDecode(signatureB64);
  const bodyBytes = base64UrlDecode(body);
  if (!signature || !bodyBytes || signature.length !== 32) return null;
  try {
    const key = await challengeKey(env);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      signature as BufferSource,
      new TextEncoder().encode(body),
    );
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(bodyBytes)) as Partial<MfaChallengePayload>;
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (
      payload.v !== 1 ||
      typeof payload.sub !== 'string' ||
      payload.sub.length === 0 ||
      payload.sub.length > 128 ||
      typeof payload.exp !== 'number' ||
      !Number.isInteger(payload.exp) ||
      payload.exp <= nowSeconds ||
      payload.exp > nowSeconds + MFA_CHALLENGE_TTL_SECONDS + 60 ||
      typeof payload.nonce !== 'string' ||
      !/^[A-Za-z0-9_-]{16,64}$/.test(payload.nonce) ||
      typeof payload.ph !== 'string' ||
      !/^[0-9a-f]{32}$/.test(payload.ph) ||
      typeof payload.mh !== 'string' ||
      !/^[0-9a-f]{32}$/.test(payload.mh)
    ) {
      return null;
    }
    return payload as MfaChallengePayload;
  } catch {
    return null;
  }
}
