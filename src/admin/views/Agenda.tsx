import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import timeGridPlugin from '@fullcalendar/timegrid';
import listPlugin from '@fullcalendar/list';
import interactionPlugin from '@fullcalendar/interaction';
// Sin este plugin FullCalendar ignora timeZone="America/Mexico_City"
// (solo conoce local/UTC) y pinta las citas en UTC: 19:20 México se
// veía 1:20 a.m. y Día/Semana salían libres. Luxon le da la zona real.
import luxonPlugin from '@fullcalendar/luxon3';
import esLocale from '@fullcalendar/core/locales/es';
import type { DateSelectArg, DatesSetArg, EventClickArg, EventInput } from '@fullcalendar/core';
import { Ban, CalendarPlus, CheckCircle2, Clock3, PhoneCall, RefreshCw, RotateCcw, XCircle } from 'lucide-react';
import { Alert, Badge, Button, EmptyState, Input, Label, Modal, Select, Spinner, Textarea } from '../../components';
import { adminApi, ApiError, apiGet, apiPatch, apiPost, authApi, errMsg, googleApi, STATUS_LABEL, type Role } from '../../lib/api';
import {
  apptEnd, apptStart, fmtWhen, fromLocalInput, PageHeader, STATUS_COLOR, STATUS_OPTIONS,
  StatusBadge, toLocalInput, type AdminAppointment, type Toast,
} from '../ui';

interface Meta {
  clinics: { id: string; name: string; isActive?: number }[];
  doctors: { id: string; fullName?: string; full_name?: string; name?: string; clinicId?: string; clinic_id?: string; isActive?: number }[];
  services: {
    id: string; name: string; durationMinutes?: number; duration_minutes?: number;
    priceCents?: number | null; price_cents?: number | null;
    bufferBeforeMinutes?: number; buffer_before_minutes?: number;
    bufferAfterMinutes?: number; buffer_after_minutes?: number;
    clinicId?: string | null; clinic_id?: string | null;
    doctorId?: string | null; doctor_id?: string | null;
    isActive?: number; active?: number;
  }[];
}
interface Blocked {
  id: string; startsAt?: string; startAt?: string; endsAt?: string; endAt?: string;
  reason?: string | null; clinicId?: string | null; clinic_id?: string | null;
  doctorId?: string | null; doctor_id?: string | null;
}
interface ExternalBusy { id?: string; startsAt?: string; startAt?: string; endsAt?: string; endAt?: string; doctorId?: string | null; doctor_id?: string | null }
interface HourRow {
  clinicId?: string; clinic_id?: string; doctorId?: string | null; doctor_id?: string | null;
  dayOfWeek?: number; day_of_week?: number;
  openTime?: string; open_time?: string; closeTime?: string; close_time?: string;
  isActive?: number; is_active?: number;
}
interface ScheduleBlock { day: number; open: string; close: string }

const doctorName = (d: Meta['doctors'][number]) => d.fullName ?? d.full_name ?? d.name ?? 'Doctora';
const validMinutes = (n: unknown, fallback: number) =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 480 ? Math.round(n) : fallback;
/** Duración de la consulta sin separación (la que se anuncia). */
const serviceMinutes = (s?: Meta['services'][number]) => {
  const n = validMinutes(s?.durationMinutes ?? s?.duration_minutes, 40);
  return n >= 5 ? n : 40;
};
const serviceBuffer = (s?: Meta['services'][number]) =>
  validMinutes(s?.bufferBeforeMinutes ?? s?.buffer_before_minutes, 0)
  + validMinutes(s?.bufferAfterMinutes ?? s?.buffer_after_minutes, 0);
/** Precio del servicio en centavos si la API lo trae; null = no inventar. */
const servicePriceCents = (s?: Meta['services'][number]): number | null => {
  const n = s?.priceCents ?? s?.price_cents;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
};
const pesosShort = (cents: number) => `$${(cents / 100).toLocaleString('es-MX', { maximumFractionDigits: cents % 100 === 0 ? 0 : 2 })}`;
/**
 * Tiempo que la cita ocupa en la agenda: el servidor suma duración +
 * buffers (mínimo 15) para ends_at, traslapes y slots. Los chips y la
 * rejilla deben usar esto, no solo la duración anunciada, o un lugar con
 * separación se vería libre pegado al siguiente.
 */
const serviceDuration = (s?: Meta['services'][number]) =>
  Math.max(15, serviceMinutes(s) + serviceBuffer(s));
const serviceActive = (s: Meta['services'][number]) => (s.isActive ?? s.active ?? 1) === 1;
// Clínica/doctora fijas del servicio (si las trae /meta): el servidor
// rechaza cualquier otro combo con 422, así que no se ofrecen.
const serviceClinicId = (s?: Meta['services'][number]) => s?.clinicId ?? s?.clinic_id ?? null;
const serviceDoctorId = (s?: Meta['services'][number]) => s?.doctorId ?? s?.doctor_id ?? null;
// Doctora/clínica inactiva no se ofrece para agendar ni bloquear (el
// servidor también la rechaza para citas vivas; aquí ni se ofrece).
const rowActive = (r: { isActive?: number }) => (r.isActive ?? 1) === 1;

// La franja visible sale de GET /api/admin/business-hours (Horarios manda).
// Solo si esa lectura falla o aún no llega se usa esta referencia conocida
// (lun–vie 16:40–20:40, chequeo 40 min) y la UI lo dice; no es la fuente.
const FALLBACK_BLOCKS: ScheduleBlock[] = [1, 2, 3, 4, 5].map((day) => ({ day, open: '16:40', close: '20:40' }));
const DAY_SHORT = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const toHHMM = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const dowOfDate = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

/** Inicios de rejilla de un día según los bloques de Horarios y la duración. */
function slotStartsForDay(blocks: ScheduleBlock[], day: number, duration: number): string[] {
  const starts = new Set<string>();
  for (const b of blocks.filter((x) => x.day === day)) {
    for (let t = toMin(b.open); t + duration <= toMin(b.close); t += duration) starts.add(toHHMM(t));
  }
  return [...starts].sort();
}
function allSlotStarts(blocks: ScheduleBlock[], duration: number): string[] {
  return [...new Set(blocks.flatMap((b) => slotStartsForDay(blocks, b.day, duration)))].sort();
}
/**
 * Siguiente inicio de rejilla que además se ve libre en lo ya cargado
 * (citas/bloqueos del rango visible). Es una sugerencia: el servidor
 * revalida ocupación y horario al guardar.
 */
function nextSlotLocal(
  blocks: ScheduleBlock[], duration: number,
  isOccupied: (date: string, time: string) => boolean,
): string {
  const nowLocal = toLocalInput(new Date().toISOString()); // YYYY-MM-DDTHH:mm en México
  const [date, time] = nowLocal.split('T');
  const base = new Date(`${date}T12:00:00Z`);
  const usable = blocks.length ? blocks : FALLBACK_BLOCKS;
  for (let add = 0; add < 14; add++) {
    const day = new Date(base.getTime() + add * 86400000);
    const iso = day.toISOString().slice(0, 10);
    const slot = slotStartsForDay(usable, day.getUTCDay(), duration)
      .find((t) => (add > 0 || t > time) && !isOccupied(iso, t));
    if (slot) return `${iso}T${slot}`;
  }
  return `${date}T${allSlotStarts(usable, duration)[0] ?? '16:40'}`;
}

// Matriz de transiciones del servidor (worker/routes/admin.ts PATCH
// /appointments/:id). El mismo estado siempre se ofrece (guardar
// notas/reagendar sin cambiar estado). confirmed/waiting pueden cerrar
// directo a «completed». Los terminales solo reabren a «confirmed» y el
// servidor exige clinic_admin/superadmin e inicio futuro: a doctora y
// recepción ni se les ofrece (sería una opción muerta, 409 seguro).
const TRANSITIONS: Record<string, string[]> = {
  pending: ['confirmed', 'cancelled'],
  reserved: ['confirmed', 'waiting', 'cancelled', 'no_show'],
  confirmed: ['waiting', 'completed', 'cancelled', 'no_show'],
  waiting: ['in_consultation', 'completed', 'cancelled', 'no_show'],
  in_consultation: ['completed'],
  completed: [],
  no_show: [],
  cancelled: [],
};
const TERMINAL = new Set(['completed', 'no_show', 'cancelled']);
const CANCELLABLE = new Set(['pending', 'reserved', 'confirmed', 'waiting']);
const ACTIVE_STATUSES = new Set(['pending', 'reserved', 'confirmed', 'waiting', 'in_consultation']);
const transitionOptions = (status: string, isAdmin: boolean) => [
  status,
  ...(TRANSITIONS[status] ?? []).filter((s) => s !== status),
  ...(TERMINAL.has(status) && isAdmin ? ['confirmed'] : []),
];

// Auto-refresco conservador: una lectura por minuto como máximo en uso
// normal, sin lecturas con la pestaña oculta o sin conexión. Al volver a
// la pestaña puede adelantarse, pero nunca más de una vez cada 30 s. Cada
// vista decide además si está en un momento seguro (sin modal ni guardado
// en curso) y devuelve false si debe esperar; en ese caso no se consume el
// turno y el siguiente intervalo/foco lo reintenta.
const AUTO_REFRESH_MS = 60_000;
const AUTO_REFRESH_MIN_GAP_MS = 30_000;
const META_REFRESH_MS = 5 * 60_000;
function useSafeAutoRefresh(refresh: () => boolean, enabled = true) {
  const refreshRef = useRef(refresh);
  useEffect(() => { refreshRef.current = refresh; }, [refresh]);
  useEffect(() => {
    if (!enabled) return;
    let lastAttemptAt = Date.now();
    const maybeRefresh = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      const now = Date.now();
      if (now - lastAttemptAt < AUTO_REFRESH_MIN_GAP_MS) return;
      if (refreshRef.current()) lastAttemptAt = now;
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') maybeRefresh();
    };
    const interval = window.setInterval(maybeRefresh, AUTO_REFRESH_MS);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', maybeRefresh);
    window.addEventListener('online', maybeRefresh);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', maybeRefresh);
      window.removeEventListener('online', maybeRefresh);
    };
  }, [enabled]);
}
const fmtClock = (date: Date) => new Intl.DateTimeFormat('es-MX', {
  timeZone: 'America/Mexico_City', hour: 'numeric', minute: '2-digit', hour12: true,
}).format(date);
// El estado se nombra siempre; el color es solo un apoyo. Un estado que la
// API traiga y esta vista no conozca no se disfraza de otro: se anuncia
// como no reconocido y conserva su valor real para poder reportarlo.
const statusLabel = (status: string) => STATUS_LABEL[status]
  ?? (status.trim() ? `Estado no reconocido (${status})` : 'Estado sin especificar');
const statusKindLabel = (status: string) => ACTIVE_STATUSES.has(status)
  ? 'Activa · ocupa lugar'
  : TERMINAL.has(status)
    ? 'Estado final · no ocupa lugar'
    : 'Estado no reconocido · ocupación por confirmar con el servidor';
const statusEventClasses = (status: string) => {
  switch (status) {
    case 'waiting':
    case 'in_consultation':
      return ['ring-2', 'ring-inset', 'ring-white/80'];
    case 'completed':
      return ['opacity-80'];
    case 'cancelled':
      return ['opacity-70', 'line-through'];
    case 'no_show':
      return ['opacity-70'];
    default:
      return [];
  }
};

function SlotChips({ date, starts, occupied, selectedTime, onPick, disabled = false }: {
  date: string; starts: string[]; occupied: Set<string>;
  selectedTime: string; onPick: (time: string) => void; disabled?: boolean;
}) {
  if (!date) return null;
  if (starts.length === 0) {
    return <p className="a-muted mt-2 text-sm">Ese día no tiene horario en Horarios y bloqueos (cerrado). Puedes cambiar la fecha; si guardas así, el servidor puede rechazarlo.</p>;
  }
  return (
    <div className="mt-2">
      <p className="a-muted text-base">Toca una hora libre para elegirla. Las horas en <strong className="text-red-700">rojo</strong> ya están ocupadas (el servidor confirma al guardar):</p>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3" role="group" aria-label="Lugares disponibles ese día">
        {starts.map((t) => {
          const taken = occupied.has(t);
          const selected = selectedTime === t;
          return (
            <button key={t} type="button" disabled={taken || disabled}
              aria-pressed={selected}
              title={taken ? `${t} ya está ocupado` : `Usar ${t}`}
              onClick={() => onPick(t)}
              className="flex min-h-16 flex-col items-center justify-center gap-0.5 rounded-2xl border-2 px-3 py-2 text-center motion-safe:transition disabled:cursor-not-allowed"
              style={taken
                ? { background: '#fde8e8', borderColor: '#f1b6b6', color: '#b91c1c' }
                : selected
                  ? { background: 'var(--a-accent)', borderColor: 'var(--a-accent)', color: 'var(--a-on-accent)' }
                  : { background: 'var(--a-surface)', borderColor: 'var(--a-border)', color: 'var(--a-text)' }}>
              <span className="text-xl font-bold leading-none">{t}</span>
              <span className="text-sm font-semibold">{taken ? 'Ocupado' : selected ? 'Elegido ✓' : 'Libre'}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// --- Lista de espera (GET/PATCH /api/admin/waitlist) ---
// Sin ?status el backend devuelve la cola activa (waiting+contacted) y
// `counts` con los totales del tenant. 'converted' se persiste y responde
// como 'booked' (terminal); aquí se pinta como «Convertida». La salida es
// manual desde este panel: marcar un estado no envía avisos automáticos
// ni crea la cita.
type WaitlistFilter = '' | 'all' | 'waiting' | 'contacted' | 'booked' | 'cancelled' | 'expired';
interface WaitlistEntry {
  id: string; status: string;
  fullName?: string | null; phone?: string | null; email?: string | null;
  preferredDate?: string | null; preferredTime?: string | null;
  notifyChannel?: string | null; notes?: string | null; createdAt?: string | null;
  serviceName?: string | null; clinicName?: string | null; doctorName?: string | null;
  appointmentId?: string | null;
}
const WAITLIST_LABEL: Record<string, string> = {
  waiting: 'En espera', contacted: 'Contactada', booked: 'Convertida',
  cancelled: 'Cancelada', expired: 'Expirada',
};
const WAITLIST_TONE: Record<string, 'rose' | 'gold' | 'green' | 'red' | 'gray'> = {
  waiting: 'gold', contacted: 'rose', booked: 'green', cancelled: 'red', expired: 'gray',
};
function fmtPreferredDate(date?: string | null, time?: string | null): string {
  if (!date) return 'Sin fecha deseada';
  const d = new Date(`${date}T12:00:00Z`);
  const day = Number.isNaN(d.getTime()) ? date
    : new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(d);
  const hhmm = time?.match(/^\d{2}:\d{2}/)?.[0];
  return hhmm ? `${day} · ${hhmm}` : day;
}
const channelLabel = (ch?: string | null) =>
  ch === 'email' ? 'Prefiere correo' : ch === 'messenger' ? 'Prefiere Messenger'
    : ch === 'both' ? 'Prefiere correo o Messenger' : null;
// Canal de aviso de una cita: solo correo/Messenger (sin WhatsApp
// automatizado). Si la API no lo trae o viene inválido, el servidor usa
// correo al reagendar/cancelar, así que ese es el que se anuncia.
type NotifyChannel = 'email' | 'messenger' | 'both';
const NOTIFY_LABEL: Record<NotifyChannel, string> = {
  email: 'Correo', messenger: 'Messenger', both: 'Correo y Messenger',
};
const apptNotifyChannel = (a: AdminAppointment): NotifyChannel => {
  const ch = a.notifyChannel ?? a.notify_channel;
  return ch === 'messenger' || ch === 'both' ? ch : 'email';
};

function WaitlistPanel({ toast }: { toast: Toast }) {
  const [entries, setEntries] = useState<WaitlistEntry[]>([]);
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [filter, setFilter] = useState<WaitlistFilter>('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);
  const seqRef = useRef(0);
  const inFlightRef = useRef(false);
  const busyRef = useRef(false);
  const filterRef = useRef<WaitlistFilter>('');
  useEffect(() => { busyRef.current = busyAction !== null; }, [busyAction]);
  useEffect(() => { filterRef.current = filter; }, [filter]);

  // background=true conserva lo pintado (sin spinner de pantalla). El
  // auto-refresco no entra si ya hay una lectura o un cambio de estado en
  // curso: una respuesta vieja no debe pisar la acción que la persona
  // acaba de hacer. `force` es solo para releer justo después de que el
  // servidor ya respondió a ese cambio.
  const loadWaitlist = useCallback(async (
    nextFilter: WaitlistFilter,
    options: { background?: boolean; force?: boolean } = {},
  ): Promise<boolean> => {
    const background = options.background === true;
    if (background && !options.force && (inFlightRef.current || busyRef.current)) return false;
    const seq = ++seqRef.current;
    inFlightRef.current = true;
    if (background) setRefreshing(true);
    else { setLoading(true); setRefreshing(false); }
    try {
      const qs = nextFilter ? `?status=${encodeURIComponent(nextFilter)}` : '';
      const data = await apiGet<{ waitlist?: WaitlistEntry[]; items?: WaitlistEntry[]; counts?: Record<string, number> }>(
        `/api/admin/waitlist${qs}`,
      );
      if (seq !== seqRef.current) return true;
      // Si la persona empezó a marcar un estado mientras esta lectura
      // venía en camino, no se aplica: podría traer el estado anterior a
      // su acción. El releído forzado tras el PATCH deja la lista al día.
      if (background && !options.force && busyRef.current) return true;
      const nextEntries = data.items ?? data.waitlist ?? [];
      if (!Array.isArray(nextEntries)) {
        throw new Error('La respuesta de la lista de espera no trajo una lista válida; se conserva lo último cargado.');
      }
      const nextCounts = data.counts && typeof data.counts === 'object' && !Array.isArray(data.counts)
        ? Object.fromEntries(Object.entries(data.counts)
          .filter(([, n]) => typeof n === 'number' && Number.isFinite(n) && n >= 0))
        : null;
      setForbidden(false);
      setError(null);
      setEntries(nextEntries);
      setCounts(nextCounts);
      setLastUpdatedAt(new Date());
    } catch (e) {
      if (seq !== seqRef.current) return true;
      if (e instanceof ApiError && e.status === 403) {
        setForbidden(true); setEntries([]); setCounts(null); setLastUpdatedAt(null);
      } else setError(errMsg(e));
    } finally {
      if (seq === seqRef.current) {
        inFlightRef.current = false;
        setLoading(false); setRefreshing(false);
      }
    }
    return true;
  }, []);

  useEffect(() => { void loadWaitlist(''); }, [loadWaitlist]);
  const autoRefreshWaitlist = useCallback(() => {
    if (busyRef.current || inFlightRef.current) return false;
    void loadWaitlist(filterRef.current, { background: true });
    return true;
  }, [loadWaitlist]);
  // Si el rol no tiene acceso no se insiste cada minuto contra un 403;
  // queda el botón «Volver a comprobar» por si el rol cambia.
  useSafeAutoRefresh(autoRefreshWaitlist, !forbidden);

  async function changeStatus(entry: WaitlistEntry, status: 'contacted' | 'converted' | 'cancelled' | 'waiting') {
    const name = entry.fullName?.trim() || 'esta persona';
    if (status === 'converted' && !confirm(
      `¿Marcar a ${name} como convertida? Esto solo actualiza la lista de espera: no crea la cita ni envía avisos, y ya no podrá cambiarse desde aquí.`,
    )) return;
    if (status === 'cancelled' && !confirm(`¿Cancelar el registro de ${name} en la lista de espera? Podrás reabrirlo después si fue un error.`)) return;
    setBusyAction(`${entry.id}:${status}`);
    try {
      const r = await apiPatch<{ ok: boolean; waitlist?: WaitlistEntry }>(
        `/api/admin/waitlist/${encodeURIComponent(entry.id)}`, { status },
      );
      if (r.waitlist) setEntries((list) => list.map((x) => (x.id === entry.id ? { ...x, ...r.waitlist } : x)));
      toast(status === 'contacted' ? `${name} quedó marcada como contactada.`
        : status === 'converted' ? `${name} quedó marcada como convertida.`
        : status === 'cancelled' ? `Registro de ${name} cancelado.`
        : `${name} volvió a la cola en espera.`);
      await loadWaitlist(filter, { background: true, force: true });
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) {
        setForbidden(true); setEntries([]); setCounts(null); setLastUpdatedAt(null);
        toast('Tu rol no tiene acceso a la lista de espera.', false);
      } else {
        toast(errMsg(e), false);
        if (e instanceof ApiError && e.status === 409) await loadWaitlist(filter, { background: true, force: true });
      }
    } finally { setBusyAction(null); }
  }

  const count = (s: string) => (counts ? ` (${counts[s] ?? 0})` : '');
  // Total real del filtro según counts: el aviso de recorte solo sale si
  // de verdad falta gente por mostrar (200 exactos no es recorte).
  const waitlistTotal = !counts ? null
    : filter === '' ? (counts.waiting ?? 0) + (counts.contacted ?? 0)
    : filter === 'all' ? Object.values(counts).reduce((a, n) => a + n, 0)
    : counts[filter] ?? null;
  const activeCount = counts ? ` (${(counts.waiting ?? 0) + (counts.contacted ?? 0)})` : '';
  const actionBtn = (entry: WaitlistEntry, status: 'contacted' | 'converted' | 'cancelled' | 'waiting',
    label: string, variant: 'primary' | 'secondary' | 'outline' | 'ghost', Icon: typeof PhoneCall) => (
    <Button key={status} size="sm" variant={variant}
      className="flex-[1_1_9rem] px-3 sm:flex-none sm:px-4"
      loading={busyAction === `${entry.id}:${status}`}
      disabled={busyAction?.startsWith(`${entry.id}:`) && busyAction !== `${entry.id}:${status}`}
      onClick={() => void changeStatus(entry, status)}>
      <Icon className="size-4" /> {label}
    </Button>
  );

  return (
    <section aria-labelledby="waitlist-title" aria-busy={loading || refreshing}
      className="a-surface mt-6 rounded-3xl p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="waitlist-title" className="flex items-center gap-2 font-serif text-2xl leading-tight">
            <Clock3 className="size-6 shrink-0" aria-hidden /> Lista de espera
          </h2>
          <p className="a-muted mt-1 max-w-2xl text-sm">
            Personas que pidieron lugar cuando no había horario. La salida es manual desde aquí:
            contacta a la persona por el canal que dejó y marca su estado. Marcarla no envía avisos
            automáticos ni crea la cita.
          </p>
          {!forbidden && (
            <p className="a-muted mt-1 text-sm" aria-live="polite">
              {refreshing
                ? 'Actualizando la lista…'
                : lastUpdatedAt
                  ? `Última actualización confirmada: ${fmtClock(lastUpdatedAt)}. Se autoactualiza cada minuto con la pestaña visible y se pausa mientras marcas un estado.`
                  : 'Esperando la primera carga confirmada; no se muestran datos de ejemplo.'}
            </p>
          )}
        </div>
        {!forbidden && (
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <Select aria-label="Filtrar lista de espera por estado"
              className="min-w-0 flex-[1_1_12rem] sm:!w-auto sm:flex-none" value={filter}
              disabled={busyAction !== null}
              onChange={(e) => { const f = e.target.value as WaitlistFilter; setFilter(f); void loadWaitlist(f); }}>
              <option value="">Cola activa{activeCount}</option>
              <option value="all">Todas</option>
              <option value="waiting">En espera{count('waiting')}</option>
              <option value="contacted">Contactadas{count('contacted')}</option>
              <option value="booked">Convertidas{count('booked')}</option>
              <option value="cancelled">Canceladas{count('cancelled')}</option>
              <option value="expired">Expiradas{count('expired')}</option>
            </Select>
            <Button variant="outline" className="flex-[1_1_9rem] sm:flex-none"
              loading={refreshing} disabled={loading || busyAction !== null}
              onClick={() => void loadWaitlist(filter, { background: true })}>
              <RefreshCw className="size-4" /> Actualizar
            </Button>
          </div>
        )}
      </div>

      <div className="mt-4">
        {forbidden ? (
          <Alert tone="info">
            <span className="font-semibold">Tu rol no tiene acceso a la lista de espera.</span>{' '}
            Pueden verla y atenderla administración de la clínica, la doctora y recepción.
            Si necesitas que se atienda a alguien, pide a una de esas personas que la revise.
            <Button size="sm" variant="outline" className="ml-2" loading={loading}
              onClick={() => void loadWaitlist(filter)}>Volver a comprobar</Button>
          </Alert>
        ) : loading ? (
          <Spinner label="Cargando lista de espera…" />
        ) : error && entries.length === 0 ? (
          <Alert tone="error">
            <span className="font-semibold">No se pudo cargar la lista de espera.</span> {error}
            <Button size="sm" variant="outline" className="ml-2" onClick={() => void loadWaitlist(filter)}>Reintentar</Button>
          </Alert>
        ) : (
          <>
            {error && (
              <div className="mb-4"><Alert tone="error">
                <span className="font-semibold">No se pudo actualizar la lista.</span> {error}
                {lastUpdatedAt && <> Se conserva lo último cargado a las {fmtClock(lastUpdatedAt)}; puede haber cambios posteriores.</>}
                <Button size="sm" variant="outline" className="ml-2"
                  onClick={() => void loadWaitlist(filter, { background: true })}>Reintentar</Button>
              </Alert></div>
            )}
            {entries.length >= 200 && (waitlistTotal === null || waitlistTotal > entries.length) && (
              <p className="a-muted mb-3 text-sm">Se muestran los primeros 200 registros de este filtro{waitlistTotal !== null ? ` de ${waitlistTotal}` : '; puede haber más'}. Atiende la cola o filtra por estado para ver el resto.</p>
            )}
            {entries.length === 0 ? (
              <EmptyState
                title={filter === '' ? 'La cola está vacía' : 'Sin registros en este estado'}
                description={filter === ''
                  ? 'Nadie está esperando lugar ahorita. Cuando alguien se anote desde la página pública, aparecerá aquí.'
                  : 'No hay personas con este estado en la lista de espera.'} />
            ) : (
              <ul className="divide-y">
                {entries.map((entry) => {
                  const contact = channelLabel(entry.notifyChannel);
                  return (
                    <li key={entry.id} className="py-4 first:pt-0 last:pb-0">
                      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="break-words text-base font-bold">{entry.fullName?.trim() || 'Sin nombre'}</p>
                            <Badge tone={WAITLIST_TONE[entry.status] ?? 'gray'}>
                              {WAITLIST_LABEL[entry.status]
                                ?? (entry.status.trim() ? `Estado no reconocido (${entry.status})` : 'Estado sin especificar')}
                            </Badge>
                          </div>
                          {(entry.phone || entry.email || contact) && (
                            <p className="a-muted flex flex-wrap gap-x-3 gap-y-0.5 text-sm">
                              {entry.phone && <a className="a-accent inline-flex min-h-11 items-center break-all font-medium underline-offset-2 hover:underline" href={`tel:${entry.phone}`}>{entry.phone}</a>}
                              {entry.email && <a className="a-accent inline-flex min-h-11 items-center break-all font-medium underline-offset-2 hover:underline" href={`mailto:${entry.email}`}>{entry.email}</a>}
                              {contact && <span>{contact}</span>}
                            </p>
                          )}
                          <p className="a-muted text-sm">
                            {entry.serviceName?.trim() || 'Servicio sin especificar'}
                            {entry.doctorName?.trim() ? ` · ${entry.doctorName}` : ''}
                            {entry.clinicName?.trim() ? ` · ${entry.clinicName}` : ''}
                          </p>
                          <p className="a-muted text-sm">
                            Fecha deseada: {fmtPreferredDate(entry.preferredDate, entry.preferredTime)}
                            {entry.createdAt ? ` · Se anotó el ${fmtWhen(entry.createdAt)}` : ''}
                          </p>
                          {entry.notes?.trim() && (
                            <p className="a-surface2 max-w-2xl whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm">
                              <span className="font-semibold">Notas: </span>{entry.notes}
                            </p>
                          )}
                        </div>
                        <div className="flex w-full shrink-0 flex-wrap gap-2 lg:w-auto lg:max-w-sm lg:justify-end">
                          {entry.status === 'waiting' && <>
                            {actionBtn(entry, 'contacted', 'Marcar contactada', 'outline', PhoneCall)}
                            {actionBtn(entry, 'converted', 'Marcar convertida', 'secondary', CheckCircle2)}
                            {actionBtn(entry, 'cancelled', 'Cancelar', 'ghost', XCircle)}
                          </>}
                          {entry.status === 'contacted' && <>
                            {actionBtn(entry, 'converted', 'Marcar convertida', 'secondary', CheckCircle2)}
                            {actionBtn(entry, 'waiting', 'Volver a espera', 'outline', RotateCcw)}
                            {actionBtn(entry, 'cancelled', 'Cancelar', 'ghost', XCircle)}
                          </>}
                          {(entry.status === 'cancelled' || entry.status === 'expired') &&
                            actionBtn(entry, 'waiting', 'Reabrir en espera', 'outline', RotateCcw)}
                          {entry.status === 'booked' && (
                            <p className="a-muted max-w-xs text-sm lg:text-right">
                              Convertida: estado final en la lista. Cualquier cambio se hace desde la cita.
                            </p>
                          )}
                          {!WAITLIST_LABEL[entry.status] && (
                            <p className="a-muted max-w-xs text-sm lg:text-right">
                              Estado no reconocido; actualiza la lista para ver el estado real.
                            </p>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  );
}

export default function Agenda({ toast }: { toast: Toast }) {
  const [appts, setAppts] = useState<AdminAppointment[]>([]);
  const [blockedSlots, setBlockedSlots] = useState<Blocked[]>([]);
  const [externalBusy, setExternalBusy] = useState<ExternalBusy[]>([]);
  // truncated del servidor = ALGUNA lista del rango se recortó a 500
  // (citas, bloqueos u ocupados de Google), con bandera por lista: el
  // aviso nombra la lista recortada, no asume que fueron las citas.
  const [truncated, setTruncated] = useState<{
    appointments: boolean; blocked: boolean; external: boolean; generic: boolean;
  }>({ appointments: false, blocked: false, external: false, generic: false });
  const [meta, setMeta] = useState<Meta | null>(null);
  // null = aún no se leyó Horarios; [] = Horarios dice que no hay bloques.
  const [hourBlocks, setHourBlocks] = useState<ScheduleBlock[] | null>(null);
  // Espejo Google según GET /api/admin/google/status: null = aún no se sabe
  // (se avisa como demo, fail-closed); 'forbidden' = el rol no puede ver
  // el estado (recepción recibe 403: no es lo mismo que «no conectado»,
  // los ocupados que la API traiga igual se pintan y bloquean).
  // lastSyncAt = la sincronización más vieja entre las conectadas;
  // unsynced = conectadas sin primera sincronización registrada.
  const [mirror, setMirror] = useState<
    { connected: number; total: number; lastSyncAt: string | null; unsynced: number } | 'forbidden' | null
  >(null);
  const [hoursError, setHoursError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  // Errores de auto-refresco por fuente: que citas responda bien no debe
  // ocultar que Horarios/espejo no se pudieron actualizar, ni al revés.
  const [backgroundErrors, setBackgroundErrors] = useState<{
    appointments?: string; meta?: string; role?: string;
  }>({});
  const setBackgroundError = useCallback((
    key: 'appointments' | 'meta' | 'role', message: string | null,
  ) => {
    setBackgroundErrors((prev) => {
      if ((prev[key] ?? null) === message) return prev;
      const next = { ...prev };
      if (message) next[key] = message;
      else delete next[key];
      return next;
    });
  }, []);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);
  const [isOnline, setIsOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const [isVisible, setIsVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState === 'visible',
  );
  const [isNarrow, setIsNarrow] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches,
  );
  const loadSeq = useRef(0);
  const loadInFlightRef = useRef(false);
  const metaInFlightRef = useRef(false);
  const roleInFlightRef = useRef(false);
  const lastMetaAttemptRef = useRef(0);
  const [statusFilter, setStatusFilter] = useState('');
  // Buscador de paciente siempre visible: filtra las citas pintadas en el
  // calendario por nombre (sin acentos ni mayúsculas), sin tocar la API.
  const [nameQuery, setNameQuery] = useState('');
  const rangeRef = useRef<{ from: string; to: string } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  // Paso de confirmación del alta: primero se revisa un resumen grande y
  // claro («Nombre, día hora, servicio $precio») y solo con «Sí, guardar»
  // se llama a la API. create() repite todas las validaciones al guardar.
  const [confirmStep, setConfirmStep] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  const [selected, setSelected] = useState<AdminAppointment | null>(null);
  const [selectedBlock, setSelectedBlock] = useState<Blocked | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    serviceId: '', clinicId: '', doctorId: '', startLocal: '', fullName: '',
    phone: '', email: '', notes: '', notifyChannel: 'email',
  });
  const [edit, setEdit] = useState({ status: 'confirmed', startLocal: '', notes: '', notifyChannel: 'email' as NotifyChannel });
  const [block, setBlock] = useState({
    startLocal: '', endLocal: '', reason: '',
    scope: 'doctor' as 'doctor' | 'clinic' | 'tenant', clinicId: '', doctorId: '',
  });
  // Con un modal abierto la persona está creando/editando sobre una foto
  // de los datos: el auto-refresco espera a que cierre para no cambiarle
  // lugares, estados ni el updatedAt de la cita bajo las manos.
  const interactionOpen = createOpen || blockOpen || selected !== null || selectedBlock !== null;
  const interactionOpenRef = useRef(false);
  const busyRef = useRef(false);
  useEffect(() => { interactionOpenRef.current = interactionOpen; }, [interactionOpen]);
  useEffect(() => { busyRef.current = busy; }, [busy]);
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onVisibilityChange = () => setIsVisible(document.visibilityState === 'visible');
    const narrowQuery = window.matchMedia('(max-width: 639px)');
    const onNarrowChange = (e: MediaQueryListEvent) => setIsNarrow(e.matches);
    setIsOnline(navigator.onLine);
    setIsVisible(document.visibilityState === 'visible');
    setIsNarrow(narrowQuery.matches);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibilityChange);
    narrowQuery.addEventListener('change', onNarrowChange);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      narrowQuery.removeEventListener('change', onNarrowChange);
    };
  }, []);
  // Permisos reales de la API: crear/quitar bloqueos = clinic_admin,
  // doctora o superadmin (recepción recibe 403); reabrir una cita terminal
  // = solo clinic_admin/superadmin. AdminApp no pasa el rol: se lee de la
  // sesión, fail-closed mientras no se conoce.
  const [role, setRole] = useState<Role | null>(null);
  const [roleError, setRoleError] = useState(false);
  const roleRef = useRef<Role | null>(null);
  useEffect(() => { roleRef.current = role; }, [role]);
  // Reintentable desde «Actualizar»: si la lectura del rol falla, bloqueos
  // y reapertura quedan ocultos por seguridad, pero con aviso y salida,
  // no desaparecen en silencio hasta recargar la página. En auto-refresco
  // un fallo transitorio no quita permisos ya confirmados: conserva el rol
  // conocido y avisa que esa comprobación quedó pendiente.
  const loadRole = useCallback((background = false) => {
    if (roleInFlightRef.current) return;
    roleInFlightRef.current = true;
    authApi.me()
      .then((r) => {
        if (background && (interactionOpenRef.current || busyRef.current)) return;
        setRole(r.user.role); setRoleError(false); setBackgroundError('role', null);
      })
      .catch(() => {
        if (background && roleRef.current !== null) {
          setBackgroundError('role', 'No se pudo volver a comprobar tu rol; se conservan los permisos ya confirmados en esta vista.');
        } else { setRole(null); setRoleError(true); }
      })
      .finally(() => { roleInFlightRef.current = false; });
  }, [setBackgroundError]);
  useEffect(() => { loadRole(); }, [loadRole]);
  const isAdmin = role === 'clinic_admin' || role === 'superadmin';
  const canBlock = isAdmin || role === 'doctor';

  const activeServices = useMemo(() => (meta?.services ?? []).filter(serviceActive), [meta]);
  const scheduleFromApi = hourBlocks !== null && hourBlocks.length > 0;
  const scheduleBlocks = scheduleFromApi ? hourBlocks : FALLBACK_BLOCKS;
  const primaryDuration = serviceDuration(activeServices.find((s) => /chequeo/i.test(s.name)) ?? activeServices[0]);
  const durationStr = `${String(Math.floor(primaryDuration / 60)).padStart(2, '0')}:${String(primaryDuration % 60).padStart(2, '0')}:00`;
  const formDuration = serviceDuration(activeServices.find((s) => s.id === form.serviceId) ?? activeServices[0]);
  const slotMin = scheduleBlocks.reduce((m, b) => (b.open < m ? b.open : m), scheduleBlocks[0]?.open ?? '16:40');
  const slotMax = scheduleBlocks.reduce((m, b) => (b.close > m ? b.close : m), scheduleBlocks[0]?.close ?? '20:40');
  const slotStarts = useMemo(() => allSlotStarts(scheduleBlocks, primaryDuration), [scheduleBlocks, primaryDuration]);
  const scheduleSummary = useMemo(() => {
    const byRange = new Map<string, number[]>();
    for (const b of [...scheduleBlocks].sort((a, c) => a.day - c.day || a.open.localeCompare(c.open))) {
      const key = `${b.open}–${b.close}`;
      byRange.set(key, [...(byRange.get(key) ?? []), b.day]);
    }
    return [...byRange.entries()]
      .map(([range, days]) => `${[...new Set(days)].map((d) => DAY_SHORT[d]).join(', ')} ${range}`)
      .join(' · ');
  }, [scheduleBlocks]);

  const blockScopeLabel = useCallback((b: Blocked) => {
    const doctorId = b.doctorId ?? b.doctor_id;
    const clinicId = b.clinicId ?? b.clinic_id;
    // Un bloqueo puede traer doctora Y clínica (creado fuera de esta vista):
    // se nombran ambos alcances, no solo la doctora.
    if (doctorId && clinicId) {
      const d = meta?.doctors.find((x) => x.id === doctorId);
      const cl = meta?.clinics.find((x) => x.id === clinicId);
      return `solo ${d ? doctorName(d) : 'una doctora'} en ${cl ? `la clínica ${cl.name}` : 'una clínica'}`;
    }
    if (doctorId) {
      const d = meta?.doctors.find((x) => x.id === doctorId);
      return d ? `solo ${doctorName(d)}` : 'solo una doctora';
    }
    if (clinicId) {
      const cl = meta?.clinics.find((x) => x.id === clinicId);
      return cl ? `toda la clínica ${cl.name}` : 'toda una clínica';
    }
    return 'todo el consultorio (todas las clínicas y doctoras)';
  }, [meta]);

  const events = useMemo<EventInput[]>(() => {
    const q = nameQuery.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const visibleAppts = q
      ? appts.filter((a) => (a.patientName ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(q))
      : appts;
    const ev: EventInput[] = visibleAppts.map((a) => {
      const patient = a.patientName?.trim() || 'Sin nombre registrado';
      const service = a.serviceName?.trim();
      return {
        id: a.id,
        // Estado primero: en Día/Semana móvil el título se recorta por la
        // derecha, así que el estado no puede ir al final ni depender
        // solo del color.
        title: `[${statusLabel(a.status)}] ${patient}${service ? ` · ${service}` : ''}`,
        start: apptStart(a), end: apptEnd(a),
        backgroundColor: STATUS_COLOR[a.status] ?? '#4b5563',
        textColor: '#fff',
        classNames: statusEventClasses(a.status),
        extendedProps: { appointmentStatus: a.status },
      };
    });
    for (const b of blockedSlots) {
      ev.push({
        id: `blocked-${b.id}`,
        title: `Bloqueo (${blockScopeLabel(b)})${b.reason ? `: ${b.reason}` : ''}`,
        start: b.startsAt ?? b.startAt, end: b.endsAt ?? b.endAt,
        backgroundColor: '#3f3f46', textColor: '#fff', display: 'block',
      });
    }
    // Solo si la API los trae (ocupados de Google); si no vienen, no se pinta nada.
    externalBusy.forEach((x, i) => {
      ev.push({
        id: `external-${x.id ?? i}`,
        title: `Ocupado en Google${(() => { const d = meta?.doctors.find((y) => y.id === (x.doctorId ?? x.doctor_id)); return d ? ` · ${doctorName(d)}` : ''; })()}`, 
        start: x.startsAt ?? x.startAt, end: x.endsAt ?? x.endAt,
        backgroundColor: '#6d28d9', textColor: '#fff', display: 'block',
      });
    });
    return ev;
  }, [appts, blockedSlots, externalBusy, blockScopeLabel, meta, nameQuery]);

  // Sin background es una carga pedida por la persona o por cambiar de
  // rango/filtro: puede sustituir a una lectura anterior y muestra el
  // velo de carga porque lo pintado ya no corresponde a lo pedido. Con
  // background (auto-refresco) conserva lo pintado, no entra si hay modal,
  // guardado u otra lectura, y si falla deja los datos anteriores con
  // aviso de que pueden estar desactualizados.
  const load = useCallback(async (options: { background?: boolean } = {}): Promise<boolean> => {
    const range = rangeRef.current;
    if (!range) return false;
    const background = options.background === true;
    if (background && (loadInFlightRef.current || busyRef.current || interactionOpenRef.current)) return false;
    const seq = ++loadSeq.current;
    loadInFlightRef.current = true;
    if (background) setRefreshing(true);
    else { setLoading(true); setRefreshing(false); }
    try {
      const data = await adminApi.appointments<{
        appointments: AdminAppointment[]; blockedSlots: Blocked[]; truncated?: boolean;
        appointmentsTruncated?: boolean; blockedSlotsTruncated?: boolean;
        externalBusyTruncated?: boolean; externalBusySlotsTruncated?: boolean;
        externalBusySlots?: ExternalBusy[]; externalBusy?: ExternalBusy[];
      }>({ from: range.from, to: range.to, status: statusFilter || undefined });
      if (seq !== loadSeq.current) return true;
      // Carrera modal/auto-refresco: si la persona abrió un formulario o
      // empezó a guardar mientras la lectura venía en camino, esta
      // respuesta no se aplica sobre su edición. Al cerrar, el efecto de
      // reanudación o el siguiente ciclo vuelve a leer.
      if (background && (interactionOpenRef.current || busyRef.current)) return true;
      const nextAppts = data.appointments ?? [];
      const nextBlocked = data.blockedSlots ?? [];
      const nextExternal = data.externalBusySlots ?? data.externalBusy ?? [];
      if (!Array.isArray(nextAppts) || !Array.isArray(nextBlocked) || !Array.isArray(nextExternal)) {
        throw new Error('La respuesta de la agenda no trajo listas válidas; se conserva lo último cargado.');
      }
      setError(null);
      setBackgroundError('appointments', null);
      const perList = {
        appointments: data.appointmentsTruncated === true,
        blocked: data.blockedSlotsTruncated === true,
        external: data.externalBusyTruncated === true || data.externalBusySlotsTruncated === true,
      };
      setTruncated({
        ...perList,
        // Servidor viejo sin banderas por lista: aviso genérico honesto.
        generic: data.truncated === true && !perList.appointments && !perList.blocked && !perList.external,
      });
      setAppts(nextAppts);
      setBlockedSlots(nextBlocked);
      setExternalBusy(nextExternal);
      setLastUpdatedAt(new Date());
    } catch (e) {
      if (seq === loadSeq.current) {
        if (background) setBackgroundError('appointments', errMsg(e));
        else setError(errMsg(e));
      }
    } finally {
      if (seq === loadSeq.current) {
        loadInFlightRef.current = false;
        setLoading(false); setRefreshing(false);
      }
    }
    return true;
  }, [statusFilter, setBackgroundError]);

  useEffect(() => { void load(); }, [load]);
  const metaRef = useRef<Meta | null>(null);
  const hourBlocksRef = useRef<ScheduleBlock[] | null>(null);
  useEffect(() => { metaRef.current = meta; }, [meta]);
  useEffect(() => { hourBlocksRef.current = hourBlocks; }, [hourBlocks]);
  // Servicios/clínicas/doctoras, Horarios y espejo se releen en segundo
  // plano cada 5 min (las citas, cada minuto). Si una parte falla en
  // segundo plano se conserva lo último confirmado de esa parte y se
  // avisa; no se degrada a «demo» ni a franja de referencia por un fallo
  // transitorio. En carga pedida por la persona sí manda el aviso
  // fail-closed de siempre.
  const loadMeta = useCallback((background = false) => {
    if (metaInFlightRef.current) return;
    if (background && (busyRef.current || interactionOpenRef.current)) return;
    metaInFlightRef.current = true;
    lastMetaAttemptRef.current = Date.now();
    void (async () => {
      try {
        const [metaR, hoursR, googleR] = await Promise.allSettled([
          apiGet<Meta>('/api/admin/meta'),
          adminApi.businessHours<{ businessHours: HourRow[] }>(),
          googleApi.status(),
        ]);
        if (background && (interactionOpenRef.current || busyRef.current)) {
          // No cambiar servicios/Horarios bajo un formulario abierto; se
          // marca vencido para reintentar al cerrar o en el siguiente ciclo.
          lastMetaAttemptRef.current = 0;
          return;
        }
        const failedParts: string[] = [];

        if (googleR.status === 'fulfilled' && Array.isArray(googleR.value.doctors ?? [])) {
          const active = (googleR.value.doctors ?? []).filter((d) => d.isActive);
          const connectedRows = active.filter((d) => d.connected);
          const syncTimes = connectedRows
            .map((d) => d.lastSyncAt)
            .filter((t): t is string => typeof t === 'string' && !Number.isNaN(Date.parse(t)))
            .sort();
          setMirror({
            connected: connectedRows.length,
            total: active.length,
            lastSyncAt: syncTimes[0] ?? null,
            unsynced: connectedRows.length - syncTimes.length,
          });
        } else if (googleR.status === 'rejected'
          && googleR.reason instanceof ApiError && googleR.reason.status === 403) {
          setMirror('forbidden');
        } else if (background) failedParts.push('el estado del espejo de Google');
        else setMirror(null);

        if (metaR.status === 'fulfilled'
          && Array.isArray(metaR.value.clinics)
          && Array.isArray(metaR.value.doctors)
          && Array.isArray(metaR.value.services)) {
          setMeta(metaR.value);
        } else if (background) {
          failedParts.push(metaRef.current
            ? 'servicios, clínicas y doctoras (se conserva lo último cargado)'
            : 'servicios, clínicas y doctoras (todavía no hay una carga confirmada)');
        } else if (metaR.status === 'rejected') setError(errMsg(metaR.reason));
        else setError('La respuesta de servicios, clínicas y doctoras no trajo listas válidas.');

        if (hoursR.status === 'fulfilled' && Array.isArray(hoursR.value.businessHours ?? [])) {
          setHoursError(false);
          // Igual que la disponibilidad del servidor: el horario propio de
          // una doctora sustituye al de la clínica ese día. La franja única
          // de esta vista usa los bloques de clínica y, solo en días sin
          // bloque de clínica, los de doctora (sin mezclar ni duplicar).
          const rows = (hoursR.value.businessHours ?? [])
            .filter((h) => (h.isActive ?? h.is_active ?? 1) === 1)
            .map((h) => ({
              day: h.dayOfWeek ?? h.day_of_week ?? -1,
              open: (h.openTime ?? h.open_time ?? '').slice(0, 5),
              close: (h.closeTime ?? h.close_time ?? '').slice(0, 5),
              own: (h.doctorId ?? h.doctor_id ?? null) !== null,
            }))
            .filter((b) => b.day >= 0 && b.day <= 6 && /^\d{2}:\d{2}$/.test(b.open) && /^\d{2}:\d{2}$/.test(b.close) && b.open < b.close);
          const clinicDays = new Set(rows.filter((b) => !b.own).map((b) => b.day));
          const seen = new Set<string>();
          setHourBlocks(rows
            .filter((b) => !b.own || !clinicDays.has(b.day))
            .filter((b) => {
              const key = `${b.day}|${b.open}|${b.close}`;
              if (seen.has(key)) return false;
              seen.add(key);
              return true;
            })
            .map(({ day, open, close }) => ({ day, open, close })));
        } else if (background) {
          failedParts.push(hourBlocksRef.current !== null
            ? 'Horarios (se conserva la franja ya cargada)'
            : 'Horarios (todavía no hay una franja confirmada)');
          if (hourBlocksRef.current === null) setHoursError(true);
        } else setHoursError(true);

        setBackgroundError('meta', failedParts.length
          ? `No se pudo actualizar ${failedParts.join(', ')}.`
          : null);
      } finally {
        metaInFlightRef.current = false;
      }
    })();
  }, [setBackgroundError]);
  useEffect(() => { loadMeta(); }, [loadMeta]);

  const refreshAll = useCallback(() => {
    loadRole();
    loadMeta();
    void load();
  }, [load, loadMeta, loadRole]);
  const autoRefresh = useCallback(() => {
    if (loadInFlightRef.current || busyRef.current || interactionOpenRef.current || !rangeRef.current) return false;
    void load({ background: true });
    if (Date.now() - lastMetaAttemptRef.current >= META_REFRESH_MS) {
      loadMeta(true);
      loadRole(true);
    }
    return true;
  }, [load, loadMeta, loadRole]);
  useSafeAutoRefresh(autoRefresh);
  // Si el modal estuvo abierto más de un minuto, al cerrarlo se adelanta
  // el refresco que quedó pausado en vez de esperar al siguiente ciclo.
  const wasInteractionOpenRef = useRef(false);
  useEffect(() => {
    const wasOpen = wasInteractionOpenRef.current;
    wasInteractionOpenRef.current = interactionOpen;
    if (wasOpen && !interactionOpen && !busy
      && (lastUpdatedAt === null
        || Date.now() - lastUpdatedAt.getTime() >= AUTO_REFRESH_MS)) {
      autoRefresh();
    }
  }, [interactionOpen, busy, lastUpdatedAt, autoRefresh]);

  const activeClinics = useMemo(() => (meta?.clinics ?? []).filter(rowActive), [meta]);
  const activeDoctors = useMemo(() => (meta?.doctors ?? []).filter(rowActive), [meta]);
  // Combo del formulario siempre válido o explícitamente roto: si el
  // servicio fija clínica/doctora, el servidor rechaza otro combo (422),
  // así que el formulario se ajusta solo y no ofrece opciones muertas.
  const formService = activeServices.find((s) => s.id === form.serviceId);
  const fixedClinicId = serviceClinicId(formService);
  const fixedDoctorId = serviceDoctorId(formService);
  const clinicsForForm = fixedClinicId
    ? activeClinics.filter((c) => c.id === fixedClinicId)
    : activeClinics;
  const formDoctorRow = activeDoctors.find((d) => d.id === form.doctorId);
  const formDoctorClinicId = formDoctorRow?.clinicId ?? formDoctorRow?.clinic_id ?? null;
  const formComboBroken = !!formService && (
    (fixedClinicId !== null && !activeClinics.some((c) => c.id === fixedClinicId))
    || (fixedDoctorId !== null && !activeDoctors.some((d) => d.id === fixedDoctorId))
    || (!!form.clinicId && !!formDoctorClinicId && formDoctorClinicId !== form.clinicId)
  );
  useEffect(() => {
    if (!meta) return;
    setForm((f) => {
      const svc = activeServices.find((s) => s.id === f.serviceId) ?? activeServices[0];
      if (!svc) return f;
      const fClinic = serviceClinicId(svc);
      const fDoctor = serviceDoctorId(svc);
      const doctorRow = fDoctor ? activeDoctors.find((d) => d.id === fDoctor) : undefined;
      let clinicId = fClinic
        ?? (doctorRow?.clinicId ?? doctorRow?.clinic_id)
        ?? (activeClinics.some((c) => c.id === f.clinicId) ? f.clinicId : activeClinics[0]?.id ?? '');
      if (!activeClinics.some((c) => c.id === clinicId)) clinicId = '';
      let doctorId: string;
      if (fDoctor) {
        doctorId = doctorRow ? fDoctor : '';
      } else {
        const fits = activeDoctors.filter((d) => {
          const cid = d.clinicId ?? d.clinic_id;
          return !clinicId || !cid || cid === clinicId;
        });
        doctorId = fits.some((d) => d.id === f.doctorId) ? f.doctorId : fits[0]?.id ?? '';
      }
      if (svc.id === f.serviceId && clinicId === f.clinicId && doctorId === f.doctorId) return f;
      return { ...f, serviceId: svc.id, clinicId, doctorId };
    });
  }, [meta, activeServices, activeClinics, activeDoctors, form.serviceId, form.clinicId, form.doctorId]);

  /** ¿Ese inicio se ve ocupado en lo cargado? (sugerencia; manda el servidor) */
  const isOccupied = useCallback((
    date: string, time: string, duration: number,
    doctorId?: string, clinicId?: string, excludeId?: string,
  ) => {
    const startMs = Date.parse(fromLocalInput(`${date}T${time}`));
    const endMs = startMs + duration * 60000;
    const overlaps = (s?: string, e?: string) => {
      const a = Date.parse(s ?? ''); const b = Date.parse(e ?? '');
      return Number.isFinite(a) && Number.isFinite(b) && a < endMs && b > startMs;
    };
    if (appts.some((a) => a.id !== excludeId && ACTIVE_STATUSES.has(a.status)
      && (!doctorId || !a.doctorId || a.doctorId === doctorId)
      && overlaps(apptStart(a), apptEnd(a)))) return true;
    if (blockedSlots.some((b) => {
      const bDoctor = b.doctorId ?? b.doctor_id;
      const bClinic = b.clinicId ?? b.clinic_id;
      // Alcance mixto (doctora + clínica) exige que coincidan ambos.
      const applies = (!bDoctor || !doctorId || bDoctor === doctorId)
        && (!bClinic || !clinicId || bClinic === clinicId);
      return applies && overlaps(b.startsAt ?? b.startAt, b.endsAt ?? b.endAt);
    })) return true;
    return externalBusy.some((x) => {
      const xDoctor = x.doctorId ?? x.doctor_id;
      return (!doctorId || !xDoctor || xDoctor === doctorId)
        && overlaps(x.startsAt ?? x.startAt, x.endsAt ?? x.endAt);
    });
  }, [appts, blockedSlots, externalBusy]);

  const occupiedStarts = useCallback((
    date: string, duration: number, doctorId?: string, clinicId?: string, excludeId?: string,
  ) => new Set(slotStartsForDay(scheduleBlocks, dowOfDate(date), duration)
    .filter((t) => isOccupied(date, t, duration, doctorId, clinicId, excludeId))),
  [scheduleBlocks, isOccupied]);

  /** Primer lugar libre de una fecha; si no hay, el primer lugar del día o 16:40. Nunca 00:00. */
  const firstFreeLocal = useCallback((date: string, duration: number, doctorId?: string, clinicId?: string) => {
    const starts = slotStartsForDay(scheduleBlocks, dowOfDate(date), duration);
    const free = starts.find((t) => !isOccupied(date, t, duration, doctorId, clinicId));
    return `${date}T${free ?? starts[0] ?? slotStarts[0] ?? '16:40'}`;
  }, [scheduleBlocks, isOccupied, slotStarts]);

  const onDatesSet = (arg: DatesSetArg) => {
    rangeRef.current = { from: arg.start.toISOString(), to: arg.end.toISOString() };
    void load();
  };
  const onSelect = (arg: DateSelectArg) => {
    const local = toLocalInput(arg.start.toISOString());
    const [date, time] = local.split('T');
    const dayStarts = slotStartsForDay(scheduleBlocks, dowOfDate(date), formDuration);
    // Vista mes (día completo / medianoche) o hora fuera de rejilla:
    // caer en el primer lugar libre del día, jamás en 00:00.
    const startLocal = !arg.allDay && dayStarts.includes(time)
      ? local
      : firstFreeLocal(date, formDuration, form.doctorId || undefined, form.clinicId || undefined);
    if (dayStarts.length === 0) {
      toast('Ese día está cerrado según Horarios y bloqueos; revisa la fecha antes de guardar.', false);
    }
    setForm((f) => ({ ...f, startLocal }));
    setCreateOpen(true);
  };
  const onEventClick = (arg: EventClickArg) => {
    if (arg.event.id.startsWith('blocked-')) {
      const b = blockedSlots.find((x) => `blocked-${x.id}` === arg.event.id);
      if (b) setSelectedBlock(b);
      else toast('Es un bloqueo de horario; actualiza la agenda para ver su detalle.');
      return;
    }
    if (arg.event.id.startsWith('external-')) {
      toast('Ese horario está ocupado en Google Calendar; no se edita desde aquí.');
      return;
    }
    const a = appts.find((x) => x.id === arg.event.id);
    if (a) {
      setSelected(a);
      setEdit({ status: a.status, startLocal: toLocalInput(apptStart(a)), notes: a.notes ?? '', notifyChannel: apptNotifyChannel(a) });
    }
  };

  // --- Crear cita ---
  /** Abre el alta sugiriendo el siguiente lugar libre (botón «Nueva cita»
   *  y botón grande «Agendar cita» del Resumen vía sessionStorage). */
  function openCreate() {
    setConfirmStep(false);
    setForm((f) => ({
      ...f,
      startLocal: f.startLocal || nextSlotLocal(scheduleBlocks, formDuration,
        (d, t) => isOccupied(d, t, formDuration, f.doctorId || undefined, f.clinicId || undefined)),
    }));
    setCreateOpen(true);
  }
  const deepLinkHandledRef = useRef(false);
  useEffect(() => {
    if (deepLinkHandledRef.current || !meta) return;
    let wants = false;
    try { wants = sessionStorage.getItem('pm-agenda-nueva') === '1'; if (wants) sessionStorage.removeItem('pm-agenda-nueva'); } catch { /* sin storage */ }
    if (!wants) return;
    deepLinkHandledRef.current = true;
    openCreate();
    // openCreate usa el estado del momento en que cargó meta; basta una vez.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta]);

  /** Validaciones del alta antes de mostrar el resumen de confirmación. */
  function reviewCreate(): boolean {
    if (!form.clinicId || !form.doctorId) {
      toast('Falta clínica o doctora activa para agendar; revísalas en Servicios/Horarios antes de crear la cita.', false); return false;
    }
    if (formComboBroken) {
      toast('Ese servicio está fijado a otra clínica o doctora; corrige el combo antes de agendar.', false); return false;
    }
    if (!form.serviceId || !form.startLocal || !form.fullName.trim() || (!form.phone.trim() && !form.email.trim())) {
      toast('Completa servicio, fecha/hora, nombre y un contacto.', false); return false;
    }
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      toast('Revisa el correo: no parece válido.', false); return false;
    }
    const phoneDigits = form.phone.replace(/\D/g, '');
    if (form.phone.trim() && (phoneDigits.length < 10 || phoneDigits.length > 15)) {
      toast('Revisa el teléfono: 10 dígitos o formato internacional.', false); return false;
    }
    if ((form.notifyChannel === 'email' || form.notifyChannel === 'both') && !form.email.trim()) {
      toast('Para avisar por correo falta el correo; agrégalo o elige Messenger.', false); return false;
    }
    return true;
  }

  async function create() {
    if (busy) return;
    if (!form.clinicId || !form.doctorId) {
      toast('Falta clínica o doctora activa para agendar; revísalas en Servicios/Horarios antes de crear la cita.', false); return;
    }
    if (formComboBroken) {
      toast('Ese servicio está fijado a otra clínica o doctora; corrige el combo antes de agendar.', false); return;
    }
    if (!form.serviceId || !form.startLocal || !form.fullName.trim() || (!form.phone.trim() && !form.email.trim())) {
      toast('Completa servicio, fecha/hora, nombre y un contacto.', false); return;
    }
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      toast('Revisa el correo: no parece válido.', false); return;
    }
    const phoneDigits = form.phone.replace(/\D/g, '');
    if (form.phone.trim() && (phoneDigits.length < 10 || phoneDigits.length > 15)) {
      toast('Revisa el teléfono: 10 dígitos o formato internacional.', false); return;
    }
    if ((form.notifyChannel === 'email' || form.notifyChannel === 'both') && !form.email.trim()) {
      toast('Para avisar por correo falta el correo; agrégalo o elige Messenger.', false); return;
    }
    if (Date.parse(fromLocalInput(form.startLocal)) <= Date.now()
      && !confirm('Esa fecha y hora ya pasaron. ¿Agendarla de todos modos como registro? No se le podrá recordar a la paciente.')) return;
    setBusy(true);
    try {
      const r = await adminApi.createAppointment<{ appointment?: { code?: string }; code?: string }>({
        serviceId: form.serviceId, clinicId: form.clinicId || undefined, doctorId: form.doctorId || undefined,
        startAt: fromLocalInput(form.startLocal),
        patient: { fullName: form.fullName.trim(), phone: form.phone.trim(), email: form.email.trim() },
        notes: form.notes, notifyChannel: form.notifyChannel,
      });
      const code = r.appointment?.code ?? r.code;
      toast(code ? `Cita creada (folio ${code}).` : 'Cita creada.');
      setCreateOpen(false);
      setConfirmStep(false);
      // Limpiar también startLocal: la siguiente cita no debe heredar el
      // horario que acaba de ocuparse; «Nueva cita» sugiere el siguiente libre.
      setForm((f) => ({ ...f, startLocal: '', fullName: '', phone: '', email: '', notes: '' }));
      await load();
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(false); }
  }

  // --- Editar / reagendar / cancelar ---
  async function saveEdit() {
    if (!selected || busy) return;
    if (!edit.startLocal) { toast('Falta la fecha y hora; no se guardó nada.', false); return; }
    if (!transitionOptions(selected.status, isAdmin).includes(edit.status)) {
      toast(TERMINAL.has(selected.status) && edit.status === 'confirmed' && !isAdmin
        ? 'Reabrir una cita cerrada solo lo puede hacer administración.'
        : `De «${statusLabel(selected.status)}» no se puede pasar a «${statusLabel(edit.status)}».`, false);
      return;
    }
    const reopening = TERMINAL.has(selected.status) && edit.status === 'confirmed';
    if (reopening && Date.parse(fromLocalInput(edit.startLocal)) <= Date.now()) {
      toast('Para reabrir la cita el inicio debe ser futuro; reagéndala primero a un lugar libre.', false);
      return;
    }
    const startChanged = edit.startLocal !== toLocalInput(apptStart(selected));
    // El servidor rechaza (422) mover la hora de una cita terminal sin
    // reabrirla: el campo va deshabilitado en ese caso y aquí se defiende.
    if (startChanged && TERMINAL.has(selected.status) && !reopening) {
      toast('Una cita en estado final no se puede reagendar: reábrela a Confirmada con un horario futuro (administración) o crea una cita nueva. No se guardó nada.', false);
      return;
    }
    // Al cerrar/cancelar una activa el servidor NO mueve la hora (la
    // reporta en ignoredFields): si la hora cambió antes de elegir el
    // estado final, se avisa y no se manda, en vez de fingir reagendado.
    const closing = !TERMINAL.has(selected.status) && TERMINAL.has(edit.status);
    if (closing && startChanged && !confirm(
      `Al pasar a «${statusLabel(edit.status)}» la hora no se mueve: la cita se cierra con su horario original y el nuevo horario se descarta. ¿Guardar así?`,
    )) return;
    const channelChanged = edit.notifyChannel !== apptNotifyChannel(selected);
    if (channelChanged && edit.notifyChannel !== 'messenger' && !selected.patientEmail?.trim()) {
      toast('Para avisar por correo falta el correo de la paciente; elige Messenger o agrégalo en Pacientes.', false);
      return;
    }
    if (edit.status === 'cancelled' && selected.status !== 'cancelled'
      && !confirm(`¿Cancelar la cita de ${selected.patientName ?? 'la paciente'}? El horario se libera y se le avisará por ${NOTIFY_LABEL[edit.notifyChannel]} (sin WhatsApp automatizado).`)) return;
    // Solo mandar lo que cambió: no pisar con datos viejos del modal.
    const patch: Record<string, unknown> = {};
    if (edit.status !== selected.status) patch.status = edit.status;
    if (startChanged && !closing) patch.startAt = fromLocalInput(edit.startLocal);
    if (edit.notes !== (selected.notes ?? '')) patch.notes = edit.notes;
    if (channelChanged) patch.notifyChannel = edit.notifyChannel;
    if (Object.keys(patch).length === 0) { toast('Sin cambios que guardar.'); return; }
    if (typeof selected.updatedAt === 'string' && selected.updatedAt) patch.updatedAt = selected.updatedAt;
    setBusy(true);
    try {
      const r = await adminApi.patchAppointment<{ detail?: string; ignoredFields?: string[] }>(selected.id, patch);
      toast(r.ignoredFields?.length
        ? (r.detail ?? 'Cita actualizada; la hora no se movió al cerrarla.')
        : 'Cita actualizada.');
      setSelected(null);
      await load();
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(false); }
  }
  async function cancelSelected() {
    if (!selected || busy || !CANCELLABLE.has(selected.status)) return;
    if (edit.notifyChannel !== 'messenger' && !selected.patientEmail?.trim()
      && edit.notifyChannel !== apptNotifyChannel(selected)) {
      toast('Para avisar por correo falta el correo de la paciente; elige Messenger o agrégalo en Pacientes.', false);
      return;
    }
    if (!confirm(`¿Cancelar la cita de ${selected.patientName ?? 'la paciente'}? El horario se libera y se le avisará por ${NOTIFY_LABEL[edit.notifyChannel]} (sin WhatsApp automatizado).`)) return;
    setBusy(true);
    try {
      // Directo con apiPost: adminApi.cancelAppointment no manda cuerpo y
      // la guarda optimista updatedAt también aplica al cancelar. El canal
      // elegido en el modal viaja explícito (sin WhatsApp automatizado).
      await apiPost(`/api/admin/appointments/${encodeURIComponent(selected.id)}/cancel`, {
        ...(typeof selected.updatedAt === 'string' && selected.updatedAt ? { updatedAt: selected.updatedAt } : {}),
        notifyChannel: edit.notifyChannel,
      });
      toast('Cita cancelada; el horario quedó libre.');
      setSelected(null);
      await load();
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(false); }
  }

  // --- Bloquear horario ---
  function openBlock() {
    if (!canBlock) { toast('Tu rol no puede crear bloqueos; los hacen administración o la doctora.', false); return; }
    const startLocal = nextSlotLocal(scheduleBlocks, primaryDuration,
      (d, t) => isOccupied(d, t, primaryDuration, form.doctorId || undefined, form.clinicId || undefined));
    const [date, time] = startLocal.split('T');
    const endLocal = `${date}T${toHHMM(Math.min(toMin(time) + primaryDuration, 23 * 60 + 59))}`;
    setBlock({
      startLocal, endLocal, reason: '',
      scope: form.doctorId ? 'doctor' : form.clinicId ? 'clinic' : 'tenant',
      clinicId: form.clinicId || activeClinics[0]?.id || '',
      doctorId: form.doctorId || activeDoctors[0]?.id || '',
    });
    setBlockOpen(true);
  }
  const blockScopeText = block.scope === 'doctor'
    ? `solo a ${doctorName(meta?.doctors.find((d) => d.id === block.doctorId) ?? { id: '' })}`
    : block.scope === 'clinic'
      ? `a toda la clínica ${meta?.clinics.find((c) => c.id === block.clinicId)?.name ?? ''}`
      : 'a todo el consultorio (todas las clínicas y doctoras)';
  async function createBlock() {
    if (busy) return;
    if (!block.startLocal || !block.endLocal) { toast('Elige inicio y fin del bloqueo.', false); return; }
    if (block.endLocal <= block.startLocal) { toast('El fin del bloqueo debe ser después del inicio.', false); return; }
    const days = (Date.parse(block.endLocal) - Date.parse(block.startLocal)) / 86400000;
    if (days > 366) { toast('El bloqueo no puede pasar de 366 días.', false); return; }
    if (Date.parse(fromLocalInput(block.endLocal)) <= Date.now()) { toast('Ese rango ya pasó; un bloqueo en el pasado no cambia nada.', false); return; }
    if (block.scope === 'doctor' && !block.doctorId) { toast('Elige la doctora del bloqueo.', false); return; }
    if (block.scope === 'clinic' && !block.clinicId) { toast('Elige la clínica del bloqueo.', false); return; }
    // Conflictos visibles en lo cargado: avisar antes, sin prometer avisos.
    const startMs = Date.parse(fromLocalInput(block.startLocal));
    const endMs = Date.parse(fromLocalInput(block.endLocal));
    const conflicts = appts.filter((a) => ACTIVE_STATUSES.has(a.status)
      && (block.scope === 'tenant'
        || (block.scope === 'doctor' && a.doctorId === block.doctorId)
        || (block.scope === 'clinic' && a.clinicId === block.clinicId))
      && Date.parse(apptStart(a)) < endMs && Date.parse(apptEnd(a)) > startMs).length;
    if (conflicts > 0 && !confirm(
      `Hay ${conflicts} cita(s) activa(s) visible(s) en ese rango y alcance. El bloqueo no las cancela ni les avisa por sí solo. ¿Bloquear de todos modos?`,
    )) return;
    setBusy(true);
    try {
      const r = await adminApi.createBlockedSlot<{ detail?: string }>({
        ...(block.scope === 'doctor' ? { doctorId: block.doctorId } : {}),
        ...(block.scope === 'clinic' ? { clinicId: block.clinicId } : {}),
        startAt: fromLocalInput(block.startLocal), endAt: fromLocalInput(block.endLocal),
        reason: block.reason.trim() || undefined,
      });
      toast(r.detail ?? `Horario bloqueado (${blockScopeText}).`);
      setBlockOpen(false);
      setBlock((b) => ({ ...b, startLocal: '', endLocal: '', reason: '' }));
      await load();
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(false); }
  }
  async function deleteBlock() {
    if (!selectedBlock || busy) return;
    if (!confirm(`¿Quitar este bloqueo (${blockScopeLabel(selectedBlock)})? Ese horario volverá a poder reservarse.`)) return;
    setBusy(true);
    try {
      await adminApi.deleteBlockedSlot(selectedBlock.id);
      toast('Bloqueo quitado; el horario quedó libre.');
      setSelectedBlock(null);
      await load();
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(false); }
  }

  const formDate = form.startLocal.slice(0, 10);
  const formTime = form.startLocal.slice(11, 16);
  const formDayStarts = formDate ? slotStartsForDay(scheduleBlocks, dowOfDate(formDate), formDuration) : [];
  const editDate = edit.startLocal.slice(0, 10);
  const editTime = edit.startLocal.slice(11, 16);
  const editDuration = serviceDuration((meta?.services ?? []).find((s) => s.id === selected?.serviceId) ?? activeServices[0]);
  const editDayStarts = editDate ? slotStartsForDay(scheduleBlocks, dowOfDate(editDate), editDuration) : [];
  // Fecha bloqueada cuando el servidor no la movería: cita terminal sin
  // reabrir (422) o cierre/cancelación de una activa (hora ignorada).
  const editReopening = !!selected && TERMINAL.has(selected.status) && edit.status === 'confirmed';
  const editClosing = !!selected && !TERMINAL.has(selected.status) && TERMINAL.has(edit.status);
  const editDateLocked = !!selected && ((TERMINAL.has(selected.status) && !editReopening) || editClosing);
  const doctorsForClinic = activeDoctors.filter((d) => {
    if (fixedDoctorId) return d.id === fixedDoctorId;
    const cid = d.clinicId ?? d.clinic_id;
    return !form.clinicId || !cid || cid === form.clinicId;
  });
  // Total de doctoras activas para el aviso del espejo: con rol doctora
  // /google/status solo trae su fila, así que el total sale de /meta si
  // es mayor (si no, «1 de 1» fingiría que no faltan doctoras).
  const mirrorTotal = mirror && mirror !== 'forbidden'
    ? Math.max(mirror.total, activeDoctors.length)
    : 0;
  // Registros del rango que Día/Semana no pintan por quedar fuera de la
  // franja visible (slotMin–slotMax): existen y bloquean, pero en esas
  // vistas no se ven; hay que decirlo y mandar a Mes/Lista.
  const outsideVisibleCount = useMemo(() => {
    const intervals: [string, string][] = [
      ...appts.map((a) => [apptStart(a), apptEnd(a)] as [string, string]),
      ...blockedSlots.map((b) => [b.startsAt ?? b.startAt ?? '', b.endsAt ?? b.endAt ?? ''] as [string, string]),
      ...externalBusy.map((x) => [x.startsAt ?? x.startAt ?? '', x.endsAt ?? x.endAt ?? ''] as [string, string]),
    ];
    let count = 0;
    for (const [startIso, endIso] of intervals) {
      const startLocal = toLocalInput(startIso);
      const endLocal = toLocalInput(endIso);
      if (!startLocal || !endLocal || endLocal <= startLocal) continue;
      let visible = false;
      const firstDay = new Date(`${startLocal.slice(0, 10)}T12:00:00Z`);
      for (let i = 0; i < 370 && !visible; i++) {
        const date = new Date(firstDay.getTime() + i * 86400000).toISOString().slice(0, 10);
        if (date > endLocal.slice(0, 10)) break;
        // Comparación lexicográfica de YYYY-MM-DDTHH:mm = orden temporal.
        if (`${date}T${slotMin}` < endLocal && `${date}T${slotMax}` > startLocal) visible = true;
      }
      if (!visible) count++;
    }
    return count;
  }, [appts, blockedSlots, externalBusy, slotMin, slotMax]);

  // Conteos solo de lo que la API ya entregó para este rango/filtro. Antes
  // de la primera carga confirmada no se pintan ceros como si fueran un
  // dato; con recorte a 500 se nombran parciales.
  const statusCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of appts) counts.set(a.status, (counts.get(a.status) ?? 0) + 1);
    return counts;
  }, [appts]);
  const unknownStatuses = useMemo(
    () => [...statusCounts.keys()].filter((s) => !STATUS_OPTIONS.includes(s)),
    [statusCounts],
  );
  const backgroundErrorMessages = [
    backgroundErrors.appointments,
    backgroundErrors.meta,
    backgroundErrors.role,
  ].filter((m): m is string => !!m);
  const autoRefreshText = interactionOpen
    ? 'Autoactualización pausada mientras creas o editas; al cerrar se reanuda.'
    : busy
      ? 'Autoactualización pausada mientras se guarda.'
      : !isOnline
        ? 'Sin conexión según el navegador: la autoactualización espera a que vuelva.'
        : !isVisible
          ? 'Autoactualización pausada con la pestaña oculta.'
          : loading
            ? 'Cargando la agenda pedida…'
            : refreshing
              ? 'Actualizando la agenda en segundo plano…'
              : lastUpdatedAt
                ? `Última actualización confirmada: ${fmtClock(lastUpdatedAt)}. Se autoactualiza cada minuto con la pestaña visible.`
                : 'Esperando la primera carga confirmada; no se muestran citas de ejemplo.';

  return (
    <div>
      <PageHeader title="Agenda" desc="Día, semana, mes o lista. Elige un horario libre para agendar y una cita para editarla, reagendarla o cambiar su estado. Cada cita nombra su estado, no solo su color."
        actions={<>
          <Select aria-label="Filtrar por estado"
            className="min-w-0 flex-[1_1_100%] sm:!w-auto sm:flex-none"
            value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">Todos los estados</option>
            {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </Select>
          <Button variant="outline" className="flex-[1_1_9rem] px-3 sm:flex-none sm:px-6"
            loading={loading || refreshing} onClick={refreshAll}><RefreshCw className="size-4" /> Actualizar</Button>
          {canBlock && <Button variant="secondary" className="flex-[1_1_9rem] px-3 sm:flex-none sm:px-6" onClick={openBlock}><Ban className="size-4" /> Bloquear</Button>}
          <Button className="flex-[1_1_9rem] px-3 sm:flex-none sm:px-6" onClick={openCreate}><CalendarPlus className="size-4" /> Nueva cita</Button>
        </>} />
      <p className="a-muted -mt-3 mb-4 text-sm" aria-live="polite">{autoRefreshText}</p>
      {backgroundErrorMessages.length > 0 && (
        <div className="mb-4"><Alert tone="error">
          <span className="font-semibold">No se pudo autoactualizar.</span>{' '}
          {backgroundErrorMessages.join(' ')}
          {lastUpdatedAt
            ? <> Lo visible es lo último confirmado a las {fmtClock(lastUpdatedAt)} y puede haber cambios posteriores.</>
            : <> Todavía no hay una carga confirmada que conservar.</>}
          <Button size="sm" variant="outline" className="ml-2" onClick={refreshAll}>Reintentar ahora</Button>
        </Alert></div>
      )}
      {error && <div className="mb-4"><Alert tone="error">{error} <Button size="sm" variant="outline" className="ml-2" onClick={refreshAll}>Reintentar</Button></Alert></div>}
      {roleError && role === null && (
        <div className="mb-4"><Alert tone="info">
          <span className="font-semibold">No se pudo confirmar tu rol.</span> Por seguridad no se ofrecen
          bloqueos de horario ni reabrir citas cerradas hasta confirmarlo. Toca Actualizar para reintentar;
          si sigue igual, vuelve a iniciar sesión.
        </Alert></div>
      )}
      {(truncated.appointments || truncated.blocked || truncated.external || truncated.generic) && (
        <div className="mb-4"><Alert tone="info">
          {truncated.generic
            ? 'Alguna lista de este rango se recortó a 500 registros (citas, bloqueos u ocupados de Google) y puede faltar información: acorta el rango (día o semana) para verla completa.'
            : <>En este rango se recortó a 500: {[
                truncated.appointments && 'las citas',
                truncated.blocked && 'los bloqueos',
                truncated.external && 'los ocupados de Google',
              ].filter(Boolean).join(', ')}. Puede faltar información de esa lista: acorta el rango (día o semana){truncated.appointments ? ' o filtra por estado' : ''} para verla completa.</>}
          {' '}Los lugares «libres» de los chips pueden no serlo; el servidor confirma al guardar.
        </Alert></div>
      )}
      {role === 'receptionist' && (
        <div className="mb-4"><Alert tone="info">Recepción puede agendar, reagendar y cambiar estados; los bloqueos de horario y reabrir citas cerradas los hace administración o la doctora.</Alert></div>
      )}
      {mirror === 'forbidden' ? (
        <div className="mb-4"><Alert tone="info">
          <span className="font-semibold">Espejo de Google no comprobable desde tu rol:</span> recepción no puede
          ver el estado de la conexión, así que no se afirma que la disponibilidad sea real ni de ejemplo.
          Los ocupados de Google que la API traiga se pintan en morado y bloquean lugares; un lugar que se ve
          libre queda sujeto a confirmación del servidor al guardar.
        </Alert></div>
      ) : (!mirror || mirror.connected === 0) ? (
        <div className="mb-4"><Alert tone="info">
          <span className="font-semibold">Disponibilidad de ejemplo (demo):</span> no consta que el espejo de Google Calendar
          esté operando, así que esta agenda no refleja la ocupación real ya agendada de la doctora
          (citas de 30 min + 10 de separación y algunas de 40). Un lugar que se ve libre puede estar
          ocupado en su agenda real y queda sujeto a confirmación. Si la API trae ocupados de Google, se pintan en morado.
        </Alert></div>
      ) : (
        <p className="a-muted mb-3 text-sm">
          Espejo de Google Calendar conectado en {mirror.connected} de {mirrorTotal} doctora(s) activa(s):
          sus ocupados se pintan en morado y bloquean lugares.
          {mirror.unsynced > 0
            ? ` Ojo: ${mirror.unsynced} conexión(es) aún no registran primera sincronización; hasta que sincronicen, su disponibilidad sigue siendo de ejemplo.`
            : mirror.lastSyncAt
              ? ` Última sincronización registrada: ${fmtWhen(mirror.lastSyncAt)} (la más vieja entre las conectadas).`
              : ''}
          {mirror.connected < mirrorTotal && ' En las demás doctoras la disponibilidad sigue siendo de ejemplo hasta conectar su espejo.'}
        </p>
      )}
      {outsideVisibleCount > 0 && (
        <div className="mb-4"><Alert tone="info">
          {outsideVisibleCount} registro(s) de este rango (citas, bloqueos u ocupados de Google) quedan fuera de la
          franja visible {slotMin}–{slotMax} y no se ven en Día/Semana, aunque sí existen y pueden bloquear.
          Búscalos en Mes o Lista.
        </Alert></div>
      )}
      {statusFilter && (
        <div className="mb-4"><Alert tone="info">
          Filtro por estado activo («{statusLabel(statusFilter)}»): las citas de otros estados
          no se ven y los lugares «libres» de los chips pueden estar ocupados por ellas. Quita el filtro para
          ver la ocupación completa; el servidor confirma al guardar.
        </Alert></div>
      )}
      <p className="a-muted mb-3 text-sm">
        {scheduleFromApi
          ? <>Horario según <strong>Horarios y bloqueos</strong>: {scheduleSummary}. Lugares cada {primaryDuration} min: {slotStarts.join(', ')}. Si cambias el horario ahí, esta vista lo sigue al actualizar.</>
          : hourBlocks !== null && hourBlocks.length === 0
            ? <>En <strong>Horarios y bloqueos</strong> no hay horario configurado; la franja que se ve (lun–vie 16:40–20:40) es solo referencia y puede que el servidor no acepte citas hasta configurar el horario.</>
            : <>No se pudo leer el horario de <strong>Horarios y bloqueos</strong>{hoursError ? '' : ' todavía'}; la franja que se ve (lun–vie 16:40–20:40) es referencia. Horarios manda: actualiza para ver la franja real.</>}
      </p>
      <div className="mb-3">
        <Label htmlFor="ag-search" className="text-base">Buscar paciente en la agenda</Label>
        <Input id="ag-search" type="search" autoComplete="off" placeholder="Escribe el nombre de la paciente…"
          className="min-h-14 text-lg"
          value={nameQuery} onChange={(e) => setNameQuery(e.target.value)} />
        {nameQuery.trim() && (
          <p className="a-muted mt-1 text-sm" role="status">
            Mostrando solo las citas cuyo nombre coincide con «{nameQuery.trim()}».{' '}
            <button type="button" className="a-accent font-semibold underline underline-offset-2" onClick={() => setNameQuery('')}>Ver todas</button>
          </p>
        )}
      </div>
      <div className="a-surface relative min-w-0 rounded-2xl p-2 sm:rounded-3xl sm:p-5 [&_.fc-button]:min-h-11 [&_.fc-button]:min-w-11 [&_.fc-toolbar]:items-center [&_.fc-toolbar-chunk]:flex [&_.fc-toolbar-chunk]:flex-wrap [&_.fc-toolbar-chunk]:items-center [&_.fc-toolbar-chunk]:justify-center [&_.fc-toolbar-title]:text-center [&_.fc-timegrid-slot]:h-11 [&_.fc-list-event_td]:py-3.5 [&_.fc-list-event-title]:break-words [&_.fc-daygrid-event]:py-2.5 [&_.fc-daygrid-event_.fc-event-title]:break-words" aria-busy={loading || refreshing}>
        {loading && <div className="absolute inset-0 z-10 grid place-items-center rounded-2xl bg-[var(--a-surface)]/70 sm:rounded-3xl"><Spinner label="Cargando agenda…" /></div>}
        <FullCalendar
          plugins={[dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin, luxonPlugin]}
          initialView={isNarrow ? 'timeGridDay' : 'timeGridWeek'}
          locale={esLocale}
          timeZone="America/Mexico_City"
          headerToolbar={{ left: 'prev,next today', center: 'title', right: 'timeGridDay,timeGridWeek,dayGridMonth,listWeek' }}
          buttonText={{ today: 'Hoy', day: 'Día', week: 'Semana', month: 'Mes', list: 'Lista' }}
          events={events}
          datesSet={onDatesSet}
          selectable
          select={onSelect}
          eventClick={onEventClick}
          slotMinTime={`${slotMin}:00`}
          slotMaxTime={`${slotMax}:00`}
          slotDuration={durationStr}
          slotLabelInterval={durationStr}
          snapDuration={durationStr}
          slotLabelFormat={{ hour: 'numeric', minute: '2-digit', meridiem: 'short' }}
          eventTimeFormat={{ hour: 'numeric', minute: '2-digit', meridiem: 'short' }}
          businessHours={scheduleBlocks.map((b) => ({ daysOfWeek: [b.day], startTime: b.open, endTime: b.close }))}
          views={{
            timeGridDay: { dayHeaderFormat: { weekday: 'long', day: 'numeric', month: 'short' } },
            timeGridWeek: { dayHeaderFormat: { weekday: isNarrow ? 'narrow' : 'short', day: 'numeric' } },
            dayGridMonth: { dayMaxEvents: isNarrow ? 3 : 8 },
            listWeek: {
              listDayFormat: { weekday: 'long', day: 'numeric', month: 'short' },
              listDaySideFormat: { weekday: 'short' },
            },
          }}
          eventDidMount={(arg) => {
            // Si el bloque recorta el texto, el título completo (con el
            // estado al frente) queda en tooltip y nombre accesible.
            arg.el.title = arg.event.title;
            arg.el.setAttribute('aria-label', arg.event.title);
          }}
          dayMaxEvents={isNarrow ? 4 : 8}
          moreLinkText={(n) => `+${n} más`}
          nowIndicator
          height="auto"
          allDaySlot={false}
          noEventsText="Sin citas en este periodo"
        />
      </div>
      <section aria-label="Resumen por estado de la agenda cargada" className="mt-4">
        <p className="a-muted text-sm">
          <strong>Estados en el rango visible:</strong>{' '}
          {lastUpdatedAt
            ? <>
                {loading
                  ? 'conteos de la carga anterior mientras termina de cargar el rango pedido'
                  : `conteos de lo último cargado${statusFilter ? ' con el filtro activo' : ''}`}
                {truncated.appointments || truncated.generic ? ' (parciales: la lista se recortó a 500)' : ''}.
                Las activas ocupan lugar; las finales no.
              </>
            : 'todavía sin carga confirmada, por eso no se muestran conteos.'}
        </p>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {[
            { title: 'Activas · ocupan lugar', statuses: STATUS_OPTIONS.filter((s) => ACTIVE_STATUSES.has(s)) },
            { title: 'Finales · no ocupan lugar', statuses: STATUS_OPTIONS.filter((s) => TERMINAL.has(s)) },
          ].map((group) => (
            <div key={group.title} className="a-surface rounded-2xl p-3">
              <p className="text-sm font-bold">{group.title}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {group.statuses.map((s) => (
                  <span key={s} className="a-surface2 inline-flex min-h-8 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold">
                    <span className="size-2.5 shrink-0 rounded-full" style={{ background: STATUS_COLOR[s] }} aria-hidden />
                    {STATUS_LABEL[s]}{lastUpdatedAt ? ` · ${statusCounts.get(s) ?? 0}` : ''}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
        {(unknownStatuses.length > 0 || blockedSlots.length > 0 || externalBusy.length > 0) && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {unknownStatuses.map((s) => (
              <span key={s} className="a-surface2 inline-flex min-h-8 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: '#4b5563' }} aria-hidden />
                {statusLabel(s)} · {statusCounts.get(s) ?? 0}
              </span>
            ))}
            {blockedSlots.length > 0 && (
              <span className="a-surface2 inline-flex min-h-8 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: '#3f3f46' }} aria-hidden />
                Bloqueos · {blockedSlots.length}{truncated.blocked || truncated.generic ? ' (parcial)' : ''}
              </span>
            )}
            {externalBusy.length > 0 && (
              <span className="a-surface2 inline-flex min-h-8 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: '#6d28d9' }} aria-hidden />
                Ocupados en Google · {externalBusy.length}{truncated.external || truncated.generic ? ' (parcial)' : ''}
              </span>
            )}
          </div>
        )}
      </section>

      <WaitlistPanel toast={toast} />

      <Modal open={createOpen} onClose={() => { if (!busy) { setCreateOpen(false); setConfirmStep(false); } }} title="Nueva cita" wide>
        {confirmStep && (() => {
          const svc = activeServices.find((s) => s.id === form.serviceId);
          const price = servicePriceCents(svc);
          const doc = activeDoctors.find((d) => d.id === form.doctorId);
          return (
            <div className="a-surface2 rounded-3xl p-5 sm:p-6" role="group" aria-label="Resumen de la cita por guardar">
              <p className="text-lg font-semibold">¿Guardamos esta cita?</p>
              <p className="mt-3 break-words text-2xl font-bold leading-snug">{form.fullName.trim() || 'Sin nombre'}</p>
              <p className="mt-1 text-xl leading-snug">
                {form.startLocal ? fmtWhen(fromLocalInput(form.startLocal)) : 'Sin fecha y hora'}
              </p>
              <p className="mt-1 text-xl leading-snug">
                {svc?.name ?? 'Servicio'}{price !== null ? <> · <strong>{pesosShort(price)}</strong></> : ''}
              </p>
              {doc && <p className="a-muted mt-1 text-base">Con {doctorName(doc)}</p>}
              <p className="a-muted mt-3 text-base">
                {[form.phone.trim(), form.email.trim()].filter(Boolean).join(' · ') || 'Sin contacto'}
              </p>
            </div>
          );
        })()}
        <div className="grid gap-4 sm:grid-cols-2" style={confirmStep ? { display: 'none' } : undefined} aria-hidden={confirmStep || undefined}>
          <div className="sm:col-span-2"><Label htmlFor="ag-service">Servicio</Label>
            <Select id="ag-service" value={form.serviceId} disabled={busy} onChange={(e) => setForm({ ...form, serviceId: e.target.value })}>
              {activeServices.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({serviceMinutes(s)} min{serviceBuffer(s) > 0 ? ` + ${serviceBuffer(s)} de separación` : ''})
                </option>
              ))}
            </Select>
            {!meta && (
              <p className="a-muted mt-1 text-sm">Todavía no se cargan servicios, clínicas y doctoras (o falló la carga: revisa el aviso de la agenda y toca Actualizar). Sin eso no se agenda.</p>
            )}
            {meta && activeServices.length === 0 && (
              <p className="a-muted mt-1 text-sm">No hay servicios activos; actívalo en Servicios antes de agendar.</p>
            )}
            {meta && formComboBroken && (
              <p className="a-muted mt-1 text-sm">Este servicio está fijado a una clínica o doctora que no está activa o no coincide entre sí; el servidor rechazaría la cita. Corrige el servicio, la clínica o la doctora antes de agendar.</p>
            )}
            {meta && !formComboBroken && (fixedClinicId || fixedDoctorId) && (
              <p className="a-muted mt-1 text-sm">Este servicio solo se ofrece {fixedClinicId && fixedDoctorId ? 'en esa clínica y con esa doctora' : fixedClinicId ? 'en esa clínica' : 'con esa doctora'}; por eso no se puede cambiar aquí.</p>
            )}
            {meta && !formComboBroken && (activeClinics.length === 0 || doctorsForClinic.length === 0) && (
              <p className="a-muted mt-1 text-sm">No hay {activeClinics.length === 0 ? 'clínica activa' : 'doctora activa para esa clínica'}; sin eso no se agenda (no se usa una inactiva por defecto).</p>
            )}</div>
          <div><Label htmlFor="ag-clinic">Clínica</Label>
            <Select id="ag-clinic" value={form.clinicId} disabled={busy || !!fixedClinicId} onChange={(e) => {
              const clinicId = e.target.value;
              const fits = activeDoctors.filter((d) => { const cid = d.clinicId ?? d.clinic_id; return !cid || cid === clinicId; });
              setForm({ ...form, clinicId, doctorId: fixedDoctorId ?? (fits.some((d) => d.id === form.doctorId) ? form.doctorId : (fits[0]?.id ?? '')) });
            }}>
              {clinicsForForm.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}</option>)}
            </Select></div>
          <div><Label htmlFor="ag-doctor">Doctora</Label>
            <Select id="ag-doctor" value={form.doctorId} disabled={busy || !!fixedDoctorId} onChange={(e) => setForm({ ...form, doctorId: e.target.value })}>
              {doctorsForClinic.map((d) => <option key={d.id} value={d.id}>{doctorName(d)}</option>)}
            </Select></div>
          <div className="sm:col-span-2"><Label htmlFor="ag-start">Fecha y hora (hora de México)</Label>
            <Input id="ag-start" type="datetime-local" value={form.startLocal} onChange={(e) => setForm({ ...form, startLocal: e.target.value })} />
            <SlotChips date={formDate} starts={formDayStarts} selectedTime={formTime} disabled={busy}
              occupied={formDate ? occupiedStarts(formDate, formDuration, form.doctorId || undefined, form.clinicId || undefined) : new Set()}
              onPick={(t) => setForm((f) => ({ ...f, startLocal: `${formDate}T${t}` }))} />
            {formDate && formDayStarts.length > 0 && formTime && !formDayStarts.includes(formTime) && (
              <p className="a-muted mt-2 text-sm">Ojo: {formTime} no es un inicio de lugar según Horarios; el servidor puede rechazarlo.</p>
            )}</div>
          <div className="sm:col-span-2"><Label htmlFor="ag-name">Nombre de la paciente</Label>
            <Input id="ag-name" autoComplete="name" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} placeholder="Nombre completo" /></div>
          <div><Label htmlFor="ag-phone">Teléfono</Label>
            <Input id="ag-phone" type="tel" autoComplete="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="10 dígitos" inputMode="tel" /></div>
          <div><Label htmlFor="ag-email">Correo</Label>
            <Input id="ag-email" type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="correo@ejemplo.com" /></div>
          <div className="sm:col-span-2"><Label htmlFor="ag-notify">Avisar a la paciente por</Label>
            <Select id="ag-notify" value={form.notifyChannel} onChange={(e) => setForm({ ...form, notifyChannel: e.target.value })}>
              <option value="email">Correo</option>
              <option value="messenger">Messenger</option>
              <option value="both">Correo y Messenger</option>
            </Select>
            <p className="a-muted mt-1 text-sm">Messenger solo le llega si ya escribió antes por Messenger; si no tiene Messenger vinculado, avísale por teléfono. Si Messenger o Resend no pueden enviar de verdad (token/clave, remitente de dominio propio o demo; reply_to no se usa), el aviso queda en cola de prueba y no llega: revísalo en IA e integraciones (solo administración).</p></div>
          <div className="sm:col-span-2"><Label htmlFor="ag-notes">Notas internas (sin datos clínicos)</Label>
            <Textarea id="ag-notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Ej. prefiere que le confirmen por Messenger" /></div>
        </div>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {confirmStep ? <>
            <Button variant="ghost" className="w-full sm:w-auto" disabled={busy} onClick={() => setConfirmStep(false)}>Corregir datos</Button>
            <Button className="min-h-14 w-full px-8 text-lg sm:w-auto" loading={busy} onClick={() => void create()}>Sí, guardar</Button>
          </> : <>
            <Button variant="ghost" className="w-full sm:w-auto" disabled={busy} onClick={() => { setCreateOpen(false); setConfirmStep(false); }}>Cancelar</Button>
            <Button className="min-h-14 w-full px-8 text-lg sm:w-auto" disabled={activeServices.length === 0 || !form.clinicId || !form.doctorId || formComboBroken} title={activeServices.length===0?'Activa un servicio en Servicios para agendar':!form.clinicId||!form.doctorId?'Elige consultorio y doctora para agendar':formComboBroken?'Esa combinación servicio/consultorio/doctora no es válida':undefined} onClick={() => { if (reviewCreate()) setConfirmStep(true); }}>Revisar y agendar</Button>
          </>}
        </div>
      </Modal>

      <Modal open={!!selected} onClose={() => { if (!busy) setSelected(null); }}
        title={selected ? (selected.code ? `Cita ${selected.code}` : 'Cita sin folio en el registro') : ''} wide>
        {selected && <>
          <div className="a-surface2 rounded-2xl p-4 text-sm">
            <p className="break-words text-base font-bold">{selected.patientName?.trim() || 'Sin nombre registrado'}</p>
            <p className="a-muted break-words">{selected.serviceName?.trim() || 'Servicio sin especificar en el registro'} · {fmtWhen(apptStart(selected))}</p>
            <p className="a-muted break-words">
              {selected.doctorName?.trim() || 'Doctora sin especificar en el registro'}
              {' · '}
              {selected.clinicName?.trim() || 'Clínica sin especificar en el registro'}
            </p>
            {(selected.patientPhone || selected.patientEmail) && <p className="a-muted break-all">{[selected.patientPhone, selected.patientEmail].filter(Boolean).join(' · ')}</p>}
            {selected.patientPhone && (
              <a href={`tel:${selected.patientPhone.replace(/[^\d+]/g, '')}`}
                className="mt-3 inline-flex min-h-12 items-center gap-2 rounded-full px-5 text-base font-bold text-white"
                style={{ background: '#128c7e' }}>
                <PhoneCall className="size-5" aria-hidden /> Llamar a la paciente
              </a>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {STATUS_LABEL[selected.status]
                ? <StatusBadge status={selected.status} />
                : <Badge tone="gray">{statusLabel(selected.status)}</Badge>}
              <span className="a-muted text-sm font-medium">{statusKindLabel(selected.status)}</span>
            </div>
            {!STATUS_LABEL[selected.status] && (
              <p className="a-muted mt-2">
                Esta vista no reconoce ese estado, así que no ofrece cambios de estado inventados.
                Actualiza la agenda; si sigue igual, repórtalo con el valor mostrado.
              </p>
            )}
          </div>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div><Label htmlFor="ag-edit-status">Estado</Label>
              <Select id="ag-edit-status" value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}>
                {transitionOptions(selected.status, isAdmin).map((s) => (
                  <option key={s} value={s}>
                    {statusLabel(s)}{s === selected.status ? ' (actual)' : TERMINAL.has(selected.status) && s === 'confirmed' ? ' (reabrir)' : ''}
                  </option>
                ))}
              </Select>
              <p className="a-muted mt-1 text-sm">
                {!STATUS_LABEL[selected.status]
                  ? 'Sin un estado reconocido no se ofrece ningún cambio de estado.'
                  : TERMINAL.has(selected.status)
                    ? isAdmin
                      ? 'Estado final: solo se puede reabrir a Confirmada, con inicio futuro y lugar libre.'
                      : 'Estado final: reabrirla a Confirmada solo lo puede hacer administración; aquí sí puedes corregir notas.'
                    : `Desde «${statusLabel(selected.status)}» solo se ofrece el siguiente paso válido, no cualquier estado.`}
              </p></div>
            <div><Label htmlFor="ag-edit-start">Reagendar a (hora de México)</Label>
              <Input id="ag-edit-start" type="datetime-local" value={edit.startLocal} disabled={editDateLocked}
                onChange={(e) => setEdit({ ...edit, startLocal: e.target.value })} />
              {editDateLocked ? (
                <p className="a-muted mt-2 text-sm">
                  {editClosing
                    ? 'Al cerrar o cancelar, la hora no se mueve. Si necesitas reagendar, guarda primero con un estado activo y después ciérrala.'
                    : isAdmin
                      ? 'En estado final la hora no se mueve: elige «Confirmada (reabrir)» con un horario futuro para reagendarla al reabrir.'
                      : 'En estado final la hora no se mueve y reabrirla lo hace administración; aquí sí puedes corregir notas.'}
                </p>
              ) : (
                <SlotChips date={editDate} starts={editDayStarts} selectedTime={editTime} disabled={busy}
                  occupied={editDate ? occupiedStarts(editDate, editDuration, selected.doctorId, selected.clinicId, selected.id) : new Set()}
                  onPick={(t) => setEdit((e) => ({ ...e, startLocal: `${editDate}T${t}` }))} />
              )}</div>
            <div className="sm:col-span-2"><Label htmlFor="ag-edit-notify">Avisar a la paciente por</Label>
              <Select id="ag-edit-notify" value={edit.notifyChannel} disabled={busy}
                onChange={(e) => setEdit({ ...edit, notifyChannel: e.target.value as NotifyChannel })}>
                <option value="email">Correo</option>
                <option value="messenger">Messenger</option>
                <option value="both">Correo y Messenger</option>
              </Select>
              <p className="a-muted mt-1 text-sm">Este es el canal de los avisos de reagendar o cancelar (sin WhatsApp automatizado). Messenger solo le llega si ya escribió antes por Messenger; si no, avísale por teléfono.</p></div>
            <div className="sm:col-span-2"><Label htmlFor="ag-edit-notes">Notas internas</Label>
              <Textarea id="ag-edit-notes" value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></div>
          </div>
          <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-between">
            {CANCELLABLE.has(selected.status)
              ? <Button variant="danger" className="w-full sm:w-auto" loading={busy} onClick={() => void cancelSelected()}>Cancelar cita</Button>
              : <span className="a-muted self-center text-sm">Esta cita ya no se puede cancelar desde aquí.</span>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button variant="ghost" className="w-full sm:w-auto" disabled={busy} onClick={() => setSelected(null)}>Cerrar</Button>
              <Button className="w-full sm:w-auto" loading={busy} onClick={() => void saveEdit()}>Guardar cambios</Button>
            </div>
          </div>
        </>}
      </Modal>

      <Modal open={blockOpen} onClose={() => { if (!busy) setBlockOpen(false); }} title="Bloquear horario">
        <p className="a-muted mb-4 text-sm">
          Vacaciones, comida, junta… Nadie podrá reservar en ese rango <strong>{blockScopeText}</strong>.
          El bloqueo no cancela citas que ya estén dentro ni les avisa por sí solo.
        </p>
        <div className="grid gap-4">
          <div><Label htmlFor="ag-block-scope">Alcance del bloqueo</Label>
            <Select id="ag-block-scope" value={block.scope}
              onChange={(e) => setBlock({ ...block, scope: e.target.value as typeof block.scope })}>
              <option value="doctor">Solo una doctora</option>
              <option value="clinic">Toda una clínica</option>
              <option value="tenant">Todo el consultorio (todas las clínicas y doctoras)</option>
            </Select></div>
          {block.scope === 'doctor' && (
            <div><Label htmlFor="ag-block-doctor">Doctora</Label>
              <Select id="ag-block-doctor" value={block.doctorId} onChange={(e) => setBlock({ ...block, doctorId: e.target.value })}>
                {activeDoctors.map((d) => <option key={d.id} value={d.id}>{doctorName(d)}</option>)}
              </Select></div>
          )}
          {block.scope === 'clinic' && (
            <div><Label htmlFor="ag-block-clinic">Clínica</Label>
              <Select id="ag-block-clinic" value={block.clinicId} onChange={(e) => setBlock({ ...block, clinicId: e.target.value })}>
                {activeClinics.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}</option>)}
              </Select></div>
          )}
          <div><Label htmlFor="ag-block-from">Desde</Label><Input id="ag-block-from" type="datetime-local" value={block.startLocal} onChange={(e) => setBlock({ ...block, startLocal: e.target.value })} /></div>
          <div><Label htmlFor="ag-block-to">Hasta</Label><Input id="ag-block-to" type="datetime-local" value={block.endLocal} onChange={(e) => setBlock({ ...block, endLocal: e.target.value })} /></div>
          {block.startLocal && block.endLocal && block.endLocal <= block.startLocal && (
            <p className="text-sm font-medium text-red-700">El fin debe ser después del inicio.</p>
          )}
          <div><Label htmlFor="ag-block-reason">Motivo</Label><Input id="ag-block-reason" maxLength={200} value={block.reason} onChange={(e) => setBlock({ ...block, reason: e.target.value })} placeholder="Ej. vacaciones" /></div>
        </div>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" className="w-full shrink-0 sm:w-auto" disabled={busy} onClick={() => setBlockOpen(false)}>Cancelar</Button>
          <Button className="w-full min-w-0 whitespace-normal text-center sm:w-auto" loading={busy} onClick={() => void createBlock()}>Bloquear {blockScopeText}</Button>
        </div>
      </Modal>

      <Modal open={!!selectedBlock} onClose={() => { if (!busy) setSelectedBlock(null); }} title="Bloqueo de horario">
        {selectedBlock && <>
          <div className="a-surface2 rounded-2xl p-4 text-sm">
            <p className="text-base font-bold">Alcance: {blockScopeLabel(selectedBlock)}</p>
            <p className="a-muted">
              {fmtWhen(selectedBlock.startsAt ?? selectedBlock.startAt ?? '')}
              {' → '}
              {fmtWhen(selectedBlock.endsAt ?? selectedBlock.endAt ?? '')}
            </p>
            {selectedBlock.reason && <p className="a-muted">Motivo: {selectedBlock.reason}</p>}
            <p className="a-muted mt-2">En ese rango no se puede reservar con ese alcance. Quitarlo vuelve a liberar el horario; no avisa a nadie por sí solo.</p>
          </div>
          <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            {canBlock
              ? <Button variant="danger" className="w-full sm:w-auto" loading={busy} onClick={() => void deleteBlock()}>Quitar bloqueo</Button>
              : <span className="a-muted text-sm">Quitar bloqueos lo hace administración o la doctora.</span>}
            <Button variant="ghost" className="w-full sm:w-auto" disabled={busy} onClick={() => setSelectedBlock(null)}>Cerrar</Button>
          </div>
        </>}
      </Modal>
    </div>
  );
}
