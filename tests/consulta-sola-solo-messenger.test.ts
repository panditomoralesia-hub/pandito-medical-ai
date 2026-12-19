// Regresión permanente — corrección de Pandito (2026-12-18):
// la CONSULTA SOLA cuesta $1,000 MXN, SIN promoción, y se agenda SOLO
// por Messenger (Inés confirma el precio y escala a humano; nunca
// agenda el chequeo en silencio). En la web pública SOLO es agendable
// el chequeo ginecológico completo ($1,200 MXN, promo permanente).
// Esta suite truena si alguien: reactiva la consulta en el seed, le
// pone otro precio ($650/$800), quita el filtro is_active=1 de las
// rutas públicas, o cambia la constante/regla de Inés.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const cronMock = vi.hoisted(() => ({
  processDueNotificationJobs: vi.fn(async () => ({ processed: 0 })),
}));
vi.mock('../worker/integrations/cron', () => ({
  processDueNotificationJobs: cronMock.processDueNotificationJobs,
}));
vi.mock('../worker/integrations/google-calendar', () => ({
  syncAppointment: vi.fn(async () => ({ status: 'not_configured' })),
  syncBusySlots: vi.fn(async () => ({ status: 'not_configured' })),
  getGoogleBusyFreshness: vi.fn(async () => ({
    applicable: false, fresh: false, blocksAvailability: false,
    busySyncedAt: null, ageMs: null, maxAgeMs: 1_800_000,
    connectionError: false, reason: 'not_connected',
  })),
}));

import { publicRouter } from '../worker/routes/public';
import { CONSULTA_SOLA_PRICE_CENTS } from '../worker/integrations/deepseek';

const ROOT = process.cwd();
const seed = readFileSync(join(ROOT, 'migrations', 'seed-demo.sql'), 'utf8');
const publicSrc = readFileSync(join(ROOT, 'worker', 'routes', 'public.ts'), 'utf8');
const deepseekSrc = readFileSync(join(ROOT, 'worker', 'integrations', 'deepseek.ts'), 'utf8');

describe('consulta sola: catálogo interno correcto y jamás agendable en web', () => {
  it('seed: la consulta demo cuesta $1,000 (100000) y queda INACTIVA a propósito', () => {
    const bloque = seed.slice(
      seed.indexOf("'service-demo-consulta'"),
      seed.indexOf("'service-demo-ultrasonido'"),
    );
    expect(bloque).toContain('100000, 45, 0, 15');
    expect(bloque).toContain("', 0, 1)"); // is_active=0, sort_order=1
    expect(bloque).toContain('$1,000 MXN');
    expect(bloque).toContain('sin promoción');
    expect(bloque).toContain('solo por Messenger');
    expect(bloque).not.toContain('65000');
    expect(bloque).not.toContain('80000');
  });

  it('seed: el ÚNICO servicio activo es el chequeo de $1,200', () => {
    expect(seed).toContain("120000, 40, 0, 0, '#b76e79', 1, 0");
    // Dentro del INSERT de services, ninguna otra fila nace activa:
    // los demás servicios terminan en ", 0, N)" (is_active=0).
    const insert = seed.slice(
      seed.indexOf('INSERT OR IGNORE INTO services'),
      seed.indexOf("'service-demo-prenatal'"),
    );
    const filasActivas = insert.match(/, 1, \d\)/g) ?? [];
    expect(filasActivas).toHaveLength(1);
  });

  it('rutas públicas: /site y /availability solo leen servicios is_active = 1', () => {
    expect(publicSrc).toContain('FROM services WHERE tenant_id = ? AND is_active = 1');
    expect(publicSrc).toContain('FROM services WHERE tenant_id = ? AND id = ? AND is_active = 1');
  });

  it('Inés: constante de precio $1,000 y regla de escalar sin agendar chequeo', () => {
    expect(CONSULTA_SOLA_PRICE_CENTS).toBe(100_000);
    expect(deepseekSrc).toContain('no le agendo el chequeo en su lugar');
    expect(deepseekSrc).toContain('escala sin agendar el chequeo en silencio');
  });
});

/* ------------------------------------------------------------------ */
/* Contrato funcional con DB falsa (mismo patrón que qa-public)        */
/* ------------------------------------------------------------------ */

interface CapturedQuery { sql: string; binds: unknown[] }

class FakeStatement {
  binds: unknown[] = [];
  constructor(private db: FakeDb, private sql: string) {}
  bind(...binds: unknown[]): this { this.binds = binds; return this; }
  async first<T>(): Promise<T | null> {
    this.db.queries.push({ sql: this.sql, binds: this.binds });
    return (this.db.firstHandler?.(this.sql, this.binds) ?? null) as T | null;
  }
  async all<T>(): Promise<{ results: T[] }> {
    this.db.queries.push({ sql: this.sql, binds: this.binds });
    return { results: (this.db.allHandler?.(this.sql, this.binds) ?? []) as T[] };
  }
  async run(): Promise<{ meta: { changes: number } }> { return { meta: { changes: 1 } }; }
}

class FakeDb {
  queries: CapturedQuery[] = [];
  firstHandler: ((sql: string, binds: unknown[]) => unknown) | null = null;
  allHandler: ((sql: string, binds: unknown[]) => unknown[]) | null = null;
  prepare(sql: string): FakeStatement { return new FakeStatement(this, sql); }
  async batch(statements: FakeStatement[]): Promise<unknown[]> {
    return statements.map(() => ({ success: true, meta: { changes: 1 } }));
  }
  asD1(): D1Database { return this as unknown as D1Database; }
}

const TENANT = {
  id: 'tenant-1', slug: 'demo', name: 'Ginecología Integral Gto',
  status: 'active', timezone: 'America/Mexico_City', is_demo: 1,
};
const DEMO_ENV = { APP_ENV: 'demo', DEMO_MODE: 'true' };

const CHEQUEO_ROW = {
  id: 'service-chequeo-completo', tenant_id: 'tenant-1', clinic_id: 'clinic-1',
  doctor_id: 'doctor-1', name: 'Chequeo ginecológico completo',
  slug: 'chequeo-ginecologico-completo', category: 'Chequeo',
  description: 'Chequeo ginecológico completo con la Dra. Blanca Carranza.',
  price_cents: 120000, currency: 'MXN', duration_minutes: 40,
  buffer_before_minutes: 0, buffer_after_minutes: 0, color: '#b76e79',
  is_active: 1, sort_order: 0,
};

async function api(
  db: FakeDb, path: string, init?: RequestInit,
): Promise<{ status: number; body: Record<string, any>; text: string }> {
  const env = { DB: db.asD1(), ...DEMO_ENV } as never;
  const res = await publicRouter.request(`http://ejemplo.test${path}`, init ?? {}, env);
  const text = await res.text();
  return { status: res.status, body: JSON.parse(text), text };
}

describe('consulta sola: la web pública no la ofrece ni la agenda', () => {
  it('GET /site expone SOLO el chequeo $1,200 (sin Consulta, sin $650)', async () => {
    const db = new FakeDb();
    db.firstHandler = (sql) => {
      if (sql.includes('FROM tenants')) return TENANT;
      return null;
    };
    db.allHandler = (sql) => {
      // D1 ya aplicó el filtro is_active=1: la consulta inactiva no existe aquí.
      if (sql.includes('FROM services')) return [CHEQUEO_ROW];
      return [];
    };
    const { status, body, text } = await api(db, '/site?tenant=demo');
    expect(status).toBe(200);
    expect(body.services).toHaveLength(1);
    expect(body.services[0].id).toBe('service-chequeo-completo');
    expect(body.services[0].priceCents).toBe(120000);
    expect(text).not.toContain('650');
    const servicesQuery = db.queries.find((q) => q.sql.includes('FROM services'));
    expect(servicesQuery?.sql).toContain('is_active = 1');
  });

  it('POST /appointments con la consulta inactiva => 404 service_not_found', async () => {
    const db = new FakeDb();
    db.firstHandler = (sql) => {
      if (sql.includes('rate_limits')) {
        return { count: 1, window_start: new Date().toISOString() };
      }
      if (sql.includes('FROM tenants')) return TENANT;
      if (sql.includes('FROM settings')) {
        if (sql.includes("'automations'")) return null;
        return {
          value: JSON.stringify({ minLeadMinutes: 0, slotMinutes: 40, horizonDays: 60 }),
        };
      }
      // FROM services con is_active=1: la consulta inactiva NO se encuentra.
      return null;
    };
    db.allHandler = () => [];
    const { status, body } = await api(db, '/appointments', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        tenantSlug: 'demo', serviceId: 'service-demo-consulta',
        clinicId: 'clinic-1', doctorId: 'doctor-1',
        startAt: '2099-01-04T22:40:00.000Z',
        patient: { fullName: 'Ana López', email: 'paciente@ejemplo.test' },
        notifyChannel: 'email', consent: true,
      }),
    });
    expect(status).toBe(404);
    expect(body.code).toBe('service_not_found');
    const servicesQuery = db.queries.find((q) => q.sql.includes('FROM services'));
    expect(servicesQuery?.sql).toContain('is_active = 1');
    expect(servicesQuery?.binds).toContain('service-demo-consulta');
  });

  it('GET /availability de la consulta inactiva => 404 service_not_found', async () => {
    const db = new FakeDb();
    db.firstHandler = (sql) => {
      if (sql.includes('FROM tenants')) return TENANT;
      return null; // services con is_active=1 no la encuentra
    };
    db.allHandler = () => [];
    const fecha = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
    const { status, body } = await api(
      db,
      `/availability?tenant=demo&serviceId=service-demo-consulta&clinicId=clinic-1&date=${fecha}`,
    );
    expect(status).toBe(404);
    expect(body.code).toBe('service_not_found');
  });
});
