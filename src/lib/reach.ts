import { airport, airports, distanceKm, nearestAirport, type Airport } from './airports';

/*
 * Buscando lo más barato se vuela desde y hasta cualquier aeropuerto al que se pueda ir por tierra.
 * Las distancias por carretera las da el mismo servidor que calcula los viajes en coche.
 */
const TABLE = 'https://routing.openstreetmap.de/routed-car/table/v1/driving';

interface Point {
  lat: number;
  lon: number;
}
/** Kilómetros por carretera hasta cada aeropuerto. El primero es el del viaje; los demás, de cerca a lejos. */
export type Reach = Map<string, number>;

/** De línea recta a carretera, cuando no se sabe el camino. */
const ROAD = 1.25;
/** Hasta aquí no cuesta casi nada ir a un aeropuerto. */
const BESIDE = 20;
/** Hasta aquí es un aeropuerto de esa ciudad, como Stansted, Beauvais o Bérgamo: su traslado se paga en cualquier viaje. */
export const USUAL = 100;
/** Euros que cuesta, más o menos, ese trayecto en autobús o tren para todos. Es a la alza: los que llevan a aeropuertos son caros. */
export const hopCost = (km: number, people: number) => (km <= BESIDE ? 0 : (4 + km * 0.08) * people);
export const roadKm = (a: Point, b: Point) => distanceKm(a.lat, a.lon, b.lat, b.lon) * ROAD;

const BRITISH = new Set(['GB', 'IE', 'IM']);
/** Los que caben en una pregunta a los buscadores. */
const MOST = 20;

interface Table {
  distances?: (number | null)[][];
  durations?: (number | null)[][];
  destinations?: { distance: number }[];
}
/** Quita los que están al otro lado del mar o a los que no llega ninguna carretera. */
export function byRoad(list: Airport[], t: Table, max: number, country?: string): [string, number][] {
  return list.flatMap((a, i): [string, number][] => {
    const km = (t.distances?.[0]?.[i + 1] ?? Infinity) / 1000;
    const hours = (t.durations?.[0]?.[i + 1] ?? Infinity) / 3600;
    // Un ferri se nota en que se va despacio durante muchos kilómetros. El tren del canal de la Mancha, no.
    const sea = (km > 90 && km / hours < 60) || (!!country && BRITISH.has(country) !== BRITISH.has(a.country));
    const lost = (t.destinations?.[i + 1]?.distance ?? 0) > 3000;
    return km <= max && !sea && !lost ? [[a.code, km]] : [];
  });
}

const memo = new Map<string, Promise<Reach>>();
/** Aeropuertos a los que se puede ir por carretera desde un punto, a `max` km como mucho. */
export function reach(at: Point, max: number, own: string): Promise<Reach> {
  const key = [at.lat, at.lon, max, own].join();
  const had = memo.get(key);
  if (had) return had;
  const look = async (): Promise<Reach> => {
    const all = (await airports()).map((a) => ({ a, d: distanceKm(at.lat, at.lon, a.lat, a.lon) })).filter((x) => x.d <= max).sort((x, y) => x.d - y.d).slice(0, 60);
    const near = all.map((x) => x.a);
    const url = `${TABLE}/${[at, ...near].map((p) => `${p.lon.toFixed(4)},${p.lat.toFixed(4)}`).join(';')}?sources=0&annotations=duration,distance`;
    const country = (await nearestAirport(at.lat, at.lon))?.country;
    let found: [string, number][] | undefined;
    // Sin respuesta, un segundo intento; y si tampoco, valen los de alrededor, como en los demás niveles.
    for (let n = 0; n < 2 && near.length && !found; n++) {
      const r = await fetch(url, { signal: AbortSignal.timeout(6000) }).catch(() => undefined);
      const t = r?.ok ? ((await r.json().catch(() => undefined)) as Table | undefined) : undefined;
      if (t?.distances) found = byRoad(near, t, max, country);
    }
    if (!found) memo.delete(key);
    found ??= all.filter((x) => x.d < 85).map((x) => [x.a.code, x.d * ROAD]);
    const mine = await airport(own);
    const first = found.find(([c]) => c === own)?.[1] ?? (mine ? roadKm(at, mine) : 0);
    // Si no caben todos, antes uno grande que uno pequeño algo más cerca.
    const big = new Set(near.filter((a) => a.large).map((a) => a.code));
    const rest = found.filter(([c]) => c !== own).sort((x, y) => x[1] - (big.has(x[0]) ? 100 : 0) - (y[1] - (big.has(y[0]) ? 100 : 0)));
    return new Map([[own, first], ...rest.slice(0, MOST - 1).sort((x, y) => x[1] - y[1])]);
  };
  const got = look();
  memo.set(key, got);
  got.catch(() => memo.delete(key));
  return got;
}

export interface Sides {
  home: Reach;
  there: Reach;
}
/** Los aeropuertos de los dos lados. Uno que esté entre medias cuenta en el que quede más cerca. */
export async function sides(from: Point, to: Point, origin: string, landing: string): Promise<Sides> {
  // En un vuelo largo compensa ir más lejos a cogerlo.
  const long = distanceKm(from.lat, from.lon, to.lat, to.lon) > 3000;
  const [home, there] = await Promise.all([reach(from, long ? 600 : 400, origin), reach(to, long ? 300 : 200, landing)]);
  const only = (a: Reach, b: Reach, own: string, other: string): Reach => new Map([...a].filter(([c, km]) => c === own || (c !== other && !(b.get(c)! < km))));
  return { home: only(home, there, origin, landing), there: only(there, home, landing, origin) };
}

/** Códigos de ciudad que lastminute.com entiende: una pregunta vale por todos sus aeropuertos. */
const CITY: Record<string, string> = Object.fromEntries(
  ['LON LHR LGW STN LTN LCY SEN', 'PAR CDG ORY BVA', 'ROM FCO CIA', 'MIL MXP LIN BGY', 'BRU BRU CRL', 'STO ARN BMA NYO VST', 'NYC JFK LGA EWR', 'TYO HND NRT', 'BUE EZE AEP'].flatMap((l) => {
    const [city, ...codes] = l.split(' ') as [string, ...string[]];
    return codes.map((c) => [c, city]);
  }),
);
export const cityCodes = (codes: string[]) => [...new Set(codes.map((c) => CITY[c] ?? c))];
