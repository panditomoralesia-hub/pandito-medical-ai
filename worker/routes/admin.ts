// Panel admin — PANDITO MEDICAL AI (agente 6)
// Todas las rutas requieren sesión (requireAuth, agente 4) y aíslan por tenant
// en CADA query. Superadmin puede operar otro tenant con ?tenantId=.
// Sin WhatsApp. Crear/cancelar/reagendar desde el panel programa/cancela
// notification_jobs en el mismo batch que la cita (confirmación + 24 h + 2 h,
// aviso de cancelación/reagendado) y dispara el espejo Google Calendar
// (syncAppointment, import dinámico no bloqueante; ver helper abajo).
// La plataforma es la fuente de verdad de la agenda.
import { Hono } from 'hono';
import type { Context } from 'hono';
import { requireAuth, requireRole, tenantScope } from '../auth/middleware';
import { DEMO_EMAIL_SUFFIX, isDemoAccessBlocked } from '../auth/demo-guard';
import {
  generateAppointmentCode,
  notificationIdempotencyKey,
  planNotificationJobs,
  sanitizeNotificationPayload,
  type NotifyChannel,
  type PlannedJob,
} from '../booking/appointments';
import { checkAdminSchedule } from '../booking/admin-schedule-guard';
import { GRID_SLOT_MINUTES, slotStartsFor } from '../booking/availability';
import { isResendConfigured, parseResendFromEmail } from '../integrations/resend';
import { runRetention } from '../integrations/retention';
import { DEFAULT_TEMPLATES as MOTOR_DEFAULT_TEMPLATES } from '../integrations/templates';
import { hasContradictoryDemoSignals, isDemo } from '../integrations/types';
import { audit as auditLog, safeErrorName } from '../lib/db';
import { PRIVACY_NOTICE_VERSION } from '../lib/legal-version';
import {
  cleanDisplayName,
  patientNameForDisplay,
  validatePatientFullName,
} from '../lib/patient-name';
import type { AppEnv, AuthUser } from '../lib/types';
import { provisionTenant } from '../tenant-provisioning';
import { CRM_STAGES, cleanTags, crmMetrics, deriveCrmStage } from '../crm';

export const adminRouter = new Hono<AppEnv>();
adminRouter.use('*', requireAuth, tenantScope);
// Seguridad: sin caché de datos sensibles, CSRF por Origin y tope de cuerpo.
adminRouter.use('*', async (c, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
    const origin = c.req.header('Origin');
    if (origin) {
      try {
        if (new URL(origin).host !== new URL(c.req.url).host) {
          return c.json({ error: 'Origen no permitido.', code: 'csrf' }, 403);
        }
      } catch { return c.json({ error: 'Origen no permitido.', code: 'csrf' }, 403); }
    }
    const len = Number(c.req.header('Content-Length') ?? 0);
    if (len > 256 * 1024) return c.json({ error: 'Cuerpo demasiado grande.', code: 'too_large' }, 413);
    if (len > 0 && !(c.req.header('Content-Type') ?? '').includes('application/json')) {
      return c.json({ error: 'Se requiere Content-Type application/json.', code: 'bad_content_type' }, 415);
    }
  }
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
});
adminRouter.onError((err, c) => {
  // Solo el nombre saneado (safeErrorName): jamás el err completo, su
  // mensaje o stack, que pueden ecoar PII (pacientes, PSID, correos) o
  // secretos según el error de DB/red que lo originó. Mismo criterio que
  // el onError global de worker/index.ts. Las cabeceras se ponen aquí
  // porque el middleware de arriba no llega a fijarlas si el handler lanza.
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  console.error('[admin] error no controlado:', safeErrorName(err));
  return c.json({ error: 'Error interno del servidor', code: 'internal_error' }, 500);
});
const adminOnly = requireRole('clinic_admin');

type Row = Record<string, unknown>;
type Ctx = Context<AppEnv>;

const STATUSES = ['pending', 'reserved', 'confirmed', 'waiting', 'in_consultation', 'completed', 'cancelled', 'no_show'] as const;
const ACTIVE_STATUSES = ['pending', 'reserved', 'confirmed', 'waiting', 'in_consultation'];
const nowIso = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
const boolInt = (v: unknown, d = 1) => (v === undefined || v === null ? d : v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0);

async function body(c: Ctx): Promise<Row> {
  try { const b = await c.req.json(); return b && typeof b === 'object' ? (b as Row) : {}; } catch { return {}; }
}
function fail(c: Ctx, status: 400 | 403 | 404 | 409 | 422, error: string, code = 'error') {
  return c.json({ error, code }, status);
}
function user(c: Ctx): AuthUser { return c.get('user'); }
function tenantId(c: Ctx): string | null {
  return c.get('tenantId') ?? null; // tenantScope ya resolvió; sin fallback silencioso
}
function requireTenant(c: Ctx): string | Response {
  const t = tenantId(c);
  if (t) return t;
  return user(c)?.role === 'superadmin'
    ? fail(c, 400, 'Superadmin: indica el consultorio con ?tenantId=.', 'tenant_required')
    : fail(c, 403, 'Tu usuario no tiene un consultorio asignado.', 'no_tenant');
}
const isAdmin = (c: Ctx) => user(c)?.role === 'clinic_admin' || user(c)?.role === 'superadmin';
/**
 * Override consciente de fuera de business_hours (cita extraordinaria):
 * solo clinic_admin/superadmin y solo el booleano true explícito. Nunca
 * salta la frescura Google stale, bloqueos ni traslapes (ver
 * booking/admin-schedule-guard.ts); su uso queda en la auditoría.
 */
const outsideHoursOverride = (c: Ctx, b: Row): boolean =>
  isAdmin(c) && (b.allowOutsideBusinessHours === true || b.allow_outside_business_hours === true);

// ---------- Introspección de esquema (tolerante a variantes de columnas) ----------
const colCache = new Map<string, string[]>();
async function columns(db: D1Database, table: string): Promise<string[]> {
  if (!/^[a-z_]+$/.test(table)) return [];
  const hit = colCache.get(table);
  if (hit) return hit;
  try {
    const r = await db.prepare(`PRAGMA table_info(${table})`).all<Row>();
    const cols = (r.results ?? []).map((x) => String(x.name));
    colCache.set(table, cols);
    return cols;
  } catch { return []; }
}
const pick = (cols: string[], names: string[]) => names.find((n) => cols.includes(n)) ?? null;

function camelRow(row: Row | null | undefined): Row | null {
  if (!row) return null;
  const out: Row = { ...row };
  for (const [k, v] of Object.entries(row)) {
    const camel = k.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase());
    if (!(camel in out)) out[camel] = v;
  }
  // Una ficha legada con frase conversacional se muestra pendiente,
  // nunca como si «Alguna recomendación» fuera la paciente. Solo se
  // sanean campos de paciente/lista de espera, no doctora/usuaria.
  if ('patient_name' in out && out.patient_name != null) {
    out.patient_name = patientNameForDisplay(out.patient_name);
    out.patientName = out.patient_name;
  }
  const isPatientRow =
    'preferred_channel' in out || 'preferredChannel' in out ||
    'notify_channel' in out || 'notifyChannel' in out;
  if (isPatientRow && 'full_name' in out && out.full_name != null) {
    out.full_name = patientNameForDisplay(out.full_name);
    out.fullName = out.full_name;
  }
  return out;
}
const camelRows = (rows: Row[]) => rows.map((r) => camelRow(r) as Row);

async function all(db: D1Database, sql: string, ...binds: unknown[]): Promise<Row[]> {
  const r = await db.prepare(sql).bind(...binds).all<Row>();
  return r.results ?? [];
}
async function first(db: D1Database, sql: string, ...binds: unknown[]): Promise<Row | null> {
  return (await db.prepare(sql).bind(...binds).first<Row>()) ?? null;
}
async function scalar(db: D1Database, sql: string, ...binds: unknown[]): Promise<number> {
  try { const r = await first(db, sql, ...binds); return num(r?.n ?? r?.total ?? r?.c); } catch { return 0; }
}

/**
 * Guarda de batch para mutaciones de cita (cancelar/reagendar/PATCH):
 * condición sobre la fila appointments TAL COMO QUEDA tras el UPDATE
 * principal CAS (estado/horario nuevos + updated_at = sello único de
 * ESTA operación). Los statements secundarios (slots, cancelar jobs
 * pending, insertar avisos) se condicionan con EXISTS sobre la guarda:
 * si otra operación ganó la carrera y el UPDATE principal cambió 0
 * filas, la perdedora NO libera slots, NO cancela los avisos de la
 * ganadora y NO inserta avisos duplicados — aunque su batch se ejecute
 * entero. Mismo patrón que worker/booking/appointments.ts (REVIEW-3 #4).
 */
interface AdminBatchGuard {
  conditionSql: string;
  binds: unknown[];
}
const guardExistsSql = (guard: AdminBatchGuard): string =>
  `EXISTS (SELECT 1 FROM appointments WHERE ${guard.conditionSql})`;
/** Sello único por operación (ISO + nonce sub-ms): distingue a la
 *  ganadora aunque dos operaciones caigan en el mismo milisegundo. */
function operationStamp(now = new Date()): string {
  const nonce = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  return `${now.toISOString().slice(0, -1)}${String(nonce).padStart(6, '0')}Z`;
}

/** INSERT solo con columnas existentes. Devuelve el statement (para batch) o null si la tabla no existe.
 *  Con guarda: INSERT ... SELECT ... WHERE EXISTS(guarda) (0 filas si la
 *  mutación principal perdió la carrera CAS). */
async function insertStmt(db: D1Database, table: string, data: Row, guard?: AdminBatchGuard): Promise<D1PreparedStatement | null> {
  const cols = await columns(db, table);
  if (!cols.length) return null;
  if (cols.includes('tenant_id') && !data.tenant_id) throw new Error(`insert sin tenant_id en ${table}`);
  const entries = Object.entries(data).filter(([k, v]) => cols.includes(k) && v !== undefined);
  if (!entries.length) return null;
  const placeholders = entries.map(() => '?').join(',');
  const sql = guard
    ? `INSERT INTO ${table} (${entries.map(([k]) => k).join(',')}) SELECT ${placeholders} WHERE ${guardExistsSql(guard)}`
    : `INSERT INTO ${table} (${entries.map(([k]) => k).join(',')}) VALUES (${placeholders})`;
  return db.prepare(sql).bind(
    ...entries.map(([, v]) => v as string | number | null),
    ...(guard ? guard.binds : []),
  );
}
async function insertRow(db: D1Database, table: string, data: Row): Promise<boolean> {
  const st = await insertStmt(db, table, data);
  if (!st) return false;
  await st.run();
  return true;
}
async function updateRow(db: D1Database, table: string, id: string, tenant: string, data: Row): Promise<number> {
  const cols = await columns(db, table);
  const entries = Object.entries(data).filter(([k, v]) => cols.includes(k) && v !== undefined && k !== 'id' && k !== 'tenant_id');
  if (!entries.length) return 0;
  const withUpdated = cols.includes('updated_at') && !entries.some(([k]) => k === 'updated_at')
    ? [...entries, ['updated_at', nowIso()] as [string, unknown]] : entries;
  if (!cols.includes('tenant_id')) throw new Error(`update sin tenant_id en ${table}`);
  const tenantClause = ' AND tenant_id = ?';
  const binds = [...withUpdated.map(([, v]) => v as string | number | null), id, tenant];
  const r = await db.prepare(`UPDATE ${table} SET ${withUpdated.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?${tenantClause}`).bind(...binds).run();
  return r.meta?.changes ?? 0;
}

// Auditoría admin: delega en audit() de worker/lib/db.ts, cuyo
// sanitizador recursivo descarta claves de secretos/PII (password, token,
// psid, email, phone, nombres, cuerpo de mensajes…) y valida
// acción/entidad/ids antes de persistir en audit_logs. Antes este helper
// insertaba metadata_json crudo con insertRow, saltándose ese filtro.
// Defensa extra acotada: un valor string con forma de correo, teléfono/
// PSID (10-15 dígitos o grupos 3-3-4), credenciales en URL, Bearer o
// clave=secreto se redacta entero aunque la clave sea inocua (p. ej.
// {detail: 'paciente@ejemplo.mx'}), sin tocar enums, conteos, ids
// opacos cortos ni fechas ISO que los callers sí auditan.
const AUDIT_PII_VALUE =
  /[^\s@]+@[^\s@]+\.[^\s@]+|\b\d{10,15}\b|(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b|https?:\/\/[^\s/@]+(?::[^\s/@]*)?@|\bbearer\s+\S+|\b(?:api[_-]?key|secret|token|password|passwd)\s*[:=]\s*\S+|\b[A-Za-z0-9_-]{40,}\b/i;
function scrubAuditMetaValue(value: unknown, depth: number): unknown {
  if (typeof value === 'string') return AUDIT_PII_VALUE.test(value) ? '[redactado]' : value;
  if (depth >= 4 || !value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => scrubAuditMetaValue(item, depth + 1));
  const out: Row = {};
  for (const [key, item] of Object.entries(value as Row).slice(0, 50)) {
    out[key] = scrubAuditMetaValue(item, depth + 1);
  }
  return out;
}
async function audit(c: Ctx, tenant: string, action: string, entity: string, entityId?: string, meta?: Row) {
  // auditLog nunca lanza y loguea solo acción saneada + nombre de error:
  // la auditoría no rompe la operación principal ni filtra PII en logs.
  await auditLog(c.env.DB, {
    tenantId: tenant,
    userId: user(c)?.id ?? null,
    action,
    entityType: entity,
    entityId: entityId ?? null,
    metadata: {
      ...(scrubAuditMetaValue(meta ?? {}, 0) as Row),
      actor_role: user(c)?.role,
      via_superadmin: user(c)?.role === 'superadmin',
    },
  });
}

// ---------- Settings (tenant_id,key,value JSON) ----------
async function getSetting(db: D1Database, tenant: string, key: string): Promise<unknown> {
  const cols = await columns(db, 'settings');
  if (!cols.length) return null;
  const row = await first(db, 'SELECT value FROM settings WHERE tenant_id = ? AND key = ?', tenant, key);
  if (!row) return null;
  const v = row.value;
  if (typeof v !== 'string') return v ?? null;
  try { return JSON.parse(v); } catch { return v; }
}
async function putSetting(db: D1Database, tenant: string, key: string, value: unknown) {
  const isPublic = ['site', 'faq', 'privacy'].includes(key) ? 1 : 0;
  const cols = await columns(db, 'settings');
  const json = typeof value === 'string' ? value : JSON.stringify(value ?? null);
  const extra = cols.includes('updated_at') ? ', updated_at = excluded.updated_at' : '';
  const tail = (cols.includes('is_public') ? ', is_public' : '') + (cols.includes('updated_at') ? ', updated_at' : '');
  const colsList = cols.includes('id') ? `(id, tenant_id, key, value${tail})` : `(tenant_id, key, value${tail})`;
  const vals = [...(cols.includes('id') ? [uid()] : []), tenant, key, json,
    ...(cols.includes('is_public') ? [isPublic] : []), ...(cols.includes('updated_at') ? [nowIso()] : [])];
  await db.prepare(
    `INSERT INTO settings ${colsList} VALUES (${vals.map(() => '?').join(',')})
     ON CONFLICT(tenant_id, key) DO UPDATE SET value = excluded.value${cols.includes('is_public') ? ', is_public = excluded.is_public' : ''}${extra}`,
  ).bind(...vals).run();
}

// ---------- Alta de consultorio (solo superadmin) ----------
// POST /api/admin/tenants — provisionador P0 (worker/tenant-provisioning.ts):
// tenant trial + clínica + doctor (placeholder inactivo sin nombre) +
// servicio/horarios plantilla inactivos + settings genéricos fail-closed
// (IA y automatizaciones apagadas, sin heredar identidad/precios de otro
// consultorio), todo en un batch atómico con auditoría. Idempotente con
// idempotencyKey (cuerpo o encabezado Idempotency-Key): repetir la misma
// petición devuelve created=false; slug ocupado por otra petición = 409.
// Gate explícito de rol: requireRole('clinic_admin') dejaría pasar a
// clinic_admin y rbacDenies tampoco lo frena; crear tenants es solo
// superadmin. Sin ?tenantId=: el alta no opera sobre un tenant existente.
adminRouter.post('/tenants', requireRole('superadmin'), async (c) => {
  if (user(c)?.role !== 'superadmin') {
    return fail(c, 403, 'Solo el superadmin puede crear consultorios.', 'superadmin_required');
  }
  if (c.req.query('tenantId')) {
    return fail(c, 400, 'El alta de consultorio no lleva ?tenantId=: crea un tenant nuevo.', 'tenant_scope_not_allowed');
  }
  let raw: unknown;
  try { raw = await c.req.json(); } catch { return fail(c, 400, 'Cuerpo JSON no válido.', 'invalid_json'); }
  const result = await provisionTenant(
    c.env.DB,
    raw,
    { userId: user(c).id },
    c.req.header('Idempotency-Key'),
  );
  if (!result.ok) return fail(c, result.status, result.error, result.code);
  return c.json({
    ok: true,
    created: result.created,
    tenant: result.summary.tenant,
    clinic: result.summary.clinic,
    doctor: result.summary.doctor,
    service: result.summary.service,
    // Estado fail-closed del alta, para que el panel lo muestre tal cual.
    provisioning: {
      aiEnabled: false,
      automationsEnabled: false,
      serviceActive: false,
      businessHoursActive: false,
      nextSteps: [
        'Configurar servicio, precio y duración reales y activarlo',
        'Confirmar horarios reales y activarlos',
        'Completar datos del doctor o doctora',
        'Invitar al administrador del consultorio',
        'Encender automatizaciones e IA solo con su configuración real',
      ],
    },
  }, result.created ? 201 : 200);
});

// ---------- Fechas en timezone del tenant ----------
function tzOffsetMs(date: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(date);
  const p: Record<string, number> = {};
  for (const x of parts) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - date.getTime();
}
function dayRangeUtc(tz: string, offsetDays = 0): { start: string; end: string; date: string } {
  const now = new Date(Date.now() + offsetDays * 86400000);
  const dateStr = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const [y, m, d] = dateStr.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const startMs = guess - tzOffsetMs(new Date(guess), tz);
  return { start: new Date(startMs).toISOString(), end: new Date(startMs + 86400000).toISOString(), date: dateStr };
}
/** Rango UTC del mes local [inicio de mes, inicio del siguiente) en la zona
 *  del tenant (America/Mexico_City): el corte anterior era el día 1 00:00
 *  UTC sin tope, así que incluía la tarde/noche del mes anterior local y
 *  todo el futuro (pagos/citas del mes siguiente ya contaban "este mes"). */
function monthRangeUtc(tz: string, offsetMonths = 0, now = new Date()): { start: string; end: string; month: string } {
  const dateStr = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const [y, m] = dateStr.split('-').map(Number);
  const localMonthStartUtc = (year: number, monthIdx: number): number => {
    const guess = Date.UTC(year, monthIdx, 1);
    let startMs = guess - tzOffsetMs(new Date(guess), tz);
    startMs = guess - tzOffsetMs(new Date(startMs), tz); // 2ª pasada (DST)
    return startMs;
  };
  const startMs = localMonthStartUtc(y, m - 1 + offsetMonths);
  const endMs = localMonthStartUtc(y, m + offsetMonths);
  const label = new Date(Date.UTC(y, m - 1 + offsetMonths, 1));
  const month = `${label.getUTCFullYear()}-${String(label.getUTCMonth() + 1).padStart(2, '0')}`;
  return { start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString(), month };
}

// ---------- Slots atómicos (appointment_slots UNIQUE doctor+slot) ----------
// Rejilla atómica global de 5 min (GRID_SLOT_MINUTES): cada celda es
// [slot_start, slot_start+5min), igual que en worker/booking/appointments.ts.
// Antes el admin guardaba slot_end = +15 min: la celda se veía ocupada el
// triple en lecturas por rango slot_start<fin AND slot_end>inicio.
function slotStarts(startMs: number, durationMin: number): string[] {
  return slotStartsFor(startMs, durationMin, 0, GRID_SLOT_MINUTES).map((ms) => new Date(ms).toISOString());
}
async function slotStmts(db: D1Database, tenant: string, appointmentId: string, doctorId: string, clinicId: string | null, starts: string[], guard?: AdminBatchGuard): Promise<D1PreparedStatement[]> {
  const cols = await columns(db, 'appointment_slots');
  if (!cols.length) return [];
  const startCol = pick(cols, ['slot_start', 'start_at', 'starts_at', 'slot_at']) ?? 'slot_start';
  const endCol = pick(cols, ['slot_end', 'end_at', 'ends_at']);
  const stmts: D1PreparedStatement[] = [];
  for (const s of starts) {
    const data: Row = {
      id: uid(), tenant_id: tenant, appointment_id: appointmentId, doctor_id: doctorId, clinic_id: clinicId,
      [startCol]: s, created_at: nowIso(),
    };
    if (endCol) data[endCol] = new Date(Date.parse(s) + GRID_SLOT_MINUTES * 60000).toISOString();
    const st = await insertStmt(db, 'appointment_slots', data, guard);
    if (st) stmts.push(st);
  }
  return stmts;
}
async function checkBlocked(
  db: D1Database, tenant: string, doctorId: string, clinicId: string | null,
  startIso: string, endIso: string, excludeAppointmentId?: string,
): Promise<boolean> {
  const cols = await columns(db, 'blocked_slots');
  if (cols.length) {
    const sCol = pick(cols, ['starts_at', 'start_at']) ?? 'starts_at';
    const eCol = pick(cols, ['ends_at', 'end_at']) ?? 'ends_at';
    const docClause = cols.includes('doctor_id') ? ' AND (doctor_id IS NULL OR doctor_id = ?)' : '';
    const clinicClause = cols.includes('clinic_id') ? ' AND (clinic_id IS NULL OR clinic_id = ?)' : '';
    const binds: unknown[] = [tenant, endIso, startIso];
    if (docClause) binds.push(doctorId);
    if (clinicClause) binds.push(clinicId);
    const row = await first(db,
      `SELECT id FROM blocked_slots WHERE tenant_id = ? AND ${sCol} < ? AND ${eCol} > ?${docClause}${clinicClause} LIMIT 1`, ...binds);
    if (row) return true;
  }
  // Espejo Google Calendar: los ocupados externos también bloquean.
  // FAIL-CLOSED: sin .catch que lo vuelva "sin ocupados" — si la consulta
  // a external_busy_slots truena (tabla sin migrar, error D1), el error
  // propaga y onError responde 500 saneado sin crear/mover la cita;
  // abrir el horario porque la lectura falló permitiría agendar sobre la
  // agenda real de la doctora. Tenant + doctora siempre en el WHERE.
  const extRows = await all(db,
    'SELECT starts_at, ends_at FROM external_busy_slots WHERE tenant_id=? AND doctor_id=? AND starts_at < ? AND ends_at > ? ORDER BY starts_at, id',
    tenant, doctorId, endIso, startIso);
  if (!extRows.length) return false;
  // Al reagendar, freeBusy incluye el evento espejo de la PROPIA cita:
  // sin restarlo, moverla a un horario que se empalma con el actual se
  // bloqueaba a sí misma. Misma regla que booking/availability.ts:
  // - Solo si la cita tiene google_event_id (el espejo sí se creó) y es
  //   de la misma doctora candidata; sin él, un ocupado externo en su
  //   horario es de la doctora (bloqueo manual) y sigue bloqueando.
  // - Se RESTA el intervalo propio de cada ocupado en vez de descartar
  //   la fila: freeBusy fusiona traslapes (espejo 16:40-17:20 + ocupado
  //   real 17:20-17:30 llega como 16:40-17:30); al restar queda
  //   17:20-17:30 y un candidato que lo toca sigue bloqueado. Solo un
  //   ocupado ajeno totalmente dentro del intervalo propio quedaría
  //   escondido: freeBusy opaco no permite distinguirlo del espejo.
  // La cita propia se lee tenant-scoped; si no se puede identificar el
  // espejo no se resta nada (bloquea de más, nunca de menos).
  let own: { startMs: number; endMs: number } | null = null;
  if (excludeAppointmentId && (await columns(db, 'appointments')).includes('google_event_id')) {
    const ownRow = await first(db,
      'SELECT doctor_id, starts_at, ends_at, google_event_id FROM appointments WHERE tenant_id=? AND id=?',
      tenant, excludeAppointmentId);
    if (ownRow && str(ownRow.google_event_id) && String(ownRow.doctor_id) === doctorId) {
      const ownStartMs = Date.parse(String(ownRow.starts_at));
      const ownEndMs = Date.parse(String(ownRow.ends_at));
      if (!Number.isNaN(ownStartMs) && !Number.isNaN(ownEndMs) && ownEndMs > ownStartMs) {
        own = { startMs: ownStartMs, endMs: ownEndMs };
      }
    }
  }
  const candStartMs = Date.parse(startIso);
  const candEndMs = Date.parse(endIso);
  for (const ext of extRows) {
    const extStartMs = Date.parse(String(ext.starts_at));
    const extEndMs = Date.parse(String(ext.ends_at));
    // Intervalo externo ilegible: bloquea (fail-closed), no se ignora.
    if (Number.isNaN(extStartMs) || Number.isNaN(extEndMs) || extEndMs <= extStartMs) return true;
    const pieces: { startMs: number; endMs: number }[] = [];
    if (!own) {
      pieces.push({ startMs: extStartMs, endMs: extEndMs });
    } else {
      if (extStartMs < own.startMs) pieces.push({ startMs: extStartMs, endMs: Math.min(extEndMs, own.startMs) });
      if (extEndMs > own.endMs) pieces.push({ startMs: Math.max(extStartMs, own.endMs), endMs: extEndMs });
    }
    if (pieces.some((p) => p.startMs < candEndMs && p.endMs > candStartMs)) return true;
  }
  return false;
}
async function checkOverlap(db: D1Database, tenant: string, doctorId: string, startIso: string, endIso: string, excludeId?: string): Promise<boolean> {
  const row = await first(db,
    `SELECT id FROM appointments WHERE tenant_id = ? AND doctor_id = ? AND status IN (${ACTIVE_STATUSES.map(() => '?').join(',')})
     AND starts_at < ? AND ends_at > ? AND id != ? LIMIT 1`,
    tenant, doctorId, ...ACTIVE_STATUSES, endIso, startIso, excludeId ?? '');
  return !!row;
}

async function statusHistory(db: D1Database, tenant: string, appointmentId: string, from: string | null, to: string, userId?: string, reason?: string) {
  try {
    await insertRow(db, 'appointment_status_history', {
      id: uid(), tenant_id: tenant, appointment_id: appointmentId, from_status: from, to_status: to,
      changed_by: userId ?? null, reason: reason ?? null, created_at: nowIso(),
    });
  } catch { /* historial best-effort */ }
}
async function assertBelongs(db: D1Database, table: string, tenant: string, id: string): Promise<boolean> {
  if (!/^[a-z_]+$/.test(table)) return false;
  return !!(await first(db, `SELECT id FROM ${table} WHERE tenant_id=? AND id=?`, tenant, id));
}
// Ids enlazados solo si la fila pertenece al mismo tenant (mismo patrón
// que WAITLIST_SELECT): una fila contaminada con FK de otro tenant no
// debe exponer ese id opaco ajeno en listas ni en la respuesta de la cita.
const APPT_SELECT = `
  SELECT a.id, a.tenant_id,
         CASE WHEN cl.id IS NOT NULL THEN a.clinic_id END AS clinic_id,
         CASE WHEN d.id IS NOT NULL THEN a.doctor_id END AS doctor_id,
         CASE WHEN s.id IS NOT NULL THEN a.service_id END AS service_id,
         CASE WHEN p.id IS NOT NULL THEN a.patient_id END AS patient_id, a.code,
         a.starts_at, a.ends_at, a.starts_at AS start_at, a.ends_at AS end_at, a.status,
         a.notify_channel, a.source, a.price_cents, a.currency, a.notes, a.created_at, a.updated_at,
         p.full_name AS patient_name, p.phone AS patient_phone, p.email AS patient_email,
         s.name AS service_name, s.duration_minutes AS service_duration, s.price_cents AS service_price_cents,
         cl.name AS clinic_name,
         COALESCE(d.full_name, d.name) AS doctor_name
  FROM appointments a
  LEFT JOIN patients p ON p.id = a.patient_id AND p.tenant_id = a.tenant_id
  LEFT JOIN services s ON s.id = a.service_id AND s.tenant_id = a.tenant_id
  LEFT JOIN clinics cl ON cl.id = a.clinic_id AND cl.tenant_id = a.tenant_id
  LEFT JOIN doctors d ON d.id = a.doctor_id AND d.tenant_id = a.tenant_id`;
async function apptSelect(db: D1Database): Promise<string> {
  const dCols = await columns(db, 'doctors');
  const nameExpr = dCols.includes('full_name') && dCols.includes('name') ? 'COALESCE(d.full_name, d.name)'
    : dCols.includes('full_name') ? 'd.full_name' : dCols.includes('name') ? 'd.name' : 'NULL';
  return APPT_SELECT.replace('COALESCE(d.full_name, d.name)', nameExpr);
}
async function getAppointment(db: D1Database, tenant: string, id: string): Promise<Row | null> {
  const sql = await apptSelect(db);
  return first(db, `${sql} WHERE a.tenant_id = ? AND a.id = ?`, tenant, id);
}
// Mismo patrón de ids enlazados nulificados para el resto de salidas con
// FK (servicios, horarios, bloqueos, ocupados externos, logs): una fila
// contaminada con clinic_id/doctor_id/appointment_id de otro tenant no
// expone ese id opaco ajeno en meta, listas ni respuestas de escritura.
const SERVICE_SELECT = `
  SELECT s.id,
         CASE WHEN cl.id IS NOT NULL THEN s.clinic_id END AS clinic_id,
         CASE WHEN d.id IS NOT NULL THEN s.doctor_id END AS doctor_id,
         s.name, s.category, s.description, s.price_cents, s.currency,
         s.duration_minutes, s.buffer_before_minutes, s.buffer_after_minutes,
         s.is_active, s.sort_order, s.created_at, s.updated_at
  FROM services s
  LEFT JOIN clinics cl ON cl.id = s.clinic_id AND cl.tenant_id = s.tenant_id
  LEFT JOIN doctors d ON d.id = s.doctor_id AND d.tenant_id = s.tenant_id`;
const BUSINESS_HOURS_SELECT = `
  SELECT bh.id,
         CASE WHEN cl.id IS NOT NULL THEN bh.clinic_id END AS clinic_id,
         CASE WHEN d.id IS NOT NULL THEN bh.doctor_id END AS doctor_id,
         bh.day_of_week, bh.open_time, bh.close_time, bh.is_active
  FROM business_hours bh
  LEFT JOIN clinics cl ON cl.id = bh.clinic_id AND cl.tenant_id = bh.tenant_id
  LEFT JOIN doctors d ON d.id = bh.doctor_id AND d.tenant_id = bh.tenant_id`;
const BLOCKED_SLOTS_SELECT = `
  SELECT bs.id,
         CASE WHEN cl.id IS NOT NULL THEN bs.clinic_id END AS clinic_id,
         CASE WHEN d.id IS NOT NULL THEN bs.doctor_id END AS doctor_id,
         bs.starts_at, bs.ends_at, bs.starts_at AS start_at, bs.ends_at AS end_at,
         bs.reason, bs.created_at
  FROM blocked_slots bs
  LEFT JOIN clinics cl ON cl.id = bs.clinic_id AND cl.tenant_id = bs.tenant_id
  LEFT JOIN doctors d ON d.id = bs.doctor_id AND d.tenant_id = bs.tenant_id`;

// ---------- Notificaciones de citas admin (REVIEW-NOTIFICATIONS N-01) ----------
// Mismo patrón que worker/booking/appointments.ts: jobs en el MISMO batch D1
// que la mutación de la cita, planNotificationJobs (confirmación inmediata +
// recordatorios 24 h/2 h, vencidos omitidos), idempotency_key con generación
// por operación (reagendar A->B->A no choca con jobs cancelados) e
// INSERT OR IGNORE como dedupe. El payload se construye por allowlist y se
// sanea: NUNCA lleva token/enlace manage (la cita admin ni siquiera tiene
// token; el aviso lleva folio y el enlace genérico lo genera el procesador).
// Sin credenciales Resend/Messenger el procesador deja el job test_logged
// (log demo, NO enviado): aquí solo se encola, nunca se promete envío.
interface NotifyPatient {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  messenger_psid: string | null;
  preferred_channel: string | null;
}
async function loadNotifyPatient(db: D1Database, tenant: string, patientId: string): Promise<NotifyPatient | null> {
  const row = await first(db,
    'SELECT id, full_name, phone, email, messenger_psid, preferred_channel FROM patients WHERE tenant_id = ? AND id = ?',
    tenant, patientId).catch(() => null)
    ?? await first(db,
      'SELECT id, full_name, phone, email FROM patients WHERE tenant_id = ? AND id = ?',
      tenant, patientId).catch(() => null);
  if (!row) return null;
  return {
    id: String(row.id), full_name: str(row.full_name),
    phone: str(row.phone) || null, email: str(row.email) || null,
    messenger_psid: str(row.messenger_psid) || null,
    preferred_channel: str(row.preferred_channel) || null,
  };
}
const validNotifyChannel = (v: unknown): NotifyChannel | null =>
  ['email', 'messenger', 'both'].includes(str(v)) ? (str(v) as NotifyChannel) : null;
const isEmailRecipient = (v: string | null): v is string =>
  !!v && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
/** PSID real de Messenger; un teléfono/correo jamás es destinatario Messenger. */
function isMessengerPsid(v: string | null): v is string {
  const value = (v ?? '').trim();
  if (!value || value.includes('@')) return false;
  const digits = value.replace(/\D/g, '');
  if (/^\+?[\d\s().-]+$/.test(value) && digits.length <= 13) return false; // teléfono
  return /^[A-Za-z0-9_-]{5,}$/.test(value);
}
/** Consentimiento explícito en el cuerpo (true/false) o null si no vino. */
function explicitConsent(...sources: Row[]): boolean | null {
  for (const src of sources) {
    for (const key of ['consent', 'consentGiven', 'consent_given', 'notificationsConsent', 'notifyConsent']) {
      const v = src[key];
      if (v === true || v === 1 || v === '1' || v === 'true') return true;
      if (v === false || v === 0 || v === '0' || v === 'false') return false;
    }
  }
  return null;
}
/**
 * ¿Se le pueden mandar avisos transaccionales? Bloquea solo una negativa
 * explícita: consent=false en la petición o el último consentimiento
 * 'notifications' revocado/no otorgado en consents. La captura admin hoy no
 * pide consentimiento en UI (la paciente pidió la cita a recepción), así que
 * la ausencia de registro no bloquea confirmación/recordatorios; tampoco se
 * fabrica consent_given=1 si nadie lo otorgó (solo se guarda si vino true).
 */
async function notificationsAllowed(
  db: D1Database, tenant: string, patientId: string, explicit: boolean | null,
): Promise<boolean> {
  if (explicit !== null) return explicit;
  const cols = await columns(db, 'consents');
  if (!cols.length) return true;
  const row = await first(db,
    `SELECT granted, revoked_at FROM consents
      WHERE tenant_id = ? AND patient_id = ? AND type = 'notifications'
      ORDER BY created_at DESC LIMIT 1`, tenant, patientId).catch(() => null);
  if (!row) return true;
  return num(row.granted) === 1 && !row.revoked_at;
}

// Settings 'automations' del tenant (panel Sistema): claves confirmation /
// reminder24h / reminder2h (se aceptan también reminder_24h/reminder_2h y la
// forma arreglo). Solo un enabled=false explícito apaga; sin setting o sin
// clave rige el comportamiento del motor de reservas (todo encendido), para
// que un tenant que nunca abrió el panel no se quede sin avisos. channels,
// si viene, acota los canales de ese aviso (intersección con el canal de la
// paciente). Cancelación/reagendado no tienen clave en el panel: son avisos
// transaccionales y solo los frena el consentimiento/canal.
interface AutomationRule { enabled: boolean; channels: Set<string> | null }
const AUTOMATION_ALIASES: Record<string, string[]> = {
  confirmation: ['confirmation', 'appointment_confirmation'],
  reminder_24h: ['reminder24h', 'reminder_24h', 'reminder-24h'],
  reminder_2h: ['reminder2h', 'reminder_2h', 'reminder-2h'],
  waitlist_available: ['waitlist_notify','waitlist_available','waitlist'],
};
function automationRule(saved: unknown, kind: string): AutomationRule {
  const aliases = AUTOMATION_ALIASES[kind];
  if (!aliases) return { enabled: true, channels: null };
  let entry: unknown;
  if (Array.isArray(saved)) {
    entry = saved.find((a) => a && typeof a === 'object' && aliases.includes(str((a as Row).key)));
  } else if (saved && typeof saved === 'object') {
    for (const alias of aliases) {
      if (alias in (saved as Row)) { entry = (saved as Row)[alias]; break; }
    }
  }
  if (entry === undefined || entry === null) return { enabled: true, channels: null };
  if (typeof entry === 'boolean') return { enabled: entry, channels: null };
  const e = entry as Row;
  const enabled = !(e.enabled === false || e.enabled === 0 || e.enabled === 'false');
  let channels: Set<string> | null = null;
  if (Array.isArray(e.channels)) {
    channels = new Set(e.channels.map(str).filter((ch) => ch === 'email' || ch === 'messenger'));
  } else if (str(e.channel) === 'both') channels = new Set(['email', 'messenger']);
  else if (str(e.channel) === 'email' || str(e.channel) === 'messenger') channels = new Set([str(e.channel)]);
  // Fail-closed: un canal singular no automatizado (whatsapp/sms/…) en un
  // setting guardado a mano o por un panel viejo es NINGÚN canal, nunca
  // "sin restricción" (antes channel:'whatsapp' dejaba pasar correo y
  // Messenger). Sin campo channel sí rige sin restricción, como siempre.
  else if (e.channel !== undefined && e.channel !== null) channels = new Set();
  return { enabled, channels };
}

interface AdminJobPlan { stmts: D1PreparedStatement[]; scheduled: PlannedJob[] }
/**
 * Statements de jobs para crear/reagendar/cancelar. Destinatario honesto:
 * email solo con correo válido; Messenger SOLO con PSID real vinculado
 * (solo-teléfono no deriva a Messenger ni se usa el teléfono como PSID:
 * sin PSID no hay job Messenger). Devuelve scheduled=[] si no hay canal
 * usable, sin consentimiento o la automatización está apagada.
 */
async function planAdminNotificationJobs(
  db: D1Database, tenant: string,
  args: {
    appointmentId: string; patientId: string; channel: NotifyChannel;
    kind: 'created' | 'rescheduled' | 'cancelled' | 'confirmation';
    startsAt: string; endsAt: string; code: string; serviceName?: string;
    previousStartsAt?: string; explicitConsent: boolean | null; now: Date;
    /** Guarda CAS de la mutación: los avisos solo nacen si ESTA
     *  operación ganó (sin guarda = creación, la fila nace en el batch). */
    guard?: AdminBatchGuard;
  },
): Promise<AdminJobPlan> {
  const empty: AdminJobPlan = { stmts: [], scheduled: [] };
  if (!(await columns(db, 'notification_jobs')).length) return empty;
  const patient = await loadNotifyPatient(db, tenant, args.patientId);
  if (!patient) return empty;
  if (!(await notificationsAllowed(db, tenant, args.patientId, args.explicitConsent))) return empty;
  const automations = await getSetting(db, tenant, 'automations').catch(() => null);
  const tenantTz = await db
    .prepare('SELECT timezone FROM tenants WHERE id = ?')
    .bind(tenant)
    .first<{ timezone: string | null }>()
    .catch(() => null);
  const nowIsoStr = args.now.toISOString();
  const planned: PlannedJob[] = args.kind === 'cancelled' || args.kind === 'confirmation'
    ? (args.channel === 'both' ? (['email', 'messenger'] as const) : [args.channel])
      .map((channel) => args.kind === 'cancelled'
        ? { templateKey: 'appointment_cancelled', kind: 'cancelled' as const, channel, scheduledAt: nowIsoStr }
        : { templateKey: 'appointment_confirmation', kind: 'confirmation' as const, channel, scheduledAt: nowIsoStr })
    : planNotificationJobs(args.startsAt, args.channel, args.now, args.kind, tenantTz?.timezone || 'America/Mexico_City');
  const seen = new Set<string>();
  const scheduled = planned.filter((job) => {
    const rule = automationRule(automations, job.kind);
    if (!rule.enabled || (rule.channels && !rule.channels.has(job.channel))) return false;
    if (job.channel === 'email' && !isEmailRecipient(patient.email)) return false;
    if (job.channel === 'messenger' && !isMessengerPsid(patient.messenger_psid)) return false;
    const dedupe = `${job.kind}:${job.channel}:${job.scheduledAt}`;
    if (seen.has(dedupe)) return false;
    seen.add(dedupe);
    return true;
  });
  if (!scheduled.length) return empty;
  const generation = uid(); // por operación: A->B->A no choca con cancelados
  const payload = sanitizeNotificationPayload({
    appointmentId: args.appointmentId,
    appointmentCode: args.code,
    code: args.code,
    serviceName: args.serviceName ?? '',
    service_name: args.serviceName ?? '',
    startsAt: args.startsAt,
    endsAt: args.endsAt,
    ...(args.previousStartsAt ? { previousStartsAt: args.previousStartsAt } : {}),
    patient_name: patientNameForDisplay(patient.full_name),
    source: 'admin',
  });
  // Idempotencia de avisos: la generación por operación evita chocar
  // con jobs cancelados (A->B->A) y la guarda CAS evita que la
  // operación perdedora de una carrera inserte un segundo aviso; un
  // reintento secuencial ni llega aquí (ya cancelada / mismo horario /
  // confirmación existente se frenan antes en cada ruta).
  const stmts = scheduled.map((job) => db.prepare(
    args.guard
      ? `INSERT OR IGNORE INTO notification_jobs
           (id, tenant_id, appointment_id, patient_id, template_key, channel,
            recipient, payload_json, scheduled_at, status, idempotency_key,
            created_at, updated_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?
          WHERE ${guardExistsSql(args.guard)}`
      : `INSERT OR IGNORE INTO notification_jobs
           (id, tenant_id, appointment_id, patient_id, template_key, channel,
            recipient, payload_json, scheduled_at, status, idempotency_key,
            created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
  ).bind(
    uid(), tenant, args.appointmentId, patient.id, job.templateKey, job.channel,
    job.channel === 'email' ? patient.email!.trim() : patient.messenger_psid!.trim(),
    JSON.stringify({ ...payload, kind: job.kind }),
    job.scheduledAt,
    notificationIdempotencyKey(args.appointmentId, job, generation),
    nowIsoStr, nowIsoStr,
    ...(args.guard ? args.guard.binds : []),
  ));
  return { stmts, scheduled };
}
/** Cancela los jobs pending de la cita (tenant-scoped). Va ANTES de insertar
 *  el aviso nuevo en el batch para no cancelar el que se acaba de crear. */
async function cancelPendingJobsStmt(
  db: D1Database, tenant: string, appointmentId: string, nowIsoStr: string,
  guard?: AdminBatchGuard,
): Promise<D1PreparedStatement[]> {
  if (!(await columns(db, 'notification_jobs')).length) return [];
  return [db.prepare(
    `UPDATE notification_jobs SET status = 'cancelled', updated_at = ?
      WHERE tenant_id = ? AND appointment_id = ? AND status = 'pending'${guard ? ` AND ${guardExistsSql(guard)}` : ''}`,
  ).bind(nowIsoStr, tenant, appointmentId, ...(guard ? guard.binds : []))];
}

// ---------- Espejo Google Calendar (REVIEW-AGENDA A-02) ----------
// Import dinámico como en booking (fireCalendarSync): si Google no está
// conectado/configurado, syncAppointment devuelve not_configured y la cita
// local manda; un fallo jamás revierte la mutación. Tras un 'delete' se
// refrescan los external_busy_slots de la doctora: si no, el evento espejo
// borrado sigue como ocupado fantasma bloqueando el lugar hasta el cron.
type GoogleSyncAction = 'create' | 'update' | 'delete' | 'upsert';
async function googleSync(
  c: Ctx, tenant: string, appointmentId: string, action: GoogleSyncAction, doctorId?: string | null,
): Promise<void> {
  try {
    const mod = await import('../integrations/google-calendar').catch(() => null);
    const fn = mod?.syncAppointment as
      | ((env: Ctx['env'], id: string, a: GoogleSyncAction) => Promise<unknown>) | undefined;
    if (typeof fn !== 'function') return;
    await fn(c.env, appointmentId, action);
    if (action === 'delete' && doctorId) {
      const refresh = mod?.syncBusySlots as
        | ((env: Ctx['env'], tenantId: string, doctorId: string) => Promise<unknown>) | undefined;
      if (typeof refresh === 'function') await refresh(c.env, tenant, doctorId).catch(() => undefined);
    }
  } catch { /* espejo opcional: nunca rompe la cita local */ }
}
function fireGoogleSync(
  c: Ctx, tenant: string, appointmentId: string, action: GoogleSyncAction, doctorId?: string | null,
): void {
  const promise = googleSync(c, tenant, appointmentId, action, doctorId);
  try { c.executionCtx.waitUntil(promise); } catch { void promise; }
}

/** Despacho inmediato tras el commit (confirmación/cancelación/reagendado
 *  no esperan al cron de 5 min): processDueNotificationJobs acotado a la
 *  cita, vía waitUntil, sin bloquear la respuesta. Sin credenciales el
 *  procesador deja test_logged (registrado, NO enviado): no se finge envío
 *  y la respuesta solo reporta jobs programados, no entregados. */
function fireDueNotifications(c: Ctx, appointmentId: string): void {
  const promise = (async () => {
    try {
      const mod = await import('../integrations/cron').catch(() => null);
      const fn = mod?.processDueNotificationJobs as
        | ((env: Ctx['env'], opts: { appointmentId: string }) => Promise<unknown>) | undefined;
      if (typeof fn === 'function') await fn(c.env, { appointmentId });
    } catch { /* el cron de 5 min es la red de seguridad */ }
  })();
  try { c.executionCtx.waitUntil(promise); } catch { void promise; }
}

// ============================ DASHBOARD ============================
adminRouter.get('/dashboard', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const tz = c.env.TIMEZONE || 'America/Mexico_City';
  const today = dayRangeUtc(tz);
  const month = monthRangeUtc(tz); // [inicio mes local, inicio mes siguiente)
  const in7 = new Date(Date.parse(today.start) + 7 * 86400000).toISOString();
  const active = ACTIVE_STATUSES.map(() => '?').join(',');

  const income = (await columns(db, 'payments')).includes('direction') ? " AND direction='income'" : '';
  const [todayCount, upcoming, pending, completedMonth, cancelledMonth, noShowMonth, totalPatients, newPatients, revenueMonth, revenueToday, openConversations, activeServices] =
    await Promise.all([
      scalar(db, `SELECT COUNT(*) n FROM appointments WHERE tenant_id=? AND starts_at>=? AND starts_at<? AND status IN (${active})`, tenant, today.start, today.end, ...ACTIVE_STATUSES),
      scalar(db, `SELECT COUNT(*) n FROM appointments WHERE tenant_id=? AND starts_at>=? AND starts_at<? AND status IN (${active})`, tenant, today.start, in7, ...ACTIVE_STATUSES),
      scalar(db, `SELECT COUNT(*) n FROM appointments WHERE tenant_id=? AND status='pending' AND starts_at>=?`, tenant, today.start),
      scalar(db, `SELECT COUNT(*) n FROM appointments WHERE tenant_id=? AND status='completed' AND starts_at>=? AND starts_at<?`, tenant, month.start, month.end),
      scalar(db, `SELECT COUNT(*) n FROM appointments WHERE tenant_id=? AND status='cancelled' AND starts_at>=? AND starts_at<?`, tenant, month.start, month.end),
      scalar(db, `SELECT COUNT(*) n FROM appointments WHERE tenant_id=? AND status='no_show' AND starts_at>=? AND starts_at<?`, tenant, month.start, month.end),
      scalar(db, `SELECT COUNT(*) n FROM patients WHERE tenant_id=?`, tenant),
      scalar(db, `SELECT COUNT(*) n FROM patients WHERE tenant_id=? AND created_at>=? AND created_at<?`, tenant, month.start, month.end),
      scalar(db, `SELECT COALESCE(SUM(amount_cents),0) n FROM payments WHERE tenant_id=? AND status='paid'${income} AND COALESCE(paid_at,created_at)>=? AND COALESCE(paid_at,created_at)<?`, tenant, month.start, month.end),
      scalar(db, `SELECT COALESCE(SUM(amount_cents),0) n FROM payments WHERE tenant_id=? AND status='paid'${income} AND COALESCE(paid_at,created_at)>=? AND COALESCE(paid_at,created_at)<?`, tenant, today.start, today.end),
      scalar(db, `SELECT COUNT(*) n FROM conversations WHERE tenant_id=? AND status!='closed'`, tenant),
      scalar(db, `SELECT COUNT(*) n FROM services WHERE tenant_id=? AND is_active=1`, tenant),
    ]);

  const byStatusRows = await all(db, `SELECT status, COUNT(*) n FROM appointments WHERE tenant_id=? AND starts_at>=? AND starts_at<? GROUP BY status`, tenant, month.start, month.end).catch(() => []);
  const byStatus: Record<string, number> = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const r of byStatusRows) byStatus[String(r.status)] = num(r.n);

  const last7: { date: string; count: number }[] = [];
  for (let i = 6; i >= 0; i--) {
    const r = dayRangeUtc(tz, -i);
    last7.push({ date: r.date, count: await scalar(db, `SELECT COUNT(*) n FROM appointments WHERE tenant_id=? AND starts_at>=? AND starts_at<? AND status!='cancelled'`, tenant, r.start, r.end) });
  }
  const sql = await apptSelect(db);
  const next = await all(db, `${sql} WHERE a.tenant_id=? AND a.starts_at>=? AND a.status IN (${active}) ORDER BY a.starts_at ASC LIMIT 6`, tenant, nowIso(), ...ACTIVE_STATUSES).catch(() => []);
  const topServices = await all(db,
    `SELECT s.name AS name, COUNT(*) n FROM appointments a JOIN services s ON s.id=a.service_id AND s.tenant_id=a.tenant_id
     WHERE a.tenant_id=? AND a.starts_at>=? AND a.starts_at<? AND a.status!='cancelled' GROUP BY s.id ORDER BY n DESC LIMIT 5`, tenant, month.start, month.end).catch(() => []);
  const tenantRow = await first(db, 'SELECT id, slug, name FROM tenants WHERE id = ?', tenant).catch(() => null);

  return c.json({
    tenant: camelRow(tenantRow), date: today.date, timezone: tz,
    // Misma regla fail-closed que /api/health y el guard de cuentas demo:
    // APP_ENV=production o DEMO_MODE=false => demo:false aunque la otra
    // var diga lo contrario; APP_ENV=demo => true aunque falte DEMO_MODE.
    demo: !isDemoAccessBlocked(c.env, `dashboard${DEMO_EMAIL_SUFFIX}`),
    metrics: {
      appointmentsToday: todayCount, upcoming7Days: upcoming, pending, completedThisMonth: completedMonth,
      cancelledThisMonth: cancelledMonth, noShowThisMonth: noShowMonth, totalPatients, newPatientsThisMonth: newPatients,
      ...(isAdmin(c) ? { revenueThisMonthCents: revenueMonth, revenueTodayCents: revenueToday } : {}),
      openConversations, activeServices,
    },
    byStatus, last7Days: last7,
    nextAppointments: camelRows(next),
    topServices: topServices.map((r) => ({ name: r.name, count: num(r.n) })),
  });
});

// Meta para formularios (clínicas, doctoras, servicios del tenant)
adminRouter.get('/meta', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const [clinics, doctors, services] = await Promise.all([
    all(db, 'SELECT id, name, address, city, phone, email, is_active FROM clinics WHERE tenant_id=? ORDER BY name', tenant).catch(() => []),
    all(db, `SELECT doc.id, CASE WHEN cl.id IS NOT NULL THEN doc.clinic_id END AS clinic_id,
                    doc.full_name, doc.specialty, doc.is_active
             FROM doctors doc
             LEFT JOIN clinics cl ON cl.id = doc.clinic_id AND cl.tenant_id = doc.tenant_id
             WHERE doc.tenant_id=? ORDER BY doc.sort_order, doc.full_name`, tenant).catch(() => []),
    all(db, `${SERVICE_SELECT} WHERE s.tenant_id=? ORDER BY s.sort_order, s.name`, tenant).catch(() => []),
  ]);
  return c.json({ clinics: camelRows(clinics), doctors: camelRows(doctors), services: camelRows(services) });
});

// ============================ CITAS ============================
/** Resta de los ocupados de Google el intervalo de las citas propias ya
 *  espejadas (google_event_id): freeBusy devuelve también esos eventos y
 *  fusiona contiguos (19:20-20:00 + 20:00-20:40 llega como un solo
 *  ocupado 19:20-20:40), así que sin restar, la agenda pinta la misma
 *  cita dos veces y parece empalmada. Solo se resta el tramo exacto de
 *  la cita de la MISMA doctora: un ocupado real que sobresalga queda
 *  visible como resto. Intervalos ilegibles se conservan (fail-closed). */
export function subtractOwnMirrors(external: Row[], mirrors: Row[]): Row[] {
  const own = mirrors
    .map((m) => ({
      doctorId: String(m.doctor_id ?? ''),
      startMs: Date.parse(String(m.starts_at)),
      endMs: Date.parse(String(m.ends_at)),
    }))
    .filter((m) => m.doctorId && !Number.isNaN(m.startMs) && !Number.isNaN(m.endMs) && m.endMs > m.startMs);
  if (!own.length) return external;
  const out: Row[] = [];
  for (const ext of external) {
    const startMs = Date.parse(String(ext.starts_at));
    const endMs = Date.parse(String(ext.ends_at));
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs || !ext.doctor_id) {
      out.push(ext);
      continue;
    }
    let pieces = [{ startMs, endMs }];
    for (const m of own) {
      if (m.doctorId !== String(ext.doctor_id)) continue;
      pieces = pieces.flatMap((p) => {
        if (m.endMs <= p.startMs || m.startMs >= p.endMs) return [p];
        const next: { startMs: number; endMs: number }[] = [];
        if (p.startMs < m.startMs) next.push({ startMs: p.startMs, endMs: m.startMs });
        if (p.endMs > m.endMs) next.push({ startMs: m.endMs, endMs: p.endMs });
        return next;
      });
      if (!pieces.length) break;
    }
    pieces.forEach((p, i) => {
      const startsAt = new Date(p.startMs).toISOString();
      const endsAt = new Date(p.endMs).toISOString();
      out.push({
        ...ext,
        id: pieces.length > 1 ? `${String(ext.id)}-${i}` : ext.id,
        starts_at: startsAt, ends_at: endsAt, start_at: startsAt, end_at: endsAt,
      });
    });
  }
  return out;
}

adminRouter.get('/appointments', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const from = c.req.query('from') || c.req.query('start');
  const to = c.req.query('to') || c.req.query('end');
  const status = c.req.query('status');
  const q = c.req.query('q');
  // A-06: query inválida = 400 (antes: fecha inválida 500, status inválido
  // se ignoraba y devolvía todo).
  const fromMs = from ? Date.parse(from) : NaN;
  const toMs = to ? Date.parse(to) : NaN;
  if ((from && Number.isNaN(fromMs)) || (to && Number.isNaN(toMs))) {
    return fail(c, 400, 'Fecha de rango no válida.', 'invalid_date');
  }
  if (from && to && fromMs >= toMs) {
    return fail(c, 400, 'El rango de fechas está invertido o vacío.', 'invalid_date_range');
  }
  if (status && !(STATUSES as readonly string[]).includes(status)) {
    return fail(c, 400, 'Estado de cita no válido.', 'invalid_status');
  }
  const clauses = ['a.tenant_id = ?'];
  const binds: unknown[] = [tenant];
  // Traslape con el rango: una cita que empieza antes pero sigue dentro se pinta.
  if (from) { clauses.push('a.ends_at > ?'); binds.push(new Date(fromMs).toISOString()); }
  if (to) { clauses.push('a.starts_at < ?'); binds.push(new Date(toMs).toISOString()); }
  if (status) { clauses.push('a.status = ?'); binds.push(status); }
  if (q) { clauses.push('(p.full_name LIKE ? OR a.code LIKE ? OR p.phone LIKE ?)'); binds.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const sql = await apptSelect(db);
  // LIMIT 501 + recorte a 500: la bandera de truncado dice la verdad
  // (exactamente 500 filas ya no se reporta como truncado).
  const rowsPlus = await all(db, `${sql} WHERE ${clauses.join(' AND ')} ORDER BY a.starts_at ASC, a.id ASC LIMIT 501`, ...binds);
  const appointmentsTruncated = rowsPlus.length > 500;
  const items = camelRows(rowsPlus.slice(0, 500));
  // Bloqueos del rango para pintarlos en el calendario. FAIL-CLOSED: sin
  // catch que devuelva vacío — si blocked_slots/external_busy_slots truena, el
  // error propaga (500 saneado de onError) en vez de pintar la agenda
  // como libre con listas vacías falsas. Todo tenant-scoped.
  let blocked: Row[] = [];
  let blockedSlotsTruncated = false;
  let externalBusy: Row[] = [];
  let externalBusyTruncated = false;
  if (from && to) {
    const blockedPlus = await all(db, `${BLOCKED_SLOTS_SELECT} WHERE bs.tenant_id=? AND bs.starts_at < ? AND bs.ends_at > ? ORDER BY bs.starts_at, bs.id LIMIT 501`, tenant, new Date(toMs).toISOString(), new Date(fromMs).toISOString());
    blockedSlotsTruncated = blockedPlus.length > 500;
    blocked = blockedPlus.slice(0, 500);
    // Ocupados del espejo Google en el rango: la UI los pinta «Ocupado en
    // Google» y sin esto un lugar ocupado solo en Google se veía libre y
    // rebotaba 409 al guardar. Solo id/doctora/horario del tenant: nunca
    // external_id ni títulos/datos del evento externo.
    const externalPlus = await all(db, `SELECT ext.id,
            CASE WHEN d.id IS NOT NULL THEN ext.doctor_id END AS doctor_id,
            ext.starts_at, ext.ends_at, ext.starts_at AS start_at, ext.ends_at AS end_at
          FROM external_busy_slots ext
          LEFT JOIN doctors d ON d.id = ext.doctor_id AND d.tenant_id = ext.tenant_id
          WHERE ext.tenant_id=? AND ext.starts_at < ? AND ext.ends_at > ? ORDER BY ext.starts_at, ext.id LIMIT 501`, tenant, new Date(toMs).toISOString(), new Date(fromMs).toISOString());
    externalBusyTruncated = externalPlus.length > 500;
    externalBusy = externalPlus.slice(0, 500);
    // Dedupe visual del espejo: las citas propias ya copiadas a Google
    // vuelven dentro de freeBusy; se resta su intervalo para no pintar
    // la misma cita como cita + «Ocupado en Google» empalmados. Solo
    // citas no canceladas con google_event_id (espejo sí creado), del
    // tenant y del rango, sin depender del filtro de estado de la vista.
    if (externalBusy.length && (await columns(db, 'appointments')).includes('google_event_id')) {
      const mirrors = await all(db,
        `SELECT doctor_id, starts_at, ends_at FROM appointments
          WHERE tenant_id=? AND google_event_id IS NOT NULL AND google_event_id <> ''
            AND status <> 'cancelled' AND starts_at < ? AND ends_at > ?
          ORDER BY starts_at, id LIMIT 2000`,
        tenant, new Date(toMs).toISOString(), new Date(fromMs).toISOString());
      externalBusy = subtractOwnMirrors(externalBusy, mirrors);
    }
  }
  const externalBusySlots = camelRows(externalBusy);
  return c.json({
    appointments: items, items, blockedSlots: camelRows(blocked),
    externalBusySlots, externalBusy: externalBusySlots,
    // truncated = alguna lista del rango se recortó por el LIMIT (la UI
    // ya avisa que los lugares «libres» pueden no serlo); las banderas
    // por lista dicen cuál.
    truncated: appointmentsTruncated || blockedSlotsTruncated || externalBusyTruncated,
    appointmentsTruncated, blockedSlotsTruncated,
    externalBusyTruncated, externalBusySlotsTruncated: externalBusyTruncated,
  });
});

/** Combo servicio/clínica/doctora válido para una cita viva (espejo de
 *  requireClinicDoctor en booking): activos y sin contradicciones entre
 *  la clínica/doctora fijas del servicio y la clínica de la doctora.
 *  is_active ausente (esquemas viejos) se trata como activo. */
function appointmentComboError(
  service: Row | null, clinic: Row | null, doctor: Row | null,
  clinicId: string | null, doctorId: string, requireActive: boolean,
): { status: 409 | 422; error: string; code: string } | null {
  if (requireActive) {
    if (service && num(service.is_active, 1) !== 1) {
      return { status: 409, error: 'Ese servicio está inactivo y no se puede agendar.', code: 'service_inactive' };
    }
    if (clinic && num(clinic.is_active, 1) !== 1) {
      return { status: 409, error: 'Esa clínica está inactiva y no se puede agendar ahí.', code: 'clinic_inactive' };
    }
    if (doctor && num(doctor.is_active, 1) !== 1) {
      return { status: 409, error: 'Esa doctora está inactiva y no se le puede agendar.', code: 'doctor_inactive' };
    }
  }
  if (doctor && str(doctor.clinic_id) && clinicId && str(doctor.clinic_id) !== clinicId) {
    return { status: 422, error: 'Esa doctora no atiende en la clínica elegida.', code: 'doctor_clinic_mismatch' };
  }
  if (service && str(service.clinic_id) && clinicId && str(service.clinic_id) !== clinicId) {
    return { status: 422, error: 'Ese servicio no se ofrece en la clínica elegida.', code: 'service_clinic_mismatch' };
  }
  if (service && doctor && str(service.clinic_id) && str(doctor.clinic_id)
    && str(service.clinic_id) !== str(doctor.clinic_id)) {
    return { status: 422, error: 'Ese servicio no se ofrece en la clínica de esa doctora.', code: 'service_clinic_mismatch' };
  }
  if (service && str(service.doctor_id) && str(service.doctor_id) !== doctorId) {
    return { status: 422, error: 'Ese servicio solo lo realiza otra doctora.', code: 'service_doctor_mismatch' };
  }
  return null;
}

adminRouter.post('/appointments', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const b = await body(c);
  const serviceId = str(b.serviceId ?? b.service_id);
  let clinicId = str(b.clinicId ?? b.clinic_id) || null;
  let doctorId = str(b.doctorId ?? b.doctor_id) || null;
  const startRaw = str(b.startAt ?? b.start_at);
  const startMs = Date.parse(startRaw);
  if (!serviceId || !startRaw || Number.isNaN(startMs)) return fail(c, 400, 'Faltan servicio u horario de la cita.');
  // A-04: al crear solo pending/reserved/confirmed (default confirmed);
  // completed solo como registro walk-in con inicio pasado. Inventado,
  // waiting/in_consultation/cancelled/no_show no se crean desde el panel.
  const statusIn = str(b.status);
  if (statusIn && !['pending', 'reserved', 'confirmed'].includes(statusIn)
    && !(statusIn === 'completed' && startMs < Date.now())) {
    return fail(c, 400, 'Estado inicial de cita no válido.', 'invalid_status');
  }
  const service = await first(db, 'SELECT id, clinic_id, doctor_id, name, category, description, price_cents, currency, duration_minutes, buffer_before_minutes, buffer_after_minutes, is_active, sort_order FROM services WHERE tenant_id=? AND id=?', tenant, serviceId);
  if (!service) return fail(c, 404, 'Servicio no encontrado en este consultorio.');
  // Defaults compatibles: la clínica/doctora fijas del servicio mandan;
  // si no, la primera ACTIVA (antes la primera por id, aunque estuviera
  // inactiva o fuera de la clínica del servicio, y la cita nacía en un
  // lugar donde el servicio no se ofrece).
  if (!clinicId) {
    clinicId = str(service.clinic_id) || str((await first(db,
      'SELECT id FROM clinics WHERE tenant_id=? AND is_active=1 ORDER BY sort_order, id LIMIT 1', tenant).catch(() => null))?.id) || null;
  }
  if (!doctorId) {
    doctorId = str(service.doctor_id) || null;
    if (!doctorId && clinicId) {
      const d = await first(db,
        'SELECT id FROM doctors WHERE tenant_id=? AND clinic_id=? AND is_active=1 ORDER BY sort_order, id LIMIT 1',
        tenant, clinicId).catch(() => null);
      doctorId = str(d?.id) || null;
    }
    if (!doctorId) {
      doctorId = str((await first(db,
        'SELECT id FROM doctors WHERE tenant_id=? AND is_active=1 ORDER BY sort_order, id LIMIT 1', tenant).catch(() => null))?.id) || null;
    }
  }
  if (!doctorId) return fail(c, 400, 'No hay doctora configurada para agendar.');
  const doctor = await first(db, 'SELECT id, clinic_id, is_active FROM doctors WHERE tenant_id=? AND id=?', tenant, doctorId);
  if (!doctor) return fail(c, 404, 'Doctora no encontrada en este consultorio.');
  const clinic = clinicId
    ? await first(db, 'SELECT id, is_active FROM clinics WHERE tenant_id=? AND id=?', tenant, clinicId)
    : null;
  if (clinicId && !clinic) {
    return fail(c, 404, 'Clínica no encontrada en este consultorio.');
  }
  // Misma compatibilidad que la reserva pública (requireClinicDoctor):
  // el panel filtra activos en UI, pero la API aceptaba agendar el
  // servicio inactivo de ejemplo, con doctora de otra clínica o un
  // servicio que solo realiza otra doctora. Activos se exigen para
  // citas vivas; el registro walk-in completed pasado puede ser de un
  // servicio ya desactivado, pero tampoco con combo incompatible.
  const comboError = appointmentComboError(service, clinic, doctor, clinicId, doctorId,
    (statusIn || 'confirmed') !== 'completed');
  if (comboError) return fail(c, comboError.status, comboError.error, comboError.code);
  // FK de paciente ajena = 404 antes de horario: si no, un horario fuera
  // de agenda respondía 422 y revelaba el orden de validación entre
  // tenants. Solo existencia acotada al tenant; no se crea nada aquí.
  const explicitPatientId = str(b.patientId ?? b.patient_id) || null;
  if (explicitPatientId
    && !(await first(db, 'SELECT id FROM patients WHERE tenant_id=? AND id=?', tenant, explicitPatientId))) {
    return fail(c, 404, 'Paciente no encontrada en este consultorio.');
  }

  // Frescura Google + business_hours, igual que la ruta pública (el
  // panel podía agendar domingo/03:00 o sobre un ocupado aún no
  // sincronizado). Antes de crear paciente: un rechazo no deja
  // huérfanos. El walk-in completed pasado es registro histórico y no
  // se valida contra la agenda vigente.
  const duration = Math.max(15, num(service.duration_minutes, 30) + num(service.buffer_after_minutes) + num(service.buffer_before_minutes));
  const startIso = new Date(startMs).toISOString();
  const endIso = new Date(startMs + duration * 60000).toISOString();
  const allowOutside = outsideHoursOverride(c, b);
  if ((statusIn || 'confirmed') !== 'completed') {
    const scheduleError = await checkAdminSchedule(c.env, {
      tenantId: tenant, clinicId, doctorId,
      startMs, endMs: startMs + duration * 60000,
      allowOutsideBusinessHours: allowOutside,
    });
    if (scheduleError) return fail(c, scheduleError.status, scheduleError.error, scheduleError.code);
  }

  // Paciente: existente o nuevo (sin expediente clínico, solo contacto)
  let patientId = str(b.patientId ?? b.patient_id) || null;
  const patientIn = (b.patient && typeof b.patient === 'object' ? b.patient : {}) as Row;
  if (patientId) {
    if (!(await first(db, 'SELECT id FROM patients WHERE tenant_id=? AND id=?', tenant, patientId))) return fail(c, 404, 'Paciente no encontrada en este consultorio.');
  } else {
    const fullName = validatePatientFullName(
      patientIn.fullName ?? patientIn.full_name ?? b.patientName,
    );
    const phone = str(patientIn.phone ?? b.patientPhone);
    const email = str(patientIn.email ?? b.patientEmail);
    if (!fullName || (!phone && !email)) return fail(c, 400, 'Faltan nombre completo válido y un contacto (teléfono o correo) de la paciente.', 'invalid_patient');
    if (email && !isEmailRecipient(email)) return fail(c, 400, 'El correo de la paciente no es válido.', 'invalid_email');
    if (phone && !plausiblePhone(phone)) return fail(c, 400, 'El teléfono de la paciente no es válido; usa 10 dígitos o formato internacional.', 'invalid_phone');
    const existing = email
      ? await first(db, 'SELECT id, full_name FROM patients WHERE tenant_id=? AND lower(email)=lower(?) LIMIT 1', tenant, email)
      : await first(db, 'SELECT id, full_name FROM patients WHERE tenant_id=? AND phone=? LIMIT 1', tenant, phone);
    if (existing) {
      patientId = String(existing.id);
      if (!validatePatientFullName(existing.full_name)) {
        await db.prepare(
          'UPDATE patients SET full_name=?, updated_at=? WHERE tenant_id=? AND id=? AND full_name=?',
        ).bind(fullName, nowIso(), tenant, patientId, existing.full_name).run();
      }
    }
    else {
      patientId = uid();
      await insertRow(db, 'patients', {
        id: patientId, tenant_id: tenant, full_name: fullName, phone: phone || null, email: email || null,
        // Sin PSID vinculado no se promete Messenger: solo-teléfono queda en
        // email (sin correo no habrá job; nunca se usa el teléfono como PSID).
        preferred_channel: email
          ? validNotifyChannel(patientIn.preferredChannel ?? patientIn.preferred_channel)
            ?? validNotifyChannel(b.notifyChannel ?? b.notify_channel) ?? 'email'
          : 'email',
        created_at: nowIso(), updated_at: nowIso(),
      });
    }
  }
  let patientRow = await loadNotifyPatient(db, tenant, patientId);
  if (patientRow && !validatePatientFullName(patientRow.full_name)) {
    const suppliedName = validatePatientFullName(
      patientIn.fullName ?? patientIn.full_name ?? b.patientName,
    );
    if (suppliedName) {
      await db.prepare(
        'UPDATE patients SET full_name=?, updated_at=? WHERE tenant_id=? AND id=? AND full_name=?',
      ).bind(suppliedName, nowIso(), tenant, patientId, patientRow.full_name).run();
      patientRow = await loadNotifyPatient(db, tenant, patientId);
    } else if (
      str(patientIn.fullName ?? patientIn.full_name ?? b.patientName)
    ) {
      // Nombre aportado pero frase/placeholder: se rechaza. Si no se
      // aportó ninguno, la ficha elegida por ID puede agendar y se
      // muestra «Nombre pendiente» hasta que recepción lo corrija.
      return fail(c, 400, 'Falta el nombre completo válido de la paciente; corrígelo en su ficha antes de agendar.', 'invalid_patient');
    }
  }
  // Canal: explícito en la petición > preferido de la paciente > email.
  // Nunca se deriva 'messenger' de tener solo teléfono.
  const notifyChannel: NotifyChannel = validNotifyChannel(b.notifyChannel ?? b.notify_channel)
    ?? validNotifyChannel(patientRow?.preferred_channel) ?? 'email';
  const consent = explicitConsent(b, patientIn);

  if (await checkBlocked(db, tenant, doctorId, clinicId, startIso, endIso)) {
    return fail(c, 409, 'Ese horario está bloqueado en la agenda.', 'blocked');
  }
  if (await checkOverlap(db, tenant, doctorId, startIso, endIso)) {
    return fail(c, 409, 'Ese horario ya está ocupado. Elige otro, por favor.', 'slot_taken');
  }
  const status = statusIn || 'confirmed';
  const id = uid();
  const code = generateAppointmentCode();
  const now = new Date();
  const apptStmt = await insertStmt(db, 'appointments', {
    id, tenant_id: tenant, clinic_id: clinicId, doctor_id: doctorId, service_id: serviceId, patient_id: patientId,
    code, starts_at: startIso, ends_at: endIso, status, notes: str(b.notes) || null, created_by: user(c)?.id ?? null,
    source: 'admin', notify_channel: notifyChannel,
    ...(status === 'confirmed' ? { confirmed_at: now.toISOString() } : {}),
    ...(status === 'completed' ? { completed_at: now.toISOString() } : {}),
    // Solo se registra consentimiento si vino explícito; no se fabrica.
    ...(consent === true ? { consent_given: 1, consent_at: now.toISOString() } : {}),
    price_cents: num(service.price_cents), created_at: nowIso(), updated_at: nowIso(),
  });
  if (!apptStmt) return fail(c, 400, 'La tabla de citas no está disponible todavía.');
  const slots = ACTIVE_STATUSES.includes(status) ? await slotStmts(db, tenant, id, doctorId, clinicId, slotStarts(startMs, duration)) : [];
  // Confirmación + recordatorios 24 h/2 h en el mismo batch (solo activa).
  const jobs = ACTIVE_STATUSES.includes(status)
    ? await planAdminNotificationJobs(db, tenant, {
      appointmentId: id, patientId, channel: notifyChannel, kind: 'created',
      startsAt: startIso, endsAt: endIso, code, serviceName: str(service.name),
      explicitConsent: consent, now,
    })
    : { stmts: [], scheduled: [] };
  const consentStmts: D1PreparedStatement[] = [];
  const consentColumns = consent === true ? await columns(db, 'consents') : [];
  if (consent === true && consentColumns.length) {
    // version = aviso vigente aceptado; solo si la columna existe en
    // esta DB (esquemas viejos sin ella no deben tronar la reserva).
    const withVersion = consentColumns.includes('version');
    consentStmts.push(db.prepare(
      withVersion
        ? `INSERT INTO consents
             (id, tenant_id, patient_id, appointment_id, type, granted, version, granted_at, created_at)
           VALUES (?, ?, ?, ?, 'notifications', 1, ?, ?, ?)`
        : `INSERT INTO consents
             (id, tenant_id, patient_id, appointment_id, type, granted, granted_at, created_at)
           VALUES (?, ?, ?, ?, 'notifications', 1, ?, ?)`,
    ).bind(
      uid(), tenant, patientId, id,
      ...(withVersion ? [PRIVACY_NOTICE_VERSION] : []),
      now.toISOString(), now.toISOString(),
    ));
  }
  try {
    await db.batch([apptStmt, ...slots, ...jobs.stmts, ...consentStmts]); // atómico: UNIQUE de slots evita sobreventa
  } catch {
    return fail(c, 409, 'Ese horario acaba de ocuparse. Elige otro, por favor.', 'slot_taken');
  }
  if (ACTIVE_STATUSES.includes(status)) fireGoogleSync(c, tenant, id, 'create', doctorId);
  if (jobs.scheduled.length) fireDueNotifications(c, id);
  await statusHistory(db, tenant, id, null, status, user(c)?.id);
  await audit(c, tenant, 'appointment.create', 'appointment', id, {
    status, startAt: startIso, notifyChannel, notificationsScheduled: jobs.scheduled.length,
    ...(allowOutside && status !== 'completed' ? { outsideBusinessHoursOverride: true } : {}),
  });
  return c.json({
    appointment: camelRow(await getAppointment(db, tenant, id)),
    notificationsScheduled: jobs.scheduled.length,
  }, 201);
});

adminRouter.patch('/appointments/:id', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const id = c.req.param('id');
  const current = await first(db, 'SELECT id, clinic_id, doctor_id, service_id, patient_id, code, starts_at, ends_at, status, notify_channel, notes, internal_notes, updated_at FROM appointments WHERE tenant_id=? AND id=?', tenant, id);
  if (!current) return fail(c, 404, 'Cita no encontrada.');
  const b = await body(c);
  // Guarda optimista updatedAt (la UI la manda al editar): si la cita
  // cambió desde que se abrió el modal, 409 sin pisar nada. Además el
  // UPDATE del batch lleva CAS SIEMPRE sobre la fila leída
  // (status/starts_at/updated_at), mande o no la UI updatedAt, y todo
  // lo secundario (slots/jobs) va condicionado a la guarda de ESTA
  // operación: la ventana entre lectura y batch ya no pisa ni libera
  // nada si otra operación ganó (ver AdminBatchGuard).
  const expectedUpdatedAtRaw = b.updatedAt ?? b.updated_at;
  if (expectedUpdatedAtRaw !== undefined && expectedUpdatedAtRaw !== null
    && (typeof expectedUpdatedAtRaw !== 'string' || !expectedUpdatedAtRaw.trim())) {
    return fail(c, 400, 'updatedAt no válido.', 'invalid_updated_at');
  }
  const expectedUpdatedAt = typeof expectedUpdatedAtRaw === 'string' && expectedUpdatedAtRaw.trim()
    ? expectedUpdatedAtRaw.trim() : null;
  if (expectedUpdatedAt && expectedUpdatedAt !== String(current.updated_at ?? '')) {
    return fail(c, 409, 'Esta cita cambió mientras la editabas. Recarga la agenda e inténtalo de nuevo.', 'appointment_changed');
  }
  const data: Row = {};
  const channelIn = validNotifyChannel(b.notifyChannel ?? b.notify_channel);
  if (channelIn) data.notify_channel = channelIn;
  if (b.notes !== undefined) data.notes = str(b.notes).slice(0, 2000) || null;
  if (b.serviceId ?? b.service_id) {
    data.service_id = str(b.serviceId ?? b.service_id);
    if (!(await assertBelongs(db, 'services', tenant, String(data.service_id)))) return fail(c, 404, 'Servicio no encontrado en este consultorio.');
  }
  if (b.doctorId ?? b.doctor_id) {
    data.doctor_id = str(b.doctorId ?? b.doctor_id);
    if (!(await assertBelongs(db, 'doctors', tenant, String(data.doctor_id)))) return fail(c, 404, 'Doctora no encontrada en este consultorio.');
  }
  if (b.clinicId ?? b.clinic_id) {
    data.clinic_id = str(b.clinicId ?? b.clinic_id);
    if (!(await assertBelongs(db, 'clinics', tenant, String(data.clinic_id)))) return fail(c, 404, 'Clínica no encontrada en este consultorio.');
  }
  let newStatus = str(current.status);
  if (b.status !== undefined) {
    if (!(STATUSES as readonly string[]).includes(str(b.status))) return fail(c, 400, 'Estado de cita no válido.');
    newStatus = str(b.status); data.status = newStatus;
  }
  const doctorId = str(data.doctor_id ?? current.doctor_id);
  const clinicId = (data.clinic_id ?? current.clinic_id) as string | null;
  const serviceId = str(data.service_id ?? current.service_id);
  const service = await first(db, 'SELECT id, clinic_id, doctor_id, name, category, description, price_cents, currency, duration_minutes, buffer_before_minutes, buffer_after_minutes, is_active, sort_order FROM services WHERE tenant_id=? AND id=?', tenant, serviceId);
  const duration = Math.max(15, num(service?.duration_minutes, Math.round((Date.parse(String(current.ends_at)) - Date.parse(String(current.starts_at))) / 60000) || 30) + num(service?.buffer_after_minutes) + num(service?.buffer_before_minutes));

  const startRaw = str(b.startAt ?? b.start_at);
  // A-06: startAt inválido = 400 (antes RangeError en toISOString -> 500).
  if (startRaw && Number.isNaN(Date.parse(startRaw))) {
    return fail(c, 400, 'Horario no válido.', 'invalid_start');
  }
  const wasActive = ACTIVE_STATUSES.includes(String(current.status));
  const willBeActive = ACTIVE_STATUSES.includes(newStatus);
  // Hold temporal Messenger sin consentimiento: el panel solo puede
  // liberarlo (cancelar); confirmarlo/reagendarlo aquí saltaría el
  // aviso de privacidad y fabricaría folio/avisos sin aceptación.
  const isMessengerHold =
    String(current.status) === 'pending' &&
    typeof current.internal_notes === 'string' &&
    current.internal_notes.startsWith('hold:messenger:v1 expires_at=');
  if (isMessengerHold && !['pending', 'cancelled'].includes(newStatus)) {
    return fail(c, 409, 'Es un apartado temporal sin confirmar: solo la paciente puede confirmarlo aceptando el aviso de privacidad, o se libera solo al vencer.', 'appointment_hold_unconfirmed');
  }
  if (isMessengerHold && startRaw && new Date(startRaw).toISOString() !== new Date(String(current.starts_at)).toISOString()) {
    return fail(c, 409, 'Es un apartado temporal sin confirmar: no se reagenda desde el panel.', 'appointment_hold_unconfirmed');
  }
  // Si el destino es no-activo no se mueve ni se valida traslape/bloqueo
  // del nuevo horario: cancelar/cerrar no debe rebotar por el horario.
  const rescheduling = willBeActive && !!startRaw
    && new Date(startRaw).toISOString() !== new Date(String(current.starts_at)).toISOString();

  // A-04: matriz de transiciones en servidor (mismo estado = idempotente).
  // Desviación documentada: confirmed/waiting -> completed directo se
  // permite (cierre sin pasar por in_consultation; lo exige el flujo A-01
  // de cerrar desde confirmada). Terminales solo reabren a confirmed con
  // clinic_admin/superadmin e inicio futuro.
  const fromStatus = String(current.status);
  const TRANSITIONS: Record<string, string[]> = {
    pending: ['confirmed', 'cancelled'],
    reserved: ['confirmed', 'waiting', 'cancelled', 'no_show'],
    confirmed: ['waiting', 'cancelled', 'no_show', 'completed'],
    waiting: ['in_consultation', 'cancelled', 'no_show', 'completed'],
    in_consultation: ['completed'],
    completed: [], no_show: [], cancelled: [],
  };
  const reopening = ['completed', 'no_show', 'cancelled'].includes(fromStatus) && newStatus === 'confirmed';
  if (newStatus !== fromStatus && !(TRANSITIONS[fromStatus] ?? []).includes(newStatus)) {
    const finalMs = Date.parse(startRaw || String(current.starts_at));
    if (!reopening || !isAdmin(c) || !(finalMs > Date.now())) {
      return fail(c, 409, `No se puede pasar de '${fromStatus}' a '${newStatus}'.`, 'invalid_transition');
    }
  }
  // Hora en terminal: no se ignora en silencio. Cambiar el inicio de una
  // cita completed/cancelled/no_show sin reabrirla es 422 (la UI debe
  // deshabilitar el campo o reabrir a confirmed con inicio futuro). Al
  // cerrar/cancelar una activa con hora distinta, la hora no se mueve y
  // se reporta explícito en ignoredFields de la respuesta.
  const startChanged = !!startRaw
    && new Date(startRaw).toISOString() !== new Date(String(current.starts_at)).toISOString();
  if (startChanged && ['completed', 'cancelled', 'no_show'].includes(fromStatus) && !reopening) {
    return fail(c, 422, 'Una cita cerrada no se puede reagendar: reábrela a confirmada con un horario futuro o crea una cita nueva.', 'terminal_time_locked');
  }
  const ignoredFields = startChanged && !willBeActive && !reopening ? ['startAt'] : [];
  // Sellos A-04 (se limpian al reabrir).
  const stampNow = new Date().toISOString();
  if (newStatus === 'confirmed' && fromStatus !== 'confirmed') {
    data.confirmed_at = stampNow;
    if (reopening) { data.cancelled_at = null; data.cancellation_reason = null; data.completed_at = null; }
  }
  if (newStatus === 'cancelled' && fromStatus !== 'cancelled') {
    data.cancelled_at = stampNow;
    const reason = str(b.cancellationReason ?? b.cancellation_reason ?? b.reason).slice(0, 500);
    if (reason) data.cancellation_reason = reason;
  }
  if (newStatus === 'completed' && fromStatus !== 'completed') data.completed_at = stampNow;

  // Notificaciones según la transición (mismo batch que el UPDATE):
  // cancelar => cancelar pending + job appointment_cancelled;
  // completed/no_show => cancelar pending (recordatorios de cita cerrada);
  // reagendar activa => cancelar pending viejos + aviso + recordatorios
  // nuevos; reactivar => cancelar pending + confirmación/recordatorios.
  const now = new Date();
  const channel: NotifyChannel = channelIn ?? validNotifyChannel(current.notify_channel) ?? 'email';
  const cancelling = newStatus === 'cancelled' && String(current.status) !== 'cancelled';
  const closing = (newStatus === 'completed' || newStatus === 'no_show') && String(current.status) !== newStatus;
  const reactivating = willBeActive && !wasActive;
  const finalStartMs = Date.parse(rescheduling || reactivating ? (startRaw || String(current.starts_at)) : String(current.starts_at));
  const finalStartIso = Number.isNaN(finalStartMs) ? String(current.starts_at) : new Date(finalStartMs).toISOString();
  const finalEndIso = rescheduling || reactivating || (willBeActive && (data.doctor_id || data.service_id))
    ? new Date(finalStartMs + duration * 60000).toISOString() : String(current.ends_at);
  // CAS + guarda de batch: el UPDATE solo gana si la fila sigue como se
  // leyó (status/starts_at/updated_at); slots y avisos solo se tocan si
  // la fila quedó como ESTA operación la dejó (sello único). La rama que
  // mueve slots guarda starts_at normalizado; la otra no toca starts_at
  // y la guarda usa el valor almacenado tal cual.
  const movesSlots = rescheduling || reactivating || (willBeActive && !!(data.doctor_id || data.service_id));
  const opStamp = operationStamp(now);
  if (cancelling) data.cancelled_at = opStamp;
  const batchGuard: AdminBatchGuard = {
    conditionSql: 'id = ? AND tenant_id = ? AND status IS ? AND starts_at IS ? AND updated_at = ?',
    binds: [id, tenant, newStatus, movesSlots ? finalStartIso : current.starts_at, opStamp],
  };
  // Combo final válido cuando la cita queda viva y algo del combo cambia
  // o se reactiva (mismo criterio que al crear): cambiar a un servicio
  // inactivo o a una doctora de otra clínica no debe colarse por PATCH.
  // Cerrar/cancelar o mover solo la hora de una cita ya viva no se bloquea
  // porque el servicio se haya desactivado después de agendarla.
  if (willBeActive && (reactivating || data.service_id || data.doctor_id || data.clinic_id)) {
    const [clinicRow, doctorRow] = await Promise.all([
      clinicId ? first(db, 'SELECT id, is_active FROM clinics WHERE tenant_id=? AND id=?', tenant, clinicId) : Promise.resolve(null),
      first(db, 'SELECT id, clinic_id, is_active FROM doctors WHERE tenant_id=? AND id=?', tenant, doctorId),
    ]);
    const comboError = appointmentComboError(service, clinicRow, doctorRow, clinicId, doctorId, true);
    if (comboError) return fail(c, comboError.status, comboError.error, comboError.code);
  }
  const jobStmts: D1PreparedStatement[] = [];
  let notificationsScheduled = 0;
  const confirming = newStatus === 'confirmed' && ['pending', 'reserved'].includes(fromStatus) && !rescheduling;
  if (confirming) {
    // A-01.5: aviso de confirmación sin duplicar recordatorios; si ya hay
    // una confirmación pending/sent (p. ej. se programó al crear reserved)
    // no se encola otra.
    const existing = (await columns(db, 'notification_jobs')).length
      ? await first(db,
        `SELECT id FROM notification_jobs
          WHERE tenant_id = ? AND appointment_id = ? AND template_key = 'appointment_confirmation'
            AND status IN ('pending', 'processing', 'sent') LIMIT 1`, tenant, id).catch(() => null)
      : null;
    if (!existing) {
      const plan = await planAdminNotificationJobs(db, tenant, {
        appointmentId: id, patientId: String(current.patient_id), channel,
        kind: 'confirmation', startsAt: finalStartIso, endsAt: finalEndIso,
        code: str(current.code), serviceName: str(service?.name),
        explicitConsent: explicitConsent(b), now, guard: batchGuard,
      });
      jobStmts.push(...plan.stmts);
      notificationsScheduled = plan.scheduled.length;
    }
  }
  if (cancelling || closing || reactivating || (rescheduling && willBeActive)) {
    jobStmts.push(...await cancelPendingJobsStmt(db, tenant, id, now.toISOString(), batchGuard));
    if (!closing && (wasActive || reactivating)) {
      const plan = await planAdminNotificationJobs(db, tenant, {
        appointmentId: id, patientId: String(current.patient_id), channel,
        kind: cancelling ? 'cancelled' : rescheduling && wasActive ? 'rescheduled' : 'created',
        startsAt: finalStartIso, endsAt: finalEndIso, code: str(current.code),
        serviceName: str(service?.name),
        previousStartsAt: rescheduling ? String(current.starts_at) : undefined,
        explicitConsent: explicitConsent(b), now, guard: batchGuard,
      });
      jobStmts.push(...plan.stmts);
      notificationsScheduled = plan.scheduled.length;
    }
  }
  // Cambio de doctora: el evento espejo vive en el calendario de la doctora
  // anterior y syncAppointment resuelve el calendario desde la fila actual,
  // así que el delete va ANTES del UPDATE (esperado, best-effort: un fallo
  // de Google no bloquea la mutación local). Después se hace upsert.
  const doctorChanged = !!data.doctor_id && str(data.doctor_id) !== String(current.doctor_id);
  let googleDeletedOld = false;
  const deleteOldGoogleEvent = async () => {
    if (doctorChanged && wasActive && !googleDeletedOld) {
      await googleSync(c, tenant, id, 'delete', String(current.doctor_id));
      googleDeletedOld = true;
    }
  };

  // UPDATE CAS primero en el batch: si perdió la carrera cambia 0 filas
  // y los secundarios guardados no tocan slots ni avisos. Si un slot
  // nuevo choca, el batch entero se revierte: el horario original NO se
  // libera por una reagenda fallida.
  const casBinds = [fromStatus, current.starts_at, current.updated_at, tenant, id];
  // WHERE CAS literal en cada UPDATE (con tenant_id visible para la
  // auditoría tenant): status/starts_at/updated_at de la lectura +
  // tenant_id + id, binds en casBinds en ese orden.
  let updateChanges: number | null = null;
  if (movesSlots) {
    const startMs = Date.parse(startRaw || String(current.starts_at));
    if (Number.isNaN(startMs)) return fail(c, 400, 'Horario no válido.');
    const startIso = new Date(startMs).toISOString();
    const endIso = new Date(startMs + duration * 60000).toISOString();
    // Frescura Google + business_hours del horario destino (misma
    // guarda que al crear): reagendar/reactivar/cambiar doctora o
    // servicio no puede caer domingo/03:00 ni sobre un ocupado de
    // Google aún no sincronizado. Cancelar/cerrar/editar notas no
    // pasa por aquí (movesSlots/willBeActive), así que nunca rebota
    // por la agenda. El override fuera de horario es solo admin y
    // jamás salta el stale.
    if (willBeActive) {
      const scheduleError = await checkAdminSchedule(c.env, {
        tenantId: tenant, clinicId, doctorId,
        startMs, endMs: startMs + duration * 60000,
        allowOutsideBusinessHours: outsideHoursOverride(c, b),
      });
      if (scheduleError) return fail(c, scheduleError.status, scheduleError.error, scheduleError.code);
    }
    // excludeAppointmentId solo si la cita estaba activa: su espejo Google
    // (google_event_id) se resta del ocupado externo para no bloquearse a
    // sí misma al reagendar traslapando su horario actual. Una terminal
    // que reabre no tiene espejo vigente que restar.
    if (await checkBlocked(db, tenant, doctorId, clinicId, startIso, endIso, wasActive ? id : undefined)) return fail(c, 409, 'Ese horario está bloqueado en la agenda.', 'blocked');
    if (await checkOverlap(db, tenant, doctorId, startIso, endIso, id)) return fail(c, 409, 'Ese horario ya está ocupado. Elige otro, por favor.', 'slot_taken');
    data.starts_at = startIso; data.ends_at = endIso;
    const cols = await columns(db, 'appointments');
    const entries = Object.entries({ ...data, updated_at: opStamp }).filter(([k, v]) => cols.includes(k) && v !== undefined);
    const stmts: D1PreparedStatement[] = [
      db.prepare(`UPDATE appointments SET ${entries.map(([k]) => `${k}=?`).join(',')} WHERE status IS ? AND starts_at IS ? AND updated_at IS ? AND tenant_id=? AND id=?`)
        .bind(...entries.map(([, v]) => v as string | number | null), ...casBinds),
    ];
    if ((await columns(db, 'appointment_slots')).length) {
      stmts.push(db.prepare(
        `DELETE FROM appointment_slots WHERE tenant_id=? AND appointment_id=? AND ${guardExistsSql(batchGuard)}`,
      ).bind(tenant, id, ...batchGuard.binds));
    }
    if (willBeActive) stmts.push(...await slotStmts(db, tenant, id, doctorId, clinicId, slotStarts(startMs, duration), batchGuard));
    stmts.push(...jobStmts);
    await deleteOldGoogleEvent();
    try {
      const results = await db.batch(stmts);
      updateChanges = results[0]?.meta?.changes ?? null;
    } catch {
      // La cita local no cambió: restaurar el espejo borrado de la doctora anterior.
      if (googleDeletedOld) fireGoogleSync(c, tenant, id, 'upsert', String(current.doctor_id));
      return fail(c, 409, 'Ese horario acaba de ocuparse. Elige otro, por favor.', 'slot_taken');
    }
  } else {
    const cols = await columns(db, 'appointments');
    const entries = Object.entries({ ...data, updated_at: opStamp })
      .filter(([k, v]) => cols.includes(k) && v !== undefined && k !== 'id' && k !== 'tenant_id');
    const stmts: D1PreparedStatement[] = [
      db.prepare(`UPDATE appointments SET ${entries.map(([k]) => `${k}=?`).join(',')} WHERE status IS ? AND starts_at IS ? AND updated_at IS ? AND tenant_id=? AND id=?`)
        .bind(...entries.map(([, v]) => v as string | number | null), ...casBinds),
    ];
    if (!willBeActive && wasActive && (await columns(db, 'appointment_slots')).length) {
      stmts.push(db.prepare(
        `DELETE FROM appointment_slots WHERE tenant_id=? AND appointment_id=? AND ${guardExistsSql(batchGuard)}`,
      ).bind(tenant, id, ...batchGuard.binds));
    }
    stmts.push(...jobStmts);
    await deleteOldGoogleEvent();
    try {
      const results = await db.batch(stmts);
      updateChanges = results[0]?.meta?.changes ?? null;
    } catch (err) {
      if (googleDeletedOld) fireGoogleSync(c, tenant, id, 'upsert', String(current.doctor_id));
      throw err;
    }
  }
  if (updateChanges === 0) {
    // Carrera entre la lectura y el batch: el CAS no tocó la cita y los
    // secundarios guardados tampoco tocaron slots ni avisos. No se
    // dispara espejo ni despacho, y se restaura el espejo de la doctora
    // anterior si el cambio de doctora ya lo había borrado.
    if (googleDeletedOld) fireGoogleSync(c, tenant, id, 'upsert', String(current.doctor_id));
    return fail(c, 409, 'Esta cita cambió mientras la editabas. Recarga la agenda e inténtalo de nuevo.', 'appointment_changed');
  }
  // Espejo Google tras el batch (no bloqueante): cancelar o cerrar una cita
  // futura borra el evento (y refresca busy: sin fantasma bloqueando);
  // reagendar/reactivar/cambiar doctora, servicio o clínica lo actualiza.
  if (cancelling || (closing && Date.parse(finalStartIso) > Date.now())) {
    fireGoogleSync(c, tenant, id, 'delete', doctorId);
  } else if (willBeActive && (rescheduling || reactivating || doctorChanged || data.service_id || data.clinic_id)) {
    fireGoogleSync(c, tenant, id, doctorChanged || reactivating ? 'upsert' : 'update', doctorId);
  }
  if (notificationsScheduled > 0) fireDueNotifications(c, id);
  if (newStatus !== fromStatus || rescheduling) {
    await statusHistory(db, tenant, id, fromStatus, newStatus, user(c)?.id,
      rescheduling ? `Reagendada en panel: ${String(current.starts_at)} -> ${finalStartIso}`
        : cancelling ? (str(data.cancellation_reason) || undefined) : undefined);
  }
  await audit(c, tenant, rescheduling ? 'appointment.reschedule' : 'appointment.update', 'appointment', id, {
    status: newStatus, notificationsScheduled,
    ...(movesSlots && willBeActive && outsideHoursOverride(c, b)
      ? { outsideBusinessHoursOverride: true } : {}),
  });
  return c.json({
    appointment: camelRow(await getAppointment(db, tenant, id)), notificationsScheduled,
    ...(ignoredFields.length ? { ignoredFields, detail: 'La hora no se movió: la cita se cerró/canceló en su horario original.' } : {}),
  });
});

adminRouter.post('/appointments/:id/cancel', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const id = c.req.param('id');
  const current = await first(db,
    'SELECT id, clinic_id, doctor_id, service_id, patient_id, code, starts_at, ends_at, status, notify_channel, updated_at FROM appointments WHERE tenant_id=? AND id=?',
    tenant, id);
  if (!current) return fail(c, 404, 'Cita no encontrada.');
  // A-04: guarda como el motor: ya cancelada 409; terminales/en consulta 422.
  if (String(current.status) === 'cancelled') {
    return fail(c, 409, 'Esta cita ya está cancelada.', 'already_cancelled');
  }
  if (!['pending', 'reserved', 'confirmed', 'waiting'].includes(String(current.status))) {
    return fail(c, 422, 'Esta cita ya no se puede cancelar desde el panel.', 'not_cancellable');
  }
  const b = await body(c);
  // Misma guarda optimista que PATCH si la UI manda updatedAt al cancelar.
  const expectedUpdatedAtRaw = b.updatedAt ?? b.updated_at;
  if (expectedUpdatedAtRaw !== undefined && expectedUpdatedAtRaw !== null
    && (typeof expectedUpdatedAtRaw !== 'string' || !expectedUpdatedAtRaw.trim())) {
    return fail(c, 400, 'updatedAt no válido.', 'invalid_updated_at');
  }
  const expectedUpdatedAt = typeof expectedUpdatedAtRaw === 'string' && expectedUpdatedAtRaw.trim()
    ? expectedUpdatedAtRaw.trim() : null;
  if (expectedUpdatedAt && expectedUpdatedAt !== String(current.updated_at ?? '')) {
    return fail(c, 409, 'Esta cita cambió mientras la editabas. Recarga la agenda e inténtalo de nuevo.', 'appointment_changed');
  }
  const now = new Date();
  const wasActive = true; // la guarda de arriba solo deja estados cancelables
  const service = await first(db, 'SELECT id, name FROM services WHERE tenant_id=? AND id=?', tenant, String(current.service_id)).catch(() => null);
  // CAS + guarda de batch (como PATCH): el UPDATE solo gana si la cita
  // sigue como se leyó; liberar slots, cancelar pending y el aviso de
  // cancelación solo ocurren si ESTA operación la canceló. La perdedora
  // de una doble cancelación concurrente no duplica el aviso ni cancela
  // el de la ganadora.
  const opStamp = operationStamp(now);
  const batchGuard: AdminBatchGuard = {
    conditionSql: "id = ? AND tenant_id = ? AND status = 'cancelled' AND cancelled_at = ? AND updated_at = ?",
    binds: [id, tenant, opStamp, opStamp],
  };
  // Cancelar pending (confirmación/recordatorios) + aviso de cancelación,
  // en el mismo batch que la cita. Sin aviso si ya estaba completed/no_show.
  const plan = wasActive
    ? await planAdminNotificationJobs(db, tenant, {
      appointmentId: id, patientId: String(current.patient_id),
      channel: validNotifyChannel(b.notifyChannel ?? b.notify_channel)
        ?? validNotifyChannel(current.notify_channel) ?? 'email',
      kind: 'cancelled', startsAt: String(current.starts_at), endsAt: String(current.ends_at),
      code: str(current.code), serviceName: str(service?.name),
      explicitConsent: explicitConsent(b), now, guard: batchGuard,
    })
    : { stmts: [], scheduled: [] };
  const cancelReason = str(b.cancellationReason ?? b.cancellation_reason ?? b.reason).slice(0, 500) || null;
  const stmts = [db.prepare(
    `UPDATE appointments SET status=?, cancelled_at=?, cancellation_reason=?, updated_at=?
      WHERE status IS ? AND starts_at IS ? AND updated_at IS ? AND tenant_id=? AND id=?`,
  ).bind('cancelled', opStamp, cancelReason, opStamp,
    current.status, current.starts_at, current.updated_at, tenant, id)];
  if ((await columns(db, 'appointment_slots')).length) {
    stmts.push(db.prepare(
      `DELETE FROM appointment_slots WHERE tenant_id=? AND appointment_id=? AND ${guardExistsSql(batchGuard)}`,
    ).bind(tenant, id, ...batchGuard.binds));
  }
  stmts.push(...await cancelPendingJobsStmt(db, tenant, id, now.toISOString(), batchGuard), ...plan.stmts);
  const cancelResults = await db.batch(stmts);
  if ((cancelResults[0]?.meta?.changes ?? null) === 0) {
    // Perdió la carrera: si la ganadora la canceló, para el panel es
    // "ya está cancelada" (idempotente); si la reagendó/cerró, cambió.
    const fresh = await first(db, 'SELECT status FROM appointments WHERE tenant_id=? AND id=?', tenant, id).catch(() => null);
    if (String(fresh?.status) === 'cancelled') {
      return fail(c, 409, 'Esta cita ya está cancelada.', 'already_cancelled');
    }
    return fail(c, 409, 'Esta cita cambió mientras la editabas. Recarga la agenda e inténtalo de nuevo.', 'appointment_changed');
  }
  // Borra el evento espejo y refresca busy: el fantasma no bloquea el lugar.
  fireGoogleSync(c, tenant, id, 'delete', String(current.doctor_id));
  if (plan.scheduled.length) fireDueNotifications(c, id);
  await statusHistory(db, tenant, id, String(current.status), 'cancelled', user(c)?.id, cancelReason ?? undefined);
  await audit(c, tenant, 'appointment.cancel', 'appointment', id, { notificationsScheduled: plan.scheduled.length });
  return c.json({
    ok: true, appointment: camelRow(await getAppointment(db, tenant, id)),
    notificationsScheduled: plan.scheduled.length,
  });
});

// ============================ LISTA DE ESPERA ============================
// Salida admin de la waitlist pública (REVIEW-MANAGE #1: era un buzón sin
// salida). Roles operativos: clinic_admin, doctor y receptionist
// (superadmin pasa cualquier requireRole; con ?tenantId= opera otro tenant).
// Esquema (0001_init.sql): status IN ('waiting','contacted','booked',
// 'cancelled','expired') — NO existe 'converted': se acepta como alias de
// entrada y se persiste/responde 'booked'. 'expired' no se acepta como
// destino por PATCH (lo pondrá el cron/expiración, no la UI).
const waitlistRoles = requireRole('clinic_admin', 'doctor', 'receptionist');
const WAITLIST_STATUSES = ['waiting', 'contacted', 'booked', 'cancelled', 'expired'] as const;
// Transiciones permitidas (mismo estado = idempotente). 'booked' es terminal:
// una conversión ya hecha no se cancela desde la lista (se cancela la cita).
// 'cancelled'/'expired' pueden reabrirse a 'waiting' si fue error de captura.
const WAITLIST_TRANSITIONS: Record<string, string[]> = {
  waiting: ['waiting', 'contacted', 'booked', 'cancelled'],
  contacted: ['contacted', 'waiting', 'booked', 'cancelled'],
  booked: ['booked'],
  cancelled: ['cancelled', 'waiting'],
  expired: ['expired', 'waiting'],
};
// Ids solo si la fila enlazada pertenece al mismo tenant: la captura pública
// no validaba clinic/doctor (REVIEW-MANAGE #2), así que un id de otro tenant
// no debe filtrarse ni resolverse a nombre en el panel.
const WAITLIST_SELECT = `
  SELECT w.id, w.tenant_id,
         CASE WHEN cl.id IS NOT NULL THEN w.clinic_id END AS clinic_id,
         CASE WHEN s.id IS NOT NULL THEN w.service_id END AS service_id,
         CASE WHEN d.id IS NOT NULL THEN w.doctor_id END AS doctor_id,
         CASE WHEN p.id IS NOT NULL THEN w.patient_id END AS patient_id,
         CASE WHEN a.id IS NOT NULL THEN w.appointment_id END AS appointment_id,
         w.full_name, w.phone, w.email, w.preferred_date, w.preferred_time,
         w.notify_channel, w.consent_given, w.consent_at, w.status, w.notes,
         w.created_at, w.updated_at,
         s.name AS service_name, cl.name AS clinic_name, d.full_name AS doctor_name
  FROM waitlist w
  LEFT JOIN services s ON s.id = w.service_id AND s.tenant_id = w.tenant_id
  LEFT JOIN clinics cl ON cl.id = w.clinic_id AND cl.tenant_id = w.tenant_id
  LEFT JOIN doctors d ON d.id = w.doctor_id AND d.tenant_id = w.tenant_id
  LEFT JOIN patients p ON p.id = w.patient_id AND p.tenant_id = w.tenant_id
  LEFT JOIN appointments a ON a.id = w.appointment_id AND a.tenant_id = w.tenant_id`;
async function getWaitlistEntry(db: D1Database, tenant: string, id: string): Promise<Row | null> {
  return first(db, `${WAITLIST_SELECT} WHERE w.tenant_id = ? AND w.id = ?`, tenant, id);
}

// GET /waitlist?status=waiting|contacted|booked|converted|cancelled|expired|all
//             &date=YYYY-MM-DD&q=texto&limit=200
// Sin ?status devuelve la cola activa (waiting+contacted), FIFO por fecha
// preferida y luego captura. counts = totales del tenant (para badges).
adminRouter.get('/waitlist', waitlistRoles, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const statusRaw = str(c.req.query('status'));
  const status = statusRaw === 'converted' ? 'booked' : statusRaw;
  if (status && status !== 'all' && !(WAITLIST_STATUSES as readonly string[]).includes(status)) {
    return fail(c, 400, 'Estado de lista de espera no válido.', 'invalid_status');
  }
  const date = str(c.req.query('date') ?? c.req.query('preferredDate'));
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail(c, 400, 'Fecha no válida (YYYY-MM-DD).', 'invalid_date');
  const q = str(c.req.query('q'));
  const limit = Math.min(500, Math.max(1, Math.round(num(c.req.query('limit'), 200)) || 200));
  const clauses = ['w.tenant_id = ?'];
  const binds: unknown[] = [tenant];
  if (!status) { clauses.push("w.status IN ('waiting','contacted')"); }
  else if (status !== 'all') { clauses.push('w.status = ?'); binds.push(status); }
  if (date) { clauses.push('w.preferred_date = ?'); binds.push(date); }
  if (q) { clauses.push('(w.full_name LIKE ? OR w.phone LIKE ? OR w.email LIKE ?)'); binds.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const rows = await all(db,
    `${WAITLIST_SELECT} WHERE ${clauses.join(' AND ')}
     ORDER BY (w.preferred_date IS NULL), w.preferred_date ASC, w.created_at ASC LIMIT ?`,
    ...binds, limit);
  const countRows = await all(db, 'SELECT status, COUNT(*) n FROM waitlist WHERE tenant_id=? GROUP BY status', tenant).catch(() => []);
  const counts: Record<string, number> = Object.fromEntries(WAITLIST_STATUSES.map((s) => [s, 0]));
  for (const r of countRows) if (String(r.status) in counts) counts[String(r.status)] = num(r.n);
  const items = camelRows(rows);
  return c.json({ waitlist: items, items, counts });
});

// PATCH /waitlist/:id { status: 'contacted'|'converted'|'booked'|'cancelled'|'waiting',
//                       appointmentId?: string|null, notes?: string }
// 'converted' se guarda como 'booked' (CHECK del esquema). appointmentId solo
// si la cita pertenece al tenant; null lo desenlaza.
adminRouter.patch('/waitlist/:id', waitlistRoles, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const id = c.req.param('id');
  const current = await first(db, 'SELECT id, status FROM waitlist WHERE tenant_id=? AND id=?', tenant, id);
  if (!current) return fail(c, 404, 'Registro de lista de espera no encontrado.');
  const b = await body(c);
  const statusRaw = str(b.status);
  const next = statusRaw === 'converted' ? 'booked' : statusRaw;
  if (!next || next === 'expired' || !(WAITLIST_STATUSES as readonly string[]).includes(next)) {
    return fail(c, 400, "Estado no válido: usa 'contacted', 'converted', 'cancelled' o 'waiting'.", 'invalid_status');
  }
  const from = String(current.status);
  if (!(WAITLIST_TRANSITIONS[from] ?? []).includes(next)) {
    return fail(c, 409, `No se puede pasar de '${from}' a '${next}' en la lista de espera.`, 'invalid_transition');
  }
  const data: Row = { status: next };
  if (b.appointmentId !== undefined || b.appointment_id !== undefined) {
    const appointmentId = str(b.appointmentId ?? b.appointment_id) || null;
    if (appointmentId && !(await assertBelongs(db, 'appointments', tenant, appointmentId))) {
      return fail(c, 404, 'Cita no encontrada en este consultorio.');
    }
    data.appointment_id = appointmentId;
  }
  if (b.notes !== undefined) data.notes = str(b.notes).slice(0, 2000) || null;
  const entries = Object.entries({ ...data, updated_at: nowIso() });
  // Guarda de estado en el WHERE: si otra persona la movió entre la lectura y
  // el update, no se pisa su cambio (409 en vez de sobrescribir en silencio).
  const r = await db.prepare(
    `UPDATE waitlist SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE tenant_id = ? AND id = ? AND status = ?`,
  ).bind(...entries.map(([, v]) => v as string | null), tenant, id, from).run();
  if (!(r.meta?.changes)) return fail(c, 409, 'La lista de espera cambió mientras la editabas. Recarga e inténtalo de nuevo.', 'invalid_transition');
  await audit(c, tenant, 'waitlist.update', 'waitlist', id, { from, to: next });
  return c.json({ ok: true, waitlist: camelRow(await getWaitlistEntry(db, tenant, id)) });
});

// ============================ PACIENTES ============================
adminRouter.get('/patients/export.csv', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const rows = await all(c.env.DB,
    `SELECT p.full_name, p.phone, p.email, p.created_at,
            (SELECT COUNT(*) FROM appointments a WHERE a.tenant_id=p.tenant_id AND a.patient_id=p.id) AS citas,
            (SELECT MAX(starts_at) FROM appointments a WHERE a.tenant_id=p.tenant_id AND a.patient_id=p.id) AS ultima_cita
     FROM patients p WHERE p.tenant_id=? ORDER BY p.full_name LIMIT 5000`, tenant);
  const esc = (v: unknown) => {
    let t = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; // anti inyección de fórmulas en Excel/Sheets
    return `"${t.replace(/"/g, '""')}"`;
  };
  const csv = ['\uFEFFnombre,telefono,correo,registro,citas,ultima_cita',
    ...rows.map((r) => [patientNameForDisplay(r.full_name), r.phone, r.email, r.created_at, r.citas, r.ultima_cita].map(esc).join(','))].join('\r\n');
  await audit(c, tenant, 'patients.export', 'patient', undefined, { rows: rows.length });
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="pacientes.csv"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
});

adminRouter.get('/patients', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const q = str(c.req.query('q'));
  const binds: unknown[] = [tenant];
  let where = 'p.tenant_id = ?';
  if (q) { where += ' AND (p.full_name LIKE ? OR p.phone LIKE ? OR p.email LIKE ?)'; binds.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const rows = await all(c.env.DB,
    `SELECT p.id, p.tenant_id, p.full_name, p.phone, p.email, p.preferred_channel, p.notes, p.is_active, p.created_at, p.updated_at,
       (SELECT COUNT(*) FROM appointments a WHERE a.tenant_id=p.tenant_id AND a.patient_id=p.id) AS appointments_count,
       (SELECT MIN(starts_at) FROM appointments a WHERE a.tenant_id=p.tenant_id AND a.patient_id=p.id AND a.starts_at>=? AND a.status IN (${ACTIVE_STATUSES.map(() => '?').join(',')})) AS next_appointment_at,
       (SELECT MAX(starts_at) FROM appointments a WHERE a.tenant_id=p.tenant_id AND a.patient_id=p.id AND a.status='completed') AS last_appointment_at
     FROM patients p WHERE ${where} ORDER BY p.full_name LIMIT 300`,
    nowIso(), ...ACTIVE_STATUSES, ...binds);
  const items = camelRows(rows);
  return c.json({ patients: items, items });
});

adminRouter.get('/patients/:id', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const id = c.req.param('id');
  const patient = await first(db, 'SELECT id, tenant_id, full_name, phone, email, preferred_channel, notes, is_active, created_at, updated_at FROM patients WHERE tenant_id=? AND id=?', tenant, id);
  if (!patient) return fail(c, 404, 'Paciente no encontrada.');
  const sql = await apptSelect(db);
  const appointments = await all(db, `${sql} WHERE a.tenant_id=? AND a.patient_id=? ORDER BY a.starts_at DESC LIMIT 100`, tenant, id).catch(() => []);
  // Finanzas solo admin (mismo patrón que GET /payments y /finance/summary,
  // adminOnly, e ingresos del dashboard): doctor/receptionist ven la ficha
  // y las citas, pero no los pagos de la paciente (qa-tenant 3b).
  const payCols = await columns(db, 'payments');
  const payExtra = [payCols.includes('direction') ? ', direction' : '', payCols.includes('category') ? ', category' : ''].join('');
  const payments = isAdmin(c)
    // appointment_id solo si la cita es del mismo tenant: un pago
    // contaminado no expone el id de una cita ajena (patrón waitlist).
    ? await all(db, `SELECT pay.id, CASE WHEN a.id IS NOT NULL THEN pay.appointment_id END AS appointment_id, pay.amount_cents, pay.currency, pay.method, pay.status, pay.paid_at, pay.notes, pay.created_at${payExtra} FROM payments pay LEFT JOIN appointments a ON a.id=pay.appointment_id AND a.tenant_id=pay.tenant_id WHERE pay.tenant_id=? AND pay.patient_id=? ORDER BY pay.created_at DESC LIMIT 50`, tenant, id).catch(() => [])
    : [];
  return c.json({ patient: camelRow(patient), appointments: camelRows(appointments), payments: payments.map(paymentRowOut) });
});

adminRouter.patch('/patients/:id', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const id = c.req.param('id');
  if (!(await first(c.env.DB, 'SELECT id FROM patients WHERE tenant_id=? AND id=?', tenant, id))) return fail(c, 404, 'Paciente no encontrada.');
  const b = await body(c);
  const data: Row = {};
  // Sin éxito falso: nombre vacío antes se ignoraba y la UI anunciaba
  // «actualizados»; un correo/teléfono inválido quedaba guardado y los
  // avisos futuros fallaban en silencio. Vaciar teléfono/correo sí vale
  // (null), pero lo que quede debe ser contacto usable.
  if (b.fullName !== undefined || b.full_name !== undefined) {
    const validName = validatePatientFullName(b.fullName ?? b.full_name);
    if (!validName) return fail(c, 400, 'La paciente necesita un nombre completo válido.', 'invalid_patient');
    data.full_name = validName;
  }
  if (b.phone !== undefined) {
    data.phone = str(b.phone) || null;
    if (data.phone && !plausiblePhone(data.phone)) {
      return fail(c, 400, 'El teléfono no es válido; usa 10 dígitos o formato internacional.', 'invalid_phone');
    }
  }
  if (b.email !== undefined) {
    data.email = str(b.email) || null;
    if (data.email && !isEmailRecipient(String(data.email))) {
      return fail(c, 400, 'El correo no es válido.', 'invalid_email');
    }
  }
  if (b.notes !== undefined) {
    if (b.notes !== null && typeof b.notes !== 'string') return fail(c, 400, 'Notas no válidas.', 'invalid_patient');
    data.notes = str(b.notes).slice(0, 2000) || null;
  }
  await updateRow(c.env.DB, 'patients', id, tenant, data);
  await audit(c, tenant, 'patient.update', 'patient', id);
  return c.json({ patient: camelRow(await first(c.env.DB, 'SELECT id, tenant_id, full_name, phone, email, preferred_channel, notes, is_active, created_at, updated_at FROM patients WHERE tenant_id=? AND id=?', tenant, id)) });
});

// ============================ SERVICIOS ============================
adminRouter.get('/services', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const rows = await all(c.env.DB, `${SERVICE_SELECT} WHERE s.tenant_id=? ORDER BY s.sort_order, s.name`, tenant);
  const items = camelRows(rows).map((r) => ({ ...r, active: r.isActive ?? 1 }));
  return c.json({ services: items, items });
});
/** Duración/buffer: múltiplos de 5 exactos (CHECK %5 en DB; el chequeo es
 *  de 40 min). Nada de redondear en silencio (antes 40 -> 45 con /15). */
function serviceDataError(b: Row): { error: string; code: string } | null {
  const duration = b.durationMinutes ?? b.duration_minutes;
  if (duration !== undefined && duration !== null && duration !== '') {
    const n = num(duration, NaN);
    if (!Number.isInteger(n) || n <= 0 || n % 5 !== 0) {
      return { error: 'La duración debe ser un múltiplo de 5 minutos (ej. 40).', code: 'invalid_duration' };
    }
  }
  const buffer = b.bufferMinutes ?? b.buffer_minutes;
  if (buffer !== undefined && buffer !== null && buffer !== '') {
    const n = num(buffer, NaN);
    if (!Number.isInteger(n) || n < 0 || n % 5 !== 0) {
      return { error: 'El buffer debe ser un múltiplo de 5 minutos (ej. 0, 5, 10).', code: 'invalid_buffer' };
    }
  }
  // Nombre vacío en PATCH dejaba el servicio sin nombre en la página
  // pública; precio negativo/fraccionario se recortaba/redondeaba en
  // silencio (el chequeo de $1,200 podía quedar en otro monto sin aviso)
  // y un active basura desactivaba el servicio. Dinero en centavos
  // enteros, igual que en pagos.
  if (b.name !== undefined && !str(b.name)) {
    return { error: 'El servicio necesita un nombre.', code: 'invalid_service_name' };
  }
  const price = b.priceCents ?? b.price_cents;
  if (price !== undefined && price !== null && price !== '') {
    if (typeof price !== 'number' || !Number.isInteger(price) || price < 0 || price > 10000000) {
      return { error: 'El precio debe ser un entero de centavos entre 0 y $100,000 MXN.', code: 'invalid_price' };
    }
  }
  for (const flag of [b.active, b.isActive, b.is_active, b.showPrice, b.show_price]) {
    if (flag !== undefined && flag !== null
      && ![true, false, 0, 1, '0', '1', 'true', 'false'].includes(flag as never)) {
      return { error: 'Los interruptores del servicio deben ser true o false.', code: 'invalid_service_flag' };
    }
  }
  return null;
}
function serviceData(b: Row): Row {
  const data: Row = {};
  if (b.name !== undefined) data.name = str(b.name);
  if (b.description !== undefined) data.description = str(b.description) || null;
  if (b.category !== undefined) data.category = str(b.category) || null;
  const durationIn = b.durationMinutes ?? b.duration_minutes;
  if (durationIn !== undefined && durationIn !== null && durationIn !== '') data.duration_minutes = num(durationIn, 30);
  const bufferIn = b.bufferMinutes ?? b.buffer_minutes;
  if (bufferIn !== undefined && bufferIn !== null && bufferIn !== '') data.buffer_after_minutes = num(bufferIn);
  if (b.priceCents !== undefined || b.price_cents !== undefined) {
    const p = b.priceCents ?? b.price_cents;
    data.price_cents = p === null || p === '' ? 0 : Math.max(0, Math.round(num(p)));
  }
  if (b.showPrice !== undefined || b.show_price !== undefined) data.show_price = boolInt(b.showPrice ?? b.show_price);
  if (b.active !== undefined || b.isActive !== undefined) { data.is_active = boolInt(b.active ?? b.isActive); }
  if (b.sortOrder !== undefined || b.sort_order !== undefined) data.sort_order = Math.round(num(b.sortOrder ?? b.sort_order));
  if (b.clinicId ?? b.clinic_id) data.clinic_id = str(b.clinicId ?? b.clinic_id);
  return data;
}
adminRouter.post('/services', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const b = await body(c);
  if (!str(b.name)) return fail(c, 400, 'El servicio necesita un nombre.');
  const svcErr = serviceDataError(b);
  if (svcErr) return fail(c, 400, svcErr.error, svcErr.code);
  const id = uid();
  if ((b.clinicId ?? b.clinic_id) && !(await assertBelongs(c.env.DB, 'clinics', tenant, str(b.clinicId ?? b.clinic_id)))) {
    return fail(c, 404, 'Clínica no encontrada en este consultorio.');
  }
  const slug = str(b.name).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + id.slice(0, 6);
  await insertRow(c.env.DB, 'services', {
    id, tenant_id: tenant, slug, duration_minutes: 30, price_cents: 0, is_active: 1, sort_order: 0,
    ...serviceData(b), created_at: nowIso(), updated_at: nowIso(),
  });
  await audit(c, tenant, 'service.create', 'service', id);
  return c.json({ service: camelRow(await first(c.env.DB, `${SERVICE_SELECT} WHERE s.tenant_id=? AND s.id=?`, tenant, id)) }, 201);
});
adminRouter.patch('/services/:id', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const id = c.req.param('id');
  if (!(await first(c.env.DB, 'SELECT id FROM services WHERE tenant_id=? AND id=?', tenant, id))) return fail(c, 404, 'Servicio no encontrado.');
  const b = await body(c);
  const svcErr = serviceDataError(b);
  if (svcErr) return fail(c, 400, svcErr.error, svcErr.code);
  if ((b.clinicId ?? b.clinic_id) && !(await assertBelongs(c.env.DB, 'clinics', tenant, str(b.clinicId ?? b.clinic_id)))) {
    return fail(c, 404, 'Clínica no encontrada en este consultorio.');
  }
  await updateRow(c.env.DB, 'services', id, tenant, serviceData(b));
  await audit(c, tenant, 'service.update', 'service', id);
  return c.json({ service: camelRow(await first(c.env.DB, `${SERVICE_SELECT} WHERE s.tenant_id=? AND s.id=?`, tenant, id)) });
});
adminRouter.delete('/services/:id', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const id = c.req.param('id');
  if (!(await first(db, 'SELECT id FROM services WHERE tenant_id=? AND id=?', tenant, id))) return fail(c, 404, 'Servicio no encontrado.');
  const used = await scalar(db, 'SELECT COUNT(*) n FROM appointments WHERE tenant_id=? AND service_id=?', tenant, id);
  if (used > 0) { // con historial: desactivar, nunca borrar el registro
    await updateRow(db, 'services', id, tenant, { is_active: 0 });
    await audit(c, tenant, 'service.deactivate', 'service', id, { appointments: used });
    return c.json({ ok: true, deactivated: true, detail: 'El servicio tiene citas en el historial: se desactivó en lugar de borrarse.' });
  }
  await db.prepare('DELETE FROM services WHERE tenant_id=? AND id=?').bind(tenant, id).run();
  await audit(c, tenant, 'service.delete', 'service', id);
  return c.json({ ok: true, deactivated: false });
});

// ============================ HORARIOS Y BLOQUEOS ============================
adminRouter.get('/business-hours', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const rows = await all(db, `${BUSINESS_HOURS_SELECT} WHERE bh.tenant_id=? ORDER BY bh.clinic_id, bh.day_of_week, bh.open_time`, tenant)
    .catch(() => []);
  const clinics = await all(db, 'SELECT id, name, address, city, phone, email, is_active FROM clinics WHERE tenant_id=? ORDER BY name', tenant).catch(() => []);
  const items = camelRows(rows);
  return c.json({ businessHours: items, items, clinics: camelRows(clinics) });
});
adminRouter.put('/business-hours', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const b = await body(c);
  // Lista ausente o no-arreglo NO es "cerrar todo": antes caía a [] y el
  // DELETE de abajo borraba los horarios guardados ante un cuerpo
  // no-objeto/ilegible. Solo una lista explícita (vacía = todo cerrado)
  // reemplaza el set; el resto es 400 sin tocar lo guardado.
  const listRaw = Array.isArray(b.businessHours) ? b.businessHours
    : Array.isArray(b.hours) ? b.hours : Array.isArray(b.items) ? b.items : null;
  if (!listRaw || listRaw.some((h) => !h || typeof h !== 'object' || Array.isArray(h))) {
    return fail(c, 400, 'Los horarios deben llegar como lista de bloques.', 'invalid_business_hours');
  }
  const list = listRaw as Row[];
  // Bloques por día (ej. 09-14 y 16-19). Día sin bloques = cerrado. La lista es el set completo de la clínica.
  let clinicId = str(b.clinicId ?? b.clinic_id) || str(list[0]?.clinicId ?? list[0]?.clinic_id) || null;
  if (!clinicId) clinicId = str((await first(db, 'SELECT id FROM clinics WHERE tenant_id=? ORDER BY sort_order, id LIMIT 1', tenant))?.id) || null;
  if (!clinicId) return fail(c, 400, 'No hay clínica configurada para guardar horarios.');
  if (!(await first(db, 'SELECT id FROM clinics WHERE tenant_id=? AND id=?', tenant, clinicId))) return fail(c, 404, 'Clínica no encontrada en este consultorio.');
  const stmts: D1PreparedStatement[] = [
    db.prepare('DELETE FROM business_hours WHERE tenant_id=? AND clinic_id=? AND doctor_id IS NULL').bind(tenant, clinicId),
  ];
  const seenBlocks: { day: number; openMin: number; closeMin: number }[] = [];
  for (const h of list) {
    const dayRaw = h.dayOfWeek ?? h.day_of_week ?? h.weekday;
    const day = num(dayRaw, -1);
    if (!Number.isInteger(day) || day < 0 || day > 6) return fail(c, 400, 'Día de la semana no válido (0=domingo … 6=sábado).', 'invalid_business_hours');
    // Un bloque de otra clínica no se reasigna en silencio a esta: la
    // lista es el set completo de UNA clínica.
    const blockClinicId = str(h.clinicId ?? h.clinic_id);
    if (blockClinicId && blockClinicId !== clinicId) {
      return fail(c, 400, 'Todos los bloques deben ser de la misma clínica.', 'invalid_business_hours');
    }
    if (boolInt(h.isClosed ?? h.is_closed ?? h.closed, 0)) continue; // cerrado = sin bloque
    const open = str(h.openTime ?? h.open_time ?? h.opensAt ?? h.opens_at);
    const close = str(h.closeTime ?? h.close_time ?? h.closesAt ?? h.closes_at);
    // HH:MM real: 25:00/16:99 pasaban el regex y rompían la
    // disponibilidad pública. Cierre 24:00 sí vale (medianoche).
    const toMin = (t: string, allow24: boolean): number => {
      const m = /^(\d{2}):(\d{2})$/.exec(t);
      if (!m) return -1;
      const hh = Number(m[1]); const mm = Number(m[2]);
      if (mm > 59 || hh > 23) return allow24 && hh === 24 && mm === 0 ? 1440 : -1;
      return hh * 60 + mm;
    };
    const openMin = toMin(open, false);
    const closeMin = toMin(close, true);
    if (openMin < 0 || closeMin < 0 || openMin >= closeMin) {
      return fail(c, 400, 'Revisa las horas: formato HH:MM y apertura antes del cierre.', 'invalid_business_hours');
    }
    if (seenBlocks.some((s) => s.day === day && openMin < s.closeMin && closeMin > s.openMin)) {
      return fail(c, 400, 'Hay bloques de horario traslapados el mismo día; déjalos sin empalmar.', 'invalid_business_hours');
    }
    seenBlocks.push({ day, openMin, closeMin });
    const st = await insertStmt(db, 'business_hours', {
      id: uid(), tenant_id: tenant, clinic_id: clinicId, doctor_id: null,
      day_of_week: day, open_time: open, close_time: close, is_active: 1,
      created_at: nowIso(), updated_at: nowIso(),
    });
    if (st) stmts.push(st);
  }
  await db.batch(stmts);
  await audit(c, tenant, 'business_hours.update', 'business_hours', undefined, { blocks: stmts.length - 1, clinicId });
  const rows = await all(db, `${BUSINESS_HOURS_SELECT} WHERE bh.tenant_id=? ORDER BY bh.day_of_week, bh.open_time`, tenant).catch(() => []);
  return c.json({ ok: true, businessHours: camelRows(rows) });
});

adminRouter.get('/blocked-slots', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const rows = await all(c.env.DB, `${BLOCKED_SLOTS_SELECT} WHERE bs.tenant_id=? ORDER BY bs.starts_at DESC LIMIT 200`, tenant).catch(() => []);
  const items = camelRows(rows);
  return c.json({ blockedSlots: items, items });
});
adminRouter.post('/blocked-slots', requireRole('clinic_admin', 'doctor'), async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const b = await body(c);
  const startMs = Date.parse(str(b.startAt ?? b.start_at));
  const endMs = Date.parse(str(b.endAt ?? b.end_at));
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) return fail(c, 400, 'El bloqueo necesita inicio y fin válidos, con fin después del inicio.');
  if ((b.clinicId ?? b.clinic_id) && !(await assertBelongs(db, 'clinics', tenant, str(b.clinicId ?? b.clinic_id)))) {
    return fail(c, 404, 'Clínica no encontrada en este consultorio.');
  }
  if ((b.doctorId ?? b.doctor_id) && !(await assertBelongs(db, 'doctors', tenant, str(b.doctorId ?? b.doctor_id)))) {
    return fail(c, 404, 'Doctora no encontrada en este consultorio.');
  }
  const id = uid();
  const startIso = new Date(startMs).toISOString(); const endIso = new Date(endMs).toISOString();
  // Conflictos solo dentro del alcance del bloqueo (doctora y/o clínica;
  // sin alcance = todo el tenant): antes sobrecontaba en multi-doctora.
  const scopeDoctorId = str(b.doctorId ?? b.doctor_id) || null;
  const scopeClinicId = str(b.clinicId ?? b.clinic_id) || null;
  const scopeClauses = [
    ...(scopeDoctorId ? ['doctor_id=?'] : []),
    ...(scopeClinicId ? ['clinic_id=?'] : []),
  ];
  const conflicts = await scalar(db,
    `SELECT COUNT(*) n FROM appointments WHERE tenant_id=? AND status IN (${ACTIVE_STATUSES.map(() => '?').join(',')}) AND starts_at<? AND ends_at>?${scopeClauses.length ? ` AND ${scopeClauses.join(' AND ')}` : ''}`,
    tenant, ...ACTIVE_STATUSES, endIso, startIso,
    ...(scopeDoctorId ? [scopeDoctorId] : []), ...(scopeClinicId ? [scopeClinicId] : []));
  await insertRow(db, 'blocked_slots', {
    id, tenant_id: tenant, clinic_id: str(b.clinicId ?? b.clinic_id) || null,
    doctor_id: str(b.doctorId ?? b.doctor_id) || null,
    starts_at: startIso, ends_at: endIso,
    reason: str(b.reason) || null, created_by: user(c)?.id ?? null, created_at: nowIso(), updated_at: nowIso(),
  });
  await audit(c, tenant, 'blocked_slot.create', 'blocked_slot', id, { conflicts });
  return c.json({
    blockedSlot: camelRow(await first(db, `${BLOCKED_SLOTS_SELECT} WHERE bs.tenant_id=? AND bs.id=?`, tenant, id)),
    conflictingAppointments: conflicts,
    detail: conflicts ? `Ojo: hay ${conflicts} cita(s) activa(s) en ese rango; no se cancelaron automáticamente.` : undefined,
  }, 201);
});
adminRouter.delete('/blocked-slots/:id', requireRole('clinic_admin', 'doctor'), async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const id = c.req.param('id');
  const r = await c.env.DB.prepare('DELETE FROM blocked_slots WHERE tenant_id=? AND id=?').bind(tenant, id).run();
  if (!(r.meta?.changes)) return fail(c, 404, 'Bloqueo no encontrado.');
  await audit(c, tenant, 'blocked_slot.delete', 'blocked_slot', id);
  return c.json({ ok: true });
});

// ============================ FINANZAS ============================
// direction/category SIEMPRE en la respuesta de pagos (lista, ficha de
// paciente y POST): filas viejas sin columnas o con NULL se reportan
// como ingreso (misma regla que finanzas/dashboard) y category null
// explícita, nunca claves ausentes que la UI lea como undefined.
function paymentRowOut(row: Row): Row {
  const out = camelRow(row) as Row;
  if (!out.direction) out.direction = 'income';
  if (!('category' in out)) out.category = null;
  return out;
}
adminRouter.get('/payments', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const payCols = await columns(c.env.DB, 'payments');
  const extra = [payCols.includes('direction') ? 'pay.direction' : null, payCols.includes('category') ? 'pay.category' : null]
    .filter(Boolean).join(', ');
  const rows = await all(c.env.DB,
    // appointment_id/patient_id solo si el JOIN del mismo tenant resuelve:
    // un pago contaminado no expone ids ajenos (patrón waitlist).
    `SELECT pay.id,
            CASE WHEN a.id IS NOT NULL THEN pay.appointment_id END AS appointment_id,
            CASE WHEN p.id IS NOT NULL THEN pay.patient_id END AS patient_id,
            pay.amount_cents, pay.currency, pay.method, pay.status,
            pay.paid_at, pay.notes, pay.created_at${extra ? ', ' + extra : ''},
            p.full_name AS patient_name, a.code AS appointment_code, s.name AS service_name
     FROM payments pay
     LEFT JOIN patients p ON p.id=pay.patient_id AND p.tenant_id=pay.tenant_id
     LEFT JOIN appointments a ON a.id=pay.appointment_id AND a.tenant_id=pay.tenant_id
     LEFT JOIN services s ON s.id=a.service_id AND s.tenant_id=pay.tenant_id
     WHERE pay.tenant_id=? ORDER BY COALESCE(pay.paid_at, pay.created_at) DESC LIMIT 301`, tenant);
  // LIMIT 301 + recorte a 300 (mismo patrón que la agenda): truncated dice
  // la verdad si hay más movimientos que los devueltos; exactamente 300
  // no se reporta como truncado. El resumen financiero suma en servidor
  // sobre todas las filas, no sobre esta lista.
  const truncated = rows.length > 300;
  const items = rows.slice(0, 300).map(paymentRowOut);
  return c.json({ payments: items, items, truncated });
});
adminRouter.post('/payments', requireRole('clinic_admin', 'receptionist'), async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const b = await body(c);
  const has = (key: string) => Object.prototype.hasOwnProperty.call(b, key) && b[key] !== undefined;
  // Centavos enteros ESTRICTOS: el dinero va en centavos enteros y un
  // 120000.5 o un "120000" de texto no se redondea/convierte en silencio
  // (eso maquillaría el asiento). Solo number entero en rango.
  // Alias camel/snake con valores distintos: 400, no se elige uno en
  // silencio (el asiento quedaría por el monto/fecha/persona equivocada).
  const aliasConflict = (camel: string, snake: string) =>
    has(camel) && has(snake) && JSON.stringify(b[camel]) !== JSON.stringify(b[snake]);
  if (aliasConflict('amountCents', 'amount_cents') || aliasConflict('paidAt', 'paid_at')
    || aliasConflict('appointmentId', 'appointment_id') || aliasConflict('patientId', 'patient_id')
    || aliasConflict('idempotencyKey', 'idempotency_key')) {
    return fail(c, 400, 'Campos duplicados con valores distintos (camelCase/snake_case).', 'conflicting_fields');
  }
  // currency/provider del cliente se ignoran: el asiento siempre es
  // MXN sin proveedor (qa-finance); no se acepta otra moneda en silencio
  // porque la respuesta y la fila dicen MXN.
  const amountRaw = has('amountCents') ? b.amountCents : b.amount_cents;
  if (typeof amountRaw !== 'number' || !Number.isInteger(amountRaw)
    || amountRaw <= 0 || amountRaw > 10000000) {
    return fail(c, 400, 'El monto debe ser un entero de centavos mayor a cero y menor a $100,000 MXN.', 'invalid_amount');
  }
  const amount = amountRaw;
  // Enums sin coerción silenciosa: si el campo viene, debe ser un valor
  // válido exacto; un método/estado/dirección desconocido es 400, no se
  // convierte en efectivo/pagado/ingreso. Omitido = default histórico.
  // Recepción sigue forzada a ingreso/pagado/hoy con valores VÁLIDOS
  // (expense/pending/fecha vieja se fuerzan, no se aceptan tal cual).
  const enumInput = (key: string, allowed: string[]): string | null | undefined => {
    if (!has(key)) return undefined;
    const v = b[key];
    return typeof v === 'string' && allowed.includes(v) ? v : null;
  };
  const methodInput = enumInput('method', ['cash', 'transfer', 'card', 'mercado_pago', 'other']);
  if (methodInput === null) return fail(c, 400, 'Método de pago no válido.', 'invalid_method');
  const method = methodInput ?? 'cash';
  const statusInput = enumInput('status', ['paid', 'pending', 'refunded', 'cancelled', 'failed']);
  if (statusInput === null) return fail(c, 400, 'Estado del pago no válido.', 'invalid_status');
  const status = isAdmin(c) && statusInput ? statusInput : 'paid';
  const directionInput = enumInput('direction', ['income', 'expense']);
  if (directionInput === null) return fail(c, 400, 'Dirección del pago no válida (income/expense).', 'invalid_direction');
  const direction = isAdmin(c) && directionInput ? directionInput : 'income';
  // paidAt si viene debe ser fecha real parseable; basura/imposible es
  // 400 aunque recepción la fuera a forzar a hoy. Se guarda normalizada.
  let paidAtIso: string | null = null;
  if (has('paidAt') || has('paid_at')) {
    const rawPaidAt = has('paidAt') ? b.paidAt : b.paid_at;
    const paidMs = typeof rawPaidAt === 'string' && rawPaidAt.trim() ? Date.parse(rawPaidAt.trim()) : NaN;
    if (Number.isNaN(paidMs)) return fail(c, 400, 'Fecha de pago no válida.', 'invalid_paid_at');
    paidAtIso = new Date(paidMs).toISOString();
  }
  const idInput = (camel: string, snake: string): string | null | undefined => {
    if (!has(camel) && !has(snake)) return undefined;
    const v = has(camel) ? b[camel] : b[snake];
    return typeof v === 'string' && v.trim() ? v.trim() : null;
  };
  const appointmentInput = idInput('appointmentId', 'appointment_id');
  if (appointmentInput === null) return fail(c, 400, 'Cita no válida.', 'invalid_appointment');
  const patientInput = idInput('patientId', 'patient_id');
  if (patientInput === null) return fail(c, 400, 'Paciente no válida.', 'invalid_patient');
  let appointmentId = appointmentInput ?? null;
  let patientId = patientInput ?? null;
  if (appointmentId) {
    const appt = await first(db, 'SELECT id, patient_id FROM appointments WHERE tenant_id=? AND id=?', tenant, appointmentId);
    if (!appt) return fail(c, 404, 'Cita no encontrada en este consultorio.');
    const apptPatientId = str(appt.patient_id) || null;
    // Cita de una paciente + patientId de otra: el asiento quedaría
    // ligado a dos personas. 422 sin fila; cita sola hereda su paciente.
    if (patientId && apptPatientId && patientId !== apptPatientId) {
      return fail(c, 422, 'La cita pertenece a otra paciente; el pago no puede ligarse a dos personas.', 'appointment_patient_mismatch');
    }
    if (!patientId) patientId = apptPatientId;
  }
  if (patientId && !(await first(db, 'SELECT id FROM patients WHERE tenant_id=? AND id=?', tenant, patientId))) {
    return fail(c, 404, 'Paciente no encontrada en este consultorio.');
  }
  if (has('category') && typeof b.category !== 'string') return fail(c, 400, 'Categoría no válida.', 'invalid_category');
  if (str(b.category).length > 120) return fail(c, 400, 'Categoría demasiado larga (máx. 120 caracteres).', 'invalid_category');
  const category = str(b.category) || (direction === 'expense' ? 'gasto' : 'consulta');
  if (has('notes') && b.notes !== null && typeof b.notes !== 'string') return fail(c, 400, 'Notas no válidas.', 'invalid_notes');
  if (str(b.notes).length > 2000) return fail(c, 400, 'Notas demasiado largas (máx. 2 000 caracteres).', 'invalid_notes');
  const notes = str(b.notes) || null;
  // Idempotencia de reintento: clave del cliente (body o header) guardada
  // con prefijo de tenant porque el índice único de payments es global;
  // así la misma clave en otro consultorio ni colisiona ni filtra. Un
  // reintento idéntico devuelve el asiento ya creado sin duplicarlo; la
  // misma clave con datos distintos es 409, no un asiento nuevo.
  const headerKey = c.req.header('Idempotency-Key');
  const bodyKey = has('idempotencyKey') ? b.idempotencyKey : b.idempotency_key;
  if (headerKey && bodyKey !== undefined && headerKey !== bodyKey) {
    return fail(c, 400, 'Clave de idempotencia inconsistente.', 'invalid_idempotency_key');
  }
  const idempotencyRaw = headerKey ?? bodyKey;
  let storedIdempotencyKey: string | null = null;
  if (idempotencyRaw !== undefined) {
    if (typeof idempotencyRaw !== 'string' || !/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyRaw)) {
      return fail(c, 400, 'Clave de idempotencia no válida (8-128 caracteres seguros).', 'invalid_idempotency_key');
    }
    storedIdempotencyKey = `${tenant}:${idempotencyRaw}`;
  }
  const payCols = await columns(db, 'payments');
  // Clave pedida pero sin columna donde guardarla: crear igual duplicaría
  // en cada reintento fingiendo idempotencia. Fail-closed sin asiento.
  if (storedIdempotencyKey && !payCols.includes('idempotency_key')) {
    return fail(c, 409, 'La idempotencia de pagos no está disponible en esta base; no se creó el asiento.', 'idempotency_unavailable');
  }
  const extraCols = [payCols.includes('direction') ? 'direction' : null, payCols.includes('category') ? 'category' : null]
    .filter(Boolean).join(', ');
  const paymentSelect = `SELECT id, appointment_id, patient_id, amount_cents, currency, method, status, paid_at, notes, created_at${extraCols ? ', ' + extraCols : ''} FROM payments WHERE tenant_id=? AND `;
  const respondPayment = async (paymentId: string, statusCode: 200 | 201, replay = false) => {
    const row = await first(db, `${paymentSelect}id=?`, tenant, paymentId);
    // direction/category siempre en la respuesta, también si la DB aún
    // no trae esas columnas o la fila vieja las trae NULL (replay de un
    // asiento legado): paymentRowOut aplica la misma regla que la lista.
    const payment = row ? paymentRowOut({ direction, category, ...row }) : null;
    return c.json(replay ? { payment, idempotentReplay: true } : { payment }, statusCode);
  };
  const findByIdempotency = async (): Promise<Row | null> => storedIdempotencyKey && payCols.includes('idempotency_key')
    ? first(db, `${paymentSelect}idempotency_key=?`, tenant, storedIdempotencyKey)
    : null;
  const replayOrConflict = async (existing: Row) => {
    const same = num(existing.amount_cents) === amount
      && String(existing.method) === method
      && String(existing.status) === status
      && (existing.direction === undefined || String(existing.direction) === direction)
      && (existing.category === undefined || String(existing.category ?? '') === category)
      && (str(existing.appointment_id) || null) === appointmentId
      && (str(existing.patient_id) || null) === patientId
      && (str(existing.notes) || null) === notes
      && String(existing.currency ?? 'MXN') === 'MXN'
      // paidAt explícito distinto = otro asiento (409); omitido en el
      // reintento no se compara contra el sello de creación guardado.
      && (!paidAtIso || status !== 'paid' || !isAdmin(c)
        || String(existing.paid_at ?? '') === paidAtIso);
    if (!same) {
      return fail(c, 409, 'Esa clave de idempotencia ya se usó con datos distintos.', 'idempotency_conflict');
    }
    return respondPayment(String(existing.id), 200, true);
  };
  const existing = await findByIdempotency();
  if (existing) return replayOrConflict(existing);
  const id = uid();
  try {
    const inserted = await insertRow(db, 'payments', {
      id, tenant_id: tenant, appointment_id: appointmentId, patient_id: patientId,
      amount_cents: amount, method, status, currency: 'MXN', direction, category,
      ...(storedIdempotencyKey ? { idempotency_key: storedIdempotencyKey } : {}),
      paid_at: status === 'paid' ? (isAdmin(c) ? (paidAtIso || nowIso()) : nowIso()) : null,
      notes, created_by: user(c)?.id ?? null, created_at: nowIso(), updated_at: nowIso(),
    });
    if (!inserted) throw new Error('payments no disponible');
  } catch (err) {
    // Carrera de reintentos: el índice único frenó el duplicado; se
    // devuelve el asiento ganador si es el mismo pago.
    const winner = await findByIdempotency();
    if (winner) return replayOrConflict(winner);
    throw err;
  }
  await audit(c, tenant, 'payment.create', 'payment', id, { amountCents: amount, method, status, direction });
  return respondPayment(id, 201);
});
adminRouter.get('/finance/summary', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const tz = c.env.TIMEZONE || 'America/Mexico_City';
  const month = monthRangeUtc(tz); // [inicio mes local, inicio mes siguiente)
  const payCols = await columns(db, 'payments');
  const income = payCols.includes('direction') ? " AND direction='income'" : '';
  const [collectedMonth, collectedTotal, pendingAmount, expectedMonth, paymentsMonth, expensesMonth] = await Promise.all([
    scalar(db, `SELECT COALESCE(SUM(amount_cents),0) n FROM payments WHERE tenant_id=? AND status='paid'${income} AND COALESCE(paid_at,created_at)>=? AND COALESCE(paid_at,created_at)<?`, tenant, month.start, month.end),
    scalar(db, `SELECT COALESCE(SUM(amount_cents),0) n FROM payments WHERE tenant_id=? AND status='paid'${income}`, tenant),
    scalar(db, `SELECT COALESCE(SUM(amount_cents),0) n FROM payments WHERE tenant_id=? AND status='pending'`, tenant),
    scalar(db, `SELECT COALESCE(SUM(COALESCE(a.price_cents, s.price_cents, 0)),0) n FROM appointments a LEFT JOIN services s ON s.id=a.service_id AND s.tenant_id=a.tenant_id
                WHERE a.tenant_id=? AND a.status IN ('confirmed','waiting','in_consultation','completed') AND a.starts_at>=? AND a.starts_at<?`, tenant, month.start, month.end),
    scalar(db, `SELECT COUNT(*) n FROM payments WHERE tenant_id=? AND status='paid'${income} AND COALESCE(paid_at,created_at)>=? AND COALESCE(paid_at,created_at)<?`, tenant, month.start, month.end),
    payCols.includes('direction')
      ? scalar(db, `SELECT COALESCE(SUM(amount_cents),0) n FROM payments WHERE tenant_id=? AND status='paid' AND direction='expense' AND COALESCE(paid_at,created_at)>=? AND COALESCE(paid_at,created_at)<?`, tenant, month.start, month.end)
      : Promise.resolve(0),
  ]);
  const byMethod = await all(db,
    `SELECT method, COALESCE(SUM(amount_cents),0) total, COUNT(*) n FROM payments
     WHERE tenant_id=? AND status='paid'${income} AND COALESCE(paid_at,created_at)>=? AND COALESCE(paid_at,created_at)<? GROUP BY method`, tenant, month.start, month.end).catch(() => []);
  const byMonth: { month: string; totalCents: number }[] = [];
  for (let i = 5; i >= 0; i--) {
    const range = monthRangeUtc(tz, -i);
    const total = await scalar(db,
      `SELECT COALESCE(SUM(amount_cents),0) n FROM payments WHERE tenant_id=? AND status='paid'${income}
       AND COALESCE(paid_at,created_at)>=? AND COALESCE(paid_at,created_at)<?`, tenant, range.start, range.end);
    byMonth.push({ month: range.month, totalCents: total });
  }
  return c.json({
    summary: {
      collectedThisMonthCents: collectedMonth, collectedTotalCents: collectedTotal,
      pendingCents: pendingAmount, expectedThisMonthCents: expectedMonth,
      outstandingThisMonthCents: Math.max(0, expectedMonth - collectedMonth),
      paymentsThisMonth: paymentsMonth,
      averageTicketCents: paymentsMonth ? Math.round(collectedMonth / paymentsMonth) : 0,
      expensesThisMonthCents: expensesMonth, netThisMonthCents: collectedMonth - expensesMonth,
    },
    byMethod: byMethod.map((r) => ({ method: r.method, totalCents: num(r.total), count: num(r.n) })),
    byMonth,
  });
});

// ============================ SETTINGS ============================
// Contacto público editable en settings.site (phone y enlace de chat sin
// canal de avisos: la automatización sigue solo Messenger + correo, y
// validNotifyChannel jamás acepta ese canal). Se valida al guardar para
// que un dato inválido no se publique en silencio ni se invente enlace.
function plausiblePhone(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  const display = v.trim();
  // Tope de display: sin él, 10 dígitos entre miles de separadores se
  // guardarían como "teléfono" público ilegible (el cuerpo admite 64 KB).
  if (!display || display.length > 32 || !/^\+?[\d\s().-]+$/.test(display)) return false;
  const digits = display.replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15;
}
function siteContactError(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const site = value as Row;
  const phoneKeys = ['phone', 'whatsappPhone', 'whatsapp_phone']; // sin canal de avisos
  for (const key of phoneKeys) {
    const v = site[key];
    if (v !== undefined && v !== null && v !== '' && !plausiblePhone(v)) {
      return `El teléfono de contacto (${key}) no es válido; usa 10 dígitos o formato internacional.`;
    }
  }
  const wa = site.whatsapp; // sin canal de avisos: solo contacto visible
  if (wa !== undefined && wa !== null && wa !== '' && typeof wa !== 'boolean'
    && !plausiblePhone(wa) && !validContactChatUrl(wa)) {
    return 'El contacto de chat sin canal de avisos debe ser un teléfono válido, un enlace wa.me válido o true/false.';
  }
  const waUrlKeys = ['whatsappUrl', 'whatsapp_url']; // sin canal de avisos
  for (const key of waUrlKeys) {
    const v = site[key];
    if (v !== undefined && v !== null && v !== '' && !validContactChatUrl(v)) {
      return 'El enlace de contacto sin canal de avisos debe ser https://wa.me/<número> válido o quedar vacío.';
    }
  }
  const waEnabled = site.whatsappEnabled; // sin canal de avisos
  if (waEnabled !== undefined && typeof waEnabled !== 'boolean') {
    return 'El indicador de contacto sin canal de avisos debe ser true o false.';
  }
  // Correo de contacto: solo contacto visible (nunca remitente ni
  // reply_to de Resend), pero si se guarda debe tener forma de correo;
  // antes cualquier texto quedaba público y el front lo descartaba en
  // silencio, dejando el correo confirmado de respaldo sin avisar.
  for (const key of ['email', 'contactEmail', 'contact_email']) {
    const v = site[key];
    if (v !== undefined && v !== null && v !== ''
      && (typeof v !== 'string' || !isEmailRecipient(v.trim()))) {
      return 'El correo de contacto no es válido.';
    }
  }
  // phoneUrl guardado: solo tel:+<número> plausible o vacío. La API
  // pública lo regenera desde phone, pero un javascript:/http: no debe
  // persistirse en el JSON público esperando que cada lector lo filtre.
  for (const key of ['phoneUrl', 'phone_url']) {
    const v = site[key];
    if (v !== undefined && v !== null && v !== ''
      && (typeof v !== 'string' || !/^tel:\+?\d{10,15}$/.test(v.trim()))) {
      return 'El enlace de teléfono debe ser tel:+<número> válido o quedar vacío.';
    }
  }
  return null;
}
function validContactChatUrl(v: unknown): boolean {
  if (typeof v !== 'string' || !v.trim()) return false;
  if (!/^https:\/\//i.test(v.trim())) return false; // forma canónica https://
  try {
    const url = new URL(v.trim());
    if (url.protocol !== 'https:') return false;
    // Sin credenciales en la URL: settings.site es público (is_public=1)
    // y un user:pass@ jamás debe persistirse ni publicarse.
    if (url.username || url.password) return false;
    if (url.hostname === 'wa.me') return plausiblePhone(url.pathname.replace(/\D/g, '')); // sin canal de avisos
    if (url.hostname === 'api.whatsapp.com') return plausiblePhone(url.searchParams.get('phone') ?? ''); // sin canal de avisos
    return false;
  } catch { return false; }
}
// Foto de la doctora (settings.site.doctorPhotoUrl): misma regla que el
// editor (SiteEditor.isValidDoctorPhotoUrl) pero validada EN SERVIDOR al
// guardar, porque settings.site se persiste público (putSetting marca
// is_public=1) y un PUT directo no debe publicar otra cosa: vacío (sin
// foto, iniciales), ruta same-origin /images/... o URL https con host.
// Más estricta que el editor donde este dejaba huecos que el front
// descartaba o publicaba tal cual: sin credenciales user:pass@ en la URL,
// sin https opaco sin host, sin comillas/<>\\ ni espacios, y sin
// segmentos '.'/'..' ni traversal codificado (%2e/%2f/%5c) en /images/.
// Guardar solo guarda la ruta/URL: no sube ni publica archivo alguno.
function validDoctorPhotoUrl(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (typeof v !== 'string') return false;
  const value = v.trim();
  if (!value) return true;
  if (value.length > 2048 || /[\s\\"'<>`]/.test(value) || /[\u0000-\u001f\u007f]/.test(value)) return false;
  if (value.startsWith('/')) {
    if (!/^\/images\/[^/?#]+(?:\/[^/?#]+)*(?:\?[^#]*)?(?:#.*)?$/.test(value)) return false;
    const path = value.split(/[?#]/)[0];
    return path.split('/').every((seg) => seg !== '.' && seg !== '..' && !/%2e|%2f|%5c/i.test(seg));
  }
  // https:// canónico: 'https:host/foto' también parsea con host en
  // WHATWG, pero lo guardado/público debe ser la forma completa.
  if (!/^https:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
  } catch { return false; }
}
function siteDoctorPhotoError(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const site = value as Row;
  // doctor_photo_url es el alias que el front lee como respaldo: se valida
  // igual para que no sea la puerta trasera del mismo campo público.
  for (const key of ['doctorPhotoUrl', 'doctor_photo_url']) {
    if (!validDoctorPhotoUrl(site[key])) {
      return 'La foto de la doctora debe ser una ruta /images/... del mismo sitio, una URL https válida o quedar vacía (sin foto).';
    }
  }
  return null;
}
// Enlaces públicos de settings.site (messengerUrl/mapUrl): el front los
// pasa por safeHttpsUrl (src/public/data.ts), que acepta cualquier https
// parseable — incluidas credenciales user:pass@ que quedarían en la
// copia pública (settings.site se guarda is_public=1) y en el href.
// Se valida EN SERVIDOR al guardar, igual que doctorPhotoUrl: vacío
// (sin enlace; el mapa cae a buscar la dirección y Messenger se oculta
// fuera del demo) o https:// canónico con host, sin credenciales ni
// '@' en la autoridad, sin espacios/comillas/controles ni backslash.
// http, protocol-relative (//host), javascript:/data: y https opaco
// sin // se rechazan. Los alias snake_case se validan igual para que
// no sean la puerta trasera del mismo campo público. El enlace de
// Messenger es solo contacto/automatización de la página; el teléfono
// sigue siendo el contacto visible (siteContactError).
function validSitePublicHttpsUrl(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (typeof v !== 'string') return false;
  const value = v.trim();
  if (!value) return true;
  if (value.length > 2048 || /[\s\\"'<>`]/.test(value) || /[\u0000-\u001f\u007f]/.test(value)) return false;
  if (!/^https:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !url.hostname) return false;
    if (url.username || url.password) return false;
    // '@' en la autoridad aunque venga vacío (https://@host): la forma
    // guardada/pública no lleva userinfo de ningún tipo.
    const authority = value.slice(value.indexOf('://') + 3).split(/[/?#]/)[0];
    return !authority.includes('@');
  } catch { return false; }
}
function sitePublicUrlError(value: unknown): { error: string; code: string } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const site = value as Row;
  const fields: [string[], string, string][] = [
    [['messengerUrl', 'messenger_url'],
      'El enlace de Messenger debe ser una URL https válida (ej. https://m.me/<página>) o quedar vacío.',
      'invalid_messenger_url'],
    [['mapUrl', 'map_url'],
      'El enlace de mapa debe ser una URL https válida o quedar vacío (la página buscará la dirección).',
      'invalid_map_url'],
  ];
  for (const [keys, error, code] of fields) {
    for (const key of keys) {
      if (!validSitePublicHttpsUrl(site[key])) return { error, code };
    }
  }
  return null;
}
/** Recorta los campos públicos de contacto/foto/enlaces antes de
 *  guardarlos: lo que se publica es exactamente lo que se validó. */
function normalizeSitePublicFields(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const copy: Row = { ...(value as Row) };
  for (const key of ['phone', 'whatsappPhone', 'whatsapp_phone', 'whatsapp',
    'whatsappUrl', 'whatsapp_url', 'doctorPhotoUrl', 'doctor_photo_url',
    'messengerUrl', 'messenger_url', 'mapUrl', 'map_url',
    'email', 'contactEmail', 'contact_email', 'phoneUrl', 'phone_url']) {
    if (typeof copy[key] === 'string') copy[key] = (copy[key] as string).trim();
  }
  return copy;
}
/** settings site/faq/privacy se guardan PÚBLICOS (is_public=1): una clave
 *  con nombre de secreto (apiKey/token/password/…) pegada por error en el
 *  editor o por API directa no debe persistirse ni publicarse. Se rechaza
 *  el guardado entero sin pisar lo anterior; el resto de claves de
 *  contenido sigue libre (el editor manda el objeto completo). */
function publicSettingsSecretKey(value: unknown): string | null {
  // Iterativo y sin tope de profundidad: el recursivo anterior se
  // detenía a profundidad 6 y una clave apiKey anidada 7 niveles se
  // persistía pública; sin tope recursivo, un JSON muy anidado (64 KB
  // admiten miles de niveles) desbordaría la pila. La pila explícita
  // recorre todo sin ninguna de las dos salidas.
  const stack: unknown[] = [value];
  while (stack.length) {
    const current = stack.pop();
    if (!current || typeof current !== 'object') continue;
    if (Array.isArray(current)) {
      for (const item of current) stack.push(item);
      continue;
    }
    for (const [key, item] of Object.entries(current as Row)) {
      if (/(api[_-]?key|secret|password|passwd|access[_-]?token|refresh[_-]?token|private[_-]?key|credential|^token$|_token$|Token$)/i.test(key)) {
        return key;
      }
      stack.push(item);
    }
  }
  return null;
}
adminRouter.get('/settings/:key', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const key = c.req.param('key');
  if (!['site', 'faq', 'privacy'].includes(key)) return fail(c, 400, 'Esa configuración se edita desde su sección dedicada.', 'settings_key_not_allowed');
  return c.json({ key, value: await getSetting(c.env.DB, tenant, key) });
});
adminRouter.put('/settings/:key', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const key = c.req.param('key');
  if (!['site', 'faq', 'privacy'].includes(key)) return fail(c, 400, 'Esa configuración se edita desde su sección dedicada.', 'settings_key_not_allowed');
  // Forma estricta por clave ANTES de validar/persistir: site y privacy
  // son objetos; faq es el arreglo de preguntas que guarda el editor.
  // Un string/array/número/null en site saltaba los validadores de
  // contacto/foto/enlaces (devuelven null ante no-objeto) y se persistía
  // público pisando el site válido. JSON ilegible o cuerpo no-objeto
  // tampoco se convierte en {} silencioso: 400 sin tocar lo guardado.
  let raw: unknown;
  try { raw = await c.req.json(); } catch { return fail(c, 400, 'Cuerpo JSON no válido.', 'invalid_json'); }
  let value: unknown = raw && typeof raw === 'object' && !Array.isArray(raw) && 'value' in raw
    ? (raw as Row).value : raw;
  const validShape = key === 'faq'
    ? Array.isArray(value)
    : !!value && typeof value === 'object' && !Array.isArray(value);
  if (!validShape) {
    return fail(c, 400,
      key === 'faq' ? 'Las preguntas frecuentes deben ser una lista.' : 'La configuración debe ser un objeto.',
      'invalid_settings_value');
  }
  if (JSON.stringify(value ?? null).length > 64 * 1024) return fail(c, 400, 'El contenido es demasiado grande (máx. 64 KB).', 'too_large');
  const secretKey = publicSettingsSecretKey(value);
  if (secretKey) {
    return fail(c, 400, `La configuración pública no puede guardar secretos («${secretKey}»); quítalo y vuelve a guardar.`, 'settings_secret_not_allowed');
  }
  if (key === 'faq') {
    // Cada pregunta debe ser objeto con question/answer de texto: una
    // lista de strings/números se guardaba pública y la página la
    // descartaba en silencio, perdiendo el FAQ editado sin aviso.
    const badItem = (value as unknown[]).some((item) => !item || typeof item !== 'object'
      || Array.isArray(item)
      || typeof (item as Row).question !== 'string' || !(item as Row).question
      || typeof (item as Row).answer !== 'string' || !(item as Row).answer);
    if (badItem) {
      return fail(c, 400, 'Cada pregunta frecuente necesita pregunta y respuesta de texto.', 'invalid_settings_value');
    }
  }
  if (key === 'site') {
    const contactError = siteContactError(value);
    if (contactError) return fail(c, 400, contactError, 'invalid_contact');
    const photoError = siteDoctorPhotoError(value);
    if (photoError) return fail(c, 400, photoError, 'invalid_doctor_photo_url');
    const urlError = sitePublicUrlError(value);
    if (urlError) return fail(c, 400, urlError.error, urlError.code);
    value = normalizeSitePublicFields(value);
  }
  await putSetting(c.env.DB, tenant, key, value);
  await audit(c, tenant, 'settings.update', 'settings', key);
  return c.json({ ok: true, key, value: await getSetting(c.env.DB, tenant, key) });
});

// ============================ CRM + MÉTRICAS + RESPALDOS ===========================
// Embudo derivado de conversación/intake/citas/lista de espera; lo
// manual (etiquetas, seguimiento, notas, etapa forzada) en crm_cases
// (0008). Tolerante a migración no aplicada: sin tabla, embudo de
// solo lectura derivado y PATCH responde 503 honesto.
adminRouter.get('/crm', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const now = nowIso();
  const convCols = await columns(db, 'conversations').catch(() => [] as string[]);
  const hasDisplayName = convCols.includes('display_name');
  const hasIntakes = (await columns(db, 'booking_intakes').catch(() => [] as string[])).length > 0;
  const hasCrm = (await columns(db, 'crm_cases').catch(() => [] as string[])).length > 0;
  const rows = await all(db,
    `SELECT conv.id, conv.channel, conv.status, conv.ai_paused, conv.unread_count,
            conv.last_message_at, conv.created_at,
            CASE WHEN p.id IS NOT NULL THEN conv.patient_id END AS patient_id,
            p.full_name AS patient_name, p.phone AS patient_phone, p.email AS patient_email,
            ${hasDisplayName ? 'conv.display_name' : 'NULL'} AS display_name,
            ${hasIntakes ? `(SELECT intake.phase FROM booking_intakes intake
              WHERE intake.tenant_id=conv.tenant_id AND intake.conversation_id=conv.id)` : 'NULL'} AS intake_phase,
            ${hasIntakes ? `(SELECT intake.slot_date FROM booking_intakes intake
              WHERE intake.tenant_id=conv.tenant_id AND intake.conversation_id=conv.id)` : 'NULL'} AS intake_slot_date,
            ${hasIntakes ? `(SELECT json_extract(intake.state_json, '$.fullName') FROM booking_intakes intake
              WHERE intake.tenant_id=conv.tenant_id AND intake.conversation_id=conv.id)` : 'NULL'} AS intake_name,
            (SELECT COUNT(*) FROM messages m WHERE m.tenant_id=conv.tenant_id
              AND m.conversation_id=conv.id AND m.direction='inbound') AS inbound_count,
            (SELECT body FROM messages m WHERE m.tenant_id=conv.tenant_id
              AND m.conversation_id=conv.id ORDER BY m.created_at DESC LIMIT 1) AS last_message,
            (SELECT a.status FROM appointments a WHERE a.tenant_id=conv.tenant_id
              AND a.patient_id=conv.patient_id AND a.starts_at>=?
              AND a.status IN ('pending','reserved','confirmed','waiting','in_consultation')
              ORDER BY a.starts_at ASC LIMIT 1) AS future_status,
            (SELECT a.starts_at FROM appointments a WHERE a.tenant_id=conv.tenant_id
              AND a.patient_id=conv.patient_id AND a.starts_at>=?
              AND a.status IN ('pending','reserved','confirmed','waiting','in_consultation')
              ORDER BY a.starts_at ASC LIMIT 1) AS future_starts_at,
            (SELECT a.status FROM appointments a WHERE a.tenant_id=conv.tenant_id
              AND a.patient_id=conv.patient_id ORDER BY a.starts_at DESC LIMIT 1) AS last_status,
            (SELECT a.starts_at FROM appointments a WHERE a.tenant_id=conv.tenant_id
              AND a.patient_id=conv.patient_id ORDER BY a.starts_at DESC LIMIT 1) AS last_starts_at,
            (SELECT COUNT(*) FROM appointments a WHERE a.tenant_id=conv.tenant_id
              AND a.patient_id=conv.patient_id) AS appointments_count,
            EXISTS (SELECT 1 FROM waitlist w WHERE w.tenant_id=conv.tenant_id
              AND w.patient_id=conv.patient_id AND w.status='waiting') AS waitlist_waiting
            ${hasCrm ? `, cc.stage_override, cc.tags_json, cc.assigned_user_id,
              cc.follow_up_at, cc.notes AS crm_notes` : ''}
     FROM conversations conv
     LEFT JOIN patients p ON p.id=conv.patient_id AND p.tenant_id=conv.tenant_id
     ${hasCrm ? 'LEFT JOIN crm_cases cc ON cc.tenant_id=conv.tenant_id AND cc.conversation_id=conv.id' : ''}
     WHERE conv.tenant_id=?
     ORDER BY COALESCE(conv.last_message_at, conv.created_at) DESC
     LIMIT 500`, now, now, tenant).catch(() => []);
  const cases = rows.map((r) => {
    const name = validatePatientFullName(r.patient_name) ??
      validatePatientFullName(r.intake_name) ?? cleanDisplayName(r.display_name);
    const stage = deriveCrmStage({
      appointmentStatus: str(r.future_status) || str(r.last_status) || null,
      hasFutureAppointment: Boolean(r.future_status),
      intakePhase: str(r.intake_phase) || null,
      intakeHasSlot: Boolean(r.intake_slot_date),
      intakeHasData: Boolean(r.intake_name),
      waitlistWaiting: num(r.waitlist_waiting) === 1,
      inboundCount: num(r.inbound_count),
      hasPatient: Boolean(r.patient_id),
      stageOverride: str(r.stage_override) || null,
    });
    let tags: string[] = [];
    try { tags = cleanTags(JSON.parse(str(r.tags_json) || '[]')); } catch { tags = []; }
    return {
      conversationId: r.id, patientId: r.patient_id ?? null, name,
      phone: r.patient_phone ?? null, email: r.patient_email ?? null,
      channel: r.channel, stage, stageOverride: r.stage_override ?? null,
      tags, assignedUserId: r.assigned_user_id ?? null,
      followUpAt: str(r.follow_up_at) || null, notes: r.crm_notes ?? null,
      inboundCount: num(r.inbound_count), unreadCount: num(r.unread_count),
      aiPaused: num(r.ai_paused) === 1,
      lastMessage: r.last_message ?? null, lastMessageAt: r.last_message_at ?? null,
      createdAt: r.created_at,
      nextAppointmentAt: r.future_starts_at ?? null,
      lastAppointmentAt: r.last_starts_at ?? null,
      appointmentsCount: num(r.appointments_count),
      waitlistWaiting: num(r.waitlist_waiting) === 1,
    };
  });
  const totalRow = await first(db,'SELECT COUNT(*) n FROM conversations WHERE tenant_id=?',tenant).catch(()=>null);
  return c.json({ cases, metrics: crmMetrics(cases, now), editable: hasCrm, totalCount: num(totalRow?.n), truncated: num(totalRow?.n) > cases.length });
});

adminRouter.patch('/crm/:conversationId', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  if (!(await columns(db, 'crm_cases').catch(() => [] as string[])).length) {
    return fail(c, 422, 'CRM aún no migrado en esta base (0008).', 'crm_not_migrated');
  }
  const conversationId = c.req.param('conversationId');
  const conv = await first(db,
    'SELECT id FROM conversations WHERE tenant_id=? AND id=?', tenant, conversationId).catch(() => null);
  if (!conv) return fail(c, 404, 'Conversación no encontrada.', 'not_found');
  const b = await body(c);
  const stageOverride = b.stageOverride === null || b.stageOverride === ''
    ? null
    : (CRM_STAGES as readonly string[]).includes(str(b.stageOverride)) ? str(b.stageOverride) : undefined;
  if (stageOverride === undefined) return fail(c, 400, 'Etapa no válida.', 'bad_stage');
  const followUpAt = b.followUpAt === null || b.followUpAt === '' ? null
    : !Number.isNaN(Date.parse(str(b.followUpAt))) ? new Date(str(b.followUpAt)).toISOString() : undefined;
  if (followUpAt === undefined) return fail(c, 400, 'Fecha de seguimiento no válida.', 'bad_follow_up');
  const assignedUserId = b.assignedUserId === null || b.assignedUserId === '' ? null : str(b.assignedUserId);
  if (assignedUserId) {
    const u = await first(db,
      'SELECT id FROM users WHERE id=? AND (tenant_id=? OR tenant_id IS NULL) AND is_active=1',
      assignedUserId, tenant).catch(() => null);
    if (!u) return fail(c, 400, 'Responsable no válido para este consultorio.', 'bad_assignee');
  }
  const tags = cleanTags(b.tags);
  const notes = str(b.notes).slice(0, 2000) || null;
  const now = nowIso();
  await db.prepare(
    `INSERT INTO crm_cases (tenant_id, conversation_id, stage_override, tags_json,
       assigned_user_id, follow_up_at, notes, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(tenant_id, conversation_id) DO UPDATE SET
       stage_override=excluded.stage_override, tags_json=excluded.tags_json,
       assigned_user_id=excluded.assigned_user_id, follow_up_at=excluded.follow_up_at,
       notes=excluded.notes, updated_at=excluded.updated_at`,
  ).bind(tenant, conversationId, stageOverride, JSON.stringify(tags),
    assignedUserId, followUpAt, notes, now, now).run();
  await audit(c, tenant, 'crm.case.update', 'conversation', conversationId,
    { stageOverride, tags: tags.length, followUp: Boolean(followUpAt) });
  return c.json({ ok: true, conversationId, stageOverride, tags, assignedUserId, followUpAt, notes });
});

// Métricas reales por periodo (7/30/90 días): conversaciones, citas por
// fuente/estado, conversión conversación→cita, demanda por hora local,
// servicios, respuesta IA (conteo) e ingreso registrado (solo admin).
// Nunca estimados disfrazados: lo que no se mide va null.
adminRouter.get('/metrics', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const daysRaw = num(c.req.query('days'), 30);
  const days = [7, 30, 90].includes(daysRaw) ? daysRaw : 30;
  const to = new Date();
  const from = new Date(to.getTime() - days * 86400000);
  const fromIso = from.toISOString(); const toIso = to.toISOString();
  const [conversations, inbound, outboundAi, appointments, bookedFromMessenger] = await Promise.all([
    scalar(db, 'SELECT COUNT(*) n FROM conversations WHERE tenant_id=? AND created_at>=? AND created_at<?', tenant, fromIso, toIso),
    scalar(db, `SELECT COUNT(*) n FROM messages WHERE tenant_id=? AND direction='inbound' AND created_at>=? AND created_at<?`, tenant, fromIso, toIso),
    scalar(db, `SELECT COUNT(*) n FROM messages WHERE tenant_id=? AND direction='outbound' AND sender_type='ai' AND created_at>=? AND created_at<?`, tenant, fromIso, toIso),
    scalar(db, 'SELECT COUNT(*) n FROM appointments WHERE tenant_id=? AND created_at>=? AND created_at<?', tenant, fromIso, toIso),
    scalar(db, `SELECT COUNT(*) n FROM appointments WHERE tenant_id=? AND source='messenger' AND created_at>=? AND created_at<?`, tenant, fromIso, toIso),
  ]);
  const byStatusRows = await all(db,
    `SELECT status, COUNT(*) n FROM appointments WHERE tenant_id=? AND starts_at>=? AND starts_at<? GROUP BY status`,
    tenant, fromIso, toIso).catch(() => []);
  const byStatus: Record<string, number> = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const r of byStatusRows) byStatus[String(r.status)] = num(r.n);
  const bySourceRows = await all(db,
    `SELECT source, COUNT(*) n FROM appointments WHERE tenant_id=? AND created_at>=? AND created_at<? GROUP BY source`,
    tenant, fromIso, toIso).catch(() => []);
  const topServices = await all(db,
    `SELECT s.name AS name, COUNT(*) n FROM appointments a
     JOIN services s ON s.id=a.service_id AND s.tenant_id=a.tenant_id
     WHERE a.tenant_id=? AND a.starts_at>=? AND a.starts_at<? AND a.status!='cancelled'
     GROUP BY s.id ORDER BY n DESC LIMIT 5`, tenant, fromIso, toIso).catch(() => []);
  // Demanda por hora local (America/Mexico_City = UTC-6 fijo desde 2022).
  const hourRows = await all(db,
    `SELECT CAST(strftime('%H', starts_at, '-6 hours') AS INTEGER) AS hour, COUNT(*) n
     FROM appointments WHERE tenant_id=? AND starts_at>=? AND starts_at<? AND status!='cancelled'
     GROUP BY hour ORDER BY hour`, tenant, fromIso, toIso).catch(() => []);
  const income = (await columns(db, 'payments').catch(() => [] as string[])).includes('direction')
    ? " AND direction='income'" : '';
  const revenueCents = isAdmin(c)
    ? await scalar(db, `SELECT COALESCE(SUM(amount_cents),0) n FROM payments WHERE tenant_id=? AND status='paid'${income} AND COALESCE(paid_at,created_at)>=? AND COALESCE(paid_at,created_at)<?`, tenant, fromIso, toIso)
    : null;
  return c.json({
    days, from: fromIso, to: toIso,
    conversations, inboundMessages: inbound, aiReplies: outboundAi,
    appointmentsCreated: appointments, appointmentsFromMessenger: bookedFromMessenger,
    conversionPct: conversations
      ? Math.min(100, Math.round((bookedFromMessenger / conversations) * 1000) / 10) : null,
    byStatus,
    bySource: Object.fromEntries(bySourceRows.map((r) => [String(r.source), num(r.n)])),
    topServices: topServices.map((r) => ({ name: r.name, count: num(r.n) })),
    demandByHour: hourRows.map((r) => ({ hour: num(r.hour), count: num(r.n) })),
    revenueRegisteredCents: revenueCents,
  });
});

adminRouter.get('/ai-observability', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const daysRaw = num(c.req.query('days'), 30); const days=[7,30,90].includes(daysRaw)?daysRaw:30;
  const from = new Date(Date.now()-days*86400000).toISOString();
  const turns = await first(c.env.DB,`SELECT COUNT(*) n, SUM(model_calls) calls, SUM(total_ms) total_ms FROM ai_turns WHERE tenant_id=? AND started_at>=?`,tenant,from).catch(()=>null);
  const calls = await first(c.env.DB,`SELECT COUNT(*) n, SUM(prompt_tokens) prompt_tokens, SUM(cache_hit_tokens) cache_hit, SUM(cache_miss_tokens) cache_miss, SUM(completion_tokens) completion_tokens, SUM(cost_microusd) cost_microusd, AVG(duration_ms) avg_ms FROM ai_model_calls WHERE tenant_id=? AND started_at>=?`,tenant,from).catch(()=>null);
  const fallbacks = await first(c.env.DB,`SELECT COUNT(*) n FROM ai_turns WHERE tenant_id=? AND started_at>=? AND assistant_status='fallback'`,tenant,from).catch(()=>null);
  return c.json({ days, telemetryAvailable: Boolean(turns), turns: num(turns?.n), modelCalls: num(calls?.n),
    promptTokens: num(calls?.prompt_tokens), cacheHitTokens: num(calls?.cache_hit), cacheMissTokens: num(calls?.cache_miss),
    completionTokens: num(calls?.completion_tokens), estimatedCostUsd: num(calls?.cost_microusd)/1e6,
    avgModelMs: calls?.avg_ms==null?null:Math.round(num(calls.avg_ms)), fallbacks: num(fallbacks?.n) });
});

// Estado de respaldos (solo admin): configuración sin secretos +
// último objeto en el bucket dedicado si el binding existe.
adminRouter.get('/backups/status', requireRole('superadmin'), async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const env = c.env as unknown as Record<string, unknown>;
  const { getBackupConfigurationStatus } = await import('../integrations/backup');
  const status = getBackupConfigurationStatus(c.env as never, 'export');
  let latest: { key: string; uploaded: string; size: number } | null = null;
  let objectCount: number | null = null;
  const bucket = env.BACKUPS as R2Bucket | undefined;
  if (bucket) {
    try {
      const listed = await bucket.list({ prefix: 'pandito-medical-ai/backups/', limit: 100 });
      objectCount = listed.objects.length;
      const sorted = [...listed.objects].sort((a, b) => b.uploaded.getTime() - a.uploaded.getTime());
      if (sorted[0]) latest = {
        key: sorted[0].key, uploaded: sorted[0].uploaded.toISOString(), size: sorted[0].size,
      };
    } catch { /* estado honesto: configurado pero no legible */ }
  }
  return c.json({
    configured: status.enabled,
    missing: status.reasons ?? [],
    bucketBound: Boolean(bucket),
    objectCount, latest,
    cronEnabled: env.BACKUP_CRON_ENABLED === 'true',
  });
});


adminRouter.post('/backups/run', requireRole('superadmin'), async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const { exportEncryptedBackupToR2 } = await import('../integrations/backup');
  const result = await exportEncryptedBackupToR2(c.env as never, { reason: 'manual' });
  await audit(c, tenant, 'backup.manual', 'backup', undefined,
    { status: result.status, code: result.code ?? null });
  return c.json({
    status: result.status, code: result.code ?? null,
    objectBytes: result.objectBytes ?? null,
    tableCount: result.tableCount ?? null, rowCount: result.rowCount ?? null,
  }, result.status === 'stored' || result.status === 'already_exists' ? 200 : 422);
});

// ============================ CONVERSACIONES (Messenger / correo) ============================
// Sin leer: abrir el hilo (GET .../messages, que es lo que la UI ya llama
// en loadThread y parchea el badge desde `conversation`) limpia
// unread_count en servidor; POST .../mark-read es el mismo gesto explícito
// (patrón pause-ai/resume-ai, sin cuerpo) para quien no quiera releer los
// mensajes. Misma superficie de roles que lista/hilo/reply: cualquier rol
// autenticado del tenant (requireAuth + tenantScope + requireTenant);
// settings/automations/templates siguen adminOnly, sin cambio. Leer una
// conversación cerrada también limpia el badge y NO la reabre (closed
// sigue rechazando pause/resume/reply con 409). Sin auditoría: es lectura,
// y auditar cada apertura/refresco inundaría audit_logs.
// patient_id solo si la paciente es del mismo tenant: una conversación
// contaminada no expone el id ajeno (patrón waitlist).
// Cola humana (punto 1): «esperando persona» = derivada/pausada que aún
// nadie atendió. status='pending' es la marca que ponen transfer_to_human,
// la emergencia y pause-ai; una pausada con un entrante SIN respuesta
// humana enviada también espera (filas viejas pausadas sin pending, o un
// entrante nuevo mientras una persona llevaba el hilo). Antes esa segunda
// rama miraba unread_count: abrir el hilo lo limpiaba y la paciente salía
// de la cola sin que nadie le respondiera. Ahora manda el hecho, no el
// badge: leer no atiende. Una pausada ya respondida por una persona
// (saliente human 'sent' posterior al último entrante) NO cuenta aunque
// quede sin-leer residual: la atiende la persona y el badge no debe
// quedarse encendido hasta devolverla a Inés.
// waiting_since = PRIMER entrante aún sin respuesta humana enviada: un
// «¿hola?» de seguimiento no reinicia la antigüedad (antes era el último
// entrante y la espera se veía recién empezada). Sin entrante sin
// responder (pause-ai tras respuesta de Inés), el updated_at de la
// derivación. Límite conocido sin columna nueva: en un hilo largo que
// Inés atendió y luego derivó, el primer entrante tras la última
// respuesta humana puede ser anterior a la derivación; la hora exacta de
// derivación exige columna waiting_since sellada en cada transición.
const LAST_HUMAN_SENT_SQL = `(SELECT MAX(h.created_at) FROM messages h
    WHERE h.tenant_id = conv.tenant_id AND h.conversation_id = conv.id
      AND h.direction = 'outbound' AND h.sender_type = 'human'
      AND h.status = 'sent')`;
const UNANSWERED_INBOUND_SQL = `EXISTS (
  SELECT 1 FROM messages m
   WHERE m.tenant_id = conv.tenant_id AND m.conversation_id = conv.id
     AND m.direction = 'inbound'
     AND m.created_at > COALESCE(${LAST_HUMAN_SENT_SQL}, ''))`;
const WAITING_HUMAN_SQL = `(conv.status = 'pending'
  OR (conv.ai_paused = 1 AND conv.status != 'closed' AND ${UNANSWERED_INBOUND_SQL}))`;
const WAITING_SINCE_SQL = `COALESCE(
  (SELECT MIN(m.created_at) FROM messages m
    WHERE m.tenant_id = conv.tenant_id AND m.conversation_id = conv.id
      AND m.direction = 'inbound'
      AND m.created_at > COALESCE(${LAST_HUMAN_SENT_SQL}, '')),
  conv.updated_at, conv.created_at)`;
const CONV_SELECT = `SELECT conv.id, conv.tenant_id,
       CASE WHEN p.id IS NOT NULL THEN conv.patient_id END AS patient_id,
       conv.channel, conv.status, conv.ai_enabled, conv.ai_paused,
       conv.unread_count, conv.last_message_at, conv.created_at, conv.updated_at,
       CASE WHEN ${WAITING_HUMAN_SQL} THEN 1 ELSE 0 END AS waiting_human,
       CASE WHEN ${WAITING_HUMAN_SQL} THEN ${WAITING_SINCE_SQL} END AS waiting_since
  FROM conversations conv
  LEFT JOIN patients p ON p.id = conv.patient_id AND p.tenant_id = conv.tenant_id
  WHERE conv.tenant_id=? AND conv.id=?`;
/** Resta solo el unread observado al abrir: si un entrante llega en
 *  carrera (webhook incrementa entre la lectura y este UPDATE), su
 *  sin-leer sobrevive en vez de borrarse sin haberse visto. Devuelve la
 *  fila fresca tenant-scoped (o null si desapareció en la carrera). */
async function markConversationRead(db: D1Database, tenant: string, id: string, observedUnread: unknown): Promise<Row | null> {
  const observed = Math.max(0, Math.trunc(num(observedUnread)));
  if (observed > 0) {
    await db.prepare(
      'UPDATE conversations SET unread_count = MAX(unread_count - ?, 0), updated_at = ? WHERE tenant_id = ? AND id = ?',
    ).bind(observed, nowIso(), tenant, id).run();
  }
  return first(db, CONV_SELECT, tenant, id).catch(() => null);
}
// Último relleno de nombres de perfil desde Zernio por tenant: la
// bandeja se auto-refresca cada 30 s y no debe martillar su API.
const displayNameSyncAt = new Map<string, number>();

adminRouter.get('/conversations', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  // Nombre a mostrar: ficha válida > nombre ya dado en el intake >
  // nombre de perfil Messenger (display_name, migración 0007). Antes
  // solo ficha: todo hilo sin agendar decía «Contacto» aunque la
  // paciente ya hubiera dado su nombre o Zernio mandara el de perfil.
  // Columnas/tablas opcionales según migración aplicada: sin ellas la
  // lista sigue saliendo (nunca vacía por un nombre).
  const convCols = await columns(db, 'conversations').catch(() => [] as string[]);
  const hasDisplayName = convCols.includes('display_name');
  const hasIntakes = (await columns(db, 'booking_intakes').catch(() => [] as string[])).length > 0;
  // Esperando persona PRIMERO (la que más lleva esperando arriba) y el
  // resto por actividad reciente: con el tope de 200, una derivada vieja
  // ya no puede quedar fuera de la lista por hilos recientes.
  const rows = await all(db,
    `SELECT conv.id, conv.tenant_id,
            CASE WHEN p.id IS NOT NULL THEN conv.patient_id END AS patient_id,
            conv.channel, conv.status, conv.ai_enabled, conv.ai_paused,
            conv.unread_count, conv.last_message_at, conv.created_at, conv.updated_at,
            conv.external_id, p.full_name AS patient_name,
            ${hasDisplayName ? 'conv.display_name' : 'NULL'} AS display_name,
            ${hasIntakes
              ? `(SELECT json_extract(intake.state_json, '$.fullName') FROM booking_intakes intake
                   WHERE intake.tenant_id=conv.tenant_id AND intake.conversation_id=conv.id)`
              : 'NULL'} AS intake_name,
       CASE WHEN ${WAITING_HUMAN_SQL} THEN 1 ELSE 0 END AS waiting_human,
       CASE WHEN ${WAITING_HUMAN_SQL} THEN ${WAITING_SINCE_SQL} END AS waiting_since,
       (SELECT body FROM messages m WHERE m.tenant_id=conv.tenant_id AND m.conversation_id=conv.id ORDER BY m.created_at DESC LIMIT 1) AS last_message,
       (SELECT COUNT(*) FROM messages m WHERE m.tenant_id=conv.tenant_id AND m.conversation_id=conv.id) AS messages_count
     FROM conversations conv
     LEFT JOIN patients p ON p.id=conv.patient_id AND p.tenant_id=conv.tenant_id
     WHERE conv.tenant_id=?
     ORDER BY waiting_human DESC,
              CASE WHEN waiting_human = 1 THEN waiting_since END ASC,
              COALESCE(conv.last_message_at, conv.updated_at, conv.created_at) DESC
     LIMIT 200`, tenant).catch(() => []);
  const resolveName = (r: Row): string | null =>
    validatePatientFullName(r.patient_name) ??
    validatePatientFullName(r.intake_name) ??
    cleanDisplayName(r.display_name);
  // Relleno de hilos viejos sin nombre: una lectura del inbox Zernio
  // (participantName por PSID exacto, solo transporte activo zernio de
  // este tenant, máx. cada 10 min) y se guarda en display_name. Un
  // fallo no rompe la lista: quedan como estaban.
  const missing = rows.filter((r) => !resolveName(r) && r.channel !== 'email' && str(r.external_id));
  if (hasDisplayName && missing.length > 0 &&
      Date.now() - (displayNameSyncAt.get(tenant) ?? 0) > 10 * 60 * 1000) {
    displayNameSyncAt.set(tenant, Date.now());
    try {
      const transportMod = await import('../integrations/messenger-transport');
      const provider = await transportMod.loadMessengerProvider(c.env, tenant);
      if (provider.active === 'zernio') {
        const zernioMod = await import('../integrations/zernio-messenger');
        const names = await zernioMod.listZernioParticipantNames(c.env, {
          accountLock: provider.zernioAccountId,
          profileLock: provider.zernioProfileId,
          pageId: (c.env as { META_PAGE_ID?: string }).META_PAGE_ID,
        });
        if (names) {
          for (const r of missing) {
            const name = names.get(str(r.external_id));
            if (!name) continue;
            r.display_name = name;
            await db.prepare(
              `UPDATE conversations SET display_name = ?
                WHERE id = ? AND tenant_id = ? AND display_name IS NULL`,
            ).bind(name, r.id, tenant).run().catch(() => undefined);
          }
        }
      }
    } catch { /* nombres cosméticos: la lista manda */ }
  }
  const items = camelRows(rows).map((item, i) => {
    const name = resolveName(rows[i]);
    const { intake_name: _in, intakeName: _iN, external_id: _ex, externalId: _eI, ...rest } = item;
    return { ...rest, patient_name: name, patientName: name };
  });
  // Total real del tenant + recorte honesto: la lista trae hasta 200
  // (esperando persona primero) y la UI ya no infiere «puede haber
  // más» del tamaño cargado. Exactamente 200 con total 200 NO está
  // recortada. Si el conteo falla, total=null y truncated solo se
  // afirma como posible al llenar el tope (la UI lo nombra así).
  const totalRow = await first(
    db,
    'SELECT COUNT(*) n FROM conversations WHERE tenant_id=?',
    tenant,
  ).catch(() => null);
  const total = totalRow ? num(totalRow.n) : null;
  const truncated = total !== null ? total > items.length : items.length >= 200;
  return c.json({ conversations: items, items, total, truncated });
});
// Contador de la cola humana para el badge fuera de Conversaciones:
// solo conteo y antigüedad de la más vieja, SIN nombres ni mensajes
// (el shell del panel lo consulta seguido y no necesita PII). Un error
// de DB propaga (500 saneado de onError): responder 0 con la DB caída
// apagaba el badge como si nadie esperara, y el shell ya conserva el
// último conteo conocido cuando la consulta falla.
adminRouter.get('/conversations/human-queue', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const row = await first(c.env.DB,
    `SELECT COUNT(*) AS waiting_count, MIN(${WAITING_SINCE_SQL}) AS oldest_waiting_since
       FROM conversations conv
      WHERE conv.tenant_id = ? AND ${WAITING_HUMAN_SQL}`, tenant);
  const resultsRow = await first(c.env.DB,
    `SELECT COUNT(*) n FROM lab_results WHERE tenant_id=? AND status IN ('pending_match','pending_approval')`, tenant).catch(()=>null);
  const incidentsRow = await first(c.env.DB,
    `SELECT COUNT(*) n FROM ops_incidents WHERE tenant_id=? AND status='open'`, tenant).catch(()=>null);
  const resultsPending = num(resultsRow?.n); const openIncidents = num(incidentsRow?.n);
  return c.json({
    waitingCount: num(row?.waiting_count) + resultsPending + openIncidents,
    conversationsWaiting: num(row?.waiting_count), resultsPending, openIncidents,
    oldestWaitingSince: (row?.oldest_waiting_since as string | null) ?? null,
  });
});
adminRouter.get('/conversations/:id/messages', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const id = c.req.param('id');
  const conv = await first(db, CONV_SELECT, tenant, id).catch(() => null);
  if (!conv) return fail(c, 404, 'Conversación no encontrada.');
  // Los 500 MÁS RECIENTES en orden cronológico: con ASC LIMIT 500 un hilo
  // largo mostraba solo el inicio, el mensaje nuevo de la paciente no se
  // veía y aun así se limpiaba el unread de abajo (badge borrado sin
  // haber visto el mensaje). LIMIT 501 + recorte: messagesTruncated dice
  // la verdad si quedó historial fuera.
  const rowsPlus = await all(db, 'SELECT id, conversation_id, channel, direction, sender_type, body, metadata_json, status, created_at FROM messages WHERE tenant_id=? AND conversation_id=? ORDER BY created_at DESC, id DESC LIMIT 501', tenant, id).catch(() => []);
  const messagesTruncated = rowsPlus.length > 500;
  const rows = rowsPlus.slice(0, 500).reverse();
  const items = camelRows(rows).map((m) => {
    let delivery: string | undefined;
    try { delivery = (JSON.parse(String(m.metadata_json ?? '{}')) as Row).delivery as string | undefined; } catch { /* */ }
    const { metadata_json: _mj, metadataJson: _mJ, ...rest } = m;
    return { ...rest, delivery };
  });
  // Abrir el hilo = leído: se limpia el unread observado y se devuelve la
  // conversación fresca (unreadCount 0 salvo entrante en carrera), que es
  // de donde la UI parchea el badge sin inventar contrato nuevo.
  const fresh = await markConversationRead(db, tenant, id, conv.unread_count);
  return c.json({ conversation: camelRow(fresh ?? { ...conv, unread_count: 0 }), messages: items, items, messagesTruncated, truncated: messagesTruncated });
});
adminRouter.post('/conversations/:id/mark-read', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const id = c.req.param('id');
  const conv = await first(db, CONV_SELECT, tenant, id).catch(() => null);
  if (!conv) return fail(c, 404, 'Conversación no encontrada.');
  const fresh = await markConversationRead(db, tenant, id, conv.unread_count);
  return c.json({ ok: true, conversation: camelRow(fresh ?? { ...conv, unread_count: 0 }) });
});
async function setAiPaused(c: Ctx, paused: boolean) {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const id = c.req.param('id') ?? '';
  const conv = await first(db, CONV_SELECT, tenant, id).catch(() => null);
  if (!conv) return fail(c, 404, 'Conversación no encontrada.');
  // Pausar/reactivar NO reabre una conversación cerrada: closed se conserva.
  if (String(conv.status) === 'closed') {
    return fail(c, 409, 'Esta conversación está cerrada; pausar o reactivar la IA no la reabre.', 'conversation_closed');
  }
  // Devolver a Inés revisa el mensaje nuevo: si la paciente escribió y
  // ninguna persona le ha respondido (p. ej. escribió mientras atendías
  // o justo antes de pulsar), devolverla la dejaba fuera de la cola y
  // Inés no contesta mensajes ya guardados, solo el siguiente entrante:
  // quedaba varada. Se frena con 409 y la UI pide confirmación explícita
  // (force) solo para «ya la atendí fuera del panel» (teléfono/presencial);
  // ese override queda en la auditoría.
  let forceResume = false;
  if (!paused) {
    const b = await body(c);
    forceResume = b.force === true;
    if (!forceResume) {
      // Sin catch: si no se puede revisar, no se devuelve a ciegas (500).
      const unanswered = await first(db,
        `SELECT ${UNANSWERED_INBOUND_SQL} AS unanswered
           FROM conversations conv WHERE conv.tenant_id=? AND conv.id=?`,
        tenant, id);
      if (num(unanswered?.unanswered) === 1) {
        return fail(c, 409,
          'Hay un mensaje de la paciente sin respuesta de una persona en este hilo. Respóndele desde aquí antes de devolverla a Inés (Inés no contesta mensajes ya guardados), o confirma que ya la atendiste fuera del panel para devolverla igual.',
          'unanswered_message');
      }
    }
  }
  const cols = await columns(db, 'conversations');
  const data: Row = {};
  if (cols.includes('ai_paused')) data.ai_paused = paused ? 1 : 0;
  if (cols.includes('status')) data.status = paused ? 'pending' : 'open';
  await updateRow(db, 'conversations', id, tenant, data);
  await audit(c, tenant, paused ? 'conversation.pause_ai' : 'conversation.resume_ai', 'conversation', id,
    forceResume ? { force: true, unanswered_override: true } : undefined);
  // «Ya atendí · devolver a Inés» (resume-ai): quita la pausa y limpia el
  // pendiente SOLO en esta conversación. Devolverla no diagnostica ni
  // valora síntomas: Inés retoma recepción/información para agendar y
  // sigue derivando lo clínico/emergencia como siempre. Si la IA está
  // desactivada en el hilo, quitar la pausa no la enciende y se dice.
  const aiEnabledInThread = num(conv.ai_enabled) === 1;
  return c.json({
    ok: true, aiPaused: paused, waitingHuman: paused,
    conversation: camelRow(await first(db, CONV_SELECT, tenant, id)),
    detail: paused
      ? 'Inés pausada en esta conversación: queda esperando persona y responde una persona.'
      : aiEnabledInThread
        ? 'Ya atendiste: conversación devuelta a Inés, que retoma solo la recepción en este hilo (no diagnostica; lo clínico sigue derivando a persona/doctora).'
        : 'Ya atendiste: pendiente limpio, pero la IA sigue desactivada en este hilo, así que sigue atendiendo una persona.',
  });
}
adminRouter.post('/conversations/:id/pause-ai', (c) => setAiPaused(c, true));
adminRouter.post('/conversations/:id/resume-ai', (c) => setAiPaused(c, false));
adminRouter.post('/conversations/:id/reply', async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const id = c.req.param('id');
  const convCols = await columns(db, 'conversations');
  const externalCol = convCols.includes('external_id') ? ', external_id' : '';
  const conv = await first(db, `SELECT id, tenant_id, patient_id, channel, status, ai_enabled, ai_paused, unread_count, last_message_at, created_at, updated_at${externalCol} FROM conversations WHERE tenant_id=? AND id=?`, tenant, id).catch(() => null);
  if (!conv) return fail(c, 404, 'Conversación no encontrada.');
  if (String(conv.status) === 'closed') {
    return fail(c, 409, 'Esta conversación está cerrada; no se envió ninguna respuesta.', 'conversation_closed');
  }
  const b = await body(c);
  const text = str(b.body ?? b.text ?? b.message);
  if (!text) return fail(c, 400, 'Escribe el mensaje antes de enviarlo.');
  if (text.length > 2000) return fail(c, 400, 'El mensaje es demasiado largo (máx. 2000 caracteres).');
  const channel = str(conv.channel) === 'email' ? 'email' : 'messenger';
  // Responder como persona toma la conversación: Inés se pausa en ESTE
  // hilo ANTES de enviar, para que no conteste encima mientras sale la
  // respuesta (el webhook relee ai_paused justo antes de enviar lo suyo).
  // Si esta escritura falla, propaga y no se envía nada: fail-closed.
  // El pendiente se limpia más abajo solo si el canal confirma/acepta;
  // si el envío falla, la paciente sigue esperando persona.
  const replyStartedAt = nowIso();
  if (convCols.includes('ai_paused')) {
    await updateRow(db, 'conversations', id, tenant, { ai_paused: 1 });
  }
  const patient = conv.patient_id
    ? await loadNotifyPatient(db, tenant, String(conv.patient_id))
    : null;
  // Envío honesto con las integraciones existentes (mismas guardas que el
  // motor de notificaciones): demo explícito o señales contradictorias =>
  // test_logged y CERO salidas externas aunque haya token/llave; Messenger
  // exige PSID real + ventana 24 h probada por el último entrante; Resend
  // exige llave + remitente verificado. Solo un 'sent' confirmado por el
  // proveedor (message_id/id) marca el mensaje como enviado; nunca se
  // finge 'sent' por tener credenciales ni queda un 'queued' que ningún
  // cron procesa.
  // Se registra antes de enviar (failed/queued_test): si el proceso muere
  // a mitad, el hilo no pierde la respuesta ni la marca enviada sin prueba.
  const msgId = uid();
  await insertRow(db, 'messages', {
    id: msgId, tenant_id: tenant, conversation_id: id, direction: 'outbound', sender_type: 'human',
    sender_user_id: user(c)?.id ?? null, channel, body: text,
    metadata_json: JSON.stringify({ delivery: 'queued_test' }),
    status: 'failed', created_at: nowIso(),
  });
  let result: { status: string; detail: string; providerMessageId?: string };
  // Metadata de transporte para que el cron pueda reintentar una
  // respuesta manual Zapier fallida igual que una automática
  // (transport/send_status/zapier_attempts/inbound_at/page_id): antes
  // solo se guardaba delivery/providerStatus y el reintento nunca la
  // recogía. En correo/meta no hay reintento de mensajes hoy.
  let transportMeta: Record<string, unknown> = {};
  try {
    if (channel === 'email') {
      const to = isEmailRecipient(patient?.email ?? null) ? patient!.email!.trim()
        : isEmailRecipient(str(conv.external_id) || null) ? str(conv.external_id) : null;
      if (!to) {
        result = { status: 'failed', detail: 'La conversación no tiene un correo válido vinculado; no se envió nada ni se inventó destinatario.' };
      } else {
        const tenantRow = await first(db, 'SELECT name FROM tenants WHERE id = ?', tenant).catch(() => null);
        const mod = await import('../integrations/resend');
        result = await mod.sendEmail(c.env, {
          to,
          subject: `Mensaje de ${str(tenantRow?.name) || 'tu consultorio'}`,
          text,
          idempotencyKey: `admin-reply-${msgId}`,
        });
      }
    } else {
      const psid = isMessengerPsid(patient?.messenger_psid ?? null) ? patient!.messenger_psid!.trim()
        : isMessengerPsid(str(conv.external_id) || null) ? str(conv.external_id) : null;
      if (!psid) {
        result = { status: 'failed', detail: 'La conversación no tiene un PSID de Messenger vinculado (un teléfono o correo nunca es PSID); no se envió nada.' };
      } else {
        const lastInbound = await first(db,
          `SELECT MAX(created_at) AS last_at FROM messages
            WHERE tenant_id=? AND conversation_id=? AND direction='inbound'`,
          tenant, id).catch(() => null);
        // Selector por tenant: la respuesta manual sale por el mismo
        // transporte activo que Inés (legado Zapier/Meta, o Zernio).
        const transportMod = await import('../integrations/messenger-transport');
        const provider = await transportMod.loadMessengerProvider(c.env, tenant, psid);
        const pageId = (c.env as { META_PAGE_ID?: string }).META_PAGE_ID;
        transportMeta = provider.active === 'meta'
          ? { transport: 'meta', provider: 'messenger', manual_reply: true }
          : {
              transport: provider.active,
              provider: provider.active,
              page_id: pageId ?? null,
              inbound_at: str(lastInbound?.last_at) || null,
              transport_attempts: 1,
              transport_claim_at: null,
              zapier_attempts: 1,
              zapier_claim_at: null,
              manual_reply: true,
            };
        result = await transportMod.sendMessengerViaTransport(c.env, {
          tenantId: tenant,
          transport: provider.active,
          psid, text, pageId,
          messageId: msgId,
          idempotencyKey: msgId,
          lastInboundAt: str(lastInbound?.last_at) || null,
        });
      }
    }
  } catch {
    result = { status: 'failed', detail: 'No se pudo completar el envío por el canal; el mensaje quedó registrado como no enviado.' };
  }
  const sent = result.status === 'sent';
  // Un 2xx del Catch Hook de Zapier es accepted_by_zapier, no envío
  // confirmado por Messenger: delivery lo dice y la UI lo pinta ámbar.
  const acceptedByZapier = sent && transportMeta.transport === 'zapier';
  const acceptedByZernio = sent && transportMeta.transport === 'zernio';
  const delivery = acceptedByZapier ? 'accepted_by_zapier'
    : acceptedByZernio ? 'accepted_by_zernio'
    : sent ? 'sent'
    : result.status === 'test_logged' || result.status === 'not_configured' ? 'queued_test'
    : 'failed';
  await updateRow(db, 'messages', msgId, tenant, {
    external_message_id: sent ? (result.providerMessageId ?? null) : null,
    metadata_json: JSON.stringify({
      delivery,
      providerStatus: result.status,
      send_status: result.status,
      detail: result.detail,
      ...transportMeta,
    }),
    status: sent ? 'sent' : 'failed',
  });
  // Pendiente consistente con el resultado: envío confirmado o aceptado
  // por Zapier (con reintento automático si luego falla) = ya atendió una
  // persona, status vuelve a 'open' con Inés pausada. Fallo o cola de
  // prueba = no llegó, sigue 'pending' esperando persona. Si la paciente
  // escribió de nuevo mientras salía la respuesta, ese entrante no se
  // limpia: el hilo sigue esperando persona (NOT EXISTS por hora de
  // inicio de esta respuesta).
  if (sent && convCols.includes('status')) {
    await db.prepare(
      `UPDATE conversations
          SET status = 'open', last_message_at = ?, updated_at = ?
        WHERE tenant_id = ? AND id = ? AND status = 'pending'
          AND NOT EXISTS (
            SELECT 1 FROM messages m
             WHERE m.tenant_id = conversations.tenant_id
               AND m.conversation_id = conversations.id
               AND m.direction = 'inbound' AND m.created_at > ?)`,
    ).bind(nowIso(), nowIso(), tenant, id, replyStartedAt).run();
    await updateRow(db, 'conversations', id, tenant, { last_message_at: nowIso() });
  } else {
    await updateRow(db, 'conversations', id, tenant, { last_message_at: nowIso() });
  }
  await audit(c, tenant, 'conversation.reply', 'conversation', id, { channel, delivery, providerStatus: result.status });
  const freshConv = await first(db, CONV_SELECT, tenant, id).catch(() => null);
  // Misma definición de cola que lista/human-queue (waiting_human del
  // SELECT), no una recalculada aquí que pueda divergir.
  const waitingHuman = !!freshConv && num(freshConv.waiting_human) === 1;
  return c.json({
    ok: sent, sent, delivery, providerStatus: result.status,
    aiPaused: true, waitingHuman,
    conversation: camelRow(freshConv),
    message: camelRow(await first(db, 'SELECT id, conversation_id, channel, direction, sender_type, body, status, created_at FROM messages WHERE tenant_id=? AND id=?', tenant, msgId).catch(() => null)),
    detail: (acceptedByZapier
      ? 'accepted_by_zapier: Zapier aceptó la respuesta; la entrega final en Messenger no está confirmada por esta respuesta.'
      : acceptedByZernio
        ? 'accepted_by_zernio: Zernio aceptó la respuesta; la entrega final en Messenger no está confirmada por esta respuesta.'
      : sent
        ? (channel === 'email' ? 'Correo enviado por Resend.' : 'Mensaje enviado por Messenger.')
        : result.status === 'failed' &&
            (transportMeta.transport === 'zapier' || transportMeta.transport === 'zernio')
          ? `No se envió a la paciente todavía; quedó registrada para reintento automático por ${transportMeta.transport === 'zernio' ? 'Zernio' : 'Zapier'}. ${result.detail}`
          : `No se envió a la paciente. ${result.detail}`)
      + (waitingHuman
        ? ' Inés quedó pausada en esta conversación y sigue esperando persona.'
        : ' Inés quedó pausada en esta conversación; ya no está esperando persona. Devuélvela con «Ya atendí · devolver a Inés» cuando termines.'),
  }, 201);
});

// ============================ INTEGRACIONES (estado honesto, sin secretos) ============================
interface IntegrationInfo { provider: string; name: string; configured: boolean; status: string; detail: string; optional?: boolean; publicInfo?: Record<string, string> }
// Dato público verificado de la página (no secreto). Sin tel/correo/username públicos.
const FACEBOOK_PAGE = { name: 'Ginecologia Integral Gto', pageId: '1121622451045438' };
async function integrations(c: Ctx, tenant: string): Promise<IntegrationInfo[]> {
  const env = c.env as unknown as Record<string, string | undefined>;
  // Misma regla fail-closed que los motores (isMessengerConfigured /
  // isGoogleConfigured / isDeepSeekConfigured / isResendConfigured):
  // configured = puede operar de verdad, no solo "hay una var". Token o
  // clave de puros espacios (o con espacios internos, mal copiada) no
  // configura nada, y en demo/contradicción ningún motor sale a la red
  // aunque existan credenciales: reportarlo configurado era mentir.
  // Esta ruta nunca llama a la API de nadie: con credenciales utilizables
  // el estado es configured_not_verified, jamás "conectado".
  const demoBlocked = isDemo(c.env) || hasContradictoryDemoSignals(c.env);
  const messengerToken = (env.META_PAGE_ACCESS_TOKEN ?? '').trim();
  const messengerTokenUsable = !!messengerToken && !/\s/.test(messengerToken);
  const zapierSecret = (env.ZAPIER_BRIDGE_SECRET ?? '').trim();
  const zapierUrl = (env.ZAPIER_OUTBOUND_WEBHOOK_URL ?? '').trim();
  const zapierReady =
    zapierSecret.length >= 24 && !/\s/.test(zapierSecret) &&
    /^https:\/\/hooks\.zapier\.com\/hooks\/catch\//.test(zapierUrl) &&
    !demoBlocked;
  const zernioKey = (env.ZERNIO_API_KEY ?? '').trim();
  const zernioSecret = (env.ZERNIO_WEBHOOK_SECRET ?? '').trim();
  const zernioReady =
    zernioKey.length >= 16 && !/\s/.test(zernioKey) &&
    zernioSecret.length >= 24 && !/\s/.test(zernioSecret) &&
    !demoBlocked;
  const transportMod = await import('../integrations/messenger-transport').catch(() => null);
  const provider = transportMod ? await transportMod.loadMessengerProvider(c.env, tenant).catch(() => null) : null;
  const activeTransport = provider?.active ?? 'meta';
  const activeReady = activeTransport === 'zernio' ? zernioReady
    : activeTransport === 'zapier' ? zapierReady : messengerTokenUsable && !demoBlocked;
  const messengerReady = activeReady && !demoBlocked;
  // Google exige las 4 piezas del motor (id+secret+redirect+clave de
  // cifrado >= 32); id+secret solos no sincronizan nada. Misma regla que
  // usableCredential/missingGoogleConfig del adaptador y las rutas
  // Google: id/secret/redirect con espacios internos (secreto mal
  // copiado) no configuran nada, aunque el valor exista. La clave de
  // cifrado sí admite espacios internos: es frase de paso AES (>= 32).
  const googleUsable = (value: string | undefined) => {
    const trimmed = (value ?? '').trim();
    return !!trimmed && !/\s/.test(trimmed);
  };
  const googleMalformed = [env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, env.GOOGLE_REDIRECT_URI]
    .some((value) => !!(value ?? '').trim() && !googleUsable(value));
  const googleCredsPresent = !!(
    googleUsable(env.GOOGLE_CLIENT_ID) && googleUsable(env.GOOGLE_CLIENT_SECRET)
    && googleUsable(env.GOOGLE_REDIRECT_URI)
    && (env.TOKEN_ENCRYPTION_KEY ?? '').trim().length >= 32
  );
  const googleReady = googleCredsPresent && !demoBlocked;
  const turnstileReady = !!(
    (env.TURNSTILE_SECRET_KEY ?? '').trim() && (env.TURNSTILE_SITE_KEY ?? '').trim()
  );
  // DeepSeek: clave con puros espacios no configura nada (el cliente la
  // recorta igual). Con clave presente el estado es "sin verificar": esta
  // ruta no llama a la API ni gasta saldo, así que no afirma conexión ni
  // saldo. Sin clave se reporta el estado conocido de la cuenta (creada
  // a nombre de Pandito y con saldo, 2026-12-07) sin fingir conexión:
  // hasta cargarla por el flujo seguro la IA sigue en prueba/apagada.
  const deepseekKey = (env.DEEPSEEK_API_KEY ?? '').trim();
  const deepseekDemo = isDemo(c.env) || hasContradictoryDemoSignals(c.env);
  // Resend: configured SOLO si puede enviar de verdad (misma regla
  // fail-closed que sendEmail: clave utilizable + remitente válido de
  // dominio propio + sin demo/contradicción). Clave sola, remitente de
  // buzón público (el Gmail de contacto) o onboarding@resend.dev NO
  // configuran envío: reportarlo como configurado era mentir. Nunca se
  // expone la clave ni el remitente completo, solo si falta cada pieza.
  const resendKey = (env.RESEND_API_KEY ?? '').trim();
  const resendKeyUsable = !!resendKey && !/\s/.test(resendKey);
  const resendFrom = parseResendFromEmail(env.RESEND_FROM_EMAIL);
  const resendReady = isResendConfigured(c.env);
  const resendDetail = resendReady
    ? 'Clave y remitente de dominio propio presentes (dominio verificado en Resend por confirmar en vivo: esta ruta no envía correo de prueba). reply_to no se usa hoy.'
    : !resendKeyUsable
      ? 'Sin RESEND_API_KEY cargada ni dominio propio verificado. La cuenta de Resend ya está abierta a nombre de Pandito, pero los correos quedan en cola de prueba sin envío real. El correo de contacto no es remitente hasta verificar un dominio propio en Resend y tampoco se usa como reply_to: reply_to no se usa hoy.'
      : !resendFrom
        ? 'RESEND_API_KEY presente, pero falta un remitente válido de dominio propio verificado (RESEND_FROM_EMAIL): sin eso no hay envío real y los correos quedan en cola de prueba. Un buzón público (p. ej. el Gmail de contacto) ni onboarding@resend.dev sirven como remitente, y reply_to no se usa hoy.'
        : 'Clave y remitente presentes, pero el modo demo (o señales demo contradictorias) bloquea el envío real: los correos quedan registrados como prueba, sin envío.';
  return [
    {
      provider: 'messenger', name: 'Facebook Messenger', configured: !!messengerReady,
      status: messengerReady ? 'configured_not_verified'
        : messengerTokenUsable || zapierSecret || zapierUrl || zernioKey || zernioSecret ? 'not_configured' : 'disconnected',
      publicInfo: { pageName: FACEBOOK_PAGE.name, pageId: FACEBOOK_PAGE.pageId },
      detail: messengerReady
        ? `Transporte activo: ${activeTransport === 'zernio' ? 'Zernio' : activeTransport === 'zapier' ? 'Zapier' : 'Meta directo'}, configurado para la página ${FACEBOOK_PAGE.name}, sin verificar en vivo en esta ruta. Credenciales de otros transportes no cuentan como conexión.`
        : demoBlocked
          ? `Transporte activo: ${activeTransport}. El modo demo (o señales demo contradictorias) bloquea el envío real; las respuestas quedan en cola de prueba.`
          : `Transporte activo: ${activeTransport}, pero le faltan credenciales utilizables; Messenger no puede enviar de verdad y las respuestas quedan en cola de prueba. Credenciales de otro transporte no lo sustituyen.`,
    },
    {
      provider: 'deepseek', name: 'DeepSeek (IA)',
      configured: !!deepseekKey && !/\s/.test(deepseekKey) && !deepseekDemo,
      status: !deepseekKey || /\s/.test(deepseekKey) || deepseekDemo
        ? 'not_configured' : 'configured_not_verified',
      detail: !deepseekKey
        ? 'Sin DEEPSEEK_API_KEY cargada. La cuenta de DeepSeek ya está creada a nombre de Pandito y ya tiene saldo, pero sin la clave en la plataforma no está conectada y el saldo no se puede verificar desde aquí: falta cargarla por el flujo seguro (secreto del Worker, nunca en esta pantalla ni por chat) y hasta entonces la IA sigue con el adaptador de prueba/apagado.'
        : /\s/.test(deepseekKey)
          ? 'DEEPSEEK_API_KEY presente pero no utilizable (trae espacios: clave mal copiada). La IA sigue con el adaptador de prueba/apagado y no está conectada; hay que recargarla por el flujo seguro.'
          : deepseekDemo
          ? 'DEEPSEEK_API_KEY presente, pero el modo demo (o señales demo contradictorias) bloquea las llamadas reales: la IA responde con el adaptador de prueba/apagado y no se gasta saldo.'
          : 'Llave presente, conexión y saldo sin verificar en vivo (esta ruta no llama a la API ni gasta saldo). Solo recibe contexto administrativo, nunca expedientes ni datos clínicos sensibles.',
    },
    {
      provider: 'resend', name: 'Resend (correo)', configured: !!resendReady,
      status: resendReady ? 'configured_not_verified' : 'not_configured',
      detail: resendDetail,
    },
    {
      provider: 'turnstile', name: 'Cloudflare Turnstile', configured: !!turnstileReady,
      status: turnstileReady ? 'configured_not_verified' : 'not_configured',
      detail: turnstileReady
        ? 'Llaves presentes para proteger el formulario público de reservas, sin verificar en vivo (esta ruta no llama a Cloudflare).'
        : 'Faltan llaves utilizables de Turnstile (secret + site key). El formulario público sigue protegido con límites de velocidad.',
    },
    {
      provider: 'google_calendar', name: 'Google Calendar (espejo opcional)', configured: !!googleReady, optional: true,
      status: googleReady ? 'configured_not_verified' : 'not_configured',
      detail: googleReady
        ? 'Credenciales completas presentes, sincronización aún no verificada. Es solo un espejo opcional: la plataforma es la fuente de verdad de la agenda.'
        : googleCredsPresent
          ? 'Credenciales completas presentes, pero el modo demo (o señales demo contradictorias) bloquea la sincronización real. Es opcional: la plataforma es la fuente de verdad de la agenda.'
          : googleMalformed
            ? 'Desconectado y opcional. Hay credenciales de Google presentes pero no utilizables (traen espacios internos: secreto mal copiado); hay que recargarlas por el flujo seguro. La plataforma es la fuente de verdad; Google Calendar solo sería un espejo (sus eventos bloquearían horarios y las citas nuevas se copiarían ahí).'
            : 'Desconectado y opcional. Faltan credenciales completas de Google (client id/secret, redirect URI y clave de cifrado). La plataforma es la fuente de verdad; Google Calendar solo sería un espejo (sus eventos bloquearían horarios y las citas nuevas se copiarían ahí).',
    },
  ];
}
adminRouter.get('/integrations', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  return c.json(await integrations(c, tenant));
});
adminRouter.post('/integrations/:provider/test', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const provider = c.req.param('provider');
  const info = (await integrations(c, tenant)).find((i) => i.provider === provider);
  if (!info) return fail(c, 404, 'Integración no reconocida.');
  await audit(c, tenant, 'integration.test', 'integration', provider, { configured: info.configured });
  if (!info.configured) {
    // El motivo real es el de integrations() (sin credenciales, credenciales
    // incompletas o demo bloqueando): no se afirma "falta el token" si el
    // token existe pero demo frena el envío.
    return c.json({
      ok: false, provider, configured: false, status: info.status,
      detail: `${info.detail} No se hizo ninguna llamada externa ni envío real.`,
    });
  }
  return c.json({
    ok: true, provider, configured: true, status: info.status,
    detail: provider === 'google_calendar'
      ? 'Hay credenciales, pero la sincronización espejo aún no se verifica en vivo. La plataforma sigue siendo la fuente de verdad.'
      : `Credenciales de ${info.name} presentes. Prueba segura: no se envió ningún mensaje ni se gastó saldo.`,
  });
});

// ============================ AUTOMATIZACIONES / PLANTILLAS / REGISTROS ============================
// Defaults alineados con el motor admin (planAdminNotificationJobs lee
// settings.automations vía automationRule): confirmación y recordatorios
// 24 h/2 h encendidos por correo si nunca se guardó nada. waitlist_notify
// y no_show_followup NO tienen emisor hoy (la waitlist es manual y no hay
// plantilla de seguimiento en el motor): van apagados y descritos como
// manuales para no prometer un aviso que no sale. Alcance: panel admin,
// reserva pública y manage (worker/booking) y recepcionista DeepSeek
// (Messenger) leen settings.automations, filtran los jobs antes del
// batch (notificationJobFilter en booking) y despachan de inmediato;
// apagar aquí frena ese aviso en todas las vías. Cancelación y
// reagendado siguen transaccionales sin interruptor.
const DEFAULT_AUTOMATIONS = [
  { key: 'confirmation', name: 'Confirmación al reservar', channel: 'email', enabled: true, description: 'Envía la confirmación cuando se crea una cita (panel, página pública o Messenger).' },
  { key: 'reminder_24h', name: 'Recordatorio mañana de la cita (9:00 a. m.)', channel: 'email', enabled: true, description: 'Recuerda la cita a las 9:00 a. m. del mismo día, nunca la noche anterior.' },
  { key: 'reminder_2h', name: 'Recordatorio 2 h antes', channel: 'email', enabled: true, description: 'Recuerda la cita dos horas antes.' },
  { key: 'waitlist_notify', name: 'Aviso de lista de espera', channel: 'email', enabled: false, description: 'Manual por ahora: al liberarse un horario no se envía aviso automático; recepción contacta a la lista de espera.' },
  { key: 'no_show_followup', name: 'Seguimiento si no asistió', channel: 'email', enabled: false, description: 'Manual por ahora: tras una inasistencia no se envía seguimiento automático.' },
];
const AUTOMATION_ALIAS_TO_CANONICAL: Record<string, string> = {
  confirmation: 'confirmation', appointment_confirmation: 'confirmation',
  reminder24h: 'reminder_24h', reminder_24h: 'reminder_24h', 'reminder-24h': 'reminder_24h',
  reminder2h: 'reminder_2h', reminder_2h: 'reminder_2h', 'reminder-2h': 'reminder_2h',
  waitlist: 'waitlist_notify', waitlist_notify: 'waitlist_notify',
  noShowFollowup: 'no_show_followup', no_show_followup: 'no_show_followup',
};
const canonicalAutomationKey = (key: string) => AUTOMATION_ALIAS_TO_CANONICAL[key] ?? key;
function normalizeAutomations(saved: unknown) {
  const entries = new Map<string, Row>();
  const extras: Row[] = [];
  const addEntry = (rawKey: string, value: unknown) => {
    const key = canonicalAutomationKey(rawKey);
    const entry: Row = typeof value === 'boolean' ? { enabled: value }
      : value && typeof value === 'object' ? value as Row : {};
    if (DEFAULT_AUTOMATIONS.some((d) => d.key === key)) entries.set(key, entry);
    else if (rawKey) extras.push({ key: rawKey, ...entry });
  };
  if (Array.isArray(saved)) {
    for (const a of saved) if (a && typeof a === 'object') addEntry(str((a as Row).key), a);
  } else if (saved && typeof saved === 'object') {
    for (const [key, value] of Object.entries(saved as Row)) addEntry(key, value);
  }
  const canonical = DEFAULT_AUTOMATIONS.map((meta) => {
    const v = entries.get(meta.key);
    // Canal explícito sin ningún canal automatizado (channels:['whatsapp'],
    // channels:[] o channel:'whatsapp'): la regla no avisa por nada. Antes
    // caía a ['email'] y el GET la anunciaba como correo activo; al guardar
    // desde el panel ese correo quedaba persistido y revivía avisos que la
    // regla había dejado sin canal. Se reporta apagada y sin canales
    // (channel:'email' es solo el valor inicial del selector del panel:
    // encenderla es una elección explícita de administración).
    const explicitNoChannel = !!v && (
      (Array.isArray(v.channels)
        && !v.channels.map(str).some((ch) => ch === 'email' || ch === 'messenger'))
      || (!Array.isArray(v.channels) && v.channel !== undefined && v.channel !== null
        && !['email', 'messenger', 'both'].includes(str(v.channel)))
    );
    const channels = explicitNoChannel ? []
      : v && Array.isArray(v.channels)
        ? v.channels.map(str).filter((ch) => ch === 'email' || ch === 'messenger')
        : v && str(v.channel) === 'both' ? ['email', 'messenger']
        : v && (str(v.channel) === 'email' || str(v.channel) === 'messenger') ? [str(v.channel)]
        : [meta.channel];
    return {
      ...meta,
      // Sin entrada guardada rige el default del motor; con entrada, solo
      // enabled true/1 explícito enciende (igual que al guardar). Sin canal
      // automatizado no puede estar encendida, aunque enabled diga true.
      enabled: explicitNoChannel ? false
        : v === undefined ? meta.enabled
        : 'enabled' in v ? v.enabled === true || v.enabled === 1
        : meta.enabled,
      channel: channels.length > 1 ? 'both' : channels[0] || 'email',
      channels,
    };
  });
  return [...canonical, ...extras.map((e) => ({
    key: str(e.key), name: str(e.name) || 'Automatización',
    channel: ['email', 'messenger', 'both'].includes(str(e.channel)) ? str(e.channel) : 'email',
    enabled: e.enabled === true || e.enabled === 1, description: str(e.description),
    channels: Array.isArray(e.channels)
      ? e.channels.map(str).filter((ch) => ch === 'email' || ch === 'messenger')
      : ['email', 'messenger'].includes(str(e.channel)) ? [str(e.channel)]
      : str(e.channel) === 'both' ? ['email', 'messenger'] : [],
  }))];
}
adminRouter.get('/automations', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const automations = normalizeAutomations(await getSetting(c.env.DB, tenant, 'automations'));
  return c.json({ automations, items: automations });
});
adminRouter.put('/automations', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const b = await body(c);
  const list = (Array.isArray(b.automations) ? b.automations : Array.isArray(b.items) ? b.items : Array.isArray(b.value) ? b.value : null) as Row[] | null;
  if (!list || list.some((a) => !a || typeof a !== 'object' || Array.isArray(a))) {
    return fail(c, 400, 'Las automatizaciones deben ser una lista de objetos.', 'invalid_automations');
  }
  // Merge sobre lo guardado (claves alias se canonizan): un PUT parcial no
  // revive automatizaciones apagadas ni borra las que no vinieron.
  const stored: Record<string, unknown> = {};
  for (const a of normalizeAutomations(await getSetting(c.env.DB, tenant, 'automations'))) {
    stored[a.key] = { enabled: a.enabled, channels: a.channels };
  }
  // Sin coerción silenciosa: channel:'whatsapp' (u otro no automatizado)
  // antes se guardaba como correo encendido, y un enabled basura apagaba
  // la regla sin avisar. El panel solo manda email|messenger|both y
  // booleanos; el resto es 400 sin tocar lo guardado. channel omitido
  // conserva el default histórico (correo).
  for (const a of list) {
    if (!str(a.key)) {
      return fail(c, 400, 'Cada automatización necesita su clave.', 'invalid_automations');
    }
    if (a.channel !== undefined && a.channel !== null
      && !['email', 'messenger', 'both'].includes(str(a.channel))) {
      return fail(c, 400, 'Canal de automatización no válido: solo correo, Messenger o ambos (sin canal WhatsApp).', 'invalid_automation_channel');
    }
    if (a.enabled !== undefined && typeof a.enabled !== 'boolean' && a.enabled !== 0 && a.enabled !== 1) {
      return fail(c, 400, 'El interruptor de cada automatización debe ser true o false.', 'invalid_automations');
    }
  }
  const clean = list.map((a) => ({
    key: canonicalAutomationKey(str(a.key)),
    channel: ['email', 'messenger', 'both'].includes(str(a.channel)) ? str(a.channel) : 'email',
    enabled: a.enabled === true || a.enabled === 1,
  })).filter((a) => a.key);
  for (const a of clean) {
    stored[a.key] = {
      enabled: a.enabled,
      channels: a.channel === 'both' ? ['email', 'messenger'] : [a.channel],
    };
  }
  await putSetting(c.env.DB, tenant, 'automations', stored);
  await audit(c, tenant, 'automations.update', 'automations', undefined, { count: list.length });
  return c.json({ ok: true, automations: normalizeAutomations(stored) });
});

// Claves y variables EXACTAS del motor (worker/integrations/templates.ts):
// appointment_confirmation / appointment_reminder / appointment_cancelled /
// appointment_rescheduled / waitlist_available con {{patient_name}},
// {{service_name}}, {{doctor_name}}, {{date}}, {{time}}, {{clinic_name}},
// {{code}} y {{booking_url}}. Las claves viejas confirmation/reminder/
// cancellation con {{nombre}} no las buscaba ningún job.
const TEMPLATE_NAMES: Record<string, string> = {
  appointment_confirmation: 'Confirmación de cita',
  appointment_reminder: 'Recordatorio de cita',
  appointment_cancelled: 'Cita cancelada',
  appointment_rescheduled: 'Cita reagendada',
  waitlist_available: 'Espacio liberado (lista de espera)',
};
const DEFAULT_TEMPLATES = Object.entries(MOTOR_DEFAULT_TEMPLATES).map(([key, t]) => ({
  key, name: TEMPLATE_NAMES[key] ?? key, channel: 'email', subject: t.subject, body: t.body,
}));
adminRouter.get('/templates', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  if ((await columns(db, 'templates')).length || (await columns(db, 'notification_templates')).length) {
    const table = (await columns(db, 'templates')).length ? 'templates' : 'notification_templates';
    const rows = await all(db, `SELECT id, key, channel, name, subject, body, is_active, updated_at FROM ${table} WHERE tenant_id=? ORDER BY name`, tenant).catch(() => []);
    if (rows.length) {
      const items = camelRows(rows);
      // Completa las claves del motor que falten (p. ej. waitlist_available
      // sin sembrar) con el default real, para poder editarlas en el panel.
      const present = new Set(items.map((t) => `${str(t.key)}:${str(t.channel) || 'email'}`));
      for (const d of DEFAULT_TEMPLATES) {
        if (!present.has(`${d.key}:${d.channel}`)) items.push({ ...d });
      }
      return c.json({ templates: items, items });
    }
  }
  const saved = await getSetting(db, tenant, 'templates');
  const templates = Array.isArray(saved) && saved.length ? saved : DEFAULT_TEMPLATES;
  return c.json({ templates, items: templates });
});
adminRouter.put('/templates', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const b = await body(c);
  const list = (Array.isArray(b.templates) ? b.templates : Array.isArray(b.items) ? b.items : Array.isArray(b.value) ? b.value : null) as Row[] | null;
  if (!list || list.some((t) => !t || typeof t !== 'object' || Array.isArray(t))) {
    return fail(c, 400, 'Las plantillas deben ser una lista de objetos.', 'invalid_templates');
  }
  // Sin coerción destructiva: channel:'whatsapp' antes caía a 'email' y
  // el upsert pisaba la plantilla de correo con ese cuerpo; una clave
  // ausente inventaba un uuid que ningún job busca y un body vacío
  // dejaba avisos en blanco. El panel manda clave/canal/cuerpo reales.
  for (const t of list) {
    if (!str(t.key)) return fail(c, 400, 'Cada plantilla necesita su clave.', 'invalid_templates');
    if (t.channel !== undefined && t.channel !== null
      && !['email', 'messenger'].includes(str(t.channel))) {
      return fail(c, 400, 'Canal de plantilla no válido: solo correo o Messenger (sin canal WhatsApp).', 'invalid_template_channel');
    }
    if (!str(t.body)) return fail(c, 400, 'Cada plantilla necesita un cuerpo de mensaje.', 'invalid_templates');
    if (str(t.body).length > 10000) return fail(c, 400, 'Plantilla demasiado larga (máx. 10 000 caracteres).', 'invalid_templates');
  }
  const clean = list.map((t) => ({
    key: str(t.key), name: str(t.name) || 'Plantilla',
    channel: ['email', 'messenger'].includes(str(t.channel)) ? str(t.channel) : 'email',
    subject: str(t.subject) || null, body: str(t.body),
  }));
  if ((await columns(db, 'notification_templates')).length) {
    const stmts: D1PreparedStatement[] = [];
    for (const t of clean) {
      stmts.push(db.prepare(
        `INSERT INTO notification_templates (id, tenant_id, key, channel, name, subject, body, variables_json, is_active, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,'[]',1,?,?)
         ON CONFLICT(tenant_id, key, channel) DO UPDATE SET name=excluded.name, subject=excluded.subject, body=excluded.body, updated_at=excluded.updated_at`,
      ).bind(uid(), tenant, t.key, t.channel, t.name, t.subject, t.body, nowIso(), nowIso()));
    }
    await db.batch(stmts);
  } else {
    await putSetting(db, tenant, 'templates', clean);
  }
  await audit(c, tenant, 'templates.update', 'templates', undefined, { count: clean.length });
  return c.json({ ok: true, templates: clean });
});

adminRouter.get('/notification-logs', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  // appointment_id solo si la cita es del mismo tenant (patrón waitlist):
  // un job/log contaminado no expone el id de una cita ajena.
  const logCols: Record<string, string> = {
    notification_logs: 'lg.id, CASE WHEN a.id IS NOT NULL THEN lg.appointment_id END AS appointment_id, lg.template_key, lg.channel, lg.provider, lg.status, lg.error, lg.sent_at, lg.created_at',
    notification_jobs: 'lg.id, CASE WHEN a.id IS NOT NULL THEN lg.appointment_id END AS appointment_id, lg.template_key, lg.channel, lg.status, lg.attempts, lg.scheduled_at, lg.sent_at, lg.last_error, lg.created_at',
  };
  // Ambas tablas: notification_logs existe en el esquema aunque esté
  // vacía, y devolver solo esa escondía los jobs pending/failed del
  // panel (la cola real no se veía). Se mezclan con su origen y se
  // ordenan por creación; un job procesado aparece como job y como log
  // de intento, cada uno con su status honesto.
  const merged: Row[] = [];
  for (const table of ['notification_logs', 'notification_jobs']) {
    if ((await columns(db, table)).length) {
      const rows = await all(db, `SELECT ${logCols[table]} FROM ${table} lg
        LEFT JOIN appointments a ON a.id = lg.appointment_id AND a.tenant_id = lg.tenant_id
        WHERE lg.tenant_id=? ORDER BY lg.created_at DESC LIMIT 200`, tenant).catch(() => []);
      merged.push(...rows.map((r) => ({ ...r, source: table })));
    }
  }
  if (merged.length) {
    merged.sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)));
    const items = camelRows(merged.slice(0, 200));
    return c.json({ logs: items, items, notificationLogs: items });
  }
  return c.json({ logs: [], items: [], notificationLogs: [], detail: 'Todavía no hay registros de notificaciones.' });
});

// ============================ IA Y BASE DE CONOCIMIENTO ============================
const DEFAULT_AI = {
  // Fail-closed: sin ai-settings guardado la IA NO responde (el webhook
  // exige enabled===true); el GET no debe anunciar enabled:true por defecto.
  // Modelo por defecto del panel: deepseek-flash, el mismo default del
  // motor (DEFAULT_DEEPSEEK_MODEL en integrations/deepseek.ts). El legado
  // deepseek-chat está retirado (desactivado 2026-07-24) y el panel ya no
  // debe anunciarlo ni guardarlo. Ojo: este campo es el default que se
  // muestra/guarda en el panel; el modelo efectivo de la llamada lo manda
  // DEEPSEEK_MODEL del Worker (resolveDeepSeekModel). Que haya default no
  // afirma conexión: configured/mode del GET dicen si hay clave utilizable
  // y sin verificar en vivo; sin clave la IA sigue en prueba/apagado.
  enabled: false, provider: 'deepseek', model: 'deepseek-flash', tone: 'cálido y profesional',
  greeting: 'Hola, gracias por escribirnos. ¿En qué le puedo ayudar?',
  fallbackMessage: 'Con gusto le ayudo. Para temas médicos específicos, la doctora le atiende en consulta; ¿quiere que le agende una cita?',
  canBook: true, canReschedule: true, escalateOnMedical: true,
  rules: 'Solo información administrativa (horarios, servicios, precios, cómo agendar). Sin diagnósticos ni consejos médicos. Escalar a humano ante cualquier duda clínica.',
};
// Modelo que el panel anuncia/guarda: espejo de resolveDeepSeekModel del
// motor. Vacío, con forma inválida o un nombre retirado (deepseek-chat /
// deepseek-reasoner, p. ej. guardado por el panel viejo) cae al default
// vigente en vez de seguir anunciando un modelo que ya no existe. Un id
// con forma válida (deepseek-v4-pro) se respeta tal cual.
const RETIRED_PANEL_MODELS = new Set(['deepseek-chat', 'deepseek-reasoner']);
function panelAiModel(value: unknown): string {
  const model = str(value);
  return !model || RETIRED_PANEL_MODELS.has(model)
    || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(model)
    ? DEFAULT_AI.model : model;
}
adminRouter.get('/ai-settings', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const saved = await getSetting(c.env.DB, tenant, 'ai-settings');
  const merged = { ...DEFAULT_AI, ...(saved && typeof saved === 'object' ? saved as Row : {}) };
  // Lo guardado con el default viejo no resucita el modelo retirado.
  // Fail-closed también al anunciar: un enabled guardado corrupto
  // ("true", 1) no es true — el motor exige enabled === true y el
  // panel no debe anunciar encendida una IA que no va a responder.
  const settings = {
    ...merged,
    model: panelAiModel(merged.model),
    enabled: merged.enabled === true,
    canBook: merged.canBook === true,
    canReschedule: merged.canReschedule === true,
    escalateOnMedical: merged.escalateOnMedical !== false,
  };
  const env = c.env as unknown as Record<string, string | undefined>;
  const deepseekKey = (env.DEEPSEEK_API_KEY ?? '').trim();
  // Clave con espacios internos = mal copiada: el motor la rechaza
  // (deepSeekApiKey), así que el panel no la da por utilizable.
  const deepseekUsable = !!deepseekKey && !/\s/.test(deepseekKey)
    && !isDemo(c.env) && !hasContradictoryDemoSignals(c.env);
  return c.json({
    settings, aiSettings: settings, configured: !!deepseekUsable,
    mode: deepseekUsable ? 'deepseek (clave presente, sin verificar en vivo)'
      : !deepseekKey ? 'adaptador de prueba (cuenta DeepSeek con saldo, sin clave cargada)'
      : /\s/.test(deepseekKey) ? 'adaptador de prueba (clave presente pero no utilizable)'
      : 'adaptador de prueba (demo bloquea llamadas reales)',
  });
});
// mainOffer con whitelist (espejo de parseAiSettings en deepseek.ts, más
// durationConfirmed/hoursConfirmed/pendingConfirmation del seed y del
// panel): solo campos conocidos y acotados se guardan; cualquier otra
// clave del payload (secretos incluidos) se descarta. Devuelve null si no
// hay oferta identificable (name/priceLabel/priceCents).
function cleanMainOffer(raw: unknown): Row | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Row;
  const text = (v: unknown, max: number) => str(v).slice(0, max) || undefined;
  const list = (v: unknown, maxItems: number, maxLen: number) => {
    if (!Array.isArray(v)) return undefined;
    const items = v.map((x) => text(x, maxLen)).filter((x): x is string => Boolean(x)).slice(0, maxItems);
    return items.length ? items : undefined;
  };
  const posInt = (v: unknown, max: number) =>
    typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= max ? v : undefined;
  const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined);
  const schedRaw = o.schedule;
  const schedule = schedRaw && typeof schedRaw === 'object' && !Array.isArray(schedRaw)
    ? {
        days: text((schedRaw as Row).days, 120),
        startTimes: list((schedRaw as Row).startTimes, 24, 20),
        lastAppointmentEnds: text((schedRaw as Row).lastAppointmentEnds, 20),
        slotsPerDay: posInt((schedRaw as Row).slotsPerDay, 100),
      }
    : undefined;
  const offer: Row = {
    name: text(o.name, 160),
    priceLabel: text(o.priceLabel, 60),
    priceCents: posInt(o.priceCents, 10_000_000),
    pricePermanent: bool(o.pricePermanent),
    doctor: text(o.doctor, 160),
    includes: list(o.includes, 20, 160),
    address: text(o.address, 300),
    durationMinutes: posInt(o.durationMinutes, 24 * 60),
    durationConfirmed: bool(o.durationConfirmed),
    hoursConfirmed: bool(o.hoursConfirmed),
    pendingConfirmation: list(o.pendingConfirmation, 20, 160),
    schedule: schedule && Object.values(schedule).some((v) => v !== undefined) ? schedule : undefined,
  };
  for (const k of Object.keys(offer)) if (offer[k] === undefined) delete offer[k];
  if (offer.schedule) {
    const s = offer.schedule as Row;
    for (const k of Object.keys(s)) if (s[k] === undefined) delete s[k];
  }
  return offer.name || offer.priceLabel || offer.priceCents ? offer : null;
}
adminRouter.put('/ai-settings', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  // Cuerpo no-objeto (string/arreglo/número/null/JSON ilegible) o
  // settings no-objeto: 400 sin pisar. Antes body() lo volvía {} y el
  // PUT apagaba la IA y reseteaba tono/saludo/modelo guardados.
  let raw: unknown;
  try { raw = await c.req.json(); } catch { return fail(c, 400, 'Cuerpo JSON no válido.', 'invalid_json'); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return fail(c, 400, 'La configuración de IA debe ser un objeto.', 'invalid_ai_settings');
  }
  const b = raw as Row;
  if ('settings' in b && (!b.settings || typeof b.settings !== 'object' || Array.isArray(b.settings))) {
    return fail(c, 400, 'La configuración de IA debe ser un objeto.', 'invalid_ai_settings');
  }
  const input = (b.settings && typeof b.settings === 'object' ? b.settings : b) as Row;
  // Guardar desde el panel NO debe borrar la oferta principal ni las reglas
  // sembradas: si el payload no trae mainOffer/rules se preservan los
  // guardados (saneados con la misma whitelist); si vienen, se validan y
  // un valor inválido es 400 sin tocar lo guardado (fail-closed: tampoco
  // hay borrado de mainOffer/rules vía PUT). enabled solo es true con
  // enabled===true explícito; omitirlo o mandar "true"/1 apaga la IA.
  const savedRaw = await getSetting(c.env.DB, tenant, 'ai-settings');
  const saved = (savedRaw && typeof savedRaw === 'object' && !Array.isArray(savedRaw) ? savedRaw : {}) as Row;
  let rules: string;
  if ('rules' in input) {
    if (typeof input.rules !== 'string' || !input.rules.trim()) {
      return fail(c, 400, 'Las reglas de la IA no pueden quedar vacías.', 'ai_rules_invalid');
    }
    if (input.rules.length > 8000) {
      return fail(c, 400, 'Las reglas de la IA son demasiado largas (máx. 8 000 caracteres).', 'ai_rules_invalid');
    }
    rules = input.rules.trim();
  } else {
    rules = str(saved.rules) || DEFAULT_AI.rules;
  }
  let mainOffer: Row | null;
  if ('mainOffer' in input && input.mainOffer !== null && input.mainOffer !== undefined) {
    mainOffer = cleanMainOffer(input.mainOffer);
    if (!mainOffer) {
      return fail(c, 400, 'La oferta principal necesita al menos nombre, etiqueta de precio o precio en centavos.', 'ai_main_offer_invalid');
    }
  } else {
    mainOffer = cleanMainOffer(saved.mainOffer);
  }
  const clean = {
    enabled: input.enabled === true, provider: 'deepseek',
    model: panelAiModel(input.model), tone: str(input.tone) || DEFAULT_AI.tone,
    greeting: str(input.greeting), fallbackMessage: str(input.fallbackMessage ?? input.fallback_message),
    canBook: 'canBook' in input ? input.canBook === true : saved.canBook === true, canReschedule: 'canReschedule' in input ? input.canReschedule === true : saved.canReschedule === true,
    ...(str(input.assistantName) || str(saved.assistantName) ? { assistantName: str(input.assistantName) || str(saved.assistantName) } : {}),
    escalateOnMedical: input.escalateOnMedical !== false, rules,
    ...(mainOffer ? { mainOffer } : {}),
  };
  await putSetting(c.env.DB, tenant, 'ai-settings', clean);
  await audit(c, tenant, 'ai_settings.update', 'ai_settings');
  return c.json({ ok: true, settings: clean, aiSettings: clean });
});

adminRouter.get('/knowledge-base', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  if ((await columns(db, 'knowledge_base')).length) {
    const rows = await all(db, 'SELECT id, category, title, question, answer, content, is_active, sort_order, created_at, updated_at FROM knowledge_base WHERE tenant_id=? ORDER BY sort_order, created_at DESC LIMIT 200', tenant).catch(() => []);
    const items = camelRows(rows);
    return c.json({ items, knowledgeBase: items });
  }
  const saved = await getSetting(db, tenant, 'knowledge-base');
  const items = Array.isArray(saved) ? saved : [];
  return c.json({ items, knowledgeBase: items });
});
adminRouter.post('/knowledge-base', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const b = await body(c);
  const title = str(b.title); const content = str(b.content ?? b.body);
  if (!title || !content) return fail(c, 400, 'La entrada necesita título y contenido.');
  if (title.length > 200) return fail(c, 400, 'El título es demasiado largo (máx. 200 caracteres).');
  if (content.length > 20000) return fail(c, 400, 'El contenido es demasiado largo (máx. 20 000 caracteres).');
  const id = uid();
  if ((await columns(db, 'knowledge_base')).length) {
    await insertRow(db, 'knowledge_base', { id, tenant_id: tenant, category: str(b.category) || 'General', title, question: str(b.question) || title, answer: content, content, is_active: boolInt(b.active), created_at: nowIso(), updated_at: nowIso() });
  } else {
    const saved = await getSetting(db, tenant, 'knowledge-base');
    const items = Array.isArray(saved) ? saved : [];
    items.unshift({ id, title, content, active: b.active !== false, createdAt: nowIso() });
    await putSetting(db, tenant, 'knowledge-base', items);
  }
  await audit(c, tenant, 'knowledge.create', 'knowledge_base', id);
  return c.json({ ok: true, item: { id, title, content } }, 201);
});
adminRouter.delete('/knowledge-base/:id', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const db = c.env.DB;
  const id = c.req.param('id');
  if ((await columns(db, 'knowledge_base')).length) {
    const r = await db.prepare('DELETE FROM knowledge_base WHERE tenant_id=? AND id=?').bind(tenant, id).run();
    if (!(r.meta?.changes)) return fail(c, 404, 'Entrada no encontrada.');
  } else {
    const saved = await getSetting(db, tenant, 'knowledge-base');
    const before = Array.isArray(saved) ? saved : [];
    const items = before.filter((x: Row) => x.id !== id);
    // Mismo 404 que la rama con tabla: borrar un id inexistente no es éxito.
    if (items.length === before.length) return fail(c, 404, 'Entrada no encontrada.');
    await putSetting(db, tenant, 'knowledge-base', items);
  }
  await audit(c, tenant, 'knowledge.delete', 'knowledge_base', id);
  return c.json({ ok: true });
});

// ---------- Retención / ARCO (solo lectura) ----------
// GET /api/admin/retention/dry-run — conteos de registros vencidos
// según los plazos de legal.ts, acotados a este tenant, SIN purgar
// nada: dryRun va fijo en true y ningún parámetro de la petición
// puede activar la purga (eso solo lo hace RETENTION_PURGE_ENABLED
// en el cron, con autorización expresa; docs/RETENCION-ARCO.md).
// La única escritura es la fila de auditoría de la consulta (conteo
// total, sin PII). rate_limits es global y aquí reporta 0.
adminRouter.get('/retention/dry-run', adminOnly, async (c) => {
  const tenant = requireTenant(c); if (typeof tenant !== 'string') return tenant;
  const report = await runRetention(c.env, { tenantId: tenant, dryRun: true });
  await audit(c, tenant, 'retention.dry_run', 'retention', undefined, {
    total: report.total,
    batchLimit: report.batchLimit,
  });
  return c.json({
    ok: true,
    dryRun: true,
    purgeEnabled: report.purgeEnabled,
    report,
  });
});
