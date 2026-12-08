# Resend: verificar dominio remitente (DNS en Cloudflare)

Guía exacta para activar el correo real de PANDITO MEDICAL AI.
Estado al 2026-12-07: Pandito ya abrió la cuenta de Resend a su nombre
(dueño del SaaS). **Falta**: dominio verificado, `RESEND_API_KEY`
cargada por flujo seguro y `RESEND_FROM_EMAIL` definido. Mientras tanto
el adaptador está en modo prueba honesto: sin clave devuelve
`test_logged`, con clave pero sin remitente válido `not_configured`, y
en demo explícito nunca envía aunque existan clave y remitente. Ningún
job se marca `sent` si el correo no salió de verdad.

Reglas que no se rompen:

- **No comprar dominio sin autorización de Pandito.** Se usa un dominio
  que ya sea suyo y cuyo DNS ya viva en su Cloudflare. Si no hay
  ninguno disponible, se detiene aquí y se le pregunta; no se registra
  nada por cuenta propia.
- La clave **nunca va por chat** ni a GitHub: se carga como secreto del
  Worker (`wrangler secret put RESEND_API_KEY`, que pide el valor en
  terminal segura) o en el panel de secretos de Cloudflare. En local,
  `.dev.vars` ignorado por Git.
- `ginecologiaintegralgto@gmail.com` es solo contacto: nunca remitente
  ni `reply_to` (el código rechaza buzones públicos y `reply_to` está
  retirado hasta autorización explícita).
- Nunca enviar desde `onboarding@resend.dev`: el código también lo
  rechaza como remitente.

## 1. Elegir qué verificar: subdominio de un dominio existente

Recomendación de Resend y de esta guía: verificar un **subdominio**
dedicado a avisos, no la raíz, para segmentar reputación y no tocar el
correo normal del dominio. Ejemplo de forma (sustituir por el dominio
real de Pandito cuando lo confirme; no inventarlo):

- Dominio raíz ya en Cloudflare: `dominio-de-pandito.mx`
- Subdominio a verificar en Resend: `citas.dominio-de-pandito.mx`
- Remitente resultante: `Ginecología Integral <avisos@citas.dominio-de-pandito.mx>`

Si Pandito prefiere la raíz, los mismos pasos aplican quitando el
sufijo `.citas` de los nombres de registro.

Región de envío al agregar el dominio: la que Resend ofrezca por
defecto para América (p. ej. `us-east-1`); el host MX de rebotes cambia
con la región, por eso **siempre se copian los valores que muestre la
pestaña Records del dominio en Resend**, no los de esta guía.

No activar "Receiving" (correo entrante): esta plataforma solo envía
avisos; recibir correo en Resend no está en alcance y un MX entrante
podría desviar correo real del dominio.

## 2. Agregar el dominio en Resend

1. Entrar a la cuenta de Resend de Pandito → **Domains** → **Add domain**.
2. Escribir el subdominio elegido (`citas.dominio-de-pandito.mx`).
3. Dejar "Receiving" apagado.
4. Resend muestra la pestaña **Records** con los registros exactos a
   publicar. Dejar esa pestaña abierta: de ahí se copia todo.

## 3. Publicar los registros en Cloudflare

Dos vías; la automática es la recomendada si el DNS ya está en el
Cloudflare de Pandito.

### Vía automática (Domain Connect)

1. En la página del dominio en Resend, clic en **Sign in to Cloudflare**.
2. Autorizar a Resend a crear los registros DNS de ese dominio.
3. Resend crea los registros y verifica solo, normalmente en minutos.
4. Revisar en Cloudflare → DNS que quedaron los registros de la tabla
   de abajo y que ningún CNAME quedó con proxy (nube naranja).

### Vía manual (registros exactos)

En Cloudflare → dominio raíz → **DNS → Records → Add record**, crear
estos tres registros copiando los valores de la pestaña Records de
Resend. Ojo: en Cloudflare el campo **Name** va **sin** el dominio raíz
(Cloudflare lo agrega solo); si se verifica el subdominio `citas`, el
nombre lleva el sufijo `.citas`.

| # | Tipo | Name en Cloudflare (subdominio `citas`) | Name si es raíz | Contenido / Mail server | Prioridad | TTL | Proxy |
|---|------|------------------------------------------|-----------------|-------------------------|-----------|-----|-------|
| 1 | MX | `send.citas` | `send` | El que muestre Resend, forma `feedback-smtp.<region>.amazonses.com` | 10 | Auto | — |
| 2 | TXT | `send.citas` | `send` | El que muestre Resend, forma `v=spf1 include:amazonses.com ~all` | — | Auto | — |
| 3 | TXT | `resend._domainkey.citas` | `resend._domainkey` | El que muestre Resend, forma `p=<clave DKIM generada>` | — | Auto | — |

Notas que evitan el 90% de los fallos:

- Copiar y pegar, no teclear: la clave DKIM es larga y un carácter mal
  rompe la verificación.
- Si Resend muestra registros **CNAME** en vez de MX/TXT (dominios
  nuevos pueden venir así), se publican tal cual los muestre y en
  Cloudflare deben quedar **DNS only** (nube gris), nunca proxied
  (nube naranja): con proxy no verifican.
- El MX va en el subdominio `send...`, **no** en la raíz: no se tocan
  los MX existentes del dominio ni su SPF raíz.
- Si Cloudflare o el proveedor agrega el dominio al final del valor MX
  (`feedback-smtp...amazonses.com.dominio...`), agregar un punto final
  al valor (`...amazonses.com.`) para marcarlo como nombre completo.
- TTL `Auto` está bien; no bajarlo a mano.

### DMARC (recomendado, no lo crea Resend)

Si el dominio raíz aún no tiene registro DMARC, agregar en Cloudflare:

| Tipo | Name | Contenido | TTL |
|------|------|-----------|-----|
| TXT | `_dmarc` | `v=DMARC1; p=none;` | Auto |

Empezar en `p=none` (solo monitoreo, no bloquea correo). Si Pandito
tiene un buzón propio para reportes, se puede agregar
`rua=mailto:dmarc@dominio-de-pandito.mx`; si ese buzón no existe, no
inventarlo: dejar solo `p=none`. Endurecer a `p=quarantine`/`p=reject`
es un paso posterior, con autorización y tras ver que SPF/DKIM pasan.
Si ya existe un DMARC en la raíz, no crear otro: uno solo por dominio.

## 4. Verificar

1. En Resend → dominio → **Verify DNS Records**.
2. Lo normal es que verifique en minutos (Resend dice que a menudo en
   menos de 15); la propagación DNS puede tardar hasta 72 h en casos
   raros. Si a las 24 h sigue pendiente, revisar: registros en la zona
   correcta (el DNS que manda es el de los nameservers del dominio),
   nombres sin dominio duplicado, CNAME sin proxy, valores copiados
   exactos.
3. El dominio debe quedar **Verified** antes de seguir. Sin eso, no se
   carga clave ni se promete envío.

## 5. Crear la API key y cargarla por flujo seguro

1. En Resend → **API Keys** → **Create API key**.
2. Permiso **Sending access** (no Full access), restringida al dominio
   verificado si la opción aparece. Nombre claro, p. ej.
   `pandito-medical-ai-produccion`.
3. La clave se muestra una sola vez. **No pegarla en chat, correo ni
   GitHub.** Cargarla directo como secreto del Worker:

   ```sh
   npx wrangler secret put RESEND_API_KEY
   ```

   El comando pide el valor en la terminal sin mostrarlo. Alternativa:
   Cloudflare → Workers → `pandito-medical-ai` → Settings → Variables
   and Secrets → agregar `RESEND_API_KEY` como **Secret**.
4. Definir el remitente como variable (no es secreto) en el mismo
   panel o en `wrangler.jsonc` cuando se despliegue producción:

   ```text
   RESEND_FROM_EMAIL=Ginecología Integral <avisos@citas.dominio-de-pandito.mx>
   ```

   El dominio del remitente debe ser exactamente el verificado (o un
   subdominio de él según lo que Resend permita); si no coincide,
   Resend responde 403 y el job queda `failed` honesto con reintentos.

## 6. Salir de demo solo cuando toque

El envío real exige las tres cosas a la vez: clave cargada, remitente
de dominio verificado **y** fuera de demo (`DEMO_MODE`/`APP_ENV` ya no
en demo). Quitar el modo demo es decisión de lanzamiento de Pandito,
no parte de esta guía: con demo activo, todo sigue `test_logged`
aunque Resend ya esté verificado, y eso es lo correcto para la demo.

## 7. Prueba de punta a punta (cuando Pandito autorice producción)

1. Reservar una cita de prueba con un correo de Pandito (nunca de una
   paciente real para probar).
2. Confirmación inmediata: debe llegar en segundos/minutos (despacho
   inmediato tras reservar; el Cron de 15 min es la red de seguridad).
3. Revisar en el panel: job `sent`, log con `provider=resend` y
   `provider_message_id`; en Resend → Logs, el correo como delivered.
4. Cancelar la cita de prueba: llega el aviso de cancelación y los
   recordatorios pendientes quedan cancelados sin enviarse.
5. Si algo falla: el job reintenta con backoff 5/30/120 min hasta 3
   intentos y el error queda en `notification_logs`/`last_error` sin
   PII ni secretos. Un 403 de Resend casi siempre es dominio no
   verificado o remitente que no coincide con el dominio verificado.

## Estado del frente (código, 2026-12-07)

- Confirmación inmediata al reservar/cancelar/reagendar (despacho tras
  commit) + recordatorios 24 h y 2 h antes, por correo y/o Messenger
  según el canal elegido y las reglas de automations del panel.
- Cron `*/15 * * * *` procesa `notification_jobs` vencidos: dedupe por
  `idempotency_key` UNIQUE namespaceada por tenant, claim atómico,
  revalidación de estado/consentimiento/canal antes de enviar,
  cancelación de recordatorios obsoletos, reintentos con backoff,
  logs en `notification_logs` sin PII/secretos.
- Plantillas editables por tenant en `notification_templates`
  (asunto/cuerpo/`is_active`); sin fila se usan los textos por defecto
  de `worker/integrations/templates.ts`; plantilla desactivada no se
  envía ni cae a la default.
- Sin clave/remitente o en demo: nada se marca enviado
  (`test_logged`/`not_configured`, log `demo`, job `failed` honesto).
- Pendiente externo, en orden: confirmar dominio existente de Pandito
  → verificarlo (esta guía) → cargar `RESEND_API_KEY` por flujo seguro
  → definir `RESEND_FROM_EMAIL` → salir de demo cuando Pandito lo
  autorice → prueba de punta a punta.

Fuentes: guía oficial de Resend para Cloudflare
(<https://resend.com/docs/guides/dns/cloudflare.md>) y su guía de
verificación fallida
(<https://resend.com/docs/knowledge-base/what-if-my-domain-is-not-verifying>),
consultadas el 2026-12-07.
