/**
 * Retención / ARCO operativo seguro (oleada 2, candado puesto).
 *
 * Plazos = los publicados como borrador en worker/routes/legal.ts §7
 * (pendientes de revisión legal; este módulo NO afirma cumplimiento):
 *   - Contacto y citas: revisión/borrado o anonimización a los
 *     24 meses de la ÚLTIMA cita.
 *   - Conversaciones Messenger: 12 meses desde el último mensaje.
 *   - Lista de espera: 6 meses desde el registro.
 *   - Confirmaciones/recordatorios y su bitácora: 12 meses.
 *   - Enlace seguro de gestión: vence 7 días después de la cita
 *     (aquí se anula su huella al vencer, no se espera a los 24 meses).
 *   - Auditoría/seguridad: 12 meses; contadores antibots al vencer
 *     su ventana. Sesiones ya expiradas se borran (higiene de
 *     seguridad, docs/SECURITY-PRIVACY.md §6).
 *   - Webhook_events terminales (payload con texto/PSID): 12 meses,
 *     mismo criterio que conversaciones/auditoría.
 *
 * Candados (fail-closed, en este orden):
 *   1. RETENTION_PURGE_ENABLED ausente o con cualquier valor que no
 *      sea el string exacto 'false'/'true' (trim/mayúsculas) = el
 *      cron ni siquiera lee D1. En wrangler.jsonc va 'false'.
 *   2. 'false' = dry-run diario: solo SELECT de conteos, cero
 *      escrituras en D1 (ni siquiera fila de auditoría), log de
 *      conteos sin PII.
 *   3. 'true' = purga real SOLO en la ventana diaria del cron y
 *      nunca en demo ni con señales demo contradictorias. Activarla
 *      es decisión expresa de Pandito tras revisión legal; este
 *      código no la activa y ningún endpoint puede activarla (el
 *      endpoint admin es dry-run de solo lectura siempre).
 *   4. Solo registros vencidos y terminales, en lotes acotados
 *      (RETENTION_BATCH_LIMIT por categoría y corrida; el cron de
 *      5 min dentro de la ventana drena el siguiente lote).
 *   5. Nunca citas futuras/activas: toda categoría ligada a una
 *      paciente exige que no tenga cita activa que termine en el
 *      futuro (fecha ilegible en cita activa también bloquea).
 *   6. Nunca pagos recientes ni abiertos: un pago 'pending' de
 *      cualquier edad, o pagado/creado dentro de los últimos
 *      12 meses (o con fecha ilegible), bloquea anonimizar a la
 *      paciente, sus citas y borrar su conversación. La tabla
 *      payments JAMÁS se borra ni anonimiza aquí (plazo fiscal
 *      pendiente de abogado/contador).
 *   7. Consents y evidencia ARCO tampoco se purgan (plazo exacto
 *      pendiente en legal.ts). Google/Meta/Zapier/Resend y los
 *      respaldos no se tocan desde aquí: su supresión es manual por
 *      encargado y al rotar el respaldo (docs/RETENCION-ARCO.md).
 *
 * Anonimización (no borrado) de citas/pacientes vencidas: se quitan
 * identificadores directos (nombre, teléfono, correo, PSID, fecha de
 * nacimiento, notas, folio, huella de gestión, id de evento Google)
 * y se conserva solo el esqueleto operativo (fecha, servicio,
 * doctora, estado, monto) para agregados sin identificar. Las
 * fechas se comparan con julianday(): una fecha ilegible nunca
 * cuenta como vencida.
 */
import { audit, safeErrorName } from '../lib/db';
import {
  hasContradictoryDemoSignals,
  isDemo,
  type IntegrationEnv,
} from './types';

export const RETENTION_POLICY = {
  appointmentsMonths: 24,
  conversationsMonths: 12,
  waitlistMonths: 6,
  notificationsMonths: 12,
  auditMonths: 12,
  webhookMonths: 12,
  /** Pago más nuevo que esto (o pendiente) bloquea la purga ligada. */
  recentPaymentMonths: 12,
  manageTokenDays: 7,
} as const;

/** Tope por categoría y corrida: drena gradual, nunca barrido total. */
export const RETENTION_BATCH_LIMIT = 500;
/** Ventana diaria 10:00–10:59 UTC (04:00–04:59 MX), tras el respaldo. */
export const RETENTION_CRON_UTC_HOUR = 10;

export interface RetentionEnv extends IntegrationEnv {
  RETENTION_PURGE_ENABLED?: unknown;
}

export interface RetentionCounts {
  manageTokenHashes: number;
  waitlist: number;
  conversations: number;
  messages: number;
  notificationJobs: number;
  notificationLogs: number;
  webhookEvents: number;
  auditLogs: number;
  rateLimits: number;
  expiredSessions: number;
  appointmentsAnonymized: number;
  patientsAnonymized: number;
}

export interface RetentionCutoffs {
  appointments: string;
  conversations: string;
  waitlist: string;
  notifications: string;
  audit: string;
  recentPayments: string;
  manageTokens: string;
  now: string;
}

export interface RetentionReport {
  mode: 'dry_run' | 'purge';
  /** true solo si el env pide purga real Y no es demo/contradictorio. */
  purgeEnabled: boolean;
  generatedAt: string;
  batchLimit: number;
  cutoffs: RetentionCutoffs;
  /** Dry-run: afectaría esta corrida (con tope). Purga: cambios reales. */
  counts: RetentionCounts;
  total: number;
}

const EMPTY_COUNTS: RetentionCounts = {
  manageTokenHashes: 0,
  waitlist: 0,
  conversations: 0,
  messages: 0,
  notificationJobs: 0,
  notificationLogs: 0,
  webhookEvents: 0,
  auditLogs: 0,
  rateLimits: 0,
  expiredSessions: 0,
  appointmentsAnonymized: 0,
  patientsAnonymized: 0,
};

const ACTIVE_APPOINTMENT_STATUSES =
  `'pending','reserved','confirmed','waiting','in_consultation'`;
const TERMINAL_APPOINTMENT_STATUSES = `'completed','cancelled','no_show'`;

/** Resta meses calendario en UTC, recortando el día (29-feb -> 28-feb). */
export function subtractMonthsUtc(now: Date, months: number): Date {
  const day = now.getUTCDate();
  const target = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth() - months,
      1,
      now.getUTCHours(),
      now.getUTCMinutes(),
      now.getUTCSeconds(),
      now.getUTCMilliseconds(),
    ),
  );
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target;
}

export function retentionCutoffs(now: Date): RetentionCutoffs {
  const iso = (d: Date) => d.toISOString();
  return {
    appointments: iso(subtractMonthsUtc(now, RETENTION_POLICY.appointmentsMonths)),
    conversations: iso(subtractMonthsUtc(now, RETENTION_POLICY.conversationsMonths)),
    waitlist: iso(subtractMonthsUtc(now, RETENTION_POLICY.waitlistMonths)),
    notifications: iso(subtractMonthsUtc(now, RETENTION_POLICY.notificationsMonths)),
    audit: iso(subtractMonthsUtc(now, RETENTION_POLICY.auditMonths)),
    recentPayments: iso(subtractMonthsUtc(now, RETENTION_POLICY.recentPaymentMonths)),
    manageTokens: iso(
      new Date(now.getTime() - RETENTION_POLICY.manageTokenDays * 86_400_000),
    ),
    now: iso(now),
  };
}

/** 'true'/'false' exactos (trim/mayúsculas); cualquier otra cosa = null. */
export function retentionFlag(env: RetentionEnv | null | undefined): boolean | null {
  try {
    const value = env?.RETENTION_PURGE_ENABLED;
    if (typeof value !== 'string') return null;
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
    return null;
  } catch {
    return null;
  }
}

function purgeAllowed(env: RetentionEnv): boolean {
  try {
    return (
      retentionFlag(env) === true && !isDemo(env) && !hasContradictoryDemoSignals(env)
    );
  } catch {
    return false;
  }
}

interface Predicate {
  where: string;
  binds: (string | number)[];
}

/**
 * Construye los predicados de elegibilidad. Cada `?` lleva su bind en
 * el orden exacto en que aparece; el tenant (endpoint admin) acota
 * cada tabla con tenant_id. rate_limits no tiene tenant: en modo
 * tenant se reporta 0 y solo el cron global la limpia.
 */
function buildPredicates(cut: RetentionCutoffs, tenantId: string | null) {
  const tenant = (alias: string): Predicate =>
    tenantId
      ? { where: ` AND ${alias}tenant_id = ?`, binds: [tenantId] }
      : { where: '', binds: [] };
  const join = (...parts: Predicate[]): Predicate => ({
    where: parts.map((p) => p.where).join(''),
    binds: parts.flatMap((p) => p.binds),
  });
  /** Fecha legible y anterior al corte (ilegible nunca vence). */
  const before = (col: string, cutoff: string): Predicate => ({
    where: ` AND julianday(${col}) IS NOT NULL AND julianday(${col}) < julianday(?)`,
    binds: [cutoff],
  });
  /** Sin cita activa futura de la paciente (ilegible también bloquea). */
  const noFutureAppointment = (patientCol: string): Predicate => ({
    where:
      ` AND NOT EXISTS (SELECT 1 FROM appointments fa` +
      ` WHERE fa.patient_id = ${patientCol}` +
      ` AND fa.status IN (${ACTIVE_APPOINTMENT_STATUSES})` +
      ` AND (julianday(fa.ends_at) IS NULL OR julianday(fa.ends_at) >= julianday(?)))`,
    binds: [cut.now],
  });
  /** Sin pago pendiente ni reciente de la paciente. */
  const noRecentPayment = (patientCol: string): Predicate => ({
    where:
      ` AND NOT EXISTS (SELECT 1 FROM payments pay` +
      ` WHERE pay.patient_id = ${patientCol}` +
      ` AND (pay.status = 'pending'` +
      ` OR julianday(COALESCE(pay.paid_at, pay.created_at)) IS NULL` +
      ` OR julianday(COALESCE(pay.paid_at, pay.created_at)) >= julianday(?)))`,
    binds: [cut.recentPayments],
  });

  return {
    manageTokenHashes: join(
      { where: 'a.manage_token_hash IS NOT NULL', binds: [] },
      before('a.ends_at', cut.manageTokens),
      tenant('a.'),
    ),
    waitlist: join(
      { where: '1 = 1', binds: [] },
      before('w.created_at', cut.waitlist),
      {
        where:
          ` AND NOT EXISTS (SELECT 1 FROM appointments fa` +
          ` WHERE fa.id = w.appointment_id` +
          ` AND fa.status IN (${ACTIVE_APPOINTMENT_STATUSES})` +
          ` AND (julianday(fa.ends_at) IS NULL OR julianday(fa.ends_at) >= julianday(?)))`,
        binds: [cut.now],
      },
      tenant('w.'),
    ),
    conversations: join(
      { where: '1 = 1', binds: [] },
      before(
        'COALESCE(c.last_message_at, c.updated_at, c.created_at)',
        cut.conversations,
      ),
      {
        where:
          ` AND NOT EXISTS (SELECT 1 FROM messages m` +
          ` WHERE m.conversation_id = c.id` +
          ` AND (julianday(m.created_at) IS NULL` +
          ` OR julianday(m.created_at) >= julianday(?)))`,
        binds: [cut.conversations],
      },
      {
        // Guardas por paciente solo si la conversación tiene paciente;
        // sin paciente no hay cita/pago que proteger.
        where:
          ` AND (c.patient_id IS NULL OR (1 = 1` +
          noFutureAppointment('c.patient_id').where +
          noRecentPayment('c.patient_id').where +
          `))`,
        binds: [cut.now, cut.recentPayments],
      },
      tenant('c.'),
    ),
    notificationJobs: join(
      {
        where: `j.status IN ('sent','failed','cancelled')`,
        binds: [],
      },
      before('COALESCE(j.sent_at, j.scheduled_at, j.created_at)', cut.notifications),
      before('j.scheduled_at', cut.now),
      {
        where:
          ` AND NOT EXISTS (SELECT 1 FROM appointments fa` +
          ` WHERE fa.id = j.appointment_id` +
          ` AND fa.status IN (${ACTIVE_APPOINTMENT_STATUSES})` +
          ` AND (julianday(fa.ends_at) IS NULL OR julianday(fa.ends_at) >= julianday(?)))`,
        binds: [cut.now],
      },
      tenant('j.'),
    ),
    notificationLogs: join(
      { where: '1 = 1', binds: [] },
      before('COALESCE(l.sent_at, l.created_at)', cut.notifications),
      {
        where:
          ` AND NOT EXISTS (SELECT 1 FROM appointments fa` +
          ` WHERE fa.id = l.appointment_id` +
          ` AND fa.status IN (${ACTIVE_APPOINTMENT_STATUSES})` +
          ` AND (julianday(fa.ends_at) IS NULL OR julianday(fa.ends_at) >= julianday(?)))`,
        binds: [cut.now],
      },
      tenant('l.'),
    ),
    webhookEvents: join(
      { where: `e.status IN ('processed','failed','ignored')`, binds: [] },
      before('e.created_at', cut.audit),
      tenant('e.'),
    ),
    auditLogs: join(
      { where: '1 = 1', binds: [] },
      before('al.created_at', cut.audit),
      tenant('al.'),
    ),
    rateLimits: tenantId
      ? null
      : join({ where: '1 = 1', binds: [] }, before('r.expires_at', cut.now)),
    expiredSessions: join(
      { where: '1 = 1', binds: [] },
      before('s.expires_at', cut.now),
      tenant('s.'),
    ),
    appointmentsAnonymized: join(
      {
        where:
          `a.status IN (${TERMINAL_APPOINTMENT_STATUSES})` +
          ` AND (a.notes IS NOT NULL OR a.internal_notes IS NOT NULL` +
          ` OR a.cancellation_reason IS NOT NULL OR a.google_event_id IS NOT NULL` +
          ` OR a.manage_token_hash IS NOT NULL OR a.code NOT LIKE 'RET-%')`,
        binds: [],
      },
      before('a.ends_at', cut.appointments),
      {
        // 24 meses desde la ÚLTIMA cita: ninguna cita de la paciente
        // puede ser más nueva que el corte (ni futura, ni ilegible).
        where:
          ` AND NOT EXISTS (SELECT 1 FROM appointments la` +
          ` WHERE la.patient_id = a.patient_id` +
          ` AND (julianday(la.ends_at) IS NULL` +
          ` OR julianday(la.ends_at) >= julianday(?)))`,
        binds: [cut.appointments],
      },
      noFutureAppointment('a.patient_id'),
      noRecentPayment('a.patient_id'),
      tenant('a.'),
    ),
    patientsAnonymized: join(
      {
        where:
          `(p.full_name <> 'Paciente anonimizado' OR p.phone IS NOT NULL` +
          ` OR p.email IS NOT NULL OR p.date_of_birth IS NOT NULL` +
          ` OR p.messenger_psid IS NOT NULL OR p.notes IS NOT NULL)`,
        binds: [],
      },
      {
        // Última cita vencida, o sin citas y contacto vencido.
        where:
          ` AND ((EXISTS (SELECT 1 FROM appointments pa WHERE pa.patient_id = p.id)` +
          ` AND NOT EXISTS (SELECT 1 FROM appointments la` +
          ` WHERE la.patient_id = p.id` +
          ` AND (julianday(la.ends_at) IS NULL` +
          ` OR julianday(la.ends_at) >= julianday(?))))` +
          ` OR (NOT EXISTS (SELECT 1 FROM appointments pa WHERE pa.patient_id = p.id)` +
          ` AND julianday(COALESCE(p.updated_at, p.created_at)) IS NOT NULL` +
          ` AND julianday(COALESCE(p.updated_at, p.created_at)) < julianday(?)))`,
        binds: [cut.appointments, cut.appointments],
      },
      noFutureAppointment('p.id'),
      noRecentPayment('p.id'),
      {
        // Contacto aún vivo por lista de espera o conversación reciente.
        where:
          ` AND NOT EXISTS (SELECT 1 FROM waitlist wl` +
          ` WHERE wl.patient_id = p.id` +
          ` AND (julianday(wl.created_at) IS NULL` +
          ` OR julianday(wl.created_at) >= julianday(?)))` +
          ` AND NOT EXISTS (SELECT 1 FROM conversations cv` +
          ` WHERE cv.patient_id = p.id` +
          ` AND (julianday(COALESCE(cv.last_message_at, cv.updated_at, cv.created_at)) IS NULL` +
          ` OR julianday(COALESCE(cv.last_message_at, cv.updated_at, cv.created_at)) >= julianday(?)))`,
        binds: [cut.waitlist, cut.conversations],
      },
      tenant('p.'),
    ),
  };
}

type CategoryKey = Exclude<keyof RetentionCounts, 'messages'>;

interface Category {
  key: CategoryKey;
  table: string;
  alias: string;
  orderBy: string;
  predicate: Predicate | null;
  /** SQL de mutación con subquery de lote; binds extra van antes. */
  mutate: (batchSubquery: string) => { sql: string; binds: (string | number)[] };
}

function categories(
  cut: RetentionCutoffs,
  tenantId: string | null,
): Category[] {
  const p = buildPredicates(cut, tenantId);
  const del = (table: string) => (batch: string) => ({
    sql: `DELETE FROM ${table} WHERE id IN (${batch})`,
    binds: [] as (string | number)[],
  });
  return [
    {
      key: 'manageTokenHashes',
      table: 'appointments',
      alias: 'a',
      orderBy: 'a.ends_at, a.id',
      predicate: p.manageTokenHashes,
      mutate: (batch) => ({
        sql:
          `UPDATE appointments SET manage_token_hash = NULL, updated_at = ?` +
          ` WHERE id IN (${batch})`,
        binds: [cut.now],
      }),
    },
    {
      key: 'waitlist',
      table: 'waitlist',
      alias: 'w',
      orderBy: 'w.created_at, w.id',
      predicate: p.waitlist,
      mutate: del('waitlist'),
    },
    {
      key: 'conversations',
      table: 'conversations',
      alias: 'c',
      orderBy: 'COALESCE(c.last_message_at, c.updated_at, c.created_at), c.id',
      predicate: p.conversations,
      mutate: del('conversations'),
    },
    {
      key: 'notificationLogs',
      table: 'notification_logs',
      alias: 'l',
      orderBy: 'l.created_at, l.id',
      predicate: p.notificationLogs,
      mutate: del('notification_logs'),
    },
    {
      key: 'notificationJobs',
      table: 'notification_jobs',
      alias: 'j',
      orderBy: 'j.created_at, j.id',
      predicate: p.notificationJobs,
      mutate: del('notification_jobs'),
    },
    {
      key: 'webhookEvents',
      table: 'webhook_events',
      alias: 'e',
      orderBy: 'e.created_at, e.id',
      predicate: p.webhookEvents,
      mutate: del('webhook_events'),
    },
    {
      key: 'auditLogs',
      table: 'audit_logs',
      alias: 'al',
      orderBy: 'al.created_at, al.id',
      predicate: p.auditLogs,
      mutate: del('audit_logs'),
    },
    {
      key: 'rateLimits',
      table: 'rate_limits',
      alias: 'r',
      orderBy: 'r.expires_at, r.bucket_key',
      predicate: p.rateLimits,
      // rate_limits no tiene id: su PK es bucket_key.
      mutate: (batch) => ({
        sql: `DELETE FROM rate_limits WHERE bucket_key IN (${batch})`,
        binds: [],
      }),
    },
    {
      key: 'expiredSessions',
      table: 'sessions',
      alias: 's',
      orderBy: 's.expires_at, s.id',
      predicate: p.expiredSessions,
      mutate: del('sessions'),
    },
    {
      key: 'appointmentsAnonymized',
      table: 'appointments',
      alias: 'a',
      orderBy: 'a.ends_at, a.id',
      predicate: p.appointmentsAnonymized,
      mutate: (batch) => ({
        sql:
          `UPDATE appointments SET notes = NULL, internal_notes = NULL,` +
          ` cancellation_reason = NULL, google_event_id = NULL,` +
          ` manage_token_hash = NULL, code = 'RET-' || id, updated_at = ?` +
          ` WHERE id IN (${batch})`,
        binds: [cut.now],
      }),
    },
    {
      key: 'patientsAnonymized',
      table: 'patients',
      alias: 'p',
      orderBy: 'p.created_at, p.id',
      predicate: p.patientsAnonymized,
      mutate: (batch) => ({
        sql:
          `UPDATE patients SET full_name = 'Paciente anonimizado',` +
          ` phone = NULL, email = NULL, date_of_birth = NULL,` +
          ` messenger_psid = NULL, notes = NULL, is_active = 0,` +
          ` updated_at = ? WHERE id IN (${batch})`,
        binds: [cut.now],
      }),
    },
  ];
}

function batchSubquery(cat: Category): { sql: string; binds: (string | number)[] } {
  const idCol = cat.key === 'rateLimits' ? 'r.bucket_key' : `${cat.alias}.id`;
  return {
    sql:
      `SELECT ${idCol} FROM ${cat.table} ${cat.alias}` +
      ` WHERE ${cat.predicate!.where} ORDER BY ${cat.orderBy} LIMIT ?`,
    binds: [...cat.predicate!.binds, RETENTION_BATCH_LIMIT],
  };
}

function safeCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

export interface RunRetentionOptions {
  now?: Date;
  /** Acota a un tenant (endpoint admin). null/ausente = global (cron). */
  tenantId?: string | null;
  /**
   * true (default) = solo conteos. false pide purga, pero solo se
   * ejecuta si RETENTION_PURGE_ENABLED='true' y no es demo; si no,
   * degrada a dry-run (nunca purga por pedirla en código/endpoint).
   */
  dryRun?: boolean;
}

export async function runRetention(
  env: RetentionEnv,
  opts: RunRetentionOptions = {},
): Promise<RetentionReport> {
  const now = opts.now ?? new Date();
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new RangeError('retention_invalid_clock');
  }
  if (!env || typeof env !== 'object' || !env.DB) {
    throw new TypeError('retention_missing_db');
  }
  const tenantId =
    typeof opts.tenantId === 'string' && opts.tenantId.trim()
      ? opts.tenantId.trim()
      : null;
  const enabled = purgeAllowed(env);
  const purge = opts.dryRun === false && enabled;
  const cut = retentionCutoffs(now);
  const cats = categories(cut, tenantId);
  const counts: RetentionCounts = { ...EMPTY_COUNTS };

  const countCategory = async (cat: Category): Promise<number> => {
    if (!cat.predicate) return 0;
    const batch = batchSubquery(cat);
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM (${batch.sql})`,
    )
      .bind(...batch.binds)
      .first<{ n: number }>();
    return safeCount(row?.n);
  };
  const countMessages = async (): Promise<number> => {
    const conv = cats.find((c) => c.key === 'conversations')!;
    const batch = batchSubquery(conv);
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM messages WHERE conversation_id IN (${batch.sql})`,
    )
      .bind(...batch.binds)
      .first<{ n: number }>();
    return safeCount(row?.n);
  };

  if (!purge) {
    // Dry-run: únicamente SELECT. Ni auditoría ni updated_at.
    for (const cat of cats) counts[cat.key] = await countCategory(cat);
    counts.messages = await countMessages();
  } else {
    for (const cat of cats) {
      if (!cat.predicate) continue;
      const batch = batchSubquery(cat);
      const mutation = cat.mutate(batch.sql);
      const stmt = env.DB.prepare(mutation.sql).bind(
        ...mutation.binds,
        ...batch.binds,
      );
      if (cat.key === 'conversations') {
        // Mensajes + conversación en un batch (transacción D1): si
        // algo falla, no queda hilo sin mensajes ni mensajes huérfanos
        // de una conversación que sobrevivió.
        const messagesStmt = env.DB.prepare(
          `DELETE FROM messages WHERE conversation_id IN (${batch.sql})`,
        ).bind(...batch.binds);
        const results = await env.DB.batch([messagesStmt, stmt]);
        counts.messages = safeCount(results?.[0]?.meta?.changes);
        counts.conversations = safeCount(results?.[1]?.meta?.changes);
      } else {
        const result = await stmt.run();
        counts[cat.key] = safeCount(result?.meta?.changes);
      }
    }
    // Evidencia de la corrida: solo conteos, sin PII ni ids. Va
    // después de purgar audit_logs para no borrarse a sí misma.
    await audit(env.DB, {
      tenantId,
      action: 'retention.purge',
      entityType: 'retention',
      metadata: {
        total: Object.values(counts).reduce((a, b) => a + b, 0),
        batchLimit: RETENTION_BATCH_LIMIT,
      },
    });
  }

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return {
    mode: purge ? 'purge' : 'dry_run',
    purgeEnabled: enabled,
    generatedAt: cut.now,
    batchLimit: RETENTION_BATCH_LIMIT,
    cutoffs: cut,
    counts,
    total,
  };
}

export interface ScheduledRetentionResult {
  status: 'skipped' | 'dry_run' | 'purged' | 'failed';
  code: string;
  counts?: RetentionCounts;
}

/**
 * Hook del cron: ventana diaria + flag explícito. Sin flag (o con
 * valor inválido) no lee D1; con 'false' loguea conteos dry-run;
 * con 'true' purga salvo demo/contradicción. Nunca lanza y los logs
 * llevan solo estado/código/conteos, jamás PII ni ids.
 */
export async function maybeRunScheduledRetention(
  env: RetentionEnv,
  now: Date = new Date(),
): Promise<ScheduledRetentionResult> {
  try {
    if (!env || typeof env !== 'object') {
      return { status: 'skipped', code: 'invalid_env' };
    }
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
      return { status: 'skipped', code: 'invalid_clock' };
    }
    if (now.getUTCHours() !== RETENTION_CRON_UTC_HOUR) {
      return { status: 'skipped', code: 'outside_window' };
    }
    const flag = retentionFlag(env);
    if (flag === null) {
      // Ausente/inválido = inerte. Solo se loguea si alguien puso un
      // valor que no es 'true'/'false' (error de configuración).
      let present = false;
      try {
        present =
          env.RETENTION_PURGE_ENABLED !== undefined &&
          env.RETENTION_PURGE_ENABLED !== null &&
          env.RETENTION_PURGE_ENABLED !== '';
      } catch {
        present = false;
      }
      if (present) {
        console.error('[retention] omitido: flag_invalido');
        return { status: 'skipped', code: 'invalid_flag' };
      }
      return { status: 'skipped', code: 'flag_not_set' };
    }
    if (flag === true && (isDemo(env) || hasContradictoryDemoSignals(env))) {
      console.error('[retention] purga omitida: demo_o_contradiccion');
      return { status: 'skipped', code: 'demo_blocked' };
    }
    const report = await runRetention(env, { now, dryRun: flag !== true });
    console.log(
      `[retention] ${report.mode} conteos:`,
      JSON.stringify(report.counts),
    );
    return {
      status: report.mode === 'purge' ? 'purged' : 'dry_run',
      code: report.mode,
      counts: report.counts,
    };
  } catch (err) {
    console.error('[retention] corrida falló:', safeErrorName(err));
    return { status: 'failed', code: 'retention_failed' };
  }
}
