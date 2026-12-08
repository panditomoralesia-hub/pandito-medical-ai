# PANDITO MEDICAL AI — Investigación técnica (dic 2026)

> Alcance: demo SaaS de administración de consultorios de ginecología, **sin datos reales**,
> sin expedientes ni diagnósticos. Automatización de mensajería: **solo Facebook Messenger
> + correo Resend**. **La automatización por WhatsApp está fuera de alcance en esta entrega
> por orden de Pandito** (no se construye cliente, plantillas, webhook ni canal de
> automatización de WhatsApp). Excepción de contacto visible: el teléfono del consultorio
> **956 509 1964** está autorizado por Pandito (2026-12-07) para mostrarse como contacto
> público con enlaces `tel:`/`wa.me`; es contacto manual visible y **no** implica
> integración ni automatización por WhatsApp. **Google Calendar** entra solo como **espejo opcional**
> aprobado: D1 es la fuente de verdad, nunca el motor de reservas.
> Fecha de consulta: 7 dic 2026. Los límites/precios cambian: verificar antes de producción.
> **Estado al cierre (2026-12-07, ver §10):** demo **sin pacientes reales**, sin repo GitHub ni
> despliegue Cloudflare verificados todavía y sin URL que afirmar;
> el manifiesto para GitHub es solo un **conteo histórico, no final y sin cifra
> vigente**: a **recontar y regenerar en el árbol congelado** al momento de subir,
> sin reutilizar ninguna cifra previa como vigente. Chequeo ginecológico completo
> **$1,200 MXN permanente, lun–vie primera cita 16:40 y última 20:00, 6 lugares**
> (40 min; celdas atómicas de 5 min y candidatos cada 40). Stack: React+TS+Vite+
> Tailwind, Hono Worker, **D1 fuente de verdad (30 tablas)**, R2 `MEDIA` solo
> binding declarado sin rutas de subida/servido, cron cada 15 min. La
> **disponibilidad demo es de ejemplo** hasta conectar y sincronizar el espejo
> Google (desconectado, solo `primary` v1, freeBusy solo intervalos; agenda real
> con ocupación 30+10 y algunas de 40). `configured` = puede operar, con techo
> **`configured_not_verified`** (nunca «conectado»); las **4 vías** (admin,
> reserva pública, manage público y DeepSeek) leen `automations`, filtran
> **pre-batch** y despachan de inmediato (cron = red de seguridad; residual:
> pre-lectura manage fallida, §10). Service worker **v6** en código, sin
> publicar; guardrails de emergencia del webhook activos **con la IA
> apagada** y redacción de **eco parcial** de Messenger en `detail` (§6/§10).
> Correo de contacto `ginecologiaintegralgto@gmail.com` nunca remitente ni
> `reply_to`. Foto optimizada en assets demo/editable con tombstone, original
> fuera de GitHub, sin publicar y **consentimiento por registrar**; aviso de
> privacidad **plantilla, sin cumplimiento normativo declarado**; límites free
> tier y PBKDF2/CPU como riesgo, **Workers Paid no autorizado**. Foto (4 variantes /
> quitar explícito / seed tombstone) y `noindex,nofollow` de la demo **ya están en
> código, sin publicar** (ver §10; la foto
> real sigue sin publicarse ni desplegarse, y no hay respuesta pública que verificar).
> DeepSeek: cuenta abierta a nombre de Pandito y **con saldo, pero sin
> `DEEPSEEK_API_KEY` cargada** (§5; default de modelo en código ya corregido a
> `deepseek-flash`, sin que eso conecte nada sin clave; IA apagada por defecto,
> `ai-settings.enabled=false`), en modo prueba/**apagado en demo (cero fetch saliente;
> en demo/contradicción la única salida externa posible es Turnstile `siteverify` si
> hubiera secret, §2/§10)**;
> Resend tiene cuenta abierta **sin clave ni dominio verificado**, con `reply_to`
> **retirado/no usado** hasta autorización explícita; el espejo de Google Calendar
> (primary) **no está conectado** y **en demo el cron hace cero salidas a Google**;
> `GET /api/health` solo afirma bindings utilizables en forma (sin readiness);
> la **puerta de smoke de 15 pasos sigue pendiente** (14/14 histórico); y las llaves
> de Turnstile (sitekey + secret) deben cargarse **juntas**, sin afirmar ninguna cargada.

## 1. Versiones en el proyecto (árbol local, sin repo GitHub verificado; verificar contra `package-lock.json`)

`package.json` declara rangos `^`; lo instalado en `node_modules` ya derivó. El coordinador
debe fijar/verificar estas versiones exactas (rango declarado → instalado observado):

| Paquete | `package.json` | Instalado | Nota |
|---|---|---|---|
| react / react-dom | ^19.3.1 | 19.3.1 | |
| @types/react | ^19.3.0 | 19.3.3 | deriva menor |
| @types/react-dom | ^19.3.0 | 19.3.0 | |
| @types/node | ^22.20.7 | 22.20.7 | |
| vite | ^8.0.3 | 8.4.1 | ⚠️ deriva; requiere Node 20.19+ o 22.12+ |
| @vitejs/plugin-react | ^5.0.0 | 5.2.0 | verificar peer vs Vite 8 |
| tailwindcss / @tailwindcss/vite | ^4.2.2 | 4.3.5 | ⚠️ deriva; mantener ambos en la misma versión |
| typescript | ^5.9.3 | 5.9.3 | |
| hono | ^4.13.23 | 4.13.23 | |
| zod | ^4.6.7 | 4.6.7 | |
| lucide-react | ^1.88.0 | 1.88.0 | |
| @fullcalendar/* (core, react, daygrid, timegrid, list, interaction) | ^6.1.15 | 6.1.22 | ⚠️ deriva; todos deben coincidir entre sí |
| vitest | ^5.1.2 | 5.1.2 | |
| wrangler | ^4.171.0 | 4.171.1 | |
| @cloudflare/workers-types | ^5.20261203.1 | 5.20261205.1 | deriva por fecha |

Recomendación: commitear `package-lock.json` y usar `npm ci`; considerar pin exacto (sin `^`)
en FullCalendar y Tailwind, donde mezclar versiones rompe estilos/plugins. Ojo: el
`engines` de `package.json` exige Node `^22.12.0 || ^24.0.0 || >=26.0.0` (más estricto
que el mínimo de Vite 8), así que el build local debe usar una de esas versiones.

## 2. Cloudflare Workers / D1 / R2 / Cron / Turnstile

### Workers (plan Free vs Paid)
- Free: **100,000 requests/día** (reinicia 00:00 UTC, luego error 1027), **10 ms CPU/invocación**
  (HTTP y Cron), 128 MB memoria/isolate, **50 subrequests/request**, 100 Workers/cuenta,
  **5 Cron Triggers/cuenta**, tamaño Worker 64 MiB, startup 1 s, 64 env vars de 5 KB.
- Paid: desde **$5 USD/mes/cuenta**, 10M requests/mes incluidos (+$0.30/M), 30M CPU-ms incluidos
  (+$0.02/M), CPU máx 5 min (default 30 s; Cron ≥1 h hasta 15 min), 10,000 subrequests.
- El tiempo CPU **no** incluye espera de I/O (D1, fetch): una API CRUD con Hono cabe en Free,
  pero PBKDF2 con muchas iteraciones, parseo grande o SSR pesado pueden reventar los 10 ms.
  Para producción real con varios consultorios haría falta decidir gasto
  (p. ej. Workers Paid), pero **Workers Paid no está autorizado hoy**: el free
  tier y su límite de CPU quedan como riesgo documentado, no como plan aprobado.
- Requests a static assets (SPA en `ASSETS`) son gratis e ilimitadas.
- `compatibility_date: 2026-12-01` + `nodejs_compat` en `wrangler.jsonc` (ya configurado).
- Fuentes: https://developers.cloudflare.com/workers/platform/limits/ ·
  https://developers.cloudflare.com/workers/platform/pricing/?refer=similarlabs_ai-agents_cloudflare-agents

### D1 (SQLite serverless, binding `DB`)
- Free: **5M filas leídas/día, 100k filas escritas/día, 5 GB total/cuenta, 10 bases,
  máx 500 MB/base**, Time Travel 7 días, **50 queries/invocación**.
- Paid: 25,000M filas leídas/mes incluidas (+$0.001/M), 50M escritas/mes (+$1.00/M),
  5 GB incluidos (+$0.75/GB-mes), máx **10 GB/base** (no ampliable), 1 TB/cuenta,
  1,000 queries/invocación, Time Travel 30 días.
- Límites duros: 100 columnas/tabla, fila/string/BLOB ≤2 MB, SQL ≤100 KB,
  **≤100 parámetros por query**, query ≤30 s, resultado ≤50 MB.
- Cada base es **single-threaded** (procesa queries una a una): el throughput depende de la
  duración; queries cortas e indexadas. Diseño recomendado por Cloudflare: muchas bases
  pequeñas (por tenant) a escala; en esta etapa una sola base con `tenant_id` basta (ver ARCHITECTURE).
- `rows_read` cuenta filas **recorridas**, no devueltas: sin índice, un `SELECT` quema cuota.
  Cada respuesta trae `meta.rows_read/rows_written` para auditar.
- **`db.batch([...])` es transaccional**: ejecuta secuencial, si una sentencia falla aborta/
  revierte toda la secuencia. Es la primitiva para la reserva atómica (junto con índices únicos).
- Al exceder límites diarios Free, D1 devuelve errores hasta las 00:00 UTC (no cobra).
- Fuentes: https://developers.cloudflare.com/d1/platform/pricing/ ·
  https://developers.cloudflare.com/d1/platform/limits/ ·
  https://developers.cloudflare.com/d1/worker-api/d1-database/ ·
  https://developers.cloudflare.com/d1/reference/faq/

### R2 (binding `MEDIA`)
- Capa gratis mensual (solo Standard): **10 GB-mes, 1M operaciones Class A** (escritura/listado),
  **10M Class B** (lectura), **egress gratis siempre**. Borrar es gratis.
- Exceso: $0.015/GB-mes, Class A $4.50/M, Class B $0.36/M. Infrequent Access no tiene capa gratis.
- Ojo: R2 requiere activar suscripción (método de pago) aunque no se pase de la capa gratis.
- Uso previsto aquí (R2 sin activar y nada publicado todavía): imágenes del sitio
  (foto doctora/clínica) y adjuntos no clínicos.
  **Nunca** expedientes ni estudios en esta etapa. Bucket privado + servir vía Worker o
  dominio con control; no exponer listado.
- Foto real de la Dra. Blanca Carranza: **recibida el 2026-12-07, todavía no publicada
  ni desplegada**. Sus **4 variantes optimizadas ya viven en `public/images/`** (WebP/JPG
  900×1100 y 720×880, sin EXIF) y el código ya las consume como asset estático
  same-origin, pero **no están subidas a R2**: el binding `MEDIA` en `wrangler.jsonc`
  es solo declaración en config (bucket no creado) y **no hay rutas de subida ni de
  servido de objetos**; no es prueba de bucket ni de objeto alguno. Detalle y
  precedencia/tombstone en `docs/ARCHITECTURE.md` §2.
  Al publicarla: versión ligera optimizada para web, **sin EXIF** (aplicar primero la
  orientación y luego retirar metadatos), **sin alterar el rostro** (nada de retoque ni
  regeneración con IA; solo redimensionar/comprimir) y **sin meter el binario pesado a
  GitHub**. Ruta editable preferida: objeto en R2 referenciado por `photo_url` de la
  doctora en D1 (la API pública ya lo devuelve como `photoUrl`), cambiable sin recompilar;
  para la demo, si R2 aún no está activo —activarlo pide método de pago, ver arriba, y no
  se activa sin autorización de Pandito—, el interino es un asset ligero optimizado en el
  build, también reemplazable. Ninguna de las dos rutas se afirma ejecutada.
  El **consentimiento de uso/publicación de la foto está por registrar**
  (pendiente antes de publicarla). **Ya en código, sin publicar:** el árbol ya trae el manejo de la foto con
  **4 variantes**, la opción de **quitarla** de forma explícita (`''`/`null` = mostrar
  iniciales, tombstone) y el **seed tombstone** pensado para que re-ejecutar el seed
  **no resucite** una foto quitada. No afirma
  la foto real publicada, desplegada ni subida a R2 (ver arriba).
- Fuente: https://developers.cloudflare.com/r2/pricing/

### Cron Triggers (`*/15 * * * *` ya en wrangler)
- Handler `scheduled(controller, env, ctx)` junto a `fetch: app.fetch` (patrón Hono documentado).
- Corre en **UTC**; expresiones de 5 campos tipo Quartz. Free: 5 triggers/cuenta, 10 ms CPU.
- Implicación: el job de notificaciones debe procesar **lotes pequeños** por corrida
  (reclamar N jobs vencidos, enviar, marcar) y ser idempotente si se solapa consigo mismo.
- **Automations, 4 vías:** admin, reserva pública, manage público y DeepSeek
  leen el snapshot de `settings.automations` justo antes de crear/mutar,
  filtran **pre-batch** (el aviso apagado/fuera de canal ni nace `pending`;
  cancelación/reagendado transaccionales siempre pasan) y despachan de
  inmediato tras el commit (`processDueNotificationJobs` acotado); el cron
  `*/15` es la red de seguridad y **no re-lee `automations`**. Manage hace
  antes una **pre-lectura mínima** por hash del token para el snapshot y el
  despacho; si falla, cancelar va sin filtro ni despacho inmediato y
  reagendar sin filtro (despacha con el id de la respuesta salvo no-op), y
  el cron cubre en ≤15 min. Detalle en `docs/ARCHITECTURE.md` §7.
- **Estado demo:** el cron hace **cero salidas a Google** en demo o con señales
  contradictorias (ni freeBusy, ni tokens, ni eventos espejo), aunque existieran
  credenciales o una conexión guardada; el refresco de Google es solo fuera de demo.
- Fuentes: https://developers.cloudflare.com/workers/examples/cron-trigger/ ·
  https://developers.cloudflare.com/workers/configuration/cron-triggers/?pagePath=%2Fresources%2Fengineering%2Fbuild-saas-link-shortener-postgres-clickhouse&origPath=%2Fresources%2Fengineering%2Fbuild-saas-link-shortener-postgres-clickhouse&loc=resource-page-build-and-deploy-cron-trigger&glxid=9ef670c3-cad5-4ee6-8dbd-0a8e2b9af625

### Turnstile
- Widget en cliente (sitekey pública) + **validación obligatoria en servidor** vía
  `POST https://challenges.cloudflare.com/turnstile/v0/siteverify` con `secret` + `response`
  (+ `remoteip` opcional). Sin Siteverify no hay protección.
- Token: ≤2,048 caracteres, **válido 300 s, un solo uso**; expirado/reusado →
  `timeout-or-duplicate` (refrescar widget con `turnstile.reset()`).
- Verificar también `hostname`/`action` de la respuesta. En el código: sin
  `TURNSTILE_SECRET_KEY` la verificación se omite (demo sin llaves, con rate limits);
  con secret configurado sí se hace `siteverify` aunque el despliegue sea demo o tenga
  señales contradictorias — es la única salida externa posible en ese estado
  (ARCHITECTURE §4–§5) — y sin token válido no se reserva ni se reprograma.
- **Llaves juntas:** la sitekey pública y el secret de servidor se cargan **juntas** o no
  se carga ninguna; una sola llave no habilita Turnstile (sin secret no hay Siteverify,
  y sin sitekey no hay widget que genere token). Al cierre no se afirma ninguna de las
  dos cargada ni la protección activa.
- Fuentes: https://developers.cloudflare.com/turnstile/get-started/ ·
  https://developers.cloudflare.com:2053/turnstile/get-started/server-side-validation/

## 3. Frontend: React 19 + Vite 8 + Tailwind v4 + FullCalendar 6

- **Tailwind v4 es CSS-first**: `@import "tailwindcss";` reemplaza las directivas v3;
  sin `tailwind.config.js` ni `content[]` por defecto; tokens con `@theme` en CSS.
  Con Vite se usa el plugin `@tailwindcss/vite` (recomendado sobre PostCSS).
  Navegadores: **Safari 16.4+, Chrome 111+, Firefox 128+** (sin backfill para viejos).
  Fuente: https://tailwindcss.com/docs/upgrade-guide
- **Vite 8** requiere Node 20.19+ o 22.12+ en build (no afecta al Worker).
- **FullCalendar 6**: paquetes `@fullcalendar/{core,react,daygrid,timegrid,list,interaction}`
  deben ir en la **misma versión**; `interaction` es requerido para `dateClick`, selección y
  drag-and-drop. Ojo: la doc pública ya muestra **v7** (https://fullcalendar.io/docs/plugin-index);
  el contrato fija **v6** — no mezclar docs/ejemplos v7 ni subir de major sin decisión.
  Vistas premium (resource-*) requieren licencia: **no usarlas**; multi-doctor se resuelve
  con filtro por doctora, no con resource views.
- **Service worker v6** (`public/sw.js`, `VERSION = 'v6'`): cachés
  static/runtime v6 y caché de assets con hash sin versión; nunca cachea
  `/api/*`, `/manage/<token>` ni `/admin*`, y en runtime solo guarda la
  variante de la foto de la doctora efectivamente pedida (allowlist).
  En código, **sin publicar** (sin despliegue que lo sirva).
- shadcn: el brief original lo pedía, pero el contrato no lo incluye en dependencias;
  se implementan primitivas propias estilo shadcn en `src/components/*` (agente 5).
  No instalar Radix sin decisión del coordinador.

## 4. Hono en Workers
- Framework web estándar, cero dependencias, router rápido; bindings vía `c.env`
  tipados con genéricos `Hono<{ Bindings: Env }>()`.
- Para Cron: exportar `{ fetch: app.fetch, scheduled }` en modo Module Worker.
- Cloudflare documenta Hono + React SPA + Workers Assets como plantilla full-stack.
- Fuentes: https://hono.dev/docs/getting-started/basic ·
  https://hono.dev/docs/getting-started/cloudflare-workers-vite

## 5. DeepSeek API (IA conversacional, fase 2)
- Base URL OpenAI-compatible: **`https://api.deepseek.com`** (endpoint `POST /chat/completions`;
  **sin `/v1`** en la base). Anthropic-compatible: `https://api.deepseek.com/anthropic`.
  Auth: `Authorization: Bearer <DEEPSEEK_API_KEY>` (secreto de Worker, nunca en cliente).
- Modelos vigentes dic 2026: **`deepseek-flash`** (servido por DeepSeek-V4.1-Flash; recomendado
  para chat de alto volumen/costo) y **`deepseek-v4-pro`** (razonamiento pesado).
  Nombres legados `deepseek-v4-flash`/`deepseek-chat`/`deepseek-reasoner`: retirados o alias;
  **no usarlos en código nuevo**. En el código (`resolveDeepSeekModel`) un
  **`DEEPSEEK_MODEL` explícito válido manda** (`env.DEEPSEEK_MODEL`); si la var
  no se fija, va vacía, trae un legado retirado
  (`deepseek-chat`/`deepseek-reasoner`) o basura con forma inválida, cae al
  **default corregido `deepseek-flash`** — nunca a `deepseek-chat`. Fijar
  `DEEPSEEK_MODEL=deepseek-flash` (o el vigente que se decida) por
  configuración antes de activar sigue siendo lo recomendado.
- **Tool calls / function calling**: se declara `tools: [{type:"function", function:{name,
  description, parameters(JSON Schema)}}]`; el modelo **no ejecuta** nada: devuelve
  `message.tool_calls`, nuestro Worker valida argumentos, ejecuta la función permitida y
  responde con mensaje `role:"tool"` + `tool_call_id`. `tool_choice`: `auto|none|required|{...}`.
- Modo thinking + tools: hay que **reenviar `reasoning_content`** completo en turnos siguientes
  o la API responde 400. Simplificación recomendada: **thinking desactivado** para el bot de
  citas (respuestas cortas, deterministas) y `strict` solo si se usa el endpoint beta.
- **Estado:** cuenta de DeepSeek abierta a nombre de Pandito (2026-12-07) y **con
  saldo, pero sin `DEEPSEEK_API_KEY` cargada**: la IA sigue en modo prueba y
  **apagada, con cero fetch saliente** hacia su API (el default
  `deepseek-flash` en código no afirma conexión ni llamada alguna); el saldo por sí solo no conecta
  ni enciende la IA, y no se afirma modelo activo ni llamada alguna hecha. Lo de esta sección es la investigación para cuando se active en fase 2,
  no una integración en marcha.
- Reglas del proyecto: a DeepSeek **nunca** expedientes, diagnósticos ni datos sensibles;
  solo contexto mínimo (servicios, horarios, FAQ del tenant), con **minimización**
  previa (redacción de correos/teléfonos/identificadores/tokens/apellidos) y
  **tools ejecutadas en el backend** acotadas (consultar disponibilidad,
  crear/cancelar cita vía el mismo motor de reservas, escalar a humano), más
  **validador determinista de salida** en servidor: si la respuesta inventa
  precio/horario/vigencia o no viene de la oferta/tools, no se envía y se usa el
  fallback seguro. Toda acción con efecto pasa por validación en servidor; la IA
  no escribe directo en D1.
- Fuentes: https://api-docs.deepseek.com/ · https://api-docs.deepseek.com/guides/tool_calls/ ·
  https://api-docs.deepseek.com/api/create-chat-completion/ ·
  https://api-docs.deepseek.com/guides/thinking_mode/

## 6. Meta Messenger Platform (único canal de mensajería)
> Nota honesta: el buscador no indexó páginas oficiales de Meta en esta consulta; lo siguiente
> está corroborado por guías técnicas recientes que citan la doc oficial y **debe verificarse
> en el App Dashboard de Meta** antes de producción. No se inventan URLs oficiales.

- **Webhook**: `GET /api/webhooks/messenger` responde el handshake `hub.mode=subscribe` +
  `hub.verify_token` (debe igualar `META_VERIFY_TOKEN`) devolviendo `hub.challenge` crudo.
  `POST` recibe eventos `object:"page"`, `entry[].messaging[]` (un elemento por entry).
  Responder **200 en <5 s**; si falla ~1 h, Meta desuscribe la app de la Página.
  → Procesar pesado (DeepSeek) fuera del camino crítico: guardar evento y responder rápido,
  o `ctx.waitUntil` con cuidado de no duplicar.
- **Firma**: header `X-Hub-Signature-256: sha256=<hex>` = HMAC-SHA256 del **cuerpo crudo**
  (forma unicode escapada que envía Meta) con el **App Secret**. Verificar sobre bytes
  originales, nunca re-serializando JSON; comparación en tiempo constante. Sin firma válida → 403.
- **Ventana de 24 h (standard messaging window)**: solo se puede responder libremente dentro
  de las 24 h desde la última interacción de la persona; cada mensaje suyo la reinicia.
  Fuera de ventana: tag `HUMAN_AGENT` (humano, hasta 7 días, requiere permiso aprobado),
  utility/marketing messages u opt-ins. Los tags `CONFIRMED_EVENT_UPDATE`, `ACCOUNT_UPDATE`
  y `POST_PURCHASE_UPDATE` **se retiraron el 27 abr 2026** (error 100): no usarlos para
  recordatorios de cita. → **Recordatorios proactivos por Messenger fuera de 24 h no son
  viables por la vía normal: el canal de recordatorios es Resend (correo).**
- **Permisos/revisión**: `pages_messaging` (depende de `pages_manage_metadata` y
  `pages_show_list`). Con Standard Access / app en desarrollo solo conversan usuarios con rol
  en la app (admin/dev/tester). Para pacientes reales se requiere **Advanced Access vía
  App Review** + verificación del negocio + política de privacidad y screencast por permiso.
  Esto es un trámite con tiempos de Meta: planearlo en fase 2, no prometer fecha.
- Identidad: PSID por Página; no es el ID de Facebook de la persona ni sirve entre Páginas.
- **Guardrails en el webhook con la IA apagada (código actual):**
  `detectGuardrail` se evalúa antes de mirar si la IA está activa, así que
  emergencia → mensaje seguro 911/urgencias y clínico duro → derivación a
  consulta **también con `ai-settings.enabled=false` y sin clave DeepSeek**,
  sin pasar por el modelo; ambos pausan la IA de esa conversación
  (`ai_paused=1`, `status='pending'`) para escalar a humano. El envío sigue
  guardado por ventana 24 h/token y en demo queda `test_logged`.
- **Redacción de eco parcial (Messenger):** `redactDetail` redacta en
  `detail`/logs/DB los secretos exactos y URL-encoded, `Bearer`/`token=`,
  correos, números de 7+ dígitos seguidos o agrupados, y cada fragmento de
  3+ caracteres del aviso enviado como palabra completa sin importar
  acentos (eco parcial de nombre/teléfono/folio); sobre-redactar en
  `detail` es aceptable, filtrar a la paciente no.
- Fuentes consultadas (secundarias, verificar en Meta): 
  https://hookdeck.com/webhooks/platforms/guide-to-facebook-messenger-webhooks-features-and-best-practices ·
  https://www.conferbot.com/limits/messenger · https://monochat.ai/blog/messenger-24-hour-rule-message-tags

## 7. Resend (correo transaccional)
- Envío: `POST https://api.resend.com/emails` con `Authorization: Bearer <RESEND_API_KEY>`,
  `from` de **dominio verificado** (SPF/DKIM), `to`, `subject`, `html`/`text`.
  Batch: `POST /emails/batch`, hasta 100 correos/llamada.
- **Idempotencia**: header `Idempotency-Key` (≤256 caracteres, formato sugerido
  `<evento>/<entidad-id>`), retenida **24 h**: reintentos del Cron no duplican correos.
- Free: **3,000 correos/mes, 100/día**, 3 dominios. Rate limit inicial **10 req/s por equipo**
  (no por llave). Retención de datos 30 días. Pro: $20/mes, 50k/mes, sin límite diario.
- Implicación demo: sin dominio verificado solo se puede probar a direcciones permitidas;
  el adaptador sin llave registra en `notification_logs` como `skipped/demo`.
- **Estado:** cuenta de Resend abierta (2026-12-07) **sin clave cargada y sin dominio
  verificado**: no hay envío real que afirmar. `reply_to` está **retirado/no usado**:
  ningún correo lo lleva y solo podría reintroducirse con autorización explícita
  de Pandito que fije dirección y alcance, antes de cualquier envío real. El
  correo de contacto **`ginecologiaintegralgto@gmail.com`** es solo contacto
  visible/cuerpo: **nunca remitente (`from`) ni `reply_to`**.
- Fuentes: https://resend.com/docs/knowledge-base/account-quotas-and-limits ·
  https://resend.com/pricing · https://Resend.com/docs/dashboard/emails/idempotency-keys ·
  https://resend.com/docs/api-reference/emails/send-batch-emails

## 8. Google Calendar API v3 — espejo opcional aprobado
- **Estado:** el espejo sobre el calendario **primary no está conectado** (en v1
  solo `primary`, sin selector): no se afirma OAuth hecho, token guardado,
  `calendarId` vinculado ni evento espejado alguno. Lo de esta sección es la
  investigación del espejo aprobado, pendiente de conexión. La **agenda real**
  ya tiene ocupación frecuente de **30 + 10** y **algunas citas de 40 min**;
  hasta conectar **y sincronizar**, nada de eso bloquea y la **disponibilidad
  demo es de ejemplo**, no agenda real.
- Base: `https://www.googleapis.com/calendar/v3`. Métodos previstos (espejo no conectado):
  `POST /freeBusy` (ocupado/libre sin ver títulos), `POST /calendars/{calendarId}/events`
  (insert), `PATCH .../events/{eventId}`, `DELETE .../events/{eventId}`,
  `GET .../events` (sync incremental con `syncToken` si hace falta).
- **Scopes mínimos** (pedir el más estrecho):
  - Solo bloquear por ocupado: `https://www.googleapis.com/auth/calendar.freebusy`
    o `.../calendar.events.freebusy`.
  - Espejo completo (crear/editar/borrar la copia): `https://www.googleapis.com/auth/calendar.events`
    (ver y editar eventos de todos sus calendarios). Evitar `.../auth/calendar`
    (permite compartir/borrar calendarios: excesivo).
  - Opcional para elegir calendario: `.../auth/calendar.calendarlist.readonly`.
- Son **scopes sensibles**: app pública requiere **verificación OAuth de Google**
  (justificación + video; Google indica hasta ~10 días para scopes sensibles) salvo excepción
  (uso interno/testing/pocos usuarios). En demo: modo testing con usuarios de prueba.
- **Cuotas** (dic 2026): **10,000 req/min por proyecto, 600 req/min por usuario/proyecto**;
  umbral de facturación 1,000,000 req/día/proyecto. Desde 24 nov 2026 hay tiers
  Standard/Scaled; desde 1 abr 2027 el Scaled cobra tras la asignación diaria sin cargo.
  Para un consultorio es holgadísimo si se cachea freebusy y no se hace polling agresivo.
  Errores de cuota: 403/429 `usageLimits` → backoff exponencial con jitter.
- **Idempotencia del espejo**: guardar `google_event_id` + `google_calendar_id` en la cita;
  además `extendedProperties.private = { pandito_appointment_id, tenant_id }` en el evento
  (buscable vía `privateExtendedProperty=...`) para recuperar el vínculo si se pierde el ID local.
  Insert con ID de evento determinista derivado de la cita es otra opción (formato restringido
  por Google: base32hex minúsculas); preferir extendedProperties + ID guardado.
- **Tokens**: OAuth 2.0 con `access_type=offline` + `prompt=consent` para obtener refresh token;
  guardar refresh/access **cifrados** en D1 (AES-GCM con llave en secreto de Worker, p. ej.
  `TOKEN_ENCRYPTION_KEY`), nunca en claro ni en logs. Revocación al desconectar.
- Fuentes: https://developers.google.com/workspace/calendar/api/auth ·
  https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query ·
  https://developers.google.com/workspace/calendar/api/v3/reference/events/insert ·
  https://developers.google.com/workspace/calendar/api/guides/extended-properties ·
  https://developers.google.com/workspace/calendar/api/guides/quotas ·
  https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification ·
  https://developers.google.com/identity/protocols/oauth2/scopes

## 9. Hallazgos clave para el coordinador
1. Free tier alcanza para demo; producción multi-consultorio exigiría decidir
   gasto (p. ej. Workers Paid, $5/mes) por CPU 10 ms y requests, pero **Workers
   Paid no está autorizado**: es riesgo/decisión futura de Pandito, no un hecho.
   D1 Free (500 MB/base, 100k escrituras/día) también se queda corto.
2. Deriva de versiones ya presente (Vite 8.4.1, Tailwind 4.3.5, FullCalendar 6.1.22 instalados
   vs rangos menores): fijar lockfile/`npm ci` antes de integrar agentes.
3. FullCalendar doc ya va en v7; el proyecto es v6: no copiar ejemplos v7.
4. DeepSeek: **`DEEPSEEK_MODEL` explícito válido manda**; sin var válida
   (vacía, legado retirado o basura) el default en código es
   **`deepseek-flash`**, nunca `deepseek-chat`; base `https://api.deepseek.com`
   sin `/v1`, thinking off para el bot (evita el requisito de reenviar
   `reasoning_content`).
5. Messenger: recordatorios fuera de 24 h **no** van por Messenger (tags retirados abr 2026);
   van por Resend. App Review de `pages_messaging` es requisito para pacientes reales.
6. Google Calendar: scope `calendar.events` (+ freebusy), verificación OAuth sensible,
   cuotas holgadas; espejo idempotente con `google_event_id` + extendedProperties.
7. Resend Free: 100 correos/día — suficiente demo, justo para producción con recordatorios.

## 10. Nota de estado — 2026-12-07 (cierre)

> Nota de seguimiento de esta misma fecha. **No se agregan fuentes nuevas**: todo lo de
> abajo reutiliza las fuentes ya citadas en §1–§8 (con la salvedad de §6: Messenger sigue
> corroborado por fuentes secundarias y debe verificarse en el App Dashboard de Meta
> antes de producción), la verificación local indicada en el primer punto y los
> resultados locales ya documentados en `docs/SMOKE.md` y `docs/REVIEW-BUNDLE.md`.
> **Alcance honesto de esta nota:** no afirma despliegue, no afirma repo publicado/
> commiteado y no afirma la suite completa final cerrada (ver último punto).

- **Versiones instaladas (verificadas hoy contra `package.json` + `node_modules`):**
  coinciden con la tabla de §1, sin cambios: react/react-dom 19.3.1, vite 8.4.1
  (declarado ^8.0.3), @vitejs/plugin-react 5.2.0, tailwindcss/@tailwindcss/vite 4.3.5
  (declarado ^4.2.2), typescript 5.9.3, hono 4.13.23, zod 4.6.7, lucide-react 1.88.0,
  @fullcalendar/* 6.1.22 (declarado ^6.1.15), vitest 5.1.2, wrangler 4.171.1,
  @cloudflare/workers-types 5.20261205.1. La deriva por rangos `^` sigue presente:
  vale la recomendación de §1 (lockfile commiteado + `npm ci`).
- **Build limpio, sin warnings (corrida del 2026-12-07, histórica):** `npm run build` (`tsc -b && vite build`)
  terminó en 0, sin warning de tamaño de chunk ni de chunks circulares, tras el code
  splitting documentado en `docs/REVIEW-BUNDLE.md` (ningún chunk supera 500 kB; el
  mayor es `fullcalendar`). No se subió `chunkSizeWarningLimit`: el warning desapareció
  por el split, no silenciándolo. Es el resultado de **esa corrida**: con cambios
  posteriores a esa corrida no valida el árbol actual ni sustituye la verificación de
  cierre sobre el árbol final.
- **Smoke: puerta de 15 pasos pendiente/congelada (2026-12-07):** la corrida completa
  histórica de `npm run smoke` en modo completo (D1 local temporal y aislada +
  migraciones + seed demo + `wrangler dev` local, sin datos reales y sin despliegue)
  terminó con exit `0` y `SMOKE OK: 14/14 pasos ok`, según `docs/SMOKE.md`, pero fue
  **anterior al endurecimiento** del script (health exige `demo:true`, limpieza por
  señales, denominador fijo, contacto/flags demo, reagendar por manage token y llaves
  externas vacías). Es un resultado **histórico**: no valida el árbol actual ni cuenta
  como puerta vigente superada. La puerta vigente es la del script endurecido, con
  denominador fijo de **15 pasos** (3 de preparación + 12 comprobaciones de API), y
  queda **pendiente/congelada**: solo se cierra re-corriendo el modo completo desde cero
  sobre el árbol congelado/final y obteniendo `SMOKE OK: 15/15 pasos ok` con exit `0`,
  registrado en `docs/SMOKE.md`. Una corrida `--base-url` (solo las 12 comprobaciones
  de API, máximo `12/12`) no sustituye esa puerta.
- **Frentes de tests en verde (histórico), sin afirmar suite completa final
  ni cifra vigente:** los frentes de tests revisados por separado se
  reportaron en verde en sus corridas del 2026-12-07. Es un resultado
  **histórico de esas corridas**: si el árbol se mueve, ninguna cifra de
  tests de ese día es vigente ni valida el árbol actual. Eso **no**
  equivale a declarar la suite completa final cerrada: la corrida completa
  de cierre debe hacerse y reportarse aparte, sobre el árbol congelado y
  con su resultado tal cual salga, antes de darla por verificada.
- **Foto real Dra. Blanca Carranza — recibida, no publicada:** Pandito entregó la foto
  real el 2026-12-07 para la página pública, con **consentimiento de
  uso/publicación por registrar**; al cierre de esta nota **no está publicada**
  en ningún lado (ni en la demo, ni en Facebook, ni subida a R2) y el archivo original
  vive fuera del árbol del proyecto. Cuando se publique, aplica lo de §2: versión ligera optimizada,
  **sin EXIF**, **sin alterar el rostro** (solo redimensionar/comprimir, nada de retoque
  ni IA) y **sin binario pesado en GitHub**; editable vía R2 + `photo_url` en D1, o
  asset ligero en el build como interino de demo si R2 no está activo. No se afirma
  ninguna subida ni publicación hecha. Además, el manejo de la foto **ya está en
  código, sin publicar**: **4 variantes**
  en `public/images/`, opción de **quitarla** de forma explícita (`''`/`null` =
  mostrar iniciales, tombstone) y **seed tombstone** pensado para que re-ejecutar el
  seed **no resucita** una foto quitada; sin despliegue no hay verificación en vivo.
- **Demo `noindex,nofollow` — ya en código, sin publicar:** el
  `index.html` actual ya trae `noindex,nofollow` (y `public/offline.html` también
  trae `noindex,nofollow`) para que la demo quede fuera de buscadores, pero
  **sin publicar no se afirma como verificado en vivo**: sin despliegue ni
  URL (ver último punto) no hay respuesta pública que verificar. Tras un
  eventual despliegue hay que verificarlo en la respuesta servida
  antes de compartir cualquier URL. Se retira **solo en producción validada**;
  mientras sea demo se mantiene.
- **Turnstile — llaves juntas:** sitekey y secret se cargan **juntas** o ninguna (§2);
  al cierre no se afirma ninguna cargada ni la protección activa.
- **Messenger solo — ventana de 24 h:** Messenger sigue siendo el **único canal de
  mensajería automatizada** (con correo Resend para avisos); sin cambio respecto a §6. Respuesta libre solo dentro
  de las 24 h desde la última interacción de la persona (cada mensaje suyo la reinicia);
  fuera de ventana no hay vía normal para recordatorios proactivos (tags
  `CONFIRMED_EVENT_UPDATE`/`ACCOUNT_UPDATE`/`POST_PURCHASE_UPDATE` retirados el 27 abr
  2026), así que los recordatorios van por correo Resend. Para pacientes reales sigue
  pendiente el **App Review** de `pages_messaging` (Advanced Access, con verificación
  del negocio, política de privacidad y screencast por permiso, §6): con Standard
  Access / app en desarrollo solo conversan usuarios con rol en la app, así que no se
  promete fecha de salida a pacientes reales hasta que Meta apruebe.
- **DeepSeek — cuenta abierta y con saldo, sin clave cargada; apagado en demo, cero
  fetch; minimización:** la cuenta de DeepSeek ya está abierta a nombre de Pandito
  (2026-12-07) y con saldo, pero **sin `DEEPSEEK_API_KEY` cargada**, así que
  sigue en modo prueba y **apagado** en la demo, con **cero fetch saliente** hacia su API;
  la minimización sigue sin cambio respecto a §5 para cuando se active. Base OpenAI-compatible
  `https://api.deepseek.com` (sin `/v1`); **`DEEPSEEK_MODEL` explícito válido
  manda** y, sin var válida —vacía, legado retirado
  (`deepseek-chat`/`deepseek-reasoner`) o basura—, el default en código ya es
  **`deepseek-flash`**, nunca `deepseek-chat`; thinking
  desactivado para el bot de citas. Minimización estricta: a la API solo va el
  contexto mínimo necesario (servicios, horarios y FAQ del tenant) y herramientas
  acotadas validadas en servidor; **nunca** expedientes, diagnósticos ni datos
  sensibles, y la IA no escribe directo en D1 — toda acción con efecto pasa por el
  mismo motor de reservas y su validación en servidor.
- **Resend — cuenta abierta, modo prueba:** Pandito ya abrió la cuenta de Resend
  (2026-12-07), pero **sin clave cargada y sin dominio verificado**; por tanto sigue en
  **modo prueba**, sin envío real de producción. Sin cambio respecto a §7: Free 3,000
  correos/mes y 100/día; para enviar en serio el `from` debe ser de un **dominio/
  remitente verificado** (SPF/DKIM), sin eso solo se prueba a direcciones permitidas
  y el adaptador sin llave registra `skipped/demo`. La clave, cuando se cargue, va por
  flujo seguro (secreto de Worker), nunca por chat ni en el repo. `Idempotency-Key`
  retenida 24 h para que los reintentos del Cron no dupliquen correos. `reply_to`
  está **retirado/no usado**: ningún correo lo lleva y solo podría reintroducirse
  con autorización explícita de Pandito que fije dirección y alcance, antes de
  cualquier envío real.
- **DeepSeek / Google Calendar / Messenger / Resend — cero salidas en demo o con
  señales contradictorias (cron incluido), salvo Turnstile:** en ese estado **no hay
  llamadas salientes reales** a DeepSeek (**apagado, cero fetch**), Google Calendar,
  Messenger ni Resend, y **el cron hace cero salidas a Google** (ni freeBusy, ni
  tokens, ni eventos espejo). **Única excepción:** si hay `TURNSTILE_SECRET_KEY`
  configurado, la reserva pública sí hace la llamada `siteverify` a Cloudflare
  aunque sea demo/contradictorio (sin secret se omite; hoy no se afirma secret
  cargado):
  sin credenciales de producción cargadas, esos adaptadores quedan en modo
  prueba/documentado y no envían mensajes, no consultan agendas ajenas ni llaman a
  la API de IA. Activar cualquiera de los tres requiere su credencial, su revisión
  (App Review de Meta, verificación OAuth de Google, §6/§8) y una verificación
  aparte; nada de eso se afirma hecho aquí.
- **Workers CPU + PBKDF2 (riesgo residual):** el límite Free sigue siendo **10 ms
  CPU/invocación** (§2) y el código usa PBKDF2-HMAC-SHA256 con **100,000 iteraciones**
  (`worker/auth/password.ts`), por debajo de las **600,000 iteraciones** que
  recomienda OWASP para PBKDF2-HMAC-SHA256. Es un **riesgo residual aceptado solo
  para la demo**, no una configuración de producción: es el punto de CPU más pesado
  del Worker y subir a 600k multiplica ese costo, así que hay que **medirlo en el
  entorno real de Workers** antes de producción y decidir ahí —**Workers Paid
  no está autorizado hoy**; sería gasto futuro por autorizar (p. ej. $5 USD/mes,
  §2)— cómo acercarse a la recomendación OWASP sin reventar el límite de
  CPU. No bajar iteraciones a ciegas debilitando el hash, ni afirmar que 100k cumple
  OWASP.
- **Google Calendar — espejo primary no conectado; freeBusy solo intervalos:** el
  espejo sobre el calendario **primary no está conectado** (sin OAuth, token ni
  `calendarId` vinculado que afirmar); el resto sigue sin cambio respecto a §8.
  `POST /freeBusy` devuelve **solo intervalos ocupado/libre**, sin títulos ni detalle
  de eventos: alcanza para bloquear horarios y es lo mínimo que se debe leer de la
  agenda ajena. Para solo eso basta el scope `calendar.freebusy` (o
  `calendar.events.freebusy`); el espejo completo (crear/editar/borrar la copia)
  requiere `calendar.events`. Evitar el scope amplio `calendar`. Son scopes
  sensibles: app pública requiere verificación OAuth de Google; en demo, modo
  testing con usuarios de prueba. D1 sigue siendo la fuente de verdad; Google es
  solo espejo opcional, nunca el motor de reservas.
- **Teléfono de contacto visible / WhatsApp:** la **automatización por WhatsApp** sigue
  **fuera de alcance** por orden de Pandito: no se construye cliente, plantillas, webhook
  ni canal de automatización de WhatsApp, y la automatización de mensajería sigue siendo
  solo Messenger + correo Resend. El teléfono del consultorio **956 509 1964** es la
  excepción autorizada (2026-12-07) como **contacto público visible** con enlaces
  `tel:`/`wa.me` para contacto manual; mostrarlo no habilita WhatsApp Cloud API ni
  atención automatizada por ese número, y no se afirma que ya esté publicado en la
  página de Facebook.
- **`configured` / `automations` / despacho (4 vías):** `configured` =
  **puede operar de verdad** (credencial utilizable + remitente/token según
  proveedor y sin demo/contradicción); el techo del panel es
  **`configured_not_verified`**, nunca «conectado» ni verificado en vivo.
  **Las 4 vías —admin, reserva pública, manage público y DeepSeek— leen
  `settings.automations`** (snapshot justo antes de crear/mutar), **filtran
  pre-batch** (apagado/fuera de canal ni nace `pending`; cancelación/
  reagendado transaccionales siempre pasan) **y despachan de inmediato** los
  jobs vencidos de la cita tras el commit; el cron de 15 min es la red de
  seguridad y no re-lee `automations`. **Manage pre-lectura:** mínima por
  hash del token (tenant del snapshot, cita del despacho al cancelar, no-op
  del reagendado; booking re-resuelve y manda); si la pre-lectura falla,
  cancelar va sin filtro ni despacho inmediato y reagendar sin filtro
  (despacha con el id de la respuesta salvo no-op), cubierto por el cron en
  ≤15 min. En demo/contradicción todo despacho cae a `test_logged` con cero
  salidas. Service worker **v6** en código, sin publicar (§3); guardrails de
  emergencia/clínico del webhook activos **con la IA apagada** y redacción
  de **eco parcial** de Messenger en `detail` (§6).
- **Privacidad / foto / gasto:** aviso de privacidad **plantilla** (texto demo
  editable), **sin cumplimiento normativo declarado**; consentimiento de
  publicación de la foto real **por registrar**; **Workers Paid no autorizado**
  (límites free tier y PBKDF2/CPU = riesgo documentado, arriba).
- **Health — bindings utilizables en forma:** `GET /api/health` reporta
  `db`/`media`/`assets` solo como booleanos de binding presente y utilizable en
  forma (métodos esperados como funciones), con 503 si alguno falta o no es
  utilizable en forma; sin ping a D1 ni operaciones contra R2/ASSETS, así que
  no afirma readiness ni despliegue.
- **Sin repo GitHub ni despliegue Cloudflare verificados y sin URL aún:** el manifiesto para GitHub es solo
  un **conteo histórico, no final y sin cifra vigente**, a **recontar y regenerar
  en el árbol congelado** al momento de subir (sin reutilizar ninguna cifra
  previa como vigente), y al cierre de esta nota **todavía no hay repo GitHub
  verificado** (sin commit/push verificados que se pueda afirmar), **ni
  despliegue Cloudflare verificado** (ningún Worker publicado ni datos remotos que lo prueben), **ni URL**
  pública que compartir, ni **suite completa final** en verde afirmable, ni la foto
  real de la doctora publicada/subida.
  Build limpio, smoke local 14/14 **histórico (anterior al endurecimiento; la puerta
  vigente de 15 pasos sigue pendiente/congelada)** y frentes de tests en verde son
  resultados locales del 2026-12-07 en los términos acotados de arriba; cualquier
  afirmación posterior de repo, despliegue, URL, suite completa, puerta de smoke de 15
  superada, foto real publicada o Turnstile activo requiere su propia verificación y
  reporte sobre el árbol final (el `noindex,nofollow` de la demo ya está en código,
  sin publicar, arriba, y se retira solo en
  producción validada). Resumen de estado al cierre: **Messenger
  solo** como mensajería automatizada; **DeepSeek con cuenta abierta a nombre de
  Pandito y con saldo, sin `DEEPSEEK_API_KEY` cargada, en prueba/apagado en
  demo, cero fetch**; **Resend con cuenta abierta, sin clave ni dominio
  verificado** y `reply_to` **retirado/no usado** hasta autorización explícita;
  **Google Calendar solo como espejo opcional (primary) no conectado** (D1 es la
  fuente de verdad) y **cron demo con cero salidas a Google**; **health con
  bindings utilizables en forma, sin readiness**; **Turnstile con llaves juntas**,
  ninguna afirmada cargada (y `siteverify` como única salida externa posible en
  demo/contradicción si hubiera secret);   **foto ya en código, sin publicar (4 variantes en `public/images/` /
  quitar explícito `''`/`null` = iniciales, tombstone / seed tombstone pensado para
  que el re-seed no resucita; R2 `MEDIA` solo declarado, sin rutas de subida/servido)**
  e **index de la demo con `noindex,nofollow` ya en código, sin publicar,
  a retirar solo en producción validada**; **smoke 14/14 histórico y puerta de 15/15 pendiente**; manifiesto para GitHub
  solo como conteo histórico no final, sin cifra vigente y a recontar en el árbol congelado; **sin suite completa final afirmada**; y
  **sin repo GitHub ni despliegue Cloudflare verificados y sin URL**.
