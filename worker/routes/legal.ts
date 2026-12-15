/**
 * Páginas legales públicas de Recepcion Medica (proveedor de tecnología
 * para consultorios): aviso de privacidad, términos y eliminación de
 * datos. HTML estático servido por el Worker, sin JS ni datos de tenant,
 * para que Meta y cualquier persona puedan leerlas sin cuenta.
 *
 * BORRADOR serio pendiente de revisión legal: no afirma cumplimiento
 * normativo y no inventa RFC, domicilio ni cédula. El canal ARCO de
 * Ginecología Integral Gto ya se publica (correo confirmado del
 * consultorio); antes de publicarlas como definitivas deben completarse
 * los datos marcados [PENDIENTE], validarse encargados/retención con
 * revisión profesional y retirar el aviso de borrador y el noindex.
 * Plan de publicación: docs/PAGINAS-LEGALES.md.
 */
import { Hono } from 'hono';
import type { Env } from '../lib/types';

export const LEGAL_PATHS = ['/privacidad', '/terminos', '/eliminar-datos'] as const;

export function isLegalPath(path: string): boolean {
  const clean = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  return (LEGAL_PATHS as readonly string[]).includes(clean);
}

const VERSION = 'Borrador 2026-12-15 · pendiente de revisión legal';
const ARCO_EMAIL = 'ginecologiaintegralgto@gmail.com';

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="es-MX">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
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
table{border-collapse:collapse;width:100%}
td,th{border:1px solid #e3d5cf;padding:.5rem;text-align:left;vertical-align:top}
</style>
</head>
<body>
<main>
<nav><a href="/privacidad">Privacidad</a><a href="/terminos">Términos</a><a href="/eliminar-datos">Eliminar mis datos</a></nav>
<h1>${title}</h1>
<p><strong>Recepcion Medica</strong> · ${VERSION}</p>
<div class="aviso"><strong>Borrador pendiente de revisión legal.</strong>
Este texto aún no es la versión definitiva ni afirma cumplimiento normativo.
No debe usarse con pacientes reales hasta completar los datos marcados como
pendientes, activar el canal de contacto y obtener revisión profesional.</div>
${body}
</main>
</body>
</html>`;
}

const PRIVACIDAD = page('Aviso de privacidad', `
<h2>1. Responsable</h2>
<p>El responsable del tratamiento es <strong>Oscar Morales</strong>, operador de
<strong>Recepcion Medica</strong>, plataforma de administración de citas para
consultorios. Domicilio para notificaciones: [PENDIENTE de definir antes de
publicar]. RFC: [PENDIENTE; no se publica ninguno hasta confirmarlo].
Correo de privacidad y derechos ARCO de Ginecología Integral Gto:
<a href="mailto:${ARCO_EMAIL}">${ARCO_EMAIL}</a>. Para otro consultorio,
el canal ARCO es el que ese consultorio publique en su página; si no lo
encuentras, escribe a ese correo indicando el consultorio y canalizamos
la solicitud. [PENDIENTE: confirmar si Recepcion Medica tendrá además un
buzón propio de privacidad para la plataforma.]</p>
<p>Cada consultorio que usa la plataforma es responsable de los datos de sus
pacientes; Recepcion Medica actúa como encargado tecnológico que trata esos
datos solo para operar el servicio, salvo que un contrato o la revisión legal
determinen otro papel.</p>
<h2>2. Alcance</h2>
<p>Aplica al sitio, la reserva y gestión de citas, la lista de espera y los
canales habilitados (correo y Facebook Messenger, este último directo
con Meta o a través del puente de Zapier cuando el consultorio lo
activa). La plataforma administra
citas: <strong>no es expediente clínico, no guarda diagnósticos y no es un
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
<tr><td>Zapier</td><td>Puente de transporte de Messenger cuando el consultorio lo activa (en Ginecología Integral Gto está previsto como vía de conexión mientras Meta revisa el acceso directo). Zapier recibe el mensaje entrante (texto, PSID, identificador de la página, hora e identificador del mensaje si Meta lo expone) para entregarlo a la plataforma, y recibe el texto de respuesta con el PSID destinatario para enviarlo desde la página. No se le envían expedientes ni datos de tarjeta. [PENDIENTE: verificar en la cuenta de Zapier la retención del historial de tareas/Zaps, su DPA y países de procesamiento, y ajustar o borrar ese historial.]</td></tr>
<tr><td>Resend</td><td>Correos de confirmación, recordatorio y cambios de cita. Recibe tu correo destinatario y el contenido del aviso (nombre, servicio, doctora, consultorio, fecha, hora y folio; enlace de gestión solo si la plantilla vigente lo incluye).</td></tr>
<tr><td>DeepSeek</td><td>Procesar el texto mínimo necesario para la asistente automatizada, si está activa: mensaje e historial redactados (sin apellidos, correo, teléfono, PSID ni enlace de gestión, en la medida en que la redacción automática los detecte) y contexto administrativo de la cita. [PENDIENTE: país de procesamiento, retención de prompts/respuestas, uso o no para entrenamiento y DPA según términos vigentes; no se afirma ninguna de esas cosas.]</td></tr>
<tr><td>Google (Calendar)</td><td>Espejo opcional de agenda, solo si la profesional conecta su cuenta con su autorización OAuth. Para bloquear horarios se consultan intervalos ocupado/libre de los calendarios elegidos, sin leer títulos de eventos ajenos. La cita creada en la plataforma se copia como evento al calendario destino con: hora de inicio/fin, tu <strong>nombre completo</strong>, canal de reserva, tu <strong>correo</strong> si está en tu ficha, servicio o etiqueta del paquete, y en la descripción folio, servicio, <strong>teléfono y correo</strong> si están en tu ficha. No se copian notas clínicas, diagnósticos ni estudios. Si no quieres que tu cita se copie a Google Calendar, dilo al consultorio antes de reservar para buscar un canal alterno.</td></tr>
</table>
<p>Algunos proveedores pueden procesar datos fuera de México (en
particular Meta, Zapier, DeepSeek, Google, Resend y la red global de
Cloudflare). Llamarlos «encargados» en este borrador no sustituye revisar
sus términos y DPA vigentes: [PENDIENTE: verificar contratos,
subencargados, países de procesamiento, retención y fundamento de cada
transferencia antes de publicar la versión definitiva y antes de activar
cada integración con pacientes reales.]</p>
<h2>7. Conservación y seguridad</h2>
<p>Plazos previstos en este borrador, a validar con revisión legal y a
implementar con borrado/anonimización verificable <strong>antes</strong>
de operar con pacientes reales; si una obligación legal, fiscal o de
seguridad exige conservar algo más tiempo, se conserva solo ese registro,
bloqueado y con acceso restringido:</p>
<table>
<tr><th>Categoría</th><th>Plazo previsto</th></tr>
<tr><td>Contacto y citas</td><td>Revisión y borrado o anonimización a los <strong>24 meses de tu última cita</strong>, salvo cita futura vigente, reclamación abierta u obligación que exija conservarlos.</td></tr>
<tr><td>Conversaciones de Messenger (incluida la asistente Inés)</td><td><strong>12 meses</strong> desde el último mensaje, salvo seguimiento de una cita vigente o reclamación. En Meta y Zapier, la supresión alcanza lo que cada proveedor permita borrar.</td></tr>
<tr><td>Lista de espera</td><td>Hasta que se te ofrezca un lugar, la canceles o pasen <strong>6 meses</strong> desde tu registro, lo que ocurra primero.</td></tr>
<tr><td>Confirmaciones, recordatorios y su bitácora de envío</td><td><strong>12 meses</strong>; después solo conteos agregados sin identificarte.</td></tr>
<tr><td>Enlace seguro de gestión de cita</td><td>Vence <strong>7 días después</strong> de que termina tu cita; su huella se purga con el registro de la cita.</td></tr>
<tr><td>Evento espejo en Google Calendar</td><td>Mientras la cita exista en la plataforma; al cancelarla o borrarla se elimina o actualiza el evento espejo cuando la conexión sigue activa. Los intervalos ocupado/libre se reemplazan en cada sincronización y se borran al desconectar Google.</td></tr>
<tr><td>Registros de seguridad, auditoría y límites antibots</td><td><strong>12 meses</strong> para auditoría/seguridad; los contadores antibots vencen con su ventana (minutos u horas).</td></tr>
<tr><td>Solicitudes ARCO y evidencia de consentimiento</td><td>El tiempo necesario para acreditar que se atendieron [PENDIENTE: plazo exacto con revisión legal], con acceso restringido.</td></tr>
<tr><td>Respaldos</td><td>Si se activan respaldos, un dato borrado de la base viva puede seguir en la copia hasta que esta rote; el plazo máximo de rotación debe fijarse y publicarse aquí antes de activarlos, y al restaurar se reaplican los borrados posteriores. [PENDIENTE: ciclo de respaldo.]</td></tr>
</table>
<p>Se aplican acceso por roles, separación entre consultorios, huellas
criptográficas para contraseñas y tokens, límites de intentos y
auditoría. Ningún sistema garantiza seguridad absoluta.</p>
<h2>8. Tus derechos ARCO</h2>
<p>Puedes solicitar <strong>acceso, rectificación, cancelación u oposición</strong>,
limitar el uso de tus datos y retirar tu consentimiento cuando aplique.
Envía tu solicitud a <a href="mailto:${ARCO_EMAIL}">${ARCO_EMAIL}</a>
(para Ginecología Integral Gto; para otro consultorio, a su canal
publicado o a ese correo indicando el consultorio), con tu nombre, medio
de respuesta, derecho que ejerces y, si lo tienes, el folio de tu cita.
No envíes contraseñas, datos de tarjeta ni documentos de salud. Como meta
operativa interna buscaremos acusar recibo en máximo 2 días hábiles y
responder de fondo en máximo 10 días hábiles, sin que eso sustituya el
plazo legal que fije la revisión profesional. [PENDIENTE: plazos legales
de respuesta y de hacer efectivo el derecho, método de verificación de
identidad, supuestos de negativa y autoridad competente.] Consulta también la
página de <a href="/eliminar-datos">eliminación de datos</a>.</p>
<h2>9. Cookies</h2>
<p>Solo tecnologías necesarias: cookie de sesión del personal autorizado,
preferencia visual del panel, caché de la aplicación pública y, si se activa,
verificación antibots de Cloudflare. Sin cookies propias de publicidad.</p>
<h2>10. Cambios</h2>
<p>La versión vigente estará en esta misma dirección con su fecha y versión.
[PENDIENTE: mecanismo de aviso de cambios importantes.]</p>`);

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
o vía el puente de Zapier); ningún canal garantiza entrega inmediata ni
que un mensaje de Messenger se entregue fuera de la ventana que Meta
permita.</p>
<h2>5. Pagos</h2>
<p>[PENDIENTE de definir antes de cobrar: planes, precios, periodo de prueba,
forma de pago, cancelación y reembolsos.] Ningún cargo se realizará sin
acuerdo previo con el consultorio.</p>
<h2>6. Disponibilidad y responsabilidad</h2>
<p>Trabajamos para mantener el servicio disponible y seguro, sin garantía de
operación ininterrumpida. [PENDIENTE: límites de responsabilidad, niveles de
soporte y respaldo, conforme a revisión legal.] El consultorio debe mantener
un canal alternativo para atender a sus pacientes.</p>
<h2>7. Datos personales</h2>
<p>El tratamiento de datos se rige por el <a href="/privacidad">aviso de
privacidad</a>, incluidos los encargados Cloudflare, Meta, Zapier,
Resend, DeepSeek y Google cuando cada integración está activa. El
consultorio responde por la licitud de los datos que carga y por atender
los derechos de sus pacientes con apoyo de la plataforma; el canal ARCO
de Ginecología Integral Gto es
<a href="mailto:${ARCO_EMAIL}">${ARCO_EMAIL}</a>.</p>
<h2>8. Cambios y ley aplicable</h2>
<p>Podemos actualizar estos términos; la versión vigente estará en esta
dirección. [PENDIENTE: aviso de cambios, jurisdicción y ley aplicable en
México, conforme a revisión legal.]</p>`);

const ELIMINAR = page('Eliminar mis datos', `
<h2>Cómo pedir la eliminación</h2>
<p>Si reservaste una cita o escribiste por Messenger a un consultorio que usa
<strong>Recepcion Medica</strong>, puedes pedir la eliminación de tus datos
personales (derecho de cancelación ARCO):</p>
<ol>
<li>Escribe a <a href="mailto:${ARCO_EMAIL}">${ARCO_EMAIL}</a> si tu cita
fue en Ginecología Integral Gto; para otro consultorio, a su canal
publicado o a ese correo indicando el consultorio. También puedes pedir
la eliminación directamente en el consultorio donde te atendiste. Consulta
el <a href="/privacidad">aviso de privacidad</a> completo.</li>
<li>Incluye tu nombre, un medio para responderte y, si lo tienes, el folio o
la fecha de tu cita. No envíes contraseñas ni datos de tarjeta.</li>
<li>Verificaremos tu identidad de forma proporcional y te confirmaremos qué
datos se eliminaron o bloquearon.</li>
</ol>
<h2>Qué se elimina</h2>
<p>Datos de contacto, citas, lista de espera, conversaciones y preferencias de
aviso asociados a tu solicitud, en la plataforma y, cuando aplique, en los
encargados que los traten por cuenta del consultorio (Cloudflare, Meta,
Zapier, Resend, DeepSeek y Google, incluido el evento espejo de Google
Calendar cuando la conexión sigue activa), en la medida en que cada
proveedor permita suprimirlos. No prometemos borrado absoluto dentro de
sistemas de terceros que no controlamos (por ejemplo el historial interno
de Meta o de Zapier): te diremos qué se borró, qué se pidió borrar y qué
quedó bloqueado y por qué.</p>
<h2>Excepciones</h2>
<p>Podemos conservar, bloqueados, los registros mínimos que exijan obligaciones
legales, fiscales o de seguridad, o para acreditar lo ocurrido, por los
plazos previstos en la sección de conservación del
<a href="/privacidad">aviso de privacidad</a> (por ejemplo, contacto y
citas hasta la revisión a los 24 meses de la última cita y conversaciones
hasta 12 meses, salvo excepciones). [PENDIENTE: excepciones exactas
conforme a revisión legal.] El expediente clínico que el consultorio lleve
fuera de esta plataforma no lo borra la plataforma y se rige por sus
propias reglas; pídelo directamente al consultorio.</p>
<h2>Messenger y la asistente Inés</h2>
<p>Si conversaste con «Inés», la asistente automatizada de Ginecología
Integral Gto en Messenger, la eliminación incluye esa conversación en la
plataforma y la solicitud de supresión a Meta/Zapier/DeepSeek en lo que
cada uno permita.</p>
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
    // Borrador: fuera de buscadores hasta la revisión legal.
    c.header('X-Robots-Tag', 'noindex, nofollow');
    return c.body(PAGES[path]);
  });
  legalRouter.get(`${path}/`, (c) => c.redirect(path, 302));
}
