# Revisión final de prohibidos — PANDITO MEDICAL AI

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
- **`dist/` viejo:** el `dist/` existente no refleja el árbol actual y
  **requiere rebuild** en la puerta final; no es evidencia de build
  vigente ni debe desplegarse tal cual.
- **Sin repo, sin despliegue y sin URL** verificados.
- **Resend sin clave ni dominio** verificado (modo prueba, sin envío
  real); **`reply_to` retirado** y no usado.
- **DeepSeek con saldo, sin clave** cargada e **IA apagada** por defecto;
  tener saldo no es estar conectado.
- **Foto sin publicar** (sin despliegue) y **consentimiento por
  registrar** antes de publicarla.
- **Chequeo $1,200 MXN permanente**, sin fecha de término ni escasez.

Fecha: 2026-12-07 (sincronizado al cierre con el árbol en movimiento;
en esta sincronización de cierre solo se editaron
`docs/GITHUB-CLOUDFLARE.md`, `docs/REVIEW-HYGIENE.md` y este
documento, sin tocar código). Re-grep/inventario de solo lectura excluyendo
`node_modules/`, `dist/` y `.wrangler/`: manifiesto **histórico no final
138 (conteo histórico no final) archivos = 130 (histórico no final) de texto/UTF-8 + 8 binarios** (4 PNG de iconos +
4 de la foto optimizada; desglose `tests/` 24, `docs/` 32, `worker/`
27, `src/` 23, `public/` 15, raíz 11, `migrations/` 3, `scripts/` 2,
`.github/` 1), conteo histórico no final con el árbol en movimiento,
**a recontar sobre el árbol congelado antes de push** (nunca afirmar
vigente ni reutilizar la cifra si la carpeta cambió). **No se corrió suite, build ni smoke en esta
sincronización**: la puerta final sigue pendiente sobre el árbol
congelado (sección 7). Los frentes verdes recientes se asientan como
evidencia por frente con el árbol todavía moviéndose, sin afirmar
suite final.

**Checklist final sincronizado (2026-12-07):**

- [x] **Foto:** activos locales en `public/images/` con **4 variantes**
  (WebP/JPG × 900×1100/720×880, sin marcador EXIF en la revisión
  local), enlazados desde seed/settings/editor, con **«Quitar foto»**
  en el editor; **R2 es futuro** (binding declarado, sin subida ni
  URL R2 hoy). No consta publicada: sin deploy ni URL (sección 8).
- [ ] **`noindex` en código:** presente en código, pendiente de
  verificación en la puerta final sobre el árbol congelado; sin
  deploy/URL no consta en vivo.
- [ ] **Mark-read y validaciones de settings:** reportados en el
  cierre, pendientes de verificación final en la misma puerta; este
  documento no inventa archivos ni conteos para estos frentes.
- [x] **`reply_to` no usado:** no se afirma como parte de la auditoría.
- [ ] **Frentes verdes recientes (por frente, árbol en movimiento):**
  booking **99/99** · admin **108/108** · `qa-cierre` **23/23** ·
  `qa-schema` **20/20** · Resend/notificaciones **63/63** +
  integraciones **54/54** · auth **42/42** · `qa-photo` **28/28** ·
  Google **41/41**. El «+» separa frentes: no se suman como total ni
  afirman suite final.
- [x] **Teléfono de contacto:** **956 509 1964** visible autorizado,
  con `tel:`/`wa.me` de contacto humano directo.
- [x] **Messenger solo:** la automatización es solo Messenger
  (+ correo Resend en prueba); sin WhatsApp Cloud API, webhook ni
  canal de notificaciones por WhatsApp.
- [x] **Resend en modo prueba:** cuenta abierta, **sin clave y sin
  dominio verificado** (sin clave cargada); cero envío productivo.
- [x] **DeepSeek con saldo, sin clave:** cuenta con saldo, sin clave
  cargada en el proyecto.
- [x] **Google `primary`:** plataforma/D1 es la fuente de verdad
  (primary); Google Calendar es espejo opcional desconectado y, en
  v1, solo usa el calendario `primary` de la cuenta conectada
  (limitación a verificar en vivo, sección 7).
- [ ] **Smoke 15 = puerta pendiente:** el 14/14 es histórico; falta
  `SMOKE OK: 15/15` en modo completo sobre el árbol congelado.
- [ ] **Binarios GitHub:** inventario histórico no final **138 (conteo histórico no final) = 130 (histórico no final) de
  texto/UTF-8 + 8 binarios, a recontar sobre el árbol congelado
  antes de push**; los 8 (4 PNG de iconos + 4 de la foto optimizada)
  no entran en el snapshot UTF-8 del conector; **decisión de Pandito
  pendiente**, resolver antes de subir (sección 8), **nunca
  omitirlos en silencio**; la foto original y el flyer nunca van a
  GitHub.
- [x] **Sin repo/deploy/URL:** no consta repo Git local ni remoto,
  despliegue ni URL pública verificados.
- [ ] **Suite/build final pendiente:** `npm test` + typecheck +
  `npm run build` + smoke 15 en una sola pasada sobre el árbol
  congelado; ningún resultado histórico/parcial la sustituye.

## Veredicto

**Cero hallazgos funcionales.** Los dos hallazgos de la revisión
anterior ya están corregidos y verificados en el re-grep:

1. La plantilla `waitlist_available` ya no trae frase de escasez
   (`worker/integrations/templates.ts:66-69`, sección 3).
2. `CONTRACT.md` ya no trae huella de la página descartada ni
   «vigencia promo» por confirmar (secciones 3 y 4).

Además, el callback de Google Calendar es el correcto
(`/api/admin/google/callback`, sección 7). El smoke **14/14** y el
build limpio citados en la revisión anterior son **históricos**:
la puerta final (suite + typecheck + build + smoke **15/15**) sigue
**pendiente sobre el árbol congelado** y no se afirma en verde.

| Categoría | Resultado |
| --- | --- |
| Automatización WhatsApp (Cloud API/webhook/notificaciones) | **0** (solo enlace de contacto humano, sección 1) |
| Calendly / ManyChat / GoHighLevel / Make / Zapier / n8n como función | **0** |
| Vigencia / escasez / cuenta regresiva (salvo negaciones y guardrails) | **0** |
| Datos de la otra página | **0** (solo marcadores redactados sin valor en docs, sección 4) |
| Secretos obvios | **0 reales** (hits crudos solo ejemplo/test) |
| TODO / botones muertos sospechosos | **0** |
| Foto Dra. Blanca Carranza | **4 variantes** en `public/images/`; editor/settings enlazados con **«Quitar foto»**; R2 futuro; no consta publicada |
| `noindex` | **En código**; verificación en puerta final pendiente y, sin deploy/URL, no consta en vivo |
| Mark-read / settings / `reply_to` | **Mark-read** y **validaciones de settings** reportados, verificación final pendiente; **`reply_to` no usado** |
| Frentes verdes recientes | Booking **99/99** · admin **108/108** · `qa-cierre` **23/23** · `qa-schema` **20/20** · Resend/notificaciones **63/63** + integraciones **54/54** · auth **42/42** · `qa-photo` **28/28** · Google **41/41** — por frente, árbol en movimiento, **no suite final** |
| Callback Google Calendar | **Correcto**: `/api/admin/google/callback`; plataforma primary, Google espejo solo `primary` v1 |
| Teléfono de contacto | **956 509 1964**, visible autorizado (`tel:`/`wa.me`); automatización solo Messenger |
| Resend | **Modo prueba** (sin clave ni dominio verificado; no envío productivo) |
| DeepSeek | Cuenta **con saldo, sin clave** cargada en el proyecto |
| Smoke local | **14/14 histórico**; puerta **15/15 pendiente** |
| Suite / build final | **Pendiente** sobre árbol congelado (build limpio anterior = histórico) |
| Repo / deploy / URL | **Sin repo, sin deploy, sin URL** verificados |
| Binarios para GitHub | **138 (conteo histórico no final) = 130 + 8, a recontar sobre el árbol congelado antes de push**; los 8 (**4 PNG + 4 foto optimizada**) fuera del snapshot UTF-8; decisión de Pandito pendiente, nunca omitir en silencio; foto original/flyer nunca a GitHub |

---

## 1. WhatsApp: solo contacto visible; automatización Messenger — 0 automatización

Patrón: `whatsapp|wa\.me|api\.whatsapp|WHATSAPP_` (insensible a mayúsculas).

- **Contacto visible autorizado (sí existe, a propósito):** teléfono/
  WhatsApp **956 509 1964** con enlaces `tel:+529565091964` y
  `https://wa.me/529565091964` en página pública, reserva, gestión y
  editor admin (`src/public/data.ts`, `PublicApp.tsx`,
  `BookingFlow.tsx`, `ManageView.tsx`, `src/admin/views/SiteEditor.tsx`),
  editable vía `settings.site.phone`/`settings.site.whatsapp` con
  fallback confirmado en el front. Es contacto humano directo.
- **Automatización por WhatsApp: cero.** Sin WhatsApp Cloud API, sin
  variables `WHATSAPP_*`, sin webhook, sin rutas ni canal de
  notificaciones/confirmaciones/recordatorios por WhatsApp. Los
  canales de aviso cableados son solo Messenger + correo (Resend en
  modo prueba); el guardrail de DeepSeek bloquea prometer
  automatización por WhatsApp y el seed/KB lo dicen explícito.
- Las menciones a `api.whatsapp.com` en
  `worker/routes/public.ts`/`worker/routes/admin.ts` solo **parsean/
  normalizan** un enlace de contacto declarado en settings para
  extraer el número plausible; no llaman a ninguna API de WhatsApp
  ni envían mensajes.

## 2. Calendly / ManyChat / GoHighLevel / Make / Zapier / n8n como función — 0

Patrón: `calendly|manychat|gohighlevel|zapier|\bn8n\b|make\.com|integromat`.

- 8 líneas en todo el proyecto, todas en la lista de prohibidos:
  `tests/qa-forbidden.test.ts:2-3,46-47` (regex que los bloquea),
  `README.md:5-6`, `docs/ARCHITECTURE.md:44`, `docs/REVIEW-DOCS.md:116`.
- **Cero** en `src/`, `worker/`, `migrations/`, `public/`, `scripts/`,
  `index.html`, `wrangler.jsonc` y `package.json` (ni dependencia, ni
  import, ni URL, ni adaptador). Cero `make.com` / Integromat.

## 3. Vigencia / escasez / cuenta regresiva — 0 (corregido)

Patrones: `vigencia`, `cuenta regresiva|countdown`, `tiempo limitado`,
`últimos lugares`, `lugares/cupos limitados`, `quedan pocos`,
`solo hoy`, `hasta agotar`, `antes de que se…`, `aparta ya`,
`promoción…termina/vence/expira`, en `src/ worker/ migrations/
public/ index.html`.

### Corrección verificada: plantilla waitlist sin escasez

- **`worker/integrations/templates.ts:66-69`** — la plantilla por
  defecto `waitlist_available` ya dice: «Hola {{patient_name}}, se
  liberó un espacio para {{service_name}} en {{clinic_name}}. **Si te
  conviene, puedes agendar aquí**: {{booking_url}}». La frase de
  presión anterior («antes de que se ocupe») ya no existe en ningún
  archivo funcional: el re-grep de `antes de que se` en código/seed
  solo devuelve la regex del guardrail que la bloquea
  (`worker/integrations/guardrails.ts:283`, patrón de detección, no
  copy).

### Corrección verificada: CONTRACT sin «vigencia por confirmar»

- `CONTRACT.md` ya no lista ninguna vigencia entre lo por confirmar:
  grep de `vigencia promo|vigencia por confirmar|descartad` en
  `CONTRACT.md` = **0 hits**. Lo que queda es la afirmación correcta:
  «precio permanente — sin vigencia, cuenta regresiva, escasez ni
  descuentos» (`CONTRACT.md:88-89`), y la lista de por confirmar
  (`CONTRACT.md:100`) ya solo trae cédula, formas de pago,
  anticipo, facturación, preparación previa, entrega de resultados,
  otros servicios/precios y políticas de cancelación. El teléfono
  ya no está por confirmar: **956 509 1964** es contacto visible
  autorizado (automatización solo por Messenger).

### Revisado y NO es hallazgo

- Negaciones correctas en seed/KB/prompt: «nunca afirmes vigencia,
  escasez, cuenta regresiva, últimos lugares ni descuentos»
  (`migrations/seed-demo.sql:267,348`,
  `worker/integrations/deepseek.ts:1008,1025,1413,1428`).
- Guardrails que **bloquean** esas frases en la salida del modelo:
  `worker/integrations/guardrails.ts:234-296`,
  `worker/integrations/deepseek.ts:351-370` (regex, no copy).
- Sanitizadores que borran copy viejo de vigencia al leer settings:
  `src/public/data.ts:51-54,121`.
- «Promoción vigente sin fecha de término» / «la promoción está
  siempre vigente» (`src/admin/views/SiteEditor.tsx:349`,
  `src/admin/views/Conversations.tsx:167,183`): afirma permanencia,
  no una fecha límite; consistente con el precio permanente.
- «Vigencia/expiración» técnica, no promocional: enlace `/manage`
  válido hasta 7 días tras la cita
  (`worker/booking/appointments.ts:17,146`), sesión de 7 días, state
  OAuth de 10 min, estado de cita `expired`.
- `migrations/seed-demo.sql:695`: `DELETE` de limpieza de la fila
  `kb-vigencia` descartada (no se inserta).
- Menciones en `docs/REVIEW-*.md`: describen estados anteriores ya
  corregidos; no son función ni copy vigente.

## 4. Datos de la otra página — 0 (CONTRACT limpio)

La página correcta es Ginecologia Integral Gto
(`page_id 1121622451045438`, dato público verificado). Se buscó
cualquier identificador distinto:

- **page_id / m.me**: el único valor en código, seed, docs y
  `wrangler.jsonc` (`META_PAGE_ID`) es `1121622451045438`; todos los
  `m.me/…` apuntan a ese mismo id. Ningún otro page_id.
- **Username/handle de la otra página**: **0 hits** del handle real en
  todo el proyecto. `CONTRACT.md` ya no trae ni el marcador redactado
  (grep `descartad` en `CONTRACT.md` = 0): solo afirma «sin username…
  Es la única página válida de este proyecto» (`CONTRACT.md:79-82`).
  Los únicos marcadores redactados sin valor que quedan en docs son
  `README.md:186`, `docs/PHASES.md:108` y `docs/REVIEW-REDACTION.md:13`
  («[username de otra página, descartado]», sin el valor): no son
  datos ni función, solo la constancia de la redacción.
- **Teléfono**: ningún teléfono real de otra página. El teléfono del
  consultorio correcto, **956 509 1964**, es contacto visible
  autorizado (`tel:`/`wa.me` de contacto humano, sección 1); la
  automatización sigue siendo solo por Messenger, sin WhatsApp
  Cloud API ni canal de notificaciones por WhatsApp.
- **Correo**: el único correo real es el de contacto confirmado del
  consultorio correcto; el resto son `@demo.panditomedical.ai`,
  `@ejemplo.com`, `@example.com`, `@clinica.example`,
  `onboarding@resend.dev` y similares de prueba. Ningún correo de la
  otra página.
- **Dirección/nombre**: solo Plaza de la Paz número 20, consultorio 14,
  segundo piso, Col. Centro, Guanajuato, Gto. y «Ginecología Integral
  Gto» / Dra. Blanca Carranza. Sin datos de otra clínica.

## 5. Secretos obvios — 0 reales

Escaneo por patrones (sin imprimir valores): bloques `PRIVATE KEY`,
claves AWS/GitHub/`sk-`/Resend/Stripe/Slack/Google API, JWT,
`Bearer <literal>`, asignaciones `SECRET|TOKEN|PASSWORD|API_KEY… =
<literal>`, URLs con credenciales. **Cero hits** de los patrones de
clave real; los hits crudos de asignación son solo ejemplo/test:

- `docs/INTEGRATIONS-SETUP.md` — bloque `.dev.vars` de ejemplo,
  marcado explícitamente como valores de ejemplo no reales, con el
  resto de variables vacías. (Si algún día se copia el bloque tal cual
  a producción, habría que generar valores propios; hoy no es un
  secreto filtrado.)
- `docs/DEPLOY-API.md` — placeholder en un ejemplo de código
  («jamás devolver el valor»).
- Tests con literales falsos (`tests/integrations.test.ts`,
  `tests/qa-google-routes.test.ts`, `tests/qa-resend.test.ts`): clave
  tipo Resend de prueba usada para verificar la redacción de errores.
- Sin archivos `.env*`, `.pem` ni `.key` en el proyecto; `.gitignore`
  los excluye. `wrangler.jsonc` solo trae vars no sensibles (`APP_ENV`,
  `DEMO_MODE`, `TIMEZONE`, `META_PAGE_ID`) y `database_id` en
  placeholder `REPLACE_AFTER_CREATE` (`wrangler.jsonc:30`).
- Contraseñas demo: en el seed solo como hash PBKDF2, nunca en claro
  como valor insertado; no se reproduce ningún valor en esta revisión.

## 6. TODO y botones muertos sospechosos — 0

- `TODO|FIXME|XXX|HACK|@todo` (palabra completa) en código/seed:
  **0 reales**. Dos falsos positivos del español «TODO»:
  `src/index.css:17` («foco visible en TODO interactivo») y
  `worker/booking/appointments.ts:1577` («revierte TODO el batch»).
- `href="#"`, `href=""`, `javascript:void`, `onClick={() => {}}` en
  `src/ public/ index.html`: **0**. Los únicos hits del proyecto son
  la regex de `tests/qa-forbidden.test.ts` y `tests/qa-public.test.ts`
  que los prohíbe, y menciones históricas en `docs/REVIEW-5.md`.
- Sin `alert(`, «próximamente», «coming soon», «no implementado» ni
  «en construcción» en la UI. Los `placeholder=` son placeholders de
  inputs, normales.
- Botones `disabled` revisados: todos son estados honestos con
  explicación, no muertos — IA desactivada en el hilo, conectar
  Google sin secretos en el servidor (con `title` que lo dice), pasos
  futuros/días cerrados en reserva, CTA con API caída
  (`disabled={apiDown}`), y guardas de envío/guardado mientras hay
  una operación en curso.

## 7. Google `primary`, smoke 15 y suite/build — puerta pendiente

### Callback Google Calendar correcto

- Ruta montada: `app.route('/api/admin/google', googleRouter)` antes
  que `adminRouter` (`worker/index.ts:99`), con
  `GET /api/admin/google/callback` (`worker/routes/google.ts:17,559`).
- `CALLBACK_PATHNAME = '/api/admin/google/callback'`
  (`worker/routes/google.ts:71`) y la validación exige que
  `GOOGLE_REDIRECT_URI` sea exactamente
  `https://<host>/api/admin/google/callback`
  (`worker/routes/google.ts:20-21,166`).
- La UI y los docs coinciden: `src/admin/views/System.tsx:64,646`,
  `src/lib/api.ts:295`, `CONTRACT.md:207`,
  `docs/INTEGRATIONS-SETUP.md:81,112,271,274`.
- La ruta vieja `/api/admin/integrations/google/callback` ya no existe
  en código, UI, seed, scripts ni docs operativos: solo queda como
  caso inválido en tests (`tests/qa-google-routes.test.ts:483`,
  `tests/integrations.test.ts:406`) y en las revisiones históricas
  `docs/REVIEW-7.md:116` y `docs/REVIEW-GOOGLE.md:65`, que describen
  el error ya corregido. No es función.
- **Plataforma primary, Google espejo solo `primary` (v1):** la
  plataforma/D1 es la fuente de verdad de la agenda; Google Calendar
  es espejo opcional desconectado (sin credenciales cargadas) y, al
  conectar, freeBusy/copias usan solo `calendarId='primary'` fijo,
  nunca del cliente, sin selector de calendario. Si la agenda real
  vive en un calendario secundario/compartido, ese ocupado no
  bloqueará: hay que verificar en vivo cuál calendario es el
  `primary` antes de presentar la disponibilidad como real
  (`CONTRACT.md`, «Google Calendar: espejo opcional»).

### Smoke: 14/14 histórico; puerta 15/15 pendiente

La corrida histórica (`npm run smoke`, D1 temporal aislada, solo
localhost) dio **SMOKE OK: 14/14 pasos ok**, exit 0, con el script
anterior al endurecimiento. El script actual tiene **15 pasos**
(3 de preparación + 12 de API; health exige `demo:true`, denominador
fijo, contacto/flags demo, reagendar, llaves externas vacías) y su
corrida completa **aún no está registrada**: la puerta sigue
pendiente/congelada hasta imprimir `SMOKE OK: 15/15 pasos ok` con
exit 0 en modo completo sobre el árbol congelado. Un `--base-url`
12/12 no la sustituye (ver `docs/SMOKE.md`).

### Suite/build final pendiente (árbol congelado)

El build limpio de la revisión anterior (`tsc -b && vite build`,
exit 0) es **histórico**, igual que los frentes verdes por separado
—incluidos los recientes booking **99/99**, admin **108/108**,
`qa-cierre` **23/23**, `qa-schema` **20/20**, Resend/notificaciones
**63/63** + integraciones **54/54**, auth **42/42**, `qa-photo`
**28/28** y Google **41/41**, reportados con el árbol todavía
moviéndose—: no afirman la puerta final ni se suman como suite
completa. Falta, en una sola pasada registrada sobre el árbol
congelado (sin agentes editando en paralelo): `npm test` +
`npm run typecheck` + `npm run build` + `npm run smoke` (15/15),
verificando de paso `noindex` (hoy **en código**, sin constar en vivo
sin deploy/URL), foto 4/«Quitar foto», mark-read y validaciones de
settings; `reply_to` **no se usa**. Hasta que exista
esa corrida, suite/build final están **pendientes** y ningún
resultado parcial los sustituye (ver `docs/REVIEW-SUITE.md`).

## 8. Foto, binarios GitHub y sin repo/deploy/URL

### Foto: 4 variantes en `public/images/`, editor/settings, R2 futuro

Activos locales verificados en el árbol (derivados ligeros, sin
marcador EXIF en la revisión local; el original pesado no está en
el proyecto):

| Archivo | Tamaño aprox. |
| --- | --- |
| `public/images/dra-blanca-carranza-900x1100.webp` | ≈48 KB |
| `public/images/dra-blanca-carranza-720x880.webp` | ≈35 KB |
| `public/images/dra-blanca-carranza-900x1100.jpg` | ≈109 KB |
| `public/images/dra-blanca-carranza-720x880.jpg` | ≈75 KB |

- La página pública los usa con `<picture>` WebP (720 móvil / 900) +
  JPG de respaldo cuando la foto es el activo demo same-origin
  (`src/public/PublicApp.tsx`, `DEMO_DOCTOR_PHOTO` en
  `src/public/data.ts`); si la imagen falla, iniciales.
- **Editor/settings:** `settings.site.doctorPhotoUrl` editable en
  `SiteEditor` (vista previa, «Quitar foto», «Usar ruta demo»;
  válido: vacío, ruta `/images/...` o URL `https://`) y persistido
  vía `PUT /api/admin/settings/site`. Precedencia del front:
  `settings.site.doctorPhotoUrl` > `doctors[].photoUrl` > fallback
  demo. El seed enlaza `/images/dra-blanca-carranza-900x1100.webp`
  en `settings.site.doctorPhotoUrl` y `doctors.photo_url`, con
  parche guardado que solo completa donde falta foto y no pisa una
  foto puesta por el admin.
- **R2 futuro:** el binding `MEDIA` está declarado en
  `wrangler.jsonc`, pero hoy no hay ruta de subida ni de servido de
  la foto desde R2 ni URL R2 que afirmar. Si pasa a R2, el editor
  guardará la URL `https://` real ya verificada. Guardar en el
  editor solo guarda la ruta en settings: no sube ni publica el
  archivo.
- **No consta publicada:** que los derivados existan en
  `public/images/` no prueba publicación (sin deploy ni URL, abajo).

### Binarios GitHub: 4 PNG + 4 foto

Inventario histórico no final al sincronizar (árbol en movimiento): **138 (conteo histórico no final) archivos = 130 (histórico no final) de
texto/UTF-8 + 8 binarios, a recontar sobre el árbol congelado antes
de push** (desglose `tests/` 24, `docs/` 32, `worker/` 27, `src/` 23,
`public/` 15, raíz 11, `migrations/` 3, `scripts/` 2, `.github/` 1).
Binarios presentes en el árbol: **4 PNG** de iconos PWA
(`public/icons/apple-touch-icon.png`, `icon-192.png`, `icon-512.png`,
`icon-maskable-512.png`) + **4 variantes de foto** (tabla de arriba).
El snapshot del conector GitHub solo acepta archivos UTF-8, así que
esos 8 binarios **no entran** en esa vía: la **decisión de Pandito
sigue pendiente** y antes de crear/subir el repo hay que resolverla
con él (subirlos después por otra vía autorizada o regenerar los PNG
desde los SVG; la foto, a lo sumo como derivado ligero aprobado),
**nunca omitirlos en silencio** (ver `docs/GITHUB-CLOUDFLARE.md`
§1.1). La **foto original y el flyer nunca van a GitHub**: solo las
4 variantes optimizadas son candidatas, y solo en repo privado.

### Sin repo / deploy / URL

Al sincronizar: la carpeta **no es repo Git local** (sin `.git`), no
consta repo remoto creado/accesible, ni despliegue, ni URL pública,
ni recursos Cloudflare creados; `wrangler.jsonc` sigue con
`database_id: "REPLACE_AFTER_CREATE"`. Que existan `dist/` (viejo,
requiere rebuild en la puerta final), `.github/` o bindings
declarados no prueba repo ni despliegue.
Nada de eso se afirma hasta verificarlo en vivo.

---

## Pendientes de esta revisión

De prohibidos, ninguno: los dos pendientes anteriores (frase de
escasez en la plantilla waitlist y línea «vigencia promo» en
`CONTRACT.md`) están corregidos y verificados arriba. Lo único
residual es documental histórico sin valor ni función: marcadores
redactados en `README.md:186`, `docs/PHASES.md:108`,
`docs/REVIEW-REDACTION.md:13` y la ruta vieja de callback citada en
`docs/REVIEW-7.md:116` / `docs/REVIEW-GOOGLE.md:65` como error ya
corregido.

Pendientes de cierre (no de prohibidos):

- **Puerta final pendiente (árbol congelado):** `npm test` +
  typecheck + `npm run build` + smoke **15/15** en una sola pasada
  registrada. El smoke 14/14, el build limpio y los frentes verdes
  —incluidos booking 99/99, admin 108/108, `qa-cierre` 23/23,
  `qa-schema` 20/20, Resend/notificaciones 63/63 + integraciones
  54/54, auth 42/42, `qa-photo` 28/28 y Google 41/41, con el árbol en
  movimiento— son evidencia por frente/histórica, no suite final.
- **`noindex` en código:** verificarlo en la puerta (sin deploy/URL no
  consta en vivo); mark-read y validaciones de settings quedan
  reportados, pendientes de esa verificación final. `reply_to` no se
  usa.
- **Binarios GitHub:** inventario histórico no final de referencia **138 (conteo histórico no final) = 130 (histórico no final) UTF-8 + 8
  binarios, a recontar sobre el árbol congelado antes de push**;
  decisión de Pandito pendiente sobre los **4 PNG de iconos + 4 de
  la foto optimizada**, nunca omitirlos en silencio, y foto
  original/flyer nunca a GitHub; hoy **sin repo, sin deploy y sin
  URL**.
- **Resend en modo prueba:** cuenta abierta, sin clave cargada ni
  dominio verificado; cero envío productivo hasta cargar la clave
  por flujo seguro y verificar dominio, con autorización.
- **DeepSeek:** cuenta con saldo, sin clave cargada en el proyecto.
- **Google `primary`:** espejo desconectado; al conectar, verificar
  en vivo que la agenda real es el calendario `primary` (v1 sin
  selector) antes de dar la disponibilidad por real.
- **Foto/R2:** 4 variantes locales enlazadas en editor/settings, con
  «Quitar foto»; R2 es futuro (sin subida ni URL hoy) y la foto no
  consta publicada.
- **Contacto:** teléfono **956 509 1964** visible autorizado
  (`tel:`/`wa.me` humano); automatización solo por Messenger.
