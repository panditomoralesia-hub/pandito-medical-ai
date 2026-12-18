/**
 * Portal privado de resultados (2026-12-17): subida -> empareja paciente
 * (ambiguo JAMÁS se auto-asigna) -> la doctora aprueba -> liga con token
 * en fragmento + código de 6 dígitos por correo/Messenger -> descarga
 * desde R2 privado solo con token+código vigentes.
 * Inés solo avisa que está listo; nunca interpreta ni dice bien/mal.
 * D1 real en memoria con migraciones 0001-0005 (patrón zernio) y R2 falso.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono } from 'hono';
import { rbacDenies, requireSameOrigin } from '../worker/auth/middleware';
import { sha256hex } from '../worker/lib/db';
import type { AppEnv } from '../worker/lib/types';
import {
  matchPatientsByName,
  normalizePatientName,
  processResultReminders,
  resultNoticeText,
  resultsAccess,
  resultsAdminRouter,
  resultsDownload,
  resultsPage,
  validateResultFile,
} from '../worker/routes/results';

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

const SESSION_SECRET = 'secreto-sesion-de-prueba-resultados';
const PDF = new TextEncoder().encode('%PDF-1.4 resultado sintetico de prueba');

class RealD1 {
  readonly raw = new DatabaseSync(':memory:');
  constructor() {
    this.raw.exec('PRAGMA foreign_keys = ON;');
    for (const f of [
      '0001_init.sql', '0002_fixes.sql', '0003_zernio_provider_identities.sql',
      '0004_user_invitations.sql', '0005_lab_results.sql',
    ]) {
      this.raw.exec(readFileSync(join(process.cwd(), 'migrations', f), 'utf8'));
    }
    const tenant = this.raw.prepare(
      `INSERT INTO tenants (id, slug, name, status, timezone) VALUES (?, ?, ?, 'active', 'America/Mexico_City')`,
    );
    tenant.run('tenant-1', 'ginecologia', 'Ginecología Integral Gto');
    tenant.run('tenant-2', 'otro', 'Otro Consultorio');
    const user = this.raw.prepare(
      `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role)
       VALUES (?, ?, ?, 'x', ?, ?)`,
    );
    user.run('doctor-1', 'tenant-1', 'doctora@example.com', 'Dra. Prueba', 'doctor');
    user.run('admin-1', 'tenant-1', 'admin@example.com', 'Admin Prueba', 'clinic_admin');
    user.run('recep-1', 'tenant-1', 'recepcion@example.com', 'Recepción Prueba', 'receptionist');
    user.run('doctor-2', 'tenant-2', 'doctora2@example.com', 'Dra. Otra', 'doctor');
    const patient = this.raw.prepare(
      `INSERT INTO patients (id, tenant_id, full_name, email, messenger_psid)
       VALUES (?, ?, ?, ?, NULL)`,
    );
    patient.run('pat-maria', 'tenant-1', 'María José Hernández López', 'maria@example.com');
    patient.run('pat-laura-1', 'tenant-1', 'Laura Pérez', 'laura1@example.com');
    patient.run('pat-laura-2', 'tenant-1', 'Laura Perez', 'laura2@example.com');
    patient.run('pat-otra', 'tenant-2', 'María José Hernández López', 'otra@example.com');
  }
  prepare(sql: string) { return new Stmt(this.raw, sql); }
  async batch(stmts: Array<{ run(): Promise<unknown> }>) {
    const out = [];
    for (const s of stmts) out.push(await s.run());
    return out;
  }
  query(sql: string, ...binds: unknown[]): Row[] {
    return (this.raw.prepare(sql).all(...binds.map(norm)) as Row[]).map((r) => ({ ...r }));
  }
  one(sql: string, ...binds: unknown[]): Row | null { return this.query(sql, ...binds)[0] ?? null; }
  async session(userId: string, tenantId: string, token: string): Promise<string> {
    this.raw.prepare(
      `INSERT INTO sessions (id, user_id, tenant_id, token_hash, expires_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      `sess-${userId}`, userId, tenantId, await sha256hex(token),
      new Date(Date.now() + 86400_000).toISOString(), new Date().toISOString(),
    );
    return `__Host-pm_session=${token}`;
  }
}

class FakeR2 {
  objects = new Map<string, { bytes: Uint8Array; opts?: unknown }>();
  async put(key: string, bytes: Uint8Array, opts?: unknown) {
    this.objects.set(key, { bytes: new Uint8Array(bytes), opts });
    return { key };
  }
  async get(key: string) {
    const obj = this.objects.get(key);
    if (!obj) return null;
    return { body: new Response(obj.bytes as BodyInit).body, size: obj.bytes.length };
  }
  async delete(key: string) { this.objects.delete(key); }
}

async function setup() {
  const db = new RealD1();
  const media = new FakeR2();
  const fetchMock = vi.fn(async () => new Response(
    JSON.stringify({ id: 'email-1' }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  ));
  vi.stubGlobal('fetch', fetchMock);
  const app = new Hono<AppEnv>();
  // Mismo montaje que worker/index.ts.
  app.use('/api/admin/*', requireSameOrigin);
  app.route('/api/admin/results', resultsAdminRouter);
  app.post('/api/results/access', resultsAccess);
  app.post('/api/results/download', resultsDownload);
  app.get('/resultados', resultsPage);
  const env = {
    DB: db as unknown as D1Database,
    MEDIA: media as unknown as R2Bucket,
    APP_ENV: 'production', DEMO_MODE: 'false', TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://app.recepcionmedica.com',
    RESEND_API_KEY: 'test-key',
    RESEND_FROM_EMAIL: 'Recepcion Medica <avisos@citas.recepcionmedica.com>',
    SESSION_SECRET,
  } as AppEnv['Bindings'];
  const cookies = {
    doctor: await db.session('doctor-1', 'tenant-1', 'session-doctor-12345678901234567890'),
    admin: await db.session('admin-1', 'tenant-1', 'session-admin-123456789012345678901'),
    recep: await db.session('recep-1', 'tenant-1', 'session-recep-123456789012345678901'),
    doctor2: await db.session('doctor-2', 'tenant-2', 'session-doctor2-1234567890123456789'),
  };
  return { db, media, app, env, fetchMock, cookies };
}

type Ctx = Awaited<ReturnType<typeof setup>>;

function upload(
  ctx: Ctx, cookie: string,
  opts: { filename?: string; bytes?: Uint8Array; type?: string; fields?: Record<string, string> } = {},
) {
  const form = new FormData();
  form.append('file', new File(
    [opts.bytes ?? PDF],
    opts.filename ?? 'resultado.pdf',
    { type: opts.type ?? 'application/pdf' },
  ));
  for (const [k, v] of Object.entries(opts.fields ?? {})) form.append(k, v);
  return ctx.app.request('/api/admin/results', {
    method: 'POST', headers: { Cookie: cookie, Origin: 'http://localhost' }, body: form,
  }, ctx.env);
}

const post = (ctx: Ctx, path: string, cookie: string, body: unknown = {}) =>
  ctx.app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: 'http://localhost' },
    body: JSON.stringify(body),
  }, ctx.env);

const publicPost = (ctx: Ctx, path: string, body: unknown) =>
  ctx.app.request(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, ctx.env);

/** Sube (match exacto por nombre de archivo) y aprueba; devuelve liga/código del correo. */
async function approvedResult(ctx: Ctx) {
  const up = await upload(ctx, ctx.cookies.doctor, {
    filename: 'Papanicolaou María José Hernández López.pdf',
  });
  expect(up.status).toBe(201);
  const { result } = await up.json() as { result: { id: string; status: string } };
  expect(result.status).toBe('pending_approval');
  const approve = await post(ctx, `/api/admin/results/${result.id}/approve`, ctx.cookies.doctor);
  expect(approve.status).toBe(200);
  const sent = JSON.parse(String(
    (ctx.fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body,
  )) as { to: string[]; text: string };
  const token = sent.text.match(/#token=([A-Za-z0-9_-]+)/)?.[1] ?? '';
  const code = sent.text.match(/Código: (\d{6})/)?.[1] ?? '';
  expect(token.length).toBeGreaterThanOrEqual(40);
  expect(code).toMatch(/^\d{6}$/);
  return { id: result.id, token, code, emailText: sent.text, emailTo: sent.to };
}

const CLINICAL_VERDICT = /\b(normal|anormal|alterad\w*|diagnóstic\w*|interpret\w*|todo bien|salió bien|salió mal)\b/i;

describe('funciones puras del portal', () => {
  it('normalizePatientName: acentos, stop-words, extensión y dígitos fuera', () => {
    expect(normalizePatientName('Papanicolaou María José Hernández López.pdf'))
      .toBe('maria jose hernandez lopez');
    expect(normalizePatientName('RESULTADO_2026 - Laura Pérez (copia).jpg'))
      .toBe('laura perez');
    expect(normalizePatientName('resultado.pdf')).toBe('');
  });

  it('match exacto único sí; duplicado o parcial = ambiguo sin auto-asignar', () => {
    const patients = [
      { id: '1', full_name: 'María José Hernández López' },
      { id: '2', full_name: 'Laura Pérez' },
      { id: '3', full_name: 'Laura Perez' },
    ];
    const exact = matchPatientsByName('maria jose hernandez lopez', patients);
    expect(exact.matchStatus).toBe('exact');
    expect(exact.patient?.id).toBe('1');

    const dup = matchPatientsByName('Laura Pérez', patients);
    expect(dup.matchStatus).toBe('ambiguous');
    expect(dup.patient).toBeNull();
    expect(dup.candidates.map((p) => p.id).sort()).toEqual(['2', '3']);

    // Parcial fuerte (3 de 4 tokens): candidata, nunca asignación automática.
    const partial = matchPatientsByName('María José Hernández', patients);
    expect(partial.matchStatus).toBe('ambiguous');
    expect(partial.patient).toBeNull();
    // Parcial débil (2 de 4): ni candidata; se empareja a mano.
    expect(matchPatientsByName('María Hernández', patients).matchStatus).toBe('unmatched');

    // Un solo token o nombre vacío: sin match.
    expect(matchPatientsByName('María', patients).matchStatus).toBe('unmatched');
    expect(matchPatientsByName('resultado.pdf', patients).matchStatus).toBe('unmatched');
    expect(matchPatientsByName('Persona Desconocida', patients).patient).toBeNull();
  });

  it('validateResultFile: magic bytes mandan, tipo declarado debe coincidir', () => {
    expect(validateResultFile(PDF, 'application/pdf')?.contentType).toBe('application/pdf');
    expect(validateResultFile(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1]), 'image/jpeg')?.ext).toBe('jpg');
    expect(validateResultFile(
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), 'image/png',
    )?.ext).toBe('png');
    // Ejecutable/texto disfrazado de PDF y PDF declarado como PNG: fuera.
    expect(validateResultFile(new TextEncoder().encode('MZ ejecutable'), 'application/pdf')).toBeNull();
    expect(validateResultFile(PDF, 'image/png')).toBeNull();
    expect(validateResultFile(new Uint8Array(0), 'application/pdf')).toBeNull();
    const big = new Uint8Array(15 * 1024 * 1024 + 1);
    big.set(PDF.subarray(0, 4));
    expect(validateResultFile(big, 'application/pdf')).toBeNull();
  });

  it('aviso de Inés: liga+código, sin interpretar ni decir bien/mal', () => {
    const text = resultNoticeText('https://app.recepcionmedica.com/resultados#token=abc', '123456');
    expect(text).toContain('#token=abc');
    expect(text).toContain('123456');
    expect(text).toMatch(/30 días/);
    expect(text).not.toMatch(CLINICAL_VERDICT);
  });
});

describe('migración 0005: contrato de esquema', () => {
  it('solo hashes (sin token/código en claro), estados y tipos cerrados', async () => {
    const { db } = await setup();
    const cols = db.query(`PRAGMA table_info(lab_results)`).map((r) => String(r.name));
    for (const col of [
      'tenant_id', 'patient_id', 'r2_key', 'status', 'match_status',
      'access_token_hash', 'access_code_hash', 'token_expires_at',
      'failed_code_attempts', 'locked_until', 'viewed_at', 'reminder_sent_at',
      'approved_by_user_id', 'approved_at',
    ]) expect(cols).toContain(col);
    for (const plain of ['token', 'code', 'access_token', 'access_code']) {
      expect(cols).not.toContain(plain);
    }
    // Unicidad real de token y de clave R2 (índices únicos, no solo texto SQL).
    const uniqueCols = db.query(`PRAGMA index_list(lab_results)`)
      .filter((i) => Number(i.unique) === 1)
      .map((i) => db.query(`PRAGMA index_info(${String(i.name)})`).map((c) => String(c.name)).join(','));
    expect(uniqueCols).toContain('access_token_hash');
    expect(uniqueCols).toContain('r2_key');
    // CHECKs vivos: estado/tipo fuera del catálogo no entran.
    const insert = (status: string, type: string) => () => db.raw.prepare(
      `INSERT INTO lab_results (id, tenant_id, original_filename, content_type, size_bytes, sha256, r2_key, status)
       VALUES ('x', 'tenant-1', 'x.pdf', ?, 1, 'h', 'results/x', ?)`,
    ).run(type, status);
    expect(insert('published', 'application/pdf')).toThrow();
    expect(insert('approved', 'text/html')).toThrow();
  });
});

describe('subida y emparejamiento', () => {
  it('exacto por nombre de archivo queda pendiente de aprobación, archivo en R2 privado', async () => {
    const ctx = await setup();
    const res = await upload(ctx, ctx.cookies.doctor, {
      filename: 'Papanicolaou María José Hernández López.pdf',
    });
    expect(res.status).toBe(201);
    const { result } = await res.json() as { result: Row };
    expect(result).toMatchObject({
      status: 'pending_approval', matchStatus: 'exact', patientId: 'pat-maria',
    });
    const row = ctx.db.one(`SELECT * FROM lab_results WHERE id=?`, result.id);
    expect(row?.tenant_id).toBe('tenant-1');
    expect(row?.access_token_hash).toBeNull(); // sin liga hasta aprobar
    expect(String(row?.r2_key)).toMatch(new RegExp(`^results/tenant-1/${result.id}\\.pdf$`));
    expect(ctx.media.objects.has(String(row?.r2_key))).toBe(true);
    // Nada se avisa a la paciente antes de la aprobación de la doctora.
    expect(ctx.fetchMock).not.toHaveBeenCalled();
  });

  it('ambiguo no se auto-asigna ni se aprueba; match manual tenant-scoped lo destraba', async () => {
    const ctx = await setup();
    const res = await upload(ctx, ctx.cookies.admin, { filename: 'resultado-laura-perez.pdf' });
    expect(res.status).toBe(201);
    const { result } = await res.json() as { result: Row & { candidates: Row[] } };
    expect(result).toMatchObject({ status: 'pending_match', matchStatus: 'ambiguous', patientId: null });
    expect(result.candidates).toHaveLength(2);
    // Correos de candidatas enmascarados, nunca completos.
    expect(JSON.stringify(result.candidates)).not.toContain('laura1@example.com');
    expect(JSON.stringify(result.candidates)).toContain('•••@example.com');

    const approve = await post(ctx, `/api/admin/results/${result.id}/approve`, ctx.cookies.doctor);
    expect(approve.status).toBe(409);
    expect(ctx.fetchMock).not.toHaveBeenCalled();

    // Paciente de OTRO tenant no sirve para emparejar.
    const cross = await post(ctx, `/api/admin/results/${result.id}/match`, ctx.cookies.doctor,
      { patientId: 'pat-otra' });
    expect(cross.status).toBe(404);

    const match = await post(ctx, `/api/admin/results/${result.id}/match`, ctx.cookies.doctor,
      { patientId: 'pat-laura-2' });
    expect(match.status).toBe(200);
    expect(ctx.db.one(`SELECT status, match_status FROM lab_results WHERE id=?`, result.id))
      .toMatchObject({ status: 'pending_approval', match_status: 'manual' });
  });

  it('sin match queda pending_match; archivo inválido no toca R2 ni D1', async () => {
    const ctx = await setup();
    const res = await upload(ctx, ctx.cookies.doctor, { fields: { patientName: 'Persona Desconocida' } });
    const { result } = await res.json() as { result: Row };
    expect(result).toMatchObject({ status: 'pending_match', matchStatus: 'unmatched', patientId: null });

    const bad = await upload(ctx, ctx.cookies.doctor, {
      filename: 'resultado.pdf',
      bytes: new TextEncoder().encode('<html>no es pdf</html>'),
    });
    expect(bad.status).toBe(415);
    expect(ctx.db.one(`SELECT COUNT(*) AS n FROM lab_results`)?.n).toBe(1);
    expect(ctx.media.objects.size).toBe(1);
  });

  it('lista: candidatas también con patient_id ya asignado, para corregir antes de aprobar', async () => {
    const ctx = await setup();
    // Ambiguo -> match manual: la lista debe seguir trayendo a la otra
    // candidata aunque ya haya patient_id (antes se ocultaban y no se
    // podía corregir sin re-subir el archivo).
    const up = await upload(ctx, ctx.cookies.admin, { filename: 'resultado-laura-perez.pdf' });
    const { result } = await up.json() as { result: { id: string } };
    expect((await post(ctx, `/api/admin/results/${result.id}/match`, ctx.cookies.doctor,
      { patientId: 'pat-laura-2' })).status).toBe(200);
    // Exacto: patient_id desde la subida y su candidata también viene.
    const exact = await upload(ctx, ctx.cookies.doctor, {
      filename: 'Papanicolaou María José Hernández López.pdf',
    });
    expect(exact.status).toBe(201);

    const list = await ctx.app.request('/api/admin/results',
      { headers: { Cookie: ctx.cookies.doctor } }, ctx.env);
    expect(list.status).toBe(200);
    const body = await list.json() as {
      results: (Row & { candidates: Row[] })[]; truncated: boolean; limit: number;
    };
    expect(body.truncated).toBe(false);
    expect(body.limit).toBe(100);
    const matched = body.results.find((r) => r.id === result.id);
    expect(matched?.patientId).toBe('pat-laura-2');
    expect(matched?.candidates.map((c) => c.id).sort()).toEqual(['pat-laura-1', 'pat-laura-2']);
    const exactRow = body.results.find((r) => r.patientId === 'pat-maria');
    expect(exactRow?.candidates.map((c) => c.id)).toEqual(['pat-maria']);
    // Correos enmascarados también en este camino.
    expect(JSON.stringify(body.results)).not.toContain('laura1@example.com');
  });

  it('lista: LIMIT 101 -> truncated solo si hay más de 100, con los 100 más recientes', async () => {
    const ctx = await setup();
    const insert = ctx.db.raw.prepare(
      `INSERT INTO lab_results (id, tenant_id, title, original_filename, content_type,
         size_bytes, sha256, r2_key, status, match_status, candidate_ids_json, created_at, updated_at)
       VALUES (?, 'tenant-1', ?, 'r.pdf', 'application/pdf', 1, 'h', ?, 'pending_match',
         'unmatched', '[]', ?, ?)`,
    );
    const base = Date.parse('2026-12-01T00:00:00.000Z');
    const seed = (i: number) => {
      const at = new Date(base + i * 60_000).toISOString();
      insert.run(`res-${i}`, `Resultado ${i}`, `results/tenant-1/res-${i}.pdf`, at, at);
    };
    for (let i = 0; i < 100; i++) seed(i);
    const get = async () => {
      const res = await ctx.app.request('/api/admin/results',
        { headers: { Cookie: ctx.cookies.doctor } }, ctx.env);
      expect(res.status).toBe(200);
      return res.json() as Promise<{ results: Row[]; truncated: boolean; limit: number }>;
    };
    // Exactamente 100 = lista completa, no recorte.
    const exact = await get();
    expect(exact.results).toHaveLength(100);
    expect(exact.truncated).toBe(false);

    seed(100);
    const over = await get();
    expect(over.results).toHaveLength(100);
    expect(over.truncated).toBe(true);
    expect(over.limit).toBe(100);
    // El más reciente primero; el más viejo (res-0) es el que quedó fuera.
    expect(over.results[0].id).toBe('res-100');
    expect(over.results.map((r) => r.id)).not.toContain('res-0');
  });

  it('UI: toast según notified, aviso truncated, búsqueda/filtro y edad del pendiente', () => {
    const ui = readFileSync(join(process.cwd(), 'src/admin/views/Results.tsx'), 'utf8');
    // Aprobar/reenviar no promete entrega si notified no es true.
    expect(ui).toContain("res?.notified === true");
    expect(ui).toContain('el aviso NO se pudo enviar a la paciente');
    expect(ui).toContain("toastAviso('Resultado aprobado'");
    expect(ui).toContain("toastAviso('Acceso nuevo generado'");
    // Recorte honesto + búsqueda/filtro solo sobre lo cargado.
    expect(ui).toContain('data?.truncated === true');
    expect(ui).toContain('solo revisan estos');
    expect(ui).toContain('Buscar en los resultados cargados');
    expect(ui).toContain('Filtrar por estado');
    // Badge de antigüedad del pendiente.
    expect(ui).toContain('edadPendiente(r)');
    expect(ui).toContain('Pendiente hace');
  });

  it('notified=false si el aviso no sale y notified_at no hereda la liga anterior', async () => {
    const ctx = await setup();
    const up = await upload(ctx, ctx.cookies.doctor, {
      filename: 'Papanicolaou María José Hernández López.pdf',
    });
    const { result } = await up.json() as { result: { id: string } };
    const failMail = async () => new Response(
      JSON.stringify({ message: 'boom' }), { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
    const okMail = async () => new Response(
      JSON.stringify({ id: 'email-1' }), { status: 200, headers: { 'Content-Type': 'application/json' } },
    );

    // Aprobar sin que salga el correo: aprobado pero NO avisado.
    ctx.fetchMock.mockImplementation(failMail);
    const approve = await post(ctx, `/api/admin/results/${result.id}/approve`, ctx.cookies.doctor);
    expect(approve.status).toBe(200);
    expect(await approve.json()).toMatchObject({ status: 'approved', notified: false });
    expect(ctx.db.one('SELECT notified_at FROM lab_results WHERE id=?', result.id)?.notified_at)
      .toBeNull();

    // Reenvío que sí sale: notified y fecha puesta.
    ctx.fetchMock.mockImplementation(okMail);
    const resendOk = await post(ctx, `/api/admin/results/${result.id}/resend`, ctx.cookies.doctor);
    expect(await resendOk.json()).toMatchObject({ notified: true });
    expect(ctx.db.one('SELECT notified_at FROM lab_results WHERE id=?', result.id)?.notified_at)
      .toBeTruthy();

    // Reenvío que falla: la liga anterior ya murió, así que el
    // notified_at viejo se limpia y la respuesta dice notified=false
    // (el toast del panel depende de esto, no del 200).
    ctx.fetchMock.mockImplementation(failMail);
    const resendBad = await post(ctx, `/api/admin/results/${result.id}/resend`, ctx.cookies.doctor);
    expect(resendBad.status).toBe(200);
    expect(await resendBad.json()).toMatchObject({ notified: false });
    expect(ctx.db.one('SELECT notified_at FROM lab_results WHERE id=?', result.id)?.notified_at)
      .toBeNull();
  });

  it('roles: recepción fuera, admin sube pero NO aprueba, sin sesión 401', async () => {
    const ctx = await setup();
    expect((await upload(ctx, ctx.cookies.recep)).status).toBe(403);
    expect((await ctx.app.request('/api/admin/results',
      { headers: { Cookie: ctx.cookies.recep } }, ctx.env)).status).toBe(403);
    expect((await ctx.app.request('/api/admin/results', {}, ctx.env)).status).toBe(401);

    const up = await upload(ctx, ctx.cookies.admin, {
      filename: 'Papanicolaou María José Hernández López.pdf',
    });
    const { result } = await up.json() as { result: { id: string } };
    const approve = await post(ctx, `/api/admin/results/${result.id}/approve`, ctx.cookies.admin);
    expect(approve.status).toBe(403); // aprueba la doctora, no administración
    expect(ctx.fetchMock).not.toHaveBeenCalled();
    // Defensa en profundidad: recepción tampoco pasa el RBAC mínimo,
    // aunque una ruta de resultados perdiera su requireRole.
    expect(rbacDenies('receptionist', 'GET', '/api/admin/results')).toBe(true);
    expect(rbacDenies('receptionist', 'POST', '/api/admin/results/x/approve')).toBe(true);
    expect(rbacDenies('doctor', 'GET', '/api/admin/results')).toBe(false);
    // La vista no ofrece a clinic_admin el botón que el servidor rechaza.
    const ui = readFileSync(join(process.cwd(), 'src/admin/views/Results.tsx'), 'utf8');
    expect(ui).toContain("const puedeAprobar = role === 'doctor' || role === 'superadmin'");
    expect(ui).toContain('Administración no puede aprobar resultados');
  });
});

describe('aprobación, acceso y descarga', () => {
  it('aprobar manda liga en fragmento + código; D1 solo guarda hashes y vence en 30 días', async () => {
    const ctx = await setup();
    const { id, token, code, emailText, emailTo } = await approvedResult(ctx);
    expect(emailTo).toEqual(['maria@example.com']);
    expect(emailText).toContain(`https://app.recepcionmedica.com/resultados#token=${token}`);
    expect(emailText).not.toContain('?token=');
    expect(emailText).not.toMatch(CLINICAL_VERDICT);

    const row = ctx.db.one(`SELECT * FROM lab_results WHERE id=?`, id);
    expect(row?.status).toBe('approved');
    expect(row?.approved_by_user_id).toBe('doctor-1');
    expect(row?.access_token_hash).toBe(await sha256hex(token));
    expect(row?.access_token_hash).not.toBe(token);
    expect(row?.access_code_hash)
      .toBe(await sha256hex(`${id}:${code}:${row?.access_token_hash}`));
    const days = (Date.parse(String(row?.token_expires_at)) - Date.now()) / 86400_000;
    expect(days).toBeGreaterThan(29);
    expect(days).toBeLessThan(31);
    expect(row?.notified_at).toBeTruthy();
  });

  it('token+código correctos descargan de R2; la respuesta no filtra clave ni paciente', async () => {
    const ctx = await setup();
    const { id, token, code } = await approvedResult(ctx);

    const access = await publicPost(ctx, '/api/results/access', { token, code });
    expect(access.status).toBe(200);
    const accessBody = await access.text();
    expect(JSON.parse(accessBody)).toMatchObject({ ok: true, contentType: 'application/pdf' });
    expect(accessBody).not.toContain('results/tenant-1');
    expect(accessBody).not.toContain('maria@example.com');

    const dl = await publicPost(ctx, '/api/results/download', { token, code });
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-type')).toContain('application/pdf');
    expect(dl.headers.get('cache-control')).toContain('no-store');
    expect(dl.headers.get('x-robots-tag')).toContain('noindex');
    // Nombre genérico: el archivo descargado no lleva nombre de la paciente.
    expect(dl.headers.get('content-disposition')).toContain('filename="resultado.pdf"');
    expect(new Uint8Array(await dl.arrayBuffer())).toEqual(PDF);

    const row = ctx.db.one(`SELECT viewed_at, download_count FROM lab_results WHERE id=?`, id);
    expect(row?.viewed_at).toBeTruthy();
    expect(row?.download_count).toBe(1);
    expect(ctx.db.one(
      `SELECT COUNT(*) AS n FROM lab_result_access_logs WHERE result_id=? AND action='download'`, id,
    )?.n).toBe(1);
  });

  it('código malo cuenta intentos y al quinto bloquea aunque luego acierte', async () => {
    const ctx = await setup();
    const { id, token, code } = await approvedResult(ctx);
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      const res = await publicPost(ctx, '/api/results/access', { token, code: wrong });
      expect(res.status).toBe(401);
    }
    const row = ctx.db.one(`SELECT locked_until FROM lab_results WHERE id=?`, id);
    expect(String(row?.locked_until) > new Date().toISOString()).toBe(true);
    const locked = await publicPost(ctx, '/api/results/download', { token, code });
    expect(locked.status).toBe(429);
    const logs = ctx.db.query(
      `SELECT action, COUNT(*) AS n FROM lab_result_access_logs WHERE result_id=? GROUP BY action`, id,
    );
    expect(Object.fromEntries(logs.map((l) => [l.action, l.n])))
      .toMatchObject({ failed_code: 4, locked: 1 });
  });

  it('liga vencida o revocada no abre; revocar borra los hashes', async () => {
    const ctx = await setup();
    const first = await approvedResult(ctx);
    ctx.db.raw.prepare(`UPDATE lab_results SET token_expires_at=? WHERE id=?`)
      .run(new Date(Date.now() - 1000).toISOString(), first.id);
    expect((await publicPost(ctx, '/api/results/access',
      { token: first.token, code: first.code })).status).toBe(410);

    const second = await approvedResult(ctx);
    const revoke = await post(ctx, `/api/admin/results/${second.id}/revoke`, ctx.cookies.doctor);
    expect(revoke.status).toBe(200);
    const row = ctx.db.one(`SELECT status, access_token_hash, access_code_hash FROM lab_results WHERE id=?`, second.id);
    expect(row).toMatchObject({ status: 'revoked', access_token_hash: null, access_code_hash: null });
    expect((await publicPost(ctx, '/api/results/download',
      { token: second.token, code: second.code })).status).toBe(410);
  });

  it('reenviar rota token y código: la liga anterior muere', async () => {
    const ctx = await setup();
    const first = await approvedResult(ctx);
    const resend = await post(ctx, `/api/admin/results/${first.id}/resend`, ctx.cookies.admin);
    expect(resend.status).toBe(200);
    const sent = JSON.parse(String(
      (ctx.fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body,
    )) as { text: string };
    const token2 = sent.text.match(/#token=([A-Za-z0-9_-]+)/)?.[1] ?? '';
    const code2 = sent.text.match(/Código: (\d{6})/)?.[1] ?? '';
    expect(token2).not.toBe(first.token);
    expect((await publicPost(ctx, '/api/results/access',
      { token: first.token, code: first.code })).status).toBe(410);
    expect((await publicPost(ctx, '/api/results/access',
      { token: token2, code: code2 })).status).toBe(200);
  });

  it('página pública: token solo del fragmento, noindex, sin datos del resultado', async () => {
    const ctx = await setup();
    const res = await ctx.app.request('/resultados', {}, ctx.env);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    const html = await res.text();
    expect(html).toContain('location.hash');
    expect(html).toContain('history.replaceState');
    expect(html).not.toContain('location.search');
    expect(html).toContain('/api/results/download');
    expect(html).toMatch(/no interpreta/i);
  });
});

describe('aislamiento entre consultorios', () => {
  it('otro tenant no lista, no aprueba ni empareja resultados ajenos', async () => {
    const ctx = await setup();
    const up = await upload(ctx, ctx.cookies.doctor, {
      filename: 'Papanicolaou María José Hernández López.pdf',
    });
    const { result } = await up.json() as { result: { id: string } };

    const list = await ctx.app.request('/api/admin/results',
      { headers: { Cookie: ctx.cookies.doctor2 } }, ctx.env);
    expect(list.status).toBe(200);
    expect(((await list.json()) as { results: unknown[] }).results).toHaveLength(0);

    const approve = await post(ctx, `/api/admin/results/${result.id}/approve`, ctx.cookies.doctor2);
    expect(approve.status).not.toBe(200);
    expect(ctx.fetchMock).not.toHaveBeenCalled();
    expect(ctx.db.one(`SELECT status FROM lab_results WHERE id=?`, result.id)?.status)
      .toBe('pending_approval');

    // Subir asignando paciente de otro tenant: 404, sin fila nueva.
    const cross = await upload(ctx, ctx.cookies.doctor, { fields: { patientId: 'pat-otra' } });
    expect(cross.status).toBe(404);
    expect(ctx.db.one(`SELECT COUNT(*) AS n FROM lab_results`)?.n).toBe(1);
  });

  it('la lista admin no expone hashes, clave R2 ni correos completos', async () => {
    const ctx = await setup();
    const { id, token } = await approvedResult(ctx);
    const res = await ctx.app.request('/api/admin/results',
      { headers: { Cookie: ctx.cookies.doctor } }, ctx.env);
    const body = await res.text();
    expect(body).toContain(id);
    expect(body).not.toContain(token);
    expect(body).not.toContain('access_token_hash');
    expect(body).not.toContain('results/tenant-1');
    expect(body).not.toContain('maria@example.com');
  });
});

describe('recordatorio a los 3 días', () => {
  it('un solo recordatorio sin liga ni código nuevos; visto o reciente no se recuerda', async () => {
    const ctx = await setup();
    const seed = (id: string, notifiedDaysAgo: number, viewed: boolean) => {
      ctx.db.raw.prepare(
        `INSERT INTO lab_results
           (id, tenant_id, patient_id, original_filename, content_type, size_bytes, sha256,
            r2_key, status, match_status, access_token_hash, access_code_hash,
            token_expires_at, notified_at, viewed_at)
         VALUES (?, 'tenant-1', 'pat-maria', 'x.pdf', 'application/pdf', 10, 'h',
            ?, 'approved', 'exact', ?, 'ch', ?, ?, ?)`,
      ).run(
        id, `results/tenant-1/${id}.pdf`, `th-${id}`,
        new Date(Date.now() + 20 * 86400_000).toISOString(),
        new Date(Date.now() - notifiedDaysAgo * 86400_000).toISOString(),
        viewed ? new Date().toISOString() : null,
      );
    };
    seed('res-viejo', 4, false);
    seed('res-visto', 4, true);
    seed('res-reciente', 1, false);

    const first = await processResultReminders(ctx.env as never);
    expect(first.sent).toBe(1);
    expect(ctx.fetchMock).toHaveBeenCalledTimes(1);
    const sent = JSON.parse(String(
      (ctx.fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body,
    )) as { text: string };
    expect(sent.text).not.toContain('#token=');
    expect(sent.text).not.toMatch(/Código: \d{6}/);
    expect(sent.text).not.toMatch(CLINICAL_VERDICT);
    expect(ctx.db.one(`SELECT reminder_sent_at FROM lab_results WHERE id='res-viejo'`)
      ?.reminder_sent_at).toBeTruthy();

    // Segunda corrida del cron: no duplica.
    const second = await processResultReminders(ctx.env as never);
    expect(second.sent).toBe(0);
    expect(ctx.fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('aviso de duplicado por huella y confirmaciones en tarjeta', () => {
  it('duplicate sha256: avisa sin bloquear; otro tenant y archivo distinto no avisan', async () => {
    const ctx = await setup();
    const nombre = 'Papanicolaou María José Hernández López.pdf';
    const primera = await upload(ctx, ctx.cookies.doctor, { filename: nombre });
    expect(primera.status).toBe(201);
    expect((await primera.json() as { result: { duplicateSha256: unknown } }).result.duplicateSha256)
      .toBeNull();

    // Mismo archivo otra vez: se sube igual (201) pero con aviso.
    const segunda = await upload(ctx, ctx.cookies.doctor, { filename: nombre });
    expect(segunda.status).toBe(201);
    const dup = (await segunda.json() as {
      result: { duplicateSha256: { count: number; existingStatus: string; existingCreatedAt: string } };
    }).result.duplicateSha256;
    expect(dup.count).toBe(1);
    expect(dup.existingStatus).toBe('pending_approval');
    expect(dup.existingCreatedAt).toBeTruthy();
    expect(ctx.db.one(`SELECT COUNT(*) AS n FROM lab_results`)?.n).toBe(2);

    // Archivo distinto: sin aviso. Mismo archivo en OTRO consultorio:
    // sin aviso (la huella no se cruza entre tenants).
    const distinto = await upload(ctx, ctx.cookies.doctor, {
      filename: nombre,
      bytes: new TextEncoder().encode('%PDF-1.4 otro resultado sintetico'),
    });
    expect((await distinto.json() as { result: { duplicateSha256: unknown } }).result.duplicateSha256)
      .toBeNull();
    const otroTenant = await upload(ctx, ctx.cookies.doctor2, { filename: 'resultado.pdf' });
    expect(otroTenant.status).toBe(201);
    expect((await otroTenant.json() as { result: { duplicateSha256: unknown } }).result.duplicateSha256)
      .toBeNull();
  });

  it('duplicate sha256: revocado no cuenta (volver a subirlo es el flujo esperado)', async () => {
    const ctx = await setup();
    const { id } = await approvedResult(ctx);
    expect((await post(ctx, `/api/admin/results/${id}/revoke`, ctx.cookies.doctor)).status).toBe(200);
    const reSubida = await upload(ctx, ctx.cookies.doctor, {
      filename: 'Papanicolaou María José Hernández López.pdf',
    });
    expect(reSubida.status).toBe(201);
    expect((await reSubida.json() as { result: { duplicateSha256: unknown } }).result.duplicateSha256)
      .toBeNull();
  });

  it('UI: confirmaciones en la tarjeta (sin diálogo nativo), texto duplicado fuera, aviso duplicado', () => {
    const ui = readFileSync(join(process.cwd(), 'src/admin/views/Results.tsx'), 'utf8');
    expect(ui).not.toContain('window.confirm');
    // Las 4 acciones confirman dentro de la tarjeta, junto a su botón.
    expect(ui).toContain("panelConfirmacion(r, ['match'])");
    expect(ui).toContain("panelConfirmacion(r, ['approve'])");
    expect(ui).toContain("panelConfirmacion(r, ['resend', 'revoke'])");
    expect(ui).toContain('Sí, es esta paciente');
    expect(ui).toContain('Sí, aprobar envío');
    expect(ui).toContain('Sí, reenviar aviso');
    expect(ui).toContain('Sí, revocar acceso');
    expect(ui).toContain('¿Ya revisaste la vista previa?');
    // Texto duplicado fuera: una sola frase para administración.
    expect(ui).not.toContain('Administración no puede abrir el archivo.');
    expect(ui).toContain('Administración no puede aprobar resultados');
    // Aviso de duplicado por huella: persistente tras subir + badge.
    expect(ui).toContain('duplicateSha256');
    expect(ui).toContain('huella SHA-256 idéntica');
    expect(ui).toContain('Posible duplicado (misma huella)');
    expect(ui).toContain('uploadWarning');
  });

  it('página pública de resultados: botón deshabilitado contra doble-submit', async () => {
    const ctx = await setup();
    const res = await ctx.app.request('/resultados', {}, ctx.env);
    const html = await res.text();
    expect(html).toContain('<button id="b" type="submit">Ver mi resultado</button>');
    expect(html).toContain('button:disabled');
    expect(html).toContain('if(b.disabled)return');
    // Se deshabilita ANTES del fetch y solo se rehabilita si falla
    // (con éxito ya hay liga «Abrir archivo»; reenviar quemaría otra
    // descarga del cupo).
    expect(html.indexOf('b.disabled=true')).toBeGreaterThan(-1);
    expect(html.indexOf('b.disabled=true')).toBeLessThan(html.indexOf("fetch('/api/results/download'"));
    expect(html).toContain('catch(err){b.disabled=false;');
  });
});
