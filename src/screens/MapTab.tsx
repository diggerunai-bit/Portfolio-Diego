import { Navigation } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { searchPlaces } from '../lib/api';
import { dayShort } from '../lib/dates';
import { get, ofTrip, put, useLive } from '../lib/db';
import { mapsRoute } from '../lib/links';
import type { Trip } from '../lib/types';
import { Empty, toast } from '../ui/base';

const MapView = lazy(() => import('../ui/MapView'));
/** El hueco del mapa mientras se carga, para que lo de debajo no salte. */
export const MapSpace = () => <div className="map bone" role="status" aria-label="Cargando el mapa" />;

export interface Pin {
  id: string;
  lat: number;
  lon: number;
  label: string;
  title: string;
  detail?: string;
  idea?: boolean;
  photo?: Blob;
  href?: string;
  group?: string;
}

export function MapTab({ trip, beside }: { trip: Trip; /** Junto al plan: solo el mapa, porque la lista ya está al lado. */ beside?: boolean }) {
  const data = useLive(async () => ({ items: await ofTrip('items', trip.id), media: await ofTrip('media', trip.id) }), ['items', 'media'], [trip.id]);
  const [photos, setPhotos] = useState(true);
  const [busy, setBusy] = useState('');
  if (!data) return null;
  const items = data.items.sort((a, b) => `${a.date ?? '9'}${a.time ?? '99'}`.localeCompare(`${b.date ?? '9'}${b.time ?? '99'}`));
  const placed = items.filter((i) => i.lat !== undefined && i.lon !== undefined);
  const lost = items.filter((i) => i.lat === undefined && i.kind !== 'vuelo' && (i.place || i.kind !== 'otro'));
  const geo = data.media.filter((m) => m.lat !== undefined && m.lon !== undefined);
  const pins: Pin[] = [
    ...placed.map((i, n): Pin => ({
      id: i.id, lat: i.lat!, lon: i.lon!, label: String(n + 1), title: i.title, idea: i.status === 'idea', group: i.date,
      detail: [i.date && dayShort(i.date), i.time, i.place !== i.title && i.place].filter(Boolean).join(' · '),
    })),
    ...(photos ? geo : []).map((m): Pin => ({ id: m.id, lat: m.lat!, lon: m.lon!, label: '', title: m.caption || (m.type === 'video' ? 'Vídeo' : 'Foto'), detail: dayShort(m.takenAt.slice(0, 10)), photo: m.thumb })),
  ];
  const locate = async () => {
    let ok = 0;
    const near = trip.lat !== undefined && trip.lon !== undefined ? { lat: trip.lat, lon: trip.lon } : undefined;
    for (const [n, i] of lost.entries()) {
      setBusy(`Buscando ${n + 1} de ${lost.length}…`);
      try {
        const [p] = await searchPlaces(`${i.place || i.title}, ${trip.destination}`, near);
        if (p) {
          // La búsqueda tarda: se mira cómo está ahora, por si se ha cambiado o borrado entretanto.
          const cur = await get('items', i.id);
          if (cur) await put('items', { ...cur, lat: p.lat, lon: p.lon, place: cur.place || p.name });
          ok++;
        }
      } catch {
        toast('No hay conexión con el buscador de sitios');
        break;
      }
    }
    setBusy('');
    if (ok < lost.length) toast(`Situadas ${ok} de ${lost.length}. El resto, a mano desde el plan.`);
  };
  return (
    <>
      <Suspense fallback={<MapSpace />}>
        <MapView pins={pins} center={trip.lat !== undefined && trip.lon !== undefined ? { lat: trip.lat, lon: trip.lon } : undefined} lines />
      </Suspense>
      {(lost.length > 0 || geo.length > 0) && <div className="row-btns" style={{ marginTop: 14 }}>
        {lost.length > 0 && (
          <button type="button" className="btn" disabled={!!busy} onClick={() => void locate()}>
            {busy || (lost.length === 1 ? 'Situar 1 sitio del plan' : `Situar ${lost.length} sitios del plan`)}
          </button>
        )}
        {geo.length > 0 && (
          <button type="button" className="btn" aria-pressed={photos} onClick={() => setPhotos(!photos)}>
            {photos ? 'Ocultar fotos' : 'Ver fotos'}
          </button>
        )}
      </div>}
      {!beside && placed.length === 0 && geo.length === 0 && (
        <Empty emoji="📍" title="Nada en el mapa todavía">
          <p>Aparecerán los sitios del plan que tengan lugar y las fotos hechas con la ubicación activada.</p>
        </Empty>
      )}
      {!beside && placed.length > 0 && (
        <div className="rows cards" style={{ marginTop: 16 }}>
          {placed.map((i, n) => (
            <a key={i.id} className="row" href={mapsRoute(i.lat!, i.lon!)} target="_blank" rel="noopener noreferrer" aria-label={`Cómo llegar a ${i.title}`}>
              <span className={`stop num${i.status === 'idea' ? ' idea' : ''}`}>{n + 1}</span>
              <span className="what">
                <b>{i.title}</b>
                <small>{[i.date && dayShort(i.date), i.time, i.place !== i.title && i.place].filter(Boolean).join(' · ')}</small>
              </span>
              <Navigation size={17} />
            </a>
          ))}
        </div>
      )}
    </>
  );
}
