import { useEffect, useRef, useState } from 'react';
import { Clock, Palette, Plus, RotateCcw, Save, Star, Trash2 } from 'lucide-react';
import { Alert, Badge, Button, FieldError, Input, Label, Select, Textarea } from '../../components';
import { adminApi, errMsg, fmtMoney } from '../../lib/api';
import { LoadState, PageHeader, useLoad, type Toast } from '../ui';

// Editor de la página pública (settings site/faq/privacy + horarios + servicio estrella).
// Cada botón guarda SOLO su sección contra la API real (sobre la última
// versión guardada, sin publicar borradores de otras secciones); nada se
// finge publicado y lo sin guardar se avisa por sección.

interface FeaturedService {
  id?: string; name?: string; priceCents?: number; priceLabel?: string;
  includes?: string[]; durationConfirmed?: boolean; [k: string]: unknown;
}
interface SiteColors { primary?: string; accent?: string; soft?: string; note?: string; [k: string]: unknown }
interface Site {
  name?: string; clinicName?: string; tagline?: string; description?: string;
  heroTitle?: string; heroSubtitle?: string; heroCta?: string; about?: string;
  doctorName?: string; doctorTitle?: string; doctorBio?: string; quote?: string;
  doctorPhotoUrl?: string;
  specialties?: string[]; education?: string[];
  featuredService?: FeaturedService; colors?: SiteColors;
  phone?: string; phoneUrl?: string; whatsapp?: string; whatsappUrl?: string;
  email?: string; address?: string; city?: string;
  mapUrl?: string; messengerUrl?: string; facebookPageId?: string;
  hoursConfirmed?: boolean; hoursNote?: string; disclaimer?: string;
  [k: string]: unknown;
}
interface Faq { question: string; answer: string }
interface Privacy { title?: string; body?: string; text?: string; version?: string; [k: string]: unknown }
interface HourRow {
  clinicId?: string; clinic_id?: string; doctorId?: string | null; doctor_id?: string | null;
  dayOfWeek?: number; day_of_week?: number;
  openTime?: string; open_time?: string; closeTime?: string; close_time?: string;
  isActive?: number; is_active?: number;
}
interface ClinicRow { id: string; name: string }
interface ServiceRow {
  id: string; name: string; priceCents?: number; price_cents?: number;
  durationMinutes?: number; duration_minutes?: number; isActive?: number; active?: number;
}
interface Block { day: number; open: string; close: string }

// Correo de contacto confirmado (Pandito 2026-12-07). Es contacto público editable;
// NO es remitente de Resend hasta verificar un dominio propio en Resend,
// ni reply_to: reply_to no se usa hoy (Resend sin clave ni dominio).
const CONTACT_EMAIL = 'ginecologiaintegralgto@gmail.com';
// Teléfono/WhatsApp público autorizado por Pandito (2026-12-07): solo
// contacto visible en la página. NO es WhatsApp Cloud API: la
// automatización sigue siendo Messenger (+ correo Resend).
const CONTACT_PHONE = '956 509 1964';
/**
 * Dígitos internacionales para tel:/wa.me: el confirmado 956 509 1964
 * es de McAllen, EE.UU. (+1, nunca +52); otro 10 dígitos MX -> +52.
 */
const phoneIntlDigits = (phone: unknown): string | null => {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (digits === '9565091964' || digits === '19565091964') return '19565091964';
  if (digits.length === 10) return `52${digits}`;
  if (digits.length === 12 && digits.startsWith('52')) return digits;
  return null;
};
const DAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
// Ruta demo esperada de la foto real de la doctora. Solo es el valor por
// defecto editable cuando settings.site aún no trae doctorPhotoUrl: este
// editor no sube el archivo ni afirma que ya esté publicado. Si se quita
// la foto y se guarda, queda '' y no se resucita este default.
const DOCTOR_PHOTO_DEFAULT = '/images/dra-blanca-carranza-900x1100.webp';
/**
 * Foto válida: vacía (sin foto), ruta same-origin /images/... o URL https.
 * Espejo exacto de validDoctorPhotoUrl del servidor (PUT /settings/site
 * responde 400 invalid_doctor_photo_url): sin credenciales user:pass@ en
 * la URL (settings.site es público), sin https opaco sin host, sin
 * comillas/<>\\ ni espacios, máx. 2048, y sin segmentos '.'/'..' ni
 * traversal codificado (%2e/%2f/%5c) en /images/. Validar aquí evita el
 * viaje al servidor y el toast genérico; el servidor sigue mandando.
 */
const isValidDoctorPhotoUrl = (raw: unknown): boolean => {
  if (raw === undefined || raw === null) return true;
  if (typeof raw !== 'string') return false;
  const value = raw.trim();
  if (!value) return true;
  if (value.length > 2048 || /[\s\\"'<>`]/.test(value) || /[\u0000-\u001f\u007f]/.test(value)) return false;
  if (value.startsWith('/')) {
    if (!/^\/images\/[^/?#]+(?:\/[^/?#]+)*(?:\?[^#]*)?(?:#.*)?$/.test(value)) return false;
    const path = value.split(/[?#]/)[0];
    return path.split('/').every((seg) => seg !== '.' && seg !== '..' && !/%2e|%2f|%5c/i.test(seg));
  }
  if (!/^https:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
  } catch { return false; }
};
/**
 * Enlace público (Messenger/mapa): espejo de validSitePublicHttpsUrl del
 * servidor — vacío o https:// canónico con host, sin credenciales ni '@'
 * en la autoridad, sin espacios/comillas/backslash, máx. 2048. Un regex
 * https://\S+ dejaba pasar user:pass@host que el servidor rechaza.
 */
const isValidSiteHttpsUrl = (raw: unknown): boolean => {
  if (raw === undefined || raw === null) return true;
  if (typeof raw !== 'string') return false;
  const value = raw.trim();
  if (!value) return true;
  if (value.length > 2048 || /[\s\\"'<>`]/.test(value) || /[\u0000-\u001f\u007f]/.test(value)) return false;
  if (!/^https:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) return false;
    const authority = value.slice(value.indexOf('://') + 3).split(/[/?#]/)[0];
    return !authority.includes('@');
  } catch { return false; }
};
/**
 * Pesos escritos ("1200", "1,200", "$1,200.50") a centavos enteros exactos
 * sin flotantes; null si no es válido, trae >2 decimales, es cero o rebasa
 * el tope del servidor para el servicio sincronizado ($100,000). Coma solo
 * como miles bien agrupado: "1,20" se rechaza.
 */
const parsePricePesosToCents = (input: string): number | null => {
  const raw = input.trim().replace(/^\$/, '').replace(/\s/g, '');
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(raw)) return null;
  const clean = raw.replace(/,/g, '');
  const [pesosPart, dec = ''] = clean.split('.');
  const cents = Number(pesosPart) * 100 + Number(dec.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > 10_000_000) return null;
  return cents;
};
/** Centavos -> pesos escritos con aritmética entera (120050 -> "1200.50"). */
const centsToPesosText = (cents: number): string => {
  const whole = Math.floor(cents / 100);
  const rest = cents % 100;
  return rest === 0 ? String(whole) : `${whole}.${String(rest).padStart(2, '0')}`;
};
/** Iniciales para el fallback sin foto (sin el título Dra./Dr.). */
const initialsOf = (name: unknown): string => String(name ?? '')
  .replace(/^(dra?\.?)\s+/i, '').trim().split(/\s+/).filter(Boolean)
  .slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
const INCLUDES_DEFAULT = [
  'consulta', 'Papanicolaou', 'ultrasonido pélvico', 'ultrasonido endovaginal',
  'revisión de mamas', 'detección de cáncer cérvico uterino', 'detección de cáncer ovárico',
];
// Rosa palo / lila del flyer (seed settings.site.colors).
const COLORS_DEFAULT: Required<Pick<SiteColors, 'primary' | 'accent' | 'soft'>> = {
  primary: '#b76e79', accent: '#9b7ebd', soft: '#f6e8ea',
};
// Datos reales confirmados (flyer + Pandito 2026-12-07); lo demás queda por confirmar.
const SITE_DEFAULTS: Site = {
  name: 'Ginecología Integral Gto', clinicName: 'Ginecología Integral Gto',
  tagline: 'Ginecología Integral Gto · Dra. Blanca Carranza',
  heroTitle: 'Chequeo ginecológico completo por $1,200',
  heroSubtitle: 'Con la Dra. Blanca Carranza en Ginecología Integral Gto, Guanajuato. Incluye consulta, Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico. Agenda tu cita en línea.',
  heroCta: 'Agenda tu chequeo', about: '',
  doctorName: 'Dra. Blanca Carranza', doctorTitle: 'Ginecología',
  doctorBio: 'Ginecóloga en Ginecología Integral Gto, en Guanajuato, Gto. Su servicio principal es el chequeo ginecológico completo.',
  doctorPhotoUrl: DOCTOR_PHOTO_DEFAULT,
  quote: '', specialties: [], education: [],
  featuredService: {
    id: 'service-chequeo-completo', name: 'Chequeo ginecológico completo',
    priceCents: 120000, priceLabel: '$1,200 MXN', includes: INCLUDES_DEFAULT, durationConfirmed: true,
  },
  colors: { ...COLORS_DEFAULT, note: 'rosa palo / lila del flyer' },
  phone: CONTACT_PHONE, email: CONTACT_EMAIL,
  address: 'Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro',
  city: 'Guanajuato, Gto.', mapUrl: '', messengerUrl: 'https://m.me/1121622451045438',
  facebookPageId: '1121622451045438',
  hoursConfirmed: true,
  hoursNote: 'Consulta de lunes a viernes, primera cita 4:40 p.m. y última 8:00 p.m. (chequeo de 40 minutos, 6 lugares al día).',
  disclaimer: 'Consulta lunes a viernes, primera cita 4:40 p.m. y última 8:00 p.m.; chequeo de 40 minutos. Chequeo ginecológico completo: $1,200 MXN, precio permanente. Cédula por confirmar.',
};
const HEX = /^#[0-9a-fA-F]{6}$/;
const lines = (text: string) => text.split('\n').map((s) => s.trim()).filter(Boolean);
// Solo bloques de clínica (doctor_id NULL): guardar reemplaza ese set en
// la API, así que mezclar bloques propios de una doctora los convertiría
// en horario de clínica y duplicaría su turno. Esos no se editan aquí.
const blocksOf = (hours: HourRow[], clinicId: string): Block[] => hours
  .filter((h) => (h.clinicId ?? h.clinic_id ?? clinicId) === clinicId
    && (h.doctorId ?? h.doctor_id ?? null) === null
    && (h.isActive ?? h.is_active ?? 1) === 1)
  .map((h) => ({
    day: h.dayOfWeek ?? h.day_of_week ?? 1,
    open: (h.openTime ?? h.open_time ?? '16:40').slice(0, 5),
    close: (h.closeTime ?? h.close_time ?? '20:40').slice(0, 5),
  }))
  .sort((a, b) => a.day - b.day || a.open.localeCompare(b.open));

// ---------- Guardar por sección ----------
// settings.site es UN objeto y el PUT lo reemplaza entero, así que
// «guardar por sección» = partir de la última versión guardada y pisar
// solo las claves de esa sección: un borrador a medias del hero no se
// publica al guardar colores, y una validación del hero no bloquea
// guardar datos. Horarios/FAQ/privacidad ya eran endpoints propios.
type SiteSection = 'datos' | 'hero' | 'nota' | 'doctora' | 'colores';
type EditorSection = SiteSection | 'horarios' | 'faq' | 'privacidad';
const SECTION_LABELS: Record<EditorSection, string> = {
  datos: 'Datos y dirección', hero: 'Hero y chequeo', nota: 'Nota de horario',
  doctora: 'Doctora', colores: 'Colores', horarios: 'Horarios',
  faq: 'Preguntas frecuentes', privacidad: 'Aviso de privacidad',
};
/** Claves de settings.site que posee cada sección (el resto no se toca). */
const SECTION_SITE_KEYS: Record<SiteSection, (keyof Site)[]> = {
  datos: ['name', 'clinicName', 'tagline', 'address', 'city', 'phone', 'phoneUrl',
    'whatsapp', 'whatsappUrl', 'email', 'messengerUrl', 'mapUrl', 'about', 'disclaimer'],
  hero: ['heroTitle', 'heroSubtitle', 'heroCta', 'featuredService'],
  nota: ['hoursNote', 'hoursConfirmed'],
  doctora: ['doctorName', 'doctorTitle', 'doctorPhotoUrl', 'doctorBio', 'quote',
    'specialties', 'education'],
  colores: ['colors'],
};
interface SectionError { id: string; message: string }
const trimmed = (v: unknown): string => String(v ?? '').trim();
const focusById = (id: string) => { requestAnimationFrame(() => document.getElementById(id)?.focus()); };
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // lunes primero, como se pinta
interface SectionAux { price: number | string; specialties: string[]; education: string[] }
/**
 * Huella de una sección para detectar cambios sin guardar comparando lo
 * que realmente se guardaría (textos recortados, precio en centavos:
 * reescribir «1200» como «1,200» no es un cambio; un precio inválido sí
 * cuenta, para no perderlo sin aviso). En el borrador (isDraft) los
 * derivados de contacto/precio se calculan del dato editado; en lo
 * guardado se leen tal cual, así un derivado viejo o desincronizado
 * (p. ej. enlace de llamada con otro número) cuenta como pendiente y
 * guardar la sección lo corrige. Derivado ausente = aún no se guardó
 * nunca esa clave: no es un cambio de la persona.
 */
const sectionKey = (section: SiteSection, s: Site, aux: SectionAux, isDraft: boolean): string => {
  const f = s.featuredService ?? {};
  const c = s.colors ?? {};
  const intl = phoneIntlDigits(s.phone) ?? '';
  const digitsOf = (v: unknown) => trimmed(v).replace(/\D/g, '');
  const slice: Record<SiteSection, unknown> = {
    datos: {
      name: isDraft ? trimmed(s.clinicName) : trimmed(s.name),
      clinicName: trimmed(s.clinicName), tagline: trimmed(s.tagline),
      address: trimmed(s.address), city: trimmed(s.city),
      phone: trimmed(s.phone),
      callDigits: isDraft || s.phoneUrl === undefined ? intl : digitsOf(s.phoneUrl),
      whatsapp: isDraft || s.whatsapp === undefined ? trimmed(s.phone) : trimmed(s.whatsapp),
      chatDigits: isDraft || s.whatsappUrl === undefined ? intl : digitsOf(s.whatsappUrl),
      email: trimmed(s.email), messengerUrl: trimmed(s.messengerUrl),
      mapUrl: trimmed(s.mapUrl), about: trimmed(s.about), disclaimer: trimmed(s.disclaimer),
    },
    hero: {
      heroTitle: trimmed(s.heroTitle), heroSubtitle: trimmed(s.heroSubtitle),
      heroCta: trimmed(s.heroCta),
      featuredId: trimmed(f.id), featuredName: trimmed(f.name),
      price: aux.price,
      priceLabel: isDraft
        ? (typeof aux.price === 'number' ? `${fmtMoney(aux.price) ?? '$0'} MXN` : `invalid:${aux.price}`)
        : trimmed(f.priceLabel),
      includes: (f.includes ?? []).map((x) => trimmed(x)),
      durationConfirmed: f.durationConfirmed === true,
    },
    nota: { hoursNote: trimmed(s.hoursNote), hoursConfirmed: s.hoursConfirmed === true },
    doctora: {
      doctorName: trimmed(s.doctorName), doctorTitle: trimmed(s.doctorTitle),
      doctorPhotoUrl: trimmed(s.doctorPhotoUrl), doctorBio: trimmed(s.doctorBio),
      quote: trimmed(s.quote), specialties: aux.specialties, education: aux.education,
    },
    colores: {
      primary: trimmed(c.primary).toLowerCase(), accent: trimmed(c.accent).toLowerCase(),
      soft: trimmed(c.soft).toLowerCase(),
    },
  };
  return JSON.stringify(slice[section]);
};
const faqKey = (list: Faq[]) => JSON.stringify(list.map((f) => [trimmed(f.question), trimmed(f.answer)]));
const privacyKey = (p: Privacy) => JSON.stringify([trimmed(p.title), trimmed(p.body ?? p.text), trimmed(p.version)]);
const blocksKey = (list: Block[]) => JSON.stringify(
  [...list].sort((a, b) => a.day - b.day || a.open.localeCompare(b.open) || a.close.localeCompare(b.close))
    .map((b) => [b.day, b.open, b.close]));
// HH:MM estricto, espejo del servidor: cierre 24:00 (medianoche) sí
// vale, apertura 24:00 no; 25:00/16:99 no son horas reales.
const parseTime = (hhmm: string, allow24 = false): number | null => {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  const hh = Number(m[1]); const mm = Number(m[2]);
  if (mm > 59 || hh > 23) return allow24 && hh === 24 && mm === 0 ? 1440 : null;
  return hh * 60 + mm;
};
/** Errores por índice de bloque (formato, orden y solapes del día). */
function validateBlocks(blocks: Block[]): Map<number, string> {
  const byIndex = new Map<number, string>();
  const add = (i: number, msg: string) => { if (!byIndex.has(i)) byIndex.set(i, msg); };
  const valid: { i: number; day: number; openMin: number; closeMin: number }[] = [];
  blocks.forEach((b, i) => {
    if (!Number.isInteger(b.day) || b.day < 0 || b.day > 6) { add(i, 'Este bloque tiene un día no válido; quítalo antes de guardar.'); return; }
    const openMin = parseTime(b.open); const closeMin = parseTime(b.close, true);
    if (openMin === null || closeMin === null) { add(i, `Revisa las horas del ${DAYS[b.day]}: usa formato HH:MM (el cierre puede ser 24:00).`); return; }
    if (openMin >= closeMin) { add(i, `El ${DAYS[b.day]} la apertura (${b.open}) debe ser antes del cierre (${b.close}).`); return; }
    valid.push({ i, day: b.day, openMin, closeMin });
  });
  const sorted = [...valid].sort((a, b) => a.day - b.day || a.openMin - b.openMin);
  // Contra el bloque que más se extiende del día, no solo el anterior:
  // 09–17, 10–11 y 12–13 debe marcar también el tercero.
  let active: (typeof sorted)[number] | null = null;
  for (const cur of sorted) {
    if (active && cur.day === active.day && cur.openMin < active.closeMin) {
      add(cur.i, `Este bloque se solapa con el de ${blocks[active.i].open}–${blocks[active.i].close} del ${DAYS[cur.day]}; déjalos sin empalmar.`);
    }
    if (!active || cur.day !== active.day || cur.closeMin > active.closeMin) active = cur;
  }
  return byIndex;
}

export default function SiteEditor({ toast }: { toast: Toast }) {
  const { data, error, loading, reload } = useLoad(async () => {
    const [site, faq, privacy, hours, services] = await Promise.all([
      adminApi.getSettings<{ value: Site | null }>('site'),
      adminApi.getSettings<{ value: Faq[] | null }>('faq'),
      adminApi.getSettings<{ value: Privacy | string | null }>('privacy'),
      // Horarios/servicios degradan con aviso propio si fallan; no tumban el editor.
      adminApi.businessHours<{ businessHours: HourRow[]; clinics: ClinicRow[] }>().catch(() => null),
      adminApi.services<{ services: ServiceRow[] }>().catch(() => null),
    ]);
    return { site: site.value, faq: faq.value, privacy: privacy.value, hours, services: services?.services ?? null };
  });
  const [site, setSite] = useState<Site>(SITE_DEFAULTS);
  const [faq, setFaq] = useState<Faq[]>([]);
  const [privacy, setPrivacy] = useState<Privacy>({ title: 'Aviso de privacidad', body: '', version: 'demo-1' });
  const [specialtiesText, setSpecialtiesText] = useState('');
  const [educationText, setEducationText] = useState('');
  const [pricePesos, setPricePesos] = useState('1200');
  const [clinicId, setClinicId] = useState('');
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [hoursDirty, setHoursDirty] = useState(false);
  // Último set guardado por clínica: cambiar de clínica no debe resucitar
  // los horarios de la carga inicial si ya se guardaron otros.
  const savedBlocksRef = useRef<Record<string, Block[]>>({});
  const [busy, setBusy] = useState('');
  const [photoFailed, setPhotoFailed] = useState(false);
  // Última versión guardada de cada cosa: contra ella se detecta lo sin
  // guardar por sección y sobre ella se aplica el guardado de una
  // sección (nunca sobre el borrador completo en pantalla).
  const [savedSite, setSavedSite] = useState<Site>(SITE_DEFAULTS);
  const [savedFaq, setSavedFaq] = useState<Faq[]>([]);
  const [savedPrivacy, setSavedPrivacy] = useState<Privacy>({ title: 'Aviso de privacidad', body: '', version: 'demo-1' });
  // Errores en línea solo tras intentar guardar esa sección (no regañar
  // a media captura); una vez mostrados se actualizan en vivo al corregir.
  const [attempted, setAttempted] = useState<Partial<Record<EditorSection, boolean>>>({});
  // Servicio estrella reservable desincronizado del hero guardado (precio
  // o nombre): guardar el hero lo reintenta aunque el texto ya no cambie.
  const [syncState, setSyncState] = useState<'unknown' | 'pending' | 'ok'>('unknown');
  // Espejos para decidir al volver de un guardado si lo editado a media
  // petición sigue sin guardar (no pisarlo con la respuesta).
  const blocksRef = useRef<Block[]>([]);
  const clinicIdRef = useRef('');

  useEffect(() => {
    if (!data) return;
    const merged: Site = {
      ...SITE_DEFAULTS, ...(data.site ?? {}),
      featuredService: { ...SITE_DEFAULTS.featuredService, ...(data.site?.featuredService ?? {}) },
      colors: { ...COLORS_DEFAULT, ...(data.site?.colors ?? {}) },
    };
    if (!Array.isArray(merged.featuredService?.includes) || merged.featuredService.includes.length === 0) {
      merged.featuredService = { ...merged.featuredService, includes: INCLUDES_DEFAULT };
    }
    // Contacto editable con tombstone: el default solo entra si la clave
    // nunca se guardó; si administración lo dejó vacío ('') y guardó, no
    // resucita al recargar (igual que la foto con doctorPhotoUrl='').
    if (data.site?.email === undefined) merged.email = CONTACT_EMAIL;
    if (data.site?.phone === undefined) merged.phone = CONTACT_PHONE;
    // Derivados que nunca se guardaron no cuentan como cambio sin
    // guardar: name espeja clinicName y priceLabel sale del precio.
    if (data.site?.name === undefined) merged.name = merged.clinicName;
    if (data.site?.featuredService?.priceLabel === undefined && merged.featuredService) {
      merged.featuredService = {
        ...merged.featuredService,
        priceLabel: `${fmtMoney(merged.featuredService.priceCents ?? 120000) ?? '$0'} MXN`,
      };
    }
    setSite(merged);
    setSavedSite(merged);
    setAttempted({});
    setSyncState('unknown');
    setSpecialtiesText((merged.specialties ?? []).join('\n'));
    setEducationText((merged.education ?? []).join('\n'));
    setPricePesos(centsToPesosText(merged.featuredService?.priceCents ?? 120000));
    const loadedFaq = Array.isArray(data.faq) ? data.faq : [];
    setFaq(loadedFaq);
    setSavedFaq(loadedFaq);
    const loadedPrivacy: Privacy = typeof data.privacy === 'string'
      ? { title: 'Aviso de privacidad', body: data.privacy }
      : { title: 'Aviso de privacidad', ...(data.privacy ?? {}), body: data.privacy?.body ?? data.privacy?.text ?? '' };
    setPrivacy(loadedPrivacy);
    setSavedPrivacy(loadedPrivacy);
    const clinics = data.hours?.clinics ?? [];
    const cid = clinics[0]?.id ?? '';
    savedBlocksRef.current = Object.fromEntries(
      clinics.map((cl) => [cl.id, blocksOf(data.hours?.businessHours ?? [], cl.id)]),
    );
    setClinicId(cid);
    clinicIdRef.current = cid;
    const loadedBlocks = cid ? blocksOf(data.hours?.businessHours ?? [], cid) : [];
    setBlocks(loadedBlocks);
    blocksRef.current = loadedBlocks;
    setHoursDirty(false);
  }, [data]);

  const featured = site.featuredService ?? {};
  const featuredRow = (data?.services ?? []).find((s) => s.id === String(featured.id ?? ''));
  const featuredRowDuration = featuredRow?.durationMinutes ?? featuredRow?.duration_minutes;
  const featuredRowInactive = featuredRow !== undefined
    && (featuredRow.isActive ?? featuredRow.active ?? 1) !== 1;
  const colors: SiteColors = site.colors ?? COLORS_DEFAULT;
  const previewPriceCents = parsePricePesosToCents(pricePesos);
  const setFeatured = (patch: Partial<FeaturedService>) =>
    setSite({ ...site, featuredService: { ...featured, ...patch } });
  const setColor = (key: 'primary' | 'accent' | 'soft', value: string) =>
    setSite({ ...site, colors: { ...colors, [key]: value } });
  const doctorPhotoUrl = String(site.doctorPhotoUrl ?? '').trim();
  const doctorPhotoValid = isValidDoctorPhotoUrl(doctorPhotoUrl);
  const showDoctorPhoto = Boolean(doctorPhotoUrl) && doctorPhotoValid && !photoFailed;
  const setDoctorPhotoUrl = (value: string) => {
    setPhotoFailed(false);
    setSite({ ...site, doctorPhotoUrl: value });
  };

  // ----- Cambios sin guardar por sección -----
  const draftAux: SectionAux = {
    price: previewPriceCents ?? `invalid:${pricePesos.trim()}`,
    specialties: lines(specialtiesText), education: lines(educationText),
  };
  const savedAux: SectionAux = {
    price: savedSite.featuredService?.priceCents ?? 120000,
    specialties: (savedSite.specialties ?? []).map(trimmed).filter(Boolean),
    education: (savedSite.education ?? []).map(trimmed).filter(Boolean),
  };
  const siteSectionDirty = (section: SiteSection) =>
    sectionKey(section, site, draftAux, true) !== sectionKey(section, savedSite, savedAux, false);
  // El servicio reservable puede quedar desincronizado del hero guardado
  // (precio/nombre distintos en Servicios): eso también es pendiente,
  // aunque el texto del hero ya no difiera de lo guardado.
  const featuredRowPrice = featuredRow?.priceCents ?? featuredRow?.price_cents;
  const featuredOutOfSync = featuredRow !== undefined
    && (featuredRowPrice !== (savedSite.featuredService?.priceCents ?? 120000)
      || trimmed(featuredRow.name) !== trimmed(savedSite.featuredService?.name));
  const heroSyncPending = syncState === 'pending' || (syncState === 'unknown' && featuredOutOfSync);
  const heroSectionDirty = siteSectionDirty('hero');
  const dirty: Record<EditorSection, boolean> = {
    datos: siteSectionDirty('datos'),
    hero: heroSectionDirty || heroSyncPending,
    nota: siteSectionDirty('nota'),
    doctora: siteSectionDirty('doctora'),
    colores: siteSectionDirty('colores'),
    horarios: hoursDirty,
    faq: faqKey(faq) !== faqKey(savedFaq),
    privacidad: privacyKey(privacy) !== privacyKey(savedPrivacy),
  };
  const dirtySections = (Object.keys(dirty) as EditorSection[]).filter((s) => dirty[s]);
  // La sincronización pendiente sola no es un cambio de la persona (puede
  // venir de antes): habilita el botón del hero y se marca en su badge,
  // pero no entra al aviso de «sin guardar» ni al de cerrar la pestaña.
  // Igual con una normalización pendiente (derivado de contacto o
  // etiqueta de precio viejos en lo guardado, sin que la persona haya
  // tocado el dato): badge y botón para corregirla, sin falso aviso.
  const datosRawEqual = (['clinicName', 'tagline', 'address', 'city', 'phone', 'email',
    'messengerUrl', 'mapUrl', 'about', 'disclaimer'] as const)
    .every((k) => trimmed(site[k]) === trimmed(savedSite[k]));
  const heroRawEqual = trimmed(site.heroTitle) === trimmed(savedSite.heroTitle)
    && trimmed(site.heroSubtitle) === trimmed(savedSite.heroSubtitle)
    && trimmed(site.heroCta) === trimmed(savedSite.heroCta)
    && trimmed(featured.name) === trimmed(savedSite.featuredService?.name)
    && previewPriceCents === (savedSite.featuredService?.priceCents ?? 120000)
    && JSON.stringify((featured.includes ?? []).map(trimmed))
      === JSON.stringify((savedSite.featuredService?.includes ?? []).map(trimmed));
  const normalizationOnly = (s: EditorSection) =>
    (s === 'datos' && datosRawEqual) || (s === 'hero' && heroRawEqual && !heroSyncPending);
  const userDirtySections = dirtySections.filter(
    (s) => !(s === 'hero' && heroSyncPending && !heroSectionDirty) && !normalizationOnly(s));
  const anyDirty = userDirtySections.length > 0;
  // Cerrar/recargar con cambios sin guardar avisa (el navegador pone su
  // propio texto); la navegación interna la cubre el panel y el aviso
  // visible de arriba lista qué secciones están pendientes.
  useEffect(() => {
    if (!anyDirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [anyDirty]);

  // ----- Validaciones por sección (solo bloquean su sección) -----
  function validateSiteSection(section: SiteSection): SectionError[] {
    const errors: SectionError[] = [];
    if (section === 'datos') {
      if (!trimmed(site.clinicName)) {
        errors.push({ id: 'site-clinicName', message: 'El nombre del consultorio no puede quedar vacío.' });
      }
      // Teléfono de contacto: espejo de plausiblePhone del servidor
      // (10–15 dígitos); vacío se permite y la página no muestra contacto.
      const phoneTrimmed = trimmed(site.phone);
      const phoneDigits = phoneTrimmed.replace(/\D/g, '');
      if (phoneTrimmed && (phoneTrimmed.length > 32 || !/^\+?[\d\s().-]+$/.test(phoneTrimmed)
        || phoneDigits.length < 10 || phoneDigits.length > 15)) {
        errors.push({ id: 'site-phone', message: 'El teléfono de contacto no es válido; usa 10 dígitos o formato internacional, o déjalo vacío.' });
      }
      if (trimmed(site.email) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed(site.email))) {
        errors.push({ id: 'site-email', message: 'El correo de contacto no tiene un formato válido.' });
      }
      if (!isValidSiteHttpsUrl(site.messengerUrl)) {
        errors.push({ id: 'site-messengerUrl', message: 'El enlace de Messenger debe ser una URL https válida (con dominio, sin usuario/contraseña en la dirección) o quedar vacío.' });
      }
      if (!isValidSiteHttpsUrl(site.mapUrl)) {
        errors.push({ id: 'site-mapUrl', message: 'El enlace de mapa debe ser una URL https válida (con dominio, sin usuario/contraseña en la dirección) o quedar vacío.' });
      }
    }
    if (section === 'hero') {
      if (!trimmed(site.heroTitle)) {
        errors.push({ id: 'site-heroTitle', message: 'El título principal (hero) no puede quedar vacío.' });
      }
      if (parsePricePesosToCents(pricePesos) === null) {
        errors.push({ id: 'site-featured-price', message: 'El precio del chequeo debe ser mayor a cero, en pesos con hasta 2 decimales, máximo $100,000 (hoy $1,200, precio permanente).' });
      }
      if (!trimmed(featured.name)) {
        errors.push({ id: 'site-featured-name', message: 'El servicio estrella necesita un nombre.' });
      }
      const rawIncludes = featured.includes ?? [];
      if (rawIncludes.length === 0) {
        errors.push({ id: 'site-inclusion-add', message: 'Agrega al menos una inclusión del chequeo.' });
      } else {
        const seen = new Set<string>();
        rawIncludes.forEach((item, i) => {
          const value = trimmed(item);
          if (!value) {
            errors.push({ id: `site-inclusion-${i}`, message: `La inclusión ${i + 1} está vacía: escríbela o quítala antes de guardar.` });
          } else if (seen.has(value.toLowerCase())) {
            errors.push({ id: `site-inclusion-${i}`, message: `La inclusión «${value}» está repetida; deja una sola.` });
          } else seen.add(value.toLowerCase());
        });
      }
    }
    if (section === 'doctora') {
      if (!trimmed(site.doctorName)) {
        errors.push({ id: 'site-doctorName', message: 'El nombre de la doctora no puede quedar vacío.' });
      }
      if (!isValidDoctorPhotoUrl(site.doctorPhotoUrl)) {
        errors.push({ id: 'site-doctor-photo', message: 'La foto de la doctora debe ser una ruta /images/... del mismo sitio, una URL https válida o quedar vacía (sin foto).' });
      }
      // Cédula: no se valida ni se inventa; sigue «por confirmar» hasta
      // que Pandito/la doctora la confirmen.
    }
    if (section === 'colores') {
      const labels = { primary: 'Rosa principal', accent: 'Lila de acento', soft: 'Fondo suave' } as const;
      for (const key of ['primary', 'accent', 'soft'] as const) {
        if (!HEX.test(trimmed(colors[key]))) {
          errors.push({ id: `site-color-${key}-hex`, message: `El color «${labels[key]}» debe ser hexadecimal, ej. ${COLORS_DEFAULT[key]}.` });
        }
      }
    }
    // 'nota': la nota puede quedar vacía (la página usa los bloques) y el
    // interruptor de confirmación es booleano: nada que bloquear aquí.
    return errors;
  }
  function faqErrors(): SectionError[] {
    const errors: SectionError[] = [];
    faq.forEach((f, i) => {
      const q = trimmed(f.question); const a = trimmed(f.answer);
      if (!q && !a) return; // fila vacía: se descarta al guardar
      if (!q) errors.push({ id: `site-faq-question-${i}`, message: `La pregunta frecuente ${i + 1} necesita pregunta (o quita la fila).` });
      else if (!a) errors.push({ id: `site-faq-answer-${i}`, message: `La pregunta frecuente ${i + 1} necesita respuesta.` });
    });
    return errors;
  }
  function privacyErrors(): SectionError[] {
    const errors: SectionError[] = [];
    if (!trimmed(privacy.title)) {
      errors.push({ id: 'site-privacy-title', message: 'El aviso de privacidad necesita un título.' });
    }
    if (!trimmed(privacy.body)) {
      errors.push({ id: 'site-privacy-body', message: 'El aviso de privacidad no puede quedar vacío.' });
    }
    return errors;
  }
  const errorsFor = (section: EditorSection): SectionError[] => {
    if (section === 'faq') return faqErrors();
    if (section === 'privacidad') return privacyErrors();
    if (section === 'horarios') {
      return [...validateBlocks(blocks)].map(([i, message]) => ({ id: `site-hour-open-${i}`, message }));
    }
    return validateSiteSection(section);
  };
  /** Error en línea de un campo, solo tras intentar guardar su sección. */
  const errorFor = (section: EditorSection, id: string): string | undefined =>
    attempted[section] ? errorsFor(section).find((e) => e.id === id)?.message : undefined;
  const failValidation = (section: EditorSection, errors: SectionError[]) => {
    setAttempted((a) => ({ ...a, [section]: true }));
    toast(errors[0].message, false);
    focusById(errors[0].id);
  };

  /**
   * Guarda SOLO una sección de settings.site: parte de la última versión
   * guardada y pisa únicamente sus claves, así los borradores de otras
   * secciones no se publican ni sus validaciones bloquean este guardado.
   * Solo el hero sincroniza el servicio estrella reservable.
   */
  async function saveSiteSection(section: SiteSection) {
    if (busy) return;
    const errors = validateSiteSection(section);
    if (errors.length) { failValidation(section, errors); return; }
    const snapshot = site;
    const snapshotPrice = pricePesos;
    const snapshotSpecialties = specialtiesText;
    const snapshotEducation = educationText;
    const otherDirty = userDirtySections.filter((s) => s !== section);
    const otherNote = otherDirty.length
      ? ` Los cambios sin guardar de ${otherDirty.map((s) => SECTION_LABELS[s]).join(', ')} no se publicaron.`
      : '';
    const priceCents = parsePricePesosToCents(pricePesos);
    const includes = (featured.includes ?? []).map((s) => s.trim()).filter(Boolean);
    const phoneTrim = String(site.phone ?? '').trim();
    const phoneIntl = phoneIntlDigits(phoneTrim);
    let payload: Site = { ...savedSite };
    if (section === 'datos') {
      payload = {
        ...payload,
        name: trimmed(site.clinicName), clinicName: trimmed(site.clinicName),
        tagline: trimmed(site.tagline), address: trimmed(site.address), city: trimmed(site.city),
        // tel:/wa.me salen del mismo teléfono que muestra la vista previa:
        // si se cambia o se quita (''), no queda publicado el número anterior.
        phone: phoneTrim, email: trimmed(site.email),
        phoneUrl: phoneIntl ? `tel:+${phoneIntl}` : '',
        whatsapp: phoneTrim,
        whatsappUrl: phoneIntl ? `https://wa.me/${phoneIntl}` : '',
        messengerUrl: trimmed(site.messengerUrl), mapUrl: trimmed(site.mapUrl),
        about: trimmed(site.about), disclaimer: trimmed(site.disclaimer),
      };
    }
    if (section === 'hero' && priceCents !== null) {
      payload = {
        ...payload,
        heroTitle: trimmed(site.heroTitle), heroSubtitle: trimmed(site.heroSubtitle),
        heroCta: trimmed(site.heroCta),
        featuredService: {
          ...(savedSite.featuredService ?? {}), ...featured,
          name: trimmed(featured.name), priceCents, includes,
          priceLabel: `${fmtMoney(priceCents) ?? '$0'} MXN`,
        },
      };
    }
    if (section === 'nota') {
      payload = {
        ...payload,
        hoursNote: trimmed(site.hoursNote), hoursConfirmed: site.hoursConfirmed === true,
      };
    }
    if (section === 'doctora') {
      payload = {
        ...payload,
        doctorName: trimmed(site.doctorName), doctorTitle: trimmed(site.doctorTitle),
        // '' explícito al quitar la foto: así el default demo no reaparece.
        doctorPhotoUrl: String(site.doctorPhotoUrl ?? '').trim(),
        doctorBio: trimmed(site.doctorBio), quote: trimmed(site.quote),
        specialties: lines(specialtiesText), education: lines(educationText),
      };
    }
    if (section === 'colores') {
      payload = {
        ...payload,
        colors: {
          ...(savedSite.colors ?? {}),
          primary: trimmed(colors.primary).toLowerCase(),
          accent: trimmed(colors.accent).toLowerCase(),
          soft: trimmed(colors.soft).toLowerCase(),
          note: colors.note ?? savedSite.colors?.note ?? 'rosa palo / lila del flyer',
        },
      };
    }
    // Alias snake_case/contacto viejos fuera del guardado: el campo
    // canónico manda y un alias anterior no resucita foto, correo,
    // teléfono/WhatsApp ni enlaces quitados en este editor.
    const payloadRecord = payload as Record<string, unknown>;
    for (const alias of ['doctor_photo_url', 'messenger_url', 'map_url',
      'contactEmail', 'contact_email', 'whatsappPhone', 'whatsapp_phone',
      'whatsapp_url', 'phone_url', 'whatsappEnabled']) {
      delete payloadRecord[alias];
    }
    const savedLabel = {
      datos: 'Datos del sitio guardados', hero: 'Hero y chequeo guardado',
      nota: 'Nota de horario guardada', doctora: 'Datos de la doctora guardados',
      colores: 'Colores guardados',
    }[section];
    setBusy(section);
    try {
      await adminApi.putSettings('site', { value: payload });
      setSavedSite(payload);
      // Fusiona en pantalla solo esta sección ya normalizada; lo editado
      // a media petición (en esta u otra sección) se queda como borrador
      // sin guardar, no se pisa con la respuesta ni se da por guardado.
      setSite((current) => {
        const next: Site = { ...current };
        for (const key of SECTION_SITE_KEYS[section]) {
          if (JSON.stringify(current[key]) === JSON.stringify(snapshot[key])) {
            (next as Record<string, unknown>)[key] = payload[key];
          }
        }
        return next;
      });
      if (section === 'hero' && priceCents !== null) {
        setPricePesos((cur) => (cur === snapshotPrice ? centsToPesosText(priceCents) : cur));
      }
      if (section === 'doctora') {
        setSpecialtiesText((cur) => (cur === snapshotSpecialties ? lines(snapshotSpecialties).join('\n') : cur));
        setEducationText((cur) => (cur === snapshotEducation ? lines(snapshotEducation).join('\n') : cur));
      }
      setAttempted((a) => ({ ...a, [section]: false }));
      if (section !== 'hero' || priceCents === null) {
        toast(`${savedLabel}.${otherNote}`);
        return;
      }
      // Sincroniza el servicio reservable real para que precio e inclusiones
      // coincidan en la página y al agendar (PATCH /api/admin/services/:id).
      // La descripción usa el nombre GUARDADO de la doctora, no un borrador.
      const serviceId = String(featured.id ?? '');
      const exists = (data?.services ?? []).some((s) => s.id === serviceId);
      if (serviceId && exists) {
        try {
          await adminApi.patchService(serviceId, {
            name: trimmed(featured.name), priceCents,
            description: `${trimmed(featured.name)}${payload.doctorName ? ` con ${payload.doctorName}` : ''}. Incluye: ${includes.join(', ')}.`,
          });
          setSyncState('ok');
          toast(`${savedLabel} y servicio estrella sincronizado (${fmtMoney(priceCents)} MXN).${otherNote}`);
        } catch (e) {
          setSyncState('pending');
          toast(`${savedLabel} en la página, pero el servicio reservable no se sincronizó: ${errMsg(e)} Toca «Guardar hero y chequeo» para reintentar la sincronización.${otherNote}`, false);
        }
      } else {
        setSyncState('pending');
        toast(data?.services === null
          ? `${savedLabel}. Ojo: la lista de Servicios no cargó, así que no se pudo verificar ni sincronizar el servicio estrella reservable.${otherNote}`
          : `${savedLabel}. Ojo: no encontré el servicio estrella en Servicios, así que su precio reservable no se sincronizó.${otherNote}`, false);
      }
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(''); }
  }

  async function saveFaq() {
    if (busy) return;
    const errors = faqErrors();
    if (errors.length) { failValidation('faq', errors); return; }
    const snapshot = faq;
    const clean = faq
      .map((f) => ({ question: trimmed(f.question), answer: trimmed(f.answer) }))
      .filter((f) => f.question || f.answer);
    setBusy('faq');
    try {
      await adminApi.putSettings('faq', { value: clean });
      setSavedFaq(clean);
      // Lo editado a media petición se queda sin guardar, no se pisa.
      setFaq((current) => (faqKey(current) === faqKey(snapshot) ? clean : current));
      setAttempted((a) => ({ ...a, faq: false }));
      toast('Preguntas frecuentes guardadas. La página pública ya las muestra.');
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(''); }
  }

  async function savePrivacy() {
    if (busy) return;
    const errors = privacyErrors();
    if (errors.length) { failValidation('privacidad', errors); return; }
    const snapshot = privacy;
    const payload: Privacy = {
      ...privacy, title: trimmed(privacy.title),
      body: trimmed(privacy.body), text: trimmed(privacy.body),
      version: trimmed(privacy.version),
    };
    setBusy('privacidad');
    try {
      await adminApi.putSettings('privacy', { value: payload });
      setSavedPrivacy(payload);
      setPrivacy((current) => (privacyKey(current) === privacyKey(snapshot) ? payload : current));
      setAttempted((a) => ({ ...a, privacidad: false }));
      toast('Aviso de privacidad guardado.');
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(''); }
  }

  async function saveHours() {
    if (busy) return;
    if (!clinicId) { toast('No hay clínica configurada para guardar horarios.', false); return; }
    const blockErrors = validateBlocks(blocks);
    if (blockErrors.size > 0) {
      const first = [...blockErrors.keys()].sort((a, b) =>
        DAY_ORDER.indexOf(blocks[a].day) - DAY_ORDER.indexOf(blocks[b].day)
        || blocks[a].open.localeCompare(blocks[b].open))[0];
      failValidation('horarios', [{ id: `site-hour-open-${first}`, message: blockErrors.get(first)! }]);
      return;
    }
    if (blocks.length === 0 && !confirm('Vas a guardar la semana sin ningún bloque: la clínica quedará cerrada todos los días y nadie podrá reservar. ¿Guardar así?')) return;
    const snapshotClinic = clinicId;
    const snapshotBlocks = blocks;
    setBusy('horarios');
    try {
      const r = await adminApi.putBusinessHours<{ businessHours: HourRow[] }>({
        clinicId: snapshotClinic,
        businessHours: snapshotBlocks.map((b) => ({ clinicId: snapshotClinic, dayOfWeek: b.day, openTime: b.open, closeTime: b.close })),
      });
      const saved = blocksOf(r.businessHours ?? [], snapshotClinic);
      savedBlocksRef.current[snapshotClinic] = saved;
      if (clinicIdRef.current === snapshotClinic) {
        if (blocksKey(blocksRef.current) === blocksKey(snapshotBlocks)) {
          setBlocks(saved);
          blocksRef.current = saved;
          setHoursDirty(false);
        } else {
          // Editado a media petición: sigue sin guardar contra lo nuevo.
          setHoursDirty(blocksKey(blocksRef.current) !== blocksKey(saved));
        }
      }
      setAttempted((a) => ({ ...a, horarios: false }));
      toast('Horarios guardados. La disponibilidad pública ya los usa.');
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(''); }
  }

  function changeClinic(next: string) {
    if (busy || next === clinicId) return;
    if (hoursDirty && !confirm('Tienes horarios sin guardar de esta clínica. ¿Cambiar y perderlos?')) return;
    setClinicId(next);
    clinicIdRef.current = next;
    const nextBlocks = savedBlocksRef.current[next] ?? blocksOf(data?.hours?.businessHours ?? [], next);
    setBlocks(nextBlocks);
    blocksRef.current = nextBlocks;
    setHoursDirty(false);
    setAttempted((a) => ({ ...a, horarios: false }));
  }
  const mutateBlocks = (next: Block[]) => {
    setBlocks(next);
    blocksRef.current = next;
    // Revertir un bloque a su valor guardado deja de contar como cambio.
    setHoursDirty(blocksKey(next) !== blocksKey(savedBlocksRef.current[clinicId] ?? []));
  };

  const field = (label: string, key: keyof Site, placeholder: string, area = false, section?: SiteSection) => {
    const err = section ? errorFor(section, `site-${key}`) : undefined;
    return (
      <div>
        <Label htmlFor={`site-${key}`}>{label}</Label>
        {area
          ? <Textarea id={`site-${key}`} value={String(site[key] ?? '')} placeholder={placeholder}
              aria-invalid={err ? true : undefined} aria-describedby={err ? `site-${key}-error` : undefined}
              onChange={(e) => setSite({ ...site, [key]: e.target.value })} />
          : <Input id={`site-${key}`} value={String(site[key] ?? '')} placeholder={placeholder}
              aria-invalid={err ? true : undefined} aria-describedby={err ? `site-${key}-error` : undefined}
              onChange={(e) => setSite({ ...site, [key]: e.target.value })} />}
        {err && <div id={`site-${key}-error`}><FieldError>{err}</FieldError></div>}
      </div>
    );
  };
  const colorField = (label: string, key: 'primary' | 'accent' | 'soft', hint: string) => {
    const err = errorFor('colores', `site-color-${key}-hex`);
    return (
      <div>
        <Label htmlFor={`site-color-${key}-hex`}>{label}</Label>
        <div className="flex items-center gap-2">
          <input type="color" aria-label={`${label} (selector)`}
            className="h-11 w-14 shrink-0 cursor-pointer rounded-xl border bg-transparent p-1"
            style={{ borderColor: 'var(--a-border)' }}
            value={HEX.test(String(colors[key] ?? '')) ? String(colors[key]) : COLORS_DEFAULT[key]}
            onChange={(e) => setColor(key, e.target.value)} />
          <Input id={`site-color-${key}-hex`} value={String(colors[key] ?? '')} placeholder={COLORS_DEFAULT[key]}
            aria-invalid={err ? true : undefined} aria-describedby={err ? `site-color-${key}-error` : undefined}
            onChange={(e) => setColor(key, e.target.value.trim())} />
        </div>
        {err
          ? <div id={`site-color-${key}-error`}><FieldError>{err}</FieldError></div>
          : <p className="a-muted mt-1 text-xs">{hint}</p>}
      </div>
    );
  };
  /** Badge de pendiente de una sección (sin cambios = sin badge). */
  const dirtyBadge = (section: EditorSection) => (dirty[section] ? (
    <Badge tone="gold">
      {section === 'hero' && heroSyncPending && !heroSectionDirty
        ? 'Sincronización pendiente'
        : normalizationOnly(section) ? 'Normalización pendiente' : 'Cambios sin guardar'}
    </Badge>
  ) : null);
  // Sin cambios en su sección el botón se apaga (nada que guardar); si
  // otra sección está guardando, espera: dos PUT de settings.site a la
  // vez se pisarían entre sí.
  const saveSiteButton = (section: SiteSection, text: string) => (
    <Button loading={busy === section} disabled={!dirty[section] || (!!busy && busy !== section)} title={!dirty[section]?'Haz un cambio en esta sección para poder guardar':busy&&busy!==section?'Espera a que termine el guardado en curso':undefined}
      onClick={() => void saveSiteSection(section)}>
      <Save className="size-4" /> {text}
    </Button>
  );

  return (
    <div>
      <PageHeader title="Editor de la página" desc="Doctora, dirección, hero del chequeo, horarios, colores, preguntas frecuentes y privacidad. Todo se guarda en la base de datos vía API." />
      <LoadState loading={loading} error={error} onRetry={() => void reload()}>
        <div className="mb-5">
          <Alert tone="info">
            Página de Facebook verificada: <b>Ginecologia Integral Gto</b> (page_id 1121622451045438, dato público).
            Doctora: <b>Dra. Blanca Carranza</b> · Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto.
            Servicio estrella: <b>Chequeo ginecológico completo $1,200 MXN</b>, precio permanente, sin vigencia ni escasez.
            Consulta <b>lunes a viernes 16:40–20:40</b> (primera cita 4:40 p.m., última 8:00 p.m., chequeo de 40 min, 6 lugares).
            Correo de contacto: <b>{CONTACT_EMAIL}</b> · Teléfono/WhatsApp público autorizado: <b>{CONTACT_PHONE}</b> (editables abajo; solo contacto visible, la automatización sigue por Messenger, sin WhatsApp Cloud API). Por confirmar: cédula. No se publica nada en la página desde aquí.
            Cada sección se guarda con su propio botón y <b>solo</b> publica esa sección: guardar colores no publica un hero a medias, y solo «Guardar hero y chequeo» sincroniza el servicio estrella reservable. Lo que edites sin guardar queda marcado por sección.
          </Alert>
        </div>
        {anyDirty && (
          <div className="mb-5">
            <Alert tone="info">
              <b>Cambios sin guardar en: {userDirtySections.map((s) => SECTION_LABELS[s]).join(', ')}.</b>{' '}
              Guarda cada sección con su botón; guardar una no publica las demás.
              Si cierras o recargas la pestaña, el navegador te avisará antes de perderlos.
            </Alert>
          </div>
        )}

        <div className="grid items-start gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            <section className="a-surface rounded-3xl p-6">
              <h2 className="flex flex-wrap items-center gap-2 font-serif text-xl">Datos y dirección {dirtyBadge('datos')}</h2>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                {field('Nombre del consultorio', 'clinicName', 'Ginecología Integral Gto', false, 'datos')}
                {field('Frase corta (tagline)', 'tagline', 'Ginecología Integral Gto · Dra. Blanca Carranza')}
                <div className="sm:col-span-2">{field('Dirección', 'address', 'Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro')}</div>
                {field('Ciudad', 'city', 'Guanajuato, Gto.')}
                <div>
                  <Label htmlFor="site-phone">Teléfono / WhatsApp público</Label>
                  <Input id="site-phone" type="tel" autoComplete="tel" value={String(site.phone ?? '')} placeholder={CONTACT_PHONE}
                    aria-invalid={errorFor('datos', 'site-phone') ? true : undefined}
                    aria-describedby={errorFor('datos', 'site-phone') ? 'site-phone-error' : undefined}
                    onChange={(ev) => setSite({ ...site, phone: ev.target.value })} />
                  {errorFor('datos', 'site-phone') && (
                    <div id="site-phone-error"><FieldError>{errorFor('datos', 'site-phone')}</FieldError></div>
                  )}
                  {phoneIntlDigits(site.phone) ? (
                    <p className="a-muted mt-1 text-xs">
                      Vista previa de contacto:{' '}
                      <a className="a-accent font-semibold underline" href={`tel:+${phoneIntlDigits(site.phone)}`}>Llamar {site.phone}</a>
                      {' · '}
                      <a className="a-accent font-semibold underline" href={`https://wa.me/${phoneIntlDigits(site.phone)}`} target="_blank" rel="noreferrer">WhatsApp (wa.me)</a>
                      <br />Solo contacto visible en la página: no conecta WhatsApp Cloud API ni automatiza respuestas por WhatsApp; la automatización sigue por Messenger.
                    </p>
                  ) : (
                    <p className="a-muted mt-1 text-xs">Escribe 10 dígitos para ver la vista previa tel:/wa.me. Solo contacto visible; la automatización sigue por Messenger, sin WhatsApp Cloud API.</p>
                  )}
                  <p className="a-muted mt-1 text-xs">Al guardar, los enlaces de llamada y WhatsApp se sincronizan con este teléfono; si lo dejas vacío, también se quita el WhatsApp publicado.</p>
                </div>
                <div>
                  <Label htmlFor="site-email">Correo público de contacto</Label>
                  <Input id="site-email" type="email" value={String(site.email ?? '')} placeholder={CONTACT_EMAIL}
                    aria-invalid={errorFor('datos', 'site-email') ? true : undefined}
                    aria-describedby={errorFor('datos', 'site-email') ? 'site-email-error' : undefined}
                    onChange={(e) => setSite({ ...site, email: e.target.value })} />
                  {errorFor('datos', 'site-email') && (
                    <div id="site-email-error"><FieldError>{errorFor('datos', 'site-email')}</FieldError></div>
                  )}
                  <p className="a-muted mt-1 text-xs">
                    Se muestra como contacto en la página. No es el remitente de Resend
                    ni se usa como reply_to (reply_to no se usa hoy; mientras Resend siga
                    sin clave ni dominio verificado no sale correo): para enviar hay que cargar la clave por
                    el flujo seguro y verificar un dominio propio en Resend.
                  </p>
                </div>
                <div className="sm:col-span-2">{field('Enlace de Messenger', 'messengerUrl', 'https://m.me/1121622451045438', false, 'datos')}</div>
                <div className="sm:col-span-2">{field('Enlace de mapa (opcional)', 'mapUrl', 'Si queda vacío, la página busca la dirección en Google Maps', false, 'datos')}</div>
                <div className="sm:col-span-2">{field('Acerca del consultorio', 'about', 'Presentación del consultorio', true)}</div>
                <div className="sm:col-span-2">{field('Aviso al pie', 'disclaimer', 'Texto al pie de la página', true)}</div>
              </div>
              <div className="mt-5 flex justify-end">{saveSiteButton('datos', 'Guardar datos')}</div>
            </section>

            <section className="a-surface rounded-3xl p-6">
              <h2 className="flex flex-wrap items-center gap-2 font-serif text-xl">
                <Star className="a-accent size-5" /> Hero: chequeo $1,200 e inclusiones {dirtyBadge('hero')}
              </h2>
              <p className="a-muted mt-1 text-sm">
                Título y subtítulo del hero, precio e inclusiones del servicio estrella.
                Al guardar también se sincroniza el servicio reservable en Servicios.
              </p>
              <div className="mt-4 grid gap-4">
                {field('Título principal (hero)', 'heroTitle', 'Chequeo ginecológico completo por $1,200', false, 'hero')}
                {field('Subtítulo principal', 'heroSubtitle', 'Con la Dra. Blanca Carranza… Incluye…', true)}
                <div className="grid gap-4 sm:grid-cols-2">
                  {field('Texto del botón (CTA)', 'heroCta', 'Agenda tu chequeo')}
                  <div>
                    <Label htmlFor="site-featured-price">Precio del chequeo (MXN)</Label>
                    <Input id="site-featured-price" inputMode="decimal" value={pricePesos} placeholder="1,200"
                      aria-invalid={errorFor('hero', 'site-featured-price') ? true : undefined}
                      onChange={(e) => setPricePesos(e.target.value)} />
                    <p className="a-muted mt-1 text-xs">
                      {previewPriceCents === null
                        ? 'Precio no válido: pesos mayor a cero con hasta 2 decimales, máximo $100,000 (ej. 1,200).'
                        : `Se guarda como ${fmtMoney(previewPriceCents)} MXN (${previewPriceCents.toLocaleString('es-MX')} centavos). Precio permanente, sin vigencia ni escasez.`}
                    </p>
                    {previewPriceCents !== null && previewPriceCents !== 120000 && (
                      <p className="mt-1 text-xs font-semibold text-amber-800 dark:text-amber-100">
                        Ojo: el precio confirmado es $1,200 permanente. Si lo cambias, actualiza también el
                        título y subtítulo del hero si mencionan el precio, para que no se contradigan.
                      </p>
                    )}
                  </div>
                </div>
                {featuredRow && ((featuredRowDuration !== undefined && featuredRowDuration !== 40) || featuredRowInactive) && (
                  <p className="text-xs font-semibold text-amber-800 dark:text-amber-100">
                    Ojo: en Servicios, el servicio estrella
                    {featuredRowDuration !== undefined && featuredRowDuration !== 40
                      ? ` dura ${featuredRowDuration} min (el chequeo confirmado es de 40 min)` : ''}
                    {featuredRowInactive ? ' está inactivo y no se puede reservar' : ''}.
                    Este editor sincroniza precio y nombre, no la duración ni el activo: corrígelo en Servicios.
                  </p>
                )}
                <div>
                  <Label htmlFor="site-featured-name">Nombre del servicio estrella</Label>
                  <Input id="site-featured-name" value={String(featured.name ?? '')} placeholder="Chequeo ginecológico completo"
                    aria-invalid={errorFor('hero', 'site-featured-name') ? true : undefined}
                    aria-describedby={errorFor('hero', 'site-featured-name') ? 'site-featured-name-error' : undefined}
                    onChange={(e) => setFeatured({ name: e.target.value })} />
                  {errorFor('hero', 'site-featured-name') && (
                    <div id="site-featured-name-error"><FieldError>{errorFor('hero', 'site-featured-name')}</FieldError></div>
                  )}
                </div>
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">Qué incluye</span>
                    <Button id="site-inclusion-add" size="sm" variant="outline"
                      onClick={() => setFeatured({ includes: [...(featured.includes ?? []), ''] })}>
                      <Plus className="size-4" /> Agregar inclusión
                    </Button>
                  </div>
                  <div className="grid gap-2">
                    {(featured.includes ?? []).map((item, i) => (
                      <div key={i} className="flex gap-2">
                        <Input id={`site-inclusion-${i}`} value={item} placeholder="Ej. Papanicolaou" aria-label={`Inclusión ${i + 1}`}
                          aria-invalid={errorFor('hero', `site-inclusion-${i}`) ? true : undefined}
                          aria-describedby={errorFor('hero', `site-inclusion-${i}`) ? 'site-inclusions-error' : undefined}
                          onChange={(e) => setFeatured({
                            includes: (featured.includes ?? []).map((x, j) => (j === i ? e.target.value : x)),
                          })} />
                        <Button size="sm" variant="ghost" aria-label={`Quitar inclusión ${i + 1}`}
                          onClick={() => setFeatured({ includes: (featured.includes ?? []).filter((_, j) => j !== i) })}>
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                  {attempted.hero && errorsFor('hero').find((e) => e.id.startsWith('site-inclusion')) && (
                    <div id="site-inclusions-error">
                      <FieldError>{errorsFor('hero').find((e) => e.id.startsWith('site-inclusion'))!.message}</FieldError>
                    </div>
                  )}
                </div>
                {/* Vista previa local del hero con los colores elegidos */}
                <div className="rounded-3xl p-5" style={{ background: HEX.test(String(colors.soft)) ? String(colors.soft) : COLORS_DEFAULT.soft, color: '#2b2320' }}>
                  <p className="text-xs font-bold uppercase tracking-wider" style={{ color: HEX.test(String(colors.accent)) ? String(colors.accent) : COLORS_DEFAULT.accent }}>
                    Vista previa
                  </p>
                  <p className="mt-1 font-serif text-2xl leading-tight">{site.heroTitle || 'Título principal'}</p>
                  <p className="mt-2 text-sm leading-relaxed opacity-80">{site.heroSubtitle}</p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {(featured.includes ?? []).filter(Boolean).map((item, i) => (
                      <span key={i} className="rounded-full bg-white/70 px-2.5 py-1 text-xs font-semibold">{item}</span>
                    ))}
                  </div>
                  <span className="mt-4 inline-block rounded-full px-4 py-2 text-sm font-bold text-white"
                    style={{ background: HEX.test(String(colors.primary)) ? String(colors.primary) : COLORS_DEFAULT.primary }}>
                    {site.heroCta || 'Agenda tu chequeo'} · {previewPriceCents === null ? 'precio por confirmar' : `${fmtMoney(previewPriceCents)} MXN`}
                  </span>
                </div>
              </div>
              <div className="mt-5 flex justify-end">{saveSiteButton('hero', 'Guardar hero y chequeo')}</div>
            </section>

            <section className="a-surface rounded-3xl p-6">
              <h2 className="flex flex-wrap items-center gap-2 font-serif text-xl">
                <Clock className="a-accent size-5" /> Horarios de consulta {dirtyBadge('horarios')} {dirtyBadge('nota')}
              </h2>
              <p className="a-muted mt-1 text-sm">
                Horario confirmado: <b>lunes a viernes 16:40–20:40</b> (última cita 20:00, chequeo de 40 min,
                6 lugares: 16:40, 17:20, 18:00, 18:40, 19:20 y 20:00). Un día sin bloques queda cerrado.
                Guardar reemplaza los bloques de la clínica elegida y alimenta la disponibilidad pública.
                {(data?.hours?.businessHours ?? []).some((h) =>
                  (h.clinicId ?? h.clinic_id ?? clinicId) === clinicId
                  && (h.doctorId ?? h.doctor_id ?? null) !== null)
                  && ' Hay bloques propios de doctora en esta clínica: no se editan aquí y guardar no los toca.'}
              </p>
              {data?.hours === null ? (
                <div className="mt-4">
                  <Alert>No se pudieron cargar los horarios desde la API. Recarga la página para reintentar; no se guardó nada.</Alert>
                </div>
              ) : (
                <>
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    {(data?.hours?.clinics.length ?? 0) > 1 && (<>
                      <Label htmlFor="site-clinic" className="sr-only">Clínica</Label>
                      <Select id="site-clinic" className="!w-auto" value={clinicId} disabled={!!busy}
                        onChange={(e) => changeClinic(e.target.value)}>
                        {data!.hours!.clinics.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}</option>)}
                      </Select>
                    </>)}
                    <Button size="sm" variant="outline" onClick={() => {
                      mutateBlocks([1, 2, 3, 4, 5].map((day) => ({ day, open: '16:40', close: '20:40' })));
                      toast('Horario lun–vie 16:40–20:40 aplicado en pantalla. Toca “Guardar horarios” para publicarlo.');
                    }}>
                      <RotateCcw className="size-4" /> Aplicar lun–vie 16:40–20:40
                    </Button>
                  </div>
                  <div className="mt-4 space-y-4">
                    {DAY_ORDER.map((day) => {
                      const dayBlocks = blocks.map((b, i) => ({ b, i })).filter(({ b }) => b.day === day);
                      return (
                        <div key={day} className="a-border border-b pb-3 last:border-0">
                          <div className="flex items-center justify-between">
                            <p className="font-bold">{DAYS[day]}</p>
                            <Button size="sm" variant="ghost"
                              onClick={() => {
                                // Turno partido sin nacer solapado (como en Horarios).
                                const dayBs = blocks.filter((b) => b.day === day);
                                if (dayBs.length === 0) { mutateBlocks([...blocks, { day, open: '16:40', close: '20:40' }]); return; }
                                const toMin = (t: string) => { const [hh, mm] = t.split(':').map(Number); return (hh || 0) * 60 + (mm || 0); };
                                const toHHMM = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
                                const lastClose = Math.max(...dayBs.map((b) => toMin(b.close)));
                                if (lastClose >= 23 * 60) {
                                  toast(`El ${DAYS[day]} ya cierra a las ${toHHMM(lastClose)}; ajusta un bloque existente para hacer espacio.`, false);
                                  return;
                                }
                                mutateBlocks([...blocks, { day, open: toHHMM(lastClose), close: toHHMM(Math.min(lastClose + 60, 23 * 60 + 59)) }]);
                              }}>
                              <Plus className="size-4" /> Agregar bloque
                            </Button>
                          </div>
                          {dayBlocks.length === 0
                            ? <p className="a-muted mt-1 text-sm">Cerrado</p>
                            : dayBlocks.map(({ b, i }) => (
                                <div key={i} className="mt-2">
                                  <div className="flex items-center gap-2">
                                    <Input id={`site-hour-open-${i}`} type="time" className="!w-32" value={b.open} aria-label={`Apertura ${DAYS[day]}`}
                                      aria-invalid={errorFor('horarios', `site-hour-open-${i}`) ? true : undefined}
                                      aria-describedby={errorFor('horarios', `site-hour-open-${i}`) ? `site-hour-error-${i}` : undefined}
                                      onChange={(e) => mutateBlocks(blocks.map((x, j) => (j === i ? { ...x, open: e.target.value } : x)))} />
                                    <span className="a-muted">a</span>
                                    <Input id={`site-hour-close-${i}`} type="time" className="!w-32" value={b.close} aria-label={`Cierre ${DAYS[day]}`}
                                      aria-invalid={errorFor('horarios', `site-hour-open-${i}`) ? true : undefined}
                                      aria-describedby={errorFor('horarios', `site-hour-open-${i}`) ? `site-hour-error-${i}` : undefined}
                                      onChange={(e) => mutateBlocks(blocks.map((x, j) => (j === i ? { ...x, close: e.target.value } : x)))} />
                                    <Button size="sm" variant="ghost" aria-label={`Quitar bloque de ${DAYS[day]}`}
                                      onClick={() => mutateBlocks(blocks.filter((_, j) => j !== i))}>
                                      <Trash2 className="size-4" />
                                    </Button>
                                  </div>
                                  {errorFor('horarios', `site-hour-open-${i}`) && (
                                    <div id={`site-hour-error-${i}`}><FieldError>{errorFor('horarios', `site-hour-open-${i}`)}</FieldError></div>
                                  )}
                                </div>
                              ))}
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-4 grid gap-4">
                    {field('Nota de horario para la página', 'hoursNote', 'Consulta de lunes a viernes…', true, 'nota')}
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
                      <input type="checkbox" className="size-5 accent-[#b76e79]" checked={site.hoursConfirmed === true}
                        onChange={(e) => setSite({ ...site, hoursConfirmed: e.target.checked })} />
                      Horarios confirmados (si se apaga, la página avisa “horarios por confirmar”)
                    </label>
                  </div>
                  <div className="mt-5 flex flex-wrap justify-end gap-2">
                    {saveSiteButton('nota', 'Guardar nota')}
                    <Button loading={busy === 'horarios'} disabled={!hoursDirty || (!!busy && busy !== 'horarios')} title={!hoursDirty?'Haz un cambio en los horarios para poder guardar':busy&&busy!=='horarios'?'Espera a que termine el guardado en curso':undefined} onClick={() => void saveHours()}>
                      <Save className="size-4" /> Guardar horarios
                    </Button>
                  </div>
                </>
              )}
            </section>
          </div>

          <div className="space-y-4">
            <section className="a-surface rounded-3xl p-6">
              <h2 className="flex flex-wrap items-center gap-2 font-serif text-xl">Doctora {dirtyBadge('doctora')}</h2>
              <div className="mt-4 grid gap-4">
                {field('Nombre de la doctora', 'doctorName', 'Dra. Blanca Carranza', false, 'doctora')}
                {field('Título / especialidad', 'doctorTitle', 'Ginecología')}
                <div>
                  <Label htmlFor="site-doctor-photo">Foto de la doctora (URL o ruta)</Label>
                  <div className="flex items-start gap-4">
                    {showDoctorPhoto ? (
                      <img src={doctorPhotoUrl} alt={`Foto de ${site.doctorName || 'la doctora'}`}
                        className="h-28 w-[5.75rem] shrink-0 rounded-2xl object-cover"
                        onError={() => setPhotoFailed(true)} />
                    ) : (
                      <div aria-hidden
                        className="flex h-28 w-[5.75rem] shrink-0 items-center justify-center rounded-2xl font-serif text-3xl font-bold text-white"
                        style={{ background: HEX.test(String(colors.primary)) ? String(colors.primary) : COLORS_DEFAULT.primary }}>
                        {initialsOf(site.doctorName)}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <Input id="site-doctor-photo" value={String(site.doctorPhotoUrl ?? '')} placeholder={DOCTOR_PHOTO_DEFAULT}
                        inputMode="url" autoComplete="off"
                        aria-invalid={errorFor('doctora', 'site-doctor-photo') ? true : undefined}
                        onChange={(e) => setDoctorPhotoUrl(e.target.value)} />
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" disabled={!doctorPhotoUrl} title={!doctorPhotoUrl?'Primero sube o elige una foto para poder quitarla':undefined}
                          onClick={() => setDoctorPhotoUrl('')}>
                          <Trash2 className="size-4" /> Quitar foto
                        </Button>
                        {doctorPhotoUrl !== DOCTOR_PHOTO_DEFAULT && (
                          <Button size="sm" variant="ghost"
                            onClick={() => setDoctorPhotoUrl(DOCTOR_PHOTO_DEFAULT)}>
                            <RotateCcw className="size-4" /> Usar ruta demo
                          </Button>
                        )}
                      </div>
                      {!doctorPhotoValid ? (
                        <p className="mt-2 text-xs font-semibold text-red-700 dark:text-red-300">
                          Ruta no válida: usa una ruta del mismo sitio que empiece con /images/… o una URL https://… completa sin usuario/contraseña en la dirección, o deja el campo vacío para mostrar las iniciales.
                        </p>
                      ) : !doctorPhotoUrl ? (
                        <p className="a-muted mt-2 text-xs">
                          Sin foto: la página muestra las iniciales de la doctora como respaldo.
                        </p>
                      ) : photoFailed ? (
                        <p className="mt-2 text-xs font-semibold text-red-700 dark:text-red-300">
                          No se pudo cargar esa ruta/URL (vista previa con iniciales). Guardar solo guarda la ruta en la configuración: no sube ni publica el archivo, así que verifica que la foto exista en esa dirección.
                        </p>
                      ) : (
                        <p className="a-muted mt-2 text-xs">Vista previa de la foto configurada.</p>
                      )}
                    </div>
                  </div>
                  <p className="a-muted mt-2 text-xs">
                    Ruta demo esperada: <code>{DOCTOR_PHOTO_DEFAULT}</code> (valor por defecto editable;
                    no significa que el archivo ya esté publicado). En la demo la foto puede vivir en el
                    build bajo /images/…; en producción conviene servirla desde R2 con URL https.
                    Usa una versión optimizada y ligera (ej. WebP 900×1100), sin metadatos EXIF ni
                    ubicación, y sin alterar el rostro de la doctora.
                  </p>
                </div>
                {field('Semblanza', 'doctorBio', 'Formación y enfoque', true)}
                {field('Frase destacada (opcional)', 'quote', 'Frase de la doctora para la página', true)}
                <div>
                  <Label htmlFor="site-specialties">Especialidades (una por línea)</Label>
                  <Textarea id="site-specialties" value={specialtiesText} placeholder={'Ginecología\nChequeo ginecológico completo\nPapanicolaou'}
                    onChange={(e) => setSpecialtiesText(e.target.value)} />
                </div>
                <div>
                  <Label htmlFor="site-education">Formación (una por línea, solo datos confirmados)</Label>
                  <Textarea id="site-education" value={educationText} placeholder="Por confirmar: no inventar cédula ni escuelas"
                    onChange={(e) => setEducationText(e.target.value)} />
                </div>
              </div>
              <p className="a-muted mt-3 text-xs">
                Especialidades, formación y frase se muestran desde esta configuración. El nombre y título
                públicos también viven en el registro de la doctora; si cambian, hay que actualizarlos ahí.
              </p>
              <div className="mt-5 flex justify-end">{saveSiteButton('doctora', 'Guardar doctora')}</div>
            </section>

            <section className="a-surface rounded-3xl p-6">
              <h2 className="flex flex-wrap items-center gap-2 font-serif text-xl">
                <Palette className="a-accent size-5" /> Colores rosa / lila {dirtyBadge('colores')}
              </h2>
              <p className="a-muted mt-1 text-sm">
                Paleta del flyer guardada en la configuración del sitio (settings.site.colors).
                La vista previa del hero usa estos colores al instante.
              </p>
              <div className="mt-4 grid gap-4">
                {colorField('Rosa principal', 'primary', 'Botones y acentos. Flyer: #b76e79 (rosa palo).')}
                {colorField('Lila de acento', 'accent', 'Detalles y etiquetas. Flyer: #9b7ebd (lila).')}
                {colorField('Fondo suave', 'soft', 'Fondos claros. Flyer: #f6e8ea.')}
              </div>
              <div className="mt-4 flex overflow-hidden rounded-2xl" aria-hidden>
                {(['primary', 'accent', 'soft'] as const).map((key) => (
                  <span key={key} className="h-10 flex-1"
                    style={{ background: HEX.test(String(colors[key])) ? String(colors[key]) : COLORS_DEFAULT[key] }} />
                ))}
              </div>
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <Button variant="outline" onClick={() => {
                  setSite({ ...site, colors: { ...colors, ...COLORS_DEFAULT } });
                  toast('Colores del flyer restablecidos en pantalla. Toca “Guardar colores” para publicarlos.');
                }}>
                  <RotateCcw className="size-4" /> Restablecer rosa/lila del flyer
                </Button>
                {saveSiteButton('colores', 'Guardar colores')}
              </div>
            </section>

            <section className="a-surface rounded-3xl p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex flex-wrap items-center gap-2 font-serif text-xl">Preguntas frecuentes {dirtyBadge('faq')}</h2>
                <Button size="sm" variant="outline" onClick={() => setFaq([...faq, { question: '', answer: '' }])}>
                  <Plus className="size-4" /> Agregar
                </Button>
              </div>
              <div className="mt-4 space-y-4">
                {faq.length === 0 && <p className="a-muted text-sm">Sin preguntas todavía. Agrega la primera con el botón de arriba.</p>}
                {faq.map((f, i) => (
                  <div key={i} className="a-surface2 rounded-2xl p-4">
                    <div className="flex gap-2">
                      <Input id={`site-faq-question-${i}`} value={f.question} placeholder="Pregunta" aria-label={`Pregunta ${i + 1}`}
                        aria-invalid={errorFor('faq', `site-faq-question-${i}`) ? true : undefined}
                        aria-describedby={errorFor('faq', `site-faq-question-${i}`) ? `site-faq-error-${i}` : undefined}
                        onChange={(e) => setFaq(faq.map((x, j) => (j === i ? { ...x, question: e.target.value } : x)))} />
                      <Button size="sm" variant="ghost" aria-label={`Quitar pregunta ${i + 1}`}
                        onClick={() => setFaq(faq.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
                    </div>
                    <Textarea id={`site-faq-answer-${i}`} className="mt-2" value={f.answer} placeholder="Respuesta" aria-label={`Respuesta ${i + 1}`}
                      aria-invalid={errorFor('faq', `site-faq-answer-${i}`) ? true : undefined}
                      aria-describedby={errorFor('faq', `site-faq-answer-${i}`) ? `site-faq-error-${i}` : undefined}
                      onChange={(e) => setFaq(faq.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)))} />
                    {(errorFor('faq', `site-faq-question-${i}`) || errorFor('faq', `site-faq-answer-${i}`)) && (
                      <div id={`site-faq-error-${i}`}>
                        <FieldError>{errorFor('faq', `site-faq-question-${i}`) ?? errorFor('faq', `site-faq-answer-${i}`)}</FieldError>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="mt-5 flex justify-end">
                <Button loading={busy === 'faq'} disabled={!dirty.faq || (!!busy && busy !== 'faq')} title={!dirty.faq?'Haz un cambio en preguntas frecuentes para poder guardar':busy&&busy!=='faq'?'Espera a que termine el guardado en curso':undefined} onClick={() => void saveFaq()}>
                  <Save className="size-4" /> Guardar preguntas
                </Button>
              </div>
            </section>

            <section className="a-surface rounded-3xl p-6">
              <h2 className="flex flex-wrap items-center gap-2 font-serif text-xl">Aviso de privacidad {dirtyBadge('privacidad')}</h2>
              <div className="mt-4 grid gap-4">
                <div><Label htmlFor="site-privacy-title">Título</Label>
                  <Input id="site-privacy-title" value={privacy.title ?? ''}
                    aria-invalid={errorFor('privacidad', 'site-privacy-title') ? true : undefined}
                    aria-describedby={errorFor('privacidad', 'site-privacy-title') ? 'site-privacy-title-error' : undefined}
                    onChange={(e) => setPrivacy({ ...privacy, title: e.target.value })} />
                  {errorFor('privacidad', 'site-privacy-title') && (
                    <div id="site-privacy-title-error"><FieldError>{errorFor('privacidad', 'site-privacy-title')}</FieldError></div>
                  )}</div>
                <div><Label htmlFor="site-privacy-body">Texto</Label>
                  <Textarea id="site-privacy-body" className="min-h-36" value={privacy.body ?? ''}
                    aria-invalid={errorFor('privacidad', 'site-privacy-body') ? true : undefined}
                    aria-describedby={errorFor('privacidad', 'site-privacy-body') ? 'site-privacy-body-error' : undefined}
                    onChange={(e) => setPrivacy({ ...privacy, body: e.target.value, text: e.target.value })}
                    placeholder="Sustituir por el aviso real antes de operar con pacientes reales." />
                  {errorFor('privacidad', 'site-privacy-body') && (
                    <div id="site-privacy-body-error"><FieldError>{errorFor('privacidad', 'site-privacy-body')}</FieldError></div>
                  )}</div>
                <div><Label htmlFor="site-privacy-version">Versión</Label>
                  <Input id="site-privacy-version" value={privacy.version ?? ''} onChange={(e) => setPrivacy({ ...privacy, version: e.target.value })} /></div>
              </div>
              <div className="mt-5 flex justify-end">
                <Button loading={busy === 'privacidad'} disabled={!dirty.privacidad || (!!busy && busy !== 'privacidad')} title={!dirty.privacidad?'Haz un cambio en privacidad para poder guardar':busy&&busy!=='privacidad'?'Espera a que termine el guardado en curso':undefined} onClick={() => void savePrivacy()}>
                  <Save className="size-4" /> Guardar aviso
                </Button>
              </div>
            </section>
          </div>
        </div>
      </LoadState>
    </div>
  );
}
