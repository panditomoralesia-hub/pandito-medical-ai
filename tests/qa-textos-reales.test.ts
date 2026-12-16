// Punto 2: textos que contradicen la realidad en producción tenant real.
// Tenant real (is_demo=0): nada de DEMO ni negación de confirmación por
// correo en FAQ/disclaimer/privacidad, aunque settings/D1 traigan las
// frases exactas de la etapa demo que la API pública viva servía el
// 2026-12-15. Tenant demo: la etiqueta demo honesta se conserva.
// Raíz de app.: redirect a /admin y cáscara del panel sin «— Demo» en
// despliegue de producción; ginecologia/legal/admin intactos.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeSite, FALLBACK_SITE, CONFIRMACION_REAL } from '../src/public/data';

vi.mock('../worker/integrations/cron', () => ({
  processNotificationJobs: vi.fn(async () => undefined),
}));
import worker from '../worker/index';
import type { Env } from '../worker/lib/types';

const ROOT = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const ctx = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

// Fragmentos exactos que GET /api/public/site servía en vivo (tenant
// ginecologia, isDemo:false) el 2026-12-15.
const LIVE_SITE = {
  clinicName: 'Ginecología Integral Gto',
  disclaimer:
    'Consulta lunes a viernes, primera cita 4:40 pm y última 8:00 pm; chequeo de 40 minutos. Formas de pago por confirmar. Teléfono/WhatsApp de contacto: 956 509 1964. La constancia de tu cita se muestra en pantalla; por ahora no se promete confirmación ni recordatorio por correo.',
  phone: '956 509 1964',
  whatsapp: '956 509 1964',
};
const LIVE_FAQ = [
  {
    question: '¿Cómo agendo?',
    answer:
      'Elige el chequeo, el día y un horario disponible en el enlace de reservas, o escribe por Messenger de la página. La cita queda apartada cuando el sistema te muestra en pantalla la constancia con tu folio y tu enlace personal de gestión; guárdala, porque por ahora no se promete confirmación por correo.',
  },
  {
    question: '¿Me llegará confirmación o recordatorio por correo?',
    answer:
      'Por ahora no: el correo automático aún no está activado, así que no prometemos confirmación ni recordatorio por correo. Al reservar, guarda la constancia que se muestra en pantalla, con tu folio y tu enlace personal de gestión.',
  },
];
const LIVE_PRIVACY = {
  demo: true,
  title: 'Aviso de privacidad (DEMO)',
  version: 'demo-1',
  body: 'Texto demo editable: este consultorio usa tus datos de contacto solo para gestionar tus citas y atenderte por Messenger y por el teléfono/WhatsApp de contacto que tú inicies; en modo prueba no se envían confirmaciones ni recordatorios por correo. No compartimos tus datos con terceros salvo obligación legal. Sustituye este texto por el aviso de privacidad real antes de operar con pacientes reales.',
};

const payload = (isDemo: boolean) => ({
  tenant: { id: 'tenant-demo', slug: isDemo ? 'demo' : 'ginecologia', name: 'Ginecología Integral Gto', isDemo },
  settings: { site: LIVE_SITE, faq: LIVE_FAQ, privacy: LIVE_PRIVACY },
  services: [], clinics: [], doctors: [], businessHours: [],
}) as never;

describe('Punto 2: tenant real sin textos demo ni negación de correo', () => {
  it('FAQ/disclaimer/privacidad vivos quedan corregidos y afirman correo + Messenger', () => {
    const site = normalizeSite(payload(false));
    expect(site.isDemo).toBe(false);
    const visible = [
      site.disclaimer, site.privacyTitle, site.privacyBody,
      ...site.faq.flatMap(f => [f.question, f.answer]),
    ].join('\n');
    expect(visible).not.toMatch(/\bdemo\b|demostraci[oó]n|no se promete|no prometemos|por ahora no|a[uú]n no est[aá] activado|en modo prueba/i);
    // Disclaimer conserva horario/pago/contacto y afirma los avisos.
    expect(site.disclaimer).toContain('primera cita 4:40 pm');
    expect(site.disclaimer).toContain('Formas de pago por confirmar');
    expect(site.disclaimer).toMatch(/confirmación y (?:tus )?recordatorios te llegan por correo y por Messenger/i);
    // FAQ de confirmación: respuesta vigente completa.
    const confirmFaq = site.faq.find(f => /confirmación o recordatorio/i.test(f.question));
    expect(confirmFaq?.answer).toBe(CONFIRMACION_REAL);
    expect(confirmFaq?.answer).toMatch(/correo electrónico \(obligatorio\)/);
    expect(confirmFaq?.answer).toMatch(/recordatorios de las 9:00 a\. m\. del día de tu cita y 2 h antes/);
    expect(confirmFaq?.answer).toMatch(/Messenger cuando ese canal está vinculado/);
    // FAQ de agendar conserva el flujo y ya no niega el correo.
    const agendar = site.faq.find(f => f.question === '¿Cómo agendo?');
    expect(agendar?.answer).toContain('constancia con tu folio');
    // Privacidad: título limpio, resumen real con Inés/encargados/ARCO.
    expect(site.privacyTitle).toBe('Aviso de privacidad');
    expect(site.privacyBody).toContain('«Inés», una asistente automatizada');
    expect(site.privacyBody).toContain('ginecologiaintegralgto@gmail.com');
    expect(site.privacyBody).toContain('/privacidad'.slice(1)); // página de Privacidad enlazada
  });

  it('fallback sin settings en tenant real: FAQ/privacidad reales, no demo', () => {
    const site = normalizeSite({
      tenant: { id: 'tenant-demo', slug: 'ginecologia', name: 'Ginecología Integral Gto', isDemo: false },
      settings: { site: null, faq: null, privacy: null },
      services: [], clinics: [], doctors: [], businessHours: [],
    } as never);
    const visible = [site.privacyTitle, site.privacyBody, ...site.faq.map(f => f.answer)].join('\n');
    expect(visible).not.toMatch(/\bdemo\b|demostraci[oó]n|no se promete|a[uú]n no env[ií]a/i);
    expect(site.faq.find(f => /confirmación o recordatorios/i.test(f.question))?.answer)
      .toBe(CONFIRMACION_REAL);
    expect(site.privacyBody).toContain('Zapier');
    expect(site.privacyBody).toContain('24 meses');
  });

  it('tenant demo conserva su etiqueta honesta (no se maquilla)', () => {
    const site = normalizeSite(payload(true));
    expect(site.isDemo).toBe(true);
    expect(site.disclaimer).toContain('no se promete confirmación ni recordatorio por correo');
    expect(normalizeSite(FALLBACK_SITE).privacyTitle).toContain('demostración');
    expect(normalizeSite(FALLBACK_SITE).faq
      .find(f => /confirmación o recordatorios/i.test(f.question))?.answer)
      .toContain('En esta demo no se promete');
  });

  it('PublicApp/BookingFlow/ManageView: espejo Google no niega avisos en tenant real', () => {
    const publicApp = read('src/public/PublicApp.tsx');
    const booking = read('src/public/BookingFlow.tsx');
    const manage = read('src/public/ManageView.tsx');
    expect(publicApp).toContain('const showDemo = site.isDemo === true');
    expect(publicApp).toContain('Disponibilidad en línea:');
    expect(booking).toContain('const demoAvailability = site.isDemo === true && availabilityDemo !== false');
    expect(booking).toContain('availabilityCaveat');
    expect(manage).toContain('const realTenant = tenantIsDemo === false || tenantIsDemo === 0');
    expect(manage).toContain('Disponibilidad en línea:');
  });

  it('SQL seguro preparado: guarda tenant real, fragmentos exactos, sin PII ni plantillas', () => {
    const sql = read('scripts/fix-textos-reales-ginecologia.sql.txt');
    expect(sql).toContain("slug = 'ginecologia' AND is_demo = 0");
    expect(sql).toContain('Por ahora no: el correo automático aún no está activado');
    expect(sql).toContain('Texto demo editable');
    expect(sql).toContain('Aviso de privacidad (DEMO)');
    expect(sql).toContain('confirmación y recordatorios 24 h y 2 h por correo y Messenger');
    expect(sql).not.toMatch(/notification_templates|DELETE FROM|DROP TABLE|patients|appointments/i);
  });
});

describe('Punto 2: raíz de app. lleva al panel real sin landing Demo', () => {
  const indexHtml = read('index.html');
  const makeEnv = (overrides: Record<string, unknown> = {}) => ({
    DB: {
      prepare: () => ({
        bind: (slug: string) => ({
          first: async () => (slug === 'ginecologia'
            ? { id: 'tenant-demo', slug, name: 'Ginecología Integral Gto', status: 'active', timezone: 'America/Mexico_City', is_demo: 0 }
            : null),
          all: async () => ({ results: [] }),
        }),
      }),
    },
    MEDIA: { get: async () => null, put: async () => ({}) },
    ASSETS: {
      fetch: async () => new Response(indexHtml, { headers: { 'content-type': 'text/html' } }),
    },
    APP_ENV: 'production',
    DEMO_MODE: 'false',
    TIMEZONE: 'America/Mexico_City',
    ...overrides,
  }) as unknown as Env;
  const call = (url: string, env: Env = makeEnv()) =>
    worker.fetch(new Request(url), env, ctx);

  it('app./ y app./index.html redirigen a /admin (sin ?tenant=)', async () => {
    for (const path of ['/', '/index.html', '/?tenant=demo']) {
      const res = await call(`https://app.recepcionmedica.com${path}`);
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('https://app.recepcionmedica.com/admin');
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('app./admin en producción: cáscara sin Demo y con noindex', async () => {
    const res = await call('https://app.recepcionmedica.com/admin');
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toMatch(/<title>Recepcion Medica · Panel<\/title>/);
    expect(body).toContain('<meta name="apple-mobile-web-app-title" content="Recepcion" />');
    expect(body).not.toContain('Gineco Gto demo');
    expect(body).not.toContain('disponibilidad de ejemplo, no real');
    expect(body).not.toContain('Instala la demo');
    expect(body).toContain('content="noindex,nofollow"');
  });

  it('despliegue demo explícito conserva la cáscara Demo en app./admin', async () => {
    const res = await call(
      'https://app.recepcionmedica.com/admin',
      makeEnv({ APP_ENV: 'demo', DEMO_MODE: 'true' }),
    );
    expect(await res.text()).toContain('— Demo</title>');
  });

  it('ginecologia. intacto: canonicaliza ?tenant= y cáscara real indexable', async () => {
    const redirect = await call('https://ginecologia.recepcionmedica.com/');
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get('location'))
      .toBe('https://ginecologia.recepcionmedica.com/?tenant=ginecologia');
    const res = await call('https://ginecologia.recepcionmedica.com/?tenant=ginecologia');
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).not.toContain('Gineco Gto demo');
    expect(body).not.toContain('content="noindex,nofollow"');
  });

  it('legal sigue legible en app. y la pública no existe en app.', async () => {
    const legal = await call('https://app.recepcionmedica.com/privacidad');
    expect(legal.status).toBe(200);
    expect(await legal.text()).toContain('asistente automatizada');
    const publica = await call('https://app.recepcionmedica.com/manage/token-de-prueba');
    expect(publica.status).toBe(404);
  });
});
