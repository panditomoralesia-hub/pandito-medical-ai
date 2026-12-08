// Utilidades y piezas compartidas del panel admin (agente 6)
import { useCallback, useEffect, useRef, useState } from 'react';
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
  const fnRef = useRef(fn); fnRef.current = fn;
  const seqRef = useRef(0);
  const hasDataRef = useRef(false);
  const reload = useCallback(async () => {
    const seq = ++seqRef.current;
    // Solo la primera carga muestra spinner de pantalla completa; los
    // refrescos (buscar, Actualizar) conservan lo ya pintado.
    if (hasDataRef.current) setRefreshing(true); else setLoading(true);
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
  return { data, error, loading, refreshing, reload, setData };
}

export function LoadState({ loading, error, empty, emptyTitle, emptyDesc, onRetry, hasData, children }: {
  loading: boolean; error: string | null; empty?: boolean; emptyTitle?: string; emptyDesc?: string;
  onRetry?: () => void; hasData?: boolean; children: React.ReactNode;
}) {
  if (loading && !hasData) return <div className="py-16"><Spinner label="Cargando datos reales…" /></div>;
  if (error && !hasData) return (
    <Alert tone="error"><span className="font-semibold">No se pudo cargar.</span> {error}
      {onRetry && <Button size="sm" variant="outline" className="ml-3" onClick={onRetry}>Reintentar</Button>}
    </Alert>
  );
  if (empty) return <>
    {error && <div className="mb-4"><Alert tone="error">
      <span className="font-semibold">No se pudo actualizar.</span> {error}
      {onRetry && <Button size="sm" variant="outline" className="ml-3" onClick={onRetry}>Reintentar</Button>}
    </Alert></div>}
    <EmptyState title={emptyTitle ?? 'Todavía no hay datos'} description={emptyDesc} />
  </>;
  // Error al refrescar con datos previos: aviso arriba, datos siguen visibles.
  return <>
    {error && <div className="mb-4"><Alert tone="error">
      <span className="font-semibold">No se pudo actualizar.</span> {error}
      {onRetry && <Button size="sm" variant="outline" className="ml-3" onClick={onRetry}>Reintentar</Button>}
    </Alert></div>}
    {children}
  </>;
}

export function PageHeader({ title, desc, actions }: { title: string; desc?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="font-serif text-3xl leading-tight sm:text-4xl">{title}</h1>
        {desc && <p className="a-muted mt-1 max-w-2xl text-[15px]">{desc}</p>}
      </div>
      {actions && <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{actions}</div>}
    </div>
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
export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONE[status] ?? 'gray'}>{STATUS_LABEL[status] ?? status}</Badge>;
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
/** Valor datetime-local (hora de México) -> ISO UTC */
export function fromLocalInput(value: string): string {
  if (!value) return '';
  const guess = Date.parse(value + ':00Z');
  return new Date(guess - tzOffsetMs(new Date(guess))).toISOString();
}
const validDate = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? null : d; };
export const fmtDay = (iso: string) => { const d = validDate(iso); return d ? new Intl.DateTimeFormat('es-MX', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }).format(d) : '—'; };
export const fmtHour = (iso: string) => { const d = validDate(iso); return d ? new Intl.DateTimeFormat('es-MX', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true }).format(d) : '—'; };
export const fmtWhen = (iso: string) => (iso ? `${fmtDay(iso)} · ${fmtHour(iso)}` : '—');
export const pesos = (cents?: number | null) => fmtMoney(cents ?? 0) ?? '$0';
