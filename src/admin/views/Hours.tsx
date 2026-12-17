import { useEffect, useRef, useState } from 'react';
import { Ban, Plus, Save, Trash2 } from 'lucide-react';
import { Alert, Button, FieldError, Input, Label, Select } from '../../components';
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
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // lunes primero, como se pinta
const doctorName = (d: DoctorRow) => d.fullName ?? d.full_name ?? d.name ?? 'Doctora';
const toHHMM = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
// HH:MM estricto, igual que la API: cierre 24:00 (medianoche) sí vale,
// apertura 24:00 no. Devuelve minutos o null si no es una hora real.
const parseTime = (hhmm: string, allow24 = false): number | null => {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  const hh = Number(m[1]); const mm = Number(m[2]);
  if (mm > 59 || hh > 23) return allow24 && hh === 24 && mm === 0 ? 1440 : null;
  return hh * 60 + mm;
};
// Forma canónica para saber si de verdad hay cambios sin guardar
// (revertir una hora a su valor guardado deja de contar como cambio).
const canonical = (blocks: Block[]) => JSON.stringify(
  [...blocks].sort((a, b) => a.day - b.day || a.open.localeCompare(b.open) || a.close.localeCompare(b.close))
    .map((b) => [b.day, b.open, b.close]));
const focusById = (id: string) => { requestAnimationFrame(() => document.getElementById(id)?.focus()); };

/** Errores por índice de bloque + primer bloque inválido en orden visual. */
function validateBlocks(blocks: Block[]): { byIndex: Map<number, string>; firstIndex: number | null } {
  const byIndex = new Map<number, string>();
  const add = (i: number, msg: string) => { if (!byIndex.has(i)) byIndex.set(i, msg); };
  const valid: { i: number; day: number; openMin: number; closeMin: number }[] = [];
  blocks.forEach((b, i) => {
    if (!Number.isInteger(b.day) || b.day < 0 || b.day > 6) { add(i, 'Este bloque tiene un día no válido; quítalo antes de guardar.'); return; }
    const openMin = parseTime(b.open); const closeMin = parseTime(b.close, true);
    if (openMin === null || closeMin === null) { add(i, `Revisa las horas del ${DAYS[b.day]}: usa formato HH:MM.`); return; }
    if (openMin >= closeMin) { add(i, `El ${DAYS[b.day]} la apertura (${b.open}) debe ser antes del cierre (${b.close}).`); return; }
    valid.push({ i, day: b.day, openMin, closeMin });
  });
  const sorted = [...valid].sort((a, b) => a.day - b.day || a.openMin - b.openMin);
  // Contra el bloque que más se extiende del día, no solo el anterior:
  // 09–17, 10–11 y 12–13 debe marcar también el tercero.
  let active: (typeof sorted)[number] | null = null;
  for (const cur of sorted) {
    if (active && cur.day === active.day && cur.openMin < active.closeMin) {
      add(cur.i, `Este bloque se solapa con el de ${blocks[active.i].open}–${blocks[active.i].close} del ${DAYS[cur.day]}; déjalos sin empalmar.`);
    }
    if (!active || cur.day !== active.day || cur.closeMin > active.closeMin) active = cur;
  }
  let firstIndex: number | null = null; let best = Infinity;
  for (const i of byIndex.keys()) {
    const dayRank = DAY_ORDER.indexOf(blocks[i].day);
    const rank = (dayRank < 0 ? 99 : dayRank) * 10000 + (parseTime(blocks[i].open) ?? 9999);
    if (rank < best) { best = rank; firstIndex = i; }
  }
  return { byIndex, firstIndex };
}

type BlockErrors = Partial<Record<'doctor' | 'start' | 'end' | 'form', string>>;
/** Bloqueo existente de alcance igual o mayor que ya cubre todo el rango. */
function findCoveringBlock(blocked: Blocked[], scope: BlockScope, clinicId: string, doctorId: string, startMs: number, endMs: number): Blocked | undefined {
  return blocked.find((b) => {
    const did = b.doctorId ?? b.doctor_id ?? null;
    const cid = b.clinicId ?? b.clinic_id ?? null;
    const coversScope = (!did && !cid) // todo el consultorio cubre cualquier alcance
      || (scope === 'clinic' && !did && cid === clinicId)
      || (scope === 'doctor' && (did === doctorId || (!did && cid === clinicId)));
    if (!coversScope) return false;
    const s = Date.parse(b.startsAt ?? b.startAt ?? ''); const e = Date.parse(b.endsAt ?? b.endAt ?? '');
    return !Number.isNaN(s) && !Number.isNaN(e) && s <= startMs && e >= endMs;
  });
}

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
  // Errores de horario visibles solo tras intentar guardar (no regañar a
  // media captura); una vez mostrados se actualizan en vivo al corregir.
  const [showHourErrors, setShowHourErrors] = useState(false);
  const [blockErrors, setBlockErrors] = useState<BlockErrors>({});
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
  const savedRef = useRef(canonical([]));
  useEffect(() => {
    if (!data) return;
    const cid = clinicId || data.clinics[0]?.id || '';
    if (!clinicId && cid) setClinicId(cid);
    // Recargar (p. ej. tras crear un bloqueo) no debe borrar cambios de
    // horario sin guardar de la misma clínica.
    if (dirtyRef.current && syncedClinicRef.current === cid) return;
    syncedClinicRef.current = cid;
    const synced = data.hours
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
      .sort((a, b) => a.day - b.day || a.open.localeCompare(b.open));
    savedRef.current = canonical(synced);
    setBlocks(synced);
    setDirty(false); dirtyRef.current = false; setShowHourErrors(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, clinicId]);

  const mutate = (next: Block[]) => {
    setBlocks(next);
    const isDirty = canonical(next) !== savedRef.current;
    setDirty(isDirty); dirtyRef.current = isDirty;
  };

  // Aviso al cerrar/recargar con cambios sin guardar (horario editado o
  // bloqueo a medio capturar). La navegación interna del panel no se puede
  // interceptar desde esta vista; para eso está la barra fija de guardado.
  const blockDraft = canBlock && (blockForm.startLocal !== '' || blockForm.endLocal !== '' || blockForm.reason.trim() !== '');
  useEffect(() => {
    if (!dirty && !blockDraft) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, blockDraft]);

  function switchClinic(next: string) {
    if (next === clinicId) return;
    if (dirty && !confirm('Tienes cambios de horario sin guardar en esta clínica. Si cambias de clínica se pierden. ¿Cambiar de todos modos?')) return;
    // Descartados ya: que el botón Guardar no quede activo con los bloques
    // de la clínica anterior apuntando a la nueva mientras sincroniza.
    setDirty(false); dirtyRef.current = false; setShowHourErrors(false);
    setClinicId(next);
    // La doctora elegida para un bloqueo puede ser de la clínica anterior.
    setBlockForm((f) => ({ ...f, doctorId: '' }));
    setBlockErrors((e) => ({ ...e, doctor: undefined }));
  }

  function addBlock(day: number) {
    const dayBlocks = blocks.filter((b) => b.day === day).sort((a, b) => a.open.localeCompare(b.open));
    if (dayBlocks.length === 0) { mutate([...blocks, { day, open: '16:40', close: '20:40' }]); return; }
    // Turno partido: el bloque nuevo arranca donde cierra el último, para no
    // nacer solapado con el bloque existente. Si el día ya cierra a las
    // 23:00 o después no cabe otro bloque sin solapar: se avisa, no se crea.
    const closes = dayBlocks.map((b) => parseTime(b.close, true));
    if (closes.some((c) => c === null)) {
      toast(`Corrige primero las horas del ${DAYS[day]}: hay un cierre no válido.`, false);
      return;
    }
    const lastClose = Math.max(...(closes as number[]));
    if (lastClose >= 23 * 60) {
      toast(`El ${DAYS[day]} ya cierra a las ${toHHMM(lastClose)}; ajusta un bloque existente para hacer espacio.`, false);
      return;
    }
    mutate([...blocks, { day, open: toHHMM(lastClose), close: toHHMM(Math.min(lastClose + 60, 23 * 60 + 59)) }]);
  }

  const hourErrors = validateBlocks(blocks);

  async function save() {
    if (busy) return;
    if (!clinicId) { toast('Todavía no hay una clínica configurada.', false); return; }
    if (hourErrors.byIndex.size > 0) {
      // Error en línea bajo el bloque + foco al primero inválido, en vez
      // de un toast que se va y deja adivinando cuál bloque era.
      setShowHourErrors(true);
      if (hourErrors.firstIndex !== null) focusById(`hr-open-${hourErrors.firstIndex}`);
      return;
    }
    if (blocks.length === 0 && !confirm('Vas a guardar la semana sin ningún bloque: la clínica quedará cerrada todos los días y nadie podrá reservar. ¿Guardar así?')) return;
    setBusy(true);
    try {
      await adminApi.putBusinessHours({ clinicId, businessHours: blocks.map((b) => ({ clinicId, dayOfWeek: b.day, openTime: b.open, closeTime: b.close })) });
      toast('Horarios guardados. La disponibilidad pública ya los usa.');
      savedRef.current = canonical(blocks);
      dirtyRef.current = false; setDirty(false); setShowHourErrors(false);
      await reload();
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(false); }
  }

  // Cambiar un campo limpia su error (y el de formulario, que dependía
  // de los valores anteriores).
  const setBlockField = (patch: Partial<typeof blockForm>, clear: (keyof BlockErrors)[]) => {
    setBlockForm((f) => ({ ...f, ...patch }));
    setBlockErrors((e) => {
      const next = { ...e, form: undefined };
      for (const k of clear) next[k] = undefined;
      return next;
    });
  };

  async function addBlocked() {
    if (blockBusy) return;
    const errors: BlockErrors = {};
    const startMs = blockForm.startLocal ? Date.parse(fromLocalInput(blockForm.startLocal)) : NaN;
    const endMs = blockForm.endLocal ? Date.parse(fromLocalInput(blockForm.endLocal)) : NaN;
    if (!blockForm.startLocal) errors.start = 'Elige desde cuándo empieza el bloqueo.';
    else if (Number.isNaN(startMs)) errors.start = 'Esa fecha de inicio no es válida.';
    if (!blockForm.endLocal) errors.end = 'Elige hasta cuándo dura el bloqueo.';
    else if (Number.isNaN(endMs)) errors.end = 'Esa fecha de fin no es válida.';
    else if (!Number.isNaN(startMs) && endMs <= startMs) errors.end = 'El fin debe ser después del inicio.';
    else if (endMs <= Date.now()) errors.end = 'Ese rango ya pasó; un bloqueo en el pasado no cambia nada.';
    else if (!Number.isNaN(startMs) && (endMs - startMs) / 86400000 > 366) errors.end = 'El bloqueo no puede pasar de 366 días.';
    if (blockForm.scope === 'doctor') {
      const stillHere = (data?.doctors ?? []).some((d) => d.id === blockForm.doctorId
        && (d.isActive ?? 1) === 1 && ((d.clinicId ?? d.clinic_id ?? null) === null || (d.clinicId ?? d.clinic_id) === clinicId));
      if (!blockForm.doctorId) errors.doctor = 'Elige a qué doctora aplica el bloqueo.';
      else if (!stillHere) errors.doctor = 'Esa doctora ya no está en esta clínica; elige otra.';
    }
    if (blockForm.scope !== 'tenant' && !clinicId) errors.form = 'Todavía no hay una clínica configurada.';
    if (!errors.start && !errors.end && !errors.doctor && !errors.form) {
      const covering = findCoveringBlock(data?.blocked ?? [], blockForm.scope, clinicId, blockForm.doctorId, startMs, endMs);
      if (covering) {
        errors.form = `Ese rango ya está bloqueado (${scopeLabel(covering)}: ${fmtWhen(covering.startsAt ?? covering.startAt ?? '')} → ${fmtWhen(covering.endsAt ?? covering.endAt ?? '')}). No hace falta crear otro.`;
      }
    }
    setBlockErrors(errors);
    const firstField = errors.doctor ? 'hr-block-doctor' : errors.start ? 'hr-block-from' : errors.end ? 'hr-block-to' : null;
    if (firstField) { focusById(firstField); return; }
    if (errors.form) return;
    setBlockBusy(true);
    try {
      // Alcance según la API: sin clinicId = todo el consultorio; con
      // clinicId y sin doctorId = toda la clínica; con doctorId = solo ella.
      const r = await adminApi.createBlockedSlot<{ detail?: string }>({
        ...(blockForm.scope === 'tenant' ? {} : { clinicId }),
        ...(blockForm.scope === 'doctor' ? { doctorId: blockForm.doctorId } : {}),
        startAt: fromLocalInput(blockForm.startLocal), endAt: fromLocalInput(blockForm.endLocal),
        reason: blockForm.reason.trim(),
      });
      toast(r.detail ?? 'Bloqueo creado.');
      setBlockForm({ ...blockForm, startLocal: '', endLocal: '', reason: '' });
      setBlockErrors({});
      await reload();
    } catch (e) { toast(errMsg(e), false); }
    finally { setBlockBusy(false); }
  }
  async function removeBlocked(id: string) {
    if (removingId) return;
    if (!confirm('¿Quitar este bloqueo? El horario volverá a estar disponible.')) return;
    setRemovingId(id);
    try {
      await adminApi.deleteBlockedSlot(id); toast('Bloqueo eliminado.'); await reload();
      // El botón quitado se desmonta: sin esto el foco cae a <body> y quien
      // navega con teclado/lector pierde su lugar en la página.
      focusById('hr-block-submit');
    } catch (e) { toast(errMsg(e), false); }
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
  // Bloques con día fuera de 0–6 (solo vía datos corruptos): no se pintan
  // en ningún día, pero bloquearían el guardado; se ofrecen para quitar.
  const invalidDayBlocks = blocks.filter((b) => !Number.isInteger(b.day) || b.day < 0 || b.day > 6).length;

  return (
    <div>
      <PageHeader title="Horarios y bloqueos" desc="Consulta lunes a viernes, 16:40–20:40 (primera cita 16:40, última 20:00, chequeo de 40 min, 6 lugares). Turnos partidos incluidos; un día sin bloques queda cerrado."
        actions={<>
          {(data?.clinics.length ?? 0) > 1 && (<>
            <Label htmlFor="hr-clinic" className="sr-only">Clínica</Label>
            <Select id="hr-clinic" className="min-w-0 flex-1 sm:!w-auto sm:flex-none" value={clinicId} onChange={(e) => switchClinic(e.target.value)}>
              {data!.clinics.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}</option>)}
            </Select></>)}
          {canEditHours && <Button className="flex-1 sm:flex-none" loading={busy} disabled={!dirty} title={!dirty?'Haz un cambio en el horario para poder guardar':undefined}
            aria-describedby={dirty ? 'hr-dirty-status' : undefined}
            onClick={() => void save()}><Save className="size-4" aria-hidden /> Guardar horarios</Button>}
        </>} />
      <LoadState loading={loading} error={error} hasData={!!data} onRetry={() => void reload()}>
        {roleError && (
          <div className="mb-4"><Alert tone="error">No se pudo confirmar tu rol, así que esta vista queda en modo consulta (sin guardar horarios ni bloqueos). Recarga la página; si sigue así, avisa a administración.</Alert></div>
        )}
        <div className="grid gap-4 lg:grid-cols-5">
          <section className="a-surface rounded-3xl p-4 sm:p-6 lg:col-span-3" aria-labelledby="hr-hours-title">
            <h2 id="hr-hours-title" className="font-serif text-xl">Horario semanal{clinicName ? ` · ${clinicName}` : ''}</h2>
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
            {invalidDayBlocks > 0 && (
              <div className="mt-3"><Alert tone="error">
                Hay {invalidDayBlocks} bloque(s) guardados con un día no válido; no se muestran en la semana y el guardado los rechazaría.
                {canEditHours && <> <Button size="sm" variant="outline" className="ml-2"
                  onClick={() => mutate(blocks.filter((b) => Number.isInteger(b.day) && b.day >= 0 && b.day <= 6))}>
                  Quitarlos</Button></>}
              </Alert></div>
            )}
            <div className="mt-4 space-y-5">
              {DAY_ORDER.map((day) => {
                const dayBlocks = blocks.map((b, i) => ({ b, i })).filter(({ b }) => b.day === day);
                return (
                  <div key={day} role="group" aria-labelledby={`hr-day-${day}`} className="a-border border-b pb-4 last:border-0">
                    <div className="flex items-center justify-between gap-2">
                      <h3 id={`hr-day-${day}`} className="font-bold">{DAYS[day]}</h3>
                      {canEditHours && (
                        <Button id={`hr-add-${day}`} size="sm" variant="ghost" aria-label={`Agregar bloque el ${DAYS[day]}`} onClick={() => addBlock(day)}>
                          <Plus className="size-4" aria-hidden /> Agregar bloque
                        </Button>
                      )}
                    </div>
                    {dayBlocks.length === 0
                      ? <p className="a-muted mt-1 text-sm">Cerrado</p>
                      : dayBlocks.map(({ b, i }, n) => {
                          const error = showHourErrors ? hourErrors.byIndex.get(i) : undefined;
                          const errorId = error ? `hr-block-error-${i}` : undefined;
                          const label = `bloque ${n + 1} de ${dayBlocks.length} del ${DAYS[day]}`;
                          return (
                            <div key={i} className="mt-2">
                              <div className={`grid items-center gap-1.5 sm:gap-2 ${canEditHours ? 'grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto]' : 'grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]'}`}>
                                <Input id={`hr-open-${i}`} type="time" step={300} disabled={!canEditHours}
                                  className="min-w-0 !px-2 text-center sm:!px-4" value={b.open}
                                  aria-label={`Apertura, ${label}`} aria-invalid={error ? true : undefined} aria-describedby={errorId}
                                  onChange={(e) => mutate(blocks.map((x, j) => j === i ? { ...x, open: e.target.value } : x))} />
                                <span className="a-muted" aria-hidden>a</span>
                                <Input id={`hr-close-${i}`} type="time" step={300} disabled={!canEditHours}
                                  className="min-w-0 !px-2 text-center sm:!px-4" value={b.close}
                                  aria-label={`Cierre, ${label}`} aria-invalid={error ? true : undefined} aria-describedby={errorId}
                                  onChange={(e) => mutate(blocks.map((x, j) => j === i ? { ...x, close: e.target.value } : x))} />
                                {canEditHours && (
                                  <Button size="sm" variant="ghost" aria-label={`Quitar ${label} (${b.open || 'sin apertura'} a ${b.close || 'sin cierre'})`}
                                    onClick={() => { mutate(blocks.filter((_, j) => j !== i)); focusById(`hr-add-${day}`); }}>
                                    <Trash2 className="size-4" aria-hidden /></Button>
                                )}
                              </div>
                              {b.close === '24:00' && (
                                <p className="a-muted mt-1.5 text-sm">Cierre a medianoche (24:00); en algunos navegadores el campo se ve vacío, pero el valor se conserva al guardar.</p>
                              )}
                              {error && <p id={errorId} className="mt-1.5 text-sm text-red-700 dark:text-red-300">{error}</p>}
                            </div>
                          );
                        })}
                  </div>
                );
              })}
            </div>
            {canEditHours && dirty && (
              // Barra fija al pie de la sección: en móvil el botón del
              // encabezado queda fuera de pantalla tras editar el domingo.
              <div className="a-surface sticky bottom-3 z-10 mt-4 flex flex-wrap items-center gap-2 rounded-2xl p-3 shadow-lg">
                <p id="hr-dirty-status" role="status" className="min-w-0 flex-1 text-sm font-semibold">
                  Cambios sin guardar{clinicName ? ` en ${clinicName}` : ''}.
                  {showHourErrors && hourErrors.byIndex.size > 0 && ' Hay bloques por corregir.'}
                </p>
                <Button className="flex-1 sm:flex-none" loading={busy} onClick={() => void save()}>
                  <Save className="size-4" aria-hidden /> Guardar horarios</Button>
              </div>
            )}
          </section>

          <section className="a-surface rounded-3xl p-4 sm:p-6 lg:col-span-2" aria-labelledby="hr-blocks-title">
            <h2 id="hr-blocks-title" className="font-serif text-xl">Bloqueos especiales</h2>
            <p className="a-muted mt-1 text-sm">Vacaciones, días festivos o imprevistos. Nadie podrá reservar en el alcance que elijas.</p>
            {canBlock ? (
              <form className="mt-4 grid gap-3" noValidate onSubmit={(e) => { e.preventDefault(); void addBlocked(); }}>
                <div><Label htmlFor="hr-block-scope">Alcance del bloqueo</Label>
                  <Select id="hr-block-scope" className="min-w-0" value={blockForm.scope}
                    onChange={(e) => setBlockField({ scope: e.target.value as BlockScope }, ['doctor'])}>
                    <option value="clinic">Toda la clínica{clinicName ? ` ${clinicName}` : ''}</option>
                    <option value="doctor" disabled={clinicDoctors.length === 0}>Solo una doctora</option>
                    <option value="tenant">Todo el consultorio (todas las clínicas)</option>
                  </Select></div>
                {blockForm.scope === 'doctor' && clinicDoctors.length === 0 && (
                  <p className="a-muted text-sm">Esta clínica no tiene doctora registrada; elige alcance de clínica o de todo el consultorio.</p>
                )}
                {blockForm.scope === 'doctor' && clinicDoctors.length > 0 && (
                  <div><Label htmlFor="hr-block-doctor">Doctora</Label>
                    <Select id="hr-block-doctor" className="min-w-0" value={blockForm.doctorId}
                      aria-invalid={blockErrors.doctor ? true : undefined}
                      aria-describedby={blockErrors.doctor ? 'hr-block-doctor-error' : undefined}
                      onChange={(e) => setBlockField({ doctorId: e.target.value }, ['doctor'])}>
                      <option value="">Elige una doctora…</option>
                      {clinicDoctors.map((d) => <option key={d.id} value={d.id}>{doctorName(d)}</option>)}
                    </Select>
                    {blockErrors.doctor && <div id="hr-block-doctor-error"><FieldError>{blockErrors.doctor}</FieldError></div>}</div>
                )}
                <div><Label htmlFor="hr-block-from">Desde</Label>
                  <Input id="hr-block-from" type="datetime-local" className="min-w-0" value={blockForm.startLocal}
                    aria-invalid={blockErrors.start ? true : undefined}
                    aria-describedby={blockErrors.start ? 'hr-block-from-error' : undefined}
                    onChange={(e) => setBlockField({ startLocal: e.target.value }, ['start', 'end'])} />
                  {blockErrors.start && <div id="hr-block-from-error"><FieldError>{blockErrors.start}</FieldError></div>}</div>
                <div><Label htmlFor="hr-block-to">Hasta</Label>
                  <Input id="hr-block-to" type="datetime-local" className="min-w-0" value={blockForm.endLocal}
                    aria-invalid={blockErrors.end ? true : undefined}
                    aria-describedby={blockErrors.end ? 'hr-block-to-error' : undefined}
                    onChange={(e) => setBlockField({ endLocal: e.target.value }, ['end'])} />
                  {blockErrors.end && <div id="hr-block-to-error"><FieldError>{blockErrors.end}</FieldError></div>}</div>
                <div><Label htmlFor="hr-block-reason">Motivo</Label>
                  <Input id="hr-block-reason" className="min-w-0" maxLength={120} autoComplete="off" value={blockForm.reason}
                    onChange={(e) => setBlockField({ reason: e.target.value }, [])} placeholder="Ej. vacaciones" /></div>
                {blockErrors.form && <Alert tone="error">{blockErrors.form}</Alert>}
                <Button id="hr-block-submit" type="submit" loading={blockBusy}><Ban className="size-4" aria-hidden /> Bloquear rango</Button>
              </form>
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
                    <span className="min-w-0 break-words"><b>{b.reason || 'Bloqueo'}</b>{past && <span className="a-muted"> · ya pasó</span>}<br />
                      <span className="a-muted">{scopeLabel(b)}<br />
                        <time dateTime={start || undefined}>{fmtWhen(start)}</time> → <time dateTime={end || undefined}>{fmtWhen(end)}</time></span></span>
                    {canBlock && (
                      <Button size="sm" variant="ghost" className="shrink-0" aria-label={`Quitar bloqueo: ${b.reason || 'Bloqueo'}, ${scopeLabel(b)}, ${fmtWhen(start)} a ${fmtWhen(end)}`} loading={removingId === b.id} onClick={() => void removeBlocked(b.id)}>
                        <Trash2 className="size-4" aria-hidden /></Button>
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
