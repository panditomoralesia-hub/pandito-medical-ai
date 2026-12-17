// QA Agente 13 — auditoría estática de seguridad / aislamiento multi-tenant.
// Solo lectura de código (sin DB, sin red): extrae los literales SQL con el
// AST de TypeScript y verifica tenant_id, JOINs, roles, allowlist de
// settings, salidas sin hashes/secretos, CSRF montado y guard demo.
// Los tests marcados "HUECO REAL" FALLAN a propósito mientras el hueco
// exista: el mensaje dice dónde está y cómo cerrarlo. Ver docs/REVIEW-TENANT.md.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const ADMIN = read('worker/routes/admin.ts');
const PUBLIC = read('worker/routes/public.ts');
const AUTH = read('worker/routes/auth.ts');
const INDEX = read('worker/index.ts');
const MIDDLEWARE = read('worker/auth/middleware.ts');
const SESSION = read('worker/auth/session.ts');
const DEMO_GUARD = read('worker/auth/demo-guard.ts');
const APPTS = read('worker/booking/appointments.ts');
const AVAIL = read('worker/booking/availability.ts');
const WRANGLER = read('wrangler.jsonc');
const ADMIN_APP = read('src/admin/AdminApp.tsx');

/** Recorte de código entre dos marcadores (para auditar un handler/función). */
function slice(src: string, from: string, to?: string): string {
  const a = src.indexOf(from);
  expect(a, `Marcador no encontrado al auditar: ${from}`).toBeGreaterThanOrEqual(0);
  const b = to ? src.indexOf(to, a + from.length) : src.length;
  return src.slice(a, b === -1 ? src.length : b);
}

/* ------------------------------------------------------------------ */
/* Extracción de literales SQL vía AST (maneja templates anidados)     */
/* ------------------------------------------------------------------ */

interface SqlLiteral { file: string; line: number; sql: string }

function sqlLiterals(file: string, src: string): SqlLiteral[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
  const out: SqlLiteral[] = [];
  const visit = (node: ts.Node): void => {
    let value: string | null = null;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      value = node.text;
    } else if (ts.isTemplateExpression(node)) {
      value = node.head.text + node.templateSpans
        .map((s) => '${' + s.expression.getText(sf) + '}' + s.literal.text).join('');
    }
    if (value !== null) {
      const sql = value.replace(/\s+/g, ' ').trim();
      if (/^(SELECT|INSERT INTO|UPDATE|DELETE FROM)\b/i.test(sql)
        || /^EXISTS \(SELECT\b/i.test(sql)) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        out.push({ file, line, sql });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

const SQL_FILES: Array<[string, string]> = [
  ['worker/routes/admin.ts', ADMIN],
  ['worker/routes/public.ts', PUBLIC],
  ['worker/booking/appointments.ts', APPTS],
  ['worker/booking/availability.ts', AVAIL],
];
const ALL_SQL = SQL_FILES.flatMap(([f, s]) => sqlLiterals(f, s));

// Tablas tenant-scoped según migrations/0001_init.sql (+0002). `tenants` es
// la raíz (se busca por id/slug) y users/sessions se resuelven por
// email/token_hash global en auth, fuera de este alcance admin/public.
const TENANT_TABLES = [
  'clinics', 'doctors', 'services', 'business_hours', 'blocked_slots',
  'external_busy_slots', 'patients', 'appointments', 'appointment_slots',
  'appointment_status_history', 'waitlist', 'conversations', 'messages',
  'integrations', 'notification_templates', 'notification_jobs',
  'notification_logs', 'consents', 'knowledge_base', 'payments', 'settings',
  'audit_logs', 'templates',
];

/**
 * Excepciones justificadas a "tenant_id literal en la query". Cada una se
 * compensa con un test específico más abajo; ninguna es un cheque en blanco.
 */
function tenantException(sql: string, file?: string): string | null {
  // Llave de duplicado waitlist: el tenant_id puede vivir literal en cada
  // query consumidora O dentro del fragmento compartido que interpola
  // (${duplicateWhere} u otro nombre). Solo es excepción si el fragmento
  // definido en ese archivo lleva tenant_id = ? junto a la llave
  // correo/teléfono; moverlo ahí es corrección legítima, quitarlo no.
  const fragRef = sql.match(/\$\{(\w+)\}/);
  if (fragRef && /\bFROM waitlist\b/i.test(sql) && file) {
    const src = SQL_FILES.find(([f]) => f === file)?.[1] ?? '';
    const def = src.match(new RegExp(`const ${fragRef[1]} =\\s*\`([^\`]*)\``));
    if (def && /\btenant_id\s*=\s*\?/.test(def[1])
      && /lower\(email\)|phone\s*=/.test(def[1])) {
      return 'duplicado waitlist: tenant_id dentro del fragmento compartido (test aparte)';
    }
  }
  if (/^SELECT .* FROM tenants WHERE (id|slug) = \?$/i.test(sql)) {
    return 'raíz tenants: se resuelve el tenant por id/slug';
  }
  if (/^(INSERT INTO|UPDATE) \$\{table\}/i.test(sql)) {
    return 'genérico insertStmt/updateRow: guard de tenant_id en el helper';
  }
  if (/^EXISTS \(SELECT 1 FROM appointments WHERE \$\{guard\.conditionSql\}\)$/i.test(sql)) {
    return 'guarda de batch: conditionSql lleva tenant_id (test aparte)';
  }
  if (/\$\{guardExistsSql\(guard\)\}/.test(sql)) {
    return 'slots/jobs condicionados a la guarda con tenant_id (test aparte)';
  }
  if (/^SELECT \* FROM appointments WHERE manage_token_hash = \?$/i.test(sql)) {
    return 'bearer: el hash del manage token ES la credencial (sin tenant previo)';
  }
  return null;
}

describe('QA tenant: queries admin/public con tenant_id', () => {
  it('el parser encuentra el SQL real de admin/public/booking (no un vacío)', () => {
    expect(ALL_SQL.length, 'Se esperaban >80 literales SQL entre admin, public y booking').toBeGreaterThan(80);
    for (const [file] of SQL_FILES) {
      expect(ALL_SQL.some((q) => q.file === file), `Sin SQL extraído de ${file}`).toBe(true);
    }
  });

  it('toda query sobre tabla tenant-scoped filtra/incluye tenant_id (o excepción justificada)', () => {
    const violations: string[] = [];
    for (const { file, line, sql } of ALL_SQL) {
      const tables = TENANT_TABLES.filter((t) =>
        new RegExp(`\\b(FROM|JOIN|INTO|UPDATE)\\s+${t}\\b`, 'i').test(sql));
      if (!tables.length) continue;
      if (/\btenant_id\b/.test(sql)) continue;
      if (tenantException(sql, file)) continue;
      violations.push(`${file}:${line} [${tables.join(',')}] ${sql.slice(0, 160)}`);
    }
    expect(violations,
      `Queries sin tenant_id = posible fuga entre consultorios. Agrega el filtro tenant_id=? (o documenta la excepción):\n${violations.join('\n')}`,
    ).toEqual([]);
  });

  it('todo JOIN a tabla tenant-scoped amarra también por tenant_id en el ON', () => {
    const violations: string[] = [];
    for (const { file, line, sql } of ALL_SQL) {
      const joins = sql.split(/\bJOIN\b/i).slice(1);
      for (const joinPart of joins) {
        const m = joinPart.match(/^\s*([a-z_]+)\b/i);
        if (!m || !TENANT_TABLES.includes(m[1].toLowerCase())) continue;
        const onClause = joinPart.split(/\b(WHERE|GROUP BY|ORDER BY|LIMIT|JOIN)\b/i)[0];
        if (!/\btenant_id\b/.test(onClause)) {
          violations.push(`${file}:${line} JOIN ${m[1]} sin tenant_id en ON: ${sql.slice(0, 160)}`);
        }
      }
    }
    expect(violations,
      `JOIN solo por id: si una FK cruzada contamina una fila, el JOIN trae datos del otro tenant:\n${violations.join('\n')}`,
    ).toEqual([]);
  });

  it('todo INSERT explícito en tabla tenant-scoped incluye la columna tenant_id', () => {
    const violations: string[] = [];
    for (const { file, line, sql } of ALL_SQL) {
      const m = sql.match(/^INSERT INTO ([a-z_]+) \(([^)]*)\)/i);
      if (!m || !TENANT_TABLES.includes(m[1].toLowerCase())) continue;
      if (!/\btenant_id\b/.test(m[2])) violations.push(`${file}:${line} ${sql.slice(0, 140)}`);
    }
    expect(violations, `INSERT sin tenant_id en la lista de columnas:\n${violations.join('\n')}`).toEqual([]);
    // settings usa lista dinámica: debe construirse con tenant_id siempre.
    expect(ADMIN).toMatch(/colsList = cols\.includes\('id'\) \? `\(id, tenant_id, key, value/);
    expect(ADMIN).toMatch(/: `\(tenant_id, key, value/);
  });

  it('helpers genéricos de admin son fail-closed con tenant (insertStmt/updateRow/assertBelongs)', () => {
    expect(ADMIN).toMatch(/if \(cols\.includes\('tenant_id'\) && !data\.tenant_id\) throw new Error/);
    expect(ADMIN).toMatch(/if \(!cols\.includes\('tenant_id'\)\) throw new Error/);
    expect(ADMIN).toMatch(/const tenantClause = ' AND tenant_id = \?'/);
    // updateRow nunca deja que el body cambie id/tenant_id de la fila.
    expect(ADMIN).toMatch(/k !== 'id' && k !== 'tenant_id'/);
    // assertBelongs: tabla validada por regex y filtro tenant+id.
    const ab = slice(ADMIN, 'async function assertBelongs', 'const APPT_SELECT');
    expect(ab).toMatch(/\/\^\[a-z_\]\+\$\/\.test\(table\)/);
    expect(ab).toMatch(/WHERE tenant_id=\? AND id=\?/);
    // Identificadores dinámicos solo desde listas fijas, nunca del cliente.
    expect(ADMIN).toMatch(/pick\(cols, \['starts_at', 'start_at'\]\)/);
    expect(ADMIN).toMatch(/const table = \(await columns\(db, 'templates'\)\)\.length \? 'templates' : 'notification_templates'/);
  });

  it('las guardas de batch de booking (cancelar/reagendar) llevan id + tenant_id', () => {
    const guards = [...APPTS.matchAll(/conditionSql:\s*\n?\s*([^,]+(?:\n[^,]+)?),/g)]
      .map((m) => m[1])
      // Solo literales SQL reales: la declaración de tipo (conditionSql:
      // string; ... table?: ...) también trae '?' y no es una guarda.
      .filter((g) => /^\s*['"`]/.test(g) && g.includes('?'));
    expect(guards.length, 'Deben existir las guardas de cancelar y reagendar').toBeGreaterThanOrEqual(2);
    for (const g of guards) {
      expect(g, `Guarda de batch sin tenant_id: ${g}`).toMatch(/tenant_id = \?/);
      expect(g, `Guarda de batch sin id: ${g}`).toMatch(/id = \?/);
    }
    // El UPDATE principal de cancelar/reagendar también filtra por tenant.
    expect(APPTS).toMatch(/UPDATE appointments\s+SET status = 'cancelled'[\s\S]*?WHERE id = \? AND tenant_id = \?/);
    expect(APPTS).toMatch(/UPDATE appointments SET starts_at = \?, ends_at = \?, updated_at = \?\s+WHERE id = \? AND tenant_id = \?/);
  });

  it('APPT_SELECT solo se usa con WHERE a.tenant_id (o cláusulas que nacen con tenant)', () => {
    const uses = [...ADMIN.matchAll(/\$\{sql\} WHERE ([^`]*)/g)].map((m) => m[1]);
    expect(uses.length, 'Usos de apptSelect() no encontrados').toBeGreaterThanOrEqual(4);
    for (const u of uses) {
      const ok = /a\.tenant_id/.test(u) || /\$\{clauses\.join/.test(u);
      expect(ok, `apptSelect sin filtro tenant en el WHERE: ${u}`).toBe(true);
    }
    expect(ADMIN).toMatch(/const clauses = \['a\.tenant_id = \?'\]/);
    // Lista de pacientes: el WHERE dinámico nace con p.tenant_id.
    expect(ADMIN).toMatch(/let where = 'p\.tenant_id = \?'/);
  });

  it('el tenant admin sale de la sesión (tenantScope), nunca del body', () => {
    expect(ADMIN).not.toMatch(/\bb\.(tenantId|tenant_id)\b/);
    expect(ADMIN).toMatch(/return c\.get\('tenantId'\) \?\? null/); // sin fallback silencioso
    const rt = slice(ADMIN, 'function requireTenant', 'const isAdmin');
    expect(rt).toMatch(/tenant_required/);
    expect(rt).toMatch(/no_tenant/);
  });

  it('FKs entrantes validadas contra el tenant (citas, servicios, bloqueos, pagos, horarios)', () => {
    const patch = slice(ADMIN, "adminRouter.patch('/appointments/:id'", "adminRouter.post('/appointments/:id/cancel'");
    for (const t of ['services', 'doctors', 'clinics']) {
      expect(patch, `PATCH cita debe validar ${t} del tenant`).toMatch(new RegExp(`assertBelongs\\(db, '${t}', tenant,`));
    }
    const postAppt = slice(ADMIN, "adminRouter.post('/appointments'", "adminRouter.patch('/appointments/:id'");
    for (const t of ['services', 'doctors', 'clinics', 'patients']) {
      expect(postAppt, `POST cita debe buscar ${t} con tenant_id`).toMatch(new RegExp(`FROM ${t} WHERE tenant_id=\\?`));
    }
    const blocked = slice(ADMIN, "adminRouter.post('/blocked-slots'", "adminRouter.delete('/blocked-slots/:id'");
    expect(blocked).toMatch(/assertBelongs\(db, 'clinics', tenant,/);
    expect(blocked).toMatch(/assertBelongs\(db, 'doctors', tenant,/);
    const svc = slice(ADMIN, "adminRouter.post('/services'", "adminRouter.delete('/services/:id'");
    expect(svc).toMatch(/assertBelongs\(c\.env\.DB, 'clinics', tenant,/);
    // serviceData no acepta doctor_id: no hay FK de doctora sin validar por esa vía.
    expect(slice(ADMIN, 'function serviceData', "adminRouter.post('/services'")).not.toMatch(/doctor_id\s*=/);
    const pay = slice(ADMIN, "adminRouter.post('/payments'", "adminRouter.get('/finance/summary'");
    expect(pay).toMatch(/FROM appointments WHERE tenant_id=\? AND id=\?/);
    expect(pay).toMatch(/FROM patients WHERE tenant_id=\? AND id=\?/);
    // Reserva pública: servicio/clínica/doctora validados con tenant.
    expect(APPTS).toMatch(/requireService\(db, tenant\.id, input\.serviceId\)/);
    expect(APPTS).toMatch(/requireClinicDoctor\(db, tenant\.id, input\.clinicId, input\.doctorId, service\)/);
  });

  it('agenda admin: external_busy_slots tenant-scoped, fail-closed y espejo propio restado', () => {
    const check = slice(ADMIN, 'async function checkBlocked', 'async function checkOverlap');
    // Ocupados externos siempre por tenant + doctora, sin .catch que los
    // vuelva "sin ocupados" (fail-open) ante un error de D1.
    expect(check).toMatch(/FROM external_busy_slots WHERE tenant_id=\? AND doctor_id=\?/);
    expect(check).not.toMatch(/\.catch\(/);
    // La resta del espejo propio exige google_event_id y lee la cita
    // tenant-scoped; el PATCH solo excluye citas que estaban activas.
    expect(check).toMatch(/google_event_id/);
    expect(check).toMatch(/FROM appointments WHERE tenant_id=\? AND id=\?/);
    expect(ADMIN).toMatch(/checkBlocked\(db, tenant, doctorId, clinicId, startIso, endIso, wasActive \? id : undefined\)/);
    // GET agenda: externalBusy tenant-scoped, sin tragar el error como
    // lista vacía, con LIMIT 501 + bandera de truncado por lista y sin
    // external_id en la salida.
    const get = slice(ADMIN, "adminRouter.get('/appointments'", "adminRouter.post('/appointments'");
    // Query aliased (mejora paralela): mismo filtro tenant+rango y LIMIT,
    // más JOIN a doctors amarrado por tenant y doctor_id nulificado si la
    // FK apunta a otra tenant (ids cruzados no se nombran).
    expect(get).toMatch(/FROM external_busy_slots ext\s+LEFT JOIN doctors d ON d\.id = ext\.doctor_id AND d\.tenant_id = ext\.tenant_id\s+WHERE ext\.tenant_id=\? AND ext\.starts_at < \? AND ext\.ends_at > \? ORDER BY ext\.starts_at, ext\.id LIMIT 501/);
    expect(get).toMatch(/CASE WHEN d\.id IS NOT NULL THEN ext\.doctor_id END AS doctor_id/);
    expect(get).not.toMatch(/\.catch\(\(\) => \[\]\)/);
    expect(get).toMatch(/externalBusyTruncated = externalPlus\.length > 500/);
    expect(get).toMatch(/externalBusySlotsTruncated: externalBusyTruncated/);
    expect(get).not.toMatch(/\bext\.external_id\b/);
  });

  it('payments/settings admin: validación estricta, mismatch cita-paciente e idempotencia tenant-scoped', () => {
    const pay = slice(ADMIN, "adminRouter.post('/payments'", "adminRouter.get('/finance/summary'");
    // Centavos enteros sin redondeo/texto y enums/fecha sin coerción.
    expect(pay).toMatch(/typeof amountRaw !== 'number' \|\| !Number\.isInteger\(amountRaw\)/);
    expect(pay).toMatch(/invalid_method/);
    expect(pay).toMatch(/invalid_status/);
    expect(pay).toMatch(/invalid_direction/);
    expect(pay).toMatch(/invalid_paid_at/);
    // Cita y paciente deben coincidir; respuesta con direction/category.
    expect(pay).toMatch(/appointment_patient_mismatch/);
    expect(pay).toMatch(/payCols\.includes\('direction'\)/);
    expect(pay).toMatch(/payCols\.includes\('category'\)/);
    // Reintento idempotente: clave con prefijo de tenant (índice único
    // global) y búsqueda tenant-scoped, sin duplicar asiento.
    expect(pay).toMatch(/storedIdempotencyKey = `\$\{tenant\}:\$\{idempotencyRaw\}`/);
    expect(pay).toMatch(/idempotency_key=\?/);
    expect(pay).toMatch(/idempotency_conflict/);
    // Settings: forma por clave antes de persistir (site/privacy objeto,
    // faq lista); un no-objeto en site no salta validadores ni pisa.
    const put = slice(ADMIN, "adminRouter.put('/settings/:key'", '// ============================ CONVERSACIONES');
    expect(put).toMatch(/key === 'faq'\s*\n?\s*\? Array\.isArray\(value\)/);
    expect(put).toMatch(/invalid_settings_value/);
    expect(put.indexOf('invalid_settings_value')).toBeLessThan(put.indexOf('putSetting('));
  });

  it('HUECO REAL: waitlist pública valida clínica y doctora contra el tenant antes de insertar', () => {
    const wl = slice(APPTS, 'export async function addToWaitlist');
    const clinicOk = /FROM clinics WHERE tenant_id|requireClinicDoctor|assertBelongs\([^)]*'clinics'/.test(wl);
    const doctorOk = /FROM doctors WHERE tenant_id|requireClinicDoctor|assertBelongs\([^)]*'doctors'/.test(wl);
    expect(clinicOk && doctorOk,
      'addToWaitlist solo valida serviceId (requireService) e inserta clinicId/doctorId del cliente sin comprobar tenant. ' +
      'Las FK de SQLite solo exigen que el id exista, no que sea del mismo tenant (sin FK compuestas): ' +
      'un POST público puede crear filas waitlist del tenant A apuntando a clínica/doctora del tenant B. ' +
      'Corrección: validar clinicId/doctorId con tenant_id=? (como requireClinicDoctor) o rechazarlos si no pertenecen.',
    ).toBe(true);
  });

  it('llave de duplicado waitlist (correo/teléfono) acotada al tenant en pre-consulta y guarda del INSERT', () => {
    // Sin acotar, un duplicado en el consultorio B bloqueaba/revelaba el
    // alta en A cuando servicio/clínica/doctora/fecha coinciden (p. ej.
    // todos null). El tenant_id puede ir literal en cada query o dentro
    // del fragmento compartido de la llave: ambas formas valen, ninguna
    // query consumidora puede quedar sin él. La alineación de binds la
    // prueba el test conductual en qa-tenant-audit (mismo correo/teléfono
    // en A y B crea fila en cada tenant; repetir en A sí dedupe).
    const wl = slice(APPTS, 'export async function addToWaitlist');
    const fragDef = [...wl.matchAll(/const (\w+) =\s*`([^`]*)`/g)]
      .find((m) => /lower\(email\)/.test(m[2]) && /phone\s*=/.test(m[2]));
    expect(fragDef, 'No se encontró el fragmento de llave duplicado correo/teléfono').toBeTruthy();
    const [, fragName, fragSql] = fragDef!;
    const fragScoped = /\btenant_id\s*=\s*\?/.test(fragSql);
    // Consumidoras: literales que leen waitlist usando la llave (directa
    // o vía fragmento). Deben ser >=2: pre-consulta y NOT EXISTS del INSERT.
    const consumers = [...wl.matchAll(/`([^`]*)`/g)]
      .map((m) => m[1])
      .filter((sql) => /\bFROM waitlist\b/i.test(sql)
        && (sql.includes(`\${${fragName}}`) || /lower\(email\)/.test(sql)));
    expect(consumers.length,
      'Deben existir la pre-consulta de duplicado y la guarda NOT EXISTS del INSERT').toBeGreaterThanOrEqual(2);
    for (const sql of consumers) {
      const scoped = /\btenant_id\s*=\s*\?/.test(sql)
        || (sql.includes(`\${${fragName}}`) && fragScoped);
      expect(scoped,
        `Query de duplicado waitlist sin tenant_id (ni literal ni en el fragmento): ${sql.replace(/\s+/g, ' ').slice(0, 160)}`,
      ).toBe(true);
    }
  });
});

/* ------------------------------------------------------------------ */
/* Roles                                                               */
/* ------------------------------------------------------------------ */

interface RouteReg { method: string; path: string; middleware: string }
function adminRoutes(): RouteReg[] {
  const out: RouteReg[] = [];
  const re = /adminRouter\.(get|post|put|patch|delete)\('([^']+)',\s*([^\n]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(ADMIN))) out.push({ method: m[1], path: m[2], middleware: m[3] });
  return out;
}
const ROUTES = adminRoutes();
const route = (method: string, path: string) =>
  ROUTES.find((r) => r.method === method && r.path === path);

describe('QA tenant: roles y alcance de sesión', () => {
  it('todo /api/admin exige sesión + tenantScope antes de cualquier ruta', () => {
    const useIdx = ADMIN.indexOf("adminRouter.use('*', requireAuth, tenantScope)");
    expect(useIdx, 'Falta adminRouter.use(requireAuth, tenantScope)').toBeGreaterThanOrEqual(0);
    expect(useIdx).toBeLessThan(ADMIN.indexOf("adminRouter.get('/dashboard'"));
    expect(ROUTES.length, 'Rutas admin no encontradas').toBeGreaterThanOrEqual(30);
    // Cada handler exige tenant efectivo (o delega en setAiPaused, que lo exige).
    // Única excepción: POST /tenants CREA el tenant (provisioning solo
    // superadmin), no opera sobre uno existente: exigir requireTenant
    // bloquearía el alta a un superadmin sin tenant propio. Su guarda
    // equivalente se fija abajo: requireRole('superadmin') + recheck de
    // rol en el handler + rechazo de ?tenantId= (sin alcance prestado)
    // + whitelist estricta del provisionador (tenantId en el body es
    // campo desconocido, nunca el tenant destino).
    const starts = [...ADMIN.matchAll(/adminRouter\.(get|post|put|patch|delete)\('([^']+)'/g)];
    starts.forEach((m, i) => {
      const body = ADMIN.slice(m.index, starts[i + 1]?.index ?? ADMIN.length);
      if (m[1] === 'post' && m[2] === '/tenants') {
        expect(body).toMatch(/requireRole\('superadmin'\)/);
        expect(body).toMatch(/user\(c\)\?\.role !== 'superadmin'/);
        expect(body).toMatch(/c\.req\.query\('tenantId'\)/);
        expect(body).toMatch(/tenant_scope_not_allowed/);
        expect(body).toMatch(/provisionTenant\(/);
        return;
      }
      expect(/requireTenant\(c\)|setAiPaused\(c,/.test(body),
        `${m[1].toUpperCase()} ${m[2]} no llama requireTenant(c): podría operar sin tenant`).toBe(true);
    });
    const provisioning = read('worker/tenant-provisioning.ts');
    expect(provisioning).toMatch(/ALLOWED_FIELDS = new Set\(\[/);
    expect(provisioning).not.toMatch(/'(tenantId|tenant_id)'/);
  });

  it('tenantScope: no-superadmin jamás cambia de tenant; superadmin solo vía ?tenantId=', () => {
    const tsScope = slice(MIDDLEWARE, 'export const tenantScope');
    expect(tsScope).toMatch(/requested !== user\.tenantId/);
    expect(tsScope).toMatch(/tenant_forbidden/);
    expect(tsScope).toMatch(/user\.role === 'superadmin'/);
    expect(tsScope).toMatch(/c\.set\('tenantId', user\.tenantId\)/);
    // Usuario no-superadmin sin tenant = dato corrupto, fail-closed en sesión.
    expect(SESSION).toMatch(/if \(role !== 'superadmin' && !tenantId\) return null/);
    expect(SESSION).toMatch(/isRole\(role\)/);
  });

  it('requireRole: superadmin pasa siempre; el resto debe estar listado explícitamente', () => {
    const rr = slice(MIDDLEWARE, 'export function requireRole', 'const SAFE_METHODS');
    expect(rr).toMatch(/user\.role !== 'superadmin' && !roles\.includes\(user\.role\)/);
    expect(ADMIN).toMatch(/const adminOnly = requireRole\('clinic_admin'\)/);
  });

  it('endpoints sensibles son adminOnly (clinic_admin/superadmin)', () => {
    const sensitive: Array<[string, string]> = [
      ['get', '/patients/export.csv'], ['post', '/services'], ['patch', '/services/:id'],
      ['delete', '/services/:id'], ['put', '/business-hours'], ['get', '/payments'],
      ['get', '/finance/summary'], ['get', '/settings/:key'], ['put', '/settings/:key'],
      ['get', '/integrations'], ['post', '/integrations/:provider/test'],
      ['get', '/automations'], ['put', '/automations'], ['get', '/templates'],
      ['put', '/templates'], ['get', '/notification-logs'], ['get', '/ai-settings'],
      ['put', '/ai-settings'], ['get', '/knowledge-base'], ['post', '/knowledge-base'],
      ['delete', '/knowledge-base/:id'],
    ];
    for (const [method, path] of sensitive) {
      const r = route(method, path);
      expect(r, `Ruta no encontrada: ${method.toUpperCase()} ${path}`).toBeTruthy();
      expect(r!.middleware, `${method.toUpperCase()} ${path} debe llevar adminOnly`).toMatch(/^adminOnly,/);
    }
  });

  it('roles operativos acotados: bloqueos (admin/doctora) y alta de pagos (admin/recepción)', () => {
    expect(route('post', '/blocked-slots')!.middleware).toMatch(/requireRole\('clinic_admin', 'doctor'\)/);
    expect(route('delete', '/blocked-slots/:id')!.middleware).toMatch(/requireRole\('clinic_admin', 'doctor'\)/);
    expect(route('post', '/payments')!.middleware).toMatch(/requireRole\('clinic_admin', 'receptionist'\)/);
    // Recepción no puede inventar reembolsos/gastos/fechas: eso es solo admin.
    const pay = slice(ADMIN, "adminRouter.post('/payments'", "adminRouter.get('/finance/summary'");
    expect(pay).toMatch(/const status = isAdmin\(c\) &&/);
    expect(pay).toMatch(/const direction = isAdmin\(c\) &&/);
    expect(pay).toMatch(/paid_at: status === 'paid' \? \(isAdmin\(c\) \?/);
    // Dashboard: ingresos solo para admin.
    expect(ADMIN).toMatch(/\.\.\.\(isAdmin\(c\) \? \{ revenueThisMonthCents/);
  });

  it('conversaciones: abrir hilo/mark-read limpia unread tenant-scoped, misma superficie de roles', () => {
    // mark-read existe y NO es adminOnly: recepción/doctora atienden la
    // bandeja (misma superficie que lista/hilo/reply); el tenant sale de
    // requireTenant(c) y el UPDATE filtra tenant_id + id.
    const r = route('post', '/conversations/:id/mark-read');
    expect(r, 'Falta POST /conversations/:id/mark-read').toBeTruthy();
    expect(r!.middleware).not.toMatch(/^adminOnly,/);
    const mark = slice(ADMIN, "adminRouter.post('/conversations/:id/mark-read'", 'async function setAiPaused');
    expect(mark).toMatch(/requireTenant\(c\)/);
    expect(mark).toMatch(/markConversationRead\(db, tenant, id, conv\.unread_count\)/);
    const helper = slice(ADMIN, 'async function markConversationRead', "adminRouter.get('/conversations'");
    expect(helper).toMatch(/UPDATE conversations SET unread_count = MAX\(unread_count - \?, 0\)/);
    expect(helper).toMatch(/WHERE tenant_id = \? AND id = \?/);
    // Abrir el hilo (GET messages, contrato UI vigente) también limpia.
    const thread = slice(ADMIN, "adminRouter.get('/conversations/:id/messages'", "adminRouter.post('/conversations/:id/mark-read'");
    expect(thread).toMatch(/requireTenant\(c\)/);
    expect(thread).toMatch(/markConversationRead\(db, tenant, id, conv\.unread_count\)/);
  });

  it('onError admin: log solo nombre saneado, sin err/mensaje/stack/PII', () => {
    const onError = slice(ADMIN, 'adminRouter.onError', 'const adminOnly');
    expect(ADMIN).toMatch(/import \{ audit as auditLog, safeErrorName \} from '\.\.\/lib\/db'/);
    expect(onError).toMatch(/console\.error\('\[admin\] error no controlado:', safeErrorName\(err\)\)/);
    expect(onError).not.toMatch(/console\.error\([^)]*,\s*err\)/);
    expect(onError).not.toMatch(/err\.(message|stack|cause)/);
    expect(onError).toMatch(/code: 'internal_error'/);
  });

  it('HUECO REAL: el detalle de paciente no expone pagos a roles no-admin', () => {
    const r = route('get', '/patients/:id');
    const body = slice(ADMIN, "adminRouter.get('/patients/:id'", "adminRouter.patch('/patients/:id'");
    const gated = /^adminOnly,/.test(r!.middleware) || /isAdmin\(c\)/.test(body);
    expect(gated,
      'GET /patients/:id no lleva adminOnly ni condiciona con isAdmin(c), pero devuelve payments[] de la paciente. ' +
      'Eso salta la restricción de GET /payments y /finance/summary (adminOnly) y del dashboard (ingresos solo admin): ' +
      'doctor/receptionist pueden leer montos, métodos y notas de pago paciente por paciente. ' +
      'Corrección: incluir payments solo si isAdmin(c) (o mover la ruta a adminOnly si negocio lo decide).',
    ).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Settings allowlist                                                  */
/* ------------------------------------------------------------------ */

describe('QA tenant: settings allowlist', () => {
  it('público /site: solo claves site|faq|privacy, is_public=1 y del tenant', () => {
    expect(PUBLIC).toMatch(/FROM settings\s+WHERE tenant_id = \? AND is_public = 1 AND key IN \('site','faq','privacy'\)/);
    expect(PUBLIC).toMatch(/const settings: Record<string, unknown> = \{ site: null, faq: null, privacy: null \}/);
  });

  it('admin /settings/:key: allowlist exacta site|faq|privacy en GET y PUT, con rechazo', () => {
    const occurrences = ADMIN.match(/\['site', 'faq', 'privacy'\]\.includes\(key\)/g) ?? [];
    expect(occurrences.length, 'GET y PUT /settings/:key deben validar la allowlist').toBeGreaterThanOrEqual(2);
    expect(ADMIN).toMatch(/settings_key_not_allowed/);
    // Las claves dedicadas no se cuelan por esta ruta.
    const settingsRoute = slice(ADMIN, "adminRouter.get('/settings/:key'", '// ============================ CONVERSACIONES');
    for (const k of ['automations', 'templates', 'ai-settings', 'knowledge-base', 'booking']) {
      expect(settingsRoute.includes(`'${k}'`), `/settings/:key no debe aceptar '${k}'`).toBe(false);
    }
    // Tope de tamaño del JSON guardado.
    expect(settingsRoute).toMatch(/64 \* 1024/);
  });

  it('putSetting marca is_public solo para site|faq|privacy y lo actualiza en conflicto', () => {
    const put = slice(ADMIN, 'async function putSetting', '// ---------- Fechas');
    expect(put).toMatch(/const isPublic = \['site', 'faq', 'privacy'\]\.includes\(key\) \? 1 : 0/);
    expect(put).toMatch(/ON CONFLICT\(tenant_id, key\) DO UPDATE SET value = excluded\.value/);
    expect(put).toMatch(/is_public = excluded\.is_public/);
    const get = slice(ADMIN, 'async function getSetting', 'async function putSetting');
    expect(get).toMatch(/WHERE tenant_id = \? AND key = \?/);
  });

  it('settings.site público: doctorPhotoUrl, teléfono y enlaces validados en servidor al guardar', () => {
    // La validación de la foto ya no es solo del editor: PUT /settings/site
    // la exige (/images same-origin o https) antes de persistir público.
    const put = slice(ADMIN, "adminRouter.put('/settings/:key'", '// ============================ CONVERSACIONES');
    expect(put).toMatch(/siteContactError\(value\)/);
    expect(put).toMatch(/siteDoctorPhotoError\(value\)/);
    expect(put).toMatch(/invalid_doctor_photo_url/);
    expect(put).toMatch(/normalizeSitePublicFields\(value\)/);
    const photo = slice(ADMIN, 'function validDoctorPhotoUrl', "adminRouter.get('/settings/:key'");
    expect(photo).toMatch(/\\\/images\\\//);
    expect(photo).toMatch(/https:\\\/\\\//);
    expect(photo).toMatch(/url\.username/);
    expect(photo).toMatch(/doctor_photo_url/);
    // messengerUrl/mapUrl (+ alias snake): safeHttpsUrl del front dejaba
    // credenciales user:pass@ en la copia pública; el servidor exige
    // https:// canónico con host, sin userinfo/espacios/comillas/
    // controles, y rechaza 400 con código por campo antes de guardar.
    expect(put).toMatch(/sitePublicUrlError\(value\)/);
    expect(put).toMatch(/fail\(c, 400, urlError\.error, urlError\.code\)/);
    // La validación va ANTES de putSetting: un 400 no pisa lo guardado.
    expect(put.indexOf('sitePublicUrlError(value)')).toBeLessThan(put.indexOf('putSetting('));
    const links = slice(ADMIN, 'function validSitePublicHttpsUrl', "adminRouter.get('/settings/:key'");
    expect(links).toMatch(/https:\\\/\\\//);
    expect(links).toMatch(/url\.hostname/);
    expect(links).toMatch(/url\.username \|\| url\.password/);
    expect(links).toMatch(/authority\.includes\('@'\)/);
    for (const key of ['messengerUrl', 'messenger_url', 'mapUrl', 'map_url']) {
      expect(links, `alias ${key} sin validar`).toContain(`'${key}'`);
    }
    expect(links).toMatch(/invalid_messenger_url/);
    expect(links).toMatch(/invalid_map_url/);
    // Lo guardado es lo validado, recortado, también en los enlaces.
    const normalize = slice(ADMIN, 'function normalizeSitePublicFields', "adminRouter.get('/settings/:key'");
    for (const key of ['messengerUrl', 'messenger_url', 'mapUrl', 'map_url']) {
      expect(normalize, `${key} sin recortar al guardar`).toContain(`'${key}'`);
    }
  });

  it('auditoría admin delega en audit() de lib/db (sanitizador), sin metadata cruda', () => {
    // El helper propio insertaba metadata_json con JSON.stringify(meta)
    // vía insertRow, saltándose el sanitizador recursivo de lib/db que
    // descarta password/token/psid/email/phone/nombres/cuerpo y valida
    // acción/entidad/ids. Ahora delega y además redacta valores string
    // con forma de correo/teléfono/PSID/credencial aunque la clave sea
    // inocua.
    expect(ADMIN).toMatch(/import \{ audit as auditLog, safeErrorName \} from '\.\.\/lib\/db'/);
    const helper = slice(ADMIN, 'async function audit(c: Ctx', '// ---------- Settings');
    expect(helper).toMatch(/await auditLog\(c\.env\.DB, \{/);
    expect(helper).toMatch(/tenantId: tenant/);
    expect(helper).toMatch(/scrubAuditMetaValue\(meta \?\? \{\}, 0\)/);
    expect(helper).toMatch(/actor_role: user\(c\)\?\.role/);
    expect(helper).toMatch(/via_superadmin: user\(c\)\?\.role === 'superadmin'/);
    expect(helper).not.toMatch(/insertRow\(c\.env\.DB, 'audit_logs'/);
    expect(helper).not.toMatch(/metadata_json: JSON\.stringify/);
    const scrub = slice(ADMIN, 'const AUDIT_PII_VALUE', 'async function audit(c: Ctx');
    expect(scrub).toMatch(/\[redactado\]/);
    expect(scrub).toMatch(/bearer/);
    // Ningún caller pasa PII como metadata: solo enums/conteos/ids.
    for (const call of ADMIN.matchAll(/await audit\(c, tenant, [^;]+;/gs)) {
      expect(call[0], `metadata de auditoría con posible PII: ${call[0].slice(0, 120)}`)
        .not.toMatch(/\b(email|phone|psid|password|token|secret|fullName|patientName|body|notes|reason)\s*:/);
    }
  });

  it('claves dedicadas se escriben con objetos limpios (sin spread del input)', () => {
    const aiPut = slice(ADMIN, "adminRouter.put('/ai-settings'", "adminRouter.get('/knowledge-base'");
    expect(aiPut).toMatch(/const clean = \{/);
    expect(aiPut).not.toMatch(/\.\.\.input/);
    expect(aiPut).toMatch(/putSetting\(c\.env\.DB, tenant, 'ai-settings', clean\)/);
    // Guardar no borra mainOffer/rules sembrados ni enciende la IA sola:
    // se preservan los guardados si el payload no los trae y enabled solo
    // es true con true explícito.
    expect(aiPut).toMatch(/enabled: input\.enabled === true/);
    expect(aiPut).not.toMatch(/enabled: input\.enabled !== false/);
    expect(aiPut).toMatch(/cleanMainOffer\(saved\.mainOffer\)/);
    expect(aiPut).toMatch(/str\(saved\.rules\) \|\| DEFAULT_AI\.rules/);
    expect(aiPut).toMatch(/getSetting\(c\.env\.DB, tenant, 'ai-settings'\)/);
    const autoPut = slice(ADMIN, "adminRouter.put('/automations'", 'const DEFAULT_TEMPLATES');
    expect(autoPut).toMatch(/const clean = list\.map/);
    const tplPut = slice(ADMIN, "adminRouter.put('/templates'", "adminRouter.get('/notification-logs'");
    expect(tplPut).toMatch(/const clean = list\.map/);
  });
});

/* ------------------------------------------------------------------ */
/* Salidas sin manage_token_hash ni secretos                           */
/* ------------------------------------------------------------------ */

const SECRET_NAMES = [
  'DEEPSEEK_API_KEY', 'META_PAGE_ACCESS_TOKEN', 'META_APP_SECRET',
  'META_VERIFY_TOKEN', 'RESEND_API_KEY', 'TURNSTILE_SECRET_KEY',
  'SESSION_SECRET', 'GOOGLE_CLIENT_SECRET', 'TOKEN_ENCRYPTION_KEY',
];

describe('QA tenant: salidas sin hashes ni secretos', () => {
  it('ningún c.json de rutas/index menciona hashes ni nombres de secretos', () => {
    for (const [file, src] of [['admin.ts', ADMIN], ['public.ts', PUBLIC], ['auth.ts', AUTH], ['index.ts', INDEX]] as const) {
      for (const line of src.split('\n')) {
        if (!line.includes('c.json')) continue;
        expect(line, `${file}: c.json con hash/secreto: ${line.trim()}`).not.toMatch(
          /manage_token_hash|manageTokenHash|password_hash|mfa_secret|token_hash/);
        for (const s of SECRET_NAMES) {
          // Solo se tolera el booleano !!env.X (configured), jamás el valor.
          if (line.includes(s)) expect(line, `${file}: secreto en salida: ${line.trim()}`).toMatch(new RegExp(`!!env\\.${s}`));
        }
      }
    }
    // Nunca interpolar un secreto de env en un string de salida.
    for (const src of [ADMIN, PUBLIC, AUTH, INDEX, APPTS, AVAIL]) {
      expect(src).not.toMatch(/\$\{(c\.)?env\.[A-Z_]*(KEY|TOKEN|SECRET)/);
    }
  });

  it('integraciones reportan solo configured/status/detail, sin valores de credenciales', () => {
    const integ = slice(ADMIN, 'async function integrations(c: Ctx, tenant: string)', "adminRouter.get('/integrations'");
    const configured = integ.match(/configured: !!/g) ?? [];
    expect(configured.length, 'Cada proveedor debe reportar configured como booleano').toBeGreaterThanOrEqual(4);
    expect(integ).not.toMatch(/\$\{env\./);
    const aiGet = slice(ADMIN, "adminRouter.get('/ai-settings'", "adminRouter.put('/ai-settings'");
    // DeepSeek usable = clave recortada presente y sin demo/contradicción;
    // nunca el valor de la clave en la salida.
    expect(aiGet).toMatch(/configured: !!deepseekUsable/);
    expect(aiGet).toMatch(/cuenta DeepSeek con saldo, sin clave cargada/);
    // Default del panel = modelo vigente del motor; el legado retirado
    // solo puede aparecer como nombre a normalizar, nunca como default.
    expect(ADMIN).toMatch(/model: 'deepseek-flash'/);
    expect(ADMIN).not.toMatch(/model: 'deepseek-chat'/);
    expect(ADMIN).toMatch(/panelAiModel\(merged\.model\)/);
    expect(ADMIN).toMatch(/model: panelAiModel\(input\.model\)/);
    // Health: solo entorno conocido (o 'unknown'), bandera demo fail-closed
    // (misma regla que el guard de login demo) y booleanos de bindings;
    // nada sensible ni valores de vars tal cual.
    expect(INDEX).toMatch(/service: 'pandito-medical-ai',/);
    expect(INDEX).toMatch(/env: KNOWN_ENVS\.has\(appEnv\) \? appEnv : 'unknown',/);
    // demo nace false y solo sube con la regla del guard; si leer las
    // vars truena, catch fail-closed (mejora paralela).
    expect(INDEX).toMatch(/let demo = false;\s+try \{\s+demo = !isDemoAccessBlocked\(c\.env, `health\$\{DEMO_EMAIL_SUFFIX\}`\);\s+\} catch \{\s+demo = false;\s+\}/);
    // Bindings: solo booleanos de utilizabilidad (método presente), sin ids.
    expect(INDEX).toMatch(
      /const bindings = \{\s+db: bindingUsable\(\(\) => c\.env\?\.DB, \['prepare'\]\),\s+media: bindingUsable\(\(\) => c\.env\?\.MEDIA, \['get', 'put'\]\),\s+assets: bindingUsable\(\(\) => c\.env\?\.ASSETS, \['fetch'\]\),\s+\};/);
    expect(INDEX).not.toMatch(/env: c\.env\.APP_ENV|demo: c\.env\.DEMO_MODE/);
  });

  it('APPT_SELECT y la vista pública manage mapean columnas explícitas (sin hash)', () => {
    const apptSelect = slice(ADMIN, 'const APPT_SELECT', 'async function apptSelect');
    expect(apptSelect).not.toMatch(/manage_token_hash|a\.\*/);
    const manage = slice(PUBLIC, "publicRouter.get('/manage/:token'", "publicRouter.post('/manage/:token/cancel'");
    expect(manage).toMatch(/appointment: \{\s+id: a\.id,/);
    // Nunca esparcir la fila de la cita ni el objeto managed completo
    // (traería manage_token_hash/notas); ...managed.site es solo el
    // contacto público parseado de settings.site.
    expect(manage).not.toMatch(/\.\.\.a\b|\.\.\.managed\.appointment|\.\.\.managed\s*[,}]|manage_token_hash/);
    // La creación devuelve el token en claro SOLO a quien reservó; nunca su hash.
    const created = slice(APPTS, 'export async function createAppointment', '/* ------------------------------------------------------------------ */\n/* Manage token');
    expect(created).toMatch(/manageToken,/);
    expect(created).not.toMatch(/return \{[^}]*manageTokenHash/);
  });

  it('el payload persistido de notificaciones sanea claves de manage token', () => {
    const forbidden = slice(APPTS, 'const FORBIDDEN_PAYLOAD_KEYS', 'export function sanitizeNotificationPayload');
    for (const k of ['manageToken', 'manage_token', 'manageUrl', 'manage_url', 'managePath', 'manage_path']) {
      expect(forbidden, `FORBIDDEN_PAYLOAD_KEYS debe incluir ${k}`).toContain(`'${k}'`);
    }
    expect(APPTS).toMatch(/const safePayload = sanitizeNotificationPayload\(args\.payload\)/);
  });

  it('auth devuelve solo {id,email,role,tenantId}; password_hash nunca sale', () => {
    expect(SESSION).toMatch(/return \{ id: userId, email, role, tenantId \}/);
    expect(AUTH).toMatch(/return c\.json\(\{ user \}\)/);
    expect(AUTH).not.toMatch(/c\.json\([^)]*password_hash/);
    // Mensajes admin: metadata_json se retira, solo se expone delivery.
    expect(ADMIN).toMatch(/const \{ metadata_json: _mj, metadataJson: _mJ, \.\.\.rest \} = m/);
  });

  it('HUECO REAL (latente): findByManageToken no debe leer la fila completa con SELECT *', () => {
    expect(APPTS,
      'findByManageToken hace SELECT * FROM appointments (incluye manage_token_hash, notes, consent_*) y ' +
      'getManagedAppointment devuelve esa fila completa como appointment (el tipo AppointmentRow ni declara el hash). ' +
      'Hoy routes/public.ts mapea campos explícitos y NO filtra el hash por HTTP, pero cualquier caller futuro que ' +
      'devuelva/spread esa fila lo expone. Corrección: lista explícita de columnas sin manage_token_hash en findByManageToken.',
    ).not.toMatch(/SELECT \* FROM appointments WHERE manage_token_hash/);
  });
});

/* ------------------------------------------------------------------ */
/* CSRF montado                                                        */
/* ------------------------------------------------------------------ */

describe('QA tenant: CSRF montado', () => {
  it('worker/index.ts monta requireSameOrigin en auth y admin ANTES de los routers', () => {
    const authUse = INDEX.indexOf("app.use('/api/auth/*',requireSameOrigin)");
    const adminUse = INDEX.indexOf("app.use('/api/admin/*',requireSameOrigin)");
    expect(authUse, 'Falta CSRF en /api/auth/*').toBeGreaterThanOrEqual(0);
    expect(adminUse, 'Falta CSRF en /api/admin/*').toBeGreaterThanOrEqual(0);
    expect(authUse).toBeLessThan(INDEX.indexOf("app.route('/api/auth'"));
    expect(adminUse).toBeLessThan(INDEX.indexOf("app.route('/api/admin'"));
    // Público/webhooks quedan fuera a propósito (reserva cross-origin / firma Meta).
    expect(INDEX).not.toMatch(/app\.use\('\/api\/(public|webhooks)/);
  });

  it('requireSameOrigin es fail-closed en mutaciones (sin Origin/Referer válido = 403)', () => {
    const csrf = slice(MIDDLEWARE, 'const SAFE_METHODS', 'export const tenantScope');
    expect(csrf).toMatch(/SAFE_METHODS = new Set\(\['GET', 'HEAD', 'OPTIONS'\]\)/);
    // Origin manda; Referer solo como respaldo si falta Origin (en una
    // línea o vía const origin intermedia, misma semántica).
    expect(csrf).toMatch(/c\.req\.header\('origin'\)[\s\S]{0,80}?\?\? c\.req\.header\('referer'\)/);
    expect(csrf).toMatch(/source\.trim\(\)\.toLowerCase\(\) === 'null'/);
    expect(csrf).toMatch(/csrf_forbidden/);
    expect(csrf).toMatch(/sourceHost !== host/);
    // Cookie de sesión: HttpOnly + Secure + SameSite=Lax (defensa en profundidad).
    expect(SESSION).toMatch(/httpOnly: true/);
    expect(SESSION).toMatch(/secure: true/);
    expect(SESSION).toMatch(/sameSite: 'Lax'/);
  });
});

/* ------------------------------------------------------------------ */
/* Demo guard en producción                                            */
/* ------------------------------------------------------------------ */

describe('QA tenant: demo guard en producción', () => {
  it('login bloquea cuentas demo con APP_ENV=production o DEMO_MODE=false, sin enumerar', () => {
    // Guard unificado en worker/auth/demo-guard.ts: auth lo importa y lo
    // aplica al login, sin copia local que pueda divergir.
    expect(AUTH).toMatch(/import \{ isDemoAccessBlocked(?:, \w+)? \} from '..\/auth\/demo-guard'/);
    expect(AUTH).toMatch(/const demoBlocked = isDemoAccessBlocked\(c\.env, input\.email\)/);
    expect(AUTH).not.toMatch(/function isDemoLoginBlocked/);
    expect(DEMO_GUARD).toMatch(/DEMO_EMAIL_SUFFIX = '@demo\.panditomedical\.ai'/);
    const guard = slice(DEMO_GUARD, 'export function isDemoAccessBlocked');
    expect(guard).toMatch(/appEnv === 'production' \|\| demoMode === 'false'/);
    // Bloqueada = verifica contra hash señuelo y responde el 401 genérico.
    expect(AUTH).toMatch(/!demoBlocked && row && typeof row\.password_hash === 'string'/);
    expect(AUTH).toMatch(/const passwordOk = passwordVerified && !demoBlocked/);
    // La UI solo muestra el acceso demo en modo demo (y no durante
    // el paso 2 MFA: {demo && !mfaChallenge && (...)}).
    expect(ADMIN_APP.indexOf('{demo && !mfaChallenge && (')).toBeGreaterThanOrEqual(0);
    expect(ADMIN_APP.indexOf('{demo && !mfaChallenge && (')).toBeLessThan(ADMIN_APP.indexOf('admin@demo.panditomedical.ai'));
    // wrangler declara el entorno explícitamente (hoy demo; producción debe voltear ambas).
    expect(WRANGLER).toMatch(/"APP_ENV":\s*"(demo|production)"/);
    expect(WRANGLER).toMatch(/"DEMO_MODE":\s*"(true|false)"/);
    for (const s of SECRET_NAMES) {
      expect(WRANGLER.includes(s), `${s} no debe vivir en wrangler.jsonc`).toBe(false);
    }
  });

  it('dashboard reporta demo con la misma regla fail-closed que health (demo-guard)', () => {
    expect(ADMIN).toMatch(/demo: !isDemoAccessBlocked\(c\.env, `dashboard\$\{DEMO_EMAIL_SUFFIX\}`\)/);
    expect(ADMIN).not.toMatch(/demo: c\.env\.DEMO_MODE === 'true'/);
    expect(INDEX).toMatch(/demo = !isDemoAccessBlocked\(c\.env, `health\$\{DEMO_EMAIL_SUFFIX\}`\)/);
  });

  it('guard demo fail-closed si faltan APP_ENV/DEMO_MODE o traen valores no estándar', () => {
    const guard = slice(DEMO_GUARD, 'export function isDemoAccessBlocked');
    // Sin señal demo explícita (DEMO_MODE='true' o APP_ENV='demo') bloquea;
    // la señal negativa explícita gana ante contradicción.
    expect(guard).toMatch(/return demoMode !== 'true' && appEnv !== 'demo'/);
    // Negativa explícita gana, incluido DEMO_MODE=false booleano (mejora
    // paralela fail-closed: apagar la demo gana aunque la var no sea string).
    expect(guard).toMatch(/if \(appEnv === 'production' \|\| demoMode === 'false' \|\| env\?\.DEMO_MODE === false\) return true/);
    expect(AUTH).toMatch(/isDemoAccessBlocked\(c\.env, input\.email\)/);
  });

  it('HUECO REAL: una sesión demo ya creada no sobrevive al pasar a producción', () => {
    const sessionPath = MIDDLEWARE + SESSION;
    const rechecked = /demo\.panditomedical|DEMO_MODE|APP_ENV/.test(sessionPath);
    expect(rechecked,
      'El guard demo vive solo en POST /login. requireAuth/getSessionUser no revisan entorno ni dominio demo, ' +
      'y la sesión dura 7 días: si se voltea DEMO_MODE=false/APP_ENV=production tras usar la demo, ' +
      'una cookie demo (incluida superadmin) sigue válida hasta expirar. ' +
      'Corrección: revalidar el guard al resolver la sesión (o revocar sesiones demo al desplegar producción) y probarlo.',
    ).toBe(true);
  });
});
