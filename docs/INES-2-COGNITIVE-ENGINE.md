# Inés 2.0 — Cognitive Engine: arquitectura, migración, flag, riesgos

Fecha: 2026-12-18. Alcance: Recepcion Medica / PANDITO MEDICAL AI.
Pruebas: `tests/cognitive-engine.test.ts` (unitarias),
`tests/cognitive-500-conversations.test.ts` (harness sintético de 500
conversaciones), `tests/retention-new-tables.test.ts` y
`tests/qa-schema.test.ts` (migración 0010). Sin red real ni PII real.

## Estado real hoy (shadow desplegado 2026-12-18 00:34 CST)

- Existen las capas en `shared/cognitive/` (`schema.ts`, `machine.ts`,
  `reviewer.ts`) y `worker/cognitive/` (`interpreter.ts`,
  `orchestrator.ts`, `writer.ts`, `store.ts`, `production.ts`).
- **Ya está cableado en código, apagado por flag**:
  `worker/integrations/deepseek.ts` importa
  `resolveInesCognitiveMode`/`runCognitiveProduction` de
  `worker/cognitive/production.ts` y lo invoca en `runAssistant`
  **después** de los guardrails actuales de
  emergencia/clínico/resultados/humano/llegada/rechazo, que mandan
  antes en cualquier modo. Con el flag en `off` no se llama nada y
  legacy sigue tal cual.
- `production.ts` es el adaptador a producción: dependencias de
  `deepseek.ts` inyectadas (sin ciclo de imports) —
  `executeTool` (catálogo/disponibilidad/reserva/cancelación/
  reagendado/transferencia con sus guardas), `loadAiSettings`,
  intake durable (`collectCollected`), tope diario DeepSeek
  (`reserveCall`), modelo efectivo, redacción legacy, respuesta
  administrativa determinista, hold temporal y cola humana.
- **Migración creada en el repo**:
  `migrations/0010_ines_cognitive_engine.sql` (ver sección Migración).
  Desde el repo no consta aplicada en la D1 de producción; el store
  tolera su ausencia (carga memoria vacía y no persiste, sin romper
  Messenger), así que sin aplicarla shadow/on no aprenden entre
  turnos ni dejan telemetría.
- **Flag creado**: `INES_COGNITIVE_MODE` en `vars` de
  `wrangler.jsonc` con valor `shadow` desde el despliegue autorizado, tipado `unknown` a propósito en
  `worker/integrations/types.ts` (`IntegrationEnv`) y espejado igual
  en `worker/lib/types.ts` (`Env`). Solo los strings exactos
  `shadow`/`on` (trim, sin importar mayúsculas) activan algo;
  ausente, booleano, número o cualquier otro valor = `off`.
- Retención y respaldo ya conocen las tablas: conteo dry-run en
  `worker/integrations/retention.ts` (sin purga) y, en
  `worker/integrations/backup.ts`, `cognitive_turns` en la allowlist
  como `ai_turns` y `cognitive_conversations` excluida (estado
  derivado que arranca vacío tras restaurar).
- **Shadow en vivo**: migración 0010 aplicada en D1 producción y
  Worker desplegado al 100% el 2026-12-18 00:34 CST, versión
  `10d675eb-cb45-4b5f-a2fd-485d31b34bd5`, con
  `INES_COGNITIVE_MODE=shadow`. Legacy sigue respondiendo; el
  cognitivo no ejecuta mutaciones ni responde. Health producción
  `demo:false` y admin 200 verificados tras el despliegue.

## Arquitectura

Idea central: **el modelo interpreta, la máquina decide, el dominio
ejecuta, las plantillas redactan y un revisor determinista valida.**
DeepSeek nunca decide disponibilidad, precio, consentimiento válido ni
ejecuta mutaciones.

```
mensaje paciente (Messenger/Zernio, legacy decide transporte)
  -> intérprete DeepSeek (worker/cognitive/interpreter.ts)
       salida: SemanticFrame validado por Zod, o null
  -> máquina XState (shared/cognitive/machine.ts)
       entrada: frame + hechos del servidor (intake durable)
       salida: CognitiveDecision (estado, acción, ejecución autorizada o no)
  -> ejecución de dominio (puertos del orquestador)
       catálogo real / disponibilidad real / book-cancel-reschedule / humano
  -> redacción por plantillas (worker/cognitive/writer.ts)
       solo hechos verificados; nunca inventa precio, horario ni confirmación
  -> revisor contextual (shared/cognitive/reviewer.ts)
       violaciones -> reparación acortada -> re-revisión
  -> memoria D1 (worker/cognitive/store.ts)
       snapshot XState + memoria estructurada, sin texto crudo ni contacto
```

### Contratos (`shared/cognitive/schema.ts`)

- `SemanticFrame` (versión 1): intención principal/secundarias, acto de
  habla, polaridad, **consentimiento con alcance y fuerza**
  (`none|weak|explicit|unequivocal` ×
  `none|book|cancel|reschedule|privacy|slot_choice`), emoción,
  ambigüedad, cambio de opinión, entidades semánticas (referencia a
  horario, campos de datos presentes — nunca los valores) y confianza.
- `CognitiveDecision` (versión 1): estado, acción, ejecución
  (`kind` + `authorized` + blanco) y plan de respuesta (objetivo, tono,
  campo a pedir, variante de explicación, `mustNotInsist`).
- Zod es la frontera: JSON inválido o fuera de schema ⇒ `null` ⇒ el
  orquestador devuelve `handled: false` y responde el motor legacy.
  El nivel superior de ambos schemas es `strict` (clave extra = rechazo);
  los objetos anidados descartan claves extra al parsear (ver Riesgos).

### Guardas de consentimiento (la autoridad para mutar)

`decideFromFrame` es puro y sus guardas viven en código, no en el prompt:

- **Reservar** (`execute_booking`) exige todo junto: datos completos
  (servicio de catálogo, slot, nombre, teléfono, correo, cobertura,
  tipo de visita), disponibilidad reverificada, privacidad confirmada
  **para ese slot exacto** y consentimiento `book` + `unequivocal` +
  polaridad afirmativa. Cambiar de slot invalida el sí anterior porque
  `privacyConfirmedForSlot` deja de coincidir.
- **Cancelar / reagendar**: blanco identificado, slot nuevo verificado
  (reagendar) y consentimiento inequívoco del alcance exacto.
- Un «sí» débil, explícito pero no inequívoco, de otro alcance
  (`slot_choice`, `privacy`) o con polaridad mixta («sí, pero…») jamás
  muta: pide la confirmación final una sola vez.
- Rechazo, posposición («checo y le aviso»), confusión, confianza
  < 0.45, ambigüedad alta, frustración repetida, clínico/resultados,
  emergencia y llegada se resuelven **antes** que cualquier flujo de
  agenda abierto. Rechazo/posposición cierran con `mustNotInsist`.
- La suite prueba la invariante por barrido completo
  alcance × fuerza × polaridad para book/cancel/reschedule.

### Revisor y antirrepetición semántica

- Firma semántica por respuesta: acción + objetivo + campo pedido +
  blanco + tema + tokens salientes. Dos redacciones distintas que piden
  lo mismo cuentan como repetición (similitud ≥ 0.72; misma
  acción/campo/tema = 0.82; + mismo blanco = 0.95). Ventana: últimas 6.
  Emergencia 911 está exenta del bloqueo por repetición.
- Violaciones que caza: respuesta vacía, más de una pregunta, tuteo,
  afirmación clínica en contexto clínico/resultados, insistencia tras
  rechazo/pausa, reserva sin autorización, reserva sin disponibilidad
  verificada, cancelación/reagenda sin autorización, precio fuera del
  catálogo consultado, repetición semántica y confusión sin reexplicar.
- Si hay violación, el orquestador repara (acorta, reconoce, no repite
  la oferta) y vuelve a revisar antes de enviar.

### Intérprete (`worker/cognitive/interpreter.ts`)

- Una llamada DeepSeek por turno, `response_format: json_object`,
  temperatura 0.1, `max_tokens: 700`, timeout 20 s, historial de los
  últimos 12 mensajes. Modelo: `DEEPSEEK_MODEL` o `deepseek-flash`.
- Sin API key o sin reserva de cupo (`reserveCall`) no llama a la red.
  HTTP error, excepción, JSON inválido o fuera de schema ⇒ `null`.
- El prompt fija: un «sí» solo autoriza si su objeto es inequívoco;
  «ya no / mejor no» es rechazo; «checo y le aviso» es posponer;
  no inventar servicio/precio/disponibilidad/diagnóstico; no extraer
  nombre/teléfono/correo, solo marcar campos presentes.

### Memoria y snapshot

- Por conversación (tenant + conversación): estado, hechos de presencia
  (sin valores de contacto), slots ofrecidos, acción pendiente,
  contadores de frustración/confusión, variante de explicación, última
  intención/resumen y huellas de las últimas 8 respuestas.
- El snapshot XState se persiste junto a la memoria y se restaura al
  turno siguiente (`transitionCognitive`). Es JSON serializable y la
  suite prueba el ciclo guardar → restaurar → seguir/rechazar.

## Migración D1 0010 (creada en el repo, aditiva)

`migrations/0010_ines_cognitive_engine.sql`, sin tocar tablas legacy.
Contrato exacto cubierto por `tests/qa-schema.test.ts`:

- `cognitive_conversations`: PK compuesta
  `(tenant_id, conversation_id)`, ambas FK con `ON DELETE CASCADE`
  (a `tenants(id)` y `conversations(id)`), `state` código acotado
  (1-64, solo `[a-z_]`), `memory_json` JSON válido ≤ 65536,
  `snapshot_json` nullable con el mismo tope, `created_at`/
  `updated_at`. Índice `idx_cognitive_conversations_tenant_updated`.
- `cognitive_turns`: `id` PK, mismas FK con CASCADE,
  `intent`/`action`/`outcome` solo códigos acotados (1-64,
  `[a-z_]`; sin espacios ni arrobas, un texto crudo o un correo no
  caben), `created_at`. Índices
  `idx_cognitive_turns_tenant_created` y
  `idx_cognitive_turns_conversation_created`.
- Sin columnas de texto crudo ni de contacto (sin
  body/nombre/teléfono/correo/PSID): eso sigue en
  `booking_intakes`/pacientes/mensajes con sus reglas actuales.
- Retención: ambas se **cuentan** en dry-run
  (`dryRunOnlyCounts.cognitiveConversations` con corte de
  conversaciones 12 meses y sin mensaje reciente;
  `cognitiveTurns` con corte de auditoría 12 meses) y **nunca se
  purgan** ahí, ni con la purga activada, hasta definir plazo legal;
  al purgarse la conversación caen por CASCADE. Cubierto por
  `tests/retention-new-tables.test.ts` (vieja cuenta; reciente, con
  mensaje reciente o de otro tenant no; ausentes se nombran en
  `dryRunOnlyUnavailable`).
- Respaldo: `cognitive_turns` entra a la allowlist como `ai_turns`;
  `cognitive_conversations` se excluye a propósito (derivado).
- Antes de encender shadow: aplicar primero en local y luego en
  producción con autorización; sin tablas el motor responde pero no
  persiste memoria ni telemetría, y shadow no mediría nada durable.
- Subir migración y código a GitHub sin secretos ni exportaciones D1,
  como manda la regla permanente del proyecto.

## Flag shadow → on (cableado, apagado por defecto)

Variable real: `INES_COGNITIVE_MODE` con valores exactos
`off | shadow | on`, **default `off`** ante ausencia o valor desconocido
(`resolveInesCognitiveMode` en `worker/cognitive/production.ts`;
`unknown` en ambos tipos `Env`, sin coerción de booleanos/números).
En `wrangler.jsonc` va `shadow` (autorizado 2026-12-18). Es global, no por tenant: encenderla
afecta a todo consultorio que pase por `runAssistant`, así que el
piloto de un solo consultorio exige antes bajarla a setting por
tenant o aceptar el alcance global con autorización expresa.

| Modo | Interpreta | Decide/revisa | Ejecuta dominio | Responde a paciente | Guarda memoria/turno |
|---|---|---|---|---|---|
| `off` | no | no | no | legacy | no |
| `shadow` | sí | sí | **no** (sí puede leer catálogo) | **no**, legacy responde | sí, `outcome='shadow'` |
| `on` | sí | sí | solo lo autorizado por la máquina | sí, si hubo frame | sí |

Semántica exacta ya implementada (orquestador + `production.ts`):

- `shadow`: `handled: false`, `reply: null`, `reason: 'shadow_only'`.
  No ejecuta book/cancel/reschedule ni lee disponibilidad; sí gasta la
  llamada del intérprete y sí puede leer catálogo / respuesta
  administrativa. Nunca deja a la paciente sin respuesta: contesta legacy.
- `on`: `handled: true` solo si el intérprete devolvió frame válido.
  Si devuelve `null` (sin key, sin cupo, error, JSON inválido),
  `handled: false` y cae a legacy también en `on`. Nunca silencio.
- El hook respeta deduplicación, pausa humana, debounce y ventana de
  Messenger existentes porque entra dentro de `runAssistant`, después
  de los guardrails, no como segundo respondedor.
- Fail-closed en `production.ts`: sin conversación, demo o señales
  contradictorias, IA apagada en `ai-settings` del tenant o clave
  DeepSeek ausente/inválida ⇒ `null` y legacy atiende el turno.
- Shadow no es gratis ni inerte del todo: gasta la llamada del
  intérprete (contra el tope diario), puede leer catálogo, persiste
  memoria/turno cognitivo y el intake durable se captura igual que
  en legacy (`collectCollected`); lo que nunca hace es consultar
  disponibilidad para ofrecer, mutar agenda ni responder.
- En `on`, cualquier fallo de integración cae a legacy **salvo** si
  una mutación ya quedó ejecutada: ahí responde honesto con el
  resultado confirmado (`cognitive_mutation_recovered`) para que
  legacy no duplique ni contradiga la acción. Derivación a humano
  no registrada en D1 tampoco se promete: se corrige el texto.

### Rollout recomendado

1. **Fase 0 — pruebas** (hecha en repo, repetir antes de encender):
   suites focalizadas en verde, incluido el harness de 500
   conversaciones sintéticas (10 categorías × 50 variantes
   deterministas, multiturno, invariantes duros de consentimiento/
   no insistencia/derivación/no repetición/catálogo). Resultado
   2026-12-18: 500 conversaciones, 1,977 turnos, 0 fallas, 0 red,
   cambio de día/servicio/horario 10/10 cada uno, duplicados exactos
   0; quedan 107 repeticiones semánticas suaves del detector (misma
   acción/campo/intención con redacción distinta, repreguntas
   legítimas). Además, 120 conversaciones multiturno por el webhook
   Zernio real firmado con D1 SQLite 0001–0010 y salida mock.
   Ojo con su alcance honesto: el intérprete es un doble guionado,
   así que prueba orquestador + máquina + redactor + revisor y el
   cableado Messenger; **no** prueba la calidad NLP de DeepSeek real. Probar además como paciente
   real: mensajes fragmentados, fuera de orden, saludo tras
   recordatorio, «sí, pero no», «checo y le aviso», frustración
   repetida.
2. **Fase 1 — migración + flag `off`** (código y migración ya en el
   repo; falta aplicar/desplegar con autorización): aplicar 0010,
   desplegar con `INES_COGNITIVE_MODE=off` y verificar que nada
   cambia para pacientes.
3. **Fase 2 — shadow** en el consultorio piloto, días completos.
   Comparar por turno: intención/acción cognitiva vs respuesta legacy,
   tasa de JSON inválido, violaciones del revisor, repeticiones
   detectadas, derivaciones a humano, latencia y costo por turno.
   Criterio duro: **cero** decisiones `execute_*` en shadow que no
   cumplan la invariante de consentimiento.
4. **Fase 3 — on piloto** con monitoreo en vivo y revisión humana de
   las primeras conversaciones reales. Criterios de salida definidos
   antes: sin mutaciones sin consentimiento, sin repreguntar datos ya
   dados, sin repetir oferta tras rechazo, fallback legacy funcionando
   al tumbar la key en prueba controlada.
5. **Fase 4 — gradual** por tenant, nunca todos a la vez. Cada tenant
   nuevo repite shadow corto antes de `on`.

## Rollback

- **Inmediato**: `INES_COGNITIVE_MODE=off` y desplegar esa var (o
  cambiarla en el Worker): editar el repo solo no cambia lo vivo.
  Vuelve el motor legacy tal cual; no hay que revertir código ni
  migración.
- Shadow nunca mutó agenda, así que salir de shadow no deja efectos.
  En `on`, las citas ya registradas son citas normales del dominio
  (mismo intake/agenda), no quedan huérfanas al apagar el flag.
- Las tablas cognitivas son aditivas y desechables: se pueden dejar
  (telemetría) o purgar por retención; borrarlas no afecta agenda,
  pacientes ni intake durable. No borrar datos legacy en un rollback.
- Si el problema es el snapshot (formato incompatible tras un deploy),
  limpiar `snapshot_json`/`memory_json` de las conversaciones afectadas
  reinicia solo la memoria cognitiva; la paciente no pierde su cita ni
  sus datos del intake.
- Verificar rollback como paciente: un mensaje de prueba sintético debe
  recibir respuesta legacy y `cognitive_turns` no debe crecer.

## Privacidad

Qué viaja a DeepSeek por turno:

- Prompt de sistema + memoria estructurada (estado, acción pendiente,
  última intención/resumen, contadores, **presencia** de datos y
  etiquetas de slots ofrecidos; no valores de contacto).
- Últimos 12 mensajes del historial y el mensaje actual, con correo y
  teléfono redactados por `sanitizeForInterpreter` (`[correo]`,
  `[telefono]`) y truncados a 2000 caracteres por mensaje.

Qué se guarda en D1: memoria estructurada + snapshot + telemetría
intención/acción/resultado. Sin texto crudo de la conversación y sin
nombre/teléfono/correo (siguen en `booking_intakes`/pacientes con sus
reglas actuales). Aislamiento por `tenant_id` en la clave primaria.

Límites honestos:

- La redacción cubre correo y teléfono con formato reconocible; un
  **nombre propio o síntomas escritos en texto libre sí viajan** en el
  historial al intérprete. Minimización parcial, no anonimización.
  Mantener la regla del proyecto: sin expedientes clínicos ni datos
  sensibles a DeepSeek; el intérprete clasifica, no diagnostica, y el
  resumen (`meaningSummary`) se instruye sin contacto ni síntomas
  detallados, pero lo genera el modelo: tratarlo como dato personal.
- Las huellas de respuesta guardan tokens salientes del borrador y el
  blanco de ejecución (puede ser folio u horario): dato personal
  operativo, sujeto a retención/ARCO igual que la memoria.
- `appointmentCode` puede persistir en hechos/blanco; no guardar folios
  de otros tenants ni reutilizar memoria entre conversaciones.
- Antes de `on` con pacientes reales: actualizar aviso de privacidad si
  cambia el encargado/procesador y confirmar retención de las tablas
  nuevas en el checklist ARCO.

## Costos

- **1 llamada al intérprete por turno** procesado (también en shadow).
  Redacción y revisor son locales (plantillas + reglas): costo cero de
  modelo. Salida acotada a 700 tokens; entrada = prompt + memoria +
  hasta 12 mensajes truncados.
- Fórmula, sin fijar precios que cambian: 
  `costo/día ≈ turnos/día × (tokens_entrada × precio_entrada + tokens_salida × precio_salida)`
  del modelo configurado en `DEEPSEEK_MODEL`. Verificar tarifa vigente
  en DeepSeek antes de presupuestar; no copiar precios viejos.
- Shadow **duplica** el gasto de interpretación mientras legacy también
  responda con su propio camino DeepSeek: presupuestar la fase shadow
  como costo temporal de validación, con fecha de salida.
- `reserveCall` ya está cableado al tope diario existente
  (`DEEPSEEK_DAILY_CALL_CAP`, default prudente 500/tenant/día):
  sin cupo, el intérprete devuelve `null` y responde legacy, sin
  gasto extra. En shadow ese cupo se consume igual, así que un
  shadow largo puede dejar a legacy sin llamadas ese día.
- Hueco de medición: `production.ts` reenvía `onModelCall` a la
  observabilidad existente (ok/status/ms) pero **no tokens de uso**;
  antes de escalar, registrar `usage` de la respuesta para costo
  real por turno y por tenant.

## Riesgos conocidos (ordenados)

1. **Contexto del snapshot pisa la memoria fresca.** Verificado con
   prueba desechable: al restaurar, XState usa el contexto guardado en
   el snapshot (memoria del inicio del turno anterior) y no la memoria
   recién cargada que pasa el orquestador. Las guardas de
   consentimiento usan hechos frescos del evento, así que **no**
   autoriza de más; pero `frustrationCount`, `explanationVariant` y el
   estado para saludos van un turno atrás. Arreglo sugerido antes de
   `on`: rehidratar el contexto al restaurar o no persistir memoria
   dentro del snapshot (la memoria ya vive en `memory_json`).
2. **Snapshot incompatible tras deploy.** `store.load` protege JSON
   corrupto/tabla ausente, pero un snapshot válido de una versión
   anterior de la máquina puede hacer fallar `createActor` sin red de
   seguridad en `transitionCognitive`. Versionar el snapshot y, ante
   error de restauración, arrancar de memoria vacía.
3. **El intérprete puede clasificar mal el consentimiento.** Es el
   riesgo central y por eso la máquina exige inequívoco + hechos +
   privacidad del slot; aun así, un «sí» mal leído con todo completo
   reservaría. Shadow debe medir exactamente esto contra legacy y
   contra revisión humana antes de `on`.
4. **Slot elegido marcado como verificado sin reverificar en el acto.**
   Al resolver «el primero / el de las 4:40» contra `offeredSlots`, el
   orquestador pone `availabilityVerifiedAt = ahora`. Si el slot se
   ocupó entre la oferta y la elección, la ejecución de dominio debe
   revalidar atómicamente contra sobreventa (regla existente) y el
   writer ya sabe responder sin confirmar si la ejecución falla.
5. **Resolución de servicio por subcadena.** El catálogo se resuelve
   por coincidencia de nombre; con servicios parecidos puede elegir el
   equivocado. Con más de un servicio activo, preferir preguntar
   (`ask_service`) ante coincidencia ambigua.
6. **Reparación re-revisada sin historial.** Tras una violación, la
   segunda revisión usa `recentReplies: []`, así que una reparación que
   repite la oferta anterior puede pasar. Revisar la reparación contra
   el historial real, eximiendo solo la huella del borrador rechazado.
7. **Schemas anidados no estrictos.** Claves extra dentro de
   `consent`/`emotion`/`entities` se descartan al parsear (probado en
   la suite): no llegan a la máquina, pero tampoco se detectan como
   señal de prompt injection o de deriva del modelo. Considerar
   `.strict()` anidado y contar rechazos como métrica.
8. **Regex del revisor con falsos positivos/negativos.** Tuteo, precio
   e insistencia son patrones de texto: pueden bloquear una respuesta
   buena (se repara, costo bajo) o dejar pasar una mala redactada con
   otras palabras. El revisor es red de seguridad, no garantía.
9. **Doble `onModelCall` ante JSON inválido.** La llamada se reporta
   `ok` al recibir HTTP 200 y otra vez `ok: false` al fallar el parseo:
   las métricas de costo/latencia deben contar una sola vez por turno.
10. **Latencia y dependencia externa.** Hasta 20 s de timeout del
    intérprete en el camino `on`; con debounce y ventana de Messenger,
    medir p95 real en shadow y bajar el timeout si el fallback legacy
    responde mejor. Sin red o sin key: legacy, nunca silencio.
11. **Hook de producción sin prueba directa.** Ninguna suite importa
    `runCognitiveProduction`/`resolveInesCognitiveMode`: el harness
    500 y la suite unitaria prueban orquestador/máquina/intérprete
    con dobles, no el adaptador que mapea hechos del intake, slots,
    hold, cola humana y mutaciones contra `executeTool`. Antes de
    `on`, pruebas del adaptador con puertos falsos y una corrida
    shadow real revisada a mano.
12. **Flag global, no por tenant.** Encender shadow/on afecta a
    todos los consultorios del Worker a la vez; no hay piloto de un
    solo tenant sin trabajo extra.
13. **Sin migración aplicada, shadow no deja evidencia.** El store
    traga el error de tabla ausente a propósito: el turno responde
    (legacy en shadow) pero no hay memoria ni `cognitive_turns`
    que comparar. Verificar filas reales tras aplicar 0010 antes
    de dar por buena cualquier medición shadow.
14. **Contadores que se reinician.** `frustrationCount` vuelve a 0 en
    cuanto un turno no suena frustrado; una paciente frustrada en
    mensajes alternados puede no llegar a humano por contador (la
    emoción del marco sigue pudiendo derivarla).

## Cómo correr las pruebas

```bash
npx vitest run tests/cognitive-engine.test.ts \
  tests/cognitive-500-conversations.test.ts \
  tests/retention-new-tables.test.ts tests/qa-schema.test.ts
```

Cobertura de la suite: schema Zod (válido/inválido/strict/defaults),
guardas de consentimiento e invariante por barrido, orden de datos
faltantes, rechazo/posposición, cancelación/reagenda, derivaciones,
confusión/confianza, snapshot XState (serializar/restaurar/actor),
revisor y antirrepetición semántica, intérprete con fetch mock
(JSON válido/inválido, HTTP error, sin key, sin cupo, redacción de
contacto, historial truncado), orquestador shadow vs on y redacción
sin inventar; harness 500 (invariantes + métricas por categoría,
intérprete guionado, cero red); retención dry-run de las tablas
0010 y contrato de llaves/FK/índices de la migración. Sin red real
ni datos de pacientes. No cubren el hook `production.ts` en vivo
(ver Riesgo 11).
