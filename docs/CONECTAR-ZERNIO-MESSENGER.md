# Conectar Zernio Messenger — sombra, piloto y rollback

Autorizado por Pandito el 2026-12-16: cambiar a Zernio de una, pero con
sombra/piloto seguro, cuenta gratis sin gasto, migrar solo verificado y
rollback a Zapier. **Zapier sigue atendiendo pacientes hasta el corte
verificado.** Nada de esto autoriza gasto, tarjeta ni plan de paga.

## Arquitectura

```text
Messenger → Zernio → POST /api/webhooks/zernio/messenger (firma HMAC)
          → cola durable D1 → processEvent (Inés) → Zernio API → Messenger
```

- Selector por tenant: `settings` clave `messenger-provider`
  (`is_public=0`), JSON `{"active":"zapier","shadow":["zernio"]}`.
- Sin esa fila: legado exacto (Zapier si está configurado, si no Meta).
  Desplegar el código sin secretos/settings no cambia producción.
- `active:"zernio"`: solo Zernio atiende ese tenant; Zapier y Meta
  entrantes se ignoran para no responder doble. Sin mapeo/clave:
  `not_configured` honesto, sin fallback silencioso.
- Dedupe cruzado por `mid` de Meta (`platformMessageId`) y cola D1 con
  reintentos; envío con `Idempotency-Key` determinista.
- Mapeo `accountId + conversationId` en `provider_identities`
  (migración `0003_zernio_provider_identities.sql`, compatible hacia
  atrás). Recordatorios y respuesta del panel usan el mismo selector.
- Ventana Messenger 24 h obligatoria. Nunca `HUMAN_AGENT` automático;
  fuera de ventana el recordatorio cae a correo como hoy.
- Adjunto sin texto: deriva a humano, no se interpreta. Standby
  (otra app controla el hilo): se registra y no se responde encima.
- Piloto allowlist opcional: con `active:"zapier"`, `shadow:["zernio"]`
  y `pilot_psid_hmacs:[HMAC-SHA256(secreto, "pilot-psid:"+PSID)]`, solo
  ese PSID lo atiende Zernio y Zapier/Meta lo ignoran; el resto sigue
  por Zapier. Recordatorios y panel usan la misma regla por PSID.
- Candado exacto tras capturar la cuenta de prueba:
  `zernio_account_id` y `zernio_profile_id` en el mismo JSON; eventos
  de otra cuenta/profile se ignoran. No rutear solo por `externalId`.
- Webhook v1 elegido a propósito; Zernio lo soporta hasta 2027-03-07.
  Antes de esa fecha migrar a v2 capturando primero su envelope real;
  no aceptar v1+v2 mezclados ni cambiar de versión a mitad de reintento.
- Gate de piloto: sin `platformMessageId` coincidente con el mid que
  ve Zapier, no hay auto-respuesta en piloto/corte; solo sombra o cola
  humana. El PSID sigue siendo la identidad canónica; `conversationId`
  de Zernio es solo dato de ruteo.

## Cuenta gratis y conexión (con Pandito presente, en navegador)

Esto lo hace el agente con navegador junto a Pandito; la contraseña la
pone Pandito en la captura segura, nunca por chat. Sin tarjeta.

1. Crear cuenta Zernio gratis con el correo dueño definido por Pandito.
   Confirmar en pantalla: primeras 2 cuentas conectadas gratis, sin
   tarjeta. Si pide pago/tarjeta, parar y reportar.
2. Crear **un profile por consultorio** con `externalId` = slug del
   tenant (Ginecología: el slug real en D1). Profiles no cuentan como
   cuenta facturable; cada Facebook Page conectada sí.
3. Activar **zero content retention** del team/profile **antes** de
   conectar la Page.
4. Generar API key y webhook secret; cargarlos directo como Worker
   Secrets `ZERNIO_API_KEY` y `ZERNIO_WEBHOOK_SECRET` por flujo seguro.
   Nunca en repo, chat, logs ni argumentos.
5. Crear webhook v1 hacia
   `https://app.recepcionmedica.com/api/webhooks/zernio/messenger`
   con eventos `message.received`, `account.connected`,
   `account.disconnected` y el mismo secreto. Probar `webhook.test`:
   debe responder 202 sin responder a nadie.
6. **Primero Page/tenant de prueba, no la Page de producción.**
   Conectar otra app puede cambiar el conversation routing/handover:
   si Zernio queda app por defecto, Zapier podría dejar de recibir el
   flujo normal; si otra app manda, Zernio recibe `standby` y enviar
   puede dar `409 not_thread_owner`. Antes de tocar producción:
   anotar app por defecto/routing actual, apagar workflows y
   automatizaciones de Zernio, y dejar listo el rollback de
   desconexión. Nunca llamar `take_thread_control` automático.
7. En prueba, dejar settings en sombra
   `{"active":"zapier","shadow":["zernio"]}`, conectar la Page de
   prueba con la app de Zernio (sin `oauthAppId`) y **solo
   `scopes=messaging`**. Quien conecta debe ser Admin/Editor. No
   conectar Instagram ni otra red: consume la segunda cuenta gratis.
8. Capturar envelope real: `platform=facebook`, `direction=incoming`,
   `platformMessageId`, `sender.id`/`platformConversationId` = PSID,
   `accountId/profileId/pageId`, adjuntos, standby y firma. Fijar
   después el candado `zernio_account_id`/`zernio_profile_id`.
9. Solo con routing verificado antes/después, repetir en sombra con
   la Page exacta **Ginecologia Integral Gto** (`1121622451045438`).
   Ojo: al conectar, Zernio puede importar historial (hasta 500
   conversaciones, 500 mensajes por conversación) sin webhooks; con
   zero retention creado antes no guarda contenido nuevo, pero no
   asumir privacidad gratis. Inés no reacciona a historial viejo.
   Pacientes nuevos pueden caer en Message Requests: probarlo.

## Prueba sombra (sin pacientes reales primero)

Con Page de prueba o mensajes ficticios de Pandito:

- Texto normal, elección de horario, datos fuera de orden.
- Imagen sin texto, audio, sticker.
- Mismo webhook redeliverado: un solo registro sombra.
- Respuesta humana desde Page Inbox / standby.
- Desconexión y reconexión de la cuenta.
- Verificar en D1 `zernio_shadow`: hashes, presencia de
  `platformMessageId`, adjuntos, `replied:false`. Comparar conteos y
  hashes de `mid` contra Zapier. Cero doble respuesta.

## Piloto y corte

Solo si la sombra pasa sin pérdida ni duplicados y con match alto de
`platformMessageId` contra Zapier:

1. Aplicar migración 0003 en D1 (respaldo previo, tarjeta con Pandito
   presente) si aún no está.
2. Piloto allowlist con 1 PSID interno de Pandito:
   `{"active":"zapier","shadow":["zernio"],"zernio_account_id":"…","zernio_profile_id":"…","pilot_psid_hmacs":["…"]}`.
   Probar agendar/cancelar, adjunto/resultados a cola humana, pausa
   humana, respuesta manual, recordatorio y duplicado forzado.
3. Antes del corte total, drenar o terminalizar colas Zapier
   `received/failed` y salientes `failed` del tenant para que el cron
   no envíe por Zapier después del cambio, duplicado o fuera de orden.
4. Cambiar settings a `{"active":"zernio","shadow":[]}` (conservando el
   candado de cuenta/profile) en ventana tranquila, con Pandito
   presente. Pausar el Zap entrante (saliente listo para rollback).
5. Prueba en vivo solo con Pandito: mensaje, respuesta de Inés una
   sola vez, recordatorio dentro de ventana, respuesta manual panel.
6. Vigilar `account.disconnected`, dead-letter, standby/409 y Message
   Requests. Tokens de Facebook expiran: alerta y reconexión con el
   mismo profile; reconectar puede cambiar IDs, el PSID da continuidad.

## Rollback a Zapier (minutos)

1. Terminalizar/drenar cola Zernio pendiente del tenant.
2. Settings de vuelta a `{"active":"zapier","shadow":["zernio"]}`
   (sin `pilot_psid_hmacs` si se abandona el piloto).
3. Reactivar el Zap entrante de Zapier.
4. Verificar con Pandito: una sola respuesta por Zapier.
5. Si se abandona Zernio: pausar webhook, desconectar la Page en
   Zernio, revocar la app en Meta, rotar/borrar API key y quitar los
   Worker Secrets. La migración 0003 se queda (inofensiva).

## Precio verificado en investigación 2026-12-16

Primeras 2 cuentas gratis; 3–10 a US$6/cuenta/mes; 10,000 salientes
inbox/mes gratis por team y luego US$1 por 10,000. Confirmar en la
pantalla de registro antes de prometer $0. Sin tarjeta no se supera
el allowance: para 5+ consultorios decidir antes de llegar al tope.

Fuentes oficiales: docs.zernio.com/webhooks,
docs.zernio.com/webhooks/inbox/message-received,
docs.zernio.com/messages/send-inbox-message,
docs.zernio.com/platforms/facebook, docs.zernio.com/multi-tenant,
docs.zernio.com/security/zero-content-retention, zernio.com/pricing.
