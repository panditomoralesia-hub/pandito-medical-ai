import { useEffect, useRef, useState } from 'react';
import { Ban, Plus, Save, Trash2 } from 'lucide-react';
import { Alert, Button, Input, Label, Select } from '../../components';
import { adminApi, apiGet, authApi, errMsg, type Role } from '../../lib/api';
import { fmtWhen, fromLocalInput, LoadState, PageHeader, toLocalInput, useLoad, type Toast } from '../ui';

interface HourRow {
  id?: string; clinicId?: string; clinic_id?: string; doctorId?: string | null; doctor_id?: string | null;
  dayOfWeek?: number; day_of_week?: number; openTime?: string; open_time?: string;
  closeTime?: string; close_time?: string; isActive?: number; is_active?: number;
}
interface Blocked {
  id: string; clinicId?: string | null; clinic_id?: string | null;
  doctorId?: string | null; doctor_id?: string | null;
  startsAt?: string; startAt?: string; endsAt?: string; endAt?: string; reason?: string | null;
}
interface DoctorRow { id: string; fullName?: string; full_name?: string; name?: string; clinicId?: string | null; clinic_id?: string | null; isActive?: number }
interface Block { day: number; open: string; close: string }
type BlockScope = 'clinic' | 'doctor' | 'tenant';
const DAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const doctorName = (d: DoctorRow) => d.fullName ?? d.full_name ?? d.name ?? 'Doctora';
const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const toHHMM = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

export default function Hours({ toast }: { toast: Toast }) {
  const { data, error, loading, reload } = useLoad(async () => {
    const [hours, blocked, meta] = await Promise.all([
      adminApi.businessHours<{ businessHours: HourRow[] }>(),
      adminApi.blockedSlots<{ blockedSlots: Blocked[] }>(),
      apiGet<{ clinics: { id: string; name: string }[]; doctors: DoctorRow[] }>('/api/admin/meta'),
    ]);
    return { hours: hours.businessHours, blocked: blocked.blockedSlots, clinics: meta.clinics, doctors: meta.doctors ?? [] };
  });
  const [clinicId, setClinicId] = useState('');
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [dirty, setDirty] = useState(false);
  // Estados separados: crear un bloqueo no debe poner "cargando" el botón
  // de guardar horarios (ni al revés).
  const [busy, setBusy] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [blockForm, setBlockForm] = useState<{ startLocal: string; endLocal: string; reason: string; scope: BlockScope; doctorId: string }>(
    { startLocal: '', endLocal: '', reason: '', scope: 'clinic', doctorId: '' });
  // Permisos reales de la API: guardar horario semanal = adminOnly
  // (clinic_admin/superadmin); crear/quitar bloqueos = clinic_admin, doctora
  // o superadmin. Recepción solo consulta. Fail-closed sin rol conocido.
  const [role, setRole] = useState<Role | null>(null);
  const [roleError, setRoleError] = useState(false);
  useEffect(() => {
    let alive = true;
    authApi.me()
      .then((r) => { if (alive) setRole(r.user.role); })
      .catch(() => { if (alive) { setRole(null); setRoleError(true); } });
    return () => { alive = false; };
  }, []);
  const canEditHours = role === 'clinic_admin' || role === 'superadmin';
  const canBlock = canEditHours || role === 'doctor';

  const dirtyRef = useRef(false);
  const syncedClinicRef = useRef('');
  useEffect(() => {
    if (!data) return;
    const cid = clinicId || data.clinics[0]?.id || '';
    if (!clinicId && cid) setClinicId(cid);
    // Recargar (p. ej. tras crear un bloqueo) no debe borrar cambios de
    // horario sin guardar de la misma clínica.
    if (dirtyRef.current && syncedClinicRef.current === cid) return;
    syncedClinicRef.current = cid;
    setBlocks(data.hours
      // Solo bloques de clínica (doctor_id NULL): los horarios propios de una
      // doctora sustituyen al de la clínica ese día y no se editan aquí;
      // mezclarlos duplicaría su turno partido como horario de clínica.
      .filter((h) => (h.clinicId ?? h.clinic_id ?? cid) === cid
        && (h.doctorId ?? h.doctor_id ?? null) === null
        && (h.isActive ?? h.is_active ?? 1) === 1)
      .map((h) => ({
        day: h.dayOfWeek ?? h.day_of_week ?? 1,
        open: (h.openTime ?? h.open_time ?? '09:00').slice(0, 5),
        close: (h.closeTime ?? h.close_time ?? '18:00').slice(0, 5),
      }))
      .sort((a, b) => a.day - b.day || a.open.localeCompare(b.open)));
    setDirty(false); dirtyRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, clinicId]);

  const mutate = (next: Block[]) => { setBlocks(next); setDirty(true); dirtyRef.current = true; };

  function switchClinic(next: string) {
    if (next === clinicId) return;
    if (dirty && !confirm('Tienes cambios de horario sin guardar en esta clínica. Si cambias de clínica se pierden. ¿Cambiar de todos modos?')) return;
    setClinicId(next);
    // La doctora elegida para un bloqueo puede ser de la clínica anterior.
    setBlockForm((f) => ({ ...f, doctorId: '' }));
  }

  function addBlock(day: number) {
    const dayBlocks = blocks.filter((b) => b.day === day).sort((a, b) => a.open.localeCompare(b.open));
    if (dayBlocks.length === 0) { mutate([...blocks, { day, open: '16:40', close: '20:40' }]); return; }
    // Turno partido: el bloque nuevo arranca donde cierra el último, para no
    // nacer solapado con el bloque existente. Si el día ya cierra a las
    // 23:00 o después no cabe otro bloque sin solapar: se avisa, no se crea.
    const lastClose = Math.max(...dayBlocks.map((b) => toMin(b.close)));
    if (lastClose >= 23 * 60) {
      toast(`El ${DAYS[day]} ya cierra a las ${toHHMM(lastClose)}; ajusta un bloque existente para hacer espacio.`, false);
      return;
    }
    mutate([...blocks, { day, open: toHHMM(lastClose), close: toHHMM(Math.min(lastClose + 60, 23 * 60 + 59)) }]);
  }

  async function save() {
    if (!clinicId) { toast('Todavía no hay una clínica configurada.', false); return; }
    for (const b of blocks) {
      if (!b.open || !b.close || b.open >= b.close) { toast(`Revisa el bloque de ${DAYS[b.day]}: apertura antes del cierre.`, false); return; }
    }
    const sorted = [...blocks].sort((a, b) => a.day - b.day || a.open.localeCompare(b.open));
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].day === sorted[i - 1].day && sorted[i].open < sorted[i - 1].close) {
        toast(`Los bloques del ${DAYS[sorted[i].day]} se solapan; ajústalos antes de guardar.`, false); return;
      }
    }
    if (blocks.length === 0 && !confirm('Vas a guardar la semana sin ningún bloque: la clínica quedará cerrada todos los días y nadie podrá reservar. ¿Guardar así?')) return;
    setBusy(true);
    try {
      await adminApi.putBusinessHours({ clinicId, businessHours: blocks.map((b) => ({ clinicId, dayOfWeek: b.day, openTime: b.open, closeTime: b.close })) });
      toast('Horarios guardados. La disponibilidad pública ya los usa.');
      dirtyRef.current = false; setDirty(false);
      await reload();
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(false); }
  }
  async function addBlocked() {
    if (!blockForm.startLocal || !blockForm.endLocal) { toast('Elige inicio y fin del bloqueo.', false); return; }
    if (blockForm.endLocal <= blockForm.startLocal) { toast('El fin del bloqueo debe ser después del inicio.', false); return; }
    if (Date.parse(fromLocalInput(blockForm.endLocal)) <= Date.now()) { toast('Ese rango ya pasó; un bloqueo en el pasado no cambia nada.', false); return; }
    if ((Date.parse(blockForm.endLocal) - Date.parse(blockForm.startLocal)) / 86400000 > 366) { toast('El bloqueo no puede pasar de 366 días.', false); return; }
    if (blockForm.scope === 'doctor' && !blockForm.doctorId) { toast('Elige a qué doctora aplica el bloqueo.', false); return; }
    if (blockForm.scope !== 'tenant' && !clinicId) { toast('Todavía no hay una clínica configurada.', false); return; }
    if (blockBusy) return;
    setBlockBusy(true);
    try {
      // Alcance según la API: sin clinicId = todo el consultorio; con
      // clinicId y sin doctorId = toda la clínica; con doctorId = solo ella.
      const r = await adminApi.createBlockedSlot<{ detail?: string }>({
        ...(blockForm.scope === 'tenant' ? {} : { clinicId }),
        ...(blockForm.scope === 'doctor' ? { doctorId: blockForm.doctorId } : {}),
        startAt: fromLocalInput(blockForm.startLocal), endAt: fromLocalInput(blockForm.endLocal), reason: blockForm.reason,
      });
      toast(r.detail ?? 'Bloqueo creado.');
      setBlockForm({ ...blockForm, startLocal: '', endLocal: '', reason: '' });
      await reload();
    } catch (e) { toast(errMsg(e), false); }
    finally { setBlockBusy(false); }
  }
  async function removeBlocked(id: string) {
    if (removingId) return;
    if (!confirm('¿Quitar este bloqueo? El horario volverá a estar disponible.')) return;
    setRemovingId(id);
    try { await adminApi.deleteBlockedSlot(id); toast('Bloqueo eliminado.'); await reload(); }
    catch (e) { toast(errMsg(e), false); }
    finally { setRemovingId(null); }
  }

  const clinicName = data?.clinics.find((cl) => cl.id === clinicId)?.name;
  const clinicDoctors = (data?.doctors ?? []).filter((d) => {
    const dc = d.clinicId ?? d.clinic_id ?? null;
    return (d.isActive ?? 1) === 1 && (dc === null || dc === clinicId);
  });
  const scopeLabel = (b: Blocked) => {
    const did = b.doctorId ?? b.doctor_id ?? null;
    const cid = b.clinicId ?? b.clinic_id ?? null;
    if (did) {
      const d = data?.doctors.find((x) => x.id === did);
      return `Solo ${d ? doctorName(d) : 'una doctora'}`;
    }
    if (cid) {
      const cl = data?.clinics.find((x) => x.id === cid);
      return cl ? `Toda la clínica ${cl.name}` : 'Toda una clínica del consultorio';
    }
    return 'Todo el consultorio';
  };
  const doctorHourBlocks = (data?.hours ?? []).filter((h) =>
    (h.clinicId ?? h.clinic_id ?? clinicId) === clinicId && (h.doctorId ?? h.doctor_id ?? null) !== null).length;
  const inactiveBlocks = (data?.hours ?? []).filter((h) =>
    (h.clinicId ?? h.clinic_id ?? clinicId) === clinicId
    && (h.doctorId ?? h.doctor_id ?? null) === null
    && (h.isActive ?? h.is_active ?? 1) !== 1).length;

  return (
    <div>
      <PageHeader title="Horarios y bloqueos" desc="Consulta lunes a viernes, 16:40–20:40 (primera cita 16:40, última 20:00, chequeo de 40 min, 6 lugares). Turnos partidos incluidos; un día sin bloques queda cerrado."
        actions={<>
          {(data?.clinics.length ?? 0) > 1 && (<>
            <Label htmlFor="hr-clinic" className="sr-only">Clínica</Label>
            <Select id="hr-clinic" className="!w-auto" value={clinicId} onChange={(e) => switchClinic(e.target.value)}>
              {data!.clinics.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}</option>)}
            </Select></>)}
          {canEditHours && <Button loading={busy} disabled={!dirty} onClick={() => void save()}><Save className="size-4" /> Guardar horarios</Button>}
        </>} />
      <LoadState loading={loading} error={error} hasData={!!data} onRetry={() => void reload()}>
        {roleError && (
          <div className="mb-4"><Alert tone="error">No se pudo confirmar tu rol, así que esta vista queda en modo consulta (sin guardar horarios ni bloqueos). Recarga la página; si sigue así, avisa a administración.</Alert></div>
        )}
        <div className="grid gap-4 lg:grid-cols-5">
          <section className="a-surface rounded-3xl p-6 lg:col-span-3">
            <h2 className="font-serif text-xl">Horario semanal{clinicName ? ` · ${clinicName}` : ''}</h2>
            {role !== null && !canEditHours && (
              <div className="mt-3"><Alert tone="info">
                {role === 'doctor'
                  ? 'Puedes ver el horario y crear bloqueos; el horario semanal solo lo cambia administración.'
                  : 'Estás en modo consulta: el horario semanal y los bloqueos los cambian administración o la doctora.'}
              </Alert></div>
            )}
            {(doctorHourBlocks > 0 || inactiveBlocks > 0) && (
              <p className="a-muted mt-3 text-sm">
                {doctorHourBlocks > 0 && <>Hay {doctorHourBlocks} bloque(s) propios de doctora en esta clínica: no se editan aquí y guardar no los toca. </>}
                {inactiveBlocks > 0 && <>Hay {inactiveBlocks} bloque(s) inactivos de clínica; al guardar se eliminan y queda solo el horario que ves.</>}
              </p>
            )}
            <div className="mt-4 space-y-5">
              {[1, 2, 3, 4, 5, 6, 0].map((day) => {
                const dayBlocks = blocks.map((b, i) => ({ b, i })).filter(({ b }) => b.day === day);
                return (
                  <div key={day} className="a-border border-b pb-4 last:border-0">
                    <div className="flex items-center justify-between">
                      <p className="font-bold">{DAYS[day]}</p>
                      {canEditHours && (
                        <Button size="sm" variant="ghost" onClick={() => addBlock(day)}>
                          <Plus className="size-4" /> Agregar bloque
                        </Button>
                      )}
                    </div>
                    {dayBlocks.length === 0
                      ? <p className="a-muted mt-1 text-sm">Cerrado</p>
                      : dayBlocks.map(({ b, i }) => (
                          <div key={i} className="mt-2 flex flex-wrap items-center gap-2">
                            <Input type="time" step={300} disabled={!canEditHours} className="!w-auto min-w-28 flex-1 sm:flex-none" value={b.open} aria-label={`Apertura ${DAYS[day]}`}
                              onChange={(e) => mutate(blocks.map((x, j) => j === i ? { ...x, open: e.target.value } : x))} />
                            <span className="a-muted">a</span>
                            <Input type="time" step={300} disabled={!canEditHours} className="!w-auto min-w-28 flex-1 sm:flex-none" value={b.close} aria-label={`Cierre ${DAYS[day]}`}
                              onChange={(e) => mutate(blocks.map((x, j) => j === i ? { ...x, close: e.target.value } : x))} />
                            {canEditHours && (
                              <Button size="sm" variant="ghost" aria-label={`Quitar bloque del ${DAYS[day]}`}
                                onClick={() => mutate(blocks.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
                            )}
                          </div>
                        ))}
                  </div>
                );
              })}
            </div>
            {canEditHours && dirty && <div className="mt-4"><Alert tone="info">Tienes cambios sin guardar.</Alert></div>}
          </section>

          <section className="a-surface rounded-3xl p-6 lg:col-span-2">
            <h2 className="font-serif text-xl">Bloqueos especiales</h2>
            <p className="a-muted mt-1 text-sm">Vacaciones, días festivos o imprevistos. Nadie podrá reservar en el alcance que elijas.</p>
            {canBlock ? (
              <div className="mt-4 grid gap-3">
                <div><Label htmlFor="hr-block-scope">Alcance del bloqueo</Label>
                  <Select id="hr-block-scope" value={blockForm.scope}
                    onChange={(e) => setBlockForm({ ...blockForm, scope: e.target.value as BlockScope })}>
                    <option value="clinic">Toda la clínica{clinicName ? ` ${clinicName}` : ''}</option>
                    <option value="doctor" disabled={clinicDoctors.length === 0}>Solo una doctora</option>
                    <option value="tenant">Todo el consultorio (todas las clínicas)</option>
                  </Select></div>
                {blockForm.scope === 'doctor' && clinicDoctors.length === 0 && (
                  <p className="a-muted text-sm">Esta clínica no tiene doctora registrada; elige alcance de clínica o de todo el consultorio.</p>
                )}
                {blockForm.scope === 'doctor' && clinicDoctors.length > 0 && (
                  <div><Label htmlFor="hr-block-doctor">Doctora</Label>
                    <Select id="hr-block-doctor" value={blockForm.doctorId}
                      onChange={(e) => setBlockForm({ ...blockForm, doctorId: e.target.value })}>
                      <option value="">Elige una doctora…</option>
                      {clinicDoctors.map((d) => <option key={d.id} value={d.id}>{doctorName(d)}</option>)}
                    </Select></div>
                )}
                <div><Label htmlFor="hr-block-from">Desde</Label><Input id="hr-block-from" type="datetime-local" value={blockForm.startLocal} onChange={(e) => setBlockForm({ ...blockForm, startLocal: e.target.value })} /></div>
                <div><Label htmlFor="hr-block-to">Hasta</Label><Input id="hr-block-to" type="datetime-local" value={blockForm.endLocal} onChange={(e) => setBlockForm({ ...blockForm, endLocal: e.target.value })} /></div>
                <div><Label htmlFor="hr-block-reason">Motivo</Label><Input id="hr-block-reason" maxLength={120} value={blockForm.reason} onChange={(e) => setBlockForm({ ...blockForm, reason: e.target.value })} placeholder="Ej. vacaciones" /></div>
                <Button loading={blockBusy} onClick={() => void addBlocked()}><Ban className="size-4" /> Bloquear rango</Button>
              </div>
            ) : role !== null ? (
              <p className="a-muted mt-3 text-sm">Solo administración o la doctora pueden crear o quitar bloqueos.</p>
            ) : null}
            {(data?.blocked.length ?? 0) >= 200 && (
              <p className="mt-4 rounded-2xl border px-3 py-2 text-xs font-semibold text-amber-800 dark:text-amber-100" style={{ borderColor: 'var(--a-border)' }}>
                Se muestran 200 bloqueos, el máximo de la API (los de inicio más lejano primero):
                puede haber bloqueos anteriores no incluidos en esta lista.
              </p>
            )}
            <ul className="mt-6 space-y-3">
              {(data?.blocked ?? []).map((b) => {
                const start = b.startsAt ?? b.startAt ?? '';
                const end = b.endsAt ?? b.endAt ?? '';
                const past = end !== '' && Date.parse(end) <= Date.now();
                return (
                  <li key={b.id} className="a-surface2 flex items-center justify-between gap-2 rounded-2xl p-3.5 text-sm">
                    <span><b>{b.reason || 'Bloqueo'}</b>{past && <span className="a-muted"> · ya pasó</span>}<br />
                      <span className="a-muted">{scopeLabel(b)}<br />{fmtWhen(start)} → {fmtWhen(end)}</span></span>
                    {canBlock && (
                      <Button size="sm" variant="ghost" aria-label={`Quitar bloqueo: ${b.reason || 'Bloqueo'}, ${fmtWhen(start)} a ${fmtWhen(end)}`} loading={removingId === b.id} onClick={() => void removeBlocked(b.id)}>
                        <Trash2 className="size-4" /></Button>
                    )}
                  </li>
                );
              })}
              {(data?.blocked.length ?? 0) === 0 && <li className="a-muted text-sm">Sin bloqueos registrados.</li>}
            </ul>
            <p className="a-muted mt-4 text-xs">Hora local de referencia: {toLocalInput(new Date().toISOString()).replace('T', ' ')} (México).</p>
          </section>
        </div>
      </LoadState>
    </div>
  );
}
