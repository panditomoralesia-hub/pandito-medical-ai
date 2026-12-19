/**
 * Hold temporal del horario (caso Abril 2026-12-16): eligió hoy 6:40,
 * dio todos sus datos, preguntó por el aviso de privacidad y al
 * confirmar el horario ya estaba ocupado (sin folio, terminó otro día).
 *
 * Regresión: con horario elegido + datos completos el lugar se aparta
 * en servidor ANTES de pedir privacidad/confirmación (pending + slots,
 * sin folio, sin jobs, sin consents, sin Google). Preguntar no pierde
 * el horario; otra paciente no puede tomar el hold; al aceptar se
 * convierte atómicamente a reserved con folio/jobs una sola vez; si
 * no confirma, el hold vence y libera el lugar.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  bookingFlowState,
  dateLabelEs,
  ensureMessengerAppointmentHold,
  executeTool,
  runAssistant,
} from '../worker/integrations/deepseek';
import {
  createAppointment,
  releaseExpiredAppointmentHolds,
} from '../worker/booking/appointments';
import { syncAppointment } from '../worker/integrations/google-calendar';
import type { IntegrationEnv } from '../worker/integrations/types';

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
  execSync(): number {
    if (/^\s*(SELECT|PRAGMA|WITH)\b/i.test(this.sql)) {
      this.db.prepare(this.sql).all(...this.binds);
      return 0;
    }
    return Number(this.db.prepare(this.sql).run(...this.binds).changes);
  }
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
    return { success: true, meta: { changes: this.execSync(), last_row_id: 0 } };
  }
}

class RealD1 {
  readonly raw = new DatabaseSync(':memory:');
  constructor() {
    this.raw.exec('PRAGMA foreign_keys = ON;');
    for (const f of ['0001_init.sql', '0002_fixes.sql', 'seed-demo.sql']) {
      this.raw.exec(readFileSync(join(process.cwd(), 'migrations', f), 'utf8'));
    }
  }
  prepare(sql: string) { return new Stmt(this.raw, sql); }
  async batch(stmts: Stmt[]) {
    this.raw.exec('BEGIN');
    try {
      const out = stmts.map((s) => ({
        success: true, meta: { changes: s.execSync(), last_row_id: 0 },
      }));
      this.raw.exec('COMMIT');
      return out;
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    }
  }
  query(sql: string, ...binds: unknown[]): Row[] {
    return (this.raw.prepare(sql).all(...binds.map(norm)) as Row[]).map((r) => ({ ...r }));
  }
  one(sql: string, ...binds: unknown[]): Row | null { return this.query(sql, ...binds)[0] ?? null; }
}

const PSID = '1234567890123456';
const COLLECTED = {
  fullName: 'María Fernanda López García',
  phone: '4771234567',
  email: 'abril.sintetica@example.com',
  coverage: 'Particular',
  visitType: 'Primera vez',
};

function makeEnv(db: RealD1): IntegrationEnv {
  return {
    DB: db as unknown as D1Database,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://app.recepcionmedica.com',
    DEEPSEEK_API_KEY: 'test-key',
    RESEND_API_KEY: 're_test',
    RESEND_FROM_EMAIL: 'Ginecología Integral <avisos@citas.recepcionmedica.com>',
  } as IntegrationEnv;
}

function ctx() {
  return {
    tenantId: 'tenant-demo',
    tenantSlug: 'demo',
    conversationId: 'conv-1',
    psid: PSID,
    aiSettings: { enabled: true },
  };
}

/** Próximo día hábil 16:40 America/Mexico_City = 22:40 UTC. */
function futureSlot(): { date: string; startAt: string; label: string } {
  const d = new Date(Date.now() + 10 * 24 * 3600 * 1000);
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  d.setUTCHours(22, 40, 0, 0);
  const date = d.toISOString().slice(0, 10);
  return { date, startAt: d.toISOString(), label: `${dateLabelEs(date)} a las 4:40 p.m.` };
}

function setupConversation(db: RealD1) {
  db.raw.prepare(
    `INSERT INTO conversations (id, tenant_id, channel, external_id, status)
     VALUES ('conv-1', 'tenant-demo', 'messenger', ?, 'open')`,
  ).run(PSID);
  const inbound = [
    'Hola quiero agendar mi chequeo',
    'María Fernanda López García',
    'mi teléfono es 477 123 4567',
    'mi correo es abril.sintetica@example.com',
    'particular',
    'primera vez',
  ];
  inbound.forEach((body, i) => {
    db.raw.prepare(
      `INSERT INTO messages (id, tenant_id, conversation_id, channel, direction, sender_type, body, status, created_at)
       VALUES (?, 'tenant-demo', 'conv-1', 'messenger', 'inbound', 'patient', ?, 'received', ?)`,
    ).run(`msg-${i}`, body, new Date(Date.now() - (inbound.length - i) * 60000).toISOString());
  });
}

function historyFor(label: string) {
  return [
    { role: 'assistant' as const, content: `Perfecto 🙏 Seguimos con el ${label}. 🔁 ¿Es paciente recurrente o es su primera vez?` },
  ];
}

function serviceRow(db: RealD1) {
  return db.one(
    `SELECT id, clinic_id, doctor_id FROM services
      WHERE tenant_id='tenant-demo' AND is_active=1 ORDER BY sort_order LIMIT 1`,
  )!;
}

async function bookOtherPatient(db: RealD1, startAt: string) {
  const service = serviceRow(db);
  return createAppointment(db as unknown as D1Database, {
    tenantSlug: 'demo',
    serviceId: String(service.id),
    clinicId: String(service.clinic_id),
    doctorId: String(service.doctor_id),
    startAt,
    patient: {
      fullName: 'Otra Paciente Sintética',
      phone: '4779998877',
      email: 'otra.sintetica@example.com',
    },
    notifyChannel: 'both',
    consent: true,
    source: 'web',
  });
}

describe('hold temporal Inés (Abril 2026-12-16)', () => {
  it('aparta antes de privacidad, preguntar no pierde el lugar y confirmar genera folio/jobs una vez', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('api.deepseek.com')) {
        return new Response(
          JSON.stringify({
            choices: [{
              message: {
                role: 'assistant',
                content: 'Perfecto 🙏 Ya tengo sus datos. ¿Está de acuerdo con el aviso de privacidad para agendar su chequeo?',
              },
            }],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ id: 'ok' }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    setupConversation(db);
    const slot = futureSlot();
    const env = makeEnv(db);

    // Último dato («primera vez»): el hold nace ANTES de que Inés
    // pida el aviso de privacidad en esta misma respuesta.
    const first = await runAssistant(env, ctx(), 'Es primera vez', historyFor(slot.label));
      expect(first.reply).toContain('aviso de privacidad');
    const hold = db.one(
      `SELECT id, code, status, consent_given, starts_at, internal_notes
         FROM appointments WHERE tenant_id='tenant-demo' AND starts_at=?`,
      slot.startAt,
    );
    expect(hold?.status).toBe('pending');
    expect(String(hold?.code)).toMatch(/^HOLD-/);
    expect(hold?.consent_given).toBe(0);
    expect(String(hold?.internal_notes)).toContain('hold:messenger:v1 expires_at=');
    expect(db.one('SELECT COUNT(*) n FROM appointment_slots WHERE appointment_id=?', hold?.id)?.n)
      .toBeGreaterThan(0);
    // Sin confirmación antes del consentimiento: cero jobs/consents.
    expect(db.one('SELECT COUNT(*) n FROM notification_jobs WHERE appointment_id=?', hold?.id)?.n).toBe(0);
    expect(db.one('SELECT COUNT(*) n FROM consents WHERE appointment_id=?', hold?.id)?.n).toBe(0);

    // Pregunta por el aviso: explicación + horario sigue apartado.
    const expiryBefore = String(hold?.internal_notes);
    const privacy = await runAssistant(
      env, ctx(), 'Cuál es el aviso de privacidad?',
      [
        ...historyFor(slot.label),
        { role: 'user' as const, content: 'Es primera vez' },
        { role: 'assistant' as const, content: `¿Acepta el aviso de privacidad para agendar el ${slot.label}?` },
      ],
    );
    expect(privacy.reply).toContain('https://recepcionmedica.com/privacidad');
    expect(privacy.reply).toContain('sigue apartado');
    const holdAfter = db.one('SELECT status, internal_notes FROM appointments WHERE id=?', hold?.id);
    expect(holdAfter?.status).toBe('pending');
    expect(String(holdAfter?.internal_notes) >= expiryBefore).toBe(true);

    // Otra paciente no puede tomar el horario apartado.
    await expect(bookOtherPatient(db, slot.startAt)).rejects.toMatchObject({
      code: 'slot_taken',
    });

    // Sin consentimiento no se confirma ni nace folio/jobs.
    const service = serviceRow(db);
    const noConsent = (await executeTool(env, ctx(), 'request_appointment', {
      serviceId: service.id, clinicId: service.clinic_id,
      doctorId: service.doctor_id, startAt: slot.startAt,
      patientName: COLLECTED.fullName, consentConfirmed: false,
    })) as Record<string, unknown>;
    expect(noConsent.created).toBe(false);
    expect(db.one('SELECT status FROM appointments WHERE id=?', hold?.id)?.status).toBe('pending');
    expect(db.one('SELECT COUNT(*) n FROM notification_jobs WHERE appointment_id=?', hold?.id)?.n).toBe(0);

    // Acepta en chat: consentimiento durable atado a ese horario.
    db.raw.exec(`CREATE TABLE IF NOT EXISTS booking_intakes (
      tenant_id TEXT NOT NULL, conversation_id TEXT NOT NULL,
      state_json TEXT NOT NULL DEFAULT '{}', phase TEXT NOT NULL DEFAULT 'collecting',
      pending_question TEXT, slot_date TEXT, slot_time TEXT,
      created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (tenant_id, conversation_id))`);
    db.raw.prepare(
      `INSERT OR REPLACE INTO booking_intakes
         (tenant_id, conversation_id, state_json, phase, pending_question, slot_date, slot_time, updated_at)
       VALUES ('tenant-demo', 'conv-1', ?, 'awaiting_confirmation', NULL, ?, '16:40', ?)`,
    ).run(JSON.stringify({
      version: 1, slotDate: slot.date, slotTime: '16:40', slotLabel: slot.label,
      fullName: COLLECTED.fullName, phone: COLLECTED.phone, email: COLLECTED.email,
      coverage: COLLECTED.coverage, visitType: COLLECTED.visitType,
      privacyConfirmedAt: new Date().toISOString(), pendingQuestion: null,
      phase: 'awaiting_confirmation', sources: { privacy: 'test' },
      updatedAt: new Date().toISOString(),
    }), slot.date, new Date().toISOString());
    // Acepta y confirma: conversión atómica, folio PM- recién aquí.
    const confirmed = (await executeTool(env, ctx(), 'request_appointment', {
      serviceId: service.id, clinicId: service.clinic_id,
      doctorId: service.doctor_id, startAt: slot.startAt,
      patientName: COLLECTED.fullName, consentConfirmed: true,
    })) as Record<string, unknown>;
    expect(confirmed.created).toBe(true);
    expect(String(confirmed.code)).toMatch(/^PM-[A-Z0-9]{6}$/);
    const appt = db.one(
      'SELECT id, status, consent_given, internal_notes FROM appointments WHERE code=?',
      confirmed.code,
    );
    expect(appt?.id).toBe(hold?.id);
    expect(appt?.status).toBe('reserved');
    expect(appt?.consent_given).toBe(1);
    expect(appt?.internal_notes).toBeNull();
    expect(db.one('SELECT COUNT(*) n FROM consents WHERE appointment_id=?', hold?.id)?.n).toBe(2);
    const jobsAfterConfirm = Number(
      db.one('SELECT COUNT(*) n FROM notification_jobs WHERE appointment_id=?', hold?.id)?.n,
    );
    expect(jobsAfterConfirm).toBeGreaterThan(0);
    expect(db.one(
      "SELECT COUNT(*) n FROM appointments WHERE tenant_id='tenant-demo' AND starts_at=? AND status NOT IN ('cancelled','completed','no_show')",
      slot.startAt,
    )?.n).toBe(1);

    // Doble confirmación: mismo folio, sin duplicar jobs ni cita.
    const again = (await executeTool(env, ctx(), 'request_appointment', {
      serviceId: service.id, clinicId: service.clinic_id,
      doctorId: service.doctor_id, startAt: slot.startAt,
      patientName: COLLECTED.fullName, consentConfirmed: true,
    })) as Record<string, unknown>;
    expect(again.code).toBe(confirmed.code);
    expect(Number(
      db.one('SELECT COUNT(*) n FROM notification_jobs WHERE appointment_id=?', hold?.id)?.n,
    )).toBe(jobsAfterConfirm);

    // Tras confirmar, un «gracias» no debe decirle que su propio
    // horario «acaba de ocuparse» ni crear otro hold.
    const thanks = await runAssistant(
      env, ctx(), 'Gracias',
      [
        ...historyFor(slot.label),
        { role: 'user' as const, content: 'Es primera vez' },
        { role: 'assistant' as const, content: `¿Acepta el aviso de privacidad para agendar el ${slot.label}?` },
        { role: 'user' as const, content: 'Sí, acepto' },
        { role: 'assistant' as const, content: '✅ ¡Listo! Su cita quedó reservada 😊' },
      ],
    );
    expect(thanks.reply).not.toContain('acaba de ocuparse');
    expect(db.one(
      "SELECT COUNT(*) n FROM appointments WHERE internal_notes LIKE 'hold:messenger:v1%'",
    )?.n).toBe(0);
  });

  it('«Si» al visto bueno de privacidad reserva en servidor sin segunda confirmación ni modelo', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('api.deepseek.com')) {
        return new Response(JSON.stringify({
          choices: [{ message: { role: 'assistant', content: '¿Acepta el aviso de privacidad?' } }],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: 'ok' }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    setupConversation(db);
    const slot = futureSlot();
    const env = makeEnv(db);
    await runAssistant(env, ctx(), 'Es primera vez', historyFor(slot.label));
    const callsBeforeAccept = fetchMock.mock.calls.filter(
      ([url]) => String(url).includes('api.deepseek.com'),
    ).length;
    const history = [
      ...historyFor(slot.label),
      { role: 'user' as const, content: 'Es primera vez' },
      {
        role: 'assistant' as const,
        content: `Gracias 😊 Solo falta confirmar el aviso de privacidad: ¿me da su visto bueno para apartar su cita del ${slot.label}?`,
      },
    ];
    const accepted = await runAssistant(env, ctx(), 'Si', history);
    expect(accepted.toolsUsed).toContain('request_appointment');
    expect(accepted.reply).toContain('cita quedó reservada');
    expect(accepted.reply).toMatch(/Folio: PM-[A-Z0-9]{6}/);
    expect(accepted.reply).not.toContain('¿Me confirma que le agende');
    // La aceptación no depende de DeepSeek.
    expect(fetchMock.mock.calls.filter(
      ([url]) => String(url).includes('api.deepseek.com'),
    ).length).toBe(callsBeforeAccept);
    const appt = db.one(
      `SELECT id, code, status, consent_given FROM appointments
        WHERE tenant_id='tenant-demo' AND starts_at=?`,
      slot.startAt,
    );
    expect(appt?.status).toBe('reserved');
    expect(appt?.consent_given).toBe(1);
    const jobs = Number(db.one(
      'SELECT COUNT(*) n FROM notification_jobs WHERE appointment_id=?', appt?.id,
    )?.n);
    expect(jobs).toBeGreaterThan(0);

    // Repetir «Si» devuelve el mismo folio, sin duplicar cita/jobs.
    const again = await runAssistant(env, ctx(), 'Si', history);
    expect(again.reply).toContain(String(appt?.code));
    expect(db.one(
      `SELECT COUNT(*) n FROM appointments
        WHERE tenant_id='tenant-demo' AND starts_at=?
          AND status NOT IN ('cancelled','completed','no_show')`,
      slot.startAt,
    )?.n).toBe(1);
    expect(Number(db.one(
      'SELECT COUNT(*) n FROM notification_jobs WHERE appointment_id=?', appt?.id,
    )?.n)).toBe(jobs);
  });

  it('si el horario ya estaba ocupado al apartar, avisa alternativas sin pedir privacidad', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    const db = new RealD1();
    setupConversation(db);
    const slot = futureSlot();
    await bookOtherPatient(db, slot.startAt);
    const env = makeEnv(db);
    const flow = bookingFlowState(historyFor(slot.label), 'Es primera vez', COLLECTED, slot.date);
    const outcome = await ensureMessengerAppointmentHold(env, ctx(), flow, COLLECTED);
    expect(outcome.status).toBe('taken');
    if (outcome.status === 'taken') {
      expect(outcome.reply).toContain('acaba de ocuparse');
      expect(outcome.reply).toContain('no necesita repetirlos');
      expect(outcome.reply).toMatch(/• \d/);
      expect(outcome.reply).not.toContain('¿Acepta el aviso de privacidad');
    }
    // No nació hold para Abril sobre el horario ajeno.
    expect(db.one(
      "SELECT COUNT(*) n FROM appointments WHERE internal_notes LIKE 'hold:messenger:v1%'",
    )?.n).toBe(0);
  });

  it('el hold vence, libera slots y otra paciente sí puede reservar', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    const db = new RealD1();
    setupConversation(db);
    const slot = futureSlot();
    const env = makeEnv(db);
    const flow = bookingFlowState(historyFor(slot.label), 'Es primera vez', COLLECTED, slot.date);
    const outcome = await ensureMessengerAppointmentHold(env, ctx(), flow, COLLECTED);
    expect(outcome.status).toBe('held');
    const hold = db.one(
      "SELECT id FROM appointments WHERE internal_notes LIKE 'hold:messenger:v1%'",
    );
    expect(hold?.id).toBeTruthy();

    // Vence el TTL sin confirmación.
    db.raw.prepare(
      "UPDATE appointments SET internal_notes = 'hold:messenger:v1 expires_at=2000-01-01T00:00:00.000Z' WHERE id = ?",
    ).run(String(hold?.id));
    const released = await releaseExpiredAppointmentHolds(
      db as unknown as D1Database, { tenantId: 'tenant-demo' },
    );
    expect(released).toBe(1);
    expect(db.one('SELECT status, cancellation_reason FROM appointments WHERE id=?', hold?.id))
      .toMatchObject({ status: 'cancelled', cancellation_reason: 'hold_expired' });
    expect(db.one('SELECT COUNT(*) n FROM appointment_slots WHERE appointment_id=?', hold?.id)?.n).toBe(0);

    const booked = await bookOtherPatient(db, slot.startAt);
    expect(booked.appointment.status).toBe('reserved');
    expect(booked.appointment.code).toMatch(/^PM-/);
  });

  it('el hold no se espeja a Google antes de confirmar', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    setupConversation(db);
    const slot = futureSlot();
    const env = {
      ...makeEnv(db),
      GOOGLE_CLIENT_ID: 'client-id-test',
      GOOGLE_CLIENT_SECRET: 'client-secret-test',
      GOOGLE_REDIRECT_URI: 'https://app.recepcionmedica.com/google/callback',
      TOKEN_ENCRYPTION_KEY: 'x'.repeat(48),
    } as IntegrationEnv;
    const flow = bookingFlowState(historyFor(slot.label), 'Es primera vez', COLLECTED, slot.date);
    const outcome = await ensureMessengerAppointmentHold(env, ctx(), flow, COLLECTED);
    expect(outcome.status).toBe('held');
    const hold = db.one(
      "SELECT id, google_event_id FROM appointments WHERE internal_notes LIKE 'hold:messenger:v1%'",
    );
    const result = await syncAppointment(env, String(hold?.id), 'create');
    expect(result.status).toBe('failed');
    expect(result.detail).toContain('sin confirmar');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.one('SELECT google_event_id FROM appointments WHERE id=?', hold?.id)?.google_event_id)
      .toBeNull();
  });
});

describe('Un aviso de una cita existente no es una selección nueva', () => {
  it.each(['Le recordamos su cita del', 'Buenas tardes 😊 ¿Todo correcto con su cita del',
    'Su cita quedó reservada para el'])('no aparta al preguntar cómo agendar tras «%s»', async prefix => {
    const db = new RealD1();
    setupConversation(db);
    const slot = futureSlot();
    const history = [
      { role: 'assistant' as const, content: 'Cuando tenga su correo me escribe.' },
      { role: 'assistant' as const, content: prefix + ' ' + slot.label + ' ¿Necesita algún cambio?' },
    ];
    const env = { ...makeEnv(db), DEEPSEEK_API_KEY: undefined };
    const network = vi.fn(async () => { throw new Error('sin red'); });
    vi.stubGlobal('fetch', network);
    const result = await runAssistant(env, ctx(), '¿Cómo puedo agendar una cita?', history);
    expect(db.one("SELECT count(*) n FROM appointments WHERE status='pending' AND internal_notes LIKE 'hold:messenger:%'")?.n).toBe(0);
    expect(result.reply).not.toMatch(/confirmo su cita|aviso de privacidad|4:40/i);
    expect(network).not.toHaveBeenCalled();
    const stale = { slotDate: slot.date, slotTime: '16:40', slotLabel: slot.label, privacyConfirmed: true };
    const flow = bookingFlowState(history, 'Gracias', stale);
    expect(flow.slotDate).toBeNull();
    expect(flow.privacyConfirmed).toBe(false);
    const next = bookingFlowState(history, 'Elijo el 12 de enero a las 5:20 pm', stale, '2026-12-19');
    expect(next.slotTime).toBe('17:20');
    expect(next.privacyConfirmed).toBe(false);
  });
});
