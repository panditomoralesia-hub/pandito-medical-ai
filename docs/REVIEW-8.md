# REVIEW-8 — QA final (reemplazo Agente 8)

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
smoke u otra) queda como **histórica, no vigente**. Los puntos «en código»
de esta sincronización describen el árbol local revisado, **no**
verificación en vivo ni puerta final pasada: sin repo, sin despliegue y
sin URL, con el smoke **15/15 pendiente** y la foto **sin publicar**.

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
- **Sin repo, sin despliegue y sin URL.**
- **Resend sin clave ni dominio** (modo prueba, sin envío
  real); **`reply_to` retirado** y no usado.
- **DeepSeek con saldo, sin clave** cargada e **IA apagada** por defecto;
  tener saldo no es estar conectado.
- **Foto sin publicar** (sin despliegue) y **consentimiento por
  registrar** antes de publicarla.
- **Chequeo $1,200 MXN permanente**, sin fecha de término ni escasez.

Fecha de la foto revisada: **2026-12-07 14:40–14:41 CST**
(`America/Mexico_City`). Alcance: solo se escribió este archivo; no se editó
código ni docs de otros agentes, no se subió nada a GitHub y no se desplegó.

> **Aviso de concurrencia:** durante esta revisión otros agentes seguían
> aterrizando archivos (`worker/integrations/deepseek.ts`,
> `worker/routes/webhooks.ts` y `worker/integrations/cron.ts` aparecieron
> entre la primera y la segunda corrida). Todo lo de abajo es la foto de las
> 14:41 CST; el coordinador debe **re-correr las mismas comprobaciones sobre
> el commit congelado** antes de GitHub/deploy.

## Sincronización de cierre (2026-12-07)

> Esta sección manda donde contradiga a la foto de las 14:41 CST, que queda
> como registro histórico. El **NO-GO para GitHub/deploy se mantiene**, pero
> por la puerta final pendiente, no por los bloqueantes originales ya
> cerrados en código.

**Cerrados en código / decisión tomada:**

- [x] **Bloqueantes originales:** la palabra que rompía
  `qa-api-contract` ya no está en `worker/routes/webhooks.ts`,
  `src/admin/AdminApp.tsx` ya existe y `tests/integrations.test.ts` ya
  aterrizó; `CONTRACT.md` ya no trae datos de la página descartada (ver
  `docs/REVIEW-FINAL-CHECKS.md`). Esto cierra la causa, no la puerta: la
  suite completa aún debe correrse sobre el árbol congelado.
- [x] **DeepSeek saldo sin clave:** cuenta con **saldo, sin
  `DEEPSEEK_API_KEY` cargada**, apagado en demo (cero fetch); no está
  conectado.
- [x] **Resend / `reply_to` no usado:** cuenta abierta **sin clave ni
  dominio verificado**, modo prueba, cero envío productivo; `reply_to`
  **no se usa** y no se afirma en auditoría.
- [x] **Messenger solo:** única automatización de mensajería (+ correo
  Resend en prueba); sin WhatsApp funcional. El teléfono 956 509 1964 es
  contacto humano visible autorizado, no un canal automatizado.
- [x] **Google `primary`:** plataforma/D1 fuente de verdad; espejo Google
  v1 solo sobre calendario `primary`, **no conectado**, cero salidas a
  Google en demo.
- [x] **Foto tombstone / `noindex`:** 4 variantes locales, «Quitar foto» y
  seed tombstone (re-seed no resucita una foto quitada; `''`/`null` =
  iniciales); `index.html` con `noindex,nofollow` en código, a retirar
  solo en producción validada. Foto no publicada y `noindex` no
  verificado en vivo: sin deploy/URL.

**Pendientes:**

- [ ] **Smoke15:** puerta pendiente/congelada; el 14/14 es histórico y un
  `--base-url` 12/12 no la sustituye. Falta `SMOKE OK: 15/15` con exit 0
  en modo completo sobre el árbol congelado (`docs/SMOKE.md`).
- [ ] **Puerta final completa:** `npm test` + typecheck + `npm run build`
  + smoke 15/15 en una sola pasada registrada, re-corriendo los greps de
  las secciones 2–3 y verificando foto/tombstone y `noindex` en el build.
  Los frentes verdes por separado no la sustituyen.
- [ ] **Sin repo, sin deploy y sin URL:** la carpeta no es repo Git, no consta repo
  remoto, despliegue ni URL pública (`database_id` sigue
  `REPLACE_AFTER_CREATE`). Manifiesto de referencia **137 archivos [histórico, no vigente] =
  129 UTF-8 + 8 binarios** (4 PNG de iconos + 4 de foto optimizada),
  **a recontar sobre el árbol congelado antes de cualquier push**; el
  reconteo de esta pasada (excluyendo `node_modules/`, `dist/` y
  `.wrangler/`) dio **138 [histórico, no vigente] = 130 UTF-8 + 8 binarios**, así que la cifra
  ya se movió (sustituye al inventario 135 = 127 + 8 de la sincronización
  anterior) y manda el reconteo final, no el 137. Los 8 binarios no
  entran en el snapshot UTF-8 del conector: decisión de Pandito
  pendiente, nunca omitirlos en silencio (ver
  `docs/REVIEW-FINAL-CHECKS.md` §8). **NO-GO** para GitHub/deploy hasta
  pasar la puerta final completa sobre el árbol congelado.
- [ ] **Conexiones reales:** Meta/App Review, Resend con dominio, clave
  DeepSeek y OAuth Google (`primary`) siguen sin conectar; nada de eso se
  afirma hecho.
- [x] **Re-auditoría de cierre (2026-12-07):** los pendientes que dejó la
  sincronización anterior se re-auditaron uno por uno contra el código
  actual, sin tocar código ni afirmar verificación en vivo:
  - `docs/REVIEW-5.md` A2/A4/A5/A7/M1–M6: cerrados en código A4 y A5;
    parciales A2 (mezcla multi-clínica/doctora), A7 (cédula por confirmar,
    «Agendar» genérico), M1 (`ink/60` ≈4.13:1 y afines), M2 (cierre sin
    confirmar descarta la reserva/enlace), M3 (iconos sin `aria-hidden`
    sistemático, nav <44px), M4 (preselección, `NormService` sin
    clinic/doctor, 409 por texto, consentimiento sin aviso), M5
    (expiración/datos no mostrados, banner DEMO hardcodeado) y M6 (canal
    3 columnas, banner no sticky).
  - `docs/REVIEW-7.md` hallazgos 7–23: cerrados en código 7, 14, 16, 17,
    18; parciales 9, 10, 12, 13, 15, 19, 20, 21, 22, 23; **pendientes 8**
    (webhook síncrono sin rate-limit por PSID: no cargar clave DeepSeek
    ni token Meta sin `waitUntil` + token-bucket) **y 11**
    (consentimiento/confirmaciones afirmados por el modelo, sin acción
    pendiente en dos pasos ni idempotencia de reserva IA: no encender la
    IA con pacientes reales sin eso).
  - Estado que manda, sin cambios: demo sin pacientes reales, chequeo
    $1,200 permanente 40 min lun–vie primera 16:40/última 20:00, teléfono
    956 509 1964 solo contacto, correo de contacto nunca remitente ni
    `reply_to`, automatización solo Messenger, DeepSeek con saldo sin
    clave (IA apagada), Resend sin clave/dominio, Google espejo opcional
    `primary` no conectado, foto tombstone, `noindex` demo, smoke 15/15
    pendiente y sin repo/deploy/URL (verificado en esta pasada: no hay
    `.git` en la carpeta y `wrangler.jsonc:45` sigue
    `database_id: "REPLACE_AFTER_CREATE"` con `APP_ENV=demo`/
    `DEMO_MODE=true`). El **NO-GO se mantiene** hasta la puerta final
    completa sobre el árbol congelado.

## Veredicto

**NO-GO para GitHub/deploy en esta foto.** Quedan bloqueantes P0 (sección 5):
1 prueba QA en rojo, `src/admin/AdminApp.tsx` todavía ausente, y la suite
completa / typecheck / build / smoke local aún sin correr sobre el árbol
final. (`tests/integrations.test.ts` aterrizó a las 14:41:50 CST, ya cerrada
esta foto; no se corrió en esta revisión.) Lo demás revisado está limpio: sin datos
descartados fuera de `CONTRACT.md`, sin WhatsApp funcional, y README/PHASES
no afirman integraciones conectadas ni cumplimiento normativo.

## 1. Pruebas QA — `npx vitest run tests/qa-*.test.ts`

### Primera corrida (14:40 CST): `webhooks.ts` aún faltaba

- Archivos: 3 pasaron, 1 falló (de 4). Pruebas: **22 pasaron, 3 fallaron
  (de 25)**. Salida con código 1.
- Las 3 fallas fueron todas en `tests/qa-api-contract.test.ts` y todas por la
  misma causa: **`worker/routes/webhooks.ts` no existía** (solo había
  `admin.ts`, `auth.ts`, `public.ts`), pese a que `worker/index.ts:5` ya lo
  importaba (`webhooksRouter`) y lo montaba en `/api/webhooks`
  (`worker/index.ts:13`). En ese momento también faltaba
  `worker/integrations/cron.ts`, importado en `worker/index.ts:6`.
- Pasaron completos: `qa-secrets` (3/3), `qa-forbidden` (7/7),
  `qa-schema` (7/7) y el resto de `qa-api-contract` (5/8 en esa corrida).

### Segunda corrida (14:41 CST): `webhooks.ts` y `cron.ts` ya aterrizaron

- Archivos: 3 pasaron, 1 falló (de 4). Pruebas: **24 pasaron, 1 falló
  (de 25)**. Salida con código 1.
- `worker/routes/webhooks.ts` ya existe y declara lo del contrato:
  `GET /messenger` (verificación `hub.challenge`, línea 45) y
  `POST /messenger` (eventos, línea 339). `worker/integrations/cron.ts`
  también ya existe.
- La única falla restante es de forma, no de función:
  `tests/qa-api-contract.test.ts:67` exige que `webhooks.ts` no contenga la
  palabra «whatsapp» en ninguna forma (`expect(/whatsapp/i.test(webhooks))`),
  y el comentario de cabecera `worker/routes/webhooks.ts:2` dice
  «único canal de mensajería; SIN WhatsApp». Es un comentario de exclusión,
  no una ruta ni un cliente de WhatsApp (ver sección 3).
- Corrección recomendada (dueño: agente 7 / coordinador): quitar esa palabra
  del comentario de `webhooks.ts:2` y dejar la prueba estricta como está; no
  relajar la prueba. Después re-correr y exigir **25/25**.

No se corrieron en esta revisión la suite completa (`npm test`), el
typecheck ni el build; quedan como puerta obligatoria del coordinador
(sección 5), porque además el árbol seguía cambiando.

## 2. Grep de datos descartados

Patrones buscados (tal como los entregó el coordinador; son datos de OTRA
página, **descartados, no usar**): el teléfono, el correo, el username y el
page_id de esa otra página. Los valores literales se redactaron de este
documento y no se reproducen aquí; la búsqueda se hizo con los valores
originales entregados por el coordinador.

Comando (excluye `node_modules`, `CONTRACT.md`, `docs/REVIEW-*.md` y
`package-lock.json`; los marcadores entre `< >` son la redacción de los
valores literales, no el patrón tal como se ejecutó):

```bash
grep -RInE --exclude-dir=node_modules --exclude='CONTRACT.md' \
  --exclude='REVIEW-*.md' --exclude='package-lock.json' \
  '<teléfono-descartado>|<correo-descartado>|<username-descartado>|<page_id-descartado>' .
```

Resultado: **0 coincidencias** (grep salió con código 1). Chequeos extra,
también en 0:

- Variantes del teléfono descartado (con separador espacio, punto o guion,
  y sin separador; valores redactados) fuera de las exclusiones.
- `package-lock.json` por separado.
- Los `docs/REVIEW-*.md` preexistentes (1, 2 y 5). Este REVIEW-8 listaba
  originalmente los patrones literales como registro de auditoría; por eso
  la categoría `docs/REVIEW-*.md` estaba excluida del grep original. Esos
  valores ya se redactaron de este documento, sin reproducirlos.

Único lugar donde siguen apareciendo: **`CONTRACT.md`**, en dos sitios:

- `CONTRACT.md:68`, sección «PRIMER CONSULTORIO (datos públicos verificados
  en Facebook)», que incluso dice «Usar en tenant demo/settings». Esa sección
  quedó **reemplazada** por la corrección siguiente, pero el texto viejo
  sigue ahí tal cual.
- `CONTRACT.md:71`, sección «CORRECCIÓN PRIMER CONSULTORIO (reemplaza la
  anterior)», que ordena descartarlos explícitamente.

Es decir: fuera del historial de corrección de `CONTRACT.md` no queda ni un
dato descartado en código, migraciones, seed, docs ni tests. Pero ojo para
GitHub: si el repo va a ser público o compartido, `CONTRACT.md:68` (y las
contraseñas demo que el mismo archivo documenta) deberían redactarse antes
del primer push; si el repo es privado e interno, puede quedarse como
historial, con la corrección de la línea 71 mandando.

El primer consultorio correcto sí está bien reflejado en README/PHASES:
Ginecología Integral Gto, page_id `1121622451045438`, sin teléfono/correo/
dirección/horarios/username publicados, y todo lo demás pendiente de
confirmar (`README.md:127-135`, `docs/PHASES.md:45-51`).

## 3. Grep de WhatsApp funcional

Resultado: **sin WhatsApp funcional en ninguna parte.** Lo único que existe
son menciones de exclusión («sin WhatsApp») en comentarios y docs, y las
aserciones de los tests que lo prohíben.

- `src/`, `public/` e `index.html`: **0 coincidencias** de
  `whatsapp|wa.me|api.whatsapp|WHATSAPP_`. No hay UI, botón ni enlace.
- `worker/` y `migrations/`: 9 coincidencias, **todas comentarios de
  exclusión**: `worker/booking/appointments.ts:26`,
  `worker/routes/admin.ts:4`, `worker/routes/public.ts:13`,
  `worker/routes/webhooks.ts:2`, `migrations/0001_init.sql:22,279,415`,
  `migrations/seed-demo.sql:19,173`.
- Funcional estricto en `src/ worker/ migrations/ public/ index.html
  wrangler.jsonc`: **0 coincidencias** de `'whatsapp'` como valor literal,
  `wa.me`, `api.whatsapp`, variables `WHATSAPP_*` o `whatsapp.com`. No hay
  cliente, plantillas, webhook ni canal: los canales de aviso son solo
  `email | messenger | both`, como manda el contrato.
- En docs (`README.md:7`, `docs/PHASES.md:31`, ARCHITECTURE, DATABASE,
  DEPLOY, INTEGRATIONS-SETUP, RESEARCH) WhatsApp aparece solo como «fuera de
  alcance / sin WhatsApp», nunca como función disponible.

Único conflicto: el comentario de `worker/routes/webhooks.ts:2` contra la
prueba estricta de `qa-api-contract` (sección 1). No es WhatsApp funcional,
pero deja la suite QA en rojo hasta que se quite la palabra.

## 4. README.md y docs/PHASES.md: integraciones y cumplimiento

Revisados completos en esta foto (`README.md` md5
`1b878c1e7b5e48af4a792ad88b00a9e8`; `docs/PHASES.md` md5
`b4a5a53f50a99216eb73e0c99fac54a2`).

### No afirman integraciones conectadas ✔

- `README.md:6-9`: mensajería «solo Facebook Messenger + correo (Resend)»;
  WhatsApp fuera de alcance; Google Calendar «únicamente como espejo
  opcional… desactivado sin credenciales».
- `README.md:11-13`: «Estado: DEMO… sin pacientes reales, sin expedientes
  clínicos ni diagnósticos. No usar con datos reales hasta completar la
  lista de `docs/SECURITY-PRIVACY.md`».
- `README.md:27-30`: «Integraciones como adaptadores… Sin credenciales, cada
  adaptador reporta "no configurado"». `README.md:56`: «Sin .dev.vars la demo
  funciona; las integraciones quedan desactivadas».
- `docs/PHASES.md:3-6`: leyenda honesta (Hecho = probado en demo; Adaptador =
  falta credencial y validación real; Falta = no construido) y «Nada de esto
  está validado con pacientes reales ni en producción».
- `docs/PHASES.md:16-17,26-30`: Resend, Turnstile, webhook Messenger,
  DeepSeek y Google espejo figuran como **Adaptador**, con lo que falta en
  cada caso (dominio verificado + `RESEND_API_KEY`, widget/claves reales,
  app Meta + tokens + App Review, `DEEPSEEK_API_KEY`, desactivado sin
  credenciales). WhatsApp: «Fuera de alcance» (línea 31).

### No afirman cumplimiento normativo ✔

- Grep de afirmaciones (`cumple con`, `cumplimiento normativo/legal`,
  `conforme a`, `certificado`, `NOM-0`, `LFPDPPP`, `COFEPRIS`, `HIPAA`,
  `GDPR`, `listo para producción`, `integración conectada`, etc.) en ambos
  archivos: **0 coincidencias**.
- El aviso de privacidad se describe como **plantilla** (`README.md:18,123`),
  no como aviso válido vigente.
- `docs/PHASES.md:43`: expedientes clínicos fuera de alcance, «no se
  construye sin revisión legal/clínica». `docs/PHASES.md:53-57`: bloqueantes
  antes de producción con datos reales — revisión legal y de seguridad,
  aviso de privacidad válido, credenciales reales, App Review de Meta,
  dominio/correo verificados, respaldos probados, usuarios demo eliminados.

### Inconsistencias con el árbol actual (a corregir por el coordinador)

No son afirmaciones de integración conectada ni de cumplimiento, pero sí de
existencia/estado que hoy no cuadran con la foto de las 14:41:

1. **`src/admin/AdminApp.tsx` no existe** y `src/App.tsx:1` lo importa
   (`./admin/AdminApp`). Es el único import relativo roto que queda en
   `worker/ + src/ + tests/` (verificado por script). Mientras no aterrice,
   el front no compila y no se puede sostener `README.md:30,56,72-73`
   («la plataforma sigue funcionando», «la demo funciona», health OK, panel
   en `/admin`) ni `docs/PHASES.md:14` (panel «Hecho (demo)»). En `src/admin/`
   solo hay `admin.css`, `ui.tsx` y `views/` (Agenda, Dashboard, Finance,
   Hours, Patients, Services), sin el `AdminApp` que las monte.
2. **`tests/integrations.test.ts` no existía en la foto de las 14:41**,
   aunque `README.md:111` lo lista en la estructura, `README.md:90` describe
   `npm test` como «reservas, auth, integraciones y QA», y `CONTRACT.md:54`
   se lo asigna al agente 7. Aterrizó a las 14:41:50 CST, después de las
   corridas de esta revisión, así que **no está probado aquí**: el
   coordinador debe correrlo dentro de la suite completa (punto 3 de la
   sección 5).
3. Estructura desactualizada en `README.md:104-112`: `worker/integrations/`
   ya incluye también `cron.ts`, `notifications.ts`, `guardrails.ts`,
   `templates.ts` y `types.ts` (no listados), y `migrations/` ya tiene
   `0002_fixes.sql` además de `0001_init.sql` y `seed-demo.sql` (la línea 110
   no lo menciona). `README.md:108` (`webhooks.ts`, solo Messenger) ya es
   correcto desde que el archivo aterrizó.
4. `docs/PHASES.md:18` marca el cron de recordatorios «Hecho (demo)».
   `worker/integrations/cron.ts` ya existe, pero no se probó en esta
   revisión (su test aterrizó después de la foto y no se corrió la suite
   completa): dejarlo como provisional hasta pasar las puertas de la
   sección 5. Igual `docs/PHASES.md:26` (webhook «Adaptador»): ya es exacto
   en cuanto a archivo, pero la suite QA sigue en rojo por el comentario de
   la sección 1.
5. Credenciales demo publicadas en `README.md:75-83` (admin y superadmin,
   con contraseña). Es intencional y está etiquetado «solo demo, cambiar
   antes de cualquier uso real», y PHASES lo repite (`docs/PHASES.md:20,57`),
   pero es un riesgo si ese seed llega a un entorno accesible: ver P0 de
   deploy.

## 5. Acciones para el coordinador antes de GitHub / deploy

### P0 — bloqueantes (sin esto no hay push ni deploy)

1. **Suite QA en verde:** quitar la palabra «WhatsApp» del comentario
   `worker/routes/webhooks.ts:2` (o decidir explícitamente lo contrario) y
   re-correr `npx vitest run tests/qa-*.test.ts` hasta **25/25**.
2. **Cerrar los archivos que faltan:** que aterrice `src/admin/AdminApp.tsx`
   (agente 6), o reducir el alcance
   por escrito en `CONTRACT.md`/README. Verificar que no quede ningún import
   relativo roto en `worker/ + src/ + tests/` (hoy solo
   `src/App.tsx:1 -> ./admin/AdminApp`).
3. **Puertas completas sobre el árbol congelado** (nada de esto se corrió en
   esta revisión): `npm test` completo, `npm run typecheck`, `npm run build`,
   y smoke local con D1 fresca: `npm run db:migrate:local`,
   `npm run db:seed:local`, `npx wrangler dev --local --port 8787`, y probar
   `GET /api/health`, sitio público demo, reserva, enlace de gestión y login
   + panel `/admin`. Re-correr también los greps de las secciones 2 y 3.
4. **Higiene Git:** hoy el proyecto **no es un repositorio Git**. Antes del
   primer push: confirmar con Pandito si el repo será privado; añadir
   `*.tsbuildinfo` a `.gitignore` (hoy existen `tsconfig.app.tsbuildinfo` y
   `tsconfig.worker.tsbuildinfo` y se colarían; `node_modules`, `dist`,
   `.wrangler`, `.dev.vars` y `.env*` ya están ignorados); revisar
   `git status` para que no entre ningún secreto, `.dev.vars` ni respaldo; y
   decidir la redacción de `CONTRACT.md:68` y de las contraseñas demo de
   `README.md:75-83` si el repo no es estrictamente privado e interno.
5. **Deploy (solo con autorización de Pandito):** `wrangler.jsonc` trae
   `database_id: "REPLACE_AFTER_CREATE"` — crear D1 y bucket R2
   `pandito-medical-ai-media` solo cuando él lo autorice, poner el ID real,
   cargar secretos con `wrangler secret put` (nunca en el repo:
   `SESSION_SECRET`, `META_PAGE_ACCESS_TOKEN`, `META_APP_SECRET`,
   `META_VERIFY_TOKEN`, `RESEND_API_KEY`, `DEEPSEEK_API_KEY`,
   `TURNSTILE_SECRET_KEY` y, solo si se activa el espejo, los de Google),
   mantener `APP_ENV=demo` / `DEMO_MODE=true`, **no** aplicar
   `seed-demo.sql` ni dejar usuarios demo en ningún entorno accesible, y no
   cargar pacientes ni datos reales.

### P1 — antes de anunciar cualquier integración o uso real

6. **Actualizar README/PHASES** con la estructura real (integraciones,
   `0002_fixes.sql`, tests existentes) y rebajar a provisional cualquier
   «Hecho (demo)» que no haya pasado las puertas del punto 3.
7. **Validar cada adaptador en sandbox** antes de decir «conectado»:
   handshake + firma + idempotencia del webhook de Messenger con la app Meta
   real (y App Review para público), dominio verificado en Resend, DeepSeek
   sin datos sensibles, claves reales de Turnstile, y Google Calendar solo
   como espejo opcional desconectado hasta que se autorice.
8. **Bloqueantes de producción con datos reales** de `docs/PHASES.md:53-57`
   y `docs/SECURITY-PRIVACY.md`: revisión legal y de seguridad, aviso de
   privacidad válido (hoy plantilla), respaldos probados, usuarios demo
   eliminados y datos reales del primer consultorio confirmados por
   Pandito/su tía. Sin expedientes ni diagnósticos.
9. **Congelar y re-verificar:** como los agentes aterrizaban archivos durante
   esta QA, repetir secciones 1–4 sobre el commit final y anotar el resultado
   junto al commit; esta foto (14:41 CST) no sustituye esa corrida.
