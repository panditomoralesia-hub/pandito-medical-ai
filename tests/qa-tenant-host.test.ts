// QA — resolución de tenant por hostname (worker/lib/tenant-host.ts).
// Mapa: raíz/www = marca, app. = panel (tenant por sesión), <slug>. =
// consultorio, citas. = solo correo (nunca tenant), workers.dev/localhost
// = demo compatible. Todo lo demás fail-closed: 'unknown' sin slug.
import { describe, expect, it } from 'vitest';
import {
  DEMO_TENANT_SLUG,
  ROOT_DOMAIN,
  isReservedSubdomain,
  normalizeHostname,
  resolveTenantHost,
  tenantSlugFromHost,
} from '../worker/lib/tenant-host';

describe('marca: raíz y www sin tenant', () => {
  it('recepcionmedica.com es brand', () => {
    expect(resolveTenantHost('recepcionmedica.com')).toEqual({
      kind: 'brand',
      hostname: 'recepcionmedica.com',
      tenantSlug: null,
      subdomain: null,
      reason: 'root',
    });
  });

  it('www.recepcionmedica.com es brand', () => {
    const r = resolveTenantHost('www.recepcionmedica.com');
    expect(r.kind).toBe('brand');
    expect(r.tenantSlug).toBeNull();
    expect(r.subdomain).toBe('www');
  });

  it('ROOT_DOMAIN es el dominio de marca comprado', () => {
    expect(ROOT_DOMAIN).toBe('recepcionmedica.com');
  });
});

describe('app: panel sin tenant por host', () => {
  it('app.recepcionmedica.com es app y no trae slug (manda la sesión)', () => {
    const r = resolveTenantHost('app.recepcionmedica.com');
    expect(r.kind).toBe('app');
    expect(r.tenantSlug).toBeNull();
    expect(tenantSlugFromHost('app.recepcionmedica.com')).toBeNull();
  });
});

describe('consultorio: <slug>.recepcionmedica.com', () => {
  it('ginecologia.recepcionmedica.com resuelve slug ginecologia', () => {
    expect(resolveTenantHost('ginecologia.recepcionmedica.com')).toEqual({
      kind: 'tenant',
      hostname: 'ginecologia.recepcionmedica.com',
      tenantSlug: 'ginecologia',
      subdomain: 'ginecologia',
      reason: 'tenant-subdomain',
    });
  });

  it('otros slugs válidos con guion y dígitos también resuelven', () => {
    expect(tenantSlugFromHost('clinica-dental-2.recepcionmedica.com')).toBe('clinica-dental-2');
    expect(tenantSlugFromHost('a.recepcionmedica.com')).toBe('a');
  });

  it('acepta URL completa, mayúsculas, puerto y punto final', () => {
    expect(tenantSlugFromHost('https://Ginecologia.RecepcionMedica.COM/reservar?x=1')).toBe(
      'ginecologia',
    );
    expect(tenantSlugFromHost('ginecologia.recepcionmedica.com:443')).toBe('ginecologia');
    expect(tenantSlugFromHost('ginecologia.recepcionmedica.com.')).toBe('ginecologia');
    expect(tenantSlugFromHost(new URL('https://ginecologia.recepcionmedica.com/'))).toBe(
      'ginecologia',
    );
  });
});

describe('citas: solo correo, nunca tenant', () => {
  it('citas.recepcionmedica.com es email sin slug', () => {
    const r = resolveTenantHost('citas.recepcionmedica.com');
    expect(r.kind).toBe('email');
    expect(r.tenantSlug).toBeNull();
    expect(tenantSlugFromHost('citas.recepcionmedica.com')).toBeNull();
  });

  it('subdominios bajo citas. (MAIL FROM de Resend) también son email', () => {
    for (const host of [
      'send.citas.recepcionmedica.com',
      'a.b.citas.recepcionmedica.com',
    ]) {
      const r = resolveTenantHost(host);
      expect(r.kind, host).toBe('email');
      expect(r.tenantSlug, host).toBeNull();
    }
  });

  it('citas está en la lista de reservados', () => {
    expect(isReservedSubdomain('citas')).toBe(true);
    expect(isReservedSubdomain('CITAS')).toBe(true);
    expect(isReservedSubdomain('ginecologia')).toBe(false);
  });
});

describe('demo compatible: workers.dev y localhost', () => {
  it('la URL demo actual resuelve al tenant demo del seed', () => {
    const r = resolveTenantHost('pandito-medical-ai.pandito-mx.workers.dev');
    expect(r.kind).toBe('demo');
    expect(r.tenantSlug).toBe('demo');
    expect(DEMO_TENANT_SLUG).toBe('demo');
  });

  it('URLs de preview de workers.dev también son demo', () => {
    expect(
      tenantSlugFromHost('a1b2c3-pandito-medical-ai.pandito-mx.workers.dev'),
    ).toBe('demo');
  });

  it('workers.dev pelón o con una etiqueta no es demo', () => {
    expect(resolveTenantHost('workers.dev').kind).toBe('unknown');
    expect(resolveTenantHost('pandito-mx.workers.dev').kind).toBe('unknown');
    expect(tenantSlugFromHost('pandito-mx.workers.dev')).toBeNull();
  });

  it('localhost y 127.0.0.1 son demo; <slug>.localhost replica el mapa', () => {
    expect(resolveTenantHost('localhost:8787').kind).toBe('demo');
    expect(tenantSlugFromHost('127.0.0.1:8787')).toBe('demo');
    expect(tenantSlugFromHost('[::1]:8787')).toBe('demo');
    expect(tenantSlugFromHost('ginecologia.localhost:8787')).toBe('ginecologia');
    expect(resolveTenantHost('app.localhost').kind).toBe('app');
    expect(resolveTenantHost('citas.localhost').kind).toBe('email');
    expect(resolveTenantHost('www.localhost').kind).toBe('brand');
  });
});

describe('fail-closed: nada más produce tenant', () => {
  it('subdominios reservados no son consultorio (demo incluido)', () => {
    for (const label of ['api', 'admin', 'panel', 'mail', 'demo', 'dev', 'staging', 'test']) {
      const r = resolveTenantHost(`${label}.recepcionmedica.com`);
      expect(r.kind, label).toBe('unknown');
      expect(r.tenantSlug, label).toBeNull();
      expect(r.reason, label).toBe('reserved-subdomain');
    }
  });

  it('subdominios anidados no resuelven tenant', () => {
    const r = resolveTenantHost('ginecologia.app.recepcionmedica.com');
    expect(r.kind).toBe('unknown');
    expect(r.tenantSlug).toBeNull();
    expect(resolveTenantHost('a.b.recepcionmedica.com').reason).toBe('nested-subdomain');
  });

  it('hosts ajenos y suplantaciones del dominio raíz no resuelven', () => {
    for (const host of [
      'ejemplo.com',
      'ginecologia.ejemplo.com',
      'recepcionmedica.com.evil.com',
      'evilrecepcionmedica.com',
      'ginecologia-recepcionmedica.com',
      '192.168.1.10',
      '8.8.8.8',
    ]) {
      const r = resolveTenantHost(host);
      expect(r.kind, host).toBe('unknown');
      expect(r.tenantSlug, host).toBeNull();
    }
  });

  it('punycode y etiquetas con forma inválida no resuelven', () => {
    for (const host of [
      'xn--ginecologa-9db.recepcionmedica.com',
      '-ginecologia.recepcionmedica.com',
      'ginecologia-.recepcionmedica.com',
      'ginecologia_integral.recepcionmedica.com',
      `${'a'.repeat(64)}.recepcionmedica.com`,
    ]) {
      const r = resolveTenantHost(host);
      expect(r.kind, host).toBe('unknown');
      expect(r.tenantSlug, host).toBeNull();
    }
  });

  it('entradas inválidas o no-string caen en unknown sin slug', () => {
    for (const input of ['', '   ', 'con espacios.com', null, undefined, 42, {}, [], true]) {
      const r = resolveTenantHost(input);
      expect(r.kind, String(input)).toBe('unknown');
      expect(r.tenantSlug, String(input)).toBeNull();
      expect(r.reason, String(input)).toBe('invalid-host');
    }
  });
});

describe('normalizeHostname', () => {
  it('normaliza URL, puerto, mayúsculas y punto final', () => {
    expect(normalizeHostname('https://App.RecepcionMedica.com:8443/admin')).toBe(
      'app.recepcionmedica.com',
    );
    expect(normalizeHostname('  GINECOLOGIA.recepcionmedica.com.  ')).toBe(
      'ginecologia.recepcionmedica.com',
    );
    expect(normalizeHostname('localhost:8787')).toBe('localhost');
  });

  it('devuelve null ante entradas inutilizables', () => {
    expect(normalizeHostname('')).toBeNull();
    expect(normalizeHostname('https://')).toBeNull();
    expect(normalizeHostname('a..b.com')).toBeNull();
    expect(normalizeHostname(null)).toBeNull();
    expect(normalizeHostname(123)).toBeNull();
  });
});
