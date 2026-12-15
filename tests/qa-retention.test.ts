/**
 * QA retención/ARCO (oleada 2): dry-run por defecto, purga solo con
 * RETENTION_PURGE_ENABLED='true' fuera de demo, solo vencidos/
 * terminales, nunca citas futuras ni pagos recientes/pendientes,
 * logs de conteos sin PII, endpoint admin de solo lectura y
 * redacción de auditoría para state/q/query y URLs con query.
 * Sin D1 real (fake que registra SQL), sin red, datos ficticios.
 */
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../worker/auth/middleware', () => ({
  requireAuth: async (c: any, next: any) => {
    c.set('user', {
      id: 'user-1',
      email: 'admin@test.mx',
      role: c.req.header('x-role') || 'clinic_admin',
      tenantId: c.req.header('x-tenant') || 'tenant-1',
    });
    await next();
  },
  tenantScope: async (c: any, next: any) => {
    c.set('tenantId', c.req.header('x-tenant') || 'tenant-1');
    await next();
  },
  requireRole: (...roles: string[]) => async (c: any, next: any) => {
    const role = c.get('user')?.role;
    if (role === 'superadmin' || roles.includes(role)) return next();
    return c.json({ error: 'Sin permiso', code: 'forbidden' }, 403);
  },
}));

import {
  maybeRunScheduledRetention,
  retentionCutoffs,
  runRetention,
  RETENTION_BATCH_LIMIT,
  RETENTION_POLICY,
  type RetentionEnv,
} from '../worker/integrations/retention';
import { audit } from '../worker/lib/db';
import { adminRouter } from '../worker/routes/admin';

const read = (rel: string): string =>
  readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

interface Call {
  sql: string;
  binds: unknown[];
  kind: 'first' | 'run' | 'batch';
}

class FakeDb {
  calls: Call[] = [];
  prepare(sql: string) {
    const db = this;
    let binds: unknown[] = [];
    const stmt: any = {
      bind(...args: unknown[]) {
        binds = args;
        return stmt;
      },
      async first() {
        db.calls.push({ sql, binds, kind: 'first' });
        if (sql.includes('FROM messages WHERE conversation_id')) return { n: 5 };
        return { n: 2 };
      },
      async all() {
        return { results: [] };
      },
      async run() {
        db.calls.push({ sql, binds, kind: 'run' });
        return { meta: { changes: 3 } };
      },
    };
    return stmt;
  }
  async batch(stmts: any[]) {
    this.calls.push({ sql: 'BATCH', binds: [], kind: 'batch' });
    const out = [];
    for (const stmt of stmts) out.push(await stmt.run());
    return out;
  }
  get sql(): string {
    return this.calls.map((c) => c.sql).join('\n');
  }
  get writes(): Call[] {
    return this.calls.filter(
      (c) => c.kind === 'run' && /^\s*(DELETE|UPDATE|INSERT)/i.test(c.sql),
    );
  }
}

const NOW = new Date('2026-12-15T10:30:00.000Z'); // ventana 10 UTC
const envWith = (db: FakeDb, extra: Record<string, unknown> = {}): RetentionEnv =>
  ({
    DB: db as unknown as D1Database,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    ...extra,
  }) as RetentionEnv;

afterEach(() => vi.restoreAllMocks());

describe('retención: plazos y cortes', () => {
  it('plazos = legal.ts (24/12/6 meses, 7 días) y cortes calendario UTC', () => {
    expect(RETENTION_POLICY.appointmentsMonths).toBe(24);
    expect(RETENTION_POLICY.conversationsMonths).toBe(12);
    expect(RETENTION_POLICY.waitlistMonths).toBe(6);
    expect(RETENTION_POLICY.notificationsMonths).toBe(12);
    expect(RETENTION_POLICY.auditMonths).toBe(12);
    expect(RETENTION_POLICY.manageTokenDays).toBe(7);
    const legal = read('worker/routes/legal.ts');
    for (const plazo of ['24 meses', '12 meses', '6 meses', '7 días']) {
      expect(legal).toContain(plazo);
    }
    const cut = retentionCutoffs(NOW);
    expect(cut.appointments).toBe('2024-12-15T10:30:00.000Z');
    expect(cut.conversations).toBe('2025-12-15T10:30:00.000Z');
    expect(cut.waitlist).toBe('2026-06-15T10:30:00.000Z');
    expect(cut.manageTokens).toBe('2026-12-08T10:30:00.000Z');
    // Recorte de día: 29-feb menos 12 meses = 28-feb, no 01-mar.
    expect(
      retentionCutoffs(new Date('2024-02-29T00:00:00.000Z')).conversations,
    ).toBe('2023-02-28T00:00:00.000Z');
  });

  it('wrangler deja la purga en dry-run y .gitignore bloquea *.pmbak', () => {
    expect(read('wrangler.jsonc')).toContain('"RETENTION_PURGE_ENABLED": "false"');
    expect(read('.gitignore')).toContain('*.pmbak');
    const types = read('worker/lib/types.ts');
    expect(types).toContain('BACKUPS?: R2Bucket');
    expect(types).toContain('BACKUP_CRON_ENABLED?: string');
    expect(types).toContain('BACKUP_PRIVATE_KEY?: string');
    expect(types).toContain('RETENTION_PURGE_ENABLED?: string');
  });
});

describe('retención: dry-run y candados', () => {
  it('dry-run por defecto: solo SELECT de conteos, cero escrituras', async () => {
    const db = new FakeDb();
    const report = await runRetention(envWith(db, { RETENTION_PURGE_ENABLED: 'false' }), {
      now: NOW,
    });
    expect(report.mode).toBe('dry_run');
    expect(report.purgeEnabled).toBe(false);
    expect(report.batchLimit).toBe(RETENTION_BATCH_LIMIT);
    expect(report.counts.messages).toBe(5);
    expect(report.counts.patientsAnonymized).toBe(2);
    expect(db.writes).toHaveLength(0);
    expect(db.sql).not.toMatch(/DELETE|UPDATE|INSERT/);
    // Lote acotado en cada conteo.
    for (const call of db.calls) {
      expect(call.binds).toContain(RETENTION_BATCH_LIMIT);
    }
  });

  it('pedir purga sin flag true (o en demo) degrada a dry-run', async () => {
    for (const extra of [
      {},
      { RETENTION_PURGE_ENABLED: 'false' },
      { RETENTION_PURGE_ENABLED: true },
      { RETENTION_PURGE_ENABLED: 'yes' },
      { RETENTION_PURGE_ENABLED: 'true', APP_ENV: 'demo', DEMO_MODE: 'true' },
      { RETENTION_PURGE_ENABLED: 'true', APP_ENV: 'production', DEMO_MODE: 'true' },
    ]) {
      const db = new FakeDb();
      const report = await runRetention(envWith(db, extra), {
        now: NOW,
        dryRun: false,
      });
      expect(report.mode, JSON.stringify(extra)).toBe('dry_run');
      expect(db.writes).toHaveLength(0);
    }
  });

  it('cron: fuera de ventana o sin flag ni lee D1; flag inválido se omite', async () => {
    const db = new FakeDb();
    const outside = await maybeRunScheduledRetention(
      envWith(db, { RETENTION_PURGE_ENABLED: 'false' }),
      new Date('2026-12-15T11:00:00.000Z'),
    );
    expect(outside).toEqual({ status: 'skipped', code: 'outside_window' });
    const absent = await maybeRunScheduledRetention(envWith(db), NOW);
    expect(absent).toEqual({ status: 'skipped', code: 'flag_not_set' });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const invalid = await maybeRunScheduledRetention(
      envWith(db, { RETENTION_PURGE_ENABLED: 'activar' }),
      NOW,
    );
    expect(invalid).toEqual({ status: 'skipped', code: 'invalid_flag' });
    const demo = await maybeRunScheduledRetention(
      envWith(db, { RETENTION_PURGE_ENABLED: 'true', DEMO_MODE: 'true', APP_ENV: 'demo' }),
      NOW,
    );
    expect(demo).toEqual({ status: 'skipped', code: 'demo_blocked' });
    expect(db.calls).toHaveLength(0);
  });

  it('cron dry-run loguea solo conteos, sin PII ni ids', async () => {
    const db = new FakeDb();
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const result = await maybeRunScheduledRetention(
      envWith(db, { RETENTION_PURGE_ENABLED: 'false' }),
      NOW,
    );
    expect(result.status).toBe('dry_run');
    expect(db.writes).toHaveLength(0);
    const logged = log.mock.calls.flat().join(' ');
    expect(logged).toContain('patientsAnonymized');
    expect(logged).not.toMatch(/tenant|paciente@|Paciente Ficticia/i);
  });
});

describe('retención: purga real solo con true y con guardas', () => {
  it('purga vencidos/terminales en lote, anonimiza y audita conteos', async () => {
    const db = new FakeDb();
    const report = await runRetention(
      envWith(db, { RETENTION_PURGE_ENABLED: 'true' }),
      { now: NOW, dryRun: false },
    );
    expect(report.mode).toBe('purge');
    expect(report.purgeEnabled).toBe(true);
    expect(report.counts.conversations).toBe(3);
    expect(report.counts.messages).toBe(3);
    expect(db.calls.some((c) => c.kind === 'batch')).toBe(true);

    const sql = db.sql;
    // Nunca pagos ni consentimientos.
    expect(sql).not.toMatch(/DELETE FROM payments|UPDATE payments/);
    expect(sql).not.toMatch(/DELETE FROM consents|UPDATE consents/);
    // Guardas: cita futura/activa y pago pendiente/reciente bloquean.
    expect(sql).toContain("fa.status IN ('pending','reserved','confirmed','waiting','in_consultation')");
    expect(sql).toContain("pay.status = 'pending'");
    expect(sql).toContain('COALESCE(pay.paid_at, pay.created_at)');
    // Solo terminales donde aplica.
    expect(sql).toContain("a.status IN ('completed','cancelled','no_show')");
    expect(sql).toContain("j.status IN ('sent','failed','cancelled')");
    expect(sql).toContain("e.status IN ('processed','failed','ignored')");
    // Anonimización quita identificadores directos.
    expect(sql).toContain("full_name = 'Paciente anonimizado'");
    expect(sql).toContain('messenger_psid = NULL');
    expect(sql).toContain("code = 'RET-' || id");
    expect(sql).toContain('manage_token_hash = NULL');
    // Auditoría de la corrida con conteos, sin PII.
    const auditCall = db.calls.find((c) => c.sql.includes('INSERT INTO audit_logs'));
    expect(auditCall).toBeTruthy();
    expect(auditCall!.binds).toContain('retention.purge');
    expect(JSON.stringify(auditCall!.binds)).not.toMatch(/@|Paciente Ficticia/);
  });

  it('modo tenant acota cada tabla y no toca rate_limits global', async () => {
    const db = new FakeDb();
    const report = await runRetention(envWith(db, { RETENTION_PURGE_ENABLED: 'false' }), {
      now: NOW,
      tenantId: 'tenant-1',
    });
    expect(report.counts.rateLimits).toBe(0);
    expect(db.sql).not.toContain('rate_limits');
    for (const call of db.calls) {
      expect(call.sql).toContain('tenant_id = ?');
      expect(call.binds).toContain('tenant-1');
    }
  });
});

describe('endpoint admin retention/dry-run', () => {
  function app(db: FakeDb) {
    const hono = new Hono();
    hono.route('/api/admin', adminRouter);
    return (path: string, role = 'clinic_admin') =>
      hono.request(
        path,
        { headers: { 'x-role': role, 'x-tenant': 'tenant-1' } },
        envWith(db, { RETENTION_PURGE_ENABLED: 'false' }) as never,
      );
  }

  it('clinic_admin obtiene conteos sin purgar, ni con ?purge=true', async () => {
    const db = new FakeDb();
    const res = await app(db)('/api/admin/retention/dry-run?purge=true');
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.dryRun).toBe(true);
    expect(body.purgeEnabled).toBe(false);
    expect(body.report.mode).toBe('dry_run');
    expect(body.report.counts.messages).toBe(5);
    // Única escritura: auditoría de la consulta.
    expect(db.writes).toHaveLength(1);
    expect(db.writes[0].sql).toContain('INSERT INTO audit_logs');
    expect(db.sql).not.toMatch(/DELETE|UPDATE/);
  });

  it('receptionist no entra (403) y no se consulta retención', async () => {
    const db = new FakeDb();
    const res = await app(db)('/api/admin/retention/dry-run', 'receptionist');
    expect(res.status).toBe(403);
    expect(db.calls).toHaveLength(0);
  });
});

describe('auditoría: redacción state/q/query y URLs', () => {
  it('claves state/q/query/search y valores URL/query no se persisten', async () => {
    const db = new FakeDb();
    await audit(db as unknown as D1Database, {
      action: 'auth.login_failed',
      metadata: {
        state: 'nonce-oauth-ficticio',
        q: 'Maria Ficticia',
        query: 'buscar paciente ficticia',
        searchQuery: 'otra busqueda ficticia',
        oauth_state: 'otro-nonce-ficticio',
        path: '/buscar?q=Maria+Ficticia',
        reason:
          'callback https://clinica.example/oauth?state=nonce123&q=Maria+Ficticia ' +
          'y /buscar?q=secreto-buscado&state=abc123 ' +
          'y state=nonce-suelto q=texto-buscado "query": "consulta-ficticia"',
        status: 'confirmed',
        quantity: 3,
        bucket: 'ip_email',
      },
    });
    const insert = db.calls.find((c) => c.sql.includes('INSERT INTO audit_logs'));
    const metadata = String(insert!.binds[6]);
    for (const pii of [
      'nonce-oauth-ficticio',
      'Maria Ficticia',
      'buscar paciente ficticia',
      'otra busqueda ficticia',
      'otro-nonce-ficticio',
      'nonce123',
      'Maria+Ficticia',
      'secreto-buscado',
      'abc123',
      'nonce-suelto',
      'texto-buscado',
      'consulta-ficticia',
      'clinica.example/oauth',
    ]) {
      expect(metadata, pii).not.toContain(pii);
    }
    expect(metadata).toContain('[redactado]');
    // Claves legítimas parecidas sobreviven: status no es state,
    // quantity no es q.
    expect(metadata).toContain('"status":"confirmed"');
    expect(metadata).toContain('"quantity":3');
    expect(metadata).toContain('"bucket":"ip_email"');
  });
});
