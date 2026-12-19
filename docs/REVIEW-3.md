# REVIEW-3 — Revisión independiente motor de reservas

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
  real); **`reply_to` retirado** y no usado.
- **DeepSeek con saldo, sin clave** cargada e **IA apagada** por defecto;
  tener saldo no es estar conectado.
- **Foto sin publicar** (sin despliegue) y **consentimiento por
  registrar** antes de publicarla.
- **Chequeo $1,200 MXN permanente**, sin fecha de término ni escasez.

## Estado de cierre sincronizado (2026-12-07)

Cierre documental: se leyó el código actual de booking/pública/
integraciones; **no** se re-corrieron los 42 tests citados abajo ni el
smoke en este cierre, y no se desplegó nada. El texto original es la foto
histórica; donde contradiga esta sección, manda esta sección. «Parcial»
significa: parte verificada en código y parte sin cerrar o no re-verificada
uno a uno en este cierre, sin inventar cierre total.

**Estado común:** DeepSeek con saldo en la cuenta, pero **sin
`DEEPSEEK_API_KEY` cargada** (en prueba/apagado, no conectado). Resend
con cuenta abierta, pero **sin `RESEND_API_KEY` ni dominio verificado**
(sin `RESEND_FROM_EMAIL` válido; en prueba, sin envío real prometido) y
**`reply_to` retirado y no usado** (el correo de contacto no es remitente
ni `reply_to`). Automatización **solo por Messenger** (y solo con PSID
real vinculado; un teléfono nunca es PSID); teléfono/WhatsApp solo
contacto humano visible, sin avisos por WhatsApp. Google: la
plataforma/D1 es la fuente primaria de verdad y el espejo es opcional y
**no está conectado**; v1 usa solo el calendario **`primary`** de la
cuenta que consienta, sin selector, así que la disponibilidad demo es
ejemplo y no refleja la agenda real hasta conectar y verificar. Foto de
la doctora con **tombstone** (quitar explícito `''`/`null` = iniciales, el
re-seed no la resucita) y demo con **`noindex,nofollow`** en `index.html`.
Puerta **smoke 15/15 pendiente** sobre el árbol congelado (el 14/14
histórico no la sustituye). Manifiesto local para GitHub: **137 archivos [histórico, no vigente] =
129 UTF-8 + 8 binarios, a recontar/regenerar sobre el árbol congelado antes
de cualquier push** (no reutilizar el 137 si la carpeta cambió). Hoy **sin
repo, sin deploy y sin URL** verificados.

| # | Estado al cierre | Evidencia / hueco |
|---|---|---|
| 1 Rejilla de slots desalineada | ✅ Cerrado en código | Celdas atómicas de 5 min en rejilla global alineada a epoch (`GRID_SLOT_MINUTES`, `alignUp/DownToGridMs`), pensada para la agenda real de 40 min (16:40/17:20/…). |
| 2 Manage token en claro en jobs | ✅ Cerrado en código | El token ya no se persiste en `notification_jobs.payload_json`; en DB solo vive su hash SHA-256 y los avisos llevan folio + URL genérica. El enlace personal solo sale en la respuesta de reserva. |
| 3 `upsertPatient` sobrescribe contacto | ✅ Cerrado en código | `resolvePatientForBooking` reutiliza la fila existente sin sobrescribir contacto ajeno y el relleno va en el batch de la cita. |
| 4 Cancelar vs reagendar en carrera | ✅ Cerrado en código | Guarda optimista dentro del batch (condición `EXISTS` sobre la fila ya actualizada + sello de operación con nonce); la operación perdedora no toca slots/jobs/historial. |
| 5 Reagendar A→B→A truena | ✅ Cerrado en código | La `idempotency_key` incluye generación/nonce por operación. |
| 6 Reserva sin contacto / bandera PSID | 🟡 Parcial | La bandera `messengerPsidPending` ya se limpia al vincular PSID y el procesador ya no queda bloqueado por la bandera congelada. Sigue sin exigirse teléfono o correo en todos los canales (correo sí se exige para email/both). |
| 7 Apartado sin expiración | ⏳ Pendiente | No se encontró TTL/expiración de `reserved` sin confirmar en el código revisado. |
| 8 Turnstile fail-open sin secret | 🟡 Parcial | Timeout de 5 s ya aplicado y con secret es fail-closed. Sin `TURNSTILE_SECRET_KEY` se sigue omitiendo a propósito para la demo: en producción hay que configurar el secret (pendiente operativo; no hay fail-closed por entorno verificado aquí). |
| 9 Rate limit | 🟡 Parcial | Incremento atómico con `RETURNING` y `clientIp` solo desde `cf-connecting-ip` (ya no confía en `X-Forwarded-For`). Los GET públicos siguen sin límite propio verificado. |
| 10 Aislamiento tenant menor | 🟡 Parcial | Waitlist ya valida clínica/doctora/servicio contra el tenant y fecha no pasada, con dedupe secuencial; availability devuelve vacío ante clínica/doctora que no corresponde. No re-verificado cada subpunto. |
| 11 Manage token sin rotación/revocación | ⏳ Pendiente | Sigue sin columna de expiración/versión propia verificada; la vigencia derivada y sin revocación sigue siendo el diseño a aceptar o cambiar. |
| 12 Jobs: carreras y claves | 🟡 Parcial | Clave con generación (ver #5) y limpieza de bandera PSID (ver #6). Carrera con job en `processing` y retraso del cron `*/15` no re-verificados como cerrados. |
| 13 Hook Google invisible/parcial | 🟡 Parcial | Espejo sigue opcional, no conectado y solo `primary`; `external_busy_slots` es fail-closed en sync/disponibilidad según el cierre común. Observabilidad del hook y alineación de horizonte no re-verificados uno a uno. |
| 14 Timezone/config sin validación | 🟡 Parcial | Config de reserva ya acotada/normalizada en parte (paso múltiplo de 5, topes). Timezone inválida en DB y demás subpuntos no re-verificados como cerrados. |
| 15 Validación/errores menores | 🟡 Parcial | No re-verificado uno a uno en este cierre; no se afirma cierre total. |

Orden original: los tres 🔴 (1–3) están cerrados en código; de producción
siguen pendientes sobre todo #7, #8 (secret en producción), #11 y la
puerta smoke 15/15, además de conectar/verificar integraciones.

Alcance: `CONTRACT.md`, `docs/REVIEW-2.md`, `worker/booking/availability.ts`,
`worker/booking/appointments.ts`, `worker/routes/public.ts`, con cruce a
`migrations/0001_init.sql`, `worker/lib/ratelimit.ts` + `db.ts` y la
interacción con `worker/integrations/` (notifications/templates/deepseek/
google-calendar/cron). Solo lectura de código: se escribió este documento y
`tests/qa-booking-extra.test.ts` (puro, sin DB). Foto al momento de revisar:
otros agentes seguían trabajando (`cron.ts`, `webhooks.ts`,
`notifications.ts`, `deepseek.ts` aparecieron durante la revisión).

## Veredicto

El diseño central es correcto: revalidación en servidor, batch D1 atómico,
buffer antes/después, timezone por `Intl`, token de 32 bytes con solo hash
en `appointments`, aislamiento tenant en las rutas principales y hook de
Google no bloqueante. **Pero el candado anti-sobreposición tiene un hueco
de alineación** (hallazgo 1), **el manage token va en claro dentro de
`notification_jobs.payload_json`** (2) y **el upsert de paciente permite
sobrescribir el contacto de otra persona sin verificar identidad** (3).
Esos tres deben corregirse antes de producción con pacientes reales.

## Verificación ejecutada

```
npx vitest run tests/booking.test.ts tests/qa-booking-extra.test.ts
✓ tests/booking.test.ts (24 tests)
✓ tests/qa-booking-extra.test.ts (18 tests)
Tests 42 passed
```

Los 18 extra cubren huecos (buffer previo, cierre 24:00, hora ambigua DST,
borde exacto de expiración, recordatorio en "ahora") y **caracterizan los
bugs 1, 5 y parte del 14/15** fijando el comportamiento actual: al
corregirlos, esos tests deben tronar y actualizarse a propósito. No se
probó contra D1 real; las carreras descritas se dedujeron del código y de
la semántica de batch/UNIQUE, no de una prueba de concurrencia en vivo.

## Lo que está bien (verificado en código)

- **Concurrencia base**: `createAppointment` revalida con `getAvailability`
  justo antes de insertar y mete cita + slots + consentimientos +
  historial + jobs + auditoría en **un solo `db.batch`**; si el UNIQUE
  truena, no queda cita huérfana ni jobs (`appointments.ts:760-855`).
  Cancelar/reagendar borra slots viejos y cancela jobs `pending` en el
  mismo batch, antes de insertar los jobs nuevos (orden correcto).
- **Buffer**: ocupación = duración + `buffer_before` + `buffer_after`, el
  intervalo ocupado incluye el buffer previo y debe caber completo en la
  ventana (`availability.ts:322-375`); con el esquema (%15) el redondeo a
  slots coincide con la ocupación exacta. `excludeAppointmentId` al
  reagendar ignora solo los slots propios, no bloqueos ni Google.
- **Timezone**: conversión local→UTC con offset real por fecha vía `Intl`
  (DST histórico 2021 correcto), horizonte y anticipación mínima en hora
  local del tenant, intervalos semiabiertos (tocarse no traslapa).
- **Tenant**: `/site` filtra `is_public=1` + whitelist `site/faq/privacy` y
  todo por `tenant_id`; servicio/clínica/doctor se validan contra el
  tenant al crear; disponibilidad filtra tenant en doctores, horarios,
  bloqueos, slots y externos. Sin fuga entre tenants en el flujo normal.
- **Manage**: GET minimiza datos (paciente solo `fullName`; sin teléfono,
  correo, notas ni `google_event_id`), token aleatorio de 32 bytes,
  en `appointments` solo su SHA-256, expiración derivada fin+7 días.
- **Jobs**: clave `cita:kind:canal:scheduledAt` con UNIQUE en DB; el
  procesador reclama con UPDATE atómico `pending→processing`, limpia jobs
  de citas canceladas y pasa la clave como idempotencia a Resend.
- **Google**: hook tras el commit, `ctx.waitUntil`, todo error tragado: un
  fallo del espejo nunca revierte ni bloquea la cita local. El cron
  refresca `external_busy_slots` cada 15 min.

## Hallazgos

### 1. 🔴 La rejilla de slots no está alineada: el UNIQUE no garantiza anti-sobreposición en carrera

El candado es `UNIQUE(doctor_id, slot_start)`, pero los `slot_start` se
generan desde el inicio de cada ventana (`availability.ts:343`
`windowStart + bufferBeforeMs`, paso en `:322`), no desde una rejilla
global de 15 min. Si dos citas traslapadas no comparten ningún
`slot_start`, ambas insertan y **hay doble reserva**. Secuencialmente no
pasa (la revalidación ve los intervalos ocupados); solo en carrera
simultánea, que es justo para lo que existe el candado. Tres vías reales
de desalineación, todas permitidas hoy:

- `business_hours.open_time` sin restricción de múltiplo de 15 (el GLOB
  del esquema acepta `09:10`): inicios `:10/:25`; una cita 09:00–09:30 y
  otra 09:10–09:40 no comparten slot. Igual con dos ventanas traslapadas
  de distinto desplazamiento, o la misma doctora en dos clínicas con
  horarios desfasados.
- `doctors.slot_minutes = 20` (válido en el CHECK del esquema): inicios
  `:00/:20/:40` con slots de 15; 09:00–09:30 y 09:20–09:50 traslapan
  10 min sin compartir `slot_start`.
- `settings.booking.slotMinutes ∈ {5,10,20,30,60}` lo acepta
  `parseBookingConfig` (`availability.ts:40`) contra el contrato (15) y
  los CHECK %15 de duración/buffers: con 10, A `:00/:10/:20` y B
  `:15/:25/:35` traslapan sin colisionar.

Caracterizado en `qa-booking-extra` (describe "BUG REVIEW-3 #1").
**Recomendación**: alinear candidatos y slots a la rejilla epoch de
`slotMinutes` (redondear el primer inicio de cada ventana hacia arriba al
múltiplo global) **y** restringir `slotMinutes` a 15 (o exigir que
duración/buffers/paso de doctora sean múltiplos de `slotMinutes` y el
paso múltiplo de 15). Validar también `open_time/close_time` múltiplos de
15 en admin. Sin esto, "anti-sobreposición atómica" es solo probabilística.

### 2. 🔴 El manage token va en claro en `notification_jobs.payload_json`

`createAppointment` mete `managePath: /manage/<token>` (y alias) en el
payload de **todos** los jobs (`appointments.ts:779-780`; reagendar igual
en `:1175`): hasta 6 filas por cita (3 momentos × 2 canales), que además
quedan retenidas en jobs cancelados/enviados. Contradice el diseño "en DB
solo su hash": quien lea la DB, un respaldo o una pantalla admin de
notification-logs que exponga payload obtiene control total de la cita
(ver/cancelar/reagendar) hasta 7 días después de su fin.
**Recomendación**: no persistir el token en claro. Opciones: cifrarlo
AES-GCM como los tokens de Google y descifrar al enviar; o quitar
`manage_url` de plantillas y mandar enlace de reserva + folio; o token
de un solo uso por aviso. La primera conserva la UX actual.

### 3. 🔴 `upsertPatient` sobrescribe el contacto de otra persona sin verificar identidad, y fuera del batch

`upsertPatient` (`appointments.ts:411-500`) busca por correo y luego por
teléfono normalizado y, si encuentra, **actualiza nombre, teléfono, correo
y canal preferido** con lo que mandó el formulario público, sin ninguna
verificación. Quien conozca el correo o teléfono de una paciente puede
cambiarle el nombre/teléfono/correo: los avisos futuros van al contacto
del atacante y el expediente administrativo queda corrupto. Variantes:
correo de A + teléfono de B fusiona el teléfono de B sobre A; buscar por
teléfono compartido (familia) y mandar otro correo secuestra la fila; si
el correo nuevo ya existe en otra fila, el UPDATE viola el UNIQUE sin
catch (el catch solo cubre el INSERT) → 500. Además corre **antes** del
batch (`:760`): aunque la reserva falle por `slot_taken`, la mutación del
paciente ya quedó, sin consentimiento registrado (los consentimientos van
en el batch que se revirtió) y reactivando `is_active=1`.
**Recomendación**: desde lo público nunca sobrescribir datos de contacto
existentes; si el correo/teléfono ya existe, reutilizar la fila sin
mutarla (a lo sumo actualizar nombre si coincide correo **y** teléfono),
o crear paciente nuevo y deduplicar en admin. Mover cualquier mutación
dentro de la transacción o después del commit.

### 4. 🟠 Cancelar vs reagendar en carrera resucita slots y recordatorios de una cita cancelada

`cancelByManageToken`/`rescheduleByManageToken` leen la cita, validan
estado en memoria (`assertCancellable`, `:980`) y luego el batch hace
`UPDATE ... WHERE id=? AND tenant_id=?` sin guarda de estado ni de
`starts_at` (`:1037`, `:1140`). Si cancelar y reagendar corren a la vez y
el batch de cancelar gana, el de reagendar después: mueve `starts_at` de
la cita **cancelada**, reinserta sus `appointment_slots` (bloqueo fantasma
para la doctora), cancela jobs pendientes —incluido el aviso de
cancelación recién creado— e inserta confirmación/recordatorios de una
cita cancelada. Doble cancelar concurrente duplica historial y avisos.
**Recomendación**: guarda optimista dentro del batch (UPDATE con
`AND status IN (...) AND starts_at = <leído>` y statements de
slots/jobs/historial condicionados con `WHERE EXISTS` sobre ese estado),
o claim atómico previo verificando `meta.changes`. Lo mismo aplica si
admin modifica la cita a la vez.

### 5. 🟠 Reagendar al mismo horario —o de vuelta al original (A→B→A)— truena con falso `slot_taken`

La `idempotency_key` es `cita:kind:canal:scheduledAt`
(`appointments.ts:576`). Al reagendar, los jobs viejos se marcan
`cancelled` pero **siguen existiendo** con su clave; si el nuevo inicio
produce el mismo `scheduledAt` de recordatorio que antes (mismo horario,
o volver al horario original tras un cambio), el INSERT de jobs viola el
UNIQUE, **todo el batch se revierte** y el paciente recibe 409 "ese
horario acaba de ocuparse" aunque esté libre. Caracterizado a nivel
`planNotificationJobs` en `qa-booking-extra`. Nota la asimetría:
`enqueueNotification` (integraciones) usa `INSERT OR IGNORE`; booking usa
INSERT plano dentro del batch. **Recomendación**: incluir una generación
en la clave (p. ej. `updated_at`/nonce del reagendado) o revivir el job
cancelado con `ON CONFLICT(idempotency_key) DO UPDATE SET
status='pending', ...`, o borrar los jobs cancelados de la cita en el
mismo batch.

### 6. 🟠 Reserva sin ningún contacto; y avisos Messenger que nunca salen por la bandera `messengerPsidPending`

> **Corrección vigente (2026-12-19, regla de Pandito):** el correo de la
> paciente es **OBLIGATORIO a fuerzas** para reservar en todas las vías
> (Messenger y web); sin correo válido no hay cita ni apartado. Este
> hallazgo describe el estado del código al momento de la revisión; la
> descripción normativa actual vive en `CONTRACT.md`, `README.md` y
> `docs/MOTOR-CONVERSACIONAL-INES.md` («Correo propio y válido obligatorio
> para agendar»). Donde este documento diga «correo si tiene» u
> «opcional», manda la regla de obligatorio.

`patientSchema` (`public.ts:135-145`) deja teléfono y correo opcionales y
solo se exige correo si el canal es email/both. Con
`notifyChannel='messenger'` y sin teléfono ni correo la reserva se crea
incontactable, con jobs `recipient=''`. Cuando no hay PSID, el job guarda
el **teléfono como recipient** y `payload.messengerPsidPending=true`
(`appointments.ts:545-570`). El procesador salta el job si esa bandera es
true (`notifications.ts:417`) **aunque después se vincule el PSID**: el
flujo de DeepSeek actualiza `recipient` al PSID real pero no limpia el
payload (`deepseek.ts:483`), así que confirmación y recordatorios por
Messenger de citas creadas por IA nunca se envían; igual si la paciente
escribe después por Messenger. **Recomendación**: exigir al menos un
contacto según canal (teléfono o correo siempre; correo si email/both) y
que el procesador decida por el `recipient` real, no por la bandera
congelada al crear (o limpiar la bandera al vincular PSID).

### 7. 🟠 Apartado de horarios sin expiración (slot squatting)

La cita nace `reserved` y bloquea slots de inmediato, sin confirmación,
pago ni TTL: nadie libera reservas abandonadas o maliciosas. El freno es
30 escrituras/hora/IP (ver 9) y Turnstile solo si está configurado (8):
con IPs distribuidas se puede apartar la agenda completa del horizonte
(60 días). **Recomendación**: expiración de `pending/reserved` sin
confirmar (cron que cancele y libere slots pasadas N horas, o confirmación
por enlace), límite por correo/teléfono además de por IP, y Turnstile
obligatorio en producción.

### 8. 🟠 Turnstile fail-open silencioso si falta el secret

`verifyTurnstile` (`public.ts:98-126`): sin `TURNSTILE_SECRET_KEY` se
omite la verificación sin importar `APP_ENV`/`DEMO_MODE`. Un despliegue
de producción que olvide el secret queda sin anti-bot y nadie se entera
(la demo lo necesita, pero debe ser decisión explícita). Además el
`fetch` a siteverify no tiene timeout (un cuelgue de Cloudflare cuelga la
reserva) y no se validan `action`/`hostname` de la respuesta. Cuando sí
hay secret, es fail-closed correcto. **Recomendación**: fail-closed si
`APP_ENV='production'` o `DEMO_MODE!='true'`; `AbortSignal.timeout(5000)`;
validar hostname esperado.

### 9. 🟠 Rate limit: solo escrituras, no atómico y con IP falsificable fuera de Cloudflare

- GET `/site`, `/availability` y `/manage/:token` **sin límite**: scraping
  de agenda y martilleo a D1 sin freno (adivinar el token es inviable,
  256 bits, pero el costo D1 no). `public.ts:152,283,413`.
- `checkRateLimit` es leer-modificar-escribir no atómico (documentado en
  `ratelimit.ts`): una ráfaga concurrente cuenta de menos y pasa el tope
  de 30/h; el reinicio de ventana en carrera también pierde conteo.
- `clientIp` confía en `X-Forwarded-For` si no hay `cf-connecting-ip`
  (`lib/db.ts`): fuera del borde de Cloudflare, rotar XFF evade el límite
  y envenena `ip_hash`. Sin IP, todos comparten el bucket `unknown`
  (lockout colectivo); con NAT compartida (clínica, escuela) 30/h por IP
  puede bloquear pacientes legítimos. Buckets separados
  booking/manage/waitlist suman 90/h por IP.
- El conteo corre antes de validar/Turnstile: peticiones inválidas queman
  cuota.

**Recomendación**: límite también en GET (más holgado), UPDATE atómico
con `RETURNING` en `ratelimit.ts`, y no confiar en XFF salvo proxy
conocido.

### 10. 🟡 Aislamiento tenant: huecos menores en availability/waitlist/manage

- `/availability` no valida que `clinicId` exista, sea del tenant o esté
  activa, ni que la doctora atienda en esa clínica: con `doctorId`
  explícito de otra clínica devuelve slots fantasma que al crear se
  rechazan 422 `doctor_clinic_mismatch`; con clínica inactiva, slots que
  luego dan 404. Con `clinicId` de otro tenant devuelve `[]` (sin fuga).
- `addToWaitlist` valida servicio pero **no clínica ni doctora**
  (`appointments.ts:1245+`): ids ajenos/inexistentes terminan en error FK
  500 o en filas cross-tenant según enforcement de D1; tampoco valida
  `preferredDate` pasada ni deduplica entradas.
- `getManagedAppointment` lee servicio/clínica/doctora/paciente/tenant por
  id sin `tenant_id` (`:932-949`): con datos consistentes no fuga nada,
  pero es la única lectura sin filtro tenant; agregar
  `AND tenant_id = appointment.tenant_id` como defensa en profundidad
  (igual `patientForJobs`).

### 11. 🟡 Manage token: expiración derivada sin rotación ni revocación

Vigencia = `ends_at + 7 días` derivada, sin columna propia. Consecuencias
a aceptar explícitamente: reagendar **extiende el mismo enlace
indefinidamente** (nunca rota; un enlace filtrado sirve mientras la cita
se mueva); el enlace sigue mostrando la cita 7 días después de cancelada
o completada; no hay forma de revocar un enlace comprometido sin cancelar
la cita; 410 vs 404 distingue "existió y venció" de "no existe" (menor
con esta entropía). El token en URL queda en historial/logs del navegador
(inherente al diseño). Si se quiere revocación, hace falta columna
`manage_token_expires_at`/versión (ya lo anticipa el comentario en
`appointments.ts:13-17`).

### 12. 🟡 Jobs: carreras con el procesador y claves distintas entre productores

- Cancelar/reagendar solo cancela jobs `pending`: uno en `processing`
  (reclamado por el cron) puede enviar el recordatorio con el horario
  viejo tras la cancelación; el procesador no re-verifica estado de la
  cita tras el claim y `finishJob` actualiza sin guarda de estado. La
  limpieza previa del cron mitiga lo `pending`, no lo en-vuelo.
- La confirmación "inmediata" sale hasta 15 min tarde (cron `*/15`); el
  recordatorio de 2 h hereda ese retraso.
- Dos formatos de clave para el mismo evento lógico: booking
  `cita:kind:canal:2027-01-06T15:00:00.000Z` vs
  `notificationDedupeKey` de integraciones (saneada, con guiones; usada
  por DeepSeek al cancelar/reagendar por IA). Si ambos caminos encolan el
  mismo aviso, el UNIQUE no deduplica y salen duplicados. Unificar en una
  sola función compartida.
- `recipient` de Messenger sin PSID guarda el teléfono en claro (PII en
  una columna pensada para PSID; ver 6).

### 13. 🟡 Hook Google: no bloqueante correcto, pero fallo invisible y espejo parcial

`fireCalendarSync` (`appointments.ts:214-246`) traga todo: si
`syncAppointment` devuelve `failed`/`no_connection` o el import dinámico
no encuentra la función (interfaz cambiada), no queda log, auditoría ni
reintento: el espejo diverge en silencio y nadie lo sabe. Sin `ctx`
(p. ej. el flujo DeepSeek pasa solo `env`), la promesa queda `void` y
Workers puede cortarla al terminar la respuesta: sync perdido. Además
`syncBusySlots` mira 30 días (`google-calendar.ts`, default) contra un
horizonte de reserva de 60: eventos de Google entre el día 31 y 60 no
bloquean; y el refresco cada 15 min deja una ventana de obsolescencia
inherente al espejo. **Recomendación**: registrar resultado en
`audit_logs`/log, pasar `ctx` siempre, y alinear días de freebusy con
`horizonDays`.

### 14. 🟡 Timezone y config sin validación

- `tenants.timezone` inválida en DB → `Intl` lanza `RangeError` no
  capturado → 500 en availability/crear. Validar al guardar settings y
  caer a `America/Mexico_City` con log si truena.
- `clinics.timezone` se expone en `/site` pero la disponibilidad usa la
  del tenant: correcto por contrato hoy; si un tenant tiene clínicas en
  otra zona, los horarios saldrán corridos sin aviso.
- Hora local inexistente en salto DST se desplaza 1 h en silencio
  (caracterizado en tests; México ya no usa DST, un tenant en otra zona
  sí puede caer). Hora ambigua elige la primera ocurrencia: bien.
- `parseBookingConfig` sin topes: `horizonDays: 36500`,
  `minLeadMinutes: 0` y flotantes se aceptan tal cual. Poner rangos
  (p. ej. horizonte 1–180, lead 0–10080, enteros).
- Ventana con `close_time='29:00'` (el GLOB del esquema lo acepta) se
  ignora en silencio y el día queda sin slots; mejor error visible en
  admin al guardar horarios.
- Slug con mayúsculas (`?tenant=DEMO`) pasa el regex pero no encuentra el
  tenant (lookup exacto): 404 confuso. Normalizar a minúsculas.

### 15. 🟡 Validación y errores menores

- Teléfono sin dígitos (`"-------"`, pasa el mínimo de 7 caracteres)
  normaliza a `''`: se guarda vacío y, si la paciente se encontró por
  correo, `COALESCE('', phone)` **borra su teléfono previo**
  (caracterizado en tests). Formato viejo `521` + 10 dígitos no se
  normaliza (queda de 13 y no empata con el de 10).
- `startAt` con segundos/milisegundos o solo fecha → 409 `slot_taken` en
  vez de 400: el mensaje manda a elegir otro horario cuando el problema
  es el formato.
- Toda violación UNIQUE del batch se disfraza de `slot_taken`, incluida
  colisión de folio `code` (rarísima, ~31^6) sin reintento: distinguir
  por mensaje/columna y reintentar folio.
- POST `/appointments` sin clave de idempotencia del cliente: si la
  respuesta se pierde y el cliente reintenta el mismo horario recibe 409
  (la cita sí existe); si reintenta en otro horario, quedan dos citas.
- Buffer con config `slotMinutes != 15`: la ocupación redondeada a slots
  puede pasarse del cierre de ventana aunque la exacta quepa (se resuelve
  con el hallazgo 1).

## Orden sugerido de corrección

1. **Antes de producción**: 1 (rejilla), 2 (token en payload), 3 (upsert),
   8 (Turnstile fail-closed en prod).
2. **Pronto**: 4 (guarda cancel/reagendar), 5 (idempotencia A→B→A),
   6 (contacto obligatorio + bandera PSID), 7 (expiración de reserva).
3. **Endurecer**: 9–15 según capacidad; varios son de una línea
   (topes de config, slug minúsculas, `tenant_id` en manage, timeout
   Turnstile).
