/**
 * Portal privado de resultados (2026-12-17; hardening P0 mismo día).
 * Doctora/lab sube archivo -> empareja paciente -> la doctora ve vista
 * previa autenticada y aprueba -> liga (token en fragmento) + código
 * 6 dígitos. Si correo y Messenger (en ventana 24 h) están disponibles
 * van SEPARADOS (liga por correo, código por Messenger); con un solo
 * canal utilizable van juntos en ese canal o la paciente no podría
 * entrar. Inés solo avisa que está listo; jamás interpreta ni dice si
 * está bien/mal. Archivo en R2 privado; token/código solo hashes en D1.
 * Descargas: máx. 5 por liga emitida y 3 por ventana de 15 min.
 * Revocar/vencer borra el objeto de R2 (cron reintenta si falla).
 * JPG/PNG se guardan sin metadatos EXIF/texto; el PDF va tal cual
 * (quitar su metadata interna sin librería podría corromperlo).
 */
import { Hono, type Context } from 'hono';
import { requireAuth, requireRole, tenantScope } from '../auth/middleware';
import { isWithin24hWindow } from '../integrations/messenger';
import { loadMessengerProvider, sendMessengerViaTransport } from '../integrations/messenger-transport';
import { sendEmail } from '../integrations/resend';
import type { IntegrationEnv } from '../integrations/types';
import { audit, bytesToBase64Url, clientIp, id, nowIso, sha256hex } from '../lib/db';
import { checkRateLimit } from '../lib/ratelimit';
import type { AppEnv } from '../lib/types';
import {
  patientNameForDisplay,
  validatePatientFullName,
} from '../lib/patient-name';

type Ctx = Context<AppEnv>;
type Row = Record<string, unknown>;
const MAX_BYTES = 15 * 1024 * 1024;
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Descargas por liga emitida; reenviar emite liga nueva y reinicia. */
export const RESULT_DOWNLOAD_LIMIT = 5;
/** Ráfaga: descargas exitosas por resultado en la ventana corta. */
export const RESULT_DOWNLOAD_BURST_LIMIT = 3;
export const RESULT_DOWNLOAD_BURST_WINDOW_MS = 15 * 60 * 1000;
const DELETED_KEY_PREFIX = 'deleted:';
const STOP = new Set(['resultado','resultados','papanicolaou','pap','estudio','laboratorio','lab','pdf','jpg','jpeg','png','img','scan','final','copia','de','del','la','el','para']);

export function normalizePatientName(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[^a-z0-9ñ ]+/g, ' ')
    .split(/\s+/).filter((w) => w && !STOP.has(w) && !/^\d+$/.test(w)).join(' ').trim();
}
export interface MatchPatient { id: string; full_name: string; email?: string | null }
export function matchPatientsByName(name: string, patients: MatchPatient[]) {
  const wanted = normalizePatientName(name);
  if (!wanted) return { matchStatus: 'unmatched' as const, patient: null, candidates: [] as MatchPatient[] };
  const validPatients = patients.filter((p) => validatePatientFullName(p.full_name));
  const exact = validPatients.filter((p) => normalizePatientName(p.full_name) === wanted);
  if (exact.length === 1) return { matchStatus: 'exact' as const, patient: exact[0], candidates: exact };
  if (exact.length > 1) return { matchStatus: 'ambiguous' as const, patient: null, candidates: exact };
  const wt = new Set(wanted.split(' '));
  const scored = validPatients.map((p) => {
    const pt = normalizePatientName(p.full_name).split(' ').filter(Boolean);
    const hits = pt.filter((t) => wt.has(t)).length;
    return { p, hits, ratio: pt.length ? hits / pt.length : 0 };
  }).filter((x) => x.hits >= 2 && x.ratio >= 0.66).sort((a, b) => b.ratio - a.ratio || b.hits - a.hits);
  const candidates = scored.slice(0, 8).map((x) => x.p);
  return { matchStatus: candidates.length ? 'ambiguous' as const : 'unmatched' as const, patient: null, candidates };
}
export function validateResultFile(bytes: Uint8Array, declared: string) {
  if (!bytes.length || bytes.length > MAX_BYTES) return null;
  const pdf = bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
  const jpg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const type = pdf ? 'application/pdf' : jpg ? 'image/jpeg' : png ? 'image/png' : null;
  if (!type) return null;
  if (declared && declared !== type && !(declared === 'image/jpg' && type === 'image/jpeg')) return null;
  return { contentType: type, ext: pdf ? 'pdf' : jpg ? 'jpg' : 'png' };
}
/**
 * Quita metadatos de imagen antes de guardar en R2: en JPG los segmentos
 * APP1-APP13/APP15 (EXIF con GPS/dispositivo, XMP, Photoshop…) y COM,
 * conservando APP0/APP14 (JFIF/Adobe, necesarios para decodificar) y el
 * escaneo intacto desde SOS; en PNG los chunks tEXt/iTXt/zTXt/eXIf/tIME
 * y cualquier basura tras IEND. Devuelve null si la estructura no se
 * puede recorrer con seguridad (fail-closed: no se guarda sin limpiar).
 * PDF: se devuelve tal cual; su metadata interna (autor/XMP) NO se
 * quita en este P0 porque reescribirlo sin librería puede corromperlo.
 */
export function stripResultFileMetadata(bytes: Uint8Array, contentType: string): Uint8Array | null {
  if (contentType === 'application/pdf') return bytes;
  if (contentType === 'image/jpeg') {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    const parts: Uint8Array[] = [bytes.subarray(0, 2)];
    let i = 2; let sawSof = false;
    while (i < bytes.length) {
      if (bytes[i] !== 0xff) return null;
      let j = i + 1;
      while (j < bytes.length && bytes[j] === 0xff) j++; // relleno
      if (j >= bytes.length) return null;
      const marker = bytes[j];
      if (marker === 0x00 || marker === 0xd8) return null;
      if (marker === 0xda) { // SOS: de aquí al final es el escaneo
        if (!sawSof) return null;
        parts.push(bytes.subarray(i));
        return concatBytes(parts);
      }
      if (marker === 0xd9) return null; // EOI sin escaneo: no es imagen útil
      if (marker >= 0xd0 && marker <= 0xd7 || marker === 0x01) { // RSTn/TEM sin longitud
        parts.push(bytes.subarray(i, j + 1)); i = j + 1; continue;
      }
      if (j + 3 > bytes.length) return null;
      const len = (bytes[j + 1] << 8) | bytes[j + 2];
      if (len < 2 || j + 1 + len > bytes.length) return null;
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) sawSof = true;
      const isApp = marker >= 0xe0 && marker <= 0xef;
      const keep = (!isApp && marker !== 0xfe) || marker === 0xe0 || marker === 0xee;
      if (keep) parts.push(bytes.subarray(i, j + 1 + len));
      i = j + 1 + len;
    }
    return null;
  }
  if (contentType === 'image/png') {
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (bytes.length < 8 || sig.some((b, k) => bytes[k] !== b)) return null;
    const drop = new Set(['tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME']);
    const parts: Uint8Array[] = [bytes.subarray(0, 8)];
    let i = 8; let sawIhdr = false; let sawIdat = false;
    while (i + 12 <= bytes.length) {
      const len = ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
      const type = String.fromCharCode(bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]);
      if (!/^[A-Za-z]{4}$/.test(type) || i + 12 + len > bytes.length) return null;
      if (!sawIhdr && type !== 'IHDR') return null;
      if (type === 'IHDR') sawIhdr = true;
      if (type === 'IDAT') sawIdat = true;
      if (!drop.has(type)) parts.push(bytes.subarray(i, i + 12 + len));
      i += 12 + len;
      if (type === 'IEND') return sawIhdr && sawIdat ? concatBytes(parts) : null;
    }
    return null;
  }
  return null;
}
function concatBytes(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
const NOTICE_TAIL = `La liga vence en 30 días y permite hasta ${RESULT_DOWNLOAD_LIMIT} descargas; si necesita otra, pida al consultorio que se la reenvíe. Si necesita que la doctora se lo explique, dígame y le ayudo a agendar.`;
/** Aviso combinado: solo cuando hay un único canal utilizable. */
export function resultNoticeText(link: string, code: string): string {
  return `Hola 😊 Soy Inés Carranza, secretaria de la doctora. Su resultado ya está listo en el portal privado.\n\n🔗 ${link}\n🔐 Código: ${code}\n\n${NOTICE_TAIL}`;
}
/** Canal correo cuando se separa: SOLO la liga, nunca el código. */
export function resultLinkNoticeText(link: string): string {
  return `Hola 😊 Soy Inés Carranza, secretaria de la doctora. Su resultado ya está listo en el portal privado.\n\n🔗 ${link}\n\nPor seguridad, el código de 6 dígitos se lo mandé por Messenger, en un mensaje aparte. Abra la liga y escriba ese código. ${NOTICE_TAIL}`;
}
/** Canal Messenger cuando se separa: SOLO el código, nunca la liga. */
export function resultCodeNoticeText(code: string): string {
  return `Hola 😊 Soy Inés Carranza, secretaria de la doctora. Su resultado ya está listo en el portal privado.\n\n🔐 Código: ${code}\n\nPor seguridad, la liga se la mandé por correo, en un mensaje aparte. Abra la liga y escriba este código. ${NOTICE_TAIL}`;
}
function headers(c: Ctx, nonce = '') {
  c.header('Cache-Control', 'no-store'); c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer'); c.header('X-Robots-Tag', 'noindex, nofollow');
  c.header('X-Frame-Options', 'DENY');
  if (nonce) c.header('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`);
}
function baseUrl(c: Ctx): string {
  const configured = typeof c.env.APP_BASE_URL === 'string' ? c.env.APP_BASE_URL.trim() : '';
  try { const u = new URL(configured || c.req.url); if (u.protocol === 'https:' || u.hostname === 'localhost') return u.origin; } catch { /* */ }
  return new URL(c.req.url).origin;
}
function maskEmail(email: unknown): string | null {
  if (typeof email !== 'string' || !email.includes('@')) return null;
  const [a, b] = email.split('@'); return `${a.slice(0, 2)}•••@${b}`;
}
async function tenantOf(c: Ctx): Promise<string | null> { return c.get('tenantId') ?? null; }
function genericFilename(contentType: unknown): string {
  return `resultado.${contentType === 'application/pdf' ? 'pdf' : contentType === 'image/png' ? 'png' : 'jpg'}`;
}
function isDeletedKey(key: unknown): boolean {
  return typeof key === 'string' && key.startsWith(DELETED_KEY_PREFIX);
}
/**
 * Borra el objeto de R2 y marca la fila (`r2_key='deleted:<clave>'`,
 * sin migración: la columna es NOT NULL UNIQUE y el marcador conserva
 * trazabilidad sin exponer la clave en la API). Idempotente: si el
 * borrado o el marcador fallan devuelve false y el cron reintenta
 * sobre filas revocadas/vencidas que aún no traen marcador.
 */
async function deleteResultObject(
  env: { DB: D1Database; MEDIA?: R2Bucket },
  row: Row,
): Promise<boolean> {
  const key = typeof row.r2_key === 'string' ? row.r2_key : '';
  if (!key || isDeletedKey(key)) return true;
  if (!env.MEDIA || typeof env.MEDIA.delete !== 'function') return false;
  try {
    await env.MEDIA.delete(key);
    await env.DB.prepare('UPDATE lab_results SET r2_key=?,updated_at=? WHERE id=? AND r2_key=?')
      .bind(`${DELETED_KEY_PREFIX}${key}`, nowIso(), row.id, key).run();
    return true;
  } catch { return false; }
}

export const resultsAdminRouter = new Hono<AppEnv>();
resultsAdminRouter.use('*', requireAuth, tenantScope, requireRole('clinic_admin', 'doctor'));
resultsAdminRouter.use('*', async (c, next) => { headers(c); await next(); headers(c); });

/** Tope de la lista del panel; se piden 101 para saber si hay más. */
export const RESULTS_LIST_LIMIT = 100;

resultsAdminRouter.get('/', async (c) => {
  const tenantId = await tenantOf(c); if (!tenantId) return c.json({ error: 'Falta consultorio', code: 'tenant_required' }, 400);
  // LIMIT 101 + recorte a 100: `truncated` dice la verdad (exactamente
  // 100 no es recorte) y el panel avisa que la búsqueda/filtro del
  // cliente solo revisan estos 100 más recientes, no todo el historial.
  const { results: fetched } = await c.env.DB.prepare(
    `SELECT r.*, p.full_name AS patient_name FROM lab_results r
     LEFT JOIN patients p ON p.id=r.patient_id AND p.tenant_id=r.tenant_id
     WHERE r.tenant_id=? ORDER BY r.created_at DESC, r.id DESC LIMIT ${RESULTS_LIST_LIMIT + 1}`).bind(tenantId).all<Row>();
  const truncated = fetched.length > RESULTS_LIST_LIMIT;
  const results = truncated ? fetched.slice(0, RESULTS_LIST_LIMIT) : fetched;
  const out = [];
  for (const r of results) {
    let candidates: unknown[] = [];
    try {
      const parsed = JSON.parse(String(r.candidate_ids_json || '[]')) as unknown;
      const ids = Array.isArray(parsed)
        ? [...new Set(parsed.filter((x): x is string => typeof x === 'string' && x.length > 0))]
        : [];
      // Candidatas también cuando ya hay patient_id (match exacto o
      // manual): antes de aprobar hay que poder corregir a otra
      // candidata sin re-subir el archivo. Ya aprobado/revocado no se
      // exponen: ahí ya no se puede re-emparejar.
      if (ids.length && (r.status === 'pending_match' || r.status === 'pending_approval')) {
        const ph = ids.map(() => '?').join(',');
        const rows = await c.env.DB.prepare(`SELECT id,full_name,email FROM patients WHERE tenant_id=? AND id IN (${ph})`)
          .bind(tenantId, ...ids).all<Row>();
        const byId = new Map(rows.results.map((p) => [String(p.id), p]));
        candidates = ids.flatMap((patientId) => {
          const p = byId.get(patientId);
          return p ? [{ id: p.id, fullName: patientNameForDisplay(p.full_name), emailMasked: maskEmail(p.email) }] : [];
        });
      }
    } catch { candidates = []; }
    out.push({
      id: r.id, title: r.title, patientId: r.patient_id,
      patientName: r.patient_name == null ? null : patientNameForDisplay(r.patient_name),
      status: r.status, matchStatus: r.match_status, originalFilename: r.original_filename,
      contentType: r.content_type, sizeBytes: r.size_bytes, createdAt: r.created_at,
      approvedAt: r.approved_at, notifiedAt: r.notified_at, viewedAt: r.viewed_at,
      downloadCount: r.download_count, tokenExpiresAt: r.token_expires_at, candidates,
      // Metadatos seguros para decidir/verificar: huella corta del
      // archivo guardado, si ya se borró de R2 y descargas restantes
      // de la liga vigente. Nunca clave R2 ni hashes de acceso.
      sha256Short: typeof r.sha256 === 'string' ? r.sha256.slice(0, 12) : null,
      fileDeleted: isDeletedKey(r.r2_key),
      downloadLimit: RESULT_DOWNLOAD_LIMIT,
      downloadsRemaining: r.status === 'approved'
        ? Math.max(0, RESULT_DOWNLOAD_LIMIT - Number(r.download_count ?? 0)) : null,
    });
  }
  return c.json({ results: out, truncated, limit: RESULTS_LIST_LIMIT });
});

resultsAdminRouter.post('/', async (c) => {
  const tenantId = await tenantOf(c); if (!tenantId) return c.json({ error: 'Falta consultorio', code: 'tenant_required' }, 400);
  const len = Number(c.req.header('Content-Length') ?? 0);
  if (len > MAX_BYTES + 1024 * 1024) return c.json({ error: 'Archivo demasiado grande (máx. 15 MB)', code: 'too_large' }, 413);
  let form: FormData;
  try { form = await c.req.formData(); } catch { return c.json({ error: 'Subida inválida', code: 'invalid_upload' }, 400); }
  const file = form.get('file');
  if (!(file instanceof File)) return c.json({ error: 'Falta el archivo', code: 'file_required' }, 400);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const valid = validateResultFile(bytes, file.type);
  if (!valid) return c.json({ error: 'Solo PDF, JPG o PNG válido de hasta 15 MB', code: 'invalid_file' }, 415);
  // Lo que se guarda/sirve es la versión sin metadatos de imagen
  // (EXIF/texto fuera); estructura irreconocible = no se guarda.
  const stored = stripResultFileMetadata(bytes, valid.contentType);
  if (!stored || !stored.length) return c.json({ error: 'El archivo de imagen está dañado o no se pudo limpiar de metadatos', code: 'invalid_file' }, 415);
  const title = String(form.get('title') ?? 'Resultado').trim().slice(0, 120) || 'Resultado';
  const patientIdInput = String(form.get('patientId') ?? '').trim();
  const nameHint = String(form.get('patientName') ?? '').trim() || file.name;
  let patient: MatchPatient | null = null; let matchStatus = 'unmatched'; let candidates: MatchPatient[] = [];
  if (patientIdInput) {
    patient = await c.env.DB.prepare('SELECT id,full_name,email FROM patients WHERE tenant_id=? AND id=? AND is_active=1')
      .bind(tenantId, patientIdInput).first<MatchPatient>();
    if (!patient) return c.json({ error: 'Paciente no encontrada', code: 'patient_not_found' }, 404);
    matchStatus = 'manual'; candidates = [patient];
  } else {
    const rows = await c.env.DB.prepare('SELECT id,full_name,email FROM patients WHERE tenant_id=? AND is_active=1 LIMIT 2000')
      .bind(tenantId).all<MatchPatient>();
    const m = matchPatientsByName(nameHint, rows.results);
    patient = m.patient; matchStatus = m.matchStatus; candidates = m.candidates;
  }
  const resultId = id(); const key = `results/${tenantId}/${resultId}.${valid.ext}`;
  const fileSha256 = await sha256hex(stored);
  // Metadatos R2 mínimos y sin paciente: solo ids internos, tipo,
  // nombre genérico y no-store por si el bucket se expusiera por error.
  await c.env.MEDIA.put(key, stored, {
    httpMetadata: {
      contentType: valid.contentType,
      contentDisposition: `inline; filename="${genericFilename(valid.contentType)}"`,
      cacheControl: 'private, no-store',
    },
    customMetadata: { tenantId, resultId },
  });
  try {
    await c.env.DB.prepare(`INSERT INTO lab_results
      (id,tenant_id,patient_id,title,original_filename,content_type,size_bytes,sha256,r2_key,status,match_status,candidate_ids_json,uploaded_by_user_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(resultId, tenantId, patient?.id ?? null, title, file.name.slice(0, 255), valid.contentType,
        stored.length, fileSha256, key, patient ? 'pending_approval' : 'pending_match',
        matchStatus, JSON.stringify(candidates.map((p) => p.id)), c.get('user').id).run();
  } catch (e) { await c.env.MEDIA.delete(key).catch(() => {}); throw e; }
  // Aviso de duplicado por huella: mismo SHA-256 ya vivo en ESTE
  // consultorio (pendiente o aprobado). No bloquea la subida — puede
  // ser un reenvío legítimo — pero el panel debe avisar antes de que
  // se apruebe dos veces el mismo archivo. Revocado/vencido no cuenta:
  // ahí el archivo se borró y volver a subirlo es el flujo esperado.
  // Se consulta DESPUÉS de insertar (excluyendo esta fila) para que dos
  // subidas simultáneas del mismo archivo también se vean entre sí.
  // Solo conteo/estado/fecha del más reciente: ni paciente ni título
  // del anterior viajan en la respuesta.
  const dupRows = await c.env.DB.prepare(
    `SELECT status, created_at FROM lab_results
     WHERE tenant_id=? AND sha256=? AND id<>? AND status<>'revoked'
       AND r2_key NOT LIKE 'deleted:%'
     ORDER BY created_at DESC, id DESC`,
  ).bind(tenantId, fileSha256, resultId).all<Row>();
  const duplicateSha256 = dupRows.results.length
    ? {
        count: dupRows.results.length,
        existingStatus: String(dupRows.results[0].status ?? ''),
        existingCreatedAt: typeof dupRows.results[0].created_at === 'string'
          ? dupRows.results[0].created_at : null,
      }
    : null;
  await audit(c.env.DB, { tenantId, userId: c.get('user').id, action: 'result.uploaded', entityType: 'lab_result', entityId: resultId, metadata: { match_status: matchStatus, file_type: valid.contentType, metadata_stripped: stored.length !== bytes.length, duplicate_sha256_count: duplicateSha256?.count ?? 0 }, ip: clientIp(c.req.raw) });
  return c.json({ result: { id: resultId, status: patient ? 'pending_approval' : 'pending_match', matchStatus, patientId: patient?.id ?? null, duplicateSha256, candidates: candidates.map((p) => ({ id: p.id, fullName: patientNameForDisplay(p.full_name), emailMasked: maskEmail(p.email) })) } }, 201);
});

/**
 * Vista previa ANTES de aprobar: solo la doctora (superadmin pasa como
 * rol máximo), sesión + tenant de la sesión, solo estados pendientes.
 * Administración sube/empareja pero no abre el archivo clínico, y una
 * vez aprobado/revocado este endpoint ya no sirve el archivo (la
 * paciente usa su liga; revocado además ya se borró de R2). Nombre
 * genérico, no-store/noindex vía headers() y auditoría sin contenido.
 */
resultsAdminRouter.get('/:id/file', requireRole('doctor'), async (c) => {
  const tenantId = await tenantOf(c); if (!tenantId) return c.json({ error: 'Falta consultorio', code: 'tenant_required' }, 400);
  const row = await c.env.DB.prepare(
    'SELECT id,status,content_type,r2_key FROM lab_results WHERE id=? AND tenant_id=?',
  ).bind(c.req.param('id'), tenantId).first<Row>();
  if (!row) return c.json({ error: 'Resultado no encontrado', code: 'not_found' }, 404);
  if (row.status !== 'pending_match' && row.status !== 'pending_approval') {
    return c.json({ error: 'La vista previa solo está disponible antes de aprobar', code: 'preview_unavailable' }, 409);
  }
  if (isDeletedKey(row.r2_key) || !c.env.MEDIA || typeof c.env.MEDIA.get !== 'function') {
    return c.json({ error: 'Archivo no disponible', code: 'file_unavailable' }, 410);
  }
  const obj = await c.env.MEDIA.get(String(row.r2_key));
  if (!obj) return c.json({ error: 'Archivo no disponible', code: 'file_unavailable' }, 410);
  await audit(c.env.DB, { tenantId, userId: c.get('user').id, action: 'result.previewed', entityType: 'lab_result', entityId: String(row.id), metadata: { status: String(row.status), file_type: String(row.content_type) }, ip: clientIp(c.req.raw) });
  headers(c);
  c.header('Content-Type', String(row.content_type));
  c.header('Content-Disposition', `inline; filename="${genericFilename(row.content_type)}"`);
  if (typeof obj.size === 'number' && obj.size > 0) c.header('Content-Length', String(obj.size));
  return c.body(obj.body);
});

resultsAdminRouter.post('/:id/match', async (c) => {
  const tenantId = await tenantOf(c); if (!tenantId) return c.json({ error: 'Falta consultorio' }, 400);
  const body = await c.req.json().catch(() => ({})) as Row;
  const patientId = String(body.patientId ?? '').trim();
  const patient = await c.env.DB.prepare('SELECT id FROM patients WHERE tenant_id=? AND id=? AND is_active=1').bind(tenantId, patientId).first();
  if (!patient) return c.json({ error: 'Paciente no encontrada', code: 'patient_not_found' }, 404);
  const upd = await c.env.DB.prepare(`UPDATE lab_results SET patient_id=?,status='pending_approval',match_status='manual',updated_at=?
    WHERE id=? AND tenant_id=? AND status IN ('pending_match','pending_approval')`)
    .bind(patientId, nowIso(), c.req.param('id'), tenantId).run();
  if (!upd.meta.changes) return c.json({ error: 'Resultado no disponible para emparejar', code: 'not_matchable' }, 409);
  await audit(c.env.DB, { tenantId, userId: c.get('user').id, action: 'result.matched', entityType: 'lab_result', entityId: c.req.param('id'), ip: clientIp(c.req.raw) });
  return c.json({ ok: true, status: 'pending_approval' });
});

export interface IssueResultAccessResult {
  ok: boolean;
  httpStatus: number;
  error?: string;
  code?: string;
  notified: boolean;
  channelSplit: boolean;
  deliveryFallback: boolean;
  emailStatus: string;
  messengerStatus: string;
  expiresAt: string | null;
}

/**
 * Núcleo de emisión de acceso (aprobar o reenviar): genera token +
 * código nuevos (la liga anterior muere), los guarda SOLO como hashes
 * y avisa por los canales de la paciente con la separación del portal.
 * Lo usan las rutas del panel (con sesión de usuaria) y la consulta de
 * Inés por Messenger (sin sesión: userId null, source 'ines_inquiry'),
 * para que el acceso se entregue siempre por el mismo mecanismo.
 * Jamás abre ni interpreta el archivo.
 */
export async function issueResultAccess(
  env: IntegrationEnv & { MEDIA?: R2Bucket },
  opts: {
    tenantId: string;
    resultId: string;
    approve: boolean;
    userId: string | null;
    baseUrl: string;
    ip?: string | null;
    auditSource?: string;
  },
): Promise<IssueResultAccessResult> {
  const { tenantId, resultId, approve } = opts;
  const fail = (httpStatus: number, error: string, code: string): IssueResultAccessResult => ({
    ok: false, httpStatus, error, code, notified: false, channelSplit: false,
    deliveryFallback: false, emailStatus: 'skipped', messengerStatus: 'skipped', expiresAt: null,
  });
  const row = await env.DB.prepare(
    `SELECT r.*,p.full_name,p.email,p.messenger_psid FROM lab_results r
     JOIN patients p ON p.id=r.patient_id AND p.tenant_id=r.tenant_id
     WHERE r.id=? AND r.tenant_id=?`).bind(resultId, tenantId).first<Row>();
  if (!row) return fail(409, 'Resultado sin paciente emparejada', 'not_matched');
  if (!validatePatientFullName(row.full_name)) return fail(409, 'Corrige primero el nombre completo de la paciente en su ficha.', 'patient_name_pending');
  if (approve && row.status !== 'pending_approval') return fail(409, 'Solo se aprueba un resultado pendiente', 'not_pending');
  if (!approve && row.status !== 'approved') return fail(409, 'Solo se reenvía un resultado aprobado', 'not_approved');
  if (isDeletedKey(row.r2_key)) return fail(410, 'El archivo ya se borró; hay que subirlo de nuevo', 'file_deleted');
  const tokenBytes = new Uint8Array(32); crypto.getRandomValues(tokenBytes);
  const token = bytesToBase64Url(tokenBytes);
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
  const tokenHash = await sha256hex(token);
  const now = nowIso(); const expires = new Date(Date.now() + TOKEN_TTL_MS).toISOString();
  // notified_at se limpia al emitir la liga nueva: solo vuelve si ESTE
  // aviso sale (abajo). Si no, la tarjeta/toast no deben decir
  // «avisado» con la fecha de una liga anterior ya invalidada, y el
  // recordatorio de 3 días no corre sobre un aviso nunca entregado.
  const upd = await env.DB.prepare(`UPDATE lab_results SET status='approved',
      approved_by_user_id=CASE WHEN ? THEN ? ELSE approved_by_user_id END,
      approved_at=CASE WHEN ? THEN ? ELSE approved_at END,
      access_token_hash=?,access_code_hash=?,token_expires_at=?,failed_code_attempts=0,locked_until=NULL,
      download_count=0,reminder_sent_at=NULL,notified_at=NULL,updated_at=?
    WHERE id=? AND tenant_id=? AND status=?`)
    .bind(approve ? 1 : 0, opts.userId, approve ? 1 : 0, now, tokenHash,
      await sha256hex(`${resultId}:${code}:${tokenHash}`), expires, now, resultId, tenantId, row.status).run();
  if (!upd.meta.changes) return fail(409, 'El resultado cambió; actualice la lista', 'conflict');
  const link = `${opts.baseUrl}/resultados#token=${encodeURIComponent(token)}`;
  const email = typeof row.email === 'string' && row.email.includes('@') ? row.email : null;
  const psid = typeof row.messenger_psid === 'string' && row.messenger_psid ? row.messenger_psid : null;
  let lastInboundAt: string | null = null;
  if (psid) {
    const last = await env.DB.prepare(
      `SELECT MAX(m.created_at) AS at FROM messages m JOIN conversations cv ON cv.id=m.conversation_id
       WHERE m.tenant_id=? AND cv.external_id=? AND m.direction='inbound'`).bind(tenantId, psid).first<Row>();
    lastInboundAt = typeof last?.at === 'string' ? last.at : null;
  }
  const keyBase = `result-${resultId}-${tokenHash.slice(0, 16)}`;
  const sendMail = (text: string, suffix: string) => email
    ? sendEmail(env, { to: email, subject: 'Su resultado está listo · Recepcion Medica', text, idempotencyKey: `${keyBase}-${suffix}` })
    : Promise.resolve({ status: 'skipped' as const });
  const sendMsg = async (text: string, suffix: string) => {
    if (!psid) return { status: 'skipped' as const };
    const provider = await loadMessengerProvider(env, tenantId, psid);
    return sendMessengerViaTransport(env, {
      tenantId, transport: provider.active, psid, text, lastInboundAt,
      idempotencyKey: `${keyBase}-${suffix}`,
    });
  };
  // Separación de canales solo si AMBOS son utilizables de verdad:
  // correo presente y Messenger dentro de su ventana de 24 h. Fuera de
  // ventana el código por Messenger no llegaría y la paciente quedaría
  // con liga sin código; con un solo canal, liga+código van juntos ahí.
  const canSplit = Boolean(email && psid && isWithin24hWindow(lastInboundAt));
  let emailStatus = 'skipped'; let messengerStatus = 'skipped';
  let channelSplit = false; let deliveryFallback = false; let notified = false;
  if (canSplit) {
    emailStatus = (await sendMail(resultLinkNoticeText(link), 'link')).status;
    if (emailStatus === 'sent') {
      messengerStatus = (await sendMsg(resultCodeNoticeText(code), 'code')).status;
      if (messengerStatus === 'sent') {
        channelSplit = true; notified = true;
      } else {
        // La liga ya salió por correo y el código no llegó por
        // Messenger: se rescata el acceso mandando el código por
        // correo (se pierde la separación, no el acceso). Sin este
        // rescate no se marca notificado: el panel debe reenviar.
        deliveryFallback = true;
        const rescue = await sendMail(resultCodeNoticeText(code), 'code-fallback');
        if (rescue.status === 'sent') notified = true;
        else emailStatus = rescue.status;
      }
    } else {
      // El correo no salió: aviso combinado por Messenger para no
      // dejar a la paciente sin acceso.
      deliveryFallback = true;
      messengerStatus = (await sendMsg(resultNoticeText(link, code), 'combined-fallback')).status;
      notified = messengerStatus === 'sent';
    }
  } else {
    const text = resultNoticeText(link, code);
    if (email) emailStatus = (await sendMail(text, 'combined')).status;
    if (psid) messengerStatus = (await sendMsg(text, 'combined')).status;
    notified = emailStatus === 'sent' || messengerStatus === 'sent';
  }
  if (notified) await env.DB.prepare('UPDATE lab_results SET notified_at=?,updated_at=? WHERE id=?').bind(nowIso(), nowIso(), resultId).run();
  await audit(env.DB, { tenantId, userId: opts.userId, action: approve ? 'result.approved' : 'result.resent', entityType: 'lab_result', entityId: resultId, metadata: { messenger_status: messengerStatus, channel_split: channelSplit, delivery_fallback: deliveryFallback, notified, ...(opts.auditSource ? { source: opts.auditSource } : {}) }, ip: opts.ip ?? undefined });
  return {
    ok: true, httpStatus: 200, notified, channelSplit, deliveryFallback,
    emailStatus, messengerStatus, expiresAt: expires,
  };
}

async function issueAndNotify(c: Ctx, tenantId: string, resultId: string, approve: boolean) {
  const r = await issueResultAccess(c.env as IntegrationEnv & { MEDIA?: R2Bucket }, {
    tenantId, resultId, approve,
    userId: c.get('user').id,
    baseUrl: baseUrl(c),
    ip: clientIp(c.req.raw),
  });
  if (!r.ok) return c.json({ error: r.error, code: r.code }, r.httpStatus as 409);
  return c.json({ ok: true, status: 'approved', notified: r.notified, channelSplit: r.channelSplit, deliveryFallback: r.deliveryFallback, email: { status: r.emailStatus }, messenger: { status: r.messengerStatus }, expiresAt: r.expiresAt, downloadLimit: RESULT_DOWNLOAD_LIMIT });
}
resultsAdminRouter.post('/:id/approve', requireRole('doctor'), async (c) => {
  const tenantId = await tenantOf(c); if (!tenantId) return c.json({ error: 'Falta consultorio' }, 400);
  return issueAndNotify(c, tenantId, c.req.param('id'), true);
});
resultsAdminRouter.post('/:id/resend', requireRole('doctor', 'clinic_admin'), async (c) => {
  const tenantId = await tenantOf(c); if (!tenantId) return c.json({ error: 'Falta consultorio' }, 400);
  return issueAndNotify(c, tenantId, c.req.param('id'), false);
});
resultsAdminRouter.post('/:id/revoke', requireRole('doctor', 'clinic_admin'), async (c) => {
  const tenantId = await tenantOf(c); if (!tenantId) return c.json({ error: 'Falta consultorio' }, 400);
  const row = await c.env.DB.prepare('SELECT id,r2_key FROM lab_results WHERE id=? AND tenant_id=? AND status=?')
    .bind(c.req.param('id'), tenantId, 'approved').first<Row>();
  if (!row) return c.json({ error: 'Resultado no aprobado', code: 'not_approved' }, 409);
  // Primero se corta el acceso (hashes fuera); después se borra el
  // objeto de R2. Si R2 falla, el acceso ya murió y el cron reintenta
  // el borrado sobre la fila revocada sin marcador.
  const upd = await c.env.DB.prepare(`UPDATE lab_results SET status='revoked',access_token_hash=NULL,access_code_hash=NULL,token_expires_at=NULL,updated_at=?
    WHERE id=? AND tenant_id=? AND status='approved'`).bind(nowIso(), c.req.param('id'), tenantId).run();
  if (!upd.meta.changes) return c.json({ error: 'Resultado no aprobado', code: 'not_approved' }, 409);
  const fileDeleted = await deleteResultObject(c.env, row);
  await audit(c.env.DB, { tenantId, userId: c.get('user').id, action: 'result.revoked', entityType: 'lab_result', entityId: c.req.param('id'), metadata: { file_deleted: fileDeleted }, ip: clientIp(c.req.raw) });
  return c.json({ ok: true, status: 'revoked', fileDeleted });
});

export async function resultsPage(c: Ctx): Promise<Response> {
  const nonceBytes = new Uint8Array(18); crypto.getRandomValues(nonceBytes);
  const nonce = bytesToBase64Url(nonceBytes); headers(c, nonce);
  c.header('Content-Type', 'text/html; charset=utf-8');
  return c.body(`<!doctype html><html lang="es-MX"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Su resultado · Recepcion Medica</title><style>body{font-family:system-ui,sans-serif;color:#2b2320;background:#fdfaf7;margin:0;line-height:1.55}main{max-width:520px;margin:0 auto;padding:2.5rem 1.25rem}input{display:block;width:100%;box-sizing:border-box;margin-top:.35rem;padding:.8rem;border:1px solid #d8c8c2;border-radius:10px;font-size:1.2rem;letter-spacing:.2em}button{margin-top:1.2rem;width:100%;padding:.9rem;border:0;border-radius:10px;background:#8a4b58;color:#fff;font-weight:700}button:disabled{opacity:.6;cursor:wait}.note{color:#6b5d58}.error{color:#9b2c2c;font-weight:600}</style></head><body><main><h1>Su resultado privado</h1><p>Escriba el código de 6 dígitos que le llegó por correo o Messenger (puede venir en un mensaje aparte de la liga). La liga permite hasta ${RESULT_DOWNLOAD_LIMIT} descargas. Inés no interpreta resultados; si necesita explicación, la doctora puede ayudarle en consulta.</p><form id="f"><label>Código<input id="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label><button id="b" type="submit">Ver mi resultado</button></form><p id="m" role="status"></p></main><script nonce="${nonce}">const token=new URLSearchParams(location.hash.slice(1)).get('token')||'';history.replaceState(null,'',location.pathname);const f=document.getElementById('f'),m=document.getElementById('m'),b=document.getElementById('b');f.addEventListener('submit',async e=>{e.preventDefault();if(b.disabled)return;const code=document.getElementById('code').value.trim();b.disabled=true;m.className='note';m.textContent='Verificando…';try{const r=await fetch('/api/results/download',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,code})});if(!r.ok){const d=await r.json().catch(()=>({}));throw new Error(d.error||'No se pudo abrir.')}const blob=await r.blob();const url=URL.createObjectURL(blob);m.className='note';m.innerHTML='Resultado verificado. <a href="'+url+'" target="_blank" rel="noopener">Abrir archivo</a>';window.open(url,'_blank','noopener')}catch(err){b.disabled=false;m.className='error';m.textContent=err.message}})</script></body></html>`);
}

async function verifyAccess(c: Ctx): Promise<{ error: Response } | { row: Row; ip: string }> {
  headers(c);
  const ip = clientIp(c.req.raw);
  const rate = await checkRateLimit(c.env.DB, `result-access:${ip}`, 20, 15 * 60);
  if (!rate.allowed) return { error: c.json({ error: 'Demasiados intentos. Espere unos minutos.', code: 'rate_limited' }, 429) };
  const body = await c.req.json().catch(() => ({})) as Row;
  const token = String(body.token ?? '').trim(); const code = String(body.code ?? '').trim();
  if (!/^[A-Za-z0-9_-]{40,80}$/.test(token) || !/^\d{6}$/.test(code)) return { error: c.json({ error: 'Liga o código inválidos', code: 'invalid_access' }, 400) };
  const row = await c.env.DB.prepare('SELECT * FROM lab_results WHERE access_token_hash=?').bind(await sha256hex(token)).first<Row>();
  const now = nowIso();
  if (!row || row.status !== 'approved' || !row.token_expires_at || String(row.token_expires_at) <= now) {
    return { error: c.json({ error: 'La liga venció o fue revocada. Pida una nueva al consultorio.', code: 'access_unavailable' }, 410) };
  }
  if (row.locked_until && String(row.locked_until) > now) return { error: c.json({ error: 'Acceso bloqueado unos minutos por intentos fallidos.', code: 'locked' }, 429) };
  const expected = await sha256hex(`${row.id}:${code}:${row.access_token_hash}`);
  if (expected !== row.access_code_hash) {
    const attempts = Number(row.failed_code_attempts ?? 0) + 1;
    const locked = attempts >= 5 ? new Date(Date.now() + 15 * 60_000).toISOString() : null;
    await c.env.DB.batch([
      c.env.DB.prepare('UPDATE lab_results SET failed_code_attempts=?,locked_until=?,updated_at=? WHERE id=?').bind(locked ? 0 : attempts, locked, now, row.id),
      c.env.DB.prepare('INSERT INTO lab_result_access_logs (id,tenant_id,result_id,action,ip_hash) VALUES (?,?,?,?,?)').bind(id(), row.tenant_id, row.id, locked ? 'locked' : 'failed_code', await sha256hex(ip)),
    ]);
    return { error: c.json({ error: 'Código incorrecto', code: 'invalid_code' }, 401) };
  }
  return { row, ip };
}
export async function resultsAccess(c: Ctx): Promise<Response> {
  const v = await verifyAccess(c); if ('error' in v) return v.error;
  const remaining = Math.max(0, RESULT_DOWNLOAD_LIMIT - Number(v.row.download_count ?? 0));
  if (remaining <= 0) {
    return c.json({ error: 'Esta liga ya alcanzó su límite de descargas. Pida al consultorio que le reenvíe el acceso.', code: 'download_limit' }, 429);
  }
  return c.json({ ok: true, title: v.row.title, contentType: v.row.content_type, expiresAt: v.row.token_expires_at, downloadLimit: RESULT_DOWNLOAD_LIMIT, downloadsRemaining: remaining });
}
export async function resultsDownload(c: Ctx): Promise<Response> {
  const v = await verifyAccess(c); if ('error' in v) return v.error;
  if (isDeletedKey(v.row.r2_key) || !c.env.MEDIA || typeof c.env.MEDIA.get !== 'function') {
    return c.json({ error: 'Archivo no disponible', code: 'file_unavailable' }, 404);
  }
  // Ventana corta por resultado (no solo por IP): máx. 3 descargas
  // exitosas en 15 min, contadas en el log de accesos.
  const since = new Date(Date.now() - RESULT_DOWNLOAD_BURST_WINDOW_MS).toISOString();
  const burst = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM lab_result_access_logs
     WHERE result_id=? AND action='download' AND created_at>?`,
  ).bind(v.row.id, since).first<Row>();
  if (Number(burst?.n ?? 0) >= RESULT_DOWNLOAD_BURST_LIMIT) {
    const oldest = typeof burst?.oldest === 'string' ? Date.parse(burst.oldest) : NaN;
    const retry = Number.isFinite(oldest)
      ? Math.max(1, Math.ceil((oldest + RESULT_DOWNLOAD_BURST_WINDOW_MS - Date.now()) / 1000)) : 900;
    c.header('Retry-After', String(retry));
    return c.json({ error: 'Demasiadas descargas seguidas. Espere unos minutos e inténtelo de nuevo.', code: 'download_rate_limited' }, 429);
  }
  const obj = await c.env.MEDIA.get(String(v.row.r2_key));
  if (!obj) return c.json({ error: 'Archivo no disponible', code: 'file_unavailable' }, 404);
  // Reclamo atómico del cupo: la condición download_count<límite (y
  // token/estado/vigencia vigentes) va en el UPDATE, así descargas
  // concurrentes con la misma liga no se pasan del límite.
  const now = nowIso();
  const claim = await c.env.DB.prepare(
    `UPDATE lab_results SET viewed_at=COALESCE(viewed_at,?),download_count=download_count+1,
       failed_code_attempts=0,updated_at=?
     WHERE id=? AND tenant_id=? AND status='approved' AND access_token_hash=?
       AND token_expires_at>? AND download_count<?`,
  ).bind(now, now, v.row.id, v.row.tenant_id, v.row.access_token_hash, now, RESULT_DOWNLOAD_LIMIT).run();
  if (!claim.meta.changes) {
    const fresh = await c.env.DB.prepare('SELECT status,token_expires_at,download_count FROM lab_results WHERE id=?')
      .bind(v.row.id).first<Row>();
    if (!fresh || fresh.status !== 'approved' || !fresh.token_expires_at || String(fresh.token_expires_at) <= nowIso()) {
      return c.json({ error: 'La liga venció o fue revocada. Pida una nueva al consultorio.', code: 'access_unavailable' }, 410);
    }
    return c.json({ error: 'Esta liga ya alcanzó su límite de descargas. Pida al consultorio que le reenvíe el acceso.', code: 'download_limit' }, 429);
  }
  await c.env.DB.prepare('INSERT INTO lab_result_access_logs (id,tenant_id,result_id,action,ip_hash) VALUES (?,?,?,?,?)')
    .bind(id(), v.row.tenant_id, v.row.id, 'download', await sha256hex(v.ip)).run();
  headers(c);
  c.header('Content-Type', String(v.row.content_type));
  c.header('Content-Disposition', `inline; filename="${genericFilename(v.row.content_type)}"`);
  if (typeof obj.size === 'number' && obj.size > 0) c.header('Content-Length', String(obj.size));
  return c.body(obj.body);
}

/** Recordatorio único a 3 días si no entró; sin liga/código nuevos. */
export async function processResultReminders(env: IntegrationEnv): Promise<{ sent: number; failed: number }> {
  let sent = 0, failed = 0;
  try {
    const cutoff = new Date(Date.now() - 3 * 24 * 60 * 60_000).toISOString();
    const { results } = await env.DB.prepare(
      `SELECT r.id,r.tenant_id,p.email,p.messenger_psid FROM lab_results r
       JOIN patients p ON p.id=r.patient_id AND p.tenant_id=r.tenant_id
       WHERE r.status='approved' AND r.viewed_at IS NULL AND r.reminder_sent_at IS NULL
         AND r.notified_at IS NOT NULL AND r.notified_at<=? AND r.token_expires_at>?
       LIMIT 50`).bind(cutoff, nowIso()).all<Row>();
    for (const row of results) {
      const text = 'Hola 😊 Soy Inés Carranza. Le recuerdo que su resultado sigue listo en el portal privado; la liga y el código están en los avisos anteriores (pueden haber llegado por separado, uno por correo y otro por Messenger). Si no los encuentra, dígame y el consultorio le reenvía el acceso.';
      let ok = false;
      if (typeof row.email === 'string' && row.email.includes('@')) {
        ok = (await sendEmail(env, { to: row.email, subject: 'Recordatorio: su resultado está listo', text, idempotencyKey: `result-reminder-${row.id}` })).status === 'sent' || ok;
      }
      if (typeof row.messenger_psid === 'string' && row.messenger_psid) {
        const last = await env.DB.prepare(`SELECT MAX(m.created_at) AS at FROM messages m JOIN conversations cv ON cv.id=m.conversation_id WHERE m.tenant_id=? AND cv.external_id=? AND m.direction='inbound'`).bind(row.tenant_id, row.messenger_psid).first<Row>();
        const provider = await loadMessengerProvider(env, String(row.tenant_id), row.messenger_psid);
        ok = (await sendMessengerViaTransport(env, { tenantId: String(row.tenant_id), transport: provider.active, psid: row.messenger_psid, text, lastInboundAt: typeof last?.at === 'string' ? last.at : null, idempotencyKey: `result-reminder-${row.id}` })).status === 'sent' || ok;
      }
      if (ok) { await env.DB.prepare('UPDATE lab_results SET reminder_sent_at=?,updated_at=? WHERE id=?').bind(nowIso(), nowIso(), row.id).run(); sent++; } else failed++;
    }
  } catch { failed++; }
  return { sent, failed };
}

/**
 * Borrado de R2 al vencer/revocar (cron cada 5 min, junto a los
 * recordatorios): resultados aprobados cuya liga ya venció se reclaman
 * atómicamente (status='revoked' conservando token_expires_at pasado
 * para distinguir «vencido» de «revocado a mano», hashes fuera) y se
 * borra el objeto; filas ya revocadas sin marcador de borrado (revoke
 * con fallo de R2 o revocadas antes de este hardening) se reintentan.
 * Sin migración ni estado nuevo: el CHECK vigente no trae 'expired'.
 * Consecuencia honesta: vencida la liga y borrado el archivo ya no se
 * puede reenviar; hay que subirlo de nuevo. Pendientes de aprobación
 * NO se tocan aquí (retención por definir, ver docs/PORTAL-RESULTADOS).
 */
export async function cleanupExpiredLabResults(
  env: IntegrationEnv & { MEDIA?: R2Bucket },
): Promise<{ deleted: number; failed: number }> {
  let deleted = 0; let failed = 0;
  try {
    const now = nowIso();
    const { results } = await env.DB.prepare(
      `SELECT id,tenant_id,r2_key,status,token_expires_at FROM lab_results
       WHERE r2_key NOT LIKE 'deleted:%'
         AND ((status='approved' AND token_expires_at IS NOT NULL AND token_expires_at<=?)
              OR status='revoked')
       ORDER BY token_expires_at ASC LIMIT 50`,
    ).bind(now).all<Row>();
    for (const row of results) {
      const expired = row.status === 'approved';
      if (expired) {
        const claim = await env.DB.prepare(
          `UPDATE lab_results SET status='revoked',access_token_hash=NULL,access_code_hash=NULL,updated_at=?
           WHERE id=? AND status='approved' AND token_expires_at IS NOT NULL AND token_expires_at<=? AND r2_key=?`,
        ).bind(nowIso(), row.id, nowIso(), row.r2_key).run();
        if (!claim.meta.changes) continue; // reenviado/revocado en paralelo
      }
      const ok = await deleteResultObject(env, row);
      if (ok) {
        deleted++;
        await audit(env.DB, {
          tenantId: String(row.tenant_id), userId: null,
          action: expired ? 'result.expired_file_deleted' : 'result.revoked_file_deleted',
          entityType: 'lab_result', entityId: String(row.id),
          metadata: { reason: expired ? 'expired' : 'revoked' },
        });
      } else failed++;
    }
  } catch { failed++; }
  return { deleted, failed };
}
