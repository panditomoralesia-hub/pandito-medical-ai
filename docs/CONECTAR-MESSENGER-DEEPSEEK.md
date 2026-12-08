# Conectar Messenger + DeepSeek — guía paso a paso

Estado al 2026-12-07: código completo y probado, **nada conectado todavía**.
DeepSeek ya tiene cuenta con saldo a nombre de Pandito y Resend ya está
abierto, pero ninguna clave está cargada en la plataforma. Solo Messenger:
**nada de WhatsApp** (el 956 509 1964 es solo contacto visible en la página).
Detalle técnico completo en `docs/INTEGRATIONS-SETUP.md`.

## Nombres exactos de secretos

Se cargan como secretos del Worker en Cloudflare (flujo seguro), nunca por
chat, nunca en el repo ni en `wrangler.jsonc`:

| Secreto | De dónde sale |
| --- | --- |
| `DEEPSEEK_API_KEY` | platform.deepseek.com → API Keys |
| `META_PAGE_ACCESS_TOKEN` | App de Meta → Messenger → token de la Página |
| `META_APP_SECRET` | App de Meta → Configuración → Básica |
| `META_VERIFY_TOKEN` | Lo inventamos nosotros (texto largo aleatorio) |

Variables no secretas (ya en `wrangler.jsonc` o panel de Cloudflare):
`META_PAGE_ID=1121622451045438` (Ginecologia Integral Gto, ya fijado),
`DEEPSEEK_MODEL` opcional (si falta, el código usa `deepseek-flash`; nunca
fijar el legado retirado `deepseek-chat`/`deepseek-reasoner`),
`APP_BASE_URL` con la URL pública real tras el despliegue.

## Paso 1 — DeepSeek (cuenta ya abierta, con saldo)

1. Entrar a <https://platform.deepseek.com> con la cuenta de Pandito.
2. API Keys → crear una clave nueva y copiarla una sola vez.
3. Cargarla como secreto `DEEPSEEK_API_KEY` del Worker por el flujo seguro.
4. **No encender la IA todavía**: `ai-settings.enabled` se queda en `false`
   hasta terminar el paso 3 y validar.

## Paso 2 — App de Meta y permisos de la Página

1. Entrar a <https://developers.facebook.com> con la cuenta que administra
   la página **Ginecologia Integral Gto** (`page_id 1121622451045438`).
2. Crear una app tipo **Negocios** y agregar el producto **Messenger**.
3. En Messenger → Configuración, vincular la Página y generar el
   **Page Access Token** → cargarlo como `META_PAGE_ACCESS_TOKEN`.
4. En Configuración → Básica copiar el **App Secret** →
   `META_APP_SECRET`.
5. Generar un texto largo aleatorio → `META_VERIFY_TOKEN` (mismo valor en
   el Worker y en el webhook de Meta).
6. Permisos necesarios: `pages_messaging` (responder a quien escribe) y
   `pages_manage_metadata` (suscribir la Página al webhook).
   - En modo desarrollo solo responden cuentas con rol en la app: sirve
     para probar con la cuenta de Pandito.
   - Para público general Meta exige **App Review** de `pages_messaging`
     y verificación del negocio. Es el trámite más tardado: iniciarlo
     temprano, activar al final.

## Paso 3 — Webhook

1. La plataforma ya debe estar desplegada con URL pública https.
2. En la app de Meta → Messenger → Webhooks:
   - Callback: `https://<host>/api/webhooks/messenger`
   - Verify token: el mismo `META_VERIFY_TOKEN`.
   - Suscribir los campos **`messages`** y **`messaging_postbacks`**.
3. Meta hace un `GET` con `hub.challenge`; el Worker responde solo si el
   token coincide. Sin `META_VERIFY_TOKEN` el webhook está desactivado.
4. Cada `POST` se valida con la firma `X-Hub-Signature-256`
   (HMAC-SHA256 con `META_APP_SECRET`, comparación en tiempo constante),
   fail-closed: firma inválida o secreto faltante = evento rechazado.
   Eventos duplicados se descartan por idempotencia (`webhook_events`).
   Página distinta a `META_PAGE_ID` se ignora, no cae a ningún tenant.

## Paso 4 — Encender, en este orden

1. Salir de demo: `APP_ENV=production` y `DEMO_MODE=false` (en demo el
   código garantiza cero envíos y cero llamadas a DeepSeek aunque haya
   claves).
2. Probar con una cuenta con rol en la app: escribir a la Página y
   verificar respuesta, reserva y registro en el panel.
3. Encender la IA: `ai-settings.enabled=true` explícito desde el panel.
4. Cuando App Review apruebe `pages_messaging`, queda abierto al público.

## Qué hace la recepcionista (y qué nunca hace)

- Herramientas controladas contra la base real: `get_services`,
  `get_service_prices`, `get_business_hours`, `get_clinic_locations`,
  `get_faq`, `get_available_slots`, `generate_booking_link`,
  `request_appointment`, `cancel_appointment`, `reschedule_appointment`,
  `transfer_to_human`. Precios, horarios y disponibilidad salen solo de
  esas herramientas: la IA no inventa lugares ni precios.
- Guardrails antes de llamar a la IA: emergencia → mensaje fijo de llamar
  al 911 / acudir a urgencias, sin pasar por DeepSeek; tema clínico
  (diagnóstico, tratamiento, estudios) → derivar a consulta con la
  doctora, sin diagnosticar por chat.
- A DeepSeek nunca se le mandan datos sensibles: el código redacta
  correos, teléfonos, CURP/RFC, tarjetas y tokens; solo pasa nombre de
  pila y datos operativos (servicio, horario, precio, folio).
- Solo responde dentro de la ventana de 24 h de Messenger
  (`messaging_type: RESPONSE`, sin tags para saltarla).
- Si DeepSeek falla o la IA está apagada, el webhook responde el mensaje
  seguro con enlace de reserva y la conversación se atiende a mano desde
  el panel: agendar nunca depende de la IA.

## Qué necesita Pandito

1. Crear la API key de DeepSeek y cargarla por el flujo seguro
   (`DEEPSEEK_API_KEY`). Nunca pegarla en chat.
2. Crear la app de Meta (o autorizar crearla con su cuenta), vincular la
   página Ginecologia Integral Gto y cargar `META_PAGE_ACCESS_TOKEN`,
   `META_APP_SECRET` y `META_VERIFY_TOKEN` por el flujo seguro.
3. Iniciar App Review de `pages_messaging` + verificación del negocio
   para abrir al público (mientras tanto se prueba con cuentas con rol).
4. Autorizar salir de demo (`APP_ENV=production`, `DEMO_MODE=false`) y
   encender la IA solo tras la prueba del paso 4.
