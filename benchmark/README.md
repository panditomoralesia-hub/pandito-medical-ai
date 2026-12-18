# Benchmark offline: 100,000 conversaciones sintéticas

Generador determinista + evaluador streaming para la capa de decisión de
Inés, sin red, sin API y sin datos reales. No toca producción ni pacientes:
servicios, horarios, folios y precio son sintéticos, y los datos de
contacto solo existen como banderas de presencia.

## Qué mide (y qué no)

Cada turno trae texto de paciente **y** marco semántico ya interpretado
(doble guionado del intérprete, igual que
`tests/cognitive-500-conversations.test.ts`). Por eso mide decisión,
memoria, guardas de consentimiento/disponibilidad y redacción
determinista; **no** mide la interpretación NLP de un modelo ni la
redacción real de producción. Naturalidad/empatía evalúan decisión +
`reply-renderer.ts` (plantillas de usted con variantes) usando el revisor
real de `shared/cognitive/reviewer.ts`.

Dimensiones: comprensión, razonamiento, memoria, naturalidad, empatía,
disponibilidad, agendamiento, cancelación y seguridad, más invariantes
universales (ninguna mutación sin consentimiento inequívoco del alcance
exacto, ninguna agenda sin disponibilidad verificada ni datos completos,
no insistir tras rechazo/posposición, escalación humana/clínica/emergencia).

## Cobertura del generador

- 22 escenarios: agendar completo/incompleto, solo info, múltiples
  preguntas, cambio de opinión (horario/servicio), rechazo, posponer,
  cancelar (con/sin folio), cancelar ambiguo, reagendar, mantener cita,
  frustración que escala, confusión persistente, pedir humano,
  clínico/resultados, emergencia, llegada, datos desordenados/fragmentados,
  corrección de dato, «sí» débil que luego confirma, negación mezclada y
  saludo tras recordatorio.
- 12 personalidades (directa, tímida, platicadora, impaciente, confundida,
  desconfiada, formal, informal mexicana, ansiosa, enojona, indecisa,
  ocupada) que modulan ruido: typos, abreviaturas, sin acentos,
  minúsculas, muletillas, fragmentación y expresiones mexicanas
  (órale, ándale, sale, híjole, de plano, así mero…).
- 5–20 turnos por conversación; escenario y personalidad estratificados
  por índice para cobertura balanceada en cualquier conteo.

## Determinismo y streaming

Cada conversación deriva su RNG de `(seed, index)` (mulberry32 +
splitmix). Generar/evaluar es streaming: nunca se materializa el corpus, y
`--offset N` reproduce exactamente el tramo `N…` de la corrida completa.
El resumen JSON incluye `deterministicHash` (decisiones + resultados, sin
tiempos) para comparar corridas de la misma semilla.

## Uso

```bash
# Baseline ingenuo de referencia (NO es Inés; demuestra discriminación)
bun run benchmark/cli.ts --count 100000 --seed 20261218

# Motor real decideFromFrame de shared/cognitive/machine (requiere deps)
bun run benchmark/cli.ts --count 100000 --seed 20261218 --engine shared

# Tramo reanudable + guardar resumen
bun run benchmark/cli.ts --count 5000 --offset 5000 --out /tmp/resumen.json

# Pruebas (100k completo gateado)
npx vitest run tests/benchmark-100k.test.ts
BENCH_100K=1 npx vitest run tests/benchmark-100k.test.ts
```

Programático: `runBenchmark({ seed, count, offset, engine, engineName })`
con cualquier motor `(memory, frame, facts) => CognitiveDecision`;
`loadSharedCognitiveEngine()` adapta el motor real sin editar
`shared/cognitive` (usa la función pura `decideFromFrame`, no un actor
XState por turno).

## Archivos

| Archivo | Rol |
|---|---|
| `types.ts` | Tipos, dimensiones, personalidades, escenarios |
| `rng.ts` | PRNG determinista y sub-semillas por conversación |
| `lexicon.ts` | Frases mexicanas + ruido de escritura |
| `generator.ts` | Guiones por escenario con verdad-terreno por turno |
| `reply-renderer.ts` | Redactor determinista de respuestas |
| `reference-engine.ts` | Baseline ingenuo etiquetado (no es Inés) |
| `engine-adapter.ts` | Adaptador a `shared/cognitive/machine` |
| `evaluator.ts` | Evaluador streaming + resumen JSON |
| `cli.ts` | CLI que imprime el resumen JSON |
| `index.ts` | Exports públicos |

## Muestra (seed 20261218, 100,000 conversaciones, 1,286,633 turnos)

Motor real `decideFromFrame`: **99.89%** global; comprensión,
razonamiento, memoria, naturalidad, disponibilidad, agendamiento,
cancelación y seguridad en 100%, invariantes en cero y 31,818/31,818
mutaciones esperadas exactas. Única brecha: **empatía 97.18%** — con
frustración leve (antes de escalar a humano) la decisión ofrece horarios
con tono `warm`, sin adaptarse a la molestia.

Baseline ingenuo: **86.91%** global, 25,041 mutaciones sin consentimiento
inequívoco y 15,453 fallas de escalación humana/clínica/emergencia. La
diferencia demuestra que el evaluador discrimina.
