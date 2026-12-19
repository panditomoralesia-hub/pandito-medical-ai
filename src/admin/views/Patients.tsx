import { useEffect, useRef, useState } from 'react';
import { Download, Loader2, Mail, Phone, RefreshCw, Search, Users, X } from 'lucide-react';
import { Alert, Button, EmptyState, FieldError, Input, Label, Modal, Select, Textarea } from '../../components';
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

// La búsqueda del servidor es por subcadena (LIKE). Normalizar aquí evita
// falsos «sin resultados» por dobles espacios, mayúsculas acentuadas o un
// teléfono escrito con separadores: las reservas guardan el teléfono solo
// con dígitos y sin lada de país. No se quitan acentos del nombre porque
// el servidor sí los distingue; la ayuda del estado vacío lo aclara.
const normalizeSearchDisplay = (value: string) => value.trim().replace(/\s+/g, ' ');
const searchTermFor = (value: string) => {
  const display = normalizeSearchDisplay(value);
  if (!display) return '';
  if (/^\+?[\d\s().-]+$/.test(display)) {
    let digits = display.replace(/\D/g, '');
    if (digits.length >= 3) {
      if (display.startsWith('+') && digits.startsWith('521') && digits.length > 3) digits = digits.slice(3);
      else if (display.startsWith('+') && digits.startsWith('52') && digits.length > 2) digits = digits.slice(2);
      else if (digits.length === 13 && digits.startsWith('521')) digits = digits.slice(3);
      else if (digits.length === 12 && digits.startsWith('52')) digits = digits.slice(2);
      return digits;
    }
  }
  return display.toLocaleLowerCase('es-MX');
};
type EditField = 'fullName' | 'phone' | 'email';

export default function Patients({ toast }: { toast: Toast }) {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(normalizeSearchDisplay(q)), 350);
    return () => clearTimeout(t);
  }, [q]);
  const searchTerm = searchTermFor(debounced);
  const searchPending = searchTermFor(q) !== searchTerm;
  const { data, error, loading, refreshing, reload } = useLoad(
    () => adminApi.patients<{ patients: Patient[] }>(searchTerm), [searchTerm]);
  // Consulta que produjo la lista visible. Mientras una búsqueda nueva
  // carga (o si falla), data sigue siendo la anterior: el conteo y el
  // estado vacío deben hablar de esta consulta, no de la tecleada.
  // data solo cambia con una respuesta exitosa y useLoad descarta las
  // respuestas viejas, así que al cambiar, debounced es su consulta.
  const [appliedSearch, setAppliedSearch] = useState('');
  useEffect(() => {
    if (data) setAppliedSearch(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [edit, setEdit] = useState({ fullName: '', phone: '', email: '', notes: '' });
  const [editErrors, setEditErrors] = useState<Partial<Record<EditField, string>>>({});
  const nameInputRef = useRef<HTMLInputElement>(null);
  const phoneInputRef = useRef<HTMLInputElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const chargeAmountRef = useRef<HTMLInputElement>(null);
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
  const [chargeError, setChargeError] = useState('');
  const [charging, setCharging] = useState(false);
  // Idempotencia del cobro: reintentar tras una respuesta perdida no
  // duplica el ingreso; clave nueva por ficha abierta y tras cada cobro.
  const chargeKeyRef = useRef('');

  function clearSearch() {
    setQ('');
    // Sin esperar el debounce: «limpiar» debe volver ya a la lista completa.
    setDebounced('');
    searchInputRef.current?.focus({ preventScroll: true });
  }

  async function open(p: Patient) {
    if (openingId) return;
    setOpeningId(p.id);
    try {
      const d = await adminApi.patient<Detail>(p.id);
      setDetail(d);
      // Cobro nuevo por paciente: no heredar monto/método/concepto editados
      // para la paciente anterior.
      setCharge({ amountPesos: '1200', method: 'cash', category: 'chequeo ginecológico completo' });
      setChargeError('');
      chargeKeyRef.current = crypto.randomUUID();
      setEditErrors({});
      setEdit({ fullName: nameOf(d.patient), phone: d.patient.phone ?? '', email: d.patient.email ?? '', notes: d.patient.notes ?? '' });
    } catch (e) { toast(errMsg(e), false); }
    finally { setOpeningId(null); }
  }
  async function save() {
    if (!detail || busy) return;
    // Errores junto a cada campo (no solo un toast pasajero) y foco al
    // primero inválido, en el orden visual del formulario.
    const errors: Partial<Record<EditField, string>> = {};
    if (!edit.fullName.trim()) errors.fullName = 'El nombre no puede quedar vacío.';
    const phoneTrim = edit.phone.trim();
    const phoneDigits = phoneTrim.replace(/\D/g, '');
    if (phoneTrim && (phoneTrim.length > 32 || !/^\+?[\d\s().-]+$/.test(phoneTrim)
      || phoneDigits.length < 10 || phoneDigits.length > 15)) {
      errors.phone = 'Ese teléfono no parece válido: 10 dígitos o formato internacional, o déjalo vacío.';
    }
    if (edit.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(edit.email.trim())) {
      errors.email = 'Ese correo no parece válido.';
    }
    setEditErrors(errors);
    const firstInvalid = errors.fullName ? nameInputRef.current
      : errors.phone ? phoneInputRef.current
      : errors.email ? emailInputRef.current : null;
    if (firstInvalid) { firstInvalid.focus(); return; }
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
      setChargeError('Monto no válido: escribe pesos mayor a cero, máximo $100,000 y hasta 2 decimales (ej. 1,200).');
      chargeAmountRef.current?.focus();
      return;
    }
    setChargeError('');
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
  const isSearching = refreshing || searchPending;
  // El conteo describe la lista visible (appliedSearch), no lo que se
  // está tecleando: así el anuncio en vivo no promete resultados que
  // todavía no llegaron. Con 300 filas el servidor pudo recortar.
  const resultStatus = patients.length >= 300
    ? appliedSearch
      ? `Primeras 300 coincidencias para “${appliedSearch}”. Afina la búsqueda para encontrar a las demás.`
      : 'Primeras 300 pacientes. Usa el buscador para encontrar a las demás.'
    : appliedSearch
      ? patients.length === 1
        ? `1 paciente para “${appliedSearch}”.`
        : `${patients.length} pacientes para “${appliedSearch}”.`
      : patients.length === 1
        ? '1 paciente en la lista.'
        : `${patients.length} pacientes en la lista.`;
  return (
    <div>
      <PageHeader title="Pacientes" desc="Solo datos de contacto y su historial de citas. Sin expedientes clínicos."
        actions={isAdmin ? <>
          <a href={adminApi.patientsExportCsvUrl} download
            aria-describedby="patients-export-hint"
            className="a-surface a-accent inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full px-6 text-[15px] font-medium motion-safe:transition hover:opacity-80 sm:w-auto">
            <Download className="size-4 shrink-0" aria-hidden /> Exportar CSV</a>
          <span id="patients-export-hint" className="a-muted w-full text-center text-xs leading-snug sm:basis-full sm:text-right">
            Contacto e historial de citas, hasta 5,000 pacientes. Solo administración.
          </span>
        </> : undefined} />
      {roleError && (
        <div className="mb-4"><Alert tone="error">No se pudo confirmar tu rol, así que la exportación CSV y el registro de cobros quedan ocultos por seguridad. Recarga la página; si sigue así, avisa a administración.</Alert></div>
      )}
      <form role="search" className="mb-3 w-full max-w-xl"
        onSubmit={(e) => { e.preventDefault(); setDebounced(normalizeSearchDisplay(q)); }}>
        <Label htmlFor="patients-search">Buscar pacientes</Label>
        <div className="relative">
          <Search className="a-muted pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2" aria-hidden />
          <Input ref={searchInputRef} id="patients-search"
            className={`${q ? 'pl-11 pr-14' : 'pl-11'} [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden`}
            type="search" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            enterKeyHint="search" aria-describedby="patients-search-hint" aria-controls="patients-results"
            placeholder="Nombre, teléfono o correo…" value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && q) { e.preventDefault(); clearSearch(); }
            }} />
          {q && (
            <button type="button" onClick={clearSearch} aria-label="Limpiar búsqueda"
              className="a-muted absolute right-1 top-1/2 grid size-11 -translate-y-1/2 cursor-pointer place-items-center rounded-full motion-safe:transition hover:bg-black/5 dark:hover:bg-white/10">
              <X className="size-5" aria-hidden />
            </button>
          )}
        </div>
        <p id="patients-search-hint" className="a-muted mt-1.5 text-sm">
          Puedes escribir solo una parte: el apellido, parte del correo o los últimos dígitos del teléfono.
        </p>
      </form>
      {data && (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <p className="a-muted min-w-0 break-words" role="status" aria-live="polite" aria-atomic="true">
            {resultStatus}
          </p>
          {isSearching && (
            <span className="a-muted inline-flex items-center gap-1.5" aria-hidden="true">
              <Loader2 className="size-4 motion-safe:animate-spin" /> Actualizando…
            </span>
          )}
          {(debounced || appliedSearch) && (
            <button type="button" onClick={clearSearch}
              className="a-accent inline-flex min-h-11 cursor-pointer items-center px-2 font-semibold underline decoration-2 underline-offset-4 hover:opacity-80">
              Ver todas
            </button>
          )}
        </div>
      )}
      {/* La región existe siempre (también cargando o con error) para que
          aria-controls del buscador nunca apunte a un id ausente.
          empty=false: el estado vacío propio trae acción (limpiar la
          búsqueda o actualizar); LoadState sigue cubriendo carga y error. */}
      <section id="patients-results" aria-labelledby="patients-results-title"
        aria-busy={isSearching || undefined}>
        <h2 id="patients-results-title" className="sr-only">
          {appliedSearch ? `Resultados para “${appliedSearch}”` : 'Lista de pacientes'}
        </h2>
        <LoadState loading={loading} error={error} hasData={!!data} onRetry={() => void reload()} empty={false}>
          {patients.length === 0 ? (
            appliedSearch ? (
              <EmptyState
                icon={<Search className="size-6" aria-hidden />}
                title="Sin resultados"
                description={`Nadie coincide con “${appliedSearch}”. Revisa la ortografía y los acentos, o prueba solo con el apellido, parte del correo o los últimos dígitos del teléfono.`}
                action={(
                  <Button type="button" variant="outline" onClick={clearSearch}>
                    <X className="size-4" aria-hidden /> Limpiar búsqueda
                  </Button>
                )} />
            ) : (
              <EmptyState
                icon={<Users className="size-6" aria-hidden />}
                title="Todavía no hay pacientes"
                description="Cuando una paciente reserve una cita o quede registrada su ficha de contacto, aparecerá aquí. Esta lista no contiene expedientes clínicos."
                action={(
                  <Button type="button" variant="outline" loading={refreshing}
                    onClick={() => void reload()}>
                    <RefreshCw className="size-4" aria-hidden /> Actualizar lista
                  </Button>
                )} />
            )
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {patients.map((p) => {
                const opening = openingId === p.id;
                const blocked = openingId !== null;
                const count = p.appointmentsCount ?? 0;
                return (
                  <li key={p.id} className="min-w-0">
                    {/* aria-disabled y no disabled: deshabilitar la tarjeta
                        enfocada tira el foco a <body> y el modal ya no puede
                        devolverlo a quien lo abrió. open() frena el click. */}
                    <button type="button" onClick={() => void open(p)}
                      aria-disabled={blocked || undefined} aria-busy={opening || undefined}
                      className={`a-surface h-full min-h-36 w-full min-w-0 rounded-3xl p-4 text-left motion-safe:transition sm:p-5 ${opening
                        ? 'cursor-wait opacity-70'
                        : blocked
                          ? 'cursor-not-allowed opacity-70'
                          : 'cursor-pointer hover:shadow-lg motion-safe:hover:-translate-y-0.5'}`}>
                      <span className="sr-only">Abrir ficha de </span>
                      <span className="block break-words font-serif text-xl leading-snug">{nameOf(p)}</span>
                      <span className="a-muted mt-2 flex min-w-0 items-start gap-1.5 text-sm">
                        <Phone className="mt-0.5 size-4 shrink-0" aria-hidden />
                        <span className="min-w-0 [overflow-wrap:anywhere]">{p.phone ?? 'Sin teléfono'}</span>
                      </span>
                      <span className="a-muted mt-1 flex min-w-0 items-start gap-1.5 text-sm">
                        <Mail className="mt-0.5 size-4 shrink-0" aria-hidden />
                        <span className="min-w-0 [overflow-wrap:anywhere]">{p.email ?? 'Sin correo'}</span>
                      </span>
                      <span className="mt-3 block text-sm">
                        <b>{count}</b> {count === 1 ? 'cita' : 'citas'}
                        {p.nextAppointmentAt
                          ? <span className="a-accent font-semibold"> · próxima {fmtWhen(p.nextAppointmentAt)}</span>
                          : p.lastAppointmentAt
                            ? <span className="a-muted"> · última {fmtWhen(p.lastAppointmentAt)}</span>
                            : null}
                        {opening && <span className="a-accent font-semibold"> · Abriendo ficha…</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </LoadState>
      </section>

      <Modal open={!!detail} onClose={() => { if (!busy && !charging) setDetail(null); }} title={detail ? nameOf(detail.patient) : ''} wide>
        {detail && <>
          <h3 className="font-serif text-lg">Datos de contacto</h3>
          <p className="a-muted mt-1 text-sm">Solo contacto y notas administrativas; no escribas datos clínicos.</p>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <div className="min-w-0 sm:col-span-2">
              <Label htmlFor="pt-name">Nombre completo</Label>
              <Input ref={nameInputRef} id="pt-name" autoComplete="name" maxLength={200} required
                aria-invalid={!!editErrors.fullName || undefined}
                aria-describedby={editErrors.fullName ? 'pt-name-error' : undefined}
                value={edit.fullName}
                onChange={(e) => {
                  setEdit({ ...edit, fullName: e.target.value });
                  if (editErrors.fullName) setEditErrors((prev) => ({ ...prev, fullName: undefined }));
                }} />
              {editErrors.fullName && <div id="pt-name-error"><FieldError>{editErrors.fullName}</FieldError></div>}
            </div>
            <div className="min-w-0">
              <Label htmlFor="pt-phone">Teléfono</Label>
              <Input ref={phoneInputRef} id="pt-phone" type="tel" inputMode="tel" autoComplete="tel"
                aria-invalid={!!editErrors.phone || undefined}
                aria-describedby={editErrors.phone ? 'pt-phone-hint pt-phone-error' : 'pt-phone-hint'}
                value={edit.phone}
                onChange={(e) => {
                  setEdit({ ...edit, phone: e.target.value });
                  if (editErrors.phone) setEditErrors((prev) => ({ ...prev, phone: undefined }));
                }} />
              <p id="pt-phone-hint" className="a-muted mt-1.5 text-sm">Opcional. 10 dígitos o formato internacional.</p>
              {editErrors.phone && <div id="pt-phone-error"><FieldError>{editErrors.phone}</FieldError></div>}
            </div>
            <div className="min-w-0">
              <Label htmlFor="pt-email">Correo</Label>
              <Input ref={emailInputRef} id="pt-email" type="email" inputMode="email" autoComplete="email"
                autoCapitalize="none" autoCorrect="off" spellCheck={false}
                aria-invalid={!!editErrors.email || undefined}
                aria-describedby={editErrors.email ? 'pt-email-hint pt-email-error' : 'pt-email-hint'}
                value={edit.email}
                onChange={(e) => {
                  setEdit({ ...edit, email: e.target.value });
                  if (editErrors.email) setEditErrors((prev) => ({ ...prev, email: undefined }));
                }} />
              <p id="pt-email-hint" className="a-muted mt-1.5 text-sm">Opcional.</p>
              {editErrors.email && <div id="pt-email-error"><FieldError>{editErrors.email}</FieldError></div>}
            </div>
            <div className="min-w-0 sm:col-span-2">
              <Label htmlFor="pt-notes">Notas administrativas (sin datos clínicos)</Label>
              <Textarea id="pt-notes" rows={4} maxLength={2000} aria-describedby="pt-notes-hint"
                value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
              <p id="pt-notes-hint" className="a-muted mt-1.5 text-sm">
                Preferencias de contacto o avisos administrativos. {edit.notes.length}/2,000 caracteres.
              </p>
            </div>
          </div>
          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            {detail.patient.phone
              ? <a href={`tel:${detail.patient.phone.replace(/[^\d+]/g, '')}`}
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-5 text-base font-bold text-white"
                  style={{ background: '#128c7e' }}>
                  <Phone className="size-5" aria-hidden /> Llamar
                </a>
              : <span />}
            <Button className="w-full sm:w-auto" loading={busy} onClick={() => void save()}>Guardar contacto</Button>
          </div>
          <h3 className="mt-7 font-serif text-lg">Historial de citas</h3>
          {detail.appointments.length === 0
            ? <p className="a-surface2 a-muted mt-2 rounded-2xl px-4 py-3 text-sm">Sin citas registradas todavía. Cuando reserve una, aparecerá aquí.</p>
            : <ul className="mt-2 divide-y">
                {detail.appointments.map((a) => (
                  <li key={a.id} className="flex flex-col items-start justify-between gap-1.5 py-3 text-sm sm:flex-row sm:items-center sm:gap-3">
                    <span className="min-w-0 break-words"><b>{a.serviceName ?? 'Cita'}</b> · {fmtWhen(apptStart(a))}{a.code ? ` · ${a.code}` : ''}</span>
                    <span className="shrink-0"><StatusBadge status={a.status} /></span>
                  </li>
                ))}
              </ul>}
          {detail.appointments.length >= 100 && (
            <p className="a-muted mt-2 text-sm">Se muestran las 100 citas más recientes de esta paciente.</p>
          )}
          {canCharge && <>
            <h3 className="mt-7 font-serif text-lg">Registrar cobro</h3>
            <p className="a-muted mt-1 text-sm">
              Ingreso pagado de esta paciente (chequeo completo: $1,200).
              {!isAdmin && ' Recepción registra el cobro aquí; el detalle de finanzas solo lo ve administración.'}
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="min-w-0">
                <Label htmlFor="pt-charge-amount">Monto (MXN)</Label>
                <Input ref={chargeAmountRef} id="pt-charge-amount" inputMode="decimal" autoComplete="off"
                  aria-invalid={!!chargeError || undefined}
                  aria-describedby={chargeError ? 'pt-charge-amount-hint pt-charge-amount-error' : 'pt-charge-amount-hint'}
                  value={charge.amountPesos}
                  onChange={(e) => {
                    setCharge({ ...charge, amountPesos: e.target.value });
                    if (chargeError) setChargeError('');
                  }} placeholder="1,200" />
                <p id="pt-charge-amount-hint" className="a-muted mt-1.5 text-sm">Mayor a cero, máximo $100,000 y hasta 2 decimales.</p>
                {chargeError && <div id="pt-charge-amount-error"><FieldError>{chargeError}</FieldError></div>}
              </div>
              <div className="min-w-0">
                <Label htmlFor="pt-charge-method">Método</Label>
                <Select id="pt-charge-method" value={charge.method}
                  onChange={(e) => setCharge({ ...charge, method: e.target.value })}>
                  <option value="cash">Efectivo</option>
                  <option value="transfer">Transferencia</option>
                  <option value="card">Tarjeta</option>
                  <option value="mercado_pago">Mercado Pago</option>
                  <option value="other">Otro</option>
                </Select>
              </div>
              <div className="min-w-0 sm:col-span-2 lg:col-span-1">
                <Label htmlFor="pt-charge-category">Concepto</Label>
                <Input id="pt-charge-category" autoComplete="off" value={charge.category} maxLength={120}
                  onChange={(e) => setCharge({ ...charge, category: e.target.value })} />
              </div>
            </div>
            <div className="mt-3 flex justify-end">
              <Button className="w-full sm:w-auto" loading={charging} onClick={() => void registerCharge()}>Registrar cobro</Button>
            </div>
          </>}
          {isAdmin && Array.isArray(detail.payments) && <>
            <h3 className="mt-7 font-serif text-lg">Pagos</h3>
            {detail.payments.length === 0
              ? <p className="a-surface2 a-muted mt-2 rounded-2xl px-4 py-3 text-sm">Sin pagos registrados para esta paciente todavía.</p>
              : <ul className="mt-2 space-y-2 text-sm">
                  {detail.payments.map((pay) => {
                    const expense = pay.direction === 'expense';
                    return (
                      <li key={pay.id} className="flex items-start justify-between gap-3">
                        <span className="min-w-0 break-words">{pay.category ?? (expense ? 'Gasto' : 'Consulta')}
                          <span className="a-muted"> · {METHOD_LABEL[pay.method ?? ''] ?? pay.method ?? '—'} · {STATUS_LABEL_P[pay.status ?? ''] ?? pay.status ?? '—'}</span></span>
                        <b className={`shrink-0 tabular-nums ${expense ? 'text-red-700 dark:text-red-300' : ''}`}>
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
