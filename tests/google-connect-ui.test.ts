import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const system = readFileSync(new URL('../src/admin/views/System.tsx', import.meta.url), 'utf8');

describe('Google connect UI', () => {
  it('usa confirmación en tarjeta, no diálogo nativo que pueda descartarse en silencio', () => {
    expect(system).toContain('confirmingConnect');
    expect(system).toContain('Continuar a Google');
    expect(system).not.toContain('Se abrirá Google para que ${doctor.doctorName} autorice el acceso con SU propia cuenta de Google.\\n\\n');
  });

  it('selector normaliza alias primary y marcar otro no desmarca el principal', () => {
    expect(system).toContain("cal.primary)?.id");
    expect(system).toContain("id === 'primary' && primaryId ? primaryId : id");
    expect(system).not.toContain("busyIds.filter((id) => id !== 'primary')");
    expect(system).toContain('checked={busyIds.includes(cal.id)}');
  });

  it('libera busy aunque la URL de autorización sea inválida', () => {
    const connect = system.slice(system.indexOf('async function connectConfirmed'), system.indexOf('async function sync'));
    expect(connect).toContain('finally');
    expect(connect).toContain("setBusy('')");
    expect(connect).toContain('window.location.assign(r.authUrl)');
  });
});
