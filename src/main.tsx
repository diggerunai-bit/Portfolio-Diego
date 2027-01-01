import '@fontsource-variable/inter';
import './styles.css';
import './desktop.css';
import { createRoot } from 'react-dom/client';
import { z } from 'zod';
import { App } from './App';
import './ui/install';
import { airports } from './lib/airports';
import { getSettings } from './lib/db';
import { Safety } from './ui/Safety';
import { watchUpdates } from './ui/update';

// La política de seguridad de la página no permite generar código al vuelo.
z.config({ jitless: true });

createRoot(document.getElementById('root')!).render(
  <Safety place="app">
    <App />
  </Safety>,
);

watchUpdates();

/*
 * El mapa, el lector de textos, los aeropuertos y la conexión con Claude se cargan aparte para abrir antes. Se traen en cuanto
 * la app está quieta: si no, al publicarse una versión nueva con la app abierta, los de esta ya no estarían.
 */
const later = (f: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(f, { timeout: 4000 }) : setTimeout(f, 1500));
later(() => {
  const claude = async () => void ((await getSettings()).apiKey && (await import('@anthropic-ai/sdk')));
  for (const load of [() => import('./ui/md'), () => import('./ui/MapView'), airports, claude]) void load().catch(() => undefined);
});
