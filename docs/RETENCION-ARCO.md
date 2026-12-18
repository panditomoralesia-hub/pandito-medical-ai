# Retención y ARCO operativo — Recepcion Medica

Estado: **dry-run, purga real NO activada** (oleada 2, 2026-12-15).
Los plazos son los del borrador de `worker/routes/legal.ts` §7 y siguen
pendientes de revisión legal; este documento no afirma cumplimiento
normativo. Código: `worker/integrations/retention.ts`, hook en
`worker/integrations/cron.ts`, endpoint en `worker/routes/admin.ts`.

## Cómo corre hoy

- `RETENTION_PURGE_ENABLED="false"` en `wrangler.jsonc`: cada día en la
  ventana 10:00–10:59 UTC (04:00–04:59 America/Mexico_City) el cron
  cuenta registros vencidos y loguea **solo conteos por categoría, sin
  PII ni ids**. Dry-run = solo `SELECT`: cero escrituras en D1, ni
  siquiera fila de auditoría.
- Sin la variable, o con cualquier valor que no sea el string exacto
  `false`/`true`, el hook es inerte y ni lee D1.
- Endpoint admin de solo lectura (clinic_admin/superadmin, acotado al
  tenant de la sesión; superadmin indica `?tenantId=`):

  `GET /api/admin/retention/dry-run`

  Devuelve conteos, cortes de fecha y `purgeEnabled`. Siempre dry-run:
  ningún parámetro puede activar la purga. La única escritura es la
  fila de auditoría de la consulta (conteo total, sin PII).
  `rate_limits` es global y en este endpoint reporta 0.

## Plazos aplicados (legal.ts §7)

| Categoría | Plazo | Acción al vencer |
|---|---|---|
| Contacto y citas | 24 meses de la **última** cita | Anonimizar paciente y citas (fuera nombre/teléfono/correo/PSID/nacimiento/notas/folio; queda esqueleto operativo para agregados) |
| Conversaciones Messenger | 12 meses del último mensaje | Borrar mensajes + conversación en D1 |
| Lista de espera | 6 meses del registro | Borrar registro |
| Notificaciones y bitácora | 12 meses | Borrar jobs terminales y logs |
| Enlace de gestión | 7 días tras el fin de la cita | Anular `manage_token_hash` |
| Auditoría/seguridad | 12 meses | Borrar `audit_logs`; `webhook_events` terminales igual (payload con texto/PSID) |
| Contadores antibots | Al vencer su ventana | Borrar `rate_limits` expirados |
| Sesiones admin | Al expirar | Borrar sesiones expiradas |

## Tablas nuevas: solo conteo, sin purga

`provider_identities`, `user_invitations`, `lab_results`,
`lab_result_access_logs`, `booking_intakes`, `crm_cases`, `ai_turns`,
`ai_model_calls` y `ops_incidents` (migraciones 0003-0009) aparecen en
el dry-run como `dryRunOnlyCounts` (+ `dryRunOnlyTotal`), con el corte
análogo más conservador (conversaciones/auditoría 12 meses, resultados
24 meses y solo terminales, incidentes solo resueltos) y el mismo lote
de 500. **Nunca se purgan en este job, ni con la purga activada**:
falta definir su plazo legal; el conteo es visibilidad para definirlo.
Si una migración no está aplicada, su conteo va en 0 y la tabla se
nombra en `dryRunOnlyUnavailable`. Estos conteos no entran en `total`.

## Guardas (nunca se toca)

- **Citas futuras/activas**: toda categoría ligada a una paciente se
  bloquea si tiene cita activa que termina en el futuro (una fecha
  ilegible en cita activa también bloquea). Las citas solo se
  anonimizan si son terminales y ninguna cita de la paciente es más
  nueva que el corte de 24 meses.
- **Pagos recientes o abiertos**: un pago `pending` de cualquier edad,
  o pagado/creado en los últimos 12 meses (o con fecha ilegible),
  bloquea anonimizar a la paciente/sus citas y borrar su conversación.
  La tabla `payments` nunca se borra ni anonimiza aquí: su plazo
  fiscal está pendiente de abogado/contador.
- **Consentimientos y evidencia ARCO**: no se purgan (plazo exacto
  pendiente en legal.ts).
- **Jobs no terminales** (`pending`/`processing`), webhooks no
  terminales y registros con fecha ilegible nunca cuentan como
  vencidos (comparación con `julianday()`).
- **Demo**: la purga real no corre en demo ni con señales demo
  contradictorias.
- **Lotes**: máximo 500 registros por categoría y corrida; el cron de
  5 min dentro de la ventana drena el siguiente lote. Los conteos del
  dry-run son los de la próxima corrida (con tope), no el total
  histórico.

## Lo que este job NO borra (propagación manual ARCO)

- Copias en encargados: Meta/Messenger, Zapier (historial de tareas),
  Resend, DeepSeek, Google Calendar (evento espejo: al anonimizar se
  pierde el `google_event_id` local, el evento en Google no se borra
  desde aquí). La supresión en cada proveedor es manual y solo alcanza
  lo que cada uno permita; no prometer borrado absoluto en terceros.
- Respaldos: un dato purgado sigue en la copia hasta que rote; al
  restaurar se reaplican los borrados posteriores (docs/BACKUPS.md).
  Los archivos locales `.pmbak` están en `.gitignore` y nunca van al
  repo.
- Expediente clínico fuera de la plataforma: lo rige el consultorio.

## Solicitud ARCO (flujo mínimo operativo)

1. Llega por el canal publicado en `/privacidad` y `/eliminar-datos`
   (correo del consultorio). Registrar folio/fecha/tenant/derecho sin
   pedir documentos sensibles por Messenger.
2. Verificar identidad con el mínimo dato necesario; no revelar datos
   de la cita a terceros.
3. Buscar solo en ese tenant: paciente, citas, conversación,
   notificaciones, enlace de gestión y evento espejo. El dry-run de
   arriba sirve para ver vencimientos, **no** sustituye la búsqueda de
   la titular ni atiende por sí solo un acceso/cancelación.
4. Ejecutar según el derecho (acceso/rectificación/cancelación/
   oposición/revocación), propagar a encargados en lo aplicable y
   dejar constancia sin PII de más. Hoy la cancelación puntual sigue
   siendo manual y supervisada: no hay endpoint de borrado por
   paciente, a propósito, hasta cerrar revisión legal y excepciones
   (reclamación abierta, obligación fiscal, legal hold).
5. Responder por el canal acordado indicando qué se hizo y qué se
   conserva y por qué. Metas internas del borrador: acuse ≤2 días
   hábiles, fondo ≤10 días hábiles, sin sustituir el plazo legal que
   fije la revisión profesional.

## Activar la purga real (no hecho; decisión de Pandito)

Solo tras revisión legal de plazos/excepciones y autorización expresa:

1. Revisar varios días de conteos dry-run en logs y el endpoint admin.
2. Confirmar respaldo vigente y drill de restauración (docs/BACKUPS.md).
3. Cambiar `RETENTION_PURGE_ENABLED` a `"true"` y desplegar. El cron
   purgará en lotes en su ventana; cada corrida deja fila de auditoría
   `retention.purge` con conteos (sin PII) y log de conteos.
4. Para detenerla: volver a `"false"` y desplegar (o quitar la
   variable para dejarla inerte).
