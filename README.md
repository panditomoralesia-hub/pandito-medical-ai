# PANDITO MEDICAL AI

Plataforma propia de administración de consultorios (arranque: ginecología),
pensada para comercializarse como SaaS multiconsultorio. Motor propio de
reservaciones y automatizaciones: **sin Calendly, ManyChat, GoHighLevel,
Make ni n8n**; Zapier solo como **puente Messenger autorizado el
2026-12-14** (transporte, no motor: la secretaria, agenda y disponibilidad
siguen siendo propias; ver `docs/CONECTAR-ZAPIER-MESSENGER.md`). La
**automatización es solo Messenger + Resend**: Messenger es la única
mensajería automatizada y Resend el correo transaccional. La secretaria es
**Inés Carranza, secretaria personal de la Dra. Blanca Carranza**: antes de
confirmar pide uno por uno **nombre completo, teléfono de WhatsApp o móvil, correo electrónico si tiene, si es paciente de RED MEDICA o particular y si es recurrente o primera vez** (correo solo si tiene; los demás obligatorios), y al confirmar avisa los **requisitos del estudio** ordenados con emojis (no venir menstruando, no lavado vaginal, no relaciones sexuales 48 horas antes, no crema ni óvulos vaginales). El **correo y el teléfono del consultorio son solo datos de
contacto**: el correo de contacto nunca es remitente ni `reply_to`, y el
teléfono solo se muestra como contacto visible. **Nada de WhatsApp
Cloud API**: WhatsApp queda fuera de alcance hasta que se pida.
Google Calendar es **espejo opcional** de sincronización y ya está
**conectado**: **D1/la plataforma es la fuente de verdad**, bloquean ambos
calendarios de la doctora («Dra.Blanca Carranza» y «GINECOLOGIA INTEGRAL»)
y las citas de la plataforma se copian al calendario destino
«Dra.Blanca Carranza» (Principal).

> **Estado al 2026-12-15: producción privada con candado, sin pacientes.**
> La app responde en <https://app.recepcionmedica.com>
> (`APP_ENV=production`, `DEMO_MODE=false`, `noindex,nofollow`) y Messenger
> solo atiende a Pandito por el candado `MESSENGER_TEST_PSID` (secreto del
> Worker, nunca en el repo): **no se quita sin autorización expresa de
> Pandito** y ninguna paciente real entra hasta cerrar
> `docs/CHECKLIST-PRODUCCION.md`. Puente Zapier verificado en privado solo
> para Ginecologia Integral Gto (page_id `1121622451045438`); la app de Meta
> «Recepcion Medica» sigue en revisión, sin aprobación ni rechazo.
> **Resend activo**: dominio de envío `citas.recepcionmedica.com`
> verificado, clave como secreto del Worker y remitente
> `avisos@citas.recepcionmedica.com`; confirmación/cancelación probadas y
> recordatorios 24 h/2 h por correo y Messenger en la prueba controlada.
> `reply_to` no se usa y el correo de contacto nunca es remitente.
> **Google Calendar conectado** (bloquean «Dra.Blanca Carranza» y
> «GINECOLOGIA INTEGRAL»); el OAuth sigue en modo Prueba, así que el
> refresh puede expirar (~2026-12-22) y tocaría reconectar. DeepSeek opera
> como secretaria Inés Carranza solo tras el candado. Cron: `*/5` en
> `wrangler.jsonc`; en vivo sigue `*/15` hasta desplegar esa configuración
> (no afirmar `*/5` en vivo antes del deploy). GitHub: repo privado
> `panditomoralesia-hub/pandito-medical-ai`; cualquier conteo de archivos
> caduca si el árbol cambia. **Sin cumplimiento normativo declarado**:
> el aviso de privacidad sigue en revisión y **Workers Paid no está
> autorizado**.
>
> Las cifras de pruebas/build/smoke de corridas anteriores (p. ej. la demo
> del 2026-12-07) son históricas: la puerta vigente se corre sobre el
> árbol congelado (`npm test`, `npm run build`, `npm run smoke`) y solo esa
> salida prueba el árbol actual.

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
- **Integraciones como adaptadores**: DeepSeek (secretaria Inés Carranza,
  sin datos sensibles), Messenger vía puente Zapier, Resend, Turnstile y
  espejo opcional de Google Calendar, operando en producción privada con
  candado (ver «Estado de integraciones» abajo y
  `docs/INTEGRATIONS-SETUP.md`); sin credenciales cada adaptador se apaga
  honesto (`test_logged`/`not_configured`), sin fingir envío.
- **API:** set exacto de **75 rutas método+ruta** (46 admin + 10 auth +
  7 pública + 7 Google + 3 webhooks Messenger/Zapier + `GET /api/health` y
  `GET /api/ready`), incluido
  `POST /api/admin/conversations/:id/mark-read`; el set completo y su
  contrato están en `CONTRACT.md` (§ API) y
  `tests/qa-api-contract.test.ts`.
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
- **Cron** solo como **red de seguridad** para
  recordatorios/notificaciones encoladas que queden `pending` (p. ej.
  las excepciones de arriba); no es la vía normal de despacho.
  Configuración del repo: `*/5` en `wrangler.jsonc`; en vivo sigue `*/15`
  hasta desplegar esa configuración.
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
| Messenger (única mensajería automatizada) | Operando en prueba controlada vía **puente Zapier** solo para Ginecologia Integral Gto, tras el candado `MESSENGER_TEST_PSID`; la app de Meta sigue en revisión y el webhook directo queda como legado | Token de página utilizable (recortado, sin espacios internos) y sin demo/contradicción. Token presente pero frenado por demo → `configured:false` / `not_configured` con el motivo. No verifica token, PSID ni ventana de 24 h |
| Google Calendar (espejo opcional) | **Conectado**: bloquean «Dra.Blanca Carranza» y «GINECOLOGIA INTEGRAL», espejo de escritura a «Dra.Blanca Carranza» (Principal); D1 es la fuente de verdad y el OAuth en Prueba puede expirar (~2026-12-22) | Las **4 piezas**: `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` + `GOOGLE_REDIRECT_URI` + `TOKEN_ENCRYPTION_KEY` de **≥32** caracteres, y sin demo/contradicción; id+secret solos no configuran, y con las 4 en demo → `not_configured`. No prueba redirect de este host ni conexión OAuth guardada (eso es `GET /api/admin/google/status`); la selección multi-calendario se valida en servidor contra la cuenta real |
| Turnstile | Llaves cargadas en el Worker (site key plain_text conservada con `keep_vars`, secret como secreto); falta evidencia de reserva completa superada con Turnstile en la prueba controlada | **Ambas** llaves tras recortar (`TURNSTILE_SECRET_KEY` + `TURNSTILE_SITE_KEY`), también en demo (es la excepción al freno); si falta cualquiera o viene en blanco → `not_configured`. Ojo: secret sin site key reporta `not_configured` pero **bloquea** la reserva pública (exige token sin widget que resolver); solo site key expone el widget sin exigir token |
| Resend (correo transaccional) | **Resend activo**: cuenta abierta a nombre de Pandito, dominio de envío `citas.recepcionmedica.com` verificado, clave como secreto del Worker y remitente `avisos@citas.recepcionmedica.com`; confirmación/cancelación probadas y recordatorios 24 h/2 h en la prueba controlada | Solo clave utilizable **+** remitente `RESEND_FROM_EMAIL` válido de **dominio propio** (buzón público tipo Gmail y `onboarding@resend.dev` no sirven) **+** sin demo/contradicción; la clave sola no configura nada y el panel no confirma el dominio en vivo (techo `configured_not_verified`). `reply_to` no se usa; el correo de contacto solo va en cuerpo/contacto, nunca remitente ni `reply_to` |
| DeepSeek (secretaria Inés Carranza) | Cuenta abierta a nombre de Pandito, con saldo y **secreto `DEEPSEEK_API_KEY` cargado cifrado en el Worker**; opera solo tras el candado de prueba controlada (en demo/contradicción el freno lo deja `configured:false` / `not_configured`, sin llamadas) | Clave utilizable y sin demo/contradicción (conexión y saldo sin verificar en vivo: el panel no llama a la API ni gasta saldo); en demo → `not_configured`. Modelo por defecto de panel y motor: **`deepseek-flash`** (los retirados `deepseek-chat`/`deepseek-reasoner` se normalizan a ese default) |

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
responder `{"ok":true,...}` (y `GET /api/ready` es la readiness ops con
ping a D1). Sitio público local: `/?tenant=demo`. Panel: `/admin`. Lo
local es desarrollo con datos demo; la producción privada con candado es
la del aviso de estado.

Comandos locales exactos de verificación (la salida sobre el árbol
congelado es la evidencia vigente; cifras históricas no la sustituyen):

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
| `npm run smoke` | `node scripts/smoke-local.mjs` (smoke local con D1 aislada; su salida sobre el árbol congelado es la evidencia vigente) |
| `npm run deploy:dry-run` | `wrangler deploy --dry-run --minify --outdir /tmp/pma-bundle`; valida el bundle sin desplegar (no es un despliegue) |
| `npm run deploy` | `npm run build && wrangler deploy --minify`; despliega a la **producción privada con candado** (no ejecutar sin autorización: el deploy activa el cron `*/5` del repo y no debe quitar el candado) |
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
  index.ts      Monta routers, /api/health, /api/ready, cron, assets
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
- `docs/DEPLOY.md` — runbook de despliegue en Cloudflare.
- `docs/CHECKLIST-PRODUCCION.md` — checklist para abrir a pacientes (candado).
- `docs/DEPLOY-API.md` — despliegue alterno vía conector Cloudflare, sin Wrangler autenticado.
- `docs/GITHUB-CLOUDFLARE.md` — cómo se guarda el proyecto en GitHub y su relación con Cloudflare.
- `docs/PWA.md` — PWA, accesibilidad y móvil.
- `CONTRACT.md` — contrato de integración entre agentes (API, convenciones).

## Primer consultorio (producción privada con candado, sin pacientes)

**Ginecología Integral Gto** es el primer tenant/consultorio, con la
**Dra. Blanca Carranza**, operando en producción privada con candado solo
para Pandito (sin pacientes; ver aviso de estado). Datos aportados por
Pandito desde el 2026-12-07:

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
  Carranza** (2026-12-07) para la página pública y se ve en la app
  (producción privada con `noindex,nofollow`, sin pacientes). Los activos
  están en el árbol local en **`public/images/`**, en **4 variantes
  optimizadas y sin EXIF**: `dra-blanca-carranza-900x1100.webp`
  (principal, ~49 KB), `dra-blanca-carranza-720x880.webp` (móvil,
  ~35 KB), `dra-blanca-carranza-900x1100.jpg` (respaldo, ~111 KB) y
  `dra-blanca-carranza-720x880.jpg` (respaldo móvil, ~76 KB); Vite los
  copia a `dist/images/` en el build y se sirven same-origin bajo
  `/images/…`. La
  foto es **editable en el editor del sitio / `settings`**
  (`settings.site.doctorPhotoUrl`, con respaldo en
  `doctors.photo_url`): acepta una ruta same-origin `/images/…` o una
  URL `https://…`, sin rebuild. **Quitarla explícitamente en el
  editor/`settings` = se muestran las iniciales** de la doctora. El
  seed ya trae **tombstone corregido**: re-sembrar (re-seed) **no
  resucita** una foto quitada explícitamente. Su **consentimiento de
  uso/publicación sigue por registrar** antes de abrir a pacientes.
  **R2 es solo el destino futuro** de esa foto: hoy se sirve same-origin
  bajo `/images/…`, **no desde R2**; a futuro podrá servirse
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
  que no todo el día real sigue una rejilla uniforme de 40: con el espejo
  conectado, los intervalos ocupados reales bloquean por empalme, no se
  asumen vacíos por no coincidir con la rejilla del chequeo.
- **Facebook:** página Ginecología Integral Gto, page_id `1121622451045438`
  (verificada 2026-12-07: categoría Médico(a), casi vacía, sin bio, teléfono,
  correo, dirección, horarios ni username publicados en ese momento; el
  teléfono **956 509 1964** ya quedó autorizado como contacto visible,
  sin que este README afirme que ya se publicó en la página; no confundir con la
  otra página "Ginecologia Integral" `@[username de otra página, descartado]`).
  **Messenger opera vía puente Zapier** solo para esta página y tras el
  candado de prueba controlada; la app de Meta sigue en revisión (ver
  `docs/INTEGRATIONS-SETUP.md` y `docs/CONECTAR-ZAPIER-MESSENGER.md`).
- **Correo solo de contacto:** `ginecologiaintegralgto@gmail.com` (confirmado
  2026-12-07). Es solo el correo de contacto del consultorio y puede
  compartirse como tal; no es un canal de automatización y solo puede ir
  en el **cuerpo/contacto** de un correo, **nunca como remitente ni como
  `reply_to`** (`reply_to` retirado y no usado hasta autorización
  explícita): los correos automáticos salen desde el remitente
  `avisos@citas.recepcionmedica.com`. **Resend activo**: la cuenta de
  Resend ya se abrió a nombre de Pandito, el dominio de envío
  `citas.recepcionmedica.com` está verificado y la clave vive como
  secreto del Worker (nunca por chat ni en el repo); confirmación y
  cancelación ya se probaron en la prueba controlada.
- **Sin WhatsApp (automatización):** por decisión expresa (2026-12-07) la
  única mensajería automatizada es Messenger (vía puente Zapier tras el
  candado); el teléfono es solo dato de contacto y Resend es el correo
  transaccional activo. El
  número **956 509 1964** sí puede mostrarse como teléfono de contacto
  visible, pero WhatsApp como canal integrado/automatizado queda fuera
  de alcance hasta que se pida.
- **Google Calendar conectado (espejo opcional):** **D1/la plataforma es
  la fuente de verdad**; bloquean ambos calendarios de la doctora
  («Dra.Blanca Carranza» y «GINECOLOGIA INTEGRAL», lectura `freeBusy` →
  `external_busy_slots`) y las citas nuevas de la plataforma se copian al
  calendario destino «Dra.Blanca Carranza» (Principal). La revisión en solo lectura
  del 2026-12-07 (agenda real activa, citas de **30 minutos + 10 de
  separación** y algunas de **40 minutos**) quedó superada por la conexión
  OAuth posterior. El OAuth sigue en modo Prueba: el refresh puede expirar
  (~2026-12-22) y tocaría reconectar; sin espejo fresco no se promete
  disponibilidad real.

**Pendientes antes de abrir a pacientes** (detalle y evidencia en
`docs/CHECKLIST-PRODUCCION.md`): registrar el consentimiento de
uso/publicación de la foto, formas de pago a aceptar y si habrá cobro en
línea (sin cobros reales sin autorización), preparación previa para el
chequeo (qué debe hacer/traer la paciente, aún sin confirmar — no
inventarla en sitio, KB ni Messenger), cómo y cuándo se entregan los
resultados, revisión legal/privacidad (aviso, términos y cumplimiento
aplicable; ver `docs/SECURITY-PRIVACY.md`), aprobación de Meta o
continuidad del puente Zapier, OAuth de Google fuera de Prueba y, al
final, autorización expresa de Pandito para quitar el candado
`MESSENGER_TEST_PSID`. Ya operan en la prueba controlada: puente Zapier
solo para Ginecologia Integral Gto, **Resend activo** con dominio
`citas.recepcionmedica.com` verificado, **Google Calendar conectado**
(bloquean «Dra.Blanca Carranza» y «GINECOLOGIA INTEGRAL») y la secretaria
Inés Carranza pidiendo nombre completo, teléfono WhatsApp/móvil, correo si tiene, RED MEDICA o particular y recurrente o primera vez.
No se afirma cumplimiento normativo alguno.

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
- Foto de la doctora visible en la app con `noindex,nofollow`, con
  consentimiento de uso/publicación **por registrar** antes de abrir a
  pacientes.
- Todo botón funciona o no existe. Español (México).
- Sin servicios de pago ni cobros reales sin autorización expresa.
