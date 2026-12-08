# Integraciones — configuración

Guía verificada contra el código el 2026-12-07 (`worker/lib/types.ts`,
`worker/integrations/*` —incluidos `cron.ts` y `notifications.ts`—,
`worker/routes/{admin,public,webhooks,google}.ts`,
`src/public/{data.ts,PublicApp.tsx,BookingFlow.tsx,Turnstile.tsx}`,
`src/admin/views/SiteEditor.tsx`, `migrations/seed-demo.sql`,
`public/images/`, `public/sw.js` (SW v6) y `wrangler.jsonc`). **Ninguna integración está conectada
todavía y nada de esto afirma publicación ni despliegue**: **sin repo, sin
despliegue y sin URL**, no hay credenciales cargadas ni se afirma conexión
alguna, y la **puerta de smoke de 15 pasos sigue pendiente** (el 14/14 es
histórico, no cierre vigente). Todas son adaptadores
opcionales: sin credenciales la plataforma (reservas, panel, calendario)
sigue funcionando y cada adaptador registra "no enviado / no configurado"
sin fingir éxito.

**WhatsApp Cloud API no forma parte de esta entrega** (decisión expresa
2026-12-07): la única automatización de mensajería prevista es Messenger
sobre la página Ginecologia Integral Gto, page_id `1121622451045438`
(ninguna otra página ni perfil personal), más correo (Resend). El teléfono
del consultorio, 956 509 1964, es solo contacto visible con enlaces `tel:`
(`tel:+529565091964`) y `wa.me` (`https://wa.me/529565091964`) que abre la persona usuaria: no hay WhatsApp Cloud API, ni
webhook, ni envío/recepción automatizada por WhatsApp. No construir ni
prometer automatización de WhatsApp hasta que se pida.

Configuración declarada en `wrangler.jsonc` (esto **no afirma que esté
desplegada** ni que alguna integración esté conectada): `APP_ENV=demo`,
`DEMO_MODE=true`, `TIMEZONE=America/Mexico_City`,
`META_PAGE_ID=1121622451045438`.

Estado demo obligatorio: **sin pacientes reales** (solo datos ficticios
etiquetados), página demo con **`noindex,nofollow`** y **disponibilidad de
ejemplo, no real**, hasta conectar el espejo de Google Calendar y
sincronizar los ocupados reales de la agenda de la doctora. Mientras tanto
ningún horario mostrado es apartable ni debe ofrecerse como libre a una
paciente real. Sin cumplimiento normativo declarado: el aviso de
privacidad es una **plantilla pendiente de revisión** profesional, no un
aviso válido todavía.

Secretos: en esta guía y en GitHub van **solo los nombres**, nunca valores.
Los valores se cargan únicamente por el flujo seguro
(`npx wrangler secret put <NOMBRE>` o el panel de secretos de Cloudflare;
en local, `.dev.vars` ignorado por Git), nunca por chat, código ni docs.

## Regla demo: cero salidas en el estado actual

En el estado exacto actual (demo, sin credenciales cargadas) hay **cero
salidas reales** por todos los canales, sin contradicción. La **única
excepción potencial** a esa regla es Turnstile: `verifyTurnstile`
(`worker/routes/public.ts`) solo revisa si existe
`TURNSTILE_SECRET_KEY`, sin freno de demo/contradicción; si ese secret
estuviera cargado, una reserva pública o lista de espera sí haría el
`fetch` de verificación a `siteverify` de Cloudflare aun en demo o con
señales contradictorias. Hoy el secret **no está cargado** (ni la
sitekey: van juntos, ver Turnstile), así que en el estado actual tampoco
hay salida a `siteverify` y el cero salidas se mantiene completo:

- Messenger y Resend **nunca envían** con `DEMO_MODE='true'` **o**
  `APP_ENV='demo'` (basta una de las dos; `isDemo` en
  `worker/integrations/types.ts`), aunque existieran token/key válidos:
  devuelven `test_logged` y quedan registrados como prueba.
- DeepSeek **no llama a su API**, con doble protección. Primero, el
  estado actual: cuenta ya abierta a nombre de Pandito y con saldo, pero
  adaptador apagado/en prueba y **sin clave cargada**
  (`DEEPSEEK_API_KEY` no está cargada); el saldo por sí solo no conecta ni
  enciende la IA. Segundo, el código **sí tiene freno de demo/contradicción**:
  en `runAssistant` (`worker/integrations/deepseek.ts`), si
  `isDemo(env)` o `hasContradictoryDemoSignals(env)` (en
  `worker/integrations/types.ts`), devuelve el fallback seguro con
  status `test_logged` **antes** de cualquier `fetch` a
  `api.deepseek.com`, aunque hubiera una `DEEPSEEK_API_KEY` válida y la
  IA estuviera encendida (`ai-settings.enabled=true`); sin clave
  devuelve `not_configured`, también sin llamar. `isDeepSeekConfigured`
  igualmente es falso en demo o con señales contradictorias. Es decir,
  cargar la key y encender la IA en demo **no** rompe el cero salidas:
  no hay gasto ni datos hacia DeepSeek. La llamada real solo es posible
  fuera de demo y sin contradicción (`APP_ENV=production` +
  `DEMO_MODE=false`), además de key presente e IA encendida. Aun así, en
  demo la key **no se carga** y la IA se mantiene apagada hasta validar
  (defensa en profundidad; ver DeepSeek).
- Google Calendar no sincroniza nada: sin credenciales OAuth ni
  autorización de la doctora, el espejo está desactivado, y **en demo o con
  señales contradictorias el cron hace cero salidas a Google** (ni freeBusy,
  ni tokens, ni eventos espejo), aunque existieran credenciales o una
  conexión guardada.
- Turnstile: sin `TURNSTILE_SECRET_KEY` cargado no hay llamada a
  `siteverify`. Es la única salida que el demo/contradicción **no**
  frena por código: con el secret presente, `verifyTurnstile` llamaría a
  `siteverify` aunque `APP_ENV`/`DEMO_MODE` dijeran demo o se
  contradijeran. Por eso el secret no se carga solo ni antes de tiempo:
  va junto con `TURNSTILE_SITE_KEY` en el paso de activación (ver
  Turnstile), y hasta entonces no hay ni widget ni `siteverify`.
- WhatsApp: no hay WhatsApp Cloud API; el enlace `wa.me` del teléfono
  visible es un enlace de contacto que abre la persona usuaria, no una
  salida automatizada de la plataforma.
- Salir de demo (`APP_ENV=production` + `DEMO_MODE=false`) habilita los
  envíos reales y a la vez bloquea las cuentas demo. Ese cambio va **al
  final** del orden de activación, con todo ya validado.

## Automations y despacho de notificaciones (Messenger + Resend)

Estado verificado en código (2026-12-07): **admin, reserva pública,
manage público (cancelar/reagendar) y la recepcionista DeepSeek** leen
`settings.automations` del tenant justo antes de crear/planear/mutar,
**filtran pre-batch** donde aplica y **despachan de inmediato** tras el
commit. El cron de 15 minutos ya no es el camino principal de la
confirmación: es la **red de seguridad** para lo que quede `pending`
(fallo del despacho inmediato, mutación sin despacho o pre-lectura
manage fallida). Nada de esto enciende un canal: en demo/contradicción
todo despacho cae a `test_logged` con cero salidas (ver regla demo) y
sin credenciales tampoco se finge envío.

- **Qué gobierna `automations`:** confirmación y recordatorios
  (`confirmation`, `reminder24h`/`reminder_24h`,
  `reminder2h`/`reminder_2h`) por regla y canal. Los únicos canales
  automatizados son **`email` y `messenger`** (`both` = ambos); un
  canal fuera de esos —p. ej. `channel: 'whatsapp'` o
  `channels: ['whatsapp']`/vacío— es **ningún canal, fail-closed**:
  WhatsApp jamás es canal de automatización (el 956 509 1964 sigue
  siendo solo contacto visible `tel:`/`wa.me`). Sin fila, JSON ilegible
  o error de lectura rige el default "todo encendido" para no dejar
  sin avisos a un tenant que nunca abrió el panel; un apagado real
  solo manda cuando la lectura devuelve la regla guardada.
- **Filtro pre-batch:** el aviso apagado o fuera de canal **ni nace
  `pending`** (`BookingOptions.notificationJobFilter` en booking;
  mismo criterio en admin/DeepSeek), así el cron no puede reclamarlo
  entre el commit y el despacho. El snapshot se lee justo antes de la
  operación: un cambio del panel en ese instante aplica desde la
  siguiente operación, no retroactivamente a jobs ya planeados (el
  cron no re-lee `automations` al procesar).
- **Despacho inmediato:** tras el commit se procesan solo los jobs
  vencidos de esa cita (`processDueNotificationJobs` acotado por
  `appointmentId`): admin y la vía pública (reserva y manage) con
  `waitUntil`, sin bloquear ni romper la respuesta; DeepSeek esperado
  dentro de la tool, porque el webhook no le pasa `ExecutionContext`.
  Replay idempotente de la reserva y reagendado manage no-op **no
  re-despachan** ni duplican jobs. Todo despacho pasa por el mismo
  procesador, así hereda las guardas de demo/contradicción y el
  fallback a correo; un fallo del despacho no revierte la cita y el
  cron reintenta.
- **Transaccionales sin interruptor:** cancelación y reagendado no
  tienen clave en el panel; son avisos transaccionales que solo frenan
  consentimiento/canal (los recordatorios del reagendado sí se filtran
  por `automations`). Residual honesto: si la pre-lectura manage no
  encuentra la cita o D1 falla, cancelar va sin filtro ni despacho
  inmediato y reagendar va sin filtro; lo que quede `pending` sale en
  el próximo cron (≤15 min).
- **Seed demo actual:** `confirmation` y `reminder24h` encendidos solo
  por `messenger`, `reminder2h` apagado sin canales. Las claves extra
  del seed (`email.enabled=false`, `whatsapp.automation=false`) son
  notas de estado, no kinds: no apagan ni encienden jobs por sí solas;
  manda la regla de cada aviso. Aun con la regla encendida, hoy no sale
  nada real: Messenger sin token/App Review y Resend en modo prueba,
  además del freno de demo.

## Contexto: primer consultorio (Ginecología Integral, GTO)

Datos reales aportados por Pandito el 2026-12-07, para la base de
conocimiento y las plantillas cuando se active cada adaptador:

- **Dra. Blanca Carranza**, Plaza de la Paz número 20, consultorio 14, segundo
  piso, Col. Centro, Guanajuato, Gto.
- **Servicio estrella: Chequeo ginecológico completo, $1,200 MXN**, precio
  **permanente, sin fecha de término** (confirmado 2026-12-07): nunca
  presentarlo como oferta por tiempo limitado ni con escasez. Es editable
  en el panel admin (Servicios); si cambia ahí, hay que actualizar sitio,
  KB, FAQ y respuestas de Messenger para que coincidan. Es lo primero que
  debe ofrecer la recepcionista. Incluye consulta, Papanicolaou,
  ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas,
  detección de cáncer cérvico uterino y detección de cáncer ovárico.
- **Horario:** lunes a viernes, chequeo de 40 minutos, inicios 16:40,
  17:20, 18:00, 18:40, 19:20 y 20:00 (6 lugares; termina 20:40).
- **Página de Facebook:** Ginecologia Integral Gto (Ginecología Integral,
  GTO), page_id `1121622451045438` (casi vacía; no confundir con otra
  página parecida). Es la **única** página con automatización de
  Messenger prevista; ninguna otra página ni perfil personal.
- **Teléfono de contacto visible:** 956 509 1964, autorizado solo como
  contacto visible/manual con enlaces `tel:+529565091964` y
  `https://wa.me/529565091964`. **Sin WhatsApp Cloud API**, sin cliente,
  sin plantillas, sin webhook y sin notificaciones ni automatización de
  WhatsApp.
- **Correo de contacto confirmado:** `ginecologiaintegralgto@gmail.com`,
  **editable** en el editor de la página (`settings.site.email`); si se
  edita ahí, hay que actualizar sitio, KB, FAQ y respuestas para que
  coincidan. Es solo contacto manual: **nunca remitente de Resend ni
  `reply_to`** (`reply_to` retirado hasta autorización explícita; ver
  Resend).

**Pendientes que bloquean la activación real:** cédula profesional
(sin confirmar: no inventarla, igual que formas de pago, preparación ni
entrega de resultados), registro del consentimiento de la doctora para
su foto (sin publicar aún), credenciales de Meta/Google, App Review de
Meta, configurar `TURNSTILE_SITE_KEY` y `TURNSTILE_SECRET_KEY`
**juntos** (el widget ya está cableado en el front; ver Turnstile), y
revisión legal/privacidad (aviso de privacidad en plantilla pendiente
de revisión; sin cumplimiento normativo declarado).
DeepSeek: **cuenta ya abierta a nombre de Pandito y con saldo**, pero sigue
**apagado/en prueba y sin `DEEPSEEK_API_KEY` cargada** hasta cargar la clave
por el flujo seguro y validar; el saldo por sí solo no basta.
Resend: cuenta abierta a nombre de Pandito, pero **sin
`RESEND_API_KEY` cargada ni dominio verificado**, en modo prueba. Sin resolver lo anterior no se debe afirmar
conexión, despliegue ni cumplimiento.

## Foto de la doctora: activos locales, editor/settings y R2 futuro

Foto real de la Dra. Blanca Carranza recibida el 2026-12-07, optimizada y
sin EXIF según el código/seed. **Sin publicar aún, consentimiento por registrar** (no consta registrado): sin ese registro no se publica y
se muestran las iniciales, aunque existan los archivos. Los activos existen localmente en
`public/images/`, en dos tamaños y dos formatos:

| Activo en `public/images/` | Tamaño | Uso |
| --- | --- | --- |
| `dra-blanca-carranza-900x1100.webp` | 900×1100 | Principal / ruta por defecto |
| `dra-blanca-carranza-720x880.webp` | 720×880 | Móvil (`srcSet` WebP) |
| `dra-blanca-carranza-900x1100.jpg` | 900×1100 | Respaldo JPG |
| `dra-blanca-carranza-720x880.jpg` | 720×880 | Respaldo JPG móvil (`srcSet`) |

**No se afirma publicación ni despliegue:** que los archivos vivan en
`public/images/` no significa que estén en internet, y esta guía no
afirma repositorio, build vigente, deploy ni URL pública alguna. Solo
tras un build y despliegue verificados la ruta same-origin
`/images/dra-blanca-carranza-900x1100.webp` respondería en el sitio.

Cómo la consume la página pública (`src/public/data.ts`,
`src/public/PublicApp.tsx`), con esta precedencia:

1. `settings.site.doctorPhotoUrl` (editable en el editor, ver abajo), si
   trae una ruta/URL válida;
2. si la clave está **ausente**, `doctors[].photoUrl` del API;
3. si tampoco, el fallback demo `DEMO_DOCTOR_PHOTO`
   (`/images/dra-blanca-carranza-900x1100.webp`).

Excepción (quitar explícito = iniciales): si el admin quita la foto y
guarda `settings.site.doctorPhotoUrl` en `''` o `null` explícito
(tombstone), la pública muestra las **iniciales** de la doctora: no cae a
`doctors[].photoUrl`, no resucita el fallback demo y re-correr el seed
tampoco la resucita.

Solo se aceptan rutas same-origin `/...` (nunca `//`, `javascript:` ni
`data:`) o URLs `https://`. Si la foto resultante es exactamente la ruta
demo por defecto, se renderiza `<picture>` responsivo: WebP 720w/900w con
respaldo JPG 720w/900w. Con cualquier otra ruta/URL del editor o del API
se muestra esa imagen tal cual, sin `srcSet`. Si falta o falla al cargar,
la UI cae a las iniciales de la doctora.

**Editor y settings** (`src/admin/views/SiteEditor.tsx`): el editor de la
página pública trae el campo de foto con valor por defecto editable
`/images/dra-blanca-carranza-900x1100.webp` cuando `settings.site` aún no
trae `doctorPhotoUrl`, con vista previa. Valores válidos al guardar:
vacío (sin foto, se muestran iniciales y el default **no** resucita),
ruta same-origin que empiece con `/images/` (sin `//` ni `..`) o URL
`https://` completa. Guardar **solo persiste la ruta/URL en
`settings.site.doctorPhotoUrl`** (vía `PUT /api/admin/settings/site`):
el editor no sube, no copia ni publica ningún archivo, así que hay que
verificar que la foto exista de verdad en esa dirección. El seed demo
(`migrations/seed-demo.sql`) siembra esa misma ruta en
`settings.site.doctorPhotoUrl` y en `doctors.photo_url` **solo si están
vacíos/nulos**, sin pisar una foto puesta desde el admin.

**Service worker v6 (`public/sw.js`, `VERSION = 'v6'`):** cachés
`pandito-medical-static-v6` / `pandito-medical-runtime-v6` (assets con
hash en caché sin versión). La foto **no se precachea**: solo entra a
caché runtime la variante efectivamente pedida (allowlist de las 4
rutas, sin query, esencia MIME exacta por extensión), con purga de la
copia si al revalidar el origen responde 401/403/404/410. El SW nunca
cachea `/api/*`, `/manage/<token>` ni `/admin`, excluye del precache
los chunks lazy del panel aunque el HTML público los referencie, y no
intercepta una foto `https://` externa del editor. Esto es código
verificado, no despliegue: sin build/deploy verificados no se afirma
que el SW v6 esté activo en ningún origen, y el SW no publica la foto
ni sustituye el consentimiento por registrar ni el tombstone de
quitar explícito = iniciales.

**R2 es futuro y hoy no sirve nada:** `wrangler.jsonc` declara el binding
`MEDIA` (bucket `pandito-medical-ai-media`), pero eso es solo
configuración declarada: no afirma que el bucket exista ni que haya
despliegue. En el código del Worker, `MEDIA` únicamente se revisa como
binding utilizable en forma en el health check (`worker/index.ts`); **no hay
código que suba, lea ni sirva archivos desde R2**, ni endpoint de subida
ni URL pública de R2. En producción convendría servir la foto desde R2
con URL `https://` y pegar esa URL en el editor, pero eso exige trabajo
futuro (subida/servido o bucket público con dominio, validación de
tipo/tamaño y sin EXIF, sin alterar el rostro) que **no está hecho**:
hoy la foto vive como activo local en `public/images/`, sin servido por
R2 y sin publicar.

## Nombres exactos: secretos y variables

Secretos: en producción `npx wrangler secret put <NOMBRE>`; en local van
en `.dev.vars` (ignorado por Git). Nunca en código, `wrangler.jsonc`,
docs ni GitHub. Dejar un nombre sin cargar = integración desactivada.

| Nombre | Tipo | Para qué (según código) |
| --- | --- | --- |
| `SESSION_SECRET` | secreto | Firmar el state OAuth de Google (HMAC, 10 min). **No** firma sesiones: son tokens opacos guardados hasheados en D1. Si falta, el state se firma con `TOKEN_ENCRYPTION_KEY`. Generar: `openssl rand -base64 32` |
| `TOKEN_ENCRYPTION_KEY` | secreto | Cifrar los tokens OAuth de Google en D1 (AES-GCM, clave derivada por SHA-256). Mínimo 32 caracteres: más corta se reporta como faltante. Generar: `openssl rand -base64 32`. **No rotarla** sin reconectar Google: los tokens guardados dejarían de poder descifrarse |
| `DEEPSEEK_API_KEY` | secreto | Asistente IA (DeepSeek) |
| `META_PAGE_ACCESS_TOKEN` | secreto | Enviar mensajes de Messenger como la Página (sin espacios internos; si los trae se trata como no configurado) |
| `META_APP_SECRET` | secreto | Verificar firma `X-Hub-Signature-256` del webhook |
| `META_VERIFY_TOKEN` | secreto | Token inventado por nosotros para verificar el webhook con Meta |
| `RESEND_API_KEY` | secreto | Correo transaccional (Resend) |
| `TURNSTILE_SECRET_KEY` | secreto | Validar Turnstile en servidor. **No cargarlo todavía ni solo**: va junto con `TURNSTILE_SITE_KEY` en el mismo paso (ver Turnstile) |
| `GOOGLE_CLIENT_ID` | secreto/config | OAuth Google Calendar (espejo opcional); se carga como secreto |
| `GOOGLE_CLIENT_SECRET` | secreto | OAuth Google Calendar |
| `GOOGLE_REDIRECT_URI` | secreto/config | Callback OAuth exacto: `https://<host>/api/admin/google/callback` |

Variables no sensibles (vars de `wrangler.jsonc` o del panel de Cloudflare;
ninguna lleva valor secreto):

| Nombre | Para qué |
| --- | --- |
| `APP_ENV` / `DEMO_MODE` | `demo`/`true` hoy; `production`/`false` solo al activar de verdad |
| `TIMEZONE` | `America/Mexico_City` |
| `META_PAGE_ID` | `1121622451045438` (ya en `wrangler.jsonc`; el webhook solo enruta esa página, fail-closed) |
| `APP_BASE_URL` | URL pública **https**, solo tras el despliegue y con la URL real verificada (hoy sin despliegue ni URL: no fijarla con un host inventado), para enlaces de reserva/gestión en mensajes y correos; sin ella los enlaces salen relativos |
| `RESEND_FROM_EMAIL` | Remitente verificado, formato `Nombre <correo@dominio-propio>` o correo solo. Nunca el Gmail de contacto |
| `DEEPSEEK_MODEL` | Modelo DeepSeek; si falta, está vacía, tiene forma inválida o trae un nombre retirado, el código usa el default vigente **`deepseek-flash`** (`DEFAULT_DEEPSEEK_MODEL` / `resolveDeepSeekModel` en `worker/integrations/deepseek.ts`). El legado `deepseek-chat` y `deepseek-reasoner` están **retirados**: nunca son fallback ni salen hacia la API; si se configuran, caen a `deepseek-flash`. El campo "model" del panel admin no manda en la llamada (su default también es `deepseek-flash` y un valor retirado guardado se normaliza a ese default): manda esta variable. Que haya default no conecta nada: sin clave cargada no hay llamada |
| `TURNSTILE_SITE_KEY` | Site key pública del widget. El front ya la recibe vía `GET /site` y monta el widget si viene; se configura **junto con** `TURNSTILE_SECRET_KEY`, nunca una sin la otra (ver Turnstile) |

Bindings declarados en `wrangler.jsonc` (declararlos no afirma que
existan ni que haya despliegue): `DB` (D1), `MEDIA` (R2, futuro: hoy
sin código que suba, lea ni sirva archivos; ver foto de la doctora),
`ASSETS`. Cron: cada 15 minutos como **red de seguridad** de
notificaciones (el despacho principal es inmediato tras el commit en
admin/pública/manage/DeepSeek, con filtro pre-batch por
`settings.automations`; ver esa sección) y sync de Google solo fuera
de demo — **en demo, cero salidas a Google**. `GET /api/health` reporta
`db`/`media`/`assets` solo como booleanos de binding presente y utilizable
en forma (métodos esperados como funciones), con 503 si alguno falta o no
es utilizable en forma; sin ping a D1 ni operaciones contra R2/ASSETS, no
afirma readiness ni despliegue.

Ejemplo local (`.dev.vars`, solo nombres, sin valores):

```
SESSION_SECRET=
TOKEN_ENCRYPTION_KEY=
DEEPSEEK_API_KEY=
META_PAGE_ACCESS_TOKEN=
META_APP_SECRET=
META_VERIFY_TOKEN=
RESEND_API_KEY=
TURNSTILE_SECRET_KEY=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=
```

## Estado en el panel: qué prueba y qué no

`GET /api/admin/integrations` y `POST /api/admin/integrations/:provider/test`
(provider: `messenger`, `deepseek`, `resend`, `turnstile`,
`google_calendar`) **no hacen ninguna llamada externa ni envío**: solo
reportan si cada adaptador podría operar con lo cargado. Semántica
exacta (misma regla fail-closed que los motores):

- **`configured` = puede operar de verdad**, no solo "hay una var":
  credenciales utilizables (sin espacios: una clave/token de puros
  espacios o con espacios internos, mal copiada, no configura nada) y,
  salvo Turnstile, **fuera de demo y sin señales contradictorias**. En
  demo/contradicción ningún motor sale a la red aunque existan
  credenciales, así que reportarlo configurado sería mentir.
- **Techo `configured_not_verified`:** con credenciales utilizables el
  estado máximo del panel es `configured_not_verified`. **Nunca
  "conectado" solo por credenciales**: esta ruta no llama a la API de
  nadie, no envía nada ni gasta saldo, así que no verifica conexión,
  dominio ni saldo en vivo.

Por proveedor:

- Messenger: `configured` solo con `META_PAGE_ACCESS_TOKEN` utilizable
  (sin espacios) **y** fuera de demo/contradicción. Token presente pero
  en demo/contradicción = `not_configured`; sin token utilizable =
  `disconnected`. No prueba `META_APP_SECRET`, `META_VERIFY_TOKEN`,
  App Review ni ventana de 24 h.
- DeepSeek: `configured` solo con `DEEPSEEK_API_KEY` utilizable (sin
  espacios) y fuera de demo/contradicción. No prueba saldo ni conexión,
  y la llamada real exige además `ai-settings.enabled=true` (ver
  DeepSeek). Hoy: sin clave cargada, IA apagada/en prueba.
- Resend: `configured` solo si puede enviar de verdad: `RESEND_API_KEY`
  utilizable + `RESEND_FROM_EMAIL` válido de dominio propio + fuera de
  demo/contradicción. Clave sola, remitente de buzón público (el Gmail de
  contacto) o remitente de prueba de Resend **no** configuran envío, y
  que el dominio esté verificado en Resend no se comprueba en vivo desde
  esta ruta (por eso el techo es `configured_not_verified`).
  `reply_to` no se usa hoy.
- Turnstile: `configured` solo con `TURNSTILE_SECRET_KEY` +
  `TURNSTILE_SITE_KEY` juntos. Es la **única excepción** a la regla de
  demo: con ambas llaves cargadas operaría aun en demo (widget +
  `siteverify`), por eso no se cargan hasta su paso de activación. El
  "configured" no prueba que el widget exista para el dominio ni que una
  reserva real pase.
- Google: `configured` solo con las **cuatro piezas** del motor
  (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`
  exacto y `TOKEN_ENCRYPTION_KEY` de ≥32 caracteres) y fuera de
  demo/contradicción; id+secret solos no sincronizan nada, y credenciales
  completas en demo = `not_configured`. El panel nunca pasa de
  `configured_not_verified`: el estado por doctora de
  `GET /api/admin/google/status` solo puede decir `connected` tras la
  autorización OAuth personal de la doctora con tokens cifrados
  guardados y descifrables, **nunca solo por credenciales**. Hoy:
  desconectado, sin credenciales ni autorización.

La verificación real de cada canal es una prueba controlada fuera de demo
(mensaje/correo a una cuenta propia), no el botón "test".

## DeepSeek (asistente IA) — cuenta abierta, adaptador apagado/en prueba

Estado exacto: **cuenta ya abierta a nombre de Pandito y con saldo** (dueño
del SaaS, igual que Resend y Cloudflare van a su nombre), pero el adaptador
sigue **apagado/en prueba y no conectado**: `DEEPSEEK_API_KEY` **no
está cargada**. Tener cuenta con saldo no habilita ninguna llamada: la clave solo se carga por el flujo
seguro (nunca por chat) y hasta entonces no se afirma conexión ni
gasto posible. Así se mantiene en demo, donde
además el freno de código garantiza cero salidas aunque hubiera key y la
IA estuviera encendida (ver regla demo). La IA solo llamaría a la API si
se cumplieran **todas** estas condiciones: fuera de demo y sin señales
contradictorias (`APP_ENV=production` + `DEMO_MODE=false`; en demo o con
contradicción, `runAssistant` devuelve el fallback seguro como
`test_logged` antes de cualquier `fetch`), `ai-settings.enabled=true` en
D1 —con el modelo efectivo de `resolveDeepSeekModel`: `DEEPSEEK_MODEL`
explícito y vigente si se fija, y si no el default **`deepseek-flash`**;
el legado `deepseek-chat`/`deepseek-reasoner` está retirado y nunca es
fallback (configurarlo cae a `deepseek-flash`)—, conversación con
`ai_enabled=1` y `ai_paused=0`, y
`DEEPSEEK_API_KEY` presente. Sin fila de `ai-settings` o con JSON
inválido queda apagada (fail-closed). El seed actual la trae
`enabled: false` y así debe quedarse hasta validar.

1. ~~Abrir cuenta en <https://platform.deepseek.com>~~ — **hecho**
   (cuenta de Pandito, **ya con saldo**; no se afirma monto ni se recarga
   sin su autorización). El saldo por sí solo no conecta ni enciende la IA.
2. Generar la API key en esa cuenta si aún no existe y cargar
   `DEEPSEEK_API_KEY` solo por el flujo seguro, nunca por chat (y
   `DEEPSEEK_MODEL` solo si se quiere otro modelo vigente que el default
   `deepseek-flash`; nunca fijar el legado retirado `deepseek-chat` ni
   `deepseek-reasoner`, que el código descarta y reemplaza por
   `deepseek-flash`, sin fallback a `chat`),
   **manteniendo `ai-settings.enabled=false`**.
3. Validar antes de encender (los hallazgos de oferta principal al
   prompt, validador de salida, `get_faq.content` interno y notas de
   precio permanente/última cita 20:00 ya están cerrados en código; eso
   no enciende la IA): base de conocimiento y reglas cargadas
   (oferta principal primero: chequeo $1,200 MXN permanente con inclusiones,
   dirección y horario lun–vie 16:40–20:00; sin inventar cédula, pagos,
   preparación ni resultados: derivar a humano; el correo de contacto
   `ginecologiaintegralgto@gmail.com` y el teléfono visible 956 509 1964
   sí pueden darse como contacto, sin prometer atención automatizada por
   WhatsApp), guardrails
   de emergencia/clínico probados y validador de salida revisado.
4. Encender solo tras cargar la clave y validar (el saldo ya existe, pero
   por sí solo no basta), poniendo `ai-settings.enabled=true` explícito. Guardar desde
   el panel (`PUT /api/admin/ai-settings`) preserva `mainOffer`/`rules`
   guardados si el payload no los trae (y un valor inválido es 400 sin
   tocar lo guardado); `enabled` solo queda en verdadero con
   `enabled===true` explícito —omitirlo apaga la IA—. Aun así, tras
   cualquier guardado hay que verificar en D1 que `mainOffer`, `rules`
   y `enabled` quedaron como se esperaba antes de dar la IA por activa,
   y en demo el freno sigue dando cero salidas aunque se encienda.
5. Regla dura: **a DeepSeek nunca se le mandan expedientes, diagnósticos ni
   datos sensibles**; el código redacta correos, teléfonos, CURP/RFC,
   tarjetas y tokens antes de enviar, y solo pasa nombre de pila y datos
   operativos (servicio, horario, precio, folio). Emergencias van a
   911/urgencias sin pasar por la IA; lo clínico se deriva a consulta.

Sin key, con IA apagada o en demo/contradicción (freno `test_logged`
antes del `fetch`, aunque haya key e IA encendida): el webhook responde
el mensaje seguro con la oferta principal (solo se envía si hay token de
Messenger y no es demo) y las conversaciones se atienden a mano desde el
panel.

## Facebook Messenger (Meta)

Estado: **no conectado**. La única automatización de Messenger prevista
es sobre la página Ginecologia Integral Gto, page_id `1121622451045438`,
ya fijada en la var `META_PAGE_ID`: ninguna otra página ni perfil
personal, y sin WhatsApp Cloud API (el 956 509 1964 es solo contacto
visible `tel:`/`wa.me`). Aún no hay app de Meta, tokens ni App Review.

1. En <https://developers.facebook.com> crear una app (tipo Negocios) y
   agregar el producto **Messenger**.
2. Vincular la Página `1121622451045438` y generar el **Page Access
   Token** → `META_PAGE_ACCESS_TOKEN`.
3. Copiar el **App Secret** → `META_APP_SECRET`.
4. Inventar el token de verificación → `META_VERIFY_TOKEN`.
5. En Messenger → Webhooks registrar callback
   `https://<host>/api/webhooks/messenger`, pegar el mismo
   `META_VERIFY_TOKEN` y suscribir **`messages`** y
   **`messaging_postbacks`**. Meta hace `GET` con `hub.challenge`; sin
   `META_VERIFY_TOKEN` el webhook responde desactivado.
6. Permisos: `pages_messaging` para responder a quien escribe a la Página
   (y `pages_manage_metadata` para suscribirla). En modo desarrollo solo
   responden cuentas con rol en la app; para público general Meta exige
   **App Review** de `pages_messaging` y verificación del negocio. Es el
   trámite más tardado: iniciarlo temprano, activar al final.
7. Cada `POST` se valida con `X-Hub-Signature-256` usando
   `META_APP_SECRET`, fail-closed. La **única excepción sin firma** es
   demo explícito **y consistente** —`APP_ENV=demo` **y**
   `DEMO_MODE=true` a la vez; a diferencia de la regla de no envío, aquí
   no basta una de las dos— **y** que no haya **ningún secreto
   configurado**. "Ningún" incluye también los que no son de Meta:
   `SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY`, `META_VERIFY_TOKEN`,
   `META_PAGE_ACCESS_TOKEN`, `META_APP_SECRET`, `RESEND_API_KEY`,
   `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`,
   `DEEPSEEK_API_KEY` y cualquier otro secreto (p. ej.
   `TURNSTILE_SECRET_KEY`). Esa excepción es solo para pruebas locales.
   En cualquier otro caso la firma es obligatoria: con
   `APP_ENV=production` aunque `DEMO_MODE=true`, con demo inconsistente
   o con cualquier secreto cargado, un `POST` sin firma válida se
   rechaza y, si falta `META_APP_SECRET` para verificarla, el webhook
   responde **503** en vez de aceptar el evento. Página que no coincida
   con `META_PAGE_ID` (o con `integrations.config_json.page_id`) se
   ignora: no cae a ningún tenant por defecto.
8. **Ventana de 24 horas:** el código solo envía `messaging_type: RESPONSE`
   dentro de las 24 h contadas desde el **timestamp del evento**
   entrante de Messenger, no desde la hora de recepción, procesamiento
   o reintento del webhook; fuera de ventana (o sin registro) devuelve
   `skipped_window` y **no usa tags** para saltarla. Recordatorios fuera
   de ventana van por correo, no por Messenger.
9. **Payload minimizado:** lo que se persiste en `webhook_events` es un
   payload minimizado, no el payload crudo completo del webhook: solo
   el mínimo necesario para idempotencia y auditoría operativa, sin
   acumular datos innecesarios del evento. Nada de esto habilita
   WhatsApp: sigue fuera de esta entrega, sin webhook ni canal de
   WhatsApp.

Sin tokens: no llegan ni salen mensajes; el resto opera normal. En demo,
aunque haya token, nada se envía (ver regla demo).

## Resend (correo)

Guía paso a paso para verificar el dominio con DNS en Cloudflare,
cargar la clave por flujo seguro y probar de punta a punta:
[RESEND-DOMAIN.md](RESEND-DOMAIN.md).

Estado exacto: **cuenta abierta a nombre de Pandito, sin
`RESEND_API_KEY` cargada ni dominio verificado, en modo prueba** —
cuenta abierta, adaptador no conectado / modo prueba.
Pandito ya abrió la cuenta de Resend a su nombre, como dueño del SaaS (igual que DeepSeek y Cloudflare van a su nombre; él
cobra la mensualidad a los consultorios). Hasta cargar la clave por el
flujo seguro y verificar el dominio remitente, el adaptador sigue en modo
prueba: no envía correos reales y no debe afirmarse que Resend está
conectado.

El correo `ginecologiaintegralgto@gmail.com` es **solo contacto, no
remitente**: no es el remitente de Resend ni puede serlo. El código rechaza remitentes de buzón público (Gmail,
Hotmail, etc.) y el remitente de prueba de Resend; el único `from`
posible es `RESEND_FROM_EMAIL` en un dominio propio verificado. La clave
**nunca se pide ni se pasa por chat**: se carga solo por el flujo seguro
(`npx wrangler secret put RESEND_API_KEY` o el panel de secretos de
Cloudflare; en local, `.dev.vars` ignorado por Git).

1. ~~Abrir cuenta en <https://resend.com>~~ — **hecho** (cuenta de
   Pandito, dueño del SaaS). Pendiente: agregar el dominio propio y
   publicar los DNS que pide (SPF/DKIM; DMARC recomendado) hasta
   verificarlo. Hoy **no hay dominio verificado**.
2. Generar API key en esa cuenta y cargarla como `RESEND_API_KEY` por el
   flujo seguro (nunca por chat). Hoy **no está cargada**.
3. Definir `RESEND_FROM_EMAIL` con un buzón de ese dominio verificado
   (ej. formato `Ginecología Integral <citas@dominio-propio>`; el dominio
   real está por definir, no inventarlo aquí). Nunca
   `ginecologiaintegralgto@gmail.com` como remitente.
4. Envío real solo con key cargada + remitente de dominio verificado +
   fuera de demo. Sin key: `test_logged`; con key pero sin remitente
   válido: `not_configured`. En ningún caso se finge envío.
5. **`reply_to`: retirado / no usado hasta autorización explícita.**
   Ningún correo lleva `reply_to` y en particular no se usa
   `ginecologiaintegralgto@gmail.com` como `reply_to`. Solo podría
   reintroducirse con autorización explícita de Pandito que fije dirección
   y alcance, validando entonces que sea de dominio propio.

## Cloudflare Turnstile — widget cableado, llaves juntas o nada

El servidor valida: si `TURNSTILE_SECRET_KEY` existe, la reserva pública
y la lista de espera exigen `turnstileToken` válido contra Cloudflare o
responden 403. **El front ya tiene el widget cableado**
(`src/public/Turnstile.tsx`, `src/public/BookingFlow.tsx`): `GET /site`
expone `turnstileSiteKey` solo si la var pública `TURNSTILE_SITE_KEY`
existe (el secret jamás sale), el widget se monta solo si viene site
key, y `BookingFlow` manda el `turnstileToken` en reserva y lista de
espera; sin token y con Turnstile requerido, el propio front bloquea el
envío. Sin site key no hay widget ni token.

Aun así, las dos llaves se configuran **`TURNSTILE_SITE_KEY` y
`TURNSTILE_SECRET_KEY` juntos, en el mismo paso**, nunca una sin la
otra: el secret solo haría que el servidor exigiera token (403) sin
widget con qué resolverlo, rompiendo la reserva pública; la sitekey
sola mostraría el widget sin validación en servidor, dando por
protegido un formulario que no lo está. Orden correcto: crear el widget
en Cloudflare para el dominio, configurar ambas llaves juntas y probar
una reserva completa de punta a punta. Hoy ninguno de los dos está
configurado: sin secret la validación se omite (solo aceptable en
demo/local) y quedan los límites de velocidad.

Ojo con la regla demo: Turnstile es la **única excepción** al cero
salidas. `verifyTurnstile` (`worker/routes/public.ts`) no revisa
`APP_ENV`/`DEMO_MODE` ni señales contradictorias: si
`TURNSTILE_SECRET_KEY` existiera, la reserva pública y la lista de
espera harían el `fetch` a `siteverify` de Cloudflare aun en demo. En el
estado actual, sin secret ni sitekey cargados, no hay widget, no hay
token y no hay llamada a `siteverify`: cero salidas también por aquí.
Cargar el secret antes de tiempo rompería ese cero salidas (además de
exigir un token imposible de resolver sin widget), así que ambas llaves
se configuran juntas y solo en su paso de activación.

## Google Calendar — espejo opcional (no bloquea el MVP)

Guía exacta paso a paso (proyecto Google Cloud, consentimiento,
secretos, aceptación en vivo): `docs/GOOGLE-CALENDAR-OAUTH.md`.

Decisión de Pandito (2026-12-07): espejo opcional de sincronización, no
el motor de reservas. La plataforma/D1 es la fuente de verdad: freeBusy de
Google bloquea horarios (`external_busy_slots`, solo inicio/fin, sin
títulos ni nombres de pacientes) y las citas nuevas se copiarían a Google
con datos mínimos (servicio, horario, folio; nada clínico y sin nombres
de pacientes en esta guía). Los tokens OAuth se guardan **cifrados en D1**
en `google_calendar_connections.encrypted_tokens`, con
`TOKEN_ENCRYPTION_KEY` (AES-GCM; la clave debe tener **≥32 caracteres**,
más corta se reporta como faltante), nunca en texto plano ni en GitHub;
no rotar esa clave sin reconectar Google. Estado actual: el espejo
**`primary` no está conectado** (sin credenciales OAuth, sin
autorización de la doctora y sin filas con tokens); sin credenciales ni
autorización queda desactivado sin afectar nada, y no se afirma que
esté conectado.

Calendarios reales ya existentes (verificado en solo lectura,
2026-12-07, sin nombres de pacientes): la cuenta
`ginecologiaintegralgto@gmail.com` (Dra. Blanca Carranza) ya tiene agenda
de la doctora con eventos `DRA. CARRANZA-` y dos calendarios:
**Dra.Blanca Carranza** y **GINECOLOGIA INTEGRAL**, lun–vie 16:40–20:40.
Muchas citas duran 30 min + 10 de separación y algunas duran 40 min; cualquier empalme con un candidato de 40 min lo bloquea completo. Esa agenda es de la
doctora, no una conexión de la plataforma: mientras el espejo no esté
conectado, la disponibilidad mostrada es solo de ejemplo y no debe usarse
para reservas reales (el 2026-12-07 la agenda real estaba llena 6/6).

freeBusy es **fail-closed**: error por calendario o intervalo inválido
⇒ no se tocan los bloqueos previos (reemplazo en batch atómico); nunca se
libera la agenda por un fallo de Google.

Limitación v1 del código (`primary` limitation): **solo se usa el calendario `primary`** de la
cuenta autorizada (freeBusy y eventos); no hay selector de calendarios y
`calendarId` no se acepta del cliente. Si la ocupación vive en el
calendario secundario GINECOLOGIA INTEGRAL y ese no es el `primary`, esos
bloqueos **no** se importarán. Antes de confiar en el espejo hay que
confirmar con la doctora cuál calendario es el principal de su cuenta y
validar que la ocupación real aparece en `external_busy_slots` y bloquea
los candidatos de 40 min empalmados (cualquier empalme bloquea el
candidato completo; no se ofrecen huecos parciales).

Configuración:

1. En <https://console.cloud.google.com> crear proyecto y habilitar
   **Google Calendar API**.
2. Pantalla de consentimiento OAuth (externa) y credenciales **OAuth 2.0
   (aplicación web)**.
3. Redirect URI exacto, registrado en Google y cargado en
   `GOOGLE_REDIRECT_URI`: `https://<host>/api/admin/google/callback`
   (mismo host que sirve el panel; `http` solo en localhost/127.0.0.1).
   Rutas reales: `GET /api/admin/google/status`,
   `POST /api/admin/google/connect`, `GET /api/admin/google/callback`,
   `POST /api/admin/google/disconnect`, `POST /api/admin/google/sync`.
4. Scopes exactos, solo estos dos:
   `https://www.googleapis.com/auth/calendar.events` y
   `https://www.googleapis.com/auth/calendar.freebusy`. Nada de acceso
   total a la cuenta ni a otros servicios.
5. Cargar `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
   `GOOGLE_REDIRECT_URI` (callback exacto
   `https://<host>/api/admin/google/callback`) y
   `TOKEN_ENCRYPTION_KEY` de **≥32 caracteres** (y `SESSION_SECRET`
   para firmar el state). Sin los cuatro —o con
   `TOKEN_ENCRYPTION_KEY` de menos de 32 caracteres—, `status` reporta
   los nombres faltantes y `connect` responde no configurado. Los
   tokens resultantes van cifrados (AES-GCM) solo a
   `google_calendar_connections.encrypted_tokens`.
6. **Autorización de la doctora:** desde el panel se inicia la conexión y
   Google muestra su pantalla oficial; ahí la Dra. Blanca Carranza inicia
   sesión ella misma con `ginecologiaintegralgto@gmail.com`, verifica que
   la cuenta sea la del consultorio y acepta los scopes. **Nunca se le
   pide su contraseña** en la plataforma, por chat ni por ningún medio.
7. Desconectar revoca el acceso en Google (best-effort) y borra los tokens
   locales, incluso sin secretos cargados; las citas de la plataforma no
   se tocan.

Pendiente honesto: faltan proyecto/credenciales de Google, la
autorización de la doctora y validar la importación freeBusy contra la
agenda real (incluido cuál calendario es `primary`). Hasta entonces el
espejo permanece desactivado.

## Orden de activación

1. **Base sin salir de demo:** `SESSION_SECRET` y `TOKEN_ENCRYPTION_KEY`;
   var `APP_BASE_URL` (https) solo tras el despliegue con URL real
   verificada, nunca con un host inventado. En paralelo, iniciar el trámite de Meta (app +
   App Review de `pages_messaging`), que es lo que más tarda, sin activar
   envíos.
2. **Turnstile:** el widget ya está cableado en el front; crear el
   widget en Cloudflare para el dominio y configurar
   `TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET_KEY` **juntos, en el mismo
   paso** (nunca una sin la otra); después probar una reserva completa.
3. **Resend:** cuenta ya abierta a nombre de Pandito (dueño del SaaS);
   falta dominio verificado (SPF/DKIM/DMARC) + `RESEND_FROM_EMAIL` +
   cargar `RESEND_API_KEY` por el flujo seguro (nunca por chat); hasta
   entonces el adaptador sigue en modo prueba. Prueba controlada a un
   correo propio al salir de demo.
4. **Messenger:** con App Review aprobado, cargar
   `META_PAGE_ACCESS_TOKEN`, `META_APP_SECRET`, `META_VERIFY_TOKEN`,
   registrar el webhook y probar con una cuenta propia dentro de la
   ventana de 24 h.
5. **DeepSeek:** cuenta ya abierta a nombre de Pandito y con saldo, pero hoy
   apagado/en prueba y sin `DEEPSEEK_API_KEY` cargada (así se mantiene en
   demo; el
   freno de demo/contradicción de `runAssistant` daría cero salidas
   —`test_logged` sin `fetch`— aunque hubiera key y la IA estuviera
   encendida). Al activarlo: cargar `DEEPSEEK_API_KEY` por el flujo seguro
   con la IA apagada (el saldo ya existe, pero por sí solo no basta),
   validar
   KB, reglas y guardrails, y encender
   `ai-settings.enabled` solo tras esa validación; la llamada real a la
   API además exige salir de demo sin contradicción (paso 7).
6. **Google Calendar:** espejo opcional, al final, con la autorización de
   la doctora y la validación de `primary`/freeBusy.
7. **Salir de demo al final:** `APP_ENV=production` + `DEMO_MODE=false`
   solo cuando lo anterior esté validado; ese cambio habilita envíos
   reales y bloquea las cuentas demo. Antes de ese paso, revisar en el
   panel los interruptores de `settings.automations`
   (`confirmation`/`reminder24h`/`reminder2h`, canales solo
   `email`/`messenger`; WhatsApp nunca es canal) y confirmar en el
   build verificado el SW v6 (`VERSION = 'v6'` en `public/sw.js`):
   al salir de demo, admin/pública/manage/DeepSeek despacharán de
   inmediato lo que `automations` permita, con el cron de 15 min de
   red, así que un interruptor mal puesto se nota en el primer aviso,
   no hasta el cron.
