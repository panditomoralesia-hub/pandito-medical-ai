import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const adminApp = readFileSync(new URL('../src/admin/AdminApp.tsx', import.meta.url), 'utf8');

describe('superadmin con un solo consultorio', () => {
  it('lo selecciona automáticamente para que Agenda cargue las citas', () => {
    expect(adminApp).toContain("tenants.length !== 1");
    expect(adminApp).toContain("params.set('tenantId', unico.id)");
    expect(adminApp).toContain("pandito-superadmin-tenant-auto");
  });

  it('respeta quitar el tenant manualmente en la misma pestaña', () => {
    expect(adminApp).toContain("sessionStorage.setItem('pandito-superadmin-tenant-auto', 'off')");
    expect(adminApp).toContain("sessionStorage.getItem('pandito-superadmin-tenant-auto') === 'off'");
  });
});
