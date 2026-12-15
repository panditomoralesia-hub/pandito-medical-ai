/**
 * Setup seguro del primer admin real (superadmin de plataforma).
 *
 * Superficie deliberadamente inerte salvo que se cumplan TODAS:
 * 1. Existe el secreto ADMIN_SETUP_TOKEN utilizable (32+ caracteres, sin
 *    espacios/controles). Se carga como Worker Secret, nunca en código,
 *    URL, logs ni GitHub, y debe borrarse en cuanto el setup termine.
 * 2. No existe ningún usuario real no-demo en D1. Las cuentas demo del
 *    seed (@demo.panditomedical.ai) no bloquean; cualquier otra sí.
 *
 * Si falta el secreto, es débil o ya hay un usuario real, GET y POST
 * responden el mismo 404 genérico: la ruta no confirma su existencia.
 * Tras crear al superadmin queda inerte aunque el secreto siga cargado,
 * porque ya existe un usuario real. El INSERT además es condicional
 * (WHERE NOT EXISTS usuario no-demo) y va en batch atómico con su
 * auditoría: dos POST en paralelo no crean dos admins ni dejan un admin
 * sin auditoría.
 *
 * El token solo viaja por header X-Admin-Setup-Token o campo POST
 * (formulario/JSON), jamás por URL: un token en query se rechaza sin
 * procesar el cuerpo. La comparación es sobre SHA-256 de ambos valores
 * en tiempo constante. POST es la única excepción exacta a
 * requireSameOrigin (esta página lleva Referrer-Policy: no-referrer y
 * Chrome manda Origin: null en el formulario); el propio token secreto
 * protege contra CSRF, con rate limit por IP.
 *
 * Crea exactamente una cuenta fija: superadmin sin tenant para
 * panditomoralesia@gmail.com, con la contraseña que Pandito escriba en
 * el formulario (12–256, confirmada, distinta del token y del correo),
 * hasheada con hashPassword (PBKDF2 existente). No crea sesión: después
 * entra por el login normal en /admin. MFA queda apagado (el flujo TOTP
 * aún no existe y el login es fail-closed si mfa_enabled no es 0).
 */
import type { Context } from 'hono';
import { hashPassword } from '../auth/password';
import { audit, clientIp, id, nowIso, sha256hex, timingSafeEqual } from '../lib/db';
import { checkRateLimit } from '../lib/ratelimit';
import type { AppEnv } from '../lib/types';
import { isRecord, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, readJsonBody } from '../lib/validate';

export const ADMIN_SETUP_EMAIL = 'panditomoralesia@gmail.com';
export const ADMIN_SETUP_FULL_NAME = 'Oscar Javier Morales Carranza';
export const ADMIN_SETUP_PATH = '/api/auth/setup-admin';

const MIN_TOKEN_LENGTH = 32;
const MAX_TOKEN_LENGTH = 512;
const MAX_BODY_BYTES = 16_384;
const SETUP_LIMIT = 5;
const SETUP_WINDOW_SECONDS = 15 * 60;

/** Predicado SQL de usuario real: todo email que no sea cuenta demo del
 *  seed. Un email demo disfrazado (espacios, punto raíz, fullwidth) no
 *  calza el LIKE y cuenta como real: fail-closed, setup inerte. */
const REAL_USER_PREDICATE = `lower(trim(email)) NOT LIKE '%@demo.panditomedical.ai'`;

type SetupContext = Context<AppEnv>;

function setSetupHeaders(c: SetupContext): void {
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Robots-Tag', 'noindex, nofollow');
  c.header('X-Frame-Options', 'DENY');
  c.header(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  );
}

function inert(c: SetupContext): Response {
  setSetupHeaders(c);
  return c.json({ error: 'Ruta no encontrada', code: 'not_found' }, 404);
}

function unavailable(c: SetupContext): Response {
  setSetupHeaders(c);
  return c.json({ error: 'Servicio no disponible', code: 'setup_unavailable' }, 503);
}

/** Secreto utilizable: string de 32–512 sin espacios ni controles. Un
 *  secreto débil o mal cargado deja el setup inerte, no lo degrada. */
function usableSetupToken(env: AppEnv['Bindings']): string | null {
  let raw: unknown;
  try {
    raw = (env as unknown as Record<string, unknown> | null | undefined)?.ADMIN_SETUP_TOKEN;
  } catch {
    return null;
  }
  if (typeof raw !== 'string') return null;
  if (raw.length < MIN_TOKEN_LENGTH || raw.length > MAX_TOKEN_LENGTH) return null;
  if (/[\s\u0000-\u001f\u007f]/.test(raw)) return null;
  return raw;
}

/** true si ya existe un usuario real no-demo (setup inerte para siempre). */
async function hasRealUser(c: SetupContext): Promise<boolean> {
  const row = await c.env.DB.prepare(
    `SELECT email FROM users WHERE ${REAL_USER_PREDICATE} LIMIT 1`,
  ).first<{ email: unknown }>();
  // Cualquier fila que el predicado devuelva bloquea, incluido un email
  // demo disfrazado que la clasificación canónica marcaría demo: ante la
  // duda, inerte.
  return row !== null;
}

/**
 * Disponibilidad del setup: secreto utilizable + cero usuarios reales.
 * Devuelve el secreto si está disponible, null si está inerte. Lanza si
 * D1 no responde: el caller responde 503 fail-closed, nunca crea nada.
 */
async function setupTokenIfAvailable(c: SetupContext): Promise<string | null> {
  const secret = usableSetupToken(c.env);
  if (!secret) return null;
  if (await hasRealUser(c)) return null;
  return secret;
}

/** El token (y la contraseña) jamás por URL: quedan en logs/historial. */
function hasSecretInQuery(c: SetupContext): boolean {
  const url = new URL(c.req.url);
  for (const key of url.searchParams.keys()) {
    if (/token|password|contrase/i.test(key)) return true;
  }
  return false;
}

function page(message: string, kind: 'form' | 'error' | 'success'): string {
  const notice =
    kind === 'success'
      ? `<p class="ok">${message}</p><p><a href="/admin">Ir al panel e iniciar sesión</a></p>`
      : kind === 'error'
        ? `<p class="error" role="alert">${message}</p>`
        : `<p>${message}</p>`;
  const form =
    kind === 'success'
      ? ''
      : `<form method="post" action="${ADMIN_SETUP_PATH}" autocomplete="off">
<label>Correo del dueño
<input type="email" value="${ADMIN_SETUP_EMAIL}" readonly autocomplete="username">
</label>
<label>Código de instalación
<input type="password" name="setup_token" value="" required autocomplete="off" autocapitalize="none" spellcheck="false">
</label>
<label>Contraseña nueva (mínimo ${MIN_PASSWORD_LENGTH} caracteres)
<input type="password" name="password" required minlength="${MIN_PASSWORD_LENGTH}" maxlength="${MAX_PASSWORD_LENGTH}" autocomplete="new-password">
</label>
<label>Repite la contraseña
<input type="password" name="password_confirmation" required minlength="${MIN_PASSWORD_LENGTH}" maxlength="${MAX_PASSWORD_LENGTH}" autocomplete="new-password">
</label>
<button type="submit">Crear mi acceso de dueño</button>
</form>
<p class="nota">Este formulario solo funciona una vez. Guarda tu contraseña en tu gestor; nadie debe pedírtela por chat.</p>`;
  return `<!doctype html>
<html lang="es-MX">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Crear acceso de dueño · Recepcion Medica</title>
<style>
body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;color:#2b2320;background:#fdfaf7;margin:0;line-height:1.55}
main{max-width:480px;margin:0 auto;padding:2.5rem 1.25rem 4rem}
h1{font-size:1.6rem;line-height:1.2}
label{display:block;margin:1rem 0 .35rem;font-weight:600}
input{display:block;width:100%;box-sizing:border-box;margin-top:.35rem;padding:.7rem .8rem;border:1px solid #d8c8c2;border-radius:10px;font-size:1rem;background:#fff}
button{margin-top:1.4rem;width:100%;padding:.85rem;border:0;border-radius:10px;background:#8a4b58;color:#fff;font-size:1rem;font-weight:700;cursor:pointer}
.ok{background:#e7f4ea;border:1px solid #9fc7a8;border-radius:10px;padding:1rem}
.error{background:#f7e8e4;border:1px solid #d9a7a0;border-radius:10px;padding:1rem}
.nota{color:#6b5d58;font-size:.92rem}
a{color:#8a4b58}
</style>
</head>
<body>
<main>
<h1>Crear acceso de dueño</h1>
${notice}
${form}
</main>
</body>
</html>`;
}

function htmlResponse(
  c: SetupContext,
  status: 200 | 400 | 401 | 201 | 429,
  message: string,
  kind: 'form' | 'error' | 'success',
): Response {
  setSetupHeaders(c);
  c.header('Content-Type', 'text/html; charset=utf-8');
  return c.body(page(message, kind), status);
}

/** GET: página del formulario solo si el setup está disponible. */
export async function adminSetupPage(c: SetupContext): Promise<Response> {
  if (hasSecretInQuery(c)) {
    setSetupHeaders(c);
    return c.json(
      { error: 'El código de instalación no debe ir en la dirección', code: 'setup_token_in_url' },
      400,
    );
  }
  let secret: string | null;
  try {
    secret = await setupTokenIfAvailable(c);
  } catch {
    return unavailable(c);
  }
  if (!secret) return inert(c);
  return htmlResponse(
    c,
    200,
    'Pega el código de instalación y elige la contraseña de tu cuenta de dueño.',
    'form',
  );
}

interface SetupInput {
  token: string | null;
  password: unknown;
  passwordConfirmation: unknown;
  wantsJson: boolean;
}

/** Lee un cuerpo acotado como texto (formulario), sin materializar de más. */
async function readBoundedText(req: Request): Promise<string | null> {
  try {
    const declaredHeader = req.headers.get('content-length');
    if (declaredHeader !== null) {
      const declared = Number(declaredHeader);
      if (!Number.isInteger(declared) || declared < 0 || declared > MAX_BODY_BYTES) return null;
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
      if (total > MAX_BODY_BYTES) {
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
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return null;
  }
}

function firstString(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (key in record) return record[key];
  }
  return undefined;
}

/**
 * Entrada del POST: JSON o formulario. Token por header
 * X-Admin-Setup-Token o campo setupToken/setup_token; si vienen ambos y
 * difieren, se rechaza (nada de adivinar cuál manda).
 */
async function parseSetupInput(c: SetupContext): Promise<SetupInput | null> {
  const mediaType = (c.req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const headerToken = c.req.header('x-admin-setup-token');
  let fields: Record<string, unknown>;
  let wantsJson: boolean;
  if (/^application\/([a-z0-9!#$&^_.+-]+\+)?json$/.test(mediaType)) {
    const body = await readJsonBody(c.req.raw, MAX_BODY_BYTES);
    if (!isRecord(body)) return null;
    fields = body;
    wantsJson = true;
  } else if (mediaType === 'application/x-www-form-urlencoded') {
    const text = await readBoundedText(c.req.raw);
    if (text === null) return null;
    fields = Object.fromEntries(new URLSearchParams(text));
    wantsJson = (c.req.header('accept') ?? '').includes('application/json');
  } else {
    return null;
  }
  const fieldToken = firstString(fields, ['setupToken', 'setup_token']);
  if (fieldToken !== undefined && typeof fieldToken !== 'string') return null;
  if (
    headerToken !== undefined &&
    typeof fieldToken === 'string' &&
    fieldToken !== '' &&
    fieldToken !== headerToken
  ) {
    return null;
  }
  const token =
    headerToken !== undefined && headerToken !== ''
      ? headerToken
      : typeof fieldToken === 'string' && fieldToken !== ''
        ? fieldToken
        : null;
  return {
    token,
    password: fields.password,
    passwordConfirmation: firstString(fields, [
      'passwordConfirmation',
      'password_confirmation',
      'confirmPassword',
    ]),
    wantsJson,
  };
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/** Comparación en tiempo constante sobre el SHA-256 de ambos tokens. */
async function tokenMatches(supplied: string | null, secret: string): Promise<boolean> {
  if (!supplied || supplied.length > MAX_TOKEN_LENGTH) return false;
  const [a, b] = await Promise.all([sha256hex(supplied), sha256hex(secret)]);
  return timingSafeEqual(hexToBytes(a), hexToBytes(b));
}

function setupError(
  c: SetupContext,
  input: SetupInput | null,
  status: 400 | 401 | 429,
  message: string,
  code: string,
): Response {
  if (input?.wantsJson) {
    setSetupHeaders(c);
    return c.json({ error: message, code }, status);
  }
  return htmlResponse(c, status, message, 'error');
}

/** POST: crea el superadmin una sola vez; después, inerte. */
export async function adminSetupSubmit(c: SetupContext): Promise<Response> {
  if (hasSecretInQuery(c)) {
    setSetupHeaders(c);
    return c.json(
      { error: 'El código de instalación no debe ir en la dirección', code: 'setup_token_in_url' },
      400,
    );
  }
  let secret: string | null;
  try {
    secret = await setupTokenIfAvailable(c);
  } catch {
    return unavailable(c);
  }
  if (!secret) return inert(c);

  const ip = clientIp(c.req.raw);
  const rate = await checkRateLimit(c.env.DB, `admin-setup:${ip}`, SETUP_LIMIT, SETUP_WINDOW_SECONDS);
  if (!rate.allowed) {
    c.header('Retry-After', String(rate.retryAfterSeconds));
    return setupError(
      c,
      null,
      429,
      'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.',
      'rate_limited',
    );
  }

  const input = await parseSetupInput(c);
  if (!input) {
    return setupError(c, null, 400, 'Datos inválidos. Revisa el formulario.', 'bad_request');
  }

  if (!(await tokenMatches(input.token, secret))) {
    await audit(c.env.DB, {
      action: 'auth.admin_setup_failed',
      entityType: 'user',
      metadata: { reason: 'invalid_token' },
      ip,
    });
    return setupError(c, input, 401, 'Código de instalación incorrecto.', 'setup_invalid');
  }

  const { password, passwordConfirmation } = input;
  if (
    typeof password !== 'string' ||
    password.length < MIN_PASSWORD_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH ||
    passwordConfirmation !== password ||
    password === secret ||
    password.toLowerCase() === ADMIN_SETUP_EMAIL
  ) {
    await audit(c.env.DB, {
      action: 'auth.admin_setup_failed',
      entityType: 'user',
      metadata: { reason: 'invalid_password' },
      ip,
    });
    return setupError(
      c,
      input,
      400,
      `Elige una contraseña de ${MIN_PASSWORD_LENGTH} a ${MAX_PASSWORD_LENGTH} caracteres, repítela igual y no uses el código de instalación como contraseña.`,
      'setup_password_invalid',
    );
  }

  const userId = id();
  const passwordHash = await hashPassword(password);
  const createdAt = nowIso();
  const ipHash = ip === 'unknown' ? null : await sha256hex(ip);
  let results: D1Result[];
  try {
    // Batch atómico: el INSERT del usuario es condicional (sin usuario
    // real previo) y la auditoría solo entra si el usuario entró. Una
    // carrera entre dos POST válidos deja un solo superadmin; el otro
    // ve changes=0 y responde inerte, sin pisar la contraseña ganadora.
    results = await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO users
           (id, tenant_id, email, password_hash, full_name, role, is_active, mfa_secret, mfa_enabled)
         SELECT ?, NULL, ?, ?, ?, 'superadmin', 1, NULL, 0
         WHERE NOT EXISTS (SELECT 1 FROM users WHERE ${REAL_USER_PREDICATE})`,
      ).bind(userId, ADMIN_SETUP_EMAIL, passwordHash, ADMIN_SETUP_FULL_NAME),
      c.env.DB.prepare(
        `INSERT INTO audit_logs
           (id, tenant_id, user_id, action, entity_type, entity_id, metadata_json, ip_hash, created_at)
         SELECT ?, NULL, ?, 'auth.admin_setup_completed', 'user', ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)`,
      ).bind(
        id(),
        userId,
        userId,
        JSON.stringify({ source: 'admin_setup', role: 'superadmin' }),
        ipHash,
        createdAt,
        userId,
      ),
    ]);
  } catch {
    // D1 caído o constraint inesperado: nada se creó (batch atómico) y
    // no se ecoa el error interno. Reintentar es seguro: sigue inerte
    // solo cuando el usuario real exista de verdad.
    return unavailable(c);
  }

  if (!results[0] || results[0].meta.changes !== 1) return inert(c);

  if (input.wantsJson) {
    setSetupHeaders(c);
    return c.json(
      { ok: true, user: { email: ADMIN_SETUP_EMAIL, role: 'superadmin' } },
      201,
    );
  }
  return htmlResponse(
    c,
    201,
    'Listo: tu acceso de dueño quedó creado. Ahora inicia sesión con tu correo y la contraseña que elegiste. Borra el secreto de instalación en Cloudflare.',
    'success',
  );
}
