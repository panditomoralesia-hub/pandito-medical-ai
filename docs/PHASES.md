# Fases — estado honesto

Actualizado: 2026-12-07 (cierre por frentes).

Leyenda: **Hecho** = código presente en el árbol local en demo (sin
afirmar suite ni build finales; ver puerta final) · **Adaptador** =
código presente pero **sin poder
operar hoy** (`configured:false`, estado `not_configured`/`disconnected`
según el proveedor, fail-closed; falta credencial utilizable y
validación real, y en demo/contradicción tampoco operaría aunque la
hubiera, salvo Turnstile) · **Falta** = no construido todavía.

**Semántica de estado (sincronizada con `CONTRACT.md`):** en el panel,
**`configured` = puede operar de verdad** con la regla fail-closed de
los motores, no «hay una variable/cuenta»: credencial de puros espacios
o con espacios internos no configura nada, la clave sola de Resend no
configura nada y Google exige sus 4 piezas. Como esa ruta nunca llama a
la API de nadie, el techo es **`configured_not_verified`**, jamás
«conectado» ni envío/conexión/saldo/dominio probados en vivo.

**Resumen honesto al cierre:** la Fase 1 es un **MVP local en demo, sin
pacientes reales**; las Fases 2 y 3 son solo **cimientos** (adaptadores
desactivados y base SaaS sin cobros). La **producción no está lista**:
nada de esto está validado con pacientes reales ni en producción, **no
se afirma cumplimiento normativo alguno** (el aviso de privacidad es
una **plantilla** pendiente de revisión), **Workers Paid no está
autorizado** y **no se afirma suite ni build final en verde**. La
**automatización es solo Messenger + Resend** (nada de WhatsApp Cloud
API): admin, reserva pública, manage público y recepcionista DeepSeek
leen `settings.automations`, filtran pre-batch (el aviso apagado o
fuera de canal ni nace `pending`) y despachan de inmediato; el cron de
15 min queda solo de red de seguridad (ver Fase 2). Tampoco hay **repo, commit, URL ni despliegue
verificados**: sin repo de GitHub creado/subido, sin commit remoto que
verificar, sin URL pública viva y sin deploy en Cloudflare confirmado.

## Fase 1 — MVP local (demo, sin pacientes reales): puerta final pendiente

| Pieza | Estado | Nota |
| --- | --- | --- |
| Sitio público por slug + reserva en línea | Hecho (demo) | Disponibilidad en servidor, anti-sobreposición atómica con celdas de 5 min `UNIQUE` (candidatos del chequeo cada 40 min); **la disponibilidad de la demo es solo de ejemplo, no real** (sin espejo de Google conectado). El `index` de la demo lleva **`noindex,nofollow` verificado en código** (sin repo/deploy/URL) |
| Cancelar/reagendar con enlace personal, lista de espera | Hecho (demo) | Token por cita. El manage público lee el snapshot de `settings.automations` del tenant de la cita, filtra con `notificationJobFilter` antes del batch y despacha de inmediato tras cancelar/reagendar (salvo reagendado no-op); ver Fase 2 |
| Panel: dashboard, agenda/calendario, citas, pacientes, servicios, horarios, bloqueos, editor de sitio, sistema | Hecho (demo) | Roles base y aislamiento por tenant |
| Foto de la doctora + editor/settings | Hecho (demo, local) | **4 variantes** optimizadas sin EXIF en `public/images/`: `dra-blanca-carranza-900x1100.webp` (~49 KB, principal), `dra-blanca-carranza-720x880.webp` (~35 KB, móvil), `dra-blanca-carranza-900x1100.jpg` (~111 KB, respaldo) y `dra-blanca-carranza-720x880.jpg` (~76 KB, respaldo móvil). En local/build la pública las serviría same-origin con `<picture>` (WebP 720/900 + JPG 720/900) cuando la foto configurada es la principal demo (hoy sin publicar: no hay servido público); si falta o falla, cae a iniciales. El editor de sitio edita `settings.site.doctorPhotoUrl` (ruta `/images/…` o URL `https://…`; vacío explícito = sin foto/iniciales) y **no sube archivos**: solo guarda la referencia. Precedencia: `settings.site.doctorPhotoUrl` válido > `doctors.photo_url` > fallback demo solo sin settings/API en el tenant demo; el seed enlaza la principal en ambos campos solo si están vacíos/ausentes, sin pisar una foto puesta por el admin, y trae **tombstone corregido: re-sembrar (re-seed) no resucita** una foto quitada explícitamente (quitar explícito = iniciales). En D1/seed solo va la URL/ruta, nunca binario ni base64, y la foto original/flyer no vive en el árbol. Cobertura en `tests/qa-photo.test.ts`, sin afirmar corrida final. **Sin publicar ni desplegar, con consentimiento de uso/publicación por registrar**: aún no verificada en URL viva; entrará al build (`public/` → `dist/images/`) en la corrida de la puerta final. **R2 es futuro**: el binding `MEDIA` está declarado, pero hoy no hay subida ni servido de objetos ni foto en R2; migrar será implementar eso y apuntar `doctorPhotoUrl` a la URL `https://` servida, sin asumir bucket público |
| Pagos/finanzas internos (centavos enteros) | Hecho (demo) | Registro manual; **sin pasarela, sin cobros reales, sin exportación (export) y sin filtros en servidor** |
| Cron de recordatorios (15 min) | Hecho (demo) | Solo red de seguridad: procesa jobs vencidos que queden `pending`; admin, reserva pública, manage público y DeepSeek leen `settings.automations`, filtran pre-batch y ya despachan de inmediato tras crear (admin/manage/DeepSeek también tras cancelar/reagendar); envío real depende de Messenger/Resend (adaptadores, hoy `test_logged` en demo) |
| PWA (manifest + service worker v6) | Hecho (demo) | **Service worker v6**; iconos locales presentes en `public/icons/` (4 PNG binarios + SVG); sin push y con la decisión de binarios para GitHub pendiente (ver puerta final) |
| Seed demo | Hecho | Idempotente (`INSERT OR IGNORE` + upserts guardados), **tombstone de foto corregido (re-seed no resucita la foto quitada)**, FK limpias; datos del primer consultorio reales en tenant demo etiquetado (`is_demo`), resto ficticio etiquetado; usuarios demo a cambiar/eliminar antes de cualquier uso real |
| Correo Resend (confirmación/recordatorios) | Adaptador en modo prueba (`configured:false` / `not_configured`) | Cuenta Resend abierta a nombre de Pandito, pero **sin `RESEND_API_KEY` cargada ni dominio verificado** (la clave sola tampoco configuraría: exige remitente de dominio propio y sin demo); `reply_to` **retirado y no usado** hasta autorización explícita, y el correo de contacto solo en cuerpo/contacto, nunca remitente ni `reply_to`; ver Fase 2 |
| Mark-read / validaciones de settings | Hecho (demo) / reportado | Sí existe `POST /api/admin/conversations/:id/mark-read`, **idempotente y tenant-scoped**; la UI **no** lo llama y limpia el no leído por `GET /api/admin/conversations/:id/messages`, lectura que marca la conversación como leída (**excepción documentada**). API: set exacto de **62 rutas método+ruta** fijado en `CONTRACT.md` y `tests/qa-api-contract.test.ts`. Validaciones de settings **reportadas**; pendientes de la puerta final, sin afirmar suite final |
| Turnstile en reserva pública | Adaptador, sin llaves (`not_configured`) | `configured` exige **ambas** llaves tras recortar (`TURNSTILE_SECRET_KEY` + `TURNSTILE_SITE_KEY`), techo `configured_not_verified`, también en demo: es la **única excepción al freno demo** (con secret, reservar/waitlist sí llaman a `siteverify` en demo/contradicción). Hoy sin llaves: sin llamada ni exigencia de token. Secret sin site key reportaría `not_configured` pero **bloquearía** la reserva (exige token sin widget que resolver); solo site key expone el widget sin exigir token |
| MFA (TOTP) | **No expuesto** | Existe la librería TOTP y las columnas `mfa_secret`/`mfa_enabled`, pero **no hay endpoints de enrolamiento/verificación ni paso MFA en el login** (fail-closed: `mfa_enabled=1` recibe 403 `mfa_not_available`); no prometer MFA hasta completar ese flujo (ver `docs/SECURITY-PRIVACY.md`) |

### Evidencia de pruebas por frentes (2026-12-07)

Trabajo reportado por los frentes de cierre, **sin cifras vigentes de
tests que citar**: cualquier conteo por frente caduca si el árbol
cambia y **todavía no** es la suite completa corrida de una sola vez
(ver puerta final abajo). Lo único numérico que se conserva es el
smoke histórico y la puerta pendiente:

| Frente | Resultado |
| --- | --- |
| Booking / auth / Google (rutas y espejo) | Reportado por frente; sin cifra vigente citada |
| Pública / contacto / precio / prohibidos / secretos / esquema | Reportado por frente; sin cifra vigente citada |
| DeepSeek (asistente, guardrails, tools) | Reportado por frente; sin cifra vigente citada |
| Notificaciones / Resend / integraciones | Reportado por frente; sin cifra vigente citada |
| Seed | Idempotente, FK limpias; tombstone de foto corregido (re-seed no resucita) |
| Mark-read / contrato API / validaciones settings | `POST /api/admin/conversations/:id/mark-read` idempotente y tenant-scoped; la UI limpia el no leído por `GET /api/admin/conversations/:id/messages` (excepción documentada, sin llamar ambos). Set exacto de **62 rutas método+ruta** en contrato/tests; validaciones reportadas por frentes (sin corrida final que las cierre ni suite/build finales afirmables) |
| Smoke local completo (`npm run smoke`, 2026-12-07) | **14/14, exit 0 — histórico, anterior al endurecimiento**; no valida el árbol actual ni cuenta como puerta superada |
| Smoke nuevo endurecido (script de **15 pasos**: 3 de preparación + 12 de API) | **Puerta pendiente/congelada**: aún sin corrida completa registrada sobre el árbol congelado; debe imprimir `SMOKE OK: 15/15 pasos ok` con exit `0` (un `--base-url` 12/12 no la sustituye; ver `docs/SMOKE.md`) |

### Puerta final de Fase 1 — PENDIENTE

Aún falta, en este orden, antes de dar la demo por cerrada:

1. **Re-corrida del smoke nuevo en árbol congelado**: el script
   endurecido es de **15 pasos** (3 de preparación + 12 comprobaciones
   de API) y su puerta está **pendiente/congelada**, sin corrida completa
   registrada; debe imprimir `SMOKE OK: 15/15 pasos ok` con exit `0`
   sobre el árbol congelado. El **14/14 es histórico, anterior al
   endurecimiento**, y no cuenta como puerta superada; un `--base-url`
   12/12 tampoco la sustituye.
2. **Suite completa** de tests en una sola corrida (`npm test`) sobre
   el árbol congelado. **No se afirma suite final en verde**: los
   resultados por frentes de arriba no equivalen a esa corrida.
3. **Build** (`npm run build`: typecheck + Vite) sobre el árbol
   congelado. **No se afirma build final en verde** hasta registrar esa
   corrida; ningún build local anterior implica bundle desplegado.
4. **Despliegue demo** en Cloudflare: hoy `wrangler.jsonc` sigue con
   `database_id: "REPLACE_AFTER_CREATE"`, así que **no hay despliegue
   ni URL pública verificados** todavía; falta crear D1/R2,
   migraciones, seed y secretos de demo, y verificar la URL en vivo
   recién entonces. En la demo la foto de la doctora va same-origin
   desde el build (`public/images/` → `dist/images/`, las **4
   variantes** WebP/JPG 900×1100 y 720×880) y no depende de objetos
   en R2: hay que verificar en ese build/despliegue que `dist/images/`
   trae las 4 y que la foto se ve en la pública. **R2 (`MEDIA`) es
   futuro** para media editable: hoy no hay subida admin ni servido
   de objetos, y migrar la foto a R2 será posterior, cambiando
   `settings.site.doctorPhotoUrl` a la URL `https://` servida.
5. **GitHub (repo privado)**: **sin repo creado/subido y sin commit
   remoto que verificar**; manifiesto local **sin cifra vigente:
   generarlo y recontarlo sobre el árbol congelado antes de cualquier
   push; los 8 binarios son estables y su decisión sigue pendiente**.
   Bloqueos previos al primer push:
   (a) **binarios**: son **8 binarios** en el árbol —los 4 PNG de
   iconos PWA (`public/icons/`) y las **4 variantes de la foto**
   (`public/images/`: 2 WebP + 2 JPG)— y ninguno entra en el snapshot
   UTF-8 del conector; hay que decidir con Pandito si se
   omiten/regeneran o se suben por otra vía, nunca omitirlos en
   silencio (si la foto se omite, la pública cae a iniciales hasta
   servirla por otra ruta, p. ej. R2 futuro); y (b) **datos de
   negocio**: nombre de la doctora, dirección, correo del consultorio
   y la propia foto optimizada están embebidos en código/docs/activos
   como contenido del producto; falta confirmar que esos
   identificadores y la foto pueden vivir en el repo **privado** o
   redactarlos/servirlos fuera antes del primer push (excepción ya
   confirmada: el teléfono `956 509 1964` es contacto visible
   autorizado; la foto original/flyer nunca sube). Solo suben código,
   migraciones, configuración no sensible, pruebas y documentación ya
   revisados; nunca secretos, exportaciones D1, datos personales,
   respaldos operativos ni binarios/datos de negocio sin autorizar.

## Fase 2 — Messenger + DeepSeek + Resend + Google espejo: cimientos, adaptadores desactivados

Todo el código de integración existe, pero **ningún proveedor está
conectado ni puede operar hoy** (`configured:false` en todos):
Messenger, Google y Turnstile están **sin credenciales/llaves** y cada
adaptador queda desactivado y fail-closed (no envía, no publica, no
finge envío). **Freno demo:** en demo explícita (`DEMO_MODE='true'` o
`APP_ENV='demo'`, sin señal negativa) o contradicción (señal positiva y
negativa a la vez) hay **cero salidas externas de Messenger, Resend,
DeepSeek y Google** aunque existieran tokens/claves/conexión guardada
(`test_logged`, nunca `sent`/`synced` fingidos; en Google tampoco hay
freeBusy ni OAuth), con **Turnstile como única excepción** (con secret
sí llama a `siteverify` en demo). Sin ninguna señal demo no hay freno:
con credenciales válidas actuarían como producción. Y aun pudiendo
operar, el panel solo llegaría a `configured_not_verified`, nunca
«conectado». La **IA está apagada** (`ai-settings.enabled = false` en el
seed) y el **espejo opcional de Google Calendar está desconectado**.
**DeepSeek y Resend tienen cuenta abierta a nombre de Pandito**, pero
ambos adaptadores siguen en **modo prueba**: DeepSeek **ya con saldo,
pero sin clave cargada** (IA apagada) y Resend sin
`RESEND_API_KEY` cargada ni dominio verificado, así que no envía correo
real; el `reply_to` de Resend está **retirado y no se usa** hasta
autorización explícita, y el correo de contacto solo va en
cuerpo/contacto, nunca como remitente ni `reply_to`. La disponibilidad que muestra la demo
es **solo de ejemplo**, no la agenda real.

| Pieza | Estado | Nota |
| --- | --- | --- |
| Webhook Messenger (verificación + firma) | Adaptador desactivado, sin credenciales (`configured:false` / `disconnected`) | Sin `META_VERIFY_TOKEN`/`META_APP_SECRET` rechaza (fail-closed); falta app Meta, token de página y App Review. `configured` exigiría token de página utilizable (sin espacios internos) y sin demo/contradicción, techo `configured_not_verified` (no verifica token/PSID/ventana de 24 h); token presente pero frenado por demo → `not_configured` con el motivo. Conversaciones en panel, pausa/reanudar IA y respuesta manual existen en demo, sin tráfico real |
| Asistente DeepSeek + base de conocimiento + ajustes | Adaptador en prueba, **IA apagada** (`configured:false` / `not_configured`) | **Cuenta DeepSeek abierta a nombre de Pandito, ya con saldo pero sin clave cargada: no conectada**; modelo por defecto de panel y motor `deepseek-flash` (los retirados `deepseek-chat`/`deepseek-reasoner` se normalizan a ese default; sin clave y con IA apagada no se llama a la API); falta cargar `DEEPSEEK_API_KEY` utilizable por flujo seguro y salir de demo para llegar, como techo, a `configured_not_verified` (conexión/saldo sin verificar en vivo, sin gastar saldo). KB/FAQ/`ai-settings` sembrados con la oferta principal; sin datos sensibles a DeepSeek, no diagnostica |
| Correo Resend (confirmación/recordatorios) | Adaptador en modo prueba (`configured:false` / `not_configured`) | **Cuenta Resend abierta a nombre de Pandito**, pero **sin `RESEND_API_KEY` cargada ni dominio verificado** (falta también `RESEND_FROM_EMAIL`); la clave sola no configuraría nada: `configured` exige clave utilizable + remitente de **dominio propio** válido (Gmail/`onboarding@resend.dev` no sirven) + sin demo/contradicción, techo `configured_not_verified` (dominio por confirmar en vivo). Correo de contacto confirmado (`ginecologiaintegralgto@gmail.com`), pero solo va en cuerpo/contacto, nunca como remitente ni `reply_to`; `reply_to` **retirado y no usado** hasta autorización explícita. Sin eso el correo queda en log de prueba, **no se envía** |
| Google Calendar espejo opcional | Adaptador desactivado, sin credenciales (`configured:false`) | Aprobado 2026-12-07 como **espejo opcional no conectado**; agenda real verificada en solo lectura (ver abajo) pero OAuth sin conectar; no bloquea el MVP; **D1/plataforma = fuente de verdad** y, si se conecta, v1 usa solo el calendario `primary` de la cuenta conectada, sin selector. `configured` en el panel exigiría las **4 piezas** (`GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` + `GOOGLE_REDIRECT_URI` + `TOKEN_ENCRYPTION_KEY` ≥32) y sin demo/contradicción, techo `configured_not_verified` (no prueba redirect de este host ni conexión OAuth guardada; eso es `GET /api/admin/google/status`). Al conectar: freeBusy → `external_busy_slots` y bloqueo de candidatos de 40 min empalmados. Mientras tanto la demo solo muestra disponibilidad de ejemplo |
| Turnstile en reserva pública | Adaptador, sin llaves (`configured:false` / `not_configured`) | Ver Fase 1: ambas llaves recortadas para `configured_not_verified`, también en demo (única excepción al freno demo); secret sin site key bloquearía la reserva pese a reportar `not_configured` |
| Automatizaciones y plantillas | Hecho (demo) | **Admin, reserva pública, manage público y recepcionista DeepSeek leen `settings.automations`, filtran pre-batch y despachan de inmediato** los jobs vencidos de la cita tras crear (admin, manage y DeepSeek también tras cancelar/reagendar), sin esperar al cron de 15 min, que queda solo de red de seguridad. Pública, manage y creación vía DeepSeek filtran antes del batch con `BookingOptions.notificationJobFilter` (el aviso apagado o fuera de canal ni nace `pending` y el cron no puede reclamarlo entre commit y despacho); el admin filtra su plan de jobs por la misma regla antes de insertarlo. El replay idempotente de la reserva no re-despacha. Los avisos de cancelar/reagendar de DeepSeek y los recordatorios del reagendado manage se filtran por automations antes de encolarse (cancelación/reagendado en sí son transaccionales, sin interruptor); el manage lee el snapshot del tenant de la cita y despacha tras la mutación exitosa, salvo reagendado no-op (mismo horario, sin jobs nuevos); si la pre-lectura de la cita del enlace falla, cancelar va sin filtro ni despacho y reagendar sin filtro, con el cron de red. Envío real sujeto a conectar Messenger (ventana de 24 h) / Resend; hoy, en demo/sin credenciales, el despacho deja `test_logged` |
| WhatsApp (automatización) | **Fuera de alcance** | Orden expresa de Pandito (2026-12-07): **sin WhatsApp Cloud API**, cliente, rutas ni canal de automatización; la **automatización es solo Messenger + Resend** (Resend, adaptador de correo en modo prueba, hoy sin envío real). Excepción de contacto visible: teléfono autorizado `956 509 1964` con enlaces `wa.me`/`tel:` (contacto manual, no automatización) |

## Fase 3 — SaaS: solo cimientos, sin cobros ni producción

| Pieza | Estado | Nota |
| --- | --- | --- |
| Multitenant (esquema + aislamiento por tenant) | Hecho (demo) | Alta de consultorios hoy es manual/seed |
| Tabla de suscripciones | Cimiento | Solo fila demo `trial` en $0; sin lógica de cobro |
| Registro autoservicio de consultorios | Falta | Onboarding, verificación, dominios por tenant |
| Suscripciones y cobro a consultorios | Falta | **Sin pasarela y sin cobros reales**; no activar cobros sin autorización expresa |
| Roles/permisos finos y auditoría avanzada | Parcial | Roles base sí; permisos granulares no |
| Reportes avanzados / exportación contable | Falta | Solo resumen financiero básico; **finanzas sin exportación (export) y sin filtros en servidor** |
| App móvil nativa | Falta | PWA cubre el arranque |
| Expedientes clínicos | Fuera de alcance | No se construye sin revisión legal/clínica |

## Primer consultorio: Ginecología Integral Gto

Datos reales aportados por Pandito el 2026-12-07 (flyer del servicio).
Están **sembrados en el tenant demo etiquetado** (`tenant-demo`,
`is_demo`) para la demo; el resto del seed (pacientes, citas, usuarios,
plantillas) es ficticio y etiquetado. **No es un tenant de producción**
ni se toman reservas reales contra esta demo:

- **Dra. Blanca Carranza.**
- **Servicio estrella — Chequeo ginecológico completo: $1,200 MXN.** Precio
  **permanente, sin fecha de término** (confirmado 2026-12-07): no
  presentarlo como oferta por tiempo limitado. Es **editable en el panel
  admin** (Servicios); si se edita ahí, hay que actualizar sitio, KB, FAQ y
  respuestas de Messenger para que coincidan con el precio del admin.
  Es el servicio que más se llena y el que más pide la gente; es lo primero que
  debe ofrecer la recepcionista de Messenger. Incluye consulta,
  Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de
  mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico.
- **Foto real (recibida 2026-12-07):** activos optimizados sin EXIF ya en
  `public/images/`, en **4 variantes**: `dra-blanca-carranza-900x1100.webp`
  (principal), `dra-blanca-carranza-720x880.webp` (móvil),
  `dra-blanca-carranza-900x1100.jpg` (respaldo) y
  `dra-blanca-carranza-720x880.jpg` (respaldo móvil). Se enlaza por
  `settings.site.doctorPhotoUrl` y `doctors.photo_url` a la principal
  same-origin, editable en el editor de sitio (ruta `/images/…` o URL
  `https://…`, vacío = iniciales; el editor no sube archivos) y el seed no
  pisa una foto ya puesta por el admin. **No está publicada ni desplegada
  todavía y su consentimiento de uso/publicación está por registrar**
  (sin URL viva verificada) y la foto original/flyer no vive en
  el árbol ni sube a GitHub; las 4 variantes optimizadas son binarios con
  decisión pendiente para el repo privado (ver puerta final). **R2 es
  futuro**: hoy la foto se serviría desde el build same-origin; pasarla a
  R2 exige implementar subida/servido y cambiar la URL en settings.
- **Dirección:** Plaza de la Paz número 20, consultorio 14, segundo
  piso, Col. Centro, Guanajuato, Gto.
- **Horario:** lunes a viernes, primera cita **16:40**, última **20:00**;
  chequeo de **40 minutos** = **6 lugares al día** (16:40, 17:20, 18:00,
  18:40, 19:20, 20:00; la última termina 20:40).
- **Facebook:** página Ginecología Integral Gto, page_id `1121622451045438`,
  verificada 2026-12-07 casi vacía (categoría Médico(a); sin bio, teléfono,
  correo, dirección, horarios ni username publicados; no confundir con
  `@[username de otra página, descartado]`). El teléfono `956 509 1964`
  quedó autorizado como contacto visible (`wa.me`/`tel:`), sin afirmar
  que ya esté publicado en la página. Messenger **no está conectado** a la
  plataforma y sigue siendo el único canal de automatización.
- **Correo de contacto confirmado:** `ginecologiaintegralgto@gmail.com` (2026-12-07).
  Puede compartirse como contacto y solo puede ir en el
  **cuerpo/contacto** de un correo: **nunca como remitente ni como
  `reply_to`** (`reply_to` retirado y no usado hasta autorización
  explícita); el remitente futuro será de un dominio propio verificado
  en Resend.
- **Teléfono de contacto visible autorizado (2026-12-07): `956 509 1964`**, para mostrarse como contacto con enlaces `wa.me`/`tel:`. Es contacto manual visible; **la automatización es solo Messenger + Resend** (Resend, adaptador de correo en modo prueba, hoy sin envío real), sin WhatsApp Cloud API ni integración de WhatsApp.
- **Google Calendar:** solo espejo opcional; la plataforma es la fuente de
  verdad. Verificado en solo lectura el 2026-12-07: la cuenta
  `ginecologiaintegralgto@gmail.com` (Dra. Blanca Carranza) ya tiene agenda
  activa `DRA. CARRANZA-` en los calendarios **Dra.Blanca Carranza** y
  **GINECOLOGIA INTEGRAL**, lun–vie 16:40–20:40 (6 lugares). Ocupación real
  observada, sin nombres de pacientes (foto del momento, no en vivo):
  7 dic 6/6 (lleno), 8 dic 4, 9 dic 1, 10 dic 2, 11 dic 0, 14 dic 2,
  15–16 dic 0, 17 dic 1, 18 dic 0. Muchas citas existentes son de
  **30 min + 10 de separación** y algunas de 40 min. La conexión OAuth aún
  no se hace: falta que la doctora autorice con su cuenta en la pantalla
  oficial de Google (**nunca su contraseña en la plataforma**), con scopes
  `calendar.events` + `calendar.freebusy` y secretos `GOOGLE_CLIENT_ID`,
  `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` y `TOKEN_ENCRYPTION_KEY`
  (detalle en `docs/INTEGRATIONS-SETUP.md`). Al conectar, freeBusy importa
  los ocupados a `external_busy_slots` (solo intervalos, sin títulos ni
  nombres) y se bloquea todo candidato de 40 min empalmado, sin acortar el
  chequeo para aprovechar huecos de 30 min. **Mientras tanto la demo sin
  espejo no ofrece disponibilidad real, solo de ejemplo**, y no debe tomar
  reservas reales contra esa disponibilidad.

Estado honesto de adaptadores para este consultorio: Messenger,
Turnstile y Google Calendar son **adaptadores desactivados sin
credenciales/llaves** y el espejo opcional de Google (solo `primary`)
está desconectado; **DeepSeek y Resend tienen cuenta abierta a nombre
de Pandito**, pero sus adaptadores siguen en modo prueba: DeepSeek ya
con saldo pero sin clave cargada (IA apagada, default `deepseek-flash`)
y Resend sin `RESEND_API_KEY` cargada ni dominio verificado (`reply_to`
retirado y no usado hasta autorización explícita; correo de contacto
solo en cuerpo/contacto, nunca remitente ni `reply_to`). El panel
calcula `configured` como «puede operar de verdad» (fail-closed, con
freno demo/contradicción salvo Turnstile), no por presencia de una
variable ni por el seed: hoy todos reportan `configured:false`
(`not_configured`/`disconnected` según el proveedor) y el techo futuro
sería `configured_not_verified`. Ninguno está conectado ni
validado con tráfico real, la **IA está apagada**
(`ai-settings.enabled = false`), la disponibilidad de la demo es solo de
ejemplo y finanzas no tiene exportación ni filtros en servidor ni cobros
reales. La base de conocimiento, FAQ y
`ai-settings` ya están sembrados con el servicio estrella y los datos de
arriba, con el precio permanente de $1,200 MXN sin fecha de término
(editable en admin), con el correo de contacto confirmado, el teléfono autorizado
`956 509 1964` como contacto visible (`wa.me`/`tel:`; automatización solo
Messenger + Resend, nada de WhatsApp Cloud API) y sin inventar cédula.

**Pendientes:** puerta final de Fase 1 (re-corrida del smoke nuevo de
**15 pasos** en árbol congelado, puerta pendiente —el 14/14 es histórico
anterior al endurecimiento— + suite completa + build, **sin afirmar
suite ni build final en verde**, + despliegue demo + GitHub privado,
**sin repo, commit, URL ni deploy verificados** y con los bloqueos de
binarios —4 PNG de iconos + 4 variantes de foto en `public/images/`— y
datos de negocio antes del primer push; la foto aún sin publicar, sin
URL viva, con consentimiento por registrar y R2 solo como futuro), MFA
no expuesto (sin endpoints ni paso en el login), cédula profesional,
revisión del aviso de privacidad (hoy **plantilla**, sin cumplimiento
normativo declarado) y decisión sobre **Workers Paid (no autorizado)**,
cargar `RESEND_API_KEY` y verificar dominio para el remitente
de Resend (la cuenta ya está abierta a nombre de Pandito; el adaptador
sigue en modo prueba), credenciales
por proveedor —Messenger, Google y Turnstile sin credenciales/llaves;
DeepSeek con cuenta abierta ya con saldo, sin clave cargada, IA apagada
y default `deepseek-flash`— (incluida la autorización OAuth de la doctora para el espejo
opcional de Google Calendar, hoy desconectado, y validar freeBusy → `external_busy_slots` contra su
agenda real antes de ofrecer disponibilidad verdadera; hoy la demo solo
muestra disponibilidad de ejemplo), exportación y filtros en servidor
para finanzas (hoy sin ellos y sin cobros reales) y revisión
legal/privacidad. El correo de contacto y la existencia de la agenda en
Google Calendar ya están confirmados y no son pendientes; lo pendiente es
conectar el espejo. Mientras tanto solo existe la demo etiquetada y no se
publica nada en su página.

## Bloqueantes antes de producción con datos reales

**La producción no está lista.** Hoy solo hay un MVP local en demo sin
pacientes reales y cimientos de Fase 2/3; sin repo, commit, URL ni
despliegue verificados, sin suite ni build final en verde afirmables,
con la puerta del smoke nuevo de 15 pasos pendiente (el 14/14 es
histórico), con el manifiesto local **sin cifra vigente** (a generar/
recontar sobre el árbol congelado; **8 binarios estables**), con los
bloqueos de binarios (4 PNG de iconos + las 4 variantes WebP/JPG de la
foto en `public/images/`, aún sin publicar ni desplegar, con
**consentimiento de la foto por registrar** y R2 solo como futuro) y
datos de negocio para el repo privado de GitHub, con el aviso de
privacidad en **plantilla** (sin cumplimiento normativo declarado),
con **Workers Paid no autorizado** y con **MFA no expuesto** (librería
TOTP sin endpoints de enrolamiento/verificación ni paso en el login).

Ver `docs/SECURITY-PRIVACY.md`: revisión legal y de seguridad, aviso de
privacidad válido, credenciales reales por proveedor (Messenger, Google
y Turnstile sin credenciales/llaves; DeepSeek con cuenta abierta a
nombre de Pandito, ya con saldo pero sin clave cargada, IA apagada y
default `deepseek-flash`; espejo opcional de Google —solo `primary`—
desconectado; `configured` = puede operar, techo
`configured_not_verified`, nunca «conectado»),
App Review de Meta, cargar `RESEND_API_KEY` y verificar dominio para el
remitente de Resend —cuenta abierta a nombre de Pandito, adaptador en
modo prueba; `reply_to` retirado y no usado hasta autorización
explícita, y el correo de contacto ya confirmado solo va en
cuerpo/contacto, nunca como remitente ni `reply_to`—, respaldos probados y
usuarios demo eliminados. Sin cobros reales y con disponibilidad de demo
solo de ejemplo hasta cerrar lo anterior.
**No se promete cumplimiento normativo ni producción con pacientes
reales** hasta completar esa revisión y la puerta final de Fase 1.
