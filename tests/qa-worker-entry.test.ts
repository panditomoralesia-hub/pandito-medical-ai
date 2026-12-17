// QA entry Worker (worker/index.ts importado de verdad, sin red ni
// secretos reales): cierre verificable del montaje único.
// 1) GET /api/health honesto: demo fail-closed con la misma regla del
//    login demo (solo DEMO_MODE=true o APP_ENV=demo y sin señal
//    negativa; contradicción = no demo), env desconocido sin eco ni
//    disfraz, bindings solo booleanos de forma utilizable y 503 si
//    falta alguno del contrato (DB/MEDIA/ASSETS). Health no promete
//    integraciones: ni con claves presentes ni sin ellas afirma que
//    DeepSeek/Resend/Google estén conectados (DeepSeek con saldo pero
//    sin clave, Resend sin clave/dominio, Google espejo opcional
//    desconectado: nada de eso sale en health).
// 2) Errores JSON genéricos {error, code} sin filtrar mensaje, stack,
//    PII ni secretos (respuesta ni log); ApiError curado conserva
//    status/código.
// 3) Cache-Control no-store + nosniff en toda /api/* (health, 404,
//    CSRF, auth, webhook, callback Google, errores) y en los JSON de
//    error fuera de /api.
// 4) Mutaciones fuera de /api no caen a la SPA; fallback SPA solo
//    GET/HEAD vía ASSETS; sin ASSETS utilizable (ausente, fetch no
//    función, getter que truena o no resuelve Response), 503 genérico
//    assets_unavailable; fetch conserva su this.
// 5) Montaje público/auth/admin/google/webhook Messenger sin
//    duplicados, google antes que admin (callback con redirect, no
//    401 JSON), CSRF requireSameOrigin en /api/auth/* y /api/admin/*
//    (incluye google) antes de los routers; público y webhook fuera.
// 6) Cron: catch final ante rechazo, throw síncrono y waitUntil que
//    truena al registrar, logs solo con nombre saneado
//    (processNotificationJobs mockeado: el motor de
//    notificaciones/Google tiene su propia cobertura qa-*).
// 7) Sin automatización WhatsApp en el entry: ni ruta, ni wa.me, ni
//    nombres de secretos de integración en worker/index.ts (el único
//    WhatsApp del producto es el contacto público 956 509 1964 en la
//    superficie pública, fuera de este archivo).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Env } from '../worker/lib/types';
import { ApiError } from '../worker/lib/errors';

const cronMock = vi.hoisted(() => vi.fn());
vi.mock('../worker/integrations/cron', () => ({
  processNotificationJobs: cronMock,
}));

import worker from '../worker/index';

const HOST = 'https://clinica.example';
const ctx = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

function makeEnv(overrides: Record<string, unknown> = {}) {
  const assetsFetch = vi.fn(
    async (req: Request) =>
      new Response(`SPA:${new URL(req.url).pathname}`, {
        headers: { 'content-type': 'text/html', 'x-assets': 'si' },
      }),
  );
  const dbPrepare = vi.fn(() => ({}));
  const env = {
    DB: { prepare: dbPrepare },
    MEDIA: { get: async () => null, put: async () => ({}) },
    ASSETS: { fetch: assetsFetch },
    APP_ENV: 'demo',
    DEMO_MODE: 'true',
    TIMEZONE: 'America/Mexico_City',
    ...overrides,
  } as unknown as Env;
  return { env, assetsFetch, dbPrepare };
}

const call = (path: string, init: RequestInit = {}, env: Env = makeEnv().env) =>
  worker.fetch(new Request(`${HOST}${path}`, init), env, ctx);

function expectNoStore(res: Response) {
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
}

beforeEach(() => {
  cronMock.mockReset();
  cronMock.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

/* ---------------- 1) Health: demo fail-closed + env honesto ---------------- */

describe('QA worker-entry: GET /api/health demo fail-closed y env sin disfraz', () => {
  // Misma regla que bloquea el login de cuentas demo (demo-guard):
  // demo solo con señal positiva explícita y sin señal negativa.
  it.each([
    { appEnv: 'demo', demoMode: 'true', demo: true, envField: 'demo' },
    { appEnv: 'demo', demoMode: undefined, demo: true, envField: 'demo' },
    { appEnv: undefined, demoMode: 'true', demo: true, envField: 'unknown' },
    { appEnv: 'staging', demoMode: 'true', demo: true, envField: 'staging' },
    { appEnv: ' DEMO ', demoMode: ' TRUE ', demo: true, envField: 'demo' },
    // Contradicción: la señal negativa gana, health dice no demo.
    { appEnv: 'production', demoMode: 'true', demo: false, envField: 'production' },
    { appEnv: 'demo', demoMode: 'false', demo: false, envField: 'demo' },
    { appEnv: 'Production', demoMode: 'true', demo: false, envField: 'production' },
    // Sin señal explícita o con valores no estándar: no es demo.
    { appEnv: 'production', demoMode: 'false', demo: false, envField: 'production' },
    { appEnv: undefined, demoMode: undefined, demo: false, envField: 'unknown' },
    { appEnv: '', demoMode: '', demo: false, envField: 'unknown' },
    { appEnv: 'staging', demoMode: undefined, demo: false, envField: 'staging' },
    { appEnv: 'development', demoMode: undefined, demo: false, envField: 'development' },
    { appEnv: 'prod', demoMode: 'yes', demo: false, envField: 'unknown' },
    { appEnv: undefined, demoMode: '1', demo: false, envField: 'unknown' },
  ])(
    'APP_ENV=$appEnv DEMO_MODE=$demoMode -> demo=$demo env=$envField',
    async ({ appEnv, demoMode, demo, envField }) => {
      const { env } = makeEnv({ APP_ENV: appEnv, DEMO_MODE: demoMode });
      const res = await call('/api/health', {}, env);
      expect(res.status).toBe(200);
      expectNoStore(res);
      const body = (await res.json()) as { demo: boolean; env: string };
      expect(body.demo).toBe(demo);
      expect(body.env).toBe(envField);
    },
  );

  it('env desconocido no se ecoa: sale unknown y el valor crudo no aparece', async () => {
    const { env } = makeEnv({ APP_ENV: 'valor-interno-no-reflejar', DEMO_MODE: undefined });
    const res = await call('/api/health', {}, env);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ env: 'unknown', demo: false });
    expect(text).not.toContain('valor-interno-no-reflejar');
  });

  it('health exacto con bindings utilizables: solo booleanos, sin ids ni vars', async () => {
    const { env } = makeEnv();
    const res = await call('/api/health', {}, env);
    expect(res.status).toBe(200);
    expectNoStore(res);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual({
      ok: true,
      service: 'pandito-medical-ai',
      env: 'demo',
      demo: true,
      bindings: { db: true, media: true, assets: true },
    });
  });

  it('health no promete integraciones: con claves falsas presentes no salen ni se afirman', async () => {
    // DeepSeek/Resend/Google/Messenger: health no reporta estado de
    // integración alguno, así que ni la presencia de una clave puede
    // leerse como «conectado», y ningún valor se filtra.
    const { env } = makeEnv({
      APP_ENV: 'production',
      DEMO_MODE: 'false',
      DEEPSEEK_API_KEY: 'clave-falsa-deepseek',
      RESEND_API_KEY: 'clave-falsa-resend',
      RESEND_FROM_EMAIL: 'falso@example.invalid',
      GOOGLE_CLIENT_ID: 'id-falso-google',
      GOOGLE_CLIENT_SECRET: 'secreto-falso-google',
      META_PAGE_ACCESS_TOKEN: 'token-falso-meta',
      SESSION_SECRET: 'secreto-falso-sesion',
    });
    const res = await call('/api/health', {}, env);
    expect(res.status).toBe(200);
    const text = await res.text();
    const body = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['bindings', 'demo', 'env', 'ok', 'service']);
    expect(body).toMatchObject({ ok: true, demo: false, env: 'production' });
    for (const leak of [
      'clave-falsa-deepseek',
      'clave-falsa-resend',
      'secreto-falso-google',
      'token-falso-meta',
      'secreto-falso-sesion',
      'DEEPSEEK',
      'RESEND',
      'GOOGLE',
      'META_',
      'integrations',
      'configured',
      'connected',
    ]) {
      expect(text, `health no debe contener ${leak}`).not.toContain(leak);
    }
  });

  it('sin claves de integración health sigue ok de bindings (liveness, no readiness)', async () => {
    const { env } = makeEnv({ APP_ENV: 'production', DEMO_MODE: 'false' });
    const res = await call('/api/health', {}, env);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, demo: false });
  });

  it('vars no-string sin coerción: [demo]/true/123 no se disfrazan de env ni abren demo', async () => {
    // Misma regla que demo-guard: la señal positiva solo la da el
    // string exacto. String(['demo'])==='demo' no debe pintar env
    // demo con demo:false, y DEMO_MODE=true booleano no abre la demo;
    // DEMO_MODE=false booleano sí apaga aunque APP_ENV diga demo.
    for (const appEnv of [['demo'], true, 123, { toString: () => 'demo' }]) {
      const { env } = makeEnv({ APP_ENV: appEnv, DEMO_MODE: undefined });
      const res = await call('/api/health', {}, env);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ env: 'unknown', demo: false });
    }
    const boolTrue = makeEnv({ APP_ENV: undefined, DEMO_MODE: true });
    expect(await (await call('/api/health', {}, boolTrue.env)).json()).toMatchObject({
      env: 'unknown',
      demo: false,
    });
    const boolFalse = makeEnv({ APP_ENV: 'demo', DEMO_MODE: false });
    expect(await (await call('/api/health', {}, boolFalse.env)).json()).toMatchObject({
      env: 'demo',
      demo: false,
    });
  });

  it('getter que truena al leer APP_ENV/DEMO_MODE: env unknown/demo false, sin 500 ni eco', async () => {
    for (const key of ['APP_ENV', 'DEMO_MODE'] as const) {
      const { env } = makeEnv();
      Object.defineProperty(env, key, {
        get() {
          throw new Error(`secreto-getter-${key}`);
        },
      });
      const res = await call('/api/health', {}, env);
      expect(res.status, key).toBe(200);
      expectNoStore(res);
      const text = await res.text();
      expect(JSON.parse(text)).toMatchObject({ ok: true, demo: false });
      expect(text).not.toContain('secreto-getter');
    }
  });
});

/* ---------------- 2) Health: bindings utilizables o 503 ---------------- */

describe('QA worker-entry: bindings de forma utilizable o 503', () => {
  it.each([
    { label: 'DB ausente', overrides: { DB: undefined }, binding: 'db' },
    { label: 'DB sin prepare', overrides: { DB: {} }, binding: 'db' },
    { label: 'DB prepare no función', overrides: { DB: { prepare: 'si' } }, binding: 'db' },
    { label: 'DB primitivo', overrides: { DB: 'presente-pero-no-es-d1' }, binding: 'db' },
    { label: 'MEDIA ausente', overrides: { MEDIA: undefined }, binding: 'media' },
    { label: 'MEDIA sin put', overrides: { MEDIA: { get: async () => null } }, binding: 'media' },
    { label: 'MEDIA sin get', overrides: { MEDIA: { put: async () => ({}) } }, binding: 'media' },
    {
      label: 'MEDIA get no función',
      overrides: { MEDIA: { get: 'si', put: async () => ({}) } },
      binding: 'media',
    },
    { label: 'ASSETS ausente', overrides: { ASSETS: undefined }, binding: 'assets' },
    { label: 'ASSETS sin fetch', overrides: { ASSETS: {} }, binding: 'assets' },
    { label: 'ASSETS fetch no función', overrides: { ASSETS: { fetch: 'si' } }, binding: 'assets' },
  ])('$label -> 503 ok=false con solo ese binding en false', async ({ overrides, binding }) => {
    const { env } = makeEnv(overrides);
    const res = await call('/api/health', {}, env);
    expect(res.status).toBe(503);
    expectNoStore(res);
    const body = (await res.json()) as {
      ok: boolean;
      bindings: Record<string, boolean>;
    };
    expect(body.ok).toBe(false);
    for (const [name, value] of Object.entries(body.bindings)) {
      expect(typeof value, name).toBe('boolean');
      expect(value, name).toBe(name !== binding);
    }
  });

  it('env totalmente ausente: 503 honesto, demo false, env unknown, sin tronar', async () => {
    const res = await worker.fetch(
      new Request(`${HOST}/api/health`),
      undefined as unknown as Env,
      ctx,
    );
    expect(res.status).toBe(503);
    expectNoStore(res);
    expect(await res.json()).toEqual({
      ok: false,
      service: 'pandito-medical-ai',
      env: 'unknown',
      demo: false,
      bindings: { db: false, media: false, assets: false },
    });
  });

  it('getter que truena al leer binding o método: 503 con ese binding en false, sin eco', async () => {
    // Presente pero inutilizable = ausente, también si ni leerlo se
    // puede: 503 honesto de health, no 500 genérico.
    const evilPrepare = {};
    Object.defineProperty(evilPrepare, 'prepare', {
      get() {
        throw new Error('secreto-getter-prepare');
      },
    });
    const evilFetch = {};
    Object.defineProperty(evilFetch, 'fetch', {
      get() {
        throw new Error('secreto-getter-fetch');
      },
    });
    const mediaGetterEnv = makeEnv().env;
    Object.defineProperty(mediaGetterEnv, 'MEDIA', {
      get() {
        throw new Error('secreto-getter-media');
      },
    });
    const cases: Array<[Env, string]> = [
      [makeEnv({ DB: evilPrepare }).env, 'db'],
      [makeEnv({ ASSETS: evilFetch }).env, 'assets'],
      [mediaGetterEnv, 'media'],
    ];
    for (const [env, binding] of cases) {
      const res = await call('/api/health', {}, env);
      expect(res.status, binding).toBe(503);
      expectNoStore(res);
      const text = await res.text();
      const body = JSON.parse(text) as { ok: boolean; bindings: Record<string, boolean> };
      expect(body.ok).toBe(false);
      for (const [name, value] of Object.entries(body.bindings)) {
        expect(value, name).toBe(name !== binding);
      }
      expect(text).not.toContain('secreto-getter');
    }
  });

  it('health es liveness sin ping: no llama prepare/get/put/fetch de los bindings', async () => {
    const mediaGet = vi.fn(async () => null);
    const mediaPut = vi.fn(async () => ({}));
    const { env, assetsFetch, dbPrepare } = makeEnv({
      MEDIA: { get: mediaGet, put: mediaPut },
    });
    const res = await call('/api/health', {}, env);
    expect(res.status).toBe(200);
    expect(dbPrepare).not.toHaveBeenCalled();
    expect(mediaGet).not.toHaveBeenCalled();
    expect(mediaPut).not.toHaveBeenCalled();
    expect(assetsFetch).not.toHaveBeenCalled();
  });

  it('método distinto de GET en /api/health: 404 JSON, no health ni SPA', async () => {
    const { env, assetsFetch } = makeEnv();
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const res = await call('/api/health', { method }, env);
      expect(res.status, method).toBe(404);
      expectNoStore(res);
      expect(await res.json()).toEqual({ error: 'Ruta no encontrada', code: 'not_found' });
    }
    expect(assetsFetch).not.toHaveBeenCalled();
  });
});

/* ---------------- 3) Ruteo: API 404, SPA solo GET/HEAD ---------------- */

describe('QA worker-entry: la SPA nunca tapa la API ni las mutaciones', () => {
  it('/api exacto y /api/* sin ruta: 404 JSON con no-store, ASSETS intacto', async () => {
    const { env, assetsFetch } = makeEnv();
    for (const [method, path] of [
      ['GET', '/api'],
      ['GET', '/api/'],
      ['GET', '/api/no-existe'],
      ['POST', '/api/no-existe'],
      ['GET', '/api/public/no-existe'],
    ] as const) {
      const res = await call(path, { method }, env);
      expect(res.status, `${method} ${path}`).toBe(404);
      expectNoStore(res);
      expect(await res.json()).toEqual({ error: 'Ruta no encontrada', code: 'not_found' });
    }
    // Ruta admin sin montar, sin sesión: requireAuth responde 401
    // antes que el 404 (no se enumeran rutas admin sin autenticar).
    const adminUnknown = await call('/api/admin/no-existe', {}, env);
    expect(adminUnknown.status).toBe(401);
    expectNoStore(adminUnknown);
    expect(await adminUnknown.json()).toMatchObject({ code: 'unauthorized' });
    // Mutación admin sin ruta: sin Origin muere en CSRF (403);
    // same-origin pasa el CSRF y muere en auth (401), nunca en la SPA.
    const csrf = await call('/api/admin/no-existe', { method: 'DELETE' }, env);
    expect(csrf.status).toBe(403);
    expectNoStore(csrf);
    expect(await csrf.json()).toMatchObject({ code: 'csrf_forbidden' });
    const sameOrigin = await call(
      '/api/admin/no-existe',
      { method: 'DELETE', headers: { origin: HOST } },
      env,
    );
    expect(sameOrigin.status).toBe(401);
    expectNoStore(sameOrigin);
    expect(await sameOrigin.json()).toMatchObject({ code: 'unauthorized' });
    expect(assetsFetch).not.toHaveBeenCalled();
  });

  it('mutaciones fuera de /api: 404 JSON con no-store, nunca index.html', async () => {
    const { env, assetsFetch } = makeEnv();
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      for (const path of ['/fuera', '/admin', '/manage/token-falso']) {
        const res = await call(path, { method }, env);
        expect(res.status, `${method} ${path}`).toBe(404);
        expectNoStore(res);
        expect(await res.json()).toEqual({ error: 'Ruta no encontrada', code: 'not_found' });
      }
    }
    expect(assetsFetch).not.toHaveBeenCalled();
  });

  it('GET/HEAD fuera de /api delegan en ASSETS tal cual (passthrough)', async () => {
    const { env, assetsFetch } = makeEnv();
    const spa = await call('/admin/agenda', {}, env);
    expect(spa.status).toBe(200);
    expect(spa.headers.get('x-assets')).toBe('si');
    expect(await spa.text()).toBe('SPA:/admin/agenda');

    const root = await call('/', {}, env);
    expect(root.status).toBe(200);
    expect(await root.text()).toBe('SPA:/');

    const head = await call('/reservar', { method: 'HEAD' }, env);
    expect(head.status).toBe(200);
    expect(assetsFetch).toHaveBeenCalledTimes(3);
  });

  it('GET fuera de /api sin ASSETS utilizable: 503 genérico con no-store', async () => {
    for (const assets of [undefined, {}, { fetch: 'si' }]) {
      const { env } = makeEnv({ ASSETS: assets });
      const res = await call('/admin', {}, env);
      expect(res.status).toBe(503);
      expectNoStore(res);
      expect(await res.json()).toEqual({
        error: 'Servicio no disponible',
        code: 'assets_unavailable',
      });
    }
  });

  it('ASSETS.fetch que no resuelve Response (async o sync): 503 assets_unavailable', async () => {
    for (const value of [null, undefined, {}, 'texto', 42]) {
      const { env } = makeEnv({ ASSETS: { fetch: async () => value } });
      const res = await call('/admin', {}, env);
      expect(res.status, String(value)).toBe(503);
      expectNoStore(res);
      expect(await res.json()).toEqual({
        error: 'Servicio no disponible',
        code: 'assets_unavailable',
      });
    }
    const sync = makeEnv({ ASSETS: { fetch: () => ({}) } });
    const resSync = await call('/admin', {}, sync.env);
    expect(resSync.status).toBe(503);
    expectNoStore(resSync);
    expect(await resSync.json()).toMatchObject({ code: 'assets_unavailable' });
  });

  it('getter ASSETS/fetch que truena: 503 assets_unavailable; fetch conserva su this', async () => {
    const evilFetch = {};
    Object.defineProperty(evilFetch, 'fetch', {
      get() {
        throw new Error('secreto-getter-spa');
      },
    });
    const evil = makeEnv({ ASSETS: evilFetch });
    const res = await call('/admin', {}, evil.env);
    expect(res.status).toBe(503);
    expectNoStore(res);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({
      error: 'Servicio no disponible',
      code: 'assets_unavailable',
    });
    expect(text).not.toContain('secreto-getter-spa');

    // El Fetcher puede exigir su `this`: extraer fetch no debe perderlo.
    const assets = {
      marker: 'si',
      fetch: async function (this: { marker?: string }) {
        return new Response(`SPA:this=${this?.marker ?? 'perdido'}`);
      },
    };
    const { env } = makeEnv({ ASSETS: assets });
    const ok = await call('/admin', {}, env);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('SPA:this=si');
  });

  it('routers montados responden ellos, no la SPA: auth/admin 401, webhook 503, callback 302', async () => {
    const { env, assetsFetch } = makeEnv({ APP_ENV: 'production', DEMO_MODE: 'false' });

    const me = await call('/api/auth/me', {}, env);
    expect(me.status).toBe(401);
    expectNoStore(me);
    expect(await me.json()).toMatchObject({ code: 'unauthorized' });

    const dashboard = await call('/api/admin/dashboard', {}, env);
    expect(dashboard.status).toBe(401);
    expectNoStore(dashboard);
    expect(await dashboard.json()).toMatchObject({ code: 'unauthorized' });

    // Webhook Messenger montado y fail-closed sin META_VERIFY_TOKEN.
    const webhook = await call('/api/webhooks/messenger', {}, env);
    expect(webhook.status).toBe(503);
    expectNoStore(webhook);

    // Google antes que admin: el callback redirige (check propio de
    // sesión), no muere en el 401 JSON de requireAuth de admin.
    const callback = await call('/api/admin/google/callback?code=x&state=y', {}, env);
    expect(callback.status).toBe(302);
    expectNoStore(callback);

    expect(assetsFetch).not.toHaveBeenCalled();
  });
});

/* ---------------- 4) CSRF same-origin en auth/admin ---------------- */

describe('QA worker-entry: CSRF requireSameOrigin en /api/auth/* y /api/admin/*', () => {
  const cross = { origin: 'https://evil.example', 'content-type': 'application/json' };
  const same = { origin: HOST, 'content-type': 'application/json' };

  it('mutación cross-origin o sin Origin en auth/admin/google: 403 csrf antes del router', async () => {
    const { env, dbPrepare } = makeEnv();
    for (const path of [
      '/api/auth/login',
      '/api/auth/logout',
      '/api/admin/conversations/x/mark-read',
      '/api/admin/google/connect',
      '/api/admin/google/sync',
      '/api/admin/google/disconnect',
      // Prefijo exacto sin subruta: el /* también lo cubre, no hay
      // mutación a /api/auth o /api/admin pelados sin CSRF.
      '/api/auth',
      '/api/admin',
      '/api/admin/google',
    ]) {
      const res = await call(path, { method: 'POST', headers: cross, body: '{}' }, env);
      expect(res.status, path).toBe(403);
      expectNoStore(res);
      expect(await res.json()).toMatchObject({ code: 'csrf_forbidden' });
    }
    const sinOrigin = await call(
      '/api/auth/login',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
      env,
    );
    expect(sinOrigin.status).toBe(403);
    expect(await sinOrigin.json()).toMatchObject({ code: 'csrf_forbidden' });
    // CSRF va antes de los routers: ningún handler tocó la DB.
    expect(dbPrepare).not.toHaveBeenCalled();
  });

  it('mutación same-origin pasa el CSRF y llega al router (logout 200, google 401 sin sesión)', async () => {
    const { env } = makeEnv();
    const logout = await call('/api/auth/logout', { method: 'POST', headers: same }, env);
    expect(logout.status).toBe(200);
    expectNoStore(logout);
    expect(await logout.json()).toEqual({ ok: true });

    const connect = await call(
      '/api/admin/google/connect',
      { method: 'POST', headers: same, body: '{}' },
      env,
    );
    expect(connect.status).toBe(401);
    expectNoStore(connect);
    expect(await connect.json()).toMatchObject({ code: 'unauthorized' });
  });

  it('público y webhook Messenger quedan fuera del CSRF (cross-origin por diseño/firma)', async () => {
    const { env } = makeEnv({ APP_ENV: 'production', DEMO_MODE: 'false' });
    // Reserva pública cross-origin: llega a validación (400), no a CSRF.
    const publica = await call(
      '/api/public/appointments',
      { method: 'POST', headers: cross, body: '{}' },
      env,
    );
    expect(publica.status).toBe(400);
    expectNoStore(publica);
    expect(await publica.text()).not.toContain('csrf_forbidden');

    // Webhook cross-origin sin secreto: 503 fail-closed del webhook,
    // no 403 CSRF (se valida por firma Meta, no por cookie).
    const webhook = await call(
      '/api/webhooks/messenger',
      { method: 'POST', headers: cross, body: '{}' },
      env,
    );
    expect(webhook.status).toBe(503);
    expectNoStore(webhook);
    expect(await webhook.text()).not.toContain('csrf_forbidden');
  });
});

/* ---------------- 5) Errores genéricos sin fuga ---------------- */

describe('QA worker-entry: errores {error, code} sin filtrar mensaje/stack/PII/secretos', () => {
  function spyConsoleError() {
    const logs: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    return logs;
  }

  it('Error con mensaje secreto y name artesanal con PII: 500 genérico y log saneado', async () => {
    const logs = spyConsoleError();
    const err = new Error('token=secreto-real paciente=Juan Perez tel=9560000000');
    err.name = 'Fuga Juan Perez token=secreto-real';
    const { env } = makeEnv({
      ASSETS: {
        fetch: async () => {
          throw err;
        },
      },
    });
    const res = await call('/ruta-spa', {}, env);
    expect(res.status).toBe(500);
    expectNoStore(res);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({
      error: 'Error interno del servidor',
      code: 'internal_error',
    });
    expect(text).not.toContain('secreto-real');
    expect(text).not.toContain('Juan Perez');
    expect(logs.join('\n')).not.toContain('secreto-real');
    expect(logs.join('\n')).not.toContain('Juan Perez');
    expect(logs.join('\n')).toContain('error_desconocido');
  });

  it('throw no-Error con secreto: mismo 500 genérico y log saneado', async () => {
    const logs = spyConsoleError();
    const { env } = makeEnv({
      ASSETS: {
        fetch: async () => {
          // eslint-disable-next-line no-throw-literal -- se prueba el throw crudo
          throw 'secreto-crudo-no-error';
        },
      },
    });
    const res = await call('/ruta-spa', {}, env);
    expect(res.status).toBe(500);
    expectNoStore(res);
    expect(await res.json()).toEqual({
      error: 'Error interno del servidor',
      code: 'internal_error',
    });
    expect(logs.join('\n')).not.toContain('secreto-crudo-no-error');
  });

  it('ApiError curado conserva status/código/mensaje y cabeceras', async () => {
    const { env } = makeEnv({
      ASSETS: {
        fetch: async () => {
          throw new ApiError(503, 'Servicio no disponible', 'assets_unavailable');
        },
      },
    });
    const res = await call('/ruta-spa', {}, env);
    expect(res.status).toBe(503);
    expectNoStore(res);
    expect(await res.json()).toEqual({
      error: 'Servicio no disponible',
      code: 'assets_unavailable',
    });
  });

  it('ApiError artesanal con status fuera de 400–599: 500 genérico, nunca éxito/redirect', async () => {
    // Misma cota que jsonError (lib/errors): el entry no puede ser la
    // vía por la que un error salga 200/302 o con status truncado.
    const logs = spyConsoleError();
    for (const status of [200, 302, 404.5, 999, 0]) {
      const { env } = makeEnv({
        ASSETS: {
          fetch: async () => {
            throw new ApiError(status, 'mensaje-no-ecoar', 'codigo_no_ecoar');
          },
        },
      });
      const res = await call('/ruta-spa', {}, env);
      expect(res.status, String(status)).toBe(500);
      expectNoStore(res);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({
        error: 'Error interno del servidor',
        code: 'internal_error',
      });
      expect(text).not.toContain('mensaje-no-ecoar');
    }
    expect(logs.join('\n')).not.toContain('mensaje-no-ecoar');
  });

  it('error de DB dentro de una ruta /api: 500 genérico con no-store, sin eco del bind', async () => {
    const logs = spyConsoleError();
    const { env } = makeEnv({
      DB: {
        prepare: () => {
          throw new Error('bind paciente=Juan Perez secreto-db');
        },
      },
    });
    const res = await call('/api/public/site?tenant=demo', {}, env);
    expect(res.status).toBe(500);
    expectNoStore(res);
    const text = await res.text();
    // Genérico {error, code}: el router público pone punto final al
    // mensaje; lo que importa es que no ecoa el error interno.
    const body = JSON.parse(text) as { error: string; code: string };
    expect(body.code).toBe('internal_error');
    expect(body.error).toMatch(/^Error interno del servidor\.?$/);
    expect(Object.keys(body).sort()).toEqual(['code', 'error']);
    expect(text).not.toContain('secreto-db');
    expect(logs.join('\n')).not.toContain('secreto-db');
    expect(logs.join('\n')).not.toContain('Juan Perez');
  });

  it('throw no-Error dentro de una ruta /api: la red final responde 500 genérico', async () => {
    // Hono solo manda a onError valores instanceof Error: sin la red
    // final del entry, este throw escaparía de app.fetch (1101). Se
    // ejerce vía requireAuth (sin try/catch propio): cookie con forma
    // válida y una DB que lanza un objeto crudo al resolver la sesión.
    const logs = spyConsoleError();
    const { env } = makeEnv({
      DB: {
        prepare: () => {
          // eslint-disable-next-line no-throw-literal -- throw crudo a propósito
          throw { detalle: 'secreto-objeto-crudo' };
        },
      },
    });
    const res = await call(
      '/api/auth/me',
      { headers: { cookie: `__Host-pm_session=${'a'.repeat(43)}` } },
      env,
    );
    expect(res.status).toBe(500);
    expectNoStore(res);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({
      error: 'Error interno del servidor',
      code: 'internal_error',
    });
    expect(text).not.toContain('secreto-objeto-crudo');
    expect(logs.join('\n')).not.toContain('secreto-objeto-crudo');
  });
});

/* ---------------- 6) Cron: catch final + logs saneados ---------------- */

describe('QA worker-entry: cron con catch final y logs saneados', () => {
  async function runScheduled(env: Env) {
    let waited: Promise<unknown> | undefined;
    const cronCtx = {
      waitUntil: (p: Promise<unknown>) => {
        waited = p;
      },
      passThroughOnException: () => undefined,
    } as unknown as ExecutionContext;
    await worker.scheduled({} as ScheduledEvent, env, cronCtx);
    expect(waited, 'scheduled debe registrar el trabajo en waitUntil').toBeDefined();
    // Objeto envolvente: devolver la promesa pelada haría que el await
    // del caller la desenvolviera a undefined.
    return { waited: waited! };
  }

  it('camino feliz: procesa una vez con el env y el waitUntil resuelve', async () => {
    const { env } = makeEnv();
    const { waited } = await runScheduled(env);
    await expect(waited).resolves.toBeUndefined();
    expect(cronMock).toHaveBeenCalledTimes(1);
    expect(cronMock).toHaveBeenCalledWith(env);
  });

  it('rechazo del procesador: el catch final resuelve y loguea solo el nombre saneado', async () => {
    const logs: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    const err = new Error('psid=123 paciente=Juan Perez token=secreto-cron');
    err.name = 'Fuga Juan Perez';
    cronMock.mockRejectedValue(err);
    const { env } = makeEnv();
    const { waited } = await runScheduled(env);
    await expect(waited).resolves.toBeUndefined();
    expect(logs.join('\n')).toContain('[cron]');
    expect(logs.join('\n')).toContain('error_desconocido');
    expect(logs.join('\n')).not.toContain('secreto-cron');
    expect(logs.join('\n')).not.toContain('Juan Perez');
  });

  it('throw síncrono al invocar el procesador: también lo cubre el catch final', async () => {
    const logs: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    cronMock.mockImplementation(() => {
      throw new Error('secreto-sincrono-cron');
    });
    const { env } = makeEnv();
    const { waited } = await runScheduled(env);
    await expect(waited).resolves.toBeUndefined();
    expect(logs.join('\n')).not.toContain('secreto-sincrono-cron');
  });

  it('rechazo no-Error: resuelve y no ecoa el valor lanzado', async () => {
    const logs: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    cronMock.mockRejectedValue('secreto-crudo-cron');
    const { env } = makeEnv();
    const { waited } = await runScheduled(env);
    await expect(waited).resolves.toBeUndefined();
    expect(logs.join('\n')).not.toContain('secreto-crudo-cron');
  });

  it('waitUntil que truena al registrar (o ctx sin waitUntil): scheduled no escapa', async () => {
    const logs: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    const { env } = makeEnv();
    const badCtx = {
      waitUntil: () => {
        throw new Error('secreto-waituntil');
      },
      passThroughOnException: () => undefined,
    } as unknown as ExecutionContext;
    await expect(
      worker.scheduled({} as ScheduledEvent, env, badCtx),
    ).resolves.toBeUndefined();
    // El trabajo ya arrancó en la IIFE antes del registro fallido.
    expect(cronMock).toHaveBeenCalledTimes(1);
    expect(cronMock).toHaveBeenCalledWith(env);
    await expect(
      worker.scheduled({} as ScheduledEvent, env, {} as ExecutionContext),
    ).resolves.toBeUndefined();
    expect(logs.join('\n')).toContain('[cron]');
    expect(logs.join('\n')).not.toContain('secreto-waituntil');
  });
});

/* ---------------- 7) Montaje estático sin duplicados ni WhatsApp ---------------- */

describe('QA worker-entry: montaje único en worker/index.ts, sin WhatsApp ni secretos', () => {
  const index = readFileSync(join(process.cwd(), 'worker/index.ts'), 'utf8');

  it('cada router se monta una sola vez y en orden (google antes que admin)', () => {
    const mounts = [...index.matchAll(/app\.route\(\s*'([^']+)'\s*,\s*(\w+)\)/g)].map(
      (m) => `${m[1]} ${m[2]}`,
    );
    expect(mounts).toEqual([
      '/api/public publicRouter',
      '/api/auth authRouter',
      '/api/admin/google googleRouter',
      '/api/admin/results resultsAdminRouter',
      '/api/admin adminRouter',
      '/api/webhooks webhooksRouter',
      '/ brandRouter',
      '/ legalRouter',
    ]);
  });

  it('CSRF solo auth/admin una vez, antes de los routers; health/404/SPA una vez', () => {
    const firstRoute = index.indexOf('app.route(');
    for (const csrf of ["app.use('/api/auth/*'", "app.use('/api/admin/*'"]) {
      expect(index.split(csrf).length - 1, csrf).toBe(1);
      expect(index.indexOf(csrf)).toBeLessThan(firstRoute);
    }
    expect(index).not.toMatch(/app\.use\('\/api\/(public|webhooks)/);
    expect(index.split("app.get('/api/health'").length - 1).toBe(1);
    expect(index.split("app.all('/api/*'").length - 1).toBe(1);
    expect(index.split("app.all('*'").length - 1).toBe(1);
    expect(index.indexOf("app.all('/api/*'")).toBeGreaterThan(firstRoute);
    expect(index.indexOf("app.all('*'")).toBeGreaterThan(index.indexOf("app.all('/api/*'"));
  });

  it('sin automatización WhatsApp ni nombres de secretos de integración en el entry', () => {
    // El único WhatsApp permitido en el producto es el contacto
    // público wa.me/19565091964 (956 509 1964) en la superficie
    // pública; el entry no monta ruta ni canal WhatsApp alguno.
    expect(index).not.toMatch(/whatsapp|wa\.me/i);
    expect(index).not.toMatch(
      /DEEPSEEK_API_KEY|RESEND_API_KEY|RESEND_FROM_EMAIL|GOOGLE_CLIENT_SECRET|GOOGLE_CLIENT_ID|META_PAGE_ACCESS_TOKEN|META_APP_SECRET|SESSION_SECRET|TOKEN_ENCRYPTION_KEY/,
    );
    // Integraciones solo vía cron/routers: el entry no importa
    // adaptadores DeepSeek/Resend/Google/Messenger directamente.
    const imports = [...index.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    expect(imports).not.toContain('./integrations/deepseek');
    expect(imports).not.toContain('./integrations/resend');
    expect(imports).not.toContain('./integrations/google-calendar');
    expect(imports).not.toContain('./integrations/messenger');
    expect(imports).toContain('./integrations/cron');
  });
});
