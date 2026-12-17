/**
 * Cliente Facebook Messenger (Graph API Send API).
 *
 * - Sin META_PAGE_ACCESS_TOKEN: adaptador de prueba, registra y NO envía
 *   (status test_logged; la cola lo mapea a queued_test/demo, nunca sent).
 * - Demo explícito (DEMO_MODE='true' o APP_ENV='demo', ver isDemo): tampoco
 *   envía de verdad aunque exista token; test_logged honesto, sin fingir.
 * - Envío real solo con token válido Y ventana de 24 h probada: solo
 *   messaging_type RESPONSE dentro de la ventana; nunca se inventan tags
 *   (MESSAGE_TAG) para saltarla, y sin registro de último mensaje entrante
 *   no se asume ventana. La prueba solo vale como Date o string ISO con
 *   hora (sin zona = UTC, nunca hora local; sin coerción de números u
 *   objetos): cualquier otra cosa es ventana desconocida = no se envía.
 *   Los guardrails previos a la IA viven en webhook/deepseek; este
 *   transporte no los sustituye ni los debilita: sin ventana/demo no
 *   sale ni el mensaje seguro, y con ventana sale tal cual se le dio.
 * - PSID validado aquí (defensa en profundidad): un teléfono/correo jamás
 *   es destinatario Messenger.
 * - Logs y errores sin PII ni secretos: ni PSID, ni texto del mensaje, ni
 *   token en Workers Logs, detail o DB.
 * - Verificación de firma X-Hub-Signature-256 (HMAC-SHA256 con
 *   META_APP_SECRET) en tiempo constante.
 */
import {
  hasContradictoryDemoSignals,
  isDemo,
  messengerPsidAllowed,
  type IntegrationEnv,
  type SendResult,
} from './types';

const GRAPH_VERSION = 'v21.0';
export const MESSENGER_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Page ID configurado explícitamente para ESTE despliegue (var no secreta
 * META_PAGE_ID). Sin default hardcodeado a propósito (fail-closed): una
 * página no configurada aquí ni en integrations.config_json.page_id no se
 * enruta a ningún tenant. La página de Ginecología Integral Gto se
 * configura en wrangler vars / seed de integrations, no en código.
 */
export function metaPageId(
  env: IntegrationEnv | null | undefined,
): string | undefined {
  // env nulo de un caller casteado: sin página, nunca TypeError.
  const id =
    typeof env?.META_PAGE_ID === 'string' ? env.META_PAGE_ID.trim() : '';
  // Los page_id de Meta son numéricos: un valor con letras/espacios es
  // configuración errónea y no debe enrutar ninguna página (ni siquiera
  // una falsa con ese id en demo sin firma). Fail-closed.
  return /^\d+$/.test(id) ? id : undefined;
}

/**
 * Token utilizable o undefined: vacío/solo-espacios no configura nada, y
 * uno con espacios internos está mal copiado (rompería el header Bearer);
 * en ambos casos se cae al adaptador de prueba, nunca a un envío fingido.
 */
function pageAccessToken(
  env: IntegrationEnv | null | undefined,
): string | undefined {
  const token =
    typeof env?.META_PAGE_ACCESS_TOKEN === 'string'
      ? env.META_PAGE_ACCESS_TOKEN.trim()
      : '';
  if (!token || /\s/.test(token)) return undefined;
  return token;
}

/**
 * ¿Configurado PARA ENVÍO REAL? En demo explícito es false aunque haya
 * token: quien consulte esto (panel/coordinador) no debe prometer un envío
 * que sendMessengerMessage va a registrar solo como prueba.
 */
export function isMessengerConfigured(
  env: IntegrationEnv | null | undefined,
): boolean {
  return (
    Boolean(pageAccessToken(env)) &&
    !isDemo(env) &&
    !hasContradictoryDemoSignals(env)
  );
}

/**
 * ¿El destinatario parece un PSID de Messenger y no un teléfono/correo?
 * Mismo patrón que isValidMessengerPsid en notifications.ts e
 * isMessengerPsid en routes/admin.ts (PSID reales numéricos largos; un
 * teléfono MX de 10/12/13 dígitos o un correo nunca son PSID; se aceptan
 * ids alfanuméricos cortos de prueba). Se replica aquí en vez de importar
 * notifications.ts porque ese módulo importa sendMessengerMessage de este
 * archivo: importarlo de vuelta sería un ciclo. Mantener en sincronía.
 */
export function isValidMessengerPsid(
  recipient: string | null | undefined,
): boolean {
  const value = (typeof recipient === 'string' ? recipient : '').trim();
  // Un PSID real es corto (<32); algo desmedido no es destinatario.
  if (!value || value.length > 64 || value.includes('@')) return false;
  const digits = value.replace(/\D/g, '');
  const phoneLike = /^\+?[\d\s().-]+$/.test(value) && digits.length <= 13;
  if (phoneLike) return false;
  return /^[A-Za-z0-9_-]{5,}$/.test(value);
}

/**
 * Instante probado por un string, o NaN. Solo ISO 8601 completo con hora:
 * - Con zona (Z u offset): tal cual.
 * - Sin zona ('YYYY-MM-DD HH:MM:SS' estilo SQLite o con T): se interpreta
 *   UTC, nunca hora local del runtime — en una zona UTC-6 el parseo local
 *   de JS rejuvenecía el entrante 6 h y abría ventana vencida.
 * - Fecha sin hora, formato local ('12/07/2026') o cualquier otro string:
 *   NaN (fail-closed; no prueba un entrante reciente).
 * Componentes imposibles (30 de feb, hora 99) tampoco cuentan: JS los
 * rueda a otra fecha y eso fabricaría ventana.
 */
function parseInboundTimestamp(value: string): number {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(
      value.trim(),
    );
  if (!match) return NaN;
  const [, y, mo, d, h, mi, s = '00', frac = '', zone] = match;
  const ms = frac ? Number((frac + '000').slice(0, 3)) : 0;
  if (zone && zone !== 'Z') {
    // Offset explícito: el instante es inequívoco; solo se valida que
    // los componentes no rueden (día/hora imposibles dan NaN o rueda).
    const t = new Date(
      `${y}-${mo}-${d}T${h}:${mi}:${s}.${String(ms).padStart(3, '0')}${zone}`,
    ).getTime();
    if (Number.isNaN(t)) return NaN;
    const offsetMin =
      (zone[0] === '-' ? -1 : 1) *
      (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)));
    const local = new Date(t + offsetMin * 60_000);
    return local.getUTCFullYear() === Number(y) &&
      local.getUTCMonth() + 1 === Number(mo) &&
      local.getUTCDate() === Number(d) &&
      local.getUTCHours() === Number(h) &&
      local.getUTCMinutes() === Number(mi) &&
      local.getUTCSeconds() === Number(s)
      ? t
      : NaN;
  }
  const t = Date.UTC(
    Number(y),
    Number(mo) - 1,
    Number(d),
    Number(h),
    Number(mi),
    Number(s),
    ms,
  );
  const check = new Date(t);
  return check.getUTCFullYear() === Number(y) &&
    check.getUTCMonth() + 1 === Number(mo) &&
    check.getUTCDate() === Number(d) &&
    check.getUTCHours() === Number(h) &&
    check.getUTCMinutes() === Number(mi) &&
    check.getUTCSeconds() === Number(s)
    ? t
    : NaN;
}

/** ¿El último mensaje entrante sigue dentro de la ventana de 24 h? */
export function isWithin24hWindow(
  lastInboundAt: string | Date | null | undefined,
  now: Date = new Date(),
): boolean {
  // Sin coerción: un número epoch, booleano u objeto con toString()/
  // valueOf() de un caller casteado no prueba ventana (new Date(obj)
  // lo convertiría en un entrante fabricado). now no-Date/inválido
  // tampoco: false fail-closed, nunca TypeError.
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) return false;
  const t =
    lastInboundAt instanceof Date
      ? lastInboundAt.getTime()
      : typeof lastInboundAt === 'string'
        ? parseInboundTimestamp(lastInboundAt)
        : NaN;
  if (Number.isNaN(t)) return false;
  const ageMs = now.getTime() - t;
  // Futuro (ageMs < 0) no abre ventana: un timestamp adelantado o
  // fabricado no prueba un mensaje entrante reciente. Fail-closed.
  return ageMs >= 0 && ageMs < MESSENGER_WINDOW_MS;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Verifica X-Hub-Signature-256: "sha256=<hex hmac del cuerpo crudo>".
 * Devuelve false si falta secreto, falta header o no coincide.
 * Acepta los bytes exactos recibidos (preferido: la firma de Meta es
 * sobre bytes; decodificar a string y re-codificar alteraría el HMAC
 * si el cuerpo trajera UTF-8 inválido) o un string ya decodificado.
 */
export async function verifyMessengerSignature(
  rawBody: string | Uint8Array,
  signatureHeader: string | null | undefined,
  appSecret: string | undefined,
): Promise<boolean> {
  // Caller JS/casteado con no-strings: false fail-closed, nunca TypeError.
  // Secreto de puros espacios = no configurado; espacios de copiado en los
  // extremos se recortan igual que el resto de credenciales.
  const secret = typeof appSecret === 'string' ? appSecret.trim() : '';
  if (!secret || typeof signatureHeader !== 'string') return false;
  if (typeof rawBody !== 'string' && !(rawBody instanceof Uint8Array)) {
    return false;
  }
  const match = /^sha256=([0-9a-fA-F]{64})$/.exec(signatureHeader.trim());
  if (!match) return false;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    typeof rawBody === 'string'
      ? new TextEncoder().encode(rawBody)
      : (rawBody as BufferSource),
  );
  const hex = [...new Uint8Array(sig)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return timingSafeEqual(hex, match[1].toLowerCase());
}

/**
 * Quita token/PSID/texto de cualquier texto que acabe en detail/logs/DB.
 * El mensaje de error de Graph o de red puede ecoar el destinatario, el
 * cuerpo del aviso (nombre/fecha de la cita) o un Bearer; nunca debe
 * filtrar el token de página ni PII de la paciente.
 */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Clases por letra base para redactar fragmentos con o sin acento. */
const ACCENT_CLASSES: Record<string, string> = {
  a: '[aáàäâã]',
  c: '[cç]',
  e: '[eéèëê]',
  i: '[iíìïî]',
  n: '[nñ]',
  o: '[oóòöôõ]',
  u: '[uúùüû]',
  y: '[yýÿ]',
};

function fragmentPattern(fragment: string): string {
  return [...fragment]
    .map((ch) => {
      const base = ch
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      return ACCENT_CLASSES[base] ?? escapeRegExp(ch);
    })
    .join('');
}

function redactDetail(
  text: string,
  secrets: string[],
  messageText = '',
): string {
  let out = text;
  // Exactos, sin importar mayúsculas y también en su forma URL-encoded
  // (un error de red puede traer la URL con el secreto codificado).
  const variants = [
    ...new Set(
      secrets.flatMap((secret) =>
        secret ? [secret, encodeURIComponent(secret)] : [],
      ),
    ),
  ].sort((a, b) => b.length - a.length);
  for (const variant of variants) {
    out = out.replace(new RegExp(escapeRegExp(variant), 'gi'), '[redactado]');
  }
  // Genéricos antes que fragmentos: si un fragmento redactara primero
  // la parte local de un correo, quedaría "[redactado]@dominio" y la
  // regex de correo ya no lo reconocería completo.
  out = out
    .replace(/Bearer\s+\S+/gi, 'Bearer [redactado]')
    .replace(/(^|[\s?&])([A-Za-z0-9_-]*token=)[^&\s]+/gi, '$1$2[redactado]')
    // Aunque Graph ecoe el destinatario con otro formato (no el PSID
    // exacto) o un correo, no queda en detail/DB/logs.
    .replace(
      /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu,
      '[correo redactado]',
    )
    // Números seguidos o agrupados con separadores (teléfono o PSID,
    // también eco parcial agrupado): 7+ dígitos en total. Con 10+ un
    // eco parcial de dos grupos del teléfono quedaba en detail.
    .replace(/\+?\d(?:[\s().-]*\d){6,}/g, '[número redactado]');
  // Eco PARCIAL del aviso: Graph/red puede repetir solo el nombre o una
  // palabra del texto, no el texto completo; cada fragmento de 3+
  // caracteres se redacta como palabra completa, incluidos nombres
  // cortos (Ana/Luz), grupos de un teléfono y folios numéricos, y sin
  // importar acentos (un eco "Maria" de "María" también se redacta).
  // Sobre-redactar una palabra común en detail es aceptable; filtrar a
  // la paciente no.
  const fragments = [
    ...new Set(
      (messageText.match(/[\p{L}\p{N}]+/gu) ?? []).filter(
        (token) => token.length >= 3,
      ),
    ),
  ].sort((a, b) => b.length - a.length);
  for (const fragment of fragments) {
    out = out.replace(
      new RegExp(
        `(?<![\\p{L}\\p{N}])${fragmentPattern(fragment)}(?![\\p{L}\\p{N}])`,
        'giu',
      ),
      '[redactado]',
    );
  }
  return out.length > 300 ? `${out.slice(0, 300)}…` : out;
}

export interface SendMessengerInput {
  psid: string;
  text: string;
  /**
   * Último mensaje entrante del usuario: es la prueba de la ventana de
   * 24 h que hace válido el messaging_type RESPONSE.
   * - Date/string dentro de 24 h: se puede enviar (con token, sin demo).
   * - null/undefined/inválido/fuera de ventana: desconocido o vencido ->
   *   no se envía; no se asume ventana ni se inventa un tag. Quien
   *   responde a un webhook pasa la fecha de ese mensaje entrante.
   */
  lastInboundAt?: string | Date | null;
  now?: Date;
}

/**
 * sender_action typing_on (Meta directo): la paciente ve «escribiendo…»
 * mientras corre la pausa humana. Best-effort: cualquier fallo se traga
 * (nunca frena ni duplica la respuesta) y sin token/demo/ventana no
 * sale nada. Por Zapier no existe esta acción en el Zap actual; ahí
 * solo aplica la pausa (human-pause.ts).
 */
export async function sendMessengerTypingOn(
  env: IntegrationEnv,
  input: { psid: string; lastInboundAt?: string | Date | null; now?: Date },
): Promise<boolean> {
  try {
    const psid = typeof input?.psid === 'string' ? input.psid.trim() : '';
    const token = pageAccessToken(env);
    if (
      !token ||
      !isValidMessengerPsid(psid) ||
      !messengerPsidAllowed(env, psid) ||
      isDemo(env) ||
      hasContradictoryDemoSignals(env) ||
      !isWithin24hWindow(input.lastInboundAt, input.now ?? new Date())
    ) {
      return false;
    }
    const res = await fetch(
      `https://graph.facebook.com/${GRAPH_VERSION}/me/messages`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          recipient: { id: psid },
          sender_action: 'typing_on',
        }),
        signal: AbortSignal.timeout(5_000),
      },
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function sendMessengerMessage(
  env: IntegrationEnv,
  input: SendMessengerInput,
): Promise<SendResult> {
  // input/env nulos de un caller casteado: resultado fail-closed sin
  // envío, nunca TypeError (un throw en el webhook = 500 y reintento
  // de Meta; la idempotencia protege, pero no hay por qué llegar ahí).
  if (!input || typeof input !== 'object') {
    input = { psid: '', text: '' };
  }
  const psid = typeof input.psid === 'string' ? input.psid.trim() : '';
  if (!isValidMessengerPsid(psid)) {
    return {
      status: 'failed',
      provider: 'messenger',
      detail:
        'PSID de Messenger ausente o inválido (un teléfono o correo nunca es PSID); no se envió nada ni se inventó destinatario.',
    };
  }
  let text =
    typeof input.text === 'string' ? input.text.slice(0, 2000) : '';
  // El corte a 2000 no debe partir un par subrogado (emoji): un
  // subrogado suelto en el JSON puede hacer que Graph rechace todo.
  if (/[\uD800-\uDBFF]$/.test(text)) text = text.slice(0, -1);
  if (!text.trim()) {
    return {
      status: 'failed',
      provider: 'messenger',
      detail: 'Texto vacío; no se envió nada.',
    };
  }
  if (!messengerPsidAllowed(env, psid)) {
    return {
      status: 'test_logged',
      provider: 'messenger',
      detail:
        'Prueba controlada activa: destinatario fuera de MESSENGER_TEST_PSID; mensaje NO enviado.',
    };
  }
  if (!isWithin24hWindow(input.lastInboundAt, input.now ?? new Date())) {
    return {
      status: 'skipped_window',
      provider: 'messenger',
      detail:
        'Fuera de la ventana de 24 h de Messenger (o sin registro de último mensaje entrante); no se envió y no se usó ningún tag.',
    };
  }
  const token = pageAccessToken(env);
  if (!token || isDemo(env) || hasContradictoryDemoSignals(env)) {
    // Sin PII en Workers Logs: ni PSID ni texto del mensaje.
    // Contradicción demo/producción: fail-closed, no se envía (ver
    // hasContradictoryDemoSignals en types.ts).
    console.log(
      isDemo(env)
        ? '[messenger:test-adapter] NO enviado (modo demo explícito).'
        : hasContradictoryDemoSignals(env)
          ? '[messenger:test-adapter] NO enviado (señales demo contradictorias).'
          : '[messenger:test-adapter] NO enviado (falta META_PAGE_ACCESS_TOKEN válido).',
    );
    return {
      status: 'test_logged',
      provider: 'messenger',
      detail: isDemo(env)
        ? 'Modo demo explícito: mensaje registrado como prueba, NO enviado (en demo nunca se envía de verdad, aunque exista META_PAGE_ACCESS_TOKEN).'
        : hasContradictoryDemoSignals(env)
          ? 'Señales demo contradictorias (DEMO_MODE/APP_ENV): mensaje registrado como prueba, NO enviado hasta corregir la configuración.'
          : 'Adaptador de prueba: mensaje registrado en log, NO enviado (falta META_PAGE_ACCESS_TOKEN).',
    };
  }
  try {
    const res = await fetch(
      `https://graph.facebook.com/${GRAPH_VERSION}/me/messages`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          recipient: { id: psid },
          messaging_type: 'RESPONSE',
          message: { text },
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    const parsed: unknown = await res.json().catch(() => ({}));
    // JSON nulo/no-objeto (proxy, respuesta truncada) no es un envío
    // confirmado ni debe tumbar el cliente con un TypeError disfrazado
    // de error de red: se trata como respuesta sin datos.
    const data = (
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed
        : {}
    ) as {
      message_id?: unknown;
      error?: unknown;
    };
    const graphError =
      data.error && typeof data.error === 'object' && !Array.isArray(data.error)
        ? (data.error as { message?: unknown; code?: unknown })
        : undefined;
    if (!res.ok || data.error) {
      const message =
        typeof graphError?.message === 'string' && graphError.message
          ? graphError.message
          : 'error desconocido';
      const code =
        typeof graphError?.code === 'number'
          ? ` (código ${graphError.code})`
          : '';
      return {
        status: 'failed',
        provider: 'messenger',
        detail: redactDetail(
          `Graph API respondió ${res.status}${code}: ${message}`,
          [token, psid, text],
          text,
        ),
      };
    }
    const messageId =
      typeof data.message_id === 'string' ? data.message_id.trim() : '';
    if (!messageId || /\s/.test(messageId) || messageId.length > 256) {
      // 200 sin message_id utilizable (ausente, solo espacios, con
      // espacios internos o desmedido) no confirma entrega, pero Graph
      // PUDO entregar: unknown_maybe_sent (terminal sin reintento
      // ciego), no failed reintentable que duplicaría el mensaje.
      return {
        status: 'unknown_maybe_sent',
        provider: 'messenger',
        detail:
          'unknown_maybe_sent: Graph API respondió OK sin message_id; pudo entregar, así que no se marca enviado ni se reintenta a ciegas.',
      };
    }
    return {
      status: 'sent',
      provider: 'messenger',
      detail: 'Mensaje enviado por Messenger Send API.',
      providerMessageId: messageId,
    };
  } catch (err) {
    // Timeout/corte sin respuesta: Graph pudo aceptar y entregar.
    // unknown_maybe_sent terminal; un failed reintentable duplicaría.
    // Un error HTTP de Graph sí es rechazo definitivo (failed, arriba).
    return {
      status: 'unknown_maybe_sent',
      provider: 'messenger',
      detail: redactDetail(
        `unknown_maybe_sent: sin respuesta de Graph API (${err instanceof Error ? err.message : 'desconocido'}); pudo entregar, no se reintenta a ciegas.`,
        [token, psid, text],
        text,
      ),
    };
  }
}
