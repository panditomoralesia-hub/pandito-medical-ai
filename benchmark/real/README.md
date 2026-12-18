# Benchmark real DeepSeek — 200 conversaciones ficticias, $100 MXN duro

Runner listo para correr contra la API real de DeepSeek **sin tocar
producción ni pacientes**: las 200 conversaciones son guiones ficticios
deterministas (`scenarios.ts`, correos `@ejemplo.invalid`, teléfonos
555-01xx). Todavía **no** se ha ejecutado contra la API.

## Por qué la config exige precios explícitos

En el repo el modelo vigente sí consta (`deepseek-flash`,
`worker/integrations/deepseek.ts`), pero los precios **no coinciden**:

- `worker/integrations/ai-observability.ts`: cacheHit 0.007 /
  cacheMiss 0.14 / output **0.28** USD por 1M tokens.
- `docs/RAZONAMIENTO-INES.md` (2026-12-15): salida Flash **0.60**
  fuera de pico / **1.20** en pico USD por 1M.

Por eso no hay precios por defecto: `config.json` debe declarar
precios, multiplicador pico, tipo de cambio con colchón, fuente y
fecha de verificación. Si falta algo, es cero, está vencido
(`maxPricingAgeDays`) o el presupuesto pasa de $100 MXN, el runner se
niega a correr (fail-closed). Ver `config.example.json`.

## Cómo se garantiza no pasar el presupuesto

1. **Estimación cota superior antes de cada llamada**: entrada =
   bytes UTF-8 del historial completo (en BPE por bytes, tokens ≤
   bytes) + overheads; salida = techo completo `max_tokens`; tarifa
   de entrada más cara (sin suponer caché), siempre hora pico, con
   margen de seguridad. Todo en micro-MXN enteros.
2. **Ajuste de turnos 5–20**: el plan simula 200 conversaciones y
   elige el mayor número de turnos cuya estimación cabe en el
   presupuesto. Si ni 5 turnos caben, cero llamadas.
3. **Reserva antes de llamar**: cada llamada escribe su reserva en el
   ledger JSONL con `fsync` antes del fetch. Si gasto + estimación
   supera el presupuesto, bloquea sin llamar (`budget_blocked`) y
   detiene la corrida.
4. **Reconciliación**: al volver se carga solo el costo del `usage`
   real (pico + margen) y se libera el resto de la reserva. Sin
   usage válido, error HTTP o de red, el cobro es desconocido: se
   carga la reserva completa y se detiene. Si el usage real rompe la
   cota estimada, se carga el real y se detiene.
5. **Crash / reanudación**: una reserva sin liquidar cuenta como
   gasto al reanudar (`--resume`); un lock exclusivo impide dos
   runners sobre el mismo ledger; un ledger corrupto aborta.
6. **Paro**: Ctrl+C o archivo `--stop-file`; se detiene entre
   llamadas y la llamada en curso se reconcilia.

Límite honesto: el proveedor cobra fuera de nuestro control; la
garantía es que ninguna llamada sale sin reserva que quepa completa
en el presupuesto bajo la cota superior, y que cualquier desviación
detiene la corrida en la primera llamada afectada.

## Uso

```bash
# 1. Copiar y llenar precios verificados (ver config.example.json)
cp benchmark/real/config.example.json benchmark/real/config.json

# 2. Dry-run: estima y ajusta turnos; no lee clave ni llama a la API
node benchmark/real/cli.ts --config benchmark/real/config.json

# 3. Corrida real (clave solo por entorno, nunca en archivos ni ledger)
DEEPSEEK_API_KEY=... node benchmark/real/cli.ts \
  --config benchmark/real/config.json \
  --execute --confirm-budget-mxn 100 \
  --ledger benchmark/real/ledger.jsonl \
  --results benchmark/real/results.jsonl \
  --stop-file benchmark/real/STOP
```

Opciones: `--conversations 1..200` (default 200), `--turns auto|5..20`
(default auto), `--resume` para continuar un ledger con gasto.

Salidas: `ledger.jsonl` (reservas, liquidaciones, bloqueos, gasto
acumulado; sin clave ni texto de conversaciones) y `results.jsonl`
(turnos ficticios y respuestas, para calificar calidad).

## Pruebas

`tests/benchmark-budget.test.ts` cubre todo con fetch mock: cero red,
cero secretos. Incluye reserva-antes-del-fetch, bloqueo preventivo,
reconciliación, usage faltante, ajuste de turnos, reanudación con
reserva sin liquidar, stop-file y dry-run de la CLI.

## Corrida ejecutada: 20 × 20 (2026-12-18)
Ejecutada vía helper Secure Vault `custom.deepseek` (`--surrogate-helper`), sin llave en entorno/archivos: 20 conversaciones ficticias × 20 turnos, costo ledger $1.862597 MXN de $100, latencia media 1,666 ms. Una llamada falló por red (ficticia-014 turno 5): se cargó la reserva completa, la corrida se detuvo y esa conversación se repitió completa en `ledger-20b.jsonl`/`results-20b.jsonl`. Métricas: `benchmark/real/analysis-20.json`.
