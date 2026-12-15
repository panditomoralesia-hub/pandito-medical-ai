# Integraciones — configuración

Estado al **2026-12-15: producción privada con candado** en
https://app.recepcionmedica.com (`APP_ENV=production`, `DEMO_MODE=false`,
`noindex,nofollow`). Messenger solo atiende a Pandito por el candado
`MESSENGER_TEST_PSID` (secreto del Worker, nunca en el repo): **no se quita
sin autorización expresa de Pandito** y ninguna paciente real entra hasta
cerrar `docs/CHECKLIST-PRODUCCION.md`. La secretaria es **Inés Carranza,
secretaria personal de la Dra. Blanca Carranza** (DeepSeek, motor propio):
antes de confirmar pide uno por uno **nombre completo, teléfono y
correo**, los tres obligatorios. Messenger opera vía **puente Zapier**
verificado en privado solo para Ginecologia Integral Gto (page_id
`1121622451045438`); Zapier es solo transporte y la app de Meta sigue en
revisión. **Resend activo**: dominio `citas.recepcionmedica.com`
verificado, clave como secreto del Worker, remitente
`avisos@citas.recepcionmedica.com`, confirmación/cancelación probadas y
recordatorios 24 h/2 h en la prueba controlada. **Google Calendar
conectado**: bloquean «Dra.Blanca Carranza» y «GINECOLOGIA INTEGRAL»,
espejo de escritura a «Dra.Blanca Carranza» (Principal), D1 fuente de verdad; OAuth
en Prueba (refresh puede expirar ~2026-12-22). Cron: `*/5` en
`wrangler.jsonc`; en vivo sigue `*/15` hasta desplegar esa configuración.
Sin credenciales cada adaptador se apaga honesto (`test_logged`/
`not_configured`), sin fingir envío ni conexión. Detalle del puente en
`docs/CONECTAR-ZAPIER-MESSENGER.md`.

**WhatsApp Cloud API no forma parte de esta entrega** (decisión expresa
2026-12-07): la única automatización de mensajería es Messenger sobre la
página Ginecologia Integral Gto, page_id `1121622451045438` (ninguna otra
página ni perfil personal), más correo (Resend). El teléfono del
consultorio, 956 509 1964, es solo contacto visible con enlaces `tel:`
(`tel:+19565091964`) y `wa.me` (`https://wa.me/19565091964`) que abre la
persona usuaria: no hay WhatsApp Cloud API, ni webhook, ni
envío/recepción automatizada por WhatsApp. No construir ni prometer
automatización de WhatsApp hasta que se pida.

Configuración declarada en `wrangler.jsonc`: `APP_ENV=production`,
`DEMO_MODE=false`, `TIMEZONE=America/Mexico_City`,
`META_PAGE_ID=1121622451045438`,
`APP_BASE_URL=https://app.recepcionmedica.com` y
`RETENTION_PURGE_ENABLED=false` (dry-run). `keep_vars` conserva la site
key de Turnstile y el remitente de correo que viven en el Worker.

Sin pacientes reales hasta cerrar el checklist y quitar el candado con
autorización; página con **`noindex,nofollow`**. Sin cumplimiento
normativo declarado: el aviso de privacidad sigue en revisión.

Secretos: en esta guía y en GitHub van **solo los nombres**, nunca valores.
Los valores se cargan únicamente por el flujo seguro
(`npx wrangler secret put <NOMBRE>` o el panel de secretos de Cloudflare;
en local, `.dev.vars` ignorado por Git), nunca por chat, código ni docs.

## Regla demo: cero salidas en demo/contradicción (no es el estado actual)

El estado actual es producción privada con candado (arriba), no demo. La
regla sigue vigente como freno: en demo explícita (`DEMO_MODE='true'` o
`APP_ENV='demo'`) o contradicción de señales hay **cero salidas reales**
de Messenger, Resend, DeepSeek y Google aunque existan credenciales:
`test_logged`, nunca envío fingido. DeepSeek además exige
`ai-settings.enabled=true` y conversación con IA encendida y sin pausa.
Google en demo/contradicción no hace freeBusy, OAuth ni eventos espejo
(desconectar sí purga tokens/bloqueos locales). La **única excepción** es
Turnstile: con `TURNSTILE_SECRET_KEY` presente, reservar/waitlist llaman
a `siteverify` también en demo. Sin ninguna señal demo no hay freno para
envíos (olvidar las vars no frena nada); las cuentas demo sí se bloquean
fail-closed fuera de demo explícito. Volver a demo o crear contradicción
en producción apagaría los canales: no hacerlo sin plan.

## Automations y despacho de notificaciones (Messenger + Resend)

Estado verificado en código: **admin, reserva pública,
manage público (cancelar/reagendar) y la secretaria Inés Carranza (DeepSeek)** leen
`settings.automations` del tenant justo antes de crear/planear/mutar,
**filtran pre-batch** donde aplica y **despachan de inmediato** tras el
commit. El cron ya no es el camino principal de la confirmación
(`*/5` en `wrangler.jsonc`; en vivo sigue `*/15` hasta desplegar): es la **red de seguridad** para lo que quede `pending`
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
  el próximo cron.
- **Seed del repo (ojo):** aún describe parte del correo/automatizaciones
  como no configurado (`email.enabled=false` y notas viejas de Resend).
  Esas claves extra son notas de estado, no kinds, pero re-sembrar sin
  revisar puede revertir settings vivos: antes de re-sembrar, contrastar
  con el estado real (Resend activo, recordatorios 24 h/2 h en la prueba
  controlada) y con `docs/CHECKLIST-PRODUCCION.md`.

## Contexto: primer consultorio (Ginecología Integral, GTO)

Datos reales aportados por Pandito desde el 2026-12-07, en la base de
conocimiento y las plantillas de la prueba controlada:

- **Dra. Blanca Carranza**, Plaza de la Paz número 20, consultorio 14, segundo
  piso, Col. Centro, Guanajuato, Gto.
- **Servicio estrella: Chequeo ginecológico completo, $1,200 MXN**, precio
  **permanente, sin fecha de término** (confirmado 2026-12-07): nunca
  presentarlo como oferta por tiempo limitado ni con escasez. Es editable
  en el panel admin (Servicios); si cambia ahí, hay que actualizar sitio,
  KB, FAQ y respuestas de Messenger para que coincidan. Es lo primero que
  debe ofrecer Inés Carranza. Incluye consulta, Papanicolaou,
  ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas,
  detección de cáncer cérvico uterino y detección de cáncer ovárico.
- **Horario:** lunes a viernes, chequeo de 40 minutos, inicios 16:40,
  17:20, 18:00, 18:40, 19:20 y 20:00 (6 lugares; termina 20:40).
- **Página de Facebook:** Ginecologia Integral Gto (Ginecología Integral,
  GTO), page_id `1121622451045438` (casi vacía; no confundir con otra
  página parecida). Es la **única** página con automatización de
  Messenger (vía puente Zapier tras el candado); ninguna otra página ni
  perfil personal.
- **Teléfono de contacto visible:** 956 509 1964, autorizado solo como
  contacto visible/manual con enlaces `tel:+19565091964` y
  `https://wa.me/19565091964`. **Sin WhatsApp Cloud API**, sin cliente,
  sin plantillas, sin webhook y sin notificaciones ni automatización de
  WhatsApp.
- **Correo de contacto confirmado:** `ginecologiaintegralgto@gmail.com`,
  **editable** en el editor de la página (`settings.site.email`); si se
  edita ahí, hay que actualizar sitio, KB, FAQ y respuestas para que
  coincidan. Es solo contacto manual: **nunca remitente de Resend ni
  `reply_to`** (`reply_to` no se usa; ver Resend). Nunca el Gmail de
  contacto como remitente.

**Pendientes antes de abrir a pacientes:** registrar el consentimiento
de la doctora para su foto, formas de pago/preparación/entrega de
resultados por confirmar (no inventarlos), aprobación de Meta o
continuidad del puente Zapier, OAuth de Google fuera de Prueba (refresh
puede expirar ~2026-12-22), evidencia de reserva completa con Turnstile y
revisión legal/privacidad. Cédula ya confirmada: Céd. Prof. 979408,
Céd. Esp. 3273113, SSG 7413. DeepSeek opera como Inés Carranza solo tras
el candado; **Resend activo** con dominio `citas.recepcionmedica.com`
verificado; **Google Calendar conectado** (bloquean «Dra.Blanca Carranza»
y «GINECOLOGIA INTEGRAL»). Sin cerrar el checklist no se quita el candado
ni se afirma cumplimiento.

## Foto de la doctora: activos locales, editor/settings y R2 futuro

Foto real de la Dra. Blanca Carranza recibida el 2026-12-07, optimizada y
sin EXIF según el código/seed. Se ve en la app en producción privada con
`noindex,nofollow`; el **consentimiento de uso/publicación sigue por
registrar** antes de abrir a pacientes. Los activos existen en
`public/images/`, en dos tamaños y dos formatos:

| Activo en `public/images/` | Tamaño | Uso |
| --- | --- | --- |
| `dra-blanca-carranza-900x1100.webp` | 900×1100 | Principal / ruta por defecto |
| `dra-blanca-carranza-720x880.webp` | 720×880 | Móvil (`srcSet` WebP) |
| `dra-blanca-carranza-900x1100.jpg` | 900×1100 | Respaldo JPG |
| `dra-blanca-carranza-720x880.jpg` | 720×880 | Respaldo JPG móvil (`srcSet`) |

La ruta same-origin `/images/dra-blanca-carranza-900x1100.webp` se sirve
desde los assets del Worker en la producción privada; verificar la
versión servida tras cada deploy.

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
intercepta una foto `https://` externa del editor. Verificar la versión
servida tras cada deploy; el SW no sustituye el consentimiento por
registrar ni el tombstone de quitar explícito = iniciales.

**R2 es futuro para la foto y hoy no la sirve:** `wrangler.jsonc` declara
el binding `MEDIA` (bucket `pandito-medical-ai-media`). En el código del
Worker, `MEDIA` únicamente se revisa como
binding utilizable en forma en el health check (`worker/index.ts`); **no hay
código que suba, lea ni sirva archivos desde R2**, ni endpoint de subida
ni URL pública de R2. En producción convendría servir la foto desde R2
con URL `https://` y pegar esa URL en el editor, pero eso exige trabajo
futuro (subida/servido o bucket público con dominio, validación de
tipo/tamaño y sin EXIF, sin alterar el rostro) que **no está hecho**:
hoy la foto se sirve same-origin desde `public/images/`, no desde R2.

## Nombres exactos: secretos y variables

Secretos: en producción `npx wrangler secret put <NOMBRE>`; en local van
en `.dev.vars` (ignorado por Git). Nunca en código, `wrangler.jsonc`,
docs ni GitHub. Dejar un nombre sin cargar = integración desactivada.

| Nombre | Tipo | Para qué (según código) |
| --- | --- | --- |
| `SESSION_SECRET` | secreto | Firmar el state OAuth de Google (HMAC, 10 min). **No** firma sesiones: son tokens opacos guardados hasheados en D1. Si falta, el state se firma con `TOKEN_ENCRYPTION_KEY`. Generar: `openssl rand -base64 32` |
| `TOKEN_ENCRYPTION_KEY` | secreto | Cifrar los tokens OAuth de Google en D1 (AES-GCM, clave derivada por SHA-256). Mínimo 32 caracteres: más corta se reporta como faltante. Generar: `openssl rand -base64 32`. **No rotarla** sin reconectar Google: los tokens guardados dejarían de poder descifrarse |
| `DEEPSEEK_API_KEY` | secreto | Secretaria Inés Carranza (DeepSeek). **Ya cargada** como secreto cifrado del Worker; opera solo tras el candado, cero llamadas en demo |
| `MESSENGER_TEST_PSID` | secreto | Candado de prueba controlada: Messenger solo atiende a esa persona. Quitarlo abre a pacientes y exige autorización expresa de Pandito |
| `ZAPIER_BRIDGE_SECRET` / `ZAPIER_OUTBOUND_WEBHOOK_URL` | secreto | Puente Zapier de Messenger (validación entrante y Catch Hook saliente); solo transporte, motor propio |
| `META_PAGE_ACCESS_TOKEN` | secreto | Enviar mensajes de Messenger como la Página (sin espacios internos; si los trae se trata como no configurado) |
| `META_APP_SECRET` | secreto | Verificar firma `X-Hub-Signature-256` del webhook |
| `META_VERIFY_TOKEN` | secreto | Token inventado por nosotros para verificar el webhook con Meta |
| `RESEND_API_KEY` | secreto | Correo transaccional (Resend activo). Clave **Sending access** (no Full access) ya cargada como secreto del Worker; dominio `citas.recepcionmedica.com` verificado |
| `TURNSTILE_SECRET_KEY` | secreto | Validar Turnstile en servidor. Cargado junto con `TURNSTILE_SITE_KEY`; nunca uno sin la otra (ver Turnstile) |
| `GOOGLE_CLIENT_ID` | secreto/config | OAuth Google Calendar (espejo opcional); se carga como secreto |
| `GOOGLE_CLIENT_SECRET` | secreto | OAuth Google Calendar |
| `GOOGLE_REDIRECT_URI` | secreto/config | Callback OAuth exacto: `https://<host>/api/admin/google/callback` |

Variables no sensibles (vars de `wrangler.jsonc` o del panel de Cloudflare;
ninguna lleva valor secreto):

| Nombre | Para qué |
| --- | --- |
| `APP_ENV` / `DEMO_MODE` | `production`/`false` hoy (producción privada con candado); demo/contradicción apagaría los canales |
| `TIMEZONE` | `America/Mexico_City` |
| `META_PAGE_ID` | `1121622451045438` (ya en `wrangler.jsonc`; el webhook solo enruta esa página, fail-closed) |
| `APP_BASE_URL` | `https://app.recepcionmedica.com`, para enlaces de reserva/gestión en mensajes y correos |
| `RESEND_FROM_EMAIL` | Remitente activo `avisos@citas.recepcionmedica.com` (valor en el Worker, conservado con `keep_vars`). Solo vale con el dominio verificado en Resend; nunca el Gmail de contacto |
| `DEEPSEEK_MODEL` | Modelo DeepSeek; si falta, está vacía, tiene forma inválida o trae un nombre retirado, el código usa el default vigente **`deepseek-flash`** (`DEFAULT_DEEPSEEK_MODEL` / `resolveDeepSeekModel` en `worker/integrations/deepseek.ts`). El legado `deepseek-chat` y `deepseek-reasoner` están **retirados**: nunca son fallback ni salen hacia la API; si se configuran, caen a `deepseek-flash`. El campo "model" del panel admin no manda en la llamada (su default también es `deepseek-flash` y un valor retirado guardado se normaliza a ese default): manda esta variable. En demo o con la IA apagada no hay llamada; en producción privada opera tras el candado |
| `TURNSTILE_SITE_KEY` | Site key pública del widget. El front ya la recibe vía `GET /site` y monta el widget si viene; se configura **junto con** `TURNSTILE_SECRET_KEY`, nunca una sin la otra (ver Turnstile) |

Bindings en `wrangler.jsonc`: `DB` (D1), `MEDIA` (R2, futuro para la
foto), `ASSETS`. Cron como **red de seguridad** de notificaciones
(`*/5` en `wrangler.jsonc`; en vivo sigue `*/15` hasta desplegar; el
despacho principal es inmediato tras el commit en
admin/pública/manage/Inés, con filtro pre-batch por
`settings.automations`) y sync de Google solo fuera de demo.
`GET /api/health` es liveness (bindings como booleanos, sin ping a D1) y
`GET /api/ready` es readiness ops (ping `SELECT 1` a D1, 503 si no
contesta, sin detalle).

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

- Messenger: el panel juzga la vía directa (`META_PAGE_ACCESS_TOKEN`
  utilizable y fuera de demo/contradicción); el transporte real hoy es el
  puente Zapier tras el candado, que el panel no prueba. No prueba
  `META_APP_SECRET`, `META_VERIFY_TOKEN`, App Review ni ventana de 24 h.
- DeepSeek: `configured` solo con `DEEPSEEK_API_KEY` utilizable (sin
  espacios) y fuera de demo/contradicción. No prueba saldo ni conexión,
  y la llamada real exige además `ai-settings.enabled=true` (ver
  DeepSeek). Hoy: clave cargada y secretaria Inés Carranza operando solo
  tras el candado en producción privada.
- Resend: `configured` solo si puede enviar de verdad: `RESEND_API_KEY`
  utilizable + `RESEND_FROM_EMAIL` válido de dominio propio + fuera de
  demo/contradicción. Clave sola, remitente de buzón público (el Gmail de
  contacto) o remitente de prueba de Resend **no** configuran envío, y
  que el dominio esté verificado en Resend no se comprueba en vivo desde
  esta ruta (por eso el techo es `configured_not_verified`).
  `reply_to` no se usa hoy. Hoy: **Resend activo**, dominio
  `citas.recepcionmedica.com` verificado, clave y remitente
  `avisos@citas.recepcionmedica.com` en el Worker.
- Turnstile: `configured` solo con `TURNSTILE_SECRET_KEY` +
  `TURNSTILE_SITE_KEY` juntos. Es la **única excepción** a la regla de
  demo: con ambas llaves cargadas operaría aun en demo (widget +
  `siteverify`). Hoy ambas están cargadas; falta evidencia de reserva
  completa superada con Turnstile. El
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
  **conectado** (bloquean «Dra.Blanca Carranza» y «GINECOLOGIA
  INTEGRAL»); OAuth en Prueba, refresh puede expirar ~2026-12-22.

La verificación real de cada canal es la prueba controlada tras el candado
(mensaje/correo a la cuenta de Pandito), no el botón "test".

## DeepSeek (secretaria Inés Carranza)

Estado exacto: **cuenta abierta a nombre de Pandito y con saldo** (dueño
del SaaS) y `DEEPSEEK_API_KEY` cargada como secreto cifrado del Worker
(valor nunca en chat, código ni docs). Opera como **Inés Carranza,
secretaria personal de la Dra. Blanca Carranza**, solo tras el candado de
prueba controlada: atiende normal esa conversación, ofrece primero el
chequeo de $1,200 MXN permanente y antes de confirmar pide uno por uno
**nombre completo, teléfono de WhatsApp o móvil, correo electrónico obligatorio, si es paciente de RED MEDICA o particular y si es recurrente o primera vez** (todos obligatorios, correo incluido a fuerzas en servidor), y al confirmar avisa los requisitos del estudio ordenados con emojis.
En demo/contradicción, `runAssistant` devuelve el fallback seguro como
`test_logged` antes de cualquier `fetch`; sin clave utilizable devuelve
`not_configured`, también sin llamar. La llamada real exige además
`ai-settings.enabled=true`, conversación con `ai_enabled=1` y
`ai_paused=0`. Modelo efectivo: `DEEPSEEK_MODEL` vigente si se fija, y si
no el default **`deepseek-flash`**; el legado `deepseek-chat`/
`deepseek-reasoner` está retirado y se normaliza a `deepseek-flash`.

Reglas duras: **a DeepSeek nunca se le mandan expedientes, diagnósticos ni
datos sensibles**; el código redacta correos, teléfonos, CURP/RFC,
tarjetas y tokens antes de enviar. Emergencias van a 911/urgencias sin
pasar por la IA; lo clínico se deriva a consulta. El correo de contacto
`ginecologiaintegralgto@gmail.com` y el teléfono visible 956 509 1964 sí
pueden darse como contacto, sin prometer atención automatizada por
WhatsApp. No crear otra clave sin verificar antes la ya cargada, y tras
cualquier guardado de `ai-settings` verificar en D1 que `mainOffer`,
`rules` y `enabled` quedaron como se esperaba.

## Facebook Messenger (puente Zapier + app de Meta en revisión)

Estado: Messenger opera vía **puente Zapier** verificado en privado solo
para Ginecologia Integral Gto (page_id `1121622451045438`) y tras el
candado `MESSENGER_TEST_PSID`; la secretaria Inés Carranza atiende solo
esa conversación de prueba. Zapier es solo transporte: Zap entrante
«New Message Sent to Page» → POST al Worker
(`POST /api/webhooks/zapier/messenger`, secreto en header, dedupe por
`message_id`, cola en D1, respuesta 202), procesamiento con el motor
propio y respuesta por el Catch Hook del Zap saliente con filtro de
secreto. Sin Graph API ni scraping en esa vía. Detalle y pasos en
`docs/CONECTAR-ZAPIER-MESSENGER.md`. Ojo con la continuidad del plan/trial
de Zapier: si caduca, Messenger deja de entrar/salir hasta renovar o
aprobar Meta.

La app de Meta «Recepcion Medica» sigue **en revisión**, sin aprobación
ni rechazo; el webhook directo (`GET/POST /api/webhooks/messenger`, firma
`X-Hub-Signature-256` con `META_APP_SECRET`, fail-closed) queda como
legado para cuando Meta apruebe `pages_messaging`. Solo esa página;
ninguna otra página ni perfil personal, y sin WhatsApp Cloud API (el
956 509 1964 es solo contacto visible `tel:`/`wa.me`).

Ventana de 24 horas: solo respuestas dentro de las 24 h del último
mensaje entrante; fuera de ventana (o sin prueba) `skipped_window`, sin
tags para saltarla. Recordatorios fuera de ventana van por correo
(Resend activo), no por Messenger. Lo persistido en `webhook_events` es
un payload minimizado para idempotencia/auditoría, no el payload crudo.

## Resend (correo)

Guía histórica de verificación del dominio con DNS en Cloudflare:
[RESEND-DOMAIN.md](RESEND-DOMAIN.md).

Estado exacto: **Resend activo**. Cuenta abierta a nombre de Pandito
(Pandito abrió la cuenta a su nombre, como dueño del SaaS); dominio de
envío `citas.recepcionmedica.com` verificado en Resend (envío activado,
recepción desactivada), clave Sending cargada como secreto del Worker y
remitente `avisos@citas.recepcionmedica.com` (valor en el Worker,
conservado con `keep_vars`). Confirmación/cancelación probadas y
recordatorios 24 h/2 h por correo y Messenger en la prueba controlada.

El correo `ginecologiaintegralgto@gmail.com` es **solo contacto, no
remitente**: no es el remitente de Resend ni puede serlo. Nunca
`ginecologiaintegralgto@gmail.com` como remitente. El código rechaza
remitentes de buzón público (Gmail, Hotmail, etc.) y el remitente de
prueba de Resend; el único `from` posible es `RESEND_FROM_EMAIL` en un
dominio propio verificado. La clave **nunca se pide ni se pasa por chat**:
se carga solo por el flujo seguro. Sin key: `test_logged`; con key pero
sin remitente válido: `not_configured`; en demo nunca sale aunque todo lo
demás esté listo. **`reply_to` no se usa**: ningún correo lleva
`reply_to` y en particular no se usa el correo de contacto como
`reply_to`; reintroducirlo exige autorización explícita de Pandito.

Ojo: el seed del repo aún describe el correo como no configurado;
re-sembrar sin revisar puede revertir settings vivos de correo.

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
una reserva completa de punta a punta. Hoy ambas llaves están cargadas
(site key plain_text en el Worker conservada con `keep_vars`, secret como
secreto); falta evidencia de reserva completa superada con Turnstile en
la prueba controlada. Fuera de demo sin ambas llaves, la escritura
pública es 503 fail-closed.

Ojo con la regla demo: Turnstile es la **única excepción** al cero
salidas. `verifyTurnstile` (`worker/routes/public.ts`) no revisa
`APP_ENV`/`DEMO_MODE` ni señales contradictorias: si
`TURNSTILE_SECRET_KEY` existiera, la reserva pública y la lista de
espera harían el `fetch` a `siteverify` de Cloudflare aun en demo. En el
estado actual ambas llaves están cargadas, así que reservar/waitlist sí
llaman a `siteverify`. Nunca cargar una llave sin la otra.

## Google Calendar — espejo opcional conectado

Guía paso a paso: `docs/GOOGLE-CALENDAR-OAUTH.md`.

Decisión de Pandito (2026-12-07): espejo opcional de sincronización, no
el motor de reservas. La plataforma/D1 es la fuente de verdad: freeBusy de
Google bloquea horarios (`external_busy_slots`, solo inicio/fin, sin
títulos ni nombres de pacientes) y las citas nuevas se copian a Google
con datos mínimos. Tokens OAuth cifrados en D1 en
`google_calendar_connections.encrypted_tokens`, con
`TOKEN_ENCRYPTION_KEY` (AES-GCM, ≥32 caracteres), nunca en texto plano ni
en GitHub; no rotar esa clave sin reconectar Google.

Estado actual: **Google Calendar conectado**. Bloquean ambos calendarios
de la doctora, **Dra.Blanca Carranza** y **GINECOLOGIA INTEGRAL**
(lun–vie 16:40–20:40; muchas citas de 30 min + 10 de separación y algunas
de 40 min; cualquier empalme bloquea el candidato completo), y el espejo
de escritura va a «Dra.Blanca Carranza» (Principal). La selección multi-calendario se
valida en servidor contra la cuenta real (`GET|POST
/api/admin/google/calendars`); sin selección guardada manda `primary`.
freeBusy es **fail-closed**: error por calendario o intervalo inválido ⇒
no se tocan los bloqueos previos. El OAuth sigue en modo Prueba: el
refresh puede expirar (~2026-12-22) y tocaría reconectar; verificar
última sincronización antes de prometer lugares.

Rutas reales: `GET /api/admin/google/status`,
`GET /api/admin/google/calendars`, `POST /api/admin/google/calendars`,
`POST /api/admin/google/connect`, `GET /api/admin/google/callback`,
`POST /api/admin/google/disconnect`, `POST /api/admin/google/sync`.
Scopes exactos, solo estos dos:
`https://www.googleapis.com/auth/calendar.events` y
`https://www.googleapis.com/auth/calendar.freebusy`. La doctora inicia
sesión ella misma en la pantalla oficial de Google; **nunca se le pide su
contraseña** en la plataforma, por chat ni por ningún medio. Desconectar
revoca el acceso en Google (best-effort) y borra los tokens locales,
incluso sin secretos cargados; las citas de la plataforma no se tocan.

## Pendientes antes de abrir a pacientes

Ya operan en producción privada con candado: puente Zapier solo para
Ginecologia Integral Gto, secretaria Inés Carranza, **Resend activo**,
**Google Calendar conectado** y Turnstile con ambas llaves. Lo que falta
es cerrar `docs/CHECKLIST-PRODUCCION.md` con evidencia: consentimiento
de foto, formas de pago/preparación/resultados por confirmar, aprobación
de Meta o continuidad de Zapier, OAuth de Google fuera de Prueba,
evidencia de reserva completa con Turnstile, revisión legal/privacidad y,
al final, autorización expresa de Pandito para quitar el candado
`MESSENGER_TEST_PSID`. Cron: `*/5` en `wrangler.jsonc`; en vivo sigue
`*/15` hasta desplegar esa configuración (el deploy no debe quitar el
candado).
