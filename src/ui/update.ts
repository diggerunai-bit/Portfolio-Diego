import { useSyncExternalStore } from 'react';

import { DESKTOP } from '../lib/device';

declare const __BUILT__: string;
/** Cuándo se publicó la versión que se está usando. */
export const BUILT = new Date(__BUILT__);

/** Recién abierta y sin tocar nada, se puede recargar sin perder nada. */
const FRESH = 20_000;
const EVERY = 60_000;

let ready = false;
let last = 0;
const subs = new Set<() => void>();
const set = (x: boolean) => {
  ready = x;
  subs.forEach((f) => f());
};
/** Si hay una versión nueva descargada y falta recargar. No caduca: sigue ahí hasta que se usa o se cierra. */
export const useUpdate = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => ready);
export const applyUpdate = () => location.reload();
export const laterUpdate = () => set(false);

/** Pregunta si hay versión nueva. Si la hay, se descarga y se activa sola; aquí solo se espera a que termine. */
export async function checkUpdate(): Promise<'nueva' | 'igual' | 'fallo'> {
  last = Date.now();
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return 'fallo';
    await reg.update();
    const next = reg.installing ?? reg.waiting;
    if (!next) return ready ? 'nueva' : 'igual';
    return await new Promise((ok) => {
      const see = () => (next.state === 'activated' ? ok('nueva') : next.state === 'redundant' && ok('fallo'));
      next.addEventListener('statechange', see);
      see();
    });
  } catch {
    return 'fallo';
  }
}

/** En el móvil la app casi nunca arranca de cero: se mira también cada vez que se vuelve a ella. */
export function watchUpdates() {
  if (DESKTOP || !import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  // Sin una versión anterior al mando, el primer cambio es la propia instalación.
  let had = !!sw.controller;
  let touched = false;
  for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => (touched = true), { capture: true, once: true });
  sw.addEventListener('controllerchange', () => {
    if (had && !touched && performance.now() < FRESH) applyUpdate();
    else if (had) set(true);
    had = true;
  });
  // Falta un trozo de esta versión: ya hay otra publicada.
  addEventListener('vite:preloadError', () => sw.controller && set(true));
  const look = () => {
    if (document.visibilityState === 'visible' && Date.now() - last > EVERY) void checkUpdate();
  };
  const begin = () =>
    void sw.register('./sw.js', { scope: './', updateViaCache: 'none' }).then(() => {
      look();
      document.addEventListener('visibilitychange', look);
      addEventListener('online', look);
      setInterval(look, 30 * EVERY);
    }, () => {});
  if (document.readyState === 'complete') begin();
  else addEventListener('load', begin, { once: true });
}
