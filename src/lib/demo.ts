import { addDays, today } from './dates';
import { putAll, put, uid } from './db';
import { shrink } from './media';
import type { Check, Expense, Item, Kind, Media, Trip } from './types';

type Palette = { sky: [string, string]; sun: string; hills: string; walls: string[]; roof: string; water: string; light: string };
const PALETTES: Palette[] = [
  { sky: ['#9565f2', '#eee2ff'], sun: '#ffffff', hills: '#a587e4', walls: ['#ffffff', '#efe6ff', '#d9c8fa', '#f7f2ff', '#c4adf2'], roof: '#6a34d2', water: '#b99cf4', light: '#7650b8' },
  { sky: ['#d5bffb', '#fbf8ff'], sun: '#ffffff', hills: '#c9b3ee', walls: ['#ffffff', '#f3ecff', '#e4d6fc', '#faf7ff', '#d8c6f6'], roof: '#9361e8', water: '#c8aef6', light: '#a184d2' },
  { sky: ['#241046', '#8a50cc'], sun: '#ffffff', hills: '#3c2168', walls: ['#5b3a90', '#6b46a2', '#4c2f7e', '#7a52b0', '#633f98'], roof: '#321a5a', water: '#54318c', light: '#f0e4ff' },
];

/** Vista inventada de una ciudad con río, dibujada para el viaje de ejemplo. */
function scene(p: Palette, seed: number): string {
  let h = seed;
  const r = () => (h = (h * 16807) % 2147483647) / 2147483647;
  const row = (y: number, n: number, size: number) => {
    let s = '';
    for (let i = 0; i < n; i++) {
      const w = size * (0.8 + r() * 0.6);
      const x = (i / n) * 1240 - 40 + r() * 20;
      const slope = Math.sin((x / 1200) * Math.PI) * 90;
      const top = y - slope - size * (0.9 + r() * 0.8);
      s += `<rect x="${x}" y="${top}" width="${w}" height="900" fill="${p.walls[Math.floor(r() * p.walls.length)]}"/>`;
      s += `<path d="M${x - 5} ${top}L${x + w / 2} ${top - size * 0.32}L${x + w + 5} ${top}Z" fill="${p.roof}"/>`;
      for (let a = 0; a < 3; a++)
        for (let b = 0; b < 2; b++)
          s += `<rect x="${x + w * (0.2 + b * 0.38)}" y="${top + size * (0.18 + a * 0.36)}" width="${w * 0.17}" height="${size * 0.2}" rx="2" fill="${p.light}" opacity="${0.35 + r() * 0.6}"/>`;
    }
    return s;
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200" viewBox="0 0 1200 1200"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="${p.sky[0]}"/><stop offset="1" stop-color="${p.sky[1]}"/></linearGradient></defs>
<rect width="1200" height="1200" fill="url(#s)"/><circle cx="${780 + r() * 180}" cy="${240 + r() * 80}" r="62" fill="${p.sun}"/>
<path d="M0 520Q260 400 560 480T1200 420V760H0Z" fill="${p.hills}" opacity=".55"/><rect y="600" width="1200" height="120" fill="${p.water}"/>
<path d="M0 650H1200M180 676H620M700 632H1100" stroke="${p.sky[1]}" stroke-width="4" opacity=".5"/>
${row(840, 15, 82)}${row(990, 12, 112)}${row(1190, 9, 150)}</svg>`;
}
const picture = (i: number, seed: number) =>
  shrink(new Blob([scene(PALETTES[i % 3]!, seed)], { type: 'image/svg+xml' }), 1200);

export async function addDemo(): Promise<string> {
  const id = uid();
  const start = addDays(today(), -2);
  const day = (n: number) => addDays(start, n);
  const cover = uid();
  await put('blobs', { id: cover, blob: await picture(0, 71) });
  const trip: Trip = {
    id, title: 'Lisboa (ejemplo)', emoji: '🚋', destination: 'Lisboa', lat: 38.7223, lon: -9.1393, start, end: day(5), currency: 'EUR', budget: 1250,
    level: 'medio', travellers: 2, origin: 'MAD', airport: 'LIS', cover, demo: true, createdAt: Date.now(),
  };
  let n = 0;
  const item = (kind: Kind, title: string, d: number | undefined, time: string | undefined, more: Partial<Item> = {}): Item => ({
    id: uid(), tripId: id, kind, title, date: d === undefined ? undefined : day(d), time, status: 'reservado', currency: 'EUR', rate: 1, createdAt: Date.now() + n++, ...more,
  });
  const idea = { status: 'idea' as const };
  await putAll('items', [
    item('vuelo', 'Vuelo de ida', 0, '08:35', { endTime: '08:55', from: 'MAD', to: 'LIS', price: 168, code: 'EJEMPLO' }),
    item('alojamiento', 'Apartamento en Alfama', 0, '15:00', { endDate: day(5), endTime: '11:00', price: 385, place: 'Alfama', lat: 38.7118, lon: -9.1301 }),
    item('actividad', 'Mirador de Santa Luzia', 0, '19:30', { place: 'Largo de Santa Luzia', lat: 38.7116, lon: -9.1303 }),
    item('actividad', 'Castillo de San Jorge', 1, '10:00', { price: 30, lat: 38.7139, lon: -9.1335, place: 'Castelo' }),
    item('comida', 'Comida en Mouraria', 1, '14:00', { lat: 38.7152, lon: -9.1352, place: 'Mouraria' }),
    item('transporte', 'Tranvía 28', 1, '17:00', { price: 6.4, lat: 38.7193, lon: -9.1336, place: 'Graça' }),
    item('actividad', 'Torre de Belém', 2, '09:30', { price: 30, lat: 38.6916, lon: -9.216, place: 'Belém' }),
    item('actividad', 'Monasterio de los Jerónimos', 2, '11:30', { price: 36, lat: 38.6979, lon: -9.2068, place: 'Belém' }),
    item('comida', 'Pasteles de nata', 2, '13:00', { ...idea, price: 8, lat: 38.6975, lon: -9.2033, place: 'Rua de Belém' }),
    item('transporte', 'Tren a Sintra', 3, '08:40', { ...idea, price: 10, lat: 38.7146, lon: -9.1403, place: 'Estación de Rossio' }),
    item('actividad', 'Palacio da Pena', 3, '10:30', { ...idea, price: 40, lat: 38.7876, lon: -9.3906, place: 'Sintra' }),
    item('actividad', 'LX Factory', 4, '12:00', { ...idea, lat: 38.7035, lon: -9.1786, place: 'Alcântara' }),
    item('vuelo', 'Vuelo de vuelta', 5, '20:10', { endTime: '22:30', from: 'LIS', to: 'MAD', price: 142, code: 'EJEMPLO' }),
    item('actividad', 'Oceanario', undefined, undefined, { ...idea, price: 50, lat: 38.7635, lon: -9.0937, place: 'Parque das Nações' }),
  ]);
  const cost = (kind: Kind, title: string, amount: number, d: number): Expense => ({
    id: uid(), tripId: id, kind, title, amount, currency: 'EUR', rate: 1, date: day(d), createdAt: Date.now() + n++,
  });
  await putAll('expenses', [
    cost('transporte', 'Metro del aeropuerto', 4.6, 0), cost('comida', 'Cena en Alfama', 38.5, 0), cost('comida', 'Bifanas y cañas', 21, 1), cost('comida', 'Desayuno', 9.2, 2),
  ]);
  await putAll('checks', ['DNI o pasaporte', 'Tarjeta sanitaria europea', 'Calzado para cuestas', 'Chubasquero'].map((text, i): Check => ({
    id: uid(), tripId: id, text, group: i < 2 ? 'Documentos' : 'Ropa', done: i < 3, createdAt: Date.now() + n++,
  })));
  await put('notes', {
    id: uid(), tripId: id, title: 'Frases útiles', updatedAt: Date.now(),
    body: '- **Obrigado / obrigada**: gracias\n- **Bom dia**: buenos días\n- **A conta, por favor**: la cuenta, por favor\n- **Quanto custa?**: ¿cuánto cuesta?',
  });
  await put('journal', { id: `${id}:${day(0)}`, tripId: id, date: day(0), text: 'Llegamos temprano y dejamos las maletas. Subimos andando hasta el mirador y nos quedamos hasta que se fue el sol.' });
  for (const [i, [d, h, seed]] of ([[0, '19:48', 71], [1, '10:40', 505], [1, '17:20', 919], [1, '22:05', 1301]] as const).entries()) {
    const blob = await picture([0, 1, 1, 2][i]!, seed);
    const m: Media = {
      id: uid(), tripId: id, type: 'foto', mime: 'image/jpeg', name: `ejemplo-${i + 1}.jpg`, takenAt: `${day(d)}T${h}`, size: blob.size, width: 1200, height: 1200,
      createdAt: Date.now() + n++, thumb: await shrink(blob, 640),
    };
    await put('blobs', { id: m.id, blob });
    await put('media', m);
  }
  await put('trips', trip);
  return id;
}
