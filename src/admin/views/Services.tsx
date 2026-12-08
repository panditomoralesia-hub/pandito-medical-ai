import { useEffect, useRef, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Alert, Badge, Button, FieldError, Input, Label, Modal, Select, Textarea } from '../../components';
import { adminApi, authApi, errMsg, type Role } from '../../lib/api';
import { LoadState, PageHeader, pesos, useLoad, type Toast } from '../ui';

interface Service {
  id: string; name: string; description?: string | null; category?: string | null;
  durationMinutes?: number; duration_minutes?: number; priceCents?: number; price_cents?: number;
  isActive?: number; active?: number; sortOrder?: number;
}
const dur = (s: Service) => s.durationMinutes ?? s.duration_minutes ?? 40;
const price = (s: Service) => s.priceCents ?? s.price_cents ?? 0;
const isOn = (s: Service) => (s.isActive ?? s.active ?? 1) === 1;
const DURATIONS = [15, 20, 30, 40, 45, 50, 60, 80, 90, 120];
/** Chequeo ginecológico completo confirmado: 40 min, $1,200 permanentes. */
const CHEQUEO_MINUTES = 40;
const CHEQUEO_CENTS = 120_000;
const isChequeo = (name: string) => /chequeo/i.test(name);
/**
 * Pesos escritos ("1200", "1,200", "$1,200.50") a centavos enteros exactos,
 * sin flotantes: null si no es monto válido, trae >2 decimales o rebasa el
 * tope del servidor ($100,000 = 10,000,000 de centavos en POST/PATCH).
 * Vacío = precio por confirmar (0), lo maneja quien llama.
 */
function parsePricePesos(input: string): number | null {
  // Coma solo como miles bien agrupado ("1,200"): "1,20" se rechaza.
  const raw = input.trim().replace(/^\$/, '').replace(/\s/g, '');
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(raw)) return null;
  const clean = raw.replace(/,/g, '');
  const [pesosPart, dec = ''] = clean.split('.');
  const cents = Number(pesosPart) * 100 + Number(dec.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > 10_000_000) return null;
  return cents;
}
/** Centavos -> pesos escritos con aritmética entera (120050 -> "1200.50"). */
function centsToPesosText(cents: number): string {
  const whole = Math.floor(cents / 100);
  const rest = cents % 100;
  return rest === 0 ? String(whole) : `${whole}.${String(rest).padStart(2, '0')}`;
}

interface ServiceForm {
  name: string; description: string; category: string;
  durationMinutes: number; pricePesos: string; active: boolean;
}
const emptyForm = (): ServiceForm => ({ name: '', description: '', category: '', durationMinutes: 40, pricePesos: '', active: true });
/**
 * Huella para detectar cambios sin guardar comparando lo que realmente se
 * guardaría: textos recortados y precio en centavos (reescribir "1200"
 * como "1,200" no es un cambio; un precio inválido sí cuenta como cambio
 * para no perderlo al cerrar sin aviso).
 */
function formKey(f: ServiceForm): string {
  const cents = f.pricePesos.trim() === '' ? 0 : parsePricePesos(f.pricePesos);
  return JSON.stringify({
    name: f.name.trim(), description: f.description.trim(), category: f.category.trim(),
    durationMinutes: f.durationMinutes,
    price: cents === null ? `invalid:${f.pricePesos.trim()}` : cents,
    active: f.active,
  });
}

export default function Services({ toast }: { toast: Toast }) {
  const { data, error, loading, reload } = useLoad(() => adminApi.services<{ services: Service[] }>());
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Service | null>(null);
  const [form, setForm] = useState<ServiceForm>(emptyForm);
  // Foto del formulario al abrir: contra ella se detecta lo sin guardar.
  const [initialForm, setInitialForm] = useState<ServiceForm>(emptyForm);
  // Errores en línea solo tras intentar guardar o salir del campo: marcar
  // rojo a media escritura ("1," camino a "1,200") castiga sin ayudar.
  const [attempted, setAttempted] = useState(false);
  const [touched, setTouched] = useState<{ name?: boolean; price?: boolean }>({});
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const durationRef = useRef<HTMLSelectElement>(null);
  const priceRef = useRef<HTMLInputElement>(null);
  // Crear/editar/eliminar es adminOnly en la API (clinic_admin/superadmin);
  // doctora y recepción solo consultan (incluido el precio, que el GET sí
  // les devuelve). Fail-closed como en Patients: sin rol conocido, sin botones.
  const [role, setRole] = useState<Role | null>(null);
  const [roleError, setRoleError] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    authApi.me()
      .then((r) => { if (alive) setRole(r.user.role); })
      .catch(() => { if (alive) { setRole(null); setRoleError(true); } });
    return () => { alive = false; };
  }, []);
  const isAdmin = role === 'clinic_admin' || role === 'superadmin';
  const formPriceCents = form.pricePesos.trim() === '' ? 0 : parsePricePesos(form.pricePesos);
  const chequeoMismatch = isChequeo(form.name)
    && (form.durationMinutes !== CHEQUEO_MINUTES || formPriceCents !== CHEQUEO_CENTS);
  const dirty = open && formKey(form) !== formKey(initialForm);
  // Validación espejo del servidor (serviceDataError): nombre, precio en
  // centavos enteros 0..$100,000 y duración múltiplo de 5. La duración
  // heredada no-múltiplo solo es error si se va a enviar (nuevo o cambió);
  // sin tocarla el PATCH la conserva, como ya hacía esta vista.
  const durationWillSend = !editing || form.durationMinutes !== dur(editing);
  const nameError = !form.name.trim() ? 'El servicio necesita un nombre.' : undefined;
  const durationError = durationWillSend
    && (!Number.isInteger(form.durationMinutes) || form.durationMinutes <= 0 || form.durationMinutes % 5 !== 0)
    ? 'La duración debe ser un múltiplo de 5 minutos (ej. 40).' : undefined;
  const priceError = formPriceCents === null
    ? 'Precio no válido: pesos con hasta 2 decimales, máximo $100,000 (ej. 1,200 o 1200.50; no escribas centavos).'
    : undefined;
  const showNameError = !!nameError && (attempted || touched.name);
  const showPriceError = !!priceError && (attempted || touched.price);
  const showDurationError = !!durationError && attempted;

  // Recargar/cerrar la pestaña con cambios sin guardar también avisa
  // (el navegador pone su propio texto; no se puede personalizar).
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  // Mientras guarda no se edita: un cambio a media petición quedaría fuera
  // de lo enviado y el modal cerraría perdiéndolo en silencio. Ignorar la
  // edición (en vez de disabled) no tira el foco del campo a <body>.
  function update(patch: Partial<ServiceForm>) {
    if (!busy) setForm((f) => ({ ...f, ...patch }));
  }
  function openForm(next: ServiceForm, service: Service | null) {
    setEditing(service);
    setForm(next);
    setInitialForm(next);
    setAttempted(false);
    setTouched({});
    setOpen(true);
  }
  function openNew() { openForm(emptyForm(), null); }
  function openEdit(s: Service) {
    openForm({
      name: s.name, description: s.description ?? '', category: s.category ?? '',
      durationMinutes: dur(s), pricePesos: price(s) ? centsToPesosText(price(s)) : '', active: isOn(s),
    }, s);
  }
  /** Cierre por Cancelar, X, fondo o Escape: con cambios, primero avisa. */
  function requestClose() {
    if (busy) return;
    if (dirty && !confirm('Tienes cambios sin guardar en este servicio. Si cierras se pierden. ¿Cerrar sin guardar?')) return;
    setOpen(false);
  }
  async function save() {
    if (busy) return;
    setAttempted(true);
    // Foco al primer campo inválido (orden visual): el lector anuncia su
    // etiqueta + error vía aria-describedby, no solo el toast.
    if (nameError) { toast(nameError, false); nameRef.current?.focus(); return; }
    if (durationError) { toast(durationError, false); durationRef.current?.focus(); return; }
    if (priceError || formPriceCents === null) {
      toast('Precio no válido: escribe pesos con hasta 2 decimales, máximo $100,000 (ej. 1200 para $1,200; no escribas centavos).', false);
      priceRef.current?.focus();
      return;
    }
    const priceCents = formPriceCents;
    const body: Record<string, unknown> = {
      name: form.name.trim(), description: form.description.trim(), category: form.category.trim(),
      priceCents, active: form.active,
    };
    // La duración solo viaja si cambió (o es servicio nuevo): el servidor
    // exige múltiplos de 5 exactos y sin enviarla el PATCH la conserva
    // intacta (los 40 del chequeo no se tocan al editar otra cosa).
    if (!editing || form.durationMinutes !== dur(editing)) body.durationMinutes = form.durationMinutes;
    setBusy(true);
    try {
      const r = editing
        ? await adminApi.patchService<{ service?: Service }>(editing.id, body)
        : await adminApi.createService<{ service?: Service }>(body);
      const savedDur = r.service ? dur(r.service) : form.durationMinutes;
      if (savedDur !== form.durationMinutes) {
        toast(`Ojo: la duración guardada quedó en ${savedDur} min, no en ${form.durationMinutes}. Revisa el servicio.`, false);
      } else if (!form.active) {
        toast(editing
          ? 'Servicio actualizado y quedó inactivo: no aparece ni se puede reservar en la página.'
          : 'Servicio creado inactivo: todavía no aparece ni se puede reservar en la página.');
      } else {
        toast(editing ? 'Servicio actualizado.' : 'Servicio creado. Ya se puede reservar.');
      }
      // Ya guardado: la foto inicial pasa a ser lo enviado para que el
      // aviso de sin guardar no salte al cerrar ni al recargar.
      setInitialForm(form);
      setOpen(false);
      await reload();
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(false); }
  }
  async function remove(s: Service) {
    if (deletingId) return;
    if (!confirm(`¿Eliminar “${s.name}”? Si tiene citas en el historial, solo se desactivará.`)) return;
    setDeletingId(s.id);
    try {
      const r = await adminApi.deleteService<{ deactivated?: boolean; detail?: string }>(s.id);
      toast(r.detail ?? (r.deactivated ? 'Servicio desactivado.' : 'Servicio eliminado.'));
      await reload();
    } catch (e) { toast(errMsg(e), false); }
    finally { setDeletingId(null); }
  }

  const services = data?.services ?? [];
  return (
    <div>
      <PageHeader title="Servicios" desc="Lo que se puede reservar en la página. El chequeo completo dura 40 minutos y cuesta $1,200 (precio permanente); precios en pesos, guardados en centavos."
        actions={isAdmin ? <Button onClick={openNew}><Plus className="size-4" aria-hidden /> Nuevo servicio</Button> : undefined} />
      {role !== null && !isAdmin && (
        <div className="mb-4"><Alert tone="info">Estás en modo consulta: puedes ver servicios, duraciones y precios, pero solo administración puede crearlos, editarlos o eliminarlos.</Alert></div>
      )}
      {roleError && (
        <div className="mb-4"><Alert tone="error">No se pudo confirmar tu rol, así que esta vista queda en modo consulta (sin crear, editar ni eliminar). Recarga la página; si sigue así, avisa a administración.</Alert></div>
      )}
      <LoadState loading={loading} error={error} hasData={!!data} onRetry={() => void reload()}
        empty={services.length === 0} emptyTitle="Sin servicios"
        emptyDesc={isAdmin ? 'Crea el primer servicio para que se pueda agendar.' : 'Todavía no hay servicios configurados; administración debe crear el primero.'}>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {services.map((s) => (
            <article key={s.id} className="a-surface rounded-3xl p-5 sm:p-6">
              <div className="flex items-start justify-between gap-2">
                <h2 className="min-w-0 break-words font-serif text-xl leading-snug">{s.name}</h2>
                <Badge tone={isOn(s) ? 'green' : 'gray'} className="shrink-0">{isOn(s) ? 'Activo' : 'Inactivo'}</Badge>
              </div>
              {s.category && <p className="a-accent mt-1 text-xs font-bold uppercase tracking-wider">{s.category}</p>}
              {s.description && <p className="a-muted mt-2 text-sm leading-relaxed">{s.description}</p>}
              <p className="mt-4 text-sm"><b>{dur(s)} min</b> · <b>{price(s) ? pesos(price(s)) : 'Precio por confirmar'}</b></p>
              {isChequeo(s.name) && (dur(s) !== CHEQUEO_MINUTES || price(s) !== CHEQUEO_CENTS) && (
                <p className="mt-2 text-sm font-semibold text-amber-800 dark:text-amber-100">
                  Ojo: el chequeo confirmado es de 40 min y $1,200 permanentes; este servicio no coincide. Revísalo antes de ofrecerlo.
                </p>
              )}
              {!isOn(s) && (
                <p className="a-muted mt-2 text-sm">Inactivo: no aparece ni se puede reservar en la página. Las citas ya agendadas no se cancelan.</p>
              )}
              {isAdmin && (
                // aria-label con el nombre: con varias tarjetas, una lista
                // de botones "Editar/Eliminar" a secas no dice cuál es cuál.
                <div className="mt-5 flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" disabled={deletingId === s.id} aria-label={`Editar ${s.name}`} onClick={() => openEdit(s)}><Pencil className="size-4" aria-hidden /> Editar</Button>
                  <Button size="sm" variant="ghost" loading={deletingId === s.id} aria-label={`Eliminar ${s.name}`} onClick={() => void remove(s)}><Trash2 className="size-4" aria-hidden /> Eliminar</Button>
                </div>
              )}
            </article>
          ))}
        </div>
      </LoadState>

      {isAdmin && (
      <Modal open={open} onClose={requestClose} title={editing ? 'Editar servicio' : 'Nuevo servicio'}>
        {/* form + noValidate: Enter guarda como el botón, pero la validación
            es la de aquí (en español y con foco al campo), no la burbuja
            nativa del navegador. */}
        <form noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="grid gap-4">
          <div><Label htmlFor="sv-name">Nombre <span aria-hidden>*</span><span className="sr-only">(obligatorio)</span></Label>
            <Input id="sv-name" ref={nameRef} required autoComplete="off" value={form.name}
              aria-invalid={showNameError || undefined} aria-describedby={showNameError ? 'sv-name-error' : undefined}
              onChange={(e) => update({ name: e.target.value })}
              onBlur={() => setTouched((t) => ({ ...t, name: true }))}
              placeholder="Ej. Consulta ginecológica" />
            {showNameError && <div id="sv-name-error"><FieldError>{nameError}</FieldError></div>}</div>
          <div><Label htmlFor="sv-category">Categoría</Label>
            <Input id="sv-category" autoComplete="off" value={form.category} onChange={(e) => update({ category: e.target.value })} placeholder="Ej. Consulta" /></div>
          <div><Label htmlFor="sv-desc">Descripción pública</Label>
            <Textarea id="sv-desc" value={form.description} onChange={(e) => update({ description: e.target.value })} placeholder="Qué incluye, sin promesas médicas." /></div>
          {/* Una columna en pantallas muy angostas: duración y precio lado a
              lado a 320px dejaban las ayudas en columnas ilegibles. */}
          <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2">
            <div><Label htmlFor="sv-duration">Duración</Label>
              <Select id="sv-duration" ref={durationRef} value={form.durationMinutes}
                aria-invalid={showDurationError || undefined}
                aria-describedby={showDurationError ? 'sv-duration-help sv-duration-error' : 'sv-duration-help'}
                onChange={(e) => update({ durationMinutes: Number(e.target.value) })}>
                {!DURATIONS.includes(form.durationMinutes) &&
                  <option value={form.durationMinutes}>{form.durationMinutes} min</option>}
                {DURATIONS.map((d) => <option key={d} value={d}>{d} min{d === 40 ? ' (chequeo)' : ''}</option>)}
              </Select>
              <p id="sv-duration-help" className="a-muted mt-1.5 text-xs">El chequeo completo es de 40 min. La duración debe ser múltiplo de 5.
                {form.durationMinutes % 5 !== 0 && ' La duración actual no lo es: si no la cambias se conserva tal cual; si la cambias, elige un múltiplo de 5.'}</p>
              {showDurationError && <div id="sv-duration-error"><FieldError>{durationError}</FieldError></div>}</div>
            <div><Label htmlFor="sv-price">Precio (MXN)</Label>
              <Input id="sv-price" ref={priceRef} inputMode="decimal" autoComplete="off" enterKeyHint="done" value={form.pricePesos}
                aria-invalid={showPriceError || undefined}
                aria-describedby={showPriceError ? 'sv-price-help sv-price-error' : 'sv-price-help'}
                onChange={(e) => update({ pricePesos: e.target.value })}
                onBlur={() => setTouched((t) => ({ ...t, price: true }))}
                placeholder="Por confirmar" />
              <p id="sv-price-help" className="a-muted mt-1.5 text-xs">
                {formPriceCents === null
                  ? 'En pesos con hasta 2 decimales (ej. 1,200 o 1200.50), máximo $100,000.'
                  : formPriceCents > 0
                    ? `Se guarda como ${pesos(formPriceCents)} (${formPriceCents.toLocaleString('es-MX')} centavos).`
                    : form.pricePesos.trim() === ''
                      ? 'En pesos (1200 = $1,200); se guarda en centavos. Vacío = precio por confirmar.'
                      : 'Precio en $0: queda como precio por confirmar, igual que vacío.'}
              </p>
              {showPriceError && <div id="sv-price-error"><FieldError>{priceError}</FieldError></div>}</div>
          </div>
          {chequeoMismatch && (
            <Alert tone="info">
              Ojo: el chequeo ginecológico completo confirmado dura <b>40 min</b> y cuesta <b>$1,200 MXN</b> permanentes.
              Con estos valores quedaría en {form.durationMinutes} min y {formPriceCents === null ? 'un precio no válido' : formPriceCents ? pesos(formPriceCents) : 'precio por confirmar'}.
              Solo guarda así si administración decidió cambiarlo.
            </Alert>
          )}
          <div>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
              <input type="checkbox" className="size-5 shrink-0 accent-[#b76e79]" checked={form.active}
                aria-describedby={!form.active ? 'sv-active-help' : undefined}
                onChange={(e) => update({ active: e.target.checked })} />
              Visible y reservable en la página
            </label>
            {!form.active && (
              <p id="sv-active-help" className="a-muted mt-1.5 text-sm">Sin marcar queda inactivo: no se podrá reservar; las citas ya agendadas no se cancelan.</p>
            )}
          </div>
        </div>
        {dirty && (
          <p role="status" className="mt-5 text-sm font-semibold text-amber-800 dark:text-amber-100">
            Cambios sin guardar: si cierras esta ventana se pierden.
          </p>
        )}
        {/* Botones a todo el ancho en móvil (pulgar), en fila desde sm. */}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" className="w-full sm:w-auto" disabled={busy} onClick={requestClose}>Cancelar</Button>
          <Button type="submit" className="w-full sm:w-auto" loading={busy}>{editing ? 'Guardar cambios' : 'Crear servicio'}</Button>
        </div>
        </form>
      </Modal>
      )}
    </div>
  );
}
