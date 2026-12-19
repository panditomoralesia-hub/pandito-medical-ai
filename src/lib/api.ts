// Cliente fetch tipado — PANDITO MEDICAL AI (público + auth + admin + google)
// Contrato real (worker/index.ts + worker/routes/*, ver CONTRACT.md):
//  - Errores API: { error: string, code?: string, ...extra } — se propagan
//    como ApiError con status, code y el resto del payload en `details`
//    (p. ej. `issues` de validación, `missing` de Google). Nada se traga:
//    un 2xx con HTML (fallback SPA tapando una ruta /api inexistente), con
//    JSON inválido o vacío/null también rechaza, en vez de entregar
//    basura tipada.
//  - Sesión: cookie HttpOnly del mismo origen. credentials: 'same-origin'
//    (nunca 'include': este cliente solo habla con rutas relativas /api/*
//    del propio origen; una URL absoluta o protocol-relative se rechaza
//    antes de fetch para no filtrar la cookie ni inventar destinos).
//  - Canales de aviso únicos: 'email' | 'messenger' | 'both' (ningún otro).
//  - Superadmin: ?tenantId= de la URL del panel se propaga a /api/admin/*
//    solo si la sesión conocida (login/me) es superadmin. Un usuario normal
//    nunca lo manda: su tenant sale de la sesión y un parámetro ajeno en la
//    URL no debe romperle el panel con un 403. El servidor (tenantScope)
//    sigue siendo la autoridad; esto solo evita perder el parámetro.
//  - Timeout siempre (AbortController, cubre fetch + lectura del cuerpo):
//    lectura 20 s, escritura 60 s (sync/pruebas de integración tardan más).
//    Sin timeout una petición colgada dejaba la vista cargando para siempre.
//  - Reintento SOLO en lecturas seguras (GET) y solo ante fallo transitorio
//    (red, timeout, 502/503/504), máx. 3 intentos con backoff y respetando
//    Retry-After corto. Una escritura jamás se reintenta sola: si la
//    respuesta se pierde no se sabe si el servidor la aplicó, y el error lo
//    dice así («verifica antes de intentarlo otra vez») en vez de fingir
//    que no pasó nada o duplicar la acción.
//  - Nada de logs aquí y nada sensible en el error: ningún mensaje/detalle
//    incluye la ruta (lleva el token de /manage/:token), el cuerpo enviado
//    ni la causa cruda de fetch; el mensaje y los detalles del servidor se
//    sanean (Bearer/JWT/claves y campos token/password/secret fuera) antes
//    de que una vista los pinte o un error boundary los mande a consola.

/** Slug del único tenant demo sembrado (migrations/seed-demo.sql). */
export const DEMO_TENANT_SLUG = 'demo';

/**
 * Subdominios de recepcionmedica.com que nunca son consultorio (espejo
 * de RESERVED_SUBDOMAINS en worker/lib/tenant-host.ts, que el front no
 * importa porque vive en el Worker).
 */
const RESERVED_TENANT_LABELS = new Set([
  'www', 'app', 'citas', 'api', 'admin', 'panel', 'mail', 'correo',
  'smtp', 'imap', 'pop', 'mx', 'ftp', 'ns1', 'ns2', 'cdn', 'assets',
  'static', 'status', 'soporte', 'ayuda', 'blog', 'dev', 'staging',
  'test', 'demo',
]);
const TENANT_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Slug del consultorio según el hostname, o null si el host no es de
 * consultorio: <slug>.recepcionmedica.com y <slug>.localhost (pruebas
 * locales con el mismo mapa) sí; marca, app., citas., reservados,
 * workers.dev, localhost pelón y hosts ajenos no. Es solo candidato:
 * el servidor lo valida contra la D1 igual que siempre.
 */
export function tenantSlugFromHostname(hostname: string): string | null {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  const label = host.endsWith('.recepcionmedica.com')
    ? host.slice(0, -'.recepcionmedica.com'.length)
    : host.endsWith('.localhost')
      ? host.slice(0, -'.localhost'.length)
      : null;
  if (!label || label.includes('.') || label.startsWith('xn--')) return null;
  return TENANT_LABEL_RE.test(label) && !RESERVED_TENANT_LABELS.has(label)
    ? label
    : null;
}

/**
 * Tenant público efectivo en el front, slug-agnóstico:
 * - Host de consultorio: manda el hostname y se ignora ?tenant= (espejo
 *   de resolvePublicTenantSlug del servidor). Así, tras convertir el
 *   tenant demo a su slug real, ginecologia.recepcionmedica.com pide
 *   ese slug sin depender de un default 'demo' quemado.
 * - Resto (workers.dev/localhost de demo, marca, hosts ajenos): el
 *   ?tenant= explícito si viene; sin él, el default demo histórico. En
 *   workers.dev el servidor además cae al único tenant activo si el
 *   slug demo ya no existe (conversión a tenant real), así que ese
 *   default no rompe la URL de demo/preview.
 */
export function resolvePublicTenantSlug(hostname: string, search: string): string {
  const fromHost = tenantSlugFromHostname(hostname);
  if (fromHost) return fromHost;
  const q = new URLSearchParams(search);
  return q.get('tenant')?.trim() || q.get('tenantSlug')?.trim() || DEMO_TENANT_SLUG;
}

export interface ApiErrorDetails { [k: string]: unknown }
export class ApiError extends Error {
  status: number; code?: string;
  /** Campos extra del payload de error (issues, missing, ok, …), sin error/code, ya saneados. */
  details?: ApiErrorDetails;
  /** Retry-After del servidor en ms, si lo mandó (informativo; acotado). */
  retryAfterMs?: number;
  constructor(message: string, status: number, code?: string, details?: ApiErrorDetails, retryAfterMs?: number) {
    super(message); this.name = 'ApiError'; this.status = status; this.code = code; this.details = details;
    this.retryAfterMs = retryAfterMs;
  }
  /** Issues de validación del API público: [{ path, message }]. */
  get issues(): { path: string; message: string }[] | undefined {
    const v = this.details?.issues;
    return Array.isArray(v) ? v as { path: string; message: string }[] : undefined;
  }
}

// Sesión conocida por este cliente (authApi.login/me la registran, logout
// y un me/login fallido la limpian). undefined = aún no se sabe el rol:
// en ese caso NO se propaga tenantId (fail-closed; el panel monta las
// vistas solo después de me/login, así que en la práctica ya se sabe).
let sessionUser: AuthUser | null | undefined;
// Generación de sesión: logout la incrementa para que un login/me que
// resuelva después (petición lenta en vuelo) no resucite el rol de una
// sesión ya cerrada y vuelva a propagar ?tenantId= de superadmin.
let sessionGeneration = 0;
function rememberSessionUser(user: unknown): void {
  sessionUser = user && typeof user === 'object'
    && typeof (user as AuthUser).role === 'string'
    ? user as AuthUser : null;
}

/** Agrega ?tenantId= de la URL del panel a una ruta /api/admin/*, solo
 *  para superadmin y solo si la ruta no trae ya un tenantId explícito
 *  (el argumento del caller, p. ej. googleApi, siempre gana). */
function withAdminTenant(path: string): string {
  if (!path.startsWith('/api/admin/') || sessionUser?.role !== 'superadmin') return path;
  // globalThis con tipo estructural: este archivo también entra al proyecto
  // worker (tests -> src/public/data -> tipos de aquí), donde no hay DOM.
  const loc = (globalThis as { location?: { search: string } }).location;
  if (/[?&]tenantId=/.test(path) || !loc) return path;
  const tenantId = new URLSearchParams(loc.search).get('tenantId')?.trim();
  // Mismo formato que tenantScope en el servidor (id opaco, ≤128): un
  // tenantId pegado con espacios o símbolos en la URL del panel no se
  // propaga, o cada llamada admin del superadmin moriría en 403
  // tenant_forbidden; sin propagarlo responde tenant_required y el
  // banner del panel explica que corrija o quite el parámetro.
  if (!tenantId || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(tenantId)) return path;
  return `${path}${path.includes('?') ? '&' : '?'}tenantId=${encodeURIComponent(tenantId)}`;
}

/** Timeout por intento: lectura corta; escritura amplia (Google sync y
 *  pruebas de integración hacen llamadas externas en el servidor). */
export const API_READ_TIMEOUT_MS = 20_000;
export const API_WRITE_TIMEOUT_MS = 60_000;
/** Intentos totales de una lectura segura (1 + 2 reintentos). */
export const API_READ_MAX_ATTEMPTS = 3;
const READ_RETRY_BACKOFF_MS = [400, 1_200];
/** Retry-After mayor que esto no se espera en silencio: se devuelve el
 *  error honesto y la persona decide cuándo reintentar. */
const READ_RETRY_AFTER_MAX_MS = 5_000;

// Saneado de lo que el servidor devuelve en un error antes de que llegue a
// una vista o a consola vía error boundary: un eco accidental de un token
// o una clave en `error`/`details` no debe filtrarse. No se toca el resto
// del mensaje (folio, horario, teléfono público del consultorio, etc.).
const SECRET_TEXT_PATTERNS: [RegExp, string][] = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [oculto]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[oculto]'],
  [/\b(?:sk-[A-Za-z0-9_-]{8,}|re_[A-Za-z0-9]{8,})\b/g, '[oculto]'],
  [/([?&](?:token|access_token|refresh_token|api[_-]?key|password|secret)=)[^&\s"']+/gi, '$1[oculto]'],
  [/\b(token|password|passwd|secret|api[_-]?key|authorization|cookie)\s*[:=]\s*\S+/gi, '$1=[oculto]'],
];
function scrubErrorText(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRET_TEXT_PATTERNS) out = out.replace(pattern, replacement);
  return out.length > 500 ? `${out.slice(0, 500)}…` : out;
}
const SENSITIVE_DETAIL_KEY = /(token|password|passwd|secret|authorization|cookie|api[_-]?key|credential|private[_-]?key)/i;
function scrubErrorDetails(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return scrubErrorText(value);
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= 4) return '[…]';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => scrubErrorDetails(v, depth + 1));
  if (typeof value === 'object') {
    const out: ApiErrorDetails = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (!SENSITIVE_DETAIL_KEY.test(k)) out[k] = scrubErrorDetails(v, depth + 1);
    }
    return out;
  }
  return undefined;
}
/** Retry-After (segundos o fecha HTTP) en ms, acotado a 2 min; undefined si no viene o no parsea. */
function parseRetryAfterMs(res: Response): number | undefined {
  const raw = res.headers.get('retry-after')?.trim();
  if (!raw) return undefined;
  const seconds = Number(raw);
  const ms = Number.isFinite(seconds) ? seconds * 1_000 : Date.parse(raw) - Date.now();
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 120_000) : undefined;
}
/** Error de transporte honesto: en escritura la respuesta perdida deja el
 *  resultado incierto (pudo aplicarse); en lectura reintentar es seguro. */
function transportError(timedOut: boolean, method: string): ApiError {
  if (method === 'GET') {
    return new ApiError(
      timedOut ? 'La conexión tardó demasiado. Revisa tu internet e inténtalo de nuevo.'
        : 'Sin conexión. Revisa tu internet e inténtalo de nuevo.',
      0, timedOut ? 'timeout' : 'network');
  }
  return new ApiError(
    timedOut
      ? 'La conexión tardó demasiado y no pudimos confirmar si la acción se completó. Verifica el resultado antes de intentarlo otra vez.'
      : 'Se perdió la conexión y no pudimos confirmar si la acción se completó. Verifica el resultado antes de intentarlo otra vez.',
    0, timedOut ? 'timeout' : 'network');
}

async function requestOnce<T>(method: string, path: string, body?: unknown): Promise<T> {
  // Solo rutas relativas del mismo origen bajo '/api/'. Nada de URLs
  // absolutas ni '//host/...' (eso enviaría la cookie de sesión fuera),
  // ni rutas same-origin fuera de la API (este cliente no debe mandar la
  // cookie a otra superficie por accidente). Tampoco '\' ni
  // espacios/controles en ninguna posición: el parser de URL trata '\'
  // como '/' y borra tab/newline, así que '/\host' o '/<tab>/host' se
  // resolverían como '//host' cross-origin pese a no empezar con '//'.
  // Las rutas legítimas van percent-encoded (qs y encodeURIComponent),
  // nunca con espacios ni '\' literales.
  // Tampoco '#': todo lo que sigue es fragmento y nunca llega al
  // servidor, así que un '?tenantId=' tras '#' engañaría a
  // withAdminTenant (creería que ya va explícito) y el tenant se
  // perdería en silencio. Ni segmentos vacíos ('//') ni '.'/'..' en el
  // pathname — incluidas sus formas %2e, que encodeURIComponent no
  // codifica en un id '.'/'..': el parser de URL los normaliza antes
  // de enviar, así que '/api/%2e%2e/api/admin/…' resolvería a admin
  // saltándose el chequeo de prefijo de withAdminTenant y
  // '/api/admin/patients/..' pegaría a otra ruta. Ninguna ruta ni id
  // legítimo del contrato usa esos segmentos (export.csv no es '.').
  const segments = path.split('?')[0].split('/');
  const badSegment = segments.some((seg, i) => i > 0
    && ((seg === '' && i < segments.length - 1) || /^(?:\.|%2e){1,2}$/i.test(seg)));
  if (!path.startsWith('/api/') || badSegment || /[\s\\#\u0000-\u001f\u007f]/.test(path)) {
    throw new ApiError('Ruta de API no válida.', 0, 'invalid_path');
  }
  let payload: string | FormData | undefined;
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  if (isForm) payload = body as FormData;
  else if (body !== undefined) {
    try { payload = JSON.stringify(body); } catch {
      // Circular/BigInt de un caller: ApiError legible, no el TypeError
      // crudo en inglés que errMsg pintaría en la vista. Sin `cause`: la
      // cadena cruda podría llevar datos del formulario a consola.
      throw new ApiError('Datos no válidos. Revisa el formulario e inténtalo de nuevo.', 0, 'invalid_body');
    }
  }
  // Timeout por intento con AbortController; el temporizador sigue vivo
  // durante la lectura del cuerpo (un servidor que manda headers y luego
  // se cuelga también debe cortar). Sin `cause` en el error de transporte:
  // el mensaje ya es honesto y la causa cruda no aporta a la vista.
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller?.abort(); },
    method === 'GET' ? API_READ_TIMEOUT_MS : API_WRITE_TIMEOUT_MS);
  let res: Response;
  let text: string;
  try {
    // Cast de tipos: credentials/cache son del fetch del navegador; los
    // tipos de Workers (proyecto worker, ver withAdminTenant) no los traen.
    res = await fetch(withAdminTenant(path), {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: body !== undefined && !isForm ? { 'Content-Type': 'application/json', Accept: 'application/json' } : { Accept: 'application/json' },
      body: payload,
      signal: controller?.signal,
    } as RequestInit);
    // 401 en admin = sesión expirada/revocada (requireAuth): olvidar el rol
    // conocido para no seguir propagando ?tenantId= de superadmin con una
    // sesión que ya no existe (p. ej. logout en otra pestaña). El servidor
    // ya lo rechazaría; esto evita el 403 confuso tras volver a entrar con
    // otra cuenta sin recargar. Público/manage no tocan la sesión admin.
    if (res.status === 401 && path.startsWith('/api/admin/')) sessionUser = null;
    text = await res.text();
  } catch {
    throw transportError(timedOut, method);
  } finally {
    clearTimeout(timer);
  }
  const retryAfterMs = parseRetryAfterMs(res);
  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  let data: unknown = null;
  if (text) {
    if (contentType.includes('application/json') || contentType.includes('+json')) {
      try { data = JSON.parse(text); } catch {
        throw new ApiError('El servidor respondió algo que no se pudo leer. Inténtalo de nuevo.', res.status, 'invalid_response', undefined, retryAfterMs);
      }
    } else if (contentType.includes('text/html')) {
      // HTML donde se esperaba JSON = fallback SPA o proxy tapando la API.
      // No es un dato válido ni un error {error,code}: se reporta, no se traga.
      throw new ApiError(
        res.ok ? 'El servidor respondió algo que no se pudo leer. Inténtalo de nuevo.'
          : `Algo salió mal (${res.status}). Inténtalo de nuevo.`,
        res.status, 'invalid_response', undefined, retryAfterMs);
    } else {
      // Texto plano legítimo (p. ej. CSV): se entrega tal cual.
      try { data = JSON.parse(text); } catch { data = text; }
    }
  }
  if (!res.ok) {
    const d = (data && typeof data === 'object' && !Array.isArray(data)) ? data as Record<string, unknown> : {};
    // Mensaje del servidor saneado y acotado; code solo con formato de
    // código (snake_case corto), nunca texto libre que la vista/log repita.
    const rawMsg = typeof d.error === 'string' && d.error.trim() ? d.error
      : typeof d.message === 'string' && d.message.trim() ? d.message : null;
    const msg = (rawMsg ? scrubErrorText(rawMsg.trim()) : null)
      ?? (res.status === 401 ? 'Tu sesión expiró. Inicia sesión de nuevo.'
        : res.status === 409 ? 'Ese horario ya no está disponible. Elige otro, por favor.'
        : res.status === 429 ? 'Demasiados intentos. Espera un momento e inténtalo de nuevo.'
        : `Algo salió mal (${res.status}). Inténtalo de nuevo.`);
    const { error: _error, message: _message, code: _code, ...rawDetails } = d;
    const details = scrubErrorDetails(rawDetails) as ApiErrorDetails;
    throw new ApiError(msg, res.status,
      typeof d.code === 'string' && /^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(d.code) ? d.code : undefined,
      Object.keys(details).length ? details : undefined,
      retryAfterMs);
  }
  // 2xx sin cuerpo o JSON null: ningún endpoint del contrato responde
  // así (todo es objeto/arreglo, o texto CSV); entregarlo como T sería
  // el mismo «basura tipada» que el HTML/JSON inválido de arriba y
  // tumbaría la vista al leer propiedades de null.
  if (data === null) {
    throw new ApiError('El servidor respondió algo que no se pudo leer. Inténtalo de nuevo.', res.status, 'invalid_response');
  }
  return data as T;
}

/** Reintento seguro: solo GET (lectura idempotente por contrato) ante
 *  fallo transitorio de transporte o 502/503/504 de gateway. Nunca 4xx
 *  (401/403/404/409/422/429 son respuesta, no transitorio), nunca una
 *  escritura, y nunca contra un Retry-After largo del servidor. Cada
 *  intento reevalúa withAdminTenant dentro de requestOnce, así un 401 o
 *  un logout entre intentos no reenvía el tenant de superadmin. */
async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const maxAttempts = method === 'GET' ? API_READ_MAX_ATTEMPTS : 1;
  for (let attempt = 1; ; attempt++) {
    try {
      return await requestOnce<T>(method, path, body);
    } catch (e) {
      const retryable = e instanceof ApiError
        && (e.code === 'network' || e.code === 'timeout'
          || e.status === 502 || e.status === 503 || e.status === 504)
        && !(e.retryAfterMs !== undefined && e.retryAfterMs > READ_RETRY_AFTER_MAX_MS);
      if (attempt >= maxAttempts || !retryable) throw e;
      const backoff = READ_RETRY_BACKOFF_MS[attempt - 1] ?? 1_200;
      const delay = Math.max(backoff, (e as ApiError).retryAfterMs ?? 0) + Math.random() * 200;
      await new Promise<void>((resolve) => { setTimeout(resolve, delay); });
    }
  }
}
export const apiGet = <T>(path: string) => request<T>('GET', path);
export const apiPost = <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {});
export const apiPatch = <T>(path: string, body?: unknown) => request<T>('PATCH', path, body ?? {});
export const apiPut = <T>(path: string, body?: unknown) => request<T>('PUT', path, body ?? {});
export const apiDelete = <T>(path: string) => request<T>('DELETE', path);
export const qs = (params: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString(); return s ? `?${s}` : '';
};
/** Mensaje para la vista: solo el de ApiError (ya honesto y saneado). Un
 *  Error ajeno puede traer URL con token, datos del formulario o texto de
 *  una librería; no se pinta ni se deja camino a consola tal cual. */
export const errMsg = (e: unknown) => e instanceof ApiError && e.message ? e.message : 'Algo salió mal. Inténtalo de nuevo.';

// ---------- Tipos de dominio ----------
// Forma real de las rutas públicas (worker/routes/public.ts). Los campos
// snake_case / legacy se conservan opcionales solo porque la normalización
// defensiva de src/public/data.ts y el FALLBACK_SITE los leen; el API real
// responde camelCase.
export type NotifyChannel = 'email' | 'messenger' | 'both';
export type AppointmentStatus = 'pending'|'reserved'|'confirmed'|'waiting'|'in_consultation'|'completed'|'cancelled'|'no_show';
export type Role = 'superadmin'|'clinic_admin'|'doctor'|'receptionist';

export interface Tenant { id: string; slug?: string; name?: string; timezone?: string; isDemo?: boolean; [k: string]: unknown }
export interface SiteSettings {
  clinicName?: string; name?: string; tagline?: string; heroTitle?: string; heroSubtitle?: string; heroCta?: string;
  about?: string; doctorName?: string; doctorTitle?: string; doctorBio?: string;
  // Foto de la doctora editable en el editor. ''/null explícito = foto
  // quitada (iniciales, sin fallback); clave ausente = doctors[].photoUrl
  // y, solo sin settings en tenant demo, el activo same-origin /images/...
  doctorPhotoUrl?: string | null; doctor_photo_url?: string | null;
  specialties?: string[]; education?: string[]; formation?: string[];
  // phone/whatsapp: contacto público visible y editable vía settings (solo
  // contacto directo; las notificaciones siguen por correo/Messenger). El
  // número confirmado de respaldo solo se muestra en el tenant demo; en
  // otro tenant sin número utilizable la pública oculta esos enlaces.
  phone?: string; whatsapp?: string; email?: string; address?: string; city?: string;
  // Enlaces públicos: solo https:// canónico con host y sin credenciales
  // (safeHttpsUrl en src/public/data.ts; el servidor valida igual al
  // guardar). Los alias snake_case son legacy: la pública solo los lee
  // si la clave camelCase está ausente, y también pasan por safeHttpsUrl.
  mapUrl?: string; map_url?: string | null; messengerUrl?: string; messenger_url?: string | null;
  quote?: string; doctorQuote?: string; hoursConfirmed?: boolean; hours_confirmed?: boolean;
  [k: string]: unknown;
}
export interface FaqItem { question: string; answer: string }
export interface Service {
  id: string; name: string; description?: string | null; category?: string | null;
  clinicId?: string | null; doctorId?: string | null; slug?: string | null;
  currency?: string | null; color?: string | null;
  durationMinutes?: number; duration_minutes?: number;
  priceCents?: number | null; price_cents?: number | null;
  showPrice?: boolean | number; show_price?: boolean | number;
  active?: boolean | number; [k: string]: unknown;
}
export interface Clinic {
  id: string; name: string; slug?: string | null; address?: string | null; city?: string | null;
  state?: string | null; postalCode?: string | null; timezone?: string | null;
  phone?: string | null; email?: string | null; mapUrl?: string | null; map_url?: string | null; [k: string]: unknown;
}
export interface Doctor {
  id: string; fullName?: string; full_name?: string; name?: string; title?: string | null; specialty?: string | null;
  bio?: string | null; professionalLicense?: string | null; photoUrl?: string | null; photo_url?: string | null; color?: string | null;
  credentials?: string | null; education?: string | string[] | null; clinicId?: string; clinic_id?: string; [k: string]: unknown;
}
export interface BusinessHour {
  id?: string; clinicId?: string; clinic_id?: string; doctorId?: string | null;
  dayOfWeek?: number; day_of_week?: number; weekday?: number;
  openTime?: string | null; open_time?: string | null; opensAt?: string | null; opens_at?: string | null;
  closeTime?: string | null; close_time?: string | null; closesAt?: string | null; closes_at?: string | null;
  isClosed?: boolean | number; is_closed?: boolean | number; closed?: boolean | number; [k: string]: unknown;
}
export interface PublicSite {
  tenant: Tenant;
  // El API parsea el JSON de settings: objeto/arreglo o null. privacy
  // además acepta string: si el valor guardado era un JSON-string, el
  // parse del servidor devuelve el texto tal cual (data.ts lo normaliza).
  settings: {
    site: SiteSettings | null;
    faq: FaqItem[] | null;
    privacy: { title?: string; body?: string; content?: string; [k: string]: unknown } | string | null;
  };
  services: Service[]; clinics: Clinic[]; doctors: Doctor[]; businessHours: BusinessHour[];
  // Turnstile público (GET /site): la site key solo viene si la var pública
  // existe; turnstileRequired dice si el servidor exigirá token al reservar.
  // Ambos opcionales: un backend anterior no los manda y la UI no debe romperse.
  turnstileRequired?: boolean; turnstileSiteKey?: string;
  // Honestidad de disponibilidad, si el backend la expone también en /site
  // (la fuente principal es /availability): ausente = se asume demo.
  availabilityDemo?: boolean; googleMirrorConnected?: boolean;
}
export interface Slot { startAt: string; endAt: string; doctorId: string; clinicId: string }
/** Cierre del consultorio que explica un día sin horarios (p. ej.
 *  vacaciones): el servidor lo manda en /availability cuando la fecha
 *  cae en un periodo cerrado; null/ausente = día normal. */
export interface AvailabilityClosure {
  reason: 'vacation'; returnDate: string; message: string;
}
export interface Availability {
  date: string; timezone: string; slots: Slot[];
  // Sin espejo de Google conectado, availabilityDemo=true y los horarios no
  // reflejan la agenda real. Opcionales por compatibilidad defensiva.
  availabilityDemo?: boolean; googleMirrorConnected?: boolean;
  closure?: AvailabilityClosure | null;
}
/** Reserva pública: email de paciente obligatorio siempre (también con
 *  canal Messenger; el servidor responde 400 sin correo válido). En
 *  lista de espera el correo solo se exige si el canal incluye correo.
 *  El tipo lo deja opcional porque el mismo input sirve a ambas rutas. */
export interface PatientInput { fullName: string; phone?: string; email?: string }
/** Cómo es la atención de la paciente: red médica (gobierno o seguro) o particular. */
export type CoverageType = 'red_medica' | 'particular';
/** Primera vez con la doctora o paciente recurrente. Ya no se pide
 *  en ninguna vía (2026-12-19); el tipo queda solo para leer citas
 *  viejas que lo traigan guardado. */
export type VisitType = 'primera_vez' | 'recurrente';
export interface CreateAppointmentInput {
  tenantSlug: string; serviceId: string; clinicId: string; doctorId: string; startAt: string;
  patient: PatientInput; notifyChannel?: NotifyChannel; consent: true; notes?: string; turnstileToken?: string;
  // Atención (solo reserva web, no lista de espera): el formulario la
  // exige antes de confirmar; el tipo la deja opcional por
  // compatibilidad con otros clientes del API.
  coverage?: CoverageType;
  // Idempotencia de creación (16–128 caracteres seguros): el front genera
  // un UUID por reserva y lo reutiliza solo en reintentos idénticos. El
  // servidor responde 200 { idempotentReplay: true } sin manageUrl/token
  // si esa clave ya creó la cita, y 409 idempotency_conflict si la misma
  // clave llega con datos distintos.
  idempotencyKey?: string;
}
export interface Appointment {
  id: string; code?: string; startAt: string; endAt?: string; status: AppointmentStatus | string;
  serviceName?: string; serviceId?: string; clinicId?: string; doctorId?: string; notes?: string | null;
  notifyChannel?: NotifyChannel; priceCents?: number; currency?: string; [k: string]: unknown;
}
export interface CreateAppointmentResult {
  appointment: Appointment;
  // En un replay idempotente vienen '' (el enlace seguro solo se entrega
  // en la respuesta original) e idempotentReplay=true.
  manageToken: string; manageUrl: string; manageTokenExpiresAt: string;
  idempotentReplay?: boolean;
}
export interface ManageResult {
  appointment: Appointment;
  service: { id: string; name: string; durationMinutes: number; priceCents: number; currency: string };
  clinic: { id: string; name: string; address: string | null; phone: string | null };
  doctor: { id: string; fullName: string; specialty: string | null };
  patient: { fullName: string };
  // isDemo = tenants.is_demo del tenant DE LA CITA: el banner DEMO de
  // /manage solo se retira con false explícito (fail-closed si falta,
  // p. ej. backend anterior). Nunca se infiere del slug.
  tenant: { id: string; slug: string; name: string; timezone: string; isDemo?: boolean };
  // Horarios de la clínica y contacto público del tenant; opcionales porque
  // un backend anterior no los manda (la UI cae a su fallback confirmado).
  businessHours?: BusinessHour[];
  site?: { address: string | null; city: string | null; email: string | null; phone?: string | null; whatsapp?: string | null; phoneUrl?: string | null; whatsappUrl?: string | null } | null;
  // Honestidad de disponibilidad en /manage: sin espejo de Google conectado,
  // availabilityDemo=true. Opcionales: un backend anterior no los manda y
  // la UI asume demo hasta que /availability diga lo contrario.
  availabilityDemo?: boolean; googleMirrorConnected?: boolean;
  // Contacto público en raíz (solo contacto visible; avisos por correo/Messenger).
  phone?: string; phoneUrl?: string; whatsapp?: string; whatsappUrl?: string;
}
export interface WaitlistInput {
  tenantSlug: string; serviceId?: string; clinicId?: string; doctorId?: string;
  patient: PatientInput; preferredDate?: string; preferredTime?: string;
  notifyChannel?: NotifyChannel; notes?: string; consent: true; turnstileToken?: string;
}
export interface WaitlistResult { ok: true; waitlist: { id: string; status: 'waiting' } }
/** AuthUser real (worker/lib/types.ts): tenantId null solo en superadmin. `name` no lo manda el API; queda opcional por compatibilidad de vistas. */
export interface AuthUser { id: string; email: string; role: Role; tenantId: string | null; name?: string | null }
export interface Health { ok: boolean; service: string; env: string; demo: boolean; bindings: { db: boolean; media: boolean; assets: boolean } }

// ---------- Invitaciones al panel (POST /api/auth/invitations) ----------
// Contrato real (worker/routes/user-invite.ts): solo clinic_admin y
// superadmin; clinic_admin invita doctor/receptionist a SU consultorio
// (el servidor toma el tenant de la sesión e ignora el del cuerpo) y
// solo superadmin puede invitar clinic_admin y debe mandar tenantId.
// Crear una invitación revoca la pendiente previa de ese correo en el
// consultorio y manda el enlace (72 h, un solo uso) por correo: la
// respuesta nunca trae el token ni el enlace, solo el estado del envío.
export type InvitableRole = 'clinic_admin' | 'doctor' | 'receptionist';
export interface CreateInvitationInput {
  email: string; fullName: string; role: InvitableRole;
  /** Solo superadmin: consultorio destino. clinic_admin no lo manda. */
  tenantId?: string;
}
/** email.status del servidor (SendStatus de Resend): 'sent' es el único
 *  envío real; el resto significa que el correo NO salió aunque la
 *  invitación sí quedó creada (HTTP 202). String abierto a propósito:
 *  un estado futuro se muestra tal cual, nunca como enviado. */
export type InvitationEmailStatus = 'sent' | 'failed' | 'test_logged' | 'not_configured' | 'unknown_maybe_sent' | (string & {});
export interface CreateInvitationResult {
  invitation: {
    id: string; email: string; fullName: string; role: InvitableRole;
    tenantId: string; expiresAt: string;
  };
  email: { status: InvitationEmailStatus; provider: string };
}

// ---------- Google Calendar (espejo opcional, /api/admin/google) ----------
export type GoogleDoctorStatusValue = 'not_configured' | 'disconnected' | 'connected' | 'error';
export interface GoogleDoctorStatus {
  doctorId: string; doctorName: string; isActive: boolean; connected: boolean;
  status: GoogleDoctorStatusValue; calendarId: string; lastSyncAt: string | null;
  busySlots: number; canOperate: boolean;
}
export interface GoogleStatus {
  configured: boolean; missing: string[]; redirectUriValid: boolean;
  scopes: string[]; doctors: GoogleDoctorStatus[];
}

// ---------- Admin: meta / lista de espera ----------
export interface AdminMeta {
  clinics: { id: string; name: string; [k: string]: unknown }[];
  doctors: { id: string; clinicId?: string | null; fullName?: string; specialty?: string | null; isActive?: number; [k: string]: unknown }[];
  services: { id: string; name: string; [k: string]: unknown }[];
}
export type AdminWaitlistStatus = 'waiting' | 'contacted' | 'booked' | 'cancelled' | 'expired';
export interface AdminWaitlistEntry {
  id: string; status: AdminWaitlistStatus | string;
  fullName?: string | null; phone?: string | null; email?: string | null;
  preferredDate?: string | null; preferredTime?: string | null;
  notifyChannel?: NotifyChannel | string | null; notes?: string | null; createdAt?: string | null;
  serviceName?: string | null; clinicName?: string | null; doctorName?: string | null;
  appointmentId?: string | null; [k: string]: unknown;
}
export interface AdminWaitlistList { waitlist: AdminWaitlistEntry[]; items: AdminWaitlistEntry[]; counts: Record<string, number> }

// ---------- Endpoints conveniencia ----------
export const publicApi = {
  site: (tenant: string = DEMO_TENANT_SLUG) => apiGet<PublicSite>(`/api/public/site${qs({ tenant })}`),
  availability: (p: { tenant?: string; serviceId: string; clinicId: string; doctorId?: string; date: string }) =>
    apiGet<Availability>(`/api/public/availability${qs({ tenant: p.tenant ?? DEMO_TENANT_SLUG, serviceId: p.serviceId, clinicId: p.clinicId, doctorId: p.doctorId, date: p.date })}`),
  createAppointment: (input: CreateAppointmentInput) => apiPost<CreateAppointmentResult>('/api/public/appointments', input),
  manage: (token: string) => apiGet<ManageResult>(`/api/public/manage/${encodeURIComponent(token)}`),
  cancelManage: (token: string) => apiPost<{ ok: true; code: string }>(`/api/public/manage/${encodeURIComponent(token)}/cancel`),
  rescheduleManage: (token: string, startAt: string) =>
    apiPost<{ appointment: { id: string; code: string; startAt: string; endAt: string; status: AppointmentStatus } }>(
      `/api/public/manage/${encodeURIComponent(token)}/reschedule`, { startAt }),
  waitlist: (input: WaitlistInput) => apiPost<WaitlistResult>('/api/public/waitlist', input),
};
export const healthApi = {
  // Ojo: con un binding faltante responde 503 {ok:false,...}: apiGet lo
  // convierte en ApiError (status 503) y el payload queda en error.details.
  health: () => apiGet<Health>('/api/health'),
};
export type LoginResult =
  | { user: AuthUser; mfaRequired?: false }
  | { mfaRequired: true; challenge: string; expiresInSeconds: number };

export const authApi = {
  // login/me registran el rol de la sesión para withAdminTenant; si fallan,
  // se olvida (sin rol conocido no se propaga tenantId). Con MFA activado
  // login devuelve {mfaRequired, challenge} SIN sesión: el rol se registra
  // recién cuando loginMfa completa el paso 2.
  login: async (email: string, password: string): Promise<LoginResult> => {
    const gen = sessionGeneration;
    try {
      const r = await apiPost<LoginResult>('/api/auth/login', { email, password });
      if (gen === sessionGeneration) {
        if ('user' in r && r.user) rememberSessionUser(r.user);
        else sessionUser = null;
      }
      return r;
    } catch (e) { if (gen === sessionGeneration) sessionUser = null; throw e; }
  },
  loginMfa: async (challenge: string, code: string) => {
    const gen = sessionGeneration;
    try {
      const r = await apiPost<{ user: AuthUser }>('/api/auth/login/mfa', { challenge, code });
      if (gen === sessionGeneration) rememberSessionUser(r?.user);
      return r;
    } catch (e) { if (gen === sessionGeneration) sessionUser = null; throw e; }
  },
  logout: async () => {
    try { return await apiPost<{ ok: boolean }>('/api/auth/logout'); }
    finally { sessionGeneration++; sessionUser = null; }
  },
  me: async () => {
    const gen = sessionGeneration;
    try {
      const r = await apiGet<{ user: AuthUser }>('/api/auth/me');
      if (gen === sessionGeneration) rememberSessionUser(r?.user);
      return r;
    } catch (e) { if (gen === sessionGeneration) sessionUser = null; throw e; }
  },
  // Invitar a una persona al panel. OJO: withAdminTenant solo propaga
  // ?tenantId= a /api/admin/*, no a /api/auth/*; por eso el superadmin
  // manda el tenantId en el cuerpo (la vista Equipo lo lee de la URL
  // del panel, donde el selector ya lo dejó elegido).
  createInvitation: (input: CreateInvitationInput) =>
    apiPost<CreateInvitationResult>('/api/auth/invitations', input),
};
// Admin: respuestas genéricas a propósito (el panel define sus vistas); rutas según CONTRACT.md.
// El tenant sale de la sesión; solo superadmin puede operar otro con ?tenantId=
// (worker/auth/middleware.ts tenantScope). request() lo propaga desde la URL
// del panel a todo /api/admin/* (adminApi, googleApi y llamadas directas de
// las vistas) solo con sesión superadmin conocida; un tenantId explícito en
// la ruta siempre gana y un usuario normal jamás lo manda.
export const adminApi = {
  dashboard: <T = Record<string, unknown>>() => apiGet<T>('/api/admin/dashboard'),
  meta: <T = AdminMeta>() => apiGet<T>('/api/admin/meta'),
  appointments: <T = unknown>(params: { from?: string; to?: string; status?: string; q?: string } = {}) =>
    apiGet<T>(`/api/admin/appointments${qs(params)}`),
  createAppointment: <T = unknown>(body: unknown) => apiPost<T>('/api/admin/appointments', body),
  patchAppointment: <T = unknown>(id: string, body: unknown) => apiPatch<T>(`/api/admin/appointments/${encodeURIComponent(id)}`, body),
  cancelAppointment: <T = unknown>(id: string) => apiPost<T>(`/api/admin/appointments/${encodeURIComponent(id)}/cancel`),
  waitlist: <T = AdminWaitlistList>(params: { status?: string; date?: string; q?: string; limit?: number } = {}) =>
    apiGet<T>(`/api/admin/waitlist${qs(params)}`),
  patchWaitlist: <T = { ok: true; waitlist: AdminWaitlistEntry }>(
    id: string, body: { status: 'contacted' | 'converted' | 'booked' | 'cancelled' | 'waiting'; appointmentId?: string | null; notes?: string }) =>
    apiPatch<T>(`/api/admin/waitlist/${encodeURIComponent(id)}`, body),
  patients: <T = unknown>(q = '') => apiGet<T>(`/api/admin/patients${qs({ q })}`),
  patient: <T = unknown>(id: string) => apiGet<T>(`/api/admin/patients/${encodeURIComponent(id)}`),
  patchPatient: <T = unknown>(id: string, body: unknown) => apiPatch<T>(`/api/admin/patients/${encodeURIComponent(id)}`, body),
  // Descarga CSV (navegación/<a download>, no fetch JSON): misma regla de
  // tenant que request() — ?tenantId= solo con sesión superadmin conocida.
  get patientsExportCsvUrl(): string { return withAdminTenant('/api/admin/patients/export.csv'); },
  services: <T = unknown>() => apiGet<T>('/api/admin/services'),
  createService: <T = unknown>(body: unknown) => apiPost<T>('/api/admin/services', body),
  patchService: <T = unknown>(id: string, body: unknown) => apiPatch<T>(`/api/admin/services/${encodeURIComponent(id)}`, body),
  deleteService: <T = unknown>(id: string) => apiDelete<T>(`/api/admin/services/${encodeURIComponent(id)}`),
  businessHours: <T = unknown>() => apiGet<T>('/api/admin/business-hours'),
  putBusinessHours: <T = unknown>(body: unknown) => apiPut<T>('/api/admin/business-hours', body),
  blockedSlots: <T = unknown>() => apiGet<T>('/api/admin/blocked-slots'),
  createBlockedSlot: <T = unknown>(body: unknown) => apiPost<T>('/api/admin/blocked-slots', body),
  deleteBlockedSlot: <T = unknown>(id: string) => apiDelete<T>(`/api/admin/blocked-slots/${encodeURIComponent(id)}`),
  payments: <T = unknown>() => apiGet<T>('/api/admin/payments'),
  createPayment: <T = unknown>(body: unknown) => apiPost<T>('/api/admin/payments', body),
  financeSummary: <T = unknown>() => apiGet<T>('/api/admin/finance/summary'),
  getSettings: <T = unknown>(key: string) => apiGet<T>(`/api/admin/settings/${encodeURIComponent(key)}`),
  putSettings: <T = unknown>(key: string, body: unknown) => apiPut<T>(`/api/admin/settings/${encodeURIComponent(key)}`, body),
  crm: <T = unknown>() => apiGet<T>('/api/admin/crm'),
  patchCrm: <T = unknown>(conversationId: string, body: unknown) =>
    apiPatch<T>(`/api/admin/crm/${encodeURIComponent(conversationId)}`, body),
  metrics: <T = unknown>(days = 30) => apiGet<T>(`/api/admin/metrics${qs({ days })}`),
  backupsStatus: <T = unknown>() => apiGet<T>('/api/admin/backups/status'),
  runBackup: <T = unknown>() => apiPost<T>('/api/admin/backups/run'),
  conversations: <T = unknown>() => apiGet<T>('/api/admin/conversations'),
  // Cola humana: solo conteo + antigüedad, sin PII (badge del panel).
  humanQueue: <T = unknown>() => apiGet<T>('/api/admin/conversations/human-queue'),
  conversationMessages: <T = unknown>(id: string) => apiGet<T>(`/api/admin/conversations/${encodeURIComponent(id)}/messages`),
  pauseAi: <T = unknown>(id: string) => apiPost<T>(`/api/admin/conversations/${encodeURIComponent(id)}/pause-ai`),
  // force solo tras confirmación explícita de «ya la atendí fuera del
  // panel»: sin él, el servidor frena (409 unanswered_message) si hay un
  // entrante sin respuesta humana, para no varar a la paciente.
  resumeAi: <T = unknown>(id: string, force = false) =>
    apiPost<T>(`/api/admin/conversations/${encodeURIComponent(id)}/resume-ai`, force ? { force: true } : {}),
  replyConversation: <T = unknown>(id: string, body: unknown) => apiPost<T>(`/api/admin/conversations/${encodeURIComponent(id)}/reply`, body),
  integrations: <T = unknown>() => apiGet<T>('/api/admin/integrations'),
  testIntegration: <T = unknown>(provider: string) => apiPost<T>(`/api/admin/integrations/${encodeURIComponent(provider)}/test`),
  automations: <T = unknown>() => apiGet<T>('/api/admin/automations'),
  putAutomations: <T = unknown>(body: unknown) => apiPut<T>('/api/admin/automations', body),
  notificationLogs: <T = unknown>() => apiGet<T>('/api/admin/notification-logs'),
  templates: <T = unknown>() => apiGet<T>('/api/admin/templates'),
  putTemplates: <T = unknown>(body: unknown) => apiPut<T>('/api/admin/templates', body),
  aiSettings: <T = unknown>() => apiGet<T>('/api/admin/ai-settings'),
  putAiSettings: <T = unknown>(body: unknown) => apiPut<T>('/api/admin/ai-settings', body),
  knowledgeBase: <T = unknown>() => apiGet<T>('/api/admin/knowledge-base'),
  createKnowledge: <T = unknown>(body: unknown) => apiPost<T>('/api/admin/knowledge-base', body),
  deleteKnowledge: <T = unknown>(id: string) => apiDelete<T>(`/api/admin/knowledge-base/${encodeURIComponent(id)}`),
};
// Google: el callback (/api/admin/google/callback) NO es fetch: es la vuelta
// top-level de Google con redirect a /admin; por eso no hay función aquí.
// authUrl viene del servidor; la vista debe validar que sea de Google antes
// de navegar (System.tsx ya exige el host oficial de cuentas de Google).
export const googleApi = {
  status: (tenantId?: string) => apiGet<GoogleStatus>(`/api/admin/google/status${qs({ tenantId })}`),
  connect: (doctorId: string, tenantId?: string) =>
    apiPost<{ authUrl: string }>(`/api/admin/google/connect${qs({ tenantId })}`, { doctorId }),
  disconnect: (doctorId: string, tenantId?: string) =>
    apiPost<{ ok: true; status: 'disconnected'; detail: string }>(`/api/admin/google/disconnect${qs({ tenantId })}`, { doctorId }),
  sync: (doctorId: string, tenantId?: string) =>
    apiPost<{ ok: true; busySlots: number; lastSyncAt: string; appointmentsSynced: number; appointmentsFailed: number; detail: string }>(
      `/api/admin/google/sync${qs({ tenantId })}`, { doctorId }),
};

// ---------- Formato (compartido público/admin) ----------
export const TZ = 'America/Mexico_City';
export const fmtMoney = (cents?: number | null) =>
  // NaN/Infinity de un payload raro: sin precio honesto (null) en vez de
  // pintar "$NaN" en la vista, igual que fmtDate con fecha inválida.
  cents == null || !Number.isFinite(cents) || cents <= 0 ? null : new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: cents % 100 === 0 ? 0 : 2 }).format(cents / 100);
// Fecha inválida del API no debe tumbar la vista (RangeError): se dice
// honesto en vez de inventar una fecha.
const validDate = (iso: string): Date | null => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
};
export const fmtDate = (iso: string) => {
  const d = validDate(iso);
  return d ? new Intl.DateTimeFormat('es-MX', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d) : 'Fecha por confirmar';
};
export const fmtTime = (iso: string) => {
  const d = validDate(iso);
  return d ? new Intl.DateTimeFormat('es-MX', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true }).format(d) : 'hora por confirmar';
};
export const fmtDateTime = (iso: string) => validDate(iso) ? `${fmtDate(iso)} · ${fmtTime(iso)}` : 'Fecha por confirmar';
export const STATUS_LABEL: Record<string, string> = {
  pending: 'Pendiente', reserved: 'Reservada', confirmed: 'Confirmada', waiting: 'En espera',
  in_consultation: 'En consulta', completed: 'Completada', cancelled: 'Cancelada', no_show: 'No asistió',
};
