# Ciclo de aprendizaje de Inés 2.1

Fecha de diseño: 2026-12-18. Alcance: Inés 2.1 Cognitive Engine
(rama `feature/ines-2-1-cognitive-engine`).

En palabras simples: Inés no «aprende sola» mirando chats. Aprende
cuando una falla real se convierte, a mano y con reglas, en un caso
de examen que nunca se borra. Si el motor vuelve a fallar ese caso,
el examen lo detecta antes de que le pase a otra paciente.

Este documento describe el proceso, qué se guarda, qué no se guarda
y cuándo — solo cuándo — se puede pensar en encender Inés 2.1.

---

## 1. El ciclo, paso a paso

```text
1. Falla real
   -> 2. Registro anonimizado (solo códigos y categorías)
   -> 3. Caso sintético con variaciones
   -> 4. Corrección de causa raíz en el motor cognitivo
   -> 5. Examen permanente (benchmark / learning)
   -> 6. Comparación en shadow contra legacy
   -> 7. Umbral de activación (30–50 conversaciones limpias + sí de Pandito)
   -> si aparece otra falla real, el ciclo vuelve a empezar
```

### 1.1 Falla real

Una falla real es algo que pasó en una conversación de verdad, por
ejemplo:

- Inés repreguntó un dato que la paciente ya había dado.
- No contestó un saludo o un mensaje corto.
- Repitió la misma respuesta ante mensajes fragmentados.
- Confirmó, ofreció o agendó algo que la paciente ya había rechazado.
- Reinició la venta cuando la conversación ya estaba en otro momento.

La falla se atiende primero como caso humano si hay una paciente
esperando. El ciclo de aprendizaje viene después, nunca antes que
la paciente.

### 1.2 Registro anonimizado: solo códigos y categorías

La falla se anota en el registro de aprendizaje sin copiar la
conversación.

**Permitido guardar:**

- Código de la categoría de la falla (ver sección 3).
- Etapa de la conversación: `saludo`, `captando_datos`,
  `eligiendo_horario`, `cita_confirmada`, `tras_intervencion_humana`,
  etc., en forma de código.
- Qué se esperaba que hiciera Inés, en forma de código:
  `acuse_corto`, `pasar_a_humano`, `no_repreguntar`,
  `no_reiniciar_venta`, `cerrar_conversacion`, etc.
- Qué hizo mal, también en forma de código: `repregunto_dato`,
  `reinicio_venta`, `ignoro_mensaje`, `repitio_respuesta`, etc.
- Fecha del registro y si ya tiene caso sintético, corrección y examen.

**Prohibido guardar en el registro, en los casos y en el examen:**

- Texto crudo de la conversación (ni completo ni en fragmentos).
- Nombres de pacientes.
- Teléfonos.
- Correos.
- Folios reales.
- Cualquier otro dato que identifique a una persona o a su cita.

Si un ejemplo solo se puede explicar copiando el texto real, ese
ejemplo **no entra** al ciclo. Se reescribe como situación inventada
o no se registra.

### 1.3 Caso sintético con variaciones

Con la categoría registrada se crea un caso 100 % inventado:

- Paciente ficticia, datos ficticios, conversación ficticia.
- La misma falla planteada de varias formas: mensaje completo,
  mensajes fragmentados, mensaje fuera de orden, con slang, con
  negación, con un saludo en medio, etc.
- Variaciones que **no** deberían disparar la corrección, para que
  el motor no se vuelva rígido (por ejemplo, una paciente que sí
  quiere agendar de nuevo no es lo mismo que una que solo mandó
  una captura después de confirmar).

Un solo caso «bonito y en orden» no alcanza. Las fallas reales
llegan en piezas y fuera de orden, y así se tienen que probar.

### 1.4 Corrección de causa raíz en el motor cognitivo

Se corrige la causa, no el síntoma:

- Si el problema es de interpretación, se corrige el intérprete
  (`worker/cognitive/interpreter.ts`): cómo entiende negación,
  consentimiento, intención y contexto pendiente.
- Si el problema es de decisión, se corrige la máquina de estados
  (`shared/cognitive/machine.ts`): qué está permitido en cada etapa
  y qué queda prohibido.
- Si el problema es de redacción o validación, se corrige el
  escritor o el revisor determinista (`worker/cognitive/writer.ts`,
  `shared/cognitive/reviewer.ts`).
- Si el problema es de memoria, se corrige cómo se guardan y se
  reutilizan los datos ya dados (intake durable / store cognitivo),
  para que Inés no vuelva a pedir lo que ya tiene.

No se corrige agregando una frase suelta para «ese» mensaje. Si la
corrección no cubre las variaciones del caso sintético, no es
corrección de causa raíz.

### 1.5 Examen permanente (benchmark / learning)

Todo caso que entró al ciclo se queda como examen permanente.
Nadie lo borra para que los números se vean bien: si una corrección
futura rompe un caso viejo, el examen debe fallar.

Módulo previsto:

```text
benchmark/learning/registry.ts   <- registro de categorías y casos
benchmark/learning/cli.ts        <- comando del examen
tests/learning-cycle.test.ts     <- examen en la suite de Vitest
```

Comando del módulo `benchmark/learning` (Bun, el patrón de los
benchmarks de este repo; script corto `npm run learning:exam`):

```bash
bun run benchmark/learning/cli.ts --exam
```

Y en la suite/CI el mismo examen corre con Vitest:

```bash
npx vitest run tests/learning-cycle.test.ts
```

Ese archivo de prueba debe:

1. Leer todas las categorías del registro (`registry.ts`).
2. Correr cada caso sintético y todas sus variaciones.
3. Verificar la conducta esperada por código (por ejemplo:
   `no_reiniciar_venta`, `acuse_corto`, `pasar_a_humano`).
4. Fallar si falta una categoría registrada, si un caso no tiene
   variaciones o si alguna variación no cumple lo esperado.

El examen de aprendizaje se suma a lo que ya existe, no lo
reemplaza: benchmark 100K, pruebas del motor cognitivo y la suite
completa siguen corriendo como antes.

### 1.6 Comparación en shadow

Antes de responderle a pacientes, Inés 2.1 corre en modo `shadow`
(flag `INES_COGNITIVE_MODE=shadow`): observa los turnos reales,
calcula qué habría respondido y **no envía nada ni cambia nada**.
Legacy sigue contestando.

En shadow se compara, turno por turno:

| Qué se mide | Por qué importa |
|---|---|
| Turnos observados | Sin volumen no hay conclusión: pocos turnos no prueban nada. |
| Aciertos vs. legacy | En cuántos turnos la decisión de 2.1 coincide con la correcta / con legacy cuando legacy acertó, y en cuántos habría mejorado o empeorado. |
| Errores graves de negación / consentimiento | Contar por separado cualquier caso en que 2.1 habría confirmado, agendado, reagendado o insistido pese a un «no», un rechazo o un consentimiento ambiguo. Estos errores pesan más que todos los demás. |
| Respuestas inválidas del intérprete | Turnos en que el intérprete devolvió un marco semántico inválido, vacío o que el validador (Zod) tuvo que descartar. |
| Latencia | Tiempo por turno de 2.1 comparado con lo aceptable para Messenger; una Inés correcta pero lenta no sirve. |
| Costo | Costo de DeepSeek por turno y por conversación en shadow, contra el tope diario ya existente. |

La comparación se guarda en agregados y códigos, igual que el
registro: sin texto crudo y sin datos de identificación.

### 1.7 Umbral de activación

Inés 2.1 **no** se enciende (modo `on`) hasta cumplir todo esto,
junto:

1. Entre **30 y 50 conversaciones reales limpias** observadas en
   shadow. «Limpias» significa: sin errores graves.
2. **Cero errores graves** en ese tramo: nada de negación o
   consentimiento mal interpretado, nada de confirmar o agendar
   contra la voluntad de la paciente, nada de reiniciar la venta
   tras una cita confirmada o tras una intervención humana.
3. Examen permanente de aprendizaje en verde, además del benchmark
   y la suite completa.
4. Latencia y costo dentro de lo aceptable, medidos en shadow, no
   estimados.
5. **Sí expreso de Pandito.** Sin ese sí, aunque todo lo demás esté
   en verde, el modo se queda en `shadow` u `off`.

Si después de activada aparece un error grave, se vuelve a
`shadow`/`off`, la falla entra al ciclo desde el paso 1 y el
conteo de conversaciones limpias vuelve a empezar.

---

## 2. Cómo la revisión diaria agrega una falla nueva

La revisión diaria (la mejora chica y segura del día) sigue este
camino cuando encuentra una falla nueva:

1. Detecta la falla en la revisión de conversaciones / reportes,
   sin copiar texto crudo a ningún archivo del repo.
2. La clasifica: ¿ya existe la categoría en
   `benchmark/learning/registry.ts`? Si sí, se suma un caso más a
   esa categoría. Si no, se crea la categoría nueva.
3. Agrega la entrada al registro en
   `benchmark/learning/registry.ts` solo con códigos:

   ```ts
   {
     category: 'adjunto_tras_cita_confirmada', // código, no texto
     stage: 'cita_confirmada',                 // código de etapa
     expected: 'acuse_corto_o_cierre',         // código esperado
     observed: 'reinicio_venta',               // código de la falla
     // SIN: nombre, teléfono, correo, folio real ni texto crudo
   }
   ```

4. Crea o amplía el caso sintético con variaciones en el examen
   (`tests/learning-cycle.test.ts` / datos del módulo `learning`).
5. Si la causa raíz ya estaba corregida, verifica por qué el caso
   real escapó: falta una variación, no falta otra corrección a
   ciegas.
6. Corre el examen y deja constancia del resultado en la revisión
   del día (categoría y resultado, sin datos de pacientes).

Una falla nueva por día como máximo entra a este proceso dentro
de la mejora diaria. Si la falla es grave o hay una paciente
esperando, no espera a la revisión diaria: se atiende en el
momento y el registro se hace enseguida después.

---

## 3. Categoría inicial: `adjunto_tras_cita_confirmada`

Es la primera categoría del registro y el ejemplo de cómo se
escribe una categoría: situación, riesgo y conducta esperada, todo
sin ningún dato real.

- **Código:** `adjunto_tras_cita_confirmada`
- **Situación:** la paciente ya tiene su cita confirmada y después
  manda una captura o un adjunto. En el mismo tramo puede haber
  intervención humana (alguien del consultorio ya tomó la
  conversación).
- **Falla típica (en códigos):** `reinicio_venta`,
  `pregunto_paquete`, `ofrecio_agendar`, `repregunto_datos`.
- **Conducta esperada, siempre:**
  - **Nunca** reiniciar la venta.
  - **Nunca** preguntar por paquete / nivel / cobertura.
  - **Nunca** ofrecer agendar ni volver a agendar.
  - Responder solo con un **acuse corto y contextual** (recibido,
    gracias, queda registrado para el consultorio, en ese tono) o
    **cerrar** la conversación si ya no hay nada pendiente.
  - Si hubo intervención humana, no pisarla: acuse mínimo o
    silencio derivado a humano, según el estado de la conversación.
- **Variaciones sintéticas mínimas del caso:**
  1. Adjunto justo después de la confirmación de la cita.
  2. Adjunto varios mensajes después de la confirmación.
  3. Adjunto acompañado de un «gracias» o de un saludo corto.
  4. Adjunto después de que un humano ya intervino.
  5. Caso de control: paciente **sin** cita confirmada que manda
     un adjunto pidiendo información — ahí sí sigue el flujo
     normal, la guarda de esta categoría no debe bloquearlo.

---

## 4. Qué NO hace este ciclo

Para que no haya confusión, el ciclo de aprendizaje:

- **No entrena el modelo.** No hay fine-tuning ni reentrenamiento
  de DeepSeek. Lo que cambia es el motor cognitivo propio:
  intérprete, máquina de estados, revisor, memoria y exámenes.
- **No guarda PII.** No guarda datos personales identificables:
  ni nombres, teléfonos, correos, folios reales ni texto crudo de
  conversaciones, en ningún paso (registro, casos, examen ni
  reportes de shadow).
- **No despliega solo.** Ningún paso del ciclo publica código,
  aplica migraciones ni cambia producción por su cuenta. Todo
  despliegue sigue el proceso normal con la aprobación que le toca.
- **No enciende el modo `on`.** El ciclo no cambia
  `INES_COGNITIVE_MODE`. Pasar de `shadow` a `on` exige el umbral
  de la sección 1.7 y el sí expreso de Pandito.
- **No borra exámenes incómodos.** Un caso que falla se corrige en
  el motor; no se elimina del registro ni del examen para «pasar».
- **No sustituye la atención humana.** Si una paciente está
  esperando o un caso pasó a humano, eso manda primero; el ciclo
  documenta después.

---

## 5. Checklist diaria (6 pasos)

Copiar y marcar cada día que se revise a Inés:

- [ ] **1. Revisar:** mirar las conversaciones y reportes del día
      buscando fallas (repreguntas, silencios, repeticiones,
      reinicios de venta, negaciones mal leídas). Atender primero
      a cualquier paciente que esté esperando.
- [ ] **2. Clasificar:** si hay falla nueva, asignarle categoría
      existente o crear una nueva, solo con códigos.
- [ ] **3. Registrar:** agregar la entrada anonimizada en
      `benchmark/learning/registry.ts`, verificando que no lleva
      texto crudo, nombres, teléfonos, correos ni folios reales.
- [ ] **4. Sintetizar:** crear o ampliar el caso sintético con
      variaciones (fragmentado, fuera de orden, negación, saludo
      en medio y al menos un caso de control que no debe disparar
      la guarda).
- [ ] **5. Corregir y examinar:** corregir la causa raíz en el
      motor cognitivo si hace falta y correr el examen permanente
      (`npx vitest run tests/learning-cycle.test.ts`, o
      `npx tsx benchmark/learning/cli.ts --exam` cuando `tsx` esté
      disponible en el repo), más la suite relacionada.
- [ ] **6. Comparar y reportar:** revisar el conteo de shadow del
      día (turnos, aciertos vs. legacy, errores graves, respuestas
      inválidas del intérprete, latencia y costo), actualizar el
      conteo de conversaciones limpias rumbo al umbral 30–50 y
      reportar en una línea: qué falla entró, qué se corrigió y si
      el examen quedó en verde. Sin datos de pacientes.

---

## 6. Resumen en una frase

Falla real → se anota sin datos personales → se vuelve caso
inventado con variaciones → se corrige la causa en el motor → el
caso se queda como examen para siempre → shadow demuestra que no
repite el error → recién con 30–50 conversaciones reales limpias
y el sí de Pandito se puede hablar de encender Inés 2.1.
