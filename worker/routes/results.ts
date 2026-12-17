/**
 * Portal privado de resultados (2026-12-17).
 * Doctora/lab sube archivo -> empareja paciente -> doctora aprueba ->
 * liga (token en fragmento) + código 6 dígitos por correo/Messenger.
 * Inés solo avisa que está listo; jamás interpreta ni dice si está bien/mal.
 * Archivo en R2 privado; token/código solo hashes en D1.
 */
import { Hono, type Context } from 'hono';
import { requireAuth, requireRole, tenantScope } from '../auth/middleware';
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
export function resultNoticeText(link: string, code: string): string {
  return `Hola 😊 Soy Inés Carranza, secretaria de la doctora. Su resultado ya está listo en el portal privado.\n\n🔗 ${link}\n🔐 Código: ${code}\n\nLa liga vence en 30 días. Si necesita que la doctora se lo explique, dígame y le ayudo a agendar.`;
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

export const resultsAdminRouter = new Hono<AppEnv>();
resultsAdminRouter.use('*', requireAuth, tenantScope, requireRole('clinic_admin', 'doctor'));
resultsAdminRouter.use('*', async (c, next) => { headers(c); await next(); headers(c); });

resultsAdminRouter.get('/', async (c) => {
  const tenantId = await tenantOf(c); if (!tenantId) return c.json({ error: 'Falta consultorio', code: 'tenant_required' }, 400);
  const { results } = await c.env.DB.prepare(
    `SELECT r.*, p.full_name AS patient_name FROM lab_results r
     LEFT JOIN patients p ON p.id=r.patient_id AND p.tenant_id=r.tenant_id
     WHERE r.tenant_id=? ORDER BY r.created_at DESC LIMIT 100`).bind(tenantId).all<Row>();
  const out = [];
  for (const r of results) {
    let candidates: unknown[] = [];
    try {
      const ids = JSON.parse(String(r.candidate_ids_json || '[]')) as string[];
      if (ids.length && !r.patient_id) {
        const ph = ids.map(() => '?').join(',');
        const rows = await c.env.DB.prepare(`SELECT id,full_name,email FROM patients WHERE tenant_id=? AND id IN (${ph})`)
          .bind(tenantId, ...ids).all<Row>();
        candidates = rows.results.map((p) => ({ id: p.id, fullName: patientNameForDisplay(p.full_name), emailMasked: maskEmail(p.email) }));
      }
    } catch { candidates = []; }
    out.push({
      id: r.id, title: r.title, patientId: r.patient_id,
      patientName: r.patient_name == null ? null : patientNameForDisplay(r.patient_name),
      status: r.status, matchStatus: r.match_status, originalFilename: r.original_filename,
      contentType: r.content_type, sizeBytes: r.size_bytes, createdAt: r.created_at,
      approvedAt: r.approved_at, notifiedAt: r.notified_at, viewedAt: r.viewed_at,
      downloadCount: r.download_count, tokenExpiresAt: r.token_expires_at, candidates,
    });
  }
  return c.json({ results: out });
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
  await c.env.MEDIA.put(key, bytes, { httpMetadata: { contentType: valid.contentType }, customMetadata: { tenantId, resultId } });
  try {
    await c.env.DB.prepare(`INSERT INTO lab_results
      (id,tenant_id,patient_id,title,original_filename,content_type,size_bytes,sha256,r2_key,status,match_status,candidate_ids_json,uploaded_by_user_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(resultId, tenantId, patient?.id ?? null, title, file.name.slice(0, 255), valid.contentType,
        bytes.length, await sha256hex(bytes), key, patient ? 'pending_approval' : 'pending_match',
        matchStatus, JSON.stringify(candidates.map((p) => p.id)), c.get('user').id).run();
  } catch (e) { await c.env.MEDIA.delete(key).catch(() => {}); throw e; }
  await audit(c.env.DB, { tenantId, userId: c.get('user').id, action: 'result.uploaded', entityType: 'lab_result', entityId: resultId, metadata: { match_status: matchStatus, content_type: valid.contentType }, ip: clientIp(c.req.raw) });
  return c.json({ result: { id: resultId, status: patient ? 'pending_approval' : 'pending_match', matchStatus, patientId: patient?.id ?? null, candidates: candidates.map((p) => ({ id: p.id, fullName: patientNameForDisplay(p.full_name), emailMasked: maskEmail(p.email) })) } }, 201);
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

async function issueAndNotify(c: Ctx, tenantId: string, resultId: string, approve: boolean) {
  const row = await c.env.DB.prepare(
    `SELECT r.*,p.full_name,p.email,p.messenger_psid FROM lab_results r
     JOIN patients p ON p.id=r.patient_id AND p.tenant_id=r.tenant_id
     WHERE r.id=? AND r.tenant_id=?`).bind(resultId, tenantId).first<Row>();
  if (!row) return c.json({ error: 'Resultado sin paciente emparejada', code: 'not_matched' }, 409);
  if (!validatePatientFullName(row.full_name)) return c.json({ error: 'Corrige primero el nombre completo de la paciente en su ficha.', code: 'patient_name_pending' }, 409);
  if (approve && row.status !== 'pending_approval') return c.json({ error: 'Solo se aprueba un resultado pendiente', code: 'not_pending' }, 409);
  if (!approve && row.status !== 'approved') return c.json({ error: 'Solo se reenvía un resultado aprobado', code: 'not_approved' }, 409);
  const tokenBytes = new Uint8Array(32); crypto.getRandomValues(tokenBytes);
  const token = bytesToBase64Url(tokenBytes);
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
  const tokenHash = await sha256hex(token);
  const now = nowIso(); const expires = new Date(Date.now() + TOKEN_TTL_MS).toISOString();
  const upd = await c.env.DB.prepare(`UPDATE lab_results SET status='approved',
      approved_by_user_id=CASE WHEN ? THEN ? ELSE approved_by_user_id END,
      approved_at=CASE WHEN ? THEN ? ELSE approved_at END,
      access_token_hash=?,access_code_hash=?,token_expires_at=?,failed_code_attempts=0,locked_until=NULL,
      reminder_sent_at=NULL,updated_at=?
    WHERE id=? AND tenant_id=? AND status=?`)
    .bind(approve ? 1 : 0, c.get('user').id, approve ? 1 : 0, now, tokenHash,
      await sha256hex(`${resultId}:${code}:${tokenHash}`), expires, now, resultId, tenantId, row.status).run();
  if (!upd.meta.changes) return c.json({ error: 'El resultado cambió; actualice la lista', code: 'conflict' }, 409);
  const link = `${baseUrl(c)}/resultados#token=${encodeURIComponent(token)}`;
  const text = resultNoticeText(link, code);
  let emailStatus = 'skipped'; let messengerStatus = 'skipped';
  if (typeof row.email === 'string' && row.email.includes('@')) {
    const r = await sendEmail(c.env as IntegrationEnv, { to: row.email, subject: 'Su resultado está listo · Recepcion Medica', text, idempotencyKey: `result-${resultId}-${await sha256hex(token)}` });
    emailStatus = r.status;
  }
  if (typeof row.messenger_psid === 'string' && row.messenger_psid) {
    const last = await c.env.DB.prepare(
      `SELECT MAX(m.created_at) AS at FROM messages m JOIN conversations cv ON cv.id=m.conversation_id
       WHERE m.tenant_id=? AND cv.external_id=? AND m.direction='inbound'`).bind(tenantId, row.messenger_psid).first<Row>();
    const provider = await loadMessengerProvider(c.env as IntegrationEnv, tenantId, row.messenger_psid);
    const r = await sendMessengerViaTransport(c.env as IntegrationEnv, {
      tenantId, transport: provider.active, psid: row.messenger_psid, text,
      lastInboundAt: typeof last?.at === 'string' ? last.at : null,
      idempotencyKey: `result-${resultId}-${await sha256hex(token)}`,
    });
    messengerStatus = r.status;
  }
  const notified = emailStatus === 'sent' || messengerStatus === 'sent';
  if (notified) await c.env.DB.prepare('UPDATE lab_results SET notified_at=?,updated_at=? WHERE id=?').bind(nowIso(), nowIso(), resultId).run();
  await audit(c.env.DB, { tenantId, userId: c.get('user').id, action: approve ? 'result.approved' : 'result.resent', entityType: 'lab_result', entityId: resultId, metadata: { email_status: emailStatus, messenger_status: messengerStatus }, ip: clientIp(c.req.raw) });
  return c.json({ ok: true, status: 'approved', notified, email: { status: emailStatus }, messenger: { status: messengerStatus }, expiresAt: expires });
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
  const upd = await c.env.DB.prepare(`UPDATE lab_results SET status='revoked',access_token_hash=NULL,access_code_hash=NULL,token_expires_at=NULL,updated_at=?
    WHERE id=? AND tenant_id=? AND status='approved'`).bind(nowIso(), c.req.param('id'), tenantId).run();
  if (!upd.meta.changes) return c.json({ error: 'Resultado no aprobado', code: 'not_approved' }, 409);
  await audit(c.env.DB, { tenantId, userId: c.get('user').id, action: 'result.revoked', entityType: 'lab_result', entityId: c.req.param('id'), ip: clientIp(c.req.raw) });
  return c.json({ ok: true, status: 'revoked' });
});

export async function resultsPage(c: Ctx): Promise<Response> {
  const nonceBytes = new Uint8Array(18); crypto.getRandomValues(nonceBytes);
  const nonce = bytesToBase64Url(nonceBytes); headers(c, nonce);
  c.header('Content-Type', 'text/html; charset=utf-8');
  return c.body(`<!doctype html><html lang="es-MX"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Su resultado · Recepcion Medica</title><style>body{font-family:system-ui,sans-serif;color:#2b2320;background:#fdfaf7;margin:0;line-height:1.55}main{max-width:520px;margin:0 auto;padding:2.5rem 1.25rem}input{display:block;width:100%;box-sizing:border-box;margin-top:.35rem;padding:.8rem;border:1px solid #d8c8c2;border-radius:10px;font-size:1.2rem;letter-spacing:.2em}button{margin-top:1.2rem;width:100%;padding:.9rem;border:0;border-radius:10px;background:#8a4b58;color:#fff;font-weight:700}.note{color:#6b5d58}.error{color:#9b2c2c;font-weight:600}</style></head><body><main><h1>Su resultado privado</h1><p>Escriba el código de 6 dígitos que le llegó por correo o Messenger. Inés no interpreta resultados; si necesita explicación, la doctora puede ayudarle en consulta.</p><form id="f"><label>Código<input id="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label><button>Ver mi resultado</button></form><p id="m" role="status"></p></main><script nonce="${nonce}">const token=new URLSearchParams(location.hash.slice(1)).get('token')||'';history.replaceState(null,'',location.pathname);const f=document.getElementById('f'),m=document.getElementById('m');f.addEventListener('submit',async e=>{e.preventDefault();const code=document.getElementById('code').value.trim();m.className='note';m.textContent='Verificando…';try{const r=await fetch('/api/results/download',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,code})});if(!r.ok){const d=await r.json().catch(()=>({}));throw new Error(d.error||'No se pudo abrir.')}const blob=await r.blob();const url=URL.createObjectURL(blob);m.className='note';m.innerHTML='Resultado verificado. <a href="'+url+'" target="_blank" rel="noopener">Abrir archivo</a>';window.open(url,'_blank','noopener')}catch(err){m.className='error';m.textContent=err.message}})</script></body></html>`);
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
  return c.json({ ok: true, title: v.row.title, contentType: v.row.content_type, expiresAt: v.row.token_expires_at });
}
export async function resultsDownload(c: Ctx): Promise<Response> {
  const v = await verifyAccess(c); if ('error' in v) return v.error;
  const obj = await c.env.MEDIA.get(String(v.row.r2_key));
  if (!obj) return c.json({ error: 'Archivo no disponible', code: 'file_unavailable' }, 404);
  const now = nowIso();
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE lab_results SET viewed_at=COALESCE(viewed_at,?),download_count=download_count+1,failed_code_attempts=0,updated_at=? WHERE id=?`).bind(now, now, v.row.id),
    c.env.DB.prepare('INSERT INTO lab_result_access_logs (id,tenant_id,result_id,action,ip_hash) VALUES (?,?,?,?,?)').bind(id(), v.row.tenant_id, v.row.id, 'download', await sha256hex(v.ip)),
  ]);
  headers(c);
  c.header('Content-Type', String(v.row.content_type));
  c.header('Content-Disposition', `inline; filename="resultado.${v.row.content_type === 'application/pdf' ? 'pdf' : v.row.content_type === 'image/png' ? 'png' : 'jpg'}"`);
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
      const text = 'Hola 😊 Soy Inés Carranza. Le recuerdo que su resultado sigue listo en el portal privado; la liga y el código están en el aviso anterior. Si no los encuentra, dígame y el consultorio le reenvía el acceso.';
      let ok = false;
      if (typeof row.email === 'string' && row.email.includes('@')) {
        ok = (await sendEmail(env, { to: row.email, subject: 'Recordatorio: su resultado está listo', text, idempotencyKey: `result-reminder-${row.id}` })).status === 'sent' || ok;
      }
      if (typeof row.messenger_psid === 'string' && row.messenger_psid) {
        const last = await env.DB.prepare(`SELECT MAX(m.created_at) AS at FROM messages m JOIN conversations cv ON cv.id=m.conversation_id WHERE m.tenant_id=? AND cv.external_id=? AND m.direction='inbound'`).bind(row.tenant_id, row.messenger_psid).first<Row>();
        const provider = await loadMessengerProvider(env, String(row.tenant_id), row.messenger_psid);
        ok = (await sendMessengerViaTransport(env, { tenantId: String(row.tenant_id), transport: provider.active, psid: row.messenger_psid, text, lastInboundAt: typeof last?.at === 'string' ? last.at : null, idempotencyKey: `result-reminder-${row.id}` })).status === 'sent' || ok;
      }
      await env.DB.prepare('UPDATE lab_results SET reminder_sent_at=?,updated_at=? WHERE id=?').bind(nowIso(), nowIso(), row.id).run();
      if (ok) sent++; else failed++;
    }
  } catch { failed++; }
  return { sent, failed };
}
