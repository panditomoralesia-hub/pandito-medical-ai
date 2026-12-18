/**
 * Retención: tablas nuevas (migraciones 0003-0010) se CUENTAN en
 * dry-run (dryRunOnlyCounts, corte análogo conservador, lote acotado)
 * pero NUNCA se purgan, ni con RETENTION_PURGE_ENABLED='true': sin
 * plazo legal definido no hay borrado. Tabla ausente = conteo 0
 * nombrada en dryRunOnlyUnavailable, sin tumbar la corrida.
 * Esquema real en memoria, datos ficticios, sin red.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { runRetention, type RetentionEnv } from '../worker/integrations/retention';

type Row = Record<string, unknown>;
const norm = (v: unknown): string | number | null =>
  v === undefined || v === null ? null
    : typeof v === 'boolean' ? (v ? 1 : 0)
    : typeof v === 'number' || typeof v === 'string' ? v : String(v);

class Stmt {
  binds: (string | number | null)[] = [];
  constructor(private db: DatabaseSync, private sql: string) {}
  bind(...args: unknown[]) { this.binds = args.map(norm); return this; }
  private rows(): Row[] {
    const stmt = this.db.prepare(this.sql);
    if (/^\s*(SELECT|PRAGMA|WITH)\b/i.test(this.sql) || /\bRETURNING\b/i.test(this.sql)) {
      return (stmt.all(...this.binds) as Row[]).map((r) => ({ ...r }));
    }
    stmt.run(...this.binds);
    return [];
  }
  async first<T>() { return (this.rows()[0] as T) ?? null; }
  async all<T>() { return { results: this.rows() as T[], success: true, meta: { changes: 0 } }; }
  async run() {
    const changes = Number(this.db.prepare(this.sql).run(...this.binds).changes);
    return { success: true, meta: { changes, last_row_id: 0 } };
  }
}

const NOW = new Date('2026-12-15T10:30:00.000Z');
const OLD = '2024-01-01T00:00:00.000Z'; // vence todos los cortes
const RECENT = '2026-12-01T00:00:00.000Z';
const MIGRATIONS = [
  '0001_init.sql', '0002_fixes.sql', '0003_zernio_provider_identities.sql',
  '0004_user_invitations.sql', '0005_lab_results.sql',
  '0006_booking_intakes.sql', '0007_conversation_display_name.sql',
  '0008_crm_cases.sql', '0009_ines_segunda_oleada.sql',
  '0010_ines_cognitive_engine.sql',
];

function makeDb(migrations = MIGRATIONS) {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON;');
  for (const f of migrations) {
    raw.exec(readFileSync(join(process.cwd(), 'migrations', f), 'utf8'));
  }
  const db = {
    raw,
    prepare: (sql: string) => new Stmt(raw, sql),
    batch: async (stmts: Stmt[]) => {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
    insert: (sql: string, ...binds: unknown[]) =>
      raw.prepare(sql).run(...binds.map(norm)),
    count: (table: string) =>
      Number((raw.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as Row).n),
  };
  db.insert(
    `INSERT INTO tenants (id, slug, name, status, timezone)
     VALUES ('tenant-1', 'uno', 'Consultorio Uno ficticio', 'active', 'America/Mexico_City')`);
  db.insert(
    `INSERT INTO tenants (id, slug, name, status, timezone)
     VALUES ('tenant-2', 'dos', 'Consultorio Dos ficticio', 'active', 'America/Mexico_City')`);
  return db;
}

function seedNewTables(db: ReturnType<typeof makeDb>) {
  // Conversaciones recientes (no purgables) ligadas a intake/CRM.
  for (const id of ['conv-intake', 'conv-crm', 'conv-live']) {
    db.insert(
      `INSERT INTO conversations (id, tenant_id, channel, external_id, status, ai_enabled, ai_paused, unread_count, last_message_at, created_at, updated_at)
       VALUES (?, 'tenant-1', 'messenger', ?, 'open', 1, 0, 0, ?, ?, ?)`,
      id, `psid-${id}`, RECENT, RECENT, RECENT);
  }
  // provider_identities: vieja sin conversación cuenta; reciente no;
  // vieja pero con conversación viva no; de otro tenant no (modo tenant).
  const pi = (id: string, tenant: string, conv: string | null, updated: string) =>
    db.insert(
      `INSERT INTO provider_identities (id, tenant_id, provider, page_id, psid, external_account_id, external_conversation_id, conversation_id, created_at, updated_at)
       VALUES (?, ?, 'zernio', 'page-1', ?, 'acc-1', ?, ?, ?, ?)`,
      id, tenant, `psid-${id}`, `ext-${id}`, conv, updated, updated);
  pi('pi-old', 'tenant-1', null, OLD);
  pi('pi-recent', 'tenant-1', null, RECENT);
  pi('pi-live', 'tenant-1', 'conv-live', OLD);
  pi('pi-other', 'tenant-2', null, OLD);

  // user_invitations: expirada vieja y aceptada vieja cuentan; vigente no.
  const inv = (id: string, expires: string, accepted: string | null) =>
    db.insert(
      `INSERT INTO user_invitations (id, tenant_id, email, full_name, role, token_hash, expires_at, accepted_at, created_at, updated_at)
       VALUES (?, 'tenant-1', ?, 'Persona Ficticia', 'doctor', ?, ?, ?, ?, ?)`,
      id, `${id}@ejemplo.mx`, `hash-${id}`, expires, accepted, OLD, OLD);
  inv('inv-expired', OLD, null);
  inv('inv-accepted', OLD, OLD);
  inv('inv-pending', '2027-06-01T00:00:00.000Z', null);

  // lab_results: aprobado/revocado viejos cuentan; pendiente y reciente no.
  const lab = (id: string, status: string, at: string, tokenExpires: string | null) =>
    db.insert(
      `INSERT INTO lab_results (id, tenant_id, title, original_filename, content_type, size_bytes, sha256, r2_key, status, token_expires_at, created_at, updated_at)
       VALUES (?, 'tenant-1', 'Resultado', ?, 'application/pdf', 10, ?, ?, ?, ?, ?, ?)`,
      id, `${id}.pdf`, `sha-${id}`, `key-${id}`, status, tokenExpires, at, at);
  lab('lab-approved-old', 'approved', OLD, OLD);
  lab('lab-revoked-old', 'revoked', OLD, null);
  lab('lab-pending-old', 'pending_approval', OLD, null);
  lab('lab-approved-recent', 'approved', RECENT, OLD);

  db.insert(
    `INSERT INTO lab_result_access_logs (id, tenant_id, result_id, action, created_at)
     VALUES ('lal-old', 'tenant-1', 'lab-approved-old', 'view', ?)`, OLD);
  db.insert(
    `INSERT INTO lab_result_access_logs (id, tenant_id, result_id, action, created_at)
     VALUES ('lal-recent', 'tenant-1', 'lab-approved-old', 'view', ?)`, RECENT);

  db.insert(
    `INSERT INTO booking_intakes (tenant_id, conversation_id, state_json, phase, created_at, updated_at)
     VALUES ('tenant-1', 'conv-intake', '{}', 'booked', ?, ?)`, OLD, OLD);
  db.insert(
    `INSERT INTO crm_cases (tenant_id, conversation_id, created_at, updated_at)
     VALUES ('tenant-1', 'conv-crm', ?, ?)`, OLD, OLD);

  db.insert(
    `INSERT INTO ai_turns (id, tenant_id, turn_key_hash, local_date, started_at)
     VALUES ('turn-old', 'tenant-1', 'hash-old', '2024-01-01', ?)`, OLD);
  db.insert(
    `INSERT INTO ai_turns (id, tenant_id, turn_key_hash, local_date, started_at)
     VALUES ('turn-recent', 'tenant-1', 'hash-recent', '2026-12-01', ?)`, RECENT);
  db.insert(
    `INSERT INTO ai_model_calls (id, tenant_id, turn_id, started_at)
     VALUES ('call-old', 'tenant-1', 'turn-old', ?)`, OLD);
  db.insert(
    `INSERT INTO ai_model_calls (id, tenant_id, turn_id, started_at)
     VALUES ('call-recent', 'tenant-1', 'turn-recent', ?)`, RECENT);

  const incident = (id: string, status: string, resolved: string | null, seen: string) =>
    db.insert(
      `INSERT INTO ops_incidents (id, tenant_id, kind, dedupe_key, status, first_seen_at, last_seen_at, resolved_at)
       VALUES (?, 'tenant-1', 'ejemplo', ?, ?, ?, ?, ?)`,
      id, `dedupe-${id}`, status, seen, seen, resolved);
  incident('inc-resolved-old', 'resolved', OLD, OLD);
  incident('inc-open-old', 'open', null, OLD);
  incident('inc-resolved-recent', 'resolved', RECENT, RECENT);

  // Inés 2.0 (0010): memoria vieja sin mensaje reciente cuenta;
  // reciente no; vieja con mensaje reciente no (conversación viva);
  // de otro tenant no (modo tenant). Turnos: viejo cuenta, reciente
  // y de otro tenant no. Solo códigos, sin texto ni contacto.
  const cogConv = (id: string, tenant: string) =>
    db.insert(
      `INSERT INTO conversations (id, tenant_id, channel, external_id, status, ai_enabled, ai_paused, unread_count, last_message_at, created_at, updated_at)
       VALUES (?, ?, 'messenger', ?, 'open', 1, 0, 0, ?, ?, ?)`,
      id, tenant, `psid-${id}`, RECENT, RECENT, RECENT);
  cogConv('conv-cog-old', 'tenant-1');
  cogConv('conv-cog-recent', 'tenant-1');
  cogConv('conv-cog-live', 'tenant-1');
  cogConv('conv-cog-other', 'tenant-2');
  const cog = (tenant: string, conv: string, updated: string) =>
    db.insert(
      `INSERT INTO cognitive_conversations (tenant_id, conversation_id, state, memory_json, snapshot_json, created_at, updated_at)
       VALUES (?, ?, 'idle', '{}', NULL, ?, ?)`,
      tenant, conv, updated, updated);
  cog('tenant-1', 'conv-cog-old', OLD);
  cog('tenant-1', 'conv-cog-recent', RECENT);
  cog('tenant-1', 'conv-cog-live', OLD);
  cog('tenant-2', 'conv-cog-other', OLD);
  db.insert(
    `INSERT INTO messages (id, tenant_id, conversation_id, channel, direction, sender_type, body, created_at)
     VALUES ('msg-cog-live', 'tenant-1', 'conv-cog-live', 'messenger', 'inbound', 'patient', 'ficticio', ?)`,
    RECENT);
  const cogTurn = (id: string, tenant: string, conv: string, at: string) =>
    db.insert(
      `INSERT INTO cognitive_turns (id, tenant_id, conversation_id, intent, action, outcome, created_at)
       VALUES (?, ?, ?, 'greeting', 'answer_admin', 'shadow', ?)`,
      id, tenant, conv, at);
  cogTurn('cog-turn-old', 'tenant-1', 'conv-cog-old', OLD);
  cogTurn('cog-turn-recent', 'tenant-1', 'conv-cog-recent', RECENT);
  cogTurn('cog-turn-other', 'tenant-2', 'conv-cog-other', OLD);
}

const envWith = (db: ReturnType<typeof makeDb>, extra: Record<string, unknown> = {}): RetentionEnv =>
  ({ DB: db, APP_ENV: 'production', DEMO_MODE: 'false', ...extra }) as unknown as RetentionEnv;

const EXPECTED = {
  providerIdentities: 1,
  userInvitations: 2,
  labResults: 2,
  labResultAccessLogs: 1,
  bookingIntakes: 1,
  crmCases: 1,
  aiTurns: 1,
  aiModelCalls: 1,
  opsIncidents: 1,
  cognitiveConversations: 1,
  cognitiveTurns: 1,
};
const NEW_TABLES = [
  'provider_identities', 'user_invitations', 'lab_results',
  'lab_result_access_logs', 'booking_intakes', 'crm_cases',
  'ai_turns', 'ai_model_calls', 'ops_incidents',
  'cognitive_conversations', 'cognitive_turns',
];

describe('retención: conteo dry-run de tablas nuevas, sin purga', () => {
  it('dry-run por tenant cuenta vencidos de cada tabla nueva y no escribe', async () => {
    const db = makeDb();
    seedNewTables(db);
    const before = NEW_TABLES.map((t) => db.count(t));
    const report = await runRetention(
      envWith(db, { RETENTION_PURGE_ENABLED: 'false' }),
      { now: NOW, tenantId: 'tenant-1' },
    );
    expect(report.mode).toBe('dry_run');
    expect(report.dryRunOnlyCounts).toEqual(EXPECTED);
    expect(report.dryRunOnlyTotal).toBe(13);
    expect(report.dryRunOnlyUnavailable).toEqual([]);
    // El total purgable no incluye lo solo-contado.
    expect(report.total).toBe(
      Object.values(report.counts).reduce((a, b) => a + b, 0));
    expect(NEW_TABLES.map((t) => db.count(t))).toEqual(before);
  });

  it('con purga activada las tablas nuevas se cuentan pero no se borran', async () => {
    const db = makeDb();
    seedNewTables(db);
    const before = NEW_TABLES.map((t) => db.count(t));
    const report = await runRetention(
      envWith(db, { RETENTION_PURGE_ENABLED: 'true' }),
      { now: NOW, tenantId: 'tenant-1', dryRun: false },
    );
    expect(report.mode).toBe('purge');
    expect(report.dryRunOnlyCounts).toEqual(EXPECTED);
    expect(NEW_TABLES.map((t) => db.count(t))).toEqual(before);
  });

  it('sin migraciones nuevas: conteo 0 nombrando las tablas ausentes', async () => {
    const db = makeDb(['0001_init.sql', '0002_fixes.sql']);
    const report = await runRetention(
      envWith(db, { RETENTION_PURGE_ENABLED: 'false' }),
      { now: NOW, tenantId: 'tenant-1' },
    );
    expect(report.mode).toBe('dry_run');
    expect(Object.values(report.dryRunOnlyCounts).every((n) => n === 0)).toBe(true);
    expect(report.dryRunOnlyUnavailable).toEqual(NEW_TABLES);
  });
});
