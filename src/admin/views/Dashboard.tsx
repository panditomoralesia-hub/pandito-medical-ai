// Resumen (Dashboard) — métricas del servidor, sin recalcular en cliente.
//
// Contrato real (GET /api/admin/dashboard, worker/routes/admin.ts):
// - "Hoy" y últimos 7 días: rangos de día en America/Mexico_City del servidor
//   (dayRangeUtc). La UI no deriva hoy/mañana/semana/mes del navegador ni de
//   UTC: solo formatea las fechas yyyy-mm-dd que manda el servidor con Intl
//   en America/Mexico_City (TZ).
// - appointmentsToday/upcoming7Days cuentan solo estados activos (pending,
//   reserved, confirmed, waiting, in_consultation): una cita ya completada o
//   cancelada hoy NO suma. upcoming7Days es [hoy 00:00, hoy+7d), o sea hoy +
//   6 días más, incluidas las horas de hoy ya pasadas.
// - pending solo cuenta de hoy en adelante (pendientes viejas quedan fuera).
// - Todo lo "del mes" es el mes local acotado del servidor
//   (monthRangeUtc: [inicio del mes en America/Mexico_City, inicio del
//   siguiente)): no incluye meses anteriores ni siguientes; dentro del mes
//   sí incluye citas futuras ya agendadas.
// - revenue* solo viene para clinic_admin/superadmin y es pagos 'paid' de
//   ingreso registrados; sin ese campo no se muestra la tarjeta (no $0).
// - nextAppointments: máximo 6, desde ahora. topServices: máximo 5, sin
//   canceladas, de este mes (incluye futuras del mismo mes).
// - Ocupación NO se muestra: el servidor no envía capacidad/horarios para
//   calcularla y no se inventa un denominador. La asistencia sí se deriva de
//   conteos reales, con denominador cero protegido (ver attendancePct).
import { CalendarDays, CircleCheck, Clock, MessagesSquare, RefreshCw, Stethoscope, Users, Wallet } from 'lucide-react';
import { Button } from '../../components';
import { apiGet, TZ } from '../../lib/api';
import { apptStart, fmtWhen, LoadState, PageHeader, pesos, StatusBadge, useLoad, type AdminAppointment } from '../ui';

interface DashboardData {
  date: string; demo: boolean; timezone?: string;
  metrics: Record<string, number>;
  byStatus: Record<string, number>;
  last7Days: { date: string; count: number }[];
  nextAppointments: AdminAppointment[];
  topServices: { name: string; count: number }[];
}

// ---------- Helpers puros ----------

/** Número real del servidor o null: ausente/NaN no se disfraza de 0. */
export function safeNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}
const count = (v: unknown): string => {
  const n = safeNum(v);
  return n === null ? '—' : String(n);
};

/**
 * Porcentaje entero con denominador protegido: sin denominador (0, ausente
 * o inválido) devuelve null y la UI muestra "—", nunca NaN% ni 0% inventado.
 */
export function pctOf(part: unknown, total: unknown): number | null {
  const p = safeNum(part);
  const t = safeNum(total);
  if (p === null || t === null || t <= 0) return null;
  return Math.round((p / t) * 100);
}

/**
 * Asistencia de este mes: completadas entre las citas que ya se resolvieron
 * como completada o inasistencia. Las canceladas no cuentan como inasistencia.
 * Sin ninguna resuelta todavía -> null ("—"), no 0%.
 */
export function attendancePct(completed: unknown, noShow: unknown): number | null {
  const c = safeNum(completed);
  const n = safeNum(noShow);
  if (c === null || n === null) return null;
  return pctOf(c, c + n);
}

/**
 * Fecha yyyy-mm-dd del servidor (ya es día en CDMX) -> etiqueta es-MX.
 * Se ancla a mediodía UTC (06:00 en CDMX, mismo día) y se formatea con Intl
 * en America/Mexico_City: el navegador en otra zona no corre el día.
 */
export function dayKeyLabel(dateKey: string, style: 'short' | 'long' = 'short'): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey || '—';
  const d = new Date(`${dateKey}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateKey;
  return new Intl.DateTimeFormat('es-MX', style === 'long'
    ? { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }
    : { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }).format(d);
}

/**
 * Etiqueta compacta para las barras de 7 días: «mar 1» en una línea.
 * La corta completa («mar 1 de dic») se partía en 4 renglones en la
 * tarjeta; el detalle completo sigue en title/aria-label.
 */
export function barDayLabel(dateKey: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey || '—';
  const d = new Date(`${dateKey}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateKey;
  const weekday = new Intl.DateTimeFormat('es-MX', { timeZone: TZ, weekday: 'short' }).format(d).replace('.', '');
  const day = new Intl.DateTimeFormat('es-MX', { timeZone: TZ, day: 'numeric' }).format(d);
  return `${weekday} ${day}`;
}

/** fmtWhen protegido: una fecha inválida del servidor no tumba la vista. */
function safeWhen(iso: string): string {
  return iso && !Number.isNaN(Date.parse(iso)) ? fmtWhen(iso) : 'Hora por confirmar';
}

export default function Dashboard({ goAgenda }: { goAgenda: () => void }) {
  const { data, error, loading, refreshing, reload } = useLoad(() => apiGet<DashboardData>('/api/admin/dashboard'));
  const m = data?.metrics ?? {};
  const asistencia = attendancePct(m.completedThisMonth, m.noShowThisMonth);
  const cards = [
    {
      icon: CalendarDays, label: 'Citas de hoy por atender', value: count(m.appointmentsToday),
      sub: `${count(m.upcoming7Days)} de hoy a +6 días · sin completadas ni canceladas`,
    },
    {
      icon: Clock, label: 'Pendientes de confirmar', value: count(m.pending),
      sub: 'De hoy en adelante · revisar en la agenda',
    },
    {
      icon: CircleCheck, label: 'Completadas este mes', value: count(m.completedThisMonth),
      sub: `${count(m.cancelledThisMonth)} canceladas · ${count(m.noShowThisMonth)} no asistió · asistencia ${asistencia === null ? '—' : `${asistencia}%`}`,
    },
    {
      icon: Users, label: 'Pacientes', value: count(m.totalPatients),
      sub: `${count(m.newPatientsThisMonth)} nuevas este mes`,
    },
    ...(m.revenueThisMonthCents !== undefined
      ? [{
          icon: Wallet, label: 'Ingresos este mes',
          // Presente pero inválido = "—", nunca $0 disfrazado (pesos(null)
          // caería a $0 vía ui.tsx).
          value: safeNum(m.revenueThisMonthCents) === null ? '—' : pesos(m.revenueThisMonthCents),
          sub: `${safeNum(m.revenueTodayCents) === null ? '—' : pesos(m.revenueTodayCents)} hoy · solo pagos cobrados registrados`,
        }]
      : []),
    {
      // El servidor cuenta status != 'closed' (open + pending).
      icon: MessagesSquare, label: 'Conversaciones sin cerrar', value: count(m.openConversations),
      sub: 'Messenger y correo, sin cerrar',
    },
    {
      icon: Stethoscope, label: 'Servicios activos', value: count(m.activeServices),
      sub: 'En la página pública',
    },
  ];
  const last7 = data?.last7Days ?? [];
  const maxBar = Math.max(1, ...last7.map((d) => safeNum(d.count) ?? 0));
  const byStatus = Object.entries(data?.byStatus ?? {});
  const byStatusTotal = byStatus.reduce((sum, [, n]) => sum + (safeNum(n) ?? 0), 0);
  const serverTz = data?.timezone || TZ;
  // La configuración vigente es America/Mexico_City; si el servidor
  // reportara otra zona, el copy la nombra tal cual en vez de seguir
  // diciendo "hora de México" sobre cortes hechos en otra zona.
  const tzLabel = serverTz === TZ ? `hora de México (${TZ})` : `zona del servidor (${serverTz})`;
  return (
    <div>
      <PageHeader
        title="Resumen del consultorio"
        desc={data
          ? `Hoy es ${dayKeyLabel(data.date, 'long')} en ${tzLabel}. ${data.demo ? 'Datos de ejemplo (demo) guardados en D1.' : 'Métricas reales de la base de datos (D1).'}`
          : 'Métricas de la base de datos (D1), en hora de México (America/Mexico_City).'}
        actions={<><Button variant="outline" loading={refreshing} onClick={() => void reload()}><RefreshCw className="size-4" /> Actualizar</Button>
          <Button onClick={goAgenda}><CalendarDays className="size-4" /> Ver agenda</Button></>} />
      <LoadState loading={loading} error={error} hasData={!!data} onRetry={() => void reload()}>
        {data && <>
          {data.demo && <p className="a-accent-bg mb-5 rounded-2xl px-4 py-3 text-sm font-medium">Modo demo: los datos son ficticios y editables. Nada de esto es de pacientes reales.</p>}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {cards.map((c) => (
              <div key={c.label} className="a-surface min-w-0 rounded-3xl p-4 sm:p-5">
                <c.icon className="a-accent size-6" />
                <p className="mt-3 break-words font-serif text-2xl leading-none sm:text-3xl">{c.value}</p>
                <p className="mt-2 text-sm font-semibold">{c.label}</p>
                <p className="a-muted break-words text-xs">{c.sub}</p>
              </div>
            ))}
            <div className="a-surface min-w-0 rounded-3xl p-4 sm:p-5">
              <p className="text-sm font-semibold">Citas últimos 7 días</p>
              <p className="a-muted text-xs">Sin canceladas · incluye hoy</p>
              {last7.length === 0
                ? <p className="a-muted mt-4 text-sm">El servidor no devolvió el conteo por día.</p>
                : <div className="mt-3 flex h-20 items-end gap-2" role="img"
                    aria-label={`Citas por día, últimos 7 días: ${last7.map((d) => `${dayKeyLabel(d.date)}${d.date === data.date ? ' (hoy)' : ''}: ${count(d.count)}`).join(', ')}`}>
                    {last7.map((d) => {
                      const n = safeNum(d.count) ?? 0;
                      const isToday = d.date === data.date;
                      return (
                        <div key={d.date} aria-hidden className="flex min-w-0 flex-1 flex-col items-center gap-1"
                          title={`${dayKeyLabel(d.date)}${isToday ? ' (hoy)' : ''}: ${count(d.count)} citas`}>
                          <span className="text-xs font-bold">{n}</span>
                          {/* Cero = línea base de 2px, no una barra que parezca cita. */}
                          <div className="w-full rounded-t-lg"
                            style={{ height: `${n <= 0 ? 2 : Math.max(8, (n / maxBar) * 56)}px`, background: 'var(--a-accent)', opacity: isToday ? 1 : 0.55 }} />
                          <span className={`text-center text-[10px] leading-tight ${isToday ? 'font-bold' : 'a-muted'}`}>
                            {isToday ? 'hoy' : barDayLabel(d.date)}
                          </span>
                        </div>
                      );
                    })}
                  </div>}
            </div>
          </div>

          <div className="mt-6 grid gap-4 lg:grid-cols-5">
            <section className="a-surface min-w-0 rounded-3xl p-4 sm:p-6 lg:col-span-3">
              <h2 className="font-serif text-xl">Próximas citas</h2>
              <p className="a-muted text-xs">Hasta 6 siguientes activas (sin completadas ni canceladas), desde ahora; horas en {TZ}.</p>
              {data.nextAppointments.length === 0
                ? <p className="a-muted mt-4 text-sm">No hay citas próximas. Cuando alguien reserve en la página, aparecerá aquí.</p>
                : <ul className="mt-4 divide-y">
                    {data.nextAppointments.map((a) => (
                      <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                        <div className="min-w-0">
                          <p className="break-words font-semibold">{a.patientName ?? 'Paciente'}{a.serviceName ? <span className="a-muted font-normal"> · {a.serviceName}</span> : null}</p>
                          <p className="a-muted break-words text-sm">{safeWhen(apptStart(a))}{a.doctorName ? ` · ${a.doctorName}` : ''}{a.code ? ` · ${a.code}` : ''}</p>
                        </div>
                        <StatusBadge status={a.status} />
                      </li>
                    ))}
                  </ul>}
            </section>
            <section className="a-surface min-w-0 rounded-3xl p-4 sm:p-6 lg:col-span-2">
              <h2 className="font-serif text-xl">Citas de este mes por estado</h2>
              <p className="a-muted text-xs">Mes en curso en {tzLabel}; incluye citas futuras ya agendadas de este mes.</p>
              {byStatusTotal === 0
                ? <p className="a-muted mt-4 text-sm">Todavía no hay citas este mes.</p>
                : <ul className="mt-4 space-y-2.5">
                    {byStatus.map(([status, n]) => {
                      const share = pctOf(n, byStatusTotal);
                      return (
                        <li key={status} className="flex items-center justify-between gap-2 text-sm">
                          <StatusBadge status={status} />
                          <span className="shrink-0"><span className="font-bold">{count(n)}</span>{share !== null && <span className="a-muted"> · {share}%</span>}</span>
                        </li>
                      );
                    })}
                  </ul>}
              <p className="a-muted mt-4 text-xs">
                {asistencia === null
                  ? 'Asistencia: — todavía no hay citas completadas ni inasistencias este mes para calcularla.'
                  : `Asistencia: ${asistencia}% de las citas ya resueltas (completadas entre completadas + no asistió; las canceladas no cuentan como inasistencia).`}
              </p>
              <h3 className="mt-6 font-serif text-lg">Servicios más pedidos este mes</h3>
              <p className="a-muted text-xs">Hasta 5 · sin canceladas, incluye futuras de este mes.</p>
              {data.topServices.length === 0
                ? <p className="a-muted mt-2 text-sm">Sin servicios pedidos este mes todavía.</p>
                : <ul className="mt-2 space-y-1.5 text-sm">
                    {data.topServices.map((s, i) => (
                      <li key={`${s.name}-${i}`} className="flex items-start justify-between gap-2">
                        <span className="min-w-0 break-words">{s.name || 'Servicio sin nombre'}</span><b className="shrink-0">{count(s.count)}</b>
                      </li>
                    ))}
                  </ul>}
            </section>
          </div>

          <p className="a-muted mt-5 max-w-3xl text-xs leading-relaxed">
            Cómo se cuenta: hoy, la semana y el mes se cortan en el servidor en {tzLabel},
            no en la zona de este navegador. «Este mes» es el mes en curso completo
            (del día 1 al inicio del siguiente), por eso incluye citas futuras ya agendadas de
            este mes, pero no de meses anteriores ni siguientes.
            La ocupación no se muestra porque el servidor no envía la capacidad de horarios para
            calcularla sin inventar datos.
          </p>
        </>}
      </LoadState>
    </div>
  );
}
