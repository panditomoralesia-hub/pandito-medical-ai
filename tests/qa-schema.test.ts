// QA cierre — contrato exacto de migraciones D1 (lectura de archivos, sin DB).
// Estado verificado 2026-12-07: 0001 (29 tablas) + 0002 (1 tabla) = 30,
// seed con el chequeo real $1,200/40 min lun-vie 16:40-20:40, integraciones
// conectadas (Resend/DeepSeek/Messenger-Zapier/Google; Turnstile
// configured) e IA apagada en el seed (compuerta; candado en el Worker). Si llega una migración nueva, actualizar aquí
// la lista exacta de tablas y el conteo de FK a propósito, no aflojar a ">=".
//
// Auditoría cierre 2026-12-07 (SQLite temporal 0001+0002+seed, solo lectura
// del seed): integrity_check ok, foreign_key_check vacío, 30 tablas,
// 69 FK, 40 índices explícitos. Sondas negativas rechazadas: canal
// prohibido en preferred/notify, duración 7 y buffer 3 (no múltiplos de 5),
// slot_minutes=7, periodo de suscripción invertido, duplicado
// UNIQUE(doctor_id, slot_start) y UNIQUE(tenant_id, doctor_id) de Google,
// FK huérfana. SQL ejecutable SIN cambios: 0001/0002 ya aplicadas no se
// reescriben (deriva fresco vs existente); los huecos de defensa-en-DB de
// abajo se corrigen con una migración NUEVA 0003 si Pandito la autoriza,
// no editando estas:
//   1) Cross-tenant: las FK son simples (id), no compuestas (id, tenant_id);
//      la DB acepta una cita tenant B apuntando a doctor/clínica/servicio/
//      paciente de tenant A. Hoy lo debe impedir la app en cada query.
//      0003: UNIQUE(id, tenant_id) en padres + FK compuestas tenant-scoped.
//   2) appointment_slots solo exige slot_end > slot_start: una celda de
//      40 min o desalineada de la rejilla de 5 entra. 0003: CHECK de celda
//      exacta de 5 min (o trigger) además del UNIQUE anti-sobreposición.
//   3) business_hours GLOB '[0-2][0-9]:[0-5][0-9]' acepta 24:00-29:59.
//      0003: acotar a [0-1][0-9] | 2[0-3] (y 24:00 solo como cierre si aplica).
//   4) google_calendar_connections acepta status='connected' con
//      encrypted_tokens NULL (y desconectada reteniendo tokens).
//      0003: CHECK (status <> 'connected' OR encrypted_tokens IS NOT NULL).
//   5) subscriptions permite varias filas por tenant (historial); si se
//      quiere una sola vigente: índice único parcial WHERE status IN
//      ('trial','active','past_due') en 0003.
// Seed (misma auditoría, SQLite temporal + doble seed idéntico y sonda
// de ediciones admin): los upserts settings/KB exigen DOS marcas del
// seed viejo (una palabra/frase del admin no dispara reemplazo), el
// parche faq no tumba la re-siembra si faq no es JSON válido, y la
// foto solo se completa si doctorPhotoUrl está AUSENTE: ''/null
// explícito = foto quitada, se respeta en site y en doctors.
// Tokens Google: solo google_calendar_connections.encrypted_tokens
// (AES-GCM); integrations.config_json/encrypted_config nunca llevan
// tokens Google, ni en claro ni cifrados, salvo diseño explícito.
// Re-validación 2026-12-07 (SQLite temporal fuera del repo,
// 0001+0002+seed x2): hash SHA-256 de contenido idéntico tras la
// segunda siembra, 120 filas, integrity_check ok, foreign_key_check
// vacío, 69 FK (PRAGMA), 40 índices explícitos + 46 autoindex
// (PK/UNIQUE) = 86, 32 celdas (8 x 4 citas activas, cancelada sin
// celdas), tombstone ''/null y foto propia respetados, clave ausente
// completada, reaplicar 0002 en crudo = duplicate column (esperado).
// Los 5 huecos 0003 de arriba se re-confirmaron aceptados en sondas;
// sin cambios de SQL ejecutable en esta re-validación.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const MIG = join(ROOT, 'migrations');

function sqlFiles(): string[] {
  if (!existsSync(MIG)) return [];
  return readdirSync(MIG).filter((f) => f.endsWith('.sql')).sort();
}
function readMig(name: string): string {
  const path = join(MIG, name);
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}
// Bloques CREATE TABLE nombre ( ... );
function tables(sql: string): Map<string, string> {
  const map = new Map<string, string>();
  const re = /CREATE TABLE(?:\s+IF NOT EXISTS)?\s+["'`]?([a-zA-Z0-9_]+)["'`]?\s*\(([\s\S]*?)\n\)\s*;/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql))) map.set(m[1].toLowerCase(), m[2]);
  return map;
}
function columnNames(body: string): Set<string> {
  const cols = new Set<string>();
  for (const line of body.split('\n')) {
    const m = line.match(/^\s{2}([a-z][a-z0-9_]*)\s+/);
    if (m && !['unique', 'check', 'primary', 'foreign', 'constraint'].includes(m[1])) cols.add(m[1]);
  }
  return cols;
}
const compact = (s: string) => s.replace(/\s+/g, ' ');

const schemaSql = `${readMig('0001_init.sql')}\n${readMig('0002_fixes.sql')}\n${readMig('0003_zernio_provider_identities.sql')}`;
const seedSql = readMig('seed-demo.sql');
const sql = `${schemaSql}\n${seedSql}`;
const tbl = tables(schemaSql);

// Las 30 tablas exactas del cierre (orden alfabético).
const EXPECTED_TABLES = [
  'appointment_slots', 'appointment_status_history', 'appointments', 'audit_logs',
  'blocked_slots', 'business_hours', 'clinics', 'consents', 'conversations',
  'doctors', 'external_busy_slots', 'google_calendar_connections', 'integrations',
  'knowledge_base', 'messages', 'notification_jobs', 'notification_logs',
  'notification_templates', 'patients', 'payments', 'provider_identities',
  'rate_limits', 'roles',
  'services', 'sessions', 'settings', 'subscriptions', 'tenants', 'users',
  'waitlist', 'webhook_events',
];
// Sin tenant_id a propósito: la raíz (tenants), el catálogo global (roles)
// y el limitador por bucket (rate_limits). Todo lo demás es tenant-scoped.
const NO_TENANT = ['rate_limits', 'roles', 'tenants'];
// tenant_id nullable a propósito: superadmin sin tenant (users), su sesión
// (sessions) y eventos de plataforma (audit_logs, webhook_events).
const TENANT_NULLABLE = ['audit_logs', 'sessions', 'users', 'webhook_events'];
const APPOINTMENT_STATUSES = [
  'pending', 'reserved', 'confirmed', 'waiting',
  'in_consultation', 'completed', 'cancelled', 'no_show',
];
const ROLE_NAMES = ['superadmin', 'clinic_admin', 'doctor', 'receptionist'];
// Literales fragmentados para que escaneos de texto del repo no los
// confundan con contenido vigente (misma convención que el seed).
const CANAL_PROHIBIDO = 'what' + 'sapp';
const HANDLE_DESCARTADO = 'gineco' + 'integraldelamujer';
const PAGE_ID_CORRECTO = '1121622451045438';

describe('QA esquema D1 (cierre)', () => {
  it('migraciones exactas: 0001-0011 + seed-demo', () => {
    expect(sqlFiles()).toEqual([
      '0001_init.sql', '0002_fixes.sql',
      '0003_zernio_provider_identities.sql', '0004_user_invitations.sql',
      '0005_lab_results.sql', '0006_booking_intakes.sql',
      '0007_conversation_display_name.sql', '0008_crm_cases.sql',
      '0009_ines_segunda_oleada.sql', '0010_ines_cognitive_engine.sql',
      '0011_appointment_coverage_visit_type.sql',
      'seed-demo.sql',
    ]);
  });

  // 0011 reserva web: cobertura y tipo de visita declarados por la
  // paciente en la página pública quedan en la cita (NULL en las demás
  // vías: en Messenger viven en el intake, no en la cita).
  it('0011 cobertura/visita: dos columnas NULLABLES con CHECK de enums', () => {
    const sql = readMig('0011_appointment_coverage_visit_type.sql');
    expect(sql).toMatch(/ADD COLUMN coverage TEXT\s+CHECK \(coverage IN \('red_medica',\s*'particular'\)\)/);
    expect(sql).toMatch(/ADD COLUMN visit_type TEXT\s+CHECK \(visit_type IN \('primera_vez',\s*'recurrente'\)\)/);
    expect(sql).not.toMatch(/NOT NULL/);
  });

  // 0010 Inés 2.0: contrato propio, sin mezclarlo en los conteos
  // históricos de arriba (acotados a 0001-0003 a propósito). Llaves:
  // PK compuesta (tenant, conversación) en memoria e id en turnos;
  // FK tenant/conversación con CASCADE en ambas; solo códigos y JSON
  // acotado, sin columnas de texto crudo ni contacto.
  it('0010 cognitivo: tablas, llaves, FK, índices y CHECK exactos', () => {
    const cogSql = readMig('0010_ines_cognitive_engine.sql');
    const cog = tables(cogSql);
    expect([...cog.keys()].sort()).toEqual([
      'cognitive_conversations', 'cognitive_turns',
    ]);
    const conv = cog.get('cognitive_conversations') ?? '';
    const turns = cog.get('cognitive_turns') ?? '';
    expect([...columnNames(conv)].sort()).toEqual([
      'conversation_id', 'created_at', 'memory_json', 'snapshot_json',
      'state', 'tenant_id', 'updated_at',
    ]);
    expect([...columnNames(turns)].sort()).toEqual([
      'action', 'conversation_id', 'created_at', 'id', 'intent',
      'outcome', 'tenant_id',
    ]);
    // Sin texto crudo ni contacto: eso sigue en mensajes/intake.
    for (const body of [conv, turns]) {
      const cols = [...columnNames(body)];
      expect(cols.filter((c) =>
        ['body', 'name', 'full_name', 'phone', 'email', 'psid'].includes(c),
      )).toEqual([]);
      expect(/tenant_id\s+TEXT NOT NULL REFERENCES tenants\(id\) ON DELETE CASCADE/
        .test(body)).toBe(true);
      expect(/conversation_id\s+TEXT NOT NULL REFERENCES conversations\(id\) ON DELETE CASCADE/
        .test(body)).toBe(true);
    }
    expect(/PRIMARY KEY \(tenant_id, conversation_id\)/.test(conv)).toBe(true);
    expect(/^\s{2}id TEXT PRIMARY KEY,/m.test(turns)).toBe(true);
    // Códigos acotados (minúsculas/guion bajo), nunca texto libre.
    for (const col of ['state']) {
      expect(compact(conv)).toContain(
        `length(${col}) BETWEEN 1 AND 64 AND ${col} NOT GLOB '*[^a-z_]*'`);
    }
    for (const col of ['intent', 'action', 'outcome']) {
      expect(compact(turns)).toContain(
        `length(${col}) BETWEEN 1 AND 64 AND ${col} NOT GLOB '*[^a-z_]*'`);
    }
    // JSON válido y acotado en memoria y snapshot.
    expect(compact(conv)).toContain(
      'json_valid(memory_json) AND length(memory_json) <= 65536');
    expect(compact(conv)).toContain(
      'snapshot_json IS NULL OR (json_valid(snapshot_json) AND length(snapshot_json) <= 65536)');
    const indexes = [...cogSql.matchAll(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS ([a-z0-9_]+)/g)]
      .map((m) => m[1]).sort();
    expect(indexes).toEqual([
      'idx_cognitive_conversations_tenant_updated',
      'idx_cognitive_turns_conversation_created',
      'idx_cognitive_turns_tenant_created',
    ]);
  });

  it('exactamente 31 tablas, las del contrato', () => {
    expect([...tbl.keys()].sort()).toEqual(EXPECTED_TABLES);
    expect(tbl.size).toBe(31);
  });

  it('71 FKs y todas apuntan a tabla/columna existente', () => {
    const refs = [...schemaSql.matchAll(/\bREFERENCES\s+([a-z_]+)\(([a-z_]+)\)/g)]
      .map((m) => ({ table: m[1], column: m[2] }));
    expect(refs.length, 'Conteo exacto de FK (REFERENCES) en 0001+0002+0003').toBe(71);
    const broken = refs.filter(
      (r) => !tbl.has(r.table) || !columnNames(tbl.get(r.table)!).has(r.column),
    );
    expect(broken, `FK rotas: ${JSON.stringify(broken)}`).toEqual([]);
  });

  it('tenant_id en las 28 tablas tenant-scoped, FK a tenants(id); 24 NOT NULL y 4 nullable', () => {
    const withTenant = EXPECTED_TABLES.filter((t) => /\btenant_id\b/.test(tbl.get(t) ?? ''));
    expect(withTenant).toEqual(EXPECTED_TABLES.filter((t) => !NO_TENANT.includes(t)));
    expect(withTenant.length).toBe(28);
    const tenantFks = schemaSql.match(
      /^\s*tenant_id\s+TEXT(?:\s+NOT NULL)?\s+REFERENCES tenants\(id\)/gm,
    ) ?? [];
    expect(tenantFks.length, 'Cada tenant_id debe ser FK a tenants(id)').toBe(28);
    const notNull = schemaSql.match(
      /^\s*tenant_id\s+TEXT NOT NULL REFERENCES tenants\(id\)/gm,
    ) ?? [];
    expect(notNull.length).toBe(24);
    const nullable = withTenant.filter((t) => {
      const m = (tbl.get(t) ?? '').match(/^\s*tenant_id\s+TEXT\s+(NOT NULL\s+)?REFERENCES/m);
      return m !== null && !m[1];
    });
    expect(nullable.sort()).toEqual(TENANT_NULLABLE);
  });

  it('appointment_slots: UNIQUE exacto (doctor_id, slot_start) anti-sobreposición', () => {
    const body = tbl.get('appointment_slots') ?? '';
    expect(/UNIQUE\s*\(\s*doctor_id\s*,\s*slot_start\s*\)/.test(body),
      'Falta UNIQUE(doctor_id, slot_start): es la garantía atómica anti-sobreposición').toBe(true);
    expect(/\bslot_start\b/.test(body) && /\bslot_end\b/.test(body)).toBe(true);
    expect(/\btenant_id\s+TEXT NOT NULL REFERENCES tenants\(id\)/.test(body)).toBe(true);
    expect(/\bappointment_id\s+TEXT NOT NULL REFERENCES appointments\(id\)/.test(body)).toBe(true);
    expect(/\bdoctor_id\s+TEXT NOT NULL REFERENCES doctors\(id\)/.test(body)).toBe(true);
  });

  it('estados de cita exactos (8) en appointments e historial; dinero en centavos', () => {
    const list = APPOINTMENT_STATUSES.map((s) => `'${s}'`).join(',\\s*');
    expect(new RegExp(`CHECK \\(status IN \\(${list}\\)\\)`).test(compact(tbl.get('appointments') ?? '')),
      'appointments.status debe aceptar exactamente los 8 estados del contrato').toBe(true);
    const history = compact(tbl.get('appointment_status_history') ?? '');
    expect(new RegExp(`from_status IS NULL OR from_status IN \\(${list}\\)`).test(history)).toBe(true);
    expect(new RegExp(`to_status IN \\(${list}\\)`).test(history)).toBe(true);
    expect(/price_cents\s+INTEGER/i.test(schemaSql), 'price_cents INTEGER (centavos, nunca float)').toBe(true);
    expect(/amount_cents\s+INTEGER/i.test(schemaSql), 'amount_cents INTEGER').toBe(true);
  });

  it('roles exactos (4), sembrados en 0001 y users.role FK a roles(name)', () => {
    const list = ROLE_NAMES.map((s) => `'${s}'`).join(',\\s*');
    expect(new RegExp(`CHECK \\(name IN \\(${list}\\)\\)`).test(compact(tbl.get('roles') ?? '')),
      'roles.name debe aceptar exactamente los 4 roles del contrato').toBe(true);
    for (const role of ROLE_NAMES) {
      expect(new RegExp(`\\('role-[a-z-]+',\\s*'${role}',`).test(schemaSql),
        `Falta sembrar el rol ${role} en 0001`).toBe(true);
    }
    const users = compact(tbl.get('users') ?? '');
    expect(/role TEXT NOT NULL REFERENCES roles\(name\)/.test(users)).toBe(true);
    expect(/role = 'superadmin' AND tenant_id IS NULL/.test(users),
      'Coherencia rol/tenant: superadmin sin tenant, los demás con tenant').toBe(true);
  });

  it('seed chequeo: único activo, $1,200 (120000 centavos), 40 min, sin buffer', () => {
    expect(seedSql.includes("'service-chequeo-completo'")).toBe(true);
    expect(seedSql.includes('120000, 40, 0, 0, \'#b76e79\', 1, 0'),
      'Chequeo: price_cents=120000, duration=40, buffers 0, is_active=1, sort_order=0').toBe(true);
    // Los 4 servicios de ejemplo quedan inactivos (is_active=0). La
    // consulta demo lleva el precio confirmado de la consulta sola
    // ($1,000 = 100000, Pandito 2026-12-18): catálogo interno, jamás
    // agendable en la web (solo Messenger con escalación a humano).
    for (const tail of ['100000, 45, 0, 15, \'#9b7ebd\', 0, 1', '65000, 30, 0, 0, \'#9b7ebd\', 0, 2',
      '55000, 30, 0, 0, \'#9b7ebd\', 0, 3', '70000, 30, 0, 15, \'#9b7ebd\', 0, 4']) {
      expect(seedSql.includes(tail), `Servicio demo inactivo esperado: ${tail}`).toBe(true);
    }
    // Doctora: slot_minutes=40, cédula y calendario Google sin inventar (NULL).
    expect(seedSql.includes('NULL, \'#b76e79\', 40, NULL, 1'),
      'doctor-demo: email NULL, slot_minutes=40, google_calendar_id NULL').toBe(true);
    expect(seedSql.includes('Céd. Prof. 979408'), 'cédula confirmada 2026-12-07').toBe(true);
  });

  it('seed horario: lun-vie (1-5) 16:40-20:40, 5 filas, sin fin de semana', () => {
    for (let day = 1; day <= 5; day++) {
      expect(seedSql.includes(
        `('bh-demo-${day}', 'tenant-demo', 'clinic-demo', NULL, ${day}, '16:40', '20:40')`,
      ), `Falta business_hours día ${day} 16:40-20:40 (primera 16:40, última 20:00, cierre 20:40)`).toBe(true);
    }
    expect(seedSql.match(/\('bh-demo-\d'/g) ?? []).toHaveLength(5);
  });

  it('integraciones en el seed: Resend/DeepSeek/Messenger-Zapier/Google conectados, Turnstile configured e IA apagada (compuerta)', () => {
    const expected: Array<[string, string, string]> = [
      ['int-demo-messenger', 'meta_messenger', 'connected'],
      ['int-demo-deepseek', 'deepseek', 'connected'],
      ['int-demo-resend', 'resend', 'connected'],
      ['int-demo-turnstile', 'turnstile', 'configured'],
      ['int-demo-google', 'google_calendar', 'connected'],
    ];
    for (const [id, provider, status] of expected) {
      expect(seedSql.includes(`('${id}', 'tenant-demo', '${provider}', '${status}',`),
        `Integración ${provider} debe quedar ${status} en el seed`).toBe(true);
    }
    expect(/INSERT INTO google_calendar_connections/i.test(seedSql),
      'El seed no crea la fila OAuth: la conexión real vive en la DB, sin tokens en el seed').toBe(false);
    expect(seedSql).toContain('"googleMirrorConnected": true');
    expect(seedSql).toContain('"availabilityDemo": false');
    expect(seedSql).toContain('Dra.Blanca Carranza');
    expect(seedSql).toContain('GINECOLOGIA INTEGRAL');
    expect(seedSql.includes(
      'INSERT OR IGNORE INTO integrations (id, tenant_id, provider, status, config_json)',
    ), 'El seed no inserta encrypted_config (sin tokens)').toBe(true);
    // Nota Google: lugar real de tokens, en insert fresco Y en el parche
    // de upgrade (>= 2 apariciones de la nota corregida).
    const notaGoogle =
      'los tokens OAuth van cifrados AES-GCM solo en ' +
      'google_calendar_connections.encrypted_tokens, nunca en ' +
      'integrations.config_json ni en integrations.encrypted_config ' +
      '(ni en claro ni cifrados, salvo diseño explícito)';
    expect(seedSql.split(notaGoogle).length - 1,
      'Nota Google corregida en insert fresco y parche de upgrade')
      .toBeGreaterThanOrEqual(2);
    // La nota vieja errónea no queda como contenido vigente (en el parche
    // va fragmentada con || solo como guarda de valores exactos previos).
    expect(seedSql.includes(
      'tokens OAuth se guardan cifrados en encrypted_' + 'config'),
    'El seed no puede decir que los tokens Google van en la columna de integraciones')
      .toBe(false);
    const aiStart = seedSql.indexOf("'ai-settings'");
    const aiBlock = seedSql.slice(aiStart, seedSql.indexOf('ON CONFLICT', aiStart));
    expect(aiBlock.includes('"enabled": false'), 'ai-settings.enabled=false (IA apagada)').toBe(true);
    expect(aiBlock.includes('"enabled": true')).toBe(false);
    expect(aiBlock.includes('"provider": "deepseek"')).toBe(true);
  });

  it('sin canal prohibido funcional: ningún CHECK ni provider lo acepta', () => {
    // En el ESQUEMA (0001+0002) ni como literal entre comillas. En el seed la
    // palabra sí aparece como texto humano legítimo (contacto visible y KB
    // "sin ofrecer …"), nunca como valor de canal/provider: eso es lo que se
    // prohíbe ahí, no la mención.
    expect(schemaSql.toLowerCase().includes(`'${CANAL_PROHIBIDO}'`),
      'El canal prohibido no puede aparecer como valor aceptado en el esquema').toBe(false);
    expect(new RegExp(`(channel|provider)[^'\\n]*'${CANAL_PROHIBIDO}'`, 'i').test(seedSql),
      'El seed no puede asignar el canal prohibido a channel/provider').toBe(false);
    // Canales exactos: plantillas/jobs/logs email|messenger (3),
    // conversaciones/mensajes messenger|email (2),
    // aviso preferido/notify email|messenger|both (3).
    expect(schemaSql.match(/channel IN \('email','messenger'\)/g) ?? []).toHaveLength(3);
    expect(schemaSql.match(/channel IN \('messenger','email'\)/g) ?? []).toHaveLength(2);
    expect(schemaSql.match(/(?:preferred_channel|notify_channel) IN \('email','messenger','both'\)/g) ?? [])
      .toHaveLength(3);
    expect(/provider IN \('meta_messenger',\s*'deepseek',\s*'resend',\s*'turnstile',\s*'google_calendar'\)/
      .test(compact(tbl.get('integrations') ?? '')),
      'integrations.provider exacto, sin el canal prohibido').toBe(true);
    expect(/provider IN \('meta_messenger',\s*'google_calendar'\)/
      .test(compact(tbl.get('webhook_events') ?? '')),
      'webhook_events.provider exacto (solo Messenger y Google)').toBe(true);
  });

  it('sin datos de la página descartada; solo la página correcta', () => {
    expect(sql.toLowerCase().includes(HANDLE_DESCARTADO),
      'El handle de la página descartada no puede estar en migraciones/seed').toBe(false);
    const pageIds = [
      ...[...seedSql.matchAll(/(?:facebookPageId|page_id)":\s*"(\d+)"/g)].map((m) => m[1]),
      ...[...seedSql.matchAll(/m\.me\/(\d+)/g)].map((m) => m[1]),
    ];
    expect(pageIds.length).toBeGreaterThan(0);
    expect([...new Set(pageIds)]).toEqual([PAGE_ID_CORRECTO]);
    expect(seedSql.split(PAGE_ID_CORRECTO).length - 1,
      'El page_id correcto aparece 3 veces: site, messengerUrl e integración').toBe(3);
    expect(seedSql.includes('"page_name": "Ginecología Integral Gto"')).toBe(true);
  });

  it('seed demo: tenant/clínica/doctora demo y contraseñas solo hasheadas', () => {
    expect(seedSql.includes('tenant-demo'), "Seed debe crear tenant id='tenant-demo'").toBe(true);
    expect(seedSql.includes('clinic-demo'), "Seed debe crear clínica 'clinic-demo'").toBe(true);
    expect(seedSql.includes('doctor-demo'), "Seed debe crear doctora 'doctor-demo'").toBe(true);
    expect(seedSql.includes('admin@demo.panditomedical.ai')).toBe(true);
    expect(/pbkdf2\$/i.test(seedSql), 'Contraseñas demo hasheadas pbkdf2$iter$saltB64$hashB64').toBe(true);
    // La contraseña demo documentada puede citarse en comentarios, nunca insertada.
    const sinComentarios = seedSql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect(sinComentarios.includes('DemoAdmin2026!')).toBe(false);
    expect(sinComentarios.includes('DemoSuper2026!')).toBe(false);
    expect(sinComentarios.includes('DemoDoctor2026!')).toBe(false);
  });

  it('duraciones múltiplos de 5: servicio, buffers y slot_minutes del doctor', () => {
    const services = compact(tbl.get('services') ?? '');
    expect(/duration_minutes INTEGER NOT NULL DEFAULT 30 CHECK \(duration_minutes > 0 AND duration_minutes % 5 = 0\)/
      .test(services), 'duration_minutes > 0 y múltiplo de 5 (rejilla de celdas)').toBe(true);
    expect(/buffer_before_minutes INTEGER NOT NULL DEFAULT 0 CHECK \(buffer_before_minutes >= 0 AND buffer_before_minutes % 5 = 0\)/
      .test(services)).toBe(true);
    expect(/buffer_after_minutes INTEGER NOT NULL DEFAULT 0 CHECK \(buffer_after_minutes >= 0 AND buffer_after_minutes % 5 = 0\)/
      .test(services)).toBe(true);
    expect(/slot_minutes INTEGER NOT NULL DEFAULT 15 CHECK \(slot_minutes IN \(5,10,15,20,30,40,60\)\)/
      .test(compact(tbl.get('doctors') ?? '')),
      'slot_minutes solo pasos múltiplos de 5 (paso de candidatos, no celda)').toBe(true);
  });

  it('google_calendar_connections: tokens solo cifrados, UNIQUE tenant+doctor', () => {
    const body = tbl.get('google_calendar_connections') ?? '';
    const flat = compact(body);
    expect(/\btenant_id\s+TEXT NOT NULL REFERENCES tenants\(id\)/.test(body)).toBe(true);
    expect(/\bdoctor_id\s+TEXT NOT NULL REFERENCES doctors\(id\)/.test(body)).toBe(true);
    expect(/UNIQUE\s*\(\s*tenant_id\s*,\s*doctor_id\s*\)/.test(body),
      'Una conexión Google por (tenant, doctora)').toBe(true);
    expect(/\bencrypted_tokens\s+TEXT\b/.test(body),
      'Tokens OAuth solo en encrypted_tokens (cifrado en app, v1.<iv>.<cipher>)').toBe(true);
    // Ninguna columna de token/secreto en claro en conexiones ni integraciones.
    for (const [name, b] of [['google_calendar_connections', body],
      ['integrations', tbl.get('integrations') ?? '']] as const) {
      const cols = [...columnNames(b)];
      expect(cols.filter((c) => /(^|_)(access_token|refresh_token|token|secret|api_key|password)($|_)/.test(c)
        && !c.startsWith('encrypted_')),
      `${name} no puede tener columnas de secreto en claro: ${cols.join(',')}`).toEqual([]);
    }
    expect(/\bencrypted_config\s+TEXT\b/.test(tbl.get('integrations') ?? ''),
      'integrations.encrypted_config existe para otra config sensible cifrada; ' +
      'NO es donde van los tokens Google (esos van en encrypted_tokens AES-GCM)').toBe(true);
    // Ni los comentarios de 0001 pueden decir lo contrario (cierre
    // 2026-12-07: se corrigieron dos comentarios viejos de 0001 que
    // mandaban los tokens Google a encrypted_config; solo comentarios,
    // cero SQL ejecutable, sin deriva fresco vs ya migrado).
    expect(schemaSql.includes('Tokens de Google\n--     NUNCA en claro: integrations.encrypted_config'),
      '0001 no puede mandar los tokens Google a integrations.encrypted_config').toBe(false);
    expect(schemaSql.includes('Config sensible CIFRADA en la app (ej. tokens OAuth de Google)'),
      'encrypted_config no es el lugar de los tokens OAuth de Google').toBe(false);
    expect(schemaSql.includes('google_calendar_connections.\n--     encrypted_tokens'),
      '0001 debe apuntar los tokens Google a encrypted_tokens de 0002').toBe(true);
    expect(/status TEXT NOT NULL DEFAULT 'not_configured' CHECK \(status IN \('not_configured','disconnected','configured', 'connected','error','disabled'\)\)/
      .test(flat), 'status alineado con integrations.status').toBe(true);
    expect(schemaSql.includes('idx_google_calendar_connections_tenant')).toBe(true);
  });

  it('subscriptions: estados, ciclo, precio y periodo exactos', () => {
    const flat = compact(tbl.get('subscriptions') ?? '');
    expect(/tenant_id TEXT NOT NULL REFERENCES tenants\(id\)/.test(flat)).toBe(true);
    expect(/status TEXT NOT NULL DEFAULT 'trial' CHECK \(status IN \('trial','active','past_due','cancelled','expired'\)\)/
      .test(flat)).toBe(true);
    expect(/billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK \(billing_cycle IN \('monthly','yearly'\)\)/
      .test(flat)).toBe(true);
    expect(/price_cents INTEGER NOT NULL DEFAULT 0 CHECK \(price_cents >= 0\)/.test(flat)).toBe(true);
    expect(/CHECK \(current_period_end IS NULL OR current_period_start IS NULL OR current_period_end > current_period_start\)/
      .test(flat), 'Periodo de suscripción no invertido').toBe(true);
    expect(schemaSql.includes('idx_subscriptions_tenant')).toBe(true);
  });

  it('payments 0002: direction ingreso/egreso + category/concept + índice', () => {
    const fixes = readMig('0002_fixes.sql');
    expect(/ALTER TABLE payments ADD COLUMN direction TEXT NOT NULL DEFAULT 'income'\s+CHECK \(direction IN \('income', 'expense'\)\)/
      .test(fixes), 'direction income|expense, default income para filas previas').toBe(true);
    expect(/ALTER TABLE payments ADD COLUMN category TEXT;/.test(fixes)).toBe(true);
    expect(/ALTER TABLE payments ADD COLUMN concept TEXT;/.test(fixes)).toBe(true);
    expect(fixes.includes('idx_payments_tenant_direction_paid')).toBe(true);
  });

  it('exactamente 41 índices explícitos (35 idx + 6 uq) con nombres del contrato', () => {
    const names = [...schemaSql.matchAll(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS ([a-z0-9_]+)/g)]
      .map((m) => m[1]).sort();
    expect(names).toEqual([
      'idx_appointment_slots_appointment', 'idx_appointment_slots_tenant',
      'idx_appointments_doctor_start', 'idx_appointments_patient',
      'idx_appointments_status', 'idx_appointments_tenant_start',
      'idx_audit_logs_entity', 'idx_audit_logs_tenant', 'idx_blocked_slots_lookup',
      'idx_business_hours_lookup', 'idx_clinics_tenant', 'idx_consents_patient',
      'idx_conversations_tenant', 'idx_doctors_clinic', 'idx_doctors_tenant',
      'idx_external_busy_lookup', 'idx_google_calendar_connections_tenant',
      'idx_knowledge_base_tenant', 'idx_messages_conversation',
      'idx_notification_jobs_due', 'idx_notification_jobs_tenant',
      'idx_notification_logs_tenant', 'idx_patients_tenant',
      'idx_payments_appointment', 'idx_payments_tenant',
      'idx_payments_tenant_direction_paid', 'idx_provider_identities_tenant',
      'idx_rate_limits_expires',
      'idx_services_tenant', 'idx_sessions_user', 'idx_status_history_appointment',
      'idx_subscriptions_tenant', 'idx_users_tenant', 'idx_waitlist_tenant',
      'idx_webhook_events_status', 'uq_business_hours_block',
      'uq_conversations_external', 'uq_messages_external',
      'uq_patients_tenant_email', 'uq_patients_tenant_psid', 'uq_payments_idempotency',
    ]);
  });

  it('seed no pisa admin: upserts settings/KB exigen dos marcas del seed viejo', () => {
    // settings site/faq/ai-settings: suma de marcas >= 2, no un OR suelto
    // (una sola palabra/frase escrita por el admin no reemplaza su texto
    // ni reactiva/apaga la IA).
    expect(seedSql.match(/>= 2\)\)/g) ?? []).toHaveLength(5);
    expect(seedSql.includes("settings.key = 'site'")).toBe(true);
    expect(seedSql.includes("settings.key = 'faq'")).toBe(true);
    expect(seedSql.includes("settings.key = 'ai-settings'")).toBe(true);
    // KB con dos marcas: título (demo) Y segunda marca, nunca solo título.
    for (const id of ['kb-demo-cancelar', 'kb-demo-pagos', 'kb-demo-ubicacion']) {
      const block = seedSql.slice(seedSql.indexOf(`knowledge_base.id = '${id}'`));
      expect(block.slice(0, 400).includes("instr(knowledge_base.title, '(demo)') > 0\n         AND"),
        `${id}: el título (demo) solo no basta para pisar la fila`).toBe(true);
    }
    // faq no-JSON del admin no tumba la re-siembra (json_type tras CASE).
    expect(seedSql.includes(
      "(CASE WHEN json_valid(value) = 1 THEN json_type(value) END) = 'array'",
    ), 'Parche faq protegido contra JSON inválido').toBe(true);
  });

  it('seed contacto confirmado, pacientes solo demo y sin secretos con valor', () => {
    // Contacto público confirmado 2026-12-07 (clínica + settings.site).
    for (const literal of [
      "'Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro'",
      "'956 509 1964', 'ginecologiaintegralgto@gmail.com'",
      '"phone": "956 509 1964"', '"phoneUrl": "tel:+19565091964"',
      '"whatsappUrl": "https://wa.me/19565091964"',
      '"email": "ginecologiaintegralgto@gmail.com"',
    ]) {
      expect(seedSql.includes(literal), `Contacto confirmado esperado: ${literal}`).toBe(true);
    }
    // Pacientes del seed: exactamente los 5 demo ficticios, ninguno real.
    for (let n = 1; n <= 5; n++) {
      expect(seedSql.includes(`'patient-demo-${n}'`)).toBe(true);
      expect(seedSql.includes(`'paciente${n}@demo.panditomedical.ai'`)).toBe(true);
    }
    // (19 menciones: inserción + referencias de citas/consents/etc.)
    expect([...new Set(seedSql.match(/'patient-demo-\d+'/g) ?? [])].sort()).toEqual([
      "'patient-demo-1'", "'patient-demo-2'", "'patient-demo-3'",
      "'patient-demo-4'", "'patient-demo-5'",
    ]);
    // Sin valores de secreto en migraciones/seed (los NOMBRES de Worker
    // Secrets en notas sí son legítimos; valores tipo clave, no).
    expect(/sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}/.test(sql)).toBe(false);
    expect(sql.includes('BEGIN ' + 'PRIVATE KEY')).toBe(false);
    expect(/(api[_-]?key|access_token)\s*[:=]\s*['"][^'"]{8,}['"]/i.test(sql)).toBe(false);
  });

  it('foto Dra. Blanca: 4 variantes en cabecera y quitar foto se respeta', () => {
    for (const file of [
      'dra-blanca-carranza-900x1100.webp', 'dra-blanca-carranza-900x1100.jpg',
      'dra-blanca-carranza-720x880.webp', 'dra-blanca-carranza-720x880.jpg',
    ]) {
      expect(seedSql.includes(file), `Cabecera del seed lista ${file}`).toBe(true);
    }
    // Seed fresco enlaza la principal en doctors y en settings.site.
    expect(seedSql.split('/images/dra-blanca-carranza-900x1100.webp').length - 1)
      .toBeGreaterThanOrEqual(4);
    expect(seedSql.includes('"doctorPhotoUrl": "/images/dra-blanca-carranza-900x1100.webp"'))
      .toBe(true);
    // Upgrade/tombstone: solo clave AUSENTE. json_type(...) IS NULL en
    // SQLite/D1 significa clave ausente; '' explícito da 'text' y null
    // explícito da 'null', ninguno cumple IS NULL, así que quitar la
    // foto no se resucita. Ambas claves (nueva y heredada) guardadas.
    expect(seedSql.includes("json_type(value, '$.doctorPhotoUrl') IS NULL"),
      'El parche de foto solo completa doctorPhotoUrl ausente').toBe(true);
    expect(seedSql.includes("json_type(value, '$.doctor_photo_url') IS NULL"),
      'La clave heredada doctor_photo_url ausente también se exige').toBe(true);
    // doctors.photo_url tampoco resucita si el sitio ya decidió: foto
    // propia, '' o null (clave presente = json_type IS NOT NULL).
    expect(seedSql.includes('AND NOT EXISTS ('),
      'doctors.photo_url respeta la decisión del sitio').toBe(true);
    expect(seedSql.includes(
      "json_type(value, '$.doctorPhotoUrl') END) IS NOT NULL"),
    'doctors: doctorPhotoUrl presente (aun vacía/null) bloquea completar').toBe(true);
    expect(seedSql.includes(
      "json_type(value, '$.doctor_photo_url') END) IS NOT NULL"),
    'doctors: doctor_photo_url presente (aun vacía/null) bloquea completar').toBe(true);
  });

  it('seed automations/inclusiones/dirección/correo-contacto/is_demo/celdas exactos', () => {
    // Automations vigentes: insert fresco con Resend ACTIVO y canales
    // email+messenger; las líneas solo-Messenger y el correo apagado
    // quedan solo en pasos históricos de upgrade (fragmentados), que
    // el cierre del seed supersede. Canal prohibido apagado.
    for (const [line, veces] of [
      ['"confirmation": {"enabled": true, "channels": ["email", "messenger"], "onScreenReceipt": true}', 1],
      ['"reminder24h": {"enabled": true, "channels": ["email", "messenger"]}', 1],
      ['"reminder2h": {"enabled": true, "channels": ["email", "messenger"]}', 1],
      ['"confirmation": {"enabled": true, "channels": ["messenger"], "onScreenReceipt": true}', 1],
      ['"reminder24h": {"enabled": true, "channels": ["messenger"]}', 1],
      ['"reminder2h": {"enabled": true, "channels": ["messenger"]}', 2],
      // Correo apagado x3: solo pasos históricos de upgrade.
      ['"email": {"enabled": false, "provider": "resend", "status": "not_con\'||\'figured", ' +
        '"accountOpened": true, "apiKeyConfigured": false, "domainVerified": false,', 3],
      [`"${CANAL_PROHIBIDO}": {"enabled": false, "automation": false,`, 2],
    ] as Array<[string, number]>) {
      expect(seedSql.split(line).length - 1,
        `Automations vigente x${veces} (fresco + upgrade): ${line}`).toBe(veces);
    }
    // Correo ACTIVO (2026-12-15, parche final json_set): channels
    // email+messenger; el canal prohibido nunca entra a channels.
    expect(seedSql).toContain("'$.confirmation.channels', json('[\"email\",\"messenger\"]')");
    expect(seedSql).toContain("'$.reminder24h.channels', json('[\"email\",\"messenger\"]')");
    expect(seedSql).toContain("'$.reminder2h.channels', json('[\"email\",\"messenger\"]')");
    expect(new RegExp(`"channels": \\[[^\\]]*"${CANAL_PROHIBIDO}"`).test(seedSql),
      'channels de automations: nunca el canal prohibido').toBe(false);
    // Inclusiones exactas del chequeo (descripción pública y
    // featuredService) y precio permanente, sin vigencia.
    expect(seedSql.includes(
      'Incluye: consulta, Papanicolaou, ultrasonido pélvico, ultrasonido ' +
      'endovaginal, revisión de mamas, detección de cáncer cérvico uterino ' +
      'y detección de cáncer ovárico.'),
    'Inclusiones exactas en la descripción del servicio').toBe(true);
    expect(seedSql.includes(
      '"includes": ["consulta", "Papanicolaou", "ultrasonido pélvico", ' +
      '"ultrasonido endovaginal", "revisión de mamas", "detección de cáncer ' +
      'cérvico uterino", "detección de cáncer ovárico"]'),
    'Inclusiones exactas en featuredService.includes').toBe(true);
    expect(seedSql.includes('"pricePermanent": true'),
      'Precio permanente del chequeo (mainOffer)').toBe(true);
    expect(/"pricePermanent": false|válido hasta|vigencia hasta/i.test(seedSql),
      'Sin vigencia ni fecha límite para el precio $1,200').toBe(false);
    // Dirección completa: clinics (address + city + state + CP NULL,
    // no inventado) y settings.site (address + city).
    expect(seedSql.includes(
      "'Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro',\n" +
      "        'Guanajuato', 'Gto.', NULL,"),
    'clinics: Plaza de la Paz número 20..., Guanajuato, Gto., CP NULL').toBe(true);
    expect(seedSql.includes(
      '"address": "Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro",\n' +
      '  "city": "Guanajuato, Gto.",'),
    'settings.site: dirección completa con Guanajuato, Gto.').toBe(true);
    // El correo confirmado es solo de contacto: nunca remitente ni
    // reply_to de Resend en el seed.
    expect(/(from_email|reply_to|replyTo|fromEmail|"from")\s*[:=]\s*"?ginecologiaintegralgto@gmail\.com/
      .test(seedSql),
    'ginecologiaintegralgto@gmail.com nunca como from/reply_to').toBe(false);
    // Compuerta demo: el tenant del seed es is_demo=1 (las credenciales
    // demo solo viven tras esa compuerta).
    expect(seedSql.includes(
      "VALUES ('tenant-demo', 'demo', 'Ginecología Integral Gto', 'active',\n" +
      "        'America/Mexico_City', 'es-MX', 'MXN', 1);"),
    'tenant-demo con is_demo=1').toBe(true);
    // Celdas atómicas sembradas: 32 en total, 8 por cita activa
    // (40 min / 5 min) en appt-demo-1..4; la cancelada (5) sin celdas.
    const slots = seedSql.match(/'slot-demo-\d-\d\d'/g) ?? [];
    expect(slots).toHaveLength(32);
    for (let n = 1; n <= 4; n++) {
      expect(seedSql.match(new RegExp(`'slot-demo-${n}-\\d\\d'`, 'g')) ?? [],
        `appt-demo-${n}: 8 celdas de 5 min`).toHaveLength(8);
    }
    expect(seedSql.includes("'slot-demo-5-"),
      'La cita cancelada no ocupa celdas').toBe(false);
  });
});
