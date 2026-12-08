/**
 * Entrada del cron (worker/index.ts importa processNotificationJobs de aquí).
 * Cada 15 min: procesa notification_jobs vencidos y, fuera de demo, si
 * Google Calendar está configurado y conectado, refresca
 * external_busy_slots por doctora. Sin credenciales todo es no-op seguro
 * / adaptador de prueba. En demo explícito o con señales demo
 * contradictorias hay cero salidas externas: notificaciones caen a
 * test_logged y el sync de Google se omite por completo.
 *
 * Confirmación inmediata (REVIEW-NOTIFICATIONS N-07): el cron es la red
 * de seguridad; sin despacho inmediato, la confirmación de una reserva
 * puede tardar hasta 15 min. processDueNotificationJobs existe para eso:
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
 * Residuales documentados:
 * (1) Pre-lectura manage fallida: si resolveManageAppointment no
 * encuentra la cita o D1 falla, cancelar va sin filtro ni despacho
 * inmediato y reagendar va sin filtro (despacha con el id de la
 * respuesta, salvo no-op detectado); lo que quede pending sale en el
 * próximo cron (≤15 min). En la práctica esa pre-lectura nula suele ser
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
  isGoogleConfigured,
  syncBusySlots,
} from './google-calendar';
import {
  processNotificationJobs as processJobs,
  type ProcessOptions,
  type ProcessSummary,
} from './notifications';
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

export async function processNotificationJobs(
  env: IntegrationEnv,
): Promise<ProcessSummary> {
  // Notificaciones y sync de Google son independientes (N-16): si el
  // procesador lanza, el sync igual corre (y viceversa); el error queda
  // en el log y el resumen devuelto es el de lo que sí se procesó.
  let summary: ProcessSummary = { ...EMPTY_SUMMARY };
  try {
    summary = await processDueNotificationJobs(env);
  } catch (err) {
    console.error(
      '[cron] procesar notificaciones falló:',
      safeErrorName(err),
    );
  }
  await syncAllGoogleBusySlots(env).catch((err) =>
    console.error('[cron] sync Google falló:', safeErrorName(err)),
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
