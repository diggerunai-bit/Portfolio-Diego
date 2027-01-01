import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { isWide } from '../lib/device';
import { mapsRoute } from '../lib/links';
import type { Pin } from '../screens/MapTab';

const el = (tag: string, props: Partial<HTMLElement & HTMLAnchorElement>, ...kids: (Node | string)[]) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

export default function MapView({ pins, center, lines = false, zoom = 13 }: { pins: Pin[]; center?: { lat: number; lon: number }; lines?: boolean; zoom?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map>(undefined);
  const layer = useRef<L.LayerGroup>(undefined);
  useEffect(() => {
    const m = L.map(box.current!, { zoomControl: true, scrollWheelZoom: isWide() });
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
