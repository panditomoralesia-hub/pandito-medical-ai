import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Bot, Clock, Info, Mail, MessagesSquare, Pause, Play, RefreshCw,
  Search, Send, TriangleExclamationPoint, UserRound, X, Zap,
} from 'lucide-react';
import { Alert, Badge, Button, Input, Textarea } from '../../components';
import { adminApi, ApiError, errMsg } from '../../lib/api';
import { fmtDay, fmtWhen, LoadState, PageHeader, useLoad, type Toast } from '../ui';

// Bandeja Messenger + correo (SIN automatización WhatsApp, orden de
// Pandito; el 956 509 1964 es solo contacto humano visible).
// La API de conversaciones no acepta búsqueda/filtros por query: devuelve
// hasta 200 hilos y aquí se busca/filtra en cliente sobre lo cargado.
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
const nameOf = (c: Conversation) => c.patientName ?? c.patient_name ?? 'Contacto';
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
  if (m.delivery === 'accepted_by_zapier') {
    return { text: 'Aceptado por Zapier (accepted_by_zapier): entrega final en Messenger no confirmada', warn: true };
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
  if (s === 'ai') return 'IA';
  if (s === 'human') return 'Equipo (humano)';
  if (s === 'system') return 'Sistema';
  return 'Paciente';
};

// Respuestas rápidas: solo datos confirmados. Se pegan en el cuadro para
// revisarlas antes de enviar; nunca se mandan solas.
const QUICK_REPLIES: { label: string; text: string }[] = [
  {
    label: 'Chequeo $1,200 · qué incluye',
    text: 'Hola, gracias por escribirnos. Nuestro servicio principal es el chequeo ginecológico completo con la Dra. Blanca Carranza, por $1,200 MXN. Incluye consulta, Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico. Es el precio permanente. ¿Te gustaría que te ayude a agendar?',
  },
  {
    label: 'Dirección y horario',
    text: 'Estamos en Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto. La consulta es de lunes a viernes; la primera cita es a las 4:40 pm y la última a las 8:00 pm.',
  },
  {
    label: 'Agendar chequeo',
    text: 'Con gusto te ayudo a agendar tu chequeo ginecológico completo ($1,200 MXN). ¿Me compartes tu nombre completo y qué día de lunes a viernes te queda mejor? Reviso la disponibilidad y te confirmo por aquí.',
  },
  {
    label: 'Reagendar o cancelar',
    text: 'Claro, te ayudo con eso. ¿Me compartes tu nombre completo y el día y la hora de tu cita actual para localizarla?',
  },
  {
    label: 'Precio y pago',
    text: 'El chequeo ginecológico completo cuesta $1,200 MXN, precio permanente. Las formas de pago están por confirmar; en cuanto tengamos ese dato te lo compartimos por aquí.',
  },
  {
    label: 'Teléfono / WhatsApp contacto',
    text: 'Nuestro teléfono y WhatsApp de contacto directo es 956 509 1964, con la Dra. Blanca Carranza. Por ahí te atiende una persona del consultorio; la automatización de citas es solo por Messenger.',
  },
  {
    label: 'Te atiende una persona',
    text: 'Gracias por tu mensaje. Te atiende una persona del equipo; revisamos tu mensaje y te respondemos por aquí. Si es una duda clínica, la pasamos con la doctora para que te oriente correctamente.',
  },
];

export default function Conversations({ toast }: { toast: Toast }) {
  const { data, error, loading, reload, setData } = useLoad(
    () => adminApi.conversations<{ conversations: Conversation[] }>());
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

  function patchConversation(id: string, patch: Partial<Conversation>) {
    setData((prev) => prev
      ? { conversations: prev.conversations.map((c) => (c.id === id ? { ...c, ...patch } : c)) }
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
        adminApi.conversations<{ conversations: Conversation[] }>(),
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
      const r = await adminApi.conversations<{ conversations: Conversation[] }>();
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
  const aiBadgeTone = (c: Conversation): 'green' | 'gold' | 'gray' =>
    isClosedConv(c) ? 'gray'
      : waitingHuman(c) ? 'gold'
        : attentionOf(c) === 'ai' ? (aiMotorOff || aiMotor === null ? 'gold' : 'green')
          : attentionOf(c) === 'paused' || attentionOf(c) === 'unknown' ? 'gold' : 'gray';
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
    <div>
      <div className={mobileThread ? 'hidden lg:block' : undefined}>
        <PageHeader
          title="Conversaciones"
          desc="Bandeja de Messenger y correo en un solo lugar. La automatización es solo Messenger; el teléfono/WhatsApp 956 509 1964 es contacto humano visible, sin automatización. Las pacientes esperando persona van primero; al responder como persona, Inés se pausa en ese hilo. Revisa la ventana de 24 h antes de responder."
          actions={
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline" aria-pressed={!autoRefresh}
                onClick={() => setAutoRefresh((v) => !v)}
              >
                {autoRefresh
                  ? <><Pause className="size-4" /> Pausar auto-refresco</>
                  : <><Play className="size-4" /> Reanudar auto-refresco</>}
              </Button>
              <Button variant="outline" loading={refreshing} onClick={() => void refreshAll()}>
                <RefreshCw className="size-4" /> Actualizar
              </Button>
            </div>
          }
        />

        {/* Estado honesto de canales: token presente no es conexión verificada. */}
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm" role="status">
          <Badge tone={channelConfig.messenger === false ? 'red' : channelConfig.messenger ? 'gold' : 'gray'}>
            <MessagesSquare className="size-3.5" />
            Messenger: {channelConfig.messenger === false
              ? channelConfig.messengerStatus === 'disconnected'
                ? 'sin token de página · desconectado'
                : 'no puede enviar de verdad (token presente pero demo bloquea, o credencial no utilizable; detalle en Integraciones)'
              : channelConfig.messenger ? 'token presente · sin verificar en vivo (se verifica al enviar/recibir)' : 'estado sin dato (solo administración lo consulta)'}
          </Badge>
          <Badge tone={channelConfig.email === false ? 'gold' : channelConfig.email ? 'gold' : 'gray'}>
            <Mail className="size-3.5" />
            Correo: {channelConfig.email === false
              ? 'Resend no puede enviar de verdad (clave, remitente de dominio propio o demo por revisar en Integraciones · reply_to no usado)'
              : channelConfig.email ? 'clave y remitente de dominio propio presentes · verificación en vivo pendiente · reply_to no usado' : 'estado sin dato (solo administración lo consulta)'}
          </Badge>
          <Badge tone={aiMotor === null ? 'gray' : 'gold'}>
            <Bot className="size-3.5" />
            IA DeepSeek: {aiMotor === null
              ? 'estado sin dato (solo administración lo consulta)'
              : aiMotorReason === 'sin_clave'
                ? `cuenta con saldo pero sin clave cargada · apagada · modelo ${aiMotor.model}`
                : aiMotorReason === 'no_utilizable'
                  ? `clave presente pero no utilizable · apagada · modelo ${aiMotor.model}`
                  : aiMotorReason === 'demo'
                    ? `clave presente, demo bloquea llamadas reales · apagada · modelo ${aiMotor.model}`
                    : !aiMotor.configured
                      ? `motor no utilizable (motivo en IA e integraciones) · apagada · modelo ${aiMotor.model}`
                      : !aiMotor.enabled
                        ? `clave presente sin verificar en vivo · apagada en Sistema · modelo ${aiMotor.model}`
                        : `clave presente sin verificar en vivo · encendida · modelo ${aiMotor.model}`}
          </Badge>
          {configStale && (
            <Badge tone="gold">
              <TriangleExclamationPoint className="size-3.5" />
              Canales/motor: última lectura, sin reconfirmar (falló la reconfirmación)
            </Badge>
          )}
          <span className="a-muted inline-flex items-center gap-1 text-xs">
            <Clock className="size-3.5" /> Messenger solo permite responder dentro de las 24 h del último mensaje de la paciente.
          </span>
        </div>
        {(channelConfig.messenger === false && channelConfig.messengerDetail) && (
          <p className="a-muted mb-2 text-xs leading-relaxed"><b>Messenger, según el servidor:</b> {channelConfig.messengerDetail}</p>
        )}
        {(channelConfig.email === false && channelConfig.emailDetail) && (
          <p className="a-muted mb-4 text-xs leading-relaxed"><b>Correo (Resend), según el servidor:</b> {channelConfig.emailDetail}</p>
        )}

        {channelConfig.messenger === false && (
          <Alert tone="info" className="mb-4">
            <span className="font-semibold">
              {channelConfig.messengerStatus === 'disconnected'
                ? 'Messenger está desconectado: falta un token utilizable de la página.'
                : 'Messenger no puede enviar de verdad ahorita (p. ej. el modo demo bloquea el envío aunque haya token; el motivo exacto está en IA e integraciones).'}
            </span>{' '}
            Puedes revisar los hilos y preparar respuestas, pero quedarán en cola de prueba
            (<code>queued_test</code>) y <b>no llegarán a la paciente</b> hasta que el canal pueda enviar.
            Nada se marca como enviado sin envío real.
          </Alert>
        )}

        {/* Resumen de atención sobre los hilos cargados (tope 200): tocar
            un indicador filtra la lista. «IA en hilo» es el permiso del
            hilo; con el motor apagado/sin dato hoy atiende una persona. */}
        <div className="mb-3 flex flex-wrap items-center gap-2" role="group" aria-label="Resumen de atención">
          <button
            type="button" aria-pressed={filter === 'pending'} onClick={() => setFilter('pending')}
            className="min-h-11 cursor-pointer rounded-full px-3.5 text-sm font-semibold transition hover:opacity-85"
            style={counts.pending > 0
              ? { background: '#b91c1c', color: '#fff' }
              : { background: 'var(--a-surface-2)', color: 'var(--a-text)' }}
          >
            {counts.pending > 0
              ? `Esperando persona: ${counts.pending}`
              : 'Nadie esperando persona'}
          </button>
          <button
            type="button" aria-pressed={filter === 'human'} onClick={() => setFilter('human')}
            className="min-h-11 cursor-pointer rounded-full px-3.5 text-sm font-semibold transition hover:opacity-85"
            style={{ background: 'rgba(201,168,106,.28)', color: 'var(--a-text)' }}
          >
            <UserRound className="mr-1 inline size-4 align-[-2px]" />
            Atiende humano: {counts.human}{counts.pending > 0 ? ' (incluye esperando persona)' : ''}
          </button>
          <button
            type="button" aria-pressed={filter === 'ai'} onClick={() => setFilter('ai')}
            className="min-h-11 cursor-pointer rounded-full px-3.5 text-sm font-semibold transition hover:opacity-85"
            style={aiMotorOff || aiMotor === null
              ? { background: 'rgba(201,168,106,.28)', color: 'var(--a-text)' }
              : { background: 'rgba(46,125,91,.18)', color: 'var(--a-text)' }}
          >
            <Bot className="mr-1 inline size-4 align-[-2px]" />
            IA en hilo: {counts.ai}
            {aiMotorOff
              ? ` (motor sin responder: hoy atiende una persona)`
              : aiMotor === null
                ? ' (motor sin dato aquí)'
                : ' (motor encendido, sin verificar en vivo)'}
          </button>
          <button
            type="button" aria-pressed={filter === 'unread'} onClick={() => setFilter('unread')}
            className="min-h-11 cursor-pointer rounded-full px-3.5 text-sm font-semibold transition hover:opacity-85"
            style={counts.unreadTotal > 0
              ? { background: '#8a4b58', color: '#fff' }
              : { background: 'var(--a-surface-2)', color: 'var(--a-text)' }}
          >
            Sin leer: {counts.unreadTotal} mensaje(s) en {counts.unread} hilo(s)
          </button>
          {counts.closed > 0 && (
            <span className="a-muted text-xs">Cerradas (nadie atiende): {counts.closed}</span>
          )}
          {conversations.length >= 200 && (
            <span className="a-muted text-xs">
              Conteos solo de los 200 hilos cargados; puede haber más antiguos fuera.
            </span>
          )}
        </div>

        {/* Estado del auto-refresco: es lectura del panel, no conexión
            con Messenger. Sin aria-live: no se anuncia cada 30 s. */}
        <p className="a-muted mb-4 text-xs leading-relaxed" role="status">
          {autoRefresh
            ? <>Auto-refresco del panel cada {AUTO_REFRESH_MS / 1000} s con la pestaña visible
              (se salta si está oculta, sin conexión, mientras envías o cambias la IA, y no
              toca tu borrador).{autoRefreshing ? ' Actualizando…' : ''}</>
            : <>Auto-refresco pausado por ti: los datos no se mueven solos.</>}{' '}
          Última actualización del panel:{' '}
          {lastUpdatedAt
            ? `${relTime(new Date(lastUpdatedAt).toISOString(), now)} · ${fmtWhen(new Date(lastUpdatedAt).toISOString())}`
            : 'aún sin primera lectura confirmada'}.{' '}
          Esto solo relee lo guardado en la plataforma: no conecta Messenger ni garantiza
          mensajes nuevos de la página
          {channelConfig.messenger === false
            ? ', y Messenger sigue sin poder enviar de verdad (ver aviso de arriba)'
            : channelConfig.messenger === true
              ? '; el token presente sigue sin verificar en vivo'
              : '; el estado de Messenger sigue sin dato aquí'}.
          {autoError && (
            <span className="font-semibold" style={{ color: '#b91c1c' }}>
              {' '}No se pudo auto-actualizar por completo: {autoError} Se muestran los datos
              de la última lectura buena de cada parte; el reintento automático espera ~
              {(AUTO_REFRESH_MS * Math.min(Math.max(autoFailures, 1), AUTO_REFRESH_MAX_MULTIPLIER)) / 1000} s
              (espera creciente) o pulsa «Actualizar» para reintentarlo ya.
            </span>
          )}
        </p>
      </div>

      <LoadState
        loading={loading} error={error} hasData={!!data} onRetry={() => void reload()}
        empty={conversations.length === 0}
        emptyTitle="Sin conversaciones todavía"
        emptyDesc="Cuando alguien escriba por Messenger o correo, el hilo aparecerá aquí. Si Messenger no puede recibir (sin token utilizable o demo bloqueando), todavía no puede entrar ningún mensaje nuevo de la página."
      >
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(320px,5fr)_7fr]">
          {/* ---------- Lista ---------- */}
          <section
            aria-label="Lista de conversaciones"
            className={`a-surface flex-col rounded-3xl lg:sticky lg:top-6 lg:flex lg:max-h-[calc(100dvh-3rem)] ${mobileThread ? 'hidden' : 'flex'}`}
          >
            <div className="a-border sticky top-0 z-10 shrink-0 rounded-t-3xl border-b px-4 pb-3 pt-4 lg:static" style={{ background: 'var(--a-surface)' }}>
              <div className="relative">
                <Search className="a-muted pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2" />
                <Input
                  className="pl-11 pr-14" type="text" inputMode="search" autoComplete="off" value={query}
                  placeholder="Buscar por nombre o mensaje…"
                  aria-label="Buscar conversaciones"
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query && (
                  <button
                    type="button" aria-label="Limpiar búsqueda" onClick={() => setQuery('')}
                    className="a-muted absolute right-1 top-1/2 grid size-11 -translate-y-1/2 cursor-pointer place-items-center rounded-full hover:opacity-70"
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>
              <div className="mt-3 flex gap-2 overflow-x-auto pb-1 lg:flex-wrap" role="group" aria-label="Filtrar conversaciones">
                {FILTERS.map((f) => (
                  <button
                    key={f.id} type="button" aria-pressed={filter === f.id}
                    onClick={() => setFilter(f.id)}
                    className="min-h-11 shrink-0 cursor-pointer rounded-full px-3.5 text-sm font-semibold transition hover:opacity-85"
                    style={filter === f.id
                      ? { background: '#8a4b58', color: '#fff' }
                      : { background: 'var(--a-surface-2)', color: 'var(--a-text)' }}
                  >
                    {f.label} · {f.count}
                  </button>
                ))}
              </div>
              <p className="a-muted mt-2 text-xs">
                {filtered.length} de {conversations.length} hilo(s). La búsqueda es local sobre lo
                cargado (la API devuelve hasta 200, los más recientes, y no filtra por servidor).
                {conversations.length >= 200 && (
                  <span className="font-semibold"> Se llegó al tope de 200: puede haber hilos
                  más antiguos que no están cargados ni salen en la búsqueda.</span>
                )}
              </p>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {filtered.length === 0 ? (
                <div className="px-5 py-10 text-center">
                  <p className="font-serif text-lg">Ningún hilo coincide</p>
                  <p className="a-muted mt-1 text-sm">Prueba con otro nombre o quita el filtro.</p>
                  <Button
                    size="sm" variant="outline" className="mt-4"
                    onClick={() => { setQuery(''); setFilter('all'); }}
                  >
                    Ver todas
                  </Button>
                </div>
              ) : (
                <ul className="divide-y" style={{ borderColor: 'var(--a-border)' }}>
                  {filtered.map((c) => {
                    const att = attentionOf(c);
                    const unread = unreadOf(c);
                    const lastAt = lastAtOf(c);
                    return (
                      <li key={c.id}>
                        <button
                          type="button" onClick={() => openConversation(c.id)}
                          aria-current={c.id === selectedId ? 'true' : undefined}
                          className="w-full cursor-pointer px-4 py-4 text-left transition hover:opacity-85 sm:px-5"
                          style={c.id === selectedId
                            ? { background: 'var(--a-accent-soft)', boxShadow: 'inset 4px 0 0 var(--a-accent)' }
                            : waitingHuman(c)
                              ? { boxShadow: 'inset 4px 0 0 #b91c1c' }
                              : undefined}
                        >
                          <span className="flex items-center justify-between gap-2">
                            <b className="min-w-0 truncate">{nameOf(c)}</b>
                            <span className="flex shrink-0 items-center gap-1.5">
                              {unread > 0 && <Badge tone="red">{unread} sin leer</Badge>}
                              <Badge tone={isEmail(c) ? 'beige' : 'rose'}>
                                {isEmail(c) ? <Mail className="size-3" /> : <MessagesSquare className="size-3" />}
                                {isEmail(c) ? 'Correo' : 'Messenger'}
                              </Badge>
                            </span>
                          </span>
                          <span className="a-muted mt-1 line-clamp-2 block break-words text-sm">
                            {c.lastMessage ?? c.last_message ?? 'Sin mensajes'}
                          </span>
                          <span className="mt-2 flex flex-wrap items-center gap-1.5">
                            <Badge tone={aiBadgeTone(c)}>
                              {aiHandling(c) ? <Bot className="size-3" /> : att === 'unknown' && !isClosedConv(c) ? <Info className="size-3" /> : <UserRound className="size-3" />}
                              {aiBadgeLabel(c)}
                            </Badge>
                            {waitingHuman(c) ? (
                              <Badge tone="red">
                                <UserRound className="size-3" />
                                Esperando persona{waitingSinceOf(c)
                                  ? ` · ${relTime(waitingSinceOf(c)!, now) === 'ahora' ? 'desde ahora' : `desde ${relTime(waitingSinceOf(c)!, now)}`}`
                                  : ''}
                              </Badge>
                            ) : c.status && c.status !== 'open' && (
                              <Badge tone={c.status === 'closed' ? 'gray' : 'red'}>
                                {STATUS_LABEL[c.status] ?? c.status}
                              </Badge>
                            )}
                            {lastAt && (
                              <span className="a-muted text-xs" title={fmtWhen(lastAt)}>
                                {relTime(lastAt, now)} · {fmtWhen(lastAt)}
                              </span>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>

          {/* ---------- Hilo ---------- */}
          <section
            aria-label="Conversación abierta"
            className={`a-surface h-[calc(100dvh-7rem)] min-h-[440px] flex-col rounded-3xl lg:sticky lg:top-6 lg:flex lg:h-auto lg:max-h-[calc(100dvh-3rem)] lg:min-h-[560px] ${mobileThread ? 'flex' : 'hidden'}`}
          >
            {selected ? (
              <>
                <header className="a-border max-h-[42dvh] shrink-0 overflow-y-auto border-b px-4 py-4 sm:px-5 lg:max-h-none lg:overflow-visible">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2">
                      <button
                        type="button" aria-label="Volver a la lista" onClick={() => setMobileThread(false)}
                        className="a-surface2 grid size-11 shrink-0 cursor-pointer place-items-center rounded-full lg:hidden"
                      >
                        <ArrowLeft className="size-5" />
                      </button>
                      <div className="min-w-0">
                        <p className="truncate font-serif text-xl leading-tight">{nameOf(selected)}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <Badge tone={isEmail(selected) ? 'beige' : 'rose'}>
                            {isEmail(selected) ? <Mail className="size-3" /> : <MessagesSquare className="size-3" />}
                            {isEmail(selected) ? 'Correo' : 'Facebook Messenger'}
                          </Badge>
                          <Badge tone={aiBadgeTone(selected)}>
                            {aiHandling(selected) ? <Bot className="size-3" /> : attentionOf(selected) === 'unknown' && !isClosed ? <Info className="size-3" /> : <UserRound className="size-3" />}
                            {aiBadgeLabel(selected)}
                          </Badge>
                          {selected.status && (
                            <Badge tone={selected.status === 'closed' ? 'gray' : selected.status === 'pending' ? 'red' : 'beige'}>
                              {STATUS_LABEL[selected.status] ?? selected.status}
                            </Badge>
                          )}
                          {unreadOf(selected) > 0 && <Badge tone="red">{unreadOf(selected)} sin leer</Badge>}
                        </div>
                        {lastAtOf(selected) && (
                          <p className="a-muted mt-1.5 text-xs">
                            Última actividad {relTime(lastAtOf(selected), now)} · {fmtWhen(lastAtOf(selected))}
                          </p>
                        )}
                      </div>
                    </div>
                    {selected.status === 'closed' ? (
                      <Badge tone="gray"><Bot className="size-3.5" /> Cerrada · sin pausar/reactivar IA</Badge>
                    ) : (
                      <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                        {/* Pausar a Inés para atender yo: solo si aún no está
                            pausada (responder como persona también la pausa). */}
                        {!isPaused(selected) && attentionOf(selected) !== 'disabled' && (
                          <Button
                            size="sm" className="w-full sm:w-auto" variant="secondary"
                            loading={toggling} onClick={() => void toggleAi('pause')}
                          >
                            <Pause className="size-4" /> Pausar a Inés y atender yo
                          </Button>
                        )}
                        {/* Ya atendí: reactiva a Inés solo en este hilo y
                            limpia el pendiente. Visible si está pausada o
                            esperando persona (aunque la IA esté desactivada
                            en el hilo: limpia el pendiente y se avisa). */}
                        {(isPaused(selected) || waitingHuman(selected)) && (
                          <Button
                            size="sm" className="w-full sm:w-auto"
                            variant={aiEnabled(selected) ? 'primary' : 'secondary'}
                            loading={toggling} onClick={() => void toggleAi('resume')}
                          >
                            <Play className="size-4" />
                            {aiEnabled(selected)
                              ? aiMotorOff
                                ? 'Ya atendí · devolver a Inés (motor sin responder)'
                                : 'Ya atendí · devolver a Inés'
                              : aiFlagKnown(selected)
                                ? 'Ya atendí · limpiar pendiente (IA desactivada en este hilo)'
                                : 'Ya atendí · devolver a Inés (IA sin confirmar)'}
                          </Button>
                        )}
                        {!isPaused(selected) && !waitingHuman(selected)
                          && attentionOf(selected) === 'disabled' && (
                          <Badge tone="gray"><Bot className="size-3.5" /> IA desactivada en este hilo</Badge>
                        )}
                      </div>
                    )}
                  </div>

                  <p className="a-surface2 mt-3 flex items-start gap-2 rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed">
                    {aiHandling(selected) ? <Bot className="a-accent mt-0.5 size-4 shrink-0" /> : attentionOf(selected) === 'unknown' && !isClosed ? <Info className="a-accent mt-0.5 size-4 shrink-0" /> : <UserRound className="a-accent mt-0.5 size-4 shrink-0" />}
                    <span>
                      {isClosed && 'Conversación cerrada: nadie atiende aquí, ni la IA ni una persona, hasta que la paciente escriba de nuevo.'}
                      {!isClosed && waitingHuman(selected) && (
                        <b>
                          Esperando persona{waitingSinceOf(selected)
                            ? ` desde ${relTime(waitingSinceOf(selected)!, now)} (${fmtWhen(waitingSinceOf(selected)!)})`
                            : ''}.{' '}
                        </b>
                      )}
                      {!isClosed && waitingHuman(selected) && attentionOf(selected) === 'ai' && (
                        'Inés aún no está pausada en este hilo: podría responder encima de ti. Páusala con el botón de arriba o responde como persona (al enviar se pausa sola en este hilo). '
                      )}
                      {!isClosed && attentionOf(selected) === 'ai' && (aiMotorOff
                        ? (aiMotorReason === 'sin_clave'
                          ? `Este hilo permite IA, pero el motor está apagado: la cuenta de DeepSeek tiene saldo y aún no tiene clave cargada en la plataforma (modelo ${aiMotor!.model}), así que hoy atiende una persona.`
                          : aiMotorReason === 'no_utilizable'
                            ? 'Este hilo permite IA, pero la clave de DeepSeek cargada no es utilizable (revisar en IA e integraciones), así que hoy atiende una persona.'
                            : aiMotorReason === 'demo'
                              ? 'Este hilo permite IA, pero el modo demo bloquea las llamadas reales a DeepSeek, así que hoy atiende una persona.'
                              : aiMotorReason === 'apagado'
                                ? 'Este hilo permite IA, pero está apagada en Sistema (IA e integraciones), así que hoy atiende una persona.'
                                : 'Este hilo permite IA, pero el motor no puede responder (motivo en IA e integraciones), así que hoy atiende una persona.')
                        : aiMotor === null
                          ? 'Este hilo permite IA, pero aquí no se pudo consultar el estado del motor (solo administración lo ve): si el motor está apagado o sin clave, atiende una persona. Si vas a atender tú, paúsala igual.'
                          : 'Inés puede responder en este hilo. Si vas a atender tú, páusala o responde como persona: al enviar, Inés se pausa en este hilo y no contesta encima.')}
                      {!isClosed && attentionOf(selected) === 'paused' && (aiEnabled(selected)
                        ? 'Inés está pausada solo en esta conversación y no contesta encima. Cuando termines, pulsa «Ya atendí · devolver a Inés»: retoma solo la recepción (información y agendar), no diagnostica ni valora síntomas; ante emergencia o duda clínica sigue derivando a persona/doctora.'
                        : aiFlagKnown(selected)
                          ? 'Inés está pausada y además desactivada para este hilo: devolverla limpia el pendiente, pero no la enciende.'
                          : 'Inés está pausada y no se pudo confirmar si está activada para este hilo.')}
                      {!isClosed && attentionOf(selected) === 'disabled' && 'Atiende una persona: la IA está desactivada para este hilo, así que aquí no se puede reactivar.'}
                      {!isClosed && attentionOf(selected) === 'unknown' && 'No se pudo confirmar si la IA está activada en este hilo (el servidor no mandó ese dato): trátalo como que atiende una persona y páusala si vas a responder tú.'}
                    </span>
                  </p>

                  {/* Ventana de 24 h (solo Messenger) */}
                  {!isEmail(selected) ? (
                    <div
                      role="status"
                      className="mt-3 rounded-2xl border px-3.5 py-3 text-sm leading-relaxed"
                      style={{
                        borderColor: win.state === 'open' && !windowPending ? 'rgba(46,125,91,.45)'
                          : win.state === 'soon' || windowUnknown || windowPending ? 'rgba(201,168,106,.65)' : 'rgba(185,28,28,.45)',
                        background: win.state === 'open' && !windowPending ? 'rgba(46,125,91,.08)'
                          : win.state === 'soon' || windowUnknown || windowPending ? 'rgba(201,168,106,.14)' : 'rgba(185,28,28,.07)',
                      }}
                    >
                      <p className="flex items-center gap-2 font-semibold">
                        <Clock className="size-4 shrink-0" />
                        Ventana de Messenger (24 h):{' '}
                        {windowPending && 'sin confirmar todavía'}
                        {!windowPending && win.state === 'open' && `abierta · quedan ${durationLabel(win.remainingMs)}`}
                        {!windowPending && win.state === 'soon' && `cierra pronto · quedan ${durationLabel(win.remainingMs)}`}
                        {!windowPending && win.state === 'expired' && 'cerrada'}
                        {!windowPending && win.state === 'none' && (windowUnknown ? 'no se puede confirmar con lo cargado' : 'sin abrir')}
                      </p>
                      <p className="mt-1">
                        {windowPending && (threadError
                          ? <>El hilo no se pudo cargar, así que no se sabe si la ventana sigue abierta.
                            Reintenta la carga antes de responder; el botón queda deshabilitado hasta confirmarlo.</>
                          : <>Cargando los mensajes para calcular la ventana desde el último mensaje
                            de la paciente. El botón se habilita al confirmarla.</>)}
                        {!windowPending && win.lastInboundAt && win.expiresAt && win.state !== 'expired' && (
                          <>Último mensaje de la paciente {relTime(win.lastInboundAt, now)} ({fmtWhen(win.lastInboundAt)}).
                          Puedes responder hasta el {fmtWhen(win.expiresAt)}.</>
                        )}
                        {!windowPending && win.state === 'expired' && win.expiresAt && !windowUnknown && (
                          <>Venció el {fmtWhen(win.expiresAt)} ({relTime(win.expiresAt, now)}). Meta no permite
                          responder fuera de ventana: la paciente tiene que escribir de nuevo para reabrirla.
                          Por eso el botón de envío está deshabilitado; si ya escribió, pulsa «Actualizar».</>
                        )}
                        {!windowPending && win.state === 'none' && !windowUnknown && (
                          <>No hay mensaje entrante registrado en este hilo, así que la ventana no está abierta.
                          Hasta que la paciente escriba, no se puede iniciar la conversación por Messenger.</>
                        )}
                        {!windowPending && windowUnknown && (
                          <>Se cargaron los 500 mensajes más recientes y ninguno es de la paciente, así que
                          su último mensaje pudo quedar fuera del recorte y la ventana no se puede confirmar
                          aquí (no se inventa abierta ni cerrada). El botón queda habilitado: el servidor
                          valida la ventana con el último entrante real y, si ya venció, el intento queda
                          registrado como no enviado, nunca como enviado.</>
                        )}
                      </p>
                      {!windowPending && (win.state === 'open' || win.state === 'soon') && (
                        <div
                          className="mt-2 h-1.5 overflow-hidden rounded-full"
                          style={{ background: 'var(--a-border)' }}
                          role="progressbar" aria-valuemin={0} aria-valuemax={100}
                          aria-valuenow={Math.round(win.pct)}
                          aria-label={`Queda ${durationLabel(win.remainingMs)} de la ventana de 24 horas`}
                        >
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${win.pct}%`,
                              background: win.state === 'soon' ? 'var(--a-gold)' : '#2e7d5b',
                            }}
                          />
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="a-muted mt-3 flex items-start gap-2 text-sm">
                      <Info className="mt-0.5 size-4 shrink-0" />
                      Correo: no aplica la ventana de 24 h de Messenger.
                      {channelConfig.email === false && ' Pero Resend no puede enviar de verdad (clave, remitente de dominio propio o demo por revisar en IA e integraciones; reply_to no se usa): la respuesta quedará en cola de prueba (queued_test), sin envío real.'}
                      {channelConfig.email === true && ' Resend solo marca enviado si el proveedor confirma; clave y remitente de dominio propio están presentes según el servidor, con la verificación en vivo pendiente, y reply_to no se usa.'}
                    </p>
                  )}

                  {(noTokenKnown || hasQueuedTest) && (
                    <p className="mt-3 flex items-start gap-2 rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed"
                      style={{ background: 'rgba(185,28,28,.08)' }}>
                      <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0 text-red-700 dark:text-red-300" />
                      <span>
                        {noTokenKnown
                          ? <>{isEmail(selected)
                              ? 'Resend no puede enviar de verdad (clave, remitente de dominio propio o demo; reply_to no se usa)'
                              : channelConfig.messengerStatus === 'disconnected'
                                ? 'Sin token utilizable de la página de Messenger'
                                : 'Messenger no puede enviar de verdad (p. ej. demo bloquea aunque haya token)'}: lo que
                            respondas se guarda como cola de prueba (<code>queued_test</code>) y{' '}
                            <b>no se envía</b> a la paciente.</>
                          : <>Este hilo tiene mensajes en cola de prueba (<code>queued_test</code>): se guardaron
                            sin canal configurado y <b>nunca se enviaron</b>. Revisa el estado del canal antes de responder.</>}
                      </span>
                    </p>
                  )}
                  {selected.status === 'closed' && (
                    <p className="a-muted mt-3 flex items-start gap-2 text-sm">
                      <Info className="mt-0.5 size-4 shrink-0" />
                      Esta conversación está cerrada: el servidor rechaza responder o pausar/reactivar la IA en hilos cerrados, así que aquí no se ofrece ninguno de los dos. Si la paciente escribe de nuevo, el hilo nuevo o reabierto aparecerá en la lista.
                    </p>
                  )}
                </header>

                <div
                  ref={scrollRef}
                  className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 sm:px-5"
                  onScroll={(e) => {
                    const el = e.currentTarget;
                    setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 120);
                  }}
                >
                  {threadLoading && <p className="a-muted text-sm" role="status">Cargando mensajes…</p>}
                  {threadError && (
                    <Alert tone="error">
                      No se pudo cargar el hilo. {threadError}{' '}
                      <button
                        type="button" className="inline-flex min-h-11 cursor-pointer items-center px-2 font-semibold underline"
                        onClick={() => void loadThread(selected.id)}
                      >
                        Reintentar
                      </button>
                    </Alert>
                  )}
                  {!threadLoading && !threadError && messages.length === 0 && (
                    <p className="a-muted text-sm">Este hilo aún no tiene mensajes registrados.</p>
                  )}
                  {threadTruncated && (
                    <Alert tone="info">
                      Se cargaron los 500 mensajes más recientes (el tope de la API):
                      el historial anterior quedó fuera. La ventana de 24 h de arriba se
                      calcula del último mensaje de la paciente entre los cargados; si
                      ninguno cargado es suyo, la ventana no se puede confirmar aquí.
                    </Alert>
                  )}
                  {messages.map((m, i) => {
                    const outbound = m.direction === 'outbound';
                    const sender = m.senderType ?? m.sender_type;
                    const delivery = deliveryLabel(m);
                    const at = m.createdAt ?? m.created_at ?? '';
                    const prevAt = i > 0 ? (messages[i - 1].createdAt ?? messages[i - 1].created_at ?? '') : '';
                    const newDay = parseTime(at) !== null
                      && (parseTime(prevAt) === null || fmtDay(at) !== fmtDay(prevAt));
                    return (
                      <div key={m.id}>
                        {newDay && (
                          <p className="a-muted my-3 text-center text-xs font-semibold capitalize">{fmtDay(at)}</p>
                        )}
                        <div className={outbound ? 'flex justify-end' : 'flex justify-start'}>
                          <div
                            className="max-w-[88%] rounded-3xl px-4 py-3 text-sm leading-relaxed [overflow-wrap:anywhere] sm:max-w-[78%]"
                            style={outbound
                              ? { background: '#8a4b58', color: '#fff', borderBottomRightRadius: 8 }
                              : { background: 'var(--a-surface-2)', borderBottomLeftRadius: 8 }}
                          >
                            <p className="whitespace-pre-wrap">{m.body}</p>
                            <p className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px] opacity-80">
                              {sender === 'ai' ? <Bot className="size-3" /> : <UserRound className="size-3" />}
                              <span>{senderLabel(m)} · {fmtWhen(at)}</span>
                              {delivery && (
                                <span className={delivery.warn ? 'font-bold' : undefined}>
                                  · {delivery.text}
                                </span>
                              )}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {!followingThread && unreadOf(selected) > 0 && (
                  <div className="a-border flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-sm sm:px-5" role="status">
                    <span>
                      Hay {unreadOf(selected)} mensaje(s) sin leer en este hilo. No se cargaron
                      solos porque estás leyendo historial y no se marcan leídos sin verse.
                    </span>
                    <Button
                      size="sm" variant="secondary"
                      onClick={() => { setFollowing(true); void loadThread(selected.id, true); }}
                    >
                      Ver mensajes nuevos
                    </Button>
                  </div>
                )}
                <footer className="a-border shrink-0 border-t px-4 py-4 sm:px-5">
                  {lastNotice?.conversationId === selected.id && (
                    <Alert tone={lastNotice.sent ? 'success' : lastNotice.delivery === 'queued_test' || lastNotice.delivery === 'accepted_by_zapier' ? 'info' : 'error'} className="mb-3">
                      {lastNotice.detail}
                    </Alert>
                  )}
                  <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                    <Zap className="a-accent size-4" /> Respuestas rápidas · chequeo $1,200
                  </p>
                  <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2 lg:flex-wrap" aria-label="Respuestas rápidas">
                    {QUICK_REPLIES.map((q) => (
                      <button
                        key={q.label} type="button" disabled={sending || isClosed}
                        onClick={() => insertQuickReply(q.text)}
                        className="a-surface2 min-h-11 shrink-0 cursor-pointer rounded-full px-4 text-sm font-medium transition hover:opacity-80 disabled:opacity-50"
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>
                  <p className="a-muted mb-3 hidden text-xs sm:block">
                    Se pegan en el cuadro para que las revises y ajustes; no se envían solas.
                  </p>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                    <Textarea
                      ref={textareaRef}
                      className="max-h-[76px] flex-1 sm:max-h-none"
                      rows={3}
                      value={reply}
                      disabled={isClosed}
                      aria-label="Responder como persona"
                      placeholder={isClosed
                        ? 'Conversación cerrada: no se puede responder desde aquí'
                        : attentionOf(selected) === 'ai'
                          ? aiMotorOff
                            ? 'Responder como persona… (IA en hilo, motor sin responder)'
                            : aiMotor === null
                              ? 'Responder como persona… (IA en hilo, motor sin dato aquí)'
                              : 'Responder como persona… (al enviar, Inés se pausa en este hilo)'
                          : 'Responder como persona…'}
                      onChange={(e) => setReply(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void send();
                      }}
                    />
                    <Button
                      className="min-h-12 w-full sm:w-auto"
                      loading={sending}
                      disabled={replyBlocked || !reply.trim() || reply.trim().length > MAX_REPLY}
                      onClick={() => void send()}
                    >
                      <Send className="size-4" /> {sendLabel}
                    </Button>
                  </div>
                  <div className="a-muted mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className={noTokenKnown || replyBlocked || hasQueuedTest ? undefined : 'hidden sm:inline'}>
                      {isClosed
                        ? 'Hilo cerrado: el servidor no acepta respuestas aquí.'
                        : windowPending
                          ? 'La ventana de 24 h aún no se confirma (hilo cargando o sin cargar): no se envía a ciegas.'
                          : noTokenKnown || (configuredForSelected === null && hasQueuedTest)
                            ? 'Sin canal configurado (o en demo) se guarda en cola de prueba (queued_test) y te lo decimos: no se finge enviado.'
                            : windowBlocked
                              ? 'Fuera de la ventana de 24 h no se puede enviar por Messenger; espera a que la paciente escriba y pulsa «Actualizar».'
                              : 'Solo se marca «Enviado» si Messenger/Resend lo confirma al servidor; si no, queda registrado como no enviado y te avisamos aquí.'}
                      {!replyBlocked && <span className="hidden sm:inline"> Ctrl/⌘ + Enter para enviar.</span>}
                    </span>
                    <span className={reply.trim().length > MAX_REPLY ? 'font-bold text-red-600' : undefined}>
                      {reply.trim().length}/{MAX_REPLY}
                    </span>
                  </div>
                </footer>
              </>
            ) : (
              <p className="a-muted p-6 text-sm">
                {selectedId
                  ? 'La conversación que tenías abierta ya no está entre los hilos cargados (puede haber salido de los 200 más recientes). No se abrió otra sola para no marcar leído un hilo que no elegiste: elige una de la lista.'
                  : 'Elige una conversación de la lista.'}
              </p>
            )}
          </section>
        </div>
      </LoadState>
    </div>
  );
}
