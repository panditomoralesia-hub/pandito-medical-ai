/**
 * Sesiones opacas en D1 (tabla sessions).
 *
 * Diseño:
 * - Token aleatorio de 32 bytes (base64url, 43 chars) solo vive en la cookie.
 * - En DB se guarda SHA-256(token) en sessions.token_hash: si la DB se filtra,
 *   los tokens no son reutilizables.
 * - Cookie HttpOnly + Secure + SameSite=Lax, Path=/, 7 días, con prefijo
 *   __Host- (__Host-pm_session): el navegador solo la acepta sin Domain,
 *   con Secure y Path=/, así un subdominio no puede fijar/sombrear la
 *   cookie de sesión del host principal (cookie tossing/fijación).
 *   (Secure funciona en localhost: los navegadores lo tratan como contexto
 *   seguro; en producción exige HTTPS, que Cloudflare ya da.)
 * - Migración: el nombre legacy pm_session NUNCA se lee. Aceptarlo como
 *   fallback reintroduce cookie tossing/fijación desde un subdominio (o
 *   worker hermano en workers.dev) y resurrección tras logout: una
 *   legacy fijada con Domain= o Path= distinto no muere con el borrado
 *   host-only y volvería a leerse al faltar la __Host-. En el header
 *   Cookie no viajan los atributos, así que no hay forma de distinguir
 *   una legacy legítima de una sombreada: las sesiones previas al
 *   prefijo se fuerzan a re-login. Solo se EMITE __Host-; al
 *   emitir/limpiar se intenta borrar también la legacy host-only
 *   (best-effort: variantes Domain/Path pueden quedar en el navegador,
 *   pero inertes porque jamás se leen).
 * - Expiración absoluta 7 días desde el login (sin sliding renewal en MVP).
 * - Logout borra la fila: revocación inmediata real.
 * - Limpieza oportunista acotada: cada login borra hasta
 *   SESSION_CLEANUP_LIMIT filas expiradas/revocadas (cleanupExpiredSessions),
 *   para que las sesiones muertas nunca presentadas no se acumulen.
 * - Fail-closed ante cambios de cuenta: si el usuario quedó inactivo/
 *   corrupto, si se le activó MFA (mfa_enabled, aún sin flujo TOTP: misma
 *   regla que el login) o si la sesión fue revocada/expira más allá del
 *   TTL, la fila se BORRA al resolverla: reactivar la cuenta o limpiar
 *   revoked_at no revive una cookie vieja.
 * - Guard demo fail-closed (REVIEW-TENANT T2): una sesión de cuenta
 *   demo fuera de un despliegue demo explícito se revoca (se borra la
 *   fila) y se audita, en vez de sobrevivir 7 días tras voltear
 *   APP_ENV/DEMO_MODE. El guard se evalúa SIEMPRE: omitir el env no lo
 *   apaga, se trata como despliegue no-demo (fail-closed), así un
 *   caller sin middleware que olvide pasarlo no deja pasar la sesión
 *   demo en producción; en despliegue demo hay que pasar el env para
 *   que la sesión demo siga viva.
 */
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { audit, bytesToBase64Url, id, nowIso, safeErrorName, sha256hex } from '../lib/db';
import { isRole, type AuthUser } from '../lib/types';
import { isDemoAccessBlocked, type DemoGuardEnv } from './demo-guard';

export const SESSION_COOKIE = '__Host-pm_session';
/** Nombre anterior al prefijo __Host-: solo borrado best-effort, nunca lectura. */
export const LEGACY_SESSION_COOKIE = 'pm_session';
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

export function generateSessionToken(): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function hashSessionToken(token: string): Promise<string> {
  return sha256hex(token);
}

export interface CreatedSession {
  token: string;
  expiresAt: string;
}

/** Filas muertas que cada login limpia como máximo (ver cleanupExpiredSessions). */
export const SESSION_CLEANUP_LIMIT = 100;

/**
 * Limpieza oportunista acotada de sesiones muertas (expiradas o revocadas
 * que nunca se volvieron a presentar: getSessionUser ya borra la suya al
 * resolverla, pero las demás se acumularían sin fin). Se dispara al crear
 * sesión (login exitoso, ya rate-limited) y borra como máximo `limit`
 * filas por vez, así el coste por login está acotado aunque haya un
 * atraso grande: se drena en logins sucesivos.
 *
 * Seguridad: solo borra filas que getSessionUser ya rechazaría siempre
 * (revoked_at presente o expires_at vencido); nunca una sesión viva.
 * La comparación usa datetime() de SQLite, que parsea el formato ISO con
 * 'T...Z' de createSession y también 'YYYY-MM-DD HH:MM:SS'; un
 * expires_at corrupto da datetime() NULL, la condición no se cumple y la
 * fila se conserva (fail-safe: ante la duda no borrar). Best-effort:
 * nunca lanza, un fallo de limpieza no debe tumbar el login.
 */
export async function cleanupExpiredSessions(
  db: D1Database,
  limit: number = SESSION_CLEANUP_LIMIT,
): Promise<void> {
  const bounded =
    Number.isInteger(limit) && limit >= 1 ? Math.min(limit, 500) : SESSION_CLEANUP_LIMIT;
  try {
    await db
      .prepare(
        `DELETE FROM sessions
          WHERE id IN (
            SELECT id FROM sessions
             WHERE revoked_at IS NOT NULL OR datetime(expires_at) <= datetime(?)
             ORDER BY expires_at
             LIMIT ?
          )`,
      )
      .bind(nowIso(), bounded)
      .run();
  } catch (err) {
    console.error('[auth] limpieza de sesiones expiradas falló:', safeErrorName(err));
  }
}

export async function createSession(db: D1Database, userId: string): Promise<CreatedSession> {
  const token = generateSessionToken();
  const tokenHash = await hashSessionToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000).toISOString();
  await db
    .prepare(
      'INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .bind(id(), userId, tokenHash, expiresAt, nowIso(now))
    .run();
  // Oportunista y acotada; best-effort (nunca lanza): si falla, el login
  // sigue y la limpieza se reintenta en el próximo.
  await cleanupExpiredSessions(db);
  return { token, expiresAt };
}

/** Fila cruda de users (SELECT *): lectura defensiva de columnas opcionales. */
export type UserRow = Record<string, unknown>;

/** Convierte una fila de users a AuthUser, o null si no es válida/activa. */
export function userRowToAuthUser(row: UserRow | null | undefined): AuthUser | null {
  if (!row) return null;
  // Id recortado como email/tenant: un id con espacios en la fila no
  // debe viajar así a auditoría (safeAuditId lo anularía) ni a handlers.
  const userId = typeof row.id === 'string' ? row.id.trim() : row.id;
  const email = typeof row.email === 'string' ? row.email.trim() : row.email;
  const role = row.role;
  if (typeof userId !== 'string' || userId.length === 0) return null;
  // Email con espacios/controles internos o sin '@' es fila corrupta:
  // fail-closed (el guard demo y la UI confían en este valor).
  if (
    typeof email !== 'string' ||
    email.length === 0 ||
    email.length > 254 ||
    !/^[^\s@\u0000-\u001f\u007f]+@[^\s@\u0000-\u001f\u007f]+$/.test(email) ||
    !isRole(role)
  ) {
    return null;
  }
  // is_active puede no existir en filas parciales; si existe, solo 1/true
  // (o su texto) es activo. '0'/'false'/null/2 de una fila corrupta o
  // importada NO cuentan como activo (antes '0' en texto pasaba en sesión
  // aunque el login ya lo rechazaba).
  if (row.is_active !== undefined) {
    const active =
      row.is_active === 1 ||
      row.is_active === true ||
      (typeof row.is_active === 'string' &&
        ['1', 'true'].includes(row.is_active.trim().toLowerCase()));
    if (!active) return null;
  }
  // status tampoco es columna del esquema; si un caller lo trae, solo
  // 'active' exacto pasa (null/0/'disabled' = inactivo).
  if (row.status !== undefined && row.status !== 'active') return null;
  const tenantId =
    typeof row.tenant_id === 'string' && row.tenant_id.trim().length > 0
      ? row.tenant_id.trim()
      : null;
  // Un usuario no-superadmin sin tenant es un dato corrupto: fail closed.
  if (role !== 'superadmin' && !tenantId) return null;
  return { id: userId, email, role, tenantId };
}

/**
 * mfa_enabled presente y no apagado explícito = MFA activo/corrupto.
 * ÚNICA regla para login y sesión: cualquier valor que no sea
 * 0/false/'0'/'false' (null, 2, 'yes', ' TRUE ', '') bloquea
 * fail-closed, porque el flujo TOTP aún no está expuesto.
 */
export function isMfaEnabled(row: UserRow | null | undefined): boolean {
  if (!row) return false;
  if (row.mfa_enabled === undefined) return false;
  return !(
    row.mfa_enabled === 0 ||
    row.mfa_enabled === false ||
    (typeof row.mfa_enabled === 'string' &&
      ['0', 'false'].includes(row.mfa_enabled.trim().toLowerCase()))
  );
}

/**
 * Resuelve el token de cookie a usuario. Devuelve null si no existe,
 * expiró (y borra la fila vencida) o el usuario ya no es válido.
 *
 * Si la sesión es de una cuenta demo pero el despliegue ya no es demo
 * explícito (ver demo-guard.ts), la sesión se revoca: se borra la fila,
 * se audita `auth.demo_session_revoked` y se devuelve null, aunque la
 * cookie aún no expire. Sin `env` el guard igual se aplica tratando el
 * entorno como no-demo (fail-closed): omitirlo nunca deja pasar una
 * sesión demo; los callers en despliegue demo deben pasarlo.
 */
export async function getSessionUser(
  db: D1Database,
  token: string | undefined | null,
  env?: DemoGuardEnv,
): Promise<AuthUser | null> {
  if (!token || token.length < 20 || token.length > 200 || !/^[A-Za-z0-9_-]+$/.test(token)) {
    return null;
  }
  const tokenHash = await hashSessionToken(token);
  const row = await db
    .prepare(
      // Columnas explícitas: password_hash/mfa_secret jamás se cargan al
      // resolver una sesión (mínimo privilegio en cada petición).
      `SELECT s.expires_at AS __session_expires_at, s.revoked_at AS __session_revoked_at,
              u.id, u.tenant_id, u.email, u.role, u.is_active, u.mfa_enabled
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?`,
    )
    .bind(tokenHash)
    .first<UserRow>();
  if (!row) return null;
  // Cualquier revoked_at presente revoca, aunque sea falsy (''/0 de una
  // fila corrupta/importada): mismo criterio que cleanupExpiredSessions
  // (IS NOT NULL). Con truthiness, esa fila pasaba como sesión viva.
  if (row.__session_revoked_at !== null && row.__session_revoked_at !== undefined) {
    // Borrar, no solo rechazar: limpiar revoked_at no debe revivirla.
    await tryDeleteSessionByHash(db, tokenHash);
    return null;
  }
  const expiresAt = row.__session_expires_at;
  const expiresMs = typeof expiresAt === 'string' ? Date.parse(expiresAt) : Number.NaN;
  if (
    !Number.isFinite(expiresMs) ||
    expiresMs <= Date.now() ||
    // Techo de TTL: una fila con expiración lejana (manipulada o de una
    // política vieja) no vive más que SESSION_TTL desde ahora.
    expiresMs > Date.now() + SESSION_TTL_SECONDS * 1000 + 5 * 60 * 1000
  ) {
    await tryDeleteSessionByHash(db, tokenHash);
    return null;
  }
  const user = userRowToAuthUser(row);
  // T2: sesión demo fuera de demo explícito -> revocar, no solo rechazar.
  // Siempre se evalúa: sin env se juzga como no-demo (fail-closed), y el
  // email va recortado igual que en userRowToAuthUser, para que una fila
  // con espacios no esquive el guard y luego pase ya normalizada.
  const demoEmail = typeof row.email === 'string' ? row.email.trim() : row.email;
  if (isDemoAccessBlocked(env ?? ({} as DemoGuardEnv), demoEmail)) {
    // Auditar solo si ESTA petición borró la fila: en paralelo, las
    // demás ven changes=0 y no duplican la fila de auditoría; si el
    // borrado falla, reintentar la cookie no inunda audit_logs.
    if (!(await tryDeleteSessionByHash(db, tokenHash))) return null;
    await audit(db, {
      tenantId: user?.tenantId ?? (typeof row.tenant_id === 'string' ? row.tenant_id : null),
      userId: typeof row.id === 'string' ? row.id : null,
      action: 'auth.demo_session_revoked',
      entityType: 'user',
      entityId: typeof row.id === 'string' ? row.id : null,
      metadata: { reason: 'demo_outside_demo_env' },
    });
    return null;
  }
  // MFA fail-closed también para sesiones ya creadas: si mfa_enabled se
  // activó tras el login, la cookie no sigue pasando solo con la sesión
  // (el login ya responde 403 mfa_not_available; aquí se revoca).
  if (isMfaEnabled(row)) {
    if (!(await tryDeleteSessionByHash(db, tokenHash))) return null;
    await audit(db, {
      tenantId: user?.tenantId ?? (typeof row.tenant_id === 'string' ? row.tenant_id : null),
      userId: typeof row.id === 'string' ? row.id : null,
      action: 'auth.session_revoked_mfa',
      entityType: 'user',
      entityId: typeof row.id === 'string' ? row.id : null,
      metadata: { reason: 'mfa_enabled_no_flow' },
    });
    return null;
  }
  if (!user) {
    // Usuario inactivo/corrupto: borrar la sesión para que reactivar la
    // cuenta no reviva una cookie emitida antes de la desactivación.
    if (!(await tryDeleteSessionByHash(db, tokenHash))) return null;
    await audit(db, {
      tenantId: typeof row.tenant_id === 'string' ? row.tenant_id : null,
      userId: typeof row.id === 'string' ? row.id : null,
      action: 'auth.session_revoked_invalid_user',
      entityType: 'user',
      entityId: typeof row.id === 'string' ? row.id : null,
      metadata: { reason: 'user_inactive_or_invalid' },
    });
    return null;
  }
  return user;
}

/**
 * Borra la fila y dice si ESTA llamada la borró (meta.changes de D1).
 * Sin meta (fakes/adaptadores) se asume borrada. Lanza si D1 falla:
 * logout depende de eso para no fingir una revocación no confirmada.
 */
async function deleteSessionByHash(db: D1Database, tokenHash: string): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM sessions WHERE token_hash = ?')
    .bind(tokenHash)
    .run();
  return result.meta?.changes === undefined || result.meta.changes > 0;
}

/** deleteSessionByHash sin lanzar: false si D1 falló o ya no existía. */
async function tryDeleteSessionByHash(db: D1Database, tokenHash: string): Promise<boolean> {
  try {
    return await deleteSessionByHash(db, tokenHash);
  } catch (err) {
    console.error('[auth] revocación de sesión falló:', safeErrorName(err));
    return false;
  }
}

/**
 * Revoca la sesión del token. true si la fila se borró en esta llamada
 * (o no hay meta que diga lo contrario); false si el token no tiene
 * formato de sesión o la fila ya no existía. Lanza si D1 falla.
 */
export async function deleteSession(
  db: D1Database,
  token: string | undefined | null,
): Promise<boolean> {
  // Mismo acotamiento que getSessionUser: un token fuera de formato jamás
  // fue una sesión válida; no hashear strings arbitrariamente largos.
  if (!token || token.length < 20 || token.length > 200 || !/^[A-Za-z0-9_-]+$/.test(token)) {
    return false;
  }
  return deleteSessionByHash(db, await hashSessionToken(token));
}

export function readSessionCookie(c: Context): string | undefined {
  // Solo la __Host-: la legacy pm_session jamás se lee, ni como fallback.
  // Un subdominio (o worker hermano) puede sombrearla con Domain= o un
  // Path más largo y ese valor no muere con el borrado host-only; leerla
  // al faltar la __Host- permitiría fijación de sesión y resurrección
  // tras logout. Sesión previa al prefijo = re-login.
  return getCookie(c, SESSION_COOKIE);
}

export function setSessionCookie(c: Context, token: string): void {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
  // Borrado best-effort de la legacy host-only que trajera el navegador.
  // Variantes Domain/Path no mueren con este borrado, pero quedan
  // inertes: readSessionCookie nunca lee el nombre legacy.
  deleteCookie(c, LEGACY_SESSION_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    path: '/',
  });
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    path: '/',
  });
  deleteCookie(c, LEGACY_SESSION_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    path: '/',
  });
}
