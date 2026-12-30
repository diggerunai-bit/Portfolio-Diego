import { Check, ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Presence, useLeaving } from './motion';

/* Menús que salen del botón que los abre, con submenús dentro del mismo cuadro. */

export interface Action {
  label: string;
  icon?: LucideIcon | ReactNode;
  /** Aclaración debajo, o el valor actual a la derecha si hay submenú. */
  hint?: string;
  bad?: boolean;
  off?: boolean;
  /** Marcado, cuando el menú sirve para elegir. */
  on?: boolean;
  run?: () => void;
  href?: string;
  /** Pide un archivo. El menú se cierra cuando ya se ha elegido, no antes. */
  file?: { accept: string; multiple?: boolean; run: (files: File[]) => void };
  items?: Entry[];
}
/** `'-'` separa grupos. Lo que sea falso no se pinta: así cada menú enseña solo lo que se puede hacer. */
export type Entry = Action | '-' | false | null | undefined;

const clean = (items: Entry[]) => {
  const list = items.filter((x): x is Action | '-' => !!x);
  return list.filter((x, i) => x !== '-' || (i > 0 && i < list.length - 1 && list[i - 1] !== '-'));
};

export function MenuButton({ label, title, items, className = 'icon-btn', children }: { label: string; /** Encabezado del menú. */ title?: string; items: Entry[] | (() => Entry[]); className?: string; children: ReactNode }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<DOMRect>();
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={className}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={!!open}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen(ref.current!.getBoundingClientRect());
        }}
      >
        {children}
      </button>
      <Presence>{open && <Pop at={open} label={title ?? label} heading={title} items={typeof items === 'function' ? items() : items} onClose={() => setOpen(undefined)} />}</Presence>
    </>
  );
}

const GAP = 6;
const EDGE = 10;
function Pop({ at, label, heading, items, onClose }: { at: DOMRect; label: string; heading?: string; items: Entry[]; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const leaving = useLeaving();
  // El camino de submenús abiertos. Se guardan por nombre para que el contenido esté siempre al día.
  const [path, setPath] = useState<string[]>([]);
  const [dir, setDir] = useState('');
  const id = useId();
  let list = items;
  let up: Action | undefined;
  for (const p of path) {
    up = list.find((x): x is Action => !!x && x !== '-' && x.label === p);
    list = up?.items ?? [];
  }

  useLayoutEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  useLayoutEffect(() => {
    const d = ref.current!;
    const b = box.current!;
    const panel = b.lastElementChild as HTMLElement;
    const { clientWidth: W, clientHeight: H } = document.documentElement;
    // Debajo del botón si cabe; si no, encima; y si no cabe en ninguno de los dos, se corre lo justo para verse entero.
    const notch = parseFloat(getComputedStyle(d).getPropertyValue('--safe-t')) || 0;
    const [under, over] = [H - at.bottom - GAP - EDGE, at.top - GAP - EDGE - notch];
    const h = Math.min(panel.offsetHeight, H - 2 * EDGE - notch);
    b.style.height = `${h}px`;
    const below = under >= h || (over < h && under >= over);
    const right = at.left + at.width / 2 > W / 2;
    const w = d.offsetWidth;
    const x = Math.max(EDGE, Math.min(right ? at.right - w : at.left, W - w - EDGE));
    d.style.left = `${x}px`;
    d.style.top = below ? `${Math.min(at.bottom + GAP, H - EDGE - h)}px` : 'auto';
    d.style.bottom = below ? 'auto' : `${Math.min(H - at.top + GAP, H - EDGE - notch - h)}px`;
    d.style.transformOrigin = `${at.left + at.width / 2 - x}px ${below ? '-6px' : 'calc(100% + 6px)'}`;
  }, [at, path, list.length]);
  // El foco va al elegido o al primero, sin pintar el aro si se ha abierto con el dedo.
  useEffect(() => {
    const all = box.current!.lastElementChild!.querySelectorAll<HTMLElement>('[role^=menuitem]');
    ([...all].find((x) => x.getAttribute('aria-checked') === 'true') ?? all[0])?.focus({ preventScroll: true });
  }, [path]);

  const enter = (label: string) => (setDir('dentro'), setPath([...path, label]));
  const leave = () => (setDir('fuera'), setPath(path.slice(0, -1)));
  const close = () => !leaving && onClose();
  const act = (a: Action) => {
    if (a.items) return enter(a.label);
    close();
    a.run?.();
  };
  // Cuelga de la página y no del botón: así no hereda los estilos de la tarjeta o la barra donde está.
  return createPortal(
    <dialog
      ref={ref}
      className={`pop${leaving ? ' leaving' : ''}`}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        if (path.length) leave();
        else close();
      }}
      onClick={(e) => {
        // Está dentro de tarjetas y filas que también se tocan: aquí no llega nada de eso.
        e.stopPropagation();
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => {
        const all = [...box.current!.lastElementChild!.querySelectorAll<HTMLElement>('[role^=menuitem]')];
        const i = all.indexOf(document.activeElement as HTMLElement);
        const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
        if (e.key === 'ArrowLeft' && path.length) leave();
        else if (e.key === 'ArrowRight' && document.activeElement?.getAttribute('aria-haspopup')) (document.activeElement as HTMLElement).click();
        if (to === undefined) return;
        e.preventDefault();
        all[(to + all.length) % all.length]?.focus();
      }}
    >
      <div className="pop-box" ref={box}>
        <div key={path.join('/')} className="pop-panel" data-dir={dir || undefined} role="menu" aria-labelledby={id}>
          {path.length ? (
            <button type="button" className="pop-up" onClick={leave} aria-label={`Volver de ${up?.label}`}>
              <ChevronLeft size={18} aria-hidden />
              <b id={id}>{up?.label}</b>
            </button>
          ) : (
            <span id={id} className={heading ? 'pop-head' : 'sr'}>
              {heading ?? label}
            </span>
          )}
          {clean(list).map((a, i) => (a === '-' ? <hr key={i} /> : <Entry key={a.label} a={a} act={act} close={close} />))}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}

function Entry({ a, act, close }: { a: Action; act: (a: Action) => void; close: () => void }) {
  const I = a.icon as LucideIcon | undefined;
  const icon = I && (typeof I === 'function' || (typeof I === 'object' && 'render' in I) ? <I size={19} strokeWidth={1.9} aria-hidden /> : (I as ReactNode));
  const body = (
    <>
      {icon && <span className="pop-icon">{icon}</span>}
      <span className="pop-text">
        {a.label}
        {a.hint && !a.items && <small>{a.hint}</small>}
      </span>
      {a.items && (
        <span className="pop-more">
          {a.hint}
          <ChevronRight size={17} aria-hidden />
        </span>
      )}
      {a.on && <Check size={18} className="pop-check" aria-hidden />}
    </>
  );
  const cls = a.bad ? 'bad' : undefined;
  if (a.file)
    return (
      <label className={cls} role="menuitem" tabIndex={-1}>
        {body}
        <input
          type="file"
          accept={a.file.accept}
          multiple={a.file.multiple}
          className="sr"
          tabIndex={-1}
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            close();
            if (files.length) a.file!.run(files);
          }}
        />
      </label>
    );
  if (a.href)
    return (
      <a className={cls} role="menuitem" tabIndex={-1} href={a.href} onClick={close} {...(a.href.startsWith('#') ? {} : { target: '_blank', rel: 'noopener noreferrer' })}>
        {body}
      </a>
    );
  return (
    <button
      type="button"
      className={cls}
      disabled={a.off}
      tabIndex={-1}
      {...(a.on === undefined ? { role: 'menuitem' } : { role: 'menuitemradio', 'aria-checked': a.on })}
      aria-haspopup={a.items ? 'menu' : undefined}
      onClick={() => act(a)}
    >
      {body}
    </button>
  );
}
