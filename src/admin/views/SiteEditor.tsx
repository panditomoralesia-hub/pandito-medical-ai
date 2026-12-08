import { useEffect, useRef, useState } from 'react';
import { Clock, Palette, Plus, RotateCcw, Save, Star, Trash2 } from 'lucide-react';
import { Alert, Badge, Button, Input, Label, Select, Textarea } from '../../components';
import { adminApi, errMsg, fmtMoney } from '../../lib/api';
import { LoadState, PageHeader, useLoad, type Toast } from '../ui';

// Editor de la página pública (settings site/faq/privacy + horarios + servicio estrella).
// Todo botón guarda contra la API real; nada se finge publicado.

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
/** Dígitos internacionales para tel:/wa.me: 10 dígitos MX -> +52. */
const phoneIntlDigits = (phone: unknown): string | null => {
  const digits = String(phone ?? '').replace(/\D/g, '');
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
    setSite(merged);
    setSpecialtiesText((merged.specialties ?? []).join('\n'));
    setEducationText((merged.education ?? []).join('\n'));
    setPricePesos(centsToPesosText(merged.featuredService?.priceCents ?? 120000));
    setFaq(Array.isArray(data.faq) ? data.faq : []);
    setPrivacy(typeof data.privacy === 'string'
      ? { title: 'Aviso de privacidad', body: data.privacy }
      : { title: 'Aviso de privacidad', ...(data.privacy ?? {}), body: data.privacy?.body ?? data.privacy?.text ?? '' });
    const clinics = data.hours?.clinics ?? [];
    const cid = clinics[0]?.id ?? '';
    savedBlocksRef.current = Object.fromEntries(
      clinics.map((cl) => [cl.id, blocksOf(data.hours?.businessHours ?? [], cl.id)]),
    );
    setClinicId(cid);
    setBlocks(cid ? blocksOf(data.hours?.businessHours ?? [], cid) : []);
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

  /** Guarda settings.site completo y sincroniza el servicio estrella real (precio/nombre/inclusiones). */
  async function saveSite(label: string) {
    if (busy) return;
    const priceCents = parsePricePesosToCents(pricePesos);
    if (priceCents === null) {
      toast('El precio del chequeo debe ser mayor a cero, en pesos con hasta 2 decimales, máximo $100,000 (hoy $1,200, precio permanente).', false); return;
    }
    // Teléfono de contacto: espejo de plausiblePhone del servidor
    // (10–15 dígitos); vacío se permite y la página no muestra contacto.
    const phoneTrimmed = String(site.phone ?? '').trim();
    const phoneDigits = phoneTrimmed.replace(/\D/g, '');
    if (phoneTrimmed && (phoneTrimmed.length > 32 || !/^\+?[\d\s().-]+$/.test(phoneTrimmed)
      || phoneDigits.length < 10 || phoneDigits.length > 15)) {
      toast('El teléfono de contacto no es válido; usa 10 dígitos o formato internacional, o déjalo vacío.', false); return;
    }
    for (const [label, url] of [['Messenger', site.messengerUrl], ['mapa', site.mapUrl]] as const) {
      if (!isValidSiteHttpsUrl(url)) {
        toast(`El enlace de ${label} debe ser una URL https válida (con dominio, sin usuario/contraseña en la dirección) o quedar vacío.`, false); return;
      }
    }
    if (!isValidDoctorPhotoUrl(site.doctorPhotoUrl)) {
      toast('La foto de la doctora debe ser una ruta /images/... del mismo sitio, una URL https válida o quedar vacía (sin foto).', false); return;
    }
    const includes = (featured.includes ?? []).map((s) => s.trim()).filter(Boolean);
    if (!String(site.clinicName ?? '').trim()) { toast('El nombre del consultorio no puede quedar vacío.', false); return; }
    if (!String(site.doctorName ?? '').trim()) { toast('El nombre de la doctora no puede quedar vacío.', false); return; }
    if (!String(site.heroTitle ?? '').trim()) { toast('El título principal (hero) no puede quedar vacío.', false); return; }
    if (!String(featured.name ?? '').trim()) { toast('El servicio estrella necesita un nombre.', false); return; }
    if (includes.length === 0) { toast('Agrega al menos una inclusión del chequeo.', false); return; }
    if (String(site.email ?? '').trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(site.email).trim())) {
      toast('El correo de contacto no tiene un formato válido.', false); return;
    }
    for (const key of ['primary', 'accent', 'soft'] as const) {
      if (!HEX.test(String(colors[key] ?? ''))) { toast(`El color ${key} debe ser hexadecimal, ej. #b76e79.`, false); return; }
    }
    const phoneTrim = String(site.phone ?? '').trim();
    const phoneIntl = phoneIntlDigits(phoneTrim);
    const payload: Site = {
      ...site, name: site.clinicName,
      phone: phoneTrim, email: String(site.email ?? '').trim(),
      // tel:/wa.me salen del mismo teléfono que muestra la vista previa:
      // si se cambia o se quita (''), no queda publicado el número anterior.
      phoneUrl: phoneIntl ? `tel:+${phoneIntl}` : '',
      whatsapp: phoneTrim,
      whatsappUrl: phoneIntl ? `https://wa.me/${phoneIntl}` : '',
      messengerUrl: String(site.messengerUrl ?? '').trim(), mapUrl: String(site.mapUrl ?? '').trim(),
      // '' explícito al quitar la foto: así el default demo no reaparece.
      doctorPhotoUrl: String(site.doctorPhotoUrl ?? '').trim(),
      specialties: lines(specialtiesText), education: lines(educationText),
      featuredService: {
        ...featured, priceCents, includes,
        priceLabel: `${fmtMoney(priceCents) ?? '$0'} MXN`,
      },
      colors: { ...colors, note: colors.note ?? 'rosa palo / lila del flyer' },
    };
    // Alias snake_case/contacto viejos fuera del guardado: el campo
    // canónico manda y un alias anterior no resucita foto, correo,
    // teléfono/WhatsApp ni enlaces quitados en este editor.
    const payloadRecord = payload as Record<string, unknown>;
    for (const alias of ['doctor_photo_url', 'messenger_url', 'map_url',
      'contactEmail', 'contact_email', 'whatsappPhone', 'whatsapp_phone',
      'whatsapp_url', 'phone_url', 'whatsappEnabled']) {
      delete payloadRecord[alias];
    }
    setBusy('site');
    try {
      await adminApi.putSettings('site', { value: payload });
      setSite(payload);
      // Sincroniza el servicio reservable real para que precio e inclusiones
      // coincidan en la página y al agendar (PATCH /api/admin/services/:id).
      const serviceId = String(featured.id ?? '');
      const exists = (data?.services ?? []).some((s) => s.id === serviceId);
      if (serviceId && exists) {
        try {
          await adminApi.patchService(serviceId, {
            name: String(featured.name).trim(), priceCents,
            description: `${String(featured.name).trim()}${site.doctorName ? ` con ${site.doctorName}` : ''}. Incluye: ${includes.join(', ')}.`,
          });
          toast(`${label} guardado y servicio estrella sincronizado (${fmtMoney(priceCents)} MXN).`);
        } catch (e) {
          toast(`${label} guardado en la página, pero el servicio reservable no se sincronizó: ${errMsg(e)}`, false);
        }
      } else {
        toast(data?.services === null
          ? `${label} guardado. Ojo: la lista de Servicios no cargó, así que no se pudo verificar ni sincronizar el servicio estrella reservable.`
          : `${label} guardado. Ojo: no encontré el servicio estrella en Servicios, así que su precio reservable no se sincronizó.`, false);
      }
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(''); }
  }

  async function saveFaq() {
    if (busy) return;
    const clean = faq.filter((f) => f.question.trim() || f.answer.trim());
    if (clean.some((f) => !f.question.trim() || !f.answer.trim())) {
      toast('Cada pregunta frecuente necesita pregunta y respuesta.', false); return;
    }
    setBusy('faq');
    try {
      await adminApi.putSettings('faq', { value: clean });
      setFaq(clean);
      toast('Preguntas frecuentes guardadas. La página pública ya las muestra.');
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(''); }
  }

  async function savePrivacy() {
    if (busy) return;
    if (!String(privacy.body ?? '').trim()) { toast('El aviso de privacidad no puede quedar vacío.', false); return; }
    setBusy('privacy');
    try {
      await adminApi.putSettings('privacy', { value: { ...privacy, text: privacy.body } });
      toast('Aviso de privacidad guardado.');
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(''); }
  }

  async function saveHours() {
    if (busy) return;
    if (!clinicId) { toast('No hay clínica configurada para guardar horarios.', false); return; }
    for (const b of blocks) {
      if (!/^\d{2}:\d{2}$/.test(b.open) || !/^\d{2}:\d{2}$/.test(b.close) || b.open >= b.close) {
        toast(`Revisa el bloque de ${DAYS[b.day]}: apertura antes del cierre.`, false); return;
      }
    }
    const sorted = [...blocks].sort((a, b) => a.day - b.day || a.open.localeCompare(b.open));
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].day === sorted[i - 1].day && sorted[i].open < sorted[i - 1].close) {
        toast(`Los bloques del ${DAYS[sorted[i].day]} se solapan; ajústalos antes de guardar.`, false); return;
      }
    }
    if (blocks.length === 0 && !confirm('Vas a guardar la semana sin ningún bloque: la clínica quedará cerrada todos los días y nadie podrá reservar. ¿Guardar así?')) return;
    setBusy('hours');
    try {
      const r = await adminApi.putBusinessHours<{ businessHours: HourRow[] }>({
        clinicId,
        businessHours: blocks.map((b) => ({ clinicId, dayOfWeek: b.day, openTime: b.open, closeTime: b.close })),
      });
      const saved = blocksOf(r.businessHours ?? [], clinicId);
      savedBlocksRef.current[clinicId] = saved;
      setBlocks(saved);
      setHoursDirty(false);
      toast('Horarios guardados. La disponibilidad pública ya los usa.');
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(''); }
  }

  function changeClinic(next: string) {
    if (hoursDirty && !confirm('Tienes horarios sin guardar de esta clínica. ¿Cambiar y perderlos?')) return;
    setClinicId(next);
    setBlocks(savedBlocksRef.current[next] ?? blocksOf(data?.hours?.businessHours ?? [], next));
    setHoursDirty(false);
  }
  const mutateBlocks = (next: Block[]) => { setBlocks(next); setHoursDirty(true); };

  const field = (label: string, key: keyof Site, placeholder: string, area = false) => (
    <div>
      <Label htmlFor={`site-${key}`}>{label}</Label>
      {area
        ? <Textarea id={`site-${key}`} value={String(site[key] ?? '')} placeholder={placeholder}
            onChange={(e) => setSite({ ...site, [key]: e.target.value })} />
        : <Input id={`site-${key}`} value={String(site[key] ?? '')} placeholder={placeholder}
            onChange={(e) => setSite({ ...site, [key]: e.target.value })} />}
    </div>
  );
  const colorField = (label: string, key: 'primary' | 'accent' | 'soft', hint: string) => (
    <div>
      <Label htmlFor={`site-color-${key}-hex`}>{label}</Label>
      <div className="flex items-center gap-2">
        <input type="color" aria-label={`${label} (selector)`}
          className="h-11 w-14 shrink-0 cursor-pointer rounded-xl border bg-transparent p-1"
          style={{ borderColor: 'var(--a-border)' }}
          value={HEX.test(String(colors[key] ?? '')) ? String(colors[key]) : COLORS_DEFAULT[key]}
          onChange={(e) => setColor(key, e.target.value)} />
        <Input id={`site-color-${key}-hex`} value={String(colors[key] ?? '')} placeholder={COLORS_DEFAULT[key]}
          onChange={(e) => setColor(key, e.target.value.trim())} />
      </div>
      <p className="a-muted mt-1 text-xs">{hint}</p>
    </div>
  );
  const saveSiteButton = (label: string, text: string) => (
    <Button loading={busy === 'site'} onClick={() => void saveSite(label)}>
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
            Ojo: cualquier botón «Guardar» de datos, hero, doctora, colores o nota guarda <b>toda</b> la configuración del sitio (no solo esa sección) y sincroniza el servicio estrella; horarios, preguntas frecuentes y privacidad se guardan con sus propios botones.
          </Alert>
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            <section className="a-surface rounded-3xl p-6">
              <h2 className="font-serif text-xl">Datos y dirección</h2>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                {field('Nombre del consultorio', 'clinicName', 'Ginecología Integral Gto')}
                {field('Frase corta (tagline)', 'tagline', 'Ginecología Integral Gto · Dra. Blanca Carranza')}
                <div className="sm:col-span-2">{field('Dirección', 'address', 'Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro')}</div>
                {field('Ciudad', 'city', 'Guanajuato, Gto.')}
                <div>
                  <Label htmlFor="site-phone">Teléfono / WhatsApp público</Label>
                  <Input id="site-phone" type="tel" autoComplete="tel" value={String(site.phone ?? '')} placeholder={CONTACT_PHONE}
                    onChange={(ev) => setSite({ ...site, phone: ev.target.value })} />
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
                    onChange={(e) => setSite({ ...site, email: e.target.value })} />
                  <p className="a-muted mt-1 text-xs">
                    Se muestra como contacto en la página. No es el remitente de Resend
                    ni se usa como reply_to (reply_to no se usa hoy; mientras Resend siga
                    sin clave ni dominio verificado no sale correo): para enviar hay que cargar la clave por
                    el flujo seguro y verificar un dominio propio en Resend.
                  </p>
                </div>
                <div className="sm:col-span-2">{field('Enlace de Messenger', 'messengerUrl', 'https://m.me/1121622451045438')}</div>
                <div className="sm:col-span-2">{field('Enlace de mapa (opcional)', 'mapUrl', 'Si queda vacío, la página busca la dirección en Google Maps')}</div>
                <div className="sm:col-span-2">{field('Acerca del consultorio', 'about', 'Presentación del consultorio', true)}</div>
                <div className="sm:col-span-2">{field('Aviso al pie', 'disclaimer', 'Texto al pie de la página', true)}</div>
              </div>
              <div className="mt-5 flex justify-end">{saveSiteButton('Datos del sitio', 'Guardar datos')}</div>
            </section>

            <section className="a-surface rounded-3xl p-6">
              <h2 className="flex items-center gap-2 font-serif text-xl">
                <Star className="a-accent size-5" /> Hero: chequeo $1,200 e inclusiones
              </h2>
              <p className="a-muted mt-1 text-sm">
                Título y subtítulo del hero, precio e inclusiones del servicio estrella.
                Al guardar también se sincroniza el servicio reservable en Servicios.
              </p>
              <div className="mt-4 grid gap-4">
                {field('Título principal (hero)', 'heroTitle', 'Chequeo ginecológico completo por $1,200')}
                {field('Subtítulo principal', 'heroSubtitle', 'Con la Dra. Blanca Carranza… Incluye…', true)}
                <div className="grid gap-4 sm:grid-cols-2">
                  {field('Texto del botón (CTA)', 'heroCta', 'Agenda tu chequeo')}
                  <div>
                    <Label htmlFor="site-featured-price">Precio del chequeo (MXN)</Label>
                    <Input id="site-featured-price" inputMode="decimal" value={pricePesos} placeholder="1,200"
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
                    onChange={(e) => setFeatured({ name: e.target.value })} />
                </div>
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">Qué incluye</span>
                    <Button size="sm" variant="outline"
                      onClick={() => setFeatured({ includes: [...(featured.includes ?? []), ''] })}>
                      <Plus className="size-4" /> Agregar inclusión
                    </Button>
                  </div>
                  <div className="grid gap-2">
                    {(featured.includes ?? []).map((item, i) => (
                      <div key={i} className="flex gap-2">
                        <Input value={item} placeholder="Ej. Papanicolaou" aria-label={`Inclusión ${i + 1}`}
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
              <div className="mt-5 flex justify-end">{saveSiteButton('Hero del chequeo', 'Guardar hero y chequeo')}</div>
            </section>

            <section className="a-surface rounded-3xl p-6">
              <h2 className="flex items-center gap-2 font-serif text-xl">
                <Clock className="a-accent size-5" /> Horarios de consulta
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
                      <Select id="site-clinic" className="!w-auto" value={clinicId}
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
                    {hoursDirty && <Badge tone="gold">Cambios sin guardar</Badge>}
                  </div>
                  <div className="mt-4 space-y-4">
                    {[1, 2, 3, 4, 5, 6, 0].map((day) => {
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
                                <div key={i} className="mt-2 flex items-center gap-2">
                                  <Input type="time" className="!w-32" value={b.open} aria-label={`Apertura ${DAYS[day]}`}
                                    onChange={(e) => mutateBlocks(blocks.map((x, j) => (j === i ? { ...x, open: e.target.value } : x)))} />
                                  <span className="a-muted">a</span>
                                  <Input type="time" className="!w-32" value={b.close} aria-label={`Cierre ${DAYS[day]}`}
                                    onChange={(e) => mutateBlocks(blocks.map((x, j) => (j === i ? { ...x, close: e.target.value } : x)))} />
                                  <Button size="sm" variant="ghost" aria-label={`Quitar bloque de ${DAYS[day]}`}
                                    onClick={() => mutateBlocks(blocks.filter((_, j) => j !== i))}>
                                    <Trash2 className="size-4" />
                                  </Button>
                                </div>
                              ))}
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-4 grid gap-4">
                    {field('Nota de horario para la página', 'hoursNote', 'Consulta de lunes a viernes…', true)}
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
                      <input type="checkbox" className="size-5 accent-[#b76e79]" checked={site.hoursConfirmed === true}
                        onChange={(e) => setSite({ ...site, hoursConfirmed: e.target.checked })} />
                      Horarios confirmados (si se apaga, la página avisa “horarios por confirmar”)
                    </label>
                  </div>
                  <div className="mt-5 flex flex-wrap justify-end gap-2">
                    {saveSiteButton('Nota de horario', 'Guardar nota')}
                    <Button loading={busy === 'hours'} disabled={!hoursDirty} onClick={() => void saveHours()}>
                      <Save className="size-4" /> Guardar horarios
                    </Button>
                  </div>
                </>
              )}
            </section>
          </div>

          <div className="space-y-4">
            <section className="a-surface rounded-3xl p-6">
              <h2 className="font-serif text-xl">Doctora</h2>
              <div className="mt-4 grid gap-4">
                {field('Nombre de la doctora', 'doctorName', 'Dra. Blanca Carranza')}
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
                        onChange={(e) => setDoctorPhotoUrl(e.target.value)} />
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" disabled={!doctorPhotoUrl}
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
              <div className="mt-5 flex justify-end">{saveSiteButton('Datos de la doctora', 'Guardar doctora')}</div>
            </section>

            <section className="a-surface rounded-3xl p-6">
              <h2 className="flex items-center gap-2 font-serif text-xl">
                <Palette className="a-accent size-5" /> Colores rosa / lila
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
                {saveSiteButton('Colores', 'Guardar colores')}
              </div>
            </section>

            <section className="a-surface rounded-3xl p-6">
              <div className="flex items-center justify-between">
                <h2 className="font-serif text-xl">Preguntas frecuentes</h2>
                <Button size="sm" variant="outline" onClick={() => setFaq([...faq, { question: '', answer: '' }])}>
                  <Plus className="size-4" /> Agregar
                </Button>
              </div>
              <div className="mt-4 space-y-4">
                {faq.length === 0 && <p className="a-muted text-sm">Sin preguntas todavía. Agrega la primera con el botón de arriba.</p>}
                {faq.map((f, i) => (
                  <div key={i} className="a-surface2 rounded-2xl p-4">
                    <div className="flex gap-2">
                      <Input value={f.question} placeholder="Pregunta" aria-label={`Pregunta ${i + 1}`}
                        onChange={(e) => setFaq(faq.map((x, j) => (j === i ? { ...x, question: e.target.value } : x)))} />
                      <Button size="sm" variant="ghost" aria-label={`Quitar pregunta ${i + 1}`}
                        onClick={() => setFaq(faq.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
                    </div>
                    <Textarea className="mt-2" value={f.answer} placeholder="Respuesta" aria-label={`Respuesta ${i + 1}`}
                      onChange={(e) => setFaq(faq.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)))} />
                  </div>
                ))}
              </div>
              <div className="mt-5 flex justify-end">
                <Button loading={busy === 'faq'} onClick={() => void saveFaq()}>
                  <Save className="size-4" /> Guardar preguntas
                </Button>
              </div>
            </section>

            <section className="a-surface rounded-3xl p-6">
              <h2 className="font-serif text-xl">Aviso de privacidad</h2>
              <div className="mt-4 grid gap-4">
                <div><Label htmlFor="site-privacy-title">Título</Label>
                  <Input id="site-privacy-title" value={privacy.title ?? ''} onChange={(e) => setPrivacy({ ...privacy, title: e.target.value })} /></div>
                <div><Label htmlFor="site-privacy-body">Texto</Label>
                  <Textarea id="site-privacy-body" className="min-h-36" value={privacy.body ?? ''}
                    onChange={(e) => setPrivacy({ ...privacy, body: e.target.value, text: e.target.value })}
                    placeholder="Sustituir por el aviso real antes de operar con pacientes reales." /></div>
                <div><Label htmlFor="site-privacy-version">Versión</Label>
                  <Input id="site-privacy-version" value={privacy.version ?? ''} onChange={(e) => setPrivacy({ ...privacy, version: e.target.value })} /></div>
              </div>
              <div className="mt-5 flex justify-end">
                <Button loading={busy === 'privacy'} onClick={() => void savePrivacy()}>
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
