import { distanceKm } from './airports';
import { NetError, rate } from './api';
import { addDays, daysBetween, today, weekday } from './dates';
import { hopCost } from './reach';
import type { Leg, Level, Ride } from './types';

/*
 * Llegar sin avión: tren, autobús y coche.
 * Los horarios son reales (Transitous, datos abiertos de cada compañía). Los precios no se publican en abierto:
 * se estiman por kilómetro y siempre se enseñan como estimación.
 */
const TRANSITOUS = 'https://api.transitous.org/api/v5/plan';
const OSRM = 'https://routing.openstreetmap.de/routed-car/route/v1/driving';

export interface Point {
  lat: number;
  lon: number;
}
type LandMode = Ride['mode'];

/* ---------- Precio estimado ---------- */

/**
 * Euros por persona y kilómetro de carretera. Tren: precio medio de los corredores de alta velocidad según la CNMC
 * (2.º trimestre de 2026) más IVA. Autobús: precios medios de larga distancia en España.
 * Coche: gasolina para todo el coche, a 6,5 l/100 km y 1,5 €/l. No incluye peajes.
 */
const PER_KM: Record<LandMode, { mid: number; low: number; high: number; min: number }> = {
  tren: { mid: 0.1, low: 0.6, high: 1.6, min: 6 },
  bus: { mid: 0.075, low: 0.7, high: 1.5, min: 5 },
  coche: { mid: 0.1, low: 0.85, high: 1.2, min: 2 },
};
/** Precio estimado en euros para todo el grupo. */
export function estimate(mode: LandMode, km: number, people: number, ways: 1 | 2) {
  const p = PER_KM[mode];
  const units = mode === 'coche' ? Math.ceil(people / 5) : people;
  const mid = Math.max(p.min, km * p.mid) * units * ways;
  return { price: mid, low: mid * p.low, high: mid * p.high };
}

/* ---------- Tren y autobús ---------- */

interface MotisStop {
  name: string;
  lat: number;
  lon: number;
  tz?: string;
}
interface MotisLeg {
  mode: string;
  from: MotisStop;
  to: MotisStop;
  startTime: string;
  endTime: string;
  agencyName?: string;
  agencyUrl?: string;
  displayName?: string;
}
export interface Itinerary {
  legs: MotisLeg[];
}
type Trip = Leg & { site?: string; begin?: Point; end?: Point; off?: number };

const MODES: Record<'tren' | 'bus', string> = {
  tren: 'HIGHSPEED_RAIL,LONG_DISTANCE,NIGHT_RAIL,REGIONAL_FAST_RAIL,REGIONAL_RAIL',
  bus: 'COACH,BUS',
};
/** A la estación se llega por cuenta propia; esos tramos no se cuentan. */
const OWN = new Set(['WALK', 'CAR', 'BIKE', 'RENTAL', 'CAR_PARKING', 'ODM', 'FLEX']);
const COMPANY: [RegExp, string][] = [
  [/^renfe operadora$/i, 'Renfe'], [/^renfe cercan/i, 'Renfe Cercanías'], [/^flixbus/i, 'FlixBus'], [/^flixtrain/i, 'FlixTrain'], [/^sncf/i, 'SNCF'], [/^ouigo/i, 'Ouigo'], [/^cp\b/i, 'CP'],
];
/** «MADRID-CHAMARTIN» → «Madrid-Chamartin». */
const station = (name: string) => (name === name.toUpperCase() ? name.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (x) => x.toUpperCase()) : name);
const company = (name = '') => COMPANY.find(([x]) => x.test(name))?.[1] ?? name;

/** Hora local de la estación, AAAA-MM-DDTHH:mm. */
const localTime = (iso: string, tz?: string) => {
  const f = (timeZone?: string) => new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso)).replace(' ', 'T');
  try {
    return f(tz);
  } catch {
    return f();
  }
};
const clock = (t: string) => +t.slice(11, 13) * 60 + +t.slice(14, 16);

export function readItinerary(i: Itinerary): Trip | undefined {
  const legs = i.legs.filter((l) => !OWN.has(l.mode));
  if (!legs.length) return undefined;
  const long = (l: MotisLeg) => +new Date(l.endTime) - +new Date(l.startTime);
  const main = legs.reduce((a, b) => (long(b) > long(a) ? b : a));
  // El metro, el cercanías o el autobús urbano hasta la estación tampoco son parte del billete.
  const local = (l: MotisLeg) =>
    l !== main && l.agencyName !== main.agencyName && long(l) < 45 * 60e3 && long(l) < long(main) / 2 && distanceKm(l.from.lat, l.from.lon, l.to.lat, l.to.lon) < 25;
  while (local(legs[0]!)) legs.shift();
  while (local(legs.at(-1)!)) legs.pop();
  const [first, last] = [legs[0]!, legs.at(-1)!];
  // Para nombrar el viaje bastan las compañías que hacen una parte importante.
  const who = [...new Set(legs.filter((l) => long(l) > long(main) / 4).map((l) => company(l.agencyName)))].filter(Boolean);
  return {
    from: station(first.from.name), to: station(last.to.name), dep: localTime(first.startTime, first.from.tz), arr: localTime(last.endTime, last.to.tz),
    minutes: Math.round((+new Date(last.endTime) - +new Date(first.startTime)) / 60000), stops: legs.length - 1,
    airlines: who.join(' y '), numbers: legs.map((l) => l.displayName).filter(Boolean).join(', '),
    site: main.agencyUrl?.replace(/^http:/, 'https:'), begin: { lat: first.from.lat, lon: first.from.lon }, end: { lat: last.to.lat, lon: last.to.lon },
  };
}
/** Ordena las salidas de un día: rápidas, con pocos cambios, que dejen cerca y a buenas horas. A la ida interesa llegar pronto; a la vuelta, no salir temprano. */
export function rankTrips<T extends Leg & { off?: number }>(list: T[], back = false): T[] {
  const score = (l: T) => {
    const [dep, arr] = [clock(l.dep), clock(l.arr) + 1440 * daysBetween(l.dep.slice(0, 10), l.arr.slice(0, 10))];
    return l.minutes + l.stops * 25 + Math.max(0, (l.off ?? 0) - 8) * 2 + (dep < 420 ? 60 : 0) + (arr > 1380 ? 60 : 0) + (back ? Math.max(0, 840 - dep) : Math.max(0, arr - 840)) * 0.2;
  };
  return [...list].sort((a, b) => score(a) - score(b));
}

/** Los horarios se publican con unos meses de antelación. Más allá sirve de referencia el mismo día de la semana. */
export function referenceDay(date: string, now = today()): string | undefined {
  let d = addDays(now, 8);
  while (weekday(d) !== weekday(date)) d = addDays(d, 1);
  return d < date ? d : undefined;
}
const move = (l: Trip, days: number): Trip => ({ ...l, dep: addDays(l.dep.slice(0, 10), days) + l.dep.slice(10), arr: addDays(l.arr.slice(0, 10), days) + l.arr.slice(10) });

async function ask(mode: 'tren' | 'bus', from: Point, to: Point, date: string): Promise<Trip[] | 'sin horarios'> {
  // Se busca desde las 5 de la mañana, hora aproximada del lugar de salida.
  const time = new Date(Date.parse(`${date}T05:00:00Z`) - Math.round(from.lon / 15) * 3600e3).toISOString();
  const q = new URLSearchParams({
    fromPlace: `${from.lat},${from.lon}`, toPlace: `${to.lat},${to.lon}`, time, searchWindow: '61200', numItineraries: '8', detailedLegs: 'false', transitModes: MODES[mode],
    preTransitModes: 'WALK,CAR', postTransitModes: 'WALK,CAR', maxPreTransitTime: '2400', maxPostTransitTime: '2400',
  });
  let r: Response;
  try {
    r = await fetch(`${TRANSITOUS}?${q}`, { signal: AbortSignal.timeout(25000) });
  } catch {
    throw new NetError(navigator.onLine === false ? 'Sin conexión' : 'Transitous no responde ahora');
  }
  if (r.status === 400) return 'sin horarios';
  if (!r.ok) throw new NetError(r.status === 429 ? 'Transitous está saturado, prueba en un rato' : 'Transitous no responde ahora');
  const list = ((await r.json()) as { itineraries?: Itinerary[] }).itineraries ?? [];
  const seen = new Set<string>();
  return list
    .map(readItinerary)
    .filter((t): t is Trip => !!t && t.minutes <= 16 * 60 && t.dep.slice(0, 10) === date)
    .map(({ begin, end, ...t }) => {
      const [a, b] = [distanceKm(from.lat, from.lon, begin!.lat, begin!.lon), distanceKm(to.lat, to.lon, end!.lat, end!.lon)];
      return { ...t, off: a + b, left: Math.round(b) };
    })
    .filter((t) => !seen.has(t.dep + t.arr) && !!seen.add(t.dep + t.arr));
}
async function departures(mode: 'tren' | 'bus', from: Point, to: Point, date: string): Promise<{ list: Trip[]; reference: boolean }> {
  const real = await ask(mode, from, to, date);
  if (real !== 'sin horarios' && real.length) return { list: real, reference: false };
  const day = referenceDay(date);
  const like = day ? await ask(mode, from, to, day) : [];
  return { list: like === 'sin horarios' ? [] : like.map((l) => move(l, daysBetween(day!, date))), reference: true };
}

/* ---------- Coche ---------- */

interface Road {
  km: number;
  minutes: number;
}
async function road(from: Point, to: Point): Promise<Road | undefined> {
  let r: Response;
  try {
    r = await fetch(`${OSRM}/${from.lon},${from.lat};${to.lon},${to.lat}?overview=false&steps=true`, { signal: AbortSignal.timeout(20000) });
  } catch {
    throw new NetError(navigator.onLine === false ? 'Sin conexión' : 'El cálculo de carreteras no responde ahora');
  }
  if (!r.ok) return undefined;
  const d = (await r.json()) as { routes?: { distance: number; duration: number; legs: { steps: { mode: string }[] }[] }[] };
  const best = d.routes?.[0];
  // Con un ferri de por medio ni el precio ni la hora serían ciertos.
  if (!best || best.legs.some((l) => l.steps.some((s) => s.mode === 'ferry'))) return undefined;
  return { km: best.distance / 1000, minutes: best.duration / 60 };
}
/** Un cuarto de hora de descanso cada dos horas al volante. */
const drive = (date: string, road: Road, time: string, from: string, to: string): Leg => {
  const minutes = Math.round((road.minutes + Math.floor(road.minutes / 120) * 15) / 5) * 5;
  const end = clock(`${date}T${time}`) + minutes;
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    from, to, minutes, stops: 0, airlines: '', numbers: '', dep: `${date}T${time}`,
    arr: `${addDays(date, Math.floor(end / 1440))}T${pad(Math.floor((end % 1440) / 60))}:${pad(end % 60)}`,
  };
};

/* ---------- Búsqueda ---------- */

export interface LandQuery {
  from: Point & { name: string };
  to: Point & { name: string };
  start: string;
  end?: string;
  people: number;
  currency: string;
}
export async function findRides(q: LandQuery): Promise<{ rides: Ride[]; error?: unknown }> {
  let error: unknown;
  const soft = <T,>(p: Promise<T>) =>
    p.catch((e: unknown) => {
      error = e;
      return undefined;
    });
  const fxAsk = rate('EUR', q.currency);
  const both = async (mode: 'tren' | 'bus') => {
    const [out, back] = await Promise.all([departures(mode, q.from, q.to, q.start), q.end ? departures(mode, q.to, q.from, q.end) : undefined]);
    return { mode, out, back };
  };
  const [way, train, bus, fx] = await Promise.all([soft(road(q.from, q.to)), soft(both('tren')), soft(both('bus')), fxAsk]);
  const km = way?.km ?? distanceKm(q.from.lat, q.from.lon, q.to.lat, q.to.lon) * 1.25;
  const cost = (mode: LandMode) => {
    const e = estimate(mode, km, q.people, q.end ? 2 : 1);
    return { km: Math.round(km), price: e.price * fx, low: e.low * fx, high: e.high * fx };
  };
  const rides: Ride[] = [];
  for (const f of [train, bus]) {
    if (!f?.out.list.length || (f.back && !f.back.list.length)) continue;
    const outs = rankTrips(f.out.list).slice(0, 4);
    const backs = rankTrips(f.back?.list ?? [], true);
    const pairs: [Trip, Trip | undefined][] = [...outs.map((o): [Trip, Trip | undefined] => [o, backs[0]]), ...(backs[1] ? [[outs[0]!, backs[1]] as [Trip, Trip]] : [])];
    for (const [{ site, off: _off, ...out }, home] of pairs) {
      const back = home && (({ site: _, off: _o, left: _l, ...l }) => l)(home);
      rides.push({ id: `${f.mode}|${out.dep}|${back?.dep ?? ''}`, mode: f.mode, out, back, site, reference: f.out.reference || !!f.back?.reference || undefined, ...cost(f.mode) });
    }
  }
  if (way && way.minutes <= 24 * 60)
    rides.push({
      id: 'coche', mode: 'coche', out: drive(q.start, way, '09:00', q.from.name, q.to.name), ...cost('coche'),
      back: q.end ? drive(q.end, way, way.minutes > 360 ? '10:00' : '16:00', q.to.name, q.from.name) : undefined,
    });
  return { rides, error };
}

/* ---------- Qué conviene ---------- */

/** Euros que vale una hora de viaje para cada nivel: lo que se pagaría por ahorrársela. */
const HOUR: Record<Level, number> = { barato: 0.1, mochilero: 5, medio: 12, comodo: 22, lujo: 40 };

/** Euros que cuesta, más o menos, llegar desde una estación o un aeropuerto que queda lejos. */
export const lastStretch = (left: number | undefined, people: number, legs: number) => hopCost((left ?? 0) * 1.25, people) * legs;

/** Precio más el valor del tiempo, puerta a puerta. En avión hay que sumar ir al aeropuerto, los controles y volver. Cuanto menos, mejor. */
export function wayScore(o: { cost: number; minutes: number; legs: number; plane: boolean; left?: number }, level: Level, people: number, fx: number, cap?: number) {
  const hours = o.minutes / 60 + o.legs * ((o.plane ? 3 : 0.75) + Math.max(0, (o.left ?? 0) - 15) / 50);
  // Buscando lo más barato, lo que cuenta de quedarse lejos no es el tiempo, sino lo que se paga por seguir.
  const extra = level === 'barato' ? lastStretch(o.left, people, o.legs) * fx : 0;
  return o.cost + extra + hours * HOUR[level] * people * fx + (cap ? Math.max(0, o.cost - cap) * 3 : 0);
}
