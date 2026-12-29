import { Images, Luggage, MessageCircle, Search, Settings as Gear } from 'lucide-react';
import { useEffect, useLayoutEffect, useState } from 'react';
import { AGENTS } from './lib/agents';
import { useSettings } from './lib/db';
import type { AgentId, Settings } from './lib/types';
import { dropOldVideos } from './lib/videos';
import { Agents, ChatScreen } from './screens/Agents';
import { Explore } from './screens/Explore';
import { Memories } from './screens/Memories';
import { SettingsScreen } from './screens/Settings';
import { TripScreen } from './screens/Trip';
import { Trips } from './screens/Trips';
import { Welcome } from './screens/Welcome';
import { Toasts, useRoute } from './ui/base';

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
    const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
  }, [s, dark]);
}

const NAV = [
  ['', 'Viajes', Luggage], ['buscar', 'Buscar', Search], ['asistentes', 'Asistentes', MessageCircle], ['recuerdos', 'Recuerdos', Images], ['ajustes', 'Ajustes', Gear],
] as const;

export function App() {
  const settings = useSettings();
  useEffect(() => void dropOldVideos(), []);
  const { parts, query } = useRoute();
  useTheme(settings);
  const [a = '', b, c] = parts;
  const page = `${a}/${b ?? ''}`;
  useEffect(() => {
    scrollTo(0, 0);
  }, [page]);
  if (!settings) return null;
  if (!settings.ready)
    return (
      <>
        <Welcome settings={settings} />
        <Toasts />
      </>
    );

  const agentId = a === 'asistentes' ? AGENTS.find((x) => x.id === b)?.id : undefined;
  if (agentId || (a === 'chat' && b))
    return (
      <>
        <ChatScreen key={b} id={agentId ? undefined : b} agentId={agentId as AgentId | undefined} tripId={query.get('viaje') ?? undefined} />
        <Toasts />
      </>
    );
  const tab = a === 'viaje' ? '' : a;
  return (
    <div className="app">
      {a === 'viaje' && b ? <TripScreen id={b} tab={c} />
      : a === 'buscar' ? <Explore query={query} />
      : a === 'asistentes' ? <Agents query={query} />
      : a === 'recuerdos' ? <Memories />
      : a === 'ajustes' ? <SettingsScreen query={query} />
      : <Trips />}
      <nav className="tabbar" aria-label="Principal">
        {NAV.map(([path, label, Icon]) => (
          <a key={path} href={`#/${path}`} aria-current={tab === path ? 'page' : undefined}>
            <Icon size={22} strokeWidth={tab === path ? 2.2 : 1.8} aria-hidden /> {label}
          </a>
        ))}
      </nav>
      <Toasts />
    </div>
  );
}
