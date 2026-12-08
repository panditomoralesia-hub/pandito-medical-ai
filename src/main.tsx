import React from 'react';
import { createRoot } from 'react-dom/client';
import App, { esRutaAdmin } from './App';
import './index.css';

// Tema del admin desde el primer paint: el script inline de index.html
// (data-admin-theme-init) ya adelanta .dark, fondo/color-scheme inline y
// los meta theme-color/color-scheme antes del primer paint, con la misma
// decisión que AdminApp (clave pandito-admin-theme y fallback al sistema;
// solo en /admin con la normalización de esRutaAdmin). Este bloque la
// re-aplica al arrancar el módulo —idempotente, y cubre el fallback de
// carga y el error de chunk de App.tsx si el inline no corrió— para que
// la barra del navegador no quede rosa/clara de la pública durante la
// descarga del chunk lazy. La pública es siempre clara: fuera de /admin
// no se toca nada.
{
  if (esRutaAdmin(location.pathname)) {
    let oscuro = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    try {
      const guardado = localStorage.getItem('pandito-admin-theme');
      if (guardado === 'dark' || guardado === 'light') oscuro = guardado === 'dark';
    } catch { /* sin storage: queda la preferencia del sistema */ }
    document.documentElement.classList.toggle('dark', oscuro);
    const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const colorScheme = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (themeColor) themeColor.content = oscuro ? '#171210' : '#fffaf7';
    if (colorScheme) colorScheme.content = oscuro ? 'dark' : 'light';

    // Residual de metas al salir del panel sin recargar: como el inline
    // y este bloque ya ajustaron los meta a valores del admin antes de
    // que AdminApp monte, AdminApp captura ESOS como "originales" y su
    // limpieza al desmontar restauraría metas del admin sobre la
    // pública. Hoy salir es recarga completa (<a href="/">) y no pasa,
    // pero si el panel se desmonta en la misma página (router futuro),
    // aquí se restauran los valores públicos de index.html —espejo:
    // theme-color #b76e79, color-scheme light— y se quitan .dark y el
    // fondo inline. Solo si el panel ya había montado (no durante el
    // fallback de carga) y la ruta ya no es /admin (si AdminApp cae al
    // error boundary estando en /admin, su pantalla conserva el tema).
    // Se observa solo childList de #root: .pandito-admin es hijo
    // directo, sin vigilar cada mutación interna del panel.
    const raizApp = document.getElementById('root');
    if (raizApp && typeof MutationObserver === 'function') {
      let panelMontado = false;
      const observadorSalida = new MutationObserver(() => {
        const presente = raizApp.querySelector(':scope > .pandito-admin[data-theme]') !== null;
        if (presente) { panelMontado = true; return; }
        if (!panelMontado || esRutaAdmin(location.pathname)) return;
        panelMontado = false;
        document.documentElement.classList.remove('dark');
        document.documentElement.style.backgroundColor = '';
        document.documentElement.style.colorScheme = '';
        if (themeColor) themeColor.content = '#b76e79';
        if (colorScheme) colorScheme.content = 'light';
      });
      observadorSalida.observe(raizApp, { childList: true });
    }
  }
}

// Service worker: public/sw.js existe en el repo y Vite lo copia a
// dist/sw.js. Solo se registra en producción (en dev cachearía la cáscara
// y pelearía con HMR) y tras `load`, para no competir con el arranque.
// El propio sw.js es la barrera de caché: nunca intercepta ni cachea
// /api/*, /manage/<token> ni /admin* (ver su cabecera); aquí solo se
// registra con scope '/' y updateViaCache 'none' para que una versión
// nueva del SW no quede atrapada en la caché HTTP.
// Si el registro falla (sin sw.js en el despliegue, navegador sin
// soporte), la app sigue funcionando sin PWA: se avisa en consola, no
// se tumba el arranque ni se finge que quedó registrado.
//
// Actualización honesta: sw.js no hace skipWaiting automático (la
// versión nueva espera), pero sí escucha postMessage SKIP_WAITING y su
// activate hace clients.claim(), así que el aviso de abajo es real:
// "Actualizar" pide la activación y esta pestaña recarga al llegar el
// controllerchange. Detalles para no prometer de más ni tumbar trabajo:
//  - Sin controller no hay aviso: es la primera instalación, no una
//    actualización, y la página ya trae la versión vigente.
//  - Solo recarga la pestaña que pidió actualizar. Si otra pestaña
//    activa la versión nueva, esta sigue con su código (la caché de
//    assets con hash sobrevive y /api/* nunca se cachea) en vez de
//    recargarse a media reserva o a medio formulario del panel.
//  - Si el controllerchange no llega en 4s (worker ya activado por otra
//    pestaña, handler ausente en un sw.js futuro…), el botón recarga de
//    todos modos: la navegación es network-first y trae la cáscara
//    vigente. El botón nunca queda muerto. Eso sí: si en ese lapso se
//    abrió un diálogo modal (reserva…), la recarga espera a que cierre,
//    nunca cae encima del formulario.
//  - "Ahora no" descarta ese worker concreto; una versión posterior
//    vuelve a avisar. Se busca actualización con registration.update()
//    (updateViaCache 'none' evita la caché HTTP) al volver a la pestaña,
//    al recuperar la red y cada hora si la pestaña sigue visible (el
//    panel puede quedar abierto todo el día sin ocultar la pestaña, y
//    el chequeo del navegador en navegación no ocurre en una SPA);
//    sin red rechaza y se reintenta en la siguiente ocasión, sin ruido.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  let recargaPedidaPorActualizacion = false;
  let recargandoPorActualizacion = false;
  let recargaPendienteTrasDialogo = false;
  let trabajadorDescartado: ServiceWorker | null = null;

  // Solo diálogos realmente renderizados: el drawer del panel es
  // lg:hidden y, abierto en móvil, al girar/ensanchar a ≥lg queda en el
  // DOM con display:none; contarlo ocultaría el aviso (y diferiría la
  // recarga pedida) para siempre aunque ya no tape nada. Un diálogo
  // visible siempre tiene rects; display:none propio o de un ancestro
  // los deja vacíos. visibility:hidden tampoco tapa la pantalla.
  const hayDialogoModal = () =>
    [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')]
      .some((dialogo) =>
        dialogo.getClientRects().length > 0 &&
        getComputedStyle(dialogo).visibility !== 'hidden');

  const recargarPorActualizacion = () => {
    if (recargandoPorActualizacion) return;
    // Nunca recargar sobre un diálogo abierto (reserva, reagendar,
    // formulario del panel): aunque la persona ya pulsó «Actualizar»,
    // entre el click y el controllerchange/el timeout de 4s pudo abrir
    // la reserva, y recargar ahí le tumba lo que está llenando. La
    // recarga queda pendiente y sincronizarAvisoConDialogos la ejecuta
    // en cuanto el diálogo se cierra.
    if (hayDialogoModal()) {
      recargaPendienteTrasDialogo = true;
      vigilarDialogos();
      return;
    }
    recargandoPorActualizacion = true;
    location.reload();
  };

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (recargaPedidaPorActualizacion) recargarPorActualizacion();
  });

  // El aviso nunca se pone encima de un diálogo modal (reserva, reagendar,
  // cancelar, formularios del panel): tapaba el CTA del modal y su botón
  // "Actualizar" quedaba clicable a media reserva, fuera de la trampa de
  // foco. Mientras haya [aria-modal="true"] el aviso se oculta y reaparece
  // al cerrar el diálogo; la actualización sigue siendo decisión de la
  // persona, jamás una recarga sorpresa sobre su formulario.
  let observadorDialogos: MutationObserver | null = null;
  const sincronizarAvisoConDialogos = () => {
    const oculto = hayDialogoModal();
    // Recarga pedida que quedó esperando a que cerrara el diálogo:
    // al cerrarse se ejecuta, haya o no aviso en el DOM.
    if (recargaPendienteTrasDialogo && !oculto) {
      recargaPendienteTrasDialogo = false;
      recargarPorActualizacion();
      return;
    }
    const aviso = document.getElementById('aviso-actualizacion-pwa');
    if (!aviso) {
      // Con recarga pendiente el observador debe seguir vivo hasta que
      // el diálogo cierre; sin ella, ya no hay nada que vigilar.
      if (!recargaPendienteTrasDialogo) {
        observadorDialogos?.disconnect();
        observadorDialogos = null;
        window.removeEventListener('resize', sincronizarAvisoConDialogos);
      }
      return;
    }
    const estabaOculto = aviso.style.display === 'none';
    aviso.style.display = oculto ? 'none' : 'flex';
    if (estabaOculto && !oculto) {
      // Re-anunciar al reaparecer: un live region insertado oculto puede
      // no anunciarse nunca; quitar y reponer el rol lo vuelve a anunciar.
      aviso.removeAttribute('role');
      requestAnimationFrame(() => aviso.setAttribute('role', 'status'));
    }
  };
  const vigilarDialogos = () => {
    if (observadorDialogos) return;
    observadorDialogos = new MutationObserver(sincronizarAvisoConDialogos);
    // childList cubre el Modal/drawer actuales (montan y desmontan); los
    // atributos aria-modal/role cubren un diálogo futuro que se abra
    // toggling el atributo sobre un nodo ya montado, sin re-sincronizar
    // en cada cambio de class/style de la app.
    observadorDialogos.observe(document.documentElement, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['aria-modal', 'role'],
    });
    // Un diálogo puede aparecer/desaparecer sin mutación del DOM al
    // cruzar un breakpoint (drawer lg:hidden): resize re-sincroniza.
    window.addEventListener('resize', sincronizarAvisoConDialogos);
  };

  const mostrarAvisoActualizacion = (
    registration: ServiceWorkerRegistration,
    // El statechange a 'installed' puede llegar antes de que el
    // navegador refleje el worker en registration.waiting; quien lo
    // detectó lo pasa explícito para no perder el aviso en esa carrera.
    trabajadorEnEspera: ServiceWorker | null = registration.waiting,
  ) => {
    const esperando = registration.waiting ?? trabajadorEnEspera;
    if (!esperando || esperando === trabajadorDescartado) return;
    if (document.getElementById('aviso-actualizacion-pwa')) return;

    const aviso = document.createElement('div');
    aviso.id = 'aviso-actualizacion-pwa';
    aviso.setAttribute('role', 'status');
    aviso.style.cssText = [
      'position:fixed', 'left:50%', 'transform:translateX(-50%)',
      'bottom:calc(16px + env(safe-area-inset-bottom))',
      // Ancho también acotado por los safe-area laterales (landscape con
      // notch): 92vw centrado podía meterse bajo el notch.
      'width:min(92vw,430px,calc(100vw - env(safe-area-inset-left) - env(safe-area-inset-right) - 16px))', 'z-index:9999',
      'background:#2b2124', 'color:#fff', 'border-radius:16px',
      'padding:14px 16px', 'box-shadow:0 12px 32px rgba(0,0,0,.35)',
      'display:flex', 'flex-direction:column', 'gap:10px',
      'font:inherit', 'font-size:14px', 'line-height:1.45',
    ].join(';');

    const texto = document.createElement('p');
    texto.style.margin = '0';
    const titulo = document.createElement('strong');
    titulo.textContent = 'Hay una versión nueva. ';
    texto.append(titulo, 'Actualiza cuando puedas: la página se recargará, así que termina o guarda lo que estés haciendo.');

    const fila = document.createElement('div');
    fila.style.cssText = 'display:flex;gap:10px;align-items:center';

    const btnActualizar = document.createElement('button');
    btnActualizar.type = 'button';
    btnActualizar.textContent = 'Actualizar';
    btnActualizar.style.cssText = [
      'min-height:44px', 'padding:10px 20px', 'border:0',
      'border-radius:999px', 'background:#8a4b58', 'color:#fff',
      'font:inherit', 'font-weight:600', 'cursor:pointer',
    ].join(';');

    const btnAhoraNo = document.createElement('button');
    btnAhoraNo.type = 'button';
    btnAhoraNo.textContent = 'Ahora no';
    btnAhoraNo.style.cssText = [
      'min-height:44px', 'padding:10px 14px', 'border:0',
      'background:transparent', 'color:#fff', 'font:inherit',
      'text-decoration:underline', 'cursor:pointer',
    ].join(';');

    let actualizando = false;
    btnActualizar.addEventListener('click', () => {
      if (actualizando) return;
      // waiting fresco (pudo llegar una versión aún más nueva con el
      // aviso ya puesto); el worker del aviso solo si sigue en espera.
      const trabajador = registration.waiting ??
        (esperando.state === 'installed' ? esperando : null);
      if (!trabajador) {
        // Ya activó (p. ej. desde otra pestaña): recargar trae la
        // versión nueva; el botón sigue haciendo lo que promete.
        aviso.remove();
        recargarPorActualizacion();
        return;
      }
      actualizando = true;
      recargaPedidaPorActualizacion = true;
      // aria-disabled y no disabled: deshabilitar el botón enfocado tira
      // el foco a <body> durante la espera de la recarga (mismo patrón
      // que Button loading en ui.tsx). El flag bloquea el doble click.
      btnActualizar.setAttribute('aria-disabled', 'true');
      btnActualizar.style.opacity = '.65';
      btnActualizar.style.cursor = 'wait';
      btnActualizar.textContent = 'Actualizando…';
      btnAhoraNo.disabled = true;
      trabajador.postMessage({ type: 'SKIP_WAITING' });
      window.setTimeout(recargarPorActualizacion, 4000);
    });
    btnAhoraNo.addEventListener('click', () => {
      trabajadorDescartado = registration.waiting ?? esperando;
      aviso.remove();
    });

    fila.append(btnActualizar, btnAhoraNo);
    aviso.append(texto, fila);
    document.body.append(aviso);
    // Si ya hay un diálogo abierto (p. ej. reserva por enlace directo),
    // nace oculto en el mismo frame, sin parpadeo sobre el modal.
    vigilarDialogos();
    sincronizarAvisoConDialogos();
  };

  const registrarServiceWorker = () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((registration) => {
        // Vigila un worker en instalación hasta que quede en espera.
        // Deduplicado por worker: se le puede llegar por updatefound,
        // por ya venir instalando al resolver register() o tras un
        // update(), y un solo statechange basta.
        const vigilados = new WeakSet<ServiceWorker>();
        const vigilarInstalando = (nuevo: ServiceWorker | null) => {
          if (!nuevo || vigilados.has(nuevo)) return;
          vigilados.add(nuevo);
          nuevo.addEventListener('statechange', () => {
            if (nuevo.state === 'installed' && navigator.serviceWorker.controller) {
              mostrarAvisoActualizacion(registration, nuevo);
            }
          });
        };
        // Versión esperando desde antes de este arranque.
        if (registration.waiting && navigator.serviceWorker.controller) {
          mostrarAvisoActualizacion(registration);
        }
        // Carrera real: register() dispara el chequeo de actualización
        // y updatefound puede dispararse antes de que este .then
        // adjunte el listener; sin vigilar el installing ya presente,
        // esa versión quedaba en espera sin aviso hasta el siguiente
        // visibilitychange.
        vigilarInstalando(registration.installing);
        registration.addEventListener('updatefound', () => {
          vigilarInstalando(registration.installing);
        });

        const buscarActualizacion = () => {
          // Si el aviso se perdió (pestaña que despertó con el worker
          // ya esperando), se muestra; mostrarAvisoActualizacion ya
          // deduplica y respeta el "Ahora no" de ese worker concreto.
          if (registration.waiting && navigator.serviceWorker.controller) {
            mostrarAvisoActualizacion(registration);
          }
          vigilarInstalando(registration.installing);
          // ?. : Safari viejo devolvía undefined en vez de Promise.
          // Al resolver, re-vigilar: el installing de este chequeo
          // puede no haber pasado por updatefound si ya venía en curso.
          registration.update()
            ?.then(() => {
              vigilarInstalando(registration.installing);
              if (registration.waiting && navigator.serviceWorker.controller) {
                mostrarAvisoActualizacion(registration);
              }
            })
            .catch(() => { /* sin red: se reintenta en la siguiente ocasión */ });
        };
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') buscarActualizacion();
        });
        window.addEventListener('online', buscarActualizacion);
        // Pestaña visible todo el día (panel abierto): sin esto solo
        // el chequeo de navegación/24h del navegador buscaría versión
        // nueva, y en una SPA no hay navegaciones. Oculta no se busca:
        // al volver, visibilitychange ya lo hace.
        window.setInterval(() => {
          if (document.visibilityState === 'visible') buscarActualizacion();
        }, 60 * 60 * 1000);
      })
      .catch((err: unknown) => {
        console.warn('[pwa] No se pudo registrar el service worker; la app sigue sin modo offline.', err);
      });
  };
  // Tras `load` para no competir con el arranque; si el módulo corriera
  // con la página ya cargada, registrar de inmediato en vez de esperar
  // un `load` que ya pasó (el SW nunca se registraría).
  if (document.readyState === 'complete') registrarServiceWorker();
  else window.addEventListener('load', registrarServiceWorker, { once: true });
}

const rootEl = document.getElementById('root');
if (!rootEl) {
  // index.html siempre trae #root; si falta, error visible en vez de
  // pantalla en blanco con un TypeError críptico.
  document.body.textContent = 'No se pudo cargar la aplicación. Recarga la página.';
  throw new Error('Falta el elemento #root en index.html');
}

createRoot(rootEl).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
