import type { Context } from 'hono';
import { requireAuth, requireRole } from '../auth/middleware';
import { hashPassword } from '../auth/password';
import { sendEmail } from '../integrations/resend';
import { audit, bytesToBase64Url, clientIp, id, nowIso, sha256hex } from '../lib/db';
import { checkRateLimit } from '../lib/ratelimit';
import type { AppEnv, Role } from '../lib/types';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, readJsonBody } from '../lib/validate';

type Ctx = Context<AppEnv>;
const INVITE_TTL_MS = 72 * 60 * 60 * 1000;
/**
 * Crear invitación manda correo a una dirección arbitraria y revoca la
 * invitación previa de ese correo: sin freno, una sesión admin robada
 * (o un dedo pesado) puede bombardear correos y tumbar invitaciones
 * válidas en bucle. Dos cubetas por hora: por actor+consultorio (frena
 * el spam a muchos correos; superadmin no se bloquea entre
 * consultorios) y por consultorio+correo destino (frena el bombardeo
 * a una sola persona aunque roten los actores). Aceptar ya tenía el
 * suyo por IP (`invite-accept:`).
 */
export const INVITE_CREATE_LIMIT = 20;
export const INVITE_CREATE_EMAIL_LIMIT = 5;
export const INVITE_CREATE_WINDOW_SECONDS = 60 * 60;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INVITABLE = new Set<Role>(['clinic_admin', 'doctor', 'receptionist']);

function headers(c: Ctx, nonce = ''): void {
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Robots-Tag', 'noindex, nofollow');
  c.header('X-Frame-Options', 'DENY');
  c.header('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`);
}
function cleanEmail(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const email = v.trim().toLowerCase();
  return email.length <= 254 && EMAIL_RE.test(email) ? email : null;
}
function cleanName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const name = v.trim().replace(/\s+/g, ' ');
  return name.length >= 3 && name.length <= 120 && !/[\u0000-\u001f\u007f<>]/.test(name) ? name : null;
}
function baseUrl(c: Ctx): string {
  const configured = typeof c.env.APP_BASE_URL === 'string' ? c.env.APP_BASE_URL.trim() : '';
  try {
    const u = new URL(configured || c.req.url);
    if (u.protocol === 'https:' || u.hostname === 'localhost' || u.hostname === '127.0.0.1') return u.origin;
  } catch { /* fail closed below */ }
  return new URL(c.req.url).origin;
}

export const createUserInvitation = [
  requireAuth,
  requireRole('clinic_admin'),
  async (c: Ctx) => {
    headers(c);
    const actor = c.get('user');
    let body: unknown;
    try { body = await readJsonBody(c.req.raw); } catch { body = null; }
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};
    const email = cleanEmail(input.email);
    const fullName = cleanName(input.fullName ?? input.full_name);
    const role = typeof input.role === 'string' ? input.role as Role : null;
    const tenantId = actor.role === 'superadmin'
      ? (typeof input.tenantId === 'string' ? input.tenantId.trim() : typeof input.tenant_id === 'string' ? input.tenant_id.trim() : '')
      : actor.tenantId ?? '';
    if (!email || !fullName || !role || !INVITABLE.has(role) || !tenantId) {
      return c.json({ error: 'Datos de invitación inválidos', code: 'invalid_invitation' }, 400);
    }
    if (role === 'clinic_admin' && actor.role !== 'superadmin') {
      return c.json({ error: 'Sin permiso para ese rol', code: 'forbidden' }, 403);
    }
    // El freno cuenta intentos ya validados (forma y permiso): un
    // formulario con errores no consume cupo, pero sondear correos
    // existentes o consultorios sí, y el correo de invitación solo
    // sale si ambas cubetas dejan pasar. La clave va hasheada en
    // checkRateLimit: ni el correo ni el actor quedan en claro en D1.
    const byActor = await checkRateLimit(
      c.env.DB, `invite-create:${actor.id}:${tenantId}`,
      INVITE_CREATE_LIMIT, INVITE_CREATE_WINDOW_SECONDS,
    );
    if (!byActor.allowed) {
      c.header('Retry-After', String(byActor.retryAfterSeconds));
      return c.json({ error: 'Demasiadas invitaciones en poco tiempo. Espere y vuelva a intentarlo.', code: 'rate_limited' }, 429);
    }
    const byEmail = await checkRateLimit(
      c.env.DB, `invite-create-email:${tenantId}:${email}`,
      INVITE_CREATE_EMAIL_LIMIT, INVITE_CREATE_WINDOW_SECONDS,
    );
    if (!byEmail.allowed) {
      c.header('Retry-After', String(byEmail.retryAfterSeconds));
      return c.json({ error: 'Ya se mandaron varias invitaciones a ese correo en poco tiempo. Espere y vuelva a intentarlo.', code: 'rate_limited' }, 429);
    }
    const tenant = await c.env.DB.prepare('SELECT id FROM tenants WHERE id=? AND is_demo=0').bind(tenantId).first();
    if (!tenant) return c.json({ error: 'Consultorio no encontrado', code: 'tenant_not_found' }, 404);
    const existing = await c.env.DB.prepare('SELECT id FROM users WHERE lower(email)=?').bind(email).first();
    if (existing) return c.json({ error: 'Ese correo ya tiene acceso', code: 'user_exists' }, 409);

    const tokenBytes = new Uint8Array(32);
    crypto.getRandomValues(tokenBytes);
    const token = bytesToBase64Url(tokenBytes);
    const inviteId = id();
    const now = nowIso();
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString();
    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE user_invitations SET revoked_at=?, updated_at=?
        WHERE tenant_id=? AND lower(email)=? AND accepted_at IS NULL AND revoked_at IS NULL`)
        .bind(now, now, tenantId, email),
      c.env.DB.prepare(`INSERT INTO user_invitations
        (id,tenant_id,email,full_name,role,token_hash,invited_by_user_id,expires_at,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .bind(inviteId, tenantId, email, fullName, role, await sha256hex(token), actor.id, expiresAt, now, now),
    ]);
    const link = `${baseUrl(c)}/api/auth/invite#token=${encodeURIComponent(token)}`;
    const emailResult = await sendEmail(c.env, {
      to: email,
      subject: 'Invitación a Recepcion Medica',
      text: `Hola, ${fullName}.\n\nSe le creó una invitación segura para entrar al panel de Recepcion Medica como ${role === 'doctor' ? 'doctora' : role === 'receptionist' ? 'recepción' : 'administradora del consultorio'}.\n\nAbra este enlace y elija su contraseña. Nadie debe pedirle la contraseña por chat:\n${link}\n\nEl enlace vence en 72 horas y solo funciona una vez. Si no esperaba esta invitación, ignore este correo.`,
      idempotencyKey: `user-invite-${inviteId}`,
    });
    await audit(c.env.DB, {
      tenantId, userId: actor.id, action: 'auth.user_invitation_created',
      entityType: 'user_invitation', entityId: inviteId,
      metadata: { role, email_status: emailResult.status }, ip: clientIp(c.req.raw),
    });
    return c.json({
      invitation: { id: inviteId, email, fullName, role, tenantId, expiresAt },
      email: { status: emailResult.status, provider: emailResult.provider },
    }, emailResult.status === 'sent' ? 201 : 202);
  },
] as const;

export async function userInvitePage(c: Ctx): Promise<Response> {
  const nonceBytes = new Uint8Array(18); crypto.getRandomValues(nonceBytes);
  const nonce = bytesToBase64Url(nonceBytes);
  headers(c, nonce);
  c.header('Content-Type', 'text/html; charset=utf-8');
  return c.body(`<!doctype html><html lang="es-MX"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>Crear contraseña · Recepcion Medica</title><style>
body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;color:#2b2320;background:#fdfaf7;margin:0;line-height:1.55}
main{max-width:480px;margin:0 auto;padding:2.5rem 1.25rem}label{display:block;margin:1rem 0 .35rem;font-weight:600}
input{display:block;width:100%;box-sizing:border-box;margin-top:.35rem;padding:.7rem .8rem;border:1px solid #d8c8c2;border-radius:10px;font-size:1rem}
button{margin-top:1.4rem;width:100%;padding:.85rem;border:0;border-radius:10px;background:#8a4b58;color:#fff;font-size:1rem;font-weight:700}
button:disabled{opacity:.6;cursor:wait}
.note{color:#6b5d58}.error{color:#9b2c2c;font-weight:600}.ok{color:#276738;font-weight:600}a{color:#8a4b58}</style></head>
<body><main><h1>Crear su contraseña</h1><p>Esta invitación es personal y de un solo uso. Elija una contraseña de al menos ${MIN_PASSWORD_LENGTH} caracteres. Nadie debe pedírsela por chat.</p>
<form id="f"><label>Contraseña nueva<input id="p" type="password" required minlength="${MIN_PASSWORD_LENGTH}" maxlength="${MAX_PASSWORD_LENGTH}" autocomplete="new-password"></label>
<label>Repita la contraseña<input id="p2" type="password" required minlength="${MIN_PASSWORD_LENGTH}" maxlength="${MAX_PASSWORD_LENGTH}" autocomplete="new-password"></label>
<button id="b" type="submit">Crear mi acceso</button></form><p id="m" role="status"></p></main>
<script nonce="${nonce}">
const token=new URLSearchParams(location.hash.slice(1)).get('token')||'';
history.replaceState(null,'',location.pathname);
const f=document.getElementById('f'),m=document.getElementById('m'),b=document.getElementById('b');
f.addEventListener('submit',async e=>{e.preventDefault();if(b.disabled)return;const p=document.getElementById('p').value,p2=document.getElementById('p2').value;
if(!token){m.className='error';m.textContent='El enlace no es válido. Pida una invitación nueva.';return}
if(p!==p2){m.className='error';m.textContent='Las contraseñas no coinciden.';return}
b.disabled=true;m.className='note';m.textContent='Creando su acceso…';
try{const r=await fetch('/api/auth/invite/accept',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,password:p,passwordConfirmation:p2})});
const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||'No se pudo crear el acceso.');
f.remove();m.className='ok';m.innerHTML='Acceso creado. <a href="/admin">Ir al panel e iniciar sesión</a>';
}catch(err){b.disabled=false;m.className='error';m.textContent=err.message||'No se pudo crear el acceso.'}});
</script></body></html>`);
}

export async function acceptUserInvitation(c: Ctx): Promise<Response> {
  headers(c);
  const ip = clientIp(c.req.raw);
  const rate = await checkRateLimit(c.env.DB, `invite-accept:${ip}`, 10, 15 * 60);
  if (!rate.allowed) { c.header('Retry-After', String(rate.retryAfterSeconds)); return c.json({ error: 'Demasiados intentos', code: 'rate_limited' }, 429); }
  let body: unknown;
  try { body = await readJsonBody(c.req.raw); } catch { body = null; }
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const token = typeof input.token === 'string' ? input.token.trim() : '';
  const password = typeof input.password === 'string' ? input.password : '';
  const confirmation = typeof input.passwordConfirmation === 'string' ? input.passwordConfirmation : '';
  if (!/^[A-Za-z0-9_-]{40,80}$/.test(token) || password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH || password !== confirmation) {
    return c.json({ error: 'Enlace o contraseña inválidos', code: 'invalid_invitation' }, 400);
  }
  const invite = await c.env.DB.prepare(`SELECT id,tenant_id,email,full_name,role,expires_at,accepted_at,revoked_at
    FROM user_invitations WHERE token_hash=?`).bind(await sha256hex(token)).first<Record<string, unknown>>();
  const now = nowIso();
  if (!invite || invite.accepted_at || invite.revoked_at || String(invite.expires_at) <= now) {
    return c.json({ error: 'La invitación venció o ya se usó', code: 'invitation_unavailable' }, 410);
  }
  if (password.toLowerCase() === String(invite.email).toLowerCase()) {
    return c.json({ error: 'La contraseña no puede ser su correo', code: 'weak_password' }, 400);
  }
  const userId = id();
  const passwordHash = await hashPassword(password);
  // accepted_user_id tiene FK a users(id): primero se reclama la invitación
  // sin apuntar al usuario, se inserta el usuario y al final se enlaza.
  // Todo va en un batch transaccional para conservar el uso único.
  const results = await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE user_invitations SET accepted_at=?, updated_at=?
      WHERE id=? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>?
        AND NOT EXISTS (SELECT 1 FROM users WHERE lower(email)=lower(?))`)
      .bind(now, now, invite.id, now, invite.email),
    c.env.DB.prepare(`INSERT INTO users (id,tenant_id,email,password_hash,full_name,role,is_active,mfa_enabled,created_at,updated_at)
      SELECT ?,tenant_id,email,?,full_name,role,1,0,?,? FROM user_invitations
      WHERE id=? AND accepted_at=? AND accepted_user_id IS NULL`)
      .bind(userId, passwordHash, now, now, invite.id, now),
    c.env.DB.prepare(`UPDATE user_invitations SET accepted_user_id=?, updated_at=?
      WHERE id=? AND accepted_at=? AND accepted_user_id IS NULL
        AND EXISTS (SELECT 1 FROM users WHERE id=?)`)
      .bind(userId, now, invite.id, now, userId),
    // Una cuenta doctor sin doctors.user_id no reconoce su propio espejo
    // de Google en el panel. Se enlaza solo con coincidencia inequívoca:
    // una única doctora activa sin usuario en el tenant cuyo nombre exacto
    // o correo coincida con la invitación. Si hay ambigüedad, no se toca.
    c.env.DB.prepare(`UPDATE doctors SET user_id=?, updated_at=?
      WHERE tenant_id=? AND user_id IS NULL AND is_active=1
        AND (lower(trim(full_name))=lower(trim(?))
          OR (email IS NOT NULL AND lower(email)=lower(?)))
        AND (SELECT COUNT(*) FROM doctors d2
          WHERE d2.tenant_id=? AND d2.user_id IS NULL AND d2.is_active=1
            AND (lower(trim(d2.full_name))=lower(trim(?))
              OR (d2.email IS NOT NULL AND lower(d2.email)=lower(?))))=1
        AND EXISTS (SELECT 1 FROM users
          WHERE id=? AND tenant_id=? AND role='doctor' AND is_active=1)`)
      .bind(userId, now, invite.tenant_id, invite.full_name, invite.email,
        invite.tenant_id, invite.full_name, invite.email, userId, invite.tenant_id),
  ]);
  const changes = results.map((r) => Number((r as { meta?: { changes?: number } }).meta?.changes ?? 0));
  if (changes[0] !== 1 || changes[1] !== 1 || changes[2] !== 1) {
    return c.json({ error: 'La invitación venció o ya se usó', code: 'invitation_unavailable' }, 410);
  }
  await audit(c.env.DB, {
    tenantId: String(invite.tenant_id), userId, action: 'auth.user_invitation_accepted',
    entityType: 'user', entityId: userId,
    metadata: { role: String(invite.role), doctorLinked: changes[3] === 1 }, ip,
  });
  return c.json({ ok: true, user: { id: userId, email: invite.email, role: invite.role, tenantId: invite.tenant_id } }, 201);
}
