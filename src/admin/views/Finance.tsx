// Finanzas (agente 8/15) — ingresos, egresos y neto del consultorio.
//
// Alcance según la API real (worker/routes/admin.ts):
// - GET /api/admin/finance/summary y GET /api/admin/payments son adminOnly
//   (clinic_admin; superadmin pasa siempre). Recepción puede POST /payments
//   (solo ingreso pagado), pero no ve esta vista: AdminApp la monta solo
//   para clinic_admin/superadmin.
// - La API NO acepta filtros de fecha ni tiene endpoint de exportación de
//   finanzas: el resumen es del mes en curso (servidor) y payments devuelve
//   los últimos 300 movimientos con bandera `truncated` (true solo si hay
//   más de 300; exactamente 300 NO es truncado). Los filtros de abajo operan
//   sobre los ya cargados y se etiquetan como tal (aviso solo si truncated:
//   no es reporte completo); no se inventa export.
// - Todo cálculo de día/mes/rango en cliente usa America/Mexico_City (TZ),
//   nunca UTC: ver localMonthKey/currentMonthRangeKeys y sus tests de frontera.
// - Dinero siempre en centavos enteros; el chequeo ginecológico completo
//   ($1,200 MXN, servicio estrella) es el ingreso típico de referencia.
import { useMemo, useRef, useState } from 'react';
import { Plus, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import { Button, Input, Label, Modal, Select } from '../../components';
import { adminApi, errMsg, TZ } from '../../lib/api';
import { fmtWhen, LoadState, PageHeader, useLoad, type Toast } from '../ui';

interface Summary {
  summary: Record<string, number>;
  byMethod: { method: string; totalCents: number; count: number }[];
  byMonth: { month: string; totalCents: number }[];
}
export interface Payment {
  id: string; amountCents?: number; amount_cents?: number; method?: string; status?: string;
  direction?: string; category?: string | null; patientName?: string | null; serviceName?: string | null;
  appointmentCode?: string | null; paidAt?: string | null; paid_at?: string | null; createdAt?: string; created_at?: string; notes?: string | null;
}
export const METHOD_LABEL: Record<string, string> = { cash: 'Efectivo', transfer: 'Transferencia', card: 'Tarjeta', mercado_pago: 'Mercado Pago', other: 'Otro' };
export const STATUS_LABEL_P: Record<string, string> = { paid: 'Pagado', pending: 'Pendiente', refunded: 'Reembolsado', cancelled: 'Cancelado', failed: 'Fallido' };

/** Chequeo ginecológico completo: ingreso típico / servicio estrella. */
export const CHEQUEO_CENTS = 120_000; // $1,200 MXN
/** Tope que valida el servidor en POST /payments ($100,000 MXN). */
export const MAX_AMOUNT_CENTS = 10_000_000;
/** GET /payments devuelve como máximo los últimos 300, sin filtro en servidor. */
export const PAYMENTS_LIMIT = 300;

// ---------- Helpers puros (centavos enteros; testeados en tests/qa-finance.test.ts) ----------

/**
 * Formatea centavos a MXN. A diferencia de pesos() de ../ui (que vía
 * fmtMoney devuelve $0 para negativos), aquí un neto negativo se ve como
 * -$1,200 y el cero como $0. Decimales solo si hay centavos sueltos.
 */
export function formatCents(cents?: number | null): string {
  const n = Math.round(cents ?? 0);
  return new Intl.NumberFormat('es-MX', {
    style: 'currency', currency: 'MXN',
    minimumFractionDigits: n % 100 === 0 ? 0 : 2,
    maximumFractionDigits: n % 100 === 0 ? 0 : 2,
  }).format(n / 100);
}

/**
 * Parsea un monto escrito en pesos ("1200", "1,200", "$1,200.50") a
 * centavos enteros. Devuelve null si no es un monto válido > 0, si trae
 * más de 2 decimales o si rebasa el tope del servidor. La coma solo se
 * acepta como separador de miles bien agrupado (grupos de 3: "1,200",
 * "12,345"): "1,20" es ambiguo (¿decimal?) y se rechaza en vez de
 * adivinarlo como $120.
 */
export function parsePesosToCents(input: string): number | null {
  // Solo espacios en los extremos (y uno tras el $): un espacio interno
  // ("12 00", "1200 5") no se borra en silencio convirtiéndolo en otro
  // monto ($1,200 / $12,005); se rechaza y se reescribe.
  const raw = input.trim().replace(/^\$\s?/, '');
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(raw)) return null;
  const clean = raw.replace(/,/g, '');
  const [pesos, dec = ''] = clean.split('.');
  const cents = Number(pesos) * 100 + Number(dec.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > MAX_AMOUNT_CENTS) return null;
  return cents;
}

export const paymentCents = (p: Payment): number => Math.round(p.amountCents ?? p.amount_cents ?? 0);
export const paymentWhen = (p: Payment): string => p.paidAt ?? p.paid_at ?? p.createdAt ?? p.created_at ?? '';
/** Sin direction (registros viejos) se trata como ingreso, igual que el servidor. */
export const isExpense = (p: Payment): boolean => p.direction === 'expense';

/** Fecha local (America/Mexico_City) yyyy-mm-dd de un ISO, para filtrar por día. */
export function localDateKey(iso: string): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

/**
 * Mes local (America/Mexico_City) yyyy-mm de un ISO. Ojo en la frontera:
 * 2026-12-01T05:59Z todavía es 30-nov 23:59 en CDMX (mes 2026-11) y
 * 2026-12-01T06:00Z ya es 1-dic 00:00 (mes 2026-12). Nunca usar el mes UTC
 * (toISOString().slice(0, 7) / getUTCMonth) para finanzas del consultorio.
 */
export function localMonthKey(iso: string): string {
  return localDateKey(iso).slice(0, 7);
}

/** Hoy en CDMX (yyyy-mm-dd), no en UTC ni en la zona del navegador. */
export function todayKey(now: Date = new Date()): string {
  return localDateKey(now.toISOString());
}

/**
 * Rango del mes en curso en CDMX: del día 1 local a hoy local. Si en UTC ya
 * es 1-ene 02:00 pero en CDMX sigue 31-dic 20:00, el mes sigue siendo
 * diciembre: { month: '2026-12', from: '2026-12-01', to: '2026-12-31' }.
 */
export function currentMonthRangeKeys(now: Date = new Date()): { month: string; from: string; to: string } {
  const to = todayKey(now);
  return { month: to.slice(0, 7), from: `${to.slice(0, 8)}01`, to };
}

/** Etiqueta corta de un mes yyyy-mm (p. ej. "dic"), siempre en CDMX. */
export function monthKeyLabel(month: string): string {
  if (!/^\d{4}-\d{2}$/.test(month)) return month;
  return new Intl.DateTimeFormat('es-MX', { timeZone: TZ, month: 'short' })
    .format(new Date(`${month}-15T12:00:00Z`));
}

export interface PaymentFilters {
  from?: string; // yyyy-mm-dd inclusive (fecha local)
  to?: string;   // yyyy-mm-dd inclusive (fecha local)
  direction?: 'all' | 'income' | 'expense';
  method?: string; // 'all' o clave de METHOD_LABEL
  status?: string; // 'all' o clave de STATUS_LABEL_P
  query?: string;
}

export function filterPayments(payments: Payment[], f: PaymentFilters): Payment[] {
  const q = (f.query ?? '').trim().toLowerCase();
  return payments.filter((p) => {
    if (f.direction && f.direction !== 'all' && (isExpense(p) ? 'expense' : 'income') !== f.direction) return false;
    if (f.method && f.method !== 'all' && (p.method ?? '') !== f.method) return false;
    if (f.status && f.status !== 'all' && (p.status ?? '') !== f.status) return false;
    if (f.from || f.to) {
      const day = localDateKey(paymentWhen(p));
      if (!day) return false;
      if (f.from && day < f.from) return false;
      if (f.to && day > f.to) return false;
    }
    if (q) {
      const hay = [p.category, p.patientName, p.serviceName, p.appointmentCode, p.notes]
        .filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export interface PaymentsSummary {
  incomeCents: number; expenseCents: number; netCents: number; pendingCents: number;
  incomeCount: number; expenseCount: number; averageTicketCents: number;
}

/**
 * Totales de una lista: solo `paid` suma a ingresos/egresos (y por tanto al
 * neto); `pending` de ingreso va aparte como por cobrar; reembolsados,
 * cancelados y fallidos no cuentan en nada.
 */
export function summarizePayments(payments: Payment[]): PaymentsSummary {
  let incomeCents = 0, expenseCents = 0, pendingCents = 0, incomeCount = 0, expenseCount = 0;
  for (const p of payments) {
    const cents = paymentCents(p);
    if (p.status === 'paid') {
      if (isExpense(p)) { expenseCents += cents; expenseCount += 1; }
      else { incomeCents += cents; incomeCount += 1; }
    } else if (p.status === 'pending' && !isExpense(p)) {
      pendingCents += cents;
    }
  }
  return {
    incomeCents, expenseCents, netCents: incomeCents - expenseCents, pendingCents,
    incomeCount, expenseCount,
    averageTicketCents: incomeCount ? Math.round(incomeCents / incomeCount) : 0,
  };
}

/** Ingresos pagados agrupados por método, mayor a menor, con participación. */
export function byMethodTotals(payments: Payment[]): { method: string; totalCents: number; count: number; share: number }[] {
  const map = new Map<string, { totalCents: number; count: number }>();
  let total = 0;
  for (const p of payments) {
    if (p.status !== 'paid' || isExpense(p)) continue;
    const method = p.method ?? 'other';
    const row = map.get(method) ?? { totalCents: 0, count: 0 };
    row.totalCents += paymentCents(p); row.count += 1;
    map.set(method, row); total += paymentCents(p);
  }
  return [...map.entries()]
    .map(([method, r]) => ({ method, ...r, share: total ? r.totalCents / total : 0 }))
    .sort((a, b) => b.totalCents - a.totalCents);
}

/** Cuántos chequeos de $1,200 equivalen a un monto (referencia rápida). */
export const chequeoEquivalents = (cents: number): number => cents / CHEQUEO_CENTS;

const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—');

export default function Finance({ toast }: { toast: Toast }) {
  const { data, error, loading, reload } = useLoad(async () => {
    const [summary, payments] = await Promise.all([
      adminApi.financeSummary<Summary>(),
      adminApi.payments<{ payments: Payment[]; truncated?: boolean }>(),
    ]);
    // truncated del servidor manda; sin bandera (servidor viejo) se infiere
    // del tope. Exactamente 300 con truncated=false es lista completa.
    return { summary, payments: payments.payments, truncated: payments.truncated ?? payments.payments.length >= PAYMENTS_LIMIT };
  });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // Clave de idempotencia por apertura del modal: si la respuesta se pierde
  // y se reintenta Guardar, el servidor devuelve el mismo asiento en vez de
  // duplicar el ingreso/egreso (doble conteo). Nueva clave en cada apertura
  // y tras guardar; cambiar los datos tras un fallo ambiguo da 409 honesto.
  const idempotencyRef = useRef('');
  const [form, setForm] = useState({ direction: 'income', amountPesos: '', method: 'cash', status: 'paid', category: 'consulta', notes: '' });
  // Formulario limpio en cada apertura: clave nueva + datos de un intento
  // anterior no se re-guardan de un toque si la respuesta se había perdido.
  const openModal = () => {
    idempotencyRef.current = crypto.randomUUID();
    setForm({ direction: 'income', amountPesos: '', method: 'cash', status: 'paid', category: 'consulta', notes: '' });
    setOpen(true);
  };
  const [filters, setFilters] = useState<Required<PaymentFilters>>({ from: '', to: '', direction: 'all', method: 'all', status: 'all', query: '' });

  const payments = useMemo(() => data?.payments ?? [], [data]);
  const filtered = useMemo(() => filterPayments(payments, filters), [payments, filters]);
  const filteredTotals = useMemo(() => summarizePayments(filtered), [filtered]);
  // summarizePayments solo aparta el ingreso pendiente (por cobrar); el
  // egreso pendiente (por pagar) se calcula aquí para no esconderlo.
  const pendingExpenseCents = useMemo(
    () => filtered.filter((p) => p.status === 'pending' && isExpense(p))
      .reduce((acc, p) => acc + paymentCents(p), 0),
    [filtered]);
  const filtersActive = Boolean(filters.from || filters.to || filters.query || filters.direction !== 'all' || filters.method !== 'all' || filters.status !== 'all');
  const formCents = parsePesosToCents(form.amountPesos);

  async function save() {
    if (busy) return;
    if (formCents === null) {
      toast(form.amountPesos.trim()
        ? 'Monto no válido: escribe pesos mayor a cero, máximo $100,000 y hasta 2 decimales (ej. 1,200).'
        : 'Escribe un monto mayor a cero.', false);
      return;
    }
    setBusy(true);
    try {
      await adminApi.createPayment({
        direction: form.direction, amountCents: formCents, method: form.method,
        status: form.status, category: form.category.trim(), notes: form.notes.trim(),
        idempotencyKey: idempotencyRef.current || undefined,
      });
      toast(form.direction === 'expense' ? 'Egreso registrado.' : 'Ingreso registrado.');
      idempotencyRef.current = '';
      setOpen(false);
      setForm({ direction: 'income', amountPesos: '', method: 'cash', status: 'paid', category: 'consulta', notes: '' });
      await reload();
    } catch (e) {
      const msg = errMsg(e);
      // 409 de idempotencia: el intento anterior sí quedó registrado con
      // otros datos (respuesta perdida + edición posterior). Reintentar
      // Guardar con esta clave siempre dará 409; lo honesto es revisar
      // Movimientos antes de registrar otro, para no duplicar el asiento.
      toast(msg.includes('ya se usó')
        ? 'Ese intento ya quedó registrado con datos distintos. Cierra el modal y revisa Movimientos antes de registrar otro, para no duplicarlo.'
        : msg, false);
    }
    finally { setBusy(false); }
  }

  const s = data?.summary.summary ?? {};
  const incomeMonth = s.collectedThisMonthCents ?? 0;
  const expenseMonth = s.expensesThisMonthCents ?? 0;
  const netMonth = s.netThisMonthCents ?? incomeMonth - expenseMonth;
  const cards = [
    {
      icon: TrendingUp, label: 'Ingresos del mes', value: formatCents(incomeMonth), danger: false,
      sub: `${s.paymentsThisMonth ?? 0} ${s.paymentsThisMonth === 1 ? 'pago' : 'pagos'} · ticket promedio ${formatCents(s.averageTicketCents)} · ≈ ${chequeoEquivalents(incomeMonth).toFixed(1)} chequeos de $1,200`,
    },
    {
      icon: TrendingDown, label: 'Egresos del mes', value: formatCents(expenseMonth), danger: false,
      sub: incomeMonth > 0 ? `${pct(expenseMonth, incomeMonth)} de los ingresos del mes` : 'Gastos registrados',
    },
    {
      icon: Wallet, label: 'Neto del mes', value: formatCents(netMonth), danger: netMonth < 0,
      sub: 'Ingresos pagados menos egresos pagados del mes',
    },
    {
      // pendingCents del servidor es histórico y NO separa ingreso/egreso;
      // outstanding (esperado por citas − cobrado) NO se suma: un pendiente
      // ligado a una cita contaría dos veces.
      icon: Wallet, label: 'Pendientes registrados', value: formatCents(s.pendingCents), danger: false,
      sub: `Histórico, sin separar ingreso/egreso. Esperado por citas del mes: ${formatCents(s.expectedThisMonthCents)} · faltante esperado−cobrado (mínimo $0): ${formatCents(s.outstandingThisMonthCents)} (no se suma al pendiente). Histórico cobrado: ${formatCents(s.collectedTotalCents)}`,
    },
  ];
  const maxMonth = Math.max(1, ...(data?.summary.byMonth.map((x) => x.totalCents) ?? [1]));
  const methodRows = (data?.summary.byMethod ?? []).slice().sort((a, b) => b.totalCents - a.totalCents);
  const methodTotal = methodRows.reduce((acc, x) => acc + x.totalCents, 0);

  return (
    <div>
      <PageHeader title="Finanzas" desc="Ingresos y egresos registrados en el panel (en demo, registros de prueba). Registrar un movimiento solo lo anota: no procesa cobros reales con tarjeta ni Mercado Pago. Montos en pesos, guardados en centavos. Fechas y rangos en hora de la Ciudad de México. Solo administración ve esta vista; recepción registra cobros desde la ficha de cada paciente en Pacientes."
        actions={<Button onClick={openModal}><Plus className="size-4" /> Registrar movimiento</Button>} />
      <LoadState loading={loading} error={error} hasData={!!data} onRetry={() => void reload()}>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {cards.map((c) => (
            <div key={c.label} className="a-surface rounded-3xl p-5">
              <c.icon className="a-accent size-6" />
              <p className={`mt-3 font-serif text-2xl leading-none sm:text-3xl${c.danger ? ' text-red-700 dark:text-red-300' : ''}`}>{c.value}</p>
              <p className="mt-2 text-sm font-semibold">{c.label}</p>
              <p className="a-muted text-xs">{c.sub}</p>
            </div>
          ))}
        </div>

        <div className="mt-6 grid gap-4 lg:grid-cols-5">
          <section className="a-surface rounded-3xl p-6 lg:col-span-2">
            <h2 className="font-serif text-xl">Ingresos últimos 6 meses</h2>
            {(data?.summary.byMonth ?? []).length === 0 && (
              <p className="a-muted mt-4 text-sm">El servidor no devolvió el historial por mes todavía.</p>
            )}
            <div className="mt-5 flex h-36 items-end gap-3">
              {(data?.summary.byMonth ?? []).map((x) => (
                <div key={x.month} className="flex flex-1 flex-col items-center gap-1.5" title={`${x.month}: ${formatCents(x.totalCents)}`}>
                  <span className="text-[11px] font-bold">{formatCents(x.totalCents)}</span>
                  <div className="w-full rounded-t-xl" style={{ height: `${Math.max(6, (x.totalCents / maxMonth) * 92)}px`, background: 'var(--a-accent)' }} />
                  <span className="a-muted text-[11px] capitalize">{monthKeyLabel(x.month)}</span>
                </div>
              ))}
            </div>
            <h3 className="mt-6 font-serif text-lg">Por método (este mes)</h3>
            {methodRows.length === 0
              ? <p className="a-muted mt-2 text-sm">Sin ingresos este mes todavía.</p>
              : <ul className="mt-3 space-y-3 text-sm">
                  {methodRows.map((x) => (
                    <li key={x.method}>
                      <div className="flex justify-between gap-2">
                        <span>{METHOD_LABEL[x.method] ?? x.method} <span className="a-muted">({x.count} · {pct(x.totalCents, methodTotal)})</span></span>
                        <b>{formatCents(x.totalCents)}</b>
                      </div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full" style={{ background: 'var(--a-border)' }} aria-hidden>
                        <div className="h-full rounded-full" style={{ width: `${methodTotal ? (x.totalCents / methodTotal) * 100 : 0}%`, background: 'var(--a-accent)' }} />
                      </div>
                    </li>
                  ))}
                </ul>}
          </section>

          <section className="a-surface rounded-3xl p-6 lg:col-span-3">
            <h2 className="font-serif text-xl">Movimientos</h2>
            <p className="a-muted mt-1 text-xs">
              Filtros sobre los últimos {payments.length} movimientos cargados (la API devuelve hasta {PAYMENTS_LIMIT}, sin filtro de fecha en servidor;
              las fechas se comparan en hora de la Ciudad de México).
              Los totales filtrados cuentan solo pagados de esos registros cargados; el ingreso pendiente va en «Por cobrar»
              y el egreso pendiente en «Por pagar». Ningún pendiente suma al neto hasta marcarse pagado (hoy no hay edición de movimientos: se registra uno nuevo).
            </p>
            {data?.truncated && (
              <p className="mt-2 rounded-2xl border px-3 py-2 text-xs font-semibold text-amber-800 dark:text-amber-100" style={{ borderColor: 'var(--a-border)' }}>
                La API truncó la lista a los {PAYMENTS_LIMIT} movimientos más recientes y hay anteriores no incluidos,
                así que los totales filtrados de abajo NO son un reporte completo de todo el periodo.
                Las tarjetas del mes de arriba sí suman en servidor sobre todas las filas.
              </p>
            )}

            <div className="mt-4 flex flex-wrap items-end gap-2">
              <div><Label htmlFor="fin-filter-from">Desde</Label>
                <Input id="fin-filter-from" type="date" value={filters.from} max={filters.to || undefined}
                  onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></div>
              <div><Label htmlFor="fin-filter-to">Hasta</Label>
                <Input id="fin-filter-to" type="date" value={filters.to} min={filters.from || undefined}
                  onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></div>
              <div className="flex gap-1.5 pb-0.5">
                <Button size="sm" variant="outline" onClick={() => setFilters({ ...filters, from: todayKey(), to: todayKey() })}>Hoy</Button>
                <Button size="sm" variant="outline" onClick={() => { const r = currentMonthRangeKeys(); setFilters({ ...filters, from: r.from, to: r.to }); }}>Este mes</Button>
                {filtersActive && (
                  <Button size="sm" variant="ghost" onClick={() => setFilters({ from: '', to: '', direction: 'all', method: 'all', status: 'all', query: '' })}>Limpiar</Button>
                )}
              </div>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-4">
              <div><Label htmlFor="fin-filter-direction">Tipo</Label>
                <Select id="fin-filter-direction" value={filters.direction} onChange={(e) => setFilters({ ...filters, direction: e.target.value as Required<PaymentFilters>['direction'] })}>
                  <option value="all">Ingresos y egresos</option><option value="income">Solo ingresos</option><option value="expense">Solo egresos</option>
                </Select></div>
              <div><Label htmlFor="fin-filter-method">Método</Label>
                <Select id="fin-filter-method" value={filters.method} onChange={(e) => setFilters({ ...filters, method: e.target.value })}>
                  <option value="all">Todos</option>
                  {Object.entries(METHOD_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </Select></div>
              <div><Label htmlFor="fin-filter-status">Estado</Label>
                <Select id="fin-filter-status" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
                  <option value="all">Todos</option>
                  {Object.entries(STATUS_LABEL_P).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </Select></div>
              <div><Label htmlFor="fin-filter-query">Buscar</Label>
                <Input id="fin-filter-query" type="search" value={filters.query} onChange={(e) => setFilters({ ...filters, query: e.target.value })} placeholder="paciente, concepto…" /></div>
            </div>

            <p className="a-muted mt-4 text-xs">
              Totales de los {filtered.length} movimientos visibles, de {payments.length} cargados (máximo {PAYMENTS_LIMIT}).
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              {[
                { label: `Ingresos (${filteredTotals.incomeCount})`, value: formatCents(filteredTotals.incomeCents), danger: false },
                { label: `Egresos (${filteredTotals.expenseCount})`, value: formatCents(filteredTotals.expenseCents), danger: false },
                { label: 'Neto filtrado', value: formatCents(filteredTotals.netCents), danger: filteredTotals.netCents < 0 },
                { label: 'Por cobrar', value: formatCents(filteredTotals.pendingCents), danger: false },
              ].map((t) => (
                <div key={t.label} className="rounded-2xl border px-3 py-2" style={{ borderColor: 'var(--a-border)' }}>
                  <p className="a-muted text-[11px] font-semibold">{t.label}</p>
                  <p className={`font-bold${t.danger ? ' text-red-700 dark:text-red-300' : ''}`}>{t.value}</p>
                </div>
              ))}
            </div>
            {pendingExpenseCents > 0 && (
              <p className="a-muted mt-2 text-xs">
                Por pagar (egresos pendientes en lo filtrado): <b>{formatCents(pendingExpenseCents)}</b>.
                No cuenta en el neto ni en «Por cobrar» hasta pagarse.
              </p>
            )}
            {filteredTotals.incomeCount > 0 && (
              <p className="a-muted mt-2 text-xs">
                Ticket promedio filtrado: {formatCents(filteredTotals.averageTicketCents)}
                {' '}· ≈ {chequeoEquivalents(filteredTotals.incomeCents).toFixed(1)} chequeos de $1,200
              </p>
            )}

            {filtered.length === 0
              ? <p className="a-muted mt-4 text-sm">
                  {payments.length === 0
                    ? 'Todavía no hay movimientos. Registra el primero con el botón de arriba.'
                    : 'Ningún movimiento coincide con esos filtros. Prueba limpiarlos o ampliar las fechas.'}
                </p>
              : <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[520px] text-left text-sm">
                    <thead><tr className="a-muted border-b" style={{ borderColor: 'var(--a-border)' }}>
                      <th className="py-2 pr-3 font-semibold">Fecha</th><th className="py-2 pr-3 font-semibold">Concepto</th>
                      <th className="py-2 pr-3 font-semibold">Método</th><th className="py-2 pr-3 font-semibold">Estado</th>
                      <th className="py-2 text-right font-semibold">Monto</th>
                    </tr></thead>
                    <tbody>
                      {filtered.map((p) => {
                        const when = paymentWhen(p);
                        const expense = isExpense(p);
                        return (
                          <tr key={p.id} className="border-b last:border-0" style={{ borderColor: 'var(--a-border)' }}>
                            <td className="py-2.5 pr-3 whitespace-nowrap">{when ? fmtWhen(when) : '—'}</td>
                            <td className="py-2.5 pr-3">{p.category ?? (expense ? 'Gasto' : 'Consulta')}
                              {p.patientName ? <span className="a-muted"> · {p.patientName}</span> : null}
                              {p.serviceName ? <span className="a-muted"> · {p.serviceName}</span> : null}
                              {p.appointmentCode ? <span className="a-muted"> · {p.appointmentCode}</span> : null}
                              {p.notes ? <span className="a-muted block text-xs">{p.notes}</span> : null}</td>
                            <td className="py-2.5 pr-3">{METHOD_LABEL[p.method ?? ''] ?? p.method ?? '—'}</td>
                            <td className="py-2.5 pr-3">{STATUS_LABEL_P[p.status ?? ''] ?? p.status ?? '—'}</td>
                            <td className={`py-2.5 text-right font-bold${expense ? ' text-red-700 dark:text-red-300' : ''}`}>
                              {expense ? '−' : '+'}{formatCents(paymentCents(p))}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>}
          </section>
        </div>
      </LoadState>

      <Modal open={open} onClose={() => { if (!busy) setOpen(false); }} title="Registrar movimiento">
        <p className="a-muted mb-4 text-sm">
          Esto solo anota el movimiento en el panel; no cobra nada a la paciente
          (sin cargo a tarjeta ni Mercado Pago). El método es cómo se pagó fuera del sistema.
        </p>
        {/* Controles deshabilitados mientras guarda: editar en vuelo haría
            que lo visible difiera de lo enviado y, si la respuesta se
            pierde, el reintento con datos cambiados cae en 409. */}
        <div className="mb-4 flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={busy}
            onClick={() => setForm({ ...form, direction: 'income', amountPesos: '1200', category: 'chequeo ginecológico completo' })}>
            Chequeo completo · $1,200
          </Button>
          <span className="a-muted self-center text-xs">Ingreso típico: rellena monto y concepto, ajusta método y estado.</span>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><Label htmlFor="fin-form-direction">Tipo</Label>
            <Select id="fin-form-direction" disabled={busy} value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value, category: e.target.value === 'expense' ? 'gasto' : 'consulta' })}>
              <option value="income">Ingreso</option><option value="expense">Egreso</option>
            </Select></div>
          <div><Label htmlFor="fin-form-amount">Monto (MXN)</Label>
            <Input id="fin-form-amount" disabled={busy} inputMode="decimal" value={form.amountPesos} onChange={(e) => setForm({ ...form, amountPesos: e.target.value })} placeholder="1,200" />
            <p className="a-muted mt-1 text-xs">
              {formCents !== null
                ? `Se guarda como ${formatCents(formCents)} (${formCents.toLocaleString('es-MX')} centavos).`
                : 'Pesos, hasta 2 decimales, máximo $100,000.'}
            </p></div>
          <div><Label htmlFor="fin-form-method">Método</Label>
            <Select id="fin-form-method" disabled={busy} value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
              {Object.entries(METHOD_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select></div>
          <div><Label htmlFor="fin-form-status">Estado</Label>
            <Select id="fin-form-status" disabled={busy} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              <option value="paid">Pagado</option><option value="pending">Pendiente</option>
            </Select>
            {form.status === 'pending' && (
              <p className="a-muted mt-1 text-xs">
                Pendiente no suma al neto: queda como {form.direction === 'expense' ? 'por pagar' : 'por cobrar'}.
              </p>
            )}</div>
          <div className="sm:col-span-2"><Label htmlFor="fin-form-category">Categoría / concepto</Label>
            <Input id="fin-form-category" disabled={busy} value={form.category} list="finance-categories" maxLength={120}
              onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="consulta, renta, insumos…" />
            <datalist id="finance-categories">
              {['chequeo ginecológico completo', 'consulta', 'ultrasonido', 'renta', 'insumos', 'nómina', 'servicios', 'publicidad', 'gasto']
                .map((c) => <option key={c} value={c} />)}
            </datalist></div>
          <div className="sm:col-span-2"><Label htmlFor="fin-form-notes">Notas</Label>
            <Input id="fin-form-notes" disabled={busy} value={form.notes} maxLength={2000} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Cancelar</Button>
          <Button loading={busy} onClick={() => void save()}>Guardar</Button>
        </div>
      </Modal>
    </div>
  );
}
