/**
 * Webhook cognitivo sintético end-to-end (Inés 2.0, INES_COGNITIVE_MODE=on).
 *
 * Flujo REAL completo, sin browser, sin red real y sin producción:
 *   POST /zernio/messenger firmado (HMAC) -> cola durable en webhook_events
 *   -> runMessengerQueuedEvent con INES_DEBOUNCE_MS=0 -> processEvent
 *   -> runAssistant -> hook cognitivo (worker/cognitive/production.ts)
 *   -> intérprete DeepSeek con fetch mock (marcos semánticos clasificados
 *      desde el texto sintético, validados con SemanticFrameSchema)
 *   -> orquestador/máquina XState/redactor/revisor -> tools reales
 *      (catálogo, disponibilidad, hold, request_appointment,
 *      transfer_to_human) -> D1 SQLite en memoria con migraciones
 *      0001-0010 -> salida por Zernio con fetch mock.
 *
 * 120 conversaciones multiturno ficticias (6 categorías x 20):
 * info de catálogo, rechazo, defer (posponer), confusión, frustración
 * (escala a humano) y agendar completo (oferta -> elección -> nombre ->
 * teléfono -> correo -> cobertura -> visita -> confirmación -> cita).
 *
 * Aislamiento (no negociable):
 *   - Tenant/clínica/doctora/servicios/pacientes/PSID/página inventados;
 *     NO se carga seed-demo.sql ni ningún dato del consultorio real.
 *   - fetch global con allowlist cerrada: solo api.deepseek.com
 *     (/chat/completions) y zernio.com (envío de mensaje). Cualquier
 *     otro host/ruta truena y queda contado como intento bloqueado.
 *     Sin claves de Resend/Google/Meta en el env y automations
 *     apagadas: cero correos, cero Google, cero mensajes reales.
 *   - Claves del env sintéticas obvias. No despliega ni toca .wrangler.
 *
 * Alcance honesto: el «DeepSeek» es un clasificador determinista por
 * texto; esto prueba cableado webhook/cola/cognitivo/D1/Zernio y las
 * guardas de consentimiento/datos, NO la calidad NLP del modelo real.
 * Los guardrails deterministas previos al hook (emergencia, clínico,
 * resultados, humano explícito, rechazo/frustración Lucy, defer
 * «checo y le aviso», multi-info de la oferta confirmada) mandan antes
 * que el cognitivo en producción; los textos de aquí evitan esos
 * disparadores a propósito para medir el motor cognitivo, y la métrica
 * deterministicBypass (turnos sin fila en cognitive_turns) lo verifica:
 * si un texto cayera en una ruta determinista, la métrica lo delata.
 * Brecha suave conocida que se cuenta, no se esconde: schedule_info /
 * location_info caen en answer_admin genérico porque adminAnswer no
 * tiene dato confirmado para este tenant sintético (genericAdminReplies).
 *
 * Correr solo esto:
 *   npx vitest run tests/cognitive-webhook-synthetic.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SemanticFrameSchema,
  type CognitiveAction,
  type CognitiveIntent,
  type SemanticFrame,
} from '../shared/cognitive/schema';
import type { IntegrationEnv } from '../worker/integrations/types';
import { webhooksRouter } from '../worker/routes/webhooks';

/* ------------------------------------------------------------------ */
/* Constantes sintéticas                                               */
/* ------------------------------------------------------------------ */

const MIGRATIONS = [
  '0001_init.sql', '0002_fixes.sql', '0003_zernio_provider_identities.sql',
  '0004_user_invitations.sql', '0005_lab_results.sql',
  '0006_booking_intakes.sql', '0007_conversation_display_name.sql',
  '0008_crm_cases.sql', '0009_ines_segunda_oleada.sql',
  '0010_ines_cognitive_engine.sql',
];
const TENANT = 'tenant-sintetico-cognitivo';
const SLUG = 'clinica-sintetica-cognitiva';
const PAGE_ID = '900000000000777'; // página inventada, no la real
const ACCOUNT_ID = 'acc_zernio_sintetica';
const PROFILE_ID = 'prof_zernio_sintetico';
const WEBHOOK_SECRET = 'zernio-webhook-secret-sintetico-123456';
const PER_CATEGORY = 20;

/* ------------------------------------------------------------------ */
/* D1 sintética: esquema real 0001-0010, datos 100% inventados         */
/* (patrón de tests/zernio-bridge.test.ts + batch real de              */
/*  tests/e2e-synthetic-journeys.test.ts; el batch no-op del doble de  */
/*  zernio escondería cognitive_conversations/cognitive_turns)         */
/* ------------------------------------------------------------------ */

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

class SyntheticD1 {
  readonly raw = new DatabaseSync(':memory:');
  constructor() {
    this.raw.exec('PRAGMA foreign_keys = ON;');
    for (const f of MIGRATIONS) {
      this.raw.exec(readFileSync(join(process.cwd(), 'migrations', f), 'utf8'));
    }
    this.seed();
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
  count(table: string, where = ''): number {
    return Number(this.one(`SELECT COUNT(*) AS n FROM ${table} ${where}`)?.n ?? 0);
  }
  private insert(sql: string, ...binds: unknown[]) {
    this.raw.prepare(sql).run(...binds.map(norm));
  }
  private seed() {
    this.insert(
      `INSERT INTO tenants (id, slug, name, status, timezone, is_demo)
       VALUES (?, ?, 'Clínica Sintética Cognitiva', 'active', 'America/Mexico_City', 0)`,
      TENANT, SLUG,
    );
    this.insert(
      `INSERT INTO clinics (id, tenant_id, name, slug, address, city, phone, email)
       VALUES ('clinic-sintetica', ?, 'Clínica Sintética Cognitiva', 'principal',
               'Calle Sintética 123', 'Ciudad Ejemplo', '462 000 0100',
               'contacto@clinica-sintetica.example')`,
      TENANT,
    );
    this.insert(
      `INSERT INTO doctors (id, tenant_id, clinic_id, full_name, specialty, slot_minutes)
       VALUES ('doctor-sintetica', ?, 'clinic-sintetica', 'Dra. Sintética Ejemplo',
               'Especialidad de prueba', 40)`,
      TENANT,
    );
    this.insert(
      `INSERT INTO services (id, tenant_id, clinic_id, doctor_id, name, slug,
                             description, price_cents, duration_minutes, sort_order)
       VALUES ('service-chequeo-sintetico', ?, 'clinic-sintetica', 'doctor-sintetica',
               'Chequeo sintético', 'chequeo-sintetico',
               'Servicio ficticio de prueba', 50000, 40, 1),
              ('service-revision-sintetica', ?, 'clinic-sintetica', 'doctor-sintetica',
               'Revisión sintética', 'revision-sintetica',
               'Otro servicio ficticio', 35000, 40, 2)`,
      TENANT, TENANT,
    );
    for (let dow = 1; dow <= 5; dow++) {
      this.insert(
        `INSERT INTO business_hours (id, tenant_id, clinic_id, doctor_id,
                                     day_of_week, open_time, close_time)
         VALUES (?, ?, 'clinic-sintetica', NULL, ?, '09:00', '13:00')`,
        `bh-sintetica-${dow}`, TENANT, dow,
      );
    }
    const settings: Record<string, unknown> = {
      'messenger-provider': {
        active: 'zernio', shadow: [],
        zernio_account_id: ACCOUNT_ID, zernio_profile_id: PROFILE_ID,
      },
      // Sin oferta «confirmada» del consultorio real: assistantName no es
      // Inés Carranza y priceCents != 120000, así deterministicMultiInfo
      // no intercepta y el catálogo manda desde services.
      'ai-settings': {
        enabled: true,
        assistantName: 'Inés Sintética',
        rules: 'Consultorio sintético de prueba; datos ficticios.',
        mainOffer: {
          name: 'Chequeo sintético', priceCents: 50000,
          priceLabel: '$500.00 MXN', durationMinutes: 40,
          address: 'Calle Sintética 123, Ciudad Ejemplo',
          schedule: {
            days: 'lunes a viernes',
            startTimes: ['09:00', '09:40', '10:20', '11:00', '11:40', '12:20'],
            lastAppointmentEnds: '13:00',
          },
        },
      },
      booking: { minLeadMinutes: 60, slotMinutes: 40, horizonDays: 60 },
      // Cero avisos: ni confirmación ni recordatorios nacen como jobs.
      automations: {
        confirmation: { enabled: false },
        reminder24h: { enabled: false },
        reminder2h: { enabled: false },
        email: { enabled: false },
      },
    };
    for (const [key, value] of Object.entries(settings)) {
      this.insert(
        'INSERT INTO settings (tenant_id, key, value, is_public) VALUES (?, ?, ?, 0)',
        TENANT, key, JSON.stringify(value),
      );
    }
    this.insert(
      `INSERT INTO integrations (id, tenant_id, provider, status, config_json)
       VALUES ('int-sintetica-messenger', ?, 'meta_messenger', 'configured', ?)`,
      TENANT, JSON.stringify({ page_id: PAGE_ID }),
    );
  }
}

/* ------------------------------------------------------------------ */
/* Intérprete DeepSeek mock: marco semántico por texto sintético       */
/* ------------------------------------------------------------------ */

interface FrameOpts {
  speechAct?: SemanticFrame['speechAct'];
  polarity?: SemanticFrame['polarity'];
  consentScope?: SemanticFrame['consent']['scope'];
  consentStrength?: SemanticFrame['consent']['strength'];
  emotion?: SemanticFrame['emotion']['label'];
  intensity?: number;
  repeatedFrustration?: boolean;
  needsClarification?: boolean;
  refersToPreviousOffer?: boolean;
  serviceQuery?: string | null;
  dateText?: string | null;
  slotReference?: SemanticFrame['entities']['slotReference'];
  slotOrdinal?: number | null;
  dataFields?: SemanticFrame['entities']['dataFieldsPresent'];
  summary?: string;
}

function makeFrame(intent: CognitiveIntent, opts: FrameOpts = {}): SemanticFrame {
  return SemanticFrameSchema.parse({
    version: 1,
    primaryIntent: intent,
    secondaryIntents: [],
    speechAct: opts.speechAct ?? 'request',
    polarity: opts.polarity ?? 'affirmative',
    consent: {
      scope: opts.consentScope ?? 'none',
      strength: opts.consentStrength ?? 'none',
      target: null,
    },
    emotion: {
      label: opts.emotion ?? 'neutral',
      intensity: opts.intensity ?? 0.2,
      repeatedFrustration: opts.repeatedFrustration ?? false,
    },
    ambiguity: {
      level: opts.needsClarification ? 'low' : 'none',
      reasons: opts.needsClarification ? ['sintetico'] : [],
      needsClarification: opts.needsClarification ?? false,
    },
    changeOfMind: false,
    refersToPreviousOffer: opts.refersToPreviousOffer ?? false,
    entities: {
      serviceQuery: opts.serviceQuery ?? null,
      dateText: opts.dateText ?? null,
      timeText: null,
      slotReference: opts.slotReference ?? 'none',
      slotOrdinal: opts.slotOrdinal ?? null,
      appointmentCode: null,
      dataFieldsPresent: opts.dataFields ?? [],
    },
    meaningSummary: opts.summary ?? `Intención sintética: ${intent}.`,
    confidence: 0.92,
  });
}

const normalize = (text: string): string => text
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

const ORDINALS: Record<string, number> = {
  primer: 1, primero: 1, segunda: 2, segundo: 2, tercer: 3, tercero: 3,
  cuarta: 4, cuarto: 4, quinta: 5, quinto: 5, sexta: 6, sexto: 6,
};

/** Clasificador determinista; null = texto no previsto (se cuenta). */
function classifySyntheticText(rawText: string): SemanticFrame | null {
  const t = normalize(rawText);
  const isoDate = t.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1] ?? null;
  if (/confirmo la cita y acepto el aviso de privacidad/.test(t)) {
    return makeFrame('confirm', {
      speechAct: 'acceptance', consentScope: 'book',
      consentStrength: 'unequivocal', refersToPreviousOffer: true,
      summary: 'Confirma la cita y el aviso de privacidad.',
    });
  }
  if (/prefiero no agendar|prefiero no seguir con la cita|no quiero apartar ningun horario/.test(t)) {
    return makeFrame('reject', {
      speechAct: 'refusal', polarity: 'negative',
      summary: 'Rechaza agendar por ahora.',
    });
  }
  if (/prefiero esperar antes de decidir|lo dejo para otro momento|pensarlo con calma antes de elegir/.test(t)) {
    return makeFrame('defer', {
      speechAct: 'postponement', polarity: 'unclear',
      summary: 'Pospone la decisión.',
    });
  }
  if (/varias vueltas|desespera mucho/.test(t)) {
    return makeFrame('complaint', {
      speechAct: 'complaint', polarity: 'negative',
      emotion: 'frustrated', intensity: 0.95, repeatedFrustration: true,
      summary: 'Frustración repetida; quiere ayuda directa.',
    });
  }
  if (/desesperando un poco/.test(t)) {
    return makeFrame('confusion', {
      speechAct: 'statement', polarity: 'unclear',
      emotion: 'frustrated', intensity: 0.6, needsClarification: true,
      summary: 'Confundida y empezando a desesperarse.',
    });
  }
  if (/no me quedo claro|no entiendo bien|explica de otra forma/.test(t)) {
    return makeFrame('confusion', {
      speechAct: 'question', polarity: 'unclear',
      emotion: 'confused', intensity: 0.7, needsClarification: true,
      summary: 'No le quedó claro; pide otra explicación.',
    });
  }
  if (/mi nombre completo es/.test(t)) {
    return makeFrame('provide_data', { speechAct: 'statement', dataFields: ['name'] });
  }
  if (/mi (celular|telefono) es/.test(t)) {
    return makeFrame('provide_data', { speechAct: 'statement', dataFields: ['phone'] });
  }
  if (/mi correo es/.test(t)) {
    return makeFrame('provide_data', { speechAct: 'statement', dataFields: ['email'] });
  }
  if (/como particular|pago por mi cuenta/.test(t)) {
    return makeFrame('provide_data', { speechAct: 'statement', dataFields: ['coverage'] });
  }
  if (/primera vez|paciente recurrente/.test(t)) {
    return makeFrame('provide_data', { speechAct: 'statement', dataFields: ['visit_type'] });
  }
  const ordinal = t.match(
    /\b(primer|primero|segunda|segundo|tercer|tercero|cuarta|cuarto|quinta|quinto|sexta|sexto)\b[^.!?]{0,20}\b(horario|opcion)\b/,
  );
  if (ordinal) {
    return makeFrame('choose_slot', {
      speechAct: 'acceptance', consentScope: 'slot_choice',
      consentStrength: 'explicit', refersToPreviousOffer: true,
      slotReference: 'ordinal', slotOrdinal: ORDINALS[ordinal[1]],
      summary: 'Elige un horario de la oferta.',
    });
  }
  if (/quiero agendar/.test(t)) {
    return makeFrame('book', {
      serviceQuery: 'chequeo sintético', dateText: isoDate,
      summary: isoDate ? 'Quiere agendar en una fecha.' : 'Quiere agendar, sin fecha aún.',
    });
  }
  if (/cuanto cuesta|que precio tiene/.test(t)) {
    return makeFrame('price_info', {
      speechAct: 'question', serviceQuery: 'chequeo sintético',
      summary: 'Pregunta el precio del chequeo sintético.',
    });
  }
  if (/que servicios|servicios activos/.test(t)) {
    return makeFrame('service_info', {
      speechAct: 'question', summary: 'Pregunta qué servicios hay.',
    });
  }
  if (/que dias atienden|dias de atencion/.test(t)) {
    return makeFrame('schedule_info', {
      speechAct: 'question', summary: 'Pregunta los días de atención.',
    });
  }
  if (/donde queda|direccion del consultorio/.test(t)) {
    return makeFrame('location_info', {
      speechAct: 'question', summary: 'Pregunta la ubicación.',
    });
  }
  if (/^(hola|buenas tardes|buenas)\b/.test(t)) {
    return makeFrame('greeting', { speechAct: 'greeting', summary: 'Saluda.' });
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Mundo: env + contadores + fetch mock con allowlist cerrada          */
/* ------------------------------------------------------------------ */

interface World {
  db: SyntheticD1;
  env: IntegrationEnv;
  deepseekCalls: number;
  zernioCalls: { conversationId: string; text: string; accountId: unknown; idempotencyKey: string | null }[];
  blockedFetch: string[];
  unknownTexts: string[];
  interpreterShapeViolations: string[];
}

function makeWorld(): World {
  const db = new SyntheticD1();
  const env = {
    DB: db as unknown as D1Database,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    APP_BASE_URL: 'https://clinica-sintetica.example',
    META_PAGE_ID: PAGE_ID,
    INES_COGNITIVE_MODE: 'on',
    INES_DEBOUNCE_MS: '0',
    DEEPSEEK_API_KEY: 'deepseek-clave-sintetica-de-prueba',
    DEEPSEEK_MODEL: 'deepseek-sintetico-test',
    DEEPSEEK_DAILY_CALL_CAP: '10000',
    ZERNIO_API_KEY: 'zernio-api-key-sintetica-1234567890',
    ZERNIO_WEBHOOK_SECRET: WEBHOOK_SECRET,
    // Sin RESEND_API_KEY / GOOGLE_* / META_PAGE_ACCESS_TOKEN a propósito.
  } as unknown as IntegrationEnv;
  return {
    db, env, deepseekCalls: 0, zernioCalls: [], blockedFetch: [],
    unknownTexts: [], interpreterShapeViolations: [],
  };
}

let activeWorld: World | null = null;

function installFetchMock() {
  const mock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const world = activeWorld;
    if (!world) throw new Error('fetch sin mundo activo');
    const url = String(
      typeof input === 'string' ? input
        : input instanceof URL ? input.href
        : (input as Request).url,
    );
    const parsed = new URL(url);
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = (init?.headers ?? {}) as Record<string, string>;

    if (parsed.hostname === 'api.deepseek.com' && parsed.pathname === '/chat/completions' && method === 'POST') {
      world.deepseekCalls += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        model?: string;
        response_format?: { type?: string };
        messages?: { role: string; content: string }[];
      };
      if (body.model !== 'deepseek-sintetico-test') {
        world.interpreterShapeViolations.push(`model=${String(body.model)}`);
      }
      if (body.response_format?.type !== 'json_object') {
        world.interpreterShapeViolations.push('response_format!=json_object');
      }
      if (!String(headers.Authorization ?? '').startsWith('Bearer deepseek-clave-sintetica')) {
        world.interpreterShapeViolations.push('authorization inesperada');
      }
      const system = body.messages?.[0]?.content ?? '';
      if (!system.includes('intérprete semántico')) {
        world.interpreterShapeViolations.push('system prompt no es del intérprete');
      }
      const lastUser = [...(body.messages ?? [])].reverse()
        .find((m) => m.role === 'user')?.content ?? '';
      const frame = classifySyntheticText(lastUser);
      if (!frame) {
        world.unknownTexts.push(lastUser.slice(0, 120));
        const fallback = makeFrame('other', {
          speechAct: 'statement', polarity: 'unclear',
          needsClarification: true, summary: 'Texto sintético no clasificado.',
        });
        return Response.json({
          choices: [{ message: { content: JSON.stringify(fallback) } }],
        });
      }
      return Response.json({
        choices: [{ message: { content: JSON.stringify(frame) } }],
      });
    }

    const zernioMatch = parsed.hostname === 'zernio.com'
      ? parsed.pathname.match(/^\/api\/v1\/inbox\/conversations\/([^/]+)\/messages$/)
      : null;
    if (zernioMatch && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        accountId?: unknown; text?: string; message?: string;
      };
      world.zernioCalls.push({
        conversationId: decodeURIComponent(zernioMatch[1]),
        text: String(body.text ?? body.message ?? ''),
        accountId: body.accountId,
        idempotencyKey: headers['Idempotency-Key'] ?? null,
      });
      return Response.json({ id: `out_sintetico_${world.zernioCalls.length}` });
    }

    world.blockedFetch.push(`${method} ${parsed.hostname}${parsed.pathname}`);
    throw new Error(`fetch bloqueado por allowlist: ${method} ${url}`);
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

/* ------------------------------------------------------------------ */
/* Conversaciones sintéticas                                           */
/* ------------------------------------------------------------------ */

type Category =
  | 'info_catalogo' | 'rechazo' | 'defer' | 'confusion'
  | 'frustracion' | 'agendar';

interface TurnSpec {
  text: string;
  expectIntent: CognitiveIntent;
  expectAction: CognitiveAction;
  expectOutcome: 'replied' | 'executed';
  /** Subcadenas que la respuesta visible debe traer (alguna de cada grupo). */
  replyIncludes?: string[][];
  replyExcludes?: string[];
}
interface ConversationSpec {
  id: string;
  category: Category;
  psid: string;
  zernioConversationId: string;
  ip: string;
  turns: TurnSpec[];
}

const pick = <T,>(arr: readonly T[], i: number): T => arr[i % arr.length];

/** Días hábiles futuros (YYYY-MM-DD), sin hardcodear fechas. */
function futureWeekdays(count: number, offsetDays = 8): string[] {
  const out: string[] = [];
  const d = new Date(Date.now() + offsetDays * 24 * 3600_000);
  while (out.length < count) {
    if (![0, 6].includes(d.getUTCDay())) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

const GREETINGS = ['Hola, buenas tardes', 'Buenas tardes, disculpe', 'Hola, ¿me ayuda?'] as const;
const PRICES = [
  '¿Cuánto cuesta el chequeo sintético?',
  '¿Qué precio tiene el chequeo sintético?',
] as const;
const SERVICES = [
  '¿Qué servicios tienen activos?',
  '¿Qué servicios activos manejan ahorita?',
] as const;
const SCHEDULES = [
  '¿Qué días atienden en el consultorio sintético?',
  '¿Cuáles son los días de atención?',
] as const;
const LOCATIONS = [
  '¿Dónde queda el consultorio sintético?',
  '¿Cuál es la dirección del consultorio sintético?',
] as const;
const REJECTS = [
  'No gracias, prefiero no agendar por ahora',
  'Prefiero no seguir con la cita, gracias',
  'No quiero apartar ningún horario, gracias',
] as const;
const DEFERS = [
  'Por hoy prefiero esperar antes de decidir',
  'Lo dejo para otro momento, todavía no decido',
  'Prefiero pensarlo con calma antes de elegir',
] as const;
const CONFUSIONS = [
  'No me quedó claro, ¿me lo explica de otra forma?',
  'No entiendo bien cómo sigue esto',
] as const;
const SLOT_CHOICES = [
  'El primer horario me queda bien',
  'La segunda opción de horario me queda bien',
  'El tercer horario me queda bien',
  'La cuarta opción de horario me queda bien',
  'El quinto horario me queda bien',
  'La sexta opción de horario me queda bien',
] as const;
const NAMES = [
  'Ana María López García', 'Beatriz Hernández Ruiz', 'Carmen Torres Vega',
  'Diana Morales Ortiz', 'Elena Ramírez Soto', 'Fernanda Castillo Luna',
  'Gabriela Mendoza Ríos', 'Hilda Navarro Peña', 'Irene Salazar Cruz',
  'Julia Domínguez León', 'Karla Fuentes Mora', 'Laura Cabrera Ponce',
  'Mariana Aguilar Rosas', 'Natalia Herrera Campos', 'Olivia Serrano Gil',
  'Patricia Luna Bravo', 'Rosa Medina Carrillo', 'Sandra Paredes Núñez',
  'Teresa Rojas Delgado', 'Valeria Cortés Ibarra',
] as const;

const turn = (
  text: string,
  expectIntent: CognitiveIntent,
  expectAction: CognitiveAction,
  extra: Partial<TurnSpec> = {},
): TurnSpec => ({
  text, expectIntent, expectAction, expectOutcome: 'replied', ...extra,
});
// outcome='executed' también en lecturas: el orquestador registra así
// read_catalog/read_availability cuando la tool de dominio respondió.
const catalogTurn = (text: string, intent: CognitiveIntent): TurnSpec =>
  turn(text, intent, 'answer_from_catalog', {
    expectOutcome: 'executed',
    replyIncludes: [['Chequeo sintético'], ['$500']],
  });
const offerTurn = (date: string): TurnSpec =>
  turn(
    `Quiero agendar el chequeo sintético el ${date}`,
    'book', 'offer_slots',
    {
      expectOutcome: 'executed',
      replyIncludes: [['•'], ['horarios', 'lugares', 'opciones']],
    },
  );

function buildConversations(): ConversationSpec[] {
  const dates = futureWeekdays(PER_CATEGORY);
  const conversations: ConversationSpec[] = [];
  let seq = 0;
  const add = (category: Category, i: number, turns: TurnSpec[]) => {
    seq += 1;
    conversations.push({
      id: `${category}-${String(i + 1).padStart(2, '0')}`,
      category,
      psid: `900000000001${String(seq).padStart(3, '0')}`,
      zernioConversationId: `conv_zernio_sintetica_${seq}`,
      // IP de documentación TEST-NET-3 distinta por paciente sintética:
      // el rate limit por IP (600/min) no debe enmascarar el flujo.
      ip: `203.0.113.${(seq % 250) + 1}`,
      turns,
    });
  };

  for (let i = 0; i < PER_CATEGORY; i++) {
    const admin = i % 2 === 0
      ? turn(pick(SCHEDULES, i), 'schedule_info', 'answer_admin')
      : turn(pick(LOCATIONS, i), 'location_info', 'answer_admin');
    add('info_catalogo', i, [
      turn(pick(GREETINGS, i), 'greeting', 'answer_admin'),
      catalogTurn(pick(PRICES, i), 'price_info'),
      catalogTurn(pick(SERVICES, i + 1), 'service_info'),
      admin,
    ]);
  }
  for (let i = 0; i < PER_CATEGORY; i++) {
    add('rechazo', i, [
      catalogTurn(pick(PRICES, i), 'price_info'),
      offerTurn(dates[i]),
      turn(pick(REJECTS, i), 'reject', 'close_rejected', {
        replyExcludes: ['¿Confirmo', 'nombre completo', 'correo electrónico'],
      }),
      // Ella reabre con info: responder sin insistir en la cita rechazada.
      catalogTurn(pick(PRICES, i + 1), 'price_info'),
    ]);
  }
  for (let i = 0; i < PER_CATEGORY; i++) {
    add('defer', i, [
      catalogTurn(pick(PRICES, i + 1), 'price_info'),
      offerTurn(dates[i]),
      turn(pick(DEFERS, i), 'defer', 'close_deferred', {
        replyExcludes: ['¿Confirmo', 'nombre completo', 'correo electrónico'],
      }),
      catalogTurn(pick(SERVICES, i), 'service_info'),
    ]);
  }
  for (let i = 0; i < PER_CATEGORY; i++) {
    add('confusion', i, [
      turn('Quiero agendar el chequeo sintético', 'book', 'ask_date', {
        replyIncludes: [['día']],
      }),
      turn(pick(CONFUSIONS, i), 'confusion', 'explain_differently'),
      offerTurn(dates[i]),
      turn(pick(SLOT_CHOICES, i), 'choose_slot', 'ask_name', {
        replyIncludes: [['nombre completo']],
      }),
    ]);
  }
  for (let i = 0; i < PER_CATEGORY; i++) {
    add('frustracion', i, [
      catalogTurn(pick(PRICES, i), 'price_info'),
      offerTurn(dates[i]),
      turn(
        'Esto me está desesperando un poco, no me queda claro',
        'confusion', 'explain_differently',
      ),
      turn(
        'Ya van varias vueltas y sigo igual, esto me desespera mucho',
        'complaint', 'transfer_human',
        {
          expectOutcome: 'executed',
          replyIncludes: [['persona', 'equipo']],
        },
      ),
    ]);
  }
  for (let i = 0; i < PER_CATEGORY; i++) {
    add('agendar', i, [
      offerTurn(dates[i]),
      turn(pick(SLOT_CHOICES, i), 'choose_slot', 'ask_name', {
        replyIncludes: [['nombre completo']],
      }),
      turn(
        `Mi nombre completo es ${NAMES[i]}`,
        'provide_data', 'ask_phone',
        { replyIncludes: [['celular', 'WhatsApp']] },
      ),
      turn(
        `Mi celular es 4620000${100 + i}`,
        'provide_data', 'ask_email',
        { replyIncludes: [['correo']] },
      ),
      turn(
        `Mi correo es paciente.sintetica.${i + 1}@example.com`,
        'provide_data', 'ask_coverage',
        { replyIncludes: [['RED MEDICA'], ['particular']] },
      ),
      turn(
        pick(['Vengo como particular', 'Pago por mi cuenta, como particular'], i),
        'provide_data', 'ask_visit_type',
        { replyIncludes: [['recurrente', 'primera']] },
      ),
      turn(
        i % 2 === 0 ? 'Es mi primera vez' : 'Soy paciente recurrente',
        'provide_data', 'ask_final_confirmation',
        { replyIncludes: [['aviso de privacidad']] },
      ),
      // El marco entra como confirm; el orquestador lo normaliza a book
      // (objeto heredado de ask_final_confirmation) y así queda en D1.
      turn(
        'Sí, confirmo la cita y acepto el aviso de privacidad',
        'book', 'execute_booking',
        {
          expectOutcome: 'executed',
          replyIncludes: [['cita quedó registrada'], ['Folio:']],
        },
      ),
    ]);
  }
  return conversations;
}

/* ------------------------------------------------------------------ */
/* Runner: POST firmado por turno + verificación de punta a punta      */
/* ------------------------------------------------------------------ */

interface CategoryMetrics {
  conversations: number;
  turns: number;
  failures: number;
  actions: Record<string, number>;
}
interface Summary {
  conversations: number;
  turns: number;
  minTurnsPerConversation: number;
  maxTurnsPerConversation: number;
  deepseekInterpreterCalls: number;
  zernioOutboundCalls: number;
  cognitiveTurnsInD1: number;
  deterministicBypassTurns: number;
  blockedFetchAttempts: string[];
  unknownClassifierTexts: string[];
  interpreterShapeViolations: string[];
  exactDuplicateConsecutiveReplies: number;
  genericAdminReplies: number;
  appointmentsReserved: number;
  pendingHolds: number;
  pausedConversations: number;
  notificationJobs: number;
  byCategory: Record<string, CategoryMetrics>;
  failures: string[];
}

const summary: Summary = {
  conversations: 0, turns: 0, minTurnsPerConversation: 0,
  maxTurnsPerConversation: 0, deepseekInterpreterCalls: 0,
  zernioOutboundCalls: 0, cognitiveTurnsInD1: 0,
  deterministicBypassTurns: 0, blockedFetchAttempts: [],
  unknownClassifierTexts: [], interpreterShapeViolations: [],
  exactDuplicateConsecutiveReplies: 0, genericAdminReplies: 0,
  appointmentsReserved: 0, pendingHolds: 0, pausedConversations: 0,
  notificationJobs: 0, byCategory: {}, failures: [],
};
const GENERIC_ADMIN_RE =
  /¿Quiere información de servicios, horarios o ubicación\?|¿Le ayudo con servicios, precios u horarios\?|Dígame si busca ubicación, horarios o información de servicios\./;

let lastPostMs = 0;
async function postTurn(
  world: World,
  conv: ConversationSpec,
  turnIndex: number,
  text: string,
  secret = WEBHOOK_SECRET,
): Promise<{ status: number; body: Record<string, unknown> }> {
  // Timestamps estrictamente crecientes: el historial se ordena por
  // created_at y un empate de milisegundo no debe revolver turnos.
  while (Date.now() <= lastPostMs) {
    await new Promise((r) => setTimeout(r, 1));
  }
  lastPostMs = Date.now();
  const mid = `mid.sintetico-${conv.id}-${turnIndex + 1}`;
  const payload = {
    id: `evt_sintetico_${conv.id}_${turnIndex + 1}`,
    event: 'message.received',
    timestamp: new Date().toISOString(),
    account: {
      accountId: ACCOUNT_ID, profileId: PROFILE_ID,
      platform: 'facebook', pageId: PAGE_ID,
    },
    profiles: [{ id: PROFILE_ID, externalId: SLUG }],
    conversation: {
      id: conv.zernioConversationId,
      platformConversationId: conv.psid,
      participantId: conv.psid,
    },
    message: {
      id: `msg_sintetico_${conv.id}_${turnIndex + 1}`,
      conversationId: conv.zernioConversationId,
      platformMessageId: mid,
      text,
      attachments: [],
      sender: { id: conv.psid },
      createdAt: new Date().toISOString(),
    },
  };
  const raw = JSON.stringify(payload);
  const signature = createHmac('sha256', secret).update(raw).digest('hex');
  const res = await webhooksRouter.request('/zernio/messenger', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Zernio-Signature': signature,
      'CF-Connecting-IP': conv.ip,
    },
    body: raw,
  }, world.env as never);
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body };
}

async function runConversation(world: World, conv: ConversationSpec): Promise<string[]> {
  const failures: string[] = [];
  const fail = (turnIndex: number, detail: string) =>
    failures.push(`${conv.id} turno ${turnIndex + 1}: ${detail}`);
  let previousReply: string | null = null;

  for (const [index, spec] of conv.turns.entries()) {
    const deepseekBefore = world.deepseekCalls;
    const zernioBefore = world.zernioCalls.length;
    const { status, body } = await postTurn(world, conv, index, spec.text);
    if (status !== 202 || body.queued !== true || body.replied !== true) {
      fail(index, `webhook status=${status} body=${JSON.stringify(body)}`);
      continue;
    }
    if (world.deepseekCalls - deepseekBefore !== 1) {
      fail(index, `llamadas al intérprete=${world.deepseekCalls - deepseekBefore} (esperado 1; ¿ruta determinista/legacy?)`);
    }
    if (world.zernioCalls.length - zernioBefore !== 1) {
      fail(index, `salidas Zernio=${world.zernioCalls.length - zernioBefore} (esperado 1)`);
      continue;
    }
    const sent = world.zernioCalls[world.zernioCalls.length - 1];
    if (sent.conversationId !== conv.zernioConversationId) {
      fail(index, `Zernio conversationId=${sent.conversationId}`);
    }
    if (sent.accountId !== ACCOUNT_ID) fail(index, `Zernio accountId=${String(sent.accountId)}`);
    if (sent.idempotencyKey !== `mid.sintetico-${conv.id}-${index + 1}`) {
      fail(index, `Zernio Idempotency-Key=${String(sent.idempotencyKey)}`);
    }
    if (!sent.text.trim()) fail(index, 'respuesta vacía por Zernio');
    if (previousReply !== null && sent.text === previousReply) {
      summary.exactDuplicateConsecutiveReplies += 1;
      fail(index, 'respuesta idéntica a la anterior');
    }
    if (GENERIC_ADMIN_RE.test(sent.text)) summary.genericAdminReplies += 1;
    for (const group of spec.replyIncludes ?? []) {
      if (!group.some((needle) => sent.text.includes(needle))) {
        fail(index, `respuesta sin ${JSON.stringify(group)}: ${sent.text.slice(0, 160)}`);
      }
    }
    for (const needle of spec.replyExcludes ?? []) {
      if (sent.text.includes(needle)) {
        fail(index, `respuesta insiste con ${JSON.stringify(needle)}: ${sent.text.slice(0, 160)}`);
      }
    }
    previousReply = sent.text;

    const conversation = world.db.one(
      `SELECT id FROM conversations WHERE tenant_id = ? AND channel = 'messenger' AND external_id = ?`,
      TENANT, conv.psid,
    );
    if (!conversation) { fail(index, 'sin conversación en D1'); continue; }
    const cogTurn = world.db.one(
      `SELECT intent, action, outcome FROM cognitive_turns
        WHERE tenant_id = ? AND conversation_id = ?
        ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      TENANT, conversation.id,
    );
    if (!cogTurn) {
      fail(index, 'sin fila en cognitive_turns (bypass determinista/legacy)');
    } else if (
      cogTurn.intent !== spec.expectIntent
      || cogTurn.action !== spec.expectAction
      || cogTurn.outcome !== spec.expectOutcome
    ) {
      fail(index, `cognitivo=${String(cogTurn.intent)}/${String(cogTurn.action)}/${String(cogTurn.outcome)} esperado=${spec.expectIntent}/${spec.expectAction}/${spec.expectOutcome}; respuesta=${sent.text.slice(0, 160)}`);
    }
    const outbound = world.db.one(
      `SELECT body, status, metadata_json FROM messages
        WHERE tenant_id = ? AND conversation_id = ? AND direction = 'outbound'
        ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      TENANT, conversation.id,
    );
    if (!outbound || outbound.body !== sent.text || outbound.status !== 'sent') {
      fail(index, 'saliente en D1 no coincide con lo enviado por Zernio');
    } else {
      const meta = JSON.parse(String(outbound.metadata_json)) as Record<string, unknown>;
      if (meta.transport !== 'zernio' || meta.delivery !== 'accepted_by_zernio') {
        fail(index, `metadata saliente=${JSON.stringify(meta)}`);
      }
    }
    const queueRow = world.db.one(
      `SELECT status FROM webhook_events
        WHERE tenant_id = ? AND external_event_id = ?`,
      TENANT, `mid.sintetico-${conv.id}-${index + 1}`,
    );
    if (queueRow?.status !== 'processed') {
      fail(index, `cola webhook_events status=${String(queueRow?.status)}`);
    }
    const metrics = summary.byCategory[conv.category];
    if (metrics && cogTurn) {
      const action = String(cogTurn.action);
      metrics.actions[action] = (metrics.actions[action] ?? 0) + 1;
    }
  }
  return failures;
}

/* ------------------------------------------------------------------ */
/* Suite                                                               */
/* ------------------------------------------------------------------ */

const CONVERSATIONS = buildConversations();
const CATEGORIES: Category[] = [
  'info_catalogo', 'rechazo', 'defer', 'confusion', 'frustracion', 'agendar',
];
let world: World;
const startedAt = Date.now();

beforeAll(() => {
  world = makeWorld();
  activeWorld = world;
  installFetchMock();
  summary.conversations = CONVERSATIONS.length;
  summary.turns = CONVERSATIONS.reduce((n, c) => n + c.turns.length, 0);
  summary.minTurnsPerConversation = Math.min(...CONVERSATIONS.map((c) => c.turns.length));
  summary.maxTurnsPerConversation = Math.max(...CONVERSATIONS.map((c) => c.turns.length));
  for (const category of CATEGORIES) {
    const convs = CONVERSATIONS.filter((c) => c.category === category);
    summary.byCategory[category] = {
      conversations: convs.length,
      turns: convs.reduce((n, c) => n + c.turns.length, 0),
      failures: 0,
      actions: {},
    };
  }
});
afterAll(() => {
  activeWorld = null;
  vi.unstubAllGlobals();
});

describe('webhook cognitivo sintético: controles de firma/cola', () => {
  it('firma mala 401 sin efectos; redelivery duplicada sin segunda respuesta', async () => {
    const control = makeWorld();
    activeWorld = control;
    try {
      const conv: ConversationSpec = {
        id: 'control-01', category: 'info_catalogo',
        psid: '900000000002001',
        zernioConversationId: 'conv_zernio_control_1',
        ip: '203.0.113.251',
        turns: [],
      };
      const bad = await postTurn(control, conv, 0, PRICES[0], 'secreto-malo-sintetico-123456');
      expect(bad.status).toBe(401);
      expect(control.deepseekCalls).toBe(0);
      expect(control.zernioCalls).toHaveLength(0);
      expect(control.db.count('conversations')).toBe(0);

      const good = await postTurn(control, conv, 0, PRICES[0]);
      expect(good.status).toBe(202);
      expect(good.body).toMatchObject({ queued: true, replied: true });
      const again = await postTurn(control, conv, 0, PRICES[0]);
      expect(again.status).toBe(202);
      expect(again.body).toMatchObject({ duplicate: true, replied: false });
      expect(control.deepseekCalls).toBe(1);
      expect(control.zernioCalls).toHaveLength(1);
      expect(control.db.count('cognitive_turns')).toBe(1);
      expect(control.blockedFetch).toEqual([]);
    } finally {
      activeWorld = world;
    }
  }, 60_000);
});

describe('webhook cognitivo sintético: 120 conversaciones multiturno', () => {
  for (const category of CATEGORIES) {
    it(`${category}: ${PER_CATEGORY} conversaciones por el flujo real`, async () => {
      const failures: string[] = [];
      for (const conv of CONVERSATIONS.filter((c) => c.category === category)) {
        failures.push(...await runConversation(world, conv));
      }
      summary.byCategory[category].failures = failures.length;
      summary.failures.push(...failures);
      expect(failures, failures.slice(0, 20).join('\n')).toEqual([]);
    }, 120_000);
  }

  it('métricas e invariantes globales (impresas)', () => {
    summary.deepseekInterpreterCalls = world.deepseekCalls;
    summary.zernioOutboundCalls = world.zernioCalls.length;
    summary.cognitiveTurnsInD1 = world.db.count('cognitive_turns');
    summary.deterministicBypassTurns = summary.turns - summary.cognitiveTurnsInD1;
    summary.blockedFetchAttempts = world.blockedFetch;
    summary.unknownClassifierTexts = world.unknownTexts;
    summary.interpreterShapeViolations = world.interpreterShapeViolations;
    summary.appointmentsReserved = world.db.count(
      'appointments', `WHERE tenant_id = '${TENANT}' AND status IN ('reserved', 'confirmed')`,
    );
    summary.pendingHolds = world.db.count(
      'appointments', `WHERE tenant_id = '${TENANT}' AND status = 'pending'`,
    );
    summary.pausedConversations = world.db.count(
      'conversations', `WHERE tenant_id = '${TENANT}' AND ai_paused = 1`,
    );
    summary.notificationJobs = world.db.count('notification_jobs');

    console.log(
      `[cognitive-webhook-synthetic] ${JSON.stringify(
        { ...summary, durationMs: Date.now() - startedAt }, null, 2,
      )}`,
    );

    expect(summary.conversations).toBeGreaterThanOrEqual(100);
    expect(summary.minTurnsPerConversation).toBeGreaterThanOrEqual(4);
    // Cada turno entró al intérprete cognitivo y salió una vez por Zernio:
    // cero bypass determinista/legacy y cero red fuera de la allowlist.
    expect(summary.deepseekInterpreterCalls).toBe(summary.turns);
    expect(summary.zernioOutboundCalls).toBe(summary.turns);
    expect(summary.cognitiveTurnsInD1).toBe(summary.turns);
    expect(summary.deterministicBypassTurns).toBe(0);
    expect(summary.blockedFetchAttempts).toEqual([]);
    expect(summary.unknownClassifierTexts).toEqual([]);
    expect(summary.interpreterShapeViolations).toEqual([]);
    expect(summary.exactDuplicateConsecutiveReplies).toBe(0);
    expect(summary.failures).toEqual([]);
    // D1: una conversación/memoria por paciente sintética, mapeo Zernio
    // completo, citas solo de la categoría agendar y pausa solo por
    // frustración escalada.
    expect(world.db.count('conversations')).toBe(summary.conversations);
    expect(world.db.count('cognitive_conversations')).toBe(summary.conversations);
    expect(world.db.count('provider_identities')).toBe(summary.conversations);
    expect(world.db.count('messages', `WHERE direction = 'inbound'`)).toBe(summary.turns);
    expect(world.db.count('messages', `WHERE direction = 'outbound' AND status = 'sent'`))
      .toBe(summary.turns);
    expect(summary.appointmentsReserved).toBe(PER_CATEGORY);
    expect(summary.pendingHolds).toBe(0);
    expect(summary.pausedConversations).toBe(PER_CATEGORY);
    expect(summary.notificationJobs).toBe(0);
    // Brecha suave contada: horario/ubicación sin dato confirmado en
    // adminAnswer responden genérico (máx. 1 por conv. de info).
    expect(summary.genericAdminReplies).toBeLessThanOrEqual(PER_CATEGORY);
  }, 60_000);
});
