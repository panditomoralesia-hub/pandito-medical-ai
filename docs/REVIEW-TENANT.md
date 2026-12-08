# REVIEW-TENANT — Auditoría de seguridad / aislamiento multi-tenant (agente 13/15)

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
- **Sin repo, sin despliegue y sin URL** verificados. El aislamiento
  tenant está probado **solo en local** (análisis estático/suite
  histórica, puerta final pendiente) y la demo es **sin pacientes
  reales**: «cerrado en código» en este documento no afirma verificación
  en producción ni con datos reales.
- **Resend sin clave ni dominio** verificado (modo prueba, sin envío
  real); **`reply_to` retirado** y no usado.
- **DeepSeek con saldo, sin clave** cargada e **IA apagada** por defecto;
  tener saldo no es estar conectado.
- **Foto sin publicar** (sin despliegue) y **consentimiento por
  registrar** antes de publicarla.
- **Chequeo $1,200 MXN permanente**, sin fecha de término ni escasez.

- **Alcance de escritura de este agente de cierre:** solo
  `docs/REVIEW-AGENDA.md`, `docs/REVIEW-MANAGE.md` y
  `docs/REVIEW-TENANT.md`. Auditoría de lectura/pruebas estáticas sobre `worker/routes/admin.ts`,
  `worker/routes/public.ts`, `worker/booking/*`, `worker/routes/auth.ts`,
  `worker/auth/demo-guard.ts`, `worker/auth/middleware.ts`,
  `worker/auth/session.ts`, `worker/index.ts`, `wrangler.jsonc` y el gate
  demo de `src/admin/AdminApp.tsx`. La revisión original creó
  `tests/qa-tenant.test.ts` y este documento; las revisiones de cierre
  (2026-12-07) solo actualizaron documentos, sin tocar código ni tests.
- **Método:** `tests/qa-tenant.test.ts` extrae los literales SQL con el AST de
  TypeScript (maneja template literals anidados) y verifica por query:
  `tenant_id` presente, JOINs amarrados por `tenant_id` en el `ON`, INSERTs
  con columna `tenant_id`, FKs entrantes validadas contra el tenant, matriz
  de roles por ruta, allowlist de settings, salidas sin
  `manage_token_hash`/secretos, CSRF montado y guard demo. Es análisis
  estático: no sustituye pruebas de integración con D1 ni pentest.
- **Resultado al 2026-12-07 (cierre):** los 5 huecos originales (T1–T5)
  están **cerrados en código**. Conteos históricos de la revisión final
  anterior: `tests/qa-tenant.test.ts` **30/31** (antes 26/31, con 5 fallos
  `HUECO REAL` a propósito; los nombres conservan el prefijo histórico,
  pero ahora afirman la corrección) y `tests/auth.test.ts` **27/27**,
  incluido el bloque «guard demo fail-closed (REVIEW-TENANT T1/T2)». El
  único fallo de aquella corrida ya no aplica tal cual: el regex estático
  de `/api/health` en el test ya espera la forma actual
  (`demo: !isDemoAccessBlocked(...)`, `env` solo con valores conocidos) y
  el dashboard ya reporta `demo` con la misma regla (ver T1). Esos conteos
  **no se re-corrieron en este cierre** ni se citan como puerta final: la
  verificación completa sobre árbol congelado —suite, typecheck, build y
  **smoke 15/15**, que sigue **pendiente**— es la que manda. Quedan solo
  los residuales de abajo (ninguno es fuga cross-tenant activa en las
  rutas revisadas).
- **Estado común de cierre sincronizado (2026-12-07):** agenda con **6
  lugares** lun–vie (16:40, 17:20, 18:00, 18:40, 19:20 y 20:00),
  `external_busy_slots` **fail-closed** en sync/disponibilidad y **resta
  del intervalo del espejo propio** al reagendar público/manage (el
  `checkBlocked` admin aún no lo resta); manage token solo como **hash
  SHA-256** en DB y **logs sin PII ni token**; aislamiento tenant hoy
  garantizado por la **app**, con **FK compuestas `(tenant_id, id)`
  pendientes en una migración `0003` todavía no creada** (solo existen
  `0001`, `0002` y `seed-demo.sql`); **mark-read** y **validaciones de
  settings** entraron en el cierre, pendientes de verificación en la
  puerta final; **DeepSeek: cuenta ya con saldo, sin `DEEPSEEK_API_KEY`
  cargada, en prueba/apagado hasta flujo seguro; Resend: cuenta abierta,
  sin `RESEND_API_KEY` ni dominio verificado, en prueba**; puerta
  **smoke 15/15 pendiente** (14/14 histórico no la sustituye) y hoy **sin
  repo, sin deploy y sin URL** verificados.
- **Cómo correr:** `npx vitest run tests/qa-tenant.test.ts tests/auth.test.ts`

Severidades: **Alta** = compromiso relevante si se despliega así ·
**Media** = fuga/abuso viable entre roles o tenants · **Baja** = latente /
endurecimiento.

---

## Estado de los 5 huecos originales: cerrados

### T1. ✅ Cerrado — Guard demo fail-closed en login
- **Antes:** `isDemoLoginBlocked()` solo bloqueaba cuentas
  `@demo.panditomedical.ai` si `APP_ENV === 'production'` o
  `DEMO_MODE === 'false'`; sin vars (o con `prod|staging`, `0`, vacío) las
  cuentas demo con contraseña documentada —incluida la superadmin— entraban.
- **Ahora:** `worker/routes/auth.ts` (`isDemoLoginBlocked`) y
  `worker/auth/demo-guard.ts` (`isDemoAccessBlocked`, sesiones) aplican la
  misma regla fail-closed: permitido solo con señal demo explícita
  (`DEMO_MODE='true'` **o** `APP_ENV='demo'`) **y** sin señal negativa
  explícita (`APP_ENV='production'` o `DEMO_MODE='false'`, que ganan en
  contradicción). Sin vars, vacías o no estándar (`0`, `1`, `yes`, `prod`,
  `staging`, `development`, `test` por sí solos) → bloqueado. Comparación
  con trim/minúsculas; cuentas no-demo nunca afectadas. El bloqueo usa hash
  señuelo y el mismo 401 genérico (sin enumeración).
- **Matiz operativo (abierto, no es código):** `wrangler.jsonc` sigue
  declarando `APP_ENV=demo`, `DEMO_MODE=true` explícitos: es un despliegue
  demo intencional, no producción. Antes de producción real hay que voltear
  las vars **y** desactivar/rotar los usuarios demo en la D1 remota,
  verificando que no queda ninguno con contraseña conocida; eso no se puede
  verificar desde el repo. La regla está duplicada en `auth.ts` y
  `demo-guard.ts` a propósito (login vs sesiones): si cambia una, cambiar la
  otra; `tests/auth.test.ts` cubre ambas con la misma matriz. La bandera
  `demo` de `/api/health` (la que gatea el acceso demo en la UI) ya usa la
  misma regla vía `isDemoAccessBlocked`, y el banner `demo` del dashboard
  (`worker/routes/admin.ts`) ya también: `demo: !isDemoAccessBlocked(...)`
  con la misma regla fail-closed (la divergencia cosmética anterior quedó
  cerrada y cubierta por test estático).

### T2. ✅ Cerrado — Sesión demo preexistente se revoca fuera de demo
- **Antes:** el guard vivía solo en `POST /login`; una cookie demo creada en
  demo (TTL 7 días, incluida superadmin) sobrevivía al pasar a producción.
- **Ahora:** `requireAuth` (`worker/auth/middleware.ts`) revalida el entorno
  en cada petición con `isDemoAccessBlocked(c.env, user.email)`: si la
  sesión es demo y el despliegue ya no es demo explícito, borra la fila,
  limpia la cookie, audita `auth.demo_session_revoked` y responde el 401
  genérico. `getSessionUser(db, token, env)` (`worker/auth/session.ts`) hace
  la misma revocación para callers sin middleware (logout y callback de
  Google pasan el env).
- **Matiz:** `getSessionUser` sin `env` no puede juzgar el entorno y no
  aplica el guard; hoy todos los callers de producción o pasan el env o
  pasan por `requireAuth` (que chequea por su cuenta). Un caller futuro sin
  middleware debe pasar el env, como documenta `session.ts`.

### T3. ✅ Cerrado — Pagos en detalle de paciente solo para admin
- **Antes:** `GET /api/admin/patients/:id` devolvía `payments[]` (monto,
  método, estado, notas, fecha) a cualquier rol autenticado, saltando el
  `adminOnly` de `GET /payments` y `GET /finance/summary`.
- **Ahora:** en `worker/routes/admin.ts` el detalle consulta pagos solo si
  `isAdmin(c)` (`clinic_admin`/`superadmin`); `doctor`/`receptionist`
  reciben `payments: []` y ni siquiera se consulta la tabla. La ficha y las
  citas siguen visibles para roles operativos, acotadas por `tenant_id`.
  Cubierto por `tests/qa-tenant.test.ts` y por el test de integración
  «detalle de paciente: pagos solo clinic_admin/superadmin».

### T4. ✅ Cerrado — Waitlist pública valida clínica/doctora contra el tenant
- **Antes:** `addToWaitlist()` validaba `serviceId` pero insertaba
  `clinicId`/`doctorId` del cliente tal cual; sin FK compuestas
  `(tenant_id, …)`, un POST público podía crear filas `waitlist` del tenant
  A apuntando a clínica/doctora del tenant B.
- **Ahora:** `addToWaitlist()` (`worker/booking/appointments.ts`) normaliza
  los ids opcionales (vacío/espacios = no vino) y valida **antes** de tocar
  paciente o insertar: `requireService(tenant.id, …)` para el servicio y
  `requireClinicDoctor(db, tenant.id, clinicId, doctorId, service)`, que
  exige clínica/doctora activas con `tenant_id = ?` y compatibilidad entre
  sí y con el servicio (404/422 si no pertenecen). Ya no se inserta ningún
  id sin validar.
- **Defensa extra en lectura:** la salida admin de waitlist
  (`GET/PATCH /api/admin/waitlist`, roles `clinic_admin|doctor|receptionist`,
  superadmin vía `requireRole`) usa `WAITLIST_SELECT` con JOINs amarrados
  por `tenant_id` y enmascara (`CASE WHEN … IS NOT NULL`) cualquier id
  enlazado que no pertenezca al tenant — filas viejas contaminadas no se
  resuelven a nombre ni filtran el id ajeno. El PATCH valida
  `appointmentId` con `assertBelongs(…, tenant, …)` y actualiza con
  `WHERE tenant_id = ? AND id = ? AND status = ?`.
- **Residual:** el esquema sigue sin FK compuestas `(tenant_id, id)`; la
  garantía es de aplicación (validación en cada handler), no de la DB.
  Cerrarlo exige una migración **`0003` todavía no creada ni aplicada**
  (en `migrations/` solo están `0001_init.sql`, `0002_fixes.sql` y
  `seed-demo.sql`); hasta entonces no afirmar aislamiento garantizado por
  la base de datos.

### T5. ✅ Cerrado — Manage token con columnas explícitas, sin hash
- **Antes:** `findByManageToken()` hacía `SELECT * FROM appointments`
  (incluía `manage_token_hash`, `notes`, consentimientos) y
  `getManagedAppointment()` devolvía esa fila completa; no había fuga por
  HTTP porque `public.ts` mapeaba campos, pero era latente.
- **Ahora:** `findByManageToken()` selecciona la lista explícita de
  columnas de `AppointmentRow` (`id, tenant_id, clinic_id, doctor_id,
  service_id, patient_id, code, starts_at, ends_at, status, notify_channel,
  google_event_id, price_cents, currency, created_at, updated_at`) sin
  `manage_token_hash` ni `notes`/consentimientos: ningún caller puede
  filtrar el hash al devolver o esparcir la fila. Las lecturas asociadas
  (servicio/clínica/doctora/paciente) filtran `id = ? AND tenant_id = ?`
  con el tenant de la cita, y `GET /manage/:token` sigue mapeando campos
  explícitos. La búsqueda por `manage_token_hash` sigue siendo la excepción
  justificada a «toda query lleva tenant_id»: el hash es la credencial
  bearer y no hay tenant previo.

### Superadmin y tenant (verificado, sin hueco nuevo)
- `tenantScope` (`worker/auth/middleware.ts`): no-superadmin que pide otro
  `?tenantId=` recibe 403 `tenant_forbidden` (no se ignora en silencio) y su
  tenant efectivo es siempre el de su sesión; superadmin opera otro tenant
  solo vía `?tenantId=` explícito. Sin parámetro, el tenant efectivo del
  superadmin es su propio `tenantId` (normalmente `null`) y los handlers
  responden 400 `tenant_required` vía `requireTenant()` — sin fallback
  silencioso a un tenant por defecto. Usuario no-superadmin sin tenant o con
  rol inválido es fail-closed al resolver la sesión.
- `requireRole`: superadmin pasa siempre; el resto debe estar listado. El
  tenant admin nunca sale del body (ningún handler lee
  `b.tenantId`/`b.tenant_id`). Las acciones vía superadmin quedan marcadas
  en auditoría (`via_superadmin`).
- **Residual (bajo, sin impacto de aislamiento):** `?tenantId=` de un tenant
  inexistente no se valida contra la tabla `tenants`: las lecturas devuelven
  vacío y las escrituras chocarían con FK. Validar existencia (404
  `tenant_not_found`) sería endurecimiento/UX, no corrección de fuga.

---

## Lo que está bien (verificado por la suite histórica; puerta final pendiente)

### Queries admin/public con `tenant_id`
- Toda query sobre tabla tenant-scoped en admin/public/booking incluye
  `tenant_id`, con solo estas excepciones justificadas (cada una compensada
  con test específico): raíz `tenants` por id/slug; helpers genéricos
  `insertStmt`/`updateRow` (lanzan si falta `tenant_id`, `updateRow` impide
  cambiar `id`/`tenant_id`); guardas de batch de cancelar/reagendar
  (`conditionSql` con `id + tenant_id`, y slots/jobs condicionados a la
  guarda); búsqueda por `manage_token_hash` (el hash es la credencial
  bearer, no hay tenant previo).
- Todo JOIN a tabla tenant-scoped amarra también por `tenant_id` en el `ON`
  (`APPT_SELECT`, pagos, conversaciones, top servicios, finanzas esperadas,
  `WAITLIST_SELECT`).
- Todo INSERT explícito incluye la columna `tenant_id`; `settings` construye
  su lista dinámica siempre con `tenant_id`.
- `APPT_SELECT` solo se usa con `WHERE a.tenant_id = ?` o cláusulas que
  nacen con `a.tenant_id = ?`; la lista de pacientes nace con
  `p.tenant_id = ?`.
- El tenant admin sale de la sesión vía `tenantScope`, nunca del body
  (ningún handler lee `b.tenantId`/`b.tenant_id`); sin tenant efectivo,
  `requireTenant()` responde 400/403 sin fallback silencioso.
- FKs entrantes validadas contra el tenant en: crear/editar cita
  (servicio, clínica, doctora, paciente), servicios (clínica; `serviceData`
  ni acepta `doctor_id`), bloqueos (clínica/doctora), pagos (cita/paciente),
  horarios (clínica), reserva pública (servicio/clínica/doctora), waitlist
  pública (servicio/clínica/doctora, T4) y PATCH de waitlist (cita).
- Identificadores SQL dinámicos solo desde listas fijas (`pick()` de
  columnas, pares `templates|notification_templates`,
  `notification_logs|notification_jobs`, regex `^[a-z_]+$` en
  `columns()`/`assertBelongs()`), nunca desde el cliente.

### Roles
- `adminRouter.use('*', requireAuth, tenantScope)` va antes de todas las
  rutas y cada handler llama `requireTenant(c)` (o delega en `setAiPaused`).
- `tenantScope` y superadmin: ver la sección «Superadmin y tenant» de arriba.
- Son `adminOnly` (clinic_admin/superadmin): export CSV de pacientes,
  mutar servicios, `PUT /business-hours`, `GET /payments`,
  `GET /finance/summary`, settings, integraciones (+test), automations,
  templates, notification-logs, ai-settings y knowledge-base.
- Bloqueos: `clinic_admin|doctor`. Waitlist admin:
  `clinic_admin|doctor|receptionist`. Alta de pagos:
  `clinic_admin|receptionist`, pero `status`/`direction`/`paid_at`
  arbitrarios solo si `isAdmin(c)`; recepción siempre crea pago `paid`,
  ingreso, con fecha de hoy. Dashboard oculta ingresos a no-admin y el
  detalle de paciente ya también (T3).

### Settings allowlist
- Público `GET /site`: `tenant_id = ? AND is_public = 1 AND key IN
  ('site','faq','privacy')`, y el objeto respuesta nace solo con esas claves.
- Admin `GET/PUT /settings/:key`: `adminOnly` + allowlist exacta
  `site|faq|privacy` en ambas, rechazo `settings_key_not_allowed` para el
  resto (las claves dedicadas `automations|templates|ai-settings|
  knowledge-base|booking` no se cuelan por ahí) y tope de 64 KB.
- `putSetting()` marca `is_public=1` solo para `site|faq|privacy` y el
  upsert actualiza `is_public = excluded.is_public` en conflicto (una clave
  privada no queda pública por visibilidad vieja, ni al revés).
- Las claves dedicadas se escriben con objetos limpios construidos campo a
  campo (sin spread del input), y sus endpoints son `adminOnly`.
- **Validaciones de settings del cierre (servidor, antes de persistir):**
  `PUT /settings/site` valida contacto público (teléfono plausible,
  enlace de chat `wa.me`/`api.whatsapp.com` https sin credenciales,
  indicador booleano → 400 `invalid_contact`), foto de la doctora
  (`doctorPhotoUrl` y su alias `doctor_photo_url`: vacío, ruta
  `/images/...` sin traversal o https canónico sin credenciales → 400
  `invalid_doctor_photo_url`) y enlaces públicos `messengerUrl`/`mapUrl`
  y alias snake_case (https canónico con host, sin userinfo → 400
  `invalid_messenger_url`/`invalid_map_url`); lo guardado se recorta
  (trim) para que lo publicado sea exactamente lo validado, porque
  `settings.site` se persiste `is_public=1`. `PUT /ai-settings` valida
  `rules` (no vacías, ≤8000) y `mainOffer` (whitelist acotada) con 400
  sin tocar lo guardado, preserva oferta/reglas sembradas si el payload
  no las trae y solo enciende la IA con `enabled === true` explícito.
  Pendiente: verificación de estos frentes en la puerta final sobre
  árbol congelado (con smoke 15/15).

### Mark-read de conversaciones (cierre)
- `POST /api/admin/conversations/:id/mark-read` existe y **no** es
  `adminOnly`: misma superficie que lista/hilo/reply (cualquier rol
  autenticado del tenant; recepción/doctora atienden la bandeja), con
  tenant de `requireTenant(c)` y UPDATE `WHERE tenant_id = ? AND id = ?`.
  Abrir el hilo (`GET .../messages`, lo que llama la UI) hace el mismo
  gesto y devuelve la conversación fresca para parchear el badge.
- Resta solo el `unread_count` observado al abrir
  (`MAX(unread_count - ?, 0)`): un entrante en carrera conserva su
  sin-leer en vez de borrarse sin verse. Leer/marcar una conversación
  cerrada limpia el badge y **no** la reabre. Sin auditoría a propósito
  (es lectura; auditar cada apertura inundaría `audit_logs`). La UI tiene
  consumidor real (`Conversations.tsx` al abrir/seleccionar, idempotente
  y con guarda anti-doble-llamada). Pendiente: verificación en la puerta
  final sobre árbol congelado.

### Salidas sin `manage_token_hash` ni secretos
- Ningún `c.json` de rutas/index menciona `manage_token_hash`,
  `password_hash`, `mfa_secret` ni `token_hash`; los nombres de secretos de
  env solo aparecen como booleano `!!env.X` (`configured`) y nunca se
  interpola un secreto en un string de salida.
- `/integrations` y `/ai-settings` reportan solo
  `configured/status/detail` (el detalle nombra la variable, no su valor).
  Estado real de cuentas: **DeepSeek ya tiene cuenta con saldo, pero sin
  `DEEPSEEK_API_KEY` cargada** (`configured:false`, IA en prueba/apagada
  hasta cargarla por flujo seguro, nunca por chat) y **Resend tiene
  cuenta abierta, sin `RESEND_API_KEY` cargada ni dominio verificado**
  (modo prueba, no envía correo real). Tener cuenta —y en DeepSeek,
  saldo— no significa adaptador conectado ni activo;
  `/api/health` solo expone entorno (allowlist, resto `unknown`), bandera
  demo con la regla fail-closed y presencia de bindings como booleanos.
- `APPT_SELECT`, `findByManageToken` (T5) y `GET /manage/:token` mapean
  columnas explícitas; crear cita devuelve el manage token en claro solo a
  quien reservó, nunca su hash. El payload persistido de
  `notification_jobs` sanea recursivamente toda clave `manage*`
  normalizada (incluidas `manageTokenHash`/`manage_token_hash`),
  `booking_url` y redacta un `/manage/<token>` dentro de textos, antes de
  guardar. **Logs sin PII:** público/admin/worker/cron e integraciones
  loguean solo el nombre saneado del error (nunca mensaje/stack/objeto
  crudo, que puede traer correo, teléfono, PSID o el token), y el smoke
  nunca imprime contraseñas, cookies ni el manage token. Auth devuelve
  solo
  `{id, email, role, tenantId}`; en mensajes admin se retira
  `metadata_json` y solo se expone `delivery`.

### CSRF montado
- `worker/index.ts` monta `requireSameOrigin` en `/api/auth/*` y
  `/api/admin/*` **antes** de montar los routers. Público y webhooks quedan
  fuera a propósito (reserva cross-origin con Turnstile/rate-limit; webhook
  con firma de Meta).
- `requireSameOrigin` es fail-closed en mutaciones: exige Origin (o Referer
  si falta Origin) del mismo host; sin origen, `Origin: null`, URL inválida
  u host distinto → 403 `csrf_forbidden`. Métodos seguros pasan. Cookie de
  sesión `HttpOnly + Secure + SameSite=Lax` como defensa en profundidad.

### Demo guard (cerrado T1/T2)
- Login y sesiones comparten la regla fail-closed descrita en T1/T2; la UI
  solo muestra el acceso demo si `demo` es verdadero, y `wrangler.jsonc` no
  contiene ningún secreto (solo vars de entorno, hoy demo explícito).

---

## Residuales abiertos (fuera del alcance de esta suite; decidir)

1. **Integraciones sin `tenant_id` en algunos JOIN/queries internas**
   (`worker/integrations/*`, fuera del alcance admin/public pedido):
   `notifications.ts` une servicios/clínica/doctora/paciente solo por id
   (la cita sí filtra por tenant), `deepseek.ts` busca la cita con `a.*` +
   JOIN a pacientes solo por id y `google-calendar.ts` lee la cita con
   `SELECT * FROM appointments WHERE id = ?` (deriva el tenant de la fila).
   Hoy el id es UUID y la entrada ya viene tenant-scoped, y la contaminación
   cruzada de origen (T4) ya está cerrada; aun así, amarrar también por
   `tenant_id` en integraciones y evitar `a.*`/`SELECT *` sobre
   `appointments` quitaría la clase entera de riesgo latente (el `SELECT *`
   de `google-calendar.ts` sí trae `manage_token_hash` a memoria del
   worker, aunque no sale por HTTP).
2. **`GET /ai-settings` hace spread del setting guardado** sobre los
   defaults: claves extra que existieran en DB (seed/manual) saldrían al
   `clinic_admin` del propio tenant. Riesgo bajo (el PUT escribe objeto
   limpio), pero un allowlist de salida sería más estricto.
3. ~~`FORBIDDEN_PAYLOAD_KEYS` sin variantes hash~~ **Cerrado en el
   cierre:** el saneo ya no depende de la lista literal; normaliza la
   clave y descarta toda variante `manage*` (incluidas
   `manageTokenHash`/`manage_token_hash`) en booking e integraciones,
   además de redactar tokens dentro de textos.
4. **Sin alcance por doctora:** el rol `doctor` ve/opera todas las
   pacientes, citas y conversaciones del tenant (no hay filtro por
   `doctors.user_id`), y `receptionist` también lee/responde conversaciones
   y edita pacientes. Es aislamiento por tenant correcto, pero mínimo
   privilegio intra-tenant débil; confirmar si es la matriz de negocio
   deseada (REVIEW-4 ya lo planteaba).
5. **CSRF interno de `admin.ts` más débil que el de `index.ts`** (solo
   rechaza si viene Origin ajeno; sin Origin deja pasar). Hoy manda la capa
   de `index.ts` (fail-closed); si el router se montara en otro entrypoint
   sin esa capa, quedaría hueco. No duplicar lógica: documentar que
   `requireSameOrigin` es requisito de montaje.
6. **`GET /availability` no valida que `clinicId` exista/sea del tenant:**
   las queries filtran por `tenant_id + clinic_id`, así que una clínica
   ajena devuelve cero slots (sin fuga), solo es un 200 vacío en vez de 404.
7. **Superadmin con `?tenantId=` inexistente:** no se valida existencia;
   las lecturas devuelven vacío y las escrituras chocarían con FK. Sin
   impacto de aislamiento (ver «Superadmin y tenant»).
8. **Contraseña demo en el bundle del front:** el bloque demo de
   `AdminApp.tsx` está gateado por `demo`, pero el string de la contraseña
   demo viaja siempre en el JS. Es una credencial documentada de demo; el
   control real es el guard fail-closed (T1/T2, ya cerrado) + no sembrar
   demo en producción y rotar/desactivar esos usuarios en la D1 remota
   antes de cualquier despliegue con datos reales.
9. **Sin FK compuestas `(tenant_id, id)` en el esquema — migración
   `0003` pendiente:** hoy `tenant_id` es FK simple a `tenants(id)` y cada
   referencia entre tablas tenant-scoped es FK simple al `id` padre; la
   DB por sí sola no impide que una fila apunte a clínica/doctora/
   servicio/paciente/cita de otro tenant. El aislamiento es de
   **aplicación**: cada handler filtra/valida por `tenant_id` (hoy lo
   hacen, T4 incluido). Cerrarlo exige una migración `0003` **todavía no
   creada ni aplicada** (solo existen `0001`, `0002` y `seed-demo.sql`)
   con `UNIQUE(tenant_id, id)` en padres + FK compuestas; hasta entonces
   no afirmar garantía de DB.

## Orden sugerido de lo que queda
1. Operativo antes de producción: voltear `APP_ENV`/`DEMO_MODE` y
   desactivar/rotar usuarios demo en la D1 remota (residual 8); el código ya
   es fail-closed aunque se olvide.
2. Residual 1 (JOINs/`SELECT *` en integraciones): endurecimiento barato
   de la misma clase que T5. (El residual 3, claves hash en el saneo de
   payload, ya quedó cerrado en el cierre.)
3. Residuales 2, 5, 6, 7: allowlist de salida en ai-settings, documentar
   requisito de montaje CSRF, 404 en availability y validación de existencia
   del tenant superadmin.
4. Residuales 4 y 9: decisión de negocio (alcance por doctora) y de
   esquema (FK compuestas en migración `0003` futura, hoy no creada)
   cuando se toque esa capa.
5. Puerta final sobre árbol congelado: suite + typecheck + build +
   **smoke 15/15** (pendiente; el 14/14 histórico no lo sustituye),
   verificando de paso mark-read y validaciones de settings del cierre.
   Solo después, repo privado con commit remoto verificado y/o deploy
   demo: hoy **sin repo, sin deploy y sin URL** verificados, y las claves
   de DeepSeek (cuenta con saldo) y Resend se cargan solo por flujo
   seguro, nunca por chat ni en el repo.
