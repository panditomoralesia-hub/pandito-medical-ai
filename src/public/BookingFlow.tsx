import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { CalendarDays, Check, ChevronLeft, ChevronRight, Clock, Copy, Mail, MapPin, MessageCircle, PartyPopper, ShieldCheck, Star, Stethoscope, Building2, UserRound } from 'lucide-react';
import { publicApi, ApiError, errMsg, fmtMoney, fmtDateTime, fmtTime, STATUS_LABEL, type Slot, type NotifyChannel, type CreateAppointmentResult } from '../lib/api';
import { Button, Input, Label, FieldError, Alert, Badge, Spinner, EmptyState, cx } from '../components/ui';
import { fmtHour, phoneHref, whatsappHref, type NormSite } from './data';
import TurnstileWidget from './Turnstile';

const TZ = 'America/Mexico_City';
function nextDays(n: number): { date: string; label: string; dow: string; dayNum: string }[] {
  const out = []; const now = new Date();
  for (let i = 0; i < n; i++) {
    const d = new Date(now.getTime() + i * 86400000);
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    out.push({
      date,
      label: new Intl.DateTimeFormat('es-MX', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(d),
      dow: new Intl.DateTimeFormat('es-MX', { timeZone: TZ, weekday: 'short' }).format(d).replace('.', ''),
      dayNum: new Intl.DateTimeFormat('es-MX', { timeZone: TZ, day: 'numeric' }).format(d),
    });
  }
  return out;
}
const STEPS = ['Servicio', 'Consultorio', 'Fecha y hora', 'Tus datos', 'Confirmar'];

/** UUID para Idempotency-Key (36 caracteres seguros, dentro de 16–128).
 *  crypto.randomUUID exige contexto seguro; el respaldo con
 *  getRandomValues cubre orígenes donde no exista. */
function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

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


export default function BookingFlow({ site, initialServiceId, initialStep = 0, onClose, apiDown = false }:
  { site: NormSite; initialServiceId?: string; initialStep?: number; onClose: () => void; apiDown?: boolean }) {
  const validInitial = initialServiceId && site.services.some(sv => sv.id === initialServiceId) ? initialServiceId : undefined;
  // Enlace directo (?reservar=1&serviceId=...): entra directo a fecha y hora.
  const [step, setStep] = useState(validInitial && site.clinics.length && site.doctors.length ? initialStep : 0);
  const [serviceId, setServiceId] = useState(validInitial ?? site.featured?.id ?? site.services[0]?.id ?? '');
  const [clinicId, setClinicId] = useState(site.clinics[0]?.id ?? '');
  // Doctora inicial consistente con el consultorio inicial: doctors[0]
  // podría atender en otro consultorio y el enlace directo (paso 2) se
  // saltaría la elección, reservando una pareja consultorio/doctora que
  // no existe. Sin doctora para ese consultorio queda '' y el paso 1
  // muestra el aviso con contacto directo, sin callejón.
  const [doctorId, setDoctorId] = useState(site.clinics[0]
    ? site.doctors.find(d => !d.clinicId || d.clinicId === site.clinics[0].id)?.id ?? '' : '');
  const days = useMemo(() => nextDays(14), []);
  const isClosedDay = (dateStr: string) => {
    const dow = new Date(`${dateStr}T12:00:00Z`).getUTCDay();
    const h = site.hours.find(x => x.day === dow);
    return !!h && h.closed && site.hours.some(x => !x.closed);
  };
  const [date, setDate] = useState(() => (days.find(d => !isClosedDay(d.date)) ?? days[0]).date);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [slotsError, setSlotsError] = useState('');
  const [fullName, setFullName] = useState(''); const [phone, setPhone] = useState(''); const [email, setEmail] = useState('');
  const [channel, setChannel] = useState<NotifyChannel>('email'); // (6) default correo: Messenger exige vinculación previa
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [result, setResult] = useState<CreateAppointmentResult | null>(null);
  // Idempotencia: una clave UUID por reserva, generada al abrir el
  // formulario (este componente se monta al abrir el modal). Criterio de
  // reutilización: solo reintentos con la MISMA huella de payload
  // (tenant, servicio, consultorio, doctora, horario, paciente y canal;
  // el token de Turnstile no cuenta, cambia en cada intento). Cualquier
  // cambio sustancial en esos campos regenera la clave, porque ya es
  // otra reserva; tras un éxito también se regenera, para que una
  // segunda cita nunca comparta clave con la anterior.
  const idempotencyRef = useRef<{ key: string; fingerprint: string | null }>(
    { key: newIdempotencyKey(), fingerprint: null });
  // Guard síncrono anti doble envío: el estado (submitting) tarda un
  // render en bloquear el botón y un doble toque/Enter en el mismo tick
  // dispararía dos POST (la idempotencia salvaría la cita, pero la lista
  // de espera no tiene clave y quedaría duplicada).
  const confirmInFlight = useRef(false);
  const waitlistInFlight = useRef(false);
  const [copied, setCopied] = useState(false);
  const [waitlistMode, setWaitlistMode] = useState(false);
  const [waitlistSent, setWaitlistSent] = useState(false);
  const [waitlistSubmitting, setWaitlistSubmitting] = useState(false);
  const [copyError, setCopyError] = useState(false);
  // Aviso demo: solo se oculta con availabilityDemo=false explícito
  // (espejo de Google conectado). Arranca con lo que diga /site, si lo dice,
  // y /availability manda en cuanto responde.
  const [availabilityDemo, setAvailabilityDemo] = useState<boolean | undefined>(site.availabilityDemo);
  // Turnstile: solo si /site mandó siteKey. Sin clave no hay widget ni
  // token y la reserva sigue igual; con clave pero sin exigencia del
  // servidor, un widget que falle tampoco bloquea.
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [turnstileWidgetError, setTurnstileWidgetError] = useState(false);
  const turnstileGate = !!site.turnstileSiteKey && site.turnstileRequired && !turnstileToken;
  // Mala configuración (secret sin site key): el servidor exigirá token y
  // no hay widget que resolver. Se avisa desde el inicio y se bloquea el
  // envío, en vez de dejar que la paciente complete todo y reciba un 403.
  const turnstileMisconfigured = site.turnstileRequired && !site.turnstileSiteKey;
  const resetTurnstile = () => { setTurnstileToken(''); setTurnstileResetKey(k => k + 1); };
  const turnstileWidget = site.turnstileSiteKey ? <div className="space-y-2">
    <TurnstileWidget siteKey={site.turnstileSiteKey} resetKey={turnstileResetKey}
      onToken={t => { setTurnstileToken(t); if (t) setTurnstileWidgetError(false); }}
      onError={() => setTurnstileWidgetError(true)} />
    {turnstileWidgetError && site.turnstileRequired && <div className="space-y-2">
      <p className="text-sm text-red-700" role="alert">No pudimos cargar la verificación de seguridad. Revisa tu conexión e inténtalo de nuevo.{(site.phone || site.email) && <> Si sigue fallando, agenda directamente
        {site.phone && <> al <a className="font-semibold underline" href={phoneHref(site.phone)}>{site.phone}</a></>}
        {site.email && <> o a <a className="break-all font-semibold underline" href={`mailto:${site.email}`}>{site.email}</a></>}.</>}</p>
      <Button type="button" variant="outline" className="hover:brightness-95" style={SITE_BTN_OUTLINE}
        onClick={() => { setTurnstileWidgetError(false); resetTurnstile(); }}>Reintentar verificación</Button>
    </div>}
  </div> : null;

  const service = site.services.find(s => s.id === serviceId);
  const clinic = site.clinics.find(c => c.id === clinicId);
  const doctor = site.doctors.find(d => d.id === doctorId);
  const doctorsForClinic = site.doctors.filter(d => !d.clinicId || d.clinicId === clinicId);
  // Sin respaldo a todas las doctoras: ofrecer una de otro consultorio
  // crearía una pareja consultorio/doctora inválida. Si el consultorio
  // no tiene doctora, la lista queda vacía y el paso 1 muestra el aviso
  // con contacto directo en vez de dejar reservar mal.
  const doctorOptions = doctorsForClinic;
  // Lugares del día derivados del horario real (lun–vie 16:40–20:40 y
  // chequeo de 40 min = 6 lugares), igual que en el hero.
  const weekday = site.hours.find(h => h.day === 1 && h.ranges.length) ?? site.hours.find(h => h.ranges.length);
  const dayStarts: string[] = [];
  if (weekday && service?.duration) {
    const toMin = (t: string) => { const m = t.match(/(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; };
    for (let t = toMin(weekday.ranges[0].open); t + service.duration <= toMin(weekday.ranges[0].close); t += service.duration)
      dayStarts.push(fmtHour(`${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`));
  }

  // Secuencia anti-carrera: cambiar de fecha rápido no debe dejar los
  // horarios de una respuesta vieja sobre la fecha nueva.
  const slotsSeq = useRef(0);
  const loadSlots = useCallback(async () => {
    if (!serviceId || !clinicId || !doctorId) return;
    const seq = ++slotsSeq.current;
    setLoadingSlots(true); setSlotsError(''); setSlot(null);
    try {
      const r = await publicApi.availability({ tenant: site.tenantSlug, serviceId, clinicId, doctorId, date });
      if (seq !== slotsSeq.current) return;
      if (typeof r.availabilityDemo === 'boolean') setAvailabilityDemo(r.availabilityDemo);
      else if (typeof r.googleMirrorConnected === 'boolean') setAvailabilityDemo(!r.googleMirrorConnected);
      setSlots((r.slots ?? []).filter(s => new Date(s.startAt).getTime() > Date.now()));
    } catch (e) { if (seq === slotsSeq.current) { setSlots([]); setSlotsError(errMsg(e)); } }
    finally { if (seq === slotsSeq.current) setLoadingSlots(false); }
  }, [serviceId, clinicId, doctorId, date, site.tenantSlug]);

  useEffect(() => { if (step === 2) void loadSlots(); }, [step, loadSlots]);

  function validateData(): boolean {
    const e: Record<string, string> = {};
    if (fullName.trim().length < 3) e.fullName = 'Escribe tu nombre completo.';
    if (phone.replace(/\D/g, '').length < 10) e.phone = 'Escribe un teléfono válido de 10 dígitos.';
    if (channel !== 'messenger' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) e.email = 'Escribe un correo válido, para tu comprobante.';
    else if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) e.email = 'Ese correo no se ve válido; corrígelo o déjalo vacío.';
    if (!consent) e.consent = 'Necesitamos tu consentimiento para gestionar tu cita.';
    setErrors(e); return Object.keys(e).length === 0;
  }

  async function confirm() {
    if (submitting || confirmInFlight.current) return; // doble toque no debe disparar dos creaciones
    if (!slot) { setSubmitError('Todavía no elegiste horario. Elige uno o anótate en la lista de espera.'); setStep(2); return; }
    if (!validateData()) { setStep(3); return; }
    if (turnstileMisconfigured) { setSubmitError('La reserva en línea está pausada por una configuración de seguridad incompleta. Contáctanos directamente para agendar.'); return; }
    if (turnstileGate) { setSubmitError('Completa la verificación de seguridad para confirmar tu cita.'); return; }
    const payload = {
      tenantSlug: site.tenantSlug, serviceId, clinicId, doctorId, startAt: slot.startAt,
      patient: { fullName: fullName.trim(), phone: phone.trim(), email: email.trim() },
      notifyChannel: channel, consent: true as const,
    };
    // Huella de la reserva: si cambió algo sustancial desde el intento
    // anterior, clave nueva; si es el mismo payload (reintento tras red
    // caída o respuesta perdida), se reutiliza y el servidor responde
    // replay sin duplicar la cita.
    const fingerprint = JSON.stringify(payload);
    if (idempotencyRef.current.fingerprint !== null
      && idempotencyRef.current.fingerprint !== fingerprint) {
      idempotencyRef.current = { key: newIdempotencyKey(), fingerprint: null };
    }
    idempotencyRef.current.fingerprint = fingerprint;
    confirmInFlight.current = true;
    setSubmitting(true); setSubmitError('');
    try {
      const r = await publicApi.createAppointment({
        ...payload,
        idempotencyKey: idempotencyRef.current.key,
        ...(turnstileToken ? { turnstileToken } : {}),
      });
      // Éxito (o replay): la siguiente reserva estrena clave y el token
      // de Turnstile ya se consumió, no debe reusarse.
      idempotencyRef.current = { key: newIdempotencyKey(), fingerprint: null };
      setTurnstileToken('');
      setResult(r);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'idempotency_conflict') {
        // Misma clave con datos distintos: no debería pasar con la huella,
        // pero si el servidor lo detecta, se estrena clave y la paciente
        // revisa antes de reintentar (nunca se reenvía a ciegas).
        idempotencyRef.current = { key: newIdempotencyKey(), fingerprint: null };
        setSubmitError('Los datos cambiaron respecto a tu intento anterior y no pudimos confirmar así. Revisa tu cita y toca “Confirmar mi cita” otra vez.');
      } else setSubmitError(errMsg(e));
      if (turnstileToken) resetTurnstile();
    }
    finally { confirmInFlight.current = false; setSubmitting(false); }
  }

  function startWaitlist() { setWaitlistMode(true); setWaitlistSent(false); setErrors({}); setSubmitError(''); setStep(3); }
  async function joinWaitlist() {
    if (waitlistSubmitting || waitlistInFlight.current || !validateData()) return;
    if (turnstileMisconfigured) { setSubmitError('La lista de espera en línea está pausada por una configuración de seguridad incompleta. Contáctanos directamente.'); return; }
    if (turnstileGate) { setSubmitError('Completa la verificación de seguridad para anotarte en la lista de espera.'); return; }
    waitlistInFlight.current = true;
    setWaitlistSubmitting(true); setSubmitError('');
    try {
      await publicApi.waitlist({ tenantSlug: site.tenantSlug, serviceId, clinicId, doctorId,
        patient: { fullName: fullName.trim(), phone: phone.trim(), email: email.trim() },
        preferredDate: date, notifyChannel: channel, consent: true,
        ...(turnstileToken ? { turnstileToken } : {}) });
      // Token consumido: si desde "Ver otras fechas" reserva un horario,
      // confirmar no debe mandar este token ya usado (403 seguro).
      if (turnstileToken) resetTurnstile();
      setWaitlistSent(true);
    } catch (e) { setSubmitError(errMsg(e)); if (turnstileToken) resetTurnstile(); }
    finally { waitlistInFlight.current = false; setWaitlistSubmitting(false); }
  }

  if (apiDown) return <div className="space-y-4">
    <Alert tone="info"><strong>Agenda no disponible por el momento.</strong> El servicio de citas no respondió, así que no podemos tomar reservas ni lista de espera en línea ahorita. Inténtalo de nuevo en unos minutos{(site.phone || site.whatsapp || site.email) ? ' o contacta directamente al consultorio' : ''}.</Alert>
    {(site.phone || site.whatsapp || site.email) && <p className="flex flex-wrap justify-center gap-2 text-sm">
      {site.phone && <a className="inline-flex min-h-11 items-center rounded-full border border-[var(--site-accent,#9b7ebd)] px-4 font-semibold text-[var(--site-accent-strong,#6d4c8f)]" href={phoneHref(site.phone)}>Llamar {site.phone}</a>}
      {site.whatsapp && <a className="inline-flex min-h-11 items-center rounded-full border border-[var(--site-accent,#9b7ebd)] px-4 font-semibold text-[var(--site-accent-strong,#6d4c8f)]" href={whatsappHref(site.whatsapp)} target="_blank" rel="noreferrer">WhatsApp {site.whatsapp}</a>}
      {site.email && <a className="inline-flex min-h-11 items-center break-all rounded-full border border-[var(--site-accent,#9b7ebd)] px-4 font-semibold text-[var(--site-accent-strong,#6d4c8f)]" href={`mailto:${site.email}`}>{site.email}</a>}
    </p>}
    <Button className="w-full hover:brightness-95" onClick={onClose}>Entendido</Button>
  </div>;

  if (waitlistSent) return <div className="text-center">
    <span className="mx-auto mb-4 grid size-16 place-items-center rounded-full bg-emerald-100 text-emerald-700"><Check className="size-8" /></span>
    <h3 className="font-serif text-3xl">¡Quedaste en lista de espera!</h3>
    <p className="mx-auto mt-2 max-w-md text-ink/65">Te anotamos para <strong>{service?.name ?? 'tu servicio'}</strong> el <span className="capitalize">{days.find(d => d.date === date)?.label ?? date}</span>. Tu registro quedó guardado: si se libera un lugar, el consultorio puede contactarte por {channel === 'messenger' ? 'Messenger (solo si ya escribiste a la página del consultorio)' : channel === 'both' ? 'correo electrónico o Messenger (Messenger solo si ya escribiste a la página del consultorio)' : 'correo electrónico'} para ofrecerte el horario. En esta demo el aviso no es automático ni está garantizado. Esto todavía no es una cita confirmada.</p>
    <div className="mt-6 flex flex-wrap justify-center gap-3">
      <Button variant="outline" className="hover:brightness-95" style={SITE_BTN_OUTLINE} onClick={() => { setWaitlistSent(false); setWaitlistMode(false); setStep(2); }}>Ver otras fechas</Button>
      <Button className="hover:brightness-95" onClick={onClose}>Cerrar</Button>
    </div>
    <p className="mt-4 text-xs text-ink/65">DEMO — plataforma en demostración. No se envió ningún mensaje real todavía.</p>
  </div>;

  if (result) {
    const rawManage = (result.manageUrl ?? '').trim();
    // Solo mismo origen: un manageUrl a otro host no se enlaza tal cual;
    // se reconstruye desde el token en este origen.
    let manage = '';
    try {
      const u = new URL(rawManage, location.origin);
      if (u.origin === location.origin && u.pathname.startsWith('/manage/')) manage = u.href;
    } catch { /* se reconstruye abajo */ }
    if (!manage && result.manageToken) manage = `${location.origin}/manage/${encodeURIComponent(result.manageToken)}`;
    // Replay idempotente: la cita ya existía de un intento anterior y el
    // servidor no reentrega el enlace seguro (manageUrl/token vacíos).
    const replay = result.idempotentReplay === true;
    return <div className="text-center">
      <span className="mx-auto mb-4 grid size-16 place-items-center rounded-full bg-emerald-100 text-emerald-700"><PartyPopper className="size-8" /></span>
      <h3 className="font-serif text-3xl">{replay ? 'Tu cita ya estaba agendada' : '¡Tu cita quedó agendada!'}</h3>
      <p className="mt-2 text-ink/65">{replay
        ? 'Detectamos que este mismo intento ya había creado tu cita, así que no se duplicó. Este es tu folio:'
        : 'Guarda tu código y tu enlace seguro. Con ese enlace puedes ver, cancelar o reagendar tu cita cuando quieras.'}</p>
      <div className="mx-auto mt-6 max-w-md space-y-3 rounded-3xl border border-[color-mix(in_srgb,var(--site-primary-strong,#a55e6a)_50%,#a67c72)] bg-white p-6 text-left shadow-sm">
        <div className="flex items-center justify-between"><span className="text-sm text-ink/65">Código de cita</span><Badge tone="gold" className="text-sm">{result.appointment.code || result.appointment.id.slice(0, 8).toUpperCase()}</Badge></div>
        <div className="flex items-center justify-between gap-4"><span className="text-sm text-ink/65">Servicio</span><span className="text-right font-medium">{result.appointment.serviceName || service?.name}</span></div>
        {fullName.trim() && <div className="flex items-center justify-between gap-4"><span className="text-sm text-ink/65">Paciente</span><span className="text-right font-medium">{fullName.trim()}</span></div>}
        {clinic?.name && <div className="flex items-center justify-between gap-4"><span className="text-sm text-ink/65">Consultorio</span><span className="text-right font-medium">{clinic.name}</span></div>}
        <div className="flex items-center justify-between gap-4"><span className="text-sm text-ink/65">Fecha y hora</span><span className="text-right font-medium capitalize">{fmtDateTime(result.appointment.startAt)}{result.appointment.endAt ? ` a ${fmtTime(result.appointment.endAt)}` : ''}</span></div>
        <div className="flex items-center justify-between"><span className="text-sm text-ink/65">Estado</span><Badge tone="green">{STATUS_LABEL[result.appointment.status] ?? result.appointment.status}</Badge></div>
        {service?.showPrice && fmtMoney(result.appointment.priceCents || service.priceCents) && <div className="flex items-center justify-between gap-4"><span className="text-sm text-ink/65">Precio</span><span className="text-right font-medium">{fmtMoney(result.appointment.priceCents || service.priceCents)} MXN · precio permanente</span></div>}
        {(doctor?.name || site.doctorName) && <div className="flex items-center justify-between gap-4"><span className="text-sm text-ink/65">Doctora</span><span className="text-right font-medium">{doctor?.name || site.doctorName}</span></div>}
        {site.address && <div className="flex items-start justify-between gap-4"><span className="flex items-center gap-1 text-sm text-ink/65"><MapPin className="size-4 text-[var(--site-accent-strong,#7a5aa0)]" />Dirección</span><span className="text-right font-medium">{site.address}</span></div>}
        {manage ? <div className="border-t border-dashed border-[color-mix(in_srgb,var(--site-primary,#b76e79)_35%,transparent)] pt-3">
          <p className="mb-1 flex items-center gap-1.5 text-sm text-ink/65"><ShieldCheck className="size-4 text-[var(--site-primary-strong,#a55e6a)]" /> Enlace seguro para gestionar tu cita</p>
          <p className="break-all rounded-xl bg-[var(--site-soft,#f6e8ea)] px-3 py-2 text-[13px]">{manage}</p>
          {result.manageTokenExpiresAt && !Number.isNaN(new Date(result.manageTokenExpiresAt).getTime())
            && new Date(result.manageTokenExpiresAt).getTime() > Date.now()
            && <p className="mt-1.5 text-xs text-ink/65">Este enlace deja de funcionar el <span className="capitalize">{fmtDateTime(result.manageTokenExpiresAt)}</span>.</p>}
        </div> : <div className="border-t border-dashed border-[color-mix(in_srgb,var(--site-primary,#b76e79)_35%,transparent)] pt-3">
          <p className="text-sm leading-relaxed text-ink/65">{replay
            ? <>Tu enlace seguro para ver, cancelar o reagendar quedó en tu comprobante original y, por seguridad, no se vuelve a mostrar aquí. Guarda tu folio{site.phone || site.email ? ' y, si perdiste el enlace, contáctanos' : ''}</>
            : <>No recibimos tu enlace de gestión. Guarda tu código de cita{(site.phone || site.email) && ' y contáctanos'}</>}
            {site.phone && <> al <a className="font-semibold text-[var(--site-primary-strong,#a55e6a)] underline" href={phoneHref(site.phone)}>{site.phone}</a></>}
            {site.email && <> o a <a className="break-all font-semibold text-[var(--site-primary-strong,#a55e6a)] underline" href={`mailto:${site.email}`}>{site.email}</a></>}.</p>
        </div>}
      </div>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {manage && <><Button variant="outline" className="hover:brightness-95" style={SITE_BTN_OUTLINE} onClick={async () => { try { await navigator.clipboard.writeText(manage); setCopied(true); setCopyError(false); } catch { setCopyError(true); } }}>
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />} {copied ? '¡Enlace copiado!' : 'Copiar enlace'}</Button>
        <Button className="hover:brightness-95" onClick={() => { location.href = manage; }}>Ver mi cita</Button></>}
        <Button variant="ghost" onClick={onClose}>Cerrar</Button>
      </div>
      {copyError && <Alert className="mx-auto mt-4 max-w-md">No pudimos copiar el enlace automáticamente. Selecciónalo arriba y cópialo manualmente; no lo compartas con nadie.</Alert>}
      <p className="mx-auto mt-4 max-w-md text-xs leading-relaxed text-ink/65">Esta pantalla es tu constancia: guarda tu código{manage ? ' y tu enlace seguro' : ''}.
        {availabilityDemo !== false ? 'Como la disponibilidad de esta demo es de ejemplo hasta conectar el espejo de Google Calendar, tu horario queda sujeto a confirmación del consultorio. ' : ''}
        La automatización por correo y Messenger está en prueba en esta demo y aún no envía mensajes reales,
        así que no esperes confirmación por esos canales todavía. DEMO — plataforma en demostración.</p>
    </div>;
  }

  const canNext = step === 0 ? !!serviceId : step === 1 ? !!clinicId && doctorOptions.some(d => d.id === doctorId) : step === 2 ? !!slot : true;
  const optionCls = (active: boolean) => cx('w-full cursor-pointer rounded-3xl border-2 p-4 text-left transition-all duration-200 sm:p-5',
    active ? 'border-[var(--site-primary-strong,#a55e6a)] bg-[var(--site-soft,#f6e8ea)] shadow-[0_10px_24px_-12px_color-mix(in_srgb,var(--site-primary,#b76e79)_45%,transparent)]' : 'border-[color-mix(in_srgb,var(--site-primary-strong,#a55e6a)_50%,#a67c72)] bg-white hover:border-[var(--site-primary-strong,#a55e6a)] hover:bg-[var(--site-soft,#f6e8ea)]');

  // El servicio estrella va primero en la lista de reserva, venga como
  // venga el orden del API (la preselección ya era el destacado).
  const orderedServices = [...site.services].sort((a, b) =>
    (b.id === site.featured?.id ? 1 : 0) - (a.id === site.featured?.id ? 1 : 0));

  return <div>
    {turnstileMisconfigured && <div className="mb-5"><Alert tone="info">
      <strong>Reserva en línea pausada:</strong> falta completar la configuración de seguridad del sitio,
      así que ahorita no podemos confirmar citas ni lista de espera por aquí.
      {(site.phone || site.email) && <> Puedes agendar directamente
        {site.phone && <> al <a className="font-semibold underline" href={phoneHref(site.phone)}>{site.phone}</a></>}
        {site.email && <> o a <a className="break-all font-semibold underline" href={`mailto:${site.email}`}>{site.email}</a></>}.</>}
    </Alert></div>}
    <p className="sr-only" aria-live="polite">Paso {step + 1} de {STEPS.length}: {STEPS[step]}</p>
    <ol className="mb-6 flex items-center gap-1 sm:gap-2" aria-label="Progreso">
      {STEPS.map((s, i) => <li key={s} className="flex flex-1 items-center gap-1 sm:gap-2">
        <button type="button" disabled={i >= step} onClick={() => setStep(i)}
          aria-current={i === step ? 'step' : undefined}
          aria-label={i < step ? `Volver al paso ${i + 1}: ${s}` : `Paso ${i + 1}: ${s}`}
          className={cx('grid size-11 shrink-0 place-items-center rounded-full text-sm font-semibold transition', i < step ? 'cursor-pointer bg-[var(--site-primary-strong,#a55e6a)] text-white' : i === step ? 'bg-[var(--site-primary-strong,#a55e6a)] text-white ring-4 ring-[color-mix(in_srgb,var(--site-primary,#b76e79)_25%,transparent)] disabled:opacity-100' : 'bg-[var(--site-soft,#f6e8ea)] text-ink/65 disabled:opacity-100')}>
          {i < step ? <Check className="size-4" /> : i + 1}</button>
        <span className={cx('hidden text-xs font-medium md:block', i === step ? 'text-ink' : 'text-ink/65')}>{s}</span>
        {i < STEPS.length - 1 && <span className={cx('h-px flex-1', i < step ? 'bg-[var(--site-primary,#b76e79)]' : 'bg-[color-mix(in_srgb,var(--site-primary,#b76e79)_28%,white)]')} />}
      </li>)}
    </ol>

    {step > 0 && service && <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-[color-mix(in_srgb,var(--site-accent,#9b7ebd)_30%,white)] bg-gradient-to-r from-[var(--site-soft,#f6e8ea)] to-[color-mix(in_srgb,var(--site-accent,#9b7ebd)_12%,white)] px-5 py-4">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 font-serif text-lg leading-tight">
          {service.id === site.featured?.id && <Star className="size-4 shrink-0 text-[var(--site-accent-strong,#7a5aa0)]" />}{service.name}</p>
        <p className="mt-0.5 text-sm text-ink/65">{[doctor?.name || site.doctorName, service.duration ? `${service.duration} minutos` : ''].filter(Boolean).join(' · ')}</p>
      </div>
      <div className="flex items-center gap-3">
        {service.showPrice && fmtMoney(service.priceCents) && <span className="text-right">
          <span className="block font-serif text-2xl leading-none text-[var(--site-primary-strong,#8a4b58)]">{fmtMoney(service.priceCents)}</span>
          <span className="text-xs font-medium text-ink/60">MXN · precio permanente</span></span>}
        <button type="button" onClick={() => setStep(0)} className="min-h-11 cursor-pointer rounded-full border border-[var(--site-accent,#9b7ebd)] bg-white/80 px-4 text-sm font-semibold text-[var(--site-accent-strong,#6d4c8f)] transition hover:bg-[color-mix(in_srgb,var(--site-accent,#9b7ebd)_16%,white)]">Cambiar</button>
      </div>
    </div>}

    {step === 0 && <div className="space-y-3">
      <h3 className="flex items-center gap-2 font-serif text-2xl"><Stethoscope className="size-6 text-[var(--site-primary-strong,#a55e6a)]" /> ¿Qué servicio necesitas?</h3>
      {site.services.length === 0 && <><EmptyState title="Sin servicios por ahora" description="Vuelve pronto o contáctanos directamente." />
        <p className="flex flex-wrap justify-center gap-2 text-sm">
          {site.phone && <a className="inline-flex min-h-11 items-center rounded-full border border-[var(--site-accent,#9b7ebd)] px-4 font-semibold text-[var(--site-accent-strong,#6d4c8f)]" href={phoneHref(site.phone)}>Llamar {site.phone}</a>}
          {site.whatsapp && <a className="inline-flex min-h-11 items-center rounded-full border border-[var(--site-accent,#9b7ebd)] px-4 font-semibold text-[var(--site-accent-strong,#6d4c8f)]" href={whatsappHref(site.whatsapp)} target="_blank" rel="noreferrer">WhatsApp {site.whatsapp}</a>}
          {site.email && <a className="inline-flex min-h-11 items-center break-all rounded-full border border-[var(--site-accent,#9b7ebd)] px-4 font-semibold text-[var(--site-accent-strong,#6d4c8f)]" href={`mailto:${site.email}`}>{site.email}</a>}
        </p></>}
      {orderedServices.map(s => <button key={s.id} type="button" onClick={() => setServiceId(s.id)} className={optionCls(serviceId === s.id)} aria-pressed={serviceId === s.id}>
        <span className="flex items-start justify-between gap-3"><span className="font-serif text-lg">{s.name}
          {s.id === site.featured?.id && <Badge tone="lila" className="ml-2 align-middle"><Star className="size-3.5" /> Servicio estrella</Badge>}</span>
          {s.showPrice && fmtMoney(s.priceCents) && <Badge tone="gold">{fmtMoney(s.priceCents)}</Badge>}</span>
        {s.id === site.featured?.id && site.featured.includes.length > 0
          ? <span className="mt-2.5 flex flex-wrap gap-1.5">{site.featured.includes.map(inc =>
              <span key={inc} className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--site-accent,#9b7ebd)_16%,white)] px-2.5 py-1 text-xs font-medium text-[var(--site-accent-strong,#6d4c8f)]"><Check className="size-3" />{inc}</span>)}</span>
          : s.description && <span className="mt-1 block text-sm leading-relaxed text-ink/65">{s.description}</span>}
        {s.duration && <span className="mt-2 flex items-center gap-1 text-xs font-medium text-[var(--site-primary-strong,#a55e6a)]"><Clock className="size-3.5" /> {s.duration} minutos aprox.</span>}
      </button>)}
    </div>}

    {step === 1 && <div className="space-y-6">
      <div className="space-y-3">
        <h3 className="flex items-center gap-2 font-serif text-2xl"><Building2 className="size-6 text-[var(--site-primary-strong,#a55e6a)]" /> Consultorio</h3>
        {site.clinics.length === 0 && <EmptyState title="Consultorio por confirmar" description={`Aún no hay consultorio disponible para reservar en línea. Vuelve pronto o contáctanos${site.email ? ` a ${site.email}` : ''}${site.phone ? ` o al ${site.phone}` : ''}.`} />}
        {site.clinics.map(c => <button key={c.id} type="button" onClick={() => { setClinicId(c.id); const d = site.doctors.find(x => !x.clinicId || x.clinicId === c.id); setDoctorId(d?.id ?? ''); }} className={optionCls(clinicId === c.id)} aria-pressed={clinicId === c.id}>
          <span className="font-serif text-lg">{c.name}</span>
          {(c.address || c.city) && <span className="mt-1 block text-sm text-ink/65">{[c.address, c.city].filter(Boolean).join(', ')}</span>}
        </button>)}
      </div>
      <div className="space-y-3">
        <h3 className="flex items-center gap-2 font-serif text-2xl"><UserRound className="size-6 text-[var(--site-primary-strong,#a55e6a)]" /> Doctora</h3>
        {doctorOptions.length === 0 && <EmptyState title="Doctora por confirmar" description={`Aún no hay doctora disponible para reservar en línea. Vuelve pronto o contáctanos${site.email ? ` a ${site.email}` : ''}${site.phone ? ` o al ${site.phone}` : ''}.`} />}
        {(site.clinics.length === 0 || doctorOptions.length === 0) && <p className="flex flex-wrap justify-center gap-2 text-sm">
          {site.phone && <a className="inline-flex min-h-11 items-center rounded-full border border-[var(--site-accent,#9b7ebd)] px-4 font-semibold text-[var(--site-accent-strong,#6d4c8f)]" href={phoneHref(site.phone)}>Llamar {site.phone}</a>}
          {site.whatsapp && <a className="inline-flex min-h-11 items-center rounded-full border border-[var(--site-accent,#9b7ebd)] px-4 font-semibold text-[var(--site-accent-strong,#6d4c8f)]" href={whatsappHref(site.whatsapp)} target="_blank" rel="noreferrer">WhatsApp {site.whatsapp}</a>}
          {site.email && <a className="inline-flex min-h-11 items-center break-all rounded-full border border-[var(--site-accent,#9b7ebd)] px-4 font-semibold text-[var(--site-accent-strong,#6d4c8f)]" href={`mailto:${site.email}`}>{site.email}</a>}
        </p>}
        {doctorOptions.map(d => <button key={d.id} type="button" onClick={() => setDoctorId(d.id)} className={optionCls(doctorId === d.id)} aria-pressed={doctorId === d.id}>
          <span className="font-serif text-lg">{d.name}</span>
          {d.title && <span className="mt-1 block text-sm text-ink/65">{d.title}</span>}
        </button>)}
      </div>
    </div>}

    {step === 2 && <div>
      <h3 className="flex items-center gap-2 font-serif text-2xl"><CalendarDays className="size-6 text-[var(--site-primary-strong,#a55e6a)]" /> Elige fecha y hora</h3>
      {availabilityDemo !== false && <div className="mt-4 flex items-start gap-3 rounded-3xl border border-[color-mix(in_srgb,var(--site-accent,#9b7ebd)_30%,white)] bg-gradient-to-r from-[var(--site-soft,#f6e8ea)] via-white to-[color-mix(in_srgb,var(--site-accent,#9b7ebd)_12%,white)] px-4 py-3.5 shadow-[0_8px_20px_-12px_color-mix(in_srgb,var(--site-primary,#b76e79)_40%,transparent)] sm:px-5"
        role="note" aria-label="Aviso sobre la disponibilidad en esta demostración">
        <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--site-accent,#9b7ebd)_16%,white)] text-[var(--site-accent-strong,#7a5aa0)]">
          <CalendarDays className="size-5" aria-hidden="true" />
        </span>
        <p className="min-w-0 text-sm leading-relaxed text-ink/70">
          <strong className="font-semibold text-[var(--site-primary-strong,#8a4b58)]">Plataforma en demostración.</strong>{' '}
          Estos horarios son de ejemplo: todavía no reflejan las citas ya agendadas en el calendario del consultorio.{' '}
          La disponibilidad real se confirmará al conectar ese calendario; mientras tanto, el horario que elijas quedará sujeto a confirmación.
        </p>
      </div>}
      <div className="-mx-1 mt-4 flex snap-x gap-2 overflow-x-auto px-1 pb-2" role="group" aria-label="Fecha">
        {days.map(d => { const closed = isClosedDay(d.date); return <button key={d.date} type="button" disabled={closed}
          onClick={() => { setDate(d.date); setWaitlistSent(false); setWaitlistMode(false); }} aria-pressed={date === d.date}
          aria-label={closed ? `${d.label}: sin consulta` : d.label}
          className={cx('flex min-h-[68px] w-[64px] shrink-0 flex-col items-center justify-center rounded-2xl border-2 py-3 capitalize transition',
            closed ? 'cursor-not-allowed border-[color-mix(in_srgb,var(--site-accent,#9b7ebd)_18%,white)] bg-[color-mix(in_srgb,var(--site-accent,#9b7ebd)_7%,white)] text-ink/35'
            : date === d.date ? 'cursor-pointer border-[var(--site-accent-strong,#7a5aa0)] bg-gradient-to-b from-[var(--site-primary-strong,#a55e6a)] to-[var(--site-accent-strong,#7a5aa0)] text-white shadow-[0_10px_24px_-10px_color-mix(in_srgb,var(--site-accent,#9b7ebd)_55%,transparent)]'
            : 'cursor-pointer border-[color-mix(in_srgb,var(--site-primary-strong,#a55e6a)_50%,#a67c72)] bg-white hover:border-[var(--site-accent-strong,#7a5aa0)]')}>
          <span className="text-[11px] font-semibold uppercase tracking-wide opacity-80">{d.dow}</span>
          <span className="font-serif text-xl leading-none">{d.dayNum}</span>
          {closed && <span className="mt-1 text-[10px] font-semibold normal-case">Sin consulta</span>}
        </button>; })}
      </div>
      <p className="mt-1 text-sm capitalize text-ink/65">{days.find(d => d.date === date)?.label} · hora de Ciudad de México</p>
      {dayStarts.length > 0 && service?.duration && <p className="mt-1 text-sm font-medium text-ink/70">
        {site.hours.filter(h => h.ranges.length).map(h => h.day).sort().join(',') === '1,2,3,4,5'
          ? 'Consulta de lunes a viernes · ' : 'Consulta · '}
        {dayStarts.length} lugares al día de {service.duration} minutos
        {' '}(primera cita {dayStarts[0]}, última {dayStarts[dayStarts.length - 1]}).</p>}
      {loadingSlots ? <Spinner label="Buscando horarios disponibles…" />
        : slotsError ? <div className="mt-4 space-y-3"><Alert>{slotsError}</Alert>
            <div className="flex flex-wrap gap-3">
              <Button variant="outline" className="hover:brightness-95" style={SITE_BTN_OUTLINE} onClick={() => void loadSlots()}>Reintentar</Button>
              <Button variant="secondary" className="hover:brightness-95" onClick={startWaitlist}>Anotarme en lista de espera</Button>
            </div></div>
        : slots.length === 0 ? <div className="mt-4 space-y-3">
            <EmptyState title="No hay horarios este día" description="Prueba con otra fecha de los próximos 14 días, o déjanos tus datos en la lista de espera: tu registro queda guardado y el consultorio puede contactarte si se libera un lugar. El aviso no es automático ni está garantizado en esta demo." />
            <Button variant="secondary" className="w-full hover:brightness-95" onClick={startWaitlist}>Anotarme en lista de espera</Button>
          </div>
        : <><div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3" role="group" aria-label="Hora">
            {slots.map(s => <button key={s.startAt} type="button" onClick={() => { setSlot(s); setWaitlistMode(false); }} aria-pressed={slot?.startAt === s.startAt}
              className={cx('min-h-16 cursor-pointer rounded-2xl border-2 px-2 py-3 transition',
                slot?.startAt === s.startAt ? 'border-[var(--site-accent-strong,#7a5aa0)] bg-gradient-to-b from-[var(--site-primary-strong,#a55e6a)] to-[var(--site-accent-strong,#7a5aa0)] text-white shadow-[0_10px_24px_-10px_color-mix(in_srgb,var(--site-accent,#9b7ebd)_55%,transparent)]' : 'border-[color-mix(in_srgb,var(--site-primary-strong,#a55e6a)_50%,#a67c72)] bg-white hover:border-[var(--site-accent-strong,#7a5aa0)] hover:bg-[color-mix(in_srgb,var(--site-accent,#9b7ebd)_12%,white)]')}>
              <span className="block text-base font-bold">{fmtTime(s.startAt)}</span>
              <span className={cx('block text-xs', slot?.startAt === s.startAt ? 'text-white/85' : 'text-ink/60')}>
                {service?.duration ? `${service.duration} min · termina ${fmtTime(s.endAt)}` : `termina ${fmtTime(s.endAt)}`}</span>
            </button>)}
          </div>
          <p className="mt-3 text-center text-sm text-ink/65">¿Ningún horario te queda este día?{' '}
            <button type="button" onClick={startWaitlist}
              className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-[var(--site-primary-strong,#a55e6a)] underline">
              Anotarme en lista de espera</button></p></>}
    </div>}

    {step === 3 && <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (waitlistMode) void joinWaitlist(); else if (validateData()) setStep(4); }} noValidate>
      <h3 className="flex items-center gap-2 font-serif text-2xl"><UserRound className="size-6 text-[var(--site-primary-strong,#a55e6a)]" /> {waitlistMode ? 'Tus datos para la lista de espera' : 'Tus datos'}</h3>
      {waitlistMode && <Alert tone="info">Sin horario por ahora: déjanos tus datos para el <span className="capitalize">{days.find(d => d.date === date)?.label ?? date}</span> y tu registro quedará guardado; si se libera un lugar, el consultorio puede contactarte. El aviso no es automático ni está garantizado en esta demo, y no es una cita confirmada todavía.</Alert>}
      <div><Label htmlFor="bk-name">Nombre completo *</Label>
        <Input id="bk-name" autoComplete="name" placeholder="Ej. María Fernanda López" value={fullName} onChange={e => setFullName(e.target.value)}
          aria-invalid={!!errors.fullName} aria-describedby={errors.fullName ? 'bk-name-error' : undefined} />
        <div id="bk-name-error"><FieldError>{errors.fullName}</FieldError></div></div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><Label htmlFor="bk-phone">Teléfono (10 dígitos) *</Label>
          <Input id="bk-phone" type="tel" autoComplete="tel" inputMode="tel" placeholder="462 000 0000" value={phone} onChange={e => setPhone(e.target.value)}
            aria-invalid={!!errors.phone} aria-describedby={errors.phone ? 'bk-phone-error' : undefined} />
          <div id="bk-phone-error"><FieldError>{errors.phone}</FieldError></div></div>
        <div><Label htmlFor="bk-email">Correo electrónico{channel === 'messenger' ? ' (opcional)' : ' *'}</Label>
          <Input id="bk-email" type="email" autoComplete="email" placeholder="tu@correo.com" value={email} onChange={e => setEmail(e.target.value)}
            aria-invalid={!!errors.email} aria-describedby={errors.email ? 'bk-email-error' : undefined} />
          <div id="bk-email-error"><FieldError>{errors.email}</FieldError></div></div>
      </div>
      <fieldset aria-describedby="bk-channel-note">
        <legend className="mb-2 text-sm font-medium text-ink/80">{waitlistMode
          ? '¿Por dónde puede contactarte el consultorio si se libera un lugar?'
          : '¿Cómo quieres recibir tu confirmación y recordatorios?'}</legend>
        <div className="grid grid-cols-3 gap-2">
          {([['email', 'Correo', Mail], ['messenger', 'Messenger', MessageCircle], ['both', 'Ambos', ShieldCheck]] as const).map(([v, label, Icon]) =>
            <button key={v} type="button" onClick={() => setChannel(v)} aria-pressed={channel === v}
              className={cx('flex cursor-pointer flex-col items-center gap-1.5 rounded-2xl border-2 py-3.5 text-sm font-semibold transition',
                channel === v ? 'border-[var(--site-primary-strong,#a55e6a)] bg-[var(--site-soft,#f6e8ea)] text-[var(--site-primary-strong,#8a4b58)]' : 'border-[color-mix(in_srgb,var(--site-primary-strong,#a55e6a)_50%,#a67c72)] bg-white text-ink/65 hover:border-[var(--site-primary-strong,#a55e6a)]')}>
              <Icon className="size-5" />{label}</button>)}
        </div>
        <p id="bk-channel-note" className="mt-2 text-sm leading-relaxed text-ink/65">
          Messenger solo se vincula si primero escribes a la página de Facebook del consultorio; sin ese paso no podemos enviarte avisos por ahí. En esta demo la automatización por correo y Messenger está en prueba y aún no envía mensajes reales{waitlistMode ? ', así que el aviso de lista de espera no es automático ni está garantizado' : '; tu código y tu enlace seguro se muestran en pantalla al confirmar'}.{site.phone ? ` El teléfono y WhatsApp del consultorio (${site.phone}) son solo contacto directo, no un canal de recordatorios.` : ''}
          {site.messengerUrl && <> <a className="inline-flex min-h-11 items-center font-semibold text-[var(--site-primary-strong,#a55e6a)] underline" href={site.messengerUrl} target="_blank" rel="noreferrer">Escribir a la página</a></>}
        </p>
      </fieldset>
      <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-[var(--site-soft,#f6e8ea)] p-4 text-sm leading-relaxed text-ink/75">
        <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)}
          aria-invalid={!!errors.consent} aria-describedby={errors.consent ? 'bk-consent-error' : undefined}
          className="mt-0.5 size-5 shrink-0 cursor-pointer accent-[var(--site-primary-strong,#a55e6a)]" />
        <span>{waitlistMode
          ? 'Acepto que mis datos se usen solo para guardar mi registro en la lista de espera y que el consultorio pueda contactarme por el canal elegido si se libera un lugar. *'
          : 'Acepto que mis datos se usen solo para gestionar mi cita y enviarme confirmaciones y recordatorios por el canal elegido. *'}</span>
      </label>
      <div id="bk-consent-error"><FieldError>{errors.consent}</FieldError></div>
      {waitlistMode && turnstileWidget}
      {submitError && <Alert>{submitError}</Alert>}
      <div className="flex gap-3 pt-1">
        <Button type="button" variant="ghost" onClick={() => setStep(2)} disabled={waitlistSubmitting}><ChevronLeft className="size-4" /> Atrás</Button>
        {waitlistMode
          ? <Button type="submit" className="flex-1 hover:brightness-95" loading={waitlistSubmitting} disabled={turnstileMisconfigured}>{waitlistSubmitting ? 'Anotándote…' : 'Anotarme en lista de espera'}</Button>
          : <Button type="submit" className="flex-1 hover:brightness-95">Revisar y confirmar <ChevronRight className="size-4" /></Button>}
      </div>
    </form>}

    {step === 4 && !slot && <div className="space-y-4">
      <Alert tone="info">Todavía no elegiste horario, así que no hay cita que confirmar. Elige un horario disponible o anótate en la lista de espera.</Alert>
      <div className="flex flex-col gap-3 sm:flex-row">
        <Button variant="ghost" onClick={() => setStep(3)}><ChevronLeft className="size-4" /> Atrás</Button>
        <Button className="flex-1 hover:brightness-95" onClick={() => setStep(2)}>Elegir horario</Button>
        <Button variant="secondary" className="flex-1 hover:brightness-95" onClick={startWaitlist}>Lista de espera</Button>
      </div>
    </div>}
    {step === 4 && slot && <div>
      <h3 className="font-serif text-2xl">Confirma tu cita</h3>
      <dl className="mt-4 space-y-3 rounded-3xl border border-[color-mix(in_srgb,var(--site-primary-strong,#a55e6a)_50%,#a67c72)] bg-white p-6">
        {([['Servicio', service?.name], ['Consultorio', clinic?.name], ['Doctora', doctor?.name],
           ['Fecha y hora', slot ? fmtDateTime(slot.startAt) : ''], ['Paciente', fullName],
           ['Avisos por (automatización en prueba en esta demo)', channel === 'email' ? 'Correo electrónico' : channel === 'messenger' ? 'Messenger (solo si ya escribiste a la página)' : 'Correo y Messenger (Messenger solo si ya escribiste a la página)'],
           ...(site.address ? [['Dirección', site.address]] : []),
           ...(service?.showPrice && fmtMoney(service.priceCents) ? [['Precio', `${fmtMoney(service.priceCents)} MXN · precio permanente`]] : [])] as [string, string | undefined][])
          .map(([k, v]) => <div key={k} className="flex items-start justify-between gap-4">
            <dt className="text-sm text-ink/65">{k}</dt><dd className="text-right font-medium">{v}</dd></div>)}
      </dl>
      {submitError && <Alert className="mt-4">{submitError} {submitError.includes('horario') && 'Vuelve al paso de fecha y hora para elegir otro.'}
        {submitError.includes('horario') && <Button size="sm" variant="outline" className="mt-3 block w-full hover:brightness-95 sm:ml-3 sm:mt-0 sm:inline-flex sm:w-auto" style={SITE_BTN_OUTLINE}
          onClick={() => { setSubmitError(''); setStep(2); }}>Elegir otro horario</Button>}</Alert>}
      {turnstileWidget && <div className="mt-5">{turnstileWidget}</div>}
      <div className="mt-5 flex gap-3">
        <Button variant="ghost" onClick={() => setStep(3)} disabled={submitting}><ChevronLeft className="size-4" /> Atrás</Button>
        <Button className="flex-1 hover:brightness-95" size="lg" loading={submitting} disabled={turnstileMisconfigured} onClick={() => void confirm()}>
          {submitting ? 'Agendando…' : 'Confirmar mi cita'}</Button>
      </div>
      <p className="mt-3 text-center text-xs leading-relaxed text-ink/65">Sin pago en línea. Puedes cancelar o reagendar desde tu enlace seguro.{availabilityDemo !== false ? ' Demo: la disponibilidad es de ejemplo hasta conectar el espejo de Google Calendar, así que tu horario queda sujeto a confirmación.' : ''}{site.disclaimer ? ` ${site.disclaimer}` : ''}</p>
    </div>}

    {step < 3 && <div className="mt-6 flex gap-3">
      {step > 0 && <Button variant="ghost" onClick={() => setStep(step - 1)}><ChevronLeft className="size-4" /> Atrás</Button>}
      {/* Con horario elegido ya no es lista de espera: si venía de ese
          modo (Atrás desde tus datos) y escoge horario, el paso 3 debe
          ser reserva normal, no seguir anotando en waitlist. */}
      <Button className="flex-1 hover:brightness-95" size="lg" disabled={!canNext}
        onClick={() => { if (step === 2 && slot) setWaitlistMode(false); setStep(step + 1); }}>
        Continuar <ChevronRight className="size-4" /></Button>
    </div>}
  </div>;
}
export { nextDays };
