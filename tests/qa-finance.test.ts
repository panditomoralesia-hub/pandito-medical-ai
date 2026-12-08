// QA cierre — Finanzas: helpers puros de centavos/formato/filtros de
// src/admin/views/Finance.tsx + conductual del servidor (adminRouter real
// sobre SQLite con las migraciones del repo): ingreso/egreso/neto en
// centavos, chequeo $1,200, roles de pagos, aislamiento por tenant y demo
// sin cobros reales (registrar solo anota; ningún proveedor se llama).
// Sin red: el único fetch posible va espiado y debe quedar en cero.
import { Hono } from 'hono';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it, expect, vi } from 'vitest';
import { requireSameOrigin } from '../worker/auth/middleware';
import { hashSessionToken } from '../worker/auth/session';
import type { AppEnv, Env } from '../worker/lib/types';
import { adminRouter } from '../worker/routes/admin';
// Finance.tsx usa JSX y tests/ compila con tsconfig.worker.json (sin jsx),
// así que tsc no puede importar el .tsx; Vitest (esbuild) sí lo transpila.
// Se importan los helpers puros y se tipan localmente con la misma forma.
interface Payment {
  id: string; amountCents?: number; amount_cents?: number; method?: string; status?: string;
  direction?: string; category?: string | null; patientName?: string | null; serviceName?: string | null;
  appointmentCode?: string | null; paidAt?: string | null; paid_at?: string | null;
  createdAt?: string; created_at?: string; notes?: string | null;
}
interface PaymentFilters {
  from?: string; to?: string; direction?: 'all' | 'income' | 'expense';
  method?: string; status?: string; query?: string;
}
interface FinanceHelpers {
  CHEQUEO_CENTS: number; MAX_AMOUNT_CENTS: number; PAYMENTS_LIMIT: number;
  formatCents: (cents?: number | null) => string;
  parsePesosToCents: (input: string) => number | null;
  localDateKey: (iso: string) => string;
  localMonthKey: (iso: string) => string;
  todayKey: (now?: Date) => string;
  currentMonthRangeKeys: (now?: Date) => { month: string; from: string; to: string };
  monthKeyLabel: (month: string) => string;
  filterPayments: (payments: Payment[], f: PaymentFilters) => Payment[];
  summarizePayments: (payments: Payment[]) => {
    incomeCents: number; expenseCents: number; netCents: number; pendingCents: number;
    incomeCount: number; expenseCount: number; averageTicketCents: number;
  };
  byMethodTotals: (payments: Payment[]) => { method: string; totalCents: number; count: number; share: number }[];
  chequeoEquivalents: (cents: number) => number;
}
// @ts-ignore: ver nota de arriba (JSX fuera del tsconfig de tests)
import * as financeModule from '../src/admin/views/Finance';
const {
  CHEQUEO_CENTS, MAX_AMOUNT_CENTS, PAYMENTS_LIMIT, formatCents, parsePesosToCents,
  localDateKey, localMonthKey, todayKey, currentMonthRangeKeys, monthKeyLabel,
  filterPayments, summarizePayments, byMethodTotals, chequeoEquivalents,
} = financeModule as unknown as FinanceHelpers;

const pay = (over: Partial<Payment>): Payment => ({
  id: Math.random().toString(36).slice(2), amountCents: 0, method: 'cash',
  status: 'paid', direction: 'income', category: 'consulta',
  paidAt: '2026-12-07T18:00:00.000Z', ...over,
});

describe('formatCents (centavos -> MXN)', () => {
  it('formatea el chequeo de $1,200 sin decimales', () => {
    expect(CHEQUEO_CENTS).toBe(120_000);
    expect(formatCents(CHEQUEO_CENTS)).toBe('$1,200');
  });
  it('cero y nulo se ven $0', () => {
    expect(formatCents(0)).toBe('$0');
    expect(formatCents(null)).toBe('$0');
    expect(formatCents(undefined)).toBe('$0');
  });
  it('un neto negativo NO se esconde como $0 (bug de pesos()/fmtMoney)', () => {
    expect(formatCents(-120_000)).toBe('-$1,200');
    expect(formatCents(-50)).toBe('-$0.50');
  });
  it('centavos sueltos llevan 2 decimales', () => {
    expect(formatCents(120_050)).toBe('$1,200.50');
    expect(formatCents(99)).toBe('$0.99');
  });
});

describe('parsePesosToCents (pesos escritos -> centavos enteros)', () => {
  it('acepta entero, con comas, con $ y con decimales', () => {
    expect(parsePesosToCents('1200')).toBe(120_000);
    expect(parsePesosToCents('1,200')).toBe(120_000);
    expect(parsePesosToCents('$1,200.00')).toBe(120_000);
    expect(parsePesosToCents(' 1200.5 ')).toBe(120_050);
    expect(parsePesosToCents('0.99')).toBe(99);
  });
  it('rechaza vacío, texto, cero, negativos y más de 2 decimales', () => {
    for (const bad of ['', '  ', 'abc', '0', '0.00', '-500', '12.345', '1.2.3', '$']) {
      expect(parsePesosToCents(bad), bad).toBeNull();
    }
  });
  it('respeta el tope del servidor ($100,000 = 10,000,000 centavos)', () => {
    expect(MAX_AMOUNT_CENTS).toBe(10_000_000);
    expect(parsePesosToCents('100000')).toBe(MAX_AMOUNT_CENTS);
    expect(parsePesosToCents('100000.01')).toBeNull();
    expect(parsePesosToCents('999999999')).toBeNull();
  });
  it('ida y vuelta con formatCents para el chequeo', () => {
    expect(parsePesosToCents(formatCents(CHEQUEO_CENTS))).toBe(CHEQUEO_CENTS);
  });
  it('rechaza comas mal agrupadas (no adivina: "1,20" no son $120)', () => {
    // La coma es separador de miles (1,200): un grupo que no sea de 3
    // dígitos es ambiguo (¿decimal?) y no debe convertirse en otro monto.
    // Se enumeran TODOS los aceptados en una corrida (no cortar en el
    // primero) para que el frente de Finance.tsx vea el hueco completo.
    const accepted = ['1,20', '12,34', '1,2000', '1,,200', ',1200', '1200,', '1,20,300']
      .filter((bad) => parsePesosToCents(bad) !== null)
      .map((bad) => `${bad}=${parsePesosToCents(bad)}`);
    expect(accepted, 'comas mal agrupadas aceptadas como otro monto').toEqual([]);
    expect(parsePesosToCents('12,345')).toBe(1_234_500);
    expect(parsePesosToCents('1,234,567.89')).toBeNull(); // rebasa el tope
  });
});

describe('summarizePayments (ingresos/egresos/neto)', () => {
  it('solo pagados suman; pendiente va a por cobrar; demás estados no cuentan', () => {
    const s = summarizePayments([
      pay({ amountCents: CHEQUEO_CENTS }),                                  // chequeo pagado
      pay({ amountCents: 60_000, method: 'transfer' }),                    // consulta pagada
      pay({ amountCents: 50_000, direction: 'expense', category: 'renta' }),
      pay({ amountCents: CHEQUEO_CENTS, status: 'pending' }),              // por cobrar
      pay({ amountCents: 999_900, status: 'refunded' }),
      pay({ amountCents: 999_900, status: 'cancelled' }),
      pay({ amountCents: 999_900, status: 'failed' }),
      pay({ amountCents: 999_900, status: 'pending', direction: 'expense' }),
    ]);
    expect(s.incomeCents).toBe(180_000);
    expect(s.expenseCents).toBe(50_000);
    expect(s.netCents).toBe(130_000);
    expect(s.pendingCents).toBe(CHEQUEO_CENTS);
    expect(s.incomeCount).toBe(2);
    expect(s.expenseCount).toBe(1);
    expect(s.averageTicketCents).toBe(90_000);
  });
  it('neto negativo cuando los egresos rebasan ingresos', () => {
    const s = summarizePayments([
      pay({ amountCents: CHEQUEO_CENTS }),
      pay({ amountCents: 200_000, direction: 'expense' }),
    ]);
    expect(s.netCents).toBe(-80_000);
    expect(formatCents(s.netCents)).toBe('-$800');
  });
  it('sin direction (registro viejo) cuenta como ingreso y acepta amount_cents', () => {
    const s = summarizePayments([pay({ amountCents: undefined, amount_cents: CHEQUEO_CENTS, direction: undefined })]);
    expect(s.incomeCents).toBe(CHEQUEO_CENTS);
    expect(s.averageTicketCents).toBe(CHEQUEO_CENTS);
  });
  it('lista vacía: todo en cero, ticket promedio 0 (sin dividir entre cero)', () => {
    expect(summarizePayments([])).toEqual({
      incomeCents: 0, expenseCents: 0, netCents: 0, pendingCents: 0,
      incomeCount: 0, expenseCount: 0, averageTicketCents: 0,
    });
  });
});

describe('filterPayments (fecha local, tipo, método, estado, búsqueda)', () => {
  const rows = [
    pay({ id: 'a', amountCents: CHEQUEO_CENTS, category: 'chequeo ginecológico completo', patientName: 'Ana', paidAt: '2026-12-07T18:00:00.000Z' }), // 7 dic 12:00 CST
    pay({ id: 'b', amountCents: 50_000, direction: 'expense', category: 'renta', method: 'transfer', paidAt: '2026-12-01T18:00:00.000Z' }),
    pay({ id: 'c', amountCents: 60_000, status: 'pending', method: 'card', paidAt: null, createdAt: '2026-11-20T18:00:00.000Z' }),
    // 19:30 CST del 6 dic = 01:30 UTC del 7 dic: debe caer en el 6, no en el 7.
    pay({ id: 'd', amountCents: CHEQUEO_CENTS, paidAt: '2026-12-07T01:30:00.000Z' }),
  ];
  const ids = (list: Payment[]) => list.map((p) => p.id);

  it('localDateKey usa America/Mexico_City, no UTC', () => {
    expect(localDateKey('2026-12-07T01:30:00.000Z')).toBe('2026-12-06');
    expect(localDateKey('2026-12-07T18:00:00.000Z')).toBe('2026-12-07');
    expect(localDateKey('')).toBe('');
    expect(localDateKey('no-es-fecha')).toBe('');
  });
  it('rango de fechas inclusive sobre fecha local', () => {
    expect(ids(filterPayments(rows, { from: '2026-12-07', to: '2026-12-07' }))).toEqual(['a']);
    expect(ids(filterPayments(rows, { from: '2026-12-01', to: '2026-12-31' }))).toEqual(['a', 'b', 'd']);
    expect(ids(filterPayments(rows, { to: '2026-11-30' }))).toEqual(['c']); // usa createdAt si no hay paidAt
  });
  it('tipo, método y estado', () => {
    expect(ids(filterPayments(rows, { direction: 'expense' }))).toEqual(['b']);
    expect(ids(filterPayments(rows, { direction: 'income', status: 'paid' }))).toEqual(['a', 'd']);
    expect(ids(filterPayments(rows, { method: 'card' }))).toEqual(['c']);
    expect(ids(filterPayments(rows, { method: 'all', status: 'all', direction: 'all' }))).toEqual(['a', 'b', 'c', 'd']);
  });
  it('búsqueda por paciente/concepto sin importar mayúsculas', () => {
    expect(ids(filterPayments(rows, { query: 'ANA' }))).toEqual(['a']);
    expect(ids(filterPayments(rows, { query: 'chequeo' }))).toEqual(['a']);
    expect(ids(filterPayments(rows, { query: 'zzz' }))).toEqual([]);
  });
});

describe('byMethodTotals y equivalentes de chequeo', () => {
  it('agrupa ingresos pagados por método, ordena y calcula participación', () => {
    const rows = byMethodTotals([
      pay({ amountCents: CHEQUEO_CENTS, method: 'cash' }),
      pay({ amountCents: CHEQUEO_CENTS, method: 'cash' }),
      pay({ amountCents: 60_000, method: 'transfer' }),
      pay({ amountCents: 999_900, method: 'card', status: 'pending' }),   // no pagado: fuera
      pay({ amountCents: 999_900, method: 'card', direction: 'expense' }), // egreso: fuera
    ]);
    expect(rows).toEqual([
      { method: 'cash', totalCents: 240_000, count: 2, share: 0.8 },
      { method: 'transfer', totalCents: 60_000, count: 1, share: 0.2 },
    ]);
    expect(rows.reduce((acc, r) => acc + r.share, 0)).toBeCloseTo(1);
  });
  it('sin ingresos: lista vacía', () => {
    expect(byMethodTotals([])).toEqual([]);
  });
  it('equivalentes: $3,600 = 3 chequeos', () => {
    expect(chequeoEquivalents(360_000)).toBe(3);
    expect(chequeoEquivalents(0)).toBe(0);
  });
});

describe('mes/rangos en America/Mexico_City, no UTC (frontera de mes)', () => {
  // CDMX es UTC-6 todo el año (sin horario de verano desde 2022): el mes
  // local empieza a las 06:00Z del día 1, no a las 00:00Z.
  it('localMonthKey: antes de las 06:00Z del día 1 sigue siendo el mes anterior', () => {
    expect(localMonthKey('2026-12-01T05:59:59.000Z')).toBe('2026-11'); // 30-nov 23:59 CST
    expect(localMonthKey('2026-12-01T06:00:00.000Z')).toBe('2026-12'); // 1-dic 00:00 CST
    expect(localMonthKey('2026-12-01T00:30:00.000Z')).toBe('2026-11'); // UTC ya es dic, CDMX no
  });
  it('localMonthKey: cambio de año también espera a CDMX', () => {
    expect(localMonthKey('2027-01-01T05:59:59.000Z')).toBe('2026-12'); // 31-dic 23:59 CST
    expect(localMonthKey('2027-01-01T06:00:00.000Z')).toBe('2027-01'); // 1-ene 00:00 CST
    expect(localMonthKey('')).toBe('');
    expect(localMonthKey('no-es-fecha')).toBe('');
  });
  it('currentMonthRangeKeys: en UTC ya es enero y en CDMX sigue diciembre', () => {
    expect(currentMonthRangeKeys(new Date('2027-01-01T02:00:00.000Z')))
      .toEqual({ month: '2026-12', from: '2026-12-01', to: '2026-12-31' });
    expect(currentMonthRangeKeys(new Date('2027-01-01T06:00:00.000Z')))
      .toEqual({ month: '2027-01', from: '2027-01-01', to: '2027-01-01' });
  });
  it('currentMonthRangeKeys/todayKey: madrugada UTC del día 1 = último día del mes anterior', () => {
    const now = new Date('2026-12-01T05:30:00.000Z'); // 30-nov 23:30 CST
    expect(todayKey(now)).toBe('2026-11-30');
    expect(currentMonthRangeKeys(now)).toEqual({ month: '2026-11', from: '2026-11-01', to: '2026-11-30' });
  });
  it('filtro "Este mes" no mete un pago de la noche anterior en el mes nuevo', () => {
    const rows = [
      pay({ id: 'nov', amountCents: CHEQUEO_CENTS, paidAt: '2026-12-01T05:30:00.000Z' }), // 30-nov 23:30 CST
      pay({ id: 'dic', amountCents: CHEQUEO_CENTS, paidAt: '2026-12-01T06:00:00.000Z' }), // 1-dic 00:00 CST
    ];
    const dec = currentMonthRangeKeys(new Date('2026-12-15T18:00:00.000Z'));
    expect(filterPayments(rows, { from: dec.from, to: dec.to }).map((p) => p.id)).toEqual(['dic']);
    const nov = currentMonthRangeKeys(new Date('2026-12-01T05:30:00.000Z'));
    expect(filterPayments(rows, { from: nov.from, to: nov.to }).map((p) => p.id)).toEqual(['nov']);
    // Y el neto filtrado de diciembre es solo el chequeo de diciembre.
    expect(summarizePayments(filterPayments(rows, { from: dec.from, to: dec.to })).netCents).toBe(CHEQUEO_CENTS);
  });
  it('monthKeyLabel etiqueta el mes pedido y PAYMENTS_LIMIT es el tope de la API', () => {
    expect(monthKeyLabel('2026-12')).toContain('dic');
    expect(monthKeyLabel('2026-01')).toContain('ene');
    expect(monthKeyLabel('basura')).toBe('basura');
    expect(PAYMENTS_LIMIT).toBe(300);
  });
});

/* ------------------------------------------------------------------ */
/* Conductual: adminRouter real sobre SQLite (migraciones del repo)    */
/* ------------------------------------------------------------------ */

type Row = Record<string, unknown>;
const HOST = 'https://clinica.example';

function normalizeBind(v: unknown): string | number | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number' || typeof v === 'string') return v;
  return String(v);
}
class SqliteStmt {
  binds: (string | number | null)[] = [];
  constructor(private db: DatabaseSync, private sql: string) {}
  bind(...args: unknown[]) { this.binds = args.map(normalizeBind); return this; }
  private get returnsRows(): boolean {
    return /^\s*(SELECT|PRAGMA|WITH)\b/i.test(this.sql) || /\bRETURNING\b/i.test(this.sql);
  }
  execSync(): { rows: Row[]; changes: number } {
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
  constructor() {
    this.raw = new DatabaseSync(':memory:');
    this.raw.exec('PRAGMA foreign_keys = ON;');
    for (const file of ['migrations/0001_init.sql', 'migrations/0002_fixes.sql']) {
      this.raw.exec(readFileSync(join(process.cwd(), file), 'utf8'));
    }
  }
  prepare(sql: string) { return new SqliteStmt(this.raw, sql); }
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

/** Mes local en curso (America/Mexico_City) y su inicio exacto en UTC.
 *  CDMX es UTC-6 todo el año: el mes empieza 06:00Z del día 1. */
function currentLocalMonth() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit',
  }).format(new Date());
  const [y, m] = parts.split('-').map(Number);
  return {
    startIso: new Date(Date.UTC(y, m - 1, 1, 6, 0, 0)).toISOString(),
    beforeStartIso: new Date(Date.UTC(y, m - 1, 1, 6, 0, 0) - 1000).toISOString(),
    midMonthIso: new Date(Date.UTC(y, m - 1, 15, 18, 0, 0)).toISOString(),
  };
}

async function makeWorld(envOver: Record<string, string> = {}) {
  const db = new SqliteD1();
  for (const t of ['a', 'b'] as const) {
    db.insert(`INSERT INTO tenants (id, slug, name, status, timezone)
               VALUES (?, ?, ?, 'active', 'America/Mexico_City')`,
      `tenant-${t}`, `tenant-${t}`, `Consultorio ${t.toUpperCase()} (ficticio)`);
    db.insert(`INSERT INTO clinics (id, tenant_id, name, slug, timezone)
               VALUES (?, ?, ?, 'principal', 'America/Mexico_City')`,
      `clinic-${t}`, `tenant-${t}`, `Clínica ${t.toUpperCase()}`);
    db.insert(`INSERT INTO doctors (id, tenant_id, clinic_id, full_name, specialty, slot_minutes, is_active)
               VALUES (?, ?, ?, ?, 'Ginecología', 40, 1)`,
      `doctor-${t}`, `tenant-${t}`, `clinic-${t}`, `Dra. Ficticia ${t.toUpperCase()}`);
    // Servicio estrella real: chequeo completo $1,200 = 120000 centavos, 40 min.
    db.insert(`INSERT INTO services (id, tenant_id, clinic_id, doctor_id, name, slug, price_cents,
                                     duration_minutes, buffer_before_minutes, buffer_after_minutes, is_active)
               VALUES (?, ?, ?, ?, 'Chequeo ginecológico completo', 'chequeo', 120000, 40, 0, 0, 1)`,
      `service-${t}`, `tenant-${t}`, `clinic-${t}`, `doctor-${t}`);
  }
  db.insert(`INSERT INTO patients (id, tenant_id, full_name, preferred_channel)
             VALUES ('patient-a1', 'tenant-a', 'Paciente Ficticia A1', 'email'),
                    ('patient-a2', 'tenant-a', 'Paciente Ficticia A2', 'email'),
                    ('patient-b1', 'tenant-b', 'Paciente Ficticia B1', 'email')`);
  const { midMonthIso } = currentLocalMonth();
  const appt = (id: string, patient: string, code: string, status: string, price: number) =>
    db.insert(`INSERT INTO appointments
      (id, tenant_id, clinic_id, doctor_id, service_id, patient_id, code,
       starts_at, ends_at, status, notify_channel, price_cents, currency, source)
      VALUES (?, 'tenant-a', 'clinic-a', 'doctor-a', 'service-a', ?, ?, ?, ?, ?, 'email', ?, 'MXN', 'admin')`,
      id, patient, code, midMonthIso,
      new Date(Date.parse(midMonthIso) + 40 * 60000).toISOString(), status, price);
  appt('appt-a1', 'patient-a1', 'PM-FIN001', 'confirmed', CHEQUEO_CENTS);
  appt('appt-a2', 'patient-a2', 'PM-FIN002', 'confirmed', CHEQUEO_CENTS);
  appt('appt-a3', 'patient-a1', 'PM-FIN003', 'cancelled', 999_900);

  const users: [string, string | null, string][] = [
    ['user-admin-a', 'tenant-a', 'clinic_admin'],
    ['user-receptionist-a', 'tenant-a', 'receptionist'],
    ['user-doctor-a', 'tenant-a', 'doctor'],
    ['user-admin-b', 'tenant-b', 'clinic_admin'],
    ['user-superadmin', null, 'superadmin'],
  ];
  const cookies = new Map<string, string>();
  for (const [id, tenantId, role] of users) {
    db.insert(`INSERT INTO users (id, tenant_id, email, password_hash, full_name, role)
               VALUES (?, ?, ?, 'pbkdf2$1$sal$hash-de-prueba', ?, ?)`,
      id, tenantId, `${id}@ejemplo.mx`, id, role);
    const token = `token-${id}-0123456789abcdef`;
    db.insert(`INSERT INTO sessions (id, user_id, tenant_id, token_hash, expires_at)
               VALUES (?, ?, ?, ?, ?)`,
      `session-${id}`, id, tenantId, await hashSessionToken(token),
      new Date(Date.now() + 3600000).toISOString());
    cookies.set(id, `__Host-pm_session=${token}`);
  }

  const app = new Hono<AppEnv>();
  app.use('/api/admin/*', requireSameOrigin);
  app.route('/api/admin', adminRouter);
  const env = {
    DB: db as unknown as D1Database, APP_ENV: 'test', DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City', ...envOver,
  } as unknown as Env;
  const ctx = {
    waitUntil() {}, passThroughOnException() {},
  } as unknown as ExecutionContext;

  async function req(path: string, opts: { user?: string; method?: string; body?: unknown } = {}) {
    const method = opts.method ?? 'GET';
    const headers: Record<string, string> = {};
    if (opts.user) headers.cookie = cookies.get(opts.user)!;
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (method !== 'GET') headers.origin = HOST;
    return app.request(`${HOST}${path}`, {
      method, headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    }, env, ctx);
  }
  const paymentCount = (tenant = 'tenant-a') =>
    Number(db.one('SELECT COUNT(*) n FROM payments WHERE tenant_id = ?', tenant)!.n);
  return { db, req, paymentCount };
}
const jsonOf = async (res: Response) => (await res.json()) as Row;

describe('QA finanzas servidor: roles de pagos', () => {
  it('GET payments/summary solo admin; recepción cobra ingreso pagado forzado; doctora no', async () => {
    const w = await makeWorld();
    // Sin sesión: 401 en lectura y escritura.
    expect((await w.req('/api/admin/payments')).status).toBe(401);
    expect((await w.req('/api/admin/finance/summary')).status).toBe(401);
    expect((await w.req('/api/admin/payments',
      { method: 'POST', body: { amountCents: CHEQUEO_CENTS } })).status).toBe(401);
    // Recepción y doctora no ven finanzas (ni lista ni resumen).
    for (const user of ['user-receptionist-a', 'user-doctor-a']) {
      expect((await w.req('/api/admin/payments', { user })).status, user).toBe(403);
      expect((await w.req('/api/admin/finance/summary', { user })).status, user).toBe(403);
    }
    // Doctora tampoco registra pagos.
    expect((await w.req('/api/admin/payments', {
      user: 'user-doctor-a', method: 'POST',
      body: { amountCents: CHEQUEO_CENTS, patientId: 'patient-a1' },
    })).status).toBe(403);
    expect(w.paymentCount()).toBe(0);

    // Recepción registra el chequeo desde la ficha: aunque pida egreso,
    // pendiente y fecha vieja, el servidor lo fuerza a ingreso pagado de
    // hoy (no puede maquillar finanzas ni backdatear).
    const before = Date.now();
    const charge = await w.req('/api/admin/payments', {
      user: 'user-receptionist-a', method: 'POST',
      body: {
        amountCents: CHEQUEO_CENTS, method: 'transfer', patientId: 'patient-a1',
        category: 'chequeo ginecológico completo',
        direction: 'expense', status: 'pending', paidAt: '2020-01-01T00:00:00.000Z',
      },
    });
    expect(charge.status).toBe(201);
    const row = w.db.one('SELECT * FROM payments WHERE tenant_id = ?', 'tenant-a')!;
    expect(row.amount_cents).toBe(CHEQUEO_CENTS);
    expect(row.direction).toBe('income');
    expect(row.status).toBe('paid');
    expect(row.currency).toBe('MXN');
    expect(Date.parse(String(row.paid_at))).toBeGreaterThanOrEqual(before - 5000);

    // Admin sí ve lista y resumen con ese ingreso; otro tenant no lo ve.
    const list = await w.req('/api/admin/payments', { user: 'user-admin-a' });
    expect(list.status).toBe(200);
    const payments = (await jsonOf(list)).payments as Row[];
    expect(payments).toHaveLength(1);
    expect(payments[0].amountCents).toBe(CHEQUEO_CENTS);
    expect(payments[0].direction).toBe('income');
    expect(payments[0].category).toBe('chequeo ginecológico completo');
    const foreign = await w.req('/api/admin/payments', { user: 'user-admin-b' });
    expect(((await jsonOf(foreign)).payments as Row[])).toEqual([]);

    // La ficha de la paciente no filtra pagos a recepción/doctora.
    for (const user of ['user-receptionist-a', 'user-doctor-a']) {
      const detail = await w.req('/api/admin/patients/patient-a1', { user });
      expect(detail.status, user).toBe(200);
      expect((await jsonOf(detail)).payments, user).toEqual([]);
    }
    const adminDetail = await w.req('/api/admin/patients/patient-a1', { user: 'user-admin-a' });
    expect(((await jsonOf(adminDetail)).payments as Row[])).toHaveLength(1);

    // Superadmin: sin ?tenantId= no opera; con tenant sí lee el resumen.
    expect((await w.req('/api/admin/finance/summary', { user: 'user-superadmin' })).status).toBe(400);
    expect((await w.req('/api/admin/finance/summary?tenantId=tenant-a',
      { user: 'user-superadmin' })).status).toBe(200);
    // Tenant fantasma: 404 tenant_not_found en lectura y escritura, nunca
    // un consultorio vacío 200 ni un pago huérfano creado.
    const ghostSummary = await w.req('/api/admin/finance/summary?tenantId=tenant-fantasma',
      { user: 'user-superadmin' });
    expect(ghostSummary.status).toBe(404);
    expect((await jsonOf(ghostSummary)).code).toBe('tenant_not_found');
    const ghostList = await w.req('/api/admin/payments?tenantId=tenant-fantasma',
      { user: 'user-superadmin' });
    expect(ghostList.status).toBe(404);
    const beforeGhost = w.paymentCount();
    const ghostPost = await w.req('/api/admin/payments?tenantId=tenant-fantasma', {
      user: 'user-superadmin', method: 'POST', body: { amountCents: CHEQUEO_CENTS, method: 'cash' },
    });
    expect(ghostPost.status).toBe(404);
    expect(w.paymentCount()).toBe(beforeGhost);
    expect(w.paymentCount('tenant-fantasma')).toBe(0);
  });

  it('admin registra egreso/pendiente y la respuesta trae direction/category', async () => {
    const w = await makeWorld();
    const res = await w.req('/api/admin/payments', {
      user: 'user-admin-a', method: 'POST',
      body: {
        amountCents: 50_000, method: 'transfer', direction: 'expense',
        status: 'pending', category: 'renta', notes: 'Renta del consultorio',
      },
    });
    expect(res.status).toBe(201);
    const payment = (await jsonOf(res)).payment as Row;
    expect(payment.amountCents).toBe(50_000);
    expect(payment.direction).toBe('expense');
    expect(payment.category).toBe('renta');
    expect(payment.status).toBe('pending');
    expect(payment.paidAt ?? null).toBeNull();
  });
});

describe('QA finanzas servidor: ingreso/egreso/neto del mes en centavos', () => {
  it('summary: solo pagados del mes local; pendiente aparte; otro tenant fuera', async () => {
    const w = await makeWorld();
    const { startIso, beforeStartIso, midMonthIso } = currentLocalMonth();
    const seed = (id: string, tenant: string, cents: number, direction: string,
      status: string, method: string, when: string) =>
      w.db.insert(`INSERT INTO payments
        (id, tenant_id, amount_cents, currency, method, status, direction, category, paid_at, created_at, updated_at)
        VALUES (?, ?, ?, 'MXN', ?, ?, ?, 'concepto', ?, ?, ?)`,
        id, tenant, cents, method, status, direction,
        status === 'paid' ? when : null, when, when);
    seed('pay-chequeo', 'tenant-a', CHEQUEO_CENTS, 'income', 'paid', 'cash', startIso);
    seed('pay-consulta', 'tenant-a', 60_000, 'income', 'paid', 'transfer', midMonthIso);
    seed('pay-renta', 'tenant-a', 50_000, 'expense', 'paid', 'transfer', midMonthIso);
    seed('pay-pendiente', 'tenant-a', CHEQUEO_CENTS, 'income', 'pending', 'cash', midMonthIso);
    seed('pay-por-pagar', 'tenant-a', 30_000, 'expense', 'pending', 'transfer', midMonthIso);
    seed('pay-reembolso', 'tenant-a', 999_900, 'income', 'refunded', 'card', midMonthIso);
    seed('pay-cancelado', 'tenant-a', 999_900, 'income', 'cancelled', 'card', midMonthIso);
    seed('pay-fallido', 'tenant-a', 999_900, 'expense', 'failed', 'card', midMonthIso);
    // 23:59:59 local del mes anterior: fuera del mes, dentro del histórico.
    seed('pay-mes-anterior', 'tenant-a', 77_700, 'income', 'paid', 'cash', beforeStartIso);
    seed('pay-otro-tenant', 'tenant-b', 555_500, 'income', 'paid', 'cash', midMonthIso);

    const res = await w.req('/api/admin/finance/summary', { user: 'user-admin-a' });
    expect(res.status).toBe(200);
    const data = await jsonOf(res);
    const s = data.summary as Row;
    expect(s.collectedThisMonthCents).toBe(180_000); // chequeo + consulta
    expect(s.expensesThisMonthCents).toBe(50_000);
    expect(s.netThisMonthCents).toBe(130_000); // ingreso − egreso, en centavos
    expect(s.paymentsThisMonth).toBe(2);
    expect(s.averageTicketCents).toBe(90_000);
    expect(s.collectedTotalCents).toBe(180_000 + 77_700);
    // pendingCents del servidor no separa ingreso/egreso (la UI lo etiqueta
    // «Pendientes registrados»): 120,000 por cobrar + 30,000 por pagar.
    expect(s.pendingCents).toBe(150_000);
    // Esperado: 2 chequeos confirmados del mes; la cancelada no cuenta.
    expect(s.expectedThisMonthCents).toBe(2 * CHEQUEO_CENTS);
    expect(s.outstandingThisMonthCents).toBe(2 * CHEQUEO_CENTS - 180_000);
    // byMethod: solo ingresos pagados del mes (el egreso transfer no entra).
    const byMethod = (data.byMethod as Row[])
      .map((r) => [r.method, r.totalCents, r.count]).sort();
    expect(byMethod).toEqual([['cash', CHEQUEO_CENTS, 1], ['transfer', 60_000, 1]]);
    const byMonth = data.byMonth as Row[];
    expect(byMonth[byMonth.length - 1].totalCents).toBe(180_000);
    expect(byMonth[byMonth.length - 2].totalCents).toBe(77_700);
  });

  it('GET payments: tope 300 (PAYMENTS_LIMIT) y más recientes primero', async () => {
    const w = await makeWorld();
    const base = Date.parse(currentLocalMonth().midMonthIso);
    for (let i = 0; i < PAYMENTS_LIMIT + 5; i++) {
      const when = new Date(base + i * 1000).toISOString();
      w.db.insert(`INSERT INTO payments
        (id, tenant_id, amount_cents, currency, method, status, direction, paid_at, created_at, updated_at)
        VALUES (?, 'tenant-a', 100, 'MXN', 'cash', 'paid', 'income', ?, ?, ?)`,
        `pay-limit-${i}`, when, when, when);
    }
    const res = await w.req('/api/admin/payments', { user: 'user-admin-a' });
    const payments = (await jsonOf(res)).payments as Row[];
    expect(payments).toHaveLength(PAYMENTS_LIMIT);
    expect(payments[0].id).toBe(`pay-limit-${PAYMENTS_LIMIT + 4}`);
  });
});

describe('QA finanzas servidor: validación estricta (sin coerciones silenciosas)', () => {
  it('amountCents: centavos enteros exactos, sin redondear ni aceptar texto', async () => {
    const w = await makeWorld();
    const post = (body: unknown, user = 'user-admin-a') => w.req('/api/admin/payments',
      { user, method: 'POST', body });
    // Todos los inválidos en una corrida (cortar en el primero enmascara
    // el resto). Recepción igual: su forzado es dirección/estado/fecha,
    // no redondear centavos.
    const accepted: string[] = [];
    for (const amountCents of [120_000.5, 0.5, '120000', true, null, 0, -120_000,
      MAX_AMOUNT_CENTS + 1]) {
      const res = await post({ amountCents, method: 'cash' });
      if (res.status !== 400) accepted.push(`admin amountCents=${JSON.stringify(amountCents)} -> ${res.status}`);
    }
    const reception = await post(
      { amountCents: 120_000.5, method: 'cash' }, 'user-receptionist-a');
    if (reception.status !== 400) accepted.push(`recepción amountCents=120000.5 -> ${reception.status}`);
    if (w.paymentCount() !== 0) accepted.push(`filas creadas: ${w.paymentCount()}`);
    expect(accepted, 'amountCents no entero/texto aceptado').toEqual([]);
    // Los bordes válidos sí entran: 1 centavo y el tope exacto.
    expect((await post({ amountCents: 1, method: 'cash' })).status).toBe(201);
    expect((await post({ amountCents: MAX_AMOUNT_CENTS, method: 'cash' })).status).toBe(201);
    expect(w.paymentCount()).toBe(2);
  });

  it('method/status/direction/paidAt inválidos: 400, no se convierten en efectivo/pagado/ingreso', async () => {
    const w = await makeWorld();
    const post = (body: unknown, user = 'user-admin-a') => w.req('/api/admin/payments',
      { user, method: 'POST', body });
    const badBodies: [string, Row, string?][] = [
      ['method desconocido', { amountCents: CHEQUEO_CENTS, method: 'bitcoin' }],
      ['status desconocido', { amountCents: CHEQUEO_CENTS, method: 'cash', status: 'pagado' }],
      ['direction desconocida', { amountCents: CHEQUEO_CENTS, method: 'cash', direction: 'egreso' }],
      ['paidAt basura', { amountCents: CHEQUEO_CENTS, method: 'cash', paidAt: 'basura' }],
      ['paidAt imposible', { amountCents: CHEQUEO_CENTS, method: 'cash', paidAt: '2026-13-40T99:99:99Z' }],
      // Recepción: el forzado ingreso/pagado/hoy no convierte un método
      // desconocido en efectivo.
      ['recepción method desconocido',
        { amountCents: CHEQUEO_CENTS, method: 'bitcoin' }, 'user-receptionist-a'],
    ];
    // Todos en una corrida: cada coerción silenciosa queda enumerada.
    const accepted: string[] = [];
    for (const [label, body, user] of badBodies) {
      const res = await post(body, user);
      if (res.status !== 400) accepted.push(`${label} -> ${res.status}`);
    }
    if (w.paymentCount() !== 0) accepted.push(`filas creadas: ${w.paymentCount()}`);
    expect(accepted, 'valores inválidos convertidos en efectivo/pagado/ingreso').toEqual([]);
  });

  it('cita y paciente deben ser del tenant y coincidir entre sí', async () => {
    const w = await makeWorld();
    const post = (body: unknown) => w.req('/api/admin/payments',
      { user: 'user-admin-a', method: 'POST', body });
    // Paciente de otro tenant / cita inexistente: 404, sin fila.
    expect((await post({ amountCents: CHEQUEO_CENTS, patientId: 'patient-b1' })).status).toBe(404);
    expect((await post({ amountCents: CHEQUEO_CENTS, appointmentId: 'appt-b1' })).status).toBe(404);
    // Cita de A1 con paciente A2: el pago quedaría ligado a dos personas.
    const mismatch = await post({
      amountCents: CHEQUEO_CENTS, appointmentId: 'appt-a1', patientId: 'patient-a2',
    });
    expect(mismatch.status).toBeGreaterThanOrEqual(400);
    expect(mismatch.status).toBeLessThan(500);
    expect(w.paymentCount()).toBe(0);
    // Cita sola: hereda su paciente; cita + su paciente: entra.
    expect((await post({ amountCents: CHEQUEO_CENTS, appointmentId: 'appt-a1' })).status).toBe(201);
    expect(w.db.one('SELECT patient_id FROM payments WHERE tenant_id = ?', 'tenant-a')!.patient_id)
      .toBe('patient-a1');
  });
});

describe('QA finanzas servidor: demo sin cobros reales', () => {
  it('en demo, tarjeta/Mercado Pago solo se anotan: cero fetch y sin proveedor', async () => {
    const w = await makeWorld({ APP_ENV: 'demo', DEMO_MODE: 'true' });
    const fetchSpy = vi.fn(async () => { throw new Error('red prohibida en el test'); });
    vi.stubGlobal('fetch', fetchSpy);
    try {
      for (const method of ['card', 'mercado_pago']) {
        const res = await w.req('/api/admin/payments', {
          user: 'user-admin-a', method: 'POST',
          body: {
            amountCents: CHEQUEO_CENTS, method, patientId: 'patient-a1',
            category: 'chequeo ginecológico completo',
            // Ni aunque el cliente intente inyectar proveedor/moneda:
            provider: 'mercado_pago', providerPaymentId: 'fake-123', currency: 'USD',
          },
        });
        expect(res.status, method).toBe(201);
      }
    } finally {
      vi.unstubAllGlobals();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    const rows = w.db.query('SELECT * FROM payments WHERE tenant_id = ?', 'tenant-a');
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.provider ?? null).toBeNull();
      expect(row.provider_payment_id ?? null).toBeNull();
      expect(row.currency).toBe('MXN');
      expect(row.amount_cents).toBe(CHEQUEO_CENTS);
    }
  });
});
