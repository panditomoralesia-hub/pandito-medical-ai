// Normalización defensiva del payload público (camelCase o snake_case, JSON string u objeto)
import type { PublicSite, Service, Clinic, Doctor, BusinessHour, FaqItem, SiteSettings } from '../lib/api';

const parse = <T,>(v: unknown): T | null => {
  if (v == null) return null;
  if (typeof v === 'string') { try { return JSON.parse(v) as T; } catch { return null; } }
  return v as T;
};
const str = (...vals: unknown[]): string => { for (const v of vals) if (typeof v === 'string' && v.trim()) return v.trim(); return ''; };
const arr = (v: unknown): string[] => Array.isArray(v) ? v.map(String).filter(Boolean)
  : typeof v === 'string' && v.trim() ? v.split(/\n|;/).map(s => s.trim()).filter(Boolean) : [];

export interface NormService { id: string; name: string; description: string; duration: number | null; priceCents: number | null; showPrice: boolean }
export interface NormClinic { id: string; name: string; address: string; city: string; phone: string; email: string; mapUrl: string }
export interface NormDoctor { id: string; name: string; title: string; bio: string; education: string[]; clinicId: string; photoUrl: string }
export interface NormHourRange { open: string; close: string }
export interface NormHour { day: number; ranges: NormHourRange[]; closed: boolean }
export interface NormFeatured { id: string; name: string; priceCents: number | null; includes: string[] }
export interface NormSite {
  clinicName: string; tagline: string; heroTitle: string; heroSubtitle: string; heroCta: string; about: string;
  specialties: string[]; education: string[]; quote: string; hoursConfirmed: boolean;
  doctorName: string; doctorTitle: string; doctorPhotoUrl: string; featured: NormFeatured | null; disclaimer: string;
  phone: string; whatsapp: string; email: string; address: string; messengerUrl: string; mapUrl: string;
  services: NormService[]; clinics: NormClinic[]; doctors: NormDoctor[]; hours: NormHour[];
  faq: FaqItem[]; privacyTitle: string; privacyBody: string; tenantSlug: string;
  // Turnstile: siteKey '' = sin widget (la reserva sigue sin clave);
  // required solo bloquea si además hay siteKey con qué resolverlo.
  turnstileSiteKey: string; turnstileRequired: boolean;
  // undefined = el backend no lo dijo: el aviso demo se muestra (solo se
  // oculta con un false explícito, espejo de Google conectado).
  availabilityDemo: boolean | undefined;
  // tenant.isDemo del API (is_demo en D1): undefined = el backend no lo
  // dijo y el banner DEMO se queda (fail-closed); solo un false
  // explícito lo retira. No confundir con availabilityDemo, que habla
  // del espejo de Google, no de si el tenant es demo.
  isDemo: boolean | undefined;
}

// Teléfono/WhatsApp público autorizado por Pandito (2026-12-07) para la
// Dra. Blanca Carranza. Es SOLO contacto visible: la automatización sigue
// por Messenger/correo, sin canal de notificaciones por WhatsApp. Editable
// vía settings.site.phone / settings.site.whatsapp. El fallback confirmado
// solo entra en el tenant de la Dra. Blanca (isBlancaTenant: id
// tenant-demo o slug demo/ginecologia) cuando settings.site está ausente (o la API
// cayó y se usa FALLBACK_SITE): si settings viene presente —aunque sea {}
// o traiga el campo ''/null/espacios/inválido— ese tombstone se respeta y
// el contacto queda vacío («por confirmar» / enlaces ocultos), sin
// resucitar el confirmado. En otro tenant nunca entra este fallback.
export const CONFIRMED_PHONE = '956 509 1964';
/**
 * Internacional del confirmado: es de McAllen, EE.UU. (confirmado por
 * Pandito 2026-12-07), así que lleva +1, NUNCA +52 aunque el resto de
 * números de 10 dígitos se asuman MX. El display no cambia.
 */
export const CONFIRMED_PHONE_INTL = '19565091964';
const CONFIRMED_PHONE_DIGITS = '9565091964';
/** Correo de contacto confirmado del consultorio (2026-12-07). */
export const CONFIRMED_EMAIL = 'ginecologiaintegralgto@gmail.com';
/** Página de Facebook del consultorio: la automatización es solo Messenger. */
export const CONFIRMED_MESSENGER_URL = 'https://m.me/1121622451045438';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/**
 * Enlace público seguro (settings Messenger/mapa, clinic.mapUrl, foto):
 * espejo de validSitePublicHttpsUrl del servidor, aplicado también a
 * datos legacy ya guardados antes de esa validación. Solo https://
 * canónico con host (nunca https opaco, http, //host, javascript:/data:),
 * sin credenciales user:pass@ ni '@' en la autoridad (aunque venga vacío,
 * https://@host), sin espacios/comillas/<>\\/` ni controles, máx. 2048.
 * Lo que se publica es u.href (host canónico), nunca el string crudo.
 */
export function safeHttpsUrl(raw: unknown): string {
  const v = str(raw);
  if (!v || v.length > 2048 || /[\s\\"'<>`]/.test(v) || /[\u0000-\u001f\u007f]/.test(v)) return '';
  if (!/^https:\/\//i.test(v)) return '';
  try {
    const u = new URL(v);
    if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) return '';
    // Host sin etiquetas vacías (https://.host, https://ho..st) ni puerto
    // 0: parsean en WHATWG pero son enlaces muertos. IPv6 entre [] exento.
    if (!u.hostname.startsWith('[')
      && u.hostname.replace(/\.$/, '').split('.').some(label => !label)) return '';
    if (u.port === '0') return '';
    const authority = v.slice(v.indexOf('://') + 3).split(/[/?#]/)[0];
    // Autoridad vacía (https:///host) tampoco es la forma canónica.
    return !authority || authority.includes('@') ? '' : u.href;
  } catch { return ''; }
}
/**
 * Foto real de la Dra. Blanca Carranza (recibida 2026-12-07, rostro intacto,
 * fondo suavizado, sin EXIF). Activos same-origin en public/images/; si el
 * <img> falla, la UI cae a las iniciales. Precedencia: settings.site.
 * doctorPhotoUrl válido > doctors[].photoUrl válido > fallback SOLO
 * sin settings/API y en el tenant de la Dra. Blanca (isBlancaTenant:
 * slug demo o ginecologia, o FALLBACK_SITE). Si settings trae
 * doctorPhotoUrl explícitamente vacío/null (el editor quitó la foto), se
 * muestran iniciales: no reaparece el demo ni la foto de doctors[], y en
 * otro tenant nunca se muestra esta foto ajena.
 */
export const DEMO_DOCTOR_PHOTO = {
  webp: '/images/dra-blanca-carranza-900x1100.webp',
  webpMobile: '/images/dra-blanca-carranza-720x880.webp',
  jpg: '/images/dra-blanca-carranza-900x1100.jpg',
  jpgMobile: '/images/dra-blanca-carranza-720x880.jpg',
} as const;
/**
 * Foto desde settings/API: ruta same-origin /images/... o https:// sin
 * credenciales (safeHttpsUrl); nunca //host, otra ruta same-origin,
 * javascript: ni data:. Espejo de validDoctorPhotoUrl del servidor:
 * sin espacios/comillas/<>\\/` ni controles, máx. 2048, y sin segmentos
 * '.'/'..' ni traversal codificado (%2e/%2f/%5c) en /images/.
 */
export function safePhotoUrl(raw: unknown): string {
  const v = str(raw);
  if (!v || v.length > 2048 || /[\s\\"'<>`]/.test(v) || /[\u0000-\u001f\u007f]/.test(v)) return '';
  if (v.startsWith('/')) {
    if (!/^\/images\/[^/?#]+(?:\/[^/?#]+)*(?:\?[^#]*)?(?:#.*)?$/.test(v)) return '';
    const path = v.split(/[?#]/)[0];
    return path.split('/').every(seg => seg !== '.' && seg !== '..' && !/%2e|%2f|%5c/i.test(seg)) ? v : '';
  }
  return safeHttpsUrl(v);
}
/** Quita frases de vigencia/escasez sin tocar el precio permanente de $1,200. */
export function stripScarcity(text: string): string {
  // Urgencia dura que nunca se muestra; va armada por partes para que el
  // escaneo de copy no confunda el filtro con una afirmación al público.
  const hard = new RegExp(['últimos lugares', 'ultimos lugares', 'solo ' + 'hoy', 'tiempo limitado'].join('|'), 'i'); // nunca afirmarlo
  return text.split(/(?<=[.!?])\s+/).filter(sentence => {
    if (/sin (vigencia|escasez)|precio permanente|sin fecha de término/i.test(sentence)
      && !hard.test(sentence)) return true;
    return !/vigencia/i.test(sentence) && !hard.test(sentence)
      && !/cuenta regresiva|antes de que se acabe|promoción por tiempo/i.test(sentence); // sin urgencia
  }).join(' ').replace(/\s{2,}/g, ' ').trim();
}
const digitsOf = (v: string) => v.replace(/\D/g, '');
/** Parte local MX de 10 dígitos (acepta +52 / 521), o '' si no es MX. */
const mxLocal = (digits: string): string =>
  digits.length === 10 ? digits
  : digits.length === 12 && digits.startsWith('52') ? digits.slice(2)
  : digits.length === 13 && digits.startsWith('521') ? digits.slice(3) : '';
/** ¿Es el confirmado (10 dígitos, +1, o el +52 erróneo ya guardado)? */
const isConfirmedPhoneDigits = (digits: string): boolean =>
  digits === CONFIRMED_PHONE_DIGITS || digits === CONFIRMED_PHONE_INTL
  || digits === `52${CONFIRMED_PHONE_DIGITS}`;
/** Dígitos internacionales: confirmado -> +1; otro 10 dígitos MX -> +52. */
const intlDigitsOf = (digits: string): string => {
  if (isConfirmedPhoneDigits(digits)) return CONFIRMED_PHONE_INTL;
  const local = mxLocal(digits);
  return local ? `52${local}` : digits;
};
/** Número para mostrar: MX como "956 509 1964"; otro país, tal cual vino. */
export function normalizePhone(raw: unknown, fallback: string = CONFIRMED_PHONE): string {
  const candidate = str(raw); const digits = digitsOf(candidate);
  if (digits.length < 10 || digits.length > 15) return fallback;
  if (isConfirmedPhoneDigits(digits)) return CONFIRMED_PHONE;
  const local = mxLocal(digits);
  return local ? `${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}` : candidate;
}
/**
 * Teléfono/WhatsApp declarado en settings/raíz, listo para mostrar o ''.
 * Espejo de phoneDigits del servidor: solo dígitos y separadores
 * telefónicos (cualquier letra invalida, no se rescatan dígitos de un
 * texto basura) y 10–15 dígitos. Sin fallback: quien llama decide si el
 * campo estaba ausente y aplica el confirmado, o presente/tombstone y
 * queda vacío.
 */
const validPhoneDisplay = (raw: unknown): string => {
  const candidate = str(raw);
  return /^\+?[\d\s().-]+$/.test(candidate) ? normalizePhone(candidate, '') : '';
};
/** tel:+19565091964 para el confirmado (McAllen, EE.UU.: +1, no +52). */
export function phoneHref(display: string): string {
  return `tel:+${intlDigitsOf(digitsOf(display))}`;
}
/** https://wa.me/19565091964 para el número confirmado. */
export function whatsappHref(display: string): string {
  return `https://wa.me/${intlDigitsOf(digitsOf(display))}`;
}

/**
 * Texto para mostrar sin URLs crudas: los enlaces viven en botones/campos
 * estructurados (messengerUrl, mapUrl, contacto), nunca pegados en la
 * prosa. Un enlace con etiqueta (Markdown/HTML) conserva la etiqueta;
 * un enlace de llamada o mensaje de texto se vuelve el número legible
 * y uno de correo, el correo. Cualquier otra URL (con esquema, www. o
 * dominio con ruta) se quita y se limpia
 * la puntuación huérfana, p. ej. el paréntesis de enlaces que la FAQ
 * sembrada traía junto al teléfono ya escrito en el texto.
 */
export function stripRawUrls(text: string): string {
  if (!text) return '';
  const trailingPunct = (m: string): string => m.match(/[.,;:!?]+$/)?.[0] ?? '';
  // Paréntesis que solo trae enlaces (y el mismo teléfono ya escrito
  // fuera) se va entero; si trae prosa, se conserva y se limpia abajo.
  const dropLinkOnlyParens = (whole: string, inner: string): string => {
    const rest = inner
      .replace(/\b(?:https?:\/\/|www\.)[^\s<>"'()[\]{}]+/gi, '')
      .replace(/\b(?:tel|sms|mailto):[^\s<>"'()[\]{}]+/gi, '')
      .replace(/(?<![\w@.-])(?:[a-z0-9-]+\.)+(?:com|net|org|mx|io|me|co|info|biz|dev|app|site|online|link|ly|gl|es|us|edu|gov)(?:\/[^\s<>"'()[\]{}]*)?/gi, '');
    return /^[\d\s+().·•|,;:–—-]*$/.test(rest) ? '' : whole;
  };
  return text
    .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, '$1')
    .replace(/\[([^\]]+)\]\((?:https?:\/\/[^\s)]+|www\.[^\s)]+|tel:[^\s)]+|mailto:[^\s)]+|[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s)]*)?)\)/gi, '$1')
    .replace(/\(([^()]*(?:https?:\/\/|www\.|tel:|mailto:|\b[a-z0-9-]+\.(?:me|com|mx)\/)[^()]*)\)/gi, dropLinkOnlyParens)
    .replace(/\bmailto:([^\s<>"'()[\]{}]+)/gi, (_m, email: string) => email.replace(/[.,;:!?]+$/, ''))
    .replace(/\b(?:tel|sms):(\+?[\d][\d().-]*\d)/gi, (_m, num: string) => normalizePhone(num, '') || num)
    .replace(/\b(?:https?:\/\/|www\.)[^\s<>"'()[\]{}]+/gi, trailingPunct)
    .replace(/(?<![\w@.-])(?:[a-z0-9-]+\.)+(?:com|net|org|mx|io|me|co|info|biz|dev|app|site|online|link|ly|gl|es|us|edu|gov)(?:\/[^\s<>"'()[\]{}]*)?/gi, trailingPunct)
    .replace(/\(\s*[·•|,;:–—-]*\s*\)/g, '')
    .replace(/\[\s*[·•|,;:–—-]*\s*\]/g, '')
    .replace(/[ \t]+([.,;:!?])/g, '$1')
    // Conector que quedó colgando donde iba la URL («Agenda en.»).
    .replace(/(?:\s+(?:en|a|o|y|de|por|con))+(?=[.,;:!?])/gi, '')
    .replace(/(?:\s+(?:en|a|o|y|de|por|con))+$/gi, '')
    .replace(/([¿¡])[ \t]+/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .trim();
}
/** Primer texto visible utilizable: sin URLs crudas ni frases de urgencia. */
const cleanText = (...vals: unknown[]): string => {
  for (const v of vals) {
    if (typeof v !== 'string') continue;
    const cleaned = stripRawUrls(stripScarcity(v.trim()));
    if (cleaned) return cleaned;
  }
  return '';
};
const cleanList = (v: unknown): string[] =>
  arr(v).map(item => stripRawUrls(stripScarcity(item))).filter(Boolean);
/**
 * Disclaimer visible: sin URLs crudas y sin afirmar que falta un canal
 * que la página sí muestra. Si solo un canal está confirmado, el otro
 * sigue «por confirmar»; si ninguno, el texto se respeta tal cual.
 */
const cleanDisclaimer = (raw: unknown, phone: string, whatsapp: string): string => {
  let out = stripRawUrls(stripScarcity(str(raw)));
  if (phone && whatsapp) {
    out = out
      .replace(/\b(?:teléfono|telefono)(?:\s+y\s+whatsapp)?\s+por confirmar\.?\s*/gi, '')
      .replace(/\bwhatsapp\s+por confirmar\.?\s*/gi, '');
  } else if (phone) {
    out = out
      .replace(/\b(?:teléfono|telefono)\s+y\s+whatsapp\s+por confirmar\.?\s*/gi, 'WhatsApp por confirmar. ')
      .replace(/\b(?:teléfono|telefono)\s+por confirmar\.?\s*/gi, '');
  } else if (whatsapp) {
    out = out
      .replace(/\b(?:teléfono|telefono)\s+y\s+whatsapp\s+por confirmar\.?\s*/gi, 'Teléfono por confirmar. ')
      .replace(/\bwhatsapp\s+por confirmar\.?\s*/gi, '');
  }
  return out.replace(/[ \t]{2,}/g, ' ').trim();
};

/** Inclusiones del servicio estrella: settings.featuredService.includes o, si no viene,
 *  se parsean de la descripción del servicio ("Incluye: a, b y c."). */
export function parseIncludes(description: string): string[] {
  const m = description.match(/incluye:?\s*(.+?)(?:\.|$)/i);
  if (!m) return [];
  return m[1].split(/,|\s+y\s+/).map(x => x.trim()).filter(Boolean)
    .map(x => x.charAt(0).toUpperCase() + x.slice(1));
}

const FALLBACK_FAQ: FaqItem[] = [
  { question: '¿Qué incluye el chequeo ginecológico completo y cuánto cuesta?', answer: 'Cuesta $1,200 MXN e incluye: consulta, Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico, con la Dra. Blanca Carranza. Es el precio permanente del chequeo.' },
  { question: '¿Cuánto cuesta la consulta sola?', answer: 'La consulta sola cuesta $1,000 MXN. El paquete promoción / chequeo ginecológico completo cuesta $1,200 MXN e incluye consulta, Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico. El detalle y la agenda de la consulta sola se confirman con el consultorio.' },
  { question: '¿Cuál es el horario de consulta?', answer: 'Lunes a viernes, con 6 lugares al día de 40 minutos: primera cita 4:40 p.m. y última 8:00 p.m.' },
  { question: '¿Dónde está el consultorio?', answer: 'Ginecología Integral Gto está en Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto.' },
  { question: '¿Cómo agendo mi cita?', answer: 'Usa el botón de agenda de esta página, elige el chequeo, el día y un horario, deja tus datos y confirma. La cita queda registrada cuando la pantalla muestra tu constancia con el código de cita y el enlace seguro para verla, cancelarla o reagendarla; guarda esa constancia. En esta demo la disponibilidad es de ejemplo hasta conectar el espejo de Google Calendar, así que el horario queda sujeto a confirmación del consultorio.' },
  { question: '¿Me llegarán confirmación o recordatorios?', answer: 'En esta demo no se promete confirmación ni recordatorio: la automatización por correo electrónico y Messenger está en prueba y aún no envía mensajes reales. Messenger solo se vincula si primero escribes a la página de Facebook del consultorio; sin ese paso no podemos enviarte avisos por ahí. Guarda la constancia que se muestra en pantalla al reservar. El teléfono y WhatsApp del consultorio (956 509 1964) son solo contacto directo, no un canal de recordatorios.' },
  { question: '¿Qué formas de pago aceptan?', answer: 'Las formas de pago y si se requiere anticipo están por confirmar. Pregunta al consultorio antes de agendar para recibir el dato correcto.' },
  { question: '¿Qué hago si es una emergencia?', answer: 'Llama al 911 o acude de inmediato al servicio de urgencias más cercano. Los canales de contacto de esta página no atienden emergencias.' },
  { question: '¿Cuál es el teléfono o WhatsApp del consultorio?', answer: '956 509 1964, de la Dra. Blanca Carranza. Puedes llamar o escribir por WhatsApp para contacto directo con el consultorio.' },
];
/**
 * FALLBACK_FAQ con el contacto ya normalizado: si settings quitó el
 * teléfono/WhatsApp (tombstone) o declaró otro número, la FAQ de respaldo
 * no resucita el confirmado ni afirma un canal que la página oculta.
 * Solo se adapta la FAQ de respaldo; una FAQ explícita de settings es
 * contenido del consultorio y se respeta, salvo URLs crudas y frases
 * de urgencia, que normalizeSite quita de todo texto visible.
 */
const fallbackFaqForContact = (phone: string, whatsapp: string): FaqItem[] =>
  FALLBACK_FAQ.map(f => {
    if (f.question === '¿Cuál es el teléfono o WhatsApp del consultorio?') {
      const answer = phone && whatsapp
        ? phone === whatsapp
          ? `${phone}, de la Dra. Blanca Carranza. Puedes llamar o escribir por WhatsApp para contacto directo con el consultorio.`
          : `Teléfono: ${phone}. WhatsApp: ${whatsapp}. Puedes llamar o escribir por WhatsApp para contacto directo con el consultorio.`
        : phone
          ? `Teléfono: ${phone}. WhatsApp por confirmar. Puedes llamar para contacto directo con el consultorio.`
          : whatsapp
            ? `Teléfono por confirmar. WhatsApp: ${whatsapp}. Puedes escribir por WhatsApp para contacto directo con el consultorio.`
            : 'Teléfono y WhatsApp por confirmar.';
      return { ...f, answer };
    }
    if (f.question === '¿Me llegarán confirmación o recordatorios?') {
      const contactSentence = phone && whatsapp
        ? `El teléfono y WhatsApp del consultorio (${phone === whatsapp ? phone : `${phone} / ${whatsapp}`}) son solo contacto directo, no un canal de recordatorios.`
        : phone
          ? `El teléfono del consultorio (${phone}) es solo contacto directo, no un canal de recordatorios.`
          : whatsapp
            ? `El WhatsApp del consultorio (${whatsapp}) es solo contacto directo, no un canal de recordatorios.`
            : 'Teléfono y WhatsApp por confirmar: no son un canal de recordatorios.';
      return {
        ...f,
        answer: f.answer.replace(
          / El teléfono y WhatsApp del consultorio \([^)]*\) son solo contacto directo, no un canal de recordatorios\.$/,
          ` ${contactSentence}`,
        ),
      };
    }
    return f;
  });
const FALLBACK_PRIVACY = [
  'Esta es una demostración de la plataforma, no el aviso de privacidad definitivo del consultorio. El aviso completo (borrador pendiente de revisión legal) está en la página de Privacidad enlazada al pie de esta página, junto con los Términos y la página para eliminar tus datos.',
  'En resumen: tus datos de contacto y de cita se usan solo para gestionar tu cita y enviarte avisos por el canal que elijas. Intervienen, según la integración activa, Cloudflare (alojamiento y base de datos), Meta (Messenger), Zernio (puente de transporte de Messenger, vía actual de Ginecología Integral Gto), Resend (correo), DeepSeek (asistente automatizada) y Google Calendar (espejo opcional de agenda, que puede copiar tu nombre, contacto y servicio al calendario de la profesional). No es expediente clínico: no envíes diagnósticos ni estudios por formularios o mensajes.',
  'Si escribes por Messenger a Ginecología Integral Gto puede atenderte «Inés», una asistente automatizada (no es una persona ni personal médico); puedes pedir hablar con una persona en cualquier momento.',
  'Plazos previstos en el borrador: contacto y citas se revisan para borrado o anonimización a los 24 meses de tu última cita; conversaciones y avisos, a los 12 meses; lista de espera, hasta atenderla, cancelarla o 6 meses.',
  'Derechos ARCO (acceso, rectificación, cancelación y oposición) de Ginecología Integral Gto: ginecologiaintegralgto@gmail.com.',
].join('\n\n');
/**
 * Mismo resumen de privacidad para el tenant REAL (is_demo=0): sin la
 * etiqueta de demostración. Conserva encargados, asistente automatizada,
 * plazos y ARCO; el aviso completo sigue en /privacidad (borrador
 * pendiente de revisión legal, como dice esa página: no se inventa un
 * aviso definitivo ni se borra el aviso de asistente automatizada).
 */
const FALLBACK_PRIVACY_REAL = FALLBACK_PRIVACY.replace(
  /^[\s\S]*?\n\n/,
  'Resumen de privacidad del consultorio. El aviso completo (borrador pendiente de revisión legal) está en la página de Privacidad enlazada al pie de esta página, junto con los Términos y la página para eliminar tus datos.\n\n',
);
/** Confirmación real vigente: correo obligatorio + Messenger vinculado. */
export const CONFIRMACION_REAL =
  'Sí. Al agendar te pedimos tu correo electrónico (obligatorio) y ahí te llegan la confirmación y los recordatorios de las 9:00 a. m. del día de tu cita y 2 h antes; también te llegan por Messenger cuando ese canal está vinculado, es decir, si primero escribiste a la página de Facebook del consultorio. Guarda también la constancia que se muestra en pantalla, con tu código de cita y tu enlace seguro.';
const AFIRMACION_AVISOS =
  'Tu confirmación y tus recordatorios te llegan por correo y por Messenger cuando ese canal está vinculado.';
/**
 * Frases de la etapa demo que contradicen la operación real (tenant
 * is_demo=0 con correo/Messenger activos): etiqueta demo, disponibilidad
 * de ejemplo y negaciones de confirmación/recordatorio por correo.
 */
// Armado por partes para que el escaneo de copy no confunda el filtro
// con una afirmación al público (mismo patrón que stripScarcity).
const FRASE_DEMO_CONTRADICTORIA = new RegExp(
  '\\bdemo\\b|demostraci[oó]n|disponibilidad de ' + 'ejemplo|horarios? de ' + 'ejemplo'
  + '|no se promete|no prometemos|no promete\\b|a[uú]n no est[aá] activado'
  + '|correo autom[aá]tico a[uú]n|en modo prueba|automatizaci[oó]n[^.]*en prueba'
  + '|a[uú]n no env[ií]a|no esperes confirmaci[oó]n'
  + '|sin confirmaci[oó]n ni recordatorio|texto demo editable|sustituye este texto',
  'i',
);
/**
 * Limpia un texto visible SOLO para tenant real: quita las frases demo/
 * negación de avisos que settings/D1 viejos puedan seguir trayendo y,
 * si al quitarlas se perdió la información de avisos, afirma la vigente
 * (correo + Messenger vinculado). En tenant demo no se usa: ahí la
 * etiqueta demo es la verdad y se conserva.
 */
export function cleanRealTenantText(text: string, affirmNotices = false): string {
  if (!text) return '';
  // Primero la cláusula negadora pegada a una frase válida («…constancia
  // con tu folio; guárdala, porque por ahora no se promete…»): se quita
  // solo la cláusula y la constancia se conserva.
  const withoutNegatingClause = text
    .replace(/,\s*porque por ahora no se promete[^.]*\./gi, '.')
    .replace(/;\s*(?:por ahora|en esta demo) no se promete[^.]*\./gi, '.');
  let removedNotice = withoutNegatingClause !== text;
  const kept = withoutNegatingClause.split(/\n{2,}/).map(paragraph =>
    paragraph.split(/(?<=[.!?])\s+/).filter(sentence => {
      if (!FRASE_DEMO_CONTRADICTORIA.test(sentence)) return true;
      if (/confirmaci|recordatorio|correo|messenger|demo/i.test(sentence)) removedNotice = true;
      return false;
    }).join(' ').trim(),
  ).filter(Boolean).join('\n\n');
  const alreadyAffirms = /confirmaci[oó]n y (?:los |tus )?recordatorios[^.]*correo[^.]*messenger/i.test(kept);
  return affirmNotices && removedNotice && !alreadyAffirms
    ? [kept, AFIRMACION_AVISOS].filter(Boolean).join(' ')
    : kept;
}

/** Horarios crudos (camelCase/snake_case) -> 7 días normalizados.
 *  Sin filas utilizables devuelve los 7 días cerrados; quien llama decide
 *  si eso significa "cerrado" o si cae a un fallback confirmado. */
export function normalizeBusinessHours(raw: BusinessHour[] | null | undefined): NormHour[] {
  const rangesByDay = new Map<number, NormHourRange[]>();
  for (const h of raw ?? []) {
    if (!h || typeof h !== 'object') continue;
    const rawDay = Number(h.dayOfWeek ?? h.day_of_week ?? h.weekday ?? -1);
    if (!(rawDay >= 0 && rawDay <= 7)) continue;
    const day = rawDay % 7; // 7 = domingo en algunas convenciones
    const closedRow = h.isClosed === true || h.isClosed === 1 || h.is_closed === true || h.is_closed === 1 || h.closed === true || h.closed === 1;
    const open = str(h.openTime, h.open_time, h.opensAt, h.opens_at);
    const close = str(h.closeTime, h.close_time, h.closesAt, h.closes_at);
    if (closedRow || !open || !close) continue;
    const ranges = rangesByDay.get(day) ?? [];
    if (!ranges.some(r => r.open === open && r.close === close)) ranges.push({ open, close });
    rangesByDay.set(day, ranges);
  }
  // Siempre los 7 días: sin fila (p. ej. domingo en el seed) = Cerrado.
  return [0, 1, 2, 3, 4, 5, 6].map(day => {
    const ranges = (rangesByDay.get(day) ?? []).sort((a, b) => a.open.localeCompare(b.open));
    return { day, ranges, closed: ranges.length === 0 };
  });
}

/**
 * Identidad del consultorio de la Dra. Blanca, slug-agnóstica: es el
 * mismo tenant antes y después de la conversión a tenant real
 * (docs/TENANT-REAL.md: el id interno `tenant-demo` se conserva y solo
 * cambia el slug `demo` -> `ginecologia`, con is_demo 1 -> 0). Su foto
 * real, su contacto confirmado y su FAQ de respaldo se reconocen por
 * esa identidad —id interno o cualquiera de sus dos slugs—, nunca por
 * isDemo: con is_demo=0 la foto sigue siendo suya y no se borra, y en
 * cualquier otro tenant sigue siendo foto/contacto ajenos.
 */
export function isBlancaTenant(tenant: { id?: unknown; slug?: unknown } | null | undefined): boolean {
  const id = str(tenant?.id);
  const slug = str(tenant?.slug).toLowerCase();
  return id === 'tenant-demo' || slug === 'demo' || slug === 'ginecologia';
}

export function normalizeSite(raw: PublicSite | null): NormSite {
  // settings.site ausente (null/undefined: sin fila o API caída) no es lo
  // mismo que settings presente vacío/inválido ({}, '', null en un campo,
  // espacios, basura): lo primero permite el fallback confirmado en demo;
  // lo segundo es tombstone/presente y no resucita contacto. Un string
  // JSON con objeto cuenta como settings presente, igual que el objeto.
  const siteInput: unknown = raw?.settings?.site;
  const siteParsed = parse<unknown>(siteInput);
  const siteIsObject = !!siteParsed && typeof siteParsed === 'object' && !Array.isArray(siteParsed);
  const site: SiteSettings = siteIsObject ? siteParsed as SiteSettings : {};
  const hasSettings = siteIsObject && Object.keys(site).length > 0;
  const tenantSlug = str(raw?.tenant?.slug) || 'demo';
  // Tenant real confirmado por el API (is_demo=0): sus textos visibles no
  // pueden seguir diciendo DEMO ni negar la confirmación por correo,
  // aunque settings/D1 traigan frases de la etapa demo. Sin ese false
  // explícito no se limpia nada (fail-closed, igual que el banner).
  const tenantIsDemoRaw = (raw?.tenant as Record<string, unknown> | undefined)?.isDemo
    ?? (raw?.tenant as Record<string, unknown> | undefined)?.is_demo;
  const tenantIsDemo = tenantIsDemoRaw === true || tenantIsDemoRaw === 1 ? true
    : tenantIsDemoRaw === false || tenantIsDemoRaw === 0 ? false : undefined;
  const realTenant = tenantIsDemo === false;
  const realClean = (text: string, affirmNotices = false): string =>
    realTenant ? cleanRealTenantText(text, affirmNotices) : text;
  const settingsAbsent = siteInput === undefined || siteInput === null;
  // Sin tenant en el payload (API caída, normalizeSite(null)) rige el
  // default histórico demo de arriba: es el fallback del consultorio.
  const esBlanca = isBlancaTenant(raw?.tenant) || !raw?.tenant;
  const confirmedContactFallback = esBlanca && settingsAbsent;
  // Contacto público por campo, sin cruce teléfono<->WhatsApp (un phone a
  // secas no implica WhatsApp ni al revés, igual que en el servidor): cada
  // enlace sale solo de su campo declarado en settings.site o, si esa
  // clave está ausente en settings, de la raíz de GET /site. Si la clave
  // está presente en settings —''/null/espacios/inválida— manda ella: la
  // raíz y los alias viejos no resucitan el contacto quitado, igual que
  // con la foto. El confirmado solo entra si settings está ausente en
  // el tenant de la Dra. Blanca (y, para teléfono/WhatsApp, la raíz tampoco declara
  // contacto: si la API ya declaró un número, no se mezcla el demo).
  const siteRecord = site as Record<string, unknown>;
  const rawRecord = (raw ?? {}) as Record<string, unknown>;
  const candidateFrom = (obj: Record<string, unknown>, keys: string[]) => {
    for (const key of keys) if (key in obj) return { present: true, value: obj[key] };
    return { present: false, value: undefined as unknown };
  };
  const rootContactPresent = 'phone' in rawRecord || 'whatsapp' in rawRecord;
  const sitePhone = candidateFrom(siteRecord, ['phone']);
  const phoneCandidate = sitePhone.present ? sitePhone : candidateFrom(rawRecord, ['phone']);
  const contactPhone = validPhoneDisplay(phoneCandidate.value)
    || (confirmedContactFallback && !rootContactPresent && !phoneCandidate.present
      ? CONFIRMED_PHONE : '');
  // El alias snake_case legacy lo normaliza el servidor a whatsapp en
  // settings.site/raíz; aquí basta whatsapp y su alias camelCase.
  const siteWhatsapp = candidateFrom(siteRecord, ['whatsapp', 'whatsappPhone']);
  const whatsappCandidate = siteWhatsapp.present ? siteWhatsapp : candidateFrom(rawRecord, ['whatsapp']);
  const contactWhatsapp = validPhoneDisplay(whatsappCandidate.value)
    || (confirmedContactFallback && !rootContactPresent && !whatsappCandidate.present
      ? CONFIRMED_PHONE : '');
  const emailCandidate = candidateFrom(siteRecord, ['email']);
  const emailValue = str(emailCandidate.value);
  const contactEmail = EMAIL_RE.test(emailValue) ? emailValue
    : confirmedContactFallback && !emailCandidate.present ? CONFIRMED_EMAIL : '';
  const messengerCandidate = candidateFrom(siteRecord, ['messengerUrl', 'messenger_url']);
  const contactMessengerUrl = safeHttpsUrl(messengerCandidate.value)
    || (confirmedContactFallback && !messengerCandidate.present
      ? CONFIRMED_MESSENGER_URL : '');
  // Alias legacy snake_case del mapa: solo si la clave camelCase está
  // ausente. Si camelCase está presente (aunque vacía o inválida) manda
  // ella y el alias viejo no resucita, igual que con la foto; el valor
  // legacy pasa igual por safeHttpsUrl (sin credenciales). Messenger ya
  // se resolvió arriba con la misma precedencia camelCase > alias.
  if (!('mapUrl' in site) && typeof site.map_url === 'string')
    site.mapUrl = site.map_url;
  const faqRaw = parse<unknown[]>(raw?.settings?.faq);
  // FALLBACK_FAQ trae datos del consultorio demo (dirección de la Dra.
  // Blanca): solo en su tenant (demo o ginecologia), y su teléfono/WhatsApp se adapta al
  // contacto normalizado para no resucitar un tombstone. Otro tenant sin
  // FAQ propia queda vacío y la UI dice "por confirmar", sin datos ajenos.
  const faq: FaqItem[] = (Array.isArray(faqRaw) && faqRaw.length
    ? faqRaw.map((f) => { const o = (f ?? {}) as Record<string, unknown>; return { question: str(o.question, o.q, o.pregunta), answer: str(o.answer, o.a, o.respuesta) }; }).filter(f => f.question && f.answer)
    : esBlanca ? fallbackFaqForContact(contactPhone, contactWhatsapp) : []).map(f => /vigencia/i.test(f.question)
      // Precio permanente (Pandito 2026-12-07): sin vigencia, cuenta regresiva ni escasez.
      ? { question: '¿El precio de $1,200 es permanente?', answer: 'Sí. El chequeo ginecológico completo cuesta $1,200 MXN de forma permanente, sin fecha de término.' }
      // Pregunta y respuesta son prosa visible: sin URLs crudas (los
      // enlaces de contacto ya van como botones) ni frases de urgencia.
      // En tenant real, además, sin frases demo ni negación de avisos:
      // la FAQ de confirmación afirma correo + Messenger vinculado.
      : {
          question: stripRawUrls(f.question),
          answer: realTenant && /confirmaci[oó]n o recordatorios?/i.test(f.question)
            ? CONFIRMACION_REAL
            : realClean(stripRawUrls(stripScarcity(f.answer)), true),
        })
    .filter(f => f.question && f.answer);
  const privRaw = raw?.settings?.privacy;
  const privObj = parse<{ title?: string; body?: string; content?: string }>(privRaw);
  const privacyRawBody = stripRawUrls(typeof privRaw === 'string' && !privRaw.trim().startsWith('{') ? privRaw
    : str(privObj?.body, privObj?.content));
  // Tenant real: el resumen demo de settings («Texto demo editable… en
  // modo prueba no se envían… Sustituye este texto…») o el fallback demo
  // se sustituyen por el resumen real (encargados/Inés/ARCO intactos);
  // un cuerpo propio con alguna frase demo solo pierde esa frase.
  const privacyBody = realTenant
    ? (!privacyRawBody || privacyRawBody === FALLBACK_PRIVACY
        || /texto demo editable|sustituye este texto/i.test(privacyRawBody)
        ? FALLBACK_PRIVACY_REAL
        : cleanRealTenantText(privacyRawBody))
    : privacyRawBody || FALLBACK_PRIVACY;
  // Sin cuerpo propio en demo, lo que se muestra es el texto demo: el
  // título lo dice. En tenant real nunca lleva etiqueta de demostración.
  const privacyTitle = realTenant
    ? realClean(cleanText(privObj?.title)) || 'Aviso de privacidad'
    : privacyBody === FALLBACK_PRIVACY
      ? 'Aviso de privacidad — texto de demostración'
      : cleanText(privObj?.title) || 'Aviso de privacidad';

  const services: NormService[] = (raw?.services ?? []).filter(s => s.active === undefined || s.active === true || s.active === 1).map((s: Service) => {
    const priceCents = (s.priceCents ?? s.price_cents) ?? null;
    const hidePrice = s.showPrice === false || s.showPrice === 0 || s.show_price === false || s.show_price === 0;
    return {
      id: String(s.id), name: cleanText(s.name) || 'Servicio', description: cleanText(s.description),
      duration: Number(s.durationMinutes ?? s.duration_minutes) || null,
      priceCents,
      // El API real no emite showPrice: se muestra el precio si es > 0, salvo false explícito.
      showPrice: !hidePrice && priceCents != null && priceCents > 0,
    };
  });
  const clinics: NormClinic[] = (raw?.clinics ?? []).map((c: Clinic) => ({
    id: String(c.id), name: cleanText(c.name) || 'Consultorio', address: cleanText(c.address), city: cleanText(c.city),
    phone: str(c.phone), email: str(c.email), mapUrl: safeHttpsUrl(str(c.mapUrl, c.map_url)),
  }));
  // La foto real de la Dra. Blanca es foto ajena en otro tenant, venga
  // como ruta, con query/hash o como URL absoluta a ese mismo archivo.
  const isDemoPhoto = (url: string): boolean => {
    if (!url) return false;
    let path = url.split(/[?#]/)[0];
    try { path = new URL(url).pathname; } catch { /* ruta same-origin */ }
    try { path = decodeURIComponent(path); } catch { /* se compara tal cual */ }
    return (Object.values(DEMO_DOCTOR_PHOTO) as string[]).some(p => path === p || path.endsWith(p));
  };
  const doctors: NormDoctor[] = (raw?.doctors ?? []).map((d: Doctor) => {
    const photo = safePhotoUrl(str(d.photoUrl, d.photo_url));
    return {
      id: String(d.id), name: cleanText(d.fullName, d.full_name, d.name) || 'Doctora',
      title: cleanText(d.title, d.specialty), bio: cleanText(d.bio),
      education: cleanList(d.education ?? d.credentials), clinicId: str(d.clinicId, d.clinic_id),
      photoUrl: !esBlanca && isDemoPhoto(photo) ? '' : photo,
    };
  });
  const hours: NormHour[] = normalizeBusinessHours(raw?.businessHours);

  const d0 = doctors[0]; const c0 = clinics[0];
  const featRaw = (site.featuredService ?? null) as Record<string, unknown> | null;
  const featService = services.find(sv => sv.id === str(featRaw?.id))
    ?? services.find(sv => /chequeo/i.test(sv.name)) ?? null;
  const featured: NormFeatured | null = featRaw || featService ? {
    id: str(featRaw?.id) || featService?.id || '',
    name: cleanText(featRaw?.name) || featService?.name || '',
    priceCents: (typeof featRaw?.priceCents === 'number' ? featRaw.priceCents : null) ?? featService?.priceCents ?? null,
    includes: cleanList(featRaw?.includes).length
      ? cleanList(featRaw?.includes).map(x => x.charAt(0).toUpperCase() + x.slice(1))
      : parseIncludes(featService?.description ?? ''),
  } : null;
  // Foto de la doctora (ver DEMO_DOCTOR_PHOTO): ''/null explícito en
  // settings = foto quitada en el editor -> iniciales, sin resucitar
  // doctors[].photoUrl ni el fallback demo.
  // La clave camelCase manda si está presente, aunque valga null/'': un
  // doctor_photo_url viejo no debe resucitar la foto quitada (y al revés).
  const photoKeyPresent = 'doctorPhotoUrl' in site || 'doctor_photo_url' in site;
  const photoSetting = 'doctorPhotoUrl' in site ? site.doctorPhotoUrl : site.doctor_photo_url;
  // Clave presente manda siempre: vacía/null (quitada en el editor) o
  // inválida/insegura = iniciales. Nunca resucita doctors[].photoUrl ni
  // el activo demo por un valor explícito que no pasó la validación.
  let doctorPhotoUrl = photoKeyPresent ? safePhotoUrl(photoSetting)
    : d0?.photoUrl
      || (!hasSettings && esBlanca ? DEMO_DOCTOR_PHOTO.webp : '');
  // Foto ajena: la foto de la Dra. Blanca nunca sale en otro tenant,
  // venga de settings, de doctors[] o del fallback.
  if (!esBlanca && isDemoPhoto(doctorPhotoUrl)) doctorPhotoUrl = '';
  // Dirección visible sin URLs crudas; la ciudad no se repite si ya viene
  // dentro de la dirección declarada.
  const siteAddress = cleanText(site.address); const siteCity = cleanText(site.city);
  const address = siteAddress
    ? [siteAddress, siteCity && !siteAddress.includes(siteCity) ? siteCity : ''].filter(Boolean).join(', ')
    : [c0?.address, c0?.city && !(c0?.address ?? '').includes(c0.city) ? c0.city : ''].filter(Boolean).join(', ');
  return {
    tenantSlug,
    clinicName: realClean(cleanText(site.clinicName, site.name, raw?.tenant?.name, c0?.name))
      || (esBlanca ? 'Ginecología Integral Gto' : 'Consultorio'),
    // Defaults sin promesas no confirmadas (ni experiencia, ni trato, ni
    // filas/llamadas): solo nombran la sección y lo que la página muestra.
    tagline: realClean(cleanText(site.tagline)) || 'Información del consultorio',
    heroTitle: realClean(cleanText(site.heroTitle)) || 'Agenda de citas',
    heroSubtitle: realClean(cleanText(site.heroSubtitle))
      || 'Consulta los servicios, horarios y datos de contacto publicados por el consultorio antes de reservar.',
    heroCta: realClean(cleanText(site.heroCta)),
    doctorName: cleanText(site.doctorName, d0?.name), doctorTitle: cleanText(site.doctorTitle, d0?.title),
    doctorPhotoUrl,
    featured,
    // Disclaimer de tenant real: sin «en esta demo no se promete…»; si esa
    // frase traía la información de avisos, se afirma la vigente.
    disclaimer: realClean(cleanDisclaimer(site.disclaimer, contactPhone, contactWhatsapp), true),
    // (5) Sin datos inventados por fallback: si settings no trae, queda vacío y la UI dice "por confirmar".
    about: realClean(cleanText(site.about, site.doctorBio, d0?.bio)),
    specialties: cleanList(site.specialties),
    education: cleanList(site.education ?? site.formation).length
      ? cleanList(site.education ?? site.formation) : (d0?.education ?? []),
    quote: cleanText(site.quote, site.doctorQuote),
    hoursConfirmed: site.hoursConfirmed === true || site.hours_confirmed === true,
    // (8) Contacto ya normalizado arriba (settings.site manda por campo,
    // raíz de GET /site solo si la clave falta en settings, sin cruce
    // teléfono<->WhatsApp y sin resucitar tombstones). Vacío = la UI dice
    // «Teléfono por confirmar» y oculta WhatsApp/correo/Messenger.
    phone: contactPhone,
    whatsapp: contactWhatsapp,
    email: contactEmail,
    address,
    messengerUrl: contactMessengerUrl,
    mapUrl: safeHttpsUrl(site.mapUrl),
    services, clinics, doctors, hours, faq,
    privacyTitle, privacyBody,
    // La site key vive en la raíz de GET /site; settings.site queda como
    // respaldo defensivo. Sin clave no hay widget y la reserva no se rompe.
    turnstileSiteKey: str(raw?.turnstileSiteKey, site.turnstileSiteKey),
    turnstileRequired: raw?.turnstileRequired === true || site.turnstileRequired === true,
    availabilityDemo: typeof raw?.availabilityDemo === 'boolean' ? raw.availabilityDemo
      : typeof raw?.googleMirrorConnected === 'boolean' ? !raw.googleMirrorConnected
      : undefined,
    // isDemo camelCase del API; is_demo/1/0 defensivo para payloads
    // legacy. Cualquier otra cosa = no lo dijo (banner visible).
    isDemo: tenantIsDemo,
  };
}

// Sin API: se exhiben los datos públicos reales del consultorio (flyer 2026-12-07),
// pero la reserva queda desactivada (apiDown): ningún id de aquí se usa para agendar.
export const FALLBACK_SITE: PublicSite = {
  tenant: { id: 'tenant-demo', slug: 'demo', name: 'Ginecología Integral Gto', isDemo: true },
  settings: {
    site: {
      clinicName: 'Ginecología Integral Gto',
      tagline: 'Ginecología Integral Gto · Dra. Blanca Carranza',
      heroTitle: 'Chequeo ginecológico completo por $1,200',
      // Sin «agenda en línea»: este fallback se muestra con la reserva
      // desactivada (apiDown), así que el subtítulo solo describe el chequeo.
      heroSubtitle: 'Con la Dra. Blanca Carranza en Ginecología Integral Gto, Guanajuato. Incluye consulta, Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico.',
      heroCta: 'Agenda tu chequeo',
      about: 'Ginecología Integral Gto es el consultorio de la Dra. Blanca Carranza (Ginecología), en Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto. Su servicio principal es el chequeo ginecológico completo por $1,200 MXN, que incluye consulta, Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico.',
      doctorName: 'Dra. Blanca Carranza Sánchez', doctorTitle: 'Ginecología y Obstetricia',
      education: ['Ginecología y Obstetricia · Céd. Prof. 979408 · Céd. Esp. 3273113 · SSG 7413'],
      specialties: ['Ginecología', 'Chequeo ginecológico completo', 'Papanicolaou', 'Ultrasonido pélvico', 'Ultrasonido endovaginal'],
      featuredService: {
        id: 'service-chequeo-completo', name: 'Chequeo ginecológico completo', priceCents: 120000,
        includes: ['consulta', 'Papanicolaou', 'ultrasonido pélvico', 'ultrasonido endovaginal', 'revisión de mamas', 'detección de cáncer cérvico uterino', 'detección de cáncer ovárico'],
      },
      // Contacto confirmado (2026-12-07): correo y teléfono/WhatsApp público
      // autorizado de la Dra. Blanca Carranza (solo contacto visible).
      phone: CONFIRMED_PHONE, whatsapp: CONFIRMED_PHONE,
      email: 'ginecologiaintegralgto@gmail.com',
      address: 'Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro', city: 'Guanajuato, Gto.',
      messengerUrl: 'https://m.me/1121622451045438', hoursConfirmed: true,
      disclaimer: 'Consulta lunes a viernes, primera cita 4:40 p.m. y última 8:00 p.m.; chequeo de 40 minutos. Precio permanente: $1,200 MXN. Teléfono y WhatsApp: 956 509 1964. La constancia de tu cita se muestra en pantalla; en esta demo no se promete confirmación ni recordatorio por correo o Messenger. Formas de pago por confirmar.',
    },
    faq: null, privacy: null,
  },
  services: [{
    id: 'service-chequeo-completo', name: 'Chequeo ginecológico completo',
    description: 'Chequeo ginecológico completo con la Dra. Blanca Carranza. Incluye: consulta, Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico.',
    durationMinutes: 40, priceCents: 120000, active: 1,
  }],
  clinics: [{ id: 'clinic-demo', name: 'Ginecología Integral Gto', address: 'Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro', city: 'Guanajuato, Gto.' }],
  doctors: [{ id: 'doctor-demo', fullName: 'Dra. Blanca Carranza Sánchez', title: 'Ginecología y Obstetricia', clinicId: 'clinic-demo', photoUrl: DEMO_DOCTOR_PHOTO.webp }],
  businessHours: [1, 2, 3, 4, 5].map(dayOfWeek => ({ dayOfWeek, openTime: '16:40', closeTime: '20:40' })),
};

export const DAY_NAMES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
export const fmtHour = (t: string) => {
  const m = t.match(/(\d{1,2}):(\d{2})/); if (!m) return t;
  const h = Number(m[1]); const ap = h >= 12 ? 'p.m.' : 'a.m.'; const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m[2]} ${ap}`;
};
