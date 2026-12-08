/**
 * Resolución de tenant por hostname — PANDITO MEDICAL AI.
 *
 * Mapa de hosts (dominio de marca: recepcionmedica.com):
 * - recepcionmedica.com y www.recepcionmedica.com → 'brand': sitio de
 *   marca/landing. Sin tenant.
 * - app.recepcionmedica.com → 'app': panel de administración. Sin tenant
 *   por host a propósito: el tenant del panel sale de la sesión del
 *   usuario (tenantScope), nunca del hostname, para que nadie cambie de
 *   consultorio editando la URL.
 * - <slug>.recepcionmedica.com → 'tenant': página pública del consultorio,
 *   p. ej. ginecologia.recepcionmedica.com → slug 'ginecologia'. El slug es
 *   solo un candidato: quien lo consume DEBE validarlo contra la D1
 *   (requireTenant/getTenantBySlug) y responder 404 si no existe o está
 *   suspendido. Este módulo no toca la base ni decide existencia.
 * - citas.recepcionmedica.com (y cualquier subdominio bajo citas., p. ej.
 *   send.citas.recepcionmedica.com) → 'email': subdominio reservado SOLO
 *   para correo saliente (Resend: SPF/DKIM/DMARC y MAIL FROM). Nunca es
 *   tenant, aunque existiera un tenant con slug 'citas': la reserva gana.
 * - *.workers.dev (p. ej. pandito-medical-ai.pandito-mx.workers.dev) →
 *   'demo' con slug 'demo', para que la demo actual siga funcionando tal
 *   cual (el seed demo usa slug 'demo'). localhost/127.0.0.1 sin subdominio
 *   también → 'demo'; <slug>.localhost → 'tenant' para probar en local el
 *   mismo mapa que en producción.
 * - Todo lo demás → 'unknown' sin tenant (fail-closed): hosts ajenos,
 *   subdominios anidados (a.b.recepcionmedica.com), etiquetas reservadas
 *   (api, admin, mail, demo, …), punycode (xn--…), IPs y entradas
 *   inválidas jamás producen un slug.
 *
 * Seguridad:
 * - El hostname NO autentica nada: solo elige qué página pública mostrar.
 *   Los datos siguen tenant-scoped por tenant_id en cada consulta y el
 *   panel sigue mandando por sesión.
 * - Quien llame debe pasar el hostname de la URL de la petición
 *   (new URL(c.req.url).hostname), NUNCA cabeceras tipo X-Forwarded-Host,
 *   que el cliente puede falsificar.
 * - Sin DNS, sin red, sin secretos y sin efectos: función pura, para que
 *   se pueda probar entera en tests/qa-tenant-host.test.ts. Cablearla en
 *   worker/index.ts y crear los registros DNS son pasos aparte, con
 *   autorización de Pandito.
 */

/** Dominio raíz de marca. Los consultorios viven en <slug>.<ROOT_DOMAIN>. */
export const ROOT_DOMAIN = 'recepcionmedica.com';

/** Slug del tenant demo (seed-demo.sql); lo usan workers.dev y localhost. */
export const DEMO_TENANT_SLUG = 'demo';

export type TenantHostKind =
  | 'brand' // raíz/www: marca, sin tenant
  | 'app' // app.: panel, tenant por sesión
  | 'tenant' // <slug>.: consultorio público
  | 'email' // citas. (y bajo citas.): solo correo, nunca tenant
  | 'demo' // workers.dev / localhost: demo compatible
  | 'unknown'; // todo lo demás, fail-closed

export interface TenantHostResolution {
  kind: TenantHostKind;
  /** Hostname normalizado (minúsculas, sin puerto ni punto final); '' si no se pudo normalizar. */
  hostname: string;
  /**
   * Slug candidato del consultorio. Solo viene con kind 'tenant' (la
   * etiqueta del subdominio) o 'demo' ('demo'); en cualquier otro kind es
   * null. Aun con slug, hay que validarlo contra la D1 antes de servir.
   */
  tenantSlug: string | null;
  /** Primera etiqueta bajo ROOT_DOMAIN (o bajo localhost); null si no aplica. */
  subdomain: string | null;
  /** Código corto del porqué, para logs/depuración. No mostrar al usuario. */
  reason:
    | 'root'
    | 'www'
    | 'app'
    | 'email'
    | 'tenant-subdomain'
    | 'workers-dev-demo'
    | 'localhost-demo'
    | 'reserved-subdomain'
    | 'nested-subdomain'
    | 'foreign-host'
    | 'invalid-host';
}

/**
 * Etiquetas bajo ROOT_DOMAIN que nunca pueden ser slug de consultorio.
 * 'www'/'app'/'citas' tienen kind propio; el resto cae en 'unknown'.
 * 'demo' está reservado para que el tenant demo del seed no quede expuesto
 * en el dominio de producción: la demo vive en workers.dev/localhost.
 */
export const RESERVED_SUBDOMAINS: ReadonlySet<string> = new Set([
  'www',
  'app',
  'citas',
  'api',
  'admin',
  'panel',
  'mail',
  'correo',
  'smtp',
  'imap',
  'pop',
  'mx',
  'ftp',
  'ns1',
  'ns2',
  'cdn',
  'assets',
  'static',
  'status',
  'soporte',
  'ayuda',
  'blog',
  'dev',
  'staging',
  'test',
  'demo',
]);

export function isReservedSubdomain(label: string): boolean {
  return RESERVED_SUBDOMAINS.has(label.toLowerCase());
}

/**
 * Forma válida de slug: misma regla que tenantSlugSchema en
 * worker/routes/public.ts (^[a-z0-9-]+$, máx 80), más las reglas de
 * etiqueta DNS que un hostname ya impone (1–63, sin guion al inicio/fin)
 * y rechazo de punycode (xn--) para evitar consultorios homógrafos.
 */
const SLUG_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function isValidSlugLabel(label: string): boolean {
  return label.length <= 63 && !label.startsWith('xn--') && SLUG_LABEL_RE.test(label);
}

/**
 * Normaliza una entrada a hostname: acepta URL completa, host con puerto
 * o hostname pelón. Devuelve null si no hay hostname utilizable (no-string,
 * vacío, espacios internos, caracteres fuera de [a-z0-9.-], etiquetas
 * vacías o con guion al inicio/fin, longitud total > 253).
 */
export function normalizeHostname(input: unknown): string | null {
  let raw: string;
  if (input instanceof URL) {
    raw = input.hostname;
  } else if (typeof input === 'string') {
    raw = input.trim();
    if (raw.includes('://')) {
      try {
        raw = new URL(raw).hostname;
      } catch {
        return null;
      }
    } else {
      // Host pelón: fuera ruta/query/fragmento y puerto si vinieran.
      raw = raw.split(/[/?#]/, 1)[0] ?? '';
      if (raw.startsWith('[')) {
        // IPv6 entre corchetes: se conserva el interior para clasificarlo
        // como host ajeno; nunca puede ser tenant.
        const close = raw.indexOf(']');
        if (close === -1) return null;
        raw = raw.slice(1, close);
      } else {
        raw = raw.split(':', 1)[0] ?? '';
      }
    }
  } else {
    return null;
  }

  const host = raw.toLowerCase().replace(/\.$/, '');
  if (!host || host.length > 253 || /\s/.test(host)) return null;
  // IPv6 (con ':') o IPv4: hostname válido como texto, pero ajeno.
  if (host.includes(':')) return host;
  if (!/^[a-z0-9.-]+$/.test(host)) return null;
  const labels = host.split('.');
  if (labels.some((label) => !isValidSlugLabel(label))) return null;
  return host;
}

function resolution(
  kind: TenantHostKind,
  hostname: string,
  tenantSlug: string | null,
  subdomain: string | null,
  reason: TenantHostResolution['reason'],
): TenantHostResolution {
  return { kind, hostname, tenantSlug, subdomain, reason };
}

/**
 * Clasifica un hostname (o URL) según el mapa de arriba. Función pura y
 * fail-closed: ante cualquier duda devuelve kind 'unknown' y slug null.
 */
export function resolveTenantHost(input: unknown): TenantHostResolution {
  const hostname = normalizeHostname(input);
  if (hostname === null) {
    return resolution('unknown', '', null, null, 'invalid-host');
  }

  // Demo local: localhost pelón o 127.0.0.1/::1 → tenant demo;
  // <slug>.localhost replica el mapa de producción para probar en local.
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') {
    return resolution('demo', hostname, DEMO_TENANT_SLUG, null, 'localhost-demo');
  }
  if (hostname.endsWith('.localhost')) {
    const labels = hostname.slice(0, -'.localhost'.length).split('.');
    return classifySubdomain(hostname, labels);
  }

  // Demo en Cloudflare: <worker>.<cuenta>.workers.dev (y URLs de preview
  // <versión>-<worker>.<cuenta>.workers.dev). workers.dev pelón o con una
  // sola etiqueta no es un Worker nuestro: ajeno.
  if (hostname === 'workers.dev' || hostname.endsWith('.workers.dev')) {
    const labels = hostname.split('.');
    if (labels.length >= 4) {
      return resolution('demo', hostname, DEMO_TENANT_SLUG, null, 'workers-dev-demo');
    }
    return resolution('unknown', hostname, null, null, 'foreign-host');
  }

  if (hostname === ROOT_DOMAIN) {
    return resolution('brand', hostname, null, null, 'root');
  }
  if (hostname.endsWith(`.${ROOT_DOMAIN}`)) {
    const labels = hostname.slice(0, -(ROOT_DOMAIN.length + 1)).split('.');
    return classifySubdomain(hostname, labels);
  }

  return resolution('unknown', hostname, null, null, 'foreign-host');
}

/**
 * Clasifica las etiquetas bajo el dominio raíz (o bajo localhost, que usa
 * el mismo mapa). `labels` va de izquierda a derecha: en
 * send.citas.recepcionmedica.com es ['send', 'citas'].
 */
function classifySubdomain(hostname: string, labels: string[]): TenantHostResolution {
  const first = labels[0] ?? '';
  const last = labels[labels.length - 1] ?? '';

  // citas. y todo lo que cuelgue de citas. es correo (Resend usa p. ej.
  // send.citas.… como MAIL FROM): nunca tenant, ni anidado ni pelón.
  if (last === 'citas') {
    return resolution('email', hostname, null, 'citas', 'email');
  }
  if (labels.length > 1) {
    return resolution('unknown', hostname, null, first || null, 'nested-subdomain');
  }
  if (first === 'www') return resolution('brand', hostname, null, first, 'www');
  if (first === 'app') return resolution('app', hostname, null, first, 'app');
  if (isReservedSubdomain(first) || !isValidSlugLabel(first)) {
    return resolution('unknown', hostname, null, first || null, 'reserved-subdomain');
  }
  return resolution('tenant', hostname, first, first, 'tenant-subdomain');
}

/** Atajo: slug candidato del host, o null si el host no es de consultorio/demo. */
export function tenantSlugFromHost(input: unknown): string | null {
  return resolveTenantHost(input).tenantSlug;
}
