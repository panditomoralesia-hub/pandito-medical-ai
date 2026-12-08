# REVIEW-4 — Auditoría de seguridad: auth, sesión, tenant y roles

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

Cierre documental: se leyó el código actual de auth/admin/index; **no** se
re-corrieron tests ni smoke en este cierre y no se desplegó nada. El texto
original es la foto histórica (snapshot de `admin.ts` citado abajo); donde
contradiga esta sección, manda esta sección. «Parcial» = parte verificada
en código y parte sin cerrar o no re-verificada uno a uno, sin inventar
cierre total.

**Estado común:** DeepSeek con saldo en la cuenta, pero **sin
`DEEPSEEK_API_KEY` cargada** (en prueba/apagado, no conectado). Resend
con cuenta abierta, pero **sin `RESEND_API_KEY` ni dominio verificado**
(sin `RESEND_FROM_EMAIL` válido; en prueba) y **`reply_to` retirado y no
usado** (el correo de contacto no es remitente ni `reply_to`).
Automatización **solo por Messenger**; teléfono/WhatsApp solo contacto
humano visible, sin WhatsApp Cloud API. Google: la plataforma/D1 es la
fuente primaria de verdad y el espejo es opcional y **no está conectado**;
v1 usa solo el calendario **`primary`** de la cuenta que consienta, sin
selector. Foto de la doctora con **tombstone** (quitar explícito
`''`/`null` = iniciales, el re-seed no la resucita) y demo con
**`noindex,nofollow`** en `index.html`. Puerta **smoke 15/15 pendiente**
sobre el árbol congelado (el 14/14 histórico no la sustituye). Manifiesto
local para GitHub: **137 archivos [histórico, no vigente] = 129 UTF-8 + 8 binarios, a
recontar/regenerar sobre el árbol congelado antes de cualquier push** (no
reutilizar el 137 si la carpeta cambió). Hoy **sin
repo, sin deploy y sin URL** verificados: ningún hallazgo «cerrado en
código» está verificado en un despliegue real.

| # | Estado al cierre | Evidencia / hueco |
|---|---|---|
| C1 Credenciales demo/superadmin | ✅ Cerrado en código, ⏳ operativo | Guard demo fail-closed (`worker/auth/demo-guard.ts`) en login y sesiones: cuentas demo solo con señal demo explícita y sin señal negativa. `wrangler.jsonc` sigue en demo explícito a propósito; antes de producción hay que voltear vars y rotar/desactivar los usuarios demo en la D1 remota (hoy no existe). |
| A1 `requireRole` sin usar | ✅ Cerrado en código | `requireRole`/`adminOnly` aplicados por ruta (export, finanzas, servicios, settings, integraciones, etc.). |
| A2 FK cruzadas entre tenants | ✅ Cerrado en app, ⏳ en DB | `assertBelongs` valida FKs entrantes contra el tenant. FK compuestas `(tenant_id,id)` siguen pendientes en una migración `0003` no creada. |
| A3 Settings sin allowlist | ✅ Cerrado en código | Allowlist `site`/`faq`/`privacy` en la ruta genérica, límite 64 KB y upsert que actualiza `is_public`. |
| A4 Rate limit de login | 🟡 Parcial | Incremento atómico con `RETURNING`, cubeta por IP además de IP+email y `clientIp` solo desde `cf-connecting-ip`. Turnstile en login/bloqueo progresivo no verificados como cerrados. |
| M1 PBKDF2 100k vs OWASP/Free | ⏳ Pendiente (parcial) | Siguen 100 000 iteraciones; rehash al login ya cableado. Sin deploy no hay medición CPU en Free ni decisión Paid; 600k no aplicado. |
| M2 TOTP/MFA ignorado | ✅ Cerrado fail-closed | Si `mfa_enabled` no está apagado explícito, login responde `mfa_not_available` y la sesión se revoca. El flujo TOTP completo sigue sin existir (a propósito, no expuesto). |
| M3 Sesión 7 días sin idle/revocación | ⏳ Pendiente | Sigue TTL absoluto de 7 días; no se verificaron idle timeout, `__Host-`, revocación global ni guardado de `tenant_id`/`ip_hash`/user-agent al crear sesión. |
| M4 CSRF solo SameSite | ✅ Cerrado en código | `requireSameOrigin` montado en `/api/auth/*` y `/api/admin/*` antes de las rutas. |
| M5 `SELECT *` / `manage_token_hash` | ✅ Cerrado en código | Admin usa columnas explícitas; `manage_token_hash` ya no aparece en `worker/routes/admin.ts`. |
| M6 Alcance por doctora | ⏳ Pendiente/decisión | No se verificó filtro por doctora del usuario; sigue siendo decisión de negocio a documentar o implementar. |
| M7 Export CSV | ✅ Cerrado en código | Solo `clinic_admin`, anti-fórmulas (`=+-@`), `LIMIT 5000`, `Cache-Control: no-store` y auditoría. |
| M8 Superadmin cae a `tenant-demo` | ✅ Cerrado en código | Ya no hay fallback `tenant-demo` en admin; sin tenant efectivo se exige parámetro. |
| B1–B7 Baja | 🟡 Parcial | Cerrados/parciales verificados: límites de cuerpo (256 KB admin, 64 KB settings), `no-store`/`nosniff` en API y nombres de secretos Google del contrato. No re-verificados uno a uno: auditoría/`ip_hash`, helpers genéricos, CSP/Referrer-Policy, `SESSION_SECRET` (sigue declarado) y demás menores. |

Orden original actualizado: C1/A1/A2/A3/M8 cerrados en código; antes de
pacientes reales quedan sobre todo M1 (decisión Paid/PBKDF2), M3, M6,
FK compuestas `0003`, rotación de usuarios demo y la puerta smoke 15/15.

- **Alcance:** `worker/auth/*`, `worker/lib/*`, `worker/routes/auth.ts` y el uso de
  `requireAuth`/`tenantScope`/`requireRole` en `worker/routes/admin.ts` (agente 6).
  Referencias de apoyo: `CONTRACT.md`, `migrations/0001_init.sql`, `migrations/seed-demo.sql`,
  `worker/index.ts`, `wrangler.jsonc`.
- **Método:** solo lectura de código; no se editó código. `admin.ts` estaba en curso durante la
  revisión: las líneas citadas corresponden al snapshot de las 20:39:38 UTC del 2026-12-07
  (sha256 `b7cccb96437e2a7b1e57760a9de35300edc6fb8cf77a662de88b60fb1b9ee406`, 1130 líneas).
  Si agente 6 sigue editando, re-verificar líneas antes de aplicar correcciones.
- **Veredicto corto:** la base de auth (agente 4) es sólida: sesión opaca hasheada, cookie
  HttpOnly/Secure/Lax, error genérico + hash señuelo, `tenantScope` fail-closed para no-superadmin.
  Los problemas están en la **capa de autorización de `admin.ts`** (roles casi sin aplicar),
  en **credenciales demo conocidas con superadmin**, y en detalles de rate limit / PBKDF2 / TOTP
  que hay que cerrar antes de datos reales.

Severidades: **Crítica** = compromiso total si se despliega así · **Alta** = escalación de
privilegios o fuga relevante entre roles/tenants · **Media** = abuso viable con condiciones ·
**Baja** = endurecimiento / deuda.

---

## Crítica

### C1. Credenciales demo públicas, incluida superadmin, sin guard de entorno
- `migrations/seed-demo.sql:10-12` documenta y `:39-48` siembra
  `admin@demo.panditomedical.ai`, `super@demo.panditomedical.ai` (superadmin) y
  `doctor@demo.panditomedical.ai` con contraseñas conocidas (también en `CONTRACT.md`).
- Nada impide usarlas fuera de demo: `worker/routes/auth.ts:42-94` no revisa
  `APP_ENV`/`DEMO_MODE`, y `wrangler.jsonc` trae `DEMO_MODE=true` por defecto.
  Si el seed se aplica a la D1 remota y la URL es pública, cualquiera entra como superadmin
  y con `?tenantId=` opera **cualquier tenant** (`worker/auth/middleware.ts:46-47`).
- **Corrección exacta (coordinador):**
  1. No sembrar el usuario superadmin en D1 remota; el seed demo es solo local/demo etiquetada.
  2. Guard en login: si `APP_ENV !== 'demo' && DEMO_MODE !== 'true'` y el email termina en
     `@demo.panditomedical.ai` → mismo `invalidCredentials()` (sin revelar el motivo).
  3. Antes de cualquier despliegue público: rotar/desactivar (`is_active=0`) los 3 usuarios demo
     o cambiar contraseñas por unas no documentadas, y verificar con una query en la D1 remota
     que no queda ningún usuario con contraseña conocida.

---

## Alta

### A1. `requireRole` no se usa en admin; casi todo endpoint sensible acepta cualquier rol
- `worker/routes/admin.ts:8,14` importa y aplica solo `requireAuth, tenantScope`.
  `requireRole` (definido en `worker/auth/middleware.ts:31-40`) **no aparece** en `admin.ts`.
- En su lugar hay un duplicado local `requireAdminRole` (`admin.ts:44-47`, clinic_admin/superadmin)
  aplicado solo en 8 escrituras: `PUT /business-hours` (:616), `PUT /settings/:key` (:786),
  `PUT /automations` (:977), `PUT /templates` (:1012), `PUT /ai-settings` (:1069),
  `POST/DELETE /knowledge-base` (:1098,:1117).
- Consecuencia: una cuenta **receptionist** (o doctor) hoy puede, entre otros:
  - `GET /patients/export.csv` (:484): exportar **todas** las pacientes (nombre, teléfono, correo).
  - `GET /payments` (:691), `POST /payments` (:703), `GET /finance/summary` (:733): ver y
    **crear** finanzas, incluidos `status:'refunded'|'cancelled'`, `direction:'expense'` y
    `paid_at` arbitrario en el pasado (:710,:724,:727). Sin idempotencia ni tope de monto.
  - `GET /dashboard` (:242): incluye ingresos del mes/día (`revenueMonth/revenueToday`, :252,:289).
  - `POST/PATCH/DELETE /services` (:567,:580,:588): cambiar precios/duraciones o borrar servicios.
  - `POST/DELETE /blocked-slots` (:656,:681): bloquear o desbloquear la agenda completa.
  - `GET /settings/:key` (:779): leer **cualquier** clave (ver A3).
  - `GET /integrations` + `POST /integrations/:provider/test` (:918,:922): ver qué proveedores
    están configurados y disparar "pruebas" (hoy no llaman fuera; el día que llamen, será
    gasto/envío disparable por receptionist).
  - `GET /automations|templates|ai-settings|knowledge-base|notification-logs`
    (:970,:998,:1060,:1084,:1039): leer configuración IA/plantillas y logs con destinatario
    (correo/PSID, `notification_logs.recipient`).
  - `GET /conversations`, `GET /conversations/:id/messages`, `POST .../reply|pause-ai|resume-ai`
    (:797,:810,:838-840): leer hilos completos y responder como la clínica.
- **Corrección exacta:** importar `requireRole` y aplicarlo por ruta (superadmin ya pasa siempre,
  `middleware.ts:35`); eliminar `requireAdminRole` local para no tener dos fuentes de verdad.
  Matriz mínima propuesta (coordinador confirma la de negocio):

  | Endpoint | Roles |
  |---|---|
  | `GET /patients/export.csv` | `clinic_admin` |
  | `GET /finance/summary`, `GET /payments` | `clinic_admin` (+`doctor` solo si se decide) |
  | `POST /payments` | `clinic_admin`,`receptionist` pero forzando `status='paid'`, `direction='income'`, `paid_at=now` si no es admin; `refunded/expense/backdate` solo `clinic_admin` |
  | `GET /dashboard` | todos, pero omitir `revenue*` si el rol no es `clinic_admin` |
  | `POST/PATCH/DELETE /services` | `clinic_admin` |
  | `POST/DELETE /blocked-slots` | `clinic_admin`,`doctor` |
  | `GET/PUT /settings/:key`, `GET /integrations`, `POST /integrations/:provider/test` | `clinic_admin` |
  | `GET /automations|templates|ai-settings|knowledge-base|notification-logs` | `clinic_admin` (PUT ya lo es) |
  | conversaciones (leer/responder/pausar) | `clinic_admin`,`doctor`,`receptionist` si es su trabajo; si no, `clinic_admin`,`doctor` |
  | citas/pacientes (operación diaria) | todos los roles del tenant (ver M6 sobre alcance doctor) |

  Añadir tests: receptionist recibe 403 en export/finanzas/servicios/settings/integraciones.

### A2. Referencias cruzadas entre tenants por FK sin validar (PATCH cita, servicios, bloqueos)
Las queries directas sí filtran por `tenant_id` (ver "Lo que está bien"), pero varios IDs que
vienen del cliente se guardan **sin comprobar que pertenecen al tenant**. Las FK de SQLite solo
comprueban existencia, no coincidencia de tenant (no hay FK compuestas en `0001_init.sql`):
- `PATCH /appointments/:id` `admin.ts:419-421`: acepta `service_id`/`doctor_id`/`clinic_id` de
  otro tenant. El servicio se busca con tenant (:430) pero no se rechaza si es `null`, y
  doctor/clínica ni se buscan. Al reagendar se crean filas en `appointment_slots` con ese
  `doctor_id` ajeno, y `UNIQUE(doctor_id, slot_start)` (`0001_init.sql:363`) es **global**:
  un tenant puede **bloquear la agenda de la doctora de otro tenant** (DoS cruzado).
- `POST/PATCH /services` vía `serviceData` `admin.ts:550-565` (:564): `clinic_id` sin validar.
- `POST /blocked-slots` `admin.ts:669-670`: `clinic_id`/`doctor_id` sin validar.
- (Correctos como referencia: `POST /appointments` valida servicio/clínica/doctora/paciente con
  tenant; `POST /payments` valida cita y paciente; `PUT /business-hours` valida clínica.)
- **Corrección exacta:** helper `assertBelongs(db, tabla, tenant, id)` →
  `SELECT id FROM <tabla> WHERE tenant_id=? AND id=?`, 404 si no existe; aplicarlo a todo
  `*_id` entrante en PATCH citas, servicios y bloqueos antes de escribir. Ideal a futuro:
  FK compuestas `(tenant_id, doctor_id) REFERENCES doctors(tenant_id, id)` con `UNIQUE(tenant_id,id)`
  en las tablas padre, para que la DB lo garantice aunque un handler olvide validar.

### A3. `GET/PUT /settings/:key` sin allowlist de claves: lectura total y bypass de validadores
- `admin.ts:779-793`: cualquier rol lee cualquier clave; `clinic_admin` escribe cualquier clave
  con JSON arbitrario y sin límite de tamaño. Eso permite saltarse los validadores dedicados
  escribiendo directo `automations`, `templates`, `ai-settings` o `knowledge-base`, y crear
  claves nuevas que mañana otro código podría interpretar como configuración sensible.
- `putSetting` (`admin.ts:133-146`) calcula `is_public` para `site|faq|privacy` pero el
  `ON CONFLICT(tenant_id,key) DO UPDATE` solo actualiza `value`, **no `is_public`**: una clave
  creada privada que luego deba ser pública (o viceversa) queda con la visibilidad vieja.
  (La ruta pública se protege además con `key IN ('site','faq','privacy')`, bien.)
- **Corrección exacta:** `GET` solo `clinic_admin` (A1); allowlist de claves escribibles por esta
  ruta (`site`, `faq`, `privacy`) y rechazar el resto con 400 (las demás se editan por su
  endpoint dedicado); límite de tamaño del JSON (p. ej. 64 KB); en el upsert incluir
  `is_public = excluded.is_public`.

### A4. Rate limit de login evadible: no atómico y una sola dimensión
- `worker/lib/ratelimit.ts:57-82`: lectura y escritura separadas
  (`SELECT count` → `UPDATE count = row.count+1`). Bajo concurrencia, N peticiones paralelas leen
  el mismo `count` y escriben el mismo `count+1`: el límite de 10/15 min
  (`worker/routes/auth.ts:39-48`) se puede rebasar con una ráfaga paralela.
- Una sola cubeta `login:<ip>:<email>`: rotar IP ⇒ intentos ilimitados contra una cuenta;
  rotar email ⇒ *password spraying* ilimitado desde una IP. No hay Turnstile en login aunque el
  secreto existe en el contrato, ni bloqueo progresivo por cuenta.
- `clientIp` (`worker/lib/db.ts:115-121`) cae a `X-Forwarded-For` (primer valor, controlable por
  el cliente) si falta `cf-connecting-ip`: fuera del borde de Cloudflare la cubeta por IP es
  falsificable. En `workers.dev`/dominio proxied, `cf-connecting-ip` sí viene puesto por CF.
- Si D1 falla, cae a memoria por isolate (`ratelimit.ts:88-91`): con muchos isolates el límite
  efectivo se multiplica; el `Map` en memoria nunca expulsa entradas viejas (:28).
- **Corrección exacta:** incremento atómico en una sentencia, p. ej.
  `INSERT INTO rate_limits(...) VALUES(?,1,?,?) ON CONFLICT(bucket_key) DO UPDATE SET
  count = CASE WHEN window_start <= ? THEN 1 ELSE count+1 END,
  window_start = CASE WHEN window_start <= ? THEN excluded.window_start ELSE window_start END
  RETURNING count, window_start`; tres cubetas (ip+email 10/15min, email 30/h, ip 100/h);
  Turnstile obligatorio tras 5 fallos de la cuenta; no confiar en XFF salvo que el despliegue
  lo garantice (documentar). Limpieza periódica de `rate_limits` vencidas en el cron.

---

## Media

### M1. PBKDF2 100k vs OWASP 600k y vs CPU de Workers Free (10 ms)
- `worker/auth/password.ts:13` usa 100 000 iteraciones PBKDF2-HMAC-SHA256, salt 16 B, clave 32 B.
  OWASP recomienda ≥600 000 para PBKDF2-HMAC-SHA256. Pero Workers Free da **10 ms de CPU por
  invocación** (docs Cloudflare, Limits) y `deriveBits` nativo a 100k ya consume del orden de
  ~20 ms de CPU medidos en la práctica: en Free, logins sostenidos pueden terminar en
  Error 1102 (`exceededCpu`), y cada intento —incluido el señuelo para emails inexistentes—
  quema ese CPU sin autenticar (amplificación de DoS: rotar emails evade la cubeta A4 y cada
  request cuesta PBKDF2 + escrituras D1 de rate limit y auditoría).
- Subir a 600k sin más empeora CPU/latencia ~6× y hay que verificar el tope de iteraciones que
  acepte el runtime en producción antes de prometerlo. Bajarlo debilita el hash. No hay salida
  gratis en Free para producción con pacientes reales.
- Agravantes en código: `MAX_VERIFY_ITERATIONS = 1_000_000` (`password.ts:17,57`) permite que un
  hash corrupto/manipulado en DB cueste 10× por login; `verifyPassword` promete "nunca lanza"
  (:69-78) pero `derive()` puede lanzar (p. ej. iteraciones no soportadas) y
  `worker/routes/auth.ts:66` no lo captura → 500 en vez del 401 genérico (fuga de que la cuenta
  existe + DoS). `needsRehash` (`password.ts:81-84`) existe pero **nadie lo llama**: no hay
  upgrade de hash al login ni `last_login_at`.
- **Corrección exacta:** (1) decisión de coordinador/Pandito: Workers Paid para producción
  (CPU 30 s default) o aceptar 100k documentando la desviación OWASP solo para demo;
  (2) medir CPU real del login desplegado (`wrangler tail`/observability) antes de fijar
  iteraciones; si se sube, rehash transparente al login con `needsRehash` + `hashPassword`;
  (3) bajar `MAX_VERIFY_ITERATIONS` a lo que el runtime soporte (verificado en prod) y envolver
  `verifyPassword` en try/catch → `false`; (4) WAF/rate-limit de Cloudflare delante de
  `/api/auth/login` para cortar la amplificación antes del Worker.

### M2. TOTP: correctamente NO expuesto, pero el esquema sugiere MFA que el login ignora
- Bien: `worker/auth/totp.ts` es solo librería (RFC 6238, vectores probados) y
  `worker/routes/auth.ts:13-16` documenta por qué no hay endpoints. Nadie puede enrolarse ni
  verificar: no hay superficie de ataque TOTP hoy.
- Pero `migrations/0001_init.sql:106-107` ya trae `users.mfa_secret` / `mfa_enabled`, y el login
  **ignora `mfa_enabled`**: si alguien lo pone en 1 creyendo activar MFA, la cuenta sigue
  entrando solo con contraseña (falsa sensación de seguridad). El comentario de `totp.ts:5-13`
  dice que falta la columna; en realidad existe, lo que falta es todo lo demás: cifrado del
  secreto en reposo (AES-GCM con clave dedicada, no `SESSION_SECRET` reutilizado), códigos de
  recuperación hasheados, paso MFA con sesión parcial, rate limit de verificación y
  **anti-replay** (`verifyTotp` :107-131 acepta ±1 paso = ventana de 90 s y no registra el
  último paso usado; el propio comentario :104-105 lo admite). `verifyTotp` tampoco exige
  longitud mínima del secreto decodificado.
- **Corrección exacta:** mientras no exista el flujo completo, login *fail-closed*:
  si `row.mfa_enabled` es 1 → responder 403 `mfa_not_available` (o el genérico) en vez de
  dejar pasar solo con contraseña; corregir el comentario de `totp.ts`. Al implementarlo:
  secreto cifrado, anti-replay con `mfa_last_step`, máx. 5 intentos/15 min por usuario,
  recuperación de un solo uso, y MFA obligatorio al menos para `superadmin`/`clinic_admin`.

### M3. Sesión de 7 días sin idle timeout, sin rotación ni revocación global
- `worker/auth/session.ts:19-20,106-114`: cookie `pm_session` HttpOnly+Secure+SameSite=Lax,
  token 32 B aleatorio, en DB solo SHA-256 (:35-47), expiración absoluta 7 días, logout borra
  la fila (:97-100). Eso está bien. Falta:
  - Sin expiración por inactividad ni renovación: una cookie robada vale 7 días completos.
  - Sesiones concurrentes ilimitadas; `createSession` no guarda `tenant_id`/`ip_hash`/`user_agent`
    aunque la tabla los tiene (`0001_init.sql:121-133`), así que no hay forma de listar/revocar
    sesiones de un usuario ni detectar uso anómalo. Cambiar contraseña/rol en DB no revoca
    sesiones (el rol sí se lee fresco en cada request, `session.ts:75-91`, y `is_active` se
    respeta: eso está bien).
  - Sin prefijo `__Host-` y `Path=/`: un subdominio comprometido podría fijar cookies para el
    dominio padre (no sobrescribe esta si es host-only, pero `__Host-` lo cierra del todo).
- **Corrección exacta:** idle timeout (p. ej. 12 h con `last_seen_at` actualizado como mucho
  cada 15 min) + absoluto 7 días; guardar `tenant_id`, `ip_hash` (HMAC, ver B2) y user-agent;
  endpoint/función `revokeAllSessions(userId)` invocada al cambiar contraseña/rol/desactivar;
  renombrar cookie a `__Host-pm_session` (exige Secure + Path=/ + sin Domain: ya se cumple).

### M4. CSRF: solo SameSite=Lax, sin chequeo de Origin ni token
- No hay middleware CSRF/Origin en `worker/index.ts` ni en los routers. `SameSite=Lax` bloquea
  la cookie en POST cross-site en navegadores modernos, pero quedan: subdominio *same-site*
  atacante, la ventana "Lax-Allow-Unsafe" de Chrome (cookie recién creada enviada en POST
  cross-site durante ~2 min tras el login), y GETs con efecto/descarga
  (`/patients/export.csv` viaja con navegación top-level).
  Ojo: `admin.ts` parsea JSON sin exigir `Content-Type: application/json` (`body()` :27-29),
  así que un POST simple `text/plain` cross-site llega al handler si la cookie viaja
  (cancelar cita, crear pago, responder conversación, logout).
- **Corrección exacta:** middleware para métodos mutantes en `/api/auth` y `/api/admin` que
  exija `Origin` (o `Referer` si falta) del mismo host, 403 si no coincide; y/o
  `SameSite=Strict` (la SPA es same-origin, no hay flujo cross-site que romper).
  Exigir `Content-Type: application/json` en cuerpos JSON.

### M5. `SELECT *` devuelve columnas que el rol no necesita (incl. `manage_token_hash`)
- `APPT_SELECT` (`admin.ts:220-228`) hace `a.*`: expone `manage_token_hash`,
  `internal_notes`, `google_event_id`, etc. a cualquier rol en dashboard/citas/detalle paciente.
  Es el hash, no el token, pero no hay razón para entregarlo (y si el token fuera corto,
  sería crackeable offline).
- Igual patrón: `GET /meta` `SELECT * FROM doctors` (:303) entrega `phone`, `email`,
  `google_calendar_id`, `user_id` a receptionist; pacientes `p.*` incluye `messenger_psid` y
  `date_of_birth`; conversaciones `conv.*` incluye `external_id` (PSID); mensajes `SELECT *`
  incluye `external_message_id`/`metadata_json`; `notification-logs` `SELECT *` incluye
  `recipient` y `payload_json` si cae a `notification_jobs` (:1044).
- **Corrección exacta:** listas explícitas de columnas por endpoint (allowlist de salida),
  nunca `*` hacia el cliente; en especial excluir `manage_token_hash`, PSIDs y
  `google_calendar_id` salvo rol admin.

### M6. Alcance por doctora inexistente: `doctor` ve y edita todo el tenant
- Ninguna query filtra por la doctora del usuario (`doctors.user_id` existe en el esquema pero
  admin no lo usa): un `doctor` ve todas las pacientes, citas, pagos y conversaciones del
  consultorio y puede reagendar/cancelar citas de otra doctora. Puede ser decisión de negocio
  (clínica pequeña, agenda compartida), pero hoy es implícita y no está documentada en el contrato.
- **Corrección exacta:** coordinador decide y lo documenta en `CONTRACT.md`. Si el doctor debe
  ver solo lo suyo: resolver `doctorId` desde `doctors.user_id = user.id` en `requireAuth` y
  filtrar citas/pacientes/conversaciones por ese `doctor_id` cuando `role='doctor'`.

### M7. Export CSV: inyección de fórmulas, sin límite ni `Cache-Control`
- `admin.ts:484-496`: escapa comillas (:491) pero no neutraliza celdas que empiezan con
  `=`, `+`, `-`, `@` (nombre de paciente controlado por quien reserva en público ⇒ fórmula al
  abrir en Excel/Sheets). Sin `LIMIT` (exporta todo el tenant), sin `Cache-Control: no-store`.
  La auditoría `patients.export` sí se registra (:494), bien.
- **Corrección exacta:** prefijar `'` a celdas que empiecen con `=+-@\t\r`; rol admin (A1);
  `Cache-Control: no-store`; considerar límite/paginación.

### M8. Superadmin sin `?tenantId=` cae en silencio a `tenant-demo`
- `admin.ts:34-38`: `tenantId()` re-lee el query param y si superadmin no trae tenant devuelve
  `'tenant-demo'` hardcodeado. Contradice el diseño de `middleware.ts:13-14` (tenantId=null y
  el handler exige) y es peligroso: un superadmin que olvida el parámetro opera sobre el tenant
  demo creyendo que es otro (o viceversa al salir a producción con tenant real).
  Además duplica la lógica de `tenantScope`: dos fuentes de verdad para el tenant efectivo.
- **Corrección exacta:** `tenantId(c)` devuelve solo `c.get('tenantId')`; si es `null`
  (superadmin sin parámetro) → 400 `tenant_required`. Borrar el fallback `'tenant-demo'`.
  Auditar todo acceso superadmin a tenant ajeno (ver B2).

---

## Baja

### B1. Enumeración de cuentas: bien cerrada, con residuos menores
- Bien: mismo 401 genérico y hash señuelo de igual coste para email inexistente
  (`auth.ts:59-80`, `password.ts:92-101`); cuenta inactiva responde igual.
- Residuos: (a) hash almacenado corrupto o de pocas iteraciones ⇒ verificación rápida o 500
  (M1) que delata existencia por tiempo/error; (b) `400` si el email no tiene formato vs `401`
  si lo tiene (no delata existencia, solo formato); (c) el 429 delata que esa pareja ip+email
  ya intentó 10 veces (información del propio atacante). Corrección: la de M1 (try/catch +
  verificar contra el señuelo también cuando el hash parsea mal).

### B2. Auditoría incompleta y `ip_hash` reversible
- `worker/lib/db.ts:88-112`: `audit()` nunca lanza (bien para no tumbar el login) pero un fallo
  de auditoría solo va a `console.error`; `ip_hash` es SHA-256 sin sal de la IP (:105):
  el espacio IPv4 se revierte por diccionario. Usar HMAC-SHA256 con secreto dedicado.
- `auth.ts` audita login ok/fallo/rate-limit/logout, pero guarda el **email en claro** en
  `metadata` (:52,:76): minimizar (hash o solo user_id cuando existe).
- En admin, la auditoría local (`admin.ts:112-121`) no incluye IP ni distingue acceso
  superadmin a otro tenant; no se auditan lecturas sensibles (finanzas, pacientes,
  conversaciones), denegaciones 403 de rol/tenant, ni `settings` leídos.
  Corrección: auditar denegaciones y lecturas sensibles (export ya se audita), e incluir
  `actor_role` + `tenant_id` efectivo + marca `via_superadmin`.

### B3. Helpers genéricos de admin son *fail-open* ante esquema inesperado
- `updateRow` (`admin.ts:100-109`): la cláusula `tenant_id` solo se añade si la columna existe
  según `columns()`; si mañana se usa con una tabla sin `tenant_id` (o la caché de columnas,
  :50-60, quedó vieja tras una migración), actualiza por `id` a secas, cruzando tenants.
  `insertStmt/insertRow` (:86-99) no exigen `tenant_id` en los datos y varios handlers ignoran
  el `false` de retorno (p. ej. crear servicio/pago/bloqueo/mensaje puede "succeed" 201 sin
  insertar nada, con auditoría de algo que no pasó).
- `columns()` interpola el nombre de tabla en `PRAGMA table_info(${table})` (:55): hoy todos
  los llamadores pasan constantes internas, pero el helper es inseguro si alguien le pasa input.
- **Corrección exacta:** `updateRow`/`insertRow` lanzan si la tabla no tiene `tenant_id` o si
  `data.tenant_id !== tenant`; allowlist de tablas en `columns()`; handlers comprueban el
  resultado del insert y responden 500 honesto si no insertó.

### B4. Sin límites de tamaño en cuerpos ni listas
- `readJsonBody` (`worker/lib/validate.ts:47-53`) y `body()` de admin parsean sin tope de
  bytes; textos (`notes`, respuesta de conversación, contenido knowledge-base, `settings`)
  y listas (`business-hours`, `automations`, `templates`) sin longitud máxima: un rol bajo
  puede inflar D1 o armar batches enormes. `GET /knowledge-base` y export sin `LIMIT`.
- Corrección: tope de body (p. ej. 256 KB general, 64 KB settings), longitudes por campo,
  `LIMIT` en listados que faltan.

### B5. Cabeceras de seguridad y caché ausentes
- `worker/index.ts` no pone `Cache-Control: no-store` en `/api/auth` ni `/api/admin`
  (respuestas con datos de pacientes/finanzas cacheables por el navegador), ni cabeceras tipo
  `X-Content-Type-Options: nosniff`, `Referrer-Policy`, CSP para la SPA.
  Corrección: middleware global: `no-store` en `/api/*`, `nosniff`, `Referrer-Policy: no-referrer`
  (o `same-origin`), y CSP acorde a la SPA cuando se despliegue.

### B6. Deriva de configuración de integraciones (nombres de secretos)
- `admin.ts:878` busca `GOOGLE_CALENDAR_CLIENT_ID/SECRET`, `GOOGLE_SERVICE_ACCOUNT_JSON` o
  `GOOGLE_CALENDAR_REFRESH_TOKEN`, pero el contrato define `GOOGLE_CLIENT_ID`,
  `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` y `TOKEN_ENCRYPTION_KEY`
  (decisión Google Calendar espejo). `worker/lib/types.ts:31-50` no declara ninguno de los de
  Google, por lo que admin castea `env` a `Record` (:877) y el estado reportado será
  "no configurado" aunque el coordinador ponga los secretos correctos. La vía *service account*
  además contradice el OAuth por tenant/doctor decidido.
- Corrección: declarar en `Env` los secretos del contrato y leer exactamente esos nombres;
  quitar service-account/refresh-token de la detección. `SESSION_SECRET` queda sin uso
  (sesiones opacas no lo necesitan): documentarlo o retirarlo del contrato para no confundir.

### B7. Detalles menores de auth/lib
- `worker/auth/middleware.ts:42-55`: `tenantScope` para no-superadmin devuelve 403 si piden otro
  tenant (bien, no ignora en silencio); ese 403 confirma que el parámetro se procesa, no revela
  datos. Superadmin puede pedir un `tenantId` inexistente y los handlers devuelven listas
  vacías/404 según el caso: validar existencia del tenant daría errores más honestos.
- Login busca `lower(email)=?` (`auth.ts:60`) pero `users.email` es `UNIQUE` sensible a
  mayúsculas en SQLite: si algún día se insertan usuarios sin normalizar, podrían coexistir
  `A@x` y `a@x` y `.first()` elegiría uno arbitrario. Corrección: índice único sobre
  `lower(email)` o `COLLATE NOCASE` en la columna.
- `parseLoginBody` acepta contraseña de hasta 256 caracteres (`validate.ts:40`): razonable;
  documentar que no hay política de contraseñas porque aún no hay alta/cambio de contraseña
  (cuando exista: mínimo 12, lista de contraseñas comunes, cambio con revocación de sesiones M3).
- `errors.ts`/`jsonError` no filtra internos (bien); pero admin no tiene `onError`: un error D1
  no capturado sale como 500 por defecto de Hono fuera del formato `{error,code}` del contrato.

---

## Lo que está bien (no tocar sin motivo)

- **Tenant en queries directas:** en el snapshot auditado, toda query de `admin.ts` sobre tablas
  tenant-scoped filtra por `tenant_id = ?` con el tenant efectivo, y los JOINs emparejan
  `x.tenant_id = a.tenant_id` (citas :220-228, pagos :691-697, conversaciones :797-808,
  subconsultas de pacientes). No encontré queries sin `tenant_id` que lean/escriban datos de
  otro tenant; el hueco son las **referencias FK entrantes** (A2), no los SELECT/UPDATE/DELETE.
- **Middleware:** `requireAuth` + `tenantScope` aplicados a todo `/api/admin` (`admin.ts:14`);
  no-superadmin jamás opera otro tenant aunque mande `?tenantId=`; usuario sin tenant o
  inactivo o con rol inválido ⇒ fail-closed (`session.ts:53-66`).
- **Sesión/cookie:** token opaco 256 bits, hash en DB, HttpOnly+Secure+Lax, revocación real al
  logout, expiración comprobada en servidor y fila vencida borrada.
- **Login:** error genérico idéntico, hash señuelo, comparación en tiempo constante
  (`db.ts:66-71`), rate limit antes de verificar contraseña, auditoría sin contraseñas/tokens,
  email normalizado, contraseña no recortada y con tope de longitud.
- **TOTP no expuesto** hasta tener cifrado/recuperación/replay (M2): decisión correcta.
- **Secretos:** ningún secreto en código; integraciones reportan solo `configured` sin valores;
  settings públicas con doble filtro (`is_public` + allowlist de claves en la ruta pública).
- **Tests auth 14/14** cubren formato PBKDF2/compatibilidad seed, sesión, TOTP RFC, login,
  enumeración básica, logout, aislamiento tenant, `requireRole` y rate limit secuencial.
  Faltan tests de: roles por endpoint admin (A1), FK cruzadas (A2), rate limit concurrente (A4),
  CSRF/Origin (M4), CSV injection (M7), superadmin sin tenant (M8).

## Orden sugerido para el coordinador

1. **C1** (antes de cualquier URL pública) → 2. **A1+A3** (roles + settings, una sola pasada
   con `requireRole`) → 3. **A2** (validar FKs) → 4. **M8** (quitar fallback demo) →
   5. **A4+M1** (rate limit atómico + decisión Paid/PBKDF2) → 6. **M2** fail-closed MFA →
   7. M3-M7 y B1-B7 como endurecimiento previo a pacientes reales.
