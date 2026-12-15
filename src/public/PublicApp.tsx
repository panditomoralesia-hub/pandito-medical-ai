import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  Baby, CalendarCheck2, Check, ChevronDown, Clock, Flower2, GraduationCap, HeartHandshake, Leaf, Mail, MapPin,
  Menu, MessageCircle, Phone, ShieldCheck, Sparkles, Star, Stethoscope, Users, X,
} from 'lucide-react';
import { publicApi, fmtMoney, resolvePublicTenantSlug } from '../lib/api';
import { Button, Card, Badge, Modal, Spinner, Alert, cx } from '../components/ui';
import { normalizeSite, FALLBACK_SITE, DAY_NAMES, fmtHour, phoneHref, whatsappHref, DEMO_DOCTOR_PHOTO, type NormSite } from './data';
import BookingFlow from './BookingFlow';
import ManageView from './ManageView';

// La sección #especialidades en realidad muestra lo que incluye el chequeo:
// la etiqueta dice «Qué incluye» para que la paciente lo entienda al instante.
const NAV = [
  ['#inicio', 'Inicio'], ['#doctora', 'Doctora'], ['#especialidades', 'Qué incluye'],
  ['#servicios', 'Servicios'], ['#ubicacion', 'Ubicación'], ['#faq', 'Preguntas frecuentes'], ['#contacto', 'Contacto'],
] as const;

const INCLUDE_ICONS = [Stethoscope, Baby, ShieldCheck, HeartHandshake, Leaf, Sparkles, Flower2];

// ---------- Colores del sitio (settings.site.colors, editables en SiteEditor) ----------
// Solo se acepta hex estricto #rrggbb; cualquier otro valor (nombre CSS, rgb(),
// url(), texto con ; o }) se descarta y cae a la paleta de la casa: blanco
// cálido, rosa empolvado, beige y dorado suave. Un acento lila/morado del
// flyer viejo se remapea a dorado: la identidad pública ya no usa lila.
interface SiteColors { primary: string; accent: string; soft: string }
const FALLBACK_COLORS: SiteColors = { primary: '#b76e79', accent: '#b08d57', soft: '#f6e8ea' };
const HEX6 = /^#[0-9a-f]{6}$/;
const safeHex = (v: unknown, fallback: string): string => {
  if (typeof v !== 'string') return fallback;
  const hex = v.trim().toLowerCase();
  return HEX6.test(hex) ? hex : fallback;
};
const asRecord = (v: unknown): Record<string, unknown> | null => {
  if (typeof v === 'string') { try { return asRecord(JSON.parse(v)); } catch { return null; } }
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
};
/** Tono HSL 0–360 de un hex #rrggbb (para detectar el lila del flyer). */
const hueOf = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};
/** Violeta/lila (235°–330°) -> dorado suave de la casa. */
const sinLila = (hex: string, fallback: string): string => {
  const h = hueOf(hex);
  return h >= 235 && h <= 330 ? fallback : hex;
};
/** Lee settings.site.colors (objeto o JSON string, como el resto del payload). */
function colorsFromSite(rawSite: unknown): SiteColors {
  const colors = asRecord(asRecord(rawSite)?.colors);
  return {
    primary: sinLila(safeHex(colors?.primary, FALLBACK_COLORS.primary), FALLBACK_COLORS.primary),
    accent: sinLila(safeHex(colors?.accent, FALLBACK_COLORS.accent), FALLBACK_COLORS.accent),
    soft: safeHex(colors?.soft, FALLBACK_COLORS.soft),
  };
}
// Contraste WCAG: el rosa empolvado y el dorado suave no alcanzan AA con
// texto blanco ni como texto chico sobre fondo claro, así que primary/accent
// crudos quedan para decoración (blobs, bordes, degradados) y el texto/botones
// usan variantes oscurecidas hasta 4.5:1 contra blanco y contra soft. soft se
// aclara hasta 4.5:1 contra la tinta (#2b2320).
const rgbOf = (hex: string): [number, number, number] =>
  [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const hexOf = (rgb: number[]): string =>
  `#${rgb.map(v => Math.min(255, Math.max(0, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
const mixHex = (a: string, b: string, t: number): string => {
  const [ra, rb] = [rgbOf(a), rgbOf(b)];
  return hexOf(ra.map((v, i) => v + (rb[i] - v) * t));
};
const luminance = (hex: string): number => {
  const [r, g, b] = rgbOf(hex).map(v => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const strongVariant = (hex: string, softBg: string): string => {
  let c = hex;
  for (let i = 0; i < 40 && (contrast(c, '#ffffff') < 4.5 || contrast(c, softBg) < 4.5); i++)
    c = mixHex(c, '#000000', 0.08);
  return c;
};
const softVariant = (hex: string): string => {
  let c = hex;
  for (let i = 0; i < 40 && contrast(c, '#2b2320') < 4.5; i++) c = mixHex(c, '#ffffff', 0.1);
  return c;
};
/** Variables CSS de la raíz pública; los tintes salen de primary/accent. */
function siteColorVars(colors: SiteColors): CSSProperties {
  const soft = softVariant(colors.soft);
  return {
    '--site-primary': colors.primary,
    '--site-accent': colors.accent,
    '--site-soft': soft,
    '--site-primary-strong': strongVariant(colors.primary, soft),
    '--site-accent-strong': strongVariant(colors.accent, soft),
    '--site-primary-tint': mixHex(colors.primary, '#ffffff', 0.84),
    '--site-accent-tint': mixHex(colors.accent, '#ffffff', 0.82),
  } as CSSProperties;
}

/**
 * Texto con enlaces humanos: una URL o correo que venga en FAQ/disclaimer
 * nunca se imprime crudo; se vuelve enlace con etiqueta legible.
 */
function RichText({ text }: { text: string }): ReactNode {
  const parts = text.split(/(https?:\/\/[^\s)]+|www\.[^\s)]+|[\w.+-]+@[\w-]+\.[\w.]+)/g);
  return <>{parts.map((part, i) => {
    if (/^(https?:\/\/|www\.)/.test(part)) {
      const href = part.startsWith('www.') ? `https://${part}` : part;
      let label = 'Abrir enlace';
      try { label = new URL(href).hostname.replace(/^www\./, ''); } catch { /* etiqueta genérica */ }
      return <a key={i} href={href} target="_blank" rel="noreferrer"
        className="font-semibold text-[var(--site-primary-strong)] underline decoration-[var(--site-accent)] decoration-2 underline-offset-4 hover:decoration-[var(--site-primary-strong)]">{label}</a>;
    }
    if (/^[\w.+-]+@[\w-]+\.[\w.]+$/.test(part))
      return <a key={i} href={`mailto:${part}`}
        className="font-semibold text-[var(--site-primary-strong)] underline decoration-[var(--site-accent)] decoration-2 underline-offset-4 hover:decoration-[var(--site-primary-strong)]">{part}</a>;
    return part;
  })}</>;
}

export default function PublicApp() {
  const manageToken = useMemo(() => {
    const m = location.pathname.match(/^\/manage\/(.+)$/);
    return m ? decodeURIComponent(m[1].replace(/\/+$/, '')) : null;
  }, []);
  if (manageToken) return <ManageView token={manageToken} />;
  return <SitePage />;
}

function SitePage() {
  const [site, setSite] = useState<NormSite | null>(null);
  const [colors, setColors] = useState<SiteColors>(FALLBACK_COLORS);
  const [apiDown, setApiDown] = useState(false);
  const [booking, setBooking] = useState<{ open: boolean; serviceId?: string; direct?: boolean }>({ open: false });
  // Enlace directo (Messenger): /?reservar=1&tenant=<slug>&serviceId=... abre la reserva al cargar.
  const deepLink = useMemo(() => {
    const q = new URLSearchParams(location.search);
    const r = (q.get('reservar') ?? '').toLowerCase();
    return ['1', 'true', 'si', 'sí', 'yes'].includes(r)
      ? { serviceId: q.get('serviceId') ?? q.get('servicio') ?? undefined } : null;
  }, []);
  const deepLinkOpened = useRef(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [faqOpen, setFaqOpen] = useState(0);

  useEffect(() => {
    let alive = true;
    // Slug-agnóstico: en <slug>.recepcionmedica.com manda el hostname
    // (tras la conversión, ginecologia sin depender del default demo);
    // en workers.dev/localhost manda ?tenant= o el default demo, y el
    // servidor cae al único tenant activo si demo ya no existe.
    const tenant = resolvePublicTenantSlug(location.hostname, location.search);
    publicApi.site(tenant)
      .then(r => { if (alive) { setSite(normalizeSite(r)); setColors(colorsFromSite(r?.settings?.site)); } })
      .catch(() => { if (alive) {
        // FALLBACK_SITE es el consultorio demo: solo para tenant demo. Otro
        // tenant con API caída muestra página genérica sin datos ajenos.
        setSite(normalizeSite(tenant === 'demo' ? FALLBACK_SITE : {
          tenant: { id: '', slug: tenant }, settings: { site: null, faq: null, privacy: null },
          services: [], clinics: [], doctors: [], businessHours: [],
        }));
        setColors(FALLBACK_COLORS); setApiDown(true);
      } });
    return () => { alive = false; };
  }, []);

  // Abre el flujo directo en cuanto hay datos (también con apiDown: el modal explica la pausa).
  useEffect(() => {
    if (!site || !deepLink || deepLinkOpened.current) return;
    deepLinkOpened.current = true;
    const valid = deepLink.serviceId && site.services.some(sv => sv.id === deepLink.serviceId)
      ? deepLink.serviceId : site.featured?.id || site.services[0]?.id;
    setBooking({ open: true, serviceId: valid, direct: true });
  }, [site, deepLink]);

  // Microanimación sutil al hacer scroll: las secciones .site-reveal
  // aparecen una vez; sin IntersectionObserver se muestran de inmediato.
  useEffect(() => {
    if (!site) return;
    const els = document.querySelectorAll('.site-reveal');
    if (!('IntersectionObserver' in window)) { els.forEach(e => e.classList.add('is-visible')); return; }
    const io = new IntersectionObserver(entries => entries.forEach(e => {
      if (e.isIntersecting) { e.target.classList.add('is-visible'); io.unobserve(e.target); }
    }), { threshold: 0.1, rootMargin: '0px 0px -40px 0px' });
    els.forEach(e => io.observe(e));
    return () => io.disconnect();
  }, [site]);

  const colorVars = siteColorVars(colors);
  // Carga sin banner DEMO: aún no se conoce tenant.isDemo y un tenant
  // real no debe parpadear como demo. Al cargar, showDemo manda
  // (fail-closed: solo isDemo=false explícito lo retira).
  if (!site) return <div className="min-h-dvh bg-[#fffaf7]" style={colorVars}>
    <main id="contenido" tabIndex={-1}><Spinner label="Cargando consultorio…" className="pt-32" /></main></div>;

  const doctor = site.doctors[0];
  const clinic = site.clinics[0];
  const orderedHours = [...site.hours].sort((a, b) => ((a.day + 6) % 7) - ((b.day + 6) % 7)); // lunes primero, domingo al final
  const hasHours = site.hours.some(h => h.ranges.length > 0);
  const todayDow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Mexico_City', weekday: 'short' }).format(new Date()));
  const openBooking = (serviceId?: string) => setBooking({ open: true, serviceId });
  const closeBooking = () => {
    setBooking({ open: false });
    // Limpia ?reservar/serviceId para que recargar o compartir no reabra el modal.
    const q = new URLSearchParams(location.search);
    if (q.has('reservar') || q.has('serviceId')) {
      q.delete('reservar'); q.delete('serviceId'); q.delete('servicio');
      history.replaceState(null, '', `${location.pathname}${q.toString() ? `?${q}` : ''}${location.hash}`);
    }
  };
  const star = site.services.find(sv => sv.id === site.featured?.id)
    ?? site.services.find(sv => /chequeo/i.test(sv.name)) ?? site.services[0];
  const starPrice = star && star.showPrice ? fmtMoney(star.priceCents) : null;
  const includes = site.featured?.includes.length ? site.featured.includes : [];
  const doctorName = doctor?.name || site.doctorName;
  const doctorTitle = doctor?.title || site.doctorTitle;
  // Lugares del día derivados del horario real (lun 16:40–20:40, 40 min -> 6 lugares).
  const weekday = site.hours.find(h => h.day === 1 && h.ranges.length) ?? site.hours.find(h => h.ranges.length);
  const daySlots: string[] = [];
  if (weekday && star?.duration) {
    const toMin = (t: string) => { const m = t.match(/(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; };
    for (let t = toMin(weekday.ranges[0].open); t + star.duration <= toMin(weekday.ranges[0].close); t += star.duration)
      daySlots.push(fmtHour(`${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`));
  }
  // «Lunes a viernes» solo si los días con consulta son exactamente lun–vie;
  // si el admin cambia los días, no se afirma un horario que ya no es.
  const openDayNums = site.hours.filter(h => h.ranges.length).map(h => h.day).sort((a, b) => a - b).join(',');
  const scheduleLine = !daySlots.length ? ''
    : openDayNums === '1,2,3,4,5'
      ? `Lunes a viernes · primera cita ${daySlots[0]} · última ${daySlots[daySlots.length - 1]}`
      : `Primera cita ${daySlots[0]} · última ${daySlots[daySlots.length - 1]}`;
  const includeCards = includes.length ? includes : site.specialties;
  // Banner/etiquetas DEMO: solo se retiran con tenant.isDemo=false
  // explícito del API (is_demo=0). Ausente o true = demo visible
  // (fail-closed); nunca se inventa un tenant real desde el slug.
  const showDemo = site.isDemo !== false;
  // Tenant real: que el espejo de Google no conste conectado
  // (availabilityDemo) solo matiza la disponibilidad; nunca vuelve demo
  // la página ni niega la confirmación/recordatorios por correo y
  // Messenger, que ya operan. La negación demo solo vive en tenant demo.
  const realTenant = site.isDemo === false;
  // «Inés» es el nombre de la asistente de este consultorio; en otro
  // tenant no se le atribuye ese nombre.
  const esGinecologiaIntegral = /ginecolog[ií]a integral/i.test(site.clinicName);

  // Sin skip-link propio: el shell (App.tsx) ya monta el único
  // "Saltar al contenido" hacia #contenido; duplicarlo confunde al teclado.
  return <div className="min-h-dvh overflow-x-clip bg-[#fffaf7] text-ink antialiased" style={colorVars}>
    {showDemo && <DemoBanner clinicName={site.clinicName} />}
    <style>{`
      @keyframes floaty{0%,100%{transform:translateY(0) rotate(0deg)}50%{transform:translateY(-12px) rotate(4deg)}}
      @keyframes spinSlow{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
      @keyframes fadeUp{from{opacity:0;transform:translateY(20px)}to{opacity:1;transform:none}}
      @keyframes shimmer{from{background-position:-200% 0}to{background-position:200% 0}}
      .fade-up{animation:fadeUp .8s cubic-bezier(.22,1,.36,1) both}
      .fade-up-2{animation:fadeUp .8s .12s cubic-bezier(.22,1,.36,1) both}
      .fade-up-3{animation:fadeUp .8s .24s cubic-bezier(.22,1,.36,1) both}
      .spin-slow{animation:spinSlow 46s linear infinite}
      @media (prefers-reduced-motion: reduce){.fade-up,.fade-up-2,.fade-up-3,.floaty-anim,.spin-slow{animation:none!important}*,*::before,*::after{transition-duration:.01ms!important;scroll-behavior:auto!important}}
      /* Outline dorado: borde accent-strong pleno (la variante -strong ya
         garantiza ≥4.5:1 contra blanco/soft). */
      .site-btn-outline{border-color:var(--site-accent-strong);color:var(--site-accent-strong);background-color:rgb(255 255 255/.65)}
      .site-btn-outline:hover{background-color:var(--site-accent-tint)}
      .site-badge-accent{background-color:var(--site-accent-tint);color:var(--site-accent-strong);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--site-accent) 45%,transparent)}
      .site-link:hover{color:var(--site-primary-strong)}
      .site-card-hover:hover{box-shadow:0 24px 50px -24px color-mix(in srgb,var(--site-primary) 60%,transparent)}
      .site-hero-card{box-shadow:0 34px 74px -32px color-mix(in srgb,var(--site-accent) 65%,transparent)}
      .site-cta{background-image:linear-gradient(135deg,var(--site-primary-strong),var(--site-accent-strong));box-shadow:0 35px 80px -35px color-mix(in srgb,var(--site-primary) 70%,transparent)}
      .site-faq-open{border-color:color-mix(in srgb,var(--site-accent) 55%,transparent);box-shadow:0 12px 32px -18px color-mix(in srgb,var(--site-accent) 65%,transparent)}
      .site-pattern{background-image:radial-gradient(color-mix(in srgb,var(--site-accent) 22%,transparent) 1px,transparent 1.4px);background-size:22px 22px;mask-image:linear-gradient(to bottom,black,transparent 78%)}
      .site-arch{border-radius:999px 999px 30px 30px}
      .site-gold-line{background:linear-gradient(90deg,transparent,#c9a86a,transparent)}
      .site-price{background-image:linear-gradient(100deg,var(--site-primary-strong) 20%,var(--site-accent-strong) 50%,var(--site-primary-strong) 80%);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:shimmer 7s ease-in-out infinite}
      @media (prefers-reduced-motion: reduce){.site-price{animation:none}}
    `}</style>

    {/* ---------- Header ---------- */}
    <header className="sticky top-0 z-50 border-b border-[#eeddc9]/80 bg-[#fffaf7]/92 backdrop-blur-md">
      <div className="mx-auto flex h-[68px] max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
        <a href="#inicio" className="flex min-h-11 min-w-0 shrink-0 items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-t-full rounded-b-2xl bg-gradient-to-br from-[var(--site-primary-tint)] to-[var(--site-accent-tint)] text-[var(--site-primary-strong)] ring-1 ring-gold-soft/50"><Flower2 className="size-6" /></span>
          <span className="min-w-0">
            <span className="block font-serif text-[19px] font-semibold leading-[1.1] tracking-tight [overflow-wrap:anywhere] sm:whitespace-nowrap sm:text-[21px]">{site.clinicName}</span>
            <span className="hidden truncate text-xs tracking-wide text-ink/75 sm:block lg:hidden">{site.tagline}</span>
          </span>
        </a>
        <nav className="hidden items-center gap-4 xl:gap-6 lg:flex" aria-label="Principal">
          {NAV.map(([href, label], i) => <a key={href} href={href} className={cx('min-h-11 items-center whitespace-nowrap py-2 text-[12px] font-semibold uppercase tracking-[.07em] text-ink/75 transition site-link xl:text-[13px]', i === 0 ? 'hidden xl:inline-flex' : 'inline-flex')}>{label}</a>)}
        </nav>
        <div className="flex shrink-0 items-center gap-2">
          {site.whatsapp && <a href={whatsappHref(site.whatsapp)} target="_blank" rel="noreferrer" aria-label={`WhatsApp del consultorio: ${site.whatsapp}`}
            className="grid size-11 place-items-center rounded-full border border-[var(--site-accent)] bg-white/80 text-[var(--site-accent-strong)] transition hover:bg-[var(--site-accent-tint)] sm:hidden"><MessageCircle className="size-5" /></a>}
          <span className="hidden sm:inline-flex"><Button className="site-cta-btn" disabled={apiDown} onClick={() => openBooking(star?.id)}><CalendarCheck2 className="size-4 shrink-0" /> Agenda tu cita</Button></span>
          <button className="grid size-11 cursor-pointer place-items-center rounded-full bg-[var(--site-primary-tint)] text-[var(--site-primary-strong)] lg:hidden"
            aria-label={menuOpen ? 'Cerrar menú' : 'Abrir menú'} aria-expanded={menuOpen} aria-controls="menu-movil" onClick={() => setMenuOpen(!menuOpen)}>
            {menuOpen ? <X className="size-5" /> : <Menu className="size-5" />}</button>
        </div>
      </div>
      {menuOpen && <nav id="menu-movil" className="border-t border-[#eeddc9] bg-[#fffaf7] px-4 py-3 lg:hidden" aria-label="Menú móvil">
        {NAV.map(([href, label]) => <a key={href} href={href} onClick={() => setMenuOpen(false)}
          className="block rounded-2xl px-4 py-3 font-medium text-ink/80 transition hover:bg-[var(--site-soft)]">{label}</a>)}
        <Button className="site-cta-btn mt-2 w-full" size="lg" disabled={apiDown} onClick={() => { setMenuOpen(false); openBooking(star?.id); }}>
          <CalendarCheck2 className="size-5 shrink-0" /> Agenda tu cita</Button>
      </nav>}
    </header>

    {apiDown && <div className="mx-auto max-w-6xl px-4 pt-4 sm:px-6">
      <Alert tone="info"><strong>Agenda no disponible por el momento:</strong> el servicio de citas no respondió, así que la reserva en línea está desactivada. Puedes explorar la página e intentarlo de nuevo en unos minutos.</Alert></div>}

    {/* Solo las secciones van en el landmark principal: header y footer fuera. */}
    <main id="contenido" tabIndex={-1}>
    {/* ---------- Hero / Inicio: qué es, cuánto, dónde, cuándo y a reservar ---------- */}
    <section id="inicio" className="relative">
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-32 -right-32 size-[480px] rounded-full bg-[var(--site-accent-tint)] opacity-80 blur-3xl" />
        <div className="absolute top-64 -left-40 size-[420px] rounded-full bg-[var(--site-primary-tint)] opacity-80 blur-3xl" />
        <div className="absolute bottom-0 right-1/3 size-[300px] rounded-full bg-[var(--site-soft)] blur-3xl" />
        <div className="site-pattern absolute inset-x-0 top-0 h-[420px] opacity-50" />
        <svg className="floaty-anim absolute right-[5%] top-12 hidden text-[var(--site-accent)] opacity-60 md:block" width="110" height="110" viewBox="0 0 100 100" fill="none" style={{ animation: 'floaty 7s ease-in-out infinite' }}>
          <circle cx="50" cy="50" r="46" stroke="currentColor" strokeDasharray="3 6" /><circle cx="50" cy="50" r="30" stroke="currentColor" opacity=".6" />
          <path d="M50 28c6 8 6 14 0 22-6-8-6-14 0-22Zm0 44c-6-8-6-14 0-22 6 8 6 14 0 22ZM28 50c8-6 14-6 22 0-8 6-14 6-22 0Zm44 0c-8 6-14 6-22 0 8-6 14-6 22 0Z" fill="currentColor" opacity=".55" />
        </svg>
      </div>
      <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 pb-14 pt-8 sm:px-6 lg:grid-cols-[1.1fr_.9fr] lg:gap-14 lg:pb-20 lg:pt-16">
        <div>
          <p className="fade-up flex flex-wrap items-center gap-2">
            <Badge tone="gold" className="site-badge-accent"><Star className="size-3.5" /> Servicio estrella</Badge>
            <span className="text-xs font-bold uppercase tracking-[.18em] text-[var(--site-accent-strong)]">{site.clinicName}{clinic?.city ? ` · ${clinic.city}` : ''}</span>
          </p>
          <h1 className="fade-up-2 mt-4 font-serif text-[46px] font-semibold leading-[1.02] tracking-tight [text-wrap:balance] sm:text-6xl lg:text-[68px]">
            {star ? star.name : site.heroTitle}
          </h1>
          {starPrice && <p className="fade-up-2 mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="site-price font-serif text-[54px] font-bold leading-none sm:text-7xl">{starPrice}</span>
            <span className="text-sm font-bold uppercase tracking-[.14em] text-[var(--site-accent-strong)]">MXN · precio permanente</span>
            {star?.duration && <span className="rounded-full border border-[var(--site-accent)] bg-white/80 px-3 py-1 text-sm font-semibold text-ink/80">{star.duration} minutos, una sola cita</span>}
          </p>}
          <p className="fade-up-3 mt-4 max-w-xl text-lg leading-relaxed text-ink/80">
            {doctorName ? <>Con la <strong className="font-semibold text-ink">{doctorName}</strong>{doctorTitle ? ` (${doctorTitle})` : ''}. </> : ''}
            Todo tu chequeo en una sola cita: elige tu horario en línea en unos pasos, sin filas y sin llamadas.
          </p>
          <div className="fade-up-3 mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Button size="lg" className="site-cta-btn w-full text-base shadow-[0_18px_36px_-14px_color-mix(in_srgb,var(--site-primary)_70%,transparent)] sm:w-auto" disabled={apiDown} onClick={() => openBooking(star?.id)}>
              <CalendarCheck2 className="size-5 shrink-0" /> {site.heroCta || 'Agenda tu cita'}{starPrice ? ` · ${starPrice}` : ''}</Button>
            {site.messengerUrl
              ? <a href={site.messengerUrl} target="_blank" rel="noreferrer"
                  className="site-btn-outline site-cta-btn inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full border px-7 font-semibold transition sm:w-auto">
                  <MessageCircle className="size-5 shrink-0" /> Preguntar por Messenger</a>
              : <Button size="lg" variant="outline" className="site-btn-outline site-cta-btn w-full sm:w-auto" onClick={() => document.getElementById('servicios')?.scrollIntoView({
                    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
                  })}>Ver servicios</Button>}
          </div>
          <ul className="fade-up-3 mt-6 grid gap-2.5 border-y border-[#eeddc9] py-4 text-[15px] font-medium text-ink/85 sm:grid-cols-2">
            {scheduleLine && <li className="flex items-start gap-2"><Clock className="mt-0.5 size-4.5 shrink-0 text-[var(--site-accent-strong)]" />{scheduleLine}</li>}
            {daySlots.length > 0 && star?.duration && <li className="flex items-start gap-2"><Users className="mt-0.5 size-4.5 shrink-0 text-[var(--site-accent-strong)]" />{daySlots.length} lugares al día · {star.duration} min c/u</li>}
            {site.address && <li className="flex items-start gap-2 sm:col-span-2"><MapPin className="mt-0.5 size-4.5 shrink-0 text-[var(--site-primary-strong)]" />{site.address}</li>}
          </ul>
          {includes.length > 0 && <div className="fade-up-3 mt-6 max-w-xl rounded-[26px] border border-[#ecdcc9] bg-gradient-to-br from-white/95 to-[#f7efe3]/95 p-5 shadow-[0_18px_40px_-28px_rgba(140,100,60,.55)]">
            <p className="flex items-center gap-3 text-xs font-bold uppercase tracking-[.22em] text-[var(--site-accent-strong)]">Incluye<span aria-hidden className="site-gold-line h-px flex-1" /></p>
            <ul className="mt-3 grid gap-x-5 gap-y-2 min-[380px]:grid-cols-2">
              {includes.map(inc => <li key={inc} className="flex items-start gap-2 text-[15px] leading-snug text-ink/85">
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[var(--site-primary-tint)] to-[var(--site-accent-tint)] text-[var(--site-accent-strong)]"><Check className="size-3.5" /></span>{inc}</li>)}
            </ul>
          </div>}
          <ul className="fade-up-3 mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium text-ink/80">
            {['Precio permanente, sin sorpresas', 'Al confirmar ves tu código de cita en pantalla', 'Cancela o reagenda con tu enlace seguro'].map(t =>
              <li key={t} className="flex items-center gap-1.5"><ShieldCheck className="size-4 shrink-0 text-[var(--site-accent-strong)]" />{t}</li>)}
          </ul>
          {site.whatsapp && <p className="fade-up-3 mt-4"><a href={whatsappHref(site.whatsapp)} target="_blank" rel="noreferrer" aria-label={`WhatsApp del consultorio: ${site.whatsapp}`}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--site-accent)] bg-white/85 px-4 py-2 text-sm font-semibold text-ink/85 transition hover:bg-white"><MessageCircle className="size-4 shrink-0 text-[var(--site-accent-strong)]" />WhatsApp {site.whatsapp}</a></p>}
          {site.availabilityDemo !== false && <p className="fade-up-3 mt-4 max-w-xl rounded-2xl border border-[var(--site-accent-tint)] bg-white/85 px-4 py-3 text-[13px] leading-relaxed text-ink/80" role="note">
            {realTenant ? <>
              <strong className="font-semibold text-[var(--site-accent-strong)]">Disponibilidad en línea:</strong>{' '}
              puede no reflejar citas agendadas fuera de esta página, así que el horario que elijas queda sujeto a
              confirmación del consultorio. Tu confirmación y tus recordatorios te llegan por correo y por Messenger
              cuando ese canal está vinculado.
            </> : <>
              <strong className="font-semibold text-[var(--site-accent-strong)]">Disponibilidad de ejemplo (demo):</strong>{' '}
              los horarios mostrados aún no reflejan las citas ya agendadas en el consultorio. La disponibilidad real se
              mostrará al conectar el espejo de Google Calendar; mientras tanto, el horario que elijas quedará sujeto a confirmación.
            </>}
          </p>}
          {site.disclaimer && <p className="fade-up-3 mt-4 max-w-xl text-[13px] leading-relaxed text-ink/75 [overflow-wrap:anywhere]"><RichText text={site.disclaimer} /></p>}
        </div>

        <div className="fade-up-2 relative mx-auto w-full max-w-md">
          <div aria-hidden className="absolute -inset-3 rounded-[46px] bg-gradient-to-br from-[var(--site-primary-tint)] via-[var(--site-accent-tint)] to-[var(--site-soft)] opacity-90 blur-[2px]" />
          <svg aria-hidden className="spin-slow absolute -right-8 -top-8 size-28 text-[var(--site-accent)] opacity-50" viewBox="0 0 100 100" fill="none">
            <circle cx="50" cy="50" r="47" stroke="currentColor" strokeDasharray="2 7" strokeWidth="1.6" />
          </svg>
          <div className="relative overflow-hidden rounded-[42px] border border-white/70 site-hero-card bg-gradient-to-br from-[var(--site-soft)] via-white to-[var(--site-accent-tint)] p-6 sm:p-8">
            <div aria-hidden className="absolute -right-10 -top-10 size-36 rounded-full bg-[var(--site-accent-tint)] opacity-70 blur-2xl" />
            <div className="relative">
              <DoctorPhoto photoUrl={site.doctorPhotoUrl} doctorName={doctorName} />
              <p className="mt-5 text-center font-serif text-[30px] font-semibold leading-tight">{doctorName || 'Tu doctora'}</p>
              {doctorTitle && <p className="mt-1 text-center text-sm font-semibold uppercase tracking-[.14em] text-[var(--site-accent-strong)]">{doctorTitle} · {site.clinicName}</p>}
              <div className="mx-auto mt-5 h-px w-24 bg-gradient-to-r from-transparent via-gold-soft to-transparent" />
              {scheduleLine && <div className="mt-5 rounded-3xl border border-[var(--site-accent-tint)] bg-white/85 p-4">
                <p className="flex items-center justify-center gap-1.5 text-center text-sm font-semibold text-[var(--site-accent-strong)]"><Clock className="size-4 shrink-0" /> {scheduleLine}</p>
                <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                  {daySlots.map(t => <span key={t} className="rounded-full bg-[var(--site-accent-tint)] px-2.5 py-1 text-[13px] font-semibold text-[var(--site-accent-strong)]">{t}</span>)}
                </div>
                <p className="mt-2.5 text-center text-[13px] text-ink/75">{daySlots.length} lugares al día{star?.duration ? ` · chequeo de ${star.duration} minutos` : ''}</p>
              </div>}
              {site.address && <p className="mt-4 flex items-start justify-center gap-1.5 text-center text-sm leading-relaxed text-ink/80">
                <MapPin className="mt-0.5 size-4 shrink-0 text-[var(--site-primary-strong)]" />{site.address}</p>}
              <Button className="site-cta-btn mt-6 w-full text-base" size="lg" disabled={apiDown} onClick={() => openBooking(star?.id)}>
                Reservar mi lugar{starPrice ? ` · ${starPrice}` : ''}</Button>
              {apiDown && <p className="mt-3 text-center text-sm text-ink/80">Agenda en línea no disponible por el momento.</p>}
            </div>
          </div>
        </div>
      </div>
    </section>

    {/* ---------- Cómo funciona ---------- */}
    <section aria-label="Cómo agendar tu cita" className="relative border-y border-[#eeddc9] bg-white/70 py-10">
      <div className="site-reveal mx-auto grid max-w-6xl gap-6 px-4 sm:grid-cols-3 sm:px-6">
        {[
          ['1', 'Elige tu horario', scheduleLine || 'Consulta los horarios disponibles en línea.'],
          ['2', 'Deja tus datos', 'Nombre y contacto, sin crear cuenta.'],
          ['3', 'Recibe tu código de cita', `Al confirmar lo ves en pantalla, con tu enlace seguro para cancelar o reagendar.${realTenant ? ' Tu confirmación y tus recordatorios te llegan por correo y por Messenger cuando ese canal está vinculado.' : site.availabilityDemo !== false ? ' Mientras la disponibilidad sea de ejemplo, los avisos por correo o Messenger están en prueba y aún no se envían.' : ''}`],
        ].map(([n, t, d]) => <div key={n} className="flex gap-4">
          <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-t-full rounded-b-2xl border border-[#e7d3ae] bg-gradient-to-br from-white to-[#f7efe3] font-serif text-[22px] font-semibold italic text-[var(--site-primary-strong)] shadow-sm">{n}</span>
          <span><span className="block font-serif text-[22px] font-semibold leading-snug">{t}</span>
          <span className="mt-1 block leading-relaxed text-ink/80">{d}</span></span>
        </div>)}
      </div>
    </section>

    {/* ---------- Doctora + Formación ---------- */}
    <section id="doctora" className="scroll-mt-24 bg-white/60 py-16 sm:py-20">
      <div className="site-reveal mx-auto grid max-w-6xl gap-12 px-4 sm:px-6 lg:grid-cols-2">
        <div>
          <SectionHead eyebrow="Conócela" title={doctorName ? `Hola, soy ${doctorName}` : 'Tu doctora'} />
          <p className="site-dropcap mt-5 text-lg leading-relaxed text-ink/80">{site.about || 'Información por confirmar.'}</p>
          {doctorTitle && <p className="mt-4 flex items-center gap-2 font-semibold text-[var(--site-accent-strong)]"><Stethoscope className="size-5 shrink-0" /> {doctorTitle} · {site.clinicName}</p>}
          <Button className="site-cta-btn mt-7" variant="secondary" disabled={apiDown} onClick={() => openBooking(star?.id)}>Agendar consulta con ella</Button>
        </div>
        <div>
          <SectionHead eyebrow="Trayectoria" title="Formación y credenciales" />
          {site.education.length ? <ul className="mt-6 space-y-3">
            {site.education.map((e, i) => <li key={i} className="flex items-start gap-3 rounded-3xl border border-[#eeddc9] bg-[#fffaf7] p-4">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--site-primary-tint)] text-[var(--site-primary-strong)]"><GraduationCap className="size-5" /></span>
              <span className="leading-relaxed text-ink/85">{e}</span></li>)}
          </ul> : <p className="mt-5 leading-relaxed text-ink/80">Cédula profesional y formación: información por confirmar. No publicamos credenciales sin verificar.</p>}
        </div>
      </div>
    </section>

    {/* ---------- Qué incluye el chequeo (antes «Especialidades») ---------- */}
    <section id="especialidades" className="scroll-mt-24 py-16 sm:py-20">
      <div className="site-reveal mx-auto max-w-6xl px-4 sm:px-6">
        <SectionHead center eyebrow={star?.duration ? `Todo en una sola cita de ${star.duration} minutos` : 'Todo en una sola cita'} title="Qué incluye tu chequeo" />
        {includeCards.length === 0
          ? <div className="mx-auto mt-10 max-w-xl text-center"><p className="text-ink/80">Lo que incluye el chequeo: información por confirmar.</p>
            <Button className="site-cta-btn mt-4" variant="secondary" disabled={apiDown} onClick={() => openBooking(star?.id)}>Agendar el chequeo</Button></div>
          : <>
            <div className="mt-10 grid gap-4 min-[480px]:grid-cols-2 lg:grid-cols-3">
              {includeCards.map((s, i) => { const Icon = INCLUDE_ICONS[i % INCLUDE_ICONS.length]; return (
                <Card key={s} className="group p-6 transition duration-300 motion-safe:hover:-translate-y-1 site-card-hover">
                  <span className="grid size-12 place-items-center rounded-t-full rounded-b-2xl bg-gradient-to-br from-[var(--site-primary-tint)] to-[var(--site-accent-tint)] text-[var(--site-primary-strong)] ring-1 ring-gold-soft/40 transition motion-safe:group-hover:scale-110"><Icon className="size-6" /></span>
                  <h3 className="mt-4 font-serif text-[24px] font-semibold leading-snug">{s}</h3>
                  <p className="mt-1 flex items-center gap-1.5 text-sm font-medium text-ink/80"><Check className="size-4 shrink-0 text-[var(--site-accent-strong)]" /> Incluido en tu chequeo{starPrice ? ` de ${starPrice}` : ''}</p>
                </Card>); })}
            </div>
            <div className="mt-8 text-center">
              <Button size="lg" className="site-cta-btn w-full text-base sm:w-auto" disabled={apiDown} onClick={() => openBooking(star?.id)}>
                <CalendarCheck2 className="size-5 shrink-0" /> {site.heroCta || 'Agenda tu cita'}{starPrice ? ` · ${starPrice} MXN` : ''}</Button>
            </div>
          </>}
      </div>
    </section>

    {/* ---------- Servicios ---------- */}
    <section id="servicios" className="scroll-mt-24 bg-gradient-to-b from-[var(--site-soft)] to-[#fffaf7] py-16 sm:py-20">
      <div className="site-reveal mx-auto max-w-6xl px-4 sm:px-6">
        <SectionHead center eyebrow="Consulta y estudios" title="Servicios" />
        <p className="mx-auto mt-3 max-w-xl text-center text-ink/80">Elige un servicio y reserva tu horario en línea. El precio que ves es el precio permanente del chequeo.</p>
        {site.services.length === 0
          ? <div className="mt-10 text-center"><p className="text-ink/80">Servicios: información por confirmar.</p>
              <p className="mt-4 flex flex-wrap justify-center gap-2 text-sm">
                {site.phone && <a className="inline-flex min-h-11 items-center rounded-full border border-[var(--site-accent)] bg-white/85 px-4 font-semibold text-[var(--site-accent-strong)]" href={phoneHref(site.phone)}>Llamar {site.phone}</a>}
                {site.whatsapp && <a className="inline-flex min-h-11 items-center rounded-full border border-[var(--site-accent)] bg-white/85 px-4 font-semibold text-[var(--site-accent-strong)]" href={whatsappHref(site.whatsapp)} target="_blank" rel="noreferrer">WhatsApp {site.whatsapp}</a>}
                {site.email && <a className="inline-flex min-h-11 items-center break-all rounded-full border border-[var(--site-accent)] bg-white/85 px-4 font-semibold text-[var(--site-accent-strong)]" href={`mailto:${site.email}`}>{site.email}</a>}
              </p></div>
          : <div className="mt-10 grid gap-5 sm:grid-cols-2">
              {[...site.services].sort((a, b) => (b.id === star?.id ? 1 : 0) - (a.id === star?.id ? 1 : 0)).map(s => s.id === star?.id
                ? <div key={s.id} className="rounded-[28px] site-hero-card bg-gradient-to-br from-[var(--site-primary)] via-[var(--site-accent)] to-gold-soft p-[1.5px] sm:col-span-2">
                    <div className="flex h-full flex-col rounded-[27px] bg-gradient-to-br from-white via-[#fffaf7] to-[var(--site-accent-tint)] p-6 sm:p-9">
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div>
                          <Badge tone="gold" className="site-badge-accent"><Star className="size-3.5" /> Servicio estrella · el más pedido</Badge>
                          <h3 className="mt-3 font-serif text-[34px] font-semibold leading-tight sm:text-[42px]">{s.name}</h3>
                          {doctorName && <p className="mt-1.5 font-semibold text-[var(--site-accent-strong)]">Con la {doctorName}{doctorTitle ? ` · ${doctorTitle}` : ''}</p>}
                        </div>
                        {starPrice && <p className="text-right"><span className="site-price block font-serif text-[46px] font-bold leading-none">{starPrice}</span>
                          <span className="text-sm font-semibold text-ink/80">MXN · precio permanente</span></p>}
                      </div>
                      {includes.length > 0
                        ? <ul className="mt-6 grid gap-x-8 gap-y-2.5 min-[480px]:grid-cols-2">
                            {includes.map(inc => <li key={inc} className="flex items-start gap-2.5 text-ink/85">
                              <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[var(--site-primary-tint)] to-[var(--site-accent-tint)] text-[var(--site-accent-strong)]"><Check className="size-3.5" /></span>{inc}</li>)}
                          </ul>
                        : s.description && <p className="mt-4 leading-relaxed text-ink/80">{s.description}</p>}
                      <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-medium text-ink/85">
                          {s.duration && <span className="flex items-center gap-1.5"><Clock className="size-4 shrink-0 text-[var(--site-accent-strong)]" />{s.duration} minutos</span>}
                          {scheduleLine && <span>{scheduleLine}</span>}
                        </p>
                        <Button size="lg" className="site-cta-btn w-full shrink-0 text-base sm:w-auto" disabled={apiDown} onClick={() => openBooking(s.id)}>
                          <CalendarCheck2 className="size-5 shrink-0" /> {site.heroCta || 'Agendar este servicio'}</Button>
                      </div>
                      {site.disclaimer && <p className="mt-4 text-[13px] leading-relaxed text-ink/75"><RichText text={site.disclaimer} /></p>}
                    </div>
                  </div>
                : <Card key={s.id} className="flex flex-col p-7 transition duration-300 motion-safe:hover:-translate-y-1 site-card-hover">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="font-serif text-[26px] font-semibold leading-snug">{s.name}</h3>
                  {s.showPrice && fmtMoney(s.priceCents) && <Badge tone="gold" className="shrink-0 text-sm">{fmtMoney(s.priceCents)}</Badge>}
                </div>
                {s.description && <p className="mt-2 flex-1 leading-relaxed text-ink/80">{s.description}</p>}
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                  {s.duration ? <span className="flex items-center gap-1.5 text-sm font-semibold text-[var(--site-primary-strong)]"><Clock className="size-4 shrink-0" /> {s.duration} min aprox.</span> : <span />}
                  <Button size="sm" className="site-cta-btn" disabled={apiDown} onClick={() => openBooking(s.id)}>Agendar este servicio</Button>
                </div>
              </Card>)}
            </div>}
      </div>
    </section>

    {/* ---------- Ubicación + Horarios (sin mapa falso: dirección real) ---------- */}
    <section id="ubicacion" className="scroll-mt-24 py-16 sm:py-20">
      <div className="site-reveal mx-auto grid max-w-6xl gap-6 px-4 sm:px-6 lg:grid-cols-2">
        <Card className="overflow-hidden">
          <div aria-hidden className="relative h-44 overflow-hidden bg-gradient-to-br from-[var(--site-primary-tint)] via-[var(--site-soft)] to-[var(--site-accent-tint)]">
            <svg className="absolute left-1/2 top-1/2 h-56 w-56 -translate-x-1/2 -translate-y-1/2 text-[var(--site-accent)] opacity-45" viewBox="0 0 100 100" fill="none">
              <path d="M18 92V48a32 32 0 0 1 64 0v44" stroke="currentColor" strokeWidth="1.4" />
              <path d="M28 92V50a22 22 0 0 1 44 0v42" stroke="currentColor" strokeWidth="1.2" opacity=".7" />
              <path d="M38 92V52a12 12 0 0 1 24 0v40" stroke="currentColor" strokeWidth="1.1" opacity=".5" />
              <path d="M50 24c4 5.5 4 9.5 0 15-4-5.5-4-9.5 0-15Zm0 30c-4-5.5-4-9.5 0-15 4 5.5 4 9.5 0 15ZM35 39c5.5-4 9.5-4 15 0-5.5 4-9.5 4-15 0Zm30 0c-5.5 4-9.5 4-15 0 5.5-4 9.5-4 15 0Z" fill="currentColor" opacity=".6" />
            </svg>
            <span className="absolute left-1/2 top-1/2 grid size-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-t-full rounded-b-3xl bg-white/90 text-[var(--site-primary-strong)] shadow-[0_16px_34px_-14px_color-mix(in_srgb,var(--site-primary)_65%,transparent)] ring-1 ring-[var(--site-accent)]">
              <MapPin className="size-8" /></span>
          </div>
          <div className="p-7">
            <SectionHead eyebrow="Visítanos" title="Ubicación" />
            <p className="mt-4 flex items-start gap-2 text-lg leading-relaxed text-ink/85"><MapPin className="mt-1 size-5 shrink-0 text-[var(--site-primary-strong)]" />
              <span>{site.address ? <>{clinic?.name ? <><span className="font-serif text-[22px] font-semibold">{clinic.name}</span><br /></> : ''}{site.address}</> : 'Dirección por confirmar'}</span></p>
            <div className="mt-6 flex flex-wrap gap-3">
              {site.address && <Button variant="outline" className="site-btn-outline site-cta-btn" onClick={() => {
                const url = site.mapUrl || clinic?.mapUrl || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(site.address)}`;
                window.open(url, '_blank', 'noopener,noreferrer');
              }}><MapPin className="size-4 shrink-0" /> Cómo llegar</Button>}
              <Button className="site-cta-btn" disabled={apiDown} onClick={() => openBooking(star?.id)}>Agenda tu cita</Button>
            </div>
          </div>
        </Card>
        <Card className="p-7">
          <SectionHead eyebrow="Atención" title="Horarios" />
          {!site.hoursConfirmed && <p className="mt-3"><Badge tone="gold">Horarios por confirmar</Badge></p>}
          {scheduleLine && <div className="mt-4 rounded-2xl border border-[var(--site-accent-tint)] bg-[var(--site-soft)] px-4 py-3">
            <p className="font-semibold text-[var(--site-accent-strong)]">{scheduleLine}</p>
            <p className="mt-0.5 text-sm text-ink/80">{daySlots.length} lugares al día{star?.duration ? ` de ${star.duration} minutos` : ''}: {daySlots.join(' · ')}</p>
          </div>}
          {hasHours ? <ul className="mt-5 divide-y divide-[#f3e6de]">
            {orderedHours.map(h => <li key={h.day} className={cx('flex items-center justify-between gap-4 py-3', h.day === todayDow && 'font-semibold text-[var(--site-primary-strong)]')}>
              <span className="flex items-center gap-2">{DAY_NAMES[h.day % 7]}{h.day === todayDow && <Badge>Hoy</Badge>}</span>
              <span className={cx('text-right', h.closed && 'text-ink/75')}>{h.closed ? 'Cerrado' : h.ranges.map(r => `${fmtHour(r.open)} – ${fmtHour(r.close)}`).join('  ·  ')}</span>
            </li>)}
          </ul> : <p className="mt-5 text-ink/80">Horarios por confirmar.</p>}
          {daySlots.length > 0 && weekday && <p className="mt-3 text-sm text-ink/80">La última cita inicia a las {daySlots[daySlots.length - 1]} y termina a las {fmtHour(weekday.ranges[0].close)}.</p>}
          <p className="mt-4 flex items-center gap-2 text-sm text-ink/80"><Clock className="size-4 shrink-0 text-[var(--site-primary-strong)]" /> Puedes iniciar tu reserva en línea a cualquier hora; la consulta es en el horario de arriba.</p>
        </Card>
      </div>
    </section>

    {/* ---------- FAQ ---------- */}
    <section id="faq" className="scroll-mt-24 bg-white/60 py-16 sm:py-20">
      <div className="site-reveal mx-auto max-w-3xl px-4 sm:px-6">
        <SectionHead center eyebrow="Resolvemos tus dudas" title="Preguntas frecuentes" />
        {site.faq.length === 0 && <div className="mt-10 text-center"><p className="text-ink/80">Preguntas frecuentes: información por confirmar.</p>
          <a className="mt-3 inline-flex min-h-11 items-center font-semibold text-[var(--site-primary-strong)] hover:underline" href="#contacto">Ir a contacto</a></div>}
        <div className="mt-10 space-y-3">
          {site.faq.map((f, i) => {
            const open = faqOpen === i;
            return <div key={i} className={cx('overflow-hidden rounded-3xl border transition', open ? 'site-faq-open bg-white' : 'border-[#eeddc9] bg-[#fffaf7]')}>
              <button className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-4 px-6 py-5 text-left" aria-expanded={open}
                aria-controls={`faq-panel-${i}`} id={`faq-boton-${i}`}
                onClick={() => setFaqOpen(open ? -1 : i)}>
                <span className="font-serif text-[21px] font-semibold leading-snug">{f.question}</span>
                <ChevronDown className={cx('size-5 shrink-0 text-[var(--site-primary-strong)] transition-transform duration-300', open && 'rotate-180')} />
              </button>
              <div id={`faq-panel-${i}`} role="region" aria-labelledby={`faq-boton-${i}`}
                className="grid transition-all duration-300" style={{ gridTemplateRows: open ? '1fr' : '0fr', visibility: open ? 'visible' : 'hidden' }}>
                <div className="overflow-hidden"><p className="px-6 pb-6 leading-relaxed text-ink/85 [overflow-wrap:anywhere]"><RichText text={f.answer} /></p></div>
              </div>
            </div>;
          })}
        </div>
        <div className="mt-8 text-center">
          <Button size="lg" className="site-cta-btn w-full text-base sm:w-auto" disabled={apiDown} onClick={() => openBooking(star?.id)}>
            <CalendarCheck2 className="size-5 shrink-0" /> {site.heroCta || 'Agenda tu cita'}{starPrice ? ` · ${starPrice} MXN` : ''}</Button>
        </div>
      </div>
    </section>

    {/* ---------- Contacto / CTA ---------- */}
    <section id="contacto" className="scroll-mt-24 py-16 sm:py-20">
      <div className="site-reveal mx-auto max-w-6xl px-4 sm:px-6">
        <div className="relative overflow-hidden rounded-[42px] site-cta px-5 py-14 text-center text-white sm:px-12">
          <div aria-hidden className="absolute -left-20 -top-20 size-64 rounded-full bg-white/10 blur-2xl" />
          <div aria-hidden className="absolute -bottom-24 -right-16 size-72 rounded-full bg-gold-soft/25 blur-2xl" />
          <svg aria-hidden className="absolute left-1/2 top-6 h-40 w-72 -translate-x-1/2 text-white opacity-20" viewBox="0 0 200 110" fill="none">
            <path d="M20 108V58a80 52 0 0 1 160 0v50" stroke="currentColor" strokeWidth="1.4" />
            <path d="M45 108V62a55 38 0 0 1 110 0v46" stroke="currentColor" strokeWidth="1.2" opacity=".7" />
          </svg>
          <div className="relative">
            <Flower2 className="mx-auto size-10 text-[var(--site-primary-tint)]" />
            <h2 className="mx-auto mt-4 max-w-2xl font-serif text-[40px] font-semibold leading-tight sm:text-[54px]">Da el primer paso para cuidarte</h2>
            <p className="mx-auto mt-4 max-w-xl text-lg text-white">Agenda tu chequeo{starPrice ? ` de ${starPrice} MXN` : ''} en línea en unos pasos{site.phone || site.whatsapp || site.messengerUrl ? ', llámanos o escríbenos por los canales de abajo' : ''}. Te atendemos con calidez y confidencialidad.</p>
            {site.address && <p className="mx-auto mt-3 flex max-w-xl items-center justify-center gap-1.5 text-[15px] text-white"><MapPin className="size-4 shrink-0" />{site.address}</p>}
            {scheduleLine && <p className="mt-1.5 text-[15px] font-medium text-white">{scheduleLine}</p>}
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Button size="lg" variant="gold" className="site-cta-btn w-full text-base sm:w-auto" disabled={apiDown} onClick={() => openBooking(star?.id)}><CalendarCheck2 className="size-5 shrink-0" /> Agenda tu cita</Button>
              {site.phone && <a href={phoneHref(site.phone)} aria-label={`Llamar al consultorio: ${site.phone}`}
                className="site-cta-btn inline-flex min-h-[52px] items-center justify-center gap-2 rounded-full border border-white/60 px-7 font-semibold transition hover:bg-white/10"><Phone className="size-5 shrink-0" /> {site.phone}</a>}
              {site.whatsapp && <a href={whatsappHref(site.whatsapp)} target="_blank" rel="noreferrer" aria-label={`WhatsApp del consultorio: ${site.whatsapp}`}
                className="site-cta-btn inline-flex min-h-[52px] items-center justify-center gap-2 rounded-full border border-white/60 px-7 font-semibold transition hover:bg-white/10"><MessageCircle className="size-5 shrink-0" /> WhatsApp {site.whatsapp}</a>}
              {site.messengerUrl && <a href={site.messengerUrl} target="_blank" rel="noreferrer"
                className="site-cta-btn inline-flex min-h-[52px] items-center justify-center gap-2 rounded-full border border-white/60 px-7 font-semibold transition hover:bg-white/10"><MessageCircle className="size-5 shrink-0" /> Messenger</a>}
              {site.email && <a href={`mailto:${site.email}`}
                className="site-cta-btn inline-flex min-h-[52px] max-w-full items-center justify-center gap-2 break-all rounded-full border border-white/60 px-5 text-sm font-semibold transition hover:bg-white/10 sm:px-7 sm:text-base"><Mail className="size-5 shrink-0" /> {site.email}</a>}
            </div>
            <p className="mx-auto mt-6 max-w-xl text-sm leading-relaxed text-white">{site.phone || site.whatsapp ? 'El teléfono y WhatsApp son contacto directo con el consultorio; la' : 'La'} confirmación y los recordatorios de tu cita llegan por correo y por Messenger cuando ese canal está vinculado{!realTenant && site.availabilityDemo !== false ? ' — mientras la disponibilidad sea de ejemplo, esa automatización está en prueba y aún no envía mensajes reales' : ''}.</p>
            {site.messengerUrl && esGinecologiaIntegral && <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-white">Si escribes por Messenger puede atenderte <strong>«Inés», nuestra asistente automatizada</strong>: no es una persona ni personal médico, solo ayuda con información y citas. Puedes pedir hablar con una persona en cualquier momento. No compartas diagnósticos ni estudios por el chat.</p>}
          </div>
        </div>
      </div>
    </section>
    </main>

    {/* ---------- Footer ---------- */}
    <footer className="border-t border-[#eeddc9] bg-beige/50 pb-32 pt-12 sm:pb-12">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 md:grid-cols-3">
        <div>
          <p className="flex items-center gap-2 font-serif text-[22px] font-semibold"><Flower2 className="size-6 shrink-0 text-[var(--site-primary-strong)]" /> {site.clinicName}</p>
          <p className="mt-3 text-sm leading-relaxed text-ink/80">{site.tagline}. Atención ginecológica integral con agenda en línea.</p>
          {showDemo && <Badge tone="gold" className="mt-4">DEMO — plataforma en demostración</Badge>}
        </div>
        <nav aria-label="Pie de página">
          <p className="font-serif text-[20px] font-semibold">Explora</p>
          <ul className="mt-2 text-sm text-ink/80">
            {NAV.map(([href, label]) => <li key={href}><a className="flex min-h-11 items-center site-link hover:underline" href={href}>{label}</a></li>)}
          </ul>
        </nav>
        <div>
          <p className="font-serif text-[20px] font-semibold">Contacto</p>
          <ul className="mt-2 text-sm text-ink/80">
            <li className="flex min-h-11 items-center gap-2"><MapPin className="size-4 shrink-0 text-[var(--site-primary-strong)]" />{site.address || 'Dirección por confirmar'}</li>
            {site.phone
              ? <li><a className="flex min-h-11 items-center gap-2 site-link" href={phoneHref(site.phone)} aria-label={`Llamar al consultorio: ${site.phone}`}><Phone className="size-4 shrink-0 text-[var(--site-primary-strong)]" />{site.phone}</a></li>
              : <li className="flex min-h-11 items-center gap-2"><Phone className="size-4 shrink-0 text-[var(--site-primary-strong)]" />Teléfono por confirmar</li>}
            {site.whatsapp && <li><a className="flex min-h-11 items-center gap-2 site-link" href={whatsappHref(site.whatsapp)} target="_blank" rel="noreferrer" aria-label={`WhatsApp del consultorio: ${site.whatsapp}`}><MessageCircle className="size-4 shrink-0 text-[var(--site-primary-strong)]" />WhatsApp {site.whatsapp}</a></li>}
            {site.email && <li><a className="flex min-h-11 min-w-0 items-center gap-2 break-all site-link" href={`mailto:${site.email}`}><Mail className="size-4 shrink-0 text-[var(--site-primary-strong)]" />{site.email}</a></li>}
            {site.messengerUrl && <li><a className="flex min-h-11 items-center gap-2 site-link" href={site.messengerUrl} target="_blank" rel="noreferrer"><MessageCircle className="size-4 shrink-0 text-[var(--site-primary-strong)]" />Messenger</a></li>}
            <li><button className="flex min-h-11 cursor-pointer items-center font-semibold text-[var(--site-primary-strong)] hover:underline" onClick={() => setPrivacyOpen(true)}>{site.privacyTitle}</button></li>
            <li><a className="flex min-h-11 items-center site-link hover:underline" href="/privacidad">Aviso de privacidad</a></li>
            <li><a className="flex min-h-11 items-center site-link hover:underline" href="/terminos">Términos del servicio</a></li>
            <li><a className="flex min-h-11 items-center site-link hover:underline" href="/eliminar-datos">Eliminar mis datos (ARCO)</a></li>
            <li><a className="flex min-h-11 items-center site-link hover:underline" href="/admin">Acceso del consultorio</a></li>
          </ul>
        </div>
      </div>
      <p className="mx-auto mt-10 max-w-6xl px-4 text-center text-xs leading-relaxed text-ink/75 sm:px-6">
        © {new Date().getFullYear()} {site.clinicName} · {showDemo ? 'Demostración de PANDITO MEDICAL AI; aún no opera con pacientes reales. ' : ''}No sustituye una consulta médica ni atiende urgencias (911).
      </p>
    </footer>

    {/* CTA móvil fijo: reservar siempre a un toque, sin tapar el final
        (el footer trae pb-32 en móvil) y con WhatsApp directo al lado. */}
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-[#eeddc9] bg-[#fffaf7]/95 px-3 pt-3 shadow-[0_-12px_32px_-18px_rgba(140,100,60,.55)] backdrop-blur sm:hidden"
      style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
      <div className="flex items-stretch gap-2">
        <Button size="lg" className="site-cta-btn min-w-0 flex-1 px-3! text-[15px]" disabled={apiDown} onClick={() => openBooking(star?.id)}>
          <CalendarCheck2 className="size-5 shrink-0" /> {apiDown ? 'Agenda no disponible por el momento' : `${site.heroCta || 'Agenda tu cita'}${starPrice ? ` · ${starPrice}` : ''}`}</Button>
        {site.whatsapp && <a href={whatsappHref(site.whatsapp)} target="_blank" rel="noreferrer" aria-label={`WhatsApp del consultorio: ${site.whatsapp}`}
          className="grid w-[52px] shrink-0 place-items-center rounded-full border border-[var(--site-accent)] bg-white text-[var(--site-accent-strong)]"><MessageCircle className="size-6" /></a>}
      </div>
    </div>

    <Modal open={booking.open} onClose={closeBooking}
      title={(() => { const s = site.services.find(sv => sv.id === booking.serviceId) ?? star; return s ? `Agenda: ${s.name}` : 'Agenda tu cita'; })()} wide>
      {booking.open && <BookingFlow key={`${booking.serviceId ?? 'any'}-${booking.direct ? 'direct' : 'normal'}`} site={site} apiDown={apiDown}
        initialServiceId={booking.serviceId} initialStep={booking.direct && booking.serviceId ? 2 : 0}
        onClose={closeBooking} />}
    </Modal>
    <Modal open={privacyOpen} onClose={() => setPrivacyOpen(false)} title={site.privacyTitle} wide>
      <div className="space-y-4 leading-relaxed text-ink/85">
        {site.privacyBody.split(/\n{2,}/).map((p, i) => <p key={i}><RichText text={p} /></p>)}
        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <a className="inline-flex min-h-11 items-center font-semibold text-[var(--site-primary-strong)] underline" href="/privacidad">Aviso de privacidad completo</a>
          <a className="inline-flex min-h-11 items-center font-semibold text-[var(--site-primary-strong)] underline" href="/terminos">Términos</a>
          <a className="inline-flex min-h-11 items-center font-semibold text-[var(--site-primary-strong)] underline" href="/eliminar-datos">Eliminar mis datos</a>
        </p>
      </div>
      <Button className="site-cta-btn mt-6 w-full" onClick={() => setPrivacyOpen(false)}>Entendido</Button>
    </Modal>
  </div>;
}

/**
 * Foto real de la doctora, grande y en arco elegante. Con el activo demo
 * same-origin usa <picture> WebP (720 móvil / 900) + JPG de respaldo; con
 * una URL del API/editor, esa imagen tal cual. Si falta o falla, iniciales.
 */
function DoctorPhoto({ photoUrl, doctorName }: { photoUrl: string; doctorName: string }) {
  const [failed, setFailed] = useState(false);
  // Si la URL cambia (editor/API), un fallo anterior no debe tapar la nueva.
  useEffect(() => { setFailed(false); }, [photoUrl]);
  const initials = doctorName
    ? doctorName.replace(/^Dra?\.\s*/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('') : '';
  const imgCls = 'site-arch mx-auto aspect-[9/11] w-[min(340px,92%)] object-cover object-top shadow-[0_30px_58px_-24px_color-mix(in_srgb,var(--site-primary)_62%,transparent)] ring-2 ring-[#e7d3ae] ring-offset-4 ring-offset-white/70';
  // Sin foto (quitada en el editor, tenant sin foto o error de carga):
  // iniciales en la MISMA caja que la foto, para que la tarjeta no encoja.
  if (!photoUrl || failed) return <span className={`${imgCls} grid place-items-center bg-gradient-to-br from-[var(--site-primary-tint)] to-[var(--site-accent-tint)] font-serif text-7xl font-semibold text-[var(--site-primary-strong)] ring-2 ring-dashed ring-gold-soft/60`} aria-hidden="true">
    {initials || <Flower2 className="size-20" />}</span>;
  const isDemo = photoUrl === DEMO_DOCTOR_PHOTO.webp;
  if (!isDemo) return <img src={photoUrl} alt={doctorName ? `Foto de ${doctorName}` : 'Foto de la doctora'} width={900} height={1100}
    loading="eager" decoding="async" onError={() => setFailed(true)} className={imgCls} />;
  return <picture>
    <source type="image/webp" srcSet={`${DEMO_DOCTOR_PHOTO.webpMobile} 720w, ${DEMO_DOCTOR_PHOTO.webp} 900w`} sizes="(max-width: 640px) 86vw, 340px" />
    <img src={DEMO_DOCTOR_PHOTO.jpg} srcSet={`${DEMO_DOCTOR_PHOTO.jpgMobile} 720w, ${DEMO_DOCTOR_PHOTO.jpg} 900w`}
      sizes="(max-width: 640px) 86vw, 340px" alt={doctorName ? `Foto de ${doctorName}` : 'Foto de la doctora'} width={900} height={1100}
      loading="eager" decoding="async" fetchPriority="high" onError={() => setFailed(true)} className={imgCls} />
  </picture>;
}
function DemoBanner({ clinicName }: { clinicName?: string }) {
  return <div className="bg-ink px-4 py-2 text-center text-[13px] font-semibold tracking-wide text-white">
    DEMO{clinicName ? ` · ${clinicName}` : ''} — plataforma en demostración, aún no opera con pacientes reales
  </div>;
}
function SectionHead({ eyebrow, title, center }: { eyebrow: string; title: string; center?: boolean }) {
  return <div className={center ? 'text-center' : ''}>
    <p className={cx('flex items-center gap-2.5 text-xs font-bold uppercase tracking-[.22em] text-[var(--site-accent-strong)]', center && 'justify-center')}>
      <span className="h-px w-8 bg-[var(--site-accent)]" />{eyebrow}{center && <span className="h-px w-8 bg-[var(--site-accent)]" />}</p>
    <h2 className="mt-2 font-serif text-[38px] font-semibold leading-[1.08] [text-wrap:balance] sm:text-[46px]">{title}</h2>
  </div>;
}
