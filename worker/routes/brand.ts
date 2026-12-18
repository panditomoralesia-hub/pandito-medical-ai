/**
 * Landing pública de marca de Recepcion Medica (recepcionmedica.com y
 * www). HTML estático servido por el Worker, sin JS ni datos de tenant:
 * es la homepage que Google/Meta revisan para verificar la marca, así
 * que nombra la app, explica para qué sirve y enlaza privacidad,
 * términos y eliminación de datos. Solo responde en host de marca;
 * en consultorio/app/demo pasa de largo y manda la superficie de cada
 * host (worker/index.ts).
 */
import { Hono, type Context } from 'hono';
import type { Env } from '../lib/types';
import { resolveTenantHost } from '../lib/tenant-host';

const CONTACT_EMAIL = 'panditomoralesia@gmail.com';

export const BRAND_HTML = `<!doctype html>
<html lang="es-MX">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="Secretaria IA para consultorios y ginecólogas en México: atiende pacientes por Messenger, agenda citas sin empalmes, envía confirmaciones y recordatorios. $2,500 MXN/mes, instalación incluida.">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta name="referrer" content="no-referrer">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Recepcion Medica">
<meta property="og:title" content="Recepcion Medica · Secretaria IA para consultorios">
<meta property="og:description" content="Atiende por Messenger, agenda citas sin empalmes y manda confirmación y recordatorios. $2,500 MXN/mes con instalación y soporte incluidos.">
<meta property="og:url" content="https://recepcionmedica.com/">
<meta property="og:image" content="https://recepcionmedica.com/icons/icon-512.png">
<meta name="twitter:card" content="summary">
<link rel="canonical" href="https://recepcionmedica.com/">
<title>Secretaria IA para consultorios y ginecólogas | Recepcion Medica</title>
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"SoftwareApplication","name":"Recepcion Medica","applicationCategory":"BusinessApplication","operatingSystem":"Web","url":"https://recepcionmedica.com/","description":"Secretaria con inteligencia artificial para consultorios: atiende por Facebook Messenger, agenda citas sin empalmes y envía confirmaciones y recordatorios por correo y Messenger.","offers":{"@type":"Offer","price":"2500","priceCurrency":"MXN","description":"Precio mensual por consultorio con instalación y soporte incluidos."},"audience":{"@type":"Audience","audienceType":"Consultorios médicos y de ginecología en México"}}
</script>
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":"¿Cómo agenda citas una secretaria IA por Messenger?","acceptedAnswer":{"@type":"Answer","text":"La paciente escribe a la página de Facebook del consultorio. Recepcion Medica responde precios y horarios definidos por la doctora, ofrece solo espacios libres, pide nombre, teléfono y correo, y reserva sin empalmes."}},{"@type":"Question","name":"¿Sirve para un consultorio de ginecología?","acceptedAnswer":{"@type":"Answer","text":"Sí. Ya trabaja en un consultorio de ginecología en Guanajuato agendando citas reales. Los resultados, urgencias y temas clínicos siempre se derivan a una persona; la IA no diagnostica."}},{"@type":"Question","name":"¿Cuánto cuesta Recepcion Medica?","acceptedAnswer":{"@type":"Answer","text":"Cuesta $2,500 MXN al mes por consultorio, con instalación y soporte incluidos. Por ahora atiende Messenger y correo; no incluye WhatsApp ni llamadas."}}]}
</script>
<style>
*{box-sizing:border-box}
body{font-family:Georgia,'Times New Roman',serif;color:#2b2320;background:#fdfaf7;margin:0;line-height:1.6}
header,main,footer{max-width:880px;margin:0 auto;padding:0 1.25rem}
header{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding-top:1.5rem}
.logo{font-size:1.35rem;font-weight:700;letter-spacing:.02em;color:#2b2320;text-decoration:none}
.logo span{color:#a55e6a}
nav a{margin-left:1rem;color:#8a4b58;text-decoration:none;font-size:.98rem}
nav a:hover{text-decoration:underline}
.hero{padding:3.5rem 0 2rem;text-align:left}
.eyebrow{text-transform:uppercase;letter-spacing:.18em;font-size:.8rem;color:#a55e6a;margin:0 0 .75rem}
h1{font-size:clamp(2.1rem,6vw,3.4rem);line-height:1.12;margin:0 0 1rem;font-weight:600}
.lead{font-size:1.18rem;color:#5b4a44;max-width:42rem;margin:0 0 1.75rem}
.cta{display:flex;flex-wrap:wrap;gap:.75rem;margin-bottom:1rem}
.btn{display:inline-block;padding:.85rem 1.5rem;border-radius:999px;background:#a55e6a;color:#fff;text-decoration:none;font-size:1.02rem}
.btn.secondary{background:transparent;color:#8a4b58;border:1px solid #d9a7a0}
.note{color:#7a655e;font-size:.95rem}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:1rem;padding:2rem 0}
.card{background:#fff;border:1px solid #eadfd8;border-radius:16px;padding:1.4rem}
.card h2{font-size:1.2rem;margin:0 0 .5rem}
.card p{margin:0;color:#5b4a44}
section.wide{padding:1rem 0 2rem}
section.wide h2{font-size:1.6rem;margin:0 0 .75rem}
section.wide p{color:#5b4a44;max-width:44rem}
footer{border-top:1px solid #eadfd8;padding-top:1.5rem;padding-bottom:2.5rem;color:#7a655e;font-size:.95rem}
footer a{color:#8a4b58;margin-right:1rem}
@media (max-width:560px){nav a{margin-left:.6rem;font-size:.92rem}.hero{padding-top:2.25rem}}
</style>
</head>
<body>
<header>
<a class="logo" href="/">Recepcion <span>Medica</span></a>
<nav>
<a href="#como-funciona">Cómo funciona</a>
<a href="#precio">Precio</a>
<a href="/privacidad">Privacidad</a>
<a href="mailto:${CONTACT_EMAIL}">Contacto</a>
</nav>
</header>
<main>
<div class="hero">
<p class="eyebrow">Recepcion Medica</p>
<h1>La secretaria con inteligencia artificial para tu consultorio</h1>
<p class="lead"><strong>Recepcion Medica</strong> atiende a tus pacientes por
Facebook Messenger, les ofrece horarios reales de tu agenda, reserva la cita
y les manda la confirmación y los recordatorios por correo y Messenger.
Tu consultorio deja de perder pacientes por no contestar a tiempo.</p>
<div class="cta">
<a class="btn" href="mailto:${CONTACT_EMAIL}?subject=Quiero%20Recepcion%20Medica%20para%20mi%20consultorio">Quiero Recepcion Medica</a>
<a class="btn secondary" href="https://ginecologia.recepcionmedica.com/">Ver la página de un consultorio</a>
</div>
<p class="note"><strong>$2,500 MXN/mes</strong> con instalación y soporte
incluidos. Escríbenos a <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>
y te contamos cómo se activa en tu consultorio.</p>
</div>

<div class="grid" id="como-funciona">
<div class="card">
<h2>💬 Atiende por Messenger</h2>
<p>La asistente de Recepcion Medica responde en la página de Facebook de tu
consultorio con trato amable y de usted: informa servicios y precios que tú
defines, y pasa la conversación a una persona cuando hace falta. No
diagnostica ni atiende urgencias.</p>
</div>
<div class="card">
<h2>🗓️ Agenda sin empalmes</h2>
<p>Ofrece solo horarios disponibles de tu agenda real y reserva con
protección contra doble cita. Pide nombre completo, teléfono y correo antes
de confirmar, y guarda todo en el panel de tu consultorio.</p>
</div>
<div class="card">
<h2>📧 Confirmación y recordatorios</h2>
<p>Cada cita se confirma por correo y Messenger, con recordatorio a las 9:00 a. m. del día de la cita
y otro 2 horas antes, para que tus pacientes no falten ni lleguen sin los
requisitos de su estudio.</p>
</div>
<div class="card">
<h2>🔗 Google Calendar espejo</h2>
<p>Si conectas tu Google Calendar, Recepcion Medica consulta tus horarios
ocupados para no ofrecerlos y copia cada cita nueva a tu calendario.
Solo con tu autorización, y puedes desconectarlo cuando quieras.</p>
</div>
<div class="card">
<h2>🖥️ Panel para tu consultorio</h2>
<p>Agenda, conversaciones, pacientes, servicios y horarios en un panel
privado, instalable en el celular como app. Cada consultorio ve solo sus
propios datos.</p>
</div>
<div class="card">
<h2>🌐 Página pública de reservas</h2>
<p>Tu consultorio tiene su propia página para que las pacientes vean
servicios, horarios y reserven en línea, con la misma agenda que atiende
por Messenger.</p>
</div>
</div>

<section class="wide" id="precio">
<h2>Precio y activación</h2>
<p><strong>$2,500 MXN al mes</strong> por consultorio, con instalación y
soporte incluidos. Tú no instalas nada: nosotros conectamos tu página de
Facebook y Messenger, tu agenda y tus avisos, y te dejamos el panel listo
para usar.</p>
<p>La contratación se acuerda por escrito antes de activar el servicio,
incluida la forma de pago: ningún cargo se realiza sin ese acuerdo previo.
Por el momento Recepcion Medica atiende por Messenger y correo; no incluye
WhatsApp ni llamadas.</p>
<p><a class="btn" href="mailto:${CONTACT_EMAIL}?subject=Quiero%20Recepcion%20Medica%20para%20mi%20consultorio">Quiero Recepcion Medica</a></p>
</section>

<section class="wide">
<h2>Cómo usa Recepcion Medica tu Google Calendar</h2>
<p>Solo si tú conectas tu cuenta de Google desde el panel. Recepcion Medica
pide tres permisos de calendario: ver la lista de tus calendarios para que
elijas cuáles bloquean horarios (<em>calendar.calendarlist.readonly</em>),
consultar intervalos ocupado/libre sin leer títulos de tus eventos
(<em>calendar.freebusy</em>) y crear, actualizar o cancelar el evento espejo
de las citas que se agendan en la plataforma (<em>calendar.events</em>).
Esos datos se usan únicamente para operar tu agenda: no se venden, no se
usan para publicidad y puedes revocar el acceso en cualquier momento desde
tu cuenta de Google o desconectando el calendario en el panel. El detalle
completo está en nuestro <a href="/privacidad">aviso de privacidad</a>.</p>
</section>

<section class="wide">
<h2>¿Para quién es Recepcion Medica?</h2>
<p>Para consultorios que reciben pacientes por Facebook y pierden citas
porque nadie contesta a tiempo: ginecología, odontología, psicología,
nutrición, fisioterapia y demás especialidades que agendan por horario.
Recepcion Medica no es un servicio médico ni un expediente clínico: es la
recepción que atiende, agenda y recuerda.</p>
<p><a class="btn" href="mailto:${CONTACT_EMAIL}?subject=Quiero%20Recepcion%20Medica%20para%20mi%20consultorio">Hablar con Recepcion Medica</a></p>
</section>
<section class="wide" id="preguntas">
<h2>Preguntas frecuentes sobre la secretaria IA para consultorios</h2>
<h3>¿Cómo agenda citas una secretaria IA por Messenger?</h3>
<p>La paciente escribe a la página de Facebook del consultorio. Recepcion Medica responde precios y horarios definidos por la doctora, ofrece solo espacios libres, pide nombre, teléfono y correo, y reserva sin empalmes.</p>
<h3>¿Sirve para un consultorio de ginecología?</h3>
<p>Sí. Ya trabaja en un consultorio de ginecología en Guanajuato agendando citas reales. Los resultados, urgencias y temas clínicos siempre se derivan a una persona; la IA no diagnostica.</p>
<h3>¿La doctora tiene que instalar algo?</h3>
<p>No. Nosotros conectamos la página de Facebook, Messenger, la agenda y los avisos. La doctora solo autoriza el acceso a su página y recibe sus citas en un panel simple.</p>
<h3>¿Cuánto cuesta Recepcion Medica?</h3>
<p>Cuesta $2,500 MXN al mes por consultorio, con instalación y soporte incluidos. Por ahora atiende Messenger y correo; no incluye WhatsApp ni llamadas.</p>
</section>
<section class="wide"><h2>Guías para consultorios</h2><p><a href="/secretaria-virtual-ginecologia">Secretaria virtual para ginecólogas</a> · <a href="/recepcionista-virtual-consultorio">Recepcionista virtual para consultorio médico</a> · <a href="/agendar-citas-messenger">Cómo agendar citas por Messenger sin empalmes</a></p></section>
</main>
<footer>
<p><strong>Recepcion Medica</strong> · Secretaria IA para consultorios ·
<a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a></p>
<p><a href="/privacidad">Aviso de privacidad</a>
<a href="/terminos">Términos del servicio</a>
<a href="/eliminar-datos">Eliminar mis datos</a></p>
</footer>
</body>
</html>`;


type SeoPage={path:string;title:string;desc:string;h1:string;intro:string;sections:[string,string][];faq:[string,string][]};
export const SEO_PAGES:SeoPage[]=[
{path:'/secretaria-virtual-ginecologia',title:'Secretaria virtual para ginecólogas | Recepcion Medica',desc:'Secretaria virtual con IA para consultorios de ginecología en México: atiende por Messenger, agenda citas sin empalmes y manda recordatorios. $2,500 MXN/mes.',h1:'Secretaria virtual para ginecólogas que agenda por Messenger',intro:'Si tus pacientes te escriben por Facebook y se quedan sin respuesta entre consulta y consulta, Recepcion Medica contesta por ti con trato de usted, ofrece tus horarios reales y deja la cita reservada sin empalmes.',sections:[['Pensada para ginecología, no un chatbot genérico','Informa el precio y lo que incluye tu chequeo tal como tú lo defines, da los requisitos del estudio que configures y pide nombre completo, teléfono y correo obligatorio antes de confirmar. Resultados, urgencias y temas clínicos se derivan a una persona: la IA no diagnostica ni interpreta estudios.'],['Agenda real, sin doble cita','Ofrece solo espacios libres de tu agenda, protege el horario mientras la paciente da sus datos y confirma por correo y Messenger, con recordatorio a las 9:00 a. m. del día de la cita y otro 2 horas antes. Si conectas Google Calendar, respeta tus horarios ocupados y copia cada cita nueva.'],['Tú no instalas nada','Nosotros conectamos tu página de Facebook y Messenger, tu agenda y tus avisos. Tú solo autorizas el acceso a tu página y recibes tus citas en un panel simple, instalable en el celular.']],faq:[['¿La secretaria virtual atiende urgencias?','No. Ante una urgencia indica llamar al 911 o acudir a urgencias y deriva a una persona.'],['¿Cuánto cuesta?','$2,500 MXN al mes por consultorio, con instalación y soporte incluidos. Por ahora atiende Messenger y correo; no incluye WhatsApp ni llamadas.']]},
{path:'/recepcionista-virtual-consultorio',title:'Recepcionista virtual para consultorio médico | Recepcion Medica',desc:'Recepcionista virtual con IA para consultorios en México: responde por Messenger, agenda citas, confirma y recuerda. Instalación incluida por $2,500 MXN/mes.',h1:'Recepcionista virtual para tu consultorio médico',intro:'Una recepcionista virtual que no se enferma ni se va a comer: contesta los mensajes de tu página de Facebook, agenda en tus horarios reales y avisa a cada paciente su confirmación y recordatorios.',sections:[['Qué hace por tu consultorio','Responde servicios, precios y horarios que tú defines; ofrece solo espacios disponibles; pide los datos necesarios una sola vez; reserva sin empalmes y pasa a una persona lo clínico, lo urgente o lo que salga de sus reglas.'],['Panel y página de reservas incluidos','Agenda, conversaciones, pacientes y horarios en un panel privado, más una página pública para que tus pacientes reserven en línea con la misma agenda. Cada consultorio ve solo sus propios datos.'],['Precio claro en pesos','$2,500 MXN al mes por consultorio con instalación y soporte incluidos, acordado por escrito antes de activar. Sin WhatsApp ni llamadas por el momento: el canal es Messenger y correo.']],faq:[['¿Reemplaza a mi recepcionista?','La apoya o cubre los mensajes de Facebook fuera de horario; tu equipo puede tomar cualquier conversación cuando haga falta.'],['¿Sirve fuera de ginecología?','Sí: odontología, psicología, nutrición, fisioterapia y demás especialidades que agendan por horario.']]},
{path:'/agendar-citas-messenger',title:'Agendar citas por Messenger sin empalmes | Recepcion Medica',desc:'Cómo agendar citas médicas por Facebook Messenger con IA: horarios reales, datos completos, confirmación por correo y recordatorios automáticos.',h1:'Agendar citas por Messenger, sin empalmes ni mensajes sin contestar',intro:'Tus pacientes ya están en Facebook. Recepcion Medica convierte esos mensajes en citas confirmadas: responde, ofrece horarios libres y reserva en el momento, sin que tengas que estar pegada al celular.',sections:[['Así fluye una cita','La paciente escribe a tu página; la asistente informa precio y horarios, ofrece espacios reales, pide nombre, teléfono y correo, y al confirmar manda la cita por correo y Messenger con recordatorios a las 9:00 a. m. y 2 horas antes.'],['Sin doble cita y sin datos repetidos','El horario se aparta mientras la paciente completa sus datos y nadie más lo puede tomar. Si cambia de horario o se sale del orden, la asistente recuerda lo que ya dio y no vuelve a pedirlo.'],['Cancelar y reagendar también','La paciente puede cancelar o cambiar su cita desde su enlace seguro o escribiendo por Messenger, y el horario liberado puede ofrecerse a la lista de espera.']],faq:[['¿Necesito WhatsApp?','No. El canal es Facebook Messenger y correo; WhatsApp y llamadas no están incluidos por ahora.'],['¿Qué pasa si una paciente no confirma?','El apartado temporal se libera solo y el horario vuelve a estar disponible para otra paciente.']]}];
function seoHtml(pg:SeoPage){const faq={"@context":"https://schema.org","@type":"FAQPage","mainEntity":pg.faq.map(([q,a])=>({"@type":"Question","name":q,"acceptedAnswer":{"@type":"Answer","text":a}}))};
return `<!doctype html><html lang="es-MX"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="${pg.desc}"><meta name="robots" content="index,follow,max-image-preview:large"><meta property="og:type" content="article"><meta property="og:site_name" content="Recepcion Medica"><meta property="og:title" content="${pg.title}"><meta property="og:description" content="${pg.desc}"><meta property="og:url" content="https://recepcionmedica.com${pg.path}"><meta property="og:image" content="https://recepcionmedica.com/icons/icon-512.png"><link rel="canonical" href="https://recepcionmedica.com${pg.path}"><title>${pg.title}</title><script type="application/ld+json">${JSON.stringify(faq)}</script><style>body{font-family:Georgia,serif;color:#2b2320;background:#fdfaf7;margin:0;line-height:1.65}header,main,footer{max-width:820px;margin:0 auto;padding:0 1.25rem}header{padding-top:1.5rem}.logo{font-size:1.3rem;font-weight:700;color:#2b2320;text-decoration:none}.logo span{color:#a55e6a}h1{font-size:clamp(2rem,5.5vw,3rem);line-height:1.15}.lead{font-size:1.15rem;color:#5b4a44}p{color:#5b4a44}.btn{display:inline-block;padding:.85rem 1.5rem;border-radius:999px;background:#a55e6a;color:#fff;text-decoration:none}footer{border-top:1px solid #eadfd8;margin-top:2rem;padding-top:1.5rem;padding-bottom:2.5rem}footer a{color:#8a4b58;margin-right:1rem}</style></head><body><header><a class="logo" href="/">Recepcion <span>Medica</span></a></header><main><h1>${pg.h1}</h1><p class="lead">${pg.intro}</p>${pg.sections.map(([h,t])=>`<section><h2>${h}</h2><p>${t}</p></section>`).join('')}<section><h2>Preguntas frecuentes</h2>${pg.faq.map(([q,a])=>`<h3>${q}</h3><p>${a}</p>`).join('')}</section><p><strong>$2,500 MXN/mes</strong> con instalación y soporte incluidos.</p><p><a class="btn" href="mailto:${CONTACT_EMAIL}?subject=Quiero%20Recepcion%20Medica%20para%20mi%20consultorio">Quiero Recepcion Medica</a></p><p><a href="/">Secretaria IA para consultorios</a> · <a href="/secretaria-virtual-ginecologia">Secretaria virtual para ginecólogas</a> · <a href="/recepcionista-virtual-consultorio">Recepcionista virtual</a> · <a href="/agendar-citas-messenger">Citas por Messenger</a></p></main><footer><p><a href="/privacidad">Aviso de privacidad</a><a href="/terminos">Términos</a><a href="/eliminar-datos">Eliminar mis datos</a></p></footer></body></html>`;}
export const SEO_HTML:Record<string,string>=Object.fromEntries(SEO_PAGES.map(pg=>[pg.path,seoHtml(pg)]));

export const brandRouter = new Hono<{ Bindings: Env }>();

async function serveBrand(
  c: Context<{ Bindings: Env }>,
  next: () => Promise<void>,
  html: string = BRAND_HTML,
): Promise<Response | void> {
  let hostname = '';
  try {
    hostname = new URL(c.req.url).hostname;
  } catch {
    hostname = '';
  }
  if (resolveTenantHost(hostname).kind !== 'brand') return next();
  c.header('Content-Type', 'text/html; charset=utf-8');
  c.header('Cache-Control', 'public, max-age=300');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; " +
      "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  );
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  return c.body(html);
}

brandRouter.get('/', serveBrand);
brandRouter.get('/index.html', serveBrand);
for (const pg of SEO_PAGES) brandRouter.get(pg.path, (c,next)=>serveBrand(c,next,SEO_HTML[pg.path]));

export const ROBOTS_TXT = `User-agent: *
Allow: /
Disallow: /admin
Disallow: /api/
Disallow: /resultados
Disallow: /manage/

Sitemap: https://recepcionmedica.com/sitemap.xml
`;

export const SITEMAP_XML = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://recepcionmedica.com/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>
  <url><loc>https://recepcionmedica.com/secretaria-virtual-ginecologia</loc><changefreq>monthly</changefreq><priority>0.9</priority></url>
  <url><loc>https://recepcionmedica.com/recepcionista-virtual-consultorio</loc><changefreq>monthly</changefreq><priority>0.9</priority></url>
  <url><loc>https://recepcionmedica.com/agendar-citas-messenger</loc><changefreq>monthly</changefreq><priority>0.8</priority></url>
  <url><loc>https://recepcionmedica.com/privacidad</loc><changefreq>monthly</changefreq><priority>0.5</priority></url>
  <url><loc>https://recepcionmedica.com/terminos</loc><changefreq>monthly</changefreq><priority>0.5</priority></url>
  <url><loc>https://recepcionmedica.com/eliminar-datos</loc><changefreq>monthly</changefreq><priority>0.4</priority></url>
</urlset>
`;

async function serveBrandText(
  c: Context<{ Bindings: Env }>,
  next: () => Promise<void>,
  body: string,
  contentType: string,
): Promise<Response | void> {
  let hostname = '';
  try { hostname = new URL(c.req.url).hostname; } catch { hostname = ''; }
  if (resolveTenantHost(hostname).kind !== 'brand') return next();
  c.header('Content-Type', contentType);
  c.header('Cache-Control', 'public, max-age=3600');
  c.header('X-Content-Type-Options', 'nosniff');
  return c.body(body);
}

brandRouter.get('/robots.txt', (c, next) => serveBrandText(c, next, ROBOTS_TXT, 'text/plain; charset=utf-8'));
brandRouter.get('/sitemap.xml', (c, next) => serveBrandText(c, next, SITEMAP_XML, 'application/xml; charset=utf-8'));
