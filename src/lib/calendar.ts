import { airport, distanceKm } from './airports';
import { NetError, rate } from './api';
import { priceKey, quoteTrip, startPoint, stayQuery } from './autoplan';
import { addDays, daysBetween, eachDay, today } from './dates';
import { roughStay } from './hotels';
import { callTool, KIWI } from './mcp';
import { airportsFor, dmy, findStays, type StayMemo } from './prices';
import { hopCost, sides, USUAL } from './reach';
import type { Trip } from './types';

/*
 * Qué días y semanas sale más barato viajar, contando vuelo y alojamiento.
 * Se suman los vuelos de Kiwi.com de cada día y, por semanas, el alojamiento que elegiría la app en trivago
 * con ese nivel y ese presupuesto. Tiene que ser la misma búsqueda que prepara el viaje: con otra fuente, o con
 * la cama más barata que haya, el calendario promete un precio que luego no sale.
 */

/** De 0, lo más barato del mes, a 4, lo más caro. */
export type Grade = 0 | 1 | 2 | 3 | 4;
export interface DateQuery {
  /** El viaje que se está preparando. Sus fechas no cuentan. */
  trip: Trip;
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

const FULL = 15;
interface Fare {
  price: number;
  outbound: { from: string; to: string; departureTime: string };
  inbound?: { from: string; to: string; departureTime: string };
}
/** Lo que cuesta volar saliendo cada día y volviendo justo las noches pedidas después. Con lo más barato posible incluye los traslados a otros aeropuertos. */
async function flightDays({ trip: t, nights }: DateQuery, from: string, to: string, onSome: (price: Record<string, number>) => void): Promise<Record<string, number>> {
  const fx = await rate('EUR', t.currency);
  // Con lo más barato posible, todos los aeropuertos a mano: desde el de siempre y desde los demás, que tapan a los de casa.
  const both = t.level === 'barato' ? await sides((await startPoint(t))!, { lat: t.lat!, lon: t.lon! }, t.origin!, t.airport!) : undefined;
  const fly = both ? [...both.there.keys()].join() : (await airportsFor(t.airport!, t.lat!, t.lon!)).filter((c) => c !== t.origin).join();
  const wide = both && both.home.size > 1 ? [...both.home.keys()].join() : undefined;
  /** Lo que cuesta ir por carretera a esos aeropuertos: todo, para elegir como al preparar el viaje, y lo que se suma al precio. */
  const roads = (i: Fare) => {
    const hop = (km: number | undefined, usual: boolean): [number, number] => [hopCost(km ?? 0, t.travellers), usual ? 0 : hopCost(km ?? 0, t.travellers)];
    const [home, there] = [(c: string) => hop(both!.home.get(c), c === t.origin), (c: string) => hop(both!.there.get(c), (both!.there.get(c) ?? 0) <= USUAL)];
    const all = both ? [home(i.outbound.from), there(i.outbound.to), there(i.inbound!.from), home(i.inbound!.to)] : [];
    return { all: all.reduce((n, [x]) => n + x, 0), extra: all.reduce((n, [, x]) => n + x, 0) };
  };
  const best: Record<string, number> = {};
  const price: Record<string, number> = {};
  const ask = async (a: string, b: string, weekday: number, from = t.origin) => {
    const s = (await callTool(KIWI, 'Kiwi.com', 'search-flight', {
      flyFrom: from, flyTo: fly, departureDate: dmy(a), departureDateTo: dmy(b), adults: t.travellers, cabinClass: t.level === 'lujo' && !t.budget ? 'C' : 'M', currency: 'EUR', locale: 'es', sort: 'price',
      // Kiwi.com cuenta las noches desde que se aterriza, que puede ser al día siguiente: el día de vuelta se fija con el de la semana.
      fly_days: String(weekday), ret_fly_days: String((weekday + nights) % 7), nights_in_dst_from: Math.max(0, nights - 2), nights_in_dst_to: nights,
    }, 20000)).structuredContent as { itineraries?: Fare[] } | undefined;
    const list = s?.itineraries ?? [];
    for (const i of list) {
      const day = i.outbound.departureTime.slice(0, 10);
      if (!i.inbound || !(i.price > 0) || daysBetween(day, i.inbound.departureTime.slice(0, 10)) !== nights) continue;
      const { all, extra } = roads(i);
      if (i.price + all >= (best[day] ?? Infinity)) continue;
      best[day] = i.price + all;
      price[day] = (i.price + extra) * fx;
    }
    return list.length;
  };
  const days = eachDay(from, to);
  let failure: unknown;
  const quiet = (e: unknown) => ((failure = e), 0);
  const rest = await Promise.all(
    [0, 1, 2, 3, 4, 5, 6].map(async (weekday) => {
      const mine = days.filter((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === weekday);
      const [a, b] = [mine[0]!, mine[mine.length - 1]!];
      const n = mine.length ? Math.max(...(await Promise.all([ask(a, b, weekday).catch(quiet), wide ? ask(a, b, weekday, wide).catch(quiet) : 0]))) : 0;
      // Manda los quince más baratos: si vienen llenos, los días que falten son más caros y se preguntan aparte.
      return n >= FULL ? mine.filter((d) => !price[d]).map((d) => [d, weekday] as const) : [];
    }),
  );
  const left = rest.flat();
  if (left.length) {
    if (Object.keys(price).length) onSome({ ...price });
    await Promise.all(left.map(([d, weekday]) => ask(d, d, weekday, wide).catch(quiet)));
  }
  if (failure && !Object.keys(price).length) throw failure;
  return price;
}

/** El alojamiento de cada semana, mirando desde el jueves: así cuenta noches de diario y de fin de semana. */
async function sleepWeeks({ trip: t, nights }: DateQuery, weeks: Week[], flying: Promise<Record<string, number> | undefined>): Promise<(number | undefined)[]> {
  let failure: unknown;
  const found = await Promise.all(
    weeks.map(async (w) => {
      const thursday = addDays(w.to, -3);
      const from = thursday < w.from ? w.from : thursday;
      const memo: StayMemo = new Map();
      const ask = (paid?: number) => findStays(stayQuery(t, from, addDays(from, nights), paid), memo);
      // Se empieza sin saber lo que cuesta volar, con el tope más alto que puede tocar, igual que al preparar el viaje.
      const early = ask(0).catch(() => undefined);
      const fly = await flying;
      const cheap = Math.min(...eachDay(w.from, w.to).flatMap((d) => fly?.[d] ?? []));
      await early;
      const { list } = await ask(cheap < Infinity ? cheap : undefined).catch((e: unknown) => ((failure = e), { list: [] }));
      // Buscando lo más barato, el primero. Si no, el de en medio de los tres mejores: que un hotel suelto no haga cara la semana.
      const top = list.slice(0, t.level === 'barato' ? 1 : 3).map((s) => s.price * s.rate).sort((a, b) => a - b);
      return top[top.length >> 1];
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
  return { grade: gradeOf(price), price, weeks: list, covers: !fly ? 'dormir' : known.length ? 'todo' : 'vuelo', source: [fly && 'Kiwi.com', known.length && 'trivago'].filter(Boolean).join(' y ') };
}
/** Si para ese viaje tiene sentido mirar vuelos. */
async function flown({ origin, airport: to, by, lat, lon }: Trip): Promise<boolean> {
  const home = await airport(origin);
  return !!home && !!to && to !== origin && (!by || by === 'avion') && distanceKm(home.lat, home.lon, lat!, lon!) >= 150;
}
async function ask(q: DateQuery, month: string, onPart?: (p: MonthPrices) => void): Promise<MonthPrices> {
  const weeks = weeksOf(month);
  if (!weeks.length) throw new NetError('Ese mes ya ha pasado');
  const flies = await flown(q.trip);
  let failure: unknown;
  // El alojamiento tarda más, y los días caros van aparte: mientras, se enseña lo que ya se sabe.
  const soon = (p: Record<string, number>) => onPart?.({ ...joinPrices(weeks, p, []), partial: true });
  const flying = flies
    ? flightDays(q, weeks[0]!.from, weeks[weeks.length - 1]!.to, soon).then((p) => (Object.keys(p).length ? p : undefined)).catch((e: unknown): undefined => void (failure = e))
    : Promise.resolve(undefined);
  const sleeping = sleepWeeks(q, weeks, flying).catch((e: unknown): (number | undefined)[] => ((failure ??= e), []));
  const fly = await flying;
  if (fly) soon(fly);
  const all = joinPrices(weeks, fly, await sleeping);
  if (!Object.keys(all.price).length) throw failure instanceof NetError ? failure : new NetError('No encuentro precios de ese mes');
  return all;
}

/* ---------- Lo que usa el calendario ---------- */

const memo = new Map<string, { at: number; got: Promise<MonthPrices> }>();
/** Se recuerda diez minutos: al pasar de un mes a otro no hay que volver a preguntar. */
export function monthPrices(q: DateQuery, month: string, onPart?: (p: MonthPrices) => void): Promise<MonthPrices> {
  const key = JSON.stringify([priceKey({ ...q.trip, start: undefined, end: undefined }), q.nights, month]);
  const had = memo.get(key);
  if (had && Date.now() - had.at < 600000) return had.got;
  const got = ask(q, month, onPart);
  memo.set(key, { at: Date.now(), got });
  got.catch(() => memo.delete(key));
  return got;
}

/* ---------- Las mismas noches, otros días ---------- */

export interface OtherDates {
  start: string;
  end: string;
  total: number;
  /** Lo que se ahorra, en la moneda del viaje. */
  save: number;
}
/** Días que se puede adelantar o retrasar el viaje al buscar unas fechas más baratas. */
const MOVE = 3;
/** Por menos de esto no merece la pena cambiar los planes. */
export const worthMoving = (was: number, now: number) => was - now >= Math.max(10, was * 0.05);

/**
 * Lo más barato de verdad casi siempre es salir otro día. Se estiman los tres días antes y después, con las mismas noches, y los
 * dos mejores se buscan enteros: lo que se ofrece es el precio que saldrá, no una estimación.
 */
async function lookOther(trip: Trip, total?: number): Promise<OtherDates | null | undefined> {
  const nights = daysBetween(trip.start!, trip.end!);
  const days = eachDay(addDays(trip.start!, -MOVE), addDays(trip.start!, MOVE)).filter((d) => d > today() || d === trip.start);
  const flies = await flown(trip);
  const [base, fly, ...beds] = await Promise.all([
    total ?? quoteTrip(trip).then((q) => (q.go === undefined || q.stay === undefined ? undefined : q.total)),
    flies ? flightDays({ trip, nights }, days[0]!, days[days.length - 1]!, () => undefined).catch(() => undefined) : undefined,
    ...days.map((d) => roughStay({ name: trip.destination, port: trip.airport, from: d, to: addDays(d, nights), adults: trip.travellers }, Math.min(6, Math.ceil(trip.travellers / 2))).catch(() => undefined)),
  ]);
  if (!base || (flies && !fly)) return undefined;
  const euros = await rate('EUR', trip.currency).catch(() => 1);
  const guess = new Map(days.flatMap((d, i) => {
    const [way, bed] = [flies ? fly![d] : 0, beds[i]];
    return way === undefined || bed === undefined ? [] : [[d, way + bed * euros] as const];
  }));
  if (guess.size < 2) return undefined;
  const now = guess.get(trip.start!) ?? base;
  const good = [...guess].filter(([d, n]) => d !== trip.start && worthMoving(now, n)).sort((a, b) => a[1] - b[1]).slice(0, 2);
  const sure = await Promise.all(good.map(async ([start]) => {
    const end = addDays(start, nights);
    const q = await quoteTrip({ ...trip, start, end }).catch(() => undefined);
    return q?.go !== undefined && q.stay !== undefined && worthMoving(base, q.total) ? [{ start, end, total: q.total, save: base - q.total }] : [];
  }));
  return sure.flat().sort((a, b) => a.total - b.total)[0] ?? null;
}
const others = new Map<string, { at: number; got: Promise<OtherDates | null | undefined> }>();
/** Solo buscando lo más barato, con el viaje entero por delante. `null`: se ha mirado y no hay nada mejor. `total`: lo que cuesta el viaje, si ya se sabe. */
export function otherDates(trip: Trip, total?: number): Promise<OtherDates | null | undefined> {
  if (trip.level !== 'barato' || !trip.start || !trip.end || trip.end <= trip.start || trip.start <= today() || trip.lat === undefined) return Promise.resolve(undefined);
  const key = priceKey(trip);
  const had = others.get(key);
  if (had && Date.now() - had.at < 600000) return had.got;
  const got = lookOther(trip, total);
  others.set(key, { at: Date.now(), got });
  // Lo que no se ha podido mirar se intenta otra vez.
  got.then((x) => x === undefined && others.delete(key), () => others.delete(key));
  return got;
}
