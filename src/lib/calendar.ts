import { airport, distanceKm, fold, nearestAirport } from './airports';
import { NetError, rate } from './api';
import { addDays, daysBetween, eachDay, today } from './dates';
import { airportsFor, callTool, dmy, KIWI, LASTMINUTE } from './prices';
import type { Level, Way } from './types';

/*
 * Qué días y semanas sale más barato viajar, contando vuelo y alojamiento.
 * Se suman los vuelos de Kiwi.com de cada día y, por semanas, el alojamiento más barato de lastminute.com.
 * lastminute.com también tiene un calendario de paquetes que contesta al momento, pero sus precios no se parecen
 * a los de comprar vuelo y alojamiento por separado, que es lo que hace esta app: marcaba como caros días baratos.
 */

/** De 0, lo más barato del mes, a 4, lo más caro. */
export type Grade = 0 | 1 | 2 | 3 | 4;
export interface DateQuery {
  name: string;
  lat: number;
  lon: number;
  origin?: string;
  airport?: string;
  adults: number;
  level: Level;
  currency: string;
  by?: Way;
  nights: number;
}
export interface Week {
  from: string;
  to: string;
  /** El mejor día de esa semana para salir. */
  day?: string;
  price?: number;
  /** Lo que cuesta de media: dice si la semana entera es cara, aunque tenga un día suelto barato. */
  mean?: number;
}
export interface MonthPrices {
  grade: Record<string, Grade>;
  /** Precio total de los días de los que se sabe. */
  price: Record<string, number>;
  weeks: Week[];
  /** Qué cuentan los precios. */
  covers: 'todo' | 'vuelo' | 'dormir';
  /** De quién son. */
  source: string;
  /** Aún faltan días o sumar el alojamiento. */
  partial?: boolean;
}

const monthDays = (month: string) => eachDay(`${month}-01`, addDays(`${nextMonth(month)}-01`, -1));
export const nextMonth = (month: string, n = 1) => {
  const m = +month.slice(0, 4) * 12 + +month.slice(5, 7) - 1 + n;
  return `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`;
};
const monday = (iso: string) => addDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7));
/** Semanas enteras, de lunes a domingo, que tocan ese mes y aún no han pasado. */
export function weeksOf(month: string, now = today()): Week[] {
  const days = monthDays(month);
  const list: Week[] = [];
  for (let from = monday(days[0]!); from <= days[days.length - 1]!; from = addDays(from, 7)) {
    const to = addDays(from, 6);
    if (to >= now) list.push({ from: from < now ? now : from, to });
  }
  return list;
}

/**
 * Reparte los precios en cinco grupos, del más barato al más caro. Si casi no cambian, todos son normales,
 * y nada es caro por unos euros: hace falta pasarse un 20 % de lo más barato, o un 40 % para ser muy caro.
 */
export function gradeOf(price: Record<string, number>): Record<string, Grade> {
  const all = Object.values(price).sort((a, b) => a - b);
  const least = all[0] ?? 0;
  const flat = !all.length || all[all.length - 1]! <= least * 1.05;
  const most = (p: number) => (p <= least * 1.08 ? 1 : p <= least * 1.2 ? 2 : p <= least * 1.4 ? 3 : 4);
  return Object.fromEntries(Object.entries(price).map(([day, p]) => [day, (flat ? 2 : Math.min(most(p), Math.floor((all.indexOf(p) / all.length) * 5))) as Grade]));
}
export const cheapestDay = (p: MonthPrices, month: string) =>
  Object.keys(p.price).filter((d) => d.startsWith(month)).sort((a, b) => p.price[a]! - p.price[b]! || a.localeCompare(b))[0];

const structured = async <T>(name: string, args: Record<string, unknown>, wait = 12000) =>
  (await callTool(LASTMINUTE, 'lastminute.com', name, { lang: 'es', ...args }, wait)).structuredContent as T | undefined;
const byFourStars = (l: Level) => l === 'comodo' || l === 'lujo';

const FULL = 15;
/** Lo que cuesta volar saliendo cada día y volviendo justo las noches pedidas después. */
async function flightDays(q: DateQuery, from: string, to: string, onSome: (price: Record<string, number>) => void): Promise<Record<string, number>> {
  const fly = (await airportsFor(q.airport!, q.lat, q.lon)).filter((c) => c !== q.origin).join();
  const fx = await rate('EUR', q.currency);
  const price: Record<string, number> = {};
  const ask = async (a: string, b: string, weekday: number) => {
    const s = (await callTool(KIWI, 'Kiwi.com', 'search-flight', {
      flyFrom: q.origin, flyTo: fly, departureDate: dmy(a), departureDateTo: dmy(b), adults: q.adults, cabinClass: 'M', currency: 'EUR', locale: 'es', sort: 'price',
      // Kiwi.com cuenta las noches desde que se aterriza, que puede ser al día siguiente: el día de vuelta se fija con el de la semana.
      fly_days: String(weekday), ret_fly_days: String((weekday + q.nights) % 7), nights_in_dst_from: Math.max(0, q.nights - 2), nights_in_dst_to: q.nights,
    }, 20000)).structuredContent as { itineraries?: { price: number; outbound: { departureTime: string }; inbound?: { departureTime: string } }[] } | undefined;
    const list = s?.itineraries ?? [];
    for (const i of list) {
      const day = i.outbound.departureTime.slice(0, 10);
      if (!i.inbound || !(i.price > 0) || daysBetween(day, i.inbound.departureTime.slice(0, 10)) !== q.nights) continue;
      price[day] = Math.min(price[day] ?? Infinity, i.price * fx);
    }
    return list.length;
  };
  const days = eachDay(from, to);
  let failure: unknown;
  const quiet = (e: unknown) => ((failure = e), 0);
  const rest = await Promise.all(
    [0, 1, 2, 3, 4, 5, 6].map(async (weekday) => {
      const mine = days.filter((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === weekday);
      const n = mine.length ? await ask(mine[0]!, mine[mine.length - 1]!, weekday).catch(quiet) : 0;
      // Manda los quince más baratos: si vienen llenos, los días que falten son más caros y se preguntan aparte.
      return n >= FULL ? mine.filter((d) => !price[d]).map((d) => [d, weekday] as const) : [];
    }),
  );
  const left = rest.flat();
  if (left.length) {
    if (Object.keys(price).length) onSome({ ...price });
    await Promise.all(left.map(([d, weekday]) => ask(d, d, weekday).catch(quiet)));
  }
  if (failure && !Object.keys(price).length) throw failure;
  return price;
}

interface HotelPlace {
  id?: string;
  name?: string;
  country_code?: string;
}
async function hotelPlace(q: DateQuery): Promise<string | undefined> {
  const near = await nearestAirport(q.lat, q.lon);
  const s = await structured<HotelPlace & { success?: boolean; suggestions?: HotelPlace[] }>('resolve_destination_id', { city_name: q.name });
  return (s?.success ? [s] : (s?.suggestions ?? [])).find((p) => p.id && p.country_code === near?.country && fold(p.name ?? '') === fold(q.name))?.id;
}
/** Una habitación para tres o menos; si no, de dos en dos. */
const hotelRooms = (n: number) => (n <= 3 ? String(n) : [...Array<string>(Math.floor(n / 2)).fill('2'), ...(n % 2 ? ['1'] : [])].join(';'));
/** El alojamiento más barato de cada semana, mirando desde el jueves: así cuenta noches de diario y de fin de semana. */
async function sleepWeeks(q: DateQuery, weeks: Week[]): Promise<(number | undefined)[]> {
  const place = await hotelPlace(q);
  if (!place) return [];
  const fx = await rate('EUR', q.currency);
  let failure: unknown;
  const found = await Promise.all(
    weeks.map(async (w) => {
      const thursday = addDays(w.to, -3);
      const from = thursday < w.from ? w.from : thursday;
      const s = await structured<{ products_summary?: { price_total?: number; currency?: string; distance_km?: number }[] }>('search_only_hotel', {
        destination: place, date_from: from, date_to: addDays(from, q.nights), adults: hotelRooms(q.adults), sort: 'price', max_results: 10, ...(byFourStars(q.level) ? { hotel_stars: '4,5' } : {}),
      }, 20000).catch((e: unknown) => void (failure = e));
      const list = (s?.products_summary ?? []).filter((h) => h.price_total! > 0 && h.currency === 'EUR');
      const near = list.filter((h) => (h.distance_km ?? 0) <= 10);
      const least = Math.min(...(near.length ? near : list).map((h) => h.price_total!));
      return least < Infinity ? least * fx : undefined;
    }),
  );
  if (failure && !found.some(Boolean)) throw failure;
  return found;
}

export function joinPrices(weeks: Week[], fly: Record<string, number> | undefined, sleep: (number | undefined)[]): MonthPrices {
  const known = sleep.filter((n): n is number => !!n).sort((a, b) => a - b);
  // Una semana sin dato lleva el precio de una semana normal, para no parecer regalada.
  const usual = known[known.length >> 1] ?? 0;
  const price: Record<string, number> = {};
  const list = weeks.map((w, i): Week => {
    const bed = sleep[i] ?? usual;
    if (!fly) return bed ? { ...w, price: bed, mean: bed } : w;
    const days = eachDay(w.from, w.to).filter((d) => fly[d]);
    for (const d of days) price[d] = fly[d]! + bed;
    const day = days.sort((a, b) => price[a]! - price[b]!)[0];
    return day ? { ...w, day, price: price[day], mean: days.reduce((n, d) => n + price[d]!, 0) / days.length } : w;
  });
  // Sin vuelos, todos los días de la semana cuestan lo que esa semana.
  if (!fly) for (const w of list) if (w.price) for (const d of eachDay(w.from, w.to)) price[d] = w.price;
  return { grade: gradeOf(price), price, weeks: list, covers: !fly ? 'dormir' : known.length ? 'todo' : 'vuelo', source: [fly && 'Kiwi.com', known.length && 'lastminute.com'].filter(Boolean).join(' y ') };
}
async function ask(q: DateQuery, month: string, onPart?: (p: MonthPrices) => void): Promise<MonthPrices> {
  const weeks = weeksOf(month);
  if (!weeks.length) throw new NetError('Ese mes ya ha pasado');
  const home = await airport(q.origin);
  const flies = home && q.airport && q.airport !== q.origin && (!q.by || q.by === 'avion') && distanceKm(home.lat, home.lon, q.lat, q.lon) >= 150;
  let failure: unknown;
  // El alojamiento tarda más, y los días caros van aparte: mientras, se enseña lo que ya se sabe.
  const soon = (p: Record<string, number>) => onPart?.({ ...joinPrices(weeks, p, []), partial: true });
  const flying = flies
    ? flightDays(q, weeks[0]!.from, weeks[weeks.length - 1]!.to, soon).then((p) => (Object.keys(p).length ? p : undefined)).catch((e: unknown) => void (failure = e))
    : Promise.resolve(undefined);
  const sleeping = sleepWeeks(q, weeks).catch((e: unknown): (number | undefined)[] => ((failure ??= e), []));
  const fly = (await flying) || undefined;
  if (fly) soon(fly);
  const all = joinPrices(weeks, fly, await sleeping);
  if (!Object.keys(all.price).length) throw failure instanceof NetError ? failure : new NetError('No encuentro precios de ese mes');
  return all;
}

/* ---------- Lo que usa el calendario ---------- */

const memo = new Map<string, { at: number; got: Promise<MonthPrices> }>();
/** Se recuerda diez minutos: al pasar de un mes a otro no hay que volver a preguntar. */
export function monthPrices(q: DateQuery, month: string, onPart?: (p: MonthPrices) => void): Promise<MonthPrices> {
  const key = JSON.stringify([q.name, q.lat, q.lon, q.origin, q.airport, q.adults, byFourStars(q.level), q.currency, q.by, q.nights, month]);
  const had = memo.get(key);
  if (had && Date.now() - had.at < 600000) return had.got;
  const got = ask(q, month, onPart);
  memo.set(key, { at: Date.now(), got });
  got.catch(() => memo.delete(key));
  return got;
}
