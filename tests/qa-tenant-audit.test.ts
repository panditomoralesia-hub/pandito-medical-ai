// QA tenant-audit — auditoría CONDUCTUAL de aislamiento multi-tenant y
// autorización (complementa tests/qa-tenant.test.ts, que es estático/AST:
// aquí se ejecuta el Worker real de worker/index.ts sobre SQLite con las
// migraciones del repo y dos consultorios ficticios con marcadores).
//
// Alcance probado:
// - Queries admin/públicas filtran por tenant: lecturas de A jamás traen
//   marcadores de B, los binds ejecutados nunca llevan el tenant ajeno y
//   toda sentencia ejecutada sobre tabla tenant-scoped menciona tenant_id.
// - Superadmin sin ?tenantId= es rechazado (400 tenant_required) en las
//   rutas admin; con ?tenantId= opera solo ese tenant, y si el tenant no
//   existe = 404 tenant_not_found (admin y Google, mismo middleware; no
//   lecturas vacías 200). Usuario normal con ?tenantId= ajeno o fantasma
//   = 403 tenant_forbidden (sin filtrar existencia); el tenant del body
//   se ignora. Filas cruzadas: patientId/appointmentId ajenos salen null
//   en citas, conversaciones y pagos, igual que en waitlist.
// - Roles por endpoint: matriz adminOnly / operativos / cualquier rol
//   autenticado, sin sesión = 401, y clasificación estática de TODAS las
//   rutas (una ruta nueva sin clasificar rompe este archivo a propósito).
// - Salidas sin manage_token_hash / PSID / password_hash / mfa_secret ni
//   valores de secretos de env: se plantan marcadores ficticios en DB y
//   env y se barre el cuerpo de cada respuesta.
// - CSV de pacientes solo admin (clinic_admin/superadmin con tenant).
// Sin datos reales, sin red (fetch espiado: debe quedar en cero salvo
// el siteverify de Turnstile mockeado en la waitlist pública, única
// salida permitida y asertada llamada a llamada), sin despliegue.
// Los "secretos" de abajo son marcadores ficticios de prueba.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashToken } from '../worker/booking/appointments';
import { hashSessionToken } from '../worker/auth/session';
import worker from '../worker/index';
import type { Env } from '../worker/lib/types';

type Row = Record<string, unknown>;
const HOST = 'https://clinica.example';
const ROOT = process.cwd();

/** Marcadores ficticios plantados en DB/env: jamás deben salir por HTTP. */
const SECRET_MARKERS = [
  'PSID-SECRETO-A-1234567890', 'PSID-SECRETO-B-0987654321',
  'HASH-PASSWORD-SECRETO', 'MFA-SECRETO', 'INTERNA-A-SECRETA', 'INTERNA-B-SECRETA',
  'SETTING-SECRETO-A', 'SETTING-SECRETO-B',
  'TOKENS-GOOGLE-SECRETO-A', 'TOKENS-GOOGLE-SECRETO-B',
  'EXTERNAL-ID-SECRETO-A', 'EXTERNAL-ID-SECRETO-B',
  'PROVIDER-ID-SECRETO-A', 'PROVIDER-ID-SECRETO-B',
  'sk-ficticia-secreta-audit', 'meta-token-ficticio-secreto-audit',
  'meta-app-secret-ficticio-audit', 'resend-key-ficticia-secreta-audit',
  'turnstile-secreto-ficticio-audit', 'google-secret-ficticio-audit',
  'session-secret-ficticio-audit', 'clave-cifrado-ficticia-audit-0123456789',
];
const FORBIDDEN_KEYS =
  /"(manage_token_hash|manageTokenHash|password_hash|passwordHash|mfa_secret|mfaSecret|messenger_psid|messengerPsid|external_id|externalId|encrypted_tokens|encryptedTokens|token_hash|tokenHash)"\s*:/;

function expectNoSecrets(body: string, where: string): void {
  for (const marker of SECRET_MARKERS) {
    expect(body.includes(marker), `${where}: salió el marcador secreto ${marker}`).toBe(false);
  }
  expect(FORBIDDEN_KEYS.test(body), `${where}: salió una clave prohibida (hash/PSID/secreto)`).toBe(false);
}

/* ------------------------------------------------------------------ */
/* D1 falso sobre SQLite real (mismo patrón que qa-finance) + registro */
/* de sentencias ejecutadas para auditar tenant_id y binds.            */
/* ------------------------------------------------------------------ */

function normalizeBind(v: unknown): string | number | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number' || typeof v === 'string') return v;
  return String(v);
}
interface Executed { sql: string; binds: (string | number | null)[] }
class SqliteStmt {
  binds: (string | number | null)[] = [];
  constructor(
    private db: DatabaseSync,
    private sql: string,
    private log: Executed[],
  ) {}
  bind(...args: unknown[]) { this.binds = args.map(normalizeBind); return this; }
  private get returnsRows(): boolean {
    return /^\s*(SELECT|PRAGMA|WITH)\b/i.test(this.sql) || /\bRETURNING\b/i.test(this.sql);
  }
  execSync(): { rows: Row[]; changes: number } {
    this.log.push({ sql: this.sql, binds: [...this.binds] });
    const stmt = this.db.prepare(this.sql);
    if (this.returnsRows) {
      return { rows: (stmt.all(...this.binds) as Row[]).map((r) => ({ ...r })), changes: 0 };
    }
    return { rows: [], changes: Number(stmt.run(...this.binds).changes) };
  }
  async first<T>(): Promise<T | null> { return (this.execSync().rows[0] as T) ?? null; }
  async all<T>(): Promise<{ results: T[]; success: true; meta: { changes: number } }> {
    const { rows, changes } = this.execSync();
    return { results: rows as T[], success: true, meta: { changes } };
  }
  async run(): Promise<{ success: true; meta: { changes: number; last_row_id: number } }> {
    return { success: true, meta: { changes: this.execSync().changes, last_row_id: 0 } };
  }
}
class SqliteD1 {
  readonly raw: DatabaseSync;
  readonly executed: Executed[] = [];
  constructor() {
    this.raw = new DatabaseSync(':memory:');
    this.raw.exec('PRAGMA foreign_keys = ON;');
    for (const file of ['migrations/0001_init.sql', 'migrations/0002_fixes.sql']) {
      this.raw.exec(readFileSync(join(ROOT, file), 'utf8'));
    }
  }
  prepare(sql: string) { return new SqliteStmt(this.raw, sql, this.executed); }
  async batch(stmts: SqliteStmt[]): Promise<unknown[]> {
    this.raw.exec('BEGIN');
    try {
      const out = stmts.map((s) => {
        const { rows, changes } = s.execSync();
        return { results: rows, success: true, meta: { changes } };
      });
      this.raw.exec('COMMIT');
      return out;
    } catch (err) { this.raw.exec('ROLLBACK'); throw err; }
  }
  async exec(sql: string) { this.raw.exec(sql); return { count: 0, duration: 0 }; }
  query(sql: string, ...binds: unknown[]): Row[] {
    return (this.raw.prepare(sql).all(...binds.map(normalizeBind)) as Row[]).map((r) => ({ ...r }));
  }
  one(sql: string, ...binds: unknown[]): Row | null { return this.query(sql, ...binds)[0] ?? null; }
  insert(sql: string, ...binds: unknown[]) { this.raw.prepare(sql).run(...binds.map(normalizeBind)); }
}

/* ------------------------------------------------------------------ */
/* Mundo: dos tenants ficticios con marcadores A/B en cada entidad,    */
/* filas cruzadas (FK de A apuntando a B) y secretos plantados.        */
/* ------------------------------------------------------------------ */

const MANAGE_TOKEN_A = 'manage-token-audit-a-0123456789';
const MANAGE_TOKEN_B = 'manage-token-audit-b-9876543210';

async function makeWorld(envOver: Record<string, string | undefined> = {}) {
  const db = new SqliteD1();
  const now = Date.now();
  const apptStart = new Date(now + 2 * 86400000).toISOString();
  const apptEnd = new Date(now + 2 * 86400000 + 40 * 60000).toISOString();
  const crossStart = new Date(now + 3 * 86400000).toISOString();
  const crossEnd = new Date(now + 3 * 86400000 + 40 * 60000).toISOString();
  const nowIso = new Date(now).toISOString();
  const availabilityDate = new Date(now + 14 * 86400000).toISOString().slice(0, 10);

  const users: [string, string | null, string][] = [
    ['user-admin-a', 'tenant-a', 'clinic_admin'],
    ['user-doctor-a', 'tenant-a', 'doctor'],
    ['user-receptionist-a', 'tenant-a', 'receptionist'],
    ['user-admin-b', 'tenant-b', 'clinic_admin'],
    ['user-doctor-b', 'tenant-b', 'doctor'],
    ['user-receptionist-b', 'tenant-b', 'receptionist'],
    ['user-superadmin', null, 'superadmin'],
  ];
  for (const t of ['a', 'b'] as const) {
    const T = t.toUpperCase();
    db.insert(
      `INSERT INTO tenants (id, slug, name, status, timezone)
       VALUES (?, ?, ?, 'active', 'America/Mexico_City')`,
      `tenant-${t}`, `consultorio-${t}`, `Consultorio ${T} (ficticio)`,
    );
  }
  for (const [id, tenantId, role] of users) {
    db.insert(
      `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, mfa_secret, mfa_enabled)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
      id, tenantId, `${id}@ejemplo.mx`, `HASH-PASSWORD-SECRETO-${id}`, id, role,
      `MFA-SECRETO-${id}`,
    );
  }
  for (const t of ['a', 'b'] as const) {
    const T = t.toUpperCase();
    db.insert(
      `INSERT INTO clinics (id, tenant_id, name, slug, address, city, phone, email, timezone, is_active)
       VALUES (?, ?, ?, 'principal', ?, ?, '5550000001', ?, 'America/Mexico_City', 1)`,
      `clinic-${t}`, `tenant-${t}`, `Clinica-${T}`, `DireccionClinica-${T}`, `Ciudad-${T}`,
      `clinica-${t}@ejemplo.mx`,
    );
    db.insert(
      `INSERT INTO clinics (id, tenant_id, name, slug, timezone, is_active)
       VALUES (?, ?, ?, 'inactiva', 'America/Mexico_City', 0)`,
      `clinic-${t}-inactiva`, `tenant-${t}`, `Clinica-${T}-Inactiva`,
    );
    db.insert(
      `INSERT INTO doctors (id, tenant_id, clinic_id, user_id, full_name, specialty, slot_minutes, is_active)
       VALUES (?, ?, ?, ?, ?, 'Ginecología', 40, 1)`,
      `doctor-${t}`, `tenant-${t}`, `clinic-${t}`, `user-doctor-${t}`, `Dra-${T}`,
    );
    db.insert(
      `INSERT INTO doctors (id, tenant_id, clinic_id, full_name, specialty, slot_minutes, is_active)
       VALUES (?, ?, ?, ?, 'Ginecología', 40, 1)`,
      `doctor-${t}2`, `tenant-${t}`, `clinic-${t}`, `Dra-${T}2`,
    );
    db.insert(
      `INSERT INTO doctors (id, tenant_id, clinic_id, full_name, specialty, slot_minutes, is_active)
       VALUES (?, ?, ?, ?, 'Ginecología', 40, 0)`,
      `doctor-${t}-inactiva`, `tenant-${t}`, `clinic-${t}`, `Dra-${T}-Inactiva`,
    );
    // Chequeo real: $1,200 = 120000 centavos, 40 min (precio permanente).
    db.insert(
      `INSERT INTO services (id, tenant_id, clinic_id, doctor_id, name, slug, price_cents,
                             duration_minutes, buffer_before_minutes, buffer_after_minutes, is_active)
       VALUES (?, ?, ?, ?, ?, 'chequeo', 120000, 40, 0, 0, 1)`,
      `service-${t}`, `tenant-${t}`, `clinic-${t}`, `doctor-${t}`, `Servicio-${T}`,
    );
    db.insert(
      `INSERT INTO services (id, tenant_id, clinic_id, doctor_id, name, slug, price_cents,
                             duration_minutes, buffer_before_minutes, buffer_after_minutes, is_active)
       VALUES (?, ?, ?, ?, ?, 'inactivo', 120000, 40, 0, 0, 0)`,
      `service-${t}-inactivo`, `tenant-${t}`, `clinic-${t}`, `doctor-${t}`, `Servicio-${T}-Inactivo`,
    );
    for (let day = 0; day < 7; day++) {
      db.insert(
        `INSERT INTO business_hours (id, tenant_id, clinic_id, doctor_id, day_of_week, open_time, close_time, is_active)
         VALUES (?, ?, ?, ?, ?, '16:40', '20:40', 1)`,
        `bh-${t}-${day}`, `tenant-${t}`, `clinic-${t}`, `doctor-${t}`, day,
      );
    }
    db.insert(
      `INSERT INTO patients (id, tenant_id, full_name, phone, email, preferred_channel, messenger_psid, notes)
       VALUES (?, ?, ?, '5550000002', ?, 'both', ?, ?)`,
      `patient-${t}`, `tenant-${t}`, t === 'a' ? 'Ana López' : 'Beatriz López', `paciente-${t}@ejemplo.mx`,
      t === 'a' ? 'PSID-SECRETO-A-1234567890' : 'PSID-SECRETO-B-0987654321', `NotaPaciente-${T}`,
    );
    db.insert(
      `INSERT INTO appointments (id, tenant_id, clinic_id, doctor_id, service_id, patient_id, code,
                                 starts_at, ends_at, status, notify_channel, consent_given, consent_at,
                                 manage_token_hash, source, price_cents, currency, notes, internal_notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', 'email', 1, ?, ?, 'web', 120000, 'MXN', ?, ?)`,
      `appt-${t}`, `tenant-${t}`, `clinic-${t}`, `doctor-${t}`, `service-${t}`, `patient-${t}`,
      `PM-AUDIT${T}`, apptStart, apptEnd, nowIso,
      await hashToken(t === 'a' ? MANAGE_TOKEN_A : MANAGE_TOKEN_B),
      `NotaCita-${T}`, `INTERNA-${T}-SECRETA`,
    );
    db.insert(
      `INSERT INTO waitlist (id, tenant_id, clinic_id, service_id, doctor_id, patient_id,
                             full_name, phone, email, notify_channel, consent_given, consent_at, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, '5550000003', ?, 'email', 1, ?, 'waiting', ?)`,
      `wait-${t}`, `tenant-${t}`, `clinic-${t}`, `service-${t}`, `doctor-${t}`, `patient-${t}`,
      t === 'a' ? 'Espera López' : 'Espera Martínez', `espera-${t}@ejemplo.mx`, nowIso, `NotaEspera-${T}`,
    );
    db.insert(
      `INSERT INTO conversations (id, tenant_id, patient_id, channel, external_id, status, unread_count, last_message_at)
       VALUES (?, ?, ?, 'messenger', ?, 'open', 2, ?)`,
      `conv-${t}`, `tenant-${t}`, `patient-${t}`,
      t === 'a' ? 'PSID-SECRETO-A-1234567890' : 'PSID-SECRETO-B-0987654321', nowIso,
    );
    db.insert(
      `INSERT INTO messages (id, tenant_id, conversation_id, channel, direction, sender_type, body, metadata_json, status)
       VALUES (?, ?, ?, 'messenger', 'inbound', 'patient', ?, ?, 'received')`,
      `msg-${t}`, `tenant-${t}`, `conv-${t}`, `Mensaje-${T}`,
      JSON.stringify({ delivery: 'sent', psid: t === 'a' ? 'PSID-SECRETO-A-1234567890' : 'PSID-SECRETO-B-0987654321' }),
    );
    db.insert(
      `INSERT INTO payments (id, tenant_id, appointment_id, patient_id, amount_cents, currency,
                             method, status, paid_at, notes, direction, category)
       VALUES (?, ?, ?, ?, ?, 'MXN', 'cash', 'paid', ?, ?, 'income', ?)`,
      `pay-${t}`, `tenant-${t}`, `appt-${t}`, `patient-${t}`,
      t === 'a' ? 120000 : 555500, nowIso, `Pago-${T}`, `categoria-${T}`,
    );
    const settings: [string, unknown, number][] = [
      ['site', { clinicName: `Sitio-${T}`, address: `Direccion-${T}`, city: `Ciudad-${T}`, email: `contacto-${t}@ejemplo.mx` }, 1],
      ['faq', [{ question: `Pregunta-${T}`, answer: `Respuesta-${T}` }], 1],
      ['privacy', { text: `Privacidad-${T}` }, 1],
      ['automations', { confirmation: { enabled: t === 'a', channels: ['email'] } }, 0],
      ['ai-settings', { enabled: false, tone: `Tono-${T}` }, 0],
      ['secreto-interno', { valor: `SETTING-SECRETO-${T}` }, 0],
    ];
    for (const [key, value, isPublic] of settings) {
      db.insert(
        'INSERT INTO settings (tenant_id, key, value, is_public) VALUES (?, ?, ?, ?)',
        `tenant-${t}`, key, JSON.stringify(value), isPublic,
      );
    }
    db.insert(
      `INSERT INTO notification_templates (id, tenant_id, key, channel, name, subject, body, is_active)
       VALUES (?, ?, 'appointment_confirmation', 'email', ?, ?, ?, 1)`,
      `tpl-${t}`, `tenant-${t}`, `Plantilla-${T}`, `Asunto-${T}`, `Cuerpo-${T} {{patient_name}}`,
    );
    db.insert(
      `INSERT INTO knowledge_base (id, tenant_id, category, title, question, answer, content, is_active)
       VALUES (?, ?, 'General', ?, ?, ?, ?, 1)`,
      `kb-${t}`, `tenant-${t}`, `Conocimiento-${T}`, `PreguntaKB-${T}`, `RespuestaKB-${T}`, `ContenidoKB-${T}`,
    );
    db.insert(
      `INSERT INTO notification_logs (id, tenant_id, appointment_id, template_key, channel, recipient,
                                      provider, provider_message_id, status, error, sent_at)
       VALUES (?, ?, ?, 'appointment_confirmation', 'messenger', ?, 'meta_messenger', ?, 'sent', ?, ?)`,
      `log-${t}`, `tenant-${t}`, `appt-${t}`,
      t === 'a' ? 'PSID-SECRETO-A-1234567890' : 'PSID-SECRETO-B-0987654321',
      `PROVIDER-ID-SECRETO-${T}`, `Error-${T}`, nowIso,
    );
    db.insert(
      `INSERT INTO blocked_slots (id, tenant_id, clinic_id, doctor_id, starts_at, ends_at, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      `blocked-${t}`, `tenant-${t}`, `clinic-${t}`, `doctor-${t}`, apptStart, apptEnd, `Bloqueo-${T}`,
    );
    db.insert(
      `INSERT INTO external_busy_slots (id, tenant_id, doctor_id, starts_at, ends_at, source, external_id)
       VALUES (?, ?, ?, ?, ?, 'google_calendar', ?)`,
      `ext-${t}`, `tenant-${t}`, `doctor-${t}`, apptStart, apptEnd, `EXTERNAL-ID-SECRETO-${T}`,
    );
    db.insert(
      // last_sync_at fresco: con conexión Google y busy nunca sincronizado
      // la disponibilidad bloquea fail-closed (frescura >30 min).
      `INSERT INTO google_calendar_connections (id, tenant_id, doctor_id, calendar_id, encrypted_tokens, status, last_sync_at)
       VALUES (?, ?, ?, 'primary', ?, 'connected', ?)`,
      `gconn-${t}`, `tenant-${t}`, `doctor-${t}`, `TOKENS-GOOGLE-SECRETO-${T}`, nowIso,
    );
  }
  // Paciente con nombre fórmula (inyección CSV) solo en A.
  db.insert(
    `INSERT INTO patients (id, tenant_id, full_name, phone, email, preferred_channel)
     VALUES ('patient-a-formula', 'tenant-a', '=PacienteFormula-A', '5550000004',
             'formula-a@ejemplo.mx', 'email')`,
  );
  // Filas CRUZADAS: tenant A con FKs que apuntan a filas de B (las FK de
  // SQLite solo exigen que el id exista). Ningún JOIN debe resolver datos
  // de B ni la salida debe nombrar a la paciente/clínica/doctora de B.
  db.insert(
    `INSERT INTO appointments (id, tenant_id, clinic_id, doctor_id, service_id, patient_id, code,
                               starts_at, ends_at, status, notify_channel, source, price_cents, currency)
     VALUES ('appt-a-cruzada', 'tenant-a', 'clinic-a', 'doctor-a', 'service-a', 'patient-b',
             'PM-CRUZADA', ?, ?, 'confirmed', 'email', 'admin', 120000, 'MXN')`,
    crossStart, crossEnd,
  );
  db.insert(
    `INSERT INTO waitlist (id, tenant_id, clinic_id, service_id, doctor_id, patient_id, appointment_id,
                           full_name, notify_channel, status, notes)
     VALUES ('wait-a-cruzada', 'tenant-a', 'clinic-b', 'service-b', 'doctor-b', 'patient-b',
             'appt-b', 'Espera Cruzada', 'email', 'waiting', 'NotaCruzada-A')`,
  );
  db.insert(
    `INSERT INTO conversations (id, tenant_id, patient_id, channel, external_id, status, unread_count)
     VALUES ('conv-a-cruzada', 'tenant-a', 'patient-b', 'messenger',
             'PSID-SECRETO-B-0987654321', 'open', 1)`,
  );
  db.insert(
    `INSERT INTO payments (id, tenant_id, appointment_id, patient_id, amount_cents, currency,
                           method, status, paid_at, notes, direction, category)
     VALUES ('pay-a-cruzado', 'tenant-a', 'appt-b', 'patient-b', 77700, 'MXN',
             'cash', 'paid', ?, 'Pago-Cruzado-A', 'income', 'categoria-A')`,
    nowIso,
  );
  // Ocupado externo cruzado: fila de A con doctora de B; en la agenda de
  // A su doctorId debe salir null, jamás 'doctor-b'.
  db.insert(
    `INSERT INTO external_busy_slots (id, tenant_id, doctor_id, starts_at, ends_at, source, external_id)
     VALUES ('ext-a-cruzado', 'tenant-a', 'doctor-b', ?, ?, 'google_calendar',
             'EXTERNAL-ID-SECRETO-A')`,
    apptStart, apptEnd,
  );

  const cookies = new Map<string, string>();
  for (const [id, tenantId] of users) {
    const token = `token-${id}-0123456789abcdef`;
    db.insert(
      `INSERT INTO sessions (id, user_id, tenant_id, token_hash, expires_at)
       VALUES (?, ?, ?, ?, ?)`,
      `session-${id}`, id, tenantId, await hashSessionToken(token),
      new Date(now + 3600000).toISOString(),
    );
    cookies.set(id, `__Host-pm_session=${token}`);
  }

  const env: Record<string, unknown> = {
    DB: db as unknown as D1Database,
    MEDIA: { get: async () => null, put: async () => undefined },
    ASSETS: { fetch: async () => new Response('spa', { status: 200 }) },
    APP_ENV: 'test', DEMO_MODE: 'false', TIMEZONE: 'America/Mexico_City',
    // Secretos FICTICIOS plantados: las salidas solo pueden decir
    // configured/status, jamás estos valores.
    DEEPSEEK_API_KEY: 'sk-ficticia-secreta-audit',
    META_PAGE_ACCESS_TOKEN: 'meta-token-ficticio-secreto-audit',
    META_APP_SECRET: 'meta-app-secret-ficticio-audit',
    META_VERIFY_TOKEN: 'meta-verify-ficticio-audit',
    RESEND_API_KEY: 'resend-key-ficticia-secreta-audit',
    TURNSTILE_SECRET_KEY: 'turnstile-secreto-ficticio-audit',
    TURNSTILE_SITE_KEY: 'turnstile-site-publica-audit',
    GOOGLE_CLIENT_ID: 'google-client-id-ficticio-audit',
    GOOGLE_CLIENT_SECRET: 'google-secret-ficticio-audit',
    TOKEN_ENCRYPTION_KEY: 'clave-cifrado-ficticia-audit-0123456789',
    SESSION_SECRET: 'session-secret-ficticio-audit',
  };
  for (const [k, v] of Object.entries(envOver)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

  async function req(
    path: string,
    opts: { user?: string; method?: string; body?: unknown; origin?: string | null } = {},
  ): Promise<Response> {
    const method = opts.method ?? 'GET';
    const headers: Record<string, string> = {};
    if (opts.user) headers.cookie = cookies.get(opts.user)!;
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (method !== 'GET' && opts.origin !== null) headers.origin = opts.origin ?? HOST;
    return worker.fetch(
      new Request(`${HOST}${path}`, {
        method, headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      }),
      env as unknown as Env,
      ctx,
    );
  }
  return { db, req, availabilityDate, apptStart, apptEnd };
}
const textOf = async (res: Response) => res.text();
const jsonOf = async (res: Response) => JSON.parse(await res.text()) as Row;

afterEach(() => { vi.unstubAllGlobals(); });
function spyFetch() {
  const fetchSpy = vi.fn(async () => { throw new Error('red prohibida en esta auditoría'); });
  vi.stubGlobal('fetch', fetchSpy);
  return fetchSpy;
}

/**
 * Este mundo es fuera de demo (APP_ENV='test', DEMO_MODE='false') con
 * ambas llaves Turnstile plantadas: la escritura pública exige token
 * y lo verifica. Mock único permitido: siteverify de Cloudflare con
 * éxito; cada llamada queda registrada para asertar URL/token/secret
 * y que no hubo ninguna otra salida.
 */
const TURNSTILE_TOKEN_AUDIT = 'token-turnstile-audit';
function mockTurnstileSiteverify() {
  const calls: { url: string; token: unknown; secret: unknown }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: unknown, init?: { body?: unknown }) => {
    const form = init?.body as FormData;
    calls.push({
      url: String(url),
      token: form?.get?.('response'),
      secret: form?.get?.('secret'),
    });
    return { json: async () => ({ success: true }) };
  }));
  return calls;
}
function expectSiteverifyCalls(
  calls: { url: string; token: unknown; secret: unknown }[], count: number,
): void {
  expect(calls).toHaveLength(count);
  for (const call of calls) {
    expect(call.url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(call.token).toBe(TURNSTILE_TOKEN_AUDIT);
    expect(call.secret).toBe('turnstile-secreto-ficticio-audit');
  }
}

/* ------------------------------------------------------------------ */
/* Clasificación estática de rutas: toda ruta admin/google/pública/    */
/* auth queda en una clase de autorización conocida.                   */
/* ------------------------------------------------------------------ */

function routeRegs(file: string, router: string): { method: string; path: string; mw: string }[] {
  const src = readFileSync(join(ROOT, file), 'utf8');
  const re = new RegExp(`${router}\\.(get|post|put|patch|delete)\\('([^']+)',\\s*([^\\n]*)`, 'g');
  const out: { method: string; path: string; mw: string }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) out.push({ method: m[1].toUpperCase(), path: m[2], mw: m[3] });
  return out;
}
function classifyAdmin(mw: string): string {
  if (/^adminOnly,/.test(mw)) return 'adminOnly';
  if (/^waitlistRoles,/.test(mw)) return 'waitlistRoles';
  const rr = mw.match(/^requireRole\(([^)]*)\)/);
  if (rr) return `requireRole(${rr[1].replace(/\s+/g, '')})`;
  return 'anyAuth';
}

describe('QA tenant-audit: clasificación de autorización de cada ruta', () => {
  it('las 52 rutas admin del contrato están clasificadas por rol (ni una de más ni de menos)', () => {
    const expected: Record<string, string> = {
      'GET /dashboard': 'anyAuth', 'GET /meta': 'anyAuth',
      'GET /appointments': 'anyAuth', 'POST /appointments': 'anyAuth',
      'PATCH /appointments/:id': 'anyAuth', 'POST /appointments/:id/cancel': 'anyAuth',
      'GET /waitlist': 'waitlistRoles', 'PATCH /waitlist/:id': 'waitlistRoles',
      'GET /patients/export.csv': 'adminOnly', 'GET /patients': 'anyAuth',
      'GET /patients/:id': 'anyAuth', 'PATCH /patients/:id': 'anyAuth',
      'GET /services': 'anyAuth', 'POST /services': 'adminOnly',
      'PATCH /services/:id': 'adminOnly', 'DELETE /services/:id': 'adminOnly',
      'GET /business-hours': 'anyAuth', 'PUT /business-hours': 'adminOnly',
      'GET /blocked-slots': 'anyAuth',
      'POST /blocked-slots': "requireRole('clinic_admin','doctor')",
      'DELETE /blocked-slots/:id': "requireRole('clinic_admin','doctor')",
      'GET /payments': 'adminOnly',
    'GET /retention/dry-run': 'adminOnly',
      'POST /payments': "requireRole('clinic_admin','receptionist')",
      'GET /finance/summary': 'adminOnly',
      'GET /settings/:key': 'adminOnly', 'PUT /settings/:key': 'adminOnly',
      'GET /crm': 'anyAuth', 'PATCH /crm/:conversationId': 'anyAuth',
      'GET /metrics': 'anyAuth', 'GET /ai-observability': 'adminOnly',
      'GET /backups/status': "requireRole('superadmin')", 'POST /backups/run': "requireRole('superadmin')",
      'GET /conversations': 'anyAuth', 'GET /conversations/human-queue': 'anyAuth',
      'GET /conversations/:id/messages': 'anyAuth',
      'POST /conversations/:id/mark-read': 'anyAuth',
      'POST /conversations/:id/pause-ai': 'anyAuth',
      'POST /conversations/:id/resume-ai': 'anyAuth',
      'POST /conversations/:id/reply': 'anyAuth',
      'GET /integrations': 'adminOnly', 'POST /integrations/:provider/test': 'adminOnly',
      'GET /automations': 'adminOnly', 'PUT /automations': 'adminOnly',
      'GET /templates': 'adminOnly', 'PUT /templates': 'adminOnly',
      'GET /notification-logs': 'adminOnly',
      'GET /ai-settings': 'adminOnly', 'PUT /ai-settings': 'adminOnly',
      'GET /knowledge-base': 'adminOnly', 'POST /knowledge-base': 'adminOnly',
      'DELETE /knowledge-base/:id': 'adminOnly',
      // Alta de consultorios: solo superadmin (gate en middleware y
      // re-verificado en el handler; clinic_admin no crea tenants).
      'POST /tenants': "requireRole('superadmin')",
    };
    const actual: Record<string, string> = {};
    for (const r of routeRegs('worker/routes/admin.ts', 'adminRouter')) {
      actual[`${r.method} ${r.path}`] = classifyAdmin(r.mw);
    }
    expect(actual,
      'Ruta admin nueva/cambiada sin clasificar: decide su rol, agrégala aquí y al contrato en el mismo cambio',
    ).toEqual(expected);
    // Todo /api/admin pasa por requireAuth + tenantScope antes que cualquier ruta.
    const adminSrc = readFileSync(join(ROOT, 'worker/routes/admin.ts'), 'utf8');
    expect(adminSrc.indexOf("adminRouter.use('*', requireAuth, tenantScope)"))
      .toBeLessThan(adminSrc.indexOf("adminRouter.get('/dashboard'"));
  });

  it('google (7), pública (7) y auth (18) coinciden con el contrato', () => {
    const google = routeRegs('worker/routes/google.ts', 'googleRouter')
      .map((r) => `${r.method} ${r.path} ${/requireAuth, tenantScope/.test(r.mw) ? 'auth+tenant' : 'propio'}`);
    expect(google.sort()).toEqual([
      'GET /callback propio', // check de sesión propio + state HMAC (contrato)
      'GET /calendars auth+tenant', 'POST /calendars auth+tenant',
      'GET /status auth+tenant', 'POST /connect auth+tenant',
      'POST /disconnect auth+tenant', 'POST /sync auth+tenant',
    ].sort());
    const pub = routeRegs('worker/routes/public.ts', 'publicRouter')
      .map((r) => `${r.method} ${r.path}`).sort();
    expect(pub).toEqual([
      'GET /availability', 'GET /manage/:token', 'GET /site',
      'POST /appointments', 'POST /manage/:token/cancel',
      'POST /manage/:token/reschedule', 'POST /waitlist',
    ].sort());
    // Auth (18): login/logout públicos con rate limit, setup único
    // inerte sin secreto, invitaciones con token propio, cuenta
    // propia/picker tras requireAuth (change-password, sessions,
    // revoke-others, DELETE sessions/:id y tenants —este último
    // además solo superadmin en el handler—) y MFA TOTP: el paso 2
    // POST /login/mfa es propio (challenge firmado, aún sin sesión;
    // rate limit + código de un solo uso en el handler) y estado/
    // setup/confirm/disable exigen requireAuth.
    const auth = routeRegs('worker/routes/auth.ts', 'authRouter')
      .map((r) => `${r.method} ${r.path} ${/^requireAuth,/.test(r.mw) ? 'requireAuth' : 'propio'}`)
      .sort();
    expect(auth).toEqual([
      'DELETE /sessions/:id requireAuth',
      'GET /invite propio',
      'GET /me requireAuth',
      'GET /mfa requireAuth',
      'GET /sessions requireAuth',
      'GET /setup-admin propio',
      'GET /tenants requireAuth',
      'POST /change-password requireAuth',
      'POST /invitations propio',
      'POST /invite/accept propio',
      'POST /login propio',
      'POST /login/mfa propio',
      'POST /logout propio',
      'POST /mfa/confirm requireAuth',
      'POST /mfa/disable requireAuth',
      'POST /mfa/setup requireAuth',
      'POST /sessions/revoke-others requireAuth',
      'POST /setup-admin propio',
    ].sort());
  });
});

/* ------------------------------------------------------------------ */
/* Matriz conductual de roles + superadmin sin ?tenantId=              */
/* ------------------------------------------------------------------ */

const ADMIN_ONLY_GETS = [
  '/api/admin/patients/export.csv', '/api/admin/payments', '/api/admin/finance/summary',
  '/api/admin/settings/site', '/api/admin/integrations', '/api/admin/automations',
  '/api/admin/templates', '/api/admin/notification-logs', '/api/admin/ai-settings',
  '/api/admin/knowledge-base',
];
const ANY_AUTH_GETS = [
  '/api/admin/dashboard', '/api/admin/meta', '/api/admin/appointments',
  '/api/admin/waitlist', '/api/admin/patients', '/api/admin/patients/patient-a',
  '/api/admin/services', '/api/admin/business-hours', '/api/admin/blocked-slots',
  '/api/admin/conversations', '/api/admin/conversations/conv-a/messages',
];

describe('QA tenant-audit: roles por endpoint (conductual)', () => {
  it('adminOnly: doctor/recepción 403, admin 200, sin sesión 401, superadmin sin tenant 400', async () => {
    const fetchSpy = spyFetch();
    const w = await makeWorld();
    const failures: string[] = [];
    for (const path of ADMIN_ONLY_GETS) {
      const cases: [string | undefined, number][] = [
        [undefined, 401], ['user-doctor-a', 403], ['user-receptionist-a', 403],
        ['user-admin-a', 200], ['user-superadmin', 400],
      ];
      for (const [user, status] of cases) {
        const res = await w.req(path, { user });
        const body = await textOf(res);
        if (res.status !== status) failures.push(`${path} como ${user ?? 'sin-sesión'}: ${res.status} != ${status}`);
        if (user === 'user-superadmin' && !body.includes('tenant_required')) {
          failures.push(`${path} superadmin sin ?tenantId= no dice tenant_required: ${body.slice(0, 120)}`);
        }
        expectNoSecrets(body, `${path} (${user ?? 'sin-sesión'})`);
      }
      // Superadmin CON ?tenantId= sí opera (y solo ese tenant: ver lecturas).
      const ok = await w.req(`${path}?tenantId=tenant-a`, { user: 'user-superadmin' });
      if (ok.status !== 200) failures.push(`${path} superadmin con tenant-a: ${ok.status} != 200`);
      await textOf(ok);
    }
    expect(failures).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('anyAuth/waitlist: los tres roles del tenant leen; superadmin sin tenant 400; sin sesión 401', async () => {
    const w = await makeWorld();
    const failures: string[] = [];
    for (const path of ANY_AUTH_GETS) {
      for (const user of ['user-admin-a', 'user-doctor-a', 'user-receptionist-a']) {
        const res = await w.req(path, { user });
        if (res.status !== 200) failures.push(`${path} como ${user}: ${res.status} != 200`);
        expectNoSecrets(await textOf(res), `${path} (${user})`);
      }
      const anon = await w.req(path);
      if (anon.status !== 401) failures.push(`${path} sin sesión: ${anon.status} != 401`);
      await textOf(anon);
      const sup = await w.req(path, { user: 'user-superadmin' });
      const supBody = await textOf(sup);
      if (sup.status !== 400 || !supBody.includes('tenant_required')) {
        failures.push(`${path} superadmin sin ?tenantId=: ${sup.status} ${supBody.slice(0, 100)}`);
      }
    }
    expect(failures).toEqual([]);
    // Dashboard: ingresos solo admin/superadmin; doctor/recepción ni la clave.
    for (const user of ['user-doctor-a', 'user-receptionist-a']) {
      const dash = await jsonOf(await w.req('/api/admin/dashboard', { user }));
      expect(dash.metrics, user).not.toHaveProperty('revenueThisMonthCents');
      expect(dash.metrics, user).not.toHaveProperty('revenueTodayCents');
    }
    const adminDash = await jsonOf(await w.req('/api/admin/dashboard', { user: 'user-admin-a' }));
    // 120000 (pay-a) + 77700 (pay-a-cruzado, tenant A) del mes; B no suma.
    expect((adminDash.metrics as Row).revenueThisMonthCents).toBe(197700);
    expect((adminDash.metrics as Row).totalPatients).toBe(2);
  });

  it('mutaciones adminOnly/operativas: rol sin permiso 403 sin tocar estado', async () => {
    const w = await makeWorld();
    const attempts: [string, string, unknown, string[]][] = [
      ['POST', '/api/admin/services', { name: 'Servicio-Hack' }, ['user-doctor-a', 'user-receptionist-a']],
      ['PATCH', '/api/admin/services/service-a', { name: 'Servicio-Hack' }, ['user-doctor-a', 'user-receptionist-a']],
      ['DELETE', '/api/admin/services/service-a', undefined, ['user-doctor-a', 'user-receptionist-a']],
      ['PUT', '/api/admin/business-hours', { clinicId: 'clinic-a', businessHours: [] }, ['user-doctor-a', 'user-receptionist-a']],
      ['POST', '/api/admin/blocked-slots', { startAt: w.apptStart, endAt: w.apptEnd }, ['user-receptionist-a']],
      ['DELETE', '/api/admin/blocked-slots/blocked-a', undefined, ['user-receptionist-a']],
      ['POST', '/api/admin/payments', { amountCents: 120000, patientId: 'patient-a' }, ['user-doctor-a']],
      ['PUT', '/api/admin/settings/site', { value: { clinicName: 'Sitio-Hack' } }, ['user-doctor-a', 'user-receptionist-a']],
      ['POST', '/api/admin/integrations/messenger/test', {}, ['user-doctor-a', 'user-receptionist-a']],
      ['PUT', '/api/admin/automations', { automations: [] }, ['user-doctor-a', 'user-receptionist-a']],
      ['PUT', '/api/admin/templates', { templates: [] }, ['user-doctor-a', 'user-receptionist-a']],
      ['PUT', '/api/admin/ai-settings', { enabled: true }, ['user-doctor-a', 'user-receptionist-a']],
      ['POST', '/api/admin/knowledge-base', { title: 'Hack', content: 'Hack' }, ['user-doctor-a', 'user-receptionist-a']],
      ['DELETE', '/api/admin/knowledge-base/kb-a', undefined, ['user-doctor-a', 'user-receptionist-a']],
    ];
    const failures: string[] = [];
    for (const [method, path, body, users] of attempts) {
      for (const user of users) {
        const res = await w.req(path, { user, method, body });
        if (res.status !== 403) failures.push(`${method} ${path} como ${user}: ${res.status} != 403`);
        await textOf(res);
      }
      const anon = await w.req(path, { method, body });
      if (anon.status !== 401) failures.push(`${method} ${path} sin sesión: ${anon.status} != 401`);
      await textOf(anon);
    }
    expect(failures).toEqual([]);
    // Nada se movió: servicio, horarios, bloqueo, sitio y conocimiento intactos.
    expect(w.db.one("SELECT name FROM services WHERE id='service-a'")!.name).toBe('Servicio-A');
    expect(Number(w.db.one("SELECT COUNT(*) n FROM business_hours WHERE tenant_id='tenant-a'")!.n)).toBe(7);
    expect(w.db.one("SELECT id FROM blocked_slots WHERE id='blocked-a'")).not.toBeNull();
    expect(w.db.one("SELECT id FROM knowledge_base WHERE id='kb-a'")).not.toBeNull();
    expect(Number(w.db.one("SELECT COUNT(*) n FROM payments WHERE tenant_id='tenant-a'")!.n)).toBe(2);
    const site = JSON.parse(String(w.db.one(
      "SELECT value FROM settings WHERE tenant_id='tenant-a' AND key='site'")!.value)) as Row;
    expect(site.clinicName).toBe('Sitio-A');
  });

  it('superadmin sin ?tenantId= tampoco muta (400) y con tenant ajeno en query el normal es 403', async () => {
    const w = await makeWorld();
    const supAttempts: [string, string, unknown][] = [
      ['POST', '/api/admin/services', { name: 'Servicio-Super' }],
      ['PUT', '/api/admin/settings/site', { value: { clinicName: 'Sitio-Super' } }],
      ['DELETE', '/api/admin/knowledge-base/kb-a', undefined],
      ['DELETE', '/api/admin/blocked-slots/blocked-a', undefined],
      ['POST', '/api/admin/payments', { amountCents: 120000 }],
      ['PATCH', '/api/admin/waitlist/wait-a', { status: 'contacted' }],
    ];
    for (const [method, path, body] of supAttempts) {
      const res = await w.req(path, { user: 'user-superadmin', method, body });
      const text = await textOf(res);
      expect(res.status, `${method} ${path} superadmin sin tenant`).toBe(400);
      expect(text).toContain('tenant_required');
    }
    expect(w.db.one("SELECT id FROM knowledge_base WHERE id='kb-a'")).not.toBeNull();
    expect(w.db.one("SELECT status FROM waitlist WHERE id='wait-a'")!.status).toBe('waiting');

    // Usuario normal: ?tenantId= propio pasa, ajeno 403 tenant_forbidden,
    // malformado 403 (nunca viaja a los handlers).
    expect((await w.req('/api/admin/patients?tenantId=tenant-a', { user: 'user-admin-a' })).status).toBe(200);
    for (const path of ['/api/admin/patients?tenantId=tenant-b', '/api/admin/patients/export.csv?tenantId=tenant-b',
      '/api/admin/dashboard?tenantId=tenant-b', '/api/admin/patients?tenantId=../tenant-b']) {
      const res = await w.req(path, { user: 'user-admin-a' });
      expect(res.status, path).toBe(403);
      expect(await textOf(res)).toContain('tenant_forbidden');
    }
    const mut = await w.req('/api/admin/services?tenantId=tenant-b', {
      user: 'user-admin-a', method: 'POST', body: { name: 'Servicio-Hack-B' },
    });
    expect(mut.status).toBe(403);
    expect(w.db.one("SELECT id FROM services WHERE name='Servicio-Hack-B'")).toBeNull();
    // Superadmin con tenant inexistente: 404 tenant_not_found en lecturas
    // admin y Google (mismo tenantScope), sin filtrar ningún tenant real;
    // nunca el vacío 200 de un consultorio que no existe.
    for (const path of [
      '/api/admin/patients?tenantId=tenant-fantasma',
      '/api/admin/appointments?tenantId=tenant-fantasma',
      '/api/admin/conversations?tenantId=tenant-fantasma',
      '/api/admin/payments?tenantId=tenant-fantasma',
      '/api/admin/dashboard?tenantId=tenant-fantasma',
      '/api/admin/google/status?tenantId=tenant-fantasma',
    ]) {
      const ghost = await w.req(path, { user: 'user-superadmin' });
      const ghostBody = await textOf(ghost);
      expect(ghost.status, `${path} superadmin fantasma`).toBe(404);
      expect(ghostBody, path).toContain('tenant_not_found');
      expect(ghostBody, path).not.toContain('Ana López');
      expect(ghostBody, path).not.toContain('Beatriz López');
      expectNoSecrets(ghostBody, `${path} (fantasma)`);
    }
    // Tampoco muta: crear en un tenant fantasma no deja fila huérfana.
    const ghostMut = await w.req('/api/admin/services?tenantId=tenant-fantasma', {
      user: 'user-superadmin', method: 'POST', body: { name: 'Servicio-Fantasma' },
    });
    expect(ghostMut.status).toBe(404);
    expect(await textOf(ghostMut)).toContain('tenant_not_found');
    expect(w.db.one("SELECT id FROM services WHERE name='Servicio-Fantasma'")).toBeNull();
    // Contraste: superadmin con tenant real sí opera; usuario normal con
    // tenant fantasma sigue en 403 (no se le revela si existe o no).
    expect((await w.req('/api/admin/patients?tenantId=tenant-a', { user: 'user-superadmin' })).status).toBe(200);
    const normalGhost = await w.req('/api/admin/patients?tenantId=tenant-fantasma', { user: 'user-admin-a' });
    expect(normalGhost.status).toBe(403);
    expect(await textOf(normalGhost)).toContain('tenant_forbidden');
  });
});

/* ------------------------------------------------------------------ */
/* Lecturas cruzadas: A no ve B, B no ve A, superadmin ve solo el      */
/* tenant pedido; filas cruzadas no resuelven datos del otro tenant.   */
/* ------------------------------------------------------------------ */

const READ_CASES: [string, string, string][] = [
  // [ruta, marcador propio A, marcador ajeno B que no debe aparecer]
  ['/api/admin/dashboard', 'Consultorio A', 'Consultorio B'],
  ['/api/admin/meta', 'Clinica-A', 'Clinica-B'],
  ['/api/admin/appointments', 'PM-AUDITA', 'PM-AUDITB'],
  ['/api/admin/waitlist?status=all', 'Espera López', 'Espera Martínez'],
  ['/api/admin/patients', 'Ana López', 'Beatriz López'],
  ['/api/admin/patients/patient-a', 'Ana López', 'Beatriz López'],
  ['/api/admin/services', 'Servicio-A', 'Servicio-B'],
  ['/api/admin/business-hours', 'Clinica-A', 'Clinica-B'],
  ['/api/admin/blocked-slots', 'Bloqueo-A', 'Bloqueo-B'],
  ['/api/admin/payments', 'Pago-A', 'Pago-B'],
  ['/api/admin/settings/site', 'Sitio-A', 'Sitio-B'],
  ['/api/admin/conversations', 'Mensaje-A', 'Mensaje-B'],
  ['/api/admin/conversations/conv-a/messages', 'Mensaje-A', 'Mensaje-B'],
  ['/api/admin/templates', 'Plantilla-A', 'Plantilla-B'],
  ['/api/admin/notification-logs', 'Error-A', 'Error-B'],
  ['/api/admin/ai-settings', 'Tono-A', 'Tono-B'],
  ['/api/admin/knowledge-base', 'Conocimiento-A', 'Conocimiento-B'],
];

describe('QA tenant-audit: lecturas admin aisladas por tenant', () => {
  it('admin A solo ve A, admin B solo ve B y superadmin solo el tenant pedido', async () => {
    const w = await makeWorld();
    const failures: string[] = [];
    for (const [path, markerA, markerB] of READ_CASES) {
      const asA = await textOf(await w.req(path, { user: 'user-admin-a' }));
      if (!asA.includes(markerA)) failures.push(`${path} como A no trae ${markerA}`);
      if (asA.includes(markerB)) failures.push(`${path} como A FILTRÓ ${markerB}`);
      expectNoSecrets(asA, `${path} (A)`);
      // La misma ruta para B (cuando el id de la ruta es de A, B debe dar
      // 404 sin el marcador; en listas debe traer el marcador de B).
      const isDetailA = path.includes('patient-a') || path.includes('conv-a');
      const resB = await w.req(path, { user: 'user-admin-b' });
      const asB = await textOf(resB);
      if (isDetailA) {
        if (resB.status !== 404) failures.push(`${path} como B: ${resB.status} != 404`);
      } else if (!asB.includes(markerB)) failures.push(`${path} como B no trae ${markerB}`);
      if (asB.includes(markerA)) failures.push(`${path} como B FILTRÓ ${markerA}`);
      expectNoSecrets(asB, `${path} (B)`);
      // Superadmin operando B: mismo aislamiento que admin B.
      if (!isDetailA) {
        const sep = path.includes('?') ? '&' : '?';
        const asSup = await textOf(await w.req(`${path}${sep}tenantId=tenant-b`, { user: 'user-superadmin' }));
        if (!asSup.includes(markerB)) failures.push(`${path} superadmin/B no trae ${markerB}`);
        if (asSup.includes(markerA)) failures.push(`${path} superadmin/B FILTRÓ ${markerA}`);
      }
    }
    expect(failures).toEqual([]);

    // Finanzas: totales exactos por tenant (centavos), sin mezcla.
    const finA = await jsonOf(await w.req('/api/admin/finance/summary', { user: 'user-admin-a' }));
    expect((finA.summary as Row).collectedTotalCents).toBe(197700);
    const finB = await jsonOf(await w.req('/api/admin/finance/summary', { user: 'user-admin-b' }));
    expect((finB.summary as Row).collectedTotalCents).toBe(555500);
    // Automatizaciones: el setting de cada tenant manda en su panel.
    const autoA = await jsonOf(await w.req('/api/admin/automations', { user: 'user-admin-a' }));
    const autoB = await jsonOf(await w.req('/api/admin/automations', { user: 'user-admin-b' }));
    const conf = (x: Row) => (x.automations as Row[]).find((a) => a.key === 'confirmation')!.enabled;
    expect(conf(autoA)).toBe(true);
    expect(conf(autoB)).toBe(false);
  });

  it('filas cruzadas (FK de A -> B) no resuelven nombre ni ids del otro tenant', async () => {
    const w = await makeWorld();
    // Cita cruzada: aparece en la agenda de A pero sin nombre ni id de la
    // paciente de B (patientId null, patrón waitlist); sus FK propios de
    // A se conservan y la cita normal conserva su patientId.
    const appts = await jsonOf(await w.req('/api/admin/appointments', { user: 'user-admin-a' }));
    const cross = (appts.appointments as Row[]).find((a) => a.code === 'PM-CRUZADA')!;
    expect(cross).toBeTruthy();
    expect(cross.patientName ?? null).toBeNull();
    expect(cross.patientId ?? null).toBeNull();
    expect(cross.patient_id ?? null).toBeNull();
    expect(cross.clinicId).toBe('clinic-a');
    expect(cross.doctorId).toBe('doctor-a');
    expect(cross.serviceId).toBe('service-a');
    const normalAppt = (appts.appointments as Row[]).find((a) => a.code === 'PM-AUDITA')!;
    expect(normalAppt.patientId).toBe('patient-a');
    // Waitlist cruzada: ids enlazados de B salen null y sin nombres de B.
    const wl = await jsonOf(await w.req('/api/admin/waitlist?status=all', { user: 'user-admin-a' }));
    const crossWl = (wl.waitlist as Row[]).find((x) => x.fullName === 'Espera Cruzada')!;
    expect(crossWl).toBeTruthy();
    for (const k of ['clinicId', 'serviceId', 'doctorId', 'patientId', 'appointmentId']) {
      expect(crossWl[k] ?? null, `waitlist cruzada ${k}`).toBeNull();
    }
    expect(crossWl.clinicName ?? null).toBeNull();
    expect(crossWl.doctorName ?? null).toBeNull();
    expect(crossWl.serviceName ?? null).toBeNull();
    // Conversación cruzada: sin nombre ni id de la paciente de B, en la
    // lista y al abrir el hilo; la conversación normal conserva su id.
    const convs = await jsonOf(await w.req('/api/admin/conversations', { user: 'user-admin-a' }));
    const crossConv = (convs.conversations as Row[]).find((x) => x.id === 'conv-a-cruzada')!;
    expect(crossConv.patientName ?? null).toBeNull();
    expect(crossConv.patientId ?? null).toBeNull();
    expect(crossConv.patient_id ?? null).toBeNull();
    const normalConv = (convs.conversations as Row[]).find((x) => x.id === 'conv-a')!;
    expect(normalConv.patientId).toBe('patient-a');
    const crossThread = await jsonOf(await w.req(
      '/api/admin/conversations/conv-a-cruzada/messages', { user: 'user-admin-a' }));
    expect((crossThread.conversation as Row).patientId ?? null).toBeNull();
    // Pago cruzado: sin nombre de paciente, sin folio y sin ids de B
    // (patientId/appointmentId null); el pago normal conserva los suyos.
    const pays = await jsonOf(await w.req('/api/admin/payments', { user: 'user-admin-a' }));
    const crossPay = (pays.payments as Row[]).find((x) => x.notes === 'Pago-Cruzado-A')!;
    expect(crossPay.patientName ?? null).toBeNull();
    expect(crossPay.appointmentCode ?? null).toBeNull();
    expect(crossPay.patientId ?? null).toBeNull();
    expect(crossPay.patient_id ?? null).toBeNull();
    expect(crossPay.appointmentId ?? null).toBeNull();
    expect(crossPay.appointment_id ?? null).toBeNull();
    const normalPay = (pays.payments as Row[]).find((x) => x.notes === 'Pago-A')!;
    expect(normalPay.patientId).toBe('patient-a');
    expect(normalPay.appointmentId).toBe('appt-a');
    // Ninguna de las tres listas nombra los ids ajenos en el cuerpo crudo.
    for (const [label, payload] of [['citas', appts], ['conversaciones', convs], ['pagos', pays]] as const) {
      const raw = JSON.stringify(payload);
      expect(raw.includes('patient-b'), `${label}: salió patient-b`).toBe(false);
      expect(raw.includes('appt-b'), `${label}: salió appt-b`).toBe(false);
    }
    // Agenda con rango: bloqueos y ocupados externos solo de A, sin external_id.
    const from = new Date(Date.parse(w.apptStart) - 86400000).toISOString();
    const to = new Date(Date.parse(w.apptStart) + 86400000).toISOString();
    const range = await w.req(
      `/api/admin/appointments?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      { user: 'user-admin-a' },
    );
    const rangeBody = await textOf(range);
    expect(rangeBody).toContain('Bloqueo-A');
    expect(rangeBody).not.toContain('Bloqueo-B');
    expectNoSecrets(rangeBody, 'appointments con rango (A)');
    const rangeJson = JSON.parse(rangeBody) as Row;
    const extSlots = rangeJson.externalBusySlots as Row[];
    expect(extSlots.map((x) => x.id).sort()).toEqual(['ext-a', 'ext-a-cruzado']);
    expect(extSlots.find((x) => x.id === 'ext-a')!.doctorId).toBe('doctor-a');
    expect(extSlots.find((x) => x.id === 'ext-a-cruzado')!.doctorId ?? null).toBeNull();
    expect(rangeBody.includes('doctor-b'), 'agenda A: salió doctor-b').toBe(false);
  });

  it('SQL ejecutado en lecturas admin/públicas: tenant_id en la sentencia y ningún bind ajeno', async () => {
    const w = await makeWorld();
    w.db.executed.length = 0;
    const paths: [string, string | undefined][] = [
      ...READ_CASES.map(([p]) => [p, 'user-admin-a'] as [string, string]),
      ['/api/admin/finance/summary', 'user-admin-a'],
      ['/api/admin/automations', 'user-admin-a'],
      ['/api/admin/integrations', 'user-admin-a'],
      ['/api/admin/patients/export.csv', 'user-admin-a'],
      ['/api/admin/google/status', 'user-admin-a'],
      ['/api/auth/me', 'user-admin-a'],
      ['/api/public/site?tenant=consultorio-a', undefined],
      [`/api/public/availability?tenant=consultorio-a&serviceId=service-a&clinicId=clinic-a&doctorId=doctor-a&date=${w.availabilityDate}`, undefined],
      [`/api/public/manage/${MANAGE_TOKEN_A}`, undefined],
    ];
    for (const [path, user] of paths) {
      const res = await w.req(path, { user });
      expect(res.status, path).toBe(200);
      expectNoSecrets(await textOf(res), path);
    }
    const TENANT_TABLES = [
      'clinics', 'doctors', 'services', 'business_hours', 'blocked_slots',
      'external_busy_slots', 'patients', 'appointments', 'appointment_slots',
      'appointment_status_history', 'waitlist', 'conversations', 'messages',
      'integrations', 'notification_templates', 'notification_jobs',
      'notification_logs', 'consents', 'knowledge_base', 'payments', 'settings',
      'audit_logs', 'google_calendar_connections',
    ];
    const violations: string[] = [];
    for (const { sql, binds } of w.db.executed) {
      const tables = TENANT_TABLES.filter((t) =>
        new RegExp(`\\b(FROM|JOIN|INTO|UPDATE)\\s+${t}\\b`, 'i').test(sql));
      // Única excepción: el bearer manage_token_hash ES la credencial; la
      // sentencia igual selecciona tenant_id y el resto se lee con él.
      const bearer = /FROM appointments WHERE manage_token_hash = \?/.test(sql);
      if (tables.length && !/\btenant_id\b/.test(sql) && !bearer) {
        violations.push(`sin tenant_id [${tables.join(',')}]: ${sql.replace(/\s+/g, ' ').slice(0, 160)}`);
      }
      if (binds.includes('tenant-b')) {
        violations.push(`bind con tenant ajeno: ${sql.replace(/\s+/g, ' ').slice(0, 120)} binds=${JSON.stringify(binds)}`);
      }
    }
    expect(w.db.executed.length, 'deben haberse ejecutado sentencias reales').toBeGreaterThan(40);
    expect(violations).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* CSV solo admin                                                      */
/* ------------------------------------------------------------------ */

describe('QA tenant-audit: CSV de pacientes solo admin', () => {
  it('doctor/recepción/sin sesión/superadmin-sin-tenant rechazados; admin y superadmin-con-tenant solo su tenant', async () => {
    const w = await makeWorld();
    for (const [user, status] of [
      [undefined, 401], ['user-doctor-a', 403], ['user-receptionist-a', 403],
      ['user-superadmin', 400],
    ] as [string | undefined, number][]) {
      const res = await w.req('/api/admin/patients/export.csv', { user });
      expect(res.status, `CSV como ${user ?? 'sin-sesión'}`).toBe(status);
      const body = await textOf(res);
      expect(body).not.toContain('Ana López');
      expectNoSecrets(body, `CSV (${user ?? 'sin-sesión'})`);
    }
    const res = await w.req('/api/admin/patients/export.csv', { user: 'user-admin-a' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(res.headers.get('content-disposition')).toContain('pacientes.csv');
    expect(res.headers.get('cache-control')).toContain('no-store');
    const csv = await textOf(res);
    expect(csv).toContain('Ana López');
    expect(csv).not.toContain('Beatriz López');
    // Anti inyección de fórmulas: el nombre que empieza con = va escapado.
    expect(csv).toContain('"Nombre pendiente","5550000004"');
    expect(csv).not.toContain('=PacienteFormula-A');
    expectNoSecrets(csv, 'CSV A');
    const csvB = await textOf(await w.req(
      '/api/admin/patients/export.csv?tenantId=tenant-b', { user: 'user-superadmin' }));
    expect(csvB).toContain('Beatriz López');
    expect(csvB).not.toContain('Ana López');
    // La exportación queda auditada en el tenant correcto, sin PII en metadata.
    const auditRow = w.db.one(
      "SELECT tenant_id, metadata_json FROM audit_logs WHERE action='patients.export' ORDER BY created_at DESC, rowid DESC LIMIT 1")!;
    expect(auditRow.tenant_id).toBe('tenant-b');
    expect(String(auditRow.metadata_json)).not.toMatch(/Paciente|@ejemplo/);
  });
});

/* ------------------------------------------------------------------ */
/* Salidas sensibles: auth/me, integraciones, Google                   */
/* ------------------------------------------------------------------ */

describe('QA tenant-audit: salidas sin hashes, PSID ni secretos', () => {
  it('/api/auth/me devuelve solo {id,email,role,tenantId} aunque la fila traiga hash y mfa_secret', async () => {
    const w = await makeWorld();
    const res = await w.req('/api/auth/me', { user: 'user-admin-a' });
    expect(res.status).toBe(200);
    const body = await textOf(res);
    expectNoSecrets(body, '/api/auth/me');
    const user = (JSON.parse(body) as Row).user as Row;
    expect(Object.keys(user).sort()).toEqual(['email', 'id', 'role', 'tenantId']);
    expect(user.tenantId).toBe('tenant-a');
    const sup = await jsonOf(await w.req('/api/auth/me', { user: 'user-superadmin' }));
    expect((sup.user as Row).tenantId).toBeNull();
    expect((await w.req('/api/auth/me')).status).toBe(401);
  });

  it('integraciones y ai-settings reportan presencia sin valores; health sin secretos', async () => {
    const fetchSpy = spyFetch();
    const w = await makeWorld();
    const integ = await w.req('/api/admin/integrations', { user: 'user-admin-a' });
    expect(integ.status).toBe(200);
    expectNoSecrets(await textOf(integ), '/api/admin/integrations');
    const ai = await w.req('/api/admin/ai-settings', { user: 'user-admin-a' });
    const aiBody = await textOf(ai);
    expectNoSecrets(aiBody, '/api/admin/ai-settings');
    expect((JSON.parse(aiBody) as Row).configured).toBe(true); // clave presente, valor jamás
    const health = await w.req('/api/health');
    expect(health.status).toBe(200);
    expectNoSecrets(await textOf(health), '/api/health');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('Google status: recepción 403, doctora solo su fila, sin tokens cifrados, superadmin sin tenant 400', async () => {
    const w = await makeWorld();
    const rec = await w.req('/api/admin/google/status', { user: 'user-receptionist-a' });
    expect(rec.status).toBe(403);
    await textOf(rec);
    const sup = await w.req('/api/admin/google/status', { user: 'user-superadmin' });
    expect(sup.status).toBe(400);
    expect(await textOf(sup)).toContain('tenant_required');
    const doc = await w.req('/api/admin/google/status', { user: 'user-doctor-a' });
    expect(doc.status).toBe(200);
    const docBody = await textOf(doc);
    expectNoSecrets(docBody, 'google/status doctora');
    const docDoctors = (JSON.parse(docBody) as Row).doctors as Row[];
    expect(docDoctors.map((d) => d.doctorId)).toEqual(['doctor-a']);
    const admin = await w.req('/api/admin/google/status', { user: 'user-admin-a' });
    const adminBody = await textOf(admin);
    expectNoSecrets(adminBody, 'google/status admin');
    const adminDoctors = (JSON.parse(adminBody) as Row).doctors as Row[];
    expect(adminDoctors.map((d) => d.doctorId).sort())
      .toEqual(['doctor-a', 'doctor-a-inactiva', 'doctor-a2']);
    expect(adminBody).not.toContain('Dra-B');
    // Mutaciones Google de recepción/superadmin-sin-tenant tampoco pasan.
    for (const path of ['/api/admin/google/connect', '/api/admin/google/disconnect', '/api/admin/google/sync']) {
      const r = await w.req(path, { user: 'user-receptionist-a', method: 'POST', body: { doctorId: 'doctor-a' } });
      expect(r.status, `${path} recepción`).toBe(403);
      await textOf(r);
      const s = await w.req(path, { user: 'user-superadmin', method: 'POST', body: { doctorId: 'doctor-a' } });
      expect(s.status, `${path} superadmin sin tenant`).toBe(400);
      await textOf(s);
    }
    // Doctora operando la fila de otra doctora del mismo tenant: prohibido.
    const other = await w.req('/api/admin/google/disconnect', {
      user: 'user-doctor-a', method: 'POST', body: { doctorId: 'doctor-a2' },
    });
    expect([403, 404]).toContain(other.status);
    await textOf(other);
    expect(w.db.one("SELECT encrypted_tokens FROM google_calendar_connections WHERE id='gconn-a'")!
      .encrypted_tokens).toBe('TOKENS-GOOGLE-SECRETO-A');
  });
});

/* ------------------------------------------------------------------ */
/* Mutaciones cruzadas e inyección de FK/tenant                        */
/* ------------------------------------------------------------------ */

describe('QA tenant-audit: mutaciones cruzadas rechazadas sin tocar al otro tenant', () => {
  it('admin A actuando sobre ids de B: 404 en todo y filas de B intactas', async () => {
    const w = await makeWorld();
    const attempts: [string, string, unknown][] = [
      ['PATCH', '/api/admin/appointments/appt-b', { notes: 'Hack-B' }],
      ['POST', '/api/admin/appointments/appt-b/cancel', {}],
      ['PATCH', '/api/admin/waitlist/wait-b', { status: 'contacted' }],
      ['GET', '/api/admin/patients/patient-b', undefined],
      ['PATCH', '/api/admin/patients/patient-b', { fullName: 'Hack-B' }],
      ['PATCH', '/api/admin/services/service-b', { name: 'Hack-B' }],
      ['DELETE', '/api/admin/services/service-b', undefined],
      ['DELETE', '/api/admin/blocked-slots/blocked-b', undefined],
      ['DELETE', '/api/admin/knowledge-base/kb-b', undefined],
      ['GET', '/api/admin/conversations/conv-b/messages', undefined],
      ['POST', '/api/admin/conversations/conv-b/mark-read', {}],
      ['POST', '/api/admin/conversations/conv-b/pause-ai', {}],
      ['POST', '/api/admin/conversations/conv-b/resume-ai', {}],
      ['POST', '/api/admin/conversations/conv-b/reply', { body: 'Hack-B' }],
    ];
    const failures: string[] = [];
    for (const [method, path, body] of attempts) {
      const res = await w.req(path, { user: 'user-admin-a', method, body });
      const text = await textOf(res);
      if (res.status !== 404) failures.push(`${method} ${path} como A: ${res.status} != 404 (${text.slice(0, 100)})`);
      if (text.includes('Beatriz López') || text.includes('Mensaje-B')) {
        failures.push(`${method} ${path} como A filtró datos de B`);
      }
      expectNoSecrets(text, `${method} ${path} (A sobre B)`);
    }
    expect(failures).toEqual([]);
    expect(w.db.one("SELECT status, notes FROM appointments WHERE id='appt-b'"))
      .toMatchObject({ status: 'confirmed', notes: 'NotaCita-B' });
    expect(w.db.one("SELECT status FROM waitlist WHERE id='wait-b'")!.status).toBe('waiting');
    expect(w.db.one("SELECT full_name FROM patients WHERE id='patient-b'")!.full_name).toBe('Beatriz López');
    expect(w.db.one("SELECT name, is_active FROM services WHERE id='service-b'"))
      .toMatchObject({ name: 'Servicio-B', is_active: 1 });
    expect(w.db.one("SELECT id FROM blocked_slots WHERE id='blocked-b'")).not.toBeNull();
    expect(w.db.one("SELECT id FROM knowledge_base WHERE id='kb-b'")).not.toBeNull();
    expect(w.db.one("SELECT unread_count, status FROM conversations WHERE id='conv-b'"))
      .toMatchObject({ unread_count: 2, status: 'open' });
    expect(Number(w.db.one("SELECT COUNT(*) n FROM messages WHERE tenant_id='tenant-b'")!.n)).toBe(1);
  });

  it('FKs de otro tenant en altas/ediciones admin: 404 y nada se crea ni se mueve', async () => {
    const w = await makeWorld();
    const start = new Date(Date.now() + 5 * 86400000).toISOString();
    const attempts: [string, string, unknown][] = [
      ['POST', '/api/admin/appointments', { serviceId: 'service-b', clinicId: 'clinic-a', doctorId: 'doctor-a', patientId: 'patient-a', startAt: start }],
      ['POST', '/api/admin/appointments', { serviceId: 'service-a', clinicId: 'clinic-b', doctorId: 'doctor-a', patientId: 'patient-a', startAt: start }],
      ['POST', '/api/admin/appointments', { serviceId: 'service-a', clinicId: 'clinic-a', doctorId: 'doctor-b', patientId: 'patient-a', startAt: start }],
      ['POST', '/api/admin/appointments', { serviceId: 'service-a', clinicId: 'clinic-a', doctorId: 'doctor-a', patientId: 'patient-b', startAt: start }],
      ['PATCH', '/api/admin/appointments/appt-a', { serviceId: 'service-b' }],
      ['PATCH', '/api/admin/appointments/appt-a', { doctorId: 'doctor-b' }],
      ['PATCH', '/api/admin/appointments/appt-a', { clinicId: 'clinic-b' }],
      ['POST', '/api/admin/blocked-slots', { clinicId: 'clinic-b', startAt: start, endAt: new Date(Date.parse(start) + 3600000).toISOString() }],
      ['POST', '/api/admin/blocked-slots', { doctorId: 'doctor-b', startAt: start, endAt: new Date(Date.parse(start) + 3600000).toISOString() }],
      ['POST', '/api/admin/services', { name: 'Servicio-Hack', clinicId: 'clinic-b' }],
      ['PATCH', '/api/admin/services/service-a', { clinicId: 'clinic-b' }],
      ['POST', '/api/admin/payments', { amountCents: 120000, patientId: 'patient-b' }],
      ['POST', '/api/admin/payments', { amountCents: 120000, appointmentId: 'appt-b' }],
      ['PATCH', '/api/admin/waitlist/wait-a', { status: 'contacted', appointmentId: 'appt-b' }],
      ['PUT', '/api/admin/business-hours', {
        clinicId: 'clinic-b',
        businessHours: [{ dayOfWeek: 1, openTime: '09:00', closeTime: '10:00' }],
      }],
    ];
    const failures: string[] = [];
    for (const [method, path, body] of attempts) {
      const res = await w.req(path, { user: 'user-admin-a', method, body });
      if (res.status !== 404) failures.push(`${method} ${path} FK ajena: ${res.status} != 404`);
      await textOf(res);
    }
    expect(failures).toEqual([]);
    expect(Number(w.db.one("SELECT COUNT(*) n FROM appointments WHERE tenant_id='tenant-a'")!.n)).toBe(2);
    expect(w.db.one("SELECT service_id, doctor_id, clinic_id FROM appointments WHERE id='appt-a'"))
      .toMatchObject({ service_id: 'service-a', doctor_id: 'doctor-a', clinic_id: 'clinic-a' });
    expect(Number(w.db.one("SELECT COUNT(*) n FROM services WHERE tenant_id='tenant-a'")!.n)).toBe(2);
    expect(Number(w.db.one("SELECT COUNT(*) n FROM payments WHERE tenant_id='tenant-a'")!.n)).toBe(2);
    expect(w.db.one("SELECT status, appointment_id FROM waitlist WHERE id='wait-a'"))
      .toMatchObject({ status: 'waiting', appointment_id: null });
    expect(Number(w.db.one("SELECT COUNT(*) n FROM business_hours WHERE tenant_id='tenant-b'")!.n)).toBe(7);
    expect(Number(w.db.one("SELECT COUNT(*) n FROM business_hours WHERE tenant_id='tenant-a'")!.n)).toBe(7);
  });

  it('el tenant del body se ignora: crear/editar siempre cae en el tenant de la sesión', async () => {
    const w = await makeWorld();
    const svc = await w.req('/api/admin/services', {
      user: 'user-admin-a', method: 'POST',
      body: { name: 'Servicio-Nuevo-A', tenantId: 'tenant-b', tenant_id: 'tenant-b', priceCents: 120000, durationMinutes: 40 },
    });
    expect(svc.status).toBe(201);
    await textOf(svc);
    expect(w.db.one("SELECT tenant_id FROM services WHERE name='Servicio-Nuevo-A'")!.tenant_id)
      .toBe('tenant-a');
    const kb = await w.req('/api/admin/knowledge-base', {
      user: 'user-admin-a', method: 'POST',
      body: { title: 'Conocimiento-Nuevo-A', content: 'Contenido-Nuevo-A', tenantId: 'tenant-b' },
    });
    expect(kb.status).toBe(201);
    await textOf(kb);
    expect(w.db.one("SELECT tenant_id FROM knowledge_base WHERE title='Conocimiento-Nuevo-A'")!.tenant_id)
      .toBe('tenant-a');
    const patch = await w.req('/api/admin/patients/patient-a', {
      user: 'user-admin-a', method: 'PATCH',
      body: { fullName: 'Ana López', tenantId: 'tenant-b', tenant_id: 'tenant-b', id: 'patient-b' },
    });
    expect(patch.status).toBe(200);
    await textOf(patch);
    expect(w.db.one("SELECT tenant_id FROM patients WHERE id='patient-a'")!.tenant_id).toBe('tenant-a');
    // Guardar settings de A no toca el site de B (ni el público de B).
    const put = await w.req('/api/admin/settings/site', {
      user: 'user-admin-a', method: 'PUT',
      body: { value: { clinicName: 'Sitio-A2', address: 'Direccion-A', city: 'Ciudad-A' }, tenantId: 'tenant-b' },
    });
    expect(put.status).toBe(200);
    await textOf(put);
    const siteB = JSON.parse(String(w.db.one(
      "SELECT value FROM settings WHERE tenant_id='tenant-b' AND key='site'")!.value)) as Row;
    expect(siteB.clinicName).toBe('Sitio-B');
  });

  it('settings/:key solo site|faq|privacy: claves dedicadas/privadas 400 sin filtrar ni pisar', async () => {
    const w = await makeWorld();
    for (const key of ['automations', 'ai-settings', 'secreto-interno', 'booking', 'templates']) {
      const get = await w.req(`/api/admin/settings/${key}`, { user: 'user-admin-a' });
      expect(get.status, `GET settings/${key}`).toBe(400);
      const body = await textOf(get);
      expect(body).toContain('settings_key_not_allowed');
      expectNoSecrets(body, `GET settings/${key}`);
      const put = await w.req(`/api/admin/settings/${key}`, {
        user: 'user-admin-a', method: 'PUT', body: { value: { valor: 'Hack' } },
      });
      expect(put.status, `PUT settings/${key}`).toBe(400);
      await textOf(put);
    }
    const secreto = JSON.parse(String(w.db.one(
      "SELECT value FROM settings WHERE tenant_id='tenant-a' AND key='secreto-interno'")!.value)) as Row;
    expect(secreto.valor).toBe('SETTING-SECRETO-A');
    const auto = JSON.parse(String(w.db.one(
      "SELECT value FROM settings WHERE tenant_id='tenant-a' AND key='automations'")!.value)) as Row;
    expect((auto.confirmation as Row).enabled).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Superficie pública                                                  */
/* ------------------------------------------------------------------ */

describe('QA tenant-audit: superficie pública aislada', () => {
  it('GET /site solo trae lo público activo del tenant pedido', async () => {
    const w = await makeWorld();
    const resA = await w.req('/api/public/site?tenant=consultorio-a');
    expect(resA.status).toBe(200);
    const bodyA = await textOf(resA);
    expectNoSecrets(bodyA, 'GET /site A');
    for (const marker of ['Sitio-A', 'Servicio-A', 'Clinica-A', 'Dra-A', 'Pregunta-A', 'Privacidad-A']) {
      expect(bodyA, `site A debe traer ${marker}`).toContain(marker);
    }
    for (const marker of ['Sitio-B', 'Servicio-B', 'Clinica-B', 'Dra-B', 'Ana López',
      'Servicio-A-Inactivo', 'Clinica-A-Inactiva', 'Dra-A-Inactiva', 'Tono-A']) {
      expect(bodyA.includes(marker), `site A no debe traer ${marker}`).toBe(false);
    }
    const siteA = JSON.parse(bodyA) as Row;
    expect(Object.keys(siteA.settings as Row).sort()).toEqual(['faq', 'privacy', 'site']);
    // Turnstile: required + site key pública sí; el secret jamás.
    expect(siteA.turnstileRequired).toBe(true);
    expect(siteA.turnstileSiteKey).toBe('turnstile-site-publica-audit');
    const bodyB = await textOf(await w.req('/api/public/site?tenant=consultorio-b'));
    expect(bodyB).toContain('Sitio-B');
    expect(bodyB).not.toContain('Sitio-A');
    expectNoSecrets(bodyB, 'GET /site B');
    expect((await w.req('/api/public/site?tenant=consultorio-fantasma')).status).toBe(404);
  });

  it('availability: servicio/clínica/doctora de otro tenant no ofrece lugares ni filtra', async () => {
    const w = await makeWorld();
    const base = `/api/public/availability?tenant=consultorio-a&date=${w.availabilityDate}`;
    const ok = await w.req(`${base}&serviceId=service-a&clinicId=clinic-a&doctorId=doctor-a`);
    expect(ok.status).toBe(200);
    const okJson = await jsonOf(ok);
    const slots = okJson.slots as Row[];
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.every((s) => s.doctorId === 'doctor-a' && s.clinicId === 'clinic-a')).toBe(true);
    // Servicio de B en tenant A: no existe para A.
    const svcB = await w.req(`${base}&serviceId=service-b&clinicId=clinic-a`);
    expect(svcB.status).toBe(404);
    expectNoSecrets(await textOf(svcB), 'availability servicio B');
    // Clínica/doctora de B con servicio de A: cero lugares, sin datos de B.
    for (const q of ['serviceId=service-a&clinicId=clinic-b',
      'serviceId=service-a&clinicId=clinic-a&doctorId=doctor-b']) {
      const res = await w.req(`${base}&${q}`);
      expect(res.status, q).toBe(200);
      const body = await textOf(res);
      expect((JSON.parse(body) as Row).slots).toEqual([]);
      expect(body).not.toContain('Dra-B');
      expectNoSecrets(body, `availability ${q}`);
    }
  });

  it('manage/:token es bearer de su cita: tenant de la cita, sin hash/notas/PSID, ?tenantId= ignorado', async () => {
    const w = await makeWorld();
    const res = await w.req(`/api/public/manage/${MANAGE_TOKEN_A}?tenantId=tenant-b`);
    expect(res.status).toBe(200);
    const body = await textOf(res);
    expectNoSecrets(body, 'manage A');
    expect(body).toContain('Ana López');
    expect(body).toContain('Direccion-A');
    expect(body).not.toContain('Beatriz López');
    expect(body).not.toContain('Direccion-B');
    expect(body).not.toContain('NotaCita-A');
    const json = JSON.parse(body) as Row;
    expect((json.tenant as Row).id).toBe('tenant-a');
    expect((json.appointment as Row).code).toBe('PM-AUDITA');
    const resB = await w.req(`/api/public/manage/${MANAGE_TOKEN_B}`);
    expect(resB.status).toBe(200);
    const bodyB = await textOf(resB);
    expect(bodyB).toContain('Beatriz López');
    expect(bodyB).not.toContain('Ana López');
    expectNoSecrets(bodyB, 'manage B');
    const bad = await w.req('/api/public/manage/token-invalido-0123456789abcdef');
    expect(bad.status).toBe(404);
    expectNoSecrets(await textOf(bad), 'manage inválido');
  });

  it('waitlist pública: FKs de otro tenant 404 sin insertar; la válida cae en su tenant', async () => {
    // Fuera de demo con ambas llaves: token mock verificado por
    // siteverify (mock) en cada POST; sin eso sería 503 fail-closed.
    const siteverify = mockTurnstileSiteverify();
    const w = await makeWorld();
    const patient = { fullName: 'Espera Pública', email: 'espera-publica-a@ejemplo.mx' };
    for (const [label, extra] of [
      ['servicio B', { serviceId: 'service-b' }],
      ['clínica B', { clinicId: 'clinic-b' }],
      ['doctora B', { doctorId: 'doctor-b' }],
    ] as [string, Row][]) {
      const res = await w.req('/api/public/waitlist', {
        method: 'POST',
        body: {
          tenantSlug: 'consultorio-a', patient, consent: true,
          turnstileToken: TURNSTILE_TOKEN_AUDIT, ...extra,
        },
      });
      expect(res.status, `waitlist con ${label}`).toBe(404);
      expectNoSecrets(await textOf(res), `waitlist ${label}`);
    }
    expect(w.db.one("SELECT id FROM waitlist WHERE email='espera-publica-a@ejemplo.mx'")).toBeNull();
    const ok = await w.req('/api/public/waitlist', {
      method: 'POST',
      body: {
        tenantSlug: 'consultorio-a', serviceId: 'service-a', clinicId: 'clinic-a',
        doctorId: 'doctor-a', patient, consent: true,
        turnstileToken: TURNSTILE_TOKEN_AUDIT,
      },
    });
    expect(ok.status).toBe(201);
    expectNoSecrets(await textOf(ok), 'waitlist válida');
    expect(w.db.one("SELECT tenant_id FROM waitlist WHERE email='espera-publica-a@ejemplo.mx'")!.tenant_id)
      .toBe('tenant-a');
    expectSiteverifyCalls(siteverify, 4); // 3 FK ajenas + 1 válida
  });

  it('duplicado waitlist por correo/teléfono acotado al tenant: B no bloquea ni revela a A, y en A sí dedupe', async () => {
    // Sin servicio/clínica/doctora/fecha (null en ambos) la llave de
    // duplicado casa igual en A y B: solo tenant_id distingue. Si la
    // llave no estuviera acotada, el alta en B devolvería la fila de A
    // sin crear la suya (bloqueo + revelación entre consultorios).
    // Fuera de demo con ambas llaves: token mock + siteverify mock.
    const siteverify = mockTurnstileSiteverify();
    const w = await makeWorld();
    const post = async (tenantSlug: string, patient: Row, extra: Row = {}) => {
      const res = await w.req('/api/public/waitlist', {
        method: 'POST',
        body: { tenantSlug, patient, consent: true, turnstileToken: TURNSTILE_TOKEN_AUDIT, ...extra },
      });
      expect(res.status, `waitlist ${tenantSlug}`).toBe(201);
      const body = await textOf(res);
      expectNoSecrets(body, `waitlist duplicado ${tenantSlug}`);
      return (JSON.parse(body) as Row).waitlist as Row;
    };
    // Llave por correo.
    const byEmail = { fullName: 'Espera Compartida', email: 'compartida@ejemplo.mx' };
    const a1 = await post('consultorio-a', byEmail);
    const b1 = await post('consultorio-b', byEmail);
    expect(b1.id, 'el alta en B no debe devolver la fila de A').not.toBe(a1.id);
    expect(w.db.query(
      "SELECT tenant_id FROM waitlist WHERE email='compartida@ejemplo.mx' ORDER BY tenant_id",
    ).map((r) => r.tenant_id)).toEqual(['tenant-a', 'tenant-b']);
    // Repetir en el mismo tenant sí dedupe (la guarda no se afloja).
    const a2 = await post('consultorio-a', byEmail);
    expect(a2.id).toBe(a1.id);
    expect(Number(w.db.one(
      "SELECT COUNT(*) n FROM waitlist WHERE tenant_id='tenant-a' AND email='compartida@ejemplo.mx'",
    )!.n)).toBe(1);
    // Llave por teléfono (sin correo: el teléfono identifica).
    const byPhone = { fullName: 'Espera García', phone: '5551112222' };
    const pa1 = await post('consultorio-a', byPhone, { notifyChannel: 'messenger' });
    const pb1 = await post('consultorio-b', byPhone, { notifyChannel: 'messenger' });
    expect(pb1.id, 'el alta telefónica en B no debe devolver la fila de A').not.toBe(pa1.id);
    expect(w.db.query(
      "SELECT tenant_id FROM waitlist WHERE full_name='Espera García' ORDER BY tenant_id",
    ).map((r) => r.tenant_id)).toEqual(['tenant-a', 'tenant-b']);
    const pa2 = await post('consultorio-a', byPhone, { notifyChannel: 'messenger' });
    expect(pa2.id).toBe(pa1.id);
    expect(Number(w.db.one(
      "SELECT COUNT(*) n FROM waitlist WHERE tenant_id='tenant-a' AND full_name='Espera García'",
    )!.n)).toBe(1);
    expectSiteverifyCalls(siteverify, 6); // un token verificado por POST
  });

  it('waitlist fuera de demo sin llaves Turnstile => 503 fail-closed sin insertar; una sola llave => 503 misconfigured', async () => {
    const fetchSpy = spyFetch();
    const patient = { fullName: 'Espera Martínez', email: 'sin-turnstile@ejemplo.mx' };
    for (const [envOver, code] of [
      [{ TURNSTILE_SECRET_KEY: undefined, TURNSTILE_SITE_KEY: undefined }, 'turnstile_not_configured'],
      [{ TURNSTILE_SITE_KEY: undefined }, 'turnstile_misconfigured'],
    ] as [Record<string, string | undefined>, string][]) {
      const w = await makeWorld(envOver);
      const res = await w.req('/api/public/waitlist', {
        method: 'POST',
        body: { tenantSlug: 'consultorio-a', patient, consent: true },
      });
      expect(res.status, code).toBe(503);
      const body = await textOf(res);
      expect(JSON.parse(body).code, code).toBe(code);
      expectNoSecrets(body, `waitlist 503 ${code}`);
      expect(w.db.one("SELECT id FROM waitlist WHERE email='sin-turnstile@ejemplo.mx'"), code)
        .toBeNull();
    }
    // Fail-closed sin tocar la red: ni siquiera siteverify.
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
