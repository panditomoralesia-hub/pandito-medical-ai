# REVIEW-7 — Integraciones (Messenger, DeepSeek, Resend, cron, Google Calendar)

> **Sincronización de cierre (2026-12-07, manda sobre fotos históricas de
> abajo):** sin repo, sin despliegue y sin URL. DeepSeek con saldo, sin
> clave cargada, IA apagada por defecto (`enabled=false`), modelo default
> `deepseek-flash`. Resend sin clave ni dominio verificado; `reply_to` no
> usado. Automatización solo por Messenger; WhatsApp **956 509 1964** solo
> contacto humano. Google Calendar `primary` no conectado. Chequeo
> **$1,200 MXN permanente**, 40 min, lun–vie 16:40–20:40 (último inicio
> 20:00). Foto sin publicar (sin despliegue), con tombstone al quitarla;
> demo con `noindex`. Smoke **15/15 pendiente** sobre el árbol congelado
> (14/14 histórico). Manifiesto a recontar en el árbol congelado: ninguna
> cifra previa (135/137/138 u otra) es la final.

**Sincronización de cierre 2026-12-07 (actualización final de este frente):** manda
sobre cualquier foto o cifra anterior de este documento. Los hallazgos
históricos de abajo no se reescriben; toda cifra vieja (manifiesto, suite,
smoke u otra) queda como **histórica, no vigente**.

- **Automations 4 vías:** admin, reserva pública, manage público y
  recepcionista DeepSeek leen `automations`, filtran **pre-batch** y
  despachan de inmediato lo vencido, sin depender solo del cron.
  Residuales (no es garantía absoluta): si la pre-lectura manage falla,
  cancelar/reagendar puede ir sin filtro (y cancelar sin despacho
  inmediato; lo pendiente sale en el cron); si leer `settings` falla o no
  hay fila/JSON válido, rigen defaults encendidos; el snapshot no es
  retroactivo y el cron no re-lee el interruptor al procesar; avisos de
  cancelación/reagendado son transaccionales, sin interruptor.
- **Guardrails de emergencia en el webhook:** la emergencia se atiende en
  el webhook antes de la IA (sin diagnósticos; derivar a urgencias/911).
- **Messenger con redacción:** minimización/redacción de datos sensibles
  en el flujo de Messenger antes de salir a la IA; automatización solo por
  Messenger.
- **Manage cerrado:** el frente `/manage` quedó cerrado en código (token
  solo como hash, sin PII ni token en logs); cerrado en código no es URL
  pública.
- **SW v6:** service worker en versión **v6** en código, pendiente de la
  puerta final sobre el árbol congelado.
- **Manifiesto sin cifra vigente:** ninguna cifra previa del manifiesto es
  la final; a recontar sobre el árbol congelado antes de cualquier push,
  resolviendo los **8 binarios** sin omitirlos en silencio.
- **Smoke:** **14/14 histórico**; **15/15 puerta pendiente** sobre el
  árbol congelado (el histórico no la sustituye).
- **Sin repo, sin despliegue y sin URL** verificados.
- **Resend sin clave ni dominio** verificado (modo prueba, sin envío
  real); **`reply_to` retirado** y no usado.
- **DeepSeek con saldo, sin clave** cargada e **IA apagada** por defecto;
  tener saldo no es estar conectado.
- **Foto sin publicar** (sin despliegue) y **consentimiento por
  registrar** antes de publicarla.
- **Chequeo $1,200 MXN permanente**, sin fecha de término ni escasez.
- **Re-auditoría 7–23, dos filas ya superadas en parte:** en la fila 10 las
  frases «estoy sangrando», «sangrado vaginal abundante» y «mi bebé no
  respira» ya bloquean en `guardrails.ts` (sigue parcial por el síntoma
  leve con intención de agendar, que pasa a la IA por diseño); en la
  fila 12 ya no es cierto que booking/IA ignoren `automations` al
  encolar (ver residuales arriba), aunque `canBook`/`canReschedule` y
  demás ajustes del panel siguen sin efecto en la IA.

Fecha: 2026-12-07 · Alcance: `worker/integrations/*` + `worker/routes/webhooks.ts`
(lectura cruzada de `src/public/*`, `migrations/*`, `worker/booking/*` y
`worker/routes/admin.ts` solo para verificar contratos). Sin cambios de código.

**Veredicto:** la base es sólida (firma HMAC sobre cuerpo crudo, idempotencia por
UNIQUE, ventana 24 h sin tags, tools tenant-scoped, tokens Google cifrados), pero
**no está lista para conectar credenciales reales** hasta corregir los hallazgos
1–6: el webhook acepta eventos sin firma en demo, el enlace de agenda que se
manda a pacientes no abre la reserva, el token de gestión de la cita se envía a
DeepSeek, el OAuth de Google no tiene rutas (código muerto) y un error de
freeBusy puede borrar todos los bloqueos externos.

**Pruebas:** `npx vitest run tests/integrations.test.ts` → **26/26 pasan**
(1 archivo, ~0.7 s). Ojo: una de esas pruebas codifica el comportamiento
incorrecto de `/reservar` (ver hallazgo 3) y no hay cobertura de
`processNotificationJobs`, tools contra D1 ni webhook POST válido (ver §Cobertura).

## Sincronización de cierre (2026-12-07)

> Esta sección manda donde contradiga al texto original, que queda como foto
> histórica. «Cerrado en código» no es «conectado»: **sin repo, sin deploy y
> sin URL**, y la **puerta smoke de 15 pasos sigue pendiente** (14/14
> histórico; falta `SMOKE OK: 15/15` sobre el árbol congelado).

**Cerrados en código / decisión tomada:**

- [x] **DeepSeek saldo sin clave:** cuenta abierta a nombre de Pandito y
  **con saldo, pero sin `DEEPSEEK_API_KEY` cargada**, apagado en demo
  (`ai-settings.enabled = false`, cero fetch). Tener saldo no conecta ni
  habilita llamadas; la clave va solo por flujo seguro.
- [x] **Resend / `reply_to` no usado:** cuenta abierta **sin clave ni
  dominio verificado**, modo prueba (`test_logged`, cero envío real).
  `reply_to` está **retirado**: ningún caller lo pasa y el adaptador lo
  rechaza fail-closed si alguien lo pasa; el correo de contacto no es
  remitente ni `reply_to` sin autorización explícita (ver hallazgo 16).
- [x] **Messenger solo:** única mensajería automatizada (+ correo Resend en
  prueba); sin WhatsApp Cloud API, webhook ni canal de avisos por
  WhatsApp. El teléfono 956 509 1964 es solo contacto humano visible.
- [x] **Google `primary`:** plataforma/D1 es la fuente de verdad; Google
  Calendar es espejo opcional v1 solo sobre el calendario **`primary`,
  no conectado** (sin OAuth/token; en demo el cron hace cero salidas a
  Google). Un calendario secundario no bloquea.
- [x] **Hallazgos 1–6 (en código, según frentes posteriores):** firma Meta
  fail-closed sin secreto (salvo demo explícito sin secretos), sin
  fallback a tenant demo ni `DEFAULT_META_PAGE_ID` en el grep de cierre,
  `bookingUrl` ya genera `/?reservar=1&tenant=…` y la pública lo lee y
  abre la reserva, el `manageUrl` viaja como side-effect del backend
  fuera del resultado que ve el modelo, el router Google ya está montado
  (`/api/admin/google/callback`) y freeBusy es fail-closed ante error por
  calendario. Detalle y límites en `docs/REVIEW-GOOGLE.md`,
  `docs/REVIEW-DEEPSEEK.md` y `docs/REVIEW-NOTIFICATIONS.md`.
- [x] **Foto tombstone / `noindex`:** foto con 4 variantes, «Quitar foto» y
  seed tombstone (re-seed no resucita; `''`/`null` = iniciales);
  `index.html` con `noindex,nofollow` en código. Sin deploy, nada de esto
  consta publicado ni en vivo.

**Pendientes:**

- [ ] **Conexión real de cada adaptador:** cargar credenciales por flujo
  seguro y validar en sandbox (Meta/App Review, dominio Resend, clave
  DeepSeek, OAuth Google verificando que la agenda real es `primary`)
  antes de decir «conectado». Hoy ninguno lo está.
- [ ] **Smoke15 + puerta final:** suite/typecheck/build/smoke 15/15 sobre
  el árbol congelado; los frentes verdes por separado y el 26/26 original
  no la sustituyen.
- [ ] **Repo/deploy/URL:** no existen; sin `APP_BASE_URL` pública no se
  prometen enlaces de correo/Messenger en vivo.
- [ ] **Manifiesto / NO-GO:** manifiesto de referencia **137 archivos [histórico, no vigente] =
  129 UTF-8 + 8 binarios** (4 PNG de iconos + 4 de foto optimizada),
  **a recontar sobre el árbol congelado antes de cualquier push**; el
  reconteo de esta pasada (excluyendo `node_modules/`, `dist/` y
  `.wrangler/`) dio **138 [histórico, no vigente] = 130 UTF-8 + 8 binarios**, así que la cifra
  ya se movió y manda el reconteo final, no el 137. Los 8 binarios no
  entran en el snapshot UTF-8 del conector: decisión de Pandito
  pendiente, nunca omitirlos en silencio. **NO-GO** para conectar
  credenciales reales, repo o deploy hasta pasar la puerta final
  (suite/typecheck/build/smoke 15/15 en una sola pasada sobre el árbol
  congelado).
- [x] **Hallazgos 7–23 re-auditados (2026-12-07, contra código actual):**
  ver «Re-auditoría de cierre 7–23» abajo. Resumen: cerrados en código
  7, 14, 16, 17, 18; parciales 9, 10, 12, 13, 15, 19, 20, 21, 22, 23;
  pendientes 8 y 11. Ninguno equivale a conectado/verificado en vivo:
  DeepSeek con saldo sin clave (IA apagada), Resend sin clave/dominio y
  `reply_to` no usado, Google espejo `primary` no conectado, Messenger
  solo automatización (teléfono 956 509 1964 solo contacto), demo sin
  pacientes reales, smoke 15/15 pendiente, sin repo/deploy/URL.

### Re-auditoría de cierre 7–23 (2026-12-07)

| # | Veredicto | Evidencia / hueco accionable |
|---|---|---|
| 7 Idempotencia webhook | **Cerrado en código** | Claim sin catch que trague el error: fallo de DB propaga → 500 y Meta reintenta (`worker/routes/webhooks.ts:261-281`); duplicado solo se reclama si `failed` o `received` atascado >10 min, con CAS por estado+`created_at` (`:289-311`); error al procesar marca `failed` y relanza (`:493-510`). |
| 8 Webhook síncrono / costo | **Pendiente** | Sigue procesando en serie dentro del request (`await processEvent` en el bucle, `webhooks.ts:639-652`, tope 100 eventos/1 MB) sin `waitUntil`/cola, sin rate-limit por PSID/tenant (la tabla `rate_limits` existe en `worker/lib/ratelimit.ts` pero el webhook no la usa) y con fallback idéntico en cada mensaje con IA apagada. Hoy no quema saldo (DeepSeek sin clave, IA apagada), pero antes de cargar clave/token: responder 200 tras reclamar + `waitUntil`, token-bucket por PSID y fallback máx. 1/6 h por conversación. |
| 9 Ventana 24 h | **Parcial** | Cerrado lo grueso: ventana desde la hora real del evento (`inboundAt`, `webhooks.ts:351-356,449-451`), futuro rechazado en `isWithin24hWindow` (`messenger.ts:86-105`), `lastInboundAt` ausente = `skipped_window` fail-closed (ya no salta el control), y la respuesta manual del panel ya llama `sendMessengerMessage` con el último inbound real (`worker/routes/admin.ts:2097,2156-2163`). Hueco menor: un timestamp futuro se recorta a «ahora» sin límite (`Math.min(timestamp, Date.now())`), así que un evento con reloj muy adelantado igual abre ventana; rechazar futuro >5 min. |
| 10 Guardrails | **Parcial** | Salida ya no es verbatim: validador determinista bloquea diagnóstico/dosis, precios/horarios/teléfonos/URLs no confirmados y confirmaciones sin tool (`deepseek.ts:390-970`, clínico en salida `:743-756`). Entrada ampliada: «se me rompió la fuente», «me quiero matar», sangrado abundante/mucho y embarazo+sangrado ya bloquean (`guardrails.ts:41-67`). Huecos de las frases originales: «estoy sangrando» a secas, «sangrado vaginal abundante» (adjetivo interpuesto) y «mi bebé no respira» siguen devolviendo `null`; y síntoma leve con intención de agendar sigue pasando a la IA por diseño (`guardrails.ts:240-245`). Agregar esos patrones con pruebas por frase. |
| 11 Consentimiento del modelo | **Pendiente** | `consentConfirmed` sigue siendo un boolean que afirma el modelo (`deepseek.ts:998-1008,1567-1573`) y se guarda `consent: true` sin verificación server-side de que la persona vio el aviso ni confirmó el horario; cancelar/reagendar tampoco exigen confirmación determinista en dos pasos, y `request_appointment` no tiene clave de idempotencia (un reintento con otro horario crea segunda cita; el mismo horario lo frena la rejilla atómica). Mitigación parcial: solo nombre de pila forzado en servidor (`:1544-1566`). Antes de encender IA con pacientes: acción pendiente + confirmación explícita por regex en el siguiente mensaje. |
| 12 Ajustes del panel ignorados | **Parcial** | Cerrado: default `enabled:false` unificado panel/webhook (`admin.ts:2443-2455`), `rules`/`mainOffer` sí llegan a prompt, validador y fallback (`deepseek.ts:123-340`), y `automations` sí frena los jobs que planea el admin (`admin.ts:476-570`). Huecos: `canBook`/`canReschedule`/`escalateOnMedical`/`model`/`tone`/`fallbackMessage` del panel se guardan (`admin.ts:2541-2544`, `System.tsx:261-264`) pero la whitelist de `parseAiSettings` los descarta — apagar «puede agendar» no impide que la IA agende/cancele — y el cron/booking/IA no leen `automations` al encolar ni al enviar (solo el planeador admin). |
| 13 Tools fugas menores | **Parcial** | Tenant-scope y dueño-PSID se mantienen. Siguen las tres menores: `generate_booking_link` no valida ids del tenant (`deepseek.ts:1531-1538`), `findOwnAppointment` distingue «folio no existe» de «folio de otra cuenta» (oráculo, `:1191-1198`), y `get_faq` devuelve `settingsFaq` crudo + `get_clinic_locations` incluye teléfono/dirección (`:1474-1530`; el `content` KB sí va sanitizado y con límite 30). |
| 14 Cron `finishJob` | **Cerrado en código** | `finishJob` exige estado esperado + `locked_at` propio (`notifications.ts:547-586`), reaper incrementa `attempts` con tope `max_attempts` (`:863-886`), try/catch por job (`:966-1345`) y cron con notificaciones y sync Google independientes (`cron.ts:82-98`). Riesgo residual conocido: duplicado Messenger si el proceso muere tras enviar y antes de cerrar (sin idempotencia del proveedor; hay anti-duplicado por log `sent`, `notifications.ts:986-1015`). |
| 15 Reintentos | **Parcial** | Cerrado: se respeta `job.max_attempts` aunque sea >3 y el backoff 5/30/120 ya es alcanzable (`notifications.ts:918-941`, `templates.ts:149-166`). Huecos: sin clasificación permanente/transitorio (un 422 de Resend o correo inválido reintenta igual que un 5xx; `SendResult` no trae status HTTP), y `test_logged`/`not_configured`/`skipped_window` siguen terminales `failed` sin reencolado al cargar credenciales o al escribir la paciente (`notifications.ts:1288-1307`; el fallback a correo mitiga `skipped_window`). Con Resend sin clave/dominio hoy todo correo cae en ese terminal: no prometer avisos. |
| 16 Resend remitente | **Cerrado en código** | Sin fallback a `onboarding@resend.dev`: `isResendConfigured` exige clave + `RESEND_FROM_EMAIL` válido de dominio propio (`resend.ts:180-185,324-335`), variable declarada en `worker/lib/types.ts:55` y documentada (`docs/INTEGRATIONS-SETUP.md:204`); `reply_to` rechazado fail-closed y ningún caller lo pasa (`resend.ts:272-282`). Sigue sin clave ni dominio verificado: modo prueba, cero envío real. |
| 17 Avisos obsoletos / `manage_url` | **Cerrado en código** | Revalidación al enviar: cita `cancelled/completed/no_show`, aviso de cancelación falso, confirmación/recordatorio tras el inicio y recordatorio de horario cambiado se cancelan sin enviar (`notifications.ts:612-665,839-861,1038-1118`); `{{manage_url}}` ya no cae a `bookingUrl`: texto honesto sin URL y enlaces solo generados por servidor (`:447-460`); variables faltantes bloquean el envío con detalle (`:1184-1200`). |
| 18 Google desconectar/estados/scopes | **Cerrado en código** | Desconexión purga tokens/bloqueos/doctora incondicionalmente aunque no se descifren o falten credenciales, revocación remota best-effort (`google-calendar.ts:883-970`); `loadConnection` solo acepta `status='connected'` para sincronizar (`:291-306`); scopes reales guardados y verificados, falta alguno = no se guarda (`:692-698,763-786`); refresh token rotado se persiste (`:871-874`). Espejo sigue `primary` y no conectado. |
| 19 Cifrado tokens | **Parcial** | Cerrado: clave <32 caracteres no configura Google (`google-calendar.ts:116-137`). Huecos: formato sigue `v1.<iv>.<ct>` sin AAD `tenantId:doctorId` ni id de clave/rotación (`:204-252`, clave = SHA-256 sin KDF), y si el descifrado falla `loadConnection` devuelve null sin marcar la conexión `status='error'` para el panel (`:325-330`; el `invalid_grant` sí marca error, `:837-861`). |
| 20 Sync Google sin reintentos | **Parcial** | Mitigado: backfill acotado al conectar/sincronizar (activas futuras + canceladas con espejo enlazado, `worker/routes/google.ts:353-430,737,1086`) y refresco de busy slots tras cancelar/reagendar aunque el sync falle (`worker/booking/appointments.ts:327-365`). Hueco: el sync por cita sigue fire-and-forget sin cola de reintentos ni reconciliación en cron (`appointments.ts:345-360`, `deepseek.ts:1695,1787`); una deriva entre backfills no se corrige sola. |
| 21 Logs / payload webhook | **Parcial** | Cerrado: logs sin PSID/texto/correo (solo estado/nombre de error saneado, p. ej. `messenger.ts:215-232`, `resend.ts:301-332`, `cron.ts:75`) y `payload_json` mínimo `{kind, has_text}` sin PSID ni texto (`webhooks.ts:270-280`). Hueco: sin retención/purga definida de `webhook_events` (ni de `messages`) en cron o docs. |
| 22 Eventos no-texto / historial / truncado | **Parcial** | Cerrado: delivery/read/reaction se ignoran antes de crear conversación (`webhooks.ts:228-235`), adjunto sin texto recibe acuse honesto (`:408-413`), clave sin `mid` es hash determinista con payload (`:248-260`) e historial excluye el mensaje actual por id y mid (`:569-595`). Huecos: `postback.payload` se ignora semánticamente (solo `title`), el historial incluye outbound `failed`/`test_logged` y de humano como si fueran del asistente (sin filtro de status), y `sendMessengerMessage` sigue cortando a 2000 caracteres sin partir ni preservar URL (`messenger.ts:194`). |
| 23 Drift config / código muerto | **Parcial** | Cerrado: vars unificadas en `Env` del coordinador (`worker/lib/types.ts:37-58`) y tabla de setup; `META_PAGE_ID` en `wrangler.jsonc:20` sin default hardcodeado y `APP_BASE_URL` omitida a propósito hasta tener URL (wrangler:4). Hueco: los helpers defensivos de `types.ts:143-285` (`tableColumns`/`insertRow`/`updateRowById`/`selectTenantRows`/`pick`/`rowIsActive`) siguen sin uso en integraciones (~140 líneas muertas con caché WeakMap); borrarlos o moverlos a `worker/lib/`. |

Severidades: 🔴 Alta · 🟠 Media · 🟡 Baja.

---

## Hallazgos

### 1. 🔴 Firma Meta fail-open: sin `META_APP_SECRET` se aceptan eventos sin firma en "demo", y "demo" incluye `APP_ENV` ausente

- `worker/integrations/types.ts:56-58`: `isDemo()` devuelve `true` si
  `DEMO_MODE='true'` **o** `APP_ENV='demo'` **o `!env.APP_ENV`**.
- `worker/routes/webhooks.ts:341-357`: sin secreto y en demo, el POST se procesa
  sin verificar `X-Hub-Signature-256` (solo un `console.warn`).
- `wrangler.jsonc` hoy despliega `APP_ENV=demo`, `DEMO_MODE=true`: una demo
  pública con `DEEPSEEK_API_KEY`/`META_PAGE_ACCESS_TOKEN` cargados aceptaría
  eventos forjados de cualquiera: inyectar conversaciones, quemar saldo de
  DeepSeek y, conociendo PSID+folio de una paciente, cancelar/reagendar su cita
  vía tools (`findOwnAppointment` solo compara el PSID del payload forjado).
  Si en producción se olvida `APP_ENV`, también cae en demo.
- **Corrección exacta:** fail-closed siempre que haya algo que proteger:
  ```ts
  // types.ts
  export function isDemo(env) {
    return env.DEMO_MODE === 'true' || env.APP_ENV === 'demo';
  }
  // webhooks.ts POST
  if (!c.env.META_APP_SECRET) return c.json({error:'Webhook desactivado.'}, 503);
  ```
  Si se quiere demo local sin firma, exigir además una var explícita
  `ALLOW_UNSIGNED_WEBHOOK='true'` que nunca exista en `wrangler.jsonc`, y
  rechazarla si `DEEPSEEK_API_KEY` o `META_PAGE_ACCESS_TOKEN` están presentes.

### 2. 🔴 Resolución de tenant fail-open: página desconocida o sin id cae al tenant demo (o al primero)

- `worker/routes/webhooks.ts:90-99`: si `entry.id` no coincide con ninguna
  `integrations.config_json.page_id`, pero `isDemo(env)` o falta el id, se usa
  `tenant-demo` y, si no existe, **el primer tenant por `created_at`**.
- `worker/integrations/messenger.ts:22-26`: `DEFAULT_META_PAGE_ID='1121622451045438'`
  está hardcodeado: cualquier despliegue (otro consultorio) resuelve la página
  de Ginecología Integral Gto hacia su propio tenant demo.
- Además el escaneo de `integrations` (webhooks.ts:74-88) no filtra `is_active`:
  una integración desactivada sigue enrutando.
- Impacto: mensajes de otra página/tenant se guardan y responden en el tenant
  equivocado (mezcla de datos entre consultorios en cuanto haya un segundo).
- **Corrección exacta:** enrutar solo por coincidencia exacta
  (`config_json.page_id` con `is_active=1`, o `META_PAGE_ID` de entorno sin
  default hardcodeado); página desconocida/sin id → log + `200 EVENT_RECEIVED`
  sin procesar. Eliminar el fallback a demo/primer tenant.

### 3. 🔴 La ruta de agenda `/reservar` no existe: el enlace enviado a pacientes no abre la reserva

- `worker/integrations/types.ts:64-74`: `bookingUrl()` genera
  `${APP_BASE_URL}/reservar?tenant=<slug>&serviceId=…` ("ruta asumida").
- Ruta pública real (`src/public/PublicApp.tsx:19-38`, `src/App.tsx:2`): solo
  `/manage/:token` es ruta especial; todo lo demás renderiza la página del
  consultorio y la reserva es un **modal** que se abre con botón
  (`BookingFlow`, PublicApp.tsx:330). Como el Worker sirve SPA fallback
  (`wrangler.jsonc` assets + `worker/index.ts` `app.all('*', ASSETS)`),
  `/reservar?tenant=demo` no da 404: carga el inicio, **sin abrir la reserva** y
  descartando `serviceId/clinicId/doctorId` (solo lee `tenant`).
- Agravante: `APP_BASE_URL` no está en `worker/lib/types.ts` (Env del
  coordinador), ni en `wrangler.jsonc`, ni en `docs/INTEGRATIONS-SETUP.md`. Sin
  ella, Messenger/correo reciben enlaces relativos (`/reservar?tenant=demo`,
  `/manage/<token>` en deepseek.ts:505 y notifications.ts:207-210), no
  clicables fuera del sitio.
- La prueba `tests/integrations.test.ts:238` espera `/reservar?tenant=demo`:
  hay que actualizarla junto con el arreglo.
- **Corrección exacta (mínima):** `bookingUrl` → `${base}/?${qs}` y declarar
  `APP_BASE_URL` en Env + `wrangler.jsonc` vars + docs, validando que sea
  absoluta `https://` antes de enviar mensajes (si falta, `not_configured`,
  no un enlace roto). **Corrección completa:** que `PublicApp` lea
  `?serviceId&clinicId&doctorId` (o la ruta `/reservar`) y abra `BookingFlow`
  con esa preselección; `BookingFlow` hoy solo acepta `initialServiceId`.

### 4. 🔴 El `manageToken` de la cita (credencial) se envía a DeepSeek como resultado de tool

- `worker/integrations/deepseek.ts:502-507`: `request_appointment` devuelve al
  modelo `{created, appointment, manageUrl: '…/manage/<manageToken>'}`. Ese
  token permite ver/cancelar/reagendar la cita sin autenticación
  (`/api/public/manage/:token`); queda en logs del proveedor IA y el modelo
  puede repetirlo en contextos equivocados. Viola la minimización del contrato
  ("sin datos sensibles a DeepSeek").
- Relacionado: `patientName` completo viaja al modelo por diseño (deepseek.ts:107,
  463) porque la tool lo exige; `sanitizeForAi` no redacta nombres. La doc de
  setup promete "nombre de pila si hace falta": hoy va nombre completo.
- **Corrección exacta:** la tool devuelve solo `{created, code, startAt, endAt,
  serviceName}`; el enlace `/manage/…` lo agrega el backend de forma
  determinista al mensaje saliente (webhooks.ts, tras `runAssistant`) o va en la
  confirmación por correo/Messenger del cron, nunca por el modelo. Para el
  nombre: aceptar que va a DeepSeek y documentarlo en el aviso de privacidad,
  o capturar nombre/consentimiento fuera del modelo (hallazgo 11).

### 5. 🔴 Google OAuth sin rutas: `getGoogleAuthUrl`/`connectGoogleCalendar`/`disconnectGoogleCalendar` son código muerto y no hay validación de `state`

- Ningún archivo fuera de `worker/integrations/google-calendar.ts` importa esas
  tres funciones (verificado por grep en `worker/`, `src/`). No existe la ruta
  de callback que `docs/INTEGRATIONS-SETUP.md` indica
  (`/api/admin/integrations/google/callback`); `admin.ts` solo reporta estado.
  Resultado: **nadie puede conectar Google Calendar**; `syncBusySlots` (cron) y
  `syncAppointment` (booking) solo funcionarían con una conexión sembrada a mano.
- `getGoogleAuthUrl(env, state)` (google-calendar.ts:284-299) recibe `state` sin
  generarlo ni validarlo en ningún lado: si el coordinador lo cablea pasando
  `tenantId` en claro, el callback sería vulnerable a CSRF de vinculación de
  cuenta (conectar el Google del atacante a la doctora de otro tenant).
  `connectGoogleCalendar` tampoco valida que `tenantId/doctorId` existan ni
  pertenezcan al usuario autenticado.
- El panel además marca Google "configured" solo con client id+secret
  (`admin.ts:949`), sin `GOOGLE_REDIRECT_URI`/`TOKEN_ENCRYPTION_KEY`, mientras
  `isGoogleConfigured` exige los cuatro: estado engañoso.
- **Corrección exacta:** rutas admin autenticadas:
  `GET /api/admin/integrations/google/connect?doctorId=` (verifica doctor del
  tenant del usuario; genera `state` = nonce aleatorio guardado en D1 con
  tenant/doctor/expiración 10 min, o firmado con `SESSION_SECRET`; ideal PKCE)
  y `GET …/google/callback` (valida sesión + state de un solo uso antes de
  `connectGoogleCalendar`), más `POST …/google/disconnect`. Alinear el check
  del panel con `isGoogleConfigured`.

### 6. 🔴 freeBusy: un error por calendario borra todos los bloqueos; ventana de 30 días < horizonte de reserva de 60

- `google-calendar.ts:498`: `busy = data.calendars?.[calendarId]?.busy ?? []`
  ignora `calendars[id].errors`. Si Google responde 200 con error por
  calendario (sin acceso, id inválido), `busy=[]` y el batch de
  `syncBusySlots` **borra** todos los `external_busy_slots` de la doctora y no
  reinserta nada: horarios ocupados quedan libres → doble reserva.
- `syncBusySlots(daysAhead=30)` (google-calendar.ts:456-472) y el cron lo llama
  sin argumento, pero el seed fija `booking.horizonDays=60`: los días 31–60 se
  ofrecen sin considerar el Google Calendar de la doctora.
- **Corrección exacta:** si `errors?.length` o falta la entrada del calendario,
  devolver `failed` **sin tocar** `external_busy_slots`. Sincronizar
  `horizonDays + 1` días (leer `settings.booking` del tenant; mínimo 61 con el
  seed actual).

### 7. 🟠 Idempotencia del webhook es "a lo más una vez": los fallos se pierden y Meta no reintenta

- El claim es correcto en lo básico (`INSERT OR IGNORE` sobre
  `UNIQUE(provider, external_event_id)`, webhooks.ts:145-153; segunda barrera
  `uq_messages_external`), pero:
  - Si el INSERT del claim falla (DB caída), `.catch(() => null)` lo trata como
    duplicado y el handler responde `200`: el evento se pierde sin reintento.
  - Si `processEvent` truena, el evento queda `status='failed'`
    (webhooks.ts:288-297) y un reintento de Meta choca con el UNIQUE: se
    descarta como duplicado y **nunca se reprocesa** (mensaje sin respuesta).
  - Si el Worker muere a mitad, el evento queda `received` para siempre: no hay
    reaper de `webhook_events` (sí lo hay para notification_jobs).
- **Corrección exacta:** claim con estados reclamables, p. ej.
  `INSERT … ON CONFLICT(provider, external_event_id) DO UPDATE SET status='received' WHERE webhook_events.status='failed' OR (status='received' AND created_at < now-10min) RETURNING id`
  (o equivalente con `changes`), y si el claim no se pudo ni intentar,
  responder `500` para que Meta reintente. Mismo patrón para eventos
  `received` atorados.

### 8. 🟠 Webhook síncrono y sin límite de costo: DeepSeek dentro del request, sin rate-limit por PSID

- `webhooks.ts:371-381` procesa cada evento en serie antes de responder;
  `runAssistant` hace hasta 4 rondas con timeout de 25 s (deepseek.ts:322-338):
  peor caso >100 s por mensaje. Meta reintentará por timeout (el claim evita
  duplicar, pero se acumulan reintentos y riesgo de que Meta deshabilite el
  webhook por lentitud).
- No hay rate-limit: un PSID puede mandar cientos de mensajes y cada uno quema
  una llamada DeepSeek (y un envío Messenger). Con IA apagada, cada mensaje
  recibe el mismo `fallbackMessage` (webhooks.ts:242-245): spam de respuestas
  idénticas a la paciente.
- **Corrección exacta:** reclamar eventos, responder `200` de inmediato y
  procesar con `c.executionCtx.waitUntil(...)` (o cola); token-bucket por
  `tenant+psid` usando la tabla `rate_limits` existente (p. ej. 20 mensajes IA /
  hora / PSID, tope diario por tenant) y fallback automático máximo 1 vez por
  conversación cada 6 h.

### 9. 🟠 Ventana de 24 h: se mide desde la recepción, no desde el evento; `undefined` la salta

- Bien: `sendMessengerMessage` exige ventana, usa `messaging_type:'RESPONSE'`,
  nunca inventa tags (messenger.ts:109-119, 140-144), y el cron consulta el
  último inbound real (notifications.ts:295-315, 427-433).
- Mal: el webhook pasa `lastInboundAt: new Date()` (webhooks.ts:251, "acaba de
  escribir") en vez de `event.timestamp`: un evento entregado tarde/reintentado
  >24 h después se responde como si estuviera en ventana (Meta lo rechazará o
  es violación de política). `isWithin24hWindow` además acepta timestamps
  futuros (diff negativo < 24 h, messenger.ts:43).
- `lastInboundAt: undefined` significa "el llamador garantiza ventana"
  (messenger.ts:86-95): cualquier llamador futuro que lo olvide salta el control.
- Cruzado (fuera de alcance, pero afecta la ventana): la respuesta manual del
  panel (`admin.ts` POST conversations/:id/reply) **no llama**
  `sendMessengerMessage`: guarda el mensaje como `sent`/`queued` y nada lo
  envía jamás. La paciente nunca lo recibe y el panel miente.
- **Corrección exacta:** pasar `new Date(event.timestamp)` validando
  `0 <= now-ts < 24h` (rechazar futuro >5 min); hacer `lastInboundAt`
  obligatorio (`string|Date|null`, sin semántica undefined); cablear la
  respuesta manual del panel a `sendMessengerMessage` con el último inbound de
  la conversación y guardar el `SendResult` real.

### 10. 🟠 Guardrails: falsos negativos clínicos/de emergencia y cero guardrail de salida

- Verificado ejecutando `detectGuardrail`: devuelven `null` (pasan a la IA)
  `"estoy sangrando"`, `"sangrado vaginal abundante"`, `"se me rompió la
  fuente"` (el patrón es `romp[ií]`, no `rompió`), `"me quiero matar"`,
  `"mi bebé no respira"`. Y con intención de agendar todo lo clínico pasa
  (guardrails.ts:311-315), p. ej. flujo con mal olor + fiebre + "quiero cita".
- La respuesta de DeepSeek se devuelve **verbatim** (deepseek.ts:750-756): si el
  modelo diagnostica, da dosis o inventa un precio pese al system prompt, sale
  tal cual a la paciente. El system prompt (deepseek.ts:661-676) es la única
  barrera de salida.
- **Corrección exacta:** ampliar patrones (`sangr\w*` con contexto, `rompi\w+
  (la )?fuente`, `me quiero (matar|morir)`, `no respira`, `dolor` + zona con
  intensidad, etc.) con pruebas por frase; y post-filtro de salida: si la
  respuesta contiene patrones de diagnóstico/dosis/medicamento o URLs que no
  sean `bookingUrl`, sustituir por `CLINICAL_MESSAGE`/`fallbackMessage` +
  `transfer_to_human`. Ideal: precios/horarios citados deben existir en los
  resultados de tools de esa conversación.

### 11. 🟠 Consentimiento y confirmaciones los "afirma" el modelo, no el servidor

- `request_appointment` acepta `consentConfirmed: boolean` y `patientName`
  tal como los emite el modelo (deepseek.ts:447-466): nada verifica que la
  persona vio el aviso de privacidad ni confirmó el horario; una alucinación o
  prompt-injection puede reservar con "consentimiento" fabricado (queda
  registrado `consent_given=1` en booking).
- `cancel_appointment`/`reschedule_appointment` tampoco exigen confirmación
  explícita verificable: basta que el modelo decida llamar la tool ante un
  "creo que mejor cancelo".
- `request_appointment` no tiene clave de idempotencia: si el modelo reintenta
  tras un timeout con otro horario, crea una segunda cita.
- **Corrección exacta:** acciones con efecto en dos pasos server-side: la tool
  crea una acción pendiente (tabla o `conversations.metadata`) y solo se
  ejecuta cuando el siguiente mensaje de la paciente es una confirmación
  explícita detectada por regex determinista ("sí, confirmo"), incluyendo el
  texto del aviso de privacidad en el paso 1. Idempotencia de reserva:
  `UNIQUE` lógico por `conversation_id+service_id+starts_at` o revisar cita
  activa existente del mismo paciente/horario antes de crear.

### 12. 🟠 Ajustes del panel que integraciones ignora: `ai-settings` (salvo `enabled`) y `automations`

- El webhook solo lee `ai-settings.enabled` (webhooks.ts:107-123). `canBook`,
  `canReschedule`, `model`, `tone`, `rules`, `fallbackMessage`,
  `escalateOnMedical` que el panel guarda (`admin.ts:1126-1152`) no tienen
  efecto: apagar "puede agendar" en el panel **no** impide que la IA agende o
  cancele. Además, sin fila guardada el panel muestra `enabled:true`
  (DEFAULT_AI) pero el webhook trata ausencia como apagado: estados opuestos.
- El cron de notificaciones tampoco lee `settings.automations`: apagar un
  recordatorio en el panel no detiene los jobs ya encolados ni los futuros
  (booking siempre encola confirmación + 24 h + 2 h).
- **Corrección exacta:** cargar `ai-settings` completo en el webhook y pasarlo a
  `runAssistant` para filtrar tools (`canBook=false` → sin
  `request_appointment`; `canReschedule=false` → sin cancel/reschedule), usar
  `model` con allowlist y `fallbackMessage` del tenant; en
  `processNotificationJobs`, saltar (cancelar) jobs cuyo tipo esté desactivado
  en `automations` del tenant. Unificar el default de `enabled` (recomendado:
  apagado hasta activación explícita, como el seed).

### 13. 🟡 Tools: tenant-scope correcto, con tres fugas menores

- Verificado: `get_services`, `get_service_prices`, `get_business_hours`,
  `get_clinic_locations`, `get_faq`, `get_available_slots` filtran por
  `ctx.tenantId`; `request_appointment` delega en `createAppointment`, que
  valida servicio/clínica/doctora del tenant (booking/appointments.ts:734-735);
  `cancel/reschedule` exigen `messenger_psid` coincidente y reagendar
  revalida disponibilidad con `isBookableStart` (deepseek.ts:554-571).
- Menores: (a) `generate_booking_link` no valida que los ids sean del tenant
  (deepseek.ts:426-433); (b) `findOwnAppointment` distingue "folio no existe"
  de "folio de otra cuenta" (deepseek.ts:263-268): oráculo de enumeración de
  folios vía IA — usar un solo error genérico; (c) `get_faq` devuelve
  `settings.faq` crudo y `get_clinic_locations` incluye teléfono/dirección
  (deepseek.ts:391-422): aceptable si es info pública, pero conviene limitar
  campos y tamaño antes de mandarlos al modelo.

### 14. 🟠 Cron: claim atómico bien, pero `finishJob` sin guarda y una excepción aborta todo el lote

- Claim correcto: `UPDATE … WHERE id=? AND status='pending'` con chequeo de
  `changes` (notifications.ts:382-389); reaper de `processing` >30 min
  (notifications.ts:345-351); encolado idempotente por
  `UNIQUE(idempotency_key)` (notifications.ts:54-80).
- `finishJob` actualiza `WHERE id=?` sin exigir `status='processing'` ni el
  `locked_at` propio (notifications.ts:276-291): si un job tarda >30 min, el
  reaper lo libera, otro cron lo reclama y envía, y el primero al terminar
  sobrescribe el estado (y en Messenger, sin idempotencia del proveedor, puede
  haber doble envío; en Resend lo salva la Idempotency-Key, ver §Verificado).
  El reaper tampoco incrementa `attempts`: un job que truena el proceso se
  reintenta cada 30 min para siempre.
- Si `finishJob` (o cualquier paso no protegido) lanza, la excepción sale de
  `processNotificationJobs`: quedan jobs del lote sin procesar y, como
  `cron.ts:19-24` espera primero los jobs, **tampoco corre el sync de Google**
  en esa corrida. El job enviado pero no finalizado se reenvía al liberarse.
- **Corrección exacta:** `finishJob` con `WHERE id=? AND status='processing'
  AND locked_at=?` (token de claim); reaper con `attempts=attempts+1` y tope;
  `try/catch` por job dentro del bucle (log + seguir) y `Promise.allSettled`
  entre jobs y sync de Google en `cron.ts`.

### 15. 🟠 Reintentos: clasificación pobre y estados terminales que pierden avisos

- Todo `failed` reintenta igual (notifications.ts:463-484): un correo inválido
  o un 422 de Resend (permanentes) se reintenta 3 veces; no se distingue
  4xx permanente de 429/5xx/red.
- `test_logged` (sin credenciales) y `skipped_window` (sin PSID o fuera de
  24 h) terminan como `failed` definitivo (notifications.ts:448-462): si mañana
  se cargan las credenciales o la paciente escribe por Messenger, la
  confirmación ya se perdió; no hay reencolado.
- El backoff documentado 5/30/120 min nunca usa 120: con `MAX_ATTEMPTS=3` los
  reintentos son a los 5 y 30 min (templates.ts:125-139 + notifications.ts:471).
  Y `shouldRetry` capa en 3 aunque `job.max_attempts` sea mayor.
- **Corrección exacta:** clasificar por status del proveedor (permanente →
  `failed` sin reintento; transitorio → backoff con jitter); `not_configured`
  → reprogramar +6 h con tope de días en vez de terminal (o reencolar al
  detectar credenciales); alinear doc/backoff/max_attempts (una sola fuente).

### 16. 🟠 Resend: remitente por defecto de prueba y variable no documentada

- `resend.ts:44-45`: sin `RESEND_FROM_EMAIL` usa
  `onboarding@resend.dev`, que en Resend solo entrega al correo dueño de la
  cuenta: con API key real y sin esa var, los correos a pacientes fallan (y
  reintentan, hallazgo 15) en vez de reportar "no configurado".
  `RESEND_FROM_EMAIL` no está en `worker/lib/types.ts`, `wrangler.jsonc` ni en
  la tabla de `docs/INTEGRATIONS-SETUP.md` (la doc dice definir el remitente
  "en ajustes del tenant", cosa que el código no lee).
- **Corrección exacta:** `isResendConfigured = Boolean(RESEND_API_KEY &&
  RESEND_FROM_EMAIL)` fuera de demo; declarar la var en Env/wrangler/docs.
  (La Idempotency-Key en sí está bien: ver §Verificado.)

### 17. 🟠 Notificaciones que ya no aplican se envían igual; `manage_url` de respaldo engañoso

- El cron solo cancela jobs de citas `cancelled` (notifications.ts:336-344).
  Si el cron estuvo caído, un recordatorio/confirmación se envía **después**
  de la cita; jobs de citas `completed`/`no_show` también salen.
- Sin `managePath` en el payload, `{{manage_url}}` cae a `bookingUrl`
  (notifications.ts:206-210): las plantillas dicen "Gestiona tu cita aquí" y el
  enlace lleva a agendar (encima a `/reservar`, hallazgo 3). Es el caso de los
  avisos de cancelación/reagendado de deepseek.ts:276-328, que no incluyen
  `managePath`.
- Variables faltantes de plantilla se renderizan como cadena vacía y el
  procesador ignora `missing` (notifications.ts:404-407): puede salir un correo
  sin fecha ni folio.
- **Corrección exacta:** antes de enviar, si la cita existe y
  (`status IN ('completed','no_show')` o `starts_at < now` para
  confirmación/recordatorio) → cancelar job con log `skipped`; incluir
  `managePath` regenerando token o quitar `{{manage_url}}` de esas plantillas;
  si `missing` trae variables críticas (`code/date/time/manage_url`) → no
  enviar y marcar `failed` con el detalle.

### 18. 🟠 Google: desconectar no siempre borra tokens; estados y scopes no se respetan

- `disconnectGoogleCalendar` (google-calendar.ts:414-453): si `loadConnection`
  falla (clave rotada, token corrupto, `TOKEN_ENCRYPTION_KEY` ausente) devuelve
  `no_connection` **sin borrar** `encrypted_tokens` ni `external_busy_slots`:
  incumple "desconexión borra tokens" del contrato justo en el caso que más
  importa.
- `loadConnection` solo rechaza `status='disconnected'` (google-calendar.ts:169):
  una conexión en `error`/`disabled` sigue sincronizando.
- `saveConnection` guarda siempre `GOOGLE_SCOPES` como concedidos sin leer el
  `scope` que devuelve el token endpoint (google-calendar.ts:216, 322-337); el
  refresh ignora un posible `refresh_token` nuevo (google-calendar.ts:403-410).
- **Corrección exacta:** desconectar = `UPDATE … SET encrypted_tokens=NULL,
  status='disconnected'` + borrar busy slots **incondicionalmente** por
  tenant/doctor (revocación remota best-effort aparte); `loadConnection` solo
  acepta `status='connected'`; guardar scopes reales devueltos y verificar que
  incluyan los dos requeridos; si el refresh trae `refresh_token`, persistirlo.

### 19. 🟡 Cifrado de tokens: AES-GCM correcto, sin AAD ni rotación de clave

- Bien: IV aleatorio de 12 bytes por cifrado, formato versionado `v1.…`,
  descifrado con otra clave falla (probado en tests).
- A mejorar: la clave es `SHA-256(TOKEN_ENCRYPTION_KEY)` sin sal ni KDF
  (google-calendar.ts:81-93): seguro solo si el secreto es aleatorio de verdad
  (la doc pide `openssl rand -base64 32`, pero el código acepta `"abc"`); sin
  AAD, un ciphertext puede trasplantarse entre filas tenant/doctora; sin id de
  clave en el formato, rotar `TOKEN_ENCRYPTION_KEY` rompe todas las conexiones
  en silencio (`loadConnection` devuelve null y el panel sigue "connected").
- **Corrección exacta:** exigir secreto ≥32 caracteres; formato
  `v2.<keyId>.<iv>.<ct>` con AAD `tenantId:doctorId` y soporte de clave
  anterior solo para descifrar durante la rotación; al fallar el descifrado,
  marcar la conexión `status='error'` para que el panel lo muestre.

### 20. 🟠 Sync de citas a Google sin reintentos ni reconciliación: el espejo deriva en silencio

- `syncAppointment` es idempotente por id determinista (409→PATCH, 404→POST,
  DELETE 404/410 = éxito; google-calendar.ts:576-753), pero quien lo llama lo
  hace fire-and-forget (booking `fireCalendarSync`, deepseek.ts:541, 622 con
  `.catch(() => undefined)`): si Google falla al crear/actualizar/borrar, nadie
  reintenta. Un borrado fallido deja el evento espejo ocupando el horario vía
  freeBusy aunque la cita ya no exista; un update fallido deja el horario viejo
  bloqueado.
- **Corrección exacta:** encolar los syncs fallidos (reusar `notification_jobs`
  con canal interno o tabla `calendar_sync_jobs` con backoff) y/o reconciliación
  en el cron: citas futuras con `google_event_id` nulo → `upsert`; citas
  canceladas recientes → `delete`. Registrar el resultado en
  `google_calendar_connections.last_sync_at`/error visible en panel.

### 21. 🟡 Logs: ningún secreto, pero sí datos personales; payload del webhook se guarda entero

- Verificado: ningún `console.*` imprime secretos; los errores de proveedor se
  registran por status/mensaje (messenger.ts:152-157, resend.ts:71-76,
  google-calendar.ts:328, deepseek.ts:740). Las claves solo viajan en headers
  `Authorization` / body del token endpoint.
- Pero los adaptadores de prueba loguean PSID + primeros 120 caracteres del
  mensaje (messenger.ts:121-123) y correo destinatario + asunto con folio
  (resend.ts:35-37): datos personales (y texto potencialmente clínico) en
  Workers Logs. Y `webhook_events.payload_json` guarda el evento completo
  (texto + PSID) sin retención definida (webhooks.ts:150), duplicando
  `messages.body`.
- **Corrección exacta:** loguear solo proveedor/estado/id de job (hash si hace
  falta correlacionar); guardar en `payload_json` una versión mínima
  (tipo, mid, timestamp) o purgar `webhook_events` >90 días en el cron.

### 22. 🟡 Eventos no-texto, historial y truncados

- Un evento sin texto (adjunto, sticker, delivery/read si se suscriben) crea
  conversación, mensaje inbound vacío y `unread_count+1` antes de descartarse
  (webhooks.ts:188-208): la paciente que manda una foto no recibe ni el
  fallback. El `postback.payload` se ignora (solo se usa `title`,
  webhooks.ts:140) y la clave de idempotencia sin `mid` usa
  `evt-<psid>-<timestamp|Date.now()>` (webhooks.ts:144): sin timestamp no
  deduplica.
- `loadHistory` asume que el mensaje más reciente es el actual y lo corta con
  `slice(1)` ordenando solo por `created_at` (webhooks.ts:314-337): con
  mensajes en el mismo milisegundo o concurrentes puede excluir el equivocado
  e incluir el actual duplicado; incluye respuestas `failed`/`test_logged` y
  de humano como si fueran del asistente.
- `sendMessengerMessage` corta el texto a 2000 caracteres sin avisar
  (messenger.ts:101): puede partir el enlace de agenda a la mitad.
- **Corrección exacta:** clasificar el evento antes de crear conversación
  (ignorar delivery/read; adjunto → fallback "no puedo ver archivos…");
  excluir el historial por `external_message_id`/id del mensaje actual y
  filtrar `status='sent'` en outbound; partir textos largos en varios mensajes
  o truncar por frase preservando la URL.

### 23. 🟡 Drift de configuración y código muerto en `types.ts`

- `IntegrationEnv` declara vars que el Env del coordinador no tiene
  (`APP_BASE_URL`, `META_PAGE_ID`, `RESEND_FROM_EMAIL`, `DEEPSEEK_MODEL`,
  `GOOGLE_*`, `TOKEN_ENCRYPTION_KEY`): compila por ser opcionales, pero nadie
  las declara en `wrangler.jsonc`/docs de forma completa (ver hallazgos 3, 5,
  16). Unificar en `worker/lib/types.ts` + tabla de setup.
- Los helpers defensivos de esquema (`tableColumns`, `insertRow`,
  `updateRowById`, `selectTenantRows`, `pick`, `rowIsActive`,
  types.ts:85-231) no los usa ningún módulo de integraciones (admin.ts tiene
  los suyos): ~150 líneas muertas con caché `WeakMap` por env. Borrar o mover a
  `worker/lib/` si el coordinador los quiere.

---

## Verificado correcto (sin hallazgo)

- **Firma Meta:** HMAC-SHA256 sobre el cuerpo crudo antes de parsear, regex
  estricta `sha256=<64 hex>`, comparación en tiempo constante, 401 si no
  coincide (messenger.ts:57-81, webhooks.ts:340-347). GET de verificación con
  `hub.challenge` y 503 sin token (webhooks.ts:45-59); solo la comparación del
  verify token no es en tiempo constante (riesgo bajo).
- **Idempotencia webhook/mensajes:** claim atómico por
  `UNIQUE(provider, external_event_id)` + `uq_messages_external`; duplicados no
  reprocesan ni reenvían (con la salvedad del hallazgo 7). Ecos (`is_echo`) se
  ignoran.
- **Ventana 24 h:** sin tags inventados, `RESPONSE` solo dentro de ventana, el
  cron la valida contra el último inbound y no inventa PSID cuando falta
  (notifications.ts:417-433).
- **DeepSeek minimización base:** historial y mensaje se sanitizan antes de
  salir (correos/teléfonos/CURP/números largos redactados, prompt-injection
  básico retirado, tope 2000 caracteres; guardrails.ts:331-385,
  deepseek.ts:711-718); guardrail de emergencia/clínico responde sin IA y la
  emergencia se manda aunque la IA esté pausada por humano
  (webhooks.ts:220-245); sin API key → fallback seguro, sin llamadas.
- **Tools tenant-scoped** y cancelación solo del dueño del PSID (hallazgo 13).
- **Resend idempotency:** el cron pasa `Idempotency-Key = job.idempotency_key
  ?? job.id` (notifications.ts:411-416, resend.ts:52-55), estable entre
  reintentos del mismo job; adaptador sin clave registra `test_logged` y nunca
  marca `sent` lo no enviado (mapeo honesto a `demo`/`failed`,
  notifications.ts:448-455).
- **Cron:** claim atómico, reaper de atorados, limpieza de jobs de citas
  canceladas, límite de lote 50, resumen de conteos.
- **Google:** scopes mínimos (`calendar.events` + `calendar.freebusy`), tokens
  solo cifrados en D1, `google_event_id` determinista con 409→PATCH /
  404→POST / DELETE idempotente, evento espejo sin nombre de paciente ni datos
  clínicos (solo servicio + folio), desconexión revoca y borra busy slots
  (con la salvedad del hallazgo 18), sin credenciales todo es `not_configured`
  sin bloquear la plataforma.
- **Sin WhatsApp:** grep en `worker/integrations/*` y `webhooks.ts` solo
  encuentra el comentario de exclusión; canales limitados por CHECK a
  `email|messenger` en esquema y tipos.
- **Secretos:** ninguno hardcodeado ni logueado (hallazgo 21 es solo PII en
  logs de adaptadores de prueba).

## Cobertura de pruebas (huecos)

`tests/integrations.test.ts` (26) cubre bien funciones puras: firma, ventana,
guardrails básicos, redacción, dedupe/backoff, cifrado, id determinista,
adaptadores sin credenciales y GET/POST-401 del webhook. Faltan, en orden de
riesgo: webhook POST válido completo (claim, duplicado, tenant desconocido,
sin firma en demo), `processNotificationJobs` con D1 falso (claim concurrente,
reintentos, `test_logged`, ventana), header Idempotency-Key de Resend con
`fetch` mockeado, tools contra D1 (tenant-scope, `manageToken` no expuesto,
cancelación ajena), freeBusy con `errors` por calendario, desconexión con
tokens indescifrables y la ruta real de `bookingUrl` contra `src/public`.
