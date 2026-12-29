import {
  BedDouble, Check as CheckIcon, ChevronDown, CircleDashed, Plane, Ticket, TrainFront, UtensilsCrossed, X, type LucideIcon,
} from 'lucide-react';
import {
  useEffect, useId, useMemo, useRef, useState, type CSSProperties, type InputHTMLAttributes, type ReactNode,
} from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { applyUpdate, laterUpdate, useUpdate } from './update';
import { searchCities, type Place } from '../lib/api';
import { airport, searchAirports, type Airport } from '../lib/airports';
import { parseNumber } from '../lib/budget';
import { useStoredUrl } from '../lib/media';
import type { Kind, Trip } from '../lib/types';

/* ---------- Navegación ---------- */

export const go = (path: string, replace = false) => {
  if (replace) location.replace(`#${path}`);
  else location.hash = path;
};
const read = () => {
  const [path, query] = (location.hash.slice(1) || '/').split('?');
  return { parts: path!.split('/').filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(query) };
};
export function useRoute() {
  const [r, set] = useState(read);
  useEffect(() => {
    const on = () => set(read());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return r;
}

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

export function Sheet({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    document.documentElement.classList.add('locked');
    return () => {
      if (document.querySelectorAll('dialog[open]').length <= 1) document.documentElement.classList.remove('locked');
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="sheet-body">
        <header className="sheet-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar">
            <X size={20} />
          </button>
        </header>
        <div className="sheet-scroll">{children}</div>
        {footer && <footer className="sheet-foot">{footer}</footer>}
      </div>
    </dialog>
  );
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

/* ---------- Avisos ---------- */

type Toast = { id: number; text: string; action?: { label: string; run: () => void } };
let show: ((t: Omit<Toast, 'id'>) => void) | undefined;
export const toast = (text: string, action?: Toast['action']) => show?.({ text, action });
export function Toasts() {
  const [t, set] = useState<Toast>();
  const fresh = useUpdate();
  useEffect(() => {
    let n = 0;
    show = (x) => set({ ...x, id: ++n });
    return () => {
      show = undefined;
    };
  }, []);
  useEffect(() => {
    if (!t) return;
    const k = setTimeout(() => set(undefined), t.action ? 7000 : 3500);
    return () => clearTimeout(k);
  }, [t]);
  return (
    <div className="toasts" role="status">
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
        <div className="toast" key={t.id}>
          <span>{t.text}</span>
          {t.action && (
            <button
              type="button"
              onClick={() => {
                t.action!.run();
                set(undefined);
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
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={o.id === value} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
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
function Suggest<T>({ text, setText, find, render, pick, ...rest }: {
  text: string;
  setText: (s: string) => void;
  find: (s: string) => Promise<T[]>;
  render: (t: T) => [string, string];
  pick: (t: T) => void;
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'list'>) {
  const [list, set] = useState<T[]>([]);
  const [typing, setTyping] = useState(false);
  const id = useId();
  useEffect(() => {
    if (!typing || text.trim().length < 2) return set([]);
    let alive = true;
    const k = setTimeout(() => void find(text).then((r) => alive && set(r), () => undefined), 250);
    return () => {
      alive = false;
      clearTimeout(k);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, typing]);
  return (
    <span className="suggest">
      <input
        {...rest}
        value={text}
        autoComplete="off"
        role="combobox"
        aria-expanded={list.length > 0}
        aria-controls={id}
        onChange={(e) => {
          setTyping(true);
          setText(e.target.value);
        }}
        onBlur={() => setTimeout(() => setTyping(false), 200)}
      />
      {typing && list.length > 0 && (
        <span className="suggest-list" id={id} role="listbox">
          {list.map((t, i) => {
            const [a, b] = render(t);
            return (
              <button
                key={i}
                type="button"
                role="option"
                aria-selected={false}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => {
                  pick(t);
                  setTyping(false);
                }}
              >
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
  useEffect(() => {
    if (code) void airport(code).then((a) => a && set(`${a.city} (${a.code})`));
  }, [code]);
  return (
    <Suggest
      placeholder="Ciudad o código"
      {...rest}
      text={text}
      setText={(s) => {
        set(s);
        if (!s) onChange(undefined);
      }}
      find={searchAirports}
      render={(a: Airport) => [`${a.city} (${a.code})`, a.name]}
      pick={(a) => {
        set(`${a.city} (${a.code})`);
        onChange(a);
      }}
    />
  );
}

export function TripPicker({ trips, value, onChange, none = 'Sin viaje' }: { trips: Trip[]; value?: string; onChange: (id?: string) => void; none?: string }) {
  return (
    <span className="picker">
      <select aria-label="Viaje" value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">{none}</option>
        {trips.map((t) => (
          <option key={t.id} value={t.id}>
            {t.emoji} {t.title}
          </option>
        ))}
      </select>
      <ChevronDown size={16} aria-hidden />
    </span>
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

export function Loading({ error, retry, what }: { error?: string; retry?: () => void; what: string }) {
  if (!error) return <p className="muted loading">Cargando {what}…</p>;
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
      {on && <CheckIcon size={14} strokeWidth={3} />}
    </button>
  );
}

export function Md({ children }: { children: string }) {
  return (
    <div className="md">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children: c }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {c}
            </a>
          ),
          table: ({ children: c }) => (
            <div className="table-wrap">
              <table>{c}</table>
            </div>
          ),
          // Las imágenes remotas no se cargan: podrían usarse para sacar datos de la conversación.
          img: ({ alt }) => <em>{alt}</em>,
        }}
      >
        {children}
      </Markdown>
    </div>
  );
}

/* ---------- Portadas ---------- */

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};
const TONES = [
  ['#e3ecf1', '#7d9db0'], ['#e6eee4', '#86a581'], ['#f6e8dc', '#cf9a70'], ['#ece6f2', '#a08dbd'], ['#f7e6e5', '#cf8d88'], ['#f5eed6', '#bfa452'],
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
  const url = useStoredUrl(trip.cover, trip.coverCredit);
  return <div className="cover">{url ? <img src={url} alt="" /> : <Contours seed={trip.id} />}</div>;
}
