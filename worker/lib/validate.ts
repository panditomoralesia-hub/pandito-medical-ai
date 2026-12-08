/**
 * Validación ligera sin dependencias para cuerpos JSON.
 * (zod está en el proyecto; estos helpers evitan acoplar auth a esquemas
 * de otros agentes. Para validación compleja de dominio, usar zod ahí.)
 */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown, maxLength = 1000): value is string {
  return (
    typeof value === 'string' &&
    Number.isInteger(maxLength) &&
    maxLength >= 0 &&
    value.trim().length > 0 &&
    value.length <= maxLength
  );
}

/**
 * Longitud máxima de contraseña aceptada en TODA la plataforma: el login
 * la exige y hashPassword la impone al crear el hash, para que nunca se
 * cree una cuenta cuya contraseña el login rechace por larga.
 */
export const MAX_PASSWORD_LENGTH = 256;

/**
 * Longitud mínima al CREAR una contraseña: solo la impone hashPassword
 * (worker/auth/password.ts). El login y verifyPassword NO la exigen, para
 * no dejar fuera cuentas legadas con contraseña corta (su rehash al login
 * se omite best-effort hasta que la cambien). Las cuentas demo del seed
 * (DemoAdmin2026! y equivalentes, 14+ caracteres) ya la cumplen.
 */
export const MIN_PASSWORD_LENGTH = 12;

// Sin controles ni delimitadores que permitan inyectar el email en HTML,
// headers o logs; el dominio exige etiquetas separadas por punto.
const EMAIL_RE =
  /^[^\s@<>()[\]\\,;:"\u0000-\u001f\u007f]+@[^\s@<>()[\]\\,;:"\u0000-\u001f\u007f]+\.[^\s@<>()[\]\\,;:"\u0000-\u001f\u007f]{2,}$/;

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length === 0 || email.length > 254 || !EMAIL_RE.test(email)) return null;
  const [local, domain] = email.split('@');
  if (!local || local.length > 64 || local.startsWith('.') || local.endsWith('.')) return null;
  if (email.includes('..')) return null;
  if (!domain || domain.startsWith('.') || domain.startsWith('-') || domain.endsWith('.')) {
    return null;
  }
  if (domain.split('.').some((label) => label.length === 0 || label.startsWith('-') || label.endsWith('-'))) {
    return null;
  }
  return email;
}

export interface LoginInput {
  email: string;
  password: string;
}

/**
 * Valida el cuerpo de POST /api/auth/login.
 * Devuelve null ante cualquier problema: el handler responde un 400 genérico
 * sin decir qué campo falló.
 */
export function parseLoginBody(body: unknown): LoginInput | null {
  if (!isRecord(body)) return null;
  const email = normalizeEmail(body.email);
  if (!email) return null;
  // Contraseña: no recortar espacios (pueden ser parte de ella), solo acotar
  // longitud para evitar abuso de CPU en PBKDF2 con entradas gigantes.
  if (
    typeof body.password !== 'string' ||
    body.password.length === 0 ||
    body.password.length > MAX_PASSWORD_LENGTH
  ) {
    return null;
  }
  return { email, password: body.password };
}

/**
 * Lee JSON del request sin lanzar: cuerpo inválido o demasiado grande
 * -> null. El tope (16 KiB por defecto; el único caller es login, cuyo
 * cuerpo legítimo es diminuto) se impone MIENTRAS se lee el stream y se
 * cancela al rebasarlo: un cuerpo chunked sin Content-Length no se
 * materializa entero en memoria antes de rechazarlo.
 */
export async function readJsonBody(req: Request, maxBytes = 16_384): Promise<unknown> {
  try {
    if (!Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > 1_048_576) return null;
    const declaredHeader = req.headers.get('content-length');
    if (declaredHeader !== null) {
      const declared = Number(declaredHeader);
      if (!Number.isInteger(declared) || declared < 0 || declared > maxBytes) return null;
    }
    if (!req.body) return null;
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(
      new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes),
    ) as unknown;
  } catch {
    return null;
  }
}
