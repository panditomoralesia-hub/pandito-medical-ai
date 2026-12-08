// Primitivas UI propias estilo shadcn — reutilizables claro/oscuro (clase `dark` en ancestro)
import React, { useEffect, useId, useRef, useState } from 'react';
import { Loader2, X, Inbox } from 'lucide-react';

export const cx = (...p: (string | false | null | undefined)[]) => p.filter(Boolean).join(' ');

// ---------- Button ----------
type BtnVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'gold';
type BtnSize = 'sm' | 'md' | 'lg';
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { variant?: BtnVariant; size?: BtnSize; loading?: boolean }
// min-h/min-w 44px en todo botón (meta interna 2.5.8; también icon-only).
// A 320px la etiqueta ENVUELVE y el alto crece (antes whitespace-nowrap +
// alto fijo cortaban textos largos junto a otro botón, p. ej. «Atrás» +
// «Anotarme en lista de espera»): max-w-full + min-w-0 en hijos para que
// un flex padre pueda encogerlo, overflow-wrap:anywhere para palabras sin
// espacios (correos/códigos) y padding/gap menores en móvil (btnSize).
// Foco propio y explícito, sin depender solo del outline global: outline
// 3px primary-strong (≥4.5:1 contra blanco/soft por construcción;
// fallback #8a4b58) con halo blanco interior — sobre superficies oscuras
// de la pública (CTA en gradiente, footer) el outline contrasta contra el
// halo y no se funde con el fondo; el anillo exterior al 35% es refuerzo
// decorativo. En oscuro outline #e0aeb6 (9.64:1 sobre #171210) con halo
// oscuro, mismo criterio que index.css. forced-colors: outline Highlight
// y borde ButtonText (fondos/sombras desaparecen en alto contraste).
// motion-safe en transición/lift/escala/spinner de esta primitiva: el
// reduced-motion no debe depender solo de la regla global de index.css.
const btnFocus = 'focus-visible:outline-solid focus-visible:[outline-width:3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--site-primary-strong,#8a4b58)] focus-visible:shadow-[0_0_0_2px_rgb(255_255_255/.9),0_0_0_7px_color-mix(in_srgb,var(--site-primary,#b76e79)_35%,transparent)] dark:focus-visible:outline-[#e0aeb6] dark:focus-visible:shadow-[0_0_0_2px_rgb(23_18_16/.9),0_0_0_7px_rgb(224_174_182/.35)] forced-colors:focus-visible:outline-[Highlight]';
const btnBase = cx(
  'inline-flex min-h-11 min-w-11 max-w-full touch-manipulation select-none items-center justify-center gap-1.5 whitespace-normal rounded-full text-center font-medium leading-snug text-balance [overflow-wrap:anywhere] [-webkit-tap-highlight-color:transparent] [&>*]:min-w-0 [&>svg]:shrink-0 [&>svg]:motion-safe:transition-transform [&>svg]:motion-safe:duration-200 motion-safe:transition-[background-color,border-color,color,box-shadow,opacity,transform] motion-safe:duration-200 motion-safe:ease-out disabled:pointer-events-none disabled:opacity-50 forced-colors:border forced-colors:border-[ButtonText] sm:gap-2',
  btnFocus,
);
const btnVar: Record<BtnVariant, string> = {
  // Gradiente en colores del sitio (antes fijo rosa→lila aunque el tenant
  // cambiara su paleta; solo lo corregía el override .site-btn de la
  // pública, que ahora es redundante pero sigue ganando sin conflicto:
  // misma fórmula). Stops primary/accent-strong: ≥4.5:1 contra blanco por
  // construcción, así que el texto blanco es AA en todo el gradiente (la
  // luminancia interpolada queda entre la de los stops). Sin --site-*
  // (admin) el fallback es el gradiente de siempre #a55e6a→#7a5aa0
  // (blanco encima 4.76/5.53:1); hover oscurece cada stop al 88% con
  // negro, como .site-btn:hover (fallback 5.83/6.71:1).
  primary: 'bg-gradient-to-r from-[var(--site-primary-strong,#a55e6a)] to-[var(--site-accent-strong,#7a5aa0)] text-white shadow-[0_10px_24px_-10px_color-mix(in_srgb,var(--site-primary,#b76e79)_55%,transparent)] hover:from-[color-mix(in_srgb,var(--site-primary-strong,#a55e6a)_88%,#000)] hover:to-[color-mix(in_srgb,var(--site-accent-strong,#7a5aa0)_88%,#000)] hover:shadow-[0_14px_30px_-10px_color-mix(in_srgb,var(--site-primary,#b76e79)_60%,transparent)]',
  // Texto oscuro sobre dorado: 5.99:1 en reposo, 7.27:1 en hover (AA).
  gold: 'bg-gold-soft text-[#3a2c14] shadow-md shadow-gold-soft/30 hover:bg-[#d8ba82] hover:shadow-lg hover:shadow-gold-soft/40',
  // Secondary también sigue al sitio: fondo soft + texto primary-strong
  // (≥4.5:1 contra soft por construcción; fallback blush/#7c4350 = 6.04:1,
  // idéntico a antes). Hover aclara el fondo hacia blanco: el brightness
  // anterior oscurecía fondo Y texto, y con una paleta tenant justo en
  // 4.5:1 el cociente caía bajo AA en hover; aclarar solo el fondo lo
  // sube siempre. En oscuro manda dark:hover (fondo white/15, texto
  // rose-100 ≈10:1).
  secondary: 'bg-[var(--site-soft,#f3e2e0)] text-[var(--site-primary-strong,#7c4350)] hover:bg-[color-mix(in_srgb,var(--site-soft,#f3e2e0)_85%,#fff)] hover:shadow-sm dark:bg-white/10 dark:text-rose-100 dark:hover:bg-white/15',
  // Outline en colores del sitio. Texto primary-strong (≥4.5:1 contra
  // blanco y contra soft, y el hover es soft al 60% sobre fondo claro,
  // aún más claro que soft). Borde: misma fórmula que el borde en reposo
  // de los campos (abajo), ≥3:1 contra fondo claro garantizado; antes
  // primary al 40% daba ~1.6:1 y el botón se perdía sobre blanco. En
  // oscuro rose-200/50 ≈3.6:1 contra tarjeta y 4.1:1 contra el fondo
  // del admin (antes rose-300/30 ≈2:1). Los overrides inline/
  // site-btn-outline de la pública siguen ganando donde se usan.
  outline: 'border border-[color-mix(in_srgb,var(--site-primary-strong,#a55e6a)_50%,#a67c72)] text-[var(--site-primary-strong,#8a4b58)] bg-white/60 hover:bg-[color-mix(in_srgb,var(--site-soft,#f3e2e0)_60%,transparent)] hover:shadow-sm dark:bg-transparent dark:text-rose-200 dark:border-rose-200/50 dark:hover:bg-white/10',
  // Hover ghost en el soft del sitio (fallback blush #f3e2e0 al 70%, como
  // antes): soft se aclara hasta AA contra la tinta y al 70% sobre fondo
  // claro queda aún más claro, así que hover:text-ink sigue ≥4.5:1.
  // Reposo ink/75 (≥5.9:1 sobre blanco/crema/beige/blush; ink/70 ya era
  // AA, el margen cubre superficies tintadas) y white/75 en oscuro.
  ghost: 'text-ink/75 hover:bg-[color-mix(in_srgb,var(--site-soft,#f3e2e0)_70%,transparent)] hover:text-ink dark:text-white/75 dark:hover:bg-white/10 dark:hover:text-white',
  // Blanco sobre red-600 = 4.83:1, sobre red-700 (hover) = 6.47:1 (AA).
  danger: 'bg-red-600 text-white shadow-md shadow-red-600/20 hover:bg-red-700 hover:shadow-lg hover:shadow-red-600/25',
};
// sm = 44px (antes h-9/36px): las acciones de paciente y del admin cumplen
// la meta táctil ≥44px de docs/PWA.md §3 sin cambiar la API de tamaños.
// min-h + py (no alto fijo): si la etiqueta envuelve a 320px el botón crece
// en vez de recortar el texto. Padding lateral menor en móvil y el de
// siempre desde sm: a 320px cada px cuenta para que quepa la etiqueta.
const btnSize: Record<BtnSize, string> = {
  sm: 'min-h-11 px-3.5 py-2 text-sm sm:px-4',
  md: 'min-h-11 px-4 py-2.5 text-[15px] sm:px-6',
  lg: 'min-h-[52px] px-4 py-3 text-base sm:px-8',
};
export function Button({ variant = 'primary', size = 'md', loading, className, children, disabled, type = 'button', onClick, onFocus, onBlur, ...rest }: ButtonProps) {
  // loading NO usa disabled: deshabilitar el botón enfocado tira el foco
  // a <body> (la persona con teclado/lector pierde su lugar a media
  // reserva o al guardar en el panel). Patrón aria-disabled: sigue
  // enfocable y anunciado como deshabilitado+ocupado, y el click se
  // bloquea aquí (preventDefault también frena el submit implícito de
  // un type="submit", que el navegador despacha como click en este
  // botón), así no hay doble envío.
  // El mismo hueco existía al pasar disabled a true estando enfocado
  // (p. ej. «Guardar horarios»: al terminar, busy y dirty caen juntos y
  // el botón enfocado se deshabilitaba, perdiendo el foco). Si se
  // deshabilita con el foco dentro, se retiene como aria-disabled hasta
  // que el foco salga; recién ahí va el atributo real y sale del Tab.
  // Un botón que nace disabled no entra al Tab, como siempre.
  const [enfocado, setEnfocado] = useState(false);
  const [retenerFoco, setRetenerFoco] = useState(false);
  const [disabledPrevio, setDisabledPrevio] = useState(disabled);
  if (disabled !== disabledPrevio) {
    setDisabledPrevio(disabled);
    setRetenerFoco(!!disabled && enfocado);
  }
  const bloqueado = !!loading || (!!disabled && retenerFoco);
  // {...rest} primero: si el caller pasa aria-disabled/aria-busy propios
  // no deben pisar el estado loading/bloqueado que anuncia este botón.
  return <button {...rest} type={type}
    className={cx(btnBase, btnVar[variant], btnSize[size],
      loading ? 'cursor-wait opacity-50'
        : bloqueado ? 'cursor-not-allowed opacity-50'
        // Microinteracción sutil solo en estado accionable: lift de 1px e
        // icono +5% en hover, presión al 98% en active; todo motion-safe.
        : 'cursor-pointer motion-safe:hover:-translate-y-px motion-safe:hover:[&>svg]:scale-105 motion-safe:active:translate-y-0 motion-safe:active:scale-[.98]', className)}
    disabled={disabled && !retenerFoco} aria-disabled={bloqueado || undefined} aria-busy={loading || undefined}
    onFocus={(e) => { setEnfocado(true); onFocus?.(e); }}
    onBlur={(e) => { setEnfocado(false); setRetenerFoco(false); onBlur?.(e); }}
    onClick={bloqueado ? (e) => { e.preventDefault(); e.stopPropagation(); } : onClick}>
    {/* aria-busy no siempre se anuncia y la etiqueta suele quedar igual
        («Guardar»): el sufijo sr-only deja el estado en el nombre
        accesible («Guardar (cargando)») para quien vuelve al botón. */}
    {loading && <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />}{children}{loading && <span className="sr-only"> (cargando)</span>}</button>;
}

// ---------- Card ----------
export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cx('rounded-3xl border border-[#ecdcd6] bg-white/85 shadow-[0_10px_40px_-18px_rgba(183,110,121,.35)] backdrop-blur dark:border-white/10 dark:bg-white/[.06] dark:shadow-none', className)} {...rest}>{children}</div>;
}
export const CardHeader = ({ className, children }: React.HTMLAttributes<HTMLDivElement>) => <div className={cx('px-6 pt-6 pb-2', className)}>{children}</div>;
export const CardTitle = ({ className, children }: React.HTMLAttributes<HTMLHeadingElement>) => <h3 className={cx('font-serif text-xl text-ink dark:text-white', className)}>{children}</h3>;
export const CardContent = ({ className, children }: React.HTMLAttributes<HTMLDivElement>) => <div className={cx('px-6 pb-6', className)}>{children}</div>;

// ---------- Input / Textarea / Select / Label ----------
// Sin outline-none: el foco visible lo da la regla global :focus-visible
// (index.css); el ring queda como halo. text-base = 16px, iOS no zoomea.
// Borde en reposo ≥3:1 (WCAG 1.4.11, el borde es lo que identifica el
// campo vacío sobre tarjeta blanca): antes #e5d3cc = 1.45:1 sobre blanco
// y white/15 en oscuro ≈1.6:1. Claro: mezcla 50/50 de primary-strong
// (≥4.5:1 contra blanco por construcción) con un topo cálido #a67c72
// (3.65:1 contra blanco); la luminancia de la mezcla queda entre la de
// ambos, así que el borde garantiza ≥3.65:1 contra blanco con cualquier
// paleta del tenant y se tiñe con ella (fallback #a66d6e: 4.17:1 sobre
// blanco, 4.03:1 sobre #fffaf7, 3.33:1 sobre blush). Oscuro: white/40
// ≈3.5:1 contra el fondo del campo y 3.7–3.8:1 contra tarjeta/fondo.
// Foco: borde primary-strong (fallback #8a4b58, el mismo del outline
// global; en oscuro #e0aeb6 ≈7:1 contra el fondo del campo, porque el
// -strong pensado para fondo claro ahí no contrastaría) + halo primary
// al 15% decorativo junto al outline global.
// Placeholder ink/70: ink/60 sobre blanco era 4.18:1 (<4.5 AA texto);
// ink/70 ≈5.6:1 (oscuro white/60 ≈5.9:1). aria-invalid pinta el borde
// rojo (red-600 4.83:1 sobre blanco, red-400 ≈4.9:1 en oscuro) sin
// depender solo del FieldError, también con foco en oscuro.
const fieldCls = 'min-h-12 w-full rounded-2xl border border-[color-mix(in_srgb,var(--site-primary-strong,#a55e6a)_50%,#a67c72)] bg-white px-4 py-3 text-base text-ink placeholder:text-ink/70 motion-safe:transition focus:border-[var(--site-primary-strong,#8a4b58)] focus:ring-4 focus:ring-[color-mix(in_srgb,var(--site-primary,#b76e79)_15%,transparent)] aria-[invalid=true]:border-red-600 aria-[invalid=true]:focus:border-red-700 disabled:cursor-not-allowed disabled:bg-black/[.04] dark:border-white/40 dark:bg-white/[.07] dark:text-white dark:placeholder:text-white/60 dark:focus:border-[#e0aeb6] dark:aria-[invalid=true]:border-red-400 dark:aria-[invalid=true]:focus:border-red-300 dark:disabled:bg-white/[.04]';
export const Label = ({ className, children, ...rest }: React.LabelHTMLAttributes<HTMLLabelElement>) =>
  <label className={cx('mb-1.5 block text-sm font-medium text-ink/80 dark:text-white/80', className)} {...rest}>{children}</label>;
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...rest }, ref) => <input ref={ref} className={cx(fieldCls, className)} {...rest} />);
Input.displayName = 'Input';
export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...rest }, ref) => <textarea ref={ref} className={cx(fieldCls, 'min-h-24 resize-y', className)} {...rest} />);
Textarea.displayName = 'Textarea';
// Chevron en .select-chevron (index.css): como clase arbitraria
// bg-[url("data:...;...")] Tailwind no la generaba (el ; corta el
// candidato) y el Select quedaba sin flecha pese a appearance-none.
export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, ...rest }, ref) => <select ref={ref} className={cx(fieldCls, 'appearance-none pr-10 select-chevron bg-no-repeat bg-[right_1rem_center] cursor-pointer', className)} {...rest}>{children}</select>);
Select.displayName = 'Select';
export function FieldError({ children }: { children?: React.ReactNode }) {
  return children ? <p role="alert" className="mt-1.5 text-sm text-red-700 dark:text-red-300">{children}</p> : null;
}

// ---------- Badge ----------
type BadgeTone = 'rose' | 'gold' | 'beige' | 'green' | 'red' | 'gray' | 'lila';
const badgeTone: Record<BadgeTone, string> = {
  rose: 'bg-blush text-[#8a4b58] dark:bg-rose-dust/25 dark:text-rose-100',
  gold: 'bg-[#f3e7cf] text-[#7a5c22] dark:bg-gold-soft/25 dark:text-amber-100',
  beige: 'bg-beige text-ink/70 dark:bg-white/10 dark:text-white/75',
  green: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200',
  red: 'bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-200',
  gray: 'bg-black/[.06] text-ink/70 dark:bg-white/10 dark:text-white/70',
  lila: 'bg-[#ece1f6] text-[#6d4c8f] ring-1 ring-[#9b7ebd]/30 dark:bg-[#9b7ebd]/25 dark:text-purple-100',
};
export function Badge({ tone = 'rose', className, children }: { tone?: BadgeTone; className?: string; children: React.ReactNode }) {
  return <span className={cx('inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold tracking-wide', badgeTone[tone], className)}>{children}</span>;
}

// ---------- Spinner / EmptyState ----------
export function Spinner({ label = 'Cargando…', className }: { label?: string; className?: string }) {
  return <div className={cx('flex flex-col items-center justify-center gap-3 py-14 text-ink/65 dark:text-white/65', className)} role="status">
    <Loader2 className="size-8 motion-safe:animate-spin text-[#a55e6a]" aria-hidden /><p className="text-sm">{label}</p></div>;
}
export function EmptyState({ title, description, action, icon }: { title: string; description?: string; action?: React.ReactNode; icon?: React.ReactNode }) {
  return <div className="flex flex-col items-center justify-center gap-2 rounded-3xl border border-dashed border-rose-dust/30 bg-blush/30 px-6 py-12 text-center dark:border-white/15 dark:bg-white/[.04]">
    <span className="mb-1 grid size-12 place-items-center rounded-full bg-white text-[#a55e6a] shadow-sm dark:bg-white/10">{icon ?? <Inbox className="size-6" aria-hidden />}</span>
    <p className="font-serif text-lg text-ink dark:text-white">{title}</p>
    {description && <p className="max-w-sm text-sm text-ink/65 dark:text-white/65">{description}</p>}
    {action && <div className="mt-3">{action}</div>}
  </div>;
}

// ---------- Modal ----------
// Pila de modales abiertos: hoy ninguna vista apila dos, pero la
// primitiva no debe romperse si una lo hace. Solo el de arriba responde
// a Escape/Tab y contiene el foco (antes Escape cerraba todos de golpe
// y cada trampa peleaba por el Tab); el overflow del body se bloquea
// con conteo (antes cerrar el de abajo lo desbloqueaba con el de arriba
// aún abierto).
const pilaModales: symbol[] = [];
let overflowPrevio: string | null = null;

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title?: string; children: React.ReactNode; wide?: boolean }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const idRef = useRef<symbol | null>(null);
  if (idRef.current === null) idRef.current = Symbol('modal');
  // onClose suele ser arrow inline: si fuera dependencia del efecto, cada
  // re-render del padre (p. ej. teclear en un input del modal) re-ejecutaría
  // el efecto y robaría el foco. Ref + dependencia solo en `open`.
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });
  useEffect(() => {
    if (!open) return;
    const id = idRef.current as symbol;
    const panel = panelRef.current;
    const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    pilaModales.push(id);
    const esSuperior = () => pilaModales[pilaModales.length - 1] === id;
    // Foco inicial al panel (anuncia el título vía aria-labelledby) y no al
    // primer input: en móvil eso abriría el teclado de golpe.
    panel?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (!esSuperior()) return;
      // stopPropagation: el drawer del admin también escucha Escape en
      // document; sin esto un Escape cerraba modal y drawer a la vez.
      // isComposing: Escape durante composición IME (p. ej. acentos en
      // algunos teclados) cancela la composición, no debe cerrar el modal.
      // preventDefault: sin él, Escape además ejecutaba su acción nativa
      // en el control enfocado (p. ej. limpiar un input type=search) a la
      // vez que cerraba el modal.
      if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onCloseRef.current(); return; }
      if (e.key !== 'Tab' || !panel) return;
      // Trampa de foco (aria-modal lo promete): Tab cicla dentro del panel.
      // Fuera: ocultos (display/visibility, p. ej. acordeón cerrado) y lo
      // que viva en un aria-hidden, que el lector no anuncia pero el Tab
      // sí alcanzaría. :not(:disabled) y no :not([disabled]): un control
      // dentro de <fieldset disabled> no lleva el atributo pero tampoco
      // entra al Tab. summary/contenteditable también son paradas reales.
      const candidatos = [...panel.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[contenteditable]:not([contenteditable="false"]),[tabindex]:not([tabindex="-1"])')]
        .filter(el => el.getClientRects().length > 0
          && !el.closest('[aria-hidden="true"]')
          // Un control deshabilitado con tabindex explícito entraba por el
          // selector [tabindex] aunque el Tab real nunca cae en él (mismo
          // hueco que el de radios de abajo, en el extremo de la trampa);
          // [inert] tampoco recibe foco aunque se vea.
          && !el.matches(':disabled')
          && !el.closest('[inert]')
          && getComputedStyle(el).visibility !== 'hidden');
      // De un grupo de radios solo uno entra al Tab (el marcado, o el
      // primero si ninguno lo está): si el primero/último de la lista
      // fuera un radio no marcado, el Tab real nunca caería en él y la
      // trampa no interceptaría el extremo, escapando el foco del panel.
      const items = candidatos.filter(el => {
        if (!(el instanceof HTMLInputElement) || el.type !== 'radio' || !el.name) return true;
        const grupo = candidatos.filter((o): o is HTMLInputElement =>
          o instanceof HTMLInputElement && o.type === 'radio' && o.name === el.name && o.form === el.form);
        return el === (grupo.find(o => o.checked) ?? grupo[0]);
      });
      if (!items.length) { e.preventDefault(); panel.focus({ preventScroll: true }); return; }
      const first = items[0], last = items[items.length - 1];
      // Foco fuera del panel (click en texto no enfocable lo manda a
      // <body>): sin esto el siguiente Tab escapaba al skip-link/header
      // pese al aria-modal. Se reingresa por el extremo que toca.
      if (!panel.contains(document.activeElement)) {
        e.preventDefault(); (e.shiftKey ? last : first).focus(); return;
      }
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panel)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    // Contención: si el foco cae fuera del panel superior (el botón
    // enfocado se desmonta al cambiar de paso en la reserva, un lector
    // activa el skip-link, foco programático externo), vuelve al panel
    // en vez de quedar en <body> detrás del aria-modal.
    const onFocusIn = (e: FocusEvent) => {
      if (!esSuperior() || !panel) return;
      if (e.target instanceof Node && !panel.contains(e.target)) {
        panel.focus({ preventScroll: true });
      }
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocusIn, true);
    if (pilaModales.length === 1) {
      overflowPrevio = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocusIn, true);
      const i = pilaModales.indexOf(id);
      if (i >= 0) pilaModales.splice(i, 1);
      if (pilaModales.length === 0 && overflowPrevio !== null) {
        document.body.style.overflow = overflowPrevio;
        overflowPrevio = null;
      }
      // Restaurar el foco a quien abrió (si sigue en el DOM y fuera del
      // panel). Si queda otro diálogo abierto, solo se restaura dentro
      // de él; si quien abrió quedó fuera de ese diálogo, el foco va a
      // su panel, nunca detrás de un aria-modal vigente. Si no hay a
      // quién volver (apertura automática por enlace directo
      // ?reservar=1, o el botón que abrió ya no existe), el foco quedaba
      // en <body> y el siguiente Tab reiniciaba desde el skip-link:
      // mejor el landmark principal de la ruta.
      // Excluir el propio diálogo: en el doble efecto de StrictMode
      // (dev) la limpieza corre con este modal aún montado y contarlo
      // como «restante» rompería la restauración al opener.
      const propio = panel?.closest('[role="dialog"]');
      // Si al cerrar el foco ya está fuera de este diálogo y no cayó a
      // <body>, alguien lo movió a propósito (la vista enfoca su aviso de
      // éxito, otra ruta enfoca su título): restaurar aquí se lo robaba.
      // Solo se restaura cuando el foco quedó dentro del diálogo que
      // cierra o se perdió en <body> (Escape, backdrop, botón interno).
      const activo = document.activeElement;
      const focoPerdido = !activo || activo === document.body
        || (!!propio && activo instanceof Node && propio.contains(activo));
      if (!focoPerdido) return;
      const dialogoRestante = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')]
        .find(d => d !== propio) ?? null;
      // Quien abrió puede seguir en el DOM pero ya no ser enfocable:
      // quedó oculto (menú móvil que se cerró al abrir, aviso PWA
      // escondido tras el modal), deshabilitado o en un aria-hidden.
      // focus() ahí no hace nada y el foco caía a <body>; mejor el
      // respaldo de abajo (diálogo restante o landmark principal).
      const prevRestaurable = !!prevFocus && prevFocus !== document.body && prevFocus.isConnected
        && prevFocus.getClientRects().length > 0
        && getComputedStyle(prevFocus).visibility !== 'hidden'
        && !prevFocus.closest('[aria-hidden="true"]')
        // :disabled cubre también el fieldset disabled ancestro, que la
        // propiedad .disabled del control no refleja.
        && !prevFocus.matches(':disabled');
      if (prevRestaurable && prevFocus && !panel?.contains(prevFocus)
        && (!dialogoRestante || dialogoRestante.contains(prevFocus))) {
        prevFocus.focus({ preventScroll: true });
      } else if (dialogoRestante) {
        // El diálogo restante es el propio panel (data-modal-panel en el
        // mismo elemento con role=dialog); si es el drawer del admin
        // (sin ese atributo), su primer enfocable.
        (dialogoRestante.hasAttribute('data-modal-panel') ? dialogoRestante
          : dialogoRestante.querySelector<HTMLElement>('button:not(:disabled),a[href]'))
          ?.focus({ preventScroll: true });
      } else {
        document.getElementById('contenido')?.focus({ preventScroll: true });
      }
    };
  }, [open]);
  if (!open) return null;
  // role=dialog/aria-modal van en el PANEL (abajo), no en este envoltorio:
  // el foco inicial cae en el panel y, si el diálogo era el ancestro, el
  // lector recibía el foco en un div sin rol ni nombre y no anunciaba el
  // título al abrir. El backdrop queda fuera del diálogo (decorativo).
  // Sin title (o title="") el diálogo quedaba sin nombre accesible: fallback.
  return <div className="fixed inset-0 z-[80] flex items-end justify-center p-0 sm:items-center sm:p-6">
    <div aria-hidden className="absolute inset-0 bg-[#2b2320]/55 backdrop-blur-sm motion-safe:animate-[fadeIn_.2s_ease]" onClick={onClose} />
    {/* Safe-areas en los 4 lados: hoja inferior a sangre con viewport-fit=cover
        (notch arriba en hoja alta, gestos abajo, landscape a los lados).
        En sm: también con max(): el sm:p-8 anterior borraba el safe-area en
        landscape/tablet con notch. focus-visible:outline-none solo para el
        foco programático inicial del panel (tabIndex -1, no es interactivo);
        los controles internos conservan el outline global. */}
    <div ref={panelRef} data-modal-panel tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={title ? titleId : undefined} aria-label={title ? undefined : 'Ventana'} className={cx('relative max-h-[94dvh] w-full overflow-y-auto overscroll-contain rounded-t-[28px] bg-[#fffaf7] px-[max(1.25rem,env(safe-area-inset-left),env(safe-area-inset-right))] pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] shadow-2xl motion-safe:animate-[rise_.25s_ease] focus-visible:outline-none sm:rounded-[28px] sm:px-[max(2rem,env(safe-area-inset-left),env(safe-area-inset-right))] sm:pb-[max(2rem,env(safe-area-inset-bottom))] sm:pt-[max(2rem,env(safe-area-inset-top))] dark:bg-[#241d1b] dark:text-white', wide ? 'sm:max-w-2xl' : 'sm:max-w-lg')}>
      <div aria-hidden className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-[#e3d3ee] sm:hidden" />
      <div className="mb-4 flex items-start justify-between gap-4">
        {title ? <h2 id={titleId} className="font-serif text-2xl leading-tight">{title}</h2> : <span />}
        {/* Cierre en colores del sitio: fondo soft (fallback blush) e icono
            primary-strong (fallback #8a4b58 = 5.19:1 sobre blush, ≥4.5:1
            sobre soft por construcción de -strong); mismo foco explícito
            que Button (btnFocus). dark:hover explícito: sin él, hover
            ganaba al dark:bg y dejaba la X blanca sobre fondo claro en
            tema oscuro. */}
        <button type="button" onClick={onClose} aria-label="Cerrar ventana" className={cx('grid size-11 shrink-0 cursor-pointer touch-manipulation select-none place-items-center rounded-full bg-[color-mix(in_srgb,var(--site-soft,#f3e2e0)_70%,transparent)] text-[var(--site-primary-strong,#8a4b58)] [-webkit-tap-highlight-color:transparent] motion-safe:transition-[background-color,color,box-shadow,transform] motion-safe:duration-200 motion-safe:ease-out hover:bg-[var(--site-soft,#f3e2e0)] motion-safe:hover:scale-105 motion-safe:active:scale-95 dark:bg-white/10 dark:text-white dark:hover:bg-white/20 forced-colors:border forced-colors:border-[ButtonText]', btnFocus)}><X className="size-5" aria-hidden /></button>
      </div>
      {children}
    </div>
    <style>{`@keyframes fadeIn{from{opacity:0}}@keyframes rise{from{opacity:0;transform:translateY(16px)}}`}</style>
  </div>;
}

// ---------- Alert ----------
export function Alert({ tone = 'error', children, className }: { tone?: 'error' | 'success' | 'info'; children: React.ReactNode; className?: string }) {
  const cls = tone === 'error' ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200'
    : tone === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200'
    : 'border-gold-soft/40 bg-[#fdf6e7] text-[#6b5320] dark:border-gold-soft/30 dark:bg-gold-soft/10 dark:text-amber-100';
  return <div role={tone === 'error' ? 'alert' : 'status'} className={cx('rounded-2xl border px-4 py-3 text-sm leading-relaxed', cls, className)}>{children}</div>;
}
