# PANDITO MEDICAL AI

Plataforma propia de administración de consultorios (arranque: ginecología),
pensada para comercializarse como SaaS multiconsultorio. Motor propio de
reservaciones y automatizaciones: **sin Calendly, ManyChat, GoHighLevel,
Make ni n8n**; Zapier solo como **puente Messenger autorizado el
2026-12-14** (la secretaria, agenda y disponibilidad siguen siendo propias;
ver `docs/CONECTAR-ZAPIER-MESSENGER.md`). La **automatización es solo
Messenger + Resend**:
Messenger es la única mensajería automatizada y Resend el adaptador de
correo transaccional, hoy en **modo prueba / no configurado** (ver aviso
de estado). El **correo y el teléfono del consultorio son solo datos de
contacto**: el correo de contacto nunca es remitente ni `reply_to`, y el
teléfono solo se muestra como contacto visible. **Nada de WhatsApp
Cloud API**: WhatsApp queda fuera de alcance hasta que se pida.
Google Calendar existe únicamente como **espejo opcional** de sincronización
y **no está conectado**: **D1/la plataforma es la fuente de verdad** y, si
se conecta, el espejo v1 usaría solo el calendario `primary` de la cuenta
conectada (sin selector de calendario). El calendario real de la doctora ya
se verificó en **solo lectura** el 2026-12-07 (ver "Primer consultorio"),
pero el **espejo OAuth de esta plataforma aún no está conectado**: no hay
sincronización corriendo ni datos importados.

> **Estado al 2026-12-07: Fase 1 MVP en demo desplegada y verificada +
> cimientos de Fases 2/3, sin pacientes reales.** La demo vive en
> <https://pandito-medical-ai.pandito-mx.workers.dev> (panel en `/admin`,
> con la credencial demo documentada abajo), en Cloudflare gratis
> (Worker + D1 + R2, sin tocar PANDITO MX), con reserva demo y
> anti-doble-reserva verificados en vivo. Sigue siendo **demo**: datos de
> ejemplo claramente etiquetados, sin pacientes reales, sin expedientes
> clínicos ni diagnósticos, y el `index` lleva
> **`noindex,nofollow`**. **Dominio comprado:** `recepcionmedica.com` se
> compró el 2026-12-07 en el Cloudflare de Pandito (USD $11.17/año,
> registro activo a nombre de Oscar Morales, expira 2027-12-07,
> auto-renovación y privacidad WHOIS activadas, zona DNS activa). Ojo:
> dominio comprado **no** significa sitio en producción en ese dominio:
> la demo sigue en la URL `workers.dev` de arriba y el dominio aún no
> sirve la plataforma. **GitHub:** el repo privado `pandito-medical-ai`
> ya se creó y el snapshot del proyecto ya se subió, sin secretos (los
> **8 binarios** —4 PNG de iconos PWA + 4 variantes optimizadas de la
> foto— quedaron fuera de ese snapshot); cualquier conteo de archivos
> caduca si el árbol cambia, así que hay que recontar sobre el árbol
> congelado antes de citar una cifra. La **disponibilidad de la demo es
> solo un ejemplo** y **no** refleja la agenda real de la doctora: hasta
> conectar el espejo OAuth de Google Calendar (lectura `freeBusy` →
> `external_busy_slots`), la plataforma no bloquea los horarios ya
> ocupados en su Google Calendar, así que no debe ofrecerse
> disponibilidad real ni tomarse reservas reales con base en la demo.
> Hoy ninguna integración puede operar: **Messenger y el espejo de
> Google siguen pendientes** (sin app de Meta/App Review y sin OAuth,
> respectivamente; `disconnected`/`not_configured` según el proveedor,
> ver «Estado de integraciones»), Turnstile no tiene llaves, y la **IA
> está apagada**: no hay asistente respondiendo. En demo explícita o
> contradicción de señales demo, Messenger/Resend/DeepSeek/Google
> tampoco salen a la red aunque existan credenciales (fail-closed,
> `test_logged`, nunca envío fingido); la única excepción es Turnstile
> (ver abajo). **DeepSeek:** la cuenta se abrió a nombre de Pandito
> (dueño del SaaS), se le cargaron **$5 de saldo** y la clave ya quedó
> guardada como **secreto cifrado `DEEPSEEK_API_KEY` en el Worker**
> `pandito-medical-ai` (verificado en su Chrome: «Value encrypted»; el
> valor nunca va en el repo ni por chat). Aun así la plataforma sigue
> en demo y **no le habla a DeepSeek hasta salir de demo**: IA apagada,
> sin llamadas a la API, con modelo por defecto `deepseek-flash` en el
> adaptador. **Resend:** la cuenta se abrió a nombre de Pandito (dueño
> del SaaS) y el dominio de envío (`citas.recepcionmedica.com`, con
> SPF/DKIM/DMARC) está en verificación: **el DKIM sigue pendiente de
> propagación/verificación**, así que Resend sigue en **modo prueba /
> no configurado** y no envía correos reales desde la plataforma; la
> clave se cargará solo por flujo seguro, nunca por chat ni en el repo.
> El `reply_to` está **retirado y no se usa** hasta autorización
> explícita; el correo de contacto del consultorio solo va en el
> **cuerpo/contacto** del mensaje, **nunca como remitente ni como
> `reply_to`**. **Sin cumplimiento normativo declarado**: el aviso de
> privacidad es una **plantilla** pendiente de revisión, y **Workers
> Paid no está autorizado**. No usar con datos reales hasta completar
> la lista de `docs/SECURITY-PRIVACY.md`.
>
> **Pruebas locales verificadas el 2026-12-07:** suite completa
> `npm test` **1068/1068** (25 archivos), `npm run build` exit `0`
> (incluye typecheck) y `npm run smoke` **SMOKE OK: 15/15 pasos ok**
> con D1 local aislada, reserva/doble reserva rechazada/manage/
> reagenda/cancela/login admin/dashboard/logout. Esto prueba el árbol
> local de ese momento; si el árbol cambia, hay que re-correr la puerta.
> La demo desplegada (URL `workers.dev` de arriba) se verificó además en
> vivo, con reserva demo y anti-doble-reserva. GitHub: el repo privado
> `pandito-medical-ai` ya se creó y el snapshot ya se subió sin secretos
> (ver aviso de estado arriba).

## Qué incluye

- **Sitio público** por consultorio (slug): servicios, clínicas, doctoras,
  horarios, preguntas frecuentes y aviso de privacidad (plantilla).
- **Reserva en línea** con disponibilidad validada en servidor y
  anti-sobreposición atómica (celdas atómicas de 5 min con `UNIQUE` en D1;
  el paso entre candidatos del chequeo de 40 min es de 40 min):
  confirmar, cancelar y reagendar con enlace personal (`manageToken`),
  lista de espera. La **reserva pública** lee `settings.automations` en
  servidor y filtra los avisos **antes del batch** con
  `BookingOptions.notificationJobFilter` (el aviso apagado o fuera de
  canal ni nace `pending`), y en creación fresca **despacha de
  inmediato** los jobs vencidos de la cita; el replay idempotente no
  re-despacha. El **manage público** (cancelar/reagendar con enlace
  personal) también lee el snapshot de `settings.automations` del
  tenant de la cita, filtra con `notificationJobFilter` antes del
  batch (los recordatorios del reagendado apagados o fuera de canal
  ni nacen `pending`; cancelación/reagendado en sí son
  transaccionales, sin interruptor) y **despacha de inmediato** tras
  la mutación exitosa, salvo reagendado no-op (mismo horario, sin
  jobs nuevos).
- **Panel admin**: dashboard, calendario (FullCalendar), citas, pacientes,
  servicios, horarios, bloqueos, pagos/finanzas (centavos enteros,
  registro manual; sin pasarela, sin cobros reales, sin exportación y
  sin filtros en servidor),
  conversaciones de Messenger con pausa/reanudación de IA (sí existe el
  endpoint separado `POST /api/admin/conversations/:id/mark-read`,
  idempotente y tenant-scoped; la UI **no** lo llama y limpia el no leído
  al abrir el hilo por `GET /api/admin/conversations/:id/messages`,
  lectura que marca la conversación como leída — **excepción
  documentada**—; validaciones de settings **reportadas por los frentes**,
  pendientes de la puerta final),
  automatizaciones,
  plantillas, bitácora de notificaciones, base de conocimiento y ajustes de IA.
- **Integraciones como adaptadores**: DeepSeek (asistente, sin datos
  sensibles), Messenger, Resend, Turnstile y espejo opcional de Google
  Calendar. Ninguna puede operar hoy y la plataforma sigue funcionando
  sin ellas (ver «Estado de integraciones» abajo y
  `docs/INTEGRATIONS-SETUP.md`).
- **API:** set exacto de **62 rutas método+ruta** (salud, pública, auth,
  admin, Google espejo y webhook solo Messenger), incluido
  `POST /api/admin/conversations/:id/mark-read`; el set completo y su
  contrato están en `CONTRACT.md` (§ API).
- **Automatizaciones con filtro pre-batch y despacho inmediato:** las
  cuatro vías —**panel admin**, **reserva pública**, **manage público**
  (cancelar/reagendar con enlace personal) y **recepcionista
  DeepSeek**— leen `settings.automations`, filtran los avisos **antes
  del batch** (el aviso apagado o fuera de canal ni nace `pending`, así
  el cron no puede reclamarlo entre commit y despacho) y despachan de
  inmediato los jobs vencidos de la cita tras crear (admin, manage y
  DeepSeek también tras cancelar/reagendar), sin esperar al cron.
  Pública, manage y creación vía DeepSeek filtran con
  `BookingOptions.notificationJobFilter`; el admin filtra su plan de
  jobs por la misma regla antes de insertarlo. Cancelación y reagendado
  en sí son transaccionales, sin interruptor. Excepciones: el replay
  idempotente de la reserva no re-despacha, el reagendado manage no-op
  (mismo horario) no crea jobs, y si la pre-lectura de la cita del
  enlace manage falla, cancelar va sin filtro ni despacho y reagendar
  sin filtro. En demo/sin credenciales ese despacho deja `test_logged`,
  nunca un envío fingido.
- **Cron** cada 15 min solo como **red de seguridad** para
  recordatorios/notificaciones encoladas que queden `pending` (p. ej.
  las excepciones de arriba); no es la vía normal de despacho.
- **PWA** instalable (manifest + **service worker v6**).

## Estado de integraciones: `configured` = puede operar, nunca «conectado»

Regla sincronizada con `CONTRACT.md` (§ Mensajería, § API admin): en
`GET /api/admin/integrations` y su `test`, **`configured:true` significa
que la integración puede operar de verdad** con la misma regla
fail-closed de los motores, **no** que exista una variable o una cuenta.
Una credencial de puros espacios o con espacios internos (mal copiada)
no configura nada. Como esa ruta **nunca llama a la API de nadie**, el
techo es **`configured_not_verified`**: jamás prueba conexión, envío,
saldo, dominio ni ventana en vivo, y nunca debe leerse como «conectado».

**Freno demo:** demo explícita (`DEMO_MODE='true'` o `APP_ENV='demo'`,
sin señal negativa) o contradicción (señal positiva y negativa a la vez,
p. ej. `APP_ENV='production'` o `DEMO_MODE='false'`) = **cero salidas
externas de Messenger, Resend, DeepSeek y Google Calendar**, aunque
existan tokens/claves/conexión guardada: se registra `test_logged` (o el
fallback seguro) y nunca se finge `sent`/`synced`; en Google tampoco hay
freeBusy ni OAuth (desconectar sí purga tokens/bloqueos locales).
**Única excepción: Turnstile** — si existe `TURNSTILE_SECRET_KEY`,
reservar/lista de espera sí llaman al `siteverify` de Cloudflare también
en demo. Sin ninguna señal demo **no** hay freno para envíos: con
credenciales válidas actuarían como producción (olvidar las vars no
frena nada).

| Proveedor | Hoy | `configured:true` exigiría (techo `configured_not_verified`) |
| --- | --- | --- |
| Messenger (única mensajería automatizada) | Sin credenciales: `configured:false` / `disconnected`; **no conectado**, falta app de Meta, token de página y App Review | Token de página utilizable (recortado, sin espacios internos) y sin demo/contradicción. Token presente pero frenado por demo → `configured:false` / `not_configured` con el motivo. No verifica token, PSID ni ventana de 24 h |
| Google Calendar (espejo opcional, solo `primary`) | Sin credenciales y **no conectado** (OAuth sin conectar; D1 es la fuente de verdad) | Las **4 piezas**: `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` + `GOOGLE_REDIRECT_URI` + `TOKEN_ENCRYPTION_KEY` de **≥32** caracteres, y sin demo/contradicción; id+secret solos no configuran, y con las 4 en demo → `not_configured`. No prueba redirect de este host ni conexión OAuth guardada (eso es `GET /api/admin/google/status`); v1 usa solo el calendario `primary`, sin selector |
| Turnstile | Sin llaves: `configured:false` / `not_configured`; sin secret no hay llamada ni exigencia de token | **Ambas** llaves tras recortar (`TURNSTILE_SECRET_KEY` + `TURNSTILE_SITE_KEY`), también en demo (es la excepción al freno); si falta cualquiera o viene en blanco → `not_configured`. Ojo: secret sin site key reporta `not_configured` pero **bloquea** la reserva pública (exige token sin widget que resolver); solo site key expone el widget sin exigir token |
| Resend (correo transaccional en prueba) | Cuenta abierta a nombre de Pandito; dominio `recepcionmedica.com` comprado y subdominio de envío `citas.recepcionmedica.com` en verificación, con **DKIM pendiente de propagación/verificación** (SPF/DKIM/DMARC por confirmar): `configured:false` / `not_configured`, no envía correos reales | Solo clave utilizable **+** remitente `RESEND_FROM_EMAIL` válido de **dominio propio** (buzón público tipo Gmail y `onboarding@resend.dev` no sirven) **+** sin demo/contradicción; la clave sola no configura nada y el dominio verificado quedaría por confirmar en vivo. `reply_to` **retirado y no usado** hasta autorización explícita; el correo de contacto solo va en cuerpo/contacto, nunca remitente ni `reply_to` |
| DeepSeek (asistente) | Cuenta abierta a nombre de Pandito, con **$5 de saldo** y **secreto `DEEPSEEK_API_KEY` ya cargado cifrado en el Worker**; aun así, en demo el freno lo deja `configured:false` / `not_configured`: **IA apagada** y sin llamadas a la API hasta salir de demo | Clave utilizable y sin demo/contradicción (conexión y saldo sin verificar en vivo: el panel no llama a la API ni gasta saldo); en demo → `not_configured`. Modelo por defecto de panel y motor: **`deepseek-flash`** (los retirados `deepseek-chat`/`deepseek-reasoner` se normalizan a ese default) |

WhatsApp **no** es integración: **sin WhatsApp Cloud API**, webhook,
rutas ni automatización; la automatización es solo **Messenger +
Resend** y el número del consultorio es solo contacto visible
(`tel:`/`wa.me` manual, ver «Primer consultorio»).

## Stack

React + TypeScript + Vite + Tailwind CSS v4 + Lucide + FullCalendar 6 en el
front; Hono en Cloudflare Workers; D1 (base principal), R2 (`MEDIA`),
Turnstile, Cron. Dinero en centavos enteros (`price_cents`); fechas ISO UTC
en base de datos; zona horaria del tenant `America/Mexico_City` para
disponibilidad.

## Correr en local, paso a paso

Requisitos (según `engines` de `package.json`): Node.js
`^22.12.0 || ^24.0.0 || >=26.0.0` y npm `>=10`.

```bash
# 1. Instalar dependencias
npm install

# 2. Crear la D1 local y cargar datos demo
npm run db:migrate:local
npm run db:seed:local

# 3. (Opcional) secretos locales: copia la plantilla .dev.vars.example
#    (ya existe en el árbol, sin valores reales) a .dev.vars y llénala ahí
#    (.dev.vars nunca se sube a Git; la plantilla sí se versiona)
cp .dev.vars.example .dev.vars
#    Sin .dev.vars la demo funciona; las integraciones quedan desactivadas.

# 4. Compilar el front (el Worker sirve dist/ como assets)
npm run build

# 5. Levantar el Worker local (API + sitio) en http://127.0.0.1:8787
npm run dev:worker   # wrangler dev --local --port 8787
```

Para desarrollo del front con recarga en caliente, en otra terminal:

```bash
npm run dev   # http://127.0.0.1:5173, /api se proxya al Worker en :8787
```

Verificación rápida (smoke): `GET http://127.0.0.1:8787/api/health` debe
responder `{"ok":true,...}`. Sitio público demo: `/?tenant=demo` (o la raíz,
que carga el tenant demo). Panel: `/admin`. La disponibilidad que muestre
esa demo es de ejemplo, no la agenda real (ver aviso de estado arriba).

Comandos locales exactos de verificación (la puerta de cierre 15/15 sigue
pendiente sobre el árbol congelado; el smoke histórico 14/14 no la
sustituye):

```bash
npm test
npm run typecheck
npm run build
npm run smoke
```

### Credenciales demo (solo demo, cambiar antes de cualquier uso real)

| Rol | Correo | Contraseña |
| --- | --- | --- |
| Admin de clínica | `admin@demo.panditomedical.ai` | `DemoAdmin2026!` |
| Superadmin | `super@demo.panditomedical.ai` | `DemoSuper2026!` |

Tenant demo: id `tenant-demo`, slug `demo`; clínica `clinic-demo`, doctora
`doctor-demo`. Las contraseñas se guardan hasheadas (PBKDF2), nunca en claro.

## Scripts

| Script | Qué hace |
| --- | --- |
| `npm run dev` | `vite --host 127.0.0.1` (front) con proxy `/api` → Worker local |
| `npm run dev:worker` | `wrangler dev --local --port 8787` (Worker local: API + sitio en `http://127.0.0.1:8787`) |
| `npm run build` | `tsc -b && vite build` (build del front a `dist/`) |
| `npm run preview` | `vite preview` (sirve el build) |
| `npm test` | `vitest run` (reservas, auth, integraciones y QA) |
| `npm run typecheck` | `tsc -b` |
| `npm run smoke` | `node scripts/smoke-local.mjs`; puerta de cierre 15/15 aún pendiente de ejecutar/verificar sobre el árbol congelado |
| `npm run deploy:dry-run` | `wrangler deploy --dry-run --minify --outdir /tmp/pma-bundle`; valida el bundle sin desplegar (no es un despliegue) |
| `npm run deploy` | `npm run build && wrangler deploy --minify`; con este flujo la **demo ya está desplegada y verificada** en la URL `workers.dev` del aviso de estado (requiere D1/R2 creados y secretos; sigue siendo demo, no producción) |
| `npm run db:migrate:local` | `wrangler d1 migrations apply pandito-medical-ai --local` |
| `npm run db:seed:local` | `wrangler d1 execute pandito-medical-ai --local --file=migrations/seed-demo.sql` |

## Estructura

```
src/
  public/       Sitio público y reserva (Agente 5)
  admin/        Panel de administración (Agente 6)
  components/   Primitivas UI compartidas
  lib/api.ts    Cliente API del front
worker/
  index.ts      Monta routers, /api/health, cron, assets
  routes/       public.ts · auth.ts · admin.ts · google.ts (espejo) · webhooks.ts (solo Messenger)
  booking/      Disponibilidad y anti-sobreposición
  auth/         Sesiones y contraseñas PBKDF2
  integrations/ DeepSeek · Messenger · Resend · Turnstile · Google (espejo) · cron
  lib/          Tipos, DB, errores, validación, auditoría, rate limit
.dev.vars.example  Plantilla de secretos/variables sin valores reales (copiar a `.dev.vars` local)
public/_headers  Cabeceras de caché para Cloudflare Static Assets (Vite lo copia a dist/_headers; no se sirve como asset ni toca /api/*, que responde el Worker con no-store): cáscara SPA, offline.html, sw.js y manifest con no-cache; /manage/* con no-store (la URL trae token); /assets/* (hash en el nombre) público, inmutable, 1 año; /images/*, /icons/* y /favicon.svg (sin hash) 7 días con stale-while-revalidate
public/images/  Foto Dra. Blanca Carranza: 4 variantes optimizadas sin EXIF (WebP/JPG 900×1100 y 720×880)
migrations/     0001_init.sql · 0002_fixes.sql (esquema) · seed-demo.sql (datos demo)
tests/          booking · auth · integrations · qa-*
docs/           Arquitectura, base de datos, seguridad, integraciones, fases
```

## Documentación

- `docs/ARCHITECTURE.md` y `docs/RESEARCH.md` — arquitectura e investigación.
- `docs/DATABASE.md` — esquema D1.
- `docs/INTEGRATIONS-SETUP.md` — secretos exactos y pasos oficiales por proveedor.
- `docs/SECURITY-PRIVACY.md` — medidas, pendientes antes de datos reales y plantilla de aviso.
- `docs/PHASES.md` — qué está hecho, qué es adaptador y qué falta (honesto).
- `docs/KB-FAQ.md` — base de conocimiento, FAQ y respuestas rápidas del primer consultorio.
- `docs/DEPLOY.md` — runbook para desplegar la demo en Cloudflare.
- `docs/DEPLOY-API.md` — despliegue alterno vía conector Cloudflare, sin Wrangler autenticado.
- `docs/GITHUB-CLOUDFLARE.md` — cómo se guarda el proyecto en GitHub y su relación con Cloudflare.
- `docs/PWA.md` — PWA, accesibilidad y móvil.
- `CONTRACT.md` — contrato de integración entre agentes (API, convenciones).

## Primer consultorio (datos reales aportados, aún no cargados como tenant)

**Ginecología Integral Gto** será el primer tenant/consultorio, con la
**Dra. Blanca Carranza**. Datos aportados por Pandito el 2026-12-07 (flyer
del servicio); están sembrados solo en el tenant demo etiquetado de la
**demo desplegada** (URL `workers.dev` del aviso de estado), todavía no
cargados como tenant real ni en producción:

- **Servicio estrella — Chequeo ginecológico completo: $1,200 MXN.**
  Precio **permanente, sin fecha de término** (confirmado 2026-12-07): no
  presentarlo como oferta por tiempo limitado. Es **editable en el panel
  admin** (Servicios); si se edita ahí, hay que actualizar sitio, KB, FAQ y
  respuestas de Messenger para que coincidan con el precio del admin.
  Es el servicio que más se llena y el que más pide la gente, por lo que es
  lo primero que debe ofrecer la recepcionista de Messenger. Incluye:
  consulta, Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal,
  revisión de mamas, detección de cáncer cérvico uterino y detección de
  cáncer ovárico.
- **Dirección:** Plaza de la Paz número 20, consultorio 14, segundo
  piso, Col. Centro, Guanajuato, Gto.
- **Foto de la doctora:** ya se **recibió la foto real de la Dra. Blanca
  Carranza** (2026-12-07) para la página pública y **ya se ve en la demo
  desplegada** (verificada en vivo en la URL `workers.dev` del aviso de
  estado; sigue siendo demo con `noindex`, no producción). Los activos
  están en el árbol local en **`public/images/`**, en **4 variantes
  optimizadas y sin EXIF**: `dra-blanca-carranza-900x1100.webp`
  (principal, ~49 KB), `dra-blanca-carranza-720x880.webp` (móvil,
  ~35 KB), `dra-blanca-carranza-900x1100.jpg` (respaldo, ~111 KB) y
  `dra-blanca-carranza-720x880.jpg` (respaldo móvil, ~76 KB); Vite los
  copia a `dist/images/` en el build y se sirven same-origin bajo
  `/images/…` en la demo desplegada. La
  foto es **editable en el editor del sitio / `settings`**
  (`settings.site.doctorPhotoUrl`, con respaldo en
  `doctors.photo_url`): acepta una ruta same-origin `/images/…` o una
  URL `https://…`, sin rebuild. **Quitarla explícitamente en el
  editor/`settings` = se muestran las iniciales** de la doctora. El
  seed ya trae **tombstone corregido**: re-sembrar (re-seed) **no
  resucita** una foto quitada explícitamente. La foto ya se ve en la
  demo desplegada, pero su **consentimiento de uso/publicación sigue
  por registrar** antes de cualquier uso real.
  **R2 es solo el destino futuro** de esa foto: hoy se sirve same-origin
  bajo `/images/…` en la demo, **no desde R2**; a futuro podrá servirse
  desde R2 cambiando solo esa URL en el editor/`settings`. La **foto
  original pesada y el flyer original no van a GitHub** (ni con EXIF ni
  a resolución completa); el snapshot ya subido al repo privado excluyó
  los 8 binarios (iconos PWA + estas variantes optimizadas sin EXIF de
  `public/images/`).
- **Teléfono solo de contacto:** **956 509 1964** (autorizado por
  Pandito el 2026-12-07 para mostrarse/publicarse como contacto del
  consultorio), solo como contacto visible con enlaces
  `tel:+19565091964` y `https://wa.me/19565091964`. No es un canal
  de automatización ni implica integración de WhatsApp en esta
  plataforma (ver «Sin WhatsApp» abajo).
- **Horario de consulta:** lunes a viernes. Primera cita **16:40** y última
  cita **20:00**; el chequeo dura **40 minutos**, así que hay **6 lugares al
  día**: 16:40, 17:20, 18:00, 18:40, 19:20 y 20:00 (la última termina
  20:40). La disponibilidad real siempre se valida en servidor contra las
  citas y bloqueos existentes; estos horarios no garantizan lugar. Ojo: en
  la agenda real ya existente (ver Google Calendar abajo) muchas citas
  duran **30 minutos con 10 de separación** y algunas **40 minutos**, así
  que no todo el día real sigue una rejilla uniforme de 40: al conectar el
  espejo, los intervalos ocupados reales deben bloquear por empalme, no
  asumirse vacíos por no coincidir con la rejilla del chequeo.
- **Facebook:** página Ginecología Integral Gto, page_id `1121622451045438`
  (verificada 2026-12-07: categoría Médico(a), casi vacía, sin bio, teléfono,
  correo, dirección, horarios ni username publicados en ese momento; el
  teléfono **956 509 1964** ya quedó autorizado como contacto visible,
  sin que este README afirme que ya se publicó en la página; no confundir con la
  otra página "Ginecologia Integral" `@[username de otra página, descartado]`).
  **Messenger no está conectado** a esta plataforma: falta la app de Meta,
  tokens y App Review (ver `docs/INTEGRATIONS-SETUP.md`).
- **Correo solo de contacto:** `ginecologiaintegralgto@gmail.com` (confirmado
  2026-12-07). Es solo el correo de contacto del consultorio y puede
  compartirse como tal; no es un canal de automatización y solo puede ir
  en el **cuerpo/contacto** de un correo, **nunca como remitente ni como
  `reply_to`** (`reply_to` retirado y no usado hasta autorización
  explícita): los correos automáticos solo podrán salir desde un
  remitente en un dominio verificado en Resend. La
  cuenta de Resend ya se abrió a nombre de Pandito y el dominio
  `recepcionmedica.com` ya se compró, pero el subdominio de envío
  `citas.recepcionmedica.com` sigue en verificación con el **DKIM
  pendiente de propagación/verificación** (modo prueba / no
  configurado), así que todavía no envía correos reales desde la
  plataforma.
- **Sin WhatsApp (automatización):** por decisión expresa (2026-12-07) la
  única mensajería automatizada es Messenger; correo y teléfono son solo
  datos de contacto y Resend sigue en modo prueba / no configurado. El
  número **956 509 1964** sí puede mostrarse como teléfono de contacto
  visible, pero WhatsApp como canal integrado/automatizado queda fuera
  de alcance hasta que se pida.
- **Google Calendar (verificado en solo lectura el 2026-12-07; espejo aún
  no conectado):** solo espejo opcional de sincronización; **D1/la
  plataforma es la fuente de verdad**, el espejo v1 usaría solo el
  calendario `primary` de la cuenta conectada y hoy **no está conectado**.
  El 2026-12-07 se revisó en solo lectura, con acceso
  autorizado por Pandito, la sesión de la Dra. Blanca Carranza
  (`ginecologiaintegralgto@gmail.com`): su Google Calendar **ya tiene una
  agenda de citas activa** (eventos «DRA. CARRANZA-…», calendarios
  «Dra.Blanca Carranza» y «GINECOLOGIA INTEGRAL»), con **6 lugares de lunes
  a viernes entre 16:40 y 20:40** y **ocupación real** — foto de ese día,
  sin nombres de pacientes: 7 dic lleno (6/6), 8 dic 4 reservados, 9 dic 1,
  10 dic 2, 11 dic 0, 14 dic 2 y 17 dic 1; muchas citas de **30 minutos +
  10 de separación** y algunas de **40 minutos**. Esa revisión fue solo
  lectura: no se creó, modificó ni importó ningún evento. La **conexión
  formal OAuth del espejo todavía no existe**: faltan el consentimiento/
  credenciales OAuth y conectar la lectura `freeBusy` →
  `external_busy_slots` para que esos horarios ocupados bloqueen la
  disponibilidad en la plataforma (y, ya conectado, copiar las citas nuevas
  a Google). Mientras eso no esté conectado y verificado, la disponibilidad
  de la demo es solo un ejemplo y **no** debe presentarse como la agenda
  real ni usarse para prometer lugares.

**Pendientes antes de cargar/publicar el tenant real:** cédula profesional
de la Dra. Blanca Carranza, registrar el consentimiento de
uso/publicación de la foto (ya se ve en la demo desplegada, pero el
consentimiento sigue por registrar antes de cualquier uso real; sus 4
variantes optimizadas sin EXIF están en `public/images/`, editables en
el editor/`settings` (`settings.site.doctorPhotoUrl`; quitarla
explícitamente = iniciales), con R2 como destino futuro aún sin servido
desde ahí y sin subir nunca el original pesado ni el flyer original a
GitHub),
foto del consultorio si se quiere mostrar, formas de pago a aceptar y si habrá cobro en línea
(pagos aún sin definir ni activar; sin cobros reales sin autorización),
preparación previa para el chequeo (qué debe hacer/traer la paciente,
aún sin confirmar — no inventarla en sitio, KB ni Messenger), cómo y
cuándo se entregan los resultados, terminar la verificación de Resend
—dominio `recepcionmedica.com` ya comprado, subdominio
`citas.recepcionmedica.com` con **DKIM pendiente de
propagación/verificación** (SPF/DKIM/DMARC por confirmar)— y cargar su
clave por flujo seguro (cuenta ya abierta a nombre de Pandito, en modo
prueba; el correo de contacto ya está confirmado, ver arriba, y solo va
en cuerpo/contacto, nunca como remitente ni `reply_to`), credenciales de
cada integración (**Messenger y Google siguen pendientes**: sin app de
Meta/App Review y sin OAuth del espejo; Turnstile sin llaves; DeepSeek
con cuenta a nombre de Pandito, $5 de saldo y **secreto
`DEEPSEEK_API_KEY` ya cargado cifrado en el Worker**, pero en demo la IA
sigue apagada, sin llamadas a la API, con default `deepseek-flash`;
Resend en prueba con DKIM pendiente y `reply_to` retirado y no usado
hasta autorización explícita; hoy ninguna puede operar —`configured`
exige poder operar de verdad, con techo `configured_not_verified`,
nunca «conectado»—) y la
**conexión formal OAuth del espejo de Google Calendar** (`freeBusy` →
`external_busy_slots`, con las citas reales ya existentes bloqueando la
disponibilidad), además de la revisión legal/privacidad (aviso de
privacidad, términos y cumplimiento aplicable; ver
`docs/SECURITY-PRIVACY.md`). Ya hecho el 2026-12-07: **demo desplegada y
verificada** en la URL `workers.dev` del aviso de estado, **dominio
`recepcionmedica.com` comprado** (aún sin servir la plataforma en ese
dominio), **secreto de DeepSeek cargado** en el Worker y **repo privado
de GitHub creado con el snapshot subido** sin secretos (8 binarios fuera
del snapshot; recontar sobre el árbol congelado antes de citar una
cifra de archivos). No se afirma que ninguna integración esté conectada
—la revisión del calendario del 2026-12-07 fue solo lectura y no conectó
nada; Messenger y Google siguen pendientes— ni que el proyecto cumpla
norma alguna. Mientras tanto la demo sigue usando datos ficticios
etiquetados, su disponibilidad es solo un ejemplo, y no se publica nada en
la página desde este proyecto.

## Reglas del proyecto

- Sin datos reales en demo/pruebas; sin expedientes ni diagnósticos.
- Sin secretos en el repo: solo `npx wrangler secret put` / `.dev.vars` local
  (la plantilla `.dev.vars.example` sí se versiona, sin valores reales).
- Foto original pesada y flyer original fuera de GitHub; el snapshot ya
  subido al repo privado excluyó los **8 binarios** (iconos PWA +
  variantes de la foto) y cualquier cifra de archivos hay que
  recontarla sobre el árbol congelado antes de citarla.
- Sin cumplimiento normativo declarado: aviso de privacidad en
  **plantilla** pendiente de revisión y **Workers Paid no autorizado**.
- Foto de la doctora visible solo en la demo desplegada, con
  consentimiento de uso/publicación **por registrar** antes de
  cualquier uso real.
- Todo botón funciona o no existe. Español (México).
- Sin servicios de pago ni cobros reales sin autorización expresa.
