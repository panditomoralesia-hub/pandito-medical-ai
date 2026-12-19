# Nota de fusión pa Codex — 2026-12-19

Pandito ordenó que Muse dejara en GitHub todo su trabajo pendiente, sin
pasarte archivos a mano. Esto ya quedó así:

## Qué se subió

A la rama `feature/ines-2-1-cognitive-engine` se subió por snapshot el
estado completo y vigente de `benchmark/learning/` + la prueba del
detector, incluyendo lo que el remoto tenía viejo o no tenía:

- Detector automático de fallas: `benchmark/learning/detector.ts`
  (4 reglas sobre telemetría anonimizada) + categorías nuevas en
  `types.ts`, constructores en `variations.ts`, simulación en
  `legacy-sim.ts` y `tests/learning-detector.test.ts`.
- Evaluación diaria shadow: `benchmark/learning/daily-eval.ts`,
  `--daily-eval` en `cli.ts`, `scripts/fetch-shadow-signals.mjs`,
  `DAILY-EVAL.md` y la corrida real `daily-log/EVAL-2026-12-19.md`.
- Registros learn-0005…0010 en `registry.ts` e ingesta diaria
  (`daily.ts`, `ingest.ts`, `inbox/`, `daily-log/`).

El commit local equivalente es `bbc5384` sobre `6864368`
(rama `feature/ines-2-1-cognitive-engine`).

## Qué NO se subió aquí (a propósito)

- Métricas honestas del CRM y el fix del respaldo diario: ya te llegaron
  en el paquete 1 de la exportación de hoy y TÚ los publicaste
  (despliegue `6d8d148c`). No se duplicaron en esta rama.
- `worker/routes/brand.ts` (página de ventas): frente aparte, con sus
  2 pruebas QA aún en rojo; no es parte de esta fusión.

## Orden de merge sugerido (tu rama `codex/ines-saludo-produccion` @ `94bb465`)

1. Trae `feature/ines-2-1-cognitive-engine` y resuelve primero
   `benchmark/learning/`.
2. Después `worker/integrations/deepseek.ts` (commits `6864368` y el de
   cierre tras despedida, ya en esta rama desde antes).

## Conflictos esperados y cómo resolverlos

- `benchmark/learning/{types,variations,registry,legacy-sim,index,cli}.ts`:
  tu rama trae solo learn-0001…0004; la de Muse es superconjunto
  aditivo (learn-0005…0010 + detector + ingesta + eval diaria).
  **Manda la versión de `feature/ines-2-1-cognitive-engine`.**
- `worker/integrations/deepseek.ts`: hay que conservar AMBOS cambios —
  tu `c65f422` (contextualFallbackMessage: saludo tras recordatorio sin
  DeepSeek responde con fecha/hora de la cita) y los de Muse
  (learn-0010 «¿cómo puedo agendar?» determinista + cierre tras
  despedida). No son excluyentes; si el merge marca conflicto ahí, es
  de traslape de zonas, no de lógica.
- `benchmark/learning/registry.json` y `exam-results.json` son salidas
  generadas (fuera del versionado desde `d0924e3`): no los commitees.

## Estado que no cambia

- Inés 2.1 sigue en `shadow`. Conteo validado: **8/30** conversaciones
  limpias (12 observadas; las 4 nuevas traen repreguntas marcadas por el
  detector y esperan revisión humana). No se propone activación.
- Nada de esto se desplegó desde Muse; producción sigue siendo tu
  despliegue `6d8d148c`.
