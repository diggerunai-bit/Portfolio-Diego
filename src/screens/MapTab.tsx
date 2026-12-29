import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { useEffect, useRef, useState } from 'react';
import { searchPlaces } from '../lib/api';
import { dayShort } from '../lib/dates';
import { ofTrip, put, useLive } from '../lib/db';
import { mapsRoute } from '../lib/links';
import type { Trip } from '../lib/types';
import { Empty, toast } from '../ui/base';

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

const el = (tag: string, props: Partial<HTMLElement & HTMLAnchorElement>, ...kids: (Node | string)[]) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

export function MapView({ pins, center, lines = false, zoom = 13 }: { pins: Pin[]; center?: { lat: number; lon: number }; lines?: boolean; zoom?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map>(undefined);
  const layer = useRef<L.LayerGroup>(undefined);
  useEffect(() => {
    const m = L.map(box.current!, { zoomControl: true, scrollWheelZoom: false });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
    }).addTo(m);
    m.attributionControl.setPrefix(false);
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    return () => {
      m.remove();
      map.current = undefined;
    };
  }, []);

  const key = pins.map((p) => `${p.id}${p.lat}${p.lon}${p.label}${p.idea}`).join('|');
  useEffect(() => {
    const m = map.current!;
    const g = layer.current!;
    g.clearLayers();
    const urls: string[] = [];
    for (const p of pins) {
      let icon: L.DivIcon;
      if (p.photo) {
        const src = URL.createObjectURL(p.photo);
        urls.push(src);
        const img = Object.assign(document.createElement('img'), { src, alt: '' });
        icon = L.divIcon({ className: '', html: el('div', { className: 'photo-pin' }, img), iconSize: [44, 44], iconAnchor: [22, 22] });
      } else icon = L.divIcon({ className: '', html: el('div', { className: `pin${p.idea ? ' idea' : ''}` }, el('span', {}, p.label)), iconSize: [32, 32], iconAnchor: [16, 36] });
      // textContent y no HTML: los nombres los escribe la persona o llegan de fuera.
      const body = el('div', {}, el('b', {}, p.title));
      if (p.detail) body.append(el('div', {}, p.detail));
      body.append(
        el('div', { style: 'margin-top:6px' } as never, el('a', { className: 'link', href: p.href ?? mapsRoute(p.lat, p.lon), ...(p.href ? {} : { target: '_blank', rel: 'noopener' }) }, p.href ? 'Abrir' : 'Cómo llegar')),
      );
      L.marker([p.lat, p.lon], { icon, title: p.title, zIndexOffset: p.photo ? -100 : 0 }).bindPopup(body).addTo(g);
    }
    if (lines) {
      const color = getComputedStyle(box.current!).getPropertyValue('--accent').trim();
      for (const day of new Set(pins.map((p) => p.group).filter(Boolean))) {
        const pts = pins.filter((p) => p.group === day).map((p) => [p.lat, p.lon] as [number, number]);
        if (pts.length > 1) L.polyline(pts, { color, weight: 3, opacity: 0.65, dashArray: '2 7' }).addTo(g);
      }
    }
    if (pins.length === 1) m.setView([pins[0]!.lat, pins[0]!.lon], zoom);
    else if (pins.length) m.fitBounds(L.latLngBounds(pins.map((p) => [p.lat, p.lon])), { padding: [36, 44], maxZoom: zoom + 2 });
    else m.setView(center ? [center.lat, center.lon] : [30, 0], center ? 12 : 2);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, center?.lat, center?.lon]);
  return <div className="map" ref={box} role="region" aria-label="Mapa" />;
}

export function MapTab({ trip }: { trip: Trip }) {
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
          await put('items', { ...i, lat: p.lat, lon: p.lon, place: i.place || p.name });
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
      <MapView pins={pins} center={trip.lat !== undefined && trip.lon !== undefined ? { lat: trip.lat, lon: trip.lon } : undefined} lines />
      <div className="row-btns" style={{ marginTop: 14 }}>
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
      </div>
      {placed.length === 0 && geo.length === 0 && (
        <Empty emoji="📍" title="Nada en el mapa todavía">
          <p>Aparecerán los sitios del plan que tengan lugar y las fotos hechas con la ubicación activada.</p>
        </Empty>
      )}
      <div className="rows" style={{ marginTop: 14 }}>
        {placed.map((i, n) => (
          <a key={i.id} className="row" href={mapsRoute(i.lat!, i.lon!)} target="_blank" rel="noopener noreferrer">
            <b className="num" style={{ width: 24, textAlign: 'center' }}>
              {n + 1}
            </b>
            <span className="what">
              <b>{i.title}</b>
              <small>{[i.date && dayShort(i.date), i.time, i.place !== i.title && i.place].filter(Boolean).join(' · ')}</small>
            </span>
            <span className="link small">Cómo llegar</span>
          </a>
        ))}
      </div>
    </>
  );
}
