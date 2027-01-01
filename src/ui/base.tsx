import {
  ArrowLeft, BedDouble, Check as CheckIcon, ChevronDown, CircleDashed, Minus, MoreHorizontal, Plane, Plus, Ticket, TrainFront, UtensilsCrossed, X, type LucideIcon,
} from 'lucide-react';
import {
  lazy, Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type InputHTMLAttributes, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { applyUpdate, laterUpdate, useUpdate } from './update';
import { searchCities, type Place } from '../lib/api';
import { airport, cityName, searchAirports, type Airport } from '../lib/airports';
import { isWide } from '../lib/device';
import { parseNumber } from '../lib/budget';
import { useStoredUrl } from '../lib/media';
import type { Kind, Trip } from '../lib/types';
import { MenuButton, type Entry } from './menu';
import { calm, OUT, Pic, useLeaving, useThumb } from './motion';

import { back, go } from './nav';

export { go, back };
export { MenuButton, type Entry } from './menu';
export { Fold, Pic, Presence, Slide, useGrow } from './motion';

/* ---------- Iconos por tipo ---------- */

export const KIND_ICON: Record<Kind, LucideIcon> = {
  vuelo: Plane, alojamiento: BedDouble, transporte: TrainFront, comida: UtensilsCrossed, actividad: Ticket, otro: CircleDashed,
};
export function KindIcon({ kind, size = 18 }: { kind: Kind; size?: number }) {
  const I = KIND_ICON[kind];
  return (
    <span className="kind" data-kind={kind} aria-hidden>
      <I size={size} strokeWidth={1.9} />
    </span>
  );
}

/* ---------- Hoja inferior ---------- */

let sheets = 0;
/** Hoja que sube desde abajo. Se cierra con la cruz, tocando fuera, con «atrás» o arrastrando la cabecera hacia abajo. */
export function Sheet({ title, onClose, children, footer, menu }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; menu?: Entry[] }) {
  const ref = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const leaving = useLeaving();
  const id = useId();
  useLayoutEffect(() => {
    const d = ref.current!;
    d.showModal();
    sheets++;
    document.documentElement.classList.add('locked');
    return () => {
      // Al cerrarla, el foco vuelve al botón que la abrió.
      d.close();
      if (!--sheets) document.documentElement.classList.remove('locked');
    };
  }, []);
  const close = () => !leaving && onClose();
  const drag = useRef<{ y: number; at: number; dy: number; v: number }>(undefined);
  const drop = (cancel: boolean) => {
    const g = drag.current;
    drag.current = undefined;
    if (!g) return;
    if (!cancel && (g.dy > 110 || (g.dy > 24 && g.v > 0.5))) return close();
    const b = body.current!;
    b.style.transition = calm() ? '' : `transform ${OUT}ms var(--ease)`;
    b.style.transform = '';
  };
  return createPortal(
    <dialog
      ref={ref}
      className={`sheet${leaving ? ' leaving' : ''}`}
      aria-labelledby={id}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        close();
      }}
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <div className="sheet-body" ref={body}>
        <header
          className="sheet-head"
          onPointerDown={(e) => {
            // Lo que se toca en el menú de la cabecera también llega aquí, aunque no esté dentro de ella.
            const on = e.target as HTMLElement;
            if (!e.isPrimary || !e.currentTarget.contains(on) || on.closest('button, a') || isWide()) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { y: e.clientY, at: e.timeStamp, dy: 0, v: 0 };
            body.current!.style.transition = '';
          }}
          onPointerMove={(e) => {
            const g = drag.current;
            if (!g) return;
            const dy = Math.max(0, e.clientY - g.y);
            g.v = (dy - g.dy) / Math.max(1, e.timeStamp - g.at);
            g.dy = dy;
            g.at = e.timeStamp;
            body.current!.style.transform = `translateY(${dy}px)`;
          }}
          onPointerUp={() => drop(false)}
          onPointerCancel={() => drop(true)}
        >
          <h2 id={id}>{title}</h2>
          {!!menu?.length && (
            <MenuButton label={`Opciones de ${title}`} items={menu} className="icon-btn round">
              <MoreHorizontal size={19} />
            </MenuButton>
          )}
          <button type="button" className="icon-btn round" onClick={close} aria-label="Cerrar">
            <X size={18} strokeWidth={2.2} />
          </button>
        </header>
        <div className="sheet-scroll">{children}</div>
        {footer && <footer className="sheet-foot">{footer}</footer>}
      </div>
    </dialog>,
    document.body,
  );
}

/** Aviso de un formulario. Se pone a la vista solo: puede estar más abajo de lo que se ve. */
export function Oops({ text }: { text?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (text) ref.current?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
  }, [text]);
  if (!text) return null;
  return (
    <p className="failed" role="alert" ref={ref}>
      {text}
    </p>
  );
}

/** Para los botones de guardar: dos toques seguidos no guardan dos veces. */
export function useOnce<A extends unknown[]>(fn: (...a: A) => Promise<unknown>) {
  const busy = useRef(false);
  return (...a: A) => {
    if (busy.current) return;
    busy.current = true;
    void fn(...a).finally(() => (busy.current = false));
  };
}

export function Confirm({ title, text, action, onYes, onClose }: { title: string; text: string; action: string; onYes: () => void; onClose: () => void }) {
  return (
    <Sheet
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn danger"
            onClick={() => {
              onYes();
              onClose();
            }}
          >
            {action}
          </button>
        </>
      }
    >
      <p>{text}</p>
    </Sheet>
  );
}

/* ---------- Página interior ---------- */

/** Pantalla que cuelga de otra: flecha de vuelta, título y, si hace falta, su menú. */
export function Page({ title, up, menu, children }: { title: string; /** A dónde se vuelve. */ up: string; menu?: ReactNode; children: ReactNode }) {
  return (
    <main className="screen page">
      <header className="page-head">
        <button type="button" className="icon-btn" onClick={() => back(up)} aria-label="Volver">
          <ArrowLeft size={21} />
        </button>
        <h1>{title}</h1>
        {menu}
      </header>
      {children}
    </main>
  );
}

/* ---------- Avisos ---------- */

type Toast = { id: number; text: string; action?: { label: string; run: () => void }; out?: boolean };
let show: ((t: Omit<Toast, 'id'>) => void) | undefined;
export const toast = (text: string, action?: Toast['action']) => show?.({ text, action });
export function Toasts() {
  const [t, set] = useState<Toast>();
  const box = useRef<HTMLDivElement>(null);
  const fresh = useUpdate();
  useEffect(() => {
    let n = 0;
    show = (x) => set({ ...x, id: ++n });
    return () => {
      show = undefined;
    };
  }, []);
  const hide = () => set((x) => x && { ...x, out: true });
  useEffect(() => {
    if (!t) return;
    const k = t.out ? setTimeout(() => set(undefined), OUT) : setTimeout(hide, t.action ? 7000 : 3500);
    return () => clearTimeout(k);
  }, [t]);
  // Por encima de cualquier hoja abierta: si no, el aviso quedaría tapado por ella.
  const any = !!t || fresh;
  useLayoutEffect(() => {
    const b = box.current!;
    if (!b.showPopover) return;
    if (b.matches(':popover-open')) b.hidePopover();
    if (any) b.showPopover();
  }, [any, t?.id]);
  return (
    <div className="toasts" role="status" ref={box} popover="manual">
      {fresh && (
        <div className="toast">
          <span>Hay una versión nueva</span>
          <button type="button" onClick={applyUpdate}>
            Actualizar
          </button>
          <button type="button" className="shut" onClick={laterUpdate} aria-label="Ahora no">
            <X size={18} />
          </button>
        </div>
      )}
      {t && (
        <div className={`toast${t.out ? ' leaving' : ''}`} key={t.id}>
          <span>{t.text}</span>
          {t.action && (
            <button
              type="button"
              onClick={() => {
                t.action!.run();
                hide();
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- Formularios ---------- */

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: ReactNode }[]; onChange: (v: T) => void }) {
  const ref = useThumb<HTMLDivElement>('[aria-checked=true]', value);
  return (
    <div className="seg" role="radiogroup" aria-label={label} ref={ref}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={o.id === value} onClick={() => o.id !== value && onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
/** Submenú de un apartado: la misma pieza que `Seg`, pero cada opción es una pantalla. */
export function SubNav({ label, value, options }: { label: string; value: string; options: { id: string; label: ReactNode; href: string; onClick?: () => void }[] }) {
  const ref = useThumb<HTMLElement>('[aria-current]', value);
  return (
    <nav className="seg subnav" aria-label={label} ref={ref}>
      {options.map((o) => (
        <a
          key={o.id}
          href={o.href}
          aria-current={o.id === value ? 'page' : undefined}
          onClick={(e) => {
            // Cambiar de vista no llena el historial: «atrás» sale de la pantalla, no recorre el submenú.
            e.preventDefault();
            if (o.onClick) o.onClick();
            else go(o.href.slice(1), true);
          }}
        >
          {o.label}
        </a>
      ))}
    </nav>
  );
}

/** Cantidad con botones de menos y más. También se puede escribir. */
export function Stepper({ label, value, min = 1, max = 99, onChange }: { label: string; value: number; min?: number; max?: number; onChange: (n: number) => void }) {
  const id = useId();
  const [text, setText] = useState<string>();
  const to = (n: number) => onChange(Math.min(max, Math.max(min, Math.round(n))));
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <span className="count">
        <button type="button" className="icon-btn" aria-label={`${label}: uno menos`} disabled={value <= min} onClick={() => to(value - 1)}>
          <Minus size={18} />
        </button>
        <input
          id={id}
          inputMode="numeric"
          value={text ?? String(value)}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const raw = e.target.value.replace(/\D/g, '').slice(0, 3);
            setText(raw);
            if (+raw >= min) to(+raw);
          }}
          onBlur={() => setText(undefined)}
        />
        <button type="button" className="icon-btn" aria-label={`${label}: uno más`} disabled={value >= max} onClick={() => to(value + 1)}>
          <Plus size={18} />
        </button>
      </span>
    </div>
  );
}

/** Número con coma o punto decimal, cómodo en el teclado del móvil. */
export function NumberInput({ value, onChange, ...rest }: { value?: number; onChange: (v?: number) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [text, set] = useState(value === undefined ? '' : String(value).replace('.', ','));
  const last = useRef(value);
  useEffect(() => {
    if (value !== last.current) {
      last.current = value;
      set(value === undefined ? '' : String(value).replace('.', ','));
    }
  }, [value]);
  return (
    <input
      {...rest}
      inputMode="decimal"
      value={text}
      onChange={(e) => {
        const raw = e.target.value.replace(/[^\d.,]/g, '');
        set(raw);
        last.current = parseNumber(raw);
        onChange(last.current);
      }}
    />
  );
}
function Suggest<T>({ text, setText, find, render, pick, onLeave, ...rest }: {
  text: string;
  setText: (s: string) => void;
  find: (s: string) => Promise<T[]>;
  render: (t: T) => [string, string];
  pick: (t: T) => void;
  /** Se ha salido del campo sin elegir nada de la lista. */
  onLeave?: () => void;
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'list'>) {
  const [list, set] = useState<T[]>([]);
  const [typing, setTyping] = useState(false);
  const [cur, setCur] = useState(-1);
  const id = useId();
  const leave = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(leave.current), []);
  useEffect(() => {
    if (!typing || text.trim().length < 2) return set([]);
    let alive = true;
    const k = setTimeout(() => void find(text).then((r) => alive && (set(r), setCur(-1)), () => undefined), 250);
    return () => {
      alive = false;
      clearTimeout(k);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, typing]);
  const open = typing && list.length > 0;
  const choose = (t: T) => {
    pick(t);
    setTyping(false);
  };
  return (
    <span className="suggest">
      <input
        {...rest}
        value={text}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls={id}
        aria-activedescendant={open && cur >= 0 ? `${id}${cur}` : undefined}
        onChange={(e) => {
          setTyping(true);
          setText(e.target.value);
        }}
        onKeyDown={(e) => {
          if (!open) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setCur((cur + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length);
          } else if (e.key === 'Enter') {
            // «Intro» en el teclado del móvil elige lo primero de la lista.
            e.preventDefault();
            choose(list[Math.max(cur, 0)]!);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setTyping(false);
          }
        }}
        onBlur={() => {
          leave.current = setTimeout(() => {
            setTyping(false);
            if (typing) onLeave?.();
          }, 200);
        }}
        onFocus={() => clearTimeout(leave.current)}
      />
      {open && (
        <span className="suggest-list" id={id} role="listbox">
          {list.map((t, i) => {
            const [a, b] = render(t);
            return (
              <button key={i} id={`${id}${i}`} type="button" role="option" aria-selected={i === cur} onPointerDown={(e) => e.preventDefault()} onClick={() => choose(t)}>
                <b>{a}</b>
                <small>{b}</small>
              </button>
            );
          })}
        </span>
      )}
    </span>
  );
}

export function CityInput({ value, onChange, ...rest }: { value: string; onChange: (text: string, place?: Place) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return (
    <Suggest
      {...rest}
      text={value}
      setText={(s) => onChange(s)}
      find={searchCities}
      render={(p: Place) => [p.name, p.detail]}
      pick={(p) => onChange(p.name, p)}
    />
  );
}

export function AirportInput({ code, onChange, ...rest }: { code?: string; onChange: (a?: Airport) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [text, set] = useState('');
  // Enseña siempre el aeropuerto que vale de verdad: lo que se quede a medio escribir no cuenta.
  const right = () => void airport(code).then((a) => set(a ? `${cityName(a)} (${a.code})` : ''));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(right, [code]);
  return (
    <Suggest
      placeholder="Ciudad"
      {...rest}
      text={text}
      setText={(s) => {
        set(s);
        if (!s) onChange(undefined);
      }}
      find={searchAirports}
      render={(a: Airport) => [`${cityName(a)} (${a.code})`, a.name]}
      pick={(a) => {
        set(`${cityName(a)} (${a.code})`);
        onChange(a);
      }}
      onLeave={right}
    />
  );
}

export function TripPicker({ trips, value, onChange, none = 'Sin viaje' }: { trips: Trip[]; value?: string; onChange: (id?: string) => void; none?: string }) {
  const cur = trips.find((t) => t.id === value);
  return (
    <MenuButton
      label={`Viaje: ${cur?.title ?? none}`}
      title="¿Para qué viaje?"
      className="pill"
      items={[
        ...trips.map((t): Entry => ({ label: t.title, icon: <span>{t.emoji}</span>, on: t.id === cur?.id, run: () => onChange(t.id) })),
        '-',
        { label: none, on: !cur, run: () => onChange(undefined) },
      ]}
    >
      <span className="pill-text">{cur ? `${cur.emoji} ${cur.title}` : none}</span>
      <ChevronDown size={16} aria-hidden />
    </MenuButton>
  );
}

/* ---------- Varios ---------- */

export function Empty({ emoji, title, children }: { emoji: string; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <span aria-hidden>{emoji}</span>
      <h3>{title}</h3>
      {children}
    </div>
  );
}

/** Silueta de lo que está por llegar, o el motivo por el que no llega. */
export function Loading({ error, retry, what, like = 'filas' }: { error?: string; retry?: () => void; what: string; like?: 'filas' | 'tiempo' | 'texto' }) {
  if (!error)
    return (
      <div className={`bones ${like}`} role="status">
        <span className="sr">Cargando {what}…</span>
        {Array.from({ length: { filas: 4, tiempo: 6, texto: 5 }[like] }, (_, i) => (
          <i key={i} aria-hidden />
        ))}
      </div>
    );
  return (
    <p className="muted loading">
      No he podido cargar {what}: {error.charAt(0).toLowerCase() + error.slice(1)}.{' '}
      {retry && (
        <button type="button" className="link" onClick={retry}>
          Reintentar
        </button>
      )}
    </p>
  );
}

export function Tick({ on, onChange, label }: { on: boolean; onChange: () => void; label: string }) {
  return (
    <button type="button" className="tick" role="checkbox" aria-checked={on} aria-label={label} onClick={onChange}>
      <CheckIcon size={14} strokeWidth={3} aria-hidden />
    </button>
  );
}

const Text = lazy(() => import('./md'));
/** Texto con formato. El lector pesa, así que solo se carga cuando hace falta. */
export const Md = ({ children }: { children: string }) => (
  <Suspense fallback={<Loading what="el texto" like="texto" />}>
    <Text>{children}</Text>
  </Suspense>
);

/* ---------- Portadas ---------- */

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};
const TONES = [
  ['#f0e8fe', '#b193ee'], ['#e6dafc', '#9a75e6'], ['#f6e9fc', '#c794e2'], ['#f1e6fb', '#b48ddb'], ['#e0d2fb', '#8a60e0'], ['#f7f3fe', '#bfa8ee'],
];

/** Portada de reserva: curvas de nivel de un mapa inventado, siempre el mismo para cada viaje. */
function Contours({ seed }: { seed: string }) {
  const { d, tone } = useMemo(() => {
    let h = hash(seed);
    const rnd = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 2 ** 32;
    const t = TONES[hash(seed) % TONES.length]!;
    const peaks = [
      { x: 90 + rnd() * 80, y: 50 + rnd() * 60 },
      { x: 270 + rnd() * 90, y: 110 + rnd() * 60 },
    ].map((p) => ({ ...p, a: rnd() * 6, b: rnd() * 6, c: rnd() * 6 }));
    let path = '';
    for (const p of peaks)
      for (let k = 1; k <= 13; k++) {
        const r = k * 13;
        for (let i = 0; i <= 60; i++) {
          const a = (i / 60) * Math.PI * 2;
          const q = r * (1 + 0.24 * Math.sin(2 * a + p.a + k * 0.07) + 0.13 * Math.sin(3 * a + p.b - k * 0.09) + 0.05 * Math.sin(5 * a + p.c));
          path += `${i ? 'L' : 'M'}${(p.x + q * Math.cos(a) * 1.25).toFixed(1)} ${(p.y + q * Math.sin(a)).toFixed(1)}`;
        }
      }
    return { d: path, tone: t };
  }, [seed]);
  return (
    <svg className="contours" viewBox="0 0 400 220" preserveAspectRatio="xMidYMid slice" aria-hidden style={{ '--tone': tone[0], '--tone-ink': tone[1] } as CSSProperties}>
      <rect width="400" height="220" />
      <path d={d} />
    </svg>
  );
}

export function Cover({ trip }: { trip: Trip }) {
  const url = useStoredUrl(trip.cover);
  return (
    <div className="cover">
      <Contours seed={trip.id} />
      <Pic src={url} />
    </div>
  );
}
