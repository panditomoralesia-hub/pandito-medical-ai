// Páginas legales públicas (borrador pendiente de revisión legal):
// servidas por el Worker sin JS ni tenant en marca/demo/panel/consultorio,
// cerradas en citas. (solo correo), con responsable, encargados reales
// (incl. Zapier y el espejo Google con nombre/contacto), disclosure de
// la asistente automatizada Inés, ARCO publicado, retención concreta y
// sin RFC/domicilio/cédula inventados.
import { describe, it, expect, vi } from 'vitest';
import type { Env } from '../worker/lib/types';

vi.mock('../worker/integrations/cron', () => ({
  processNotificationJobs: vi.fn(),
}));

import worker from '../worker/index';
import { isLegalPath, LEGAL_PATHS } from '../worker/routes/legal';

const ctx = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

const env = {
  APP_ENV: 'demo',
  DEMO_MODE: 'true',
  ASSETS: {
    fetch: async (req: Request) =>
      new Response(`SPA:${new URL(req.url).pathname}`, {
        headers: { 'content-type': 'text/html' },
      }),
  },
} as unknown as Env;

async function get(url: string, init?: RequestInit) {
  return worker.fetch(new Request(url, init), env, ctx);
}

describe('rutas legales públicas', () => {
  it('isLegalPath reconoce las tres rutas y su slash final', () => {
    for (const p of LEGAL_PATHS) {
      expect(isLegalPath(p)).toBe(true);
      expect(isLegalPath(`${p}/`)).toBe(true);
    }
    expect(isLegalPath('/privacidad/extra')).toBe(false);
    expect(isLegalPath('/admin')).toBe(false);
  });

  it.each(LEGAL_PATHS)('%s responde HTML en la demo, sin caer a la SPA', async (path) => {
    const res = await get(`https://pandito-medical-ai.pandito-mx.workers.dev${path}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
    const body = await res.text();
    expect(body).not.toContain('SPA:');
    expect(body).toContain('Recepcion Medica');
    expect(body).toContain('pendiente de revisión legal');
  });

  it('privacidad: responsable, encargados y ARCO, sin datos inventados', async () => {
    const body = await (await get('https://recepcionmedica.com/privacidad')).text();
    expect(body).toContain('Oscar Morales');
    for (const encargado of ['Cloudflare', 'Meta', 'Zapier', 'Resend', 'DeepSeek', 'Google']) {
      expect(body).toContain(encargado);
    }
    expect(body).toContain('ARCO');
    expect(body).toContain('[PENDIENTE');
    // Sin RFC ni cédula inventados: ningún patrón tipo RFC mexicano.
    expect(body).not.toMatch(/\b[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}\b/);
  });

  it('términos y eliminación: alcance honesto y canal ARCO', async () => {
    const terminos = await (await get('https://recepcionmedica.com/terminos')).text();
    expect(terminos).toContain('No es un servicio médico');
    expect(terminos).toContain('911');
    const eliminar = await (await get('https://recepcionmedica.com/eliminar-datos')).text();
    expect(eliminar).toContain('cancelación ARCO');
    expect(eliminar).toContain('Messenger');
  });

  it('accesibles en marca, panel y consultorio sin consultar tenant', async () => {
    for (const host of [
      'https://recepcionmedica.com',
      'https://www.recepcionmedica.com',
      'https://app.recepcionmedica.com',
      'https://ginecologia.recepcionmedica.com',
    ]) {
      const res = await get(`${host}/privacidad`);
      expect(res.status, host).toBe(200);
    }
  });

  it('citas. (solo correo) no sirve páginas legales', async () => {
    const res = await get('https://citas.recepcionmedica.com/privacidad');
    expect(res.status).toBe(404);
  });

  it('slash final redirige a la ruta canónica y POST no existe', async () => {
    const redir = await get('https://recepcionmedica.com/privacidad/');
    expect(redir.status).toBe(302);
    expect(redir.headers.get('location')).toContain('/privacidad');
    const post = await get('https://recepcionmedica.com/privacidad', { method: 'POST' });
    expect(post.status).toBe(404);
  });

  it('privacidad: Inés automatizada, ARCO publicado y datos exactos de Zapier/Google', async () => {
    const body = await (await get('https://recepcionmedica.com/privacidad')).text();
    expect(body).toContain('«Inés», una asistente automatizada');
    expect(body).toContain('no es una persona');
    expect(body).toContain('quiero hablar con una persona');
    expect(body).toContain('ginecologiaintegralgto@gmail.com');
    // Zapier: transporte con texto + PSID en ambos sentidos.
    expect(body).toContain('Puente de transporte de Messenger');
    expect(body).toContain('PSID destinatario');
    // Google espejo: nombre completo, correo y teléfono sí se copian.
    expect(body).toContain('nombre completo');
    expect(body).toContain('teléfono y correo');
    expect(body).toContain('intervalos ocupado/libre');
    // Retención concreta prevista, no genérica.
    expect(body).toContain('24 meses de tu última cita');
    expect(body).toContain('12 meses');
    expect(body).toContain('7 días después');
    expect(body).not.toContain('Correo de privacidad y derechos ARCO: [PENDIENTE');
  });

  it('cabeceras de seguridad en las tres páginas legales', async () => {
    for (const path of LEGAL_PATHS) {
      const res = await get(`https://recepcionmedica.com${path}`);
      expect(res.headers.get('content-security-policy'), path)
        .toContain("default-src 'none'");
      expect(res.headers.get('content-security-policy'), path)
        .toContain("frame-ancestors 'none'");
      expect(res.headers.get('x-frame-options'), path).toBe('DENY');
      expect(res.headers.get('referrer-policy'), path).toBe('no-referrer');
      expect(res.headers.get('strict-transport-security'), path)
        .toContain('max-age=31536000');
      expect(res.headers.get('strict-transport-security'), path)
        .not.toContain('preload');
      expect(res.headers.get('x-content-type-options'), path).toBe('nosniff');
    }
  });

  it('eliminar-datos: ARCO directo, Zapier/Google y excepciones con plazo', async () => {
    const body = await (await get('https://recepcionmedica.com/eliminar-datos')).text();
    expect(body).toContain('mailto:ginecologiaintegralgto@gmail.com');
    expect(body).toContain('Zapier');
    expect(body).toContain('evento espejo de Google');
    expect(body).toContain('24 meses');
    expect(body).not.toContain('[PENDIENTE de activar');
  });
});
