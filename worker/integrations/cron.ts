/**
 * Entrada del cron (worker/index.ts importa processNotificationJobs de aquí).
 * Cada 5 min: procesa notification_jobs vencidos y, fuera de demo, si
 * Google Calendar está configurado y conectado, refresca
 * external_busy_slots por doctora. Sin credenciales todo es no-op seguro
 * / adaptador de prueba. En demo explícito o con señales demo
 * contradictorias hay cero salidas externas: notificaciones caen a
 * test_logged y el sync de Google se omite por completo. Al final, y solo
 * en su ventana diaria, corre el hook de respaldo cifrado (ver abajo):
 * desactivado por defecto y aislado para no romper recordatorios. Tras
 * él, en su propia ventana diaria (10 UTC), el hook de retención/ARCO
 * (retention.ts): dry-run de conteos con RETENTION_PURGE_ENABLED='false',
 * inerte sin flag y purga real solo con 'true' expreso fuera de demo.
 *
 * Confirmación inmediata (REVIEW-NOTIFICATIONS N-07): el cron es la red
 * de seguridad; sin despacho inmediato, la confirmación de una reserva
 * puede tardar hasta 5 min. processDueNotificationJobs existe para eso:
 * procesa solo los jobs vencidos de esa cita (con revalidación de estado
 * y fallback a correo del procesador) y NO sincroniza Google Calendar,
 * para no cargar cada reserva con el sync completo. Automatización solo
 * Messenger + Resend.
 *
 * Estado verificado en código (2026-12-07): admin, reserva pública,
 * manage público (cancelar/reagendar) y la recepcionista DeepSeek leen
 * settings.automations (confirmación/recordatorios por regla y canal
 * email/messenger/both; un canal fuera de email/messenger en la regla =
 * ningún canal, fail-closed), filtran pre-batch con
 * BookingOptions.notificationJobFilter donde aplica —el aviso apagado o
 * fuera de canal ni nace 'pending', así este cron no puede reclamarlo
 * entre el commit y el despacho— y despachan de inmediato tras el commit
 * vía processDueNotificationJobs(env, { appointmentId }): admin y la vía
 * pública (reserva y manage) con c.executionCtx.waitUntil
 * (fireDueNotifications; sin re-despacho en replay idempotente de la
 * reserva ni en reagendado manage no-op, que no crea jobs) y DeepSeek
 * esperado dentro de la tool, porque el webhook no le pasa
 * ExecutionContext. Todo despacho pasa por este procesador, así que
 * hereda las guardas de demo/contradicción (test_logged, cero salidas
 * externas) y el fallback a correo.
 *
 * Respaldo programado (hook de backup.ts, DESACTIVADO por defecto):
 * maybeRunScheduledBackup corre como última rama independiente del cron
 * completo (nunca en el despacho inmediato processDueNotificationJobs) y
 * jamás lanza ni altera el resumen de notificaciones: recordatorios y
 * sync Google ya terminaron cuando el respaldo empieza, y un fallo de
 * cualquiera de las ramas no bloquea a las demás. Solo actúa si se
 * cumplen TODAS estas condiciones, en este orden fail-closed:
 * (a) Ventana diaria 09:00–09:59 UTC (03:00–03:59 America/Mexico_City,
 *     bajo tráfico): fuera de ella ni siquiera lee la configuración de
 *     respaldo, así el cron de 5 min no exporta 288 veces al día.
 * (b) Opt-in propio del cron BACKUP_CRON_ENABLED='true' (string exacto
 *     salvo trim/mayúsculas): habilitar el respaldo manual/pre-migración
 *     NO programa exportaciones diarias en este Worker; programarlas es
 *     una decisión operativa aparte. Sin este flag, silencio total.
 * (c) Sin señales demo contradictorias (bloqueo explícito aquí, además
 *     del de backup.ts).
 * (d) Configuración completa de exportación según
 *     getBackupConfigurationStatus(env, 'export'): BACKUP_ENABLED='true',
 *     BACKUP_PRIVATE_BUCKET_CONFIRMED='true', bindings DB y BACKUPS
 *     (bucket R2 privado y dedicado, nunca MEDIA), clave pública
 *     receptora RSA-OAEP 3072+ y BACKUP_KEY_ID, entorno coherente y
 *     clave privada AUSENTE del entorno que exporta. Si falta algo, se
 *     loguean solo los códigos de razón y no se lee D1 ni se toca R2.
 * (e) En demo, doble opt-in: además de (b)+(d) se exige
 *     BACKUP_ALLOW_DEMO_EXPORT='true' (revalidado aquí y en backup.ts);
 *     sin él, cero lectura D1 y cero escritura R2 en demo.
 * La exportación usa reason='scheduled' y un backupId determinista por
 * ventana (SHA-256 de entorno+fecha UTC, formato UUID): reintentos y
 * duplicados dentro de la hora caen en already_exists sin sobrescribir
 * (head previo, sin leer D1 si el objeto ya está) y un fallo antes de
 * subir se reintenta en el siguiente tick de la ventana con el mismo
 * id. Si la clave receptora rota el mismo día, el objeto existente no
 * coincide en metadatos y la exportación reporta colisión sin
 * sobrescribir: se investiga y al día siguiente el id ya es otro.
 * Logs del hook: solo estado/código saneados; nunca backupId, object
 * key, detalle, filas ni secretos (backup.ts loguea sus conteos).
 * Activación (fuera de este archivo, a cargo del coordinador): crear el
 * bucket R2 privado dedicado y su binding BACKUPS, declarar las
 * variables anteriores y el tipo en Env, generar el par de claves fuera
 * de Cloudflare (privada solo en gestor/offline), definir
 * lifecycle/retención y hacer un drill de restauración antes de confiar
 * en el respaldo. Hasta entonces este hook es inerte.
 *
 * Residuales documentados:
 * (1) Pre-lectura manage fallida: si resolveManageAppointment no
 * encuentra la cita o D1 falla, cancelar va sin filtro ni despacho
 * inmediato y reagendar va sin filtro (despacha con el id de la
 * respuesta, salvo no-op detectado); lo que quede pending sale en el
 * próximo cron (≤5 min). En la práctica esa pre-lectura nula suele ser
 * token inválido y booking responde el error canónico sin crear jobs.
 * Igual, cualquier mutación futura sin despacho queda a cargo del cron;
 * el webhook en sí no despacha, lo hace la tool DeepSeek esperándolo.
 * (2) Snapshot de automations: cada vía lee settings.automations
 * justo antes de crear/planear/mutar; un cambio del panel en ese
 * instante aplica desde la siguiente operación, no retroactivamente a
 * los jobs ya planeados (este cron no re-lee automations al procesar:
 * la revalidación del procesador es de estado/consentimiento/canal de
 * la cita, no del interruptor).
 * (3) Fallo de lectura de settings = defaults encendidos: sin fila,
 * JSON ilegible o error de D1, admin/DeepSeek/pública tratan
 * automations como todo encendido (no dejar sin avisos a un tenant
 * que nunca abrió el panel ni romper la reserva); un apagado real
 * solo manda cuando la lectura sí devuelve la regla guardada.
 */
import {
  exportEncryptedBackupToR2,
  getBackupConfigurationStatus,
  type BackupEnv,
  type BackupEnvironment,
  type BackupExportResult,
} from './backup';
import {
  isGoogleConfigured,
  syncBusySlots,
} from './google-calendar';
import { maybeRunScheduledRetention } from './retention';
import {
  processNotificationJobs as processJobs,
  type ProcessOptions,
  type ProcessSummary,
} from './notifications';
import { processZapierMessengerQueue } from '../routes/webhooks';
import { processIncompleteFollowups } from './incomplete-followup';
import { processConversationWatchdog } from './ai-observability';
import { cleanupExpiredLabResults, processResultReminders } from '../routes/results';
import { releaseExpiredAppointmentHolds } from '../booking/appointments';
import {
  hasContradictoryDemoSignals,
  isDemo,
  type IntegrationEnv,
} from './types';

export type { ProcessOptions, ProcessSummary };

/**
 * Solo nombre/clase genérica del error para logs. Nunca loguear el err
 * completo: su message/stack (o un valor lanzado no-Error) puede traer
 * PII (correos, PSID, nombres, teléfonos) o secretos (tokens, URLs con
 * credenciales). El name se valida como identificador simple para que
 * un name manipulado tampoco pueda filtrar texto libre al log.
 */
function safeErrorName(err: unknown): string {
  try {
    const name = err instanceof Error ? err.name : '';
    return typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name)
      ? name
      : 'UnknownError';
  } catch {
    return 'UnknownError';
  }
}

const EMPTY_SUMMARY: ProcessSummary = {
  processed: 0,
  sent: 0,
  testLogged: 0,
  failed: 0,
  retried: 0,
  cancelled: 0,
  skipped: 0,
  duplicates: 0,
  fallbackEmail: 0,
  deadLetter: 0,
  skippedWindow: 0,
  unknownMaybeSent: 0,
  staleReminder: 0,
  deferredQuietHours: 0,
};

const SUMMARY_KEYS = Object.keys(EMPTY_SUMMARY) as (keyof ProcessSummary)[];

/**
 * Resumen solo-conteos: se reconstruye desde las claves conocidas con
 * enteros finitos >= 0. Un resumen corrupto/con campos extra del
 * procesador nunca llega tal cual al log (PII) ni truena el
 * JSON.stringify (circular/getter) DESPUÉS de haber enviado, lo que
 * además haría que processNotificationJobs reportara ceros falsos.
 */
function sanitizeSummary(raw: unknown): ProcessSummary {
  const summary: ProcessSummary = { ...EMPTY_SUMMARY };
  if (!raw || typeof raw !== 'object') return summary;
  for (const key of SUMMARY_KEYS) {
    try {
      const value = (raw as Record<string, unknown>)[key];
      summary[key] =
        typeof value === 'number' && Number.isFinite(value) && value > 0
          ? Math.floor(value)
          : 0;
    } catch {
      summary[key] = 0;
    }
  }
  return summary;
}

/**
 * Alcance del lote, fail-closed:
 * - opts ausente u objeto sin appointmentId = lote completo (cron).
 * - appointmentId string se respeta tal cual ('' no coincide con
 *   ninguna cita: alcance vacío, nunca se amplía a todo).
 * - appointmentId presente pero no-string (undefined/null/número/
 *   objeto de un caller JS) = alcance vacío '': aguas abajo
 *   `opts.appointmentId ?? null` lo convertiría en lote COMPLETO
 *   (despacho acotado que se amplía solo) o el bind de D1 tronaría
 *   con un objeto y el despacho inmediato moriría en silencio.
 * - opts nulo/no-objeto/array o con getter que truena = alcance
 *   vacío; solo la ausencia total de opts pide el lote del cron.
 * Se devuelve un objeto fresco: el procesador relee appointmentId
 * varias veces y no debe ver getters ni mutaciones del caller.
 */
function normalizeOpts(opts: ProcessOptions | undefined): ProcessOptions {
  if (opts === undefined) return {};
  try {
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      return { appointmentId: '' };
    }
    if (!('appointmentId' in opts)) return {};
    return {
      appointmentId:
        typeof opts.appointmentId === 'string' ? opts.appointmentId : '',
    };
  } catch {
    return { appointmentId: '' };
  }
}

/**
 * Procesa jobs vencidos (todos, o solo los de opts.appointmentId para el
 * despacho inmediato vía waitUntil) y loguea el resumen agregado.
 * Solo conteos: ningún recipient/PSID/correo en el log (N-12/N-16).
 */
export async function processDueNotificationJobs(
  env: IntegrationEnv,
  opts?: ProcessOptions,
): Promise<ProcessSummary> {
  const summary = sanitizeSummary(
    await processJobs(env, new Date(), normalizeOpts(opts)),
  );
  console.log('[notifications] resumen:', JSON.stringify(summary));
  return summary;
}

/** Hora UTC de la ventana diaria de respaldo (09:00–09:59 UTC). */
export const BACKUP_CRON_UTC_HOUR = 9;

export interface ScheduledBackupResult {
  status: 'skipped' | BackupExportResult['status'];
  /** Código saneado (identificador simple), nunca detalle ni ids. */
  code: string;
}

/** Flag explícito: solo string 'true' (trim/mayúsculas), sin coerción. */
function flagIsTrue(value: unknown): boolean {
  return typeof value === 'string' && value.trim().toLowerCase() === 'true';
}

const SAFE_CODE = /^[a-z][a-z0-9_]{0,63}$/;
const BACKUP_EXPORT_STATUSES: readonly BackupExportResult['status'][] = [
  'stored',
  'already_exists',
  'disabled',
  'not_configured',
  'blocked_demo',
  'blocked_contradictory_demo_signals',
  'failed',
];

/**
 * backupId determinista por ventana diaria y entorno (UUID v5-like desde
 * SHA-256): el mismo día siempre pide el mismo objeto, así duplicados y
 * reintentos del cron de 5 min no crean respaldos extra ni sobrescriben
 * (backup.ts hace head previo y put con onlyIf). Si el digest falla, el
 * caller omite el respaldo: nunca se cae a un id aleatorio, que rompería
 * la idempotencia de la ventana.
 */
async function scheduledBackupId(
  environment: BackupEnvironment,
  now: Date,
): Promise<string> {
  const date = now.toISOString().slice(0, 10);
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(
        `pandito-medical-ai:backup-cron:v1:${environment}:${date}`,
      ),
    ),
  );
  const bytes = digest.slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return (
    `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-` +
    `${hex.slice(16, 20)}-${hex.slice(20)}`
  );
}

/**
 * Hook de respaldo programado: inerte salvo ventana diaria + opt-in del
 * cron + configuración completa de backup.ts (+ doble opt-in en demo).
 * Nunca lanza: cualquier error (getters del env, digest, exportador que
 * lanzara pese a su contrato) se loguea saneado y se reporta 'failed',
 * sin tocar el resumen de notificaciones. Solo estado/código en logs y
 * en el retorno: backupId/objectKey/detalle del exportador no salen de
 * aquí. `now` es inyectable para pruebas; el cron usa el reloj real.
 */
export async function maybeRunScheduledBackup(
  env: IntegrationEnv,
  now: Date = new Date(),
): Promise<ScheduledBackupResult> {
  try {
    if (!env || typeof env !== 'object') {
      return { status: 'skipped', code: 'invalid_env' };
    }
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
      return { status: 'skipped', code: 'invalid_clock' };
    }
    // Fuera de ventana no se lee ni la configuración de respaldo.
    if (now.getUTCHours() !== BACKUP_CRON_UTC_HOUR) {
      return { status: 'skipped', code: 'outside_window' };
    }
    const record = env as unknown as Record<string, unknown>;
    // Sin opt-in propio del cron: silencio (estado por defecto inerte).
    if (!flagIsTrue(record.BACKUP_CRON_ENABLED)) {
      return { status: 'skipped', code: 'cron_not_enabled' };
    }
    // De aquí en adelante el operador pidió respaldo programado: los
    // bloqueos sí se loguean (solo códigos) para que no fallen en mudo.
    if (hasContradictoryDemoSignals(env)) {
      console.error(
        '[cron] respaldo programado omitido: contradictory_demo_signals',
      );
      return { status: 'skipped', code: 'contradictory_demo_signals' };
    }
    // Doble opt-in demo revalidado en el cron antes que cualquier otra
    // config (backup.ts también lo exige): en demo sin
    // BACKUP_ALLOW_DEMO_EXPORT no se lee D1 ni se escribe R2, aunque
    // todo lo demás esté configurado.
    if (isDemo(env) && !flagIsTrue(record.BACKUP_ALLOW_DEMO_EXPORT)) {
      console.error(
        '[cron] respaldo programado omitido: demo_export_not_allowed',
      );
      return { status: 'skipped', code: 'demo_export_not_allowed' };
    }
    const config = getBackupConfigurationStatus(
      env as IntegrationEnv & BackupEnv,
      'export',
    );
    if (!config.enabled || !config.environment) {
      const reasons = (Array.isArray(config.reasons) ? config.reasons : [])
        .filter((reason) => typeof reason === 'string' && SAFE_CODE.test(reason))
        .join(',');
      console.error(
        '[cron] respaldo programado omitido: backup_not_configured',
        reasons || 'sin_detalle',
      );
      return { status: 'skipped', code: 'backup_not_configured' };
    }
    // Cinturón extra: si el entorno resuelto por backup.ts es demo, el
    // doble opt-in se exige igual aunque isDemo no lo hubiera visto.
    if (
      config.environment === 'demo' &&
      !flagIsTrue(record.BACKUP_ALLOW_DEMO_EXPORT)
    ) {
      console.error(
        '[cron] respaldo programado omitido: demo_export_not_allowed',
      );
      return { status: 'skipped', code: 'demo_export_not_allowed' };
    }
    const backupId = await scheduledBackupId(config.environment, now);
    const result = await exportEncryptedBackupToR2(
      env as IntegrationEnv & BackupEnv,
      { backupId, now, reason: 'scheduled' },
    );
    const status = BACKUP_EXPORT_STATUSES.includes(result?.status)
      ? result.status
      : 'failed';
    const code =
      typeof result?.code === 'string' && SAFE_CODE.test(result.code)
        ? result.code
        : 'unknown';
    console.log(
      `[cron] respaldo programado: estado=${status} codigo=${code}`,
    );
    return { status, code };
  } catch (err) {
    console.error(
      '[cron] respaldo programado falló:',
      safeErrorName(err),
    );
    return { status: 'failed', code: 'backup_hook_failed' };
  }
}

export async function processNotificationJobs(
  env: IntegrationEnv,
): Promise<ProcessSummary> {
  // Notificaciones, sync de Google y respaldo son ramas independientes
  // (N-16): si una lanza, las demás igual corren; el error queda en el
  // log y el resumen devuelto es el de notificaciones. El respaldo va
  // último a propósito: aunque tarde o truene, los recordatorios y el
  // sync ya terminaron y su resumen no cambia.
  let summary: ProcessSummary = { ...EMPTY_SUMMARY };
  // Holds temporales vencidos: se liberan en cada tick para que un
  // apartado sin confirmar nunca bloquee la agenda más de su TTL
  // (15 min + este cron). Rama independiente, solo conteo en log.
  await releaseExpiredAppointmentHolds(env.DB)
    .then((n) => {
      if (n) console.log('[cron] holds vencidos liberados:', n);
    })
    .catch((err) =>
      console.error('[cron] liberar holds vencidos falló:', safeErrorName(err)),
    );
  try {
    summary = await processDueNotificationJobs(env);
  } catch (err) {
    console.error(
      '[cron] procesar notificaciones falló:',
      safeErrorName(err),
    );
  }
  // Cola Zapier: entrantes failed/atascados + respuestas cuyo Catch Hook
  // falló. Rama independiente: si truena, notificaciones/Google/respaldo
  // ya corrieron o igual corren; solo conteos, sin PII.
  await processZapierMessengerQueue(env)
    .then((q) => {
      if (q.inbound || q.outbound) {
        console.log('[cron] cola Zapier:', JSON.stringify(q));
      }
    })
    .catch((err) =>
      console.error('[cron] cola Zapier falló:', safeErrorName(err)),
    );
  // Watchdog: rama independiente; un fallo no se traga en silencio
  // ni se loguea crudo (message/stack puede traer PII/secretos):
  // solo el nombre de error saneado, igual que las demás ramas.
  // El conteo también se sanea a entero finito antes del log.
  await processConversationWatchdog(env)
    .then((w) => {
      const incidents =
        typeof w?.incidents === 'number' && Number.isFinite(w.incidents) && w.incidents > 0
          ? Math.floor(w.incidents)
          : 0;
      if (incidents) console.log('[cron] watchdog Inés incidentes:', incidents);
    })
    .catch((err) =>
      console.error('[cron] watchdog Inés falló:', safeErrorName(err)),
    );
  await processIncompleteFollowups(env)
    .then((f) => { if (f.sent || f.failed) console.log('[cron] seguimiento incompleto:', JSON.stringify(f)); })
    .catch((err) => console.error('[cron] seguimiento incompleto falló:', safeErrorName(err)));
  await processResultReminders(env)
    .then((r) => { if (r.sent || r.failed) console.log('[cron] recordatorios resultados:', JSON.stringify(r)); })
    .catch((err) => console.error('[cron] recordatorios resultados falló:', safeErrorName(err)));
  // Borrado R2 de resultados vencidos/revocados (hardening P0): rama
  // independiente, solo conteos en log; si R2 falla, el próximo tick
  // reintenta sobre la fila sin marcador de borrado.
  await cleanupExpiredLabResults(env)
    .then((r) => { if (r.deleted || r.failed) console.log('[cron] limpieza resultados R2:', JSON.stringify(r)); })
    .catch((err) => console.error('[cron] limpieza resultados R2 falló:', safeErrorName(err)));
  await syncAllGoogleBusySlots(env).catch((err) =>
    console.error('[cron] sync Google falló:', safeErrorName(err)),
  );
  await maybeRunScheduledBackup(env).catch((err) =>
    console.error('[cron] respaldo programado falló:', safeErrorName(err)),
  );
  // Retención/ARCO (retention.ts): última rama independiente, ventana
  // diaria 10 UTC. Con RETENTION_PURGE_ENABLED='false' (valor en
  // wrangler.jsonc) es dry-run de conteos sin escrituras; sin flag ni
  // lee D1; la purga real exige 'true' expreso y no corre en demo.
  await maybeRunScheduledRetention(env).catch((err) =>
    console.error('[cron] retención falló:', safeErrorName(err)),
  );
  return summary;
}

/** Refresca bloqueos externos de todas las doctoras conectadas. */
export async function syncAllGoogleBusySlots(
  env: IntegrationEnv,
): Promise<{ synced: number; skipped: number }> {
  // Demo explícito o señales contradictorias: cero salidas externas,
  // también hacia Google (misma política que Messenger/Resend). Los
  // jobs de notificación igual se procesan como adaptador de prueba.
  // Un env con getters que truenan al leer las señales/configuración
  // también es fail-closed: sin poder confirmar que NO es demo, no
  // sale nada a Google (y el caller directo no recibe un throw).
  try {
    if (isDemo(env) || hasContradictoryDemoSignals(env)) {
      console.log(
        '[cron] sync Google omitido (demo explícito o señales contradictorias).',
      );
      return { synced: 0, skipped: 0 };
    }
    if (!env || typeof env !== 'object') return { synced: 0, skipped: 0 };
    if (!isGoogleConfigured(env)) return { synced: 0, skipped: 0 };
  } catch (err) {
    console.error('[cron] sync Google omitido:', safeErrorName(err));
    return { synced: 0, skipped: 0 };
  }
  let rows: { tenant_id: string; doctor_id: string }[] = [];
  try {
    const { results } = await env.DB.prepare(
      // Menos recientemente sincronizadas primero (NULL = nunca, va
      // primero en ASC): si la invocación se corta a mitad del loop,
      // el siguiente cron retoma por las que quedaron atrás en vez
      // de castigar siempre a la cola del orden arbitrario de D1.
      `SELECT tenant_id, doctor_id FROM google_calendar_connections
        WHERE status = 'connected' AND encrypted_tokens IS NOT NULL
        ORDER BY last_sync_at ASC, tenant_id ASC, doctor_id ASC`,
    ).all<{ tenant_id: string; doctor_id: string }>();
    // Filas corruptas/duplicadas: una conexión repetida no sincroniza
    // dos veces a la misma doctora (doble llamada a Google por cron) y
    // una fila sin ids utilizables no truena el resto. Los ids se
    // recortan antes de dedupear/sincronizar: ' tenant-1 ' y
    // 'tenant-1' son la misma conexión, no dos syncs (uno fallido).
    const seen = new Set<string>();
    rows = (Array.isArray(results) ? results : []).flatMap((row) => {
      if (
        !row ||
        typeof row.tenant_id !== 'string' ||
        !row.tenant_id.trim() ||
        typeof row.doctor_id !== 'string' ||
        !row.doctor_id.trim()
      ) {
        return [];
      }
      const tenant_id = row.tenant_id.trim();
      const doctor_id = row.doctor_id.trim();
      const key = `${tenant_id}\u0000${doctor_id}`;
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ tenant_id, doctor_id }];
    });
  } catch (err) {
    console.error('[cron] leer conexiones Google falló:', safeErrorName(err));
    return { synced: 0, skipped: 0 };
  }
  let synced = 0;
  let skipped = 0;
  for (const row of rows) {
    // Una doctora que truena no deja sin sincronizar a las demás.
    try {
      const result = await syncBusySlots(env, row.tenant_id, row.doctor_id);
      if (result?.status === 'synced') synced++;
      else skipped++;
    } catch (err) {
      skipped++;
      console.error('[cron] sync Google por doctora falló:', safeErrorName(err));
    }
  }
  return { synced, skipped };
}
