/**
 * Router de autenticación — montado por el coordinador en /api/auth.
 * Contrato: POST /login {email,password} -> {user:{id,email,role,tenantId}}
 * + cookie HttpOnly; POST /logout; GET /me -> {user, security}.
 * Cuenta propia (requireAuth): POST /change-password, GET /sessions,
 * POST /sessions/revoke-others, DELETE /sessions/:id. Superadmin:
 * GET /tenants (picker del panel; solo id/slug/nombre/estado).
 *
 * Seguridad:
 * - Error de login genérico e idéntico si el email no existe, la contraseña
 *   es incorrecta o la cuenta está inactiva (sin enumeración de cuentas).
 * - Verificación señuelo (DUMMY_PASSWORD_HASH) para igualar tiempos.
 * - Rate limit 10 intentos / 15 min por IP+email (se limpia al lograr
 *   login) más 60 / 15 min por IP sola contra credential stuffing con
 *   emails rotados (esa cubeta NO se limpia al lograr login). La IP sale
 *   solo de cf-connecting-ip (ver clientIp en lib/db.ts).
 * - Login exige Content-Type JSON y cuerpo acotado (lib/validate.ts):
 *   un form cross-origin "simple" no puede ni formular la petición.
 * - Al lograr login se revoca la sesión que trajera la cookie (rotación,
 *   anti-fijación) y si el hash PBKDF2 usa parámetros viejos se regenera
 *   con los actuales (best-effort: un fallo no bloquea el login; jamás se
 *   regenera a menos iteraciones de las que ya trae el hash guardado).
 * - Auditoría de login exitoso/fallido y logout (sin contraseñas ni tokens).
 *   La de login_rate_limited va acotada a 1 por IP+bucket+ventana: sin
 *   tope, martillar tras el límite generaría una fila por golpe (flood
 *   de audit_logs), justo lo que el rate limit debe evitar.
 * - Rate limit prudente en /logout (30 / 15 min por IP): acota el coste
 *   D1 de martillar un endpoint sin autenticar sin estorbar el uso normal
 *   (ni siquiera tras un NAT compartido de consultorio). Al rebasarlo se
 *   responde 429 + Retry-After pero la cookie se limpia igual: nadie
 *   queda atrapado con sesión en el navegador. Si D1 falla al resolver
 *   la sesión se intenta el borrado de todos modos: si el borrado
 *   confirma, la revocación quedó hecha y se responde ok (solo se
 *   pierde la auditoría con identidad); el 500 genérico es solo cuando
 *   el borrado mismo falla y la revocación no quedó confirmada (no se
 *   finge un logout exitoso), con la cookie limpia igual.
 *   GET /me NO se limita: el
 *   admin lo consulta seguido y requireAuth ya exige sesión válida.
 * - Guard demo fail-closed (REVIEW-4 C1 + REVIEW-TENANT T1): las cuentas
 *   @demo.panditomedical.ai (credenciales conocidas del seed, incluida
 *   superadmin) solo entran con señal demo explícita (DEMO_MODE='true'
 *   o APP_ENV='demo') y sin señal negativa explícita
 *   (APP_ENV='production' o DEMO_MODE='false', que ganan en
 *   contradicción). Si faltan las vars o traen valores no estándar, no
 *   entran: mismo 401 genérico, sin revelar el motivo. Las sesiones demo
 *   ya creadas se revocan en requireAuth/getSessionUser (T2).
 * - CSRF: requireSameOrigin está exportado en worker/auth/middleware.ts;
 *   el coordinador lo monta en /api/auth/* y /api/admin/*.
 *
 * MFA TOTP: la librería está en worker/auth/totp.ts (RFC 6238, probada) y
 * el esquema ya trae users.mfa_secret/mfa_enabled, pero los endpoints
 * setup/verify NO se exponen aún: falta cifrado del secreto en reposo,
 * códigos de recuperación, paso MFA en login y UI de enrolamiento.
 * Mientras tanto el login es fail-closed (REVIEW-4 M2): si mfa_enabled no está apagado explícito,
 * tras validar la contraseña responde 403 mfa_not_available en vez de
 * dejar pasar solo con contraseña. Ver totp.ts.
 */
import { Hono, type Context } from 'hono';
import { isDemoAccessBlocked, isDemoAccountEmail } from '../auth/demo-guard';
import { requireAuth } from '../auth/middleware';
import {
  DUMMY_PASSWORD_HASH,
  hashPassword,
  needsRehash,
  parsePasswordHash,
  PBKDF2_ITERATIONS,
  verifyPassword,
} from '../auth/password';
import {
  clearSessionCookie,
  createSession,
  deleteSession,
  getSessionUser,
  isMfaEnabled,
  listUserSessions,
  readSessionCookie,
  revokeOtherUserSessions,
  revokeUserSessionById,
  SESSION_IDLE_SECONDS,
  SESSION_TTL_SECONDS,
  setSessionCookie,
  userRowToAuthUser,
  type UserRow,
} from '../auth/session';
import { audit, clientIp, nowIso, safeErrorName, sha256hex } from '../lib/db';
import {
  ApiError,
  badRequest,
  forbidden,
  invalidCredentials,
  jsonError,
  notFound,
  tooManyRequests,
  unauthorized,
} from '../lib/errors';
import { checkRateLimit, resetRateLimit } from '../lib/ratelimit';
import type { AppEnv } from '../lib/types';
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  parseLoginBody,
  readJsonBody,
} from '../lib/validate';
import { adminSetupPage, adminSetupSubmit } from './admin-setup';
import { acceptUserInvitation, createUserInvitation, userInvitePage } from './user-invite';

export const authRouter = new Hono<AppEnv>();

// Errores no controlados (p. ej. D1 caído en el SELECT de login) responden
// el 500 genérico del contrato, nunca el texto interno de Hono/DB.
// no-store en TODA respuesta del router, incluido el 401 de requireAuth
// en /me (el handler solo lo pondría tras pasar la autenticación); el
// coordinador también lo pone en /api/*, esto es defensa en profundidad.
authRouter.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  try {
    await next();
  } catch (err) {
    return jsonError(c, err);
  }
});

const LOGIN_LIMIT = 10;
const LOGIN_IP_LIMIT = 60;
const LOGIN_WINDOW_SECONDS = 15 * 60;
const LOGOUT_LIMIT = 30;
const LOGOUT_WINDOW_SECONDS = 15 * 60;

/**
 * Guard demo fail-closed (REVIEW-TENANT T1): regla única compartida con
 * las sesiones (T2) en worker/auth/demo-guard.ts — isDemoAccessBlocked.
 * La cuenta demo solo entra con señal explícita (DEMO_MODE='true' o
 * APP_ENV='demo') y sin señal negativa explícita (APP_ENV='production'
 * o DEMO_MODE='false', que ganan en contradicción); sin vars o con
 * valores no estándar se bloquea. tests/auth.test.ts cubre login y
 * sesión con la misma matriz de entornos.
 */

/**
 * MFA: se usa isMfaEnabled de worker/auth/session.ts, la MISMA regla
 * fail-closed de las sesiones (todo valor que no sea apagado explícito
 * bloquea). Antes el login solo bloqueaba 1/true/'1'/'true' y una fila
 * con mfa_enabled=2/' TRUE '/null creaba sesión que requireAuth
 * revocaba al instante: login "exitoso" con cookie muerta.
 */

/**
 * Cuenta inactiva en cualquier representación plausible. Defensa en
 * profundidad: userRowToAuthUser ya rechaza todo is_active que no sea
 * 1/true/'1'/'true' y status != 'active'; este chequeo previo evita
 * además que passwordOk dependa solo de esa conversión.
 */
function isInactive(row: UserRow | null | undefined): boolean {
  return row?.is_active === 0 || row?.is_active === false || row?.is_active === '0';
}

authRouter.post('/login', async (c) => {
  c.header('Cache-Control', 'no-store');
  // Media type exacto (application/json o *+json, con parámetros):
  // 'application/jsonx' o 'text/plain; application/json' no pasan.
  const mediaType = (c.req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!/^application\/([a-z0-9!#$&^_.+-]+\+)?json$/.test(mediaType)) {
    return jsonError(c, badRequest('Correo y contraseña son obligatorios'));
  }
  const input = parseLoginBody(await readJsonBody(c.req.raw));
  if (!input) return jsonError(c, badRequest('Correo y contraseña son obligatorios'));

  const ip = clientIp(c.req.raw);
  const rateKey = `login:${ip}:${input.email}`;
  const rate = await checkRateLimit(c.env.DB, rateKey, LOGIN_LIMIT, LOGIN_WINDOW_SECONDS);
  // Segunda cubeta por IP sola: rotar emails no evade el límite.
  const ipRate = rate.allowed
    ? await checkRateLimit(c.env.DB, `login-ip:${ip}`, LOGIN_IP_LIMIT, LOGIN_WINDOW_SECONDS)
    : rate;
  if (!rate.allowed || !ipRate.allowed) {
    const bucket = rate.allowed ? 'ip' : 'ip_email';
    // Auditoría acotada: 1 fila por IP+bucket+ventana. Auditar cada golpe
    // ya limitado sería un INSERT por petición sin tope (flood de
    // audit_logs por quien ya está bloqueado); la primera fila basta
    // como señal y la cubeta queda en rate_limits con la clave hasheada.
    const auditGate = await checkRateLimit(
      c.env.DB,
      `login-rate-limited-audit:${ip}:${bucket}`,
      1,
      LOGIN_WINDOW_SECONDS,
    );
    if (auditGate.allowed) {
      await audit(c.env.DB, {
        action: 'auth.login_rate_limited',
        // Sin PII en claro: hash del email para correlacionar intentos.
        metadata: { email_hash: await sha256hex(input.email), bucket },
        ip,
      });
    }
    c.header(
      'Retry-After',
      String(Math.max(rate.retryAfterSeconds, ipRate.retryAfterSeconds)),
    );
    return jsonError(c, tooManyRequests());
  }

  // Email único global (el login del contrato no pide tenant). Columnas
  // explícitas (mínimo privilegio): solo lo que usan la verificación
  // PBKDF2/rehash, el chequeo MFA, la auditoría y userRowToAuthUser;
  // mfa_secret, full_name y timestamps jamás se cargan en el login.
  const row = await c.env.DB.prepare(
    `SELECT id, tenant_id, email, password_hash, role, is_active, mfa_enabled
       FROM users WHERE lower(email) = ?`,
  )
    .bind(input.email)
    .first<UserRow>();

  // Guard demo fail-closed (T1): cuenta demo bloqueada verifica contra el
  // señuelo (mismo coste) y falla con el 401 genérico, sin sesión.
  const demoBlocked = isDemoAccessBlocked(c.env, input.email);
  const storedHash =
    !demoBlocked && row && typeof row.password_hash === 'string'
      ? row.password_hash
      : DUMMY_PASSWORD_HASH;
  const passwordVerified = await verifyPassword(input.password, storedHash);
  const passwordOk = passwordVerified && !demoBlocked && !isInactive(row);
  const user = passwordOk ? userRowToAuthUser(row) : null;

  if (!user) {
    await audit(c.env.DB, {
      tenantId: row && typeof row.tenant_id === 'string' ? row.tenant_id : null,
      userId: row && typeof row.id === 'string' ? row.id : null,
      action: 'auth.login_failed',
      entityType: 'user',
      entityId: row && typeof row.id === 'string' ? row.id : null,
      metadata: demoBlocked
        ? { email_hash: await sha256hex(input.email), reason: 'demo_blocked' }
        : { email_hash: await sha256hex(input.email) },
      ip,
    });
    return jsonError(c, invalidCredentials());
  }

  // MFA fail-closed (REVIEW-4 M2): la contraseña ya se validó (no se revela
  // nada a quien no la sabe), pero el flujo MFA aún no existe; jamás dejar
  // pasar solo con contraseña a una cuenta con MFA activo/corrupto.
  if (isMfaEnabled(row)) {
    await audit(c.env.DB, {
      tenantId: user.tenantId,
      userId: user.id,
      action: 'auth.login_mfa_not_available',
      entityType: 'user',
      entityId: user.id,
      ip,
    });
    return jsonError(
      c,
      forbidden(
        'Esta cuenta tiene la verificación en dos pasos (MFA) activada, pero MFA aún no está disponible en la plataforma. Contacta al administrador.',
        'mfa_not_available',
      ),
    );
  }

  // Rehash PBKDF2 best-effort si el hash guardado usa parámetros viejos
  // (menos iteraciones o clave corta): la contraseña ya se verificó, así
  // que se puede regenerar con los parámetros actuales sin pedirla otra
  // vez. Un fallo al actualizar no bloquea el login. CAS sobre el hash
  // viejo: si la contraseña cambió en paralelo (reset admin), este
  // rehash NO debe pisar la nueva con la contraseña anterior.
  // Nunca a la baja: un hash importado con MÁS iteraciones que las
  // actuales pero salt/clave no estándar cumple needsRehash, y
  // regenerarlo con los parámetros de hoy lo debilitaría.
  const parsedHash =
    row && typeof row.password_hash === 'string' ? parsePasswordHash(row.password_hash) : null;
  if (
    row &&
    typeof row.password_hash === 'string' &&
    parsedHash &&
    parsedHash.iterations <= PBKDF2_ITERATIONS &&
    needsRehash(row.password_hash)
  ) {
    try {
      const upgraded = await hashPassword(input.password);
      await c.env.DB.prepare(
        'UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?',
      )
        .bind(upgraded, user.id, row.password_hash)
        .run();
    } catch (err) {
      console.error('[auth] rehash PBKDF2 falló:', safeErrorName(err));
    }
  }

  const priorToken = readSessionCookie(c);
  const session = await createSession(c.env.DB, user.id);
  // Rotación anti-fijación: la sesión que trajera la cookie muere aquí;
  // solo vive el token recién creado (otros dispositivos no se tocan).
  // Best-effort: si el borrado falla no se tumba un login ya verificado
  // (la cookie nueva sobrescribe la vieja en el navegador), pero el
  // fallo se registra: en silencio, una sesión previa que sobrevive
  // hasta su expiración sería invisible en los logs.
  if (priorToken && priorToken !== session.token) {
    await deleteSession(c.env.DB, priorToken).catch((err: unknown) => {
      console.error('[auth] login: revocar sesión previa falló:', safeErrorName(err));
    });
  }
  setSessionCookie(c, session.token);
  // Solo se limpia la cubeta IP+email; la de IP sola queda como freno
  // contra stuffing aunque este login haya sido legítimo.
  await resetRateLimit(c.env.DB, rateKey);
  await audit(c.env.DB, {
    tenantId: user.tenantId,
    userId: user.id,
    action: 'auth.login_success',
    entityType: 'user',
    entityId: user.id,
    ip,
  });
  return c.json({ user });
});

authRouter.post('/logout', async (c) => {
  c.header('Cache-Control', 'no-store');
  const ip = clientIp(c.req.raw);
  // Rate limit por IP antes de tocar sesiones/auditoría: martillar
  // /logout sin autenticar no debe costar SELECT+DELETE+INSERT por golpe.
  // Sin auditoría al limitar (auditar sería otro INSERT por golpe; la
  // cubeta ya queda registrada en rate_limits con la clave hasheada).
  const rate = await checkRateLimit(c.env.DB, `logout:${ip}`, LOGOUT_LIMIT, LOGOUT_WINDOW_SECONDS);
  if (!rate.allowed) {
    // La cookie se limpia igual: el límite acota el trabajo en DB, no
    // deja a nadie con la sesión puesta en su navegador.
    clearSessionCookie(c);
    c.header('Retry-After', String(rate.retryAfterSeconds));
    return jsonError(c, tooManyRequests());
  }
  const token = readSessionCookie(c);
  // Con env: si es sesión demo fuera de demo, getSessionUser la revoca y
  // audita auth.demo_session_revoked (T2); el deleteSession de abajo
  // sigue garantizando el borrado en cualquier caso.
  // Resolver la sesión solo aporta la identidad para auditar (y la
  // revocación demo T2); la revocación la confirma deleteSession. Si
  // resolver falla pero el borrado confirma, la sesión murió igual:
  // responder 500 sería una falsa alarma (antes se respondía 500
  // aunque la fila ya estuviera borrada). El 500 genérico queda solo
  // para cuando el borrado mismo falla: ahí la revocación en servidor
  // no quedó confirmada y un ok:true sería fingirla. La cookie se
  // limpia siempre (nadie atrapado con sesión puesta, como en el 429).
  let user: Awaited<ReturnType<typeof getSessionUser>> = null;
  let revocationFailed = false;
  try {
    user = await getSessionUser(c.env.DB, token, c.env);
  } catch (err) {
    console.error('[auth] logout: resolver sesión falló:', safeErrorName(err));
  }
  try {
    await deleteSession(c.env.DB, token);
  } catch (err) {
    revocationFailed = true;
    console.error('[auth] logout: borrar sesión falló:', safeErrorName(err));
  }
  clearSessionCookie(c);
  if (revocationFailed) {
    return jsonError(c, new Error('logout: revocación no confirmada'));
  }
  if (user) {
    await audit(c.env.DB, {
      tenantId: user.tenantId,
      userId: user.id,
      action: 'auth.logout',
      entityType: 'user',
      entityId: user.id,
      ip,
    });
  }
  return c.json({ ok: true });
});

authRouter.get('/me', requireAuth, async (c) => {
  c.header('Cache-Control', 'no-store');
  const user = c.get('user');
  // Estado MFA honesto para «Mi cuenta»: available=false siempre hasta
  // que exista el flujo completo (ver cabecera); enabled refleja la
  // fila real (si estuviera activo, requireAuth ya habría revocado la
  // sesión fail-closed, así que en la práctica llega false).
  const row = await c.env.DB.prepare('SELECT mfa_enabled FROM users WHERE id = ?')
    .bind(user.id)
    .first<UserRow>();
  return c.json({
    user,
    security: {
      mfaEnabled: isMfaEnabled(row),
      mfaAvailable: false,
      idleTimeoutSeconds: SESSION_IDLE_SECONDS,
      sessionTtlSeconds: SESSION_TTL_SECONDS,
    },
  });
});

// ---------- Cuenta propia: contraseña y sesiones ----------

const CHANGE_PASSWORD_LIMIT = 5;
const CHANGE_PASSWORD_WINDOW_SECONDS = 15 * 60;
const REVOKE_SESSIONS_LIMIT = 30;
const REVOKE_SESSIONS_WINDOW_SECONDS = 15 * 60;

/** Mismo criterio de Content-Type JSON exacto que el login. */
function hasJsonContentType(c: { req: { header(name: string): string | undefined } }): boolean {
  const mediaType = (c.req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
  return /^application\/([a-z0-9!#$&^_.+-]+\+)?json$/.test(mediaType);
}

/**
 * Cambio de contraseña propio: exige la actual, aplica la política de
 * creación (MIN..MAX), actualiza con CAS sobre el hash viejo, rota la
 * sesión actual (token nuevo) y revoca TODAS las demás sesiones de la
 * cuenta. Cuentas demo del seed: prohibido (credenciales compartidas
 * conocidas; cambiarlas desde el panel rompería el acceso demo y no
 * aporta seguridad real: el candado demo sigue mandando).
 */
authRouter.post('/change-password', requireAuth, async (c) => {
  c.header('Cache-Control', 'no-store');
  const user = c.get('user');
  if (isDemoAccountEmail(user.email)) {
    return jsonError(
      c,
      forbidden(
        'Las cuentas demo usan credenciales compartidas del seed y su contraseña no se cambia desde el panel.',
        'demo_password_readonly',
      ),
    );
  }
  if (!hasJsonContentType(c)) {
    return jsonError(c, badRequest('Contraseña actual y nueva son obligatorias'));
  }
  const body = await readJsonBody(c.req.raw);
  const record =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  const currentPassword = record?.currentPassword;
  const newPassword = record?.newPassword;
  if (
    typeof currentPassword !== 'string' ||
    currentPassword.length === 0 ||
    currentPassword.length > MAX_PASSWORD_LENGTH ||
    typeof newPassword !== 'string' ||
    newPassword.length < MIN_PASSWORD_LENGTH ||
    newPassword.length > MAX_PASSWORD_LENGTH
  ) {
    return jsonError(
      c,
      badRequest(
        `La contraseña nueva debe tener entre ${MIN_PASSWORD_LENGTH} y ${MAX_PASSWORD_LENGTH} caracteres.`,
        'password_policy',
      ),
    );
  }
  if (newPassword === currentPassword) {
    return jsonError(
      c,
      badRequest('La contraseña nueva debe ser distinta de la actual.', 'password_reused'),
    );
  }
  const ip = clientIp(c.req.raw);
  const rateKey = `change-password:${user.id}:${ip}`;
  const rate = await checkRateLimit(
    c.env.DB,
    rateKey,
    CHANGE_PASSWORD_LIMIT,
    CHANGE_PASSWORD_WINDOW_SECONDS,
  );
  if (!rate.allowed) {
    c.header('Retry-After', String(rate.retryAfterSeconds));
    return jsonError(c, tooManyRequests());
  }
  const row = await c.env.DB.prepare(
    'SELECT password_hash, mfa_enabled FROM users WHERE id = ?',
  )
    .bind(user.id)
    .first<UserRow>();
  if (!row || typeof row.password_hash !== 'string') {
    return jsonError(c, unauthorized());
  }
  if (isMfaEnabled(row)) {
    return jsonError(
      c,
      forbidden(
        'Esta cuenta tiene la verificación en dos pasos (MFA) activada, pero MFA aún no está disponible en la plataforma. Contacta al administrador.',
        'mfa_not_available',
      ),
    );
  }
  const currentOk = await verifyPassword(currentPassword, row.password_hash);
  if (!currentOk) {
    await audit(c.env.DB, {
      tenantId: user.tenantId,
      userId: user.id,
      action: 'auth.account_update_failed',
      entityType: 'user',
      entityId: user.id,
      ip,
    });
    return jsonError(
      c,
      new ApiError(401, 'La contraseña actual no es correcta.', 'current_password_invalid'),
    );
  }
  const upgraded = await hashPassword(newPassword);
  // CAS sobre el hash verificado: un cambio concurrente no se pisa.
  const updated = await c.env.DB.prepare(
    'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ? AND password_hash = ?',
  )
    .bind(upgraded, nowIso(), user.id, row.password_hash)
    .run();
  if ((updated.meta?.changes ?? 0) === 0) {
    return jsonError(
      c,
      new ApiError(
        409,
        'La contraseña cambió en otra sesión mientras hacías esto. Vuelve a intentarlo.',
        'password_changed_concurrently',
      ),
    );
  }
  // Rotación + revocación del resto. La contraseña YA cambió: si esto
  // falla no se finge éxito total; se deja la cookie nueva si se creó
  // y se responde 500 honesto para que la persona revoque a mano desde
  // «Mi cuenta» (la ruta de revocación sigue disponible).
  const priorToken = readSessionCookie(c);
  let otherSessionsRevoked = 0;
  try {
    const session = await createSession(c.env.DB, user.id);
    const revoked = await revokeOtherUserSessions(c.env.DB, user.id, session.token);
    // revoked incluye la sesión anterior de este navegador.
    otherSessionsRevoked = Math.max(0, revoked - (priorToken ? 1 : 0));
    setSessionCookie(c, session.token);
  } catch (err) {
    console.error('[auth] cambio de contraseña: rotar/revocar sesiones falló:', safeErrorName(err));
    await audit(c.env.DB, {
      tenantId: user.tenantId,
      userId: user.id,
      action: 'auth.account_updated',
      entityType: 'user',
      entityId: user.id,
      metadata: { sessions_revoked: false },
      ip,
    });
    return jsonError(
      c,
      new ApiError(
        500,
        'La contraseña sí cambió, pero no se pudieron revocar las demás sesiones. Ciérralas desde Mi cuenta.',
        'password_changed_sessions_not_revoked',
      ),
    );
  }
  await resetRateLimit(c.env.DB, rateKey);
  // Acción sin palabras de credencial: audit() sanea a
  // 'accion_desconocida' cualquier acción con password/credential/clave.
  await audit(c.env.DB, {
    tenantId: user.tenantId,
    userId: user.id,
    action: 'auth.account_updated',
    entityType: 'user',
    entityId: user.id,
    metadata: { other_sessions_revoked: otherSessionsRevoked },
    ip,
  });
  return c.json({ ok: true, otherSessionsRevoked });
});

/** Sesiones propias vivas + estado MFA honesto (sin simular MFA). */
authRouter.get('/sessions', requireAuth, async (c) => {
  c.header('Cache-Control', 'no-store');
  const user = c.get('user');
  const [sessions, row] = await Promise.all([
    listUserSessions(c.env.DB, user.id, readSessionCookie(c)),
    c.env.DB.prepare('SELECT mfa_enabled FROM users WHERE id = ?')
      .bind(user.id)
      .first<UserRow>(),
  ]);
  return c.json({
    sessions,
    idleTimeoutSeconds: SESSION_IDLE_SECONDS,
    sessionTtlSeconds: SESSION_TTL_SECONDS,
    mfa: { enabled: isMfaEnabled(row), available: false },
  });
});

async function revokeRateLimited(c: Context<AppEnv>): Promise<boolean> {
  const rate = await checkRateLimit(
    c.env.DB,
    `revoke-sessions:${c.get('user').id}:${clientIp(c.req.raw)}`,
    REVOKE_SESSIONS_LIMIT,
    REVOKE_SESSIONS_WINDOW_SECONDS,
  );
  if (!rate.allowed) c.header('Retry-After', String(rate.retryAfterSeconds));
  return rate.allowed;
}

/** Cierra todas las sesiones propias excepto la de este navegador. */
authRouter.post('/sessions/revoke-others', requireAuth, async (c) => {
  c.header('Cache-Control', 'no-store');
  const user = c.get('user');
  if (!(await revokeRateLimited(c))) return jsonError(c, tooManyRequests());
  const revoked = await revokeOtherUserSessions(c.env.DB, user.id, readSessionCookie(c));
  await audit(c.env.DB, {
    tenantId: user.tenantId,
    userId: user.id,
    action: 'auth.sessions_revoked_others',
    entityType: 'user',
    entityId: user.id,
    metadata: { revoked },
    ip: clientIp(c.req.raw),
  });
  return c.json({ ok: true, revoked });
});

/** Cierra una sesión propia por id (la actual = logout con cookie limpia). */
authRouter.delete('/sessions/:id', requireAuth, async (c) => {
  c.header('Cache-Control', 'no-store');
  const user = c.get('user');
  if (!(await revokeRateLimited(c))) return jsonError(c, tooManyRequests());
  const sessionId = c.req.param('id');
  const own = await listUserSessions(c.env.DB, user.id, readSessionCookie(c));
  const target = own.find((s) => s.id === sessionId);
  if (!target) return jsonError(c, notFound('Sesión no encontrada.', 'session_not_found'));
  const deleted = await revokeUserSessionById(c.env.DB, user.id, sessionId);
  if (!deleted) return jsonError(c, notFound('Sesión no encontrada.', 'session_not_found'));
  if (target.current) clearSessionCookie(c);
  await audit(c.env.DB, {
    tenantId: user.tenantId,
    userId: user.id,
    action: 'auth.session_revoked',
    entityType: 'user',
    entityId: user.id,
    metadata: { current: target.current },
    ip: clientIp(c.req.raw),
  });
  return c.json({ ok: true, current: target.current });
});

/**
 * Picker de consultorios para superadmin (sin tenant propio): solo
 * identidad mínima del tenant. Cualquier otro rol recibe 403: la lista
 * de consultorios de la plataforma no es asunto de un tenant.
 */
authRouter.get('/tenants', requireAuth, async (c) => {
  c.header('Cache-Control', 'no-store');
  if (c.get('user').role !== 'superadmin') return jsonError(c, forbidden());
  const result = await c.env.DB.prepare(
    'SELECT id, slug, name, status, is_demo FROM tenants ORDER BY name LIMIT 201',
  ).all<Record<string, unknown>>();
  const rows = result.results ?? [];
  return c.json({
    tenants: rows.slice(0, 200).map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      status: r.status,
      isDemo: r.is_demo === 1 || r.is_demo === true,
    })),
    truncated: rows.length > 200,
  });
});

// Setup único del primer superadmin real (worker/routes/admin-setup.ts):
// inerte sin secreto ADMIN_SETUP_TOKEN utilizable o si ya existe un
// usuario real no-demo. Va bajo /api/auth para heredar requireSameOrigin
// del entry y el gate de hostname de app.; el token solo viaja por
// header o campo POST, nunca por URL.
authRouter.post('/invitations', ...createUserInvitation);
authRouter.get('/invite', userInvitePage);
authRouter.post('/invite/accept', acceptUserInvitation);
authRouter.get('/setup-admin', adminSetupPage);
authRouter.post('/setup-admin', adminSetupSubmit);
