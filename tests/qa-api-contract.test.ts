// QA cierre — contrato front↔worker por MÉTODO + ruta, no por substring.
//
// La versión anterior buscaba fragmentos ('/appointments', 'pause-ai') en el
// texto: un comentario, una ruta con el método equivocado o un prefijo
// parecido la dejaban verde (falso positivo), y su regex de una línea para
// notifyChannelSchema daba rojo con el schema multilínea real (falso
// negativo). Aquí:
//  1. Se extraen las rutas reales de worker/routes/*.ts (router.método en
//     inicio de línea) con el prefijo de montaje de worker/index.ts y se
//     comparan como SET EXACTO contra el contrato: ni falta ni sobra
//     (una ruta WhatsApp nueva, p. ej., rompe el set).
//  2. Se extraen TODAS las llamadas apiGet/apiPost/... de src/** (api.ts y
//     vistas, incluido googlePath('…') de System y el CSV por navegación) y
//     cada una debe existir en el worker con ese método; además el set del
//     front debe cubrir todo el worker salvo el callback OAuth (vuelta
//     top-level de Google), el webhook de Messenger (lo llama Meta) y
//     mark-read (alternativa explícita; la UI limpia vía GET messages).
//     Una llamada que el extractor no sepa parsear también rompe: nada de
//     verde por omisión.
//  3. Conductual con SQLite real (migraciones del repo): settings.site
//     valida en servidor doctorPhotoUrl/messengerUrl/mapUrl (+ alias
//     snake_case) sin persistir lo inválido, y conversaciones limpia
//     unread al abrir el hilo (GET messages) y con POST mark-read.
// Datos 100% ficticios, sin red.
import { Hono } from 'hono';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { requireSameOrigin } from '../worker/auth/middleware';
import { hashSessionToken } from '../worker/auth/session';
import type { AppEnv, Env } from '../worker/lib/types';
import { adminRouter } from '../worker/routes/admin';

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

/* ------------------------------------------------------------------ */
/* 1. Rutas reales del worker (método + ruta montada)                  */
/* ------------------------------------------------------------------ */

function workerRoutes(): string[] {
  const index = read('worker/index.ts');
  // router -> archivo, según los imports de index.ts
  const fileOf = new Map<string, string>();
  for (const m of index.matchAll(/import\s*\{\s*(\w+Router)\s*\}\s*from\s*'\.\/routes\/(\w+)';/g)) {
    fileOf.set(m[1], m[2]);
  }
  // router -> prefijo de montaje, según app.route(...)
  const prefixOf = new Map<string, string>();
  for (const m of index.matchAll(/app\.route\(\s*'([^']+)'\s*,\s*(\w+Router)\s*\)/g)) {
    prefixOf.set(m[2], m[1]);
  }
  expect([...fileOf.keys()].sort(), 'routers importados en worker/index.ts')
    .toEqual([...prefixOf.keys()].sort());

  const routes: string[] = [];
  for (const [router, prefix] of prefixOf) {
    const src = read(`worker/routes/${fileOf.get(router)}.ts`);
    // Solo declaraciones reales al inicio de línea: un comentario que
    // mencione la ruta no cuenta como ruta.
    for (const m of src.matchAll(/^\s*(\w+Router)\.(get|post|put|patch|delete)\(\s*'([^']+)'/gm)) {
      expect(m[1], `ruta declarada con otro router en ${fileOf.get(router)}.ts`).toBe(router);
      routes.push(`${m[2].toUpperCase()} ${(prefix === '/' ? m[3] : `${prefix}${m[3]}`).replace(/\/+$/, '') || '/'}`);
    }
  }
  for (const m of index.matchAll(/^\s*app\.(get|post|put|patch|delete)\(\s*'([^']+)'/gm)) {
    routes.push(`${m[1].toUpperCase()} ${m[2]}`);
  }
  return routes.sort();
}

// Contrato vigente (CONTRACT.md + cierre: mark-read). Set exacto a
// propósito: agregar/quitar/cambiar el método de una ruta exige actualizar
// el contrato y este set en el mismo cambio.
const EXPECTED_WORKER_ROUTES = [
  'GET /api/health',
  'GET /api/ready',
  // Pública
  'GET /api/public/site',
  'GET /api/public/availability',
  'POST /api/public/appointments',
  'GET /api/public/manage/:token',
  'POST /api/public/manage/:token/cancel',
  'POST /api/public/manage/:token/reschedule',
  'POST /api/public/waitlist',
  // Auth
  'POST /api/auth/login',
  // MFA TOTP opcional (P0): paso 2 con challenge firmado + enrolamiento
  // autenticado; GET /mfa es el estado (la SPA lo lee de /sessions).
  'POST /api/auth/login/mfa',
  'GET /api/auth/mfa',
  'POST /api/auth/mfa/setup',
  'POST /api/auth/mfa/confirm',
  'POST /api/auth/mfa/disable',
  'POST /api/auth/logout',
  'GET /api/auth/me',
  // Cuenta propia + picker superadmin (frente E auth/panel)
  'POST /api/auth/change-password',
  'GET /api/auth/sessions',
  'POST /api/auth/sessions/revoke-others',
  'DELETE /api/auth/sessions/:id',
  'GET /api/auth/tenants',
  'POST /api/auth/invitations',
  'GET /api/auth/invite',
  'POST /api/auth/invite/accept',
  // Setup único del primer superadmin (inerte sin secreto/usuario real)
  'GET /api/auth/setup-admin',
  'POST /api/auth/setup-admin',
  // Admin
  'GET /api/admin/dashboard',
  'GET /api/admin/meta',
  'GET /api/admin/appointments',
  'POST /api/admin/appointments',
  'PATCH /api/admin/appointments/:id',
  'POST /api/admin/appointments/:id/cancel',
  'GET /api/admin/waitlist',
  'PATCH /api/admin/waitlist/:id',
  'GET /api/admin/patients/export.csv',
  'GET /api/admin/patients',
  'GET /api/admin/patients/:id',
  'PATCH /api/admin/patients/:id',
  'GET /api/admin/services',
  'POST /api/admin/services',
  'PATCH /api/admin/services/:id',
  'DELETE /api/admin/services/:id',
  'GET /api/admin/business-hours',
  'PUT /api/admin/business-hours',
  'GET /api/admin/blocked-slots',
  'POST /api/admin/blocked-slots',
  'DELETE /api/admin/blocked-slots/:id',
  'GET /api/admin/payments',
  'POST /api/admin/payments',
  'GET /api/admin/finance/summary',
  'GET /api/admin/settings/:key',
  'PUT /api/admin/settings/:key',
  'GET /api/admin/crm',
  'PATCH /api/admin/crm/:conversationId',
  'GET /api/admin/metrics',
  'GET /api/admin/ai-observability',
  'GET /api/admin/backups/status',
  'POST /api/admin/backups/run',
  'GET /api/admin/conversations',
  'GET /api/admin/conversations/human-queue',
  'GET /api/admin/conversations/:id/messages',
  'POST /api/admin/conversations/:id/mark-read',
  'POST /api/admin/conversations/:id/pause-ai',
  'POST /api/admin/conversations/:id/resume-ai',
  'POST /api/admin/conversations/:id/reply',
  'GET /api/admin/integrations',
  'POST /api/admin/integrations/:provider/test',
  'GET /api/admin/automations',
  'PUT /api/admin/automations',
  'GET /api/admin/templates',
  'PUT /api/admin/templates',
  'GET /api/admin/notification-logs',
  'GET /api/admin/ai-settings',
  'PUT /api/admin/ai-settings',
  'GET /api/admin/knowledge-base',
  'POST /api/admin/knowledge-base',
  'DELETE /api/admin/knowledge-base/:id',
  // Retención/ARCO: dry-run operativo de solo lectura, sin UI.
  'GET /api/admin/retention/dry-run',
  // Alta de consultorios: solo superadmin, sin UI todavía.
  'POST /api/admin/tenants',
  // Portal resultados: subida/emparejar/vista previa doctora/aprobar/reenviar/revocar
  'GET /api/admin/results',
  'POST /api/admin/results',
  'GET /api/admin/results/:id/file',
  'POST /api/admin/results/:id/match',
  'POST /api/admin/results/:id/approve',
  'POST /api/admin/results/:id/resend',
  'POST /api/admin/results/:id/revoke',
  'POST /api/results/access',
  'POST /api/results/download',
  'GET /resultados',
  'GET /robots.txt',
  'GET /sitemap.xml',
  // Google Calendar (espejo opcional)
  'GET /api/admin/google/status',
  'GET /api/admin/google/calendars',
  'POST /api/admin/google/calendars',
  'POST /api/admin/google/connect',
  'GET /api/admin/google/callback',
  'POST /api/admin/google/disconnect',
  'POST /api/admin/google/sync',
  // Webhooks: Messenger directo + puente Zapier autorizado 2026-12-14
  'GET /api/webhooks/messenger',
  'POST /api/webhooks/messenger',
  'POST /api/webhooks/zapier/messenger',
  'POST /api/webhooks/pabbly/messenger', // sombra Pabbly 2026-12-15
  'POST /api/webhooks/zernio/messenger', // sombra/piloto Zernio 2026-12-16
  // Landing de marca recepcionmedica.com (solo host raíz/www)
  'GET /',
  'GET /index.html',
].sort();

/* ------------------------------------------------------------------ */
/* 2. Llamadas reales del front (método + ruta)                        */
/* ------------------------------------------------------------------ */

function walkSrc(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return walkSrc(rel);
    return /\.(ts|tsx)$/.test(e.name) ? [rel] : [];
  });
}

const normalizeParams = (route: string) => route.replace(/:[A-Za-z]+/g, ':p');

function frontCalls(): { calls: string[]; raw: number; parsed: number } {
  const calls = new Set<string>();
  let raw = 0;
  let parsed = 0;
  // apiGet<T>('/api/…'), apiPost(`…${encodeURIComponent(id)}/…`),
  // apiGet(googlePath('status')) — el genérico va en una sola línea.
  const callRe = /\bapi(Get|Post|Put|Patch|Delete)(?:<[^\n]{0,300}?>)?\s*\(\s*(?:(['"`])(\/api\/[^'"`\n]*)\2|googlePath\(\s*'([a-z-]+)'\s*\)|`\$\{googlePath\(\s*'([a-z-]+)'\s*\)\}[^`]*`)/g;
  const rawRe = /\bapi(?:Get|Post|Put|Patch|Delete)(?:<[^\n]{0,300}?>)?\s*\(/g;
  for (const rel of walkSrc('src')) {
    const src = read(rel);
    raw += [...src.matchAll(rawRe)].length;
    for (const m of src.matchAll(callRe)) {
      parsed += 1;
      const method = m[1].toUpperCase();
      let path = m[4] || m[5] ? `/api/admin/google/${m[4] ?? m[5]}` : m[3];
      // ${qs({...})} / ${qs} siempre es sufijo de query;
      // ${encodeURIComponent(x)} es un parámetro de ruta.
      path = path
        .replace(/\$\{qs\b.*$/, '')
        .replace(/\$\{encodeURIComponent\([^}]*\)\}/g, ':p')
        .replace(/\?.*$/, '');
      calls.add(`${method} ${path}`);
    }
    // Descarga CSV por navegación (<a download>), no por fetch: es un GET.
    for (const m of src.matchAll(/withAdminTenant\(\s*'(\/api\/[^']+)'\s*\)/g)) {
      calls.add(`GET ${m[1]}`);
    }
  }
  return { calls: [...calls].sort(), raw, parsed };
}

describe('QA contrato front↔worker (método HTTP + ruta)', () => {
  it('el worker declara exactamente las rutas del contrato, con su método', () => {
    // Set exacto de 103 rutas método+ruta: 59 admin (52 de admin.ts
    // —incl. alta de consultorios POST /tenants solo superadmin— + 7
    // del portal de resultados) + 7 pública + 7 google + 18 auth
    // (incl. 5 MFA TOTP e invitaciones) + 5 webhooks (Messenger,
    // Zapier, Pabbly y Zernio) + 2 health/ready + 2 resultados
    // públicos (access/download) + 3 brand/resultados HTML.
    expect(EXPECTED_WORKER_ROUTES).toHaveLength(106);
    const bucket = (route: string) => {
      const path = route.split(' ')[1];
      if (path === '/api/health' || path === '/api/ready') return 'health';
      if (path === '/' || path === '/index.html' || path === '/resultados' || path === '/robots.txt' || path === '/sitemap.xml') return 'brand';
      if (path.startsWith('/api/admin/google/')) return 'google';
      return path.split('/')[2];
    };
    const counts = EXPECTED_WORKER_ROUTES.reduce<Record<string, number>>((acc, r) => {
      acc[bucket(r)] = (acc[bucket(r)] ?? 0) + 1;
      return acc;
    }, {});
    expect(counts).toEqual({
      admin: 60, public: 7, google: 7, auth: 18, webhooks: 5, health: 2, brand: 5, results: 2,
    });
    expect(workerRoutes()).toEqual(EXPECTED_WORKER_ROUTES);
  });

  it('montaje: CSRF antes de auth/admin, google antes que admin, cron exportado', () => {
    const index = read('worker/index.ts');
    const csrfAuth = index.search(/app\.use\(\s*'\/api\/auth\/\*'\s*,\s*requireSameOrigin\s*\)/);
    const csrfAdmin = index.search(/app\.use\(\s*'\/api\/admin\/\*'\s*,\s*requireSameOrigin\s*\)/);
    const firstRoute = index.search(/app\.route\(/);
    expect(csrfAuth, 'CSRF en /api/auth/*').toBeGreaterThanOrEqual(0);
    expect(csrfAdmin, 'CSRF en /api/admin/* (cubre google)').toBeGreaterThanOrEqual(0);
    expect(Math.max(csrfAuth, csrfAdmin)).toBeLessThan(firstRoute);
    const googleMount = index.search(/app\.route\(\s*'\/api\/admin\/google'/);
    const adminMount = index.search(/app\.route\(\s*'\/api\/admin'\s*,/);
    expect(googleMount).toBeGreaterThanOrEqual(0);
    expect(googleMount, 'googleRouter antes que adminRouter (callback OAuth)').toBeLessThan(adminMount);
    expect(index).toMatch(/export default \{[\s\S]*?fetch: app\.fetch,[\s\S]*?async scheduled\(/);
  });

  it('toda llamada del front existe en el worker con ese método (y ninguna queda sin parsear)', () => {
    const { calls, raw, parsed } = frontCalls();
    expect(parsed, 'llamadas api* en src/** que el extractor no supo parsear').toBe(raw);
    expect(raw, 'el front sí llama a la API').toBeGreaterThan(50);
    const worker = new Set(EXPECTED_WORKER_ROUTES.map(normalizeParams));
    const missing = calls.filter((c) => !worker.has(c));
    expect(missing, 'llamadas del front sin ruta+ método en el worker').toEqual([]);
  });

  it('el front cubre todo el worker salvo callback OAuth, webhook Messenger, mark-read y retention dry-run', () => {
    const { calls } = frontCalls();
    const notFront = new Set([
      'GET /api/ready', // readiness ops (monitor), no fetch de la SPA
      'GET /api/admin/google/callback', // vuelta top-level de Google, no fetch
      'GET /api/webhooks/messenger', // verificación de Meta
      'POST /api/webhooks/messenger', // eventos de Meta
      'POST /api/webhooks/zapier/messenger', // Zap entrante
      'POST /api/webhooks/pabbly/messenger', // workflow Pabbly sombra
      'POST /api/webhooks/zernio/messenger', // webhook Zernio sombra/piloto
      'GET /api/auth/setup-admin', // página setup único, no fetch de la SPA
      'POST /api/auth/setup-admin', // formulario setup único, no fetch de la SPA
      // mark-read es el gesto explícito alternativo; la UI limpia el badge
      // abriendo el hilo (GET …/messages, que el servidor marca leído) y
      // no llama ambos para no restar dos veces el unread observado. La
      // ruta se prueba conductualmente abajo, no por consumidor UI.
      'POST /api/admin/conversations/:id/mark-read',
      'GET /api/admin/retention/dry-run', // dry-run operativo sin UI (solo lectura, adminOnly)
      'POST /api/admin/tenants', // alta de consultorio solo superadmin, sin UI todavía
      // Estado MFA: la SPA lo lee del payload de GET /api/auth/sessions
      // (datos.mfa) y tras setup/confirm/disable recarga sesiones; el
      // GET dedicado queda como contrato autenticado de estado, sin
      // consumidor SPA que duplique esa lectura.
      'GET /api/auth/mfa',
      'GET /', // landing de marca, HTML del Worker (no fetch de la SPA)
      'GET /index.html', // alias de la landing de marca
      'GET /api/auth/invite', // página Worker
      'POST /api/auth/invite/accept', // formulario página Worker
      'POST /api/results/access', // página pública resultados Worker
      'POST /api/results/download', // página pública resultados Worker
      'GET /resultados', // página pública resultados Worker
      'GET /robots.txt', // SEO marca
      'GET /sitemap.xml', // SEO marca
      // Vista previa binaria: window.open same-origin con sesión, no
      // fetch JSON vía apiGet (el extractor de llamadas no la ve).
      'GET /api/admin/results/:id/file',
    ]);
    const expectedFront = EXPECTED_WORKER_ROUTES
      .filter((r) => !notFront.has(r))
      .map(normalizeParams)
      .sort();
    // Incluye GET …/patients/export.csv (navegación, no fetch).
    expect(calls).toEqual(expectedFront);
  });

  it('googlePath de System apunta a /api/admin/google/* (no a otra base)', () => {
    const system = read('src/admin/views/System.tsx');
    expect(system).toMatch(/const googlePath = \(action: string\) => `\/api\/admin\/google\/\$\{action\}`;/);
  });

  it('Messenger solo: sin ruta ni canal WhatsApp; WhatsApp es solo contacto visible', () => {
    // Ninguna ruta del worker es de WhatsApp (el set exacto ya lo fija;
    // esto lo dice en voz alta para el reporte).
    expect(EXPECTED_WORKER_ROUTES.filter((r) => /whatsapp/i.test(r))).toEqual([]);
    // Canal de avisos público: enum exacto, tolerante a multilínea
    // (la regex anterior de una línea era el falso negativo).
    const pub = read('worker/routes/public.ts');
    const enumMatch = pub.match(/notifyChannelSchema\s*=\s*z\.enum\(\s*\[([^\]]+)\]/s);
    expect(enumMatch, 'notifyChannelSchema en public.ts').toBeTruthy();
    expect([...enumMatch![1].matchAll(/'([^']+)'/g)].map((m) => m[1]))
      .toEqual(['email', 'messenger', 'both']);
    // Mismo canal cerrado en admin y en el tipo del front.
    const admin = read('worker/routes/admin.ts');
    const validMatch = admin.match(/validNotifyChannel[\s\S]{0,200}?\[([^\]]+)\]\.includes/);
    expect(validMatch, 'validNotifyChannel en admin.ts').toBeTruthy();
    expect([...validMatch![1].matchAll(/'([^']+)'/g)].map((m) => m[1]))
      .toEqual(['email', 'messenger', 'both']);
    expect(read('src/lib/api.ts')).toMatch(
      /export type NotifyChannel = 'email' \| 'messenger' \| 'both';/);
    // El contacto visible sí existe (wa.me desde settings), sin canal.
    expect(pub).toMatch(/export function publicContactFields/);
    expect(pub).toMatch(/whatsappUrl/);
  });
});

/* ------------------------------------------------------------------ */
/* 3. Conductual: settings.site + conversaciones (SQLite real)         */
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
      this.raw.exec(read(file));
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

async function makeWorld() {
  const db = new SqliteD1();
  for (const t of ['a', 'b'] as const) {
    db.insert(`INSERT INTO tenants (id, slug, name, status, timezone)
               VALUES (?, ?, ?, 'active', 'America/Mexico_City')`,
      `tenant-${t}`, `tenant-${t}`, `Consultorio ${t.toUpperCase()} (ficticio)`);
  }
  const users: [string, string | null, string][] = [
    ['user-admin-a', 'tenant-a', 'clinic_admin'],
    ['user-receptionist-a', 'tenant-a', 'receptionist'],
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
  db.insert(`INSERT INTO patients (id, tenant_id, full_name, preferred_channel)
             VALUES ('patient-a', 'tenant-a', 'Paciente Ficticia A', 'messenger')`);

  const app = new Hono<AppEnv>();
  app.use('/api/admin/*', requireSameOrigin);
  app.route('/api/admin', adminRouter);
  const env = {
    DB: db as unknown as D1Database, APP_ENV: 'test', DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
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
  return { db, req };
}
const jsonOf = async (res: Response) => (await res.json()) as Row;

describe('QA settings.site: validación en servidor (doctorPhotoUrl/messengerUrl/mapUrl)', () => {
  const VALID = {
    doctorPhotoUrl: '/images/dra-blanca-carranza-900x1100.webp',
    messengerUrl: 'https://m.me/1121622451045438',
    mapUrl: 'https://www.google.com/maps/search/?api=1&query=Plaza+de+la+Paz+20',
  };

  it('válidos se guardan recortados; vacío/null también; recepción no puede guardar', async () => {
    const w = await makeWorld();
    const put = (user: string, value: unknown, qs = '') =>
      w.req(`/api/admin/settings/site${qs}`, { user, method: 'PUT', body: { value } });

    const ok = await put('user-admin-a', {
      doctorPhotoUrl: `  ${VALID.doctorPhotoUrl}  `,
      messengerUrl: ` ${VALID.messengerUrl} `,
      mapUrl: ` ${VALID.mapUrl} `,
    });
    expect(ok.status).toBe(200);
    const stored = (await jsonOf(ok)).value as Row;
    expect(stored.doctorPhotoUrl).toBe(VALID.doctorPhotoUrl);
    expect(stored.messengerUrl).toBe(VALID.messengerUrl);
    expect(stored.mapUrl).toBe(VALID.mapUrl);

    // Quitar foto/enlaces: '' y null explícitos son válidos.
    expect((await put('user-admin-a', { doctorPhotoUrl: '', messengerUrl: '', mapUrl: null })).status).toBe(200);
    expect((await put('user-admin-a', { ...VALID })).status).toBe(200);

    // adminOnly: recepción no guarda settings aunque el valor sea válido,
    // y lo guardado no cambia. Superadmin sin ?tenantId= tampoco.
    const forbidden = await put('user-receptionist-a', { ...VALID, messengerUrl: 'https://m.me/otro' });
    expect(forbidden.status).toBe(403);
    expect((await put('user-superadmin', { ...VALID })).status).toBe(400);
    const after = await w.req('/api/admin/settings/site', { user: 'user-admin-a' });
    expect(((await jsonOf(after)).value as Row).messengerUrl).toBe(VALID.messengerUrl);
  });

  it('inválidos: 400 con código por campo y lo guardado no se pisa (incl. alias snake_case)', async () => {
    const w = await makeWorld();
    const put = (value: unknown) =>
      w.req('/api/admin/settings/site', { user: 'user-admin-a', method: 'PUT', body: { value } });
    expect((await put({ ...VALID })).status).toBe(200);

    const badUrls: unknown[] = [
      'javascript:alert(1)', 'data:text/html,<script>1</script>',
      'http://m.me/1121622451045438', '//m.me/1121622451045438',
      'https:m.me/1121622451045438', 'https://',
      'https://user:pass@m.me/1121622451045438', 'https://@m.me/1121622451045438',
      'https://m.me/con espacio', 'https://m.me/"onclick="x', "https://m.me/'x'",
      'https://m.me/<x>', 'https://m.me\\@evil.example', 'no-es-url',
      123, true, {}, [], `https://m.me/${'x'.repeat(2100)}`,
    ];
    const cases: [string, string][] = [
      ['messengerUrl', 'invalid_messenger_url'],
      ['messenger_url', 'invalid_messenger_url'],
      ['mapUrl', 'invalid_map_url'],
      ['map_url', 'invalid_map_url'],
    ];
    for (const [key, code] of cases) {
      for (const bad of badUrls) {
        const res = await put({ ...VALID, [key]: bad });
        expect(res.status, `${key}=${JSON.stringify(bad)}`).toBe(400);
        expect((await jsonOf(res)).code, `${key}=${JSON.stringify(bad)}`).toBe(code);
      }
    }
    const badPhotos: unknown[] = [
      'javascript:alert(1)', '//evil.example/foto.webp', '/foto.webp',
      '/images/../secret.webp', '/images/%2e%2e/secret.webp',
      '/images/%2f..%2fsecret.webp', 'http://cdn.ejemplo.mx/foto.webp',
      'https://user:pass@cdn.ejemplo.mx/foto.webp', 'https:cdn.ejemplo.mx/foto.webp',
      '/images/con espacio.webp', 123, true, {},
    ];
    for (const key of ['doctorPhotoUrl', 'doctor_photo_url']) {
      for (const bad of badPhotos) {
        const res = await put({ ...VALID, [key]: bad });
        expect(res.status, `${key}=${JSON.stringify(bad)}`).toBe(400);
        expect((await jsonOf(res)).code, `${key}=${JSON.stringify(bad)}`)
          .toBe('invalid_doctor_photo_url');
      }
    }
    // Nada de lo inválido se persistió: sigue el último valor válido.
    const after = await w.req('/api/admin/settings/site', { user: 'user-admin-a' });
    const value = (await jsonOf(after)).value as Row;
    expect(value.messengerUrl).toBe(VALID.messengerUrl);
    expect(value.mapUrl).toBe(VALID.mapUrl);
    expect(value.doctorPhotoUrl).toBe(VALID.doctorPhotoUrl);
  });

  it('settings.site no-objeto (string/array/número/null) no salta la validación', async () => {
    const w = await makeWorld();
    const put = (value: unknown) =>
      w.req('/api/admin/settings/site', { user: 'user-admin-a', method: 'PUT', body: { value } });
    expect((await put({ ...VALID })).status).toBe(200);
    // Todos los no-objeto en una corrida: si uno se acepta, pisa el site
    // guardado, y cortar en el primero enmascararía los demás.
    const accepted: string[] = [];
    for (const bad of ['https://evil.example', ['messengerUrl'], 42, null]) {
      const res = await put(bad);
      if (res.status !== 400) accepted.push(`value=${JSON.stringify(bad)} -> ${res.status}`);
    }
    const after = await w.req('/api/admin/settings/site', { user: 'user-admin-a' });
    const afterValue = (await jsonOf(after)).value as Row | null;
    if (afterValue?.messengerUrl !== VALID.messengerUrl) {
      accepted.push(`site guardado pisado: ${JSON.stringify(afterValue)}`);
    }
    expect(accepted, 'settings.site no-objeto aceptado/persistido').toEqual([]);
  });
});

describe('QA conversaciones: GET messages limpia unread y POST mark-read existe', () => {
  it('abrir hilo y mark-read limpian el badge, tenant-scoped e idempotente', async () => {
    const w = await makeWorld();
    const now = new Date().toISOString();
    w.db.insert(`INSERT INTO conversations
      (id, tenant_id, patient_id, channel, external_id, status, ai_enabled, ai_paused, unread_count, last_message_at)
      VALUES ('conv-a', 'tenant-a', 'patient-a', 'messenger', '1234567890123456', 'open', 1, 0, 3, ?)`, now);
    w.db.insert(`INSERT INTO messages
      (id, tenant_id, conversation_id, direction, sender_type, channel, body, status, created_at)
      VALUES ('msg-a', 'tenant-a', 'conv-a', 'inbound', 'patient', 'messenger', 'Hola', 'received', ?)`, now);
    const unread = () => Number(
      w.db.one('SELECT unread_count FROM conversations WHERE id = ?', 'conv-a')!.unread_count);

    // Otro tenant: ni abre ni marca; el unread queda intacto.
    expect((await w.req('/api/admin/conversations/conv-a/messages', { user: 'user-admin-b' })).status).toBe(404);
    expect((await w.req('/api/admin/conversations/conv-a/mark-read',
      { user: 'user-admin-b', method: 'POST', body: {} })).status).toBe(404);
    expect(unread()).toBe(3);
    // Sin sesión: 401.
    expect((await w.req('/api/admin/conversations/conv-a/mark-read',
      { method: 'POST', body: {} })).status).toBe(401);
    expect(unread()).toBe(3);

    // Abrir el hilo (GET messages, lo que llama la UI) limpia en servidor
    // y devuelve la conversación fresca con unread 0 para el badge.
    const opened = await w.req('/api/admin/conversations/conv-a/messages', { user: 'user-admin-a' });
    expect(opened.status).toBe(200);
    const openedData = await jsonOf(opened);
    expect((openedData.conversation as Row).unreadCount).toBe(0);
    expect((openedData.messages as Row[]).map((m) => m.body)).toEqual(['Hola']);
    expect(unread()).toBe(0);

    // mark-read explícito: recepción del tenant puede (atiende la bandeja),
    // es idempotente y no reabre una conversación cerrada.
    w.db.insert('UPDATE conversations SET unread_count = 2 WHERE id = ?', 'conv-a');
    const marked = await w.req('/api/admin/conversations/conv-a/mark-read',
      { user: 'user-receptionist-a', method: 'POST', body: {} });
    expect(marked.status).toBe(200);
    expect(((await jsonOf(marked)).conversation as Row).unreadCount).toBe(0);
    expect(unread()).toBe(0);
    expect((await w.req('/api/admin/conversations/conv-a/mark-read',
      { user: 'user-admin-a', method: 'POST', body: {} })).status).toBe(200);

    w.db.insert("UPDATE conversations SET status = 'closed', unread_count = 1 WHERE id = ?", 'conv-a');
    const closed = await w.req('/api/admin/conversations/conv-a/messages', { user: 'user-admin-a' });
    expect(closed.status).toBe(200);
    expect(unread()).toBe(0);
    expect(w.db.one('SELECT status FROM conversations WHERE id = ?', 'conv-a')!.status).toBe('closed');
  });

  it('integraciones: providers exactos sin WhatsApp; recepción no los ve', async () => {
    const w = await makeWorld();
    const res = await w.req('/api/admin/integrations', { user: 'user-admin-a' });
    expect(res.status).toBe(200);
    const list = (await res.json()) as Row[];
    expect(list.map((i) => i.provider).sort())
      .toEqual(['deepseek', 'google_calendar', 'messenger', 'resend', 'turnstile']);
    // Sin credenciales (este mundo no carga ninguna): configured =
    // puede operar, así que todo false y el techo de estado es
    // configured_not_verified — jamás 'connected' sin llamada en vivo.
    for (const info of list) {
      expect(info.configured, String(info.provider)).toBe(false);
      expect(['not_configured', 'disconnected', 'configured_not_verified'])
        .toContain(info.status);
      expect(info.status).not.toBe('connected');
    }
    expect((await w.req('/api/admin/integrations', { user: 'user-receptionist-a' })).status).toBe(403);
    expect((await w.req('/api/admin/integrations/whatsapp/test',
      { user: 'user-admin-a', method: 'POST', body: {} })).status).toBe(404);
  });
});
