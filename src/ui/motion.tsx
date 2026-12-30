import {
  createContext, isValidElement, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ImgHTMLAttributes, type ReactNode, type RefObject,
} from 'react';
import { ChevronDown } from 'lucide-react';

/* Piezas de movimiento que comparten todas las pantallas. */

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Lo que tarda en irse una hoja o un menú. Igual que en styles.css. */
export const OUT = 220;

/* ---------- Salidas ---------- */

const Leaving = createContext({ leaving: false, gone: () => {} });
/** Dentro de una hoja o un menú: si se está yendo, y a quién avisar cuando termine. */
export function useLeaving() {
  const c = useContext(Leaving);
  const { leaving, gone } = c;
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(gone, calm() ? 0 : OUT);
    return () => clearTimeout(t);
  }, [leaving, gone]);
  return leaving;
}
/** Mantiene en pantalla lo que se quita el tiempo justo para que salga con su animación. */
export function Presence({ children }: { children: ReactNode }) {
  const on = isValidElement(children);
  const box = useRef<{ node: ReactNode; n: number; on: boolean }>({ node: null, n: 0, on: false });
  const [, redo] = useState(0);
  const b = box.current;
  if (on) {
    if (!b.on) b.n++;
    b.node = children;
  }
  b.on = on;
  const gone = useCallback(() => {
    if (box.current.on) return;
    box.current.node = null;
    redo((x) => x + 1);
  }, []);
  if (!b.node) return null;
  return (
    <Leaving.Provider key={b.n} value={{ leaving: !on, gone }}>
      {b.node}
    </Leaving.Provider>
  );
}

/* ---------- Marcador que se desliza ---------- */

/** Pone en `--x` y `--w` dónde está lo elegido dentro de la caja, para que el marcador vaya hasta allí. */
export function useThumb<T extends HTMLElement>(selected: string, value: unknown): RefObject<T | null> {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const box = ref.current!;
    const place = () => {
      const el = box.querySelector<HTMLElement>(selected);
      box.style.setProperty('--w', `${el?.offsetWidth ?? 0}px`);
      box.style.setProperty('--x', `${el?.offsetLeft ?? 0}px`);
    };
    place();
    // La primera vez aparece en su sitio, sin venir desde la esquina.
    const t = box.dataset.ready ? undefined : requestAnimationFrame(() => (box.dataset.ready = '1'));
    const o = new ResizeObserver(place);
    o.observe(box);
    for (const x of box.children) o.observe(x);
    return () => {
      if (t) cancelAnimationFrame(t);
      o.disconnect();
    };
  }, [selected, value]);
  return ref;
}

/** Hacia dónde se mueve lo de dentro al pasar de un apartado a otro. Nada la primera vez: entonces ya se mueve la pantalla entera. */
export function useSide(at: number): 'derecha' | 'izquierda' | undefined {
  const [s, set] = useState<{ at: number; side?: 'derecha' | 'izquierda' }>({ at });
  if (s.at === at) return s.side;
  const side = at > s.at ? 'derecha' : 'izquierda';
  set({ at, side });
  return side;
}

/* ---------- Plegable ---------- */

/** Abre y cierra su contenido con suavidad. Lo que hay dentro no se pinta hasta la primera vez que se abre. */
export function Fold({ title, children, open: initial = false, className = '' }: { title: ReactNode; children: ReactNode; open?: boolean; className?: string }) {
  const [open, setOpen] = useState(initial);
  const [seen, setSeen] = useState(initial);
  return (
    <div className={`fold ${className}`}>
      <button type="button" className="fold-btn" aria-expanded={open} onClick={() => (setSeen(true), setOpen(!open))}>
        <span>{title}</span>
        <ChevronDown size={18} aria-hidden />
      </button>
      <Slide open={open}>{seen && children}</Slide>
    </div>
  );
}
/** La parte que se despliega, para cuando el botón vive en otro sitio. */
export function Slide({ open, children }: { open: boolean; children: ReactNode }) {
  // Un instante cerrado al nacer abierto no hace falta: solo se anima lo que cambia después.
  const [on, set] = useState(open);
  useEffect(() => {
    const t = requestAnimationFrame(() => set(open));
    return () => cancelAnimationFrame(t);
  }, [open]);
  return (
    <div className="slide" data-open={on || undefined} inert={!open}>
      <div>
        <div className="slide-in">{children}</div>
      </div>
    </div>
  );
}

/* ---------- Imágenes ---------- */

/** Imagen que aparece con suavidad al cargar. Si falla, enseña lo que se le diga. */
export function Pic({ src, alt = '', other = null, ...rest }: { src?: string; other?: ReactNode } & ImgHTMLAttributes<HTMLImageElement>) {
  const [bad, setBad] = useState<string>();
  const ref = useRef<HTMLImageElement>(null);
  const [on, setOn] = useState(false);
  // Las que ya estaban cargadas no parpadean.
  useLayoutEffect(() => setOn(!!ref.current?.complete && !!ref.current.naturalWidth), [src]);
  if (!src || bad === src) return <>{other}</>;
  return <img {...rest} ref={ref} src={src} alt={alt} className={`fade${on ? ' on' : ''} ${rest.className ?? ''}`} onLoad={() => setOn(true)} onError={() => setBad(src)} />;
}

/* ---------- Cuadro de texto que crece ---------- */

/** Alto según lo escrito. En los móviles que lo hacen solos no toca nada. */
export function useGrow(value: string): RefObject<HTMLTextAreaElement | null> {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const t = ref.current;
    if (!t || CSS.supports('field-sizing', 'content')) return;
    t.style.height = 'auto';
    t.style.height = `${t.scrollHeight + t.offsetHeight - t.clientHeight}px`;
  }, [value]);
  return ref;
}
