import { useEffect, useRef, useState } from 'react';
import { Bell, BookOpen, Bot, CalendarDays, Eye, FlaskConical, Link2, PlugZap, Plus, RefreshCw, Save, Search, ShieldCheck, Trash2, Unlink } from 'lucide-react';
import { Alert, Badge, Button, Input, Label, Select, Textarea } from '../../components';
import { adminApi, apiGet, apiPost, ApiError, errMsg } from '../../lib/api';
import { fmtWhen, LoadState, PageHeader, useLoad, type Toast } from '../ui';

// IA, automatizaciones, plantillas e integraciones.
// Estado honesto: sin credenciales todo es adaptador/cola de prueba y se dice tal cual.

type Tab = 'ia' | 'automatizaciones' | 'plantillas' | 'integraciones' | 'registros';
const TABS: { id: Tab; label: string }[] = [
  { id: 'ia', label: 'IA y conocimiento' },
  { id: 'automatizaciones', label: 'Automatizaciones' },
  { id: 'plantillas', label: 'Plantillas' },
  { id: 'integraciones', label: 'Integraciones' },
  { id: 'registros', label: 'Registros' },
];

interface MainOffer {
  name?: string; priceLabel?: string; priceCents?: number; doctor?: string;
  includes?: string[]; address?: string; pendingConfirmation?: string[];
}
interface AiSettings {
  enabled: boolean; model?: string; tone?: string; greeting?: string; fallbackMessage?: string;
  rules?: string; canBook?: boolean; canReschedule?: boolean; escalateOnMedical?: boolean;
  mainOffer?: MainOffer; [k: string]: unknown;
}
interface KbItem {
  id: string; title: string; question?: string; content?: string; answer?: string;
  category?: string; isActive?: number; is_active?: number;
}
interface Automation { key: string; name: string; description?: string; channel: string; enabled: boolean }
interface Template { key: string; name: string; channel: string; subject?: string | null; body: string }
interface Integration {
  provider: string; name: string; configured: boolean; status: string; detail: string;
  optional?: boolean; publicInfo?: Record<string, string>;
}
interface Log {
  id: string; templateKey?: string; channel?: string; provider?: string; status?: string;
  error?: string | null; lastError?: string | null; sentAt?: string | null; createdAt?: string;
  // La API mezcla notification_jobs (cola) y notification_logs (intentos):
  // un mismo aviso puede salir dos veces, una por origen.
  source?: string; attempts?: number; scheduledAt?: string | null;
}

// Proveedores que siempre deben aparecer, aunque la API omita alguno:
// en ese caso se muestra como "sin datos del servidor", nunca como conectado.
const EXPECTED: { provider: string; name: string; optional?: boolean; missing: string }[] = [
  { provider: 'messenger', name: 'Facebook Messenger', missing: 'El servidor no reportó Messenger. No se puede afirmar que esté conectado; revisa el transporte activo (Zernio o Meta) de la página Ginecologia Integral Gto.' },
  { provider: 'deepseek', name: 'DeepSeek (IA)', missing: 'El servidor no reportó DeepSeek, así que esta pantalla no puede afirmar si hay clave cargada ni que esté conectado: se asume adaptador de prueba/apagado. La cuenta de DeepSeek ya está creada a nombre de Pandito y ya tiene saldo; la clave, cuando se cargue, va por el flujo seguro (secreto del Worker, nunca en esta pantalla ni por chat).' },
  { provider: 'resend', name: 'Resend (correo)', missing: 'El servidor no reportó Resend, así que esta pantalla no puede afirmar si hay clave o remitente válido: se asume sin envío real (cola de prueba). La cuenta de Resend ya está abierta a nombre de Pandito. El correo de contacto ginecologiaintegralgto@gmail.com no es remitente hasta verificar un dominio propio en Resend y tampoco se usa como reply_to: reply_to no se usa hoy.' },
  { provider: 'google_calendar', name: 'Google Calendar (espejo opcional)', optional: true, missing: 'El servidor no reportó Google Calendar. Es opcional y está desconectado: la plataforma es la fuente de verdad de la agenda.' },
  { provider: 'turnstile', name: 'Cloudflare Turnstile', missing: 'El servidor no reportó Turnstile. El formulario público sigue protegido con límites de velocidad.' },
];
function statusBadge(i: Integration): { tone: 'green' | 'gold' | 'red' | 'gray'; label: string } {
  if (i.provider === 'google_calendar' && !i.configured) return { tone: 'gray', label: 'Opcional · desconectado' };
  // Contradicción servidor (configured=false con estado de credenciales):
  // manda configured; jamás anunciar credenciales que no pueden operar.
  if (!i.configured && i.status === 'configured_not_verified') return { tone: 'gold', label: 'Sin configurar' };
  // Contrato del servidor: configured = puede operar (Resend exige clave +
  // remitente válido de dominio propio + sin demo; DeepSeek/Messenger,
  // credencial utilizable + sin demo), pero el estado es
  // configured_not_verified: esta ruta no llama a nadie, así que jamás
  // «conectado» en verde solo por tener credenciales.
  if (i.provider === 'resend' && i.configured) return { tone: 'gold', label: 'Clave y remitente presentes · sin verificar en vivo' };
  switch (i.status) {
    case 'configured_not_verified': return { tone: 'gold', label: 'Credenciales presentes · sin verificar en vivo' };
    case 'disconnected': return { tone: 'red', label: 'Desconectado' };
    case 'not_configured': return { tone: 'gold', label: 'Sin configurar' };
    case 'unknown': return { tone: 'gray', label: 'Sin datos del servidor' };
    // Estado no reconocido: no se ecoa el texto crudo del servidor (podría
    // decir «connected» sin que configured lo respalde).
    default: return i.configured
      ? { tone: 'gold', label: 'Credenciales presentes · sin verificar en vivo' }
      : { tone: 'gold', label: 'Sin configurar' };
  }
}

// El `detail` del servidor ya es el estado honesto y específico (Resend:
// clave sola, Gmail u onboarding@resend.dev como remitente = not_configured
// con el motivo; clave + remitente de dominio propio sin demo =
// configured_not_verified. DeepSeek: sin clave = cuenta con saldo no
// conectada; clave presente pero demo bloquea = not_configured con ese
// motivo). La vista lo muestra tal cual: deducir «sin clave» de
// configured=false mentía cuando sí había clave sin remitente o en demo.
// Nunca se muestra ninguna clave; reply_to no se usa (lo dice el detail).
function integrationDetail(i: Integration): string {
  if (i.detail?.trim()) return i.detail;
  return i.configured
    ? 'Credenciales presentes según el servidor, sin verificar en vivo: no se afirma conexión.'
    : 'Sin configurar según el servidor; no se afirma conexión ni envío real.';
}

// Regreso del callback OAuth de Google: /admin?google=connected|cancelled|error
// (&reason=<enum cerrado> &doctorId= [&tenantId= si superadmin])#sistema
const GOOGLE_CALLBACK_ERRORS: Record<string, string> = {
  session_expired: 'Tu sesión expiró durante la conexión con Google. Inicia sesión y vuelve a pulsar Conectar.',
  invalid_state: 'El enlace de conexión con Google venció o no es válido. Vuelve a pulsar Conectar.',
  forbidden: 'Tu usuario no tiene permiso para conectar el Google Calendar de esa doctora.',
  doctor_not_found: 'No se encontró la doctora en este consultorio; no se conectó Google.',
  missing_code: 'Google no devolvió el código de autorización. Vuelve a intentarlo.',
  not_configured: 'Google Calendar no está disponible en el servidor; el espejo sigue desactivado y la agenda funciona sin él.',
  no_refresh_token: 'Google no entregó permiso permanente. En la cuenta de Google de la doctora hay que quitar el acceso de esta app y volver a conectar aceptando todos los permisos.',
  missing_scopes: 'No se aceptaron todos los permisos de calendario. Vuelve a conectar y acepta el acceso al calendario.',
  save_failed: 'No se pudo guardar la conexión con Google. Inténtalo de nuevo.',
  token_exchange_failed: 'No se pudo completar la conexión con Google. Inténtalo de nuevo.',
  // Carrera real: mientras la doctora autorizaba, alguien desconectó o
  // reconectó. Este intento NO se guardó (su grant se revocó en Google) y
  // puede existir otra conexión distinta: no afirmar conectado ni
  // desconectado por este regreso; manda el estado de la tarjeta.
  connection_changed: 'La conexión con Google cambió mientras se completaba la autorización (desconexión o reconexión concurrente): este intento no se guardó. Revisa el estado actual en la tarjeta de Google Calendar antes de reintentar.',
};

export default function System({ toast }: { toast: Toast }) {
  // Si volvemos del consent de Google, abrir directo en Integraciones.
  const [tab, setTab] = useState<Tab>(() =>
    new URLSearchParams(window.location.search).has('google') ? 'integraciones' : 'ia');
  const googleReturnHandled = useRef(false);
  useEffect(() => {
    if (googleReturnHandled.current) return;
    const params = new URLSearchParams(window.location.search);
    const google = params.get('google');
    if (!google) return;
    const reason = params.get('reason') ?? '';
    googleReturnHandled.current = true;
    // Limpiar solo los parámetros del callback; ?tenantId= (superadmin) y el
    // hash #sistema se conservan. Así un refresh no repite el aviso.
    params.delete('google'); params.delete('reason'); params.delete('doctorId');
    const qs = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`);
    if (google === 'connected') {
      // El callback solo guardó el consentimiento: la primera
      // sincronización corre en segundo plano y puede fallar, así que no
      // se afirma «espejo activo» hasta ver la última sincronización en
      // la tarjeta de Google Calendar.
      toast('Google Calendar conectado para la doctora. La primera sincronización corre en segundo plano: confirma la última sincronización en la tarjeta de Google Calendar. La plataforma sigue siendo la fuente de verdad de la agenda.');
    } else if (google === 'cancelled') {
      toast('Conexión con Google cancelada. No se conectó nada; la agenda sigue en la plataforma.', false);
    } else if (google === 'error') {
      toast(GOOGLE_CALLBACK_ERRORS[reason] ?? 'No se pudo completar la conexión con Google. Inténtalo de nuevo.', false);
    } else {
      toast('Google devolvió un resultado no reconocido. Revisa el estado real en la tarjeta de Google Calendar.', false);
    }
  }, [toast]);
  return (
    <div>
      <PageHeader title="IA, automatizaciones e integraciones"
        desc="Messenger y correo (Resend). Sin credenciales, todo corre con adaptador o cola de prueba y se dice tal cual: nada se finge enviado ni conectado." />
      <div className="mb-6 flex flex-wrap gap-2" role="group" aria-label="Secciones de IA, automatizaciones e integraciones">
        {TABS.map((t) => (
          <Button key={t.id} size="sm" variant={tab === t.id ? 'primary' : 'outline'}
            aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</Button>
        ))}
      </div>
      {tab === 'ia' && <AiTab toast={toast} />}
      {tab === 'automatizaciones' && <AutomationsTab toast={toast} />}
      {tab === 'plantillas' && <TemplatesTab toast={toast} />}
      {tab === 'integraciones' && <IntegrationsTab toast={toast} />}
      {tab === 'registros' && <LogsTab />}
    </div>
  );
}

function AiObservabilityCard() {
  const { data } = useLoad(() => apiGet<{turns:number;modelCalls:number;estimatedCostUsd:number;avgModelMs:number|null;fallbacks:number}>('/api/admin/ai-observability?days=30'));
  if (!data) return null;
  return <section className="a-surface mb-5 rounded-3xl p-6"><h2 className="font-serif text-xl">Inés: costo y fallas (30 días)</h2>
    <p className="a-muted mt-2 text-sm">Turnos: {data.turns} · Llamadas DeepSeek: {data.modelCalls} · Costo estimado: US${data.estimatedCostUsd.toFixed(4)} · Latencia media modelo: {data.avgModelMs ?? '—'} ms · Fallbacks: {data.fallbacks}. Sin texto de pacientes.</p></section>;
}
function AiTab({ toast }: { toast: Toast }) {
  const { data, error, loading, reload } = useLoad(async () => {
    const [ai, kb, integrations] = await Promise.all([
      adminApi.aiSettings<{ settings: AiSettings; configured: boolean; mode: string }>(),
      adminApi.knowledgeBase<{ items: KbItem[] }>(),
      // Solo para etiquetar «IA activada» con el estado real de Messenger;
      // si esta consulta falla, no bloquea la pestaña (null = sin dato).
      adminApi.integrations<Integration[]>().catch(() => null),
    ]);
    const messenger = integrations?.find((i) => i.provider === 'messenger');
    return { ai, kb: kb.items, messengerConfigured: messenger ? messenger.configured : null };
  });
  const [form, setForm] = useState<AiSettings>({ enabled: false });
  const [kbForm, setKbForm] = useState({ title: '', question: '', category: 'General', content: '', active: true });
  const [kbSearch, setKbSearch] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => { if (data) setForm(data.ai.settings); }, [data]);

  async function saveAi() {
    // PUT /ai-settings preserva mainOffer y rules guardados (y valida los
    // que vengan); enabled solo queda true si se manda true explícito.
    // Las reglas vacías o >8000 son 400 en servidor: se avisa antes.
    if (!String(form.rules ?? '').trim()) { toast('Las reglas de la IA no pueden quedar vacías.', false); return; }
    if (String(form.rules).length > 8000) { toast('Las reglas de la IA son demasiado largas (máx. 8 000 caracteres).', false); return; }
    setBusy('ai');
    try {
      const r = await adminApi.putAiSettings<{ settings: AiSettings }>(form);
      setForm(r.settings);
      toast('Configuración guardada: aplican «IA activada» y las reglas; modelo, tono, saludo, respuesta de respaldo y permisos siguen sin efecto hoy.');
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(''); }
  }
  async function addKb() {
    if (!kbForm.title.trim() || !kbForm.content.trim()) { toast('La entrada necesita título y contenido.', false); return; }
    if (kbForm.title.trim().length > 200) { toast('El título es demasiado largo (máx. 200 caracteres).', false); return; }
    if (kbForm.content.trim().length > 20000) { toast('El contenido es demasiado largo (máx. 20 000 caracteres).', false); return; }
    setBusy('kb');
    try {
      await adminApi.createKnowledge({
        title: kbForm.title.trim(), question: kbForm.question.trim() || kbForm.title.trim(),
        category: kbForm.category.trim() || 'General', content: kbForm.content.trim(), active: kbForm.active,
      });
      toast('Entrada agregada a la base de conocimiento.');
      setKbForm({ title: '', question: '', category: 'General', content: '', active: true });
      await reload();
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(''); }
  }
  async function removeKb(id: string) {
    if (!confirm('¿Eliminar esta entrada de conocimiento?')) return;
    setBusy(`kb-${id}`);
    try { await adminApi.deleteKnowledge(id); toast('Entrada eliminada.'); await reload(); }
    catch (e) { toast(errMsg(e), false); }
    finally { setBusy(''); }
  }
  const check = (label: string, key: keyof AiSettings) => (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
      <input type="checkbox" className="size-5 shrink-0 accent-[#b76e79]" checked={!!form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.checked })} />{label}
    </label>
  );
  // Interruptores guardados que el motor NO lee (parseAiSettings solo toma
  // enabled/rules/mainOffer): deshabilitados y etiquetados, no botones
  // muertos. El valor guardado se conserva tal cual al guardar la IA
  // (sigue en `form`), pero moverlos no cambiaría nada hoy.
  const inertCheck = (label: string, key: keyof AiSettings) => (
    <label className="a-muted flex min-h-11 cursor-not-allowed items-center gap-3 text-sm font-medium">
      <input type="checkbox" className="size-5 shrink-0 accent-[#b76e79]" checked={!!form[key]} disabled
        aria-label={`${label} (sin efecto hoy)`} />
      {label} <Badge tone="gray">Sin efecto hoy</Badge>
    </label>
  );
  const offer = form.mainOffer;
  const kbActiveCount = (data?.kb ?? []).filter((i) => (i.isActive ?? i.is_active ?? 1) === 1).length;
  const kbVisible = (data?.kb ?? []).filter((item) => {
    const q = kbSearch.trim().toLowerCase();
    if (!q) return true;
    return [item.title, item.question, item.category, item.content, item.answer]
      .some((v) => String(v ?? '').toLowerCase().includes(q));
  });

  return (
    <LoadState loading={loading} error={error} onRetry={() => void reload()}>
      <div className="mb-5">
        <Alert tone="info">
          <Bot className="mr-1 inline size-4" />
          {data?.ai.configured
            ? 'Clave de DeepSeek presente y utilizable según el servidor, sin verificar en vivo: no se afirma conexión ni saldo. Solo recibe contexto administrativo, nunca expedientes ni datos clínicos. La clave jamás se muestra ni se pide en esta pantalla.'
            : 'Adaptador de prueba/apagado: DeepSeek no está operando. Puede faltar una clave utilizable o el modo demo puede estar bloqueando las llamadas reales; el modo reportado por el servidor, abajo, dice cuál es. La cuenta ya está creada a nombre de Pandito y ya tiene saldo; la clave se carga por el flujo seguro (secreto del Worker, nunca en esta pantalla ni por chat).'}
          {data?.ai.mode && <span className="opacity-80"> Modo reportado por el servidor: {data.ai.mode}.</span>}
        </Alert>
      </div>
      <AiObservabilityCard />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <section className="a-surface rounded-3xl p-6">
          <h2 className="font-serif text-xl">Asistente de Messenger</h2>
          {offer?.name && (
            <div className="a-surface2 mt-4 rounded-2xl p-4 text-sm leading-relaxed">
              <p className="font-bold">Oferta principal que ofrece primero</p>
              <p className="mt-1">
                {offer.name}{offer.priceLabel ? ` · ${offer.priceLabel}` : ''}
                {offer.doctor ? ` · ${offer.doctor}` : ''}
              </p>
              {Array.isArray(offer.includes) && offer.includes.length > 0 && (
                <p className="a-muted mt-1">Incluye: {offer.includes.join(', ')}.</p>
              )}
              {offer.address && <p className="a-muted mt-1">{offer.address}</p>}
              {Array.isArray(offer.pendingConfirmation) && offer.pendingConfirmation.length > 0 && (
                <p className="a-muted mt-1">Por confirmar (la IA no debe inventarlo): {offer.pendingConfirmation.join(', ')}.</p>
              )}
              <p className="a-muted mt-2 text-xs">Guardada en la configuración de IA; guardar desde esta pantalla la conserva tal cual (la API la preserva y la valida).</p>
            </div>
          )}
          <p className="a-muted mt-3 text-sm">
            Hoy el motor de la IA solo aplica <b>«IA activada»</b> y las <b>reglas</b> (más la oferta
            principal y la base de conocimiento). Modelo, tono, saludo, respuesta de respaldo y los
            permisos de agendar/reagendar/escalar están guardados, pero el motor no los lee: van
            <b> deshabilitados y etiquetados «Sin efecto hoy»</b> para no ofrecer controles muertos.
            El modelo real lo fija el servidor, no este panel; agendar/reagendar y escalar dudas
            clínicas los rigen hoy las herramientas y guardas fijas del servidor.
          </p>
          <div className="mt-4 grid gap-4">
            <div>
              {check(!data?.ai.configured
                ? 'IA activada (guardada; sin efecto hasta que DeepSeek opere)'
                : data.messengerConfigured === false
                  ? 'IA activada (guardada; sin efecto hasta que Messenger opere)'
                  : 'IA activada para responder por Messenger', 'enabled')}
              {!data?.ai.configured && (
                <p className="a-muted text-xs">
                  Encenderla hoy no hace que responda la IA: DeepSeek no está operando (motivo arriba).
                  Queda guardada para cuando la clave opere; mientras tanto responde el mensaje seguro
                  del sistema o una persona, según Messenger.
                </p>
              )}
              {data?.ai.configured && data.messengerConfigured === false && (
                <p className="a-muted text-xs">
                  DeepSeek puede operar, pero Messenger no (sin token utilizable de la página o demo
                  bloqueando; detalle en Integraciones): encenderla hoy no manda ninguna respuesta.
                  Queda guardada para cuando Messenger opere.
                </p>
              )}
              {data?.ai.configured && data.messengerConfigured === null && (
                <p className="a-muted text-xs">
                  No se pudo consultar el estado de Messenger: no se afirma que la IA pueda responder
                  por ese canal; revisa Integraciones.
                </p>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div><Label htmlFor="sys-ai-model">Modelo DeepSeek <Badge tone="gray">Sin efecto hoy</Badge></Label>
                <Input id="sys-ai-model" value={form.model ?? ''} disabled aria-describedby="sys-ai-model-note" />
                <p id="sys-ai-model-note" className="a-muted mt-1 text-xs">Valor guardado en el panel; el modelo efectivo de las llamadas lo fija el servidor, no este campo.</p></div>
              <div><Label htmlFor="sys-ai-tone">Tono <Badge tone="gray">Sin efecto hoy</Badge></Label>
                <Input id="sys-ai-tone" value={form.tone ?? ''} disabled aria-describedby="sys-ai-tone-note" />
                <p id="sys-ai-tone-note" className="a-muted mt-1 text-xs">Guardado; el motor no lo lee hoy.</p></div>
            </div>
            <div><Label htmlFor="sys-ai-greeting">Saludo <Badge tone="gray">Sin efecto hoy</Badge></Label>
              <Textarea id="sys-ai-greeting" value={form.greeting ?? ''} disabled aria-describedby="sys-ai-greeting-note" />
              <p id="sys-ai-greeting-note" className="a-muted mt-1 text-xs">Guardado; el motor no lo lee hoy (el saludo real sale de las reglas y la oferta principal).</p></div>
            <div><Label htmlFor="sys-ai-rules">Reglas (sin diagnósticos)</Label>
              <Textarea id="sys-ai-rules" className="min-h-28" value={form.rules ?? ''} onChange={(e) => setForm({ ...form, rules: e.target.value })} />
              <p className="a-muted mt-1 text-xs">
                {String(form.rules ?? '').length}/8 000 caracteres guardables.
                {String(form.rules ?? '').length > 4000 && (
                  <span className="font-semibold text-amber-700 dark:text-amber-300"> Ojo: el motor solo manda los primeros
                  4 000 caracteres a la IA; lo que pase de ahí se guarda pero no la instruye.</span>
                )}
              </p></div>
            <div><Label htmlFor="sys-ai-fallback">Respuesta de respaldo <Badge tone="gray">Sin efecto hoy</Badge></Label>
              <Textarea id="sys-ai-fallback" value={form.fallbackMessage ?? ''} disabled aria-describedby="sys-ai-fallback-note" />
              <p id="sys-ai-fallback-note" className="a-muted mt-1 text-xs">Guardada; el motor no la lee hoy (usa su mensaje seguro fijo con la oferta principal).</p></div>
            {inertCheck('Puede agendar citas', 'canBook')}
            {inertCheck('Puede reagendar / cancelar', 'canReschedule')}
            {inertCheck('Escalar a humano ante dudas clínicas', 'escalateOnMedical')}
          </div>
          <div className="mt-5 flex justify-end">
            <Button loading={busy === 'ai'} onClick={() => void saveAi()}><Save className="size-4" /> Guardar IA</Button>
          </div>
        </section>

        <section className="a-surface rounded-3xl p-6">
          <h2 className="flex items-center gap-2 font-serif text-xl"><BookOpen className="a-accent size-5" /> Base de conocimiento</h2>
          <p className="a-muted mt-1 text-sm">Solo información administrativa: horarios, servicios, precios, cómo agendar. Sin datos clínicos.
            La lista carga hasta 200 entradas y la IA solo consulta las <b>30 activas</b> primeras por orden interno:
            si hay más de 30 activas, el resto no llega a la IA aunque aquí se vean «Activa».</p>
          {(data?.kb ?? []).filter((i) => (i.isActive ?? i.is_active ?? 1) === 1).length > 30 && (
            <p className="mt-2 text-sm font-medium text-amber-700 dark:text-amber-300">
              Hay {(data?.kb ?? []).filter((i) => (i.isActive ?? i.is_active ?? 1) === 1).length} entradas activas:
              solo las 30 primeras por orden interno llegan a la IA; desactiva las que no deban competir.
            </p>
          )}
          {(data?.kb.length ?? 0) >= 200 && (
            <p className="mt-2 text-sm font-medium text-amber-700 dark:text-amber-300">
              Se llegó al tope de 200 entradas cargadas: puede haber más que no salen en esta lista ni en la búsqueda.
            </p>
          )}
          <div className="mt-4 grid gap-3">
            <Input value={kbForm.title} aria-label="Título de la entrada de conocimiento" placeholder="Título (ej. Chequeo ginecológico completo)"
              onChange={(e) => setKbForm({ ...kbForm, title: e.target.value })} />
            <Input value={kbForm.question} aria-label="Pregunta que responde (opcional)" placeholder="Pregunta que responde (opcional)"
              onChange={(e) => setKbForm({ ...kbForm, question: e.target.value })} />
            <Input value={kbForm.category} aria-label="Categoría de la entrada" placeholder="Categoría"
              onChange={(e) => setKbForm({ ...kbForm, category: e.target.value })} />
            <Textarea value={kbForm.content} aria-label="Respuesta aprobada por el consultorio" placeholder="Respuesta aprobada por el consultorio"
              onChange={(e) => setKbForm({ ...kbForm, content: e.target.value })} />
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
              <input type="checkbox" className="size-5 shrink-0 accent-[#b76e79]" checked={kbForm.active}
                onChange={(e) => setKbForm({ ...kbForm, active: e.target.checked })} />
              Activa para la IA{data?.ai.configured ? '' : ' (cuando DeepSeek opere)'}
            </label>
            <Button loading={busy === 'kb'} onClick={() => void addKb()}><Plus className="size-4" /> Agregar entrada</Button>
          </div>
          <div className="relative mt-6">
            <Search className="a-muted pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2" />
            <Input className="!pl-10" value={kbSearch} placeholder="Buscar en la base de conocimiento…"
              aria-label="Buscar en la base de conocimiento"
              onChange={(e) => setKbSearch(e.target.value)} />
          </div>
          <ul className="mt-4 space-y-3">
            {kbVisible.map((item) => {
              const active = (item.isActive ?? item.is_active ?? 1) === 1;
              return (
                <li key={item.id} className="a-surface2 rounded-2xl p-4" style={{ opacity: active ? 1 : 0.6 }}>
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-bold">{item.title}</p>
                    <Button size="sm" variant="ghost" aria-label={`Eliminar entrada: ${item.title}`}
                      loading={busy === `kb-${item.id}`} onClick={() => void removeKb(item.id)}>
                      <Trash2 className="size-4" /></Button>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {item.category && <Badge tone="beige">{item.category}</Badge>}
                    <Badge tone={active && kbActiveCount <= 30 && data?.ai.configured ? 'green' : 'gray'}>
                      {!active ? 'Inactiva'
                        : kbActiveCount > 30 ? 'Activa · sujeta al tope de 30'
                        : data?.ai.configured ? 'Activa' : 'Activa · IA sin operar'}
                    </Badge>
                  </div>
                  {item.question && item.question !== item.title && (
                    <p className="mt-2 text-sm font-medium">¿{item.question.replace(/^[¿?]+|[¿?]+$/g, '')}?</p>
                  )}
                  <p className="a-muted mt-1 text-sm leading-relaxed">{item.content ?? item.answer}</p>
                </li>
              );
            })}
            {(data?.kb.length ?? 0) === 0 && <li className="a-muted text-sm">Sin entradas todavía.</li>}
            {(data?.kb.length ?? 0) > 0 && kbVisible.length === 0 && (
              <li className="a-muted text-sm">Ninguna entrada coincide con “{kbSearch}”.</li>
            )}
          </ul>
        </section>
      </div>
    </LoadState>
  );
}

// Solo estas claves lee el motor; el GET también devuelve claves internas
// extra del seed que ningún motor lee: mostrarlas como interruptores sería
// ofrecer botones muertos. Al guardar, el PUT parcial del servidor las
// conserva tal cual (merge), no se borran ni se reviven desde aquí.
const MOTOR_AUTOMATION_KEYS = new Set([
  'confirmation', 'reminder_24h', 'reminder_2h', 'waitlist_notify', 'no_show_followup',
]);
// De las 5, estas dos NO tienen emisor hoy (lista de espera y seguimiento
// son manuales): se muestran para que se vean las 5 claves del servidor,
// pero con interruptor y canal deshabilitados. Encenderlas sería un botón
// muerto que promete un aviso que nunca sale.
const MANUAL_AUTOMATION_KEYS = new Set(['waitlist_notify', 'no_show_followup']);
const normalizeAutomationList = (rows: Automation[]): Automation[] => rows
  .filter((a) => MOTOR_AUTOMATION_KEYS.has(a.key))
  .map((a) => (MANUAL_AUTOMATION_KEYS.has(a.key) ? { ...a, enabled: false } : a));

function AutomationsTab({ toast }: { toast: Toast }) {
  const { data, error, loading, reload } = useLoad(async () => {
    const [automations, integrations] = await Promise.all([
      adminApi.automations<{ automations: Automation[] }>(),
      adminApi.integrations<Integration[]>().catch(() => [] as Integration[]),
    ]);
    return { automations: automations.automations, integrations };
  });
  const [list, setList] = useState<Automation[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data) setList(normalizeAutomationList(data.automations));
  }, [data]);
  const extraKeys = (data?.automations ?? []).filter((a) => !MOTOR_AUTOMATION_KEYS.has(a.key)).length;
  // Sin dato de integraciones no se deduce «no puede enviar»: solo se avisa
  // cuando el servidor reportó el canal como no configurado.
  const integrationsKnown = (data?.integrations ?? []).length > 0;
  const configured = (provider: string) =>
    (data?.integrations ?? []).find((i) => i.provider === provider)?.configured === true;
  const channelWarning = (a: Automation): string | null => {
    if (!a.enabled || !integrationsKnown) return null;
    const missing: string[] = [];
    if ((a.channel === 'email' || a.channel === 'both') && !configured('resend')) missing.push('Resend no puede enviar de verdad (clave, remitente de dominio propio o demo por revisar en Integraciones; reply_to no se usa): el correo queda en cola de prueba');
    if ((a.channel === 'messenger' || a.channel === 'both') && !configured('messenger')) missing.push('Messenger no puede enviar de verdad (token de la página o demo por revisar en Integraciones): el mensaje queda en cola de prueba');
    return missing.length ? missing.join(' · ') + '.' : null;
  };
  async function save() {
    setBusy(true);
    try {
      const r = await adminApi.putAutomations<{ automations: Automation[] }>({ automations: list });
      setList(normalizeAutomationList(r.automations));
      toast('Automatizaciones guardadas: confirmación y recordatorios ya las aplican en panel, página pública, enlace de gestión y Messenger.');
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(false); }
  }
  return (
    <LoadState loading={loading} error={error} onRetry={() => void reload()}>
      <section className="a-surface rounded-3xl p-6">
        <h2 className="flex items-center gap-2 font-serif text-xl"><Bell className="a-accent size-5" /> Confirmaciones y recordatorios</h2>
        <p className="a-muted mt-1 text-sm">
          Correo (Resend) y Messenger. Sin credenciales quedan en cola de prueba y se avisa en cada fila.
          {integrationsKnown && !configured('resend') && ' Resend hoy no puede enviar de verdad (el motivo exacto —clave, remitente o demo— está en Integraciones) y reply_to no se usa, así que el correo no sale de verdad.'}
          {!integrationsKnown && ' El estado de los canales no se pudo consultar: revisa Integraciones antes de asumir que un aviso sale de verdad.'}
        </p>
        {extraKeys > 0 && (
          <p className="a-muted mt-2 text-sm">
            El servidor también guarda {extraKeys} clave(s) interna(s) de configuración que ningún
            motor de avisos lee; no se muestran como interruptores porque no cambian ningún envío.
          </p>
        )}
        <div className="mt-3">
          <Alert tone="info">
            Confirmación y recordatorios (9:00 a. m. del día de la cita y 2 h antes) <b>sí se aplican</b> en todas las vías que
            crean o reagendan citas (panel, página pública, enlace de gestión y recepcionista de
            Messenger): apagarlos detiene ese aviso y el canal acota el que eligió la paciente
            (intersección). «Lista de espera» y «seguimiento si no asistió» todavía no tienen motor
            que los envíe: van deshabilitados y son manuales, no se pueden encender desde aquí.
            Cancelación y reagendado siempre avisan (transaccionales).
          </Alert>
        </div>
        {list.length === 0
          ? <p className="a-muted mt-5 text-sm">El servidor no devolvió automatizaciones.</p>
          : (
            <ul className="mt-5 space-y-3">
              {list.map((a, i) => {
                const manual = MANUAL_AUTOMATION_KEYS.has(a.key);
                const warning = manual ? null : channelWarning(a);
                return (
                  <li key={a.key} className="a-surface2 rounded-2xl p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-52 flex-1">
                        <p className="font-bold">{a.name}</p>
                        {a.description && <p className="a-muted text-sm">{a.description}</p>}
                      </div>
                      <Select className="!w-44" value={a.channel} disabled={manual} aria-label={`Canal de ${a.name}`}
                        onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, channel: e.target.value } : x)))}>
                        <option value="email">Correo</option>
                        <option value="messenger">Messenger</option>
                        <option value="both">Ambos</option>
                      </Select>
                      <label className="flex min-h-11 cursor-pointer items-center gap-2 px-1 text-sm font-semibold">
                        <input type="checkbox" className="size-5 shrink-0 accent-[#b76e79]" checked={a.enabled} disabled={manual}
                          onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)))} />
                        {manual ? 'Manual · sin envío automático' : a.enabled ? 'Activa' : 'Apagada'}
                      </label>
                    </div>
                    {warning && <p className="mt-2 text-sm font-medium text-amber-700 dark:text-amber-300">{warning}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        <div className="mt-5 flex justify-end">
          <Button loading={busy} disabled={list.length === 0} title={list.length===0?'No hay automatizaciones cargadas para guardar':undefined} onClick={() => void save()}>
            <Save className="size-4" /> Guardar automatizaciones
          </Button>
        </div>
      </section>
    </LoadState>
  );
}

// Variables reales del motor de plantillas (worker/integrations/templates.ts + seed).
const TEMPLATE_VARS = ['patient_name', 'service_name', 'doctor_name', 'date', 'time', 'clinic_name', 'code', 'manage_url', 'booking_url', 'appointment_code', 'appointment_date', 'appointment_time', 'reminder_label'];
const PREVIEW_VALUES: Record<string, string> = {
  patient_name: 'Paciente Demo', service_name: 'Chequeo ginecológico completo',
  doctor_name: 'Dra. Blanca Carranza', date: 'lunes 4 de enero de 2027', time: '4:40 p.m.',
  clinic_name: 'Ginecología Integral Gto', code: 'PM-DEMO01',
  manage_url: 'el enlace seguro de tu comprobante de reserva', booking_url: 'https://ejemplo.demo/',
  appointment_code: 'PM-DEMO01', appointment_date: 'lunes 4 de enero de 2027', appointment_time: '4:40 p.m.', reminder_label: 'de hoy',
};
// Igual que el motor (renderTemplate): variable desconocida se borra del
// mensaje, no se queda literal. La vista previa lo refleja tal cual.
const renderPreview = (text: string) =>
  text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, key: string) => PREVIEW_VALUES[key] ?? '');
const unknownVars = (t: Template): string[] => [...new Set(
  [...`${t.subject ?? ''} ${t.body}`.matchAll(/\{\{\s*(\w+)\s*\}\}/g)]
    .map((m) => m[1]).filter((v) => !TEMPLATE_VARS.includes(v)),
)];
// Placeholder malformado ({{patient-name}}, {{patient.name}} o sin cerrar):
// el motor lo marca faltante y puede quedar literal en el aviso.
const malformedVars = (t: Template): boolean => {
  const rest = `${t.subject ?? ''} ${t.body}`.replace(/\{\{\s*\w+\s*\}\}/g, '');
  return rest.includes('{{');
};
// Claves que el motor de avisos busca de verdad; otra clave guardada no se usa.
const MOTOR_TEMPLATE_KEYS = new Set([
  'appointment_confirmation', 'appointment_reminder', 'appointment_cancelled',
  'appointment_rescheduled', 'waitlist_available',
]);

// Plantilla que hoy no manda nada: clave que el motor no busca, o la de
// lista de espera (clave del motor sin emisor automático). Sus campos van
// deshabilitados; se conserva tal cual al guardar las demás.
const isInertTemplate = (t: Template) =>
  !MOTOR_TEMPLATE_KEYS.has(t.key) || t.key === 'waitlist_available';

function TemplatesTab({ toast }: { toast: Toast }) {
  const { data, error, loading, reload } = useLoad(() => adminApi.templates<{ templates: Template[] }>());
  const [list, setList] = useState<Template[]>([]);
  const [preview, setPreview] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setList(data.templates); }, [data]);
  async function save() {
    // Solo se validan las editables: una inerte deshabilitada no debe
    // bloquear guardar las demás por un campo que no se puede tocar.
    const editable = list.filter((t) => !isInertTemplate(t));
    if (editable.some((t) => !t.name.trim())) { toast('Ninguna plantilla editable puede quedar sin nombre (el servidor pondría «Plantilla» en silencio).', false); return; }
    if (editable.some((t) => !t.body.trim())) { toast('Ninguna plantilla editable puede quedar con el mensaje vacío.', false); return; }
    if (editable.some((t) => t.body.length > 10000)) { toast('Hay una plantilla demasiado larga (máx. 10 000 caracteres por mensaje).', false); return; }
    if (editable.some((t) => t.channel === 'email' && !String(t.subject ?? '').trim())) {
      toast('Las plantillas de correo necesitan asunto.', false); return;
    }
    setBusy(true);
    try {
      const r = await adminApi.putTemplates<{ templates: Template[] }>({ templates: list });
      setList(r.templates);
      const unused = r.templates.filter((t) => !MOTOR_TEMPLATE_KEYS.has(t.key));
      const hasWaitlist = r.templates.some((t) => t.key === 'waitlist_available');
      toast(unused.length
        ? `Plantillas guardadas, pero ${unused.length} tienen una clave que el motor no busca (${unused.map((t) => t.key).join(', ')}): esas no se usarán en los avisos.`
        : hasWaitlist
          ? 'Plantillas guardadas. Confirmación, recordatorios, cancelación y reagendado sí se usan; la de lista de espera sigue sin envío automático.'
          : 'Plantillas guardadas. Se usan en confirmación, recordatorios, cancelación y reagendado.', unused.length === 0);
    } catch (e) { toast(errMsg(e), false); }
    finally { setBusy(false); }
  }
  return (
    <LoadState loading={loading} error={error} onRetry={() => void reload()}>
      <p className="a-muted mb-4 text-sm">
        Variables disponibles: {TEMPLATE_VARS.map((v) => `{{${v}}}`).join(' ')}.
        La vista previa usa datos demo de ejemplo, no envía nada.
      </p>
      {list.length === 0
        ? <p className="a-muted text-sm">El servidor no devolvió plantillas.</p>
        : (
          <div className="grid items-start gap-4 lg:grid-cols-2">
            {list.map((t, i) => {
              const id = `${t.key}-${t.channel}`;
              const inert = isInertTemplate(t);
              return (
                <section key={id} className="a-surface rounded-3xl p-6">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-serif text-lg">{t.name}</h3>
                    <div className="flex flex-wrap gap-1.5">
                      {inert && <Badge tone="gray">Sin envío automático hoy</Badge>}
                      <Badge tone={t.channel === 'email' ? 'beige' : 'rose'}>{t.channel === 'email' ? 'Correo' : 'Messenger'}</Badge>
                    </div>
                  </div>
                  <p className="a-muted mt-0.5 text-xs">Clave: {t.key}</p>
                  {t.key === 'waitlist_available' && (
                    <p className="mt-2 text-sm font-medium text-amber-700 dark:text-amber-300">
                      Clave del motor, pero hoy ningún aviso automático la envía (la lista de espera es manual):
                      campos deshabilitados hasta que exista ese emisor; se conserva tal cual.
                    </p>
                  )}
                  {!inert && malformedVars(t) && (
                    <p className="mt-2 text-sm font-medium text-amber-700 dark:text-amber-300">
                      Hay un marcador mal formado (p. ej. {'{{patient-name}}'} o sin cerrar): el motor no lo
                      sustituye y puede quedar literal en el aviso. Usa solo las variables listadas arriba.
                    </p>
                  )}
                  {!MOTOR_TEMPLATE_KEYS.has(t.key) && (
                    <p className="mt-2 text-sm font-medium text-amber-700 dark:text-amber-300">
                      Esta clave no la busca el motor de avisos: campos deshabilitados, no cambia ningún
                      mensaje real y se conserva tal cual al guardar las demás.
                    </p>
                  )}
                  {!inert && unknownVars(t).length > 0 && (
                    <p className="mt-2 text-sm font-medium text-amber-700 dark:text-amber-300">
                      Variables no soportadas ({unknownVars(t).map((v) => `{{${v}}}`).join(' ')}):
                      el motor las borra del mensaje al enviar.
                    </p>
                  )}
                  <div className="mt-3"><Label htmlFor={`tpl-${id}-name`}>Nombre{inert ? ' (sin envío automático hoy)' : ''}</Label>
                    <Input id={`tpl-${id}-name`} value={t.name} disabled={inert} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /></div>
                  {t.channel === 'email' && (
                    <div className="mt-3"><Label htmlFor={`tpl-${id}-subject`}>Asunto{inert ? ' (sin envío automático hoy)' : ''}</Label>
                      <Input id={`tpl-${id}-subject`} value={t.subject ?? ''} disabled={inert} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, subject: e.target.value } : x)))} /></div>
                  )}
                  <div className="mt-3"><Label htmlFor={`tpl-${id}-body`}>Mensaje{inert ? ' (sin envío automático hoy)' : ''}</Label>
                    <Textarea id={`tpl-${id}-body`} className="min-h-28" value={t.body} disabled={inert}
                      onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))} />
                    <p className={`mt-1 text-xs ${t.body.length > 10000 ? 'font-bold text-red-600' : 'a-muted'}`}>
                      {t.body.length}/10 000 caracteres. {'{{manage_url}}'} no es un enlace: se resuelve como
                      «el enlace seguro de tu comprobante de reserva», igual que en la vista previa.
                    </p></div>
                  <div className="mt-3 flex justify-end">
                    <Button size="sm" variant="outline" aria-expanded={!!preview[id]} aria-controls={`tpl-${id}-preview`}
                      onClick={() => setPreview({ ...preview, [id]: !preview[id] })}>
                      <Eye className="size-4" /> {preview[id] ? 'Ocultar vista previa' : 'Vista previa (demo)'}
                    </Button>
                  </div>
                  {preview[id] && (
                    <div id={`tpl-${id}-preview`} className="a-surface2 mt-3 rounded-2xl p-4 text-sm leading-relaxed">
                      {t.channel === 'email' && <p className="font-bold">{renderPreview(String(t.subject ?? ''))}</p>}
                      <p className="mt-1 whitespace-pre-wrap">{renderPreview(t.body)}</p>
                      <p className="a-muted mt-2 text-xs">Ejemplo con datos demo. No se envió ningún mensaje.</p>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      <div className="mt-5 flex justify-end">
        <Button loading={busy} disabled={list.length === 0} title={list.length===0?'No hay plantillas cargadas para guardar':undefined} onClick={() => void save()}>
          <Save className="size-4" /> Guardar plantillas
        </Button>
      </div>
    </LoadState>
  );
}

// ---------- Google Calendar: espejo opcional (/api/admin/google/*) ----------
// Contrato de worker/routes/google.ts. Honesto sin secretos: configured=false
// y solo NOMBRES de variables faltantes, nunca valores. La doctora consiente
// con SU cuenta de Google; aquí jamás se pide su contraseña.
interface GoogleDoctorStatus {
  doctorId: string; doctorName: string; isActive: boolean; connected: boolean;
  status: 'not_configured' | 'disconnected' | 'connected' | 'error';
  calendarId: string; busyCalendarIds?: string[]; writeCalendarId?: string;
  lastSyncAt: string | null; busySlots: number; canOperate: boolean;
}
interface GoogleStatus {
  configured: boolean; missing: string[]; redirectUriValid: boolean;
  // demo/contradicción: cero salidas externas. En disconnect eso significa
  // purga local SIN revocación remota en Google, y se avisa tal cual.
  demoBlocked?: boolean;
  scopes: string[]; doctors: GoogleDoctorStatus[];
}
// ?tenantId= lo propaga src/lib/api.ts solo si la sesión es superadmin;
// propagarlo aquí sin mirar el rol daría 403 a un usuario normal con un
// tenantId ajeno en la URL.
const googlePath = (action: string) => `/api/admin/google/${action}`;
// Solo la pantalla oficial de consentimiento: https, host exacto de cuentas
// de Google, sin usuario/contraseña ni puerto en la URL. Un startsWith
// dejaría pasar variantes con credenciales o host parecido.
function isGoogleAuthUrl(raw: string | undefined): raw is string {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && u.hostname === 'accounts.google.com'
      && !u.username && !u.password && !u.port;
  } catch { return false; }
}
const GOOGLE_DOCTOR_BADGE: Record<GoogleDoctorStatus['status'], { tone: 'green' | 'gold' | 'red' | 'gray'; label: string }> = {
  connected: { tone: 'green', label: 'Conectado' },
  disconnected: { tone: 'gray', label: 'Desconectado' },
  error: { tone: 'red', label: 'Error · hay que reconectar' },
  not_configured: { tone: 'gray', label: 'Opcional · desconectado' },
};
const GOOGLE_SCOPE_LABEL: Record<string, string> = {
  'https://www.googleapis.com/auth/calendar.events': 'ver y editar los eventos de su calendario',
  'https://www.googleapis.com/auth/calendar.freebusy': 'ver sus horarios ocupados',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly': 'ver la lista de sus calendarios para elegir cuáles bloquean',
};
// Solo NOMBRES de variable (MAYÚSCULAS_CON_GUION_BAJO): si el servidor
// mandara otra cosa en `missing`, no se ecoa en pantalla (podría ser un
// valor, no un nombre). Sin literales de nombres de secreto en el front.
const missingVarNames = (missing: string[] | undefined): string[] =>
  [...new Set((missing ?? []).filter((name) => /^[A-Z][A-Z0-9_]{2,63}$/.test(name)))];


interface GoogleCalendarItem { id: string; summary: string; primary: boolean; accessRole: string }
function GoogleCalendarSelector({ doctor, toast, onChanged }: {
  doctor: GoogleDoctorStatus; toast: Toast; onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [calendars, setCalendars] = useState<GoogleCalendarItem[]>([]);
  const [busyIds, setBusyIds] = useState<string[]>(doctor.busyCalendarIds ?? ['primary']);
  const [writeId, setWriteId] = useState(doctor.writeCalendarId ?? 'primary');
  const [error, setError] = useState('');
  async function load() {
    setOpen(true); setLoading(true); setError('');
    try {
      const r = await apiGet<{ calendars: GoogleCalendarItem[]; selection: { busyCalendarIds: string[]; writeCalendarId: string } }>(
        `${googlePath('calendars')}?doctorId=${encodeURIComponent(doctor.doctorId)}`);
      setCalendars(r.calendars);
      // 'primary' es alias del calendario principal, cuyo id real en la
      // lista es el correo: normalizar al cargar o marcar otro calendario
      // desmarcaba el principal (se quitaba el alias sin poner su id).
      const primaryId = r.calendars.find((cal) => cal.primary)?.id;
      const resolve = (id: string) => (id === 'primary' && primaryId ? primaryId : id);
      setBusyIds([...new Set(r.selection.busyCalendarIds.map(resolve))]);
      setWriteId(resolve(r.selection.writeCalendarId));
    } catch (e) { setError(errMsg(e)); }
    finally { setLoading(false); }
  }
  async function save() {
    setSaving(true);
    try {
      const r = await apiPost<{ detail: string }>(googlePath('calendars'), {
        doctorId: doctor.doctorId, busyCalendarIds: busyIds, writeCalendarId: writeId,
      });
      toast(r.detail); onChanged();
    } catch (e) { toast(errMsg(e), false); }
    finally { setSaving(false); }
  }
  if (!open) {
    return (
      <Button size="sm" variant="outline" onClick={() => void load()}>
        <CalendarDays className="size-4" /> Elegir calendarios
      </Button>
    );
  }
  return (
    <div className="a-surface mt-3 w-full rounded-2xl p-4">
      <p className="text-sm font-bold">Calendarios que bloquean horarios</p>
      <p className="a-muted mt-1 text-sm">
        Marca todos donde la doctora tenga citas reales (por ejemplo el principal y
        GINECOLOGIA INTEGRAL). Abajo elige en cuál se copian las citas de la plataforma.
      </p>
      {loading && <p className="a-muted mt-3 text-sm">Consultando calendarios en Google…</p>}
      {error && <Alert tone="error"><span className="font-semibold">No se pudieron listar.</span> {error}</Alert>}
      {!loading && !error && (
        <>
          <ul className="mt-3 space-y-2">
            {calendars.map((cal) => (
              <li key={cal.id} className="flex flex-wrap items-center gap-3 text-sm">
                <label className="flex items-center gap-2">
                  <input type="checkbox"
                    checked={busyIds.includes(cal.id)}
                    onChange={(e) => setBusyIds(e.target.checked
                      ? [...new Set([...busyIds, cal.id])]
                      : busyIds.filter((id) => id !== cal.id))} />
                  <span className="font-semibold">{cal.summary}</span>
                  {cal.primary && <Badge tone="gray">Principal</Badge>}
                </label>
                <label className="a-muted flex items-center gap-1.5">
                  <input type="radio" name={`write-${doctor.doctorId}`}
                    checked={writeId === cal.id}
                    disabled={!['owner', 'writer'].includes(cal.accessRole)}
                    onChange={() => setWriteId(cal.id)} />
                  Copiar citas aquí
                </label>
              </li>
            ))}
          </ul>
          {calendars.length === 0 && <p className="a-muted mt-3 text-sm">Google no devolvió calendarios.</p>}
          <div className="mt-3 flex gap-2">
            <Button size="sm" loading={saving} disabled={busyIds.length === 0} title={busyIds.length===0?'Marca al menos un calendario para guardar':undefined} onClick={() => void save()}>
              <Save className="size-4" /> Guardar calendarios
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cerrar</Button>
          </div>
        </>
      )}
    </div>
  );
}

function GoogleCalendarCard({ toast, onChanged }: { toast: Toast; onChanged: () => void }) {
  const { data, error, loading, reload } = useLoad(() => apiGet<GoogleStatus>(googlePath('status')));
  const [busy, setBusy] = useState('');
  const [confirmingConnect, setConfirmingConnect] = useState('');
  const [results, setResults] = useState<Record<string, { detail: string; ok: boolean; label?: string }>>({});
  const anyConnected = (data?.doctors ?? []).some((d) => d.connected);
  const anySynced = (data?.doctors ?? []).some((d) => d.connected && d.lastSyncAt);
  const headerBadge = !data
    ? { tone: 'gray' as const, label: 'Consultando estado…' }
    : anyConnected && data.configured && anySynced
      ? { tone: 'green' as const, label: 'Espejo activo · ya sincronizó' }
      : anyConnected && data.configured
        // Consentimiento guardado pero sin sincronización registrada:
        // verde «activo» afirmaría un espejo que aún no se probó.
        ? { tone: 'gold' as const, label: 'Conectado · sin sincronizar todavía' }
      : anyConnected
        // Hay conexión guardada pero este entorno no sincroniza (demo o
        // configuración incompleta): verde «activo» mentiría.
        ? { tone: 'gold' as const, label: 'Conexión guardada · espejo sin operar aquí' }
        : data.configured
          ? { tone: 'gold' as const, label: 'Listo para conectar · aún sin conectar' }
          : { tone: 'gray' as const, label: 'Opcional · desconectado' };

  async function connect(doctor: GoogleDoctorStatus) {
    // Confirmación dentro de la tarjeta, no window.confirm(): algunos
    // navegadores/automatizaciones descartan el diálogo nativo y el click
    // parecía no hacer nada, sin error visible.
    setConfirmingConnect(doctor.doctorId);
  }
  async function connectConfirmed(doctor: GoogleDoctorStatus) {
    setBusy(`connect-${doctor.doctorId}`);
    try {
      const r = await apiPost<{ authUrl?: string }>(googlePath('connect'), { doctorId: doctor.doctorId });
      // Solo navegar a la pantalla de consentimiento oficial de Google.
      if (!isGoogleAuthUrl(r.authUrl)) {
        toast('El servidor no devolvió la pantalla de autorización de Google. No se conectó nada.', false);
        await reload();
        return;
      }
      toast('Abriendo Google para que la doctora autorice con su cuenta…');
      window.location.assign(r.authUrl);
    } catch (e) {
      toast(errMsg(e), false);
      if (e instanceof ApiError && e.code === 'google_not_configured') await reload();
    } finally {
      // Si la navegación no ocurre (URL inválida o bloqueada), el botón
      // debe quedar usable para reintentar.
      setBusy('');
    }
  }
  async function sync(doctor: GoogleDoctorStatus) {
    setBusy(`sync-${doctor.doctorId}`);
    try {
      const r = await apiPost<{ detail: string }>(googlePath('sync'), { doctorId: doctor.doctorId });
      setResults({ ...results, [doctor.doctorId]: { detail: r.detail, ok: true } });
      toast(r.detail);
      await reload(); onChanged();
    } catch (e) {
      setResults({ ...results, [doctor.doctorId]: { detail: errMsg(e), ok: false } });
      toast(errMsg(e), false);
      await reload();
    } finally { setBusy(''); }
  }
  async function disconnect(doctor: GoogleDoctorStatus) {
    const ok = confirm(
      `¿Desconectar el Google Calendar de ${doctor.doctorName}?\n\n` +
      'Se borran de la plataforma sus tokens y los bloqueos que venían de Google (esos horarios quedan libres). ' +
      'Las citas del consultorio no se tocan. Los eventos ya copiados a Google no se borran de ahí, pero dejan de actualizarse.' +
      (data?.demoBlocked
        ? '\n\nOjo: este despliegue está en modo demo o con configuración contradictoria, así que NO se intentará ' +
          'revocar el acceso en Google (cero salidas externas): solo se borra lo local y, si el acceso sigue vivo ' +
          'en la cuenta de la doctora, habrá que revocarlo desde su cuenta de Google.'
        : ''));
    if (!ok) return;
    setBusy(`disconnect-${doctor.doctorId}`);
    try {
      const r = await apiPost<{ detail: string; demoBlocked?: boolean }>(
        googlePath('disconnect'), { doctorId: doctor.doctorId });
      if (r.demoBlocked) {
        // Purga local sí, revocación remota NO intentada: el detail del
        // servidor ya lo dice; no se pinta como desconexión completa en
        // Google ni con toast de éxito.
        setResults({ ...results, [doctor.doctorId]: { detail: r.detail, ok: false, label: 'Desconectado solo localmente: ' } });
        toast(r.detail, 'info');
      } else {
        setResults({ ...results, [doctor.doctorId]: { detail: r.detail, ok: true } });
        toast(r.detail);
      }
      await reload(); onChanged();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.code === 'google_connection_changed') {
        // Reconexión concurrente: la conexión nueva NO se borró y esta
        // desconexión no se aplicó. Ni «desconectado» ni afirmar que la
        // conexión actual opere (puede estar sin sincronizar o en demo):
        // se recarga y manda el estado real de la tarjeta.
        setResults({ ...results, [doctor.doctorId]: { detail: errMsg(e), ok: false, label: 'No se desconectó: ' } });
        toast(errMsg(e), false);
        await reload(); onChanged();
      } else {
        toast(errMsg(e), false);
      }
    }
    finally { setBusy(''); }
  }

  return (
    <article className="a-surface mb-4 rounded-3xl p-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="flex items-center gap-2 font-serif text-lg">
          <CalendarDays className="a-accent size-5" /> Google Calendar (espejo opcional)
        </h3>
        <div className="flex items-center gap-2">
          <Badge tone={headerBadge.tone}>{headerBadge.label}</Badge>
          <Button size="sm" variant="ghost" aria-label="Actualizar estado de Google Calendar"
            onClick={() => void reload()}><RefreshCw className="size-4" /></Button>
        </div>
      </div>
      <p className="a-muted mt-3 text-sm leading-relaxed">
        La agenda vive en esta plataforma y es la fuente de verdad: funciona igual sin Google.
        Si la doctora conecta <b>su</b> cuenta, el espejo copia sus citas al calendario destino
        que elijas y los eventos de todos los calendarios de bloqueo elegidos bloquean esos
        horarios aquí, para no encimar citas. Sin elegir nada se usa su calendario principal;
        si su agenda real vive en un secundario (por ejemplo GINECOLOGIA INTEGRAL), márcalo
        en «Elegir calendarios» tras conectar.
      </p>
      <p className="a-muted mt-2 flex items-start gap-1.5 text-sm leading-relaxed">
        <ShieldCheck className="a-accent mt-0.5 size-4 shrink-0" />
        <span>
          La autorización la da la doctora en la pantalla oficial de Google, con su cuenta y su contraseña
          solo en Google: esta plataforma nunca la ve ni la pide.
          {data && data.scopes.length > 0 && (
            <> Permiso solicitado: {data.scopes.map((s) => GOOGLE_SCOPE_LABEL[s] ?? 'un permiso de calendario adicional').join(' y ')}.
            Nada de correo, contactos ni archivos.</>
          )}
        </span>
      </p>

      {loading && !data && <p className="a-muted mt-4 text-sm">Consultando el estado real en el servidor…</p>}
      {error && !data && (
        <div className="mt-4">
          <Alert tone="error">
            <span className="font-semibold">No se pudo consultar Google Calendar.</span> {error}{' '}
            Mientras tanto se asume desconectado: nada se copia a Google.
            <Button size="sm" variant="outline" className="ml-3" onClick={() => void reload()}>Reintentar</Button>
          </Alert>
        </div>
      )}

      {data && !data.configured && (
        <div className="mt-4">
          <Alert tone="info">
            <b>Google no opera en este servidor</b> (configuración incompleta o bloqueada en este entorno;
            si hubiera una conexión guardada, no sincroniza aquí).{' '}
            {data.demoBlocked && (
              <>Este despliegue está en modo demo o con configuración contradictoria: cero salidas
              externas hacia Google, aunque hubiera credenciales cargadas.{' '}</>
            )}
            {missingVarNames(data.missing).length > 0 && (
              <>Faltan estos secretos del Worker (solo nombres, los valores nunca se muestran aquí):{' '}
                {missingVarNames(data.missing).map((name) => <code key={name} className="mx-0.5 font-semibold">{name}</code>)}.</>
            )}
            {!data.redirectUriValid && !data.missing.includes('GOOGLE_REDIRECT_URI') && (
              <> Además, <code className="font-semibold">GOOGLE_REDIRECT_URI</code> no coincide con este
              dominio y la ruta <code className="font-semibold">/api/admin/google/callback</code>.</>
            )}{' '}
            Mientras tanto no se puede conectar y no se ofrece el botón;
            la agenda del consultorio no depende de Google.
          </Alert>
        </div>
      )}

      {data && data.doctors.length === 0 && (
        <p className="a-muted mt-4 text-sm">El servidor no devolvió doctoras para este consultorio; no hay calendario que conectar.</p>
      )}
      {data && data.doctors.length > 0 && (
        <ul className="mt-4 space-y-3">
          {data.doctors.map((doctor) => {
            // Verde «Conectado» solo con conexión guardada + servidor
            // operando + sincronización registrada; un status suelto del
            // servidor no basta para afirmarlo.
            const badge = doctor.connected && !data.configured
              ? { tone: 'gold' as const, label: 'Conectada · sin operar en este entorno' }
              : doctor.connected && !doctor.lastSyncAt
                ? { tone: 'gold' as const, label: 'Conectada · sin sincronizar todavía' }
                : doctor.connected && data.configured && doctor.lastSyncAt
                  ? GOOGLE_DOCTOR_BADGE.connected
                  : doctor.status === 'error'
                    ? GOOGLE_DOCTOR_BADGE.error
                    : !data.configured
                      ? GOOGLE_DOCTOR_BADGE.not_configured
                      : GOOGLE_DOCTOR_BADGE.disconnected;
            const result = results[doctor.doctorId];
            // Sin secretos el estado colapsa a not_configured, pero puede
            // quedar una conexión guardada (bloqueos/sync previos): permitir
            // borrarla, porque desconectar no necesita los secretos.
            const mayHaveSavedConnection = doctor.busySlots > 0 || !!doctor.lastSyncAt;
            return (
              <li key={doctor.doctorId} className="a-surface2 rounded-2xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold">{doctor.doctorName}
                    {!doctor.isActive && <span className="a-muted ml-2 text-xs font-semibold">Doctora inactiva</span>}
                  </p>
                  <Badge tone={badge.tone}>{badge.label}</Badge>
                </div>
                <p className="a-muted mt-1 text-sm">
                  {doctor.connected && !data.configured
                    ? <>Hay una conexión guardada, pero en este entorno el espejo no opera (demo o
                        configuración incompleta): no se copia ni se actualiza nada en Google.
                        Los {doctor.busySlots} bloqueo{doctor.busySlots === 1 ? '' : 's'} ya guardado{doctor.busySlots === 1 ? '' : 's'} en
                        la plataforma sigue{doctor.busySlots === 1 ? '' : 'n'} ocupando horario hasta desconectar.</>
                    : doctor.connected
                      ? <>Calendarios elegidos de su cuenta · {doctor.busySlots} bloqueo{doctor.busySlots === 1 ? '' : 's'} de Google activo{doctor.busySlots === 1 ? '' : 's'}
                          {' · '}{doctor.lastSyncAt ? `Última sincronización: ${fmtWhen(doctor.lastSyncAt)}` : 'Sin sincronizar todavía'}</>
                    : doctor.status === 'error'
                      ? 'La conexión guardada ya no sirve (permiso revocado o clave cambiada). Hay que reconectar con la cuenta de la doctora; mientras tanto no se copia ni se bloquea nada desde Google.'
                      : 'Sin conectar: sus citas solo viven en esta plataforma y sus eventos de Google no bloquean horarios aquí.'}
                </p>
                {result && (
                  <p className="a-accent-bg mt-3 rounded-xl px-3 py-2 text-sm">
                    <b>{result.label ?? (result.ok ? 'Listo: ' : 'Sin éxito: ')}</b>{result.detail}
                  </p>
                )}
                {confirmingConnect === doctor.doctorId && !doctor.connected && data.configured && doctor.isActive && (
                  <div className="a-accent-bg mt-3 rounded-xl px-3 py-3 text-sm" role="alert">
                    <p>
                      Se abrirá Google para que {doctor.doctorName} autorice el acceso con <b>su propia cuenta</b>.
                      Debe hacerlo ella misma (o estar presente): nadie debe escribir su contraseña en esta plataforma.
                      El permiso es solo para su calendario.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button size="sm" loading={busy === `connect-${doctor.doctorId}`}
                        onClick={() => void connectConfirmed(doctor)}>
                        <Link2 className="size-4" /> Continuar a Google
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirmingConnect('')}>
                        Cancelar
                      </Button>
                    </div>
                  </div>
                )}
                {!doctor.canOperate
                  ? <p className="a-muted mt-3 text-sm">Tu rol no puede operar la conexión de esta doctora.</p>
                  : (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {doctor.connected && data.configured && (
                        <Button size="sm" variant="outline" loading={busy === `sync-${doctor.doctorId}`}
                          onClick={() => void sync(doctor)}>
                          <RefreshCw className="size-4" /> Sincronizar ahora
                        </Button>
                      )}
                      {doctor.connected && data.configured && (
                        <GoogleCalendarSelector doctor={doctor} toast={toast}
                          onChanged={() => { void reload(); onChanged(); }} />
                      )}
                      {!doctor.connected && data.configured && doctor.isActive && confirmingConnect !== doctor.doctorId && (
                        <Button size="sm" loading={busy === `connect-${doctor.doctorId}`}
                          onClick={() => void connect(doctor)}>
                          <Link2 className="size-4" />
                          {doctor.status === 'error' ? 'Reconectar con la cuenta de la doctora' : 'Conectar con la cuenta de la doctora'}
                        </Button>
                      )}
                      {!doctor.connected && !data.configured && (
                        <Badge tone="gray"><Link2 className="size-3.5" /> Conectar no disponible en el servidor</Badge>
                      )}
                      {!doctor.connected && data.configured && !doctor.isActive && (
                        <p className="a-muted text-sm">Doctora inactiva: hay que reactivarla antes de conectar su Google.</p>
                      )}
                      {(doctor.connected || doctor.status === 'error' || mayHaveSavedConnection) && (
                        <Button size="sm" variant="ghost" loading={busy === `disconnect-${doctor.doctorId}`}
                          onClick={() => void disconnect(doctor)}>
                          <Unlink className="size-4" />
                          {doctor.connected || doctor.status === 'error' ? 'Desconectar' : 'Borrar conexión guardada'}
                        </Button>
                      )}
                    </div>
                  )}
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}

function IntegrationsTab({ toast }: { toast: Toast }) {
  const { data, error, loading, reload } = useLoad(() => adminApi.integrations<Integration[]>());
  const [testing, setTesting] = useState('');
  const [results, setResults] = useState<Record<string, { detail: string; ok: boolean }>>({});
  // Siempre Messenger, DeepSeek, Resend y Turnstile, en ese orden. Google
  // Calendar tiene tarjeta propia (GoogleCalendarCard, con su endpoint de
  // estado por doctora): no se duplica en la rejilla genérica.
  const reported = data ?? [];
  const cards: Integration[] = [
    ...EXPECTED.filter((exp) => exp.provider !== 'google_calendar')
      .map((exp) => reported.find((i) => i.provider === exp.provider) ?? {
        provider: exp.provider, name: exp.name, configured: false, status: 'unknown',
        detail: exp.missing, optional: exp.optional,
      }),
    ...reported.filter((i) => i.provider !== 'google_calendar'
      && !EXPECTED.some((exp) => exp.provider === i.provider)),
  ];
  async function test(provider: string) {
    setTesting(provider);
    try {
      const r = await adminApi.testIntegration<{ detail: string; ok: boolean }>(provider);
      // El detail de la prueba ya trae el motivo real del servidor (sin
      // credenciales, incompletas o demo bloqueando) y aclara que no hubo
      // llamada externa: se muestra tal cual, sin reescribirlo aquí.
      const detail = r.detail;
      setResults({ ...results, [provider]: { detail, ok: r.ok } });
      // ok solo significa credenciales utilizables sin verificar en vivo
      // (esta prueba no llama a nadie): toast ámbar, nunca verde de éxito.
      toast(detail, r.ok ? 'info' : false);
      await reload();
    } catch (e) { toast(errMsg(e), false); }
    finally { setTesting(''); }
  }
  const configuredCount = cards.filter((i) => i.configured).length;
  return (
    <LoadState loading={loading} error={error} onRetry={() => void reload()}>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <p className="a-muted text-sm">
          {configuredCount} de {cards.length} integraciones reportadas como configuradas por el servidor
          (credenciales utilizables, sin verificar en vivo; Google Calendar se reporta en su propia tarjeta).
          «Comprobar credenciales» no llama al proveedor, no envía mensajes ni gasta saldo:
          solo revisa en el servidor si las credenciales pueden operar.
        </p>
        <Button size="sm" variant="outline" onClick={() => void reload()}>
          <RefreshCw className="size-4" /> Actualizar estado
        </Button>
      </div>
      <GoogleCalendarCard toast={toast} onChanged={() => void reload()} />
      <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        {cards.map((i) => {
          const badge = statusBadge(i);
          const result = results[i.provider];
          return (
            <article key={i.provider} className="a-surface rounded-3xl p-6">
              <div className="flex items-start justify-between gap-2">
                <h3 className="flex items-center gap-2 font-serif text-lg"><PlugZap className="a-accent size-5" />{i.name}</h3>
                <Badge tone={badge.tone}>{badge.label}</Badge>
              </div>
              {i.publicInfo?.pageName && (
                <p className="a-surface2 mt-3 rounded-xl px-3 py-2 text-xs">
                  Página: <b>{i.publicInfo.pageName}</b>
                  {/^\d+$/.test(i.publicInfo.pageId ?? '') && <> · page_id {i.publicInfo.pageId}</>}
                  {' '}(dato público, no secreto)
                </p>
              )}
              <p className="a-muted mt-3 text-sm leading-relaxed">{integrationDetail(i)}</p>
              {i.provider === 'turnstile' && (
                <p className="a-muted mt-2 text-sm leading-relaxed">
                  Van <b>juntas</b>: site key (pública, muestra el widget) y secret key (del servidor, lo verifica).
                  Solo el secret sin site key deja la reserva pública exigiendo una verificación que la página
                  no puede mostrar; solo la site key sin secret no verifica nada en el servidor.
                </p>
              )}
              {result && (
                <p className="a-accent-bg mt-3 rounded-xl px-3 py-2 text-sm">
                  <b>{result.ok ? 'Configurado sin verificar en vivo: ' : 'Comprobación sin conexión en vivo: '}</b>{result.detail}
                </p>
              )}
              {i.status === 'unknown'
                ? <p className="a-muted mt-5 text-sm">Sin datos del servidor: no hay credenciales que comprobar.</p>
                : <Button className="mt-5" size="sm" variant="outline" loading={testing === i.provider}
                    aria-label={`Comprobar credenciales de ${i.name} (sin llamada en vivo)`}
                    onClick={() => void test(i.provider)}>
                    <FlaskConical className="size-4" /> Comprobar credenciales (sin llamada en vivo)
                  </Button>}
            </article>
          );
        })}
      </div>
      <p className="a-muted mt-5 text-sm">
        La agenda vive en esta plataforma: es la fuente de verdad. Google Calendar es solo un espejo
        opcional que se conecta desde su tarjeta, con el consentimiento de la doctora en su cuenta;
        sin él, todo funciona igual. Las credenciales de los demás servicios se cargan como secretos
        del Worker, nunca desde esta pantalla.{' '}
        {!cards.find((i) => i.provider === 'deepseek')?.configured && <>
          DeepSeek: la cuenta ya está creada a nombre de Pandito y ya tiene saldo, pero según el
          servidor no está operando (el motivo exacto —sin clave, clave no utilizable o demo
          bloqueando— está en su tarjeta); el adaptador sigue en prueba/apagado, no se muestra
          conectado y la clave jamás se pide en esta pantalla ni por chat.{' '}
        </>}{' '}
        {!cards.find((i) => i.provider === 'resend')?.configured
          ? <>Resend: cuenta abierta a nombre de Pandito, pero según el servidor no puede enviar de
            verdad (el motivo exacto —clave, remitente de dominio propio o demo— está en su tarjeta),
            así que el correo sigue en cola de prueba y <b>reply_to no se usa</b>. </>
          : <>Resend: clave y remitente válido de dominio propio presentes según el servidor, con la
            verificación del dominio en vivo aún pendiente (esta pantalla no envía correo de prueba)
            y <b>reply_to no se usa</b>. </>}
        El correo
        de contacto <b>ginecologiaintegralgto@gmail.com</b> (editable en el Editor de la página) es
        solo contacto visible: <b>no es el remitente de Resend</b> hasta verificar un dominio propio
        en Resend (SPF/DKIM) y tampoco va como reply_to; sin eso, ningún correo sale “desde” esa
        cuenta de Gmail. El teléfono/WhatsApp <b>956 509 1964</b> es solo contacto humano visible:
        no hay automatización por WhatsApp; la automatización de mensajes es solo por Messenger
        (los avisos también pueden ir por correo Resend).
      </p>
    </LoadState>
  );
}

const LOG_STATUS: Record<string, { tone: 'green' | 'red' | 'gold' | 'gray'; label: string }> = {
  sent: { tone: 'green', label: 'Enviado' },
  delivered: { tone: 'green', label: 'Entregado' },
  failed: { tone: 'red', label: 'Falló' },
  queued: { tone: 'gold', label: 'En cola' },
  test_logged: { tone: 'gold', label: 'Cola de prueba · sin envío' },
  not_configured: { tone: 'gold', label: 'Sin configurar · sin envío' },
  skipped_window: { tone: 'gold', label: 'Omitido · fuera de ventana 24 h' },
  cancelled: { tone: 'gray', label: 'Cancelado' },
  queued_test: { tone: 'gold', label: 'Cola de prueba · sin envío' },
  demo: { tone: 'gold', label: 'Cola de prueba · sin envío' },
  processing: { tone: 'gold', label: 'Procesando' },
  pending: { tone: 'gold', label: 'Pendiente' },
  skipped: { tone: 'gray', label: 'Omitido' },
};
// Solo Messenger/correo son canales de aviso; cualquier valor heredado se
// nombra sin convertirlo en canal (nada de automatización por otro medio).
const logChannelLabel = (channel?: string) =>
  channel === 'email' ? 'Correo' : channel === 'messenger' ? 'Messenger' : 'Otro registro';
const logProviderLabel = (provider?: string) =>
  provider === 'messenger' || provider === 'meta_messenger' ? 'Messenger (Meta)'
    : provider === 'zernio' ? 'Zernio → Messenger'
      : provider === 'zapier' ? 'Puente anterior (histórico)'
      : provider === 'resend' ? 'Resend'
        : provider === 'deepseek' ? 'DeepSeek'
          : provider === 'demo' ? 'Prueba (sin envío)' : '—';

function LogsTab() {
  const { data, error, loading, reload } = useLoad(() => adminApi.notificationLogs<{ logs: Log[] }>());
  const logs = data?.logs ?? [];
  return (
    <LoadState loading={loading} error={error} onRetry={() => void reload()}>
      <div className="mb-4 flex justify-end">
        <Button size="sm" variant="outline" onClick={() => void reload()}>
          <RefreshCw className="size-4" /> Actualizar registros
        </Button>
      </div>
      {logs.length === 0 && (
        <Alert tone="info">
          Sin registros de notificaciones todavía. Cuando se encolen o envíen confirmaciones y
          recordatorios, quedarán registrados aquí. Sin credenciales de Resend/Messenger quedan en cola de prueba.
        </Alert>
      )}
      {logs.length >= 200 && (
        <p className="a-muted mb-3 text-sm">
          Se muestran hasta 200 registros mezclados (tope de la API: cola de trabajos + registro de
          intentos, así que un aviso puede aparecer dos veces, una por origen); puede haber registros
          más antiguos que no están cargados.
        </p>
      )}
      {logs.length > 0 && (
      <section className="a-surface overflow-x-auto rounded-3xl p-6">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead><tr className="a-muted border-b" style={{ borderColor: 'var(--a-border)' }}>
            <th className="py-2 pr-3">Fecha</th><th className="py-2 pr-3">Plantilla</th><th className="py-2 pr-3">Canal</th>
            <th className="py-2 pr-3">Proveedor</th><th className="py-2 pr-3">Estado</th><th className="py-2">Detalle</th>
          </tr></thead>
          <tbody>
            {logs.map((l) => {
              // DLQ visible: job failed con last_error dead_letter =
              // intentos agotados, sin más reintentos (no un fallo
              // transitorio que el cron vaya a rescatar).
              const isDeadLetter =
                l.source === 'notification_jobs' &&
                l.status === 'failed' &&
                String(l.lastError ?? '').startsWith('dead_letter:');
              const status = isDeadLetter
                ? { tone: 'red' as const, label: 'Falló definitivo · sin reintentos (DLQ)' }
                : LOG_STATUS[String(l.status)] ?? { tone: 'gold' as const, label: l.status ?? '—' };
              return (
                <tr key={l.id} className="border-b last:border-0" style={{ borderColor: 'var(--a-border)' }}>
                  <td className="py-2.5 pr-3 whitespace-nowrap">{l.createdAt ? fmtWhen(l.createdAt) : '—'}</td>
                  <td className="py-2.5 pr-3">{l.templateKey ?? '—'}
                    <span className="a-muted block text-xs">
                      {l.source === 'notification_jobs' ? 'Cola (trabajo)' : l.source === 'notification_logs' ? 'Registro de intento' : 'Origen sin dato'}
                      {typeof l.attempts === 'number' && l.attempts > 0 ? ` · ${l.attempts} intento(s)` : ''}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3">{logChannelLabel(l.channel)}</td>
                  <td className="py-2.5 pr-3">{logProviderLabel(l.provider)}</td>
                  <td className="py-2.5 pr-3"><Badge tone={status.tone}>{status.label}</Badge></td>
                  <td className="a-muted py-2.5">{l.error ?? l.lastError
                    ?? (l.sentAt ? `Enviado ${fmtWhen(l.sentAt)}`
                      : l.scheduledAt && (l.status === 'pending' || l.status === 'queued' || l.status === 'processing')
                        ? `Programado para ${fmtWhen(l.scheduledAt)}; aún no es envío`
                        : '')}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      )}
    </LoadState>
  );
}
