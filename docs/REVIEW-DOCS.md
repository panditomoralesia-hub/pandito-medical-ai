# Revisión final de documentación — PANDITO MEDICAL AI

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

Fecha: 2026-12-07 (auditoría de cierre, pasada sincronizada). Alcance de
escritura de este agente de cierre: solo `docs/REVIEW-AGENDA.md`,
`docs/REVIEW-MANAGE.md` y `docs/REVIEW-DOCS.md`; el resto es auditoría de
lectura de `README.md`, `CONTRACT.md` y `docs/*.md` por grep/lectura,
contra el código del árbol (`worker/`, `src/`, `migrations/`, `tests/`,
`index.html`, `wrangler.jsonc`, `scripts/smoke-local.mjs`) y contra los
datos confirmados del primer consultorio. No se corrigen los documentos
revisados, no se despliega, no se toca GitHub y no se manejan secretos.
Los docs desactualizados quedan listados exactos al final, **sin inventar
cierres**: que una pieza se vea en el código no equivale a puerta final
verificada sobre el árbol congelado.

> **Aviso de foto en movimiento:** al auditar, varios docs tenían
> modificaciones de minutos antes (agentes en paralelo) y esta pasada
> incorpora correcciones que entraron después de la anterior (saldo
> DeepSeek, smoke en DEPLOY-API, manifiesto 137 [histórico, no vigente], `reply_to` retirado,
> agenda/manage). Las líneas citadas son las de esta pasada; al congelar
> el árbol hay que re-verificarlas antes de citarlas como vigentes.

## Estado común de cierre sincronizado (2026-12-07)

- **Agenda:** 6 lugares lun–vie (16:40, 17:20, 18:00, 18:40, 19:20 y
  20:00; chequeo de 40 min, cierre 20:40); `external_busy_slots`
  **fail-closed** en sincronización, disponibilidad pública/manage,
  lectura admin y `checkBlocked` admin, con **bandera de truncado propia**
  (`externalBusyTruncated`, `LIMIT 501` recortado a 500), y al reagendar
  —público/manage y admin— se **resta el intervalo del espejo propio**
  (detalle en `docs/REVIEW-AGENDA.md`).
- **Manage:** en DB solo vive el **hash SHA-256** del token
  (`manage_token_hash`), con **expiración derivada** (fin de la cita +
  7 días; vencido = 410) y logs sin PII ni token (detalle en
  `docs/REVIEW-MANAGE.md`).
- **DeepSeek:** cuenta ya **con saldo**, pero **sin `DEEPSEEK_API_KEY`
  cargada**; sigue en prueba/apagado hasta cargarla por flujo seguro.
- **Resend:** cuenta abierta, **sin `RESEND_API_KEY` cargada ni dominio
  verificado**, y **`reply_to` retirado/no usado** (ningún correo lo
  lleva; el cliente lo rechaza fail-closed hasta autorización explícita);
  sigue en prueba.
- **Mensajería automatizada: solo Messenger** (+ correo Resend en
  prueba), sin WhatsApp Cloud API; el teléfono 956 509 1964 es solo
  contacto visible (`tel:`/`wa.me` humano).
- **Google Calendar:** espejo opcional **no conectado**; si se conecta,
  la v1 usa solo el calendario **`primary` fijo** de la cuenta conectada,
  sin selector.
- **Foto/noindex:** foto de la doctora con **tombstone** (quitarla no la
  resucita ni cae a fallback demo) y demo con **`noindex,nofollow` en
  código** (`index.html`, `public/offline.html`), sin publicar.
- **Puerta y publicación:** smoke **15/15 pendiente** (el 14/14 es
  histórico y no lo sustituye), manifiesto GitHub en **137 archivos [histórico, no vigente], a
  recontar al congelar**, y hoy **sin repo, sin deploy y sin URL**
  verificados.

## Veredicto

La mayoría de los docs principales ya describen el estado de cierre de
arriba. Las contradicciones de la pasada anterior (smoke «15/15 puerta
superada» en DEPLOY-API, frases «sin saldo confirmado» de DeepSeek,
manifiesto 135 [histórico, no vigente] en README/CONTRACT/GITHUB-CLOUDFLARE, `reply_to` «en
auditoría») **ya fueron corregidas en esos docs** y no se repiten aquí
como vigentes. Lo que queda:

1. **`docs/ARCHITECTURE.md` y `docs/RESEARCH.md`** siguen con manifiesto
   **135** (histórico; ninguna cifra previa —135/137/138 u otra— es la
   final, a recontar en el árbol congelado) y con tombstone/`noindex` como
   «en corrección», cuando ya están en código (pendientes solo de la
   puerta final). Detalle abajo.
2. **Omisiones menores** en docs principales: el cierre de agenda
   (fail-closed/truncado/espejo propio) y el hash/expiración de manage no
   se describen en README/CONTRACT/ARCHITECTURE con ese detalle; viven
   en los REVIEW de cierre. No contradicen, pero no son la fuente.
3. Ningún doc principal afirma repo, commit, URL viva, deploy,
   integración conectada, foto publicada ni cumplimiento normativo.
   Eso está consistente.

## Estado auditado por tema

### Agenda: externalBusy fail-closed, truncado y espejo propio

- En código: `external_busy_slots` bloquea por empalme real y es
  **fail-closed** en `syncBusySlots`, en `getAvailability` (solo tolera
  «no such table» sin migrar), en la lectura admin de agenda (sin catch
  que devuelva vacío: el error propaga como 500 saneado) y en el
  `checkBlocked` admin (sin `.catch(() => null)`; intervalo externo
  ilegible bloquea). La lectura admin devuelve `externalBusySlots` del
  rango con `LIMIT 501` recortado a 500 y **truncado propio**
  (`externalBusyTruncated`/`externalBusySlotsTruncated`, además de
  `appointmentsTruncated`/`blockedSlotsTruncated` y el `truncated`
  general). Al reagendar, público/manage y admin **restan el intervalo
  del espejo propio** solo si la cita tiene `google_event_id` y es de la
  misma doctora; sin él, el ocupado se trata como ajeno (fail-closed).
  Residuos honestos en `docs/REVIEW-AGENDA.md` (sin `from`+`to` el busy
  va vacío; el banner de truncado de la UI dice «más de 500 citas»
  aunque el recorte sea del busy/bloqueos).
- Docs: README/CONTRACT/ARCHITECTURE describen `external_busy_slots`
  como espejo que bloquea, pero **no** el fail-closed/truncado/resta del
  espejo propio con ese detalle (omisión menor, sin contradicción). La
  fuente de ese cierre hoy es `docs/REVIEW-AGENDA.md`.

### Manage: token solo como hash, expiración derivada

- En código: token de 32 bytes CSPRNG, en DB solo su **hash SHA-256**
  (`manage_token_hash` UNIQUE, lookup por hash, el hash no sale por
  HTTP), **expiración derivada** fin de la cita + 7 días verificada en
  ver/cancelar/reagendar (vencido = 410 `manage_expired`), logs y
  payloads sin PII ni token, `Cache-Control: no-store` en toda la API.
  Huecos que siguen (sin rotación/revocación, GET sin rate-limit ni
  `Referrer-Policy`, token bearer en URL) en `docs/REVIEW-MANAGE.md`.
- Docs: README/CONTRACT no describen hash/expiración de manage con ese
  detalle (omisión menor); la fuente hoy es `docs/REVIEW-MANAGE.md`.

### DeepSeek: cuenta con saldo, sin clave cargada, prueba/apagado

- Estado real (corrección 2026-12-07): cuenta abierta a nombre de
  Pandito (dueño del SaaS) **ya con saldo**; **sin `DEEPSEEK_API_KEY`
  cargada** en la plataforma, adaptador en **modo prueba/apagado**, IA
  apagada, cero llamadas; la clave se cargará solo por flujo seguro,
  nunca por chat ni en el repo.
- Sincronizado en esta pasada: ya no queda ninguna frase «sin saldo
  confirmado» en README, CONTRACT ni `docs/*.md`, y la UI
  (`src/admin/views/System.tsx`) también dice cuenta con saldo sin clave
  cargada. Tener cuenta/saldo no significa adaptador conectado.

### Resend: cuenta sin clave ni dominio; `reply_to` no usado

- Estado real: cuenta abierta a nombre de Pandito, **sin
  `RESEND_API_KEY` cargada, sin dominio verificado y sin
  `RESEND_FROM_EMAIL`** en `wrangler.jsonc`; modo prueba, cero envíos
  reales, clave solo por flujo seguro. El correo de contacto
  `ginecologiaintegralgto@gmail.com` no es remitente ni `reply_to`.
- **`reply_to` retirado/no usado, ya no «en auditoría»:** ningún correo
  lleva `reply_to` (`worker/integrations/notifications.ts` no pasa
  `replyTo` ni en el job primario ni en el fallback) y el cliente
  rechaza fail-closed cualquier `replyTo` hasta autorización explícita
  de Pandito (`worker/integrations/resend.ts`). Sincronizado así en
  README, CONTRACT, PHASES e INTEGRATIONS-SETUP (su sección Resend ya
  lo dice); la decisión futura de autorizar un buzón con dominio propio
  sigue pendiente de Pandito, pero hoy no se usa y no se afirma activo.

### Solo Messenger; Google `primary` no conectado

- Mensajería automatizada: **solo Facebook Messenger + correo Resend**
  (en prueba); sin WhatsApp Cloud API, webhook ni robot. El `wa.me`
  visible es contacto manual y un teléfono jamás se usa como PSID.
  Messenger tampoco está conectado (falta app de Meta, tokens y App
  Review).
- Google Calendar: **espejo opcional desconectado**, la plataforma/D1
  es la fuente de verdad; la agenda real solo se verificó en solo
  lectura el 2026-12-07, sin importar eventos, así que la
  disponibilidad demo es ejemplo, no real. Límite v1: freeBusy/copias
  solo sobre el calendario **`primary` fijo** de la cuenta que conecte,
  sin selector; verificar en vivo cuál es el `primary` antes de ofrecer
  disponibilidad real. Sincronizado en README/CONTRACT.

### Foto tombstone y `noindex`: en código, sin publicar

- Foto: real recibida el 2026-12-07, **4 variantes ligeras sin EXIF** en
  `public/images/`, **no publicada ni desplegada**, original pesado
  fuera del repo, R2 solo futuro. **Tombstone:** `doctorPhotoUrl`
  `''`/`null` explícito (o alias heredado `doctor_photo_url`) = foto
  quitada → iniciales, sin resucitar `doctors[].photoUrl` ni fallback
  demo; el parche de seed solo completa la clave **ausente** y respeta
  el tombstone y una foto propia del admin.
- `noindex`: `index.html:14`
  `<meta name="robots" content="noindex,nofollow" />` y
  `public/offline.html:8` (`noindex,nofollow`), a retirar solo en
  producción tras validar datos y disponibilidad reales. El `dist/`
  presente no es evidencia de cierre (debe reconstruirse en la puerta
  final) y **sin deploy no hay respuesta pública que verificar**;
  «en código, pendiente de puerta final» es el máximo afirmable hoy.
- **Desactualizados en el estatus:** `docs/ARCHITECTURE.md` (tombstone y
  `noindex` «en corrección / cierres todavía NO activos») y
  `docs/RESEARCH.md` («en corrección/verificación») frente a
  README/CONTRACT/PHASES, que ya los dan en código. La semántica
  descrita coincide; lo que difiere es el estatus.

### Mark-read y validaciones de settings: en código, docs casi al día

- Mark-read en código: abrir el hilo limpia el `unread_count` observado
  en servidor y `POST /conversations/:id/mark-read` es el gesto
  explícito equivalente, tenant-scoped, resta solo lo observado; la UI
  lo consume al abrir/seleccionar. Validaciones de settings en código:
  `GET|PUT /settings/:key` `adminOnly`, solo `site|faq|privacy`, tope
  64 KB; al guardar `site` se valida en servidor contacto, foto
  (incl. alias) y enlaces `messengerUrl`/`mapUrl` y alias
  (`invalid_messenger_url`/`invalid_map_url`: https canónico con host,
  sin credenciales), con recorte antes de guardar.
- Docs: DATABASE y DEPLOY ya los describen con ruta y códigos. Queda
  hueco menor: CONTRACT/PHASES no nombran
  `invalid_messenger_url`/`invalid_map_url`, y PHASES aún enmarca los
  frentes de cierre como «reportados» (pendientes de la puerta final
  sí; «solo reportados» ya se quedó corto frente al código).

### Smoke: histórico 14/14, puerta de 15 pendiente

- Script actual de **15 pasos** (3 de preparación + 12 de API;
  `--base-url` = 12). El **14/14 es histórico** (corrida local del
  2026-12-07, script anterior al endurecimiento). La puerta de cierre
  —`SMOKE OK: 15/15 pasos ok` con exit `0` sobre el árbol congelado—
  **sigue pendiente**; ni el 14/14 ni un 12/12 con `--base-url` la
  sustituyen. Esta auditoría no corrió el smoke.
- Sincronizado, incluida la corrección de `docs/DEPLOY-API.md` (ya dice
  14/14 histórico + puerta 15 pendiente; el «15/15 puerta superada» de
  la pasada anterior ya no está).

### Manifiesto GitHub: sin cifra vigente, a recontar al congelar

- Cifra histórica de esa pasada (no final; a recontar en el árbol congelado): **137 archivos = 129 UTF-8 + 8 binarios**
  (4 PNG de iconos en `public/icons/` + 4 variantes de la foto en
  `public/images/`), citada así en README, CONTRACT,
  GITHUB-CLOUDFLARE y PHASES, siempre **a recontar y regenerar el
  manifiesto al congelar / al momento del push**, no reutilizar el 137
  como cifra eterna: el conteo caduca si el árbol cambia (y está
  cambiando en paralelo).
- **Desactualizados:** `docs/ARCHITECTURE.md` y `docs/RESEARCH.md`
  siguen citando **135 = 127 + 8**.
- Los 8 binarios no entran en el snapshot UTF-8 del conector y su vía
  sigue **pendiente de decisión** de Pandito (omitirlos exige su
  acuerdo explícito, nunca en silencio). Antes del primer push sigue el
  bloqueo de auditar PNG y datos de negocio embebidos
  (nombre/dirección/correo de la clínica en `src/`, `index.html`, seed
  y docs) y confirmar que pueden vivir en el repo privado o se
  redactan; excepción ya autorizada: el teléfono 956 509 1964 como
  contacto visible. Nunca secretos, exportaciones D1, datos
  personales, respaldos operativos ni el original pesado de la foto.

### Sin repo, sin deploy, sin URL

- Verificado en esta pasada: la carpeta **no es repo git local** (sin
  `.git`), `wrangler.jsonc` sigue con
  `database_id: REPLACE_AFTER_CREATE` y sin `APP_BASE_URL`, y ningún
  doc principal afirma repo creado, commit remoto, Worker/D1/R2
  creados, URL viva ni foto publicada. La URL
  `https://pandito-medical-ai.pandito-mx.workers.dev` aparece solo como
  **futura esperada**, no compartirla como enlace vivo.

## Otros estados que se mantienen (sin hallazgos nuevos)

- Datos reales y precio: Ginecología Integral, GTO; Dra. Blanca
  Carranza; chequeo ginecológico completo **$1,200 MXN permanente, sin
  fecha de término, editable en el panel**, con consulta,
  Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión
  de mamas, detección de cáncer cérvico uterino y detección de cáncer
  ovárico; Plaza de la Paz núm. 20, consultorio 14, segundo piso, Col.
  Centro, Guanajuato, Gto.; lunes a viernes, inicios 16:40, 17:20,
  18:00, 18:40, 19:20 y 20:00, 40 minutos, 6 lugares al día, última
  termina 20:40. Teléfono **956 509 1964** autorizado como contacto
  visible (`tel:`/`wa.me` humano); correo de contacto
  `ginecologiaintegralgto@gmail.com`; cédula profesional sigue
  pendiente y ningún doc inventa cédula, formas de pago ni
  preparación/resultados.
- MFA no expuesto: existe librería TOTP y columnas
  `users.mfa_secret`/`mfa_enabled`, sin endpoints/UI de enrolamiento ni
  paso MFA en login; fail-closed (403 `mfa_not_available`). No activar
  `mfa_enabled` ni prometer MFA hasta completar el flujo.
- Sin Calendly/ManyChat/GoHighLevel/Make/Zapier/n8n como piezas del
  sistema, sin expedientes clínicos ni diagnósticos, DeepSeek sin
  datos sensibles, y ningún doc afirma cumplimiento normativo
  (LFPDPPP ni normas de salud).

## Docs desactualizados exactos (marcados, sin tocar)

1. **`docs/ARCHITECTURE.md`** — manifiesto **135** (histórico; tampoco 137 es cifra final, a
   recontar); tombstone y `noindex` como «en corrección / cierres
   todavía NO activos» cuando ya están en código (pendientes solo de la
   puerta final); sin el detalle de agenda fail-closed/truncado/espejo
   propio ni de manage hash/expiración.
2. **`docs/RESEARCH.md`** — manifiesto **135** y foto/`noindex` «en
   corrección/verificación», mismo matiz que ARCHITECTURE.
3. **`CONTRACT.md` / `docs/PHASES.md`** — hueco menor: no nombran
   `invalid_messenger_url`/`invalid_map_url` de settings; PHASES aún
   enmarca los frentes de cierre como «reportados». README/CONTRACT
   tampoco describen con detalle agenda fail-closed/truncado/espejo
   propio ni manage hash/expiración (viven en los REVIEW de cierre).
4. **Revisiones históricas superadas** (`docs/REVIEW-1.md` a
   `REVIEW-8.md`, `REVIEW-BUNDLE/DEEPSEEK/FINANCE/GOOGLE/HYGIENE/
   NOTIFICATIONS/REDACTION/SUITE/TENANT/FINAL-CHECKS.md`): válidas como
   foto de su momento; no citarlas como estado vigente. El estado de
   cierre vigente de agenda/manage/docs es el de
   `REVIEW-AGENDA.md`, `REVIEW-MANAGE.md` y este archivo.

Ya corregidos desde la pasada anterior (no repetir como desactualizados):
smoke 15/15 en DEPLOY-API, frases de saldo DeepSeek en
README/CONTRACT/ARCHITECTURE/INTEGRATIONS-SETUP/PHASES/RESEARCH/
SECURITY-PRIVACY y en la UI, manifiesto 137 [histórico, no vigente] en
README/CONTRACT/GITHUB-CLOUDFLARE/PHASES, `reply_to` retirado/no usado
en README/CONTRACT/PHASES/INTEGRATIONS-SETUP, y mark-read/settings en
DATABASE/DEPLOY.

## Huecos que quedan abiertos (sin inventar cierre)

- Puerta final sobre árbol congelado: `npm test` +
  `npm run typecheck` + `npm run build` + `npm run smoke`
  (`SMOKE OK: 15/15`, exit 0) en una sola pasada registrada, con rebuild
  de `dist/` y verificación de `noindex` y de las 4 variantes de foto
  en ese `dist/`. Nada de eso se corrió en esta auditoría documental.
- Recontar el manifiesto al congelar (sin cifra final previa), decidir la vía de los
  8 binarios y confirmar los datos de negocio en el repo privado,
  antes de crear/subir el repo.
- Cargar `DEEPSEEK_API_KEY` (cuenta ya con saldo) y `RESEND_API_KEY` +
  dominio verificado solo por flujo seguro, con autorización; hasta
  entonces ambos adaptadores en prueba/apagados y cero salidas en demo.
  `reply_to` sigue retirado/no usado hasta autorización explícita.
- Unificar ARCHITECTURE/RESEARCH al estado de cierre (manifiesto a
  recontar sin cifra previa vigente, tombstone y
  `noindex` en código pendientes de puerta final) y, si se quiere,
  subir el detalle de agenda/manage de los REVIEW a
  README/CONTRACT/ARCHITECTURE.
