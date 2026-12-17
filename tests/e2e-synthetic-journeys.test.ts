/**
 * E2E SINTÉTICOS (agente 11/12) — viajes completos sin browser, sin red
 * y sin datos reales.
 *
 * Qué cubre (de punta a punta por la capa HTTP real del Worker y por la
 * frontera de tools de la secretaria de Messenger):
 *   1. Booking web: site → availability → crear (201) → doble reserva
 *      mismo horario (409) → manage → reagendar → cancelar → el
 *      horario vuelve a estar libre.
 *   2. Admin cola humana: human-queue sin PII → abrir hilo (marca
 *      leído) → responder como persona (Meta mock) → cola en 0 →
 *      «Ya atendí · devolver a Inés» → anónimo 401.
 *   3. Messenger (tools con mocks): get_available_slots →
 *      request_appointment → un PSID ajeno NO puede cancelar →
 *      reschedule_appointment → cancel_appointment → horario libre.
 *   4. Landing/legal smoke: marca + /privacidad /terminos
 *      /eliminar-datos + /api/health, sin caer a la SPA.
 *
 * Aislamiento (no negociable):
 *   - D1 = SQLite en memoria con SOLO las migraciones 0001+0002. NO se
 *     carga seed-demo.sql (trae datos de contacto del consultorio real):
 *     el tenant, clínica, doctora, servicio, paciente, PSID, correo y
 *     teléfono de aquí son inventados (@example.com / 462 000 01xx).
 *   - fetch global SIEMPRE mockeado con allowlist cerrada
 *     (api.resend.com, graph.facebook.com): cualquier otro host truena
 *     el test. Cero mensajes a pacientes, cero DeepSeek, cero Google.
 *     Las claves del env son cadenas sintéticas obvias.
 *   - No despliega, no toca .wrangler/state, no usa el navegador.
 *
 * Cómo correr SOLO esto (no arrastra la suite completa):
 *   npx vitest run tests/e2e-synthetic-journeys.test.ts
 * También corre dentro de `npm test` como cualquier otro *.test.ts.
 * Plan y huecos que quedan (browser real, etc.): docs/E2E-SINTETICOS.md
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hashSessionToken } from '../worker/auth/session';
import { executeTool } from '../worker/integrations/deepseek';
import type { IntegrationEnv } from '../worker/integrations/types';
import type { Env } from '../worker/lib/types';
import worker from '../worker/index';

afterEach(() => vi.unstubAllGlobals());

type Row = Record<string, unknown>;
const norm = (v: unknown): string | number | null =>
  v === undefined || v === null ? null
    : typeof v === 'boolean' ? (v ? 1 : 0)
    : typeof v === 'number' || typeof v === 'string' ? v
    : String(v);

/* ------------------------------------------------------------------ */
/* D1 sintética: esquema real (migraciones), datos 100% inventados     */
/* ------------------------------------------------------------------ */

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

class SyntheticD1 {
  readonly raw = new DatabaseSync(':memory:');
  constructor() {
    this.raw.exec('PRAGMA foreign_keys = ON;');
    // Solo esquema: el seed demo queda fuera a propósito (ver cabecera).
    for (const f of ['0001_init.sql', '0002_fixes.sql']) {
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
    } catch (err) { this.raw.exec('ROLLBACK'); throw err; }
  }
  query(sql: string, ...binds: unknown[]): Row[] {
    return (this.raw.prepare(sql).all(...binds.map(norm)) as Row[]).map((r) => ({ ...r }));
  }
  one(sql: string, ...binds: unknown[]): Row | null { return this.query(sql, ...binds)[0] ?? null; }
  insert(sql: string, ...binds: unknown[]) { this.raw.prepare(sql).run(...binds.map(norm)); }
}

const TENANT = 'tenant-sintetico-e2e';
const SLUG = 'clinica-sintetica-e2e';
const HOST = 'https://clinica.example';
const PAGE_ID = '900000000000001'; // página inventada, no la real
const PSID = '9000000000000001'; // PSID inventado
const PSID_AJENO = '9000000000000002';
const SESSION_TOKEN = 'token-sesion-sintetico-e2e-0123456789';

/** Fecha local (YYYY-MM-DD) de un día hábil a ~1 semana, sin hardcodear. */
function futureWeekday(offsetDays = 8): string {
  const d = new Date(Date.now() + offsetDays * 24 * 3600_000);
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

async function makeWorld() {
  const db = new SyntheticD1();
  db.insert(
    `INSERT INTO tenants (id, slug, name, status, timezone, is_demo)
     VALUES (?, ?, 'Clínica Sintética E2E', 'active', 'America/Mexico_City', 1)`,
    TENANT, SLUG,
  );
  db.insert(
    `INSERT INTO clinics (id, tenant_id, name, slug, address, city, phone, email)
     VALUES ('clinic-e2e', ?, 'Clínica Sintética E2E', 'principal',
             'Calle Inventada 123', 'Ciudad Ejemplo', '462 000 0100',
             'contacto@clinica-sintetica.example')`,
    TENANT,
  );
  db.insert(
    `INSERT INTO doctors (id, tenant_id, clinic_id, full_name, specialty, slot_minutes)
     VALUES ('doctor-e2e', ?, 'clinic-e2e', 'Dra. Sintética Ejemplo',
             'Especialidad de prueba', 40)`,
    TENANT,
  );
  db.insert(
    `INSERT INTO services (id, tenant_id, clinic_id, doctor_id, name, slug,
                           price_cents, duration_minutes, sort_order)
     VALUES ('service-e2e', ?, 'clinic-e2e', 'doctor-e2e',
             'Consulta sintética E2E', 'consulta-sintetica', 50000, 40, 1)`,
    TENANT,
  );
  for (let dow = 1; dow <= 5; dow++) {
    db.insert(
      `INSERT INTO business_hours (id, tenant_id, clinic_id, doctor_id,
                                   day_of_week, open_time, close_time)
       VALUES (?, ?, 'clinic-e2e', NULL, ?, '09:00', '13:00')`,
      `bh-e2e-${dow}`, TENANT, dow,
    );
  }
  const settings: Record<string, [unknown, number]> = {
    site: [{ name: 'Clínica Sintética E2E' }, 1],
    booking: [{ minLeadMinutes: 120, slotMinutes: 15, horizonDays: 60 }, 0],
    'ai-settings': [{ enabled: true }, 0],
    automations: [{
      email: {
        enabled: true, provider: 'resend', status: 'configured',
        apiKeyConfigured: true, domainVerified: true,
        domain: 'citas.example.com',
      },
      confirmation: { enabled: true, channels: ['email', 'messenger'] },
      reminder24h: { enabled: true, channels: ['email', 'messenger'] },
      reminder2h: { enabled: true, channels: ['email', 'messenger'] },
    }, 0],
  };
  for (const [key, [value, isPublic]] of Object.entries(settings)) {
    db.insert(
      'INSERT INTO settings (tenant_id, key, value, is_public) VALUES (?, ?, ?, ?)',
      TENANT, key, JSON.stringify(value), isPublic,
    );
  }
  db.insert(
    `INSERT INTO integrations (id, tenant_id, provider, status, config_json)
     VALUES ('int-e2e-messenger', ?, 'meta_messenger', 'configured', ?)`,
    TENANT, JSON.stringify({ page_id: PAGE_ID }),
  );
  // Recepción sintética + sesión (solo el hash, como en producción).
  db.insert(
    `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, mfa_enabled)
     VALUES ('user-e2e', ?, 'recepcion@clinica-sintetica.example',
             'hash-sintetico-no-usable', 'Recepción Sintética', 'receptionist', 0)`,
    TENANT,
  );
  db.insert(
    `INSERT INTO sessions (id, user_id, tenant_id, token_hash, expires_at)
     VALUES ('session-e2e', 'user-e2e', ?, ?, ?)`,
    TENANT, await hashSessionToken(SESSION_TOKEN),
    new Date(Date.now() + 3600_000).toISOString(),
  );

  const baseEnv: Record<string, unknown> = {
    DB: db as unknown as D1Database,
    MEDIA: { get: async () => null, put: async () => undefined },
    ASSETS: {
      fetch: async (req: Request) =>
        new Response(`SPA:${new URL(req.url).pathname}`, {
          headers: { 'content-type': 'text/html' },
        }),
    },
    TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: HOST,
    META_PAGE_ID: PAGE_ID,
    // Claves sintéticas obvias: solo sirven para que los adaptadores
    // crean estar configurados y llamen al fetch mockeado.
    // Legado sin setting messenger-provider = Meta directo (Zapier
    // retirado); el token sintético solo llama al fetch mockeado.
    META_PAGE_ACCESS_TOKEN: 'token-falso-meta-e2e',
    RESEND_API_KEY: ['re','clave','sintetica','no','real'].join('_'),
    RESEND_FROM_EMAIL: 'Clínica Sintética <avisos@citas.example.com>',
    SESSION_SECRET: ['secreto','sesion','sintetico','no','real'].join('-'),
  };
  // Booking web corre en demo explícito (sin Turnstile, avisos
  // test_logged); admin/Messenger en producción simulada para que el
  // transporte Meta/Resend sí intente salir… al mock.
  const demoEnv = { ...baseEnv, APP_ENV: 'demo', DEMO_MODE: 'true' } as unknown as Env;
  const prodEnv = { ...baseEnv, APP_ENV: 'production', DEMO_MODE: 'false' } as unknown as Env;
  const ctx = {
    waitUntil() {}, passThroughOnException() {},
  } as unknown as ExecutionContext;

  async function req(
    env: Env, url: string,
    opts: { method?: string; body?: unknown; auth?: boolean } = {},
  ) {
    const method = opts.method ?? 'GET';
    const headers: Record<string, string> = {};
    if (opts.auth) headers.cookie = `__Host-pm_session=${SESSION_TOKEN}`;
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (method !== 'GET') headers.origin = new URL(url).origin;
    return worker.fetch(
      new Request(url, {
        method, headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      }),
      env, ctx,
    );
  }
  return { db, demoEnv, prodEnv, req };
}

/**
 * fetch mock con allowlist cerrada: registra cada URL y truena si algo
 * intenta salir a un host no previsto (DeepSeek/Google incluidos).
 */
function installFetchMock() {
  const calls: string[] = [];
  const mock = vi.fn(async (input: unknown) => {
    const url = String(
      typeof input === 'string' ? input
        : input instanceof URL ? input.href
        : (input as Request).url,
    );
    calls.push(url);
    const host = new URL(url).hostname;
    if (host === 'api.resend.com') {
      return new Response(JSON.stringify({ id: 'email-sintetico-e2e' }), { status: 200 });
    }
    if (host === 'graph.facebook.com') {
      return new Response(JSON.stringify({ message_id: 'mid-sintetico-e2e' }), { status: 200 });
    }
    throw new Error(`E2E sintético: fetch a host no permitido (${host}); todo debe ser mock`);
  });
  vi.stubGlobal('fetch', mock);
  return calls;
}

const jsonOf = async (res: Response) => JSON.parse(await res.text()) as Row;

/* ------------------------------------------------------------------ */
/* 1. Booking web completo                                             */
/* ------------------------------------------------------------------ */

describe('E2E sintético · booking web', () => {
  it('site → availability → crear → 409 doble → manage → reagendar → cancelar → libre', async () => {
    const calls = installFetchMock();
    const { db, demoEnv, req } = await makeWorld();
    const date = futureWeekday();

    const site = await jsonOf(await req(
      demoEnv, `${HOST}/api/public/site?tenant=${SLUG}`,
    ));
    expect((site.tenant as Row).slug).toBe(SLUG);
    const service = (site.services as Row[])[0];
    expect(service.id).toBe('service-e2e');

    const availUrl = `${HOST}/api/public/availability?tenant=${SLUG}`
      + `&serviceId=service-e2e&clinicId=clinic-e2e&doctorId=doctor-e2e&date=${date}`;
    const avail = await jsonOf(await req(demoEnv, availUrl));
    const slots = avail.slots as Row[];
    expect(slots.length).toBeGreaterThanOrEqual(3);
    const [slotA, slotB] = [String(slots[0].startAt), String(slots[1].startAt)];

    const book = (startAt: string, email: string) => req(
      demoEnv, `${HOST}/api/public/appointments`,
      {
        method: 'POST',
        body: {
          tenantSlug: SLUG, serviceId: 'service-e2e', clinicId: 'clinic-e2e',
          doctorId: 'doctor-e2e', startAt, notifyChannel: 'email',
          consent: true,
          patient: {
            fullName: 'Paciente Sintetica Ejemplo', phone: '462 000 0199', email,
          },
        },
      },
    );

    const createdRes = await book(slotA, 'paciente.e2e@example.com');
    expect(createdRes.status).toBe(201);
    const created = await jsonOf(createdRes);
    const manageToken = String(created.manageToken);
    expect(manageToken.length).toBeGreaterThan(10);
    expect((created.appointment as Row).startAt).toBe(slotA);
    // En DB solo vive el hash: el token en claro no aparece en la fila.
    const row = db.one('SELECT * FROM appointments WHERE tenant_id = ?', TENANT);
    expect(JSON.stringify(row)).not.toContain(manageToken);

    // Doble reserva del mismo horario: 409 y sigue habiendo 1 cita viva.
    const dupRes = await book(slotA, 'otra.sintetica@example.com');
    expect(dupRes.status).toBe(409);
    expect(db.one(
      `SELECT COUNT(*) AS n FROM appointments
        WHERE tenant_id = ? AND status != 'cancelled'`, TENANT,
    )?.n).toBe(1);

    // Manage: ver → reagendar a slotB → ver el cambio.
    const manageUrl = `${HOST}/api/public/manage/${encodeURIComponent(manageToken)}`;
    const seen = await jsonOf(await req(demoEnv, manageUrl));
    expect((seen.appointment as Row).startAt).toBe(slotA);

    const movedRes = await req(demoEnv, `${manageUrl}/reschedule`, {
      method: 'POST', body: { startAt: slotB },
    });
    expect(movedRes.status).toBe(200);
    const seenMoved = await jsonOf(await req(demoEnv, manageUrl));
    expect((seenMoved.appointment as Row).startAt).toBe(slotB);
    expect((seenMoved.appointment as Row).status).not.toBe('cancelled');

    // Cancelar → estado cancelled y slotB libre otra vez.
    const cancelRes = await req(demoEnv, `${manageUrl}/cancel`, {
      method: 'POST', body: {},
    });
    expect(cancelRes.status).toBe(200);
    const seenCancelled = await jsonOf(await req(demoEnv, manageUrl));
    expect((seenCancelled.appointment as Row).status).toBe('cancelled');

    const availAfter = await jsonOf(await req(demoEnv, availUrl));
    const startsAfter = (availAfter.slots as Row[]).map((s) => String(s.startAt));
    expect(startsAfter).toContain(slotA);
    expect(startsAfter).toContain(slotB);

    // Demo explícito: cero salidas externas en todo el viaje.
    expect(calls).toEqual([]);
  });

  it('sin correo no agenda (obligatorio) y no crea cita', async () => {
    installFetchMock();
    const { db, demoEnv, req } = await makeWorld();
    const date = futureWeekday();
    const avail = await jsonOf(await req(
      demoEnv,
      `${HOST}/api/public/availability?tenant=${SLUG}&serviceId=service-e2e`
        + `&clinicId=clinic-e2e&doctorId=doctor-e2e&date=${date}`,
    ));
    const res = await req(demoEnv, `${HOST}/api/public/appointments`, {
      method: 'POST',
      body: {
        tenantSlug: SLUG, serviceId: 'service-e2e', clinicId: 'clinic-e2e',
        doctorId: 'doctor-e2e', startAt: String((avail.slots as Row[])[0].startAt),
        notifyChannel: 'messenger', consent: true,
        patient: { fullName: 'Paciente Sintetica Ejemplo', phone: '462 000 0199' },
      },
    });
    expect(res.status).toBe(400);
    expect(db.one('SELECT COUNT(*) AS n FROM appointments')?.n).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* 2. Admin: cola humana                                               */
/* ------------------------------------------------------------------ */

describe('E2E sintético · admin cola humana', () => {
  it('cola sin PII → abrir hilo → responder (mock) → cola 0 → devolver a Inés', async () => {
    const calls = installFetchMock();
    const { db, prodEnv, req } = await makeWorld();
    const inboundAt = new Date(Date.now() - 5 * 60_000).toISOString();
    db.insert(
      `INSERT INTO patients (id, tenant_id, full_name, phone, email,
                             preferred_channel, messenger_psid)
       VALUES ('patient-e2e', ?, 'Paciente Sintetica Ejemplo', '4620000199',
               'paciente.e2e@example.com', 'both', ?)`,
      TENANT, PSID,
    );
    db.insert(
      `INSERT INTO conversations (id, tenant_id, patient_id, channel, external_id,
                                  status, ai_enabled, ai_paused, unread_count,
                                  last_message_at, created_at, updated_at)
       VALUES ('conv-e2e', ?, 'patient-e2e', 'messenger', ?, 'pending', 1, 1, 1, ?, ?, ?)`,
      TENANT, PSID, inboundAt, inboundAt, inboundAt,
    );
    db.insert(
      `INSERT INTO messages (id, tenant_id, conversation_id, channel, direction,
                             sender_type, body, status, created_at)
       VALUES ('msg-e2e-1', ?, 'conv-e2e', 'messenger', 'inbound', 'patient',
               'Quiero hablar con una persona (mensaje sintético)', 'received', ?)`,
      TENANT, inboundAt,
    );

    // Anónimo no ve la cola.
    const anon = await req(prodEnv, `${HOST}/api/admin/conversations/human-queue`);
    expect(anon.status).toBe(401);

    // Cola: conteo/antigüedad, sin nombre, mensaje ni PSID.
    const queueRes = await req(
      prodEnv, `${HOST}/api/admin/conversations/human-queue`, { auth: true },
    );
    expect(queueRes.status).toBe(200);
    const queueText = await queueRes.text();
    expect((JSON.parse(queueText) as Row).waitingCount).toBe(1);
    expect(queueText).not.toContain('Paciente Sintetica');
    expect(queueText).not.toContain('mensaje sintético');
    expect(queueText).not.toContain(PSID);

    // Abrir el hilo marca leído.
    const thread = await jsonOf(await req(
      prodEnv, `${HOST}/api/admin/conversations/conv-e2e/messages`, { auth: true },
    ));
    expect((thread.messages as Row[]).length).toBe(1);
    expect(db.one('SELECT unread_count FROM conversations WHERE id = ?', 'conv-e2e')
      ?.unread_count).toBe(0);

    // Responder como persona: sale solo a Graph mockeado.
    const replyRes = await req(
      prodEnv, `${HOST}/api/admin/conversations/conv-e2e/reply`,
      { method: 'POST', auth: true, body: { body: 'Hola, le atiende una persona (sintético).' } },
    );
    expect(replyRes.status).toBe(201);
    const reply = await jsonOf(replyRes);
    expect(reply.delivery).toBe('sent');
    expect(reply.waitingHuman).toBe(false);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((u) => new URL(u).hostname === 'graph.facebook.com')).toBe(true);

    const queueAfter = await jsonOf(await req(
      prodEnv, `${HOST}/api/admin/conversations/human-queue`, { auth: true },
    ));
    expect(queueAfter.waitingCount).toBe(0);
    // Inés sigue pausada hasta devolverla explícitamente.
    expect(db.one('SELECT ai_paused FROM conversations WHERE id = ?', 'conv-e2e')
      ?.ai_paused).toBe(1);

    const resumeRes = await req(
      prodEnv, `${HOST}/api/admin/conversations/conv-e2e/resume-ai`,
      { method: 'POST', auth: true, body: {} },
    );
    expect(resumeRes.status).toBe(200);
    expect(db.one(
      'SELECT status, ai_paused FROM conversations WHERE id = ?', 'conv-e2e',
    )).toMatchObject({ status: 'open', ai_paused: 0 });
  });
});

/* ------------------------------------------------------------------ */
/* 3. Messenger: booking / reschedule / cancel con mocks               */
/* ------------------------------------------------------------------ */

describe('E2E sintético · Messenger booking/cancel/reschedule (tools, mocks)', () => {
  it('slots → agendar → PSID ajeno no cancela → reagendar → cancelar → libre', async () => {
    const calls = installFetchMock();
    const { db, prodEnv } = await makeWorld();
    const env = prodEnv as unknown as IntegrationEnv;
    const ctx = {
      tenantId: TENANT, tenantSlug: SLUG, conversationId: 'conv-msg-e2e',
      psid: PSID, aiSettings: { enabled: true },
    };
    // Intake sintético tal como lo deja la paciente en el chat; el
    // backend extrae nombre/teléfono/correo/cobertura/visita de aquí.
    db.insert(
      `INSERT INTO conversations (id, tenant_id, channel, external_id, status)
       VALUES ('conv-msg-e2e', ?, 'messenger', ?, 'open')`,
      TENANT, PSID,
    );
    const intake = [
      'Hola, quiero agendar una cita',
      'Paciente Sintetica Ejemplo',
      'mi teléfono es 462 000 0199',
      'mi correo es paciente.e2e@example.com',
      'particular',
      'primera vez',
    ];
    intake.forEach((body, i) => {
      db.insert(
        `INSERT INTO messages (id, tenant_id, conversation_id, channel, direction,
                               sender_type, body, status, created_at)
         VALUES (?, ?, 'conv-msg-e2e', 'messenger', 'inbound', 'patient', ?,
                 'received', ?)`,
        `msg-intake-${i}`, TENANT, body,
        new Date(Date.now() - (intake.length - i) * 60_000).toISOString(),
      );
    });

    const date = futureWeekday();
    const slotsResult = await executeTool(env, ctx, 'get_available_slots', {
      serviceId: 'service-e2e', clinicId: 'clinic-e2e',
      doctorId: 'doctor-e2e', date,
    }) as Row;
    const slots = slotsResult.slots as Row[];
    expect(slots.length).toBeGreaterThanOrEqual(2);
    const [slotA, slotB] = [String(slots[0].startAt), String(slots[1].startAt)];

    db.insert(`CREATE TABLE IF NOT EXISTS booking_intakes (
      tenant_id TEXT NOT NULL, conversation_id TEXT NOT NULL,
      state_json TEXT NOT NULL DEFAULT '{}', phase TEXT NOT NULL DEFAULT 'collecting',
      pending_question TEXT, slot_date TEXT, slot_time TEXT,
      created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (tenant_id, conversation_id))`);
    db.insert(
      `INSERT OR REPLACE INTO booking_intakes
         (tenant_id, conversation_id, state_json, phase, pending_question, slot_date, slot_time, updated_at)
       VALUES (?, 'conv-msg-e2e', ?, 'awaiting_confirmation', NULL, ?, '09:00', ?)`,
      TENANT,
      JSON.stringify({
        version: 1, slotDate: date, slotTime: '09:00', slotLabel: date,
        fullName: 'Paciente Sintetica Ejemplo', phone: '4620000199',
        email: 'paciente.e2e@example.com', coverage: 'Particular', visitType: 'Primera vez',
        privacyConfirmedAt: new Date().toISOString(), pendingQuestion: null,
        phase: 'awaiting_confirmation', sources: { privacy: 'test' },
        updatedAt: new Date().toISOString(),
      }),
      date, new Date().toISOString(),
    );
    const booked = await executeTool(env, ctx, 'request_appointment', {
      serviceId: 'service-e2e', clinicId: 'clinic-e2e', doctorId: 'doctor-e2e',
      startAt: slotA, patientName: 'Paciente Sintetica Ejemplo',
      consentConfirmed: true,
    }) as Row;
    expect(booked.created).toBe(true);
    const code = String(booked.code);
    expect(code.length).toBeGreaterThan(3);
    // El resultado para el modelo nunca ecoa el correo completo.
    expect(JSON.stringify(booked)).not.toContain('paciente.e2e@example.com');
    expect(db.one(
      'SELECT status, starts_at, source FROM appointments WHERE code = ?', code,
    )).toMatchObject({ starts_at: slotA, source: 'messenger' });

    // Otro PSID con el folio no puede cancelar la cita ajena.
    const ajeno = await executeTool(
      env, { ...ctx, psid: PSID_AJENO, conversationId: 'conv-ajena-e2e' },
      'cancel_appointment', { appointmentCode: code },
    ) as Row;
    expect(ajeno.cancelled).not.toBe(true);
    expect(db.one('SELECT status FROM appointments WHERE code = ?', code)?.status)
      .not.toBe('cancelled');

    const moved = await executeTool(env, ctx, 'reschedule_appointment', {
      appointmentCode: code, newStartAt: slotB,
    }) as Row;
    expect(moved.rescheduled).toBe(true);
    expect(db.one('SELECT starts_at FROM appointments WHERE code = ?', code)?.starts_at)
      .toBe(slotB);

    const cancelled = await executeTool(env, ctx, 'cancel_appointment', {
      appointmentCode: code,
    }) as Row;
    expect(cancelled.cancelled).toBe(true);
    expect(db.one('SELECT status FROM appointments WHERE code = ?', code)?.status)
      .toBe('cancelled');
    // Reintento idempotente: ya cancelada, sin duplicar historial.
    const again = await executeTool(env, ctx, 'cancel_appointment', {
      appointmentCode: code,
    }) as Row;
    expect(again.cancelled).toBe(true);
    expect(again.alreadyCancelled).toBe(true);

    // El horario reagendado vuelve a ofrecerse.
    const slotsAfter = await executeTool(env, ctx, 'get_available_slots', {
      serviceId: 'service-e2e', clinicId: 'clinic-e2e',
      doctorId: 'doctor-e2e', date,
    }) as Row;
    expect((slotsAfter.slots as Row[]).map((s) => String(s.startAt))).toContain(slotB);

    // Todo lo que "salió" fue a los mocks de Resend/Meta; nada más.
    for (const url of calls) {
      expect(['api.resend.com', 'graph.facebook.com']).toContain(new URL(url).hostname);
    }
  });
});

/* ------------------------------------------------------------------ */
/* 4. Landing / legal smoke                                            */
/* ------------------------------------------------------------------ */

describe('E2E sintético · landing y legal smoke', () => {
  it('marca, legales y health responden sin caer a la SPA', async () => {
    const calls = installFetchMock();
    const { prodEnv, req } = await makeWorld();

    const landingRes = await req(prodEnv, 'https://recepcionmedica.com/');
    expect(landingRes.status).toBe(200);
    const landing = await landingRes.text();
    expect(landing).toContain('Recepcion Medica');
    expect(landing).toContain('href="/privacidad"');
    expect(landing).not.toContain('SPA:');

    for (const path of ['/privacidad', '/terminos', '/eliminar-datos']) {
      const res = await req(prodEnv, `https://recepcionmedica.com${path}`);
      expect(res.status, path).toBe(200);
      expect(res.headers.get('content-type'), path).toContain('text/html');
      expect(res.headers.get('x-content-type-options'), path).toBe('nosniff');
      const body = await res.text();
      expect(body, path).toContain('Recepcion Medica');
      expect(body, path).not.toContain('SPA:');
      expect(body, path).not.toContain('PENDIENTE');
    }

    const healthRes = await req(prodEnv, 'https://recepcionmedica.com/api/health');
    expect(healthRes.status).toBe(200);
    const health = await jsonOf(healthRes);
    expect(health.ok).toBe(true);
    expect(health.demo).toBe(false);

    expect(calls).toEqual([]);
  });
});
