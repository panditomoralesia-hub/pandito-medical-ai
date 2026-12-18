import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Bot, MessagesSquare, Pause, Play, RefreshCw,
  Search, Send, UserRound, X, Zap,
} from 'lucide-react';
import { Alert, Button, Input, Textarea } from '../../components';
import { adminApi, ApiError, errMsg, fmtMoney } from '../../lib/api';
import { fmtDay, fmtWhen, LoadState, PageHeader, useLoad, type Toast } from '../ui';

// Bandeja Messenger + correo (SIN automatización WhatsApp, orden de
// Pandito; el teléfono del consultorio es solo contacto humano).
// La API de conversaciones no acepta búsqueda/filtros por query: devuelve
// hasta 200 hilos (esperando persona primero) con total real del tenant y
// truncated del servidor; aquí se busca/filtra en cliente sobre lo cargado
// y si truncated, el aviso lo dice (conteos/búsqueda son solo de lo
// cargado, puede haber chats más antiguos fuera de la lista).
// La ventana de 24 h de Messenger se calcula del último mensaje ENTRANTE
// del hilo abierto (la lista no trae ese dato, así que no se finge ahí).
// Abrir un hilo lo marca leído por el propio GET .../messages: el
// servidor limpia el unread observado y devuelve la conversación fresca,
// y la UI parchea el badge con ese unreadCount, sin inventar 0. No se
// llama además el POST explícito de marcado: dos limpiezas en carrera
// restarían dos veces el unread observado y podrían borrar el sin-leer
// de un entrante que llegó entre ambas lecturas.
// POST /reply SÍ intenta enviar (Messenger/Resend) y confirma con
// sent/delivery: 'sent' solo con confirmación del proveedor; en demo o sin
// configurar devuelve queued_test y si el canal falla, failed. La UI nunca
// marca enviado sin ese sent=true del servidor.
// Auto-refresco SEGURO del panel (cada 30 s): solo con la pestaña visible
// y con conexión, sin solapar peticiones, sin correr mientras se envía una
// respuesta o se pausa/reactiva la IA, con espera creciente si falla y
// pausa manual. Solo relee lo guardado en la plataforma: NO conecta
// Messenger, no garantiza mensajes nuevos de la página y no convierte un
// token presente en «conectado». El hilo abierto solo se recarga solo si
// se está viendo y la persona va siguiendo el final; si está leyendo
// historial más arriba, no se le mueve el scroll ni se marcan leídos
// mensajes que aún no ve (el badge sin leer lo avisa).

interface Conversation {
  id: string;
  channel?: string;
  status?: string;
  patientName?: string | null;
  patient_name?: string | null;
  // Nombre de perfil Messenger (solo mostrar; la ficha manda).
  displayName?: string | null;
  display_name?: string | null;
  aiEnabled?: number | boolean;
  ai_enabled?: number | boolean;
  aiPaused?: number | boolean;
  ai_paused?: number | boolean;
  lastMessage?: string | null;
  last_message?: string | null;
  lastMessageAt?: string | null;
  last_message_at?: string | null;
  unreadCount?: number;
  unread_count?: number;
  messagesCount?: number;
  messages_count?: number;
  // Cola humana (servidor): esperando persona + desde cuándo (último
  // entrante de la paciente). Sin dato del servidor se deriva igual.
  waitingHuman?: number | boolean;
  waiting_human?: number | boolean;
  waitingSince?: string | null;
  waiting_since?: string | null;
}
interface ConversationsResponse {
  conversations: Conversation[];
  /** Total real del tenant; null/ausente = servidor sin conteo. */
  total?: number | null;
  /** true = la lista se recortó al tope y hay chats fuera. */
  truncated?: boolean;
}
interface Message {
  id: string;
  channel?: string;
  direction?: string;
  senderType?: string;
  sender_type?: string;
  body?: string;
  status?: string;
  createdAt?: string;
  created_at?: string;
  delivery?: string;
}
interface Integration {
  provider: string;
  configured: boolean;
  status?: string;
  detail?: string;
}

type Filter = 'all' | 'pending' | 'messenger' | 'email' | 'ai' | 'human' | 'unread';
// 'unknown': el servidor no mandó ai_enabled (no debería: es NOT NULL 0/1).
// Sin dato NO se afirma «IA activa» ni «desactivada»: se nombra sin dato y
// cuenta como que lo debe revisar una persona.
type Attention = 'ai' | 'paused' | 'disabled' | 'unknown';

const WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_REPLY = 2000; // límite real de POST /conversations/:id/reply
const AUTO_REFRESH_MS = 30_000;
// Estado de canales/motor (endpoints solo-admin): se reconfirma cada 4
// ciclos (~2 min), no en cada auto-refresco, para no martillarlos (y para
// roles sin acceso admin, que reciben 403, no repetirlo cada 30 s).
const CONFIG_REFRESH_EVERY = 4;
// Tope de la espera creciente tras fallos del auto-refresco: 30 s ×4.
const AUTO_REFRESH_MAX_MULTIPLIER = 4;

const flag = (v: number | boolean | undefined): boolean | null =>
  v === undefined || v === null ? null : v === true || v === 1;
const isPaused = (c: Conversation) => flag(c.aiPaused ?? c.ai_paused) === true;
// Misma semántica que el servidor (webhook: ai_enabled === 1): solo un 1
// confirmado es IA activada en el hilo; ausencia de dato no lo es.
const aiEnabled = (c: Conversation) => flag(c.aiEnabled ?? c.ai_enabled) === true;
const aiFlagKnown = (c: Conversation) => flag(c.aiEnabled ?? c.ai_enabled) !== null;
const attentionOf = (c: Conversation): Attention =>
  isPaused(c) ? 'paused' : aiEnabled(c) ? 'ai' : aiFlagKnown(c) ? 'disabled' : 'unknown';
const isClosedConv = (c: Conversation) => c.status === 'closed';
const isPendingConv = (c: Conversation) => c.status === 'pending';
// Quién atiende DE VERDAD según el servidor: una cerrada no la atiende
// nadie; una pendiente espera persona aunque la IA no esté pausada en el
// hilo (escalada o pausada: status='pending'); IA solo si el hilo la
// permite, no está pausada, no está pendiente ni cerrada. El motor global
// (clave/encendido) es otra capa y se nombra aparte, nunca se mezcla.
const aiHandling = (c: Conversation) =>
  attentionOf(c) === 'ai' && !isPendingConv(c) && !isClosedConv(c);
const needsHuman = (c: Conversation) =>
  !isClosedConv(c) && (isPendingConv(c) || attentionOf(c) !== 'ai');
const unreadOf = (c: Conversation) => c.unreadCount ?? c.unread_count ?? 0;
// Esperando persona (cola humana): derivada/pausada que aún nadie
// atendió. Manda el flag del servidor (waiting_human: pendiente, o
// pausada con un entrante sin respuesta humana enviada — leer el hilo
// NO la saca de la cola). El fallback sin flag es solo aproximación
// (pendiente, o pausada con sin-leer) para respuestas viejas sin el
// campo; una pausada ya respondida por una persona no espera.
const waitingHuman = (c: Conversation): boolean => {
  const server = flag(c.waitingHuman ?? c.waiting_human);
  if (server !== null) return server && !isClosedConv(c);
  return !isClosedConv(c) && (isPendingConv(c) || (isPaused(c) && unreadOf(c) > 0));
};
const waitingSinceOf = (c: Conversation): string | null =>
  c.waitingSince ?? c.waiting_since ?? null;
const nameOf = (c: Conversation) =>
  c.patientName?.trim() || c.patient_name?.trim() ||
  c.displayName?.trim() || c.display_name?.trim() || 'Sin nombre aún';
const lastAtOf = (c: Conversation) => c.lastMessageAt ?? c.last_message_at ?? '';
const isEmail = (c: Conversation) => c.channel === 'email';

const ATTENTION_LABEL: Record<Attention, string> = {
  ai: 'IA activa',
  paused: 'Atiende persona · Inés pausada',
  disabled: 'Atiende persona · IA desactivada',
  unknown: 'Atención sin dato · IA sin confirmar',
};
const attentionLabel = (c: Conversation): string =>
  isClosedConv(c)
    ? 'Cerrada · nadie atiende aquí'
    : waitingHuman(c) && attentionOf(c) === 'ai'
      // Esperando pero Inés no pausada en el hilo: el webhook solo mira
      // ai_paused, así que aún podría responder encima. Se avisa.
      ? 'Esperando persona · Inés aún no pausada en este hilo'
      : waitingHuman(c) && isPaused(c)
        ? 'Esperando persona · Inés pausada'
        : isPaused(c) && !aiEnabled(c)
          ? aiFlagKnown(c)
            ? 'Atiende persona · Inés pausada y desactivada'
            : 'Atiende persona · Inés pausada (activación sin dato)'
          : ATTENTION_LABEL[attentionOf(c)];
const STATUS_LABEL: Record<string, string> = {
  open: 'Abierta',
  pending: 'Esperando persona',
  closed: 'Cerrada',
};

const normalize = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function parseTime(iso?: string | null): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}
function relTime(iso: string, now: number): string {
  const t = parseTime(iso);
  if (t === null) return '';
  const diff = now - t;
  if (diff < 60_000) return 'ahora';
  const min = Math.floor(diff / 60_000);
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} h${min % 60 ? ` ${min % 60} min` : ''}`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'hace 1 día' : `hace ${d} días`;
}
function durationLabel(ms: number): string {
  const totalMin = Math.max(0, Math.round(ms / 60_000));
  if (totalMin < 60) return `${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

interface WindowInfo {
  state: 'none' | 'open' | 'soon' | 'expired';
  lastInboundAt: string | null;
  expiresAt: string | null;
  remainingMs: number;
  pct: number;
}
function windowInfo(messages: Message[], now: number): WindowInfo {
  let last: number | null = null;
  for (const m of messages) {
    if (m.direction !== 'inbound') continue;
    const t = parseTime(m.createdAt ?? m.created_at);
    if (t !== null && (last === null || t > last)) last = t;
  }
  if (last === null) {
    return { state: 'none', lastInboundAt: null, expiresAt: null, remainingMs: 0, pct: 0 };
  }
  const expires = last + WINDOW_MS;
  const remaining = expires - now;
  return {
    state: remaining <= 0 ? 'expired' : remaining < 2 * 60 * 60 * 1000 ? 'soon' : 'open',
    lastInboundAt: new Date(last).toISOString(),
    expiresAt: new Date(expires).toISOString(),
    remainingMs: remaining,
    pct: Math.min(100, Math.max(0, (remaining / WINDOW_MS) * 100)),
  };
}

function deliveryLabel(m: Message): { text: string; warn: boolean } | null {
  if (m.delivery === 'queued_test') {
    return { text: 'En cola de prueba (queued_test): demo o canal sin configurar, NO se envió', warn: true };
  }
  if (m.delivery === 'failed') return { text: 'No se envió (el canal no lo confirmó)', warn: true };
  if (m.delivery === 'sent') return { text: 'Enviado (confirmado por el canal)', warn: false };
  if (m.delivery === 'accepted_by_zernio') {
    return { text: 'Aceptado por Zernio: entrega final en Messenger no confirmada', warn: true };
  }
  if (m.delivery === 'accepted_by_zapier') {
    return { text: 'Aceptado por el puente anterior (histórico): entrega final en Messenger no confirmada', warn: true };
  }
  if (m.delivery === 'queued') return { text: 'En cola de envío, aún no confirmado', warn: true };
  if (m.direction !== 'outbound') return null;
  if (m.status === 'failed') return { text: 'No se pudo enviar', warn: true };
  if (m.status === 'read') return { text: 'Leído', warn: false };
  if (m.status === 'delivered') return { text: 'Entregado', warn: false };
  if (m.status === 'sent') return { text: 'Enviado', warn: false };
  return null;
}
const senderLabel = (m: Message): string => {
  const s = m.senderType ?? m.sender_type;
  if (s === 'ai') return 'Inés';
  if (s === 'human') return 'Equipo (humano)';
  if (s === 'system') return 'Sistema';
  return 'Paciente';
};

const initialsOf = (name: string) => name.trim().split(/\s+/).slice(0,2).map(x=>x[0]?.toUpperCase()).join('') || '?';
const clockOf = (iso?: string | null) => { const t=parseTime(iso); return t===null?'':new Intl.DateTimeFormat('es-MX',{timeZone:'America/Mexico_City',hour:'numeric',minute:'2-digit',hour12:true}).format(t); };
const shortStatus = (c: Conversation) => isClosedConv(c) ? 'Cerrada' : waitingHuman(c) ? 'Esperando persona' : aiHandling(c) ? 'Inés atiende' : 'Atiende humano';

// Respuestas rápidas en usted, sin datos fijos: precio, servicio,
// doctora, dirección, teléfono y horario se derivan de /meta +
// /business-hours del tenant (buildQuickReplies). Si un dato no viene
// de la API, esa respuesta/cláusula simplemente no se ofrece: nunca se
// rellena con el dato de otro consultorio. Se pegan en el cuadro para
// revisarlas antes de enviar; nunca se mandan solas.
export interface QuickReplyFacts {
  serviceName?: string | null;
  serviceDescription?: string | null;
  priceCents?: number | null;
  currency?: string | null;
  doctorName?: string | null;
  address?: string | null;
  phone?: string | null;
  /** Horario ya formateado («lunes a viernes, de 4:40 p. m. a …»). */
  scheduleLabel?: string | null;
  /** Días de atención («lunes a viernes») para pedir día al agendar. */
  daysLabel?: string | null;
}
export interface QuickReply { label: string; text: string }

const cleanFact = (v?: string | null): string | null => {
  const t = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  return t || null;
};
const sentence = (t: string): string => (/[.!?]$/.test(t) ? t : `${t}.`);

export function buildQuickReplies(facts: QuickReplyFacts = {}): QuickReply[] {
  const service = cleanFact(facts.serviceName);
  const description = cleanFact(facts.serviceDescription);
  const doctor = cleanFact(facts.doctorName);
  const address = cleanFact(facts.address);
  const phone = cleanFact(facts.phone);
  const schedule = cleanFact(facts.scheduleLabel);
  const days = cleanFact(facts.daysLabel);
  const price = typeof facts.priceCents === 'number' && facts.priceCents > 0
    ? fmtMoney(facts.priceCents) : null;
  const currency = cleanFact(facts.currency) ?? 'MXN';
  const priceLabel = price ? `${price} ${currency}` : null;
  const replies: QuickReply[] = [];

  if (service) {
    replies.push({
      label: priceLabel ? `${service} ${priceLabel} · qué incluye` : `${service} · información`,
      text: [
        'Hola, gracias por escribirnos.',
        `Nuestro servicio principal es ${service}${doctor ? ` con ${doctor}` : ''}${priceLabel ? `, por ${priceLabel}` : ''}.`,
        ...(description ? [`Incluye: ${sentence(description)}`] : []),
        '¿Desea que le ayude a agendar?',
      ].join(' '),
    });
  }
  if (address || schedule) {
    replies.push({
      label: 'Dirección y horario',
      text: [
        ...(address ? [`Estamos en ${sentence(address)}`] : []),
        ...(schedule ? [`Nuestro horario de atención es ${sentence(schedule)}`] : []),
      ].join(' '),
    });
  }
  replies.push({
    label: service ? `Agendar ${service}` : 'Agendar cita',
    text: `Con gusto le ayudo a agendar${service ? ` ${service}` : ' su cita'}${priceLabel ? ` (${priceLabel})` : ''}. ¿Me comparte su nombre completo y qué día${days ? ` de ${days}` : ''} le queda mejor? Reviso la disponibilidad y le confirmo por aquí.`,
  });
  replies.push({
    label: 'Reagendar o cancelar',
    text: 'Claro, le ayudo con eso. ¿Me comparte su nombre completo y el día y la hora de su cita actual para localizarla?',
  });
  if (service && priceLabel) {
    replies.push({
      label: 'Precio',
      text: `${service} cuesta ${priceLabel}. ¿Desea que le ayude a agendar?`,
    });
  }
  if (phone) {
    replies.push({
      label: 'Teléfono de contacto',
      text: `Nuestro teléfono de contacto directo es ${phone}${doctor ? `, con ${doctor}` : ''}. Por ahí le atiende una persona del consultorio.`,
    });
  }
  replies.push({
    label: 'Le atiende una persona',
    text: 'Gracias por su mensaje. Le atiende una persona del equipo; revisamos su mensaje y le respondemos por aquí. Si es una duda clínica, la pasamos con el equipo médico para que le oriente.',
  });
  return replies;
}

interface MetaClinic { id?: string; address?: string | null; city?: string | null; phone?: string | null; isActive?: number | boolean; is_active?: number | boolean }
interface MetaDoctor { id?: string; clinicId?: string | null; fullName?: string | null; full_name?: string | null; isActive?: number | boolean; is_active?: number | boolean }
interface MetaService { id?: string; clinicId?: string | null; doctorId?: string | null; name?: string | null; description?: string | null; priceCents?: number | null; price_cents?: number | null; currency?: string | null; isActive?: number | boolean; is_active?: number | boolean }
interface BusinessHour { clinicId?: string | null; doctorId?: string | null; dayOfWeek?: number; day_of_week?: number; openTime?: string; open_time?: string; closeTime?: string; close_time?: string; isActive?: number | boolean; is_active?: number | boolean }

const isActiveRow = (r: { isActive?: number | boolean; is_active?: number | boolean }): boolean =>
  flag(r.isActive ?? r.is_active) !== false;
const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const timeLabel = (hhmm?: string): string | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? '');
  if (!m) return null;
  const h = Number(m[1]); const min = m[2];
  if (h > 23 || Number(min) > 59) return null;
  const suffix = h < 12 ? 'a. m.' : 'p. m.';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${min} ${suffix}`;
};
/** Agrupa días consecutivos con el mismo bloque («lunes a viernes, de
 *  4:40 p. m. a 8:40 p. m.»); bloques distintos se listan por día. */
export function scheduleLabels(hours: BusinessHour[]): { scheduleLabel: string | null; daysLabel: string | null } {
  const blocks = hours
    .filter(isActiveRow)
    .map((h) => ({
      day: h.dayOfWeek ?? h.day_of_week,
      open: timeLabel(h.openTime ?? h.open_time),
      close: timeLabel(h.closeTime ?? h.close_time),
    }))
    .filter((b): b is { day: number; open: string; close: string } =>
      typeof b.day === 'number' && b.day >= 0 && b.day <= 6 && !!b.open && !!b.close)
    .sort((a, b) => a.day - b.day || a.open.localeCompare(b.open));
  if (!blocks.length) return { scheduleLabel: null, daysLabel: null };
  const days = [...new Set(blocks.map((b) => b.day))].sort((a, b) => a - b);
  const consecutive = days.every((d, i) => i === 0 || d === days[i - 1] + 1);
  const daysLabel = days.length === 1 ? DAY_NAMES[days[0]]
    : consecutive && days.length > 2 ? `${DAY_NAMES[days[0]]} a ${DAY_NAMES[days[days.length - 1]]}`
    : days.map((d) => DAY_NAMES[d]).join(', ').replace(/, ([^,]*)$/, ' y $1');
  const sameBlock = blocks.every((b) => b.open === blocks[0].open && b.close === blocks[0].close)
    && blocks.length === days.length;
  const scheduleLabel = sameBlock
    ? `${daysLabel}, de ${blocks[0].open} a ${blocks[0].close}`
    : blocks.map((b) => `${DAY_NAMES[b.day]} de ${b.open} a ${b.close}`).join('; ');
  return { scheduleLabel, daysLabel };
}

export default function Conversations({ toast }: { toast: Toast }) {
  const { data, error, loading, reload, setData } = useLoad(
    () => adminApi.conversations<ConversationsResponse>());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileThread, setMobileThread] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  // Recorte real según el servidor (messagesTruncated), no inferido del
  // conteo: un hilo de exactamente 500 no está recortado.
  const [threadTruncated, setThreadTruncated] = useState(false);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [now, setNow] = useState(() => Date.now());
  // null = sin dato (p. ej. el rol no puede leer /integrations, que es admin).
  // configured=false NO equivale a «sin token/clave»: el servidor también lo
  // reporta con credencial presente si el modo demo bloquea el envío (y en
  // Resend, si falta remitente válido de dominio propio). Por eso se guarda
  // también el status: disconnected = sin token; not_configured = no puede
  // enviar, con el motivo en Integraciones. configured=true tampoco es
  // «conectado»: es configured_not_verified.
  const [channelConfig, setChannelConfig] = useState<{
    messenger: boolean | null; email: boolean | null;
    messengerStatus: string | null; emailStatus: string | null;
    // detail textual del servidor: es el motivo exacto (sin token, demo,
    // sin clave/remitente, reply_to no usado); se muestra tal cual en vez
    // de reconstruirlo aquí y arriesgar decir otra cosa.
    messengerDetail: string | null; emailDetail: string | null;
  }>({ messenger: null, email: null, messengerStatus: null, emailStatus: null, messengerDetail: null, emailDetail: null });
  // Motor IA global (DeepSeek): «IA activa» en el hilo no significa que la
  // IA responda si falta la clave (cuenta con saldo pero sin conectar) o si
  // está apagada en Sistema. null = sin dato (rol sin acceso admin).
  const [aiMotor, setAiMotor] = useState<{ configured: boolean; enabled: boolean; mode: string; model: string } | null>(null);
  const [lastNotice, setLastNotice] = useState<{ conversationId: string; delivery?: string; sent?: boolean; detail: string } | null>(null);
  // Hechos del tenant para respuestas rápidas (sin datos fijos): sin
  // respuesta de la API quedan solo las genéricas en usted.
  const [quickFacts, setQuickFacts] = useState<QuickReplyFacts>({});
  const quickReplies = useMemo(() => buildQuickReplies(quickFacts), [quickFacts]);
  // Auto-refresco: encendido por defecto, pausable a mano. lastUpdatedAt
  // es cuándo el PANEL leyó bien la lista por última vez (no una conexión
  // con Messenger). autoError guarda el último fallo sin toast repetido.
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [autoRefreshing, setAutoRefreshing] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [autoError, setAutoError] = useState<string | null>(null);
  const [autoFailures, setAutoFailures] = useState(0);
  // Estado de canales/motor de una lectura anterior que no se pudo
  // reconfirmar: se muestra como tal, no como dato fresco.
  const [configStale, setConfigStale] = useState(false);
  // ¿La persona va siguiendo el final del hilo? Si está leyendo historial
  // más arriba, el auto-refresco no recarga el hilo (no le mueve el
  // scroll ni marca leído lo que no ha visto).
  const [followingThread, setFollowingThread] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const threadReq = useRef(0);
  const sendingRef = useRef(false);
  const refreshInFlightRef = useRef(false);
  const lastAutoAttemptRef = useRef(0);
  const autoRefreshRef = useRef(true);
  const failuresRef = useRef(0);
  const cycleRef = useRef(0);
  const lastUpdatedRef = useRef<number | null>(null);
  const followingRef = useRef(true);
  const mobileThreadRef = useRef(false);
  const busyRef = useRef(false); // enviando, pausando/reactivando o refresco manual
  const messagesRef = useRef<Message[]>([]);
  // Sube cuando una acción local (enviar, pausar/reactivar) ya parcheó la
  // lista: si un auto-refresco que salió antes vuelve después, su lista
  // vieja se descarta en vez de pisar el parche.
  const mutationSeqRef = useRef(0);
  const configKnownRef = useRef(false);
  const setFollowing = (v: boolean) => { followingRef.current = v; setFollowingThread(v); };
  const stampUpdated = () => {
    const t = Date.now();
    lastUpdatedRef.current = t;
    setLastUpdatedAt(t);
    setNow(t);
  };
  // Hilo abierto AHORA: si la persona cambia de conversación mientras un
  // envío está en vuelo, la respuesta no debe pegarse en el hilo nuevo ni
  // borrar el borrador que ya esté escribiendo ahí.
  const selectedIdRef = useRef<string | null>(null);
  useEffect(() => { selectedIdRef.current = selectedId; }, [selectedId]);
  useEffect(() => { mobileThreadRef.current = mobileThread; }, [mobileThread]);
  useEffect(() => { autoRefreshRef.current = autoRefresh; }, [autoRefresh]);
  useEffect(() => { busyRef.current = sending || toggling || refreshing; }, [sending, toggling, refreshing]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);
  // Primera carga buena de la lista: desde ahí corre el «última
  // actualización». Los parches locales posteriores no lo mueven.
  useEffect(() => {
    if (data && lastUpdatedRef.current === null) stampUpdated();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const conversations = useMemo(() => data?.conversations ?? [], [data]);
  // Total/truncated mandan del servidor; sin campo (servidor viejo) el
  // total se desconoce y el recorte solo es posible al llenar el tope.
  const totalConversations = typeof data?.total === 'number' && Number.isFinite(data.total)
    ? Math.max(data.total, conversations.length) : null;
  const listTruncated = data?.truncated ?? conversations.length >= 200;
  const listTruncationKnown = typeof data?.truncated === 'boolean';
  const selected = conversations.find((c) => c.id === selectedId) ?? null;

  // Conteos honestos sobre los hilos CARGADOS (tope 200 de la API): las
  // cerradas no cuentan como IA ni como humano (nadie atiende ahí), una
  // pendiente cuenta como humano aunque la IA no esté pausada, y «IA en
  // hilo» es solo el permiso del hilo: si el motor global no responde, el
  // rótulo de abajo lo dice y hoy atiende una persona igual.
  const counts = useMemo(() => ({
    all: conversations.length,
    // Cola humana: esperando persona (no solo status pending).
    pending: conversations.filter(waitingHuman).length,
    messenger: conversations.filter((c) => !isEmail(c)).length,
    email: conversations.filter(isEmail).length,
    ai: conversations.filter(aiHandling).length,
    human: conversations.filter(needsHuman).length,
    unread: conversations.filter((c) => unreadOf(c) > 0).length,
    unreadTotal: conversations.reduce((n, c) => n + unreadOf(c), 0),
    closed: conversations.filter(isClosedConv).length,
  }), [conversations]);

  const filtered = useMemo(() => {
    const q = normalize(query.trim());
    // Esperando persona primero (la que más lleva esperando arriba),
    // igual que ordena el servidor; se reordena aquí para que un parche
    // local (responder/devolver) mueva el hilo de inmediato.
    const ordered = [...conversations].sort((a, b) => {
      const wa = waitingHuman(a) ? 0 : 1;
      const wb = waitingHuman(b) ? 0 : 1;
      if (wa !== wb) return wa - wb;
      if (wa === 0) {
        const ta = parseTime(waitingSinceOf(a)) ?? Number.POSITIVE_INFINITY;
        const tb = parseTime(waitingSinceOf(b)) ?? Number.POSITIVE_INFINITY;
        if (ta !== tb) return ta - tb;
      }
      return (parseTime(lastAtOf(b)) ?? 0) - (parseTime(lastAtOf(a)) ?? 0);
    });
    return ordered.filter((c) => {
      if (filter === 'pending' && !waitingHuman(c)) return false;
      if (filter === 'messenger' && isEmail(c)) return false;
      if (filter === 'email' && !isEmail(c)) return false;
      if (filter === 'ai' && !aiHandling(c)) return false;
      if (filter === 'human' && !needsHuman(c)) return false;
      if (filter === 'unread' && unreadOf(c) === 0) return false;
      if (!q) return true;
      const haystack = normalize([
        nameOf(c), c.lastMessage ?? c.last_message ?? '',
        isEmail(c) ? 'correo email' : 'messenger facebook',
        attentionLabel(c), STATUS_LABEL[c.status ?? ''] ?? '',
      ].join(' '));
      return haystack.includes(q);
    });
  }, [conversations, filter, query]);

  const win = useMemo(() => windowInfo(messages, now), [messages, now]);
  const hasQueuedTest = messages.some((m) => m.delivery === 'queued_test');
  // La API devuelve los 500 mensajes MÁS RECIENTES (orden cronológico) y
  // dice si quedó historial fuera (messagesTruncated). Si hay un entrante
  // cargado, es el último entrante real (uno más nuevo estaría entre los
  // más recientes): ventana abierta/vencida es un dato firme y vencida
  // bloquea. Solo sin ningún entrante cargado y con recorte la ventana es
  // desconocida (el último entrante pudo quedar fuera): ahí no se bloquea
  // con un dato incompleto y el servidor valida con el entrante real,
  // registrando failed sin fingir envío si ya venció.
  const windowUnknown = threadTruncated && win.state === 'none';
  // Motor IA: configured=false NO siempre es «sin clave»: el mode del
  // servidor distingue sin clave / clave no utilizable / demo bloquea, y
  // solo en el primer caso se afirma saldo+sin clave. Sin dato (rol sin
  // acceso admin) tampoco se afirma que la IA responde.
  const aiMotorOff = aiMotor !== null && (!aiMotor.configured || !aiMotor.enabled);
  const aiMotorReason: 'sin_clave' | 'no_utilizable' | 'demo' | 'apagado' | 'otro' | null =
    aiMotor === null || !aiMotorOff ? null
      : !aiMotor.configured
        ? aiMotor.mode.includes('sin clave') ? 'sin_clave'
          : aiMotor.mode.includes('no utilizable') ? 'no_utilizable'
            : aiMotor.mode.includes('demo bloquea') ? 'demo' : 'otro'
        : 'apagado';
  const aiMotorOffLabel = aiMotorReason === 'sin_clave' ? 'motor sin clave (apagada)'
    : aiMotorReason === 'no_utilizable' ? 'clave no utilizable (apagada)'
      : aiMotorReason === 'demo' ? 'demo bloquea el motor (apagada)'
        : aiMotorReason === 'apagado' ? 'motor apagado en Sistema'
          : 'motor no utilizable (apagada)';
  const configuredForSelected = selected
    ? (isEmail(selected) ? channelConfig.email : channelConfig.messenger)
    : null;
  const noTokenKnown = configuredForSelected === false;
  // Hilo aún cargando o con error y sin mensajes: la ventana no se conoce
  // todavía; decir «sin abrir» sería inventar que la paciente no escribió.
  // Se bloquea el envío igual, pero nombrado como sin confirmar.
  const windowPending = !!selected && !isEmail(selected) && messages.length === 0
    && (threadLoading || !!threadError);
  const windowBlocked = !!selected && !isEmail(selected) && !windowUnknown
    && (windowPending || win.state === 'expired' || win.state === 'none');
  const isClosed = selected?.status === 'closed';
  // El servidor rechaza responder en cerrada (409) y Messenger rechaza fuera
  // de ventana: no se ofrece un botón que solo registraría un fallo.
  const replyBlocked = isClosed || windowBlocked;

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  async function loadChannelConfig() {
    // Si una reconfirmación falla DESPUÉS de haber leído bien una vez, el
    // estado anterior se conserva pero marcado como sin reconfirmar
    // (configStale): mostrarlo como fresco prometería de más. Si nunca se
    // pudo leer (rol sin acceso admin), sigue «sin dato», sin stale.
    let ok = true;
    try {
      const list = await adminApi.integrations<Integration[]>();
      if (Array.isArray(list)) {
        const find = (p: string) => list.find((i) => i.provider === p);
        setChannelConfig({
          messenger: find('messenger')?.configured ?? null,
          email: find('resend')?.configured ?? null,
          messengerStatus: find('messenger')?.status ?? null,
          emailStatus: find('resend')?.status ?? null,
          messengerDetail: find('messenger')?.detail ?? null,
          emailDetail: find('resend')?.detail ?? null,
        });
        configKnownRef.current = true;
      } else ok = false;
    } catch { ok = false; /* sin permiso o sin dato: se deja null y manda queued_test */ }
    try {
      const r = await adminApi.aiSettings<{
        configured: boolean; mode: string; settings: { enabled?: boolean; model?: string };
      }>();
      setAiMotor({
        configured: r.configured === true,
        enabled: r.settings?.enabled === true,
        mode: r.mode ?? '',
        model: r.settings?.model || 'deepseek-flash',
      });
      configKnownRef.current = true;
    } catch { ok = false; /* sin permiso admin: el badge del hilo se queda como dato del hilo */ }
    setConfigStale(!ok && configKnownRef.current);
  }
  useEffect(() => { void loadChannelConfig(); }, []);
  useEffect(() => {
    let vivo = true;
    void (async () => {
      const [metaR, hoursR] = await Promise.allSettled([
        adminApi.meta<{ clinics?: MetaClinic[]; doctors?: MetaDoctor[]; services?: MetaService[] }>(),
        adminApi.businessHours<{ businessHours?: BusinessHour[] }>(),
      ]);
      if (!vivo) return;
      const meta = metaR.status === 'fulfilled' ? metaR.value : null;
      const service = (meta?.services ?? []).find(isActiveRow) ?? null;
      const doctor = (meta?.doctors ?? []).find(
        (d) => isActiveRow(d) && (!service?.doctorId || d.id === service.doctorId),
      ) ?? null;
      const clinic = (meta?.clinics ?? []).find(
        (cl) => isActiveRow(cl) && (!service?.clinicId || cl.id === service.clinicId),
      ) ?? null;
      const hours = hoursR.status === 'fulfilled' ? (hoursR.value.businessHours ?? []) : [];
      const ownHours = clinic?.id
        ? hours.filter((h) => !h.clinicId || h.clinicId === clinic.id)
        : hours;
      setQuickFacts({
        serviceName: service?.name ?? null,
        serviceDescription: service?.description ?? null,
        priceCents: service?.priceCents ?? service?.price_cents ?? null,
        currency: service?.currency ?? null,
        doctorName: doctor?.fullName ?? doctor?.full_name ?? null,
        address: [clinic?.address, clinic?.city].filter(Boolean).join(', ') || null,
        phone: clinic?.phone ?? null,
        ...scheduleLabels(ownHours),
      });
    })();
    return () => { vivo = false; };
  }, []);

  function patchConversation(id: string, patch: Partial<Conversation>) {
    // total/truncated del servidor se conservan: parchear un hilo no
    // cambia cuántos chats hay ni si la lista venía recortada.
    setData((prev) => prev
      ? { ...prev, conversations: prev.conversations.map((c) => (c.id === id ? { ...c, ...patch } : c)) }
      : prev);
  }

  // background=true es el auto-refresco: si ya hay mensajes en pantalla y
  // la recarga falla, no se pinta error de hilo ni se bloquea responder
  // (la ventana ya se conocía); el fallo se reporta en el aviso de
  // auto-refresco. Sin mensajes cargados sí es error de hilo normal.
  async function loadThread(id: string, silent = false, background = false): Promise<boolean> {
    const req = ++threadReq.current;
    if (!silent) { setMessages([]); messagesRef.current = []; setThreadTruncated(false); setThreadLoading(true); setFollowing(true); }
    setThreadError(null);
    try {
      const r = await adminApi.conversationMessages<{
        conversation?: Conversation; messages: Message[];
        messagesTruncated?: boolean; truncated?: boolean;
      }>(id);
      if (threadReq.current !== req) return false; // llegó tarde: ya hay otro hilo abierto
      const fresh = r.messages ?? [];
      if (silent) {
        // Carrera envío/auto-refresco: un saliente recién registrado en
        // pantalla puede no venir aún en esta respuesta si el GET salió
        // antes de que el POST lo guardara. Se conserva solo ese saliente
        // reciente; el resto manda el servidor (incluido el recorte 500).
        const freshIds = new Set(fresh.map((m) => m.id));
        const recentLocal = messagesRef.current.filter((m) =>
          !freshIds.has(m.id) && m.direction === 'outbound'
          && (parseTime(m.createdAt ?? m.created_at) ?? 0) > Date.now() - 120_000);
        setMessages(recentLocal.length ? [...fresh, ...recentLocal] : fresh);
      } else {
        setMessages(fresh);
      }
      setThreadTruncated(r.messagesTruncated ?? r.truncated ?? fresh.length >= 500);
      if (r.conversation) {
        const { patientName: _pn, lastMessage: _lm, ...rest } = r.conversation;
        // Abrir limpia el sin-leer, pero leer NO atiende: la cola se
        // parchea con el waiting_human fresco del servidor (una pausada
        // con entrante sin responder sigue esperando aunque ya se vio).
        // Sin flag del servidor se conserva el estado anterior en vez de
        // inventar que ya no espera.
        const serverWaiting = flag(rest.waitingHuman ?? rest.waiting_human);
        patchConversation(id, {
          ...rest,
          ...(serverWaiting !== null
            ? {
                waitingHuman: serverWaiting && rest.status !== 'closed',
                waitingSince: serverWaiting ? waitingSinceOf(rest as Conversation) : null,
              }
            : {}),
        });
      }
      return true;
    } catch (e) {
      if (threadReq.current === req) {
        if (background && messagesRef.current.length > 0) setAutoError(errMsg(e));
        else setThreadError(errMsg(e));
      }
      return false;
    } finally {
      if (threadReq.current === req) setThreadLoading(false);
    }
  }

  // Ningún hilo se abre solo, ni en escritorio: abrirlo (GET messages)
  // limpia su sin-leer, y auto-abrir el primero marcaba leída a la
  // paciente que más llevaba esperando sin que nadie la hubiera elegido
  // ni visto. La lista manda y la persona elige; el panel derecho pide
  // elegir una conversación mientras tanto.
  useEffect(() => { if (selectedId) void loadThread(selectedId); }, [selectedId]);
  useEffect(() => {
    // Solo se baja al final si la persona va siguiendo el hilo: si está
    // leyendo historial, un mensaje nuevo no le mueve el scroll.
    if (!followingRef.current) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, mobileThread]);

  function openConversation(id: string) {
    // El borrador es de este hilo: al cambiar de paciente se limpia para
    // no guardar la respuesta en la conversación equivocada.
    if (id !== selectedId) setReply('');
    // Abrir = GET messages (efecto de selectedId), que limpia el sin-leer
    // en servidor y parchea el badge. Si es el hilo ya seleccionado (p. ej.
    // volver de la lista en móvil tras un Actualizar), el efecto no se
    // repite: se recarga el hilo aquí para que el GET limpie el badge.
    if (id === selectedId) void loadThread(id, true);
    setFollowing(true);
    setSelectedId(id);
    setMobileThread(true);
    setLastNotice((n) => (n?.conversationId === id ? n : null));
  }

  async function refreshAll() {
    // Manual sí corre con la pestaña visible o el auto-refresco pausado
    // (es gesto explícito), pero nunca encima de un envío/pausa en vuelo
    // ni de otro refresco: dos lecturas en carrera podrían pisar parches.
    if (sendingRef.current || toggling) {
      toast('Espera a que termine el envío o el cambio de IA y vuelve a actualizar.', 'info');
      return;
    }
    if (refreshInFlightRef.current) return; // ya se está actualizando
    refreshInFlightRef.current = true;
    setRefreshing(true);
    try {
      const [r] = await Promise.all([
        adminApi.conversations<ConversationsResponse>(),
        loadChannelConfig(),
      ]);
      setData(r);
      stampUpdated();
      failuresRef.current = 0;
      setAutoFailures(0);
      setAutoError(null);
      // Recargar el hilo lo marca leído en servidor: solo si se está
      // viendo (escritorio o hilo abierto en móvil), no desde la lista.
      // Se revalida el hilo abierto tras el await: si la persona cambió
      // de conversación mientras tanto, no se recarga el anterior.
      const openId = selectedIdRef.current;
      if (openId && (mobileThreadRef.current || window.matchMedia('(min-width: 1024px)').matches)) {
        setFollowing(true);
        await loadThread(openId, true);
      }
    } catch (e) { toast(errMsg(e), false); }
    finally { refreshInFlightRef.current = false; setRefreshing(false); }
  }

  // Un ciclo de auto-refresco. Devuelve sin hacer nada (y sin contar como
  // fallo) si no es seguro correr: pausado a mano, pestaña oculta, sin
  // conexión, otro refresco en vuelo, o envío/pausa de IA en curso. El
  // borrador de respuesta y la búsqueda nunca se tocan.
  async function runAutoRefresh() {
    if (!autoRefreshRef.current || refreshInFlightRef.current) return;
    if (document.visibilityState !== 'visible' || !navigator.onLine) return;
    if (busyRef.current || sendingRef.current) return;
    // El regreso a la pestaña y el temporizador pueden coincidir: un solo
    // intento cada pocos segundos basta.
    if (Date.now() - lastAutoAttemptRef.current < 5_000) return;
    lastAutoAttemptRef.current = Date.now();
    refreshInFlightRef.current = true;
    setAutoRefreshing(true);
    const mutationAtStart = mutationSeqRef.current;
    try {
      const r = await adminApi.conversations<ConversationsResponse>();
      // Si mientras leía la persona envió o pausó/reactivó la IA, esta
      // lista es anterior a ese parche: se descarta y el siguiente ciclo
      // trae la fresca. No se cuenta como fallo ni se mueve el sello.
      if (mutationSeqRef.current !== mutationAtStart) return;
      setData(r);
      stampUpdated();
      failuresRef.current = 0;
      setAutoFailures(0);
      setAutoError(null);
      cycleRef.current += 1;
      if (cycleRef.current % CONFIG_REFRESH_EVERY === 0) await loadChannelConfig();
      // Hilo abierto: solo si se está viendo Y siguiendo el final. Si la
      // persona lee historial más arriba, no se recarga: el badge sin
      // leer avisa y nada se marca leído sin verse. La comprobación y la
      // llamada van juntas (sin await en medio) para no recargar un hilo
      // que se acaba de dejar.
      const openId = selectedIdRef.current;
      const viewing = mobileThreadRef.current
        || window.matchMedia('(min-width: 1024px)').matches;
      if (openId && viewing && followingRef.current && !sendingRef.current) {
        await loadThread(openId, true, true);
      }
    } catch (e) {
      // Sin toast: el aviso fijo de auto-refresco lo dice una vez y la
      // espera crece (30 s, 60 s, 90 s, 120 s) para no martillar.
      failuresRef.current = Math.min(failuresRef.current + 1, AUTO_REFRESH_MAX_MULTIPLIER);
      setAutoFailures(failuresRef.current);
      setAutoError(errMsg(e));
    } finally {
      refreshInFlightRef.current = false;
      setAutoRefreshing(false);
    }
  }
  const runAutoRefreshRef = useRef(runAutoRefresh);
  runAutoRefreshRef.current = runAutoRefresh;

  useEffect(() => {
    if (!autoRefresh) return;
    let cancelled = false;
    let timer: number | undefined;
    const schedule = () => {
      if (cancelled) return;
      const mult = Math.min(Math.max(failuresRef.current, 1), AUTO_REFRESH_MAX_MULTIPLIER);
      timer = window.setTimeout(() => {
        void runAutoRefreshRef.current().finally(schedule);
      }, AUTO_REFRESH_MS * mult);
    };
    schedule();
    // Al volver a la pestaña o recuperar conexión, si el dato ya pasó del
    // intervalo se refresca de una vez en vez de esperar el temporizador
    // (que con la pestaña oculta no corre el ciclo).
    const catchUp = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      const last = lastUpdatedRef.current;
      if (last === null || Date.now() - last >= AUTO_REFRESH_MS) {
        void runAutoRefreshRef.current();
      }
    };
    document.addEventListener('visibilitychange', catchUp);
    window.addEventListener('online', catchUp);
    // Al reanudar a mano tras una pausa, si el dato ya es viejo se
    // refresca de una vez. En el primer montaje no: la carga inicial de
    // useLoad ya va en vuelo y duplicarla no aporta.
    if (lastUpdatedRef.current !== null) catchUp();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', catchUp);
      window.removeEventListener('online', catchUp);
    };
  }, [autoRefresh]);

  // action 'pause': pausar a Inés y atender yo (queda esperando persona
  // hasta responder). action 'resume': «Ya atendí · devolver a Inés»,
  // reactiva solo este hilo y limpia el pendiente. Sin action, alterna
  // según la pausa actual.
  async function toggleAi(action?: 'pause' | 'resume') {
    if (!selected || toggling) return;
    // Pausar/reactivar en el servidor pisa el estado a pending/open: en una
    // conversación cerrada eso la reabriría sin decirlo. No se ofrece.
    if (selected.status === 'closed') {
      toast('Esta conversación está cerrada; pausar o reactivar la IA la reabriría, así que no se hace desde aquí.', false);
      return;
    }
    const resume = action ? action === 'resume' : isPaused(selected);
    setToggling(true);
    try {
      type ToggleResult = { detail?: string; conversation?: Conversation; waitingHuman?: boolean };
      let r: ToggleResult;
      if (!resume) {
        r = await adminApi.pauseAi<ToggleResult>(selected.id);
      } else {
        try {
          r = await adminApi.resumeAi<ToggleResult>(selected.id);
        } catch (e) {
          // Mensaje nuevo sin responder: el servidor frena la devolución
          // (Inés no contesta mensajes ya guardados). Solo se fuerza si
          // la persona confirma que ya la atendió fuera del panel.
          if (!(e instanceof ApiError) || e.code !== 'unanswered_message') throw e;
          if (!confirm('Hay un mensaje de la paciente sin respuesta de una persona en este hilo.\n\nSi la devuelves a Inés, ese mensaje queda sin contestar (Inés solo responde el siguiente que escriba) y sale de la cola de espera.\n\n¿Ya la atendiste fuera del panel (teléfono o en persona) y quieres devolverla igual?')) {
            toast('No se devolvió a Inés: sigue esperando persona hasta que le respondas desde aquí.', 'info');
            return;
          }
          r = await adminApi.resumeAi<ToggleResult>(selected.id, true);
        }
      }
      mutationSeqRef.current += 1;
      if (r.conversation) {
        const { patientName: _pn, lastMessage: _lm, ...rest } = r.conversation;
        patchConversation(selected.id, {
          ...rest,
          waitingHuman: r.waitingHuman ?? !resume,
          waitingSince: resume ? null
            : waitingSinceOf(rest as Conversation) ?? waitingSinceOf(selected) ?? new Date().toISOString(),
        });
      } else {
        patchConversation(selected.id, {
          aiPaused: resume ? 0 : 1,
          status: resume ? 'open' : 'pending',
          waitingHuman: !resume,
          waitingSince: resume ? null : waitingSinceOf(selected) ?? new Date().toISOString(),
        });
      }
      // El servidor no promete que Inés responda si ai_enabled sigue
      // apagado o el motor global no puede (sin clave/no utilizable/demo/
      // apagado en Sistema): en esos casos manda el texto honesto de aquí.
      toast(resume && !aiFlagKnown(selected)
        ? 'Ya atendiste y el pendiente se limpió, pero no se pudo confirmar si la IA está activada en este hilo: verifica antes de dejarla sola.'
        : resume && !aiEnabled(selected)
          ? 'Ya atendiste y el pendiente se limpió, pero la IA sigue desactivada en este hilo: sigue atendiendo una persona.'
        : resume && aiMotorOff
          ? `Ya atendiste: devuelta a Inés en este hilo, pero el motor sigue sin responder (${aiMotorOffLabel}): hoy atiende una persona.`
          : resume && aiMotor === null
            ? 'Ya atendiste: devuelta a Inés en este hilo; el estado del motor no se pudo consultar aquí (solo administración lo ve en IA e integraciones).'
            : r.detail ?? (resume
              ? 'Ya atendiste: conversación devuelta a Inés en este hilo.'
              : 'Inés pausada: queda esperando persona y respondes tú.'));
    } catch (e) { toast(errMsg(e), false); }
    finally { setToggling(false); }
  }

  function insertQuickReply(text: string) {
    setReply((prev) => (prev.trim() ? `${prev.replace(/\s+$/, '')}\n\n${text}` : text));
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    });
  }

  async function send() {
    const body = reply.trim();
    if (!selected || !body || sending || sendingRef.current || replyBlocked) return;
    if (body.length > MAX_REPLY) {
      toast(`El mensaje es demasiado largo (máx. ${MAX_REPLY} caracteres).`, false);
      return;
    }
    sendingRef.current = true;
    setSending(true);
    try {
      const r = await adminApi.replyConversation<{
        ok?: boolean; sent?: boolean; detail?: string; delivery?: string;
        providerStatus?: string; message?: Message | null;
        conversation?: Conversation | null; waitingHuman?: boolean;
      }>(selected.id, { body });
      // Solo sent=true + delivery 'sent' es envío confirmado.
      // accepted_by_zapier = Zapier aceptó, entrega no confirmada;
      // queued_test = demo/sin configurar; failed = el canal no confirmó.
      const sent = r.sent === true && r.delivery === 'sent';
      const acceptedByZapier = r.delivery === 'accepted_by_zapier';
      const detail = r.detail ?? (sent
        ? 'Mensaje enviado y confirmado por el canal.'
        : r.delivery === 'queued_test'
          ? 'Mensaje guardado en cola de prueba: no se envió a la paciente.'
          : 'No se envió a la paciente: el canal no confirmó el envío.');
      setLastNotice({ conversationId: selected.id, delivery: r.delivery, sent, detail });
      // Toast según delivery real: sent verde, accepted_by_zapier y
      // queued_test ámbar, failed rojo. Nunca verde sin confirmación.
      toast(detail, sent ? true : r.delivery === 'queued_test' || acceptedByZapier ? 'info' : false);
      const stillOpen = selectedIdRef.current === selected.id;
      // Si el canal falló, el texto se conserva para corregir/reintentar;
      // enviado o en cola de prueba ya quedó registrado y se limpia (solo
      // si sigue en este hilo: el borrador de otro hilo no se toca).
      // Solo se limpia si el borrador sigue siendo el texto enviado: si la
      // persona cambió de hilo, volvió y ya escribió otra cosa, eso no se
      // borra aunque la respuesta llegue con este hilo abierto otra vez.
      if (stillOpen && (sent || acceptedByZapier || r.delivery === 'queued_test')) {
        setReply((prev) => (prev.trim() === body ? '' : prev));
      }
      mutationSeqRef.current += 1;
      // Responder como persona pausa a Inés en este hilo (servidor, antes
      // de enviar) y limpia el pendiente solo si el canal confirmó o
      // aceptó: se parchea con la conversación fresca del servidor; sin
      // ella, la misma regla derivada, nunca inventar «ya no espera».
      const delivered = sent || acceptedByZapier;
      const convPatch: Partial<Conversation> = r.conversation
        ? (() => {
            const { patientName: _pn, lastMessage: _lm, ...rest } = r.conversation;
            return {
              ...rest,
              waitingHuman: r.waitingHuman ?? waitingHuman({ ...selected, ...rest }),
              waitingSince: (r.waitingHuman ?? false) ? waitingSinceOf(selected) : null,
            };
          })()
        : {
            aiPaused: 1,
            status: delivered && selected.status === 'pending' ? 'open' : selected.status,
            waitingHuman: r.waitingHuman ?? !delivered,
            waitingSince: delivered ? null : waitingSinceOf(selected),
          };
      if (r.message?.id) {
        const msg: Message = { ...r.message, delivery: r.delivery };
        if (stillOpen) {
          setFollowing(true);
          setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
        }
        patchConversation(selected.id, {
          ...convPatch,
          lastMessage: body,
          lastMessageAt: msg.createdAt ?? msg.created_at ?? new Date().toISOString(),
        });
      } else {
        patchConversation(selected.id, convPatch);
        if (stillOpen) await loadThread(selected.id, true);
      }
    } catch (e) { toast(errMsg(e), false); }
    finally { sendingRef.current = false; setSending(false); }
  }

  // Verde solo si el hilo permite IA Y el motor global puede responder
  // (clave utilizable + encendido, confirmado por ai-settings). Con el
  // motor apagado/sin clave, o sin dato del motor, el badge va en oro y
  // nombra el motivo real según el mode del servidor: no miente.
  const aiBadgeLabel = (c: Conversation): string =>
    !aiHandling(c) ? attentionLabel(c)
      : aiMotorOff ? `IA en hilo · ${aiMotorOffLabel}`
        : aiMotor === null ? 'IA en hilo · motor sin dato'
          : 'IA en hilo · motor encendido sin verificar en vivo';

  const FILTERS: { id: Filter; label: string; count: number }[] = [
    { id: 'all', label: 'Todas', count: counts.all },
    { id: 'pending', label: 'Esperando persona', count: counts.pending },
    { id: 'unread', label: 'Sin leer', count: counts.unread },
    { id: 'human', label: 'Atiende humano', count: counts.human },
    { id: 'ai', label: 'IA en hilo', count: counts.ai },
    { id: 'messenger', label: 'Messenger', count: counts.messenger },
    { id: 'email', label: 'Correo', count: counts.email },
  ];

  // «Enviar» solo cuando el canal puede confirmar; sin credenciales (o con
  // historial queued_test y sin dato de canal) se nombra cola de prueba, y
  // cerrada/fuera de ventana el botón se deshabilita con el motivo.
  const sendLabel = isClosed
    ? 'Conversación cerrada'
    : windowPending
      ? (threadError ? 'Hilo sin cargar' : 'Cargando hilo…')
      : windowBlocked
        ? 'Ventana de 24 h cerrada'
        : noTokenKnown || (configuredForSelected === null && hasQueuedTest)
          ? 'Guardar en cola de prueba'
          : 'Enviar respuesta';

  return (
    <div className="wa-root">
      <div className={mobileThread ? 'hidden lg:block' : undefined}>
        <PageHeader title="Conversaciones" desc="Chats de Messenger y correo, como WhatsApp: elige una paciente a la izquierda y responde a la derecha. Esperando persona va primero."
          actions={<div className="flex flex-wrap gap-2">
            <Button variant="outline" aria-pressed={!autoRefresh} onClick={() => setAutoRefresh((v) => !v)}>{autoRefresh ? <><Pause className="size-4" /> Pausar auto-refresco</> : <><Play className="size-4" /> Reanudar auto-refresco</>}</Button>
            <Button variant="outline" loading={refreshing} onClick={() => void refreshAll()}><RefreshCw className="size-4" /> Actualizar</Button>
          </div>} />
        <div className="mb-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => setFilter('pending')} className="wa-pill" style={counts.pending?{background:'#b91c1c',color:'#fff'}:undefined}>Esperando persona: {counts.pending}</button>
          <button type="button" onClick={() => setFilter('unread')} className="wa-pill">Sin leer: {counts.unreadTotal}</button>
          <button type="button" onClick={() => setFilter('ai')} className="wa-pill"><Bot className="size-4" /> {aiMotor && !aiMotorOff ? 'Inés atiende' : 'IA en hilo'}: {counts.ai}</button>
          <button type="button" onClick={() => setFilter('human')} className="wa-pill"><UserRound className="size-4" /> Humano: {counts.human}</button>
        </div>
        <details className="a-muted mb-3 text-xs leading-relaxed">
          <summary className="cursor-pointer font-semibold">Estado de canales e IA</summary>
          <p className="mt-2">Messenger: {channelConfig.messenger===null ? 'sin dato aquí' : (channelConfig.messengerDetail ?? (channelConfig.messenger ? 'configurado, sin verificar en vivo' : 'no puede enviar de verdad'))} · Correo: {channelConfig.email===null ? 'sin dato aquí' : (channelConfig.emailDetail ?? (channelConfig.email ? 'configurado, sin verificar en vivo' : 'no puede enviar de verdad'))} · IA: {aiMotor===null?'sin dato aquí':aiMotorOff?aiMotorOffLabel:'encendida, sin verificar en vivo'}{configStale?' · última lectura sin reconfirmar':''}</p>
          <p>{autoRefreshing?'Actualizando… · ':''}Auto-refresco cada 30 s{autoFailures?` · fallos seguidos: ${autoFailures}`:''} con pestaña visible. Última actualización: {lastUpdatedAt ? fmtWhen(new Date(lastUpdatedAt).toISOString()) : 'sin confirmar'}. Solo relee la plataforma; no garantiza mensajes nuevos de Messenger.</p>
          {autoError && <p className="font-semibold text-red-700">No se pudo auto-actualizar: {autoError}</p>}
          {channelConfig.messenger===false && <p><b>Messenger no puede enviar de verdad:</b> respuestas quedan en cola de prueba y no llegan a la paciente.</p>}
        </details>
      </div>

      <LoadState loading={loading} error={error} hasData={!!data} onRetry={() => void reload()} empty={conversations.length===0} emptyTitle="Sin conversaciones todavía" emptyDesc="Cuando alguien escriba por Messenger o correo, el chat aparecerá aquí.">
        <div className="wa-shell">
          <section aria-label="Lista de conversaciones" className={`wa-list ${mobileThread?'hidden lg:flex':'flex'}`}>
            <div className="wa-list-head">
              <div className="relative">
                <Search className="a-muted pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2" />
                <Input className="wa-search pl-11 pr-11" type="text" inputMode="search" autoComplete="off" value={query} placeholder="Buscar paciente o mensaje…" aria-label="Buscar conversaciones" onChange={(e)=>setQuery(e.target.value)} />
                {query && <button type="button" aria-label="Limpiar búsqueda" onClick={()=>setQuery('')} className="absolute right-1 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full"><X className="size-4" /></button>}
              </div>
              <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Filtrar conversaciones">
                {FILTERS.map(f=><button key={f.id} type="button" aria-pressed={filter===f.id} onClick={()=>setFilter(f.id)} className={`wa-chip ${filter===f.id?'wa-chip-on':''}`}>{f.label} · {f.count}</button>)}
              </div>
              <p className="a-muted mt-1 text-[11px]">{filtered.length} de {conversations.length} chats cargados{totalConversations!==null?` · ${totalConversations} en total`:''}</p>
              {listTruncated && (
                <p role="status" className="mt-1 rounded-lg bg-amber-50 px-2 py-1.5 text-[11px] font-semibold text-amber-900">
                  {listTruncationKnown && totalConversations!==null
                    ? `Lista recortada: se cargaron ${conversations.length} de ${totalConversations} chats (esperando persona primero). La búsqueda, los filtros y los conteos son solo de los cargados; puede haber chats más antiguos fuera de la lista.`
                    : 'La lista llegó al tope de 200 chats cargados y puede haber más antiguos fuera de ella; la búsqueda, los filtros y los conteos son solo de los cargados.'}
                </p>
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {filtered.length===0 ? <div className="px-5 py-10 text-center"><p className="font-serif text-lg">Ningún chat coincide</p><Button size="sm" variant="outline" className="mt-4" onClick={()=>{setQuery('');setFilter('all');}}>Ver todas</Button></div> :
              <ul>{filtered.map(c=>{const unread=unreadOf(c);const lastAt=lastAtOf(c);return <li key={c.id}>
                <button type="button" onClick={()=>openConversation(c.id)} aria-current={c.id===selectedId?'true':undefined} className={`wa-row ${c.id===selectedId?'wa-row-on':''}`}>
                  <span className="wa-avatar" aria-hidden="true">{initialsOf(nameOf(c))}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2"><b className="truncate">{nameOf(c)}</b><span className={`shrink-0 text-[11px] ${unread?'font-bold text-[#128c7e]':'a-muted'}`}>{lastAt?clockOf(lastAt):''}</span></span>
                    <span className="mt-0.5 flex items-center justify-between gap-2">
                      <span className={`truncate text-sm ${unread?'font-semibold':'a-muted'}`}>{c.lastMessage ?? c.last_message ?? 'Sin mensajes'}</span>
                      {unread>0 && <span className="wa-unread" aria-label={`${unread} sin leer`}>{unread}</span>}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px]">
                      <span className={waitingHuman(c)?'font-bold text-red-700':'a-muted'}>{shortStatus(c)}</span>
                      <span className="a-muted">· {isEmail(c)?'Correo':'Messenger'}{lastAt?` · ${relTime(lastAt,now)}`:''}</span>
                    </span>
                  </span>
                </button></li>;})}</ul>}
            </div>
          </section>

          <section aria-label="Conversación abierta" className={`wa-thread ${mobileThread?'flex':'hidden lg:flex'}`}>
            {selected ? <>
              <header className="wa-thread-head">
                <button type="button" aria-label="Volver a la lista" onClick={()=>setMobileThread(false)} className="grid size-11 shrink-0 place-items-center rounded-full lg:hidden"><ArrowLeft className="size-5" /></button>
                <span className="wa-avatar wa-avatar-light" aria-hidden="true">{initialsOf(nameOf(selected))}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold leading-tight">{nameOf(selected)}</p>
                  <p className="truncate text-xs opacity-90">{shortStatus(selected)} · {isEmail(selected)?'Correo':'Messenger'}{lastAtOf(selected)?` · última actividad ${relTime(lastAtOf(selected),now)}`:''}</p>
                </div>
                {!isClosed && <div className="flex shrink-0 gap-2">
                  {!isPaused(selected) && attentionOf(selected)!=='disabled' && <button type="button" disabled={toggling} onClick={()=>void toggleAi('pause')} className="wa-head-btn"><Pause className="size-4" /><span className="hidden sm:inline">Pausar a Inés</span><span className="sm:hidden">Pausar</span></button>}
                  {(isPaused(selected)||waitingHuman(selected)) && <button type="button" disabled={toggling} onClick={()=>void toggleAi('resume')} className="wa-head-btn wa-head-btn-main"><Play className="size-4" /><span className="hidden sm:inline">Ya atendí · devolver a Inés</span><span className="sm:hidden">Devolver</span></button>}
                </div>}
              </header>

              <details className="wa-status">
                <summary>{waitingHuman(selected)?'Esperando persona · ':''}{aiBadgeLabel(selected)}{!isEmail(selected)?` · Ventana 24 h: ${windowPending?'sin confirmar':win.state==='open'||win.state==='soon'?`quedan ${durationLabel(win.remainingMs)}`:win.state==='expired'?'cerrada':windowUnknown?'sin confirmar':'sin abrir'}`:' · Correo sin ventana 24 h'} <span className="underline">ver detalle</span></summary>
                <div className="mt-2 space-y-1">
                  <p>{isClosed?'Conversación cerrada: nadie atiende aquí.':waitingHuman(selected)?`Esperando persona${waitingSinceOf(selected)?` desde ${fmtWhen(waitingSinceOf(selected)!)}`:''}. `:''}{attentionOf(selected)==='ai'?(aiMotorOff?'Este hilo permite IA, pero el motor no responde: hoy atiende una persona.':aiMotor===null?'Este hilo permite IA; estado del motor sin dato aquí.':'Inés puede responder en este hilo. Al responder tú, se pausa aquí.'):attentionOf(selected)==='paused'?'Inés está pausada solo en esta conversación.':attentionOf(selected)==='disabled'?'IA desactivada en este hilo; atiende una persona.':'IA sin confirmar en este hilo; trátalo como atención humana.'}</p>
                  {!isEmail(selected) && <p>{windowPending?'Cargando mensajes para confirmar la ventana.':win.lastInboundAt&&win.expiresAt?`Último mensaje de la paciente ${fmtWhen(win.lastInboundAt)}; responder hasta ${fmtWhen(win.expiresAt)}.` : windowUnknown?'Historial recortado: ventana sin confirmar aquí; el servidor valida al enviar.':'Sin mensaje entrante: ventana no abierta.'}</p>}
                  {(noTokenKnown||hasQueuedTest) && <p><b>Cola de prueba:</b> hay mensajes o canal sin envío real confirmado; no se marca enviado sin confirmación.</p>}
                </div>
              </details>

              <div ref={scrollRef} className="wa-messages" onScroll={(e)=>{const el=e.currentTarget;setFollowing(el.scrollHeight-el.scrollTop-el.clientHeight<120);}}>
                {threadLoading && <p className="wa-date">Cargando mensajes…</p>}
                {threadError && <Alert tone="error">No se pudo cargar el hilo. {threadError} <button type="button" className="font-semibold underline" onClick={()=>void loadThread(selected.id)}>Reintentar</button></Alert>}
                {!threadLoading&&!threadError&&messages.length===0 && <p className="wa-date">Sin mensajes registrados</p>}
                {threadTruncated && <p className="wa-date">Se muestran los 500 mensajes más recientes</p>}
                {messages.map((m,i)=>{const outbound=m.direction==='outbound';const sender=m.senderType??m.sender_type;const delivery=deliveryLabel(m);const at=m.createdAt??m.created_at??'';const prevAt=i>0?(messages[i-1].createdAt??messages[i-1].created_at??''):'';
                  const newDay=parseTime(at)!==null&&(parseTime(prevAt)===null||fmtDay(at)!==fmtDay(prevAt));
                  const ticks=!outbound?'':delivery?.warn?'⚠':m.status==='read'?'✓✓':m.status==='delivered'||m.status==='sent'||m.delivery==='sent'?'✓✓':'✓';
                  return <div key={m.id}>
                    {newDay && <p className="wa-date capitalize">{fmtDay(at)}</p>}
                    <div className={outbound?'flex justify-end':'flex justify-start'}>
                      <div className={`wa-bubble ${!outbound?'wa-bubble-patient':sender==='ai'?'wa-bubble-ines':'wa-bubble-human'}`}>
                        {outbound && <p className="wa-sender">{sender==='ai'?<Bot className="size-3.5" />:<UserRound className="size-3.5" />}{senderLabel(m)}</p>}
                        <p className="whitespace-pre-wrap">{m.body}</p>
                        <p className="wa-meta">{clockOf(at)}{ticks&&<span className={m.status==='read'?'text-[#34b7f1]':''}> {ticks}</span>}{delivery&&<span className={delivery.warn?'font-bold':''}> · {delivery.text}</span>}</p>
                      </div>
                    </div>
                  </div>;})}
              </div>

              {!followingThread&&unreadOf(selected)>0 && <div className="wa-newbar" role="status"><span>{unreadOf(selected)} mensaje(s) nuevos sin cargar</span><Button size="sm" variant="secondary" onClick={()=>{setFollowing(true);void loadThread(selected.id,true);}}>Ver nuevos</Button></div>}

              <footer className="wa-composer">
                {lastNotice?.conversationId===selected.id && <Alert tone={lastNotice.sent?'success':lastNotice.delivery==='queued_test'||lastNotice.delivery==='accepted_by_zapier'||lastNotice.delivery==='accepted_by_zernio'?'info':'error'} className="mb-2">{lastNotice.detail}</Alert>}
                <div className="mb-2 flex gap-1.5 overflow-x-auto pb-1" aria-label="Respuestas rápidas">
                  {quickReplies.map(q=><button key={q.label} type="button" title={isClosed?'Conversación cerrada: no se puede responder':sending?'Espera a que termine el envío':undefined} disabled={sending||isClosed} onClick={()=>insertQuickReply(q.text)} className="wa-chip shrink-0 disabled:opacity-50"><Zap className="size-3.5" />{q.label}</button>)}
                </div>
                <div className="flex items-end gap-2">
                  <Textarea ref={textareaRef} className="wa-input max-h-[110px] flex-1" rows={2} value={reply} disabled={isClosed} aria-label="Responder como persona" placeholder={isClosed?'Conversación cerrada':'Escribe un mensaje…'} onChange={(e)=>setReply(e.target.value)} onKeyDown={(e)=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey))void send();}} />
                  <button type="button" aria-label={sendLabel} title={sendLabel} disabled={replyBlocked||sending||!reply.trim()||reply.trim().length>MAX_REPLY} onClick={()=>void send()} className="wa-send"><Send className="size-5" /></button>
                </div>
                <div className="a-muted mt-1.5 flex justify-between gap-2 text-[11px]"><span>{replyBlocked?sendLabel:!reply.trim()?'Escribe un mensaje para poder enviar':reply.trim().length>MAX_REPLY?`Acorta el mensaje a ${MAX_REPLY} caracteres`:noTokenKnown?'Se guardará en cola de prueba, sin envío real':'Ctrl/⌘ + Enter para enviar · al enviar, Inés se pausa en este chat'}</span><span className={reply.trim().length>MAX_REPLY?'font-bold text-red-600':''}>{reply.trim().length}/{MAX_REPLY}</span></div>
              </footer>
            </> : <div className="wa-empty"><MessagesSquare className="size-12 opacity-40" /><p className="font-serif text-xl">Elige un chat</p><p className="a-muted text-sm">Toca una paciente de la lista para ver y responder su conversación.</p></div>}
          </section>
        </div>
      </LoadState>
    </div>
  );
}
