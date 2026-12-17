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
 * MFA TOTP operativo y OPCIONAL por cuenta (worker/auth/mfa.ts +
 * totp.ts): enrolamiento autenticado con contraseña (POST /mfa/setup),
 * confirmación con código (POST /mfa/confirm), desactivación con
 * contraseña+código (POST /mfa/disable) y login paso 2 con challenge
 * firmado (POST /login -> {mfaRequired, challenge}; POST /login/mfa).
 * El secreto se guarda CIFRADO en users.mfa_secret (AES-GCM con
 * TOKEN_ENCRYPTION_KEY); sin clave fuerte no se enrola nada. Activar o
 * desactivar rota la sesión actual y revoca todas las demás.
 * MFA NO es obligatorio para las cuentas actuales (required=false en
 * el reporte de /me y /sessions): quien no lo enrola entra como siempre
 * y nadie queda bloqueado por desplegar esto. MFA_ENROLLMENT_ENABLED=
 * 'false' apaga enrolamientos nuevos sin tocar el MFA ya activado.
 * Fail-closed: mfa_enabled inválido, o activado sin secreto descifrable,
 * responde 403 mfa_not_available tras validar la contraseña; jamás se
 * deja pasar solo con contraseña a una cuenta con MFA. Aún sin códigos
 * de recuperación: perder el autenticador exige reseteo por administración.
 */
import { Hono, type Context } from 'hono';
import { isDemoAccessBlocked, isDemoAccountEmail } from '../auth/demo-guard';
import {
  createMfaChallenge,
  decryptTotpSecret,
  encryptTotpSecret,
  isMfaEncryptionConfigured,
  isMfaEnrollmentEnabled,
  MFA_CHALLENGE_TTL_SECONDS,
  mfaFingerprint,
  mfaReport,
  mfaState,
  normalizeTotpCode,
  verifyMfaChallenge,
} from '../auth/mfa';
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
import { generateTotpSecret, totpUri, verifyTotp } from '../auth/totp';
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
 * MFA: mfaState (worker/auth/mfa.ts) clasifica mfa_enabled en
 * off/on/invalid sin coerciones: 'on' exige paso 2 TOTP, 'invalid'
 * bloquea fail-closed y 'off' entra solo con contraseña (cuentas
 * actuales: MFA opcional, nunca obligatorio por despliegue).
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

const MFA_LOGIN_LIMIT = 10;
const MFA_LOGIN_USER_LIMIT = 20;
const MFA_WINDOW_SECONDS = 15 * 60;

/**
 * Freno de intentos TOTP de login: por cuenta+IP y por cuenta sola
 * (rotar IP no multiplica los intentos contra un código de 6 dígitos).
 * Devuelve segundos de espera si está limitado, 0 si puede intentar.
 */
async function mfaLoginRetryAfter(
  c: Context<AppEnv>,
  userId: string,
  ip: string,
): Promise<number> {
  const byIp = await checkRateLimit(
    c.env.DB, `mfa-login:${userId}:${ip}`, MFA_LOGIN_LIMIT, MFA_WINDOW_SECONDS,
  );
  if (!byIp.allowed) return byIp.retryAfterSeconds;
  const byUser = await checkRateLimit(
    c.env.DB, `mfa-login-user:${userId}`, MFA_LOGIN_USER_LIMIT, MFA_WINDOW_SECONDS,
  );
  return byUser.allowed ? 0 : byUser.retryAfterSeconds;
}

/**
 * Anti-replay: un código TOTP que ya abrió sesión no vuelve a abrirla
 * dentro de su ventana de validez (±1 paso = hasta ~90 s; la cubeta
 * dura 180 s). La clave va hasheada en rate_limits, el código no se
 * guarda en claro. true = primera vez, puede seguir.
 */
async function consumeTotpLoginCode(
  c: Context<AppEnv>,
  userId: string,
  code: string,
): Promise<boolean> {
  const gate = await checkRateLimit(c.env.DB, `mfa-login-used:${userId}:${code}`, 1, 180);
  return gate.allowed;
}

/** Un challenge paso 2 acertado no se puede reusar para otra sesión. */
async function consumeMfaChallenge(c: Context<AppEnv>, challenge: string): Promise<boolean> {
  const gate = await checkRateLimit(
    c.env.DB,
    `mfa-challenge-used:${await sha256hex(challenge)}`,
    1,
    MFA_CHALLENGE_TTL_SECONDS + 60,
  );
  return gate.allowed;
}

function mfaInvalid(c: Context<AppEnv>): Response {
  return jsonError(
    c,
    new ApiError(401, 'El código de verificación no es correcto. Revisa tu app autenticadora e inténtalo de nuevo.', 'mfa_invalid'),
  );
}

/**
 * Cierre común de login (con o sin MFA): rehash PBKDF2 best-effort si
 * la contraseña viene en esta petición, sesión nueva con rotación
 * anti-fijación, limpieza de la cubeta IP+email y auditoría.
 */
async function finishLogin(
  c: Context<AppEnv>,
  input: {
    user: NonNullable<ReturnType<typeof userRowToAuthUser>>;
    row: UserRow;
    password: string | null;
    ip: string;
    rateKey: string;
    secondFactor: boolean;
  },
): Promise<Response> {
  const { user, row, ip, rateKey } = input;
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
    typeof row.password_hash === 'string' ? parsePasswordHash(row.password_hash) : null;
  if (
    input.password !== null &&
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
    metadata: input.secondFactor ? { second_factor: true } : undefined,
    ip,
  });
  return c.json({ user });
}

authRouter.post('/login', async (c) => {
  c.header('Cache-Control', 'no-store');
  // Media type exacto (application/json o *+json, con parámetros):
  // 'application/jsonx' o 'text/plain; application/json' no pasan.
  const mediaType = (c.req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!/^application\/([a-z0-9!#$&^_.+-]+\+)?json$/.test(mediaType)) {
    return jsonError(c, badRequest('Correo y contraseña son obligatorios'));
  }
  const rawBody = await readJsonBody(c.req.raw);
  const input = parseLoginBody(rawBody);
  if (!input) return jsonError(c, badRequest('Correo y contraseña son obligatorios'));
  // Código TOTP opcional en la misma petición (compatibilidad); el flujo
  // normal de la UI es paso 2 con challenge en POST /login/mfa.
  const rawRecord =
    rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
      ? (rawBody as Record<string, unknown>)
      : null;
  const hasOneShotCode = rawRecord !== null && 'mfaCode' in rawRecord;
  const oneShotCode = hasOneShotCode ? normalizeTotpCode(rawRecord.mfaCode) : null;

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
  // mfa_secret solo se carga después, y únicamente si MFA está activo;
  // full_name y timestamps jamás se cargan en el login.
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

  // MFA opcional por cuenta: 'off' (cuentas actuales) entra solo con
  // contraseña; 'on' exige paso 2; 'invalid' o activado sin secreto
  // descifrable falla cerrado (403) sin crear sesión. La contraseña ya
  // se validó: no se revela nada a quien no la sabe.
  const state = mfaState(row);
  if (state !== 'off') {
    const secretRow =
      state === 'on'
        ? await c.env.DB.prepare('SELECT mfa_secret FROM users WHERE id = ?')
            .bind(user.id)
            .first<UserRow>()
        : null;
    const secret = secretRow ? await decryptTotpSecret(c.env, secretRow.mfa_secret) : null;
    if (state === 'invalid' || !secret || typeof secretRow?.mfa_secret !== 'string') {
      await audit(c.env.DB, {
        tenantId: user.tenantId,
        userId: user.id,
        action: 'auth.login_mfa_not_available',
        entityType: 'user',
        entityId: user.id,
        metadata: {
          reason:
            state === 'invalid'
              ? 'invalid_state'
              : !isMfaEncryptionConfigured(c.env)
                ? 'encryption_unavailable'
                : 'missing_or_unreadable_secret',
        },
        ip,
      });
      return jsonError(
        c,
        forbidden(
          'Esta cuenta tiene la verificación en dos pasos (MFA) activada, pero no se pudo verificar en este momento. Contacta al administrador.',
          'mfa_not_available',
        ),
      );
    }
    if (hasOneShotCode) {
      const retryAfter = oneShotCode ? await mfaLoginRetryAfter(c, user.id, ip) : 0;
      if (retryAfter > 0) {
        c.header('Retry-After', String(retryAfter));
        return jsonError(c, tooManyRequests());
      }
      if (!oneShotCode || !(await verifyTotp(secret, oneShotCode)) || !(await consumeTotpLoginCode(c, user.id, oneShotCode))) {
        await audit(c.env.DB, {
          tenantId: user.tenantId,
          userId: user.id,
          action: 'auth.login_mfa_failed',
          entityType: 'user',
          entityId: user.id,
          ip,
        });
        return mfaInvalid(c);
      }
      return finishLogin(c, {
        user, row: row as UserRow, password: input.password, ip, rateKey, secondFactor: true,
      });
    }
    // Paso 2: challenge firmado efímero, sin sesión ni cookie todavía.
    const challenge = await createMfaChallenge(c.env, {
      userId: user.id,
      passwordHash: String(row?.password_hash ?? ''),
      mfaSecretCiphertext: secretRow.mfa_secret,
    });
    await audit(c.env.DB, {
      tenantId: user.tenantId,
      userId: user.id,
      action: 'auth.login_mfa_challenge',
      entityType: 'user',
      entityId: user.id,
      ip,
    });
    return c.json({
      mfaRequired: true,
      challenge,
      expiresInSeconds: MFA_CHALLENGE_TTL_SECONDS,
    });
  }

  return finishLogin(c, {
    user, row: row as UserRow, password: input.password, ip, rateKey, secondFactor: false,
  });
});

/**
 * Login paso 2: challenge firmado (emitido tras la contraseña) + código
 * TOTP. El challenge se liga a la huella del password_hash y del
 * ciphertext MFA vigentes: cambiar contraseña o desactivar/reenrolar
 * MFA lo invalida. Al acertar se consume challenge y código (anti-replay).
 */
authRouter.post('/login/mfa', async (c) => {
  c.header('Cache-Control', 'no-store');
  const mediaType = (c.req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!/^application\/([a-z0-9!#$&^_.+-]+\+)?json$/.test(mediaType)) {
    return jsonError(c, badRequest('Código de verificación obligatorio'));
  }
  const body = await readJsonBody(c.req.raw);
  const record =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  const challenge = typeof record?.challenge === 'string' ? record.challenge : null;
  const code = normalizeTotpCode(record?.code ?? record?.mfaCode);
  const payload = challenge ? await verifyMfaChallenge(c.env, challenge) : null;
  if (!challenge || !payload) {
    return jsonError(
      c,
      new ApiError(
        401,
        'La verificación venció o no es válida. Inicia sesión de nuevo.',
        'mfa_challenge_invalid',
      ),
    );
  }
  const ip = clientIp(c.req.raw);
  const retryAfter = await mfaLoginRetryAfter(c, payload.sub, ip);
  if (retryAfter > 0) {
    c.header('Retry-After', String(retryAfter));
    return jsonError(c, tooManyRequests());
  }
  const row = await c.env.DB.prepare(
    `SELECT id, tenant_id, email, password_hash, role, is_active, mfa_enabled, mfa_secret
       FROM users WHERE id = ?`,
  )
    .bind(payload.sub)
    .first<UserRow>();
  const user = row && !isInactive(row) ? userRowToAuthUser(row) : null;
  const secret =
    row && mfaState(row) === 'on' ? await decryptTotpSecret(c.env, row.mfa_secret) : null;
  const boundToCurrentState =
    row !== null &&
    typeof row.password_hash === 'string' &&
    typeof row.mfa_secret === 'string' &&
    (await mfaFingerprint(row.password_hash)) === payload.ph &&
    (await mfaFingerprint(row.mfa_secret)) === payload.mh;
  if (
    !user ||
    !secret ||
    !boundToCurrentState ||
    isDemoAccessBlocked(c.env, user.email)
  ) {
    await audit(c.env.DB, {
      tenantId: user?.tenantId ?? null,
      userId: payload.sub,
      action: 'auth.login_mfa_failed',
      entityType: 'user',
      entityId: payload.sub,
      metadata: { reason: 'challenge_state_changed' },
      ip,
    });
    return jsonError(
      c,
      new ApiError(
        401,
        'La verificación venció o no es válida. Inicia sesión de nuevo.',
        'mfa_challenge_invalid',
      ),
    );
  }
  if (
    !code ||
    !(await verifyTotp(secret, code)) ||
    !(await consumeMfaChallenge(c, challenge)) ||
    !(await consumeTotpLoginCode(c, user.id, code))
  ) {
    await audit(c.env.DB, {
      tenantId: user.tenantId,
      userId: user.id,
      action: 'auth.login_mfa_failed',
      entityType: 'user',
      entityId: user.id,
      ip,
    });
    return mfaInvalid(c);
  }
  return finishLogin(c, {
    user,
    row: row as UserRow,
    password: null,
    ip,
    rateKey: `login:${ip}:${user.email.toLowerCase()}`,
    secondFactor: true,
  });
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
  // Reporte MFA honesto para «Mi cuenta»: capacidad, estado propio y
  // política (required=false: opcional, nadie bloqueado por despliegue).
  const row = await c.env.DB.prepare(
    'SELECT mfa_enabled, mfa_secret IS NOT NULL AS mfa_secret_present FROM users WHERE id = ?',
  )
    .bind(user.id)
    .first<UserRow>();
  const report = mfaReport(c.env, row);
  return c.json({
    user,
    security: {
      mfaEnabled: report.enabled,
      mfaAvailable: report.available,
      mfaRequired: report.required,
      mfaEnrollmentEnabled: report.enrollmentEnabled,
      mfaPendingEnrollment: report.pendingEnrollment,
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
  const row = await c.env.DB.prepare('SELECT password_hash FROM users WHERE id = ?')
    .bind(user.id)
    .first<UserRow>();
  if (!row || typeof row.password_hash !== 'string') {
    return jsonError(c, unauthorized());
  }
  // Con MFA activado también se puede cambiar la contraseña: la sesión
  // ya pasó el paso 2 (o rotó al enrolar) y aquí se exige la actual;
  // al cambiarla se revocan las demás sesiones como siempre.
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


// ---------- MFA TOTP propio (opcional por cuenta) ----------

const MFA_ACTION_LIMIT = 5;
const MFA_ACTION_WINDOW_SECONDS = 15 * 60;

type MfaActionRecord = Record<string, unknown>;

/** Cuerpo JSON de una acción MFA; null si no es JSON válido. */
async function readMfaActionBody(c: Context<AppEnv>): Promise<MfaActionRecord | null> {
  if (!hasJsonContentType(c)) return null;
  const body = await readJsonBody(c.req.raw);
  return body && typeof body === 'object' && !Array.isArray(body)
    ? (body as MfaActionRecord)
    : null;
}

/** Contraseña de confirmación (password o currentPassword), acotada. */
function mfaActionPassword(record: MfaActionRecord | null): string | null {
  const value = record?.currentPassword ?? record?.password;
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_PASSWORD_LENGTH
    ? value
    : null;
}

async function mfaActionRateLimited(
  c: Context<AppEnv>,
  action: string,
): Promise<boolean> {
  const rate = await checkRateLimit(
    c.env.DB,
    `mfa-${action}:${c.get('user').id}:${clientIp(c.req.raw)}`,
    MFA_ACTION_LIMIT,
    MFA_ACTION_WINDOW_SECONDS,
  );
  if (!rate.allowed) c.header('Retry-After', String(rate.retryAfterSeconds));
  return !rate.allowed;
}

async function loadOwnMfaRow(c: Context<AppEnv>): Promise<UserRow | null> {
  return c.env.DB.prepare(
    'SELECT password_hash, mfa_enabled, mfa_secret FROM users WHERE id = ?',
  )
    .bind(c.get('user').id)
    .first<UserRow>();
}

async function auditMfaFailure(
  c: Context<AppEnv>,
  reason: 'password' | 'code' | 'state',
): Promise<void> {
  const user = c.get('user');
  await audit(c.env.DB, {
    tenantId: user.tenantId,
    userId: user.id,
    action: 'auth.mfa_action_failed',
    entityType: 'user',
    entityId: user.id,
    metadata: { reason },
    ip: clientIp(c.req.raw),
  });
}

/**
 * Tras activar/desactivar MFA: sesión nueva para este navegador y
 * revocación de TODAS las demás. Lanza si no se confirma; el caller
 * responde 500 honesto (el cambio MFA ya quedó aplicado).
 */
async function rotateSessionsAfterMfaChange(c: Context<AppEnv>): Promise<number> {
  const user = c.get('user');
  const priorToken = readSessionCookie(c);
  const session = await createSession(c.env.DB, user.id);
  const revoked = await revokeOtherUserSessions(c.env.DB, user.id, session.token);
  setSessionCookie(c, session.token);
  return Math.max(0, revoked - (priorToken ? 1 : 0));
}

function demoMfaBlocked(c: Context<AppEnv>): Response | null {
  if (!isDemoAccountEmail(c.get('user').email)) return null;
  return jsonError(
    c,
    forbidden(
      'Las cuentas demo usan credenciales compartidas del seed y no enrolan MFA desde el panel.',
      'demo_mfa_readonly',
    ),
  );
}

/** Estado MFA propio (mismo reporte que /me y /sessions). */
authRouter.get('/mfa', requireAuth, async (c) => {
  c.header('Cache-Control', 'no-store');
  const row = await c.env.DB.prepare(
    'SELECT mfa_enabled, mfa_secret IS NOT NULL AS mfa_secret_present FROM users WHERE id = ?',
  )
    .bind(c.get('user').id)
    .first<UserRow>();
  return c.json({ mfa: mfaReport(c.env, row) });
});

/**
 * Inicio de enrolamiento: exige contraseña actual, genera secreto nuevo
 * y lo guarda CIFRADO como pendiente (mfa_enabled sigue 0: todavía no
 * pide código al entrar). El secreto en claro se devuelve UNA vez para
 * cargarlo en la app autenticadora; reintentar setup genera otro y el
 * anterior deja de servir.
 */
authRouter.post('/mfa/setup', requireAuth, async (c) => {
  c.header('Cache-Control', 'no-store');
  const demo = demoMfaBlocked(c);
  if (demo) return demo;
  if (!isMfaEnrollmentEnabled(c.env)) {
    return jsonError(
      c,
      forbidden('El enrolamiento MFA está desactivado por administración.', 'mfa_enrollment_disabled'),
    );
  }
  if (!isMfaEncryptionConfigured(c.env)) {
    return jsonError(
      c,
      new ApiError(
        503,
        'MFA no está configurado en el servidor (falta la clave de cifrado). Contacta al administrador.',
        'mfa_not_configured',
      ),
    );
  }
  const password = mfaActionPassword(await readMfaActionBody(c));
  if (!password) return jsonError(c, badRequest('Contraseña obligatoria'));
  if (await mfaActionRateLimited(c, 'setup')) return jsonError(c, tooManyRequests());
  const user = c.get('user');
  const row = await loadOwnMfaRow(c);
  if (!row || typeof row.password_hash !== 'string') return jsonError(c, unauthorized());
  const state = mfaState(row);
  if (state === 'on') {
    return jsonError(
      c,
      new ApiError(409, 'Tu cuenta ya tiene MFA activado. Desactívalo antes de enrolar otro autenticador.', 'mfa_already_enabled'),
    );
  }
  if (state === 'invalid') {
    await auditMfaFailure(c, 'state');
    return jsonError(
      c,
      forbidden('El estado MFA de tu cuenta no es válido. Contacta al administrador.', 'mfa_not_available'),
    );
  }
  if (!(await verifyPassword(password, row.password_hash))) {
    await auditMfaFailure(c, 'password');
    return jsonError(
      c,
      new ApiError(401, 'La contraseña actual no es correcta.', 'current_password_invalid'),
    );
  }
  const secret = generateTotpSecret();
  const encrypted = await encryptTotpSecret(c.env, secret);
  const previousSecret = typeof row.mfa_secret === 'string' ? row.mfa_secret : null;
  // CAS sobre hash y secreto previo: un cambio concurrente no se pisa.
  const updated = await c.env.DB.prepare(
    `UPDATE users SET mfa_secret = ?, mfa_enabled = 0, updated_at = ?
      WHERE id = ? AND password_hash = ? AND mfa_secret IS ?`,
  )
    .bind(encrypted, nowIso(), user.id, row.password_hash, previousSecret)
    .run();
  if ((updated.meta?.changes ?? 0) === 0) {
    return jsonError(
      c,
      new ApiError(409, 'Tu cuenta cambió en otra sesión mientras hacías esto. Vuelve a intentarlo.', 'mfa_changed_concurrently'),
    );
  }
  await audit(c.env.DB, {
    tenantId: user.tenantId,
    userId: user.id,
    action: 'auth.mfa_setup_started',
    entityType: 'user',
    entityId: user.id,
    ip: clientIp(c.req.raw),
  });
  return c.json({
    ok: true,
    enabled: false,
    pendingEnrollment: true,
    secret,
    otpauthUri: totpUri(secret, user.email, 'Recepción Médica'),
    issuer: 'Recepción Médica',
    account: user.email,
    digits: 6,
    periodSeconds: 30,
  });
});

/**
 * Confirmación de enrolamiento: contraseña + código del autenticador.
 * Recién aquí mfa_enabled pasa a 1; se rota la sesión actual y se
 * revocan todas las demás (nadie sigue dentro solo con la sesión vieja).
 */
authRouter.post('/mfa/confirm', requireAuth, async (c) => {
  c.header('Cache-Control', 'no-store');
  const demo = demoMfaBlocked(c);
  if (demo) return demo;
  if (!isMfaEnrollmentEnabled(c.env)) {
    return jsonError(
      c,
      forbidden('El enrolamiento MFA está desactivado por administración.', 'mfa_enrollment_disabled'),
    );
  }
  const record = await readMfaActionBody(c);
  const password = mfaActionPassword(record);
  const code = normalizeTotpCode(record?.code ?? record?.mfaCode);
  if (!password || !code) {
    return jsonError(c, badRequest('Contraseña y código de 6 dígitos son obligatorios'));
  }
  if (await mfaActionRateLimited(c, 'confirm')) return jsonError(c, tooManyRequests());
  const user = c.get('user');
  const row = await loadOwnMfaRow(c);
  if (!row || typeof row.password_hash !== 'string') return jsonError(c, unauthorized());
  if (mfaState(row) !== 'off' || typeof row.mfa_secret !== 'string' || !row.mfa_secret) {
    await auditMfaFailure(c, 'state');
    return jsonError(
      c,
      new ApiError(409, 'No hay un enrolamiento MFA pendiente de confirmar. Inicia el enrolamiento de nuevo.', 'mfa_enrollment_not_pending'),
    );
  }
  if (!(await verifyPassword(password, row.password_hash))) {
    await auditMfaFailure(c, 'password');
    return jsonError(
      c,
      new ApiError(401, 'La contraseña actual no es correcta.', 'current_password_invalid'),
    );
  }
  const secret = await decryptTotpSecret(c.env, row.mfa_secret);
  if (!secret || !(await verifyTotp(secret, code))) {
    await auditMfaFailure(c, 'code');
    return mfaInvalid(c);
  }
  const updated = await c.env.DB.prepare(
    `UPDATE users SET mfa_enabled = 1, updated_at = ?
      WHERE id = ? AND password_hash = ? AND mfa_secret = ?`,
  )
    .bind(nowIso(), user.id, row.password_hash, row.mfa_secret)
    .run();
  if ((updated.meta?.changes ?? 0) === 0) {
    return jsonError(
      c,
      new ApiError(409, 'Tu cuenta cambió en otra sesión mientras hacías esto. Vuelve a intentarlo.', 'mfa_changed_concurrently'),
    );
  }
  let otherSessionsRevoked = 0;
  try {
    otherSessionsRevoked = await rotateSessionsAfterMfaChange(c);
  } catch (err) {
    console.error('[auth] activar MFA: rotar/revocar sesiones falló:', safeErrorName(err));
    await audit(c.env.DB, {
      tenantId: user.tenantId,
      userId: user.id,
      action: 'auth.mfa_enabled',
      entityType: 'user',
      entityId: user.id,
      metadata: { revoked: 0, complete: false },
      ip: clientIp(c.req.raw),
    });
    return jsonError(
      c,
      new ApiError(
        500,
        'MFA sí quedó activado, pero no se pudieron revocar las demás sesiones. Ciérralas desde Mi cuenta.',
        'mfa_sessions_not_revoked',
      ),
    );
  }
  await audit(c.env.DB, {
    tenantId: user.tenantId,
    userId: user.id,
    action: 'auth.mfa_enabled',
    entityType: 'user',
    entityId: user.id,
    metadata: { revoked: otherSessionsRevoked },
    ip: clientIp(c.req.raw),
  });
  return c.json({ ok: true, enabled: true, otherSessionsRevoked });
});

/**
 * Desactivación: contraseña + código vigente. Borra el secreto, rota la
 * sesión actual y revoca todas las demás. Siempre disponible aunque el
 * enrolamiento esté apagado por flag (salir de MFA no se bloquea).
 */
authRouter.post('/mfa/disable', requireAuth, async (c) => {
  c.header('Cache-Control', 'no-store');
  const demo = demoMfaBlocked(c);
  if (demo) return demo;
  const record = await readMfaActionBody(c);
  const password = mfaActionPassword(record);
  const code = normalizeTotpCode(record?.code ?? record?.mfaCode);
  if (!password || !code) {
    return jsonError(c, badRequest('Contraseña y código de 6 dígitos son obligatorios'));
  }
  if (await mfaActionRateLimited(c, 'disable')) return jsonError(c, tooManyRequests());
  const user = c.get('user');
  const row = await loadOwnMfaRow(c);
  if (!row || typeof row.password_hash !== 'string') return jsonError(c, unauthorized());
  if (mfaState(row) !== 'on' || typeof row.mfa_secret !== 'string' || !row.mfa_secret) {
    await auditMfaFailure(c, 'state');
    return jsonError(
      c,
      new ApiError(409, 'Tu cuenta no tiene MFA activado.', 'mfa_not_enabled'),
    );
  }
  if (!(await verifyPassword(password, row.password_hash))) {
    await auditMfaFailure(c, 'password');
    return jsonError(
      c,
      new ApiError(401, 'La contraseña actual no es correcta.', 'current_password_invalid'),
    );
  }
  const secret = await decryptTotpSecret(c.env, row.mfa_secret);
  if (!secret) {
    await auditMfaFailure(c, 'state');
    return jsonError(
      c,
      forbidden(
        'No se pudo verificar MFA en este momento. Contacta al administrador.',
        'mfa_not_available',
      ),
    );
  }
  if (!(await verifyTotp(secret, code))) {
    await auditMfaFailure(c, 'code');
    return mfaInvalid(c);
  }
  const updated = await c.env.DB.prepare(
    `UPDATE users SET mfa_secret = NULL, mfa_enabled = 0, updated_at = ?
      WHERE id = ? AND password_hash = ? AND mfa_secret = ?`,
  )
    .bind(nowIso(), user.id, row.password_hash, row.mfa_secret)
    .run();
  if ((updated.meta?.changes ?? 0) === 0) {
    return jsonError(
      c,
      new ApiError(409, 'Tu cuenta cambió en otra sesión mientras hacías esto. Vuelve a intentarlo.', 'mfa_changed_concurrently'),
    );
  }
  let otherSessionsRevoked = 0;
  try {
    otherSessionsRevoked = await rotateSessionsAfterMfaChange(c);
  } catch (err) {
    console.error('[auth] desactivar MFA: rotar/revocar sesiones falló:', safeErrorName(err));
    await audit(c.env.DB, {
      tenantId: user.tenantId,
      userId: user.id,
      action: 'auth.mfa_disabled',
      entityType: 'user',
      entityId: user.id,
      metadata: { revoked: 0, complete: false },
      ip: clientIp(c.req.raw),
    });
    return jsonError(
      c,
      new ApiError(
        500,
        'MFA sí quedó desactivado, pero no se pudieron revocar las demás sesiones. Ciérralas desde Mi cuenta.',
        'mfa_sessions_not_revoked',
      ),
    );
  }
  await audit(c.env.DB, {
    tenantId: user.tenantId,
    userId: user.id,
    action: 'auth.mfa_disabled',
    entityType: 'user',
    entityId: user.id,
    metadata: { revoked: otherSessionsRevoked },
    ip: clientIp(c.req.raw),
  });
  return c.json({ ok: true, enabled: false, otherSessionsRevoked });
});

/** Sesiones propias vivas + reporte MFA (capacidad/estado/política). */
authRouter.get('/sessions', requireAuth, async (c) => {
  c.header('Cache-Control', 'no-store');
  const user = c.get('user');
  const [sessions, row] = await Promise.all([
    listUserSessions(c.env.DB, user.id, readSessionCookie(c)),
    c.env.DB.prepare(
      'SELECT mfa_enabled, mfa_secret IS NOT NULL AS mfa_secret_present FROM users WHERE id = ?',
    )
      .bind(user.id)
      .first<UserRow>(),
  ]);
  return c.json({
    sessions,
    idleTimeoutSeconds: SESSION_IDLE_SECONDS,
    sessionTtlSeconds: SESSION_TTL_SECONDS,
    mfa: mfaReport(c.env, row),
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
