/**
 * Cáscara pública dinámica por tenant (index/manifest/offline).
 *
 * Los archivos estáticos (index.html, public/manifest.webmanifest,
 * public/offline.html) nacen etiquetados DEMO y con
 * `robots noindex,nofollow`: es el estado fail-closed correcto
 * mientras el tenant es demo (is_demo=1), desconocido o la D1 no
 * contesta. Cuando el Worker sirve la cáscara en el host de un tenant
 * real (is_demo=0, ver worker/index.ts) —o en app. cuando el
 * despliegue no es demo—, esta transformación retira
 * la etiqueta Demo del título/meta/OG/JSON-LD/noscript/guía de
 * instalación, del manifest y de offline, sin tocar el resto.
 *
 * El `noindex` solo se retira de la página pública indexable
 * (`/` e `/index.html` en <slug>.recepcionmedica.com con tenant
 * real): /manage/<token> y /admin conservan noindex siempre (son
 * superficies privadas), offline.html también (página utilitaria) y
 * workers.dev/localhost también (URL de demo/preview, no canónica),
 * aunque el texto Demo sí se retire ahí si el tenant ya es real.
 *
 * La guía de instalación es un script inline: al cambiar su texto
 * cambia su hash CSP. Quien sirve la cáscara transformada debe
 * recalcular el hash del script data-install-guide y poner la CSP de
 * buildShellCsp() (espejo de public/_headers; tests/qa-pwa.test.ts
 * verifica que no diverjan).
 */

export type PublicShellKind = 'index' | 'manifest' | 'offline';

export interface PublicShellOptions {
  /** Tenant real confirmado en D1 (is_demo=0). Sin esto no se toca nada. */
  realTenant: boolean;
  /** Solo la landing pública del subdominio real pierde el noindex. */
  indexable: boolean;
  /**
   * Host app. (panel): identidad PWA de Recepcion Medica y arranque en
   * /admin. Sin esto, la identidad es la del consultorio y arranca en /.
   */
  appPanel?: boolean;
}

/** CSP de public/_headers con el hash de la guía de instalación dado. */
export function buildShellCsp(installGuideHash: string): string {
  return (
    "default-src 'self'; script-src 'self' https://challenges.cloudflare.com " +
    `'sha256-TbDBAE4Lsw5fSKP5vbbMua/28t0f2ZTjNfslSD6u6BY=' '${installGuideHash}' ` +
    "'sha256-0P2UEehQtmH2wlXWogyBulD4gQ7UuunwsCkocNGSqiw='; " +
    "style-src 'self' https://fonts.googleapis.com 'unsafe-inline'; " +
    "font-src 'self' https://fonts.gstatic.com data:; " +
    "img-src 'self' data: blob: https:; " +
    "connect-src 'self' https://challenges.cloudflare.com; " +
    'frame-src https://challenges.cloudflare.com; ' +
    "worker-src 'self' blob:; manifest-src 'self'; media-src 'self' data: blob:; " +
    "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
  );
}

/** Hash CSP de la guía de instalación tal como viene en index.html. */
export const INSTALL_GUIDE_HASH =
  'sha256-lDfu8SrYZd1PBWZ4qH4OYsrFzc0TeZI2emFqWCfLyVY=';

/** Cabeceras de seguridad espejo de la regla /* de public/_headers. */
export function shellSecurityHeaders(
  installGuideHash: string = INSTALL_GUIDE_HASH,
): Record<string, string> {
  return {
    'Content-Security-Policy': buildShellCsp(installGuideHash),
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'X-Content-Type-Options': 'nosniff',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  };
}

function transformIndex(html: string, indexable: boolean, appPanel = false): string {
  let out = html;
  if (indexable) {
    out = out.replace(/\s*<meta name="robots" content="noindex,nofollow" \/>/, '');
  }
  out = out
    .replaceAll(' — Demo', '')
    .replaceAll(
      'Demo: disponibilidad de ejemplo, no real.',
      'Agenda tu chequeo en línea.',
    )
    .replaceAll('Gineco Gto demo', 'Gineco Gto')
    .replaceAll('Ginecología Integral Gto (demo)', 'Ginecología Integral Gto')
    .replaceAll(
      'Demo: la disponibilidad mostrada es de ejemplo y no es real.',
      'Agenda tu chequeo en línea.',
    )
    .replaceAll(
      'Para ver esta demostración necesitas activar JavaScript',
      'Para ver esta página necesitas activar JavaScript',
    )
    .replaceAll(' La disponibilidad mostrada es de ejemplo y no es real.', '')
    // Guía de instalación (script inline; su hash CSP se recalcula al servir).
    .replaceAll('Instalar la demo en tu dispositivo', 'Instalar en tu dispositivo')
    .replaceAll('Instala la demo «Gineco Gto»', 'Instala «Gineco Gto»')
    .replaceAll(
      'Es una demostración: la disponibilidad es de ejemplo y no confirma citas reales.',
      'Tenla a la mano para agendar y consultar tu cita.',
    )
    .replaceAll('Instalar demo', 'Instalar');
  if (appPanel) {
    // El mismo index sirve la pública y el panel; en app. la identidad
    // instalable es Recepcion Medica, no el consultorio de turno.
    out = out
      .replace(
        '<title>Ginecología Integral Gto · Dra. Blanca Carranza</title>',
        '<title>Recepcion Medica · Panel</title>',
      )
      .replace(
        /(<meta name="description" content=")[^"]*(" \/>)/,
        '$1Panel de Recepcion Medica para administrar agenda, pacientes y conversaciones del consultorio.$2',
      )
      .replaceAll(
        '<meta name="apple-mobile-web-app-title" content="Gineco Gto" />',
        '<meta name="apple-mobile-web-app-title" content="Recepcion" />',
      )
      .replaceAll(
        '<meta name="application-name" content="Gineco Gto" />',
        '<meta name="application-name" content="Recepcion Medica" />',
      )
      .replaceAll(
        '<meta property="og:site_name" content="Gineco Gto" />',
        '<meta property="og:site_name" content="Recepcion Medica" />',
      )
      .replace(
        /(<meta property="og:title" content=")[^"]*(" \/>)/,
        '$1Recepcion Medica · Panel$2',
      )
      .replace(
        /(<meta property="og:description" content=")[^"]*(" \/>)/,
        '$1Panel de Recepcion Medica para administrar agenda, pacientes y conversaciones del consultorio.$2',
      )
      .replace(
        /(<meta name="twitter:title" content=")[^"]*(" \/>)/,
        '$1Recepcion Medica · Panel$2',
      )
      .replace(
        /(<meta name="twitter:description" content=")[^"]*(" \/>)/,
        '$1Panel de Recepcion Medica para administrar agenda, pacientes y conversaciones del consultorio.$2',
      )
      .replaceAll(
        '"name": "Ginecología Integral Gto",',
        '"name": "Recepcion Medica",',
      )
      .replace(
        /("description": ")Chequeo ginecológico completo por \$1,200 MXN[^"]*(",)/,
        '$1Panel de Recepcion Medica para administrar agenda, pacientes y conversaciones del consultorio.$2',
      )
      .replaceAll(
        '<strong>Ginecología Integral Gto · Dra. Blanca Carranza</strong>',
        '<strong>Recepcion Medica · Panel</strong>',
      )
      .replaceAll('Instala «Gineco Gto»', 'Instala «Recepcion»')
      .replaceAll(
        'Tenla a la mano para agendar y consultar tu cita.',
        'Ten el panel a la mano en tu dispositivo.',
      );
  }
  return out;
}

function transformManifest(raw: string, appPanel = false): string {
  let manifest: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return raw;
    manifest = parsed as Record<string, unknown>;
  } catch {
    return raw;
  }
  const stripDemo = (v: unknown): unknown =>
    typeof v === 'string'
      ? v.replace(/\s*\(demo\)\s*$/i, '').replace(/\s+demo\s*$/i, '')
      : v;
  manifest.name = stripDemo(manifest.name);
  manifest.short_name = stripDemo(manifest.short_name);
  if (typeof manifest.description === 'string' && /demo/i.test(manifest.description)) {
    const name = typeof manifest.name === 'string' && manifest.name
      ? manifest.name
      : 'el consultorio';
    manifest.description =
      `Agenda de ${name}: servicios, horarios y contacto del consultorio.`;
  }
  if (Array.isArray(manifest.shortcuts)) {
    manifest.shortcuts = manifest.shortcuts.map((shortcut) => {
      if (!shortcut || typeof shortcut !== 'object') return shortcut;
      const s = { ...(shortcut as Record<string, unknown>) };
      s.name = stripDemo(s.name);
      s.short_name = stripDemo(s.short_name);
      if (typeof s.description === 'string' && /demo|ejemplo/i.test(s.description)) {
        s.description = 'Abre la agenda en línea del consultorio';
      }
      return s;
    });
  }
  if (appPanel) {
    manifest.id = '/admin';
    manifest.name = 'Recepcion Medica';
    manifest.short_name = 'Recepcion';
    manifest.description =
      'Panel de Recepcion Medica para administrar agenda, pacientes y conversaciones del consultorio.';
    manifest.start_url = '/admin';
    manifest.scope = '/';
    const icon = [{
      purpose: 'any',
      sizes: '192x192',
      src: '/icons/icon-192.png',
      type: 'image/png',
    }];
    manifest.shortcuts = [
      {
        description: 'Abre el panel de Recepcion Medica',
        icons: icon,
        name: 'Panel',
        short_name: 'Panel',
        url: '/admin',
      },
      {
        description: 'Abre la agenda del consultorio',
        icons: icon,
        name: 'Agenda',
        short_name: 'Agenda',
        url: '/admin#agenda',
      },
      {
        description: 'Abre las conversaciones del consultorio',
        icons: icon,
        name: 'Conversaciones',
        short_name: 'Mensajes',
        url: '/admin#conversaciones',
      },
    ];
  } else {
    manifest.id = '/';
    manifest.start_url = '/';
    manifest.scope = '/';
  }
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

function transformOffline(html: string): string {
  // offline conserva su noindex siempre: es página utilitaria, no landing.
  return html
    .replaceAll('Ginecología Integral Gto (demo)', 'Ginecología Integral Gto')
    .replaceAll(
      'Demo de Ginecología Integral Gto: la disponibilidad es de ejemplo y esta página no confirma citas reales.',
      'Ginecología Integral Gto: esta página sin conexión no confirma citas reales.',
    );
}

/**
 * Transforma la cáscara para un tenant real; sin tenant real devuelve
 * el cuerpo intacto (demo/desconocido = etiqueta Demo + noindex).
 */
export function transformPublicShell(
  body: string,
  kind: PublicShellKind,
  opts: PublicShellOptions,
): string {
  if (!opts.realTenant) return body;
  if (kind === 'manifest') return transformManifest(body, opts.appPanel);
  if (kind === 'offline') return transformOffline(body);
  return transformIndex(body, opts.indexable, opts.appPanel);
}

/** Contenido del script inline de la guía, para recalcular su hash CSP. */
export function installGuideScript(html: string): string | null {
  return html.match(/<script data-install-guide>([\s\S]*?)<\/script>/)?.[1] ?? null;
}
