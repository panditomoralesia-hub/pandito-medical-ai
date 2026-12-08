# Checklist de producción — PANDITO MEDICAL AI

Checklist único para pasar de la demo a producción con el primer consultorio
(Ginecología Integral Gto, Dra. Blanca Carranza), **ordenado por
dependencias**: cada bloque necesita el anterior cerrado o, cuando se indica,
puede avanzar en paralelo. Detalle técnico en `docs/PHASES.md`,
`docs/SECURITY-PRIVACY.md`, `docs/INTEGRATIONS-SETUP.md`,
`docs/RESEND-DOMAIN.md`, `docs/CONECTAR-MESSENGER-DEEPSEEK.md`,
`docs/GOOGLE-CALENDAR-OAUTH.md` y `docs/GITHUB-CLOUDFLARE.md`.

**Cómo usarlo:**

- Marcar `[x]` solo con **evidencia verificable** (fecha + dónde quedó:
  panel, commit remoto, captura sin secretos, documento firmado). «Ya quedó»
  sin evidencia no cierra el punto.
- Varios documentos del proyecto describen el estado al 2026-12-07 y pueden
  ir detrás de avances posteriores (p. ej. dominio `recepcionmedica.com`
  comprado, clave de DeepSeek guardada como secreto y demo desplegada,
  registrados fuera de este árbol). Antes de ejecutar un paso, **verificar el
  estado actual** y marcarlo con su evidencia en vez de repetirlo.
- Ningún secreto va por chat, correo ni GitHub: solo flujo seguro
  (panel de secretos de Cloudflare / `wrangler secret put` interactivo).
- Sin activar servicios de pago, cobros reales ni WhatsApp Cloud API sin
  autorización expresa de Pandito. La automatización es **Messenger +
  Resend**; el teléfono del consultorio es solo contacto visible.

---

## 🔴 Línea roja: pacientes reales

> **Ningún dato de paciente real entra a la plataforma —ni reservas reales,
> ni conversaciones reales atendidas por la IA, ni correos reales— hasta que
> TODOS los bloques 1 a 10 estén cerrados con evidencia y Pandito autorice
> salir de demo (bloque 11, el último paso).**

Mientras tanto:

- [ ] La demo sigue etiquetada como demo, con datos ficticios y
      `noindex,nofollow`; su disponibilidad es de ejemplo, nunca la agenda
      real.
- [ ] Ningún dato real se copia al seed (`migrations/seed-demo.sql`), a
      pruebas, a capturas ni a prompts de DeepSeek.
- [ ] En demo explícita o con señales demo contradictorias hay **cero
      salidas** de Messenger, Resend, DeepSeek y Google (`test_logged`,
      nunca `sent` fingido); la única excepción es el `siteverify` de
      Turnstile si hubiera secret. No se «prueba» producción quitando el
      freno demo antes de tiempo.
- [ ] Sin expedientes clínicos ni diagnósticos por la plataforma; la IA no
      diagnostica y deriva lo clínico/emergencias (911) con mensaje fijo.
- [ ] Si un paso de este checklist no se puede cerrar, se detiene el
      lanzamiento en ese punto; no se salta a producción «a ver qué pasa».

---

## 1. Datos y decisiones del consultorio (base de todo lo demás)

Sin estos datos no se puede cerrar legal, ni publicar el sitio real, ni
entrenar la base de conocimiento de la recepcionista.

- [ ] **Cédula profesional** de la Dra. Blanca Carranza recibida y verificada
      (número exacto tal como debe publicarse; nunca inventarla ni deducirla
      de otro documento).
- [ ] Consentimiento de uso/publicación de la **foto real** de la doctora
      registrado (quién, cuándo, alcance); si no se registra, la pública va
      con iniciales. La foto original/flyer nunca sube a GitHub.
- [ ] Datos públicos confirmados por escrito: nombre del consultorio,
      dirección (Plaza de la Paz núm. 20, consultorio 14, segundo piso,
      Col. Centro, Guanajuato, Gto.), teléfono/WhatsApp de contacto visible
      (956 509 1964), correo de contacto
      (`ginecologiaintegralgto@gmail.com`, solo cuerpo/contacto: nunca
      remitente ni `reply_to`).
- [ ] Servicio estrella confirmado: chequeo ginecológico completo
      **$1,200 MXN permanente, sin fecha de término**, con su contenido
      exacto; precio editable solo en admin y replicado igual en sitio, KB,
      FAQ y respuestas de Messenger.
- [ ] Horario confirmado: lun–vie, primera cita 16:40, última 20:00,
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
- [ ] MFA decidido: completar el flujo TOTP (enrolamiento, secreto cifrado,
      recuperación, paso en login) o dejarlo **no expuesto** y no prometerlo;
      nunca activar `mfa_enabled` sin flujo completo.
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

- [ ] Entorno de producción separado de la demo (Worker/D1/R2 propios o, como
      mínimo, base limpia sin `seed-demo.sql` aplicado tal cual); la demo no
      se «convierte» en producción borrando filas a mano.
- [ ] D1 de producción creada, migraciones aplicadas y tenant real cargado
      con los datos del bloque 1 (sin pacientes ni citas ficticias).
- [ ] Dominio `recepcionmedica.com` (comprado 2026-12-07 a nombre de
      Pandito, auto-renovación y privacidad WHOIS activas) apuntando al
      Worker de producción con HTTPS; decidir subdominio del panel/sitio y
      registrar la URL final.
- [ ] Decisión sobre **Workers Paid** (no autorizado por defecto): si el plan
      gratis no alcanza (CPU, límites D1/Time Travel), Pandito autoriza el
      gasto por escrito antes de activarlo.
- [ ] Secretos base cargados por flujo seguro, fuertes y únicos por entorno:
      `SESSION_SECRET` (≥32) y `TOKEN_ENCRYPTION_KEY` (≥32, no rotarla sin
      reconectar Google). `APP_BASE_URL` con la URL https real verificada,
      nunca un host inventado.
- [ ] Turnstile real para el dominio: `TURNSTILE_SITE_KEY` +
      `TURNSTILE_SECRET_KEY` **juntos, en el mismo paso** (secret sin site
      key bloquea la reserva; solo site key no exige token) y reserva de
      prueba completa superada.
- [ ] Cron de 15 min activo como red de seguridad y service worker del build
      verificado (versión vigente en `public/sw.js` = la servida).

## 6. Resend: correo real (depende del dominio del bloque 5)

Guía exacta en `docs/RESEND-DOMAIN.md`. Cuenta ya abierta a nombre de
Pandito; falta verificar dominio y cargar la clave.

- [ ] Subdominio remitente elegido (recomendado `citas.recepcionmedica.com`)
      y agregado en Resend, con «Receiving» apagado.
- [ ] Registros DNS publicados en Cloudflare copiando los valores exactos de
      Resend (MX/SPF/DKIM; CNAME siempre DNS only, sin proxy) y DMARC en la
      raíz (`p=none` al inicio si no existe; uno solo por dominio).
- [ ] Dominio en estado **Verified** en el panel de Resend (SPF/DKIM/DMARC);
      sin eso no se carga clave ni se promete envío.
- [ ] API key creada con permiso **Sending access** (restringida al dominio
      si se puede) y cargada como secreto `RESEND_API_KEY` por flujo seguro;
      nunca por chat ni GitHub.
- [ ] `RESEND_FROM_EMAIL` definido con remitente del dominio verificado
      (p. ej. `Ginecología Integral <avisos@citas.recepcionmedica.com>`);
      el correo de contacto del consultorio nunca es remitente ni
      `reply_to` (`reply_to` sigue retirado hasta autorización explícita).
- [ ] Plantillas de confirmación/recordatorio/cancelación revisadas (sin
      datos sensibles) e interruptores `settings.automations` confirmados
      antes de salir de demo.

## 7. Meta Messenger + DeepSeek (trámite largo: iniciar temprano, activar tarde)

Es el bloque que más tarda (App Review), así que el trámite se **inicia en
paralelo** desde el bloque 5, pero la activación espera a los bloques 1–3 y 6.
Guía en `docs/CONECTAR-MESSENGER-DEEPSEEK.md`.

- [ ] App de Meta tipo Negocios creada con la cuenta que administra la página
      **Ginecologia Integral Gto** (`page_id 1121622451045438`, no confundir
      con otra página), producto Messenger agregado y Página vinculada.
- [ ] Permisos `pages_messaging` y `pages_manage_metadata` solicitados;
      **App Review de `pages_messaging` + verificación del negocio**
      aprobados para público general (en modo desarrollo solo responden
      cuentas con rol en la app: sirve para probar, no para lanzar).
- [ ] Secretos cargados por flujo seguro: `META_PAGE_ACCESS_TOKEN`,
      `META_APP_SECRET` y `META_VERIFY_TOKEN` (texto largo aleatorio, mismo
      valor en Worker y en Meta). `META_PAGE_ID` fijado a la página correcta.
- [ ] Webhook registrado contra la URL pública real
      (`https://<host>/api/webhooks/messenger`), campos `messages` y
      `messaging_postbacks` suscritos, verificación `hub.challenge` superada
      y firma `X-Hub-Signature-256` validada fail-closed.
- [ ] DeepSeek: cuenta a nombre de Pandito con saldo y `DEEPSEEK_API_KEY`
      guardada como secreto del Worker por flujo seguro (verificar estado
      actual antes de crear otra clave); modelo `deepseek-flash`, nunca los
      legados retirados.
- [ ] IA **apagada** (`ai-settings.enabled = false`) hasta validar KB, reglas
      y guardrails con los datos del bloque 1: precios/horarios/
      disponibilidad solo salen de herramientas contra la base, emergencia →
      911 sin pasar por DeepSeek, tema clínico → derivar a consulta, ventana
      de 24 h de Messenger respetada sin tags para saltarla.
- [ ] Prueba con cuenta con rol en la app: conversación, reserva, cancelación
      y transferencia a humano registradas en el panel; si DeepSeek falla, el
      mensaje seguro con enlace de reserva mantiene la operación manual.

## 8. Google Calendar: espejo opcional (depende del host del bloque 5)

Opcional para el MVP, pero **obligatorio antes de ofrecer disponibilidad
real** si la agenda de la doctora sigue viviendo en Google: sin espejo, la
plataforma no ve su ocupación. La plataforma/D1 es la fuente de verdad.
Guía en `docs/GOOGLE-CALENDAR-OAUTH.md`.

- [ ] **Paso 0 con la doctora:** confirmado en cuál calendario vive la
      ocupación real y si es el `primary` de
      `ginecologiaintegralgto@gmail.com`. Si vive en un secundario, detenerse:
      hace falta selector/multi-calendario antes de prometer bloqueos.
- [ ] Proyecto Google Cloud a nombre de Pandito, Calendar API habilitada,
      pantalla de consentimiento con solo los scopes
      `calendar.events` + `calendar.freebusy` (nunca acceso total).
- [ ] Decisión de publicación OAuth: modo prueba (refresh tokens caducan a
      los 7 días; solo para validar) vs. producción con posible verificación
      de Google (para operar y vender el SaaS).
- [ ] Cliente OAuth web con redirect exacto
      `https://<host>/api/admin/google/callback` y las 4 piezas cargadas por
      flujo seguro: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
      `GOOGLE_REDIRECT_URI`, `TOKEN_ENCRYPTION_KEY`.
- [ ] Consentimiento de la doctora **ella misma** en la pantalla oficial de
      Google, con la cuenta del consultorio y todos los permisos; nunca su
      contraseña en la plataforma, por chat ni por ningún medio.
- [ ] Aceptación en vivo con cuenta de prueba primero y luego contra la
      agenda real: freeBusy → `external_busy_slots` (solo intervalos, sin
      títulos ni nombres) bloquea candidatos de 40 min empalmados (una cita
      de 30 + 10 bloquea el candidato que traslapa), citas de la plataforma
      se copian a Google con datos mínimos, cancelar/reagendar actualiza el
      espejo y desconectar revoca sin tocar las citas.
- [ ] Transición decidida: qué pasa con la agenda de reservas de Google
      («DRA. CARRANZA-») para no duplicar canales de reserva; refresco cada
      15 min entendido como límite (no es anti-choque en tiempo real).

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
      Google si se activó.
- [ ] Panel verificado: ningún adaptador se lee como «conectado» sin
      evidencia en vivo (`configured_not_verified` es el techo del panel);
      interruptores `settings.automations` y canales (solo `email`/
      `messenger`) confirmados uno por uno.
- [ ] Contenido público revisado contra el bloque 1: cédula, precio $1,200
      permanente, horarios, dirección, teléfono y aviso de privacidad final
      coinciden en sitio, KB, FAQ y Messenger.

## 11. Salir de demo — ÚLTIMO paso, con autorización de Pandito

Solo con los bloques 1 a 10 cerrados con evidencia. Este cambio habilita
envíos reales y bloquea las cuentas demo: se hace una sola vez, en orden, y
con alguien mirando los logs.

- [ ] Autorización expresa de Pandito para salir de demo registrada (fecha y
      alcance: sitio, correo, Messenger/IA y espejo de Google según aplique).
- [ ] Cuentas demo eliminadas/desactivadas (`@demo.panditomedical.ai`) o
      rotadas a valores no documentados; sin sesiones demo vivas y login demo
      rechazado verificado. No basta apagar una variable.
- [ ] Tenant real limpio confirmado: sin pacientes/citas ficticias, sin
      disponibilidad de ejemplo y sin `seed-demo.sql` aplicado tal cual.
- [ ] `noindex,nofollow` retirado **solo** del entorno real destinado a
      público; la demo lo conserva.
- [ ] `APP_ENV='production'` + `DEMO_MODE='false'` aplicados sin señales
      contradictorias (sin ninguna señal demo tampoco hay freno: olvidar las
      vars no es un estado seguro).
- [ ] IA encendida (`ai-settings.enabled = true`) solo si el bloque 7 quedó
      validado; si no, producción arranca con atención manual y enlace de
      reserva.
- [ ] Primera reserva controlada con cuenta propia ya en producción:
      confirmación por correo/Messenger recibida, cita visible en panel y en
      Google si hay espejo, logs sin PII ni secretos.
- [ ] Apertura al público: enlace de reserva publicado (página de Facebook /
      sitio) y monitoreo activo las primeras horas (errores del Worker, jobs
      `failed`, webhook, sincronización de Google).
- [ ] Rollback listo: si algo falla, se vuelve a demo/pausa de envíos e IA
      sin perder citas ya tomadas, y se avisa a las pacientes afectadas por
      el canal manual.

---

**Cierre:** producción con pacientes reales se afirma solo cuando este
checklist está completo con evidencia y la primera reserva real se verificó
en vivo. Antes de eso, el estado honesto sigue siendo: demo etiquetada, sin
pacientes reales y sin cumplimiento normativo declarado.
