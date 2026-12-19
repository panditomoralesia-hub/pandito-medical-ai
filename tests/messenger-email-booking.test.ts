/**
 * Correo dejado por Messenger -> cita (esquema real + seed):
 * la secretaria pide correo siempre; el modelo nunca lo ve, el
 * backend lo extrae del mensaje entrante, lo guarda en la ficha,
 * la cita nace 'both' y nacen jobs email+messenger de
 * confirmación/recordatorios. Correo OBLIGATORIO a fuerzas: sin
 * correo válido NO agenda, aunque diga que no tiene. RED MEDICA/particular y recurrente/
 * primera vez obligatorios, guardados en la nota de la cita.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  executeTool,
  runAssistant,
  extractCoverageFromText,
  extractEmailDeclinedFromText,
  extractEmailFromText,
  extractFullNameFromText,
  extractPhoneFromText,
  extractVisitTypeFromText,
  validateAssistantReply,
  bookingFlowState,
  bookingContinuationFallback,
} from '../worker/integrations/deepseek';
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
    // Automations como quedan en vivo tras activar correo.
    const row = this.one(
      `SELECT value FROM settings WHERE tenant_id='tenant-demo' AND key='automations'`,
    );
    const automations = JSON.parse(String(row?.value));
    automations.email = {
      enabled: true, provider: 'resend', status: 'configured',
      apiKeyConfigured: true, domainVerified: true,
      domain: 'citas.recepcionmedica.com',
    };
    for (const k of ['confirmation', 'reminder24h', 'reminder2h']) {
      automations[k] = { enabled: true, channels: ['email', 'messenger'] };
    }
    this.raw.prepare(
      `UPDATE settings SET value=? WHERE tenant_id='tenant-demo' AND key='automations'`,
    ).run(JSON.stringify(automations));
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

function makeEnv(db: RealD1): IntegrationEnv {
  return {
    DB: db as unknown as D1Database,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://app.recepcionmedica.com',
    META_PAGE_ID: '1121622451045438',
    MESSENGER_TEST_PSID: PSID,
    ZAPIER_BRIDGE_SECRET: 'secreto-puente-zapier-de-prueba-123456',
    ZAPIER_OUTBOUND_WEBHOOK_URL: 'https://hooks.zapier.com/hooks/catch/123456/abcdef/',
    RESEND_API_KEY: 're_clave_de_prueba_no_real',
    RESEND_FROM_EMAIL: 'Ginecología Integral <avisos@citas.recepcionmedica.com>',
  } as IntegrationEnv;
}

function futureSlotIso(): string {
  const d = new Date(Date.now() + 10 * 24 * 3600 * 1000);
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  // 16:40 America/Mexico_City = 22:40 UTC (sin horario de verano).
  d.setUTCHours(22, 40, 0, 0);
  return d.toISOString();
}

function setupConversation(db: RealD1, inbound: string[], intake = true) {
  // Datos de agendar que Inés pide uno por uno; por defecto la
  // paciente ya contestó RED MEDICA/particular (la visita ya no se
  // pide desde 2026-12-19; 'primera vez' aquí es dato voluntario).
  if (intake) inbound = [...inbound, 'particular', 'primera vez'];
  db.raw.prepare(
    `INSERT INTO conversations (id, tenant_id, channel, external_id, status)
     VALUES ('conv-1', 'tenant-demo', 'messenger', ?, 'open')`,
  ).run(PSID);
  inbound.forEach((body, i) => {
    db.raw.prepare(
      `INSERT INTO messages (id, tenant_id, conversation_id, channel, direction, sender_type, body, status, created_at)
       VALUES (?, 'tenant-demo', 'conv-1', 'messenger', 'inbound', 'patient', ?, 'received', ?)`,
    ).run(`msg-${i}`, body, new Date(Date.now() - (inbound.length - i) * 60000).toISOString());
  });
  // Consentimiento servidor-verificado para el horario de book():
  // el modelo ya no puede inventarlo con consentConfirmed:true.
  db.raw.exec(`CREATE TABLE IF NOT EXISTS booking_intakes (
    tenant_id TEXT NOT NULL, conversation_id TEXT NOT NULL,
    state_json TEXT NOT NULL DEFAULT '{}', phase TEXT NOT NULL DEFAULT 'collecting',
    pending_question TEXT, slot_date TEXT, slot_time TEXT,
    created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (tenant_id, conversation_id))`);
  const slotDate = futureSlotIso().slice(0, 10);
  const state = {
    version: 1, slotDate, slotTime: '16:40', slotLabel: slotDate,
    fullName: null, phone: null, email: null, coverage: null, visitType: null,
    privacyConfirmedAt: new Date().toISOString(), pendingQuestion: null,
    phase: 'awaiting_confirmation', sources: { privacy: 'test' },
    updatedAt: new Date().toISOString(),
  };
  db.raw.prepare(
    `INSERT OR REPLACE INTO booking_intakes
       (tenant_id, conversation_id, state_json, phase, pending_question, slot_date, slot_time, updated_at)
     VALUES ('tenant-demo', 'conv-1', ?, 'awaiting_confirmation', NULL, ?, '16:40', ?)`,
  ).run(JSON.stringify(state), slotDate, new Date().toISOString());
}

async function book(db: RealD1) {
  const service = db.one(
    `SELECT id, clinic_id, doctor_id FROM services
      WHERE tenant_id='tenant-demo' AND is_active=1 ORDER BY sort_order LIMIT 1`,
  );
  return executeTool(
    makeEnv(db),
    {
      tenantId: 'tenant-demo', tenantSlug: 'demo',
      conversationId: 'conv-1', psid: PSID,
      aiSettings: { enabled: true },
    },
    'request_appointment',
    {
      serviceId: service?.id, clinicId: service?.clinic_id,
      doctorId: service?.doctor_id, startAt: futureSlotIso(),
      patientName: 'Oscar Morales Carranza', consentConfirmed: true,
    },
  ) as Promise<Record<string, unknown>>;
}

describe('correo de Messenger guardado en la cita', () => {
  it('extractEmailFromText: último válido, excluye consultorio/remitente', () => {
    expect(extractEmailFromText('mi correo es Ana.Perez@Gmail.com gracias'))
      .toBe('ana.perez@gmail.com');
    expect(extractEmailFromText('escríbanme a ginecologiaintegralgto@gmail.com'))
      .toBeNull();
    expect(extractEmailFromText('no quiero dar correo')).toBeNull();
    expect(extractEmailFromText('viejo@x.com, mejor nuevo@y.mx'))
      .toBe('nuevo@y.mx');
  });

  it('con correo en el chat: ficha + cita both + jobs email/messenger + Resend', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
      String(url).includes('api.resend.com')
        ? new Response(JSON.stringify({ id: 'email-test-1' }), { status: 200 })
        : new Response('{}', { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    setupConversation(db, [
      'Hola quiero agendar mi chequeo',
      'Oscar Javier Morales Carranza',
      'mi teléfono es 477 123 4567',
      'mi correo es paciente.prueba@example.com',
    ]);
    const result = await book(db);
    expect(result.created).toBe(true);
    expect(result.emailSaved).toBe(true);
    expect(result.fullNameSaved).toBe(true);
    expect(result.phoneSaved).toBe(true);
    expect(JSON.stringify(result)).not.toContain('paciente.prueba@example.com');

    const patient = db.one(
      `SELECT p.full_name, p.phone, p.email, p.preferred_channel, p.messenger_psid, a.notify_channel, a.source
         FROM appointments a JOIN patients p ON p.id = a.patient_id
        WHERE a.code = ?`,
      result.code,
    );
    expect(patient?.full_name).toBe('Oscar Javier Morales Carranza');
    expect(patient?.phone).toBe('4771234567');
    expect(patient?.email).toBe('paciente.prueba@example.com');
    expect(patient?.source).toBe('messenger');
    expect(patient?.preferred_channel).toBe('both');
    expect(patient?.messenger_psid).toBe(PSID);
    expect(patient?.notify_channel).toBe('both');

    const jobs = db.query(
      `SELECT channel, recipient, status, payload_json FROM notification_jobs
        WHERE appointment_id = (SELECT id FROM appointments WHERE code = ?)
        ORDER BY channel, scheduled_at`,
      result.code,
    );
    const emailJobs = jobs.filter((j) => j.channel === 'email');
    const messengerJobs = jobs.filter((j) => j.channel === 'messenger');
    expect(emailJobs.length).toBeGreaterThanOrEqual(3);
    expect(messengerJobs.length).toBeGreaterThanOrEqual(3);
    expect(emailJobs.every((j) => j.recipient === 'paciente.prueba@example.com')).toBe(true);
    expect(messengerJobs.every((j) => j.recipient === PSID)).toBe(true);
    // Confirmación por correo despachada de inmediato vía Resend.
    const resendCalls = fetchMock.mock.calls.filter(([u]) =>
      String(u).includes('api.resend.com'),
    );
    expect(resendCalls.length).toBe(1);
    const sent = JSON.parse(String((resendCalls[0] as unknown as [string, RequestInit])[1].body));
    expect(JSON.stringify(sent.to)).toContain('paciente.prueba@example.com');
    expect(emailJobs.some((j) => j.status === 'sent')).toBe(true);
  });

  it('confirmación determinista en usted con requisitos, sin segunda vuelta del modelo', async () => {
    const db = new RealD1();
    setupConversation(db, [
      'Hola quiero agendar mi chequeo',
      'María Fernanda Sintética López',
      'mi teléfono es 477 123 4567',
      'mi correo es paciente.sintetica@example.com',
    ]);
    const service = db.one(
      `SELECT id, clinic_id, doctor_id FROM services
        WHERE tenant_id='tenant-demo' AND is_active=1 ORDER BY sort_order LIMIT 1`,
    );
    let deepseekCalls = 0;
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (String(url).includes('api.deepseek.com')) {
        deepseekCalls++;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: 'call-sint',
                      type: 'function',
                      function: {
                        name: 'request_appointment',
                        arguments: JSON.stringify({
                          serviceId: service?.id,
                          clinicId: service?.clinic_id,
                          doctorId: service?.doctor_id,
                          startAt: futureSlotIso(),
                          patientName: 'María Fernanda Sintética López',
                          consentConfirmed: true,
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ id: 'sint' }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const result = await runAssistant(
      { ...makeEnv(db), DEEPSEEK_API_KEY: 'clave-prueba-local' },
      {
        tenantId: 'tenant-demo',
        tenantSlug: 'demo',
        conversationId: 'conv-1',
        psid: PSID,
        aiSettings: { enabled: true },
      },
      'Sí, agéndeme por favor, acepto el aviso de privacidad',
      [
        { role: 'assistant', content: 'Para agendar el miércoles 6 de enero a las 4:40 p. m. 📧 ¿Me deja su correo electrónico? Es obligatorio para enviarle su confirmación y recordatorios.' },
        { role: 'user', content: 'mi correo es paciente.sintetica@example.com' },
        { role: 'assistant', content: '¿Está de acuerdo con el aviso de privacidad para agendar el miércoles 6 de enero a las 4:40 p. m.?' },
      ],
    );
    expect(result.status, result.reply + ' | ' + (result.detail ?? '') + ' | ' + result.toolsUsed.join(',')).toBe('ok');
    expect(deepseekCalls).toBe(0);
    expect(result.reply).toContain('✅ ¡Listo! Su cita quedó reservada 😊');
    expect(result.reply).toContain('👩 Paciente: María Fernanda Sintética López');
    expect(result.reply).toContain('🩺 Servicio:');
    expect(result.reply).toContain('👩‍⚕️ Doctora:');
    expect(result.reply).toContain('📅 Fecha:');
    expect(result.reply).toContain('🕐 Hora: 4:40 p.m.');
    expect(result.reply).toContain('📍 Dirección:');
    expect(result.reply).toContain('🎟️ Folio: PM-');
    expect(result.reply).toContain('📧 Correo: p***@example.com');
    expect(result.reply).not.toContain('paciente.sintetica@example.com');
    expect(result.reply).toContain('🚫🩸 No venir menstruando');
    expect(result.reply).toContain('🚫🧴 No lavado vaginal');
    expect(result.reply).toContain('🚫💑 No relaciones sexuales 48 horas antes');
    expect(result.reply).toContain('🚫💊 No crema ni óvulos vaginales');
    expect(result.reply).not.toMatch(/\b(tu|te|puedes|quieres)\b/i);
  });

  it('sin correo («no tengo»): NO agenda, correo obligatorio a fuerzas', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    setupConversation(db, [
      'Hola quiero agendar',
      'Oscar Javier Morales Carranza',
      '477 123 4567',
      'no tengo correo, gracias',
    ]);
    const before = db.one(`SELECT COUNT(*) AS n FROM appointments`);
    const result = await book(db);
    expect(result.created).toBe(false);
    expect(result.emailRequired).toBe(true);
    expect(String(result.error)).toMatch(/OBLIGATORIO a fuerzas/);
    expect(String(result.error)).toMatch(/no se agenda/);
    expect(db.one(`SELECT COUNT(*) AS n FROM appointments`)?.n).toBe(before?.n);
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('api.resend.com')))
      .toBe(false);
  });

  it('sin preguntar correo ni cobertura: pide uno por uno; la visita ya no se pide ni se exige (2026-12-19)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    const base = [
      'Hola quiero agendar',
      'Oscar Javier Morales Carranza',
      '477 123 4567',
    ];
    const db1 = new RealD1();
    setupConversation(db1, base, false);
    const askEmail = await book(db1);
    expect(askEmail.created).toBe(false);
    expect(askEmail.emailRequired).toBe(true);
    expect(String(askEmail.error)).toMatch(/OBLIGATORIO a fuerzas/);

    const db2 = new RealD1();
    setupConversation(db2, [...base, 'mi correo es paciente.prueba@example.com'], false);
    const askCoverage = await book(db2);
    expect(askCoverage.created).toBe(false);
    expect(askCoverage.coverageRequired).toBe(true);
    expect(String(askCoverage.error)).toMatch(/RED MEDICA o particular/);

    // Con nombre, teléfono, correo y cobertura la cita se crea SIN
    // preguntar recurrente/primera vez: ese dato ya no forma parte
    // del intake (decisión de Pandito 2026-12-19).
    const db3 = new RealD1();
    setupConversation(db3, [...base, 'mi correo es paciente.prueba@example.com', 'soy de RED MEDICA'], false);
    const booked = await book(db3);
    expect(booked.created).toBe(true);
    expect(booked.visitTypeRequired).toBeUndefined();
  });

  it('extractores RED MEDICA/particular, recurrente/primera y sin correo', () => {
    expect(extractCoverageFromText('soy de red médica')).toBe('RED MEDICA');
    expect(extractCoverageFromText('particular')).toBe('Particular');
    expect(extractCoverageFromText('en particular quiero el chequeo')).toBeNull();
    expect(extractVisitTypeFromText('es mi primera vez')).toBe('Primera vez');
    expect(extractVisitTypeFromText('Primera ves')).toBe('Primera vez');
    expect(extractVisitTypeFromText('ya soy paciente, recurrente')).toBe('Recurrente');
    expect(extractVisitTypeFromText('no es mi primera vez')).toBe('Recurrente');
    expect(extractEmailDeclinedFromText('no tengo correo')).toBe(true);
    expect(extractEmailDeclinedFromText('mi correo es a@b.com')).toBe(false);
    // El aviso de requisitos pasa el validador de salida.
    const aviso =
      '✅ ¡Listo! Su cita quedó reservada 😊\n📌 Requisitos para su estudio, por favor:\n🚫🩸 No venir menstruando\n🚫🧴 No lavado vaginal\n🚫💑 No relaciones sexuales 48 horas antes\n🚫💊 No crema ni óvulos vaginales';
    expect(validateAssistantReply(aviso, null, { appointmentActionConfirmed: true, requireUsted: true })).toEqual([]);
  });

  it('correo inválido en el chat: tampoco agenda', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    const db = new RealD1();
    setupConversation(db, [
      'Hola quiero agendar',
      'Oscar Javier Morales Carranza',
      '477 123 4567',
      'mi correo es ana@correo',
    ]);
    const result = await book(db);
    expect(result.created).toBe(false);
    expect(result.emailRequired).toBe(true);
  });
  it('extractores: nombre completo y teléfono en servidor', () => {
    expect(extractFullNameFromText('Oscar Javier Morales Carranza'))
      .toBe('Oscar Javier Morales Carranza');
    expect(extractFullNameFromText('me llamo ana maría lópez garcía'))
      .toBe('Ana María López García');
    expect(extractFullNameFromText('quiero agendar una cita')).toBeNull();
    expect(extractPhoneFromText('mi teléfono es 477 123 4567')).toBe('4771234567');
    expect(extractPhoneFromText('+52 477 123 4567')).toBe('4771234567');
    expect(extractPhoneFromText('llamen al 956 509 1964')).toBeNull();
  });

  it('regresión 2026-12-15: nombre+teléfono juntos y correo después no re-pregunta nombre', () => {
    // Datos sintéticos, mismo patrón del screenshot: nombre completo
    // y teléfono en un solo mensaje (sin coma), correo en el siguiente.
    expect(extractFullNameFromText('Ana María López García\n4771234567'))
      .toBe('Ana María López García');
    expect(extractFullNameFromText('Ana María López García 477 123 4567'))
      .toBe('Ana María López García');
    expect(extractPhoneFromText('Ana María López García\n4771234567'))
      .toBe('4771234567');
    const history = [
      { role: 'assistant' as const, content: 'Sí, tengo disponible el jueves a las 7:20 p.m. ¿Me deja su nombre completo, por favor?' },
      { role: 'user' as const, content: 'Ana María López García\n4771234567' },
      { role: 'assistant' as const, content: 'Gracias 😊 ¿Me deja su correo electrónico? Es obligatorio para enviarle su confirmación y recordatorios.' },
    ];
    const state = bookingFlowState(history, 'ana.prueba@example.com');
    expect(state.has).toEqual({
      nombre: true, telefono: true, correo: true,
      cobertura: false, visita: false,
    });
    const next = bookingContinuationFallback(history, 'ana.prueba@example.com');
    expect(next).toContain('RED MEDICA o particular');
    expect(next).not.toMatch(/nombre completo|teléfono|correo electrónico\?/);
    // Y si el modelo intenta re-pedir el nombre, el validador lo bloquea.
    expect(validateAssistantReply(
      'Gracias 😊 Solo para su registro, ¿me confirma su nombre completo, por favor?',
      null,
      { requireUsted: true, activeBookingFlow: true, collectedHas: state.has },
    )).toContain('repite_dato_recolectado');
    // Tras RED MEDICA el flujo sigue con lo que falte (aquí el
    // horario), uno por uno: la visita (recurrente/primera vez) ya
    // no se pregunta (2026-12-19).
    const afterCoverage = bookingContinuationFallback(
      [...history,
        { role: 'user' as const, content: 'ana.prueba@example.com' },
        { role: 'assistant' as const, content: '🏥 ¿Es paciente de RED MEDICA o particular?' }],
      'Particular',
    );
    // Sin horario elegido todavía, sigue con el horario (no con la
    // visita, que ya no existe en el flujo).
    expect(afterCoverage).toContain('¿Qué día y horario le acomoda');
    expect(afterCoverage).not.toMatch(/recurrente|primera vez/);
    // Respuesta indirecta: otra doctora no es nombre de la paciente
    // ni cobertura; aclara breve y sigue con el dato faltante.
    expect(extractFullNameFromText('me atendía con la Dra. Ejemplo Sintética')).toBeNull();
    const indirect = bookingContinuationFallback(
      [...history,
        { role: 'user' as const, content: 'ana.prueba@example.com' },
        { role: 'assistant' as const, content: '🏥 ¿Es paciente de RED MEDICA o particular?' }],
      'me atendía con otra doctora',
    );
    expect(indirect).toContain('RED MEDICA o particular');
    expect(indirect).not.toMatch(/nombre completo/);
  });

  it('sin nombre completo o sin teléfono: NO agenda', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    const db1 = new RealD1();
    setupConversation(db1, [
      'Hola quiero agendar',
      '477 123 4567',
      'mi correo es paciente.prueba@example.com',
    ]);
    const noName = await executeTool(
      makeEnv(db1),
      {
        tenantId: 'tenant-demo', tenantSlug: 'demo',
        conversationId: 'conv-1', psid: PSID,
        aiSettings: { enabled: true },
      },
      'request_appointment',
      {
        serviceId: db1.one(`SELECT id FROM services WHERE tenant_id='tenant-demo' AND is_active=1 ORDER BY sort_order LIMIT 1`)?.id,
        clinicId: db1.one(`SELECT clinic_id FROM services WHERE tenant_id='tenant-demo' AND is_active=1 ORDER BY sort_order LIMIT 1`)?.clinic_id,
        doctorId: db1.one(`SELECT doctor_id FROM services WHERE tenant_id='tenant-demo' AND is_active=1 ORDER BY sort_order LIMIT 1`)?.doctor_id,
        startAt: futureSlotIso(), patientName: 'Oscar', consentConfirmed: true,
      },
    ) as Record<string, unknown>;
    expect(noName.created).toBe(false);
    expect(noName.fullNameRequired).toBe(true);

    const db2 = new RealD1();
    setupConversation(db2, [
      'Hola quiero agendar',
      'Oscar Javier Morales Carranza',
      'mi correo es paciente.prueba@example.com',
    ]);
    const noPhone = await book(db2);
    expect(noPhone.created).toBe(false);
    expect(noPhone.phoneRequired).toBe(true);
  });

});

describe('Frente B: identidad de contacto e idempotencia Messenger', () => {
  const fetchOk = () =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        String(url).includes('api.resend.com')
          ? new Response(JSON.stringify({ id: 'email-test' }), { status: 200 })
          : new Response('{}', { status: 200 }),
      ),
    );

  it('extractores: terceros/viejos fuera, ofuscados propios dentro', () => {
    expect(extractEmailFromText('el correo de mi hermana es hermana@example.com'))
      .toBeNull();
    expect(extractEmailFromText('mi correo viejo es viejo@example.com')).toBeNull();
    expect(extractEmailFromText('me equivoqué, mi correo nuevo es nuevo@example.com'))
      .toBe('nuevo@example.com');
    expect(extractEmailFromText('mi correo es ana arroba gmail punto com'))
      .toBe('ana@gmail.com');
    expect(extractPhoneFromText('el teléfono de mi hermana es 477 123 4567'))
      .toBeNull();
    expect(extractPhoneFromText('mi número viejo es 477 123 4567')).toBeNull();
    expect(extractPhoneFromText('mi teléfono es 477.123.45.67')).toBe('4771234567');
    expect(
      extractPhoneFromText(
        'mi teléfono es cuatro siete siete uno dos tres cuatro cinco seis siete',
      ),
    ).toBe('4771234567');
    expect(extractFullNameFromText('mi hija se llama Ana María López García'))
      .toBeNull();
    expect(extractFullNameFromText('Inés Carranza')).toBeNull();
    expect(extractFullNameFromText('Ana María López García, 477 123 4567'))
      .toBe('Ana María López García');
  });

  it('reserva idempotente: doble intento, una cita, un correo', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      String(url).includes('api.resend.com')
        ? new Response(JSON.stringify({ id: 'email-test-1' }), { status: 200 })
        : new Response('{}', { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const db = new RealD1();
    setupConversation(db, [
      'Hola quiero agendar mi chequeo',
      'Oscar Javier Morales Carranza',
      'mi teléfono es 477 123 4567',
      'mi correo es paciente.prueba@example.com',
    ]);
    const first = await book(db);
    const jobsAfterFirst = db.one(
      `SELECT COUNT(*) AS n FROM notification_jobs
        WHERE appointment_id = (SELECT id FROM appointments WHERE code = ?)`,
      first.code,
    );
    const second = await book(db);
    expect(first.created).toBe(true);
    expect(second.created).toBe(true);
    expect(second.alreadyBooked).toBe(true);
    expect(second.code).toBe(first.code);
    expect(
      db.one(`SELECT COUNT(*) AS n FROM appointments WHERE code = ?`, first.code)?.n,
    ).toBe(1);
    expect(
      db.one(
        `SELECT COUNT(*) AS n FROM notification_jobs
          WHERE appointment_id = (SELECT id FROM appointments WHERE code = ?)`,
        first.code,
      )?.n,
    ).toBe(jobsAfterFirst?.n);
    expect(
      fetchMock.mock.calls.filter(([u]) => String(u).includes('api.resend.com')),
    ).toHaveLength(1);
  });

  it('tras cancelar sí puede volver a reservar el mismo horario', async () => {
    fetchOk();
    const db = new RealD1();
    setupConversation(db, [
      'Hola quiero agendar mi chequeo',
      'Oscar Javier Morales Carranza',
      'mi teléfono es 477 123 4567',
      'mi correo es paciente.prueba@example.com',
    ]);
    const first = await book(db);
    expect(first.created).toBe(true);
    const cancelled = (await executeTool(
      makeEnv(db),
      {
        tenantId: 'tenant-demo', tenantSlug: 'demo',
        conversationId: 'conv-1', psid: PSID,
        aiSettings: { enabled: true },
      },
      'cancel_appointment',
      { appointmentCode: first.code },
    )) as Record<string, unknown>;
    expect(cancelled.cancelled).toBe(true);
    const again = await book(db);
    expect(again.created).toBe(true);
    expect(again.code).not.toBe(first.code);
    expect(
      db.one(
        `SELECT COUNT(*) AS n FROM appointments
          WHERE tenant_id='tenant-demo' AND starts_at = ?
            AND status NOT IN ('cancelled','completed','no_show')`,
        futureSlotIso(),
      )?.n,
    ).toBe(1);
  });

  it('contacto de otra paciente: no agenda ni sobrescribe su ficha', async () => {
    fetchOk();
    const db = new RealD1();
    db.raw.prepare(
      `INSERT INTO patients (id, tenant_id, full_name, phone, email, preferred_channel, messenger_psid)
       VALUES ('patient-other', 'tenant-demo', 'Otra Persona Distinta', '4771234567',
               'paciente.prueba@example.com', 'both', '9999999999999999')`,
    ).run();
    setupConversation(db, [
      'Hola quiero agendar',
      'Oscar Javier Morales Carranza',
      'mi teléfono es 477 123 4567',
      'mi correo es paciente.prueba@example.com',
    ]);
    const before = db.one(
      `SELECT COUNT(*) AS n FROM appointments WHERE tenant_id='tenant-demo'`,
    );
    const result = await book(db);
    expect(result.created).toBe(false);
    expect(result.identityConfirmationRequired).toBe(true);
    const other = db.one(
      `SELECT full_name, phone, email, messenger_psid FROM patients WHERE id='patient-other'`,
    );
    expect(other?.full_name).toBe('Otra Persona Distinta');
    expect(other?.messenger_psid).toBe('9999999999999999');
    expect(
      db.one(`SELECT COUNT(*) AS n FROM appointments WHERE tenant_id='tenant-demo'`)?.n,
    ).toBe(before?.n);
  });

  it('datos de terceros en el chat no cuentan como propios', async () => {
    fetchOk();
    const db = new RealD1();
    setupConversation(db, [
      'Hola quiero agendar',
      'Oscar Javier Morales Carranza',
      'el teléfono de mi hermana es 477 123 4567',
      'el correo de mi hermana es paciente.prueba@example.com',
    ]);
    const result = await book(db);
    expect(result.created).toBe(false);
    expect(result.phoneRequired).toBe(true);
  });

  it('datos viejos de la conversación no se reutilizan en silencio', async () => {
    fetchOk();
    const db = new RealD1();
    setupConversation(db, [
      'Hola quiero agendar',
      'Oscar Javier Morales Carranza',
      'mi teléfono es 477 123 4567',
      'mi correo es paciente.prueba@example.com',
    ]);
    db.raw.prepare(
      `UPDATE messages SET created_at = ? WHERE conversation_id='conv-1'`,
    ).run(new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString());
    const result = await book(db);
    expect(result.created).toBe(false);
    expect(result.fullNameRequired).toBe(true);
  });

  it('nombre distinto al de su ficha por PSID: no sobrescribe', async () => {
    fetchOk();
    const db = new RealD1();
    db.raw.prepare(
      `INSERT INTO patients (id, tenant_id, full_name, phone, email, preferred_channel, messenger_psid)
       VALUES ('patient-known', 'tenant-demo', 'Madre Ejemplo Uno', '4771234567',
               'paciente.prueba@example.com', 'both', ?)`,
    ).run(PSID);
    setupConversation(db, [
      'Hola quiero agendar',
      'Hija Ejemplo Dos',
      'mi teléfono es 477 123 4567',
      'mi correo es paciente.prueba@example.com',
    ]);
    const result = await book(db);
    expect(result.created).toBe(false);
    expect(result.identityConfirmationRequired).toBe(true);
    expect(
      db.one(`SELECT full_name FROM patients WHERE id='patient-known'`)?.full_name,
    ).toBe('Madre Ejemplo Uno');
  });

  it('corrección explícita de correo sí actualiza su propia ficha', async () => {
    fetchOk();
    const db = new RealD1();
    db.raw.prepare(
      `INSERT INTO patients (id, tenant_id, full_name, phone, email, preferred_channel, messenger_psid)
       VALUES ('patient-known', 'tenant-demo', 'Oscar Javier Morales Carranza', '4771234567',
               'viejo@example.com', 'both', ?)`,
    ).run(PSID);
    setupConversation(db, [
      'Hola quiero agendar',
      'Oscar Javier Morales Carranza',
      'mi teléfono es 477 123 4567',
      'me equivoqué, mi correo nuevo es paciente.prueba@example.com',
    ]);
    const result = await book(db);
    expect(result.created).toBe(true);
    expect(
      db.one(`SELECT email FROM patients WHERE id='patient-known'`)?.email,
    ).toBe('paciente.prueba@example.com');
  });
});
