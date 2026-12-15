# Conectar la secretaria con Messenger usando Zapier como puente

Autorizado por Pandito el **2026-12-14**. Zapier es solo el transporte de
Messenger: **no** es el motor. La secretaria sigue siendo la misma
(`runAssistant` con DeepSeek + tools), la agenda/disponibilidad sigue en
D1 con el motor propio, Google Calendar sigue como espejo opcional y los
correos siguen saliendo por Resend. En el transporte Zapier **no** se
llama a la Graph API, no se automatiza el navegador y no hay scraping.

> Estado: código y pruebas locales listos. **No está probado en la página
> real** hasta completar los pasos manuales de abajo y mandar un mensaje
> de prueba a la Página. No afirmar que funciona en vivo antes de eso.

## Cómo está conectado hoy (antes del puente)

- **Asistente:** `worker/integrations/deepseek.ts` (`runAssistant`).
  DeepSeek conversa y llama tools acotadas; las tools ejecutan en el
  Worker contra D1 (servicios, precios, horarios, disponibilidad real,
  reservar/reagendar/cancelar, FAQ, pasar a humano). Guardrails de
  emergencia/clínico responden sin IA y pausan la conversación.
- **Calendario/disponibilidad:** D1 es la fuente de verdad
  (`worker/booking/availability.ts` + motor de reservas atómico).
  Google Calendar es espejo opcional: sus eventos ocupados bloquean
  horarios (`external_busy_slots`) y las citas de la plataforma se copian
  a Google. El puente no cambia nada de esto.
- **Resend:** `worker/integrations/resend.ts` +
  `worker/integrations/notifications.ts`. Confirmación inmediata y
  recordatorios 24 h/2 h nacen como `notification_jobs` con dedupe,
  reintentos y cron cada 15 min. En una reserva por Messenger, el correo
  de confirmación por Resend sale cuando la paciente ya tiene correo en
  su ficha y su canal preferido incluye correo (canal `both`); sin
  correo conocido no se inventa destinatario y el aviso es solo
  Messenger. El correo nunca pasa por el modelo (se redacta antes de
  DeepSeek).
- **Messenger directo (legado):** `GET/POST /api/webhooks/messenger`
  sigue existiendo para la app de Meta en revisión. El puente agrega
  `POST /api/webhooks/zapier/messenger` y comparte el mismo
  `processEvent`: misma conversación, historial, guardrails, tools,
  reserva y notificaciones. Solo cambia cómo entra el mensaje y cómo
  sale la respuesta. Si el puente Zapier está configurado, también los
  avisos Messenger (confirmación/recordatorios) y la respuesta manual
  del panel salen por el Catch Hook, no por Graph.

## Flujo del puente

1. **Zap 1 (entrante):** Facebook Messenger «New Message Sent to Page»
   → Webhooks by Zapier «Custom Request» POST al Worker con `text`,
   `page_id`, `psid`, `message_id` y `timestamp`, más el secreto en el
   header `X-Pandito-Zapier-Secret`.
2. El Worker valida el secreto (comparación en tiempo constante sobre
   hashes), ignora mensajes de la propia Página (`psid == page_id` o
   eco), resuelve el consultorio por `page_id` exacto (fail-closed:
   página desconocida = 404, nunca cae a otro tenant), **encola en D1**
   (`webhook_events`, UNIQUE por `message_id`) y responde **202** de
   inmediato. Esto evita el timeout de ~30 s de Zapier: DeepSeek/tools
   pueden tardar más sin que el Zap se caiga.
3. `waitUntil` procesa de inmediato con la secretaria actual; si algo
   falla, el cron cada 15 min reintenta entrantes `failed`/atascados
   (máx. 5 intentos). El payload de cola guarda texto/PSID solo hasta
   cerrar el evento; al terminar se limpia a un resumen sin datos.
4. La respuesta sale al **Catch Hook del Zap 2** con `recipient_id`,
   `text`, `page_id`, `message_id`, `idempotency_key` y `bridge_secret`.
   Si el Catch Hook falla o no está configurado, la respuesta ya
   generada queda guardada y el cron la reenvía (máx. 5 intentos) **sin
   volver a correr la IA ni sus tools**: un reintento no duplica la cita.
5. **Zap 2 (saliente):** Webhooks by Zapier «Catch Hook» → filtro
   `bridge_secret` igual al secreto → Facebook Messenger «Send Message
   From Page» con Recipient Id = `recipient_id` y Text = `text`.

Deduplicación: mismo `message_id` nunca se procesa dos veces (ni entre
Zapier y el webhook directo de Meta, porque comparten la misma tabla).
Si el trigger de Zapier no expone Message Id, el Worker deriva una clave
determinista de página+PSID+hora+texto; por eso conviene mapear también
la hora del mensaje si Zapier la muestra. Sin Message Id ni hora, un
reintento tardío del Zap podría tratarse como mensaje nuevo.

Ventana de 24 h: igual que en Messenger directo, fuera de la ventana (o
sin prueba de ella) no se corre la IA ni se envía respuesta
(`skipped_window`); el mensaje queda guardado con unread para una
persona. En demo explícita o señales demo contradictorias, cero salidas
a Zapier (`test_logged`), igual que el resto de integraciones.

## Secretos en Cloudflare (Worker Secrets, nunca en código/Git/chat)

| Nombre | Qué es |
|---|---|
| `ZAPIER_BRIDGE_SECRET` | Secreto compartido largo (≥24 caracteres, sin espacios). El Zap 1 lo manda en el header y el Zap 2 lo filtra en `bridge_secret`. |
| `ZAPIER_OUTBOUND_WEBHOOK_URL` | URL Catch Hook del Zap 2 (`https://hooks.zapier.com/hooks/catch/...`). Es una capacidad de envío: tratarla como secreto. Solo se acepta ese host exacto. |

Sin ambos, el endpoint responde 503 y la salida queda `not_configured`
honesto, sin fallback silencioso a Graph.

## Pasos exactos (orden importante)

### 0. Antes de empezar (manual, Pandito)

- Cuenta de Zapier con plan que incluya **Webhooks by Zapier** (función
  premium en planes gratuitos) y tareas suficientes: cada mensaje usa
  tareas en ambos Zaps.
- Autorizar en Zapier la cuenta de Facebook y la Página
  **Ginecologia Integral Gto** (`page_id` 1121622451045438).
- Generar el secreto compartido (aleatorio, ≥24 caracteres, sin
  espacios) y guardarlo en un lugar seguro. No pegarlo en chat.

### 1. Crear primero el Zap 2 (saliente) para obtener la URL Catch Hook

1. Zapier → Create Zap → Trigger: **Webhooks by Zapier → Catch Hook**.
   Copiar la URL que da Zapier (esa va en `ZAPIER_OUTBOUND_WEBHOOK_URL`).
2. Acción: **Filter by Zapier** → condición: `bridge_secret` **(Text)
   Exactly matches** el secreto compartido. (El campo aparece después de
   la primera prueba con el payload de ejemplo de abajo; se puede dejar
   el filtro creado y mapearlo al probar.)
3. Acción: **Facebook Messenger → Send Message From Page**.
   - Page: Ginecologia Integral Gto.
   - Recipient Id: mapear `recipient_id` del Catch Hook.
   - Text: mapear `text` del Catch Hook.
4. No publicar todavía si falta mapear campos de la prueba; dejarlo en
   borrador hasta el paso 4.

### 2. Configurar los secretos en Cloudflare (manual, Pandito pega)

En el Worker `pandito-medical-ai` → Settings → Variables and Secrets,
crear como **Secret** (valor cifrado):

- `ZAPIER_BRIDGE_SECRET` = el secreto compartido.
- `ZAPIER_OUTBOUND_WEBHOOK_URL` = la URL Catch Hook del paso 1.

Desplegar esta versión del Worker y salir de demo solo con autorización
de Pandito (en demo el puente no envía nada, a propósito).

### 3. Crear el Zap 1 (entrante)

1. Create Zap → Trigger: **Facebook Messenger → New Message Sent to
   Page** → Page: Ginecologia Integral Gto. Probar el trigger con un
   mensaje real a la Página y revisar qué campos expone tu cuenta
   (conocidos: Message Text, Sender Psid; verificar si muestra Message
   Id, Page Id y hora).
2. Acción: **Webhooks by Zapier → Custom Request**:
   - Method: `POST`
   - URL: `https://app.recepcionmedica.com/api/webhooks/zapier/messenger`
     (en la demo `workers.dev` sería
     `https://pandito-medical-ai.pandito-mx.workers.dev/api/webhooks/zapier/messenger`,
     pero en demo no salen respuestas reales).
   - Data Pass-Through: No. Unflatten: No.
   - Headers:
     - `Content-Type` = `application/json`
     - `X-Pandito-Zapier-Secret` = el secreto compartido.
   - Data (JSON), mapeando los campos del trigger:

     ```json
     {
       "text": "<Message Text>",
       "page_id": "1121622451045438",
       "psid": "<Sender Psid>",
       "message_id": "<Message Id, si Zapier lo muestra>",
       "timestamp": "<hora del mensaje, si Zapier la muestra>"
     }
     ```

     `page_id` se puede escribir fijo como arriba si el trigger no lo
     expone. Si no hay Message Id, omitir `message_id` y mapear la hora
     en `timestamp` (segundos, milisegundos o fecha ISO; el Worker
     acepta los tres). Si tampoco hay hora, omitir ambos y aceptar el
     riesgo de duplicado ante reintentos tardíos del Zap.
3. Probar la acción: el Worker debe responder **202** con
   `{"ok":true,"queued":true,...}`. Un 401 es secreto mal pegado; un 404
   es `page_id` no configurado para ningún consultorio; un 503 es falta
   de `ZAPIER_BRIDGE_SECRET` en Cloudflare.
4. Publicar el Zap 1.

### 4. Terminar y publicar el Zap 2

1. Con el Zap 1 publicado, mandar un mensaje de prueba a la Página
   desde una cuenta personal. El Worker procesa y manda la respuesta al
   Catch Hook: en el Zap 2, probar el trigger para capturar los campos
   reales (`recipient_id`, `text`, `page_id`, `message_id`,
   `idempotency_key`, `bridge_secret`).
2. Mapear el filtro `bridge_secret` y la acción Send Message From Page
   como en el paso 1.
3. Publicar el Zap 2 y mandar otro mensaje de prueba: la respuesta debe
   llegar a la misma conversación de Messenger.

## Prueba con mensaje de ejemplo (sin Zapier, contra el endpoint)

Con los secretos ya cargados y fuera de demo, esto simula el Zap 1
(reemplazar el secreto y el PSID por valores de prueba propios; no usar
datos de pacientes):

```bash
curl -i -X POST https://app.recepcionmedica.com/api/webhooks/zapier/messenger \
  -H 'Content-Type: application/json' \
  -H 'X-Pandito-Zapier-Secret: <EL_SECRETO_COMPARTIDO>' \
  -d '{
    "text": "Hola, ¿cuánto cuesta el chequeo ginecológico completo?",
    "page_id": "1121622451045438",
    "psid": "<PSID_DE_PRUEBA>",
    "message_id": "mid.prueba-manual-1",
    "timestamp": 1765760400000
  }'
```

Esperado: `202 {"ok":true,"queued":true,"duplicate":false,...}`.
Repetir el mismo `message_id` debe dar `202 {"ok":true,"duplicate":true}`
sin segunda respuesta. Secreto equivocado: `401`. Mensaje con
`psid` igual al `page_id`: `202 {"ok":true,"ignored":"page_message"}`.

## Límites honestos

- Un 2xx del Catch Hook prueba que Zapier aceptó el payload, **no** que
  Messenger entregó el mensaje; la entrega final se verifica en la
  conversación real y en el historial del Zap 2.
- Zapier/Messenger no ofrecen deduplicación de salida: si un envío
  queda ambiguo (timeout) y el cron reintenta, la paciente podría ver la
  respuesta dos veces. La cita no se duplica porque la IA/tools no se
  vuelven a correr en el reintento de salida.
- Cada mensaje consume tareas de Zapier en ambos Zaps y Webhooks by
  Zapier puede requerir plan pagado; eso lo autoriza/paga Pandito.
- Los campos exactos del trigger (Message Id, Page Id, hora) se
  confirman en la cuenta de Zapier de Pandito al probar el Zap 1; esta
  guía no los da por hechos.
- La app de Meta sigue en revisión para el transporte directo; este
  puente no cambia la configuración de Meta ni publica nada.
