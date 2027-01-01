import { Images, Luggage, MessageCircle, Search, Settings as Gear } from 'lucide-react';
import { useEffect, useLayoutEffect, useState, type CSSProperties } from 'react';
import { AGENTS } from './lib/agents';
import { useSettings } from './lib/db';
import { shell, useWide } from './lib/device';
import type { Settings } from './lib/types';
import { dropOldVideos } from './lib/videos';
import { Agents, ChatScreen } from './screens/Agents';
import { Explore } from './screens/Explore';
import { Memories } from './screens/Memories';
import { SettingsScreen } from './screens/Settings';
import { TripScreen } from './screens/Trip';
import { Trips } from './screens/Trips';
import { Welcome } from './screens/Welcome';
import { Toasts } from './ui/base';
import { useRoute, type Route } from './ui/nav';
import { Safety } from './ui/Safety';
import { SideTop, SideTrips, useShortcuts } from './ui/Side';

function useTheme(s?: Settings) {
  const [dark, setDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const m = matchMedia('(prefers-color-scheme: dark)');
    const on = () => setDark(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  useLayoutEffect(() => {
    if (!s) return;
    const root = document.documentElement;
    root.dataset.style = s.style;
    root.dataset.theme = s.style === 'salidas' || s.theme === 'dark' || (s.theme === 'auto' && dark) ? 'dark' : 'light';
    shell?.theme(root.dataset.theme === 'dark');
    const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
  }, [s, dark]);
}

const NAV = [
  ['', 'Viajes', Luggage], ['buscar', 'Buscar', Search], ['asistentes', 'Asistentes', MessageCircle], ['recuerdos', 'Recuerdos', Images], ['ajustes', 'Ajustes', Gear],
] as const;

/** Lo que cambia de una pantalla a otra. */
function Screen({ parts: [a = '', b, c], query }: Route) {
  const agentId = a === 'asistentes' ? AGENTS.find((x) => x.id === b)?.id : undefined;
  if (agentId || (a === 'chat' && b)) return <ChatScreen id={agentId ? undefined : b} agentId={agentId} tripId={query.get('viaje') ?? undefined} />;
  if (a === 'viaje' && b) return <TripScreen key={b} id={b} tab={c} />;
  if (a === 'buscar') return <Explore query={query} />;
  if (a === 'asistentes') return <Agents page={b} query={query} />;
  if (a === 'recuerdos') return <Memories page={b} />;
  if (a === 'ajustes') return <SettingsScreen page={b} query={query} />;
  return <Trips query={query} />;
}

export function App() {
  const settings = useSettings();
  useEffect(() => void dropOldVideos(), []);
  const route = useRoute();
  useTheme(settings);
  useShortcuts();
  const wide = useWide();
  if (!settings) return null;
  const [a = '', b] = route.parts;
  const chat = (a === 'chat' && !!b) || (a === 'asistentes' && AGENTS.some((x) => x.id === b));
  const tab = chat ? 'asistentes' : NAV.find(([path]) => path === a)?.[0] ?? '';
  const n = NAV.findIndex(([path]) => path === tab);
  return (
    <>
      {!settings.ready ? (
        <Welcome settings={settings} />
      ) : (
        <div className="app" data-route={tab || 'viajes'} data-chat={chat || undefined}>
          <Safety place={route.parts.join('/')}>
            <Screen {...route} />
          </Safety>
          {(!chat || wide) && (
            <nav className="tabbar" aria-label="Principal" style={{ '--i': Math.max(n, 0) } as CSSProperties}>
              <SideTop />
              {NAV.map(([path, label, Icon]) => (
                <a
                  key={path}
                  href={`#/${path}`}
                  aria-current={tab === path ? 'page' : undefined}
                  onClick={(e) => {
                    // Tocar la pestaña en la que ya se está sube al principio, como en el resto de apps del móvil.
                    if (tab !== path || b) return;
                    e.preventDefault();
                    scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                >
                  <Icon size={22} strokeWidth={tab === path ? 2.2 : 1.8} aria-hidden /> {label}
                </a>
              ))}
              <SideTrips current={a === 'viaje' ? b : undefined} />
            </nav>
          )}
        </div>
      )}
      <Toasts />
    </>
  );
}
