# Tenant real: conversión de `tenant-demo` a slug `ginecologia`

> **Estado: preparado, NO aplicado.** Nada de este documento autoriza por
> sí solo tocar D1, desplegar ni quitar el candado
> `MESSENGER_TEST_PSID`. La conversión se ejecuta solo con autorización
> expresa de Pandito, con él presente para aprobaciones, y el candado
> sigue puesto después: convertir el tenant **no** abre a pacientes.
>
> Herramienta: `scripts/tenant-real-convert.mjs` (solo genera SQL, no se
> conecta a D1). Verificado en local con `--self-test` (SQLite en
> memoria con migraciones + seed: la puerta bloquea, la conversión es
> idempotente y lo preservado queda intacto).

## Qué se convierte y qué no

- `tenants`: `slug 'demo' -> 'ginecologia'`, `is_demo 1 -> 0`.
- **El id interno sigue siendo `tenant-demo` a propósito.** Cambiarlo
  rompería FKs en ~25 tablas, `google_calendar_connections` y el
  enrutado Messenger/Zapier (`integrations.config_json.page_id`,
  `worker/routes/webhooks.ts` `resolveTenant`). El id no es visible al
  público. Igual se quedan ids internos `clinic-demo`, `doctor-demo`,
  `int-demo-*`, `tpl-demo-*`: renombrarlos es riesgo sin beneficio.
- Página pública resultante: `ginecologia.recepcionmedica.com`
  (`worker/lib/tenant-host.ts` ya mapea `<slug>.recepcionmedica.com` y
  el hostname manda sobre `?tenant=` en `worker/routes/public.ts`).

## Evidencia (D1 remota, solo lectura, conteos sin PII, 2026-12-15)

| Dato | Conteo |
|---|---|
| Tenants | 1 (`demo|1|active`) |
| Usuarios demo / reales activos | 3 / 1 (`superadmin`, sin tenant) |
| Pacientes (seed / total) | 5 / 9 |
| Citas (seed / total) | 5 / 10 (`demo`: 2 confirmed, 1 reserved, 1 pending, 1 cancelled; `web`: 4 cancelled, 1 reserved pasada; **0 futuras activas no-seed**) |
| Citas activas con `google_event_id` | **4** (2 confirmed, 1 reserved, 1 pending) |
| Pagos (seed / total) | 2 / 2 (ningún pago real) |
| Conversaciones / mensajes | 7 / 112 (1 seed; el resto, prueba bajo candado) |
| Jobs / logs / webhook_events | 19 / 10 / 54 (accionables: 0 / 0) |
| Consentimientos / slots / historial | 14 / 40 / 15 |
| Settings | 6 claves: `ai-settings, automations, booking, faq, privacy, site`; `site.demo=1`, `ai-settings.enabled=true`, reglas de Inés con frase «prueba controlada» |
| Settings con palabra «demo» | `automations, privacy, site` |
| Integrations | deepseek/turnstile/meta_messenger `not_configured` (deepseek y turnstile con `demo:true` en config), google_calendar y resend `connected` |
| Google | 1 conexión `connected`; `external_busy_slots` 19 (0 seed: son bloqueos reales) |
| Servicios | 1 activo real + 4 demo inactivos |
| Plantillas / KB | 8 / 18 (plantillas ya sin palabra «demo»; KB con «demo»: `kb-telefono-correo`) |
| Bloqueo seed / espera seed | 1 / 1 |
| Suscripción | `demo:trial` |
| Doctora enlazada a usuario demo | 1 (`doctor-demo.user_id = user-demo-doctor`) |

## Decisiones

### Se purga (todo lo transaccional del tenant)

Pacientes, citas (+slots/historial), pagos, conversaciones y mensajes,
lista de espera, consentimientos, `notification_jobs/logs`,
`webhook_events`, usuarios demo (+sus sesiones), servicios demo
inactivos, bloqueo seed y ocupado-externo seed.

- **Conversación de Pandito: se purga también** (queda en el respaldo).
  Es historial de prueba bajo candado; conservarla contaminaría el
  contexto de Inés, el conteo de no leídos y la ventana de 24 h, y
  quedaría enlazada a un paciente de prueba. Su siguiente mensaje crea
  conversación limpia y saludo nuevo de Inés: aceptable y más honesto
  para el arranque real.
- Purga **total**, no solo filas seed: las filas no-seed son de la
  prueba controlada (0 citas futuras activas, 0 pagos reales). Las
  puertas del SQL abortan si eso deja de ser cierto (ver abajo).

### Se preserva (configuración real)

Clínica, doctora con foto real, horarios, servicio estrella, las 6
claves de `settings` (incl. `ai-settings` con Inés Carranza y
`automations`), KB, plantillas, las 5 filas de `integrations` (el
enrutado Zapier/Messenger por `page_id` no se toca; los secretos del
Worker tampoco), `google_calendar_connections` (tokens cifrados
intactos), `external_busy_slots` reales, `audit_logs` (historial, se
añade fila `tenant.convert_real`) y el superadmin real.

- La IA queda **pausada** (`ai-settings.enabled=false`) al convertir y
  se reactiva a mano tras verificar. Inés no se borra ni se reescribe.
- Suscripción `demo:trial` -> `manual:active`, $0, sin periodo: no se
  inventa precio ni cobro; la decisión comercial es de Pandito.
- Banderas: se quita `settings.site.demo` y `demo:true` de
  deepseek/turnstile en `integrations.config_json` (sin cambiar
  `status`: `meta_messenger` sigue `not_configured` porque el puente
  real es Zapier y la honestidad del panel ya lo refleja).

### Puertas de seguridad del SQL (si una falla, todo es no-op)

Cada sentencia de `02-convert.sql` lleva la misma guarda; solo la
pausa de IA corre siempre. Bloquea si: no hay usuario real activo,
`ginecologia` ya es de otro tenant, hay cita futura activa no-seed,
hay pago `paid` no-seed, o hay citas activas con `google_event_id`
sin la atestación `--google-orphans-cleared`.

**Eventos Google fantasma (riesgo principal):** hay 4 citas activas
con evento espejo. Borrarlas en D1 no borra el evento en Google: el
sync lo traería de vuelta como `external_busy_slots` y bloquearía
horarios reales (las seed son de enero 2027). Antes de convertir,
borrar esos eventos de prueba **en Google Calendar** (calendario
destino del espejo) y esperar/verificar el sync de ocupados; recién
entonces generar el SQL con `--google-orphans-cleared`. No cancelar
desde el panel sin apagar antes `automations`: podría disparar avisos
a destinatarios de prueba por Resend/Messenger ya activos.

## Cambios de código necesarios (antes o en la misma ventana)

Sin estos, el flip de slug rompe cosas visibles aunque D1 quede bien.
Estado 2026-12-15 (oleada 2, sin deploy ni D1, candado intacto):
puntos 1–5 hechos en código con tests; el 6 y los textos en datos
preservados (7) siguen pendientes de la ventana de conversión.

1. **Foto de la doctora: HECHO.** `isBlancaTenant` en
   `src/public/data.ts` reconoce el consultorio por identidad (id
   interno `tenant-demo` o slug `demo`/`ginecologia`), no por
   `isDemo`: con slug `ginecologia` e `is_demo=0` la foto real no se
   borra; en otro tenant sigue siendo foto ajena. Igual para contacto
   confirmado y FAQ de respaldo.
2. **Enlaces de reserva/manage: HECHO.** `tenantPublicOrigin` en
   `worker/integrations/types.ts`: con `APP_BASE_URL` en `app.`
   (panel, no cambia) `bookingUrl`/`manageUrl` salen en
   `https://<slug>.recepcionmedica.com` (p. ej.
   `https://ginecologia.recepcionmedica.com/?reservar=1&tenant=ginecologia`).
   Slug reservado (`demo`) o base fuera del dominio de marca: se
   conserva la base tal cual. Cableado en DeepSeek (sideEffects) y en
   el enlace manage del correo (`notifications.ts`, slug del tenant
   de la cita).
3. **Defaults `tenant=demo`: HECHO.** El front deriva el slug del
   hostname (`resolvePublicTenantSlug` en `src/lib/api.ts`, usado en
   `PublicApp`/`ManageView`): en `<slug>.recepcionmedica.com` manda
   el hostname. En host demo (workers.dev/localhost) el servidor
   (`requirePublicTenant` en `worker/routes/public.ts`) cae al único
   tenant trial/active si el slug `demo` ya no existe, y el slug real
   viaja en la respuesta; con cero o varios tenants, 404 sin adivinar.
   workers.dev queda como URL de preview del único consultorio, no
   canónica (su cáscara conserva `noindex`).
4. **Banner DEMO: HECHO.** El payload manage trae `tenant.isDemo`
   (`ManagedAppointment.tenant` desde `tenants.is_demo`, fail-closed
   sin fila) y ni la pública ni `/manage` muestran banner durante la
   carga sin conocer `isDemo`; cargado, solo `false` explícito lo
   retira.
5. **`index.html`/manifest/offline «Demo» + `noindex`: HECHO
   dinámico.** Los estáticos nacen DEMO + `noindex,nofollow`
   (fail-closed demo/desconocido/D1 sin contestar). El Worker
   (`worker/lib/public-shell.ts` + `maybeTransformShell` en
   `worker/index.ts`, con la cáscara en `run_worker_first` de
   `wrangler.jsonc`) retira el texto Demo solo con tenant real
   confirmado (`is_demo=0`) y el `noindex` solo en la landing
   `/`/`/index.html` del subdominio real; `/manage`, `/admin`,
   offline y workers.dev conservan `noindex` siempre. El hash CSP de
   la guía de instalación se recalcula sobre el script transformado.
   Residual: una PWA ya instalada puede conservar manifest/cáscara
   Demo en caché del service worker hasta que actualice (la
   navegación online es network-first y refresca la cáscara).
   Las legales (`worker/routes/legal.ts`) conservan su `noindex`.
6. **Nunca re-correr `migrations/seed-demo.sql` tras convertir.**
   Resucitaría usuarios/pacientes/citas demo (`INSERT OR IGNORE` por
   id). Retirar el seed del flujo de producción o ponerle guarda que
   aborte si el tenant ya es `ginecologia/is_demo=0`. Las vars del
   repo ya van en producción (`APP_ENV=production`,
   `DEMO_MODE=false`, `APP_BASE_URL=https://app.recepcionmedica.com`);
   verificarlas igual antes de desplegar, sin tocar el candado.
7. **Textos «demo/prueba» en datos preservados:** en el seed ya se
   limpiaron (solo código/seed, sin tocar D1) la frase «prueba
   controlada solo con Pandito» de las reglas de Inés, las banderas
   `demo`/`mode` de `settings` preservados y el aviso de privacidad
   demo del seed. En la D1 viva siguen los textos actuales: revisar
   en panel antes de abrir (reglas de Inés, `settings.automations`,
   `settings.privacy` —aviso legal real es frente aparte— y KB
   `kb-telefono-correo`), no en la conversión con candado.

## Orden exacto de ejecución (cuando Pandito autorice)

1. Código de la lista anterior desplegado y verificado **todavía en
   demo y con candado** (la demo debe seguir viéndose demo:
   `isDemo=true` manda).
2. Ventana tranquila: Pandito sin mandar mensajes de prueba. Pausar
   Inés en el panel (`ai-settings.enabled=false`) y confirmar
   jobs/webhooks accionables en 0.
3. **Respaldo previo:** bookmark Time Travel
   (`wrangler d1 time-travel info pandito-medical-ai`) +
   `wrangler d1 export pandito-medical-ai --remote --output <fuera-del-repo>.sql`,
   cifrar con `scripts/backup-local.mjs`, `verify` OK, borrar el SQL
   en claro. Nunca a GitHub/chat (trae hashes y datos de prueba).
4. Borrar en Google Calendar los 4 eventos espejo de prueba y
   verificar que el sync de ocupados ya no los bloquea.
5. Generar SQL: `node scripts/tenant-real-convert.mjs --emit /tmp/tenant-real --google-orphans-cleared`
   y correr `01-precheck.sql` (solo lectura) contra D1 remota:
   bloqueos en 0, `users_real_active >= 1`.
6. Aplicar `02-convert.sql` con `wrangler d1 execute ... --remote
   --file=...`. Es idempotente: si algo se corta, re-correr el mismo
   archivo completa sin duplicar (D1 no garantiza atomicidad de
   archivo; la guarda + idempotencia son la red).
7. Correr `03-verify.sql`: ver tabla de ceros abajo.
8. Smoke con candado puesto: `ginecologia.recepcionmedica.com` carga
   sin banner DEMO y con foto; `GET /api/public/site` devuelve
   `slug=ginecologia, isDemo=false`; login del superadmin real en
   `app.` y tenant sin etiqueta «(demo)»; enlace de reserva generado
   apunta al subdominio; mensaje de prueba de Pandito por Zapier
   responde Inés solo tras reactivar la IA (paso 9). Si el smoke crea
   paciente/cita de prueba, re-correr `02-convert.sql` los purga.
9. Reactivar Inés (`ai-settings.enabled=true`) solo con el OK de
   Pandito. **El candado `MESSENGER_TEST_PSID` no se toca en esta
   conversión**; abrir a pacientes es otra decisión, con los textos
   del punto 7 de código ya corregidos.

## Verificación: conteos que deben dar cero

`users_demo, patients, appointments, appointment_slots,
appointment_history, payments, conversations, messages, waitlist,
consents, notification_jobs, notification_logs, webhook_events,
blocked_seed, external_busy_seed, services_demo, doctor_user_demo`
= **0**, y `tenant = ginecologia|0|active`, `ai_enabled =
false_or_absent`, `site_demo_flag = absent`, bloqueos = 0.
Preservados > 0: `clinics_kept, doctors_kept, business_hours_kept,
services_active_kept (=1), settings_kept (=6), kb_kept,
templates_kept, integrations_kept (=5), google_connected_kept (=1),
external_busy_kept` (solo bloqueos reales), `users_real_active >= 1`.

## Rollback

- **Solo metadatos** (slug/is_demo/banderas/suscripción):
  `04-rollback-metadata.sql`. No restaura lo purgado y deja la IA
  pausada. Útil si el problema es de slug/enlaces, no de datos.
- **Completo:** restaurar el respaldo cifrado previo o D1 Time Travel
  al bookmark del paso 3. Es destructivo para todo lo escrito después
  (incl. mensajes/citas nuevas) y exige autorización de Pandito y
  escrituras detenidas. Guardar el `previous_bookmark` que imprime la
  restauración. Los eventos borrados en Google no vuelven con D1.
- Código: rollback de Worker no revierte D1 ni secretos
  (`docs/DEPLOY.md` §9).

## Riesgos residuales

- Conversión con la IA encendida o mensajes entrando a mitad de
  purga: mitigado pausando Inés antes y en el propio SQL; un mensaje
  de Pandito durante la ventana crearía conversación nueva que la
  purga borraría (solo prueba, bajo candado).
- Re-correr el seed o desplegar `wrangler.jsonc` demo tras convertir:
  resucita demo/revierte vars. Ver punto 6 de código.
- `webhook_events` purgados: un reintento viejo de Zapier/Meta podría
  reprocesarse como nuevo; accionables hoy = 0 y la cola Zapier
  terminaliza lo viejo, riesgo bajo y aceptado a cambio de no guardar
  payloads de prueba.
- La suscripción `manual` es marcador, no modelo comercial: definir
  plan/cobro con Pandito antes de vender a otros consultorios.
