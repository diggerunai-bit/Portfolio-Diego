import { thrifty } from './budget';
import type { Level } from './types';

export interface Query {
  /** Nombre de ciudad u origen y su código IATA. */
  from?: string;
  fromCode?: string;
  to: string;
  toCode?: string;
  start?: string;
  end?: string;
  adults: number;
  currency: string;
  level: Level;
  /** Precio máximo por noche. */
  maxNight?: number;
}
export interface Link {
  name: string;
  hint: string;
  url: string;
}

const qs = (o: Record<string, string | number | undefined>) =>
  Object.entries(o)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');

const yymmdd = (iso: string) => iso.slice(2).replaceAll('-', '');
const google = (q: string) => `https://www.google.com/search?${qs({ q, hl: 'es' })}`;
export const mapsSearch = (q: string) => `https://www.google.com/maps/search/?${qs({ api: 1, query: q })}`;
export const mapsRoute = (lat: number, lon: number) =>
  `https://www.google.com/maps/dir/?${qs({ api: 1, destination: `${lat},${lon}` })}`;

export function flightLinks(q: Query): Link[] {
  const from = q.fromCode || q.from;
  const to = q.toCode || q.to;
  if (!from || !to) return [];
  const cabin = q.level === 'lujo' ? 'business class ' : '';
  const stops = q.level === 'comodo' || q.level === 'lujo' ? 'nonstop ' : '';
  const when = q.start ? ` on ${q.start}${q.end ? ` through ${q.end}` : ' one way'}` : '';
  const out: Link[] = [
    {
      name: 'Google Flights',
      hint: thrifty(q.level) ? 'Mira el calendario de precios para mover fechas' : 'Compara aerolíneas y horarios',
      url: `https://www.google.com/travel/flights?${qs({
        q: `${stops}${cabin}flights from ${from} to ${to}${when} for ${q.adults} adults`,
        hl: 'es',
        curr: q.currency,
      })}`,
    },
  ];
  if (q.fromCode && q.toCode && q.start) {
    const back = q.end ? `/${yymmdd(q.end)}` : '';
    out.push({
      name: 'Skyscanner',
      hint: 'Agencias y aerolíneas de bajo coste',
      url: `https://www.skyscanner.es/transporte/vuelos/${q.fromCode.toLowerCase()}/${q.toCode.toLowerCase()}/${yymmdd(
        q.start,
      )}${back}/?${qs({ adultsv2: q.adults, cabinclass: q.level === 'lujo' ? 'business' : 'economy' })}`,
    });
    out.push({
      name: 'Kayak',
      hint: 'Ordenado por precio',
      url: `https://www.kayak.es/flights/${q.fromCode}-${q.toCode}/${q.start}${q.end ? `/${q.end}` : ''}${
        q.level === 'lujo' ? '/business' : ''
      }/${q.adults}adults?sort=price_a`,
    });
  }
  return out;
}

export function stayLinks(q: Query): Link[] {
  const max = q.maxNight ? Math.max(1, Math.round(q.maxNight)) : undefined;
  const filters = [
    max ? `price=${q.currency}-min-${max}-1` : '',
    q.level === 'lujo' ? 'class=5' : q.level === 'comodo' ? 'class=4' : '',
  ].filter(Boolean);
  const booking = (extra: string[], order?: string) =>
    `https://www.booking.com/searchresults.es.html?${qs({
      ss: q.to,
      checkin: q.start,
      checkout: q.end,
      group_adults: q.adults,
      no_rooms: 1,
      group_children: 0,
      selected_currency: q.currency,
      nflt: [...filters, ...extra].join(';'),
      order,
    })}`;
  const out: Link[] = [
    { name: 'Booking', hint: max ? `Hasta ${max} ${q.currency} por noche` : thrifty(q.level) ? 'De más barato a más caro' : 'Hoteles y apartamentos', url: booking([], 'price') },
    {
      name: 'Airbnb',
      hint: max ? `Hasta ${max} ${q.currency} por noche` : 'Casas y habitaciones',
      url: `https://www.airbnb.es/s/${encodeURIComponent(q.to)}/homes?${qs({
        checkin: q.start,
        checkout: q.end,
        adults: q.adults,
        price_max: max,
        currency: q.currency,
      })}`,
    },
    {
      name: 'Google Hoteles',
      hint: 'Compara el mismo hotel en varias webs',
      url: `https://www.google.com/travel/search?${qs({ q: `hoteles en ${q.to}`, hl: 'es', curr: q.currency })}`,
    },
  ];
  if (thrifty(q.level))
    out.unshift({ name: 'Hostels', hint: 'Albergues con cama en dormitorio, en Booking', url: booking(['ht_id=203'], 'price') });
  return out;
}

export const cityOf = (destination: string) => destination.split(',')[0]!.trim();
/** `sp=CAM%3D` es «ordenar por visualizaciones» en el buscador de YouTube. */
export const youtubeUrl = (q: string) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&sp=CAM%253D`;
export const tiktokUrl = (q: string) => `https://www.tiktok.com/search?q=${encodeURIComponent(q)}`;
export const youtubeQuery = (destination: string) => `qué ver en ${cityOf(destination)}`;
export const tiktokQuery = (destination: string) => `qué hacer en ${cityOf(destination)}`;

export function activityLinks(q: Query): Link[] {
  const free = thrifty(q.level) || q.level === 'medio';
  return [
    { name: 'YouTube', hint: 'Los vídeos con más visitas', url: youtubeUrl(youtubeQuery(q.to)) },
    { name: 'TikTok', hint: 'Vídeos con ideas de qué hacer', url: tiktokUrl(tiktokQuery(q.to)) },
    ...(free ? [{ name: 'Free tours', hint: 'Visitas guiadas a la voluntad', url: google(`free tour ${q.to} en español`) }] : []),
    {
      name: 'GetYourGuide',
      hint: 'Entradas, excursiones y visitas',
      url: `https://www.getyourguide.es/s/?${qs({ q: q.to, date_from: q.start, date_to: q.end })}`,
    },
    { name: 'Civitatis', hint: 'Actividades en español', url: google(`site:civitatis.com/es ${q.to}`) },
    { name: 'Tripadvisor', hint: 'Opiniones y rankings', url: `https://www.tripadvisor.es/Search?${qs({ q: q.to })}` },
    {
      name: 'Gratis en la ciudad',
      hint: 'Museos y planes sin pagar',
      url: google(`qué hacer gratis en ${q.to} museos entrada gratuita`),
    },
  ];
}

export function foodLinks(q: Query): Link[] {
  const kind = {
    barato: 'menú del día y comida para llevar barata',
    mochilero: 'comida callejera y mercados',
    medio: 'restaurantes económicos',
    comodo: 'restaurantes recomendados',
    lujo: 'restaurantes con estrella Michelin',
  }[q.level];
  return [
    { name: 'Google Maps', hint: `${kind[0]!.toUpperCase()}${kind.slice(1)}`, url: mapsSearch(`${kind} en ${q.to}`) },
    { name: 'Tripadvisor', hint: 'Opiniones de restaurantes', url: `https://www.tripadvisor.es/Search?${qs({ q: `restaurantes ${q.to}` })}` },
    { name: 'Supermercados', hint: 'Para cocinar y ahorrar', url: mapsSearch(`supermercado en ${q.to}`) },
    { name: 'Platos típicos', hint: 'Qué pedir y dónde', url: google(`platos típicos de ${q.to} dónde comer`) },
  ];
}

export const rome2rio = (from: string, to: string) => `https://www.rome2rio.com/es/map/${encodeURIComponent(from)}/${encodeURIComponent(to)}`;
export const sharedRide = (from: string, t: { destination: string; start?: string; travellers: number }) =>
  `https://www.blablacar.es/search?${qs({ fn: from, tn: t.destination, db: t.start, seats: Math.min(t.travellers, 8) })}`;
export const drivingRoute = (from: { name: string; lat?: number; lon?: number }, to: { destination: string; lat?: number; lon?: number }) =>
  `https://www.google.com/maps/dir/?${qs({
    api: 1, travelmode: 'driving', origin: from.lat === undefined ? from.name : `${from.lat},${from.lon}`, destination: to.lat === undefined ? to.destination : `${to.lat},${to.lon}`,
  })}`;

export function landLinks(q: Query): Link[] {
  const from = q.from || q.fromCode || '';
  return [
    ...(from
      ? [
          { name: 'Rome2Rio', hint: 'Todas las formas de llegar, comparadas', url: rome2rio(from, q.to) },
          { name: 'BlaBlaCar', hint: 'Coche compartido y autobús', url: sharedRide(from, { destination: q.to, start: q.start, travellers: q.adults }) },
          { name: 'Trenes', hint: 'Compañías y precios', url: google(`tren ${from} ${q.to} billetes precio`) },
          { name: 'Autobuses', hint: 'Compañías y precios', url: google(`autobús ${from} ${q.to} billetes precio`) },
        ]
      : []),
    { name: 'Alquiler de coche', hint: from ? `Recogida en ${from}` : 'Oficinas y opiniones', url: google(`alquiler de coche ${from || q.to} precio`) },
  ];
}
export function outdoorLinks(q: Query): Link[] {
  return [
    { name: 'YouTube', hint: 'Los vídeos de rutas con más visitas', url: youtubeUrl(`rutas y naturaleza en ${q.to}`) },
    { name: 'TikTok', hint: 'Vídeos de rutas y sitios naturales', url: tiktokUrl(`rutas y naturaleza en ${q.to}`) },
    { name: 'Wikiloc', hint: 'Rutas con recorrido y fotos', url: google(`site:es.wikiloc.com rutas senderismo ${q.to}`) },
    { name: 'Parques naturales', hint: 'Accesos, permisos y centros de visitantes', url: google(`parques naturales cerca de ${q.to} centro de visitantes`) },
    { name: 'Playas, ríos y cascadas', hint: 'Dónde bañarse', url: mapsSearch(`cascadas y zonas de baño natural cerca de ${q.to}`) },
    { name: 'Refugios y campings', hint: 'Dormir cerca de la montaña', url: mapsSearch(`refugios de montaña y campings cerca de ${q.to}`) },
    { name: 'Tiempo en montaña', hint: 'Previsión y avisos antes de salir', url: google(`previsión tiempo montaña ${q.to} avisos`) },
  ];
}

export function transportLinks(q: Query): Link[] {
  return [
    { name: 'Transporte público', hint: 'Abonos y tarifas en destino', url: google(`transporte público ${q.to} abono turístico precio`) },
    { name: 'Alquiler de coche', hint: 'Oficinas cercanas y opiniones', url: mapsSearch(`alquiler de coches en ${q.to}`) },
    { name: 'Del aeropuerto al centro', hint: 'Opciones y precio', url: google(`cómo ir del aeropuerto al centro de ${q.to} precio`) },
  ];
}

export function essentialsLinks(q: Query): Link[] {
  return [
    {
      name: 'Recomendaciones oficiales',
      hint: 'Visados, seguridad y sanidad (Exteriores, España)',
      url: google(`site:exteriores.gob.es recomendaciones de viaje ${q.to}`),
    },
    { name: 'Vacunas', hint: 'Sanidad exterior', url: google(`site:sanidad.gob.es vacunas viajeros ${q.to}`) },
    { name: 'eSIM y datos', hint: 'Compara tarifas', url: google(`eSIM ${q.to} comparar precio`) },
    { name: 'Seguro de viaje', hint: 'Compara coberturas', url: google(`seguro de viaje ${q.to} comparar`) },
    { name: 'Enchufes', hint: 'Tipo de clavija y voltaje', url: google(`tipo de enchufe ${q.to}`) },
  ];
}
