# Base de conocimiento, FAQ y respuestas rápidas — Ginecología Integral Gto

> **Uso:** contenido listo para cargar en la base de conocimiento de PANDITO
> MEDICAL AI y para configurar respuestas rápidas de Facebook Messenger.
> **Idioma y tono:** español de México, amable, claro y breve. **Trato de usted siempre** (le, su, ¿me deja…?); nunca tú, tu ni te, en KB, respuestas rápidas, plantillas Messenger/correo y fallbacks.
> **Última actualización de datos:** 2026-12-15.
> **Estado actual (2026-12-15, interno): PRODUCCIÓN PRIVADA con candado**
> `MESSENGER_TEST_PSID`: la app vive en https://app.recepcionmedica.com
> (`APP_ENV=production`, `DEMO_MODE=false`, `noindex,nofollow` conservado),
> Messenger atiende solo a la persona del candado (Pandito) vía puente
> Zapier mientras Meta sigue en revisión, Resend está activo (dominio
> `citas.recepcionmedica.com` verificado, clave y remitente cargados),
> DeepSeek tiene clave cargada, el espejo de Google Calendar está
> conectado (bloquean ambos calendarios de la doctora) y la secretaria
> es Inés Carranza. **No abrir a pacientes ni quitar el candado** sin
> autorización expresa de Pandito; donde una nota interna vieja de este
> documento diga demo/modo prueba/sin clave/espejo no conectado, manda
> este estado.
> **Automatización:** solo Messenger + correo Resend; nada de WhatsApp Cloud API, cliente, plantillas ni
> notificaciones WhatsApp. **Página correcta (interno):** Ginecologia
> Integral Gto, page_id `1121622451045438`; datos de cualquier otra página
> parecida están descartados y no deben reintroducirse ni usarse. El teléfono/WhatsApp
> **956 509 1964** está confirmado y autorizado como contacto visible para
> atención humana: [llamar](tel:+19565091964) ·
> [WhatsApp](https://wa.me/19565091964). No es un canal de automatización:
> sin WhatsApp Cloud API, sin robot y sin notificaciones por WhatsApp. Los
> correos automáticos (Resend) están activos en producción privada:
> confirmación y recordatorios 24 h/2 h por correo y Messenger, con
> `reply_to` no usado (el correo de contacto no es remitente ni
> `reply_to`; `reply_to` está retirado hasta autorización explícita).
> DeepSeek (interno): cuenta a nombre de Pandito con saldo y clave
> cargada como secreto; la IA atiende solo la prueba controlada con
> candado, no público real. Estado del panel (interno):
> `configured` = puede operar, con techo `configured_not_verified`;
> nunca "conectado" solo por credenciales.
> **Automations/despacho (interno; no explicarlo a la paciente):**
> admin, reserva pública, manage público (cancelar/reagendar) y
> DeepSeek leen `settings.automations`, filtran pre-batch (el aviso
> apagado o fuera de canal ni nace `pending`) y despachan de inmediato
> tras el commit; el cron de 15 min es solo la red de seguridad. Eso
> en producción privada el despacho envía de verdad, pero Messenger
> solo a la persona del candado; en demo/contradicción caería a
> `test_logged` con cero salidas. Canales de `automations`: solo
> `email`/`messenger`; WhatsApp jamás es canal (un
> `channel: 'whatsapp'` guardado = ningún canal, fail-closed).
> Estado vigente: confirmación y recordatorios 24 h/2 h encendidos
> por correo y Messenger.
> **Service worker (interno):** SW **v6** en código
> (`VERSION = 'v6'`, `public/sw.js`); la foto de la doctora no se
> precachea (solo entra a caché runtime la variante pedida, con purga
> 401/403/404/410) y nunca se cachea `/api`, `/manage` ni `/admin`.
> La página de producción privada ya está desplegada; no afirmar
> apertura pública: sigue con candado y `noindex,nofollow`.
> **Foto de la doctora:** foto real de la Dra. Blanca Carranza Sánchez
> en la página de producción privada, con el **consentimiento por
> registrar** antes de cualquier apertura pública; **4 variantes**
> optimizadas en `public/images/` (`dra-blanca-carranza-720x880.webp`,
> `dra-blanca-carranza-900x1100.webp`, `dra-blanca-carranza-900x1100.jpg` y
> `dra-blanca-carranza-720x880.jpg`). Esto **no** afirma apertura
> pública: la página sigue privada con candado. A futuro los activos pueden
> migrarse a Cloudflare R2; hoy la fuente documentada es `public/images/`,
> **sin servido desde R2** y sin afirmar que ya estén en R2.
> **Quitar explícito = iniciales (interno):** si el admin quita la foto
> y guarda `settings.site.doctorPhotoUrl` en `''` o `null` explícito
> (tombstone), la pública muestra las **iniciales** de la doctora; no
> resucita la foto ni se cae a `doctors.photo_url` como respaldo,
> y **re-correr el seed tampoco la resucita** (el parche solo completa
> la clave ausente). En ese estado no debe decirse a la paciente que
> su foto está en la página.
> **Estado producción privada (interno; no decirlo a la paciente):**
> Worker/D1/R2 desplegados en Cloudflare, app en
> https://app.recepcionmedica.com con `APP_ENV=production` +
> `DEMO_MODE=false`, candado `MESSENGER_TEST_PSID` activo (solo
> Pandito; NO quitar sin su autorización), `noindex,nofollow`
> conservado hasta abrir al público y secretos solo por nombre, nunca
> valores. La plataforma/D1 es la fuente de verdad y el espejo de
> Google Calendar está **conectado**: bloquean ambos calendarios de la
> doctora, así que la disponibilidad que devuelve el sistema es la
> real de la prueba controlada, no ejemplo.
> **Privacidad (interno):** no se declara **cumplimiento normativo**
> alguno; el aviso de privacidad sigue **pendiente de revisión**
> profesional antes de abrir a pacientes reales. Nunca revelar
> nombres de pacientes (regla 12).

## 1. Reglas de uso para la recepcionista virtual

1. **Ofrecer primero el chequeo ginecológico completo de $1,200 MXN
   (precio permanente; es la primera oferta)** cuando la persona pregunte
   por servicios, precio o disponibilidad, o quiera agendar y no haya
   pedido otro servicio específico. Es el servicio principal confirmado (interno: es el que más
   se llena y el que más pide la gente; no usar eso como presión de cupos
   ante la paciente).
2. Responder solo con la información de este documento y con la disponibilidad
   real que devuelva el sistema de citas **con el espejo de Google
   conectado y los ocupados reales sincronizados** (reglas 9 y 10);
   nunca deducirla de la parrilla general.
3. **No inventar** formas de pago, anticipos,
   facturación, preparación para estudios, tiempos de entrega de resultados,
   otros servicios, otros precios ni políticas de cancelación. El
   teléfono/WhatsApp confirmado y publicable es **956 509 1964**
   (`tel:+19565091964` · `https://wa.me/19565091964`), solo como contacto
   visible para atención humana. El correo de contacto confirmado es
   `ginecologiaintegralgto@gmail.com`, **editable** en el editor de la
   página: es el único correo que puede compartirse, tal cual; si se
   edita ahí, manda el editado y hay que actualizar esta KB, la FAQ y
   las respuestas rápidas. Nunca es remitente de Resend ni `reply_to`.
4. **Precios distinguidos (Pandito, 2026-12-15):** paquete promoción /
   chequeo ginecológico completo **$1,200 MXN** primero en pregunta
   general; **consulta sola $1,000 MXN** solo si la piden o comparan.
   Nunca cruzarlos. De la consulta sola no inventar qué incluye,
   duración ni requisitos, ni atribuirle las inclusiones del paquete.
   No es servicio activado: si quiere agendarla, confirmar el precio y
   escalar al consultorio sin agendar el chequeo en silencio.
5. El precio del chequeo (**$1,200 MXN**) es **permanente y sin fecha de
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
9. **Espejo de Google conectado (regla interna).** La plataforma/D1 es
   la fuente de verdad y Google Calendar es espejo conectado: bloquean
   ambos calendarios de la doctora, así que la disponibilidad que
   devuelve el sistema ya descuenta la ocupación real. Nunca mencionar
   a la paciente el OAuth ni el calendario interno, ni revelar nombres
   o motivos de ocupación (regla 12). Si el sistema no responde o hay
   duda, no adivinar: escalar por Messenger, por el correo de contacto
   `ginecologiaintegralgto@gmail.com` o por el contacto humano
   **956 509 1964** (`tel:+19565091964` ·
   `https://wa.me/19565091964`), solo contacto visible: no afirmar que
   un robot atiende el WhatsApp ni prometer notificaciones por ese canal.
10. **Nunca ofrecer un horario concreto sin consultar el sistema** en ese
    momento: ni por la parrilla general, ni por una conversación
    anterior, ni porque un día “se ve libre”. Solo pueden ofrecerse los
    horarios concretos que el sistema —con el espejo conectado—
    devuelva como disponibles. Si el sistema no responde o hay duda,
    no adivinar: escalar.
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
15. **Correos automáticos activos en producción privada (regla interna;
    no mencionar Resend, la clave ni el dominio a la paciente).**
    Confirmación y recordatorios 24 h/2 h salen por correo y Messenger;
    el correo de la paciente es obligatorio para confirmar por
    Messenger y se guarda en su ficha. La constancia válida es la del
    sistema (folio + enlace personal de gestión), mostrada en pantalla
    y enviada por correo/Messenger; pedir guardarla y no afirmar que
    el correo ya salió hasta que el sistema lo registre. El correo de
    contacto `ginecologiaintegralgto@gmail.com` puede compartirse: es
    contacto manual, no el remitente automático, y `reply_to` no se
    usa. Mientras siga el candado, todo esto opera solo en la prueba
    controlada con Pandito; no invitar a pacientes ni compartir el
    enlace como apertura pública.
16. **Teléfono/WhatsApp visible; mensajería automatizada solo Messenger
    (+ correo Resend).** El número
    **956 509 1964** (`tel:+19565091964` ·
    `https://wa.me/19565091964`) está confirmado y autorizado para
    publicarse y compartirse cuando pidan teléfono, WhatsApp o hablar con
    una persona. Es solo contacto para atención humana: la mensajería
    automatizada opera solo por Messenger y el correo automatizado solo
    por Resend, sin
    WhatsApp Cloud API, sin cliente ni plantillas de WhatsApp, sin robot
    en WhatsApp y sin promesa de respuesta automática por ese canal.
17. **Foto real sí; cédula confirmada, formación no se inventa.** La foto
    real de la Dra. Blanca Carranza Sánchez está en la página de
    producción privada editable
    (4 variantes optimizadas en `public/images/`; R2 es una opción futura,
    hoy sin servido desde R2, no el estado actual documentado). La recepcionista **sí puede decir que la foto
    de la doctora está en la página pública solo si esa página ya se publicó y
    se verificó en línea**; mientras tanto no afirmar que está publicada o
    desplegada ni dar una URL no verificada. La foto no confirma cédula,
    formación, especialidad, universidad, años de experiencia ni trayectoria:
    esos datos siguen pendientes y, si preguntan, se escala sin inventar.
    Si el admin quitó la foto y guardó `settings.site.doctorPhotoUrl` en
    `''`/`null` explícito, la pública muestra **iniciales** (quitar
    explícito = iniciales): no resucita la foto ni se cae a
    `doctors.photo_url`, y la recepcionista no debe afirmar que la foto
    está en la página en ese estado. El **consentimiento está por
    registrar** antes de cualquier apertura pública: variantes
    **sin EXIF/GPS**, tombstone al quitar y producción privada con
    `noindex,nofollow` y candado. Cédula confirmada de la Dra. Blanca
    Carranza Sánchez: Céd. Prof. 979408, Céd. Esp. 3273113, SSG 7413;
    compartirla tal cual si la piden, sin agregar formación,
    universidad ni trayectoria no confirmadas.
18. **Ventana de 24 h de Messenger (regla interna).** Solo se responde
    por Messenger dentro de la **ventana de 24 h** desde el último
    mensaje entrante de la persona. Fuera de ventana no se envía ni se
    inventan tags para saltarla: se espera a que la persona escriba de
    nuevo o escala una persona del consultorio por un canal válido. No
    prometer respuesta automática fuera de esa ventana.
19. **Espejo Google conectado: solo intervalos (regla interna).** La
    plataforma/D1 es la fuente de verdad; Google Calendar es espejo
    conectado y bloquean ambos calendarios de la doctora. La lectura
    de ocupación es **solo intervalos ocupado/libre**, sin títulos,
    nombres de pacientes, asistentes, lugares ni descripciones. Nunca
    revelar nombres de pacientes ni motivos de ocupación (regla 12).
    La conexión la autorizó **personalmente la doctora** en la pantalla
    oficial de Google con su cuenta `ginecologiaintegralgto@gmail.com`:
    **nunca** se le pide su contraseña en la plataforma, por chat ni
    por ningún medio.
20. **DeepSeek en prueba controlada y minimización (regla interna).**
    Clave cargada como secreto; la IA atiende solo a la persona del
    candado, no público real. Minimización estricta: nunca
    expedientes, diagnósticos ni datos sensibles a DeepSeek, solo
    contexto operativo mínimo y nombre de pila para reservar.
21. **Automations y despacho inmediato (regla interna; no mencionar
    `automations`, jobs ni cron a la paciente).** Admin, reserva
    pública, manage público (cancelar/reagendar) y DeepSeek leen
    `settings.automations` del tenant, filtran pre-batch —confirmación
    y recordatorios apagados o fuera de canal ni nacen `pending`— y
    despachan de inmediato tras el commit, acotado a la cita; el cron
    (cada 5 min; en vivo */15 hasta desplegar el nuevo) es la red de
    seguridad, no el camino principal.
    Cancelación y reagendado son transaccionales sin interruptor (solo
    los frenan consentimiento/canal; los recordatorios del reagendado
    sí se filtran). Canales válidos: solo `email`/`messenger`; WhatsApp
    jamás es canal de automatización y un canal guardado fuera de esos
    es ningún canal (fail-closed). Estado vigente: confirmación y
    recordatorios 24 h/2 h por correo y Messenger, enviando de verdad
    en producción privada pero Messenger solo a la persona del candado
    (reglas 15 y 16). El aviso permitido sale de inmediato tras el
    commit; no prometer tiempos exactos de entrega.

### Datos confirmados

| Dato | Valor confirmado |
| --- | --- |
| Consultorio | Ginecología Integral Gto |
| Página de Facebook (interno) | Ginecologia Integral Gto, page_id `1121622451045438`; única página con automatización de Messenger prevista, datos de otra página parecida descartados |
| Doctora | Dra. Blanca Carranza Sánchez (Ginecología y Obstetricia; Céd. Prof. 979408, Céd. Esp. 3273113, SSG 7413) |
| Foto de la doctora (interno) | Foto real en la página de producción privada, **consentimiento por registrar** antes de abrir al público; 4 variantes optimizadas en `public/images/` (`dra-blanca-carranza-720x880.webp`, `dra-blanca-carranza-900x1100.webp`, `dra-blanca-carranza-900x1100.jpg`, `dra-blanca-carranza-720x880.jpg`). No afirmar apertura pública (sigue candado + `noindex,nofollow`); migración a R2 solo como futuro, hoy sin servido desde R2; quitar explícito = iniciales: si el admin quita la foto y guarda `settings.site.doctorPhotoUrl` en `''`/`null` explícito, la pública muestra **iniciales**, sin resucitar la foto ni caer a `doctors.photo_url` |
| Servicio principal | Chequeo ginecológico completo |
| Precio | $1,200 MXN, permanente, sin fecha de término; editable en el panel admin |
| Dirección | Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto. |
| Días de consulta | Lunes a viernes |
| Horarios de inicio | 16:40, 17:20, 18:00, 18:40, 19:20 y 20:00 (4:40 p. m. a 8:00 p. m.) |
| Duración del chequeo | 40 minutos |
| Lugares por día | Máximo 6 en la parrilla general; no implica que estén libres |
| Última cita | Inicia 20:00 (8:00 p. m.) y termina 20:40 (8:40 p. m.) |
| Teléfono/WhatsApp de contacto | 956 509 1964 — confirmado y autorizado como contacto visible para atención humana |
| Enlace telefónico | tel:+19565091964 |
| Enlace WhatsApp | https://wa.me/19565091964 |
| Canal de automatización | Solo Messenger (puente Zapier, candado activo) + correo Resend activo; sin WhatsApp Cloud API, cliente, plantillas, robot ni notificaciones por WhatsApp |
| Correo de contacto | ginecologiaintegralgto@gmail.com |
| Correo de contacto (nota interna) | Editable en el editor de la página; si cambia, actualizar KB/FAQ/respuestas; nunca remitente de Resend ni `reply_to` (`reply_to` retirado hasta autorización explícita) |
| Correos automáticos (interno, no publicar) | Resend activo: dominio `citas.recepcionmedica.com` verificado, clave y remitente cargados, `reply_to` no usado; confirmación y recordatorios 24 h/2 h por correo y Messenger en la prueba controlada. DeepSeek con clave cargada; IA solo con candado, no público real |
| Automations/despacho (interno, no publicar) | Admin/pública/manage/DeepSeek leen `settings.automations`, filtran pre-batch y despachan de inmediato; cron = red. Canales solo `email`/`messenger`, WhatsApp jamás canal. Confirmación + recordatorios 24 h/2 h por correo y Messenger; Messenger solo a la persona del candado |
| Service worker (interno, no publicar) | SW v6 en código (`VERSION = 'v6'`, `public/sw.js`): foto no precacheada (runtime solo la variante pedida, purga 401/403/404/410), sin caché de `/api`/`/manage`/`/admin` ni chunks lazy del panel en precache. No afirma despliegue ni URL activa |
| Disponibilidad real | Solo la que devuelva el sistema al consultarlo, con el espejo conectado y ambos calendarios bloqueando; nunca deducirla de la parrilla general |
| Estado del espejo (interno, no publicar) | Plataforma/D1 = fuente de verdad; espejo de Google **conectado**, bloquean ambos calendarios de la doctora y las citas nuevas se copian a Google |
| Estado producción privada (interno, no publicar) | Desplegado en Cloudflare: https://app.recepcionmedica.com, `APP_ENV=production`, `DEMO_MODE=false`, candado `MESSENGER_TEST_PSID` activo (solo Pandito), `noindex,nofollow` conservado, Meta en revisión con puente Zapier; NO abrir a pacientes sin autorización de Pandito |

### Datos pendientes de confirmar — no publicar como hechos

- Formación, universidad, años de experiencia y trayectoria de la Dra.
  Blanca Carranza Sánchez: no inventar ninguno de estos datos a partir
  de la foto ni de páginas con nombres parecidos; escalar si preguntan.
  La cédula sí está confirmada (Céd. Prof. 979408, Céd. Esp. 3273113,
  SSG 7413) y se comparte tal cual.
- Registro del consentimiento de la Dra. Blanca Carranza Sánchez para
  su foto real (hoy **por registrar**; registrarlo antes de cualquier
  apertura pública). La foto ya está en la página de producción
  privada con sus 4 variantes en `public/images/`; la migración a
  Cloudflare R2 es futura y opcional, hoy sin servido desde R2. Si el
  admin quitó la foto guardando `settings.site.doctorPhotoUrl` en
  `''`/`null` explícito, la pública muestra **iniciales** (quitar
  explícito = iniciales) y no resucita la foto ni `doctors.photo_url`;
  no afirmar foto visible en ese estado.
- Apertura pública pendiente (interno): producción privada con candado
  `MESSENGER_TEST_PSID` y `noindex,nofollow`; quitar candado/noindex y
  abrir a pacientes exige autorización expresa de Pandito y cerrar el
  checklist de producción. Meta sigue en revisión; Messenger opera
  por el puente Zapier solo con la persona del candado.
- Formas de pago, anticipo y facturación (KB-09): escalar, no inventar.
- Preparación previa para los estudios y entrega/tiempos de resultados
  (KB-12): escalar, no dar indicaciones clínicas sin confirmar.
- App Review de Meta sigue en revisión: Messenger opera por el puente
  Zapier autorizado, solo con la persona del candado, sobre la página
  Ginecologia Integral Gto (page_id `1121622451045438`). Turnstile con
  site key + secret juntos y DeepSeek con clave cargada, ya en el
  Worker por flujo seguro. En el panel, `configured` = puede operar
  con techo `configured_not_verified`; nunca "conectado" solo por
  credenciales.
- Resend activo (dominio verificado, clave y remitente cargados;
  `reply_to` no se usa y el correo de contacto no es remitente ni
  `reply_to`): verificar entrega real en la prueba controlada antes
  de prometer correo a pacientes al abrir.
- Espejo de Google conectado con autorización personal de la doctora
  en la pantalla oficial de Google (nunca pedirle su contraseña):
  bloquean ambos calendarios; las citas existentes (muchas de 30
  minutos con 10 de separación y algunas de 40) bloquean por empalme
  cualquier chequeo de 40 minutos que se cruce, sin exponer nombres
  de pacientes.
- Revisión legal/privacidad antes de publicar o usar datos reales: el
  aviso de privacidad es una **plantilla pendiente de revisión** y no
  se declara cumplimiento normativo alguno.

El precio de $1,200 MXN **no** está pendiente: es permanente, sin fecha de
término, y editable en el panel admin. El teléfono/WhatsApp
(**956 509 1964**, `tel:+19565091964` · `https://wa.me/19565091964`)
tampoco está pendiente: está confirmado y autorizado como contacto visible
para atención humana, mientras la automatización sigue solo por Messenger.
El correo de contacto (`ginecologiaintegralgto@gmail.com`) tampoco está
pendiente: está confirmado y puede compartirse con las pacientes. Ojo
interno: ese correo es de contacto,
**no** el remitente de Resend. Resend está activo en producción
privada (dominio verificado, clave y remitente cargados): confirmación
y recordatorios salen por correo y Messenger solo en la prueba
controlada con candado, sin abrir a pacientes todavía.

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
- `is_active`: `1`, salvo KB-18: cargarla con `is_active`: `0` hasta
  registrar el consentimiento de la foto y abrir al público, porque su
  respuesta afirma que la foto está en la página pública. KB-08 no se
  carga por separado, según su nota interna.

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
> cáncer cérvico uterino y detección de cáncer ovárico. ¿Quiere que revisemos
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
> Centro, Guanajuato, Gto.** ¿Quiere que le ayude a agendar su chequeo?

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
> las **8:40 p. m.** ¿Qué día le gustaría revisar?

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

> ¡Claro! Puede agendar su chequeo ginecológico completo desde el enlace de
> reservas o decirme por aquí qué día prefiere y revisamos los horarios
> disponibles. La cita queda apartada cuando el sistema le muestre la
> confirmación en pantalla; guárdela. ¿Qué día le queda mejor?

- **Regla interna:** Ofrecer primero el chequeo de $1,200 MXN (precio
  permanente). Pedir solo los datos administrativos mínimos del flujo.
  No pedir síntomas, antecedentes, resultados ni documentos por Messenger. No
  decir “ya quedó” hasta recibir confirmación del sistema y no ofrecer un
  horario concreto sin consultarlo: la disponibilidad sale del sistema
  con el espejo de Google conectado (ambos calendarios bloquean). La
  confirmación y los recordatorios salen por correo y Messenger en la
  prueba controlada; el correo de la paciente es obligatorio para
  confirmar por Messenger.

### KB-04 — Disponibilidad y horario ocupado

- **Categoría:** Citas
- **Título:** Disponibilidad de horarios
- **Pregunta:** ¿Tienen disponibilidad en este horario?
- **Etiquetas:** `["disponibilidad","libre","ocupado","horario","lugar"]`
- **Orden:** 31
- **Respuesta para la paciente:**

> Con gusto lo reviso. La disponibilidad cambia conforme se confirman las
> citas, así que primero consulto el sistema para no ofrecerle un horario que
> ya esté ocupado. ¿Qué día y hora prefiere?

- **Regla interna:** Nunca ofrecer un horario concreto sin consultar el
  sistema en ese momento. El calendario real de la doctora ya tiene
  ocupación, así que la parrilla lunes a viernes 16:40–20:00 (última cita
  20:00) no garantiza lugares libres. El espejo de Google está
  conectado y ambos calendarios bloquean: ofrecer solo horarios que el
  sistema devuelva, sin mencionar OAuth/calendario interno a la
  paciente. Las citas existentes —frecuentemente de 30 minutos con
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

> ✅ Su cita queda confirmada cuando el sistema le muestra la constancia
> con paciente, servicio, doctora, fecha, hora, dirección y folio;
> guárdela. También le llega por correo y Messenger.
>
> 📌 Requisitos para su estudio, por favor:
> 🚫🩸 No venir menstruando
> 🚫🧴 No lavado vaginal
> 🚫💑 No relaciones sexuales 48 horas antes
> 🚫💊 No crema ni óvulos vaginales
>
> Si no ve la constancia, no dé por apartado el horario y escríbanos por
> aquí.

- **Regla interna:** No confirmar manualmente una cita que el sistema no haya
  registrado. Si hay discrepancia entre el mensaje y el sistema, escalar.
  No afirmar que el correo ya salió hasta que el sistema lo registre.

### KB-06 — Cancelar una cita

- **Categoría:** Citas
- **Título:** Cómo cancelar una cita
- **Pregunta:** ¿Cómo cancelo mi cita?
- **Etiquetas:** `["cancelar","cancelacion","no podre ir"]`
- **Orden:** 40
- **Respuesta para la paciente:**

> Claro, le ayudo. Puede cancelar desde el enlace personal de gestión que
> le mostró el sistema al confirmar, o decirme por aquí que necesita
> cancelar. En cuanto el sistema lo registre, le confirmamos la
> cancelación. Si puede, avísenos lo antes posible para liberar el lugar.

- **Regla interna:** No inventar plazo mínimo, cargos, penalizaciones ni
  reembolsos. La cancelación solo está hecha cuando el sistema la registra.

### KB-07 — Reagendar una cita

- **Categoría:** Citas
- **Título:** Cómo reagendar una cita
- **Pregunta:** ¿Cómo cambio la fecha u hora de mi cita?
- **Etiquetas:** `["reagendar","cambiar","mover","otra fecha","otro horario"]`
- **Orden:** 41
- **Respuesta para la paciente:**

> ¡Claro! Puede reagendar desde el enlace personal de gestión que le
> mostró el sistema al confirmar, o decirme por aquí qué nuevo día prefiere
> y revisamos la disponibilidad. El cambio queda hecho cuando el sistema le
> confirme la nueva fecha y hora.

- **Regla interna:** No cancelar la cita anterior ni prometer la nueva hasta
  que el sistema confirme el cambio. Tampoco ofrecer un horario concreto de
  reagenda sin consultar el sistema (espejo de Google conectado, ambos
  calendarios bloquean); las citas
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
> permanente, sin fecha de término. ¿Quiere que revisemos los horarios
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
> pago ni si se requiere anticipo, así que permítame pasarlo con el consultorio
> para que le den el dato correcto antes de agendar.

- **Regla interna:** Escalar. No afirmar que se acepta efectivo, tarjeta,
  transferencia, meses sin intereses, anticipo o facturación hasta confirmarlo.
  Nunca pedir datos de tarjeta por Messenger.

### KB-10 — Cédula profesional y formación

- **Categoría:** Consultorio
- **Título:** Cédula profesional confirmada; formación por confirmar
- **Pregunta:** ¿Cuál es la cédula profesional y la formación de la doctora?
- **Etiquetas:** `["cedula","profesional","formacion","especialidad","trayectoria","doctora","blanca carranza"]`
- **Orden:** 70
- **Respuesta para la paciente:**

> La atención es con la **Dra. Blanca Carranza Sánchez**, Ginecología y
> Obstetricia. Su cédula profesional es **979408**, cédula de
> especialidad **3273113** y registro SSG **7413**. ¿Quiere que le ayude
> a agendar su chequeo?

- **Regla interna:** Compartir la cédula tal cual. Nunca inventar
  formación, universidad, años de experiencia o trayectoria de otra
  persona con nombre parecido, ni deducirlos de la foto; eso se escala.

### KB-18 — Foto de la doctora en la página pública

- **Categoría:** Consultorio
- **Título:** Foto real de la Dra. Blanca Carranza
- **Pregunta:** ¿Puedo ver una foto de la doctora? ¿Quién me va a atender?
- **Etiquetas:** `["foto","doctora","blanca carranza","quien atiende","pagina"]`
- **Orden:** 72
- **Respuesta para la paciente (solo con la página ya publicada y verificada):**

> Le atiende la **Dra. Blanca Carranza**. En nuestra página pública puede ver
> su foto. ¿Quiere que le ayude a agendar su chequeo ginecológico completo
> de **$1,200 MXN**?

- **Regla interna:** La foto real está en la página de producción
  privada, con el **consentimiento por registrar** antes de abrir al
  público, con 4 variantes optimizadas en `public/images/`
  (`dra-blanca-carranza-720x880.webp`, `dra-blanca-carranza-900x1100.webp`,
  `dra-blanca-carranza-900x1100.jpg` y `dra-blanca-carranza-720x880.jpg`);
  R2 es futuro, hoy sin servido desde R2. Enviar la respuesta anterior
  **solo** en la prueba controlada o ya con apertura pública
  autorizada; no invitar a pacientes mientras siga el candado.
  Quitar explícito = iniciales: si el admin quitó la foto y guardó
  `settings.site.doctorPhotoUrl` en `''`/`null` explícito, la pública
  muestra las **iniciales**, sin resucitar la foto ni caer a
  `doctors.photo_url`; en ese estado no enviar la respuesta de foto ni
  decir que está en la página. La foto no autoriza afirmar formación
  ni trayectoria; la cédula confirmada va en KB-10.

### KB-11 — Teléfono, WhatsApp y correo de contacto

- **Categoría:** Contacto
- **Título:** Teléfono/WhatsApp y correo de contacto confirmados
- **Pregunta:** ¿Cuál es su teléfono, WhatsApp o correo?
- **Etiquetas:** `["telefono","whatsapp","correo","contacto","llamar","email"]`
- **Orden:** 71
- **Respuesta para la paciente:**

> Puede llamar o escribir por WhatsApp a la Dra. Blanca Carranza al
> **956 509 1964**: [llamar](tel:+19565091964) ·
> [WhatsApp](https://wa.me/19565091964). Nuestro correo de contacto es
> **ginecologiaintegralgto@gmail.com** y por Messenger también le atendemos
> con gusto. ¿En qué le puedo ayudar?

- **Regla interna:** El teléfono/WhatsApp **956 509 1964**
  (`tel:+19565091964` · `https://wa.me/19565091964`) está confirmado y
  autorizado como contacto visible para atención humana; compartirlo si
  piden teléfono, WhatsApp o hablar con una persona. La automatización
  sigue solo por Messenger: sin WhatsApp Cloud API, sin robot y sin
  notificaciones por WhatsApp. El correo de contacto confirmado es
  `ginecologiaintegralgto@gmail.com` y puede compartirse tal cual; es correo
  de contacto manual **editable** en el editor de la página (si cambia,
  actualizar KB/FAQ/respuestas), nunca remitente de Resend ni
  `reply_to` (`reply_to` retirado hasta autorización explícita). Resend
  está activo en producción privada: confirmación y recordatorios por
  correo y Messenger solo en la prueba controlada con candado.
  No usar teléfonos o correos de páginas con nombres parecidos.

### KB-12 — Requisitos del estudio y resultados

- **Categoría:** Servicios
- **Título:** Requisitos del estudio; entrega de resultados por confirmar
- **Pregunta:** ¿Necesito alguna preparación? ¿Cuándo entregan resultados?
- **Etiquetas:** `["preparacion","resultados","papanicolaou","ultrasonido","ayuno"]`
- **Orden:** 80
- **Respuesta para la paciente:**

> 📌 Requisitos para su estudio, por favor:
> 🚫🩸 No venir menstruando
> 🚫🧴 No lavado vaginal
> 🚫💑 No relaciones sexuales 48 horas antes
> 🚫💊 No crema ni óvulos vaginales
>
> La entrega de resultados la confirma directamente el consultorio;
> permítame pasar su pregunta para que le respondan con la indicación
> adecuada.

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
> uterino y detección de cáncer ovárico. Si busca otro servicio, dígame cuál y
> lo paso con el consultorio para que le confirmen si lo ofrecen y su precio.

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

> Entiendo su preocupación. Por Messenger no puedo darle un diagnóstico ni indicarle
> un tratamiento. Voy a pasar su caso con el consultorio para que una persona
> le oriente. Si siente que es una emergencia, llame al **911** o acuda de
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

> Si es una emergencia, por favor llame ahora al **911** o acuda de inmediato
> al servicio de urgencias más cercano. No espere respuesta por Messenger,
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

> ¡Claro! Paso su conversación con una persona del consultorio. Gracias por su
> paciencia; en cuanto revisen su mensaje le responden por aquí. También
> puede llamar o escribir por WhatsApp al **956 509 1964**:
> [llamar](tel:+19565091964) · [WhatsApp](https://wa.me/19565091964).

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
> desde las 4:40 p. m. y la última a las 8:00 p. m. Puede dejarme su pregunta
> o el día que prefiere para su chequeo y le ayudamos a revisar la
> disponibilidad. Si es una emergencia, llame al **911** o acuda a urgencias.

- **Regla interna:** No prometer respuesta inmediata fuera de horario. El
  horario de respuesta de Messenger está por confirmar y puede diferir del
  horario de consulta.

---

## 3. FAQ pública breve

Esta versión sirve para el sitio. No incluir las reglas internas.
Estado: producción privada con candado; el espejo de Google está
conectado (ambos calendarios bloquean) y Resend activo, así que la
disponibilidad y la confirmación por correo/Messenger son las reales
de la prueba controlada, sin abrir a pacientes todavía. El
teléfono/WhatsApp 956 509 1964 es contacto visible autorizado para
atención humana; la automatización es solo por Messenger. La foto
real de la Dra. Blanca Carranza Sánchez está en la página privada (4
variantes en `public/images/`; R2 solo como futuro), con el
consentimiento por registrar antes de abrir al público.

### ¿Cuánto cuesta el chequeo ginecológico completo y qué incluye?

Cuesta **$1,200 MXN** con la Dra. Blanca Carranza. Incluye consulta,
Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas,
detección de cáncer cérvico uterino y detección de cáncer ovárico.

### ¿Quién me atiende? ¿Puedo ver su foto?

Le atiende la Dra. Blanca Carranza Sánchez. Su foto real está en esta página.
<!-- Si el admin quitó la foto guardando settings.site.doctorPhotoUrl
en ''/null explícito, la pública muestra iniciales (quitar explícito =
iniciales, sin resucitar la foto ni doctors.photo_url) y esta respuesta
no se activa. Apertura pública solo con autorización de Pandito. -->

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

Elija el chequeo, el día y uno de los horarios que el sistema le muestre como
disponibles en el enlace de reservas, escriba por Messenger de la página, al
correo ginecologiaintegralgto@gmail.com o llame/escriba por WhatsApp al
[956 509 1964](tel:+19565091964) ([WhatsApp](https://wa.me/19565091964)).
La cita queda apartada solo
cuando el sistema le muestre la constancia en pantalla con su folio y
su enlace personal de gestión; guárdela. También le llega por correo y
Messenger.

### ¿Cuál es el teléfono, WhatsApp y correo de contacto?

Teléfono y WhatsApp: [956 509 1964](tel:+19565091964) ·
[escribir por WhatsApp](https://wa.me/19565091964). Es contacto directo
para atención humana; la automatización de citas es solo por Messenger.

Correo de contacto: ginecologiaintegralgto@gmail.com

### ¿Cómo cancelo o reagendo?

Use el enlace personal de gestión que le mostró el sistema al confirmar,
escriba por Messenger o llame/escriba por WhatsApp al
[956 509 1964](tel:+19565091964) ([WhatsApp](https://wa.me/19565091964)).
El cambio o la cancelación quedan hechos cuando el sistema los confirma.

### ¿El precio de $1,200 MXN tiene fecha de término?

No. Es el precio permanente del chequeo ginecológico completo, sin fecha de
término.

### ¿Qué formas de pago aceptan?

Las formas de pago y si se requiere anticipo están por confirmar. Pregunte por
Messenger antes de agendar para recibir el dato correcto.

### ¿Qué hago si es una emergencia?

Llame al **911** o acuda de inmediato al servicio de urgencias más cercano. El
Messenger del consultorio no atiende emergencias.

---

## 4. Respuestas rápidas para Messenger

> **Regla interna de disponibilidad:** QR-07 y QR-08 solo pueden enviarse con
> día, hora y opciones devueltos por el sistema, con el espejo de
> Google conectado y ambos calendarios bloqueando. Nunca ofrecer un
> horario concreto sin consultar el sistema, incluir nombres de
> pacientes ni presentar WhatsApp como canal automatizado: la
> automatización es solo por Messenger, sin WhatsApp Cloud API ni
> notificaciones por WhatsApp. Mientras siga el candado, todo opera
> solo en la prueba controlada con Pandito.
>
> **Regla interna de correo:** Resend está activo en producción
> privada. La constancia válida es la del sistema (folio + enlace
> personal), en pantalla y por correo/Messenger; no afirmar que el
> correo ya salió hasta que el sistema lo registre. El correo de
> contacto `ginecologiaintegralgto@gmail.com` puede compartirse para
> contacto manual; nunca es remitente ni `reply_to`.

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

> ¡Hola! Bienvenida a Ginecología Integral Gto. Le atendemos con la Dra. Blanca
> Carranza. Nuestro servicio principal es el chequeo ginecológico completo por
> $1,200 MXN. ¿Quiere conocer qué incluye o prefiere revisar horarios para
> agendar?

### QR-01 — Precio e inclusiones

> El chequeo ginecológico completo cuesta **$1,200 MXN** e incluye consulta,
> Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de
> mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico.
> ¿Quiere que revisemos un día para agendarlo?

### QR-02 — Solo preguntan el precio

> Cuesta **$1,200 MXN**. Incluye consulta, Papanicolaou, ultrasonido pélvico,
> ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico
> uterino y detección de cáncer ovárico. ¿Le ayudo a revisar horarios?

### QR-03 — Ubicación

> Estamos en **Plaza de la Paz número 20, consultorio 14, segundo piso, Col.
> Centro, Guanajuato, Gto.** ¿Quiere agendar su chequeo?

### QR-04 — Horarios

> Consultamos de lunes a viernes. El chequeo dura 40 minutos y los horarios de
> inicio son 4:40 p. m., 5:20 p. m., 6:00 p. m., 6:40 p. m., 7:20 p. m. y
> 8:00 p. m. ¿Qué día prefiere?

### QR-05 — Quiere agendar

> ¡Perfecto! ¿Qué día de lunes a viernes le queda mejor? Consulto el sistema
> y le muestro únicamente los horarios que aparezcan disponibles.

### QR-06 — Pedir datos mínimos de reserva

> Para completar la reserva solo necesito los datos administrativos que pide el
> sistema. No comparta por aquí síntomas, resultados, documentos ni datos de
> tarjeta. En cuanto el sistema confirme, guarde la confirmación que le
> muestre en pantalla.

### QR-07 — Horario disponible según el sistema

> Para el **[día devuelto por el sistema]** tengo disponible a las
> **[hora devuelta por el sistema]**. ¿Quiere que continúe con la reserva en
> ese horario? Quedará apartado cuando el sistema le muestre la confirmación
> en pantalla.

### QR-08 — Horario ocupado

> Ese horario no está disponible. Las opciones que me muestra el sistema son
> **[opciones reales devueltas por el sistema]**. ¿Alguna le queda bien o
> prefiere revisar otro día?

### QR-09 — Cita confirmada

> ✅ ¡Listo! Su cita quedó reservada 😊
>
> 👩 Paciente: **[nombre]**
> 🩺 Servicio: **[servicio]**
> 👩‍⚕️ Doctora: Dra. Blanca Carranza
> 📅 Fecha: **[día y fecha]**
> 🕐 Hora: **[hora]**
> 📍 Dirección: Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto.
> 🎟️ Folio: **[folio]**
>
> 📌 Requisitos para su estudio, por favor:
> 🚫🩸 No venir menstruando
> 🚫🧴 No lavado vaginal
> 🚫💑 No relaciones sexuales 48 horas antes
> 🚫💊 No crema ni óvulos vaginales
>
> 💬 ¿Necesita cancelar o reagendar? Escríbanos por Messenger y le
> ayudamos 😊
>
> ¡Le esperamos! 🌸

### QR-10 — Cancelar

> Claro. Puede cancelar desde el enlace personal que le mostró el sistema
> al confirmar, o confirmarme por aquí que desea cancelar. Cuando el
> sistema lo registre, le avisamos que quedó cancelada.

### QR-11 — Reagendar

> Claro. ¿Qué nuevo día prefiere? Reviso los horarios disponibles. El cambio
> quedará hecho cuando el sistema confirme la nueva fecha y hora.

### QR-12 — Precio permanente

> El chequeo cuesta $1,200 MXN y es su precio permanente, sin fecha de
> término. ¿Quiere que revisemos un día para agendarlo?

### QR-13 — Pago por confirmar

> El chequeo cuesta $1,200 MXN. Las formas de pago y si se requiere anticipo
> todavía están por confirmar; permítame pasarlo con el consultorio para darle
> el dato correcto. Por seguridad, no comparta datos de tarjeta por Messenger.

### QR-14 — Cédula confirmada

> La atención es con la Dra. Blanca Carranza Sánchez, Ginecología y
> Obstetricia. Su cédula profesional es **979408**, cédula de
> especialidad **3273113** y registro SSG **7413**. ¿Le ayudo a agendar
> su chequeo?

### QR-21 — Teléfono, WhatsApp y correo de contacto

> Puede llamar o escribir por WhatsApp al **956 509 1964**:
> [llamar](tel:+19565091964) · [WhatsApp](https://wa.me/19565091964).
> Nuestro correo de contacto es **ginecologiaintegralgto@gmail.com** y por
> Messenger también le atendemos con gusto. ¿En qué le puedo ayudar?

### QR-22 — Foto de la doctora

> Le atiende la **Dra. Blanca Carranza Sánchez**. En nuestra página puede ver
> su foto. ¿Quiere que le ayude a agendar su chequeo de **$1,200 MXN**?

<!-- Regla interna: foto en la página de producción privada; enviar
solo en la prueba controlada o ya con apertura pública autorizada.
Si el admin quitó la foto guardando settings.site.doctorPhotoUrl en
''/null explícito, la pública muestra iniciales (quitar explícito =
iniciales, sin resucitar la foto ni doctors.photo_url) y QR-22 no se
envía. La cédula confirmada va en QR-14; formación no se inventa. -->

### QR-15 — Emergencia

> Si es una emergencia, llame ahora al **911** o acuda de inmediato al servicio
> de urgencias más cercano. No espere respuesta por Messenger ni por
> WhatsApp, porque esos canales no atienden emergencias.

### QR-16 — Escalar a una persona

> ¡Claro! Paso su conversación con una persona del consultorio para que le
> ayude directamente. Gracias por su paciencia. También puede llamar o
> escribir por WhatsApp al **956 509 1964**: [llamar](tel:+19565091964) ·
> [WhatsApp](https://wa.me/19565091964).

### QR-17 — Pregunta médica o síntomas

> Entiendo su preocupación. Por Messenger no puedo darle un diagnóstico ni indicarle
> tratamiento. Paso su caso con el consultorio. Si siente que es una
> emergencia, llame al **911** o acuda a urgencias de inmediato.

### QR-18 — Requisitos del estudio o resultados

> 📌 Requisitos para su estudio, por favor:
> 🚫🩸 No venir menstruando
> 🚫🧴 No lavado vaginal
> 🚫💑 No relaciones sexuales 48 horas antes
> 🚫💊 No crema ni óvulos vaginales
>
> La entrega de resultados la confirma directamente el consultorio;
> permítame pasar su pregunta.

### QR-19 — Otro servicio

> El servicio confirmado es el chequeo ginecológico completo por $1,200 MXN. Si
> busca otro servicio, dígame cuál y lo paso con el consultorio para confirmar
> si lo ofrecen y su precio.

### QR-20 — Cierre amable

> ¡Con gusto! Si necesita agendar, cancelar o reagendar, escríbanos por aquí.
> Que tenga un excelente día.

---

## 5. Escalación obligatoria

Pausar la automatización y pasar la conversación a una persona cuando ocurra
cualquiera de estos casos:

- Posible emergencia o urgencia.
- Síntomas, dolor, sangrado, embarazo, dudas clínicas o interpretación de
  resultados.
- Preguntas sobre formación, trayectoria, pagos, anticipo o
  facturación mientras sigan sin confirmar (la cédula confirmada se
  responde directo, QR-14). La foto real de la doctora no es motivo de
  escalación por sí sola en la prueba controlada. (El teléfono/WhatsApp 956 509 1964 y
  el correo de contacto ya
  están confirmados: responderlos directo, sin escalar; el número es
  contacto humano visible y la automatización sigue solo por Messenger.)
- Preparación para estudios o entrega de resultados sin confirmar.
- Otro servicio, precio o duración no incluidos en este documento.
- La persona pide hablar con alguien, presenta una queja o está molesta.
- Hay diferencia entre lo que dice la paciente y lo registrado en el sistema.
- La paciente pide un horario concreto y el sistema no responde: no
  ofrecer horario concreto y escalar para confirmación por Messenger,
  correo o el contacto humano 956 509 1964 (teléfono/WhatsApp
  visible), sin automatizar WhatsApp.
- La paciente pregunta quién ocupa un horario o pide datos de otra paciente:
  no revelar nombres ni motivos de ocupación; escalar sin confirmar identidad
  alguna.
- La paciente comparte información sensible: no repetirla, no pedir más y
  escalar conforme al procedimiento de privacidad del consultorio.

Mensaje de escalación:

> Gracias por su mensaje. Para darle una respuesta correcta, paso su caso con
> una persona del consultorio. En cuanto lo revisen, le responden por aquí.

---

## 6. Checklist antes de publicar o activar

- [x] Cédula confirmada de la Dra. Blanca Carranza Sánchez (Céd. Prof.
      979408, Céd. Esp. 3273113, SSG 7413); formación/trayectoria no se
      inventan ni se deducen de su foto.
- [x] Foto real de la Dra. Blanca Carranza Sánchez en la página de
      producción privada editable, con 4 variantes en `public/images/`
      (`dra-blanca-carranza-720x880.webp`,
      `dra-blanca-carranza-900x1100.webp`,
      `dra-blanca-carranza-900x1100.jpg`,
      `dra-blanca-carranza-720x880.jpg`).
- [ ] Registrar el consentimiento de la Dra. Blanca Carranza Sánchez
      para la foto antes de abrir al público (hoy por registrar).
- [ ] Al abrir al público, verificar la página con la foto visible y
      el quitar explícito: con `settings.site.doctorPhotoUrl` en
      `''`/`null` explícito tras quitar la foto, la pública muestra
      **iniciales**, sin resucitar la foto ni caer a `doctors.photo_url`,
      y no se afirma foto visible.
- [ ] (Futuro, opcional) Migrar las 4 variantes de la foto a Cloudflare R2
      y actualizar esta KB; mientras tanto la fuente documentada es
      `public/images/`, hoy sin servido desde R2 y sin afirmar que ya están
      en R2.
- [x] Producción privada desplegada con `noindex,nofollow` y candado
      `MESSENGER_TEST_PSID` (solo Pandito).
- [ ] Apertura pública: autorización expresa de Pandito, quitar
      candado/noindex solo entonces y cerrar
      `docs/CHECKLIST-PRODUCCION.md` con evidencia.
- [x] Teléfono/WhatsApp confirmado y autorizado como contacto visible:
      956 509 1964 (`tel:+19565091964` · `https://wa.me/19565091964`);
      automatización solo por Messenger, sin WhatsApp Cloud API ni
      notificaciones por WhatsApp.
- [ ] Confirmar formas de pago, anticipo y facturación (KB-09).
- [ ] Confirmar preparación previa y entrega/tiempos de resultados (KB-12).
- [x] Correo de contacto confirmado: ginecologiaintegralgto@gmail.com (es de
      contacto manual, no remitente Resend).
- [x] Resend activo: dominio verificado, clave y remitente cargados
      por flujo seguro. `reply_to` retirado; solo se reintroduce con
      autorización explícita de Pandito (el correo de contacto nunca es
      remitente ni `reply_to`).
- [ ] Meta App Review aprobado (hoy en revisión; Messenger por puente
      Zapier solo con candado). Turnstile y DeepSeek ya cargados por
      flujo seguro. Recordar: `configured` en el panel = puede operar,
      techo `configured_not_verified`, nunca "conectado" solo por
      credenciales.
- [ ] (Interno, no publicar) Antes de abrir al público, revisar los
      interruptores de `settings.automations`
      (`confirmation`/`reminder24h`/`reminder2h`, canales solo
      `email`/`messenger`; WhatsApp nunca canal) y confirmar el SW v6
      (`VERSION = 'v6'`) en el build verificado: el aviso sale de
      inmediato tras el commit, con el cron de red.
- [ ] (Interno admin, no publicar) Verificar mark-read (abrir hilo /
      `POST …/conversations/:id/mark-read` limpia no leídos sin reabrir
      cerradas) y validaciones de `settings.site` en servidor
      (`doctorPhotoUrl`/`messengerUrl`/`mapUrl` + alias, `400` si
      inválidos; tombstone de foto válido) antes de activar.
- [x] Espejo de Google conectado con autorización **personal de la
      doctora** en la pantalla oficial de Google (nunca su contraseña
      por chat/plataforma); bloquean ambos calendarios.
- [ ] Verificar en la prueba controlada, sin nombres de pacientes, que
      una cita existente de 30 + 10 minutos —y las de 40— bloquea por
      empalme cualquier chequeo de 40 minutos que se cruce, y que la
      recepcionista nunca ofrezca horario sin consultar el sistema.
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
      sistema, horario ocupado sin nombres de pacientes, cancelación,
      reagenda, pago, cédula confirmada, teléfono/WhatsApp visible
      956 509 1964 con enlaces `tel:+19565091964` y
      `https://wa.me/19565091964`, correo de contacto, automatización
      solo por Messenger sin robot ni notificaciones por WhatsApp,
      confirmación/recordatorios por correo y Messenger en la prueba
      controlada, foto de la doctora —con quitar explícito
      (`settings.site.doctorPhotoUrl` en `''`/`null`) se muestran
      **iniciales**, sin resucitar la foto ni `doctors.photo_url`—
      (sin inventar formación), pregunta médica y emergencia.
