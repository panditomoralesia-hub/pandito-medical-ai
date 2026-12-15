import { useEffect, useRef } from 'react';

// Widget de Cloudflare Turnstile, render explícito. Solo se monta si el
// backend mandó turnstileSiteKey en GET /site; sin clave este componente
// ni se renderiza y la reserva sigue como antes (sin token).
// El script se carga una sola vez por página aunque el widget se monte
// en varios pasos del flujo.

interface TurnstileApi {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  remove: (id: string) => void;
  reset: (id: string) => void;
}
declare global {
  interface Window { turnstile?: TurnstileApi }
}

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let scriptPromise: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  scriptPromise ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    // Sin timeout, un script colgado dejaba la reserva bloqueada sin aviso
    // cuando el servidor exige token; al vencer se puede reintentar.
    const timer = window.setTimeout(() => {
      scriptPromise = null; script.remove();
      reject(new Error('turnstile_unavailable'));
    }, 15000);
    script.onload = () => {
      window.clearTimeout(timer);
      if (window.turnstile) resolve(window.turnstile);
      else { scriptPromise = null; reject(new Error('turnstile_unavailable')); }
    };
    script.onerror = () => {
      window.clearTimeout(timer); scriptPromise = null;
      reject(new Error('turnstile_unavailable'));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export default function TurnstileWidget({ siteKey, action, resetKey, onToken, onError }: {
  siteKey: string;
  /** Acción del token ('booking' | 'waitlist'): el servidor la valida
   *  contra siteverify si la respuesta la trae; un token de lista de
   *  espera no sirve para reservar ni al revés. */
  action: 'booking' | 'waitlist';
  /** Al cambiar, el widget se reinicia para pedir un token nuevo
   *  (los tokens son de un solo uso: tras un intento fallido no sirven). */
  resetKey: number;
  onToken: (token: string) => void;
  onError?: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  // Callbacks en refs: el widget se renderiza una vez por siteKey/resetKey
  // sin re-montarse porque el padre re-renderice con funciones nuevas.
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    let alive = true;
    let widgetId: string | null = null;
    // Token de la acción anterior (reserva <-> lista de espera) o de un
    // reset: no debe viajar en el siguiente envío.
    onTokenRef.current('');
    loadTurnstile()
      .then(api => {
        if (!alive || !hostRef.current) return;
        try {
          widgetId = api.render(hostRef.current, {
            sitekey: siteKey,
            action,
            theme: 'light',
            language: 'es',
            size: 'flexible',
            callback: (token: string) => onTokenRef.current(token),
            // Token vencido (300 s): se limpia y se reinicia el widget
            // para pedir uno nuevo sin que la paciente tenga que adivinar
            // por qué confirmar dejó de funcionar.
            'expired-callback': () => {
              onTokenRef.current('');
              if (widgetId && window.turnstile) {
                try { window.turnstile.reset(widgetId); } catch { onErrorRef.current?.(); }
              }
            },
            'error-callback': () => { onTokenRef.current(''); onErrorRef.current?.(); },
            // Desafío interactivo sin resolver a tiempo o navegador sin
            // soporte: mismo trato que error (aviso + reintentar/contacto
            // si el servidor exige token; si no exige, no bloquea).
            'timeout-callback': () => { onTokenRef.current(''); onErrorRef.current?.(); },
            'unsupported-callback': () => { onTokenRef.current(''); onErrorRef.current?.(); },
          });
        } catch { onTokenRef.current(''); onErrorRef.current?.(); }
      })
      .catch(() => { if (alive) { onTokenRef.current(''); onErrorRef.current?.(); } });
    return () => {
      alive = false;
      if (widgetId && window.turnstile) {
        try { window.turnstile.remove(widgetId); } catch { /* ya no existe */ }
      }
    };
  }, [siteKey, action, resetKey]);

  return <div>
    <p className="mb-2 text-sm font-medium text-ink/80">Verificación de seguridad</p>
    <div ref={hostRef} className="min-h-[65px] w-full overflow-hidden rounded-2xl" />
  </div>;
}
