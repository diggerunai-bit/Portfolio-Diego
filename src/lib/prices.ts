import { airlineName } from './airlines';
import { airports, distanceKm, fold } from './airports';
import { NetError, rate } from './api';
import { parseNumber } from './budget';
import { findHotels } from './hotels';
import { callTool, KIWI, LASTMINUTE, safe, TRIVAGO, type ToolResult } from './mcp';
import { cityCodes, hopCost, roadKm, type Reach, type Sides } from './reach';
import type { Flight, Leg, Level, Stay } from './types';

/*
 * Vuelos de Kiwi.com y lastminute.com y alojamiento de trivago y lastminute.com, con precios del momento.
 * Las condiciones de Kiwi.com no permiten el uso comercial.
 */
/* ---------- Vuelos ---------- */

export interface FlightQuery {
  /** Uno o, separados por comas, varios. */
  from: string;
  /** Uno o varios códigos: en muchas ciudades el aeropuerto barato no es el más cercano. */
  to: string[];
  start: string;
  end?: string;
  adults: number;
  level: Level;
  currency: string;
  /** Lo que se puede gastar en vuelos, en `currency`. */
  cap?: number;
}
interface KiwiSegment {
  carrier: string;
  carrierName: string;
  flightNumber: string;
}
interface KiwiLeg {
  from: string;
  to: string;
  departureTime: string;
  arrivalTime: string;
  durationSeconds: number;
  stops: number;
  segments: KiwiSegment[];
}
interface KiwiTrip {
  id: string;
  price: number;
  bookingUrl: string;
  baggage?: { personalItem?: number; cabinBag?: number; checkedBag?: number };
  outbound: KiwiLeg;
  inbound?: KiwiLeg;
}

const leg = (l: KiwiLeg): Leg => ({
  from: l.from, to: l.to, dep: l.departureTime.slice(0, 16), arr: l.arrivalTime.slice(0, 16),
  minutes: Math.round(l.durationSeconds / 60), stops: l.stops,
  airlines: [...new Set(l.segments.map((s) => airlineName(s.carrier, s.carrierName)))].join(' y '),
  numbers: l.segments.map((s) => s.flightNumber).join(', '),
});
export const dmy = (iso: string) => iso.split('-').reverse().join('/');

async function kiwi(q: FlightQuery, cabin: 'M' | 'C', direct = false, currency = q.currency): Promise<Flight[]> {
  const r = await callTool(KIWI, 'Kiwi.com', 'search-flight', {
    flyFrom: q.from, flyTo: q.to.join(','), departureDate: dmy(q.start), ...(q.end ? { returnDate: dmy(q.end) } : {}),
    adults: q.adults, cabinClass: cabin, currency, locale: 'es', ...(direct ? { max_sector_stopovers: 0 } : {}), ...(q.level === 'barato' ? { sort: 'price' } : {}),
  });
  const s = r.structuredContent as { currency?: string; itineraries?: KiwiTrip[] } | undefined;
  const list = (s?.itineraries ?? []).filter((i) => i.price > 0 && safe(i.bookingUrl) && (!q.end || i.inbound));
  // Kiwi.com no trabaja con todas las monedas.
  if (!list.length) return currency === 'EUR' || direct ? [] : kiwi(q, cabin, false, 'EUR');
  const paid = s?.currency || currency;
  const fx = await rate(paid, q.currency);
  return list.map((i) => ({
    id: i.id, price: i.price, currency: paid, rate: fx, link: i.bookingUrl, out: leg(i.outbound), back: i.inbound && leg(i.inbound),
    seller: 'Kiwi.com', bags: { small: i.baggage?.personalItem ?? 0, cabin: i.baggage?.cabinBag ?? 0, hold: i.baggage?.checkedBag ?? 0 },
  }));
}

export async function findFlights(q: FlightQuery): Promise<Flight[]> {
  if (q.adults > 9) throw new NetError('Los buscadores de vuelos llegan a 9 personas como máximo');
  if (q.level === 'lujo') {
    // En lujo se mira primero business; si no cabe en el presupuesto, turista.
    const first = await kiwi(q, 'C').catch((): Flight[] => []);
    if (first.length && (!q.cap || Math.min(...first.map((f) => f.price * f.rate)) <= q.cap)) return rankFlights(first, q.level, q.cap);
  }
  // Ningún buscador tiene todas las aerolíneas ni siempre el mejor precio: se pregunta a los dos a la vez y vale con que conteste uno.
  let failure: unknown;
  const [any, direct, ...more] = await Promise.all([
    kiwi(q, 'M').catch((e: unknown): Flight[] => ((failure = e), [])),
    // Kiwi.com solo manda los 15 que le parecen mejores, casi siempre los baratos: los directos se piden aparte.
    kiwi(q, 'M', true).catch((): Flight[] => []),
    ...(await worth(q.from, q.to)).map((to) => lastminute(q, to).catch((): Flight[] => [])),
  ]);
  const list = cheapest([...any, ...direct, ...more.flat()]);
  if (!list.length && failure) throw failure;
  return rankFlights(list, q.level, q.cap);
}

/** Aeropuertos a los que se llega sin mucho rodeo: el del viaje y los de alrededor. */
const close = (r: Reach) => [...r].filter(([, km], i) => !i || km <= 100).map(([c]) => c);
/**
 * Buscando lo más barato: todas las aerolíneas de los dos buscadores y todos los aeropuertos a los que se puede ir por
 * carretera, de los dos lados. Devuelve lo encontrado sin elegir: falta sumar lo que cuesta ir a cada aeropuerto.
 */
export async function findCheapest(q: Omit<FlightQuery, 'from' | 'to' | 'level' | 'cap'>, { home, there }: Sides): Promise<Flight[]> {
  if (q.adults > 9) throw new NetError('Los buscadores de vuelos llegan a 9 personas como máximo');
  const [from, to] = [[...home.keys()], [...there.keys()]];
  // Kiwi.com manda los quince más baratos. Se pregunta por capas para que los de lejos no tapen a los de casa, que ahorran el traslado.
  const layers = [[from.slice(0, 1), close(there)], [close(home), close(there)], [from, to]].map(([a, b]) => [a!.join(), b!.join()] as const);
  const kiwis = layers.filter(([a, b], i) => !layers.slice(0, i).some(([x, y]) => x === a && y === b));
  // lastminute.com va de uno en uno: a fondo desde el de siempre y, desde los demás, antes los grandes y más cercanos.
  const all = await airports().catch(() => []);
  const cities = cityCodes(to).slice(0, 5);
  const big = (c: string) => +!!all.find((x) => x.code === c)?.large;
  const others = from.slice(1).sort((a, b) => big(b) - big(a)).slice(0, 3);
  const pairs = [...cities.map((b) => [from[0]!, b]), ...others.flatMap((a) => cities.slice(0, 2).map((b) => [a, b]))] as [string, string][];
  let failure: unknown;
  const query = (a: string): FlightQuery => ({ ...q, from: a, to: [], level: 'barato' });
  const sides = { home, there };
  const loose = q.end ? singles(q, q.end, sides) : undefined;
  const lists = await Promise.all([
    ...kiwis.map(([a, b]) => kiwi({ ...query(a), to: b.split(',') }, 'M').catch((e: unknown): Flight[] => ((failure = e), []))),
    ...pairs.map(([a, b]) => lastminute(query(a), b).catch((): Flight[] => [])),
  ]);
  const list = cheapest(lists.flat());
  if (!list.length && failure) throw failure;
  return loose ? [...list, ...apart(...(await loose), sides, q.adults, await rate('EUR', q.currency).catch(() => 1), list)] : list;
}
/** Los billetes sueltos de ida y los de vuelta, de los dos buscadores. */
async function singles(q: Omit<FlightQuery, 'from' | 'to' | 'level' | 'cap'>, end: string, { home, there }: Sides): Promise<[Flight[], Flight[]]> {
  const [near, far] = [[...home.keys()], [...there.keys()]];
  const cities = cityCodes(far).slice(0, 3);
  const one = (from: string, to: string[], start: string): FlightQuery => ({ ...q, start, end: undefined, from, to, level: 'barato' });
  const quiet = (p: Promise<Flight[]>) => p.catch((): Flight[] => []);
  const [out, back] = await Promise.all([
    Promise.all([
      quiet(kiwi(one(near[0]!, close(there), q.start), 'M')), ...(near.length > 1 || close(there).length < far.length ? [quiet(kiwi(one(near.join(), far, q.start), 'M'))] : []),
      ...cities.map((c) => quiet(lastminute(one(near[0]!, [], q.start), c))),
    ]),
    Promise.all([
      quiet(kiwi(one(close(there).join(), near.slice(0, 1), end), 'M')), ...(near.length > 1 || close(there).length < far.length ? [quiet(kiwi(one(far.join(), near, end), 'M'))] : []),
      ...cities.map((c) => quiet(lastminute(one(c, [], end), near[0]!))),
    ]),
  ]);
  return [out.flat(), back.flat()];
}
/**
 * Ida y vuelta en dos billetes sueltos, cada uno de quien lo tenga más barato y del aeropuerto que sea. Solo los que
 * mejoran a los que ya vienen juntos.
 */
export function apart(out: Flight[], back: Flight[], { home, there }: Sides, adults: number, euros: number, whole: Flight[]): Flight[] {
  // Con lo que cuesta ir a cada aeropuerto, que es como se van a comparar luego.
  const road = (l: Leg) => (hopCost(home.get(l.from) ?? home.get(l.to) ?? 0, adults) + hopCost(there.get(l.to) ?? there.get(l.from) ?? 0, adults)) * euros;
  const single = (f: Flight) => f.price * f.rate + road(f.out);
  const best = (list: Flight[]) => cheapest(list).sort((a, b) => single(a) - single(b)).slice(0, 4);
  const real = (f: Flight) => f.price * f.rate + road(f.out) + (f.back ? road(f.back) : 0);
  const least = Math.min(...whole.map(real));
  return pairs(best(out), best(back)).filter((f) => real(f) < least - 1).sort((a, b) => real(a) - real(b)).slice(0, 3);
}
/** Todas las parejas de ida y vuelta posibles. */
function pairs(out: Flight[], back: Flight[]): Flight[] {
  return out
    .flatMap((a) => back.filter((b) => b.out.dep > a.out.arr).map((b): Flight => ({
      ...a, id: `${a.id}+${b.id}`, price: Math.round((a.price + (b.price * b.rate) / a.rate) * 100) / 100, back: b.out,
      seller: [...new Set([a.seller, b.seller])].join(' y '), apart: { price: b.price, currency: b.currency, rate: b.rate, link: b.link, seller: b.seller!, first: a.seller! },
      bags: { small: Math.min(a.bags.small, b.bags.small), cabin: Math.min(a.bags.cabin, b.bags.cabin), hold: Math.min(a.bags.hold, b.bags.hold) },
    })));
}

interface LastminuteFlight {
  proposal_id: string;
  total_price: number;
  currency: string;
  website_link: string;
  legs: { from: string; to: string; departure: string; arrival: string; duration_minutes: number; stops: number; flights: string[]; checked_bag_included?: boolean; cabin_bag_included?: boolean }[];
}
export function readLastminute(s: { success?: boolean; flights?: LastminuteFlight[] } | undefined, q: Pick<FlightQuery, 'end' | 'adults' | 'currency'>, fx: (from: string) => number): Flight[] {
  const one = (l: LastminuteFlight['legs'][number]): Leg => ({
    // Las horas llevan su zona detrás: lo que cuenta es la del reloj de cada aeropuerto.
    from: l.from, to: l.to, dep: l.departure.slice(0, 16), arr: l.arrival.slice(0, 16), minutes: l.duration_minutes, stops: l.stops,
    airlines: [...new Set(l.flights.map((n) => airlineName(n.slice(0, 2))))].join(' y '), numbers: l.flights.join(', '),
  });
  return (s?.flights ?? [])
    .filter((f) => f.total_price > 0 && safe(f.website_link) && f.legs.length === (q.end ? 2 : 1))
    .map((f) => ({
      id: `lm-${f.proposal_id}`, price: f.total_price, currency: f.currency, rate: fx(f.currency), link: f.website_link, seller: 'lastminute.com', out: one(f.legs[0]!), back: f.legs[1] && one(f.legs[1]),
      bags: { small: q.adults, cabin: f.legs.every((l) => l.cabin_bag_included) ? q.adults : 0, hold: f.legs.every((l) => l.checked_bag_included) ? q.adults : 0 },
    }));
}
/**
 * lastminute.com busca aeropuerto a aeropuerto. En vuelos largos tarda más y a los pequeños solo se llega con escala: se dejan fuera.
 * En los cortos se mira en todos, que en Ciampino, Beauvais o Charleroi es donde están los baratos.
 */
async function worth(from: string, to: string[]): Promise<string[]> {
  const all = await airports().catch(() => []);
  const [a, b] = [from, to[0]].map((c) => all.find((x) => x.code === c));
  if (!a || !b || distanceKm(a.lat, a.lon, b.lat, b.lon) < 4000) return to;
  return to.filter((c, i) => !i || all.find((x) => x.code === c)?.large);
}
async function lastminute(q: FlightQuery, to: string): Promise<Flight[]> {
  // Tarda de uno a seis segundos, y hasta diez en vuelos largos. Si se atasca, no se le espera más.
  const r = await callTool(LASTMINUTE, 'lastminute.com', 'search_flights', {
    departure: q.from, arrival: to, start_date: q.start, ...(q.end ? { end_date: q.end } : {}), adults: q.adults, language: 'es', sort: 'price', max_results: 20,
  }, 12000);
  const s = r.structuredContent as Parameters<typeof readLastminute>[0];
  const paid = s?.flights?.[0]?.currency;
  const fx = paid ? await rate(paid, q.currency) : 1;
  return readLastminute(s, q, () => fx);
}

const sameFlight = (f: Flight) => [f.out, f.back].map((l) => l && `${l.numbers.replace(/\s|(?<=^|,|\D)0+(?=\d)/g, '')} ${l.dep}`).join('|');
/** Los `n` primeros, sin que una sola aerolínea con muchos horarios tape a las demás. */
export function varied(list: Flight[], n: number): Flight[] {
  const count = new Map<string, number>();
  const nth = (f: Flight) => {
    // Los billetes sueltos van en su grupo: no quitan sitio a los de ida y vuelta de la misma compañía.
    const who = f.apart ? 'sueltos' : f.out.airlines;
    const k = (count.get(who) ?? 0) + 1;
    count.set(who, k);
    return k;
  };
  const extra = new Set(list.filter((f) => nth(f) > 2));
  const keep = new Set([...list.filter((f) => !extra.has(f)), ...extra].slice(0, n));
  return list.filter((f) => keep.has(f));
}
/** El mismo vuelo sale en varios sitios: se queda el de menor precio. */
export function cheapest(list: Flight[]): Flight[] {
  const best = new Map<string, Flight>();
  for (const f of list) {
    const key = sameFlight(f);
    const had = best.get(key);
    if (!had || f.price * f.rate < had.price * had.rate) best.set(key, f);
  }
  return [...best.values()];
}

/** Cuánto se está dispuesto a pagar de más, en proporción al más barato, por llegar antes y a buenas horas. */
const COMFORT: Record<Level, number> = { barato: 0, mochilero: 0.12, medio: 0.35, comodo: 0.7, lujo: 1 };
const awkward = (l: Leg) => (l.dep.slice(11) < '07:00' ? 1 : 0) + (l.arr.slice(11) >= '23:00' || l.arr.slice(11) < '06:00' ? 1 : 0);
/** Salidas tan pronto que hay que ir al aeropuerto de noche. Se dicen, porque el precio solo no lo cuenta. */
export function earlyStarts(f: Flight): string[] {
  const two = (n: number) => String(n).padStart(2, '0');
  return ([['ida', f.out], ['vuelta', f.back]] as const).flatMap(([name, l]) => {
    const at = l?.dep.slice(11, 16);
    if (!at || at >= '07:00') return [];
    const there = (+at.slice(0, 2) * 60 + +at.slice(3) + 22 * 60) % 1440;
    return [`La ${name} sale a las ${at}: hay que estar en el aeropuerto sobre las ${two(Math.floor(there / 60))}:${two(there % 60)}${there > 1200 ? ' del día anterior' : ''}.`];
  });
}
const minutes = (f: Flight) => f.out.minutes + (f.back?.minutes ?? 0);

export function rankFlights(list: Flight[], level: Level, cap?: number): Flight[] {
  const cost = (f: Flight) => f.price * f.rate;
  const cheap = Math.min(...list.map(cost));
  const fast = Math.min(...list.map(minutes));
  const score = (f: Flight) => {
    const slow = Math.min(minutes(f) / fast - 1, 3);
    // La comodidad no justifica salirse del presupuesto.
    const over = cap ? Math.max(0, cost(f) / cap - 1) * 3 : 0;
    return cost(f) / cheap + over + COMFORT[level] * (slow + 0.4 * (awkward(f.out) + (f.back ? awkward(f.back) : 0))) + minutes(f) * 1e-7;
  };
  return list.map((f) => [score(f), f] as const).sort((a, b) => a[0] - b[0]).map(([, f]) => f);
}

/** Aeropuertos a los que se puede volar para ir a un sitio: el del viaje y los que haya alrededor. */
export async function airportsFor(code: string, lat: number, lon: number): Promise<string[]> {
  const near = (await airports())
    .map((a) => ({ code: a.code, d: distanceKm(lat, lon, a.lat, a.lon) }))
    .filter((a) => a.d < 85 && a.code !== code)
    .sort((a, b) => a.d - b.d);
  return [code, ...near.slice(0, 5).map((a) => a.code)];
}

/* ---------- Alojamiento ---------- */

export interface StayQuery {
  lat: number;
  lon: number;
  from: string;
  to: string;
  nights: number;
  adults: number;
  level: Level;
  currency: string;
  /** Precio máximo por noche, en `currency`. */
  cap?: number;
  /** Buscando lo más barato se pregunta también por el nombre del destino: salen hoteles que alrededor de un punto no. */
  name?: string;
  /** Aeropuerto en el que se aterriza, si queda lejos del destino: se mira también alrededor. */
  gate?: { code: string; name: string; lat: number; lon: number };
  /** Aeropuerto del destino, por si el buscador no conoce la ciudad por su nombre. */
  port?: string;
}
interface TrivagoDeal {
  advertiser: string;
  price_per_stay: string;
  currency: string;
  deal_url: string;
  price_attributes?: { id: string; name: string }[];
}
interface TrivagoStay {
  accommodation_id: string;
  accommodation_name: string;
  hotel_rating?: number;
  country_city?: string;
  review_rating?: string;
  review_count?: string;
  latitude: number;
  longitude: number;
  main_image?: string;
  deals?: TrivagoDeal[];
}
const TRIVAGO_CURRENCIES =
  'AED ARS AUD AZN BGN BHD BRL CAD CHF CLP CNY COP CZK DKK DZD EGP EUR GBP HKD HRK HUF IDR ILS INR JOD JPY KRW KWD KZT LBP MAD MDL MXN MYR NGN NOK NZD OMR PEN PHP PLN QAR RON RSD RUB SAR SEK SGD THB TND TRY TWD UAH USD UYU VND ZAR'.split(' ');
const PERKS = ['freeCancellation', 'breakfastIncluded', 'halfBoard', 'fullBoard', 'allInclusive', 'payAtProperty'];
const STARS: Partial<Record<Level, object>> = { comodo: { '4star': true, '5star': true }, lujo: { '5star': true } };

/** "1.286 €" → 1286. */
export const amount = (s: string) => parseNumber(s.replace(/[^\d.,]/g, '').replace(/^[.,]+|[.,]+$/g, ''));

export function readStays(r: ToolResult, q: Pick<StayQuery, 'lat' | 'lon' | 'from' | 'to'>, fx: number): Stay[] {
  const list = (r.structuredContent as { accommodations?: TrivagoStay[] } | undefined)?.accommodations ?? [];
  const photos = new Map<string, string>();
  r.content?.forEach((c, i, all) => {
    const id = /accommodation_id: ([\w-]+)/.exec(c.text ?? '')?.[1];
    const next = all[i + 1];
    if (id && next?.type === 'image' && next.data) photos.set(id, `data:${next.mimeType ?? 'image/jpeg'};base64,${next.data}`);
  });
  return list.flatMap((h) => {
    // Los precios solo para socios no los puede reservar cualquiera.
    const deals = (h.deals ?? [])
      .filter((d) => safe(d.deal_url) && !d.price_attributes?.some((a) => a.id === 'trivagoMemberExclusive'))
      .map((d) => ({ d, price: amount(d.price_per_stay) ?? 0 }))
      .filter((x) => x.price > 0)
      .sort((a, b) => a.price - b.price);
    const best = deals[0];
    if (!best) return [];
    const stay: Stay = {
      id: h.accommodation_id, name: h.accommodation_name, area: h.country_city ?? '', price: best.price, currency: best.d.currency, rate: fx,
      link: best.d.deal_url, seller: best.d.advertiser, stars: h.hotel_rating ?? 0, score: Number(h.review_rating) || 0,
      reviews: Number((h.review_count ?? '').replace(/\D/g, '')) || 0,
      perks: (best.d.price_attributes ?? []).filter((a) => PERKS.includes(a.id)).map((a) => a.name),
      lat: h.latitude, lon: h.longitude, km: distanceKm(q.lat, q.lon, h.latitude, h.longitude), from: q.from, to: q.to,
      // Solo los primeros traen la foto dentro de la respuesta.
      thumb: photos.get(h.accommodation_id) ?? safe(h.main_image),
    };
    return [stay];
  });
}

/**
 * La primera vez que se le pregunta por unas fechas, trivago reúne los precios sobre la marcha, tarda unos ocho segundos
 * y contesta con lo que tenga: faltan hoteles, casi siempre alguno más barato. Al repetir ya está todo, y no cambia.
 * Sin esto, el mismo viaje sale a un precio la primera vez y a otro la siguiente.
 */
export async function settled<T>(once: () => Promise<T>, cold = 4000): Promise<T> {
  const at = Date.now();
  const first = await once();
  return Date.now() - at < cold ? first : once().catch(() => first);
}

/** Lo ya preguntado a trivago en esta misma búsqueda, para no repetirlo. Es quien más tarda, así que se empieza antes de saber cómo se llega. */
export type StayMemo = Map<string, { max?: number; list: Promise<Stay[]> }[]>;

/** Lo que cuesta de más dormir lejos del destino: ir y venir cada día, menos el traslado que ya no hace falta. */
export function commute(bed: Point, q: Pick<StayQuery, 'lat' | 'lon' | 'nights' | 'adults' | 'gate'>): number {
  const daily = hopCost(roadKm(bed, q), q.adults);
  if (!daily) return 0;
  const gate = q.gate ?? q;
  const days = Math.max(1, q.nights - 1);
  return Math.max(0, 2 * (hopCost(roadKm(gate, bed), q.adults) + days * daily - hopCost(roadKm(gate, q), q.adults)));
}
/**
 * El autobús o el metro de cada día si se duerme en las afueras. No se suma al precio, que en cualquier viaje se paga algo por
 * moverse, pero entre dos camas parecidas decide cuál sale mejor de verdad.
 */
export const outskirts = (bed: Point, q: Pick<StayQuery, 'lat' | 'lon' | 'nights' | 'adults'>) =>
  Math.min(20, Math.max(0, roadKm(bed, q) - 5)) * 0.12 * 2 * q.adults * Math.max(1, q.nights - 1);
type Point = { lat: number; lon: number };
/** Dónde se pregunta a trivago: alrededor de un punto o por un nombre. */
interface Zone {
  at: { latitude: number; longitude: number } | { query: string };
  /** Centro y kilómetros: trivago puede entender otra ciudad del mismo nombre. */
  of: Point;
  max: number;
  near?: string;
}
const around = (p: Point) => ({ latitude: p.lat, longitude: p.lon });

/** Ordenados del más al menos recomendable. `over`: no había nada por debajo del tope. */
export async function findStays(q: StayQuery, memo: StayMemo = new Map()): Promise<{ list: Stay[]; over: boolean }> {
  const currency = TRIVAGO_CURRENCIES.includes(q.currency) ? q.currency : 'EUR';
  const fx = await rate(currency, q.currency);
  const usual = Math.min(6, Math.ceil(q.adults / 2));
  const search = async (cap?: number, stars?: object, rooms = usual, at: Zone['at'] = around(q)): Promise<Stay[]> => {
    const key = JSON.stringify([at, q.from, q.to, q.adults, rooms, currency, stars]);
    const max = cap && Math.max(1, Math.round(cap / fx));
    const asked = memo.get(key) ?? [];
    memo.set(key, asked);
    const same = asked.find((a) => a.max === max);
    if (same) return same.list;
    // De una lista con un tope mayor se saca la de uno menor, si quedan donde elegir. Para lo más barato no vale: puede haber más por debajo.
    if (max && q.level !== 'barato')
      for (const a of asked)
        if (a.max && a.max > max) {
          const all = await a.list.catch(() => undefined);
          const fit = all?.filter((s) => s.price / q.nights <= max);
          if (fit && (fit.length > 5 || !all!.length)) return fit;
        }
    const one = { max, list: ask(max, stars, rooms, at) };
    asked.push(one);
    // Un fallo no se guarda: la próxima vez se vuelve a preguntar.
    one.list.catch(() => asked.splice(asked.indexOf(one), 1));
    return one.list;
  };
  const ask = async (max: number | undefined, stars: object | undefined, rooms: number, at: Zone['at']) => {
    const once = () =>
      callTool(TRIVAGO, 'trivago', 'query' in at ? 'trivago-accommodation-search' : 'trivago-accommodation-radius-search', {
        ...at, arrival: q.from, departure: q.to, adults: q.adults, rooms,
        country: 'ES', currency, language: 'ES_ES',
        ...(stars ? { hotel_rating: stars } : {}),
        ...(max ? { price_range: { budgetType: 'PRICE_PER_NIGHT', maxPrice: max } } : {}),
      });
    return readStays(await settled(once), q, fx);
  };
  if (q.level === 'barato') {
    const { gate } = q;
    const zones: Zone[] = [
      { at: around(q), of: q, max: 40 },
      ...(q.name ? [{ at: { query: q.name }, of: q, max: 40 }] : []),
      // Cerca de un aeropuerto cada forma de preguntar encuentra unos hoteles distintos.
      ...(gate ? [around(gate), { query: `${gate.name} airport` }, { query: gate.code }].map((at): Zone => ({ at, of: gate, max: 25, near: gate.name })) : []),
    ];
    // trivago no ordena por precio, pero sí pone tope: se baja al precio más bajo visto hasta que no sale nada menor.
    const lowest = async ({ at, of, max, near }: Zone, rooms: number) => {
      const seen = new Map<string, Stay>();
      for (let low = Infinity, n = 0; n < 6; n++) {
        const found = await search(n ? Math.ceil(low / q.nights) * fx : undefined, undefined, rooms, at).catch((e: unknown) => {
          if (!n) throw e;
          return [];
        });
        const list = found.filter((s) => distanceKm(of.lat, of.lon, s.lat, s.lon) <= max);
        for (const s of list) {
          const extra = commute(s, q) * (await euros);
          seen.set(s.id, { ...s, ...(rooms === usual ? {} : { rooms }), ...(near ? { near } : {}), ...(extra ? { extra } : {}) });
        }
        const least = Math.min(...list.map((s) => s.price));
        if (!(least < low)) break;
        low = least;
      }
      return [...seen.values()];
    };
    const euros = rate('EUR', q.currency).catch(() => 1);
    // Varios en la misma habitación suele salir mejor que repartirse de dos en dos, pero no siempre.
    const rooms = [...new Set([usual, Math.min(6, Math.ceil(q.adults / 4))])];
    // El segundo buscador: ninguno tiene todos los hoteles ni siempre el mejor precio.
    const other = async (n: number, gate?: StayQuery['gate']): Promise<Stay[]> => {
      const key = JSON.stringify(['lastminute', gate?.code, q.from, q.to, q.adults, n]);
      const had = memo.get(key)?.[0];
      const list = had?.list ?? findHotels(q, n, gate);
      if (!had) {
        memo.set(key, [{ list }]);
        list.catch(() => memo.delete(key));
      }
      return Promise.all((await list).map(async (s) => {
        const extra = commute(s, q) * (await euros);
        return { ...s, ...(n === usual ? {} : { rooms: n }), ...(gate ? { near: gate.name } : {}), ...(extra ? { extra } : {}) };
      }));
    };
    const tries = await Promise.allSettled([
      ...zones.flatMap((z) => rooms.map((n) => lowest(z, n))),
      ...rooms.flatMap((n) => [other(n), ...(gate ? [other(n, gate)] : [])]),
    ]);
    const ok = tries.flatMap((t) => (t.status === 'fulfilled' ? [t.value] : []));
    // Sin ninguna cama y con algún fallo, no se puede decir que no haya.
    const bad = tries.find((t) => t.status === 'rejected');
    if (bad && !ok.flat().length) throw bad.reason;
    const best = new Map<string, Stay>();
    const paid = (s: Stay) => s.price * s.rate;
    for (const s of ok.flat()) if (!(paid(best.get(s.id) ?? s) < paid(s))) best.set(s.id, s);
    const ride = await euros;
    const real = (s: Stay) => paid(s) + (s.extra ?? outskirts(s, q) * ride);
    return { list: distinct([...best.values()].sort((a, b) => real(a) - real(b) || b.score - a.score)), over: false };
  }
  const stars = STARS[q.level];
  let list = await search(q.cap, stars);
  // Si no hay de esa categoría dentro del presupuesto, mejor uno más sencillo que pasarse.
  if (!list.length && stars) list = await search(q.cap);
  if (list.length) return { list: rankStays(list, q.level), over: false };
  if (!q.cap) return { list: [], over: false };
  // Sin tope, trivago enseña los conocidos, no los baratos: se sube el tope poco a poco hasta que aparezca algo.
  for (let cap = q.cap * 1.5, n = 0; !list.length && n < 7; cap *= 1.7, n++) list = await search(cap);
  if (!list.length) list = await search();
  return { list: list.sort((a, b) => a.price - b.price), over: list.length > 0 };
}

/** El mismo hotel sale en los dos buscadores con el nombre algo cambiado: se queda el primero, que es el más barato. */
export function distinct(list: Stay[]): Stay[] {
  const words = (s: Stay) => new Set(fold(s.name).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !/^(hotel|hostel|hostal|the|and|apartments?)$/.test(w)));
  return list.filter((s, i) => {
    const mine = words(s);
    return !list.slice(0, i).some((o) => {
      if (o.seller === s.seller || distanceKm(o.lat, o.lon, s.lat, s.lon) > 0.4) return false;
      const theirs = words(o);
      const [few, many] = mine.size < theirs.size ? [mine, theirs] : [theirs, mine];
      return few.size > 0 && [...few].every((w) => many.has(w));
    });
  });
}

const TASTE: Record<Level, { score: number; price: number; stars: number }> = {
  barato: { score: 0, price: 1, stars: 0 },
  mochilero: { score: 0.6, price: 6, stars: 0 },
  medio: { score: 1, price: 4, stars: 0.15 },
  comodo: { score: 1.2, price: 2, stars: 0.5 },
  lujo: { score: 1.4, price: 0.5, stars: 1 },
};
export function rankStays(list: Stay[], level: Level): Stay[] {
  const mid = [...list].sort((a, b) => a.price - b.price)[Math.floor(list.length / 2)]?.price ?? 1;
  const w = TASTE[level];
  // Una nota con pocas opiniones se acerca a la media: un 10 de tres personas no gana a un 9 de tres mil.
  const fair = (s: Stay) => (s.score * s.reviews + 7.5 * 40) / (s.reviews + 40);
  const score = (s: Stay) => fair(s) * w.score - (s.price / mid) * w.price + s.stars * w.stars - s.km * 0.35;
  return list.map((s) => [score(s), s] as const).sort((a, b) => b[0] - a[0]).map(([, s]) => s);
}
