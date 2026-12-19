// Panel de administración — PANDITO MEDICAL AI (agente 6)
// Login, sidebar responsive, tema claro/oscuro persistente y vistas por rol.
import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import {
  CalendarDays, Clock, FlaskConical, Globe, HeartPulse, KeyRound, LayoutDashboard, LogOut, Menu, MessagesSquare,
  Moon, RefreshCw, ShieldCheck, TrendingUp, Stethoscope, Sun, UserPlus, Users, Wallet, WifiOff, X, Bot,
} from 'lucide-react';
import { Alert, Badge, Button, Input, Label, Spinner } from '../components';
import { adminApi, apiDelete, apiGet, apiPost, ApiError, authApi, errMsg, type AuthUser } from '../lib/api';
import type { Toast } from './ui';
// Vistas con carga diferida: el login no descarga Agenda/FullCalendar ni
// las demás vistas; cada chunk baja al entrar a su sección.
//
// Chunk de vista viejo tras un despliegue (panel abierto durante el
// deploy y navegación a una sección aún no descargada): mismo trato que
// el chunk del propio AdminApp en App.tsx — UNA recarga automática para
// traer index/hashes vigentes, con marca anti-loop en sessionStorage.
// La clave es DISTINTA a la de App.tsx a propósito: aquella se borra en
// cuanto AdminApp carga, y si compartieran clave, tras la recarga el
// éxito de AdminApp borraría la marca antes de reintentar la vista y un
// fallo persistente recargaría en loop. Esta marca solo se borra cuando
// una vista carga bien (tras la recarga se reintenta la misma vista del
// hash, así que su éxito prueba que el chunk vigente ya baja). Sin
// sessionStorage no se recarga nada y el ViewErrorBoundary lo dice tal
// cual; recargaVistaYaIntentada solo vale true si la marca prueba que
// la recarga automática ya ocurrió en esta sesión.
type View = 'dashboard' | 'agenda' | 'pacientes' | 'resultados' | 'servicios' | 'horarios' | 'finanzas' | 'pagina' | 'conversaciones' | 'crm' | 'simulador' | 'sistema' | 'equipo' | 'cuenta';
const VIEW_IDS: View[] = ['dashboard', 'agenda', 'pacientes', 'resultados', 'conversaciones', 'crm', 'simulador', 'servicios', 'horarios', 'finanzas', 'pagina', 'sistema', 'equipo', 'cuenta'];
const CLAVE_RECARGA_VISTA = 'pandito-admin-view-chunk-reload';
let recargaVistaYaIntentada = false;
function lazyView<P>(id: View, load: () => Promise<{ default: ComponentType<P> }>) {
  return lazy(async () => {
    try {
      const modulo = await load();
      try { sessionStorage.removeItem(CLAVE_RECARGA_VISTA); } catch { /* sin storage */ }
      return modulo;
    } catch (err) {
      let yaRecargo = false;
      let marcaGuardada = false;
      try {
        yaRecargo = sessionStorage.getItem(CLAVE_RECARGA_VISTA) === '1';
        if (!yaRecargo) {
          sessionStorage.setItem(CLAVE_RECARGA_VISTA, '1');
          marcaGuardada = true;
        }
      } catch { /* sin storage: no hubo ni habrá recarga automática */ }
      if (yaRecargo) {
        recargaVistaYaIntentada = true;
        throw err;
      }
      if (marcaGuardada) {
        // Si la persona ya navegó a otra vista que sí cargó mientras
        // este chunk fallaba, no recargarle la página encima: se
        // devuelve la marca (otra vista vieja conserva su recarga única)
        // y el rechazo queda en el boundary si vuelve a esta sección.
        const h = location.hash.replace('#', '');
        const esVistaActual = h === id || (id === 'dashboard' && !VIEW_IDS.includes(h as View));
        if (!esVistaActual) {
          try { sessionStorage.removeItem(CLAVE_RECARGA_VISTA); } catch { /* sin storage */ }
          throw err;
        }
        location.reload();
        // Promesa que nunca resuelve: queda el fallback de Suspense
        // mientras el navegador recarga, sin parpadeo de error.
        return new Promise<never>(() => {});
      }
      throw err;
    }
  });
}
const Dashboard = lazyView('dashboard', () => import('./views/Dashboard'));
const Agenda = lazyView('agenda', () => import('./views/Agenda'));
const Patients = lazyView('pacientes', () => import('./views/Patients'));
const Results = lazyView('resultados', () => import('./views/Results'));
const Services = lazyView('servicios', () => import('./views/Services'));
const Hours = lazyView('horarios', () => import('./views/Hours'));
const Finance = lazyView('finanzas', () => import('./views/Finance'));
const SiteEditor = lazyView('pagina', () => import('./views/SiteEditor'));
const Conversations = lazyView('conversaciones', () => import('./views/Conversations'));
const Crm = lazyView('crm', () => import('./views/Crm'));
const Simulator = lazyView('simulador', () => import('./views/Simulator'));
const System = lazyView('sistema', () => import('./views/System'));
const Invitations = lazyView('equipo', () => import('./views/Invitations'));
import './admin.css';

// adminOnly: solo clinic_admin/superadmin. sinRecepcion: doctor,
// clinic_admin y superadmin (resultados clínicos; recepción no los ve).
const NAV: { id: View; label: string; icon: typeof LayoutDashboard; adminOnly?: boolean; sinRecepcion?: boolean }[] = [
  { id: 'dashboard', label: 'Resumen', icon: LayoutDashboard },
  { id: 'agenda', label: 'Agenda', icon: CalendarDays },
  { id: 'pacientes', label: 'Pacientes', icon: Users },
  { id: 'resultados', label: 'Resultados', icon: FlaskConical, sinRecepcion: true },
  { id: 'conversaciones', label: 'Conversaciones', icon: MessagesSquare },
  { id: 'crm', label: 'CRM', icon: TrendingUp },
  { id: 'simulador', label: 'Simulador Inés', icon: FlaskConical, adminOnly: true },
  { id: 'servicios', label: 'Servicios', icon: Stethoscope },
  { id: 'horarios', label: 'Horarios y bloqueos', icon: Clock },
  { id: 'finanzas', label: 'Finanzas', icon: Wallet, adminOnly: true },
  { id: 'pagina', label: 'Editor de página', icon: Globe, adminOnly: true },
  { id: 'sistema', label: 'IA e integraciones', icon: Bot, adminOnly: true },
  { id: 'equipo', label: 'Equipo e invitaciones', icon: UserPlus, adminOnly: true },
  { id: 'cuenta', label: 'Mi cuenta', icon: KeyRound },
];
const ROLE_LABEL: Record<string, string> = {
  superadmin: 'Superadmin', clinic_admin: 'Administración', doctor: 'Doctora', receptionist: 'Recepción',
};
/** Consultorio listable para el picker superadmin (GET /api/auth/tenants). */
interface TenantOption { id: string; slug: string; name: string; status: string; isDemo: boolean }

// ---------- Cambios sin guardar (global, heurístico y honesto) ----------
// Las vistas no exponen su estado «dirty» al shell, así que se detecta
// desde el DOM: al enfocar un campo editable se guarda su valor base y
// hay cambios sin guardar mientras algún valor difiera de su base (si la
// persona revierte el texto, el aviso se apaga solo). No cuentan los
// buscadores/filtros ni los selectores de clínica (cambiar de clínica ya
// lo confirman Horarios/Editor con su propio aviso) ni el tenant del
// superadmin. Un toast de éxito de guardado re-basa los valores: lo que
// quedó en pantalla tras guardar es el nuevo punto de partida. Es una
// red de seguridad, no la fuente de verdad de cada vista: ante la duda
// pregunta, nunca bloquea en silencio.
const CAMPO_EXCLUIDO_RE = /filter|filtro|buscar|search/i;
const IDS_EXCLUIDOS = new Set(['superadmin-tenant-id', 'superadmin-tenant-select', 'hr-clinic', 'site-clinic', 'cuenta-actual', 'cuenta-nueva', 'cuenta-confirmar', 'cuenta-mfa-password', 'cuenta-mfa-code', 'admin-mfa-code', 'equipo-nombre', 'equipo-correo', 'equipo-correo-confirmar', 'equipo-rol']);
const SELECTORES_CLINICA = new Set(['hr-clinic', 'site-clinic']);
type CampoEditable = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLElement;
function esCampoEditable(el: EventTarget | null): el is CampoEditable {
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement) {
    return !['search', 'hidden', 'button', 'submit', 'reset', 'image'].includes(el.type);
  }
  return el instanceof HTMLElement && el.isContentEditable;
}
function esCampoExcluido(el: CampoEditable): boolean {
  if (IDS_EXCLUIDOS.has(el.id)) return true;
  const pista = `${el.id} ${el.getAttribute('name') ?? ''} ${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('placeholder') ?? ''}`;
  return CAMPO_EXCLUIDO_RE.test(pista);
}
function valorCampo(el: CampoEditable): string {
  if (el instanceof HTMLInputElement) {
    if (el.type === 'checkbox' || el.type === 'radio') return String(el.checked);
    if (el.type === 'file') return el.files?.[0] ? `${el.files[0].name}:${el.files[0].size}` : '';
    return el.value;
  }
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return el.value;
  return el.textContent ?? '';
}
// Solo los toasts «…guardado(s)» de los editores en línea (Horarios,
// Editor de página, Sistema) re-basan el detector: esos campos siguen
// montados tras guardar. Un éxito de modal («Cita creada», «Ingreso
// registrado») NO re-basa: podría haber otro formulario sin guardar en
// la misma vista (p. ej. datos de la paciente junto al cobro) y
// limpiarlo sería perder la protección; sus campos se podan solos al
// desmontarse el modal. Error o «info» (queued_test) nunca limpia.
const EXITO_GUARDADO_RE = /guardad|sin cambios que guardar/i;
// Mutaciones sin campo editable (agregar/quitar bloque, inclusión o
// foto): no hay valor que comparar, así que marcan sucio hasta el
// próximo guardado confirmado o hasta salir de la sección.
const MUTACION_BOTON_RE = /agregar (bloque|inclusi|pregunta)|quitar (bloque|inclusi|foto)|^agregar$/i;
/** Ausencia mínima para avisar que los datos pueden estar viejos. */
const AUSENCIA_DATOS_VIEJOS_MS = 3 * 60_000;

export default function AdminApp() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [demo, setDemo] = useState(false);
  const [view, setView] = useState<View>(() => {
    const h = location.hash.replace('#', '') as View;
    return NAV.some((n) => n.id === h) ? h : 'dashboard';
  });
  const [menuOpen, setMenuOpen] = useState(false);
  // Cola humana: pacientes esperando persona (derivadas/pausadas sin
  // atender). Solo conteo, sin PII; null = sin dato (no se inventa 0).
  const [esperandoPersona, setEsperandoPersona] = useState<number | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    let inicial: 'light' | 'dark' = window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    try {
      const saved = localStorage.getItem('pandito-admin-theme');
      if (saved === 'dark' || saved === 'light') inicial = saved;
    } catch { /* almacenamiento no disponible */ }
    // Clase dark y meta theme-color/color-scheme desde el primer render:
    // sin destello claro ni barra del navegador clara cuando el tema
    // guardado (o el del sistema) es oscuro. El efecto de tema los
    // mantiene al togglear y la limpieza restaura los de index.html.
    document.documentElement.classList.toggle('dark', inicial === 'dark');
    const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const colorScheme = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (themeColor) themeColor.content = inicial === 'dark' ? '#171210' : '#fffaf7';
    if (colorScheme) colorScheme.content = inicial;
    return inicial;
  });
  const [toastState, setToastState] = useState<{ msg: string; ok: boolean | 'info' } | null>(null);

  const toastTimer = useRef<number | undefined>(undefined);
  const toast: Toast = useCallback((msg, ok = true) => {
    window.clearTimeout(toastTimer.current);
    setToastState({ msg, ok });
    toastTimer.current = window.setTimeout(() => setToastState(null), 5200);
  }, []);

  // Solo el toggle explícito persiste: si nunca se tocó, el panel sigue
  // la preferencia del sistema en cada visita en vez de congelar la de
  // la primera. El efecto de abajo solo aplica clase/meta, no guarda.
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('pandito-admin-theme', next); } catch { /* sin persistencia */ }
    setTheme(next);
  };
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    // Barra del navegador acorde al tema del panel (index.html declara
    // theme-color/color-scheme fijos para la pública): se actualizan los
    // meta al montar/togglear y se restauran al salir (efecto de abajo),
    // sin tocar index.html ni la página pública.
    const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const colorScheme = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (themeColor) themeColor.content = theme === 'dark' ? '#171210' : '#fffaf7';
    if (colorScheme) colorScheme.content = theme;
  }, [theme]);
  // Sin preferencia guardada, el panel sigue al sistema EN VIVO (antes
  // solo lo leía al montar: si el SO cambiaba a oscuro con el panel
  // abierto, quedaba claro hasta recargar). Con preferencia guardada el
  // sistema no manda. Y el toggle en otra pestaña se refleja aquí vía
  // storage (ese evento no llega a la pestaña que lo originó); si la
  // otra pestaña borra la preferencia, se vuelve a seguir al sistema.
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const temaSistema = () => (mq?.matches ? 'dark' : 'light') as 'light' | 'dark';
    const onSystem = () => {
      let saved: string | null = null;
      try { saved = localStorage.getItem('pandito-admin-theme'); } catch { /* sin storage */ }
      if (saved !== 'dark' && saved !== 'light') setTheme(temaSistema());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === null) { setTheme(temaSistema()); return; } // clear() en otra pestaña
      if (e.key !== 'pandito-admin-theme') return;
      if (e.newValue === 'dark' || e.newValue === 'light') setTheme(e.newValue);
      else setTheme(temaSistema());
    };
    mq?.addEventListener?.('change', onSystem);
    window.addEventListener('storage', onStorage);
    return () => {
      mq?.removeEventListener?.('change', onSystem);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  // Al salir del panel, la página pública no hereda el tema oscuro ni los
  // meta del panel. No se capturan "originales" al montar: el script
  // inline de index.html y main.tsx ya pusieron los meta del admin antes
  // del primer render, así que capturarlos restauraría valores del
  // panel sobre la pública. Se restauran los valores públicos fijos de
  // index.html (espejo: theme-color #b76e79, color-scheme light; si
  // index.html cambia, actualizar aquí y en main.tsx).
  useEffect(() => () => {
    document.documentElement.classList.remove('dark');
    const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const colorScheme = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (themeColor) themeColor.content = '#b76e79';
    if (colorScheme) colorScheme.content = 'light';
  }, []);

  const mainRef = useRef<HTMLElement>(null);
  // A dónde va el foco al cerrar el drawer móvil: 'menu' (Escape, X,
  // backdrop, misma vista: vuelta al botón que lo abrió), 'main' (se
  // navegó a otra vista o la ventana creció a escritorio: el botón de
  // menú queda oculto o la vista cambió y el foco debe caer en el
  // contenido, no en <body>) o 'ninguno' (logout: el login enfoca su
  // correo con autoFocus). La limpieza del efecto del drawer lo lee.
  const cierreDrawerRef = useRef<'menu' | 'main' | 'ninguno'>('menu');

  // --- Cambios sin guardar + refresco seguro de la sección ---
  const [sucio, setSucio] = useState(false);
  const sucioRef = useRef(false);
  const basesRef = useRef(new Map<CampoEditable, string>());
  const sucioExtraRef = useRef(false);
  // Salida ya confirmada por la persona (enlace público, cambio de
  // tenant, recarga por cambio de sesión): beforeunload no pregunta dos
  // veces. Se consume en el primer beforeunload; si la persona cancela
  // la salida en el diálogo del navegador, la bandera ya se reseteó.
  const permitirSalidaRef = useRef(false);
  const viewRef = useRef<View>(view);
  const [viewEpoch, setViewEpoch] = useState(0);
  const [actualizando, setActualizando] = useState(false);
  const actualizandoRef = useRef(false);
  const [datosViejos, setDatosViejos] = useState(false);
  const [enLinea, setEnLinea] = useState(() => navigator.onLine);
  const [recargadaA, setRecargadaA] = useState<string | null>(null);
  const viewWrapRef = useRef<HTMLDivElement>(null);

  const recalcularSucio = useCallback(() => {
    let hay = sucioExtraRef.current;
    for (const [el, base] of basesRef.current) {
      if (!el.isConnected) { basesRef.current.delete(el); continue; }
      if (valorCampo(el) !== base) hay = true;
    }
    sucioRef.current = hay;
    setSucio(hay);
  }, []);
  const limpiarSucio = useCallback((rebasar = false) => {
    if (rebasar) {
      for (const el of basesRef.current.keys()) {
        if (el.isConnected) basesRef.current.set(el, valorCampo(el));
        else basesRef.current.delete(el);
      }
    } else {
      basesRef.current.clear();
    }
    sucioExtraRef.current = false;
    sucioRef.current = false;
    setSucio(false);
  }, []);
  // Pregunta antes de perder cambios. No limpia por sí solo: quien
  // navega de verdad limpia tras confirmar (si la acción luego falla,
  // p. ej. el logout, el aviso sigue vivo).
  const confirmarPerdida = useCallback((accion = 'salir de esta sección') => {
    if (!sucioRef.current) return true;
    return window.confirm(
      `Tienes cambios sin guardar en esta sección. Si decides ${accion}, se pierden. ¿Continuar de todos modos?`);
  }, []);
  // Toast que reciben las vistas: un éxito de guardado re-basa el
  // detector (ver EXITO_GUARDADO_RE); el resto pasa tal cual.
  const toastVista: Toast = useCallback((msg, ok = true) => {
    if (ok === true && EXITO_GUARDADO_RE.test(msg)) limpiarSucio(true);
    // Éxito de modal: tras cerrarse, podar sus campos para que el aviso
    // no quede pegado con el formulario ya desmontado.
    else if (ok === true) window.setTimeout(recalcularSucio, 350);
    toast(msg, ok);
  }, [toast, limpiarSucio, recalcularSucio]);

  // Detector global: solo dentro del contenido principal y con sesión
  // (el login y el sidebar no cuentan). Captura para ver el valor antes
  // de que la vista reaccione; nunca preventDefault ni frena la edición.
  useEffect(() => {
    if (!user) return;
    const dentroDelPanel = (el: EventTarget | null): el is CampoEditable =>
      esCampoEditable(el) && !!mainRef.current?.contains(el) && !esCampoExcluido(el);
    const onFocusIn = (e: FocusEvent) => {
      if (!dentroDelPanel(e.target)) return;
      recalcularSucio(); // poda campos de modales ya cerrados
      if (!basesRef.current.has(e.target)) basesRef.current.set(e.target, valorCampo(e.target));
    };
    const onEdit = (e: Event) => {
      const el = e.target;
      // Cambiar de clínica recarga los campos con valores de otra
      // clínica: las bases viejas darían un falso «sin guardar». La
      // vista ya confirmó su propio dirty antes de cambiar.
      if (el instanceof HTMLElement && SELECTORES_CLINICA.has(el.id)) { limpiarSucio(); return; }
      if (!dentroDelPanel(el)) return;
      // Sin base (campo que cambió sin pasar por foco): se marca sucio
      // con una base imposible; revertir no lo apaga, guardar sí.
      if (!basesRef.current.has(el)) basesRef.current.set(el, '\u0000sin-base');
      recalcularSucio();
    };
    const onClick = (e: MouseEvent) => {
      const btn = e.target instanceof HTMLElement ? e.target.closest('button') : null;
      if (!btn || !mainRef.current?.contains(btn)) return;
      // Un click puede cerrar un modal (Cancelar, guardar): recalcular
      // un instante después poda sus campos desmontados.
      window.setTimeout(recalcularSucio, 350);
      if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return;
      const etiqueta = `${btn.getAttribute('aria-label') ?? ''} ${btn.textContent ?? ''}`.trim();
      if (MUTACION_BOTON_RE.test(etiqueta)) { sucioExtraRef.current = true; recalcularSucio(); }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') window.setTimeout(recalcularSucio, 350);
    };
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('input', onEdit, true);
    document.addEventListener('change', onEdit, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('input', onEdit, true);
      document.removeEventListener('change', onEdit, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [user, recalcularSucio, limpiarSucio]);

  // Recargar/cerrar la pestaña con cambios sin guardar: el navegador
  // muestra su diálogo genérico (el texto propio ya no se respeta).
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (permitirSalidaRef.current) { permitirSalidaRef.current = false; return; }
      if (!sucioRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Refresco de la sección = remontarla (vuelve a pedir sus datos). No
  // se hace solo en vistas con estado propio (agenda, conversaciones,
  // formularios): remontar perdería selección, fecha o borradores. El
  // Resumen ya se auto-actualiza cada minuto dentro de su vista; para
  // el resto, al volver tras una ausencia o recuperar conexión se
  // avisa que los datos pueden estar viejos y la persona decide.
  const refrescarSeccion = useCallback(() => {
    if (actualizandoRef.current) return;
    actualizandoRef.current = true;
    setActualizando(true);
    setDatosViejos(false);
    setViewEpoch((n) => n + 1);
  }, []);
  const refrescarManual = useCallback(() => {
    if (!confirmarPerdida('actualizar la sección')) return;
    limpiarSucio();
    refrescarSeccion();
  }, [confirmarPerdida, limpiarSucio, refrescarSeccion]);
  // «Actualizando» se apaga cuando la vista remontada deja de anunciar
  // carga (aria-busy o spinner «Cargando/Actualizando»), no con un
  // temporizador a ciegas; el tope de 20 s solo evita un botón pegado
  // si una vista deja un spinner huérfano (su error se ve en pantalla).
  useEffect(() => {
    if (!actualizando) return;
    let terminado = false;
    const terminar = () => {
      if (terminado) return;
      terminado = true;
      actualizandoRef.current = false;
      setActualizando(false);
      setRecargadaA(new Date().toLocaleTimeString('es-MX', { timeZone: 'America/Mexico_City', hour: 'numeric', minute: '2-digit', hour12: true }));
    };
    const revisar = () => {
      const wrap = viewWrapRef.current;
      if (!wrap) return;
      const ocupado = !!wrap.querySelector('[aria-busy="true"]')
        || [...wrap.querySelectorAll('[role="status"]')]
          .some((el) => /cargando|actualizando/i.test(el.textContent ?? ''));
      if (!ocupado) terminar();
    };
    const observer = new MutationObserver(revisar);
    if (viewWrapRef.current) {
      observer.observe(viewWrapRef.current, { subtree: true, childList: true, attributes: true, characterData: true });
    }
    const intervalo = window.setInterval(revisar, 500);
    const tope = window.setTimeout(terminar, 20_000);
    revisar();
    return () => { observer.disconnect(); window.clearInterval(intervalo); window.clearTimeout(tope); };
  }, [actualizando, viewEpoch]);

  // Al cambiar de sección, la vista monta fresca: no hereda el aviso de
  // datos viejos ni la hora de recarga de la anterior.
  useEffect(() => {
    viewRef.current = view;
    setDatosViejos(false);
    setRecargadaA(null);
  }, [view]);

  // Atrás/adelante del navegador y enlaces #vista mantienen la vista al día.
  useEffect(() => {
    const onHash = () => {
      const h = location.hash.replace('#', '') as View;
      if (!NAV.some((n) => n.id === h) || h === viewRef.current) return;
      // Atrás/adelante con cambios sin guardar: se pregunta y, si la
      // persona se queda, el hash vuelve a la vista actual con
      // replaceState (no dispara otro hashchange: sin loops).
      if (!confirmarPerdida('cambiar de sección')) {
        history.replaceState(null, '', `#${viewRef.current}`);
        return;
      }
      limpiarSucio();
      // Atrás/adelante con el drawer abierto: la vista cambia detrás del
      // aria-modal; se cierra el drawer y el foco va al contenido nuevo
      // en vez de quedar atrapado en un menú de otra vista.
      if (menuOpen) { cierreDrawerRef.current = 'main'; setMenuOpen(false); }
      setView(h);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [menuOpen, confirmarPerdida, limpiarSucio]);

  const drawerRef = useRef<HTMLDivElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    cierreDrawerRef.current = 'menu';
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      // isComposing: Escape en composición IME cancela la composición,
      // no debe cerrar el drawer (mismo criterio que el Modal).
      if (e.key === 'Escape' && !e.isComposing) { setMenuOpen(false); return; }
      if (e.key !== 'Tab' || !drawerRef.current) return;
      const focusables = [...drawerRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabIndex]:not([tabIndex="-1"])')]
        .filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden');
      if (!focusables.length) { e.preventDefault(); return; }
      const first = focusables[0]; const last = focusables[focusables.length - 1];
      // Foco fuera del drawer (click en texto no enfocable lo manda a
      // <body>, o el skip-link de App): el Tab reingresa por el extremo
      // que toca en vez de escapar detrás del aria-modal. El fondo
      // además va inert mientras el drawer está abierto (ver render).
      if (!drawerRef.current.contains(document.activeElement)) {
        e.preventDefault(); (e.shiftKey ? last : first).focus(); return;
      }
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    // Si la ventana crece a escritorio con el drawer abierto, ciérralo:
    // el diálogo es lg:hidden y el foco quedaría en un elemento oculto.
    const mq = window.matchMedia('(min-width: 1024px)');
    const onMq = () => {
      if (!mq.matches) return;
      // El botón de menú es lg:hidden: devolverle el foco en escritorio
      // lo tiraba a <body>. El foco va al contenido.
      cierreDrawerRef.current = 'main';
      setMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    mq.addEventListener('change', onMq);
    return () => {
      document.removeEventListener('keydown', onKey);
      mq.removeEventListener('change', onMq);
      document.body.style.overflow = prevOverflow;
      const destino = cierreDrawerRef.current;
      cierreDrawerRef.current = 'menu';
      if (destino === 'ninguno') return;
      if (destino === 'main' && mainRef.current?.isConnected) {
        mainRef.current.focus({ preventScroll: true });
      } else if (!window.matchMedia('(min-width: 1024px)').matches) {
        menuBtnRef.current?.focus();
      } else if (mainRef.current?.isConnected) {
        mainRef.current.focus({ preventScroll: true });
      }
    };
  }, [menuOpen]);

  const checkSession = useCallback(() => {
    setChecking(true); setSessionError(null);
    authApi.me()
      .then((r) => setUser(r.user))
      .catch((err) => {
        setUser(null);
        // 401 = sin sesión (login normal). Red/servidor caído no es
        // "no has iniciado sesión": se avisa y se ofrece reintentar.
        if (!(err instanceof ApiError && err.status === 401)) setSessionError(errMsg(err));
      })
      .finally(() => setChecking(false));
  }, []);
  // Estado demo re-verificable (máx. cada 30 s): un despliegue o el
  // regreso de la conexión pueden cambiarlo con el panel abierto. Si
  // /health falla se conserva el último estado conocido en vez de
  // afirmar «no es demo» sin dato; al inicio, sin dato, no se muestra
  // el badge ni el acceso demo.
  const ultimaSaludRef = useRef(0);
  const verificarSalud = useCallback(() => {
    if (Date.now() - ultimaSaludRef.current < 30_000) return;
    ultimaSaludRef.current = Date.now();
    apiGet<{ demo: boolean }>('/api/health')
      .then((h) => setDemo(!!h.demo))
      .catch(() => { /* sin dato nuevo: se conserva el último conocido */ });
  }, []);
  useEffect(() => {
    verificarSalud();
    checkSession();
  }, [checkSession, verificarSalud]);

  // Picker superadmin: lista real de consultorios (GET /api/auth/tenants,
  // solo superadmin). null = aún no carga o falló: sin lista no se bloquea
  // un ?tenantId= con formato válido (el servidor sigue siendo la
  // autoridad) y queda el campo manual de ID como respaldo.
  const [tenants, setTenants] = useState<TenantOption[] | null>(null);
  const [tenantsTruncados, setTenantsTruncados] = useState(false);
  const [tenantsError, setTenantsError] = useState(false);
  useEffect(() => {
    if (user?.role !== 'superadmin') { setTenants(null); setTenantsError(false); return; }
    let vivo = true;
    apiGet<{ tenants: TenantOption[]; truncated: boolean }>('/api/auth/tenants')
      .then((r) => { if (vivo) { setTenants(Array.isArray(r.tenants) ? r.tenants : []); setTenantsTruncados(!!r.truncated); setTenantsError(false); } })
      .catch(() => { if (vivo) setTenantsError(true); });
    return () => { vivo = false; };
  }, [user?.role]);

  // Con un solo consultorio en toda la plataforma no hay nada que elegir:
  // entrar sin ?tenantId= dejaba Agenda/Pacientes sin cargar y parecía que
  // las citas no existían. Se selecciona ese único consultorio una vez.
  // Si la persona pulsa «Quitar tenant», sessionStorage recuerda esa
  // decisión en esta pestaña y no se vuelve a imponer.
  const autoTenantIntentadoRef = useRef(false);
  useEffect(() => {
    if (user?.role !== 'superadmin' || tenants === null || tenantsTruncados
      || tenants.length !== 1 || view === 'cuenta' || autoTenantIntentadoRef.current) return;
    autoTenantIntentadoRef.current = true;
    try {
      if (sessionStorage.getItem('pandito-superadmin-tenant-auto') === 'off') return;
    } catch { /* sin storage: igual se auto-selecciona una vez */ }
    const unico = tenants[0];
    const params = new URLSearchParams(location.search);
    const actual = params.get('tenantId')?.trim() ?? '';
    if (actual === unico.id && params.getAll('tenantId').length === 1) return;
    params.set('tenantId', unico.id);
    params.delete('google'); params.delete('reason'); params.delete('doctorId');
    const qs = params.toString();
    location.assign(`${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
  }, [tenants, tenantsTruncados, user?.role, view]);

  // Badge de cola humana fuera de Conversaciones: se consulta al entrar,
  // al cambiar de sección (volver de atender actualiza el contador) y
  // cada 30 s con la pestaña visible. Un fallo conserva el último dato
  // conocido sin inventar; sin sesión o sin tenant (superadmin) no hay
  // badge. El endpoint solo devuelve conteo/antigüedad, sin PII.
  useEffect(() => {
    if (!user) { setEsperandoPersona(null); return; }
    let vivo = true;
    const consultar = () => {
      if (document.visibilityState !== 'visible') return;
      adminApi.humanQueue<{ waitingCount?: number }>()
        .then((r) => {
          if (vivo && typeof r.waitingCount === 'number') setEsperandoPersona(r.waitingCount);
        })
        .catch(() => { /* sin dato nuevo: se conserva el último conocido */ });
    };
    consultar();
    const timer = window.setInterval(consultar, 30_000);
    document.addEventListener('visibilitychange', consultar);
    return () => {
      vivo = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', consultar);
    };
  }, [user, view]);

  // Conexión y ausencia: sin conexión se dice tal cual (lo visible
  // puede estar viejo y guardar puede fallar); al volver tras una
  // ausencia larga o recuperar conexión, las secciones que no se
  // auto-actualizan avisan que sus datos pueden estar viejos en vez de
  // remontarse solas perdiendo estado. El Resumen se refresca solo.
  useEffect(() => {
    if (!user) return;
    let ocultoDesde: number | null = null;
    let sinConexionDesde: number | null = navigator.onLine ? null : Date.now();
    const avisarSiViejo = (desde: number | null, minimoMs: number) => {
      if (desde !== null && Date.now() - desde >= minimoMs && viewRef.current !== 'dashboard') {
        setDatosViejos(true);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') { ocultoDesde = Date.now(); return; }
      avisarSiViejo(ocultoDesde, AUSENCIA_DATOS_VIEJOS_MS);
      ocultoDesde = null;
      verificarSalud();
    };
    const onOffline = () => { sinConexionDesde = Date.now(); setEnLinea(false); };
    const onOnline = () => {
      setEnLinea(true);
      avisarSiViejo(sinConexionDesde, 60_000);
      sinConexionDesde = null;
      verificarSalud();
    };
    // Restauración desde bfcache: la página vuelve tal cual estaba,
    // con datos de antes; mismo trato que volver a la pestaña.
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      if (viewRef.current !== 'dashboard') setDatosViejos(true);
      verificarSalud();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [user, verificarSalud]);

  useEffect(() => {
    if (!user) return;
    const admin = user.role === 'clinic_admin' || user.role === 'superadmin';
    const item = NAV.find((n) => n.id === view);
    if ((item?.adminOnly && !admin) || (item?.sinRecepcion && user.role === 'receptionist')) {
      limpiarSucio();
      setView('dashboard');
      history.replaceState(null, '', '#dashboard');
      toast(item?.adminOnly
        ? 'Esa sección es solo para administración.'
        : 'Esa sección no está disponible para recepción.', false);
    }
  }, [user, view, toast, limpiarSucio]);

  // Salida al login (logout o sesión expirada/revocada): no heredar la
  // vista ni la URL de quien salió. Antes quedaban #finanzas y el
  // ?tenantId= del superadmin en la barra, y la siguiente persona que
  // entraba en la misma pestaña aterrizaba en la sección anterior (con
  // toast de rol si no le tocaba) y con un tenant ajeno en la URL. El
  // deep link de una visita nueva sí se respeta: esto solo corre al salir.
  const userRef = useRef<AuthUser | null>(null);
  useEffect(() => { userRef.current = user; }, [user]);
  const salirAlLogin = useCallback((aviso: string, ok: boolean | 'info' = true) => {
    cierreDrawerRef.current = 'ninguno';
    userRef.current = null;
    limpiarSucio();
    setDatosViejos(false);
    setMenuOpen(false);
    setUser(null);
    setView('dashboard');
    history.replaceState(null, '', location.pathname);
    toast(aviso, ok);
  }, [toast, limpiarSucio]);

  // Sesión expirada/revocada con el panel abierto (o cambiada en otra
  // pestaña de la misma computadora): sin esto el shell seguía mostrando
  // datos de pacientes y cada vista fallaba con su propio error. Al
  // volver a la pestaña se reverifica /me (máx. cada 30 s); solo un 401
  // definitivo saca al login, un fallo de red no expulsa a nadie.
  // apiGet directo y no authApi.me: me() olvida el rol conocido ante
  // CUALQUIER fallo y eso cortaría la propagación de ?tenantId= del
  // superadmin tras un corte de red transitorio.
  const ultimaVerificacionRef = useRef(0);
  useEffect(() => {
    if (!user) return;
    ultimaVerificacionRef.current = Date.now();
    const verificar = () => {
      if (document.visibilityState !== 'visible' || loggingOut) return;
      if (Date.now() - ultimaVerificacionRef.current < 30_000) return;
      ultimaVerificacionRef.current = Date.now();
      apiGet<{ user: AuthUser }>('/api/auth/me')
        .then((r) => {
          // Si entre tanto hubo logout manual, esta respuesta ya no
          // manda (no pisar el «Sesión cerrada» con un aviso de expiración).
          if (userRef.current?.id !== user.id) return;
          // Otra pestaña cerró sesión y entró otra persona (o cambió el
          // rol): este shell y sus vistas ya montadas son de la sesión
          // anterior; recargar resincroniza todo con la sesión real. La
          // seguridad manda sobre un borrador sin guardar: no se pregunta
          // (permitirSalida evita el diálogo de beforeunload y el loop
          // de prompts en cada reverificación).
          if (r.user.id !== user.id || r.user.role !== user.role) {
            permitirSalidaRef.current = true;
            location.reload();
          }
        })
        .catch((err) => {
          if (userRef.current?.id !== user.id) return;
          if (err instanceof ApiError && err.status === 401) {
            salirAlLogin('Tu sesión expiró o fue revocada. Inicia sesión de nuevo.', 'info');
          }
        });
    };
    // También al recuperar conexión y al volver de bfcache: la sesión
    // pudo expirar o cambiar mientras no había red / la página dormía.
    // El throttle de 30 s de verificar evita ráfagas y loops.
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) verificar(); };
    document.addEventListener('visibilitychange', verificar);
    window.addEventListener('focus', verificar);
    window.addEventListener('online', verificar);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      document.removeEventListener('visibilitychange', verificar);
      window.removeEventListener('focus', verificar);
      window.removeEventListener('online', verificar);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [user, loggingOut, salirAlLogin]);

  const cerrarSesion = async () => {
    if (loggingOut) return;
    if (!confirmarPerdida('cerrar sesión')) return;
    setLoggingOut(true);
    try {
      await authApi.logout();
      salirAlLogin('Sesión cerrada.');
    } catch (err) {
      // El servidor limpia la cookie aunque responda 429/500 en el
      // handler de logout, pero un 403 CSRF o un corte de red no la
      // tocan: por el status solo no se sabe si la sesión sigue viva.
      // Se verifica con /me: 401 = ya no hay sesión en este navegador
      // (salir al login en vez de dejar el panel con datos a la vista
      // en una computadora compartida, avisando que la revocación en
      // servidor no quedó confirmada); si /me responde, la sesión sigue
      // y se avisa el fallo sin fingir el cierre.
      try {
        const r = await authApi.me();
        if (user && r.user.id !== user.id) { permitirSalidaRef.current = true; location.reload(); return; }
        toast(`No se pudo cerrar la sesión: ${errMsg(err)}`, false);
      } catch (meErr) {
        if (meErr instanceof ApiError && meErr.status === 401) {
          salirAlLogin('La sesión se cerró en este navegador, pero el servidor no confirmó la revocación. Si compartes esta computadora, avisa a administración.', 'info');
        } else {
          toast(`No se pudo cerrar la sesión: ${errMsg(err)}`, false);
        }
      }
    } finally {
      setLoggingOut(false);
    }
  };

  const go = (v: View, focoAlContenido = false) => {
    // Fail-closed también en la entrada de navegación, no solo en el
    // filtro del menú: una vista adminOnly sin rol admin no se abre
    // aunque un caller futuro la pida (el servidor además responde 403).
    const admin = user?.role === 'clinic_admin' || user?.role === 'superadmin';
    const destino = NAV.find((n) => n.id === v);
    if ((destino?.adminOnly && !admin) || (destino?.sinRecepcion && user?.role === 'receptionist')) {
      setMenuOpen(false);
      toast(destino?.adminOnly
        ? 'Esa sección es solo para administración.'
        : 'Esa sección no está disponible para recepción.', false);
      return;
    }
    if (v === view) {
      // Misma vista: cerrar el drawer (foco al botón de menú) y sanear
      // un hash que no corresponde (#basura de un enlace tecleado).
      setMenuOpen(false);
      if (location.hash !== `#${v}`) history.replaceState(null, '', `#${v}`);
      return;
    }
    // Cambios sin guardar: preguntar antes de desmontar la vista; si se
    // queda, no se toca nada (ni el drawer, para que vea dónde está).
    if (!confirmarPerdida('cambiar de sección')) return;
    limpiarSucio();
    // Navegar desde el drawer: al cerrarse, el foco va al contenido de
    // la vista nueva (la limpieza del efecto lo hace tras quitar el
    // inert), no de vuelta al botón de menú.
    if (menuOpen) cierreDrawerRef.current = 'main';
    setMenuOpen(false);
    setView(v);
    history.pushState(null, '', `#${v}`);
    window.scrollTo(0, 0);
    // Botones dentro de la vista que se desmonta (p. ej. el acceso a
    // Agenda del Resumen): sin esto el foco caía a <body>.
    if (focoAlContenido && !menuOpen) {
      requestAnimationFrame(() => mainRef.current?.focus({ preventScroll: true }));
    }
  };

  if (checking) {
    return (
      <div className="pandito-admin grid min-h-dvh place-items-center" data-theme={theme}>
        <main id="contenido" tabIndex={-1}><Spinner label="Verificando tu sesión…" /></main>
      </div>
    );
  }
  if (sessionError) {
    return (
      <div className="pandito-admin grid min-h-dvh place-items-center px-5" data-theme={theme}>
        <main id="contenido" tabIndex={-1} className="w-full max-w-md">
          <Alert tone="error"><span className="font-semibold">No se pudo verificar tu sesión.</span> {sessionError}</Alert>
          <Button className="mt-4 w-full" onClick={checkSession}>Reintentar</Button>
          <a href="/" className="a-accent mt-4 block text-center text-sm font-semibold underline">Volver a la página pública</a>
        </main>
      </div>
    );
  }
  if (!user) {
    return (
      <div className="pandito-admin" data-theme={theme}>
        <Login demo={demo} theme={theme} onTheme={toggleTheme}
          onLogin={(u) => { setUser(u); toast(`Hola de nuevo. Sesión iniciada como ${ROLE_LABEL[u.role] ?? u.role}.`); }} />
        {toastState && <ToastBox {...toastState} />}
      </div>
    );
  }

  const isAdmin = user.role === 'clinic_admin' || user.role === 'superadmin';
  const nav = NAV.filter((n) => (!n.adminOnly || isAdmin) && (!n.sinRecepcion || user.role !== 'receptionist'));
  const activeView = nav.some((n) => n.id === view) ? view : 'dashboard';
  // Superadmin sin consultorio elegido (o con uno que no existe según la
  // lista real): NO se montan las vistas del tenant, que solo pedirían
  // datos y fallarían con tenant_required/tenant_not_found en cada una.
  // Se muestra el picker y «Mi cuenta» sigue accesible (es de la cuenta,
  // no del consultorio).
  const tenantParam = new URLSearchParams(location.search).get('tenantId')?.trim() ?? '';
  const tenantParamValido = TENANT_ID_RE.test(tenantParam);
  const tenantConocido = tenants === null || tenants.some((t) => t.id === tenantParam);
  const superadminSinTenant =
    user.role === 'superadmin' && activeView !== 'cuenta' && (!tenantParamValido || !tenantConocido);

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 px-5 pb-5 pt-6">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl text-white" style={{ background: 'var(--a-accent)' }}>
          <HeartPulse className="size-6" />
        </span>
        <div className="min-w-0">
          <p className="truncate font-serif text-lg leading-tight">Ginecología Integral Gto</p>
          <p className="a-muted text-xs">PANDITO MEDICAL AI</p>
        </div>
      </div>
      {demo && <div className="px-5 pb-3"><Badge tone="gold">Modo demo · datos ficticios</Badge></div>}
      <nav className="flex-1 space-y-1 overflow-y-auto px-3" aria-label="Secciones del panel">
        {nav.map((n) => (
          <button key={n.id} type="button" onClick={() => go(n.id)}
            className="flex w-full cursor-pointer items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left text-[15px] font-medium transition hover:opacity-80"
            style={activeView === n.id
              ? { background: 'var(--a-accent-soft)', color: 'var(--a-accent)', fontWeight: 700 }
              : { color: 'var(--a-muted)' }}
            aria-current={activeView === n.id ? 'page' : undefined}
            aria-label={n.id === 'conversaciones' && esperandoPersona
              ? `Conversaciones, ${esperandoPersona} esperando persona`
              : undefined}>
            <n.icon className="size-5 shrink-0" /><span className="min-w-0 break-words">{n.label}</span>
            {n.id === 'conversaciones' && esperandoPersona !== null && esperandoPersona > 0 && (
              <span className="ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold"
                style={{ background: '#b91c1c', color: '#fff' }}
                title={`${esperandoPersona} paciente(s) esperando persona`}>
                {esperandoPersona} esperando
              </span>
            )}
            {activeView === n.id && sucio && (
              <span className="ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold"
                style={{ background: 'var(--a-accent-soft)', color: 'var(--a-accent)' }}>Sin guardar</span>
            )}
          </button>
        ))}
      </nav>
      <div className="a-border border-t px-5 py-4">
        <p className="truncate text-sm font-bold" title={user.name ?? user.email}>{user.name ?? user.email}</p>
        <p className="a-muted truncate text-xs" title={`${ROLE_LABEL[user.role] ?? user.role} · ${user.email}`}>{ROLE_LABEL[user.role] ?? user.role} · {user.email}</p>
        <div className="mt-3 flex gap-2">
          <Button size="sm" variant="outline" onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}>
            {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
            {theme === 'dark' ? 'Claro' : 'Oscuro'}
          </Button>
          <Button size="sm" variant="ghost" loading={loggingOut} onClick={() => void cerrarSesion()}>
            <LogOut className="size-4" /> Salir
          </Button>
        </div>
        <a href="/" className="a-accent mt-3 inline-block text-xs font-semibold underline"
          onClick={(e) => {
            if (!confirmarPerdida('ir a la página pública')) { e.preventDefault(); return; }
            permitirSalidaRef.current = true; // ya confirmó: sin doble diálogo
          }}>Ver página pública</a>
      </div>
    </div>
  );

  return (
    <div className="pandito-admin" data-theme={theme}>
      <div className="mx-auto flex min-h-dvh max-w-[1500px]">
        {/* inert con el drawer abierto: el aria-modal deja de ser solo
            promesa (fondo fuera de Tab y del lector de pantalla). */}
        <aside inert={menuOpen} className="a-sidebar sticky top-0 hidden h-dvh w-72 shrink-0 border-r lg:block">{sidebar}</aside>
        {menuOpen && (
          <div ref={drawerRef} id="menu-panel" className="fixed inset-0 z-[70] lg:hidden" role="dialog" aria-modal="true" aria-label="Menú del panel">
            <div aria-hidden="true" className="absolute inset-0 bg-black/50" onClick={() => setMenuOpen(false)} />
            <aside className="a-sidebar absolute inset-y-0 left-0 w-72 max-w-[85vw] shadow-2xl">
              <button type="button" autoFocus aria-label="Cerrar menú" className="absolute right-3 top-3 grid size-11 cursor-pointer place-items-center rounded-full"
                style={{ background: 'var(--a-accent-soft)' }} onClick={() => setMenuOpen(false)}>
                <X className="size-5" />
              </button>
              {sidebar}
            </aside>
          </div>
        )}
        <main id="contenido" ref={mainRef} tabIndex={-1} inert={menuOpen} aria-busy={actualizando || undefined}
          className="min-w-0 flex-1 px-4 py-5 sm:px-7 sm:py-8">
          <div className="mb-5 flex items-center justify-between lg:hidden">
            <button type="button" ref={menuBtnRef} className="a-surface flex min-h-11 cursor-pointer items-center gap-2 rounded-full px-4 py-2.5 font-semibold"
              aria-expanded={menuOpen} aria-haspopup="dialog" aria-controls="menu-panel" onClick={() => setMenuOpen(true)}
              aria-label={esperandoPersona
                ? `Menú, ${esperandoPersona} paciente(s) esperando persona en Conversaciones`
                : undefined}>
              <Menu className="size-5" /> Menú
              {esperandoPersona !== null && esperandoPersona > 0 && (
                <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold"
                  style={{ background: '#b91c1c', color: '#fff' }}>
                  {esperandoPersona}
                </span>
              )}
            </button>
            <p className="min-w-0 flex-1 truncate px-2 text-center font-serif text-lg">Ginecología Integral Gto</p>
            <button type="button" aria-label={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'} className="a-surface grid size-11 cursor-pointer place-items-center rounded-full"
              onClick={toggleTheme}>
              {theme === 'dark' ? <Sun className="size-5" /> : <Moon className="size-5" />}
            </button>
          </div>
          {user.role === 'superadmin' && (
            <SuperadminTenantBar toast={toast} tenants={tenants} tenantsError={tenantsError}
              tenantsTruncados={tenantsTruncados} antesDeAplicar={() => {
              if (!confirmarPerdida('cambiar de consultorio')) return false;
              permitirSalidaRef.current = true; // ya confirmó: sin doble diálogo
              return true;
            }} />
          )}
          {/* Estado honesto del shell: sin conexión, datos que pueden
              estar viejos y cambios sin guardar se dicen tal cual; el
              botón remonta la sección para volver a pedir sus datos
              (el Resumen ya trae el suyo y se auto-actualiza). */}
          {!enLinea && (
            <div className="mb-4"><Alert tone="info">
              <span className="inline-flex items-center gap-2 font-semibold"><WifiOff className="size-4" aria-hidden /> Sin conexión.</span>{' '}
              Lo que ves puede estar desactualizado y guardar puede fallar hasta que vuelva internet.
            </Alert></div>
          )}
          {sucio && (
            <div className="mb-4"><Alert tone="info">
              <span className="font-semibold">Tienes cambios sin guardar en esta sección.</span>{' '}
              Guárdalos antes de salir; si navegas, cierras sesión o recargas, te preguntaremos antes de perderlos.
            </Alert></div>
          )}
          {datosViejos && activeView !== 'dashboard' && (
            <div className="mb-4"><Alert tone="info">
              <span className="font-semibold">Los datos de esta sección pueden estar desactualizados</span>{' '}
              (volviste tras un rato o regresó la conexión). Actualiza la sección para pedirlos de nuevo;
              no se actualizó sola para no perder tu lugar ni tus borradores.
            </Alert></div>
          )}
          {activeView !== 'dashboard' && (
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <Button size="sm" variant="outline" loading={actualizando} onClick={refrescarManual}
                aria-label={`Actualizar ${NAV.find((n) => n.id === activeView)?.label ?? 'sección'} ahora`}>
                <RefreshCw className="size-4" aria-hidden /> Actualizar sección
              </Button>
              {actualizando
                ? <p className="a-muted text-xs" role="status">Actualizando la sección…</p>
                : recargadaA && <p className="a-muted text-xs">Sección recargada a las {recargadaA}.</p>}
            </div>
          )}
          {/* Boundary por vista (key = vista + epoch de refresco, se
              resetea al navegar o actualizar): un chunk que no bajó tras
              la recarga única o un error de render de una sección ya no
              tumba todo el shell (antes caía al boundary de App.tsx y se
              perdían menú, tema y Salir). */}
          {superadminSinTenant ? (
            <div className="a-surface mx-auto max-w-xl rounded-[28px] p-7 text-center shadow-xl sm:p-9">
              <ShieldCheck className="a-accent mx-auto size-10" aria-hidden />
              <h2 className="mt-4 font-serif text-2xl">Elige un consultorio para continuar</h2>
              <p className="a-muted mt-2 text-sm leading-relaxed">
                Tu cuenta superadmin no pertenece a un solo consultorio, así que las secciones de
                agenda, pacientes y finanzas necesitan que indiques cuál vas a operar en el selector
                de arriba. Sin elegir, no se carga ninguna vista ni se piden datos de ningún consultorio.
              </p>
              <p className="a-muted mt-2 text-sm">
                Tu contraseña y tus sesiones sí están disponibles sin elegir consultorio:
              </p>
              <Button className="mt-5" onClick={() => go('cuenta', true)}>Ir a Mi cuenta</Button>
            </div>
          ) : (
          <div ref={viewWrapRef}>
          <ViewErrorBoundary key={`${activeView}-${viewEpoch}`}
            label={NAV.find((n) => n.id === activeView)?.label ?? 'esta sección'}
            esResumen={activeView === 'dashboard'}
            onHome={() => go('dashboard', true)}>
            <Suspense fallback={<Spinner label={`Cargando ${NAV.find((n) => n.id === activeView)?.label ?? 'sección'}…`} />}>
            {activeView === 'dashboard' && <Dashboard
              goAgenda={() => go('agenda', true)}
              goAgendar={() => { try { sessionStorage.setItem('pm-agenda-nueva', '1'); } catch { /* sin storage: solo navega */ } go('agenda', true); }}
              goPatients={() => go('pacientes', true)} />}
            {activeView === 'agenda' && <Agenda toast={toastVista} />}
            {activeView === 'pacientes' && <Patients toast={toastVista} />}
            {activeView === 'resultados' && user.role !== 'receptionist' && <Results toast={toastVista} role={user.role} />}
            {activeView === 'conversaciones' && <Conversations toast={toastVista} />}
            {activeView === 'crm' && <Crm toast={toastVista} />}
            {activeView === 'simulador' && isAdmin && <Simulator />}
            {activeView === 'servicios' && <Services toast={toastVista} />}
            {activeView === 'horarios' && <Hours toast={toastVista} />}
            {activeView === 'finanzas' && isAdmin && <Finance toast={toastVista} />}
            {activeView === 'pagina' && isAdmin && <SiteEditor toast={toastVista} />}
            {activeView === 'sistema' && isAdmin && <System toast={toastVista} />}
            {activeView === 'equipo' && isAdmin && <Invitations toast={toastVista} role={user.role} />}
            </Suspense>
            {activeView === 'cuenta' && (
              <Cuenta user={user} toast={toast}
                onSesionActualCerrada={() => salirAlLogin('Cerraste la sesión de este navegador.', 'info')} />
            )}
          </ViewErrorBoundary>
          </div>
          )}
        </main>
      </div>
      {toastState && <ToastBox {...toastState} />}
    </div>
  );
}

function ToastBox({ msg, ok }: { msg: string; ok: boolean | 'info' }) {
  return (
    <div role={ok === false ? 'alert' : 'status'} aria-live={ok === false ? 'assertive' : 'polite'} className="fixed bottom-5 left-1/2 z-[90] w-[min(92vw,520px)] -translate-x-1/2 rounded-2xl px-5 py-3.5 text-center text-sm font-semibold text-white shadow-2xl"
      style={{ background: ok === 'info' ? '#b45309' : ok ? '#2e7d5b' : '#b91c1c' }}>
      {msg}
    </div>
  );
}

/**
 * Fallo de una vista (chunk que no bajó o error de render): el shell
 * sigue vivo — menú, tema y Salir — y se ofrece recargar (trae los
 * hashes vigentes; borra la marca anti-loop para que esa recarga manual
 * no quede contada como la automática) o volver al Resumen. El mensaje
 * no afirma la causa ni promete una recarga que no ocurrió: espejo del
 * AdminErrorBoundary de App.tsx.
 */
class ViewErrorBoundary extends Component<
  { label: string; esResumen: boolean; onHome: () => void; children: ReactNode },
  { fallo: boolean }
> {
  state = { fallo: false };
  static getDerivedStateFromError() { return { fallo: true }; }
  componentDidCatch(err: unknown) { console.error('[admin] No se pudo cargar la sección:', err); }
  render() {
    if (!this.state.fallo) return this.props.children;
    return (
      <div role="alert" className="mx-auto max-w-md pt-16 text-center">
        <p className="font-serif text-2xl">No se pudo cargar {this.props.label}</p>
        <p className="a-muted mt-2 text-sm">
          Algo falló al cargar esta sección: puede ser una actualización reciente, tu conexión o un error interno.{' '}
          {recargaVistaYaIntentada
            ? 'Ya se intentó recargar una vez automáticamente; si sigue fallando, revisa tu internet y vuelve a intentarlo.'
            : 'No se recargó automáticamente. Revisa tu internet y usa el botón para recargar.'}
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button onClick={() => {
            try { sessionStorage.removeItem(CLAVE_RECARGA_VISTA); } catch { /* sin storage */ }
            location.reload();
          }}>Recargar</Button>
          {!this.props.esResumen && (
            <Button variant="outline" onClick={this.props.onHome}>Ir a Resumen</Button>
          )}
        </div>
      </div>
    );
  }
}

/**
 * Superadmin: elegir consultorio sin editar la URL a mano. La lista real
 * viene de GET /api/auth/tenants (solo superadmin) y se aplica como
 * ?tenantId=; el campo manual de ID queda como respaldo si la lista no
 * carga o viene truncada. La API tenantScope sigue siendo la autoridad:
 * un ID inexistente responde error, no cae a otro tenant. Aplicar
 * recarga el panel para que todas las vistas pidan con ese tenant.
 */
/** Mismo formato de ID que valida tenantScope en el servidor. */
const TENANT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function SuperadminTenantBar({ toast, antesDeAplicar, tenants, tenantsError, tenantsTruncados }: {
  toast: Toast;
  /** Guarda de cambios sin guardar: aplicar recarga el panel. */
  antesDeAplicar?: () => boolean;
  tenants: TenantOption[] | null;
  tenantsError: boolean;
  tenantsTruncados: boolean;
}) {
  const tenantIds = new URLSearchParams(location.search).getAll('tenantId');
  const current = tenantIds[0]?.trim() ?? '';
  const currentValid = TENANT_ID_RE.test(current);
  // ?tenantId=a&tenantId=b: cliente (URLSearchParams.get) y servidor
  // (Hono query) toman el primero, pero la URL dice dos cosas; se avisa
  // y aplicar/quitar lo normaliza a uno solo (set/delete reemplazan
  // todas las copias).
  const duplicado = tenantIds.length > 1;
  const [value, setValue] = useState(current);
  const apply = (tenantId: string) => {
    if (antesDeAplicar && !antesDeAplicar()) return;
    try {
      if (tenantId) sessionStorage.removeItem('pandito-superadmin-tenant-auto');
      else sessionStorage.setItem('pandito-superadmin-tenant-auto', 'off');
    } catch { /* sin storage */ }
    const params = new URLSearchParams(location.search);
    if (tenantId) params.set('tenantId', tenantId); else params.delete('tenantId');
    // Parámetros del callback de Google del tenant anterior: cambiar de
    // consultorio no debe reprocesar ese regreso (doctorId era de otro
    // tenant) al recargar.
    params.delete('google'); params.delete('reason'); params.delete('doctorId');
    const qs = params.toString();
    location.assign(`${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
  };
  return (
    <div className="mb-5">
      <Alert tone="info">
        <span className="font-semibold">Sesión superadmin.</span>{' '}
        {current && currentValid
          ? <>Consultorio en operación: <b>{tenants?.find((t) => t.id === current)?.name ?? current}</b>
              {tenants?.some((t) => t.id === current) && <> (<span className="break-all">{current}</span>)</>}.
              {tenants !== null && !tenants.some((t) => t.id === current)
                ? <> Ese consultorio no aparece en la lista de la plataforma: elige uno válido abajo, las vistas no se cargaron.</>
                : <> El servidor valida que exista; si no existe responde <b>tenant_not_found</b>, no opera otro tenant.</>}</>
          : current
            ? <>El <b>?tenantId=</b> de la URL (<b className="break-all">{current}</b>) no tiene el formato que acepta el servidor, así que la API lo rechaza; elige un consultorio válido abajo.</>
            : <>Todavía no eliges consultorio: sin <b>?tenantId=</b> la API responde <b>tenant_required</b> en lugar de caer a un tenant por defecto, y las vistas del consultorio no se cargan.</>}
        {duplicado && <> Ojo: la URL trae <b>?tenantId=</b> repetido ({tenantIds.length} veces); manda el primero y los demás se ignoran. Aplica o quita el tenant para dejar uno solo.</>}
        {tenantsError && <> No se pudo cargar la lista de consultorios; pega el ID exacto como respaldo.</>}
        {tenantsTruncados && <> La lista viene truncada a 200 consultorios; si el tuyo no aparece, pega su ID exacto.</>}
        <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => {
          e.preventDefault();
          const tenantId = value.trim();
          if (!tenantId) { toast('Pega el ID del consultorio o usa «Quitar tenant».', false); return; }
          if (!TENANT_ID_RE.test(tenantId)) {
            toast('Ese ID no tiene el formato que acepta el servidor: empieza con letra o número y solo lleva letras, números, punto, guion, guion bajo o dos puntos (máx. 128).', false); return;
          }
          if (tenantId === current && !duplicado) { toast('Ese consultorio ya está indicado en la URL.', 'info'); return; }
          apply(tenantId);
        }}>
          {tenants !== null && tenants.length > 0 && (
            <>
              <Label htmlFor="superadmin-tenant-select" className="sr-only">Consultorio a operar</Label>
              <select id="superadmin-tenant-select"
                className="a-surface min-h-11 min-w-56 flex-1 cursor-pointer rounded-full px-4 py-2.5 text-[15px] font-medium"
                value={tenants.some((t) => t.id === value) ? value : ''}
                onChange={(e) => setValue(e.target.value)}>
                <option value="">Elige un consultorio…</option>
                {tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}{t.isDemo ? ' (demo)' : ''}{t.status !== 'active' ? ` · ${t.status}` : ''}
                  </option>
                ))}
              </select>
            </>
          )}
          <Label htmlFor="superadmin-tenant-id" className="sr-only">ID del consultorio a operar</Label>
          {/* Sin maxLength: truncar en silencio un ID pegado lo
              convertiría en otro ID distinto; el regex ya rechaza
              lo que pase de 128 con aviso. */}
          <Input id="superadmin-tenant-id" className="!w-auto min-w-56 flex-1" value={value} onChange={(e) => setValue(e.target.value)}
            placeholder="ID del consultorio (tenantId)" autoComplete="off" autoCapitalize="off" spellCheck={false} />
          <Button type="submit" size="sm">Operar este consultorio</Button>
          {current && (
            <Button type="button" size="sm" variant="outline" onClick={() => apply('')}>Quitar tenant</Button>
          )}
        </form>
      </Alert>
    </div>
  );
}

/**
 * «Mi cuenta»: seguridad de la cuenta propia, igual para todos los roles
 * (doctor/recepción incluidos; no es una vista del consultorio, así que
 * el superadmin la usa sin elegir tenant). Cambio de contraseña propio,
 * sesiones propias revocables y MFA TOTP opcional por cuenta
 * (enrolar/confirmar/desactivar; nunca obligatorio para cuentas
 * actuales, el servidor reporta required=false).
 */
interface OwnSessionUi {
  id: string; createdAt: string | null; lastSeenAt: string | null;
  expiresAt: string; current: boolean;
}
interface SessionsPayload {
  sessions: OwnSessionUi[];
  idleTimeoutSeconds: number;
  sessionTtlSeconds: number;
  mfa: {
    enabled: boolean; available: boolean; required: boolean;
    enrollmentEnabled: boolean; pendingEnrollment: boolean;
  };
}

function fmtFechaHora(iso: string | null): string {
  if (!iso) return 'sin registro';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'sin registro';
  return d.toLocaleString('es-MX', {
    timeZone: 'America/Mexico_City', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true,
  });
}

function Cuenta({ user, toast, onSesionActualCerrada }: {
  user: AuthUser;
  toast: Toast;
  onSesionActualCerrada: () => void;
}) {
  const esDemo = user.email.toLowerCase().endsWith('@demo.panditomedical.ai');
  const [actual, setActual] = useState('');
  const [nueva, setNueva] = useState('');
  const [confirmar, setConfirmar] = useState('');
  const [errorClave, setErrorClave] = useState<string | null>(null);
  const [guardandoClave, setGuardandoClave] = useState(false);
  const [datos, setDatos] = useState<SessionsPayload | null>(null);
  const [errorSesiones, setErrorSesiones] = useState<string | null>(null);
  const [revocando, setRevocando] = useState<string | null>(null);
  const [mfaPassword, setMfaPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [errorMfa, setErrorMfa] = useState<string | null>(null);
  const [guardandoMfa, setGuardandoMfa] = useState(false);

  const cargarSesiones = useCallback(() => {
    apiGet<SessionsPayload>('/api/auth/sessions')
      .then((r) => { setDatos(r); setErrorSesiones(null); })
      .catch((err) => setErrorSesiones(errMsg(err)));
  }, []);
  useEffect(() => { cargarSesiones(); }, [cargarSesiones]);

  async function cambiarClave(e: React.FormEvent) {
    e.preventDefault();
    setErrorClave(null);
    if (nueva.length < 12) { setErrorClave('La contraseña nueva debe tener al menos 12 caracteres.'); return; }
    if (nueva !== confirmar) { setErrorClave('La confirmación no coincide con la contraseña nueva.'); return; }
    if (nueva === actual) { setErrorClave('La contraseña nueva debe ser distinta de la actual.'); return; }
    setGuardandoClave(true);
    try {
      const r = await apiPost<{ ok: true; otherSessionsRevoked: number }>(
        '/api/auth/change-password', { currentPassword: actual, newPassword: nueva });
      setActual(''); setNueva(''); setConfirmar('');
      toast(r.otherSessionsRevoked > 0
        ? `Contraseña cambiada. Se cerraron ${r.otherSessionsRevoked} sesión(es) en otros dispositivos.`
        : 'Contraseña cambiada. No había sesiones en otros dispositivos.');
      cargarSesiones();
    } catch (err) {
      setErrorClave(errMsg(err));
    } finally {
      setGuardandoClave(false);
    }
  }

  async function iniciarMfa(e: React.FormEvent) {
    e.preventDefault();
    setErrorMfa(null); setGuardandoMfa(true);
    try {
      const r = await apiPost<{ secret: string; otpauthUri: string }>(
        '/api/auth/mfa/setup', { password: mfaPassword });
      setMfaSetup({ secret: r.secret, otpauthUri: r.otpauthUri });
      setMfaCode('');
      toast('Clave MFA generada. Cárgala en tu app autenticadora y confirma con el código.');
      cargarSesiones();
    } catch (err) {
      setErrorMfa(errMsg(err));
    } finally {
      setGuardandoMfa(false);
    }
  }

  async function confirmarMfa(e: React.FormEvent) {
    e.preventDefault();
    setErrorMfa(null); setGuardandoMfa(true);
    try {
      const r = await apiPost<{ ok: true; otherSessionsRevoked: number }>(
        '/api/auth/mfa/confirm', { password: mfaPassword, code: mfaCode });
      setMfaPassword(''); setMfaCode(''); setMfaSetup(null);
      toast(r.otherSessionsRevoked > 0
        ? `MFA activado. Se cerraron ${r.otherSessionsRevoked} sesión(es) en otros dispositivos.`
        : 'MFA activado. Al entrar te pediremos el código de tu app autenticadora.');
      cargarSesiones();
    } catch (err) {
      setErrorMfa(errMsg(err));
    } finally {
      setGuardandoMfa(false);
    }
  }

  async function desactivarMfa(e: React.FormEvent) {
    e.preventDefault();
    if (!window.confirm('¿Desactivar la verificación en dos pasos de tu cuenta?')) return;
    setErrorMfa(null); setGuardandoMfa(true);
    try {
      const r = await apiPost<{ ok: true; otherSessionsRevoked: number }>(
        '/api/auth/mfa/disable', { password: mfaPassword, code: mfaCode });
      setMfaPassword(''); setMfaCode(''); setMfaSetup(null);
      toast(r.otherSessionsRevoked > 0
        ? `MFA desactivado. Se cerraron ${r.otherSessionsRevoked} sesión(es) en otros dispositivos.`
        : 'MFA desactivado.');
      cargarSesiones();
    } catch (err) {
      setErrorMfa(errMsg(err));
    } finally {
      setGuardandoMfa(false);
    }
  }

  async function cerrarSesionPropia(s: OwnSessionUi) {
    const pregunta = s.current
      ? '¿Cerrar la sesión de este navegador? Tendrás que iniciar sesión de nuevo.'
      : '¿Cerrar esa sesión? Ese dispositivo tendrá que iniciar sesión de nuevo.';
    if (!window.confirm(pregunta)) return;
    setRevocando(s.id);
    try {
      const r = await apiDelete<{ ok: true; current: boolean }>(
        `/api/auth/sessions/${encodeURIComponent(s.id)}`);
      if (r.current) { onSesionActualCerrada(); return; }
      toast('Sesión cerrada.');
      cargarSesiones();
    } catch (err) {
      toast(`No se pudo cerrar la sesión: ${errMsg(err)}`, false);
    } finally {
      setRevocando(null);
    }
  }

  async function cerrarLasDemas() {
    if (!window.confirm('¿Cerrar todas tus sesiones excepto la de este navegador?')) return;
    setRevocando('otras');
    try {
      const r = await apiPost<{ ok: true; revoked: number }>('/api/auth/sessions/revoke-others');
      toast(r.revoked > 0 ? `Se cerraron ${r.revoked} sesión(es) en otros dispositivos.` : 'No había sesiones en otros dispositivos.');
      cargarSesiones();
    } catch (err) {
      toast(`No se pudieron cerrar las sesiones: ${errMsg(err)}`, false);
    } finally {
      setRevocando(null);
    }
  }

  const idleHoras = datos ? Math.round(datos.idleTimeoutSeconds / 3600) : null;
  const ttlDias = datos ? Math.round(datos.sessionTtlSeconds / 86400) : null;
  const otrasSesiones = datos?.sessions.filter((s) => !s.current).length ?? 0;

  return (
    <div className="mx-auto max-w-2xl">
      <h2 className="font-serif text-3xl">Mi cuenta</h2>
      <p className="a-muted mt-1 text-sm">
        {user.email} · {ROLE_LABEL[user.role] ?? user.role}. La seguridad de tu cuenta, sin importar tu rol.
      </p>

      <section className="a-surface mt-6 rounded-[28px] p-6 shadow-xl sm:p-8" aria-labelledby="cuenta-clave">
        <h3 id="cuenta-clave" className="flex items-center gap-2 font-serif text-xl">
          <KeyRound className="size-5" aria-hidden /> Cambiar mi contraseña
        </h3>
        {esDemo ? (
          <p className="a-muted mt-3 text-sm leading-relaxed">
            Esta es una cuenta demo con credenciales compartidas del seed: su contraseña no se cambia
            desde el panel. Las cuentas reales sí pueden cambiarla aquí.
          </p>
        ) : (
          <form onSubmit={cambiarClave} className="mt-4 grid gap-4">
            <div>
              <Label htmlFor="cuenta-actual">Contraseña actual</Label>
              <Input id="cuenta-actual" type="password" autoComplete="current-password" required
                value={actual} onChange={(e) => setActual(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="cuenta-nueva">Contraseña nueva (mínimo 12 caracteres)</Label>
              <Input id="cuenta-nueva" type="password" autoComplete="new-password" required
                value={nueva} onChange={(e) => setNueva(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="cuenta-confirmar">Confirmar contraseña nueva</Label>
              <Input id="cuenta-confirmar" type="password" autoComplete="new-password" required
                value={confirmar} onChange={(e) => setConfirmar(e.target.value)} />
            </div>
            {errorClave && <Alert tone="error">{errorClave}</Alert>}
            <p className="a-muted text-xs leading-relaxed">
              Al cambiarla, este navegador sigue con sesión (token nuevo) y se cierran todas tus
              sesiones en otros dispositivos.
            </p>
            <Button type="submit" loading={guardandoClave}>Cambiar contraseña</Button>
          </form>
        )}
      </section>

      <section className="a-surface mt-6 rounded-[28px] p-6 shadow-xl sm:p-8" aria-labelledby="cuenta-sesiones">
        <h3 id="cuenta-sesiones" className="flex items-center gap-2 font-serif text-xl">
          <ShieldCheck className="size-5" aria-hidden /> Mis sesiones
        </h3>
        {idleHoras !== null && ttlDias !== null && (
          <p className="a-muted mt-2 text-sm leading-relaxed">
            Una sesión se cierra sola tras {idleHoras} horas sin actividad y, como máximo, a los{' '}
            {ttlDias} días de iniciar sesión.
          </p>
        )}
        {errorSesiones && (
          <div className="mt-4">
            <Alert tone="error">No se pudieron cargar tus sesiones: {errorSesiones}</Alert>
            <Button className="mt-3" size="sm" variant="outline" onClick={cargarSesiones}>Reintentar</Button>
          </div>
        )}
        {!datos && !errorSesiones && <div className="mt-4"><Spinner label="Cargando tus sesiones…" /></div>}
        {datos && (
          <>
            <ul className="mt-4 grid gap-3">
              {datos.sessions.map((s) => (
                <li key={s.id} className="a-border flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold">
                      {s.current ? 'Este navegador' : 'Otro dispositivo'}
                      {s.current && <> <Badge tone="gold">Sesión actual</Badge></>}
                    </p>
                    <p className="a-muted text-xs">
                      Inició {fmtFechaHora(s.createdAt)} · Última actividad {fmtFechaHora(s.lastSeenAt)} ·
                      Vence {fmtFechaHora(s.expiresAt)}
                    </p>
                  </div>
                  <Button size="sm" variant="outline" loading={revocando === s.id}
                    onClick={() => void cerrarSesionPropia(s)}>
                    Cerrar sesión
                  </Button>
                </li>
              ))}
            </ul>
            {datos.sessions.length === 0 && (
              <p className="a-muted mt-4 text-sm">No se encontraron sesiones vivas de tu cuenta.</p>
            )}
            {otrasSesiones > 0 && (
              <Button className="mt-4" variant="outline" loading={revocando === 'otras'}
                onClick={() => void cerrarLasDemas()}>
                Cerrar sesiones en otros dispositivos ({otrasSesiones})
              </Button>
            )}
          </>
        )}
      </section>

      <section className="a-surface mt-6 rounded-[28px] p-6 shadow-xl sm:p-8" aria-labelledby="cuenta-mfa">
        <h3 id="cuenta-mfa" className="flex items-center gap-2 font-serif text-xl">
          <ShieldCheck className="size-5" aria-hidden /> Verificación en dos pasos (MFA)
        </h3>
        {!datos && !errorSesiones && (
          <div className="mt-4"><Spinner label="Cargando estado MFA…" /></div>
        )}
        {datos && esDemo && (
          <p className="a-muted mt-2 text-sm leading-relaxed">
            Las cuentas demo usan credenciales compartidas y no enrolan MFA. Las cuentas reales
            pueden activarlo aquí; es opcional, no obligatorio.
          </p>
        )}
        {datos && !esDemo && datos.mfa.enabled && (
          <>
            <p className="a-muted mt-2 text-sm leading-relaxed">
              MFA está <strong>activado</strong> en tu cuenta: al iniciar sesión te pedimos el código
              de 6 dígitos de tu app autenticadora. Para desactivarlo confirma tu contraseña y un
              código vigente; se cerrarán tus sesiones en otros dispositivos.
            </p>
            <form onSubmit={desactivarMfa} className="mt-4 grid gap-4">
              <div>
                <Label htmlFor="cuenta-mfa-password">Contraseña actual</Label>
                <Input id="cuenta-mfa-password" type="password" autoComplete="current-password" required
                  value={mfaPassword} onChange={(e) => setMfaPassword(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="cuenta-mfa-code">Código de tu app autenticadora</Label>
                <Input id="cuenta-mfa-code" inputMode="numeric" autoComplete="one-time-code" required
                  pattern="[0-9 ]{6,}" maxLength={9} placeholder="123 456"
                  value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} />
              </div>
              {errorMfa && <Alert tone="error">{errorMfa}</Alert>}
              <Button type="submit" variant="outline" loading={guardandoMfa}>Desactivar MFA</Button>
            </form>
          </>
        )}
        {datos && !esDemo && !datos.mfa.enabled && !datos.mfa.available && (
          <p className="a-muted mt-2 text-sm leading-relaxed">
            MFA todavía no está configurado en el servidor (falta la clave de cifrado), así que tu
            cuenta sigue entrando solo con contraseña. No es obligatorio activarlo.
          </p>
        )}
        {datos && !esDemo && !datos.mfa.enabled && datos.mfa.available && !datos.mfa.enrollmentEnabled && (
          <p className="a-muted mt-2 text-sm leading-relaxed">
            El enrolamiento MFA está desactivado por administración por ahora. Tu cuenta sigue
            entrando solo con contraseña.
          </p>
        )}
        {datos && !esDemo && !datos.mfa.enabled && datos.mfa.available && datos.mfa.enrollmentEnabled && !mfaSetup && (
          <>
            <p className="a-muted mt-2 text-sm leading-relaxed">
              Es <strong>opcional</strong>: si lo activas, además de tu contraseña te pediremos el
              código de una app autenticadora (Google Authenticator, Microsoft Authenticator,
              Authy…) cada vez que inicies sesión.
              {datos.mfa.pendingEnrollment
                ? ' Tienes un enrolamiento sin confirmar: al iniciar de nuevo se genera una clave nueva y la anterior deja de servir.'
                : ''}
            </p>
            <form onSubmit={iniciarMfa} className="mt-4 grid gap-4">
              <div>
                <Label htmlFor="cuenta-mfa-password">Contraseña actual</Label>
                <Input id="cuenta-mfa-password" type="password" autoComplete="current-password" required
                  value={mfaPassword} onChange={(e) => setMfaPassword(e.target.value)} />
              </div>
              {errorMfa && <Alert tone="error">{errorMfa}</Alert>}
              <Button type="submit" loading={guardandoMfa}>Activar verificación en dos pasos</Button>
            </form>
          </>
        )}
        {datos && !esDemo && !datos.mfa.enabled && mfaSetup && (
          <>
            <p className="a-muted mt-2 text-sm leading-relaxed">
              Agrega esta clave en tu app autenticadora (cuenta «Recepción Médica», código de 6
              dígitos cada 30 segundos) y confirma con el código que te muestre. La clave se
              muestra solo ahora: no la compartas con nadie. Si pierdes el autenticador, administración
              tendrá que resetear tu MFA.
            </p>
            <p className="a-border mt-4 break-all rounded-2xl border px-4 py-3 font-mono text-base tracking-widest">
              {mfaSetup.secret.replace(/(.{4})/g, '$1 ').trim()}
            </p>
            <p className="mt-3 text-sm">
              <a className="a-accent font-semibold underline" href={mfaSetup.otpauthUri}>
                Abrir en mi app autenticadora
              </a>
            </p>
            <form onSubmit={confirmarMfa} className="mt-4 grid gap-4">
              <div>
                <Label htmlFor="cuenta-mfa-code">Código de 6 dígitos de la app</Label>
                <Input id="cuenta-mfa-code" inputMode="numeric" autoComplete="one-time-code" required
                  pattern="[0-9 ]{6,}" maxLength={9} placeholder="123 456" autoFocus
                  value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} />
              </div>
              {errorMfa && <Alert tone="error">{errorMfa}</Alert>}
              <p className="a-muted text-xs leading-relaxed">
                Al confirmar, este navegador sigue con sesión (token nuevo) y se cierran tus
                sesiones en otros dispositivos.
              </p>
              <Button type="submit" loading={guardandoMfa}>Confirmar y activar MFA</Button>
            </form>
          </>
        )}
      </section>
    </div>
  );
}

function Login({ demo, theme, onTheme, onLogin }: {
  demo: boolean; theme: 'light' | 'dark'; onTheme: () => void; onLogin: (u: AuthUser) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaChallenge, setMfaChallenge] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      if (mfaChallenge) {
        const r = await authApi.loginMfa(mfaChallenge, mfaCode);
        onLogin(r.user);
        return;
      }
      const r = await authApi.login(email.trim(), password);
      if (r.mfaRequired) {
        // Paso 2: la contraseña ya pasó; falta el código del autenticador.
        setMfaChallenge(r.challenge);
        setPassword('');
        setMfaCode('');
        return;
      }
      onLogin(r.user);
    } catch (err) {
      const code = err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
      if (code === 'mfa_challenge_invalid') {
        setMfaChallenge(null);
        setMfaCode('');
      }
      setError(errMsg(err));
    }
    finally { setBusy(false); }
  }

  return (
    <main id="contenido" tabIndex={-1} className="mx-auto grid min-h-dvh w-full max-w-6xl items-center gap-10 px-5 py-10 lg:grid-cols-2">
      <section>
        <span className="grid size-14 place-items-center rounded-3xl text-white" style={{ background: 'var(--a-accent)' }}>
          <HeartPulse className="size-8" />
        </span>
        <h1 className="mt-6 font-serif text-4xl leading-tight sm:text-5xl">Ginecología Integral Gto</h1>
        <p className="a-muted mt-3 max-w-md text-lg leading-relaxed">
          Panel del consultorio: agenda, pacientes, servicios y horarios en un solo lugar. Messenger, correo, IA y Google Calendar se activan solo cuando se configuran sus credenciales; sin ellas no se envía ni se sincroniza nada.
          La plataforma es la fuente de verdad de tu agenda.
        </p>
        <p className="a-muted mt-4 text-sm">Dra. Blanca Carranza · Plaza de la Paz 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto.</p>
        <button type="button" onClick={onTheme} className="a-accent mt-6 inline-flex cursor-pointer items-center gap-2 text-sm font-semibold underline">
          {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
          Tema {theme === 'dark' ? 'claro' : 'oscuro'}
        </button>
      </section>
      <form onSubmit={submit} className="a-surface rounded-[28px] p-7 shadow-xl sm:p-9">
        <h2 className="font-serif text-2xl">{mfaChallenge ? 'Verificación en dos pasos' : 'Iniciar sesión'}</h2>
        <p className="a-muted mt-1 text-sm">
          {mfaChallenge
            ? 'Escribe el código de 6 dígitos de tu app autenticadora.'
            : 'Acceso solo para el equipo del consultorio.'}
        </p>
        {demo && !mfaChallenge && (
          <div className="a-accent-bg mt-5 rounded-2xl p-4 text-sm">
            <p className="font-bold">Acceso demo (solo en modo demo, datos ficticios)</p>
            <p className="mt-1">No metas datos reales de pacientes en la demo.</p>
            <p className="mt-1">admin@demo.panditomedical.ai · DemoAdmin2026!</p>
            <Button type="button" size="sm" variant="secondary" className="mt-3"
              onClick={() => { setEmail('admin@demo.panditomedical.ai'); setPassword('DemoAdmin2026!'); }}>
              Llenar datos demo
            </Button>
          </div>
        )}
        {mfaChallenge ? (
          <div className="mt-6 grid gap-4">
            <div><Label htmlFor="admin-mfa-code">Código de verificación</Label>
              <Input id="admin-mfa-code" inputMode="numeric" autoComplete="one-time-code" autoFocus required
                pattern="[0-9 ]{6,}" maxLength={9} value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)} placeholder="123 456" /></div>
          </div>
        ) : (
          <div className="mt-6 grid gap-4">
            <div><Label htmlFor="admin-email">Correo</Label>
              <Input id="admin-email" type="email" autoComplete="username" autoFocus required value={email}
                onChange={(e) => setEmail(e.target.value)} placeholder="tu@correo.com" /></div>
            <div><Label htmlFor="admin-password">Contraseña</Label>
              <Input id="admin-password" type="password" autoComplete="current-password" required value={password}
                onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" /></div>
          </div>
        )}
        {error && <div className="mt-4"><Alert tone="error">{error}</Alert></div>}
        <Button type="submit" size="lg" className="mt-6 w-full" loading={busy}>
          {mfaChallenge ? 'Verificar y entrar' : 'Entrar al panel'}
        </Button>
        {mfaChallenge && (
          <Button type="button" variant="outline" className="mt-3 w-full"
            onClick={() => { setMfaChallenge(null); setMfaCode(''); setError(null); }}>
            Volver a iniciar sesión
          </Button>
        )}
        <a href="/" className="a-accent mt-4 block text-center text-sm font-semibold underline">Volver a la página pública</a>
      </form>
    </main>
  );
}
