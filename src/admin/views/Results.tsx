// Resultados (portal de resultados) — subir el archivo del laboratorio,
// confirmar a qué paciente pertenece y aprobar/revocar/reenviar el aviso.
//
// Alcance: SOLO administración del archivo. Aquí no se interpreta ningún
// resultado (ni «bien» ni «mal»): la explicación la da la doctora o una
// persona del consultorio. La vista la monta AdminApp solo para
// doctor/clinic_admin/superadmin (recepción no la ve) y el servidor es la
// autoridad de permisos.
//
// API (backend):
// - GET  /api/admin/results -> { results: ResultItem[], truncated, limit }
//   Solo los 100 más recientes; truncated=true avisa que hay más y que
//   la búsqueda/filtro de esta vista solo revisan esos 100 cargados.
//   Las candidatas vienen también con patientId ya asignado (mientras
//   está pendiente) para poder corregir la paciente antes de aprobar.
// - POST /api/admin/results (multipart: file, title?, patientName?,
//   patientId?) -> result.duplicateSha256 avisa si la huella SHA-256
//   ya existía viva en el consultorio (no bloquea; se avisa en la vista).
//   El ?tenantId= de la URL solo se propaga para
//   superadmin, igual que hace withAdminTenant en lib/api (un tenantId
//   ajeno en la URL no debe romperle el panel a una usuaria normal).
// - POST /api/admin/results/:id/match { patientId }
// - GET  /api/admin/results/:id/file — vista previa SOLO doctora y solo
//   antes de aprobar; se abre en pestaña nueva con la sesión del panel
//   (binario, no JSON: no pasa por apiGet). ?tenantId= solo superadmin.
// - POST /api/admin/results/:id/approve | /revoke | /resend
//   Aprobar/reenviar separa liga (correo) y código (Messenger) cuando
//   ambos canales están utilizables; la liga permite 5 descargas.
//   Revocar/vencer borra el archivo de R2: ya no se puede reenviar.
import { useRef, useState } from 'react';
import { CheckCircle2, Eye, FileUp, RotateCcw, Search, Send, ShieldOff, UserCheck, X } from 'lucide-react';
import { Alert, Badge, Button, Input, Label, Select } from '../../components';
import { apiGet, apiPost, errMsg, type Role } from '../../lib/api';
import { fmtWhen, LoadState, PageHeader, useLoad, type Toast } from '../ui';

interface ResultCandidate {
  id: string;
  fullName: string;
  emailMasked?: string | null;
}

interface ResultItem {
  id: string;
  title?: string | null;
  patientName?: string | null;
  patientId?: string | null;
  status: string;
  matchStatus?: string | null;
  originalFilename?: string | null;
  contentType?: string | null;
  sizeBytes?: number | null;
  createdAt?: string | null;
  approvedAt?: string | null;
  notifiedAt?: string | null;
  viewedAt?: string | null;
  downloadCount?: number | null;
  tokenExpiresAt?: string | null;
  sha256Short?: string | null;
  fileDeleted?: boolean | null;
  downloadLimit?: number | null;
  downloadsRemaining?: number | null;
  candidates?: ResultCandidate[] | null;
}

// Etiquetas conocidas; un estado nuevo del servidor se muestra legible
// (sin guiones bajos) en vez de inventarle una etiqueta.
const STATUS_LABEL: Record<string, string> = {
  pending_approval: 'Pendiente de aprobación',
  approved: 'Aprobado',
  revoked: 'Revocado',
  pending_match: 'Falta confirmar paciente',
  unmatched: 'Sin paciente confirmado',
  notified: 'Avisado a la paciente',
  viewed: 'Visto por la paciente',
};
const STATUS_TONE: Record<string, 'rose' | 'gold' | 'beige' | 'green' | 'red' | 'gray'> = {
  pending_approval: 'gold',
  approved: 'green',
  revoked: 'red',
  pending_match: 'gold',
  unmatched: 'gold',
  notified: 'green',
  viewed: 'beige',
};
const MATCH_LABEL: Record<string, string> = {
  matched: 'Paciente confirmada',
  exact: 'Paciente confirmada',
  unmatched: 'Sin emparejar',
  ambiguous: 'Varias candidatas',
  pending: 'Por emparejar',
  manual: 'Confirmada a mano',
};

function etiqueta(mapa: Record<string, string>, valor?: string | null): string {
  if (!valor) return 'Sin estado';
  return mapa[valor] ?? valor.replace(/_/g, ' ');
}

function fmtTamano(bytes?: number | null): string | null {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function tipoArchivo(r: ResultItem): string | null {
  const ct = (r.contentType ?? '').toLowerCase();
  if (ct.includes('pdf')) return 'PDF';
  if (ct.includes('jpeg') || ct.includes('jpg')) return 'JPG';
  if (ct.includes('png')) return 'PNG';
  const ext = r.originalFilename?.split('.').pop()?.toUpperCase();
  return ext && ext.length <= 5 ? ext : null;
}

/** Aviso del servidor: la huella SHA-256 ya existía en el consultorio. */
interface DuplicateSha256 {
  count: number;
  existingStatus?: string | null;
  existingCreatedAt?: string | null;
}
interface SubidaRespuesta {
  result?: { duplicateSha256?: DuplicateSha256 | null };
}

async function subirResultado(form: FormData): Promise<SubidaRespuesta> {
  return apiPost<SubidaRespuesta>('/api/admin/results', form);
}

/**
 * Confirmación dentro de la tarjeta del resultado (nada de diálogo
 * nativo del navegador: algunos navegadores/automatizaciones lo
 * descartan y el click parecía no hacer nada, sin error visible).
 * Una sola a la vez; se pinta junto a los botones de su acción.
 */
type TipoConfirmacion = 'match' | 'approve' | 'resend' | 'revoke';
interface ConfirmacionTarjeta {
  resultId: string;
  tipo: TipoConfirmacion;
  /** Misma clave que `busy` («id:approve», «id:match:patientId»…). */
  clave: string;
  pregunta: string;
  confirmarLabel: string;
  peligro?: boolean;
  patientId?: string;
}

/** Vencido = revocado por el barrido con la fecha de vencimiento ya
 *  pasada (revocar a mano limpia esa fecha en el servidor). */
function esVencido(r: ResultItem): boolean {
  return r.status === 'revoked' && Boolean(r.tokenExpiresAt)
    && Date.parse(String(r.tokenExpiresAt)) <= Date.now();
}

/**
 * Edad del pendiente: cuánto lleva esperando confirmación/aprobación
 * desde que se subió. Badge siempre visible en pendientes (no solo al
 * envejecer) para que ninguno se pudra en la lista sin que se note;
 * a partir de 3 días pasa a rojo. Sin fecha válida no se inventa edad.
 */
function edadPendiente(r: ResultItem): { label: string; tone: 'gold' | 'red' } | null {
  if (r.status !== 'pending_match' && r.status !== 'pending_approval') return null;
  const desde = r.createdAt ? Date.parse(r.createdAt) : NaN;
  if (!Number.isFinite(desde)) return null;
  const ms = Math.max(0, Date.now() - desde);
  const horas = Math.floor(ms / 3_600_000);
  const dias = Math.floor(horas / 24);
  const label = dias >= 1
    ? `Pendiente hace ${dias} ${dias === 1 ? 'día' : 'días'}`
    : horas >= 1
      ? `Pendiente hace ${horas} h`
      : 'Pendiente hace menos de 1 h';
  return { label, tone: dias >= 3 ? 'red' : 'gold' };
}

/** Búsqueda en cliente sin acentos ni mayúsculas («maria» halla «María»). */
function normalizarBusqueda(v: string): string {
  return v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
}

type FiltroResultados = 'todos' | 'pendientes' | 'pending_match' | 'pending_approval' | 'approved' | 'revoked';
const FILTRO_OPCIONES: { value: FiltroResultados; label: string }[] = [
  { value: 'todos', label: 'Todos' },
  { value: 'pendientes', label: 'Pendientes (confirmar o aprobar)' },
  { value: 'pending_match', label: 'Falta confirmar paciente' },
  { value: 'pending_approval', label: 'Pendiente de aprobación' },
  { value: 'approved', label: 'Aprobados' },
  { value: 'revoked', label: 'Revocados o vencidos' },
];

function pasaFiltro(r: ResultItem, filtro: FiltroResultados): boolean {
  if (filtro === 'todos') return true;
  if (filtro === 'pendientes') return r.status === 'pending_match' || r.status === 'pending_approval';
  return r.status === filtro;
}

function pasaBusqueda(r: ResultItem, q: string): boolean {
  if (!q) return true;
  const texto = normalizarBusqueda([
    r.title, r.originalFilename, r.patientName,
    ...(Array.isArray(r.candidates) ? r.candidates.map((c) => c.fullName) : []),
  ].filter(Boolean).join(' '));
  return q.split(' ').every((palabra) => texto.includes(palabra));
}

/** Respuesta de aprobar/reenviar: `notified` manda en el toast. */
interface AvisoRespuesta { notified?: boolean }
type MensajeAccion = string | ((res: AvisoRespuesta) => { msg: string; ok?: boolean | 'info' });

/**
 * Toast según `notified`: aprobar/reenviar puede dejar el resultado
 * aprobado pero SIN aviso entregado (correo/Messenger fallaron o no
 * hay canal). Decir «aprobado»/«reenviado» a secas haría creer que la
 * paciente ya tiene su liga; con notified=false va aviso ámbar y el
 * siguiente paso (reintentar el reenvío). Sin el campo (servidor
 * viejo) tampoco se promete entrega.
 */
function toastAviso(accionHecha: string, reintento: string): MensajeAccion {
  return (res) => res?.notified === true
    ? { msg: `${accionHecha} y aviso enviado a la paciente.` }
    : {
        msg: `${accionHecha}, pero el aviso NO se pudo enviar a la paciente. ${reintento}`,
        ok: 'info',
      };
}

/** URL de vista previa autenticada; ?tenantId= solo para superadmin,
 *  mismo criterio que withAdminTenant en lib/api. */
function previewUrl(r: ResultItem, role: Role): string {
  const base = `/api/admin/results/${encodeURIComponent(r.id)}/file`;
  if (role !== 'superadmin' || typeof window === 'undefined') return base;
  const tenantId = new URLSearchParams(window.location.search).get('tenantId')?.trim();
  return tenantId && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(tenantId)
    ? `${base}?tenantId=${encodeURIComponent(tenantId)}` : base;
}

export default function Results({ toast, role }: { toast: Toast; role: Role }) {
  // Espejo del servidor: aprueba la doctora (superadmin pasa requireRole
  // como rol máximo); clinic_admin sube/empareja/reenvía/revoca, pero NO
  // aprueba — no mostrarle un botón que siempre respondería 403.
  const puedeAprobar = role === 'doctor' || role === 'superadmin';
  const { data, error, loading, refreshing, reload } = useLoad(
    () => apiGet<{ results: ResultItem[]; truncated?: boolean; limit?: number }>('/api/admin/results'));
  const results = Array.isArray(data?.results) ? data.results : [];
  // truncated del servidor manda; sin bandera (servidor viejo) no se
  // infiere del tope: exactamente 100 podría ser la lista completa.
  const truncated = data?.truncated === true;
  const limiteLista = typeof data?.limit === 'number' && data.limit > 0 ? data.limit : 100;
  const [busqueda, setBusqueda] = useState('');
  const [filtro, setFiltro] = useState<FiltroResultados>('todos');
  const q = normalizarBusqueda(busqueda);
  const visibles = results.filter((r) => pasaFiltro(r, filtro) && pasaBusqueda(r, q));
  const hayFiltroActivo = filtro !== 'todos' || q.length > 0;

  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [patientName, setPatientName] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  // Aviso persistente de duplicado por huella tras subir (el toast se
  // va; esto queda hasta elegir otro archivo o subir de nuevo).
  const [uploadWarning, setUploadWarning] = useState<string | null>(null);
  const [confirmacion, setConfirmacion] = useState<ConfirmacionTarjeta | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // Acción en curso por resultado («id:approve», «id:match:patientId»…):
  // deshabilita solo los botones de esa tarjeta.
  const [busy, setBusy] = useState<string | null>(null);

  async function onUpload(e: React.FormEvent) {
    e.preventDefault();
    setUploadError(null);
    setUploadWarning(null);
    if (!file) { setUploadError('Elige el archivo del resultado (PDF, JPG o PNG).'); return; }
    const okTipo = /^(application\/pdf|image\/jpe?g|image\/png)$/i.test(file.type)
      || /\.(pdf|jpe?g|png)$/i.test(file.name);
    if (!okTipo) { setUploadError('Solo se aceptan archivos PDF, JPG o PNG.'); return; }
    if (file.size > 15 * 1024 * 1024) { setUploadError('El archivo pasa de 15 MB. Sube una versión más ligera.'); return; }
    const form = new FormData();
    form.append('file', file);
    if (title.trim()) form.append('title', title.trim());
    if (patientName.trim()) form.append('patientName', patientName.trim());
    setUploading(true);
    try {
      const subida = await subirResultado(form);
      setFile(null); setTitle(''); setPatientName('');
      if (fileRef.current) fileRef.current.value = '';
      const dup = subida?.result?.duplicateSha256;
      if (dup && dup.count > 0) {
        const aviso = `Ojo: este archivo ya existía en el consultorio (huella SHA-256 idéntica a ${dup.count} resultado${dup.count === 1 ? '' : 's'} anterior${dup.count === 1 ? '' : 'es'}${dup.existingStatus ? `; el más reciente está «${etiqueta(STATUS_LABEL, dup.existingStatus)}»` : ''}${dup.existingCreatedAt ? `, subido ${fmtWhen(dup.existingCreatedAt)}` : ''}). Se subió igual: revisa si es un duplicado antes de aprobarlo.`;
        setUploadWarning(aviso);
        toast(aviso, 'info');
      } else {
        toast('Resultado subido. Revisa que la paciente sea la correcta antes de aprobarlo.');
      }
      void reload();
    } catch (err) {
      setUploadError(errMsg(err));
    } finally {
      setUploading(false);
    }
  }

  async function accion(clave: string, fn: () => Promise<AvisoRespuesta>, exito: MensajeAccion) {
    if (busy) return;
    setBusy(clave);
    try {
      const res = await fn();
      // El mensaje puede depender de la respuesta (notified al
      // aprobar/reenviar): no todo 200 significa «aviso entregado».
      const mensaje = typeof exito === 'function' ? exito(res ?? {}) : { msg: exito };
      toast(mensaje.msg, mensaje.ok);
      void reload();
    } catch (err) {
      toast(`No se pudo completar la acción: ${errMsg(err)}`, false);
      void reload(); // el estado real manda: puede haber cambiado en servidor
    } finally {
      setBusy(null);
      setConfirmacion(null);
    }
  }

  const nombrePaciente = (r: ResultItem) => r.patientName?.trim() || 'la paciente';

  function ejecutarConfirmacion(r: ResultItem, conf: ConfirmacionTarjeta) {
    if (conf.tipo === 'match' && conf.patientId) {
      void accion(conf.clave,
        () => apiPost<AvisoRespuesta>(`/api/admin/results/${encodeURIComponent(r.id)}/match`, { patientId: conf.patientId }),
        'Paciente confirmada para este resultado.');
    } else if (conf.tipo === 'approve') {
      void accion(conf.clave,
        () => apiPost<AvisoRespuesta>(`/api/admin/results/${encodeURIComponent(r.id)}/approve`),
        toastAviso('Resultado aprobado',
          'Revisa su correo/Messenger y usa «Reenviar aviso» para intentarlo de nuevo.'));
    } else if (conf.tipo === 'resend') {
      void accion(conf.clave,
        () => apiPost<AvisoRespuesta>(`/api/admin/results/${encodeURIComponent(r.id)}/resend`),
        toastAviso('Acceso nuevo generado',
          'La liga anterior ya no sirve: vuelve a tocar «Reenviar aviso» hasta que salga, o avísale por otro medio.'));
    } else if (conf.tipo === 'revoke') {
      void accion(conf.clave,
        () => apiPost<AvisoRespuesta>(`/api/admin/results/${encodeURIComponent(r.id)}/revoke`),
        'Acceso revocado y archivo borrado.');
    }
  }

  /** Panel de confirmación de ESTA tarjeta, junto a su acción. */
  function panelConfirmacion(r: ResultItem, tipos: TipoConfirmacion[]) {
    if (!confirmacion || confirmacion.resultId !== r.id || !tipos.includes(confirmacion.tipo)) {
      return null;
    }
    const conf = confirmacion;
    const enCurso = busy === conf.clave;
    return (
      <div className="a-accent-bg mt-3 rounded-2xl px-4 py-3 text-sm" role="alert">
        <p className="leading-relaxed">{conf.pregunta}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant={conf.peligro ? 'danger' : undefined}
            className="w-full sm:w-auto" disabled={busy !== null && !enCurso}
            loading={enCurso}
            onClick={() => ejecutarConfirmacion(r, conf)}>
            {conf.confirmarLabel}
          </Button>
          <Button size="sm" variant="ghost" className="w-full sm:w-auto"
            disabled={enCurso} onClick={() => setConfirmacion(null)}>
            Cancelar
          </Button>
        </div>
      </div>
    );
  }

  // Huellas repetidas entre lo cargado (no revocados): badge en la
  // tarjeta por si el aviso de la subida ya no está en pantalla. Solo
  // revisa los cargados; el aviso autoritativo es el de la subida.
  const huellasVivas = new Map<string, number>();
  for (const r of results) {
    if (r.sha256Short && r.status !== 'revoked') {
      huellasVivas.set(r.sha256Short, (huellasVivas.get(r.sha256Short) ?? 0) + 1);
    }
  }

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Resultados"
        desc="Sube el archivo del laboratorio, confirma a qué paciente pertenece y aprueba el envío. Aquí no se interpreta ningún resultado: la explicación la da la doctora o una persona del consultorio."
      />

      <section className="a-surface rounded-[28px] p-5 shadow-xl sm:p-7" aria-labelledby="resultados-subir">
        <h2 id="resultados-subir" className="flex items-center gap-2 font-serif text-xl">
          <FileUp className="size-5" aria-hidden /> Subir un resultado
        </h2>
        <form onSubmit={onUpload} className="mt-4 grid gap-4">
          <div>
            <Label htmlFor="resultados-archivo">Archivo (PDF, JPG o PNG, máx. 15 MB)</Label>
            <Input id="resultados-archivo" ref={fileRef} type="file"
              accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
              onChange={(e) => { setFile(e.target.files?.[0] ?? null); setUploadError(null); setUploadWarning(null); }} />
            {file && (
              <p className="a-muted mt-1.5 break-all text-xs">
                {file.name}{fmtTamano(file.size) ? ` · ${fmtTamano(file.size)}` : ''}
              </p>
            )}
          </div>
          <div>
            <Label htmlFor="resultados-nombre">Nombre de la paciente (opcional)</Label>
            <Input id="resultados-nombre" value={patientName} autoComplete="off"
              onChange={(e) => setPatientName(e.target.value)}
              placeholder="Ej. María Fernanda López" />
            <p className="a-muted mt-1.5 text-xs leading-relaxed">
              Sirve para buscar a la paciente. Si el nombre del archivo ya lo trae, puedes dejarlo vacío.
            </p>
          </div>
          <div>
            <Label htmlFor="resultados-titulo">Título (opcional)</Label>
            <Input id="resultados-titulo" value={title} autoComplete="off"
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej. Laboratorios de control" />
          </div>
          {uploadError && <Alert tone="error">{uploadError}</Alert>}
          {uploadWarning && <Alert tone="info">{uploadWarning}</Alert>}
          <Button type="submit" size="lg" className="w-full sm:w-auto" loading={uploading}>
            <FileUp className="size-5" aria-hidden /> Subir resultado
          </Button>
          <p className="a-muted text-xs leading-relaxed">
            Subirlo no se lo manda a la paciente: primero se confirma de quién es, la doctora
            lo revisa en vista previa y luego aprueba el envío. En JPG/PNG se quitan los
            metadatos de la imagen (EXIF/texto) antes de guardarlo.
          </p>
        </form>
      </section>

      <h2 className="mt-8 font-serif text-2xl">Resultados subidos</h2>

      {data !== null && results.length > 0 && (
        <div className="mt-4 grid gap-3">
          {truncated && (
            <Alert tone="info">
              Se muestran los {limiteLista} resultados más recientes y hay más antiguos que no
              aparecen aquí. La búsqueda y el filtro de abajo solo revisan estos {limiteLista}{' '}
              cargados, no todo el historial.
            </Alert>
          )}
          <div className="grid gap-3 sm:grid-cols-[1fr_16rem]">
            <div>
              <Label htmlFor="resultados-buscar">Buscar en los resultados cargados</Label>
              <div className="relative">
                <Search className="a-muted pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2" aria-hidden />
                <Input id="resultados-buscar" type="search" autoComplete="off"
                  className={`${busqueda ? 'pl-11 pr-14' : 'pl-11'} [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden`}
                  placeholder="Paciente, título o archivo…"
                  value={busqueda} onChange={(e) => setBusqueda(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && busqueda) { e.preventDefault(); setBusqueda(''); }
                  }} />
                {busqueda && (
                  <button type="button" onClick={() => setBusqueda('')} aria-label="Limpiar búsqueda"
                    className="a-muted absolute right-1 top-1/2 grid size-11 -translate-y-1/2 cursor-pointer place-items-center rounded-full motion-safe:transition hover:bg-black/5 dark:hover:bg-white/10">
                    <X className="size-5" aria-hidden />
                  </button>
                )}
              </div>
            </div>
            <div>
              <Label htmlFor="resultados-filtro">Filtrar por estado</Label>
              <Select id="resultados-filtro" value={filtro}
                onChange={(e) => setFiltro(e.target.value as FiltroResultados)}>
                {FILTRO_OPCIONES.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </Select>
            </div>
          </div>
          <p className="a-muted text-sm" role="status" aria-live="polite" aria-atomic="true">
            {hayFiltroActivo
              ? `${visibles.length} de ${results.length} resultados cargados con ese filtro${truncated ? ` (hay más antiguos fuera de los ${limiteLista} cargados)` : ''}.`
              : `${results.length} ${results.length === 1 ? 'resultado cargado' : 'resultados cargados'}${truncated ? `, los ${limiteLista} más recientes` : ''}.`}
          </p>
        </div>
      )}

      <div className="mt-4">
        <LoadState
          loading={loading} error={error} refreshing={refreshing} hasData={data !== null}
          empty={data !== null && results.length === 0}
          emptyTitle="Todavía no hay resultados"
          emptyDesc="Cuando subas el primer archivo aparecerá aquí para confirmar la paciente y aprobar el envío."
          loadingLabel="Cargando resultados…"
          onRetry={() => void reload()}
        >
          {visibles.length === 0 ? (
            <div className="a-surface rounded-[28px] p-5 text-center shadow-xl sm:p-6">
              <p className="font-serif text-lg">Ningún resultado cargado coincide</p>
              <p className="a-muted mx-auto mt-1 max-w-md text-sm leading-relaxed">
                Prueba con otro nombre o quita el filtro.
                {truncated && ` Ojo: solo se buscaron los ${limiteLista} más recientes; uno más antiguo no aparecería aquí.`}
              </p>
              <Button variant="outline" className="mt-4"
                onClick={() => { setBusqueda(''); setFiltro('todos'); }}>
                Ver todos los cargados
              </Button>
            </div>
          ) : (
          <ul className="grid gap-4">
            {visibles.map((r) => {
              const candidates = Array.isArray(r.candidates) ? r.candidates : [];
              const puedeElegir = candidates.length > 0
                && r.status !== 'approved' && r.status !== 'revoked';
              const ocupado = busy !== null && busy.startsWith(`${r.id}:`);
              const pendiente = edadPendiente(r);
              const meta = [
                tipoArchivo(r),
                fmtTamano(r.sizeBytes),
                r.createdAt ? `Subido ${fmtWhen(r.createdAt)}` : null,
                r.approvedAt ? `Aprobado ${fmtWhen(r.approvedAt)}` : null,
                r.notifiedAt ? `Avisado ${fmtWhen(r.notifiedAt)}` : null,
                r.viewedAt ? `Visto ${fmtWhen(r.viewedAt)}` : null,
                typeof r.downloadCount === 'number' && r.downloadCount > 0
                  ? `Descargado ${r.downloadCount} vez/veces` : null,
                r.status === 'approved' && typeof r.downloadsRemaining === 'number'
                  ? `Quedan ${r.downloadsRemaining} de ${r.downloadLimit ?? 5} descargas` : null,
                r.status === 'approved' && r.tokenExpiresAt
                  ? `Liga vence ${fmtWhen(r.tokenExpiresAt)}` : null,
                r.sha256Short ? `Huella ${r.sha256Short}…` : null,
                r.fileDeleted ? 'Archivo borrado del almacenamiento' : null,
              ].filter(Boolean).join(' · ');
              return (
                <li key={r.id} className="a-surface rounded-[28px] p-5 shadow-xl sm:p-6">
                  <div className="flex flex-wrap items-start gap-2">
                    <h3 className="min-w-0 flex-1 basis-48 break-words font-serif text-lg leading-snug">
                      {r.title?.trim() || r.originalFilename || 'Resultado sin título'}
                    </h3>
                    <Badge tone={esVencido(r) ? 'gray' : STATUS_TONE[r.status] ?? 'gray'}>
                      <span><span className="sr-only">Estado: </span>{esVencido(r) ? 'Vencido' : etiqueta(STATUS_LABEL, r.status)}</span>
                    </Badge>
                    {r.matchStatus && (
                      <Badge tone={['matched', 'exact', 'manual'].includes(r.matchStatus) ? 'green' : 'gold'}>
                        {etiqueta(MATCH_LABEL, r.matchStatus)}
                      </Badge>
                    )}
                    {pendiente && (
                      <Badge tone={pendiente.tone}>{pendiente.label}</Badge>
                    )}
                    {r.sha256Short && r.status !== 'revoked'
                      && (huellasVivas.get(r.sha256Short) ?? 0) > 1 && (
                      <Badge tone="gold">Posible duplicado (misma huella)</Badge>
                    )}
                  </div>
                  <p className="mt-2 text-sm">
                    {r.patientId
                      ? <>Paciente: <b>{r.patientName?.trim() || 'confirmada'}</b></>
                      : <span className="a-muted">Paciente sin confirmar todavía.</span>}
                  </p>
                  {r.originalFilename && r.title?.trim() && (
                    <p className="a-muted mt-1 break-all text-xs">Archivo: {r.originalFilename}</p>
                  )}
                  {meta && <p className="a-muted mt-1 text-xs leading-relaxed">{meta}</p>}

                  {puedeElegir && (
                    <div className="a-border mt-4 rounded-2xl border p-4">
                      <p className="text-sm font-bold">
                        {r.patientId ? '¿Es de otra paciente? Elige la correcta:' : '¿De qué paciente es? Elige la correcta:'}
                      </p>
                      <ul className="mt-3 grid gap-2">
                        {candidates.map((c) => (
                          <li key={c.id} className="flex flex-wrap items-center gap-2">
                            <div className="min-w-0 flex-1 basis-44">
                              <p className="break-words text-sm font-semibold">{c.fullName}</p>
                              {c.emailMasked && <p className="a-muted break-all text-xs">{c.emailMasked}</p>}
                            </div>
                            {r.patientId === c.id ? (
                              <Badge tone="green"><UserCheck className="size-3.5" aria-hidden /> Paciente confirmada</Badge>
                            ) : (
                              <Button size="sm" variant="outline" className="w-full sm:w-auto"
                                disabled={ocupado}
                                loading={busy === `${r.id}:match:${c.id}`}
                                onClick={() => setConfirmacion({
                                  resultId: r.id, tipo: 'match', clave: `${r.id}:match:${c.id}`,
                                  patientId: c.id,
                                  pregunta: `¿Confirmas que este resultado es de ${c.fullName}?`,
                                  confirmarLabel: 'Sí, es esta paciente',
                                })}>
                                <UserCheck className="size-4" aria-hidden /> Es esta paciente
                              </Button>
                            )}
                          </li>
                        ))}
                      </ul>
                      {panelConfirmacion(r, ['match'])}
                    </div>
                  )}

                  {(r.status === 'pending_approval' || r.status === 'pending_match') && puedeAprobar && !r.fileDeleted && (
                    <div className="mt-4">
                      <Button variant="outline" className="w-full sm:w-auto"
                        onClick={() => window.open(previewUrl(r, role), '_blank', 'noopener,noreferrer')}>
                        <Eye className="size-5" aria-hidden /> Vista previa del archivo
                      </Button>
                      <p className="a-muted mt-2 text-xs leading-relaxed">
                        Revisa el archivo antes de aprobar: la vista previa es solo para la
                        doctora y queda registrada.
                      </p>
                    </div>
                  )}
                  {r.status === 'pending_approval' && !puedeAprobar && (
                    <p className="a-muted mt-4 text-sm leading-relaxed">
                      Listo para aprobación: la doctora revisa la vista previa y aprueba el
                      envío desde su cuenta. Administración no puede aprobar resultados
                      ni abrir el archivo.
                    </p>
                  )}
                  {r.status === 'pending_approval' && puedeAprobar && (
                    <div className="mt-4">
                      <Button className="w-full sm:w-auto" disabled={ocupado || !r.patientId} title={!r.patientId?'Primero confirma a qué paciente pertenece':ocupado?'Espera a que termine la acción en curso':undefined}
                        loading={busy === `${r.id}:approve`}
                        onClick={() => setConfirmacion({
                          resultId: r.id, tipo: 'approve', clave: `${r.id}:approve`,
                          pregunta: `¿Ya revisaste la vista previa? ¿Aprobar el envío de este resultado a ${nombrePaciente(r)}? La liga permite hasta 5 descargas y vence en 30 días.`,
                          confirmarLabel: 'Sí, aprobar envío',
                        })}>
                        <CheckCircle2 className="size-5" aria-hidden /> Aprobar envío
                      </Button>
                      {!r.patientId && (
                        <p className="a-muted mt-2 text-xs">
                          Primero confirma a qué paciente pertenece; sin eso no se puede aprobar.
                        </p>
                      )}
                      {panelConfirmacion(r, ['approve'])}
                    </div>
                  )}

                  {r.status === 'approved' && !r.notifiedAt && (
                    <div className="mt-4">
                      <Alert tone="info">
                        Aprobado, pero el aviso a la paciente no consta enviado. Usa
                        «Reenviar aviso» hasta que salga; sin ese aviso no tiene la liga ni el código.
                      </Alert>
                    </div>
                  )}

                  {r.status === 'approved' && (
                    <div className="mt-4">
                    <div className="flex flex-wrap gap-2">
                      <Button variant="outline" className="flex-1 sm:flex-none" disabled={ocupado}
                        loading={busy === `${r.id}:resend`}
                        onClick={() => setConfirmacion({
                          resultId: r.id, tipo: 'resend', clave: `${r.id}:resend`,
                          pregunta: '¿Reenviar el acceso? La liga y el código anteriores dejan de servir y el contador de descargas empieza de nuevo.',
                          confirmarLabel: 'Sí, reenviar aviso',
                        })}>
                        <Send className="size-4" aria-hidden /> Reenviar aviso
                      </Button>
                      <Button variant="danger" className="flex-1 sm:flex-none" disabled={ocupado}
                        loading={busy === `${r.id}:revoke`}
                        onClick={() => setConfirmacion({
                          resultId: r.id, tipo: 'revoke', clave: `${r.id}:revoke`, peligro: true,
                          pregunta: `¿Revocar el acceso de ${nombrePaciente(r)} a este resultado? Ya no podrá abrirlo y el archivo se borrará del almacenamiento: para mandarlo otra vez habría que subirlo de nuevo.`,
                          confirmarLabel: 'Sí, revocar acceso',
                        })}>
                        <ShieldOff className="size-4" aria-hidden /> Revocar acceso
                      </Button>
                    </div>
                    {panelConfirmacion(r, ['resend', 'revoke'])}
                    </div>
                  )}

                  {r.status === 'revoked' && (
                    <p className="a-muted mt-3 flex items-center gap-2 text-xs">
                      <RotateCcw className="size-4 shrink-0" aria-hidden />
                      {esVencido(r)
                        ? 'La liga venció y el archivo se borró del almacenamiento. Para mandarlo otra vez hay que subirlo de nuevo.'
                        : r.fileDeleted
                          ? 'Acceso revocado y archivo borrado del almacenamiento. Para mandarlo otra vez hay que subirlo de nuevo.'
                          : 'Acceso revocado: la paciente ya no puede abrir este resultado. El borrado del archivo se reintenta automáticamente.'}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          )}
        </LoadState>
      </div>
    </div>
  );
}
