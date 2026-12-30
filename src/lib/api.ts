import { useEffect, useState } from 'react';
import { addDays, cap, daysBetween, today } from './dates';
import { cityName, fold, searchAirports } from './airports';
import type { Sight } from './types';

export class NetError extends Error {}

async function json<T>(url: string, again = true): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  } catch {
    throw new NetError(navigator.onLine === false ? 'Sin conexión' : 'No se pudo conectar con el servicio');
  }
  if (r.status === 429 || r.status === 503) {
    // Si el servicio dice cuánto esperar y es poco, se espera y se repite una vez.
    const wait = Number(r.headers.get('retry-after'));
    if (again && wait > 0 && wait <= 10) {
      await new Promise((ok) => setTimeout(ok, wait * 1000 + 300));
      return json<T>(url, false);
    }
    throw new NetError('El servicio está saturado, prueba en un rato');
  }
  if (!r.ok) throw new NetError(`El servicio respondió con un error (${r.status})`);
  return r.json().catch(() => {
    throw new NetError('El servicio ha respondido algo que no se entiende');
  }) as Promise<T>;
}

/** Carga con estado. `key` indefinida = no cargar todavía. */
export function useAsync<T>(fn: () => Promise<T>, key: string | undefined) {
  const [s, set] = useState<{ key?: string; data?: T; error?: string; loading: boolean }>({ loading: !!key });
  const [n, retry] = useState(0);
  useEffect(() => {
    if (!key) return set({ loading: false });
    let alive = true;
    set((p) => ({ key, data: p.key === key ? p.data : undefined, loading: true }));
    fn().then(
      (data) => alive && set({ key, data, loading: false }),
      (e: unknown) => alive && set({ key, error: e instanceof Error ? e.message : 'Error', loading: false }),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, n]);
  return { ...s, retry: () => retry((x) => x + 1) };
}

/* ---------- Lugares ---------- */

export interface Place {
  name: string;
  detail: string;
  lat: number;
  lon: number;
}

export async function searchCities(text: string): Promise<Place[]> {
  if (text.trim().length < 2) return [];
  try {
    const r = await json<{
      results?: { name: string; latitude: number; longitude: number; country?: string; admin1?: string }[];
    }>(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(text.trim())}&count=6&language=es&format=json`,
    );
    return (r.results ?? []).map((p) => ({
      name: p.name,
      detail: [p.admin1, p.country].filter((x) => x && x !== p.name).join(', '),
      lat: p.latitude,
      lon: p.longitude,
    }));
  } catch {
    // Sin conexión: el listado de aeropuertos sirve de callejero de ciudades.
    const region = new Intl.DisplayNames('es', { type: 'region' });
    return (await searchAirports(text, 6)).map((a) => ({
      name: cityName(a),
      detail: `${region.of(a.country) ?? a.country} · ${a.code}`,
      lat: a.lat,
      lon: a.lon,
    }));
  }
}

/** Calle, ciudad y país. La dirección completa de OpenStreetMap incluye barrios y distritos y ocupa media pantalla. */
export const shortAddress = (a: Record<string, string> = {}) =>
  [a.road && `${a.road}${a.house_number ? ` ${a.house_number}` : ''}`, a.city ?? a.town ?? a.village ?? a.municipality ?? a.county ?? a.state, a.country]
    .filter(Boolean)
    .join(', ');

let lastNominatim = 0;
/** Búsqueda de direcciones y sitios. Nominatim pide como máximo una consulta por segundo. */
export async function searchPlaces(text: string, near?: { lat: number; lon: number }): Promise<Place[]> {
  const wait = lastNominatim + 1100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastNominatim = Date.now();
  const box = near ? `&viewbox=${near.lon - 0.5},${near.lat + 0.5},${near.lon + 0.5},${near.lat - 0.5}` : '';
  const r = await json<{ name?: string; display_name: string; lat: string; lon: string; address?: Record<string, string> }[]>(
    `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&accept-language=es&q=${encodeURIComponent(text)}${box}`,
  );
  return r.map((p) => ({
    name: p.name || p.display_name.split(',')[0]!,
    detail: shortAddress(p.address) || p.display_name,
    lat: +p.lat,
    lon: +p.lon,
  }));
}

/* ---------- Tiempo ---------- */

export interface WeatherDay {
  date: string;
  code: number;
  max: number;
  min: number;
  rain: number;
}
interface Daily {
  daily: {
    time: string[];
    weather_code: (number | null)[];
    temperature_2m_max: (number | null)[];
    temperature_2m_min: (number | null)[];
    precipitation_probability_max?: (number | null)[];
    precipitation_sum?: (number | null)[];
  };
}

/** Previsión si el viaje empieza en menos de 15 días; si no, lo que pasó en esas fechas el año anterior. */
export async function weather(lat: number, lon: number, start?: string, end?: string) {
  const now = today();
  const from = start && start > now ? start : now;
  const to = end && end >= from ? end : addDays(from, 6);
  const base = `latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&timezone=auto`;
  const past = !!end && end < now;
  if (!past && daysBetween(now, from) <= 14) {
    const until = daysBetween(now, to) > 15 ? addDays(now, 15) : to;
    const r = await json<Daily>(
      `https://api.open-meteo.com/v1/forecast?${base}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&start_date=${from}&end_date=${until}`,
    );
    return { kind: 'prevision' as const, days: toDays(r) };
  }
  let s = past ? start! : from;
  let e = past ? end : to;
  while (e >= addDays(now, -6)) {
    s = yearBefore(s);
    e = yearBefore(e);
  }
  if (daysBetween(s, e) > 13) e = addDays(s, 13);
  const r = await json<Daily>(
    `https://archive-api.open-meteo.com/v1/archive?${base}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum&start_date=${s}&end_date=${e}`,
  );
  return { kind: past ? ('pasado' as const) : ('historico' as const), days: toDays(r) };
}
/** Mismo día y mes del año anterior (el 29 de febrero pasa a 1 de marzo). */
export const yearBefore = (d: string) => addDays(`${+d.slice(0, 4) - 1}${d.slice(4, 8)}01`, +d.slice(8) - 1);
const toDays = (r: Daily): WeatherDay[] =>
  r.daily.time
    .map((date, i) => ({
      date,
      code: r.daily.weather_code[i] ?? 0,
      max: Math.round(r.daily.temperature_2m_max[i] ?? NaN),
      min: Math.round(r.daily.temperature_2m_min[i] ?? NaN),
      rain: Math.round(r.daily.precipitation_probability_max?.[i] ?? r.daily.precipitation_sum?.[i] ?? 0),
    }))
    .filter((d) => !Number.isNaN(d.max));

export function sky(code: number): [emoji: string, label: string] {
  if (code === 0) return ['☀️', 'Despejado'];
  if (code <= 2) return ['🌤️', 'Poco nuboso'];
  if (code === 3) return ['☁️', 'Nublado'];
  if (code <= 48) return ['🌫️', 'Niebla'];
  if (code <= 57) return ['🌦️', 'Llovizna'];
  if (code <= 67) return ['🌧️', 'Lluvia'];
  if (code <= 77) return ['🌨️', 'Nieve'];
  if (code <= 82) return ['🌧️', 'Chubascos'];
  if (code <= 86) return ['🌨️', 'Nieve'];
  return ['⛈️', 'Tormenta'];
}

/* ---------- Guía y sitios (Wikipedia y Wikivoyage) ---------- */

interface WikiPage {
  title: string;
  description?: string;
  extract?: string;
  missing?: boolean;
  fullurl?: string;
  thumbnail?: { source: string };
  coordinates?: { lat: number; lon: number }[];
  /** Puesto en los resultados de una búsqueda. */
  index?: number;
}
interface Wiki {
  error?: { code: string };
  query?: { pages?: WikiPage[] };
}

async function wiki(host: string, params: string): Promise<Wiki> {
  const r = await json<Wiki>(`https://${host}/w/api.php?action=query&format=json&formatversion=2&origin=*&${params}`);
  // Los errores llegan como una respuesta normal, sin resultados.
  if (r.error) throw new NetError('Wikipedia está saturada, prueba en un rato');
  return r;
}

/** Tipos de sitio que se buscan en los títulos. */
const TITLES =
  'castillo|palacio|palácio|alcázar|fortaleza|torre|catedral|bas[ií]lica|iglesia|capilla|monasterio|templo|santuario|mezquita|sinagoga|museo|galer[ií]a|plaza|praça|piazza|parque|jard[ií]n|puente|mirador|mercado|elevador|teatro|foro|fuente|fontana|tumba|medina|acueducto|arco de|cascada|playa';
/** Grupos, para no llenar un viaje de iglesias. Hay sitios que solo se reconocen por la descripción: «Coliseo, anfiteatro en Roma». */
const GROUPS = [
  'catedral|basilica|iglesia|capilla|monasterio|convento|abadia|santuario|sinagoga|ermita|cartuja',
  'mezquita|madrasa|zauia|templo|pagoda',
  'museo|galeria|acuario|zoologico|observatorio|centro de arte',
  'palacio|castillo|alcazar|fortaleza|qasba|kasbah|ciudadela|villa',
  'teatro|opera|auditorio',
  'plaza|praca|piazza|paseo|avenida|mercado|zoco|medina|barrio historico',
  'parque|jardin|lago|playa|cascada|volcan|isla|colina|monte|mirador',
  'torre|puente|faro|elevador|noria|puerta|arco|muralla|acueducto|rascacielos',
  'anfiteatro|foro|yacimiento|ruina|terma|mausoleo|tumba|panteon|columna|patrimonio|monumento|estatua|fuente|fontana',
].map((g) => new RegExp(`\\b(?:${g})(?:s|es)?\\b`));
/** Lo que el título o el comienzo de la descripción delatan que no es una visita. */
const NOT_SIGHT =
  /\b(universidad|escuela|instituto|colegio|academia|archivo|ministerio|embajada|prefectura|ayuntamiento|parlamento|empresa|compania|editorial|emisora|diario|hospital|hotel|aeropuerto|estacion|metro|estadio|stadium|circuito|instalacion deportiva|recinto deportivo|building|municipio|region|provincia|distrito|antigua freguesia|batalla|atentado|terremoto|imperio|reino|diocesis|patriarcado|orden religiosa|television)\b/;
const RUINED = /demolid|desaparecid|destruid|incendiad/;
/** «El palacio fue…»: lo que ya no existe se cuenta en pasado. */
const GONE = /^[^.]{0,160}?\b(fue|era|fueron|eran) (un|una|el|la|los|las|uno)\b/i;

const SIGHT_PROPS = 'prop=coordinates%7Cpageimages%7Cdescription%7Cinfo&inprop=url&colimit=50&pilimit=50&piprop=thumbnail&pithumbsize=500';

/**
 * Sitios que ver cerca de un punto, de más a menos importantes. El orden sale de cuántos artículos de Wikipedia
 * los enlazan, y suben los que nombra la guía de Wikivoyage del destino.
 */
export async function sights(lat: number, lon: number, destination?: string): Promise<Sight[]> {
  const search = async (filter: string) =>
    (
      await wiki(
        'es.wikipedia.org',
        `generator=search&gsrnamespace=0&gsrlimit=50&gsrsort=incoming_links_desc&gsrsearch=${encodeURIComponent(`nearcoord:10km,${lat.toFixed(4)},${lon.toFixed(4)} ${filter}`)}&${SIGHT_PROPS}`,
      )
    ).query?.pages ?? [];
  let trouble: unknown;
  const patient = (filter: string) =>
    search(filter)
      .catch(() => new Promise((ok) => setTimeout(ok, 1500)).then(() => search(filter)))
      .catch((e: unknown): WikiPage[] => {
        trouble = e;
        return [];
      });
  const [byType, byTopic, tips] = await Promise.all([
    patient(`intitle:/(${TITLES})/i`),
    patient('articletopic:architecture'),
    destination ? guideText(destination).catch(() => '') : '',
  ]);
  if (trouble && !byType.length && !byTopic.length) throw trouble;
  const said = fold(tips);
  const seen = new Map<string, { p: WikiPage; rank: number; group: number }>();
  for (const p of [...byType, ...byTopic]) {
    const about = fold(p.description ?? '');
    const name = fold(p.title);
    const group = [name, about].reduce((g, text) => (g >= 0 ? g : GROUPS.findIndex((x) => x.test(text))), -1);
    if (!p.coordinates?.[0] || group < 0 || RUINED.test(about) || NOT_SIGHT.test(`${name} | ${about.split(' ').slice(0, 3).join(' ')}`)) continue;
    const rank = (p.index ?? 50) - (said.includes(fold(bare(p.title))) ? 25 : 0);
    const old = seen.get(p.title);
    if (!old || old.rank > rank) seen.set(p.title, { p, rank, group });
  }
  const left = [...seen.values()];
  const top: WikiPage[] = [];
  const count = new Map<number, number>();
  while (left.length && top.length < 40) {
    // Cada sitio más del mismo tipo pesa un poco menos.
    const now = (x: (typeof left)[number]) => x.rank + 5 * (count.get(x.group) ?? 0);
    const best = left.reduce((a, b) => (now(b) < now(a) ? b : a));
    left.splice(left.indexOf(best), 1);
    count.set(best.group, (count.get(best.group) ?? 0) + 1);
    top.push(best.p);
  }
  if (!top.length) return [];

  // La primera frase de cada artículo da la descripción que falte y delata lo que ya no existe.
  const first = new Map<string, string>();
  await Promise.all(
    [top.slice(0, 20), top.slice(20)].filter((x) => x.length).map(async (part) => {
      const r = await wiki('es.wikipedia.org', `prop=extracts&exintro=1&explaintext=1&exsentences=1&exlimit=20&titles=${encodeURIComponent(part.map((p) => p.title).join('|'))}`);
      for (const p of r.query?.pages ?? []) if (p.extract) first.set(p.title, p.extract.trim());
    }),
  ).catch(() => undefined);
  return top
    .filter((p) => !GONE.test(first.get(p.title) ?? ''))
    .map((p) => ({
      title: bare(p.title), description: cap(p.description ?? '') || summary(first.get(p.title)),
      lat: p.coordinates![0]!.lat, lon: p.coordinates![0]!.lon, thumb: p.thumbnail?.source,
      url: p.fullurl ?? `https://es.wikipedia.org/wiki/${encodeURIComponent(p.title)}`,
    }));
}
const WILD_TITLES =
  'parque nacional|parque natural|parque regional|reserva|sierra|monte|montaña|pico|cerro|volcán|cordillera|lago|laguna|embalse|cascada|salto de|catarata|cañón|garganta|desfiladero|barranco|hoz|playa|cala|cabo|isla|bosque|mirador|cueva|valle|glaciar|acantilado|vía verde|dunas|marisma';
/** Parajes naturales a menos de 35 km. */
export async function natureArticles(lat: number, lon: number, isWild: (title: string, description?: string) => boolean): Promise<Sight[]> {
  const ask = () =>
    wiki(
      'es.wikipedia.org',
      `generator=search&gsrnamespace=0&gsrlimit=50&gsrsort=incoming_links_desc&gsrsearch=${encodeURIComponent(`nearcoord:35km,${lat.toFixed(4)},${lon.toFixed(4)} intitle:/(${WILD_TITLES})/i`)}&${SIGHT_PROPS}`,
    );
  const r = await ask().catch(() => new Promise((ok) => setTimeout(ok, 2500)).then(ask));
  return (r.query?.pages ?? [])
    .filter((p) => p.coordinates?.[0] && isWild(p.title, p.description))
    .sort((a, b) => (a.index ?? 50) - (b.index ?? 50))
    .slice(0, 24)
    .map((p) => ({
      title: bare(p.title), description: cap(p.description ?? ''), lat: p.coordinates![0]!.lat, lon: p.coordinates![0]!.lon, thumb: p.thumbnail?.source,
      url: p.fullurl ?? `https://es.wikipedia.org/wiki/${encodeURIComponent(p.title)}`,
    }));
}
/** «Castillo de San Jorge (Lisboa)» → «Castillo de San Jorge». */
const bare = (title: string) => title.replace(/ \([^)]*\)$/, '');
/** Lo que es, sin repetir el nombre: «La basílica da Estrela es una iglesia…» → «Una iglesia…». */
const summary = (sentence = '') => {
  const t = sentence.replace(/\s*[([][^)\]]*[)\]]/g, '');
  const is = /\b(?:es|son|se trata de)\s+((?:un|una|el|la|los|las|uno|unos|unas)\s.+)/i.exec(t)?.[1] ?? t;
  return cap(is.length > 110 ? `${is.slice(0, 107).replace(/[\s,;]+\S*$/, '')}…` : is.replace(/\.$/, ''));
};

export interface Guide {
  text: string;
  source: 'Wikivoyage' | 'Wikipedia';
  url: string;
}
async function guideText(destination: string): Promise<string> {
  const r = await wiki('es.wikivoyage.org', `prop=extracts&explaintext=1&redirects=1&titles=${encodeURIComponent(destination.split(',')[0]!.trim())}`);
  return r.query?.pages?.[0]?.extract ?? '';
}
export async function guide(destination: string): Promise<Guide | null> {
  const title = encodeURIComponent(destination.split(',')[0]!.trim());
  for (const [host, source, max] of [
    ['es.wikivoyage.org', 'Wikivoyage', 9000],
    ['es.wikipedia.org', 'Wikipedia', 1500],
  ] as const) {
    const intro = source === 'Wikipedia' ? '&exintro=1' : '';
    const r = await wiki(
      host,
      `prop=extracts%7Cinfo&inprop=url&explaintext=1&exsectionformat=wiki${intro}&redirects=1&titles=${title}`,
    );
    const p = r.query?.pages?.[0];
    if (p && !p.missing && (p.extract ?? '').length > 200)
      return { text: wikiToMarkdown(p.extract!.slice(0, max)), source, url: p.fullurl ?? `https://${host}` };
  }
  return null;
}
export const wikiToMarkdown = (t: string) =>
  t
    .replace(/^=+\s*(.+?)\s*=+$/gm, (m, h: string) => (m.startsWith('===') ? `\n### ${h}\n` : `\n## ${h}\n`))
    // Los apartados que se quedan sin contenido no aportan nada.
    .replace(/^#{2,3} .+\n+(?=#{2,3} |$(?![\s\S]))/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** Foto principal del destino en Wikipedia, para usarla de portada. */
export async function destinationPhoto(destination: string): Promise<{ blob: Blob; credit: string } | null> {
  const r = await wiki(
    'es.wikipedia.org',
    `prop=pageimages%7Cinfo&inprop=url&piprop=thumbnail&pithumbsize=1280&redirects=1&titles=${encodeURIComponent(
      destination.split(',')[0]!.trim(),
    )}`,
  );
  const p = r.query?.pages?.[0];
  const src = p?.thumbnail?.source;
  if (!src || /\.svg/i.test(src)) return null;
  const img = await fetch(src, { signal: AbortSignal.timeout(30000) }).catch(() => undefined);
  if (!img?.ok) return null;
  return { blob: await img.blob(), credit: p?.fullurl ?? src };
}

/* ---------- Cambio de moneda ---------- */

const CURRENCIES = [
  'EUR', 'USD', 'GBP', 'CHF', 'JPY', 'MXN', 'ARS', 'COP', 'CLP', 'PEN', 'BRL', 'UYU', 'CRC', 'DOP', 'CUP', 'CAD', 'AUD', 'NZD',
  'MAD', 'EGP', 'TND', 'ZAR', 'KES', 'TZS', 'TRY', 'AED', 'ILS', 'JOD', 'INR', 'NPR', 'LKR', 'THB', 'VND', 'KHR', 'LAK', 'IDR',
  'MYR', 'SGD', 'PHP', 'CNY', 'HKD', 'TWD', 'KRW', 'SEK', 'NOK', 'DKK', 'ISK', 'PLN', 'CZK', 'HUF', 'RON', 'BGN', 'RSD', 'ALL', 'GEL',
];
export const currencies = (first?: string) =>
  first && CURRENCIES.includes(first) ? [first, ...CURRENCIES.filter((c) => c !== first)] : CURRENCIES;
export const currencyName = (c: string) => {
  try {
    return new Intl.DisplayNames('es', { type: 'currency' }).of(c) ?? c;
  } catch {
    return c;
  }
};

const cache = new Map<string, Promise<Record<string, number>>>();
export function rates(base: string): Promise<Record<string, number>> {
  let p = cache.get(base);
  if (!p) {
    p = json<{ rates: Record<string, number> }>(`https://open.er-api.com/v6/latest/${base}`)
      .catch(() => json<{ rates: Record<string, number> }>(`https://api.frankfurter.dev/v1/latest?base=${base}`))
      .then((r) => ({ ...r.rates, [base]: 1 }));
    p.catch(() => cache.delete(base));
    cache.set(base, p);
  }
  return p;
}
/** Cuántas unidades de `to` vale una unidad de `from`. */
export async function rate(from: string, to: string): Promise<number> {
  if (from === to) return 1;
  const r = (await rates(to))[from];
  if (!r) throw new NetError(`No hay cambio disponible de ${from} a ${to}`);
  return 1 / r;
}
