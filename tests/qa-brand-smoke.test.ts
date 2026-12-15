// Smoke post-deploy de marca (scripts/smoke-brand.mjs): el self-test
// sintético corre sin red y caza título/H1 demo, favicon/manifest de
// consultorio, logo sin marca gráfica y CSS móvil sin wrap/táctiles/
// tabla con scroll. El smoke en vivo (raíz/www/legales) se corre a
// mano tras desplegar: node scripts/smoke-brand.mjs
import { describe, it, expect } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

describe('smoke de marca Recepcion Medica', () => {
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
