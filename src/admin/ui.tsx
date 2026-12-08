// Utilidades y piezas compartidas del panel admin (agente 6)
import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Alert, Badge, Button, EmptyState, Spinner } from '../components';
import { errMsg, fmtMoney, STATUS_LABEL, TZ } from '../lib/api';

// ok: true = éxito (verde), 'info' = aviso sin envío/confirmación (ámbar,
// p. ej. queued_test), false = error (rojo).
export type Toast = (msg: string, ok?: boolean | 'info') => void;
export { fmtMoney, STATUS_LABEL };

export interface AdminAppointment {
  id: string; code?: string; status: string;
  startsAt?: string; startAt?: string; endsAt?: string; endAt?: string;
  patientId?: string; patientName?: string; patientPhone?: string; patientEmail?: string;
  serviceId?: string; serviceName?: string; clinicId?: string; clinicName?: string;
  doctorId?: string; doctorName?: string; notes?: string | null; priceCents?: number;
  [k: string]: unknown;
}
export const apptStart = (a: AdminAppointment) => a.startsAt ?? a.startAt ?? '';
export const apptEnd = (a: AdminAppointment) => a.endsAt ?? a.endAt ?? '';

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const fnRef = useRef(fn);
  // Ref actualizada tras el commit, no durante el render (con render
  // concurrente, escribirla al pintar puede dejar una fn de un render
  // descartado). Este efecto corre antes que el de carga de abajo.
  useEffect(() => { fnRef.current = fn; });
  const seqRef = useRef(0);
  const hasDataRef = useRef(false);
  const reload = useCallback(async () => {
    const seq = ++seqRef.current;
    // Solo la primera carga muestra spinner de pantalla completa; los
    // refrescos (buscar, Actualizar) conservan lo ya pintado.
    if (hasDataRef.current) setRefreshing(true); else setLoading(true);
    // El error anterior NO se limpia al reintentar: LoadState lo mantiene
    // visible con el botón Reintentar en estado loading (si se cambiara
    // por el spinner, el botón enfocado se desmontaría y el foco se
    // perdería a <body>). Se limpia solo cuando una carga tiene éxito.
    try {
      const next = await fnRef.current();
      if (seq !== seqRef.current) return; // respuesta vieja: otra carga ganó
      hasDataRef.current = true;
      setData(next); setError(null);
    } catch (e) {
      if (seq === seqRef.current) setError(errMsg(e));
    } finally {
      if (seq === seqRef.current) { setLoading(false); setRefreshing(false); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { void reload(); }, [reload]);
  // Al desmontar, cualquier respuesta en vuelo queda vieja: no pinta
  // estado en una vista que ya no existe.
  useEffect(() => () => { seqRef.current++; }, []);
  return { data, error, loading, refreshing, reload, setData };
}

/**
 * Estados de carga/vacío/error honestos para una vista del panel.
 * - Sin datos todavía: spinner (primera carga) o error con Reintentar;
 *   nunca un vacío fingido cuando en realidad falló la carga.
 * - Con datos previos: se siguen viendo (o el vacío último conocido) y
 *   arriba va el aviso de error o de «Actualizando…», para que nadie
 *   tome datos viejos por frescos ni un vacío viejo por respuesta nueva.
 * Props nuevas opcionales (API anterior intacta): `refreshing` (pásalo
 * solo si la vista no anuncia ya la actualización por su cuenta),
 * `loadingLabel`, `retryLabel` (nombre accesible distinto cuando hay
 * varios Reintentar en la misma pantalla) y `emptyAction` (siguiente
 * paso dentro del estado vacío, p. ej. crear el primer registro).
 */
export function LoadState({ loading, error, empty, emptyTitle, emptyDesc, emptyAction, onRetry, retryLabel = 'Reintentar', loadingLabel = 'Cargando…', refreshing = false, hasData, children }: {
  loading: boolean; error: string | null; empty?: boolean; emptyTitle?: string; emptyDesc?: string;
  emptyAction?: React.ReactNode;
  onRetry?: () => void; retryLabel?: string; loadingLabel?: string;
  refreshing?: boolean; hasData?: boolean; children: React.ReactNode;
}) {
  const busy = loading || refreshing;
  // Reintentar a todo el ancho en móvil (pulgar) y junto al texto en
  // pantallas anchas; con loading en vez de desmontarse, así el botón
  // enfocado no pierde el foco mientras se reintenta.
  const retry = onRetry && (
    <Button size="sm" variant="outline" className="w-full shrink-0 sm:w-auto" loading={busy} onClick={onRetry}>
      {retryLabel}
    </Button>
  );
  const errorAlert = (title: string) => (
    <Alert tone="error">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 basis-56 break-words">
          <span className="font-semibold">{title}</span> {error}
        </p>
        {retry}
      </div>
    </Alert>
  );
  // Actualización en curso sobre datos/vacío ya pintados. Con error no
  // se muestra: el propio Reintentar en loading ya dice que se reintenta.
  const updating = busy && !error ? (
    <p role="status" className="a-muted mb-3 flex items-center gap-2 text-sm">
      <Loader2 className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden /> Actualizando…
    </p>
  ) : null;
  // Error sin datos manda sobre el spinner: al reintentar, la alerta y
  // su botón se quedan montados (foco retenido) en vez de parpadear a
  // pantalla de carga. La etiqueta de carga es neutra a propósito:
  // en demo los datos son ficticios, no «datos reales».
  if (error && !hasData) return errorAlert('No se pudo cargar.');
  if (loading && !hasData) return <div aria-busy="true"><Spinner label={loadingLabel} /></div>;
  if (empty) return (
    <div aria-busy={busy || undefined}>
      {error && <div className="mb-4">{errorAlert('No se pudo actualizar.')}</div>}
      {updating}
      {/* role=status: al pasar de spinner a vacío, el lector anuncia
          el resultado en vez de quedarse sin saber que ya cargó. */}
      <div role="status">
        <EmptyState title={emptyTitle ?? 'Todavía no hay datos'} description={emptyDesc} action={emptyAction} />
      </div>
    </div>
  );
  // Error al refrescar con datos previos: aviso arriba, datos siguen visibles.
  return (
    <div aria-busy={busy || undefined}>
      {error && <div className="mb-4">{errorAlert('No se pudo actualizar.')}</div>}
      {updating}
      {children}
    </div>
  );
}

export function PageHeader({ title, desc, actions, actionsLabel }: {
  title: string; desc?: string; actions?: React.ReactNode; actionsLabel?: string;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-4">
      <div className="min-w-0 flex-1 basis-60">
        <h1 className="break-words font-serif text-3xl leading-tight sm:text-4xl">{title}</h1>
        {desc && <p className="a-muted mt-1 max-w-2xl text-[15px] text-pretty">{desc}</p>}
      </div>
      {actions && (
        // En móvil las acciones ocupan la fila completa y botones,
        // enlaces y selectores se reparten el ancho (base 9rem: dos
        // por fila en pantallas normales, uno a todo el ancho si no
        // caben o si la etiqueta es larga, sin encogerse bajo su
        // texto). Desde sm vuelven a su ancho natural, a la derecha.
        <div role="group" aria-label={actionsLabel ?? `Acciones de ${title}`}
          className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end [&>a]:flex-[1_1_9rem] [&>button]:flex-[1_1_9rem] [&>select]:flex-[1_1_9rem] sm:[&>a]:flex-none sm:[&>button]:flex-none sm:[&>select]:flex-none">
          {actions}
        </div>
      )}
    </header>
  );
}

export const STATUS_TONE: Record<string, 'rose' | 'gold' | 'beige' | 'green' | 'red' | 'gray'> = {
  pending: 'gold', reserved: 'rose', confirmed: 'green', waiting: 'gold',
  in_consultation: 'rose', completed: 'beige', cancelled: 'red', no_show: 'gray',
};
/* Fondos de evento en FullCalendar con texto blanco: todos ≥4.5:1
   (pending/reserved/waiting anteriores daban 2.2–3.8:1). */
export const STATUS_COLOR: Record<string, string> = {
  pending: '#8a6d2f', reserved: '#9c5563', confirmed: '#256b4c', waiting: '#b45309',
  in_consultation: '#8a4b58', completed: '#6f6058', cancelled: '#b91c1c', no_show: '#4b5563',
};
export function StatusBadge({ status, className }: { status: string; className?: string }) {
  // Estado desconocido del servidor: se muestra legible (sin guiones
  // bajos) en vez de inventar una etiqueta; vacío = «Sin estado»,
  // nunca una pastilla en blanco. El prefijo sr-only da contexto al
  // lector cuando la pastilla va sola en una fila o tarjeta.
  const label = STATUS_LABEL[status] ?? (status ? status.replace(/_/g, ' ') : 'Sin estado');
  return (
    <Badge tone={STATUS_TONE[status] ?? 'gray'} className={className}>
      <span><span className="sr-only">Estado: </span>{label}</span>
    </Badge>
  );
}
export const STATUS_OPTIONS = Object.keys(STATUS_LABEL);

// ---------- Fechas America/Mexico_City ----------
function tzOffsetMs(date: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(date);
  const p: Record<string, number> = {};
  for (const x of parts) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - date.getTime();
}
/** ISO UTC -> valor para <input type="datetime-local"> en hora de México */
export function toLocalInput(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const local = new Date(d.getTime() + tzOffsetMs(d));
  return local.toISOString().slice(0, 16);
}
/** Valor datetime-local (hora de México) -> ISO UTC.
 *  Valor mal formado o fecha imposible (31 de febrero): '' en vez de
 *  tronar con RangeError o rodar en silencio a otro día; quien llama
 *  ya trata ''/NaN como «fecha por confirmar». Acepta segundos
 *  opcionales, como los que puede traer un datetime-local. */
export function fromLocalInput(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!m) return '';
  const [, y, mo, d, h, mi, s = '00'] = m;
  const guess = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`);
  if (Number.isNaN(guess)) return '';
  const g = new Date(guess);
  const same = g.getUTCFullYear() === Number(y) && g.getUTCMonth() + 1 === Number(mo)
    && g.getUTCDate() === Number(d) && g.getUTCHours() === Number(h)
    && g.getUTCMinutes() === Number(mi) && g.getUTCSeconds() === Number(s);
  if (!same) return '';
  return new Date(guess - tzOffsetMs(g)).toISOString();
}
const validDate = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? null : d; };
export const fmtDay = (iso: string) => { const d = validDate(iso); return d ? new Intl.DateTimeFormat('es-MX', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }).format(d) : '—'; };
export const fmtHour = (iso: string) => { const d = validDate(iso); return d ? new Intl.DateTimeFormat('es-MX', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true }).format(d) : '—'; };
export const fmtWhen = (iso: string) => (validDate(iso) ? `${fmtDay(iso)} · ${fmtHour(iso)}` : '—');
/** Centavos -> pesos. null/undefined/0 siguen siendo $0 (contrato de
 *  siempre); NaN/Infinity es un dato inválido y se dice «—», nunca $0
 *  disfrazado (fmtMoney ya los trata como «sin precio honesto»). */
export const pesos = (cents?: number | null) =>
  cents != null && !Number.isFinite(cents) ? '—' : fmtMoney(cents ?? 0) ?? '$0';
