import { describe, it, expect } from 'vitest';
import { BRAND_HTML, ROBOTS_TXT, SITEMAP_XML } from '../worker/routes/brand';

describe('SEO Recepcion Medica', () => {
  it('landing indexable con schema y FAQ visibles', () => {
    expect(BRAND_HTML).toContain('content="index,follow');
    expect(BRAND_HTML).toContain('"@type":"SoftwareApplication"');
    expect(BRAND_HTML).toContain('Secretaria IA para consultorios y ginecólogas');
    expect(BRAND_HTML).toContain('¿Sirve para un consultorio de ginecología?');
    expect(BRAND_HTML).not.toContain('noindex');
  });
  it('robots y sitemap reales, sin rutas privadas', () => {
    expect(ROBOTS_TXT).toContain('Sitemap: https://recepcionmedica.com/sitemap.xml');
    expect(ROBOTS_TXT).toContain('Disallow: /admin');
    expect(SITEMAP_XML).toContain('<loc>https://recepcionmedica.com/</loc>');
    expect(SITEMAP_XML).not.toContain('/admin');
    expect(SITEMAP_XML).not.toContain('ginecologia.recepcionmedica.com');
  });
});
