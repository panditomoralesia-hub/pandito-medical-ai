/**
 * Conversaciones: total/truncated reales de la API + aviso UI, y
 * respuestas rápidas en usted sin datos fijos (derivadas de
 * /meta + /business-hours; sin dato, la respuesta no se ofrece).
 * Esquema real en memoria, sin red, datos ficticios.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../worker/auth/middleware', () => ({
  requireAuth: async (c: any, next: any) => {
    c.set('user', { id: 'user-1', email: 'admin@test.mx', role: 'clinic_admin', tenantId: 'tenant-1' });
    await next();
  },
  tenantScope: async (c: any, next: any) => { c.set('tenantId', 'tenant-1'); await next(); },
  requireRole: (...roles: string[]) => async (c: any, next: any) => {
    const role = c.get('user')?.role;
    if (role === 'superadmin' || roles.includes(role)) return next();
    return c.json({ error: 'Sin permiso', code: 'forbidden' }, 403);
  },
}));

import { adminRouter } from '../worker/routes/admin';
import { buildQuickReplies, scheduleLabels } from '../src/admin/views/Conversations';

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

function makeDb(conversations: number, otherTenant = 0) {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON;');
  for (const f of ['0001_init.sql', '0002_fixes.sql', '0006_booking_intakes.sql', '0007_conversation_display_name.sql']) {
    raw.exec(readFileSync(join(process.cwd(), 'migrations', f), 'utf8'));
  }
  const insertTenant = raw.prepare(
    `INSERT INTO tenants (id, slug, name, status, timezone) VALUES (?, ?, ?, 'active', 'America/Mexico_City')`);
  insertTenant.run('tenant-1', 'uno', 'Consultorio Uno ficticio');
  insertTenant.run('tenant-2', 'dos', 'Consultorio Dos ficticio');
  const insertConv = raw.prepare(
    `INSERT INTO conversations (id, tenant_id, channel, external_id, status, ai_enabled, ai_paused, unread_count, last_message_at, created_at, updated_at)
     VALUES (?, ?, 'messenger', ?, 'open', 1, 0, 0, ?, ?, ?)`);
  const base = Date.parse('2026-12-01T12:00:00.000Z');
  for (let i = 0; i < conversations; i++) {
    const at = new Date(base + i * 60_000).toISOString();
    insertConv.run(`conv-${i}`, 'tenant-1', `psid-${i}`, at, at, at);
  }
  for (let i = 0; i < otherTenant; i++) {
    const at = new Date(base + i * 60_000).toISOString();
    insertConv.run(`conv-b-${i}`, 'tenant-2', `psid-b-${i}`, at, at, at);
  }
  return {
    prepare: (sql: string) => new Stmt(raw, sql),
    batch: async (stmts: Stmt[]) => { for (const s of stmts) await s.run(); return stmts.map(() => ({ success: true, meta: { changes: 0 } })); },
  };
}

async function listConversations(db: ReturnType<typeof makeDb>) {
  const app = new Hono();
  app.route('/api/admin', adminRouter);
  const res = await app.request('/api/admin/conversations', {}, {
    DB: db, APP_ENV: 'production', DEMO_MODE: 'false',
  } as never);
  expect(res.status).toBe(200);
  return (await res.json()) as Row;
}

describe('conversaciones: total y truncated de la API', () => {
  it('bajo el tope: total real del tenant y truncated=false', async () => {
    const body = await listConversations(makeDb(3, 5));
    expect((body.conversations as Row[]).length).toBe(3);
    expect(body.total).toBe(3); // el otro tenant no cuenta
    expect(body.truncated).toBe(false);
  });

  it('exactamente 200: lista completa, truncated=false (no se infiere del tope)', async () => {
    const body = await listConversations(makeDb(200));
    expect((body.conversations as Row[]).length).toBe(200);
    expect(body.total).toBe(200);
    expect(body.truncated).toBe(false);
  });

  it('sobre el tope: 200 cargados, total mayor y truncated=true', async () => {
    const body = await listConversations(makeDb(205, 7));
    expect((body.conversations as Row[]).length).toBe(200);
    expect(body.total).toBe(205);
    expect(body.truncated).toBe(true);
  });

  it('UI: aviso de lista recortada desde total/truncated, sin inferir del tamaño', () => {
    const ui = readFileSync('src/admin/views/Conversations.tsx', 'utf8');
    expect(ui).toContain('Lista recortada: se cargaron');
    expect(ui).toContain('data?.truncated');
    expect(ui).toContain('en total');
    expect(ui).not.toContain("conversations.length>=200?' · tope 200");
  });
});

describe('respuestas rápidas: usted y datos derivados', () => {
  const facts = {
    serviceName: 'Chequeo ficticio completo',
    serviceDescription: 'consulta y estudios de ejemplo',
    priceCents: 150_000,
    currency: 'MXN',
    doctorName: 'Dra. Ejemplo Ficticia',
    address: 'Calle Ficticia 1, Ciudad Ejemplo',
    phone: '555 010 2030',
    scheduleLabel: 'lunes a viernes, de 4:40 p. m. a 8:40 p. m.',
    daysLabel: 'lunes a viernes',
  };

  it('con hechos de la API: precio, servicio, dirección, teléfono y horario salen de ahí', () => {
    const replies = buildQuickReplies(facts);
    const all = replies.map((r) => `${r.label} ${r.text}`).join('\n');
    expect(all).toContain('Chequeo ficticio completo');
    expect(all).toContain('$1,500 MXN');
    expect(all).toContain('Incluye: consulta y estudios de ejemplo.');
    expect(all).toContain('Dra. Ejemplo Ficticia');
    expect(all).toContain('Calle Ficticia 1, Ciudad Ejemplo');
    expect(all).toContain('555 010 2030');
    expect(all).toContain('lunes a viernes, de 4:40 p. m. a 8:40 p. m.');
    // Nada del consultorio anterior quedó fijo.
    expect(all).not.toMatch(/1,200|Plaza de la Paz|956 509|Blanca Carranza|precio permanente/);
  });

  it('todo en usted, sin formas de tú', () => {
    const all = buildQuickReplies(facts).map((r) => r.text).join(' ');
    expect(all).toContain('¿Desea que le ayude a agendar?');
    expect(all).toContain('¿Me comparte su nombre completo');
    expect(all).toContain('le queda mejor');
    expect(all).toContain('Gracias por su mensaje. Le atiende una persona');
    expect(all).not.toMatch(/\b(te|tu|tus|compartes|gustaría|quieres|puedes)\b/i);
  });

  it('sin hechos: solo genéricas en usted, ningún dato inventado', () => {
    const replies = buildQuickReplies({});
    expect(replies.map((r) => r.label)).toEqual([
      'Agendar cita', 'Reagendar o cancelar', 'Le atiende una persona',
    ]);
    const all = replies.map((r) => r.text).join(' ');
    expect(all).not.toMatch(/\$\d|MXN|teléfono de contacto directo es|Estamos en/);
    expect(all).toContain('¿Me comparte su nombre completo y qué día le queda mejor?');
  });

  it('hechos parciales: cada respuesta solo afirma lo derivado', () => {
    const replies = buildQuickReplies({ serviceName: 'Consulta ficticia' });
    const all = replies.map((r) => `${r.label} ${r.text}`).join('\n');
    expect(all).toContain('Consulta ficticia');
    expect(all).not.toMatch(/\$\d|Incluye:|Estamos en|horario de atención/);
    expect(replies.some((r) => r.label === 'Precio')).toBe(false);
    expect(replies.some((r) => r.label === 'Teléfono de contacto')).toBe(false);
  });

  it('scheduleLabels agrupa días consecutivos y lista bloques distintos', () => {
    const hours = [1, 2, 3, 4, 5].map((dayOfWeek) => ({
      dayOfWeek, openTime: '16:40', closeTime: '20:40', isActive: 1,
    }));
    expect(scheduleLabels(hours)).toEqual({
      scheduleLabel: 'lunes a viernes, de 4:40 p. m. a 8:40 p. m.',
      daysLabel: 'lunes a viernes',
    });
    const mixed = scheduleLabels([
      { dayOfWeek: 1, openTime: '09:00', closeTime: '14:00', isActive: 1 },
      { dayOfWeek: 3, openTime: '16:00', closeTime: '20:00', isActive: 1 },
      { dayOfWeek: 6, openTime: '09:00', closeTime: '12:00', isActive: 0 },
    ]);
    expect(mixed.daysLabel).toBe('lunes y miércoles');
    expect(mixed.scheduleLabel).toBe(
      'lunes de 9:00 a. m. a 2:00 p. m.; miércoles de 4:00 p. m. a 8:00 p. m.');
    expect(scheduleLabels([])).toEqual({ scheduleLabel: null, daysLabel: null });
  });

  it('la vista deriva de /meta y /business-hours, sin constantes de datos', () => {
    const ui = readFileSync('src/admin/views/Conversations.tsx', 'utf8');
    expect(ui).toContain('adminApi.meta');
    expect(ui).toContain('adminApi.businessHours');
    expect(ui).toContain('buildQuickReplies(quickFacts)');
    expect(ui).not.toMatch(/1,200|Plaza de la Paz|956 509|Blanca Carranza/);
  });
});
