# Evaluación diaria de shadow — cómo corre cada día

Desde 2026-12-19 la comparación diaria Inés 2.1 (shadow) vs activa y
el detector automático de fallas quedaron montados como pasos fijos
de la **revisión diaria de Inés (~09:08 CST, cron
`revision-diaria-ines`)**. Antes la comparación se hacía a mano en
evaluaciones sueltas y la detección de fallas era lectura humana;
ahora son tres comandos en orden, todos sobre telemetría
**anonimizada** (códigos y agregados; jamás cuerpos de mensaje,
nombres, folios ni PSID).

## Los tres pasos (en este orden)

```bash
# 1. Bajar las señales anonimizadas de producción (solo lectura)
node scripts/fetch-shadow-signals.mjs /tmp/shadow-signals.json

# 2. Correr la evaluación diaria: tablero + detector + candidatos
bun run benchmark/learning/cli.ts --daily-eval \
  --signals /tmp/shadow-signals.json \
  --date <YYYY-MM-DD de hoy> \
  --baseline <limpias validadas acumuladas> \
  --inbox-out
#    → escribe benchmark/learning/daily-log/EVAL-<hoy>.md
#    → deja los candidatos del detector en benchmark/learning/inbox/<hoy>.json
#      (si ese archivo ya existe —candidatos humanos—, escribe
#       inbox/<hoy>.detector.json y la revisión los junta a mano)

# 3. Ingesta del ciclo de aprendizaje (lo que ya corría)
bun run benchmark/learning/ingest.ts --date <YYYY-MM-DD de hoy>
#    → clasifica candidatos (aceptado/duplicado/pendiente/rechazado),
#      corre el examen permanente y deja la bitácora del día
```

## Qué detecta solo (detector.ts)

| Regla | Señal (solo códigos) | Categoría del ciclo |
|---|---|---|
| pregunta_repetida | misma `ask_<dato>` 2+ veces en la conversación shadow | `repregunta_dato_ya_dado` (ya existía) |
| flujo_reabierto_tras_cierre | `ask_*` después de un `close_*` sin intent `book` nuevo | `contradiccion_flujo` (nueva) |
| error_ejecucion | turno shadow con outcome `execution_failed` | `error_ejecucion_turno` (nueva) |
| silencio_sin_respuesta | último mensaje entrante sin respuesta ≥45 min, IA activa, sin pausa ni humano | `silencio_sin_respuesta` (nueva) |

Las pausadas por humano y las conversaciones con intervención humana
NUNCA cuentan como silencio: son atención del consultorio.

Las tres categorías nuevas tienen constructor de variaciones en
`variations.ts` (con marcas sintéticas `detector_silencio` /
`detector_error_ejecucion` que el legacy simulado usa pa reproducir
la falla), así que sus candidatos entran al registro por la ingesta
normal y el examen permanente los cubre desde ese momento.

## El conteo, sin maquillaje

La evaluación distingue tres números y la bitácora los reporta por
separado:

- **Observadas**: conversaciones distintas en `cognitive_turns`.
- **Limpias por telemetría**: sin hallazgos del detector ni fallas de
  ejecución. Filtro automático, NO validación.
- **Validadas**: las que la revisión humana contó con la metodología
  de `METODOLOGIA-CONTEO-8-30` (sin errores graves: negación ignorada,
  consentimiento excedido, mutación sin autorización, clínico sin
  derivar, precio/disponibilidad inventada). **Solo este número mueve
  la compuerta.**

La telemetría no guarda la acción legacy por turno, ni latencia, ni
costo, ni banderas de error grave: el tablero crudo de
`shadow-report.ts` sobrecuenta limpias si se lee solo. Por eso el
`--baseline` lo alimenta la revisión humana: cuando la revisión
valida una conversación nueva sin errores graves, el baseline sube
en la siguiente corrida; si un hallazgo del detector se confirma
contra una ya validada, el baseline baja. Llegar a 30–50 validadas
solo autoriza **pedir** el sí de Pandito: activar Inés 2.1 sin su
autorización expresa está prohibido.

## Aproximaciones declaradas

- `bookingFlowOpen` del lado legacy se aproxima por código de estado
  de la conversación (`pending` = captación abierta en el panel).
- «Intérprete inválido» en el tablero se mapea desde
  `outcome='execution_failed'`, lo más cercano que la telemetría
  guarda; no es la bandera original del intérprete.
- El umbral de silencio (45 min) es del detector, configurable con
  `silenceThresholdMs`; la ventana de atención del consultorio la
  juzga la revisión humana al confirmar el candidato.
