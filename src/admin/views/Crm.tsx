import { useMemo, useState } from 'react';
import { CalendarClock, Loader2, RefreshCw, Search, Tag, TrendingUp, X } from 'lucide-react';
import { Alert, Badge, Button, EmptyState, Input, Label, Modal, Select, Textarea } from '../../components';
import { adminApi, errMsg } from '../../lib/api';
import { LoadState, PageHeader, pesos, useLoad, type Toast } from '../ui';

const STAGES = [
  ['nuevo', 'Nuevo contacto'], ['interesado', 'Interesado'], ['agendando', 'Agendamiento en proceso'],
  ['agendada', 'Cita agendada'], ['confirmada', 'Cita confirmada'], ['atendida', 'Paciente atendido'],
  ['cancelada', 'Cita cancelada'], ['no_asistio', 'No asistió'],
] as const;
type Stage = (typeof STAGES)[number][0];

interface CrmCase {
  conversationId: string; patientId: string | null; name: string | null;
  phone: string | null; email: string | null; channel: string; stage: Stage;
  stageOverride: string | null; tags: string[]; assignedUserId: string | null;
  followUpAt: string | null; notes: string | null; inboundCount: number;
  unreadCount: number; aiPaused: boolean; lastMessage: string | null;
  lastMessageAt: string | null; createdAt: string; nextAppointmentAt: string | null;
  lastAppointmentAt: string | null; appointmentsCount: number; waitlistWaiting: boolean;
}
interface CrmData {
  cases: CrmCase[]; editable: boolean;
  metrics: { total: number; byStage: Record<string, number>; booked: number;
    conversionPct: number | null; followUpsDue: number };
}
interface Metrics {
  days: number; conversations: number; inboundMessages: number; aiReplies: number;
  appointmentsCreated: number; appointmentsFromMessenger: number;
  conversionPct: number | null; byStatus: Record<string, number>;
  bySource: Record<string, number>;
  topServices: { name: string; count: number }[];
  demandByHour: { hour: number; count: number }[];
  revenueRegisteredCents: number | null;
}
interface BackupStatus {
  configured: boolean; missing: string[]; bucketBound: boolean;
  objectCount: number | null; cronEnabled: boolean;
  latest: { key: string; uploaded: string; size: number } | null;
}

const fmtDate = (iso: string | null) => iso
  ? new Date(iso).toLocaleString('es-MX', { timeZone: 'America/Mexico_City',
      day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  : '—';

export default function Crm({ toast }: { toast: Toast }) {
  const [days, setDays] = useState(30);
  const crm = useLoad(() => adminApi.crm<CrmData>(), []);
  const metrics = useLoad(() => adminApi.metrics<Metrics>(days), [days]);
  const backups = useLoad(
    () => adminApi.backupsStatus<BackupStatus>().catch(() => null), []);
  const [q, setQ] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [onlyDue, setOnlyDue] = useState(false);
  const [selected, setSelected] = useState<CrmCase | null>(null);
  const [form, setForm] = useState({ stageOverride: '', tags: '', followUpAt: '', notes: '' });
  const [busy, setBusy] = useState(false);

  const cases = crm.data?.cases ?? [];
  const allTags = useMemo(
    () => [...new Set(cases.flatMap((c) => c.tags))].sort(), [cases]);
  const visible = cases.filter((c) => {
    if (stageFilter && c.stage !== stageFilter) return false;
    if (tagFilter && !c.tags.includes(tagFilter)) return false;
    if (onlyDue && !(c.followUpAt && c.followUpAt <= new Date().toISOString())) return false;
    const term = q.trim().toLowerCase();
    if (term && !`${c.name ?? ''} ${c.phone ?? ''} ${c.email ?? ''} ${c.tags.join(' ')}`
      .toLowerCase().includes(term)) return false;
    return true;
  });

  function open(c: CrmCase) {
    setSelected(c);
    setForm({
      stageOverride: c.stageOverride ?? '',
      tags: c.tags.join(', '),
      followUpAt: c.followUpAt ? c.followUpAt.slice(0, 16) : '',
      notes: c.notes ?? '',
    });
  }
  async function save() {
    if (!selected || busy) return;
    setBusy(true);
    try {
      await adminApi.patchCrm(selected.conversationId, {
        stageOverride: form.stageOverride || null,
        tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
        followUpAt: form.followUpAt ? new Date(form.followUpAt).toISOString() : null,
        notes: form.notes,
        assignedUserId: selected.assignedUserId,
      });
      toast('Caso CRM guardado', true);
      setSelected(null);
      await crm.reload();
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(false); }
  }

  const m = metrics.data;
  const bk = backups.data;
  return (
    <div>
      <PageHeader title="CRM" desc="Embudo de pacientes: de primer mensaje a cita atendida."
        actions={(
          <Button variant="outline" onClick={() => { void crm.reload(); void metrics.reload(); }}>
            <RefreshCw size={16} /> Actualizar
          </Button>
        )} />

      <section aria-label="Métricas" className="mb-6 rounded-2xl border border-[var(--a-border)] p-4">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h2 className="flex items-center gap-2 font-semibold"><TrendingUp size={18} /> Métricas reales</h2>
          <Select aria-label="Periodo" value={String(days)}
            onChange={(e) => setDays(Number(e.target.value))} className="w-36">
            <option value="7">7 días</option>
            <option value="30">30 días</option>
            <option value="90">90 días</option>
          </Select>
          {metrics.refreshing && <Loader2 size={16} className="animate-spin" />}
        </div>
        {m ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Conversaciones nuevas', m.conversations],
              ['Mensajes entrantes', m.inboundMessages],
              ['Respuestas de Inés', m.aiReplies],
              ['Citas creadas', m.appointmentsCreated],
              ['Citas por Messenger', m.appointmentsFromMessenger],
              ['Conversión conversación→cita', m.conversionPct == null ? '—' : `${m.conversionPct}%`],
              ['Canceladas (periodo)', m.byStatus.cancelled ?? 0],
              ['No asistió (periodo)', m.byStatus.no_show ?? 0],
              ...(m.revenueRegisteredCents != null
                ? [['Ingreso registrado', pesos(m.revenueRegisteredCents)]] as [string, string][]
                : []),
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl bg-[var(--a-surface)] p-3">
                <div className="text-2xl font-semibold">{value}</div>
                <div className="text-xs opacity-70">{label}</div>
              </div>
            ))}
            <div className="col-span-2 rounded-xl bg-[var(--a-surface)] p-3 sm:col-span-4">
              <div className="mb-1 text-xs opacity-70">Demanda por hora · servicios top</div>
              <div className="text-sm">
                {m.demandByHour.length
                  ? m.demandByHour.map((h) => `${h.hour}:00 (${h.count})`).join(' · ')
                  : 'Sin citas en el periodo'}
                {m.topServices.length > 0 && (
                  <> — {m.topServices.map((s) => `${s.name} (${s.count})`).join(' · ')}</>
                )}
              </div>
            </div>
          </div>
        ) : <p className="text-sm opacity-70">{metrics.error ?? 'Cargando métricas…'}</p>}
        {bk && (
          <p className="mt-3 text-sm">
            <strong>Respaldos:</strong>{' '}
            {bk.latest
              ? `último ${fmtDate(bk.latest.uploaded)} · ${bk.objectCount ?? 0} copias cifradas`
              : bk.configured
                ? 'configurado, aún sin primera copia'
                : `sin activar (${bk.missing.join(', ') || 'falta configuración'})`}
            {bk.configured && (
              <Button variant="outline" className="ml-3" disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const r = await adminApi.runBackup<{ status: string }>();
                    toast(r.status === 'stored' ? 'Respaldo cifrado guardado' : `Respaldo: ${r.status}`, r.status === 'stored');
                    await backups.reload();
                  } catch (e) { toast(errMsg(e), false); }
                  finally { setBusy(false); }
                }}>Respaldar ahora</Button>
            )}
          </p>
        )}
      </section>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 opacity-60" />
          <Input aria-label="Buscar en CRM" placeholder="Buscar nombre, teléfono, correo, etiqueta…"
            value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
        </div>
        <Select aria-label="Filtrar por etapa" value={stageFilter}
          onChange={(e) => setStageFilter(e.target.value)} className="w-52">
          <option value="">Todas las etapas</option>
          {STAGES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </Select>
        <Select aria-label="Filtrar por etiqueta" value={tagFilter}
          onChange={(e) => setTagFilter(e.target.value)} className="w-44">
          <option value="">Todas las etiquetas</option>
          {allTags.map((t) => <option key={t} value={t}>{t}</option>)}
        </Select>
        <Button variant={onlyDue ? 'primary' : 'ghost'} onClick={() => setOnlyDue(!onlyDue)}>
          <CalendarClock size={16} /> Seguimientos vencidos
          {crm.data ? ` (${crm.data.metrics.followUpsDue})` : ''}
        </Button>
      </div>
      {crm.data && (
        <p className="mb-3 text-sm opacity-80">
          {crm.data.metrics.total} casos · {crm.data.metrics.booked} llegaron a cita
          {crm.data.metrics.conversionPct != null && ` · conversión ${crm.data.metrics.conversionPct}%`}
          {!crm.data.editable && ' · solo lectura (migración CRM pendiente)'}
        </p>
      )}

      <LoadState loading={crm.loading} error={crm.error} onRetry={() => void crm.reload()}
        empty={Boolean(crm.data) && visible.length === 0}
        emptyTitle="Sin casos en el embudo"
        emptyDesc="Cuando una paciente escriba por Messenger aparecerá aquí.">
        <div className="flex gap-3 overflow-x-auto pb-4">
          {STAGES.map(([id, label]) => {
            const col = visible.filter((c) => c.stage === id);
            return (
              <section key={id} aria-label={label}
                className="w-64 shrink-0 rounded-2xl border border-[var(--a-border)] p-2">
                <h3 className="px-1 py-2 text-sm font-semibold">
                  {label} <Badge>{col.length}</Badge>
                </h3>
                <div className="space-y-2">
                  {col.map((c) => (
                    <button key={c.conversationId} type="button" onClick={() => open(c)}
                      className="w-full rounded-xl bg-[var(--a-surface)] p-3 text-left shadow-sm">
                      <div className="font-medium">{c.name ?? 'Sin nombre aún'}</div>
                      <div className="mt-1 line-clamp-2 text-xs opacity-70">
                        {c.lastMessage ?? 'Sin mensajes'}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1 text-[11px]">
                        {c.nextAppointmentAt && <Badge>Cita {fmtDate(c.nextAppointmentAt)}</Badge>}
                        {c.waitlistWaiting && <Badge>Lista de espera</Badge>}
                        {c.aiPaused && <Badge>Con persona</Badge>}
                        {c.unreadCount > 0 && <Badge>{c.unreadCount} sin leer</Badge>}
                        {c.tags.map((t) => (
                          <Badge key={t}><Tag size={10} /> {t}</Badge>
                        ))}
                      </div>
                      {c.followUpAt && (
                        <div className="mt-1 text-[11px] opacity-70">
                          Seguimiento: {fmtDate(c.followUpAt)}
                        </div>
                      )}
                    </button>
                  ))}
                  {col.length === 0 && <p className="px-1 py-3 text-xs opacity-60">Nadie aquí.</p>}
                </div>
              </section>
            );
          })}
        </div>
      </LoadState>

      {selected && (
        <Modal open onClose={() => setSelected(null)} title={selected.name ?? 'Caso CRM'}>
          <div className="space-y-3">
            <p className="text-sm opacity-80">
              {selected.phone ?? 'Sin teléfono'} · {selected.email ?? 'Sin correo'} ·
              {' '}{selected.inboundCount} mensajes · {selected.appointmentsCount} citas
              {selected.nextAppointmentAt && ` · próxima ${fmtDate(selected.nextAppointmentAt)}`}
            </p>
            {!crm.data?.editable && (
              <Alert>Embudo de solo lectura: falta aplicar la migración CRM.</Alert>
            )}
            <div>
              <Label htmlFor="crm-stage">Etapa (automática si no fuerzas)</Label>
              <Select id="crm-stage" value={form.stageOverride}
                onChange={(e) => setForm({ ...form, stageOverride: e.target.value })}>
                <option value="">Automática</option>
                {STAGES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </Select>
            </div>
            <div>
              <Label htmlFor="crm-tags">Etiquetas (separadas por coma)</Label>
              <Input id="crm-tags" value={form.tags} placeholder="chequeo, recurrente…"
                onChange={(e) => setForm({ ...form, tags: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="crm-follow">Seguimiento</Label>
              <Input id="crm-follow" type="datetime-local" value={form.followUpAt}
                onChange={(e) => setForm({ ...form, followUpAt: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="crm-notes">Notas administrativas (no clínicas)</Label>
              <Textarea id="crm-notes" value={form.notes} rows={3}
                onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setSelected(null)}>
                <X size={16} /> Cerrar
              </Button>
              <Button onClick={() => void save()} disabled={busy || !crm.data?.editable}>
                {busy && <Loader2 size={16} className="animate-spin" />} Guardar
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {visible.length === 0 && crm.data && cases.length > 0 && (
        <EmptyState title="Nada con esos filtros" description="Quita filtros para ver todo el embudo." />
      )}
    </div>
  );
}
