import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, CalendarDays, CalendarX2, Check, CheckCircle2, Clock3, Flower2, MapPin, MessageCircle, Phone, RefreshCw, ShieldCheck, Stethoscope, UserRound } from 'lucide-react';
import { publicApi, errMsg, fmtDateTime, fmtMoney, fmtTime, resolvePublicTenantSlug, STATUS_LABEL, type ManageResult, type Slot } from '../lib/api';
import { Button, Card, Alert, Badge, Spinner, EmptyState, Modal, cx } from '../components/ui';
import { nextDays } from './BookingFlow';
import { isBlancaTenant, normalizeBusinessHours, normalizeSite, normalizePhone, phoneHref, whatsappHref, FALLBACK_SITE, DAY_NAMES, fmtHour, type NormHour } from './data';

// Fallback confirmado (flyer 2026-12-07) para cuando manage no trae
// businessHours utilizables, o el contacto está ausente/API caída en
// demo (nunca si settings/site viene presente vacío: tombstone).
const FALLBACK = normalizeSite(FALLBACK_SITE);
const dowOf = (dateStr: string) => new Date(`${dateStr}T12:00:00Z`).getUTCDay();
const closedIn = (hours: NormHour[], dateStr: string) => {
  const h = hours.find(x => x.day === dowOf(dateStr));
  return !!h && h.closed;
};
const cleanStr = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

const nameOf = (o: unknown): string => {
  if (!o || typeof o !== 'object') return '';
  const r = o as Record<string, unknown>;
  for (const k of ['fullName', 'full_name', 'name']) if (typeof r[k] === 'string' && r[k]) return r[k] as string;
  return '';
};


// Colores del sitio: PublicApp expone --site-primary/accent/soft y variantes
// -strong con contraste AA. Primary/secondary los da el Button compartido
// (ui.tsx, misma fórmula rosa palo/lila con fallbacks del flyer); solo el
// outline va inline para conservar el acento lila frente al outline rosa
// de ui, con borde accent-strong de contraste suficiente.
const SITE_BTN_OUTLINE: CSSProperties = {
  // Borde accent-strong pleno: ≥4.5:1 (el accent al 55% daba ~1.9:1).
  borderColor: 'var(--site-accent-strong, #7a5aa0)',
  color: 'var(--site-accent-strong, #8a4b58)', backgroundColor: 'rgb(255 255 255 / .6)',
};

// Tono del estado: pendiente/en espera NO van en verde (eso se lee como
// confirmada) y completada/no asistió tampoco fingen estar activas. El texto
// del badge manda; el color y el icono solo refuerzan.
const STATUS_TONE: Record<string, 'green' | 'gold' | 'red' | 'gray' | 'lila'> = {
  confirmed: 'green', reserved: 'green',
  pending: 'gold', waiting: 'gold',
  cancelled: 'red', no_show: 'red',
  completed: 'gray', in_consultation: 'lila',
};
function StatusIcon({ status }: { status: string }) {
  const cls = 'size-3.5 shrink-0';
  if (status === 'confirmed' || status === 'reserved' || status === 'completed')
    return <CheckCircle2 className={cls} aria-hidden />;
  if (status === 'cancelled' || status === 'no_show')
    return <CalendarX2 className={cls} aria-hidden />;
  if (status === 'in_consultation') return <Stethoscope className={cls} aria-hidden />;
  return <Clock3 className={cls} aria-hidden />;
}

export default function ManageView({ token }: { token: string }) {
  const [data, setData] = useState<ManageResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const [rescheduling, setRescheduling] = useState(false);
  const days = useMemo(() => nextDays(14), []);
  // Días con consulta desde businessHours de manage; hasta que cargue (o si
  // no vienen utilizables) manda el fallback confirmado lun–vie.
  const [date, setDate] = useState(() => (days.find(d => !closedIn(FALLBACK.hours, d.date)) ?? days[0]).date);
  // Aviso demo: solo se oculta con availabilityDemo=false explícito.
  const [availabilityDemo, setAvailabilityDemo] = useState<boolean | undefined>(undefined);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState('');
  // Foco tras acciones que desmontan el control usado (cancelar cierra el
  // modal y quita los botones; reagendar quita su tarjeta): sin esto el
  // foco cae a <body> y la persona pierde el aviso de resultado.
  const noticeRef = useRef<HTMLDivElement>(null);
  const rescheduleTitleRef = useRef<HTMLHeadingElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const wasRescheduling = useRef(false);
  const suppressReturnFocus = useRef(false);
  useEffect(() => {
    if (rescheduling) {
      wasRescheduling.current = true;
      rescheduleTitleRef.current?.focus();
    } else if (wasRescheduling.current) {
      wasRescheduling.current = false;
      // Al volver sin cambios, el foco regresa a «Reagendar»; tras un
      // reagendado exitoso manda el aviso (focusNotice), no este retorno.
      if (!suppressReturnFocus.current)
        actionsRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
      suppressReturnFocus.current = false;
    }
  }, [rescheduling]);
  const focusNotice = () => {
    // Tras await load() el aviso ya está en el DOM; rAF espera el pintado
    // del estado final (cancelada/reagendada) antes de mover el foco.
    requestAnimationFrame(() => noticeRef.current?.focus());
  };

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setData(await publicApi.manage(token)); }
    catch (e) { setError(errMsg(e)); }
    finally { setLoading(false); }
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  const appt = data?.appointment;
  // Volver/agendar conserva el tenant de esta cita (y preselecciona su
  // servicio): sin eso, un tenant que no es demo caía en la página demo.
  // Si manage aún no cargó o falló, se respeta ?tenant= del enlace.
  const tenantSlug = cleanStr(data?.tenant?.slug)
    || cleanStr(new URLSearchParams(location.search).get('tenant'));
  const bookingServiceId = cleanStr(appt?.serviceId) || cleanStr(data?.service?.id);
  const bookingHref = `/?reservar=1${tenantSlug ? `&tenant=${encodeURIComponent(tenantSlug)}` : ''}`
    + `${bookingServiceId ? `&serviceId=${encodeURIComponent(bookingServiceId)}` : ''}`;
  const homeHref = tenantSlug && tenantSlug !== 'demo' ? `/?tenant=${encodeURIComponent(tenantSlug)}` : '/';
  const cancelled = appt?.status === 'cancelled';
  const past = appt ? new Date(appt.startAt).getTime() < Date.now() : false;
  // Solo los estados que el servidor acepta para cancelar/reagendar.
  const canModify = !!appt && !past && ['pending', 'reserved', 'confirmed', 'waiting'].includes(appt.status);

  // Horarios de manage si vienen utilizables; si no, fallback confirmado.
  const apiHours = normalizeBusinessHours(data?.businessHours);
  const hours = apiHours.some(h => h.ranges.length > 0) ? apiHours : FALLBACK.hours;
  // Contacto tombstone (espejo de normalizeSite en data.ts): settings/site
  // presente —aunque venga {} o con el campo ''/null/espacios/inválido— es
  // contacto quitado a propósito y NO resucita el confirmado de la Dra.
  // Blanca. El API de manage siempre trae site presente (email null si
  // está vacío y phone/whatsapp solo si settings los declara válidos),
  // así que site presente sin teléfono/correo utilizable = vacío, con los
  // enlaces ocultos (sin botones muertos). El fallback confirmado solo
  // entra si el contacto está AUSENTE (payload sin settings/site, p. ej.
  // backend anterior) o la API cayó (error sin data; durante la carga no
  // se adelanta, para no mostrarlo y quitarlo si era tombstone), y solo
  // en el tenant de la Dra. Blanca (identidad slug-agnóstica: id
  // tenant-demo o slug demo/ginecologia): manda la cita o el ?tenant=
  // del enlace si se puede saber; sin ninguno (enlace manage pelón) se
  // asume ese tenant, como hasta ahora. En otro tenant nunca se
  // publica contacto ajeno.
  const demoTenant = !tenantSlug
    || isBlancaTenant({ id: data?.tenant?.id, slug: tenantSlug });
  // Banner DEMO: solo con tenant.isDemo=true explícito del payload de
  // manage. Sin datos (carga, error o enlace inválido en producción) no
  // se afirma demo: un enlace roto del consultorio real no puede decir
  // «automatización en prueba» (P0 Pandito 2026-12-15).
  const tenantIsDemo = (data?.tenant as Record<string, unknown> | undefined)?.isDemo
    ?? (data?.tenant as Record<string, unknown> | undefined)?.is_demo;
  const showDemoBanner = tenantIsDemo === true || tenantIsDemo === 1;
  // Tenant real: la falta de espejo de Google solo matiza la
  // disponibilidad; no vuelve demo la cita ni niega los avisos por
  // correo y Messenger, que ya operan.
  const realTenant = tenantIsDemo === false || tenantIsDemo === 0;
  const rawData = (data ?? {}) as unknown as Record<string, unknown>;
  // Contenedor presente vs ausente: undefined/null = ausente; cualquier
  // otro valor (objeto, JSON string, ''/inválido) = presente, y si no es
  // objeto utilizable cuenta como presente vacío (tombstone).
  const containerOf = (v: unknown): { present: boolean; record: Record<string, unknown> } => {
    if (v === undefined || v === null) return { present: false, record: {} };
    let parsed: unknown = v;
    if (typeof v === 'string') { try { parsed = JSON.parse(v); } catch { parsed = null; } }
    return { present: true,
      record: parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed as Record<string, unknown> : {} };
  };
  // settings.site manda si el payload lo trae (settings sin clave site =
  // presente vacío; settings.site null = ausente, igual que en data.ts);
  // si no, el site de manage. La raíz del payload solo respalda la clave
  // ausente en ambos, nunca pisa un tombstone presente.
  const settings = containerOf(rawData.settings);
  const settingsSite = settings.present && 'site' in settings.record
    ? containerOf(settings.record.site) : settings;
  const manageSite = containerOf(rawData.site);
  const confirmedFallback = demoTenant && !settingsSite.present && !manageSite.present
    && (!!data || !!error);
  const candidateOf = (keys: string[]): { present: boolean; value: unknown } => {
    for (const record of [settingsSite.record, manageSite.record, rawData])
      for (const key of keys) if (key in record) return { present: true, value: record[key] };
    return { present: false, value: undefined };
  };
  const siteAddress = cleanStr(candidateOf(['address']).value);
  const siteCity = cleanStr(candidateOf(['city']).value);
  const contactAddress = siteAddress
    ? [siteAddress, siteCity && !siteAddress.includes(siteCity) ? siteCity : ''].filter(Boolean).join(', ')
    : confirmedFallback ? FALLBACK.address : cleanStr(data?.clinic?.address);
  const emailCandidate = candidateOf(['email']);
  const siteEmail = cleanStr(emailCandidate.value);
  const contactEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(siteEmail) ? siteEmail
    : confirmedFallback && !emailCandidate.present ? FALLBACK.email : '';
  // Teléfono/WhatsApp público (editable vía settings; el API de manage lo
  // trae en site.phone/site.whatsapp y en la raíz): solo contacto
  // visible, los avisos de la cita siguen por correo/Messenger. Por campo
  // y sin cruce teléfono<->WhatsApp: quitar uno no lo resucita el otro.
  // Si la raíz ya declara un canal, el otro no se mezcla con el
  // confirmado demo (espejo de data.ts). Letras = inválido, sin rescatar
  // dígitos de un texto basura.
  const phoneCandidate = candidateOf(['phone']);
  const whatsappCandidate = candidateOf(['whatsapp', 'whatsappPhone']);
  const rootContactPresent = ['phone', 'whatsapp'].some(key => key in rawData); // contacto visible
  const phoneDisplay = (v: unknown): string => {
    const s = cleanStr(v);
    return /^\+?[\d\s().-]+$/.test(s) ? normalizePhone(s, '') : '';
  };
  const contactPhone = phoneDisplay(phoneCandidate.value)
    || (confirmedFallback && !rootContactPresent && !phoneCandidate.present ? FALLBACK.phone : '');
  const contactWhatsapp = phoneDisplay(whatsappCandidate.value)
    || (confirmedFallback && !rootContactPresent && !whatsappCandidate.present ? FALLBACK.whatsapp : '');
  // Texto de horario derivado de los días/rangos reales (o del fallback).
  const openDays = hours.filter(h => h.ranges.length > 0)
    .sort((a, b) => ((a.day + 6) % 7) - ((b.day + 6) % 7));
  const daysLabel = openDays.map(h => h.day).join(',') === '1,2,3,4,5'
    ? 'lunes a viernes'
    : openDays.map(h => DAY_NAMES[h.day].toLowerCase()).join(', ');
  const uniformRange = openDays.length > 0 && openDays.every(h =>
    h.ranges.length === 1 && h.ranges[0].open === openDays[0].ranges[0].open && h.ranges[0].close === openDays[0].ranges[0].close)
    ? openDays[0].ranges[0] : null;
  const duration = Number(data?.service?.durationMinutes) > 0 ? Number(data?.service?.durationMinutes) : null;
  const toMin = (t: string) => { const m = t.match(/(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; };
  const placesPerDay = uniformRange && duration
    ? Math.floor((toMin(uniformRange.close) - toMin(uniformRange.open)) / duration) : 0;
  // Demo según /availability si ya respondió; si no, según el payload de
  // manage; ausente en ambos = se asume demo (aviso visible).
  const demoAvailability = availabilityDemo
    ?? (typeof data?.availabilityDemo === 'boolean' ? data.availabilityDemo
      : typeof data?.googleMirrorConnected === 'boolean' ? !data.googleMirrorConnected : undefined);
  const scheduleText = uniformRange && duration && placesPerDay > 0
    ? `Consulta de ${daysLabel}, ${placesPerDay} lugares al día (primera cita ${fmtHour(uniformRange.open)}, última ${fmtHour(`${Math.floor((toMin(uniformRange.close) - duration) / 60)}:${String((toMin(uniformRange.close) - duration) % 60).padStart(2, '0')}`)}).`
    : `Consulta de ${daysLabel}.`;

  // Si el día preseleccionado (con el fallback) resulta cerrado según los
  // businessHours reales, se mueve al primer día con consulta.
  useEffect(() => {
    if (!data || !closedIn(hours, date)) return;
    const first = days.find(d => !closedIn(hours, d.date));
    if (first) setDate(first.date);
    // Solo al cargar/recargar manage; date/hours no deben re-dispararlo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const slotsSeq = useRef(0);
  const loadSlots = useCallback(async () => {
    if (!appt) return;
    const seq = ++slotsSeq.current;
    setSlotsLoading(true); setSlotsError(''); setSlot(null);
    try {
      const serviceId = String(appt.serviceId ?? (data?.service as { id?: string } | null)?.id ?? '');
      const clinicId = String(appt.clinicId ?? (data?.clinic as { id?: string } | null)?.id ?? '');
      const doctorId = String(appt.doctorId ?? (data?.doctor as { id?: string } | null)?.id ?? '');
      const r = await publicApi.availability({ tenant: data?.tenant?.slug || resolvePublicTenantSlug(location.hostname, location.search), serviceId, clinicId, doctorId, date });
      if (seq !== slotsSeq.current) return;
      if (typeof r.availabilityDemo === 'boolean') setAvailabilityDemo(r.availabilityDemo);
      else if (typeof r.googleMirrorConnected === 'boolean') setAvailabilityDemo(!r.googleMirrorConnected);
      setSlots((r.slots ?? []).filter(s => new Date(s.startAt).getTime() > Date.now() && s.startAt !== appt.startAt));
    } catch (e) { if (seq === slotsSeq.current) { setSlots([]); setSlotsError(errMsg(e)); } }
    finally { if (seq === slotsSeq.current) setSlotsLoading(false); }
  }, [appt, data, date]);
  useEffect(() => { if (rescheduling) void loadSlots(); }, [rescheduling, loadSlots]);

  // Guard síncrono: busy tarda un render en bloquear el botón y un doble
  // toque dispararía dos cancelaciones/reagendas.
  const busyRef = useRef('');
  async function doCancel() {
    if (busyRef.current) return;
    busyRef.current = 'cancel';
    setBusy('cancel'); setCancelError('');
    try { await publicApi.cancelManage(token); setConfirmCancel(false); setNotice('Tu cita fue cancelada. Esperamos verte pronto.'); await load(); focusNotice(); }
    catch (e) { setCancelError(errMsg(e)); } // visible dentro del modal, no detrás
    finally { busyRef.current = ''; setBusy(''); }
  }
  async function doReschedule() {
    if (!slot || busyRef.current) return;
    busyRef.current = 'reschedule';
    setBusy('reschedule'); setError('');
    try {
      await publicApi.rescheduleManage(token, slot.startAt);
      suppressReturnFocus.current = true;
      setRescheduling(false); setNotice(`¡Listo! Tu cita quedó reagendada para el ${fmtDateTime(slot.startAt)}.`);
      await load(); focusNotice();
    } catch (e) {
      // El horario pudo ocuparse: se deselecciona para no confirmar el
      // mismo a ciegas; el error trae Reintentar para recargar la lista.
      setSlot(null); setSlotsError(errMsg(e));
    }
    finally { busyRef.current = ''; setBusy(''); }
  }

  return <div className="manage-view min-h-dvh overflow-x-clip bg-[color-mix(in_srgb,var(--site-soft,#f6e8ea)_40%,white)] text-ink">
    {/* Reduced-motion también apaga animaciones (spinner); forced-colors:
        la selección día/hora no puede depender del gradiente, que ahí
        desaparece: contorno Highlight sobre el aria-pressed activo. */}
    <style>{`@media (prefers-reduced-motion: reduce){*,*::before,*::after{transition-duration:.01ms!important;animation-duration:.01ms!important;animation-iteration-count:1!important;scroll-behavior:auto!important}}@media (forced-colors: active){.manage-view [aria-pressed="true"]{outline:3px solid Highlight;outline-offset:-3px}}`}</style>
    {showDemoBanner && <div className="bg-ink px-4 py-2.5 text-center text-[13px] font-semibold leading-snug tracking-wide text-white">
      DEMO{data?.tenant?.name ? ` · ${data.tenant.name}` : ''} — plataforma en demostración, aún no opera con pacientes reales
    </div>}
    {/* Safe-areas laterales (landscape con notch) sin perder el px base;
        a 320px quedan 288px útiles y nada debe desbordar en horizontal. */}
    <main id="contenido" tabIndex={-1} aria-busy={loading || undefined}
      className="mx-auto w-full max-w-2xl pb-10 pt-6 sm:pb-16 sm:pt-16"
      style={{ paddingLeft: 'max(1rem, env(safe-area-inset-left))', paddingRight: 'max(1rem, env(safe-area-inset-right))' }}>
      <a href={homeHref} className="mb-6 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-[var(--site-primary-strong,#8a4b58)] underline decoration-current/40 underline-offset-4 hover:decoration-current sm:mb-8"><ArrowLeft className="size-4 shrink-0" aria-hidden /> Volver al inicio</a>
      <div className="mb-8 text-center">
        <span aria-hidden className="mx-auto mb-4 grid size-14 place-items-center rounded-full bg-[var(--site-soft,#f6e8ea)] text-[var(--site-primary-strong,#8a4b58)] sm:size-16"><Flower2 className="size-7 sm:size-8" /></span>
        <h1 className="font-serif text-[34px] leading-tight sm:text-4xl">Tu cita</h1>
        {/* ink/75 (≈6.5:1): ink/65 quedaba justo en AA sobre soft y el
            fallback #a55e6a de enlace daba 4.45:1 sobre el fondo página. */}
        <p className="mt-2 flex items-center justify-center gap-1.5 text-sm leading-snug text-ink/75"><ShieldCheck className="size-4 shrink-0 text-[var(--site-primary-strong,#8a4b58)]" aria-hidden /> <span className="text-balance">Enlace seguro y personal — no lo compartas</span></p>
        {(contactAddress || contactEmail) && <p className="mt-1.5 text-sm leading-relaxed text-ink/75 [overflow-wrap:anywhere]">
          {contactAddress}{contactAddress && contactEmail ? ' · ' : ''}
          {contactEmail && <a className="inline-flex min-h-11 max-w-full items-center font-semibold text-[var(--site-primary-strong,#8a4b58)] underline decoration-current/40 underline-offset-4 [overflow-wrap:anywhere] hover:decoration-current" href={`mailto:${contactEmail}`}>{contactEmail}</a>}</p>}
        {(contactPhone || contactWhatsapp) && <>
          <p className="flex flex-wrap items-center justify-center gap-x-4 text-sm text-ink/75">
            {contactPhone && <a className="inline-flex min-h-11 items-center gap-1.5 px-1 font-semibold text-[var(--site-primary-strong,#8a4b58)] underline decoration-current/40 underline-offset-4 hover:decoration-current" href={phoneHref(contactPhone)} aria-label={`Llamar al consultorio: ${contactPhone}`}><Phone className="size-4 shrink-0" aria-hidden /> {contactPhone}</a>}
            {contactWhatsapp && <a className="inline-flex min-h-11 items-center gap-1.5 px-1 font-semibold text-[var(--site-primary-strong,#8a4b58)] underline decoration-current/40 underline-offset-4 hover:decoration-current" href={whatsappHref(contactWhatsapp)} target="_blank" rel="noreferrer" aria-label={`WhatsApp del consultorio: ${contactWhatsapp}`}><MessageCircle className="size-4 shrink-0" aria-hidden /> WhatsApp {contactWhatsapp}</a>}
          </p>
          {/* ink/75: el ink/60 anterior daba ~4.1:1 en texto chico (<AA). */}
          <p className="mx-auto max-w-md text-xs leading-relaxed text-ink/75">Teléfono y WhatsApp: solo contacto directo. Los avisos de tu cita llegan por correo o Messenger{showDemoBanner ? '; en esta demo esa automatización está en prueba y aún no envía mensajes reales' : ''}.</p>
        </>}
      </div>

      {loading ? <Spinner label="Cargando tu cita…" />
        : error && !data ? <div className="space-y-4">
            <EmptyState title="No encontramos su cita" description={`${error} Revise que el enlace esté completo, sin recortes. Si ya no funciona, por seguridad no podemos mostrar su cita sin un enlace válido: escríbanos por Messenger o pida que le reenviemos su confirmación por correo con un enlace vigente, y con gusto le ayudamos a cancelar o reagendar.${contactPhone ? ` También puede contactarnos al ${contactPhone}` : ''}${contactEmail ? `${contactPhone ? ' o' : ' También puede escribirnos'} a ${contactEmail}` : ''}${contactPhone || contactEmail ? '.' : ''}`}
              action={<div className="flex w-[calc(100vw-5rem)] max-w-xs flex-col gap-3 min-[420px]:w-auto min-[420px]:max-w-none min-[420px]:flex-row"><Button variant="outline" className="w-full hover:brightness-95 min-[420px]:w-auto" style={SITE_BTN_OUTLINE} onClick={() => void load()}><RefreshCw className="size-4 shrink-0" aria-hidden /> Reintentar</Button>
              <Button className="w-full hover:brightness-95 min-[420px]:w-auto" onClick={() => { location.href = bookingHref; }}>Agendar cita</Button></div>} />
          </div>
        : !appt ? <div className="[overflow-wrap:anywhere]"><EmptyState title="No encontramos su cita" description={`La respuesta del servidor no trajo una cita. Revise que el enlace esté completo, sin recortes; si ya no funciona, escríbanos por Messenger o pida que le reenviemos su confirmación por correo con un enlace vigente${contactPhone ? `, o contáctenos al ${contactPhone}` : ''}${contactEmail ? ` o a ${contactEmail}` : ''}.`}
            action={<div className="flex w-[calc(100vw-5rem)] max-w-xs flex-col gap-3 min-[420px]:w-auto min-[420px]:max-w-none min-[420px]:flex-row"><Button variant="outline" className="w-full hover:brightness-95 min-[420px]:w-auto" style={SITE_BTN_OUTLINE} onClick={() => void load()}><RefreshCw className="size-4 shrink-0" aria-hidden /> Reintentar</Button>
            <Button className="w-full hover:brightness-95 min-[420px]:w-auto" onClick={() => { location.href = bookingHref; }}>Agendar cita</Button></div>} /></div>
        : <div className="space-y-5">
            {notice && <div ref={noticeRef} tabIndex={-1} className="rounded-2xl">
              <Alert tone="success"><span className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 size-5 shrink-0" aria-hidden /><span>{notice}</span></span></Alert></div>}
            {error && <Alert>{error}
              <Button size="sm" variant="outline" className="mt-3 block w-full hover:brightness-95 sm:ml-3 sm:mt-0 sm:inline-flex sm:w-auto" style={SITE_BTN_OUTLINE}
                onClick={() => void load()}><RefreshCw className="size-4 shrink-0" aria-hidden /> Reintentar</Button></Alert>}
            <Card className="overflow-hidden">
              <div className="bg-gradient-to-r from-[var(--site-soft,#f6e8ea)] via-[color-mix(in_srgb,var(--site-accent,#9b7ebd)_18%,white)] to-[var(--site-soft,#f6e8ea)] px-4 py-5 sm:px-6">
                <div className="flex flex-col items-start gap-2.5 min-[480px]:flex-row min-[480px]:flex-wrap min-[480px]:items-center min-[480px]:justify-between min-[480px]:gap-3">
                  <h2 className="min-w-0 font-serif text-[22px] capitalize leading-snug sm:text-2xl">{fmtDateTime(appt.startAt)}</h2>
                  <Badge tone={STATUS_TONE[appt.status] ?? 'gray'} className="shrink-0">
                    <StatusIcon status={appt.status} />
                    <span><span className="sr-only">Estado: </span>{STATUS_LABEL[appt.status] ?? appt.status}</span>
                  </Badge>
                </div>
                {appt.code && <p className="mt-1.5 text-sm text-ink/75 [overflow-wrap:anywhere]">Código de cita: <strong className="tracking-wide">{appt.code}</strong></p>}
              </div>
              <dl className="space-y-4 px-4 py-5 sm:px-6 sm:py-6">
                {data?.patient?.fullName && <Row icon={<UserRound className="size-5" aria-hidden />} label="Paciente" value={data.patient.fullName} />}
                <Row icon={<Stethoscope className="size-5" aria-hidden />} label="Servicio" value={appt.serviceName || nameOf(data?.service) || 'Consulta'} />
                {fmtMoney(data?.service?.priceCents) && <Row icon={<ShieldCheck className="size-5" aria-hidden />} label="Precio"
                  value={`${fmtMoney(data?.service?.priceCents)} MXN · precio permanente`} />}
                {nameOf(data?.doctor) && <Row icon={<UserRound className="size-5" aria-hidden />} label="Doctora" value={nameOf(data?.doctor)} />}
                {nameOf(data?.clinic) && <Row icon={<MapPin className="size-5" aria-hidden />} label="Consultorio"
                  value={[nameOf(data?.clinic), contactAddress].filter(Boolean).join(' · ')} />}
              </dl>
            </Card>

            <p className="rounded-2xl border border-[color-mix(in_srgb,var(--site-accent-strong,#7a5aa0)_35%,white)] bg-[var(--site-soft,#f6e8ea)] px-4 py-3 text-sm leading-relaxed text-ink/80" role="note">
              {scheduleText}
              {demoAvailability !== false && (realTenant
                ? <>{' '}<strong className="font-semibold">Disponibilidad en línea:</strong>{' '}
                    puede no reflejar citas agendadas fuera de esta página; tu horario queda sujeto a confirmación
                    del consultorio. Tus avisos te llegan por correo y por Messenger cuando ese canal está vinculado.</>
                : <>{' '}<strong className="font-semibold">Disponibilidad de ejemplo (demo):</strong>{' '}
                    los horarios mostrados aún no reflejan las citas ya agendadas en el consultorio. La disponibilidad
                    real se mostrará al conectar el espejo de Google Calendar; mientras tanto, tu horario queda sujeto
                    a confirmación.</>)}
            </p>

            {cancelled ? <Alert tone="info">Esta cita está cancelada, así que ya no se puede reagendar. Si necesitas otra, agenda una nueva cuando quieras.
                <Button size="sm" className="mt-3 block w-full hover:brightness-95 sm:ml-3 sm:mt-0 sm:inline-flex sm:w-auto" onClick={() => { location.href = bookingHref; }}>Agendar nueva cita</Button></Alert>
              : appt.status === 'completed' ? <Alert tone="info">Esta cita quedó registrada como completada, así que ya no se puede cancelar ni reagendar.
                  <Button size="sm" className="mt-3 block w-full hover:brightness-95 sm:ml-3 sm:mt-0 sm:inline-flex sm:w-auto" onClick={() => { location.href = bookingHref; }}>Agendar otra cita</Button></Alert>
              : appt.status === 'no_show' ? <Alert tone="info">Esta cita quedó registrada como «no asistió», así que ya no se puede cancelar ni reagendar.
                  <Button size="sm" className="mt-3 block w-full hover:brightness-95 sm:ml-3 sm:mt-0 sm:inline-flex sm:w-auto" onClick={() => { location.href = bookingHref; }}>Agendar otra cita</Button></Alert>
              : past ? <Alert tone="info">Esta cita ya pasó, así que ya no se puede cancelar ni reagendar en línea.
                  <Button size="sm" className="mt-3 block w-full hover:brightness-95 sm:ml-3 sm:mt-0 sm:inline-flex sm:w-auto" onClick={() => { location.href = bookingHref; }}>Agendar otra cita</Button></Alert>
              : !canModify ? <Alert tone="info">Esta cita está en un estado que ya no permite cancelar ni reagendar en línea ({STATUS_LABEL[appt.status] ?? appt.status}).
                {(contactPhone || contactEmail) && <> Si necesitas ayuda, contáctanos{contactPhone && <> al <a className="font-semibold underline underline-offset-2" href={phoneHref(contactPhone)}>{contactPhone}</a></>}{contactEmail && <> o a <a className="break-all font-semibold underline underline-offset-2" href={`mailto:${contactEmail}`}>{contactEmail}</a></>}.</>}
                <Button size="sm" className="mt-3 block w-full hover:brightness-95 sm:ml-3 sm:mt-0 sm:inline-flex sm:w-auto" onClick={() => { location.href = bookingHref; }}>Agendar otra cita</Button></Alert>
              : canModify && !rescheduling && <div ref={actionsRef}>
                  <h2 className="mb-3 font-serif text-xl leading-snug">¿Necesitas cambiar tu cita?</h2>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Button size="lg" className="w-full hover:brightness-95" onClick={() => setRescheduling(true)}><CalendarDays className="size-5 shrink-0" aria-hidden /> Reagendar</Button>
                    {/* Borde red-700 (antes red-200, ~1.4:1: el botón casi
                        no se distinguía del fondo; ahora ≥6:1) y fondo
                        blanco para que el texto rojo mantenga AA. */}
                    <Button size="lg" variant="outline" className="w-full border-red-700 bg-white text-red-700 hover:bg-red-50" onClick={() => { setCancelError(''); setConfirmCancel(true); }}>
                      <CalendarX2 className="size-5 shrink-0" aria-hidden /> Cancelar cita</Button>
                  </div>
                  <p className="mt-3 text-sm leading-relaxed text-ink/75">Al reagendar eliges un horario nuevo antes de confirmar; tu horario actual se libera solo cuando confirmas el cambio. Cancelar te pide confirmación antes de liberar tu horario.</p>
                </div>}

            {rescheduling && canModify && <Card className="p-4 sm:p-6">
              <h2 ref={rescheduleTitleRef} tabIndex={-1} className="font-serif text-[22px] leading-snug sm:text-2xl">Elige tu nuevo horario</h2>
              <p className="mt-2 text-sm leading-relaxed text-ink/80">
                Tu horario actual es el <strong className="capitalize">{fmtDateTime(appt.startAt)}</strong>.
                Todavía no cambia nada: el cambio se hace solo cuando confirmas el horario nuevo.
              </p>
              <p className="mt-3 rounded-2xl border border-[color-mix(in_srgb,var(--site-accent-strong,#7a5aa0)_35%,white)] bg-[var(--site-soft,#f6e8ea)] px-4 py-3 text-sm leading-relaxed text-ink/80" role="note">
                {demoAvailability !== false && (realTenant
                  ? <><strong className="font-semibold">Disponibilidad en línea:</strong>{' '}
                      puede no reflejar citas agendadas fuera de esta página; tu nuevo horario quedará sujeto a
                      confirmación del consultorio.{' '}</>
                  : <><strong className="font-semibold">Disponibilidad de ejemplo (demo):</strong>{' '}
                      estos horarios aún no reflejan las citas ya agendadas en el consultorio. La disponibilidad real se
                      mostrará al conectar el espejo de Google Calendar; mientras tanto, tu nuevo horario quedará sujeto
                      a confirmación.{' '}</>)}
                {scheduleText}
              </p>
              <h3 className="mt-5 text-sm font-semibold">1. Elige la fecha</h3>
              {/* py-2/px-2: el outline de foco (3px + halo) no se recorta
                  contra el overflow de la tira; scroll-px alinea el snap. */}
              <div className="-mx-2 mt-1 flex snap-x scroll-px-2 gap-2 overflow-x-auto px-2 py-2" role="group" aria-label="Fecha del nuevo horario">
                {days.map(d => { const closed = closedIn(hours, d.date); const selected = date === d.date; return <button key={d.date} type="button" disabled={closed || !!busy}
                  onClick={() => setDate(d.date)} aria-pressed={selected}
                  aria-label={closed ? `${d.label}: sin consulta` : d.label}
                  className={cx('flex min-h-[72px] w-16 shrink-0 snap-start flex-col items-center justify-center gap-0.5 rounded-2xl border-2 px-1 py-2.5 capitalize motion-safe:transition',
                    // Cerrado: texto ink/70 (≈5.5:1, antes ink/35 ≈2.1:1)
                    // y borde punteado, para que «sin consulta» se lea y
                    // no dependa solo del color.
                    closed ? 'cursor-not-allowed border-dashed border-[color-mix(in_srgb,var(--site-accent-strong,#7a5aa0)_45%,white)] bg-[color-mix(in_srgb,var(--site-accent,#9b7ebd)_7%,white)] text-ink/70'
                    : selected ? 'cursor-pointer border-[var(--site-accent-strong,#7a5aa0)] bg-gradient-to-b from-[var(--site-primary-strong,#a55e6a)] to-[var(--site-accent-strong,#7a5aa0)] text-white shadow-[0_10px_24px_-10px_color-mix(in_srgb,var(--site-accent,#9b7ebd)_55%,transparent)]'
                    : 'cursor-pointer bg-white text-ink hover:bg-[var(--site-soft,#f6e8ea)]',
                    !closed && !selected && 'border-[color-mix(in_srgb,var(--site-primary-strong,#a55e6a)_50%,#a67c72)] hover:border-[var(--site-primary-strong,#8a4b58)]',
                    busy && !closed ? 'cursor-wait opacity-60' : '')}>
                  {/* Sin opacity: blanco al 80% sobre el gradiente daba
                      ~3.7:1 en este texto de 11px; pleno da ≥4.76:1. */}
                  <span className="text-[11px] font-semibold uppercase leading-tight">{d.dow}</span>
                  <span className="font-serif text-xl leading-none">{d.dayNum}</span>
                  {closed
                    ? <span className="text-[10px] font-semibold normal-case leading-tight">Sin consulta</span>
                    : selected
                      ? <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold normal-case leading-tight"><Check className="size-3" aria-hidden /> Elegida</span>
                      : <span aria-hidden className="text-[10px] leading-tight">&nbsp;</span>}
                </button>; })}
              </div>
              <p className="text-xs leading-relaxed text-ink/75">Desliza para ver los próximos 14 días. Los días con borde punteado no tienen consulta.</p>
              <p className="mt-3 text-sm font-medium capitalize text-ink/80">{days.find(d => d.date === date)?.label} · hora de Ciudad de México</p>
              <h3 className="mt-4 text-sm font-semibold">2. Elige la hora</h3>
              {/* Anuncio para lector de pantalla al cambiar de fecha: el
                  resultado (cargando/error/sin horarios/N opciones) no
                  debe depender de recorrer la tarjeta. */}
              <p className="sr-only" role="status">
                {slotsLoading ? 'Buscando horarios…'
                  : slotsError ? 'No se pudieron cargar los horarios de esta fecha.'
                  : slots.length === 0 ? `Sin horarios el ${days.find(d => d.date === date)?.label ?? 'día elegido'}.`
                  : `${slots.length} ${slots.length === 1 ? 'horario disponible' : 'horarios disponibles'} el ${days.find(d => d.date === date)?.label ?? 'día elegido'}.`}
              </p>
              {slotsLoading ? <Spinner label="Buscando horarios…" />
                : slotsError ? <div className="mt-3 space-y-3">
                    <Alert>{slotsError} No pudimos confirmar ningún cambio: revisa tu cita arriba antes de intentarlo de nuevo.
                      {(contactPhone || contactEmail) && <> Si el problema sigue, contáctanos{contactPhone && <> al <a className="font-semibold underline underline-offset-2" href={phoneHref(contactPhone)}>{contactPhone}</a></>}{contactEmail && <> o a <a className="break-all font-semibold underline underline-offset-2" href={`mailto:${contactEmail}`}>{contactEmail}</a></>}.</>}</Alert>
                    <Button variant="outline" className="w-full hover:brightness-95 min-[420px]:w-auto" style={SITE_BTN_OUTLINE} onClick={() => void loadSlots()}><RefreshCw className="size-4 shrink-0" aria-hidden /> Reintentar</Button></div>
                : slots.length === 0 ? <div className="mt-3"><EmptyState title="Sin horarios este día" description="Prueba con otra fecha de los próximos 14 días, o vuelve y conserva tu horario actual." /></div>
                : <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4" role="group" aria-label="Hora del nuevo horario">
                    {slots.map(s => { const selected = slot?.startAt === s.startAt; return <button key={s.startAt} type="button" disabled={!!busy}
                      onClick={() => setSlot(s)} aria-pressed={selected}
                      aria-label={`${fmtTime(s.startAt)}${selected ? ', elegida' : ''}`}
                      className={cx('inline-flex min-h-12 items-center justify-center gap-1 rounded-2xl border-2 px-1 py-2.5 text-sm font-semibold motion-safe:transition',
                        selected ? 'cursor-pointer border-[var(--site-accent-strong,#7a5aa0)] bg-gradient-to-b from-[var(--site-primary-strong,#a55e6a)] to-[var(--site-accent-strong,#7a5aa0)] text-white shadow-[0_10px_24px_-10px_color-mix(in_srgb,var(--site-accent,#9b7ebd)_55%,transparent)]'
                        : 'cursor-pointer border-[color-mix(in_srgb,var(--site-primary-strong,#a55e6a)_50%,#a67c72)] bg-white text-ink hover:border-[var(--site-primary-strong,#8a4b58)] hover:bg-[var(--site-soft,#f6e8ea)]',
                        busy ? 'cursor-wait opacity-60' : '')}>
                      {selected && <Check className="size-4 shrink-0" aria-hidden />}{fmtTime(s.startAt)}</button>; })}
                  </div>}
              <p id="reschedule-summary" className="mt-4 rounded-2xl bg-[var(--site-soft,#f6e8ea)] px-4 py-3 text-sm leading-relaxed text-ink/80" aria-live="polite">
                {slot
                  ? <>Nuevo horario elegido: <strong className="capitalize">{fmtDateTime(slot.startAt)}</strong>. Al confirmar, tu cita se mueve a ese horario y el actual se libera.</>
                  : 'Aún no eliges hora. Elige una para poder confirmar; mientras tanto tu cita sigue en su horario actual.'}
              </p>
              {/* Apilados a 320px: lado a lado, «Confirmar nuevo horario»
                  (nowrap) desbordaba la tarjeta. */}
              <div className="mt-4 flex flex-col gap-3 min-[480px]:flex-row min-[480px]:items-center">
                <Button variant="ghost" className="w-full min-[480px]:w-auto" onClick={() => setRescheduling(false)} disabled={!!busy}>Volver sin cambiar</Button>
                <Button className="w-full hover:brightness-95 min-[480px]:w-auto min-[480px]:flex-1" disabled={!slot} loading={busy === 'reschedule'}
                  aria-describedby="reschedule-summary" onClick={() => void doReschedule()}>
                  <CheckCircle2 className="size-4 shrink-0" aria-hidden /> Confirmar nuevo horario</Button>
              </div>
            </Card>}
          </div>}
      <nav aria-label="Legal" className="mt-10 flex flex-wrap justify-center gap-x-5 gap-y-1 text-sm text-ink/75">
        <a className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4" href="/privacidad">Aviso de privacidad</a>
        <a className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4" href="/terminos">Términos</a>
        <a className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4" href="/eliminar-datos">Eliminar mis datos</a>
      </nav>
    </main>

    <Modal open={confirmCancel} onClose={() => { if (!busy) setConfirmCancel(false); }} title="¿Cancelar tu cita?">
      {appt && <dl className="space-y-1.5 rounded-2xl bg-[var(--site-soft,#f6e8ea)] px-4 py-3 text-sm leading-relaxed text-ink/85">
        <div className="flex flex-wrap gap-x-2"><dt className="font-semibold">Horario:</dt>
          <dd className="capitalize">{fmtDateTime(appt.startAt)}</dd></div>
        <div className="flex flex-wrap gap-x-2"><dt className="font-semibold">Servicio:</dt>
          <dd className="[overflow-wrap:anywhere]">{appt.serviceName || nameOf(data?.service) || 'Consulta'}</dd></div>
        {appt.code && <div className="flex flex-wrap gap-x-2"><dt className="font-semibold">Código:</dt>
          <dd className="[overflow-wrap:anywhere]">{appt.code}</dd></div>}
      </dl>}
      <p className="mt-4 leading-relaxed text-ink/80">Si confirmas, se liberará ese horario y podrás agendar una cita nueva cuando quieras. Esta acción no se puede deshacer. Si cierras esta ventana, tu cita se conserva como está.</p>
      {cancelError && <Alert className="mt-4">{cancelError} No pudimos confirmar la cancelación: inténtalo de nuevo o revisa tu cita antes de agendar otra.
        {(contactPhone || contactEmail) && <> Si el problema sigue, contáctanos{contactPhone && <> al <a className="font-semibold underline underline-offset-2" href={phoneHref(contactPhone)}>{contactPhone}</a></>}{contactEmail && <> o a <a className="break-all font-semibold underline underline-offset-2" href={`mailto:${contactEmail}`}>{contactEmail}</a></>}.</>}</Alert>}
      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        <Button variant="outline" className="w-full hover:brightness-95" style={SITE_BTN_OUTLINE} onClick={() => setConfirmCancel(false)} disabled={!!busy}>No, conservarla</Button>
        <Button variant="danger" className="w-full" loading={busy === 'cancel'} onClick={() => void doCancel()}>Sí, cancelar cita</Button>
      </div>
    </Modal>
  </div>;
}
function Row({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return <div className="flex items-start gap-3">
    <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--site-soft,#f6e8ea)] text-[var(--site-primary-strong,#8a4b58)]">{icon}</span>
    {/* min-w-0 + anywhere: nombres/direcciones largos no desbordan a
        320px; etiqueta ink/70 (≈5.7:1 sobre blanco, antes ink/65). */}
    <div className="min-w-0 flex-1"><dt className="text-xs font-semibold uppercase tracking-wider text-ink/70">{label}</dt>
    <dd className="mt-0.5 font-medium leading-snug [overflow-wrap:anywhere]">{value}</dd></div></div>;
}
