# PWA, accesibilidad y móvil — PANDITO MEDICAL AI

Alcance de esta sincronización: solo se editó `docs/PWA.md`; se leyó
el código vigente de `public/sw.js`, `index.html`,
`public/offline.html`, `public/manifest.webmanifest`,
`src/public/PublicApp.tsx` y `tests/qa-pwa.test.ts` como referencia,
sin tocarlos. **No se reconstruyó `dist/`, no se desplegó nada y no
se afirma repositorio, despliegue ni URL pública alguna** (sin repo,
sin D1/R2/Worker creados y sin URL viva; ver `docs/DEPLOY.md`):
cualquier rebuild anterior queda como registro histórico y la puerta
de rebuild/re-verificación sigue abierta (§4).

**Estado honesto de cierre:** la foto real sigue **sin publicar** y su
consentimiento está **por registrar**; la puerta **smoke 15/15 sigue
pendiente** sobre el árbol congelado. Esto no afirma repositorio,
despliegue ni URL.

**Sincronización 2026-12-07** (lectura contra el código vigente de
`public/sw.js`, `index.html`, `public/manifest.webmanifest` y
`src/public/PublicApp.tsx`, sobre la sincronización previa de
`public/offline.html`, `public/images/` y `src/main.tsx`; **sin
rebuild en esta pasada y sin afirmar ningún cierre activo, despliegue
ni URL**):

- **Demo no indexable:** `index.html` y `public/offline.html` traen
  `<meta name="robots" content="noindex,nofollow" />` porque la
  disponibilidad mostrada es de ejemplo. Retirarlo **solo** en
  producción validada, tras validar datos y disponibilidad reales;
  mientras sea demo se queda en ambas (§1/§4/§5).
- **Atajo «Agenda demo» a `/?reservar=1`:** es el **primer** shortcut
  del manifest: `name: «Agenda tu cita (demo)»`,
  `short_name: «Agenda demo»`, descripción «Abre la agenda de ejemplo
  de la demo; no confirma citas reales», icono PNG 192 y URL exacta
  `/?reservar=1`, sin tenant, servicio ni token quemados. Le siguen
  «Servicios» (`/#servicios`) y «Preguntas» (`/#faq`). La pública ya
  entiende ese deep link (`src/public/PublicApp.tsx`:
  `reservar=1` abre el modal de reserva al cargar los datos; al cerrar
  limpia `reservar`/`serviceId` de la URL para que recargar o
  compartir no lo reabra). Es un atajo de **demo**: la disponibilidad
  sigue siendo de ejemplo y abrirlo no confirma ninguna cita real.
  Con el SW v6, esa navegación (query no sensible) solo refresca la
  cáscara bajo la clave `/` **sin query** —ninguna clave de caché
  contiene `reservar` ni `?`—; sin red sirve la cáscara cacheada si
  existe o `/offline.html` si no, y agendar sigue necesitando red/API
  (§2/§5). Que Android muestre el atajo al mantener presionado el
  icono instalado **no** está probado en celular real (§4).
- **Guía de instalación ya en `index.html`:** ya no es un pendiente de
  código. Vive fuera de `#root` y de `src/*`: `<style
  data-install-guide>` en `<head>` + `<script data-install-guide>` al
  final del `<body>`, y solo actúa en la pública exacta `/` (nunca en
  `/admin` ni `/manage/<token>`; con `/?reservar=1` se oculta mientras
  el modal de reserva esté abierto). Dos caminos reales, sin botón
  muerto: si el navegador dispara `beforeinstallprompt`, lo guarda
  (`preventDefault`, sin duplicar el aviso nativo) y muestra «Instala
  la demo «Gineco Gto demo»» con botón «Instalar demo» que abre el
  diálogo nativo; aceptar (o `appinstalled`) retira la guía y guarda
  el descarte, rechazar en el diálogo la retira esa vez sin guardar
  descarte permanente. En Safari de iOS/iPadOS (excluye
  Chrome/Firefox/Edge/Opera de iOS) muestra tras la carga los pasos
  Compartir → «Añadir a pantalla de inicio». En cualquier otro
  navegador no muestra nada: no promete instalación donde no la hay.
  Se oculta si ya está instalada (`display-mode`
  standalone/minimal-ui/fullscreen o `navigator.standalone`, también
  por CSS), si la persona pulsa «Ahora no» (queda
  `localStorage['pandito-install-guide-dismissed'] = '1'`), mientras
  haya un diálogo modal visible o el aviso de actualización de
  `src/main.tsx`. En móvil sube por encima del CTA fijo con safe-area,
  botones ≥44px y foco visible; el texto se etiqueta como demo
  («la disponibilidad es de ejemplo y no confirma citas reales»). No
  hace red, no lee query/hash y solo guarda la clave de descarte.
  Hoy no hay CSP que la bloquee; si se añade una, su `<style>` y su
  `<script>` necesitan hash propio en `style-src`/`script-src` sin
  `'unsafe-inline'` global, recalculados sobre el `dist/index.html`
  servido (sobre el fuente actual, 2026-12-07: style
  `'sha256-6P8Sk2LNLPP6HGTSsC0yaiywyiSFprIKyqWA3qYyMRU='`, script
  `'sha256-lDfu8SrYZd1PBWZ4qH4OYsrFzc0TeZI2emFqWCfLyVY='`). Que la
  guía exista en código **no** prueba instalabilidad: falta la prueba
  en celular real (§4).
- **Service worker `VERSION = 'v6'`** (`pandito-medical-static-v6` /
  `pandito-medical-runtime-v6`; assets sin versión). Ningún subrecurso con
  query —cualquiera, no solo sensible— entra a caché; `/api`, `/manage/<token>`
  y `/admin*` nunca se cachean. Runtime con **allowlist**: solo
  `PRECACHE_URLS` (sin `/`) y las **4 variantes** de la foto de la
  doctora (`DOCTOR_PHOTO_URLS`); cualquier otra imagen/fuente
  same-origin va a red directa sin caché. La foto exige **esencia MIME
  exacta** por extensión (`.jpg`→`image/jpeg`, `.webp`→`image/webp`;
  los parámetros tras `;` no cuentan y un tipo disfrazado en un
  parámetro no pasa) y una
  revalidación 401/403/404/410 purga su copia de runtime y estática (§2).
  **Cambios v6:** el precache público excluye **todos** los chunks lazy
  del panel (`AdminApp`, `fullcalendar`, `Agenda`, `Dashboard`,
  `Patients`, `Services`, `Hours`, `Finance`, `SiteEditor`,
  `Conversations`, `System`) aunque un build futuro los meta como
  `modulepreload` en el HTML público; las rutas sensibles disfrazadas
  se detectan por **segmento exacto** `api`/`manage`/`admin`/`..` en
  **cualquier posición** de la ruta decodificada (fetch, navegación
  offline, assets de la cáscara y migración de cachés viejas); y la
  validez runtime de `/offline.html` exige marcador «Estás sin
  conexión» + esencia MIME exacta + sin redirección, tanto al leer la
  copia cacheada como al guardar la revalidación (§2).
- **Script inline de tema del admin + CSP:** `index.html` trae en
  `<head>` un script bloqueante `data-admin-theme-init` que adelanta el
  tema claro/oscuro **solo en `/admin`** (ruta normalizada como en
  `App.tsx`; pública y `/manage/<…>` quedan claras e intactas): lee
  `localStorage['pandito-admin-theme']` en allowlist (`dark`/`light`)
  o la preferencia del sistema, pone `.dark`, fondo inline
  (`#171210`/`#fffaf7`) y ajusta los meta `theme-color`/`color-scheme`;
  al montar `.pandito-admin` un observador retira el fondo inline. No
  lee query/hash ni hace red. **Hoy no hay CSP** (ni meta en
  `index.html`/`offline.html` ni cabecera del Worker, verificado por
  grep 2026-12-07), así que nada lo bloquea y el hash aún no aplica;
  si se añade CSP, este script necesita su hash en `script-src` sin
  `'unsafe-inline'` global. Hash calculado sobre el contenido exacto
  entre etiquetas en el `index.html` fuente (2026-12-07):
  `'sha256-TbDBAE4Lsw5fSKP5vbbMua/28t0f2ZTjNfslSD6u6BY='`; **antes de
  usarlo, recalcularlo sobre el `dist/index.html` servido tras el
  rebuild** (cualquier byte distinto cambia el hash; el `dist/` viejo
  en disco ni siquiera trae el script, verificado 2026-12-07) y probar
  primer paint del admin en claro y oscuro con la pública intacta. El
  script inline propio de `public/offline.html` (hoy solo el aviso
  `online`; «Reintentar» ya no depende de JS, ver abajo) necesitaría
  su propio hash si la CSP también cubre esa página:
  `'sha256-0P2UEehQtmH2wlXWogyBulD4gQ7UuunwsCkocNGSqiw='`
  sobre su contenido actual (recalculado 2026-12-07 tras pasar
  «Reintentar» a enlace), con la misma regla de recálculo.
- **Offline con llamada, sin WhatsApp:** `public/offline.html` trae
  `noindex,nofollow`, «Reintentar» como **enlace `href=""`** (recarga
  la URL actual: funciona **sin JavaScript**, reintenta la misma URL
  —p. ej. `/manage/<token>`— sin guardar el token en caché; ningún
  botón muerto), botón «Llamar al 956 509 1964»
  (`tel:+19565091964`, teléfono de contacto del consultorio) e «Ir al
  inicio», sin enlace ni botón de WhatsApp, y la nota «Demo de
  Ginecología Integral Gto: la disponibilidad es de ejemplo y esta
  página no confirma citas reales. Si necesitas contactar al
  consultorio, llama al 956 509 1964»: offline no promete foto ni
  cita (§5). Al volver la señal no recarga sola: avisa y la usuaria
  pulsa «Reintentar».
- **UI de actualización en `src/main.tsx`:** aviso «Hay una versión nueva» con
  «Actualizar» (envía `SKIP_WAITING` al worker en espera y recarga solo esa
  pestaña al `controllerchange`, con respaldo de recarga a los 4 s) y «Ahora
  no» (descarta ese worker sin recargar: no interrumpe una reserva en curso;
  una versión posterior vuelve a avisar). Sin `controller` no hay aviso
  (primera instalación) y otra pestaña activando la versión nueva no recarga
  esta (§2).
- **Manifest demo/iconos:** `name: «Ginecología Integral Gto (demo)»`,
  `short_name: «Gineco Gto demo»` y descripción honesta de demo con
  disponibilidad de ejemplo y datos ficticios; rosa palo
  (`theme_color: #b76e79`), loto abstracto **sin personas**, sin la
  foto de la doctora y **sin `screenshots`** (no se inventan capturas;
  manifest demo completo en lo demás, §1). Shortcuts: primero «Agenda
  demo» → `/?reservar=1`, luego «Servicios» (`/#servicios`) y
  «Preguntas» (`/#faq`). La instalabilidad sigue **no probada** en
  celular/dispositivo real ni sobre HTTPS (§4): no afirmar
  «instalable» ni que el atajo se vea en el lanzador.
- **Foto de la doctora (4 variantes same-origin, §1):**
  `public/images/dra-blanca-carranza-{720x880,900x1100}.{webp,jpg}`. El SW
  **no la precachea** (no está en `PRECACHE_URLS` ni entra como asset de la
  cáscara, que solo detecta `/assets/*`); la variante que el navegador
  pida con red y sin query se guarda en runtime
  (stale-while-revalidate, `pandito-medical-runtime-v6`, §2). Sin haberla
  pedido antes con red no hay foto offline: `offline.html` no la incluye
  ni la promete, y en la cáscara cacheada la UI cae a las iniciales si la
  imagen falla (§5).
- **Rebuild de `dist/` pendiente de re-verificar:** hubo un rebuild
  registrado el 2026-12-07, pero cambios posteriores en `index.html`
  (robots de demo y guía de instalación `data-install-guide`),
  `public/manifest.webmanifest` (atajo «Agenda demo» a
  `/?reservar=1`) y `public/sw.js` (SW v6: allowlist/esencia-MIME-exacta/purga, exclusión de chunks lazy del panel, segmento sensible en cualquier posición y validez runtime de `/offline.html`) reabren la
  puerta: en esta pasada **no** se reconstruyó `dist/` ni se afirma que
  el `dist/` existente refleje el código vigente (incluidos el atajo
  `/?reservar=1` y la guía de instalación). Antes de cualquier
  despliegue: rebuild y re-verificación completos (§4), sin afirmar
  despliegue ni URL.

Estados del checklist: ✅ hecho y verificable en este alcance · 🔎 verificar /
corregir fuera de este alcance (otro agente) · ⏳ pendiente de decisión o de datos reales.

## 1. Qué quedó instalado

| Archivo | Qué es |
|---|---|
| `public/manifest.webmanifest` | Verificado 2026-12-07: `id`/`scope`/`start_url` `/`, `display: standalone` con `display_override: [standalone, minimal-ui]`, `lang: es-MX`, `dir: ltr`, `orientation: any`, `theme_color: #b76e79` (rosa palo), `background_color: #fffaf7`, `name: «Ginecología Integral Gto (demo)»`, `short_name: «Gineco Gto demo»`, descripción honesta de demo con datos ficticios, categorías `medical/health/productivity`, `prefer_related_applications: false`, iconos `any`/`maskable`/`monochrome` (SVG + PNG 192/512 + maskable 512 declarados) y tres shortcuts en este orden: «Agenda tu cita (demo)» / `short_name: «Agenda demo»` → `/?reservar=1` exacto (descripción de demo que no confirma citas reales, icono PNG 192, sin tenant/servicio/token), «Ver servicios» / «Servicios» → `/#servicios` y «Preguntas frecuentes» / «Preguntas» → `/#faq`. `qa-pwa` verifica estáticamente que las anclas `#servicios`/`#faq` existen en `PublicApp` y que la única query permitida en un shortcut es `reservar`; que Android los muestre al mantener presionado el icono no está probado en celular real (§4). Sin `screenshots` (no se inventan capturas; ver §4). |
| `public/icons/icon.svg` | Icono principal vectorial: loto abstracto de 5 pétalos rosa palo/blush (`#b76e79`) con arco dorado, **sin personas** (igual que el resto de iconos y el manifest rosa palo). `purpose: any`, `sizes: any`. |
| `public/icons/icon-maskable.svg` | Mismo loto a sangre completa, arte al 76 % dentro de la zona segura maskable. |
| `public/icons/icon-monochrome.svg` | Silueta negra transparente (`purpose: monochrome` y `mask-icon` de Safari). |
| `public/icons/icon-192.png`, `icon-512.png` | Derivados PNG del SVG (instalabilidad en Chrome/Android exige 192 + 512 PNG; el SVG solo no basta en todos los navegadores). |
| `public/icons/icon-maskable-512.png` | Maskable PNG 512. |
| `public/icons/apple-touch-icon.png` | 180×180 para iOS (Safari no usa SVG como apple-touch-icon). |
| `public/favicon.svg` | Favicon vectorial (mismo loto). |
| `public/sw.js` | Service worker seguro `VERSION = 'v6'` (ver §2). Runtime con allowlist (`PRECACHE_URLS` sin `/` + 4 variantes de la foto), esencia MIME exacta por extensión y purga 401/403/404/410. No precachea la foto de la doctora ni ningún chunk lazy del panel (`AdminApp`, `fullcalendar`, `Agenda`, `Dashboard`, `Patients`, `Services`, `Hours`, `Finance`, `SiteEditor`, `Conversations`, `System`), ni aunque el HTML público los referencie como `modulepreload`. Rutas sensibles por segmento exacto `api`/`manage`/`admin`/`..` en cualquier posición de la ruta decodificada. Validez de `/offline.html` (install y runtime): marcador «Estás sin conexión» + MIME exacto + sin redirección. |
| `public/offline.html` | Página offline autocontenida (sin assets externos; con su script inline solo de aviso `online`, cuyo hash CSP —si se añade CSP— está en la sincronización de arriba), es-MX, con `<meta name="robots" content="noindex,nofollow" />` y título «Sin conexión — Ginecología Integral Gto (demo)»: «Reintentar» como enlace `href=""` que recarga la URL actual y funciona sin JS, sin guardar token en caché (al volver la señal solo avisa; **no recarga sola**), botón «Llamar al 956 509 1964» (`href="tel:+19565091964"`) e «Ir al inicio». **Sin WhatsApp offline** (ningún enlace `wa.me`) y **sin la foto de la doctora** (solo el loto SVG inline): la página offline no promete foto. Nota visible: «Demo de Ginecología Integral Gto: la disponibilidad es de ejemplo y esta página no confirma citas reales. Si necesitas contactar al consultorio, llama al 956 509 1964» (§5). |
| `public/images/dra-blanca-carranza-720x880.webp` (35,490 B), `-720x880.jpg` (76,206 B), `-900x1100.webp` (49,120 B), `-900x1100.jpg` (111,228 B) | Foto real de la Dra. Blanca Carranza, 4 variantes same-origin verificadas 2026-12-07 (dimensiones reales 720×880 y 900×1100; sin original pesado en `public/`). La pública la sirve con `<picture>`: WebP `720w/900w` y JPG de respaldo `720w/900w`, `alt` con el nombre de la doctora y caída a iniciales si la imagen falla (`DoctorPhoto` en `src/public/PublicApp.tsx`; rutas en `DEMO_DOCTOR_PHOTO`, `src/public/data.ts`). **No precacheada por el SW**: solo entra a caché runtime la variante pedida con red, sin query y con esencia MIME exacta por extensión; una revalidación 401/403/404/410 purga la copia (§2). Que existan en `public/images/` no afirma build vigente ni despliegue (§4). |
| `index.html` | `lang="es-MX"`, **robots de demo `noindex,nofollow`** (retirar solo en producción validada, con datos y disponibilidad reales validados; mientras la disponibilidad sea de ejemplo no se indexa como consultorio real), viewport con `viewport-fit=cover` **sin** bloquear zoom, `theme-color #b76e79` y `color-scheme: light` iniciales (el script inline `data-admin-theme-init` los cambia a `#171210`/`#fffaf7` y `dark`/`light` **solo en `/admin`** según tema guardado o del sistema, para el primer paint sin destello; pública y `/manage` siempre claras; hoy sin CSP que lo bloquee y con hash `script-src` documentado arriba si se añade una), metas Apple/mobile-web-app (título iOS «Gineco Gto demo», alineado con el manifest), preload WebP de la foto solo en escritorio (`media="(min-width: 1024px)"`, `imagesrcset` 720w/900w), OG/Twitter con `og:image`/`twitter:image` = JPG 900×1100 same-origin, JSON-LD con `telephone: 956 509 1964` e `image` de la foto, favicon + apple-touch + mask-icon, `<noscript>` en español y **guía de instalación** (`<style>` + `<script data-install-guide>` fuera de `#root`, solo en `/`): botón «Instalar demo» desde `beforeinstallprompt` donde el navegador lo ofrece, pasos Compartir → «Añadir a pantalla de inicio» en Safari iOS/iPadOS, nada en otros navegadores; oculta si ya está instalada, tras «Ahora no» (descarte en `localStorage`), con modal abierto o con el aviso de actualización; texto honesto de demo y hashes CSP de su style/script en la sincronización inicial. |

Regenerar los PNG tras cambiar un SVG (sin instalar nada; `sharp` ya viene
transitivo en `node_modules` — no es dependencia declarada, solo herramienta local):

```bash
node -e "const s=require('sharp'),f=require('fs');(async()=>{for(const [a,b,n] of [['public/icons/icon.svg','public/icons/icon-192.png',192],['public/icons/icon.svg','public/icons/icon-512.png',512],['public/icons/icon-maskable.svg','public/icons/icon-maskable-512.png',512],['public/icons/icon-maskable.svg','public/icons/apple-touch-icon.png',180]])await s(f.readFileSync(a),{density:300}).resize(n,n).png().toFile(b)})()"
```

Y subir `VERSION` en `public/sw.js` para purgar las cachés anteriores.

## 2. Service worker: registro y reglas de seguridad

### Registro (`src/main.tsx`, verificado 2026-12-07)

- ✅ Solo en producción (`import.meta.env.PROD`) y si el navegador soporta
  service workers (`'serviceWorker' in navigator`); en dev **no** se registra,
  así que ahí no hay modo offline que probar.
- ✅ Se registra tras el evento `load`, con
  `navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })`.
  `updateViaCache: 'none'` hace que las comprobaciones de actualización del
  propio `/sw.js` ignoren la caché HTTP, para que una versión nueva no quede
  atrapada ahí. **No** fuerza la activación por sí solo: el SW no hace
  `skipWaiting` automático; la activación la pide la UI de actualización de
  `src/main.tsx` (abajo).
- ✅ Si el registro rechaza (p. ej. `/sw.js` ausente en el despliegue), solo se
  avisa por consola (`console.warn`) y la app sigue sin PWA/offline; no hay
  aviso visible para la usuaria ni reintento. No se finge que quedó registrado.

### UI de actualización (`src/main.tsx`, verificado 2026-12-07)

- ✅ Aviso «Hay una versión nueva» (`role="status"`, botones ≥44px, safe-area
  inferior) cuando hay worker en espera **y** ya existe `controller`: al
  registrar (worker esperando desde antes) o vía `updatefound` →
  `statechange` a `installed`. Sin `controller` es primera instalación y no
  se avisa. Al volver a la pestaña (`visibilitychange` a visible) se llama
  `registration.update()`; sin red rechaza en silencio y se reintenta al
  volver.
- ✅ «Actualizar»: envía `postMessage({ type: 'SKIP_WAITING' })` al worker en
  espera, deshabilita los botones («Actualizando…») y recarga **solo esa
  pestaña** al llegar `controllerchange`; si no llega en 4 s, recarga de
  todos modos (navegación network-first trae la cáscara vigente). Si el worker
  ya activó desde otra pestaña, recarga igual: el botón no queda muerto. El
  texto avisa que la página se recargará y pide terminar/guardar lo que se
  esté haciendo.
- ✅ «Ahora no»: descarta **ese** worker concreto y cierra el aviso **sin
  recargar**, así no se interrumpe una reserva ni un formulario en curso; una
  versión posterior vuelve a avisar. Si otra pestaña activa la versión nueva,
  esta no se recarga sola (solo recarga la que pidió actualizar; la caché de
  assets con hash sobrevive y `/api/*` nunca se cachea).
- ⚠️ No probado en navegador/dispositivo real en esta pasada: es verificación
  en código, igual que la instalabilidad (§4).

### Reglas de caché (`public/sw.js`)

Regla dura: **nunca se cachea nada sensible** — ni datos de pacientes, ni tokens,
ni respuestas de la API, ni el HTML del panel. Matiz honesto: el **código**
estático público con hash (los chunks lazy del panel: `AdminApp-*`,
`fullcalendar-*`, `Agenda-*`, `Dashboard-*`, `Patients-*`, `Services-*`,
`Hours-*`, `Finance-*`, `SiteEditor-*`, `Conversations-*`, `System-*`,
que **no se precachean** para la pública pero sí pueden cachearse al
pedirse de verdad) y los
estáticos públicos de la allowlist (iconos, manifest y las 4 variantes
de la foto, **sin query**) sí pueden quedar en caché aunque se pidan
estando en el admin; cualquier otra imagen/fuente same-origin va a red
directa sin caché. Son archivos públicos sin datos, no respuestas del
panel ni de la API.

| Petición | Tratamiento |
|---|---|
| `/api` y `/api/*` (cualquier método) | **No se intercepta** (`return` sin `respondWith`; los no-GET salen antes por la regla de método): red directa, errores reales que llegan tal cual al código que hizo el `fetch`, cero caché. Cómo muestra ese error cada pantalla no se verificó en esta pasada. |
| Navegación a `/manage` o `/manage/<token>` | Red primero; la respuesta **jamás** se guarda (solo `/` refresca la cáscara) y la URL con token jamás entra a Cache Storage. Sin red → `/offline.html` cacheado; si ni eso estuviera en caché, texto plano `503` «Sin conexión…». Nunca una copia guardada de la cita. |
| Navegación a `/admin` o `/admin/*` | Igual: el HTML nunca se cachea; sin red → `/offline.html` (o el `503` de texto si no estuviera cacheado), **aunque** el chunk `AdminApp-*.js` ya esté en la caché de assets. El panel no abre offline por navegación. |
| Subrecurso bajo ruta sensible (`/api/*`, `/manage/*`, `/admin/*` sin ser navegación, **o con segmento exacto `api`/`manage`/`admin`/`..` en cualquier posición**: `/foo/admin/…`, `/assets/..%2fmanage%2f<token>.js`) | Red directa sin caché, sin `respondWith`. Ojo: el chunk del admin no vive bajo `/admin` sino en `/assets/*` y su nombre (`AdminApp-…`) no es el segmento exacto `admin`, por eso entra por la rama de assets (código público con hash). |
| **Cualquier subrecurso con query** (`url.search` no vacío, sea cual sea el parámetro: sensible o inocente tipo `?next=`/`?v=`) | Red directa sin caché: ningún token —en la clave o escondido en el valor de un parámetro inocente— puede quedar guardado en una clave de Cache Storage; los assets con hash e iconos no necesitan query. La migración de `activate` tampoco rescata `/assets/*` con query. |
| Navegación a `/` con query | Con query sensible (`token`/`manageToken`/`access_token`/cualquier clave con `token`, `secret`, `signature`, `session`, `password`, `apikey`/`api_key`, más `code`/`auth`/`sig`/`jwt`/`key` exactos) **no** refresca la cáscara. Con query no sensible (p. ej. `utm…` o el atajo de agenda `/?reservar=1`) sí la refresca, guardada bajo la clave `/` sin query: ninguna clave contiene `reservar` ni `?`. Sin red, `/?reservar=1` recibe la cáscara cacheada si existe o `/offline.html` si no (o el `503` de texto si tampoco estuviera); abrir el modal desde la cáscara no agenda offline, porque `/api/*` no se cachea. |
| Ruta sensible disfrazada (`/ADMIN`, `/%61dmin`, `/api%2F…`, `/x/..%2fadmin`, `/assets/%2e%2e%2fapi%2f…`) | La ruta se normaliza (barras invertidas a `/`, decodificación repetida con tope 3, minúsculas) y cuenta como sensible si **algún segmento exacto** es `api`, `manage`, `admin` o `..`, en cualquier posición —no solo como prefijo—. Aplica en el fetch de subrecursos (red directa), en la navegación offline (se sirve `/offline.html`, nunca la cáscara), al detectar assets de la cáscara (esos `src`/`href` se descartan del precache) y en la migración de cachés viejas (no se rescatan). Falla cerrado: una ruta pública con `%2F` en el nombre simplemente no se cachea. |
| No-GET, cross-origin, `Authorization`, `Range` | No se tocan. |
| Respuesta no-200, opaca o con `Set-Cookie` | No se cachea. Cáscara/precache además exigen respuesta **sin redirección**. |
| Navegación pública (`/`, rutas públicas) | Red primero; solo `/` sin query sensible refresca la cáscara guardada bajo la clave `/` (sin query) y de paso cachea los assets de entrada que referencia su HTML. Sin red → cáscara `/` si existe; si no, `/offline.html`; si tampoco, texto plano `503`. Otras rutas públicas no guardan su propio HTML: offline reciben la cáscara `/`. |
| `/assets/*` (hash de Vite, incl. chunks lazy) | Cache-first (inmutables) en la caché **sin versión** `pandito-medical-assets`: chunks viejos y nuevos conviven por su hash. Solo se cachea si el `Content-Type` encaja con la extensión (JS/CSS estrictos; resto, que no sea HTML). |
| Chunk que ya no existe en el origen (deploy nuevo) | Si el origen responde `200` con un `Content-Type` que no encaja con la extensión (p. ej. el fallback SPA devolviendo HTML para un `/assets/*.js` borrado), el SW **no** lo cachea ni lo entrega como JS: responde `504` `no-store` para que el `import()` rechace limpio. Una entrada envenenada así por una versión anterior se descarta al leerla. |
| Chunk lazy nunca bajado y sin red | `504` honesto (no se inventa el panel offline). El rechazo lo maneja `src/App.tsx` solo para el `import()` de `AdminApp` (ver «Rechazo del import lazy» abajo); no hay un manejador general para otros chunks lazy. |
| **Allowlist runtime:** `PRECACHE_URLS` (sin `/`: manifest, favicon, iconos, `/offline.html`) + las **4 variantes** de la foto (`DOCTOR_PHOTO_URLS`), todo **sin query** | Stale-while-revalidate en `pandito-medical-runtime-v6` (runtime primero; precache estático después solo para URLs de `PRECACHE_URLS`, así lo precacheado se sirve offline). **Nada más entra a runtime:** cualquier otra imagen/fuente same-origin fuera de la allowlist va a red directa, sin `respondWith` y sin caché (las fuentes del build viven en `/assets/*`). Para cachear se exige respuesta 200 `basic`, sin `Set-Cookie`, sin redirección y con **esencia MIME exacta por extensión** (`precacheContentTypeOk` + `mimeEssence`: se compara la esencia completa antes de `;`, en minúsculas; `.jpg`/`.jpeg`→`image/jpeg`, `.webp`→`image/webp`, `.png`→`image/png`, `.svg`→`image/svg+xml`, manifest→`application/manifest+json`/`application/json`, `.html`→`text/html`; `text/html; x=image/jpeg` o `image/jpeg-malicioso` no pasan); el HTML del fallback SPA nunca se cachea como imagen/manifest y una entrada cacheada que no cumpla se descarta al leerla. **`/offline.html` en runtime** (`isValidPublicStatic`): como comparte `text/html` con el fallback SPA, además de la esencia MIME exacta y de no venir redirigida exige el marcador «Estás sin conexión», **tanto al leer** la copia cacheada (una copia envenenada con el HTML de la app se descarta) **como al guardar** la respuesta de la revalidación (el HTML de la app nunca sustituye a la pantalla offline en caché); la misma validez se exige en el install. **Purga por retiro:** si al revalidar el origen responde **401, 403, 404 o 410**, el SW borra esa URL de la caché runtime **y** de la estática para visitas futuras (si había copia, esa visita puede servirla mientras revalida en segundo plano; sin copia, se devuelve la respuesta de error tal cual). **Foto de la doctora:** no está en `PRECACHE_URLS`, así que **no se precachea al instalar**; entra a runtime solo la variante concreta que el navegador pida de verdad (GET same-origin sin query, sin `Authorization`/`Range`), no las 4. Con query, cross-origin o sin haberla pedido con red: no hay copia y sin red el SW responde `504` «Sin conexión.»; la UI muestra las iniciales (§5). Una URL de foto `https://` externa (settings/editor) es cross-origin y el SW ni la intercepta. |
| Todo lo demás (incl. `/sw.js`) | Red directa. |

- Precache al instalar: `/` (fetch fresco con `cache: 'no-cache'`; si no
  devuelve HTML cacheable y sin redirección, la instalación falla y sigue
  el SW anterior), `/offline.html` (fetch `no-cache`, validado por contenido
  —marcador «Estás sin conexión»—, esencia MIME exacta `text/html` y
  sin redirección, para que el fallback SPA no lo sustituya por el
  HTML de la app; si no valida, la instalación también falla), manifest,
  favicon e iconos de `PRECACHE_URLS` (validados por `Content-Type`, nada de
  HTML disfrazado; best-effort: si uno falla no bloquea el SW y puede faltar
  en caché hasta pedirse con red), **más los assets de entrada referenciados
  por el HTML de la cáscara** para que abrir `/` offline no sea pantalla en
  blanco. Nada de datos, nada de `/admin`, nada de `/manage` y **nada de la foto de la doctora** (`/images/dra-blanca-carranza-*` no está en `PRECACHE_URLS` y `shellAssetUrls` solo detecta `/assets/*`, así que ni el preload ni el `<picture>` la meten al precache) en el precache.
  Cómo se detectan esos assets, tal como está el código: se buscan en el HTML
  atributos `src="/assets/…"` o `href="/assets/…"` con comillas dobles o
  simples y sin query ni fragmento (`shellAssetUrls`), descartando los
  chunks lazy del panel (abajo) y cualquier ruta con segmento sensible
  disfrazado (`/assets/..%2fmanage%2f…`). Un asset referenciado
  en otro formato (URL absoluta, con `?v=`) **no** se detecta ni se
  precachea; y además se exige al menos un `.js`/`.mjs` detectado
  (`shellHasEntryScript`): sin script de entrada detectable,
  `cacheShellAssets` devuelve `false`, la cáscara no se guarda y la
  instalación de esa versión falla. Así que «la cáscara arranca offline»
  depende de que el HTML servido siga referenciando su entrada así; que el
  `dist/` existente lo haga está por re-verificar tras el rebuild (§4).
- **Cáscara y assets detectados van en pareja**: al instalar se cachean
  primero los assets de entrada detectados en el HTML y la cáscara solo se
  guarda si **todos** quedaron cacheados y válidos; si uno ya no existe en
  el origen o no hay red, la instalación de esa versión falla y el SW
  anterior sigue sirviendo su HTML viejo **con** sus assets. Igual al
  refrescar la cáscara en una navegación a `/`: si los assets nuevos
  detectados no se pueden cachear, se conserva la pareja anterior completa.
  Para los assets detectados no se sirve offline un HTML cuyos assets fueron
  borrados; los no detectados por formato (arriba) quedan fuera de esta
  garantía.
- **Los chunks lazy del panel no se precachean**: `PRECACHE_URLS` no los
  incluye y, de los assets referenciados por el HTML de la cáscara, se
  excluyen los que casan con
  `/^\/assets\/(?:adminapp|fullcalendar|agenda|conversations|dashboard|finance|hours|patients|services|siteeditor|system)[-.]/i`
  (`LAZY_ADMIN_CHUNK`, sin distinguir mayúsculas): `AdminApp`,
  `fullcalendar`, `Agenda`, `Dashboard`, `Patients`, `Services`,
  `Hours`, `Finance`, `SiteEditor`, `Conversations` y `System`, aunque
  un build futuro los meta como `modulepreload` en el HTML público.
  Límite honesto: la exclusión es por nombre y lista cerrada; si un
  chunk del panel se renombrara (o apareciera una vista nueva no
  listada) y el HTML público lo referenciara, sí se precachearía: al
  añadir una vista lazy del panel hay que sumarla a `LAZY_ADMIN_CHUNK`.
  Otros chunks lazy no del panel que el HTML referencie sí entran como
  «entrada». Los chunks del panel se cachean la primera vez que se
  piden con red, como cualquier `/assets/*`: es código público con
  hash, sin datos. Lo que nunca se cachea es el HTML de `/admin`
  ni sus respuestas de API. (Que el HTML público del build no referencie
  chunks del panel se re-verifica tras el rebuild pendiente, §4.
  En `src/App.tsx` `AdminApp` entra por `lazy()` + `import()` solo en ruta
  `/admin`, y `PublicApp` por import estático.)
- Cachés: `pandito-medical-static-v6` / `pandito-medical-runtime-v6`
  (`VERSION = 'v6'` en `public/sw.js`, verificado 2026-12-07; versionadas;
  subir `VERSION` al cambiar
  cáscara/offline/iconos o la lógica del SW) y `pandito-medical-assets`
  (**sin versión a propósito**). Al activar, antes de borrar las
  `pandito-medical-*` que no sean las actuales, se rescatan sus `/assets/*`
  válidos a la caché de assets (migración desde la v1, que guardaba chunks
  en la runtime versionada; no se migran entradas envenenadas, con
  query ni con segmento sensible exacto `api`/`manage`/`admin`/`..` en
  cualquier posición de la ruta decodificada, p. ej.
  `/assets/..%2fmanage%2f<token>.js` de una caché vieja).
  La caché de assets se poda a 120 entradas (las más antiguas) solo al
  activar, protegiendo los assets de entrada **detectados** en la cáscara
  vigente guardada en la caché estática (podrían ser los más antiguos, p. ej.
  un vendor sin cambios; si la cáscara no se puede leer, se poda solo por
  antigüedad).
- **Actualización sin romper chunks viejos**: como la caché de assets no se
  purga al activar, una pestaña abierta con el HTML de un deploy anterior
  puede seguir importando su chunk lazy ya cacheado aunque haya SW/deploy
  nuevo. Si ese chunk nunca se bajó y el origen ya no lo tiene (o no hay
  red), el `504` anterior hace que el `import()` rechace; para `AdminApp`
  ese rechazo ya se maneja en `src/App.tsx` (abajo).
- **Sin `skipWaiting` automático**: la versión nueva espera para no mezclar
  HTML viejo con assets nuevos a media sesión. El SW escucha
  `postMessage({ type: 'SKIP_WAITING' })` y la UI de `src/main.tsx` ya lo
  envía solo cuando la usuaria pulsa «Actualizar» («Ahora no» no recarga ni
  interrumpe una reserva; ver «UI de actualización» arriba).
- El SW no guarda nada en `localStorage`/IndexedDB y no lee cookies. (La app
  sí usa `sessionStorage` para la marca anti-loop del chunk del admin, abajo;
  no guarda ahí datos de citas ni tokens.)

### Rechazo del `import()` lazy del admin (`src/App.tsx`, verificado 2026-12-07)

- ✅ `AdminApp` se carga con `lazy()` y el `import('./admin/AdminApp')` solo
  se dispara al renderizar en ruta `/admin` o `/admin/*`; la pública no
  descarga ese chunk por esta vía.
- ✅ Si el `import()` rechaza (chunk `504` tras un deploy, hash viejo o sin
  red) y es la primera vez en la sesión, se marca
  `sessionStorage['pandito-admin-chunk-reload'] = '1'` y se hace **una**
  recarga automática completa (`location.reload()`) para traer el HTML y los
  hashes vigentes; mientras recarga se queda el fallback de `Suspense`
  («Cargando panel…»). Si el import luego carga bien, la marca se borra, así
  un deploy futuro puede volver a recargar una vez.
- ✅ Si el `import()` vuelve a rechazar ya con la marca puesta, el error llega
  al `AdminErrorBoundary`: muestra «No se pudo cargar el panel», explica que
  puede ser una actualización o la conexión y ofrece botón «Recargar» (borra
  la marca y recarga). No es pantalla en blanco y no finge que el panel
  funciona offline. No hay reintento del import en sitio: todo reintento es
  recarga completa de la página.
- ⚠️ Límite honesto: si `sessionStorage` no está disponible, el código no
  recarga automáticamente (sin marca no puede garantizar anti-loop) y va
  directo al `AdminErrorBoundary`, pero el texto de ese aviso dice «Ya se
  intentó recargar una vez automáticamente», que en ese caso **no** es
  cierto. Corregir el texto o el flujo es cambio en `src/App.tsx`, fuera de
  este alcance: queda como 🔎 en §4.
- Alcance real: esto cubre solo el chunk de `AdminApp`. No hay en
  `src/App.tsx` un manejador equivalente para otros `import()` lazy ni para
  fallos de los assets de entrada de la pública (si el JS de entrada no
  baja, `App.tsx` ni siquiera llega a ejecutarse).
- Interacción con offline: navegando a `/admin` sin red, el SW responde
  `/offline.html` y `App.tsx` no se ejecuta, así que ni la recarga única ni
  el `AdminErrorBoundary` aparecen en ese caso; aparecen cuando la
  navegación sí trajo el HTML pero el chunk falla (deploy nuevo, red que se
  cae a mitad, `504` del SW).

Verificación automática vigente (2026-12-07): **`qa-pwa` 46/46**
(`tests/qa-pwa.test.ts`, harness Node con Cache Storage/fetch
simulados y lectura estática; **no es prueba en navegador/dispositivo
real**, que sigue pendiente, §4). Cubre, entre otros: `VERSION = 'v6'`
y precache sin foto ni rutas sensibles; install con cáscara+offline+
iconos dejando fuera los chunks lazy del panel aunque el HTML los
referencie como `modulepreload`, y fallando cerrado si `/` no es la
cáscara (`id="root"`) o un asset de entrada devuelve el fallback SPA;
`/api` nunca interceptado (también codificado/mayúsculas); ningún
subrecurso con query interceptado ni cacheado; navegación a
`/manage/<token>` y `/admin` sin red → `/offline.html` sin dejar
claves; refresco de cáscara en `/` sin precachear el panel; foto solo
runtime por allowlist sin query con MIME exacto y purga
401/403/404/410; chunk borrado → `504` sin envenenar; no-GET/
`Authorization`/`Range`/cross-origin intactos; migración de cachés
viejas rescatando `/assets/*` válidos y descartando los disfrazados
con segmento sensible; ruta sensible disfrazada como segmento tras
`/assets/` (y navegación disfrazada sin red → offline, nunca la
cáscara); revalidación runtime de `/offline.html` exigiendo su
marcador, no solo `text/html`; offline honesto con «Reintentar» como
enlace a la URL actual (funciona sin JS), `noindex,nofollow`, llamada
al 956 509 1964 y sin WhatsApp/`wa.me`; manifest demo completo sin
`screenshots`, con el atajo «Agenda demo» primero y URL exacta
`/?reservar=1` (sin tenant/servicio/token, anclas de los otros
shortcuts existentes), y ese atajo con red refrescando solo la
cáscara `/` sin query y sin red cayendo a cáscara u offline honesto
sin guardar la query. La guía de instalación de `index.html` **no**
tiene cobertura en `qa-pwa`: quedó verificada solo por lectura de
código en esta pasada. El harness anterior de 32/32 (y antes 19/19 +
2/2) queda como registro **histórico** de su momento, ya no vigente.
La instalabilidad, la guía y el atajo siguen **no probados** en
celular/dispositivo real ni sobre HTTPS (§4).
**Sin rebuild en esta pasada:** no se afirma que el `dist/` existente
refleje el `index.html` con `noindex,nofollow` y guía de instalación,
el manifest con el atajo `/?reservar=1`, el `public/sw.js` v6
ni el `public/offline.html` con «Reintentar» enlace; rebuild y
re-verificación quedan pendientes antes de cualquier despliegue (§4),
y no se afirma despliegue ni URL.

Verificación manual pendiente en navegador real (DevTools → Application →
Cache Storage): navegar a `/manage/<token-de-prueba>` y a `/admin`, usar la
app, y confirmar que **ninguna** clave de caché contiene `/api/`, `/manage/`
ni el token (el chunk `/assets/AdminApp-*.js` sí puede estar: es código, no
datos). Luego Network → Offline y recargar: `/` debería abrir la cáscara y
arrancar si sus assets de entrada quedaron cacheados como pareja,
`/manage/...` y `/admin` deberían mostrar la página offline. Prueba de
actualización: con la app abierta y el admin ya visitado, desplegar una
versión nueva y, sin recargar, volver a entrar al admin en la pestaña vieja:
debería cargar su chunk desde `pandito-medical-assets`; y con el chunk sin
cachear y ya borrado del origen, debería verse la recarga única y, si
persiste, el aviso «No se pudo cargar el panel» con botón «Recargar».
Probar también una ruta disfrazada (p. ej. `/x/..%2fadmin` sin red:
debe dar la página offline, nunca la cáscara) y «Reintentar» con
JavaScript desactivado (enlace `href=""`: recarga la URL actual).
Prueba del aviso de actualización: con una pestaña controlada abierta y una
versión nueva en espera, debe aparecer «Hay una versión nueva» con
«Actualizar»/«Ahora no»; «Ahora no» lo cierra sin recargar (la reserva en
curso sigue intacta) y «Actualizar» envía `SKIP_WAITING` y recarga solo esa
pestaña. Prueba de instalación/atajo en celular real (pendiente, §4): en
Android, que la guía ofrezca «Instalar demo» solo si el navegador dispara
`beforeinstallprompt`, que al instalar y mantener presionado el icono
aparezca «Agenda demo» y abra `/?reservar=1` con el modal de reserva (y
«Servicios»/«Preguntas» a sus anclas); en iOS Safari, que la guía dé los
pasos Compartir → «Añadir a pantalla de inicio» y que ya instalada
(standalone) no vuelva a mostrarse; en ambos, «Ahora no» no resucita, la
guía no tapa el modal de reserva ni el aviso de actualización y no
aparece en `/admin` ni `/manage/<token>`. Sin probar aún en navegador ni
celular real.

## 3. Checklist de accesibilidad (WCAG 2.2 AA como meta)

### Hecho en este alcance
- [x] `lang="es-MX"` en `index.html` y en `offline.html`; manifest `lang: es-MX`.
- [x] Zoom permitido: viewport sin `maximum-scale` ni `user-scalable=no` (1.4.4 / 1.4.10).
- [x] `theme-color` rosa palo `#b76e79` coherente en manifest, `index.html` (valor inicial) y offline; en `/admin` el script inline de tema lo ajusta a `#171210` (oscuro) o `#fffaf7` (claro) junto con `color-scheme`.
- [x] Página offline: un solo `h1`, «Reintentar» como enlace `href=""`
      que funciona sin JavaScript (sin botones muertos), foco visible
      (`:focus-visible` 3px), objetivos
      táctiles ≥ 48px, respeta `prefers-reduced-motion`, safe-areas con `env()`,
      texto de error en lenguaje claro y sin culpar a la usuaria.
- [x] Iconos con `<title>`/`aria-label` en el SVG; el loto es decorativo en offline
      (`aria-hidden="true"`, `focusable="false"`).
- [x] `<noscript>` con explicación en español.
- [x] Guía de instalación (`data-install-guide` en `index.html`):
      `role="region"` con `aria-label`, botones ≥44px con foco visible
      (`:focus-visible` 3px), sin animación que apagar con
      `prefers-reduced-motion`, safe-areas con `env()` y sobre el CTA
      fijo móvil sin tapar el modal de reserva (se oculta con diálogo
      abierto). Verificado en código, no con lector de pantalla ni en
      celular real (§4).

### Contraste medido (sobre fondo `#fffaf7`, calculado 2026-12-07)
| Color | Uso | Ratio | Veredicto |
|---|---|---|---|
| `#2b2320` (ink) | texto principal | 14.86:1 | ✅ AAA |
| `#8a4b58` | enlaces/texto rosa oscuro | 6.28:1 | ✅ AA (5.19:1 sobre blush `#f3e2e0`) |
| `#a55e6a` | fondo botón primario (blanco encima) / texto | 4.76:1 / 4.60:1 | ✅ AA justo; no bajar el tamaño |
| ink al 65 % (`#756e6b` aprox.) | texto secundario | 4.83:1 | ✅ AA justo; no usar opacidades menores para texto |
| `#b76e79` (rose-dust) | tema, bordes, iconos grandes | 3.67:1 | ⚠️ Solo texto grande (≥24px o 19px bold) y componentes UI; **nunca texto normal** |
| `#c9a86a` (gold-soft) | acentos | 2.18:1 | ⚠️ Solo decorativo; nunca texto ni iconos informativos |

### A verificar / corregir fuera de este alcance (`src/*`)
- [x] Enlace «Saltar al contenido» en `src/App.tsx` (verificado 2026-12-07):
      es el primer elemento renderizado, tanto en pública como en admin, y al
      activarlo mueve el foco a `#contenido` o, en su defecto, al primer
      `<main>` (poniéndole el id si le falta). Que cada vista aporte su único
      `<main id="contenido">` y que el enlace se vea bien al enfocar depende de
      `PublicApp`/`AdminApp`/`index.css`, no re-verificados en esta pasada.
- [ ] 🔎 Orden de encabezados sin saltos y un solo `h1` por vista (pública, `/manage`, admin).
- [x] Modal de reserva y diálogos que usan `Modal` (`src/components/ui.tsx`,
      verificado en código 2026-12-07): `role="dialog"` + `aria-modal="true"`,
      nombre accesible por `aria-labelledby` al título (o `aria-label="Ventana"`
      si no hay título), foco inicial al panel, trampa de foco con `Tab`
      cíclico, `Esc` cierra, foco regresa a quien lo abrió si sigue en el DOM,
      bloqueo de scroll del fondo restaurado al cerrar y botón de cierre de
      44×44px con `aria-label`. Es accesibilidad de la app, **no** una
      capacidad PWA: no prueba instalabilidad ni hace offline la reserva.
      Verificación en código, no con lector de pantalla/dispositivo (sigue
      en el punto de VoiceOver/TalkBack de abajo); superficies que no usen
      `Modal` (p. ej. el drawer del admin) quedan fuera de esta marca.
- [ ] 🔎 Al cambiar de paso en la reserva, mover el foco al título del paso y anunciar
      errores con `role="alert"` / `aria-describedby` ligados a cada campo (ya hay
      `FieldError` con `role="alert"` y `Label htmlFor` en nombre/teléfono/correo).
- [ ] 🔎 Selección de fecha/hora/servicio: no depender solo del color — el estado
      elegido debe distinguirse también por texto/peso/borde (ya usan `aria-pressed`;
      revisar que visualmente se note sin color, 1.4.1).
- [ ] 🔎 Objetivos táctiles ≥ 44×44px (2.5.8 AA = 24px mínimo, meta interna 44):
      `Button` ya garantiza `min-h-11 min-w-11` en todos los tamaños, incluido
      `sm` (`h-11`, verificado en `ui.tsx` 2026-12-07; ya no es 36px);
      chips de fecha/hora y botón de menú móvil, medir en dispositivo.
- [ ] 🔎 `prefers-reduced-motion`: hoy solo cubre `fade-up*` de la pública; extender a
      spinners (o dejarlos, son indicadores), transiciones de modal y scroll suave
      (`html{scroll-behavior:smooth}` debe apagarse con reduced-motion).
- [ ] 🔎 Foco visible en todos los interactivos, incluido el CTA fijo móvil y enlaces
      del pie; que el header sticky y el CTA fijo no tapen el elemento enfocado (2.4.11).
- [x] Foto de la doctora: `alt` con su nombre (`doctorName`, respaldo
      «Dra. Blanca Carranza») en el `<picture>`/`<img>` de `DoctorPhoto`, con
      `width`/`height` 900×1100 declarados y caída a iniciales (decorativas,
      `aria-hidden`) si la foto falta o falla — incluido el caso offline sin
      variante cacheada (§2/§5). Verificado en código 2026-12-07, no con
      lector de pantalla.
- [ ] 🔎 Imágenes/fotos futuras: `alt` descriptivo o `alt=""` si decorativas; nunca
      texto importante solo dentro de imagen (flyer).
- [ ] 🔎 Formularios: `autocomplete` (ya: name/tel/email), `inputMode="tel"` (ya),
      errores que digan cómo corregir, sin depender solo del placeholder (3.3.1/3.3.3).
- [ ] 🔎 Probar con lector de pantalla (VoiceOver iOS + TalkBack Android) el flujo
      completo: elegir servicio → fecha → hora → datos → confirmación → `/manage`.
- [ ] 🔎 Zoom 200 % y 400 % / ancho 320px sin scroll horizontal ni contenido cortado
      (reflow 1.4.10), también en agenda admin.

## 4. Checklist móvil / PWA

### Hecho en este alcance (verificado en código el 2026-12-07 donde se indica)
- [x] Registro del SW en `src/main.tsx`: solo producción, tras `load`,
      `register('/sw.js', { scope: '/', updateViaCache: 'none' })`, con
      `catch` que solo avisa por consola y deja la app sin offline (§2).
- [x] Robots de demo en `index.html` y `public/offline.html`:
      `noindex,nofollow` en ambas mientras la
      disponibilidad sea de ejemplo; retirarlo **solo** en producción
      validada (datos y disponibilidad reales validados), nunca antes
      (§1/§5). Que el build servido lo traiga depende del rebuild
      pendiente de abajo.
- [x] Rechazo del `import()` lazy de `AdminApp` en `src/App.tsx`: recarga
      automática única con marca anti-loop en `sessionStorage` y, si persiste,
      `AdminErrorBoundary` con aviso y botón «Recargar» (§2). Solo cubre ese
      chunk; el texto del aviso miente en el caso sin `sessionStorage` (🔎 abajo).
- [x] Precache de entrada sin panel en `public/sw.js`: cáscara `/` +
      `/offline.html` críticos y en pareja con los assets de entrada que
      referencia el HTML, excluyendo por nombre **todos** los chunks
      lazy del panel (`AdminApp`, `fullcalendar`, `Agenda`, `Dashboard`,
      `Patients`, `Services`, `Hours`, `Finance`, `SiteEditor`,
      `Conversations`, `System`) aunque vengan como `modulepreload`, y
      descartando assets con segmento sensible disfrazado;
      manifest/iconos best-effort (§2).
- [x] No-cache sensible en `public/sw.js`: `/api/*` no se intercepta;
      navegaciones a `/manage/*` y `/admin*` nunca se guardan y offline dan
      `/offline.html` (o `503` de texto); subrecursos sensibles o con query de
      token, red directa (§2). El chunk JS del admin sí puede cachearse como
      `/assets/*` al pedirse con red: código público, no datos. Ningún
      subrecurso con query (cualquiera) entra a caché. Las rutas
      sensibles disfrazadas se detectan por segmento exacto
      `api`/`manage`/`admin`/`..` en cualquier posición de la ruta
      decodificada (fetch, navegación offline, assets de cáscara y
      migración de cachés viejas), y la validez runtime de
      `/offline.html` exige marcador «Estás sin conexión» + MIME
      exacto + sin redirección al leer y al guardar (§2).
- [x] `VERSION = 'v6'` en `public/sw.js`
      (`pandito-medical-static-v6`/`-runtime-v6`); `qa-pwa` **46/46**
      en harness simulado (2026-12-07), sin prueba en navegador real
      (§2/§4).
- [x] Script inline de tema del admin en `index.html`
      (`data-admin-theme-init`, solo `/admin`, primer paint claro/oscuro
      sin destello; pública clara). Hoy **sin CSP** (ni meta ni cabecera
      del Worker): si se añade una, hash en `script-src` sin
      `'unsafe-inline'` global, recalculado sobre el `dist/index.html`
      servido (hash del fuente y del script de `offline.html` en la
      sincronización inicial). No probado en navegador real en esta
      pasada.
- [x] UI de actualización en `src/main.tsx`: «Actualizar» envía
      `SKIP_WAITING` y recarga solo esa pestaña; «Ahora no» descarta ese
      worker sin recargar (no interrumpe una reserva); sin `controller` no
      hay aviso; `registration.update()` al volver a la pestaña (§2).
      Verificado en código, no en dispositivo.
- [x] Offline con llamada y sin WhatsApp: `noindex,nofollow`,
      «Reintentar» enlace `href=""` (sin JS, reintenta la URL actual
      sin guardar token en caché), «Llamar al 956 509 1964»
      (`tel:+19565091964`), sin `wa.me`, y nota de demo que no
      confirma citas reales (§5).
- [x] Manifest demo/iconos rosa palo (`#b76e79`): nombre y descripción
      de demo con datos ficticios, loto abstracto sin personas y sin la
      foto de la doctora en el manifest.
- [x] Foto de la doctora: 4 variantes same-origin en `public/images/`
      (720×880 y 900×1100, WebP + JPG, §1), servidas con `<picture>` y
      preload WebP solo escritorio. El SW **no la precachea**; solo las
      4 variantes están en la allowlist runtime y entra la pedida con red,
      sin query y con esencia MIME exacta por extensión, en stale-while-revalidate
      (`pandito-medical-runtime-v6`); una revalidación 401/403/404/410
      purga la copia. Solo esa variante puede verse offline (§2).
      `offline.html` no la incluye ni la promete.
- [ ] 🔎 Rebuild de `dist/` **por re-verificar**: hubo un rebuild
      registrado el 2026-12-07, pero `index.html` (robots de demo) y
      `public/sw.js` (SW v6: allowlist/esencia-MIME-exacta/purga, exclusión de chunks lazy del panel, segmento sensible en cualquier posición y validez runtime de `/offline.html`) cambiaron después y en esta
      pasada no se reconstruyó nada. No se afirma `dist/` vigente,
      despliegue ni URL hasta correr el rebuild y verificar: robots
      `noindex,nofollow` presente en demo (`dist/index.html` y
      `dist/offline.html`), `dist/sw.js` `VERSION = 'v6'` con allowlist,
      esencia MIME exacta, exclusión de chunks lazy del panel,
      segmento sensible en cualquier posición y validez de
      `/offline.html` igual a `public/sw.js`, `dist/images/` con
      las 4 variantes, `dist/offline.html` con «Reintentar» enlace
      `href=""`, `tel:+19565091964`, sin WhatsApp ni foto,
      `dist/manifest.webmanifest` demo
      («Ginecología Integral Gto (demo)» / «Gineco Gto demo», sin
      `screenshots`, primer shortcut «Agenda demo» → `/?reservar=1`
      exacto y luego `/#servicios`/`/#faq`), `dist/index.html` con la
      guía de instalación (`data-install-guide` style + script) y, si
      hay CSP, sus hashes `style-src`/`script-src` recalculados, y
      `dist/index.html` con sus assets `/assets/…` sin chunks del
      panel (`AdminApp-*`, `fullcalendar-*`, `Agenda-*`, etc.), con el
      956 509 1964 presente y con
      el script inline `data-admin-theme-init` (el `dist/` viejo no lo
      trae); si para entonces hay CSP, su hash `script-src` recalculado
      sobre ese `dist/` y primer paint del admin verificado.
- [ ] 🔎 Instalabilidad real: el manifest declara lo necesario (iconos
      192/512/maskable, `standalone`, `start_url`/`scope` `/`), el SW tiene
      fetch handler y `index.html` ya trae la guía de instalación, pero en
      esta pasada **no** se comprobó en navegador ni celular que
      Chrome/Android ofrezca instalar (que dispare
      `beforeinstallprompt`), que Safari iOS complete «Añadir a pantalla
      de inicio», ni HTTPS en un despliegue futuro, ni que los PNG midan
      lo declarado. Instalabilidad **no probada** en celular/dispositivo
      real ni sobre HTTPS: no afirmar «instalable» ni ningún despliegue
      hasta la prueba en dispositivo/Lighthouse de abajo.
- [x] iOS: `apple-touch-icon` 180, `apple-mobile-web-app-capable`, título corto
      «Gineco Gto demo» (verificado en `index.html` 2026-12-07, alineado con el
      `short_name` del manifest: la PWA instalada en iOS también se presenta
      como demo honesta), barra de estado `default` (no se usa
      `black-translucent` porque la app aún no aplica safe-area arriba; ver
      abajo).
- [x] `viewport-fit=cover` para notch/gestos; `offline.html` ya usa `env(safe-area-inset-*)`.
- [x] Shortcuts declarados en el manifest, en orden: «Agenda demo»
      («Agenda tu cita (demo)», descripción honesta de demo) →
      `/?reservar=1` exacto, sin tenant/servicio/token; «Servicios» →
      `/#servicios`; «Preguntas» → `/#faq`. `qa-pwa` verifica el orden,
      la URL exacta, el icono 192 y que las anclas existen en
      `PublicApp`, y que con el SW v6 el atajo solo refresca la cáscara
      `/` sin query (sin red: cáscara u offline honesto). Que Android
      los muestre al mantener presionado el icono instalado sigue sin
      probar en celular real.
- [x] Guía de instalación en `index.html` (`data-install-guide`, fuera
      de `#root`, solo en `/`): «Instalar demo» desde
      `beforeinstallprompt` donde el navegador lo ofrece; pasos
      Compartir → «Añadir a pantalla de inicio» en Safari iOS/iPadOS;
      nada en otros navegadores. Oculta si ya está instalada, tras
      «Ahora no» (descarte persistente), con modal abierto (incluido
      `/?reservar=1`) o con el aviso de actualización; nunca en
      `/admin` ni `/manage/<token>`. Texto de demo honesto, sin red y
      sin leer query/hash. Verificada por lectura de código, sin
      cobertura en `qa-pwa` y sin prueba en celular real.
- [x] Sin orientación forzada en el manifest (`orientation: any`).

### A verificar / pendiente fuera de este alcance
- [ ] 🔎 **PUERTA — rebuild de `dist/` pendiente:** el rebuild registrado
      el 2026-12-07 quedó viejo con los cambios en `index.html` (robots de
      demo) y `public/sw.js` (SW v6: allowlist/esencia-MIME-exacta/purga, exclusión de chunks lazy del panel, segmento sensible en cualquier posición y validez runtime de `/offline.html`), y cualquier cambio
      posterior en `public/*` (incl. `public/images/`), `index.html` o
      `src/*` lo vuelve a dejar viejo: correr `npm run build` tras el
      último cambio y re-verificar antes de desplegar —
      `dist/images/` con las 4 variantes idénticas a `public/images/`,
      `dist/index.html` y `dist/offline.html` con robots
      `noindex,nofollow` mientras sea demo (retirarlo solo en producción
      validada), `dist/sw.js` con `VERSION = 'v6'` y
      allowlist/esencia-MIME-exacta/purga, exclusión de chunks lazy
      del panel, segmento sensible y validez de `/offline.html`
      igual a `public/sw.js`,
      `dist/manifest.webmanifest` demo igual a
      `public/manifest.webmanifest` (primer shortcut «Agenda demo» →
      `/?reservar=1`), `dist/offline.html` igual a
      `public/offline.html` (con «Reintentar» enlace `href=""`,
      `tel:+19565091964`, sin WhatsApp, sin foto y con la nota de demo),
      `dist/index.html` referenciando sus assets de entrada como
      `src/href="/assets/…"` (sin chunks lazy del panel en el HTML
      público), el teléfono presente en el build, el script inline
      `data-admin-theme-init` presente (ausente en el `dist/` viejo) y
      la guía de instalación `data-install-guide` (style + script)
      presente, con los hashes CSP de los tres inline recalculados
      sobre el servido si se añadió CSP.
      No desplegar un `dist/` anterior al último cambio.
- [ ] 🔎 Safe-areas en la app: CTA fijo inferior de la pública y header sticky deben
      sumar `env(safe-area-inset-bottom/top)` ahora que hay `viewport-fit=cover`
      (la guía de instalación y `offline.html` ya usan `env()`; falta la app).
- [ ] 🔎 Inputs con `font-size ≥ 16px` para que iOS no haga zoom al enfocar
      (hoy `text-base` = 16px en `ui.tsx` ✅; revisar inputs del admin).
- [ ] 🔎 Teclado móvil no tapa el botón de continuar en la reserva (probar iOS Safari
      y Chrome Android con `100dvh` ya en uso en `/manage`).
- [ ] 🔎 320–430px de ancho: chips de fecha con scroll horizontal sin cortar el foco,
      tablas admin → tarjetas o scroll con sombra indicadora.
- [x] UI de instalación: ya está en `index.html`
      (`data-install-guide`: `beforeinstallprompt` con botón «Instalar
      demo» + instrucciones «Añadir a pantalla de inicio» en Safari
      iOS/iPadOS), fuera de `src/*`, solo en `/` y oculta con modal
      abierto, así que no aparece en `/manage/<token>` ni a media
      reserva (verificado por lectura 2026-12-07). Pendiente solo la
      prueba en celular real de abajo; sin cobertura en `qa-pwa`.
- [x] Aviso de «nueva versión disponible»: hecho en `src/main.tsx`
      («Actualizar» envía `SKIP_WAITING`; «Ahora no» sin recargar; §2).
      Falta solo probarlo en navegador/dispositivo real.
- [ ] 🔎 En `src/App.tsx`: el aviso del `AdminErrorBoundary` dice «Ya se
      intentó recargar una vez automáticamente» también cuando
      `sessionStorage` no estaba disponible y **no** hubo recarga automática.
      Ajustar el texto según el caso (o el flujo) para que el aviso sea
      honesto siempre. Fuera de este alcance: aquí solo se documenta.
- [ ] ⏳ `screenshots` del manifest (instalación enriquecida en Android): generar con
      capturas reales de la demo (móvil 1080×1920 aprox., sin datos reales) y declararlas
      con `form_factor: "narrow"`. No usar imágenes inventadas.
- [ ] ⏳ Decidir si el admin debe compartir manifest con la pública o si a
      futuro conviene uno separado; hoy hay un solo manifest con `scope: /`
      (cubre también `/admin`) y `start_url: /`, y del admin **no** se cachean
      ni su HTML ni sus datos, solo sus chunks JS como `/assets/*`.
- [ ] 🔎 Lighthouse (PWA + Accessibility) en móvil sobre un despliegue futuro
      (ninguno afirmado aquí) y guardar el reporte;
      meta: instalable sin errores, a11y ≥ 95.
- [ ] 🔎 **Prueba en celular real (pendiente):** en Android/Chrome,
      que la guía aparezca solo con `beforeinstallprompt`, instale la
      demo, no reaparezca ya instalada ni tras «Ahora no», y que al
      mantener presionado el icono salgan «Agenda demo» (abre
      `/?reservar=1` con el modal de reserva), «Servicios» y
      «Preguntas»; en iOS/Safari, que la guía dé Compartir → «Añadir a
      pantalla de inicio», abra en standalone sin volver a mostrarse y
      respete safe-areas/CTA; en ambos, abrir sin red (cáscara u
      offline honesto, atajo incluido, sin agendar offline), que la
      guía no tape modal ni aviso de actualización ni aparezca en
      `/admin`/`/manage/<token>`, y abrir un enlace
      `/manage/<token>` desde Messenger/correo dentro y fuera de la
      PWA. Hasta entonces no afirmar instalable ni atajo visible.

## 5. Notas y límites honestos

- Offline honesto, según el código verificado: la PWA **no** funciona offline
  para agendar, ver/cancelar citas ni promete la foto de la doctora, porque `/api/*` nunca se intercepta
  ni se cachea a propósito (datos de salud/citas) y sin red esos `fetch`
  fallan con el error real de red. No prometer «agenda sin internet».
  - Primera visita sin red, dev, navegador sin SW o registro fallido: no hay
    nada cacheado ni modo offline; el registro solo ocurre en producción,
    tras `load`, y si falla solo queda un aviso en consola (§2).
  - Navegación pública sin red, con el SW ya instalado: se sirve la cáscara
    `/` cacheada **si** quedó guardada en pareja con sus assets de entrada
    (que el HTML los referencie como `src/href="/assets/…"`); si no hay
    cáscara, `/offline.html`, y si tampoco, un `503` de texto. Que la cáscara
    abra no significa que se pueda agendar: cualquier dato que pida a la API
    fallará sin red, y cómo lo muestra cada pantalla no se verificó aquí.
  - Navegación a `/manage/<token>` o `/admin*` sin red: `/offline.html` (o el
    `503` de texto), nunca una copia guardada, aunque el chunk del admin esté
    cacheado. El panel y la gestión de cita no son offline.
  - En `src/App.tsx` no hay transición SPA pública→admin: la ruta se decide
    por `location.pathname` al montar, así que entrar al admin es navegación
    a `/admin*` (con el resultado offline anterior). Si el HTML sí cargó pero
    el chunk de `AdminApp` falla, aplica la recarga única y el aviso de §2.
  - Estáticos ya cacheados (`/assets/*` con hash y la allowlist runtime:
    iconos, manifest y la variante de la foto ya pedida, sin query) sí
    pueden servirse sin red; cualquier otra imagen/fuente same-origin
    nunca entró a caché. Eso es código y archivos públicos, no datos de
    pacientes.
  - **La foto de la doctora no está prometida offline:** no se precachea al
    instalar (§2). Solo puede verse sin red la variante concreta que ya se
    pidió antes con red, sin query y con esencia MIME exacta por extensión, y
    quedó en `pandito-medical-runtime-v6` (y mientras esa caché siga
    viva: subir `VERSION` la purga; y si al revalidar con red el origen
    responde 401/403/404/410, el SW purga esa copia de runtime y
    estática para visitas futuras). En primera visita sin
    red, con la caché purgada o si el navegador pide otra variante, el SW
    responde `504` y la pública cacheada muestra las iniciales en su lugar;
    `offline.html` ni siquiera la referencia (solo loto + llamada).
- Teléfono de contacto y offline (verificado 2026-12-07): `public/offline.html`
  trae `noindex,nofollow` y sí muestra botón «Llamar al 956 509 1964»
  con `href="tel:+19565091964"`, junto a «Reintentar» (enlace
  `href=""`: recarga la URL actual sin necesitar JS y sin guardar el
  token en caché) e «Ir al
  inicio», y la nota «Demo de Ginecología Integral Gto: la
  disponibilidad es de ejemplo y esta página no confirma citas reales.
  Si necesitas contactar al consultorio, llama al 956 509 1964». **Sin WhatsApp offline:** ningún
  enlace `wa.me` ni botón de WhatsApp en esa página, y **sin la foto de la
  doctora**: offline se promete la llamada, no la foto. Quien caiga ahí sin red
  —navegación a `/manage/<token>` o `/admin*`, o pública sin cáscara
  cacheada— puede intentar la llamada telefónica, pero eso depende del
  dispositivo/red telefónica, no de la PWA ni de internet; WhatsApp sí
  necesitaría conexión y por eso no se ofrece offline. Si la cáscara pública
  cacheada sí abre, el bundle puede mostrar el número como fallback fijo,
  pero no es el dato vivo: un cambio de teléfono en settings no se refleja
  offline, porque `/api/*` no se cachea. El número en `offline.html` también
  es fijo en el archivo: cambiarlo exige editarlo, subir `VERSION` y
  reconstruir `dist/` antes de desplegar.
- Atajo y guía no cambian los límites de la demo: «Agenda demo»
  (`/?reservar=1`) e instalar desde la guía solo abren la misma demo
  con disponibilidad de ejemplo; no confirman citas reales, no
  convierten la demo en producción y no habilitan agendar sin red
  (`/api/*` nunca se cachea; sin conexión el atajo cae a la cáscara
  cacheada o a `/offline.html`). La guía no promete instalación
  donde el navegador no la ofrece (sin `beforeinstallprompt` y fuera
  de Safari iOS/iPadOS no se muestra) y su descarte «Ahora no» es
  solo una clave en `localStorage`, sin datos de paciente. Todo ello
  sigue **sin probar en celular real** (§4): no afirmar que Android
  muestre el atajo ni que la instalación funcione en un teléfono
  concreto hasta esa prueba.
- Robots de demo: `index.html` y `public/offline.html` traen
  `noindex,nofollow` y así se quedan mientras la disponibilidad sea de
  ejemplo; retirarlo **solo** en producción validada, tras validar
  datos y disponibilidad reales. Quitarlo antes indexaría la demo como
  consultorio real. El manifest también se presenta como demo
  («Ginecología Integral Gto (demo)» / «Gineco Gto demo», descripción
  con datos ficticios) y debe seguir así mientras no haya producción
  validada.
- `theme_color: #b76e79` y `background_color: #fffaf7` están declarados en el
  manifest (verificado); cómo se ve el splash en cada dispositivo no se probó
  en esta pasada.
- Modo oscuro: la **pública es clara por diseño** (`color-scheme: light`
  inicial, manifest rosa palo); el **admin sí tiene tema claro/oscuro**
  (preferencia guardada o del sistema), adelantado en el primer paint
  por el script inline `data-admin-theme-init` de `index.html` —solo en
  `/admin`, ajustando fondo, `theme-color` y `color-scheme`— y luego
  por `src/main.tsx`/`AdminApp`. Hoy no hay CSP que bloquee ese script;
  si se añade, hash en `script-src` sin `'unsafe-inline'` global,
  recalculado sobre el `dist/` servido (sincronización inicial). El
  contraste del admin oscuro no se midió en esta pasada; no declarar
  oscuro en la pública sin implementarlo y re-medir contraste.
- Cuando exista dominio definitivo, revisar `id`/`start_url`/`scope` (hoy relativos,
  funcionan en cualquier origen) y añadir `og:url` + canonical en `index.html`.
