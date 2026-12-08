# REVIEW-GOOGLE — Google Calendar espejo opcional (agente 4/15, revisión final)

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

Fecha: 2026-12-07. Alcance: estado final del espejo opcional contra la
decisión de Pandito en `CONTRACT.md`: **plataforma/D1 = fuente de verdad;
Google Calendar solo espejo** (sus ocupados bloquean, las citas se copian,
sin credenciales desactivado, desconexión borra tokens). Revisados
`worker/index.ts`, `worker/routes/google.ts`, `worker/routes/admin.ts`,
`worker/integrations/{google-calendar,cron}.ts`,
`worker/booking/availability.ts`, `src/admin/views/System.tsx`,
`docs/INTEGRATIONS-SETUP.md` y pruebas. Este documento es el único archivo
escrito por este agente; no se tocó código. Sin nombres de pacientes.

## Sincronización de cierre (2026-12-07)

- **Google Calendar:** espejo v1 solo sobre calendario **`primary` y no
  conectado** (sin credenciales OAuth ni consentimiento); un calendario
  secundario con agenda **no** bloquea. freeBusy es **fail-closed**:
  error por calendario o intervalo inválido ⇒ no se tocan los bloqueos
  previos (reemplazo en batch atómico).
- **DeepSeek:** cuenta con saldo, pero **sin clave cargada y apagado**
  (`ai-settings.enabled = false`); no está conectado en runtime.
- **Resend:** **sin clave ni dominio verificado**, en `test_logged` sin
  correos reales; `reply_to` **retirado/no usado** hasta autorización
  explícita de Pandito (no es un pendiente pasarlo) y el correo de
  contacto nunca es remitente ni `reply_to`.
- **Mensajería:** **solo Messenger** automatizado; WhatsApp/teléfono
  `956 509 1964` solo contacto humano.
- **Finanzas:** dinero en **centavos enteros** y **sin cobros reales**
  (sin pasarela); conectar Google no habilita cobros.
- **Callback correcto:** `https://<host>/api/admin/google/callback`
  (también ya corregido en `docs/INTEGRATIONS-SETUP.md`; no usar ningún
  callback viejo con segmento extra).
- **Cierre general:** **smoke 15/15 pendiente** (puerta de 15 pasos no
  ejecutada/aprobada) y **sin repo, sin deploy y sin URL** verificados;
  sin host desplegado no hay redirect URI real que registrar ni
  aceptación en vivo posible.

## Veredicto en una línea

**Código listo, espejo apagado:** router montado, UI en Sistema, hook de
admin y bloqueo freeBusy por empalme real ya existen en código, con
`primary` forzado (no se acepta `calendarId` del cliente ni de una fila
vieja). La cifra de 73 pruebas verdes (26 de
`tests/qa-google-routes.test.ts` + 47 de `tests/booking.test.ts`) es
**histórica de aquella revisión**, no una corrida verificada sobre el
árbol congelado de cierre ni una verificación en vivo. **Nadie ha
conectado Google todavía**: el espejo opcional está desactivado, sin
credenciales OAuth, sin pantalla de consentimiento y sin el
consentimiento de la doctora; además no hay repo, despliegue ni URL, y
la foto sigue sin publicar. Hasta entonces la ocupación real de su
calendario no bloquea nada y cualquier disponibilidad mostrada en local
es de ejemplo, no real.

## Ya implementado (no rehacer)

### Router montado

- `worker/index.ts` monta `app.route('/api/admin/google', googleRouter)`
  **antes** de `adminRouter`, con `requireSameOrigin` en `/api/admin/*`.
  Ya no es código muerto (cierra el P1-1 de la revisión anterior).
- Endpoints (`worker/routes/google.ts`): `GET /status`,
  `POST /connect {doctorId}`, `GET /callback`, `POST /disconnect`,
  `POST /sync` («Sincronizar ahora»: backfill acotado a 100 citas futuras
  + freeBusy; también corre al conectar, en `waitUntil`).
- Seguridad del callback (cierra P1-2): sesión propia con redirect
  (sin sesión ⇒ `?google=error&reason=session_expired`, no se intercambia
  el código), state HMAC verificado, tenant del state == tenant del
  usuario (superadmin exceptuado) y `canOperateGoogle` sobre la doctora
  del state (clinic_admin/superadmin, o la propia doctora enlazada;
  receptionist nunca). Tenant/doctora jamás salen de otro parámetro.
  Errores con enum cerrado en `?reason=`, sin reflejar detalle de Google.
- Desconexión con purga local incondicional e idempotente en la ruta
  (tokens, busy slots y `doctors.google_calendar_id` fuera aunque el
  adaptador no pueda descifrar o falten secretos; cierra P1-3).
- Auditoría en connect/callback/disconnect/sync; rate limits en
  connect (10/10 min) y sync (1/min por doctora); ninguna respuesta
  expone tokens ni valores de secretos, solo nombres de variables.

### Callback y env exactos

- `GOOGLE_REDIRECT_URI` debe ser exactamente
  **`https://<host>/api/admin/google/callback`** (mismo host que sirve el
  panel; http solo localhost/127.0.0.1 en dev). La ruta lo valida
  (`CALLBACK_PATHNAME`, `isRedirectUriValid`): si no coincide,
  `status` devuelve `redirectUriValid=false` y connect/sync responden
  503 `google_not_configured` en vez de mandar a un error de Google.
- Configuración completa = 4 secretos: `GOOGLE_CLIENT_ID`,
  `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `TOKEN_ENCRYPTION_KEY`
  (esta última ≥32 caracteres según la ruta; generar con
  `openssl rand -base64 32`). En `wrangler.jsonc` no hay variables
  Google: los secretos se cargan fuera del repo y hoy no están cargados.
- ✅ `docs/INTEGRATIONS-SETUP.md` ya indica el callback correcto
  `/api/admin/google/callback` en la tabla de env, el ejemplo `.dev.vars`
  (solo nombres) y el paso de configuración. Registrar en Google Cloud
  exactamente ese redirect URI; cualquier variante vieja produce
  `redirect_uri_mismatch` y `redirectUriValid=false`.

### UI Sistema

- `GoogleCalendarCard` (`src/admin/views/System.tsx`): tarjeta propia por
  doctora con estado real del endpoint `/status` (conectado / desconectado
  / error-reconectar / opcional-desconectado), busy slots, último sync y
  botones Conectar / Sincronizar ahora / Desconectar según `canOperate`.
  Google se excluye de la rejilla genérica de integraciones, así que el
  estado engañoso de `GET /api/admin/integrations` (ver pendientes) ya no
  se muestra en el panel.
- Sin secretos: botón deshabilitado a propósito y aviso con los **nombres**
  de variables faltantes; si el redirect URI no coincide con el dominio,
  lo dice. Texto honesto: plataforma = fuente de verdad, la doctora
  consiente en la pantalla oficial de Google con su cuenta (la plataforma
  nunca pide su contraseña), scopes en lenguaje claro.
- Regreso del callback: lee `?google=connected|cancelled|error&reason=…`,
  abre Integraciones, muestra toast en español por motivo y limpia el
  query con `history.replaceState`. Solo navega a `authUrl` si empieza
  con `https://accounts.google.com/`.

### Hook admin (cierra P1-5a)

- `worker/routes/admin.ts` (`googleSync`/`fireGoogleSync`, import dinámico,
  `executionCtx.waitUntil`, todo error tragado: Google jamás revierte la
  cita local):
  - Crear cita activa ⇒ `create`.
  - PATCH: cancelar o cerrar cita futura ⇒ `delete`; reagendar, reactivar
    o cambiar doctora/servicio/clínica ⇒ `update`/`upsert`.
  - Cambio de doctora: `delete` en la anterior **antes** del UPDATE
    (el adaptador resuelve el calendario desde la fila actual) y, si el
    batch local falla, `upsert` de restauración en la anterior.
  - `POST /appointments/:id/cancel` ⇒ `delete`.
  - Tras cada `delete` se refrescan los `external_busy_slots` de esa
    doctora, para que el espejo borrado no siga bloqueando como fantasma
    hasta el cron.
- Sigue sin red de reintentos: si un sync falla (red, 5xx, cuota) el error
  se traga y nadie reintenta; el cron `*/15` solo refresca freeBusy, no
  reconcilia eventos. La recuperación hoy es manual («Sincronizar ahora»
  hace backfill de citas futuras activas) o al reconectar. Aceptable para
  v1 si se dice tal cual; no prometer espejo garantizado.

### Calendario real 30+10 y freeBusy por empalme

- Agenda real verificada en solo lectura (2026-12-07, sin nombres de
  pacientes): lun–vie 16:40–20:40, muchas citas de **30 min con 10 de
  separación** (p. ej. 16:40–17:10, siguiente 17:20) y algunas de 40.
  La plataforma ofrece chequeo de 40 min: 6 candidatos 16:40, 17:20,
  18:00, 18:40, 19:20 y 20:00 (termina 20:40).
- freeBusy importa solo intervalos `[inicio, fin)` a
  `external_busy_slots` (sin títulos, nombres ni descripciones),
  horizonte 60+1 días, fail-closed: error por calendario o intervalo
  inválido ⇒ no se tocan los bloqueos previos; reemplazo en batch atómico.
- El bloqueo es por **empalme real de intervalos semiabiertos** contra la
  ocupación completa del candidato, nunca por igualdad de inicio
  (`worker/booking/availability.ts`; `checkBlocked` de admin usa la misma
  condición `starts_at < fin AND ends_at > inicio`). Consecuencias:
  - Ocupado 16:40–17:10 (30+10) bloquea el candidato 16:40–17:20, pero
    **no** el de 17:20: los 10 min de separación no son ocupación y
    tocarse no traslapa.
  - Cadena 16:40–17:10 + 17:20–17:50 bloquea 16:40 y 17:20.
  - Ocupado parcial 17:00–17:30 bloquea 16:40 **y** 17:20 aunque no
    coincida ningún inicio.
  - No se acorta el chequeo ni se ofrece el hueco restante de un 30+10.
  - Probado en `tests/booking.test.ts` («external_busy_slots bloquea por
    empalme real 30+10»).
- Ventana residual: la disponibilidad se decide contra busy cacheados
  (cron `*/15` o sync manual). Un evento creado en Google hace 5 min aún
  no bloquea; no hay re-chequeo freeBusy al confirmar la reserva. No
  prometer anti-choque absoluto.

## Pendiente para encenderlo (en orden)

1. **Credenciales OAuth:** proyecto en Google Cloud con Calendar API
   habilitada, credenciales OAuth 2.0 (aplicación web) y los 4 secretos
   cargados en el Worker, con el redirect URI exacto de arriba.
2. **Pantalla de consentimiento:** declarar **ambos** scopes sensibles
   (`calendar.events` + `calendar.freebusy`; nunca `auth/calendar`).
   En modo testing los refresh tokens caducan a los 7 días; uso público
   SaaS requiere verificación OAuth de Google. Planearlo antes de
   venderlo a otros consultorios.
3. **Consentimiento de la doctora:** desde Sistema → Conectar, ella misma
   autoriza en Google con la cuenta del consultorio y acepta todos los
   permisos. Nunca pedirle su contraseña. Verificar que la cuenta que
   muestra Google sea la del consultorio antes de aceptar.
4. **Qué calendario(s):** v1 conecta solo `primary` (fijo, no se acepta
   `calendarId` del cliente) y freeBusy consulta únicamente ese calendario
   (`items: [{id: auth.calendarId}]`). La cuenta real tiene **dos**
   calendarios con agenda; si parte de la ocupación vive en el secundario,
   esa parte **no** bloqueará y las citas se copiarán al principal.
   Antes de afirmar que la agenda real bloquea, confirmar con la doctora
   en cuál calendario vive la ocupación y cuál es el `primary` de esa
   cuenta; si no coinciden, hace falta selector/multi-calendario en
   freeBusy (un solo destino de escritura) antes del lanzamiento real.
5. ~~Corregir el callback en `docs/INTEGRATIONS-SETUP.md`~~ — **hecho**
   (ya es `/api/admin/google/callback`). Queda alinear
   `GET /api/admin/integrations` + `/integrations/:provider/test`:
   hoy marcan Google «configured» solo con client id+secret y el test
   responde `ok:true` sin verificar. La UI ya no lo muestra, pero la API
   sigue pudiendo engañar a otro consumidor.

## Huecos que quedan en el adaptador (no bloquean conectar, sí prometer)

- **Scopes concedidos sin verificar:** `tokenRequest` descarta el campo
  `scope` y se guardan siempre los scopes pedidos. Si la doctora desmarca
  un permiso en el consent granular, la conexión queda «connected» pero
  freeBusy o la escritura fallarán 403. La UI ya tiene texto para
  `missing_scopes`, pero el backend nunca lo emite (no hay campo `code`
  en `GoogleSyncResult`).
- **`invalid_grant` invisible:** si el refresh token muere (revocación,
  cambio de contraseña, app en testing a los 7 días), los callers dicen
  `no_connection`, la fila sigue `connected` y el cron reintenta cada
  15 min sin que el panel pida reconectar. Tampoco se guarda un refresh
  token rotado si Google lo devuelve en un refresh.
- **Evento borrado en Google no resucita solo:** `eventBody` no lleva
  `status:'confirmed'`; un PATCH sobre el evento cancelado puede reportar
  `synced` sin espejo visible. Arreglo de una línea, verificar en vivo.
- **El espejo se bloquea a sí mismo:** los eventos espejo son opacos y
  freeBusy los devuelve como ocupados. Reagendar a un horario que se
  traslapa con el propio espejo choca contra ese busy, porque ni
  `excludeAppointmentId` (público) ni `checkBlocked` (admin) excluyen el
  ocupado externo de la propia cita. Mitigado en parte (delete refresca
  busy; backfill va antes que busy en connect/sync), pero create/update
  del hook admin no refresca busy después. Documentarlo en la UI o
  refrescar busy tras cada mutación del espejo.
- Menores ya conocidos: sin PKCE (no obligatorio con `client_secret`),
  cifrado AES-GCM sin AAD ni versión de clave (rotar
  `TOKEN_ENCRYPTION_KEY` = todas reconectan; la purga de desconexión ya
  sobrevive a eso), `loadConnection` acepta filas no-`connected` salvo
  `disconnected`, state sin `userId` (mitigado por el check de
  tenant/rol del callback), zona horaria global del Worker y no por
  clínica, cron secuencial por doctora.

## Aceptación manual (cuenta de prueba primero, sin pacientes reales)

Con credenciales cargadas y callback exacto: conectar desde Sistema con
la cuenta correcta → crear evento personal 16:40–17:10 en Google →
«Sincronizar ahora» → el candidato 16:40 desaparece de la reserva pública
y 17:20 sigue libre → reservar cita → aparece en Google solo con servicio,
folio y horario (sin datos de la paciente) → reagendar y cancelar desde
admin y desde manage → el espejo sigue y el lugar se libera sin esperar
al cron → borrar la copia en Google y reagendar → verificar si resucita
(hueco `status:'confirmed'`) → desconectar → tokens/busy fuera, horarios
libres, eventos copiados quedan en Google sin actualizarse → revocar el
acceso desde la cuenta Google → hoy el panel **no** lo marca error
(hueco `invalid_grant`); anotarlo como conocido hasta arreglarlo.
Con la cuenta real, repetir la comprobación de empalme contra su
ocupación 30+10 y confirmar qué calendario(s) traen la agenda antes de
tomar reservas reales sobre esta disponibilidad.

**Estado honesto final:** adaptador + router + UI + hook admin listos y
probados con mocks; conexión OAuth, consentimiento y verificación en
vivo pendientes. El espejo permanece desactivado y la plataforma opera
sola como fuente de verdad.
