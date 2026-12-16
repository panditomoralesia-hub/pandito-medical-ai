# Razonamiento de Inés Carranza

Actualizado: 2026-12-15.

## Decisión

Inés sigue en `deepseek-flash`, con razonamiento adaptativo fuerte:

| Caso | Esfuerzo | Techo salida | Timeout |
| --- | --- | ---: | ---: |
| Simple claro | `low` | 1,400 tokens | 20 s |
| Complejo, comparación, typos o contexto activo | `high` | 4,096 tokens | 30 s |
| Ambiguo, clínico, resultados, agendar, cancelar, reagendar o datos del flujo | `max` | 6,144 tokens | 40 s |

DeepSeek documenta `low` para tareas simples, `high` para trabajo diario de agente y `max` para escenarios complejos. El razonamiento se factura como tokens de salida y cuenta contra `max_tokens`.

No se cambió a `deepseek-v4-pro`: su salida cuesta US$1.98/US$3.96 por millón fuera/en hora pico contra US$0.60/US$1.20 de Flash (3.3×), su concurrencia documentada es 500 contra 2,500 y no hay medición local de que mejore esta recepción lo suficiente para pagar costo y posible latencia. Primero se mide Flash `max`; Pro solo si una evaluación sintética ciega demuestra ganancia material.

Fuentes oficiales:

- https://api-docs.deepseek.com/guides/thinking_mode/
- https://api-docs.deepseek.com/quick_start/pricing/
- https://api-docs.deepseek.com/api/create-chat-completion/

## Prompt y seguridad

Antes de responder o usar una tool, Inés razona en silencio: literal/typos, todas las intenciones, alcance de negaciones, contexto/flujo, datos dados/faltantes, riesgo clínico/humano/pago/mutación, tool necesaria y verificación final de usted/brevedad/un siguiente paso. No muestra ese razonamiento.

Más razonamiento no sustituye controles deterministas: resultados/clínico, cancelación, correo obligatorio, precios, disponibilidad, cola humana y validadores de salida siguen mandando.

## Costo estimado

Supuesto conservador por llamada: 3,500 tokens de entrada sin caché. Salida real supuesta: 300 tokens en `low`, 900 en `high`, 1,800 en `max` (el techo puede ser mayor, pero normalmente no se llena).

| Nivel | Fuera de pico | Hora pico |
| --- | ---: | ---: |
| low | US$0.00071 | US$0.00141 |
| high | US$0.00107 | US$0.00213 |
| max | US$0.00161 | US$0.00321 |

Mezcla supuesta 40% low / 35% high / 25% max: ~US$0.00107 por turno fuera de pico y ~US$0.00214 en pico. Para 2,400 turnos/mes: ~US$2.57 fuera de pico o ~US$5.14 en pico, sin contar aciertos de caché que bajan la entrada. Peor caso de una llamada `max` que llene 6,144 tokens de salida con ese supuesto de entrada: ~US$0.00421 fuera de pico y ~US$0.00842 en pico.

La latencia real debe medirse en producción por nivel; los timeouts son techos de seguridad, no tiempos esperados.
