/**
 * Multi-calendario Google: freeBusy sobre TODOS los calendarios de
 * bloqueo, escritura en UN destino, default primary compatible y
 * fail-closed si un calendario de bloqueo falla. Mocks, sin red real.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  encryptToken,
  evaluateGoogleBusyFreshness,
  getGoogleBusyFreshness,
  getGoogleCalendarHealth,
  GOOGLE_CALENDAR_LIST_SCOPE,
  GOOGLE_REQUIRED_SCOPES,
  GOOGLE_SCOPES,
  listGoogleCalendars,
  loadGoogleCalendarSelection,
  normalizeGoogleCalendarSelection,
  reconcileGoogleAppointments,
  saveGoogleCalendarSelection,
  syncAppointment,
  syncBusySlots,
} from '../worker/integrations/google-calendar';
import type { IntegrationEnv } from '../worker/integrations/types';

afterEach(() => vi.unstubAllGlobals());

const TOKEN_KEY = 'clave-de-cifrado-google-de-prueba-32+';
const SECONDARY = 'ginecologia@group.calendar.google.com';

function stubDb(handler: (sql: string, binds: unknown[]) => { first?: unknown; all?: unknown[]; changes?: number }) {
  const calls: { sql: string; binds: unknown[] }[] = [];
  const db = {
    prepare(sql: string) {
      let binds: unknown[] = [];
      const stmt = {
        bind(...b: unknown[]) { binds = b; return stmt; },
        async first() { calls.push({ sql, binds }); return handler(sql, binds).first ?? null; },
        async all() { calls.push({ sql, binds }); return { results: handler(sql, binds).all ?? [] }; },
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
  previousWrite?: string[];
  lastSyncAt?: string | null;
  issuedAt?: string;
  connStatus?: string;
  pendingAppointments?: { id: string; status: string; google_event_id: string | null }[];
  apptGoogleEventId?: string | null;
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
    ...(opts.issuedAt ? { issuedAt: opts.issuedAt } : {}),
  }));
  const configJson = opts.selection
    ? JSON.stringify({
        calendars: {
          'doctor-1': {
            busy_calendar_ids: opts.selection.busy,
            write_calendar_id: opts.selection.write,
            ...(opts.previousWrite
              ? { previous_write_calendar_ids: opts.previousWrite }
              : {}),
          },
        },
      })
    : JSON.stringify({ note: 'sin selección' });
  let currentConfigJson = configJson;
  const { db, calls } = stubDb((sql, binds) => {
    if (sql.includes('INSERT INTO integrations')) {
      currentConfigJson = String(binds[3]);
      return {};
    }
    if (sql.includes('SELECT id, status, google_event_id FROM appointments')) {
      return { all: opts.pendingAppointments ?? [] };
    }
    if (sql.includes('google_calendar_connections')) {
      return {
        first: {
          calendar_id: 'primary',
          encrypted_tokens: encrypted,
          status: opts.connStatus ?? 'connected',
          scopes: JSON.stringify(opts.scopes ?? GOOGLE_SCOPES),
          last_sync_at: opts.lastSyncAt ?? null,
          has_tokens: 1,
        },
      };
    }
    if (sql.includes('FROM integrations')) {
      return { first: { config_json: currentConfigJson, status: 'connected' } };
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
          status: 'confirmed', folio: 'PM-TEST',
          google_event_id: opts.apptGoogleEventId ?? null, source: 'messenger',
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
    expect(JSON.parse(bodies[0]).visibility).toBe('private');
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
      // Destino viejo registrado para limpiar espejos sin duplicar.
      previous_write_calendar_ids: ['primary'],
    });
  });
});

describe('Google frescura busy / outbox / destino / OAuth', () => {
  const NOW = new Date('2026-12-15T12:00:00.000Z').getTime();
  const ago = (ms: number) => new Date(NOW - ms).toISOString();

  it('frescura: reciente no bloquea; vieja/nunca/inválida bloquea; sin conexión no', () => {
    const fresh = evaluateGoogleBusyFreshness({
      connected: true, hasTokens: true, busySyncedAt: ago(29 * 60_000), nowMs: NOW,
    });
    expect(fresh).toMatchObject({ fresh: true, blocksAvailability: false, reason: 'fresh' });
    expect(evaluateGoogleBusyFreshness({
      connected: true, hasTokens: true, busySyncedAt: ago(30 * 60_000), nowMs: NOW,
    }).blocksAvailability).toBe(false);
    expect(evaluateGoogleBusyFreshness({
      connected: true, hasTokens: true, busySyncedAt: ago(31 * 60_000), nowMs: NOW,
    })).toMatchObject({ blocksAvailability: true, reason: 'stale' });
    expect(evaluateGoogleBusyFreshness({
      connected: true, hasTokens: true, busySyncedAt: null, nowMs: NOW,
    })).toMatchObject({ blocksAvailability: true, reason: 'never_synced' });
    expect(evaluateGoogleBusyFreshness({
      connected: true, hasTokens: true, busySyncedAt: 'basura', nowMs: NOW,
    })).toMatchObject({ blocksAvailability: true, reason: 'invalid_timestamp' });
    expect(evaluateGoogleBusyFreshness({
      connected: false, busySyncedAt: null, nowMs: NOW,
    })).toMatchObject({ applicable: false, blocksAvailability: false });
    // Error con busy reciente no rompe la prueba; al envejecer bloquea.
    expect(evaluateGoogleBusyFreshness({
      connected: false, connectionError: true, hasTokens: true,
      busySyncedAt: ago(5 * 60_000), nowMs: NOW,
    }).blocksAvailability).toBe(false);
    expect(evaluateGoogleBusyFreshness({
      connected: false, connectionError: true, hasTokens: true,
      busySyncedAt: ago(31 * 60_000), nowMs: NOW,
    }).blocksAvailability).toBe(true);
  });

  it('getGoogleBusyFreshness lee last_sync_at como busy_synced_at', async () => {
    const recent = await makeEnv({ lastSyncAt: new Date(Date.now() - 60_000).toISOString() });
    await expect(getGoogleBusyFreshness(recent.env, 'tenant-1', 'doctor-1'))
      .resolves.toMatchObject({ fresh: true, blocksAvailability: false });
    const stale = await makeEnv({ lastSyncAt: new Date(Date.now() - 31 * 60_000).toISOString() });
    await expect(getGoogleBusyFreshness(stale.env, 'tenant-1', 'doctor-1'))
      .resolves.toMatchObject({ fresh: false, blocksAvailability: true, reason: 'stale' });
    const never = await makeEnv({ lastSyncAt: null });
    await expect(getGoogleBusyFreshness(never.env, 'tenant-1', 'doctor-1'))
      .resolves.toMatchObject({ blocksAvailability: true, reason: 'never_synced' });
  });

  it('syncBusySlots registra busy_synced_at; syncAppointment no lo mueve', async () => {
    const { env, calls } = await makeEnv({
      selection: { busy: ['primary'], write: 'primary' },
    });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('freeBusy')) {
        return Response.json({ calendars: { primary: { busy: [] } } });
      }
      return Response.json({ id: 'evt-1', status: 'confirmed' });
    }));
    const busy = await syncBusySlots(env, 'tenant-1', 'doctor-1');
    expect(busy.status).toBe('synced');
    expect(busy.busySyncedAt).toBeTruthy();
    expect(calls.some((c) =>
      c.sql.includes('SET last_sync_at = ?') && c.binds[0] === busy.busySyncedAt,
    )).toBe(true);

    const before = calls.length;
    const created = await syncAppointment(env, 'appt-1', 'create');
    expect(created.status).toBe('synced');
    expect(calls.slice(before).some((c) => c.sql.includes('last_sync_at'))).toBe(false);
  });

  it('outbox: syncBusySlots reconcilia activa sin espejo y refresca busy', async () => {
    const { env } = await makeEnv({
      selection: { busy: ['primary'], write: 'primary' },
      pendingAppointments: [
        { id: 'appt-1', status: 'confirmed', google_event_id: null },
      ],
    });
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string }) => {
      urls.push(`${init?.method ?? 'GET'} ${url}`);
      if (String(url).includes('freeBusy')) {
        return Response.json({ calendars: { primary: { busy: [] } } });
      }
      return Response.json({ id: 'evt-1', status: 'confirmed' });
    }));
    const result = await syncBusySlots(env, 'tenant-1', 'doctor-1');
    expect(result.status).toBe('synced');
    expect(result.reconciliation).toMatchObject({ attempted: 1, synced: 1, failed: 0 });
    expect(urls.filter((u) => u.includes('freeBusy'))).toHaveLength(2);
    expect(urls.some((u) => u.startsWith('POST') && u.includes('/calendars/primary/events'))).toBe(true);
  });

  it('outbox: cancelada con espejo se borra en reconciliación', async () => {
    const { env } = await makeEnv({
      selection: { busy: ['primary'], write: 'primary' },
      pendingAppointments: [
        { id: 'appt-1', status: 'cancelled', google_event_id: 'evt-viejo' },
      ],
      apptGoogleEventId: 'evt-viejo',
    });
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string }) => {
      urls.push(`${init?.method ?? 'GET'} ${url}`);
      if (String(url).includes('freeBusy')) {
        return Response.json({ calendars: { primary: { busy: [] } } });
      }
      return new Response(null, { status: 204 });
    }));
    const result = await reconcileGoogleAppointments(env, 'tenant-1', 'doctor-1');
    expect(result).toMatchObject({ attempted: 1, synced: 1, failed: 0 });
    expect(urls.some((u) => u.startsWith('DELETE') && u.includes('evt-viejo'))).toBe(true);
  });

  it('update rechazado por Google desenlaza google_event_id (pendiente)', async () => {
    const { env, calls } = await makeEnv({
      selection: { busy: ['primary'], write: 'primary' },
      apptGoogleEventId: 'evt-viejo',
    });
    vi.stubGlobal('fetch', vi.fn(async () =>
      Response.json({ error: 'boom' }, { status: 500 })));
    const result = await syncAppointment(env, 'appt-1', 'update');
    expect(result.status).toBe('failed');
    expect(calls.some((c) =>
      c.sql.includes('UPDATE appointments SET google_event_id = NULL'),
    )).toBe(true);
  });

  it('cambio de destino: crea en el nuevo antes de borrar el viejo y limpia el registro', async () => {
    const { env, calls } = await makeEnv({
      selection: { busy: ['primary'], write: 'primary' },
      pendingAppointments: [
        { id: 'appt-1', status: 'confirmed', google_event_id: 'evt-1' },
      ],
      apptGoogleEventId: 'evt-1',
    });
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string }) => {
      urls.push(`${init?.method ?? 'GET'} ${url}`);
      return Response.json({ id: 'evt-1', status: 'confirmed' });
    }));
    const ok = await saveGoogleCalendarSelection(env, 'tenant-1', 'doctor-1', {
      busyCalendarIds: ['primary', SECONDARY],
      writeCalendarId: SECONDARY,
    });
    expect(ok).toBe(true);
    const upsertIdx = urls.findIndex((u) =>
      u.includes(`/calendars/${encodeURIComponent(SECONDARY)}/events`));
    const deleteOldIdx = urls.findIndex((u) =>
      u.startsWith('DELETE') && u.includes('/calendars/primary/events/evt-1'));
    expect(upsertIdx).toBeGreaterThanOrEqual(0);
    expect(deleteOldIdx).toBeGreaterThan(upsertIdx);
    // Frescura invalidada hasta el próximo freeBusy.
    expect(calls.some((c) => c.sql.includes('SET last_sync_at = NULL'))).toBe(true);
    // Registro de destino viejo limpio tras migrar (último config guardado
    // en el stub sigue siendo el de selección; la limpieza re-lee el stub,
    // así que se verifica la llamada de limpieza sin previous).
    const inserts = calls.filter((c) => c.sql.includes('INSERT INTO integrations'));
    expect(inserts.length).toBeGreaterThanOrEqual(2);
    const lastConfig = JSON.parse(String(inserts[inserts.length - 1].binds[3]));
    expect(lastConfig.calendars['doctor-1']).toEqual({
      busy_calendar_ids: ['primary', SECONDARY],
      write_calendar_id: SECONDARY,
    });
  });

  it('destino viejo que no se puede borrar queda registrado para reintento', async () => {
    const { env } = await makeEnv({
      selection: { busy: [SECONDARY], write: SECONDARY },
      previousWrite: ['primary'],
      pendingAppointments: [
        { id: 'appt-1', status: 'confirmed', google_event_id: 'evt-1' },
      ],
      apptGoogleEventId: 'evt-1',
    });
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: { method?: string }) => {
      if (init?.method === 'DELETE') {
        return Response.json({ error: 'boom' }, { status: 500 });
      }
      return Response.json({ id: 'evt-1', status: 'confirmed' });
    }));
    const result = await reconcileGoogleAppointments(env, 'tenant-1', 'doctor-1');
    expect(result).toMatchObject({ attempted: 1, synced: 0, failed: 1 });
    expect(result.previousWriteCalendarIds).toEqual(['primary']);
  });

  it('re-guardar la misma selección no invalida frescura ni sale a Google', async () => {
    const { env, calls } = await makeEnv({
      selection: { busy: ['primary'], write: 'primary' },
    });
    const fetchMock = vi.fn(async () => Response.json({}));
    vi.stubGlobal('fetch', fetchMock);
    const ok = await saveGoogleCalendarSelection(env, 'tenant-1', 'doctor-1', {
      busyCalendarIds: ['primary'],
      writeCalendarId: 'primary',
    });
    expect(ok).toBe(true);
    expect(calls.some((c) => c.sql.includes('last_sync_at = NULL'))).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('health OAuth: refresh viejo avisa reconectar; sin issuedAt no recomienda', async () => {
    const old = await makeEnv({
      lastSyncAt: new Date().toISOString(),
      issuedAt: new Date(Date.now() - 6 * 86_400_000).toISOString(),
    });
    const healthOld = await getGoogleCalendarHealth(old.env, 'tenant-1', 'doctor-1');
    expect(healthOld.oauth).toMatchObject({
      oauthAlert: 'reconnect_soon', reconnectRecommended: true, refreshTokenAgeDays: 6,
    });
    expect(healthOld.busy.blocksAvailability).toBe(false);

    const legacy = await makeEnv({ lastSyncAt: new Date().toISOString() });
    const healthLegacy = await getGoogleCalendarHealth(legacy.env, 'tenant-1', 'doctor-1');
    expect(healthLegacy.oauth).toMatchObject({
      oauthAlert: 'refresh_token_age_unknown', reconnectRecommended: false,
    });
  });
});
