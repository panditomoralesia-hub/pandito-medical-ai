# CONTRATO — PANDITO MEDICAL AI

Contrato real de la implementación en este workspace, verificado contra el
código (`worker/`, `src/`, `migrations/`, `wrangler.jsonc`). Si el código y
este documento divergen, manda el código y este documento se corrige.
Español MX en UI y mensajes. Sin expedientes ni diagnósticos.

## Estado de entrega

- **Producción privada con candado (2026-12-15), sin pacientes.** La app
  responde en https://app.recepcionmedica.com (`APP_ENV=production`,
  `DEMO_MODE=false`, `noindex,nofollow`) y Messenger solo atiende a Pandito
  por el candado `MESSENGER_TEST_PSID` (secreto del Worker, nunca en el
  repo): **no se quita sin autorización expresa de Pandito** y ninguna
  paciente real entra hasta cerrar `docs/CHECKLIST-PRODUCCION.md`.
- Secretaria: **Inés Carranza, secretaria personal de la Dra. Blanca
  Carranza**; antes de confirmar pide uno por uno **nombre completo, teléfono de WhatsApp o móvil, correo electrónico si tiene, si es paciente de RED MEDICA o particular y si es recurrente o primera vez** (correo solo si tiene; los demás obligatorios en servidor), y al confirmar avisa los **requisitos del estudio** ordenados con emojis (no venir menstruando, no lavado vaginal, no relaciones sexuales 48 horas antes, no crema ni óvulos vaginales).
- Messenger opera vía **puente Zapier** verificado en privado solo para
  Ginecologia Integral Gto (page_id `1121622451045438`); Zapier es solo
  transporte, el motor es propio. La app de Meta «Recepcion Medica» sigue
  en revisión, sin aprobación ni rechazo; el webhook directo es legado.
- **Resend activo**: dominio de envío `citas.recepcionmedica.com`
  verificado, clave como secreto del Worker, remitente
  `avisos@citas.recepcionmedica.com`; confirmación/cancelación probadas y
  recordatorios 24 h/2 h en la prueba controlada. `reply_to` no se usa.
- **Google Calendar conectado**: bloquean «Dra.Blanca Carranza» y
  «GINECOLOGIA INTEGRAL», espejo de escritura a «Dra.Blanca Carranza» (Principal),
  D1 fuente de verdad; OAuth en Prueba (refresh puede expirar
  ~2026-12-22).
- Cron: `*/5` en `wrangler.jsonc`; en vivo sigue `*/15` hasta desplegar
  esa configuración. API: **75 rutas método+ruta** (ver § API), incluidos
  `GET /api/health` y `GET /api/ready`.
- GitHub: repo privado `panditomoralesia-hub/pandito-medical-ai`. Cualquier
  conteo de archivos/tests caduca si el árbol cambia: la evidencia vigente
  es la corrida sobre el árbol congelado (`npm test`, `npm run build`,
  `npm run smoke`), no cifras históricas de la demo del 2026-12-07.
- `wrangler.jsonc` declara Worker `pandito-medical-ai`, assets de `./dist`
  (binding `ASSETS`), D1 binding `DB`, R2 binding `MEDIA`, cron
  `*/5 * * * *` y vars `APP_ENV=production`, `DEMO_MODE=false`,
  `TIMEZONE=America/Mexico_City`, `META_PAGE_ID`,
  `APP_BASE_URL=https://app.recepcionmedica.com` y
  `RETENTION_PURGE_ENABLED=false` (purga en dry-run; activarla exige
  autorización expresa). `keep_vars` conserva las vars plain_text del
  Worker cuyo valor no vive en el repo (site key de Turnstile y remitente
  de correo).

## Stack

React + TypeScript + Vite + Tailwind v4 (CSS-first), Lucide, FullCalendar 6,
Hono en Cloudflare Worker, D1 como fuente de verdad, R2 binding `MEDIA`,
cron como red de seguridad (`*/5` en `wrangler.jsonc`; en vivo sigue
`*/15` hasta desplegar; `scheduled()` procesa `notification_jobs` vencidos y el
sync del espejo Google; en demo/contradicción los jobs quedan
`test_logged` y el sync Google es no-op). El cron es la red de seguridad:
panel admin, reserva pública, manage público (cancelar/reagendar) y
recepcionista DeepSeek leen `settings.automations` y despachan de
inmediato los jobs vencidos de la cita
(`processDueNotificationJobs(env, {appointmentId})` acotado) tras crear
y/o cancelar/reagendar según la vía (manage: salvo reagendado no-op; ver
residual de pre-lectura en discrepancia 9). Reserva pública, manage y
DeepSeek filtran antes del batch vía
`BookingOptions.notificationJobFilter` —DeepSeek al crear y filtrando
antes de encolar al cancelar/reagendar—, así el aviso apagado o fuera de
canal ni nace `pending` y el cron no puede reclamarlo. Dinero en centavos enteros (`price_cents`).
Fechas/horas ISO UTC en DB; disponibilidad en timezone del tenant
(`America/Mexico_City`).

## Env y secretos (solo nombres, nunca valores)

Bindings: `DB`, `MEDIA`, `ASSETS`. Vars declaradas hoy en
`wrangler.jsonc`: `APP_ENV`, `DEMO_MODE`, `TIMEZONE`, `META_PAGE_ID`,
`APP_BASE_URL`, `RETENTION_PURGE_ENABLED`. Vars que el código lee y cuyo
valor vive en el Worker (conservadas con `keep_vars`, no en el repo):
`TURNSTILE_SITE_KEY` (pública, no secreta) y `RESEND_FROM_EMAIL`
(remitente `avisos@citas.recepcionmedica.com`, ver «Mensajería»);
`DEEPSEEK_MODEL` es opcional.
Secretos, solo por nombre: `MESSENGER_TEST_PSID` (candado de prueba
controlada; quitarlo abre Messenger a pacientes y exige autorización
expresa de Pandito), `ZAPIER_BRIDGE_SECRET`, `ZAPIER_OUTBOUND_WEBHOOK_URL`,
`SESSION_SECRET`,
`DEEPSEEK_API_KEY`, `META_PAGE_ACCESS_TOKEN`, `META_APP_SECRET`,
`META_VERIFY_TOKEN`, `RESEND_API_KEY`, `TURNSTILE_SECRET_KEY`,
`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`,
`TOKEN_ENCRYPTION_KEY`. Ningún valor de secreto va en código, docs ni este
contrato; sin un secreto, su integración queda desactivada o en adaptador
de prueba y lo reporta con honestidad, sin bloquear el resto (excepción:
si solo existe `TURNSTILE_SECRET_KEY` sin site key, reservar se bloquea,
ver «API pública»). Las contraseñas de las cuentas demo son credenciales
de demostración conocidas de la demo (seed, UI demo y README), no secretos
reales; no se repiten aquí, nunca sirven en producción y deben
cambiarse/eliminarse antes de cualquier uso real.

## Datos y convenciones DB

- Esquema: `migrations/0001_init.sql` + `migrations/0002_fixes.sql`
  (incluye `google_calendar_connections`); datos demo en
  `migrations/seed-demo.sql`. IDs TEXT, `tenant_id` en todo lo
  tenant-scoped, `created_at`/`updated_at` ISO.
- Demo: tenant `tenant-demo` (slug `demo`), clínica `clinic-demo`, doctora
  `doctor-demo`. Estados de cita:
  `pending|reserved|confirmed|waiting|in_consultation|completed|cancelled|no_show`.
  Roles: `superadmin|clinic_admin|doctor|receptionist`.
- `settings(tenant_id,key,value JSON)`; por la API pública solo salen
  `site`, `faq`, `privacy` y solo con `is_public=1`.
- Hash de contraseña PBKDF2: `pbkdf2$iter$saltB64$hashB64`
  (`worker/auth/password.ts`).

## Disponibilidad: celdas de 5 min, candidatos de 40

- La ocupación se materializa en **celdas atómicas de 5 minutos**
  (`GRID_SLOT_MINUTES = 5`, rejilla global alineada a epoch) en
  `appointment_slots` con `UNIQUE(doctor_id, slot_start)`: esa es la barrera
  anti-sobreposición atómica, aunque cambien ventana, paso o buffers.
- El **paso entre candidatos** es el mayor entre `doctors.slot_minutes` y
  duración + buffers del servicio, normalizado a múltiplo de 5
  (`candidateStepMinutes`). Con el chequeo real (40 min, sin buffer,
  `slot_minutes=40`) el paso es **40 minutos**.
- Bloquean candidatos: `business_hours`, `blocked_slots`, citas activas
  (`appointment_slots`) y `external_busy_slots` (espejo Google) por empalme
  real de intervalos semiabiertos `[starts_at, ends_at)` contra la ocupación
  completa del candidato; tocarse no traslapa.
- La disponibilidad se calcula y revalida siempre en servidor al reservar;
  nunca se confía en la del cliente.

## Primer consultorio (datos reales confirmados)

- **Ginecología Integral Gto**, page_id `1121622451045438`, sin bio,
  teléfono, correo, dirección ni horarios públicos **en la página de
  Facebook**, sin username. No publicar nada en la página. Es la única
  página válida de este proyecto. (El teléfono/correo de contacto de abajo
  son datos confirmados para la plataforma, no datos leídos de la página.)
- Dra. Blanca Carranza Sánchez, Ginecología y Obstetricia. Cédula
  confirmada: Céd. Prof. 979408, Céd. Esp. 3273113, SSG 7413 (compartirla
  tal cual si la piden, sin agregar otra).
- **Foto real** (recibida el 2026-12-07): se ve en la app en producción
  privada con `noindex,nofollow`, sin pacientes. Uso limitado a la página
  pública de su consultorio; el consentimiento de uso/publicación sigue
  por registrar antes de abrir a pacientes, y cualquier otro uso
  (anuncios, redes, otros tenants, stock) exige autorización nueva. Si
  retira el consentimiento, la foto se retira.
  - **Campo editable (contrato):** `settings.site.doctorPhotoUrl`,
    editable en el editor admin (`SiteEditor`, sección «Doctora»: campo
    URL/ruta con vista previa, «Quitar foto» y «Usar ruta demo») y
    persistido vía `PUT /api/admin/settings/site`. Valores válidos:
    vacío (sin foto), ruta same-origin `/images/...` o URL `https://`
    completa; el **servidor también lo valida** al guardar
    (`validDoctorPhotoUrl` en `worker/routes/admin.ts`, incluido el alias
    `doctor_photo_url`): rechaza credenciales `user:pass@`, https sin host
    o no canónico, espacios/comillas/`<>` y traversal (`.`/`..`,
    `%2e`/`%2f`/`%5c`) con 400 `invalid_doctor_photo_url`, y recorta
    espacios antes de guardar. Como respaldo secundario existe la columna
    `doctors.photo_url`, expuesta como `doctors[].photoUrl` en
    `GET /api/public/site`. El seed hoy **sí** enlaza la foto en ambos:
    `settings.site.doctorPhotoUrl` y `doctors.photo_url` =
    `/images/dra-blanca-carranza-900x1100.webp`, más un parche de upgrade
    al final del seed que completa ambos solo donde faltan
    (NULL/vacío/ausente) sin pisar otra foto puesta por el admin. El
    seed trae **tombstone corregido**: si el admin quitó la foto
    explícitamente, **re-sembrar (re-seed) no la resucita** y se siguen
    mostrando las iniciales. Si settings no trae el campo, el editor precarga como
    valor por defecto editable esa misma ruta demo, sin que eso afirme que
    el archivo esté publicado.
  - **Precedencia y quitar foto (front, `src/public/data.ts`):**
    `doctorPhotoUrl` válido > `doctors[].photoUrl` válido > fallback demo
    **solo** sin settings/API y en tenant `demo` (o `FALLBACK_SITE` sin
    API). **Quitar la foto explícito debe mostrar iniciales:** si
    `settings.site` trae `doctorPhotoUrl` (o el alias) explícitamente
    vacío o `null`, el front devuelve `''` y `DoctorPhoto` muestra las
    iniciales, sin resucitar `doctors[].photoUrl` ni el fallback demo.
    Campo ausente con settings presente: cae a `doctors[].photoUrl` o a
    iniciales. En un tenant distinto de `demo`, cualquiera de las 4 rutas
    demo se descarta venga de donde venga (nunca la foto ajena de la Dra.
    Blanca en otro consultorio). Si la imagen no carga, también iniciales.
  - **Dónde vive: 4 variantes optimizadas en el build.** Hoy la vía
    presente en el workspace es `public/images/` con **4 variantes**:
    WebP 900×1100 (≈49 KB), WebP 720×880 (≈35 KB), JPG 900×1100
    (≈111 KB) y JPG 720×880 (≈76 KB); `PublicApp`/`DoctorPhoto` las sirve
    con `<picture>`/srcSet cuando la URL configurada es la ruta demo
    WebP 900. **R2 es futuro, sin servido hoy:** el binding `MEDIA` existe
    declarado, pero no hay ruta de subida ni de servido de la foto desde
    R2 y **no hay URL de R2 ni se inventa ninguna**; si pasa a R2, el
    campo guardará la URL `https://` real ya verificada, no una supuesta.
    A GitHub, a lo sumo, los derivados ligeros del build (son 4 de los 8
    binarios estables del manifiesto, sin cifra vigente de archivos:
    recontar sobre el árbol congelado; decisión pendiente, ver «Estado
    de entrega»); el binario original pesado queda fuera del repo.
  - **Sin EXIF, sin alterar el rostro:** el derivado preparado (aún sin
    publicar) va sin
    metadatos EXIF/GPS (ni fecha, dispositivo ni ubicación; hay que
    verificarlo sobre el archivo final, no asumirlo; en la revisión local
    de este cierre las 4 variantes de `public/images/` no traían marcador
    EXIF/GPS). Solo recorte, redimensión y compresión para encuadrar: sin
    filtros de belleza, retoque/rejuvenecimiento ni edición generativa
    sobre la persona; debe seguir pareciéndose a la doctora real y nunca
    sustituirse por stock o una imagen generada haciéndola pasar por ella.
    El original recibido no se publica tal cual.
  - **Fallback sin URL: iniciales.** Sin foto configurada (quitar
    explícito, campo ausente sin `photo_url`, o tenant no demo con ruta
    demo), o si la imagen no carga, la página muestra las iniciales de la
    doctora (marcador neutro), nunca otra persona ni una foto de stock.
    La única excepción es sin settings/API en tenant demo (`FALLBACK_SITE`),
    donde se muestra la foto demo enlazada.
- Dirección: Plaza de la Paz número 20, consultorio 14, segundo piso,
  Col. Centro, Guanajuato, Gto.
- Servicio estrella y único activo en el seed: **Chequeo ginecológico
  completo, $1,200 MXN (120000 centavos), precio permanente** — sin
  vigencia, cuenta regresiva, escasez ni descuentos; editable en admin.
  Incluye: consulta, Papanicolaou, ultrasonido pélvico, ultrasonido
  endovaginal, revisión de mamas, detección de cáncer cérvico uterino y
  detección de cáncer ovárico.
- Horario confirmado: **lunes a viernes, chequeo de 40 minutos, primera
  cita 16:40 y última 20:00** (6 lugares: 16:40, 17:20, 18:00, 18:40,
  19:20, 20:00; la última termina 20:40). `business_hours` lun–vie
  16:40–20:40, editable en admin. Sin sábado ni domingo.
- Correo de **contacto** del consultorio: `ginecologiaintegralgto@gmail.com`
  (editable en admin, `settings.site.email`/`clinics.email` en el seed).
  Es solo contacto visible (`mailto:`) y, en un correo, solo puede ir en
  el **cuerpo/contacto**: **nunca es el remitente ni el `reply_to`** de
  correos automáticos; `reply_to` está retirado y no se usa hasta
  autorización explícita (ver «Mensajería»).
- Teléfono/WhatsApp de **contacto visible**: **956 509 1964**, con enlaces
  `tel:+19565091964` y `https://wa.me/19565091964` en página pública,
  gestión y editor admin. Es solo contacto humano directo: **sin WhatsApp
  Cloud API, sin webhook, sin canal de notificaciones y sin automatización
  por WhatsApp**; nadie debe afirmar que un robot atiende ese número.
- Por confirmar y no inventar: formas de pago, anticipo,
  facturación, preparación previa, entrega de resultados, otros servicios
  o precios, políticas de cancelación. Los demás servicios del seed son
  ejemplos demo ficticios inactivos (`is_active = 0`).
- **Google Calendar conectado**: agenda real activa (citas de 30 min con
  10 de separación, algunas de 40; sin nombres de pacientes en seed ni
  docs). Bloquean «Dra.Blanca Carranza» y «GINECOLOGIA INTEGRAL» y el
  backend manda `availabilityDemo`/`googleMirrorConnected` en `GET /site`,
  `GET /availability` y `GET /manage/:token`; la UI oculta el aviso solo
  con `availabilityDemo=false` explícito (ausente = aviso). OAuth en
  Prueba: si el refresh expira (~2026-12-22) hay que reconectar y no
  prometer disponibilidad real con espejo vencido.

## Mensajería: Messenger único canal automatizado (puente Zapier); Resend activo; WhatsApp solo contacto visible

- La **única mensajería automatizada es Facebook Messenger**, hoy vía
  **puente Zapier** verificado en privado solo para Ginecologia Integral
  Gto (page_id `1121622451045438`) y tras el candado
  `MESSENGER_TEST_PSID`; la secretaria es **Inés Carranza, secretaria
  personal de la Dra. Blanca Carranza**, y pide nombre completo, teléfono
  y correo obligatorios antes de confirmar. Zapier es solo transporte
  (sin Graph API ni scraping en esa vía); la app de Meta sigue en revisión
  y el webhook directo es legado. **Resend activo** es el correo
  transaccional (dominio `citas.recepcionmedica.com` verificado,
  remitente `avisos@citas.recepcionmedica.com`). **Sin automatización WhatsApp**: no hay WhatsApp Cloud API,
  webhook, ruta, plantilla ni canal de aviso WhatsApp; el canal de una
  reserva solo acepta `email|messenger|both` (schema público, tipo
  `NotifyChannel` y CHECKs del esquema; `'whatsapp'` se rechaza). Lo único
  WhatsApp en UI/API es el **contacto visible** 956 509 1964 con enlace
  `https://wa.me/19565091964` (y `tel:+19565091964`) para atención
  humana, validado desde `settings.site` en el backend.
- **Regla demo de salidas externas** (`isDemo` /
  `hasContradictoryDemoSignals` en `worker/integrations/types.ts`,
  comparación con trim y sin importar mayúsculas; otros valores como
  `'1'`/`'yes'`/`'prod'` no son señal):
  - Demo explícito = (`DEMO_MODE='true'` o `APP_ENV='demo'`) y sin señal
    negativa. Contradicción = señal positiva y negativa a la vez
    (`APP_ENV='production'` o `DEMO_MODE='false'`).
  - En demo explícito **o en contradicción, cero salidas externas de
    Messenger, Resend, DeepSeek y Google Calendar**, aunque existan
    tokens/keys/conexión guardada: se registra `test_logged` (o el
    fallback seguro de DeepSeek) y nunca se finge `sent`/`synced`. En
    Google tampoco hay freeBusy, crear/actualizar/borrar eventos,
    intercambio/refresh/revocación OAuth ni URL de autorización;
    desconectar sí purga tokens y bloqueos locales.
  - **Única salida externa que el freno demo no cubre hoy: Turnstile.**
    Si `TURNSTILE_SECRET_KEY` existe, `POST /api/public/appointments` y
    `POST /api/public/waitlist` llaman al `siteverify` de Cloudflare
    también en demo (solo secret + token + IP si viene). Sin ese secret
    no hay llamada. Por eso «cero salidas» en este contrato significa
    cero salidas de mensajería/IA/Google, con esa excepción declarada.
  - Sin ninguna señal demo (vars ausentes o no estándar) **no es demo
    para envíos**: si hay credenciales válidas, Messenger/Resend/
    DeepSeek/Google actúan como producción. Olvidar las vars no frena
    envíos; el freno exige señal demo explícita o contradicción.
  - Las cuentas demo (`@demo.panditomedical.ai`) siguen la regla inversa
    fail-closed (`worker/auth/demo-guard.ts`): solo entran/operan con
    demo explícito y sin señal negativa; sin vars, con valores no
    estándar o con señal negativa se bloquean en login, en sesiones ya
    creadas (revocación + 401) y `GET /api/health` reporta `demo:false`.
    Las cuentas reales no se afectan por ese guard.
- Messenger: por el puente Zapier, el Worker valida el secreto del puente,
  resuelve el consultorio por `page_id` exacto (fail-closed), deduplica
  por `message_id`, encola en D1 y responde por el Catch Hook; el candado
  `MESSENGER_TEST_PSID` limita la atención a Pandito en la prueba
  controlada. La vía directa (legado, app de Meta en revisión) exige token
  de página válido, PSID válido (teléfono/correo nunca son PSID) y ventana
  de 24 h probada por último mensaje entrante; solo
  `messaging_type: RESPONSE`, sin tags para saltar la ventana. Sin
  ventana: `test_logged` o `skipped_window`, nunca envío fingido. En el panel
  (`GET /api/admin/integrations`): token utilizable (recortado, sin
  espacios internos) y sin demo/contradicción → `configured:true` /
  `configured_not_verified` (sin verificar en vivo contra Meta; no
  prueba PSID ni ventana); token utilizable pero en demo/contradicción →
  `configured:false` / `not_configured` con ese motivo en `detail`; sin
  token utilizable → `configured:false` / `disconnected`.
- Correo/Resend, estado real: **Resend activo**. Pandito ya abrió su
  cuenta de Resend; el dominio de envío `citas.recepcionmedica.com` está
  verificado, la clave vive como secreto del Worker y el remitente es
  `avisos@citas.recepcionmedica.com` (valor en el Worker, conservado con
  `keep_vars`; `wrangler.jsonc` no lo declara). Confirmación/cancelación
  probadas y recordatorios 24 h/2 h por correo y Messenger en la prueba
  controlada. El único remitente posible es `RESEND_FROM_EMAIL` de un
  dominio propio verificado (se rechazan buzones públicos tipo Gmail y el
  remitente de prueba de Resend). El correo de **contacto**
  `ginecologiaintegralgto@gmail.com` (editable en admin) es solo contacto
  visible y solo puede ir en el **cuerpo/contacto** del mensaje: **nunca
  como remitente ni como `reply_to`**. El `reply_to` no se usa.
  Sin `RESEND_API_KEY` utilizable, sin remitente válido de dominio propio
  o en demo/contradicción, el correo se registra como no enviado
  (`test_logged`/`not_configured`) y el panel admin también reporta
  `configured:false` / `not_configured` con el motivo real: la clave sola
  no «configura» nada. Solo clave utilizable + remitente de dominio
  propio + sin demo/contradicción dan `configured:true` /
  `configured_not_verified` (esa ruta no envía correo de prueba ni
  confirma el dominio en vivo). `reply_to` no se usa.
- DeepSeek: **cuenta abierta a nombre de Pandito** (dueño del SaaS), con
  saldo y clave cargada como secreto del Worker; opera como la secretaria
  Inés Carranza solo tras el candado de prueba controlada (en
  demo/contradicción, `configured:false` / `not_configured` y cero
  llamadas). Una clave de
  puros espacios o con espacios internos (mal copiada) tampoco configura
  (`not_configured`); clave utilizable sin demo/contradicción →
  `configured:true` / `configured_not_verified` (conexión y saldo sin
  verificar en vivo: el panel no llama a la API ni gasta saldo), y en
  demo/contradicción vuelve a `not_configured` con el motivo. Modelo por
  defecto **del panel y del motor**: **`deepseek-flash`** (default del
  panel en `worker/routes/admin.ts` y `DEFAULT_DEEPSEEK_MODEL` en
  `worker/integrations/deepseek.ts`; `DEEPSEEK_MODEL` válido manda en la
  llamada del motor). Los nombres retirados `deepseek-chat`/
  `deepseek-reasoner` se **normalizan a `deepseek-flash`** tanto en el
  motor como en el panel (al leer y al guardar `ai-settings`: un valor
  guardado por el panel viejo no resucita). Sin clave utilizable o con IA apagada no se llama a la API. Solo con datos
  administrativos mínimos y fuentes reales de D1: sin datos clínicos,
  diagnósticos ni herramientas de pago; en demo/contradicción ni
  siquiera se llama a su API.

## Google Calendar: espejo opcional, freeBusy solo intervalos

- Opcional por doctora y **hoy conectado** para el primer consultorio; la
  plataforma/**D1 es la fuente de verdad** y la agenda funciona sin él.
  Bloquean «Dra.Blanca Carranza» y «GINECOLOGIA INTEGRAL» y el espejo de
  escritura va a «Dra.Blanca Carranza» (Principal) (selección multi-calendario
  validada en servidor contra la cuenta real). Sin los secretos de Google,
  el adaptador se desactiva y la UI lo muestra desconectado. OAuth en
  Prueba: el refresh puede expirar (~2026-12-22) y tocaría reconectar.
- Scopes mínimos: `calendar.events` + `calendar.freebusy`. La lectura es
  **freeBusy: solo intervalos ocupado/libre** hacia `external_busy_slots`
  (`source='google_calendar'`), sin títulos, descripciones ni nombres de
  pacientes; esos intervalos bloquean candidatos por empalme.
- Las citas de la plataforma se copian al calendario destino elegido
  (hoy «Dra.Blanca Carranza» (Principal), nunca un id arbitrario del cliente: la
  selección se valida contra la cuenta real en `GET/POST
  /api/admin/google/calendars`) con `google_event_id` determinista e
  idempotente. Sin selección guardada manda `primary`.
- **Multi-calendario:** freeBusy bloquea por todos los calendarios de
  bloqueo elegidos (hoy «Dra.Blanca Carranza» y «GINECOLOGIA INTEGRAL»);
  un calendario de bloqueo con error o sin datos válidos es fail-closed
  (no toca los bloqueos previos). Conectar OAuth por sí solo no prueba
  frescura: verificar última sincronización antes de prometer lugares.
- Tokens OAuth cifrados AES-GCM con `TOKEN_ENCRYPTION_KEY` en
  `google_calendar_connections.encrypted_tokens`. Desconectar purga tokens
  y bloqueos externos locales, incluso sin secretos configurados y sin
  revocación remota en demo/contradicción. Ninguna respuesta de la API
  incluye tokens ni valores de secretos; de configuración solo nombres de
  variables faltantes.
- **Credenciales con espacios internos no configuran:**
  `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` o `GOOGLE_REDIRECT_URI`
  con espacios internos tras recortar los bordes (secreto mal copiado)
  hacen `isGoogleConfigured=false` en adaptador, rutas Google y panel
  de integraciones: `GET /status` reporta `configured:false`, el
  nombre de la variable en `missing[]` (solo el nombre, nunca el
  valor) y cada doctora `not_configured`; `GET /integrations` reporta
  `configured:false` / `not_configured` con ese motivo, y
  `connect`/`sync` responden 503 `google_not_configured`.
  `TOKEN_ENCRYPTION_KEY` es la excepción: frase de paso AES de ≥32
  caracteres tras recortar, con espacios internos permitidos.
- En demo explícito o contradicción, `isGoogleConfigured` es `false`
  aunque existan los 4 secretos: `GET /status` reporta
  `configured:false` y cada doctora `not_configured`, y
  `connect`/`sync` responden 503 `google_not_configured`. El callback, si
  llegara un código, no lo intercambia (`test_logged` interno y redirect
  de error). Esto es independiente de que ya exista una conexión guardada
  en D1 (ver flags de disponibilidad abajo).
- Banderas públicas de honestidad (`getAvailabilityHonestyFlags` en
  `worker/booking/availability.ts`, tenant-scoped, solo `status` + un
  booleano de existencia de tokens, jamás el valor cifrado):
  `googleMirrorConnected=true` solo si **alguna** fila del tenant en
  `google_calendar_connections` tiene `status='connected'` y tokens
  cifrados presentes; `availabilityDemo` es siempre su inverso. Si esa
  tabla no existe o el tenant no tiene filas, cae al espejo
  `integrations(provider='google_calendar').status='connected'`. Si hay
  filas pero ninguna conectada con tokens, **no** cae al espejo. Error o
  ausencia = desconectado/demo, nunca se finge conectado. Ojo: es estado
  guardado en D1 a nivel tenant (cualquier doctora), no verifica que el
  sync esté corriendo ni mira `APP_ENV`/`DEMO_MODE`: una conexión previa
  puede dar `availabilityDemo=false` incluso en demo, donde el espejo no
  sincroniza.

## API (JSON; errores `{error, code}`)

Montaje en `worker/index.ts`: cabeceras `no-store`/`nosniff` en toda
`/api/*`; CSRF same-origin en `/api/auth/*` y `/api/admin/*` (incluye
Google); 404 JSON en `/api/*` sin ruta; fallback SPA solo GET/HEAD fuera de
`/api`.

**Set exacto: 98 rutas método+ruta** (47 admin + 7 resultados admin +
18 auth + 7 pública + 7 Google + 5 webhooks + health/ready +
access/download y página del portal de resultados + landing de marca
`/` e `/index.html`) (ni falta ni sobra; los `app.all` de
404 `/api/*` y fallback SPA no son rutas API declaradas). Agregar, quitar
o cambiar el método de una ruta exige actualizar este set y
`tests/qa-api-contract.test.ts` en el mismo cambio; fijar el set en código
y tests **no** afirma suite/build finales verdes sobre el árbol congelado
(ver «Estado de entrega»):

- Salud (2): `GET /api/health`, `GET /api/ready`.
- Pública (7): `GET /api/public/site`,
  `GET /api/public/availability`, `POST /api/public/appointments`,
  `GET /api/public/manage/:token`,
  `POST /api/public/manage/:token/cancel`,
  `POST /api/public/manage/:token/reschedule`,
  `POST /api/public/waitlist`.
- Auth (18): `POST /api/auth/login`, `POST /api/auth/login/mfa` (paso 2
  MFA TOTP con challenge firmado, aún sin sesión), `GET /api/auth/mfa`
  (estado; la SPA lo lee del payload de sesiones), `POST
  /api/auth/mfa/setup`, `POST /api/auth/mfa/confirm`, `POST
  /api/auth/mfa/disable` (enrolamiento/desactivación autenticados),
  `POST /api/auth/logout`, `GET /api/auth/me`, `POST
  /api/auth/change-password`, `GET /api/auth/sessions`, `POST
  /api/auth/sessions/revoke-others`, `DELETE /api/auth/sessions/:id`,
  `GET /api/auth/tenants` (picker, solo superadmin), `POST
  /api/auth/invitations`, `GET /api/auth/invite`, `POST
  /api/auth/invite/accept` (invitación con token, páginas del Worker),
  `GET /api/auth/setup-admin`, `POST /api/auth/setup-admin` (setup
  único, inerte sin secreto o con usuario real).
- Admin (47): `GET /api/admin/dashboard`, `GET /api/admin/meta`,
  `GET /api/admin/appointments`, `POST /api/admin/appointments`,
  `PATCH /api/admin/appointments/:id`,
  `POST /api/admin/appointments/:id/cancel`, `GET /api/admin/waitlist`,
  `PATCH /api/admin/waitlist/:id`, `GET /api/admin/patients/export.csv`,
  `GET /api/admin/patients`, `GET /api/admin/patients/:id`,
  `PATCH /api/admin/patients/:id`, `GET /api/admin/services`,
  `POST /api/admin/services`, `PATCH /api/admin/services/:id`,
  `DELETE /api/admin/services/:id`, `GET /api/admin/business-hours`,
  `PUT /api/admin/business-hours`, `GET /api/admin/blocked-slots`,
  `POST /api/admin/blocked-slots`,
  `DELETE /api/admin/blocked-slots/:id`, `GET /api/admin/payments`,
  `POST /api/admin/payments`, `GET /api/admin/finance/summary`,
  `GET /api/admin/settings/:key`, `PUT /api/admin/settings/:key`,
  `GET /api/admin/conversations`,
  `GET /api/admin/conversations/human-queue`,
  `GET /api/admin/conversations/:id/messages`,
  `POST /api/admin/conversations/:id/mark-read`,
  `POST /api/admin/conversations/:id/pause-ai`,
  `POST /api/admin/conversations/:id/resume-ai`,
  `POST /api/admin/conversations/:id/reply`,
  `GET /api/admin/integrations`,
  `POST /api/admin/integrations/:provider/test`,
  `GET /api/admin/automations`, `PUT /api/admin/automations`,
  `GET /api/admin/templates`, `PUT /api/admin/templates`,
  `GET /api/admin/notification-logs`, `GET /api/admin/ai-settings`,
  `PUT /api/admin/ai-settings`, `GET /api/admin/knowledge-base`,
  `POST /api/admin/knowledge-base`,
  `DELETE /api/admin/knowledge-base/:id`,
  `GET /api/admin/retention/dry-run`,
  `POST /api/admin/tenants` (alta de consultorio, solo superadmin;
  provisionador transaccional fail-closed, idempotente por
  `idempotencyKey`; sin UI todavía).
- Resultados admin (7): `GET /api/admin/results`, `POST
  /api/admin/results`, `GET /api/admin/results/:id/file` (vista previa
  binaria same-origin, no fetch JSON), `POST
  /api/admin/results/:id/match`, `POST /api/admin/results/:id/approve`,
  `POST /api/admin/results/:id/resend`, `POST
  /api/admin/results/:id/revoke`; portal público (3): `GET
  /resultados`, `POST /api/results/access`, `POST
  /api/results/download` (página y formularios del Worker).
- Google espejo opcional (7): `GET /api/admin/google/status`,
  `GET /api/admin/google/calendars`, `POST /api/admin/google/calendars`,
  `POST /api/admin/google/connect`, `GET /api/admin/google/callback`,
  `POST /api/admin/google/disconnect`, `POST /api/admin/google/sync`.
- Webhooks, solo Messenger (5): `GET /api/webhooks/messenger`,
  `POST /api/webhooks/messenger` (directo, legado), `POST
  /api/webhooks/zapier/messenger` (puente Zapier), `POST
  /api/webhooks/pabbly/messenger` y `POST
  /api/webhooks/zernio/messenger` (puentes sombra/piloto).
- Landing de marca (2): `GET /`, `GET /index.html` (HTML del Worker en
  host raíz/www, no fetch de la SPA).

El front llama a todo el set salvo `GET /api/ready` (monitor ops), el
callback OAuth de Google, los webhooks, el setup único `setup-admin`,
la página de aceptar invitación (`GET /api/auth/invite` +
`POST /api/auth/invite/accept`, del Worker; el alta
`POST /api/auth/invitations` sí la llama la vista Equipo del panel,
solo clinic_admin/superadmin, y muestra `email.status` y el
vencimiento) y el portal público de resultados (páginas del
Worker), la landing de marca, `GET /api/auth/mfa` (el estado MFA viaja
en el payload de `GET /api/auth/sessions`), el alta de consultorios
`POST /api/admin/tenants` (solo superadmin, sin UI todavía), la vista
previa binaria `GET /api/admin/results/:id/file` y `POST
.../mark-read`: la UI limpia el no
leído abriendo el hilo por `GET .../messages` (excepción documentada
abajo) y no llama ambos gestos.

Salud:
- `GET /api/health` → `{ok, service, env, demo, bindings:{db,media,assets}}`
  (503 si falta un binding; `demo` con la misma regla fail-closed del login
  demo; liveness sin ping a D1).
- `GET /api/ready` → `{ok, service, checks:{db}}` (readiness ops: ping
  `SELECT 1` a D1 con timeout y caché/coalescing por isolate; 503 si la
  D1 no contesta; sin detalle de error, env ni integraciones). No lo llama
  la SPA.

Pública (`/api/public`; escrituras con rate limit 30/h por IP y errores
`{error, code}`, validación con `issues[]` extra):
- `GET /site?tenant=demo` (también acepta `tenantSlug`) →
  `{tenant:{id,slug,name,timezone,isDemo}, settings:{site,faq,privacy},
  services[], clinics[], doctors[], businessHours[],
  availabilityDemo, googleMirrorConnected, phone?, phoneUrl?, whatsapp?,
  whatsappUrl?, turnstileRequired, turnstileSiteKey?}`. Solo
  servicios/clínicas/doctoras/horarios activos del tenant y settings
  públicos `site|faq|privacy` con `is_public=1` (parseados; `null` si
  faltan o el JSON no parsea). Las banderas de disponibilidad van siempre
  (ver «Google Calendar»). El contacto accionable de raíz
  (`phone/phoneUrl/whatsapp/whatsappUrl`) sale **solo** si el
  `settings.site` público lo declara y valida (teléfono plausible;
  WhatsApp solo si se declara explícito, un `phone` a secas no lo implica
  en el backend); también va normalizado dentro de `settings.site`, con
  `settings.site.email` solo si tiene forma de correo. En `clinics[]`,
  `phone`/`email` salen validados o `null`, nunca crudos. Con el seed:
  `phone/whatsapp="956 509 1964"`, `phoneUrl="tel:+19565091964"`,
  `whatsappUrl="https://wa.me/19565091964"`.
  Foto de la doctora: `settings.site.doctorPhotoUrl` sale tal cual esté
  guardado en el JSON público (la validación es al guardar, ver admin; con
  el seed es `/images/dra-blanca-carranza-900x1100.webp`) y `doctors[]`
  trae `photoUrl` crudo desde `doctors.photo_url` (con el seed, la misma
  ruta); el front filtra ambos a `https://` o ruta same-origin `/...`
  (`safePhotoUrl`) con la precedencia, el quitar-explícito a iniciales y
  el fallback descritos en «Primer consultorio» y la discrepancia 14. No
  sale ninguna URL de R2: no existe hoy (R2 futuro, sin servido).
  `businessHours[]` = `{id, clinicId, doctorId, dayOfWeek, openTime,
  closeTime}` de todo el tenant. **Turnstile:** `turnstileRequired`
  **siempre** viene y es `true` solo si `TURNSTILE_SECRET_KEY` existe y
  no está en blanco (misma condición que exige token al reservar);
  `turnstileSiteKey` es **opcional y solo viene** si la var pública
  `TURNSTILE_SITE_KEY` existe y no está en blanco. El secret jamás sale.
  Combinaciones reales: sin vars → `required:false` y sin site key (la
  reserva no exige token); solo site key → se expone el widget pero
  `required:false`; solo secret → `required:true` **sin** site key, la UI
  no puede resolver el widget y el servidor rechaza reservar/waitlist sin
  token válido (403 `turnstile_required`/`turnstile_failed`): es una
  mala configuración que bloquea, no un modo soportado.
- `GET /availability?tenant=&serviceId=&clinicId=&doctorId?=&date=YYYY-MM-DD`
  → 200 `{date, timezone, slots:[{startAt,endAt,doctorId,clinicId}],
  availabilityDemo, googleMirrorConnected}`. Las dos banderas van en
  **toda** respuesta 200, también con `slots:[]` por clínica/doctora
  incompatible con el servicio; no van en respuestas de error. Derivación
  y límites: ver «Google Calendar» (inversas entre sí, tenant-scoped,
  estado D1, sin mirar demo). Con el chequeo real y ventana 16:40–20:40
  sin bloqueos son 6 slots lun–vie (16:40…20:00 cada 40 min).
- `POST /appointments` `{tenantSlug, serviceId, clinicId, doctorId, startAt,
  patient:{fullName, phone?, email?}, notifyChannel?:'email'|'messenger'|'both'
  (default 'email'), consent:true, notes?, turnstileToken?}` → 201
  `{appointment, manageToken, manageUrl, manageTokenExpiresAt}`. Email es
  obligatorio si el canal incluye correo; `consent` debe ser literal
  `true`. Turnstile se verifica antes de reservar solo si hay secret (ver
  arriba, también en demo). **Automations + despacho inmediato:** antes de
  reservar lee `settings.automations` tenant-scoped (tenant resuelto del
  slug en servidor, nunca de un id del cliente) y pasa
  `BookingOptions.notificationJobFilter` a `createAppointment`: el filtro
  se aplica **antes del batch**, así confirmación/recordatorios apagados
  o fuera de canal ni nacen `pending` y el cron no puede reclamarlos
  entre commit y despacho (semántica completa en `GET|PUT /automations`).
  En creación fresca despacha de inmediato los jobs vencidos de la cita
  vía `processDueNotificationJobs(env, {appointmentId})` con `waitUntil`,
  sin bloquear la respuesta: un fallo de despacho **no rompe el 201** y
  el cron queda de red (`*/5` en el repo; `*/15` en vivo hasta desplegar). Es un snapshot leído justo antes de
  crear: un cambio admin entre lectura y commit no alcanza esta reserva
  (manda el snapshot); y si la lectura de settings falla, rigen los
  defaults encendidos, por paridad con admin/DeepSeek. El `manageToken` en claro solo sale en esta
  respuesta 201; en DB vive su hash y nunca va en jobs de notificación.
  **Idempotency-Key al crear cita pública:** el cliente puede mandar
  header `Idempotency-Key` (o `idempotencyKey` en el body), 16–128
  caracteres seguros; presente pero débil/con caracteres raros → 400
  `invalid_idempotency_key` (no se ignora en silencio), ausente/vacía =
  flujo normal sin protección de reintento. El id de la cita se deriva
  determinista de tenant+clave (la PK es el candado, sin columna nueva;
  la clave en claro no se guarda y la misma clave en otro tenant deriva
  otro id). Reintento idéntico (misma clave y mismos datos/contacto) →
  **replay 200** de la cita original, sin duplicar cita, paciente,
  consentimientos ni jobs, **sin re-despacho** (el aviso ya salió o
  saldrá por cron de la creación original) y **sin `manageUrl`** ni token reemitido (en DB
  solo vive su hash; manda el folio de la cita). Misma clave con datos o
  contacto distintos → **409 `idempotency_conflict`**, sin filtrar datos
  de la cita original. Dos POST simultáneos con la misma clave: solo uno
  crea y el otro recibe el replay, no un falso `slot_taken` contra su
  propio horario.
- `GET /manage/:token` → `{appointment:{id,code,startAt,endAt,
  status,notifyChannel,priceCents,currency}, service:{id,name,
  durationMinutes,priceCents,currency}, clinic:{id,name,address,phone},
  doctor:{id,fullName,specialty}, patient:{fullName},
  tenant:{id,slug,name,timezone}, availabilityDemo,
  googleMirrorConnected, phone?, phoneUrl?, whatsapp?, whatsappUrl?,
  businessHours[], site}`. Banderas y contacto se leen tenant-scoped con
  el tenant **de la cita**, nunca de un parámetro del cliente.
  `businessHours[]` = horarios **activos de la clínica de la cita** (mismo
  tenant, orden día/hora), misma forma `{id, clinicId, doctorId,
  dayOfWeek, openTime, closeTime}` que en `GET /site`. `site` =
  `{address, city, email}` más, solo si `settings.site` público lo
  declara y valida, `phone/phoneUrl/whatsapp/whatsappUrl`; `email` sale
  validado o `null` y `clinic.phone` validado o `null`. Cualquier otra
  clave de settings se descarta (no sale el objeto completo). Sin hash del
  token, notas, notas internas ni consentimiento en la respuesta. Token
  inválido/corto → 404 `manage_not_found`; vencido → 410
  `manage_expired`.
  `POST /manage/:token/cancel` → `{ok:true, code}`;
  `POST /manage/:token/reschedule {startAt}` →
  `{appointment:{id,code,startAt,endAt,status}}` (revalida disponibilidad
  en servidor). **Automations + despacho manage:** cancelar/reagendar
  pre-leen la cita para leer el snapshot `settings.automations` del
  tenant **de la cita** justo antes de mutar y pasan
  `notificationJobFilter` antes del batch: cancelación/reagendado son
  transaccionales sin interruptor y pasan siempre; los recordatorios del
  reagendado apagados o fuera de canal ni nacen `pending`. Tras mutar
  despachan de inmediato vía `processDueNotificationJobs(env,
  {appointmentId})` (salvo reagendado no-op, mismo horario, que no crea
  jobs ni re-despacha), sin bloquear la respuesta; un fallo de despacho
  no rompe la mutación y el cron queda de red (`*/5` en el repo; `*/15` en vivo hasta desplegar). **Residual de
  pre-lectura:** si la pre-lectura de la cita falla o no la encuentra,
  cancelar va sin filtro y sin despacho inmediato y reagendar va sin
  filtro (despacha con el id de la respuesta), con el cron de red; en la
  práctica eso es token inválido y booking responde 404 sin crear jobs.
  Si la lectura de settings falla, rigen los defaults encendidos
  (semántica completa en `GET|PUT /automations` y discrepancia 9).
- `POST /waitlist` `{tenantSlug, serviceId?, clinicId?, doctorId?, patient,
  preferredDate?, preferredTime?, notifyChannel? (default 'email'),
  consent:true, notes?, turnstileToken?}` → 201 `{ok:true, waitlist}`.
  Mismo Turnstile condicional que reservar. **Duplicado y concurrencia
  sin UNIQUE en el esquema:** la llave de duplicado es tenant + paciente +
  `status='waiting'` + servicio/clínica/doctora/fecha/hora preferidas. Un
  reintento secuencial devuelve la fila en espera ya existente sin nuevos
  consentimientos/auditoría. Dos POST simultáneos idénticos tampoco
  duplican: el INSERT va guardado con `NOT EXISTS` del duplicado dentro
  del mismo batch (D1 serializa los batch; la perdedora inserta 0 filas,
  sus consentimientos/auditoría van condicionados a que la fila entró y
  devuelve la fila ganadora). Solo se deduplica contra `waiting`: si ya
  la contactaron (u otro estado), anotarse de nuevo crea fila nueva.

Auth (`/api/auth`, CSRF same-origin en mutaciones):
- `POST /login {email,password}` → `{user:{id,email,role,tenantId}}` +
  cookie HttpOnly de sesión (rotación al entrar). Error genérico idéntico
  sin enumeración, rate limit por IP+email e IP, JSON obligatorio. Cuenta
  demo fuera de demo explícito → mismo 401 genérico. MFA TOTP es
  **opcional por cuenta** (nunca obligatorio para cuentas actuales): si
  `mfa_enabled` es `1|true|'1'|'true'` con secreto cifrado válido, login
  devuelve `{mfaRequired:true, challenge, expiresInSeconds:300}` sin
  sesión y `POST /login/mfa {challenge, code}` completa el paso 2.
  Enrolamiento autenticado con contraseña en `POST /mfa/setup`,
  confirmación con código en `POST /mfa/confirm`, desactivación con
  contraseña+código en `POST /mfa/disable`, estado en `GET /mfa` (y en
  `/me`/`/sessions`, con `required:false`). El secreto va cifrado en
  `users.mfa_secret` (AES-GCM, `TOKEN_ENCRYPTION_KEY`); activar/desactivar
  rota la sesión actual y revoca las demás. `MFA_ENROLLMENT_ENABLED=
  'false'` apaga enrolamientos nuevos sin tocar el MFA ya activado.
  Estado inválido o secreto ilegible → 403 `mfa_not_available`
  fail-closed. Aún sin códigos de recuperación.
- `POST /logout` (revoca la sesión de la cookie); `GET /me` con sesión →
  `{user}`; sin sesión o sesión demo revocada → 401.

Admin (`/api/admin`, cookie + CSRF same-origin; `requireAuth` +
`tenantScope` en todo: usuario normal siempre su tenant —`?tenantId=`
ajeno → 403— y superadmin opera otro tenant con `?tenantId=`, sin él
muchas rutas exigen 400 `tenant_required`. `adminOnly` =
`clinic_admin` y superadmin pasa cualquier `requireRole`; el resto de
rutas sin rol explícito aceptan cualquier rol autenticado del tenant).
**Ids FK cruzados nulificados en la salida:** un id enlazado solo sale si
la fila enlazada pertenece al mismo tenant; si una fila contaminada trae
un FK de otro tenant (o inexistente), ese id sale **`null`** (en
snake_case y camelCase) y tampoco se resuelve el nombre ajeno. Aplica a
citas (`clinicId`/`doctorId`/`serviceId`/`patientId`, también en
`dashboard.nextAppointments`), `meta` (clínica de la doctora y
clínica/doctora del servicio), servicios, horarios, bloqueos,
`externalBusySlots` (doctora), lista de espera
(clínica/servicio/doctora/paciente/cita), pagos (cita/paciente, también
en la ficha de paciente), conversaciones (paciente) y
`notification-logs` (cita, en logs y en jobs). Es nulificación de
lectura: no repara ni borra la fila contaminada en DB.
- `GET /dashboard`; `GET /meta`.
- `GET|POST /appointments`; `PATCH /appointments/:id`;
  `POST /appointments/:id/cancel`. **Validación del combo
  servicio/clínica/doctora al agendar desde el panel** (misma
  compatibilidad que la reserva pública): en `POST`, sin
  clínica/doctora mandan las fijas del servicio o la primera **activa**
  compatible; ids ajenos/inexistentes → 404. Para una cita viva
  (`pending|reserved|confirmed`, default `confirmed`) servicio,
  clínica o doctora inactivos → **409** `service_inactive` /
  `clinic_inactive` / `doctor_inactive` (`is_active` ausente en
  esquemas viejos cuenta como activo); el registro walk-in `completed`
  con inicio pasado exime el requisito de activos, pero no la
  compatibilidad. Combo incompatible → **422**:
  `doctor_clinic_mismatch` (la doctora no atiende en la clínica
  elegida), `service_clinic_mismatch` (el servicio no se ofrece en la
  clínica elegida o en la de la doctora) y `service_doctor_mismatch`
  (el servicio solo lo realiza otra doctora); sin crear la cita. En
  `PATCH`, si la cita queda viva y se reactiva/reabre o cambia
  servicio, doctora o clínica, el combo final se revalida igual
  (activos exigidos, mismos 409/422); cerrar/cancelar, o mover solo la
  hora de una cita ya viva, no rebota porque el servicio se haya
  desactivado después de agendarla.
- `GET /waitlist`; `PATCH /waitlist/:id` (ambos clinic_admin/doctor/
  receptionist; superadmin pasa).
- `GET /patients?q=`; `GET /patients/:id`; `PATCH /patients/:id`;
  `GET /patients/export.csv` (`adminOnly`).
- `GET /services`; `POST /services`, `PATCH|DELETE /services/:id`
  (`adminOnly` en mutaciones). **Validación 400 sin coerción silenciosa
  en `POST`/`PATCH`** (sin crear ni pisar lo guardado): duración no
  entera, ≤0 o no múltiplo de 5 → `invalid_duration`; buffer no entero,
  negativo o no múltiplo de 5 → `invalid_buffer`; `name` presente vacío
  → `invalid_service_name` (en `POST`, sin nombre también es 400);
  `priceCents` no numérico, fraccionario, negativo o >10 000 000
  centavos → `invalid_price` (dinero en centavos enteros, sin redondear
  ni recortar en silencio); interruptores
  (`active`/`isActive`/`is_active`/`showPrice`/`show_price`) fuera de
  `true|false|0|1|'0'|'1'|'true'|'false'` → `invalid_service_flag`
  (un valor basura no desactiva el servicio). Clínica ajena o
  inexistente → 404.
- `GET /business-hours`; `PUT /business-hours` (`adminOnly`);
  `GET /blocked-slots`; `POST /blocked-slots`,
  `DELETE /blocked-slots/:id` (clinic_admin/doctor). **Horarios,
  validación 400 `invalid_business_hours` sin tocar lo guardado:** la
  lista (`businessHours`/`hours`/`items`) ausente, no-arreglo o con
  bloques no-objeto no es «cerrar todo» (solo una lista explícita
  vacía cierra todo y reemplaza el set de la clínica); día fuera de
  0–6, bloque de otra clínica (la lista es el set completo de **una**
  clínica, no se reasigna en silencio), horas que no sean `HH:MM`
  reales con apertura antes del cierre (cierre `24:00` sí vale;
  `25:00`/`16:99` no) o bloques traslapados el mismo día → 400.
  Clínica ajena o inexistente → 404.
- `GET /payments` (`adminOnly`) → `{payments, items, truncated}`
  (`payments` e `items` son la misma lista, orden
  `COALESCE(paid_at, created_at)` descendente). Lee con **`LIMIT 301` y
  recorta a 300**: devuelve a lo sumo 300 movimientos y la bandera
  **`truncated`** dice la verdad — `true` solo si había más de 300
  (existía la fila 301), `false` con exactamente 300 o menos. El resumen
  financiero suma en servidor sobre todas las filas, no sobre esta lista
  recortada. `POST /payments` (clinic_admin/receptionist);
  `GET /finance/summary` (`adminOnly`).
- `GET|PUT /settings/:key` (`adminOnly`; solo `site|faq|privacy`, otra
  clave → 400 `settings_key_not_allowed`). **Forma estricta antes de
  validar/persistir:** `site` y `privacy` deben ser **objeto** y `faq` el
  arreglo de preguntas; un valor **no-objeto** (string, número, `null` o
  arreglo en `site`/`privacy`; no-arreglo en `faq`) → 400
  `invalid_settings_value` **sin pisar** lo guardado (antes un no-objeto
  saltaba los validadores y se persistía público pisando el `site`
  válido), y JSON ilegible o cuerpo no-objeto tampoco se convierte en
  `{}` silencioso (400 `invalid_json`, sin tocar lo guardado).
  **Más 400 de settings, todos sin pisar lo guardado:** contenido
  >64 KB → `too_large`; una clave con nombre de secreto
  (`apiKey`/`secret`/`password`/`access_token`/`private_key`/
  `credential`/`token`, también anidada) en el valor público →
  `settings_secret_not_allowed` (settings se guarda público,
  `is_public=1`: un secreto pegado por error no se persiste ni se
  publica); en `faq`, cada pregunta debe ser objeto con `question` y
  `answer` de texto no vacío, si no → `invalid_settings_value`. Al guardar `site` se valida el
  contacto visible (teléfono plausible en
  `phone`/`whatsappPhone`/`whatsapp_phone`; `whatsapp` solo teléfono
  plausible, enlace `https://wa.me/...`/`api.whatsapp.com` válido o
  booleano; `whatsappUrl`/`whatsapp_url` solo ese enlace válido;
  `whatsappEnabled` solo booleano; `email`/`contactEmail`/
  `contact_email` con forma de correo; `phoneUrl`/`phone_url` solo
  `tel:+<número>` plausible o vacío, nunca `javascript:`/`http:`);
  inválido → 400 `invalid_contact`. Es validación de contacto, no crea
  canal WhatsApp. Enlaces públicos de `site`: `messengerUrl`/
  `messenger_url` y `mapUrl`/`map_url` deben ser vacío o URL
  `https://` canónica con host, sin credenciales ni `@` en la
  autoridad, sin espacios/comillas/controles ni backslash; inválidos →
  400 `invalid_messenger_url` / `invalid_map_url` (los alias
  snake_case se validan igual). Los campos públicos de
  contacto/foto/enlaces se recortan antes de guardar: lo publicado es
  lo validado. La foto sí se valida en servidor:
  `settings.site.doctorPhotoUrl` (y el alias `doctor_photo_url`) debe ser
  vacío, ruta `/images/...` same-origin sin traversal o URL `https://`
  canónica con host y sin credenciales; inválido → 400
  `invalid_doctor_photo_url`. Guardar `''` es quitar la foto (la página
  muestra iniciales). Guardar el campo tampoco sube ni publica archivo
  alguno: solo guarda la ruta/URL (sin subida a R2 hoy).
- `GET /conversations`; `GET /conversations/human-queue`;
  `GET /conversations/:id/messages`;
  `POST /conversations/:id/mark-read`.
  **Cola humana:** «esperando persona» = `status='pending'` (derivada,
  emergencia o pausa manual) o pausada con mensajes sin leer, nunca
  cerrada; la lista ordena esas primero (la que más lleva esperando
  arriba, `waiting_since` = último entrante) y `human-queue` devuelve
  solo `{waitingCount, oldestWaitingSince}` sin PII para el badge del
  panel fuera de Conversaciones. Responder como persona (`reply`)
  pausa a Inés en ese hilo antes de enviar y limpia el pendiente solo
  si el canal confirma/acepta; si falla, sigue esperando persona.
  «Ya atendí · devolver a Inés» (`resume-ai`) reactiva solo ese hilo y
  limpia el pendiente: Inés retoma recepción, no diagnostica. Un
  entrante nuevo con Inés pausada vuelve a poner el hilo en `pending`.
  **Mark-read, dos gestos equivalentes:** sí existe el endpoint separado
  `POST /api/admin/conversations/:id/mark-read` (sin cuerpo;
  **idempotente** y **tenant-scoped**: resta solo el `unread_count`
  observado, repetirlo deja el badge en 0, conversación ajena o
  inexistente → 404 sin tocar su unread, misma superficie de roles que
  lista/hilo —cualquier rol autenticado del tenant, no `adminOnly`—,
  responde `{ok:true, conversation}` y no reabre una conversación
  cerrada). La UI **no** llama ese POST: limpia el no leído al abrir el
  hilo por `GET /api/admin/conversations/:id/messages`, lectura que
  marca la conversación como leída y devuelve la conversación fresca
  para el badge — esa es la **excepción documentada** a una lectura sin
  efectos, y no se llaman ambos gestos para no restar dos veces el
  unread observado.
  `POST /conversations/:id/{pause-ai,resume-ai,reply}`. `reply` registra
  el mensaje y lo intenta enviar de verdad por el canal de la
  conversación con las mismas guardas del motor (demo/contradicción =
  `test_logged` sin salida; Messenger exige PSID + ventana 24 h; correo
  exige destinatario válido + Resend configurado): responde 201
  `{ok, sent, delivery, providerStatus, message, detail}` y solo marca
  `sent` con confirmación del proveedor; conversación cerrada → 409.
  `delivery` real: `sent` solo con id del proveedor;
  `test_logged`/`not_configured` → `queued_test` (registrado, **no**
  enviado y ningún cron lo reintenta: «cola» es solo etiqueta);
  resto → `failed`. Canal no-email se trata como Messenger; sin PSID o
  sin correo válido vinculado no se inventa destinatario. La UI ya
  refleja ese contrato: «Enviar respuesta» solo con canal que puede
  confirmar, «Guardar en cola de prueba» sin credenciales, y enviado solo
  si el API responde `sent:true` + `delivery:'sent'`.
- `GET /integrations`; `POST /integrations/:provider/test`
  (`adminOnly`; providers `messenger|deepseek|resend|turnstile|
  google_calendar`). **`configured` = puede operar de verdad**, misma
  regla fail-closed que los motores (`is*Configured`), no solo «hay una
  var»: credencial de puros espacios o con espacios internos no configura
  nada y en demo/contradicción ningún motor de mensajería/IA/Google sale
  a la red aunque existan credenciales. Como esta ruta nunca llama a la
  API de nadie, el techo es `configured_not_verified`, jamás
  «conectado». Por proveedor:
  - **Messenger:** token utilizable (recortado, sin espacios internos) y
    sin demo/contradicción → `configured:true` /
    `configured_not_verified`; token utilizable pero demo/contradicción
    frena el envío → `configured:false` / `not_configured` con ese motivo
    en `detail`; sin token utilizable → `configured:false` /
    `disconnected`.
  - **Google Calendar:** exige las **4 piezas** — `GOOGLE_CLIENT_ID` +
    `GOOGLE_CLIENT_SECRET` + `GOOGLE_REDIRECT_URI` utilizables
    (recortadas en los bordes, no vacías y **sin espacios internos**:
    un id/secret/redirect con espacios internos es secreto mal
    copiado y no configura nada) + `TOKEN_ENCRYPTION_KEY` de **≥32**
    caracteres tras recortar (esta sí admite espacios internos: es
    frase de paso AES) — **y** sin demo/contradicción →
    `configured:true` / `configured_not_verified`; id+secret solos no
    configuran. Con espacios internos en id/secret/redirect →
    `configured:false` / **`not_configured`** con ese motivo en
    `detail` (sin exponer el valor). Con las 4 piezas utilizables pero
    en demo/contradicción → `not_configured` con ese motivo. Esta ruta
    no valida que el redirect sea el host correcto ni que exista
    conexión OAuth guardada: eso lo manda
    `GET /api/admin/google/status`.
  - **Turnstile:** ambas llaves presentes tras recortar espacios
    (`TURNSTILE_SECRET_KEY` + `TURNSTILE_SITE_KEY`) →
    `configured:true` / `configured_not_verified`, también en demo
    (Turnstile es la excepción al freno demo, ver discrepancia 1); si
    falta cualquiera o viene en blanco → `configured:false` /
    `not_configured`. Ojo: secret sin site key reporta `not_configured`
    aquí pero igual bloquea la reserva pública (ver `GET /site`).
  - **Resend:** solo clave utilizable + remitente `RESEND_FROM_EMAIL`
    válido de **dominio propio** (buzón público tipo Gmail y
    `onboarding@resend.dev` no sirven) + sin demo/contradicción →
    `configured:true` / `configured_not_verified` (dominio verificado en
    Resend por confirmar en vivo). Clave sola, remitente inválido/ausente
    o demo/contradicción → `configured:false` / `not_configured` con el
    motivo real en `detail`. `reply_to` **no se usa** hoy y el correo de
    contacto nunca es remitente ni `reply_to`.
  - **DeepSeek:** sin clave → `configured:false` / `not_configured` y el
    `detail` dice la verdad conocida: cuenta creada a nombre de Pandito
    **con saldo, pero no conectada** hasta cargar la clave por el flujo
    seguro. Clave de puros espacios o con espacios internos →
    `not_configured` (mal copiada). Clave utilizable sin
    demo/contradicción → `configured:true` / `configured_not_verified`
    (conexión y saldo sin verificar en vivo); en demo/contradicción →
    `not_configured` con ese motivo. Default de panel y motor
    `deepseek-flash`; `deepseek-chat`/`deepseek-reasoner` retirados se
    normalizan a ese default.
  **`POST /integrations/:provider/test` devuelve el `status`/`detail`
  reales** de esa misma evaluación (provider desconocido → 404; audita
  `integration.test`): si no puede operar, `{ok:false, provider,
  configured:false, status, detail}` con el motivo real (sin
  credenciales, credenciales incompletas/inutilizables o demo
  bloqueando — no afirma «falta el token» si el token existe pero demo
  frena) más el aviso de que no se hizo llamada externa ni envío real;
  si puede operar, `{ok:true, provider, configured:true, status:
  'configured_not_verified', detail}` de prueba segura. `test` nunca
  hace llamada externa, envía mensaje ni gasta saldo.
- `GET|PUT /automations` (`adminOnly`): claves canónicas
  `confirmation|reminder_24h|reminder_2h|waitlist_notify|
  no_show_followup` (alias `reminder24h/reminder2h` etc. se canonizan;
  PUT parcial hace merge y no revive apagadas). **Alcance real:**
  `confirmation` y recordatorios 24 h/2 h leen este setting en citas
  creadas/reagendadas **desde el panel admin, por la recepcionista
  DeepSeek (Messenger), desde la reserva pública y desde el manage
  público (cancelar/reagendar)**: cada aviso solo se programa si su regla
  está encendida y el canal pasa la intersección regla ∩ canal de la
  paciente. **Semántica (todas las vías):** sin
  setting o sin clave = encendido sin restricción de canal; solo
  `enabled` `false`/`0`/`'false'` apaga; `channels`/`channel` acotan a
  `email|messenger|both`; `channel:'whatsapp'`, `channels:['whatsapp']`
  o `channels` vacío = **ningún canal, fail-closed**, nunca un canal
  WhatsApp (también en admin: un `channel` singular no automatizado en
  crudo ya no cae a sin restricción). **En el panel admin, canal
  WhatsApp o desconocido = ningún canal:** en `GET /automations`, una
  regla canónica guardada con `channels` sin ningún canal automatizado
  (`['whatsapp']`, `['desconocido']`, `[]`) o con `channel` singular
  presente fuera de `email|messenger|both` (`'whatsapp'` o cualquier
  desconocido) se reporta **apagada y sin canales**
  (`enabled:false`, `channels:[]`; el `channel:'email'` que acompaña
  es solo el valor inicial del selector del panel, no un canal activo:
  encenderla exige elección explícita), aunque lo guardado diga
  `enabled:true`; guardar desde el panel no la revive como correo. En
  `PUT /automations`, un `channel` presente fuera de
  `email|messenger|both` (`'whatsapp'` o desconocido) → **400
  `invalid_automation_channel`** sin tocar lo guardado y sin coerción
  a correo; lista no-arreglo o con elementos no-objeto, elemento sin
  `key` o `enabled` fuera de booleano/`0`/`1` → 400
  `invalid_automations`. `channel` omitido/`null` conserva el default
  histórico correo, y el PUT parcial hace merge sobre lo guardado: una
  regla sin canal que no viene en el PUT sigue apagada y sin canales.
  Cancelación/reagendado son
  transaccionales sin interruptor (los recordatorios que acompañan un
  reagendado de admin, DeepSeek o manage público sí se filtran por la
  regla). **Filtro pre-batch:** reserva pública, manage público y
  DeepSeek leen el snapshot `settings.automations` tenant-scoped justo
  antes de crear/mutar —manage, del tenant de la cita— y pasan
  `BookingOptions.notificationJobFilter` a booking (DeepSeek también
  filtra antes de encolar al cancelar/reagendar), así el aviso apagado o
  fuera de canal ni nace `pending` en el batch y el cron no puede
  reclamarlo; un cambio admin entre lectura y commit manda el snapshot,
  y un fallo de lectura de settings cae a defaults encendidos en todas
  las vías. **Despacho inmediato:** todas las vías despachan vía
  `processDueNotificationJobs(env, {appointmentId})` sin esperar al
  cron —admin, pública y manage tras crear/cancelar/reagendar según la
  vía, con `waitUntil` (manage salvo reagendado no-op), secretaria Inés Carranza (DeepSeek) esperada dentro de la tool porque el webhook no le pasa
  `ExecutionContext`—; en la pública el replay idempotente no
  re-despacha y un fallo de despacho no rompe la respuesta (cron de red:
  `*/5` en el repo; `*/15` en vivo hasta desplegar). **Residual:** si la pre-lectura de la cita de manage
  falla, cancelar va sin filtro ni despacho y reagendar sin filtro, con
  el cron de red (ver discrepancia 9). La carrera de pre-filtro de
  DeepSeek al crear ya no aplica: ya adoptó `notificationJobFilter`. `waitlist_notify` y
  `no_show_followup` se guardan pero **no tienen emisor** (lista de espera y seguimiento son
  manuales; defaults apagados). Sin setting guardado, confirmación y
  recordatorios van encendidos por correo en el GET; con el seed demo van
  confirmación y 24 h solo por Messenger y 2 h apagado, y las claves
  extra del seed (`demo/mode/email/whatsapp`) aparecen como filas extra
  en GET/UI aunque ningún motor las lee — en particular
  `automations.email.enabled=false` del seed **no** frena por sí solo
  jobs de correo de otros flujos. En demo/sin credenciales los jobs
  quedan `test_logged`, nunca enviados.
- `GET|PUT /templates` (`adminOnly`): claves del motor
  `appointment_confirmation|appointment_reminder|appointment_cancelled|
  appointment_rescheduled|waitlist_available`, canales `email|messenger`,
  variables `{{patient_name}} {{service_name}} {{doctor_name}} {{date}}
  {{time}} {{clinic_name}} {{code}} {{booking_url}}` (más alias que provee
  el procesador); variable desconocida se borra al renderizar. GET lee
  `notification_templates` del tenant, completa claves faltantes con el
  default del motor (p. ej. `waitlist_available`, no sembrada) y PUT
  hace upsert por `(tenant_id,key,channel)`. El procesador usa la
  plantilla guardada activa o el default. **Validación 400 en `PUT`
  sin coerción destructiva ni pisar lo guardado:** lista
  (`templates`/`items`/`value`) ausente, no-arreglo o con elementos
  no-objeto, plantilla sin `key`, `body` vacío o >10 000 caracteres →
  `invalid_templates`; `channel` presente fuera de `email|messenger`
  (`'whatsapp'` o desconocido) → **`invalid_template_channel`** (no
  cae a `email` ni pisa la plantilla de correo con ese cuerpo;
  `channel` omitido/`null` sí usa el default correo). **Límites:** guardar una clave
  fuera de las cinco no cambia ningún mensaje (la UI avisa);
  `waitlist_available` tiene plantilla/default pero **ningún emisor**
  crea ese job hoy; el seed trae confirmación/recordatorio/cancelación/
  reagendado en correo (borrador demo, sin envío prometido) y
  confirmación/recordatorio/reagendado en Messenger, sin cancelación
  Messenger sembrada (cae al default). Ninguna plantilla lleva el enlace
  personal de gestión (no se persiste); `{{booking_url}}` es solo la
  página pública para agendar otra cita.
- `GET /notification-logs` (`adminOnly`) → `{logs, items,
  notificationLogs}` (la misma lista en las tres claves). **Mezcla
  logs y jobs del tenant:** lee `notification_logs` **y**
  `notification_jobs` (cada tabla con `LIMIT 200`), marca cada fila
  con **`source:'notification_logs'` o `source:'notification_jobs'`**,
  ordena la mezcla por `created_at` descendente y recorta a **tope
  final 200** filas. Así la cola real (`pending`/`failed` de jobs) se
  ve en el panel aunque `notification_logs` esté vacía; un job ya
  procesado puede aparecer dos veces, como job y como log de intento,
  cada uno con su `status` honesto. Campos comunes
  `id`/`appointmentId`/`templateKey`/`channel`/`status`/`createdAt`
  (también en snake_case); los logs añaden `provider`/`error`/
  `sentAt` y los jobs `attempts`/`scheduledAt`/`lastError`/`sentAt`.
  `appointmentId` cruzado de otro tenant sale nulificado (ver ids FK
  arriba). Sin filas: listas vacías con `detail` de que aún no hay
  registros.
- `GET|PUT /ai-settings`; `GET|POST /knowledge-base`;
  `DELETE /knowledge-base/:id` (todo `adminOnly`). En `ai-settings` el
  modelo por defecto del panel es **`deepseek-flash`**, el mismo default
  del motor, y los retirados `deepseek-chat`/`deepseek-reasoner` (p. ej.
  guardados por el panel viejo), vacío o forma inválida se **normalizan
  a `deepseek-flash`** al leer y al guardar; un id con forma válida se
  respeta. El GET reporta `configured`/`mode` con la misma regla real:
  clave DeepSeek utilizable y sin demo/contradicción = configurada sin
  verificar en vivo; sin clave utilizable = adaptador apagado; clave con
  espacios = no utilizable;
  demo = bloquea llamadas reales. **Settings no-objeto → 400 sin pisar:**
  cuerpo no-objeto (string/arreglo/número/`null`/JSON ilegible) o
  `settings` no-objeto en el PUT → 400 `invalid_ai_settings` (o
  `invalid_json`) sin tocar lo guardado; no se convierte en `{}` que
  apague la IA y resetee tono/saludo/modelo.

Google (`/api/admin/google`, montado antes que admin y bajo el CSRF de
`/api/admin/*`; todo menos callback con `requireAuth` + `tenantScope`;
receptionist nunca opera, doctor solo su propia fila, clinic_admin/
superadmin cualquier doctora del tenant efectivo):
- `GET /status` → `{configured, missing[], redirectUriValid, scopes[],
  doctors:[{doctorId,doctorName,isActive,connected,status,calendarId,
  lastSyncAt,busySlots,canOperate}]}`. `configured` exige los 4 secretos
  utilizables (id/secret/redirect sin espacios internos; clave de
  cifrado ≥32, esta sí con espacios internos permitidos), redirect URI
  válido para este host y **no** estar en demo/contradicción;
  `missing` solo nombres, y también lista por nombre una credencial
  presente pero inutilizable (espacios internos o cifrado <32), con
  `configured:false` y cada doctora `not_configured`. `calendarId` sale
  de la conexión guardada o `'primary'` por defecto; la selección
  multi-calendario (bloqueos + destino) se lee/cambia en
  `GET|POST /calendars` validada contra la cuenta real.
  Receptionist → 403 también en `status`; doctor solo ve su fila.
- `POST /connect {doctorId}` → `{authUrl}` o 503 `google_not_configured`
  (también en demo/contradicción). Tenant/calendar del body se ignoran.
- `GET /callback (?code&state | ?error&state)`: check propio de sesión
  (con guard demo) + state HMAC; tenant/doctora solo del state verificado;
  siempre redirect 302 al panel, sin reflejar detalle de Google. En
  demo/contradicción no intercambia el código.
- `POST /disconnect {doctorId}` → purga local incondicional de tokens y
  bloqueos (también sin secretos; revocación remota solo fuera de demo).
  `POST /sync {doctorId}` → backfill + freeBusy, o 503 si no configurado
  (incluye demo), 409 sin conexión/reconexión requerida, 502 transitorio.
- `GOOGLE_REDIRECT_URI` debe ser exactamente
  `https://<host>/api/admin/google/callback` (http solo localhost en dev)
  y mismo host que la petición, o `redirectUriValid=false` y no conecta.

Webhooks (solo Messenger; sin CSRF):
- `POST /api/webhooks/zapier/messenger`: puente Zapier autorizado; valida
  el secreto del puente en tiempo constante, resuelve el consultorio por
  `page_id` exacto (desconocida = 404), deduplica por `message_id`,
  encola en D1 y responde 202; `waitUntil`/cron procesan y la respuesta
  sale por el Catch Hook. El candado `MESSENGER_TEST_PSID` limita la
  atención a la prueba controlada.
- `GET /api/webhooks/messenger`: verificación Meta con
  `META_VERIFY_TOKEN` (sin él, 503 desactivado; comparación en tiempo
  constante) → `hub.challenge` o 403.
- `POST /api/webhooks/messenger`: firma `X-Hub-Signature-256` con
  `META_APP_SECRET`, fail-closed. Único caso sin firma: `DEMO_MODE='true'`
  explícito, sin `APP_ENV='production'` y sin los secretos que el código
  revisa (token de página, DeepSeek, verify token, Resend, client secret
  de Google, sesión, cifrado y `TURNSTILE_SECRET_KEY`); `APP_ENV='demo'`
  solo **no** habilita, y en cualquier otro caso sin secreto → 503. Cuerpo ≤1 MiB, ≤100 eventos,
  idempotencia por message id. Tenant fail-closed por page_id exacto
  (`integrations.config_json.page_id` no desactivada, o `META_PAGE_ID`
  solo si hay exactamente un tenant); página desconocida se ignora, nunca
  cae a demo ni al primero. Responde guardrail/IA/fallback según
  ai-settings y conversación, pero todo envío saliente pasa por el freno
  demo de Messenger/DeepSeek. No existe webhook de ningún otro canal de
  mensajería (sin webhook ni automatización WhatsApp; el `wa.me` público
  es solo un enlace de contacto).

## Discrepancias y límites reales conocidos (código de hoy)

Estas no son promesas: son el comportamiento verificado que este contrato
no debe maquillar. Corregirlas es trabajo de código, fuera de este cierre
documental.

1. Turnstile es la excepción al «cero salidas en demo»: con secret
   configurado, reservar/waitlist sí llaman al `siteverify` de Cloudflare
   en demo/contradicción. Y secret sin site key bloquea la reserva pública
   (la UI no tiene widget que resolver). Sin secret no hay llamada ni
   exigencia de token, también en producción si se olvida configurarlo.
2. Flags de disponibilidad: el backend los manda en `GET /site`,
   `GET /availability` y `GET /manage/:token` y la UI los consume, pero
   leen estado guardado en D1 a nivel tenant (cualquier doctora, tokens
   presentes sin descifrar) y no miran demo ni frescura del sync:
   conexión previa + demo = `availabilityDemo=false` sin sincronización
   real. Verificar última sincronización antes de prometer lugares.
3. Google multi-calendario conectado (bloquean «Dra.Blanca Carranza» y
   «GINECOLOGIA INTEGRAL»), pero el OAuth sigue en Prueba: el refresh
   puede expirar (~2026-12-22) y un espejo vencido no debe presentarse
   como disponibilidad real.
4. Sin señal demo y con credenciales, los envíos salen como producción:
   el freno de salidas Messenger/Resend/DeepSeek/Google no es fail-closed
   ante vars ausentes o no estándar (el de cuentas demo sí). En demo
   explícito o contradicción sí es cero salidas de esos cuatro, con la
   excepción Turnstile del punto 1.
5. `GET /admin/integrations` y su `test` ya reportan si cada integración
   **puede operar de verdad** (`configured` con la regla fail-closed de
   los motores: en demo/contradicción Messenger/DeepSeek/Resend/Google
   caen a `not_configured` con el motivo, Resend exige clave + remitente
   de dominio propio, Google las 4 piezas utilizables —id/secret/
   redirect sin espacios internos o caen a `not_configured`, cifrado
   ≥32 con espacios internos permitidos—, Turnstile
   ambas llaves recortadas), pero su techo es
   `configured_not_verified`: **no prueban conexión ni envío en vivo**
   porque nunca llaman a la API de nadie. En particular no verifican
   token/PSID/ventana de Messenger, saldo de DeepSeek, dominio verificado
   de Resend, llaves de Turnstile contra Cloudflare, ni —en Google— que
   el redirect URI sea el de este host o que exista conexión OAuth
   guardada (eso es `GET /api/admin/google/status`). «Configurado» ahí
   significa credenciales utilizables y sin freno demo, no integración
   conectada.
6. Resend activo en la prueba controlada (dominio
   `citas.recepcionmedica.com` verificado, remitente
   `avisos@citas.recepcionmedica.com` en el Worker, no en
   `wrangler.jsonc`), pero el panel solo llega a
   `configured_not_verified` y el seed del repo aún describe el correo
   como no configurado: re-sembrar sin revisar puede revertir settings
   de correo/automatizaciones. El correo de contacto
   `ginecologiaintegralgto@gmail.com` solo va en cuerpo/contacto, nunca
   como remitente ni `reply_to`; `reply_to` no se usa.
7. Contacto visible vs. fallback del front: el backend solo publica
   tel/wa.me si `settings.site` lo declara y valida, pero el front trae
   fallback fijo 956 509 1964 (`CONFIRMED_PHONE`/`FALLBACK_SITE` y
   `ManageView`): borrar el teléfono de settings **no** lo quita de la
   página/gestión, y para otro tenant sin contacto mostraría ese número
   ajeno. Igual, el front cae al correo de contacto y al enlace
   Messenger confirmados si settings viene incompleto/inválido, y gestión
   a dirección/horario confirmados si `site` viene vacío. Y el editor
   admin solo edita `site.phone` (no
   `whatsapp`/`whatsappUrl`, que se conservan del valor cargado): cambiar
   el teléfono ahí puede dejar el `wa.me` viejo publicado.
8. Reply admin: `queued_test` no es una cola que un cron procese: es
   registro no enviado, sin reintento automático; para entregarlo hay que
   responder de nuevo con el canal configurado y fuera de demo.
9. Automations/templates: los interruptores gobiernan
   confirmación/recordatorios del panel admin, **de la recepcionista
   DeepSeek, de la reserva pública y del manage público
   (cancelar/reagendar)** (sin setting/sin clave = encendido sin
   restricción; solo `enabled` `false`/`0`/`'false'` apaga;
   `channels`/`channel` acotan a `email|messenger|both`, intersección con
   el canal de la paciente; `channel:'whatsapp'`, un canal desconocido,
   `channels:['whatsapp']` o `channels` vacío = ningún canal,
   fail-closed en todas las vías; en admin el GET reporta esa regla
   canónica apagada y sin canales y el PUT con canal
   WhatsApp/desconocido es 400 `invalid_automation_channel` sin
   coerción a correo), y todas despachan de inmediato vía
   `processDueNotificationJobs(env, {appointmentId})` tras
   crear/cancelar/reagendar según la vía, con filtro pre-batch
   `BookingOptions.notificationJobFilter` en reserva pública, manage y
   DeepSeek al crear (DeepSeek también filtra antes de encolar al
   cancelar/reagendar) para que el aviso apagado/fuera de canal ni nazca
   `pending`; replay idempotente público y reagendado manage no-op sin
   re-despacho, fallo de despacho sin romper la respuesta y cron de red (`*/5` en el repo; `*/15` en vivo hasta desplegar). Cancelación/reagendado son transaccionales sin
   interruptor y los recordatorios del reagendado van filtrados.
   Residuales:
   (a) **Snapshot:** cada vía lee `settings.automations` tenant-scoped
   justo antes de crear/mutar (manage, del tenant de la cita); un cambio
   admin entre lectura y commit no alcanza esa operación (manda el
   snapshot). Si la lectura de settings falla, rigen defaults
   encendidos en todas las vías (no es fail-closed).
   (b) **Pre-lectura de manage:** si la pre-lectura de la cita falla o no
   la encuentra, cancelar va sin filtro ni despacho inmediato y
   reagendar va sin filtro (despacha con el id de la respuesta), con el
   cron de red; en la práctica es token inválido y booking
   responde 404 sin crear jobs.
   (c) **Carrera de pre-filtro de DeepSeek, ya cerrada:** la
   recepcionista ya adoptó `notificationJobFilter` al crear, como la
   pública y manage, y filtra cancelar/reagendar antes de encolar; la
   carrera anterior (job apagado `pending` reclamable por el cron entre
   commit y cancelación posterior) ya no aplica.
   (d) `waitlist_notify`, `no_show_followup` y la plantilla
   `waitlist_available` no tienen emisor. Las claves extra del seed
   (`demo/mode/email/whatsapp`) aparecen como automatizaciones en
   GET/UI sin efecto en el motor, y `automations.email.enabled=false`
   no frena jobs de correo de otros flujos. Plantillas con clave fuera
   de las cinco del motor se guardan sin usarse.
10. MFA TOTP operativo pero opcional (`required:false`): nadie queda
    obligado por desplegarlo y las cuentas sin MFA entran como siempre.
    Residual: sin códigos de recuperación (perder el autenticador exige
    reseteo por administración) y sin obligación por rol/tenant; decidir
    esa política antes de imponerlo. `mfa_enabled` inválido o secreto
    ilegible falla cerrado (403 `mfa_not_available` en login, sesión
    revocada al resolverla).
11. El webhook sin firma en demo revisa una lista cerrada de secretos
    (incluye ya `TURNSTILE_SECRET_KEY`; no incluye p. ej.
    `GOOGLE_CLIENT_ID`, `GOOGLE_REDIRECT_URI`, `RESEND_FROM_EMAIL` ni
    `APP_BASE_URL`). Sigue exigiendo `DEMO_MODE='true'` sin
    `APP_ENV='production'` y, sin token de página ni clave DeepSeek, no
    envía ni actúa sobre citas.
12. Copy de precio: el dato es $1,200 permanente sin vigencia, pero
    textos del editor admin aún dicen «promoción vigente sin fecha de
    término / promoción permanente». No cambia precio ni horario; es copy a corregir para no contradecir «precio
    permanente, sin vigencia».
13. Producción privada con candado en app.recepcionmedica.com y repo
    privado en GitHub; cualquier conteo de archivos/tests caduca si el
    árbol cambia y hay que recontarlo sobre el árbol congelado antes de
    citarlo o de cualquier push. Cifras históricas de la demo no prueban
    el árbol actual.
14. Foto de la doctora: el flujo principal **ya cumple** el contrato
    (`settings.site.doctorPhotoUrl` editable en `SiteEditor` con vista
    previa/quitar; quitar explícito `''`/`null` → iniciales sin resucitar
    demo ni `doctors[]`; precedencia sobre `doctors[].photoUrl`; ruta demo
    descartada en tenant no demo; `<picture>` con las **4 variantes**
    WebP/JPG 900/720 presentes en `public/images/`; validación en servidor
    al guardar con 400 `invalid_doctor_photo_url`; seed enlazando
    `doctorPhotoUrl` y `doctors.photo_url` a la ruta WebP 900). Quedan
    estos desajustes honestos:
    (a) **Tombstone del seed corregido:** quitar la foto explícitamente
    (`''`/`null`) deja tombstone y **re-sembrar (re-seed) ya no resucita**
    la foto demo; se siguen mostrando las iniciales. (Antes el parche de
    upgrade la resucitaba; eso quedó corregido y reportado, pendiente de
    la puerta final sobre el árbol congelado.)
    (b) El comentario de cabecera del seed aún lista **3 variantes**
    (WebP 900/720 y JPG 900) y omite el JPG 720×880 que sí existe; es
    comentario desactualizado, no afecta datos.
    (c) `GET /site` devuelve `doctors[].photoUrl` crudo desde
    `doctors.photo_url` (sin validación de lectura); el filtro
    `https://`/same-origin y el descarte de la ruta demo en otro tenant
    son del front. Y el editor es más laxo que el servidor (acepta p. ej.
    https con credenciales), así que algo que el editor deja teclear puede
    recibir 400 al guardar.
    (d) Sigue sin haber subida a R2 ni URL R2: R2 es futuro sin servido; la
    foto recibida vive, a lo sumo, como las 4 variantes ligeras del build
    en `public/images/` y se sirve same-origin en la app con
    `noindex,nofollow`; el consentimiento de publicación sigue por
    registrar antes de abrir a pacientes.

## Reglas duras

Sin servicios prohibidos como motor (nada de Calendly/ManyChat/GoHighLevel/
Make/n8n; Zapier solo como puente Messenger autorizado, con motor propio
y disponibilidad validada en servidor), sin secretos en código ni docs,
sin datos reales en pruebas, sin abrir a pacientes hasta cerrar el
checklist y que Pandito autorice quitar el candado, todo botón funciona o
no existe, y ninguna afirmación de despliegue o integración sin
verificación en vivo.
