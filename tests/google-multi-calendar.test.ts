/**
 * Multi-calendario Google: freeBusy sobre TODOS los calendarios de
 * bloqueo, escritura en UN destino, default primary compatible y
 * fail-closed si un calendario de bloqueo falla. Mocks, sin red real.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  encryptToken,
  GOOGLE_CALENDAR_LIST_SCOPE,
  GOOGLE_REQUIRED_SCOPES,
  GOOGLE_SCOPES,
  listGoogleCalendars,
  loadGoogleCalendarSelection,
  normalizeGoogleCalendarSelection,
  saveGoogleCalendarSelection,
  syncAppointment,
  syncBusySlots,
} from '../worker/integrations/google-calendar';
import type { IntegrationEnv } from '../worker/integrations/types';

afterEach(() => vi.unstubAllGlobals());

const TOKEN_KEY = 'clave-de-cifrado-google-de-prueba-32+';
const SECONDARY = 'ginecologia@group.calendar.google.com';

function stubDb(handler: (sql: string, binds: unknown[]) => { first?: unknown; changes?: number }) {
  const calls: { sql: string; binds: unknown[] }[] = [];
  const db = {
    prepare(sql: string) {
      let binds: unknown[] = [];
      const stmt = {
        bind(...b: unknown[]) { binds = b; return stmt; },
        async first() { calls.push({ sql, binds }); return handler(sql, binds).first ?? null; },
        async all() { calls.push({ sql, binds }); return { results: [] }; },
        async run() {
          calls.push({ sql, binds });
          return { meta: { changes: handler(sql, binds).changes ?? 1 } };
        },
      };
      return stmt;
    },
    async batch(stmts: unknown[]) {
      calls.push({ sql: 'BATCH', binds: [stmts.length] });
      return stmts.map(() => ({ meta: { changes: 1 } }));
    },
  };
  return { db: db as unknown as D1Database, calls };
}

async function makeEnv(opts: {
  selection?: { busy: string[]; write: string } | null;
  scopes?: string[];
} = {}) {
  const base: IntegrationEnv = {
    DB: {} as D1Database,
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    GOOGLE_CLIENT_ID: 'client-id-falso',
    GOOGLE_CLIENT_SECRET: 'client-secret-falso',
    GOOGLE_REDIRECT_URI: 'https://app.example/api/admin/google/callback',
    TOKEN_ENCRYPTION_KEY: TOKEN_KEY,
  };
  const encrypted = await encryptToken(base, JSON.stringify({
    accessToken: 'access-falso',
    refreshToken: 'refresh-falso',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  }));
  const configJson = opts.selection
    ? JSON.stringify({
        calendars: {
          'doctor-1': {
            busy_calendar_ids: opts.selection.busy,
            write_calendar_id: opts.selection.write,
          },
        },
      })
    : JSON.stringify({ note: 'sin selección' });
  const { db, calls } = stubDb((sql) => {
    if (sql.includes('google_calendar_connections')) {
      return {
        first: {
          calendar_id: 'primary',
          encrypted_tokens: encrypted,
          status: 'connected',
          scopes: JSON.stringify(opts.scopes ?? GOOGLE_SCOPES),
        },
      };
    }
    if (sql.includes('FROM integrations')) {
      return { first: { config_json: configJson, status: 'connected' } };
    }
    if (sql.includes('FROM settings')) {
      return { first: { value: JSON.stringify({ horizonDays: 60 }) } };
    }
    if (sql.includes('FROM appointments')) {
      const start = new Date(Date.now() + 86400_000).toISOString();
      const end = new Date(Date.now() + 86400_000 + 2400_000).toISOString();
      return {
        first: {
          id: 'appt-1', tenant_id: 'tenant-1', doctor_id: 'doctor-1',
          service_id: 'svc-1', starts_at: start, ends_at: end,
          status: 'confirmed', folio: 'PM-TEST', google_event_id: null, source: 'messenger',
        },
      };
    }
    if (sql.includes('FROM patients')) {
      return { first: {
        full_name: 'Ana María López García', phone: '4771234567',
        email: 'ana@example.com', messenger_psid: 'psid-ana',
      } };
    }
    if (sql.includes('FROM services')) return { first: { name: 'Chequeo ginecológico completo' } };
    return {};
  });
  return { env: { ...base, DB: db }, calls };
}

describe('Google multi-calendario', () => {
  it('scopes: calendarlist se pide pero no es requerido para conexiones viejas', () => {
    expect(GOOGLE_SCOPES).toContain(GOOGLE_CALENDAR_LIST_SCOPE);
    expect(GOOGLE_REQUIRED_SCOPES).not.toContain(GOOGLE_CALENDAR_LIST_SCOPE);
    expect(GOOGLE_REQUIRED_SCOPES).toHaveLength(2);
  });

  it('sin selección guardada: default primary compatible', async () => {
    const { env } = await makeEnv({ selection: null });
    await expect(loadGoogleCalendarSelection(env, 'tenant-1', 'doctor-1'))
      .resolves.toEqual({ busyCalendarIds: ['primary'], writeCalendarId: 'primary' });
    expect(normalizeGoogleCalendarSelection({ busy_calendar_ids: ['x y', ''] }))
      .toEqual({ busyCalendarIds: ['primary'], writeCalendarId: 'primary' });
  });

  it('freeBusy consulta todos los calendarios de bloqueo y une intervalos', async () => {
    const { env, calls } = await makeEnv({
      selection: { busy: ['primary', SECONDARY], write: SECONDARY },
    });
    let body: { items: { id: string }[] } | undefined;
    const s1 = new Date(Date.now() + 86400_000).toISOString();
    const e1 = new Date(Date.now() + 86400_000 + 2400_000).toISOString();
    const s2 = new Date(Date.now() + 2 * 86400_000).toISOString();
    const e2 = new Date(Date.now() + 2 * 86400_000 + 2400_000).toISOString();
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
      body = JSON.parse(init.body);
      return Response.json({
        calendars: {
          primary: { busy: [{ start: s1, end: e1 }] },
          [SECONDARY]: { busy: [{ start: s2, end: e2 }, { start: s1, end: e1 }] },
        },
      });
    }));
    const result = await syncBusySlots(env, 'tenant-1', 'doctor-1');
    expect(result.status).toBe('synced');
    expect(body?.items).toEqual([{ id: 'primary' }, { id: SECONDARY }]);
    // Duplicado exacto entre calendarios cuenta una vez: 2 intervalos.
    expect(result.count).toBe(2);
    expect(calls.some((c) => c.sql === 'BATCH')).toBe(true);
  });

  it('freeBusy resuelve alias primary a su clave real junto a un secundario', async () => {
    const { env } = await makeEnv({
      selection: { busy: ['primary', SECONDARY], write: SECONDARY },
    });
    const s1 = new Date(Date.now() + 86400_000).toISOString();
    const e1 = new Date(Date.now() + 86400_000 + 2400_000).toISOString();
    const s2 = new Date(Date.now() + 2 * 86400_000).toISOString();
    const e2 = new Date(Date.now() + 2 * 86400_000 + 2400_000).toISOString();
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      calendars: {
        // Google devuelve el principal bajo su correo, no 'primary'.
        'dra@example.com': { busy: [{ start: s1, end: e1 }] },
        [SECONDARY]: { busy: [{ start: s2, end: e2 }] },
      },
    })));
    const result = await syncBusySlots(env, 'tenant-1', 'doctor-1');
    expect(result.status).toBe('synced');
    expect(result.count).toBe(2);
  });

  it('fail-closed: alias primary sin entrada sobrante no inventa emparejado', async () => {
    const { env, calls } = await makeEnv({
      selection: { busy: ['primary', SECONDARY], write: 'primary' },
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      calendars: { [SECONDARY]: { busy: [] } },
    })));
    const result = await syncBusySlots(env, 'tenant-1', 'doctor-1');
    expect(result.status).toBe('failed');
    expect(calls.some((c) => c.sql === 'BATCH')).toBe(false);
  });

  it('fail-closed: un calendario de bloqueo con error no toca bloqueos', async () => {
    const { env, calls } = await makeEnv({
      selection: { busy: ['primary', SECONDARY], write: 'primary' },
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      calendars: {
        primary: { busy: [] },
        [SECONDARY]: { errors: [{ domain: 'global', reason: 'notFound' }] },
      },
    })));
    const result = await syncBusySlots(env, 'tenant-1', 'doctor-1');
    expect(result.status).toBe('failed');
    expect(calls.some((c) => c.sql === 'BATCH')).toBe(false);
  });

  it('fail-closed: falta la entrada de un calendario de bloqueo', async () => {
    const { env, calls } = await makeEnv({
      selection: { busy: ['primary', SECONDARY], write: 'primary' },
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      calendars: { primary: { busy: [] } },
    })));
    const result = await syncBusySlots(env, 'tenant-1', 'doctor-1');
    expect(result.status).toBe('failed');
    expect(calls.some((c) => c.sql === 'BATCH')).toBe(false);
  });

  it('escritura espejo va solo al calendario destino elegido', async () => {
    const { env } = await makeEnv({
      selection: { busy: ['primary', SECONDARY], write: SECONDARY },
    });
    const urls: string[] = [];
    const bodies: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      urls.push(`${init?.method ?? 'GET'} ${url}`);
      bodies.push(String(init?.body ?? ''));
      return Response.json({ id: 'evt-1', status: 'confirmed' }, { status: 200 });
    }));
    const result = await syncAppointment(env, 'appt-1', 'create');
    expect(result.status).toBe('synced');
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((u) => u.includes(encodeURIComponent(SECONDARY)))).toBe(true);
    expect(urls.some((u) => u.includes('/calendars/primary/'))).toBe(false);
    expect(JSON.parse(bodies[0]).summary).toMatch(
      /^\d{1,2}:\d{2} [ap]m Ana María López García \/Messenger\/ana@example\.com\/Paquete Promoción$/,
    );
  });

  it('listar calendarios sin scope calendarlist: pide reconectar, cero fetch', async () => {
    const { env } = await makeEnv({ scopes: [...GOOGLE_REQUIRED_SCOPES] });
    const fetchMock = vi.fn(async () => Response.json({ items: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await listGoogleCalendars(env, 'tenant-1', 'doctor-1');
    expect(result.status).toBe('failed');
    if (result.status !== 'synced') {
      expect(result.code).toBe('missing_calendar_list_scope');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('listar calendarios con scope devuelve id/nombre/primary y selección', async () => {
    const { env } = await makeEnv({
      selection: { busy: [SECONDARY], write: SECONDARY },
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      items: [
        { id: 'dra@example.com', summary: 'Dra.Blanca Carranza', primary: true, accessRole: 'owner' },
        { id: SECONDARY, summary: 'GINECOLOGIA INTEGRAL', accessRole: 'owner' },
        { id: 'id con espacios', summary: 'basura', accessRole: 'reader' },
      ],
    })));
    const result = await listGoogleCalendars(env, 'tenant-1', 'doctor-1');
    expect(result.status).toBe('synced');
    if (result.status === 'synced') {
      expect(result.calendars).toHaveLength(2);
      expect(result.calendars[1].summary).toBe('GINECOLOGIA INTEGRAL');
      expect(result.selection).toEqual({
        busyCalendarIds: [SECONDARY], writeCalendarId: SECONDARY,
      });
    }
  });

  it('guardar selección persiste busy/write por doctora en config_json', async () => {
    const { env, calls } = await makeEnv({ selection: null });
    const ok = await saveGoogleCalendarSelection(env, 'tenant-1', 'doctor-1', {
      busyCalendarIds: ['primary', SECONDARY],
      writeCalendarId: SECONDARY,
    });
    expect(ok).toBe(true);
    const insert = calls.find((c) => c.sql.includes('INSERT INTO integrations'));
    const config = JSON.parse(String(insert?.binds[3]));
    expect(config.calendars['doctor-1']).toEqual({
      busy_calendar_ids: ['primary', SECONDARY],
      write_calendar_id: SECONDARY,
    });
  });
});
