#!/usr/bin/env node
/**
 * Conversión tenant-demo -> tenant real (slug ginecologia, is_demo=0).
 *
 * SOLO genera SQL. Este script NO se conecta a D1, NO despliega, NO toca
 * secretos y NO quita el candado MESSENGER_TEST_PSID. El operador aplica
 * el SQL generado con wrangler siguiendo docs/TENANT-REAL.md, con
 * respaldo previo verificado y autorización de Pandito.
 *
 * Uso:
 *   node scripts/tenant-real-convert.mjs --emit /tmp/tenant-real
 *   node scripts/tenant-real-convert.mjs --emit /tmp/tenant-real \
 *        --google-orphans-cleared
 *   node scripts/tenant-real-convert.mjs --self-test
 *
 * --google-orphans-cleared es una ATESTACIÓN del operador: ya borró en
 * Google Calendar los eventos espejo de las citas de prueba (la purga en
 * D1 no borra eventos de Google). Sin esa bandera, si queda alguna cita
 * activa con google_event_id, el SQL de conversión es no-op completo
 * (salvo pausar la IA) para no dejar eventos fantasma bloqueando
 * horarios reales vía external_busy_slots.
 *
 * Decisiones (evidencia en docs/TENANT-REAL.md):
 * - El id interno sigue 'tenant-demo' a propósito: cambiarlo rompería
 *   FKs, google_calendar_connections y el enrutado Zapier/Messenger
 *   (integrations.config_json.page_id). Solo cambian slug e is_demo.
 * - Se purga TODO lo transaccional del tenant (pacientes, citas, pagos,
 *   conversaciones/mensajes incl. la de prueba de Pandito, lista de
 *   espera, consentimientos, jobs/logs, webhook_events): bajo el
 *   candado no hay pacientes reales y conservarlo contaminaría agenda,
 *   finanzas e historial de Inés. El respaldo previo es la vía de vuelta.
 * - Se preserva la configuración real: clínica, doctora (foto real),
 *   horarios, servicio estrella, settings (site/faq/privacy/automations/
 *   booking/ai-settings con Inés), KB, plantillas, integrations,
 *   google_calendar_connections y external_busy_slots reales.
 * - Usuarios demo (@demo.panditomedical.ai) se borran; el superadmin
 *   real se preserva y es puerta obligatoria (sin él no se convierte).
 * - La IA queda PAUSADA (ai-settings.enabled=false) al convertir; se
 *   reactiva a mano tras verificar. El candado no se toca aquí.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TENANT = 'tenant-demo';
const NEW_SLUG = 'ginecologia';

// Tenant en estado convertible: demo original o ya convertido (rerun).
const T = `EXISTS (SELECT 1 FROM tenants WHERE id = '${TENANT}'
  AND ((slug = 'demo' AND is_demo = 1) OR (slug = '${NEW_SLUG}' AND is_demo = 0)))`;

function guard(googleOrphansCleared) {
  return `(${T}
  AND EXISTS (SELECT 1 FROM users
    WHERE email NOT LIKE '%@demo.panditomedical.ai' AND is_active = 1)
  AND NOT EXISTS (SELECT 1 FROM tenants
    WHERE slug = '${NEW_SLUG}' AND id <> '${TENANT}')
  AND NOT EXISTS (SELECT 1 FROM appointments
    WHERE tenant_id = '${TENANT}' AND id NOT LIKE 'appt-demo-%'
      AND status IN ('pending','reserved','confirmed','waiting','in_consultation')
      AND starts_at > strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  AND NOT EXISTS (SELECT 1 FROM payments
    WHERE tenant_id = '${TENANT}' AND id NOT LIKE 'pay-demo-%' AND status = 'paid')${
    googleOrphansCleared
      ? ''
      : `
  AND NOT EXISTS (SELECT 1 FROM appointments
    WHERE tenant_id = '${TENANT}' AND google_event_id IS NOT NULL
      AND status IN ('pending','reserved','confirmed','waiting','in_consultation'))`
  })`;
}

const COUNTS = `
SELECT
  (SELECT slug || '|' || is_demo || '|' || status FROM tenants WHERE id = '${TENANT}') AS tenant,
  (SELECT COUNT(*) FROM tenants) AS tenants_total,
  (SELECT COUNT(*) FROM users WHERE email LIKE '%@demo.panditomedical.ai') AS users_demo,
  (SELECT COUNT(*) FROM users WHERE email NOT LIKE '%@demo.panditomedical.ai' AND is_active = 1) AS users_real_active,
  (SELECT COUNT(*) FROM patients WHERE tenant_id = '${TENANT}') AS patients,
  (SELECT COUNT(*) FROM appointments WHERE tenant_id = '${TENANT}') AS appointments,
  (SELECT COUNT(*) FROM appointment_slots WHERE tenant_id = '${TENANT}') AS appointment_slots,
  (SELECT COUNT(*) FROM appointment_status_history WHERE tenant_id = '${TENANT}') AS appointment_history,
  (SELECT COUNT(*) FROM payments WHERE tenant_id = '${TENANT}') AS payments,
  (SELECT COUNT(*) FROM conversations WHERE tenant_id = '${TENANT}') AS conversations,
  (SELECT COUNT(*) FROM messages WHERE tenant_id = '${TENANT}') AS messages,
  (SELECT COUNT(*) FROM waitlist WHERE tenant_id = '${TENANT}') AS waitlist,
  (SELECT COUNT(*) FROM consents WHERE tenant_id = '${TENANT}') AS consents,
  (SELECT COUNT(*) FROM notification_jobs WHERE tenant_id = '${TENANT}') AS notification_jobs,
  (SELECT COUNT(*) FROM notification_logs WHERE tenant_id = '${TENANT}') AS notification_logs,
  (SELECT COUNT(*) FROM webhook_events WHERE tenant_id = '${TENANT}') AS webhook_events,
  (SELECT COUNT(*) FROM blocked_slots WHERE tenant_id = '${TENANT}' AND id = 'blocked-demo-1') AS blocked_seed,
  (SELECT COUNT(*) FROM external_busy_slots WHERE tenant_id = '${TENANT}' AND external_id = 'demo-google-event-1') AS external_busy_seed,
  (SELECT COUNT(*) FROM services WHERE tenant_id = '${TENANT}' AND id LIKE 'service-demo-%') AS services_demo,
  (SELECT COUNT(*) FROM doctors WHERE tenant_id = '${TENANT}' AND user_id = 'user-demo-doctor') AS doctor_user_demo,
  -- Preservados esperados (> 0 tras convertir):
  (SELECT COUNT(*) FROM clinics WHERE tenant_id = '${TENANT}') AS clinics_kept,
  (SELECT COUNT(*) FROM doctors WHERE tenant_id = '${TENANT}') AS doctors_kept,
  (SELECT COUNT(*) FROM business_hours WHERE tenant_id = '${TENANT}') AS business_hours_kept,
  (SELECT COUNT(*) FROM services WHERE tenant_id = '${TENANT}' AND is_active = 1) AS services_active_kept,
  (SELECT COUNT(*) FROM settings WHERE tenant_id = '${TENANT}') AS settings_kept,
  (SELECT COUNT(*) FROM knowledge_base WHERE tenant_id = '${TENANT}') AS kb_kept,
  (SELECT COUNT(*) FROM notification_templates WHERE tenant_id = '${TENANT}') AS templates_kept,
  (SELECT COUNT(*) FROM integrations WHERE tenant_id = '${TENANT}') AS integrations_kept,
  (SELECT COUNT(*) FROM google_calendar_connections WHERE tenant_id = '${TENANT}' AND status = 'connected') AS google_connected_kept,
  (SELECT COUNT(*) FROM external_busy_slots WHERE tenant_id = '${TENANT}') AS external_busy_kept,
  (SELECT group_concat(plan || ':' || status, ',') FROM subscriptions WHERE tenant_id = '${TENANT}') AS subscriptions,
  (SELECT CASE WHEN json_extract(value, '$.enabled') = 1 THEN 'true' ELSE 'false_or_absent' END
     FROM settings WHERE tenant_id = '${TENANT}' AND key = 'ai-settings') AS ai_enabled,
  (SELECT COALESCE(CAST(json_extract(value, '$.demo') AS TEXT), 'absent')
     FROM settings WHERE tenant_id = '${TENANT}' AND key = 'site') AS site_demo_flag,
  -- Bloqueos de conversión (deben ser 0 para convertir):
  (SELECT COUNT(*) FROM appointments WHERE tenant_id = '${TENANT}'
     AND id NOT LIKE 'appt-demo-%'
     AND status IN ('pending','reserved','confirmed','waiting','in_consultation')
     AND starts_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')) AS blocker_future_active_nonseed,
  (SELECT COUNT(*) FROM payments WHERE tenant_id = '${TENANT}'
     AND id NOT LIKE 'pay-demo-%' AND status = 'paid') AS blocker_paid_nonseed,
  (SELECT COUNT(*) FROM appointments WHERE tenant_id = '${TENANT}'
     AND google_event_id IS NOT NULL
     AND status IN ('pending','reserved','confirmed','waiting','in_consultation')) AS blocker_google_active,
  (SELECT COUNT(*) FROM notification_jobs WHERE tenant_id = '${TENANT}'
     AND status IN ('pending','processing')) AS jobs_actionable,
  (SELECT COUNT(*) FROM webhook_events WHERE tenant_id = '${TENANT}'
     AND status IN ('received','failed')) AS webhook_actionable;
`;

function convertSql(googleOrphansCleared) {
  const G = guard(googleOrphansCleared);
  const del = (table, extra = '') =>
    `DELETE FROM ${table} WHERE tenant_id = '${TENANT}' ${extra} AND ${G};`;
  return `-- Conversión tenant real (idempotente, re-ejecutable).
-- Cada sentencia lleva la misma guarda: si una puerta falla (sin admin
-- real, slug ocupado, cita futura no-seed activa, pago real, eventos
-- Google activos sin atestación) TODO es no-op salvo la pausa de IA.
-- D1 no garantiza atomicidad de archivo: la idempotencia es la red.
PRAGMA foreign_keys = ON;

-- 1) Pausar Inés primero (siempre, aunque la guarda bloquee el resto).
UPDATE settings
   SET value = json_set(value, '$.enabled', json('false')),
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE tenant_id = '${TENANT}' AND key = 'ai-settings' AND json_valid(value) AND ${T};

-- 2) Avisos y webhooks de prueba (destinatarios/payloads de prueba).
${del('notification_logs')}
${del('notification_jobs')}
${del('webhook_events')}

-- 3) Conversaciones de prueba (incl. Pandito; queda en el respaldo).
${del('messages')}
${del('conversations')}

-- 4) Transaccional: consentimientos, pagos, espera, citas, pacientes.
${del('consents')}
${del('payments')}
${del('waitlist')}
${del('appointment_status_history')}
${del('appointment_slots')}
${del('appointments')}
${del('patients')}

-- 5) Solo filas seed ficticias; bloqueos/ocupados reales se preservan.
${del('blocked_slots', "AND id = 'blocked-demo-1'")}
${del('external_busy_slots', "AND external_id = 'demo-google-event-1'")}
${del('services', "AND id LIKE 'service-demo-%' AND is_active = 0")}

-- 6) Usuarios demo fuera; doctora real sin cuenta demo enlazada.
UPDATE doctors SET user_id = NULL,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE tenant_id = '${TENANT}' AND user_id = 'user-demo-doctor' AND ${G};
DELETE FROM sessions
 WHERE user_id IN (SELECT id FROM users WHERE email LIKE '%@demo.panditomedical.ai')
   AND ${G};
DELETE FROM users WHERE email LIKE '%@demo.panditomedical.ai' AND ${G};

-- 7) Limpieza de banderas demo en configuración preservada.
UPDATE settings
   SET value = json_remove(value, '$.demo'),
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE tenant_id = '${TENANT}' AND key = 'site' AND json_valid(value) AND ${G};
UPDATE integrations
   SET config_json = json_set(config_json, '$.demo', json('false')),
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE tenant_id = '${TENANT}' AND provider IN ('deepseek','turnstile')
   AND json_valid(config_json) AND json_extract(config_json, '$.demo') = 1 AND ${G};

-- 8) Suscripción demo -> manual activa sin cobro (decisión comercial
--    pendiente de Pandito; no se inventa precio ni periodo).
UPDATE subscriptions
   SET plan = 'manual', status = 'active', price_cents = 0,
       current_period_start = NULL, current_period_end = NULL,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE tenant_id = '${TENANT}' AND plan = 'demo' AND ${G};

-- 9) Auditoría (una sola fila aunque se re-ejecute).
INSERT OR IGNORE INTO audit_logs
  (id, tenant_id, user_id, action, entity_type, entity_id, metadata_json)
SELECT 'audit-tenant-real-convert', '${TENANT}', NULL,
       'tenant.convert_real', 'tenant', '${TENANT}',
       '{"slug":"${NEW_SLUG}","is_demo":0,"purged":"test-transactional","ai_paused":true}'
 WHERE ${G};

-- 10) Flip final: slug real + is_demo=0 (el id interno NO cambia).
UPDATE tenants
   SET slug = '${NEW_SLUG}', is_demo = 0,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE id = '${TENANT}' AND slug = 'demo' AND is_demo = 1 AND ${G};
`;
}

const ROLLBACK_SQL = `-- Rollback SOLO de metadatos (slug/is_demo/banderas/suscripción).
-- NO restaura pacientes/citas/conversaciones purgadas: eso solo vuelve
-- del respaldo previo o de D1 Time Travel (docs/TENANT-REAL.md).
-- La IA queda pausada a propósito; reactivar es decisión manual.
PRAGMA foreign_keys = ON;
UPDATE settings
   SET value = json_set(value, '$.enabled', json('false')),
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE tenant_id = '${TENANT}' AND key = 'ai-settings' AND json_valid(value);
UPDATE settings
   SET value = json_set(value, '$.demo', json('true')),
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE tenant_id = '${TENANT}' AND key = 'site' AND json_valid(value);
UPDATE subscriptions
   SET plan = 'demo', status = 'trial',
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE tenant_id = '${TENANT}' AND plan = 'manual';
INSERT OR IGNORE INTO audit_logs
  (id, tenant_id, user_id, action, entity_type, entity_id, metadata_json)
VALUES ('audit-tenant-real-rollback', '${TENANT}', NULL,
        'tenant.convert_rollback_metadata', 'tenant', '${TENANT}',
        '{"slug":"demo","is_demo":1,"data_restored":false}');
UPDATE tenants
   SET slug = 'demo', is_demo = 1,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE id = '${TENANT}' AND slug = '${NEW_SLUG}' AND is_demo = 0;
`;

function files(googleOrphansCleared) {
  return {
    '01-precheck.sql': `-- Solo lectura. Revisar bloqueos antes de convertir.${COUNTS}`,
    '02-convert.sql': convertSql(googleOrphansCleared),
    '03-verify.sql': `-- Solo lectura. Tras convertir: purgados en 0, preservados > 0,
-- tenant = ${NEW_SLUG}|0|active, ai_enabled = false_or_absent.${COUNTS}`,
    '04-rollback-metadata.sql': ROLLBACK_SQL,
  };
}

async function emit(dir, googleOrphansCleared) {
  await mkdir(dir, { recursive: true });
  const manifest = {
    generatedAt: new Date().toISOString(),
    tenantId: TENANT,
    newSlug: NEW_SLUG,
    googleOrphansClearedAttested: googleOrphansCleared,
    files: {},
  };
  for (const [name, content] of Object.entries(files(googleOrphansCleared))) {
    await writeFile(path.join(dir, name), content);
    manifest.files[name] = createHash('sha256').update(content).digest('hex');
  }
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`SQL generado en ${dir} (sin tocar D1). Sigue docs/TENANT-REAL.md.`);
}

async function selfTest() {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  for (const f of ['migrations/0001_init.sql', 'migrations/0002_fixes.sql', 'migrations/seed-demo.sql']) {
    db.exec(await readFile(path.join(ROOT, f), 'utf8'));
  }
  // Admin real + conexión Google simulados (preservación a probar).
  db.exec(`INSERT INTO users (id, tenant_id, email, password_hash, full_name, role)
           VALUES ('user-real-super', NULL, 'dueno@ejemplo.mx', 'x', 'Dueno', 'superadmin');
           INSERT INTO google_calendar_connections (id, tenant_id, doctor_id, status)
           VALUES ('gcc-1', '${TENANT}', 'doctor-demo', 'connected');`);
  const q = (sql) => db.prepare(sql).get();
  const convert = convertSql(false);

  // Puerta: cita futura no-seed activa bloquea toda la purga.
  db.exec(`INSERT INTO patients (id, tenant_id, full_name) VALUES ('p-real', '${TENANT}', 'X');
           INSERT INTO appointments (id, tenant_id, clinic_id, doctor_id, service_id, patient_id, code, starts_at, ends_at, source)
           VALUES ('a-real', '${TENANT}', 'clinic-demo', 'doctor-demo', 'service-chequeo-completo', 'p-real', 'PM-REAL1', '2099-01-01T00:00:00.000Z', '2099-01-01T00:40:00.000Z', 'web');`);
  db.exec(convert);
  if (q(`SELECT COUNT(*) n FROM patients WHERE tenant_id='${TENANT}'`).n < 6) throw new Error('la puerta no bloqueó');
  if (q(`SELECT slug FROM tenants WHERE id='${TENANT}'`).slug !== 'demo') throw new Error('slug cambió pese al bloqueo');
  db.exec(`DELETE FROM appointments WHERE id='a-real'; DELETE FROM patients WHERE id='p-real';`);

  // Conversión + rerun idempotente.
  db.exec(convert);
  db.exec(convert);
  const v = q(COUNTS.replace(/;\s*$/, ''));
  const zero = ['users_demo','patients','appointments','appointment_slots','appointment_history','payments','conversations','messages','waitlist','consents','notification_jobs','notification_logs','webhook_events','blocked_seed','external_busy_seed','services_demo','doctor_user_demo'];
  for (const k of zero) if (v[k] !== 0) throw new Error(`${k} debería ser 0, es ${v[k]}`);
  const kept = ['clinics_kept','doctors_kept','business_hours_kept','services_active_kept','settings_kept','kb_kept','templates_kept','integrations_kept','google_connected_kept','users_real_active'];
  for (const k of kept) if (!(v[k] > 0)) throw new Error(`${k} debería preservarse, es ${v[k]}`);
  if (v.tenant !== `${NEW_SLUG}|0|active`) throw new Error(`tenant inesperado: ${v.tenant}`);
  if (v.ai_enabled !== 'false_or_absent') throw new Error('la IA no quedó pausada');
  if (v.site_demo_flag !== 'absent') throw new Error('site.demo no se limpió');
  console.log('self-test OK: puerta bloquea, conversión idempotente, preservados intactos.');
}

const args = process.argv.slice(2);
if (args.includes('--self-test')) {
  await selfTest();
} else {
  const i = args.indexOf('--emit');
  if (i < 0 || !args[i + 1]) {
    console.error('Uso: --emit <dir> [--google-orphans-cleared] | --self-test');
    process.exit(2);
  }
  await emit(path.resolve(args[i + 1]), args.includes('--google-orphans-cleared'));
}
