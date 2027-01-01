import { ChevronRight } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { phase, rangeLabel } from '../lib/dates';
import { all, useLive } from '../lib/db';
import { Empty, Presence, SubNav } from '../ui/base';
import { useSide } from '../ui/motion';
import { MapSpace, type Pin } from './MapTab';
import { Shot, Viewer } from './Photos';
import { sortTrips } from './Trips';

const MapView = lazy(() => import('../ui/MapView'));
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function Memories({ page }: { page?: string }) {
  const data = useLive(async () => ({ trips: await all('trips'), media: await all('media') }), ['trips', 'media'], []);
  const [open, setOpen] = useState<{ trip: string; id: string }>();
  const view = page === 'mapa' ? 'mapa' : 'albumes';
  const side = useSide(view === 'mapa' ? 1 : 0);
  if (!data) return null;
  const trips = [...data.trips].sort(sortTrips).reverse();
  const now = trips.filter((t) => phase(t.start, t.end) === 'encurso').length;
  const been = trips.filter((t) => ['pasado', 'encurso'].includes(phase(t.start, t.end)));
  const pins: Pin[] = trips
    .filter((t) => t.lat !== undefined && t.lon !== undefined)
    .map((t) => ({ id: t.id, lat: t.lat!, lon: t.lon!, label: t.emoji, title: t.title, detail: rangeLabel(t.start, t.end), idea: !been.includes(t), href: `#/viaje/${t.id}` }));
  const photos = data.media.filter((m) => m.type === 'foto').length;
  const of = (id: string) => data.media.filter((m) => m.tripId === id).sort((a, b) => a.takenAt.localeCompare(b.takenAt));
  const opened = open && of(open.trip);
  return (
    <main className="screen">
      <header className="screen-head">
        <h1>Recuerdos</h1>
      </header>
      <SubNav
        label="Recuerdos"
        value={view}
        options={[{ id: 'albumes', label: 'Álbumes', href: '#/recuerdos' }, { id: 'mapa', label: 'Mapa', href: '#/recuerdos/mapa' }]}
      />
      {data.trips.length > 0 && (
        <p className="muted small" style={{ margin: '14px 2px 0' }}>
          {[(been.length > now || !now) && plural(been.length - now, 'viaje hecho', 'viajes hechos'), now > 0 && `${now} en curso`, photos > 0 && plural(photos, 'foto', 'fotos'), data.media.length > photos && plural(data.media.length - photos, 'vídeo', 'vídeos')].filter(Boolean).join(' · ')}
        </p>
      )}
      <div key={view} className="tab-in" data-dir={side}>
        {view === 'mapa' &&
          (pins.length > 0 ? (
            <>
              <div style={{ marginTop: 14 }}>
                <Suspense fallback={<MapSpace />}>
                  <MapView pins={pins} zoom={4} />
                </Suspense>
              </div>
              <div className="rows cards" style={{ marginTop: 16 }}>
                {trips.map((t) => (
                  <a key={t.id} className="row" href={`#/viaje/${t.id}`}>
                    <span className="emoji">{t.emoji}</span>
                    <span className="what">
                      <b>{t.title}</b>
                      <small>{rangeLabel(t.start, t.end)}</small>
                    </span>
                    <ChevronRight size={18} />
                  </a>
                ))}
              </div>
            </>
          ) : (
            <Empty emoji="🗺️" title="Tu mapa está por estrenar">
              <p>Cada viaje que crees aparecerá aquí, en su sitio del mundo.</p>
            </Empty>
          ))}
        {view === 'albumes' && data.media.length === 0 && (
          <Empty emoji="🎞️" title="Aquí vivirán tus recuerdos">
            <p>Abre un viaje y añade fotos o vídeos en su apartado Fotos. Aparecerán aquí todos juntos.</p>
          </Empty>
        )}
        {view === 'albumes' &&
          trips.map((t) => {
            const list = of(t.id);
            if (!list.length) return null;
            return (
              <section key={t.id} className="section">
                <div className="section-head">
                  <h2>
                    {t.emoji} {t.title}
                  </h2>
                  <a className="link small" href={`#/viaje/${t.id}/album`}>
                    {list.length > 6 ? `Ver las ${list.length}` : 'Ver todo'}
                  </a>
                </div>
                <div className={`grid${list.length >= 3 ? ' lead' : ''}`}>
                  {list.slice(0, 6).map((m) => (
                    <Shot key={m.id} m={m} onOpen={() => setOpen({ trip: t.id, id: m.id })} />
                  ))}
                </div>
              </section>
            );
          })}
      </div>
      <Presence>
        {open && !!opened?.length && <Viewer media={opened} start={open.id} trip={trips.find((t) => t.id === open.trip)} onClose={() => setOpen(undefined)} />}
      </Presence>
    </main>
  );
}
