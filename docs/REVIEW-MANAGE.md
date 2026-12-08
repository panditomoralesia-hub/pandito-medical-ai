# REVIEW-MANAGE — Lista de espera + enlace seguro /manage (cierre)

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
- **Manage probado solo en local:** `/manage` está probado localmente por
  tests (token solo como hash, sin PII ni token en logs), con los huecos
  abiertos de §3; no es URL pública ni está desplegado.
- **SW v6:** service worker en versión **v6** en código, pendiente de la
  puerta final sobre el árbol congelado.
- **Manifiesto sin cifra vigente:** ninguna cifra previa del manifiesto es
  la final; a recontar sobre el árbol congelado antes de cualquier push,
  resolviendo los **8 binarios** sin omitirlos en silencio.
- **Smoke:** **14/14 histórico**; **15/15 puerta pendiente** sobre el
  árbol congelado (el histórico no la sustituye).
- **Sin repo, sin despliegue y sin URL** (verificada su ausencia).
- **Resend sin clave ni dominio** verificado (modo prueba, sin envío
  real); **`reply_to` retirado** y no usado.
- **DeepSeek con saldo, sin clave** cargada e **IA apagada** por defecto;
  tener saldo no es estar conectado.
- **Foto sin publicar** (sin despliegue) y **consentimiento por
  registrar** antes de publicarla.
- **Chequeo $1,200 MXN permanente**, sin fecha de término ni escasez.

Fecha: 2026-12-07 (America/Mexico_City). Alcance de escritura de este agente
de cierre: solo `docs/REVIEW-AGENDA.md`, `docs/REVIEW-MANAGE.md` y
`docs/REVIEW-DOCS.md`. El resto es auditoría de lectura sobre
`worker/booking/`, `worker/routes/public.ts`, `worker/routes/admin.ts`,
`src/public/` (BookingFlow/ManageView), `worker/integrations/` y
`migrations/`. Sin datos reales; todo demo/ficticio. Este documento
**reemplaza el veredicto anterior** de este archivo: varios hallazgos ya
están cerrados en código y abajo se separa lo cerrado de lo que sigue
abierto.

**Estado común de cierre sincronizado (2026-12-07).** Agenda: **6 lugares**
lun–vie (16:40, 17:20, 18:00, 18:40, 19:20 y 20:00; chequeo de 40 min,
cierre 20:40), `external_busy_slots` **fail-closed** en sincronización y
disponibilidad pública/manage, lectura admin y `checkBlocked` admin, con
**bandera de truncado propia** (`externalBusyTruncated`), y al reagendar
—público/manage y admin— se **resta el intervalo del espejo propio** (ver
`docs/REVIEW-AGENDA.md`). Manage: en DB solo vive el **hash SHA-256** del
token, con **expiración derivada** (fin de la cita + 7 días), y los logs
van **sin PII ni token**. Tenant: el aislamiento hoy lo
garantiza la **app** (filtros/validación por `tenant_id`); las **FK
compuestas `(tenant_id, id)` siguen pendientes en una migración `0003`
todavía no creada** (en `migrations/` solo están `0001`, `0002` y
`seed-demo.sql`). En el cierre entraron **mark-read** de conversaciones y
**validaciones de settings** en servidor, pendientes de verificación en la
puerta final sobre árbol congelado. **DeepSeek: cuenta ya con saldo, pero
sin `DEEPSEEK_API_KEY` cargada; sigue en prueba/apagado hasta cargarla por
flujo seguro. Resend: cuenta abierta, sin `RESEND_API_KEY` cargada ni
dominio verificado, y `reply_to` retirado/no usado; sigue en prueba.**
Mensajería automatizada: **solo Messenger** (+ correo Resend en prueba),
sin WhatsApp Cloud API. Google Calendar: espejo opcional **no conectado**,
v1 solo calendario `primary` fijo si se conecta. Foto con **tombstone** y
demo con **`noindex,nofollow` en código**, sin publicar. La puerta
**smoke 15/15 está pendiente** (el 14/14 histórico no la sustituye), el
manifiesto GitHub va en **137 archivos [histórico, no vigente], a recontar al congelar**, y hoy
**sin repo, sin deploy y sin URL** (verificada su ausencia).

## Veredicto

- **Rejilla de 5 min y 6 lugares: corregidos en código y verificados en
  la corrida histórica de §1** (no re-corrida en este cierre; puerta
  smoke 15/15 pendiente). Las caracterizaciones obsoletas del bug REVIEW-3 #1 ya afirman el
  comportamiento nuevo.
- **Enlace /manage: sólido para demo local (sin despliegue ni URL), con
  huecos conocidos antes de
  pacientes reales**: token solo como hash y logs sin PII (cerrado, §3),
  pero sin rotación/revocación, GET sin rate-limit ni `Referrer-Policy`
  (el `Cache-Control: no-store` de la API ya está montado) y token bearer
  en URL.
- **Lista de espera: ya tiene salida manual, no automática.** Existe panel
  admin (`GET/PATCH /api/admin/waitlist`) y la automatización
  `waitlist_notify` va apagada y descrita como manual; pero cancelar/
  reagendar **no** avisa a la lista, no hay promoción ni expiración, y la
  UI pública todavía promete «te avisamos si se libera un lugar». Ese
  desajuste promesa/manual sigue siendo el hallazgo funcional principal.

---

## 1. Rejilla de 5 min y los 6 lugares (verificado en corrida histórica)

Estado en código:

- `GRID_SLOT_MINUTES = 5` (`worker/booking/availability.ts`), no
  configurable. `slotStartsFor` **ignora** el parámetro `slotMinutes` y
  materializa la ocupación en celdas atómicas de 5 min alineadas a epoch;
  `UNIQUE(doctor_id, slot_start)` frena cualquier traslape en carrera,
  venga el paso de donde venga.
- Paso de candidatos normalizado a múltiplo de 5
  (`normalizeStepMinutes`); `candidateStepMinutes` = mayor entre
  `doctors.slot_minutes` y duración+buffers. Ventana que abre fuera de
  rejilla (16:42) redondea el primer candidato hacia arriba (16:45).
- Horario real en seed: lun–vie 16:40–20:40, chequeo 40 min,
  `slot_minutes=40` (`migrations/seed-demo.sql`).
- Los comentarios de `migrations/0001_init.sql` ya están alineados con la
  rejilla de 5 min (el hallazgo cosmético anterior quedó cerrado).

Verificación en `tests/qa-booking-extra.test.ts` (corrida histórica de la
revisión original: 26/26 en verde; no se re-corrió en este cierre):

> **Chequeo 40 min, ventana 16:40–20:40 → exactamente 6 lugares:
> 16:40, 17:20, 18:00, 18:40, 19:20 y 20:00** (última termina 20:40),
> tanto con `slot_minutes=40` como si el doctor quedara en el default
> 15 (manda duración+buffers). Cada lugar materializa 8 celdas; los 6
> suman 48 celdas distintas = ventana completa, sin pisarse. Con 17:20
> ocupado quedan 5 y no se inventa un inicio intermedio.

## 2. Lista de espera (`POST /api/public/waitlist`)

### Lo que está bien / ya cerrado

- Consentimiento obligatorio (`consent: true` literal), rate-limit de
  escritura 30/h por IP y Turnstile si hay secret, igual que reservas.
- Tenant, servicio, clínica y doctora validados contra DB y contra el
  tenant antes de insertar (`addToWaitlist` en
  `worker/booking/appointments.ts`: `requireService` +
  `requireClinicDoctor`); ya no se guarda un id de otro tenant (antes era
  el hallazgo REVIEW-MANAGE #2 / REVIEW-TENANT T4). Paciente resuelto con
  `resolvePatientForBooking` (no sobrescribe contacto existente) y relleno
  dentro del mismo batch que la fila de espera, consentimientos y
  auditoría. Respuesta 201 solo `{id, status}`, sin eco de datos
  personales.
- Fecha preferida validada: formato real y **no pasada** (hora local del
  tenant); sin tope futuro a propósito. Canal `email`/`both` sin correo
  válido se rechaza (`email_required`): ya no entra una fila inalcanzable
  por correo.
- Dedupe de reintento secuencial: misma paciente ya en `waiting` para el
  mismo servicio/clínica/doctora/fecha/hora preferida devuelve la fila
  existente sin duplicar consentimientos/auditoría.
- **Salida manual en admin:** panel bajo la agenda
  (`src/admin/views/Agenda.tsx`) con `GET/PATCH /api/admin/waitlist`
  (roles `clinic_admin|doctor|receptionist`, superadmin pasa), estados
  `waiting/contacted/booked/cancelled/expired` (`converted` es alias de
  entrada que se persiste `booked`; `expired` no es destino por PATCH),
  transiciones inválidas 409 y JOINs amarrados por `tenant_id` que
  enmascaran ids enlazados de otro tenant. La UI admin lo dice: marcar
  contactada/convertida/cancelada no envía avisos ni crea la cita.
- UI pública honesta en parte: «Esto todavía no es una cita confirmada»
  (`src/public/BookingFlow.tsx`, pantalla `waitlistSent`).

### Hallazgos que siguen abiertos

1. **🟠 Sin aviso automático: la promesa pública va por delante.** Ya hay
   quien lea la lista (panel admin), pero cancelar/reagendar —por /manage
   o por admin— **no consulta la lista ni avisa a nadie**, la plantilla
   `waitlist_available` no la usa ningún productor de jobs y la
   automatización `waitlist_notify` está apagada y descrita como manual
   («al liberarse un horario no se envía aviso automático»). Resultado: la
   promesa de la UI pública («te avisamos si se libera un lugar») solo se
   cumple si recepción revisa el panel y contacta a mano. Antes de
   producción: emisor al liberarse un lugar del día/servicio/doctora
   pedido, o bajar la promesa de la UI a contacto manual sin prometer
   aviso automático.
2. **🟡 Sin expiración ni retención definida.** Nada mueve filas a
   `expired` (el CHECK y el panel lo contemplan, pero no hay cron ni
   PATCH hacia `expired`) y `preferredTime` sigue siendo texto libre de
   40 chars sin rango. Sin expiración, la fila acumula PII (nombre/
   teléfono/correo) de gente que quizá nunca tuvo cita, sin límite.
3. **🟡 Canal Messenger sin PSID sigue inalcanzable.** El alta pública no
   captura PSID: `notifyChannel: 'messenger'` con solo teléfono (o sin
   ningún contacto, porque `patientSchema` deja teléfono y correo
   opcionales a la vez) se guarda igual. Si algún día sale el aviso, por
   Messenger solo llegará si esa paciente ya escribió a la página y quedó
   vinculada; el teléfono jamás se usa como PSID. (`both` sí exige correo,
   así que al menos es alcanzable por correo.)
4. **🟡 Dedupe sin UNIQUE.** El dedupe es de aplicación y secuencial: dos
   POST simultáneos aún pueden duplicar (no hay UNIQUE ni clave de
   idempotencia en el esquema). Riesgo acotado por el rate-limit 30/h/IP,
   pero documentado en código como tal.

## 3. Enlace seguro /manage/:token (ver / cancelar / reagendar)

### Lo que está bien / ya cerrado

- **Token solo como hash:** token de 32 bytes con CSPRNG
  (`crypto.getRandomValues`), base64url de 43 chars; en DB solo su hash
  SHA-256 (`manage_token_hash` UNIQUE) y el lookup es por hash
  (`findByManageToken`). Token corto/inexistente → 404 genérico
  `manage_not_found` (no filtra existencia). La lectura selecciona
  columnas explícitas sin `manage_token_hash`, notas ni consentimientos, y
  `GET /manage/:token` mapea campo a campo: el hash no sale por HTTP ni
  puede filtrarse esparciendo la fila.
- **Logs y payloads sin PII ni token:** el token en claro **nunca se
  persiste** — `sanitizeNotificationPayload` (booking e integraciones)
  quita recursivamente toda clave `manage*` normalizada (incluidas
  variantes `manageTokenHash`/`manage_token_hash`), `booking_url` y
  redacta un `/manage/<token>` pegado dentro de un texto; recordatorios
  llevan folio + URL genérica y el enlace personal solo va en la
  respuesta 201 y, en código, en la respuesta inmediata de Messenger
  (sin despliegue que lo atienda hoy); la redacción prevista ante
  DeepSeek no está activa: IA apagada y sin clave cargada. Los logs de error de
  público/admin/worker solo llevan el **nombre saneado** del error (nunca
  mensaje/stack, que puede traer correo, teléfono o el propio token), y
  el smoke nunca imprime contraseñas, cookies ni el manage token.
- **Expiración derivada:** sirve hasta 7 días después del fin de la cita,
  verificada en el mismo `findByManageToken` para ver, cancelar y
  reagendar; vencido → 410 `manage_expired`. Borde exacto probado (en el
  instante de vencimiento aún sirve, 1 ms después no).
- Cancelar/reagendar con guarda de estado + `starts_at`/`updated_at`
  dentro del batch atómico: carrera cancelar-vs-reagendar no resucita
  slots ni avisos; reagendar revalida disponibilidad en servidor
  excluyendo la propia cita —incluida la **resta del intervalo del espejo
  propio** de Google si la cita tiene `google_event_id`, con
  `external_busy_slots` **fail-closed**— y el UNIQUE revierte todo si el
  nuevo horario se ocupó. Solo estados
  `pending|reserved|confirmed|waiting` y antes del inicio; doble
  cancelación → 409, no 500. Idempotencia de jobs con generación por
  operación (A→B→A no choca). Tras cancelar/reagendar se refresca
  `external_busy_slots` para que el espejo no deje el lugar liberado como
  ocupado fantasma.
- Escrituras con rate-limit 30/h por IP compartido cancel+reschedule; UI
  con confirmación de cancelación y aviso «enlace seguro y personal — no
  lo compartas» (`ManageView.tsx`).
- **`Cache-Control: no-store` ya montado para toda la API**
  (`worker/index.ts`, antes de las rutas, también en errores y 404 de
  `/api`): las respuestas manage ya no se cachean en navegador/proxy.
  Esto cierra la mitad del hallazgo anterior de headers.

### Hallazgos que siguen abiertos

1. **🟠 Sin rotación ni revocación.** El mismo token vive toda la vida de
   la cita: reagendar **extiende** su vigencia (se deriva de `ends_at`),
   cancelar no lo mata (sigue mostrando la cita cancelada con nombre de
   la paciente hasta fin+7 días) y no hay forma admin de revocarlo si se
   filtró (captura de pantalla, correo reenviado). Es bearer total: quien
   tenga el enlace ve, cancela y reagenda. Recomendación pre-producción:
   columna `manage_token_expires_at` + rotar al reagendar/cancelar o botón
   admin «revocar enlace» (regenerar hash).
2. **🟠 GET /manage/:token sin rate-limit y sin `Referrer-Policy`.** Solo
   las escrituras tienen límite; la lectura no. Con 256 bits de entropía
   la fuerza bruta es inviable, pero falta defensa en profundidad. El
   `no-store` ya está (arriba); sigue faltando `Referrer-Policy:
   no-referrer` en `/api/public/manage/*` y en la ruta SPA `/manage/*`
   (hoy solo lo lleva el callback de Google): el token viaja en la URL,
   queda en historial del navegador y podría filtrarse por `Referer` si
   la página enlaza fuera o carga recursos externos.
3. **🟡 Sin `requireSameOrigin` en mutaciones públicas.** Cancelar no
   parsea body: un form cross-site podría disparar el POST si el
   atacante ya conoce el token. Impacto bajo (con el token ya puede
   llamar directo; no hay cookie que secuestrar; el CSRF fail-closed está
   montado solo en `/api/auth/*` y `/api/admin/*`), pero montar
   same-origin en `/api/public/manage/*` cierra el vector sin romper la
   SPA, que es same-origin.
4. **🟡 Expiración solo derivada de `ends_at`.** Reagendados repetidos a
   futuro extienden el enlace indefinidamente; citas
   `completed`/`no_show` siguen legibles 7 días tras el fin (nombre,
   servicio, folio, precio, dirección). Si eso no se quiere, cortar la
   lectura al pasar el inicio salvo estado cancelado, o acortar la
   ventana post-cita. Borde menor: un `ends_at` corrupto haría
   `manageTokenExpiresAt` lanzar RangeError → 500 en vez de 410.
5. **🟡 El enlace no llega por correo/recordatorio** (consecuencia
   aceptada de REVIEW-3 #2, y hoy además Resend sigue en prueba: cuenta
   abierta sin `RESEND_API_KEY` ni dominio verificado, con `reply_to`
   retirado/no usado): si la paciente
   cierra el comprobante sin guardar el enlace, solo le queda el folio y
   llamar al consultorio. La UI de éxito lo muestra y permite copiarlo;
   conviene decir también «guárdalo, no te lo podemos reenviar» o
   implementar reenvío con verificación (folio + correo) que **rote** el
   token. Igual con DeepSeek: cuenta ya con saldo pero sin
   `DEEPSEEK_API_KEY` cargada, IA en prueba/apagada hasta el flujo
   seguro; nada de esto atiende público real hoy.

## 4. Orden sugerido antes de pacientes reales

1. Waitlist: emisor automático al liberarse lugar + expiración/retención,
   o bajar la promesa de la UI pública a contacto manual. (🟠 funcional)
2. `Referrer-Policy: no-referrer` en manage (API + SPA) + rate-limit en
   GET manage; same-origin en mutaciones manage. (🟠, barato)
3. Rotación/revocación del token (columna de expiración propia). (🟠)
4. Canal Messenger inalcanzable en waitlist y dedupe con UNIQUE. (🟡)

## 5. Pruebas y puerta pendiente

- Históricas de la revisión original (no re-corridas en este cierre):
  `tests/qa-booking-extra.test.ts` pasó de 3 fallas (caracterizaciones de
  rejilla 15) a **26/26 en verde** (8 de rejilla de 5 incl. 6 lugares
  16:40–20:00, 5 de manage token). El bloque de cierre público de ese
  archivo cubre además logs sin PII/token y validación en español; la
  resta del espejo propio y el fail-closed de `external_busy_slots` están
  en `tests/booking.test.ts`.
- **Puerta pendiente:** smoke completo **15/15** sobre árbol congelado
  (`npm run build && npm run smoke`, exit 0; el 14/14 histórico y un
  `--base-url` 12/12 no lo sustituyen; ver `docs/SMOKE.md`), junto con la
  verificación final de suite/build y de los frentes de cierre
  (mark-read, validaciones de settings). Hasta esa corrida, ningún conteo
  parcial se cita como estado final.
- Hoy **sin repo, sin deploy y sin URL** (verificada su ausencia): el enlace /manage
  solo existe en local/demo, no hay URL pública que compartir.
