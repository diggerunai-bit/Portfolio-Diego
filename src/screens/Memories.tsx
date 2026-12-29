import { useState } from 'react';
import { phase, rangeLabel } from '../lib/dates';
import { all, useLive } from '../lib/db';
import type { Media } from '../lib/types';
import { Empty } from '../ui/base';
import { MapView, type Pin } from './MapTab';
import { Shot, Viewer } from './Photos';
import { sortTrips } from './Trips';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function Memories() {
  const data = useLive(async () => ({ trips: await all('trips'), media: await all('media') }), ['trips', 'media'], []);
  const [open, setOpen] = useState<{ list: Media[]; id: string }>();
  if (!data) return null;
  const trips = data.trips.sort(sortTrips).reverse();
  const been = trips.filter((t) => ['pasado', 'encurso'].includes(phase(t.start, t.end)));
  const pins: Pin[] = trips
    .filter((t) => t.lat !== undefined && t.lon !== undefined)
    .map((t) => ({ id: t.id, lat: t.lat!, lon: t.lon!, label: t.emoji, title: t.title, detail: rangeLabel(t.start, t.end), idea: !been.includes(t), href: `#/viaje/${t.id}` }));
  const photos = data.media.filter((m) => m.type === 'foto').length;
  return (
    <main className="screen">
      <header className="screen-head">
        <h1>Recuerdos</h1>
      </header>
      {pins.length > 0 && <MapView pins={pins} zoom={4} />}
      {data.trips.length > 0 && (
        <p className="muted" style={{ marginTop: 12 }}>
          {[plural(been.length, 'viaje', 'viajes'), plural(photos, 'foto', 'fotos'), plural(data.media.length - photos, 'vídeo', 'vídeos')].join(' · ')}
        </p>
      )}
      {data.media.length === 0 && (
        <Empty emoji="🎞️" title="Aquí vivirán tus recuerdos">
          <p>Abre un viaje y añade fotos o vídeos en su apartado Fotos. Aparecerán aquí todos juntos.</p>
        </Empty>
      )}
      {trips.map((t) => {
        const list = data.media.filter((m) => m.tripId === t.id).sort((a, b) => a.takenAt.localeCompare(b.takenAt));
        if (!list.length) return null;
        return (
          <section key={t.id} className="section">
            <div className="section-head">
              <h2>
                {t.emoji} {t.title}
              </h2>
              <a className="link small" href={`#/viaje/${t.id}/fotos`}>
                Ver todo
              </a>
            </div>
            <div className={`grid${list.length >= 3 ? ' lead' : ''}`}>
              {list.slice(0, 6).map((m) => (
                <Shot key={m.id} m={m} onOpen={() => setOpen({ list, id: m.id })} />
              ))}
            </div>
          </section>
        );
      })}
      {open && <Viewer media={open.list.map((m) => data.media.find((x) => x.id === m.id) ?? m).filter((m) => data.media.some((x) => x.id === m.id))} start={open.id} onClose={() => setOpen(undefined)} />}
    </main>
  );
}
