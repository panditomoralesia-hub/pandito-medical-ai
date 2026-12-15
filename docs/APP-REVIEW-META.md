# App Review de Meta — Recepcion Medica

Paquete listo para copiar/pegar en Meta for Developers. App **Recepcion
Medica** (ID `1104691775939852`), marcada como **proveedor de tecnología**
para vender la plataforma a consultorios. Portfolio comercial nuevo
**Recepcion Medica** (ID `1151210224276588`), persona física registrada
en el SAT. Primera página cliente: **Ginecologia Integral Gto**
(`1121622451045438`).

> Sin inventar RFC ni dirección: esos datos los captura Pandito directo
> en Meta. La app sigue sin publicar y la revisión sin enviar hasta que
> Pandito autorice.

## Checklist de Configuración Básica

- [ ] Nombre: **Recepcion Medica**
- [ ] Logotipo 1024×1024: `logo-recepcion-medica-1024.png`
      (en `workspace/your_files/pandito-medical-ai/`)
- [ ] Categoría: **Bots de Messenger para empresas**
- [ ] Correo de contacto / soporte para usuarios:
      **panditomoralesia@gmail.com**
- [ ] URL del sitio web: `https://recepcionmedica.com/`
- [ ] Dominio de la app: `recepcionmedica.com`
- [ ] URL de política de privacidad:
      `https://recepcionmedica.com/privacidad`
- [ ] URL de condiciones del servicio:
      `https://recepcionmedica.com/terminos`
- [ ] URL de eliminación de datos:
      `https://recepcionmedica.com/eliminar-datos`
- [ ] Responsable del tratamiento: **Oscar Javier Morales Carranza**
- [ ] País del responsable: **México**
- [ ] Correo del responsable: **panditomoralesia@gmail.com**
- [ ] Verificación del negocio: portfolio Recepcion Medica, persona
      física registrada en el SAT (dirección y documentos los captura
      Pandito en Meta; no van en este repo)
- [ ] Webhook Messenger verificado:
      `https://pandito-medical-ai.pandito-mx.workers.dev/api/webhooks/messenger`
      suscrito a `messages`, `messaging_postbacks`, `messaging_optins`,
      `message_deliveries`, `message_reads`
- [ ] Antes de enviar: las 3 URLs legales deben responder 200 en vivo
      (hoy preparadas en código, falta apuntar DNS con autorización) y
      debe existir al menos una llamada de prueba real a la API con
      cuenta con rol.

## Descripciones de uso por permiso

### `pages_messaging` (requerido)

Recepcion Medica es una plataforma de recepción virtual para
consultorios médicos. Cuando una paciente escribe por Messenger a la
página de un consultorio cliente (por ejemplo Ginecologia Integral
Gto), nuestra recepcionista automática responde dentro de la ventana
de 24 horas para: informar servicios y precios reales del consultorio,
mostrar horarios disponibles reales, enviar el enlace seguro de reserva,
confirmar/reagendar/cancelar citas y enviar recordatorios de la cita
que la propia paciente reservó. Si la conversación es clínica o una
emergencia, el asistente no diagnostica: deriva a una persona y, ante
una emergencia, indica llamar al 911. Sin `pages_messaging` la
recepcionista no puede responder a quien inicia la conversación, que
es el servicio central que vendemos a los consultorios. Solo enviamos
mensajes de respuesta (`messaging_type: RESPONSE`) a quien escribió
primero; no enviamos publicidad ni mensajes fuera de la ventana.

### `pages_show_list`

Al dar de alta un consultorio cliente, el administrador del consultorio
inicia sesión con Facebook y necesitamos mostrarle la lista de páginas
que administra para que elija cuál página conectará a su recepción
virtual. Solo usamos el nombre e identificador de la página elegida
para vincularla a su cuenta de consultorio en nuestra plataforma; no
leemos contenido de páginas no elegidas ni publicamos en ellas.

### `pages_manage_metadata`

Con la página que el consultorio eligió, suscribimos esa página a
nuestro webhook de Messenger (campos `messages`,
`messaging_postbacks`, `messaging_optins`, `message_deliveries`,
`message_reads`) para recibir los mensajes que las pacientes envían a
esa página y poder responderlos con `pages_messaging`. También lo
usamos para consultar/retirar esa suscripción cuando el consultorio
desconecta su página. No modificamos configuración, roles ni contenido
de la página.

### `business_management` (solo si aplica)

Solo lo necesitamos si el alta de consultorios clientes requiere
conectar la página del cliente a través de su portfolio comercial
(Facebook Login for Business) para obtener el token de página con los
permisos anteriores. Se usa únicamente para identificar el negocio y
la página que el propio cliente autoriza conectar; no administramos
activos publicitarios, no creamos campañas y no accedemos a negocios
que no hayan autorizado la conexión. Si Meta permite completar el alta
sin este permiso, lo retiramos de la solicitud.

### `public_profile` (predeterminado)

Solo para identificar la cuenta que inicia sesión al conectar su
consultorio. No lo usamos para perfilar pacientes.

## Tratamiento de datos — respuestas a las 5 preguntas de Meta

### 1. ¿Cómo protegerán los datos de la plataforma contra el acceso no autorizado?

Los datos viven en Cloudflare (Workers + D1) con aislamiento por
consultorio: cada consulta del servidor filtra por el tenant del
usuario autenticado y está probado que un consultorio no puede leer
datos de otro. Acceso al panel con sesión segura (cookie HttpOnly,
Secure, SameSite; en la base solo el hash del token), roles por usuario
(superadmin, admin de consultorio, doctor, recepción), protección CSRF
en mutaciones y rate limiting en login y escrituras públicas. Los
secretos (token de página, App Secret, claves de proveedores) viven
fuera del código, como secretos cifrados del Worker; nunca en el repo.
El webhook valida la firma `X-Hub-Signature-256` (HMAC-SHA256) y
rechaza eventos sin firma válida; los duplicados se descartan por
idempotencia. No guardamos expedientes clínicos ni diagnósticos: solo
datos operativos de citas (nombre, contacto, servicio, horario).
Hacia el proveedor de IA solo viaja texto redactado (sin correos,
teléfonos, apellidos ni identificadores) y contexto operativo mínimo.
Los logs no incluyen texto de mensajes ni tokens; los errores se
redactan antes de guardarse.

### 2. ¿Qué procedimiento siguen si detectan actividad no autorizada o uso indebido, y cómo lo reportan a Meta?

La plataforma registra auditoría de acciones administrativas y de
envíos. Ante actividad sospechosa: (a) se pausa de inmediato la
automatización de la conversación o consultorio afectado (la IA se
puede pausar por conversación y por consultorio desde el panel);
(b) se revocan sesiones y, si aplica, el token de página comprometido,
y se rota el secreto afectado; (c) se revisan los registros de
auditoría para delimitar alcance y datos tocados; (d) se notifica al
consultorio cliente afectado y, cuando corresponda, a las personas
titulares conforme a la ley mexicana aplicable; (e) se reporta a Meta
por los canales oficiales para desarrolladores/proveedores de
tecnología describiendo el incidente, el alcance y las medidas
tomadas. No seguimos operando un acceso comprometido mientras se
investiga.

### 3. ¿Cómo y cuándo eliminarán datos de la plataforma a petición de un cliente o usuario?

Toda persona puede pedir la eliminación de sus datos desde
`https://recepcionmedica.com/eliminar-datos` o escribiendo a
panditomoralesia@gmail.com, y el consultorio cliente puede pedir la
eliminación de los datos de su cuenta al terminar el servicio.
Verificamos la identidad de quien solicita, localizamos los datos por
consultorio (conversaciones, citas y datos de contacto asociados) y
los eliminamos de la base de datos de producción, dejando solo lo que
la ley obligue a conservar (p. ej. registros fiscales de la suscripción
del consultorio, sin datos de pacientes). Confirmamos la eliminación a
quien la pidió. Los respaldos rotan y expiran, de modo que los datos
eliminados también salen de los respaldos al vencer su ciclo.

### 4. ¿La app procesa datos de la plataforma en nombre de un cliente o en nombre propio?

En nombre de nuestros clientes: somos proveedor de tecnología. Cada
consultorio cliente es responsable de los datos de sus pacientes y de
su página de Facebook; nosotros procesamos los mensajes y citas de esa
página únicamente para prestarle el servicio de recepción virtual que
contrató, siguiendo sus instrucciones (servicios, precios, horarios y
reglas que el consultorio configura). No usamos datos de pacientes para
fines propios, no los vendemos y no entrenamos modelos con ellos. Solo
somos responsables de los datos de las cuentas de nuestros clientes
consultorios (facturación y acceso al panel).

### 5. ¿Con qué frecuencia revisan los controles de seguridad y los registros de acceso?

Revisamos registros de auditoría y de acceso de forma continua en la
operación diaria (alertas de errores de envío, intentos de acceso
rechazados y actividad anómala) y hacemos una revisión formal de
controles —roles y accesos activos, secretos vigentes, suscripciones
de páginas conectadas y registros de auditoría— al menos una vez al
mes y ante cualquier cambio relevante (alta de un consultorio, cambio
de personal con acceso o incidente). Los accesos de personal que ya no
los necesita se retiran en esa revisión.

## Instrucciones para los revisores (español)

- **URL del sitio:** `https://recepcionmedica.com/`
  (página pública del primer consultorio de demostración:
  `https://pandito-medical-ai.pandito-mx.workers.dev`)
- **Inicio de sesión:** se proporcionan credenciales de prueba de un
  consultorio ficticio en el campo de usuario/contraseña de la
  solicitud (nunca datos de pacientes reales).
- **Idioma:** español. **Plataforma:** Web.

Pasos para probar:

1. Abran la página pública del consultorio y verifiquen el servicio
   «Chequeo ginecológico completo», su precio y el botón «Agenda tu
   chequeo». Reserven una cita de prueba y confirmen que el mismo
   horario ya no se puede reservar dos veces.
2. Entren al panel con las credenciales de prueba y revisen Agenda,
   Pacientes y Conversaciones: la cita de prueba aparece en la agenda.
3. Escriban «Hola, quiero información del chequeo» por Messenger a la
   página de prueba indicada en la solicitud. La recepcionista
   responde con el precio y lo que incluye, tomados de los datos del
   consultorio.
4. Pregunten «¿Qué horarios tienen mañana?»; responde solo horarios
   realmente disponibles según la agenda.
5. Elijan un horario; les enviará el enlace seguro de reserva para
   confirmar con nombre y correo. Al confirmar, la cita aparece en el
   panel y ese horario deja de ofrecerse.
6. Escriban un síntoma o pidan un diagnóstico; el asistente no
   diagnostica y deriva a consulta con la doctora / a una persona.
7. Escriban una emergencia simulada; responde que no es un servicio de
   urgencias y que llamen al 911.
8. En el panel, pausen la IA de esa conversación y comprueben que el
   asistente deja de responder automáticamente y la conversación queda
   para atención humana.

## Guion de video de evidencia por permiso

Grabar pantalla en español, sin datos reales de pacientes (cuenta y
consultorio de prueba). Un video por permiso, 60–120 segundos cada uno,
mostrando la URL/app y el resultado.

### `pages_messaging`

1. Mostrar la página de Facebook del consultorio de prueba.
2. Desde una cuenta de prueba, enviar por Messenger: «Hola, quiero
   información del chequeo ginecológico».
3. Mostrar la respuesta automática con precio e inclusiones.
4. Preguntar horarios de mañana; mostrar la lista de horarios libres.
5. Elegir horario, abrir el enlace de reserva, confirmar la cita.
6. Mostrar en el panel la cita creada y la conversación registrada.

### `pages_show_list`

1. En el panel, ir a conectar página de Facebook.
2. Iniciar sesión con Facebook y mostrar la lista de páginas que la
   cuenta administra.
3. Elegir la página del consultorio de prueba y confirmar la conexión.

### `pages_manage_metadata`

1. Tras conectar la página, mostrar en el panel el estado
   «Messenger conectado» de esa página.
2. Enviar un mensaje de prueba a la página y mostrar que llega a la
   bandeja de Conversaciones del panel (prueba de la suscripción al
   webhook).
3. Desconectar la página desde el panel y mostrar el estado
   desconectado.

### `business_management` (solo si se solicita)

1. Iniciar el alta de un consultorio con Facebook Login for Business.
2. Mostrar la selección del portfolio comercial y de la página a
   conectar.
3. Confirmar y mostrar la página conectada en el panel.

## Pendientes antes de enviar la revisión

- [ ] Verificación del negocio aprobada por Meta.
- [ ] URLs legales en vivo en recepcionmedica.com (DNS autorizado).
- [ ] Logo 1024 subido y Básica completa.
- [ ] Llamadas de prueba reales a la API (cuenta con rol) para que
      Meta registre uso de los permisos.
- [ ] Videos de evidencia grabados con datos de prueba.
- [ ] Credenciales de prueba para revisores creadas (consultorio
      ficticio, sin pacientes reales).
- [ ] Autorización de Pandito para enviar la revisión y, después,
      publicar la app y salir de demo.
