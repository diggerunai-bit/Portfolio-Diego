import { Plus } from 'lucide-react';
import { useEffect } from 'react';
import { countdown, phase } from '../lib/dates';
import { all, useLive } from '../lib/db';
import { sortTrips } from '../screens/Trips';
import { go } from './nav';

/* Lo que solo sale en pantallas anchas: la parte de arriba y los viajes de la barra lateral, y los atajos de teclado. */

const NEW = '/?nuevo=1';
const TABS = ['/', '/buscar', '/asistentes', '/recuerdos', '/ajustes'];

export function useShortcuts() {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      // Con una ventana abierta no se cambia de pantalla por debajo.
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || document.querySelector('dialog[open]')) return;
      const path = e.key.toLowerCase() === 'n' ? NEW : TABS[+e.key - 1];
      if (!path) return;
      e.preventDefault();
      go(path);
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);
}

export const SideTop = () => (
  <div className="side-top">
    <span className="side-brand">
      <img src="./favicon.svg" alt="" width={26} height={26} /> Bitácora
    </span>
    <button type="button" className="btn primary" title="Ctrl + N" onClick={() => go(NEW)}>
      <Plus size={18} /> Nuevo viaje
    </button>
  </div>
);

export function SideTrips({ current }: { current?: string }) {
  const trips = useLive(() => all('trips'), ['trips'], []);
  if (!trips?.length) return null;
  const old = (t: (typeof trips)[number]) => (phase(t.start, t.end) === 'pasado' ? 1 : 0);
  const list = [...trips].sort((a, b) => old(a) - old(b) || (old(a) ? sortTrips(b, a) : sortTrips(a, b)));
  return (
    <div className="side-trips">
      <span className="side-label">Tus viajes</span>
      {list.map((t) => (
        <button key={t.id} type="button" aria-current={t.id === current ? 'page' : undefined} onClick={() => t.id !== current && go(`/viaje/${t.id}`)}>
          <span aria-hidden>{t.emoji}</span>
          <span className="side-name">
            <b>{t.title}</b>
            <small>{countdown(t.start, t.end)}</small>
          </span>
        </button>
      ))}
    </div>
  );
}
