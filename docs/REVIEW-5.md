# REVIEW-5 — Revisión UX pública / componentes / api.ts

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

Revisor UX (reemplazo agente 5). Alcance leído: `CONTRACT.md`,
`src/public/{PublicApp,BookingFlow,ManageView,data}.tsx|ts`,
`src/components/ui.tsx`, `src/lib/api.ts`, y como referencia de contrato
`migrations/seed-demo.sql`, `migrations/0001_init.sql`,
`worker/routes/public.ts`, `worker/routes/admin.ts` (solo lectura).
No se editó código; este es el único archivo escrito.

**Premisa histórica de la revisión original (superada, no vigente):** en ese
momento la página pública era **Ginecología Integral Gto**, **sin teléfono,
correo ni Messenger públicos** (contacto **por confirmar**, no inventar), y sin
dirección ni horarios reales publicados (marcar por confirmar). Los hallazgos
originales de contacto se evaluaron contra eso; manda la sincronización de
cierre de arriba (teléfono 956 509 1964 solo contacto humano, automatización
solo por Messenger, chequeo $1,200 permanente lun–vie 16:40–20:40, sin repo,
sin despliegue, sin URL, foto sin publicar y smoke 15/15 pendiente).

## Sincronización de cierre (2026-12-07)

> Esta sección manda donde contradiga al texto original, que queda como foto
> histórica de la revisión. «Cerrado en código» no equivale a verificado en
> vivo: **sin repo, sin deploy y sin URL**, y la **puerta smoke de 15 pasos
> sigue pendiente** (14/14 histórico; falta `SMOKE OK: 15/15` sobre el árbol
> congelado, ver `docs/SMOKE.md`).

**Cerrados en código / decisión tomada:**

- [x] **Contacto (reemplaza la premisa original):** el teléfono del
  consultorio **956 509 1964** es contacto visible autorizado
  (`tel:`/`wa.me` de contacto humano); la **automatización es solo
  Messenger** (+ correo Resend en prueba), sin WhatsApp Cloud API ni canal
  de avisos por WhatsApp. A3 se evalúa hoy contra esto, no contra «sin
  teléfono público».
- [x] **Foto / tombstone:** 4 variantes locales de la Dra. Blanca Carranza,
  «Quitar foto» en el editor y **seed tombstone** (`''`/`null` explícito =
  iniciales; re-ejecutar el seed no resucita una foto quitada). La foto no
  consta publicada: sin deploy/URL y R2 es futuro.
- [x] **`noindex`:** `index.html` trae `noindex,nofollow` verificado en
  código; se retira solo en producción validada y, sin deploy, no consta
  en vivo.
- [x] **A1 precios / §6 `api.ts` (en código):** `data.ts` muestra precio si
  `priceCents > 0` salvo `false` explícito; `api.ts` ya trae
  `patients/export.csv`, `/admin/meta` y propagación `?tenantId=` de
  superadmin. `src/admin/AdminApp.tsx` ya existe (cierra el aviso de §5).
- [x] **DeepSeek:** cuenta con **saldo, sin clave cargada** y apagado en
  demo (cero fetch); el saldo no conecta la recepcionista.
- [x] **Resend:** cuenta abierta **sin clave ni dominio verificado**, modo
  prueba; **`reply_to` no usado** (el correo de contacto no es remitente ni
  `reply_to` sin autorización explícita). La pública no debe prometer
  correos reales hoy.
- [x] **Google `primary`:** la plataforma/D1 es la fuente de verdad; Google
  Calendar es espejo opcional sobre el calendario `primary`, **no
  conectado**. La disponibilidad mostrada es demo, no la agenda real.

**Pendientes:**

- [ ] **Smoke15 + puerta final:** suite/typecheck/build/smoke 15/15 en una
  sola pasada sobre el árbol congelado; verificar ahí foto/tombstone y
  `noindex` en el build. Sin eso, ningún cierre de arriba es «en vivo».
- [ ] **Repo/deploy/URL:** no existen; no afirmar página pública publicada
  ni foto publicada.
- [ ] **Manifiesto / NO-GO:** manifiesto de referencia **137 archivos [histórico, no vigente] =
  129 UTF-8 + 8 binarios** (4 PNG de iconos + 4 de foto optimizada),
  **a recontar sobre el árbol congelado antes de cualquier push**; el
  reconteo de esta pasada (excluyendo `node_modules/`, `dist/` y
  `.wrangler/`) dio **138 [histórico, no vigente] = 130 UTF-8 + 8 binarios**, así que la cifra
  ya se movió y manda el reconteo final, no el 137. Los 8 binarios no
  entran en el snapshot UTF-8 del conector: decisión de Pandito
  pendiente, nunca omitirlos en silencio. **NO-GO** para repo/deploy/URL
  hasta pasar la puerta final (suite/typecheck/build/smoke 15/15 en una
  sola pasada sobre el árbol congelado).
- [x] **Re-auditoría UX (2026-12-07, contra código actual):** A2, A4, A5,
  A7 y M1–M6 re-auditados uno por uno; ver «Re-auditoría de cierre» abajo.
  A6 sigue pendiente de conexión real: Messenger solo como canal, pero sin
  tokens ni App Review no hay recordatorios reales que prometer; el copy
  actual ya condiciona Messenger a escribir primero a la página y el
  default es correo (`BookingFlow.tsx:63,355-365`), y Resend sigue sin
  clave/dominio (correo de contacto nunca remitente ni `reply_to`).

### Re-auditoría de cierre A2/A4/A5/A7/M1–M6 (2026-12-07)

> Estado que manda: demo sin pacientes reales, chequeo $1,200 permanente
> 40 min lun–vie primera 16:40/última 20:00, teléfono 956 509 1964 solo
> contacto, automatización solo Messenger, DeepSeek con saldo sin clave
> (IA apagada), Resend sin clave/dominio, Google espejo opcional `primary`
> no conectado, foto tombstone, `noindex` demo, smoke 15/15 pendiente, sin
> repo/deploy/URL. «Cerrado en código» ≠ verificado en vivo.

| ID | Veredicto | Evidencia / hueco accionable |
|---|---|---|
| A2 Horarios | **Parcial** | Cerrado lo principal: `normalizeBusinessHours` agrupa rangos por día y devuelve 7 días, sin fila = Cerrado (`src/public/data.ts:157-179`); seed lun–vie 16:40–20:40 una fila/día, sin sáb/dom (`migrations/seed-demo.sql:172-179`), `hoursConfirmed:true` (seed:241) y tarjeta ordenada lun→dom con badge «Hoy» único y rangos unidos (`PublicApp.tsx:143,440-450`); sin confirmar muestra «Horarios por confirmar». Hueco: la ruta manda `clinicId/doctorId` por horario (`worker/routes/public.ts:417,486-492`) pero `normalizeBusinessHours` los ignora: con varias clínicas/doctoras se mezclarían. Filtrar por clínica/doctora principal antes de SaaS multi-clínica. |
| A4 Lista de espera | **Cerrado en código** | `waitlistMode` propio: «Anotarme» entra a datos sin errores previos (`BookingFlow.tsx:151,323`), el submit en modo espera envía la espera y no la cita (`:336,368-372`), con loading anti-doble-POST (`joinWaitlist` guard + `loading`), `waitlistSent` se resetea al cambiar fecha (`:306`) y `confirm()` sin slot ya no es botón muerto: error + regreso al paso 3, con pantalla paso-5-sin-slot (`:134-135,383-390`). |
| A5 Sin API | **Cerrado en código** | Con `apiDown` todos los CTA de agenda quedan `disabled` (header/hero/servicios/ubicación/CTA móvil en `PublicApp.tsx`) y `BookingFlow` muestra «Agenda no disponible por el momento» sin reserva ni espera (`BookingFlow.tsx:166-169`). El fallback ya no inventa servicios: único servicio `service-chequeo-completo` $1,200/40 min, mismo id/precio que el seed (`data.ts:315-356`, seed:147-150). |
| A7 Especialidades/formación | **Parcial** | Ya no hay fallback inventado: `specialties`/`education`/`quote` salen solo de settings (`data.ts:281-283`); seed trae 5 especialidades del chequeo (seed:221), `education:[]` y `quote:""` (seed:222-223), y la UI dice «por confirmar» / «No publicamos credenciales sin verificar» (`PublicApp.tsx:335-360`). Huecos: cédula/formación siguen por confirmar (dato, no código) y «Agendar →» de especialidades sigue genérico sin preseleccionar servicio (`PublicApp.tsx:355`). |
| M1 Contraste | **Parcial** | Cerrado lo grueso: variantes `-strong` oscurecidas hasta ≥4.5:1 contra blanco y soft (`PublicApp.tsx:44-90`), botón primary `#a55e6a→#7a5aa0` (blanco 4.76/5.53:1), eyebrow en accent-strong, placeholder `ink/70` ≈5.7:1 (`ui.tsx:91`), secundarios mayormente `ink/65` ≈4.81:1, CTA sobre degradado strong con `white/85` ≈4.66–4.89:1. Huecos medidos: textos `ink/60` ≈4.13:1 (disclaimer/notas, p. ej. `PublicApp.tsx:294,311,379`, `BookingFlow.tsx:248,330`), subtexto de slot activo `white/85` sobre fallback `#a55e6a` ≈3.93:1 cuando no hay `--site-*` (`BookingFlow.tsx:330`, ManageView), y día cerrado `ink/35` ≈2.10:1 (control deshabilitado, exento WCAG, pero la etiqueta «Sin consulta» se lee mal). Subir esos a `ink/65` / blanco pleno. |
| M2 Modal foco | **Parcial** | Cerrado: trampa de foco con reingreso, foco inicial al panel, restauración a quien abrió (o a `#contenido`), `aria-labelledby` con id, backdrop `div aria-hidden` fuera del Tab, X de 44px (`src/components/ui.tsx:143-223`). Hueco: cerrar (backdrop/Esc/X) a media reserva o en éxito sigue descartando sin confirmar, incluido el enlace manage (`PublicApp.tsx` Modal `onClose=closeBooking`, sin guarda). Confirmar cierre desde el paso 2 o no cerrar por backdrop en éxito. |
| M3 Accesibilidad controles | **Parcial** | Cerrado: stepper con `aria-label`/`aria-current` + anuncio `aria-live` (`BookingFlow.tsx:227-237`), fecha/hora como `role="group"` + `aria-pressed` (sin listbox inválido, `:304,325`), errores con `aria-invalid`/`aria-describedby` incl. consentimiento (`:341-366`), FAQ con `aria-controls`/id y `visibility:hidden` al colapsar (`PublicApp.tsx:466-472`), foco visible global 3px (`src/index.css:24-27`), targets ≥44px en botones/stepper/X/`Button sm` (`ui.tsx:17,36`). Huecos menores: iconos Lucide decorativos sin `aria-hidden` sistemático y enlaces nav de escritorio con `py-2` (<44px de alto). |
| M4 Fricciones reserva | **Parcial** | Cerrado: anti-carrera `slotsSeq` en reserva y manage (`BookingFlow.tsx:107-120`, `ManageView.tsx:126-145`), día cerrado deshabilitado y preselección al primer día con consulta (`:54-59,305`), copiar enlace con fallback visible (`:216`), Turnstile integrado (widget + gate + reintento, `:88-100`), enlace directo entra a fecha/hora. Huecos: todo sigue preseleccionado y «Agendar este servicio» entra al paso 1 (tap extra; solo el deep link salta), `NormService` sigue descartando `clinicId/doctorId/category` (`data.ts:14`) — combinación servicio/clínica incompatible daría vacío sin explicación —, el 409 sigue dependiendo de que el mensaje contenga «horario» sin botón de refresco, chips de fecha sin mes ni marca «Hoy», teléfono UI exige 10 dígitos vs servidor ≥7 (`worker/booking/appointments.ts:595`), y consentimiento sin enlace al aviso de privacidad ni versión. |
| M5 Manage token | **Parcial** | Cerrado: `canModify` alineado a estados que el servidor acepta (`ManageView.tsx:77`), disponibilidad con tenant real de la respuesta (`:141`), error de cancelación dentro del modal (`:272`), slash final normalizado (`PublicApp.tsx:96`), `tenant`/`manageTokenExpiresAt` ya tipados (`src/lib/api.ts:147,231-246`), aviso de disponibilidad demo condicionado a `availabilityDemo`. Huecos: no se muestra expiración del enlace, duración/precio, ciudad ni especialidad, sin «agregar a calendario», y banner DEMO + «No se envió ningún mensaje real» siguen hardcodeados en ManageView/éxito/espera sin condicionar a `tenant.isDemo` (correcto hoy en demo, falso en producción). |
| M6 Móvil | **Parcial** | Cerrado: inputs 16px sin zoom iOS (`ui.tsx:91`), tira de fechas con `snap-x` (`BookingFlow.tsx:304`, `ManageView.tsx:238`), CTA fijo con safe-area y `pb-28` en footer. Huecos: canal sigue en 3 columnas («Messenger» apretado a 320px, `BookingFlow.tsx:355`), el día seleccionado no se trae a la vista al volver al paso, y el banner DEMO no es sticky (al hacer scroll solo queda el badge del footer). |

## Veredicto corto (histórico de la revisión original, no vigente)

La pública está bien construida en lo visual y **no hay botones muertos ni
`href="#"`** (ver §5). Los problemas serios son de **contrato de datos**:
precios que nunca se muestran con API real, horarios duplicados/sin domingo,
contacto demo falso clicable, especialidades/formación inventadas por
fallback, y un flujo de lista de espera que termina en callejón sin salida.
Además `api.ts` cubre casi todo el admin del contrato, pero le faltan
`export.csv`, `/admin/meta` y el parámetro `tenantId` de superadmin.

---

## 1. Críticos / altos

### A1. Los precios NUNCA se muestran con el API real (`showPrice` no existe)
- `src/public/data.ts:52` — `showPrice` solo es `true` si llega
  `showPrice/show_price === true|1`.
- Pero `services` en `migrations/0001_init.sql:180-202` **no tiene columna
  `show_price`** (tiene `is_active`), `worker/routes/public.ts:218-230` no
  emite `showPrice`, y el seed no lo trae.
- Resultado: con API real no hay badge de precio en Servicios
  (`PublicApp.tsx:193`), ni en el paso 1 ni en Confirmar
  (`BookingFlow.tsx:145,224`), aunque el seed trae `price_cents`
  ($800/$650/$550/$700). Solo se ven precios en el fallback sin API
  (`data.ts:88-91`), lo que enmascara el bug en demo visual.
- **Arreglo (coordinador decide una):** (a) ruta pública emite
  `showPrice: true` cuando `price_cents > 0`; (b) migración agrega
  `show_price` + seed + ruta; o (c) `data.ts` defaultea
  `showPrice = priceCents != null && priceCents > 0` salvo `false` explícito.
- Ojo relacionado: `worker/routes/admin.ts:545,557` ya escribe columnas
  `show_price`/`active` que no existen en el esquema — va a tronar al crear/
  editar servicios si no se agrega la columna (aviso para agente 6).

### A2. Horarios: turnos partidos duplicados y domingo invisible
- El seed trae lun–vie en dos filas (09–14 y 16–19) y **sin fila de domingo**
  (`seed-demo.sql:91-102`); el esquema no tiene `is_closed`
  (`0001_init.sql:214-226`) y la ruta no emite `isClosed`
  (`public.ts:253-260`).
- `PublicApp.tsx:228-234` pinta **una fila por registro**: lunes a viernes
  aparecen dos veces, el badge «Hoy» se duplica, y domingo nunca aparece ni
  como «Cerrado» (la rama `h.closed` de `data.ts:62` es inalcanzable).
- Tampoco se filtra por clínica/doctor: si hubiera horarios de otra clínica
  o de doctor, se mezclan en la misma lista.
- **Arreglo:** agrupar por día en `normalizeSite` (rangos múltiples por día,
  días sin fila = «Cerrado»), o que la ruta entregue ya agrupado.
- **Y por la corrección vigente al momento de la revisión (histórica, ver
  sincronización de cierre):** esos horarios eran demo, no reales. Mientras
  no se confirmaran, la tarjeta debía decir «Horarios por confirmar» en vez de
  presentar el seed como horario del consultorio (el banner DEMO ayuda, pero
  la tarjeta se lee como dato real).

### A3. Contacto: hoy se publica contacto demo falso y clicable
Contra la corrección (sin tel/correo/Messenger públicos, contacto por
confirmar):
- Seed `site.phone`/`site.email` traen valores demo y `clinics.phone/email`
  también (`seed-demo.sql:52-58,122-123`). La UI los pinta como enlaces
  `tel:`/`mailto:` reales en CTA y footer (`PublicApp.tsx:273-278,305-306`):
  botones que «funcionan» pero marcan/escriben a un dato ficticio.
- `site.messengerUrl: ""` en seed → botón Messenger correctamente oculto ✔.
  Debe quedarse vacío.
- **Para apagarlo hay que vaciar en dos lugares**, porque `data.ts:78-80`
  cae de `site.*` a la clínica: `site.phone/email/address/messengerUrl = ""`
  **y** `clinics.phone/email/address = NULL/''`. Si solo se limpia `site`,
  la UI resucita el dato desde `clinics`.
- Con contacto vacío, la UI dice «Contacto directo disponible al confirmar tu
  cita en línea» (`PublicApp.tsx:279-280`), que promete algo no confirmado.
  Debe decir **«Contacto por confirmar»**. En el footer el contacto
  simplemente desaparece sin explicación (`PublicApp.tsx:302-309`).
- **Ubicación inventa destino:** «Cómo llegar» (`PublicApp.tsx:213-216`) abre
  Google Maps buscando el nombre aunque no haya dirección ni `mapUrl`
  (y `mapUrl` nunca llega, ver §4). Sin dirección confirmada: ocultar el
  botón y mostrar «Dirección por confirmar».
- Nombre: seed trae «Ginecología Integral (DEMO)» en `site.clinicName`,
  `site.name`, `tenants.name` y `clinics.name`; se muestra tal cual en
  header/hero/footer. Debe ser **«Ginecología Integral Gto»** y que el
  carácter demo lo cargue solo el banner/badge, no el nombre.
- FAQ del seed dice «escríbenos por Messenger» (`seed-demo.sql:133`): sin
  Messenger público, ajustar ese texto.

### A4. Lista de espera: callejón sin salida (flujo roto)
- En el paso 3 (Fecha y hora), si no hay horarios, «Anotarme en lista de
  espera» llama `joinWaitlist()` → `validateData()` (`BookingFlow.tsx:80-87`).
  Como los datos se capturan en el paso 4, la validación siempre falla la
  primera vez y salta al paso de datos **con errores ya pintados**.
- Al llenar datos y dar «Revisar y confirmar» se llega al paso 5 con
  `slot = null`; «Confirmar mi cita» llama `confirm()`, que regresa en
  silencio si no hay slot (`BookingFlow.tsx:68-69`): **botón aparentemente
  muerto**, sin mensaje y sin regreso a la lista de espera.
- Además el botón de espera no tiene estado loading/deshabilitado (doble
  POST posible) y `waitlistSent` no se resetea al cambiar de fecha.
- **Arreglo:** formulario de espera propio en el paso 3 (o bandera
  `waitlistMode` que tras capturar datos envíe la espera, no la cita), y
  que `confirm()` sin slot muestre error y regrese al paso 3.

### A5. Sin API, la reserva se ofrece con servicios que no existen
- Si `/api/public/site` falla, se usa `FALLBACK_SITE` con ids
  `svc-demo-1..4` (`data.ts:88-91`) que **no existen en la DB** (seed:
  `service-demo-*`). Todos los CTA «Agenda tu cita» siguen activos; al
  llegar a horarios, disponibilidad responde 404 y el usuario queda atorado
  pese al aviso de `PublicApp.tsx:94`.
- El fallback además difiere del seed (Papanicolaou $600 vs $550, prenatal
  sin precio vs $700, «Planificación familiar» vs «Ultrasonido pélvico»):
  precios/servicios distintos según responda o no el API.
- **Arreglo:** con `apiDown`, deshabilitar la reserva con copy honesto
  («Agenda no disponible por el momento») o alinear ids/precios del fallback
  con el seed.

### A6. Canal Messenger se promete sin forma de vincularlo
- Paso 4 ofrece Correo / Messenger / Ambos (`BookingFlow.tsx:195-205`) y el
  hero promete «Recordatorios por correo y Messenger», pero nunca se captura
  PSID ni se ofrece enlace de opt-in a Messenger: quien elija Messenger no
  recibirá nada por ahí. Copy honesto o flujo de vinculación (deep link
  `m.me` con ref) antes de ofrecerlo; mientras tanto, default «both» agrava
  la promesa.
- Relacionado: el correo es obligatorio en UI aunque el canal sea solo
  Messenger (`BookingFlow.tsx:61`), cuando el servidor lo acepta opcional
  salvo canal correo/ambos. Fricción innecesaria si se mantiene Messenger.

### A7. Especialidades y formación inventadas por fallback
- El seed `site` **no trae `specialties` ni `education/formation`**, así que
  `data.ts:75-77` inyecta 6 especialidades hardcodeadas (incl. colposcopía,
  menopausia, salud adolescente) presentadas como oferta real, cada una con
  botón «Agendar» genérico que no preselecciona servicio
  (`PublicApp.tsx:166-175`).
- Formación: `doctors` no tiene columna de educación/credenciales en el
  esquema; con API real `site.education = []` y se muestra texto genérico
  demo (`PublicApp.tsx:158`). La cita del hero («Cada mujer merece ser
  escuchada…») tampoco viene de settings: está hardcodeada y se lee como
  frase de la doctora.
- **Arreglo:** sembrar `specialties`/`education` reales-confirmados o quitar
  el fallback inventado (sección vacía honesta > dato inventado), y mover la
  cita a settings o quitarla.

---

## 2. Medios

### M1. Contraste rosa/dorado (WCAG AA, texto normal = 4.5:1)
Medido sobre los tokens de `src/index.css`
(`rose-dust #b76e79`, `blush #f3e2e0`, `beige #f5efe6`, `gold-soft #c9a86a`,
`ink #2b2320`, fondo `#fffaf7`):

| Uso | Par | Ratio | ¿AA? |
|---|---|---|---|
| Botón primary / slot y fecha activos | blanco / `#b76e79` | **3.80** | ✗ (15–16px medium no es texto grande) |
| Hover primary | blanco / `#a55e6a` | 4.76 | ✔ (usar este tono como base) |
| Enlaces «Agendar →», textos rosa | `#b76e79` / `#fffaf7` | **3.67** | ✗ |
| Eyebrow dorado de secciones (12px bold) | `#c9a86a` / `#fffaf7` | **2.18** | ✗✗ |
| Texto secundario `ink/65` | aprox. | 4.83 | ✔ |
| Texto `ink/55`, `ink/50` (horarios, notas) | aprox. | **3.56 / 3.11** | ✗ |
| Footer `ink/45`, «Cerrado» `ink/40` | aprox. | **2.71 / 2.38** | ✗ |
| Placeholder `ink/35` | aprox. | **2.11** | ✗ |
| CTA contacto, blanco sobre extremo claro del degradado `#c98a94` | | **2.78** | ✗ (y `white/85` ≈3.21 sobre `#b76e79`) |
| Badge dorado `#7a5c22`/`#f3e7cf`; texto `#8a4b58`; botón gold | | 5.07 / 6.28 / 5.99 | ✔ |

**Arreglo:** rosa de texto/botón → `#a55e6a` o más oscuro; dorado solo
decorativo o texto `#7a5c22`; secundarios mínimo `ink/65`; oscurecer el
degradado del CTA o poner texto sobre fondo sólido `#8a4b58`.

### M2. Modal sin gestión de foco (`src/components/ui.tsx:78-95`)
- No atrapa el foco (Tab se sale a la página detrás), no enfoca al abrir, no
  devuelve el foco al cerrar. `aria-label={title}` sin `aria-labelledby`
  (el `<h2>` no tiene id).
- El backdrop es un `<button aria-label="Cerrar">` en el orden de tabulación:
  parada extra y duplicada con la X. Mejor `div` con click + `aria-hidden`.
- Cerrar (backdrop/Esc/X) en plena reserva **descarta todo sin confirmar**,
  incluido el enlace manage en la pantalla de éxito: si se cierra ahí, el
  enlace se pierde. Confirmar cierre desde el paso 2 en adelante, o no
  cerrar por backdrop en éxito.
- Bien: Esc cierra, bloquea scroll del body, bottom-sheet móvil con
  `max-h-[92dvh]` y scroll interno ✔.

### M3. Accesibilidad de controles
- **Stepper** (`BookingFlow.tsx:125-135`): botones solo con número/check, sin
  `aria-label` («Paso 1: Servicio») ni `aria-current="step"`; en móvil las
  etiquetas se ocultan (`hidden md:block`) y no queda texto accesible útil.
- **Fecha/hora** usan `role="listbox"` con hijos `<button aria-pressed>`
  (`BookingFlow.tsx:165,182`): semántica inválida (listbox espera
  `option`/`aria-selected`). Quitar el rol o usar radiogroup.
  En `ManageView` no se usa listbox ✔ (inconsistencia entre vistas).
- **Errores de formulario** no se asocian: falta `aria-invalid` y
  `aria-describedby` hacia el `FieldError` (`BookingFlow.tsx:188-210`);
  el error de consentimiento tampoco. Labels `htmlFor` sí están ✔,
  `fieldset/legend` del canal ✔.
- **FAQ** (`PublicApp.tsx:240-254`): `aria-expanded` ✔ pero sin
  `aria-controls`/id, y la respuesta colapsada sigue en el DOM (grid 0fr):
  lectores de pantalla la leen aunque esté «cerrada». Agregar `hidden` o
  `aria-hidden` + `inert` al colapsar.
- **Foco visible**: `Button` trae `focus-visible:ring` ✔ e inputs ring ✔,
  pero enlaces y botones planos (nav, FAQ, «Agendar →», opciones, slots,
  fechas, canal, X del modal, footer) no definen estilo de foco propio:
  queda el outline por defecto del navegador, inconsistente con el diseño.
- **Targets táctiles < 44px**: «Agendar →» de especialidades (~20px),
  enlaces de footer/nav, stepper 32px, X del modal 36px, `Button sm` 36px
  («Agendar este servicio», el CTA principal de cada servicio).
- Iconos decorativos sin `aria-hidden` en varios lugares (Lucide no lo pone
  solo); `Spinner` con `role="status"` ✔, `Alert` con role ✔.

### M4. Flujo de reserva (5 pasos) — fricciones
- Todo viene preseleccionado (primer servicio/clínica/doctora,
  `BookingFlow.tsx:27-29`): se puede avanzar sin elegir; y al entrar desde
  «Agendar este servicio» igual se empieza en el paso 1 (tap extra; debería
  saltar al paso 2 o marcar el servicio como elegido).
- `NormService` descarta `clinicId/doctorId/category` que sí manda la ruta:
  se pueden combinar servicio+clínica/doctora incompatibles y disponibilidad
  responde lista vacía sin explicar por qué (con el seed de 1 clínica/1
  doctora no se nota; en SaaS sí).
- 409 al confirmar: solo texto de error; la pista «Vuelve al paso de fecha…»
  depende de que el mensaje contenga «horario» (`BookingFlow.tsx:228`). Sin
  botón directo ni refresco de slots. Usar `ApiError.code/status`.
- Carrera en `loadSlots`: sin cancelación/secuencia; cambiar fechas rápido
  puede pintar slots de la fecha anterior. Igual en `ManageView`.
- Fechas: 14 días sin etiqueta de mes en los chips (al cambiar de mes el
  número solo confunde), hoy no se marca «Hoy», domingo cerrado es
  seleccionable y cae en vacío+espera.
- Teléfono exige 10 dígitos en UI; servidor acepta desde 7 y opcional:
  decidir una regla. Sin `inputMode` numérico fino ni formato guiado.
- Consentimiento sin enlace al aviso de privacidad (el modal de privacidad
  queda detrás del de reserva) ni versión del aviso.
- Copiar enlace: si el portapapeles falla, silencio total
  (`BookingFlow.tsx:112`) — parece botón muerto. Mostrar fallback (seleccionar
  el texto / aviso).
- Turnstile: `api.ts` acepta `turnstileToken` pero la UI nunca renderiza el
  widget ni lo envía; si el coordinador configura `TURNSTILE_SECRET_KEY`,
  **toda reserva y espera fallará 403** sin explicación accionable
  (`worker/routes/public.ts:99-130`). O se integra el widget o se documenta
  que no se activa el secret hasta integrarlo.

### M5. Manage token (`ManageView.tsx`)
- Bien: estados cancelada/pasada, confirmación de cancelación, reagendar con
  slots reales excluyendo el horario actual, error con reintento/agendar ✔.
- `canModify` solo excluye cancelada/completada/pasada: ofrece
  cancelar/reagendar en `no_show`, `in_consultation`, `waiting` futuro,
  pero el servidor solo acepta `pending|reserved|confirmed|waiting`
  → 422 tras intentarlo. Alinear la lista en UI.
- Disponibilidad al reagendar **no manda tenant** (default `demo`,
  `ManageView.tsx:51`): en otro tenant buscaría en el equivocado. La
  respuesta manage ya trae `tenant` pero `ManageResult` no lo tipa ni se usa.
- Error al cancelar se pinta en la página **detrás del modal** de
  confirmación, que sigue abierto: el usuario no ve por qué falló.
- Token con slash final (`/manage/<token>/`) no matchea limpio: la regex
  `^/manage/(.+)$` (`PublicApp.tsx:21`) incluye el slash en el token → 404.
  Normalizar.
- No se muestra expiración del enlace (`manageTokenExpiresAt` existe en la
  respuesta de creación; `api.ts` ni lo tipa), ni duración/precio del
  servicio, ni ciudad de la clínica, ni especialidad de la doctora, aunque
  la API los manda. Sin «agregar a calendario».
- Banner DEMO y textos «ninguna cita real» están hardcodeados también aquí
  y en éxito de reserva («No se envió ningún mensaje real»): correctos en
  demo, falsos en producción. La ruta ya manda `tenant.isDemo`; la UI lo
  ignora (`Tenant` en `api.ts:47` ni lo declara). Condicionar banner/badge/
  copy a `isDemo`.

### M6. Móvil
- Bien: CTA fijo inferior solo móvil con `pb-28` en footer para no tapar
  contenido, header con menú hamburguesa 44px y `aria-expanded`, hero y
  grids colapsan, `overflow-x-clip`, modal bottom-sheet ✔.
- Inputs a 15px (`ui.tsx:39`): iOS hace zoom al enfocar (<16px).
- Canal en 3 columnas: «Messenger» queda apretado a 320px.
- Tira de fechas con scroll horizontal sin affordance ni snap; el día
  seleccionado puede quedar fuera de vista al volver al paso.
- Banner DEMO no es sticky: al hacer scroll desaparece la etiqueta demo
  (queda solo el badge del footer). Si la demo se comparte, considerar
  banner fijo o badge en header.

---

## 3. Menores / pulido

- `todayDow` en `PublicApp.tsx:52-53` es enredado (formatea dos veces,
  compara con `'Sun'`): funciona, pero frágil; un mapa simple basta.
- Timezone hardcodeada `America/Mexico_City` en `api.ts:163`,
  `BookingFlow.tsx:8` y `PublicApp`: ignora `tenant.timezone` que manda la
  API. OK para este tenant; deuda SaaS.
- `fmtMoney` oculta centavos si son `.00` ✔; precio $0 se mostraría «$0» si
  `showPrice` se arregla por precio>0 (ver A1, evitarlo).
- Éxito de reserva imprime la URL manage completa en pantalla (token
  visible); necesario para copiar, pero avisar «no la compartas» ahí mismo
  (en ManageView sí se avisa).
- `Button` no pone `type="button"` por defecto: dentro de un `<form>` un
  Button sin type envía el formulario. En BookingFlow se cuidó a mano;
  como primitiva compartida con admin es una trampa. Default `type="button"`.
- `Select`/`Textarea`/`CardHeader` etc. no se usan en pública; quedan para
  admin ✔. `components/index.ts` reexporta todo ✔.
- Sin WhatsApp en toda la pública ✔ (grep limpio en `src/`; solo menciones
  «sin WhatsApp» en worker/docs). Canales = correo/Messenger ✔.
- Español MX consistente ✔. «capitalize-first` en `BookingFlow.tsx:226` no es
  clase de Tailwind: no hace nada (la fecha ya viene capitalizada por
  `capitalize` en otros lados; en Confirmar puede salir minúscula).

---

## 4. Contrato de datos: qué espera la UI vs seed/ruta (desajustes exactos)

### settings.site
| Clave | Seed | UI (`data.ts`/`api.ts`) | Estado |
|---|---|---|---|
| `clinicName`, `name` | «Ginecología Integral (DEMO)» | ✔ leídas | Cambiar a «Ginecología Integral Gto» |
| `tagline`, `heroTitle`, `heroSubtitle`, `about` | ✔ | ✔ leídas | OK (textos demo) |
| `phone`, `email` | valores demo | ✔ leídas y clicables | **Vaciar** (sin contacto público) |
| `address` | dirección demo | ✔ leída | **Vaciar / por confirmar** |
| `messengerUrl` | `""` | ✔ leída, oculta si vacía | Mantener vacía |
| `city` | «Irapuato» | ✗ **nunca leída** (solo `clinics.city` vía fallback de address) | Clave muerta |
| `description`, `disclaimer`, `demo` | ✔ | ✗ ignoradas | Claves muertas |
| `heroCta` | — | tipada en `api.ts:50`, nunca renderizada (CTA hardcodeado) | Muerta |
| `doctorName`, `doctorTitle` | — | tipadas, nunca leídas (doctora viene de `doctors[]`) | Muertas |
| `doctorBio` | — | solo fallback de `about` | Casi muerta |
| `specialties[]` | **ausente** | esperada; sin ella inventa 6 | **Falta sembrar o quitar fallback** |
| `education[]`/`formation[]` | **ausente** | esperada; sin ella texto genérico | **Falta** (o columna en doctors) |
| `mapUrl` | — | tipada en site, nunca leída; se lee `clinics.mapUrl` que no existe en esquema ni ruta | **Siempre vacío** |

### settings.faq / settings.privacy
- `faq`: arreglo `{question, answer}` — **coincide exacto** con lo que lee
  `data.ts:43-45` (acepta además `q/a/pregunta/respuesta`). ✔
  Solo ajustar el texto que invita a escribir por Messenger (A3).
- `privacy`: `{title, body}` — **coincide** (`data.ts:46-49`). ✔
  `demo`, `version`, `text` se ignoran; `text` duplica a `body` con riesgo
  de que diverjan al editar. Quitar `text` del seed.

### Entidades de `/api/public/site`
| Entidad | Desajuste exacto |
|---|---|
| `services[]` | Sin `showPrice` → precios ocultos (A1). `clinicId/doctorId/category/color` se descartan en `NormService`. `active` que filtra `data.ts:51` nunca llega (la ruta ya filtra `is_active`) — inofensivo. |
| `clinics[]` | Sin `mapUrl` (no hay columna) → «Cómo llegar» siempre por búsqueda de texto. `state/postalCode/timezone` llegan y se descartan: la dirección se muestra incompleta. `phone/email` alimentan el contacto aunque se limpie `site` (A3). |
| `doctors[]` | `fullName` ✔, `specialty`→title ✔. Sin `education/credentials` (no hay columna) → Formación vacía. `professionalLicense` (cédula) y `photoUrl` llegan y no se muestran. `bio` queda tapada por `site.about`. |
| `businessHours[]` | Sin `isClosed`, turnos partidos duplicados, domingo ausente, sin filtro por clínica/doctor (A2). |
| `tenant` | `isDemo` y `timezone` llegan; la UI ignora ambos (banner hardcodeado, TZ fija). |
| `settings` | La ruta parsea el JSON y entrega objetos ✔; `data.ts` además tolera strings JSON/snake_case (defensa innecesaria pero inofensiva). |

### Respuestas de reserva/manage
- `POST /appointments` → `{appointment:{id,code,startAt,endAt,status,serviceName}, manageToken, manageUrl}` ✔ coincide con `api.ts:92-93` (sobra `manageTokenExpiresAt` sin tipar).
- `GET /manage/:token` → appointment **sin** `serviceId/clinicId/doctorId/serviceName`; la UI se salva usando `service.id/clinic.id/doctor.id` (`ManageView.tsx:48-50`) ✔ pero `ManageResult` no tipa `tenant` ni `notifyChannel/priceCents` que sí llegan.
- `POST manage/cancel` → `{ok, code}`; tipo `{ok}` ✔. `reschedule` → `{appointment}` ✔.

---

## 5. Botones y enlaces (auditoría)

- **Sin `href="#"`** y sin handlers vacíos en `src/public`, `src/components`,
  `src/lib`. Todos los anclas del nav/footer (`#inicio #doctora
  #especialidades #servicios #ubicacion #faq #contacto`) tienen su sección
  con ese id ✔. `tel:`/`mailto:`/Messenger son condicionales al dato ✔
  (el problema es el dato demo, A3). `/admin` existe como ruta en
  `App.tsx`, pero al momento de revisar `src/admin/` está vacío y
  `AdminApp` no existe: **el build truena hasta que aterrice agente 6**
  (no es culpa de la pública; aviso al coordinador).
- Botones «que parecen muertos» aunque estén cableados: confirmar sin slot
  (A4), copiar enlace si falla el portapapeles (M4), «Cómo llegar» sin
  dirección (A3), «Agendar» de especialidades sin preselección (A7),
  reintentar en manage con token inválido (404 no se arregla reintentando).

---

## 6. `api.ts` vs endpoints que necesita agente 6 (admin)

Cobertura contra `CONTRACT.md` + rutas reales de `worker/routes/admin.ts`
(al revisar, `src/admin/` aún no tiene código que consuma `adminApi`):

**Cubiertos ✔** (auth + admin): login/logout/me; dashboard; appointments
GET/POST/PATCH/cancel; patients GET/` :id`/PATCH; services CRUD completo;
business-hours GET/PUT; blocked-slots GET/POST/DELETE; payments GET/POST;
finance/summary; settings GET/PUT por clave; conversations + messages +
pause-ai/resume-ai/reply; integrations + test; automations GET/PUT;
notification-logs; templates GET/PUT; ai-settings GET/PUT; knowledge-base
GET/POST/DELETE. Pública completa: site, availability, appointments,
manage GET/cancel/reschedule, waitlist ✔.

**Faltantes / huecos accionables:**
1. **`GET /api/admin/patients/export.csv`** (contrato y ruta existen): no hay
   método en `adminApi`, y `request()` siempre parsea JSON/texto — falta un
   helper de descarga (blob + `Content-Disposition`) o que agente 6 use un
   `<a href>` directo con cookie. Definirlo en `api.ts` para no improvisar.
2. **`GET /api/admin/meta`** (clinics/doctors/services para selectores,
   `admin.ts:289`): existe en worker, no está en el contrato ni en `api.ts`.
   Agente 6 lo va a necesitar para formularios de cita/servicio.
3. **Superadmin `?tenantId=`** (contrato): ningún método admin acepta
   `tenantId`; solo `appointments(params)` y `patients(q)` aceptan query
   genérica. Dashboard, services, settings, etc. no pueden apuntar a otro
   tenant sin tocar `api.ts`.
4. **Filtros/paginación**: payments, conversations, notification-logs,
   finance/summary, blocked-slots, knowledge-base no aceptan params
   (fechas, status, límite). Hoy obligan a traer todo.
5. **Tipos admin = `unknown` genérico** en todo `adminApi`: agente 6 tendrá
   que declarar sus propios tipos o castear; riesgo de deriva contra las
   respuestas reales (que además mezclan camelCase vía `camelRows`).
   Mínimo: tipar dashboard, appointment admin (con paciente/servicio),
   patient, service, conversation/message, integration
   (`{provider,configured,status,detail}` del contrato).
6. Tipos públicos más estrictos que el servidor: `availability.doctorId`
   requerido (servidor: opcional), `waitlist` exige
   `serviceId/clinicId/preferredDate` y no admite
   `doctorId/notifyChannel/notes/turnstileToken` (servidor: opcionales),
   `createAppointment` sin `notes`. No rompe hoy; limita mañana.
7. `request()` no tiene timeout/abort: una petición colgada deja spinners
   eternos en pública y admin. `ApiError` con `status/code` ✔ y mensajes
   401/409/429 en español ✔.

---

## 7. Orden sugerido de arreglo

1. **Datos/contacto (coordinador+seed):** nombre «Ginecología Integral Gto»,
   vaciar phone/email/address/messengerUrl en `site` **y** `clinics`,
   «Contacto/Dirección/Horarios por confirmar» en UI, ocultar «Cómo llegar»
   sin dirección, ajustar FAQ Messenger. (A3, A2-parcial)
2. **Precios:** decidir `showPrice` (A1) — incluye la columna que admin ya
   intenta escribir.
3. **Horarios:** agrupar por día + domingo cerrado (A2).
4. **Lista de espera** y **reserva sin API** (A4, A5).
5. **api.ts:** export.csv, meta, tenantId, params y tipos admin (§6) antes de
   que agente 6 construya encima.
6. **Contraste + foco modal + semántica** (M1–M3): cambios chicos en
   `ui.tsx`/tokens con impacto en pública y admin.
7. Promesa Messenger (A6), especialidades/formación reales o fuera (A7),
   Turnstile (M4), `isDemo` condicional (M5).

## Lo que está bien (no tocar sin razón)

Sin WhatsApp en UI/código público; banner DEMO visible al cargar + badge en
footer + aviso en éxito/manage; errores de API en español con mensajes por
status; validación de datos con errores por campo; slots pasados filtrados;
doble-submit de confirmación bloqueado; manage con confirmación de
cancelación y estados terminales; normalización defensiva camel/snake y
JSON string/objeto; dinero en centavos con `fmtMoney`; fechas en
America/Mexico_City; móvil con CTA fijo y bottom-sheet.
