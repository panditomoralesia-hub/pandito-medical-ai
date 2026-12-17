# Seguridad y privacidad

> **Este documento no declara cumplimiento legal ni normativo alguno.**
> Describe medidas técnicas implementadas o previstas y pendientes. Antes
> de operar con datos reales de pacientes se requiere revisión profesional
> (legal y de seguridad) y completar la lista de abajo. Hoy el sistema es
> **demo**, con datos ficticios etiquetados y **sin pacientes reales**.
>
> **Estado de cierre:** sin repositorio remoto confirmado, **sin deploy y
> sin URL pública verificada**; la puerta **smoke 15/15 sigue pendiente**
> (no se afirma superada). Hasta cerrar eso y verificar en vivo, no se
> afirma página publicada, foto en línea ni disponibilidad real.

## Estado real sincronizado (2026-12-07)

- Primer consultorio: Ginecología Integral Gto, Dra. Blanca Carranza.
  Servicio estrella y **primera oferta: chequeo ginecológico completo,
  $1,200 MXN, precio permanente** (sin vigencia ni escasez), editable en
  admin. Horario: **lunes a viernes, primera cita 16:40, última cita
  20:00, termina 20:40** (chequeo de 40 minutos, 6 lugares en la parrilla;
  no implica lugares libres). Dirección: **Plaza de la Paz 20, consultorio
  14, segundo piso, Col. Centro, Guanajuato, Gto.**
- Correo de **contacto**: `ginecologiaintegralgto@gmail.com` (solo contacto
  visible/cuerpo; **nunca remitente ni `reply_to`** de Resend, con
  `reply_to` retirado/no usado). Teléfono/WhatsApp de **contacto visible
  autorizado: 956 509 1964** (`tel:+19565091964` ·
  `https://wa.me/19565091964`), solo atención humana; la automatización
  es **solo Messenger + Resend** (sin automatización WhatsApp) y hoy
  ambas integraciones están desconectadas/en prueba.
- Foto real de la doctora: recibida, **sin publicar**, con el
  **consentimiento por registrar** (detalle abajo). DeepSeek: cuenta con
  saldo, **sin clave cargada, IA apagada**. Resend: cuenta abierta, **sin
  clave ni dominio verificado, modo prueba**. Google Calendar: espejo
  opcional **no conectado** (v1 solo calendario `primary`); la
  disponibilidad de la demo es **de ejemplo**. Demo con
  **`noindex,nofollow`** en código, **sin cumplimiento normativo
  declarado** y aviso de privacidad en **plantilla** pendiente de revisión.
- Aislamiento tenant **probado conductual**
  (`tests/qa-tenant-audit.test.ts`, Worker real sobre SQLite con dos
  consultorios ficticios): superadmin con `?tenantId=` inexistente →
  **404 `tenant_not_found`**; usuario normal con `?tenantId=` ajeno o
  inexistente → **403 `tenant_forbidden`** sin filtrar si existe; ids
  cruzados **nulificados** en la salida de citas, conversaciones y pagos
  (detalle en «Medidas implementadas»). Es validación de la app, no
  garantía de la DB ni cumplimiento normativo.
- **Automations sembradas:** confirmación y recordatorio **24 h solo por
  Messenger**; recordatorio **2 h apagado** (sin canales) y correo
  apagado. Admin, reserva pública, manage público y DeepSeek leen
  `settings.automations`, filtran **pre-batch** (el aviso apagado/fuera
  de canal ni nace `pending`) y despachan de inmediato tras el commit;
  el cron `*/15` es solo la **red de seguridad**. Como DeepSeek y
  Resend no tienen clave y Messenger no tiene token, eso no afirma
  envíos reales. Integraciones desconectadas; Messenger solo guarda el
  `page_id` público **1121622451045438**, sin token.
- **Service worker v6** (`public/sw.js`, `VERSION='v6'`): no intercepta
  `/api/*` ni cachea `/admin*`, `/manage/<token>`, URLs con token/query
  sensible, peticiones no-GET/con `Authorization` ni respuestas con
  `Set-Cookie`; solo cáscara pública, offline, manifest/iconos, assets
  con hash y la variante de foto efectivamente pedida. No es control
  de acceso ni afirma despliegue.
- **Huecos de esquema para una `0003` propuesta, no aplicada:** FK
  compuestas por tenant, celda exacta de 5 min, horas válidas en
  `business_hours`, coherencia Google `status`/tokens y suscripción
  vigente única por tenant (detalle en `docs/DATABASE.md`).

## Cero salidas en demo/contradicción y guardrails sin IA

- **Cero salidas externas en demo explícito o con señales demo
  contradictorias** (`isDemo` / `hasContradictoryDemoSignals` en
  `worker/integrations/types.ts`): demo explícito es
  `DEMO_MODE='true'` o `APP_ENV='demo'` sin señal negativa
  (`DEMO_MODE='false'` / `APP_ENV='production'`); contradicción es
  señal positiva **y** negativa a la vez, y para salidas manda el
  freno fail-closed, sin adivinar cuál señal vale. En ambos casos
  **no sale nada** a Messenger, Resend, DeepSeek ni Google Calendar
  (sin `freeBusy`, sin crear/actualizar/borrar eventos y sin
  intercambiar, refrescar ni revocar tokens OAuth en remoto; la
  purga local al desconectar sí ocurre), aunque existan token,
  clave, remitente o conexión guardada: queda registrado como
  prueba (`test_logged`), sin fingir envío, llamada ni gasto. Sin
  señal demo explícita no hay freno demo en integraciones (las
  cuentas demo del seed sí quedan bloqueadas en auth, ver guard
  demo abajo).
- **Única excepción: Turnstile `siteverify` con secret.** Si hay
  `TURNSTILE_SECRET_KEY`, la reserva pública y la lista de espera
  verifican el token contra Cloudflare aunque el despliegue sea
  demo o traiga señales contradictorias; es la única salida
  externa permitida en ese estado y manda solo secret + token de
  Turnstile (y `remoteip` si hay IP), ningún dato de la cita.
  Sin secret, Turnstile se omite (no es fail-closed) y tampoco hay
  esa salida. El secret jamás sale al front: solo la site key
  pública si existe y el booleano de que se exigirá token.
- **Guardrails emergencia/clínico pre-clasificación, con la IA
  apagada también.** El webhook de Messenger clasifica el texto
  entrante con `detectGuardrail` (`worker/integrations/guardrails.ts`)
  **antes** de revisar si la IA está activa, si hay clave de
  DeepSeek o si es demo: la clasificación es local, sin IA, y
  acierta igual con la IA apagada, sin clave o en demo. Emergencia
  siempre bloquea; clínico duro (medicamento, diagnóstico,
  resultados, preparación) siempre bloquea aunque pidan agendar;
  síntoma leve bloquea solo sin intención de agendar. Al bloquear,
  la conversación se escala a humano (`ai_paused=1`,
  `status='pending'`, tenant-scoped) para que el siguiente mensaje
  no vuelva a la IA como si nada.
- **Emergencia: 911, este chat no es urgencias.** El mensaje seguro
  dice que puede ser una emergencia, que **este chat no es un
  servicio de urgencias**, que llame de inmediato al **911** o
  acuda al servicio de urgencias más cercano y que no espere
  respuesta por el chat. Lo clínico recibe derivación a consulta
  (sin diagnósticos, tratamientos ni interpretación de estudios;
  se ofrece agendar valoración), salvo que una persona ya lleve la
  conversación, en cuyo caso no se interrumpe con respuesta
  automática clínica; el mensaje de emergencia sí se intenta
  igual. Con la IA apagada o sin DeepSeek, el fallback seguro
  también cierra con «Si es una emergencia, llama al 911».
- **El mensaje seguro no garantiza entrega.** Pasa por las mismas
  guardas de envío de Messenger: en demo/contradicción o sin token
  queda `test_logged` sin enviar, y fuera de la ventana de 24 h
  queda `skipped_window`. No se afirma que la persona lo haya
  recibido ni que el chat sustituya al 911 o a urgencias. Un
  adjunto sin texto nunca se analiza ni se manda a la IA: solo se
  guarda su presencia (`has_attachment`), nunca su URL.

## Alcance y minimización

- La plataforma administra **citas y operación** del consultorio. **No**
  guarda expedientes clínicos, notas médicas ni diagnósticos, y el asistente
  de IA no diagnostica ni recomienda tratamientos.
- Datos personales mínimos para reservar: nombre, teléfono, correo, servicio
  y horario. Consentimiento explícito (`consent: true`) al reservar.
- A **DeepSeek** nunca se envían expedientes, diagnósticos ni datos
  sensibles; solo contexto operativo mínimo (detalle abajo). Igual criterio
  para cualquier proveedor externo.
- Google Calendar es solo un **espejo opcional**: la plataforma es la fuente
  de verdad. Sin credenciales ni conexión de la doctora está desactivado y
  la plataforma funciona sin Google.

## Contacto público, Messenger y Resend en prueba

- **Teléfono público autorizado: 956 509 1964.** Es el número de contacto
  del consultorio autorizado para mostrarse de forma **visible** como
  contacto público (página y sitio). Publicarlo no autoriza a publicar
  ningún otro teléfono —personal, de la doctora o de pacientes— ni
  convierte ese número en un canal automatizado. Es **solo
  contacto** humano visible: nunca destinatario de Messenger (un
  teléfono o correo jamás es un PSID válido y se rechaza como
  destinatario), nunca canal de avisos automatizados y nunca
  sustituto del 911 en una emergencia.
- **La automatización es solo Messenger + Resend** (únicos canales
  automatizados; en el seed, confirmación y 24 h van solo por Messenger,
  2 h y correo están apagados, y hoy la IA está apagada, ver DeepSeek
  abajo). Cuando se active, el
  asistente atenderá por Messenger, con las reglas de minimización, ventana de 24 h, firma
  fail-closed y escalamiento a una persona descritas abajo. Mostrar el
  teléfono 956 509 1964 **no** implica integración ni automatización por
  WhatsApp, y no debe prometerse atención automatizada por ese número.
  Sin credenciales de Meta y sin la aprobación que aplique, la
  automatización de Messenger tampoco se afirma activa con público
  general.
- **Resend: cuenta abierta, sin clave y sin dominio verificado.** La
  cuenta existe, pero **no hay clave API cargada ni dominio propio
  verificado**, así que Resend permanece apagado/en prueba y no se usa
  para confirmaciones ni recordatorios reales a pacientes: cualquier
  envío de prueba debe limitarse a destinatarios de prueba autorizados y
  datos ficticios. Pasar a correo real exige cargar la clave por flujo
  seguro (nunca por chat ni en el repo), dominio propio verificado en
  Resend (SPF/DKIM/DMARC), mantener el `reply_to` **retirado/no usado
  hasta autorización explícita** (ver abajo) y cerrar los pendientes
  bloqueantes de abajo; el detalle fail-closed del adaptador está en
  «Medidas implementadas». El **correo de contacto del consultorio nunca
  se usa como remitente (`from`) ni como `reply_to`**.
- **DeepSeek: cuenta abierta, con saldo, sin clave cargada.** La cuenta
  existe y **tiene saldo**, pero **no hay clave API cargada**, así que el
  asistente con DeepSeek está apagado/en prueba y no atiende público
  real: el saldo por sí solo no lo activa ni autoriza llamadas reales.
  Abrir la cuenta no autoriza enviarle datos de pacientes: si se carga
  la clave, sigue aplicando la minimización de «Minimización hacia
  DeepSeek» (sin expedientes, diagnósticos ni datos sensibles, redacción
  previa y solo contexto operativo mínimo), y antes de uso real hay que
  cerrar los pendientes bloqueantes de abajo.
- Nada de lo anterior —teléfono público, Messenger, DeepSeek o Resend
  apagados/en prueba—
  declara ni implica **cumplimiento normativo** alguno (ver «Lo que NO se
  afirma»): el aviso de privacidad sigue siendo una plantilla pendiente
  de revisión profesional.

## Foto real de la Dra. Blanca Carranza (página pública demo)

- Se recibió una **foto real de la Dra. Blanca Carranza** para la página
  pública; hoy está **sin publicar** y el **consentimiento está por
  registrar** (no consta registrado). Su uso queda limitado al **alcance
  autorizado: la página pública de la demo** de su consultorio. Antes de publicarla debe quedar
  registrado su **consentimiento** para ese uso (quién lo dio, cuándo y
  para qué alcance); cualquier uso fuera de ese alcance —anuncios, redes
  sociales, otros consultorios o tenants, material impreso o reutilizarla
  como foto genérica/de stock— requiere autorización expresa nueva. Si
  retira el consentimiento, la foto se retira de la página y del
  almacenamiento demo, sin dejar copias públicas accesibles.
- **Rostro intacto.** Los derivados solo llevan recorte, redimensión,
  y compresión para encuadrar la foto en la página.
  **No** se altera su rostro ni su apariencia: sin filtros de belleza, sin
  retoque/rejuvenecimiento y sin edición generativa (IA) sobre la persona.
  La foto debe seguir pareciéndose a la doctora real; tampoco se sustituye
  por una foto de stock o generada haciéndola pasar por ella.
- **Cuatro variantes ligeras en `public/images/`, sin EXIF.** Hoy existen
  en el proyecto estos activos same-origin de la demo, verificados **sin
  metadatos EXIF** (sin GPS/ubicación, fecha/hora ni dispositivo):
  `dra-blanca-carranza-900x1100.webp` (~49 KB, principal),
  `dra-blanca-carranza-720x880.webp` (~35 KB, móvil),
  `dra-blanca-carranza-900x1100.jpg` (~111 KB, respaldo) y
  `dra-blanca-carranza-720x880.jpg` (~76 KB, respaldo móvil). La página
  los consume con `<picture>` (WebP 720/900 + JPG de respaldo) solo cuando
  la URL configurada es la principal demo; cualquier reemplazo debe
  repetir la verificación de EXIF/GPS sobre el archivo final, no asumirla.
  Las cuatro variantes **no deben publicarse antes de registrar el
  consentimiento** de la doctora para ese alcance, pero **no hay una
  puerta técnica de consentimiento**: el seed demo y el fallback demo ya
  enlazan la principal (ver precedencia abajo), así que desplegar la demo
  tal cual mostraría la foto aunque el consentimiento siga sin registrar.
  Hoy está sin publicar solo porque **no hay deploy ni URL verificados**.
  Antes de cualquier deploy hay que registrar el consentimiento o retirar
  la foto («Quitar foto»/tombstone) y verificar que se muestran iniciales;
  no se afirma que el código bloquee la foto por falta de consentimiento.
- **El original no va a GitHub.** El archivo original recibido **no** está
  en el repo, no se publica tal cual ni se sirve públicamente, y **no se
  sube el binario original pesado a GitHub**: a GitHub, a lo sumo, los
  derivados ligeros de arriba (vía de binarios del manifiesto aún
  pendiente de decisión; no se afirma que ya estén en GitHub). Tampoco se le pone un nombre de archivo con
  datos sensibles.
- **Dónde vive hoy y R2 a futuro.** Hoy la foto vive como activo de build
  same-origin en `public/images/` para la demo. **R2 es futuro**: en
  producción conviene servirla desde R2 y basta cambiar la URL configurada
  a la `https://` de R2; eso no afirma que el bucket exista, que la foto
  ya esté en R2 ni que esté desplegada.
- **Precedencia en la página pública** (`normalizeSite` en
  `src/public/data.ts`): `settings.site.doctorPhotoUrl` válido
  (`https://` o ruta same-origin `/...`; nunca `//`, `javascript:` ni
  `data:`) **>** `doctors[].photoUrl` válido del API **>** fallback demo,
  que solo aplica **sin settings y en el tenant demo** (o en el
  `FALLBACK_SITE` sin API). En cualquier otro tenant, las rutas demo de la
  Dra. Blanca se descartan y se muestran iniciales: su foto nunca sale en
  otro consultorio. El seed demo enlaza la principal
  (`/images/dra-blanca-carranza-900x1100.webp`) en
  `settings.site.doctorPhotoUrl` y `doctors.photo_url` solo donde falta
  foto, sin pisar una foto distinta puesta por el admin.
- **Editable y «Quitar foto» desde el editor.** En el editor de la página
  (`SiteEditor`) el campo de foto acepta una ruta `/images/...` del mismo
  sitio, una URL `https://` o vacío; guardar solo persiste esa URL en
  `settings.site`, **no sube ni publica el archivo**. «Quitar foto» +
  guardar persiste `doctorPhotoUrl: ''` **explícito**, y la pública lo
  trata como foto retirada (tombstone): muestra las iniciales y **no**
  resucita ni `doctors[].photoUrl` ni el fallback demo. «Usar ruta demo»
  restaura la principal demo; si la imagen configurada falla al cargar,
  también caen las iniciales, nunca otra persona. Al reemplazarla se
  repiten las reglas de arriba (consentimiento, rostro intacto, sin
  EXIF/GPS, derivado ligero). **Tombstone corregido en el seed:**
  re-ejecutar `migrations/seed-demo.sql` ya **no** resucita la foto
  retirada: el seed solo completa la ruta demo donde falta foto y
  respeta el `doctorPhotoUrl: ''` explícito de «Quitar foto», así que
  retirar la foto por consentimiento no se deshace al re-sembrar la demo.
  Aun así, tras retirar el consentimiento hay que verificar en vivo que
  la página muestra iniciales y que no quedan copias públicas accesibles.
- **No se afirma foto publicada ni deploy.** Registrar aquí la foto
  recibida y estas reglas no significa que ya esté publicada en la
  página, subida a R2 o desplegada: eso se afirma solo cuando se verifique
  en vivo, y la demo sigue **sin pacientes reales** aunque la foto y el
  teléfono de contacto sean reales.

## Demo y disponibilidad de ejemplo

- La demo usa **pacientes, citas, bloqueos y horarios ficticios y
  etiquetados como demo/ejemplo**. Ningún dato de una paciente real debe
  copiarse a la demo, al seed (`migrations/seed-demo.sql`), a pruebas ni a
  capturas de pantalla.
- La **disponibilidad que muestra la demo es de ejemplo**: no refleja la
  agenda real de la doctora ni garantiza que un horario esté libre en su
  calendario real. No debe ofrecerse ni reservarse como disponibilidad real
  hasta conectar el espejo (abajo), completar la primera sincronización
  exitosa y cerrar los pendientes bloqueantes.
- No conectar el calendario real de la doctora a un entorno demo: la
  conexión real va solo en el entorno destinado a operación, tras la
  revisión previa. Así los intervalos ocupados reales no quedan mezclados
  con datos ficticios.
- **Demo con `noindex, nofollow` en código:** la demo lleva la directiva
  `noindex, nofollow` en el código para que los buscadores no la indexen
  ni sigan sus enlaces. Es una señal para buscadores, **no** un control
  de acceso ni una garantía de que nadie la encuentre: no sustituye
  autenticación, no oculta la URL a quien la tenga y no autoriza poner
  datos reales en la demo.
- **Guard demo fail-closed** (`worker/auth/demo-guard.ts`): las cuentas
  demo del seed (`@demo.panditomedical.ai`, con contraseñas conocidas y
  documentadas en el propio seed) solo pueden entrar y mantener sesión en
  un despliegue demo **explícito**: `DEMO_MODE='true'` o `APP_ENV='demo'`,
  y sin señal negativa explícita. Si faltan ambas variables, traen valores
  no estándar, o aparece `APP_ENV='production'` / `DEMO_MODE='false'`
  (la señal negativa gana ante contradicciones), el login demo se rechaza
  con el 401 genérico y cualquier sesión demo ya creada se **revoca**
  (fila borrada + auditoría), sin esperar a su expiración. `/api/health`
  usa la misma regla para su bandera `demo`. Las cuentas reales no se ven
  afectadas por este guard.
- **Antes de producción hay que rotar/desactivar la demo, no solo apagar
  una variable**: eliminar o desactivar las cuentas demo sembradas (o
  rotar sus contraseñas a valores no documentados si alguna se reutiliza),
  poner `APP_ENV='production'` y `DEMO_MODE='false'`, no aplicar
  `migrations/seed-demo.sql` tal cual sobre la base de producción y
  verificar que el login demo es rechazado y que no quedan sesiones demo
  vivas. El guard es una red de seguridad, no un sustituto de retirar
  credenciales conocidas.

## Calendario real de la doctora (espejo Google Calendar)

La doctora ya usa su Google Calendar y **ya tiene citas existentes** en él.
Esas citas deben bloquear la disponibilidad de la plataforma para no
reservar encima de ellas, sin importar su contenido:

- **Espejo no conectado; v1 solo `primary`.** Hoy el espejo **no está
  conectado** y la disponibilidad demo es de ejemplo. Si se conecta, v1
  usa solo el calendario `primary` de la cuenta conectada, sin selector:
  si la agenda real vive en un calendario secundario/compartido, ese
  ocupado no bloqueará y las copias caerán en `primary`. Antes de
  presentar la disponibilidad como real hay que verificar en vivo que la
  agenda real es el `primary` de la cuenta que conecte; conectar OAuth
  por sí solo no lo prueba.
- **Lectura solo `freeBusy`, solo intervalos.** La plataforma consulta
  `POST /calendar/v3/freeBusy`, que devuelve únicamente intervalos
  ocupado/libre (inicio y fin). **No se leen ni se guardan títulos,
  descripciones, nombres de pacientes o asistentes, lugares ni ningún
  detalle de los eventos existentes.** Lo único que se persiste en
  `external_busy_slots` es: tenant, doctora, `starts_at`, `ends_at`,
  `source='google_calendar'` y un `external_id` determinista derivado del
  intervalo. Las citas previas de la doctora **no** se importan como
  pacientes ni como citas de la plataforma; solo bloquean horarios.
- **Escritura mínima del espejo.** Las citas creadas en la plataforma se
  copian a Google (crear/actualizar/borrar al reagendar/cancelar, idempotente
  por `google_event_id` determinista) con solo servicio, horario y folio de
  cita: **sin nombre de la paciente y sin datos clínicos**. El código no
  lista ni lee eventos existentes de Google; solo opera sobre los eventos
  espejo que él mismo creó.
- **Scopes mínimos y su límite honesto:** `calendar.freebusy` (ocupado/libre
  sin detalles) + `calendar.events` (escribir el evento espejo). El scope de
  escritura es técnicamente más amplio que `freeBusy`; la mitigación actual
  es que el código nunca lo usa para leer eventos ajenos. Revisar antes de
  producción si el alcance puede reducirse y completar la verificación
  OAuth de Google que aplique; no se declara aprobada.
- **Consentimiento OAuth por la doctora misma, nunca su contraseña.** La
  conexión la autoriza **ella personalmente** en la pantalla oficial de
  Google (flujo OAuth con `state` firmado, `access_type=offline` y
  `prompt=consent`). **Nunca se le pide, se recibe, se teclea por ella ni se
  guarda su contraseña de Google**, y nadie debe iniciar sesión en su
  cuenta ni compartir credenciales para conectar el espejo. Si alguien le
  pide su contraseña para esto, es una señal de fraude: detener y escalar.
- **Tokens cifrados.** Los tokens OAuth (access/refresh) se guardan en D1
  (`google_calendar_connections.encrypted_tokens`, una fila por
  tenant+doctora) **cifrados con AES-GCM** (IV aleatorio, formato
  `v1.<iv>.<cipher>`) usando `TOKEN_ENCRYPTION_KEY`, secreto fuerte y
  aleatorio guardado fuera del repo y de D1 (`wrangler secret` en
  producción). Nunca en claro, nunca en logs, nunca en Git. Límite conocido:
  rotar `TOKEN_ENCRYPTION_KEY` vuelve ilegibles las conexiones existentes
  (la doctora tendría que reconectar); planear la rotación con eso en mente.
- **Revocación:** la doctora puede desconectar desde el panel (revoca el
  token en Google en modo best-effort, borra los tokens locales y los
  bloqueos `external_busy_slots` de Google) o revocar el acceso desde su
  propia cuenta de Google en cualquier momento.
- **Mantener 15 minutos:** el cron `*/15 * * * *` refresca los intervalos
  ocupados de cada doctora conectada (y procesa notificaciones). Se
  **mantiene ese intervalo de 15 min** del cron; no confundirlo con la
  rejilla anti-sobreposición atómica, que es de slots de 5 min, ni con los
  candidatos del chequeo, que van cada 40 min (16:40–20:00). Riesgo residual
  aceptado y a comunicar sin exagerar: un evento creado en Google hace menos
  de ~15 minutos puede no bloquear
  todavía, así que **no se promete anti-choque en tiempo real ni absoluto**
  contra cambios recientes en Google.
- **Fallo cerrado:** si `freeBusy` responde error, no incluye el calendario
  o devuelve un intervalo inválido, se conservan los bloqueos anteriores;
  un error de Google nunca se interpreta como "todo libre" ni abre horarios
  ocupados. Sin conexión o sin primera sincronización exitosa, la
  plataforma **no conoce** las citas existentes de la doctora y la
  disponibilidad mostrada sigue siendo solo de ejemplo (ver arriba).

## Minimización hacia DeepSeek

- **Estado actual: cuenta abierta, con saldo, sin clave cargada.**
  DeepSeek está apagado/en prueba: aunque la cuenta tiene saldo, sin
  clave API cargada no hay llamadas reales al proveedor ni atención a
  público real. Cargar la clave es un paso posterior, por flujo seguro
  y fuera del repo, y no cambia las
  reglas de minimización siguientes ni autoriza datos de pacientes reales
  hasta cerrar los pendientes bloqueantes.

- **IA apagada por defecto:** sin `ai-settings.enabled === true`
  explícito del tenant no se llama a DeepSeek aunque haya clave y
  producción limpia; se devuelve el fallback seguro (con 911). Y
  en demo explícito o con señales contradictorias tampoco hay
  llamada aunque la IA esté encendida (cero salidas, arriba).
- Nunca expedientes, diagnósticos, notas clínicas ni datos sensibles; el
  asistente no diagnostica ni recomienda tratamientos y deriva lo clínico
  y las emergencias fuera de la IA. La pre-clasificación del
  webhook (arriba) corre antes que la IA, y `runAssistant` la
  repite como defensa en profundidad; los mensajes previos de
  emergencia/clínicos se **filtran del historial** y no se
  reenvían al modelo en turnos administrativos posteriores.
- El texto de la persona y el historial se **redactan antes de
  salir** hacia DeepSeek (correos, teléfonos, CURP/RFC, números
  tipo tarjeta/CLABE, tokens/enlaces `/manage/`, secretos
  etiquetados y apellidos del nombre completo; solo nombre de
  pila) y se limpian de intentos de prompt-injection. Fecha,
  hora, precio y folio operativos se preservan porque no
  identifican a la paciente.
- Para reservar solo se pide el **nombre de pila** (sin apellidos); los
  resultados de tools que ve el modelo pasan por la misma
  redacción y **no** llevan nombre completo, correo ni teléfono
  de la paciente, PSID ni token/enlace de gestión: el enlace
  `/manage/` lo adjunta el backend de forma determinista al
  mensaje saliente, fuera del modelo. Única allowlist exacta en
  resultados de tools: el correo y el teléfono **públicos de
  contacto** del consultorio ya citados arriba (solo contacto
  humano; el correo nunca remitente ni `reply_to` y el teléfono
  nunca canal automatizado), si aparecen en el resultado.
- Disponibilidad, precios y horarios solo salen de tools contra D1; la IA
  no inventa horarios ni cupos.
- Límite honesto: la redacción automática no garantiza que un texto libre
  jamás contenga un dato sensible que la persona escriba por su cuenta.
  Por eso el asistente no debe pedir datos sensibles, y cualquier duda se
  escala a una persona. No se afirma riesgo cero.

## Medidas implementadas (diseño del MVP)

- **Contraseñas** con PBKDF2-HMAC-SHA256 (100 000 iteraciones, sal
  aleatoria de 16 bytes, formato `pbkdf2$iter$saltB64$hashB64`); nunca en
  claro. El login verifica contra un hash señuelo cuando la cuenta no
  existe o es demo bloqueada, para no filtrar qué correos existen.
  **Riesgo residual conocido:** 100 000 iteraciones está **por debajo de
  las 600 000 que recomienda OWASP** para PBKDF2-HMAC-SHA256. Se mantiene
  así en la demo por el presupuesto de CPU/latencia de Cloudflare Workers
  (cada login —incluido el hash señuelo anti-enumeración— paga ese costo),
  pero **no se afirma que cumpla la recomendación OWASP**. Antes de datos
  reales hay que medir CPU y latencia de login en el plan Workers real y
  subir a ≥600 000 iteraciones si cabe (el rehash al login ya regenera
  hashes con parámetros viejos; el hash señuelo debe subir a la par) o
  migrar a un KDF equivalente viable en Workers, sin bajar el costo por
  intento de forma que facilite fuerza bruta offline si D1 se filtra.
- **Sesión opaca en D1** (no es un token firmado): token aleatorio de
  32 bytes que solo vive en la cookie `HttpOnly` + `Secure` +
  `SameSite=Lax` (7 días, expiración absoluta); en la base solo se guarda
  su SHA-256 (`sessions.token_hash`), así que una filtración de la base no
  da sesiones reutilizables, y el logout revoca borrando la fila.
  `SESSION_SECRET` **no** firma la sesión: solo se usa para firmar el
  `state` del OAuth de Google (con `TOKEN_ENCRYPTION_KEY` como respaldo).
  Rutas admin exigen sesión y rol (`superadmin`, `clinic_admin`, `doctor`,
  `receptionist`).
  - **Revocación fail-closed al resolver la sesión** (`getSessionUser` en
    `worker/auth/session.ts`): la fila se **borra** —no solo se rechaza la
    petición— y la cookie vieja deja de servir aunque después se revierta
    la causa, si ocurre cualquiera de estos cambios tras el login:
    `mfa_enabled` trae un **valor inválido** (ni apagado ni encendido
    explícito; auditoría `auth.session_revoked_mfa`), la cuenta queda
    **desactivada o inválida**
    (`is_active` no activo, rol/correo/tenant corruptos; reactivarla no
    revive la cookie; auditoría `auth.session_revoked_invalid_user`), la
    sesión trae **`revoked_at`** (limpiar `revoked_at` no la revive), su
    `expires_at` ya venció o es inválido, o el **TTL fue manipulado**: una
    expiración más lejana que 7 días desde ahora (+5 min de tolerancia de
    reloj) se trata como fila manipulada o de una política vieja y se
    borra, en vez de extender la sesión. Igual revocación aplica a una
    sesión demo fuera de despliegue demo explícito (guard demo de arriba).
  - **SELECT de sesión sin secretos**: resolver la sesión usa columnas
    explícitas (`sessions.expires_at`/`revoked_at` y
    `users.id`/`tenant_id`/`email`/`role`/`is_active`/`mfa_enabled`);
    **`password_hash` y `mfa_secret` nunca se cargan** en esa consulta de
    cada petición (mínimo privilegio). El hash de contraseña solo se lee
    en el login, donde se necesita para verificar.
- **CSRF** (`requireSameOrigin`, montado en `/api/auth/*` y `/api/admin/*`
  antes de los routers): las mutaciones exigen `Origin` (o `Referer` como
  respaldo) con el **mismo esquema y el mismo host** que la **URL real de
  la petición** (`new URL(c.req.url)`), no contra el header `Host` suelto:
  un origen `http://` contra una petición `https://` del mismo host
  también se rechaza. Sin origen, con origen `null`/inválido, de otro
  esquema o de otro host → 403 `csrf_forbidden`, fail-closed. Es defensa
  en profundidad además de `SameSite=Lax`. La reserva pública y el webhook
  quedan fuera a propósito: aquella es cross-origin por diseño y este se
  valida por firma del proveedor, no por cookie.
- **MFA TOTP operativo y opcional por cuenta** (`worker/auth/mfa.ts`,
  `worker/auth/totp.ts`, rutas en `worker/routes/auth.ts`, UI en
  «Mi cuenta» y login paso 2): enrolamiento autenticado con contraseña,
  confirmación con código, desactivación con contraseña+código y
  challenge firmado de 5 min en el login. El secreto se guarda **cifrado**
  en `users.mfa_secret` (AES-GCM con `TOKEN_ENCRYPTION_KEY` fuerte; sin
  clave no se enrola nada en claro). Activar/desactivar rota la sesión
  actual y revoca todas las demás; código y challenge son de un solo uso
  (anti-replay) y los intentos van con rate limit. **No es obligatorio**
  para las cuentas actuales (`required:false` en el reporte de
  `/me`/`/sessions`/`GET /mfa`): quien no lo enrola entra como siempre.
  `MFA_ENROLLMENT_ENABLED='false'` apaga enrolamientos nuevos sin
  desactivar el MFA ya activado. Fail-closed: `mfa_enabled` inválido o
  activado sin secreto descifrable → 403 `mfa_not_available` tras validar
  la contraseña, nunca paso solo con contraseña. Residual: aún sin
  códigos de recuperación; perder el autenticador exige reseteo por
  administración, y no imponer MFA por rol/tenant sin decidir esa política.
- **Aislamiento multitenant** (`tenantScope` en
  `worker/auth/middleware.ts`, compartido por admin y Google):
  `tenant_id` en las tablas tenant-scoped y consultas siempre filtradas
  por el tenant efectivo del usuario.
  - **Superadmin** puede operar otro tenant con `?tenantId=`, validado
    contra la tabla `tenants`: si el id (con formato válido) **no existe**
    → **404 `tenant_not_found`**, en lecturas y mutaciones —nunca un
    200 vacío como si el consultorio existiera sin datos ni filas
    huérfanas al mutar—. Sin `?tenantId=`, las rutas que necesitan tenant
    responden 400 `tenant_required`.
  - **Usuario normal**: su tenant efectivo es siempre el suyo. Pedir
    `?tenantId=` de otro tenant → **403 `tenant_forbidden`**, y lo mismo
    si el id pedido **no existe**: no se valida existencia para él, así
    que la respuesta no filtra qué tenants hay (ajeno y fantasma se ven
    igual). Un `?tenantId=` malformado también es 403 y nunca llega a
    los handlers.
  - **Ids cruzados nulificados en la salida**: si una fila contaminada
    apunta con una FK a otro tenant (la DB aún no lo impide, ver hueco
    de FK compuestas en `docs/DATABASE.md`), la API no expone ese id
    ajeno ni resuelve su nombre: los `LEFT JOIN` exigen mismo tenant y
    el id sale `null` (`CASE WHEN … IS NOT NULL`) en **citas**
    (`clinic_id`/`doctor_id`/`service_id`/`patient_id`),
    **conversaciones** (`patient_id`, en lista y al abrir el hilo) y
    **pagos** (`patient_id`/`appointment_id`, sin nombre ni folio
    ajenos); mismo patrón en waitlist. La nulificación es solo en la
    respuesta: no repara ni borra la FK cruzada en la DB.
  - **Probado conductual**, no solo estático:
    `tests/qa-tenant-audit.test.ts` ejecuta el Worker real sobre SQLite
    (migraciones del repo, dos consultorios ficticios con marcadores) y
    verifica lecturas/mutaciones aisladas, el 404/403 de arriba, los ids
    cruzados en `null` y que ninguna respuesta filtre secretos. Eso no
    sustituye la revisión de seguridad independiente ni cierra el hueco
    de FK compuestas por tenant de la DB (migración `0003` pendiente):
    el aislamiento hoy es «validado en la app», nunca «garantizado por
    la DB», y tampoco declara cumplimiento normativo alguno.
- **Anti-sobreposición atómica**: rejilla de slots de 5 min en
  `appointment_slots` con `UNIQUE(doctor_id, slot_start)` (los candidatos
  del chequeo van cada 40 min, 16:40–20:00); la disponibilidad se valida
  en servidor, nunca solo en el front, e incluye los bloqueos
  `external_busy_slots` del
  espejo Google ya sincronizados.
- **Enlaces de gestión** de cita con token aleatorio de 32 bytes
  (`manageToken`): en la base solo vive su **hash SHA-256**
  (`appointments.manage_token_hash`), nunca el token en claro — tampoco en
  el payload de los trabajos de notificación — y el enlace vence 7 días
  después del fin de la cita. Quien tiene el enlace puede
  ver/cancelar/reagendar esa cita; no expone datos de otras pacientes.
  Consecuencia honesta: como el procesador de recordatorios solo conoce el
  hash, los avisos por cron llevan la URL genérica + folio, no el enlace
  personal, que solo se entrega en memoria al reservar.
- **Turnstile** en la reserva pública y lista de espera **solo si hay
  `TURNSTILE_SECRET_KEY`**: sin secret se omite deliberadamente
  (no es fail-closed y no hay salida); **con secret, el
  `siteverify` contra Cloudflare sí sale incluso en demo
  explícito o con señales contradictorias** —es la única
  excepción a cero salidas, manda secret + token (y `remoteip`
  si hay IP), con timeout de 5 s, y si la verificación falla o
  vence se rechaza con 403, nunca se deja pasar sin verificar—.
  Y **rate limiting** en D1 (clave hasheada con
  SHA-256, sin correos/IP en claro; respaldo en memoria si D1 falla):
  login (10 intentos / 15 min por IP+correo), escrituras públicas
  —reserva, gestión, lista de espera— (30 / hora por IP) y conexión/sync
  de Google. El webhook de Messenger **no** tiene rate limit propio hoy;
  se apoya en la firma y la idempotencia por id de mensaje (pendiente
  afinarlo, ver lista de abajo).
- **Messenger**: webhook verificado con token (`hub.challenge`) y firma
  `X-Hub-Signature-256` (HMAC-SHA256 con `META_APP_SECRET`, comparación en
  tiempo constante), **fail-closed**: sin secreto se rechaza (503), con la
  única excepción de demo explícita (`DEMO_MODE='true'`, sin señal
  negativa; `APP_ENV='demo'` a secas no habilita) y **sin ningún
  secreto configurado** (ni token de página, DeepSeek, verify
  token, Resend, piezas OAuth de Google, sesión/cifrado ni secret
  de Turnstile). Antes de la IA corre la pre-clasificación
  emergencia/clínico (911, no urgencias; ver arriba), también con
  la IA apagada. El envío real exige token de página, **no estar
  en demo ni con señales contradictorias** y **ventana de 24 h
  probada** desde el último mensaje entrante
  (`messaging_type: RESPONSE`); fuera de ventana o sin registro
  de mensaje entrante no se envía (`skipped_window`) y **nunca se
  inventan tags** para saltarla. En demo/contradicción tampoco se
  envía de verdad aunque exista token: queda `test_logged`, sin
  fingir. El destinatario debe ser un PSID válido: un teléfono
  (solo contacto) o un correo jamás es destinatario.
  **Redacción Messenger:** los errores de Graph/red se redactan
  antes de acabar en `detail`, logs o DB (token de página, PSID,
  texto completo y sus fragmentos de 3+ caracteres —nombres
  incluidos, con o sin acento—, `Bearer`/`token=`, correos y
  números de 7+ dígitos); los logs del adaptador de prueba solo
  dicen el motivo genérico, sin PSID ni texto. La redacción no
  borra el mensaje entrante guardado para operar la conversación
  (retención abajo); de un adjunto solo se guarda su presencia,
  nunca su URL, y nunca se analiza ni va a la IA.
- **Resend apagado/en prueba, con remitente de dominio propio y
  fail-closed**: hoy la cuenta está abierta pero **sin clave API cargada
  y sin dominio verificado**, así que permanece apagado/en prueba (sin
  correo real a pacientes, ver arriba) y, cuando se active, sin
  `RESEND_API_KEY`,
  o sin `RESEND_FROM_EMAIL` válido de **dominio propio**, no se envía nada
  (queda registrado, sin fingir). El único `from` posible es
  `RESEND_FROM_EMAIL`: se rechazan el remitente de prueba
  `onboarding@resend.dev` (y subdominios de `resend.dev`) y buzones
  públicos no verificables (Gmail, Hotmail, etc.). El **correo de
  contacto del consultorio nunca es remitente ni `reply_to`**. En demo
  explícito **o con señales contradictorias** tampoco hay envío
  real aunque haya clave y remitente válidos (cero salidas,
  arriba). Límite honesto: el código valida formato y
  tipo de dominio, pero **no comprueba contra Resend que el dominio esté
  realmente verificado** (SPF/DKIM/DMARC); esa verificación en el panel de
  Resend es un pendiente bloqueante antes de producción. El `reply_to`
  está **retirado/no usado**: el cuerpo a Resend nunca lo lleva y
  un caller que pase `replyTo` con valor (de buzón público o de
  dominio propio) se **rechaza fail-closed sin red y sin ecoar el
  valor**; no se configura ni se envía hasta que haya
  **autorización explícita** para reactivarlo, y esa reactivación exige
  además auditar su valor final (un buzón autorizado y revisado, nunca
  el correo de contacto del consultorio, ni un correo personal ni de una
  paciente). Hoy no se afirma ningún `reply_to` activo ni correo real
  enviado.
- **Automations y despacho:** admin, reserva pública, manage público
  (cancelar/reagendar) y DeepSeek leen el snapshot de
  `settings.automations` del tenant justo antes de mutar, filtran los
  jobs **pre-batch** por regla/canal (canal fuera de
  `email|messenger|both` = ningún canal, fail-closed) y despachan de
  inmediato los vencidos de esa cita tras el commit; el cron `*/15`
  queda como red y **no re-lee automations** al procesar. Residuales:
  un cambio del panel aplica desde la siguiente operación, no a jobs ya
  planeados; si la lectura de settings falla o el JSON es ilegible se
  usan defaults encendidos, así que un apagado solo manda cuando la
  lectura devuelve la regla guardada; y una pre-lectura manage fallida
  puede dejar el aviso al cron (≤15 min). En demo explícito o con
  señales contradictorias el despacho hereda cero salidas
  (Messenger/Resend/DeepSeek/Google quedan `test_logged`; la
  única excepción del sistema, Turnstile `siteverify` con
  secret, no es un aviso y no lleva datos de la cita).
- **Service worker v6:** `VERSION='v6'` en `public/sw.js`; nunca cachea
  `/api/*`, HTML de `/admin*`, `/manage/<token>`, subrecursos con query,
  peticiones no-GET/`Authorization`/cross-origin ni respuestas con
  `Set-Cookie`. Solo cáscara pública sin datos, `/offline.html`,
  manifest/iconos, assets `/assets/*` con hash y, en runtime, la
  variante de foto pedida (sin precachear ninguna). Al retirar la foto
  por consentimiento hay que verificar también que no quede copia en
  caché del navegador; el SW no sustituye autenticación.
- **Logs y health**: los adaptadores (Messenger, Resend, DeepSeek, Google)
  no escriben PII ni secretos en Workers Logs —ni PSID, correo, texto del
  mensaje ni tokens— y redactan secretos/PII de los detalles de error que
  acaban en log o base; el cron solo loguea conteos agregados, y el
  manejador global de errores loguea solo el **nombre** del error, nunca su
  mensaje/stack. `GET /api/health` solo devuelve `ok`, nombre del servicio,
  `env` (solo valores conocidos; otro valor sale como `unknown`), la bandera
  `demo` del guard y booleanos de presencia de bindings: **sin secretos,
  sin ids y sin ping a D1** (no promete readiness de la base). Límite
  honesto: varios `catch` genéricos de rutas e integraciones todavía
  loguean el objeto de error crudo (`console.error(..., err)`), cuyo
  mensaje podría traer datos de la petición; por eso **no se garantiza que
  ningún log contenga PII/secretos** hasta sanitizar esos catches a
  nombre/código de error y revisar los Workers Logs (pendiente bloqueante).
  Toda la API responde además `Cache-Control: no-store` y `nosniff`.
- **Secretos fuera del repo**: `npx wrangler secret put` en producción,
  `.dev.vars` local ignorado por Git; escaneo QA de patrones de credenciales
  en `tests/qa-secrets.test.ts`.
- **Auditoría**: bitácora de acciones administrativas y de notificaciones
  enviadas/fallidas (sin fingir envíos). La **auditoría de autenticación
  no guarda el correo en claro**: los eventos de login/sesión/revocación
  se registran sin email legible, para que la bitácora no se vuelva una
  lista de correos de cuentas. La **sanitización de la auditoría admin**
  (que ningún detalle de acción administrativa guarde PII ni secretos en
  claro) está **en cierre**: hasta verificarla de punta a punta no se
  afirma que toda la bitácora admin esté sanitizada, y sigue en los
  pendientes bloqueantes de abajo.
- **Dinero en centavos enteros**; sin guardar datos de tarjetas.
- **Tokens OAuth de Google** cifrados con AES-GCM y `TOKEN_ENCRYPTION_KEY`,
  scopes mínimos (`calendar.freebusy` + `calendar.events`), revocables desde
  el panel y desde la cuenta de la doctora (detalle en la sección del
  calendario real).

## Borrador de responsable, encargados, consentimientos, ARCO y retención

> **BORRADOR INTERNO — PENDIENTE ABOGADO.** Esta sección es material de
> trabajo para revisión profesional. **No es un aviso de privacidad
> válido, no declara cumplimiento legal ni normativo alguno** (ni de la
> LFPDPPP ni de normas de salud), no debe publicarse tal cual ni usarse
> para captar pacientes reales. Todo marcador
> `[PENDIENTE ABOGADO: …]` es una decisión legal abierta, no un dato
> confirmado. En particular **no consta** en este documento la identidad
> legal del responsable, su RFC, su domicilio fiscal/legal ni la cédula
> profesional de la doctora: no se inventan y quedan como huecos a llenar
> con documentos fuente. Hoy el sistema sigue en **demo sin pacientes
> reales** y las integraciones citadas están desconectadas/en prueba
> (ver «Estado real sincronizado»).

### 1. Responsable y encargado: modelo propuesto a validar

La plataforma es multiconsultorio (SaaS): cada consultorio (tenant) y el
operador de la plataforma pueden tener roles distintos **según el
tratamiento**, y esa asignación la debe cerrar el abogado antes de datos
reales. Modelo de trabajo propuesto, **no** determinación legal:

| Tratamiento | Quién decide la finalidad (propuesta) | Rol propuesto a validar |
|---|---|---|
| Reserva, confirmación, reagenda, cancelación y recordatorios de citas de un consultorio | El consultorio/tenant | Consultorio = responsable; operador de la plataforma = encargado |
| Atención por Messenger de ese consultorio (con o sin IA) | El consultorio/tenant | Consultorio = responsable; operador = encargado; Meta y DeepSeek según §2 |
| Espejo Google Calendar de la doctora | La doctora/consultorio que conecta su cuenta | Consultorio = responsable; operador = encargado; Google según §2 |
| Cuentas admin, roles, sesiones, auditoría y seguridad de la plataforma | El operador de la plataforma | Operador = responsable de esos datos de cuenta/seguridad `[PENDIENTE ABOGADO: confirmar alcance]` |
| Suscripción/pago del SaaS por el consultorio (sin datos de tarjeta en la plataforma) | El operador de la plataforma | Operador = responsable `[PENDIENTE ABOGADO: confirmar; definir obligaciones fiscales con contador]` |
| Foto y datos públicos de la doctora en la página del consultorio | La doctora/consultorio, con su consentimiento registrado | `[PENDIENTE ABOGADO: rol y alcance exacto del consentimiento de imagen]` |

Huecos de identidad que **no** se rellenan por inferencia:

- Responsable por tenant: `[PENDIENTE ABOGADO: nombre o razón social
  exacta de cada consultorio]`. El nombre comercial visible del primer
  consultorio no equivale automáticamente a su identidad legal.
- Domicilio del responsable: `[PENDIENTE ABOGADO: domicilio para el aviso
  de privacidad]`. La dirección pública del consultorio citada arriba no
  se asume como domicilio legal/fiscal sin validación.
- RFC: `[PENDIENTE: no consta; no inventar]`. Cédula profesional:
  `[PENDIENTE: no consta; no inventar ni publicar hasta tener el dato
  fuente]`.
- Operador de la plataforma: `[PENDIENTE ABOGADO: identidad legal, RFC y
  domicilio del operador del SaaS]`.
- Canal ARCO: `[PENDIENTE ABOGADO: correo y/o domicilio y horario de
  recepción]`. El correo de contacto visible del consultorio citado
  arriba **no** queda designado automáticamente como canal ARCO, y en
  ningún caso es remitente ni `reply_to` de Resend.
- Encargado de privacidad / persona que atiende ARCO por tenant y en la
  plataforma: `[PENDIENTE: nombre o cargo, sin publicar datos personales
  de más]`.

Consecuencias operativas del modelo, a reflejar en contratos
`[PENDIENTE ABOGADO: contrato de encargado con cada consultorio]`:
instrucciones documentadas del responsable, confidencialidad, medidas de
seguridad, subencargados autorizados (§2), ayuda con derechos ARCO,
notificación de incidentes, devolución/borrado al terminar el servicio y
prohibición de usar datos de pacientes para fines propios del operador
(incluido entrenar modelos o marketing) salvo instrucción y base legal
válidas. El acceso `superadmin` entre tenants debe quedar limitado,
auditado y justificado en ese contrato; el aislamiento probado en la app
no sustituye esa regla contractual.

### 2. Encargados, subencargados y transferencias por proveedor

Llamar «encargado» a un proveedor en este borrador **no** lo convierte en
tal: falta revisar sus términos/DPA vigentes a la fecha de activación,
firmar o aceptar lo que aplique y determinar si hay transferencia (en
especial internacional) y con qué fundamento
`[PENDIENTE ABOGADO: por proveedor]`. No se afirma que exista contrato,
DPA, región de datos ni plazo de retención de ningún proveedor. Estado
hoy: **ninguna integración atiende pacientes reales** (sin claves/tokens
cargados, cero salidas en demo salvo Turnstile `siteverify` con secret,
ver arriba).

| Proveedor | Función en la plataforma | Datos que podrían llegarle (mínimo) | Datos que nunca deben llegarle | Estado hoy |
|---|---|---|---|---|
| **Cloudflare** (Workers, D1, R2, Turnstile, logs) | Hospedaje, base de datos, almacenamiento, anti-bot y logs | Todo lo que la plataforma guarda: contacto y citas, conversaciones, hashes de sesión/contraseña, tokens OAuth cifrados, foto si pasa a R2; a Turnstile solo secret + token (+ `remoteip` si hay IP) | Contraseñas en claro, expedientes/diagnósticos (no existen en la plataforma), secretos fuera de su almacén de secretos | Infraestructura de la demo; sin producción con pacientes reales |
| **Resend** | Correo transaccional (confirmación/recordatorio) si se activa | Correo destinatario y el contenido mínimo de la plantilla vigente `[PENDIENTE: auditar plantilla final campo por campo]`: servicio, horario, folio y enlace de gestión si la plantilla lo lleva | Expediente/diagnóstico, datos de tarjeta, correo de contacto del consultorio como `from`/`reply_to` (retirado/no usado) | Cuenta abierta, **sin clave ni dominio verificado**, apagado/en prueba |
| **Meta** (Messenger/Graph) | Canal de mensajes con la página del consultorio | PSID, texto entrante/saliente, marcas de tiempo y presencia de adjunto (nunca su URL); en errores, detalle redactado | Teléfono/correo como destinatario (jamás es PSID), expediente/diagnóstico, adjuntos analizados o enviados a la IA | Sin token de página; solo `page_id` público guardado; falta App Review para público general |
| **DeepSeek** | Asistente de IA por Messenger si se activa | Texto redactado de la persona e historial filtrado, nombre de pila, contexto operativo (servicio, horario, precio, folio) | Apellidos, correo, teléfono, PSID, token/enlace `/manage/`, expedientes, diagnósticos, datos sensibles, mensajes previos de emergencia/clínicos | Cuenta con saldo, **sin clave cargada, IA apagada** |
| **Google** (Calendar, espejo opcional) | Bloquear horarios ocupados y copiar citas creadas en la plataforma | `freeBusy`: solo intervalos ocupado/libre; evento espejo: servicio, horario y folio; tokens OAuth cifrados en D1 | Nombre de la paciente, datos clínicos, títulos/descripciones/asistentes de eventos existentes (no se leen ni guardan) | **No conectado**; v1 solo calendario `primary`; falta verificación OAuth que aplique |

Pendientes por proveedor, todos bloqueantes antes de activarlo con
pacientes reales:

- **Cloudflare:** `[PENDIENTE ABOGADO: DPA/términos aplicables, rol,
  países/regiones de procesamiento y almacenamiento (Workers/D1/R2/logs),
  subprocesadores, retención de logs y respaldos, borrado al terminar]`.
  Operativo: mínimo privilegio y 2FA en la cuenta, secretos por entorno,
  respaldos de D1 probados con restauración ensayada.
- **Resend:** `[PENDIENTE ABOGADO: DPA, rol, país de procesamiento,
  retención de correos/logs y mecanismo de supresión/borrado]`. Operativo:
  clave por flujo seguro, dominio propio verificado (SPF/DKIM/DMARC),
  `reply_to` retirado hasta autorización explícita y auditoría de su
  valor final; pruebas solo a destinatarios autorizados con datos
  ficticios.
- **Meta:** `[PENDIENTE ABOGADO: si Meta actúa como encargado, responsable
  independiente de los datos de su plataforma, o ambos según el dato;
  qué se declara en el aviso y qué no controla el consultorio]`.
  Operativo: App Review, ventana de 24 h sin tags inventados, firma
  fail-closed y escalamiento a persona; no prometer borrado en Meta más
  allá de lo que Meta permita.
- **DeepSeek:** `[PENDIENTE ABOGADO: país de procesamiento y transferencia
  internacional, DPA, retención de prompts/respuestas, si los datos se
  usan o no para entrenamiento según términos vigentes —no se afirma
  ninguna de las dos cosas—, y si se requiere consentimiento expreso o
  aviso específico por tratarse de citas de una especialidad de salud]`.
  Operativo: la redacción previa reduce pero no elimina el riesgo de que
  una persona escriba un dato sensible en texto libre; por eso el
  asistente no debe pedirlo y lo clínico/emergencia se deriva fuera de la
  IA (911, este chat no es urgencias). Sin cerrar esto, la IA no se
  enciende con público real aunque haya clave y saldo.
- **Google:** `[PENDIENTE ABOGADO: rol y términos aplicables a la cuenta
  que conecte la doctora —personal o institucional—, transferencia y
  retención]`. Operativo: consentimiento OAuth de la doctora misma
  (nunca su contraseña), scopes mínimos, tokens cifrados, revocación
  desde el panel o desde su cuenta, refresco cada 15 min sin prometer
  anti-choque en tiempo real.

Inventario completo de terceros `[PENDIENTE: cerrar lista antes de
producción]`: este borrador cubre los cinco proveedores pedidos; si se
suma cualquier otro (pagos, analítica, monitoreo, mensajería, mapas),
entra a esta tabla y al aviso **antes** de activarse, no después. Sin
analítica ni píxeles de marketing sobre datos de pacientes salvo decisión
expresa y revisión legal previa.

### 3. Datos, finalidades y dato sensible (borrador)

Datos mínimos y finalidad necesaria propuesta; la base legal de cada
finalidad la confirma el abogado:

| Dato | Fuente | Finalidad necesaria propuesta |
|---|---|---|
| Nombre (en Messenger, solo nombre de pila para reservar) | Reserva web / Messenger | Identificar la cita y atender a la persona |
| Teléfono y/o correo | Reserva web | Confirmación, recordatorios y gestión de la cita por el canal elegido |
| Servicio, fecha, hora, folio, estado de la cita | Reserva / panel | Agendar, bloquear horario, reagendar/cancelar, seguimiento operativo |
| PSID y contenido de la conversación | Messenger | Atender la conversación, agendar por ese canal, escalar a persona |
| Intervalos ocupado/libre y evento espejo | Google `freeBusy` / plataforma | No reservar encima de la agenda existente de la doctora |
| IP, marcas de tiempo, logs de seguridad/auditoría | Plataforma / Cloudflare | Seguridad, anti-abuso, rate limiting, investigación de incidentes |
| Cuentas admin (correo, rol, hash de contraseña) | Operador/consultorio | Acceso al panel con mínimo privilegio |
| Foto y datos públicos de la doctora | La doctora | Página pública del consultorio, solo con consentimiento registrado |

- **Finalidades primarias propuestas:** agendar, confirmar, recordar,
  reagendar y cancelar citas; atender por Messenger; operar y asegurar la
  plataforma; cumplir obligaciones que apliquen
  `[PENDIENTE ABOGADO: enumeración exacta y base de cada una]`.
- **Finalidades secundarias:** ninguna habilitada en este borrador.
  Marketing, promociones, encuestas o reutilizar datos para otros
  consultorios **no** se hacen sin consentimiento separado, específico y
  revocable, y sin condicionar la cita a aceptarlo
  `[PENDIENTE ABOGADO: redacción y mecanismo]`.
- **Dato sensible:** la plataforma no guarda expedientes, notas ni
  diagnósticos, pero la sola cita con una especialidad (p. ej.
  ginecología) puede revelar información de salud. Por precaución
  operativa se trata como dato especialmente protegido (minimización,
  acceso por rol, nada de eso a DeepSeek más allá del contexto operativo
  redactado). `[PENDIENTE ABOGADO: determinación legal de sensibilidad y
  si exige consentimiento expreso y por escrito o su equivalente]`.
- **Menores y representación:** `[PENDIENTE ABOGADO: quién puede reservar
  por una menor o por otra persona, qué se pide y qué no, y cómo se
  acredita sin recabar documentos de más]`. Mientras tanto, no pedir
  identificaciones ni documentos por Messenger.
- **Exactitud:** la persona puede corregir sus datos por el canal ARCO o
  con el consultorio; el personal no debe «completar» datos de pacientes
  desde redes sociales ni fuentes externas.

### 4. Consentimientos (borrador, por canal)

Reglas propuestas para todos: lenguaje claro en español, sin casillas
pre-marcadas, sin agrupar finalidades distintas en un solo «acepto», con
enlace al aviso vigente y opción real de no aceptar lo opcional sin perder
la cita por un canal humano. La evidencia a guardar por consentimiento
`[PENDIENTE: implementar/verificar antes de datos reales]`: quién
(identificador interno, no datos de más), cuándo, canal, texto/versión del
aviso aceptada y alcance; hoy la reserva exige `consent: true`, pero no
se afirma que ya exista ese registro completo de evidencia.

| Consentimiento | Momento y forma propuestos | Si no acepta / revoca |
|---|---|---|
| Aviso de privacidad y tratamiento para agendar | Reserva web: casilla expresa no pre-marcada + enlace al aviso; Messenger: aviso corto con enlace antes de pedir datos para reservar `[PENDIENTE ABOGADO: texto exacto y si basta el inicio de la conversación para algo]` | No se reserva por ese canal; se ofrece contacto humano por el teléfono público autorizado |
| Recordatorios por correo y/o Messenger | Elección de canal al reservar; confirmación de la cita distinguida de recordatorios opcionales `[PENDIENTE ABOGADO: cuáles son necesarios y cuáles opcionales]` | Se apagan los opcionales; la cita sigue vigente y gestionable por enlace/panel |
| Atención con asistente de IA (DeepSeek) | Transparencia desde el primer mensaje: es un asistente automatizado, qué datos se procesan, opción de pasar a una persona `[PENDIENTE ABOGADO: si requiere consentimiento separado/expreso y su texto]` | Escala a persona (`ai_paused`) y la IA no retoma esa conversación como si nada |
| Espejo Google Calendar | OAuth autorizado personalmente por la doctora en la pantalla oficial de Google; nunca su contraseña | Sin espejo: la plataforma funciona, pero la disponibilidad no se presenta como agenda real |
| Foto de la doctora | Consentimiento registrado (quién, cuándo, alcance: página pública de su consultorio) antes de publicar | «Quitar foto»/tombstone, iniciales, verificar que no queden copias públicas ni en caché |
| Marketing (si algún día existe) | Consentimiento separado, específico, no pre-marcado, nunca condición para agendar | Sin marketing; baja inmediata y sin represalias en el servicio |

- **Revocación:** mismo canal o uno igual de fácil que el de otorgamiento;
  surte efectos hacia adelante y detiene el tratamiento revocable
  `[PENDIENTE ABOGADO: efectos, excepciones y plazos]`. Revocar
  recordatorios o IA no cancela la cita por sí solo; cancelar la cita es
  una acción distinta y se confirma aparte.
- **Textos cortos de canal** (Messenger, reserva, correo):
  `[PENDIENTE ABOGADO: redactar y versionar; ningún microcopy de este
  borrador está aprobado para publicar]`.
- **Cookies/almacenamiento local y Turnstile:** `[PENDIENTE ABOGADO: qué
  se declara; la sesión admin usa cookie `HttpOnly`/`Secure`/`SameSite`
  y el service worker no cachea datos de pacientes, ver medidas arriba]`.

### 5. Derechos ARCO, revocación y limitación (procedimiento borrador)

Estado honesto: **el procedimiento ARCO aún no está operativo** y la
baja/borrado de una paciente debe implementarse y probarse de punta a
punta antes de datos reales (bloqueante abajo). La exportación CSV de
pacientes es operación interna y **no** equivale por sí sola a atender un
acceso ARCO.

Canales y plazos: `[PENDIENTE ABOGADO: canal oficial, requisitos de la
solicitud, plazos legales de respuesta y de hacer efectivo el derecho,
prórrogas y cómo se comunica la negativa o procedencia parcial]`. Como
meta operativa interna propuesta (no plazo legal): acuse con folio en
≤2 días hábiles y escalamiento interno si no hay respuesta sustantiva en
≤10 días hábiles `[PENDIENTE: validar contra el plazo legal que fije el
abogado; si el legal es menor, manda el legal]`.

Flujo interno propuesto:

1. **Recepción y registro:** folio, fecha/hora, canal, tenant/consultorio
   y derecho ejercido, sin pedir datos sensibles ni documentos por
   Messenger. Si llega por un canal no oficial, se orienta al oficial sin
   ignorar la solicitud `[PENDIENTE ABOGADO: regla exacta]`.
2. **Verificación de identidad proporcional:** confirmar que quien pide es
   la titular o su representante con el mínimo dato necesario
   `[PENDIENTE ABOGADO: método; no pedir INE ni documentos de salud por
   chat]`. Si no se puede verificar, se explica qué falta sin revelar
   datos de la cita a terceros.
3. **Búsqueda por tenant:** citas, contacto, conversaciones,
   notificaciones, enlace de gestión, evento espejo en Google y registros
   en encargados (§2), solo del consultorio correspondiente; nunca mezclar
   tenants ni revelar datos de otra paciente.
4. **Ejecución según el derecho** (abajo), propagación a encargados en lo
   que cada uno permita y registro de qué se hizo, cuándo y por quién, sin
   guardar PII de más en la bitácora.
5. **Respuesta:** clara, en español, por el canal acordado, indicando qué
   se entregó/corrigió/borró/limitó y qué se conserva y por qué
   `[PENDIENTE ABOGADO: supuestos de conservación y redacción]`.
6. **Queja/escalamiento:** `[PENDIENTE ABOGADO: autoridad, vía y texto que
   debe ir en el aviso; no se redacta aquí por inferencia]`.

Por derecho:

- **Acceso:** entregar los datos de la titular que trata el consultorio
  (contacto, citas, conversaciones propias) en formato legible, con
  explicación de finalidades y encargados. Excluir datos de terceros,
  secretos, hashes, tokens y notas internas de seguridad
  `[PENDIENTE ABOGADO: alcance y formato]`.
- **Rectificación:** corregir nombre, teléfono, correo y datos de cita
  inexactos; propagar la corrección a recordatorios futuros y al evento
  espejo si aplica; dejar constancia sin conservar el dato erróneo más de
  lo necesario.
- **Cancelación:** tras el bloqueo/espera que fije el abogado, borrar o
  anonimizar contacto, citas y conversaciones en D1, invalidar el enlace
  de gestión, borrar el evento espejo y pedir supresión a encargados en
  lo aplicable. Excepciones posibles (obligación legal/fiscal, auditoría,
  defensa de reclamaciones, respaldos hasta su ciclo de rotación):
  `[PENDIENTE ABOGADO: enumerar; ninguna se asume]`. El expediente clínico
  que el consultorio lleve fuera de la plataforma no lo borra la
  plataforma y se rige por sus propias reglas
  `[PENDIENTE ABOGADO: cómo se explica esto sin confundir a la titular]`.
- **Oposición:** detener el tratamiento opuesto (p. ej. recordatorios
  opcionales, IA, cualquier finalidad secundaria) sin afectar la cita
  salvo que el tratamiento sea indispensable para prestarla, lo cual se
  explica `[PENDIENTE ABOGADO: supuestos]`.
- **Revocación del consentimiento y limitación de uso/divulgación:**
  registrar, aplicar hacia adelante, apagar canales/IA según el alcance y
  confirmar a la titular; listas de exclusión mínimas para no volver a
  contactar, guardando solo el identificador necesario para respetar la
  baja `[PENDIENTE ABOGADO: fundamento y retención de esa lista]`.

### 6. Retención y borrado (propuesta para decidir)

Plazos de la tabla = **propuesta de discusión**, no obligación ni
cumplimiento: los cierra el abogado con el consultorio (y contador para
lo fiscal) antes de datos reales. Regla general propuesta: conservar solo
lo necesario para operar el consultorio y cumplir obligaciones que
apliquen; al vencer, borrar o anonimizar de forma verificable, incluidos
encargados y respaldos en su ciclo.

| Categoría | Plazo propuesto a validar | Disparador / método |
|---|---|---|
| Contacto y citas de paciente | Revisar a los 24 meses de la última cita `[PENDIENTE ABOGADO: plazo final y excepciones]` | Borrado/anonimización en D1; agregados estadísticos sin identificar |
| Conversaciones Messenger | 12 meses, salvo seguimiento de cita vigente | Borrado del hilo en plataforma; en Meta, lo que Meta permita |
| Notificaciones y su bitácora | 12 meses | Borrado; conservar solo conteos agregados |
| Hash de enlace de gestión `/manage/` | Vence 7 días tras el fin de la cita; purgar el hash al vencer el plazo de la cita | Invalidar enlace al cancelar/borrar |
| Intervalos `external_busy_slots` | Se reemplazan en cada sincronización; se borran al desconectar Google | Ya descrito arriba; sin títulos ni nombres |
| Tokens OAuth de Google | Hasta desconexión/revocación | Revocar en Google (best-effort) + borrar tokens cifrados locales |
| Sesiones admin | 7 días absolutos (actual) | Expiración/revocación borrando la fila |
| Auditoría y logs de seguridad | 12 meses `[PENDIENTE: ajustar a riesgo/obligación]` | Borrado; sin PII ni secretos en claro (pendiente sanitizar `catch` crudos) |
| Cuentas admin | Mientras la persona trabaje con el consultorio | Desactivar al salir; borrar tras `[PENDIENTE: plazo]` |
| Suscripción/facturación SaaS | `[PENDIENTE ABOGADO/CONTADOR: plazo fiscal aplicable]` | Sin datos de tarjeta en la plataforma |
| Solicitudes ARCO y evidencia de consentimiento | `[PENDIENTE ABOGADO: plazo para acreditar cumplimiento]` | Expediente mínimo, acceso restringido |
| Foto de la doctora | Hasta revocación o fin del servicio | Retirar de página/R2/cachés y verificar iniciales |
| Respaldos de D1 | Ciclo corto definido `[PENDIENTE: días y rotación]` | El borrado llega al respaldo al rotar; restauración solo para recuperación, re-aplicando borrados `[PENDIENTE: procedimiento]` |
| Datos demo | Solo ficticios y etiquetados | Nunca mezclar pacientes reales; retirar cuentas demo antes de producción |

- **Legal hold / incidente:** si hay reclamación, investigación o
  incidente, se suspende el borrado de lo relacionado solo con orden
  documentada `[PENDIENTE ABOGADO: quién ordena, alcance y aviso]`.
- **Borrado verificable:** cada corrida de retención/borrado deja conteos
  agregados (sin PII) y se prueba en entorno de prueba con datos
  ficticios antes de correr sobre datos reales; la propagación a
  Cloudflare/Resend/Meta/DeepSeek/Google se limita a lo que cada
  proveedor permita y eso se declara sin prometer borrado absoluto en
  terceros.
- **Incidentes/brechas:** `[PENDIENTE ABOGADO: definición, a quién se
  avisa, en qué plazo y con qué contenido, según la normativa vigente]`.
  Operativo ya previsto: plan de incidentes, mínimo privilegio, 2FA en
  Cloudflare/GitHub/Meta y respaldos probados.

### 7. Checklist de decisiones para el abogado (bloqueante)

1. Identidad legal, RFC y domicilio del responsable por tenant y del
   operador SaaS; cédula profesional con documento fuente.
2. Rol responsable/encargado por tratamiento (§1) y contrato de encargado
   con cada consultorio, incluido acceso `superadmin`.
3. Determinación de dato sensible por especialidad y tipo de
   consentimiento exigido; menores/representación.
4. Aviso de privacidad integral (y simplificado si aplica), finalidades
   primarias/secundarias, textos de canal y evidencia de consentimiento.
5. Por proveedor (Cloudflare, Resend, Meta, DeepSeek, Google): rol, DPA,
   transferencia internacional, retención, entrenamiento (DeepSeek),
   borrado y qué se declara en el aviso.
6. Canal, requisitos y plazos ARCO/revocación/limitación, supuestos de
   negativa/conservación y vía de queja.
7. Plazos finales de retención (§6), incluidos fiscal, auditoría,
   respaldos y evidencia ARCO/consentimiento.
8. Incidentes/brechas: notificación, plazos y contenido.
9. Términos del SaaS, suscripción/pagos y qué pasa con los datos al
   terminar el servicio de un consultorio (devolución/borrado).
10. Foto/imagen de la doctora y datos públicos del consultorio: alcance
    del consentimiento y revocación.

## Plantilla de aviso de privacidad (PENDIENTE de revisión profesional)

> Texto base para el ajuste `privacy` del sitio público. **Es solo una
> plantilla pendiente de revisión profesional; no es un aviso válido
> todavía**: faltan identidad/domicilio del responsable, finalidades
> exactas, transferencias (Meta, Resend, DeepSeek, Cloudflare, Google si se
> activa el espejo), plazos y mecanismo ARCO, validados por un profesional.
> No publicar como aviso definitivo ni usarlo para captar pacientes reales
> hasta completar esa revisión. Cada `[PENDIENTE ABOGADO: …]` dentro de la
> plantilla es un hueco a cerrar con documento fuente; no se rellena con
> el nombre comercial, la dirección pública ni el correo de contacto sin
> validación expresa.

> **Aviso de privacidad [BORRADOR — PENDIENTE ABOGADO, NO PUBLICAR]**
>
> **Responsable.** [PENDIENTE ABOGADO: nombre o razón social exacta del
> consultorio], con domicilio en [PENDIENTE ABOGADO: domicilio], es
> responsable del tratamiento de tus datos personales. [PENDIENTE ABOGADO:
> RFC y demás datos de identidad que deban incluirse; no constan.] La
> plataforma de citas es operada por [PENDIENTE ABOGADO: identidad del
> operador y su rol] por cuenta del consultorio.
>
> **Datos que tratamos.** Nombre, teléfono y/o correo, servicio, fecha y
> hora de tu cita, folio y estado de la cita y, si nos escribes por
> Messenger, tu identificador de esa plataforma y el contenido de la
> conversación. No recabamos expedientes clínicos, diagnósticos ni datos
> de tarjeta por esta plataforma. [PENDIENTE ABOGADO: declaración sobre
> datos sensibles por la especialidad de la cita y consentimiento
> requerido.]
>
> **Finalidades.** Agendar, confirmar, recordar, reagendar y cancelar tu
> cita, atenderte por los canales que elijas, operar y asegurar la
> plataforma y cumplir las obligaciones que apliquen. [PENDIENTE ABOGADO:
> enumeración exacta y distinción primaria/secundaria.] No usamos tus
> datos para marketing sin tu consentimiento separado; negarte a
> finalidades opcionales no te impide agendar por un canal humano.
>
> **Encargados y transferencias.** Para operar la plataforma intervienen,
> según el canal que uses: Cloudflare (hospedaje, base de datos y
> anti-bot), Resend (correo, si eliges ese canal), Meta (Messenger, si nos
> escribes por ahí), DeepSeek (asistente automatizado, si está activo y
> te atiende) y Google (calendario de la doctora, si el espejo está
> conectado; solo intervalos ocupado/libre y una copia de tu cita con
> servicio, horario y folio, sin tu nombre). [PENDIENTE ABOGADO: rol de
> cada uno, transferencias nacionales/internacionales, fundamento y si se
> requiere tu consentimiento.] Al asistente automatizado no le enviamos tu
> correo, teléfono, apellidos ni datos clínicos; puedes pedir pasar a una
> persona en cualquier momento. Este chat no es un servicio de urgencias:
> en una emergencia llama al 911.
>
> **Derechos ARCO y revocación.** Puedes ejercer tus derechos de acceso,
> rectificación, cancelación y oposición, revocar tu consentimiento y
> limitar el uso o divulgación de tus datos escribiendo a [PENDIENTE
> ABOGADO: canal oficial, requisitos y plazos]. [PENDIENTE ABOGADO: vía de
> queja ante la autoridad y texto aplicable.]
>
> **Retención.** Conservamos tus datos solo el tiempo necesario para las
> finalidades anteriores y las obligaciones que apliquen. [PENDIENTE
> ABOGADO: plazos por categoría según §6 validada.]
>
> **Cambios a este aviso.** [PENDIENTE ABOGADO: cómo y dónde se comunican
> los cambios y desde cuándo surten efectos.] Versión: [PENDIENTE: número
> y fecha, solo al aprobarse].

## Pendientes antes de datos reales (bloqueantes)

1. Revisión legal: aviso de privacidad integral, términos, contratos con
   encargados/proveedores (Cloudflare, Meta, Resend, DeepSeek, Google),
   registro de tratamientos y evaluación de datos sensibles de salud
   (la sola cita con una especialidad puede ser dato sensible).
2. Revisión de seguridad independiente: pruebas de penetración, revisión de
   aislamiento entre tenants (ya probado conductual en
   `tests/qa-tenant-audit.test.ts`, pero sin revisión independiente ni FK
   compuestas por tenant en la DB), expiración/rotación de sesiones y tokens,
   encabezados de seguridad y CSP. MFA TOTP ya es operativo y opcional;
   decidir códigos de recuperación y si alguna política futura lo vuelve
   obligatorio por rol/tenant antes de imponerlo. Cerrar el residual de
   PBKDF2: medir CPU/latencia de login en el plan Workers real y subir de
   100 000 a ≥600 000 iteraciones (recomendación OWASP para
   PBKDF2-HMAC-SHA256, con rehash al login y hash señuelo a la par) o
   migrar a un KDF equivalente viable en Workers.
3. **Rotar/desactivar la demo**: eliminar o desactivar las cuentas demo
   sembradas (`@demo.panditomedical.ai`, contraseñas conocidas en el seed)
   o rotarlas a valores no documentados, no aplicar `seed-demo.sql` tal
   cual en producción, `APP_ENV='production'` + `DEMO_MODE='false'`,
   secretos fuertes y únicos por entorno (`SESSION_SECRET`,
   `TOKEN_ENCRYPTION_KEY` y claves de proveedores) y verificar que el
   login demo es rechazado y no quedan sesiones demo vivas. Confirmar que
   la demo no contiene pacientes reales y que su disponibilidad de ejemplo
   ya no se muestra como real.
4. Conectar el calendario real solo con el consentimiento OAuth de la
   doctora misma (nunca su contraseña), verificar que su agenda real sea
   el calendario `primary` de la cuenta conectada (v1 no mira calendarios
   secundarios/compartidos) y verificar la primera sincronización
   `freeBusy` contra sus citas existentes conocidas (que bloqueen sin
   exponer títulos/nombres) y mantener el refresco cada 15 min antes de
   ofrecer disponibilidad real.
5. Activar Turnstile real (hoy sin secret se omite; con secret el
   `siteverify` ya sale incluso en demo/contradicción, única
   excepción a cero salidas), rate limits
   afinados —incluido uno para el webhook de Messenger, que hoy no tiene—,
   sanitizar los `catch` que aún loguean el error crudo para que ningún log
   lleve PII ni secretos, cerrar y verificar la sanitización de la
   auditoría admin (la de autenticación ya no guarda correo en claro),
   retirar el `noindex, nofollow` solo del entorno real destinado a
   público —la demo lo conserva— y alertas (logs de Workers).
6. App Review de Meta aprobada para Messenger con público general y
   verificación OAuth de Google que aplique para los scopes del espejo.
7. Dominio propio con HTTPS y dominio **verificado en el panel de Resend**
   (SPF/DKIM/DMARC) con `RESEND_FROM_EMAIL` en ese dominio: hoy la cuenta
   de Resend está abierta **sin clave ni dominio**, el código exige
   remitente de dominio propio y rechaza `resend.dev`/buzones públicos,
   pero no comprueba la verificación real contra Resend. Cargar la clave
   por flujo seguro antes de cualquier correo real; el `reply_to`
   permanece **retirado/no usado hasta autorización explícita** (con
   auditoría de su valor final si se reactiva) y el correo de contacto
   del consultorio nunca es remitente ni `reply_to`. Igual para
   DeepSeek: cuenta abierta **con saldo, sin clave cargada**, apagado/en
   prueba; cargar la clave no basta para producción con pacientes
   reales sin cerrar el resto de bloqueantes.
8. Respaldos automáticos de D1 probados (restauración ensayada) y plan de
   incidentes (qué hacer si hay acceso no autorizado, a quién avisar).
9. Procedimiento ARCO operativo y borrado de datos probado de punta a punta.
10. Capacitación del personal: roles mínimos, no compartir cuentas ni
    contraseñas (incluida la de Google de la doctora), no pegar datos de
    pacientes en herramientas externas.
11. Confirmar que ningún adaptador envía datos sensibles: revisar prompts,
    plantillas de correo/Messenger y eventos espejo de Google.

## Lo que NO se afirma

- **No se declara cumplimiento normativo alguno**: ni de la LFPDPPP ni de
  normas de salud (p. ej. expediente clínico), porque la plataforma no lleva
  expediente y aún no hay revisión profesional. El aviso de privacidad es
  una plantilla pendiente de esa revisión.
- No se afirma aislamiento garantizado por la base de datos: está validado
  en la app y probado conductual (`tests/qa-tenant-audit.test.ts`:
  superadmin con `?tenantId=` inexistente 404 `tenant_not_found`, usuario
  normal 403 `tenant_forbidden` sin filtrar existencia, ids cruzados
  nulificados en citas/conversaciones/pagos), pero las FK compuestas por
  tenant siguen pendientes (migración `0003` propuesta, no creada ni
  aplicada; también cubriría celda exacta de 5 min, horas válidas de
  `business_hours`, coherencia Google `status`/tokens y suscripción
  vigente única; ver `docs/DATABASE.md`) y falta la revisión
  independiente.
- No se afirma repositorio remoto, deploy ni URL pública verificada, ni
  puerta smoke 15/15 superada: sigue **pendiente**. Sin esa verificación
  en vivo no se afirma nada publicado ni en línea.
- No se afirma que las integraciones estén activas: sin credenciales son
  adaptadores desactivados (ver `docs/PHASES.md`), y el calendario real de
  la doctora no bloquea nada hasta que ella autorice OAuth y la primera
  sincronización `freeBusy` tenga éxito. El teléfono 956 509 1964 es solo
  contacto público visible autorizado: no afirma automatización por
  WhatsApp (la automatización prevista es Messenger + Resend; seed:
  confirmación/24 h solo Messenger, 2 h y correo apagados) ni atención
  automatizada en ese número. DeepSeek y Resend tienen cuenta abierta
  pero **sin clave cargada** (DeepSeek **con saldo** y Resend sin
  dominio verificado): ambos están apagados/en prueba, sin atención ni
  correo real a pacientes, y abrir las cuentas no afirma integración
  activa ni producción con pacientes reales.
- No se afirma ninguna salida externa real en demo explícito o
  con señales demo contradictorias (Messenger, Resend, DeepSeek
  y Google quedan en `test_logged`, sin envío, llamada, gasto ni
  sincronización), con la **única excepción del `siteverify` de
  Turnstile si hay secret**; ni que el mensaje seguro de
  emergencia/clínico (pre-clasificación del webhook, también con
  la IA apagada: 911 y urgencias, este chat no es un servicio de
  urgencias) haya sido entregado o leído, porque en
  demo/contradicción, sin token o fuera de la ventana de 24 h no
  se envía.
- No se afirma disponibilidad real en la demo (es de ejemplo, sin pacientes
  reales) ni anti-choque en tiempo real contra Google: el espejo se
  refresca cada 15 minutos. El `noindex, nofollow` de la demo en código
  tampoco se afirma como control de acceso ni como garantía de no
  indexación absoluta.
- No se afirma que la foto real de la Dra. Blanca Carranza ya esté
  **publicada o desplegada** (ni en la página ni en R2): constan las
  cuatro variantes ligeras sin EXIF en `public/images/`, la precedencia
  settings > `doctors[].photoUrl` > fallback demo, el «Quitar foto»
  explícito del editor y el tombstone del seed ya corregido (re-sembrar
  no resucita la foto retirada) descritos arriba, con el original fuera
  de GitHub y R2 como paso futuro; la publicación exige consentimiento
  registrado antes de publicar —sin puerta técnica que lo bloquee, así
  que registrarlo o retirar la foto es bloqueante previo al deploy— y se
  afirma solo cuando se verifique en vivo tras el deploy.
- No se afirma que MFA sea obligatorio ni que tenga códigos de
  recuperación (es opcional por cuenta; perder el autenticador exige
  reseteo por administración), ni que PBKDF2 cumpla la
  recomendación OWASP (100 000 iteraciones hoy, por CPU de Workers, contra
  las 600 000 recomendadas: residual abierto arriba), ni que el dominio de
  Resend esté verificado (cuenta abierta sin clave ni dominio; el código
  solo exige remitente de dominio propio) ni que su `reply_to` esté
  activo —está retirado/no usado hasta autorización explícita, y el
  correo de contacto nunca es remitente ni `reply_to`—, ni que ningún
  log o detalle de auditoría admin pueda contener
  PII/secretos (quedan `catch` que loguean el error crudo y la
  sanitización de la auditoría admin en cierre; la auditoría de
  autenticación sí dejó de guardar el correo en claro). Tampoco se afirma
  producción con pacientes reales: hoy es demo, sin cumplimiento
  normativo declarado.
