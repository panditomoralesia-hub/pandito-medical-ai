import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, CalendarDays, CalendarX2, CheckCircle2, Flower2, MapPin, MessageCircle, Phone, RefreshCw, ShieldCheck, Stethoscope, UserRound } from 'lucide-react';
import { publicApi, errMsg, fmtDateTime, fmtMoney, fmtTime, STATUS_LABEL, type ManageResult, type Slot } from '../lib/api';
import { Button, Card, Alert, Badge, Spinner, EmptyState, Modal, cx } from '../components/ui';
import { nextDays } from './BookingFlow';
import { normalizeBusinessHours, normalizeSite, normalizePhone, phoneHref, whatsappHref, FALLBACK_SITE, DAY_NAMES, fmtHour, type NormHour } from './data';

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
  // en tenant demo: manda el slug de la cita o el ?tenant= del enlace si
  // se puede saber; sin ninguno (enlace manage pelón) se asume demo,
  // como hasta ahora. En otro tenant nunca se publica contacto ajeno.
  const demoTenant = !tenantSlug || tenantSlug === 'demo';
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
      const r = await publicApi.availability({ tenant: data?.tenant?.slug ?? 'demo', serviceId, clinicId, doctorId, date });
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
    try { await publicApi.cancelManage(token); setConfirmCancel(false); setNotice('Tu cita fue cancelada. Esperamos verte pronto.'); await load(); }
    catch (e) { setCancelError(errMsg(e)); } // visible dentro del modal, no detrás
    finally { busyRef.current = ''; setBusy(''); }
  }
  async function doReschedule() {
    if (!slot || busyRef.current) return;
    busyRef.current = 'reschedule';
    setBusy('reschedule'); setError('');
    try {
      await publicApi.rescheduleManage(token, slot.startAt);
      setRescheduling(false); setNotice(`¡Listo! Tu cita quedó reagendada para el ${fmtDateTime(slot.startAt)}.`);
      await load();
    } catch (e) {
      // El horario pudo ocuparse: se deselecciona para no confirmar el
      // mismo a ciegas; el error trae Reintentar para recargar la lista.
      setSlot(null); setSlotsError(errMsg(e));
    }
    finally { busyRef.current = ''; setBusy(''); }
  }

  return <div className="min-h-dvh bg-[color-mix(in_srgb,var(--site-soft,#f6e8ea)_40%,white)] text-ink">
    <style>{`@media (prefers-reduced-motion: reduce){*,*::before,*::after{transition-duration:.01ms!important;scroll-behavior:auto!important}}`}</style>
    <div className="bg-ink px-4 py-2 text-center text-[13px] font-semibold tracking-wide text-white">
      DEMO{data?.tenant?.name ? ` · ${data.tenant.name}` : ''} — plataforma en demostración, aún no opera con pacientes reales
    </div>
    <main id="contenido" tabIndex={-1} className="mx-auto w-full max-w-2xl px-4 py-10 sm:py-16">
      <a href={homeHref} className="mb-8 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-[var(--site-primary-strong,#a55e6a)] hover:underline"><ArrowLeft className="size-4" /> Volver al inicio</a>
      <div className="mb-8 text-center">
        <span className="mx-auto mb-4 grid size-16 place-items-center rounded-full bg-[var(--site-soft,#f6e8ea)] text-[var(--site-primary-strong,#a55e6a)]"><Flower2 className="size-8" /></span>
        <h1 className="font-serif text-4xl">Tu cita</h1>
        <p className="mt-2 flex items-center justify-center gap-1.5 text-sm text-ink/65"><ShieldCheck className="size-4 text-[var(--site-primary-strong,#a55e6a)]" /> Enlace seguro y personal — no lo compartas</p>
        {(contactAddress || contactEmail) && <p className="mt-1.5 break-all text-sm text-ink/65">
          {contactAddress}{contactAddress && contactEmail ? ' · ' : ''}
          {contactEmail && <a className="inline-flex min-h-11 items-center font-medium text-[var(--site-primary-strong,#a55e6a)] hover:underline" href={`mailto:${contactEmail}`}>{contactEmail}</a>}</p>}
        {(contactPhone || contactWhatsapp) && <>
          <p className="flex flex-wrap items-center justify-center gap-x-4 text-sm text-ink/65">
            {contactPhone && <a className="inline-flex min-h-11 items-center gap-1.5 px-1 font-medium text-[var(--site-primary-strong,#a55e6a)] hover:underline" href={phoneHref(contactPhone)} aria-label={`Llamar al consultorio: ${contactPhone}`}><Phone className="size-4" /> {contactPhone}</a>}
            {contactWhatsapp && <a className="inline-flex min-h-11 items-center gap-1.5 px-1 font-medium text-[var(--site-primary-strong,#a55e6a)] hover:underline" href={whatsappHref(contactWhatsapp)} target="_blank" rel="noreferrer" aria-label={`WhatsApp del consultorio: ${contactWhatsapp}`}><MessageCircle className="size-4" /> WhatsApp {contactWhatsapp}</a>}
          </p>
          <p className="text-xs text-ink/60">Teléfono y WhatsApp: solo contacto directo. Los avisos de tu cita llegan por correo o Messenger; en esta demo esa automatización está en prueba y aún no envía mensajes reales.</p>
        </>}
      </div>

      {loading ? <Spinner label="Cargando tu cita…" />
        : error && !data ? <div className="space-y-4">
            <EmptyState title="No encontramos tu cita" description={`${error} Revisa que el enlace esté completo o agenda una cita nueva.`}
              action={<div className="flex gap-3"><Button variant="outline" className="hover:brightness-95" style={SITE_BTN_OUTLINE} onClick={() => void load()}><RefreshCw className="size-4" /> Reintentar</Button>
              <Button className="hover:brightness-95" onClick={() => { location.href = bookingHref; }}>Agendar cita</Button></div>} />
          </div>
        : !appt ? <div className="[overflow-wrap:anywhere]"><EmptyState title="No encontramos tu cita" description={`La respuesta del servidor no trajo una cita. Revisa que el enlace esté completo${contactPhone ? ` o contáctanos al ${contactPhone}` : ''}${contactEmail ? ` o a ${contactEmail}` : ''}.`}
            action={<div className="flex flex-wrap justify-center gap-3"><Button variant="outline" className="hover:brightness-95" style={SITE_BTN_OUTLINE} onClick={() => void load()}><RefreshCw className="size-4" /> Reintentar</Button>
            <Button className="hover:brightness-95" onClick={() => { location.href = bookingHref; }}>Agendar cita</Button></div>} /></div>
        : <div className="space-y-5">
            {notice && <Alert tone="success">{notice}</Alert>}
            {error && <Alert>{error}
              <Button size="sm" variant="outline" className="mt-3 block w-full hover:brightness-95 sm:ml-3 sm:mt-0 sm:inline-flex sm:w-auto" style={SITE_BTN_OUTLINE}
                onClick={() => void load()}><RefreshCw className="size-4" /> Reintentar</Button></Alert>}
            <Card className="overflow-hidden">
              <div className="bg-gradient-to-r from-[var(--site-soft,#f6e8ea)] via-[color-mix(in_srgb,var(--site-accent,#9b7ebd)_18%,white)] to-[var(--site-soft,#f6e8ea)] px-6 py-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="font-serif text-2xl capitalize">{fmtDateTime(appt.startAt)}</p>
                  <Badge tone={cancelled ? 'red' : 'green'}>{STATUS_LABEL[appt.status] ?? appt.status}</Badge>
                </div>
                {appt.code && <p className="mt-1 text-sm text-ink/65">Código de cita: <strong className="tracking-wide">{appt.code}</strong></p>}
              </div>
              <dl className="space-y-4 px-6 py-6">
                {data?.patient?.fullName && <Row icon={<UserRound className="size-5" />} label="Paciente" value={data.patient.fullName} />}
                <Row icon={<Stethoscope className="size-5" />} label="Servicio" value={appt.serviceName || nameOf(data?.service) || 'Consulta'} />
                {fmtMoney(data?.service?.priceCents) && <Row icon={<ShieldCheck className="size-5" />} label="Precio"
                  value={`${fmtMoney(data?.service?.priceCents)} MXN · precio permanente`} />}
                {nameOf(data?.doctor) && <Row icon={<UserRound className="size-5" />} label="Doctora" value={nameOf(data?.doctor)} />}
                {nameOf(data?.clinic) && <Row icon={<MapPin className="size-5" />} label="Consultorio"
                  value={[nameOf(data?.clinic), contactAddress].filter(Boolean).join(' · ')} />}
              </dl>
            </Card>

            <p className="rounded-2xl bg-[var(--site-soft,#f6e8ea)] px-4 py-3 text-sm leading-relaxed text-ink/70" role="note">
              {scheduleText}
              {demoAvailability !== false && <>{' '}<strong className="font-semibold">Disponibilidad de ejemplo (demo):</strong>{' '}
                los horarios mostrados aún no reflejan las citas ya agendadas en el consultorio. La disponibilidad
                real se mostrará al conectar el espejo de Google Calendar; mientras tanto, tu horario queda sujeto
                a confirmación.</>}
            </p>

            {cancelled ? <Alert tone="info">Esta cita está cancelada. Si necesitas otra, agenda una nueva cuando quieras.
                <Button size="sm" className="mt-3 block w-full hover:brightness-95 sm:ml-3 sm:mt-0 sm:inline-flex sm:w-auto" onClick={() => { location.href = bookingHref; }}>Agendar nueva cita</Button></Alert>
              : past ? <Alert tone="info">Esta cita ya pasó. Gracias por tu visita.
                  <Button size="sm" className="mt-3 block w-full hover:brightness-95 sm:ml-3 sm:mt-0 sm:inline-flex sm:w-auto" onClick={() => { location.href = bookingHref; }}>Agendar otra cita</Button></Alert>
              : !canModify ? <Alert tone="info">Esta cita está en un estado que ya no permite cancelar ni reagendar en línea ({STATUS_LABEL[appt.status] ?? appt.status}).
                {(contactPhone || contactEmail) && <> Si necesitas ayuda, contáctanos{contactPhone && <> al <a className="font-semibold underline" href={phoneHref(contactPhone)}>{contactPhone}</a></>}{contactEmail && <> o a <a className="break-all font-semibold underline" href={`mailto:${contactEmail}`}>{contactEmail}</a></>}.</>}
                <Button size="sm" className="mt-3 block w-full hover:brightness-95 sm:ml-3 sm:mt-0 sm:inline-flex sm:w-auto" onClick={() => { location.href = bookingHref; }}>Agendar otra cita</Button></Alert>
              : canModify && !rescheduling && <div className="grid gap-3 sm:grid-cols-2">
                  <Button size="lg" className="hover:brightness-95" onClick={() => setRescheduling(true)}><CalendarDays className="size-5" /> Reagendar</Button>
                  <Button size="lg" variant="outline" className="border-red-200 text-red-700 hover:bg-red-50" onClick={() => { setCancelError(''); setConfirmCancel(true); }}>
                    <CalendarX2 className="size-5" /> Cancelar cita</Button>
                </div>}

            {rescheduling && canModify && <Card className="p-6">
              <h2 className="font-serif text-2xl">Elige tu nuevo horario</h2>
              <p className="mt-3 rounded-2xl bg-[var(--site-soft,#f6e8ea)] px-4 py-3 text-sm leading-relaxed text-ink/70" role="note">
                {demoAvailability !== false && <><strong className="font-semibold">Disponibilidad de ejemplo (demo):</strong>{' '}
                  estos horarios aún no reflejan las citas ya agendadas en el consultorio. La disponibilidad real se
                  mostrará al conectar el espejo de Google Calendar; mientras tanto, tu nuevo horario quedará sujeto
                  a confirmación.{' '}</>}
                {scheduleText}
              </p>
              <div className="-mx-1 mt-4 flex snap-x gap-2 overflow-x-auto px-1 pb-2" role="group" aria-label="Fecha">
                {days.map(d => { const closed = closedIn(hours, d.date); return <button key={d.date} type="button" disabled={closed}
                  onClick={() => setDate(d.date)} aria-pressed={date === d.date}
                  aria-label={closed ? `${d.label}: sin consulta` : d.label}
                  className={cx('flex min-h-[68px] w-[64px] shrink-0 flex-col items-center justify-center rounded-2xl border-2 py-3 capitalize transition',
                    closed ? 'cursor-not-allowed border-[color-mix(in_srgb,var(--site-accent,#9b7ebd)_18%,white)] bg-[color-mix(in_srgb,var(--site-accent,#9b7ebd)_7%,white)] text-ink/35'
                    : date === d.date ? 'cursor-pointer border-[var(--site-accent-strong,#7a5aa0)] bg-gradient-to-b from-[var(--site-primary-strong,#a55e6a)] to-[var(--site-accent-strong,#7a5aa0)] text-white shadow-[0_10px_24px_-10px_color-mix(in_srgb,var(--site-accent,#9b7ebd)_55%,transparent)]'
                    : 'cursor-pointer border-[color-mix(in_srgb,var(--site-primary-strong,#a55e6a)_50%,#a67c72)] bg-white hover:border-[var(--site-primary-strong,#a55e6a)]')}>
                  <span className="text-[11px] font-semibold uppercase opacity-80">{d.dow}</span>
                  <span className="font-serif text-xl leading-none">{d.dayNum}</span>
                  {closed && <span className="mt-1 text-[10px] font-semibold normal-case">Sin consulta</span>}</button>; })}
              </div>
              <p className="mt-1 text-sm capitalize text-ink/65">{days.find(d => d.date === date)?.label} · hora de Ciudad de México</p>
              {slotsLoading ? <Spinner label="Buscando horarios…" />
                : slotsError ? <div className="mt-4 space-y-3"><Alert>{slotsError}</Alert><Button variant="outline" className="hover:brightness-95" style={SITE_BTN_OUTLINE} onClick={() => void loadSlots()}>Reintentar</Button></div>
                : slots.length === 0 ? <EmptyState title="Sin horarios este día" description="Prueba con otra fecha de los próximos 14 días, o vuelve y conserva tu horario actual." />
                : <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-4" role="group" aria-label="Hora">
                    {slots.map(s => <button key={s.startAt} type="button" onClick={() => setSlot(s)} aria-pressed={slot?.startAt === s.startAt}
                      className={cx('min-h-11 cursor-pointer rounded-2xl border-2 py-3 text-sm font-semibold transition',
                        slot?.startAt === s.startAt ? 'border-[var(--site-accent-strong,#7a5aa0)] bg-gradient-to-b from-[var(--site-primary-strong,#a55e6a)] to-[var(--site-accent-strong,#7a5aa0)] text-white shadow-[0_10px_24px_-10px_color-mix(in_srgb,var(--site-accent,#9b7ebd)_55%,transparent)]' : 'border-[color-mix(in_srgb,var(--site-primary-strong,#a55e6a)_50%,#a67c72)] bg-white hover:border-[var(--site-primary-strong,#a55e6a)] hover:bg-[var(--site-soft,#f6e8ea)]')}>
                      {fmtTime(s.startAt)}</button>)}
                  </div>}
              <div className="mt-5 flex gap-3">
                <Button variant="ghost" onClick={() => setRescheduling(false)} disabled={!!busy}>Volver</Button>
                <Button className="flex-1 hover:brightness-95" disabled={!slot} loading={busy === 'reschedule'} onClick={() => void doReschedule()}>
                  <CheckCircle2 className="size-4" /> Confirmar nuevo horario</Button>
              </div>
            </Card>}
          </div>}
    </main>

    <Modal open={confirmCancel} onClose={() => { if (!busy) setConfirmCancel(false); }} title="¿Cancelar tu cita?">
      <p className="leading-relaxed text-ink/70">Se liberará tu horario{appt ? <> del <strong className="capitalize">{fmtDateTime(appt.startAt)}</strong></> : ''} y podrás agendar una nueva cuando quieras. Esta acción no se puede deshacer.</p>
      {cancelError && <Alert className="mt-4">{cancelError}</Alert>}
      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        <Button variant="outline" className="hover:brightness-95" style={SITE_BTN_OUTLINE} onClick={() => setConfirmCancel(false)} disabled={!!busy}>No, conservarla</Button>
        <Button variant="danger" loading={busy === 'cancel'} onClick={() => void doCancel()}>Sí, cancelar cita</Button>
      </div>
    </Modal>
  </div>;
}
function Row({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return <div className="flex items-start gap-3">
    <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--site-soft,#f6e8ea)] text-[var(--site-primary-strong,#a55e6a)]">{icon}</span>
    <div><dt className="text-xs font-semibold uppercase tracking-wider text-ink/65">{label}</dt>
    <dd className="mt-0.5 font-medium">{value}</dd></div></div>;
}
