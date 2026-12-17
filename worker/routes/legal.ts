/**
 * Páginas legales públicas de Recepcion Medica (proveedor de tecnología
 * para consultorios): aviso de privacidad, términos y eliminación de
 * datos. HTML estático servido por el Worker, sin JS ni datos de tenant,
 * para que Meta y cualquier persona puedan leerlas sin cuenta.
 *
 * Versión pública vigente (2026-12-15): la que Google/Meta revisan
 * para verificar la marca Recepcion Medica. No inventa RFC, domicilio
 * ni cédula; el canal ARCO de la plataforma es el correo del operador
 * y cada consultorio publica además el suyo.
 */
import { Hono } from 'hono';
import { PRIVACY_NOTICE_VERSION } from '../lib/legal-version';
import type { Env } from '../lib/types';

export const LEGAL_PATHS = ['/privacidad', '/terminos', '/eliminar-datos'] as const;

export function isLegalPath(path: string): boolean {
  const clean = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  return (LEGAL_PATHS as readonly string[]).includes(clean);
}

// Fecha visible derivada de la versión que guardan los consentimientos
// (worker/lib/legal-version.ts): página y evidencia nunca se desalinean.
const VERSION = `Última actualización: ${PRIVACY_NOTICE_VERSION} (versión ${PRIVACY_NOTICE_VERSION} del aviso)`;
const ARCO_EMAIL = 'panditomoralesia@gmail.com';
const CLINIC_EMAIL = 'ginecologiaintegralgto@gmail.com';

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="es-MX">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${title} de Recepcion Medica, la secretaria con inteligencia artificial para consultorios.">
<meta name="referrer" content="no-referrer">
<title>${title} · Recepcion Medica</title>
<style>
body{font-family:Georgia,'Times New Roman',serif;color:#2b2320;background:#fdfaf7;margin:0;line-height:1.65}
main{max-width:760px;margin:0 auto;padding:2.5rem 1.25rem 4rem}
h1{font-size:2rem;line-height:1.2;margin:.5rem 0}
h2{font-size:1.25rem;margin:2rem 0 .5rem}
p,li{font-size:1.02rem}
.aviso{background:#f7e8e4;border:1px solid #d9a7a0;border-radius:12px;padding:1rem 1.25rem}
nav a{margin-right:1rem;color:#8a4b58}
.logo{font-weight:700;color:#2b2320;text-decoration:none;margin-right:1.5rem}
table{border-collapse:collapse;width:100%}
td,th{border:1px solid #e3d5cf;padding:.5rem;text-align:left;vertical-align:top}
</style>
</head>
<body>
<main>
<nav><a class="logo" href="/">Recepcion Medica</a><a href="/">Inicio</a><a href="/privacidad">Privacidad</a><a href="/terminos">Términos</a><a href="/eliminar-datos">Eliminar mis datos</a></nav>
<h1>${title}</h1>
<p><strong>Recepcion Medica</strong> · ${VERSION}</p>
${body}
</main>
</body>
</html>`;
}

const PRIVACIDAD = page('Aviso de privacidad', `
<h2>1. Responsable</h2>
<p><strong>Recepcion Medica</strong> es una plataforma de administración de
citas y secretaria automatizada para consultorios, operada por
<strong>Oscar Morales</strong>. El correo de privacidad y derechos ARCO de
la plataforma es <a href="mailto:${ARCO_EMAIL}">${ARCO_EMAIL}</a>: ahí
puedes ejercer tus derechos sobre los datos tratados en Recepcion Medica
indicando el consultorio donde te atendiste. Cada consultorio publica
además su propio canal; el de Ginecología Integral Gto es
<a href="mailto:${CLINIC_EMAIL}">${CLINIC_EMAIL}</a>.</p>
<p>Cada consultorio que usa la plataforma es responsable de los datos de sus
pacientes; Recepcion Medica actúa como encargado tecnológico que trata esos
datos solo para operar el servicio, salvo que un contrato o la revisión legal
determinen otro papel.</p>
<h2>2. Alcance</h2>
<p>Aplica al sitio, la reserva y gestión de citas, la lista de espera y los
canales habilitados (correo y Facebook Messenger, este último directo
con Meta o a través de un puente de transporte (Zapier o Zernio) cuando el
consultorio lo activa; Pabbly solo interviene, en su caso, en modo
sombra de prueba, como se detalla en la tabla de encargados). La plataforma administra
citas y, si el consultorio lo activa, un portal privado de resultados donde el consultorio sube el archivo, la doctora lo aprueba y la paciente entra con liga y código; la secretaria automatizada solo avisa que está listo y no lo interpreta: <strong>no es expediente clínico, no guarda diagnósticos y no es un
servicio de urgencias</strong>. En una emergencia llama al 911.</p>
<p>No envíes diagnósticos, estudios, fotografías médicas, contraseñas ni datos
de tarjeta por formularios o mensajes.</p>
<h2>3. Datos que podemos tratar</h2>
<ul>
<li>Identificación y contacto: nombre, teléfono y correo.</li>
<li>Cita: servicio, consultorio, profesional, fecha, hora, estado, folio,
canal de aviso e historial de cambios.</li>
<li>Comunicaciones: mensajes, fechas y, en Messenger, el identificador de
conversación asignado por Meta (PSID).</li>
<li>Pagos registrados por el consultorio: monto, método general y estado.
Nunca números completos de tarjeta ni códigos de seguridad.</li>
<li>Resultados subidos por el consultorio: archivo (PDF o imagen) en almacenamiento privado, paciente emparejada, aprobación, accesos y descargas; solo se comparte con la paciente mediante liga temporal y código.</li>
<li>Consentimientos, registros de seguridad y datos técnicos (IP procesada,
navegador, registros de actividad y verificación antibots si está activa).</li>
</ul>
<p>Una cita con cierta especialidad puede revelar información relacionada con
la salud, por lo que se trata con especial cuidado.</p>
<h2>4. Finalidades</h2>
<p>Reservar, confirmar, cancelar y reagendar citas; lista de espera;
confirmaciones y recordatorios por el canal elegido; atención administrativa
y paso a una persona; organización de agenda y prevención de empalmes;
registro administrativo de pagos; seguridad, auditoría y atención de
solicitudes sobre tus datos. No vendemos datos personales ni los usamos para
publicidad de terceros. Cualquier finalidad opcional futura se explicará por
separado y requerirá tu consentimiento.</p>
<h2>5. Asistente automatizada «Inés»</h2>
<p>En <strong>Ginecología Integral Gto</strong>, quien atiende por Facebook
Messenger puede ser <strong>«Inés», una asistente automatizada</strong>:
no es una persona, no es la Dra. Blanca Carranza y no forma parte del
personal médico. Inés solo ayuda con tareas administrativas (información
del consultorio, disponibilidad, reservar, reagendar o cancelar citas y
avisos). <strong>No diagnostica, no interpreta estudios, no recomienda
tratamientos y no atiende urgencias</strong>; en una emergencia llama al
911. Como todo sistema automatizado puede equivocarse: verifica siempre
fecha, hora, servicio y folio en tu constancia, y si algo no coincide
pide corrección al consultorio.</p>
<p>En cualquier momento puedes pedir hablar con una persona escribiendo,
por ejemplo, «quiero hablar con una persona»; la conversación se pasa al
consultorio y la asistente deja de responder en ese hilo hasta que el
personal lo reactive. Para reservar, Inés puede pedirte nombre completo,
teléfono y correo; esos datos se guardan en la plataforma para gestionar
tu cita. Antes de enviar texto al proveedor de IA se busca retirar
apellidos, correo, teléfono, identificadores de Messenger y enlaces de
gestión, dejando solo el contexto administrativo mínimo (por ejemplo
nombre de pila, servicio, horario, precio o folio); aun así, la redacción
automática no es infalible, así que <strong>no escribas diagnósticos,
síntomas detallados, estudios, fotografías médicas, contraseñas ni datos
de tarjeta en el chat</strong>.</p>
<h2>6. Encargados y proveedores</h2>
<table>
<tr><th>Proveedor</th><th>Para qué interviene y qué datos pueden llegarle</th></tr>
<tr><td>Cloudflare</td><td>Alojamiento del sitio y del Worker, base de datos (D1), red y seguridad; verificación antibots Turnstile si está activa (token antibots e IP procesada por Cloudflare) y almacenamiento de imágenes (R2) si se usa. Es donde la plataforma guarda contacto, citas, conversaciones y registros de seguridad.</td></tr>
<tr><td>Meta (Facebook/Messenger)</td><td>Recibir y enviar mensajes de la página del consultorio. Meta trata el contenido de la conversación, marcas de tiempo y el identificador de conversación (PSID) conforme a sus propias condiciones; la plataforma no controla la retención interna de Meta.</td></tr>
<tr><td>Zapier</td><td>Puente de transporte de Messenger cuando el consultorio lo activa (en Ginecología Integral Gto es la vía de conexión actual mientras Meta revisa el acceso directo). Zapier recibe el mensaje entrante (texto, PSID, identificador de la página, hora e identificador del mensaje si Meta lo expone) para entregarlo a la plataforma, y recibe el texto de respuesta con el PSID destinatario para enviarlo desde la página. No se le envían expedientes ni datos de tarjeta. Zapier conserva el historial de ejecución de esas tareas conforme a sus propios términos; al pedir la eliminación de tus datos solicitamos suprimir lo que su plataforma permita.</td></tr>
<tr><td>Pabbly</td><td>Solo en <strong>modo sombra de prueba</strong>, si el consultorio lo activa: Pabbly recibe una copia del mensaje entrante (texto, PSID, identificador de la página y hora) y la reenvía a Recepcion Medica para validar la conexión, pero <strong>no atiende a la paciente ni envía respuestas</strong>; quien atiende sigue siendo la vía vigente (Zapier o Meta directo). De esa copia, la plataforma guarda únicamente metadatos de validación (huellas criptográficas del remitente y del texto, longitud y hora), sin guardar el texto ni el PSID en claro. Pabbly conserva el historial de ejecución de su flujo conforme a sus propios términos. Si algún día Pabbly pasara a ser puente de transporte completo, este aviso se actualizará antes de activarlo así. No se le envían expedientes ni datos de tarjeta.</td></tr>
<tr><td>Zernio</td><td>Puente de transporte de Messenger en modo sombra de prueba o activo, solo si el consultorio lo activa. En sombra recibe una copia del mensaje entrante para validar la conexión y <strong>no atiende ni envía respuestas</strong>; la plataforma guarda de esa copia solo metadatos de validación (huellas del remitente y del texto, longitud, hora y presencia de adjuntos), sin texto ni PSID en claro en ese registro. Si el consultorio lo activa como puente, Zernio recibe el mensaje entrante (texto o adjunto, PSID, identificador de la página, hora e identificador del mensaje) para entregarlo a la plataforma y recibe el texto de respuesta para enviarlo desde la página. Se configura retención cero de contenido en Zernio antes de conectar cuando el plan lo permite. No se le envían expedientes ni datos de tarjeta. Zernio trata los datos conforme a sus propios términos y puede procesarlos fuera de México; al pedir la eliminación solicitamos suprimir lo que su plataforma permita.</td></tr>
<tr><td>Resend</td><td>Correos de confirmación, recordatorio y cambios de cita. Recibe tu correo destinatario y el contenido del aviso (nombre, servicio, doctora, consultorio, fecha, hora y folio; enlace de gestión solo si la plantilla vigente lo incluye).</td></tr>
<tr><td>DeepSeek</td><td>Procesar el texto mínimo necesario para la asistente automatizada, si está activa: mensaje e historial redactados (sin apellidos, correo, teléfono, PSID ni enlace de gestión, en la medida en que la redacción automática los detecte) y contexto administrativo de la cita. DeepSeek procesa ese texto conforme a sus propios términos; por eso la plataforma redacta los identificadores antes de enviarlo y te pedimos no escribir datos clínicos ni sensibles en el chat.</td></tr>
<tr><td>Google (Calendar)</td><td>Espejo opcional de agenda, solo si la profesional conecta su cuenta de Google con su autorización OAuth. Recepcion Medica solicita únicamente tres permisos (scopes) de Google Calendar: <strong>calendar.calendarlist.readonly</strong> para mostrar la lista de calendarios de la cuenta y que la profesional elija cuáles bloquean horarios y a cuál se copian las citas; <strong>calendar.freebusy</strong> para consultar intervalos ocupado/libre de los calendarios elegidos; y <strong>calendar.events</strong> para crear, actualizar o cancelar el evento espejo de las citas agendadas en la plataforma. No se solicita acceso a Gmail, Drive, contactos ni a ningún otro servicio de Google.</td></tr>
<tr><td>Uso de datos de Google</td><td>Los datos obtenidos de Google Calendar se usan solo para operar la agenda del consultorio que autorizó la conexión: bloquear horarios ocupados y mantener el evento espejo de sus citas. No se venden, no se usan para publicidad, no se usan para entrenar modelos de inteligencia artificial y ninguna persona los lee salvo que sea necesario por seguridad, por obligación legal o con autorización expresa de la profesional. La profesional puede revocar el acceso en cualquier momento desde los permisos de su cuenta de Google o desconectando el calendario en el panel de Recepcion Medica; al desconectar se borran los intervalos ocupado/libre guardados y dejan de crearse eventos espejo.</td></tr>
<tr><td>Detalle del espejo</td><td> Para bloquear horarios se consultan intervalos ocupado/libre de los calendarios elegidos, sin leer títulos de eventos ajenos. La cita creada en la plataforma se copia como evento al calendario destino con: hora de inicio/fin, tu <strong>nombre completo</strong>, canal de reserva, tu <strong>correo</strong> si está en tu ficha, servicio o etiqueta del paquete, y en la descripción folio, servicio, <strong>teléfono y correo</strong> si están en tu ficha. No se copian notas clínicas, diagnósticos ni estudios. Si no quieres que tu cita se copie a Google Calendar, dilo al consultorio antes de reservar para buscar un canal alterno.</td></tr>
</table>
<p>Algunos proveedores pueden procesar datos fuera de México (en
particular Meta, Zapier, Zernio, Pabbly, DeepSeek, Google, Resend y la red global
de Cloudflare), conforme a sus propios términos y políticas de
privacidad. Solo intervienen los proveedores de las integraciones que tu
consultorio tenga activas, y únicamente con los datos descritos en la
tabla. No vendemos datos personales ni los compartimos con terceros para
publicidad.</p>
<h2>7. Conservación y seguridad</h2>
<p>Conservamos cada categoría solo el tiempo necesario para operar tu
cita y atender reclamaciones. Plazos máximos de conservación en la
plataforma; vencido el plazo, el dato se borra o se anonimiza. Si una
obligación legal, fiscal o de seguridad exige conservar algo más tiempo,
se conserva solo ese registro, bloqueado y con acceso restringido:</p>
<table>
<tr><th>Categoría</th><th>Plazo máximo</th></tr>
<tr><td>Contacto y citas</td><td>Revisión y borrado o anonimización a los <strong>24 meses de tu última cita</strong>, salvo cita futura vigente, reclamación abierta u obligación que exija conservarlos.</td></tr>
<tr><td>Conversaciones de Messenger (incluida la asistente Inés)</td><td><strong>12 meses</strong> desde el último mensaje, salvo seguimiento de una cita vigente o reclamación. En Meta y en los puentes de transporte, la supresión alcanza lo que cada proveedor permita borrar.</td></tr>
<tr><td>Lista de espera</td><td>Hasta que se te ofrezca un lugar, la canceles o pasen <strong>6 meses</strong> desde tu registro, lo que ocurra primero.</td></tr>
<tr><td>Confirmaciones, recordatorios y su bitácora de envío</td><td><strong>12 meses</strong>; después solo conteos agregados sin identificarte.</td></tr>
<tr><td>Enlace seguro de gestión de cita</td><td>Vence <strong>7 días después</strong> de que termina tu cita; su huella se purga con el registro de la cita.</td></tr>
<tr><td>Evento espejo en Google Calendar</td><td>Mientras la cita exista en la plataforma; al cancelarla o borrarla se elimina o actualiza el evento espejo cuando la conexión sigue activa. Los intervalos ocupado/libre se reemplazan en cada sincronización y se borran al desconectar Google.</td></tr>
<tr><td>Registros de seguridad, auditoría y límites antibots</td><td><strong>12 meses</strong> para auditoría/seguridad; los contadores antibots vencen con su ventana (minutos u horas).</td></tr>
<tr><td>Solicitudes ARCO y evidencia de consentimiento</td><td><strong>24 meses</strong> desde que se atendió la solicitud, con acceso restringido, para acreditar que se cumplió.</td></tr>
<tr><td>Copias de seguridad</td><td>Un dato borrado de la base viva puede seguir en copias de seguridad hasta que estas roten en su ciclo ordinario de reemplazo; si alguna vez se restaura una copia, se reaplican los borrados posteriores a esa copia.</td></tr>
</table>
<p>Se aplican acceso por roles, separación entre consultorios, huellas
criptográficas para contraseñas y tokens, límites de intentos y
auditoría. Ningún sistema garantiza seguridad absoluta.</p>
<h2>8. Tus derechos ARCO</h2>
<p>Puedes solicitar <strong>acceso, rectificación, cancelación u oposición</strong>,
limitar el uso de tus datos y retirar tu consentimiento cuando aplique.
Envía tu solicitud a <a href="mailto:${ARCO_EMAIL}">${ARCO_EMAIL}</a>
indicando el consultorio donde te atendiste (para Ginecología Integral
Gto también puedes escribir a
<a href="mailto:${CLINIC_EMAIL}">${CLINIC_EMAIL}</a>), con tu nombre,
medio de respuesta, derecho que ejerces y, si lo tienes, el folio de tu
cita. No envíes contraseñas, datos de tarjeta ni documentos de salud.
Verificaremos tu identidad de forma proporcional, acusaremos recibo y
responderemos tu solicitud en los plazos que marca la ley aplicable en
México; si el derecho procede, lo haremos efectivo y te confirmaremos
qué datos se eliminaron, rectificaron o bloquearon. Consulta también la
página de <a href="/eliminar-datos">eliminación de datos</a>.</p>
<h2>9. Cookies</h2>
<p>Solo tecnologías necesarias: cookie de sesión del personal autorizado,
preferencia visual del panel, caché de la aplicación pública y, si se activa,
verificación antibots de Cloudflare. Sin cookies propias de publicidad.</p>
<h2>10. Cambios</h2>
<p>La versión vigente estará en esta misma dirección con su fecha de
actualización. Si un cambio afecta de forma importante cómo tratamos tus
datos, lo avisaremos en esta página y, cuando aplique, por el canal de
contacto que tengas registrado.</p>`);

const TERMINOS = page('Términos del servicio', `
<h2>1. El servicio</h2>
<p><strong>Recepcion Medica</strong>, operado por <strong>Oscar Morales</strong>,
es una plataforma para que consultorios administren su agenda, reciban
reservas y envíen avisos a sus pacientes, incluida una asistente
automatizada por Facebook Messenger cuando el consultorio la activa (en
Ginecología Integral Gto se presenta como «Inés»: no es una persona ni
personal médico, y la paciente puede pedir hablar con una persona).</p>
<h2>2. Lo que no es</h2>
<p>No es un servicio médico, no diagnostica, no recomienda tratamientos, no
es expediente clínico y no atiende urgencias. En una emergencia llama al 911.
Las decisiones clínicas son responsabilidad exclusiva del profesional de la
salud y su consultorio.</p>
<h2>3. Cuentas y uso aceptable</h2>
<ul>
<li>El consultorio es responsable de la exactitud de sus servicios, precios,
horarios y datos profesionales publicados, incluida su cédula cuando aplique.</li>
<li>Las cuentas son personales e intransferibles; no compartas contraseñas.</li>
<li>Prohibido usar la plataforma para spam, fraude, suplantación, cargar datos
clínicos sensibles o de tarjeta, o vulnerar la seguridad del servicio.</li>
<li>Podemos suspender cuentas que incumplan estos términos o pongan en riesgo
a pacientes u otros consultorios.</li>
</ul>
<h2>4. Citas y avisos</h2>
<p>La disponibilidad mostrada depende de la agenda que cada consultorio
mantenga en la plataforma y, si activa el espejo de Google Calendar, de ese
calendario; la cita puede copiarse a ese calendario con nombre, contacto y
servicio, como detalla el aviso de privacidad. Las confirmaciones y
recordatorios se envían por el canal elegido cuando la integración
correspondiente está activa (correo vía Resend; Messenger directo con Meta
o vía un puente de transporte (Zapier o Zernio); Pabbly, en su caso, solo opera en
modo sombra de prueba y no envía mensajes); ningún canal garantiza entrega inmediata ni
que un mensaje de Messenger se entregue fuera de la ventana que Meta
permita.</p>
<h2>5. Pagos</h2>
<p>La contratación de Recepcion Medica por un consultorio se acuerda por
escrito antes de activar el servicio, incluido el precio, la forma de
pago y las condiciones de cancelación. Ningún cargo se realizará sin ese
acuerdo previo con el consultorio.</p>
<h2>6. Disponibilidad y responsabilidad</h2>
<p>Trabajamos para mantener el servicio disponible y seguro, sin garantía de
operación ininterrumpida ni entrega garantizada de mensajes de terceros
(Meta, correo o puentes de transporte). Recepcion Medica no responde por
decisiones clínicas del consultorio ni por datos que el consultorio
cargue o publique. El consultorio debe mantener un canal alternativo
para atender a sus pacientes.</p>
<h2>7. Datos personales</h2>
<p>El tratamiento de datos se rige por el <a href="/privacidad">aviso de
privacidad</a>, incluidos los encargados Cloudflare, Meta, Zapier,
Zernio, Pabbly, Resend, DeepSeek y Google cuando cada integración está activa. El
consultorio responde por la licitud de los datos que carga y por atender
los derechos de sus pacientes con apoyo de la plataforma; el canal ARCO
de la plataforma es
<a href="mailto:${ARCO_EMAIL}">${ARCO_EMAIL}</a>.</p>
<h2>8. Cambios y ley aplicable</h2>
<p>Podemos actualizar estos términos; la versión vigente estará en esta
dirección con su fecha de actualización. Estos términos se rigen por
las leyes de México.</p>`);

const ELIMINAR = page('Eliminar mis datos', `
<h2>Cómo pedir la eliminación</h2>
<p>Si reservaste una cita o escribiste por Messenger a un consultorio que usa
<strong>Recepcion Medica</strong>, puedes pedir la eliminación de tus datos
personales (derecho de cancelación ARCO):</p>
<ol>
<li>Escribe a <a href="mailto:${ARCO_EMAIL}">${ARCO_EMAIL}</a> indicando
el consultorio donde te atendiste (si fue Ginecología Integral Gto,
también puedes escribir a
<a href="mailto:${CLINIC_EMAIL}">${CLINIC_EMAIL}</a>). También puedes
pedir la eliminación directamente en el consultorio. Consulta el
<a href="/privacidad">aviso de privacidad</a> completo.</li>
<li>Incluye tu nombre, un medio para responderte y, si lo tienes, el folio o
la fecha de tu cita. No envíes contraseñas ni datos de tarjeta.</li>
<li>Verificaremos tu identidad de forma proporcional y te confirmaremos qué
datos se eliminaron o bloquearon.</li>
</ol>
<h2>Qué se elimina</h2>
<p>Datos de contacto, citas, lista de espera, conversaciones y preferencias de
aviso asociados a tu solicitud, en la plataforma y, cuando aplique, en los
encargados que los traten por cuenta del consultorio (Cloudflare, Meta,
Zapier, Zernio, Pabbly, Resend, DeepSeek y Google, incluido el evento espejo de Google
Calendar cuando la conexión sigue activa), en la medida en que cada
proveedor permita suprimirlos. No prometemos borrado absoluto dentro de
sistemas de terceros que no controlamos (por ejemplo el historial interno
de Meta o de los puentes de transporte): te diremos qué se borró, qué se pidió borrar y qué
quedó bloqueado y por qué.</p>
<h2>Excepciones</h2>
<p>Podemos conservar, bloqueados, los registros mínimos que exijan obligaciones
legales, fiscales o de seguridad, o para acreditar lo ocurrido, por los
plazos máximos de la sección de conservación del
<a href="/privacidad">aviso de privacidad</a> (por ejemplo, contacto y
citas hasta la revisión a los 24 meses de la última cita y conversaciones
hasta 12 meses, salvo excepciones). El expediente clínico que el consultorio lleve
fuera de esta plataforma no lo borra la plataforma y se rige por sus
propias reglas; pídelo directamente al consultorio.</p>
<h2>Messenger y la asistente Inés</h2>
<p>Si conversaste con «Inés», la asistente automatizada de Ginecología
Integral Gto en Messenger, la eliminación incluye esa conversación en la
plataforma y la solicitud de supresión a Meta, al puente de transporte
Zapier o Zernio según el puente activo (y a Pabbly si su modo sombra de prueba estuvo activo) y a
DeepSeek en lo que cada uno permita.</p>
<p>También puedes dejar de escribir a la página del consultorio y gestionar
tus datos en tu cuenta de Facebook conforme a las herramientas de Meta. La
eliminación en Recepcion Medica no borra tu cuenta de Facebook.</p>`);

const PAGES: Record<string, string> = {
  '/privacidad': PRIVACIDAD,
  '/terminos': TERMINOS,
  '/eliminar-datos': ELIMINAR,
};

export const legalRouter = new Hono<{ Bindings: Env }>();

for (const path of LEGAL_PATHS) {
  legalRouter.get(path, (c) => {
    c.header('Content-Type', 'text/html; charset=utf-8');
    c.header('Cache-Control', 'public, max-age=300');
    c.header('X-Content-Type-Options', 'nosniff');
    // HTML estático sin JS: CSP cerrada (solo el <style> inline propio),
    // sin marcos, sin referrer y HSTS. Sin preload a propósito.
    c.header(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; " +
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    c.header(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=()',
    );
    return c.body(PAGES[path]);
  });
  legalRouter.get(`${path}/`, (c) => c.redirect(path, 302));
}
