# REVIEW-NOTIFICATIONS — Resend, recordatorios y Cron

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

- **Automations 4 vías:** las 4 vías de aviso respetan `automations`
  **pre-batch** (antes de encolar el lote) y con **despacho inmediato** de
  lo vencido, sin depender solo del cron.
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
  real); **`reply_to` retirado** y no usado. **Messenger sin
  credenciales** (sin token de página cargado): nada sale por Messenger.
  En demo, **cero salidas externas** de notificaciones/IA; la única
  salida posible es el `siteverify` de Turnstile y solo si hay secret
  configurado.
- **DeepSeek con saldo, sin clave** cargada e **IA apagada** por defecto;
  tener saldo no es estar conectado.
- **Foto sin publicar** (sin despliegue) y **consentimiento por
  registrar** antes de publicarla.
- **Chequeo $1,200 MXN permanente**, sin fecha de término ni escasez.

**Agente 7/15 · Revisión de solo lectura · 2026-12-07 ~14:50 CST**
Alcance: `worker/integrations/{notifications,cron,resend,templates,types,messenger,deepseek}.ts`,
`worker/booking/appointments.ts`, `worker/routes/{public,admin}.ts`, `worker/index.ts`,
`wrangler.jsonc`, `migrations/{0001_init,0002_fixes,seed-demo}.sql`,
`src/admin/views/System.tsx`, `src/public/BookingFlow.tsx`, `docs/INTEGRATIONS-SETUP.md`, tests.
Solo se escribió este documento; ningún código fue modificado.
Nota: otros agentes seguían editando el repo durante la revisión (p. ej. `tests/integrations.test.ts`
creció); las líneas citadas son las observadas en esta corrida y pueden derivar.

## Sincronización de cierre (2026-12-07)

- **Resend:** **sin clave ni dominio verificado** (sin `RESEND_API_KEY`
  cargada ni remitente válido); queda en `test_logged`, sin correos
  reales. `reply_to` está **retirado/no usado** hasta autorización
  explícita de Pandito: **no es un pendiente pasarlo**, ningún caller lo
  pasa, un `replyTo` entrante se rechaza fail-closed sin red y el correo
  de contacto nunca es remitente ni `reply_to` (ver N-14).
- **Mensajería:** **solo Messenger** automatizado; WhatsApp/teléfono
  `956 509 1964` solo contacto humano, fuera de alcance como canal.
- **Admin sí notifica (N-01 cerrado):** crear/cancelar/reagendar desde el
  panel encola en el mismo batch confirmación + recordatorios 24 h/2 h
  (o aviso de cancelación/reagendado, cancelando los `pending` viejos) y
  despacha lo vencido de esa cita con `fireDueNotifications`/
  `processDueNotificationJobs` vía `waitUntil`, sin esperar al cron.
  Sin credenciales eso queda `test_logged`, no enviado: encolar/despachar
  no es entregar.
- **DeepSeek:** cuenta con saldo, pero **sin clave cargada y apagado**
  (`ai-settings.enabled = false`); la recepcionista IA no está conectada.
- **Google Calendar:** espejo sobre calendario **`primary` no conectado**;
  freeBusy es **fail-closed** (ante error no toca los bloqueos previos).
- **Finanzas:** dinero en **centavos enteros** y **sin cobros reales**
  (sin pasarela); las notificaciones no son comprobantes de pago.
- **Cierre general:** **smoke 15/15 pendiente** (puerta de 15 pasos no
  ejecutada/aprobada) y **sin repo, sin deploy y sin URL** verificados;
  sin `APP_BASE_URL` pública, los enlaces de correo/Messenger no deben
  prometerse en vivo.

## Veredicto

El esqueleto es correcto y honesto en lo central (jobs en D1, claim
atómico, `test_logged` nunca se marca `sent`, token manage fuera del
payload de booking, ventana Messenger 24 h sin tags inventados) y el
panel admin **ya encola y despacha** confirmación y recordatorios
(N-01 cerrado). Aun así, **hoy no se puede prometer a una paciente real
que recibirá confirmación/recordatorios**: Resend sigue sin clave ni
dominio verificado (`test_logged`, sin correos reales), Messenger no
está conectado y su ventana de 24 h limita recordatorios, y no hay
repo/deploy/URL ni smoke 15/15 aprobado. `reply_to` no es un hueco por
rellenar: está retirado hasta autorización explícita de Pandito y el
correo de contacto nunca es remitente ni `reply_to`.

> Corrección de cierre: los hallazgos N-xx de abajo conservan su fecha
> original; donde esta corrección marca un punto como cerrado/retirado,
> ese texto sustituye la afirmación anterior y no debe citarse como hueco
> vigente.

## Flujo observado en la revisión de ~14:50 (foto histórica, no vigente)

> Donde esta tabla dice «próximo cron» o encolado tras el batch, manda la
> sincronización de cierre de arriba: las 4 vías filtran `automations`
> pre-batch y despachan lo vencido de inmediato; el cron de 15 min es red
> de seguridad. Las referencias de línea son de aquella corrida.

| Evento | Job(s) | Cuándo sale | Evidencia |
|---|---|---|---|
| Reserva web/IA | `appointment_confirmation` + `appointment_reminder` 24 h + 2 h, por canal de `notify_channel` | Confirmación: próximo cron (≤15 min). Recordatorios: primer cron tras −24 h/−2 h (23:45–24:00 y 1:45–2:00 antes) | `appointments.ts:169-209`, `wrangler.jsonc:21-25`, `worker/index.ts:19` |
| Reserva a <24 h / <2 h | Se omiten recordatorios ya vencidos | Solo confirmación (+2 h si aplica) | `appointments.ts:198` |
| Cancelar/reagendar con enlace manage | Cancela `pending` + `appointment_cancelled` / `appointment_rescheduled` + nuevos recordatorios, en el mismo batch | Próximo cron | `appointments.ts:1294-1354`, `1438-1506` |
| Cancelar/reagendar vía IA Messenger | Igual, pero encolado **después** del batch, errores tragados | Próximo cron (+ respuesta inmediata del chat) | `deepseek.ts:281-332,598-616,655-697` |
| Crear/cancelar/reagendar desde admin | Confirmación + recordatorios 24 h/2 h, o aviso de cancelación/reagendado cancelando `pending` viejos, en el mismo batch | Despacho inmediato de lo vencido de la cita (`waitUntil`); recordatorios a su hora/cron | `planAdminNotificationJobs` + `fireDueNotifications` en `worker/routes/admin.ts` |
| Lista de espera | Plantilla `waitlist_available` existe, ningún job la usa | Nunca | `templates.ts:58-61`, `appointments.ts:1576-1630` |
| Sin `RESEND_API_KEY` / sin token Meta | Adaptador de prueba: log `demo`, job `failed` con `last_error='test_logged: … NO enviado'` | Terminal, sin reintento ni reencolado posterior | `resend.ts:34-44`, `notifications.ts:448-455` |
| Fallo de envío | Reintento a +5 y +30 min; 3 intentos totales | El backoff de 120 min es inalcanzable | `templates.ts:125-139`, `notifications.ts:463-485` |

## Lo que está bien (no tocar)

- **Honestidad `test_logged` en el núcleo**: nunca `sent` sin envío; log `status='demo'`,
  `provider='demo'`, job `failed` con detalle (`notifications.ts:11-16,448-455`). El CHECK del
  esquema no permite `test_logged` (`0001_init.sql:517,543`) y el mapeo está documentado.
- **Token manage fuera de DB**: solo hash SHA-256 en `appointments`; `jobStatements` sanea
  claves `manage*` del payload y hay tests (`appointments.ts:15-36,221-237,778-813`;
  `tests/booking.test.ts:490-518,848-886`). El enlace personal va solo en la respuesta 201
  (`public.ts:401-410`) y en el side-effect del chat, fuera del resultado que ve el modelo
  (`deepseek.ts:565-581,796-804`).
- **Claim atómico** `pending → processing` con guarda de estado; un solo proceso toma el job
  (`notifications.ts:380-390`). Limpieza de claims atorados >30 min (`345-351`).
- **Idempotencia Resend**: se pasa `Idempotency-Key` = clave del job, estable entre reintentos
  (`notifications.ts:411-416`, `resend.ts:53-55`). UNIQUE en `idempotency_key`
  (`0001_init.sql:521`) y generación por operación que evita el falso 409 al reagendar A→B→A
  (`appointments.ts:239-253`).
- **Messenger**: ventana 24 h respetada, sin `MESSAGE_TAG` inventados, sin PSID no se inventa
  destinatario (`messenger.ts:108-118`, `notifications.ts:417-425`).
- Plantillas por tenant+canal con fallback a defaults en español, sin datos clínicos
  (`notifications.ts:218-235`, `templates.ts:41-62`).
- Verificación de esta corrida (~14:50, histórica): `vitest run tests/integrations.test.ts tests/booking.test.ts`
  → 79 tests en verde. En aquella corrida **no existía ningún test de `processNotificationJobs` ni de
  `enqueueNotification`**; después se agregaron suites `tests/qa-*.test.ts` que sí los cubren,
  así que esa afirmación ya no es vigente (cifra final: la del árbol congelado).

---

## Hallazgos

### P0 — bloquean prometer avisos a pacientes reales

**N-01. ✅ Cerrado — El panel admin sí encola y despacha.** Crear encola confirmación + 24 h/2 h; cancelar/reagendar cancela los `pending` viejos y encola el aviso y, si aplica, recordatorios nuevos, en el mismo batch que la cita (`planAdminNotificationJobs`), y `fireDueNotifications` despacha lo vencido de esa cita vía `waitUntil` sin esperar al cron de 15 min. Sin credenciales el resultado honesto es `test_logged`, no un envío. El texto siguiente es el hallazgo original ya corregido:
`POST /appointments` (`admin.ts:368-442`), `PATCH /appointments/:id` con reagendado o cambio
de estado (`444-508`) y `POST /appointments/:id/cancel` (`510-524`) no insertan jobs ni
cancelan los `pending`. Consecuencias: cita creada por recepción = sin confirmación ni
recordatorios; cancelada por recepción = la paciente nunca recibe el aviso de cancelación
(el cron solo suprime los pendientes, `notifications.ts:336-344`); reagendada por recepción =
los recordatorios viejos siguen programados a la hora vieja pero `buildVars` lee el
`starts_at` **nuevo** de la cita (`notifications.ts:165-192`), así que llegan a destiempo con
la fecha nueva, y no se crean los recordatorios del horario nuevo ni el aviso de cambio.
Corrección exacta: extraer la planificación de jobs de `appointments.ts` a un helper compartido
y usarlo en las tres rutas admin dentro del mismo batch (crear: confirmación+24 h+2 h según
`notify_channel`; cancelar: cancelar `pending` + `appointment_cancelled`; reagendar: cancelar
`pending` + `appointment_rescheduled` + nuevos recordatorios), con la misma guarda de estado.

**N-02. Recordatorios Messenger de reservas vía IA nunca salen; y la confirmación llega doble.**
Al reservar por IA, el paciente aún no tiene PSID: el job queda con `recipient=''` y
`payload.messengerPsidPending=true` (`appointments.ts:787-812`). Después `deepseek.ts:545-552`
corrige `recipient` al PSID pero **no limpia el flag del payload**, y el procesador revisa el
flag primero (`notifications.ts:417`): `skipped_window` terminal. Resultado: confirmación y
recordatorios por cron jamás se envían para esas citas; solo queda la respuesta inmediata del
chat. Además esa respuesta inmediata ya confirma (con enlace manage) y el job
`appointment_confirmation` de Messenger —si saliera— duplicaría la confirmación; lo mismo con
cancelar/reagendar vía IA (respuesta del chat + job `appointment_cancelled/rescheduled` al
mismo PSID, `deepseek.ts:614,695`). Corrección exacta: al vincular PSID, actualizar también
`payload_json` quitando `messengerPsidPending` (o que el procesador ignore el flag si
`recipient` ya es un PSID válido); y decidir una sola vía de confirmación inmediata en IA
(suprimir el job de confirmación Messenger cuando el chat ya confirmó, o no confirmar en el
chat y dejarlo al job — recomendado lo primero, conservando recordatorios).

**N-03. Reagendar vía IA A→B→A pierde los recordatorios en silencio.**
`enqueueAppointmentNotices` usa `notificationDedupeKey` **sin tenant y sin generación**
(`deepseek.ts:325-330`), a diferencia de booking (`appointments.ts:247-253`). Al volver al
horario original, las claves de recordatorio chocan con los jobs cancelados de la primera
vuelta y `INSERT OR IGNORE` los descarta; el `created:false` se ignora y todo el encolado va
con `.catch(() => undefined)` (`deepseek.ts:305-332`), fuera del batch: si el encolado falla,
la tool igual responde `rescheduled/cancelled: true`. Corrección exacta: misma clave con
generación por operación que booking (o reutilizar `jobStatements`), encolar dentro del batch
o propagar el error, y nunca tragar `created:false` sin registrar.

**N-04. Resend "configurado" con solo la key = remitente de prueba y enlaces rotos.**
`isResendConfigured` y el panel solo miran `RESEND_API_KEY` (`resend.ts:7-9`,
`admin.ts:967-971`). Con key pero sin `RESEND_FROM_EMAIL`, envía desde
`PANDITO MEDICAL AI <onboarding@resend.dev>` (`resend.ts:45-46`): remitente de prueba de
Resend, no apto para pacientes (entrega restringida/no confiable, sin identidad del
consultorio, respuestas a un buzón ajeno). El aviso de que se usó el remitente de prueba va en
`result.detail`, pero `writeLog` descarta el detalle cuando `status='sent'`
(`notifications.ts:262`): en la bitácora queda un `sent` limpio, sin rastro. Para colmo,
`RESEND_FROM_EMAIL` y `APP_BASE_URL` **no están** en la tabla de secretos ni en el ejemplo de
`docs/INTEGRATIONS-SETUP.md:41-75`, el paso 3 de Resend dice "define el remitente en los
ajustes del tenant/plantillas" (`:145`) — ese ajuste no existe — y `wrangler.jsonc:10-15` no
trae ninguna de las dos vars. Sin `APP_BASE_URL`, `{{manage_url}}`/`{{booking_url}}` salen
relativos (`/?reservar=1&tenant=demo`, `types.ts:86-95`, `notifications.ts:206-210`):
inclicables en correo/Messenger, y el enlace manage del chat IA también
(`deepseek.ts:570`). Corrección exacta: `isResendConfigured = key && RESEND_FROM_EMAIL válido
&& dominio != resend.dev` (en no-demo); con key sin remitente verificado → `test_logged`/
`not_configured` honesto, nunca enviar desde onboarding a pacientes; panel muestra las tres
piezas por separado (key, remitente/dominio verificado, `APP_BASE_URL` https); documentar
ambas vars (no son secretos: van en `wrangler.jsonc` vars) y corregir el paso 3 de la guía.
Bloqueo de negocio ya conocido: falta dominio y correo oficial del consultorio; sin eso no
activar la key sola.

**N-05. `{{manage_url}}` no gestiona la cita, pero el texto dice que sí.**
Como el token no se persiste (correcto), el procesador sustituye `manage_url` por la URL
genérica de reserva (`notifications.ts:208-209`) y las plantillas dicen "Gestiona tu cita
aquí" / "Si necesitas reagendar" (`templates.ts:44,48,56`; seed `seed-demo.sql:250,255,273`).
La paciente que haga clic no puede cancelar/reagendar: cae en el modal de reserva y puede
terminar duplicando cita. Solo el comprobante web trae el enlace real
(`BookingFlow.tsx:120-143`), y si lo pierde, ningún correo se lo devuelve. Corrección exacta,
elegir una: (a) corto plazo honesto — renombrar la variable a `{{booking_url}}` en
confirmación/recordatorios y cambiar el copy a "guarda el enlace seguro de tu comprobante;
con tu folio {{code}} el consultorio te ayuda"; o (b) enlace manage acuñado al enviar sin
persistir token en claro: token firmado HMAC (appointmentId + expiración + versión) verificado
en la ruta manage, o token cifrado AES-GCM en columna aparte (ya sugerido en
`appointments.ts:34-36`). Hasta (b), no prometer gestión desde el correo.

**N-06. Defensa en profundidad del payload: el procesador sí honra un token en payload.**
Booking sanea, pero `enqueueNotification` persiste el payload tal cual
(`notifications.ts:50-81`) y `buildVars` usa `payload.manage_url`/`managePath`/`booking_url`
verbatim (`206-210`). Cualquier caller futuro (o fila insertada a mano) reintroduce el token en
claro en `notification_jobs.payload_json` o un enlace phishing en un correo "del consultorio".
Corrección exacta: sanear en `enqueueNotification` con la misma lista de
`sanitizeNotificationPayload` y en `buildVars` ignorar toda clave `manage*`/`booking_url` del
payload (allowlist de variables); test de regresión con payload envenenado procesado por cron.

### P1 — degradan o engañan en operación real

**N-07. "Confirmación inmediata" = hasta 15 min después, y puede starvar.**
La confirmación se programa a `now` pero solo la procesa el cron `*/15`
(`appointments.ts:178-184`, `wrangler.jsonc:21-25`); nadie dispara el procesador tras crear/
cancelar/reagendar. Encima el lote es `LIMIT 50` secuencial sin prioridad
(`notifications.ts:359-380`): tras una caída o con backlog, confirmaciones y cancelaciones
esperan detrás de recordatorios viejos, y un recordatorio de 2 h puede salir tarde o ya
empezada la cita. Corrección exacta: tras el commit de crear/cancelar/reagendar,
`ctx.waitUntil(processDueJobs(env, { appointmentId }))` (despacho inmediato acotado) y el cron
queda como red de seguridad; o cron `*/5`. Ordenar por prioridad (cancelación/confirmación >
recordatorio 2 h > 24 h) y drenar en bucle con tope de tiempo, no un solo lote de 50.

**N-08. Automatizaciones y plantillas del panel son placebo / desalineadas.**
Nada lee el setting `automations`: `planNotificationJobs` ignora toggles y canales del panel
(`admin.ts:1018-1061` vs `appointments.ts:169-209`). Sin setting guardado, la UI muestra todo
apagado (`normalizeAutomations`, `admin.ts:1032-1040`) mientras el sistema envía todo; los
defaults declaran recordatorio 2 h apagado y lista de espera activa (`1019-1023`), justo al
revés de la realidad. Plantillas: los defaults del admin usan claves `confirmation/reminder/
cancellation` y variables `{{nombre}} {{servicio}} {{fecha}} {{hora}} {{codigo}}`
(`admin.ts:1063-1067`) que el procesador no conoce (espera `appointment_confirmation` etc. y
`{{patient_name}}…`); para un tenant sin filas seed, el panel muestra esas plantillas falsas,
"guardar" inserta claves que nunca se usan y el toast dice que se guardó (`admin.ts:1068-1106`,
`System.tsx:200-235`). El seed además no trae `appointment_cancelled` para Messenger
(`seed-demo.sql:243-278`, cae al default sin "(Mensaje demo)") y el asunto del recordatorio
dice "tu cita es mañana" (`:254`) también para el job de 2 h. `PUT /templates` no desactiva
las que se quitan de la lista y fuerza `is_active=1`; y si una plantilla se desactiva en DB,
`loadTemplate` cae al default en vez de no enviar (`notifications.ts:218-235`): apagar una
plantilla es imposible. Corrección exacta: una sola fuente de verdad — claves/variables del
procesador en admin y seed (incl. `appointment_cancelled` Messenger y asuntos distintos 24 h
vs 2 h, p. ej. claves `appointment_reminder_24h/_2h` o variable `{{reminder_label}}` desde
`payload.kind`); el procesador respeta `automations` o se retira la UI; `is_active=0` =
no enviar (log `skipped`), sin fallback silencioso.

**N-09. No se revalida el estado de la cita al enviar: avisos obsoletos o falsos.**
El procesador solo suprime pendientes de citas canceladas (`notifications.ts:336-344`, y ni
eso si `template_key IS NULL`, porque `NULL != 'appointment_cancelled'` es NULL). No revisa
`status`/`starts_at` tras el claim: si la cita se cancela/reagenda mientras el job está en
`processing`, el aviso viejo igual sale; `finishJob` actualiza por `id` sin guarda
`status='processing'` (`270-292`), así que un proceso tardío puede pisar el estado que dejó
otro (p. ej. `sent → cancelled` vía dedupe en memoria, `372-378`). Recordatorios de citas
`completed/no_show`, confirmación reintentada después de que la cita ya empezó, y aviso
"tu cita fue cancelada" si admin la reactivó, todos salen igual. Corrección exacta: antes de
enviar, releer la cita y aplicar regla por `kind` (confirmación/recordatorio: cita activa y
`starts_at` futuro y coincidente con el programado; cancelación: sigue cancelada);
`finishJob … WHERE id=? AND status='processing' AND locked_at=?`.

**N-10. Messenger: recordatorios casi siempre `skipped_window`, sin fallback ni reencolado.**
El recordatorio 24 h/2 h exige un mensaje entrante en las últimas 24 h
(`messenger.ts:108-118`, `notifications.ts:427-433`): para una cita reservada días antes por
web, eso casi nunca se cumple, y el job muere terminal (`456-462`) aunque la paciente tenga
correo en ficha. Si reservó por web con canal Messenger sin PSID, el job guarda su **teléfono**
como `recipient` con flag pendiente (`appointments.ts:787-812`) y nada lo actualiza cuando
después escribe a la página (el webhook no toca jobs pendientes). La UI solo dice "Messenger
solo se vincula si primero escribes a la página" (`BookingFlow.tsx:239`), sin explicar que la
ventana vence a las 24 h. Corrección exacta: al vincular PSID (webhook/IA) actualizar jobs
`pending` de ese paciente (recipient + limpiar flag); si Messenger queda fuera de ventana y
hay correo, fallback a email o al menos alerta en panel; copy honesto en la reserva
("recordatorios por Messenger solo si nos escribiste en las últimas 24 h; el correo es la vía
segura" — ya se insinúa, hacerlo explícito) y no ofrecer Messenger como único canal sin PSID
vinculado.

**N-11. Reintentos sin clasificación y backoff mal descrito.**
Todo `failed` se reintenta igual: correo inválido, dominio no verificado (403), 401 de key
mala — errores permanentes que queman los 3 intentos (`resend.ts:27-33,72-92`,
`notifications.ts:463-485`). Sin plantilla, en cambio, es terminal al primer intento
(`394-402`). El backoff real es +5/+30 min con 3 intentos totales; el de 120 min
(`templates.ts:126`) nunca se usa porque el tercer fallo ya es terminal, aunque el comentario
promete "5/30/120" (`notifications.ts:8`). `max_attempts` de DB mayor a 3 se ignora por
`shouldRetry` fijo (`templates.ts:137-139`). No se lee `Retry-After` en 429 ni hay jitter.
Un error de DB en `finishJob` (sin catch en el bucle) aborta el resto del lote y deja el job
en `processing` 30 min. Corrección exacta: clasificar permanente (400/401/403/422, correo
inválido) vs transitorio (429/5xx/red) en `SendResult`; alinear comentario/backoff/intentos
(p. ej. 4 intentos 5/30/120 o documentar 3 con 5/30); respetar `job.max_attempts`; try/catch
por job para que uno malo no tumbe el lote.

**N-12. `test_logged` honesto en el job, pero la superficie dice otra cosa.**
El log `demo` lleva `sent_at = now` (`notifications.ts:263`) — y el seed también
(`seed-demo.sql:430-436`) — así que la API expone `sentAt` de algo no enviado. El job queda
`failed` indistinguible de un fallo real salvo por el texto de `last_error`; la UI lo pinta
rojo `failed` (`System.tsx:305`). Es terminal: cuando por fin se configure Resend, esas
confirmaciones **nunca** se reenvían. Y la documentación/UI dicen que quedan "encoladas/en
cola de prueba" (`INTEGRATIONS-SETUP.md:148-149`, `admin.ts:971`, `System.tsx:170`), cuando
en realidad están muertas. El adaptador de prueba además loguea correo destinatario + asunto
y PSID + extracto del texto en Workers Logs (`resend.ts:35-37`, `messenger.ts:120-122`): PII
en logs. Y `DEMO_MODE` no se consulta en `resend/notifications`: con key real en un despliegue
demo, saldrían correos reales con plantilla "(Mensaje demo)" a correos que alguien teclee.
Corrección exacta: `sent_at=NULL` salvo `sent`; migración que agregue `test_logged`/`skipped`
a los CHECK de jobs/logs (rebuild de tabla) o, mínimo, badge y filtro propios en UI;
corregir textos a "registrado, NO enviado, no se reenviará solo" + botón/acción de reencolar
al configurar; logs de consola sin PII (solo template_key/canal); en demo explícito, nunca
envío real aunque haya key.

### P2 — correctitud fina, entregabilidad y operación

**N-13. Dedupe con huecos conocidos.** La generación por operación permite duplicar un
recordatorio ya enviado si se reagenda A→B→A después de que el de A salió. `dedupeJobs` en
memoria es inalcanzable con UNIQUE salvo claves NULL, que pasan todas (`templates.ts:104-119`).
`INSERT OR IGNORE` en `enqueueNotification` también traga violaciones CHECK (canal inválido)
indistinguibles de un duplicado. En Messenger no hay idempotencia del proveedor: timeout de
red + reintento, o claim liberado a los 30 min con el proceso original aún vivo (lote de 50 ×
15 s de timeout puede acercarse), duplica el mensaje; en email la `Idempotency-Key` lo cubre
dentro de su ventana. Corrección: registrar antes de enviar un `provider_attempt` o aceptar y
documentar el riesgo en Messenger; distinguir duplicado de error en el encolado.

**N-14. Plantillas: variables faltantes se borran en silencio.** `renderTemplate` reporta
`missing` pero el procesador lo ignora (`notifications.ts:403-407`): una plantilla admin con
`{{nombre}}` manda "Hola , tu cita…". Cuerpo vacío en DB = correo vacío enviado; asunto con
saltos de línea vía nombre de paciente/servicio no se sanea. `payload.timezone` manda sobre la
zona del tenant (`150-160`) y la IA pone la zona del env, no la del tenant
(`deepseek.ts:318`); una zona inválida hace explotar `Intl` fuera de try en la ruta de payload
(`197-201`) y tumba el lote. Faltan variables útiles: dirección/teléfono de la clínica, precio,
duración — la confirmación no dice a dónde ir. Sin versión HTML, sin adjunto `.ics`, sin
`reply_to` retirado/no usado hasta autorización explícita de Pandito (no es pendiente pasarlo; correo de contacto nunca remitente ni `reply_to`), sin pie con identidad/privacidad.
Corrección: si falta variable requerida, no enviar y loguear `failed` con la lista; validar
plantillas al guardar (claves/variables conocidas, cuerpo no vacío); zona siempre del tenant
con fallback seguro; agregar `clinic_address/clinic_phone` a `buildVars`; **no** agregar `reply_to` sin autorización explícita de Pandito (y nunca el correo de contacto como remitente ni `reply_to`); HTML simple + `.ics` como mejora posterior.

**N-15. `sent` = aceptado por Resend, no entregado.** No hay webhook de Resend
(delivered/bounced/complained) ni lista de supresión: un correo que rebota se sigue intentando
en cada cita y el panel dice `sent`. El destinatario es foto del momento de reservar: si
recepción corrige el correo, los recordatorios pendientes van al viejo; y si la paciente
existente tenía otro correo, la confirmación va al de ficha, no al que tecleó (efecto de
REVIEW-3 #3, `appointments.ts:590-604`) sin avisarle. `recipient` y logs guardan correo/PSID/
teléfono sin retención definida. Corrección: webhook de Resend que actualice el log por
`provider_message_id` y marque supresión en bounce/complaint; etiqueta UI "Aceptado por
Resend" hasta tener delivered; refrescar destinatario desde la ficha al enviar (con la misma
regla de no sobrescribir identidad); política de retención de logs.

**N-16. Cron sin observabilidad ni alertas.** El `ProcessSummary` se descarta
(`worker/index.ts:19`, `cron.ts:19-27`): ni log del resumen ni métrica; si el procesador lanza,
también se salta el sync de Google que va después en el mismo cron. Jobs terminales `failed`
no alertan a nadie: la paciente cree que le llegará el comprobante ("ahí te llegará tu
comprobante", `BookingFlow.tsx:70`) y recepción solo se entera si entra a Registros.
Corrección: log estructurado del resumen por corrida, sync de Google independiente del éxito
de notificaciones, y aviso en panel (contador de fallos 24 h) como mínimo.

**N-17. Menores.** Asunto seed de recordatorio "es mañana" para 2 h (ver N-08); plantilla
`waitlist_available` y automatización de no-show sin implementación (ver N-08) — la lista de
espera promete "te avisamos" (`BookingFlow.tsx:112`) y nadie avisa al liberarse un lugar;
`buildVars` prefiere `patient_name` del payload sobre la ficha (nombre viejo si se corrigió);
tenant no encontrado cae a slug `demo` en los enlaces (`notifications.ts:149`); comparación
lexicográfica de `scheduled_at` asume ISO-Z siempre; remitente único global para todos los
tenants (sin sender por consultorio, relevante para el SaaS multiconsultorio).

---

## Correcciones exactas para el coordinador (foto histórica de ~14:50)

> Lista tal como se propuso en la revisión; varios puntos ya se
> implementaron después (p. ej. despacho inmediato y `automations`
> pre-batch en las 4 vías, guardas de demo con cero salidas salvo
> Turnstile `siteverify` si hay secret). No citarla como pendientes
> vigentes sin re-verificar contra el código del árbol congelado.

1. **Config honesta Resend/enlaces** (N-04): `isResendConfigured` exige key + remitente
   verificado no-`resend.dev`; documentar `RESEND_FROM_EMAIL` y `APP_BASE_URL` como vars en
   `wrangler.jsonc` + guía (corregir paso 3); panel con estado por pieza. Sin dominio/correo
   oficial del consultorio, seguir en `test_logged`.
2. ~~**Admin notifica** (N-01)~~ — **hecho**: admin encola confirmación/recordatorios y avisos en el mismo batch y despacha lo vencido vía `waitUntil`; no rehacer.
3. **IA Messenger** (N-02, N-03): limpiar `messengerPsidPending` al vincular PSID; una sola
   confirmación inmediata; claves con generación y encolado atómico/sin tragar errores.
4. **Manage link** (N-05, N-06): copy/variable honestos ya; token firmado al enviar como
   solución de fondo. Sanear payload en `enqueueNotification` + allowlist en `buildVars`.
5. **Inmediatez** (N-07): despacho tras commit con `waitUntil` acotado por cita; cron como
   respaldo; prioridad y drenado con tope.
6. **Revalidación al enviar + `finishJob` con guarda** (N-09).
7. **Panel real** (N-08): claves/variables unificadas, `automations` respetado o UI retirada,
   `is_active=0` no envía, seed completo (cancelled Messenger, asuntos 24 h/2 h), lista de
   espera implementada o promesa retirada de UI/copy.
8. **Ventana Messenger** (N-10): actualizar pendientes al vincular PSID; fallback a correo o
   alerta; copy explícito de la ventana de 24 h.
9. **Reintentos** (N-11): clasificación permanente/transitorio, backoff coherente,
   `max_attempts` respetado, try/catch por job.
10. **`test_logged` superficie** (N-12): `sent_at=NULL`, textos "no encolado", reencolado al
    configurar, logs sin PII, demo nunca envía real.
11. **Entregabilidad/operación** (N-14, N-15, N-16): variables requeridas (sin reintroducir `reply_to`: retirado hasta autorización explícita),
    dirección en confirmación, webhook Resend + supresión, resumen de cron logueado y
    contador de fallos en panel.

### Tests de aceptación mínimos (propuestos a ~14:50, cuando el procesador tenía cero tests; ya no es el caso)

- `processNotificationJobs` con D1 falso: confirmación email `test_logged` sin key (job no
  `sent`, log `demo` con `sent_at` NULL); con key sin remitente verificado → no envía desde
  onboarding; con key+remitente → `sent` con `Idempotency-Key` estable entre reintentos.
- Recordatorios 24 h/2 h: no salen si la cita se canceló/reagendó/completó o ya empezó;
  reagendar A→B→A vía IA y vía manage deja exactamente un juego de recordatorios vivos.
- Admin crear/cancelar/reagendar genera/cancela los mismos jobs que la vía pública.
- Reserva IA Messenger: tras vincular PSID, recordatorios salen (flag limpio) y no hay doble
  confirmación.
- Payload envenenado con `manage_url/managePath/booking_url` no persiste ni se usa; el correo
  no promete gestión si el enlace es genérico; sin `APP_BASE_URL` no sale enlace relativo
  como si fuera válido.
- Reintentos: 403/422 terminal sin reintento; 429/5xx reintenta con backoff documentado;
  un job que explota no aborta el lote; claim tardío no pisa estado ajeno.
- Plantillas: variable faltante o plantilla desactivada → no se envía y queda registrado;
  claves del panel = claves del procesador.
