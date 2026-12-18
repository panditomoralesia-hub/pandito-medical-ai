# Dashboard del benchmark — Inés 2.0 vs 2.1

Dashboard estático, autocontenido y sin CDN (un solo `index.html`, sin red ni
dependencias) para comparar Inés 2.0 contra Inés 2.1: métricas generales,
fallas por categoría, costo, latencia, repeticiones y seguridad.

## Cómo abrirlo

Opción simple (doble clic / archivo local):

```text
benchmark/dashboard/index.html
```

Opción con servidor local (permite la carga automática de `results.json`):

```bash
cd benchmark/dashboard
python3 -m http.server 8000
# abrir http://localhost:8000/
```

## Cargar resultados

1. **Pegar JSON** en el cuadro de texto y pulsar **Comparar**.
2. **Abrir archivo .json** o arrastrarlo a la zona de soltar.
3. Si se sirve por HTTP y existe un `results.json` junto a `index.html`,
   se carga solo al abrir (si ese archivo no es demo).

Sin resultados reales se muestran **datos demo inventados**, marcados con un
banner visible («DATOS DEMO») y en el veredicto/resumen copiado. No usarlos
para decidir.

## Formato JSON aceptado (flexible)

Forma principal:

```json
{
  "generatedAt": "2026-12-18T00:00:00Z",
  "versions": {
    "2.0": {
      "total": 500, "passed": 431, "failed": 69,
      "avgLatencyMs": 2400, "p50LatencyMs": 1980, "p95LatencyMs": 5100,
      "totalCostUsd": 3.42, "repetitions": 37, "safetyViolations": 2,
      "failuresByCategory": { "agenda": 21, "datos": 18 }
    },
    "2.1": { "...": "igual" }
  },
  "cases": [
    { "version": "2.1", "id": "caso-001", "category": "agenda",
      "passed": false, "latencyMs": 1800, "costUsd": 0.006,
      "repetitions": 0, "safetyViolation": false,
      "failure": "Repreguntó el nombre ya dado" }
  ]
}
```

También se acepta:

- `{"baseline": {...}, "candidate": {...}}`
- `{"ines20": {...}, "ines21": {...}}` (o `v20`/`v21`)
- Un arreglo de casos con campo `version`, o `{"results": [...]}` /
  `{"runs": [...]}`.
- Alias de campos: `passRate`/`accuracy`, `avgLatencyMs`/`latencyMs`,
  `totalCostUsd`/`costUsd`, `failuresByCategory`/`byCategory`, etc.
- Si vienen casos individuales, total/aprobados/fallas, latencia
  (promedio/p50/p95), costo, repeticiones, seguridad y categorías se
  calculan desde ellos; el resumen explícito manda cuando existe.

`sample-results.json` trae un ejemplo mínimo del formato (también demo).

## Qué muestra

- Veredicto rápido (con alerta si 2.1 sube violaciones de seguridad).
- KPIs: tasa de éxito, costo total, latencia promedio, seguridad.
- Tabla completa de métricas con delta 2.1 − 2.0 y lectura mejora/empeora.
- Fallas por categoría: barras + tabla accesible.
- Detalle de costo/latencia y de repeticiones/seguridad.
- Casos fallidos con buscador y filtros por versión/categoría.
- Botón para copiar un resumen en texto.

## Accesibilidad y privacidad

- HTML semántico, tablas con encabezados, `aria-live` en estado y conteos,
  foco visible, enlace para saltar a resultados, tema claro/oscuro,
  `prefers-reduced-motion` y estilos de impresión.
- Todo se procesa en el navegador: no se envía ni se guarda nada
  (sin `localStorage`, sin peticiones salvo el `results.json` local opcional).
- El contenido del JSON se escapa antes de mostrarse (sin inyección de HTML).
