import { Component, lazy, Suspense, type MouseEvent, type ReactNode } from 'react';
import PublicApp from './public/PublicApp';
import { Spinner } from './components/ui';

// Ruta del panel sin distinguir mayúsculas ni codificación, espejo de la
// normalización del SW (public/sw.js decodifica, pasa \ a / y baja a
// minúsculas antes de tratar /admin* como sensible): /Admin, /ADMIN/agenda
// y /%61dmin son el panel, no la pública. Solo se normaliza para comparar
// el prefijo; el token de /manage/<token> lo lee PublicApp del pathname
// original, intacto. La usa también main.tsx para el tema sin flash.
export function esRutaAdmin(pathname: string): boolean {
  let ruta = pathname;
  for (let i = 0; i < 5; i++) {
    try {
      const decodificada = decodeURIComponent(ruta);
      if (decodificada === ruta) break;
      ruta = decodificada;
    } catch { break; /* codificación inválida: se compara tal cual */ }
  }
  ruta = ruta.replace(/\\/g, '/').toLowerCase();
  return ruta === '/admin' || ruta.startsWith('/admin/');
}

// AdminApp con carga diferida: su import() solo se dispara al renderizarlo
// (ruta /admin), así la pública no descarga el chunk del admin ni
// FullCalendar (Agenda), que antes entraba por el import estático.
//
// Chunk viejo tras un despliegue (el index cacheado pide un hash que ya
// no existe y el servidor responde 404/504): el import() rechaza. Se
// recarga UNA sola vez para traer el index y los hashes vigentes; la
// marca en sessionStorage evita el loop si el fallo persiste (red caída,
// servidor mal): en ese caso el rechazo llega al AdminErrorBoundary, que
// avisa con honestidad y deja la recarga manual. Al cargar bien se borra
// la marca, así un despliegue futuro puede volver a recargar una vez.
//
// Sin sessionStorage (bloqueado o no disponible) no se puede garantizar
// el anti-loop, así que NO se recarga automáticamente y el boundary debe
// decir exactamente eso, no que ya se recargó. Por eso el motivo se
// distingue aquí y se le pasa al boundary por esta variable: solo vale
// true si la marca prueba que una recarga automática ya ocurrió en esta
// sesión (la marca se guarda justo antes de recargar).
const CLAVE_RECARGA_ADMIN = 'pandito-admin-chunk-reload';
let recargaAutomaticaYaIntentada = false;
const AdminApp = lazy(async () => {
  try {
    const modulo = await import('./admin/AdminApp');
    try { sessionStorage.removeItem(CLAVE_RECARGA_ADMIN); } catch { /* sin storage */ }
    return modulo;
  } catch (err) {
    let yaRecargo = false;
    let marcaGuardada = false;
    try {
      yaRecargo = sessionStorage.getItem(CLAVE_RECARGA_ADMIN) === '1';
      if (!yaRecargo) {
        sessionStorage.setItem(CLAVE_RECARGA_ADMIN, '1');
        marcaGuardada = true;
      }
    } catch { /* sin storage: no hubo ni habrá recarga automática */ }
    if (yaRecargo) {
      recargaAutomaticaYaIntentada = true;
      throw err;
    }
    if (marcaGuardada) {
      location.reload();
      // Promesa que nunca resuelve: se queda el fallback de Suspense
      // mientras el navegador recarga, sin parpadeo de error.
      return new Promise<never>(() => {});
    }
    // Sin storage no se recargó nada: el boundary lo dice tal cual y
    // ofrece la recarga manual.
    throw err;
  }
});

// Skip-link accesible (WCAG 2.4.1): primer elemento enfocable de la app,
// con los estilos .skip-link ya definidos en index.css (oculto hasta foco).
// Es el ÚNICO de la app (verificado: ninguna vista monta otro; index.css
// conserva la supresión de duplicados como defensa por si una vista futura
// lo reintroduce, para no tener dos paradas de Tab con el mismo texto).
//
// Cada ruta aporta su propio y único landmark
// <main id="contenido" tabIndex={-1}>: la pública envuelve solo sus
// secciones (header/footer fuera, en PublicApp), el admin su panel y el
// login (en AdminApp). App no envuelve nada en un <main> interino (salvo
// el fallback de carga del admin, que AdminApp reemplaza al montar), así
// que no hay landmarks anidados ni id="contenido" duplicado.
//
// Al activarse, el enlace mueve el foco a ese <main> en vez de dejarlo
// antes de la navegación. preventDefault evita ensuciar el hash (el admin
// lo usa para sus vistas). Respaldo: si el <main> montado aún no tuviera
// id (ManageView ya trae el suyo), aquí se le pone antes de enfocar. Con
// un Modal abierto, su contención de foco (ui.tsx) devuelve el foco al
// panel: el skip-link no saca a nadie de un diálogo aria-modal.
function saltarAlContenido(e: MouseEvent<HTMLAnchorElement>) {
  e.preventDefault();
  // Con un diálogo aria-modal abierto el skip-link no debe actuar: la
  // contención de foco del Modal devolvería el foco al panel, pero el
  // scrollIntoView de abajo sí desplazaba el fondo tras el diálogo.
  if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
  const destino =
    document.getElementById('contenido') ??
    document.querySelector<HTMLElement>('main');
  if (!destino) return; // aún sin contenido montado: nada que enfocar
  if (!destino.id) destino.id = 'contenido';
  destino.tabIndex = -1;
  // Destino no interactivo: sin el outline global de :focus-visible, que
  // dibujaría un marco alrededor de toda la sección/página.
  destino.style.outline = 'none';
  destino.focus({ preventScroll: true });
  destino.scrollIntoView();
}

// Si el chunk del admin no baja (red caída, despliegue nuevo con hash
// viejo), no dejar pantalla en blanco: único <main> con reintento real
// (recargar trae el index y los hashes vigentes).
class AdminErrorBoundary extends Component<{ children: ReactNode }, { fallo: boolean }> {
  state = { fallo: false };
  static getDerivedStateFromError() { return { fallo: true }; }
  // Sin esto el error real (chunk caído o bug de render del panel) se
  // tragaba en silencio y no había forma de diagnosticarlo en consola.
  componentDidCatch(err: unknown) { console.error('[admin] No se pudo cargar el panel:', err); }
  render() {
    if (!this.state.fallo) return this.props.children;
    return (
      <main id="contenido" tabIndex={-1} className="mx-auto max-w-md px-5 pt-32 text-center">
        {/* role="alert" en el texto (no en el <main>, que perdería su
            landmark): el fallo sustituye al Spinner role="status" y sin
            esto un lector de pantalla no anunciaba que la carga falló. */}
        <div role="alert">
          <p className="font-serif text-2xl">No se pudo cargar el panel</p>
          <p className="mt-2 text-sm opacity-70">
            {/* Sin afirmar la causa: este boundary también captura errores
                de render del panel, no solo chunk caído o red. */}
            Algo falló al cargar el panel: puede ser una actualización reciente, tu conexión o un error interno.{' '}
            {recargaAutomaticaYaIntentada
              ? 'Ya se intentó recargar una vez automáticamente; si sigue fallando, revisa tu internet y vuelve a intentarlo.'
              : 'No se recargó automáticamente. Revisa tu internet y usa el botón para recargar.'}
          </p>
        </div>
        <button type="button" onClick={() => {
            try { sessionStorage.removeItem(CLAVE_RECARGA_ADMIN); } catch { /* sin storage */ }
            location.reload();
          }}
          className="mt-5 min-h-11 cursor-pointer rounded-full bg-[#8a4b58] px-6 font-semibold text-white">
          Recargar
        </button>
      </main>
    );
  }
}

export default function App() {
  // /Admin y variantes codificadas son el panel (esRutaAdmin, espejo del
  // SW): antes caían en la pública y la persona quedaba en la página del
  // consultorio sin explicación.
  const esAdmin = esRutaAdmin(location.pathname);
  return (
    <>
      <a className="skip-link" href="#contenido" onClick={saltarAlContenido}>
        Saltar al contenido
      </a>
      {esAdmin ? (
        <Suspense
          fallback={
            // Mientras baja el chunk del admin, el fallback aporta el único
            // <main id="contenido"> para que el skip-link siga teniendo
            // destino enfocable; al montar, AdminApp lo reemplaza por el
            // suyo (nunca coexisten: no hay id duplicado). Spinner anuncia
            // la carga con role="status" (mismo patrón que PublicApp).
            <main id="contenido" tabIndex={-1} aria-busy="true">
              <Spinner label="Cargando panel…" className="pt-32" />
            </main>
          }
        >
          <AdminErrorBoundary>
            <AdminApp />
          </AdminErrorBoundary>
        </Suspense>
      ) : (
        <PublicApp />
      )}
    </>
  );
}
