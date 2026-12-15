# GOOGLE-CALENDAR-OAUTH — Guía exacta de conexión del espejo

> Estado al 2026-12-07: **no conectado**. No hay proyecto de Google Cloud,
> credenciales OAuth ni consentimiento de la doctora. El código del espejo
> está listo y probado con mocks (pruebas del frente en verde:
> `tests/qa-google-routes.test.ts` + `tests/integrations.test.ts` +
> `tests/google-multi-calendar.test.ts`), pero
> hasta completar esta guía la plataforma opera sola como fuente de verdad
> y la ocupación real de Google **no** bloquea la disponibilidad.
> Sin nombres de pacientes en esta guía.

## Qué hace el espejo (y qué no)

- La plataforma/D1 es la **fuente de verdad** de disponibilidad, citas y
  recordatorios. Google Calendar es solo un espejo opcional.
- **Lectura:** freeBusy de TODOS los calendarios de bloqueo elegidos
  en panel (`busy_calendar_ids`; sin elección, solo `primary`) se
  copia a `external_busy_slots` (solo inicio/fin, sin títulos ni nombres)
  y bloquea candidatos por empalme real de intervalos. Una cita de
  30 min + 10 de separación bloquea el candidato de 40 min que traslapa;
  no se ofrecen huecos parciales.
- **Escritura:** las citas de la plataforma se copian a UN calendario
  destino elegido en panel (`write_calendar_id`; sin elección,
  `primary`) en Google con datos
  mínimos (servicio, horario, folio; nada clínico, sin nombre de la
  paciente), idempotente por `google_event_id` determinista. Cancelar
  borra el espejo; reagendar lo actualiza; tras update/delete se refrescan
  los bloqueos sin esperar al cron de 15 min.
- **Multi-calendario:** la cuenta del consultorio
  (`ginecologiaintegralgto@gmail.com`) tiene dos calendarios con agenda
  (Dra.Blanca Carranza y GINECOLOGIA INTEGRAL, lun–vie 16:40–20:40).
  Tras conectar, en panel Sistema → Google Calendar → **Elegir
  calendarios** se marcan todos los que bloquean y el destino de
  copia. Si no se elige nada, manda `primary` (compatibilidad).
  Si un calendario de bloqueo falla en freeBusy, no se toca ningún
  bloqueo previo (fail-closed).
- Eventos de todo el día marcados "libre" (transparente) no bloquean:
  vacaciones como all-day transparente no frenan reservas.
- La disponibilidad se decide contra bloqueos cacheados (cron `*/15`,
  sync manual o refresco tras update/delete). Un evento creado en Google
  hace 5 minutos puede aún no bloquear. No es anti-choque absoluto.

## Paso 0 — Saber en qué calendarios vive la ocupación (con la doctora)

Antes de conectar, con la sesión de
`ginecologiaintegralgto@gmail.com` abierta, verificar en la vista
semanal en cuál(es) calendario(s) viven las citas reales lun–vie
16:40–20:40 (color del evento → calendario dueño). Ya no es
bloqueante que vivan en un secundario: tras conectar se marcan en
**Elegir calendarios** todos los que deban bloquear (se pueden marcar
ambos) y el destino donde se copian las citas de la plataforma.

## Paso 1 — Proyecto en Google Cloud (cuenta de Pandito, dueño del SaaS)

El proyecto y las credenciales van a nombre de **Pandito** (como Resend y
DeepSeek); la doctora solo consiente el acceso a su calendario.

1. <https://console.cloud.google.com> con la cuenta de Pandito →
   crear proyecto nuevo, p. ej. `pandito-medical-ai`.
2. **APIs y servicios → Biblioteca** → habilitar **Google Calendar API**.
3. **APIs y servicios → Pantalla de consentimiento de OAuth**:
   - Tipo de usuario: **Externo**.
   - Nombre de la app: `PANDITO MEDICAL AI`; correo de asistencia: el de
     Pandito; dominio de la app: el host desplegado (cuando exista).
   - **Permisos (scopes): agregar solo estos tres** (sensibles):
     - `https://www.googleapis.com/auth/calendar.events`
     - `https://www.googleapis.com/auth/calendar.freebusy`
     - `https://www.googleapis.com/auth/calendar.calendarlist.readonly`
       (solo para listar calendarios y elegir bloqueo/destino; si una
       conexión vieja no lo trae, el espejo sigue operando y el panel
       pide reconectar únicamente para poder listar)
     Nunca `auth/calendar` (acceso total).
   - **Estado de publicación:** en modo *Prueba (Testing)* hay que
     agregar `ginecologiaintegralgto@gmail.com` como **usuario de
     prueba**, y ojo: **los refresh tokens en modo prueba caducan a los
     7 días** — el espejo se caería cada semana y el panel pediría
     reconectar. Para operación real hay que **publicar la app**
     (En producción). Con scopes sensibles, Google puede exigir
     **verificación OAuth** (revisión de la app, dominio verificado,
     política de privacidad pública) antes de quitar la pantalla de
     "app no verificada"; planearlo antes de vender el SaaS a otros
     consultorios. Mientras tanto, una sola cuenta consintiendo con la
     advertencia de app no verificada funciona, pero no es presentación
     comercial.
4. **APIs y servicios → Credenciales → Crear credenciales → ID de
   cliente de OAuth**:
   - Tipo: **Aplicación web**, nombre `pandito-medical-ai-worker`.
   - **URI de redireccionamiento autorizado** (exacto, sin barra final):
     `https://<host-desplegado>/api/admin/google/callback`
     El host debe ser el mismo que sirve el panel admin. Sin despliegue
     no hay host real que registrar: este paso espera a la URL en vivo
     (http solo se acepta en localhost/127.0.0.1 para desarrollo).
   - Guardar el **Client ID** y el **Client secret** en un gestor de
     contraseñas. Nunca por chat, nunca en GitHub.

## Paso 2 — Cargar los secretos en el Worker (flujo seguro)

Son 4 piezas; si falta una, `GET /api/admin/google/status` reporta los
nombres faltantes y conectar responde no configurado:

| Secreto | Valor |
|---|---|
| `GOOGLE_CLIENT_ID` | Client ID del paso 1 |
| `GOOGLE_CLIENT_SECRET` | Client secret del paso 1 |
| `GOOGLE_REDIRECT_URI` | `https://<host>/api/admin/google/callback` (idéntico al registrado en Google) |
| `TOKEN_ENCRYPTION_KEY` | ≥32 caracteres sin contar espacios; generar con `openssl rand -base64 32`. Cifra los tokens en D1 (AES-GCM). **No rotarla** sin reconectar Google: los tokens guardados dejarían de descifrarse |

Más `SESSION_SECRET` (≥32) para firmar el state OAuth; si falta, el
state se firma con `TOKEN_ENCRYPTION_KEY`.

Carga por Wrangler (pide el valor de forma interactiva, no queda en el
historial del shell) o por el flujo seguro de Muse:

```bash
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put GOOGLE_REDIRECT_URI
npx wrangler secret put TOKEN_ENCRYPTION_KEY
```

Verificar sin exponer valores: `npx wrangler secret list` (solo nombres)
y en el panel, Sistema → Google Calendar debe dejar de listar faltantes.
Si el redirect URI no coincide con el host, el panel lo dice
(`redirectUriValid=false`) y conectar se bloquea antes de ir a Google.

> En modo demo explícito o con señales demo contradictorias el adaptador
> hace **cero salidas a Google** aunque los secretos estén cargados.
> Conectar de verdad exige salir de demo (`APP_ENV=production`,
> `DEMO_MODE=false`) en su paso de activación, no antes.

## Paso 3 — Consentimiento de la doctora (ella misma, en Google)

1. Panel admin → **Sistema → Google Calendar** → tarjeta de la
   Dra. Blanca Carranza → **Conectar**.
2. Google muestra su pantalla oficial. Ahí la doctora inicia sesión
   **ella misma** con `ginecologiaintegralgto@gmail.com`.
   **Nunca se le pide su contraseña** en la plataforma, por chat ni por
   ningún medio. Verificar que la cuenta que muestra Google sea la del
   consultorio antes de aceptar (no hay `login_hint`: consentir con otra
   cuenta conecta el `primary` de esa otra cuenta).
3. Aceptar los permisos de eventos + ocupado/libre (sin esos no se
   conecta). El de lista de calendarios es para elegir calendarios;
   si lo desmarca, conecta igual pero no podrá listar hasta reconectar.
   Si desmarca uno requerido, la plataforma detecta los scopes concedidos, no guarda la
   conexión y el panel regresa con `reason=missing_scopes`: reintentar
   aceptando todo.
4. Al volver, el panel muestra **Conectado** y corre la primera
   sincronización (backfill de citas futuras + freeBusy). Enseguida:
   **Elegir calendarios** → marcar todos los que tengan citas reales
   (principal y/o GINECOLOGIA INTEGRAL) y el destino de copia →
   Guardar (sincroniza bloqueos al guardar). Los tokens
   quedan cifrados en `google_calendar_connections.encrypted_tokens`;
   ninguna respuesta del panel los expone.

## Paso 4 — Aceptación en vivo (cuenta de prueba primero)

Sin pacientes reales hasta pasar esto:

1. Crear en Google un evento personal 16:40–17:10 un día hábil →
   panel → **Sincronizar ahora** → el candidato 16:40 desaparece de la
   reserva pública y 17:20 sigue libre (empalme 30+10 correcto).
2. Reservar una cita de prueba en la plataforma → aparece en Google solo
   con servicio, folio y horario (sin datos de la paciente).
3. Reagendar desde admin → el espejo se mueve y el horario viejo se
   libera sin esperar al cron. Cancelar → el espejo se borra y el lugar
   se libera.
4. Borrar la copia en Google y reagendar → el espejo resucita
   (`status:'confirmed'`).
5. Con la cuenta real: confirmar que la ocupación 30+10 existente
   bloquea los candidatos empalmados y que ningún horario ya ocupado se
   ofrece como libre. Recién entonces tomar reservas reales sobre esta
   disponibilidad — y decidir qué pasa con la agenda de reservas de
   Google ("DRA. CARRANZA-") durante la transición para no duplicar
   canales de reserva.
6. **Desconectar** (panel): revoca el acceso en Google (best-effort),
   borra tokens y bloqueos locales; las citas de la plataforma no se
   tocan y los eventos ya copiados quedan en Google sin actualizarse.
7. Si el acceso se revoca desde la cuenta de Google o el refresh muere
   (`invalid_grant`: revocación, cambio de contraseña, app en prueba a
   los 7 días), la conexión se marca **error** en el panel y pide
   reconectar; los bloqueos previos quedan intactos (fail-closed).

## Qué necesita Pandito / la doctora para encenderlo

1. **URL desplegada** del Worker (sin host no hay redirect URI real).
2. **Paso 0**: en cuál(es) calendario(s) vive la ocupación, para
   marcarlos como bloqueo tras conectar.
3. Crear el proyecto de Google Cloud a su nombre (paso 1) y cargar los
   4 secretos por flujo seguro (paso 2) — nunca pegar claves en el chat.
4. Que la doctora consienta en la pantalla de Google (paso 3), con su
   cuenta del consultorio y todos los permisos.
5. Decisión de publicación OAuth: prueba (caducidad 7 días, solo para
   validar) vs. producción con posible verificación de Google (para
   operar y vender el SaaS).
6. Salir de demo solo cuando el resto de la activación esté validado
   (ver orden en `docs/INTEGRATIONS-SETUP.md`).
