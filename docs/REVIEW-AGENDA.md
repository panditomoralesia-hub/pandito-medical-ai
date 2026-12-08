# REVIEW-AGENDA — Estado de la agenda admin contra el código (cierre)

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
- **Agenda local probada por tests, no publicada:** esa prueba local no es
  despliegue ni URL en vivo. La disponibilidad mostrada es **demo/de
  ejemplo** hasta conectar el espejo de Google Calendar y verificarlo; no
  debe ofrecerse como disponibilidad real de la doctora antes de eso.
- **Resend sin clave ni dominio** verificado (modo prueba, sin envío
  real); **`reply_to` retirado** y no usado.
- **DeepSeek con saldo, sin clave** cargada e **IA apagada** por defecto;
  tener saldo no es estar conectado.
- **Foto sin publicar** (sin despliegue) y **consentimiento por
  registrar** antes de publicarla.
- **Chequeo $1,200 MXN permanente**, sin fecha de término ni escasez.

Fecha: 2026-12-07 (America/Mexico_City). Alcance de escritura de este agente
de cierre: solo `docs/REVIEW-AGENDA.md`, `docs/REVIEW-MANAGE.md` y
`docs/REVIEW-DOCS.md`; este documento es la parte de agenda. Auditoría de lectura sobre `src/App.tsx`,
`src/admin/AdminApp.tsx`, `src/admin/views/Agenda.tsx`, `src/admin/ui.tsx`,
`src/admin/views/SiteEditor.tsx`, `src/public/data.ts`, `src/lib/api.ts`,
`worker/routes/admin.ts`, `worker/index.ts`,
`worker/booking/appointments.ts` (`planNotificationJobs`),
`worker/integrations/{cron,google-calendar,notifications}.ts`,
`migrations/0001_init.sql` y `tests/qa-{agenda-admin,admin-notifications}.test.ts`.
Sin datos reales; todo demo/ficticio.

**Teléfono de contacto: 956 509 1964, solo visible.** Es el número público
autorizado de la Dra. Blanca Carranza (`CONFIRMED_PHONE` en
`src/public/data.ts:39`, espejado en `SiteEditor.tsx:44,318`): se muestra como
contacto directo con enlaces `tel:+529565091964` y `https://wa.me/529565091964`
(editable vía `settings.site.phone`/`settings.site.whatsapp`, con ese número
como fallback confirmado). **No es un canal de automatización**: no hay
WhatsApp Cloud API ni avisos/recordatorios por teléfono o WhatsApp, y un
teléfono jamás se usa como PSID. La automatización de avisos sigue por
**Messenger** (solo con PSID real vinculado, tras escribir primero a la
página) y correo (Resend) donde esté configurado; el selector de canal de la
agenda solo ofrece correo / Messenger / ambos.

**Estado común de cierre sincronizado (2026-12-07).** Agenda: **6 lugares**
lun–vie (16:40, 17:20, 18:00, 18:40, 19:20 y 20:00; chequeo de 40 min,
cierre 20:40), `external_busy_slots` **fail-closed** en sincronización,
disponibilidad pública/manage, lectura admin de agenda y `checkBlocked`
admin, con **bandera de truncado propia** (`externalBusyTruncated`, lectura
`LIMIT 501` recortada a 500) y al reagendar —público/manage **y admin**— se
**resta el intervalo del espejo propio**. Manage: en DB solo vive el **hash
SHA-256** del token, con **expiración derivada** (fin de la cita + 7 días)
y los logs van **sin PII ni token**.
Tenant: el aislamiento hoy lo garantiza la **app** (filtros/validación por
`tenant_id`); las **FK compuestas `(tenant_id, id)` siguen pendientes en una
migración `0003` todavía no creada** (en `migrations/` solo están `0001`,
`0002` y `seed-demo.sql`). En el cierre entraron **mark-read** de
conversaciones y **validaciones de settings** en servidor, pendientes de
verificación en la puerta final sobre árbol congelado. **DeepSeek: cuenta ya
con saldo, pero sin `DEEPSEEK_API_KEY` cargada; sigue en prueba/apagado
hasta cargarla por flujo seguro. Resend: cuenta abierta, sin
`RESEND_API_KEY` cargada ni dominio verificado, y `reply_to` retirado/no
usado; sigue en prueba.** Mensajería automatizada: **solo Messenger** (+
correo Resend en prueba), sin WhatsApp Cloud API. Google Calendar: espejo
opcional **no conectado**, y si se conecta la v1 usa solo el calendario
`primary` fijo de la cuenta conectada, sin selector. Foto de la doctora con
**tombstone** (quitarla no la resucita) y demo con **`noindex,nofollow` en
código**, sin publicar. La puerta **smoke 15/15 está pendiente** (el 14/14
histórico no la sustituye), el manifiesto GitHub va en **137 archivos [histórico, no vigente], a
recontar al congelar**, y hoy **sin repo, sin deploy y sin URL**
verificados.

Este documento **reemplaza el veredicto anterior** (A-01…A-06): la mayor parte
de aquellos hallazgos ya está implementada y probada. Abajo queda el estado
real pieza por pieza y, separados, los huecos que siguen abiertos. Las líneas
citadas son las del código al momento de esta revisión y pueden correrse.

## Veredicto de cierre

- **Cerrado**: FullCalendar con carga diferida, los 8 estados con matriz de
  transiciones en servidor y UI, notificaciones admin en el mismo batch que la
  mutación con despacho inmediato (sin esperar al cron), hook de espejo Google
  en crear/reagendar/cancelar/cerrar/reactivar, panel de lista de espera con
  salida manual, bloqueos con alcance doctora/clínica/tenant y detalle
  editable, lectura de agenda robusta (400 en rango/estado inválidos,
  traslape con el rango, bandera `truncated`), **external busy visible**
  (`GET /api/admin/appointments` ya devuelve `externalBusySlots` del rango y
  la UI lo pinta «Ocupado en Google»), **external busy fail-closed** en
  sync/disponibilidad/lectura admin/`checkBlocked` admin, con **truncado
  propio** (`externalBusyTruncated`) y **resta del intervalo del espejo
  propio** al reagendar por disponibilidad pública/manage y por admin, y
  **guarda optimista
  `updatedAt`** en
  servidor (PATCH y cancelar: valor viejo = 409 `appointment_changed` sin
  pisar; ver residuos abajo).
- **Huecos honestos que quedan** (detalle al final):
  1. **Selector de canal y consentimiento incompletos**: hay selector al crear
     (correo/Messenger/ambos), pero no hay opción «sin aviso», no hay selector
     al reagendar/cancelar y la UI **no captura consentimiento**; el servidor
     solo frena los avisos si hay negativa explícita o consentimiento
     revocado, y la ausencia de registro no bloquea.
  2. Bloqueos y waitlist son **manuales a propósito**: bloquear no cancela ni
     avisa a las citas afectadas, quitar un bloqueo o cancelar una cita no
     avisa a la lista de espera, y la automatización declarada
     `waitlist_notify` no tiene emisor (hoy va apagada y descrita como manual
     por defecto, ya no promete un aviso que no sale).
  3. **Residuos de `externalBusy`/`updatedAt`**: el busy solo se devuelve si
     el GET trae `from`+`to` (la UI siempre los manda) y el banner de
     truncado de la UI dice «más de 500 citas» aunque el recorte sea del
     busy/bloqueos; lo demás de `externalBusy` cerró (fail-closed en
     lectura y `checkBlocked`, truncado propio, resta del espejo propio
     también en admin). La guarda `updatedAt` es
     opcional (sin el campo no hay guarda), el botón «Cancelar cita» de la UI
     todavía no lo manda al endpoint de cancelar, ante el 409 la UI solo
     muestra el toast sin recargar la agenda, y sin columna `version` queda
     una ventana de carrera entre la lectura y el batch (slots/jobs del batch
     podrían aplicarse aunque el UPDATE no toque la cita).

## FullCalendar lazy

- Doble carga diferida: `AdminApp` es `lazy()` en `src/App.tsx:17` y `Agenda`
  es `lazy()` en `src/admin/AdminApp.tsx:14`, renderizada bajo `Suspense`
  (`AdminApp.tsx:267-277`). La vista pública y el login no descargan
  FullCalendar; `vite.config.ts` además lo separa en su propio chunk
  `fullcalendar`.
- La vista (`Agenda.tsx:2-8,878-903` aprox.): plugins dayGrid/timeGrid/list/
  interaction, locale `es`, zona `America/Mexico_City`, vistas
  día/semana/mes/lista, `dayMaxEvents=8`, canceladas/no-show con opacidad y
  etiqueta de estado.
- La franja visible ya no está hardcodeada como fuente: sale de
  `GET /api/admin/business-hours` (Horarios manda) y de ahí se derivan
  `slotMinTime/slotMaxTime`, `businessHours` y los chips de lugares. Solo si
  esa lectura falla o aún no llega se usa la referencia lun–vie 16:40–20:40 y
  la UI lo dice explícitamente (banner de referencia, no promesa). Con la
  ventana lun–vie 16:40–20:40 y chequeo de 40 min son exactamente **6
  lugares**: 16:40, 17:20, 18:00, 18:40, 19:20 y 20:00 (el último termina
  20:40); no se inventa un inicio intermedio si uno está ocupado.
- Chips de lugares por día con ocupación visible (citas activas + bloqueos +
  external busy, que la API ya manda en el rango); es sugerencia, el
  servidor revalida al guardar. Seleccionar en vista mes ya no deja 00:00:
  cae en el primer lugar libre del día o en el primer lugar de la rejilla.

## Los 8 estados

Mismos 8 en DB, servidor, API y UI: `pending, reserved, confirmed, waiting,
in_consultation, completed, cancelled, no_show`
(`migrations/0001_init.sql:321`, `worker/routes/admin.ts:56`,
`src/lib/api.ts:317-320` con etiquetas en español, colores ≥4.5:1 y leyenda
en `src/admin/ui.tsx`). Activos = `pending/reserved/confirmed/waiting/
in_consultation` (`admin.ts:57`): ocupan slots atómicos; los tres terminales
(`completed/cancelled/no_show`) los liberan.

- Al crear desde el panel solo entran `pending/reserved/confirmed` (default
  `confirmed`; la UI ni ofrece selector de estado inicial) y `completed` solo
  como registro walk-in con inicio pasado. `waiting/in_consultation/
  cancelled/no_show` no se crean (`admin.ts:657-680` aprox.).
- Filtro por estado en la agenda y validación en servidor: `status` inválido
  en el GET es 400, no «devuelve todo».

## Matriz de transiciones

En servidor (`admin.ts:841-855` aprox.) y espejada en UI
(`Agenda.tsx:92-110`): la UI solo ofrece el estado actual + destinos válidos,
y la reapertura solo a `clinic_admin/superadmin`. Mismo estado = idempotente
(guardar notas sin cambiar estado). Transición inválida = 409
`invalid_transition` sin tocar la cita.

| Desde | Hacia |
|---|---|
| `pending` | `confirmed`, `cancelled` |
| `reserved` | `confirmed`, `waiting`, `cancelled`, `no_show` |
| `confirmed` | `waiting`, `completed`, `cancelled`, `no_show` |
| `waiting` | `in_consultation`, `completed`, `cancelled`, `no_show` |
| `in_consultation` | `completed` |
| `completed` / `no_show` / `cancelled` | terminales; reapertura solo a `confirmed`, solo `clinic_admin/superadmin`, con inicio futuro y revalidación de traslape/bloqueo |

Notas honestas de la matriz:

- Desviación documentada en código: `confirmed/waiting → completed` directo,
  sin pasar por `in_consultation` (cierre desde confirmada).
- `in_consultation` no se puede cancelar. El endpoint de cancelar tiene su
  propia guarda: ya cancelada = 409 `already_cancelled`; fuera de
  `pending/reserved/confirmed/waiting` = 422 `not_cancellable`
  (`admin.ts:1005-1012` aprox.). La UI oculta «Cancelar cita» fuera de los
  cancelables.
- Sellos escritos: `confirmed_at` al confirmar (incluido crear confirmada),
  `cancelled_at` + `cancellation_reason` al cancelar, `completed_at` al
  completar; al reabrir se limpian los tres (`admin.ts:857-868` aprox.).
- Historial también en reagendado sin cambio de estado
  (`Reagendada en panel: X -> Y`), como en el motor público.
- Si el destino es no-activo no se valida traslape/bloqueo del horario nuevo:
  cancelar/cerrar no rebota por el horario. Y ya no se ignora en silencio:
  cambiar la hora de una cita terminal sin reabrirla es 422
  `terminal_time_locked`, y cerrar/cancelar una activa con hora distinta
  reporta `ignoredFields: ['startAt']` en la respuesta (la cita se cierra en
  su horario original).

## Notificaciones y despacho inmediato

Ya no es «cero jobs»: crear/reagendar/cancelar/cerrar/reactivar desde el panel
programa o cancela `notification_jobs` **en el mismo batch D1** que la mutación
de la cita (`planAdminNotificationJobs` + `cancelPendingJobsStmt`,
`admin.ts:431-505` aprox.), reutilizando `planNotificationJobs` del motor
(confirmación inmediata + recordatorios 24 h/2 h, vencidos omitidos;
`worker/booking/appointments.ts:169-209`) e idempotency key con generación por
operación (reagendar A→B→A no choca con jobs cancelados). Payload por
allowlist, sin token ni enlace `/manage`.

| Operación admin | Jobs |
|---|---|
| Crear activa | Confirmación + 24 h + 2 h por canal |
| `pending/reserved → confirmed` sin reagendar | Solo confirmación, y solo si no existe ya una `pending/processing/sent` (no duplica recordatorios) |
| Reagendar activa | Cancela pendientes viejos + aviso `appointment_rescheduled` + recordatorios nuevos con el horario nuevo |
| Cancelar (endpoint o PATCH) | Cancela pendientes + `appointment_cancelled` inmediato |
| PATCH a `completed/no_show` | Cancela pendientes (sin aviso nuevo): no llegan recordatorios de cita cerrada |
| Reactivar/reabrir | Cancela pendientes + confirmación + recordatorios como creación |

- **Despacho inmediato**: tras el commit, si se programó al menos un job,
  `fireDueNotifications` dispara `processDueNotificationJobs(env,
  {appointmentId})` vía `waitUntil`, sin bloquear la respuesta
  (`admin.ts:537-551` aprox.; `worker/integrations/cron.ts:51-58`). El cron de
  15 min queda como red de seguridad. La cabecera de `cron.ts` quedó vieja al
  decir «hasta que las rutas lo llamen»: la ruta admin ya lo llama.
- Destinatario honesto en servidor: correo solo con formato válido; Messenger
  solo con PSID real vinculado (un teléfono jamás se usa como PSID y
  solo-teléfono no deriva a Messenger). Sin canal usable no hay job, sin
  error. Respeta settings `automations` (confirmación/recordatorios apagados
  o acotados por canal); cancelación/reagendado solo los frena
  consentimiento/canal.
- Sin credenciales de Resend/Messenger el procesador deja el job como
  `test_logged` (registrado, **no enviado**). Estado real de cuentas:
  **Resend tiene cuenta abierta, pero sin `RESEND_API_KEY` cargada ni
  dominio verificado, y `reply_to` está retirado/no se usa** (ningún correo
  lo lleva; el cliente lo rechaza fail-closed hasta autorización explícita;
  modo prueba, no envía correo real); **DeepSeek ya
  tiene cuenta con saldo, pero sin `DEEPSEEK_API_KEY` cargada**, así que la
  IA sigue en prueba/apagada hasta cargarla por flujo seguro (nunca por
  chat). Tener cuenta/saldo no significa adaptador conectado. La respuesta
  solo reporta
  `notificationsScheduled`, nunca «entregado». La UI, eso sí, ignora ese
  conteo: el toast dice «Cita creada» igual si se programaron 0 avisos (ver
  hueco 1).

## Hook de Google Calendar

- **Google no está conectado hoy**: espejo opcional desconectado, la
  plataforma/D1 es la fuente de verdad, y si se conecta la v1 usa solo el
  calendario **`primary` fijo** de la cuenta conectada (sin selector ni
  listado; verificar en vivo que la agenda real vive en ese `primary` antes
  de ofrecer disponibilidad real).
- Las rutas de conexión están montadas: `app.route('/api/admin/google',
  googleRouter)` **antes** de `adminRouter` (`worker/index.ts:99-100`).
- Las mutaciones admin espejan con `fireGoogleSync` no bloqueante (import
  dinámico de `syncAppointment`, `waitUntil`; un fallo de Google jamás
  revierte la cita local y sin conexión devuelve `not_configured`):
  crear activa → `create`; reagendar o cambiar servicio/clínica → `update`;
  reactivar o cambiar doctora → `upsert`; cancelar o cerrar
  (`completed/no_show`) con inicio futuro → `delete` + refresco de
  `external_busy_slots` de la doctora, para que el evento fantasma no siga
  bloqueando el lugar.
- Cambio de doctora: el `delete` del calendario anterior va **antes** del
  UPDATE (esperado, best-effort) porque `syncAppointment` resuelve el
  calendario desde la fila actual; si el batch local falla, se restaura el
  espejo con `upsert`.
- Lo que **no** se espeja: los bloqueos `blocked_slots` (Google→plataforma sí
  vía busy; plataforma→Google no). La UI no lo promete; si se quiere simetría
  hay que crear el evento espejo del bloqueo y documentarlo.

## Lista de espera (waitlist)

- Panel propio bajo la agenda (`WaitlistPanel`, `Agenda.tsx:138-380` aprox.):
  cola activa por defecto (`waiting+contacted`), filtros por estado, conteos
  del tenant, contacto y canal preferido visibles, acciones según estado.
- API con roles operativos (`clinic_admin`, `doctor`, `receptionist`;
  superadmin pasa): `GET/PATCH /api/admin/waitlist` (`admin.ts:1056-1165`
  aprox.). Estados `waiting/contacted/booked/cancelled/expired`; `converted`
  se acepta como alias y se persiste `booked` (terminal); `expired` no es
  destino por PATCH; `cancelled/expired` pueden reabrirse a `waiting`.
  Transiciones inválidas = 409 y el UPDATE lleva guarda por estado anterior.
  Los ids enlazados de otro tenant no se filtran ni se resuelven a nombre.
- **Salida manual, dicho en la UI**: marcar contactada/convertida/cancelada
  no envía avisos automáticos ni crea la cita; recepción contacta a la
  persona por el canal que dejó y agenda aparte. Cancelar una cita o quitar
  un bloqueo **no** avisa a la waitlist, y la automatización declarada
  `waitlist_notify` no tiene emisor; hoy su default es apagada y descrita
  como manual («al liberarse un horario no se envía aviso automático»,
  `admin.ts:1881-1891` aprox.), así que ya no promete un aviso que no sale.
  Implementar el emisor sigue pendiente si se quiere automatizar.

## Bloqueos

- Selector de alcance en el modal: solo una doctora (default), toda una
  clínica o todo el consultorio, y el alcance se pinta en el evento y en el
  detalle (`Agenda.tsx:474-482,970-1026` aprox.). Clic en un bloqueo abre
  detalle con «Quitar bloqueo» (antes mandaba a Horarios).
- Roles: crear/quitar exige `clinic_admin|doctor` (superadmin pasa) en
  servidor (`admin.ts:1377,1408` aprox.); la UI lee el rol de la sesión,
  oculta «Bloquear» a recepción y lo explica. Validación fin>inicio y rango
  ≤366 días en UI; servidor valida fin>inicio.
- Conflictos: la UI cuenta las citas activas **visibles** en rango+alcance y
  pide confirmación («el bloqueo no las cancela ni les avisa por sí solo»);
  el servidor crea el bloqueo igual y devuelve `conflictingAppointments` +
  `detail`, ya contando solo el alcance del bloqueo (doctora/clínica/tenant,
  `admin.ts:1469-1483` aprox.). Borde que queda: no hay `force` obligatorio
  ni aviso a las afectadas — quien bloquea debe reagendar/cancelar esas
  citas a mano, y eso sí dispara sus avisos por la vía normal.
- Un bloqueo (de doctora, clínica o tenant según alcance) y un ocupado
  externo de Google bloquean crear/reagendar admin con 409 `blocked`
  (`checkBlocked`, `admin.ts:245-263` aprox.), igual que en disponibilidad
  pública.

## External busy: bloquea y ya se ve (cerrado, con residuos)

- Servidor-bloqueo: `external_busy_slots` (importado de Google por cron/sync)
  entra en `checkBlocked` para crear/reagendar admin y en la disponibilidad
  pública; tras un `delete` del espejo se refresca para no dejar fantasma.
- Servidor-lectura **ya implementada y fail-closed**: con `from`+`to`,
  `GET /api/admin/appointments` consulta `external_busy_slots` del tenant en
  traslape con el rango (`starts_at < to AND ends_at > from`, `LIMIT 501`
  recortado a 500) y responde `{appointments, items, blockedSlots,
  externalBusySlots, externalBusy, truncated, appointmentsTruncated,
  blockedSlotsTruncated, externalBusyTruncated,
  externalBusySlotsTruncated}` (`externalBusy` es alias del mismo arreglo;
  `truncated` = alguna lista del rango se recortó y las banderas por lista
  dicen cuál, así exactamente 500 filas ya no se reporta como truncado).
  Sin catch que devuelva vacío: si `blocked_slots`/`external_busy_slots`
  truena, el error propaga (500 saneado) en vez de pintar la agenda como
  libre. Solo `id, doctorId, startsAt, endsAt` (+ alias `startAt/endAt`)
  camelCase: nunca `external_id`, títulos ni datos del evento de Google.
- UI: `Agenda.tsx` lee `data.externalBusySlots ?? data.externalBusy`
  (`Agenda.tsx:508-515`), pinta eventos morados «Ocupado en Google» no
  editables, los suma a chips de ocupado, a `isOccupied` y a la leyenda. La
  UI siempre manda `from/to` del rango visible, así que en la práctica el
  lugar ocupado solo en Google ya se ve ocupado y el 409 `blocked` al guardar
  tiene explicación visual.
- **Fail-closed donde manda la reserva y también en admin:** `syncBusySlots`
  (`worker/integrations/google-calendar.ts`) no toca los bloqueos previos si
  freeBusy responde error por calendario, intervalo inválido, error de red o
  fallo al guardar; `getAvailability`
  (`worker/booking/availability.ts`) propaga cualquier error de D1 al leer
  `external_busy_slots` —solo tolera «no such table» sin migrar— para no
  abrir horarios sobre la agenda real de la doctora; y el `checkBlocked`
  admin (crear/reagendar desde panel) ya no traga el error: sin
  `.catch(() => null)`, si la consulta truena el error propaga (500 saneado
  sin crear/mover la cita) y un intervalo externo ilegible bloquea.
- **Espejo propio: se resta el intervalo, no se descarta la fila.** Al
  reagendar por disponibilidad pública/manage (`excludeAppointmentId`) **y
  por admin** (`checkBlocked` con la misma regla), si
  la cita tiene `google_event_id`, `getAvailability` resta su intervalo
  actual de cada ocupado externo de la misma doctora: espejo 17:20–18:00
  fusionado con ocupado real 17:50–18:30 llega como 17:20–18:30 y al restar
  queda 18:00–18:30, así el lugar actual se libera y lo ajeno sigue
  bloqueando. Sin `google_event_id` no se resta nada (ese ocupado se trata
  como ajeno, fail-closed), y si la lectura de la cita propia falla tampoco
  se resta. Limitación conocida: un ocupado ajeno totalmente dentro del
  intervalo propio quedaría escondido, porque freeBusy es opaco.
- Residuos honestos: sin `from`+`to` el GET devuelve `externalBusySlots: []`
  (igual que `blockedSlots`), y el banner de truncado de la UI dice «más de
  500 citas» aunque el recorte venga del busy o de los bloqueos (la bandera
  llega bien; el texto no distingue la lista). Cerrado lo demás: truncado
  propio del busy, lectura admin fail-closed y `checkBlocked` admin
  fail-closed con resta del espejo propio, como la disponibilidad pública.

## Huecos honestos: selector de canal y consentimiento (y residuos de la guarda)

### Selector de canal (parcial)

- Sí hay selector al crear: «Avisar a la paciente por» correo / Messenger /
  correo y Messenger, default correo, con texto honesto (Messenger solo si ya
  escribió antes; sin vínculo, avisar por teléfono; sin Resend/Messenger
  configurados el aviso queda en cola de prueba) (`Agenda.tsx:925-930`
  aprox.). La UI valida correo presente para correo/ambos y formato básico.
- No hay opción **«sin aviso»**: `validNotifyChannel` solo acepta
  `email|messenger|both` (`admin.ts:342-343` aprox.) y cualquier otro valor
  cae al canal preferido de la paciente o a `email`. Una captura histórica o
  un «no me avisen» no se puede expresar; la única vía es que no haya canal
  usable o consentimiento negativo previo.
- No hay selector al **reagendar/cancelar**: el modal de edición no lo ofrece
  y se usa el `notify_channel` guardado en la cita (la API sí acepta
  `notifyChannel` en PATCH/cancel, la UI no lo manda).
- Si el canal elegido no es usable (p. ej. Messenger sin PSID, o correo de
  una paciente existente que no coincide con el capturado), se programan 0
  jobs en silencio: la respuesta trae `notificationsScheduled` pero la UI no
  lo muestra. Corrección: toast según conteo («Cita creada; sin aviso
  programado: avísale por teléfono» cuando sea 0 habiendo pedido aviso) y
  opción «sin aviso» registrada en auditoría.

### Consentimiento (no se captura en admin)

- La UI de agenda **no pide ni manda consentimiento** (ningún campo
  `consent*` en `Agenda.tsx`). El servidor lo soporta: `explicitConsent`
  lee `consent/consentGiven/...` del cuerpo y `notificationsAllowed` frena
  los jobs solo ante negativa explícita o último consentimiento
  `notifications` revocado/no otorgado en `consents`
  (`admin.ts:352-390` aprox.).
- La ausencia de registro **no bloquea**: una paciente nueva creada en panel
  recibe confirmación/recordatorios sin consentimiento capturado, bajo el
  supuesto documentado en código de que pidió la cita a recepción (aviso
  transaccional). Tampoco se fabrica: `consent_given/consent_at` y la fila en
  `consents` solo se escriben si vino `consent=true` explícito.
- Hueco: ese supuesto no queda registrado por cita ni hay forma en UI de
  marcar «no quiere avisos» (eso sería `consent=false`, que el servidor ya
  respeta). Corrección mínima: checkbox en crear («La paciente acepta avisos
  de su cita por el canal elegido», marcado por defecto solo si recepción lo
  confirma) que mande `consent` explícito, y que «sin aviso» equivalga a no
  programar jobs sin tocar el consentimiento histórico.

### Guarda `updatedAt` (cerrada en servidor; residuos en UI/carrera)

- Ya es de los dos lados: la UI manda `patch.updatedAt = selected.updatedAt`
  al editar (`Agenda.tsx:708`) y el servidor lo valida en PATCH
  (`admin.ts:804-818` aprox.) y en `POST /appointments/:id/cancel`
  (`admin.ts:1067-1077` aprox.). Valor no-string/vacío = 400
  `invalid_updated_at`; valor distinto del `updated_at` actual = 409
  `appointment_changed` («Esta cita cambió mientras la editabas…») antes de
  tocar nada. Además va en el WHERE de los UPDATE
  (`WHERE updated_at=? AND tenant_id=? AND id=?`) y se verifica
  `meta.changes`: 0 cambios = el mismo 409, sin disparar espejo Google ni
  despacho de notificaciones.
- Residuos honestos:
  1. La guarda es **opcional**: si el cliente no manda `updatedAt`, no hay
     guarda (compatibilidad con clientes viejos). En particular el botón
     «Cancelar cita» de la UI llama `cancelAppointment(id)` sin cuerpo
     (`Agenda.tsx:718-729`, `src/lib/api.ts:317`), así que cancelar desde el
     modal todavía no la ejerce; cancelar vía PATCH de estado sí, porque el
     modal de edición manda `updatedAt`.
  2. Ante el 409 la UI solo muestra el toast con el mensaje; no recarga la
     agenda ni refresca el modal, así que reintentar sin recargar vuelve a
     chocar. Corrección: al recibir `appointment_changed`, `load()` y cerrar
     o refrescar el modal.
  3. Sin columna `version` entera queda una ventana de carrera entre la
     lectura y el batch: si otra mutación entra en medio, el UPDATE guardado
     no toca la cita y se responde 409, pero los demás statements del batch
     (slots, cancelación/programación de jobs) ya se aplicaron. La guarda
     dura de verdad pide `version` que suba en cada mutación (migración fuera
     de este alcance) o revalidar dentro de la misma transacción. También
     depende de la granularidad de milisegundos de `updated_at`.

## Qué pasó con los hallazgos anteriores

| Antes | Estado hoy |
|---|---|
| A-01 notificaciones admin faltantes | Cerrado: jobs en batch + despacho inmediato (ver tabla). Quedan los bordes de canal/consentimiento de arriba |
| A-02 Google espejo admin faltante | Cerrado: rutas montadas + hook en todas las mutaciones, external busy visible en el GET/UI con truncado propio, fail-closed en sync/disponibilidad/lectura admin/`checkBlocked` y resta del intervalo del espejo propio al reagendar público/manage y admin. Queda: bloqueos sin espejo plataforma→Google, Google `primary` sin conectar y el texto del banner de truncado (ver residuos) |
| A-03 crear/editar se salta reglas | Parcial fuera de este cierre: horario derivado de Horarios, chips de rejilla, servicios activos en UI y estado inicial acotado; la validación dura de horario laboral/alineación en servidor sigue sin ser la del motor público |
| A-04 estados sin transiciones/sellos/guarda | Cerrado: matriz, sellos y guarda `updatedAt` en PATCH/cancelar (409 `appointment_changed`). Residuos: guarda opcional, botón cancelar de UI sin `updatedAt`, sin columna `version` |
| A-05 bloqueos inconsistentes | Cerrado en alcance/roles/detalle y conteo de conflictos por alcance; queda sin aviso a afectadas |
| A-06 lectura de agenda | Cerrado: 400 en inválidos, traslape con rango, `truncated`; sin filtro por doctora/clínica en el GET |

## Pruebas

Existentes y pertinentes: `tests/qa-agenda-admin.test.ts` (crear/slots/jobs,
cancelar/reagendar y reemplazo de jobs A→B→A, transiciones y sellos, GET
inválido 400, aislamiento por tenant, y ya también el bloque de cierre:
`GET` devuelve `externalBusySlots` solo del tenant sin `external_id`, PATCH y
cancelar con `updatedAt` viejo = 409 `appointment_changed` sin pisar y con el
vigente guardan/cancelan, hora en terminal = 422, conflictos de bloqueo por
alcance; `tests/qa-agenda-admin.test.ts:1107-1200` aprox.) y
`tests/qa-admin-notifications.test.ts` (canal `both`, solo-teléfono sin job
Messenger, `consent=false`/revocado sin jobs, Google create/update/delete y
cambio de doctora, reapertura solo admin, confirmación sin duplicar). No se
corrieron en este cierre: es auditoría de lectura, solo se actualizaron los
tres documentos de cierre. La resta del espejo propio y el fail-closed de
`external_busy_slots` están cubiertos en `tests/booking.test.ts` (bloque
«cierre booking: espejo propio, external_busy fail-closed, refresco»:
intervalo exacto, espejo fusionado, sin `google_event_id` bloquea, error D1
se propaga y solo se tolera tabla sin migrar, refresco tras
cancelar/reagendar). **Puerta pendiente:** smoke completo **15/15** sobre
árbol congelado (el 14/14 histórico no lo sustituye; ver `docs/SMOKE.md`) y,
con él, la verificación final de mark-read y validaciones de settings del
cierre. Hoy **sin repo, sin deploy y sin URL** verificados: nada de esto
está publicado.

Faltan para los huecos/residuos de arriba:

1. Crear con «sin aviso» = 0 jobs y auditoría que lo registra; crear
   Messenger sin PSID = respuesta con `notificationsScheduled: 0` y toast que
   lo dice.
2. Consentimiento capturado en UI: `consent=true` escribe
   `consent_given/consent_at` + fila en `consents`; `consent=false` no
   programa jobs aunque haya correo válido.
3. Cancelar desde el botón de la UI manda `updatedAt` y ante 409
   `appointment_changed` la agenda se recarga; carrera lectura→batch no deja
   slots/jobs aplicados si el UPDATE guardado toca 0 filas (o columna
   `version`).
4. Banner de truncado que distinga la lista recortada (citas/bloqueos/
   external busy) en vez de decir siempre «más de 500 citas». El truncado
   propio, el fail-closed de lectura/`checkBlocked` y la resta del espejo
   propio en admin ya están en código y pruebas
   (`tests/qa-agenda-admin.test.ts`, bloque «checkBlocked espejo Google
   propio y fail-closed»; `externalBusyTruncated` en ese archivo y en
   `tests/qa-admin-notifications.test.ts`), pendientes solo de la puerta
   final.
