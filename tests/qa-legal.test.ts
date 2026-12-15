// Páginas legales públicas (borrador pendiente de revisión legal):
// servidas por el Worker sin JS ni tenant en marca/demo/panel/consultorio,
// cerradas en citas. (solo correo), con responsable y encargados reales
// y sin RFC/domicilio/cédula inventados.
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
    for (const encargado of ['Cloudflare', 'Meta', 'Resend', 'DeepSeek', 'Google']) {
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
});
