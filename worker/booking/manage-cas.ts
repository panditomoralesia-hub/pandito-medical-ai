/**
 * Servicio común CAS para cancelar / reagendar — Recepción Médica.
 *
 * Por qué existe: la web (manage token, worker/booking/appointments.ts)
 * y el admin (worker/routes/admin.ts) ya cancelan/reagendan con guarda
 * optimista, pero Inés (worker/integrations/deepseek.ts, tools
 * cancel_appointment / reschedule_appointment) escribía directo:
 *  - cancelar: UPDATE sin snapshot esperado y DELETE de slots +
 *    cancelación de jobs SIN guarda; enqueue/dispatch/Google y el
 *    «cancelled: true» salían aunque el UPDATE cambiara 0 filas.
 *  - reagendar: DELETE+INSERT de slots y UPDATE sin status/horario/
 *    updated_at esperados; si cancelar ganaba la carrera, reagendar
 *    resucitaba slots y movía una cita cancelada, cancelaba el aviso
 *    de cancelación de la ganadora y encolaba avisos nuevos.
 *  - reagendar no tenía compuerta determinista de confirmación/
 *    negación como cancelar (solo la descripción de la tool).
 *
 * Este módulo es el núcleo único al que deben llamar los tres
 * adaptadores (web manage-token, admin, Inés/Messenger). NO está
 * cableado todavía: deepseek.ts/admin.ts/appointments.ts están en
 * edición activa por otros frentes; ver docs/CAS-CANCELAR-REAGENDAR.md
 * para el cableado exacto. No despliega nada ni manda mensajes: los
 * efectos externos (Google espejo, despacho de avisos) los inyecta el
 * adaptador y SOLO se invocan si esta operación ganó el CAS.
 *
 * Invariantes que garantiza el núcleo (un solo batch D1):
 *  1. El UPDATE principal es el primer statement y exige el snapshot
 *     leído completo: tenant + id + status + starts_at + ends_at +
 *     updated_at (+ doctor/clinic/service/patient si el adaptador los
 *     pasa) + prueba de actor (hash del manage token o patient_id de
 *     Messenger; admin va por sesión ya verificada fuera). updated_at
 *     cierra el ciclo A->B->A donde starts_at vuelve a coincidir.
 *  2. Todo statement secundario (borrar/insertar slots, cancelar jobs
 *     pending, jobs nuevos del adaptador, historial, auditoría) va
 *     condicionado con EXISTS a la fila TAL COMO LA DEJÓ esta
 *     operación, distinguida por un sello único sub-ms. La perdedora
 *     de una carrera no toca slots ni avisos de la ganadora.
 *  3. Los avisos nuevos nacen DENTRO del batch (secondary), nunca con
 *     un enqueue posterior: sin ventana para duplicar ni para que el
 *     cron reclame un aviso de una operación que perdió. La
 *     idempotency_key debe incluir `generation` (ver contexto que
 *     recibe secondary) para que A->B->A no choque con jobs viejos.
 *  4. Google/dispatch (effects.onCommitted) solo tras commit ganador.
 *     Un fallo de efectos no revierte ni se reporta como fallo de la
 *     cita: outcome sigue 'committed' con effects:'failed' y manda la
 *     reconciliación (google_event_id / cron de jobs).
 *  5. Reagendar al mismo horario (y misma doctora/clínica/servicio)
 *     es no-op verificado contra la fila actual: no cancela avisos ni
 *     duplica historial. Con snapshot viejo es conflicto, no no-op.
 *
 * Lo que el núcleo NO hace (responsabilidad del adaptador):
 *  - Autenticar: web resuelve el token a su hash, admin exige sesión/
 *    rol/tenant, Inés verifica PSID contra patients.messenger_psid.
 *    El núcleo solo ata la mutación a esa identidad ya verificada.
 *  - Disponibilidad del horario nuevo (getAvailability/assertBookable
 *    excluyendo la propia cita) ni reglas de tenant/servicio activo.
 *    El UNIQUE(doctor_id, slot_start) sigue siendo el candado final:
 *    si el horario se ocupó en la carrera, el batch entero se revierte
 *    y el resultado es conflicto 'slot_taken' con la cita intacta.
 *  - Reintentar con snapshot fresco una acción que la paciente ya
 *    confirmó (Inés/web): si hubo conflicto, se reconfirma mostrando
 *    el estado actual; nunca se ejecuta en silencio sobre otro
 *    horario. El admin sí puede recargar la agenda y reintentar.
 *
 * Nota Google/updated_at: syncAppointment enlaza/desenlaza
 * google_event_id actualizando también updated_at, así que un sync en
 * vuelo puede hacer fallar este CAS con un falso 'appointment_changed'
 * aunque la cita no cambió. Al cablear, quitar ese bump de updated_at
 * en google-calendar.ts (o agregar columna version y usarla aquí);
 * mientras tanto el adaptador trata ese conflicto como «releer y
 * reconfirmar», jamás como éxito.
 *
 * Sin PII: este módulo no registra logs ni devuelve nombre/correo/
 * teléfono/PSID/token; la auditoría solo lleva folio (si el adaptador
 * lo pasa), vía y horarios.
 */

export type ManageActor =
  /** Web: hash SHA-256 del manage token (nunca el token en claro). */
  | { kind: 'manage_token'; manageTokenHash: string }
  /** Inés/Messenger: paciente dueña, ya verificada por PSID fuera. */
  | { kind: 'messenger'; patientId: string }
  /** Panel: sesión/rol/tenant ya verificados fuera. */
  | { kind: 'admin'; userId?: string | null };

export type ManageableStatus = 'pending' | 'reserved' | 'confirmed' | 'waiting';

const MANAGEABLE: readonly string[] = ['pending', 'reserved', 'confirmed', 'waiting'];

/** Snapshot exacto de la fila que el adaptador leyó y la persona confirmó. */
export interface ExpectedAppointmentSnapshot {
  tenantId: string;
  appointmentId: string;
  status: string;
  startsAt: string;
  endsAt: string;
  updatedAt: string;
  /** Folio solo para auditoría; no participa en el CAS. */
  code?: string;
  doctorId?: string;
  clinicId?: string;
  serviceId?: string;
  patientId?: string;
}

/** Guarda de batch: condición sobre appointments tras el UPDATE ganador. */
export interface ManageBatchGuard {
  conditionSql: string;
  binds: unknown[];
  existsSql: string;
}

export interface ManageSecondaryContext {
  /** Sello único de la operación (updated_at/cancelled_at nuevos). */
  stamp: string;
  nowIso: string;
  /** Nonce por operación para idempotency_key de los jobs nuevos. */
  generation: string;
}

/**
 * Statements secundarios del adaptador (jobs nuevos). DEBEN construirse
 * con guardedInsert()/guard.existsSql: un statement sin guarda rompe
 * la invariante 2 y la perdedora tocaría avisos de la ganadora.
 */
export type ManageSecondaryFactory = (
  guard: ManageBatchGuard,
  ctx: ManageSecondaryContext,
) => D1PreparedStatement[];

export interface ManageEffects {
  /**
   * Solo si el CAS ganó y el batch commiteó. Aquí van, en este orden
   * sugerido: despacho de jobs vencidos de la cita y sync Google
   * (cancelar -> 'delete', reagendar -> 'update'/'upsert'), que relee
   * la fila ya mutada. Nunca llamar esto en conflicto/no-op.
   */
  onCommitted?: (result: ManageCommitted) => Promise<void>;
}

export interface ManageCommitted {
  outcome: 'committed';
  action: 'cancelled' | 'rescheduled';
  stamp: string;
  generation: string;
  previous: { status: string; startsAt: string; endsAt: string };
  current: { status: string; startsAt: string; endsAt: string; updatedAt: string };
  effects: 'ok' | 'failed' | 'none';
}

export type ManageResult =
  | ManageCommitted
  | {
      outcome: 'noop';
      action: 'rescheduled';
      current: { status: string; startsAt: string; endsAt: string; updatedAt: string };
    }
  | {
      outcome: 'conflict';
      action: 'cancelled' | 'rescheduled';
      reason:
        | 'already_cancelled'
        | 'appointment_changed'
        | 'not_found'
        | 'not_cancellable'
        | 'already_started'
        | 'slot_taken';
      /** Estado actual si se pudo releer con la identidad del actor. */
      current?: { status: string; startsAt: string; endsAt: string; updatedAt: string };
    };

export interface CancelCasInput {
  db: D1Database;
  actor: ManageActor;
  expected: ExpectedAppointmentSnapshot;
  now?: Date;
  cancellationReason?: string | null;
  historyReason?: string;
  secondary?: ManageSecondaryFactory;
  effects?: ManageEffects;
}

export interface RescheduleCasInput {
  db: D1Database;
  actor: ManageActor;
  expected: ExpectedAppointmentSnapshot;
  newStartsAt: string;
  newEndsAt: string;
  /** Celdas atómicas nuevas (slotStartsFor del motor, rejilla 5 min). */
  slotStartsMs: number[];
  slotMinutes?: number;
  /** Destino; por defecto los de la cita (admin puede cambiar doctora). */
  doctorId: string;
  clinicId: string;
  serviceId?: string;
  now?: Date;
  historyReason?: string;
  secondary?: ManageSecondaryFactory;
  effects?: ManageEffects;
}

/**
 * Sello único por operación: ISO de `now` + nonce sub-ms. Sin nonce,
 * dos operaciones en el mismo milisegundo comparten updated_at y la
 * guarda de la perdedora coincidiría con la fila de la ganadora.
 * Sigue siendo ISO válido; Date.parse lo trunca a ms.
 */
export function manageOperationStamp(now: Date): string {
  const nonce = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  return `${now.toISOString().slice(0, -1)}${String(nonce).padStart(6, '0')}Z`;
}

/** INSERT condicionado a la guarda: 0 filas si la operación perdió. */
export function guardedInsert(
  db: D1Database,
  insertPrefix: string,
  values: unknown[],
  guard: ManageBatchGuard,
): D1PreparedStatement {
  const placeholders = values.map(() => '?').join(', ');
  return db
    .prepare(`${insertPrefix} SELECT ${placeholders} WHERE ${guard.existsSql}`)
    .bind(...values, ...guard.binds);
}

function actorGuard(actor: ManageActor): { sql: string; binds: unknown[] } {
  switch (actor.kind) {
    case 'manage_token':
      return { sql: ' AND manage_token_hash = ?', binds: [actor.manageTokenHash] };
    case 'messenger':
      return { sql: ' AND patient_id = ?', binds: [actor.patientId] };
    case 'admin':
      return { sql: '', binds: [] };
  }
}

/** WHERE del CAS: snapshot completo + identidad del actor. */
function casWhere(
  actor: ManageActor,
  expected: ExpectedAppointmentSnapshot,
): { sql: string; binds: unknown[] } {
  let sql =
    'id = ? AND tenant_id = ? AND status = ? AND starts_at = ?' +
    ' AND ends_at = ? AND updated_at = ?';
  const binds: unknown[] = [
    expected.appointmentId,
    expected.tenantId,
    expected.status,
    expected.startsAt,
    expected.endsAt,
    expected.updatedAt,
  ];
  const optional: [string, string | undefined][] = [
    ['doctor_id', expected.doctorId],
    ['clinic_id', expected.clinicId],
    ['service_id', expected.serviceId],
    ['patient_id', expected.patientId],
  ];
  for (const [column, value] of optional) {
    if (value !== undefined) {
      sql += ` AND ${column} = ?`;
      binds.push(value);
    }
  }
  const guard = actorGuard(actor);
  return { sql: sql + guard.sql, binds: [...binds, ...guard.binds] };
}

function batchGuard(
  expected: ExpectedAppointmentSnapshot,
  condition: string,
  binds: unknown[],
): ManageBatchGuard {
  const conditionSql = `id = ? AND tenant_id = ? AND ${condition}`;
  return {
    conditionSql,
    binds: [expected.appointmentId, expected.tenantId, ...binds],
    existsSql: `EXISTS (SELECT 1 FROM appointments WHERE ${conditionSql})`,
  };
}

interface CurrentRow {
  status: string;
  starts_at: string;
  ends_at: string;
  updated_at: string;
  doctor_id: string;
  clinic_id: string;
  service_id: string;
}

async function readCurrent(
  db: D1Database,
  actor: ManageActor,
  expected: ExpectedAppointmentSnapshot,
): Promise<CurrentRow | null> {
  const guard = actorGuard(actor);
  return db
    .prepare(
      `SELECT status, starts_at, ends_at, updated_at, doctor_id, clinic_id, service_id
         FROM appointments WHERE id = ? AND tenant_id = ?${guard.sql}`,
    )
    .bind(expected.appointmentId, expected.tenantId, ...guard.binds)
    .first<CurrentRow>()
    .catch(() => null);
}

function currentOf(row: CurrentRow): {
  status: string;
  startsAt: string;
  endsAt: string;
  updatedAt: string;
} {
  return {
    status: row.status,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    updatedAt: row.updated_at,
  };
}

async function conflict(
  db: D1Database,
  actor: ManageActor,
  expected: ExpectedAppointmentSnapshot,
  action: 'cancelled' | 'rescheduled',
  forcedReason?: 'slot_taken',
): Promise<ManageResult> {
  const row = await readCurrent(db, actor, expected);
  if (!row) return { outcome: 'conflict', action, reason: 'not_found' };
  const reason =
    forcedReason ??
    (row.status === 'cancelled' ? 'already_cancelled' : 'appointment_changed');
  return { outcome: 'conflict', action, reason, current: currentOf(row) };
}

/** Prevalidación sobre el snapshot confirmado (sin tocar la DB). */
function precheck(
  expected: ExpectedAppointmentSnapshot,
  action: 'cancelled' | 'rescheduled',
  now: Date,
): ManageResult | null {
  if (expected.status === 'cancelled') {
    return { outcome: 'conflict', action, reason: 'already_cancelled' };
  }
  if (!MANAGEABLE.includes(expected.status)) {
    return { outcome: 'conflict', action, reason: 'not_cancellable' };
  }
  // starts_at corrupto (NaN) tampoco se modifica.
  if (!(new Date(expected.startsAt).getTime() > now.getTime())) {
    return { outcome: 'conflict', action, reason: 'already_started' };
  }
  return null;
}

function isUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /unique constraint|SQLITE_CONSTRAINT/i.test(message);
}

function historyAndAudit(
  db: D1Database,
  actor: ManageActor,
  expected: ExpectedAppointmentSnapshot,
  guard: ManageBatchGuard,
  args: {
    toStatus: string;
    reason: string;
    auditAction: string;
    metadata: Record<string, unknown>;
    nowIso: string;
  },
): D1PreparedStatement[] {
  const changedBy = actor.kind === 'admin' ? (actor.userId ?? null) : null;
  return [
    guardedInsert(
      db,
      `INSERT INTO appointment_status_history
         (id, tenant_id, appointment_id, from_status, to_status, changed_by, reason, created_at)`,
      [
        crypto.randomUUID(),
        expected.tenantId,
        expected.appointmentId,
        expected.status,
        args.toStatus,
        changedBy,
        args.reason,
        args.nowIso,
      ],
      guard,
    ),
    guardedInsert(
      db,
      `INSERT INTO audit_logs
         (id, tenant_id, user_id, action, entity_type, entity_id, metadata_json, created_at)`,
      [
        crypto.randomUUID(),
        expected.tenantId,
        changedBy,
        args.auditAction,
        'appointment',
        expected.appointmentId,
        JSON.stringify({
          ...(expected.code ? { code: expected.code } : {}),
          via: actor.kind,
          ...args.metadata,
        }),
        args.nowIso,
      ],
      guard,
    ),
  ];
}

async function runEffects(
  committed: ManageCommitted,
  effects?: ManageEffects,
): Promise<ManageCommitted> {
  if (!effects?.onCommitted) return committed;
  try {
    await effects.onCommitted(committed);
    return { ...committed, effects: 'ok' };
  } catch {
    // La cita ya commiteó: reportar fallo aquí invitaría un reintento
    // que duplicaría avisos. Reconcilia el cron / google_event_id.
    return { ...committed, effects: 'failed' };
  }
}

/** Cancelar con CAS. Ver invariantes en la cabecera del módulo. */
export async function cancelAppointmentCas(
  input: CancelCasInput,
): Promise<ManageResult> {
  const { db, actor, expected } = input;
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const early = precheck(expected, 'cancelled', now);
  if (early) return early;

  const stamp = manageOperationStamp(now);
  const generation = crypto.randomUUID();
  const guard = batchGuard(
    expected,
    "status = 'cancelled' AND cancelled_at = ? AND updated_at = ?",
    [stamp, stamp],
  );
  const cas = casWhere(actor, expected);
  let results: D1Result[];
  try {
    results = await db.batch([
      db
        .prepare(
          `UPDATE appointments
              SET status = 'cancelled', cancelled_at = ?, cancellation_reason = ?, updated_at = ?
            WHERE ${cas.sql}`,
        )
        .bind(stamp, input.cancellationReason ?? null, stamp, ...cas.binds),
      // Liberar el horario y apagar avisos viejos solo si ganamos.
      // Jobs 'processing' ya reclamados no se tocan: el procesador
      // revalida el estado de la cita tras el claim antes de enviar.
      db
        .prepare(
          `DELETE FROM appointment_slots
            WHERE tenant_id = ? AND appointment_id = ? AND ${guard.existsSql}`,
        )
        .bind(expected.tenantId, expected.appointmentId, ...guard.binds),
      db
        .prepare(
          `UPDATE notification_jobs SET status = 'cancelled', updated_at = ?
            WHERE tenant_id = ? AND appointment_id = ? AND status = 'pending'
              AND ${guard.existsSql}`,
        )
        .bind(nowIso, expected.tenantId, expected.appointmentId, ...guard.binds),
      ...(input.secondary?.(guard, { stamp, nowIso, generation }) ?? []),
      ...historyAndAudit(db, actor, expected, guard, {
        toStatus: 'cancelled',
        reason: input.historyReason ?? 'Cancelada',
        auditAction: 'appointment.cancel',
        metadata: { from: expected.startsAt },
        nowIso,
      }),
    ]);
  } catch (error) {
    if (isUniqueViolation(error)) return conflict(db, actor, expected, 'cancelled');
    throw error;
  }
  if (!results[0]?.meta?.changes) {
    return conflict(db, actor, expected, 'cancelled');
  }
  return runEffects(
    {
      outcome: 'committed',
      action: 'cancelled',
      stamp,
      generation,
      previous: {
        status: expected.status,
        startsAt: expected.startsAt,
        endsAt: expected.endsAt,
      },
      current: {
        status: 'cancelled',
        startsAt: expected.startsAt,
        endsAt: expected.endsAt,
        updatedAt: stamp,
      },
      effects: input.effects?.onCommitted ? 'ok' : 'none',
    },
    input.effects,
  );
}

/** Reagendar con CAS. Ver invariantes en la cabecera del módulo. */
export async function rescheduleAppointmentCas(
  input: RescheduleCasInput,
): Promise<ManageResult> {
  const { db, actor, expected } = input;
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const early = precheck(expected, 'rescheduled', now);
  if (early) return early;

  const newStartMs = new Date(input.newStartsAt).getTime();
  const newEndMs = new Date(input.newEndsAt).getTime();
  if (
    Number.isNaN(newStartMs) ||
    Number.isNaN(newEndMs) ||
    newEndMs <= newStartMs ||
    newStartMs <= now.getTime()
  ) {
    return { outcome: 'conflict', action: 'rescheduled', reason: 'already_started' };
  }
  const newStartsAt = new Date(newStartMs).toISOString();
  const newEndsAt = new Date(newEndMs).toISOString();
  const sameSlot =
    newStartMs === new Date(expected.startsAt).getTime() &&
    newEndMs === new Date(expected.endsAt).getTime() &&
    (expected.doctorId === undefined || expected.doctorId === input.doctorId) &&
    (expected.clinicId === undefined || expected.clinicId === input.clinicId) &&
    (input.serviceId === undefined ||
      expected.serviceId === undefined ||
      expected.serviceId === input.serviceId);
  if (sameSlot) {
    // No-op solo si la fila sigue siendo exactamente la confirmada;
    // con snapshot viejo es conflicto (pudo cancelarse/moverse).
    const row = await readCurrent(db, actor, expected);
    if (
      row &&
      row.status === expected.status &&
      row.starts_at === expected.startsAt &&
      row.ends_at === expected.endsAt &&
      row.updated_at === expected.updatedAt &&
      row.doctor_id === input.doctorId &&
      row.clinic_id === input.clinicId
    ) {
      return { outcome: 'noop', action: 'rescheduled', current: currentOf(row) };
    }
    return conflict(db, actor, expected, 'rescheduled');
  }

  const stamp = manageOperationStamp(now);
  const generation = crypto.randomUUID();
  const guard = batchGuard(
    expected,
    'status = ? AND starts_at = ? AND ends_at = ? AND updated_at = ?',
    [expected.status, newStartsAt, newEndsAt, stamp],
  );
  const cas = casWhere(actor, expected);
  const slotMinutes = input.slotMinutes ?? 5;
  let results: D1Result[];
  try {
    results = await db.batch([
      db
        .prepare(
          `UPDATE appointments
              SET starts_at = ?, ends_at = ?, doctor_id = ?, clinic_id = ?,
                  service_id = COALESCE(?, service_id), updated_at = ?
            WHERE ${cas.sql}`,
        )
        .bind(
          newStartsAt,
          newEndsAt,
          input.doctorId,
          input.clinicId,
          input.serviceId ?? null,
          stamp,
          ...cas.binds,
        ),
      db
        .prepare(
          `DELETE FROM appointment_slots
            WHERE tenant_id = ? AND appointment_id = ? AND ${guard.existsSql}`,
        )
        .bind(expected.tenantId, expected.appointmentId, ...guard.binds),
      ...input.slotStartsMs.map((slotStartMs) =>
        guardedInsert(
          db,
          `INSERT INTO appointment_slots
             (id, tenant_id, appointment_id, doctor_id, clinic_id, slot_start, slot_end, created_at)`,
          [
            crypto.randomUUID(),
            expected.tenantId,
            expected.appointmentId,
            input.doctorId,
            input.clinicId,
            new Date(slotStartMs).toISOString(),
            new Date(slotStartMs + slotMinutes * 60_000).toISOString(),
            nowIso,
          ],
          guard,
        ),
      ),
      db
        .prepare(
          `UPDATE notification_jobs SET status = 'cancelled', updated_at = ?
            WHERE tenant_id = ? AND appointment_id = ? AND status = 'pending'
              AND ${guard.existsSql}`,
        )
        .bind(nowIso, expected.tenantId, expected.appointmentId, ...guard.binds),
      ...(input.secondary?.(guard, { stamp, nowIso, generation }) ?? []),
      ...historyAndAudit(db, actor, expected, guard, {
        toStatus: expected.status,
        reason:
          input.historyReason ??
          `Reagendada: ${expected.startsAt} -> ${newStartsAt}`,
        auditAction: 'appointment.reschedule',
        metadata: { from: expected.startsAt, to: newStartsAt },
        nowIso,
      }),
    ]);
  } catch (error) {
    // UNIQUE de slots: el horario se ocupó en la carrera y el batch
    // completo se revirtió (la cita conserva horario/slots/avisos).
    // UNIQUE de jobs del adaptador: también conflicto, nunca éxito.
    if (isUniqueViolation(error)) {
      return conflict(db, actor, expected, 'rescheduled', 'slot_taken');
    }
    throw error;
  }
  if (!results[0]?.meta?.changes) {
    return conflict(db, actor, expected, 'rescheduled');
  }
  return runEffects(
    {
      outcome: 'committed',
      action: 'rescheduled',
      stamp,
      generation,
      previous: {
        status: expected.status,
        startsAt: expected.startsAt,
        endsAt: expected.endsAt,
      },
      current: {
        status: expected.status,
        startsAt: newStartsAt,
        endsAt: newEndsAt,
        updatedAt: stamp,
      },
      effects: input.effects?.onCommitted ? 'ok' : 'none',
    },
    input.effects,
  );
}

/* ------------------------------------------------------------------ */
/* Compuerta determinista de confirmación (Inés: cancelar/reagendar)  */
/* ------------------------------------------------------------------ */

/**
 * Cancelar ya tenía compuerta en deepseek.ts (pregunta determinista +
 * isCancelNegation/isCancelConfirmation); reagendar no: el modelo
 * podía mover la cita ante un «sí» ambiguo o un «sí, pero no la
 * muevas». La compuerta segura es de dos pasos y atada a un pendiente
 * del servidor, no al texto libre del modelo:
 *  1. Inés propone y el servidor guarda el pendiente (p. ej. en
 *     messages.metadata_json del mensaje saliente de confirmación,
 *     sin migración) con snapshot esperado + horario destino.
 *  2. Solo una afirmación clara, sin negación, dentro de la vigencia
 *     y con la cita todavía en el snapshot confirmado ejecuta el CAS.
 * Negación manda siempre; cualquier instrucción nueva en el mismo
 * mensaje («sí, pero mejor el viernes») es ambigua y se reconfirma.
 */

export interface PendingManageConfirmation {
  v: 1;
  action: 'cancelled' | 'rescheduled';
  tenantId: string;
  conversationId: string;
  appointmentId: string;
  code: string;
  expected: {
    status: string;
    startsAt: string;
    endsAt: string;
    updatedAt: string;
  };
  /** Solo reagendar: destino confirmado por la paciente. */
  toStartsAt?: string;
  toEndsAt?: string;
  issuedAt: string;
  expiresAt: string;
  nonce: string;
}

export function buildPendingManageConfirmation(args: {
  action: 'cancelled' | 'rescheduled';
  tenantId: string;
  conversationId: string;
  expected: ExpectedAppointmentSnapshot;
  toStartsAt?: string;
  toEndsAt?: string;
  now?: Date;
  ttlMinutes?: number;
}): PendingManageConfirmation {
  const now = args.now ?? new Date();
  return {
    v: 1,
    action: args.action,
    tenantId: args.tenantId,
    conversationId: args.conversationId,
    appointmentId: args.expected.appointmentId,
    code: args.expected.code ?? '',
    expected: {
      status: args.expected.status,
      startsAt: args.expected.startsAt,
      endsAt: args.expected.endsAt,
      updatedAt: args.expected.updatedAt,
    },
    ...(args.action === 'rescheduled'
      ? { toStartsAt: args.toStartsAt, toEndsAt: args.toEndsAt }
      : {}),
    issuedAt: now.toISOString(),
    expiresAt: new Date(
      now.getTime() + (args.ttlMinutes ?? 30) * 60_000,
    ).toISOString(),
    nonce: crypto.randomUUID(),
  };
}

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const isIso = (v: unknown): v is string =>
  typeof v === 'string' && ISO_UTC.test(v) && !Number.isNaN(Date.parse(v));

/** Valida un pendiente leído de metadata_json; basura = null (fail-closed). */
export function parsePendingManageConfirmation(
  raw: unknown,
): PendingManageConfirmation | null {
  let value: unknown = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const p = value as Record<string, unknown>;
  const expected = p.expected as Record<string, unknown> | undefined;
  if (
    p.v !== 1 ||
    (p.action !== 'cancelled' && p.action !== 'rescheduled') ||
    typeof p.tenantId !== 'string' ||
    typeof p.conversationId !== 'string' ||
    typeof p.appointmentId !== 'string' ||
    typeof p.code !== 'string' ||
    typeof p.nonce !== 'string' ||
    !isIso(p.issuedAt) ||
    !isIso(p.expiresAt) ||
    !expected ||
    typeof expected.status !== 'string' ||
    !isIso(expected.startsAt) ||
    !isIso(expected.endsAt) ||
    !isIso(expected.updatedAt)
  ) {
    return null;
  }
  if (p.action === 'rescheduled' && (!isIso(p.toStartsAt) || !isIso(p.toEndsAt))) {
    return null;
  }
  return value as PendingManageConfirmation;
}

export function normalizeManageText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const MANAGE_NEGATION =
  /\b(no|nunca|jamas)\s+(quiero\s+|quisiera\s+|necesito\s+|deseo\s+)?(la\s+|lo\s+)?(cancelar|cancela|canceles|cancele|cancelarla|anular|anula|reagendar|reagenda|reagendes|reagende|reagendarla|cambiar|cambia|cambies|cambie|cambiarla|mover|mueva|muevas|moverla)\b|\b(si|claro|ok|confirmo|confirmado|va|dale)\b[^.!?\n]{0,24}\b(pero\s+no|que\s+no|mejor\s+no)\b|^\s*(si|claro|ok|confirmo|confirmado|va|dale)?[,\s]*(que\s+)?no\s*[.!]?\s*$|\b(mejor no|ya no|dejalo asi|dejala asi|dejalo|dejala|mantenla|conservala|keep my appointment|do not cancel|dont cancel|do not reschedule|dont reschedule)\b|^\s*no\b[^.!?\n]{0,30}\b(gracias|dejalo|dejala|asi esta bien)\b/;

const MANAGE_AFFIRMATION =
  /^\s*(si|claro|va|dale|ok|confirmo|confirmado|adelante|yes)\b|^\s*(cancela|cancele|cancelala|reagenda|reagende|reagendala|cambiala|muevela)\b|\b(si|claro|confirmo)\b[^.!?\n]{0,20}\b(cancele|cancela|reagende|reagenda|cambie|cambia|mueva)\b/;

/** Instrucción nueva en el mismo mensaje: no es un «sí» limpio. */
const MANAGE_NEW_INSTRUCTION =
  /\b(pero|mejor|en vez|en lugar|otro dia|otra hora|otro horario|el lunes|el martes|el miercoles|el jueves|el viernes|el sabado|el domingo|manana|hoy)\b|\d{1,2}:\d{2}/;

export type ManageReplyClass = 'affirm' | 'negate' | 'ambiguous' | 'other';

export function classifyManageReply(input: string): ManageReplyClass {
  const text = normalizeManageText(input);
  if (!text) return 'other';
  // La negación manda aunque venga con un «sí» delante.
  if (MANAGE_NEGATION.test(text)) return 'negate';
  if (MANAGE_AFFIRMATION.test(text)) {
    return MANAGE_NEW_INSTRUCTION.test(text) ? 'ambiguous' : 'affirm';
  }
  return 'other';
}

export type PendingManageEvaluation =
  | { decision: 'confirmed'; pending: PendingManageConfirmation }
  | { decision: 'negated'; pending: PendingManageConfirmation }
  | {
      decision: 'needs_confirmation';
      reason: 'expired' | 'mismatch' | 'ambiguous' | 'no_pending';
    };

/**
 * Decide si el mensaje de la paciente ejecuta el pendiente. Exige:
 * mismo tenant/conversación, vigencia, cita todavía en el snapshot
 * que se le mostró y afirmación limpia. Todo lo demás reconfirma.
 */
export function evaluatePendingManageConfirmation(args: {
  pending: PendingManageConfirmation | null;
  userText: string;
  tenantId: string;
  conversationId: string;
  current: { status: string; startsAt: string; endsAt: string; updatedAt: string } | null;
  now?: Date;
}): PendingManageEvaluation {
  const { pending } = args;
  if (!pending) return { decision: 'needs_confirmation', reason: 'no_pending' };
  const now = args.now ?? new Date();
  if (
    pending.tenantId !== args.tenantId ||
    pending.conversationId !== args.conversationId ||
    !args.current ||
    args.current.status !== pending.expected.status ||
    args.current.startsAt !== pending.expected.startsAt ||
    args.current.endsAt !== pending.expected.endsAt ||
    args.current.updatedAt !== pending.expected.updatedAt
  ) {
    return { decision: 'needs_confirmation', reason: 'mismatch' };
  }
  if (now.getTime() > Date.parse(pending.expiresAt)) {
    return { decision: 'needs_confirmation', reason: 'expired' };
  }
  const reply = classifyManageReply(args.userText);
  if (reply === 'negate') return { decision: 'negated', pending };
  if (reply === 'affirm') return { decision: 'confirmed', pending };
  return { decision: 'needs_confirmation', reason: 'ambiguous' };
}

/** Texto exacto de confirmación que Inés debe mandar (determinista). */
export function rescheduleConfirmationPrompt(args: {
  code: string;
  fromLabel: string;
  toLabel: string;
}): string {
  return (
    `Claro 😊 ¿Reagendo su cita?\n` +
    `📅 Actual: ${args.fromLabel}\n` +
    `📅 Nueva: ${args.toLabel}\n` +
    `🎟️ Folio: ${args.code}\n` +
    `Respóndame «sí, reagende» o «no, no la reagende».`
  );
}

export function cancelConfirmationPrompt(args: {
  code: string;
  fromLabel: string;
}): string {
  return (
    `Claro 😊 ¿Cancelo su cita?\n` +
    `📅 ${args.fromLabel}\n` +
    `🎟️ Folio: ${args.code}\n` +
    `Respóndame «sí, cancele» o «no, no cancele».`
  );
}
