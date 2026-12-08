import { useEffect, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Alert, Badge, Button, Input, Label, Modal, Select, Textarea } from '../../components';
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

export default function Services({ toast }: { toast: Toast }) {
  const { data, error, loading, reload } = useLoad(() => adminApi.services<{ services: Service[] }>());
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Service | null>(null);
  const [form, setForm] = useState({ name: '', description: '', category: '', durationMinutes: 40, pricePesos: '', active: true });
  const [busy, setBusy] = useState(false);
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

  function openNew() {
    setEditing(null);
    setForm({ name: '', description: '', category: '', durationMinutes: 40, pricePesos: '', active: true });
    setOpen(true);
  }
  function openEdit(s: Service) {
    setEditing(s);
    setForm({
      name: s.name, description: s.description ?? '', category: s.category ?? '',
      durationMinutes: dur(s), pricePesos: price(s) ? centsToPesosText(price(s)) : '', active: isOn(s),
    });
    setOpen(true);
  }
  async function save() {
    if (busy) return;
    if (!form.name.trim()) { toast('El servicio necesita un nombre.', false); return; }
    if (formPriceCents === null) {
      toast('Precio no válido: escribe pesos con hasta 2 decimales, máximo $100,000 (ej. 1200 para $1,200; no escribas centavos).', false);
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
        actions={isAdmin ? <Button onClick={openNew}><Plus className="size-4" /> Nuevo servicio</Button> : undefined} />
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
            <article key={s.id} className="a-surface rounded-3xl p-6">
              <div className="flex items-start justify-between gap-2">
                <h2 className="min-w-0 break-words font-serif text-xl leading-snug">{s.name}</h2>
                <Badge tone={isOn(s) ? 'green' : 'gray'}>{isOn(s) ? 'Activo' : 'Inactivo'}</Badge>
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
                <div className="mt-5 flex gap-2">
                  <Button size="sm" variant="outline" disabled={deletingId === s.id} onClick={() => openEdit(s)}><Pencil className="size-4" /> Editar</Button>
                  <Button size="sm" variant="ghost" loading={deletingId === s.id} onClick={() => void remove(s)}><Trash2 className="size-4" /> Eliminar</Button>
                </div>
              )}
            </article>
          ))}
        </div>
      </LoadState>

      {isAdmin && (
      <Modal open={open} onClose={() => { if (!busy) setOpen(false); }} title={editing ? 'Editar servicio' : 'Nuevo servicio'}>
        <div className="grid gap-4">
          <div><Label htmlFor="sv-name">Nombre</Label>
            <Input id="sv-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ej. Consulta ginecológica" /></div>
          <div><Label htmlFor="sv-category">Categoría</Label>
            <Input id="sv-category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="Ej. Consulta" /></div>
          <div><Label htmlFor="sv-desc">Descripción pública</Label>
            <Textarea id="sv-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Qué incluye, sin promesas médicas." /></div>
          <div className="grid grid-cols-2 gap-4">
            <div><Label htmlFor="sv-duration">Duración</Label>
              <Select id="sv-duration" value={form.durationMinutes} onChange={(e) => setForm({ ...form, durationMinutes: Number(e.target.value) })}>
                {!DURATIONS.includes(form.durationMinutes) &&
                  <option value={form.durationMinutes}>{form.durationMinutes} min</option>}
                {DURATIONS.map((d) => <option key={d} value={d}>{d} min{d === 40 ? ' (chequeo)' : ''}</option>)}
              </Select>
              <p className="a-muted mt-1.5 text-xs">El chequeo completo es de 40 min. La duración debe ser múltiplo de 5.
                {form.durationMinutes % 5 !== 0 && ' La duración actual no lo es: si no la cambias se conserva tal cual; si la cambias, elige un múltiplo de 5.'}</p></div>
            <div><Label htmlFor="sv-price">Precio (MXN)</Label>
              <Input id="sv-price" inputMode="decimal" value={form.pricePesos} onChange={(e) => setForm({ ...form, pricePesos: e.target.value })} placeholder="Por confirmar" />
              <p className="a-muted mt-1.5 text-xs">
                {formPriceCents === null
                  ? 'Precio no válido: pesos con hasta 2 decimales, máximo $100,000 (ej. 1,200 o 1200.50).'
                  : formPriceCents > 0
                    ? `Se guarda como ${pesos(formPriceCents)} (${formPriceCents.toLocaleString('es-MX')} centavos).`
                    : 'En pesos (1200 = $1,200); se guarda en centavos. Vacío = precio por confirmar.'}
              </p></div>
          </div>
          {chequeoMismatch && (
            <Alert tone="info">
              Ojo: el chequeo ginecológico completo confirmado dura <b>40 min</b> y cuesta <b>$1,200 MXN</b> permanentes.
              Con estos valores quedaría en {form.durationMinutes} min y {formPriceCents ? pesos(formPriceCents) : 'precio por confirmar'}.
              Solo guarda así si administración decidió cambiarlo.
            </Alert>
          )}
          <div>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
              <input type="checkbox" className="size-5 accent-[#b76e79]" checked={form.active}
                onChange={(e) => setForm({ ...form, active: e.target.checked })} />
              Visible y reservable en la página
            </label>
            {!form.active && (
              <p className="a-muted mt-1.5 text-sm">Sin marcar queda inactivo: no se podrá reservar; las citas ya agendadas no se cancelan.</p>
            )}
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Cancelar</Button>
          <Button loading={busy} onClick={() => void save()}>{editing ? 'Guardar cambios' : 'Crear servicio'}</Button>
        </div>
      </Modal>
      )}
    </div>
  );
}
