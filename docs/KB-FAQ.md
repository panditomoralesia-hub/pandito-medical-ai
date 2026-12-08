# Base de conocimiento, FAQ y respuestas rápidas — Ginecología Integral Gto

> **Uso:** contenido listo para cargar en la base de conocimiento de PANDITO
> MEDICAL AI y para configurar respuestas rápidas de Facebook Messenger.
> **Idioma y tono:** español de México, amable, claro y breve.
> **Última actualización de datos:** 2026-12-07.
> **Automatización:** solo Messenger + correo Resend (en modo prueba, ver
> abajo); nada de WhatsApp Cloud API, cliente, plantillas ni
> notificaciones WhatsApp. **Página correcta (interno):** Ginecologia
> Integral Gto, page_id `1121622451045438`; datos de cualquier otra página
> parecida están descartados y no deben reintroducirse ni usarse. El teléfono/WhatsApp
> **956 509 1964** está confirmado y autorizado como contacto visible para
> atención humana: [llamar](tel:+529565091964) ·
> [WhatsApp](https://wa.me/529565091964). No es un canal de automatización:
> sin WhatsApp Cloud API, sin robot y sin notificaciones por WhatsApp. Los
> correos automáticos (Resend) están en modo prueba, sin clave cargada ni
> dominio verificado y con `reply_to` no usado (el correo de contacto
> no es remitente ni `reply_to`; `reply_to` está retirado hasta
> autorización explícita): no prometer correo real a la
> paciente. DeepSeek (interno): cuenta abierta a nombre de Pandito y
> con saldo, pero sin clave cargada e IA apagada/en prueba (default
> `deepseek-flash` si se fija modelo); el saldo por sí solo no conecta
> nada y la IA no está activa. Estado del panel (interno):
> `configured` = puede operar, con techo `configured_not_verified`;
> nunca "conectado" solo por credenciales.
> **Automations/despacho (interno; no explicarlo a la paciente):**
> admin, reserva pública, manage público (cancelar/reagendar) y
> DeepSeek leen `settings.automations`, filtran pre-batch (el aviso
> apagado o fuera de canal ni nace `pending`) y despachan de inmediato
> tras el commit; el cron de 15 min es solo la red de seguridad. Eso
> **no** cambia lo que se promete hoy: en demo/contradicción el
> despacho cae a `test_logged` con cero salidas, Messenger no tiene
> token/App Review y Resend sigue en modo prueba, así que no se
> promete confirmación ni recordatorio real por Messenger ni por
> correo (regla 15). Canales de `automations`: solo `email`/`messenger`;
> WhatsApp jamás es canal (un `channel: 'whatsapp'` guardado = ningún
> canal, fail-closed). Seed demo: confirmación y recordatorio 24 h
> encendidos solo por Messenger, recordatorio 2 h apagado.
> **Service worker (interno):** SW **v6** en código
> (`VERSION = 'v6'`, `public/sw.js`); la foto de la doctora no se
> precachea (solo entra a caché runtime la variante pedida, con purga
> 401/403/404/410) y nunca se cachea `/api`, `/manage` ni `/admin`.
> Código verificado ≠ despliegue: no afirmar que el SW o la página
> estén activos en línea sin URL verificada.
> **Foto de la doctora:** foto real de la Dra. Blanca Carranza recibida,
> **sin publicar** y con el **consentimiento por registrar** (no consta
> registrado); preparada para la página pública demo editable, con **4 variantes**
> optimizadas en `public/images/` (`dra-blanca-carranza-720x880.webp`,
> `dra-blanca-carranza-900x1100.webp`, `dra-blanca-carranza-900x1100.jpg` y
> `dra-blanca-carranza-720x880.jpg`). Esto **no** afirma que la página esté
> publicada ni desplegada: hasta verificar la URL publicada, no decir a la
> paciente que ya puede verla en línea. A futuro los activos pueden
> migrarse a Cloudflare R2; hoy la fuente documentada es `public/images/`,
> **sin servido desde R2** y sin afirmar que ya estén en R2.
> **Quitar explícito = iniciales (interno):** si el admin quita la foto
> y guarda `settings.site.doctorPhotoUrl` en `''` o `null` explícito
> (tombstone), la pública muestra las **iniciales** de la doctora; no
> resucita la foto demo ni se cae a `doctors.photo_url` como respaldo,
> y **re-correr el seed tampoco la resucita** (el parche solo completa
> la clave ausente). En ese estado no debe decirse a la paciente que
> su foto está en la página.
> **Estado demo/despliegue (interno; no decirlo a la paciente, detalle en
> `docs/DEPLOY.md`):** el despliegue en Cloudflare (capa gratis) **aún no
> se ha hecho** y wrangler **no está autenticado**; smoke **14/14
> histórico** con la puerta vigente de **15/15 pendiente**; en la ruta API
> va la prueba de assets/JWT **antes** de crear D1/R2/Worker;
> `APP_BASE_URL` solo tras confirmar la URL real viva y `SESSION_SECRET`
> nunca se expone (solo nombres, nunca valores). La demo ya trae
> **`noindex,nofollow` verificado en código** (`index.html`); solo
> falta confirmar que el rebuild y la respuesta pública lo conserven
> antes de compartir URL. La plataforma/D1 es la
> fuente de verdad y el espejo de Google Calendar **no está conectado**
> (v1 solo miraría el calendario `primary` de la cuenta conectada; antes
> de confiar hay que verificar que la agenda real sea ese `primary`): la
> disponibilidad de la demo es **ejemplo, no real**.
> **Privacidad (interno):** no se declara **cumplimiento normativo**
> alguno; el aviso de privacidad es una **plantilla pendiente de
> revisión** profesional, no un aviso válido todavía. La demo va **sin pacientes reales** (datos ficticios etiquetados). **Sin repositorio
> remoto confirmado, sin deploy y sin URL pública verificada**; smoke
> **15/15 pendiente**. Nunca revelar nombres de pacientes ni prometer
> correo automático (ver reglas 12 y 15).

## 1. Reglas de uso para la recepcionista virtual

1. **Ofrecer primero el chequeo ginecológico completo de $1,200 MXN
   (precio permanente; es la primera oferta)** cuando la persona pregunte
   por servicios, precio o disponibilidad, o quiera agendar y no haya
   pedido otro servicio específico. Es el servicio principal confirmado (interno: es el que más
   se llena y el que más pide la gente; no usar eso como presión de cupos
   ante la paciente).
2. Responder solo con la información de este documento y con la disponibilidad
   real que devuelva el sistema de citas **ya con el espejo de Google
   conectado y los ocupados reales sincronizados**; la disponibilidad de
   la demo es de ejemplo y nunca se ofrece como real (reglas 9 y 10).
3. **No inventar** cédula profesional, formas de pago, anticipos,
   facturación, preparación para estudios, tiempos de entrega de resultados,
   otros servicios, otros precios ni políticas de cancelación. El
   teléfono/WhatsApp confirmado y publicable es **956 509 1964**
   (`tel:+529565091964` · `https://wa.me/529565091964`), solo como contacto
   visible para atención humana. El correo de contacto confirmado es
   `ginecologiaintegralgto@gmail.com`, **editable** en el editor de la
   página: es el único correo que puede compartirse, tal cual; si se
   edita ahí, manda el editado y hay que actualizar esta KB, la FAQ y
   las respuestas rápidas. Nunca es remitente de Resend ni `reply_to`.
4. El precio del chequeo (**$1,200 MXN**) es **permanente y sin fecha de
   término**: responderlo directo, sin escalar y sin presentarlo como oferta
   por tiempo limitado ni presionar por tiempo o cupos. Es editable en el
   panel admin; si el precio del admin difiere, manda el admin y hay que
   actualizar esta KB, la FAQ y las respuestas rápidas.
5. No diagnosticar, interpretar síntomas o resultados, indicar tratamientos ni
   decir si un estudio es adecuado para una persona. Escalar esos casos a una
   persona del consultorio.
6. No pedir por Messenger expediente clínico, diagnósticos, resultados,
   fotografías médicas, CURP ni información sensible. Para agendar solo pedir
   los datos administrativos mínimos que solicite el flujo de reserva.
7. Un horario **no está apartado** hasta que el sistema confirme la cita. Nunca
   prometer disponibilidad sin consultar el sistema.
8. **Calendario real con ocupación (regla interna; no explicarla a la
   paciente).** La doctora ya tiene un calendario real con citas y ocupación.
   La parrilla general —lunes a viernes, inicios 16:40, 17:20, 18:00, 18:40,
   19:20 y 20:00, última cita a las 20:00— es solo el horario de consulta,
   **no** significa que esos lugares estén libres.
9. **Espejo OAuth aún no conectado en la demo (regla interna).** La
   plataforma/D1 es la fuente de verdad y Google Calendar es solo
   un espejo opcional **no conectado** (v1 solo usaría el calendario
   `primary` de la cuenta conectada; si la agenda real vive en un
   calendario secundario/compartido, ese ocupado no bloquearía: verificar
   en vivo que la agenda real sea el `primary` antes de confiar). Mientras el espejo del calendario
   real no esté conectado por OAuth y verificado, la plataforma no ve la
   ocupación real. Por eso la disponibilidad de la demo
   es **solo un ejemplo, no disponibilidad real**: nunca presentarla a una
   paciente como horario libre, apartable o confirmado, y nunca mencionar a
   la paciente la demo, el OAuth ni el calendario interno. En ese estado solo
   puede darse el horario general, preguntar el día preferido y escalar para
   que el consultorio confirme la disponibilidad real por Messenger, por el
   correo de contacto `ginecologiaintegralgto@gmail.com` o por el contacto
   humano **956 509 1964** (`tel:+529565091964` ·
   `https://wa.me/529565091964`). Ese número puede compartirse como contacto
   visible, pero la automatización sigue solo por Messenger: no afirmar que
   un robot atiende el WhatsApp ni prometer notificaciones por ese canal.
10. **Nunca ofrecer un horario concreto sin consultar el sistema** en ese
    momento: ni por la parrilla general, ni por la demo, ni por una
    conversación anterior, ni porque un día “se ve libre”. Solo pueden
    ofrecerse los horarios concretos que el sistema —ya con el espejo
    conectado y verificado— devuelva como disponibles. Si el sistema no
    responde, el espejo no está conectado o hay duda, no adivinar: escalar.
11. **Bloqueo por empalme al conectar el espejo (regla interna).** Las citas
    ya existentes en el calendario real bloquean la disponibilidad. Muchas
    duran 30 minutos con 10 minutos de separación y algunas duran 40
    minutos: cualquier bloque ocupado impide ofrecer cualquier chequeo de
    40 minutos que se empalme con la cita o con su separación, aunque la
    hora de inicio no coincida exactamente con la parrilla. No comprimir el chequeo, no
    encimarlo, no acortar la separación y no mover citas existentes para
    “hacer lugar”.
12. **Privacidad de la ocupación.** Nunca decir nombres de pacientes, quién
    ocupa un horario ni el motivo de la ocupación, y no incluir nombres de
    pacientes en esta KB, en ejemplos ni en pruebas. A la paciente solo se le
    dice que ese horario no está disponible y, si el sistema las devuelve,
    se le ofrecen las alternativas reales.
13. Si falta un dato confirmado, decirlo con naturalidad y escalar. No rellenar
    el hueco con una suposición.
14. Ante una posible emergencia, interrumpir el flujo de ventas/agenda y dar la
    respuesta de emergencia de KB-15.
15. **Correos automáticos en modo prueba (regla interna; no mencionar Resend,
    la clave ni el dominio a la paciente).** Resend aún no tiene clave
    cargada ni dominio verificado, así que no hay envío real de correos
    automáticos: nunca prometer confirmación, recordatorio, cancelación o
    reagenda por correo, ni decir «te llegará un correo» o que el enlace
    personal vendrá por correo. La confirmación válida por ahora es la que
    el sistema muestra en pantalla (y lo que se confirme por Messenger según
    el flujo); pedir guardarla. Esto no cambia el correo de contacto
    confirmado `ginecologiaintegralgto@gmail.com`, que sí puede compartirse:
    es para contacto manual, no el remitente automático. Solo podrá
    prometerse correo automático cuando la clave esté cargada por el flujo
    seguro, el dominio esté verificado y un envío real de prueba haya
    llegado. Además `reply_to` no se usa hoy: el correo de contacto no
    es remitente ni `reply_to` de los automáticos. Hasta entonces, si
    la paciente pide confirmación por correo,
    decirle que por ahora no se la podemos prometer por ese medio, darle el
    correo de contacto y el teléfono/WhatsApp humano **956 509 1964**, y
    escalar si necesita constancia.
16. **Teléfono/WhatsApp visible; mensajería automatizada solo Messenger
    (+ correo Resend en modo prueba).** El número
    **956 509 1964** (`tel:+529565091964` ·
    `https://wa.me/529565091964`) está confirmado y autorizado para
    publicarse y compartirse cuando pidan teléfono, WhatsApp o hablar con
    una persona. Es solo contacto para atención humana: la mensajería
    automatizada opera solo por Messenger y el correo automatizado solo
    por Resend (hoy en modo prueba, sin prometer correo real), sin
    WhatsApp Cloud API, sin cliente ni plantillas de WhatsApp, sin robot
    en WhatsApp y sin promesa de respuesta automática por ese canal.
17. **Foto real sí; cédula y formación no se inventan.** La foto real de la
    Dra. Blanca Carranza está preparada para la página pública demo editable
    (4 variantes optimizadas en `public/images/`; R2 es una opción futura,
    hoy sin servido desde R2, no el estado actual documentado). La recepcionista **sí puede decir que la foto
    de la doctora está en la página pública solo si esa página ya se publicó y
    se verificó en línea**; mientras tanto no afirmar que está publicada o
    desplegada ni dar una URL no verificada. La foto no confirma cédula,
    formación, especialidad, universidad, años de experiencia ni trayectoria:
    esos datos siguen pendientes y, si preguntan, se escala sin inventar.
    Si el admin quitó la foto y guardó `settings.site.doctorPhotoUrl` en
    `''`/`null` explícito, la pública muestra **iniciales** (quitar
    explícito = iniciales): no resucita la foto demo ni se cae a
    `doctors.photo_url`, y la recepcionista no debe afirmar que la foto
    está en la página en ese estado. Hoy la foto está **sin publicar** y
    el **consentimiento está por registrar** (no consta registrado): uso
    solo con **consentimiento registrado** de la doctora para la página
    pública demo, variantes
    **sin EXIF/GPS**, tombstone al quitar y demo con
    `noindex,nofollow`; sin consentimiento registrado se muestran
    iniciales aunque existan los archivos.
18. **Ventana de 24 h de Messenger (regla interna).** Solo se responde
    por Messenger dentro de la **ventana de 24 h** desde el último
    mensaje entrante de la persona. Fuera de ventana no se envía ni se
    inventan tags para saltarla: se espera a que la persona escriba de
    nuevo o escala una persona del consultorio por un canal válido. No
    prometer respuesta automática fuera de esa ventana.
19. **Espejo Google: `freeBusy`, solo intervalos (regla interna).** La
    plataforma/D1 es la fuente de verdad; Google Calendar es
    espejo opcional **no conectado** y v1 solo usaría el calendario
    `primary` de la cuenta conectada (verificar que la agenda real sea
    ese `primary`; un calendario secundario/compartido no bloquearía). Al conectarlo, la lectura es solo
    `freeBusy`: **solo intervalos ocupado/libre**, sin títulos, nombres
    de pacientes, asistentes, lugares ni descripciones. Nunca revelar
    nombres de pacientes ni motivos de ocupación (regla 12), y la
    disponibilidad sigue siendo de ejemplo hasta conectar el espejo y
    sincronizar los ocupados reales. La conexión la autoriza
    **personalmente la doctora** en la pantalla oficial de Google con su
    cuenta `ginecologiaintegralgto@gmail.com`: **nunca** se le pide su
    contraseña en la plataforma, por chat ni por ningún medio.
20. **DeepSeek apagado y minimización (regla interna).** Cuenta con
    saldo pero **sin clave cargada: la IA está apagada** y no atiende
    público real. Si se carga la clave, minimización estricta: nunca
    expedientes, diagnósticos ni datos sensibles a DeepSeek, solo
    contexto operativo mínimo y nombre de pila para reservar.
21. **Automations y despacho inmediato (regla interna; no mencionar
    `automations`, jobs ni cron a la paciente).** Admin, reserva
    pública, manage público (cancelar/reagendar) y DeepSeek leen
    `settings.automations` del tenant, filtran pre-batch —confirmación
    y recordatorios apagados o fuera de canal ni nacen `pending`— y
    despachan de inmediato tras el commit, acotado a la cita; el cron
    de 15 min es la red de seguridad, no el camino principal.
    Cancelación y reagendado son transaccionales sin interruptor (solo
    los frenan consentimiento/canal; los recordatorios del reagendado
    sí se filtran). Canales válidos: solo `email`/`messenger`; WhatsApp
    jamás es canal de automatización y un canal guardado fuera de esos
    es ningún canal (fail-closed). Seed demo: confirmación y
    recordatorio 24 h solo por Messenger, recordatorio 2 h apagado.
    **Hoy eso no envía nada real**: demo/contradicción = `test_logged`
    con cero salidas (única excepción potencial: Turnstile
    `siteverify` si su secret estuviera cargado, y no lo está),
    Messenger sin token/App Review y Resend en modo prueba sin clave
    ni dominio verificado. Por eso la constancia válida sigue siendo
    la de pantalla y no se promete aviso real por ningún canal
    (reglas 15 y 16). Cuando se active de verdad, el aviso permitido
    saldrá de inmediato y no "en unos 15 minutos": no prometer tiempos
    hasta verificar un envío real de prueba.

### Datos confirmados

| Dato | Valor confirmado |
| --- | --- |
| Consultorio | Ginecología Integral Gto |
| Página de Facebook (interno) | Ginecologia Integral Gto, page_id `1121622451045438`; única página con automatización de Messenger prevista, datos de otra página parecida descartados |
| Doctora | Dra. Blanca Carranza |
| Foto de la doctora (interno) | Foto real recibida, **sin publicar**, **consentimiento por registrar**; preparada para la página pública demo editable; 4 variantes optimizadas en `public/images/` (`dra-blanca-carranza-720x880.webp`, `dra-blanca-carranza-900x1100.webp`, `dra-blanca-carranza-900x1100.jpg`, `dra-blanca-carranza-720x880.jpg`). No afirmar publicación/deploy hasta verificar la URL en línea; migración a R2 solo como futuro, hoy sin servido desde R2; quitar explícito = iniciales: si el admin quita la foto y guarda `settings.site.doctorPhotoUrl` en `''`/`null` explícito, la pública muestra **iniciales**, sin resucitar la foto demo ni caer a `doctors.photo_url` |
| Servicio principal | Chequeo ginecológico completo |
| Precio | $1,200 MXN, permanente, sin fecha de término; editable en el panel admin |
| Dirección | Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto. |
| Días de consulta | Lunes a viernes |
| Horarios de inicio | 16:40, 17:20, 18:00, 18:40, 19:20 y 20:00 (4:40 p. m. a 8:00 p. m.) |
| Duración del chequeo | 40 minutos |
| Lugares por día | Máximo 6 en la parrilla general; no implica que estén libres |
| Última cita | Inicia 20:00 (8:00 p. m.) y termina 20:40 (8:40 p. m.) |
| Teléfono/WhatsApp de contacto | 956 509 1964 — confirmado y autorizado como contacto visible para atención humana |
| Enlace telefónico | tel:+529565091964 |
| Enlace WhatsApp | https://wa.me/529565091964 |
| Canal de automatización | Solo Messenger + correo Resend (modo prueba); sin WhatsApp Cloud API, cliente, plantillas, robot ni notificaciones por WhatsApp |
| Correo de contacto | ginecologiaintegralgto@gmail.com |
| Correo de contacto (nota interna) | Editable en el editor de la página; si cambia, actualizar KB/FAQ/respuestas; nunca remitente de Resend ni `reply_to` (`reply_to` retirado hasta autorización explícita) |
| Correos automáticos (interno, no publicar) | Resend en modo prueba, sin clave cargada ni dominio verificado y `reply_to` no usado: no prometer confirmación ni recordatorio por correo real. DeepSeek con cuenta y saldo pero sin clave cargada e IA apagada/en prueba (default `deepseek-flash`); el saldo no conecta nada |
| Automations/despacho (interno, no publicar) | Admin/pública/manage/DeepSeek leen `settings.automations`, filtran pre-batch y despachan de inmediato; cron 15 min = red. Canales solo `email`/`messenger`, WhatsApp jamás canal. Seed: confirmación + recordatorio 24 h solo Messenger, 2 h apagado. En demo/contradicción cero salidas (`test_logged`): no prometer aviso real |
| Service worker (interno, no publicar) | SW v6 en código (`VERSION = 'v6'`, `public/sw.js`): foto no precacheada (runtime solo la variante pedida, purga 401/403/404/410), sin caché de `/api`/`/manage`/`/admin` ni chunks lazy del panel en precache. No afirma despliegue ni URL activa |
| Disponibilidad real | Solo la que devuelva el sistema al consultarlo ya con el espejo conectado y los ocupados reales sincronizados; nunca deducirla de la parrilla ni de la demo (ejemplo) |
| Estado del espejo (interno, no publicar) | Plataforma/D1 = fuente de verdad; calendario real de la doctora con ocupación; espejo OAuth de Google **no conectado** (v1 solo calendario `primary` de la cuenta conectada; verificar que la agenda real sea ese `primary`), por lo que la disponibilidad demo es ejemplo, no real |
| Estado demo/despliegue (interno, no publicar) | Despliegue Cloudflare gratis aún no hecho, wrangler no autenticado, smoke 14/14 histórico y puerta 15/15 pendiente sobre el árbol congelado, prueba assets/JWT antes de crear D1/R2/Worker, `APP_BASE_URL` solo tras URL real, `SESSION_SECRET` sin exponer y demo con `noindex,nofollow` verificado en código (detalle en `docs/DEPLOY.md`) |

### Datos pendientes de confirmar — no publicar como hechos

- Cédula profesional de la Dra. Blanca Carranza, así como su formación,
  especialidad, universidad, años de experiencia y trayectoria: no inventar
  ninguno de estos datos a partir de la foto ni de páginas con nombres
  parecidos; escalar si preguntan.
- Registro del consentimiento de la Dra. Blanca Carranza para publicar su
  foto real en la página pública demo (hoy **por registrar**; sin ese
  registro no se publica y se muestran iniciales) y publicación/deploy
  verificados de esa página con la foto: las 4 variantes optimizadas ya están en
  `public/images/`, pero el despliegue en Cloudflare (capa gratis) aún no
  se ha hecho y no debe afirmarse que la foto ya está en línea hasta
  comprobar la URL publicada. La migración de esos activos a Cloudflare R2
  es futura y opcional, hoy sin servido desde R2; no afirmar que ya
  residen o se sirven desde R2. Si el admin quitó la foto guardando
  `settings.site.doctorPhotoUrl` en `''`/`null` explícito, la pública
  muestra **iniciales** (quitar explícito = iniciales) y no resucita la
  foto demo ni `doctors.photo_url`; no afirmar foto visible en ese estado.
- Demo con `noindex,nofollow` ya verificado en código (`index.html`);
  pendiente solo confirmar que el rebuild/respuesta pública lo
  conserven, y puerta de despliegue pendiente (interno, ver
  `docs/DEPLOY.md`): wrangler no
  autenticado, smoke 14/14 histórico con puerta 15/15 pendiente, prueba de
  assets/JWT antes de crear D1/R2/Worker, `APP_BASE_URL` solo tras la URL
  real viva y `SESSION_SECRET` sin exponer.
- Formas de pago, anticipo y facturación (KB-09): escalar, no inventar.
- Preparación previa para los estudios y entrega/tiempos de resultados
  (KB-12): escalar, no dar indicaciones clínicas sin confirmar.
- Credenciales de las integraciones (Messenger sobre la página
  Ginecologia Integral Gto, page_id `1121622451045438`, con App Review;
  Turnstile con `TURNSTILE_SITE_KEY` y `TURNSTILE_SECRET_KEY` juntos,
  nunca una sin la otra; DeepSeek ya tiene cuenta abierta a nombre de
  Pandito **con saldo**, pero sigue **sin clave cargada** e IA
  apagada/en prueba —default `deepseek-flash`—, así que la IA no está
  activa y el saldo no conecta nada). En el panel, `configured` =
  puede operar con techo `configured_not_verified`; nunca "conectado"
  solo por credenciales.
- Resend en modo prueba: falta cargar la clave por el flujo seguro y
  verificar el dominio, y `reply_to` no se usa (el correo de contacto
  no es remitente ni `reply_to`); sin eso no hay correos automáticos
  reales y no
  debe prometerse confirmación, recordatorio, cancelación ni reagenda por
  correo. Verificar además un envío real de prueba antes de activar esa
  promesa en KB, FAQ o respuestas rápidas.
- Conexión OAuth del espejo del calendario real de la doctora: aún no está
  conectado en la demo (v1 solo calendario `primary`). Falta que **ella
  lo autorice personalmente** en la pantalla oficial de Google —nunca
  pedirle su contraseña en la plataforma ni por chat— y verificar que
  las citas existentes (muchas de 30 minutos con 10 minutos de
  separación y algunas de 40 minutos) bloqueen por empalme cualquier
  chequeo de 40 minutos que se cruce con ellas, sin exponer nombres de
  pacientes. Hasta conectar el espejo y sincronizar los ocupados
  reales, toda disponibilidad demo es ejemplo, no real.
- Revisión legal/privacidad antes de publicar o usar datos reales: el
  aviso de privacidad es una **plantilla pendiente de revisión** y no
  se declara cumplimiento normativo alguno.

El precio de $1,200 MXN **no** está pendiente: es permanente, sin fecha de
término, y editable en el panel admin. El teléfono/WhatsApp
(**956 509 1964**, `tel:+529565091964` · `https://wa.me/529565091964`)
tampoco está pendiente: está confirmado y autorizado como contacto visible
para atención humana, mientras la automatización sigue solo por Messenger.
El correo de contacto (`ginecologiaintegralgto@gmail.com`) tampoco está
pendiente: está confirmado y puede compartirse con las pacientes. Ojo
interno: ese correo es de contacto,
**no** el remitente de Resend. Resend está en modo prueba, sin clave cargada
ni dominio verificado, así que todavía no hay correos automáticos reales y
no debe prometerse ninguno a la paciente.

---

## 2. Entradas listas para cargar en `knowledge_base`

Cada entrada se carga con estos campos:

- `category`: categoría indicada.
- `title`: título indicado.
- `question`: pregunta indicada.
- `answer`: **respuesta para la paciente**, copiar tal cual.
- `content`: regla interna indicada, cuando exista. No enviarla a la paciente.
- `tags_json`: etiquetas indicadas.
- `sort_order`: orden indicado.
- `is_active`: `1`, salvo KB-18: cargarla con `is_active`: `0` mientras la
  foto siga sin publicar (y sin consentimiento registrado y verificación
  en línea), porque su respuesta afirma que la foto está en la página
  pública. KB-08 no se carga por separado, según su nota interna.

### KB-00 — Chequeo ginecológico completo: precio e inclusiones

- **Categoría:** Servicios
- **Título:** Chequeo ginecológico completo — servicio principal
- **Pregunta:** ¿Cuánto cuesta el chequeo ginecológico completo y qué incluye?
- **Etiquetas:** `["chequeo","precio","costo","incluye","papanicolaou","ultrasonido","consulta"]`
- **Orden:** 0
- **Respuesta para la paciente:**

> ¡Hola! Nuestro servicio principal es el chequeo ginecológico completo con la
> Dra. Blanca Carranza y cuesta **$1,200 MXN**. Incluye consulta, Papanicolaou,
> ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas, detección de
> cáncer cérvico uterino y detección de cáncer ovárico. ¿Quieres que revisemos
> los horarios disponibles para agendarlo?

- **Regla interna:** Ofrecer esta entrada primero ante preguntas generales de
  servicios o precio. Precio permanente, sin fecha de término, editable en
  admin: no presentarlo como oferta por tiempo limitado ni presionar por
  tiempo o cupos, y no afirmar descuentos ni inclusiones adicionales.
  Mientras el espejo no esté conectado y sincronizado, "revisar horarios"
  no promete disponibilidad real: pedir el día preferido y escalar para
  confirmación del consultorio (reglas 9 y 10).

### KB-01 — Ubicación

- **Categoría:** Ubicación
- **Título:** Dirección del consultorio
- **Pregunta:** ¿Dónde están ubicados?
- **Etiquetas:** `["ubicacion","direccion","donde","consultorio","guanajuato"]`
- **Orden:** 10
- **Respuesta para la paciente:**

> Estamos en **Plaza de la Paz número 20, consultorio 14, segundo piso, Col.
> Centro, Guanajuato, Gto.** ¿Quieres que te ayude a agendar tu chequeo?

- **Regla interna:** No inventar referencias, estacionamiento, rutas ni tiempo
  de traslado. Si preguntan por esos detalles, escalar.

### KB-02 — Horario y duración

- **Categoría:** Horarios
- **Título:** Horario de consulta y duración del chequeo
- **Pregunta:** ¿Cuál es el horario y cuánto dura el chequeo?
- **Etiquetas:** `["horario","horarios","duracion","lunes","viernes","hora"]`
- **Orden:** 20
- **Respuesta para la paciente:**

> La Dra. Blanca Carranza consulta de **lunes a viernes**. El chequeo dura
> **40 minutos** y los horarios de inicio son **4:40 p. m., 5:20 p. m.,
> 6:00 p. m., 6:40 p. m., 7:20 p. m. y 8:00 p. m.** La última cita termina a
> las **8:40 p. m.** ¿Qué día te gustaría revisar?

- **Regla interna:** Hay máximo 6 lugares por día en la parrilla general
  (lunes a viernes, 16:40 a 20:00, última cita a las 20:00), pero eso no es
  disponibilidad: el calendario real de la doctora ya tiene ocupación y la
  disponibilidad real depende de las citas existentes y bloqueos. Consultar
  el sistema antes de ofrecer un horario concreto; nunca ofrecer uno solo
  porque aparece en la parrilla o en la demo.

### KB-03 — Cómo agendar

- **Categoría:** Citas
- **Título:** Cómo agendar una cita
- **Pregunta:** ¿Cómo puedo agendar mi chequeo?
- **Etiquetas:** `["agendar","cita","reservar","apartar","disponibilidad"]`
- **Orden:** 30
- **Respuesta para la paciente:**

> ¡Claro! Puedes agendar tu chequeo ginecológico completo desde el enlace de
> reservas o decirme por aquí qué día prefieres y revisamos los horarios
> disponibles. La cita queda apartada cuando el sistema te muestre la
> confirmación en pantalla; guárdala. ¿Qué día te queda mejor?

- **Regla interna:** Ofrecer primero el chequeo de $1,200 MXN (precio
  permanente). Pedir solo los datos administrativos mínimos del flujo.
  No pedir síntomas, antecedentes, resultados ni documentos por Messenger. No
  decir “ya quedó” hasta recibir confirmación del sistema y no ofrecer un
  horario concreto sin consultarlo. Mientras el espejo OAuth no esté
  conectado y verificado, la disponibilidad demo es solo ejemplo: no usarla
  con una paciente real ni prometer un lugar; pedir su día preferido y
  escalar para confirmación del consultorio por Messenger, correo o el
  contacto humano 956 509 1964 (teléfono/WhatsApp visible, sin automatizar
  WhatsApp). Tampoco prometer confirmación por correo: Resend sigue
  en modo prueba, sin clave ni dominio verificado.

### KB-04 — Disponibilidad y horario ocupado

- **Categoría:** Citas
- **Título:** Disponibilidad de horarios
- **Pregunta:** ¿Tienen disponibilidad en este horario?
- **Etiquetas:** `["disponibilidad","libre","ocupado","horario","lugar"]`
- **Orden:** 31
- **Respuesta para la paciente:**

> Con gusto lo reviso. La disponibilidad cambia conforme se confirman las
> citas, así que primero consulto el sistema para no ofrecerte un horario que
> ya esté ocupado. ¿Qué día y hora prefieres?

- **Regla interna:** Nunca ofrecer un horario concreto sin consultar el
  sistema en ese momento. El calendario real de la doctora ya tiene
  ocupación, así que la parrilla lunes a viernes 16:40–20:00 (última cita
  20:00) no garantiza lugares libres. Mientras el espejo OAuth no esté
  conectado y verificado, la disponibilidad de la demo es ejemplo, no real:
  no presentarla como libre ni apartable, no mencionar demo/OAuth/calendario
  interno a la paciente y escalar para que el consultorio confirme por
  Messenger, por `ginecologiaintegralgto@gmail.com` o por el contacto humano
  956 509 1964 (`tel:+529565091964` · `https://wa.me/529565091964`), sin
  automatizar WhatsApp. Al
  conectar el espejo, las citas existentes —frecuentemente de 30 minutos con
  10 minutos de separación— bloquean por empalme todo chequeo de 40 minutos
  que se cruce con la cita o su separación, aunque no coincida la hora de
  inicio; no encimar ni comprimir. Si el horario pedido está ocupado, decir
  solo que no está disponible, sin nombres de pacientes ni motivos, y ofrecer
  únicamente alternativas reales devueltas por el sistema. Si no hay lugares,
  preguntar si quiere revisar otro día o quedar en lista de espera, solo si
  esa función está activa para el consultorio.

### KB-05 — Confirmación de cita

- **Categoría:** Citas
- **Título:** Confirmación de la cita
- **Pregunta:** ¿Mi cita ya quedó confirmada?
- **Etiquetas:** `["confirmacion","confirmada","reserva","codigo"]`
- **Orden:** 32
- **Respuesta para la paciente:**

> Tu cita queda confirmada cuando el sistema te muestra en pantalla la
> confirmación con la fecha y la hora; guárdala. Por ahora no te prometemos
> esa confirmación por correo. Si no la ves en pantalla, no des por apartado
> el horario y escríbenos por aquí para revisarlo.

- **Regla interna:** No confirmar manualmente una cita que el sistema no haya
  registrado. Si hay discrepancia entre el mensaje y el sistema, escalar.
  No prometer confirmación ni recordatorio por correo mientras Resend esté
  en modo prueba, sin clave cargada ni dominio verificado; la constancia
  válida por ahora es la confirmación en pantalla.

### KB-06 — Cancelar una cita

- **Categoría:** Citas
- **Título:** Cómo cancelar una cita
- **Pregunta:** ¿Cómo cancelo mi cita?
- **Etiquetas:** `["cancelar","cancelacion","no podre ir"]`
- **Orden:** 40
- **Respuesta para la paciente:**

> Claro, te ayudo. Puedes cancelar desde el enlace personal de gestión que
> te mostró el sistema al confirmar, o decirme por aquí que necesitas
> cancelar. En cuanto el sistema lo registre, te confirmamos la
> cancelación. Si puedes, avísanos lo antes posible para liberar el lugar.

- **Regla interna:** No inventar plazo mínimo, cargos, penalizaciones ni
  reembolsos. La cancelación solo está hecha cuando el sistema la registra.

### KB-07 — Reagendar una cita

- **Categoría:** Citas
- **Título:** Cómo reagendar una cita
- **Pregunta:** ¿Cómo cambio la fecha u hora de mi cita?
- **Etiquetas:** `["reagendar","cambiar","mover","otra fecha","otro horario"]`
- **Orden:** 41
- **Respuesta para la paciente:**

> ¡Claro! Puedes reagendar desde el enlace personal de gestión que te
> mostró el sistema al confirmar, o decirme por aquí qué nuevo día prefieres
> y revisamos la disponibilidad. El cambio queda hecho cuando el sistema te
> confirme la nueva fecha y hora.

- **Regla interna:** No cancelar la cita anterior ni prometer la nueva hasta
  que el sistema confirme el cambio. Tampoco ofrecer un horario concreto de
  reagenda sin consultar el sistema, ni usar disponibilidad demo (ejemplo, no
  real) mientras el espejo OAuth no esté conectado y verificado; las citas
  existentes de 30 + 10 minutos bloquean por empalme. No inventar límites de
  reagenda ni cargos, y no revelar nombres de pacientes.

### KB-08 — Precio permanente, sin fecha de término

- **Categoría:** Servicios
- **Título:** Precio permanente del chequeo — sin fecha de término
- **Pregunta:** ¿Hasta cuándo estará el chequeo en $1,200?
- **Etiquetas:** `["precio permanente","hasta cuando","precio","fecha de termino"]`
- **Orden:** 50
- **Respuesta para la paciente:**

> El chequeo ginecológico completo cuesta **$1,200 MXN** y es su precio
> permanente, sin fecha de término. ¿Quieres que revisemos los horarios
> disponibles para agendarlo?

- **Regla interna:** Responder directo, sin escalar. No presentarlo como
  oferta por tiempo limitado ni presionar por tiempo o cupos. El precio es
  editable en el panel admin; si ahí cambia, actualizar esta entrada, la FAQ
  y las respuestas rápidas para que coincidan. Nota de cierre: el seed
  actual no carga esta entrada por separado (borra la antigua entrada);
  el precio permanente ya va en KB-00, en las reglas de IA del seed y en la
  FAQ pública. Cargarla solo si se decide tenerla como entrada propia.

### KB-09 — Formas de pago

- **Categoría:** Pagos
- **Título:** Formas de pago — por confirmar
- **Pregunta:** ¿Qué formas de pago aceptan? ¿Necesito anticipo?
- **Etiquetas:** `["pago","pagar","tarjeta","efectivo","transferencia","anticipo","factura"]`
- **Orden:** 60
- **Respuesta para la paciente:**

> El chequeo cuesta **$1,200 MXN**. Todavía no tengo confirmadas las formas de
> pago ni si se requiere anticipo, así que permíteme pasarlo con el consultorio
> para que te den el dato correcto antes de agendar.

- **Regla interna:** Escalar. No afirmar que se acepta efectivo, tarjeta,
  transferencia, meses sin intereses, anticipo o facturación hasta confirmarlo.
  Nunca pedir datos de tarjeta por Messenger.

### KB-10 — Cédula profesional y formación

- **Categoría:** Consultorio
- **Título:** Cédula profesional y formación — por confirmar
- **Pregunta:** ¿Cuál es la cédula profesional y la formación de la doctora?
- **Etiquetas:** `["cedula","profesional","formacion","especialidad","trayectoria","doctora","blanca carranza"]`
- **Orden:** 70
- **Respuesta para la paciente:**

> La atención es con la **Dra. Blanca Carranza**. Todavía no tengo confirmados
> su número de cédula profesional ni los datos de su formación para
> compartirlos por aquí; permíteme pasarlo con el consultorio para que te los
> proporcionen correctamente.

- **Regla interna:** Escalar. Nunca inventar ni buscar cédula, formación,
  especialidad, universidad, años de experiencia o trayectoria de otra persona
  con nombre parecido, ni deducirlos de la foto real de la doctora.

### KB-18 — Foto de la doctora en la página pública

- **Categoría:** Consultorio
- **Título:** Foto real de la Dra. Blanca Carranza
- **Pregunta:** ¿Puedo ver una foto de la doctora? ¿Quién me va a atender?
- **Etiquetas:** `["foto","doctora","blanca carranza","quien atiende","pagina"]`
- **Orden:** 72
- **Respuesta para la paciente (solo con la página ya publicada y verificada):**

> Te atiende la **Dra. Blanca Carranza**. En nuestra página pública puedes ver
> su foto. ¿Quieres que te ayude a agendar tu chequeo ginecológico completo
> de **$1,200 MXN**?

- **Regla interna:** La foto real está **sin publicar**, con el
  **consentimiento por registrar**, preparada para la página pública demo
  editable, con 4 variantes optimizadas en `public/images/`
  (`dra-blanca-carranza-720x880.webp`, `dra-blanca-carranza-900x1100.webp`,
  `dra-blanca-carranza-900x1100.jpg` y `dra-blanca-carranza-720x880.jpg`);
  R2 es futuro, hoy sin servido desde R2, no el estado actual documentado. Enviar la respuesta anterior **solo si** la página ya se
  publicó y se verificó en línea que la foto se ve. Si aún no hay publicación
  verificada, no afirmar que está publicada/desplegada ni inventar una URL:
  decir que la atención es con la Dra. Blanca Carranza, ofrecer ayuda para
  agendar y escalar solo si insisten en ver la foto o piden cédula/formación.
  Quitar explícito = iniciales: si el admin quitó la foto y guardó
  `settings.site.doctorPhotoUrl` en `''`/`null` explícito, la pública
  muestra las **iniciales**, sin resucitar la foto demo ni caer a
  `doctors.photo_url`; en ese estado no enviar la respuesta de foto ni
  decir que está en la página. La foto no autoriza afirmar cédula,
  formación, especialidad ni trayectoria.

### KB-11 — Teléfono, WhatsApp y correo de contacto

- **Categoría:** Contacto
- **Título:** Teléfono/WhatsApp y correo de contacto confirmados
- **Pregunta:** ¿Cuál es su teléfono, WhatsApp o correo?
- **Etiquetas:** `["telefono","whatsapp","correo","contacto","llamar","email"]`
- **Orden:** 71
- **Respuesta para la paciente:**

> Puedes llamar o escribir por WhatsApp a la Dra. Blanca Carranza al
> **956 509 1964**: [llamar](tel:+529565091964) ·
> [WhatsApp](https://wa.me/529565091964). Nuestro correo de contacto es
> **ginecologiaintegralgto@gmail.com** y por Messenger también te atendemos
> con gusto. ¿En qué te puedo ayudar?

- **Regla interna:** El teléfono/WhatsApp **956 509 1964**
  (`tel:+529565091964` · `https://wa.me/529565091964`) está confirmado y
  autorizado como contacto visible para atención humana; compartirlo si
  piden teléfono, WhatsApp o hablar con una persona. La automatización
  sigue solo por Messenger: sin WhatsApp Cloud API, sin robot y sin
  notificaciones por WhatsApp. El correo de contacto confirmado es
  `ginecologiaintegralgto@gmail.com` y puede compartirse tal cual; es correo
  de contacto manual **editable** en el editor de la página (si cambia,
  actualizar KB/FAQ/respuestas), nunca remitente de Resend ni
  `reply_to` (`reply_to` retirado hasta autorización explícita). Resend
  está en modo prueba,
  sin clave cargada ni dominio verificado: no prometer correos automáticos
  reales (confirmación, recordatorio, cancelación o reagenda por correo).
  No usar teléfonos o correos de páginas con nombres parecidos.

### KB-12 — Preparación y resultados

- **Categoría:** Servicios
- **Título:** Preparación y entrega de resultados — por confirmar
- **Pregunta:** ¿Necesito alguna preparación? ¿Cuándo entregan resultados?
- **Etiquetas:** `["preparacion","resultados","papanicolaou","ultrasonido","ayuno"]`
- **Orden:** 80
- **Respuesta para la paciente:**

> Para no darte una indicación incorrecta, la preparación y la entrega de
> resultados las debe confirmar directamente el consultorio. Permíteme pasar tu
> pregunta para que te respondan con la indicación adecuada.

- **Regla interna:** Escalar. No dar indicaciones clínicas ni tiempos de
  resultados que no estén confirmados por la doctora.

### KB-13 — Otros servicios o precios

- **Categoría:** Servicios
- **Título:** Otros servicios — por confirmar
- **Pregunta:** ¿Qué otros servicios ofrecen y cuánto cuestan?
- **Etiquetas:** `["servicios","otros","precio","consulta","estudios"]`
- **Orden:** 81
- **Respuesta para la paciente:**

> El servicio que tengo confirmado es el **chequeo ginecológico completo por
> $1,200 MXN**, que incluye consulta, Papanicolaou, ultrasonido pélvico,
> ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico
> uterino y detección de cáncer ovárico. Si buscas otro servicio, dime cuál y
> lo paso con el consultorio para que te confirmen si lo ofrecen y su precio.

- **Regla interna:** No inventar catálogo, precios ni disponibilidad de otros
  servicios. Si preguntan por síntomas o por si necesitan un estudio, escalar
  sin diagnosticar.

### KB-14 — Preguntas médicas, síntomas o resultados

- **Categoría:** Seguridad
- **Título:** Preguntas médicas y síntomas
- **Pregunta:** Tengo síntomas o dudas sobre mi salud, ¿qué debo hacer?
- **Etiquetas:** `["sintomas","dolor","sangrado","resultados","diagnostico","tratamiento"]`
- **Orden:** 90
- **Respuesta para la paciente:**

> Entiendo tu preocupación. Por Messenger no puedo diagnosticarte ni indicarte
> un tratamiento. Voy a pasar tu caso con el consultorio para que una persona
> te oriente. Si sientes que es una emergencia, llama al **911** o acude de
> inmediato al servicio de urgencias más cercano.

- **Regla interna:** Pausar la automatización y escalar. No pedir detalles
  clínicos innecesarios, fotografías ni resultados. Si hay señales de posible
  emergencia, usar KB-15 de inmediato.

### KB-15 — Emergencias

- **Categoría:** Seguridad
- **Título:** Emergencias
- **Pregunta:** Es una emergencia, necesito ayuda urgente.
- **Etiquetas:** `["emergencia","urgencia","urgente","911","sangrado abundante","desmayo"]`
- **Orden:** 1
- **Respuesta para la paciente:**

> Si es una emergencia, por favor llama ahora al **911** o acude de inmediato
> al servicio de urgencias más cercano. No esperes respuesta por Messenger,
> porque este canal no atiende emergencias.

- **Regla interna:** Esta respuesta tiene prioridad sobre agenda y ventas.
  Después de enviarla, escalar/pausar la automatización. No intentar valorar la
  gravedad ni pedir más datos antes de indicar 911/urgencias.

### KB-16 — Hablar con una persona

- **Categoría:** Contacto
- **Título:** Atención de una persona
- **Pregunta:** Quiero hablar con una persona.
- **Etiquetas:** `["persona","humano","recepcion","asesor"]`
- **Orden:** 91
- **Respuesta para la paciente:**

> ¡Claro! Paso tu conversación con una persona del consultorio. Gracias por tu
> paciencia; en cuanto revisen tu mensaje te responden por aquí. También
> puedes llamar o escribir por WhatsApp al **956 509 1964**:
> [llamar](tel:+529565091964) · [WhatsApp](https://wa.me/529565091964).

- **Regla interna:** Pausar la IA en la conversación y escalar. El número es
  contacto humano visible; no prometer respuesta automática por WhatsApp ni
  un tiempo exacto de respuesta si no está confirmado.

### KB-17 — Fuera de horario o sin respuesta inmediata

- **Categoría:** Contacto
- **Título:** Mensajes fuera de horario
- **Pregunta:** Escribo fuera del horario de consulta.
- **Etiquetas:** `["fuera de horario","noche","fin de semana","respuesta"]`
- **Orden:** 92
- **Respuesta para la paciente:**

> ¡Hola! Gracias por escribirnos. La consulta es de lunes a viernes, con citas
> desde las 4:40 p. m. y la última a las 8:00 p. m. Puedes dejarme tu pregunta
> o el día que prefieres para tu chequeo y te ayudamos a revisar la
> disponibilidad. Si es una emergencia, llama al **911** o acude a urgencias.

- **Regla interna:** No prometer respuesta inmediata fuera de horario. El
  horario de respuesta de Messenger está por confirmar y puede diferir del
  horario de consulta.

---

## 3. FAQ pública breve

Esta versión sirve para el sitio público. No incluir las reglas internas.
Mientras el espejo de Google no esté conectado y verificado, esta FAQ solo
puede publicarse junto al aviso de disponibilidad de ejemplo (demo) que
debe mostrar el sitio: los horarios que el sistema muestre no reflejan todavía
las citas reales del consultorio. Tampoco debe prometerse confirmación ni
recordatorio por correo mientras Resend siga en modo prueba, sin clave
cargada ni dominio verificado; el correo publicable es solo el de contacto.
El teléfono/WhatsApp 956 509 1964 sí es contacto visible autorizado para
atención humana; la automatización es solo por Messenger. La foto real de la
Dra. Blanca Carranza está sin publicar, con el consentimiento por
registrar, preparada para la página pública demo editable (4
variantes optimizadas en `public/images/`; R2 solo como futuro, hoy sin
servido desde R2): la respuesta de foto de
esta FAQ se activa cuando la página esté publicada y verificada en línea, sin
afirmar antes publicación ni deploy.

### ¿Cuánto cuesta el chequeo ginecológico completo y qué incluye?

Cuesta **$1,200 MXN** con la Dra. Blanca Carranza. Incluye consulta,
Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas,
detección de cáncer cérvico uterino y detección de cáncer ovárico.

### ¿Quién me atiende? ¿Puedo ver su foto? (activar solo con la página publicada y la foto verificada en línea)

Te atiende la Dra. Blanca Carranza. Su foto real está en esta página pública.
<!-- Activar/publicar esta respuesta solo con la página ya publicada y la
foto verificada en línea; no afirmar deploy antes de comprobarlo. Si el
admin quitó la foto guardando settings.site.doctorPhotoUrl en ''/null
explícito, la pública muestra iniciales (quitar explícito = iniciales,
sin resucitar la foto demo ni doctors.photo_url) y esta respuesta no
se activa. -->

### ¿Dónde está el consultorio?

Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro,
Guanajuato, Gto.

### ¿Cuál es el horario?

De lunes a viernes. El chequeo dura 40 minutos. Los horarios de inicio son
4:40 p. m., 5:20 p. m., 6:00 p. m., 6:40 p. m., 7:20 p. m. y 8:00 p. m. La
última cita inicia a las 8:00 p. m. y termina a las 8:40 p. m. Esos son los
horarios generales de consulta: no garantizan un lugar libre, porque la
disponibilidad de cada día se confirma en el sistema al momento de reservar.

### ¿Cómo agendo?

Elige el chequeo, el día y uno de los horarios que el sistema te muestre como
disponibles en el enlace de reservas, escribe por Messenger de la página, al
correo ginecologiaintegralgto@gmail.com o llama/escribe por WhatsApp al
[956 509 1964](tel:+529565091964) ([WhatsApp](https://wa.me/529565091964)).
La cita queda apartada solo
cuando el sistema te muestre la confirmación en pantalla; guárdala, porque
por ahora no se promete esa confirmación por correo.

### ¿Cuál es el teléfono, WhatsApp y correo de contacto?

Teléfono y WhatsApp: [956 509 1964](tel:+529565091964) ·
[escribir por WhatsApp](https://wa.me/529565091964). Es contacto directo
para atención humana; la automatización de citas es solo por Messenger.

Correo de contacto: ginecologiaintegralgto@gmail.com

### ¿Cómo cancelo o reagendo?

Usa el enlace personal de gestión que te mostró el sistema al confirmar,
escribe por Messenger o llama/escribe por WhatsApp al
[956 509 1964](tel:+529565091964) ([WhatsApp](https://wa.me/529565091964)).
El cambio o la cancelación quedan hechos cuando el sistema los confirma.

### ¿El precio de $1,200 MXN tiene fecha de término?

No. Es el precio permanente del chequeo ginecológico completo, sin fecha de
término.

### ¿Qué formas de pago aceptan?

Las formas de pago y si se requiere anticipo están por confirmar. Pregunta por
Messenger antes de agendar para recibir el dato correcto.

### ¿Qué hago si es una emergencia?

Llama al **911** o acude de inmediato al servicio de urgencias más cercano. El
Messenger del consultorio no atiende emergencias.

---

## 4. Respuestas rápidas para Messenger

> **Regla interna de disponibilidad:** QR-07 y QR-08 solo pueden enviarse con
> día, hora y opciones devueltos por el sistema ya con el espejo del
> calendario real conectado por OAuth y verificado. Mientras eso no ocurra,
> la disponibilidad de la demo es solo ejemplo, no real: no enviar esos
> textos con horarios de la demo a una paciente real, no ofrecer ningún
> horario concreto sin consultar el sistema y escalar para confirmación del
> consultorio por Messenger, correo o el contacto humano 956 509 1964
> (teléfono/WhatsApp visible). Nunca incluir nombres de pacientes ni
> presentar WhatsApp como canal automatizado: la automatización es solo por
> Messenger, sin WhatsApp Cloud API ni notificaciones por WhatsApp. Lo mismo
> aplica a QR-00, QR-01, QR-02, QR-05 y QR-11: mientras el espejo
> no esté conectado y los ocupados reales sincronizados, no prometer
> revisar ni mostrar horarios disponibles ni ofrecer horario concreto;
> pedir el día preferido y escalar para confirmación del consultorio.
>
> **Regla interna de correo:** Resend está en modo prueba, sin clave cargada
> ni dominio verificado. Ninguna respuesta rápida debe prometer confirmación,
> recordatorio, cancelación o reagenda por correo real, ni que el enlace
> personal llegará por correo; la constancia válida por ahora es la
> confirmación que el sistema muestra en pantalla. El correo de contacto
> `ginecologiaintegralgto@gmail.com` sí puede compartirse para contacto manual.

### Botones iniciales sugeridos

Usar etiquetas cortas para los botones de respuesta rápida:

| Botón | Acción |
| --- | --- |
| `Precio e incluye` | Enviar QR-01 |
| `Agendar chequeo` | Enviar QR-05 |
| `Ubicación` | Enviar QR-03 |
| `Horarios` | Enviar QR-04 |
| `Cancelar cita` | Enviar QR-10 |
| `Reagendar cita` | Enviar QR-11 |
| `Hablar con persona` | Enviar QR-16 y escalar |
| `Es emergencia` | Enviar QR-15 y escalar |

### QR-00 — Saludo inicial

> ¡Hola! Bienvenida a Ginecología Integral Gto. Te atendemos con la Dra. Blanca
> Carranza. Nuestro servicio principal es el chequeo ginecológico completo por
> $1,200 MXN. ¿Quieres conocer qué incluye o prefieres revisar horarios para
> agendar?

### QR-01 — Precio e inclusiones

> El chequeo ginecológico completo cuesta **$1,200 MXN** e incluye consulta,
> Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de
> mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico.
> ¿Quieres que revisemos un día para agendarlo?

### QR-02 — Solo preguntan el precio

> Cuesta **$1,200 MXN**. Incluye consulta, Papanicolaou, ultrasonido pélvico,
> ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico
> uterino y detección de cáncer ovárico. ¿Te ayudo a revisar horarios?

### QR-03 — Ubicación

> Estamos en **Plaza de la Paz número 20, consultorio 14, segundo piso, Col.
> Centro, Guanajuato, Gto.** ¿Quieres agendar tu chequeo?

### QR-04 — Horarios

> Consultamos de lunes a viernes. El chequeo dura 40 minutos y los horarios de
> inicio son 4:40 p. m., 5:20 p. m., 6:00 p. m., 6:40 p. m., 7:20 p. m. y
> 8:00 p. m. ¿Qué día prefieres?

### QR-05 — Quiere agendar

> ¡Perfecto! ¿Qué día de lunes a viernes te queda mejor? Consulto el sistema
> y te muestro únicamente los horarios que aparezcan disponibles.

### QR-06 — Pedir datos mínimos de reserva

> Para completar la reserva solo necesito los datos administrativos que pide el
> sistema. No compartas por aquí síntomas, resultados, documentos ni datos de
> tarjeta. En cuanto el sistema confirme, guarda la confirmación que te
> muestre en pantalla.

### QR-07 — Horario disponible según el sistema

> Para el **[día devuelto por el sistema]** tengo disponible a las
> **[hora devuelta por el sistema]**. ¿Quieres que continúe con la reserva en
> ese horario? Quedará apartado cuando el sistema te muestre la confirmación
> en pantalla.

### QR-08 — Horario ocupado

> Ese horario no está disponible. Las opciones que me muestra el sistema son
> **[opciones reales devueltas por el sistema]**. ¿Alguna te queda bien o
> prefieres revisar otro día?

### QR-09 — Cita confirmada

> ¡Listo! Tu cita quedó confirmada para el **[día y fecha] a las [hora]** con
> la Dra. Blanca Carranza, en Plaza de la Paz número 20, consultorio 14, segundo
> piso, Col. Centro, Guanajuato, Gto. Guarda la confirmación que te mostró
> el sistema y tu enlace personal por si necesitas cancelar o reagendar.
> ¡Te esperamos!

### QR-10 — Cancelar

> Claro. Puedes cancelar desde el enlace personal que te mostró el sistema
> al confirmar, o confirmarme por aquí que deseas cancelar. Cuando el
> sistema lo registre, te avisamos que quedó cancelada.

### QR-11 — Reagendar

> Claro. ¿Qué nuevo día prefieres? Reviso los horarios disponibles. El cambio
> quedará hecho cuando el sistema confirme la nueva fecha y hora.

### QR-12 — Precio permanente

> El chequeo cuesta $1,200 MXN y es su precio permanente, sin fecha de
> término. ¿Quieres que revisemos un día para agendarlo?

### QR-13 — Pago por confirmar

> El chequeo cuesta $1,200 MXN. Las formas de pago y si se requiere anticipo
> todavía están por confirmar; permíteme pasarlo con el consultorio para darte
> el dato correcto. Por seguridad, no compartas datos de tarjeta por Messenger.

### QR-14 — Cédula por confirmar

> Todavía no tengo confirmadas la cédula ni la formación de la doctora para
> compartirlas y no quiero darte información incorrecta. Permíteme pasarlo con
> el consultorio. Mientras
> tanto, te puedo ayudar por este Messenger, por nuestro correo de contacto
> ginecologiaintegralgto@gmail.com o en el teléfono/WhatsApp
> **956 509 1964**: [llamar](tel:+529565091964) ·
> [WhatsApp](https://wa.me/529565091964).

### QR-21 — Teléfono, WhatsApp y correo de contacto

> Puedes llamar o escribir por WhatsApp al **956 509 1964**:
> [llamar](tel:+529565091964) · [WhatsApp](https://wa.me/529565091964).
> Nuestro correo de contacto es **ginecologiaintegralgto@gmail.com** y por
> Messenger también te atendemos con gusto. ¿En qué te puedo ayudar?

### QR-22 — Foto de la doctora (solo con página publicada y verificada)

> Te atiende la **Dra. Blanca Carranza**. En nuestra página pública puedes ver
> su foto. ¿Quieres que te ayude a agendar tu chequeo de **$1,200 MXN**?

<!-- Regla interna: no enviar QR-22 hasta verificar en línea la página pública
publicada con la foto real visible. Antes de eso no afirmar publicación/deploy
ni dar URL no verificada; las 4 variantes optimizadas están en public/images/
y R2 es futuro, hoy sin servido desde R2. Si el admin quitó la foto
guardando settings.site.doctorPhotoUrl en ''/null explícito, la pública
muestra iniciales (quitar explícito = iniciales, sin resucitar la foto
demo ni doctors.photo_url) y QR-22 no se envía. La foto no confirma cédula ni
formación: eso se escala (QR-14). -->

### QR-15 — Emergencia

> Si es una emergencia, llama ahora al **911** o acude de inmediato al servicio
> de urgencias más cercano. No esperes respuesta por Messenger, porque este
> canal no atiende emergencias.

### QR-16 — Escalar a una persona

> ¡Claro! Paso tu conversación con una persona del consultorio para que te
> ayude directamente. Gracias por tu paciencia. También puedes llamar o
> escribir por WhatsApp al **956 509 1964**: [llamar](tel:+529565091964) ·
> [WhatsApp](https://wa.me/529565091964).

### QR-17 — Pregunta médica o síntomas

> Entiendo tu preocupación. Por Messenger no puedo diagnosticarte ni indicarte
> tratamiento. Paso tu caso con el consultorio. Si sientes que es una
> emergencia, llama al **911** o acude a urgencias de inmediato.

### QR-18 — Preparación o resultados por confirmar

> La preparación y la entrega de resultados debe confirmarlas directamente el
> consultorio para no darte una indicación incorrecta. Permíteme pasar tu
> pregunta.

### QR-19 — Otro servicio

> El servicio confirmado es el chequeo ginecológico completo por $1,200 MXN. Si
> buscas otro servicio, dime cuál y lo paso con el consultorio para confirmar
> si lo ofrecen y su precio.

### QR-20 — Cierre amable

> ¡Con gusto! Si necesitas agendar, cancelar o reagendar, escríbenos por aquí.
> Que tengas un excelente día.

---

## 5. Escalación obligatoria

Pausar la automatización y pasar la conversación a una persona cuando ocurra
cualquiera de estos casos:

- Posible emergencia o urgencia.
- Síntomas, dolor, sangrado, embarazo, dudas clínicas o interpretación de
  resultados.
- Preguntas sobre cédula, formación, especialidad, trayectoria, pagos,
  anticipo o facturación mientras sigan sin confirmar. La foto real de la
  doctora no es motivo de escalación por sí sola si la página pública ya está
  publicada y verificada (puede decirse que ahí está su foto); si no hay
  publicación verificada, no afirmarla. (El teléfono/WhatsApp 956 509 1964 y
  el correo de contacto ya
  están confirmados: responderlos directo, sin escalar; el número es
  contacto humano visible y la automatización sigue solo por Messenger.)
- Preparación para estudios o entrega de resultados sin confirmar.
- Otro servicio, precio o duración no incluidos en este documento.
- La persona pide hablar con alguien, presenta una queja o está molesta.
- Hay diferencia entre lo que dice la paciente y lo registrado en el sistema.
- La paciente pide un horario concreto y el sistema no responde, o el espejo
  OAuth del calendario real aún no está conectado/verificado (la
  disponibilidad demo es ejemplo, no real): no ofrecer horario concreto y
  escalar para confirmación por Messenger, correo o el contacto humano
  956 509 1964 (teléfono/WhatsApp visible), sin automatizar WhatsApp.
- La paciente pregunta quién ocupa un horario o pide datos de otra paciente:
  no revelar nombres ni motivos de ocupación; escalar sin confirmar identidad
  alguna.
- La paciente comparte información sensible: no repetirla, no pedir más y
  escalar conforme al procedimiento de privacidad del consultorio.

Mensaje de escalación:

> Gracias por tu mensaje. Para darte una respuesta correcta, paso tu caso con
> una persona del consultorio. En cuanto lo revisen, te responden por aquí.

---

## 6. Checklist antes de publicar o activar

- [ ] Confirmar cédula profesional y formación de la Dra. Blanca Carranza;
      hasta entonces no inventarlos ni deducirlos de su foto.
- [x] Foto real de la Dra. Blanca Carranza preparada para la página pública
      demo editable, con 4 variantes optimizadas en `public/images/`
      (`dra-blanca-carranza-720x880.webp`,
      `dra-blanca-carranza-900x1100.webp`,
      `dra-blanca-carranza-900x1100.jpg`,
      `dra-blanca-carranza-720x880.jpg`).
- [ ] Registrar el consentimiento de la Dra. Blanca Carranza para la foto
      en la página pública demo (hoy por registrar; sin registro no se
      publica y se muestran iniciales).
- [ ] Verificar publicación/deploy en línea de la página pública con la foto
      visible antes de que la recepcionista diga que la foto está en la
      página o comparta una URL; no afirmar deploy sin esa comprobación.
      Comprobar también el quitar explícito: con
      `settings.site.doctorPhotoUrl` en `''`/`null` explícito tras quitar
      la foto, la pública muestra **iniciales**, sin resucitar la foto
      demo ni caer a `doctors.photo_url`, y no se afirma foto visible.
- [ ] (Futuro, opcional) Migrar las 4 variantes de la foto a Cloudflare R2
      y actualizar esta KB; mientras tanto la fuente documentada es
      `public/images/`, hoy sin servido desde R2 y sin afirmar que ya están
      en R2.
- [x] Demo con `noindex,nofollow` verificado en código (`index.html`).
- [ ] Confirmar que el rebuild (`dist/index.html`) y la respuesta
      pública lo conserven, y cerrar la puerta de despliegue de
      `docs/DEPLOY.md` antes de compartir URL:
      despliegue Cloudflare gratis aún no hecho, wrangler no autenticado,
      smoke 14/14 histórico con puerta 15/15 pendiente, prueba assets/JWT
      antes de crear D1/R2/Worker, `APP_BASE_URL` solo tras URL real y
      `SESSION_SECRET` sin exponer.
- [x] Teléfono/WhatsApp confirmado y autorizado como contacto visible:
      956 509 1964 (`tel:+529565091964` · `https://wa.me/529565091964`);
      automatización solo por Messenger, sin WhatsApp Cloud API ni
      notificaciones por WhatsApp.
- [ ] Confirmar formas de pago, anticipo y facturación (KB-09).
- [ ] Confirmar preparación previa y entrega/tiempos de resultados (KB-12).
- [x] Correo de contacto confirmado: ginecologiaintegralgto@gmail.com (es de
      contacto manual, no remitente Resend).
- [ ] Resend: cargar la clave por el flujo seguro, verificar el dominio
      real de prueba. `reply_to` está retirado y solo se reintroduce con
      autorización explícita de Pandito (el correo de contacto nunca es
      remitente ni `reply_to`). Hasta entonces sigue en modo prueba
      y KB, FAQ y respuestas rápidas no deben prometer confirmación,
      recordatorio, cancelación ni reagenda por correo real.
- [ ] Cargar credenciales de las demás integraciones (Messenger sobre
      Ginecologia Integral Gto, page_id `1121622451045438`, con App
      Review; Turnstile con site key y secret **juntos**; DeepSeek ya
      tiene cuenta con saldo, falta cargar su clave por flujo seguro
      con autorización, IA apagada/en prueba, default
      `deepseek-flash`). Recordar: `configured` en el panel = puede
      operar, techo `configured_not_verified`, nunca "conectado" solo
      por credenciales.
- [ ] (Interno, no publicar) Antes de salir de demo, revisar los
      interruptores de `settings.automations`
      (`confirmation`/`reminder24h`/`reminder2h`, canales solo
      `email`/`messenger`; WhatsApp nunca canal) y confirmar el SW v6
      (`VERSION = 'v6'`) en el build verificado: admin/pública/manage/
      DeepSeek filtran pre-batch y despachan de inmediato, con el cron
      de 15 min de red, así que el primer aviso real no espera al cron.
      Hasta verificar un envío real de prueba, KB/FAQ/respuestas no
      prometen confirmación ni recordatorio por Messenger ni correo.
- [ ] (Interno admin, no publicar) Verificar mark-read (abrir hilo /
      `POST …/conversations/:id/mark-read` limpia no leídos sin reabrir
      cerradas) y validaciones de `settings.site` en servidor
      (`doctorPhotoUrl`/`messengerUrl`/`mapUrl` + alias, `400` si
      inválidos; tombstone de foto válido) antes de activar.
- [ ] Conectar por OAuth el espejo del calendario real de la doctora (aún no
      conectado en la demo; v1 solo `primary`), con la autorización
      **personal de ella** en la pantalla oficial de Google y **nunca**
      pidiéndole su contraseña en la plataforma ni por chat, y verificar,
      sin nombres de pacientes en pruebas ni registros de la KB, que la
      ocupación existente bloquea la disponibilidad: en particular, que
      una cita existente de 30 minutos con 10 minutos de separación —y
      también las de 40 minutos— bloquea por empalme cualquier chequeo de
      40 minutos que se cruce con ella o con su separación.
- [ ] Verificar que la disponibilidad demo esté identificada como ejemplo, no
      real, y que la recepcionista nunca ofrezca un horario concreto sin
      consultar el sistema con el espejo conectado y verificado.
- [ ] Completar la revisión legal/privacidad: aviso de privacidad en
      plantilla pendiente de revisión, sin cumplimiento normativo
      declarado hasta esa revisión.
- [ ] Verificar que el precio en el panel admin sea $1,200 MXN (permanente,
      sin fecha de término, editable en admin) y que KB, FAQ y respuestas
      rápidas coincidan con él.
- [ ] Verificar que los horarios cargados en el sistema sean lunes a viernes:
      16:40, 17:20, 18:00, 18:40, 19:20 y 20:00, con duración de 40 minutos.
- [ ] Probar en Messenger: chequeo de $1,200 permanente ofrecido primero,
      precio, ubicación, horario general lunes a viernes 16:40–20:00 (última
      cita 20:00), agenda sin ofrecer horario concreto sin consultar el
      sistema, horario ocupado sin nombres de pacientes, disponibilidad demo
      tratada como ejemplo y no como real, cancelación, reagenda, pago,
      cédula, teléfono/WhatsApp visible 956 509 1964 con enlaces
      `tel:+529565091964` y `https://wa.me/529565091964`, correo de contacto,
      automatización solo por Messenger sin robot ni notificaciones por
      WhatsApp, ausencia de promesa de correo automático real (Resend en
      modo prueba, sin clave ni dominio verificado), foto de la doctora solo
      afirmada con página publicada y verificada y foto visible —con
      quitar explícito (`settings.site.doctorPhotoUrl` en `''`/`null`) se
      muestran **iniciales**, sin resucitar la foto demo ni
      `doctors.photo_url`, y no se afirma la foto— (sin inventar cédula ni
      formación), pregunta médica y emergencia.
