/**
 * Páginas legales públicas de Recepcion Medica (proveedor de tecnología
 * para consultorios): aviso de privacidad, términos y eliminación de
 * datos. HTML estático servido por el Worker, sin JS ni datos de tenant,
 * para que Meta y cualquier persona puedan leerlas sin cuenta.
 *
 * BORRADOR serio pendiente de revisión legal: no afirma cumplimiento
 * normativo y no inventa RFC, domicilio ni cédula. Antes de publicarlas
 * como definitivas deben completarse los datos marcados [PENDIENTE],
 * activarse el canal de contacto/ARCO y retirar el aviso de borrador y
 * el noindex. Plan de publicación: docs/PAGINAS-LEGALES.md.
 */
import { Hono } from 'hono';
import type { Env } from '../lib/types';

export const LEGAL_PATHS = ['/privacidad', '/terminos', '/eliminar-datos'] as const;

export function isLegalPath(path: string): boolean {
  const clean = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  return (LEGAL_PATHS as readonly string[]).includes(clean);
}

const VERSION = 'Borrador 2026-12-07 · pendiente de revisión legal';

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="es-MX">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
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
Correo de privacidad y derechos ARCO: [PENDIENTE de activar antes de publicar].</p>
<p>Cada consultorio que usa la plataforma es responsable de los datos de sus
pacientes; Recepcion Medica actúa como encargado tecnológico que trata esos
datos solo para operar el servicio, salvo que un contrato o la revisión legal
determinen otro papel.</p>
<h2>2. Alcance</h2>
<p>Aplica al sitio, la reserva y gestión de citas, la lista de espera y los
canales habilitados (correo y Facebook Messenger). La plataforma administra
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
<h2>5. Asistente automatizado</h2>
<p>Si un consultorio activa el asistente de Messenger, responde preguntas
administrativas y ayuda con la agenda. No diagnostica ni recomienda
tratamientos. Se busca enviar al proveedor de IA solo el contexto mínimo,
retirando correo, teléfono y otros identificadores; aun así, no escribas
datos sensibles en el chat.</p>
<h2>6. Encargados y proveedores</h2>
<table>
<tr><th>Proveedor</th><th>Para qué interviene</th></tr>
<tr><td>Cloudflare</td><td>Alojamiento, base de datos, red, seguridad y, si se activa, verificación antibots y almacenamiento de imágenes.</td></tr>
<tr><td>Meta (Facebook/Messenger)</td><td>Recibir y enviar mensajes de la página del consultorio.</td></tr>
<tr><td>Resend</td><td>Correos de confirmación, recordatorio y cambios de cita.</td></tr>
<tr><td>DeepSeek</td><td>Procesar el texto mínimo necesario para el asistente automatizado, si está activo.</td></tr>
<tr><td>Google (Calendar)</td><td>Espejo opcional de agenda: intervalos ocupados y copia administrativa sin datos clínicos, si el profesional lo autoriza.</td></tr>
</table>
<p>Algunos proveedores pueden procesar datos fuera de México.
[PENDIENTE: verificar contratos, subencargados y transferencias antes de
publicar la versión definitiva.]</p>
<h2>7. Conservación y seguridad</h2>
<p>Los datos se conservan solo el tiempo necesario para su finalidad.
[PENDIENTE: plazos concretos por categoría.] Se aplican acceso por roles,
separación entre consultorios, huellas criptográficas para contraseñas y
tokens, límites de intentos y auditoría. Ningún sistema garantiza seguridad
absoluta.</p>
<h2>8. Tus derechos ARCO</h2>
<p>Puedes solicitar <strong>acceso, rectificación, cancelación u oposición</strong>,
limitar el uso de tus datos y retirar tu consentimiento cuando aplique.
Envía tu solicitud al correo de privacidad indicado arriba una vez activado,
con tu nombre, medio de respuesta, derecho que ejerces y, si lo tienes, el
folio de tu cita. [PENDIENTE: plazos de respuesta, método de identidad y
autoridad competente, conforme a la revisión legal.] Consulta también la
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
reservas y envíen avisos a sus pacientes, incluida una recepcionista
automatizada por Facebook Messenger cuando el consultorio la activa.</p>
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
calendario. Las confirmaciones y recordatorios se envían por el canal elegido
cuando la integración correspondiente está activa; ningún canal garantiza
entrega inmediata.</p>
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
privacidad</a>. El consultorio responde por la licitud de los datos que carga
y por atender los derechos de sus pacientes con apoyo de la plataforma.</p>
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
<li>Escribe al correo de privacidad indicado en el
<a href="/privacidad">aviso de privacidad</a> una vez activado
[PENDIENTE de activar antes de publicar], o pide la eliminación directamente
al consultorio donde te atendiste.</li>
<li>Incluye tu nombre, un medio para responderte y, si lo tienes, el folio o
la fecha de tu cita. No envíes contraseñas ni datos de tarjeta.</li>
<li>Verificaremos tu identidad de forma proporcional y te confirmaremos qué
datos se eliminaron o bloquearon.</li>
</ol>
<h2>Qué se elimina</h2>
<p>Datos de contacto, citas, lista de espera, conversaciones y preferencias de
aviso asociados a tu solicitud, en la plataforma y, cuando aplique, en los
encargados que los traten por cuenta del consultorio (Cloudflare, Meta,
Resend, DeepSeek y Google).</p>
<h2>Excepciones</h2>
<p>Podemos conservar, bloqueados, los registros mínimos que exijan obligaciones
legales, fiscales o de seguridad, o para acreditar lo ocurrido.
[PENDIENTE: plazos y excepciones exactas conforme a revisión legal.]</p>
<h2>Messenger</h2>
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
    // Borrador: fuera de buscadores hasta la revisión legal.
    c.header('X-Robots-Tag', 'noindex, nofollow');
    return c.body(PAGES[path]);
  });
  legalRouter.get(`${path}/`, (c) => c.redirect(path, 302));
}
