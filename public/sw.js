/* PANDITO MEDICAL AI — service worker seguro.
 *
 * REGLA DURA: nunca se cachea nada sensible.
 *  - /api/*            -> ni se intercepta (red directa, errores reales).
 *  - /manage/<token>   -> nunca se guarda la URL ni la respuesta; sin red
 *                         se muestra /offline.html (el token no toca Cache Storage).
 *  - /admin*           -> nunca se cachea la respuesta HTML; sin red, /offline.html.
 *                         (Su chunk JS lazy sí puede cachearse como /assets/*:
 *                         es código público con hash, sin datos.)
 *  - URLs con token en query (?token=, ?manageToken=, ?access_token=, ?code=…)
 *    -> no se cachean. Más estricto aún: ningún subrecurso con query (sea
 *    cual sea) entra a caché, para que ni un token escondido en el VALOR de
 *    un parámetro inocente (?next=…) quede guardado en la clave de caché;
 *    los assets con hash e iconos no necesitan query. La navegación a "/"
 *    con query no sensible (utm…) sí refresca la cáscara, guardada bajo la
 *    clave "/" sin query. Las rutas sensibles se comparan decodificadas y sin
 *    distinguir mayúsculas (/ADMIN, /%61pi/… cuentan como sensibles) y por
 *    segmento en cualquier posición: /assets/..%2fmanage%2f<token>.js o
 *    /foo/admin/… también son sensibles, no solo el prefijo inicial.
 *  - Peticiones con Authorization, no-GET, cross-origin o Range -> no se tocan.
 *    Tampoco un subrecurso pedido con cache:'no-store', ni una navegación
 *    así refresca la cáscara: quien pide no guardar, no se le guarda.
 *  - Respuestas no-200, opacas, redirigidas (para cáscara/precache) o con
 *    Set-Cookie -> no se cachean. Igual si el origen prohíbe guardarlas
 *    (Cache-Control: no-store/private) o varían por credencial
 *    (Vary: *, Cookie o Authorization: respuesta personalizada). Ojo:
 *    no-cache SÍ se puede guardar (la cáscara y el manifest lo traen de
 *    _headers; significa revalidar, no prohibir la copia offline).
 *  - Subrecurso con % o \ en la ruta -> red directa: ningún nombre
 *    cacheable (hash de Vite, iconos, foto) necesita codificación, y así
 *    un disfraz codificado no entra por la rama de assets/allowlist ni
 *    se precachea como asset de la cáscara (p. ej. un chunk del panel
 *    con el nombre codificado esquivaría el filtro por nombre).
 *
 * Chunks lazy / code splitting (Vite, /assets/* con hash en el nombre):
 *  - Cache-first en una caché SIN versión (pandito-medical-assets): los
 *    nombres llevan hash de contenido, así que chunks viejos y nuevos
 *    conviven sin pisarse. Al activar una versión nueva del SW NO se borra:
 *    una pestaña abierta con el HTML viejo puede seguir importando su chunk
 *    lazy (p. ej. el del admin) aunque ya haya deploy nuevo.
 *  - Solo se precachean los assets que referencia el HTML de la cáscara "/"
 *    (entrada pública: index, react-vendor, CSS…). El chunk lazy del admin
 *    NO se fuerza: se cachea la primera vez que se pide con red. Offline sin
 *    haberlo bajado nunca, su import() falla de forma honesta (504) y la app
 *    debe mostrar error/reintentar; no se finge que el panel funciona offline.
 *    Defensa extra: aunque un build futuro meta AdminApp/fullcalendar o los
 *    chunks de vistas del panel (Agenda, Dashboard, Patients…) como
 *    modulepreload en el HTML público, esos chunks se excluyen del precache.
 *  - Cáscara y assets van en pareja: la cáscara nueva solo se guarda si TODOS
 *    sus assets de entrada quedaron cacheados (en install, si no, la
 *    instalación falla y sigue el SW anterior con su pareja consistente).
 *    Nunca se sirve offline un HTML cuyos assets ya no existen: o la pareja
 *    vieja completa, o /offline.html. La cáscara además se valida por su
 *    marcador (id="root", el de index.html): un HTML ajeno con 200 —página
 *    de mantenimiento, reto o login del borde— no se cachea como si fuera
 *    la app ni se sirve offline en su lugar.
 *  - Fallback SPA: el origen responde 200 text/html para un /assets/*.js que
 *    ya no existe (chunk de un deploy anterior). Eso NO se cachea ni se
 *    entrega como JS: se responde 504 para que el import() rechace limpio en
 *    vez de envenenar la caché con HTML bajo una URL .js.
 *
 * Lo único que se guarda: la cáscara pública "/" (HTML genérico sin datos),
 * /offline.html, manifest, iconos, assets con hash de Vite (/assets/*) y,
 * en runtime, SOLO la variante de la foto de la doctora efectivamente
 * pedida (allowlist DOCTOR_PHOTO_URLS, sin query, con esencia MIME exacta
 * image/jpeg o image/webp según la extensión, y purga de la copia si el
 * origen responde 401/403/404/410; no se precachea ninguna de las 4).
 * Cualquier otra imagen/fuente same-origin va a red directa:
 * una ruta futura con datos no entra a caché por ser destination=image.
 * Las fuentes del build viven en /assets/* (cache-first con hash).
 *
 * Al cambiar cáscara/offline/iconos: subir VERSION para purgar esas cachés.
 * La caché de assets sobrevive a propósito (ver arriba); tiene tope de
 * entradas para no crecer sin límite entre deploys.
 */
'use strict';

const VERSION = 'v6';
const PREFIX = 'pandito-medical-';
const STATIC_CACHE = `${PREFIX}static-${VERSION}`;
const RUNTIME_CACHE = `${PREFIX}runtime-${VERSION}`;
// Sin VERSION a propósito: ver cabecera. No renombrar a la ligera; si se
// renombra, la migración de `activate` rescata los /assets/* de la anterior.
const ASSETS_CACHE = `${PREFIX}assets`;
const CURRENT_CACHES = [STATIC_CACHE, RUNTIME_CACHE, ASSETS_CACHE];
// Tope generoso: cada deploy añade unos pocos chunks; se podan los más
// antiguos (orden de inserción de Cache Storage) solo al activar.
const MAX_ASSET_ENTRIES = 120;

const PRECACHE_URLS = [
  '/',
  '/offline.html',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icons/icon.svg',
  '/icons/icon-maskable.svg',
  '/icons/icon-monochrome.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
];

/* Foto de la doctora: 4 variantes same-origin, NINGUNA precacheada. Solo la
 * variante que el navegador pide de verdad (picture/preload, sin query)
 * entra a la caché runtime vía handlePublicStatic. */
const DOCTOR_PHOTO_URLS = new Set([
  '/images/dra-blanca-carranza-720x880.jpg',
  '/images/dra-blanca-carranza-720x880.webp',
  '/images/dra-blanca-carranza-900x1100.jpg',
  '/images/dra-blanca-carranza-900x1100.webp',
]);

const SENSITIVE_QUERY_KEYS = ['code', 'auth', 'sig', 'jwt', 'key'];
const SENSITIVE_QUERY_SUBSTRINGS = [
  'token',
  'secret',
  'signature',
  'session',
  'password',
  'apikey',
  'api_key',
];

/* Ruta decodificada y en minúsculas SOLO para comparar contra las rutas
 * sensibles: /ADMIN, /%61dmin y /api%2F… no deben esquivar la regla aunque
 * el origen o el router los interpreten como la ruta sensible. */
function normalizedPathname(url) {
  let pathname = url.pathname.replace(/\\/g, '/');
  // Decodificación repetida (tope 3): /%2561pi/… también cuenta como /api/…
  // si algún eslabón del borde decodifica dos veces. Falla cerrado: una
  // ruta pública con %2F en el nombre simplemente no se cachea.
  for (let i = 0; i < 3; i += 1) {
    try {
      const decoded = decodeURIComponent(pathname);
      if (decoded === pathname) break;
      pathname = decoded;
    } catch {
      /* codificación inválida: se compara tal cual */
      break;
    }
  }
  return pathname.replace(/\\/g, '/').toLowerCase();
}

/* Segmento sensible en cualquier posición de la ruta ya normalizada:
 * /assets/..%2fmanage%2f<token>.js decodifica a /assets/../manage/<token>.js
 * y no debe entrar por la rama de assets aunque empiece por /assets/. Un
 * segmento ".." también bloquea: ninguna URL cacheable lo necesita. Los
 * nombres de chunk tipo adminapp-… no son el segmento exacto "admin". */
function hasSensitiveSegment(normalizedPathnameValue) {
  return normalizedPathnameValue
    .split('/')
    .some((segment) => segment === 'api' || segment === 'manage' || segment === 'admin' || segment === '..');
}

function isSensitivePath(pathname) {
  return hasSensitiveSegment(pathname);
}

function hasSensitiveQuery(url) {
  for (const key of url.searchParams.keys()) {
    const lower = key.toLowerCase();
    if (SENSITIVE_QUERY_KEYS.includes(lower)) return true;
    if (SENSITIVE_QUERY_SUBSTRINGS.some((part) => lower.includes(part))) return true;
  }
  return false;
}

/* El origen manda: si prohíbe guardar la respuesta (no-store/private) o
 * esta varía por credencial (Vary con * o Cookie/Authorization),
 * no entra a Cache Storage aunque la URL sea de la allowlist. no-cache no
 * prohíbe guardar: la cáscara y el manifest lo traen y deben poder servirse
 * offline; su frescura la da la navegación network-first / revalidación. */
function responseForbidsCaching(response) {
  const cacheControl = (response.headers.get('cache-control') || '').toLowerCase();
  if (/(?:^|,)\s*(?:no-store|private)(?:\s*=|\s|,|$)/.test(cacheControl)) return true;
  const vary = (response.headers.get('vary') || '').toLowerCase();
  return vary
    .split(',')
    .some((field) => ['*', 'cookie', 'authorization'].includes(field.trim()));
}

function isCacheableResponse(response) {
  return (
    response &&
    response.status === 200 &&
    response.type === 'basic' &&
    !response.headers.has('set-cookie') &&
    !responseForbidsCaching(response)
  );
}

/* Esencia MIME exacta (sin parámetros): "image/jpeg; charset=…" cuenta como
 * image/jpeg, pero "text/html; x=image/jpeg" o "image/jpeg-malicioso" NO.
 * Comparar por substring dejaría pasar un HTML disfrazado con el tipo
 * esperado escondido en un parámetro; por eso toda validación de tipo de
 * este SW compara la esencia completa. */
function mimeEssence(response) {
  return (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
}

/* La cáscara real (index.html) trae <div id="root">. Sin ese marcador, un
 * 200 text/html en "/" es otra cosa (mantenimiento, reto, login del borde)
 * y cachearlo envenenaría el offline con un HTML que no es la app. */
function isShellHtml(html) {
  return /id\s*=\s*["']root["']/.test(html);
}

/* Un /assets/* solo es válido si su Content-Type encaja con la extensión.
 * JS/CSS: el navegador ya exige esos MIME; aquí además se detecta el
 * fallback SPA (200 text/html para un chunk borrado) antes de cachearlo.
 * Resto de extensiones (fuentes, wasm, imágenes…): basta con que no sea HTML. */
const JS_MIME_ESSENCES = new Set([
  'text/javascript',
  'application/javascript',
  'text/ecmascript',
  'application/ecmascript',
]);

function assetContentTypeOk(pathname, response) {
  const mime = mimeEssence(response);
  const ext = pathname.split('.').pop().toLowerCase();
  if (ext === 'js' || ext === 'mjs') return JS_MIME_ESSENCES.has(mime);
  if (ext === 'css') return mime === 'text/css';
  // Fuentes/wasm/imágenes del build: esencia presente y nunca HTML.
  return mime !== '' && mime !== 'text/html';
}

function isCacheableAsset(pathname, response) {
  return (
    isCacheableResponse(response) &&
    !response.redirected &&
    assetContentTypeOk(pathname, response)
  );
}

/* Chunks lazy del panel: jamás se precachean para la pública, ni siquiera
 * si un build futuro los referencia (modulepreload) en el HTML de "/".
 * Se cachean solo cuando el admin los pide de verdad, como /assets/*.
 * Si algún día fueran entrada estática imprescindible para arrancar "/",
 * esto habría que revisarlo junto con el code splitting, no en silencio. */
const LAZY_ADMIN_CHUNK =
  /^\/assets\/(?:adminapp|fullcalendar|agenda|conversations|dashboard|finance|hours|patients|services|siteeditor|system)[-.]/i;

/* Assets de entrada referenciados por el HTML de la cáscara (script,
 * modulepreload, stylesheet). Los chunks lazy no aparecen en el HTML y
 * quedan fuera a propósito: no se precachea el admin en la pública. */
function shellAssetUrls(html) {
  const urls = new Set();
  const attr = /(?:src|href)\s*=\s*(?:"(\/assets\/[^"#?]+)"|'(\/assets\/[^'#?]+)')/g;
  for (const match of html.matchAll(attr)) {
    const path = match[1] || match[2];
    // Sin codificación: un nombre con % o \ podría ser un chunk del panel
    // disfrazado que el filtro por nombre no reconoce. Los assets reales
    // de Vite no lo necesitan; si apareciera uno, no se precachea y la
    // pareja cáscara+assets falla cerrada en vez de colarlo.
    if (path.includes('%') || path.includes('\\')) continue;
    if (LAZY_ADMIN_CHUNK.test(path)) continue;
    // Ni disfrazado: /assets/..%2fmanage%2f… no es un asset de entrada.
    let decoded = path.replace(/\\/g, '/');
    for (let i = 0; i < 3; i += 1) {
      try {
        const next = decodeURIComponent(decoded);
        if (next === decoded) break;
        decoded = next;
      } catch {
        break;
      }
    }
    if (hasSensitiveSegment(decoded.replace(/\\/g, '/').toLowerCase())) continue;
    urls.add(path);
  }
  return [...urls];
}

/* La cáscara de Vite siempre referencia su JS de entrada en /assets/*.
 * Sin ningún .js/.mjs detectado, el HTML no es la pareja esperada (o el
 * parseo falló): no se cachea un HTML que offline quedaría en blanco. */
function shellHasEntryScript(urls) {
  return urls.some((path) => /\.(?:js|mjs)$/i.test(path));
}

/* Deja en la caché de assets los chunks de entrada de esa cáscara, para que
 * abrir "/" offline no sea una pantalla en blanco por falta de JS/CSS.
 * Devuelve true solo si TODOS quedaron cacheados y válidos: quien guarda la
 * cáscara (install / refresco en navegación) debe exigir ese true para no
 * dejar un HTML nuevo huérfano de assets. Una entrada envenenada previa
 * (HTML bajo URL .js) no cuenta como válida: se descarta y se rebaja. */
async function cacheShellAssets(html) {
  const urls = shellAssetUrls(html);
  if (!shellHasEntryScript(urls)) return false;
  const cache = await caches.open(ASSETS_CACHE);
  const results = await Promise.all(
    urls.map(async (path) => {
      const cached = await cache.match(path);
      if (cached) {
        if (isCacheableAsset(path, cached)) return true;
        await cache.delete(path);
      }
      try {
        const response = await fetch(path);
        if (!isCacheableAsset(path, response)) return false;
        await cache.put(path, response);
        return true;
      } catch {
        return false;
      }
    }),
  );
  return results.every(Boolean);
}

/* Content-Type esperado de cada URL precacheada que no es asset con hash.
 * Sin esto, el fallback SPA (200 text/html) envenenaría la caché guardando
 * el HTML de la app como si fuera el manifest o un icono. */
function precacheContentTypeOk(pathname, response) {
  const mime = mimeEssence(response);
  if (pathname.endsWith('.webmanifest')) {
    return mime === 'application/manifest+json' || mime === 'application/json';
  }
  if (pathname.endsWith('.svg')) return mime === 'image/svg+xml';
  if (pathname.endsWith('.png')) return mime === 'image/png';
  if (pathname.endsWith('.jpg') || pathname.endsWith('.jpeg')) return mime === 'image/jpeg';
  if (pathname.endsWith('.webp')) return mime === 'image/webp';
  if (pathname.endsWith('.html')) return mime === 'text/html';
  return false;
}

self.addEventListener('install', (event) => {
  // Sin skipWaiting automático: la versión nueva espera a la siguiente
  // navegación para no mezclar HTML viejo con assets nuevos a media sesión.
  // Una UI futura puede pedir la activación inmediata con
  // registration.waiting.postMessage({ type: 'SKIP_WAITING' }); es seguro
  // para los chunks porque la caché de assets no se purga al activar.
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      // Cáscara fresca (no la de la caché HTTP) para que sus /assets/*
      // sean los del deploy que trae este SW. Si "/" no devuelve HTML
      // cacheable y sin redirección, la instalación falla y sigue mandando
      // el SW anterior con su cáscara y assets consistentes.
      const shell = await fetch('/', { cache: 'no-cache' });
      if (
        !isCacheableResponse(shell) ||
        shell.redirected ||
        mimeEssence(shell) !== 'text/html'
      ) {
        throw new Error('Cáscara "/" no cacheable; no se instala esta versión del SW.');
      }
      const html = await shell.clone().text();
      if (!isShellHtml(html)) {
        throw new Error('Cáscara "/" sin marcador de la app; no se instala esta versión del SW.');
      }
      // Primero los assets de entrada: la cáscara solo se guarda si su
      // pareja completa quedó cacheada. Si un asset ya no existe en el
      // origen (fallback SPA) o no hay red, esta versión no se instala y
      // el SW anterior sigue sirviendo su HTML viejo CON sus assets.
      if (!(await cacheShellAssets(html))) {
        throw new Error('Assets de la cáscara no cacheables; no se instala esta versión del SW.');
      }
      // /offline.html es crítico (es la respuesta honesta sin red) y se
      // valida por contenido: si el fallback SPA devolviera el HTML de la
      // app en su lugar, offline se fingiría la app en vez de avisar.
      const offline = await fetch('/offline.html', { cache: 'no-cache' });
      const offlineHtml = offline && offline.ok ? await offline.clone().text() : '';
      if (
        !isCacheableResponse(offline) ||
        offline.redirected ||
        !precacheContentTypeOk('/offline.html', offline) ||
        !offlineHtml.includes('Estás sin conexión')
      ) {
        throw new Error('/offline.html no válido; no se instala esta versión del SW.');
      }
      await cache.put('/', shell);
      await cache.put('/offline.html', offline);
      // Manifest e iconos: validados por Content-Type (nada de HTML del
      // fallback SPA disfrazado); si uno falla no se bloquea todo el SW.
      await Promise.all(
        PRECACHE_URLS.filter((url) => url !== '/' && url !== '/offline.html').map(async (url) => {
          try {
            const response = await fetch(url, { cache: 'no-cache' });
            if (
              isCacheableResponse(response) &&
              !response.redirected &&
              precacheContentTypeOk(url, response)
            ) {
              await cache.put(url, response);
            }
          } catch {
            /* best-effort: se reintenta vía runtime al pedirse con red */
          }
        }),
      );
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'SKIP_WAITING') return;
  // Solo una ventana de este origen puede pedir la activación inmediata
  // (la UI de actualización vive en la página, no en un worker).
  try {
    if (!event.source || new URL(event.source.url).origin !== self.location.origin) return;
    if (event.source.type && event.source.type !== 'window') return;
  } catch {
    return;
  }
  self.skipWaiting();
});

/* Antes de borrar cachés de versiones anteriores, rescata sus /assets/*
 * (chunks con hash, código público sin datos) a la caché de assets vigente:
 * así el salto desde la v1 —que guardaba los chunks en la runtime versionada—
 * no deja sin su chunk lazy a una pestaña abierta con el HTML viejo.
 * Entradas envenenadas (HTML bajo URL .js) no se migran. */
async function migrateAssetsAndPurge() {
  const assets = await caches.open(ASSETS_CACHE);
  for (const name of await caches.keys()) {
    if (!name.startsWith(PREFIX) || CURRENT_CACHES.includes(name)) continue;
    const old = await caches.open(name);
    for (const request of await old.keys()) {
      let url;
      try {
        url = new URL(request.url);
      } catch {
        continue;
      }
      if (url.origin !== self.location.origin || !url.pathname.startsWith('/assets/')) continue;
      if (url.search || url.pathname.includes('%') || url.pathname.includes('\\')) continue;
      if (hasSensitiveSegment(normalizedPathname(url))) continue;
      if (await assets.match(request)) continue;
      const response = await old.match(request);
      if (response && isCacheableAsset(url.pathname, response)) {
        await assets.put(request, response).catch(() => {});
      }
    }
    await caches.delete(name);
  }
  // Poda por antigüedad de inserción; el tope es alto para no tirar chunks
  // que una pestaña abierta de un deploy reciente aún pueda importar. Los
  // assets de entrada de la cáscara vigente nunca se podan (podrían ser los
  // más antiguos si llevan varios deploys sin cambiar, p. ej. react-vendor,
  // y podarlos dejaría la cáscara offline sin JS).
  const keys = await assets.keys();
  if (keys.length > MAX_ASSET_ENTRIES) {
    let protectedPaths = new Set();
    try {
      const shell = await (await caches.open(STATIC_CACHE)).match('/');
      if (shell) protectedPaths = new Set(shellAssetUrls(await shell.text()));
    } catch {
      /* sin cáscara legible: se poda solo por antigüedad */
    }
    const prunable = keys.filter((key) => {
      try {
        return !protectedPaths.has(new URL(key.url).pathname);
      } catch {
        return true;
      }
    });
    await Promise.all(
      prunable.slice(0, keys.length - MAX_ASSET_ENTRIES).map((key) => assets.delete(key)),
    );
  }
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        await migrateAssetsAndPurge();
      } finally {
        // Aunque la migración/poda falle (cuota, caché corrupta), la
        // versión nueva debe tomar control: si no, las pestañas abiertas
        // quedan con el SW viejo hasta la siguiente navegación y la UI
        // de actualización espera un controllerchange que no llega.
        await self.clients.claim();
      }
    })(),
  );
});

/* La cáscara cacheada se valida antes de servirla offline, igual que al
 * guardarla: una copia envenenada (HTML ajeno, no-store, Set-Cookie…) no
 * se sirve como si fuera la app. Se lee un clon; el original se entrega. */
async function isValidCachedShell(response) {
  if (
    !isCacheableResponse(response) ||
    response.redirected ||
    mimeEssence(response) !== 'text/html'
  ) {
    return false;
  }
  const html = await response.clone().text().catch(() => '');
  return isShellHtml(html);
}

async function handleNavigation(request, url, event) {
  try {
    const response = await fetch(request);
    // Solo la raíz pública refresca la cáscara cacheada, guardada bajo "/"
    // (sin query), y de paso deja cacheados sus assets de entrada.
    // /manage/<token> y /admin jamás escriben en caché.
    if (
      url.pathname === '/' &&
      request.cache !== 'no-store' &&
      !hasSensitiveQuery(url) &&
      isCacheableResponse(response) &&
      !response.redirected &&
      mimeEssence(response) === 'text/html'
    ) {
      const forCache = response.clone();
      event.waitUntil(
        (async () => {
          const html = await forCache.clone().text().catch(() => '');
          // HTML ajeno (mantenimiento/reto/login con 200): se entrega tal
          // cual vino de la red, pero no reemplaza la cáscara cacheada.
          if (!isShellHtml(html)) return;
          // Pareja cáscara+assets: solo se reemplaza la cáscara guardada
          // si todos sus assets de entrada quedaron cacheados; si no, se
          // conserva la pareja anterior completa para offline.
          if (!(await cacheShellAssets(html))) return;
          const cache = await caches.open(STATIC_CACHE);
          await cache.put('/', forCache);
        })().catch(() => {}),
      );
    }
    return response;
  } catch {
    // Sin red: rutas sensibles -> offline.html (nunca una copia guardada);
    // rutas públicas -> cáscara "/" si existe, si no offline.html. Todo lo
    // cacheado se valida antes de servirse (marcador + MIME + sin
    // no-store/Set-Cookie/redirección): una copia envenenada se borra y
    // se cae a la siguiente opción honesta, nunca se finge la app.
    const cache = await caches.open(STATIC_CACHE);
    const normalized = normalizedPathname(url);
    // Navegación directa a un archivo público precacheado (/offline.html,
    // manifest, iconos): se sirve su copia validada, no la cáscara.
    if (url.pathname !== '/' && PRECACHE_URLS.includes(url.pathname)) {
      const precached = await cache.match(url.pathname);
      if (precached) {
        if (await isValidPublicStatic(url.pathname, precached)) return precached;
        await cache.delete(url.pathname).catch(() => {});
      }
      // Sin copia válida de ese archivo no se sirve la cáscara en su
      // lugar (sería fingir otra página): directo a offline.html/503.
    } else if (!isSensitivePath(normalized) && !normalized.includes('%')) {
      // % residual tras decodificar = codificación sospechosa: offline.
      const shell = await cache.match('/', { ignoreSearch: true });
      if (shell) {
        if (await isValidCachedShell(shell)) return shell;
        await cache.delete('/').catch(() => {});
      }
    }
    // offline.html validado por marcador: primero la estática del
    // precache y luego cualquier caché (la runtime puede traer una
    // revalidación más nueva). Sin copia válida, 503 de texto honesto.
    const offlineCandidates = [
      await cache.match('/offline.html'),
      await caches.match('/offline.html'),
    ];
    for (const candidate of offlineCandidates) {
      if (candidate && (await isValidPublicStatic('/offline.html', candidate))) {
        return candidate;
      }
    }
    return new Response('Sin conexión. Inténtalo de nuevo cuando tengas internet.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
}

function chunkUnavailable() {
  // Falla honesta y no cacheable: el import() del chunk rechaza y la app
  // puede pedir recargar (deploy nuevo) o reintentar (sin red). Nunca se
  // entrega el HTML del fallback SPA disfrazado de JS/CSS.
  return new Response('Recurso no disponible. Recarga la página o revisa tu conexión.', {
    status: 504,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

async function handleStaticAsset(request, url, event) {
  // Assets con hash de Vite (incluidos chunks lazy): inmutables, cache-first.
  const cache = await caches.open(ASSETS_CACHE);
  const cached = await cache.match(request);
  if (cached) {
    if (isCacheableAsset(url.pathname, cached)) return cached;
    // Entrada envenenada por una versión anterior (HTML bajo URL .js,
    // Set-Cookie, redirigida…): se descarta y se va a la red.
    await cache.delete(request);
  }
  let response;
  try {
    response = await fetch(request);
  } catch {
    return chunkUnavailable();
  }
  if (response.status === 200 && !assetContentTypeOk(url.pathname, response)) {
    // 200 con tipo que no encaja = fallback SPA: ese chunk ya no existe en
    // el origen (deploy nuevo). No cachear, no entregar como asset.
    return chunkUnavailable();
  }
  if (isCacheableAsset(url.pathname, response)) {
    event.waitUntil(cache.put(request, response.clone()).catch(() => {}));
  }
  return response;
}

/* Validez de una respuesta pública cacheable. /offline.html comparte MIME
 * con el fallback SPA (text/html), así que además del tipo exacto se exige
 * su marcador de contenido, igual que en install: si no, una revalidación
 * runtime guardaría el HTML de la app como si fuera la pantalla offline. */
async function isValidPublicStatic(pathname, response) {
  if (
    !isCacheableResponse(response) ||
    response.redirected ||
    !precacheContentTypeOk(pathname, response)
  ) {
    return false;
  }
  if (pathname === '/offline.html') {
    const html = await response.clone().text().catch(() => '');
    if (!html.includes('Estás sin conexión')) return false;
  }
  return true;
}

async function handlePublicStatic(request, url, event) {
  // Solo URLs públicas conocidas (PRECACHE_URLS sin "/" + la variante de la
  // foto pedida): stale-while-revalidate. Se busca primero en runtime (lo
  // revalidado) y luego en la caché estática del precache: sin ese segundo
  // paso, lo precacheado al instalar nunca se serviría y offline daría 504.
  const cache = await caches.open(RUNTIME_CACHE);
  let cached = await cache.match(request);
  let cachedFrom = cache;
  if (!cached && PRECACHE_URLS.includes(url.pathname)) {
    const staticCache = await caches.open(STATIC_CACHE);
    cached = await staticCache.match(request);
    cachedFrom = staticCache;
  }
  if (cached && !(await isValidPublicStatic(url.pathname, cached))) {
    // Fallback SPA u otra entrada envenenada cacheada como imagen/manifest:
    // fuera, y se va a la red.
    await cachedFrom.delete(request);
    cached = undefined;
  }
  const network = fetch(request)
    .then(async (response) => {
      if ([401, 403, 404, 410].includes(response.status)) {
        // El origen retiró el recurso (p. ej. foto quitada): la copia
        // cacheada no debe seguir sirviéndose en visitas futuras.
        await cache.delete(request).catch(() => {});
        const staticCache = await caches.open(STATIC_CACHE);
        await staticCache.delete(request).catch(() => {});
        return response;
      }
      const cacheable = await isValidPublicStatic(url.pathname, response);
      if (cacheable) {
        // Si guardar falla (cuota, Vary:*…), la respuesta de red se
        // entrega igual: un fallo de caché no debe fingir un 504.
        await cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => cached);
  if (cached) {
    event.waitUntil(network.catch(() => {}));
    return cached;
  }
  const response = await network;
  if (response) return response;
  return new Response('Sin conexión.', {
    status: 504,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.headers.has('authorization') || request.headers.has('range')) return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;

  const normalized = normalizedPathname(url);

  // API: no interceptar. La red responde (o falla) tal cual, sin caché.
  if (normalized === '/api' || normalized.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request, url, event));
    return;
  }

  // Quien pide no guardar (cache:'no-store') va a red directa, y un
  // subrecurso con % o \ en la ruta también: ningún nombre cacheable
  // necesita codificación y así ningún disfraz entra a caché.
  if (request.cache === 'no-store') return;
  if (url.pathname.includes('%') || url.pathname.includes('\\')) return;

  // Subrecursos de rutas sensibles o con CUALQUIER query: red directa.
  // Lo cacheable (assets con hash, iconos, manifest, imágenes/fuentes) no
  // necesita query, y así ningún token —en la clave o en el valor de un
  // parámetro— puede quedar guardado en una clave de Cache Storage.
  // Ojo: el chunk lazy del admin vive en /assets/*, no en /admin, así que
  // sí entra por la rama de assets (es código público con hash, sin datos).
  if (isSensitivePath(normalized) || url.search) return;

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(handleStaticAsset(request, url, event));
    return;
  }

  if (
    (url.pathname !== '/' && PRECACHE_URLS.includes(url.pathname)) ||
    DOCTOR_PHOTO_URLS.has(url.pathname)
  ) {
    event.respondWith(handlePublicStatic(request, url, event));
  }
  // Todo lo demás (incluidas imágenes/fuentes same-origin fuera de la
  // allowlist): red directa, sin respondWith y sin caché.
});
