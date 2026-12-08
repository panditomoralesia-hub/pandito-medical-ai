# DEPLOY — PANDITO MEDICAL AI (runbook demo en Cloudflare)

Runbook exacto para desplegar la **demo** en Cloudflare Workers + D1 + R2.
Lo ejecuta el **coordinador** (único que toca `wrangler.jsonc`, GitHub y
Cloudflare, según `CONTRACT.md`). Este documento no despliega nada por sí solo.

> **Estado honesto (2026-12-07, verificado en local y en remoto en solo
> lectura 15:12 CST, ver §0.1):** **todavía NO hay
> repo de GitHub creado** (cuenta `panditomoralesia-hub`; búsqueda de
> `pandito-medical-ai` dio 0 resultados —un 404 también saldría si existiera
> sin seleccionarse en la GitHub App, ver `docs/GITHUB-CLOUDFLARE.md`— y la
> carpeta ni siquiera es un repo git local:
> `git status` → *not a git repository*), **NO hay D1 remota
> `pandito-medical-ai`, NO hay bucket
> R2 `pandito-medical-ai-media` y NO hay Worker demo desplegado**: no existe
> URL pública de la demo ni repo de GitHub al que subirla. **Resend:**
> cuenta ya abierta a nombre de Pandito, pero **sin clave API cargada y
> sin dominio verificado**: queda en modo prueba / cero salidas, sin
> remitente real y sin correos a pacientes. **GitHub bloqueado** hasta
> auditar los PNG y los datos de negocio del árbol (ver puerta previa):
> nada de crear el repo ni hacer el primer push con material sin revisar.
> Prueba: `wrangler.jsonc` sigue con
> `"database_id": "REPLACE_AFTER_CREATE"` (placeholder); con eso
> el deploy fallaría, como debe ser: ese placeholder se queda hasta crear
> la D1 `pandito-medical-ai` y obtener su UUID real (nunca inventarlo ni
> copiar el de otra base). **Wrangler local NO está autenticado**
> (verificado 2026-12-07: `npx wrangler whoami` → *You are not
> authenticated*), así que la **ruta prevista hoy es la API por
> el conector Cloudflare** (`docs/DEPLOY-API.md`), con su prueba de
> assets/JWT **antes** de crear cualquier recurso; la ruta wrangler de
> este documento es el Plan C y solo corre tras login OAuth de
> Pandito/coordinador (§2). **`SESSION_SECRET` está por generar**: sin
> Worker no hay secreto cargado; se genera al desplegar, por tubería y
> sin exponerlo (§7). El cron `*/15 * * * *` está declarado en
> `wrangler.jsonc` pero **inactivo** hasta que exista el Worker, y
> `APP_BASE_URL` sigue ausente: se fija solo tras verificar que la URL
> real responde, nunca sobre la URL futura esperada (§7). Todo lo de abajo son los pasos pendientes, en orden, no hechos
> consumados.
>
> **Smoke: 14/14 histórico, puerta vigente de 15 pasos pendiente**
> (ver `docs/SMOKE.md`). La corrida completa del 2026-12-07 terminó
> `SMOKE OK: 14/14 pasos ok` con exit `0`, pero fue con el script
> **anterior** al endurecimiento (3 pasos de preparación + 11
> comprobaciones de API): es evidencia histórica de que migraciones +
> seed entero + API pasaban —incluido el arreglo del fallo histórico del
> seed (`LIKE or GLOB pattern too complex` en D1/workerd) con guardas
> `instr(…) > 0` en `migrations/seed-demo.sql`—, **no** verificación del
> script actual. La puerta vigente es el script endurecido de **15
> pasos** (3 de preparación: D1 local temporal y aislada + migraciones +
> seed demo entero + `wrangler dev` local; más **12** comprobaciones de
> API) y solo se cierra con una corrida completa desde cero sobre el
> **árbol congelado** que imprima `SMOKE OK: 15/15 pasos ok` con exit
> `0`, registrada en `docs/SMOKE.md`; al 2026-12-07 esa re-corrida sigue
> **pendiente/congelada**, así que el smoke actual **no** se da por
> pasado. Una corrida `--base-url` (solo las 12 de API, `12/12`)
> **no** sustituye esta puerta: no prueba migraciones + seed en un
> estado nuevo. Tras cualquier cambio se re-corre el modo completo
> exigiendo de nuevo 15/15 con exit `0`. Si el smoke completo falla,
> **no** cargar un seed parcial en la D1 remota a sabiendas: corregir
> primero en local.
>
> **Foto de la doctora:** las **4 variantes optimizadas y sin EXIF** ya
> viven en `public/images/` —`dra-blanca-carranza-900x1100.webp`
> (principal), `dra-blanca-carranza-720x880.webp` (móvil),
> `dra-blanca-carranza-900x1100.jpg` (respaldo) y
> `dra-blanca-carranza-720x880.jpg` (respaldo móvil)— y
> entran al build de la demo tal cual (Vite copia `public/` a `dist/` y
> se sirven same-origin bajo `/images/…` vía el binding `ASSETS`; el
> seed enlaza `doctors.photo_url` y `settings.site.doctorPhotoUrl` a
> `/images/dra-blanca-carranza-900x1100.webp` solo si están vacíos, sin
> pisar una foto puesta desde el editor). **R2 es futuro y hoy la foto
> no se sirve desde R2** (bucket `pandito-medical-ai-media` aún sin
> crear y sin servido desde R2): no afirmar que la foto ya vive o se
> sirve desde ahí. Esa migración es posterior; cuando exista, se
> cambiaría la URL en el editor del sitio (acepta ruta `/images/…` o
> URL `https://…`), sin rebuild. **Quitar explícito = iniciales:** si el admin
> quita la foto y guarda `settings.site.doctorPhotoUrl` en `''` o `null`
> explícito (tombstone, también con la clave heredada
> `doctor_photo_url`), la pública muestra las **iniciales** de la
> doctora y no resucita la foto demo ni se cae a `doctors.photo_url`
> como respaldo; ese vacío explícito es la decisión guardada y solo
> vuelve una foto si el admin guarda de nuevo una ruta `/images/…` o
> URL `https://…`. **Re-correr el seed no la resucita:** el parche del
> seed solo completa `doctorPhotoUrl` **ausente** (y `doctors.photo_url`
> vacío solo si el sitio aún no decidió nada); con el tombstone
> presente, ni el sitio ni `doctors.photo_url` se rellenan.
> La **foto original**
> (resolución completa, con EXIF) **nunca va a GitHub** ni al repo: solo
> los activos optimizados, y aun así dentro de la auditoría de
> imágenes/datos de negocio previa al primer push (ver puerta previa).
>
> Demo con datos ficticios etiquetados, sin pacientes reales, sin
> expedientes ni diagnósticos. **Demo `noindex,nofollow` verificado en
> código:** `index.html` ya trae
> `<meta name="robots" content="noindex,nofollow" />` (y
> `public/offline.html`, `noindex`); no es un pendiente de código. Lo
> que sí se comprueba en la puerta es que el rebuild limpio lo conserve
> en `dist/index.html` y, tras un despliegue futuro, en la respuesta
> pública; si faltara ahí, se corrige antes de anunciar cualquier URL.
> Se retira solo en producción validada, con datos y disponibilidad
> reales. Mensajería = solo
> Messenger + correo Resend en modo prueba (sin WhatsApp). La plataforma
> es la fuente de verdad (*primary*); Google Calendar = espejo opcional
> **no conectado** (y en v1, cuando se conecte, solo usaría el
> calendario `primary` de la cuenta conectada), así que la
> disponibilidad de la demo es solo un **ejemplo, no disponibilidad
> real**. Datos de negocio sincronizados
> con `docs/KB-FAQ.md`: chequeo ginecológico completo **$1,200 MXN
> permanente**, lunes a viernes con **6 lugares** por día (inicios
> 16:40, 17:20, 18:00, 18:40, 19:20 y 20:00), correo de contacto
> `ginecologiaintegralgto@gmail.com` y teléfono/WhatsApp de contacto
> humano **956 509 1964**. **Sin gasto y sin crear por iniciativa
> propia:** D1, R2 y Worker solo se crean en capa gratis **con
> autorización expresa de Pandito** (este runbook no autoriza crearlos);
> R2 ya está activo en la cuenta (ver §0), cron incluido en
> Free, subdominio `workers.dev` gratis. No activar servicios de pago,
> Workers Paid, dominio definitivo ni cobros reales sin autorización
> expresa de Pandito. Si al crear cualquier recurso Cloudflare devuelve
> **10042 NotEntitled (403)** o pide checkout/método de pago, **detenerse**
> y reportar tal cual (ver §0 y §0.1).

## Puerta previa — evidencia registrada (2026-12-07)

Evidencia disponible al cierre de esta revisión, alineada con
`docs/DEPLOY-API.md` («Puerta previa»), `docs/SMOKE.md`, `docs/PHASES.md`
y `docs/RESEARCH.md` §10. **No afirma despliegue**: ningún recurso de
PANDITO MEDICAL AI se da por creado, publicado ni verificado en vivo con
base en esta sección, y tampoco se afirma una **suite completa final** en
verde.

| Control | Evidencia | Alcance / límite |
|---|---|---|
| Smoke local | **14/14 histórico** (2026-12-07, exit `0`, script anterior al endurecimiento: migraciones + seed entero + `wrangler dev` local + 11 comprobaciones de API). **Puerta vigente: script de 15 pasos** (3 de preparación + 12 de API), **pendiente/congelada** al 2026-12-07: falta la corrida completa sobre el árbol congelado con `SMOKE OK: 15/15 pasos ok` y exit `0` registrada en `docs/SMOKE.md` | El 14/14 no verifica el script actual ni sustituye la verificación funcional posterior a un despliegue (§8). Sin el 15/15 registrado no se despliega ni se carga el seed remoto. Re-correr tras cualquier cambio exigiendo 15/15; `--base-url` (`12/12`, solo API) no sustituye la puerta. |
| Build | **Limpio histórico** (`npm run build` = `tsc -b && vite build`, exit `0`, sin warnings registrados el 2026-12-07) | Build local histórico; no implica bundle desplegado ni URL viva. La **puerta final build + smoke 15/15 sobre el árbol congelado sigue pendiente**: ese build se re-corre en la misma pasada final (§1), no se reutiliza esta evidencia como cierre. |
| Tests por frentes | **Frentes en verde** en sus corridas del 2026-12-07 (booking/auth/Google; pública/contacto/precio/prohibidos/secretos/esquema; DeepSeek; notificaciones/Resend/integraciones; seed idempotente con FK limpias, `docs/PHASES.md`), **sin cifra vigente**: los conteos intermedios ya quedaron viejos y ninguno se reutiliza como cierre | **No** equivale a declarar la suite completa final: antes de desplegar debe registrarse el resultado de la corrida completa (`npm test`) o la decisión explícita del coordinador de avanzar sin esa afirmación. |
| Inventario Cloudflare | **Solo lectura** (2026-12-07 15:12 CST, puros `GET` por el conector; detalle en §0.1): una cuenta `standard`, subdominio `pandito-mx`, D1 `pandito-mx` y `pandito-mx-test`, bucket `pandito-mx-product-images`, Worker `pandito-mx` | La consulta no creó, modificó ni desplegó nada. **No existen** aún la D1 `pandito-medical-ai`, el bucket `pandito-medical-ai-media` ni el Worker `pandito-medical-ai`. Billing no observable por esa ruta (`billing:read` ausente): no se afirma método de pago ni suscripción. |
| URL de la demo | `https://pandito-medical-ai.pandito-mx.workers.dev` es **solo la URL futura esperada** (Worker `pandito-medical-ai` + subdominio verificado `pandito-mx`) | **Hoy no está viva**: no compartirla como enlace funcionando. Existirá únicamente si el Worker se despliega y queda habilitado en `workers.dev`; recién entonces se usa sin slash final como `APP_BASE_URL` (§7). |
| Assets / JWT | En la ruta wrangler de este documento los assets los sube wrangler (sin JWT manual). El riesgo JWT es de la **ruta API por conector** (`docs/DEPLOY-API.md` §0, §6.3–§6.4): subir contenido exige `Authorization: Bearer <JWT de sesión>` (1 h) y el conector no permite fijar headers | En ruta API: **prueba diminuta de assets/JWT antes de crear cualquier recurso** (antes de D1, R2 y Worker; no crear recursos primero y descubrir después que los assets no suben). Ante 401/403, no inventar rodeos con el JWT (nada de query/body/logs) y pasar al **Plan B** (API sin Static Assets: SPA embebida o híbrido) o al **Plan C** (login OAuth de wrangler y este runbook), `docs/DEPLOY-API.md` §12. JWT de sesión ≠ JWT de completado; ambos son secretos temporales: nunca en repo, GitHub, chat ni retornos de `execute`. |
| Wrangler local | **No autenticado** (2026-12-07, `wrangler whoami` → *You are not authenticated*) | Sin login OAuth no hay ruta wrangler: o login de Pandito/coordinador en la cuenta correcta (§2, Plan C) o ruta API por conector con prueba de assets/JWT previa. Nunca cuenta temporal de preview (`--temporary`): sería otra cuenta, sin los recursos ni el subdominio `pandito-mx`. |
| Bundle del Worker | El bundle a subir va **minificado** (`wrangler deploy --dry-run --minify --outdir /tmp/pma-bundle` en ruta API; `wrangler deploy --minify` en ruta wrangler) | Sin minificar, el bundle en base64 se acerca al límite de tamaño de llamada del conector (ver `docs/DEPLOY-API.md` §7). Bundle y `dist/` salen del mismo árbol/rebuild (§7); bundle de un árbol viejo cierra la puerta. |
| Health / bindings | `GET /api/health` exige los tres bindings: `DB`, `MEDIA` y `ASSETS` (`bindings:{db,media,assets}`, con sus métodos); si falta uno responde `ok:false` con **503** —sin `MEDIA`/R2 da 503 **aunque el resto de la API funcione**—. Health solo comprueba presencia/métodos de bindings, sin ping a D1 ni a R2: un 200 no prueba consultas ni objetos | No desplegar sin bucket R2 ni quitar el bloque `r2_buckets`/`MEDIA` para «simplificar»: health quedaría en 503 y la demo no se anuncia. Tampoco reutilizar recursos de PANDITO MX (ni su D1 ni `pandito-mx-product-images`): los de medical son separados y futuros. |
| Teléfono de contacto | **956 509 1964** confirmado y publicable (2026-12-07): `tel:+529565091964` · `https://wa.me/529565091964`, ya en el seed demo (`clinics.phone`, `settings.site`) | Solo contacto visible para atención humana; la automatización sigue solo por Messenger, sin WhatsApp Cloud API ni notificaciones por WhatsApp. Verificarlo en la pública tras desplegar (§8.2); si el seed cargado no lo trae, no anunciar la demo hasta corregirlo. |
| Foto de la doctora | **4 variantes optimizadas sin EXIF** en `public/images/`: `dra-blanca-carranza-900x1100.webp` (principal), `dra-blanca-carranza-720x880.webp` (móvil), `dra-blanca-carranza-900x1100.jpg` (respaldo), `dra-blanca-carranza-720x880.jpg` (respaldo móvil). En la demo entran al build (`public/` → `dist/images/`, same-origin `/images/…` vía `ASSETS`) y el seed enlaza `doctors.photo_url` / `settings.site.doctorPhotoUrl` al WebP principal solo si están vacíos | Editable sin rebuild: el editor del sitio acepta ruta `/images/…` o URL `https://…`. **R2 es futuro y hoy la foto no se sirve desde R2** (bucket `pandito-medical-ai-media` aún sin crear, §5): no afirmar servido desde R2; esa migración posterior cambiaría solo esa URL, sin pisar una foto ya puesta por el admin ni revertir un quitar explícito: si el admin quita la foto y guarda `settings.site.doctorPhotoUrl` en `''`/`null` explícito, la pública muestra **iniciales**, sin resucitar la foto demo ni caer a `doctors.photo_url`. La **foto original nunca va a GitHub**; los optimizados solo suben tras la auditoría de imágenes/datos de negocio. Verificar en el rebuild que `dist/images/` trae las **4 variantes** (§7) y que la foto se ve en la pública (§8.2). **Sin publicar y con consentimiento de uso/publicación por registrar**: sin despliegue la foto no está publicada; antes de compartir una URL que la muestre hay que registrar ese consentimiento o quitarla explícito (iniciales). |
| Datos de negocio / disponibilidad | Chequeo ginecológico completo **$1,200 MXN permanente** (sin fecha de término); lunes a viernes, **6 lugares** por día (inicios 16:40, 17:20, 18:00, 18:40, 19:20 y 20:00, chequeo de 40 min); correo de contacto `ginecologiaintegralgto@gmail.com`; teléfono/WhatsApp de contacto humano **956 509 1964** | Sincronizado con `docs/KB-FAQ.md`; verificarlo en la pública tras desplegar (§8.2). Automatización solo por Messenger (sin WhatsApp Cloud API) y Resend en modo prueba. La plataforma es la fuente de verdad (*primary*) y el espejo de Google Calendar **no está conectado** (en v1, cuando se conecte, solo usaría el calendario `primary` de la cuenta conectada): la disponibilidad que muestre la demo es **ejemplo, no real**, y nunca se ofrece a una paciente como lugar libre o apartable. |
| Demo `noindex,nofollow` | **Verificado en código** (2026-12-07): `index.html` trae `<meta name="robots" content="noindex,nofollow" />` y `public/offline.html` trae `noindex`; no es pendiente de código | En la puerta solo se confirma que el rebuild limpio lo conserva en `dist/index.html` y, tras un despliegue futuro, en la respuesta pública (§8.2, §8.6). Si faltara ahí, corregir antes de compartir cualquier URL; no anunciar la demo indexable. Retirar el robots solo en producción validada, con datos y disponibilidad reales. |
| Resend | **Cuenta abierta** a nombre de Pandito (2026-12-07), pero **sin clave API cargada y sin dominio verificado**; **`reply_to` no usado** | **Modo prueba / cero salidas**: sin clave no hay envío, y sin dominio verificado (SPF/DKIM/DMARC) no hay remitente real del consultorio. El correo de contacto `ginecologiaintegralgto@gmail.com` es solo contacto manual: **no es remitente ni `reply_to`** (las notificaciones no pasan `replyTo` y un `reply_to` de buzón público se rechaza fail-closed en `worker/integrations/resend.ts`). No cargar la clave por chat ni en el repo: solo por el flujo seguro de secretos cuando Pandito lo autorice, y verificar dominio antes de cualquier correo real. La demo no depende de Resend para funcionar; el adaptador registra y no envía. |
| DeepSeek | **Cuenta abierta a nombre de Pandito y con saldo** (2026-12-07), pero **sin clave cargada** en la plataforma (`DEEPSEEK_API_KEY` ausente) | IA apagada / adaptador de prueba, cero salidas: el saldo de la cuenta no activa nada. La clave se carga después, por flujo seguro y con autorización (nunca por chat ni en el repo); en esta demo no se carga ningún secreto de proveedor. |
| Admin: mark-read y validaciones de settings | En código: abrir el hilo (`GET …/conversations/:id/messages`) limpia `unread_count` y `POST …/conversations/:id/mark-read` es el gesto explícito equivalente, tenant-scoped e idempotente (leer una cerrada limpia el badge sin reabrirla). `PUT /api/admin/settings/site` valida en servidor `doctorPhotoUrl`/`doctor_photo_url` (vacío = tombstone/iniciales, `/images/…` o `https://` sin credenciales) y `messengerUrl`/`mapUrl` (+ alias snake_case, `https://` sin credenciales), con `400` (`invalid_doctor_photo_url` / `invalid_messenger_url` / `invalid_map_url`) y recorte de espacios antes de guardar | Verificar en la verificación funcional (§8.4, §8.6) sobre la demo desplegada; un PUT directo no debe poder publicar valores que el editor rechazaría, porque `settings.site` se persiste público. |
| Rebuild de `dist/` / SW v6 | El `dist/` existente **no** se da por válido para desplegar. El service worker actual es **`VERSION = 'v6'`** en `public/sw.js` | **Rebuild limpio obligatorio por `sw.js`** antes de cualquier deploy (ver §1 y §7): borrar el `dist/` previo y regenerarlo con `npm run build` sobre el árbol exacto que se va a desplegar, verificando que `dist/sw.js` trae esa `VERSION = 'v6'`, para que el service worker y los assets correspondan a ese árbol y no quede una caché/versión vieja servida. Desplegar un `dist/` generado antes del último cambio, o sin verificar que `dist/sw.js` salió de ese rebuild, cierra la puerta. |
| GitHub: manifiesto, PNG y datos de negocio | **Sin repo de GitHub todavía** (ni repo git local) y **sin URL pública** de la demo. Manifiesto: **sin cifra vigente** (los conteos intermedios ya quedaron viejos y el árbol sigue en movimiento con agentes en paralelo; solo es estable que hay **8 binarios**: 4 PNG de iconos + 4 variantes optimizadas de la foto), así que **ningún conteo se reutiliza: a recontar/regenerar sobre el árbol congelado antes de cualquier push**; la **decisión de Pandito sobre los 8 binarios sigue pendiente** y nunca se omiten en silencio | **Bloqueo previo al primer push**: resolver esa decisión de binarios y auditar todos los PNG del árbol y cualquier dato de negocio (datos reales del consultorio, contactos, material promocional, capturas) antes de crear el repo/subir nada. Solo suben código, migraciones, configuración no sensible, pruebas y documentación ya revisados; nunca secretos, exportaciones D1, datos personales, respaldos operativos ni PNG/datos de negocio sin autorizar. La **foto original de la doctora nunca sube** (ni con EXIF ni a resolución completa); de la foto solo podrían subir, tras esa auditoría, los activos optimizados sin EXIF de `public/images/`. Hasta cerrar esa auditoría y verificar el commit remoto, no se afirma repo ni enlace. |
| Gasto / R2 | **Sin gasto** y sin crear recursos por iniciativa propia: D1, R2 y Worker solo en capa gratis (cron y `workers.dev` incluidos) y **solo con autorización expresa de Pandito** | Si R2 (o cualquier creación autorizada) devuelve **10042 NotEntitled (403)** o pide checkout/método de pago, **detenerse**: nada de Workers Paid, dominio definitivo ni método de pago sin autorización expresa de Pandito (§0, §5). |
| Demo / automations | **Cero salidas de mensajería/correo/IA/Google**: sin secretos de proveedor cargados, DeepSeek/Messenger/Resend/Google quedan apagados o en adaptador de prueba que registra y no envía; la IA del seed va apagada (`ai-settings.enabled = false`). En código, admin, reserva pública, manage público y recepcionista DeepSeek leen `settings.automations`, filtran pre-batch (el aviso apagado o fuera de canal ni nace `pending`) y despachan de inmediato tras el commit; el cron `*/15` queda como red de seguridad. Solo Messenger + Resend. En demo explícito o con señales demo contradictorias ese despacho hereda cero salidas de mensajería/correo/IA/Google (`test_logged`); la única salida externa posible en ese estado es el `POST` de Turnstile `siteverify`, y solo si `TURNSTILE_SECRET_KEY` estuviera configurado (en esta demo no se carga, así que ni eso sale) | Verificarlo antes de compartir cualquier URL futura (§8.6): health con `env=demo, demo=true`, etiqueta DEMO visible, tenant `tenant-demo` con `is_demo=1` y lista de secretos solo con `SESSION_SECRET` (nombres, nunca valores; `SESSION_SECRET` nunca impreso). Cada integración se carga después, con su autorización. |

Si cualquiera de estos controles deja de cumplirse —smoke de 15 pasos
sin su `SMOKE OK: 15/15` con exit `0` registrado sobre el árbol
congelado (el 14/14 histórico o un `--base-url` `12/12` no lo cierran)
o build en rojo, frentes con fallos, foto original en el árbol a subir
o activos optimizados ausentes de `dist/images/` en el rebuild, subdominio distinto al verificado, 10042,
alguna integración con capacidad de enviar, Resend fuera del modo
prueba sin clave/dominio verificados y autorización, `dist/` sin
rebuild limpio por `sw.js`, prueba de assets/JWT no hecha antes de
crear recursos en ruta API, `noindex,nofollow` ausente del
`dist/index.html` del rebuild (en código ya está verificado), o
PNG/datos de negocio sin auditar para
GitHub, manifiesto sin recontar sobre el árbol congelado (ningún
conteo intermedio cierra la puerta; no hay cifra vigente) o decisión de
binarios pendiente,
consentimiento de la foto sin registrar si la URL a compartir la
muestra (o foto no quitada a iniciales), `APP_BASE_URL` que no sea la
exacta `https://<host verificado>` sin credenciales/puerto/query/hash/
slash final tras verificar la URL real, o falta de autorización expresa
para crear D1/R2/Worker aunque sean gratis— la puerta previa se cierra y no se despliega (ni se crea el
repo ni se hace el primer push) hasta corregirlo y registrar la nueva
evidencia. Hoy sigue **sin URL pública y sin repo**: la URL futura
esperada no se comparte como viva.

## 0. Datos verificados y decisiones previas

- **R2 ya está activo en la cuenta Cloudflare** (verificado por el
  coordinador: existe el bucket `pandito-mx-product-images` de PANDITO MX).
  Por tanto, crear el bucket `pandito-medical-ai-media` dentro de la capa
  gratis **no debería exigir un alta nueva ni método de pago**. Esto resuelve
  el riesgo P0 de `docs/REVIEW-1.md` §3 sin tocar la suscripción.
  - Aun así: si al crear el bucket Cloudflare devuelve **10042 NotEntitled
    (403)**, **detenerse**. No completar checkout ni agregar método de pago
    sin autorización de Pandito; reportar el error tal cual.
  - El bucket futuro es **`pandito-medical-ai-media` y solo si entra en
    la capa gratis**: nunca reutilizar `pandito-mx-product-images` (es de
    PANDITO MX; solo sirve como prueba de que R2 ya está activo en la
    cuenta), igual que nunca se reutilizan las D1 `pandito-mx` /
    `pandito-mx-test`. Si crear el bucket pidiera pago/checkout o
    devolviera 10042, **detenerse**: no se despliega sin él.
  - Nota honesta de REVIEW-1: el binding `MEDIA` hoy apenas se usa en
    código, pero **no se quita** el bloque `r2_buckets` ni se salta el
    paso 5: `/api/health` exige `DB` + `MEDIA` + `ASSETS` y sin `MEDIA`
    responde 503 (§8.1). Superficie mínima no aplica a este binding.
- **D1**: crearla dentro de la capa gratis **no debería** pedir método de
  pago, pero no se afirma sin intentarlo: si pide checkout/método de pago o
  devuelve error de entitlement, **detenerse** (misma regla que R2, §0).
- Config actual (`wrangler.jsonc`, no editar salvo el `database_id` del
  paso 4): Worker `pandito-medical-ai`, `workers_dev: true`, assets `./dist`
  con binding `ASSETS`, D1 binding `DB` (`database_name:
  pandito-medical-ai`, `migrations_dir: migrations`), R2 binding `MEDIA`
  (`bucket_name: pandito-medical-ai-media`), cron `*/15 * * * *`, vars
  `APP_ENV=demo`, `DEMO_MODE=true`, `TIMEZONE=America/Mexico_City`,
  `META_PAGE_ID=1121622451045438`, observability activada. Sin
  `APP_BASE_URL` todavía (la URL futura no está viva; ver puerta previa
  y §7) y sin ningún secreto de proveedor: demo con **cero salidas de
  mensajería/correo/IA/Google** (sin secret de Turnstile tampoco hay `siteverify`).
- **PBKDF2 100k vs CPU 10 ms de Workers Free** (REVIEW-1 §4): el login puede
  devolver Error 1102 con uso repetido. La verificación del §8.4 incluye
  prueba de login repetido; no bajar iteraciones en silencio.

### 0.1 Inventario verificado en solo lectura (2026-12-07 15:12 CST)

Verificado con el conector Cloudflare de Muse
(`/opt/hatch/bin/cloudflare status` → `connected`; `whoami`; y
`execute` con puros `GET`: `/accounts`, `workers/subdomain`,
`d1/database`, `r2/buckets`, `workers/scripts`). **No se creó, modificó
ni desplegó nada** en esta verificación, y no se expone ningún token ni
el ID de cuenta (no está en los docs del proyecto).

| Recurso | Estado verificado |
|---|---|
| Conexión / cuenta | Conectada; **una sola cuenta**, tipo `standard` (creada 2026-12-05), la misma de PANDITO MX |
| Subdominio `workers.dev` de la cuenta | `pandito-mx` → la URL demo **cuando se despliegue** será `https://pandito-medical-ai.pandito-mx.workers.dev` (hoy no existe; no compartirla como si viviera) |
| D1 existentes | 2: `pandito-mx` y `pandito-mx-test` (creadas 2026-12-06). **No existe `pandito-medical-ai`** |
| Buckets R2 existentes | 1: `pandito-mx-product-images` (creado 2026-12-06). **No existe `pandito-medical-ai-media`** → R2 ya está activo/entitled en la cuenta |
| Workers existentes | 1: `pandito-mx` (creado 2026-12-06, modificado 2026-12-07). **No existe el Worker `pandito-medical-ai`** |

**¿Crear D1/R2/Worker en capa gratis requiere método de pago?**
Lo observable dice que **no debería**: Workers, D1 y R2 ya están en uso
activo en esta cuenta (Worker `pandito-mx`, 2 D1 y el bucket de PANDITO
MX), así que los tres servicios ya están habilitados y crear un recurso
más dentro de los límites Free no debería pedir alta nueva ni método de
pago. **Pero no se puede confirmar al 100 % sin intentar la creación**:
el conector no tiene scope de billing (`GET .../subscriptions` devolvió
403 por falta de `billing:read`), así que el método de pago y las
suscripciones de la cuenta **no son observables** por esta ruta. Regla
que sigue vigente: si al crear algo Cloudflare devuelve **10042
NotEntitled (403)** o pide checkout/método de pago, **detenerse** y
reportar; nada de completar pago sin autorización expresa de Pandito.

**Orden de despliegue demo gratis** (sin gasto en ningún paso; detalle en
los pasos numerados de este documento para la ruta wrangler, y en
`docs/DEPLOY-API.md` §11 para la ruta API sin wrangler autenticado:
puerta previa → cuenta en solo lectura → prueba de assets → D1 → R2 →
Worker (bundle minificado) → cron/subdomain → confirmar URL real viva →
`APP_BASE_URL` con esa URL → `SESSION_SECRET` → verificación):

1. Puerta previa verde y registrada (sección anterior): **rebuild
   limpio de `dist/` obligatorio por `sw.js`** (con las 4 variantes
   optimizadas de la foto en `dist/images/`),
   `noindex,nofollow` presente en `dist/index.html` (ya verificado en
   el `index.html` de código; aquí solo se confirma que el rebuild lo
   conserva), smoke local completo de
   **15 pasos** con `SMOKE OK: 15/15 pasos ok` y exit `0` sobre el
   árbol congelado —hoy pendiente; el 14/14 es solo histórico y un
   `--base-url` `12/12` no sustituye—, frentes de tests en verde —sin afirmar
   suite completa final— (§1 y puerta del §6), Resend en modo prueba
   (cuenta sin clave ni dominio verificado, cero salidas de correo) y auditoría
   de PNG/datos de negocio cerrada antes de crear el repo de GitHub o
   hacer el primer push. Si algo cambió desde la evidencia del
   2026-12-07, re-correr y registrar de nuevo antes de tocar Cloudflare.
2. Confirmar cuenta correcta en solo lectura: debe verse
   `pandito-mx-product-images` y subdominio `pandito-mx` (§2; inventario
   §0.1). La URL futura esperada
   `https://pandito-medical-ai.pandito-mx.workers.dev` **aún no está
   viva**; no compartirla todavía.
3. Solo ruta API: **prueba diminuta de assets/JWT antes de crear
   cualquier recurso** —antes de la D1, el bucket R2 y el Worker—
   (`docs/DEPLOY-API.md` §6.3). Si da 401/403 por el JWT de sesión,
   detenerse en esa ruta y pasar al **Plan B** (API sin Static Assets)
   o **Plan C** (login OAuth de wrangler, este runbook); nada de rodeos
   con el JWT. En ruta wrangler este paso no existe: wrangler sube los
   assets.
4. Crear D1 `pandito-medical-ai` (capa gratis) y pegar su `database_id`
   en `wrangler.jsonc` (§3–§4).
5. Crear bucket R2 privado `pandito-medical-ai-media` (§5); si devuelve
   **10042 NotEntitled (403)** o pide checkout/método de pago,
   **detenerse** sin gastar (ver arriba).
6. Migraciones remotas + seed demo + verificación en la base (§6),
   solo con la puerta smoke vigente cerrada (`SMOKE OK: 15/15`, exit
   `0`, árbol congelado; ni el 14/14 histórico ni `--base-url` `12/12`
   bastan).
7. **Rebuild limpio de `dist/` (obligatorio por `sw.js`, §7)** + deploy
   del Worker con vars demo explícitas
   (`APP_ENV=demo`, `DEMO_MODE=true`) y **cero salidas de mensajería/correo/IA/Google** (ningún secreto
   de proveedor; Resend sigue en modo prueba, sin clave ni dominio);
   anotar la URL real que imprima wrangler (§7), con el bundle
   **minificado**. En ruta API igual: primero el PUT del Worker
   (bundle minificado), cron y habilitación `workers.dev`, y
   `APP_BASE_URL` solo **después** de confirmar la URL real viva
   (segundo PUT/re-deploy si hace falta; nunca fijarla sobre la URL
   futura esperada sin verificar, `docs/DEPLOY-API.md` §7–§9).
8. `APP_BASE_URL` con la URL real ya viva + re-deploy (ruta wrangler) y
   `SESSION_SECRET` por tubería, sin imprimirlo (§7). Recién aquí la
   demo se puede anunciar/compartir, diciendo que es demo.
9. Verificación post-deploy en orden: health → pública → reserva de
   prueba → login admin + prueba CPU/1102 → cron `*/15` → cierre con
   cero salidas de mensajería/correo/IA/Google confirmado (§8).
10. Rollback si algo sale mal (§9); actualizaciones futuras (§10);
    producción solo tras el checklist §11 y autorización de Pandito.

## 1. Prerrequisitos de integración (antes de tocar Cloudflare)

La foto de REVIEW-1 (2026-12-07 14:37 CST) mostraba módulos faltantes que
`worker/index.ts` / `src/App.tsx` ya importan; al 2026-12-07 esos archivos
ya existen en local (`worker/routes/public.ts`, `worker/routes/webhooks.ts`,
`worker/integrations/cron.ts`, `src/admin/AdminApp.tsx`). Antes de
desplegar, re-confirmar que siguen ahí con los exports exactos del contrato:

- [ ] `worker/routes/public.ts` exporta `publicRouter`
- [ ] `worker/routes/webhooks.ts` exporta `webhooksRouter` (solo Messenger)
- [ ] `worker/integrations/cron.ts` exporta `processNotificationJobs(env)`
- [ ] `src/admin/AdminApp.tsx` con default export
- [ ] Node 22.12+ o 24 (evitar 23: vitest lo excluye; ver REVIEW-1 §1)

```bash
cd ~/workspace/projects/pandito-medical-ai
node --version          # >=22.12 (ideal 24)
npm ci                  # nunca `npm install` pelón: respeta el lockfile
npm run typecheck       # tsc -b --noEmit
npm test                # vitest run (suite completa: registrar resultado)
rm -rf dist             # rebuild limpio OBLIGATORIO por sw.js (ver abajo)
npm run build           # tsc -b && vite build -> dist/ (build limpio)
npm run smoke           # puerta vigente: SMOKE OK: 15/15 pasos ok, exit 0
```

**Rebuild de `dist/` obligatorio por `sw.js`:** nunca desplegar el
`dist/` que ya estaba en disco ni uno generado antes del último cambio.
Se borra y se regenera sobre el árbol exacto a desplegar, y se verifica
que `dist/sw.js` (hoy `VERSION = 'v6'`, igual que `public/sw.js`) y los
assets salieron de ese rebuild; un service worker
viejo puede seguir sirviendo la versión anterior aunque el Worker nuevo
esté arriba. Si el rebuild no se hizo así, la puerta previa está cerrada.

Evidencia ya registrada el 2026-12-07 (puerta previa): build limpio,
smoke histórico 14/14 (script pre-endurecimiento; la puerta vigente de
15 pasos sigue pendiente/congelada hasta registrar el
`SMOKE OK: 15/15 pasos ok` con exit `0` sobre el árbol congelado) y
frentes de tests en verde. Eso **no** afirma la
suite completa final: si `npm test` completo aún no se corrió sobre el
árbol que se va a desplegar, correrlo y registrar su resultado tal cual
salga, o dejar la decisión explícita del coordinador de avanzar sin esa
afirmación. Si algo de esto falla, **no desplegar**: es estado de
integración, no de Cloudflare. Corregir, re-correr y recién seguir.

## 2. Autenticación: wrangler OAuth o conector Cloudflare

El CLI local de wrangler **no está autenticado** en este entorno
(verificado 2026-12-07: `npx wrangler whoami` → *You are not
authenticated. Please run `wrangler login`*). Dos rutas válidas; nunca
pedir ni pegar tokens en el chat ni en el repo, y nunca usar la cuenta
temporal de preview (`wrangler deploy --temporary`): desplegaría en
otra cuenta, sin el subdominio `pandito-mx` ni los recursos de Pandito.

### Ruta A (Plan C, solo tras login OAuth): wrangler

```bash
npx wrangler whoami
```

- Si muestra la cuenta de Pandito → seguir al paso 3.
- Hoy dice que no hay sesión → `npx wrangler login` abre el navegador para
  autorizar con OAuth (lo hace Pandito o el coordinador en su sesión).
  Re-verificar con `npx wrangler whoami` y confirmar que es la **misma
  cuenta** donde vive `pandito-mx-product-images` (ahí está R2 activo y
  PANDITO MX; desplegar en otra cuenta sería un error silencioso).
- Alternativa CI (solo si se monta CI después): variables de entorno
  `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` guardadas como secretos
  del CI, nunca en archivos del repo. El token necesita permisos de Workers
  Scripts, D1 y R2 sobre esa cuenta.

### Ruta B (ruta prevista hoy): API por el conector Cloudflare de Muse

Como wrangler no está autenticado, esta es la ruta prevista: el
coordinador opera la API de Cloudflare con el conector ya conectado,
con la prueba de assets/JWT antes de crear cualquier recurso:

```bash
/opt/hatch/bin/cloudflare status        # si dice not_connected: authorize-url
/opt/hatch/bin/cloudflare --help        # lista de herramientas
/opt/hatch/bin/cloudflare <tool> --help # esquema exacto antes de llamar
```

- `execute` corre JavaScript contra la API de Cloudflare: sirve para crear
  la D1, crear el bucket R2 y consultar recursos sin wrangler. El paso a
  paso completo de esta ruta es `docs/DEPLOY-API.md` (orden §11: puerta
  previa → cuenta en solo lectura → **prueba de assets/JWT antes de
  crear recursos** → D1 → R2 → Worker con bundle minificado →
  cron/subdomain → URL real confirmada → `APP_BASE_URL` →
  `SESSION_SECRET` → verificación, demo fail-closed y cero salidas de mensajería/correo/IA/Google).
- Reglas del conector: confirmar cuenta, recurso y efecto antes de cada
  escritura; revisar `isError` y warnings; **no repetir una escritura cuyo
  resultado se desconoce**.
- Límite honesto — **assets/JWT**: subir el contenido de Static Assets
  exige `Authorization: Bearer <JWT de sesión>` (válido 1 h; distinto del
  JWT de completado que va en el PUT) y el conector no permite fijar
  headers. Por eso la ruta API hace primero la **prueba diminuta de
  assets** (`docs/DEPLOY-API.md` §6.3) antes de crear recursos: si da
  401/403, no inventar rodeos con el JWT (query/body/logs filtran una
  credencial) y pasar al **Plan B** (seguir por API sin Static Assets:
  SPA embebida o híbrido) o al **Plan C** (login OAuth de wrangler y
  este runbook, la ruta limpia si Pandito puede loguearse), según
  `docs/DEPLOY-API.md` §12. Ningún plan autoriza gasto ni cargar
  secretos de proveedor.

## 3. Crear la base D1 `pandito-medical-ai`

```bash
npx wrangler d1 list                    # ¿ya existe? no duplicar
npx wrangler d1 create pandito-medical-ai
```

La salida trae el `database_id` (UUID). Guardarlo para el paso 4.
Verificar:

```bash
npx wrangler d1 info pandito-medical-ai
```

## 4. Poner `database_id` en `wrangler.jsonc`

En `wrangler.jsonc`, reemplazar el placeholder por el UUID real:

```jsonc
"d1_databases": [
  {
    "binding": "DB",
    "database_name": "pandito-medical-ai",
    "database_id": "<UUID-QUE-DEVOLVIO-EL-CREATE>",
    "migrations_dir": "migrations"
  }
]
```

- El `database_id` **no es un secreto**: se commitea y se sube a GitHub
  (regla del proyecto: todo el código y config no sensible a GitHub,
  verificando el commit remoto). Ojo: hoy **aún no hay repo**; antes de
  crearlo y del primer push hay que cerrar el **bloqueo de auditoría de
  PNG y datos de negocio** de la puerta previa —nada de subir PNG ni
  datos reales del consultorio sin revisar/autorizar, ni secretos,
  exportaciones D1, datos personales o respaldos operativos; la foto
  original de la doctora nunca sube, solo en su caso los activos
  optimizados sin EXIF de `public/images/` ya auditados—.
- No tocar ningún otro campo de `wrangler.jsonc` en este paso.
- Confirmar que ya no queda el placeholder: `grep -n REPLACE_AFTER_CREATE
  wrangler.jsonc` no debe devolver nada. Con el placeholder, el deploy falla.

## 5. Crear el bucket R2 `pandito-medical-ai-media`

```bash
npx wrangler r2 bucket list             # debe verse pandito-mx-product-images
npx wrangler r2 bucket create pandito-medical-ai-media
npx wrangler r2 bucket list             # verificar que ya aparece
```

- Si `pandito-mx-product-images` no aparece en la lista, **cuenta
  equivocada**: detenerse y revisar el login del paso 2 antes de crear nada.
- Si el create devuelve 10042 NotEntitled o pide checkout/método de
  pago: detenerse, no activar suscripción ni método de pago sin
  autorización de Pandito (ver §0). El bucket futuro
  `pandito-medical-ai-media` solo se crea si es gratis; si no, no hay
  deploy (health exige `MEDIA`, §8.1) y jamás se sustituye por
  `pandito-mx-product-images`.
- El bucket queda **privado**: no habilitar acceso público ni dominio
  público R2. En la demo la foto de la doctora **no** depende de R2 ni
  se sirve desde R2: va en el build desde `public/images/` (4 variantes
  optimizadas sin EXIF, same-origin `/images/…`). R2 es un destino
  **futuro** de esa foto, hoy **sin servido desde R2**: esa migración
  posterior (subir ahí el activo optimizado, nunca el original, y
  cambiar `settings.site.doctorPhotoUrl` / `doctors.photo_url` desde el
  editor del sitio a la URL `https://…` resultante, sin rebuild, sin
  pisar una foto que el admin ya haya puesto y sin revertir un quitar
  explícito —`settings.site.doctorPhotoUrl` en `''`/`null` explícito =
  **iniciales** en la pública, sin resucitar la foto demo ni caer a
  `doctors.photo_url`—) no se da por hecha ni se
  afirma servido desde R2 hasta implementarla y verificarla.

## 6. Migraciones remotas + seed demo

```bash
# Ver qué migraciones faltan en remoto (debe listar 0001_init.sql y 0002_fixes.sql)
npx wrangler d1 migrations list pandito-medical-ai --remote

# Aplicarlas
npx wrangler d1 migrations apply pandito-medical-ai --remote

# PUERTA: antes del seed remoto, el smoke completo local debe pasar entero
# con el script vigente de 15 pasos (SMOKE OK: 15/15, exit 0, árbol
# congelado). El 14/14 del 2026-12-07 es histórico (script anterior; ahí
# se verificó el arreglo instr(...) del bug LIKE) y un --base-url 12/12
# no sustituye esta puerta.
npm run smoke                   # 3 preparación + 12 checks API = 15/15

# Cargar datos demo (idempotente: INSERT OR IGNORE, se puede re-correr)
npx wrangler d1 execute pandito-medical-ai --remote --file=migrations/seed-demo.sql
```

Verificación inmediata en la base remota:

```bash
npx wrangler d1 execute pandito-medical-ai --remote --command \
  "SELECT id, slug, name, is_demo FROM tenants;"
npx wrangler d1 execute pandito-medical-ai --remote --command \
  "SELECT email, role FROM users ORDER BY email;"
npx wrangler d1 execute pandito-medical-ai --remote --command \
  "SELECT COUNT(*) AS services FROM services WHERE tenant_id='tenant-demo';"
```

Esperado: tenant `tenant-demo` / slug `demo` con `is_demo=1`; usuarios
`admin@demo.panditomedical.ai` (clinic_admin),
`doctor@demo.panditomedical.ai` (doctor) y
`super@demo.panditomedical.ai` (superadmin); servicios demo > 0.

> ⚠️ El seed es **solo demo** (contraseñas públicas documentadas en
> `CONTRACT.md`/`README.md`). Nunca correrlo sobre una base con pacientes
> reales. Antes de producción: ver checklist del paso 11.

## 7. Build y deploy

```bash
rm -rf dist                            # rebuild limpio OBLIGATORIO por sw.js
npm run build                          # regenera dist/ (incluido dist/sw.js)
# Bundle minificado OBLIGATORIO (en ruta API es el que viaja en base64):
npx wrangler deploy --dry-run --minify --outdir /tmp/pma-bundle
ls -la /tmp/pma-bundle                 # index.js = bundle listo, revisar tamaño
npx wrangler deploy --minify           # ruta wrangler (tras login OAuth, §2)
```

Sin ese rebuild limpio no se despliega: el `dist/` previo puede traer un
`sw.js` (service worker) de otra versión y servir caché vieja sobre el
Worker nuevo. Verificar que `dist/sw.js` existe, trae `VERSION = 'v6'` y corresponde al
árbol recién compilado antes del `deploy`, y que el rebuild copió los activos
optimizados de la foto a `dist/images/` (las **4 variantes** de
`public/images/`: WebP 900×1100 y 720×880 + JPG 900×1100 y 720×880, sin
EXIF): en la demo se sirven
same-origin bajo `/images/…` vía `ASSETS` y el seed ya apunta
`doctors.photo_url` / `settings.site.doctorPhotoUrl` al WebP principal
solo si están vacíos. Eso no revierte un quitar explícito posterior:
si el admin quita la foto y guarda `settings.site.doctorPhotoUrl` en
`''`/`null` explícito, la pública muestra **iniciales**, sin resucitar
la foto demo ni caer a `doctors.photo_url`. Si falta una variante en
`dist/images/`, no
desplegar así. Mover la foto a R2 es posterior (hoy sin servido desde
R2) y editable por URL desde el editor (§5), no parte de este deploy;
el original nunca entra al build ni a GitHub. En el mismo rebuild,
confirmar que `dist/index.html` conserva el
`noindex,nofollow` ya verificado en el `index.html` de código **y el
script inline de tema del admin** (`data-admin-theme-init`; el `dist/`
viejo en disco no lo trae, verificado 2026-12-07, otra razón del
rebuild obligatorio). Hoy no hay CSP que lo bloquee; si se añade una,
ese script necesita su hash en `script-src` sin `'unsafe-inline'`
global, recalculado sobre el `dist/index.html` servido (ver
`docs/PWA.md` §1). Sin esas comprobaciones no se anuncia la URL.

(No usar un atajo que despliegue sin minificar ni sin el rebuild: el
`rm -rf dist` previo por `sw.js` y el bundle minificado son obligatorios
en ambas rutas. En ruta API no hay `wrangler deploy`: se sube el bundle
minificado de `/tmp/pma-bundle/index.js` por el conector, tras la prueba
de assets/JWT previa a crear recursos, `docs/DEPLOY-API.md` §6–§7.)

- La salida imprime la URL pública, de la forma
  `https://pandito-medical-ai.<subdominio-de-la-cuenta>.workers.dev`.
  **Anotar la URL exacta que imprima wrangler**; no adivinar el subdominio.
  En los pasos siguientes se usa como `$BASE`:

```bash
export BASE="https://pandito-medical-ai.<subdominio>.workers.dev"  # la real
```

- Confirmar en la salida del deploy que quedaron los bindings `DB`, `MEDIA`
  y `ASSETS`, las vars `APP_ENV/DEMO_MODE/TIMEZONE` y el trigger cron
  `*/15 * * * *`. Si falta un binding, no seguir: revisar `wrangler.jsonc`.

### `APP_BASE_URL` y secreto de sesión (antes de compartir la URL)

`APP_BASE_URL` hoy **no está** en las vars de `wrangler.jsonc` porque la
URL pública aún no existe. Sin ella, los enlaces de agenda/gestión que
salen por Messenger/correo quedan relativos y no sirven fuera del sitio
(`worker/integrations/types.ts`). En cuanto el primer deploy imprima la
URL real:

1. Verificar primero que la URL real responde (p. ej. `curl -s
   "$BASE/api/health"`; puede dar 503 si aún falta un binding, pero la
   URL debe ser la que imprimió el deploy y responder como este
   Worker, no la futura esperada sin comprobar). Recién entonces
   agregar a `vars` en `wrangler.jsonc` (no es secreto; se commitea):
   `"APP_BASE_URL": "https://pandito-medical-ai.<subdominio>.workers.dev"`
   con el subdominio **exacto** que imprimió wrangler. Forma obligatoria: `APP_BASE_URL` exacta `https://<host verificado>`: sin credenciales, sin puerto, sin query, sin hash y sin slash final, fijada solo tras verificar que esa URL real responde (nunca sobre la URL futura esperada).
   Mantener `APP_ENV=demo` y `DEMO_MODE=true` tal cual: la demo solo es
   demo con señal explícita, y `APP_ENV=production` o `DEMO_MODE=false`
   bloquearían el login demo (fail-closed a propósito).
2. Re-desplegar para que la var entre: `npx wrangler deploy --minify`.
3. Generar el secreto de sesión —hoy **por generar**, no existe
   ninguno cargado— (nunca en el repo, nunca en el chat ni en logs; se
   genera y se sube en la misma tubería, sin imprimirlo ni exponerlo;
   en ruta API se carga por el flujo de secretos del conector con el
   mismo criterio, sin que el valor pase por retornos de `execute`):

```bash
openssl rand -base64 48 | npx wrangler secret put SESSION_SECRET
npx wrangler secret list                # solo nombres, nunca valores
curl -s "$BASE/api/health"              # re-verificar tras secret + var
```

`SESSION_SECRET` firma sesiones/state OAuth; rotarlo invalida sesiones
activas. Si algún día se pasa a producción se rota de nuevo (§11).

Las integraciones (DeepSeek, Messenger, Resend, Turnstile, Google) son
opcionales y quedan desactivadas sin credenciales; se cargan después según
`docs/INTEGRATIONS-SETUP.md`, cada una con su autorización. **Resend en
concreto:** la cuenta ya está abierta a nombre de Pandito, pero **sin
clave API cargada y sin dominio verificado**, así que queda en **modo
prueba / cero salidas** en esta demo: no cargar la clave por chat ni en
el repo (solo flujo seguro de secretos, con autorización) y no dar por
hecho ningún remitente real hasta verificar el dominio (SPF/DKIM/DMARC), y
**`reply_to` no se usa**: el correo de contacto es solo contacto
manual, no remitente ni `reply_to`. **DeepSeek en concreto:** cuenta
abierta a nombre de Pandito **y con saldo**, pero **sin clave
cargada** (`DEEPSEEK_API_KEY` ausente): la IA queda apagada/en
adaptador de prueba y el saldo no activa nada en esta demo. Sin secretos de
integración la demo de reservas + admin funciona igual y queda con
**cero salidas de mensajería/correo/IA/Google**: ningún adaptador envía de
verdad (apagado o adaptador de prueba que registra y no envía; la IA del
seed va apagada). En código, admin, reserva pública, manage público y recepcionista DeepSeek leen `settings.automations`, filtran pre-batch (el aviso apagado o fuera de canal ni nace `pending`) y despachan de inmediato tras el commit; el cron `*/15` queda como red de seguridad. Solo Messenger + Resend. En demo explícito o con señales demo contradictorias ese despacho hereda cero salidas de mensajería/correo/IA/Google (`test_logged`); la única salida externa posible en ese estado es el `POST` de Turnstile `siteverify`, y solo si `TURNSTILE_SECRET_KEY` estuviera configurado (en esta demo no se carga, así que ni eso sale). En este
despliegue demo **no** se carga ningún secreto de proveedor; el único
secreto esperado al verificar es `SESSION_SECRET`. Hasta que el primer
deploy imprima la URL real y el §8 pase, la URL futura esperada
`https://pandito-medical-ai.pandito-mx.workers.dev` **no está viva** y no
se comparte como enlace funcionando.

## 8. Verificación post-deploy (en orden)

### 8.1 Health

```bash
curl -s -w "\n%{http_code}\n" "$BASE/api/health"
# Esperado 200: {"ok":true,"service":"pandito-medical-ai","env":"demo",
#   "demo":true,"bindings":{"db":true,"media":true,"assets":true}}
```

Health **exige los tres bindings** (`DB`, `MEDIA`, `ASSETS`): si falta
uno responde `ok:false` con **503** y el `bindings` dice cuál —no se
anuncia la demo así ni se «arregla» quitando el binding de la config—.
Si `demo` no es `true` o `env` no es `demo`, la config desplegada no es la
de este runbook: detenerse y revisar vars.

### 8.2 Página pública y API pública

```bash
curl -sI "$BASE/" | head -n 5                       # 200, HTML del SPA
curl -s "$BASE/?tenant=demo" -o /dev/null -w "%{http_code}\n"
curl -s "$BASE/api/public/site?tenant=demo" | head -c 600
```

Esperado: sitio demo de Ginecología Integral (DEMO) con servicios,
clínica `clinic-demo`, doctora `doctor-demo`, horarios y FAQ; chequeo
ginecológico completo **$1,200 MXN permanente**, lunes a viernes con
**6 lugares** por día (inicios 16:40, 17:20, 18:00, 18:40, 19:20 y
20:00); correo de contacto `ginecologiaintegralgto@gmail.com` y
**teléfono de contacto 956 509 1964** visible con enlaces
`tel:+529565091964` y `https://wa.me/529565091964` (solo contacto humano;
la automatización es solo por Messenger, sin WhatsApp Cloud API; Resend
en modo prueba, sin prometer correo automático). Si el precio, el
horario, el correo o el teléfono no aparecen o son otros, el seed
cargado no es el vigente: detenerse y corregirlo antes de anunciar.
Confirmar también que la demo responde con el `noindex,nofollow`
ya verificado en el `index.html` de código (presente en
`dist/index.html` y en la respuesta pública) y que la **foto de la
doctora** carga desde `/images/dra-blanca-carranza-900x1100.webp` (o la
URL editable que el admin haya puesto), con las 4 variantes presentes en
`dist/images/` y sin servido desde R2. Si el admin quitó la foto y
guardó `settings.site.doctorPhotoUrl` en `''`/`null` explícito, lo
esperado en cambio son las **iniciales** de la doctora (quitar
explícito = iniciales): verificar que no resucita la foto demo ni
aparece `doctors.photo_url` como respaldo. **Sin publicar y con consentimiento de uso/publicación por registrar**: sin despliegue la foto no está publicada; antes de compartir una URL que la muestre hay que registrar ese consentimiento o quitarla explícito (iniciales): no anunciar la URL con la foto visible hasta cerrar eso. Abrir `$BASE` en navegador
(móvil incluido) y confirmar que se ve la etiqueta DEMO y que todo botón
visible funciona o no existe.

### 8.3 Disponibilidad y reserva de prueba

La disponibilidad de la demo es **solo un ejemplo, no disponibilidad
real**: la plataforma es la fuente de verdad (*primary*) y el espejo de
Google Calendar no está conectado, así que ningún horario de la demo se
ofrece a una paciente como libre o apartable (ver `docs/KB-FAQ.md`).
Esta sección solo prueba el flujo con datos ficticios.

Elegir una fecha futura en día hábil según los horarios sembrados
(`America/Mexico_City`) y pedir slots:

```bash
FECHA="2027-01-04"   # ajustar a un día hábil futuro con horario demo
curl -s "$BASE/api/public/availability?tenant=demo&serviceId=service-demo-consulta&clinicId=clinic-demo&doctorId=doctor-demo&date=$FECHA"
```

Tomar un `startAt` **de la respuesta** (no inventarlo) y crear la reserva
de prueba con datos ficticios evidentes:

```bash
curl -s -X POST "$BASE/api/public/appointments" \
  -H 'content-type: application/json' \
  -d '{
    "tenantSlug": "demo",
    "serviceId": "service-demo-consulta",
    "clinicId": "clinic-demo",
    "doctorId": "doctor-demo",
    "startAt": "<START_AT_COPIADO_DE_AVAILABILITY>",
    "patient": {"fullName": "Paciente Prueba Deploy", "phone": "4620000000", "email": "prueba@demo.panditomedical.ai"},
    "notifyChannel": "email",
    "consent": true
  }'
```

Esperado: `201` con `appointment {id, code, startAt, endAt, status,
serviceName}`, `manageToken` y `manageUrl`. Después:

```bash
curl -s "$BASE/api/public/manage/<MANAGE_TOKEN>"                 # ve su cita
curl -s -X POST "$BASE/api/public/manage/<MANAGE_TOKEN>/cancel"  # {"ok":true}
```

Y repetir la misma reserva sobre el mismo slot ocupado debe fallar con
error de conflicto (anti-sobreposición), no crear duplicado. Al terminar,
cancelar la cita de prueba para no ensuciar la demo.

### 8.4 Login admin

```bash
curl -s -c /tmp/pma-cookies.txt -X POST "$BASE/api/auth/login" \
  -H 'content-type: application/json' \
  -d '{"email":"admin@demo.panditomedical.ai","password":"DemoAdmin2026!"}'
curl -s -b /tmp/pma-cookies.txt "$BASE/api/auth/me"
curl -s -b /tmp/pma-cookies.txt "$BASE/api/admin/dashboard" | head -c 400
```

Esperado: login OK con cookie HttpOnly, `/me` devuelve el usuario
`clinic_admin` del tenant demo y el dashboard responde métricas. Abrir
también `$BASE/admin` en navegador y entrar con las credenciales demo.

**Prueba de CPU (REVIEW-1 §4, obligatoria en Free):** repetir el login
~20 veces seguidas y revisar que no aparezcan errores 1102:

```bash
for i in $(seq 1 20); do
  curl -s -o /dev/null -w "%{http_code}\n" -X POST "$BASE/api/auth/login" \
    -H 'content-type: application/json' \
    -d '{"email":"admin@demo.panditomedical.ai","password":"DemoAdmin2026!"}'
done
npx wrangler tail pandito-medical-ai --format pretty   # buscar exceededCpu/1102
```

(Ojo: el rate limit es 10 intentos/15 min por IP+email; si empieza a
responder 429 es el rate limit actuando, no el 1102. Para la prueba de CPU
pura, espaciar o variar el email entre intentos válidos e inválidos, y
anotar qué se observó.) Si hay 1102 repetidos: **no enseñar la demo así**;
decidir explícitamente con Pandito entre Workers Paid ($5 USD/mes, requiere
su autorización) o el compromiso demo documentado en REVIEW-1 §4. No bajar
iteraciones PBKDF2 en silencio.

### 8.5 Cron `*/15`

El cron procesa `notification_jobs` vencidos cada 15 minutos y es la red
de seguridad: en código, admin, reserva pública, manage público y recepcionista DeepSeek leen `settings.automations`, filtran pre-batch (el aviso apagado o fuera de canal ni nace `pending`) y despachan de inmediato tras el commit; el cron `*/15` queda como red de seguridad. Solo Messenger + Resend. En demo explícito o con señales demo contradictorias ese despacho hereda cero salidas de mensajería/correo/IA/Google (`test_logged`); la única salida externa posible en ese estado es el `POST` de Turnstile `siteverify`, y solo si `TURNSTILE_SECRET_KEY` estuviera configurado (en esta demo no se carga, así que ni eso sale). Verificar:

1. Dashboard Cloudflare → Workers → `pandito-medical-ai` → Settings →
   Triggers: debe existir el cron `*/15 * * * *`.
2. Logs en vivo esperando el siguiente cuarto de hora:

```bash
npx wrangler tail pandito-medical-ai --format pretty
```

3. Confirmar efecto en datos (bitácora / jobs procesados):

```bash
curl -s -b /tmp/pma-cookies.txt "$BASE/api/admin/notification-logs" | head -c 400
npx wrangler d1 execute pandito-medical-ai --remote --command \
  "SELECT status, COUNT(*) AS n FROM notification_jobs GROUP BY status;"
```

Esperado: corrida del cron sin errores en logs (en Free, lotes pequeños por
corrida; si el cron truena por CPU, aplica la misma decisión que en 8.4).
Para probar el handler sin esperar, en local:
`npx wrangler dev --test-scheduled` y luego
`curl "http://127.0.0.1:8787/__scheduled"`.

### 8.6 Cierre de la verificación

- [ ] `/api/health` 200 con `env=demo`, `demo=true` y
      `bindings:{db:true,media:true,assets:true}` (503 = falta un binding)
- [ ] Página pública carga, etiqueta DEMO visible, móvil correcto y
      `noindex,nofollow` presente en la respuesta pública (ya
      verificado en el `index.html` de código y conservado en
      `dist/index.html`; sin eso no se comparte la URL)
- [ ] Chequeo $1,200 MXN permanente, lunes a viernes con 6 lugares
      (16:40–20:00), correo de contacto
      `ginecologiaintegralgto@gmail.com` y teléfono de contacto
      956 509 1964 (`tel:+529565091964` / wa.me) visible como contacto
      humano; automatización solo por Messenger, Resend en modo prueba,
      espejo de Google no conectado y disponibilidad demo solo de
      ejemplo, no real
- [ ] Foto de la doctora visible desde `/images/…` (4 variantes
      optimizadas del build; R2 futuro, hoy sin servido desde R2,
      original fuera de GitHub) **solo con el consentimiento de
      uso/publicación ya registrado** (hoy sin publicar y por registrar);
      o, si el admin la quitó guardando
      `settings.site.doctorPhotoUrl` en `''`/`null` explícito,
      **iniciales** visibles sin que resucite la foto demo ni
      `doctors.photo_url`
- [ ] Reserva de prueba creada, vista por manage link y cancelada
- [ ] Slot ocupado rechaza duplicado
- [ ] Login admin OK por API y por `/admin`; prueba repetida sin 1102
      (o decisión Paid/compromiso tomada y documentada)
- [ ] Admin: abrir un hilo limpia el badge de no leídos y
      `POST …/conversations/:id/mark-read` responde idempotente sin
      reabrir una conversación cerrada; `PUT settings/site` con
      `doctorPhotoUrl`/`messengerUrl`/`mapUrl` inválidos (o sus alias
      snake_case) responde `400` sin persistir, y el tombstone
      (`doctorPhotoUrl` en `''`/`null`) se guarda tal cual
- [ ] Cron presente y con corrida limpia en logs
- [ ] **Cero salidas de mensajería/correo/IA/Google confirmado** (única
      salida externa posible en demo/contradicción: Turnstile `siteverify`
      si hubiera secret, que en esta demo no se carga): sin secretos de
      proveedor cargados (`wrangler secret list` muestra solo
      `SESSION_SECRET`, nombres nunca valores, valor nunca impreso),
      integraciones apagadas/adaptador de prueba e IA apagada —Resend en
      modo prueba: cuenta sin clave ni dominio verificado; DeepSeek con
      saldo sin clave, IA apagada—; automations filtran pre-batch y
      despachan de inmediato en admin/pública/manage/DeepSeek sin salir
      en demo; tenant `tenant-demo` con `is_demo=1`; `dist/` del deploy
      salió del rebuild limpio obligatorio por `sw.js` (`VERSION = 'v6'`)
- [ ] URL real anotada y compartida a Pandito (es demo, decirlo así);
      antes de este punto la URL futura no se compartía como viva

## 9. Rollback

Rollback de **código** (Worker + assets + cron vuelven a una versión
anterior; **no** revierte D1 ni secretos):

```bash
npx wrangler deployments list           # identificar versión anterior sana
npx wrangler rollback [<version-id>] --message "rollback demo: <motivo>"
curl -s "$BASE/api/health"              # re-verificar tras el rollback
```

- Sin `<version-id>`, wrangler vuelve a la versión inmediatamente anterior.
- **D1 no se revierte con rollback.** Si una migración salió mal: no
  improvisar. Opciones, en orden: (a) migración correctiva nueva
  (`0002_*.sql`) aplicada con el paso 6; (b) Time Travel de D1 a un punto
  anterior — es destructivo para datos posteriores, exige autorización de
  Pandito y respaldo previo:

```bash
# Respaldo antes de cualquier operación destructiva (NUNCA subir a GitHub)
npx wrangler d1 export pandito-medical-ai --remote \
  --output ~/workspace/projects/pandito-medical-ai-backup-$(date +%F-%H%M).sql
```

- Secretos: rotar/borrar con `wrangler secret put/delete`; el rollback de
  código no los toca. Rotar `SESSION_SECRET` invalida sesiones activas.
- R2: el bucket no se borra en un rollback. Borrar bucket/base/Worker es
  otra operación, con autorización expresa, fuera de este runbook.

## 10. Actualizaciones posteriores (deploy normal)

```bash
cd ~/workspace/projects/pandito-medical-ai
git pull                                # código ya en GitHub (cuando exista repo)
npm ci && npm run typecheck && npm test
rm -rf dist && npm run build            # rebuild limpio obligatorio por sw.js
npx wrangler d1 migrations list pandito-medical-ai --remote   # ¿hay nuevas?
npx wrangler d1 migrations apply pandito-medical-ai --remote  # solo si hay
npx wrangler deploy --minify
curl -s "$BASE/api/health"
```

Orden seguro: migraciones **compatibles hacia atrás** primero, deploy
después; si una migración rompe la versión anterior, coordinar ventana y
tener listo el rollback del paso 9. El seed demo **no** se re-corre en
actualizaciones salvo que se quiera reponer datos demo.

## 11. Checklist pre-producción (antes de pacientes/datos reales)

Nada de esto se activa sin autorización de Pandito; es la lista para cuando
el primer consultorio pase de demo a real.

**Datos e identidad**
- [ ] Datos reales confirmados por Pandito/su tía: nombre de la doctora,
      dirección, horarios, servicios, precios y duraciones. Primer tenant:
      **Ginecología Integral Gto** (página de Facebook `1121622451045438`;
      teléfono/WhatsApp de contacto confirmado **956 509 1964**, correo
      de contacto `ginecologiaintegralgto@gmail.com`, chequeo de
      **$1,200 MXN permanente**, horario lunes a viernes con 6 lugares
      (16:40, 17:20, 18:00, 18:40, 19:20 y 20:00) y dirección ya en el
      seed demo, a re-confirmar con la doctora antes de producción). **No usar** el teléfono, correo ni
      username de la otra página descartada en `CONTRACT.md`, y el
      teléfono publicado sigue siendo solo contacto humano: sin WhatsApp
      Cloud API hasta que Pandito lo pida.
- [ ] Tenant real creado sin seed demo; usuarios demo eliminados o con
      contraseñas cambiadas (las del seed son públicas: inaceptables en
      producción). `DEMO_MODE=false`, `APP_ENV=production` en vars.
- [ ] Aviso de privacidad real (plantilla de `docs/SECURITY-PRIVACY.md`
      revisada), consentimiento y tratamiento de datos de salud conforme a
      la normativa mexicana aplicable; sin expedientes ni diagnósticos en
      la plataforma hasta validar seguridad/privacidad.

**Seguridad**
- [ ] `SESSION_SECRET` fuerte y rotado al pasar a producción.
- [ ] Turnstile activo en la reserva pública (`TURNSTILE_SITE_KEY` var +
      `TURNSTILE_SECRET_KEY` secreto) antes de exponerla.
- [ ] Decisión Workers Paid tomada: en producción, Paid resuelve el CPU de
      login/cron y permite subir PBKDF2 a 600k (OWASP) con rehash-al-login
      (`needsRehash` cableado). En Free con datos reales: no.
- [ ] Acceso a la cuenta Cloudflare con 2FA; quién puede desplegar definido.
- [ ] Rate limits, auditoría y exportación CSV de pacientes revisados.

**Integraciones (cada una con su autorización, ver INTEGRATIONS-SETUP)**
- [ ] Resend: hoy solo cuenta abierta, **sin clave cargada y sin dominio
      verificado (modo prueba)**, y **`reply_to` no usado** (el correo
      de contacto no es remitente ni `reply_to`). Para producción:
      clave cargada por flujo seguro (nunca por chat/repo), dominio
      verificado (SPF/DKIM/DMARC), remitente real y decisión explícita
      sobre `reply_to`, con autorización de Pandito.
- [ ] Messenger: app Meta, Page Access Token, webhook
      `https://<dominio>/api/webhooks/messenger`, App Review para público
      general, ventana de 24 h respetada. Sin WhatsApp hasta que Pandito
      lo pida.
- [ ] DeepSeek: hoy cuenta abierta a nombre de Pandito **con saldo**,
      pero **sin clave cargada** (IA apagada). Para producción: clave
      cargada por flujo seguro con autorización, base de conocimiento
      revisada, regla dura de no enviar datos sensibles ni diagnósticos
      verificada en prompts.
- [ ] Google Calendar (opcional): hoy el espejo **no está conectado**.
      Para conectarlo: OAuth con scopes mínimos, tokens cifrados con
      `TOKEN_ENCRYPTION_KEY`, desconexión probada y verificación de que
      las citas existentes bloquean por empalme. La plataforma sigue
      siendo la fuente de verdad (*primary*); hasta conectar y verificar
      el espejo, la disponibilidad demo es ejemplo, no real.

**Operación**
- [ ] Dominio definitivo conectado (compra/conexión solo con autorización)
      y `workers_dev` evaluado (apagarlo si el dominio ya sirve todo).
- [ ] Respaldos D1 programados y restauración probada en una base de
      prueba; exportaciones nunca a GitHub.
- [ ] Monitoreo: logs/observability revisados, alertas de errores y de
      cron caído, métricas `exceededCpu`/1102 en cero.
- [ ] Pruebas completas en el entorno real: reserva, reagenda, cancelación,
      lista de espera, recordatorios por correo/Messenger, panel completo,
      concurrencia anti-sobreposición.
- [ ] Costos confirmados con Pandito (Workers Paid, dominio, Resend,
      DeepSeek) antes de activar cualquier servicio de pago.

---

*Referencias: `CONTRACT.md` (API, bindings, reglas), `docs/REVIEW-1.md`
(riesgos R2/PBKDF2/versiones), `docs/INTEGRATIONS-SETUP.md` (secretos por
proveedor), `docs/SECURITY-PRIVACY.md`, `README.md` (local y credenciales
demo).*
