/**
 * QA cron cada 5 min — auditoría de cierre de worker/integrations/cron.ts.
 * Sin red real (fetch mockeado), sin D1 real (fake por forma de SQL),
 * sin secretos reales (valores falsos obvios) y sin datos de pacientes
 * (correo/PSID de ejemplo). Verifica:
 * - demo explícito o señales contradictorias => cero salidas externas
 *   (Messenger/Resend test_logged, Google omitido sin ni consultar D1,
 *   DeepSeek ni se importa en el cron);
 * - claim atómico, reintento con backoff y aislamiento por job;
 * - sync Google solo si configurado y con filas 'connected' con tokens;
 * - independencia de ramas notificaciones/Google y logs saneados
 *   (solo conteos / nombre de error validado, nunca PII ni secretos);
 * - processDueNotificationJobs exportado y acotado por cita para el
 *   despacho inmediato vía waitUntil (sin sync Google);
 * - despacho inmediato ya cableado en admin, DeepSeek, la reserva
 *   pública y manage público cancelar/reagendar (pin positivo; donde
 *   aplica pasan BookingOptions.notificationJobFilter pre-batch, así
 *   el aviso apagado ni nace pending; reagendado manage no-op no
 *   re-despacha y si la pre-lectura de la cita falla, cancelar va sin
 *   filtro ni despacho y reagendar sin filtro, con el cron de red);
 *   todo despacho pasa por el procesador, cuyas guardas de demo/cero
 *   salidas se verifican arriba; el cron sigue siendo la red;
 * - prioridad del lote cancelación > confirmación/reagendado >
 *   recordatorio en el ORDER BY del procesador.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  processDueNotificationJobs,
  processNotificationJobs,
  syncAllGoogleBusySlots,
} from '../worker/integrations/cron';
import { dedupeJobs } from '../worker/integrations/templates';
import type { IntegrationEnv } from '../worker/integrations/types';

const read = (rel: string): string =>
  readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const EMAIL = 'paciente@correo.mx';
const PSID = '123456789012345';
const SECRETS = [
  'token-falso-messenger',
  'clave-falsa-resend',
  'clave-falsa-deepseek',
  'secreto-falso-google',
  'clave-cifrado-falsa-0123456789abcdef',
];

type Row = Record<string, unknown>;

const iso = (msFromNow: number): string =>
  new Date(Date.now() + msFromNow).toISOString();
const STARTS = (): string => iso(48 * 3600_000);

function makeJob(extra: Row = {}): Row {
  return {
    id: 'job-email',
    tenant_id: 'tenant-1',
    appointment_id: 'appt-1',
    patient_id: 'pat-1',
    template_key: 'appointment_confirmation',
    channel: 'email',
    recipient: EMAIL,
    payload_json: JSON.stringify({ kind: 'confirmation', startsAt: STARTS() }),
    scheduled_at: iso(-60_000),
    status: 'pending',
    attempts: 0,
    max_attempts: 3,
    idempotency_key: `key-${String(extra.id ?? 'job-email')}`,
    locked_at: null,
    ...extra,
  };
}

const messengerJob = (): Row =>
  makeJob({ id: 'job-messenger', channel: 'messenger', recipient: PSID });

interface FakeCfg {
  jobs?: Row[];
  googleRows?: Row[];
  googleReadError?: Error;
  googleConnRow?: Row | null;
  claimChanges?: Record<string, number>;
  templateThrowsOnce?: boolean;
}

/** D1 falso: responde por forma de SQL y captura llamadas/logs/finishes. */
function makeDb(cfg: FakeCfg = {}) {
  const calls: { sql: string; binds: unknown[] }[] = [];
  const logs: unknown[][] = [];
  const finishes: unknown[][] = [];
  let templateThrew = false;
  const db = {
    prepare(sql: string) {
      let binds: unknown[] = [];
      const stmt = {
        bind(...b: unknown[]) {
          binds = b;
          return stmt;
        },
        async first() {
          calls.push({ sql, binds });
          if (sql.includes('FROM notification_templates')) {
            if (cfg.templateThrowsOnce && !templateThrew) {
              templateThrew = true;
              const err = new Error(`DB caída ${EMAIL} ${SECRETS[1]}`);
              err.name = `Error ${EMAIL}`;
              throw err;
            }
            return null; // plantilla default
          }
          if (sql.includes('AS tenant_slug')) {
            return {
              status: 'confirmed',
              starts_at: STARTS(),
              notify_channel: 'both',
              consent_given: 1,
              patient_id: 'pat-1',
              patient_email: EMAIL,
              patient_psid: PSID,
            };
          }
          if (sql.includes('FROM consents')) return null;
          if (sql.includes('FROM tenants')) {
            return { slug: 'clinica-1', timezone: 'America/Mexico_City' };
          }
          if (sql.includes('SELECT a.code')) {
            return {
              code: 'PM-ABC123',
              starts_at: STARTS(),
              service_name: 'Chequeo',
              clinic_name: 'Consultorio Ejemplo',
              clinic_address: 'Plaza Ejemplo 20',
              clinic_phone: '462 000 0000',
              clinic_email: 'contacto@clinica.example',
              doctor_name: 'Dra. Ejemplo',
              patient_name: 'Ana Ejemplo',
            };
          }
          if (sql.includes('FROM messages')) return sql.includes("m.direction = 'outbound'") ? null : { at: iso(-3600_000) };
          if (sql.includes('FROM notification_logs')) return null;
          if (sql.includes('SELECT calendar_id')) return cfg.googleConnRow ?? null;
          return null;
        },
        async all() {
          calls.push({ sql, binds });
          if (sql.includes('FROM google_calendar_connections')) {
            if (cfg.googleReadError) throw cfg.googleReadError;
            return { results: cfg.googleRows ?? [] };
          }
          if (sql.includes("channel = 'email'") && sql.includes('payload_json')) {
            return { results: [] }; // sin hermano de correo (fallback)
          }
          if (sql.includes('FROM notification_jobs')) {
            return { results: cfg.jobs ?? [makeJob(), messengerJob()] };
          }
          return { results: [] };
        },
        async run() {
          calls.push({ sql, binds });
          if (sql.includes('INSERT INTO notification_logs')) logs.push(binds);
          if (sql.includes('SET status = ?')) finishes.push(binds);
          if (sql.includes("status = 'processing'")) {
            const changes = cfg.claimChanges?.[String(binds[2])] ?? 1;
            return { meta: { changes } };
          }
          return { meta: { changes: 0 } };
        },
      };
      return stmt;
    },
    async batch() {
      return [];
    },
  };
  return { db: db as unknown as D1Database, calls, logs, finishes };
}

/** Todas las credenciales (falsas) presentes: ni así sale nada en demo. */
const allCreds = (db: D1Database, extra: Partial<IntegrationEnv> = {}): IntegrationEnv => ({
  DB: db,
  APP_ENV: 'production',
  DEMO_MODE: 'false',
  APP_BASE_URL: 'https://clinica.example',
  META_PAGE_ACCESS_TOKEN: SECRETS[0],
  RESEND_API_KEY: SECRETS[1],
  RESEND_FROM_EMAIL: 'Consultorio Ejemplo <citas@clinica.example>',
  DEEPSEEK_API_KEY: SECRETS[2],
  GOOGLE_CLIENT_ID: 'cliente-falso-google',
  GOOGLE_CLIENT_SECRET: SECRETS[3],
  GOOGLE_REDIRECT_URI: 'https://clinica.example/api/admin/google/callback',
  TOKEN_ENCRYPTION_KEY: SECRETS[4],
  ...extra,
});

function mockFetch(impl?: (...args: unknown[]) => Promise<unknown>) {
  const fetchMock = vi.fn(
    impl ??
      (async (..._args: unknown[]) => ({
        ok: true,
        status: 200,
        json: async () => ({ id: 'msg-1', message_id: 'mid-1' }),
      })),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function captureConsole() {
  const lines: string[] = [];
  const push = (...args: unknown[]) => lines.push(args.map(String).join(' '));
  vi.spyOn(console, 'log').mockImplementation(push);
  vi.spyOn(console, 'error').mockImplementation(push);
  return lines;
}

function expectLogsClean(lines: string[]) {
  const joined = lines.join('\n');
  for (const marker of [EMAIL, PSID, ...SECRETS]) {
    expect(joined).not.toContain(marker);
  }
}

const googleQueries = (calls: { sql: string }[]) =>
  calls.filter((c) => c.sql.includes('FROM google_calendar_connections'));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('cron */5: cableado', () => {
  it('wrangler programa */5 y scheduled despacha processNotificationJobs en waitUntil', () => {
    expect(read('wrangler.jsonc')).toContain('"*/5 * * * *"');
    const index = read('worker/index.ts');
    expect(index).toContain("from './integrations/cron'");
    expect(index).toMatch(/scheduled[\s\S]*ctx\.waitUntil\([\s\S]*processNotificationJobs\(env\)/);
  });

  it('el cron no importa DeepSeek ni WhatsApp: solo Messenger/Resend vía notificaciones + Google', () => {
    const cron = read('worker/integrations/cron.ts');
    expect(cron).not.toMatch(/from '\.\/deepseek'|whatsapp/i);
    expect(cron).toContain('export async function processDueNotificationJobs');
    expect(cron).toContain('export async function processNotificationJobs');
  });
});

describe('cron: cero salidas externas en demo / contradicción', () => {
  it('demo explícito con TODAS las credenciales: test_logged, cero fetch, Google ni se consulta', async () => {
    const fetchMock = mockFetch();
    const lines = captureConsole();
    const { db, calls, logs } = makeDb({
      googleRows: [{ tenant_id: 'tenant-1', doctor_id: 'doc-1' }],
    });
    const summary = await processNotificationJobs(
      allCreds(db, { APP_ENV: 'demo', DEMO_MODE: 'true' }),
    );
    expect(summary).toMatchObject({ processed: 2, sent: 0, testLogged: 2 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(googleQueries(calls)).toHaveLength(0);
    // Log de DB honesto: status demo, sent_at NULL, nunca 'sent'.
    for (const log of logs) {
      expect(log[9]).toBe('demo');
      expect(log[11]).toBeNull();
    }
    expectLogsClean(lines);
  });

  it.each([
    ['DEMO_MODE=true + APP_ENV=production', { APP_ENV: 'production', DEMO_MODE: 'true' }],
    ['APP_ENV=demo + DEMO_MODE=false', { APP_ENV: 'demo', DEMO_MODE: 'false' }],
  ])('señales contradictorias (%s): fail-closed, cero fetch, Google omitido', async (_label, signals) => {
    const fetchMock = mockFetch();
    const lines = captureConsole();
    const { db, calls } = makeDb({
      googleRows: [{ tenant_id: 'tenant-1', doctor_id: 'doc-1' }],
    });
    const summary = await processNotificationJobs(allCreds(db, signals));
    expect(summary).toMatchObject({ processed: 2, sent: 0, testLogged: 2 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(googleQueries(calls)).toHaveLength(0);
    expect(lines.join('\n')).toContain('sync Google omitido');
    expectLogsClean(lines);
  });

  it('producción sin credenciales (Resend sin clave/dominio, DeepSeek sin clave, sin token Messenger ni Google): test_logged, cero fetch', async () => {
    const fetchMock = mockFetch();
    const lines = captureConsole();
    const { db, calls } = makeDb();
    const summary = await processNotificationJobs({
      DB: db,
      APP_ENV: 'production',
      DEMO_MODE: 'false',
      APP_BASE_URL: 'https://clinica.example',
      // Sin RESEND_API_KEY/RESEND_FROM_EMAIL, sin DEEPSEEK_API_KEY,
      // sin META_PAGE_ACCESS_TOKEN y sin credenciales Google.
    });
    expect(summary).toMatchObject({ processed: 2, sent: 0, testLogged: 2 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(googleQueries(calls)).toHaveLength(0);
    expectLogsClean(lines);
  });
});

describe('cron: claim, reintentos y aislamiento por job', () => {
  it('claim perdido (otro proceso lo tomó): ese job no se procesa ni se envía; el otro sí', async () => {
    const fetchMock = mockFetch();
    captureConsole();
    const { db } = makeDb({
      jobs: [makeJob({ id: 'job-1' }), makeJob({ id: 'job-2' })],
      claimChanges: { 'job-1': 0 },
    });
    const summary = await processNotificationJobs(allCreds(db));
    expect(summary).toMatchObject({ processed: 1, sent: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://api.resend.com/emails');
  });

  it('fallo transitorio: reintento con backoff rápido ~1 min y el resto del lote sigue', async () => {
    let n = 0;
    const fetchMock = mockFetch(async () => {
      n++;
      return n === 1
        ? { ok: false, status: 500, json: async () => ({ message: 'fallo temporal' }) }
        : { ok: true, status: 200, json: async () => ({ id: 'msg-2' }) };
    });
    const lines = captureConsole();
    const { db, finishes } = makeDb({
      jobs: [makeJob({ id: 'job-1' }), makeJob({ id: 'job-2' })],
    });
    const before = Date.now();
    const summary = await processNotificationJobs(allCreds(db));
    expect(summary).toMatchObject({ processed: 2, sent: 1, retried: 1, failed: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // finish del reintento: [status, attempts, scheduled_at, lastError, ...]
    const retry = finishes.find((f) => f[0] === 'pending');
    expect(retry).toBeDefined();
    expect(retry?.[1]).toBe(1);
    const retryAt = new Date(String(retry?.[2])).getTime();
    expect(retryAt).toBeGreaterThan(before);
    expect(retryAt).toBeLessThan(before + 2 * 60_000);
    expectLogsClean(lines);
  });

  it('job veneno (plantilla/DB truena con PII en el error): se reintenta solo, el lote sigue y el log no filtra', async () => {
    const fetchMock = mockFetch();
    const lines = captureConsole();
    const { db } = makeDb({
      jobs: [makeJob({ id: 'job-1' }), makeJob({ id: 'job-2' })],
      templateThrowsOnce: true,
    });
    const summary = await processNotificationJobs(allCreds(db));
    expect(summary).toMatchObject({ processed: 2, sent: 1, retried: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expectLogsClean(lines);
  });
});

describe('cron: sync Google solo conectado y no demo', () => {
  it('sin credenciales Google: no consulta conexiones ni sale a la red', async () => {
    const fetchMock = mockFetch();
    captureConsole();
    const { db, calls } = makeDb();
    const result = await syncAllGoogleBusySlots({
      DB: db,
      APP_ENV: 'production',
      DEMO_MODE: 'false',
    });
    expect(result).toEqual({ synced: 0, skipped: 0 });
    expect(calls).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('configurado: solo filas connected con tokens; sin conexión usable se omite sin fetch y una doctora no tumba a la otra', async () => {
    const fetchMock = mockFetch();
    const lines = captureConsole();
    const { db, calls } = makeDb({
      googleRows: [
        { tenant_id: 'tenant-1', doctor_id: 'doc-1' },
        { tenant_id: 'tenant-1', doctor_id: 'doc-2' },
      ],
      // Fila connected pero tokens indescifrables: loadConnection la
      // descarta (no_connection) sin salir a Google.
      googleConnRow: {
        calendar_id: 'primary',
        encrypted_tokens: 'basura-no-descifrable',
        status: 'connected',
      },
    });
    const result = await syncAllGoogleBusySlots(allCreds(db));
    expect(result).toEqual({ synced: 0, skipped: 2 });
    const [listQuery] = googleQueries(calls);
    expect(listQuery.sql).toContain("status = 'connected'");
    expect(listQuery.sql).toContain('encrypted_tokens IS NOT NULL');
    // Ambas doctoras se intentaron (una no dejó sin procesar a la otra).
    expect(
      calls.filter((c) => c.sql.includes('SELECT calendar_id')),
    ).toHaveLength(2);
    expect(fetchMock).not.toHaveBeenCalled();
    expectLogsClean(lines);
  });

  it('demo/contradicción directo en syncAll: ni una consulta a D1', async () => {
    const fetchMock = mockFetch();
    captureConsole();
    for (const signals of [
      { APP_ENV: 'demo', DEMO_MODE: 'true' },
      { APP_ENV: 'production', DEMO_MODE: 'true' },
    ]) {
      const { db, calls } = makeDb({
        googleRows: [{ tenant_id: 'tenant-1', doctor_id: 'doc-1' }],
      });
      expect(await syncAllGoogleBusySlots(allCreds(db, signals))).toEqual({
        synced: 0,
        skipped: 0,
      });
      expect(calls).toHaveLength(0);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('cron: independencia de ramas y logs saneados', () => {
  it('si leer conexiones Google truena con PII/secreto, las notificaciones igual se procesan y el log sale saneado', async () => {
    const fetchMock = mockFetch();
    const lines = captureConsole();
    const err = new Error(`D1 caída ${EMAIL} ${SECRETS[3]}`);
    err.name = `Error ${EMAIL} ${SECRETS[3]}`;
    const { db } = makeDb({ jobs: [makeJob()], googleReadError: err });
    // Sin credenciales de envío: test_logged; Google sí configurado.
    const summary = await processNotificationJobs(
      allCreds(db, { META_PAGE_ACCESS_TOKEN: undefined, RESEND_API_KEY: undefined }),
    );
    expect(summary).toMatchObject({ processed: 1, testLogged: 1, sent: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(lines.join('\n')).toContain('UnknownError');
    expectLogsClean(lines);
  });

  it('fila nula en el lote ya no truena el procesador: resumen en ceros y el sync Google igual corre', async () => {
    const fetchMock = mockFetch();
    const lines = captureConsole();
    const { db, calls } = makeDb({
      // Fila nula (D1 real no devuelve filas nulas): el procesador la
      // filtra antes de dedupeJobs y dedupeJobs también es robusta si
      // se le llama directo (ver describe siguiente), así que ya NO
      // sirve para forzar un throw del procesador como antes. Lo que
      // se verifica ahora: no truena, no procesa ni envía nada, no se
      // loguea fallo del procesador y la rama Google corre igual.
      jobs: [null as unknown as Row],
      googleRows: [],
    });
    const summary = await processNotificationJobs(allCreds(db));
    expect(summary).toMatchObject({
      processed: 0,
      sent: 0,
      testLogged: 0,
      failed: 0,
      retried: 0,
      duplicates: 0,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(lines.join('\n')).not.toContain('procesar notificaciones falló');
    expect(googleQueries(calls)).toHaveLength(1);
    expectLogsClean(lines);
  });
});

describe('dedupeJobs directo: filas null/corruptas no truenan', () => {
  it('[null] y demás filas corruptas se descartan; válidos y duplicados se resuelven igual', () => {
    const valido = { id: 'job-1', idempotency_key: 'clave-1' };
    const duplicado = { id: 'job-2', idempotency_key: 'clave-1' };
    const sinClave = { id: 'job-3', idempotency_key: null };
    const jobs = [
      null,
      undefined,
      'basura',
      42,
      ['no-es-fila'],
      valido,
      duplicado,
      sinClave,
      null,
    ] as unknown as (typeof valido)[];
    const { kept, duplicates } = dedupeJobs(jobs);
    // Las corruptas no van ni a kept ni a duplicates (aguas abajo se
    // lee job.id en ambas listas); el resto conserva la semántica.
    expect(kept).toEqual([valido, sinClave]);
    expect(duplicates).toEqual([duplicado]);
    expect(dedupeJobs([null] as unknown as (typeof valido)[])).toEqual({
      kept: [],
      duplicates: [],
    });
  });

  it('clave corrupta (no-string/vacía) no bloquea el fallback ni crea colisiones falsas', () => {
    const jobs = [
      // idempotency_key corrupta: manda dedupe_key utilizable.
      { id: 'job-1', idempotency_key: 123, dedupe_key: 'clave-x' },
      { id: 'job-2', idempotency_key: '', dedupeKey: 'clave-x' },
      // Sin ninguna clave string utilizable: pasa siempre, y dos filas
      // así no colisionan entre sí por compartir el mismo valor corrupto.
      { id: 'job-3', idempotency_key: { corrupta: true } },
      { id: 'job-4', idempotency_key: { corrupta: true } },
    ] as unknown as { id: string; idempotency_key: string }[];
    const { kept, duplicates } = dedupeJobs(jobs);
    expect(kept.map((j) => j.id)).toEqual(['job-1', 'job-3', 'job-4']);
    expect(duplicates.map((j) => j.id)).toEqual(['job-2']);
  });
});

describe('processDueNotificationJobs: despacho inmediato', () => {
  it('acota por appointmentId y NO sincroniza Google aunque esté configurado/conectado', async () => {
    const fetchMock = mockFetch();
    const lines = captureConsole();
    const { db, calls } = makeDb({
      jobs: [makeJob({ appointment_id: 'appt-9' })],
      googleRows: [{ tenant_id: 'tenant-1', doctor_id: 'doc-1' }],
    });
    const summary = await processDueNotificationJobs(allCreds(db), {
      appointmentId: 'appt-9',
    });
    expect(summary).toMatchObject({ processed: 1, sent: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const jobsQuery = calls.find(
      (c) => c.sql.includes('FROM notification_jobs') && c.sql.includes('LIMIT 50'),
    );
    // Tres binds del alcance acotado: (? IS NULL OR appointment_id = ?
    // OR aviso waitlist_available cuyo releasedAppointmentId es esta
    // cita). El tercer bind NO amplía a otros jobs: la rama por
    // payload va limitada a template_key='waitlist_available' (su
    // appointment_id va NULL a propósito), para que el aviso de
    // espacio liberado salga en el despacho inmediato y no al cron.
    expect(jobsQuery?.binds.slice(1)).toEqual(['appt-9', 'appt-9', 'appt-9']);
    expect(jobsQuery?.sql).toContain("template_key = 'waitlist_available'");
    expect(jobsQuery?.sql).toContain('releasedAppointmentId');
    expect(googleQueries(calls)).toHaveLength(0);
    // El resumen logueado son solo conteos.
    expect(lines.join('\n')).toContain('[notifications] resumen:');
    expectLogsClean(lines);
  });
});

describe('despacho inmediato cableado (confirmación en código, sin tocar rutas)', () => {
  it('admin YA despacha vía waitUntil y DeepSeek YA despacha esperado en la tool, ambos acotados por cita', () => {
    const admin = read('worker/routes/admin.ts');
    expect(admin).toContain('processDueNotificationJobs');
    expect(admin).toContain('c.executionCtx.waitUntil');
    expect(admin).toContain('fireDueNotifications(c, id)');

    // La recepcionista ya lee settings.automations y despacha tras
    // crear/cancelar/reagendar; sin ExecutionContext en el webhook lo
    // espera dentro de la tool (dispatchDueAppointmentNotifications).
    const deepseek = read('worker/integrations/deepseek.ts');
    expect(deepseek).toContain('processDueNotificationJobs');
    expect(deepseek).toContain('dispatchDueAppointmentNotifications');
    expect(deepseek).toContain('await dispatchDueAppointmentNotifications(');
    expect(deepseek).toContain('fn(env, { appointmentId })');
    // DeepSeek ya adoptó el filtro pre-batch al crear: el aviso
    // apagado ni nace pending (sin la antigua carrera de pre-filtro).
    expect(deepseek).toContain('notificationJobFilter: (job) =>');
    expect(deepseek).toContain(
      'automationAllowsNotification(automations, job.kind, job.channel)',
    );

    // La guarda que importa es que todo despacho pase por
    // processDueNotificationJobs y herede las guardas del
    // procesador: demo/contradicción = test_logged con cero fetch,
    // verificado en los describe de arriba, y el cron */15 sigue
    // siendo la red para cualquier mutación sin despacho.
  });

  it('reserva y manage públicos YA filtran pre-batch (notificationJobFilter) y despachan de inmediato', () => {
    const pub = read('worker/routes/public.ts');
    // Pre-filtro antes del batch: el aviso apagado ni nace pending,
    // así el cron no puede reclamarlo entre commit y despacho.
    expect(pub).toContain('notificationJobFilter');
    expect(pub).toContain('automationAllowsPublicNotification(automations, job.kind, job.channel)');
    expect(pub).toContain('processDueNotificationJobs');
    expect(pub).toContain('fireDueNotifications(c, created.appointment.id)');
    // Manage cancelar/reagendar: snapshot de automations del tenant
    // de la cita (pre-lectura) + filtro pre-batch en ambas mutaciones
    // y despacho inmediato acotado; reagendado no-op no re-despacha.
    // Si la pre-lectura falla (ref nulo), cancelar va sin filtro ni
    // despacho (`if (ref)`) y reagendar sin filtro: cron de red.
    expect(pub).toContain('resolveManageAppointment');
    expect(pub.match(/manageMutationOptions\(c, ref\)/g)?.length).toBeGreaterThanOrEqual(2);
    expect(pub).toContain('if (ref) fireDueNotifications(c, ref.id)');
    expect(pub).toContain('if (!isNoOp) fireDueNotifications(c, result.appointment.id)');
  });

  it('prioridad del lote: cancelación > confirmación/reagendado > recordatorio en el ORDER BY', async () => {
    mockFetch();
    captureConsole();
    const { db, calls } = makeDb({ jobs: [makeJob()] });
    await processDueNotificationJobs(allCreds(db), { appointmentId: 'appt-1' });
    const jobsQuery = calls.find(
      (c) => c.sql.includes('FROM notification_jobs') && c.sql.includes('LIMIT 50'),
    );
    expect(jobsQuery).toBeDefined();
    const sql = jobsQuery?.sql ?? '';
    const cancelled = sql.indexOf("'appointment_cancelled' THEN 0");
    const confirmation = sql.indexOf("'appointment_confirmation' THEN 1");
    const rescheduled = sql.indexOf("'appointment_rescheduled' THEN 1");
    const reminder = sql.indexOf("'appointment_reminder' THEN 2");
    expect(cancelled).toBeGreaterThanOrEqual(0);
    expect(confirmation).toBeGreaterThan(cancelled);
    expect(rescheduled).toBeGreaterThan(cancelled);
    expect(reminder).toBeGreaterThan(confirmation);
    expect(reminder).toBeGreaterThan(rescheduled);
  });
  it('watchdog: fallo se loguea saneado, nunca silencio ni error crudo', () => {
    const cron = read('worker/integrations/cron.ts');
    expect(cron).toContain("console.error('[cron] watchdog Inés falló:', safeErrorName(err))");
    expect(cron).not.toContain('processConversationWatchdog(env).then((w)=>');
    expect(cron).not.toMatch(/watchdog[^\n]*\.catch\(\(\) ?=> ?undefined\)/);
  });
});
