/**
 * Consulta del portal de resultados desde Inés (pedido de Pandito
 * 2026-12-19): ante «¿ya están mis resultados?», Inés consulta el
 * estado real del portal de ESA paciente (identidad por PSID de la
 * conversación) en vez de contestar un desvío genérico:
 * - aprobado + acceso vigente ya entregado: dice que está listo y
 *   dónde están la liga y el código, SIN reemitir (la liga anterior
 *   sigue viva; no hay segundo aviso);
 * - aprobado sin entrega vigente: entrega el acceso por el mecanismo
 *   del portal (reenvío: token nuevo, aviso real, notified_at puesto)
 *   y una segunda pregunta NO vuelve a reemitir;
 * - subido sin aprobar: «sigue en proceso» + cola humana;
 * - paciente sin resultados: «sigue en proceso» + cola humana;
 * - identidad dudosa (PSID sin paciente o compartido): NO revela que
 *   otra paciente tenga resultado listo; respuesta genérica + cola.
 * Todo con datos ficticios; jamás se interpreta contenido.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  classifyResultsRequest,
  runAssistant,
} from '../worker/integrations/deepseek';
import {
  deliverResultAccessForInquiry,
  lookupResultsForPsid,
} from '../worker/integrations/results-inquiry';
import type { IntegrationEnv } from '../worker/integrations/types';

afterEach(() => vi.unstubAllGlobals());

type Row = Record<string, unknown>;
const norm = (v: unknown): string | number | null =>
  v === undefined || v === null ? null
    : typeof v === 'boolean' ? (v ? 1 : 0)
    : typeof v === 'number' || typeof v === 'string' ? v
    : String(v);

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

const FUTURE = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

class RealD1 {
  readonly raw = new DatabaseSync(':memory:');
  constructor() {
    this.raw.exec('PRAGMA foreign_keys = ON;');
    const migDir = join(process.cwd(), 'migrations');
    for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql') && x !== 'seed-demo.sql').sort()) {
      this.raw.exec(readFileSync(join(migDir, f), 'utf8'));
    }
    const tenant = this.raw.prepare(
      `INSERT INTO tenants (id, slug, name, status, timezone) VALUES (?, ?, ?, 'active', 'America/Mexico_City')`,
    );
    tenant.run('tenant-1', 'ginecologia', 'Ginecología Integral Gto');
    const patient = this.raw.prepare(
      `INSERT INTO patients (id, tenant_id, full_name, email, messenger_psid)
       VALUES (?, 'tenant-1', ?, ?, ?)`,
    );
    patient.run('pat-lista', 'María Fernanda López García', 'lista@example.com', 'psid-lista');
    patient.run('pat-sinaviso', 'Ana Paula Ruiz Hernández', 'sinaviso@example.com', 'psid-sinaviso');
    patient.run('pat-pendiente', 'Carmen Alicia Vega Torres', 'pendiente@example.com', 'psid-pendiente');
    patient.run('pat-sin', 'Lucía Herrera Montes', 'sin@example.com', 'psid-sin');
    patient.run('pat-otra', 'Rosa Elena Mora Díaz', 'otra@example.com', 'psid-otra');
    const result = this.raw.prepare(
      `INSERT INTO lab_results
         (id, tenant_id, patient_id, title, original_filename, content_type, size_bytes,
          sha256, r2_key, status, match_status, access_token_hash, access_code_hash,
          token_expires_at, notified_at, download_count)
       VALUES (?, 'tenant-1', ?, 'Resultado', 'resultado.pdf', 'application/pdf', 100,
          'huella-sintetica', ?, ?, 'exact', ?, 'codigo-hash', ?, ?, 0)`,
    );
    // Aprobado y ya avisado: acceso vigente entregado.
    result.run('res-lista', 'pat-lista', 'results/tenant-1/res-lista.pdf', 'approved', 'hash-lista', FUTURE, new Date().toISOString());
    // Aprobado pero el aviso nunca salió (notified_at NULL).
    result.run('res-sinaviso', 'pat-sinaviso', 'results/tenant-1/res-sinaviso.pdf', 'approved', 'hash-sinaviso', FUTURE, null);
    // Subido, emparejado, SIN aprobar.
    result.run('res-pendiente', 'pat-pendiente', 'results/tenant-1/res-pendiente.pdf', 'pending_approval', null, null, null);
    // De otra paciente (para el caso de identidad dudosa/desconocida).
    result.run('res-otra', 'pat-otra', 'results/tenant-1/res-otra.pdf', 'approved', 'hash-otra', FUTURE, new Date().toISOString());
    const conv = this.raw.prepare(
      `INSERT INTO conversations (id, tenant_id, external_id, status, ai_paused)
       VALUES (?, 'tenant-1', ?, 'open', 0)`,
    );
    for (const psid of ['psid-lista', 'psid-sinaviso', 'psid-pendiente', 'psid-sin', 'psid-nadie']) {
      conv.run(`conv-${psid}`, psid);
    }
  }
  prepare(sql: string) { return new Stmt(this.raw, sql); }
  async batch(stmts: Array<{ run(): Promise<unknown> }>) {
    const out = [];
    for (const s of stmts) out.push(await s.run());
    return out;
  }
  one(sql: string, ...binds: unknown[]): Row | null {
    return (this.raw.prepare(sql).all(...binds.map(norm)) as Row[])[0] ?? null;
  }
}

const settings = {
  enabled: true,
  assistantName: 'Inés Carranza',
  mainOffer: {
    name: 'Chequeo ginecológico completo',
    priceCents: 120000,
    priceLabel: '$1,200 MXN',
    pricePermanent: true,
    doctor: 'Dra. Test',
    includes: ['consulta', 'Papanicolaou'],
    address: 'Calle Sintética 1, Guanajuato, Gto.',
    schedule: {
      days: 'lunes a viernes',
      startTimes: ['16:40', '20:00'],
      lastAppointmentEnds: '20:40',
    },
    durationMinutes: 40,
  },
} as never;

function setup() {
  const db = new RealD1();
  const fetchMock = vi.fn(async () =>
    new Response(JSON.stringify({ id: 'email-1' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
  vi.stubGlobal('fetch', fetchMock);
  const env = {
    DB: db as unknown as D1Database,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://app.recepcionmedica.com',
    [['RESEND', 'API', 'KEY'].join('_')]: 'valor-sintetico',
    RESEND_FROM_EMAIL: 'Recepcion Medica <avisos@citas.recepcionmedica.com>',
    [['DEEPSEEK', 'API', 'KEY'].join('_')]: 'valor-sintetico',
  } as unknown as IntegrationEnv & { MEDIA?: R2Bucket };
  return { db, env, fetchMock };
}

const ctxFor = (psid: string) => ({
  tenantId: 'tenant-1',
  tenantSlug: 'ginecologia',
  conversationId: `conv-${psid}`,
  psid,
  aiSettings: settings,
});

const PREGUNTA = 'Hola, ¿ya están listos mis resultados?';

describe('clasificador: estatus de entrega de resultados', () => {
  it('caso Alicia 2026-12-19: «estoy pendiente de… resultados» es delivery_status', () => {
    expect(
      classifyResultsRequest(
        'Buenas tardes. Estoy pendiente de su mensaje por WhatsApp con los resultados de la cita de ayer. Gracias',
      ),
    ).toBe('delivery_status');
    expect(classifyResultsRequest(PREGUNTA)).toBe('delivery_status');
  });
});

describe('lookupResultsForPsid (identidad por PSID)', () => {
  it('aprobado y avisado: ready con acceso ya entregado', async () => {
    const { env } = setup();
    const r = await lookupResultsForPsid(env, 'tenant-1', 'psid-lista');
    expect(r).toEqual({ kind: 'ready', resultId: 'res-lista', accessDelivered: true });
  });

  it('aprobado sin aviso: ready sin entrega vigente', async () => {
    const { env } = setup();
    const r = await lookupResultsForPsid(env, 'tenant-1', 'psid-sinaviso');
    expect(r).toEqual({ kind: 'ready', resultId: 'res-sinaviso', accessDelivered: false });
  });

  it('subido sin aprobar: pending; sin resultados: none', async () => {
    const { env } = setup();
    expect(await lookupResultsForPsid(env, 'tenant-1', 'psid-pendiente')).toEqual({ kind: 'pending' });
    expect(await lookupResultsForPsid(env, 'tenant-1', 'psid-sin')).toEqual({ kind: 'none' });
  });

  it('identidad no confirmada: unknown, sin revelar estados ajenos', async () => {
    const { env } = setup();
    // PSID sin paciente ligada: unknown aunque otra paciente sí tenga
    // resultado listo. (Un PSID compartido por dos pacientes no puede
    // existir: índice único uq_patients_tenant_psid; la guarda
    // «exactamente una paciente» queda como defensa en profundidad.)
    expect(await lookupResultsForPsid(env, 'tenant-1', 'psid-nadie')).toEqual({ kind: 'unknown' });
    expect(await lookupResultsForPsid(env, 'tenant-1', undefined)).toEqual({ kind: 'unknown' });
    // El PSID de la otra paciente solo ve SU resultado, no el de «lista».
    expect(await lookupResultsForPsid(env, 'tenant-1', 'psid-otra'))
      .toEqual({ kind: 'ready', resultId: 'res-otra', accessDelivered: true });
  });
});

describe('Inés consulta el portal al preguntar por resultados', () => {
  it('listo y ya entregado: lo dice, sin reemitir liga ni duplicar aviso', async () => {
    const { db, env, fetchMock } = setup();
    const before = db.one('SELECT access_token_hash, notified_at FROM lab_results WHERE id=?', 'res-lista');
    const r = await runAssistant(env, ctxFor('psid-lista'), PREGUNTA, []);
    expect(r.reply).toMatch(/ya está listo/i);
    expect(r.reply).toMatch(/liga y el código/i);
    expect(r.needsHumanQueue).not.toBe(true);
    const after = db.one('SELECT access_token_hash, notified_at FROM lab_results WHERE id=?', 'res-lista');
    expect(after?.access_token_hash).toBe(before?.access_token_hash);
    expect(after?.notified_at).toBe(before?.notified_at);
    expect(fetchMock).not.toHaveBeenCalled(); // ni correo ni modelo
  });

  it('listo sin aviso: entrega el acceso por el portal y no lo duplica al repreguntar', async () => {
    const { db, env } = setup();
    const r1 = await runAssistant(env, ctxFor('psid-sinaviso'), PREGUNTA, []);
    expect(r1.reply).toMatch(/ya está listo/i);
    expect(r1.reply).toMatch(/acabo de enviar el acceso/i);
    expect(r1.needsHumanQueue).not.toBe(true);
    const row = db.one('SELECT access_token_hash, notified_at FROM lab_results WHERE id=?', 'res-sinaviso');
    expect(row?.access_token_hash).toBeTruthy();
    expect(row?.access_token_hash).not.toBe('hash-sinaviso'); // token nuevo
    expect(row?.notified_at).toBeTruthy(); // el aviso sí salió
    // Segunda pregunta: ya entregado -> no reemite ni reavisa.
    const r2 = await runAssistant(env, ctxFor('psid-sinaviso'), PREGUNTA, []);
    expect(r2.reply).toMatch(/ya está listo/i);
    const row2 = db.one('SELECT access_token_hash FROM lab_results WHERE id=?', 'res-sinaviso');
    expect(row2?.access_token_hash).toBe(row?.access_token_hash);
  });

  it('subido sin aprobar: «sigue en proceso» + cola humana sin pausar', async () => {
    const { db, env } = setup();
    const r = await runAssistant(env, ctxFor('psid-pendiente'), PREGUNTA, []);
    expect(r.reply).toMatch(/sigue en proceso/i);
    expect(r.reply).not.toMatch(/ya está listo/i);
    expect(r.needsHumanQueue).toBe(true);
    expect(db.one('SELECT status FROM conversations WHERE id=?', 'conv-psid-pendiente')?.status)
      .toBe('pending');
  });

  it('paciente sin resultados: «sigue en proceso» + cola humana', async () => {
    const { env } = setup();
    const r = await runAssistant(env, ctxFor('psid-sin'), PREGUNTA, []);
    expect(r.reply).toMatch(/sigue en proceso/i);
    expect(r.needsHumanQueue).toBe(true);
  });

  it('sin resultados propios aunque otra paciente sí tenga: no se revela y va a cola', async () => {
    const { env } = setup();
    const r = await runAssistant(env, ctxFor('psid-sin'), PREGUNTA, []);
    expect(r.reply).not.toMatch(/ya está listo/i);
    expect(r.needsHumanQueue).toBe(true);
  });

  it('PSID sin paciente: respuesta genérica + cola, sin prometer estado', async () => {
    const { env } = setup();
    const r = await runAssistant(env, ctxFor('psid-nadie'), PREGUNTA, []);
    expect(r.reply).not.toMatch(/ya está listo/i);
    expect(r.needsHumanQueue).toBe(true);
  });
});

describe('deliverResultAccessForInquiry (mecanismo del portal)', () => {
  it('reenvía solo resultados aprobados; un pendiente no se entrega', async () => {
    const { env } = setup();
    const bad = await deliverResultAccessForInquiry(env, 'tenant-1', 'res-pendiente');
    expect(bad.notified).toBe(false);
    const ok = await deliverResultAccessForInquiry(env, 'tenant-1', 'res-sinaviso');
    expect(ok.notified).toBe(true);
  });
});
