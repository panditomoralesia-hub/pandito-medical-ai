# Checklist de producción — PANDITO MEDICAL AI

Checklist único de producción del primer consultorio (Ginecología
Integral Gto, Dra. Blanca Carranza Sánchez), **ordenado por
dependencias**. **Estado al 2026-12-15: PRODUCCIÓN PRIVADA con candado**
`MESSENGER_TEST_PSID` en https://app.recepcionmedica.com
(`APP_ENV=production`, `DEMO_MODE=false`, `noindex,nofollow`): Worker,
D1, R2, dominio, Turnstile, Resend, DeepSeek, espejo de Google y
puente Zapier ya operan solo para la prueba controlada con Pandito.
Este checklist ahora cierra lo que falta para **abrir a pacientes**
(bloque 11): quitar el candado sin cerrarlo está prohibido. Detalle
técnico en `docs/PHASES.md`,
`docs/SECURITY-PRIVACY.md`, `docs/INTEGRATIONS-SETUP.md`,
`docs/RESEND-DOMAIN.md`, `docs/CONECTAR-MESSENGER-DEEPSEEK.md`,
`docs/GOOGLE-CALENDAR-OAUTH.md` y `docs/GITHUB-CLOUDFLARE.md`.

**Cómo usarlo:**

- Marcar `[x]` solo con **evidencia verificable** (fecha + dónde quedó:
  panel, commit remoto, captura sin secretos, documento firmado). «Ya quedó»
  sin evidencia no cierra el punto.
- Los `[x]` de abajo traen fecha y evidencia en el propio punto
  (2026-12-15: seed, `wrangler.jsonc` y scripts del repo). Antes de
  ejecutar un paso, **verificar el estado actual en vivo** y marcarlo
  con su evidencia en vez de repetirlo.
- Ningún secreto va por chat, correo ni GitHub: solo flujo seguro
  (panel de secretos de Cloudflare / `wrangler secret put` interactivo).
- Sin activar servicios de pago, cobros reales ni WhatsApp Cloud API sin
  autorización expresa de Pandito. La automatización es **Messenger +
  Resend**; el teléfono del consultorio es solo contacto visible.

---

## 🔴 Línea roja: pacientes reales

> **Ninguna paciente real entra a la plataforma —ni reservas, ni
> conversaciones atendidas por la IA, ni correos— hasta cerrar los
> bloques 1 a 10 con evidencia y que Pandito autorice quitar el
> candado `MESSENGER_TEST_PSID` y abrir al público (bloque 11).**
> La producción privada actual solo atiende a la persona del candado.

Mientras tanto:

- [x] Producción privada con candado activo, `noindex,nofollow`
      conservado y Messenger solo para Pandito (2026-12-15;
      `wrangler.jsonc` + candado como secreto del Worker, nunca en repo).
- [ ] Ningún dato real se copia al seed (`migrations/seed-demo.sql`), a
      pruebas, a capturas ni a prompts de DeepSeek.
- [ ] El candado `MESSENGER_TEST_PSID` NO se quita, rota ni comparte
      como «prueba»: sin él, Messenger se abriría a pacientes. En demo
      explícita o con señales contradictorias sigue habiendo **cero
      salidas** (`test_logged`, nunca `sent` fingido).
- [ ] Sin expedientes clínicos ni diagnósticos por la plataforma; la IA no
      diagnostica y deriva lo clínico/emergencias (911) con mensaje fijo.
- [ ] Si un paso de este checklist no se puede cerrar, se detiene el
      lanzamiento en ese punto; no se salta a producción «a ver qué pasa».

---

## 1. Datos y decisiones del consultorio (base de todo lo demás)

Sin estos datos no se puede cerrar legal, ni publicar el sitio real, ni
entrenar la base de conocimiento de la recepcionista.

- [x] **Cédula profesional** confirmada y publicada: Dra. Blanca
      Carranza Sánchez, Céd. Prof. 979408, Céd. Esp. 3273113, SSG 7413
      (2026-12-15; seed/KB-FAQ). Formación/trayectoria siguen sin
      inventarse.
- [ ] Consentimiento de uso/publicación de la **foto real** de la doctora
      registrado (quién, cuándo, alcance); si no se registra, la pública va
      con iniciales. La foto original/flyer nunca sube a GitHub.
- [x] Datos públicos confirmados (2026-12-15; seed/KB-FAQ): nombre del consultorio,
      dirección (Plaza de la Paz núm. 20, consultorio 14, segundo piso,
      Col. Centro, Guanajuato, Gto.), teléfono/WhatsApp de contacto visible
      (956 509 1964), correo de contacto
      (`ginecologiaintegralgto@gmail.com`, solo cuerpo/contacto: nunca
      remitente ni `reply_to`).
- [x] Servicio estrella confirmado (2026-12-15; seed/KB-FAQ): chequeo ginecológico completo
      **$1,200 MXN permanente, sin fecha de término**, con su contenido
      exacto; precio editable solo en admin y replicado igual en sitio, KB,
      FAQ y respuestas de Messenger.
- [x] Horario confirmado (2026-12-15; seed/KB-FAQ): lun–vie, primera cita 16:40, última 20:00,
      chequeo de 40 min (6 lugares/día); qué pasa en días festivos/vacaciones
      y quién pone bloqueos.
- [ ] Pendientes de contenido resueltos o explícitamente fuera de la página:
      preparación previa para el chequeo, cómo/cuándo se entregan resultados,
      formas de pago aceptadas (sin cobro en línea hasta autorizarlo),
      foto del consultorio si se quiere mostrar.
- [ ] Responsable operativo nombrado: quién atiende el panel, quién responde
      cuando la IA transfiere a humano y en qué horario; cuentas personales
      por persona, nunca compartidas.

## 2. Legal y privacidad (depende del bloque 1)

Hoy el aviso de privacidad es una **plantilla** y no se declara cumplimiento
normativo alguno. Este bloque lo cierra un profesional, no el código.

- [ ] Revisión legal profesional: aviso de privacidad integral (identidad y
      domicilio del responsable, finalidades exactas, datos recabados,
      transferencias a Cloudflare, Meta, Resend, DeepSeek y Google si se
      activa el espejo, plazos de retención y mecanismo ARCO), términos del
      servicio y evaluación de datos sensibles de salud (la sola cita con la
      especialidad puede serlo).
- [ ] Contratos/encargos con proveedores revisados (Cloudflare, Meta,
      Resend, DeepSeek, Google) y registro de tratamientos.
- [ ] Retención definida por tipo de dato (contacto/citas, conversaciones de
      Messenger, intervalos `external_busy_slots`, auditoría) y procedimiento
      ARCO + revocación de consentimiento operativo, con canal y plazos.
- [ ] Aviso final publicado en el sitio real y enlazado desde reserva y
      Messenger; la plantilla deja de mostrarse.
- [ ] Decisión registrada sobre expedientes clínicos: fuera de alcance; si
      algún día se piden, es otro proyecto con revisión legal/clínica previa.

## 3. Seguridad técnica previa (antes de cargar credenciales reales)

- [ ] Revisión de seguridad independiente: aislamiento entre tenants,
      sesiones/tokens (expiración y rotación), encabezados/CSP y pruebas de
      penetración proporcionales al riesgo.
- [ ] MFA: flujo TOTP operativo y opcional por cuenta (enrolamiento con
      contraseña, secreto cifrado, paso 2 en login); decidir códigos de
      recuperación y si alguna política futura lo vuelve obligatorio antes
      de imponerlo a cuentas actuales.
- [ ] Residual PBKDF2 cerrado o aceptado por escrito: medir CPU/latencia en
      el plan Workers real y subir iteraciones (≥600 000 recomendadas por
      OWASP, con rehash al login) o migrar a KDF equivalente viable.
- [ ] Logs sin PII ni secretos: sanitizar los `catch` que aún loguean el
      error crudo y verificar la sanitización de la auditoría admin de punta
      a punta; revisar Workers Logs con datos de prueba.
- [ ] Rate limits afinados, incluido el webhook de Messenger (hoy sin uno
      propio), y alertas sobre logs/errores del Worker.
- [ ] Acceso a producción con mínimo privilegio y 2FA en Cloudflare, GitHub
      y Meta; inventario de quién tiene acceso a qué.
- [ ] Revisión de que ningún adaptador manda datos sensibles: prompts y
      redacción hacia DeepSeek (solo nombre de pila y datos operativos),
      plantillas de correo/Messenger y eventos espejo de Google (servicio,
      horario, folio; sin nombre ni nada clínico).

## 4. GitHub: repo privado y commit verificado

El código de producción debe existir en GitHub antes de desplegarlo como tal.
Detalle y procedimiento en `docs/GITHUB-CLOUDFLARE.md`.

- [ ] Decisión de Pandito sobre los **8 binarios** (4 PNG de iconos PWA +
      4 variantes optimizadas de la foto): omitirlos explícitamente del
      snapshot o subirlos por vía alterna; nunca omitirlos en silencio.
- [ ] Decisión sobre datos de negocio embebidos en código/docs (nombre,
      dirección, correo, foto optimizada): pueden vivir en el repo
      **privado** o se redactan/sirven fuera antes del primer push.
- [ ] Manifiesto regenerado y recontado sobre el árbol congelado; escaneo de
      patrones sensibles sin valores de secretos.
- [ ] Repo privado `pandito-medical-ai` creado (cuenta `panditomoralesia-hub`)
      por la ruta autorizada (conector GitHub; sin `gh auth login`, PATs ni
      tokens en chat), rama `main`.
- [ ] Primer snapshot subido: solo código, migraciones, configuración no
      sensible, pruebas y documentación revisados. **Nunca** secretos,
      `.dev.vars`, exportaciones D1, datos personales, respaldos operativos
      ni la foto original.
- [ ] **Commit remoto verificado**: repo privado, cabeza de `main` = SHA del
      push y spot-check de archivos clave. Sin esto no se afirma «subido».
- [ ] CI en verde sobre ese commit (typecheck + tests + build, sin secretos
      ni despliegue automático).

## 5. Infraestructura Cloudflare y dominio (depende del bloque 4)

- [ ] Entorno de producción separado de la demo: **no cumplido tal
      cual** — la producción privada corre sobre el tenant sembrado
      (`tenant-demo` con datos reales del consultorio). Antes de abrir,
      decidir y ejecutar con respaldo: tenant real limpio o aceptación
      escrita de Pandito de operar así, sin pacientes/citas ficticias.
- [x] D1 de producción creada y migraciones aplicadas (2026-12-15;
      UUID en `wrangler.jsonc`); tenant real limpio sigue en el punto
      anterior.
- [x] Dominio `recepcionmedica.com` (comprado 2026-12-07 a nombre de
      Pandito) apuntando al Worker con HTTPS; app en
      https://app.recepcionmedica.com (2026-12-15; `APP_BASE_URL` en
      `wrangler.jsonc`). Auto-renovación/WHOIS: verificar en vivo.
- [ ] Decisión sobre **Workers Paid** (no autorizado por defecto): si el plan
      gratis no alcanza (CPU, límites D1/Time Travel), Pandito autoriza el
      gasto por escrito antes de activarlo.
- [x] Secretos base cargados por flujo seguro (`SESSION_SECRET`,
      `TOKEN_ENCRYPTION_KEY`; no rotar esta última sin reconectar
      Google) y `APP_BASE_URL=https://app.recepcionmedica.com`
      (2026-12-15; nombres en `scripts/deploy-api.mjs`, valores nunca
      en repo).
- [ ] Turnstile real: site key (plain_text en el Worker, valor fuera
      del repo) + secret cargados **juntos** (2026-12-15); falta
      evidencia de reserva de prueba completa superada con Turnstile.
      `wrangler.jsonc` lleva `keep_vars=true` para no borrar la site
      key al desplegar.
- [x] Cron activo como red de seguridad (*/15 en vivo; */5 en
      `wrangler.jsonc` para el próximo deploy) y SW v6 en código;
      verificar la versión servida tras cada deploy.

## 6. Resend: correo real (depende del dominio del bloque 5)

Guía exacta en `docs/RESEND-DOMAIN.md`. **Activo al 2026-12-15**
(evidencia: comentario de estado en `migrations/seed-demo.sql`):
dominio verificado, clave Sending y remitente cargados en el Worker;
confirmación y recordatorios 24 h/2 h por correo y Messenger en la
prueba controlada.

- [x] Subdominio remitente `citas.recepcionmedica.com` agregado en
      Resend, con «Receiving» apagado.
- [x] Registros DNS publicados en Cloudflare (MX/SPF/DKIM, CNAME DNS
      only) y DMARC en la raíz.
- [x] Dominio en estado **Verified** en Resend (SPF/DKIM/DMARC).
- [x] API key **Sending access** cargada como secreto `RESEND_API_KEY`
      por flujo seguro; nunca por chat ni GitHub.
- [x] `RESEND_FROM_EMAIL` definido en el Worker con remitente del
      dominio verificado (`avisos@citas.recepcionmedica.com`); su valor
      no vive en `wrangler.jsonc` (`keep_vars=true` lo conserva) y el
      correo de contacto nunca es remitente ni `reply_to`.
- [ ] Plantillas de confirmación/recordatorio/cancelación revisadas
      (sin datos sensibles), entrega real verificada en la prueba
      controlada e interruptores `settings.automations` confirmados
      antes de abrir al público.

## 7. Meta Messenger + DeepSeek (trámite largo: iniciar temprano, activar tarde)

**Estado al 2026-12-15:** Meta sigue en revisión; Messenger opera por
el puente Zapier autorizado (`docs/CONECTAR-ZAPIER-MESSENGER.md`) solo
con el candado. Guía directa en `docs/CONECTAR-MESSENGER-DEEPSEEK.md`.

- [x] App de Meta creada (Recepcion Medica, proveedor de tecnología),
      página **Ginecologia Integral Gto** (`page_id 1121622451045438`)
      vinculada y URLs legales en recepcionmedica.com.
- [ ] **App Review de `pages_messaging` + verificación del negocio**
      aprobados para público general: **en revisión** al 2026-12-15, sin
      aprobación ni rechazo. Sin esto no hay Messenger directo a
      pacientes; el puente Zapier con candado es el interino autorizado
      (ManyChat sigue prohibido, ni como plan B).
- [x] Secretos Meta cargados por flujo seguro (`META_PAGE_ACCESS_TOKEN`,
      `META_APP_SECRET`, `META_VERIFY_TOKEN`) y `META_PAGE_ID` fijado en
      `wrangler.jsonc` (2026-12-15; valores nunca en repo).
- [ ] Webhook directo registrado contra
      `https://app.recepcionmedica.com/api/webhooks/messenger` con
      firma validada fail-closed: pendiente de App Review; hoy el
      puente Zapier entrega a `/api/webhooks/zapier/messenger` con
      secreto propio y candado.
- [x] DeepSeek: cuenta a nombre de Pandito con saldo y `DEEPSEEK_API_KEY`
      como secreto del Worker (2026-12-15); no crear otra clave sin
      verificar estado.
- [ ] IA encendida **solo con candado** (secretaria Inés Carranza):
      validar KB, reglas y guardrails en la prueba controlada antes de
      abrir —precios/horarios/disponibilidad solo de herramientas
      contra la base, emergencia → 911, tema clínico → derivar, ventana
      de 24 h respetada sin tags—.
- [ ] Prueba completa con la persona del candado: conversación,
      reserva, cancelación, reagenda y transferencia a humano
      registradas en el panel; si DeepSeek falla, el mensaje seguro con
      enlace de reserva mantiene la operación manual.

## 8. Google Calendar: espejo opcional (depende del host del bloque 5)

**Conectado al 2026-12-15:** bloquean ambos calendarios de la doctora
(multi-calendario) y las citas nuevas se copian a un destino único.
La plataforma/D1 es la fuente de verdad. Guía en
`docs/GOOGLE-CALENDAR-OAUTH.md`.

- [x] **Paso 0 con la doctora:** ocupación en ambos calendarios
      (`Dra.Blanca Carranza` + `GINECOLOGIA INTEGRAL`); soporte
      multi-calendario implementado en vez de depender del `primary`.
- [x] Proyecto Google Cloud a nombre de Pandito, Calendar API
      habilitada y scopes mínimos (`calendar.events`, `freebusy`,
      `calendarlist.readonly`; nunca acceso total).
- [ ] Decisión de publicación OAuth: hoy en modo prueba (refresh
      tokens pueden caducar a los 7 días); pasar a producción con
      posible verificación de Google antes de operar/vender el SaaS.
- [x] Cliente OAuth web con redirect exacto
      `https://app.recepcionmedica.com/api/admin/google/callback` y las
      4 piezas como secretos del Worker (2026-12-15).
- [x] Consentimiento de la doctora **ella misma** en la pantalla
      oficial de Google; nunca su contraseña por chat/plataforma.
- [ ] Aceptación en vivo documentada contra la agenda real: freeBusy →
      `external_busy_slots` (solo intervalos) bloquea candidatos de
      40 min empalmados (30 + 10 bloquea el que traslapa), copia a
      Google con datos mínimos, cancelar/reagendar actualiza el espejo
      y desconectar revoca sin tocar las citas.
- [ ] Transición decidida: qué pasa con la agenda de reservas de Google
      («DRA. CARRANZA-») para no duplicar canales; refresco por cron
      entendido como límite (no es anti-choque en tiempo real).

## 9. Respaldos, incidentes y operación (antes del primer dato real)

- [ ] Respaldos automáticos de la D1 de producción activos (Time Travel de
      Cloudflare según plan + exportaciones programadas fuera de GitHub,
      cifradas y con acceso mínimo; un respaldo con pacientes nunca va al
      repo ni a chat).
- [ ] **Restauración ensayada** en una base de prueba: respaldo → restaurar →
      verificar citas/usuarios/conteos. Respaldo sin restauración probada no
      cuenta.
- [ ] Respaldo previo obligatorio antes de cualquier operación destructiva
      (migraciones, limpiezas) y procedimiento de rollback del Worker
      (versión anterior) documentado y probado.
- [ ] Plan de incidentes escrito: qué hacer ante acceso no autorizado, a
      quién avisar (Pandito, doctora, profesional legal), cómo revocar
      sesiones/tokens y cómo pausar envíos e IA sin tumbar la agenda.
- [ ] Borrado de datos de una paciente implementado y probado de punta a
      punta (ARCO), incluida su huella en conversaciones, jobs y espejo de
      Google.
- [ ] Capacitación del personal: roles mínimos, no compartir cuentas ni
      contraseñas (incluida la de Google de la doctora), no pegar datos de
      pacientes en herramientas externas.

## 10. Puerta final de pruebas (árbol y entorno congelados)

- [ ] Suite completa en una sola corrida (`npm test`) en verde sobre el
      árbol congelado; resultados por frentes no sustituyen esta corrida.
- [ ] Build (`npm run build`: typecheck + Vite) en verde; `dist/` trae la
      foto (4 variantes) y el service worker vigentes.
- [ ] Smoke endurecido de 15 pasos en verde
      (`SMOKE OK: 15/15 pasos ok`, exit 0); el 14/14 histórico y un
      `--base-url` 12/12 no lo sustituyen.
- [ ] Pruebas de punta a punta **solo con cuentas propias** (Pandito/equipo,
      nunca pacientes reales para probar): reserva pública con Turnstile,
      correo de confirmación `sent` con `provider_message_id` y entregado en
      Resend, recordatorios, cancelar/reagendar con enlace personal, lista de
      espera, conversación Messenger dentro de ventana de 24 h, espejo de
      Google conectado.
- [ ] Panel verificado: ningún adaptador se lee como «conectado» sin
      evidencia en vivo (`configured_not_verified` es el techo del panel);
      interruptores `settings.automations` y canales (solo `email`/
      `messenger`) confirmados uno por uno.
- [ ] Contenido público revisado contra el bloque 1: cédula, precio $1,200
      permanente, horarios, dirección, teléfono y aviso de privacidad final
      coinciden en sitio, KB, FAQ y Messenger.

## 11. Apertura a pacientes — ÚLTIMO paso, con autorización de Pandito

Solo con los bloques 1 a 10 cerrados con evidencia. Quitar el candado
habilita pacientes reales: se hace una sola vez, en orden, con alguien
mirando los logs. **Nada de esto se hace por inercia desde producción
privada.**

- [ ] Autorización expresa de Pandito para abrir registrada (fecha y
      alcance: sitio, correo, Messenger/IA, espejo de Google y quitar
      el candado `MESSENGER_TEST_PSID`).
- [ ] Cuentas demo eliminadas/desactivadas (`@demo.panditomedical.ai`) o
      rotadas a valores no documentados; sin sesiones demo vivas y login
      demo rechazado verificado en producción.
- [ ] Tenant real limpio confirmado (ver bloque 5): sin
      pacientes/citas ficticias ni disponibilidad de ejemplo.
- [ ] `noindex,nofollow` retirado solo al abrir al público; producción
      privada lo conserva hasta ese momento.
- [x] `APP_ENV='production'` + `DEMO_MODE='false'` aplicados sin
      señales contradictorias (2026-12-15; `wrangler.jsonc`).
- [ ] IA validada en la prueba controlada (bloque 7); si no, abrir con
      atención manual y enlace de reserva, IA apagada.
- [ ] Reserva controlada completa con cuenta propia: confirmación por
      correo y Messenger recibida, cita visible en panel y en Google,
      recordatorios, cancelar/reagendar y logs sin PII ni secretos.
- [ ] Quitar el candado `MESSENGER_TEST_PSID` (secreto del Worker) solo
      con la autorización de arriba, publicar el enlace de reserva
      (página de Facebook/sitio) y monitoreo activo las primeras horas
      (errores del Worker, jobs `failed`, webhook/puente, Google).
- [ ] Rollback listo: si algo falla, se repone el candado y se pausan
      envíos/IA sin perder citas ya tomadas, avisando a las pacientes
      afectadas por el canal manual. Nunca «rollback» a demo con datos
      reales encima.

---

**Cierre:** apertura con pacientes reales se afirma solo cuando este
checklist está completo con evidencia, Pandito autorizó quitar el
candado y la primera reserva real se verificó en vivo. Antes de eso,
el estado honesto es: **producción privada con candado, sin pacientes
reales y sin cumplimiento normativo declarado**.
