# Revisor interno de Inés antes de enviar

Compuerta final determinista (`worker/integrations/ines-reviewer.ts`)
que revisa toda respuesta automática de Inés en el webhook, antes
de Zapier/Messenger: DeepSeek, fallback y rutas deterministas.

## Qué caza (casos reales 2026-12-15)

- Nombre real, no frases: «Alguna recomendación», «kiero sita» no
  pasan como nombre; se pide el nombre completo.
- No repetir: misma pregunta consecutiva (RED MÉDICA/particular dos
  veces), dato ya contestado (cobertura/visita) y doble confirmación
  en una sola respuesta.
- Correo obligatorio: «correo si tiene» se reemplaza y sin correo
  válido no se afirma cita reservada/confirmada.
- RED MÉDICA: si ya contestó, se avanza al siguiente dato. La visita
  (recurrente/primera vez) ya no se pregunta (2026-12-19): una
  respuesta que la pida es inválida.
- Requisitos/reglando: sin menstruar + 4 requisitos exactos.
- Sábado/domingo: lun–vie 4:40–8:00 p.m., sin reiniciar con
  saludo/precio/link/911.
- Precios: consulta sola $1,000 / paquete promoción $1,200 MXN;
  cruzados o inventados se reemplazan por la respuesta canónica.
- Flyer/publicación no es archivo clínico: no va a cola humana.
- Clínico/resultados: diagnóstico, receta, dosis, interpretación o
  promesa de entrega/humano sin cola se reemplaza por acuse seguro
  + cola humana, sin diagnosticar.
- Regla de oro y trato de usted en conversación activa.

Decisión: `allow` / `replace` (canónica segura) / `suppress`
(duplicado). Metadata del mensaje saliente guarda solo códigos
(`ines_reviewer: action/reasons/risk/deepseek_needed`), sin PII.

## DeepSeek: solo riesgo, con costo explicado

Determinista primero. La candidata ya viene de DeepSeek (razonamiento
adaptativo low/high/max, ver `RAZONAMIENTO-INES.md`) o de una ruta
determinista; el revisor **no hace una segunda llamada** al modelo.
Solo marca `deepseek.needed` cuando el riesgo es alto y no hay
reemplazo canónico completo; en ese caso la decisión ya es
fail-closed (humano/suprimir), así que el costo añadido hoy es US$0
y no se suma latencia.

Si algún día se activa una segunda pasada con `deepseek-flash` en
nivel max, el costo estimado por revisión es ~US$0.0016 fuera de
pico / ~US$0.0032 en pico (3,500 tokens de entrada sin caché y
~1,800 de salida; ver tabla en `RAZONAMIENTO-INES.md`). Activarla
exige medir primero que mejora casos reales sin duplicar respuestas
ni acciones de tools.

## Pruebas

`tests/ines-reviewer.test.ts`: casos reales reconstruidos sin PII
(reglando, sábado, RED duplicada, nombre falso, correo, precios,
flyer, resultados, doble confirmación, emergencia).
