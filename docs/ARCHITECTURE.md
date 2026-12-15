# PANDITO MEDICAL AI — Arquitectura (estado real del código)

Plataforma de administración de consultorios (primero ginecología). **D1 es la fuente de
verdad**; Google Calendar es solo un **espejo opcional, hoy no conectado** (§6).
Automatización de mensajería: **solo Facebook Messenger + correo Resend** — **sin
WhatsApp Cloud API, webhook ni canal de avisos por WhatsApp** (los canales del esquema
son `email | messenger | both`). El teléfono/WhatsApp de **contacto visible** del
consultorio, **956 509 1964** (autorizado para publicarse), sí aparece en la UI como
enlace humano `tel:`/`wa.me` y como dato editable de contacto; eso **no** lo convierte
en canal automatizado ni significa que un robot atienda ese número. No es expediente
clínico: no guarda diagnósticos, notas clínicas ni estudios.

> **Estado / despliegue (honesto):** demo **sin pacientes reales** (datos demo ficticios; no debe
> recibir datos reales, §9). Este documento describe el código presente en este proyecto, no un
> despliegue ni un repositorio remoto: **sin repo GitHub ni despliegue Cloudflare verificados
> todavía**. `wrangler.jsonc` trae `APP_ENV=demo`,
> `DEMO_MODE=true`, el `database_id` de D1 todavía como `REPLACE_AFTER_CREATE` y
> **sin `APP_BASE_URL`**. **Todavía no hay repo GitHub, despliegue Cloudflare ni URL pública verificados**: no se afirma que exista un Worker desplegado, un repositorio
> publicado, una D1/R2 remota creada ni integraciones conectadas. El manifiesto
> local pensado para GitHub es solo un **conteo histórico, no final y sin cifra
> vigente**: hay que **recontarlo y regenerarlo en el árbol congelado** al momento
> de subir, sin reutilizar ninguna cifra previa como vigente (detalle en
> `docs/GITHUB-CLOUDFLARE.md`). El snapshot UTF-8 no puede llevar los binarios
> (iconos PNG + las 4 variantes de la foto, §2) y su vía sigue **pendiente de
> decisión**. La **cuenta de Resend ya está abierta, pero sin
> clave cargada en el Worker y sin dominio verificado**, así que el correo sigue
> en **modo prueba** (`test_logged` / `not_configured`, nunca enviado; §7).
> Igual con **DeepSeek: Pandito ya tiene cuenta a su nombre y con saldo, pero
> sin `DEEPSEEK_API_KEY` cargada en la plataforma** (§8), así que el adaptador sigue
> en modo prueba/apagado hasta cargarla por flujo seguro (el default de modelo
> en código ya es `deepseek-flash`; eso no conecta nada sin clave); el saldo por sí solo
> no conecta ni enciende la IA y no se afirma conexión (§8). El espejo de Google **no está conectado** y en v1 solo
> usaría el calendario `primary` (§6). En demo explícito —y también ante señales demo
> contradictorias— hay **cero salidas externas** hacia DeepSeek, Google
> Calendar, Messenger y Resend, aunque existan credenciales guardadas; la
> **única salida externa posible** en ese estado es la verificación
> **Turnstile `siteverify`**, y solo si hay `TURNSTILE_SECRET_KEY`
> configurado (hoy no se afirma ninguna llave de Turnstile cargada; §4–§5). Sin
> credenciales, cada integración cae a su adaptador de prueba /
> `not_configured` y lo reporta como tal; nada se finge como enviado o
> sincronizado. Contrato entre agentes: `CONTRACT.md`.
>
> **Tombstone y `noindex` ya en código, sin publicar:** la semántica de quitar
> la foto con tombstone explícito y su parche de seed (§2) y el `noindex` de
> la demo (§2) ya están en el código del árbol, pero **sin publicar**: no hay
> despliegue ni respuesta pública que los verifique en vivo. La puerta de
> smoke de 15 pasos sigue **pendiente** (§10.10: el 14/14 es histórico, no un
> 15/15). El `reply_to` de Resend no es un cierre abierto: está
> **retirado/no usado** hasta autorización explícita (§7). El **consentimiento
> de uso/publicación de la foto real está por registrar** (§2) y el aviso de
> privacidad de la demo es **plantilla/texto demo editable, sin cumplimiento
> normativo declarado** (§9). **Workers Paid no está autorizado**: los límites
> del free tier y el riesgo PBKDF2/CPU quedan documentados como riesgo, no
> resueltos con un plan de pago (§9–§10).

## 1. Vista general

```
Navegador (SPA React 19 + Vite 8 + Tailwind v4)
  ├─ Público (carga inicial): sitio, disponibilidad, reserva, gestionar cita
  └─ Admin (lazy, ver §2): dashboard, agenda FullCalendar 6, pacientes,
     finanzas, conversaciones, sistema/integraciones
        │  HTTPS, JSON, cookie de sesión HttpOnly (admin)
        ▼
Cloudflare Worker (Hono, worker/index.ts) ── ASSETS: SPA estática (dist/)
  ├─ GET  /api/health
  ├─ /api/public/*            sitio, disponibilidad, reservas, waitlist, manage/:token
  ├─ /api/auth/*              login/logout/me (same-origin)
  ├─ /api/admin/google/*      OAuth/sync del espejo Google (same-origin + sesión)
  ├─ /api/admin/*             CRUD tenant-scoped, conversaciones, integraciones
  ├─ /api/webhooks/messenger  GET handshake + POST firmado (Meta)
  └─ scheduled() Cron */15    notification_jobs vencidos + refresco freeBusy Google
                                (en demo/contradicción: cero salidas a Google)
        │
        ├─ D1 (binding DB)       FUENTE DE VERDAD (ver §3–§5)
        ├─ R2 (binding MEDIA)    solo binding preparado (wrangler/tipos/health);
        │                        SIN rutas de subida/servido verificadas hoy (§2)
        ├─ Resend API            correo transaccional, fail-closed (ver §7);
        │                        hoy sin clave ni dominio: modo prueba, no envía
        ├─ Meta Graph API        Messenger, ventana 24 h (ver §8);
        │                        sin despliegue: no opera en vivo todavía
        ├─ DeepSeek API          IA con tools acotadas + validador (ver §8);
        │                        hoy con saldo pero sin clave: apagada
        └─ Google Calendar v3    espejo opcional: freeBusy → external_busy_slots (§6);
                                 hoy no conectado/desactivado
```

Un solo Worker (diseño en código, **sin desplegar** todavía, § Estado). Sin
Calendly/ManyChat/GoHighLevel/Make/n8n (Zapier solo puente Messenger
2026-12-14); Google nunca es el
motor de reservas. **Toda regla de negocio vive en el Worker**: la UI no decide
disponibilidad, precios ni permisos, solo pinta lo que la API devuelve.

## 2. Frontend y code splitting

- `src/App.tsx`: la vista pública se importa estática; **`AdminApp` se carga con
  `React.lazy` + `Suspense`** y su `import()` solo se dispara en rutas `/admin`. La
  pública no descarga el chunk del admin ni FullCalendar.
- `vite.config.ts` (Vite 8 / Rolldown): `output.codeSplitting.groups` separa
  `react-vendor` (react + react-dom + scheduler, prioridad 20) y `fullcalendar`
  (`@fullcalendar/*`, prioridad 10), para caché granular y una sola instancia de React.
- PWA: `public/manifest.webmanifest`, `public/sw.js`, `public/offline.html`.
  Service worker **v6** (`VERSION = 'v6'` en `public/sw.js`; cachés
  `pandito-medical-static-v6` / `pandito-medical-runtime-v6` y caché de assets
  con hash **sin versión** a propósito, para que una pestaña abierta conserve su
  chunk lazy tras un despliegue futuro). El service worker **nunca cachea
  `/api/*` (ni lo intercepta), `/manage/<token>` ni `/admin*`**, ni URLs con
  query (sensible o no, en subrecursos): sin red esas rutas muestran
  `offline.html`, nunca una copia guardada. Solo se guarda la cáscara pública
  `/`, `offline.html`, manifest/iconos, assets con hash de Vite (`/assets/*`,
  incluido el chunk lazy del admin como código público sin datos, que no se
  precachea) y, en runtime, **solo la variante de la foto de la doctora
  efectivamente pedida** (allowlist, sin query, MIME exacto; ninguna de las 4
  se precachea); cualquier otra imagen same-origin va a red directa. SW v6
  está en código, **sin publicar** (sin despliegue que lo sirva, § Estado).
- **Demo `noindex` — ya en código, sin publicar:** el `index.html` del árbol
  actual ya trae `<meta name="robots" content="noindex,nofollow" />` (y
  `public/offline.html` también trae `noindex,nofollow`), porque la
  disponibilidad demo es de ejemplo y no debe indexarse como consultorio
  real. Está en código pero **sin publicar**: **no hay despliegue ni respuesta
  pública que verificar**, así que no se afirma como verificado en vivo;
  tras un eventual despliegue hay que verificarlo en la respuesta pública
  antes de compartir cualquier URL. En producción real solo se retiraría tras
  validar datos y disponibilidad reales.

| Módulo | Carpeta |
|---|---|
| Pública (UI) | `src/public/*`, `src/components/*`, `src/lib/api.ts` |
| Admin (UI, lazy) | `src/admin/*` (Agenda, Conversations, Dashboard, Finance, Hours, Patients, Services, SiteEditor, System) |
| Reservas | `worker/booking/*`, `worker/routes/public.ts` |
| Auth + lib | `worker/auth/*`, `worker/lib/*`, `worker/routes/auth.ts` |
| Admin API | `worker/routes/admin.ts`, `worker/routes/google.ts` |
| Integraciones | `worker/integrations/*`, `worker/routes/webhooks.ts` |
| DB | `migrations/0001_init.sql`, `0002_fixes.sql`, `seed-demo.sql` |
| Entrada | `worker/index.ts`, `src/main.tsx`, `src/App.tsx` |

### Foto real de la doctora (4 variantes optimizadas; quitar explícito y seed tombstone ya en código, sin publicar)

La foto real de la **Dra. Blanca Carranza** fue recibida el 2026-12-07 para la
página pública; su **consentimiento de uso/publicación está por registrar**
(pendiente documental antes de publicarla; recibir el archivo no equivale a
consentimiento registrado). Los derivados optimizados viven como **assets de
la demo, editables** vía la referencia del editor (§2, tombstone incluido). **Estado exacto hoy: las 4 variantes optimizadas ya viven en el
proyecto y el código ya las consume, pero no hay publicación ni despliegue**
(ver § Estado: sin Worker desplegado, sin repo y sin URL), así que nadie la
está viendo en vivo todavía. La semántica de **quitar la foto** (tombstone
explícito en pública/editor y parche de seed que lo respeta, abajo) **ya está
en código, sin publicar**: se describe lo que el código del árbol actual
hace, sin afirmarla como verificada en vivo. El
**original no va a GitHub ni vive en el proyecto**: a lo sumo se versionarían
los derivados ligeros de abajo —parte de los binarios del manifiesto, cuyo
conteo es histórico no final, sin cifra vigente y a recontar en el árbol
congelado, con la vía de subida pendiente de decisión (§ Estado)— sin
base64 ni binario pesado en el seed; ahí solo va la URL.

**Activos en `public/images/`** (verificados en el árbol: formato, dimensiones
y **cero entradas EXIF** en los cuatro; Vite los copia a `dist/images/` al
compilar y los serviría `ASSETS` cuando exista despliegue):

| Archivo | Dimensiones | Peso aprox. | Uso |
|---|---|---|---|
| `dra-blanca-carranza-900x1100.webp` | 900×1100 | ~49 KB | principal (la que enlazan seed/editor/fallback) |
| `dra-blanca-carranza-720x880.webp` | 720×880 | ~35 KB | `srcSet` móvil |
| `dra-blanca-carranza-900x1100.jpg` | 900×1100 | ~111 KB | respaldo JPG |
| `dra-blanca-carranza-720x880.jpg` | 720×880 | ~76 KB | respaldo JPG móvil |

**Precedencia en la pública** (`normalizeSite` en `src/public/data.ts`):

0. **Tombstone — quitar explícito gana sobre todo:** si `settings.site` trae la
   clave `doctorPhotoUrl` (o, solo si esa no está, la heredada
   `doctor_photo_url`) con valor `''`/solo espacios o `null`, la foto se
   considera **quitada por el admin**: se muestran las iniciales y **no**
   resucitan ni `doctors[0].photoUrl` ni el fallback demo. La clave camelCase
   manda si está presente, aunque valga `''`/`null`: un alias heredado viejo no
   resucita la foto quitada (y al revés).
1. **`settings.site.doctorPhotoUrl`** válido (o la heredada si la camelCase no
   está), editable desde `SiteEditor` (ver abajo).
2. **`doctors[0].photoUrl`** del API (`GET /api/public/site` expone
   `doctors.photo_url` como `photoUrl`; solo se considera la primera doctora).
3. **Fallback demo** `DEMO_DOCTOR_PHOTO.webp`
   (`/images/dra-blanca-carranza-900x1100.webp`) **solo sin settings/API y en
   el tenant demo** (o en los datos `FALLBACK_SITE` sin API). Con settings
   presentes pero sin foto configurada queda vacío → iniciales, sin resucitar
   el demo. Y en **otro tenant nunca** se pinta este activo ajeno, venga de
   settings, de `doctors[]` o del fallback (se descarta aunque traiga
   query/hash o URL absoluta al mismo archivo).

`safePhotoUrl` acepta ruta same-origin `/...` (nunca `//`, espacios, comillas,
`<>{}` ni barra invertida) o URL `https://` válida (nunca `javascript:`/`data:`
ni `http://`); un valor inválido no se pinta y la precedencia cae al siguiente
nivel —salvo el tombstone del punto 0, que es decisión explícita y no cae a
ningún nivel.

**Render** (`DoctorPhoto` en `src/public/PublicApp.tsx`): si la URL resuelta es
exactamente el activo demo 900×1100 WebP, se pinta `<picture>` con `srcSet`
WebP 720w/900w y respaldo JPG 720w/900w (`sizes` móvil 82vw / 260px,
`width`/`height` 900×1100, aspecto 9/11, `object-cover` anclado arriba,
`loading="eager"` + `fetchPriority="high"`, `alt` = nombre de la doctora). Si
la URL viene del editor/API y es otra (ruta distinta o `https://`), se pinta
esa imagen tal cual en un solo `<img>`, sin `srcSet`. Si la foto falta o
falla al cargar (`onError`), cae a las iniciales de la doctora como respaldo
visual.

**Seed** (`migrations/seed-demo.sql`): enlaza
`/images/dra-blanca-carranza-900x1100.webp` tanto en
`settings.site.doctorPhotoUrl` como en `doctors.photo_url` de la doctora demo.
El parche de upgrade al final del seed es guardado e idempotente y respeta el
tombstone: solo completa `doctorPhotoUrl` cuando la clave está **ausente**
(y tampoco está la heredada `doctor_photo_url`, DB anterior a la foto);
`''`/`null` explícito = foto quitada y **no se completa**, y una foto propia
del admin nunca se pisa. `doctors.photo_url` vacío solo se completa si el
sitio aún no decidió nada (sin ninguna de las dos claves). Ambigüedad
residual documentada en el propio seed: `doctors.photo_url ''` con la clave
del sitio ausente no se distingue de una DB vieja sin foto, así que se
completa; para quitar la foto hay que dejar `''`/`null` en el editor del
sitio. Todo esto **ya está en código, sin publicar** (sin despliegue ni URL que lo verifique en vivo).

**Editor** (`src/admin/views/SiteEditor.tsx`): campo de foto con vista previa y
botón «Quitar foto» dentro de `settings.site`, guardado vía
`GET/PUT /api/admin/settings/site` (`adminOnly`). Si `settings.site` aún no
trae `doctorPhotoUrl`, el editor propone por defecto el activo demo 900×1100
WebP; si el admin la quita y guarda, queda `''` explícito (el tombstone de
arriba) y el default no reaparece. La validación es **en cliente y en
servidor** con la misma regla (vacío, ruta same-origin `/images/...` sin
segmentos `.`/`..` ni traversal codificado, o URL `https://` con host y sin
credenciales `user:pass@`, máx. 2048): el PUT del Worker responde
`400 invalid_doctor_photo_url` si `doctorPhotoUrl` o su alias
`doctor_photo_url` no cumplen (`siteDoctorPhotoError` en
`worker/routes/admin.ts`), además de tamaño (64 KB) y campos de contacto; al
pintar, `safePhotoUrl` sigue siendo la guarda defensiva. El editor no sube
archivos: solo edita la referencia (URL/ruta), y guardar no publica archivo
alguno.

**R2 `MEDIA`: futuro, sin servido aún.** `wrangler.jsonc` declara el binding
`MEDIA` → bucket `pandito-medical-ai-media` (declaración en config; **el
bucket no está creado**, igual que no hay Worker ni D1 remotos),
`worker/lib/types.ts` lo tipa como `R2Bucket` y `GET /api/health` comprueba
que el binding sea utilizable en forma (booleano, con `get`/`put` como
funciones), sin tocar objetos. **No hay ninguna ruta de subida ni de servido
de objetos**: ningún handler llama `env.MEDIA.put/get/head/list/delete`, no
hay endpoint admin de upload, no hay ruta pública `/media/*` ni URL firmada,
y el bucket no se declara público. La foto de hoy se serviría (cuando haya
despliegue) como asset estático same-origin, no desde R2. La costura para migrar ya existe
—editor y pública aceptan una URL `https://`, así que bastaría apuntar
`doctorPhotoUrl` (y en su caso `doctors.photo_url`) a la URL servida—, pero
antes hay que implementar y verificar la subida admin autenticada
(same-origin/CSRF, rol admin, validación de tipo real/tamaño, clave acotada
por tenant, auditoría, EXIF eliminado antes de subir) y el servido por el
Worker con `Content-Type` y caché correctos, sin asumir bucket público. Hasta
entonces no se afirma media en R2 funcionando.

## 3. Multitenant y modelo de datos

- Una D1 compartida; las tablas tenant-scoped llevan `tenant_id` y los queries filtran
  por él. Público resuelve tenant por slug validado contra DB; admin por el usuario de
  la sesión (nunca por parámetro, salvo `superadmin`). Roles:
  `superadmin | clinic_admin | doctor | receptionist`.
- Convenciones: IDs `TEXT`, dinero en **centavos enteros** (`price_cents`), fechas
  **ISO UTC** en DB; timezone del tenant (`America/Mexico_City`) solo para calcular
  disponibilidad y pintar. Estados de cita:
  `pending|reserved|confirmed|waiting|in_consultation|completed|cancelled|no_show`.
- Tablas (**30** en total, 0001 + 0002): `tenants, subscriptions, roles, users, sessions, clinics,
  doctors, services, business_hours, blocked_slots, external_busy_slots, patients,
  appointments, appointment_slots, appointment_status_history, waitlist, conversations,
  messages, integrations, notification_templates, notification_jobs, notification_logs,
  consents, knowledge_base, payments, settings, audit_logs, webhook_events, rate_limits`
  y `google_calendar_connections` (0002, tokens OAuth cifrados por tenant+doctora).
- Seed demo (`seed-demo.sql`): tenant `tenant-demo`/slug `demo` con el primer consultorio
  (Ginecología Integral Gto, chequeo ginecológico completo $1,200 MXN
  permanente, 40 min, lun–vie primera cita 16:40 y **última cita 20:00**
  —ventana 16:40–20:40—, 6 lugares/día) y el resto etiquetado demo ficticio (usuarios, pacientes,
  citas, pagos, servicios de ejemplo inactivos). Integración Google sembrada
  `disconnected`. Ver §5 sobre la disponibilidad de ejemplo.

## 4. Demo guard (fail-closed)

Las cuentas demo del seed (`@demo.panditomedical.ai`, contraseñas documentadas) solo
operan en un despliegue demo **explícito**. Regla única en login
(`worker/routes/auth.ts`) y en sesiones ya creadas (`worker/auth/demo-guard.ts`,
aplicada por `requireAuth`/`getSessionUser`):

```
permitido  <=>  (DEMO_MODE='true' O APP_ENV='demo')
                Y NO (DEMO_MODE='false' O APP_ENV='production')
```

- Sin vars, vacías o con valores no estándar (`0`, `1`, `yes`, `staging`…): la cuenta
  demo **no entra y su sesión se revoca**. Olvidar las vars no deja la demo abierta.
- Una señal negativa explícita gana ante contradicción (`production` bloquea aunque
  `DEMO_MODE='true'`). Las cuentas reales nunca se ven afectadas.
- **`GET /api/health`** usa la misma regla fail-closed: su bandera `demo` es
  `!isDemoAccessBlocked(...)`, así que nunca anuncia demo si una cuenta demo no
  podría operar (con `production`/`DEMO_MODE=false` dice `demo:false` aunque la otra
  var diga lo contrario). Es liveness + bindings utilizables en forma, **sin
  ping a D1** ni operaciones contra R2/ASSETS (no promete readiness de la
  base ni de los servicios): responde
  `{ok, service:'pandito-medical-ai', env, demo, bindings:{db,media,assets}}`,
  con cada binding solo como booleano de presente y utilizable en forma
  —métodos esperados como funciones— (sin ids ni secretos) y `ok:false` con
  **503 si DB, MEDIA o ASSETS falta o no es utilizable en forma** (200 solo
  si los tres lo son). `env` solo ecoa valores conocidos
  (`demo|production|staging|test|development`); otro valor sale `unknown`.
- En demo explícito, Messenger tampoco envía de verdad aunque exista token
  (`test_logged` honesto), y el webhook sin `META_APP_SECRET` solo acepta sin firma con
  `DEMO_MODE='true'` explícito **y** sin tokens configurados; en cualquier otro caso
  sin secreto rechaza (503).
- **Cero salidas externas en demo**: el freno no es solo de Messenger. Con demo
  explícito o señales contradictorias (`DEMO_MODE`/`APP_ENV` en conflicto) no se
  llama a **DeepSeek** aunque haya `DEEPSEEK_API_KEY` y la IA esté encendida (se
  devuelve el fallback seguro como `test_logged`), no se hace ninguna salida a
  **Google Calendar** (§6), no se envía por **Messenger** aunque haya token y no
  se envía correo por **Resend** aunque haya llave y remitente válidos (§7). La
  contradicción se resuelve fail-closed: primero se corrige la configuración,
  recién entonces puede haber salidas reales. **Única excepción:** Turnstile
  no pasa por este freno demo: si hay `TURNSTILE_SECRET_KEY` configurado, la
  reserva/reprogramación pública sí hace la llamada `siteverify` a
  Cloudflare aunque el despliegue sea demo o contradictorio (sin secret se
  omite, §5); es verificación anti-bot, no envío a pacientes ni a las
  integraciones de arriba, y hoy no se afirma secret cargado.

## 5. Disponibilidad y reserva atómica

Disponibilidad (lectura orientativa) ≠ reserva (escritura autoritativa). Todo se calcula
en servidor (`worker/booking/availability.ts`):

1. `GET /api/public/availability`: ventanas de `business_hours` (hora local → UTC vía
   `Intl`), menos `blocked_slots`, citas activas (`appointment_slots`) y
   **`external_busy_slots`** (espejo Google, §6). El paso de candidatos es el mayor
   entre `doctors.slot_minutes` y duración+buffers del servicio, normalizado a múltiplo
   de 5 (**40 min en el seed real**: `slot_minutes=40`, duración 40 sin buffers; la
   celda atómica sigue siendo de 5, ver punto 3): con ventana lun–vie 16:40–20:40 y chequeo
   de 40 min salen exactamente 6 lugares
   (16:40, 17:20, 18:00, 18:40, 19:20, 20:00). **No reserva nada.**
2. `POST /api/public/appointments`: valida payload (zod), consentimiento, Turnstile
   (Siteverify en servidor **solo si** hay `TURNSTILE_SECRET_KEY`; sin llave, demo con
   rate limits), rate limit, y revalida que el inicio siga siendo ofrecible.
3. **Escritura atómica en un solo `db.batch()`**: paciente, cita (`reserved`), sus
   `appointment_slots`, `notification_jobs` y auditoría. La ocupación se materializa en
   **celdas de 5 min** (`GRID_SLOT_MINUTES`, rejilla alineada a epoch UTC) con
   **`UNIQUE(doctor_id, slot_start)`**: si dos reservas pelean el mismo horario, una
   gana y el batch de la otra revierte completo → `409 {code:"slot_taken"}`. Nunca se
   confía en el chequeo previo de disponibilidad.
4. Respuesta 201 con folio + `manageToken` (32 bytes aleatorios; en DB solo su hash
   SHA-256; vigencia derivada: hasta 7 días después del fin de la cita) para
   cancelar/reprogramar sin cuenta (`/api/public/manage/:token/*`). El token en claro
   **nunca se persiste** en `notification_jobs.payload_json`: se entrega solo en memoria
   (comprobante web / respuesta inmediata de Messenger). Cancelar/reprogramar libera e
   inserta slots en el mismo batch con guarda de estado; si el nuevo horario está
   ocupado, la cita original queda intacta.
5. El mismo motor (`worker/booking/*`) lo usan web pública, admin manual y la IA de
   Messenger (vía tool validada). **Un solo camino de escritura.**
6. **Flags honestos de la API pública** (sin secretos):
   - `GET /api/public/site` incluye `tenant.isDemo` (desde `tenants.is_demo`) y
     **siempre** `turnstileRequired:boolean`, que espeja si el servidor exigirá
     token al reservar (hay `TURNSTILE_SECRET_KEY` no vacío). `turnstileSiteKey`
     solo se incluye si existe la var pública `TURNSTILE_SITE_KEY`; el secret
     jamás sale en la respuesta. Sin secret, la verificación Turnstile se omite
     (demo sin llaves, con rate limits); con secret, sin token válido no se
     reserva ni se reprograma.
   - `GET /api/public/availability` incluye en **todas** sus respuestas
     (también con `slots:[]`) `availabilityDemo` y `googleMirrorConnected`:
     sin espejo de Google conectado para el tenant,
     `availabilityDemo:true` / `googleMirrorConnected:false` y la UI debe
     decir que es disponibilidad de ejemplo; cualquier error o ausencia de
     conexión se reporta como desconectado, nunca se finge conectado.

> **Disponibilidad demo = ejemplo hasta conectar el espejo.** El horario sembrado
> (lun–vie 16:40–20:40) es el confirmado, pero los ocupados que restan hoy son de
> ejemplo: citas demo, un `blocked_slots` demo y un `external_busy_slots` demo con
> forma de espejo Google **sin conexión real**. Mientras el espejo no esté conectado y
> sincronizado (§6) y no se limpien los datos demo, la disponibilidad mostrada **no
> refleja la agenda real de la doctora** y debe tratarse como ejemplo, no como agenda
> en vivo.

## 6. Google Calendar — espejo opcional (freeBusy → `external_busy_slots`)

Principio: **D1 manda; Google es copia para la doctora y señal de ocupado.** Si Google
cae o se desconecta, la plataforma sigue reservando igual. **Estado real hoy: el
espejo no está conectado** (sin credenciales OAuth cargadas ni conexión de la
doctora; la integración sembrada va `disconnected` y la disponibilidad demo es
ejemplo, §5). Sin
`GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET/GOOGLE_REDIRECT_URI/TOKEN_ENCRYPTION_KEY`, todo
es no-op seguro y reporta `not_configured`.
**Limitación v1 — solo calendario `primary` (decisión pendiente):** connect guarda
`calendar_id='primary'` fijo (las rutas nunca aceptan `calendarId` del cliente),
freeBusy consulta **solo** ese calendario y los eventos espejo también se escriben
en `primary`; no hay selector de calendarios. La cuenta real de la doctora tiene
calendarios con nombre (Dra. Blanca Carranza / GINECOLOGIA INTEGRAL): si su
ocupación vive en un calendario secundario y no en el `primary` de la cuenta que
consienta, esa ocupación **no bloqueará** disponibilidad y las copias caerán en un
calendario que quizá no es el que ella mira. Antes de prometer que la agenda real
bloquea hay que confirmar en qué calendario vive la ocupación y cuál es el
`primary`; si no coinciden hará falta selector (con scope extra de lista de
calendarios, hoy no pedido). Tampoco se verifica que la cuenta que consiente sea
la del consultorio (sin `login_hint` ni correo esperado). **En demo explícito o con señales
demo contradictorias hay cero salidas a Google aunque existan credenciales o una
conexión guardada**: ni se inicia el flujo OAuth, ni se intercambian/refrescan
tokens, ni se consulta freeBusy, ni se crea/actualiza/borra el evento espejo, ni
se intenta la revocación remota al desconectar (la purga local de tokens y
bloqueos sí ocurre); cada intento se reporta `test_logged` honesto.

- **Conexión**: OAuth 2.0 por tenant+doctora (`worker/routes/google.ts`), scopes mínimos
  `calendar.events` + `calendar.freebusy` (nunca `auth/calendar` completo). Tokens
  **cifrados AES-GCM** en `google_calendar_connections.encrypted_tokens` con
  `TOKEN_ENCRYPTION_KEY`; nunca en claro en D1 ni en el código. Desconectar revoca en
  Google (best-effort), borra tokens locales y los `external_busy_slots` de esa doctora.
- **Google → plataforma**: `syncBusySlots` consulta `POST /calendar/v3/freeBusy` por el
  horizonte de reserva del tenant (60 días en el seed) + 1 de margen y **reemplaza en
  batch** las filas `external_busy_slots` con `source='google_calendar'` (external_id
  determinista por intervalo, porque freeBusy no da ids de evento). Solo intervalos
  ocupado/libre: **no se leen títulos ni detalles** de eventos personales.
  **Fail-closed**: respuesta no-OK, error por calendario, calendario ausente o intervalo
  inválido ⇒ **no se tocan los bloqueos previos** (un 200 con error no significa "sin
  ocupados"). Fuera de demo, el Cron `*/15` refresca los bloqueos de todas
  las doctoras conectadas; **en demo o con señales contradictorias el cron
  hace cero salidas a Google** (ni freeBusy, ni tokens, ni eventos espejo).
- **Cómo bloquea**: `external_busy_slots` resta por **empalme real de intervalos
  semiabiertos** `[starts_at, ends_at)` contra la ocupación completa del candidato,
  nunca por igualdad de inicio: un ocupado 16:40–17:10 (cita real de 30 min + 10 de
  separación) bloquea el chequeo 16:40–17:20 pero no el de 17:20; tocarse no traslapa.
  La **agenda real** de la doctora ya tiene ocupación frecuente de **30 + 10**
  (30 min de cita + 10 de separación) y **algunas citas de 40 min**: al conectar
  y sincronizar el espejo, esos intervalos bloquearían por empalme cualquier
  chequeo de 40 que se cruce, sin comprimir la separación. Hoy, desconectado,
  nada de eso bloquea todavía y la disponibilidad demo sigue siendo de ejemplo
  hasta conectar **y sincronizar** (§5).
- **Plataforma → Google**: tras crear/cancelar/reagendar en D1, hook **no bloqueante**
  (`ctx.waitUntil`, `syncAppointment`) que crea/actualiza/borra el evento espejo,
  idempotente por `google_event_id` determinista derivado del id de la cita. Si falla o
  no hay conexión, la cita local manda y **no se revierte**.
- Honestidad: freeBusy no es transaccional; entre el último sync y una reserva alguien
  podría crear un evento en Google. La garantía dura anti-sobreventa es el
  `UNIQUE(doctor_id, slot_start)` en D1; el espejo reduce choques con la agenda
  personal, no los elimina al 100%. Mover/borrar la copia en Google **no** mueve la
  cita en D1.

## 7. Notificaciones, Cron con revalidación y Resend fail-closed

- Patrón outbox: nada se envía en el request de reserva. Se crean `notification_jobs`
  (`pending`, `scheduled_at`, canal `email|messenger`, plantilla, payload mínimo
  saneado — sin claves `manage*` ni `booking_url` —, `idempotency_key` UNIQUE).
- **Cron `*/15`** (`worker/integrations/cron.ts` → `notifications.ts`): procesa jobs
  vencidos y, fuera de demo y en paralelo independiente, refresca
  `external_busy_slots` de Google; si una mitad falla, la otra igual corre.
  **En demo o con señales contradictorias el cron hace cero salidas a
  Google**: no refresca freeBusy ni toca tokens/eventos espejo, aunque
  existieran credenciales o una conexión guardada. El cron es la **red de
  seguridad**, no el único disparador: **las 4 vías —admin, reserva pública,
  manage público (cancelar/reprogramar con token) y la recepcionista
  DeepSeek— leen `settings.automations`** (snapshot justo antes de
  crear/mutar; confirmación/recordatorios por regla y canal
  `email|messenger|both`; un canal fuera de eso en la regla —incl.
  `whatsapp` o `channels:[]`— = ningún canal, fail-closed), **filtran
  pre-batch** con `notificationJobFilter` (el aviso apagado o fuera de canal
  **ni nace `pending`**, así el cron no puede reclamarlo entre el commit y
  el despacho; cancelación/reagendado son transaccionales sin interruptor y
  siempre pasan, solo se acotan los recordatorios del reagendado) **y
  despachan de inmediato** los jobs vencidos de la cita tras el commit vía
  `processDueNotificationJobs(env, {appointmentId})` acotado (`waitUntil` en
  admin y en la vía pública —reserva y manage—; esperado dentro de la tool
  en DeepSeek; sin re-despacho en replay idempotente de la reserva ni en
  reagendado manage no-op, que no crea jobs). El cron **no re-lee
  `automations`**: un cambio del panel aplica desde la siguiente operación,
  no retroactivamente; y si la lectura de `settings` falla o no hay fila,
  el default es **todo encendido** (no dejar sin avisos a un tenant que
  nunca abrió el panel) —un apagado solo manda cuando la lectura devuelve la
  regla guardada—. **Manage pre-lectura:** cancelar/reprogramar primero hace
  una pre-lectura mínima por hash del token (`resolveManageAppointment`,
  solo `id`/`tenant_id`/`starts_at`, sin loguear token ni hash) para saber
  de qué tenant leer el snapshot, a qué cita acotar el despacho al cancelar
  y si el reagendado es no-op; booking sigue siendo la autoridad y
  re-resuelve el token con sus errores canónicos. Residual honesto: si la
  pre-lectura no encuentra la cita o D1 falla, **cancelar va sin filtro ni
  despacho inmediato** y **reagendar va sin filtro** (sí despacha con el id
  de la respuesta, salvo no-op detectado); lo que quede `pending` sale en
  el próximo cron (≤15 min). En la práctica esa pre-lectura nula suele ser
  token inválido y booking responde el error canónico sin crear jobs. Todo
  despacho hereda las guardas de demo/contradicción (cero salidas,
  `test_logged`) y la revalidación de abajo.
- **Revalidación al enviar**: tras reclamar el job (`pending → processing` con
  `locked_at`; claims atorados >30 min se liberan) y **antes de enviar**, se relee el
  estado actual de la cita en D1:
  - cita `cancelled|completed|no_show` ⇒ el job se cancela sin enviar, salvo el aviso
    `appointment_cancelled`, que solo sale si la cita **sigue** cancelada;
  - recordatorio cuya cita ya empezó o cuyo horario cambió desde que se programó
    tampoco sale; estado desconocido o error de DB al revalidar ⇒ no se envía a
    ciegas (se reintenta con backoff).
  - Reintentos con backoff 5/30/120 min hasta `max_attempts` (default 3); todo queda en
    `notification_logs`. Nunca se marca `sent` algo que no salió (sin credenciales:
    log `demo` + job `failed` con `test_logged: … NO enviado`).
- **Resend fail-closed** (`worker/integrations/resend.ts`): **estado real hoy: la
  cuenta de Resend ya está abierta, pero todavía no hay clave cargada en el
  Worker ni dominio verificado, así que sigue en modo prueba y ningún correo
  sale de verdad.** "Configurado" exige
  `RESEND_API_KEY` **y** `RESEND_FROM_EMAIL` válido de un dominio propio verificable.
  En demo explícito —y ante señales demo contradictorias— tampoco envía de verdad
  aunque haya llave y remitente válidos
  (`test_logged` honesto, cero salidas). Sin llave ⇒ `test_logged`, no envía. Con llave pero sin remitente válido ⇒
  `not_configured`, no envía. **Nunca** cae al remitente de prueba
  `onboarding@resend.dev` ni a un buzón público (Gmail/Hotmail/etc. se rechazan como
  remitente; el correo de contacto del consultorio nunca es el `from`).
  **`reply_to`: retirado / no usado hasta autorización explícita.** Ningún
  correo lleva `reply_to`: ningún caller pasa `replyTo` (ni el job primario ni
  el fallback a correo en `notifications.ts`). El correo de contacto
  **`ginecologiaintegralgto@gmail.com`** es solo contacto visible/cuerpo del
  mensaje: **nunca remitente (`from`) ni `reply_to`**. Solo podría reintroducirse con
  autorización explícita de Pandito que fije dirección y alcance, validando
  entonces que sea de dominio propio; sin esa autorización no se activa ni
  se promete. Envío real (cuando exista
  configuración fuera de demo) con `Idempotency-Key` del job y errores
  redactados sin secretos.
- **Semántica `configured` (panel de integraciones)**: `configured` significa
  **puede operar de verdad**, no solo «hay una var»: exige credencial utilizable
  y, según el proveedor, remitente válido (Resend) o token de página utilizable
  (Messenger), y **sin demo/contradicción** (en demo, aun con credenciales,
  `configured:false`/`not_configured` con ese motivo). El techo de esa ruta es
  **`configured_not_verified`**: el panel no llama a ningún proveedor, así que
  jamás afirma «conectado» ni verificado en vivo; sin credencial utilizable es
  `not_configured`/`disconnected` con el motivo en `detail`.
- **Messenger — redacción de eco parcial en `detail`:** el error de Graph/red
  puede ecoar destinatario, cuerpo del aviso o un Bearer; `redactDetail`
  (`worker/integrations/messenger.ts`) redacta antes de que ese texto acabe
  en `detail`/logs/DB: secretos exactos (también URL-encoded, sin importar
  mayúsculas), `Bearer …`, `token=…`, correos, y números seguidos o agrupados
  con separadores de **7+ dígitos** (teléfono/PSID, incluido el eco parcial
  agrupado). Además redacta el **eco parcial del aviso**: cada fragmento de
  **3+ caracteres** del texto enviado (nombre corto, grupo de teléfono,
  folio) como palabra completa y sin importar acentos (un eco «Maria» de
  «María» también se redacta); sobre-redactar una palabra común en `detail`
  es aceptable, filtrar a la paciente no. El `detail` se recorta a 300
  caracteres.
- **Messenger**: solo `messaging_type RESPONSE` dentro de la **ventana de 24 h** desde
  el último mensaje entrante probado; sin registro de ventana no se asume y nunca se
  inventan tags. Recordatorios fuera de ventana van por correo; un job Messenger
  `skipped_window` hace **fallback a correo** solo si hay correo válido en la ficha,
  consentimiento de avisos vigente y no existe ya un job de correo hermano para el
  mismo aviso (con la cita revalidada otra vez). Sin eso, queda `skipped` honesto.

## 8. Messenger + DeepSeek con validador

```
Meta ──POST firmado──▶ /api/webhooks/messenger
  1. Verificar X-Hub-Signature-256 sobre cuerpo crudo (META_APP_SECRET,
     tiempo constante); sin secreto: 503 salvo demo explícito sin tokens (§4)
  2. Resolver tenant FAIL-CLOSED por page_id exacto (integrations.config_json
     o META_PAGE_ID con un solo tenant); página desconocida se ignora,
     nunca cae a tenant demo ni al primero
  3. Deduplicar por message id (webhook_events); guardar conversación/mensaje
  4. Guardrail previo sin IA (detectGuardrail, antes de mirar si la IA
     está activa): emergencia → 911/urgencias; clínico duro
     (diagnóstico/medicamento/resultados/preparación) → derivación a consulta.
     Corre también con la IA apagada (ver bullet de guardrails abajo)
  5. IA activa —cuando se active; hoy apagada— (ai-settings.enabled +
     conversación no pausada) y DeepSeek
     configurado: tools acotadas ejecutadas en servidor contra D1
  6. Validador determinista de salida: si no pasa, NO se envía la respuesta
     del modelo; se sustituye por el fallback seguro (oferta + enlace)
  7. Respuesta por Graph API dentro de ventana 24 h; IA pausada por humano
     (pause-ai/resume-ai/reply en admin) = no responde, solo guarda
```

- **Estado real de DeepSeek hoy: cuenta abierta y con saldo, adaptador en
  modo prueba/apagado, sin conexión afirmada.** Pandito ya tiene su cuenta de
  DeepSeek a su nombre y con saldo, pero **todavía no hay `DEEPSEEK_API_KEY`
  cargada en la plataforma**; la clave solo se cargaría por flujo seguro
  (secretos del Worker), nunca por chat ni en el repo. El seed siembra
  `ai-settings.enabled=false` y, sin clave, el adaptador no llama a la API:
  responde el fallback seguro como `not_configured`/`test_logged` (y en demo o
  con señales contradictorias tampoco llamaría aunque hubiera clave, ver
  abajo). Tener la cuenta abierta y con saldo **no** significa IA conectada
  ni activa: encenderla exige clave cargada por flujo seguro y
  `ai-settings.enabled=true` explícito tras validar (el saldo ya existe,
  pero por sí solo no basta). Cuando se active, el cliente llama a
  `https://api.deepseek.com/chat/completions` (base **sin `/v1`**). Modelo
  (`resolveDeepSeekModel`): un **`DEEPSEEK_MODEL` explícito válido manda**;
  si la var no se fija, va vacía, trae un nombre legado retirado
  (`deepseek-chat`/`deepseek-reasoner`) o basura con forma inválida, el
  código cae al **default corregido `deepseek-flash`** (vigente investigado,
  ver `docs/RESEARCH.md` §5) — **nunca a `deepseek-chat`**. Fijar
  `DEEPSEEK_MODEL` explícitamente antes de activar sigue siendo lo
  recomendado, pero su ausencia ya no apunta a un modelo retirado; y que
  exista default no afirma conexión: sin clave cargada la IA sigue apagada
  y no hay llamada alguna.
- **Guardrails de emergencia/clínico en el webhook, con la IA apagada
  también:** `detectGuardrail(text)` se evalúa en
  `worker/routes/webhooks.ts` **antes** de decidir si la IA responde
  (`aiActive` = `ai-settings.enabled` + conversación no pausada), así que
  **con la IA apagada —el estado de hoy: `enabled=false` y sin clave— una
  emergencia igual recibe el mensaje seguro 911/urgencias** y un tema
  clínico duro la derivación a consulta, sin pasar por DeepSeek. La
  emergencia responde incluso si una persona lleva la conversación
  (`ai_paused`); lo clínico solo si no la lleva. En ambos casos el webhook
  **pausa la IA en esa conversación** (`ai_paused=1`, `status='pending'`,
  tenant-scoped e idempotente, antes de enviar) para escalar a humano, igual
  que `transfer_to_human` pero sin duplicar `unread_count`. El envío sigue
  pasando por el mismo `sendMessengerMessage` guardado (ventana 24 h,
  token): en demo/contradicción queda `test_logged` con cero salidas, y sin
  token/ventana no se finge enviado. Un adjunto sin texto nunca se analiza
  ni va a la IA: acuse honesto con oferta + enlace (o silencio si una
  persona lleva el hilo).
- **Tools implementadas en código** (no mocks; sin IA conectada hoy, ver arriba) (`worker/integrations/deepseek.ts`, tenant-scoped, sobre el mismo
  motor de reservas): `get_services`, `get_service_prices`, `get_business_hours`,
  `get_clinic_locations`, `get_faq`, `get_available_slots`, `generate_booking_link`,
  `request_appointment`, `cancel_appointment`, `reschedule_appointment`,
  `transfer_to_human`. El modelo propone; el servidor valida y ejecuta.
- **Validador de salida** (dos capas deterministas, el prompt solo no basta):
  `validateAssistantOutput` (`guardrails.ts`: vigencia/escasez inventadas) y
  `validateAssistantReply` (`deepseek.ts`: además fecha de término, descuentos, fin de
  semana como día de consulta, cita a la hora de cierre 20:40, y **precios/horarios
  que no vengan de la oferta configurada ni de resultados de tools** de esa corrida).
  Si hay violaciones, la respuesta se reemplaza por el fallback seguro. Las negaciones
  correctas ("precio permanente, sin vigencia", "no atendemos sábado") no se bloquean.
- **Minimización**: antes de salir hacia DeepSeek se redactan correos, teléfonos,
  CURP/RFC, tarjetas, tokens `/manage/` y apellidos (solo nombre de pila); los
  resultados de tools que ve el modelo nunca llevan el token/enlace de gestión ni el
  nombre completo — el enlace `/manage/` lo adjunta el backend de forma determinista
  al mensaje saliente. `settings.ai-settings` (oferta principal + reglas) se parsea con
  whitelist antes de entrar al prompt. Sin `DEEPSEEK_API_KEY` no se llama nada: mensaje
  seguro con oferta principal + enlace de agenda. Nada clínico llega al modelo.
- **Cero salidas en demo (DeepSeek y Messenger)**: en demo explícito o con
  señales contradictorias no se llama a la API de DeepSeek aunque exista
  `DEEPSEEK_API_KEY` y `ai-settings.enabled` esté encendido —se responde con el
  fallback seguro y queda `test_logged`— y tampoco se envía la respuesta por
  Messenger aunque exista `META_PAGE_ACCESS_TOKEN`. Fuera de demo, la respuesta
  solo sale por Graph API dentro de la ventana de 24 h (§7).
- **Admin `ai-settings` preserva la oferta** (`GET/PUT /api/admin/ai-settings`,
  solo `adminOnly`): sin `ai-settings` guardado, el GET anuncia `enabled:false`
  (fail-closed, la IA no responde por defecto). En el PUT, guardar desde el
  panel **no borra la oferta principal ni las reglas sembradas**: si el payload
  omite `mainOffer` (o lo manda `null`) o `rules`, se preservan los valores
  guardados, saneados con la misma whitelist; no hay forma de borrar
  `mainOffer`/`rules` vía PUT. Si vienen, se validan (`mainOffer` con
  whitelist de campos conocidos y al menos nombre, etiqueta de precio o
  `priceCents`; `rules` no vacías, máx. 8 000 caracteres) y un valor inválido
  es **400 sin tocar lo guardado**. `enabled` solo queda `true` con
  `enabled===true` explícito; omitirlo o mandar `"true"`/`1` apaga la IA.
  Claves desconocidas del payload (secretos incluidos) se descartan.
- Producción con pacientes reales exige App Review de Meta (`pages_messaging`,
  Advanced Access) y verificación del negocio: trámite externo, sin fecha prometida.

## 9. Seguridad y privacidad

- **Auth admin**: PBKDF2-HMAC-SHA256 (`pbkdf2$iter$saltB64$hashB64`, 100k iter en el
  seed; **riesgo residual**: Workers Free da **10 ms CPU/invocación** y 100k
  iteraciones quedan por debajo de las 600k que recomienda OWASP para
  PBKDF2-HMAC-SHA256 — aceptado solo para la demo; antes de producción hay
  que medirlo en Workers real y decidir —**Workers Paid no está autorizado**
  hoy; sería una decisión de gasto futura de Pandito, no un hecho—, sin bajar
  iteraciones a ciegas ni afirmar que 100k cumple OWASP; detalle en
  `docs/RESEARCH.md` §2/§10), cookie de sesión `HttpOnly; Secure; SameSite=Lax`, sesiones en D1 revocables,
  rate limit en login, demo guard (§4) y **CSRF `requireSameOrigin`** montado en
  `worker/index.ts` sobre `/api/auth/*` y `/api/admin/*` (incluye
  `/api/admin/google/*`) antes de los routers, como defensa en profundidad además de
  `SameSite=Lax`: métodos seguros (GET/HEAD/OPTIONS) pasan; toda mutación exige
  `Origin` del mismo host que `Host` (con `Referer` solo como respaldo si falta
  `Origin`; un `Origin` ajeno no se rescata con un `Referer` bueno). Sin
  `Origin`/`Referer`, `Origin: null`, URL inválida u host distinto ⇒
  `403 {code:"csrf_forbidden"}`, fail-closed. Público y webhook quedan fuera a
  propósito: la reserva pública no usa cookie y el webhook se valida por firma.
- **Autorización**: middleware de sesión + rol + `tenant_id` en cada query admin;
  acciones sensibles a `audit_logs`; export CSV de pacientes solo roles autorizados.
- **Público**: validación zod, rate limits, Turnstile si hay llaves, `manageToken`
  hasheado, respuestas sin datos de otras pacientes, errores `{error, code?}` sin
  filtrar stack ni SQL.
- **Webhooks**: firma Meta sobre cuerpo crudo; verify token distinto del App Secret;
  tenant fail-closed por page_id; dedupe por message id.
- **Secretos**: solo secretos del Worker / cifrados en DB (tokens Google AES-GCM).
  Nombres: `SESSION_SECRET, DEEPSEEK_API_KEY, META_PAGE_ACCESS_TOKEN, META_APP_SECRET,
  META_VERIFY_TOKEN, RESEND_API_KEY, RESEND_FROM_EMAIL, TURNSTILE_SECRET_KEY,
  GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI, TOKEN_ENCRYPTION_KEY`.
  Nunca en el código ni en un repo; logs sin PII ni secretos (solo conteos agregados).
- **Datos**: minimización (nombre, teléfono, correo, servicio, horario). Sin
  expedientes. **Sin cumplimiento normativo declarado**: el aviso de privacidad
  de la demo es **plantilla/texto demo editable** (seed/fallback), no un aviso
  real validado. Antes de pacientes reales: aviso de privacidad real,
  consentimiento, retención/borrado y revisión legal/seguridad. **La demo es
  sin pacientes reales y no debe recibir datos reales.**

## 10. Decisiones y límites conocidos

1. **Monolito en un Worker** (Hono + assets): despliegue simple, costo mínimo.
2. **Celdas de 5 min con UNIQUE** como garantía anti-sobreventa (cabe el horario real
   16:40–20:40 / chequeo 40 min, que una rejilla de 15 no representaba).
3. **Outbox + Cron con revalidación**: el request de reserva nunca depende de
   Resend/Meta/Google, y ningún aviso sale contra un estado de cita ya cambiado.
4. **Fail-closed por defecto** en demo guard, Resend, Messenger, webhook, tenant por
   page_id y freeBusy: ante duda, no enviar / no abrir horarios / no dejar entrar.
5. **IA con tools acotadas + validador determinista**: horarios y precios solo desde
   D1/oferta configurada; lo inventado no se envía.
6. **Google espejo, no motor**: verdad y disponibilidad en D1; Google bloquea vía
   `external_busy_slots` y recibe copia idempotente.
7. **Sin automatización por WhatsApp** en esta etapa (orden de Pandito): sin
   WhatsApp Cloud API, webhook ni canal de avisos. El teléfono/WhatsApp
   **956 509 1964** sí se muestra en la UI como contacto humano visible
   (`tel:`/`wa.me`), pero eso no lo convierte en canal automatizado: la
   automatización de mensajes es **solo Facebook Messenger** (más correo
   Resend en modo prueba, §7–§8).
8. **Lazy admin + code splitting**: la pública no paga el peso del panel/FullCalendar.
9. Límites: las **4 vías** (admin, reserva pública, manage público y
   DeepSeek) leen `automations`, filtran **pre-batch** y despachan de
   inmediato (§7); el cron `*/15` es la red de seguridad (sin re-leer
   `automations`) y solo cubre residuales como la **pre-lectura manage
   fallida** (cancelar sin filtro ni despacho inmediato, reagendar sin
   filtro; ≤15 min, §7). Service worker **v6** en código, sin publicar
   (§2); guardrails de emergencia/clínico del webhook en código, sin
   publicar (no operan en vivo sin despliegue), **con la IA
   apagada**, y redacción de **eco parcial** de Messenger en `detail`
   (§7–§8); freeBusy no es
   transaccional (choque raro con agenda personal entre syncs) y el espejo de
   Google **no está conectado**, con limitación v1 a solo el calendario
   `primary` sin selector (§6); R2 (`MEDIA`) solo como binding declarado,
   **sin bucket creado ni rutas de subida/servido** (en health solo como
   binding utilizable en forma, sin leer/escribir objetos); la foto real de
   la Dra. Blanca Carranza
   ya tiene sus **4 variantes** optimizadas sin EXIF en `public/images/`
   consumidas por pública/editor/seed (§2), pero sigue **no publicada ni
   desplegada**, el original no va a GitHub y el quitar explícito/tombstone de
   seed **ya está en código, sin publicar**; el `noindex` de la demo también
   **ya está en código** (`index.html`/`offline.html`), **sin publicar** y sin
   respuesta pública que lo confirme (§2); `database_id` placeholder y
   **todavía sin repo GitHub, despliegue Cloudflare ni URL verificados** (§ Estado), con manifiesto local
   GitHub solo como conteo histórico no final, sin cifra vigente y a recontar
   en el árbol congelado al momento de subir, y
   la vía de los binarios pendiente de decisión; la cuenta de
   Resend ya está abierta pero **sin clave cargada ni dominio verificado**
   (correo en modo prueba) y `reply_to` está **retirado/no usado** hasta
   autorización explícita (§7); la cuenta de **DeepSeek ya está abierta a
   nombre de Pandito y con saldo, sin `DEEPSEEK_API_KEY` cargada**
   (adaptador en modo prueba/apagado; `DEEPSEEK_MODEL` explícito válido
   manda y, sin var válida —vacía, legado retirado o basura—, el default en
   código es `deepseek-flash`, nunca `deepseek-chat`, §8); en
   demo/contradicción hay **cero salidas** a DeepSeek, Google,
   Messenger y Resend —el cron incluido— salvo Turnstile `siteverify` si
   hubiera secret (§4–§7) y `GET /api/health` solo afirma bindings
   utilizables en forma, sin readiness (§4); App Review de Meta,
   verificación OAuth de Google y dominio verificado en Resend son trámites
   externos previos a operar con pacientes reales. Workers Paid **no
   autorizado** (free tier + PBKDF2/CPU = riesgo documentado, §9), aviso de
   privacidad **plantilla** sin cumplimiento normativo declarado y
   consentimiento de publicación de la foto **por registrar** (§2, §9).
10. **Verificación local — smoke de 15 pasos, puerta pendiente**: smoke
    reproducible (`npm run smoke`, `scripts/smoke-local.mjs`, D1 temporal
    aislada + `wrangler dev` en localhost, sin tocar D1 remota ni producción).
    El script actual define **15 pasos en modo local** (3 de preparación:
    migraciones, seed idempotente y arranque de `wrangler dev`; 12 de API:
    health, sitio, disponibilidad con 6 lugares, reserva, doble reserva
    `409 slot_taken`, manage, reprogramación, cancelación que libera el lugar,
    CSRF sin `Origin` `403`, login demo con `Origin`, dashboard admin con
    cookie y logout; con `--base-url` son solo los 12 de API). Hubo un
    resultado **histórico 14/14** de una corrida anterior, con un denominador
    ya superado por el script actual: **no** es verificación vigente del
    cierre ni equivale a un 15/15. Queda como **puerta pendiente** re-ejecutar
    el smoke completo de 15 pasos sobre el código final antes de afirmar el
    cierre, desplegar u operar con pacientes reales, y solo esa corrida nueva
    puede citarse como verificación actual.
