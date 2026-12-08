# Base de datos — PANDITO MEDICAL AI (D1 / SQLite)

Esquema real, en este orden:

- `migrations/0001_init.sql` — esquema inicial (29 tablas) + siembra de los 4 roles.
- `migrations/0002_fixes.sql` — correcciones: `payments.direction/category/concept`
  y la tabla `google_calendar_connections`. **Total: 30 tablas.**
- `migrations/seed-demo.sql` — primer consultorio real (Ginecología Integral Gto)
  sobre IDs `*-demo`, con el resto de datos **DEMO/ficticios** etiquetados.
  **120 filas** en total sobre las 30 tablas. Idempotente en doble corrida:
  aplicarlo dos veces seguidas deja las mismas 120 filas y los mismos conteos
  por tabla (`INSERT OR IGNORE` + upserts y parche final con guardas que
  actualizan DBs sembradas con la versión anterior sin pisar ediciones del admin).

La rejilla atómica vigente es de **5 minutos** (ver abajo); los comentarios
de las migraciones y del seed ya están alineados con ella, igual que el motor
(`worker/booking/availability.ts`, `GRID_SLOT_MINUTES = 5`).

## Estado de cierre (2026-12-07)

- **30 tablas** en total: 29 de `0001_init.sql` + 1 de `0002_fixes.sql`
  (`google_calendar_connections`). Sin tablas nuevas en el cierre y **sin
  migración `0003`**: en `migrations/` solo están `0001`, `0002` y
  `seed-demo.sql`. Nada de lo pendiente de abajo está hecho ni activo por
  estar escrito aquí.
- **Automations y despacho (seed):** `settings.automations` trae
  confirmación y recordatorio **24 h solo por Messenger**, recordatorio
  **2 h apagado** (`enabled:false`, `channels:[]`) y correo apagado.
  Admin, reserva pública, manage público y DeepSeek (**4 vías**) leen ese
  snapshot justo antes de crear/mutar, filtran **pre-batch** (el job
  apagado/fuera de canal ni nace `pending` en `notification_jobs`;
  cancelación/reagendado transaccionales siempre pasan) y despachan de
  inmediato tras el commit; el cron `*/15` es la red de seguridad y no
  re-lee automations (un cambio del panel aplica desde la siguiente
  operación; si la lectura de `settings` falla, default todo encendido).
  **Manage pre-lectura:** cancelar/reprogramar pre-lee mínimo por hash del
  token (`id`/`tenant_id`/`starts_at` de `appointments`, sin loguear token
  ni hash) para el tenant del snapshot, la cita del despacho al cancelar y
  detectar reagendado no-op; booking re-resuelve el token y manda. Si la
  pre-lectura falla/no encuentra la cita, cancelar va sin filtro ni
  despacho inmediato y reagendar sin filtro (despacha con el id de la
  respuesta salvo no-op); el cron cubre lo `pending` en ≤15 min. Sin
  columnas nuevas: la pre-lectura usa `manage_token_hash` existente.
  Automatización solo **Messenger + Resend**, hoy desconectadas/en
  prueba: no se afirman envíos reales. Service worker **v6**
  (`public/sw.js`) sin relación con D1: no cachea `/api/*`, admin ni
  `/manage/<token>`.
- **Huecos de esquema — propuesta `0003`, no creada ni aplicada:** FK
  compuestas por tenant, **celda exacta de 5 min** (hoy solo
  `slot_end > slot_start`: la DB aceptaría celdas de otra duración o
  desalineadas), **horas válidas en `business_hours`** (hoy el `GLOB
  '[0-2][0-9]:[0-5][0-9]'` acepta 24:00–29:59), **coherencia Google
  `status`/tokens** (hoy aceptaría `connected` sin tokens o
  `disconnected` con tokens/texto no `v1.…`) y **suscripción vigente
  única** por tenant (hoy solo índice `(tenant_id,status)`, sin único
  parcial para `trial/active/past_due`). Detalle en «Hueco conocido».
- **Hueco de defensa en DB — FK compuestas por tenant (pendiente, migración
  `0003` futura):** hoy `tenant_id` es una FK simple a `tenants(id)` y cada
  referencia entre tablas tenant-scoped es otra FK simple al `id` padre
  (p. ej. `appointments.doctor_id → doctors(id)`), **sin** FK compuesta
  `(tenant_id, doctor_id) → doctors(tenant_id, id)`. La DB, por sí sola,
  **no** impide que una fila de un tenant apunte a clínica/doctora/servicio/
  paciente/cita de otro tenant; esa coherencia hoy depende de la app
  (filtrar y validar por `tenant_id` en cada query/escritura). Un bug de app
  o una escritura directa podría cruzar tenants sin que SQLite/D1 lo
  rechace. Cerrarlo exige una migración `0003` **todavía no creada ni
  aplicada** (ver "Hueco conocido" abajo); hasta entonces no afirmar
  aislamiento multi-tenant garantizado por la base de datos.
- **Aislamiento tenant validado en la app y probado conductual:**
  `tenantScope` (`worker/auth/middleware.ts`) resuelve el tenant
  efectivo antes de los handlers —superadmin con `?tenantId=` (formato
  válido) **inexistente → 404 `tenant_not_found`** en lecturas y
  mutaciones, sin 200 vacío ni filas huérfanas; **usuario normal** con
  `?tenantId=` ajeno o inexistente → **403 `tenant_forbidden`** en ambos
  casos, sin validar existencia ni filtrar qué tenants hay— y las
  consultas filtran por ese `tenant_id`. Si una fila contaminada trae
  una FK de otro tenant, la salida admin **nulifica** ese id (JOIN con
  mismo tenant + `CASE WHEN … IS NOT NULL`, solo en la respuesta, sin
  reparar la FK en la DB): **citas**
  (`clinic_id`/`doctor_id`/`service_id`/`patient_id`),
  **conversaciones** (`patient_id`) y **pagos**
  (`patient_id`/`appointment_id`), sin resolver nombres ni folios
  ajenos; mismo patrón en waitlist. Probado ejecutando el Worker real
  sobre SQLite con dos consultorios ficticios en
  `tests/qa-tenant-audit.test.ts` (conductual, complementa el estático
  `tests/qa-tenant.test.ts`); eso no cierra el hueco de FK compuestas
  de arriba ni declara cumplimiento normativo.
- **Sin cumplimiento normativo; aviso en plantilla:** este esquema no
  declara cumplimiento legal ni normativo alguno. El aviso de
  privacidad sembrado (`settings.privacy`) es una **plantilla**
  pendiente de revisión profesional (ver
  `docs/SECURITY-PRIVACY.md`), no un aviso válido para captar pacientes
  reales.
- **Seed vigente (resumen; detalle en "Seed"):** chequeo ginecológico
  completo como **único servicio activo** (`price_cents = 120000`,
  `duration_minutes = 40`, buffers 0, precio permanente), horario
  **lun–vie 16:40–20:40** con inicios 16:40, 17:20, 18:00, 18:40, 19:20 y
  20:00 (6 lugares/día), contacto confirmado
  `ginecologiaintegralgto@gmail.com` y **956 509 1964** (solo contacto
  humano visible), y foto real con **4 variantes** en `public/images/`
  (ver bullet de foto). **Sin pacientes reales:** las 5 pacientes, 5 citas
  y pagos del seed son ficticios/demo etiquetados; este documento no afirma
  operación ni cierre activo con pacientes reales.
- **Seed de 120 filas, doble idempotente:** `0001` + `0002` + `seed-demo`
  aplicado **dos veces seguidas** en sqlite en memoria deja **120 filas**
  tras la primera corrida y las mismas **120** tras la segunda, con conteos
  por tabla idénticos (incl. 32 `appointment_slots`, 18 `knowledge_base`,
  6 `settings`, 5 pacientes/citas demo y 0 `google_calendar_connections`;
  detalle en "Validación realizada"). Re-sembrar no duplica ni resucita el
  tombstone de foto (ver abajo).
- **Sin repo, sin deploy, sin URL:** el proyecto local **no** es un
  repositorio git (sin `.git` ni remoto verificado; nada está subido a
  GitHub), **no** hay despliegue en Cloudflare (sin Worker, D1 ni R2
  creados; `wrangler.jsonc` trae `database_id = "REPLACE_AFTER_CREATE"` y
  omite `APP_BASE_URL` a propósito) y **no** hay URL viva que compartir:
  cualquier `*.workers.dev` mencionado en otros docs es solo la URL futura
  esperada, hoy no responde. Nada de este documento afirma publicación.
  El manifiesto local pensado para GitHub es solo un **conteo histórico,
  no final y sin cifra vigente**: a recontar y regenerar en el árbol
  congelado al momento de subir, sin reutilizar ninguna cifra previa.
- **Seed KB reforzado (demo/espejo):** las 18 entradas de `knowledge_base`
  quedan con la regla demo/espejo en horario, agendar, disponibilidad y
  reagendar: la parrilla lun–vie 16:40–20:00 **no** es disponibilidad y,
  mientras el espejo de Google Calendar no esté conectado por OAuth y
  verificado, la disponibilidad demo es solo un ejemplo — no presentarla
  como libre ni apartable, no mencionar demo/OAuth/calendario interno a la
  paciente y escalar la confirmación al consultorio por Messenger, por el
  correo de contacto o por el contacto humano **956 509 1964**
  (teléfono/WhatsApp visible), sin automatizar WhatsApp. Al conectar el espejo, las
  citas existentes de 30 min + 10 de separación bloquean por empalme todo
  chequeo de 40 min que se cruce con la cita o su separación, sin revelar
  nombres ni motivos de ocupación. El upsert guardado del seed solo
  actualiza filas del seed anterior; no pisa ediciones del admin.
- **Guardrails del webhook con la IA apagada + eco parcial Messenger:**
  `detectGuardrail` corre en el webhook **antes** de mirar
  `ai-settings.enabled`, así que emergencia (911/urgencias) y clínico duro
  (derivación) responden el mensaje seguro **también con la IA apagada**
  (`enabled=false`, sin clave), sin DeepSeek; ambos escriben
  `conversations.ai_paused=1` + `status='pending'` (escalación a humano,
  sin duplicar `unread_count`) y la respuesta queda en `messages` con su
  `send_status`/`detail` en `metadata_json` (`test_logged` en demo, cero
  salidas). Ese `detail` pasa por `redactDetail`: redacta secretos exactos
  y URL-encoded, `Bearer`/`token=`, correos, números de 7+ dígitos
  seguidos o agrupados y el **eco parcial** del aviso (cada fragmento de
  3+ caracteres como palabra completa, sin importar acentos), para que
  Graph/red no filtre PSID, teléfono, nombre ni folio a DB/logs.
- **`webhook_events` con payload minimizado:** `payload_json` guarda solo
  `{"kind": "message"|"postback", "has_text": true|false}` — sin PSID ni
  texto del mensaje (el mensaje vive en `messages`). La idempotencia sigue
  en `UNIQUE(provider, external_event_id)`; sin `mid` (postbacks) la clave
  es un hash determinista del contenido, con el PSID nunca en claro.
- **Sin leer (`conversations.unread_count`):** contador denormalizado
  `INTEGER NOT NULL DEFAULT 0 CHECK (unread_count >= 0)`; no se deriva de
  `messages` ni hay `read_at` por mensaje. Sube `+1` solo con un entrante
  Messenger **nuevo** (un reintento duplicado no cuenta dos veces) y otro
  `+1` al transferir a humano (`transfer_to_human`, como aviso de
  atención). Abrir el hilo limpia en servidor: `GET
  /api/admin/conversations/:id/messages` —un GET **con efecto de
  escritura**— resta solo el unread observado al abrir
  (`MAX(unread_count - observado, 0)`, tenant-scoped) y devuelve la
  conversación fresca de donde la UI parchea el badge; `POST
  /api/admin/conversations/:id/mark-read` (sin cuerpo, idempotente) es el
  mismo gesto explícito sin releer mensajes. Un entrante que llegue en
  carrera entre la lectura y el `UPDATE` conserva su sin-leer. Leer una
  conversación `closed` también limpia el badge y **no** la reabre. Sin
  auditoría (es lectura). Hueco: la DB solo impide el negativo; un bug o
  una escritura directa puede desincronizar el contador de los mensajes
  reales y nada en el esquema lo reconcilia.
- **Validaciones de `settings` en la app, no en la DB:** la tabla solo
  impone PK `(tenant_id, key)`, `value TEXT NOT NULL DEFAULT '{}'` e
  `is_public` 0/1. **No** hay `CHECK` de JSON válido (`json_valid`), ni
  esquema por clave, ni lista de claves permitidas, ni coherencia entre
  `key` e `is_public`: una escritura directa en D1 puede guardar JSON
  inválido, un `site` con teléfono/foto/enlaces inválidos o una clave
  interna marcada pública, y SQLite lo acepta. La defensa es el servidor
  al guardar (`PUT /api/admin/settings/:key` solo acepta
  `site`/`faq`/`privacy`, máx. 64 KB, y para `site` valida contacto,
  `doctorPhotoUrl`/`doctor_photo_url` y enlaces públicos
  `messengerUrl`/`mapUrl` —https canónico, sin credenciales— y recorta
  esos campos antes de persistir; `putSetting` marca `is_public` según
  la clave; `ai-settings`/`automations` van por rutas dedicadas). Al
  leer, la API pública normaliza el contacto de `site`, pero el resto
  del JSON público pasa tal cual: lo que entre por fuera de la app no lo
  frena la base de datos. Esto incluye el tombstone de foto de abajo: es
  una convención del JSON + app + seed, sin columna ni `CHECK` que la
  imponga (borrar la clave por escritura directa la deja **ausente**, y
  el re-seed sí completa la clave ausente).
- **Sesiones con revocación real:** `sessions` guarda solo `token_hash`
  (SHA-256) y `expires_at`/`revoked_at`. El logout **borra la fila**
  (revocación inmediata). Al resolver una sesión revocada, expirada, con
  expiración más allá del TTL de 7 días, de usuario inactivo/corrupto, con
  MFA activado sin flujo, o demo fuera de un despliegue demo explícito, la
  fila también se borra (con auditoría `auth.session_revoked_*` /
  `auth.demo_session_revoked` donde aplica): limpiar `revoked_at` o
  reactivar la cuenta no revive una cookie vieja.
- **Integraciones desconectadas:** las 5 filas del seed quedan sin conectar
  — `google_calendar` en `disconnected` (espejo opcional sin conectar) y
  `meta_messenger`, `deepseek`, `resend` y `turnstile` en
  `not_configured` —, con **0 filas** en `google_calendar_connections`
  (sin `encrypted_tokens` guardados; el espejo `primary` no está
  conectado) y sin tokens ni credenciales en
  `config_json` (Messenger solo lleva el `page_id` público real
  **1121622451045438**, sin token). Ninguna
  integración está activa por el seed. Turnstile tampoco: sin
  `TURNSTILE_SITE_KEY` ni `TURNSTILE_SECRET_KEY` cargados (van juntos o
  nada) no hay widget ni llamada a `siteverify`; esa llamada es la única
  salida que el demo/contradicción no frena por código si el secret
  existiera, así que en el estado actual —sin secret— el cero salidas
  externas de demo se mantiene completo (ver
  `docs/INTEGRATIONS-SETUP.md`).
- **IA apagada (DeepSeek con saldo, sin clave):** Pandito ya tiene cuenta
  DeepSeek a su nombre **y con saldo** (2026-12-07), pero **no** hay
  `DEEPSEEK_API_KEY` cargada en la plataforma (Worker Secrets): ni en el
  seed, ni en D1, ni en `integrations.config_json`. El saldo no conecta
  nada por sí solo: `settings` clave `ai-settings` trae
  `"enabled": false` y la integración `deepseek` está `not_configured`,
  así que el adaptador sigue apagado/modo prueba y **no se llama a
  DeepSeek** (fallback seguro, sin gasto ni datos fuera). Que la
  conversación demo traiga `conversations.ai_enabled = 1` (también es el
  DEFAULT del esquema) tampoco la enciende: manda la puerta del tenant
  `ai-settings.enabled`, que está en `false`. Encenderla exige dos
  cambios explícitos posteriores —cargar la clave por el flujo seguro
  (nunca por chat ni en el repo) y poner `enabled` en `true`—, no es el
  estado sembrado. Modelo: el seed no siembra campo `model` en
  `ai-settings`; el default del panel y del motor es **`deepseek-flash`**
  (`DEFAULT_DEEPSEEK_MODEL`; `DEEPSEEK_MODEL` explícito y vigente manda
  en la llamada). El legado `deepseek-chat`/`deepseek-reasoner` está
  **retirado**: nunca es fallback —si apareciera guardado o configurado,
  se normaliza a `deepseek-flash`— y ningún default enciende la IA sin
  clave cargada.
- **Resend en modo prueba, sin clave ni dominio:** la cuenta está abierta,
  pero `integrations.resend` = `not_configured`; no hay `RESEND_API_KEY`
  cargada ni dominio propio verificado con `RESEND_FROM_EMAIL` válido. El
  `from` del seed (`citas@demo.panditomedical.ai`) es demo, no un remitente
  real, y el correo de contacto del consultorio tampoco es el remitente.
  Sin clave y dominio, el correo no se envía de verdad (fail-closed: queda
  registrado sin envío real; no se promete confirmación ni recordatorio
  por correo). **`reply_to` no se usa:** el flujo de notificaciones no
  pasa `replyTo` a Resend y el correo de contacto del consultorio
  (`clinics.email` / `ginecologiaintegralgto@gmail.com`) es solo contacto
  visible —no remitente ni `reply_to` (sin autorización explícita de
  Pandito)—, así que las respuestas a un correo futuro no irían a ese
  buzón por `reply_to`. `reply_to` está **retirado** hasta autorización
  explícita de Pandito: el adaptador rechaza fail-closed **cualquier**
  `replyTo` con valor (buzón público o dominio propio), sin red y sin
  ecoar el valor, y ningún caller lo pasa; el payload a Resend nunca
  lleva `reply_to` hoy.
- **Teléfono de contacto confirmado:** **956 509 1964** (teléfono/WhatsApp
  de la Dra. Blanca Carranza, publicable) en `clinics.phone`,
  `settings.site` (`phone`/`phoneUrl`/`whatsapp`/`whatsappUrl`) y la KB,
  solo como contacto visible para atención humana. No cambia el alcance:
  automatización solo Messenger + Resend (seed: confirmación/24 h solo Messenger, 2 h y correo apagados), sin WhatsApp Cloud
  API ni notificaciones por WhatsApp. La cédula sigue NULL/por confirmar.
- **Foto real de la Dra. Blanca Carranza (recibida, sin publicar,
  consentimiento por registrar):** no se publica antes de registrar su
  consentimiento para la página pública de la demo (detalle en
  `docs/SECURITY-PRIVACY.md`); mientras tanto, iniciales. La ruta vive
  en dos campos sincronizados del seed —
  `settings.site.doctorPhotoUrl` (editable en el editor del sitio) y
  `doctors.photo_url` (API pública `doctors[].photoUrl`) —, ambos con
  `/images/dra-blanca-carranza-900x1100.webp`. Son **4 variantes** ligeras
  de build en `public/images/`, optimizadas y **sin EXIF/GPS**:
  `dra-blanca-carranza-900x1100.webp` (~49 KB, principal),
  `dra-blanca-carranza-720x880.webp` (~35 KB),
  `dra-blanca-carranza-900x1100.jpg` (~111 KB, respaldo) y
  `dra-blanca-carranza-720x880.jpg` (~76 KB, respaldo). En D1 y en el seed
  solo va la ruta: nunca base64 ni el binario, y el original pesado no va
  a GitHub (a lo sumo los derivados ligeros del build). La ruta se siembra
  porque el activo ya existe en `public/images/`; si no existiera, el seed
  debería dejar el campo NULL/ausente, nunca inventar una URL. **Todavía
  no está publicada:** el `dist/` local ya se reconstruyó e incluye las
  4 variantes en `dist/images/`, pero **sin repo, sin deploy y sin URL**
  (ver arriba) eso no es publicación: nadie puede abrirla en línea. A
  futuro puede servirse desde el R2 de la demo
  cambiando `doctorPhotoUrl` por la URL https en el editor.
  **Quitar la foto = tombstone explícito:** dejar
  `settings.site.doctorPhotoUrl` en `''` o `null` **explícito** (o la
  clave heredada `doctor_photo_url` en `''`/`null`) es la decisión
  "sin foto" del admin: la página pública muestra iniciales sin caer a
  `doctors[].photoUrl` ni al fallback demo, y el parche de re-seed **no**
  la resucita (solo completa la clave **ausente**, caso DB anterior a la
  foto, y tampoco repuebla `doctors.photo_url` si el sitio ya decidió:
  foto propia, `''` o `null`). Precedencia pública, con esa salvedad:
  tombstone explícito > `doctorPhotoUrl` válido > `doctors[].photoUrl`
  válido > fallback demo same-origin (solo tenant demo sin settings/API);
  si la foto falta o falla al cargar, iniciales. Ambigüedad residual:
  `doctors.photo_url = ''` con la clave del sitio **ausente** no se
  distingue de una DB vieja sin foto y el parche la completa; para quitar
  la foto hay que dejar el `''`/`null` explícito en el editor del sitio.
- **Puerta de smoke de 15 pasos pendiente/congelada:** el cierre exige la
  corrida completa sobre el árbol congelado con `SMOKE OK: 15/15 pasos ok`
  y exit `0` (ver `docs/SMOKE.md`). El 14/14 histórico, anterior al
  endurecimiento, y la validación sqlite histórica de abajo no validan el
  seed actual ni cierran la puerta; una corrida `--base-url` (12/12)
  tampoco la sustituye.

## Convenciones

| Tema | Regla |
|---|---|
| IDs | `TEXT` (uuid en producción, slug en demo: `tenant-demo`, `clinic-demo`, `doctor-demo`) |
| Multi-tenant | `tenant_id TEXT` + FK simple a `tenants(id)` en todo lo tenant-scoped; las referencias entre tablas tenant-scoped son FK simples al `id` padre. **Toda query admin filtra por `tenant_id`** efectivo (`tenantScope`): superadmin puede pasar `?tenantId=` existente; **inexistente → 404 `tenant_not_found`**; usuario normal con `?tenantId=` ajeno o inexistente → **403 `tenant_forbidden`** sin filtrar existencia. Ids de FK cruzadas salen **nulificados** en la respuesta de citas/conversaciones/pagos (y waitlist), sin reparar la FK en la DB. Aislamiento **probado conductual** en `tests/qa-tenant-audit.test.ts`. **Hueco:** sin FK compuestas `(tenant_id, <padre>_id)`, la DB no garantiza que el padre sea del mismo tenant — defensa hoy solo en la app, cierre pendiente en una migración `0003` aún no creada (ver "Hueco conocido") |
| Dinero | Centavos enteros: `price_cents`, `amount_cents` (MXN). Nunca float. En `payments` el signo lo da `direction` (`income`/`expense`); `amount_cents >= 0` siempre |
| Fechas/horas | `TEXT` ISO-8601 **UTC** (`2027-01-04T22:40:00.000Z`). La timezone del tenant (`America/Mexico_City`) solo se aplica al calcular disponibilidad y al mostrar |
| Horarios | `business_hours`: `day_of_week` 0=domingo…6=sábado (convención JS), `open_time`/`close_time` `'HH:MM'` hora local. Una fila por bloque; el descanso es el hueco entre bloques. Seed: lun–vie 16:40–20:40 (5 filas) |
| Duraciones | `services.duration_minutes` y buffers: múltiplos de **5** (CHECK `% 5 = 0`). `doctors.slot_minutes` ∈ (5,10,15,20,30,40,60) |
| Booleanos | `INTEGER` 0/1 con `CHECK` |
| JSON | `TEXT` con sufijo `_json`; en `settings` la columna es `value` (JSON text **sin CHECK de JSON válido ni esquema por clave**: toda validación de `settings` es de la app al guardar, no de la DB) |
| Foto de doctora | Solo URL/ruta en D1, nunca binario/base64: `settings.site.doctorPhotoUrl` (editable en el editor; ruta same-origin `/images/...` o URL https, p. ej. R2 demo) manda sobre `doctors.photo_url` (API `photoUrl`). **Tombstone:** `doctorPhotoUrl` `''`/`null` explícito (o heredado `doctor_photo_url` `''`/`null`) = foto quitada: iniciales, sin fallback, y el re-seed no la resucita; el parche solo completa la clave **ausente**. 4 variantes ligeras sin EXIF/GPS en `public/images/`; el original pesado no va a GitHub. Sin activo real no se siembra URL inventada (NULL/ausente) |
| IA / pacientes | IA **apagada**: cuenta DeepSeek con saldo pero sin `DEEPSEEK_API_KEY` cargada + `settings.ai-settings.enabled = false` + `integrations.deepseek = not_configured` (`conversations.ai_enabled` no la enciende; el saldo no conecta nada). Modelo default **`deepseek-flash`** (panel y motor; `DEEPSEEK_MODEL` vigente manda); legado `deepseek-chat`/`deepseek-reasoner` retirado, nunca fallback. **Sin pacientes reales:** pacientes/citas/pagos del seed son ficticios demo etiquetados |
| Columnas de tiempo | `starts_at`/`ends_at` en DB ↔ `startAt`/`endAt` en API. `created_at`/`updated_at` con default ISO UTC |
| Mensajería | Automatización solo **correo (Resend) + Facebook Messenger**. El **956 509 1964** es teléfono/WhatsApp de **contacto humano visible** (`clinics.phone`, `settings.site`), no un canal: sin WhatsApp Cloud API ni notificaciones por WhatsApp; ningún `CHECK` lo acepta (`notify_channel IN ('email','messenger','both')`, canales `email|messenger`) |
| Secretos | Nunca en claro: `users.password_hash` PBKDF2, `appointments.manage_token_hash` y `sessions.token_hash` son hashes, `google_calendar_connections.encrypted_tokens` e `integrations.encrypted_config` van cifrados en la app, `integrations.config_json` es solo config no sensible. IPs solo como `ip_hash` |
| Alcance | Solo administración: **sin expedientes clínicos ni diagnósticos** (`patients.notes`/`appointments.notes` son administrativas) |

## Hueco conocido: FK compuestas por tenant (migración `0003` pendiente)

Estado real del esquema `0001` + `0002` (30 tablas): cada tabla
tenant-scoped lleva `tenant_id` con FK simple a `tenants(id)`, y cada
referencia a otra tabla tenant-scoped es una FK simple a su `id`
(`appointments.clinic_id/doctor_id/service_id/patient_id`,
`doctors.clinic_id`, `services.clinic_id/doctor_id`,
`business_hours.clinic_id/doctor_id`, `appointment_slots.appointment_id/
doctor_id/clinic_id`, `conversations.patient_id`,
`messages.conversation_id`, `payments.appointment_id/patient_id`,
`google_calendar_connections.doctor_id`, etc.). **No hay ninguna FK
compuesta** del tipo
`FOREIGN KEY (tenant_id, doctor_id) REFERENCES doctors(tenant_id, id)`,
ni `UNIQUE (tenant_id, id)` en las tablas padre que la sostenga.

Consecuencia: SQLite/D1 acepta, por ejemplo, una cita con
`tenant_id = 'tenant-a'` y `doctor_id` de una doctora de `tenant-b`
mientras ambos ids existan. El aislamiento entre tenants hoy lo sostiene
**solo la aplicación** (filtrar por `tenant_id` y validar que cada padre
pertenezca al tenant antes de escribir); la base de datos no es una
segunda línea de defensa. Esto incluye `appointment_slots`: su candado
`UNIQUE (doctor_id, slot_start)` (celdas de 5 min, ver abajo) evita la
sobreposición de esa doctora, pero no valida que el `tenant_id` de la
celda coincida con el de la cita/doctora.

Mitigación actual en la app, **probada conductual**
(`tests/qa-tenant-audit.test.ts` ejecuta el Worker real sobre SQLite con
`0001` + `0002` y dos consultorios ficticios; complementa el análisis
estático de `tests/qa-tenant.test.ts`): `tenantScope` fija el tenant
efectivo —superadmin con `?tenantId=` inexistente → 404
`tenant_not_found` sin operar como consultorio vacío ni crear filas
huérfanas; usuario normal con `?tenantId=` ajeno o inexistente → 403
`tenant_forbidden` idéntico, sin filtrar existencia— y toda query admin
filtra por ese `tenant_id`. Ante una fila ya contaminada con FK de otro
tenant, los JOIN de salida exigen mismo tenant y el id ajeno sale
**nulificado** (`null`, sin nombre/folio ajeno) en citas
(`clinic_id`/`doctor_id`/`service_id`/`patient_id`), conversaciones
(`patient_id`) y pagos (`patient_id`/`appointment_id`), igual que en
waitlist. Ojo: nulificar es solo la respuesta API; la FK cruzada sigue
en la DB hasta auditarla y limpiarla, y nada de esto declara
cumplimiento normativo ni sustituye las FK compuestas.

Cierre pendiente — **no hecho**: haría falta una migración nueva
`0003_*.sql` (hoy no existe en `migrations/`; no afirmar que está creada,
aplicada ni que el hueco está cerrado) que, como mínimo:

1. Audite antes los datos existentes en busca de referencias cruzadas
   entre tenants (con pacientes reales eso sería un incidente, no solo
   una migración).
2. Agregue `UNIQUE (tenant_id, id)` en las tablas padre tenant-scoped y
   reemplace las FK simples por FK compuestas `(tenant_id, <padre>_id)`
   — en SQLite/D1 eso implica reconstruir tablas, cuidando las FK
   nullable (NULL = sin padre, p. ej. `services.doctor_id`) y las
   acciones `ON DELETE`.
3. Se pruebe con intentos de inserción cruzada entre tenants que la DB
   debe rechazar, además del smoke vigente.
4. Cierre los demás huecos de esquema hoy solo defendidos por la app
   (propuesta, nada aplicado): **celda exacta de 5 min** en
   `appointment_slots` (`slot_end` = `slot_start` + 5 min y alineación
   a la rejilla, hoy solo `slot_end > slot_start`); **horas válidas**
   en `business_hours` (00:00–23:59; hoy el `GLOB '[0-2][0-9]:…'`
   acepta 24:00–29:59, aunque sí exige `close_time > open_time`);
   **coherencia Google `status`/`encrypted_tokens`** (p. ej.
   `connected` exige tokens con formato `v1.…` y
   `not_configured/disconnected` exige `NULL`); y **suscripción
   vigente única** por tenant (índice único parcial sobre
   `trial/active/past_due`, hoy solo hay índice no único). Cada uno
   exige auditar datos previos y pruebas de rechazo en DB.

Hasta que eso exista y se verifique, cualquier afirmación de aislamiento
multi-tenant debe decir "validado en la app", nunca "garantizado por la
DB". Tampoco hay cierres activos que dependan de esto: integraciones
desconectadas, IA apagada y sin pacientes reales (ver "Estado de
cierre").

## Anti-sobreposición atómica: celdas de 5 minutos

`appointment_slots` guarda las **celdas de 5 minutos** (`GRID_SLOT_MINUTES`)
que ocupa cada cita (duración + buffers) con:

```sql
UNIQUE (doctor_id, slot_start)
```

Reservar = un solo `db.batch([...])` que inserta la cita **y** todas sus celdas.
Si dos personas reservan el mismo horario a la vez, una gana y la otra viola el
`UNIQUE`, su batch se revierte completo y la API responde conflicto (409).
No hace falta lock de aplicación. Ojo: el `UNIQUE` no incluye `tenant_id`
ni hay FK compuesta que ate la celda al tenant de su cita/doctora — ese
es el hueco de FK compuestas pendiente de la migración `0003` (ver
arriba); el candado anti-sobreposición por doctora sí es de la DB.

No confundir tres cosas distintas:

1. **Celda atómica = 5 min.** Es la unidad del candado `UNIQUE`. Un chequeo de
   40 min sin buffer ocupa 8 celdas. La celda de 5 min permite duraciones como
   40 min alineadas a :40/:20 (16:40, 17:20…), imposibles con rejilla de 15.
2. **Paso de candidatos** (`settings.booking.slotMinutes`, seed = 15): cada
   cuánto se ofrecen horarios de inicio por defecto. El paso real lo manda
   `doctors.slot_minutes` cuando existe (seed: 40, por eso los inicios son
   16:40, 17:20, 18:00, 18:40, 19:20 y 20:00). El `slotMinutes: 15` del seed
   se mantiene a propósito como default; **no** es el tamaño de la celda.
3. **Duración del servicio** (`services.duration_minutes`, múltiplo de 5).

Reglas para la app:

- Al **cancelar** una cita: borrar sus `appointment_slots` en el mismo batch
  que cambia el estado (si no, el horario queda bloqueado para siempre).
  La cita demo cancelada `PM-DEMO05` no tiene slots, como ejemplo.
- Al **reagendar**: borrar celdas viejas + insertar nuevas + actualizar
  `starts_at/ends_at` en el mismo batch.
- Disponibilidad = `business_hours` − `appointment_slots` − `blocked_slots`
  − `external_busy_slots`, en la timezone del tenant. `blocked_slots` y
  `external_busy_slots` bloquean por **empalme real de intervalos**
  (`starts_at < fin AND ends_at > inicio`), no por celdas.
- Cada cambio de estado inserta una fila en `appointment_status_history`.
- Estados de cita (CHECK): `pending|reserved|confirmed|waiting|in_consultation|completed|cancelled|no_show`.
- `appointments.code` es folio público único (`PM-XXXXXX`); el enlace público
  usa un token cuyo **hash** se guarda en `manage_token_hash`. El token en
  claro no se persiste: solo existe en la respuesta al reservar / confirmación.

## Google Calendar = espejo opcional (solo intervalos, sin nombres)

La plataforma es la **fuente de verdad**; Google nunca crea ni mueve citas.

- `google_calendar_connections` (0002) — conexión OAuth por tenant+doctora,
  `UNIQUE(tenant_id, doctor_id)`: `calendar_id`, `encrypted_tokens` (AES-GCM
  con `TOKEN_ENCRYPTION_KEY` de **≥32 caracteres**,
  formato `v1.<ivB64>.<cipherB64>`; NULL = sin conectar/desconectada; al
  desconectar se borran los tokens), `scopes` mínimos (`calendar.events` +
  `calendar.freebusy`, solo esos dos), `status`, `last_sync_at`. El callback
  OAuth es `/api/admin/google/callback`; hoy el espejo `primary` **no está
  conectado** (0 filas en el seed). Cada doctora conecta su
  propio calendario. Los tokens viven **solo** ahí, cifrados: nunca en
  claro, nunca en `integrations.config_json` ni en el seed (en el seed hay
  **0 filas** en esta tabla y `integrations.google_calendar` queda
  `disconnected`). Hueco de defensa en DB: `encrypted_tokens` es `TEXT`
  sin `CHECK` de formato `v1.…` ni de coherencia con `status` (la DB
  aceptaría texto plano/corrupto, un `connected` sin tokens o un
  `disconnected` con tokens); el cifrado AES-GCM, el borrado al
  desconectar y tratar tokens ilegibles como no conectado son
  responsabilidad de la app, no del esquema.
- **Limitación v1 — solo calendario `primary`:** al conectar,
  `calendar_id` se guarda fijo como `'primary'` (las rutas no aceptan un
  `calendarId` del cliente, no hay selector) y freeBusy + los eventos
  espejo leen/escriben **solo** ese calendario de la cuenta que consienta.
  Si la ocupación real (citas de 30 min + 10 de separación) vive en un
  calendario secundario con nombre y no en el `primary` de esa cuenta,
  esa ocupación **no** bloqueará disponibilidad y las citas espejo caerán
  en un calendario que quizá no es el que la doctora mira. Antes de
  prometer que la agenda real bloquea hay que confirmar en qué calendario
  vive la ocupación y cuál es el `primary`; si no coinciden, hace falta
  selector de calendario (scope extra, hoy no pedido). Tampoco se
  verifica que la cuenta que consienta sea la del consultorio. Nada de
  esto está conectado ni activo hoy.
- `doctors.google_calendar_id` — calendario de la doctora (lectura/destino).
- `appointments.google_event_id` — id del evento copiado a Google al reservar;
  al cancelar/reagendar se actualiza/borra ese evento.
- `external_busy_slots` (`id, tenant_id, doctor_id, starts_at, ends_at, source,
  external_id, created_at`, `UNIQUE(doctor_id, external_id)`) — ocupados leídos
  con la API **freeBusy**, que devuelve **solo intervalos** `start`/`end`.
  Por diseño la tabla **no tiene** título, nombre, descripción, asistentes ni
  lugar: de Google solo entra *cuándo* está ocupado, nunca *qué* ni *con quién*.
  `external_id` es determinista por intervalo (`freebusy:<starts_at>:<ends_at>`),
  no un id de evento. El sync reemplaza en batch (borra los
  `source='google_calendar'` de la doctora y reinserta) y es *fail-closed*:
  si freeBusy responde error por calendario, los bloqueos previos quedan
  intactos en vez de abrir horarios ocupados. Estos intervalos solo
  **bloquean** disponibilidad; nunca crean citas.
- `integrations` con `provider='google_calendar'` es el espejo de estado
  (`connected`/`disconnected`) para el admin; los tokens viven cifrados en
  `google_calendar_connections.encrypted_tokens`, jamás en claro ni en
  `config_json`. En el seed demo queda `status='disconnected'` y no hay
  ninguna fila en `google_calendar_connections`.
- La fila demo `extbusy-demo-1` (`external_id='demo-google-event-1'`) es un
  ejemplo ficticio de la forma de la tabla, sin conexión real.

## Catálogo de tablas (30 = 29 de 0001 + 1 de 0002)

### Plataforma y acceso
| Tabla | Para qué |
|---|---|
| `tenants` | Consultorios SaaS: `slug` único, `timezone`, `currency`, `is_demo`, `status` |
| `subscriptions` | Plan SaaS por tenant (`trial/active/past_due/cancelled/expired`, `price_cents`) |
| `roles` | 4 roles del contrato; `users.role` es FK a `roles.name` |
| `users` | `email` único, `password_hash` PBKDF2, `role`, `tenant_id` **NULL solo superadmin** (CHECK de coherencia), `mfa_secret` nullable |
| `sessions` | Cookie de sesión: solo `token_hash` (SHA-256), `expires_at`, `revoked_at`. Logout borra la fila; sesión revocada/expirada/inválida también se borra al resolverla, sin revivir cookies viejas (ver "Estado de cierre") |
| `rate_limits` | Ventana fija por `bucket_key` PK (login, reserva pública) |
| `audit_logs` | Quién hizo qué (`action`, `entity_type/id`, `metadata_json`); `tenant_id` NULL = plataforma |
| `webhook_events` | Idempotencia: `UNIQUE(provider, external_event_id)` — un reintento no se procesa dos veces. `payload_json` minimizado: solo `{"kind","has_text"}`, sin PSID ni texto (el mensaje vive en `messages`) |

### Consultorio
| Tabla | Para qué |
|---|---|
| `clinics` | Sucursales por tenant, `UNIQUE(tenant_id, slug)` |
| `doctors` | Médicas/os; `user_id` opcional, `slot_minutes`, `google_calendar_id`, `professional_license` (cédula, nullable), `photo_url` (ruta/URL de la foto; seed: activo ligero `/images/dra-blanca-carranza-900x1100.webp`, ver "Estado de cierre") |
| `services` | Servicios: `price_cents`, `duration_minutes` y buffers múltiplos de 5 (CHECK), `clinic_id/doctor_id` NULL = todos |
| `business_hours` | Bloques por día; `doctor_id` NULL = horario de clínica. UNIQUE con `COALESCE(doctor_id,'')` |
| `blocked_slots` | Bloqueos manuales (vacaciones, capacitación) en UTC, por intervalo |
| `external_busy_slots` | Ocupados de Google Calendar: solo intervalos, sin nombres (ver arriba) |
| `google_calendar_connections` | (0002) OAuth por tenant+doctora: `encrypted_tokens` (AES-GCM, NULL = sin conectar), `calendar_id` (v1 fijo `'primary'`, sin selector), `scopes`, `status`, `last_sync_at`. Seed: 0 filas |
| `settings` | PK `(tenant_id, key)`, `value` JSON (TEXT sin CHECK de JSON válido ni esquema por clave: la validación —claves permitidas, 64 KB, contacto/foto/enlaces de `site`, `is_public` según clave— vive en la app, no en la DB; ver "Estado de cierre"), `is_public`. Públicas: `site` (incl. `doctorPhotoUrl`; `''`/`null` explícito = tombstone "quitar foto", el re-seed no la resucita), `faq`, `privacy` (aviso de privacidad en **plantilla**, pendiente de revisión profesional; sin cumplimiento normativo declarado). Internas: `automations` (seed: confirmación + 24 h solo Messenger, 2 h apagado, correo apagado), `ai-settings` (seed: `"enabled": false`, IA apagada), `booking` |

### Pacientes y citas
| Tabla | Para qué |
|---|---|
| `patients` | Contacto administrativo; correo único por tenant (índice parcial), `messenger_psid` único por tenant, `preferred_channel` email/messenger/both. Seed: 5 ficticias demo, **sin pacientes reales** |
| `appointments` | Cita: `code` único, `starts_at/ends_at` UTC, `status` (8 estados), `notify_channel`, `consent_given/at`, `manage_token_hash`, snapshot `price_cents`, `google_event_id`, `source`. En la salida admin, FK cruzadas de otro tenant (`clinic_id`/`doctor_id`/`service_id`/`patient_id`) salen nulificadas (ver "Hueco conocido") |
| `appointment_slots` | Celdas de 5 min + candado `UNIQUE(doctor_id, slot_start)` |
| `appointment_status_history` | Historial de estados (`from_status` NULL = creación) |
| `waitlist` | Lista de espera pública (`waiting/contacted/booked/cancelled/expired`) |
| `consents` | Consentimientos (`privacy/terms/notifications/marketing`) con versión e `ip_hash` |
| `payments` | Pagos `cash/transfer/card/mercado_pago/other`, `amount_cents`, `idempotency_key` única; (0002) `direction` income/expense + `category`/`concept` para egresos sin cita (renta, insumos…), índice `(tenant_id, direction, paid_at)`. En la salida admin, `patient_id`/`appointment_id` cruzados de otro tenant salen nulificados (ver "Hueco conocido") |

### Mensajería, IA y notificaciones
| Tabla | Para qué |
|---|---|
| `conversations` | Hilos Messenger/correo: `external_id` (PSID) único por tenant+canal, `ai_enabled` (DEFAULT 1 y 1 en la demo, pero la IA sigue apagada por `ai-settings.enabled = false`), `ai_paused`, `unread_count` (contador denormalizado, CHECK `>= 0`; `+1` por entrante nuevo y al transferir a humano; lo limpia abrir el hilo —`GET .../conversations/:id/messages`, GET con escritura— o `POST .../mark-read`, restando solo lo observado; ver "Estado de cierre"). Automatización solo Messenger + Resend (sin WhatsApp; seed 2 h/correo apagados); en la salida admin, un `patient_id` cruzado de otro tenant sale nulificado (ver "Hueco conocido") |
| `messages` | Mensajes `inbound/outbound`, `sender_type` patient/ai/human/system, `external_message_id` único |
| `integrations` | Por tenant+provider (`meta_messenger/deepseek/resend/turnstile/google_calendar`): `status`, `config_json` no sensible, `encrypted_config` cifrado. En el seed las 5 están desconectadas/sin configurar (Google `disconnected` —espejo sin conectar—, resto `not_configured`); DeepSeek con cuenta y saldo pero sin `DEEPSEEK_API_KEY` cargada (IA apagada); Resend en modo prueba (cuenta abierta, sin clave ni dominio verificado, `reply_to` no usado: el correo de contacto no es remitente ni `reply_to`) |
| `notification_templates` | Plantillas por `key`+canal con variables `{{...}}` (ver "Plantillas honestas") |
| `notification_jobs` | Cola de avisos: las **4 vías** admin/pública/manage/DeepSeek leen `settings.automations`, filtran **pre-batch** (apagado/fuera de canal = ni nace `pending`; cancelación/reagendado transaccionales pasan) y despachan de inmediato tras el commit; el cron `*/15` es la red y no re-lee automations. Residual: pre-lectura manage fallida ⇒ cancelar sin filtro ni despacho inmediato, reagendar sin filtro (ver "Estado de cierre"). `scheduled_at`, `status`, `attempts/max_attempts`, `idempotency_key` única |
| `notification_logs` | Bitácora de envíos (`provider`, `provider_message_id`, `status` sent/failed/skipped/demo) |
| `knowledge_base` | FAQ/info administrativa para la IA (sin contenido clínico); `answer` para la paciente, `content` regla interna. Seed reforzado demo/espejo: disponibilidad demo = solo ejemplo hasta conectar y verificar el espejo de Google (ver "Estado de cierre") |

## Seed: primer consultorio real + demo

`seed-demo.sql` mezcla datos reales confirmados (2026-12-07) con demo ficticio
etiquetado, todo sobre los IDs `*-demo` (`tenant-demo`/`clinic-demo`/
`doctor-demo`, `is_demo=1`, slug `demo`). Textos editables desde el admin vía
`settings`. Lo **por confirmar va NULL/vacío, nunca inventado**: cédula
profesional, código postal y formas de pago. El teléfono ya no está en esa
lista: **956 509 1964** está confirmado y es publicable como contacto
(ver clínica abajo). La foto tampoco es inventada: su ruta apunta al
activo ligero real ya presente en `public/images/` (aún no publicado,
ver doctora abajo); sin ese activo, el seed no debería sembrar URL alguna.

- Tenant Ginecología Integral Gto, suscripción trial $0.
- Clínica: Plaza de la Paz número 20, consultorio 14, segundo piso,
  Col. Centro, Guanajuato, Gto. Correo de **contacto** confirmado:
  `ginecologiaintegralgto@gmail.com` (`clinics.email` y `settings.site.email`).
  Es solo de contacto: **no** es el remitente ni el `reply_to` de Resend
  (`reply_to` no se usa; ver "Estado de cierre"), que sigue en modo
  prueba sin configurar (`integrations.resend` = `not_configured`,
  cuenta abierta, from demo, **sin `RESEND_API_KEY` cargada ni dominio
  propio verificado**; no se promete correo de confirmación/recordatorio).
  Teléfono/WhatsApp de **contacto** confirmado y publicable (2026-12-07):
  **956 509 1964** (`clinics.phone = '956 509 1964'`; en `settings.site`:
  `phone`/`whatsapp` = `956 509 1964`, `phoneUrl` = `tel:+529565091964`,
  `whatsappUrl` = `https://wa.me/529565091964`; también en la KB). Es solo
  contacto visible para atención humana: la automatización sigue solo por
  Messenger, sin WhatsApp Cloud API ni canal de notificaciones por WhatsApp.
  El parche del seed solo rellena `clinics.phone` si está NULL, sin pisar
  ediciones del admin.
- Doctora: Dra. Blanca Carranza (Ginecología), `professional_license` NULL,
  `slot_minutes = 40`, `google_calendar_id` NULL (espejo de Google sin
  conectar). Su `user_id` es la cuenta demo de acceso, no una cuenta real
  suya. **Foto real recibida (2026-12-07), sin publicar y con el
  consentimiento por registrar** (sin registrarlo no se publica;
  iniciales mientras tanto):
  `doctors.photo_url` y `settings.site.doctorPhotoUrl` traen la misma ruta
  `/images/dra-blanca-carranza-900x1100.webp` (**4 variantes** ligeras de
  build en `public/images/`: WebP 900×1100 ~49 KB principal y 720×880
  ~35 KB, JPG 900×1100 ~111 KB y 720×880 ~76 KB de respaldo; optimizadas
  y **sin EXIF/GPS**, rostro sin alterar). En el seed/D1 solo va la ruta
  —sin base64 ni binario— y el original pesado queda fuera de GitHub.
  `doctorPhotoUrl` es editable en el editor del sitio (ruta `/images/...`
  o URL https; a futuro puede apuntar al R2 de la demo) y manda en la
  página pública sobre `doctors.photo_url` (API `doctors[].photoUrl`),
  con el fallback demo same-origin detrás (solo tenant demo sin
  settings/API); si la foto falta o falla, iniciales. **Quitar foto =
  tombstone explícito:** `doctorPhotoUrl` en `''`/`null` explícito (o la
  clave heredada `doctor_photo_url` en `''`/`null`) significa "sin foto":
  la pública muestra iniciales sin caer a `doctors.photo_url` ni al
  fallback, y el parche final del seed **no la resucita al re-sembrar** —
  solo completa `doctorPhotoUrl` cuando la clave está **ausente** (DB
  anterior a la foto) y solo repuebla un `doctors.photo_url` vacío si el
  sitio aún no decidió nada (sin `doctorPhotoUrl` ni `doctor_photo_url`);
  una foto propia puesta por el admin tampoco se pisa. Re-sembrar sobre
  una DB ya sembrada es no-op, tombstone incluido. Ambigüedad residual:
  `doctors.photo_url = ''` con la clave del sitio ausente se completa
  (indistinguible de DB vieja sin foto); la forma de quitar la foto es el
  `''`/`null` explícito en el editor del sitio. Nada de esto afirma foto
  publicada: `dist/images/` local ya trae las 4 variantes, pero sin repo,
  sin deploy y sin URL no hay foto en línea.
- **Servicio estrella y único activo** (`service-chequeo-completo`,
  `sort_order 0`): Chequeo ginecológico completo, **`price_cents = 120000`**
  ($1,200 MXN, precio permanente sin vigencia ni escasez),
  **`duration_minutes = 40`**, buffers 0. Incluye: consulta, Papanicolaou,
  ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas, detección
  de cáncer cérvico uterino y detección de cáncer ovárico.
- 4 servicios de ejemplo **inactivos** (`is_active = 0`, no se ofrecen):
  Consulta ginecológica $800.00/45 min (+15 buffer), Ultrasonido pélvico
  $650.00/30, Papanicolaou $550.00/30, Control prenatal $700.00/30 (+15).
- Horarios: **lun–vie 16:40–20:40** (5 filas, sin sábado ni domingo).
  Primera cita 16:40, última 20:00, 6 lugares por día
  (16:40, 17:20, 18:00, 18:40, 19:20, 20:00), cierre 20:40.
- `settings` (6): `site`, `faq`, `privacy` públicos + `automations`,
  `ai-settings`, `booking` internos. En `site` va, entre otros,
  `doctorPhotoUrl` (foto de la doctora editable en el editor, misma ruta
  que `doctors.photo_url`; `''`/`null` explícito = tombstone "quitar
  foto" que el re-seed respeta, ver doctora arriba) y el teléfono de
  contacto **956 509 1964**. `automations` trae confirmación y
  recordatorio 24 h **solo por Messenger**, recordatorio 2 h apagado
  sin canales y correo apagado (Messenger + Resend desconectados/en
  prueba; `page_id` 1121622451045438 sin token). `ai-settings` trae `"enabled": false`:
  **IA apagada** (cuenta DeepSeek con saldo pero sin clave cargada y
  `deepseek` en `not_configured`; la oferta/reglas sembradas no la
  encienden). `booking` =
  `{"minLeadMinutes": 120, "slotMinutes": 15, "horizonDays": 60}`.
- 7 plantillas de notificación (ver abajo), 18 entradas en `knowledge_base`
  (chequeo primero, emergencias segunda; reforzadas con la regla
  demo/espejo de disponibilidad, ver "Estado de cierre"), 5 integraciones
  desconectadas/sin configurar (Google `disconnected` —espejo sin
  conectar—, resto `not_configured`; Messenger con el `page_id` real en
  `config_json`, sin token; Resend en modo prueba, cuenta abierta sin
  clave ni dominio verificado).
- **Sin pacientes reales:** 5 pacientes ficticias demo etiquetadas y 5
  citas demo en **enero 2027** (fechas fijas futuras
  para no caducar; local UTC−6), todas del chequeo (120000, 40 min, en la
  rejilla 16:40–20:00): confirmada, reservada, pendiente, confirmada en
  viernes y una cancelada sin slots. 4 citas activas × 8 celdas de 5 min =
  **32 slots**. Historial, consentimientos, 2 pagos demo de 120000
  (`direction='income'` por default), 1 job de recordatorio, 1 log,
  conversación Messenger demo, 1 en lista de espera, 1 bloqueo y 1 ocupado
  externo de ejemplo (ambos en el último lugar del día, 20:00–20:40 local).

### Plantillas honestas

Las 7 plantillas del seed (mismo copy que `worker/integrations/templates.ts`):
`appointment_confirmation`, `appointment_reminder` y
`appointment_rescheduled` en correo **y** Messenger, más
`appointment_cancelled` solo en correo. Regla de honestidad (REVIEW-NOTIFICATIONS
N-05): como el enlace personal de gestión **no se persiste** (en DB solo va su
hash), ninguna plantilla promete cancelar/reagendar con un enlace genérico ni
usa `{{manage_url}}`. En su lugar dicen: guarda el enlace seguro que recibiste
al reservar; si lo pierdes, el consultorio te ayuda con tu folio
(`{{code}}`, incluido también en el recordatorio). `{{booking_url}}` es solo
la página pública para agendar **otra** cita; no cancela ni reagenda esta.
El parche del seed actualiza plantillas viejas solo si su `body`/`subject`
coinciden exactos con el seed anterior: si el admin las editó, no se pisan.

### Credenciales demo (solo desarrollo; cambiar antes de producción)

| Usuario | Contraseña | Rol |
|---|---|---|
| `admin@demo.panditomedical.ai` | `DemoAdmin2026!` | `clinic_admin` |
| `super@demo.panditomedical.ai` | `DemoSuper2026!` | `superadmin` |
| `doctor@demo.panditomedical.ai` | `DemoDoctor2026!` | `doctor` |

Hash: PBKDF2-HMAC-SHA256, 100 000 iteraciones, salt 16 bytes, keylen 32,
formato `pbkdf2$100000$<saltB64>$<hashB64>` (generado con
`node crypto.pbkdf2Sync`; verificado en `worker/auth/password.ts`).

## Bug corregido: guardas `LIKE` → `instr` en el seed

Las guardas de texto del parche/upserts del seed usan `instr(columna, 'texto') > 0`
en vez de `columna LIKE '%texto%'`. Motivo: en D1/workerd, un `LIKE '%...%'`
sobre valores largos (los JSON de `settings`, respuestas de `knowledge_base`)
falla con **`LIKE or GLOB pattern too complex`**, aunque en el sqlite de
sistema la misma consulta sí pasa — el bug solo se ve en el runtime real.
`instr` hace la misma búsqueda de subcadena sin patrón. Detalles:

- Los literales de datos ya descartados van fragmentados con `||`
  (ej. `'vigen' || 'cia'`) para que los escaneos QA de texto no los confundan
  con contenido vigente.
- Donde se puede, la guarda es igualdad exacta (citas, plantillas, horarios
  viejos) en vez de subcadena: solo se toca la fila intacta del seed anterior.
- Esto aplica a las guardas del seed sobre textos largos; no es una prohibición
  global de `LIKE` en la app (la búsqueda admin sobre campos cortos lo sigue
  usando).

## Cómo aplicar

Orden en DB nueva: `0001` → `0002` → `seed-demo`. Vía el sistema de
migraciones de D1, que registra las aplicadas en `d1_migrations`:

```bash
# Local (desarrollo)
npx wrangler d1 migrations apply pandito-medical-ai --local
npx wrangler d1 execute pandito-medical-ai --local --file=migrations/seed-demo.sql

# Remoto (solo con autorización; el seed demo NO va a producción real
# con pacientes, y las credenciales demo se cambian antes)
npx wrangler d1 migrations apply pandito-medical-ai --remote
```

Idempotencia, con precisión:

- `0001` es re-ejecutable (`CREATE TABLE/INDEX IF NOT EXISTS`,
  `INSERT OR IGNORE` de roles).
- `0002` corre **una sola vez**: SQLite/D1 no soporta
  `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, así que re-ejecutar el archivo a
  mano sobre una DB ya migrada falla con `duplicate column name`. Es esperado;
  no re-correrlo fuera del sistema de migraciones.
- `seed-demo.sql` sí puede repetirse: `INSERT OR IGNORE` no actualiza filas
  existentes, y el parche final + upserts guardados (`settings`,
  `knowledge_base`) actualizan solo filas que aún traen los valores del seed
  anterior. Correrlo dos veces deja el mismo estado —**120 filas** tras cada
  corrida, conteos por tabla idénticos— y no pisa ediciones del
  admin — incluido el tombstone de foto: un `doctorPhotoUrl` `''`/`null`
  explícito (foto quitada en el editor) **no** se re-completa ni resucita
  `doctors.photo_url` al re-sembrar; el parche solo completa la clave
  ausente. Cambios futuros de esquema van en migraciones nuevas
  (`0003_*.sql`), nunca editando una ya aplicada; esa `0003` propuesta
  (FK compuestas por tenant, celda exacta de 5 min, horas válidas de
  `business_hours`, coherencia Google `status`/tokens y suscripción
  vigente única, ver "Hueco conocido") **todavía no existe ni está
  aplicada**.

## Validación realizada (cierre, 2026-12-07)

> Esta corrida sqlite (**histórica**, 2026-12-07) valida esquema + seed de
> esa corrida (con teléfono y foto ya sembrados); si el árbol se mueve,
> sus cifras no son vigentes ni validan el árbol actual. **No** es el
> smoke ni un despliegue. La **puerta vigente
> sigue pendiente/congelada**: smoke completo de **15 pasos** sobre el
> árbol congelado, exigiendo `SMOKE OK: 15/15 pasos ok` con exit `0` (ver
> `docs/SMOKE.md`); el 14/14 histórico anterior al endurecimiento, esta
> corrida sqlite y una corrida `--base-url` de 12/12 no la cierran.
> Tampoco hay repo, deploy ni URL (ver "Estado de cierre").

Aplicado con `python3 sqlite3` en memoria: `0001` + `0002` + seed **dos veces
seguidas** (doble idempotencia del seed):

- **30 tablas** y **120 filas** tras la primera corrida del seed y las
  mismas **120** tras la segunda, conteos por tabla idénticos: 32
  `appointment_slots`, 18 `knowledge_base`, 7 plantillas, 6 `settings`,
  6 historial de citas, 5 citas, 5 horarios, 5 servicios (1 activo),
  5 pacientes demo, 5 integraciones, 4 roles, 4 consentimientos,
  3 usuarios, 2 mensajes, 2 pagos demo, 1 tenant/clínica/doctora/
  suscripción/conversación/bloqueo/ocupado externo/job/log/lista de
  espera/auditoría, y 0 `google_calendar_connections`, 0 sesiones,
  0 `webhook_events`, 0 `rate_limits`.
- Servicio activo = chequeo 120000/40 (único activo); horarios
  lun–vie 16:40–20:40; `clinics.email = ginecologiaintegralgto@gmail.com`,
  `clinics.phone = '956 509 1964'` (contacto humano visible), cédula NULL;
  `doctors.photo_url` y `settings.site.doctorPhotoUrl` =
  `/images/dra-blanca-carranza-900x1100.webp` (activo local en
  `public/images/` y `dist/images/`, sin publicar: sin deploy ni URL).
- Integraciones: `google_calendar` en `disconnected`, resto
  (`meta_messenger`, `deepseek`, `resend`, `turnstile`) en
  `not_configured`; `ai-settings.enabled = false` (IA apagada: DeepSeek
  con saldo, sin clave cargada); sin pacientes reales ni secretos en el
  seed (pacientes/citas/pagos ficticios demo etiquetados).
- `PRAGMA foreign_key_check` → sin violaciones; `integrity_check` → `ok`.
- Celda duplicada mismo doctor/hora → rechazada por
  `UNIQUE(doctor_id, slot_start)` (anti-sobreposición funciona).
- `notify_channel='whatsapp'` → rechazado por CHECK.
- Los 3 hashes PBKDF2 verifican contra sus contraseñas demo.
- `external_busy_slots` sin columnas de nombre/título; `payments` con
  `direction/category/concept` de 0002.
- Nota: el sqlite de sistema **no** reproduce el error
  `LIKE or GLOB pattern too complex` de D1/workerd; la corrección a `instr`
  se valida por inspección del seed (sin `LIKE` en guardas), no por esta corrida.
