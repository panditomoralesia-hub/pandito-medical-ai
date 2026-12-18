/**
 * Webhooks de Facebook Messenger (único canal de mensajería en esta fase).
 * Montado en /api/webhooks -> GET/POST /messenger (Meta directo, legado) y
 * POST /zapier/messenger (puente Zapier autorizado el 2026-12-14). Ambos
 * comparten processEvent: misma conversación, historial, guardrails,
 * DeepSeek/tools, disponibilidad/reserva D1, espejo Google y Resend; solo
 * cambia el transporte de salida. El puente Zapier valida secreto, encola
 * en D1 (webhook_events) y responde 202 para no chocar con el timeout de
 * Zapier; waitUntil procesa de inmediato y el cron de 5 min reintenta.
 * El endpoint Zapier tiene rate limit D1 por IP y por página+PSID, y
 * el procesamiento Zapier se serializa por conversación con un claim
 * D1 (rate_limits) para que dos mensajes seguidos no se respondan
 * fuera de orden ni con historial a medias.
 *
 * - GET: verificación de Meta con META_VERIFY_TOKEN (hub.challenge).
 * - POST: firma X-Hub-Signature-256 con META_APP_SECRET, FAIL-CLOSED:
 *   sin secreto se rechaza (503) salvo DEMO_MODE='true' string explícito
 *   y demo consistente según la regla demo-guard (sin coerción: el
 *   booleano true no habilita; la señal negativa —'false'/'production'
 *   string o DEMO_MODE=false booleano— gana en contradicción) y sin
 *   ningún secreto configurado (página, DeepSeek, verify token, Resend,
 *   Google —client id, secret y redirect—, sesión ni cifrado); APP_ENV
 *   ausente o 'demo' a secas no habilita nada. Cuerpo acotado a 1 MiB
 *   con tope DURO durante la lectura (content-length previo + corte
 *   del stream al superar el tope, sin acumular el resto) y 100
 *   eventos por petición. La firma se verifica sobre los bytes exactos
 *   recibidos, antes de decodificar.
 *   Idempotencia por message id en webhook_events (un duplicado ya
 *   procesado/ignorado o en curso reciente nunca se reprocesa; un
 *   evento marcado failed o atascado en received >10 min sí se reclama
 *   en el reintento de Meta, con CAS sobre estado+created_at; el cierre
 *   processed/ignored/failed también es CAS con el token del reclamo,
 *   y un reintento cuya respuesta ya quedó registrada —metadata
 *   webhook_event_key— no re-corre la IA/tools ni reenvía; el entrante
 *   sin mid, postback, usa la clave hasheada como id externo para no
 *   duplicar fila/unread). Fuera de la ventana de 24 h no se corre la
 *   IA (tools sin confirmación posible): fallback registrado
 *   skipped_window. Antes de enviar se relee ai_paused/ai_enabled por
 *   si una persona tomó la conversación durante la IA (guardrails
 *   exentos: su mensaje seguro sale siempre). Un
 *   error al reclamar, resolver tenant o procesar responde 500 tras
 *   intentar el resto del lote, para que Meta reintente y el mensaje
 *   no se pierda en silencio con un 200. Guarda conversación/mensaje
 *   y responde:
 *   · guardrail emergencia/clínico -> mensaje seguro (sin IA) y pausa
 *     de la IA en la conversación (ai_paused=1, status='pending',
 *     tenant-scoped e idempotente, como transfer_to_human pero sin
 *     duplicar unread: el entrante ya lo incrementó). Sin esto el
 *     siguiente mensaje volvía a la IA como si nada hubiera pasado.
 *   · IA activa (settings ai-settings.enabled + conversación ai_enabled=1
 *     y ai_paused=0) y DeepSeek configurado -> respuesta de la IA, con
 *     ai-settings completo (mainOffer/rules: oferta principal primero,
 *     precio permanente, horario confirmado) cargado al system prompt.
 *   · IA pausada por humano -> no responde, solo guarda.
 *   · Sin DeepSeek/IA apagada -> mensaje seguro que ofrece la oferta
 *     principal, solo si hay token de página; si no, respuesta de
 *     prueba registrada sin enviar.
 * Solo se procesan eventos message/postback: delivery/read/reaction y
 * ecos de la propia página (sender == page_id) se ignoran antes de
 * reclamar idempotencia, sin crear entrantes fantasma que inflen
 * unread ni fabriquen prueba de ventana de 24 h. El entrante se guarda
 * con la hora REAL del evento (recortada a ahora si viene futura), no
 * con la de recepción: esa fila es la prueba de ventana que usan la
 * respuesta manual y las notificaciones.
 * Tenant FAIL-CLOSED: solo enruta una página que coincida exactamente con
 * integrations.config_json.page_id (integración no desactivada) o con el
 * META_PAGE_ID configurado en el entorno; página desconocida/sin id se
 * ignora sin caer a tenant demo ni al primero. Sin token no se envía ni
 * publica nada.
 */
import { Hono } from 'hono';
import {
  classifyResultsRequest,
  clinicArrivalSignal,
  contextualFallbackMessage,
  deterministicMultiInfoReply,
  isDeepSeekConfigured,
  isExplicitHumanRequest,
  isHardClinicalQueueRequest,
  isPackageAvailabilityQuestion,
  isStudyPreparationQuestion,
  isWeekendScheduleQuestion,
  isRedMedicaDefinitionQuestion,
  isBookingDeferralSignal,
  isBookingRejectionFrustrationSignal,
  isPureSocialMessage,
  isSocialAssistantReply,
  isThanksOrFarewellOnly,
  loadAiSettings,
  mentionsConsultaSola,
  runAssistant,
} from '../integrations/deepseek';
import {
  CLINICAL_MESSAGE,
  EMERGENCY_MESSAGE,
  detectAssistantGuardrail,
} from '../integrations/guardrails';
import {
  isMessengerConfigured,
  isValidMessengerPsid,
  isWithin24hWindow,
  metaPageId,
  verifyMessengerSignature,
} from '../integrations/messenger';
import { clientIp, safeErrorName, sha256hex, timingSafeEqual } from '../lib/db';
import { checkRateLimit } from '../lib/ratelimit';
import { cleanDisplayName } from '../lib/patient-name';
import { recordAiTurn, type AiModelCallRecord } from '../integrations/ai-observability';
import { pabblyBridgeSecret } from '../integrations/pabbly-messenger';
import {
  loadMessengerProvider,
  sendMessengerViaTransport,
  upsertProviderIdentity,
  type MessengerTransport,
} from '../integrations/messenger-transport';
import {
  verifyZernioSignature,
  zernioHmacHex,
  zernioWebhookSecret,
} from '../integrations/zernio-messenger';
import {
  bookingUrl,
  hasContradictoryDemoSignals,
  isDemo,
  messengerPsidAllowed,
  newId,
  nowIso,
  type IntegrationEnv,
  type SendResult,
} from '../integrations/types';

export const webhooksRouter = new Hono<{ Bindings: IntegrationEnv }>();

// Error no controlado -> 500 genérico (Meta reintenta; la idempotencia
// por mid protege contra duplicados) sin filtrar detalle interno.
// onError y no use('*') con try/catch: el compose de Hono intercepta
// el error antes de que llegue al middleware y su handler por defecto
// loguea el error completo (mensaje/stack, posible PII de binds).
// Al log solo va el nombre saneado.
webhooksRouter.onError((err, c) => {
  console.error('[webhooks] error no controlado:', safeErrorName(err));
  return c.json({ error: 'Error interno del servidor' }, 500);
});

/** Tope duro del cuerpo: 1 MiB exacto (1024 * 1024 bytes). */
export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;
const MAX_WEBHOOK_EVENTS = 100;

function normalizeReplyForDedupe(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function bookingQuestionIntent(value: string): string | null {
  const text = normalizeReplyForDedupe(value);
  if (/red medica/.test(text) && /particular/.test(text)) return 'coverage';
  if (/recurrente/.test(text) && /primera vez/.test(text)) return 'recurrence';
  if (/nombre completo/.test(text)) return 'full_name';
  if (/(telefono|whatsapp|celular)/.test(text) && /\?/.test(value)) return 'phone';
  if (/correo electronico/.test(text) && /\?/.test(value)) return 'email';
  if (/(confirm|acuerdo)/.test(text) && /(jueves|viernes|lunes|martes|miercoles)/.test(text)) return 'booking_confirmation';
  if (/aviso de privacidad/.test(text) && /(confirm|acuerdo|acepta)/.test(text)) return 'booking_confirmation';
  // Captura 2026-12-16 12:27 a. m.: la primera pregunta venía cortada
  // («…a las 8:00 p. m. ¿Me confirma que le agende en ese horario?»),
  // sin día de semana ni privacidad, y no se detectaba como la misma
  // confirmación; tras «Confirmo gracias» Inés la repitió. Confirmar
  // agendar/ese horario es la misma pregunta, con o sin fecha.
  if (/(me confirma|confirma|confirmar|esta de acuerdo)/.test(text) && /(agende|agendar|ese horario|en ese horario|la cita|su cita)/.test(text)) return 'booking_confirmation';
  if (/ya tengo (todos )?sus datos/.test(text) && /(confirm|agende)/.test(text)) return 'booking_confirmation';
  return null;
}

/**
 * Anti-duplicado de respuestas consecutivas (2026-12-15): dos salientes
 * seguidos no deben repetir el mismo texto ni la misma pregunta de
 * agendado con otra redacción (p. ej. RED MEDICA/particular dos veces).
 * Si la paciente pide repetir o dice que no entendió, sí se permite.
 */
export function isConsecutiveDuplicateReply(
  previous: string,
  reply: string,
  previousAt: string,
  now = new Date(),
  inboundText = '',
): boolean {
  const inbound = normalizeReplyForDedupe(inboundText);
  if (/\b(repite|repetir|no entendi|no entiendo|que es eso|como es eso|cual es|que dice|donde esta|mandame|pasame|otra vez)\b/.test(inbound)) {
    return false;
  }
  const previousTime = Date.parse(previousAt);
  if (!Number.isFinite(previousTime)) return false;
  const ageMs = now.getTime() - previousTime;
  if (ageMs < 0 || ageMs > 10 * 60 * 1000) return false;
  if (normalizeReplyForDedupe(previous) === normalizeReplyForDedupe(reply)) return true;
  // Confirmación ya registrada (folio) NUNCA es duplicado de la
  // pregunta final cita+aviso: trae «confirm…» + día y el intent la
  // confundía con booking_confirmation, suprimiendo el folio y
  // dejando silencio tras el «Sí» (2026-12-16). Solo el texto
  // idéntico de arriba cuenta como duplicado.
  const normalizedReplyEarly = normalizeReplyForDedupe(reply);
  if (
    /cita quedo (reservada|agendada|registrada|reagendada)/.test(normalizedReplyEarly) &&
    /folio/.test(normalizedReplyEarly)
  ) {
    return false;
  }
  // Una respuesta que además contesta info nueva (ubicación, precio,
  // horario, incluye, requisitos) no es duplicado aunque cierre
  // repitiendo la pregunta en curso. Caso 2026-12-16: pidió teléfono,
  // la paciente preguntó ubicación y la respuesta ubicación+teléfono
  // se suprimió por compartir intención «phone», dejándola en silencio.
  const infoAnswer =
    /(plaza de la paz|estamos en|cuesta|precio|incluye|no venir menstruando|atendemos de lunes|consultorio 14|recepcionmedica com privacidad|no vendemos sus datos|en resumen su nombre|sus datos son privados)/;
  const normalizedReply = normalizeReplyForDedupe(reply);
  if (
    infoAnswer.test(normalizedReply) &&
    !infoAnswer.test(normalizeReplyForDedupe(previous))
  ) {
    return false;
  }
  const previousIntent = bookingQuestionIntent(previous);
  return previousIntent !== null && previousIntent === bookingQuestionIntent(reply);
}

/**
 * Dedupe NUNCA silencio (raíz 2026-12-17): si la respuesta generada
 * repite la pregunta anterior, antes se suprimía y la paciente se
 * quedaba sin respuesta tras escribir. Ahora se sustituye por un
 * acuse distinto que reconoce su mensaje, aclara que no debe repetir
 * ningún dato y continúa con el siguiente paso. Liveness manda:
 * toda entrante nueva en flujo activo recibe respuesta visible.
 */
export function dedupeReplacementReply(reply: string): string {
  const trimmed = reply.trim();
  if (/^gracias 🙏 ya tengo registrado/i.test(trimmed)) return trimmed;
  // Quita el saludo repetido de la continuación para que el acuse
  // no suene a plantilla duplicada.
  const body = trimmed
    .replace(/^gracias 🙏\s*/i, '')
    .replace(/^perfecto 😊\s*/i, '');
  return `Gracias 🙏 Ya tengo registrado lo que me compartió; no necesita repetir ningún dato. ${body}`;
}

/**
 * Lee el cuerpo por stream con tope duro: nunca acumula más de
 * MAX_WEBHOOK_BODY_BYTES. En cuanto el total recibido supera el tope
 * cancela el reader (deja de bajar el resto) y devuelve null sin
 * quedarse con el chunk que excede. Sin esto, c.req.text() cargaba el
 * cuerpo completo en memoria antes de poder rechazarlo por tamaño:
 * un POST sin firma de cientos de MB se leía entero igual.
 * Un error de lectura propaga (-> 500 vía onError, Meta reintenta).
 */
async function readBodyWithCap(
  request: Request,
): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > MAX_WEBHOOK_BODY_BYTES) {
        // Corte durante la lectura: no se acumula este chunk ni se
        // sigue consumiendo el stream.
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

webhooksRouter.get('/messenger', async (c) => {
  const mode = c.req.query('hub.mode');
  const token = c.req.query('hub.verify_token');
  const challenge = c.req.query('hub.challenge');
  // Credencial utilizable, mismo criterio que token de página/clave
  // DeepSeek: vacío o puros espacios no configura nada (503 honesto) y
  // un espacio de copiado al cargar el secreto no rompe la verificación.
  // typeof y no ?.trim(): una var de wrangler mal declarada (booleano/
  // número) no debe tumbar el GET con TypeError->500 en bucle de
  // reintentos de Meta; es "no configurado" fail-closed (503).
  const verifyToken =
    typeof c.env.META_VERIFY_TOKEN === 'string'
      ? c.env.META_VERIFY_TOKEN.trim()
      : '';
  if (!verifyToken) {
    return c.json(
      { error: 'META_VERIFY_TOKEN no configurado; webhook desactivado.' },
      503,
    );
  }
  // Comparación en tiempo constante sobre hashes: el verify token no se
  // filtra por timing ni por longitud.
  const tokenOk =
    typeof token === 'string' &&
    timingSafeEqual(
      new TextEncoder().encode(await sha256hex(token)),
      new TextEncoder().encode(await sha256hex(verifyToken)),
    );
  if (mode === 'subscribe' && tokenOk && challenge) {
    return c.text(challenge);
  }
  return c.json({ error: 'Verificación rechazada.' }, 403);
});

interface TenantRef {
  id: string;
  slug: string;
  name: string;
}

/**
 * Resuelve tenant FAIL-CLOSED. Solo dos fuentes válidas, coincidencia
 * exacta de page_id:
 *  1. integrations.config_json.page_id de una integración meta_messenger
 *     no desactivada (status 'disabled'/'disconnected' no enruta; el
 *     esquema no tiene is_active, status es la bandera).
 *  2. META_PAGE_ID configurado en el entorno para este despliegue; como
 *     la var no dice a qué tenant pertenece, solo resuelve si existe
 *     exactamente UN tenant (despliegue de un consultorio). Con varios
 *     tenants hace falta la fila de integrations del punto 1.
 * Página desconocida, sin id o con page_id duplicado entre tenants:
 * null (se ignora el evento). Nunca cae a tenant demo ni al primero.
 */
interface IntegrationRow {
  tenant_id: string;
  config_json: string;
  slug: string;
  name: string;
}

/**
 * Caché por petición de la lista de integraciones: sin ella, un lote
 * con 100 entries de páginas distintas (tope anti-DoS) disparaba 100
 * barridos completos de integrations con parseo JSON de cada config.
 * Solo se cachea el éxito; un error de DB propaga y no se cachea.
 */
interface TenantResolutionCache {
  integrationRows?: IntegrationRow[];
}

async function resolveTenant(
  env: IntegrationEnv,
  pageId: string | undefined,
  cache?: TenantResolutionCache,
): Promise<TenantRef | null> {
  if (!pageId) return null;
  // Sin try/catch que trague errores de DB: "sin tenant" (null, se
  // ignora) y "DB caída" (excepción -> 500, Meta reintenta) son cosas
  // distintas; confundirlas pierde mensajes en silencio.
  {
    let results = cache?.integrationRows;
    if (!results) {
      const queried = await env.DB.prepare(
        `SELECT i.tenant_id, i.config_json, t.slug, t.name
           FROM integrations i JOIN tenants t ON t.id = i.tenant_id
          WHERE i.provider = 'meta_messenger'
            AND i.status NOT IN ('disabled', 'disconnected')`,
      ).all<IntegrationRow>();
      results = queried.results;
      if (cache) cache.integrationRows = results;
    }
    const matches: TenantRef[] = [];
    for (const row of results) {
      try {
        const cfg = JSON.parse(row.config_json) as { page_id?: unknown };
        // Solo string o número finito en config; coincidencia exacta
        // contra el page_id (string) del evento, sin recortes.
        const cfgPageId =
          typeof cfg.page_id === 'string' && cfg.page_id.length > 0
            ? cfg.page_id
            : typeof cfg.page_id === 'number' && Number.isFinite(cfg.page_id)
              ? String(cfg.page_id)
              : null;
        if (
          cfgPageId !== null &&
          cfgPageId === pageId &&
          // Filas duplicadas del MISMO tenant con la misma página no
          // son ambigüedad entre consultorios: se deduplica por tenant
          // y solo dos tenants distintos bloquean el enrutado.
          !matches.some((m) => m.id === row.tenant_id)
        ) {
          matches.push({ id: row.tenant_id, slug: row.slug, name: row.name });
        }
      } catch {
        /* config no JSON: se ignora */
      }
    }
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      // Sin page_id en el log: es identificador controlado por el payload.
      console.error(
        `[webhooks] page_id configurado en ${matches.length} tenants; ambiguo, no se enruta.`,
      );
      return null;
    }
    if (pageId === metaPageId(env)) {
      const { results: tenants } = await env.DB.prepare(
        'SELECT id, slug, name FROM tenants LIMIT 2',
      ).all<TenantRef>();
      if (tenants.length === 1) return tenants[0];
      console.warn(
        '[webhooks] META_PAGE_ID coincide pero hay 0 o varios tenants y ninguna fila integrations con ese page_id; no se enruta.',
      );
    }
    return null;
  }
}

// ai-settings se carga completo (enabled + mainOffer + rules) con
// loadAiSettings de deepseek.ts: enabled decide si la IA responde y
// mainOffer/rules van al system prompt, al validador de salida y al
// fallback con oferta principal. Sin fila o con JSON inválido: null
// (IA apagada, fail-closed).

interface MessagingEvent {
  // name: nombre de perfil Messenger cuando el puente lo expone
  // (Zernio sender.name); solo para mostrar en la bandeja.
  sender?: { id?: string; name?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: { mid?: string; text?: string; is_echo?: boolean; attachments?: unknown[] };
  postback?: { title?: string; payload?: string };
}

interface ProcessEventOptions {
  transport?: MessengerTransport;
  /** Reclamo ya hecho por la cola D1 del puente (token = created_at). */
  preclaimedClaimCreatedAt?: string;
  zernioAccountId?: string;
  zernioConversationId?: string;
}

async function processEvent(
  env: IntegrationEnv,
  tenant: TenantRef,
  event: MessagingEvent,
  pageId: string,
  options: ProcessEventOptions = {},
): Promise<void> {
  // Validación de forma: el payload es entrada externa aunque venga
  // firmado; tipos inesperados se ignoran, nunca se enlazan a la DB.
  if (!event || typeof event !== 'object') return;
  const psid = typeof event.sender?.id === 'string' ? event.sender.id : undefined;
  const recipientId =
    typeof event.recipient?.id === 'string' ? event.recipient.id : undefined;
  const mid =
    typeof event.message?.mid === 'string' &&
    event.message.mid.length > 0 &&
    event.message.mid.length <= 256
      ? event.message.mid
      : undefined;
  const rawText =
    typeof event.message?.text === 'string'
      ? event.message.text
      : typeof event.postback?.title === 'string'
        ? event.postback.title
        : undefined;
  // Zapier manda este placeholder exacto cuando Messenger no trae
  // texto (foto/sticker/adjunto): es adjunto sin texto, no un mensaje
  // para DeepSeek ni texto de la paciente en el historial.
  const isNoTextPlaceholder =
    rawText?.trim() === '[Mensaje sin texto en Messenger]';
  const text = isNoTextPlaceholder
    ? undefined
    : rawText?.slice(0, 10_000);
  if (!psid || !isValidMessengerPsid(psid) || event.message?.is_echo) return;
  // La página nunca es la paciente: un eco sin is_echo (o mensaje
  // enviado desde otra app) crearía conversación consigo misma y un
  // bucle de auto-respuesta.
  if (psid === pageId) return;
  // Prueba controlada: con MESSENGER_TEST_PSID solo esa persona entra;
  // cualquier otra paciente se ignora sin IA ni respuesta.
  if (!messengerPsidAllowed(env, psid)) return;
  // Solo message/postback son entrantes. Delivery/read/reaction/optin
  // traen sender+timestamp pero no mensaje: procesarlos crearía un
  // entrante vacío, inflaría unread y fabricaría prueba de ventana
  // de 24 h para respuesta manual/notificaciones.
  const isMessage =
    Boolean(event.message) &&
    typeof event.message === 'object' &&
    !Array.isArray(event.message);
  const isPostback =
    Boolean(event.postback) &&
    typeof event.postback === 'object' &&
    !Array.isArray(event.postback);
  if (!isMessage && !isPostback) return;
  // Si el evento declara destinatario, debe ser exactamente esta
  // página: un recipient presente pero con id no-string (número,
  // objeto) tampoco pasa; antes se trataba como ausente y enrutaba.
  if (
    event.recipient !== undefined &&
    event.recipient !== null &&
    recipientId !== pageId
  ) {
    return;
  }
  const hasAttachment =
    isNoTextPlaceholder ||
    (Array.isArray(event.message?.attachments) &&
      event.message.attachments.length > 0);
  // Mensaje sin texto ni adjunto no es un entrante real de Messenger
  // (sticker/foto/ubicación viajan como attachment): reclamarlo
  // creaba conversación, unread y prueba de ventana de 24 h de la
  // nada. Se ignora antes de reclamar, como delivery/read. Un
  // postback solo-payload sí es acción real de la usuaria y se guarda
  // (prueba de ventana legítima) aunque no lleve respuesta.
  if (isMessage && !text && !hasAttachment) return;
  const timestamp =
    typeof event.timestamp === 'number' && Number.isFinite(event.timestamp)
      ? event.timestamp
      : undefined;
  // Sin timestamp no hay prueba de ventana de 24 h ni (en postbacks)
  // clave de idempotencia: sellar el entrante con la hora de recepción
  // fabricaría ventana para un evento viejo entregado tarde. Los
  // eventos reales de Messenger siempre traen timestamp. Fail-closed:
  // se ignora aunque traiga mid. Tampoco vale un timestamp no positivo
  // ni muy futuro: recortar un futuro lejano a "ahora" fabricaría
  // ventana igual que sellar con la recepción; solo se tolera el
  // desfase leve de reloj de Meta (ver recorte a ahora más abajo).
  if (
    timestamp === undefined ||
    timestamp <= 0 ||
    timestamp > Date.now() + 10 * 60 * 1000
  ) {
    return;
  }

  // Idempotencia: UNIQUE(provider, external_event_id). Duplicado = no
  // procesar. Con mid, la clave es el mid; sin mid (postbacks), un hash
  // determinista del contenido — el PSID nunca queda en claro en la clave.
  const eventKey =
    mid ??
    `evt-${await sha256hex(
      JSON.stringify([
        tenant.id,
        psid,
        timestamp,
        text ?? '',
        typeof event.postback?.payload === 'string' ? event.postback.payload : '',
      ]),
    )}`;
  // Token del reclamo: el created_at exacto que esta corrida escribió.
  // markProcessed y la marca 'failed' solo tocan la fila si sigue en
  // 'received' con ESTE created_at (CAS): un worker lento (>10 min) al
  // que otro reintento ya reclamó el evento no puede pisar el estado
  // del reclamante —sin esto, su 'failed' tardío tras el 'processed'
  // ajeno hacía reclamable un evento ya respondido y duplicaba la
  // respuesta en el siguiente duplicado de Meta—.
  let claimCreatedAt = options.preclaimedClaimCreatedAt ?? nowIso();
  if (!options.preclaimedClaimCreatedAt) {
  const claim = await env.DB.prepare(
    `INSERT OR IGNORE INTO webhook_events
       (id, tenant_id, provider, external_event_id, event_type, payload_json, status, created_at)
     VALUES (?, ?, 'meta_messenger', ?, 'message', ?, 'received', ?)`,
  )
    .bind(
      newId(),
      tenant.id,
      eventKey,
      // Payload mínimo sin PSID ni texto: el mensaje ya vive en messages;
      // duplicarlo aquí solo amplía la superficie de datos sensibles.
      JSON.stringify({
        kind: event.postback ? 'postback' : 'message',
        has_text: Boolean(text),
      }),
      claimCreatedAt,
    )
    .run();
  // Sin catch: un error de DB al reclamar propaga -> 500 -> Meta
  // reintenta y la idempotencia protege; tragarlo como "duplicado"
  // perdería el mensaje con un 200.
  if ((claim.meta.changes ?? 0) === 0) {
    // Duplicado: solo se reclama si el intento anterior falló o quedó
    // atascado en 'received' (worker caído a mitad) hace >10 min. Un
    // evento processed/ignored o en curso reciente no se reprocesa:
    // eso duplicaría la respuesta a la paciente. El reclamo es CAS
    // (estado + created_at exactos) para que dos reintentos en
    // paralelo no procesen el mismo evento.
    const existing = await env.DB.prepare(
      `SELECT tenant_id, status, created_at FROM webhook_events
        WHERE provider = 'meta_messenger' AND external_event_id = ?`,
    )
      .bind(eventKey)
      .first<{ tenant_id: string; status: string; created_at: string }>();
    if (!existing || existing.tenant_id !== tenant.id) return;
    const createdMs = new Date(existing.created_at).getTime();
    const reclaimable =
      existing.status === 'failed' ||
      (existing.status === 'received' &&
        !Number.isNaN(createdMs) &&
        Date.now() - createdMs > 10 * 60 * 1000);
    if (!reclaimable) return;
    claimCreatedAt = nowIso();
    const reclaimed = await env.DB.prepare(
      `UPDATE webhook_events
          SET status = 'received', error = NULL, processed_at = NULL,
              created_at = ?
        WHERE provider = 'meta_messenger' AND external_event_id = ?
          AND tenant_id = ? AND status = ? AND created_at = ?`,
    )
      .bind(claimCreatedAt, eventKey, tenant.id, existing.status, existing.created_at)
      .run();
    if ((reclaimed.meta.changes ?? 0) === 0) return; // otro reintento ganó
  }
  }

  try {
    // Conversación (única por tenant+canal+PSID).
    let conversation = await env.DB.prepare(
      `SELECT id, patient_id, ai_enabled, ai_paused FROM conversations
        WHERE tenant_id = ? AND channel = 'messenger' AND external_id = ?`,
    )
      .bind(tenant.id, psid)
      .first<{ id: string; patient_id: string | null; ai_enabled: number; ai_paused: number }>();
    if (!conversation) {
      // Sin catch: un error de DB aquí propaga -> failed + 500 y Meta
      // reintenta; tragarlo creaba la conversación sin paciente
      // vinculado para siempre con un 200 silencioso.
      const patient = await env.DB.prepare(
        'SELECT id FROM patients WHERE tenant_id = ? AND messenger_psid = ?',
      )
        .bind(tenant.id, psid)
        .first<{ id: string }>();
      const id = newId();
      await env.DB.prepare(
        `INSERT OR IGNORE INTO conversations
           (id, tenant_id, patient_id, channel, external_id, status,
            ai_enabled, ai_paused, unread_count, last_message_at, created_at, updated_at)
         VALUES (?, ?, ?, 'messenger', ?, 'open', 1, 0, 0, ?, ?, ?)`,
      )
        .bind(id, tenant.id, patient?.id ?? null, psid, nowIso(), nowIso(), nowIso())
        .run();
      conversation = await env.DB.prepare(
        `SELECT id, patient_id, ai_enabled, ai_paused FROM conversations
          WHERE tenant_id = ? AND channel = 'messenger' AND external_id = ?`,
      )
        .bind(tenant.id, psid)
        .first();
      // Insertada (o ya existente por carrera) pero no legible: es un
      // fallo de DB, no un evento ignorable. Lanzar -> failed + 500 y
      // Meta reintenta; retornar dejaba el evento atascado en
      // 'received' y el mensaje perdido con un 200.
      if (!conversation) throw new Error('conversación no legible tras insert');
    }

    // Nombre de perfil para la bandeja: sin ficha de paciente el panel
    // decía «Contacto» aunque el puente sí manda el nombre. Cosmético:
    // si la columna aún no migró (0007) no se pierde el mensaje.
    const displayName = cleanDisplayName(event.sender?.name);
    if (displayName) {
      await env.DB.prepare(
        `UPDATE conversations SET display_name = ?
          WHERE id = ? AND tenant_id = ?
            AND (display_name IS NULL OR display_name <> ?)`,
      )
        .bind(displayName, conversation.id, tenant.id, displayName)
        .run()
        .catch(() => undefined);
    }

    // Mensaje entrante (external_message_id único: segunda barrera).
    // created_at = hora REAL del evento (timestamp obligatorio, ver
    // arriba), recortada a ahora si viene futura: esta fila prueba la
    // ventana de 24 h en respuesta manual y notificaciones; sellarla
    // con la recepción abriría ventana para un evento entregado tarde.
    const inboundId = newId();
    const inboundAt = new Date(Math.min(timestamp, Date.now())).toISOString();
    const inboundInsert = await env.DB.prepare(
      `INSERT OR IGNORE INTO messages
         (id, tenant_id, conversation_id, channel, direction, sender_type,
          external_message_id, body, metadata_json, status, created_at)
       VALUES (?, ?, ?, 'messenger', 'inbound', 'patient', ?, ?, ?, 'received', ?)`,
    )
      .bind(
        inboundId,
        tenant.id,
        conversation.id,
        // Sin mid (postback) la clave hasheada del evento hace de id
        // externo: con NULL el INSERT OR IGNORE nunca chocaba y cada
        // reintento reclamado duplicaba la fila entrante, el unread y
        // la reapertura de una conversación cerrada por el equipo.
        mid ?? eventKey,
        text ?? '',
        // Solo presencia de adjunto, nunca su URL (payload minimizado).
        hasAttachment ? JSON.stringify({ has_attachment: true }) : '{}',
        inboundAt,
      )
      .run();
    // unread solo si la fila entrante es nueva: en un reintento
    // reclamado el mensaje ya existía y no debe contar dos veces.
    const inboundIsNew = (inboundInsert.meta.changes ?? 0) > 0;
    await env.DB.prepare(
      `UPDATE conversations
          SET last_message_at = ?,
              unread_count = unread_count + ?,
              -- Un entrante nuevo reabre una conversación cerrada: sin
              -- esto quedaba 'closed' con unread y el panel no puede
              -- responder ni pausar/reactivar (409) ni hay endpoint de
              -- reapertura, mientras el webhook sí auto-respondía. En
              -- reintento reclamado (entrante ya existente) no se
              -- deshace un cierre hecho por el equipo entre intentos.
              -- Cola humana: si Inés está pausada (una persona lleva el
              -- hilo o ya le respondió), un entrante nuevo la pone otra
              -- vez 'pending' = esperando persona, visible en el badge
              -- del panel; la IA sigue sin contestar encima (ai_paused).
              status = CASE
                WHEN ? = 1 AND ai_paused = 1 THEN 'pending'
                WHEN status = 'closed' AND ? = 1 THEN 'open'
                ELSE status
              END,
              updated_at = ?
        WHERE id = ? AND tenant_id = ?`,
    )
      .bind(
        nowIso(),
        inboundIsNew ? 1 : 0,
        inboundIsNew ? 1 : 0,
        inboundIsNew ? 1 : 0,
        nowIso(),
        conversation.id,
        tenant.id,
      )
      .run();

    // ¿Quién responde? Pre-clasificación COMPLETA (base + suplemento
    // de guardrails.ts, la misma de runAssistant) ANTES de mirar si la
    // IA está activa: con IA apagada/sin clave/demo una emergencia
    // suplementaria («estoy en parto», stroke, typos, inglés) igual
    // manda el 911, pausa y escala; nunca cae al fallback comercial.
    const guardrail = text ? detectAssistantGuardrail(text) : null;
    const humanHandling = conversation.ai_paused === 1;
    if (guardrail === 'emergency') {
      // Solo EMERGENCIA escala a humano y pausa la IA en ESTA
      // conversación, tenant-scoped e idempotente, igual que la tool
      // transfer_to_human pero sin duplicar unread (el entrante ya lo
      // incrementó si era nuevo). Lo clínico NO pausa: se manda el
      // mensaje seguro y el siguiente mensaje (p. ej. «quiero cita»)
      // lo sigue atendiendo Inés; pausarlo dejaba a la paciente en
      // silencio justo cuando pedía agendar (2026-12-15).
      // Se pausa antes de enviar: si la actualización falla, propaga
      // -> failed + 500 y Meta reintenta sin haber respondido aún; si
      // el envío falla después, la conversación ya quedó escalada y
      // visible para el equipo. Es escritura local: en demo no sale
      // nada externo y el mensaje seguro queda test_logged como siempre.
      await env.DB.prepare(
        `UPDATE conversations
            SET ai_paused = 1, status = 'pending', updated_at = ?
          WHERE id = ? AND tenant_id = ?`,
      )
        .bind(nowIso(), conversation.id, tenant.id)
        .run();
      await env.DB.prepare(`UPDATE conversations SET pause_reason='emergency', paused_at=? WHERE id=? AND tenant_id=?`).bind(nowIso(), conversation.id, tenant.id).run().catch(()=>undefined);
    }
    if (!inboundIsNew) {
      // Reintento reclamado con el entrante ya guardado: si el intento
      // anterior ya dejó una respuesta registrada para ESTE evento
      // (metadata.webhook_event_key), no se vuelve a correr la IA —sus
      // tools agendan/cancelan— ni se reenvía. Sin esto, un
      // markProcessed fallido tras enviar dejaba el evento en
      // 'received' y el duplicado tardío de Meta (>10 min) lo reclamaba
      // y duplicaba respuesta y posibles efectos de tools. Solo se
      // consulta en reintento: en la primera pasada no puede existir.
      const priorReply = await env.DB.prepare(
        `SELECT id FROM messages
          WHERE tenant_id = ? AND conversation_id = ?
            AND direction = 'outbound'
            AND json_extract(metadata_json, '$.webhook_event_key') = ?
          LIMIT 1`,
      )
        .bind(tenant.id, conversation.id, eventKey)
        .first<{ id: string }>();
      if (priorReply) {
        await markProcessed(env, tenant.id, eventKey, 'processed', claimCreatedAt);
        return;
      }
    }
    const aiSettings = await loadAiSettings(env, tenant.id);
    const aiActive =
      conversation.ai_enabled === 1 &&
      !humanHandling &&
      aiSettings?.enabled === true;

    let reply: string | null = null;
    let senderType: 'ai' | 'system' = 'system';
    let transferredToHuman = false;
    let needsHumanQueue = false;
    let suppressedSocialRepeat = false;
    const obsStartedAt = new Date().toISOString(); const obsStartMs = Date.now(); const obsCalls: AiModelCallRecord[] = []; let obsStatus='none'; let obsTools=0;
    // Deterministas P0 sin DeepSeek (también con IA apagada/sin
    // clave): llegada al consultorio (pausa si ya llegó; cola sin
    // pausar si viene en camino), humano/queja/pago explícito
    // (pausa), adjunto con cualquier texto,
    // resultados/NIC/VPH/biopsia, clínico duro
    // (cola sin pausar), consulta sola, multi-info y gracias.
    const deterministicResultsOrAttachment =
      hasAttachment ||
      Boolean(text && classifyResultsRequest(text)) ||
      Boolean(
        text &&
          (clinicArrivalSignal(text) ||
            isExplicitHumanRequest(text) ||
            isHardClinicalQueueRequest(text) ||
            mentionsConsultaSola(text) ||
            isPackageAvailabilityQuestion(text) ||
            isBookingDeferralSignal(text) ||
            isBookingRejectionFrustrationSignal(text) ||
            isThanksOrFarewellOnly(text) ||
            isWeekendScheduleQuestion(text) ||
            isRedMedicaDefinitionQuestion(text) ||
            deterministicMultiInfoReply(text, aiSettings)),
      );
    // Requisitos/preparación («¿ir reglando o sin reglar?»): respuesta
    // administrativa determinista en runAssistant, aunque el guardrail
    // clínico lo marque o la IA esté apagada. Emergencia ya salió
    // arriba y persona al mando no se interrumpe.
    const deterministicStudyPreparation = Boolean(
      text && isStudyPreparationQuestion(text),
    );
    const replyGuardrail =
      deterministicStudyPreparation && guardrail === 'clinical'
        ? null
        : guardrail;
    if (!text && !hasAttachment) {
      // Solo llega aquí un postback solo-payload (el mensaje vacío se
      // ignora antes de reclamar): entrante y ventana ya registrados,
      // sin respuesta automática que inventar.
      await markProcessed(env, tenant.id, eventKey, 'ignored', claimCreatedAt);
      return;
    } else if (guardrail === 'emergency') {
      reply = EMERGENCY_MESSAGE;
    } else if (humanHandling) {
      // Una persona lleva la conversación: adjunto/resultados/clínico
      // quedan en el panel (unread/pending), sin acuse automático que
      // la interrumpa.
      reply = null;
    } else if (deterministicResultsOrAttachment || deterministicStudyPreparation) {
      // Adjunto de estudio o resultados interpretación/entrega:
      // runAssistant responde determinista, marca pending sin pausar
      // y no llama a DeepSeek, aunque la IA esté apagada/sin clave.
      const history = await loadHistory(
        env,
        tenant.id,
        conversation.id,
        inboundId,
        mid ?? eventKey,
      );
      const result = await runAssistant(
        env,
        {
          tenantId: tenant.id,
          tenantSlug: tenant.slug,
          conversationId: conversation.id,
          psid,
          clinicName: tenant.name,
          aiSettings,
          hasAttachment,
          onModelCall: (call) => obsCalls.push(call),
        },
        text ?? '',
        history,
      );
      reply = result.reply;
      needsHumanQueue = result.needsHumanQueue === true;
      transferredToHuman = result.transferredToHuman === true;
      senderType = 'system'; obsStatus=result.status; obsTools=result.toolsUsed.length;
    } else if (guardrail === 'clinical') {
      reply = CLINICAL_MESSAGE;
    } else if (
      text &&
      aiActive &&
      isDeepSeekConfigured(env) &&
      // Fuera de la ventana de 24 h la respuesta no se puede enviar
      // (skipped_window): correr la IA igual gastaba saldo y, peor,
      // sus tools agendan/cancelan citas en silencio sin que la
      // paciente reciba confirmación —un evento entregado/reintentado
      // tarde no debe ejecutar acciones—. Cae al fallback seguro, que
      // queda registrado skipped_window, y el entrante con unread lo
      // atiende una persona.
      isWithin24hWindow(inboundAt)
    ) {
      const history = await loadHistory(
        env,
        tenant.id,
        conversation.id,
        inboundId,
        mid ?? eventKey,
      );
      const result = await runAssistant(
        env,
        {
          tenantId: tenant.id,
          tenantSlug: tenant.slug,
          conversationId: conversation.id,
          psid,
          clinicName: tenant.name,
          aiSettings,
          hasAttachment,
          onModelCall: (call) => obsCalls.push(call),
        },
        text,
        history,
      );
      reply = result.reply;
      transferredToHuman = result.transferredToHuman === true;
      needsHumanQueue = result.needsHumanQueue === true;
      senderType = result.status === 'ok' ? 'ai' : 'system'; obsStatus=result.status; obsTools=result.toolsUsed.length;
    } else {
      // IA apagada, sin DeepSeek o fuera de ventana: si el flujo de
      // agendar está activo se continúa con el dato faltante; si no,
      // mensaje seguro con la oferta principal.
      const history = await loadHistory(
        env,
        tenant.id,
        conversation.id,
        inboundId,
        mid ?? eventKey,
      );
      reply = await contextualFallbackMessage(
        env,
        {
          tenantId: tenant.id,
          tenantSlug: tenant.slug,
          conversationId: conversation.id,
          psid,
          clinicName: tenant.name,
          aiSettings,
        },
        bookingUrl(env, tenant.slug),
        aiSettings,
        text ?? '',
        history,
      );
    }

    if (reply && (!replyGuardrail || needsHumanQueue) && !transferredToHuman) {
      // Relectura justo antes de enviar: ai_paused/ai_enabled se leyeron
      // al inicio y la IA pudo tardar segundos; si una persona tomó la
      // conversación (o apagó la IA) en ese lapso, la respuesta
      // automática ya no debe interrumpirla. Los mensajes de guardrail
      // quedan fuera: emergencia/clínico salen siempre (el 911 no
      // espera al panel) y además el propio guardrail ya pausó la
      // conversación arriba, así que la relectura vería ai_paused=1
      // puesto por nosotros y suprimiría su mensaje seguro. Igual
      // con transfer_to_human: la tool pausa durante runAssistant y
      // el acuse de derivación debe salir una vez; los siguientes
      // mensajes ya quedan para la persona. Un
      // error de DB al releer no frena el envío (el estado leído al
      // inicio decía no pausada) ni marca failed: reintentar tras
      // tools ya ejecutadas sería peor que responder.
      const current = await env.DB.prepare(
        `SELECT ai_enabled, ai_paused FROM conversations
          WHERE id = ? AND tenant_id = ?`,
      )
        .bind(conversation.id, tenant.id)
        .first<{ ai_enabled: number; ai_paused: number }>()
        .catch((err) => {
          console.error(
            '[webhooks] releer conversación falló:',
            safeErrorName(err),
          );
          return null;
        });
      if (
        current &&
        (current.ai_paused === 1 ||
          (senderType === 'ai' && current.ai_enabled !== 1))
      ) {
        reply = null;
      }
    }

    if (reply && !replyGuardrail && !transferredToHuman) {
      // Dedupe semántico: si el último saliente ya hizo esta misma
      // pregunta hace minutos, no se repite aunque cambie la redacción.
      // Guardrail/derivación quedan exentos (deben salir una vez).
      const lastOutbound = await env.DB.prepare(
        `SELECT body, created_at FROM messages
          WHERE tenant_id = ? AND conversation_id = ?
            AND direction = 'outbound' AND status = 'sent'
          ORDER BY created_at DESC LIMIT 1`,
      )
        .bind(tenant.id, conversation.id)
        .first<{ body: string; created_at: string }>()
        .catch(() => null);
      const lastOutboundAgeMs = lastOutbound
        ? Date.now() - new Date(lastOutbound.created_at).getTime()
        : Number.NaN;
      if (
        lastOutbound && text && isPureSocialMessage(text) &&
        isSocialAssistantReply(lastOutbound.body) &&
        lastOutboundAgeMs >= 0 && lastOutboundAgeMs <= 120_000
      ) {
        // Saludos sociales espaciados tras una respuesta social
        // reciente: no mandar otra parecida. Queda marcado en el
        // entrante para que el watchdog no lo cuente como silencio.
        reply = null;
        suppressedSocialRepeat = true;
        await env.DB.prepare(
          `UPDATE messages
              SET metadata_json = json_set(
                CASE WHEN json_valid(metadata_json) THEN metadata_json ELSE '{}' END,
                '$.social_repeat_suppressed', json('true'))
            WHERE id = ? AND tenant_id = ?`,
        ).bind(inboundId, tenant.id).run().catch(() => undefined);
        if (inboundIsNew) {
          await env.DB.prepare(
            `UPDATE conversations
                SET unread_count = MAX(0, unread_count - 1), updated_at = ?
              WHERE id = ? AND tenant_id = ?`,
          ).bind(nowIso(), conversation.id, tenant.id).run().catch(() => undefined);
        }
      } else if (
        lastOutbound &&
        isConsecutiveDuplicateReply(
          lastOutbound.body,
          reply,
          lastOutbound.created_at,
          new Date(),
          text ?? '',
        )
      ) {
        // Nunca silencio: acuse distinto + siguiente paso visible.
        reply = dedupeReplacementReply(reply);
      }
    }

    if (reply) {
      // Ventana 24 h desde la hora real del evento ya recortada a ahora
      // (inboundAt): un reintento/replay viejo no abre ventana nueva, y un
      // timestamp ligeramente futuro por reloj de Meta/Zapier no bloquea
      // la respuesta inmediata. En transporte Zapier NO se llama Graph:
      // la respuesta sale al Catch Hook del segundo Zap.
      // Respuesta normal e inmediata: sin pausa artificial ni
      // indicador de escritura (Pandito pidió quitarlo 2026-12-16).
      const transport = options.transport ?? 'meta';
      const sent: SendResult = await sendMessengerViaTransport(env, {
        tenantId: tenant.id,
        transport,
        psid,
        text: reply,
        pageId,
        messageId: eventKey,
        idempotencyKey: eventKey,
        lastInboundAt: inboundAt,
        zernioAccountId: options.zernioAccountId,
        zernioConversationId: options.zernioConversationId,
      });
      const storedStatus = sent.status === 'sent' ? 'sent' : 'failed';
      await env.DB.prepare(
        `INSERT INTO messages
           (id, tenant_id, conversation_id, channel, direction, sender_type,
            external_message_id, body, metadata_json, status, created_at)
         VALUES (?, ?, ?, 'messenger', 'outbound', ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          newId(),
          tenant.id,
          conversation.id,
          senderType,
          sent.providerMessageId ?? null,
          reply,
          JSON.stringify({
            send_status: sent.status,
            // delivery es lo que la API del panel expone a la UI: un
            // 2xx del Catch Hook es accepted_by_zapier, NO «enviado
            // confirmado por el canal»; test_logged es cola de prueba
            // y el resto, fallo visible. Antes la respuesta automática
            // no traía delivery y la UI caía al status crudo 'sent'.
            delivery:
              sent.status === 'sent'
                ? sent.provider === 'zapier'
                  ? 'accepted_by_zapier'
                  : sent.provider === 'zernio'
                    ? 'accepted_by_zernio'
                    : 'sent'
                : sent.status === 'test_logged'
                  ? 'queued_test'
                  : 'failed',
            detail: sent.detail,
            // El reintento saliente respeta pausa/cierre/toma humana,
            // salvo el mensaje seguro de guardrail: ese sale siempre
            // (la propia escalación pausó la conversación). El acuse
            // de resultados/adjunto en cola NO es guardrail: si una
            // persona toma el hilo, su reintento ya no interrumpe.
            ...(replyGuardrail && !needsHumanQueue ? { guardrail: replyGuardrail } : {}),
            ...(needsHumanQueue ? { needs_human_queue: true } : {}),
            // Enlace respuesta<->evento para la barrera anti-duplicado
            // en reintento reclamado (ver priorReply arriba). La clave
            // es el mid o el hash evt-…: sin PSID ni texto en claro.
            webhook_event_key: eventKey,
            transport,
            provider: sent.provider,
            ...(transport === 'zapier' || transport === 'zernio'
              ? {
                  transport,
                  page_id: pageId,
                  inbound_at: inboundAt,
                  transport_attempts: 1,
                  transport_claim_at: null,
                  ...(transport === 'zapier' ? { zapier_attempts: 1 } : {}),
                  ...(transport === 'zernio'
                    ? {
                        zernio_account_id: options.zernioAccountId ?? null,
                        zernio_conversation_id:
                          options.zernioConversationId ?? null,
                      }
                    : {}),
                }
              : {}),
            ...(sent.status === 'test_logged'
              ? { test_logged: true, note: 'Respuesta de prueba registrada, NO enviada.' }
              : {}),
          }),
          storedStatus,
          nowIso(),
        )
        .run()
        .catch((err) =>
          console.error('[webhooks] guardar respuesta falló:', safeErrorName(err)),
        );
      await env.DB.prepare(
        'UPDATE conversations SET last_message_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?',
      )
        .bind(nowIso(), nowIso(), conversation.id, tenant.id)
        .run()
        .catch(() => undefined);
    }

    await recordAiTurn(env, { tenantId: tenant.id, turnKey: eventKey, transport: options.transport ?? 'meta', startedAt: obsStartedAt, finishedAt: new Date().toISOString(), route: suppressedSocialRepeat ? 'deterministic' : guardrail ?? (obsCalls.length ? 'model' : 'deterministic'), assistantStatus: obsStatus, outcome: reply ? 'replied' : suppressedSocialRepeat ? 'suppressed_social_repeat' : 'no_reply_human', fallbackReason: obsStatus==='fallback' ? 'model_or_validator_fallback' : null, modelCalls: obsCalls, toolCalls: obsTools, totalMs: Date.now()-obsStartMs, sendStatus: reply ? 'attempted' : 'not_attempted' });
    await markProcessed(env, tenant.id, eventKey, 'processed', claimCreatedAt);
  } catch (err) {
    console.error('[webhooks] procesar evento falló:', safeErrorName(err));
    // CAS con el token del reclamo (ver claimCreatedAt): si otro
    // reintento ya reclamó y procesó el evento, este 'failed' tardío
    // no lo resucita como reclamable.
    await env.DB.prepare(
      `UPDATE webhook_events SET status = 'failed', error = ?, processed_at = ?
        WHERE provider = 'meta_messenger' AND tenant_id = ?
          AND external_event_id = ? AND status = 'received'
          AND created_at = ?`,
    )
      .bind(safeErrorName(err), nowIso(), tenant.id, eventKey, claimCreatedAt)
      .run()
      .catch(() => undefined);
    // Propaga: el POST responde 500 y Meta reintenta; en el reintento
    // el evento failed se reclama (ver idempotencia arriba). Tragar el
    // error con 200 perdía el mensaje para siempre. Los pasos tras un
    // envío exitoso ya tragan sus propios errores, así que reintentar
    // no duplica la respuesta enviada.
    throw err;
  }
}

async function markProcessed(
  env: IntegrationEnv,
  tenantId: string,
  eventKey: string,
  status: 'processed' | 'ignored',
  claimCreatedAt: string,
): Promise<void> {
  // CAS con el token del reclamo: solo cierra el evento la corrida que
  // lo reclamó; una corrida lenta ya reclamada por otro reintento no
  // pisa su estado (ver claimCreatedAt en processEvent).
  await env.DB.prepare(
    `UPDATE webhook_events SET status = ?, processed_at = ?
      WHERE provider = 'meta_messenger' AND tenant_id = ?
        AND external_event_id = ? AND status = 'received'
        AND created_at = ?`,
  )
    .bind(status, nowIso(), tenantId, eventKey, claimCreatedAt)
    .run()
    .catch(() => undefined);
}

async function loadHistory(
  env: IntegrationEnv,
  tenantId: string,
  conversationId: string,
  excludeMessageId: string,
  excludeExternalId?: string,
): Promise<{ role: 'user' | 'assistant'; content: string }[]> {
  try {
    const { results } = await env.DB.prepare(
      `SELECT direction, body FROM messages
        WHERE tenant_id = ? AND conversation_id = ? AND body != '' AND id != ?
          AND (external_message_id IS NULL OR external_message_id != ?)
        ORDER BY created_at DESC LIMIT 20`,
    )
      .bind(tenantId, conversationId, excludeMessageId, excludeExternalId ?? '')
      .all<{ direction: string; body: string }>();
    // El mensaje actual se excluye por id y por mid: con created_at =
    // hora del evento un entrante tardío no es el más reciente, y en un
    // reintento reclamado la fila entrante original tiene otro id.
    return results
      .reverse()
      .map((m) => ({
        role: m.direction === 'inbound' ? ('user' as const) : ('assistant' as const),
        content: m.body,
      }));
  } catch {
    return [];
  }
}

webhooksRouter.post('/messenger', async (c) => {
  // Tope en dos capas, ambas ANTES de firma/parseo/DB:
  // 1) content-length declarado mayor al tope: 413 sin leer un byte.
  //    (Solo dígitos: un header malformado no habilita ni bloquea; lo
  //    caza la capa 2. Un content-length menor al real tampoco: la
  //    capa 2 corta igual durante la lectura.)
  const declared = c.req.header('content-length')?.trim();
  if (
    declared !== undefined &&
    /^\d+$/.test(declared) &&
    Number(declared) > MAX_WEBHOOK_BODY_BYTES
  ) {
    return c.json({ error: 'Cuerpo demasiado grande.' }, 413);
  }
  // 2) Lectura por stream con corte duro a 1 MiB acumulado.
  const rawBytes = await readBodyWithCap(c.req.raw);
  if (rawBytes === null) {
    return c.json({ error: 'Cuerpo demasiado grande.' }, 413);
  }
  // Secreto utilizable: puros espacios = no configurado (503 fuera de
  // demo sin firma, no un 401 eterno) y un espacio de copiado no rompe
  // la verificación HMAC, mismo criterio que el resto de credenciales.
  // typeof y no ?.trim(): un META_APP_SECRET no-string (var mal
  // declarada) es "no configurado" fail-closed, no TypeError->500 que
  // Meta reintenta hasta desactivar la suscripción. Y en
  // isUnsignedDemoAllowed ese valor no-string cuenta como secreto
  // presente, así que tampoco habilita el paso sin firma.
  const appSecret =
    typeof c.env.META_APP_SECRET === 'string'
      ? c.env.META_APP_SECRET.trim()
      : '';
  if (appSecret) {
    // Firma sobre los bytes exactos recibidos, no sobre el string
    // decodificado/re-codificado.
    const valid = await verifyMessengerSignature(
      rawBytes,
      c.req.header('x-hub-signature-256'),
      appSecret,
    );
    if (!valid) return c.json({ error: 'Firma inválida.' }, 401);
  } else if (isUnsignedDemoAllowed(c.env)) {
    // Único caso sin firma: demo explícita sin señal negativa y sin
    // ningún secreto que proteger (sin token de página no se envía
    // nada, sin clave de IA no se quema saldo ni se actúa sobre citas
    // reales vía tools, y sin otros secretos no es un despliegue real
    // disfrazado de demo).
    console.warn(
      '[webhooks] META_APP_SECRET no configurado: aceptando sin firma solo por DEMO_MODE explícito sin secretos.',
    );
  } else {
    return c.json(
      {
        error:
          'META_APP_SECRET no configurado; webhook desactivado (fail-closed).',
      },
      503,
    );
  }

  // Decodificación recién tras tope + firma: un carácter multibyte
  // partido entre chunks se recompone porque se decodifica el total
  // acumulado, no chunk por chunk. UTF-8 inválido -> reemplazos ->
  // JSON.parse falla -> 400, sin tocar DB.
  const rawBody = new TextDecoder().decode(rawBytes);
  let payload: {
    object?: unknown;
    entry?: unknown;
  };
  try {
    payload = JSON.parse(rawBody) as typeof payload;
  } catch {
    return c.json({ error: 'JSON inválido.' }, 400);
  }
  if (!payload || typeof payload !== 'object' || payload.object !== 'page') {
    return c.text('EVENT_RECEIVED');
  }
  const entries = Array.isArray(payload.entry) ? payload.entry : [];
  let processedEvents = 0;
  let examinedEntries = 0;
  let hadFailure = false;
  // Caché por petición: un lote de la misma página resuelve tenant una
  // sola vez, y páginas distintas comparten un solo barrido de
  // integrations (ver TenantResolutionCache), no una consulta por entry.
  const tenantCache = new Map<string, TenantRef | null>();
  const resolutionCache: TenantResolutionCache = {};
  for (const rawEntry of entries) {
    // Tope también de entries examinadas: sin él, un payload con miles
    // de entries de páginas desconocidas disparaba miles de consultas
    // de resolución aunque nunca contara como evento procesado.
    if (processedEvents >= MAX_WEBHOOK_EVENTS) break;
    if (examinedEntries >= MAX_WEBHOOK_EVENTS) break;
    examinedEntries += 1;
    const entry = (rawEntry ?? {}) as { id?: unknown; messaging?: unknown };
    const pageId =
      typeof entry?.id === 'string' && entry.id.length > 0 ? entry.id : undefined;
    let tenant: TenantRef | null = null;
    if (pageId && tenantCache.has(pageId)) {
      tenant = tenantCache.get(pageId) ?? null;
    } else {
      try {
        tenant = await resolveTenant(c.env, pageId, resolutionCache);
      } catch (err) {
        // DB caída al resolver: 500 al final para que Meta reintente,
        // sin dejar de intentar el resto del lote.
        console.error('[webhooks] resolver tenant falló:', safeErrorName(err));
        hadFailure = true;
        continue;
      }
      if (pageId) tenantCache.set(pageId, tenant);
    }
    if (!tenant || !pageId) {
      // Sin el id en el log: identificador controlado por el payload
      // (además evita inyección de líneas de log).
      console.warn('[webhooks] página sin tenant; evento ignorado.');
      continue;
    }
    const messaging = Array.isArray(entry.messaging) ? entry.messaging : [];
    for (const event of messaging) {
      if (processedEvents >= MAX_WEBHOOK_EVENTS) break;
      processedEvents += 1;
      try {
        // Selector por tenant: legado Zapier/Meta sin fila en settings;
        // con Zernio activo, Meta directo se ignora para no responder
        // doble (el entrante válido llega por el webhook de Zernio).
        const senderId = (event as MessagingEvent)?.sender?.id;
        const provider = await loadMessengerProvider(
          c.env, tenant.id,
          typeof senderId === 'string' ? senderId : undefined,
        );
        if (provider.active === 'zernio') continue;
        const transport = provider.active;
        await processEvent(c.env, tenant, event as MessagingEvent, pageId, {
          transport,
        });
      } catch {
        // processEvent ya logueó sin PII y marcó failed: se sigue con
        // el resto del lote y se responde 500 para el reintento.
        hadFailure = true;
      }
    }
  }
  if (hadFailure) {
    return c.json({ error: 'Error interno del servidor' }, 500);
  }
  return c.text('EVENT_RECEIVED');
});

/* ------------------------------------------------------------------ */
/* Puente Zapier: cola durable en D1 + transporte de salida           */
/*                                                                    */
/* Zapier corta cada acción a ~30 s y DeepSeek/tools pueden tardar    */
/* más. Por eso el endpoint solo valida, encola en webhook_events y   */
/* responde 202; waitUntil procesa de inmediato con el MISMO          */
/* processEvent de Meta directo y el cron cada 5 min reclama failed o      */
/* received atascados. No hace falta Cloudflare Queues ni otro        */
/* binding/costo: D1 ya es la fuente de verdad y webhook_events ya    */
/* tenía UNIQUE(provider, external_event_id) + CAS de reclamo.        */
/* El payload de cola guarda texto/PSID solo mientras el evento no    */
/* termina (para poder reintentar sin perderlo); al cerrar            */
/* processed/ignored se limpia a un resumen mínimo sin PII.           */
/* ------------------------------------------------------------------ */

const ZAPIER_MAX_ATTEMPTS = 5;
const ZAPIER_STALE_MS = 10 * 60 * 1000;

type BridgeTransport = 'zapier' | 'zernio';

interface MessengerQueuePayload {
  transport: BridgeTransport;
  page_id: string;
  psid: string;
  text: string;
  message_id: string;
  timestamp: number;
  attempts: number;
  has_attachment?: boolean;
  /** Nombre de perfil Messenger (solo bandeja); se limpia al cerrar. */
  sender_name?: string;
  zernio_account_id?: string;
  zernio_conversation_id?: string;
  zernio_profile_id?: string;
  zernio_event_id?: string;
}

function parseMessengerQueuePayload(raw: string): MessengerQueuePayload | null {
  try {
    const value = JSON.parse(raw) as Partial<MessengerQueuePayload>;
    if (
      (value.transport !== 'zapier' && value.transport !== 'zernio') ||
      typeof value.page_id !== 'string' ||
      !/^\d+$/.test(value.page_id) ||
      typeof value.psid !== 'string' ||
      !isValidMessengerPsid(value.psid) ||
      value.psid === value.page_id ||
      typeof value.text !== 'string' ||
      (!value.text.trim() && value.has_attachment !== true) ||
      typeof value.message_id !== 'string' ||
      !value.message_id ||
      value.message_id.length > 256 ||
      typeof value.timestamp !== 'number' ||
      !Number.isFinite(value.timestamp) ||
      value.timestamp <= 0 ||
      (value.transport === 'zernio' &&
        (typeof value.zernio_account_id !== 'string' ||
          !value.zernio_account_id ||
          typeof value.zernio_conversation_id !== 'string' ||
          !value.zernio_conversation_id))
    ) {
      return null;
    }
    const clean = (v: unknown) =>
      typeof v === 'string' && v.trim() ? v.trim().slice(0, 256) : undefined;
    return {
      transport: value.transport,
      page_id: value.page_id,
      psid: value.psid,
      text: value.text.slice(0, 10_000),
      message_id: value.message_id,
      timestamp: value.timestamp,
      attempts:
        typeof value.attempts === 'number' && Number.isFinite(value.attempts)
          ? Math.max(0, Math.floor(value.attempts))
          : 0,
      ...(value.has_attachment === true ? { has_attachment: true } : {}),
      ...(cleanDisplayName(value.sender_name)
        ? { sender_name: cleanDisplayName(value.sender_name) as string }
        : {}),
      ...(clean(value.zernio_account_id)
        ? { zernio_account_id: clean(value.zernio_account_id) }
        : {}),
      ...(clean(value.zernio_conversation_id)
        ? { zernio_conversation_id: clean(value.zernio_conversation_id) }
        : {}),
      ...(clean(value.zernio_profile_id)
        ? { zernio_profile_id: clean(value.zernio_profile_id) }
        : {}),
      ...(clean(value.zernio_event_id)
        ? { zernio_event_id: clean(value.zernio_event_id) }
        : {}),
    };
  } catch {
    return null;
  }
}

async function scrubMessengerQueuePayload(
  env: IntegrationEnv,
  tenantId: string,
  messageId: string,
): Promise<void> {
  const row = await env.DB.prepare(
    `SELECT json_extract(payload_json, '$.transport') AS transport,
            json_extract(payload_json, '$.has_attachment') AS has_attachment
       FROM webhook_events
      WHERE provider = 'meta_messenger' AND tenant_id = ?
        AND external_event_id = ?`,
  )
    .bind(tenantId, messageId)
    .first<{ transport: string | null; has_attachment: number | null }>()
    .catch(() => null);
  const transport = row?.transport === 'zernio' ? 'zernio' : 'zapier';
  await env.DB.prepare(
    `UPDATE webhook_events
        SET payload_json = ?
      WHERE provider = 'meta_messenger' AND tenant_id = ?
        AND external_event_id = ?
        AND status IN ('processed', 'ignored')
        AND json_extract(payload_json, '$.transport') IN ('zapier','zernio')`,
  )
    .bind(
      JSON.stringify({
        transport,
        kind: 'message',
        has_text: true,
        ...(row?.has_attachment === 1 ? { has_attachment: true } : {}),
      }),
      tenantId,
      messageId,
    )
    .run()
    .catch(() => undefined);
}

async function terminalizeMessengerQueueRow(
  env: IntegrationEnv,
  row: {
    tenant_id: string;
    external_event_id: string;
    status: string;
    created_at: string;
    payload_json?: string;
  },
  error: string,
): Promise<void> {
  let transport: BridgeTransport = 'zapier';
  try {
    const parsed = row.payload_json
      ? (JSON.parse(row.payload_json) as { transport?: unknown })
      : null;
    if (parsed?.transport === 'zernio') transport = 'zernio';
  } catch { /* resumen legado */ }
  await env.DB.prepare(
    `UPDATE webhook_events
        SET status = 'ignored', error = ?, processed_at = ?,
            payload_json = ?
      WHERE provider = 'meta_messenger' AND tenant_id = ?
        AND external_event_id = ? AND status = ? AND created_at = ?`,
  )
    .bind(
      error,
      nowIso(),
      JSON.stringify({ transport, kind: 'message', has_text: true }),
      row.tenant_id,
      row.external_event_id,
      row.status,
      row.created_at,
    )
    .run()
    .catch(() => undefined);
}

/* ------------------------------------------------------------------ */
/* Serialización por conversación (claim D1 existente)                 */
/*                                                                    */
/* Dos mensajes seguidos de la misma paciente pueden procesarse en    */
/* paralelo (dos waitUntil, o waitUntil + cron): la IA respondía      */
/* fuera de orden y con historial a medias. Sin migración nueva se   */
/* usa rate_limits como claim: INSERT OR IGNORE de una cubeta-lock    */
/* por tenant+PSID (hasheado, sin PSID en claro), robo CAS si el      */
/* lock quedó atorado >3 min (worker muerto) y DELETE CAS al soltar.  */
/* Si no se obtiene a tiempo, el evento NO se procesa desordenado:    */
/* queda failed con created_at atrasado para que el cron lo reclame   */
/* en la siguiente corrida, sin quemar intento. Un error de DB al     */
/* reclamar el lock no pierde el mensaje: se procesa sin lock (la     */
/* idempotencia por mid sigue protegiendo duplicados).                */
/* ------------------------------------------------------------------ */

const ZAPIER_CONV_LOCK_STALE_MS = 3 * 60 * 1000;

interface ConversationLock {
  bucketKey: string;
  token: string;
}

async function acquireConversationLock(
  env: IntegrationEnv,
  tenantId: string,
  psid: string,
  waitMs: number,
): Promise<ConversationLock | 'busy' | 'unlocked'> {
  let bucketKey: string;
  try {
    bucketKey = `zapier-conv-lock:${await sha256hex(`${tenantId}:${psid}`)}`;
  } catch {
    return 'unlocked';
  }
  const deadline = Date.now() + Math.max(0, waitMs);
  for (;;) {
    const token = nowIso();
    try {
      const inserted = await env.DB.prepare(
        `INSERT OR IGNORE INTO rate_limits
           (bucket_key, count, window_start, expires_at, updated_at)
         VALUES (?, 1, ?, ?, ?)`,
      )
        .bind(
          bucketKey,
          token,
          new Date(Date.now() + ZAPIER_CONV_LOCK_STALE_MS).toISOString(),
          token,
        )
        .run();
      if ((inserted.meta.changes ?? 0) > 0) return { bucketKey, token };
      const existing = await env.DB.prepare(
        'SELECT window_start FROM rate_limits WHERE bucket_key = ?',
      )
        .bind(bucketKey)
        .first<{ window_start: string }>();
      const startedMs = existing
        ? new Date(existing.window_start).getTime()
        : Number.NaN;
      if (
        existing &&
        (Number.isNaN(startedMs) ||
          Date.now() - startedMs > ZAPIER_CONV_LOCK_STALE_MS)
      ) {
        // Lock atorado (o corrupto): robo CAS sobre el window_start
        // exacto; solo un reclamante gana.
        const stolen = await env.DB.prepare(
          `UPDATE rate_limits
              SET window_start = ?, expires_at = ?, updated_at = ?
            WHERE bucket_key = ? AND window_start = ?`,
        )
          .bind(
            token,
            new Date(Date.now() + ZAPIER_CONV_LOCK_STALE_MS).toISOString(),
            token,
            bucketKey,
            existing.window_start,
          )
          .run();
        if ((stolen.meta.changes ?? 0) > 0) return { bucketKey, token };
      }
    } catch (err) {
      console.error(
        '[zapier] lock de conversación falló, se procesa sin lock:',
        safeErrorName(err),
      );
      return 'unlocked';
    }
    if (Date.now() >= deadline) return 'busy';
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
}

async function releaseConversationLock(
  env: IntegrationEnv,
  lock: ConversationLock | 'busy' | 'unlocked',
): Promise<void> {
  if (lock === 'busy' || lock === 'unlocked') return;
  await env.DB.prepare(
    'DELETE FROM rate_limits WHERE bucket_key = ? AND window_start = ?',
  )
    .bind(lock.bucketKey, lock.token)
    .run()
    .catch(() => undefined);
}

async function runMessengerQueuedEvent(
  env: IntegrationEnv,
  tenant: TenantRef,
  payload: MessengerQueuePayload,
  claimCreatedAt: string,
  // waitUntil espera a que termine el mensaje anterior del hilo; el
  // cron no espera (waitMs=0): difiere y sigue con el resto del lote.
  waitMs = 0,
): Promise<void> {
  if (!messengerPsidAllowed(env, payload.psid)) {
    // Candado PSID activado/cambiado con el evento ya encolado:
    // processEvent retornaría antes de reclamar/cerrar y la fila
    // quedaría received con PII, reintentada por el cron sin fin.
    await terminalizeMessengerQueueRow(
      env,
      {
        tenant_id: tenant.id,
        external_event_id: payload.message_id,
        status: 'received',
        created_at: claimCreatedAt,
      },
      'messenger_test_psid_lock',
    );
    return;
  }
  // Debounce/coalescencia 5-8s (INES_DEBOUNCE_MS en producción):
  // espera quiet period salvo emergencia; luego agrupa ráfaga.
  const debounceMs = Math.min(8000, Math.max(0, Number((env as unknown as Record<string,unknown>).INES_DEBOUNCE_MS ?? 0) || 0));
  if (waitMs > 0 && debounceMs > 0 && detectAssistantGuardrail(payload.text) !== 'emergency') {
    await new Promise((r) => setTimeout(r, debounceMs));
    const rowNow = await env.DB.prepare(`SELECT status FROM webhook_events WHERE provider='meta_messenger' AND tenant_id=? AND external_event_id=?`).bind(tenant.id, payload.message_id).first<{status:string}>().catch(()=>null);
    if (rowNow && rowNow.status !== 'received') return; // ya coalescido por otro
  }
  const lock = await acquireConversationLock(
    env,
    tenant.id,
    payload.psid,
    waitMs,
  );
  if (lock === 'busy') {
    // Otro mensaje del mismo hilo se está procesando: no responder
    // fuera de orden. Queda failed reclamable ya (created_at atrasado
    // más allá del stale) y sin quemar intento; el cron lo procesa
    // cuando el hilo se libere. CAS con nuestro claim.
    await env.DB.prepare(
      `UPDATE webhook_events
          SET status = 'failed', error = ?,
              processed_at = NULL, payload_json = ?, created_at = ?
        WHERE provider = 'meta_messenger' AND tenant_id = ?
          AND external_event_id = ? AND status = 'received'
          AND created_at = ?`,
    )
      .bind(
        payload.transport === 'zernio'
          ? 'zernio_conversation_busy'
          : 'zapier_conversation_busy',
        JSON.stringify({
          ...payload,
          attempts: Math.max(0, payload.attempts - 1),
        }),
        new Date(Date.now() - ZAPIER_STALE_MS - 60_000).toISOString(),
        tenant.id,
        payload.message_id,
        claimCreatedAt,
      )
      .run()
      .catch(() => undefined);
    return;
  }
  let coalesced: { external_event_id: string; created_at: string; status: string; payload_json: string }[] = [];
  let effectivePayload = payload;
  try {
    // Captura 2026-12-17 20:30: los hermanos de la ráfaga pasaban el
    // chequeo previo, esperaban el lock y, al liberarse, procesaban
    // otra vez aunque ya estaban coalesced_into_batch. Relectura
    // DESPUÉS del lock: si otro turno ya nos absorbió/cerró, salir.
    const ownRow = await env.DB.prepare(
      `SELECT status, created_at FROM webhook_events
        WHERE provider='meta_messenger' AND tenant_id=? AND external_event_id=?`,
    ).bind(tenant.id, payload.message_id)
      .first<{ status: string; created_at: string }>().catch(() => null);
    if (ownRow && (ownRow.status !== 'received' || ownRow.created_at !== claimCreatedAt)) {
      return;
    }
    if (debounceMs > 0) {
      const { results } = await env.DB.prepare(
        `SELECT external_event_id, created_at, status, payload_json FROM webhook_events
          WHERE provider='meta_messenger' AND tenant_id=? AND status='received'
            AND external_event_id != ? ORDER BY created_at ASC LIMIT 50`,
      ).bind(tenant.id, payload.message_id).all<{external_event_id:string;created_at:string;status:string;payload_json:string}>().catch(()=>({results:[] as never[]}));
      const claimMs = new Date(claimCreatedAt).getTime();
      const siblings = results.map(r=>({row:r,p:parseMessengerQueuePayload(r.payload_json)}))
        .filter(x=>x.p && x.p.psid===payload.psid && x.p.transport===payload.transport)
        // Solo la ráfaga cercana al debounce; un received viejo/atorado
        // no se pega a un mensaje nuevo sin relación.
        .filter(x=>Number.isNaN(claimMs) || Math.abs(new Date(x.row.created_at).getTime() - claimMs) <= debounceMs + 2000);
      if (siblings.length) {
        coalesced = siblings.map(x=>x.row);
        const ordered = [
          { text: payload.text, created_at: claimCreatedAt },
          ...siblings.map(x=>({ text: x.p!.text, created_at: x.row.created_at })),
        ].sort((a,b)=>a.created_at.localeCompare(b.created_at));
        const texts = ordered.map(x=>x.text).filter(Boolean);
        effectivePayload = { ...payload, text: texts.join('\n'), has_attachment: payload.has_attachment || siblings.some(x=>x.p!.has_attachment) || undefined, timestamp: Math.max(payload.timestamp, ...siblings.map(x=>x.p!.timestamp)) };
      }
    }
    await processEvent(
      env,
      tenant,
      {
        sender: { id: effectivePayload.psid, name: effectivePayload.sender_name },
        recipient: { id: effectivePayload.page_id },
        timestamp: effectivePayload.timestamp,
        message: {
          mid: effectivePayload.message_id,
          text: effectivePayload.text || undefined,
          ...(effectivePayload.has_attachment ? { attachments: [{ type: 'file' }] } : {}),
        },
      },
      payload.page_id,
      {
        transport: payload.transport,
        preclaimedClaimCreatedAt: claimCreatedAt,
        zernioAccountId: payload.zernio_account_id,
        zernioConversationId: payload.zernio_conversation_id,
      },
    );
    for (const row of coalesced) {
      await terminalizeMessengerQueueRow(env, { tenant_id: tenant.id, external_event_id: row.external_event_id, status: row.status, created_at: row.created_at, payload_json: row.payload_json }, 'coalesced_into_batch');
      await scrubMessengerQueuePayload(env, tenant.id, row.external_event_id);
    }
    // processEvent puede retornar sin cerrar en validaciones tempranas
    // (forma/timestamp/candado). Con reclamo previo eso dejaba la fila
    // received con PII y el cron la reintentaba para siempre: si sigue
    // received con nuestro claim, es un ignorado terminal.
    await terminalizeMessengerQueueRow(
      env,
      {
        tenant_id: tenant.id,
        external_event_id: payload.message_id,
        status: 'received',
        created_at: claimCreatedAt,
      },
      'messenger_event_ignored',
    );
  } catch (err) {
    // processEvent ya marcó failed (CAS) si alcanzó a reclamar; el cron
    // lo reintenta hasta ZAPIER_MAX_ATTEMPTS. Sin PII en el log.
    console.error('[messenger-bridge] procesar encolado falló:', safeErrorName(err));
  } finally {
    await releaseConversationLock(env, lock);
    await scrubMessengerQueuePayload(env, tenant.id, payload.message_id);
  }
}

async function enqueueMessengerEvent(
  env: IntegrationEnv,
  tenant: TenantRef,
  payload: MessengerQueuePayload,
): Promise<
  | { status: 'queued' | 'reclaimed'; claimCreatedAt: string }
  | { status: 'duplicate' }
> {
  const claimCreatedAt = nowIso();
  const inserted = await env.DB.prepare(
    `INSERT OR IGNORE INTO webhook_events
       (id, tenant_id, provider, external_event_id, event_type, payload_json, status, created_at)
     VALUES (?, ?, 'meta_messenger', ?, ?, ?, 'received', ?)`,
  )
    .bind(
      newId(),
      tenant.id,
      payload.message_id,
      `${payload.transport}_message`,
      JSON.stringify(payload),
      claimCreatedAt,
    )
    .run();
  if ((inserted.meta.changes ?? 0) > 0) {
    return { status: 'queued', claimCreatedAt };
  }

  const existing = await env.DB.prepare(
    `SELECT tenant_id, status, created_at, payload_json FROM webhook_events
      WHERE provider = 'meta_messenger' AND external_event_id = ?`,
  )
    .bind(payload.message_id)
    .first<{
      tenant_id: string;
      status: string;
      created_at: string;
      payload_json: string;
    }>();
  if (!existing || existing.tenant_id !== tenant.id) {
    return { status: 'duplicate' };
  }
  const createdMs = new Date(existing.created_at).getTime();
  const reclaimable =
    existing.status === 'failed' ||
    (existing.status === 'received' &&
      !Number.isNaN(createdMs) &&
      Date.now() - createdMs > ZAPIER_STALE_MS);
  if (!reclaimable) return { status: 'duplicate' };

  const previous = parseMessengerQueuePayload(existing.payload_json);
  const nextPayload: MessengerQueuePayload = {
    ...payload,
    attempts: (previous?.attempts ?? payload.attempts) + 1,
  };
  if (nextPayload.attempts > ZAPIER_MAX_ATTEMPTS) {
    return { status: 'duplicate' };
  }
  const reclaimed = await env.DB.prepare(
    `UPDATE webhook_events
        SET status = 'received', error = NULL, processed_at = NULL,
            event_type = ?, payload_json = ?, created_at = ?
      WHERE provider = 'meta_messenger' AND external_event_id = ?
        AND tenant_id = ? AND status = ? AND created_at = ?`,
  )
    .bind(
      `${payload.transport}_message`,
      JSON.stringify(nextPayload),
      claimCreatedAt,
      payload.message_id,
      tenant.id,
      existing.status,
      existing.created_at,
    )
    .run();
  if ((reclaimed.meta.changes ?? 0) === 0) return { status: 'duplicate' };
  return { status: 'reclaimed', claimCreatedAt };
}

/**
 * Reintentos del cron: (1) entrantes Zapier failed/atascados y
 * (2) respuestas ya generadas cuyo Catch Hook falló/no estaba
 * configurado. En (2) NO se vuelve a correr la IA ni sus tools: se
 * reenvía el texto ya guardado, así un reintento no duplica la cita.
 */
export async function processMessengerQueue(
  env: IntegrationEnv,
  limit = 10,
): Promise<{ inbound: number; outbound: number }> {
  const cap = Math.max(1, Math.min(25, Math.floor(limit) || 10));
  let inbound = 0;
  let outbound = 0;

  const staleBefore = new Date(Date.now() - ZAPIER_STALE_MS).toISOString();
  const { results: queued } = await env.DB.prepare(
    `SELECT tenant_id, external_event_id, status, created_at, payload_json
       FROM webhook_events
      WHERE provider = 'meta_messenger'
        AND json_extract(payload_json, '$.transport') IN ('zapier','zernio')
        AND (status = 'failed' OR (status = 'received' AND created_at < ?))
      ORDER BY created_at ASC
      LIMIT ?`,
  )
    .bind(staleBefore, cap)
    .all<{
      tenant_id: string;
      external_event_id: string;
      status: string;
      created_at: string;
      payload_json: string;
    }>();

  for (const row of queued) {
    const payload = parseMessengerQueuePayload(row.payload_json);
    if (!payload || payload.attempts >= ZAPIER_MAX_ATTEMPTS) {
      await terminalizeMessengerQueueRow(
        env,
        row,
        !payload ? 'messenger_payload_invalid' : 'messenger_max_attempts',
      );
      continue;
    }
    if (!messengerPsidAllowed(env, payload.psid)) {
      await terminalizeMessengerQueueRow(env, row, 'messenger_test_psid_lock');
      continue;
    }
    const tenant = await env.DB.prepare(
      'SELECT id, slug, name FROM tenants WHERE id = ?',
    )
      .bind(row.tenant_id)
      .first<TenantRef>();
    if (!tenant) {
      await terminalizeMessengerQueueRow(env, row, 'messenger_tenant_missing');
      continue;
    }
    const claimCreatedAt = nowIso();
    const nextPayload = { ...payload, attempts: payload.attempts + 1 };
    const claimed = await env.DB.prepare(
      `UPDATE webhook_events
          SET status = 'received', error = NULL, processed_at = NULL,
              payload_json = ?, created_at = ?
        WHERE provider = 'meta_messenger' AND external_event_id = ?
          AND tenant_id = ? AND status = ? AND created_at = ?`,
    )
      .bind(
        JSON.stringify(nextPayload),
        claimCreatedAt,
        row.external_event_id,
        row.tenant_id,
        row.status,
        row.created_at,
      )
      .run();
    if ((claimed.meta.changes ?? 0) === 0) continue;
    inbound += 1;
    await runMessengerQueuedEvent(env, tenant, nextPayload, claimCreatedAt);
  }

  const { results: replies } = await env.DB.prepare(
    `SELECT m.id, m.tenant_id, m.conversation_id, m.body, m.metadata_json, m.sender_type,
            m.created_at, c.external_id AS psid, c.status AS conversation_status,
            c.ai_enabled, c.ai_paused,
            EXISTS (
              SELECT 1 FROM messages h
               WHERE h.tenant_id = m.tenant_id
                 AND h.conversation_id = m.conversation_id
                 AND h.direction = 'outbound'
                 AND h.sender_type = 'human'
                 AND h.id != m.id
                 AND h.created_at > m.created_at
            ) AS human_replied_after
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
      WHERE m.direction = 'outbound'
        AND m.status = 'failed'
        AND json_extract(m.metadata_json, '$.transport') IN ('zapier','zernio')
        AND json_extract(m.metadata_json, '$.send_status') IN ('failed', 'not_configured')
      ORDER BY m.created_at ASC
      LIMIT ?`,
  )
    .bind(cap)
    .all<{
      id: string;
      tenant_id: string;
      conversation_id: string;
      body: string;
      metadata_json: string;
      sender_type: string | null;
      created_at: string;
      psid: string | null;
      conversation_status: string | null;
      ai_enabled: number | null;
      ai_paused: number | null;
      human_replied_after: number | null;
    }>();

  // Cierre terminal visible del reintento saliente (CAS por metadata):
  // send_status sale de ('failed','not_configured') para que el cron no
  // lo vuelva a tomar, delivery='failed' para que la UI no lo pinte
  // como cola de prueba ni enviado, y detail dice el motivo exacto.
  const terminalizeReply = async (
    row: (typeof replies)[number],
    metadata: Record<string, unknown>,
    sendStatus: 'dead_letter' | 'cancelled',
    detail: string,
  ): Promise<void> => {
    await env.DB.prepare(
      `UPDATE messages SET metadata_json = ?
        WHERE id = ? AND tenant_id = ? AND status = 'failed'
          AND metadata_json = ?`,
    )
      .bind(
        JSON.stringify({
          ...metadata,
          transport:
            metadata.transport === 'zernio' ? 'zernio' : 'zapier',
          send_status: sendStatus,
          delivery: 'failed',
          detail,
          transport_claim_at: null,
          zapier_claim_at: null,
        }),
        row.id,
        row.tenant_id,
        row.metadata_json,
      )
      .run()
      .catch(() => undefined);
  };

  for (const row of replies) {
    let metadata: Record<string, unknown>;
    try {
      const parsed = JSON.parse(row.metadata_json) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('metadata no objeto');
      }
      metadata = parsed as Record<string, unknown>;
    } catch {
      // Metadata corrupta: DLQ terminal para que no bloquee el lote
      // del cron en cada corrida (la fila sigue visible como failed).
      await terminalizeReply(
        row,
        { transport_attempts: ZAPIER_MAX_ATTEMPTS, zapier_attempts: ZAPIER_MAX_ATTEMPTS },
        'dead_letter',
        'dead_letter: metadata de reintento Messenger inválida; no se reenvió ni se reintentará.',
      );
      continue;
    }
    const attemptValues = [metadata.transport_attempts, metadata.zapier_attempts]
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      .map((v) => Math.floor(v));
    const attempts = attemptValues.length ? Math.max(...attemptValues) : 0;
    const replyTransport: BridgeTransport =
      metadata.transport === 'zernio' ? 'zernio' : 'zapier';
    if (attempts >= ZAPIER_MAX_ATTEMPTS || !row.psid) {
      await terminalizeReply(
        row,
        { ...metadata, transport_attempts: ZAPIER_MAX_ATTEMPTS, zapier_attempts: ZAPIER_MAX_ATTEMPTS },
        'dead_letter',
        !row.psid
          ? 'dead_letter: sin PSID vinculado en la conversación; no se reenvió ni se reintentará.'
          : `dead_letter: intentos Messenger agotados (${attempts}/${ZAPIER_MAX_ATTEMPTS}); no se reintentará.`,
      );
      continue;
    }
    // El reintento respeta el estado ACTUAL de la conversación, no el
    // de cuando se generó la respuesta:
    // - cerrada: nada sale, ni siquiera una respuesta manual vieja;
    // - pausa/toma humana o IA apagada: una respuesta automática
    //   (ai/system) ya no interrumpe a la persona que lleva el hilo,
    //   y si una persona ya respondió después, la automática quedó
    //   obsoleta. La respuesta manual (human) sí sale con pausa: la
    //   escribió la propia persona. El mensaje seguro de guardrail
    //   sale siempre (su escalación pausó la conversación).
    const isHumanReply = row.sender_type === 'human';
    const isGuardrailReply =
      metadata.guardrail === 'emergency' ||
      metadata.guardrail === 'clinical' ||
      // Filas anteriores a metadata.guardrail: el texto seguro exacto.
      row.body === EMERGENCY_MESSAGE ||
      row.body === CLINICAL_MESSAGE;
    if (row.conversation_status === 'closed') {
      await terminalizeReply(
        row,
        metadata,
        'cancelled',
        'Reintento cancelado: la conversación está cerrada; no se envió.',
      );
      continue;
    }
    if (!isHumanReply && !isGuardrailReply && row.ai_paused === 1) {
      await terminalizeReply(
        row,
        metadata,
        'cancelled',
        'Reintento cancelado: una persona tomó la conversación (IA pausada); la respuesta automática ya no se envió.',
      );
      continue;
    }
    if (!isHumanReply && !isGuardrailReply && row.human_replied_after === 1) {
      await terminalizeReply(
        row,
        metadata,
        'cancelled',
        'Reintento cancelado: una persona ya respondió después en este hilo; la respuesta automática quedó obsoleta y no se envió.',
      );
      continue;
    }
    if (row.sender_type === 'ai' && row.ai_enabled === 0) {
      await terminalizeReply(
        row,
        metadata,
        'cancelled',
        'Reintento cancelado: la IA está apagada en esta conversación; la respuesta automática ya no se envió.',
      );
      continue;
    }
    const claimRaw =
      typeof metadata.transport_claim_at === 'string'
        ? metadata.transport_claim_at
        : metadata.zapier_claim_at;
    const claimAt =
      typeof claimRaw === 'string' ? new Date(claimRaw).getTime() : NaN;
    if (!Number.isNaN(claimAt) && Date.now() - claimAt <= ZAPIER_STALE_MS) {
      continue;
    }
    const claimedMetadata = {
      ...metadata,
      transport: replyTransport,
      transport_attempts: attempts + 1,
      zapier_attempts: attempts + 1,
      transport_claim_at: nowIso(),
      zapier_claim_at: nowIso(),
    };
    const claimed = await env.DB.prepare(
      `UPDATE messages SET metadata_json = ?
        WHERE id = ? AND tenant_id = ? AND status = 'failed'
          AND metadata_json = ?`,
    )
      .bind(JSON.stringify(claimedMetadata), row.id, row.tenant_id, row.metadata_json)
      .run();
    if ((claimed.meta.changes ?? 0) === 0) continue;

    const sent = await sendMessengerViaTransport(env, {
      tenantId: row.tenant_id,
      transport: replyTransport,
      psid: row.psid,
      text: row.body,
      pageId:
        typeof metadata.page_id === 'string' ? metadata.page_id : undefined,
      messageId:
        typeof metadata.webhook_event_key === 'string'
          ? metadata.webhook_event_key
          : row.id,
      idempotencyKey:
        typeof metadata.webhook_event_key === 'string'
          ? metadata.webhook_event_key
          : row.id,
      lastInboundAt:
        typeof metadata.inbound_at === 'string' ? metadata.inbound_at : null,
      zernioAccountId:
        typeof metadata.zernio_account_id === 'string'
          ? metadata.zernio_account_id
          : undefined,
      zernioConversationId:
        typeof metadata.zernio_conversation_id === 'string'
          ? metadata.zernio_conversation_id
          : undefined,
    });
    // Si este intento agotó el tope y sigue fallando, queda DLQ ya,
    // sin esperar otra corrida del cron para terminalizarlo.
    const exhausted =
      sent.status !== 'sent' &&
      sent.status !== 'test_logged' &&
      // not_configured no quema intentos: si el puente se termina de
      // configurar dentro de la ventana de 24 h, el reintento sale;
      // fuera de ventana, skipped_window lo terminaliza solo.
      sent.status !== 'not_configured' &&
      attempts + 1 >= ZAPIER_MAX_ATTEMPTS;
    const nextMetadata = {
      ...claimedMetadata,
      transport_attempts:
        sent.status === 'not_configured' ? attempts : attempts + 1,
      zapier_attempts:
        sent.status === 'not_configured' ? attempts : attempts + 1,
      send_status: exhausted ? 'dead_letter' : sent.status,
      delivery:
        sent.status === 'sent'
          ? replyTransport === 'zernio'
            ? 'accepted_by_zernio'
            : 'accepted_by_zapier'
          : sent.status === 'test_logged'
            ? 'queued_test'
            : 'failed',
      detail: exhausted
        ? `dead_letter: intentos Messenger agotados (${attempts + 1}/${ZAPIER_MAX_ATTEMPTS}); no se reintentará. Último error: ${sent.detail}`
        : sent.detail,
      transport_claim_at: null,
      zapier_claim_at: null,
    };
    const updated = await env.DB.prepare(
      `UPDATE messages
          SET status = ?, external_message_id = ?, metadata_json = ?
        WHERE id = ? AND tenant_id = ?`,
    )
      .bind(
        sent.status === 'sent' ? 'sent' : 'failed',
        sent.providerMessageId ?? null,
        JSON.stringify(nextMetadata),
        row.id,
        row.tenant_id,
      )
      .run()
      .catch(() => null);
    // Cola humana: si el reintento de una respuesta HUMANA por fin sale,
    // la paciente ya fue atendida y el pendiente se limpia igual que en
    // el reply del panel (antes quedaba 'pending' esperando persona
    // aunque la respuesta ya había llegado). Solo con el mensaje ya
    // marcado 'sent' en DB y si la paciente no escribió de nuevo después
    // de esa respuesta: ese entrante nuevo sí sigue esperando persona.
    // Inés queda pausada (la persona lleva el hilo hasta devolverla).
    if (
      sent.status === 'sent' && isHumanReply
      && (updated?.meta.changes ?? 0) > 0
    ) {
      await env.DB.prepare(
        `UPDATE conversations
            SET status = 'open', ai_paused = 1, updated_at = ?
          WHERE tenant_id = ? AND id = ? AND status = 'pending'
            AND NOT EXISTS (
              SELECT 1 FROM messages m
               WHERE m.tenant_id = conversations.tenant_id
                 AND m.conversation_id = conversations.id
                 AND m.direction = 'inbound' AND m.created_at > ?)`,
      )
        .bind(nowIso(), row.tenant_id, row.conversation_id, row.created_at)
        .run()
        .catch(() => undefined);
    }
    outbound += 1;
  }

  return { inbound, outbound };
}

/** Alias legado: el cron y las pruebas históricas lo importan así. */
export const processZapierMessengerQueue = processMessengerQueue;

function zapierField(
  payload: Record<string, unknown>,
  aliases: readonly string[],
): unknown {
  for (const alias of aliases) {
    const value = payload[alias];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function zapierString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  }
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return String(value);
  }
  return undefined;
}

function zapierTimestamp(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // Zapier/Meta pueden mandar segundos o milisegundos.
    return value < 10_000_000_000 ? Math.floor(value * 1000) : Math.floor(value);
  }
  if (typeof value === 'string' && value.trim()) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) {
      return numeric < 10_000_000_000
        ? Math.floor(numeric * 1000)
        : Math.floor(numeric);
    }
    const parsed = new Date(value).getTime();
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

function zapierTruthy(value: unknown): boolean {
  return (
    value === true ||
    value === 1 ||
    (typeof value === 'string' &&
      ['true', '1', 'yes', 'si', 'sí'].includes(value.trim().toLowerCase()))
  );
}

// Rate limits del puente (cubetas D1 hasheadas, ver lib/ratelimit):
// por IP antes de validar el secreto (frena adivinación/DoS barato) y
// por página+PSID tras validar el payload (un loop de Zapier o una
// ráfaga de una paciente no quema DeepSeek sin tope). Generosos para
// una clínica: 600/min por IP (Zapier comparte egress) y 20/min por
// paciente, muy por encima de una conversación humana.
const ZAPIER_IP_RATE_LIMIT = 600;
const ZAPIER_PSID_RATE_LIMIT = 20;
const ZAPIER_RATE_WINDOW_SECONDS = 60;

// Puente anterior retirado el 2026-12-17 por decisión de Pandito:
// el endpoint ya no acepta entrantes (410) y ningún tenant puede
// reactivarlo por settings (ver messenger-transport.ts). Se conserva
// la ruta solo para responder honesto a un Zap viejo que siga vivo.
webhooksRouter.post('/zapier/messenger', async (c) =>
  c.json(
    { error: 'Puente retirado; ya no recibe mensajes.', code: 'bridge_retired' },
    410,
  ),
);

/* ------------------------------------------------------------------ */
/* Puente Zernio: sombra por defecto, piloto activo por tenant        */
/*                                                                    */
/* Webhook v1 firmado (X-Zernio-Signature HMAC-SHA256 del cuerpo      */
/* crudo). Sin settings messenger-provider, o con shadow:['zernio'],  */
/* solo registra metadatos redactados y replied:false. Con           */
/* active:'zernio' encola en la misma cola durable D1 y              */
/* processEvent responde por Zernio. Dedupe cruzado                  */
/* por mid de Meta (platformMessageId) cuando Zernio lo expone.      */
/* ------------------------------------------------------------------ */

const ZERNIO_MAX_BODY_BYTES = 256 * 1024;
const ZERNIO_ATTACHMENT_TYPES = new Set([
  'image', 'video', 'audio', 'file', 'sticker', 'share', 'location',
  'template', 'fallback', 'unknown',
]);

function zernioObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function zernioId(value: unknown): string | undefined {
  const text = zapierString(value);
  return text ? text.slice(0, 256) : undefined;
}

webhooksRouter.post('/zernio/messenger', async (c) => {
  const ipRate = await checkRateLimit(
    c.env.DB,
    `zernio-webhook-ip:${clientIp(c.req.raw)}`,
    ZAPIER_IP_RATE_LIMIT,
    ZAPIER_RATE_WINDOW_SECONDS,
  );
  if (!ipRate.allowed) {
    return c.json(
      { error: 'Demasiadas peticiones; reintenta en un momento.', code: 'rate_limited' },
      429,
      { 'Retry-After': String(ipRate.retryAfterSeconds) },
    );
  }
  const declared = c.req.header('content-length')?.trim();
  if (
    declared !== undefined &&
    /^\d+$/.test(declared) &&
    Number(declared) > ZERNIO_MAX_BODY_BYTES
  ) {
    return c.json({ error: 'Cuerpo demasiado grande.', code: 'body_too_large' }, 413);
  }
  const expectedSecret = zernioWebhookSecret(c.env);
  if (!expectedSecret) {
    return c.json(
      {
        error: 'Puente Zernio no configurado; falta ZERNIO_WEBHOOK_SECRET válido.',
        code: 'zernio_not_configured',
      },
      503,
    );
  }
  const rawBytes = await readBodyWithCap(c.req.raw);
  if (rawBytes === null || rawBytes.byteLength > ZERNIO_MAX_BODY_BYTES) {
    return c.json({ error: 'Cuerpo demasiado grande.', code: 'body_too_large' }, 413);
  }
  const signatureOk = await verifyZernioSignature(
    rawBytes,
    {
      'x-zernio-signature': c.req.header('x-zernio-signature'),
      'x-late-signature': c.req.header('x-late-signature'),
      'x-zernio-event': c.req.header('x-zernio-event'),
      'x-zernio-event-id': c.req.header('x-zernio-event-id'),
      'webhook-id': c.req.header('webhook-id'),
      'webhook-timestamp': c.req.header('webhook-timestamp'),
      'webhook-signature': c.req.header('webhook-signature'),
    },
    expectedSecret,
  );
  if (!signatureOk) {
    return c.json({ error: 'Firma inválida.', code: 'invalid_signature' }, 401);
  }
  let payload: Record<string, unknown>;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as unknown;
    const obj = zernioObject(parsed);
    if (!obj) throw new Error('payload no objeto');
    payload = obj;
  } catch {
    return c.json({ error: 'JSON inválido.', code: 'invalid_json' }, 400);
  }

  const eventName =
    zapierString(payload.event) ?? zapierString(payload.type) ??
    c.req.header('x-zernio-event')?.trim() ?? '';
  const eventId =
    zernioId(payload.id) ??
    zernioId(c.req.header('x-zernio-event-id') ?? undefined) ??
    `evt-${await sha256hex(new TextDecoder().decode(rawBytes))}`;
  if (eventName === 'webhook.test' || payload.test === true) {
    return c.json({ ok: true, test: true, replied: false }, 202);
  }
  const data = zernioObject(payload.data) ?? {};
  const object = zernioObject(data.object) ?? {};
  const account = zernioObject(payload.account) ?? zernioObject(data.account) ?? zernioObject(object.account) ?? {};
  const message = zernioObject(payload.message) ?? (Object.keys(object).length ? object : {});
  const conversation = zernioObject(payload.conversation) ?? zernioObject(data.conversation) ?? {};
  const metadata = zernioObject(payload.metadata) ?? zernioObject(data.metadata) ?? zernioObject(message.metadata) ?? {};
  const sender = zernioObject(message.sender) ?? {};
  const pageId = zapierString(account.pageId) ?? zapierString(payload.pageId) ?? zapierString(data.pageId) ?? zapierString(message.pageId) ?? zapierString(account.platformAccountId);
  const accountId =
    zernioId(account.accountId) ?? zernioId(account.id) ??
    zernioId(payload.accountId) ?? zernioId(data.accountId) ?? zernioId(message.accountId);
  const profileId =
    zernioId(account.profileId) ?? zernioId(payload.profileId) ?? zernioId(data.profileId) ?? zernioId(message.profileId);
  const conversationId =
    zernioId(message.conversationId) ?? zernioId(conversation.id) ??
    zernioId(payload.conversationId) ?? zernioId(data.conversationId);
  const recipient = zernioObject(message.recipient) ?? zernioObject(data.recipient) ?? {};
  const psidCandidates = [
    zapierString(conversation.platformConversationId),
    zapierString(conversation.participantId),
    zapierString(recipient.id),
    zapierString(message.recipientId),
    zapierString(data.recipientId),
    zapierString(sender.id),
    zapierString(message.senderId),
    zapierString(message.from),
    zapierString(data.senderId),
  ];
  const psid = psidCandidates.find((v) => v && v !== pageId);

  // Desconexión de cuenta: queda registrada sin PII para alerta/panel;
  // nunca responde ni toca conversaciones.
  if (eventName === 'account.disconnected' || eventName === 'account.connected') {
    if (pageId && /^\d+$/.test(pageId)) {
      const tenant = await resolveTenant(c.env, pageId).catch(() => null);
      if (tenant) {
        const now = nowIso();
        await c.env.DB.prepare(
          `INSERT OR IGNORE INTO webhook_events
             (id, tenant_id, provider, external_event_id, event_type, payload_json, status, processed_at, created_at)
           VALUES (?, ?, 'meta_messenger', ?, ?, ?, 'ignored', ?, ?)`,
        )
          .bind(
            newId(), tenant.id,
            `zernio-${eventName}:${await zernioHmacHex(expectedSecret, eventId)}`,
            `zernio_${eventName.replace('.', '_')}`,
            JSON.stringify({
              transport: 'zernio', mode: 'account_event', page_id: pageId,
              account_present: Boolean(accountId), replied: false,
            }),
            now, now,
          )
          .run()
          .catch(() => undefined);
      }
    }
    return c.json({ ok: true, ignored: eventName, replied: false }, 202);
  }
  const platform =
    zapierString(message.platform) ?? zapierString(account.platform);
  const direction = zapierString(message.direction)?.toLowerCase();
  // Humano externo también cuando el evento llega como
  // message.received pero el origen es la Página (Business Suite /
  // Page Inbox, Lucy 2026-12-17: Pandito intervino y el evento no se
  // reconoció, Inés siguió contestando). Solo variantes con
  // evidencia en este repo: sender = page_id (eco Meta, la página
  // nunca es la paciente), is_echo/from_page/is_page_message y
  // sender_type page/human (puentes Zapier/Pabbly). Sin inventar
  // payload: fromMe/authorType no tienen evidencia aquí y no se usan.
  const senderIdValue =
    zapierString(sender.id) ?? zapierString(message.senderId) ??
    zapierString(message.from);
  const senderTypeValue = zapierString(
    message.sender_type ?? message.senderType ??
      payload.sender_type ?? payload.senderType,
  )?.toLowerCase();
  const fromPageFlag = zapierTruthy(
    message.is_echo ?? message.isEcho ?? message.from_page ??
      message.fromPage ?? message.is_page_message ??
      payload.is_echo ?? payload.isEcho ?? payload.from_page,
  );
  const pageOrigin =
    Boolean(pageId && senderIdValue === pageId) ||
    fromPageFlag ||
    senderTypeValue === 'page' ||
    senderTypeValue === 'human';
  const externalHumanEvent =
    eventName === 'message.sent' ||
    direction === 'outgoing' || direction === 'outbound' || direction === 'sent' ||
    pageOrigin;
  if (eventName !== 'message.received' && !externalHumanEvent) {
    return c.json({ ok: true, ignored: eventName || 'unknown_event', replied: false }, 202);
  }
  if (
    (platform && platform.toLowerCase() !== 'facebook') ||
    (direction && !['incoming', 'inbound', 'outgoing', 'outbound', 'sent'].includes(direction))
  ) {
    return c.json(
      { ok: true, ignored: 'platform_or_direction', replied: false },
      202,
    );
  }

  const textRaw =
    zapierString(message.text) ?? zapierString(message.body) ?? zapierString(message.content) ??
    zapierString(payload.text);
  const text = textRaw?.slice(0, 10_000);
  const attachments = Array.isArray(message.attachments)
    ? message.attachments.slice(0, 20)
    : [];
  const attachmentTypes = [
    ...new Set(
      attachments.map((a) => {
        const type = zernioObject(a)?.type;
        return typeof type === 'string' &&
          ZERNIO_ATTACHMENT_TYPES.has(type.toLowerCase())
          ? type.toLowerCase()
          : 'unknown';
      }),
    ),
  ];
  const standby = metadata.standby === true;
  if (
    !pageId || !/^\d+$/.test(pageId) || !accountId || !conversationId ||
    !psid || !isValidMessengerPsid(psid) || psid === pageId ||
    (!text && attachments.length === 0)
  ) {
    console.warn('[zernio] evento firmado inválido ignorado.');
    return c.json(
      { ok: true, ignored: 'invalid_payload', replied: false },
      202,
    );
  }
  const psidRate = await checkRateLimit(
    c.env.DB,
    `zernio-webhook-psid:${pageId}:${psid}`,
    ZAPIER_PSID_RATE_LIMIT,
    ZAPIER_RATE_WINDOW_SECONDS,
  );
  if (!psidRate.allowed) {
    return c.json(
      { error: 'Demasiados mensajes seguidos de esta conversación; reintenta en un momento.', code: 'rate_limited' },
      429,
      { 'Retry-After': String(psidRate.retryAfterSeconds) },
    );
  }
  const timestamp =
    zapierTimestamp(message.createdAt ?? message.timestamp ?? payload.timestamp ?? payload.createdAt);
  if (timestamp === undefined || timestamp > Date.now() + 10 * 60 * 1000) {
    console.warn('[zernio] evento firmado con timestamp inválido ignorado.');
    return c.json(
      { ok: true, ignored: 'invalid_timestamp', replied: false },
      202,
    );
  }
  const tenant = await resolveTenant(c.env, pageId);
  if (!tenant) {
    console.warn('[zernio] página sin tenant; evento ignorado.');
    return c.json(
      { ok: true, ignored: 'page_not_configured', replied: false },
      202,
    );
  }
  // Aislamiento multi-tenant: si el profile trae externalId, debe ser
  // este consultorio (slug o id). Otro valor = evento de otro tenant.
  const profiles = Array.isArray(payload.profiles) ? payload.profiles : Array.isArray(data.profiles) ? data.profiles : [];
  const externalIds = profiles
    .map((item) => zapierString(zernioObject(item)?.externalId))
    .filter((value): value is string => Boolean(value));
  if (
    externalIds.length > 0 &&
    !externalIds.includes(tenant.slug) &&
    !externalIds.includes(tenant.id)
  ) {
    console.warn('[zernio] profile de otro consultorio; evento ignorado.');
    return c.json(
      { ok: true, ignored: 'tenant_mismatch', replied: false },
      202,
    );
  }

  const platformMessageId =
    zernioId(message.platformMessageId) ?? zernioId(message.mid) ?? (payload.apiVersion === 2 || payload.payloadVersion === 2 ? zernioId(message.id) : undefined);
  const messageId = platformMessageId ?? `zernio-${eventId}`.slice(0, 256);
  const provider = await loadMessengerProvider(c.env, tenant.id, psid);
  if (
    (provider.zernioAccountId && provider.zernioAccountId !== accountId) ||
    (provider.zernioProfileId && provider.zernioProfileId !== profileId)
  ) {
    console.warn('[zernio] cuenta/profile fuera del candado; evento ignorado.');
    return c.json(
      { ok: true, ignored: 'account_mismatch', replied: false },
      202,
    );
  }
  const active = provider.active === 'zernio' && !standby;
  const shadow =
    !active &&
    (!provider.explicit || provider.shadow.includes('zernio') || standby);

  // Mapeo para responder/recordatorios tras el corte. En sombra se
  // guarda igual (solo IDs de transporte); si la tabla aún no migró,
  // sombra no rompe el transporte real.
  await upsertProviderIdentity(c.env, {
    tenantId: tenant.id,
    provider: 'zernio',
    pageId,
    psid,
    accountId,
    conversationId,
    profileId,
  }).catch((err) => {
    if (active) throw err;
  });

  // Humano externo (Page Inbox/Business Suite/Zernio) o standby:
  // se guarda y pausa a Inés para no contestar encima. Eco propio se
  // reconoce por platformMessageId o cuerpo idéntico reciente.
  if (provider.active === 'zernio' && provider.explicit && (externalHumanEvent || standby)) {
    let conv = await c.env.DB.prepare(
      `SELECT id FROM conversations
        WHERE tenant_id = ? AND channel = 'messenger' AND external_id = ?`,
    ).bind(tenant.id, psid).first<{ id: string }>().catch(() => null);
    if (!conv) {
      const patient = await c.env.DB.prepare(
        'SELECT id FROM patients WHERE tenant_id = ? AND messenger_psid = ?',
      ).bind(tenant.id, psid).first<{ id: string }>().catch(() => null);
      const id = newId();
      await c.env.DB.prepare(
        `INSERT OR IGNORE INTO conversations
           (id, tenant_id, patient_id, channel, external_id, status,
            ai_enabled, ai_paused, unread_count, last_message_at, created_at, updated_at)
         VALUES (?, ?, ?, 'messenger', ?, 'open', 1, 1, 0, ?, ?, ?)`,
      ).bind(id, tenant.id, patient?.id ?? null, psid, nowIso(), nowIso(), nowIso()).run();
      conv = await c.env.DB.prepare(
        `SELECT id FROM conversations WHERE tenant_id = ? AND channel = 'messenger' AND external_id = ?`,
      ).bind(tenant.id, psid).first<{ id: string }>().catch(() => null);
    }
    if (!conv) return c.json({ ok: true, ignored: 'conversation_unavailable', replied: false }, 202);
    if (externalHumanEvent) {
      const own = await c.env.DB.prepare(
        `SELECT id FROM messages
          WHERE tenant_id = ? AND conversation_id = ? AND direction = 'outbound'
            AND ((? IS NOT NULL AND external_message_id = ?)
                 OR external_message_id = ?
                 OR (body = ? AND created_at >= ?))
          LIMIT 1`,
      ).bind(
        tenant.id, conv.id,
        platformMessageId ?? null, platformMessageId ?? null,
        messageId,
        text ?? '', new Date(Date.now() - 15 * 60 * 1000).toISOString(),
      ).first<{ id: string }>().catch(() => null);
      if (own) return c.json({ ok: true, ignored: 'own_echo', replied: false }, 202);
      const inserted = await c.env.DB.prepare(
        `INSERT OR IGNORE INTO messages
           (id, tenant_id, conversation_id, channel, direction, sender_type,
            external_message_id, body, metadata_json, status, created_at)
         VALUES (?, ?, ?, 'messenger', 'outbound', 'human', ?, ?, ?, 'sent', ?)`,
      ).bind(
        newId(), tenant.id, conv.id, messageId, text ?? '',
        JSON.stringify({ transport: 'zernio', external_human: true, has_attachment: attachments.length > 0 }),
        new Date(Math.min(timestamp, Date.now())).toISOString(),
      ).run();
      await c.env.DB.prepare(
        `UPDATE conversations
            SET ai_paused = 1, status = 'open', unread_count = 0,
                last_message_at = ?, updated_at = ?
          WHERE id = ? AND tenant_id = ?`,
      ).bind(nowIso(), nowIso(), conv.id, tenant.id).run();
      // Motivo/hora de pausa (migración 0009) para el watchdog de
      // auto-resume; si las columnas aún no existen, la pausa
      // principal ya quedó y esto es best-effort.
      await c.env.DB.prepare(
        `UPDATE conversations SET pause_reason = 'external_human', paused_at = ?
          WHERE id = ? AND tenant_id = ?`,
      ).bind(nowIso(), conv.id, tenant.id).run().catch(() => undefined);
      return c.json({ ok: true, external_human: true, duplicate: (inserted.meta.changes ?? 0) === 0, replied: false }, 202);
    }
    const inserted = await c.env.DB.prepare(
      `INSERT OR IGNORE INTO messages
         (id, tenant_id, conversation_id, channel, direction, sender_type,
          external_message_id, body, metadata_json, status, created_at)
       VALUES (?, ?, ?, 'messenger', 'inbound', 'patient', ?, ?, ?, 'received', ?)`,
    ).bind(
      newId(), tenant.id, conv.id, messageId, text ?? '',
      JSON.stringify({ transport: 'zernio', standby: true, has_attachment: attachments.length > 0 }),
      new Date(Math.min(timestamp, Date.now())).toISOString(),
    ).run();
    const isNew = (inserted.meta.changes ?? 0) > 0;
    await c.env.DB.prepare(
      `UPDATE conversations
          SET ai_paused = 1, status = 'pending',
              unread_count = unread_count + ?, last_message_at = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ?`,
    ).bind(isNew ? 1 : 0, nowIso(), nowIso(), conv.id, tenant.id).run();
    return c.json({ ok: true, standby: true, duplicate: !isNew, replied: false }, 202);
  }

  if (!active) {
    if (!shadow) {
      return c.json(
        { ok: true, ignored: 'provider_not_enabled', replied: false },
        202,
      );
    }
    const externalEventId = `zernio-shadow:${await zernioHmacHex(
      expectedSecret,
      JSON.stringify(['event', tenant.id, pageId, accountId, eventId]),
    )}`;
    const shadowMetadata = {
      transport: 'zernio',
      mode: standby ? 'standby' : 'shadow',
      page_id: pageId,
      sender_hmac_sha256: await zernioHmacHex(expectedSecret, `sender:${psid}`),
      account_present: true,
      conversation_present: true,
      profile_present: Boolean(profileId),
      has_text: Boolean(text),
      text_length: text?.length ?? 0,
      ...(text ? { text_hmac_sha256: await zernioHmacHex(expectedSecret, `text:${text}`) } : {}),
      has_attachment: attachments.length > 0,
      attachment_count: attachments.length,
      attachment_types: attachmentTypes,
      platform_message_id_present: Boolean(platformMessageId),
      ...(platformMessageId
        ? { platform_message_id_hmac_sha256: await zernioHmacHex(expectedSecret, `mid:${platformMessageId}`) }
        : {}),
      standby,
      platform: platform?.toLowerCase() ?? null,
      direction: direction?.toLowerCase() ?? null,
      dedupe_quality: platformMessageId ? 'platform_mid' : 'weak_no_mid',
      timestamp_ms: timestamp,
      replied: false,
    };
    const now = nowIso();
    const inserted = await c.env.DB.prepare(
      `INSERT OR IGNORE INTO webhook_events
         (id, tenant_id, provider, external_event_id, event_type, payload_json, status, processed_at, created_at)
       VALUES (?, ?, 'meta_messenger', ?, 'zernio_shadow', ?, 'ignored', ?, ?)`,
    )
      .bind(
        newId(), tenant.id, externalEventId,
        JSON.stringify(shadowMetadata), now, now,
      )
      .run();
    const duplicate = (inserted.meta.changes ?? 0) === 0;
    return c.json(
      {
        ok: true, shadow: true, standby, duplicate,
        recorded: !duplicate, replied: false,
      },
      202,
    );
  }

  if (!messengerPsidAllowed(c.env, psid)) {
    return c.json(
      { ok: true, ignored: 'messenger_test_psid_lock', replied: false },
      202,
    );
  }
  const senderName = cleanDisplayName(
    sender.name ?? conversation.participantName ??
      conversation.participant_name ?? message.senderName,
  );
  const queuePayload: MessengerQueuePayload = {
    transport: 'zernio',
    ...(senderName ? { sender_name: senderName } : {}),
    page_id: pageId,
    psid,
    text: text ?? '',
    message_id: messageId,
    timestamp,
    attempts: 0,
    ...(attachments.length > 0 ? { has_attachment: true } : {}),
    zernio_account_id: accountId,
    zernio_conversation_id: conversationId,
    ...(profileId ? { zernio_profile_id: profileId } : {}),
    zernio_event_id: eventId,
  };
  const queued = await enqueueMessengerEvent(c.env, tenant, queuePayload);
  if (queued.status === 'duplicate') {
    return c.json({ ok: true, duplicate: true, replied: false }, 202);
  }
  const work = runMessengerQueuedEvent(
    c.env, tenant, queuePayload, queued.claimCreatedAt, 25_000,
  );
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    await work;
  }
  return c.json(
    { ok: true, queued: true, duplicate: false, replied: true },
    202,
  );
});


/* ------------------------------------------------------------------ */
/* Puente Pabbly: MODO SOMBRA (dry-run)                               */
/*                                                                    */
/* Autorizado por Pandito el 2026-12-15 para probar Pabbly en         */
/* paralelo SIN apagar Zapier y SIN responder doble. Este endpoint    */
/* solo valida secreto + página exacta, deduplica y registra          */
/* metadatos redactados (hashes/conteos) en webhook_events con clave  */
/* externa propia `pabbly-shadow:<hash>`: nunca usa el message_id     */
/* crudo como external_event_id, así que jamás bloquea ni duplica el  */
/* procesamiento real de Zapier/Meta del mismo mensaje. NO corre      */
/* DeepSeek, NO crea conversación/paciente/cita y NO responde.        */
/* ------------------------------------------------------------------ */

const PABBLY_MAX_BODY_BYTES = 256 * 1024;
const PABBLY_IP_RATE_LIMIT = 600;
const PABBLY_PSID_RATE_LIMIT = 20;
const PABBLY_ATTACHMENT_TYPES = new Set([
  'image', 'video', 'audio', 'file', 'sticker', 'location', 'template',
  'fallback', 'share', 'unknown',
]);

function pabblyObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

webhooksRouter.post('/pabbly/messenger', async (c) => {
  const ipRate = await checkRateLimit(
    c.env.DB,
    `pabbly-shadow-ip:${clientIp(c.req.raw)}`,
    PABBLY_IP_RATE_LIMIT,
    ZAPIER_RATE_WINDOW_SECONDS,
  );
  if (!ipRate.allowed) {
    return c.json(
      { error: 'Demasiadas peticiones; reintenta en un momento.', code: 'rate_limited' },
      429,
      { 'Retry-After': String(ipRate.retryAfterSeconds) },
    );
  }
  const declared = c.req.header('content-length')?.trim();
  if (
    declared !== undefined &&
    /^\d+$/.test(declared) &&
    Number(declared) > PABBLY_MAX_BODY_BYTES
  ) {
    return c.json({ error: 'Cuerpo demasiado grande.', code: 'body_too_large' }, 413);
  }

  // Fail-closed: sin secreto válido en el Worker no se registra nada,
  // en producción ni en demo.
  const expectedSecret = pabblyBridgeSecret(c.env);
  if (!expectedSecret) {
    return c.json(
      {
        error: 'Puente Pabbly no configurado; falta PABBLY_BRIDGE_SECRET válido.',
        code: 'pabbly_not_configured',
      },
      503,
    );
  }
  const providedSecret =
    c.req.header('x-pandito-pabbly-secret')?.trim() ?? '';
  const secretOk =
    providedSecret.length > 0 &&
    timingSafeEqual(
      new TextEncoder().encode(await sha256hex(providedSecret)),
      new TextEncoder().encode(await sha256hex(expectedSecret)),
    );
  if (!secretOk) {
    return c.json({ error: 'Secreto inválido.', code: 'invalid_secret' }, 401);
  }

  const rawBytes = await readBodyWithCap(c.req.raw);
  if (rawBytes === null || rawBytes.byteLength > PABBLY_MAX_BODY_BYTES) {
    return c.json({ error: 'Cuerpo demasiado grande.', code: 'body_too_large' }, 413);
  }
  let payload: Record<string, unknown>;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as unknown;
    const obj = pabblyObject(parsed);
    if (!obj) throw new Error('payload no objeto');
    // Pabbly a veces anida bajo data/body según el paso API elegido.
    payload = pabblyObject(obj.data) ?? pabblyObject(obj.body) ?? obj;
  } catch {
    return c.json({ error: 'JSON inválido.', code: 'invalid_json' }, 400);
  }

  const messageObj = pabblyObject(payload.message);
  const senderObj = pabblyObject(payload.sender);
  const recipientObj = pabblyObject(payload.recipient);
  const textRaw =
    zapierString(zapierField(payload, ['text', 'message_text', 'messageText'])) ??
    (typeof payload.message === 'string' ? zapierString(payload.message) : undefined) ??
    (messageObj ? zapierString(zapierField(messageObj, ['text', 'body'])) : undefined);
  const text = textRaw?.slice(0, 10_000);
  const pageId =
    zapierString(
      zapierField(payload, ['page_id', 'pageId', 'recipient_id', 'recipientId', 'page']),
    ) ?? (recipientObj ? zapierString(recipientObj.id) : undefined);
  const psid =
    zapierString(
      zapierField(payload, ['sender_id', 'senderId', 'psid', 'sender_psid', 'from_id']),
    ) ?? (senderObj ? zapierString(senderObj.id) : undefined);
  const senderType = zapierString(
    zapierField(payload, ['sender_type', 'senderType']),
  )?.toLowerCase();
  const fromPage =
    zapierTruthy(
      zapierField(payload, ['is_echo', 'isEcho', 'from_page', 'fromPage', 'is_page_message']),
    ) ||
    (messageObj ? zapierTruthy(messageObj.is_echo) : false) ||
    senderType === 'page';

  // Eco/propio: se ignora sin registrar ni responder.
  if (fromPage || (pageId && psid === pageId)) {
    return c.json({ ok: true, shadow: true, ignored: 'page_message', replied: false }, 202);
  }

  const attachmentsRaw =
    payload.attachments ?? messageObj?.attachments ?? payload.attachment;
  const attachments = Array.isArray(attachmentsRaw)
    ? attachmentsRaw.slice(0, 20)
    : attachmentsRaw !== undefined && attachmentsRaw !== null && attachmentsRaw !== ''
      ? [attachmentsRaw]
      : [];
  const attachmentTypes = [
    ...new Set(
      attachments.map((a) => {
        const type = pabblyObject(a)?.type;
        return typeof type === 'string' && PABBLY_ATTACHMENT_TYPES.has(type.toLowerCase())
          ? type.toLowerCase()
          : 'unknown';
      }),
    ),
  ];

  if (
    !pageId ||
    !/^\d+$/.test(pageId) ||
    !psid ||
    !isValidMessengerPsid(psid) ||
    (!text && attachments.length === 0)
  ) {
    return c.json(
      {
        error:
          'Faltan o son inválidos page_id/recipient_id, sender_id/psid o text/attachments; no se registró nada.',
        code: 'invalid_payload',
      },
      400,
    );
  }

  const psidRate = await checkRateLimit(
    c.env.DB,
    `pabbly-shadow-psid:${pageId}:${psid}`,
    PABBLY_PSID_RATE_LIMIT,
    ZAPIER_RATE_WINDOW_SECONDS,
  );
  if (!psidRate.allowed) {
    return c.json(
      {
        error: 'Demasiados mensajes seguidos de esta conversación; reintenta en un momento.',
        code: 'rate_limited',
      },
      429,
      { 'Retry-After': String(psidRate.retryAfterSeconds) },
    );
  }

  const timestamp = zapierTimestamp(
    zapierField(payload, ['timestamp', 'time', 'created_at', 'createdAt']),
  );
  if (timestamp !== undefined && timestamp > Date.now() + 10 * 60 * 1000) {
    return c.json(
      { error: 'Timestamp demasiado futuro; no se registró nada.', code: 'invalid_timestamp' },
      400,
    );
  }

  const tenant = await resolveTenant(c.env, pageId);
  if (!tenant) {
    return c.json(
      {
        error: 'La página no está configurada para ningún consultorio.',
        code: 'page_not_configured',
      },
      404,
    );
  }

  const messageId =
    zapierString(zapierField(payload, ['message_id', 'messageId', 'mid'])) ??
    (messageObj ? zapierString(zapierField(messageObj, ['mid', 'id'])) : undefined) ??
    zapierString(payload.id);
  const dedupeSeed = messageId
    ? JSON.stringify(['mid', tenant.id, pageId, messageId.slice(0, 256)])
    : JSON.stringify([
        'hash',
        tenant.id,
        pageId,
        psid,
        timestamp ?? '',
        text ?? '',
        attachmentTypes.join(','),
      ]);
  const externalEventId = `pabbly-shadow:${await sha256hex(dedupeSeed)}`;

  const knownFields = [
    'page_id', 'recipient_id', 'sender_id', 'psid', 'message_id', 'id',
    'text', 'message', 'timestamp', 'time', 'attachments', 'is_echo',
  ];
  const metadata = {
    transport: 'pabbly',
    mode: 'shadow',
    page_id: pageId,
    sender_sha256: await sha256hex(psid),
    has_text: Boolean(text),
    text_length: text?.length ?? 0,
    ...(text ? { text_sha256: await sha256hex(text) } : {}),
    has_attachment: attachments.length > 0,
    attachment_count: attachments.length,
    attachment_types: attachmentTypes,
    message_id_present: Boolean(messageId),
    ...(timestamp !== undefined ? { timestamp_ms: timestamp } : {}),
    fields_present: knownFields.filter(
      (f) => payload[f] !== undefined && payload[f] !== null && payload[f] !== '',
    ),
    replied: false,
  };
  const now = nowIso();
  const inserted = await envInsertPabblyShadow(c.env, tenant.id, externalEventId, metadata, now);
  const duplicate = inserted === 0;
  return c.json(
    {
      ok: true,
      shadow: true,
      duplicate,
      recorded: !duplicate,
      replied: false,
    },
    202,
  );
});

async function envInsertPabblyShadow(
  env: IntegrationEnv,
  tenantId: string,
  externalEventId: string,
  metadata: Record<string, unknown>,
  now: string,
): Promise<number> {
  const result = await env.DB.prepare(
    `INSERT OR IGNORE INTO webhook_events
       (id, tenant_id, provider, external_event_id, event_type, payload_json, status, processed_at, created_at)
     VALUES (?, ?, 'meta_messenger', ?, 'pabbly_shadow', ?, 'ignored', ?, ?)`,
  )
    .bind(newId(), tenantId, externalEventId, JSON.stringify(metadata), now, now)
    .run();
  return result.meta.changes ?? 0;
}

/**
 * Demo sin firma, fail-closed con la misma regla que el guard de cuentas
 * demo (isDemo/hasContradictoryDemoSignals de integrations/types, sin
 * coerción): señal positiva solo string exacto ('true'/'demo', con trim
 * y sin importar mayúsculas) —un DEMO_MODE=true booleano, un 1 o un
 * objeto con toString() NO habilitan— y señal negativa ('false'/
 * 'production' string o DEMO_MODE=false booleano) que gana en
 * contradicción. Además, más estricto que isDemo a secas: APP_ENV='demo'
 * sin DEMO_MODE='true' string no habilita sin firma. Y sin ningún
 * secreto configurado (ver lista abajo).
 */
function isUnsignedDemoAllowed(env: IntegrationEnv): boolean {
  const demoModeExplicit =
    typeof env.DEMO_MODE === 'string' &&
    env.DEMO_MODE.trim().toLowerCase() === 'true';
  // isDemo ya exige positiva sin negativa; hasContradictoryDemoSignals
  // se chequea aparte para que la contradicción frene aunque isDemo
  // cambiara de criterio: sin firma nunca se adivina cuál señal manda.
  if (!demoModeExplicit || !isDemo(env) || hasContradictoryDemoSignals(env)) {
    return false;
  }
  const secrets: unknown[] = [
    // Un META_APP_SECRET utilizable nunca llega aquí (rama de firma);
    // uno no-string mal declarado sí cuenta como configurado y bloquea
    // el paso sin firma en vez de colarse como "sin secreto".
    env.META_APP_SECRET,
    env.META_PAGE_ACCESS_TOKEN,
    env.DEEPSEEK_API_KEY,
    env.META_VERIFY_TOKEN,
    env.ZAPIER_BRIDGE_SECRET,
    env.ZAPIER_OUTBOUND_WEBHOOK_URL,
    (env as IntegrationEnv & { PABBLY_BRIDGE_SECRET?: string })
      .PABBLY_BRIDGE_SECRET,
    env.ZERNIO_API_KEY,
    env.ZERNIO_WEBHOOK_SECRET,
    env.RESEND_API_KEY,
    // Las tres piezas OAuth de Google cuentan como secreto configurado
    // (contrato, «Env y secretos»): un despliegue con client id o
    // redirect cargados ya no es demo desechable sin firma, aunque por
    // sí solos no habiliten salidas.
    env.GOOGLE_CLIENT_ID,
    env.GOOGLE_CLIENT_SECRET,
    env.GOOGLE_REDIRECT_URI,
    env.SESSION_SECRET,
    env.TOKEN_ENCRYPTION_KEY,
    // No está en IntegrationEnv pero sí en el Env real del worker:
    // un despliegue con secreto de Turnstile no es demo desechable.
    (env as IntegrationEnv & { TURNSTILE_SECRET_KEY?: string })
      .TURNSTILE_SECRET_KEY,
  ];
  // Configurado = string utilizable (no vacío ni puros espacios, mismo
  // criterio que el resto de credenciales: un token de espacios no
  // habilita ningún envío que proteger) o cualquier valor no-string
  // presente (var mal declarada: fail-closed, no se adivina).
  return secrets.every(
    (secret) =>
      secret === undefined ||
      secret === null ||
      (typeof secret === 'string' && secret.trim() === ''),
  );
}

// Re-export útil para el panel/coordinador sin importar módulos internos.
export { isMessengerConfigured };
