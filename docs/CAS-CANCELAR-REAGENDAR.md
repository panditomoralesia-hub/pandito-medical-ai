# CAS común cancelar/reagendar — plan de cableado (agente 3/12)

Estado: **núcleo listo, sin cablear y sin desplegar.**
`worker/booking/manage-cas.ts` + `tests/manage-cas.test.ts` (12 tests
sintéticos con SQLite real en memoria). No se tocaron
`deepseek.ts` / `admin.ts` / `appointments.ts` porque están en edición
activa por otros frentes en paralelo; cablear encima habría conflictuado.

## Hallazgo de auditoría (qué ya estaba bien y qué no)

- **Web manage-token** (`cancelByManageToken`/`rescheduleByManageToken`
  en `worker/booking/appointments.ts`): ya tenía CAS con snapshot
  (status + starts_at + updated_at), secundarios guardados por sello
  único, no-op al mismo horario y Google solo si gana. Correcto.
- **Admin** (`PATCH /appointments/:id`, `POST /appointments/:id/cancel`
  en `worker/routes/admin.ts`): también CAS + guarda de batch + Google
  solo si gana. Correcto, pero es una segunda implementación del mismo
  invariante (riesgo de divergencia).
- **Inés/Messenger** (`cancel_appointment`/`reschedule_appointment` en
  `worker/integrations/deepseek.ts`): **sin CAS**.
  - Cancelar: UPDATE sin starts_at/updated_at esperados; DELETE de
    slots y cancelación de jobs pending **sin guarda**; después
    `enqueueAppointmentNotices` + dispatch + Google delete y retorno
    `cancelled: true` **aunque el UPDATE cambiara 0 filas**. Si
    reagendar ganó antes, cancela el horario nuevo que la paciente no
    confirmó; si otra cancelación ganó, apaga su aviso y duplica el
    propio.
  - Reagendar: DELETE+INSERT de slots y UPDATE sin status/horario/
    updated_at esperados. Si cancelar ganó antes, **resucita slots**,
    mueve una cita cancelada, cancela el aviso de cancelación de la
    ganadora y encola avisos/recordatorios nuevos + Google update +
    confirmación determinista de una cita muerta.
  - Reagendar **sin compuerta determinista** de confirmación/negación:
    solo la descripción de la tool pedía confirmar. Cancelar sí tenía
    pregunta determinista + `isCancelNegation`/`isCancelConfirmation`.
  - Los avisos se encolan **después** del batch (ventana de duplicado/
    huérfano), no dentro de la transacción guardada.

## Núcleo entregado (`manage-cas.ts`)

`cancelAppointmentCas` / `rescheduleAppointmentCas` con actor tipado
(`manage_token` por hash, `messenger` por patient_id ya verificado por
PSID, `admin` por sesión/rol ya verificados) y snapshot esperado
completo (tenant, id, status, starts_at, ends_at, updated_at y, si el
adaptador los pasa, doctor/clinic/service/patient):

1. UPDATE principal primero, con CAS sobre todo el snapshot + actor.
   `updated_at` cierra el ciclo A→B→A.
2. Secundarios (slots, apagar jobs pending, jobs nuevos del adaptador,
   historial, auditoría) condicionados con `EXISTS` a la fila tal como
   la dejó **esta** operación (sello único sub-ms). La perdedora no
   toca nada de la ganadora.
3. Avisos nuevos dentro del batch vía `secondary(guard, ctx)` usando
   `guardedInsert`; la `idempotency_key` incluye `ctx.generation`.
4. Efectos externos (`effects.onCommitted`: dispatch de jobs vencidos
   + Google `delete`/`update`) **solo** si el CAS ganó. Si fallan,
   outcome sigue `committed` con `effects:'failed'` (reconcilia cron/
   `google_event_id`); nunca se reporta fallo de una cita ya commiteada.
5. Reagendar al mismo horario = no-op verificado contra la fila actual;
   con snapshot viejo = conflicto. Destino ocupado = `slot_taken` con
   el batch completo revertido (cita/slots/avisos intactos).
6. Resultado tipado sin PII: `committed | noop | conflict(reason)` con
   `already_cancelled | appointment_changed | not_found |
   not_cancellable | already_started | slot_taken`.

Compuerta de confirmación (Inés): `buildPendingManageConfirmation` /
`parsePendingManageConfirmation` / `evaluatePendingManageConfirmation`
+ `classifyManageReply` (negación manda; «sí, pero mejor el viernes»
es ambiguo y reconfirma) + prompts deterministas
`rescheduleConfirmationPrompt`/`cancelConfirmationPrompt`. El pendiente
lleva snapshot confirmado + destino + vigencia (30 min) y se guarda sin
migración en `messages.metadata_json` del saliente de confirmación.

## Cableado pendiente (en este orden, un frente a la vez)

1. **Inés primero** (es el hueco real), en `deepseek.ts`:
   - Flujo determinista de reagendar espejo del de cancelar: resolver
     cita propia (PSID, varias → pedir folio/fecha), validar destino
     con `getAvailability` excluyendo la propia cita, mandar
     `rescheduleConfirmationPrompt` y guardar el pendiente en metadata
     del saliente. Sin pendiente confirmado, la tool
     `reschedule_appointment` no muta: devuelve `needsConfirmation`
     con el prompt. Igual para cancelar (reusar su pregunta actual).
   - Al confirmar: `evaluatePendingManageConfirmation` contra la fila
     releída; si `confirmed`, llamar el CAS con actor `messenger`.
     Mover `enqueueAppointmentNotices` a `secondary` guardado (jobs
     dentro del batch, payload sin token, generation en la clave);
     dispatch + `syncAppointment` van en `effects.onCommitted`.
   - Conflicto = reconfirmar mostrando el estado actual; **nunca**
     reintentar en silencio con snapshot fresco una acción ya
     confirmada por la paciente. `already_cancelled` en cancelar =
     respuesta idempotente sin duplicar aviso (ya existe ese criterio).
2. **Web**: `cancelByManageToken`/`rescheduleByManageToken` delegan al
   núcleo con actor `manage_token` (hash) conservando sus errores
   `BookingError` y el filtro de automations como `secondary`. Borrar
   la lógica duplicada solo cuando los tests de `booking.test.ts`
   pasen contra el núcleo.
3. **Admin**: `POST /appointments/:id/cancel` y la rama
   reagendar/cancelar del PATCH delegan con actor `admin`. El resto
   del PATCH (transiciones, reapertura, cambio de servicio/doctora sin
   mover horario) se queda como está; si cambia doctora al reagendar,
   el delete del espejo viejo sigue antes del batch y el upsert en
   `effects`.
4. **Google `updated_at`**: `syncAppointment` enlaza/desenlaza
   `google_event_id` bumpeando `updated_at`; un sync en vuelo puede
   tumbar el CAS con falso `appointment_changed`. Quitar ese bump en
   `google-calendar.ts` (o agregar columna `version` y usarla en el
   snapshot). Mientras tanto: conflicto → releer y reconfirmar.
5. **Jobs `processing`**: el núcleo solo apaga `pending`. Un job ya
   reclamado puede enviar si el procesador no revalida tras el claim
   (hoy revalida, N-09); un envío ya hecho no se puede recoger. Es el
   residual conocido, no lo cierra ningún CAS.

## Verificación

```bash
npx vitest run tests/manage-cas.test.ts
```

Cubre: ganadora completa, doble cancelar, actor equivocado, carreras
cancelar↔reagendar en ambos sentidos, `slot_taken` con rollback,
no-op verificado vs snapshot viejo, A→B→A, fallo de efectos, y la
compuerta (afirmación/negación/ambigüedad/vigencia/mismatch).
Sin despliegue, sin mensajes a pacientes, sin gasto, sin PII.
