# Pabbly Messenger — modo sombra (Recepcion Medica)

Autorizado por Pandito el 2026-12-15. **Zapier sigue atendiendo**; Pabbly
solo escucha en paralelo para validar campos, dedupe y conteo de tareas.
El endpoint sombra no corre IA, no crea conversación/cita y no responde.

## Endpoint

- `POST https://app.recepcionmedica.com/api/webhooks/pabbly/messenger`
- Header obligatorio: `X-Pandito-Pabbly-Secret: <secreto>`
  (mismo valor que el Worker Secret `PABBLY_BRIDGE_SECRET`; nunca en
  código, GitHub ni chat).
- Respuesta `202 { ok, shadow: true, duplicate, recorded, replied: false }`.
- Sin secreto válido en el Worker: `503` (fail-closed). Secreto malo: `401`.
- Página que no coincide exactamente con un consultorio: `404`.
- Cuerpo máximo 256 KiB; rate limit por IP y por página+PSID.

## Workflow Pabbly (gratis, 2 pasos)

1. Trigger **Facebook Messenger → New Message Sent to Page**, solo la
   Página **Ginecologia Integral Gto**.
2. Acción **API by Pabbly → POST** a la URL de arriba, header
   `X-Pandito-Pabbly-Secret` y body JSON con este mapeo:

| Campo JSON | Valor del trigger |
|---|---|
| `page_id` | Recipient ID (la Página) |
| `sender_id` | Sender ID (la persona) |
| `message_id` | Message ID si Pabbly lo expone |
| `text` | Message/Text |
| `timestamp` | Timestamp/Created Time si existe |
| `attachments` | Attachments si existe |
| `is_echo` | Is Echo si existe |

Alias aceptados: `recipient_id`, `psid`, `id`/`mid`, `message`,
`time`/`created_at`. Mensajes propios/eco se ignoran. Adjunto sin texto
se registra como metadato (conteo/tipo), nunca su URL.

## Qué se guarda

Solo metadatos redactados en `webhook_events` con clave externa
`pabbly-shadow:<hash>` (jamás el message_id crudo, para no bloquear el
procesamiento real de Zapier): hashes de remitente/texto, longitudes,
presencia de adjuntos, campos presentes y conteos. Dedupe por
`message_id` o hash remitente+timestamp+texto.

## Secreto

Se genera fuerte, se carga como Worker Secret y se deja una copia
temporal con permisos `600` fuera del repo para pegarla una sola vez en
Pabbly; borrar esa copia en cuanto el workflow quede guardado. Rotar =
generar otro, actualizar Worker Secret y header en Pabbly.

## Antes de migrar (fuera de alcance sombra)

Validar en sombra: campos reales, multilínea/comillas, sticker/foto sin
texto, eco propio, duplicado y conteo real de tareas. La migración
exige además transporte saliente Pabbly, switch por tenant y apagar
Zapier solo con prueba completa y autorización de Pandito.
