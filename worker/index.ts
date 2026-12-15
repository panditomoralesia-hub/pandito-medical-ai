/**
 * Entrada del Worker — PANDITO MEDICAL AI.
 *
 * Montaje (el orden importa):
 * 1. onError global: todo error no controlado sale como JSON genérico
 *    {error, code} sin mensajes internos ni secretos (al log solo va el
 *    nombre saneado del error, nunca su mensaje/stack, que puede traer URLs o
 *    datos de la petición). Los ApiError conservan su status/código
 *    porque sus mensajes ya son texto curado para el cliente, pero solo
 *    con status entero 400–599 (misma cota que jsonError en lib/errors)
 *    y mensaje/código con la misma forma que exige su constructor
 *    (revalidados aquí, leídos una sola vez): un ApiError artesanal o
 *    mutado tras construirse, con status 200/302 o mensaje/código fuera
 *    de forma, no sale como éxito ni redirección ni ecoa su texto, cae
 *    al 500 genérico. Como Hono
 *    solo manda a onError valores instanceof Error, un middleware red
 *    final envuelve todo el montaje: un throw no-Error (o un onError que
 *    a su vez truena) sale como el mismo 500 genérico en vez de escapar
 *    de app.fetch como excepción sin manejar (1101, sin JSON).
 * 2. Enrutamiento por hostname (lib/tenant-host, hostname de la URL de
 *    la petición, nunca X-Forwarded-Host), listo sin apuntar DNS:
 *    marca (raíz/www) solo health + SPA de marca; app. solo panel
 *    (auth/admin/Google/webhooks) + SPA /admin, con raíz → /admin;
 *    <slug>. solo superficie pública del consultorio + health, con la
 *    navegación pública canonicalizada a ?tenant=<slug> tras validar
 *    el slug contra la D1 (404 si no existe o está suspendido/
 *    cancelado, 503 si la D1 no se puede consultar); citas. (solo
 *    correo) y los subdominios reservados/anidados/inválidos bajo el
 *    dominio raíz, localhost o workers.dev no sirven web alguna (404
 *    genérico, health incluido). La demo (*.workers.dev/localhost) y
 *    los hosts ajenos desconocidos pasan intactos: el hostname no
 *    autentica nada, la sesión/firma/token siguen mandando en esas
 *    superficies y cerrar un host ajeno rompería previews/dominios
 *    legacy sin ganar aislamiento; el fail-closed de unknown se aplica
 *    solo donde el namespace es nuestro y no hay uso legítimo. El
 *    slug público efectivo lo sigue resolviendo routes/public (en host
 *    consultorio manda el hostname); aquí solo se separa la superficie.
 * 3. Cabeceras para TODA la API: Cache-Control no-store (hay respuestas
 *    con datos de pacientes y tokens de gestión que ningún navegador o
 *    proxy debe guardar) + nosniff. Va antes de las rutas para cubrir
 *    también health y los 404 de /api. Los 404/redirects del gate por
 *    hostname llevan las mismas cabeceras (redirect 302 no-store: nada
 *    de canonicalizaciones cacheadas antes de apuntar el DNS).
 * 4. GET /api/health: liveness + presencia de bindings, sin ping a D1
 *    (no promete readiness de la base). `demo` usa la MISMA regla
 *    fail-closed que el login/sesión de cuentas demo (demo-guard): con
 *    APP_ENV=production o DEMO_MODE=false dice demo:false aunque la otra
 *    var diga lo contrario, y con APP_ENV=demo dice demo:true aunque
 *    falte DEMO_MODE. La UI decide mostrar el acceso demo con esta
 *    bandera, así que no puede divergir del guard. `env` solo ecoa
 *    valores conocidos; cualquier otro valor sale como 'unknown' en vez
 *    de reflejar la var tal cual, y sin coerción: un APP_ENV no-string
 *    (boolean/number/array de una var mal declarada) es 'unknown', igual
 *    que el guard trata los no-string como sin señal — ['demo'] no se
 *    disfraza de env demo con demo:false. De bindings solo booleanos,
 *    sin ids. ok=false + 503 si falta DB, MEDIA o ASSETS (los tres del
 *    contrato) o si el binding presente no trae el método que las rutas
 *    usan (prepare/get+put/fetch): presente pero inutilizable = ausente,
 *    incluido un getter que truena al leer el binding o su método (503
 *    honesto, no 500). Si leer las vars truena, demo=false fail-closed
 *    (y env='unknown' si la que truena es APP_ENV), sin tumbar el
 *    liveness con un 500. El kind del hostname va siempre en la
 *    cabecera X-Pandito-Host-Kind y, en los hosts nuevos de marca/
 *    app/consultorio, también como hostKind en el JSON; en demo y en
 *    hosts ajenos el cuerpo conserva su forma exacta histórica. Solo
 *    el kind: ni hostname, ni slug candidato (health no valida el
 *    tenant contra la D1 ni promete que exista), ni estado de DNS o
 *    integraciones.
 * 5. CSRF (requireSameOrigin) solo en /api/auth y /api/admin, ANTES de
 *    los routers: cubre también /api/admin/google/* (mutaciones de
 *    conexión/sync). Público y webhooks quedan fuera a propósito: la
 *    reserva pública es cross-origin por diseño y el webhook se valida
 *    por firma del proveedor, no por cookie.
 * 6. googleRouter ANTES que adminRouter: su callback OAuth necesita su
 *    propio check de sesión con redirect; si adminRouter (requireAuth
 *    con 401 JSON) lo capturara primero, el callback moriría.
 * 7. 404 JSON para cualquier /api/* sin ruta (incluye /api exacto): la
 *    SPA nunca tapa la API.
 * 8. Fallback SPA solo para GET/HEAD fuera de /api, delegando en el
 *    binding ASSETS (not_found_handling single-page-application en
 *    wrangler). Mutaciones fuera de /api no existen: 404 JSON en vez de
 *    devolver index.html con 200. Sin binding ASSETS utilizable (ausente,
 *    fetch no función, getter que truena al leerlo o devuelve algo que
 *    no es Response): 503 genérico assets_unavailable. Que fetch lance
 *    o rechace sí es error no controlado: 500 genérico, sin eco.
 *    Los JSON de error fuera de /api también llevan no-store/nosniff.
 * 9. Cron (trigger cada 15 min en wrangler): scheduled procesa los
 *    notification_jobs vencidos y el sync de Google Calendar vía
 *    processNotificationJobs, que ya captura sus errores por rama; el
 *    catch de aquí es la última red (throw síncrono, promesa rechazada
 *    o waitUntil que truena al registrar) para que nunca quede un error
 *    sin manejar, y loguea solo el nombre saneado del error. Si el
 *    registro en waitUntil falla, el trabajo se espera dentro de
 *    scheduled en vez de quedar arrancado pero sin registrar (la
 *    invocación podría terminar y cancelarlo a medias).
 */
import { Hono, type Context } from 'hono';
import { publicRouter } from './routes/public';
import { authRouter } from './routes/auth';
import { adminRouter } from './routes/admin';
import { webhooksRouter } from './routes/webhooks';
import { googleRouter } from './routes/google';
import { legalRouter } from './routes/legal';
import { isLegalPath } from './routes/legal';
import { processNotificationJobs } from './integrations/cron';
import type { Env } from './lib/types';
import { ApiError } from './lib/errors';
import { safeErrorName } from './lib/db';
import { requireSameOrigin } from './auth/middleware';
import { DEMO_EMAIL_SUFFIX, isDemoAccessBlocked } from './auth/demo-guard';
import {
  ROOT_DOMAIN,
  resolveTenantHost,
  type TenantHostResolution,
} from './lib/tenant-host';
import { getTenantBySlug } from './booking/appointments';

const app = new Hono<{ Bindings: Env }>();

/** Log de error sin fuga y sin escape: solo el nombre saneado; si ni
 *  eso se puede leer (getter artesanal) o el log truena, se traga —
 *  el contrato de respuesta/scheduled no depende del log. */
function logError(prefix: string, err: unknown): void {
  try {
    console.error(prefix, safeErrorName(err));
  } catch {
    // Sin log posible: la respuesta genérica ya va en camino.
  }
}

/** Misma forma que exige el constructor de ApiError (lib/errors): el
 *  entry la revalida porque un ApiError puede mutarse tras construirse
 *  (message/code/status son escribibles en runtime) o fabricarse sin
 *  pasar por el constructor (Object.create), y esta es la última red
 *  antes de ecoar su texto al cliente. */
const SAFE_API_ERROR_CODE = /^[a-z][a-z0-9_]{0,63}$/;
function isCuratedApiErrorText(message: unknown, code: unknown): boolean {
  return (
    typeof message === 'string' &&
    message.trim().length > 0 &&
    message.length <= 500 &&
    !/[\u0000-\u001f\u007f]/.test(message) &&
    !/[^\s@]+@[^\s@]+/.test(message) &&
    typeof code === 'string' &&
    SAFE_API_ERROR_CODE.test(code)
  );
}

/**
 * Respuesta de error única del entry (onError + red final): JSON
 * {error, code} con no-store/nosniff también fuera de /api. ApiError
 * conserva mensaje/código curados solo con status entero 400–599
 * (misma cota que jsonError en lib/errors) y mensaje/código con la
 * forma del constructor, leídos una sola vez (un getter que cambia de
 * valor entre la comprobación y la respuesta no cuela otro status ni
 * otro texto); un ApiError artesanal o mutado fuera de cota cae al
 * 500 genérico sin eco. Todo lo demás: 500 genérico, al log solo el
 * nombre saneado.
 */
function errorResponse(c: Context<{ Bindings: Env }>, err: unknown): Response {
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  try {
    if (err instanceof ApiError) {
      const status: unknown = err.status;
      const message: unknown = err.message;
      const code: unknown = err.code;
      if (
        Number.isInteger(status) &&
        (status as number) >= 400 &&
        (status as number) <= 599 &&
        isCuratedApiErrorText(message, code)
      ) {
        return c.json(
          { error: message as string, code: code as string },
          status as 400,
        );
      }
    }
  } catch {
    // Inspeccionar el error tronó (getter artesanal): genérico igual.
  }
  logError('[worker] error no controlado:', err);
  return c.json({ error: 'Error interno del servidor', code: 'internal_error' }, 500);
}

app.onError((err, c) => errorResponse(c, err));

// Red final: Hono (compose/hono-base) solo entrega a onError valores
// instanceof Error; un throw no-Error de cualquier handler/middleware
// (o un onError de sub-router que truena) escaparía de app.fetch sin
// JSON ni cabeceras. Este middleware va primero y envuelve todo el
// montaje: lo que ya convirtió un onError interno no llega aquí, y lo
// que escape sale con el mismo contrato {error, code} y log saneado.
app.use('*', async (c, next) => {
  try {
    await next();
  } catch (err) {
    return errorResponse(c, err);
  }
});

/* ------------------------------------------------------------------ */
/* Enrutamiento por hostname (sin DNS: solo separa superficies)       */
/* ------------------------------------------------------------------ */

type EntryContext = Context<{ Bindings: Env }>;

/** 404/503 del gate: mismo JSON {error, code} y cabeceras que el resto
 *  del entry, sin eco del hostname ni del slug candidato. */
function hostGateJson(
  c: EntryContext,
  status: 404 | 503,
  error: string,
  code: string,
): Response {
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  return c.json({ error, code }, status);
}

function hostGateNotFound(c: EntryContext): Response {
  return hostGateJson(c, 404, 'Ruta no encontrada', 'not_found');
}

/** Canonicalización 302 no-store: mientras el DNS no esté apuntado,
 *  ningún redirect de host debe quedar cacheado en el navegador. */
function hostGateRedirect(c: EntryContext, url: URL): Response {
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  return c.redirect(url.toString(), 302);
}

/**
 * Ruta normalizada solo para decidir la superficie: decodifica
 * repetido, pasa \ a / y baja a minúsculas, espejo de esRutaAdmin del
 * front, para que /%61dmin o /ADMIN no escapen del gate de panel.
 * La ruta original no se toca: ASSETS y los redirects la conservan.
 */
function normalizedGatePath(pathname: string): string {
  let path = pathname;
  for (let i = 0; i < 5; i++) {
    try {
      const decoded = decodeURIComponent(path);
      if (decoded === path) break;
      path = decoded;
    } catch {
      break;
    }
  }
  path = path.replace(/\\/g, '/').toLowerCase();
  return path.startsWith('/') ? path : `/${path}`;
}

function isGatePath(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

/** Activos estáticos conocidos de la SPA: pasan en marca/app/tenant
 *  sin canonicalizar ni consultar la D1 (no llevan datos de tenant).
 *  /index.html no está: es la navegación pública, no un activo. */
const STATIC_ASSET_FILES = new Set([
  '/favicon.svg',
  '/manifest.webmanifest',
  '/offline.html',
  '/sw.js',
]);
function isStaticAssetPath(path: string): boolean {
  return (
    STATIC_ASSET_FILES.has(path) ||
    path.startsWith('/assets/') ||
    path.startsWith('/images/') ||
    path.startsWith('/icons/')
  );
}

/**
 * Unknown dentro de un namespace nuestro (dominio raíz, localhost o
 * workers.dev): reservado, anidado, punycode/inválido o workers.dev
 * sin forma de Worker. No hay uso web legítimo y sí fail-closed. Un
 * host ajeno desconocido no entra aquí y pasa intacto (legacy/preview;
 * sesión, firma y token siguen mandando en cada superficie).
 */
function isKnownNamespaceUnknown(url: URL, host: TenantHostResolution): boolean {
  if (host.kind !== 'unknown') return false;
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  return (
    hostname.endsWith(`.${ROOT_DOMAIN}`) ||
    hostname.endsWith('.localhost') ||
    hostname === 'workers.dev' ||
    hostname.endsWith('.workers.dev')
  );
}

/** Clon para redirects del gate: nunca arrastra credenciales
 *  embebidas en la URL de la petición a un Location. */
function redirectUrl(url: URL): URL {
  const target = new URL(url.toString());
  target.username = '';
  target.password = '';
  return target;
}

/** URL canónica del panel para /admin pedido en marca/consultorio:
 *  app.<raíz> en producción, app.localhost (mismo esquema/puerto) en
 *  local. Fuera el ?tenant= público: el panel manda por sesión. */
function appAdminUrl(url: URL): URL {
  const target = redirectUrl(url);
  target.searchParams.delete('tenant');
  target.searchParams.delete('tenantSlug');
  if (url.hostname.toLowerCase().endsWith('.localhost')) {
    target.hostname = 'app.localhost';
  } else {
    target.protocol = 'https:';
    target.hostname = `app.${ROOT_DOMAIN}`;
    target.port = '';
  }
  return target;
}

/**
 * El slug del hostname es solo candidato: antes de servir o
 * canonicalizar la página pública del consultorio se valida contra
 * la D1 con la misma regla que requireTenant (trial/active pasan;
 * inexistente, suspendido o cancelado no). Si la D1 no se puede
 * consultar, 503 fail-closed en vez de servir la SPA a ciegas: el
 * fallback del front sin tenant confirmado es el consultorio demo.
 */
async function tenantPageGate(
  c: EntryContext,
  slug: string,
): Promise<'ok' | 'not_found' | 'unavailable'> {
  try {
    const db: unknown = c.env?.DB;
    if (
      !db ||
      (typeof db !== 'object' && typeof db !== 'function') ||
      typeof (db as { prepare?: unknown }).prepare !== 'function'
    ) {
      return 'unavailable';
    }
    const tenant = await getTenantBySlug(db as Env['DB'], slug);
    if (
      !tenant ||
      tenant.slug !== slug ||
      (tenant.status !== 'trial' && tenant.status !== 'active')
    ) {
      return 'not_found';
    }
    return 'ok';
  } catch {
    return 'unavailable';
  }
}

app.use('*', async (c, next) => {
  let url: URL;
  try {
    url = new URL(c.req.url);
  } catch {
    return hostGateNotFound(c);
  }
  // Hostname de la URL de la petición, nunca X-Forwarded-Host.
  const host = resolveTenantHost(url.hostname);

  // Demo intacta y host ajeno desconocido intacto (ver encabezado).
  if (host.kind === 'demo') return next();
  if (host.kind === 'unknown' && !isKnownNamespaceUnknown(url, host)) {
    return next();
  }
  // citas. es solo correo; reservado/anidado/inválido en namespace
  // nuestro no tiene superficie web: ni SPA, ni API, ni health.
  if (host.kind === 'email' || host.kind === 'unknown') {
    return hostGateNotFound(c);
  }

  const path = normalizedGatePath(url.pathname);

  // Páginas legales públicas (privacidad/términos/eliminar-datos): sin
  // datos de tenant, legibles en marca, panel y consultorio para Meta y
  // pacientes. citas./reservados ya salieron 404 arriba.
  if ((c.req.method === 'GET' || c.req.method === 'HEAD') && isLegalPath(path)) {
    return next();
  }

  if (isGatePath(path, '/api')) {
    if (path === '/api/health') return next();
    // Marca: ninguna API de datos, solo health.
    if (host.kind === 'brand') return hostGateNotFound(c);
    // App: panel/auth/Google/webhooks; la pública vive en el
    // subdominio del consultorio (o en la demo), no en el panel.
    if (host.kind === 'app' && isGatePath(path, '/api/public')) {
      return hostGateNotFound(c);
    }
    // Consultorio: solo su superficie pública; auth/admin/webhooks
    // viven en app. El slug efectivo lo resuelve routes/public.
    if (host.kind === 'tenant' && !isGatePath(path, '/api/public')) {
      return hostGateNotFound(c);
    }
    return next();
  }

  // Mutaciones fuera de /api: el fallback final ya responde 404 JSON.
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return next();
  if (isStaticAssetPath(path)) return next();

  if (isGatePath(path, '/admin')) {
    if (host.kind === 'app') return next();
    return hostGateRedirect(c, appAdminUrl(url));
  }

  if (host.kind === 'app') {
    if (path === '/') {
      const target = redirectUrl(url);
      target.pathname = '/admin';
      target.searchParams.delete('tenant');
      target.searchParams.delete('tenantSlug');
      return hostGateRedirect(c, target);
    }
    // En app. no hay página pública ni manage: solo panel y activos.
    return hostGateNotFound(c);
  }

  if (host.kind === 'brand') {
    if (isGatePath(path, '/manage')) return hostGateNotFound(c);
    // Sin ?tenant= en marca: el front actual caería en ese consultorio
    // (o en la demo) en vez de en la landing de marca.
    if (url.searchParams.has('tenant') || url.searchParams.has('tenantSlug')) {
      const target = redirectUrl(url);
      target.searchParams.delete('tenant');
      target.searchParams.delete('tenantSlug');
      return hostGateRedirect(c, target);
    }
    return next();
  }

  // Host de consultorio.
  const slug = host.tenantSlug;
  if (!slug) return hostGateNotFound(c);
  const tenantValues = url.searchParams.getAll('tenant');
  const tenantSlugValues = url.searchParams.getAll('tenantSlug');
  const canonicalTenantQuery =
    tenantValues.length === 1 &&
    tenantValues[0] === slug &&
    tenantSlugValues.length === 0;
  if (isGatePath(path, '/manage')) {
    // Manage manda por token y su cita; solo se canonicaliza un
    // ?tenant= ajeno que el front usaría como fallback de consultorio.
    if (
      (tenantValues.length > 0 || tenantSlugValues.length > 0) &&
      !canonicalTenantQuery
    ) {
      const target = redirectUrl(url);
      target.searchParams.set('tenant', slug);
      target.searchParams.delete('tenantSlug');
      return hostGateRedirect(c, target);
    }
    return next();
  }
  const gate = await tenantPageGate(c, slug);
  if (gate === 'not_found') {
    return hostGateJson(c, 404, 'Consultorio no encontrado.', 'tenant_not_found');
  }
  if (gate === 'unavailable') {
    return hostGateJson(c, 503, 'Servicio no disponible', 'tenant_unavailable');
  }
  if (!canonicalTenantQuery) {
    const target = redirectUrl(url);
    target.searchParams.set('tenant', slug);
    target.searchParams.delete('tenantSlug');
    return hostGateRedirect(c, target);
  }
  return next();
});

app.use('/api/*', async (c, next) => {
  try {
    await next();
  } finally {
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
  }
});

const KNOWN_ENVS = new Set(['demo', 'production', 'staging', 'test', 'development']);

/**
 * ¿Binding presente Y utilizable? Se lee una sola vez (vía thunk) y se
 * exige el método que las rutas usan: presencia no basta, porque health
 * no debe prometer ok mientras DB/foto/SPA tronarían al primer uso.
 * Un getter que truena al leer el binding o su método = inutilizable
 * (false), no un 500. Solo sale el booleano, sin ids.
 */
function bindingUsable(read: () => unknown, methods: readonly string[]): boolean {
  try {
    const binding = read();
    if (!binding || (typeof binding !== 'object' && typeof binding !== 'function')) {
      return false;
    }
    const record = binding as Record<string, unknown>;
    return methods.every((method) => typeof record[method] === 'function');
  } catch {
    return false;
  }
}

app.get('/api/health', (c) => {
  const bindings = {
    db: bindingUsable(() => c.env?.DB, ['prepare']),
    media: bindingUsable(() => c.env?.MEDIA, ['get', 'put']),
    assets: bindingUsable(() => c.env?.ASSETS, ['fetch']),
  };
  const ok = bindings.db && bindings.media && bindings.assets;
  // Sin coerción (igual que demo-guard): solo un APP_ENV string cuenta;
  // boolean/number/array es 'unknown', nunca se disfraza de conocido.
  // Si leer la var truena, 'unknown' y demo fail-closed abajo.
  let appEnv = '';
  try {
    const raw: unknown = c.env?.APP_ENV;
    appEnv = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  } catch {
    appEnv = '';
  }
  // Misma regla que bloquea el login demo: si una cuenta demo no puede
  // operar en este despliegue, health no dice que es demo. Si ni leer
  // las vars se puede, fail-closed: demo:false.
  let demo = false;
  try {
    demo = !isDemoAccessBlocked(c.env, `health${DEMO_EMAIL_SUFFIX}`);
  } catch {
    demo = false;
  }
  // Kind del hostname (URL de la petición, nunca X-Forwarded-Host):
  // siempre en cabecera; en el JSON solo en los hosts nuevos de
  // marca/app/consultorio, para que demo y hosts ajenos conserven el
  // cuerpo exacto histórico. Solo el kind: health no consulta la D1,
  // así que no promete que el tenant del subdominio exista, ni que el
  // DNS esté apuntado, ni estado de integración alguna.
  let hostKind: TenantHostResolution['kind'] = 'unknown';
  try {
    hostKind = resolveTenantHost(new URL(c.req.url).hostname).kind;
  } catch {
    hostKind = 'unknown';
  }
  c.header('X-Pandito-Host-Kind', hostKind);
  return c.json(
    {
      ok,
      service: 'pandito-medical-ai',
      env: KNOWN_ENVS.has(appEnv) ? appEnv : 'unknown',
      demo,
      ...(hostKind === 'brand' || hostKind === 'app' || hostKind === 'tenant'
        ? { hostKind }
        : {}),
      bindings,
    },
    ok ? 200 : 503,
  );
});

app.use('/api/auth/*',requireSameOrigin);
app.use('/api/admin/*',requireSameOrigin);
app.route('/api/public',publicRouter);
app.route('/api/auth',authRouter);
app.route('/api/admin/google',googleRouter);
app.route('/api/admin',adminRouter);
app.route('/api/webhooks',webhooksRouter);
app.all('/api/*', (c) => c.json({ error: 'Ruta no encontrada', code: 'not_found' }, 404));
app.route('/', legalRouter);
app.all('*', async (c) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    return c.json({ error: 'Ruta no encontrada', code: 'not_found' }, 404);
  }
  // Binding ausente o mal formado (fetch no función, o getter que
  // truena al leer ASSETS/fetch): 503 genérico documentado, no un
  // TypeError camino al onError. Se lee una sola vez y se invoca con
  // ASSETS como `this` (el Fetcher puede exigirlo); que la llamada
  // lance/rechace sí es error no controlado (500 genérico).
  let assets: Env['ASSETS'] | undefined;
  let assetsFetch: Env['ASSETS']['fetch'] | undefined;
  try {
    assets = c.env?.ASSETS;
    assetsFetch = assets?.fetch;
  } catch {
    assets = undefined;
    assetsFetch = undefined;
  }
  if (!assets || typeof assetsFetch !== 'function') {
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    return c.json({ error: 'Servicio no disponible', code: 'assets_unavailable' }, 503);
  }
  const res = await assetsFetch.call(assets, c.req.raw);
  // Binding que resuelve algo que no es Response: sin esta guarda el
  // valor escaparía de app.fetch tal cual (1101, sin JSON ni cabeceras);
  // mismo 503 genérico que el binding ausente.
  if (!(res instanceof Response)) {
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    return c.json({ error: 'Servicio no disponible', code: 'assets_unavailable' }, 503);
  }
  return res;
});

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    // IIFE async: el catch cubre también un throw síncrono al invocar
    // el procesador, no solo el rechazo de su promesa. La promesa se
    // guarda antes de registrarla: si waitUntil truena al registrar
    // (o ctx ni siquiera trae waitUntil), el trabajo ya arrancado se
    // espera aquí dentro en vez de quedar sin registrar — scheduled
    // no resuelve hasta que termina, así la invocación no lo cancela
    // a medias — y si ni la IIFE alcanzó a arrancar (ctx nulo: el
    // acceso a ctx.waitUntil truena antes de evaluar el argumento),
    // el procesador corre directo en el catch. Al log solo el nombre
    // saneado del error, nunca mensaje/stack.
    let work: Promise<void> | undefined;
    try {
      ctx.waitUntil(
        (work = (async () => {
          try {
            await processNotificationJobs(env);
          } catch (err: unknown) {
            logError('[cron] error no controlado:', err);
          }
        })()),
      );
    } catch (err: unknown) {
      logError('[cron] error no controlado:', err);
      try {
        await (work ?? processNotificationJobs(env));
      } catch (fallbackErr: unknown) {
        logError('[cron] error no controlado:', fallbackErr);
      }
    }
  },
};
