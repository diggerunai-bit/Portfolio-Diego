import { useSyncExternalStore } from 'react';

/** La app de Windows sirve sus archivos con su propio protocolo; en la web y en el móvil es https. */
export const DESKTOP = typeof location !== 'undefined' && location.protocol === 'app:';
export const DEVICE = DESKTOP ? 'ordenador' : 'móvil';

/** Lo que ofrece la ventana de Windows. */
interface Shell {
  version: string;
  theme(dark: boolean): void;
}
export const shell = (globalThis as { bitacora?: Shell }).bitacora;

/** Pantalla ancha: barra lateral, mapa junto al plan y ventanas centradas. El mismo ancho que en desktop.css. */
const WIDE = '(min-width: 900px)';
export const isWide = () => matchMedia(WIDE).matches;
export const useWide = () =>
  useSyncExternalStore((f) => {
    const m = matchMedia(WIDE);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, isWide);
