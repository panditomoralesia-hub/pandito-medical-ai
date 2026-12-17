// Smoke post-deploy de marca (scripts/smoke-brand.mjs): el self-test
// sintético corre sin red y caza título/H1 demo, favicon/manifest de
// consultorio, logo sin marca gráfica y CSS móvil sin wrap/táctiles/
// tabla con scroll. El smoke en vivo (raíz/www/legales) se corre a
// mano tras desplegar: node scripts/smoke-brand.mjs
import { describe, it, expect } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { BRAND_HTML } from '../worker/routes/brand';

const execFileAsync = promisify(execFile);

describe('smoke de marca Recepcion Medica', () => {
  it('landing publica precio vigente y activación concierge sin prometer WhatsApp', () => {
    expect(BRAND_HTML).toContain('$2,500 MXN/mes');
    expect(BRAND_HTML).toContain('$2,500 MXN al mes');
    expect(BRAND_HTML).toContain('instalación y soporte incluidos');
    expect(BRAND_HTML).toContain('Tú no instalas nada');
    expect(BRAND_HTML).toContain('no incluye\nWhatsApp ni llamadas');
    expect(BRAND_HTML).not.toContain('$2,000');
  });


  it('self-test sintético pasa 10/10 sin red ni PII', async () => {
    const { stdout } = await execFileAsync(
      process.execPath,
      ['scripts/smoke-brand.mjs', 'self-test'],
      { cwd: process.cwd(), timeout: 30_000 },
    );
    expect(stdout).toContain('SELF-TEST OK: 10/10');
  }, 35_000);

  it('uso inválido sale con código 2 sin tocar la red', async () => {
    await expect(
      execFileAsync(
        process.execPath,
        ['scripts/smoke-brand.mjs', '--base', 'no-es-url'],
        { cwd: process.cwd(), timeout: 30_000 },
      ),
    ).rejects.toMatchObject({ code: 2 });
  }, 35_000);
});
