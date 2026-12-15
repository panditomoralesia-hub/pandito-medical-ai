/**
 * Tests sintéticos del servicio CAS común cancelar/reagendar
 * (worker/booking/manage-cas.ts). SQLite real en memoria (node:sqlite)
 * con un adaptador mínimo de la interfaz D1 (prepare/bind/first/batch
 * transaccional): las carreras se simulan ejecutando la operación
 * ganadora antes que la perdedora con el snapshot ya viejo, que es
 * exactamente lo que D1 serializa en producción. Sin PII, sin red,
 * sin mensajes: los efectos Google/dispatch son espías.
 */
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import {
  buildPendingManageConfirmation,
  cancelAppointmentCas,
  classifyManageReply,
  evaluatePendingManageConfirmation,
  guardedInsert,
  parsePendingManageConfirmation,
  rescheduleAppointmentCas,
  rescheduleConfirmationPrompt,
  type ExpectedAppointmentSnapshot,
  type ManageSecondaryFactory,
} from '../worker/booking/manage-cas';

/* Adaptador D1 mínimo sobre SQLite real. */
class FakeStatement {
  binds: unknown[] = [];
  constructor(
    private db: DatabaseSync,
    private sql: string,
  ) {}
  bind(...values: unknown[]): this {
    this.binds = values;
    return this;
  }
  async first<T>(): Promise<T | null> {
    const row = this.db
      .prepare(this.sql)
      .get(...(this.binds as never[])) as T | undefined;
    return row ?? null;
  }
  runSync(): { meta: { changes: number } } {
    const result = this.db
      .prepare(this.sql)
      .run(...(this.binds as never[]));
    return { meta: { changes: Number(result.changes) } };
  }
}

class FakeD1 {
  readonly sqlite = new DatabaseSync(':memory:');
  prepare(sql: string): FakeStatement {
    return new FakeStatement(this.sqlite, sql);
  }
  async batch(statements: FakeStatement[]): Promise<{ meta: { changes: number } }[]> {
    this.sqlite.exec('BEGIN');
    try {
      const results = statements.map((s) => s.runSync());
      this.sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      this.sqlite.exec('ROLLBACK');
      throw error;
    }
  }
  asD1(): D1Database {
    return this as unknown as D1Database;
  }
  rows<T>(sql: string, ...binds: unknown[]): T[] {
    return this.sqlite.prepare(sql).all(...(binds as never[])) as T[];
  }
  one<T>(sql: string, ...binds: unknown[]): T {
    return this.sqlite.prepare(sql).get(...(binds as never[])) as T;
  }
}

const NOW = new Date('2027-01-04T14:00:00.000Z');
const START_A = '2027-01-05T16:00:00.000Z';
const END_A = '2027-01-05T16:40:00.000Z';
const START_B = '2027-01-06T16:00:00.000Z';
const END_B = '2027-01-06T16:40:00.000Z';
const UPDATED = '2027-01-04T10:00:00.000Z';

function seed(): FakeD1 {
  const db = new FakeD1();
  db.sqlite.exec(`
    CREATE TABLE appointments (
      id TEXT PRIMARY KEY, tenant_id TEXT, clinic_id TEXT, doctor_id TEXT,
      service_id TEXT, patient_id TEXT, code TEXT, starts_at TEXT, ends_at TEXT,
      status TEXT, notify_channel TEXT, manage_token_hash TEXT,
      google_event_id TEXT, cancelled_at TEXT, cancellation_reason TEXT,
      created_at TEXT, updated_at TEXT
    );
    CREATE TABLE appointment_slots (
      id TEXT PRIMARY KEY, tenant_id TEXT, appointment_id TEXT, doctor_id TEXT,
      clinic_id TEXT, slot_start TEXT, slot_end TEXT, created_at TEXT,
      UNIQUE (doctor_id, slot_start)
    );
    CREATE TABLE notification_jobs (
      id TEXT PRIMARY KEY, tenant_id TEXT, appointment_id TEXT, patient_id TEXT,
      template_key TEXT, channel TEXT, recipient TEXT, payload_json TEXT,
      scheduled_at TEXT, status TEXT, idempotency_key TEXT UNIQUE,
      created_at TEXT, updated_at TEXT
    );
    CREATE TABLE appointment_status_history (
      id TEXT PRIMARY KEY, tenant_id TEXT, appointment_id TEXT, from_status TEXT,
      to_status TEXT, changed_by TEXT, reason TEXT, created_at TEXT
    );
    CREATE TABLE audit_logs (
      id TEXT PRIMARY KEY, tenant_id TEXT, user_id TEXT, action TEXT,
      entity_type TEXT, entity_id TEXT, metadata_json TEXT, created_at TEXT
    );
  `);
  db.sqlite
    .prepare(
      `INSERT INTO appointments VALUES
       ('appt-1','tenant-1','clinic-1','doctor-1','service-1','patient-1',
        'PM-AAAAAA',?,?, 'confirmed','messenger','hash-sintetico',NULL,NULL,NULL,?,?)`,
    )
    .run(START_A, END_A, UPDATED, UPDATED);
  for (let i = 0; i < 8; i++) {
    const start = new Date(Date.parse(START_A) + i * 5 * 60_000);
    db.sqlite
      .prepare('INSERT INTO appointment_slots VALUES (?,?,?,?,?,?,?,?)')
      .run(
        `slot-a-${i}`,
        'tenant-1',
        'appt-1',
        'doctor-1',
        'clinic-1',
        start.toISOString(),
        new Date(start.getTime() + 5 * 60_000).toISOString(),
        UPDATED,
      );
  }
  db.sqlite
    .prepare(
      `INSERT INTO notification_jobs VALUES
       ('job-old','tenant-1','appt-1','patient-1','appointment_reminder_24h',
        'messenger','sintetico','{}',?,'pending','job-old-key',?,?)`,
    )
    .run(START_A, UPDATED, UPDATED);
  return db;
}

function snapshot(
  overrides: Partial<ExpectedAppointmentSnapshot> = {},
): ExpectedAppointmentSnapshot {
  return {
    tenantId: 'tenant-1',
    appointmentId: 'appt-1',
    status: 'confirmed',
    startsAt: START_A,
    endsAt: END_A,
    updatedAt: UPDATED,
    code: 'PM-AAAAAA',
    doctorId: 'doctor-1',
    clinicId: 'clinic-1',
    serviceId: 'service-1',
    patientId: 'patient-1',
    ...overrides,
  };
}

/** Jobs nuevos del adaptador: siempre con guarda + generation. */
const noticeJobs =
  (kind: 'cancelled' | 'rescheduled'): ManageSecondaryFactory =>
  (guard, ctx) => [
    guardedInsert(
      // El adaptador real pasa su D1; aquí se reconstruye vía closure abajo.
      currentDb.asD1(),
      `INSERT INTO notification_jobs
         (id, tenant_id, appointment_id, patient_id, template_key, channel,
          recipient, payload_json, scheduled_at, status, idempotency_key,
          created_at, updated_at)`,
      [
        crypto.randomUUID(),
        'tenant-1',
        'appt-1',
        'patient-1',
        `appointment_${kind}`,
        'messenger',
        'sintetico',
        '{}',
        ctx.nowIso,
        'pending',
        `appt-1:${kind}:messenger:${ctx.nowIso}:${ctx.generation}`,
        ctx.nowIso,
        ctx.nowIso,
      ],
      guard,
    ),
  ];

let currentDb: FakeD1;
function fresh(): FakeD1 {
  currentDb = seed();
  return currentDb;
}

const slotStartsB = Array.from({ length: 8 }, (_, i) =>
  Date.parse(START_B) + i * 5 * 60_000,
);

describe('CAS cancelar', () => {
  it('ganadora: libera slots, apaga avisos viejos, un aviso nuevo, historial/auditoría y efectos una vez', async () => {
    const db = fresh();
    const effects = vi.fn(async () => undefined);
    const result = await cancelAppointmentCas({
      db: db.asD1(),
      actor: { kind: 'messenger', patientId: 'patient-1' },
      expected: snapshot(),
      now: NOW,
      secondary: noticeJobs('cancelled'),
      effects: { onCommitted: effects },
    });
    expect(result.outcome).toBe('committed');
    expect(effects).toHaveBeenCalledTimes(1);
    expect(db.rows('SELECT * FROM appointment_slots')).toHaveLength(0);
    const jobs = db.rows<{ template_key: string; status: string }>(
      'SELECT template_key, status FROM notification_jobs ORDER BY template_key',
    );
    expect(jobs).toEqual([
      { template_key: 'appointment_cancelled', status: 'pending' },
      { template_key: 'appointment_reminder_24h', status: 'cancelled' },
    ]);
    expect(db.rows('SELECT * FROM appointment_status_history')).toHaveLength(1);
    expect(db.rows('SELECT * FROM audit_logs')).toHaveLength(1);
  });

  it('doble cancelar: la segunda es already_cancelled sin duplicar aviso ni efectos', async () => {
    const db = fresh();
    const effects = vi.fn(async () => undefined);
    const input = {
      db: db.asD1(),
      actor: { kind: 'manage_token', manageTokenHash: 'hash-sintetico' } as const,
      expected: snapshot(),
      now: NOW,
      secondary: noticeJobs('cancelled'),
      effects: { onCommitted: effects },
    };
    expect((await cancelAppointmentCas(input)).outcome).toBe('committed');
    const second = await cancelAppointmentCas(input);
    expect(second).toMatchObject({ outcome: 'conflict', reason: 'already_cancelled' });
    expect(effects).toHaveBeenCalledTimes(1);
    expect(
      db.rows(
        "SELECT * FROM notification_jobs WHERE template_key = 'appointment_cancelled'",
      ),
    ).toHaveLength(1);
    expect(db.rows('SELECT * FROM appointment_status_history')).toHaveLength(1);
  });

  it('actor equivocado (hash/patient) no muta ni filtra estado', async () => {
    const db = fresh();
    const result = await cancelAppointmentCas({
      db: db.asD1(),
      actor: { kind: 'messenger', patientId: 'patient-otra' },
      expected: snapshot(),
      now: NOW,
      secondary: noticeJobs('cancelled'),
    });
    expect(result).toMatchObject({ outcome: 'conflict', reason: 'not_found' });
    expect(db.one<{ status: string }>('SELECT status FROM appointments').status).toBe(
      'confirmed',
    );
    expect(db.rows('SELECT * FROM appointment_slots')).toHaveLength(8);
  });
});

describe('CAS reagendar y carreras cancelar-vs-reagendar', () => {
  it('reagendar gana y cancelar con snapshot viejo no toca slots/avisos de la ganadora', async () => {
    const db = fresh();
    const effects = vi.fn(async () => undefined);
    const moved = await rescheduleAppointmentCas({
      db: db.asD1(),
      actor: { kind: 'admin', userId: 'user-1' },
      expected: snapshot(),
      newStartsAt: START_B,
      newEndsAt: END_B,
      slotStartsMs: slotStartsB,
      doctorId: 'doctor-1',
      clinicId: 'clinic-1',
      now: NOW,
      secondary: noticeJobs('rescheduled'),
      effects: { onCommitted: effects },
    });
    expect(moved.outcome).toBe('committed');

    const staleCancel = await cancelAppointmentCas({
      db: db.asD1(),
      actor: { kind: 'messenger', patientId: 'patient-1' },
      expected: snapshot(),
      now: NOW,
      secondary: noticeJobs('cancelled'),
      effects: { onCommitted: effects },
    });
    expect(staleCancel).toMatchObject({
      outcome: 'conflict',
      reason: 'appointment_changed',
    });
    expect(effects).toHaveBeenCalledTimes(1);
    const appt = db.one<{ status: string; starts_at: string }>(
      'SELECT status, starts_at FROM appointments',
    );
    expect(appt).toEqual({ status: 'confirmed', starts_at: START_B });
    expect(db.rows('SELECT * FROM appointment_slots')).toHaveLength(8);
    const pending = db.rows<{ template_key: string }>(
      "SELECT template_key FROM notification_jobs WHERE status = 'pending'",
    );
    expect(pending).toEqual([{ template_key: 'appointment_rescheduled' }]);
  });

  it('cancelar gana y reagendar con snapshot viejo no resucita slots ni avisos', async () => {
    const db = fresh();
    const effects = vi.fn(async () => undefined);
    expect(
      (
        await cancelAppointmentCas({
          db: db.asD1(),
          actor: { kind: 'manage_token', manageTokenHash: 'hash-sintetico' },
          expected: snapshot(),
          now: NOW,
          secondary: noticeJobs('cancelled'),
          effects: { onCommitted: effects },
        })
      ).outcome,
    ).toBe('committed');

    const staleMove = await rescheduleAppointmentCas({
      db: db.asD1(),
      actor: { kind: 'messenger', patientId: 'patient-1' },
      expected: snapshot(),
      newStartsAt: START_B,
      newEndsAt: END_B,
      slotStartsMs: slotStartsB,
      doctorId: 'doctor-1',
      clinicId: 'clinic-1',
      now: NOW,
      secondary: noticeJobs('rescheduled'),
      effects: { onCommitted: effects },
    });
    expect(staleMove).toMatchObject({
      outcome: 'conflict',
      reason: 'already_cancelled',
    });
    expect(effects).toHaveBeenCalledTimes(1);
    expect(db.rows('SELECT * FROM appointment_slots')).toHaveLength(0);
    const pending = db.rows<{ template_key: string }>(
      "SELECT template_key FROM notification_jobs WHERE status = 'pending'",
    );
    // El aviso de cancelación de la ganadora sigue vivo; no nació el de reagendado.
    expect(pending).toEqual([{ template_key: 'appointment_cancelled' }]);
    expect(db.rows('SELECT * FROM appointment_status_history')).toHaveLength(1);
  });

  it('horario destino ocupado: slot_taken y batch revertido (cita, slots y avisos intactos)', async () => {
    const db = fresh();
    db.sqlite
      .prepare(
        `INSERT INTO appointment_slots VALUES
         ('slot-ajeno','tenant-1','appt-otra','doctor-1','clinic-1',?,?,?)`,
      )
      .run(START_B, new Date(Date.parse(START_B) + 5 * 60_000).toISOString(), UPDATED);
    const effects = vi.fn(async () => undefined);
    const result = await rescheduleAppointmentCas({
      db: db.asD1(),
      actor: { kind: 'messenger', patientId: 'patient-1' },
      expected: snapshot(),
      newStartsAt: START_B,
      newEndsAt: END_B,
      slotStartsMs: slotStartsB,
      doctorId: 'doctor-1',
      clinicId: 'clinic-1',
      now: NOW,
      secondary: noticeJobs('rescheduled'),
      effects: { onCommitted: effects },
    });
    expect(result).toMatchObject({ outcome: 'conflict', reason: 'slot_taken' });
    expect(effects).not.toHaveBeenCalled();
    expect(
      db.one<{ starts_at: string }>('SELECT starts_at FROM appointments').starts_at,
    ).toBe(START_A);
    expect(
      db.rows("SELECT * FROM appointment_slots WHERE appointment_id = 'appt-1'"),
    ).toHaveLength(8);
    expect(
      db.one<{ status: string }>(
        "SELECT status FROM notification_jobs WHERE id = 'job-old'",
      ).status,
    ).toBe('pending');
  });

  it('mismo horario verificado es no-op; con snapshot viejo es conflicto', async () => {
    const db = fresh();
    const base = {
      db: db.asD1(),
      actor: { kind: 'messenger', patientId: 'patient-1' } as const,
      newStartsAt: START_A,
      newEndsAt: END_A,
      slotStartsMs: [],
      doctorId: 'doctor-1',
      clinicId: 'clinic-1',
      now: NOW,
      secondary: noticeJobs('rescheduled'),
    };
    expect(
      (await rescheduleAppointmentCas({ ...base, expected: snapshot() })).outcome,
    ).toBe('noop');
    expect(db.rows('SELECT * FROM notification_jobs')).toHaveLength(1);
    expect(
      (
        await rescheduleAppointmentCas({
          ...base,
          expected: snapshot({ updatedAt: '2027-01-04T09:00:00.000Z' }),
        })
      ).outcome,
    ).toBe('conflict');
  });

  it('A->B->A: snapshot viejo con el mismo starts_at no pasa (updated_at manda)', async () => {
    const db = fresh();
    const move = (expected: ExpectedAppointmentSnapshot, to: [string, string]) =>
      rescheduleAppointmentCas({
        db: db.asD1(),
        actor: { kind: 'admin', userId: 'user-1' },
        expected,
        newStartsAt: to[0],
        newEndsAt: to[1],
        slotStartsMs: Array.from({ length: 8 }, (_, i) =>
          Date.parse(to[0]) + i * 5 * 60_000,
        ),
        doctorId: 'doctor-1',
        clinicId: 'clinic-1',
        now: NOW,
      });
    const toB = await move(snapshot(), [START_B, END_B]);
    if (toB.outcome !== 'committed') throw new Error('debió reagendar a B');
    const backToA = await move(
      snapshot({ startsAt: START_B, endsAt: END_B, updatedAt: toB.current.updatedAt }),
      [START_A, END_A],
    );
    expect(backToA.outcome).toBe('committed');
    // La operación vieja, confirmada sobre el A original, ya no aplica.
    const stale = await cancelAppointmentCas({
      db: db.asD1(),
      actor: { kind: 'messenger', patientId: 'patient-1' },
      expected: snapshot(),
      now: NOW,
    });
    expect(stale).toMatchObject({ outcome: 'conflict', reason: 'appointment_changed' });
  });

  it('fallo de efectos (Google/dispatch) no revierte ni finge fallo de la cita', async () => {
    const db = fresh();
    const result = await cancelAppointmentCas({
      db: db.asD1(),
      actor: { kind: 'admin', userId: 'user-1' },
      expected: snapshot(),
      now: NOW,
      effects: {
        onCommitted: async () => {
          throw new Error('google caído (sintético)');
        },
      },
    });
    expect(result).toMatchObject({ outcome: 'committed', effects: 'failed' });
    expect(db.one<{ status: string }>('SELECT status FROM appointments').status).toBe(
      'cancelled',
    );
  });
});

describe('compuerta de confirmación/negación para Inés', () => {
  it('clasifica afirmación, negación (manda) y ambigüedad', () => {
    expect(classifyManageReply('sí, reagende')).toBe('affirm');
    expect(classifyManageReply('Claro, cancele')).toBe('affirm');
    expect(classifyManageReply('sí, pero no la reagende')).toBe('negate');
    expect(classifyManageReply('mejor no, déjala así')).toBe('negate');
    expect(classifyManageReply('no, no cancele')).toBe('negate');
    expect(classifyManageReply('sí, pero mejor el viernes')).toBe('ambiguous');
    expect(classifyManageReply('¿cuánto cuesta?')).toBe('other');
  });

  it('pendiente: solo confirma con vigencia, misma conversación y snapshot intacto', () => {
    const pending = buildPendingManageConfirmation({
      action: 'rescheduled',
      tenantId: 'tenant-1',
      conversationId: 'conv-1',
      expected: snapshot(),
      toStartsAt: START_B,
      toEndsAt: END_B,
      now: NOW,
    });
    const current = {
      status: 'confirmed',
      startsAt: START_A,
      endsAt: END_A,
      updatedAt: UPDATED,
    };
    const base = {
      pending: parsePendingManageConfirmation(JSON.stringify(pending)),
      tenantId: 'tenant-1',
      conversationId: 'conv-1',
      current,
      now: NOW,
    };
    expect(
      evaluatePendingManageConfirmation({ ...base, userText: 'sí, reagende' })
        .decision,
    ).toBe('confirmed');
    expect(
      evaluatePendingManageConfirmation({
        ...base,
        userText: 'sí, pero no la reagende',
      }).decision,
    ).toBe('negated');
    expect(
      evaluatePendingManageConfirmation({
        ...base,
        userText: 'sí, reagende',
        current: { ...current, startsAt: START_B, endsAt: END_B },
      }),
    ).toMatchObject({ decision: 'needs_confirmation', reason: 'mismatch' });
    expect(
      evaluatePendingManageConfirmation({
        ...base,
        userText: 'sí, reagende',
        now: new Date(NOW.getTime() + 31 * 60_000),
      }),
    ).toMatchObject({ decision: 'needs_confirmation', reason: 'expired' });
    expect(parsePendingManageConfirmation('{"v":2}')).toBeNull();
    expect(parsePendingManageConfirmation('no-json')).toBeNull();
  });

  it('prompt determinista nombra actual, nueva y folio', () => {
    const prompt = rescheduleConfirmationPrompt({
      code: 'PM-AAAAAA',
      fromLabel: 'martes 5, 10:00 a.m.',
      toLabel: 'miércoles 6, 10:00 a.m.',
    });
    expect(prompt).toContain('¿Reagendo su cita?');
    expect(prompt).toContain('PM-AAAAAA');
    expect(prompt).toContain('no, no la reagende');
  });
});
