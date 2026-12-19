-- Reserva web (worker/routes/public.ts -> worker/booking/appointments.ts):
-- cobertura y tipo de visita que la paciente declara al reservar.
--   coverage:   'red_medica' (RED MÉDICA: institución de gobierno o
--               seguro comprado) | 'particular' (paga por su cuenta)
--   visit_type: 'primera_vez' | 'recurrente'
-- Ambas NULLABLES a propósito: las rutas que ya existían (panel admin,
-- Messenger/Inés, holds, waitlist) no capturan estos datos y siguen
-- insertando sin ellos (NULL = no declarado), sin migración de datos.
-- El CHECK frena en la base cualquier valor fuera del enum aunque un
-- escritor futuro no valide en código.
ALTER TABLE appointments
  ADD COLUMN coverage TEXT
  CHECK (coverage IN ('red_medica', 'particular'));

ALTER TABLE appointments
  ADD COLUMN visit_type TEXT
  CHECK (visit_type IN ('primera_vez', 'recurrente'));
