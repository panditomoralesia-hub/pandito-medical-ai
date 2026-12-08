# REVIEW-2 — Revisión independiente D1 (migraciones + seed)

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
- **Verificado: sin repo, sin despliegue y sin URL.**
- **Resend sin clave ni dominio** verificado (modo prueba, sin envío
  real); **`reply_to` retirado** y no usado.
- **DeepSeek con saldo, sin clave** cargada e **IA apagada** por defecto;
  tener saldo no es estar conectado.
- **Foto sin publicar** (sin despliegue) y **consentimiento por
  registrar** antes de publicarla.
- **Chequeo $1,200 MXN permanente**, sin fecha de término ni escasez.

## Estado de cierre sincronizado (2026-12-07)

Cierre documental: se leyó el árbol actual (`0001`, `0002_fixes.sql`,
`seed-demo.sql`, admin/Google); **no** se re-aplicaron migraciones ni se
corrió suite/smoke en este cierre y no se desplegó nada. El texto original
de abajo es la foto histórica; donde contradiga esta sección, manda esta
sección. En particular, el «parche seed» del final ya quedó superado: el
seed actual es «primer consultorio real + demo» (Ginecología Integral Gto,
Dra. Blanca Carranza, chequeo $1,200 MXN, lun–vie 6 lugares de 40 min),
con usuarios/pacientes/citas/pagos demo etiquetados y **cédula y formas de
pago por confirmar** (NULL/vacíos, no inventados).

**Estado común:** DeepSeek con saldo en la cuenta, pero **sin
`DEEPSEEK_API_KEY` cargada** (en prueba/apagado, no conectado; el seed
deja `ai-settings.enabled=false`). Resend con cuenta abierta, pero **sin
`RESEND_API_KEY` ni dominio verificado** (sin `RESEND_FROM_EMAIL` válido;
en prueba) y **`reply_to` retirado y no usado**: el correo de contacto
del seed no es remitente ni `reply_to`, y no se promete confirmación ni
recordatorio por correo. Automatización **solo por Messenger**;
teléfono/WhatsApp del seed solo contacto humano visible, sin canal de
avisos por WhatsApp. Google: la plataforma/D1 es la fuente primaria de
verdad y el espejo es opcional y **no está conectado**; v1 usa solo el
calendario **`primary`** de la cuenta que consienta, sin selector (si la
agenda real vive en un calendario secundario, ese ocupado no bloqueará).
Foto de la doctora: **sin publicar** (sin despliegue; que el seed enlace
la variante optimizada principal no es publicación) y el
**tombstone** manda (quitar explícito `''`/`null` = iniciales; el re-seed
solo completa la clave ausente y no la resucita); demo con
**`noindex,nofollow`** en `index.html`. Puerta **smoke 15/15 pendiente**
sobre el árbol congelado (el 14/14 histórico no la sustituye). Manifiesto
local para GitHub: **137 archivos [histórico, no vigente] = 129 UTF-8 + 8 binarios, a
recontar/regenerar sobre el árbol congelado antes de cualquier push** (no
reutilizar el 137 si la carpeta cambió). Hoy está **verificado que no hay
repo, deploy ni URL**; la D1 remota no existe todavía
(`database_id` sigue `REPLACE_AFTER_CREATE`), así que nada de esto está
aplicado en remoto.

| # | Estado al cierre | Evidencia / hueco |
|---|---|---|
| 1 Admin con nombres inexistentes | ✅ Cerrado en código | Admin ya usa `starts_at`/`ends_at`/`is_active` (los `start_at`/`end_at` que quedan son alias de salida o entrada aceptada), `price_cents` con default, KB con `answer` y PUT de horarios por conjunto de bloques (día sin bloques = cerrado, preserva turno partido). |
| 2 Google sin tabla/valores | ✅ Cerrado en esquema/código | `0002_fixes.sql` crea `google_calendar_connections` (UNIQUE tenant+doctora, tokens cifrados); el espejo usa `starts_at`/`ends_at` y `source='google_calendar'`. Sigue sin conectar y con la limitación `primary` de arriba. |
| 3 `payments` sin ingreso/egreso | ✅ Cerrado | `0002` agrega `direction` (`income`/`expense`, default `income`), `category`, `concept` e índice; admin/finanzas ya separan ingreso/egreso. |
| 4 Conversaciones/mensajes fuera de CHECK | ✅ Cerrado en código | Pausar IA ya no escribe `status='human'` (solo `ai_paused`); reply usa `sender_type='human'`/`body` y estados válidos (`sent` solo si el canal confirma, `failed` en prueba/no configurado, con `delivery:'queued_test'` en metadata). |
| 5 Settings/plantillas incompatibles | ✅ Cerrado en código/seed | `booking` sembrado explícito; `appointment_rescheduled` sembrado (correo+Messenger) con variables unificadas; PUT de plantillas escribe la tabla; automations se normaliza al leer y `ai-settings` nace apagado a propósito (fail-closed, no sugerir IA encendida). |
| 6 Riesgos menores de esquema | ⏳ Pendiente | Siguen sin FK compuestas `(tenant_id,id)` (migración `0003` no creada; el aislamiento hoy lo garantiza la app), `users.email` UNIQUE global y demás menores no re-verificados uno a uno en este cierre. `sessions.tenant_id` sigue sin poblarse al crear sesión. |
| Seed: datos reales/secretos y parche tenant | ✅ Cerrado y superado | El seed ya trae el consultorio real confirmado (nombre, doctora, dirección, contacto, horario, servicio $1,200) sin secretos y con demo etiquetado; ya no aplica la instrucción histórica de «sin tel/correo». Pendientes honestos: cédula, formas de pago y salida de demo (slug/`is_demo`, usuarios demo) antes de producción. |

Advertencia que sigue vigente: re-aplicar el seed sobre una D1 ya sembrada
no pisa ediciones del admin (upserts guardados); la foto es la excepción
del tombstone descrita arriba.

Alcance: solo lectura de `CONTRACT.md`, `docs/DATABASE.md`,
`migrations/0001_init.sql`, `migrations/seed-demo.sql` y cruce de columnas
contra el código presente de agentes 3/4/6/7. No se editó código ni
migraciones. Foto del código al momento de revisar (otros agentes seguían
trabajando; `worker/routes/public.ts`, `worker/routes/webhooks.ts` y
`worker/integrations/cron.ts` aún no existían en disco).

## Veredicto

El esquema y el seed **cumplen el contrato** (29 tablas, anti-sobreposición,
sin WhatsApp, hashes demo válidos). Los riesgos reales no están en la
migración sino en **desalineaciones de nombres/valores entre agentes** y en
**dos huecos de esquema**: `payments` sin tipo ingreso/egreso y Google
Calendar sin tabla de conexiones por doctora. Detalle y recomendación exacta
abajo; la corrección preferida es alinear el código al esquema canónico, no
renombrar columnas ya documentadas.

## Verificación independiente (python3 + sqlite3 en memoria)

Aplicado `0001_init.sql` + `seed-demo.sql` **dos veces seguidas**:

| Prueba | Resultado |
|---|---|
| Tablas | **29** exactas (sin `sqlite_sequence` ni extras) |
| Idempotencia | Conteos idénticos tras 2ª aplicación: 5 citas, 11 slots, 11 horarios, 4 servicios, 5 pacientes, 3 usuarios, 4 roles, 5 settings, 5 integraciones, 5 plantillas, 5 KB, 2 pagos, 1 job, 1 log, 1 conversación, 2 mensajes, 1 waitlist, 1 bloqueo, 1 ocupado externo |
| `PRAGMA foreign_key_check` / `integrity_check` | Sin violaciones / `ok` |
| `UNIQUE(doctor_id, slot_start)` | Slot duplicado mismo doctor/hora **rechazado** |
| CHECK sin WhatsApp | `notify_channel`/`preferred_channel`/`channel='whatsapp'` **rechazado** en appointments, patients, waitlist, conversations, notification_jobs y notification_templates (la palabra solo aparece en comentarios) |
| Estado de cita inventado | Rechazado por CHECK (8 estados del contrato) |
| Hashes demo | Los 3 verifican PBKDF2-HMAC-SHA256, 100 000 iter, salt 16 B, hash 32 B, formato `pbkdf2$100000$saltB64$hashB64`, contra `DemoAdmin2026!` / `DemoSuper2026!` / `DemoDoctor2026!`; coincide con `worker/auth/password.ts` (agente 4) |
| Dedupe jobs | `idempotency_key` duplicada en `notification_jobs` **rechazada** (UNIQUE) |

Advertencia de idempotencia: `CREATE TABLE IF NOT EXISTS` +
`INSERT OR IGNORE` significa que re-aplicar **no actualiza** filas ni
columnas ya sembradas. Todo parche al seed (ver sección final) exige base
nueva o `UPDATE` explícito; editar el `.sql` solo no cambia una D1 ya
sembrada.

## Columnas que usarán agentes 3/4/6/7

| Área | Estado en esquema | Observación |
|---|---|---|
| `sessions` (ag. 4) | ✅ `id, user_id, tenant_id, token_hash UNIQUE, expires_at, revoked_at, last_seen_at, ip_hash, user_agent, created_at` | Agente 4 inserta solo `id/user_id/token_hash/expires_at/created_at` y lee `revoked_at`: compatible. `tenant_id` queda NULL siempre (no lo puebla) y `last_seen_at/ip_hash/user_agent` sin uso: poblar `tenant_id` desde el usuario si algún día se filtra por él; no hay `updated_at` (no hace falta) |
| `notification_jobs` dedupe (ag. 3/7) | ✅ `idempotency_key TEXT UNIQUE`, `attempts/max_attempts`, `locked_at`, `scheduled_at`, `status pending/processing/sent/failed/cancelled` | **No existe `dedupe_key`**: agente 7 (`templates.ts:dedupeJobs`) espera `dedupe_key/dedupeKey` en memoria y su `notificationDedupeKey` usa solo la fecha, mientras agente 3 graba `idempotency_key = cita:kind:canal:scheduledAt` completo. El cron debe mapear `dedupe_key := idempotency_key` o unificar la semántica; si no, el dedupe en memoria no deduplica nada de la DB |
| `conversations.ai_paused` (ag. 6/7) | ✅ `ai_paused` + `ai_enabled`, `external_id` único por tenant+canal, `unread_count`, `assigned_user_id` | Riesgo semántico: dos banderas. Definir canónica: **`ai_paused=1` bloquea la IA**; `ai_enabled` = interruptor general. El webhook (ag. 7) debe checar ambas (`ai_enabled=1 AND ai_paused=0`) |
| `payments` tipo ingreso/egreso (ag. 6) | ❌ **No existe** `direction`/`type`/`kind`/`category`/`concept`; `amount_cents >= 0` impide egreso negativo | Hoy todo pago es ingreso implícito y `finance/summary` suma todo `paid`. Ver hallazgo 3 |
| `settings` claves | ✅ PK `(tenant_id,key)`, `value` JSON, `is_public`; seed: `site/faq/privacy` públicos, `automations/ai-settings` privados | Falta clave `booking` que lee agente 3 (cae a defaults 120 min/15 min/60 días: funciona, pero mejor sembrarla explícita). Formas incompatibles: ver hallazgo 5 |
| `integrations.encrypted_config` (ag. 7) | ✅ `encrypted_config` (NULL en seed), `config_json` no sensible, `last_tested_at/last_error`, UNIQUE `(tenant_id,provider)` | Sin `doctor_id`: una sola fila por tenant+provider, insuficiente para tokens OAuth por doctora. Formato de cifrado sin definir en DB (agente 7 usa `v1.<ivB64>.<ctB64>` AES-GCM en Google: documentarlo como formato único). Provider en DB es `meta_messenger`; la API admin expone `messenger`: mapear, no mezclar |
| `external_busy_slots` (ag. 3/7) | ✅ `id, tenant_id, doctor_id, starts_at, ends_at, source='google_calendar'` (único valor), `external_id NOT NULL`, UNIQUE `(doctor_id,external_id)` | Sin `clinic_id` ni `updated_at` (aceptable). Agente 3 lo lee bien (`starts_at/ends_at`); agente 7 lo escribe mal: ver hallazgo 2 |

## Hallazgos y recomendación exacta para el coordinador

### 1. 🔴 Agente 6 (admin) usa nombres que no existen: `start_at/end_at/active`

El esquema canónico es `starts_at/ends_at/is_active` (agentes 2 y 3 ya lo
usan). `worker/routes/admin.ts` usa `start_at/end_at` en dashboard, lista y
detalle de citas, pacientes, finanzas (`expectedThisMonth`) y bloqueos, y
`active` en servicios. Consecuencias verificadas contra el esquema:

- Crear cita admin: `insertStmt` descarta `start_at/end_at` por no existir →
  `starts_at NOT NULL` falla y el `catch` lo disfraza de **409 "horario
  ocupado"** siempre.
- Reagendar: pone `starts_at` pero `end_at` se descarta → `ends_at` queda
  viejo (duración corrupta).
- Dashboard/finanzas: `scalar()` traga el error → métricas en **0**
  silenciosas. Lista de citas ordenada por `a.start_at`: error sin atrapar.
- Servicios: `active/show_price/buffer_minutes` se descartan;
  `price_cents: null` inicial viola NOT NULL (crear servicio sin precio
  truena); "desactivar" al borrar con historial actualiza solo `updated_at`
  y responde `deactivated:true` **sin desactivar nada**.
- `knowledge_base`: inserta `title/content/active` pero `answer` es NOT NULL
  → truena (verificado). Debe mapear `answer = content`, `is_active`.
- `business-hours` PUT: día cerrado inserta `open_time/close_time NULL`
  (NOT NULL, verificado que truena) y el reemplazo borra por
  `(tenant,clínica,doctor,día)`, lo que **destruye el turno partido**
  (09–14 y 16–19): la segunda fila borra la primera. Debe reemplazar el
  conjunto completo del día o usar `is_active=0` para cerrado.

**Recomendación:** agente 6 alinea a `starts_at/ends_at/is_active/
buffer_before_minutes/buffer_after_minutes`, `price_cents` default `0` (nunca
NULL), `answer` en KB y PUT de horarios que preserve múltiples bloques por
día. **Sin cambio de esquema.**

### 2. 🔴 Agente 7 (Google) espera tabla y valores que no existen

`worker/integrations/google-calendar.ts` espera
`google_calendar_connections(id, tenant_id, doctor_id, calendar_id,
access_token_encrypted, refresh_token_encrypted, token_expires_at, …)` —
**tabla inexistente** — y escribe `external_busy_slots` con
`start_at/end_at/source='google'` sin `external_id`. Contra el esquema real:
`source='google'` viola el CHECK (verificado), `starts_at/ends_at` quedan
sin valor (NOT NULL) y `external_id` es NOT NULL (verificado); el `DELETE …
source='google'` no borra nada, así que el espejo nunca limpia. Además
freeBusy de Google no da id por bloque ocupado: no hay `external_id` natural.

**Recomendación (elegir una, no ambas):**
a) Migración `0002` con `google_calendar_connections` (UNIQUE
`(tenant_id,doctor_id)`, tokens cifrados, `calendar_id`, `token_expires_at`)
— correcta para SaaS multidoctora; o
b) agente 7 reescribe a `integrations.encrypted_config` +
`doctors.google_calendar_id` — solo sirve para **una** doctora por tenant.
En ambos casos agente 7 debe usar `starts_at/ends_at`,
`source='google_calendar'` y `external_id` sintético determinista
(p. ej. hash de `doctor_id+starts_at+ends_at`). `appointments.google_event_id`
y `doctors.google_calendar_id` sí existen. ✅

### 3. 🟠 `payments`: falta tipo ingreso/egreso

**Recomendación:** migración `0002`:
`direction TEXT NOT NULL DEFAULT 'income' CHECK (direction IN
('income','expense'))`, más `category TEXT` y `concept TEXT` (para egresos
sin cita), índice `(tenant_id, direction, paid_at)`. Mantener
`amount_cents >= 0` (el signo lo da `direction`). Agente 6: POST acepta
`direction`, `finance/summary` suma ingresos y egresos por separado y
reporta neto. Seed actual queda como `income` por el default. Nota menor:
admin excluye `mercado_pago` de su whitelist de métodos aunque el CHECK lo
acepta, y consulta `status='completed'` que el CHECK no permite insertar
(inofensivo en SELECT, confuso).

### 4. 🟠 Conversaciones/mensajes: valores fuera de CHECK

- Admin `pause-ai` pone `conversations.status='human'`: CHECK solo permite
  `open/pending/closed` (verificado que truena) → pausar IA falla entero,
  incluido `ai_paused`. Quitar ese campo; pausar = solo `ai_paused`
  (+`ai_enabled` según definición del hallazgo de columnas).
- Admin `reply` inserta `sender/text/updated_at` (se descartan; canónico
  `sender_type='human'`, `body`) y `status='queued'/'queued_test'`: CHECK de
  `messages.status` es `received/sent/delivered/read/failed` (verificado que
  truena). Si se quiere cola honesta de envío, `0002` debe recrear la tabla
  agregando `'queued'` al CHECK (SQLite no altera CHECK in situ); si no,
  guardar como `sent` solo cuando el canal confirme y usar
  `notification_jobs` como cola.

### 5. 🟠 Settings/plantillas: claves presentes, formas incompatibles

- `automations`: seed es objeto `{confirmation:{…},reminder24h:{…}}`; admin
  espera **arreglo** y si no, devuelve defaults ignorando el seed. Unificar
  a arreglo con claves `confirmation/reminder_24h/reminder_2h` (las del
  admin y del `kind` de agente 3).
- `ai-settings`: seed trae `enabled:false` + `rules`; admin mezcla sobre
  defaults con `enabled:true`, `greeting/fallbackMessage/canBook…`. La IA
  queda apagada por seed aunque la UI sugiera lo contrario: decidir el
  default y sembrar la forma completa que lee el admin.
- Plantillas: seed trae `appointment_confirmation/reminder/cancelled` con
  variables `{{date}}/{{time}}/{{code}}`; agente 3 también encola
  `appointment_rescheduled` (**no está en seed**; solo existe como default en
  código de agente 7) con variables tipo `{{appointment_date}}/
  {{appointment_code}}`. Sembrar `appointment_rescheduled` (email+Messenger)
  y unificar nombres de variables entre seed, defaults y payload del job.
- Admin `PUT /templates` escribe settings `templates`, pero `GET` prefiere la
  tabla `notification_templates` si tiene filas (el seed las tiene) → las
  ediciones **nunca se ven**. PUT debe escribir la tabla.
- Sembrar settings `booking` explícito:
  `{"minLeadMinutes":120,"slotMinutes":15,"horizonDays":60}` privado.

### 6. 🟡 Riesgos menores de esquema (decidir, no bloquean MVP)

- **Consistencia tenant:** no hay FK compuestas; una cita podría referenciar
  doctor/clínica/servicio/paciente de otro tenant si la app no valida
  (agentes 3 y 6 sí validan). Igual `sessions.tenant_id` vs usuario y
  `appointment_slots.tenant_id` vs cita. Endurecer en `0002` con
  `UNIQUE(id,tenant_id)` + FK compuestas solo si se quiere garantía en DB.
- `users.email` UNIQUE global: el mismo correo no puede existir en dos
  tenants (decisión SaaS consciente o cambiar a UNIQUE `(tenant_id,email)`
  con cuidado para superadmin NULL).
- `patients` email único por tenant es sensible a mayúsculas; admin busca
  con `lower(email)` y agente 3 normaliza: normalizar siempre al insertar.
- `services.duration_minutes % 15 = 0` y buffers %15, pero admin acepta
  desde 5 min: validar múltiplos de 15 en admin o el INSERT truena.
  `doctors.slot_minutes` permite 5/10/20/30/60 contra el slot fijo de 15 del
  contrato: fijar 15 o documentar que `appointment_slots` sigue el
  `slotMinutes` de settings `booking`.
- `business_hours.open_time` GLOB acepta `24:00`–`29:59`: validar en app.
- `appointments.manage_token_hash` demo es texto tipo `demo-hash-token-1`,
  no un hash real: los enlaces demo de gestión no resolverán (el lookup
  hashea el token). Etiquetado demo, aceptable; no prometer demo de
  `/manage` con esas citas.
- `integrations.status='configured_not_verified'` que devuelve admin no
  está en el CHECK: hoy no se persiste; si se persiste, truena.

## Seed: datos reales y secretos

✅ Limpio en su forma actual: correos solo `@demo.panditomedical.ai`,
teléfonos `462 000 0000`–`0005`, pacientes "Paciente Demo Uno…Cinco", PSID y
tokens demo ficticios, sin patrones de secreto (sin `sk-`, `EAA…`, llaves
privadas, etc.), `encrypted_config` NULL en las 5 integraciones y
`config_json` solo con notas que nombran variables de entorno. Las únicas
contraseñas son las demo documentadas, guardadas como hash. Nada clínico ni
diagnósticos. Esto cambia solo con el parche siguiente, que introduce datos
públicos reales de forma intencional.

## Parche seed: tenant real Ginecología Integral Gto

Dato confirmado por el coordinador (corrección aplicada; se descartan
teléfono, correo y username de otra página: **no** van en el seed):
nombre **Ginecología Integral Gto**, `page_id` **1121622451045438**, sin
tel/correo/username. Filas exactas a parchear en `seed-demo.sql`
(recordatorio: en una D1 ya sembrada hay que aplicar `UPDATE`, el
`INSERT OR IGNORE` no actualiza):

1. **`tenants` (`tenant-demo`)**: `name = 'Ginecología Integral Gto'`.
   Mantener `id='tenant-demo'`, `slug='demo'`, `is_demo=1`,
   `timezone='America/Mexico_City'` hasta confirmar slug definitivo y salida
   de demo.
2. **`clinics` (`clinic-demo`)**: `name = 'Ginecología Integral Gto'`,
   `phone = NULL`, `email = NULL` (quitar los ficticios `462 000 0000` /
   `hola@demo…` para no publicar datos falsos junto al nombre real).
   `address/city/state/postal_code`: dejar NULL hasta confirmar dirección
   (hoy dice "Dirección demo editable, Col. Centro", Irapuato, 36500).
3. **`settings` (`tenant-demo`,`site`)**: `name` y `clinicName` =
   `"Ginecología Integral Gto"`, `phone: ""`, `email: ""`, `address: ""`,
   `city: ""`, agregar `"facebookPageId": "1121622451045438"` y
   `messengerUrl: "https://m.me/1121622451045438"` (sin username, el enlace
   por page_id es la vía). Mantener `demo:true` y el disclaimer mientras
   doctora/horarios/servicios sigan demo; ajustar tagline/about que dicen
   "consultorio demo" cuando se confirmen textos.
4. **`integrations` (`int-demo-messenger`)**: `config_json =
   {"page_id":"1121622451045438","page_name":"Ginecología Integral Gto",
   "note":"Configura META_PAGE_ACCESS_TOKEN en Worker Secrets"}`,
   `status='not_configured'`, `encrypted_config=NULL` (el page_id es
   identificador público, no secreto; el token jamás va en seed).

Filas que **siguen demo** y no deben presentarse como reales: `doctors`
(Dra. Demo Ejemplo), usuarios demo, servicios/precios, horarios, pacientes,
citas, pagos, y textos de `faq`/`privacy`/`knowledge_base` (la KB de
ubicación afirma Irapuato y la de horarios/pagos afirma datos demo:
parchearlas o mantenerlas etiquetadas demo).

**Por confirmar con Pandito/la doctora antes de salir de demo:** nombre,
especialidad, cédula y foto de la doctora; dirección completa, ciudad y CP;
teléfono, correo y username de la página (hoy: ninguno); horarios reales
por día; servicios reales con precio, duración y buffers; formas de pago;
aviso de privacidad real; slug definitivo del tenant y si `is_demo` se
apaga.
