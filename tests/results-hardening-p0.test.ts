/**
 * Hardening P0 del portal de resultados (2026-12-17):
 * vista previa solo doctora antes de aprobar, liga/código separados
 * por canal cuando ambos son utilizables (con fallback honesto),
 * límite de descargas por liga + ventana corta, borrado de R2 al
 * revocar/vencer con reintento de cron, y metadatos de imagen fuera
 * antes de guardar. D1 real en memoria (migraciones 0001-0005, mismo
 * patrón que results-portal.test.ts) y R2 falso. Sin red real.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono } from 'hono';
import { requireSameOrigin } from '../worker/auth/middleware';
import { sha256hex } from '../worker/lib/db';
import type { AppEnv } from '../worker/lib/types';
import {
  cleanupExpiredLabResults,
  RESULT_DOWNLOAD_BURST_LIMIT,
  RESULT_DOWNLOAD_LIMIT,
  resultCodeNoticeText,
  resultLinkNoticeText,
  resultNoticeText,
  resultsAccess,
  resultsAdminRouter,
  resultsDownload,
  stripResultFileMetadata,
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

const PDF = new TextEncoder().encode('%PDF-1.4 resultado sintetico de prueba');
const PSID_DUAL = 'psid-dual-1234567890';
const PSID_FUERA = 'psid-fuera-1234567890';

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
       VALUES (?, ?, ?, ?, ?)`,
    );
    patient.run('pat-maria', 'tenant-1', 'María José Hernández López', 'maria@example.com', null);
    patient.run('pat-dual', 'tenant-1', 'Lucía Fernanda Ríos Mora', 'dual@example.com', PSID_DUAL);
    patient.run('pat-fuera', 'tenant-1', 'Valeria Sofía Campos León', 'fuera@example.com', PSID_FUERA);
    // Último entrante: dual dentro de la ventana 24 h, fuera no.
    const conv = this.raw.prepare(
      `INSERT INTO conversations (id, tenant_id, channel, external_id) VALUES (?, 'tenant-1', 'messenger', ?)`,
    );
    conv.run('conv-dual', PSID_DUAL);
    conv.run('conv-fuera', PSID_FUERA);
    const msg = this.raw.prepare(
      `INSERT INTO messages (id, tenant_id, conversation_id, channel, direction, sender_type, body, created_at)
       VALUES (?, 'tenant-1', ?, 'messenger', 'inbound', 'patient', 'hola', ?)`,
    );
    msg.run('msg-dual', 'conv-dual', new Date(Date.now() - 60_000).toISOString());
    msg.run('msg-fuera', 'conv-fuera', new Date(Date.now() - 48 * 3600_000).toISOString());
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
  failDelete = false;
  async put(key: string, bytes: Uint8Array, opts?: unknown) {
    this.objects.set(key, { bytes: new Uint8Array(bytes), opts });
    return { key };
  }
  async get(key: string) {
    const obj = this.objects.get(key);
    if (!obj) return null;
    return { body: new Response(obj.bytes as BodyInit).body, size: obj.bytes.length };
  }
  async delete(key: string) {
    if (this.failDelete) throw new Error('R2 no disponible');
    this.objects.delete(key);
  }
}

interface Call { url: string; body: Row }
async function setup(opts: { failEmail?: boolean; failMessenger?: boolean } = {}) {
  const db = new RealD1();
  const media = new FakeR2();
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Row;
    calls.push({ url: String(url), body });
    if (String(url).includes('graph.facebook.com')) {
      return opts.failMessenger
        ? new Response(JSON.stringify({ error: { message: 'boom', code: 1 } }), { status: 500 })
        : new Response(JSON.stringify({ message_id: 'mid.1' }), { status: 200 });
    }
    return opts.failEmail
      ? new Response(JSON.stringify({ name: 'validation_error' }), { status: 500 })
      : new Response(JSON.stringify({ id: 'email-1' }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  const app = new Hono<AppEnv>();
  app.use('/api/admin/*', requireSameOrigin);
  app.route('/api/admin/results', resultsAdminRouter);
  app.post('/api/results/access', resultsAccess);
  app.post('/api/results/download', resultsDownload);
  const env = {
    DB: db as unknown as D1Database,
    MEDIA: media as unknown as R2Bucket,
    APP_ENV: 'production', DEMO_MODE: 'false', TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://app.recepcionmedica.com',
    RESEND_API_KEY: 'test-key',
    RESEND_FROM_EMAIL: 'Recepcion Medica <avisos@citas.recepcionmedica.com>',
    META_PAGE_ACCESS_TOKEN: 'test-page-token',
    SESSION_SECRET: 'secreto-sesion-de-prueba-hardening',
  } as AppEnv['Bindings'];
  const cookies = {
    doctor: await db.session('doctor-1', 'tenant-1', 'session-doctor-12345678901234567890'),
    admin: await db.session('admin-1', 'tenant-1', 'session-admin-123456789012345678901'),
    recep: await db.session('recep-1', 'tenant-1', 'session-recep-123456789012345678901'),
    doctor2: await db.session('doctor-2', 'tenant-2', 'session-doctor2-1234567890123456789'),
  };
  return { db, media, app, env, calls, cookies };
}
type Ctx = Awaited<ReturnType<typeof setup>>;

const emails = (ctx: Ctx) => ctx.calls.filter((c) => c.url.includes('resend'));
const messengers = (ctx: Ctx) => ctx.calls.filter((c) => c.url.includes('graph.facebook'));
const mailText = (c: Call) => String(c.body.text ?? '');
const msgText = (c: Call) => String((c.body.message as Row | undefined)?.text ?? '');
const allTexts = (ctx: Ctx) => [...emails(ctx).map(mailText), ...messengers(ctx).map(msgText)];
const findToken = (ctx: Ctx) => allTexts(ctx).join('\n').match(/#token=([A-Za-z0-9_-]+)/)?.[1] ?? '';
const findCode = (ctx: Ctx) => allTexts(ctx).join('\n').match(/Código: (\d{6})/)?.[1] ?? '';

function upload(ctx: Ctx, cookie: string, patientId = 'pat-maria',
  opts: { filename?: string; bytes?: Uint8Array; type?: string } = {}) {
  const form = new FormData();
  form.append('file', new File([opts.bytes ?? PDF], opts.filename ?? 'resultado.pdf',
    { type: opts.type ?? 'application/pdf' }));
  if (patientId) form.append('patientId', patientId);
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
const get = (ctx: Ctx, path: string, cookie?: string) =>
  ctx.app.request(path, { headers: cookie ? { Cookie: cookie } : {} }, ctx.env);
const publicPost = (ctx: Ctx, path: string, body: unknown) =>
  ctx.app.request(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, ctx.env);

async function approved(ctx: Ctx, patientId = 'pat-maria') {
  const up = await upload(ctx, ctx.cookies.doctor, patientId);
  expect(up.status).toBe(201);
  const { result } = await up.json() as { result: { id: string } };
  const res = await post(ctx, `/api/admin/results/${result.id}/approve`, ctx.cookies.doctor);
  expect(res.status).toBe(200);
  const body = await res.json() as Row;
  return { id: result.id, body, token: findToken(ctx), code: findCode(ctx) };
}

// JPG sintético con segmentos: APP0/APP14 se quedan, APP1/COM fuera.
const seg = (marker: number, payload: number[]) => {
  const len = payload.length + 2;
  return [0xff, marker, (len >> 8) & 0xff, len & 0xff, ...payload];
};
const ascii = (s: string) => [...new TextEncoder().encode(s)];
function jpegConExif(): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    ...seg(0xe0, ascii('JFIF\0')),
    ...seg(0xe1, ascii('Exif\0\0GPS-19.4326,-99.1332')),
    ...seg(0xfe, ascii('comentario privado')),
    ...seg(0xee, ascii('Adobe')),
    ...seg(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]),
    ...seg(0xda, [1, 1, 0, 0, 63, 0]),
    0x11, 0xff, 0x00, 0x22, 0xff, 0xd9,
  ]);
}
const chunk = (type: string, payload: number[]) => {
  const len = payload.length;
  return [(len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff,
    ...ascii(type), ...payload, 0, 0, 0, 0];
};
function pngConTexto(): Uint8Array {
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]),
    ...chunk('tEXt', ascii('Author\0Laboratorio Secreto')),
    ...chunk('eXIf', ascii('GPS-data')),
    ...chunk('tIME', [0x07, 0xe8, 1, 1, 0, 0, 0]),
    ...chunk('IDAT', [0x78, 0x9c, 1, 2, 3]),
    ...chunk('IEND', []),
    ...ascii('basura-tras-iend'),
  ]);
}
const asText = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

describe('metadatos de archivo', () => {
  it('JPG: EXIF/COM fuera, APP0/APP14 y escaneo intactos; PNG: texto/EXIF/tiempo fuera', () => {
    const jpg = stripResultFileMetadata(jpegConExif(), 'image/jpeg');
    expect(jpg).not.toBeNull();
    expect(asText(jpg!)).not.toContain('Exif');
    expect(asText(jpg!)).not.toContain('GPS');
    expect(asText(jpg!)).not.toContain('comentario privado');
    expect(asText(jpg!)).toContain('JFIF');
    expect(asText(jpg!)).toContain('Adobe');
    expect([...jpg!.subarray(-6)]).toEqual([0x11, 0xff, 0x00, 0x22, 0xff, 0xd9]);

    const png = stripResultFileMetadata(pngConTexto(), 'image/png');
    expect(png).not.toBeNull();
    expect(asText(png!)).not.toContain('Laboratorio Secreto');
    expect(asText(png!)).not.toContain('GPS-data');
    expect(asText(png!)).not.toContain('basura-tras-iend');
    expect(asText(png!)).toContain('IHDR');
    expect(asText(png!)).toContain('IDAT');
    expect(asText(png!)).toContain('IEND');

    // Estructura irreconocible: fail-closed (null), nunca guardar crudo.
    expect(stripResultFileMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1]), 'image/jpeg')).toBeNull();
    expect(stripResultFileMetadata(pngConTexto().subarray(0, 40), 'image/png')).toBeNull();
    // PDF tal cual (metadata interna no se toca en este P0).
    expect(stripResultFileMetadata(PDF, 'application/pdf')).toEqual(PDF);
  });

  it('subida JPG guarda la versión limpia: R2, tamaño y huella de esa versión', async () => {
    const ctx = await setup();
    const res = await upload(ctx, ctx.cookies.doctor, 'pat-maria',
      { filename: 'estudio.jpg', bytes: jpegConExif(), type: 'image/jpeg' });
    expect(res.status).toBe(201);
    const { result } = await res.json() as { result: { id: string } };
    const row = ctx.db.one('SELECT * FROM lab_results WHERE id=?', result.id);
    const stored = ctx.media.objects.get(String(row?.r2_key));
    expect(stored).toBeTruthy();
    expect(asText(stored!.bytes)).not.toContain('Exif');
    expect(row?.size_bytes).toBe(stored!.bytes.length);
    expect(row?.sha256).toBe(await sha256hex(stored!.bytes));
    const opts = stored!.opts as { httpMetadata: Row; customMetadata: Row };
    expect(opts.httpMetadata.contentDisposition).toContain('filename="resultado.jpg"');
    expect(opts.httpMetadata.cacheControl).toContain('no-store');
    expect(Object.keys(opts.customMetadata).sort()).toEqual(['resultId', 'tenantId']);

    // JPG dañado (magic ok, estructura no): 415 sin fila ni objeto nuevo.
    const bad = await upload(ctx, ctx.cookies.doctor, 'pat-maria',
      { filename: 'malo.jpg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1]), type: 'image/jpeg' });
    expect(bad.status).toBe(415);
    expect(ctx.db.one('SELECT COUNT(*) AS n FROM lab_results')?.n).toBe(1);
    expect(ctx.media.objects.size).toBe(1);
  });
});

describe('vista previa de la doctora antes de aprobar', () => {
  it('solo doctora, solo pendiente, tenant-scoped, genérica y auditada', async () => {
    const ctx = await setup();
    const up = await upload(ctx, ctx.cookies.admin);
    const { result } = await up.json() as { result: { id: string } };
    const path = `/api/admin/results/${result.id}/file`;

    expect((await get(ctx, path)).status).toBe(401);
    expect((await get(ctx, path, ctx.cookies.admin)).status).toBe(403);
    expect((await get(ctx, path, ctx.cookies.recep)).status).toBe(403);
    expect((await get(ctx, path, ctx.cookies.doctor2)).status).toBe(404);

    const preview = await get(ctx, path, ctx.cookies.doctor);
    expect(preview.status).toBe(200);
    expect(preview.headers.get('cache-control')).toContain('no-store');
    expect(preview.headers.get('x-robots-tag')).toContain('noindex');
    expect(preview.headers.get('content-disposition')).toContain('filename="resultado.pdf"');
    expect(new Uint8Array(await preview.arrayBuffer())).toEqual(PDF);
    expect(ctx.db.one(
      `SELECT COUNT(*) AS n FROM audit_logs WHERE action='result.previewed' AND entity_id=?`, result.id,
    )?.n).toBe(1);
    // La vista previa no avisa ni marca visto/descargado de la paciente.
    expect(ctx.calls).toHaveLength(0);
    expect(ctx.db.one('SELECT viewed_at, download_count FROM lab_results WHERE id=?', result.id))
      .toMatchObject({ viewed_at: null, download_count: 0 });

    // Aprobado: la vista previa se cierra (la paciente usa su liga).
    await post(ctx, `/api/admin/results/${result.id}/approve`, ctx.cookies.doctor);
    expect((await get(ctx, path, ctx.cookies.doctor)).status).toBe(409);

    // La UI solo ofrece el botón a quien puede aprobar.
    const ui = readFileSync(join(process.cwd(), 'src/admin/views/Results.tsx'), 'utf8');
    expect(ui).toContain('Vista previa del archivo');
    expect(ui).toContain('puedeAprobar && !r.fileDeleted');
    expect(ui).toContain('previewUrl(r, role)');
  });
});

describe('separación liga/código por canal', () => {
  it('textos separados no se cruzan; el combinado anuncia el límite', () => {
    const link = 'https://app.recepcionmedica.com/resultados#token=abc123';
    expect(resultLinkNoticeText(link)).toContain('#token=abc123');
    expect(resultLinkNoticeText(link)).not.toMatch(/Código: \d{6}/);
    expect(resultCodeNoticeText('123456')).toContain('Código: 123456');
    expect(resultCodeNoticeText('123456')).not.toContain('#token=');
    expect(resultNoticeText(link, '123456')).toMatch(new RegExp(`${RESULT_DOWNLOAD_LIMIT} descargas`));
  });

  it('correo + Messenger en ventana: liga por correo, código por Messenger', async () => {
    const ctx = await setup();
    const { body, token, code } = await approved(ctx, 'pat-dual');
    expect(body).toMatchObject({ notified: true, channelSplit: true, deliveryFallback: false });
    expect(emails(ctx)).toHaveLength(1);
    expect(messengers(ctx)).toHaveLength(1);
    expect(mailText(emails(ctx)[0])).toContain(`#token=${token}`);
    expect(mailText(emails(ctx)[0])).not.toContain(`Código: ${code}`);
    expect(msgText(messengers(ctx)[0])).toContain(`Código: ${code}`);
    expect(msgText(messengers(ctx)[0])).not.toContain('#token=');
    const auditRow = ctx.db.one(
      `SELECT metadata_json FROM audit_logs WHERE action='result.approved' ORDER BY created_at DESC LIMIT 1`);
    expect(String(auditRow?.metadata_json)).toContain('"channel_split":true');
    // Juntos sí abren.
    expect((await publicPost(ctx, '/api/results/download', { token, code })).status).toBe(200);
  });

  it('Messenger fuera de ventana: no se separa, combinado por correo', async () => {
    const ctx = await setup();
    const { body, token, code } = await approved(ctx, 'pat-fuera');
    expect(body).toMatchObject({ notified: true, channelSplit: false });
    expect(messengers(ctx)).toHaveLength(0); // skipped_window sin salir a Graph
    expect(mailText(emails(ctx)[0])).toContain(`#token=${token}`);
    expect(mailText(emails(ctx)[0])).toContain(`Código: ${code}`);
    expect((await publicPost(ctx, '/api/results/download', { token, code })).status).toBe(200);
  });

  it('si Messenger falla tras la liga, el código se rescata por correo', async () => {
    const ctx = await setup({ failMessenger: true });
    const { body, token, code } = await approved(ctx, 'pat-dual');
    expect(body).toMatchObject({ notified: true, channelSplit: false, deliveryFallback: true });
    expect(emails(ctx)).toHaveLength(2);
    expect(mailText(emails(ctx)[0])).toContain(`#token=${token}`);
    expect(mailText(emails(ctx)[1])).toContain(`Código: ${code}`);
    expect(mailText(emails(ctx)[1])).not.toContain('#token=');
    expect((await publicPost(ctx, '/api/results/download', { token, code })).status).toBe(200);
  });

  it('si el correo falla, aviso combinado por Messenger', async () => {
    const ctx = await setup({ failEmail: true });
    const { body, token, code } = await approved(ctx, 'pat-dual');
    expect(body).toMatchObject({ notified: true, channelSplit: false, deliveryFallback: true });
    expect(messengers(ctx)).toHaveLength(1);
    expect(msgText(messengers(ctx)[0])).toContain(`#token=${token}`);
    expect(msgText(messengers(ctx)[0])).toContain(`Código: ${code}`);
    expect((await publicPost(ctx, '/api/results/download', { token, code })).status).toBe(200);
  });
});

describe('límite de descargas y ventana corta', () => {
  it('máx. 5 por liga; reenviar emite liga nueva y reinicia el contador', async () => {
    const ctx = await setup();
    const { id, token, code } = await approved(ctx);
    ctx.db.raw.prepare('UPDATE lab_results SET download_count=? WHERE id=?')
      .run(RESULT_DOWNLOAD_LIMIT - 1, id);
    expect((await publicPost(ctx, '/api/results/download', { token, code })).status).toBe(200);
    const access = await publicPost(ctx, '/api/results/access', { token, code });
    expect(access.status).toBe(429);
    expect((await access.json() as Row).code).toBe('download_limit');
    expect((await publicPost(ctx, '/api/results/download', { token, code })).status).toBe(429);
    expect(ctx.db.one('SELECT download_count FROM lab_results WHERE id=?', id)?.download_count)
      .toBe(RESULT_DOWNLOAD_LIMIT);

    const before = ctx.calls.length;
    const resend = await post(ctx, `/api/admin/results/${id}/resend`, ctx.cookies.admin);
    expect(resend.status).toBe(200);
    expect(ctx.calls.length).toBeGreaterThan(before);
    const resentTexts = ctx.calls.slice(before).map((c) => mailText(c) || msgText(c)).join('\n');
    const token2 = resentTexts.match(/#token=([A-Za-z0-9_-]+)/)?.[1] ?? '';
    const code2 = resentTexts.match(/Código: (\d{6})/)?.[1] ?? '';
    expect(token2).not.toBe(token);
    expect(ctx.db.one('SELECT download_count FROM lab_results WHERE id=?', id)?.download_count).toBe(0);
    expect((await publicPost(ctx, '/api/results/download', { token: token2, code: code2 })).status).toBe(200);
  });

  it('reclamo atómico: dos descargas concurrentes por el último cupo, solo una pasa', async () => {
    const ctx = await setup();
    const { id, token, code } = await approved(ctx);
    ctx.db.raw.prepare('UPDATE lab_results SET download_count=? WHERE id=?')
      .run(RESULT_DOWNLOAD_LIMIT - 1, id);
    const [a, b] = await Promise.all([
      publicPost(ctx, '/api/results/download', { token, code }),
      publicPost(ctx, '/api/results/download', { token, code }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 429]);
    expect(ctx.db.one('SELECT download_count FROM lab_results WHERE id=?', id)?.download_count)
      .toBe(RESULT_DOWNLOAD_LIMIT);
  });

  it('ventana corta: 3 descargas en 15 min bloquean la siguiente sin gastar cupo', async () => {
    const ctx = await setup();
    const { id, token, code } = await approved(ctx);
    const log = ctx.db.raw.prepare(
      `INSERT INTO lab_result_access_logs (id, tenant_id, result_id, action, ip_hash, created_at)
       VALUES (?, 'tenant-1', ?, 'download', 'h', ?)`,
    );
    for (let i = 0; i < RESULT_DOWNLOAD_BURST_LIMIT; i++) {
      log.run(`burst-${i}`, id, new Date(Date.now() - 60_000).toISOString());
    }
    const blocked = await publicPost(ctx, '/api/results/download', { token, code });
    expect(blocked.status).toBe(429);
    expect((await blocked.json() as Row).code).toBe('download_rate_limited');
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(ctx.db.one('SELECT download_count FROM lab_results WHERE id=?', id)?.download_count).toBe(0);

    ctx.db.raw.prepare(`UPDATE lab_result_access_logs SET created_at=? WHERE result_id=?`)
      .run(new Date(Date.now() - 16 * 60_000).toISOString(), id);
    expect((await publicPost(ctx, '/api/results/download', { token, code })).status).toBe(200);
  });
});

describe('borrado de R2 al revocar/vencer', () => {
  it('revocar borra el objeto, marca la fila y ya no se puede reenviar', async () => {
    const ctx = await setup();
    const { id, token, code } = await approved(ctx);
    const revoke = await post(ctx, `/api/admin/results/${id}/revoke`, ctx.cookies.doctor);
    expect(revoke.status).toBe(200);
    expect(await revoke.json()).toMatchObject({ ok: true, status: 'revoked', fileDeleted: true });
    expect(ctx.media.objects.size).toBe(0);
    const row = ctx.db.one('SELECT status, r2_key FROM lab_results WHERE id=?', id);
    expect(row?.status).toBe('revoked');
    expect(String(row?.r2_key)).toMatch(/^deleted:results\/tenant-1\//);
    expect((await publicPost(ctx, '/api/results/download', { token, code })).status).toBe(410);
    expect((await post(ctx, `/api/admin/results/${id}/resend`, ctx.cookies.doctor)).status).toBe(409);

    const list = await get(ctx, '/api/admin/results', ctx.cookies.doctor);
    const body = await list.text();
    expect(body).toContain('"fileDeleted":true');
    expect(body).not.toContain('deleted:results');
    expect(body).not.toContain(token);
  });

  it('si R2 falla al revocar, el acceso muere igual y el cron reintenta el borrado', async () => {
    const ctx = await setup();
    const { id, token, code } = await approved(ctx);
    ctx.media.failDelete = true;
    const revoke = await post(ctx, `/api/admin/results/${id}/revoke`, ctx.cookies.doctor);
    expect(await revoke.json()).toMatchObject({ ok: true, fileDeleted: false });
    expect(ctx.media.objects.size).toBe(1);
    expect((await publicPost(ctx, '/api/results/download', { token, code })).status).toBe(410);

    ctx.media.failDelete = false;
    expect(await cleanupExpiredLabResults(ctx.env as never)).toEqual({ deleted: 1, failed: 0 });
    expect(ctx.media.objects.size).toBe(0);
    expect(String(ctx.db.one('SELECT r2_key FROM lab_results WHERE id=?', id)?.r2_key))
      .toMatch(/^deleted:/);
    expect(await cleanupExpiredLabResults(ctx.env as never)).toEqual({ deleted: 0, failed: 0 });
  });

  it('vencida la liga, el barrido borra R2 y distingue vencido de revocado', async () => {
    const ctx = await setup();
    const { id, token, code } = await approved(ctx);
    const pending = await upload(ctx, ctx.cookies.doctor, 'pat-dual');
    const { result: pendingResult } = await pending.json() as { result: { id: string } };
    ctx.db.raw.prepare('UPDATE lab_results SET token_expires_at=? WHERE id=?')
      .run(new Date(Date.now() - 1000).toISOString(), id);

    expect(await cleanupExpiredLabResults(ctx.env as never)).toEqual({ deleted: 1, failed: 0 });
    const row = ctx.db.one('SELECT * FROM lab_results WHERE id=?', id);
    expect(row).toMatchObject({ status: 'revoked', access_token_hash: null, access_code_hash: null });
    expect(row?.token_expires_at).toBeTruthy(); // vencido, no revocado a mano
    expect(String(row?.r2_key)).toMatch(/^deleted:/);
    expect(ctx.media.objects.size).toBe(1); // queda solo el pendiente
    expect(ctx.db.one('SELECT status FROM lab_results WHERE id=?', pendingResult.id)?.status)
      .toBe('pending_approval');
    expect(ctx.db.one(
      `SELECT COUNT(*) AS n FROM audit_logs WHERE action='result.expired_file_deleted' AND entity_id=?`, id,
    )?.n).toBe(1);
    expect((await publicPost(ctx, '/api/results/download', { token, code })).status).toBe(410);
    expect((await post(ctx, `/api/admin/results/${id}/resend`, ctx.cookies.doctor)).status).toBe(409);
    expect(await cleanupExpiredLabResults(ctx.env as never)).toEqual({ deleted: 0, failed: 0 });

    // El cron del Worker sí llama al barrido (rama independiente).
    const cron = readFileSync(join(process.cwd(), 'worker/integrations/cron.ts'), 'utf8');
    expect(cron).toContain('cleanupExpiredLabResults(env)');
  });

  it('lista admin: metadatos seguros sin clave R2 ni token', async () => {
    const ctx = await setup();
    const { id, token } = await approved(ctx);
    const list = await get(ctx, '/api/admin/results', ctx.cookies.doctor);
    const { results } = await list.json() as { results: Row[] };
    const item = results.find((r) => r.id === id);
    expect(item).toMatchObject({
      fileDeleted: false, downloadLimit: RESULT_DOWNLOAD_LIMIT,
      downloadsRemaining: RESULT_DOWNLOAD_LIMIT,
    });
    expect(String(item?.sha256Short)).toHaveLength(12);
    expect(JSON.stringify(item)).not.toContain(token);
    expect(JSON.stringify(item)).not.toContain('results/tenant-1');
  });
});
