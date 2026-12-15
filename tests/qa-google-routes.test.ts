/**
 * QA rutas Google Calendar (REVIEW-GOOGLE): status/connect/callback/
 * disconnect/sync montadas como las montará el coordinador
 * (/api/admin/google, con requireSameOrigin antes).
 * Sin red (fetch mockeado) y sin datos reales: usuarios/doctoras demo.
 */
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { requireSameOrigin } from '../worker/auth/middleware';
import { hashSessionToken } from '../worker/auth/session';
import {
  connectGoogleCalendar,
  createGoogleOAuthState,
  decryptToken,
  disconnectGoogleCalendar,
  encryptToken,
  getGoogleAuthUrl,
  isGoogleConfigured,
  syncAppointment,
  syncBusySlots,
  verifyGoogleOAuthState,
} from '../worker/integrations/google-calendar';
import { __clearMemoryRateLimits } from '../worker/lib/ratelimit';
import type { AppEnv, Env } from '../worker/lib/types';
import { googleRouter } from '../worker/routes/google';

const HOST = 'https://clinica.example';
const CLIENT_SECRET = 'client-secret-de-prueba-no-filtrar';
const TOKEN_KEY = 'clave-de-cifrado-de-prueba-32-caracteres!!';
const ACCESS_TOKEN = 'access-token-secreto-no-filtrar';
const REFRESH_TOKEN = 'refresh-token-secreto-no-filtrar';
const ERROR_DESCRIPTION = 'descripcion-google-secreta-no-filtrar';

type Row = Record<string, unknown>;

/** D1 falso estatal: solo las consultas de google.ts + adaptador Google. */
class FakeD1 {
  tenants: Row[] = [];
  users: Row[] = [];
  sessions = new Map<string, Row>(); // token_hash -> fila
  doctors: Row[] = [];
  connections = new Map<string, Row>(); // tenant:doctor -> fila
  busy: Row[] = [];
  appointments: Row[] = [];
  auditLog: Row[] = [];
  rateLimits = new Map<string, Row>();
  integrations = new Map<string, Row>();

  prepare(sql: string) {
    const db = this;
    const stmt = {
      sql,
      binds: [] as unknown[],
      bind(...args: unknown[]) {
        stmt.binds = args;
        return stmt;
      },
      async first<T>(): Promise<T | null> {
        return db.first(sql, stmt.binds) as T | null;
      },
      async all<T>(): Promise<{ results: T[] }> {
        return { results: db.all(sql, stmt.binds) as T[] };
      },
      async run(): Promise<{ success: true; meta: { changes: number } }> {
        const changes = db.run(sql, stmt.binds);
        return { success: true, meta: { changes } };
      },
    };
    return stmt;
  }

  async batch(
    stmts: { run: () => Promise<{ meta: { changes: number } }> }[],
  ): Promise<{ meta: { changes: number } }[]> {
    const results: { meta: { changes: number } }[] = [];
    for (const stmt of stmts) results.push(await stmt.run());
    return results;
  }

  private first(sql: string, args: unknown[]): Row | null {
    if (sql.includes('FROM tenants')) {
      // tenantScope (superadmin): el ?tenantId= debe existir de verdad.
      return this.tenants.find((t) => t.id === args[0]) ?? null;
    }
    if (sql.includes('FROM sessions')) {
      const session = this.sessions.get(String(args[0]));
      if (!session) return null;
      const user = this.users.find((u) => u.id === session.user_id);
      if (!user) return null;
      return {
        ...user,
        __session_expires_at: session.expires_at,
        __session_revoked_at: session.revoked_at ?? null,
      };
    }
    if (sql.includes('INSERT INTO rate_limits')) {
      const [key, now, , , cutoff] = args.map(String);
      const existing = this.rateLimits.get(key);
      if (!existing || String(existing.window_start) <= cutoff) {
        this.rateLimits.set(key, { key, count: 1, window_start: now });
      } else {
        existing.count = Number(existing.count) + 1;
      }
      const row = this.rateLimits.get(key)!;
      return { count: row.count, window_start: row.window_start };
    }
    if (sql.includes('COUNT(*)') && sql.includes('google_calendar_connections')) {
      const n = [...this.connections.values()].filter(
        (r) => r.tenant_id === args[0] && r.status === 'connected' && r.encrypted_tokens,
      ).length;
      return { n };
    }
    if (sql.includes('FROM google_calendar_connections')) {
      // Copia como en D1 real: quien leyó un snapshot no ve mutaciones
      // posteriores de la fila (carreras refresh/reconexión).
      const row = this.connections.get(`${args[0]}:${args[1]}`);
      return row
        ? { ...row, has_tokens: row.encrypted_tokens ? 1 : 0 }
        : null;
    }
    if (sql.includes('FROM doctors')) {
      return (
        this.doctors.find((d) => d.id === args[0] && d.tenant_id === args[1]) ?? null
      );
    }
    if (sql.includes('FROM settings')) return null;
    if (sql.includes('COUNT(*)') && sql.includes('FROM appointments')) {
      // Espejos pendientes de getGoogleCalendarHealth: binds tenant,
      // doctor, desde, estados activos..., hasPrevious.
      const [tenantId, doctorId, from, ...rest] = args;
      const hasPrevious = rest[rest.length - 1] === 1;
      const statuses = rest.slice(0, -1).map(String);
      const n = this.appointments.filter(
        (a) =>
          a.tenant_id === tenantId &&
          a.doctor_id === doctorId &&
          String(a.starts_at) >= String(from) &&
          ((statuses.includes(String(a.status)) &&
            (a.google_event_id == null || hasPrevious)) ||
            (a.status === 'cancelled' && a.google_event_id != null)),
      ).length;
      return { n };
    }
    if (sql.includes('FROM appointments')) {
      return this.appointments.find((a) => a.id === args[0]) ?? null;
    }
    if (sql.includes('FROM patients')) {
      return {
        full_name: 'Ana María López García',
        phone: '4771234567',
        email: 'ana@example.com',
        messenger_psid: 'psid-ana',
      };
    }
    if (sql.includes('FROM services')) return { name: 'Chequeo ginecológico completo' };
    throw new Error(`FakeD1.first sin soporte: ${sql}`);
  }

  private all(sql: string, args: unknown[]): Row[] {
    if (sql.includes('LEFT JOIN google_calendar_connections')) {
      const [tenantId, userId] = args;
      return this.doctors
        .filter((d) => d.tenant_id === tenantId && (userId === undefined || d.user_id === userId))
        .map((d) => {
          const conn = this.connections.get(`${d.tenant_id}:${d.id}`);
          return {
            ...d,
            conn_calendar_id: conn?.calendar_id ?? null,
            conn_encrypted_tokens: conn?.encrypted_tokens ?? null,
            conn_status: conn?.status ?? null,
            conn_last_sync_at: conn?.last_sync_at ?? null,
            busy_slots: this.busy.filter(
              (b) => b.tenant_id === d.tenant_id && b.doctor_id === d.id,
            ).length,
          };
        });
    }
    if (sql.includes('SELECT id, status, google_event_id FROM appointments')) {
      // Reconciliación/outbox del adaptador: binds tenant, doctor, desde,
      // estados activos..., hasPrevious.
      const [tenantId, doctorId, from, ...rest] = args;
      const hasPrevious = rest[rest.length - 1] === 1;
      const statuses = rest.slice(0, -1).map(String);
      return this.appointments
        .filter(
          (a) =>
            a.tenant_id === tenantId &&
            a.doctor_id === doctorId &&
            String(a.starts_at) >= String(from) &&
            ((statuses.includes(String(a.status)) &&
              (a.google_event_id == null || hasPrevious)) ||
              (a.status === 'cancelled' && a.google_event_id != null)),
        )
        .map((a) => ({
          id: a.id,
          status: a.status,
          google_event_id: a.google_event_id ?? null,
        }));
    }
    if (sql.includes('SELECT id FROM appointments')) {
      const [tenantId, doctorId, from, ...statuses] = args.map(String);
      return this.appointments
        .filter(
          (a) =>
            a.tenant_id === tenantId &&
            a.doctor_id === doctorId &&
            String(a.starts_at) >= from &&
            (statuses.includes(String(a.status)) ||
              (sql.includes("status = 'cancelled'") &&
                a.status === 'cancelled' &&
                a.google_event_id != null)),
        )
        .map((a) => ({ id: a.id }));
    }
    if (sql.includes('FROM doctors')) {
      const [tenantId, userId] = args;
      return this.doctors.filter(
        (d) => d.tenant_id === tenantId && (userId === undefined || d.user_id === userId),
      );
    }
    throw new Error(`FakeD1.all sin soporte: ${sql}`);
  }

  private run(sql: string, args: unknown[]): number {
    if (sql.includes('INSERT INTO audit_logs')) {
      const [, tenant_id, user_id, action, , entity_id, metadata] = args;
      this.auditLog.push({ tenant_id, user_id, action, entity_id, metadata });
    } else if (sql.includes('INSERT INTO google_calendar_connections')) {
      const [, tenant_id, doctor_id, calendar_id, encrypted_tokens, scopes, status] = args;
      const key = `${tenant_id}:${doctor_id}`;
      const prev = this.connections.get(key);
      this.connections.set(key, {
        tenant_id,
        doctor_id,
        calendar_id,
        encrypted_tokens,
        scopes,
        status,
        // CASE del upsert real: desconectar limpia last_sync_at.
        last_sync_at: status === 'disconnected' ? null : (prev?.last_sync_at ?? null),
      });
    } else if (sql.includes('INSERT INTO integrations')) {
      const [, tenant_id, status] = args;
      this.integrations.set(String(tenant_id), { tenant_id, status });
    } else if (sql.includes('UPDATE google_calendar_connections') && sql.includes('encrypted_tokens = NULL')) {
      const [, tenant_id, doctor_id] = args;
      const conn = this.connections.get(`${tenant_id}:${doctor_id}`);
      if (conn) {
        Object.assign(conn, {
          encrypted_tokens: null,
          calendar_id: null,
          scopes: null,
          status: 'disconnected',
          last_sync_at: null,
        });
      }
    } else if (sql.includes('UPDATE google_calendar_connections') && sql.includes("status = 'error'")) {
      // Marca de error condicionada al snapshot leído (args[3] si viene):
      // una reconexión concurrente no hereda el error del grant viejo.
      // Va ANTES que la rama de refresh: este SQL también trae
      // `encrypted_tokens = ?` (el snapshot) y no debe caer ahí.
      const [, tenant_id, doctor_id, snapshot] = args;
      const conn = this.connections.get(`${tenant_id}:${doctor_id}`);
      if (
        conn &&
        conn.status === 'connected' &&
        (snapshot === undefined || conn.encrypted_tokens === snapshot)
      ) {
        conn.status = 'error';
        return 1;
      }
      return 0;
    } else if (sql.includes('UPDATE google_calendar_connections') && sql.includes('encrypted_tokens = ?') && !sql.includes('last_sync_at')) {
      // Persistencia de refresh condicionada: solo si sigue connected
      // con los mismos tokens leídos (snapshot en args[4] si viene).
      const [encrypted_tokens, , tenant_id, doctor_id, snapshot] = args;
      const conn = this.connections.get(`${tenant_id}:${doctor_id}`);
      if (
        conn &&
        conn.status === 'connected' &&
        conn.encrypted_tokens &&
        (snapshot === undefined || conn.encrypted_tokens === snapshot)
      ) {
        conn.encrypted_tokens = encrypted_tokens;
        return 1;
      }
      return 0;
    } else if (sql.includes('UPDATE google_calendar_connections') && sql.includes('last_sync_at = NULL')) {
      // Invalidación de frescura (connect/selección): binds now, tenant,
      // doctor[, snapshot]. last_sync_at queda NULL (busy_synced_at).
      const [, tenant_id, doctor_id] = args;
      const conn = this.connections.get(`${tenant_id}:${doctor_id}`);
      if (conn && conn.status === 'connected') conn.last_sync_at = null;
    } else if (sql.includes('UPDATE google_calendar_connections') && sql.includes('last_sync_at')) {
      const [now, , tenant_id, doctor_id] = args;
      const conn = this.connections.get(`${tenant_id}:${doctor_id}`);
      // touchLastSync condicional: solo conexión viva.
      if (sql.includes("status = 'connected'") && conn?.status !== 'connected') return 0;
      if (conn) conn.last_sync_at = now;
    } else if (sql.includes('DELETE FROM external_busy_slots')) {
      const [tenant_id, doctor_id] = args;
      // Reemplazo busy condicional (EXISTS conexión viva): si se
      // desconectó a mitad del sync, el batch no toca nada.
      if (sql.includes('EXISTS')) {
        const conn = this.connections.get(`${tenant_id}:${doctor_id}`);
        if (!conn || conn.status !== 'connected' || !conn.encrypted_tokens) return 0;
      }
      const before = this.busy.length;
      this.busy = this.busy.filter(
        (b) => !(b.tenant_id === tenant_id && b.doctor_id === doctor_id),
      );
      return before - this.busy.length;
    } else if (sql.includes('INSERT OR IGNORE INTO external_busy_slots')) {
      const [, tenant_id, doctor_id, starts_at, ends_at, external_id] = args;
      if (sql.includes('EXISTS')) {
        const conn = this.connections.get(`${tenant_id}:${doctor_id}`);
        if (!conn || conn.status !== 'connected' || !conn.encrypted_tokens) return 0;
      }
      if (this.busy.some((b) => b.doctor_id === doctor_id && b.external_id === external_id)) {
        return 0;
      }
      this.busy.push({ tenant_id, doctor_id, starts_at, ends_at, external_id, source: 'google_calendar' });
    } else if (sql.includes('UPDATE doctors SET google_calendar_id = NULL')) {
      const [, id, tenant_id] = args;
      const doctor = this.doctors.find((d) => d.id === id && d.tenant_id === tenant_id);
      if (doctor) doctor.google_calendar_id = null;
    } else if (sql.includes('UPDATE doctors SET google_calendar_id')) {
      const [calendar_id, , id, tenant_id] = args;
      const doctor = this.doctors.find((d) => d.id === id && d.tenant_id === tenant_id);
      if (doctor) doctor.google_calendar_id = calendar_id;
    } else if (sql.includes('UPDATE appointments SET google_event_id')) {
      const clearing = sql.includes('google_event_id = NULL');
      const google_event_id = clearing ? null : args[0];
      const id = clearing ? args[1] : args[2];
      const appt = this.appointments.find((a) => a.id === id);
      if (appt) appt.google_event_id = google_event_id;
    } else if (sql.includes('DELETE FROM sessions')) {
      this.sessions.delete(String(args[0]));
    } else if (sql.includes('DELETE FROM rate_limits')) {
      this.rateLimits.delete(String(args[0]));
    } else {
      throw new Error(`FakeD1.run sin soporte: ${sql}`);
    }
    return 1;
  }
}

interface FetchCall {
  url: string;
  method: string;
  body: string;
}

function mockGoogleFetch(opts: {
  tokenStatus?: number;
  tokenError?: string;
  tokenStatusSequence?: number[];
  refreshToken?: boolean;
  freeBusyStatus?: number;
  /** Scope reportado por el token endpoint (consent granular). */
  /** null = omitir scope en la respuesta (OAuth: mismos pedidos). */
  tokenScope?: string | null;
  /** Cuerpo freeBusy a devolver tal cual. */
  freeBusyBody?: unknown;
  /** Statuses sucesivos para llamadas de eventos (PATCH/POST/DELETE). */
  eventStatusSequence?: number[];
  /** Efecto lateral al llamar al token endpoint (carreras). */
  onTokenFetch?: () => void;
  /** Efecto lateral al llamar a freeBusy (carreras). */
  onFreeBusyFetch?: () => void;
  /** Refresh tokens sucesivos del token endpoint (rotación). */
  tokenRefreshSequence?: (string | undefined)[];
} = {}) {
  const calls: FetchCall[] = [];
  let tokenCalls = 0;
  let eventCalls = 0;
  const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : String(init?.body ?? '');
    calls.push({ url, method, body });
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    if (url.includes('oauth2.googleapis.com/token')) {
      opts.onTokenFetch?.();
      const status = opts.tokenStatusSequence?.[tokenCalls] ?? opts.tokenStatus ?? 200;
      tokenCalls += 1;
      if (status !== 200) {
        return json(
          { error: opts.tokenError ?? 'invalid_grant', error_description: ERROR_DESCRIPTION },
          status,
        );
      }
      return json({
        access_token: ACCESS_TOKEN,
        ...(opts.refreshToken === false
          ? {}
          : {
              refresh_token:
                opts.tokenRefreshSequence?.[tokenCalls - 1] ?? REFRESH_TOKEN,
            }),
        expires_in: 3600,
        ...(opts.tokenScope === null
          ? {}
          : {
              scope:
                opts.tokenScope ??
                'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy https://www.googleapis.com/auth/calendar.calendarlist.readonly',
            }),
      });
    }
    if (url.includes('oauth2.googleapis.com/revoke')) return json({});
    if (url.includes('calendar/v3/freeBusy')) {
      opts.onFreeBusyFetch?.();
      if ((opts.freeBusyStatus ?? 200) !== 200) return json({ error: {} }, opts.freeBusyStatus);
      if (opts.freeBusyBody !== undefined) return json(opts.freeBusyBody);
      const start = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
      const end = new Date(Date.now() + 25 * 3600 * 1000).toISOString();
      return json({ calendars: { primary: { busy: [{ start, end }] } } });
    }
    if (url.includes('calendar/v3/calendars/')) {
      const status = opts.eventStatusSequence?.[eventCalls] ?? 200;
      eventCalls += 1;
      return json({ id: 'evento-espejo' }, status);
    }
    return json({ error: 'sin mock' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

async function makeWorld(envOverrides: Partial<Env> = {}) {
  __clearMemoryRateLimits();
  const db = new FakeD1();
  db.tenants = [{ id: 'tenant-a' }, { id: 'tenant-b' }];
  db.users = [
    { id: 'user-super', email: 'super@demo.mx', role: 'superadmin', tenant_id: null, is_active: 1 },
    { id: 'user-admin-a', email: 'admin@a.mx', role: 'clinic_admin', tenant_id: 'tenant-a', is_active: 1 },
    { id: 'user-admin-b', email: 'admin@b.mx', role: 'clinic_admin', tenant_id: 'tenant-b', is_active: 1 },
    { id: 'user-doctor', email: 'doctora@a.mx', role: 'doctor', tenant_id: 'tenant-a', is_active: 1 },
    { id: 'user-recep', email: 'recep@a.mx', role: 'receptionist', tenant_id: 'tenant-a', is_active: 1 },
    // Cuenta demo del seed (dominio demo): solo opera en despliegue demo.
    { id: 'user-demo-admin', email: 'admin@demo.panditomedical.ai', role: 'clinic_admin', tenant_id: 'tenant-a', is_active: 1 },
  ];
  db.doctors = [
    { id: 'doctor-1', tenant_id: 'tenant-a', user_id: 'user-doctor', full_name: 'Dra. Uno', is_active: 1, google_calendar_id: null, sort_order: 1 },
    { id: 'doctor-2', tenant_id: 'tenant-a', user_id: null, full_name: 'Dra. Dos', is_active: 1, google_calendar_id: null, sort_order: 2 },
    { id: 'doctor-inactiva', tenant_id: 'tenant-a', user_id: null, full_name: 'Dra. Inactiva', is_active: 0, google_calendar_id: null, sort_order: 3 },
    { id: 'doctor-b', tenant_id: 'tenant-b', user_id: null, full_name: 'Dra. B', is_active: 1, google_calendar_id: null, sort_order: 1 },
  ];
  const cookies = new Map<string, string>();
  for (const user of db.users) {
    const token = `token-${user.id}-0123456789abcdef`;
    db.sessions.set(await hashSessionToken(token), {
      user_id: user.id,
      expires_at: new Date(Date.now() + 3600 * 1000).toISOString(),
      revoked_at: null,
    });
    cookies.set(String(user.id), `__Host-pm_session=${token}`);
  }
  const app = new Hono<AppEnv>();
  // Montaje exacto que debe hacer el coordinador en worker/index.ts.
  app.use('/api/admin/*', requireSameOrigin);
  app.route('/api/admin/google', googleRouter);
  const env = {
    DB: db as unknown as D1Database,
    APP_ENV: 'test',
    DEMO_MODE: undefined,
    TIMEZONE: 'America/Mexico_City',
    SESSION_SECRET: 'secreto-de-sesion-de-prueba',
    GOOGLE_CLIENT_ID: 'client-id-de-prueba',
    GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
    GOOGLE_REDIRECT_URI: `${HOST}/api/admin/google/callback`,
    TOKEN_ENCRYPTION_KEY: TOKEN_KEY,
    ...envOverrides,
  } as Env;
  const waitUntilPromises: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(p: Promise<unknown>) {
      waitUntilPromises.push(p);
    },
    passThroughOnException() {},
  } as unknown as ExecutionContext;

  async function req(
    path: string,
    opts: {
      user?: string;
      method?: string;
      body?: unknown;
      origin?: string | null;
    } = {},
  ): Promise<Response> {
    const method = opts.method ?? 'GET';
    const headers: Record<string, string> = {};
    if (opts.user) headers.cookie = cookies.get(opts.user)!;
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (method !== 'GET' && opts.origin !== null) headers.origin = opts.origin ?? HOST;
    return app.request(
      `${HOST}${path}`,
      {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      },
      env,
      ctx,
    );
  }

  async function seedConnected(
    tenantId = 'tenant-a',
    doctorId = 'doctor-1',
    overrides: Row = {},
    opts: { expiredAccessToken?: boolean } = {},
  ): Promise<string> {
    const encrypted = await encryptToken(
      env,
      JSON.stringify({
        accessToken: ACCESS_TOKEN,
        refreshToken: REFRESH_TOKEN,
        expiresAt: new Date(
          Date.now() + (opts.expiredAccessToken ? -3600 * 1000 : 3600 * 1000),
        ).toISOString(),
      }),
    );
    db.connections.set(`${tenantId}:${doctorId}`, {
      tenant_id: tenantId,
      doctor_id: doctorId,
      calendar_id: 'primary',
      encrypted_tokens: encrypted,
      scopes: '[]',
      status: 'connected',
      last_sync_at: '2026-12-07T12:00:00.000Z',
      ...overrides,
    });
    const doctor = db.doctors.find((d) => d.id === doctorId);
    if (doctor) doctor.google_calendar_id = 'primary';
    return encrypted;
  }

  function seedFutureAppointment(doctorId = 'doctor-1') {
    const starts = new Date(Date.now() + 3 * 24 * 3600 * 1000);
    db.appointments.push({
      id: 'cita-1',
      tenant_id: 'tenant-a',
      doctor_id: doctorId,
      service_id: 'servicio-1',
      patient_id: 'paciente-1',
      code: 'PM-0001',
      starts_at: starts.toISOString(),
      ends_at: new Date(starts.getTime() + 40 * 60 * 1000).toISOString(),
      status: 'confirmed',
      google_event_id: null,
      source: 'messenger',
      notes: 'Paciente Secreto no debe salir',
    });
  }

  return { db, env, req, seedConnected, seedFutureAppointment, waitUntilPromises };
}

function expectNoSecrets(text: string) {
  for (const secret of [CLIENT_SECRET, TOKEN_KEY, ACCESS_TOKEN, REFRESH_TOKEN]) {
    expect(text).not.toContain(secret);
  }
  expect(text).not.toContain('encrypted_tokens');
  expect(text).not.toContain('encryptedTokens');
}

function spyConsoleError() {
  return vi.spyOn(console, 'error').mockImplementation(() => {});
}

/** Texto de logs expandiendo errores: si se logueara el objeto, se vería. */
function loggedText(spy: ReturnType<typeof spyConsoleError>): string {
  return spy.mock.calls
    .map((args) =>
      args
        .map((a) =>
          a instanceof Error
            ? `${a.name}:${a.message}:${a.stack ?? ''}`
            : typeof a === 'string'
              ? a
              : (JSON.stringify(a) ?? String(a)),
        )
        .join(' '),
    )
    .join('\n');
}

// res.json() tipa unknown en este lib; en tests se lee como objeto libre.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function jsonOf(res: Response): Promise<any> {
  return res.json();
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET /api/admin/google/status', () => {
  it('sin sesión 401, receptionist 403, superadmin sin tenantId 400, otro tenant 403', async () => {
    const w = await makeWorld();
    expect((await w.req('/api/admin/google/status')).status).toBe(401);

    const recep = await w.req('/api/admin/google/status', { user: 'user-recep' });
    expect(recep.status).toBe(403);
    expect((await jsonOf(recep)).code).toBe('forbidden');

    const superRes = await w.req('/api/admin/google/status', { user: 'user-super' });
    expect(superRes.status).toBe(400);
    expect((await jsonOf(superRes)).code).toBe('tenant_required');

    const otro = await w.req('/api/admin/google/status?tenantId=tenant-b', {
      user: 'user-admin-a',
    });
    expect(otro.status).toBe(403);
    expect((await jsonOf(otro)).code).toBe('tenant_forbidden');
  });

  it('sin secretos: honesto not_configured, missing solo nombres', async () => {
    const w = await makeWorld({
      GOOGLE_CLIENT_ID: undefined,
      GOOGLE_CLIENT_SECRET: undefined,
      GOOGLE_REDIRECT_URI: undefined,
      TOKEN_ENCRYPTION_KEY: undefined,
    });
    const res = await w.req('/api/admin/google/status', { user: 'user-admin-a' });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const text = await res.text();
    expectNoSecrets(text);
    const body = JSON.parse(text);
    expect(body.configured).toBe(false);
    expect(body.missing).toEqual([
      'GOOGLE_CLIENT_ID',
      'GOOGLE_CLIENT_SECRET',
      'GOOGLE_REDIRECT_URI',
      'TOKEN_ENCRYPTION_KEY',
    ]);
    expect(body.redirectUriValid).toBe(false);
    expect(body.scopes).toEqual([
      'https://www.googleapis.com/auth/calendar.events',
      'https://www.googleapis.com/auth/calendar.freebusy',
      'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
    ]);
    expect(body.doctors).toHaveLength(3);
    expect(body.doctors[0]).toMatchObject({
      doctorId: 'doctor-1',
      connected: false,
      status: 'not_configured',
      calendarId: 'primary',
      lastSyncAt: null,
      busySlots: 0,
      canOperate: true,
    });
  });

  it('secretos parciales/débiles no filtran valores; clave corta cuenta como faltante', async () => {
    const w = await makeWorld({
      GOOGLE_REDIRECT_URI: undefined,
      TOKEN_ENCRYPTION_KEY: 'corta',
    });
    const res = await w.req('/api/admin/google/status', { user: 'user-admin-a' });
    const text = await res.text();
    expectNoSecrets(text);
    const body = JSON.parse(text);
    expect(body.configured).toBe(false);
    expect(body.missing).toEqual(['GOOGLE_REDIRECT_URI', 'TOKEN_ENCRYPTION_KEY']);
  });

  it('redirect URI inválido (path/host/http) => configured false aunque haya secretos', async () => {
    for (const uri of [
      `${HOST}/api/admin/integrations/google/callback`,
      'https://otro-host.example/api/admin/google/callback',
      'http://clinica.example/api/admin/google/callback',
      'no-es-url',
      `${HOST}/api/admin/google/callback?extra=1`,
      `${HOST}/api/admin/google/callback#fragmento`,
    ]) {
      const w = await makeWorld({ GOOGLE_REDIRECT_URI: uri });
      const res = await w.req('/api/admin/google/status', { user: 'user-admin-a' });
      const body = await jsonOf(res);
      expect(body.configured, uri).toBe(false);
      expect(body.redirectUriValid, uri).toBe(false);
      expect(body.missing, uri).toEqual([]);
    }
  });

  it('conectada/error/desconectada por doctora, busySlots, sin exponer tokens', async () => {
    const w = await makeWorld();
    const encrypted = await w.seedConnected();
    await w.seedConnected('tenant-a', 'doctor-2', {
      encrypted_tokens: 'v1.corrupto.corrupto',
      last_sync_at: null,
    });
    w.seedFutureAppointment('doctor-1');
    w.db.busy.push(
      { tenant_id: 'tenant-a', doctor_id: 'doctor-1', external_id: 'x1', source: 'google_calendar' },
      { tenant_id: 'tenant-a', doctor_id: 'doctor-1', external_id: 'x2', source: 'google_calendar' },
    );
    const res = await w.req('/api/admin/google/status', { user: 'user-admin-a' });
    const text = await res.text();
    expectNoSecrets(text);
    expect(text).not.toContain(encrypted);
    const body = JSON.parse(text);
    expect(body.configured).toBe(true);
    expect(body.missing).toEqual([]);
    expect(body.redirectUriValid).toBe(true);
    const byId = Object.fromEntries(body.doctors.map((d: Row) => [d.doctorId, d]));
    expect(byId['doctor-1']).toMatchObject({
      connected: true,
      status: 'connected',
      busySlots: 2,
      lastSyncAt: '2026-12-07T12:00:00.000Z',
      canOperate: true,
    });
    // Health (getGoogleCalendarHealth) expuesto sin tokens: busy
    // stale de 2026-12-07 bloquea disponibilidad, OAuth sin issuedAt
    // no recomienda reconectar y hay 1 espejo pendiente.
    expect(byId['doctor-1'].health.busy).toMatchObject({
      applicable: true,
      fresh: false,
      blocksAvailability: true,
      busySyncedAt: '2026-12-07T12:00:00.000Z',
      reason: 'stale',
    });
    expect(byId['doctor-1'].health.oauth).toMatchObject({
      connected: true,
      oauthAlert: 'refresh_token_age_unknown',
      reconnectRecommended: false,
    });
    expect(byId['doctor-1'].health.pendingMirrors).toBe(1);
    expect(byId['doctor-1'].health.previousWriteCalendarIds).toEqual([]);
    expect(Object.keys(byId['doctor-1'].health.oauth).sort()).toEqual([
      'accessTokenExpiresAt',
      'accessTokenExpiresSoon',
      'connected',
      'oauthAlert',
      'reconnectRecommended',
      'refreshTokenAgeDays',
      'refreshTokenIssuedAt',
      'status',
    ]);
    // Sin conexión: health honesto, no bloquea.
    expect(byId['doctor-inactiva'].health.busy).toMatchObject({
      applicable: false,
      blocksAvailability: false,
      reason: 'not_connected',
    });
    expect(byId['doctor-inactiva'].health.oauth).toMatchObject({
      connected: false,
      oauthAlert: 'not_connected',
    });
    // Tokens indescifrables (clave rotada/corrupción) => error, reconectar.
    expect(byId['doctor-2']).toMatchObject({ connected: false, status: 'error' });
    expect(byId['doctor-inactiva']).toMatchObject({
      connected: false,
      status: 'disconnected',
      isActive: false,
    });
  });

  it('rol doctor solo ve su propia fila; superadmin con tenantId ve el tenant', async () => {
    const w = await makeWorld();
    await w.seedConnected();
    const doctorRes = await w.req('/api/admin/google/status', { user: 'user-doctor' });
    const doctorBody = await jsonOf(doctorRes);
    expect(doctorBody.doctors).toHaveLength(1);
    expect(doctorBody.doctors[0]).toMatchObject({ doctorId: 'doctor-1', canOperate: true });

    const superRes = await w.req('/api/admin/google/status?tenantId=tenant-b', {
      user: 'user-super',
    });
    expect(superRes.status).toBe(200);
    const superBody = await jsonOf(superRes);
    expect(superBody.doctors.map((d: Row) => d.doctorId)).toEqual(['doctor-b']);

    // Tenant fantasma: tenantScope lo rechaza, no opera como vacío.
    const ghostRes = await w.req('/api/admin/google/status?tenantId=tenant-fantasma', {
      user: 'user-super',
    });
    expect(ghostRes.status).toBe(404);
    const ghostBody = await jsonOf(ghostRes);
    expect(ghostBody.code).toBe('tenant_not_found');
    expect(ghostBody.doctors).toBeUndefined();
  });
});

describe('POST /api/admin/google/connect', () => {
  it('validaciones: CSRF, receptionist, doctor_required, 404, 403 otra doctora', async () => {
    const w = await makeWorld();
    const csrf = await w.req('/api/admin/google/connect', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
      origin: null,
    });
    expect(csrf.status).toBe(403);

    const recep = await w.req('/api/admin/google/connect', {
      user: 'user-recep',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(recep.status).toBe(403);

    const sinDoctor = await w.req('/api/admin/google/connect', {
      user: 'user-admin-a',
      method: 'POST',
      body: {},
    });
    expect(sinDoctor.status).toBe(400);
    expect((await jsonOf(sinDoctor)).code).toBe('doctor_required');

    for (const doctorId of ['no-existe', 'doctor-b', 'doctor-inactiva']) {
      const res = await w.req('/api/admin/google/connect', {
        user: 'user-admin-a',
        method: 'POST',
        body: { doctorId },
      });
      expect(res.status, doctorId).toBe(404);
      expect((await jsonOf(res)).code).toBe('doctor_not_found');
    }

    const otra = await w.req('/api/admin/google/connect', {
      user: 'user-doctor',
      method: 'POST',
      body: { doctorId: 'doctor-2' },
    });
    expect(otra.status).toBe(403);
    expect((await jsonOf(otra)).code).toBe('forbidden');
  });

  it('sin configuración: 503 google_not_configured con missing, sin authUrl', async () => {
    const w = await makeWorld({ GOOGLE_CLIENT_SECRET: undefined });
    const res = await w.req('/api/admin/google/connect', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(res.status).toBe(503);
    const text = await res.text();
    expectNoSecrets(text);
    const body = JSON.parse(text);
    expect(body.code).toBe('google_not_configured');
    expect(body.missing).toEqual(['GOOGLE_CLIENT_SECRET']);
    expect(body.authUrl).toBeUndefined();
  });

  it('ok: authUrl con scopes mínimos y state firmado del tenant efectivo (body ignorado)', async () => {
    const w = await makeWorld();
    const res = await w.req('/api/admin/google/connect', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-1', tenantId: 'tenant-b', calendarId: 'otro@evil.mx' },
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expectNoSecrets(text);
    const { authUrl } = JSON.parse(text);
    const url = new URL(authUrl);
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('redirect_uri')).toBe(`${HOST}/api/admin/google/callback`);
    expect(url.searchParams.get('scope')).toBe(
      'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy https://www.googleapis.com/auth/calendar.calendarlist.readonly',
    );
    expect(url.searchParams.get('access_type')).toBe('offline');
    const state = url.searchParams.get('state');
    await expect(verifyGoogleOAuthState(w.env, state)).resolves.toEqual({
      tenantId: 'tenant-a',
      doctorId: 'doctor-1',
    });
    expect(w.db.auditLog.some((a) => a.action === 'google.connect_start')).toBe(true);
  });

  it('rate limit: 10 connect en 10 min, el 11º es 429', async () => {
    const w = await makeWorld();
    for (let i = 0; i < 10; i++) {
      const res = await w.req('/api/admin/google/connect', {
        user: 'user-admin-a',
        method: 'POST',
        body: { doctorId: 'doctor-1' },
      });
      expect(res.status).toBe(200);
    }
    const res = await w.req('/api/admin/google/connect', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(res.status).toBe(429);
    expect((await jsonOf(res)).code).toBe('rate_limited');
    expect(res.headers.get('retry-after')).toBeTruthy();
  });
});

describe('GET /api/admin/google/callback', () => {
  async function stateFor(w: Awaited<ReturnType<typeof makeWorld>>, tenantId: string, doctorId: string) {
    const state = await createGoogleOAuthState(w.env, { tenantId, doctorId });
    if (!state) throw new Error('sin state');
    return state;
  }

  it('sin sesión: redirect session_expired y NO se intercambia el código', async () => {
    const w = await makeWorld();
    const calls = mockGoogleFetch();
    const state = await stateFor(w, 'tenant-a', 'doctor-1');
    const res = await w.req(
      `/api/admin/google/callback?code=codigo-valido&state=${encodeURIComponent(state)}`,
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin?google=error&reason=session_expired#sistema');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(calls).toHaveLength(0);
    expect(w.db.connections.size).toBe(0);
  });

  it('sesión demo fuera de demo: callback la revoca (env propagado) y NO intercambia el código', async () => {
    // Sin señal demo explícita (fail-closed): DEMO_MODE ausente y
    // APP_ENV='test' no cuentan como demo. Si el callback no pasara
    // c.env a getSessionUser, esta sesión sobreviviría y conectaría.
    const w = await makeWorld({ APP_ENV: 'test', DEMO_MODE: undefined });
    const calls = mockGoogleFetch();
    const state = await stateFor(w, 'tenant-a', 'doctor-1');
    const demoHash = await hashSessionToken('token-user-demo-admin-0123456789abcdef');
    expect(w.db.sessions.has(demoHash)).toBe(true);
    const res = await w.req(
      `/api/admin/google/callback?code=codigo-valido&state=${encodeURIComponent(state)}`,
      { user: 'user-demo-admin' },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin?google=error&reason=session_expired#sistema');
    expect(calls).toHaveLength(0);
    expect(w.db.connections.size).toBe(0);
    // Revocada de verdad (fila borrada) y auditada, no solo rechazada.
    expect(w.db.sessions.has(demoHash)).toBe(false);
    expect(w.db.auditLog.some((a) => a.action === 'auth.demo_session_revoked')).toBe(true);

    // Control positivo: la misma cuenta demo en despliegue demo explícito
    // NO se revoca; pero en demo el adaptador frena toda salida externa
    // (test_logged), así que el callback no intercambia el código ni
    // guarda conexión: cero llamadas a Google y sesión intacta. El
    // test_logged se mapea al código honesto not_configured (el mismo de
    // status/connect/sync en demo), nunca a token_exchange_failed: no
    // hubo intercambio que pudiera fallar.
    const wDemo = await makeWorld({ DEMO_MODE: 'true' });
    const callsDemo = mockGoogleFetch();
    const stateDemo = await stateFor(wDemo, 'tenant-a', 'doctor-1');
    const resDemo = await wDemo.req(
      `/api/admin/google/callback?code=codigo-valido&state=${encodeURIComponent(stateDemo)}`,
      { user: 'user-demo-admin' },
    );
    expect(resDemo.headers.get('location')).toBe(
      '/admin?google=error&reason=not_configured#sistema',
    );
    expect(callsDemo).toHaveLength(0);
    expect(wDemo.db.connections.size).toBe(0);
    expect(wDemo.db.sessions.has(demoHash)).toBe(true);
    await Promise.all(wDemo.waitUntilPromises);
  });

  it('demo/contradicción: test_logged => not_configured honesto, cero salidas, sin filtrar detail', async () => {
    // El adaptador devuelve test_logged sin intentar el intercambio; la
    // ruta no debe disfrazarlo de token_exchange_failed ni reflejar el
    // detail (demo vs. contradicción) en la URL o la auditoría.
    const casos: { env: Partial<Env>; user: string }[] = [
      { env: { DEMO_MODE: 'true' }, user: 'user-demo-admin' },
      // Contradicción fail-closed: una señal pide demo y otra producción.
      { env: { DEMO_MODE: 'true', APP_ENV: 'production' }, user: 'user-admin-a' },
    ];
    for (const caso of casos) {
      const w = await makeWorld(caso.env);
      const calls = mockGoogleFetch();
      const state = await stateFor(w, 'tenant-a', 'doctor-1');
      const res = await w.req(
        `/api/admin/google/callback?code=codigo-valido&state=${encodeURIComponent(state)}`,
        { user: caso.user },
      );
      expect(res.status).toBe(302);
      const location = res.headers.get('location');
      expect(location).toBe('/admin?google=error&reason=not_configured#sistema');
      expect(calls).toHaveLength(0);
      expect(w.db.connections.size).toBe(0);
      expect(w.waitUntilPromises).toHaveLength(0);
      const auditEntry = w.db.auditLog.find((a) => a.action === 'google.connect_failed');
      expect(String(auditEntry?.metadata)).toContain('"reason":"not_configured"');
      const visible = `${location} ${String(auditEntry?.metadata)}`;
      expectNoSecrets(visible);
      for (const detalle of [
        'test_logged',
        'token_exchange_failed',
        'Modo demo',
        'contradictorias',
        'cero salidas',
      ]) {
        expect(visible).not.toContain(detalle);
      }
    }
  });

  it('error=access_denied: redirect cancelled sin tocar DB ni token endpoint', async () => {
    const w = await makeWorld();
    const calls = mockGoogleFetch();
    const state = await stateFor(w, 'tenant-a', 'doctor-1');
    const res = await w.req(
      `/api/admin/google/callback?error=access_denied&state=${encodeURIComponent(state)}`,
      { user: 'user-admin-a' },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin?google=cancelled#sistema');
    expect(calls).toHaveLength(0);
    expect(w.db.connections.size).toBe(0);
  });

  it('state manipulado o expirado: invalid_state', async () => {
    const w = await makeWorld();
    mockGoogleFetch();
    const state = await stateFor(w, 'tenant-a', 'doctor-1');
    const tampered = `${state.slice(0, -2)}xx`;
    const res = await w.req(
      `/api/admin/google/callback?code=codigo&state=${encodeURIComponent(tampered)}`,
      { user: 'user-admin-a' },
    );
    expect(res.headers.get('location')).toBe('/admin?google=error&reason=invalid_state#sistema');

    const expired = await createGoogleOAuthState(
      w.env,
      { tenantId: 'tenant-a', doctorId: 'doctor-1' },
      Date.now() - 11 * 60 * 1000,
    );
    const res2 = await w.req(
      `/api/admin/google/callback?code=codigo&state=${encodeURIComponent(expired!)}`,
      { user: 'user-admin-a' },
    );
    expect(res2.headers.get('location')).toBe('/admin?google=error&reason=invalid_state#sistema');
  });

  it('state de otro tenant con sesión válida: forbidden y NO se llama al token endpoint (P1-2)', async () => {
    const w = await makeWorld();
    const calls = mockGoogleFetch();
    const state = await stateFor(w, 'tenant-b', 'doctor-b');
    const res = await w.req(
      `/api/admin/google/callback?code=codigo-valido&state=${encodeURIComponent(state)}`,
      { user: 'user-admin-a' },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin?google=error&reason=forbidden#sistema');
    expect(calls).toHaveLength(0);
    expect(w.db.connections.size).toBe(0);
    expect(w.db.auditLog.some((a) => a.action === 'google.connect_forbidden')).toBe(true);
  });

  it('rol doctor con state de otra doctora y receptionist: forbidden', async () => {
    const w = await makeWorld();
    const calls = mockGoogleFetch();
    const stateOtra = await stateFor(w, 'tenant-a', 'doctor-2');
    const res = await w.req(
      `/api/admin/google/callback?code=codigo&state=${encodeURIComponent(stateOtra)}`,
      { user: 'user-doctor' },
    );
    expect(res.headers.get('location')).toBe('/admin?google=error&reason=forbidden#sistema');

    const statePropia = await stateFor(w, 'tenant-a', 'doctor-1');
    const res2 = await w.req(
      `/api/admin/google/callback?code=codigo&state=${encodeURIComponent(statePropia)}`,
      { user: 'user-recep' },
    );
    expect(res2.headers.get('location')).toBe('/admin?google=error&reason=forbidden#sistema');
    expect(calls).toHaveLength(0);
  });

  it('sin code: missing_code', async () => {
    const w = await makeWorld();
    mockGoogleFetch();
    const state = await stateFor(w, 'tenant-a', 'doctor-1');
    const res = await w.req(`/api/admin/google/callback?state=${encodeURIComponent(state)}`, {
      user: 'user-admin-a',
    });
    expect(res.headers.get('location')).toBe('/admin?google=error&reason=missing_code#sistema');
  });

  it('éxito: conecta cifrado, audita, backfill + busy en waitUntil, redirect connected', async () => {
    const w = await makeWorld();
    const calls = mockGoogleFetch();
    w.seedFutureAppointment();
    const state = await stateFor(w, 'tenant-a', 'doctor-1');
    const res = await w.req(
      `/api/admin/google/callback?code=codigo-valido&state=${encodeURIComponent(state)}`,
      { user: 'user-admin-a' },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(
      '/admin?google=connected&doctorId=doctor-1#sistema',
    );
    const conn = w.db.connections.get('tenant-a:doctor-1');
    expect(conn?.status).toBe('connected');
    expect(conn?.calendar_id).toBe('primary');
    expect(String(conn?.encrypted_tokens)).not.toContain(REFRESH_TOKEN);
    expect(String(conn?.encrypted_tokens)).not.toContain(ACCESS_TOKEN);
    expect(w.db.auditLog.some((a) => a.action === 'google.connected')).toBe(true);

    await Promise.all(w.waitUntilPromises);
    // Backfill: la cita futura se copió sin datos de la paciente.
    const eventCall = calls.find((c) => c.url.includes('/events') && c.method === 'POST');
    expect(eventCall).toBeTruthy();
    expect(eventCall!.body).not.toContain('Paciente Secreto');
    expect(eventCall!.body).toContain('PM-0001');
    // Busy sincronizado tras conectar.
    expect(w.db.busy).toHaveLength(1);
  });

  it('superadmin sin tenantId en callback conecta al tenant del state', async () => {
    const w = await makeWorld();
    mockGoogleFetch();
    const state = await stateFor(w, 'tenant-b', 'doctor-b');
    const res = await w.req(
      `/api/admin/google/callback?code=codigo-valido&state=${encodeURIComponent(state)}`,
      { user: 'user-super' },
    );
    expect(res.headers.get('location')).toBe(
      '/admin?google=connected&doctorId=doctor-b&tenantId=tenant-b#sistema',
    );
    expect(w.db.connections.get('tenant-b:doctor-b')?.status).toBe('connected');
    await Promise.all(w.waitUntilPromises);
  });

  it('token endpoint rechaza o no da refresh token: reason cerrado, sin guardar conexión', async () => {
    const w = await makeWorld();
    mockGoogleFetch({ tokenStatus: 400 });
    const state = await stateFor(w, 'tenant-a', 'doctor-1');
    const res = await w.req(
      `/api/admin/google/callback?code=codigo-malo&state=${encodeURIComponent(state)}`,
      { user: 'user-admin-a' },
    );
    expect(res.headers.get('location')).toBe(
      '/admin?google=error&reason=token_exchange_failed#sistema',
    );
    expect(w.db.connections.size).toBe(0);

    const w2 = await makeWorld();
    mockGoogleFetch({ refreshToken: false });
    const state2 = await stateFor(w2, 'tenant-a', 'doctor-1');
    const res2 = await w2.req(
      `/api/admin/google/callback?code=codigo-valido&state=${encodeURIComponent(state2)}`,
      { user: 'user-admin-a' },
    );
    expect(res2.headers.get('location')).toMatch(/google=error&reason=[a-z_]+#sistema/);
    expect(w2.db.connections.size).toBe(0);
  });
});

describe('POST /api/admin/google/disconnect', () => {
  it('purga tokens, busy y google_calendar_id; idempotente; audita', async () => {
    const w = await makeWorld();
    mockGoogleFetch();
    await w.seedConnected();
    w.db.busy.push({
      tenant_id: 'tenant-a',
      doctor_id: 'doctor-1',
      external_id: 'x1',
      source: 'google_calendar',
    });
    const res = await w.req('/api/admin/google/disconnect', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expectNoSecrets(text);
    expect(JSON.parse(text)).toMatchObject({ ok: true, status: 'disconnected' });
    const conn = w.db.connections.get('tenant-a:doctor-1');
    expect(conn?.encrypted_tokens).toBeNull();
    expect(conn?.status).toBe('disconnected');
    expect(conn?.calendar_id).toBeNull();
    expect(conn?.last_sync_at).toBeNull();
    expect(w.db.busy).toHaveLength(0);
    expect(w.db.doctors.find((d) => d.id === 'doctor-1')?.google_calendar_id).toBeNull();
    expect(w.db.auditLog.some((a) => a.action === 'google.disconnected')).toBe(true);

    const again = await w.req('/api/admin/google/disconnect', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(again.status).toBe(200);
    expect((await jsonOf(again)).ok).toBe(true);
  });

  it('sin secretos y con tokens indescifrables igual purga (P1-3)', async () => {
    const w = await makeWorld({
      GOOGLE_CLIENT_ID: undefined,
      GOOGLE_CLIENT_SECRET: undefined,
      GOOGLE_REDIRECT_URI: undefined,
      TOKEN_ENCRYPTION_KEY: undefined,
    });
    mockGoogleFetch();
    w.db.connections.set('tenant-a:doctor-1', {
      tenant_id: 'tenant-a',
      doctor_id: 'doctor-1',
      calendar_id: 'primary',
      encrypted_tokens: 'v1.ilegible.ilegible',
      scopes: '[]',
      status: 'disconnected',
      last_sync_at: '2026-12-01T00:00:00.000Z',
    });
    w.db.doctors.find((d) => d.id === 'doctor-1')!.google_calendar_id = 'primary';
    w.db.busy.push({
      tenant_id: 'tenant-a',
      doctor_id: 'doctor-1',
      external_id: 'x1',
      source: 'google_calendar',
    });
    const res = await w.req('/api/admin/google/disconnect', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(res.status).toBe(200);
    const conn = w.db.connections.get('tenant-a:doctor-1');
    expect(conn?.encrypted_tokens).toBeNull();
    expect(conn?.last_sync_at).toBeNull();
    expect(w.db.busy).toHaveLength(0);
    expect(w.db.doctors.find((d) => d.id === 'doctor-1')?.google_calendar_id).toBeNull();
  });

  it('receptionist 403, doctor otra doctora 403, inexistente 404; doctora inactiva sí puede purgar', async () => {
    const w = await makeWorld();
    mockGoogleFetch();
    const recep = await w.req('/api/admin/google/disconnect', {
      user: 'user-recep',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(recep.status).toBe(403);
    const otra = await w.req('/api/admin/google/disconnect', {
      user: 'user-doctor',
      method: 'POST',
      body: { doctorId: 'doctor-2' },
    });
    expect(otra.status).toBe(403);
    const noExiste = await w.req('/api/admin/google/disconnect', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-b' },
    });
    expect(noExiste.status).toBe(404);
    const inactiva = await w.req('/api/admin/google/disconnect', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-inactiva' },
    });
    expect(inactiva.status).toBe(200);
  });
});

describe('POST /api/admin/google/sync', () => {
  it('sin configuración 503; sin conexión 409; receptionist 403', async () => {
    const sinConfig = await makeWorld({ GOOGLE_CLIENT_ID: undefined });
    const res503 = await sinConfig.req('/api/admin/google/sync', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(res503.status).toBe(503);
    expect((await jsonOf(res503)).code).toBe('google_not_configured');

    const w = await makeWorld();
    const res409 = await w.req('/api/admin/google/sync', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(res409.status).toBe(409);
    expect((await jsonOf(res409)).code).toBe('no_connection');

    const recep = await w.req('/api/admin/google/sync', {
      user: 'user-recep',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(recep.status).toBe(403);
  });

  it('ok: busy + backfill, lastSyncAt fresco, audita; segundo sync en 1 min es 429', async () => {
    const w = await makeWorld();
    mockGoogleFetch();
    await w.seedConnected();
    w.seedFutureAppointment();
    const res = await w.req('/api/admin/google/sync', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expectNoSecrets(text);
    const body = JSON.parse(text);
    expect(body).toMatchObject({ ok: true, busySlots: 1, appointmentsSynced: 1, appointmentsFailed: 0 });
    expect(body.lastSyncAt).toBeTruthy();
    expect(body.lastSyncAt).not.toBe('2026-12-07T12:00:00.000Z');
    expect(w.db.busy).toHaveLength(1);
    expect(w.db.auditLog.some((a) => a.action === 'google.sync_manual')).toBe(true);

    const again = await w.req('/api/admin/google/sync', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(again.status).toBe(429);
  });

  it('freeBusy falla: 502 honesto y bloqueos previos intactos', async () => {
    const w = await makeWorld();
    mockGoogleFetch({ freeBusyStatus: 500 });
    await w.seedConnected();
    w.db.busy.push({
      tenant_id: 'tenant-a',
      doctor_id: 'doctor-1',
      starts_at: '2026-12-08T16:00:00.000Z',
      ends_at: '2026-12-08T17:00:00.000Z',
      external_id: 'previo',
      source: 'google_calendar',
    });
    const res = await w.req('/api/admin/google/sync', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(res.status).toBe(502);
    const body = await jsonOf(res);
    expect(body.code).toBe('google_sync_failed');
    expect(body.ok).toBe(false);
    expect(w.db.busy).toHaveLength(1);
    expect(w.db.busy[0].external_id).toBe('previo');
  });
});

describe('logs sanitizados (onError)', () => {
  it('error con secreto/PII en mensaje y name artesanal: log solo código genérico, 500 genérico', async () => {
    const w = await makeWorld();
    const spy = spyConsoleError();
    const originalPrepare = w.db.prepare.bind(w.db);
    w.db.prepare = (sql: string) => {
      if (sql.includes('FROM sessions')) {
        const err = new Error(
          `boom ${CLIENT_SECRET} ${REFRESH_TOKEN} paciente@secreto.mx`,
        );
        err.name = CLIENT_SECRET;
        throw err;
      }
      return originalPrepare(sql);
    };
    try {
      const res = await w.req('/api/admin/google/status', { user: 'user-admin-a' });
      expect(res.status).toBe(500);
      const text = await res.text();
      expectNoSecrets(text);
      expect(JSON.parse(text).code).toBe('internal_error');
      const logs = loggedText(spy);
      expect(logs).toContain(
        '[google-routes] error interno en rutas Google (error_desconocido).',
      );
      expectNoSecrets(logs);
      expect(logs).not.toContain('boom');
      expect(logs).not.toContain('paciente@secreto.mx');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('POST /api/admin/google/sync refresh muerto (invalid_grant)', () => {
  it('invalid_grant: marca error persistente, 409 reconnect, sin filtrar detalle; status pide reconectar', async () => {
    const w = await makeWorld();
    mockGoogleFetch({ tokenStatus: 400 });
    const encrypted = await w.seedConnected('tenant-a', 'doctor-1', {}, {
      expiredAccessToken: true,
    });
    w.seedFutureAppointment();
    w.db.busy.push({
      tenant_id: 'tenant-a',
      doctor_id: 'doctor-1',
      starts_at: '2026-12-08T16:00:00.000Z',
      ends_at: '2026-12-08T17:00:00.000Z',
      external_id: 'previo',
      source: 'google_calendar',
    });
    const spy = spyConsoleError();
    try {
      const res = await w.req('/api/admin/google/sync', {
        user: 'user-admin-a',
        method: 'POST',
        body: { doctorId: 'doctor-1' },
      });
      expect(res.status).toBe(409);
      const text = await res.text();
      expectNoSecrets(text);
      expect(text).not.toContain(ERROR_DESCRIPTION);
      expect(text).not.toContain('invalid_grant');
      const body = JSON.parse(text);
      expect(body).toMatchObject({
        code: 'google_reconnect_required',
        ok: false,
        status: 'error',
        appointmentsSynced: 0,
        appointmentsFailed: 1,
      });

      // Estado honesto persistente: error, tokens cifrados conservados
      // hasta desconectar/reconectar, lastSyncAt bueno intacto, busy previo intacto.
      const conn = w.db.connections.get('tenant-a:doctor-1');
      expect(conn?.status).toBe('error');
      expect(conn?.encrypted_tokens).toBe(encrypted);
      expect(conn?.last_sync_at).toBe('2026-12-07T12:00:00.000Z');
      expect(w.db.busy).toHaveLength(1);
      expect(w.db.integrations.get('tenant-a')?.status).toBe('disconnected');

      // Auditoría y logs: solo código genérico, sin detalle de Google.
      const auditEntry = w.db.auditLog.find((a) => a.action === 'google.sync_manual');
      expect(String(auditEntry?.metadata)).toContain('"reason":"invalid_grant"');
      expect(String(auditEntry?.metadata)).not.toContain(ERROR_DESCRIPTION);
      expectNoSecrets(String(auditEntry?.metadata));
      const logs = loggedText(spy);
      expect(logs).toContain(
        '[google-routes] conexión marcada en error, requiere reconectar (invalid_grant).',
      );
      expectNoSecrets(logs);
      expect(logs).not.toContain(ERROR_DESCRIPTION);
    } finally {
      spy.mockRestore();
    }

    // El panel ya no finge connected: status error => reconectar.
    const statusRes = await w.req('/api/admin/google/status', { user: 'user-admin-a' });
    const statusBody = await jsonOf(statusRes);
    const doctor1 = statusBody.doctors.find((d: Row) => d.doctorId === 'doctor-1');
    expect(doctor1).toMatchObject({ connected: false, status: 'error' });

    // Reintentar sync sin reconectar: 409 honesto, no finge sincronizar.
    const again = await w.req('/api/admin/google/sync', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(again.status).toBe(409);
    expect((await jsonOf(again)).code).toBe('no_connection');
  });

  it('refresh transitorio (503): 502 reintentable y la conexión sigue connected', async () => {
    const w = await makeWorld();
    mockGoogleFetch({ tokenStatus: 503, tokenError: 'temporarily_unavailable' });
    await w.seedConnected('tenant-a', 'doctor-1', {}, { expiredAccessToken: true });
    const spy = spyConsoleError();
    try {
      const res = await w.req('/api/admin/google/sync', {
        user: 'user-admin-a',
        method: 'POST',
        body: { doctorId: 'doctor-1' },
      });
      expect(res.status).toBe(502);
      const text = await res.text();
      expectNoSecrets(text);
      expect(text).not.toContain(ERROR_DESCRIPTION);
      expect(JSON.parse(text)).toMatchObject({ code: 'google_sync_failed', ok: false });
      expect(w.db.connections.get('tenant-a:doctor-1')?.status).toBe('connected');
      const auditEntry = w.db.auditLog.find((a) => a.action === 'google.sync_manual');
      expect(String(auditEntry?.metadata)).toContain('"reason":"refresh_transient"');
      expectNoSecrets(loggedText(spy));
      expect(loggedText(spy)).not.toContain(ERROR_DESCRIPTION);
    } finally {
      spy.mockRestore();
    }
    const statusRes = await w.req('/api/admin/google/status', { user: 'user-admin-a' });
    const statusBody = await jsonOf(statusRes);
    const doctor1 = statusBody.doctors.find((d: Row) => d.doctorId === 'doctor-1');
    expect(doctor1).toMatchObject({ connected: true, status: 'connected' });
  });

  it('refresh falla en el adaptador pero la sonda ok: transitorio, no marca ni filtra tokens', async () => {
    const w = await makeWorld();
    // 1ª llamada (refresh del adaptador) 500; 2ª (sonda de clasificación) 200.
    mockGoogleFetch({ tokenStatusSequence: [500, 200] });
    const encrypted = await w.seedConnected('tenant-a', 'doctor-1', {}, {
      expiredAccessToken: true,
    });
    const spy = spyConsoleError();
    try {
      const res = await w.req('/api/admin/google/sync', {
        user: 'user-admin-a',
        method: 'POST',
        body: { doctorId: 'doctor-1' },
      });
      expect(res.status).toBe(502);
      const text = await res.text();
      expectNoSecrets(text);
      expect(JSON.parse(text).code).toBe('google_sync_failed');
      const conn = w.db.connections.get('tenant-a:doctor-1');
      expect(conn?.status).toBe('connected');
      expect(conn?.encrypted_tokens).toBe(encrypted);
      expectNoSecrets(loggedText(spy));
    } finally {
      spy.mockRestore();
    }
  });
});

describe('cierre adaptador Google (scopes, resurrección, purga, freno sistémico)', () => {
  it('consent granular sin un scope: missing_scopes y no guarda conexión', async () => {
    const w = await makeWorld();
    mockGoogleFetch({
      tokenScope: 'https://www.googleapis.com/auth/calendar.events',
    });
    const state = await createGoogleOAuthState(w.env, {
      tenantId: 'tenant-a',
      doctorId: 'doctor-1',
    });
    const res = await w.req(
      `/api/admin/google/callback?code=codigo-valido&state=${encodeURIComponent(state!)}`,
      { user: 'user-admin-a' },
    );
    expect(res.headers.get('location')).toBe(
      '/admin?google=error&reason=missing_scopes#sistema',
    );
    expect(w.db.connections.size).toBe(0);
  });

  it('scope omitido en token: se asumen los pedidos, incl. calendarlist', async () => {
    const w = await makeWorld();
    mockGoogleFetch({ tokenScope: null });
    const connected = await connectGoogleCalendar(
      w.env,
      { tenantId: 'tenant-a', doctorId: 'doctor-1' },
      'codigo-valido',
    );
    expect(connected.status).toBe('synced');
    const scopes = JSON.parse(
      String(w.db.connections.get('tenant-a:doctor-1')?.scopes),
    ) as string[];
    expect(scopes).toContain(
      'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
    );
    expect(scopes).toHaveLength(3);
  });

  it('doctora desactivada entre connect y callback: doctor_not_found, cero intercambio', async () => {
    const w = await makeWorld();
    const calls = mockGoogleFetch();
    const state = await createGoogleOAuthState(w.env, {
      tenantId: 'tenant-a',
      doctorId: 'doctor-inactiva',
    });
    const res = await w.req(
      `/api/admin/google/callback?code=codigo-valido&state=${encodeURIComponent(state!)}`,
      { user: 'user-admin-a' },
    );
    expect(res.headers.get('location')).toBe(
      '/admin?google=error&reason=doctor_not_found#sistema',
    );
    expect(calls).toHaveLength(0);
    expect(w.db.connections.size).toBe(0);
  });

  it('state con tenant/doctora vacíos no se emite', async () => {
    const w = await makeWorld();
    await expect(
      createGoogleOAuthState(w.env, { tenantId: '', doctorId: 'doctor-1' }),
    ).resolves.toBeNull();
    await expect(
      createGoogleOAuthState(w.env, { tenantId: 'tenant-a', doctorId: '  ' }),
    ).resolves.toBeNull();
  });

  it('evento borrado en Google resucita: PATCH 410 -> POST 409 -> PATCH confirmed', async () => {
    const w = await makeWorld();
    const calls = mockGoogleFetch({ eventStatusSequence: [410, 409, 200] });
    await w.seedConnected();
    w.seedFutureAppointment();
    const result = await syncAppointment(w.env, 'cita-1', 'update');
    expect(result.status).toBe('synced');
    const eventCalls = calls.filter((c) => c.url.includes('/events'));
    expect(eventCalls.map((c) => c.method)).toEqual(['PATCH', 'POST', 'PATCH']);
    for (const call of eventCalls) {
      const body = JSON.parse(call.body);
      expect(body.status).toBe('confirmed');
      expect(body.summary).toMatch(
        /^\d{1,2}:\d{2} [ap]m Ana María López García \/Messenger\/ana@example\.com\/Paquete Promoción$/,
      );
      expect(body.description).toContain('Teléfono: 4771234567');
      expect(call.body).not.toContain('Paciente Secreto');
    }
    // Idempotencia: el google_event_id guardado es el del cuerpo.
    const savedId = w.db.appointments[0].google_event_id;
    expect(savedId).toBe(JSON.parse(eventCalls[0].body).id);
    expect(result.googleEventId).toBe(savedId);
  });

  it('update y delete refrescan busy sin esperar al cron; create no', async () => {
    const w = await makeWorld();
    const calls = mockGoogleFetch();
    await w.seedConnected();
    w.seedFutureAppointment();
    const freeBusyCalls = () =>
      calls.filter((c) => c.url.includes('calendar/v3/freeBusy')).length;

    const created = await syncAppointment(w.env, 'cita-1', 'create');
    expect(created.status).toBe('synced');
    expect(freeBusyCalls()).toBe(0);

    const updated = await syncAppointment(w.env, 'cita-1', 'update');
    expect(updated.status).toBe('synced');
    expect(freeBusyCalls()).toBe(1);
    expect(w.db.busy).toHaveLength(1);

    const deleted = await syncAppointment(w.env, 'cita-1', 'delete');
    expect(deleted.status).toBe('deleted');
    expect(freeBusyCalls()).toBe(2);
  });

  it('freeBusy con clave resuelta distinta y duplicados: cuenta una vez, bloquea 30+10 tal cual', async () => {
    const w = await makeWorld();
    const start = '2026-12-08T22:40:00.000Z';
    const end = '2026-12-08T23:10:00.000Z'; // 30 min; los 10 de separación no ocupan
    mockGoogleFetch({
      freeBusyBody: {
        calendars: {
          'doctora@clinica.example': {
            busy: [
              { start, end },
              { start, end },
            ],
          },
        },
      },
    });
    await w.seedConnected();
    const result = await syncBusySlots(w.env, 'tenant-a', 'doctor-1');
    expect(result).toMatchObject({ status: 'synced', count: 1 });
    expect(w.db.busy).toHaveLength(1);
    expect(w.db.busy[0]).toMatchObject({ starts_at: start, ends_at: end });
  });

  it('conexión en error no sincroniza desde el adaptador: no_connection y cero fetch', async () => {
    const w = await makeWorld();
    const calls = mockGoogleFetch();
    await w.seedConnected('tenant-a', 'doctor-1', { status: 'error' });
    const result = await syncBusySlots(w.env, 'tenant-a', 'doctor-1');
    expect(result.status).toBe('no_connection');
    expect(calls).toHaveLength(0);
  });

  it('refresh concurrente con desconexión no resucita tokens purgados', async () => {
    const w = await makeWorld();
    await w.seedConnected('tenant-a', 'doctor-1', {}, { expiredAccessToken: true });
    mockGoogleFetch({
      onTokenFetch: () => {
        // Alguien desconecta mientras el refresh está en vuelo.
        const conn = w.db.connections.get('tenant-a:doctor-1')!;
        conn.status = 'disconnected';
        conn.encrypted_tokens = null;
      },
    });
    await syncBusySlots(w.env, 'tenant-a', 'doctor-1');
    const conn = w.db.connections.get('tenant-a:doctor-1');
    expect(conn?.status).toBe('disconnected');
    expect(conn?.encrypted_tokens).toBeNull();
  });

  it('disconnect del adaptador sin fila igual purga busy huérfanos', async () => {
    const w = await makeWorld();
    const calls = mockGoogleFetch();
    w.db.busy.push({
      tenant_id: 'tenant-a',
      doctor_id: 'doctor-1',
      external_id: 'huerfano',
      source: 'google_calendar',
    });
    w.db.doctors.find((d) => d.id === 'doctor-1')!.google_calendar_id = 'primary';
    const result = await disconnectGoogleCalendar(w.env, 'tenant-a', 'doctor-1');
    expect(result.status).toBe('no_connection');
    expect(w.db.busy).toHaveLength(0);
    expect(w.db.doctors.find((d) => d.id === 'doctor-1')?.google_calendar_id).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('backfill con refresh muerto se frena: no dispara un refresh por cita', async () => {
    const w = await makeWorld();
    const calls = mockGoogleFetch({ tokenStatus: 400 });
    await w.seedConnected('tenant-a', 'doctor-1', {}, { expiredAccessToken: true });
    for (let i = 0; i < 12; i++) {
      const starts = new Date(Date.now() + (3 + i) * 24 * 3600 * 1000);
      w.db.appointments.push({
        id: `cita-${i}`,
        tenant_id: 'tenant-a',
        doctor_id: 'doctor-1',
        service_id: 'servicio-1',
        patient_id: 'paciente-1',
        code: `PM-${i}`,
        starts_at: starts.toISOString(),
        ends_at: new Date(starts.getTime() + 40 * 60 * 1000).toISOString(),
        status: 'confirmed',
        google_event_id: null,
      });
    }
    const res = await w.req('/api/admin/google/sync', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(res.status).toBe(409);
    const body = await jsonOf(res);
    expect(body.code).toBe('google_reconnect_required');
    // Las 12 cuentan como no copiadas aunque solo se intentó un chunk.
    expect(body.appointmentsFailed).toBe(12);
    const tokenCalls = calls.filter((c) => c.url.includes('oauth2.googleapis.com/token'));
    // Chunk de 5 + freeBusy + sonda de clasificación, nunca 12+.
    expect(tokenCalls.length).toBeLessThanOrEqual(7);
  });
});

describe('reconciliación de espejos fantasma', () => {
  it('sync manual borra el espejo de una cita futura cancelada y lo desenlaza', async () => {
    const w = await makeWorld();
    const calls = mockGoogleFetch();
    await w.seedConnected();
    const starts = new Date(Date.now() + 3 * 24 * 3600 * 1000);
    w.db.appointments.push({
      id: 'cita-cancelada',
      tenant_id: 'tenant-a',
      doctor_id: 'doctor-1',
      service_id: 'servicio-1',
      patient_id: 'paciente-1',
      code: 'PM-9999',
      starts_at: starts.toISOString(),
      ends_at: new Date(starts.getTime() + 40 * 60 * 1000).toISOString(),
      status: 'cancelled',
      google_event_id: 'pmai-fantasma',
    });
    const res = await w.req('/api/admin/google/sync', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(res.status).toBe(200);
    const body = await jsonOf(res);
    expect(body).toMatchObject({ ok: true, appointmentsSynced: 1, appointmentsFailed: 0 });
    const deleteCall = calls.find((c) => c.method === 'DELETE');
    expect(deleteCall?.url).toContain('pmai-fantasma');
    expect(w.db.appointments[0].google_event_id).toBeNull();
  });
});

describe('cierre final Google (clave débil, primary, invalid_grant cron, carreras, demo)', () => {
  it('clave de cifrado débil: adaptador/cron no sincroniza ni inicia OAuth, cero fetch; disconnect igual purga y revoca', async () => {
    const w = await makeWorld({ TOKEN_ENCRYPTION_KEY: 'corta' });
    const calls = mockGoogleFetch();
    await w.seedConnected('tenant-a', 'doctor-1', {}, { expiredAccessToken: true });
    w.seedFutureAppointment();
    expect(isGoogleConfigured(w.env)).toBe(false);
    await expect(
      getGoogleAuthUrl(w.env, { tenantId: 'tenant-a', doctorId: 'doctor-1' }),
    ).resolves.toBeNull();
    expect((await syncBusySlots(w.env, 'tenant-a', 'doctor-1')).status).toBe(
      'not_configured',
    );
    expect((await syncAppointment(w.env, 'cita-1', 'upsert')).status).toBe(
      'not_configured',
    );
    expect(calls).toHaveLength(0);
    // La purga no depende de la fortaleza de la clave que cifró los
    // tokens: se descifra con ella, se revoca best-effort y se borra.
    const result = await disconnectGoogleCalendar(w.env, 'tenant-a', 'doctor-1');
    expect(result.status).toBe('deleted');
    expect(calls.filter((c) => c.url.includes('/revoke'))).toHaveLength(1);
    expect(w.db.connections.get('tenant-a:doctor-1')?.encrypted_tokens).toBeNull();
  });

  it('primary forzado: connect ignora calendarId ajeno y una fila secundaria no se usa ni se anuncia', async () => {
    const w = await makeWorld();
    const calls = mockGoogleFetch();
    const connected = await connectGoogleCalendar(
      w.env,
      { tenantId: 'tenant-a', doctorId: 'doctor-1', calendarId: 'secundario@clinica.example' },
      'codigo-valido',
    );
    expect(connected.status).toBe('synced');
    expect(w.db.connections.get('tenant-a:doctor-1')?.calendar_id).toBe('primary');
    expect(w.db.doctors.find((d) => d.id === 'doctor-1')?.google_calendar_id).toBe(
      'primary',
    );

    // Fila vieja/manual con calendario secundario: freeBusy pide primary.
    w.db.connections.get('tenant-a:doctor-1')!.calendar_id =
      'secundario@clinica.example';
    const result = await syncBusySlots(w.env, 'tenant-a', 'doctor-1');
    expect(result.status).toBe('synced');
    const freeBusyCall = calls.find((c) => c.url.includes('freeBusy'));
    expect(JSON.parse(freeBusyCall!.body).items).toEqual([{ id: 'primary' }]);
    const statusRes = await w.req('/api/admin/google/status', { user: 'user-admin-a' });
    const statusBody = await jsonOf(statusRes);
    expect(
      statusBody.doctors.find((d: Row) => d.doctorId === 'doctor-1')?.calendarId,
    ).toBe('primary');
  });

  it('invalid_grant desde el adaptador (vía cron/booking): marca error visible, busy previo intacto, sin filtrar detalle', async () => {
    const w = await makeWorld();
    const calls = mockGoogleFetch({ tokenStatus: 400 });
    await w.seedConnected('tenant-a', 'doctor-1', {}, { expiredAccessToken: true });
    w.db.busy.push({
      tenant_id: 'tenant-a',
      doctor_id: 'doctor-1',
      starts_at: '2026-12-08T16:00:00.000Z',
      ends_at: '2026-12-08T17:00:00.000Z',
      external_id: 'previo',
      source: 'google_calendar',
    });
    const spy = spyConsoleError();
    try {
      const result = await syncBusySlots(w.env, 'tenant-a', 'doctor-1');
      expect(result.status).toBe('no_connection');
      expect(result.detail).not.toContain(ERROR_DESCRIPTION);
      const conn = w.db.connections.get('tenant-a:doctor-1');
      expect(conn?.status).toBe('error');
      expect(conn?.last_sync_at).toBe('2026-12-07T12:00:00.000Z');
      expect(w.db.busy).toHaveLength(1);
      expect(w.db.integrations.get('tenant-a')?.status).toBe('disconnected');
      const logs = loggedText(spy);
      expect(logs).toContain(
        '[google-calendar] conexión marcada en error, requiere reconectar (invalid_grant).',
      );
      expectNoSecrets(logs);
      expect(logs).not.toContain(ERROR_DESCRIPTION);
    } finally {
      spy.mockRestore();
    }
    // Ya en error: el cron no sigue golpeando Google cada 15 min.
    const before = calls.length;
    expect((await syncBusySlots(w.env, 'tenant-a', 'doctor-1')).status).toBe(
      'no_connection',
    );
    expect(calls).toHaveLength(before);
  });

  it('desconexión durante freeBusy: el batch no resucita bloqueos ni last_sync_at', async () => {
    const w = await makeWorld();
    await w.seedConnected();
    mockGoogleFetch({
      onFreeBusyFetch: () => {
        const conn = w.db.connections.get('tenant-a:doctor-1')!;
        conn.status = 'disconnected';
        conn.encrypted_tokens = null;
        conn.last_sync_at = null;
        w.db.busy = [];
      },
    });
    const result = await syncBusySlots(w.env, 'tenant-a', 'doctor-1');
    expect(result.status).toBe('no_connection');
    expect(w.db.busy).toHaveLength(0);
    const conn = w.db.connections.get('tenant-a:doctor-1');
    expect(conn?.status).toBe('disconnected');
    expect(conn?.last_sync_at).toBeNull();
  });

  it('sonda de sync con refresh rotado: guarda el nuevo cifrado y sigue connected', async () => {
    const w = await makeWorld();
    const rotated = 'refresh-token-rotado-no-filtrar';
    mockGoogleFetch({
      tokenStatusSequence: [500, 200],
      tokenRefreshSequence: [undefined, rotated],
    });
    const encrypted = await w.seedConnected('tenant-a', 'doctor-1', {}, {
      expiredAccessToken: true,
    });
    const res = await w.req('/api/admin/google/sync', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(res.status).toBe(502);
    const text = await res.text();
    expectNoSecrets(text);
    expect(text).not.toContain(rotated);
    const conn = w.db.connections.get('tenant-a:doctor-1');
    expect(conn?.status).toBe('connected');
    expect(conn?.encrypted_tokens).not.toBe(encrypted);
    const parsed = JSON.parse(
      await decryptToken(w.env, String(conn?.encrypted_tokens)),
    ) as { refreshToken?: string };
    expect(parsed.refreshToken).toBe(rotated);
  });

  it('demo/contradicción en rutas: demoBlocked honesto, nunca conectado, cero fetch', async () => {
    const casos: { env: Partial<Env>; user: string }[] = [
      { env: { DEMO_MODE: 'true' }, user: 'user-demo-admin' },
      { env: { DEMO_MODE: 'true', APP_ENV: 'production' }, user: 'user-admin-a' },
    ];
    for (const caso of casos) {
      const w = await makeWorld(caso.env);
      const calls = mockGoogleFetch();
      await w.seedConnected();
      const statusRes = await w.req('/api/admin/google/status', { user: caso.user });
      const statusBody = await jsonOf(statusRes);
      expect(statusBody.configured).toBe(false);
      expect(statusBody.demoBlocked).toBe(true);
      expect(statusBody.missing).toEqual([]);
      expect(
        statusBody.doctors.find((d: Row) => d.doctorId === 'doctor-1'),
      ).toMatchObject({ connected: false, status: 'not_configured' });

      const connectRes = await w.req('/api/admin/google/connect', {
        user: caso.user,
        method: 'POST',
        body: { doctorId: 'doctor-1' },
      });
      expect(connectRes.status).toBe(503);
      expect(await jsonOf(connectRes)).toMatchObject({
        code: 'google_not_configured',
        demoBlocked: true,
      });

      const syncRes = await w.req('/api/admin/google/sync', {
        user: caso.user,
        method: 'POST',
        body: { doctorId: 'doctor-1' },
      });
      expect(syncRes.status).toBe(503);
      expect(await jsonOf(syncRes)).toMatchObject({
        code: 'google_not_configured',
        demoBlocked: true,
      });
      expect(calls).toHaveLength(0);
    }
  });
});

describe('re-auditoría espejo Google (espacios internos, carrera refresh/reconexión)', () => {
  it('client secret con espacio interno no configura: status/connect/adapter honestos, cero fetch', async () => {
    const w = await makeWorld({
      GOOGLE_CLIENT_SECRET: 'secreto mal copiado con espacios',
    });
    const calls = mockGoogleFetch();
    await w.seedConnected();
    expect(isGoogleConfigured(w.env)).toBe(false);
    await expect(
      getGoogleAuthUrl(w.env, { tenantId: 'tenant-a', doctorId: 'doctor-1' }),
    ).resolves.toBeNull();
    expect((await syncBusySlots(w.env, 'tenant-a', 'doctor-1')).status).toBe(
      'not_configured',
    );

    const statusRes = await w.req('/api/admin/google/status', { user: 'user-admin-a' });
    const statusBody = await jsonOf(statusRes);
    expect(statusBody.configured).toBe(false);
    expect(statusBody.missing).toEqual(['GOOGLE_CLIENT_SECRET']);
    expect(
      statusBody.doctors.find((d: Row) => d.doctorId === 'doctor-1'),
    ).toMatchObject({ connected: false, status: 'not_configured' });
    expect(JSON.stringify(statusBody)).not.toContain('secreto mal copiado');

    const connectRes = await w.req('/api/admin/google/connect', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(connectRes.status).toBe(503);
    expect(await jsonOf(connectRes)).toMatchObject({
      code: 'google_not_configured',
      missing: ['GOOGLE_CLIENT_SECRET'],
    });
    expect(calls).toHaveLength(0);
  });

  it('refresh en vuelo + reconexión: los tokens del grant viejo no pisan la conexión nueva', async () => {
    const w = await makeWorld();
    await w.seedConnected('tenant-a', 'doctor-1', {}, { expiredAccessToken: true });
    const newEncrypted = await encryptToken(
      w.env,
      JSON.stringify({
        accessToken: 'access-token-grant-nuevo',
        refreshToken: 'refresh-token-grant-nuevo',
        expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
      }),
    );
    mockGoogleFetch({
      onTokenFetch: () => {
        // Desconexión + reconexión (grant nuevo) mientras el refresh
        // del grant viejo está en vuelo.
        const conn = w.db.connections.get('tenant-a:doctor-1')!;
        conn.status = 'connected';
        conn.encrypted_tokens = newEncrypted;
      },
    });
    await syncBusySlots(w.env, 'tenant-a', 'doctor-1');
    const conn = w.db.connections.get('tenant-a:doctor-1');
    expect(conn?.status).toBe('connected');
    expect(conn?.encrypted_tokens).toBe(newEncrypted);
  });

  it('invalid_grant en vuelo + reconexión: el error del grant viejo no marca la conexión nueva', async () => {
    const w = await makeWorld();
    await w.seedConnected('tenant-a', 'doctor-1', {}, { expiredAccessToken: true });
    const newEncrypted = await encryptToken(
      w.env,
      JSON.stringify({
        accessToken: 'access-token-grant-nuevo',
        refreshToken: 'refresh-token-grant-nuevo',
        expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
      }),
    );
    mockGoogleFetch({
      tokenStatus: 400,
      onTokenFetch: () => {
        const conn = w.db.connections.get('tenant-a:doctor-1')!;
        conn.status = 'connected';
        conn.encrypted_tokens = newEncrypted;
      },
    });
    const result = await syncBusySlots(w.env, 'tenant-a', 'doctor-1');
    expect(result.status).toBe('no_connection');
    const conn = w.db.connections.get('tenant-a:doctor-1');
    expect(conn?.status).toBe('connected');
    expect(conn?.encrypted_tokens).toBe(newEncrypted);
    // Sin marca de error tampoco se voltea el espejo del panel.
    expect(w.db.integrations.get('tenant-a')?.status).not.toBe('disconnected');
  });

  it('sonda de sync invalid_grant + reconexión durante la sonda: no marca error la conexión nueva', async () => {
    const w = await makeWorld();
    await w.seedConnected('tenant-a', 'doctor-1', {}, { expiredAccessToken: true });
    const newEncrypted = await encryptToken(
      w.env,
      JSON.stringify({
        accessToken: 'access-token-grant-nuevo',
        refreshToken: 'refresh-token-grant-nuevo',
        expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
      }),
    );
    let tokenFetches = 0;
    mockGoogleFetch({
      // 1ª llamada: refresh del adaptador transitorio (500).
      // 2ª llamada: sonda de la ruta, invalid_grant del grant viejo.
      tokenStatusSequence: [500, 400],
      onTokenFetch: () => {
        tokenFetches += 1;
        if (tokenFetches === 2) {
          const conn = w.db.connections.get('tenant-a:doctor-1')!;
          conn.status = 'connected';
          conn.encrypted_tokens = newEncrypted;
        }
      },
    });
    const res = await w.req('/api/admin/google/sync', {
      user: 'user-admin-a',
      method: 'POST',
      body: { doctorId: 'doctor-1' },
    });
    expect(res.status).toBe(409);
    const conn = w.db.connections.get('tenant-a:doctor-1');
    expect(conn?.status).toBe('connected');
    expect(conn?.encrypted_tokens).toBe(newEncrypted);
  });
});
