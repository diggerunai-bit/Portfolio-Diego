import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { settled } from '../lib/db';

/* Navegación por la almohadilla de la dirección, con transición entre pantallas y vuelta al mismo punto de la página. */

export interface Route {
  parts: string[];
  query: URLSearchParams;
}
/** Una dirección mal escrita no debe dejar la app en blanco. */
const plain = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
const read = (): Route => {
  const [path, query] = (location.hash.slice(1) || '/').split('?');
  return { parts: path!.split('/').filter(Boolean).map(plain), query: new URLSearchParams(query) };
};

let route = read();
const subs = new Set<() => void>();
export const useRoute = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => route);

/* El historial lleva la cuenta de cuántas pantallas hay detrás, para saber si se avanza o se vuelve. */
const mark = () => (history.state as { i?: number } | null)?.i;
if (mark() === undefined) history.replaceState({ i: 0 }, '');
let at = mark()!;
const trail: string[] = [];
trail[at] = location.hash;
history.scrollRestoration = 'manual';

/** Submenús que cambian lo de dentro de una pestaña sin salir de ella. */
const views = ['recuerdos/mapa', 'asistentes/conversaciones'];
const screen = (r: Route) => {
  const path = `${r.parts[0] ?? ''}/${r.parts[1] ?? ''}`;
  return views.includes(path) ? `${r.parts[0]}/` : path;
};
const depth = (r: Route) => (screen(r).endsWith('/') ? 0 : 1);
/** Dónde se quedó cada pantalla al salir de ella. */
const places = new Map<string, number>();

type Move = 'no' | 'dentro' | 'fuera' | 'lado';
/** De qué pestaña cuelga cada pantalla interior. */
const parent = (r: Route) => ({ viaje: '', chat: 'asistentes' })[r.parts[0] ?? ''] ?? r.parts[0] ?? '';
function moveOf(a: Route, b: Route, back: boolean): Move {
  if (screen(a) === screen(b)) return 'no';
  // Al mandar la primera pregunta la conversación estrena dirección, pero es la misma pantalla.
  if (a.parts[0] === 'asistentes' && depth(a) && b.parts[0] === 'chat') return 'no';
  const [x, y] = [depth(a), depth(b)];
  if (back) return x || y ? 'fuera' : 'lado';
  // Un enlace que lleva a una pestaña con algo ya puesto es un paso adelante, no un cambio de pestaña.
  if (y || [...b.query].length) return 'dentro';
  return x && parent(a) === (b.parts[0] ?? '') ? 'fuera' : 'lado';
}

const calm = matchMedia('(prefers-reduced-motion: reduce)');
type Doc = Document & { startViewTransition?: (f: () => Promise<void>) => { finished: Promise<void>; ready: Promise<void>; updateCallbackDone: Promise<void> } };

/** La portada de un viaje crece desde su tarjeta, y vuelve a ella. */
const COVER = 'portada-viaje';
function lend(el: Element | null | undefined, names: HTMLElement[]) {
  if (!(el instanceof HTMLElement) || document.documentElement.dataset.style !== 'portada') return;
  const r = el.getBoundingClientRect();
  if (r.bottom < 60 || r.top > innerHeight) return;
  el.style.viewTransitionName = COVER;
  names.push(el);
}
/** `still`: solo si al abrirlo se va a ver la portada. Un viaje en curso se abre por el día de hoy, más abajo. */
function cardOf(r: Route, still = false) {
  const a = document.querySelector(`.trip-card${still ? ':not([data-now])' : ''} a[href="#/viaje/${CSS.escape(r.parts[1] ?? '')}"]`);
  // En la tarjeta grande el título va sobre la foto: viajan juntos.
  return a?.closest('.first') ? a : a?.querySelector('.pic');
}

function change(back: boolean, quiet = false) {
  const from = route;
  const next = read();
  const move = moveOf(from, next, back);
  const same = screen(from) === screen(next);
  if (!same) places.set(screen(from), scrollY);
  const paint = () =>
    flushSync(() => {
      route = next;
      subs.forEach((f) => f());
    });
  if (same) return paint();
  // Se entra siempre por arriba; al volver, y al cambiar de pestaña, por donde se iba.
  const y = move === 'dentro' ? 0 : (places.get(screen(next)) ?? 0);
  const show = async () => {
    paint();
    if (move !== 'no') scrollTo(0, 0);
    await settled();
    // Las portadas se esperan un instante para que no aparezcan de golpe a mitad del movimiento.
    const pics = [...document.querySelectorAll<HTMLImageElement>('.cover img')].slice(0, 3).map((i) => i.decode().catch(() => undefined));
    if (pics.length) await Promise.race([Promise.all(pics), new Promise((r) => setTimeout(r, 150))]);
    if (y && move !== 'no') scrollTo(0, y);
  };
  const root = document.documentElement;
  const d = document as Doc;
  root.dataset.move = move;
  if (move === 'no' || quiet || calm.matches || !d.startViewTransition || document.hidden) return void show();
  const names: HTMLElement[] = [];
  const free = () => names.splice(0).forEach((el) => (el.style.viewTransitionName = ''));
  const cover = !document.querySelector('.sheet[open]') && [from, next].some((r) => r.parts[0] === 'viaje') && [from, next].some((r) => !r.parts.length);
  if (cover) lend(move === 'dentro' ? cardOf(next, true) : document.querySelector('.trip-head .pic'), names);
  // Si se cierra una hoja a la vez, baja y descubre la pantalla nueva: con ese movimiento basta.
  const sheet = document.querySelector<HTMLElement>('.sheet[open] .sheet-body');
  if (sheet) {
    sheet.style.viewTransitionName = 'hoja';
    names.push(sheet);
  }
  root.toggleAttribute('data-hoja', !!sheet);
  const t = d.startViewTransition(async () => {
    const shared = cover && names.length > 0;
    free();
    await show();
    if (shared) lend(move === 'dentro' ? document.querySelector('.trip-head .pic') : cardOf(from), names);
    root.toggleAttribute('data-portada', names.length > 0);
  });
  t.ready.catch(() => undefined);
  t.updateCallbackDone.catch(() => undefined);
  t.finished.catch(() => undefined).finally(free);
}

let swiped = false;
// Si el móvil ya ha animado el gesto de volver, no se anima otra vez.
addEventListener('popstate', (e) => {
  swiped = !!(e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition;
});
addEventListener('hashchange', () => {
  const i = mark();
  const back = i !== undefined && i < at;
  if (i === undefined) history.replaceState({ i: at + 1 }, '');
  at = mark()!;
  trail[at] = location.hash;
  change(back, swiped);
  swiped = false;
});

export function go(path: string, replace = false) {
  if (!replace) return void (location.hash = path);
  if (location.hash === `#${path}`) return;
  history.replaceState({ i: at }, '', `#${path}`);
  trail[at] = location.hash;
  change(false);
}
/** Vuelve a la pantalla anterior si era esa; si no, va a ella sin dejar rastro, para no andar en círculos. */
export function back(path: string) {
  const prev = trail[at - 1];
  if (prev !== undefined && (prev || '#/').split('?')[0] === `#${path}`) history.back();
  else {
    const from = at;
    history.replaceState({ i: from }, '', `#${path}`);
    trail[at] = location.hash;
    change(true);
  }
}
