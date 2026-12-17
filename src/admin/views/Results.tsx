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
// - GET  /api/admin/results -> { results: ResultItem[] }
// - POST /api/admin/results (multipart: file, title?, patientName?,
//   patientId?) — el helper JSON no manda FormData, así que va con fetch
//   directo same-origin; el ?tenantId= de la URL solo se propaga para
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
import { CheckCircle2, Eye, FileUp, RotateCcw, Send, ShieldOff, UserCheck } from 'lucide-react';
import { Alert, Badge, Button, Input, Label } from '../../components';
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

async function subirResultado(form: FormData): Promise<void> {
  await apiPost('/api/admin/results', form);
}

/** Vencido = revocado por el barrido con la fecha de vencimiento ya
 *  pasada (revocar a mano limpia esa fecha en el servidor). */
function esVencido(r: ResultItem): boolean {
  return r.status === 'revoked' && Boolean(r.tokenExpiresAt)
    && Date.parse(String(r.tokenExpiresAt)) <= Date.now();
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
    () => apiGet<{ results: ResultItem[] }>('/api/admin/results'));
  const results = Array.isArray(data?.results) ? data.results : [];

  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [patientName, setPatientName] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // Acción en curso por resultado («id:approve», «id:match:patientId»…):
  // deshabilita solo los botones de esa tarjeta.
  const [busy, setBusy] = useState<string | null>(null);

  async function onUpload(e: React.FormEvent) {
    e.preventDefault();
    setUploadError(null);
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
      await subirResultado(form);
      setFile(null); setTitle(''); setPatientName('');
      if (fileRef.current) fileRef.current.value = '';
      toast('Resultado subido. Revisa que la paciente sea la correcta antes de aprobarlo.');
      void reload();
    } catch (err) {
      setUploadError(errMsg(err));
    } finally {
      setUploading(false);
    }
  }

  async function accion(clave: string, fn: () => Promise<unknown>, exito: string) {
    if (busy) return;
    setBusy(clave);
    try {
      await fn();
      toast(exito);
      void reload();
    } catch (err) {
      toast(`No se pudo completar la acción: ${errMsg(err)}`, false);
      void reload(); // el estado real manda: puede haber cambiado en servidor
    } finally {
      setBusy(null);
    }
  }

  const nombrePaciente = (r: ResultItem) => r.patientName?.trim() || 'la paciente';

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
              onChange={(e) => { setFile(e.target.files?.[0] ?? null); setUploadError(null); }} />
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
      <div className="mt-4">
        <LoadState
          loading={loading} error={error} refreshing={refreshing} hasData={data !== null}
          empty={data !== null && results.length === 0}
          emptyTitle="Todavía no hay resultados"
          emptyDesc="Cuando subas el primer archivo aparecerá aquí para confirmar la paciente y aprobar el envío."
          loadingLabel="Cargando resultados…"
          onRetry={() => void reload()}
        >
          <ul className="grid gap-4">
            {results.map((r) => {
              const candidates = Array.isArray(r.candidates) ? r.candidates : [];
              const puedeElegir = candidates.length > 0
                && r.status !== 'approved' && r.status !== 'revoked';
              const ocupado = busy !== null && busy.startsWith(`${r.id}:`);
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
                                onClick={() => {
                                  if (!window.confirm(`¿Confirmas que este resultado es de ${c.fullName}?`)) return;
                                  void accion(`${r.id}:match:${c.id}`,
                                    () => apiPost(`/api/admin/results/${encodeURIComponent(r.id)}/match`, { patientId: c.id }),
                                    'Paciente confirmada para este resultado.');
                                }}>
                                <UserCheck className="size-4" aria-hidden /> Es esta paciente
                              </Button>
                            )}
                          </li>
                        ))}
                      </ul>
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
                      envío desde su cuenta. Administración no puede abrir el archivo.
                      Administración no puede aprobar resultados.
                    </p>
                  )}
                  {r.status === 'pending_approval' && puedeAprobar && (
                    <div className="mt-4">
                      <Button className="w-full sm:w-auto" disabled={ocupado || !r.patientId} title={!r.patientId?'Primero confirma a qué paciente pertenece':ocupado?'Espera a que termine la acción en curso':undefined}
                        loading={busy === `${r.id}:approve`}
                        onClick={() => {
                          if (!window.confirm(`¿Ya revisaste la vista previa? ¿Aprobar el envío de este resultado a ${nombrePaciente(r)}? La liga permite hasta 5 descargas y vence en 30 días.`)) return;
                          void accion(`${r.id}:approve`,
                            () => apiPost(`/api/admin/results/${encodeURIComponent(r.id)}/approve`),
                            'Resultado aprobado.');
                        }}>
                        <CheckCircle2 className="size-5" aria-hidden /> Aprobar envío
                      </Button>
                      {!r.patientId && (
                        <p className="a-muted mt-2 text-xs">
                          Primero confirma a qué paciente pertenece; sin eso no se puede aprobar.
                        </p>
                      )}
                    </div>
                  )}

                  {r.status === 'approved' && (
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button variant="outline" className="flex-1 sm:flex-none" disabled={ocupado}
                        loading={busy === `${r.id}:resend`}
                        onClick={() => {
                          if (!window.confirm('¿Reenviar el acceso? La liga y el código anteriores dejan de servir y el contador de descargas empieza de nuevo.')) return;
                          void accion(`${r.id}:resend`,
                            () => apiPost(`/api/admin/results/${encodeURIComponent(r.id)}/resend`),
                            'Aviso reenviado a la paciente.');
                        }}>
                        <Send className="size-4" aria-hidden /> Reenviar aviso
                      </Button>
                      <Button variant="danger" className="flex-1 sm:flex-none" disabled={ocupado}
                        loading={busy === `${r.id}:revoke`}
                        onClick={() => {
                          if (!window.confirm(`¿Revocar el acceso de ${nombrePaciente(r)} a este resultado? Ya no podrá abrirlo y el archivo se borrará del almacenamiento: para mandarlo otra vez habría que subirlo de nuevo.`)) return;
                          void accion(`${r.id}:revoke`,
                            () => apiPost(`/api/admin/results/${encodeURIComponent(r.id)}/revoke`),
                            'Acceso revocado y archivo borrado.');
                        }}>
                        <ShieldOff className="size-4" aria-hidden /> Revocar acceso
                      </Button>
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
        </LoadState>
      </div>
    </div>
  );
}
