# Recordatorios: mañana del mismo día + 2 h antes

Decisión de Pandito (2026-12-16): el recordatorio principal va **el
mismo día de la cita, en la mañana a hora decente**, no la noche
anterior. Antes salía 24 h antes (p. ej. 8:00 p. m. la noche previa
para una cita de 8:00 p. m.).

## Regla vigente

- **9:00 a. m. local del día de la cita** (zona del tenant,
  `America/Mexico_City` para Ginecología Integral). Solo nace si aún
  no pasa, deja ≥3 h para prepararse y no queda pegado al de 2 h
  (≥1 h entre ambos). Citas de tarde (4:40–8:00 p. m.) siempre lo
  reciben si se agendaron antes de esa mañana.
- **2 h antes** si todavía sirve, acotado a horario decente
  8:00–21:00 local del mismo día (una cita 9:30 a. m. recuerda
  8:00 a. m., no 7:30; una cita 8:10 a. m. no despierta a nadie).
- **Nada de noche:** el procesador mueve cualquier recordatorio que
  caiga 21:00–08:00 local (jobs viejos de «24 h antes», reintentos,
  backlog) a las **9:00 a. m.** siguiente, sin gastar intento; si
  moverlo ya no sirve (<15 min para la cita), se suprime con motivo
  visible. Confirmación/cancelación transaccionales no se mueven.
- La clave interna histórica `reminder_24h` se conserva para no
  romper `settings.automations` ya guardadas; ya no significa
  «24 h antes». En el panel se llama «Recordatorio mañana de la
  cita (9:00 a. m.)».
- Messenger sigue limitado por su ventana de 24 h desde el último
  mensaje de la paciente; el correo es la vía garantizada.

Implementación: `reminderScheduleMs` / `planNotificationJobs`
(`worker/booking/appointments.ts`) y `reminderQuietHoursDeferral`
(`worker/integrations/notifications.ts`). Pruebas:
`tests/reminder-same-day.test.ts`.
