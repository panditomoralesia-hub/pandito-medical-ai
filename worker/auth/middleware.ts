/**
 * Middlewares de autenticación/autorización para routers admin.
 *
 * Uso (agente 6, worker/routes/admin.ts):
 *   adminRouter.use('*', requireAuth, tenantScope);
 *   adminRouter.get('/finance/summary', requireRole('clinic_admin'), handler);
 *   const tenantId = c.get('tenantId'); // tenant efectivo ya aislado
 *   const user = c.get('user');
 *
 * Aislamiento multi-tenant:
 * - Usuario normal: tenant efectivo = su tenant, SIEMPRE. Si manda
 *   ?tenantId= de otro tenant -> 403 (no se ignora en silencio).
 * - superadmin: puede operar cualquier tenant con ?tenantId=; sin el
 *   parámetro, tenantId = null (los handlers deben exigirlo si lo necesitan).
 *   El ?tenantId= pedido se valida contra la tabla tenants: si no existe
 *   -> 404 tenant_not_found (antes las lecturas devolvían vacío 200, como
 *   si el consultorio existiera sin datos). La validación va aquí para
 *   cubrir por igual admin y Google, que comparten este middleware. Al
 *   usuario normal no se le valida existencia: pedir otro tenant es 403
 *   exista o no, sin filtrar qué tenants hay.
 * - requireRole: superadmin pasa cualquier requireRole (es el rol máximo);
 *   el resto debe estar listado explícitamente.
 * - RBAC mínimo (defensa en profundidad, rbacDenies): aunque una ruta
 *   admin pierda su requireRole, doctor/receptionist NO entran a
 *   finanzas, integraciones, usuarios, settings/automatizaciones/IA ni
 *   exportación de pacientes; en pagos recepción solo registra (POST),
 *   no lista, y doctor ni eso. Excepción deliberada: /api/admin/google
 *   no se bloquea aquí porque la doctora opera SU propio calendario y
 *   recepción ya recibe 403 dentro de esas rutas (no se tocan aquí).
 * - Guard demo fail-closed (REVIEW-TENANT T2): requireAuth revalida el
 *   entorno en cada petición; una sesión de cuenta demo
 *   (@demo.panditomedical.ai) fuera de un despliegue demo explícito
 *   (DEMO_MODE='true' o APP_ENV='demo', sin señal negativa explícita)
 *   se revoca (fila borrada + cookie limpia + auditoría) y responde 401,
 *   en vez de sobrevivir hasta su expiración.
 * - requireSameOrigin (CSRF, REVIEW-4 M4): exportado para que el coordinador
 *   lo monte SOLO en mutaciones de /api/auth y /api/admin (no en webhooks ni
 *   en la reserva pública, que son cross-origin por diseño), p. ej.:
 *     app.use('/api/auth/*', requireSameOrigin);
 *     app.use('/api/admin/*', requireSameOrigin);
 *   Debe ir antes de los routers para que ninguna mutación se ejecute sin él.
 */
import { createMiddleware } from 'hono/factory';
import { audit, clientIp } from '../lib/db';
import { forbidden, jsonError, notFound, unauthorized } from '../lib/errors';
import type { AppEnv, Role } from '../lib/types';
import { isDemoAccessBlocked } from './demo-guard';
import {
  clearSessionCookie,
  deleteSession,
  getSessionUser,
  readSessionCookie,
  setSessionCookie,
} from './session';

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const token = readSessionCookie(c);
  // Con c.env SIEMPRE: getSessionUser es fail-closed sin env (trata el
  // despliegue como no-demo y revoca toda sesión demo), así que omitirlo
  // dejaba fuera incluso al despliegue demo explícito. Pasándolo, el
  // guard demo se evalúa contra el entorno real de esta petición: en
  // demo explícito la sesión demo vive; fuera, getSessionUser la revoca
  // y audita antes de devolver null.
  const sessionInfo = { renewed: false };
  const user = await getSessionUser(c.env.DB, token, c.env, sessionInfo);
  if (!user) {
    // Cookie muerta fuera del navegador: no seguir reenviando un token
    // inválido/expirado/revocado en cada petición.
    if (token) clearSessionCookie(c);
    return jsonError(c, unauthorized());
  }
  // T2, defensa en profundidad: con c.env, getSessionUser ya revocó la
  // sesión demo fuera de demo explícito y devolvió null, así que este
  // bloque no debería alcanzarse. Se conserva sin aflojar: si la
  // resolución de sesión cambiara, una sesión demo creada en demo sigue
  // sin sobrevivir a producción ni a un despliegue sin señal demo
  // explícita (revocar + 401 genérico, auditando con tenant/IP).
  if (isDemoAccessBlocked(c.env, user.email)) {
    // Auditar solo si esta petición borró la fila (ver session.ts):
    // peticiones paralelas con la misma cookie o un DELETE que falla
    // no deben multiplicar filas en audit_logs.
    const revoked = await deleteSession(c.env.DB, token).catch(() => false);
    clearSessionCookie(c);
    if (!revoked) return jsonError(c, unauthorized());
    await audit(c.env.DB, {
      tenantId: user.tenantId,
      userId: user.id,
      action: 'auth.demo_session_revoked',
      entityType: 'user',
      entityId: user.id,
      metadata: { reason: 'demo_outside_demo_env' },
      ip: clientIp(c.req.raw),
    });
    return jsonError(c, unauthorized());
  }
  // RBAC mínimo antes de cualquier handler: doctor/recepción no llegan
  // a finanzas/integraciones/usuarios aunque la ruta olvide su rol.
  if (rbacDenies(user.role, c.req.method, c.req.path)) {
    return jsonError(c, forbidden());
  }
  // Renovación deslizante: si getSessionUser extendió la expiración en
  // DB, la cookie del navegador se reemite con el Max-Age completo; sin
  // esto el navegador tiraría su copia a los 30 días del login aunque la
  // fila siga viva. Mismo token, mismos atributos (HttpOnly/Secure/
  // SameSite/__Host-): no nace otra sesión ni se afloja nada.
  if (sessionInfo.renewed && token) setSessionCookie(c, token);
  c.set('user', user);
  c.set('tenantId', user.tenantId);
  await next();
});

/**
 * Prefijos /api/admin/ solo para clinic_admin/superadmin. Espejo de los
 * adminOnly de worker/routes/admin.ts como segunda barrera: si una ruta
 * nueva de finanzas/integraciones/usuarios nace sin requireRole, esto
 * la cierra igual para doctor/receptionist.
 */
const ADMIN_ONLY_PREFIXES = [
  '/api/admin/finance',
  '/api/admin/integrations',
  '/api/admin/users',
  '/api/admin/settings',
  '/api/admin/automations',
  '/api/admin/templates',
  '/api/admin/ai-settings',
  // Alta de consultorios: el handler exige superadmin; esto frena
  // antes a doctor/receptionist aunque la ruta pierda su gate.
  '/api/admin/tenants',
  '/api/admin/knowledge-base',
  '/api/admin/notification-logs',
  '/api/admin/patients/export.csv',
] as const;

/**
 * true si el rol NO puede tocar esa ruta admin (RBAC mínimo).
 * - clinic_admin/superadmin: todo.
 * - doctor/receptionist: nada de ADMIN_ONLY_PREFIXES.
 * - Pagos: recepción registra cobros (POST /api/admin/payments, su
 *   trabajo en mostrador) pero no lista ni ve finanzas; doctor no
 *   registra ni lista.
 * La ruta se normaliza (minúsculas, barras repetidas, slash final,
 * %XX) para que una variante cosmética no esquive la barrera; las
 * rutas de Hono son case-sensitive, así que esto solo puede cerrar de
 * más en rutas que de todos modos no existirían.
 */
export function rbacDenies(role: Role, method: string, rawPath: string): boolean {
  if (role === 'superadmin' || role === 'clinic_admin') return false;
  let path = rawPath;
  try {
    path = decodeURIComponent(path);
  } catch {
    /* % inválido: se juzga tal cual */
  }
  path = path.toLowerCase().replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';
  if (!path.startsWith('/api/admin/')) return false;
  const verb = method.toUpperCase();
  // Resultados clínicos: recepción nunca (ni lista ni sube); la doctora sí.
  // Segunda barrera además del requireRole del router de resultados.
  if (role === 'receptionist'
    && (path === '/api/admin/results' || path.startsWith('/api/admin/results/'))) {
    return true;
  }
  if (path === '/api/admin/payments' || path.startsWith('/api/admin/payments/')) {
    return !(role === 'receptionist' && verb === 'POST' && path === '/api/admin/payments');
  }
  return ADMIN_ONLY_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

export function requireRole(...roles: Role[]) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get('user');
    if (!user) return jsonError(c, unauthorized());
    if (user.role !== 'superadmin' && !roles.includes(user.role)) {
      return jsonError(c, forbidden());
    }
    await next();
  });
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF (REVIEW-4 M4): defensa en profundidad además de SameSite=Lax.
 *
 * - Métodos seguros (GET/HEAD/OPTIONS): pasan siempre, incluso sin Origin
 *   (navegación top-level, curl, health checks). Solo se tolera la ausencia
 *   de Origin en estos métodos.
 * - Mutaciones (POST/PUT/PATCH/DELETE/...): exigen Origin del mismo
 *   esquema+host que la URL de la petición (un Origin http:// del mismo
 *   host no pasa en un despliegue https); si falta Origin se usa Referer
 *   como respaldo.
 *   Sin Origin ni Referer, con Origin "null", URL inválida o host distinto
 *   -> 403 csrf_forbidden (fail-closed). Si Origin viene presente manda él:
 *   no se cae a Referer para "rescatar" un Origin ajeno.
 *
 * La SPA es same-origin, así que ningún flujo legítimo se rompe. Montarlo
 * solo en /api/auth y /api/admin (ver cabecera del archivo).
 *
 * Única excepción: POST /api/auth/setup-admin exacto. Su página se sirve
 * con Referrer-Policy: no-referrer y Chrome serializa entonces el Origin
 * del formulario como "null", así que exigir same-origin lo bloqueaba en
 * el navegador real. No queda desprotegido: ese POST exige el secreto
 * ADMIN_SETUP_TOKEN (comparación en tiempo constante + rate limit en la
 * ruta), que un sitio cross-site no conoce; el token hace de credencial
 * anti-CSRF. Ninguna otra ruta ni método se exime.
 */
export const requireSameOrigin = createMiddleware<AppEnv>(async (c, next) => {
  if (SAFE_METHODS.has(c.req.method.toUpperCase())) {
    await next();
    return;
  }
  if (c.req.method.toUpperCase() === 'POST' && c.req.path === '/api/auth/setup-admin') {
    await next();
    return;
  }
  const origin = c.req.header('origin');
  const source = origin ?? c.req.header('referer');
  if (!source || source.trim().toLowerCase() === 'null') {
    return jsonError(c, forbidden('Origen no permitido', 'csrf_forbidden'));
  }
  let sourceUrl: URL;
  try {
    sourceUrl = new URL(source);
  } catch {
    return jsonError(c, forbidden('Origen no permitido', 'csrf_forbidden'));
  }
  // Un Origin real es solo esquema://host[:puerto]: con path/query/
  // fragmento o credenciales es artesanal y se rechaza (diferenciales
  // de parseo entre proxies/navegadores). Referer sí trae path, pero
  // tampoco credenciales.
  if (
    sourceUrl.username ||
    sourceUrl.password ||
    (origin !== undefined &&
      (sourceUrl.pathname !== '/' || sourceUrl.search !== '' || sourceUrl.hash !== ''))
  ) {
    return jsonError(c, forbidden('Origen no permitido', 'csrf_forbidden'));
  }
  const sourceHost = sourceUrl.host.toLowerCase();
  // Host/esquema de la URL real de la petición, no del header Host suelto.
  const requestUrl = new URL(c.req.url);
  const host = requestUrl.host.trim().toLowerCase();
  if (
    !sourceHost ||
    !host ||
    sourceHost !== host ||
    sourceUrl.protocol !== requestUrl.protocol
  ) {
    return jsonError(c, forbidden('Origen no permitido', 'csrf_forbidden'));
  }
  await next();
});

export const tenantScope = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get('user');
  if (!user) return jsonError(c, unauthorized());
  const requested = c.req.query('tenantId')?.trim() || null;
  // Formato de id opaco (uuid/slug): cualquier otra cosa no es un tenant
  // válido y no debe viajar a los handlers ni a logs.
  if (requested && !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(requested)) {
    return jsonError(c, forbidden('No tienes acceso a ese consultorio', 'tenant_forbidden'));
  }
  if (user.role === 'superadmin') {
    if (requested) {
      // Existencia real: un ?tenantId= fantasma no debe operar como
      // consultorio vacío (200 sin datos) ni mutar filas huérfanas.
      // Sin catch: si la DB truena, el 500 saneado manda, no un 404 falso.
      const tenant = await c.env.DB.prepare('SELECT id FROM tenants WHERE id = ?')
        .bind(requested)
        .first();
      if (!tenant) {
        return jsonError(c, notFound('Consultorio no encontrado.', 'tenant_not_found'));
      }
    }
    c.set('tenantId', requested ?? user.tenantId);
  } else {
    if (requested && requested !== user.tenantId) {
      return jsonError(c, forbidden('No tienes acceso a ese consultorio', 'tenant_forbidden'));
    }
    c.set('tenantId', user.tenantId);
  }
  await next();
});
