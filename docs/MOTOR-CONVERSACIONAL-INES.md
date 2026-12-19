# Motor conversacional de Inés — diagnóstico, arquitectura y plan

Fecha: 2026-12-17. Alcance: Recepcion Medica / PANDITO MEDICAL AI.
Regla operativa de esta entrega: no escribir a pacientes reales para probar;
todo caso del simulador es sintético y sin PII real.

## 1. Diagnóstico antes de código

### Estado actual observado

- `worker/integrations/deepseek.ts` concentra clasificación, extractores,
  estado de agenda, respuestas deterministas, herramientas, prompt,
  validación, notificaciones y `runAssistant`. Es el centro real de Inés,
  pero también el mayor acoplamiento: una regla nueva puede afectar agenda,
  cancelación, resultados o fallback sin una frontera explícita.
- `worker/integrations/booking-intake.ts` ya aporta intake durable y reducción
  monotónica de datos. Es una buena base: el dato confirmado no debe perderse
  ni pedirse otra vez.
- `worker/integrations/guardrails.ts` separa emergencias/clínico, pero parte de
  la decisión sigue repartida entre guardrails, funciones deterministas,
  historial interpretado con regex y DeepSeek.
- `worker/routes/webhooks.ts` mezcla transporte Zernio, deduplicación, pausa
  humana, persistencia y llamada al asistente. El transporte no debería decidir
  intención ni siguiente pregunta.
- El panel tiene Resumen, Conversaciones, CRM y Sistema, pero no una vista
  operativa para correr una batería sintética, ver fallas por categoría y
  distinguir “pasó el motor” de “se envió a una paciente”. Esa ausencia hace
  que Pandito solo vea el problema cuando ya ocurrió en Messenger.
- Ya existe un simulador de pruebas amplio en
  `tests/ines-patient-simulator.test.ts`, pero vive como suite de ingeniería,
  no como dashboard de producto con 100 casos curados, resultado esperado,
  decisión del motor e invariantes visibles.

### Riesgos principales

1. **Reinicio de flujo:** saludar, repetir precio/liga o volver a pedir un dato
   ya dado rompe confianza y fue una falla real repetida.
2. **Consentimiento ambiguo:** privacidad y cita deben confirmarse una sola
   vez, ligadas al horario exacto; cambiar horario invalida ese sí.
3. **Modelo con demasiada autoridad:** DeepSeek puede redactar/interpretar,
   pero no debe inventar disponibilidad, precio, cobertura, diagnóstico ni
   confirmar una cita sin invariantes del servidor.
4. **Datos fuera de orden:** nombre, teléfono, correo, cobertura
   y horario pueden llegar en cualquier orden o junto con
   una pregunta administrativa. (La visita recurrente/primera vez
   ya no se pide desde 2026-12-19.)
5. **Silencios terminales:** error de transporte/modelo o evento ignorado no
   puede terminar sin respuesta, cola humana o alerta.
6. **Tenant heredado:** una clínica nueva no debe heredar oferta, dirección,
   precios ni reglas de Ginecología Integral.
7. **Observabilidad con PII:** medir fallas no exige guardar texto clínico ni
   datos personales en eventos de producto.

## 2. Spec Pandito convertida en invariantes

- Inés habla siempre de **usted**, corto, humano, una pregunta a la vez.
- Nunca pide repetir nombre, teléfono, correo, cobertura
  u horario ya registrados.
- No insiste en agendar si solo piden información, agradecen o se despiden.
  Ofrece agenda una vez cuando preguntan por cita, precio o disponibilidad.
- Chequeo completo: **$1,200 MXN**. Consulta sola: **$1,000 MXN**, sin inventar
  qué incluye y sin agendarla como si fuera el chequeo mientras no esté
  activada con duración/reglas aprobadas.
- Correo propio y válido obligatorio para agendar; sin correo no hay cita ni
  apartado.
- RED MEDICA = institución de gobierno o seguro comprado; particular = paga
  por su cuenta. No inventar convenios ni cobertura.
- Confirmación final única: cita + aviso de privacidad. Tras el sí no se pide
  otra confirmación.
- Emergencia: 911 y humano. Resultados/clínico: cola humana, sin interpretar
  ni decir si está bien o mal.
- En flujo activo no reinicia con presentación, precio comercial, liga o 911
  salvo pregunta/emergencia real.
- Cancelar/reagendar exige identidad de cita y confirmación inequívoca;
  negación nunca ejecuta.
- Humano externo en Messenger pausa a Inés; Inés no compite con la persona.

## 3. Arquitectura objetivo

```text
Transporte (Zernio/Meta/panel)
  -> normaliza evento, dedupe, orden/FIFO, pausa humana
  -> Motor conversacional puro
       intención + hechos + etapa + siguiente acción + invariantes
  -> Servicios de dominio
       disponibilidad/hold, intake durable, cita CAS, cola humana,
       resultados, recordatorios, Google espejo
  -> Redacción
       plantilla determinista primero; DeepSeek solo si aporta y dentro
       de una acción permitida
  -> Validador de salida
       usted, precio, no reinicio, una pregunta, no diagnóstico,
       no promesa falsa
  -> Transporte de salida con estado verificable
```

### Fronteras

- **Motor puro compartido** (`shared/conversational-engine.ts`): sin red, sin
  D1, sin secretos, sin PII persistente. Lo usan Worker, tests y dashboard.
- **Dominio servidor:** disponibilidad, holds, consentimiento ligado a slot,
  CAS de cancelar/reagendar, idempotencia y cola humana siguen en servidor.
- **DeepSeek:** intérprete/redactor acotado, nunca fuente de verdad.
- **Simulador:** corre el mismo motor en navegador con casos sintéticos; no
  llama Messenger, Zernio, DeepSeek ni D1, y lo dice explícitamente.
- **Observabilidad futura:** evento por turno sin texto/PII: intención, etapa,
  acción, razón, latencia, resultado de envío y tenant.

## 4. Prioridades

### P0 — seguridad y no repetir fallas

1. Motor puro con decisión explícita e invariantes testeables.
2. Consentimiento final ligado a slot y correo obligatorio.
3. Emergencia/resultados/humano antes que venta o agenda.
4. No reinicio y no repetir datos en cualquier orden.
5. Simulador dashboard de 100 casos con fallas visibles por categoría.
6. Suite completa, typecheck y build antes de desplegar.

### P1 — operación real

1. Coalescencia/FIFO de mensajes consecutivos y fencing por conversación.
2. Rescate/alerta para silencios terminales y desconexión Zernio.
3. Confirmación determinista de reagendar con snapshot servidor.
4. Observabilidad sin PII y uso/costo DeepSeek por tenant.
5. Waitlist con hold exclusivo y cascada FIFO.

### P2 — SaaS repetible

1. Configuración por tenant sin fallback heredado.
2. Provisioner visual, planes/suspensión y métricas honestas.
3. Corpus mexicano continuo y property tests en CI.
4. Portal de resultados conectado a cola humana y retención ARCO.

## 5. Plan de esta entrega

1. Crear motor conversacional compartido y determinista.
2. Crear 100 casos sintéticos: 10 categorías × 10 casos.
3. Agregar vista admin **Simulador Inés** con resumen, filtros, búsqueda,
   detalle por caso, invariantes y aviso de cero envío real.
4. Agregar pruebas del motor/simulador y correr suite completa.
5. Integrar el motor como capa de decisión verificable sin sustituir de golpe
   los servicios de dominio ya probados en producción.
6. Desplegar y subir a GitHub solo tras verificar bundle, bindings y que no
   se incluyen secretos/PII. No mandar mensajes a Lucy, Jacqueline o Carolina.

## 6. Criterios de aceptación

- Exactamente 100 casos visibles y ejecutables.
- Cada caso declara intención/acción esperada e invariantes.
- El dashboard muestra aprobados, fallas, categorías y detalle reproducible.
- Ningún caso usa red ni datos reales.
- Las reglas de usted, no insistir, correo obligatorio, privacidad única,
  emergencia/resultados a humano y consulta sola quedan cubiertas.
- La suite existente no se debilita para hacer pasar el motor.

## Segunda oleada (2026-12-17, automejora autorizada por Pandito)
- Debounce/coalescencia Messenger 6 s (INES_DEBOUNCE_MS, tope 8 s), emergencia sin espera; ráfaga se procesa como un turno y filas hermanas se cierran coalesced_into_batch.
- Anti-loop horario ocupado: ordinales, aceptación natural, rechazo limpia slot durable, fecha+hora sin adivinar, pregunta no elige.
- Watchdog cron 5 min: entrante sin respuesta >5 min y saliente terminal fallido crean incidente + atención/badge; auto-resume solo pausa external_human >2 h sin entrante posterior.
- Observabilidad sin PII (migración 0009): ai_turns/ai_model_calls con tokens, latencia, costo estimado DeepSeek; panel Sistema muestra costo/fallas 30 días. Sin Langfuse/Helicone.
- fast-check como devDependency con property test semilla fija.
- Waitlist: expiración de hold dispara oferta FIFO; alias waitlist_notify respetado. Reagendar por modelo exige sí explícito.
- ai-settings preserva assistantName; tenant no-ginecologia no hereda oferta; backups solo superadmin; hashes de resultados redactados en backup; recordatorio resultados solo se marca si salió; cola humana incluye resultados pendientes e incidentes.
Pendiente honesto: waitlist con hold exclusivo/cascada completa, reconciliación Message Requests Zernio, restore drill backup y verificación costo contra saldo DeepSeek.

## Llegada al consultorio (2026-12-17, local, pendiente de despliegue)
- Caso: paciente escribió «Ya estoy por aquí» en pleno flujo de lista de espera e Inés siguió pidiendo el correo. Regla determinista en servidor (`clinicArrivalSignal`), antes que lista de espera/agendar y solo después de emergencia.
- Ya llegó («ya llegué», «estoy en la sala de espera», «ya vine», typos/acentos): misma derivación a humano con pausa que humano/queja/pago; acuse breve en usted de que avisa al equipo, sin pedir datos ni prometer hora exacta. Si la derivación falla en D1, se dice honesto y se le pide acercarse a recepción.
- Viene en camino («voy para allá», «estoy por llegar»): NO pausa; marca cola humana sin pausar y pide avisar al llegar (ahí sí deriva). Decisión segura: todavía no está ahí y puede seguir necesitando a Inés.
- No cuentan: futuro/condicional («cuando esté por ahí le aviso»), otro lugar («ya llegué a mi casa»), negación («todavía no llego»), relato pasado, «¿ya llegó la doctora?» ni esperar respuesta/confirmación en casa.
- Estado: código + pruebas locales; NO está en vivo hasta la próxima ronda de tarjetas de Pandito.
