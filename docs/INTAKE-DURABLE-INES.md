# Intake durable de Inés (2026-12-17)

Raíz de las repeticiones de nombre/datos y silencios: cada turno se
reconstruía el estado escaneando el historial. Ahora el estado de
agendado vive en D1 (`booking_intakes`, migración
`0006_booking_intakes.sql`), por tenant + conversación:

- Campos: horario, nombre, teléfono, correo, cobertura
  (RED MEDICA/particular), privacidad confirmada, pregunta
  pendiente, fase y fuentes. La visita (recurrente/primera vez)
  dejó de pedirse y exigirse en todas las vías el 2026-12-19
  (decisión de Pandito): si la paciente la dice sola se guarda
  como dato voluntario, pero ya no forma parte del intake
  obligatorio ni bloquea la confirmación.
- Reducer único monotónico (`worker/integrations/booking-intake.ts`):
  un dato poblado nunca se pierde ni se re-pregunta; solo una
  corrección explícita lo sobrescribe. Cambiar horario invalida la
  privacidad del horario anterior. Reservar/cancelar limpia
  horario+privacidad y conserva identidad/contacto.
- `collectedWithKnownPatient` fusiona intake durable + escaneo de
  historial (backfill) + ficha, persiste antes de responder y el
  flujo usa el horario durable aunque el historial recortado ya no
  traiga la elección.
- Intake incompleto de >7 días expira horario/privacidad; contacto
  se conserva.
- Dedupe nunca silencio: si la respuesta repite la pregunta
  anterior, el webhook la sustituye por un acuse visible
  («ya tengo registrado… no necesita repetir ningún dato») +
  siguiente paso. Jamás se suprime la respuesta tras una entrante.
- Pruebas: `tests/ines-booking-intake-invariant.test.ts`
  (120 permutaciones, chunkings, 32 subconjuntos, correcciones,
  expiración, persistencia D1 falsa, dedupe, extractores
  acompañados IMSS/No/nombre tras pregunta).
