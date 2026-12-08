import { useEffect, useRef, useState } from 'react';
import { Download, Mail, Phone, Search } from 'lucide-react';
import { Alert, Button, Input, Label, Modal, Select, Textarea } from '../../components';
import { adminApi, authApi, errMsg, type Role } from '../../lib/api';
import { apptStart, fmtWhen, LoadState, PageHeader, pesos, StatusBadge, useLoad, type AdminAppointment, type Toast } from '../ui';
// Mismo parseo exacto a centavos y etiquetas que Finanzas: "1,20" no son $120.
import { METHOD_LABEL, parsePesosToCents, STATUS_LABEL_P } from './Finance';

interface Patient {
  id: string; fullName?: string; full_name?: string; phone?: string | null; email?: string | null;
  notes?: string | null; appointmentsCount?: number; nextAppointmentAt?: string | null; lastAppointmentAt?: string | null;
  [k: string]: unknown;
}
// payments solo trae filas para clinic_admin/superadmin (adminOnly en
// backend); recepción/doctora reciben [] y la UI además lo oculta por rol.
interface Detail { patient: Patient; appointments: AdminAppointment[]; payments?: { id: string; amountCents?: number; amount_cents?: number; method?: string; status?: string; direction?: string; category?: string | null; createdAt?: string }[] }
const nameOf = (p: Patient) => p.fullName ?? p.full_name ?? 'Paciente';

export default function Patients({ toast }: { toast: Toast }) {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 350); return () => clearTimeout(t); }, [q]);
  const { data, error, loading, refreshing, reload } = useLoad(
    () => adminApi.patients<{ patients: Patient[] }>(debounced), [debounced]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [edit, setEdit] = useState({ fullName: '', phone: '', email: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  // AdminApp no pasa el rol a esta vista: se lee de la sesión (authApi.me).
  // Fail-closed: mientras no se conoce o si falla, se trata como no-admin,
  // así nunca se muestran pagos ni la exportación (adminOnly en backend).
  const [role, setRole] = useState<Role | null>(null);
  const [roleError, setRoleError] = useState(false);
  useEffect(() => {
    let alive = true;
    authApi.me()
      .then((r) => { if (alive) setRole(r.user.role); })
      .catch(() => { if (alive) { setRole(null); setRoleError(true); } });
    return () => { alive = false; };
  }, []);
  const isAdmin = role === 'clinic_admin' || role === 'superadmin';
  // POST /payments lo pueden clinic_admin y recepción (ingreso pagado);
  // recepción no ve Finanzas, así que su cobro se registra desde la ficha.
  // La doctora no puede registrar pagos: ni se le ofrece.
  const canCharge = isAdmin || role === 'receptionist';
  const [charge, setCharge] = useState({ amountPesos: '1200', method: 'cash', category: 'chequeo ginecológico completo' });
  const [charging, setCharging] = useState(false);
  // Idempotencia del cobro: reintentar tras una respuesta perdida no
  // duplica el ingreso; clave nueva por ficha abierta y tras cada cobro.
  const chargeKeyRef = useRef('');

  async function open(p: Patient) {
    if (openingId) return;
    setOpeningId(p.id);
    try {
      const d = await adminApi.patient<Detail>(p.id);
      setDetail(d);
      // Cobro nuevo por paciente: no heredar monto/método/concepto editados
      // para la paciente anterior.
      setCharge({ amountPesos: '1200', method: 'cash', category: 'chequeo ginecológico completo' });
      chargeKeyRef.current = crypto.randomUUID();
      setEdit({ fullName: nameOf(d.patient), phone: d.patient.phone ?? '', email: d.patient.email ?? '', notes: d.patient.notes ?? '' });
    } catch (e) { toast(errMsg(e), false); }
    finally { setOpeningId(null); }
  }
  async function save() {
    if (!detail || busy) return;
    if (!edit.fullName.trim()) { toast('El nombre no puede quedar vacío.', false); return; }
    if (edit.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(edit.email.trim())) { toast('Ese correo no parece válido.', false); return; }
    const phoneTrim = edit.phone.trim();
    const phoneDigits = phoneTrim.replace(/\D/g, '');
    if (phoneTrim && (phoneTrim.length > 32 || !/^\+?[\d\s().-]+$/.test(phoneTrim)
      || phoneDigits.length < 10 || phoneDigits.length > 15)) {
      toast('Ese teléfono no parece válido: 10 dígitos o formato internacional, o déjalo vacío.', false); return;
    }
    setBusy(true);
    try {
      await adminApi.patchPatient(detail.patient.id, {
        fullName: edit.fullName.trim(), phone: edit.phone.trim(),
        email: edit.email.trim(), notes: edit.notes.trim(),
      });
      toast('Datos de contacto actualizados.');
      setDetail(null);
      await reload();
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(false); }
  }
  async function registerCharge() {
    if (!detail || !canCharge || charging) return;
    const amountCents = parsePesosToCents(charge.amountPesos);
    if (amountCents === null) {
      toast('Monto no válido: escribe pesos mayor a cero, máximo $100,000 y hasta 2 decimales (ej. 1,200).', false); return;
    }
    setCharging(true);
    try {
      await adminApi.createPayment({
        patientId: detail.patient.id, amountCents, method: charge.method,
        category: charge.category.trim() || 'consulta', direction: 'income', status: 'paid',
        idempotencyKey: chargeKeyRef.current || undefined,
      });
      chargeKeyRef.current = crypto.randomUUID();
      // Monto limpio tras registrar: un segundo toque no duplica el cobro.
      setCharge((c) => ({ ...c, amountPesos: '' }));
      let refreshed = true;
      if (isAdmin) {
        try { setDetail(await adminApi.patient<Detail>(detail.patient.id)); }
        catch { refreshed = false; }
      }
      toast((isAdmin
        ? `Cobro de ${pesos(amountCents)} registrado para ${nameOf(detail.patient)}.`
        : `Cobro de ${pesos(amountCents)} registrado. Finanzas solo la ve administración.`)
        + (refreshed ? '' : ' No se pudo refrescar la ficha; el cobro sí quedó registrado, no lo vuelvas a registrar.'));
    } catch (e) { toast(errMsg(e), false); }
    finally { setCharging(false); }
  }

  const patients = data?.patients ?? [];
  return (
    <div>
      <PageHeader title="Pacientes" desc="Solo datos de contacto y su historial de citas. Sin expedientes clínicos."
        actions={isAdmin ? <>
          <a href={adminApi.patientsExportCsvUrl} download
            title="Descarga CSV de contacto e historial de citas (hasta 5,000 pacientes). Solo administración."
            className="a-surface a-accent inline-flex h-11 items-center gap-2 rounded-full px-6 text-[15px] font-medium transition hover:opacity-80">
            <Download className="size-4" aria-hidden /> Exportar CSV</a>
          <span className="a-muted text-xs">hasta 5,000 pacientes</span>
        </> : undefined} />
      {roleError && (
        <div className="mb-4"><Alert tone="error">No se pudo confirmar tu rol, así que la exportación CSV y el registro de cobros quedan ocultos por seguridad. Recarga la página; si sigue así, avisa a administración.</Alert></div>
      )}
      <div className="relative mb-5 max-w-md">
        <Search className="a-muted pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2" />
        <Input className="pl-11" type="search" aria-label="Buscar pacientes por nombre, teléfono o correo" placeholder="Buscar por nombre, teléfono o correo…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {refreshing && <p className="a-muted mb-3 text-sm" role="status">Actualizando lista…</p>}
      {patients.length >= 300 && (
        <p className="a-muted mb-3 text-sm">Se muestran las primeras 300 pacientes; usa el buscador para encontrar a las demás.</p>
      )}
      <LoadState loading={loading} error={error} hasData={!!data} onRetry={() => void reload()}
        empty={patients.length === 0} emptyTitle={debounced ? 'Sin resultados' : 'Todavía no hay pacientes'}
        emptyDesc={debounced ? `Nadie coincide con “${debounced}”.` : 'Cuando alguien reserve una cita, aparecerá aquí.'}>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {patients.map((p) => (
            <button key={p.id} type="button" onClick={() => void open(p)} disabled={openingId === p.id}
              aria-label={`Ver ficha de ${nameOf(p)}`}
              className="a-surface min-w-0 cursor-pointer rounded-3xl p-5 text-left transition hover:-translate-y-0.5 hover:shadow-lg disabled:opacity-60">
              <p className="break-words font-serif text-xl">{nameOf(p)}</p>
              <p className="a-muted mt-1 flex items-center gap-1.5 break-all text-sm"><Phone className="size-4 shrink-0" aria-hidden />{p.phone ?? 'Sin teléfono'}</p>
              <p className="a-muted flex items-center gap-1.5 break-all text-sm"><Mail className="size-4 shrink-0" aria-hidden />{p.email ?? 'Sin correo'}</p>
              <p className="mt-3 text-sm"><b>{p.appointmentsCount ?? 0}</b> cita(s)
                {p.nextAppointmentAt ? <span className="a-accent font-semibold"> · próxima {fmtWhen(p.nextAppointmentAt)}</span>
                  : p.lastAppointmentAt ? <span className="a-muted"> · última {fmtWhen(p.lastAppointmentAt)}</span> : null}
              </p>
            </button>
          ))}
        </div>
      </LoadState>

      <Modal open={!!detail} onClose={() => { if (!busy && !charging) setDetail(null); }} title={detail ? nameOf(detail.patient) : ''} wide>
        {detail && <>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><Label htmlFor="pt-name">Nombre completo</Label>
              <Input id="pt-name" autoComplete="name" maxLength={200} value={edit.fullName} onChange={(e) => setEdit({ ...edit, fullName: e.target.value })} /></div>
            <div><Label htmlFor="pt-phone">Teléfono</Label>
              <Input id="pt-phone" type="tel" autoComplete="tel" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></div>
            <div><Label htmlFor="pt-email">Correo</Label>
              <Input id="pt-email" type="email" autoComplete="email" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></div>
            <div className="sm:col-span-2"><Label htmlFor="pt-notes">Notas administrativas (sin datos clínicos)</Label>
              <Textarea id="pt-notes" maxLength={2000} value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></div>
          </div>
          <div className="mt-4 flex justify-end">
            <Button loading={busy} onClick={() => void save()}>Guardar contacto</Button>
          </div>
          <h3 className="mt-6 font-serif text-lg">Historial de citas</h3>
          {detail.appointments.length === 0
            ? <p className="a-muted text-sm">Sin citas registradas.</p>
            : <ul className="mt-2 divide-y">
                {detail.appointments.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <span><b>{a.serviceName ?? 'Cita'}</b> · {fmtWhen(apptStart(a))}{a.code ? ` · ${a.code}` : ''}</span>
                    <StatusBadge status={a.status} />
                  </li>
                ))}
              </ul>}
          {detail.appointments.length >= 100 && (
            <p className="a-muted mt-2 text-sm">Se muestran las 100 citas más recientes de esta paciente.</p>
          )}
          {canCharge && <>
            <h3 className="mt-6 font-serif text-lg">Registrar cobro</h3>
            <p className="a-muted mt-1 text-sm">
              Ingreso pagado de esta paciente (chequeo completo: $1,200).
              {!isAdmin && ' Recepción registra el cobro aquí; el detalle de finanzas solo lo ve administración.'}
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <div><Label htmlFor="pt-charge-amount">Monto (MXN)</Label>
                <Input id="pt-charge-amount" inputMode="decimal" value={charge.amountPesos}
                  onChange={(e) => setCharge({ ...charge, amountPesos: e.target.value })} placeholder="1,200" /></div>
              <div><Label htmlFor="pt-charge-method">Método</Label>
                <Select id="pt-charge-method" value={charge.method}
                  onChange={(e) => setCharge({ ...charge, method: e.target.value })}>
                  <option value="cash">Efectivo</option>
                  <option value="transfer">Transferencia</option>
                  <option value="card">Tarjeta</option>
                  <option value="mercado_pago">Mercado Pago</option>
                  <option value="other">Otro</option>
                </Select></div>
              <div><Label htmlFor="pt-charge-category">Concepto</Label>
                <Input id="pt-charge-category" value={charge.category} maxLength={120}
                  onChange={(e) => setCharge({ ...charge, category: e.target.value })} /></div>
            </div>
            <div className="mt-3 flex justify-end">
              <Button loading={charging} onClick={() => void registerCharge()}>Registrar cobro</Button>
            </div>
          </>}
          {isAdmin && Array.isArray(detail.payments) && <>
            <h3 className="mt-6 font-serif text-lg">Pagos</h3>
            {detail.payments.length === 0
              ? <p className="a-muted mt-2 text-sm">Sin pagos registrados para esta paciente.</p>
              : <ul className="mt-2 space-y-1.5 text-sm">
                  {detail.payments.map((pay) => {
                    const expense = pay.direction === 'expense';
                    return (
                      <li key={pay.id} className="flex justify-between gap-2">
                        <span>{pay.category ?? (expense ? 'Gasto' : 'Consulta')}
                          <span className="a-muted"> · {METHOD_LABEL[pay.method ?? ''] ?? pay.method ?? '—'} · {STATUS_LABEL_P[pay.status ?? ''] ?? pay.status ?? '—'}</span></span>
                        <b className={expense ? 'text-red-700 dark:text-red-300' : undefined}>
                          {expense ? '−' : '+'}{pesos(pay.amountCents ?? pay.amount_cents)}
                        </b>
                      </li>
                    );
                  })}
                </ul>}
            {detail.payments.length >= 50 && (
              <p className="a-muted mt-2 text-sm">Se muestran los 50 pagos más recientes; el detalle completo está en Finanzas.</p>
            )}
          </>}
        </>}
      </Modal>
    </div>
  );
}
