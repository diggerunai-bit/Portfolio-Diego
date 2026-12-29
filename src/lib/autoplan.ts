import { airport, distanceKm, fold, nearestAirport } from './airports';
import { NetError, rate, searchCities, searchPlaces, sights, weather } from './api';
import { money, nightGaps, nights, normalizeShares, sharesOf, thrifty } from './budget';
import { addDays, dayShort, daysBetween, eachDay, today } from './dates';
import { del, emit, get, getSettings, ofTrip, put, putAll, uid } from './db';
import { shrink } from './media';
import { findHikes, findNature, hikeText, hikeTitle } from './outdoors';
import { packingTemplates } from './packing';
import { airportsFor, findFlights, findStays, varied, type StayMemo, type StayQuery } from './prices';
import { findRides, lastStretch, wayScore } from './routes';
import { videosFor } from './videos';
import { confirmTours, findTours, pickTours, sureOnly, TIP, tourCost, tourLink, type TourDay, type TourPick } from './tours';
import type { Flight, Hike, Item, Kind, Leg, Level, Ride, Search, Sight, Stay, Step, StepId, Tour, Trip, Way } from './types';

/* Prepara un viaje entero: busca vuelo, alojamiento y sitios, y los reparte por días como ideas del plan. */

/** Búsquedas en marcha. Sobreviven a cambiar de pantalla; el resultado se guarda en `searches`. */
const running = new Map<string, Record<StepId, Step>>();
export const progressOf = (tripId: string) => running.get(tripId);

/** Datos que cambian el resultado. Si dejan de coincidir con los de la última búsqueda, conviene repetirla. */
export const searchKey = (t: Trip) =>
  JSON.stringify([
    t.destination, t.lat, t.lon, t.start, t.end, t.origin, t.airport, t.travellers, t.level, t.budget, t.wishes?.trim() || undefined,
    // Solo si se han elegido: así las búsquedas guardadas de antes siguen valiendo.
    ...(t.by || t.outdoors ? [t.by, t.outdoors] : []),
  ]);

/** Solo destino, fechas y aeropuertos. */
const where = (key: string) => JSON.stringify((JSON.parse(key) as unknown[]).slice(0, 7));

/* ---------- Reparto por días ---------- */

interface Moment {
  date: string;
  time?: string;
  /** Por tierra se llega al centro y no hay que ir con dos horas. */
  land?: boolean;
}
const mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5);

/** Horas a las que empezar una visita. Son orientativas: no se conocen los horarios de cada sitio. */
const HOURS: Record<Level, string[]> = {
  barato: ['10:00', '12:00', '16:30', '18:30'],
  mochilero: ['10:00', '12:00', '16:30', '18:30'],
  medio: ['10:00', '12:30', '17:00'],
  comodo: ['10:30', '12:30', '17:00'],
  lujo: ['11:00', '17:00'],
};
const MEALS = { comida: '14:00', cena: '20:30' };

/** Cuándo se llega y cuándo hay que irse, según los trayectos del plan. */
export function bounds(trip: Trip, items: Item[]): { from: Moment; to: Moment } {
  const flights = items.filter((i) => (i.kind === 'vuelo' || i.leg) && i.date).sort((a, b) => `${a.date}${a.time ?? ''}`.localeCompare(`${b.date}${b.time ?? ''}`));
  const goes = flights.find((f) => f.leg !== 'vuelta' && daysBetween(trip.start!, f.date!) <= 1 && !(f.from === trip.airport && trip.airport));
  const last = flights.at(-1);
  const back = last && last !== goes && daysBetween(last.date!, trip.end!) <= 1 ? last : undefined;
  return {
    from: goes ? { date: goes.endDate ?? goes.date!, time: goes.endTime, land: goes.leg && true } : { date: trip.start! },
    to: back ? { date: back.date!, time: back.time, land: back.leg && true } : { date: trip.end! },
  };
}

/** Horas libres de cada día: tras aterrizar se deja un rato, y antes de volver, tiempo para ir al aeropuerto. */
export function freeHours(hours: string[], from: Moment, to: Moment, busy: Item[] = []): { date: string; hours: string[] }[] {
  return eachDay(from.date, to.date).map((date) => {
    const taken = busy.filter((i) => i.date === date && i.time && i.kind !== 'vuelo' && i.kind !== 'alojamiento' && !i.leg).map((i): [number, number] => {
      const at = mins(i.time!);
      const end = i.endTime && (i.endDate ?? i.date) === i.date ? mins(i.endTime) + 15 : 0;
      return [at - 90, Math.max(at + 90, end)];
    });
    return {
      date,
      hours: hours.filter((h) => {
        const m = mins(h);
        if (date === from.date && from.time && m < mins(from.time) + (from.land ? 60 : 150)) return false;
        if (date === to.date && to.time && m + 90 > mins(to.time) - (to.land ? 60 : 180)) return false;
        return !taken.some(([a, b]) => m > a && m < b);
      }),
    };
  });
}

type Spot = { lat?: number; lon?: number };
const far = (a: Spot, b: Spot) => (a.lat === undefined || b.lat === undefined ? 1e6 : distanceKm(a.lat, a.lon!, b.lat, b.lon!));

/** Reparte los sitios, que llegan de más a menos importantes, de modo que cada día quede en una zona. */
export function arrange<T extends Spot>(spots: T[], days: { date: string; hours: string[] }[], base: Spot): { spot: T; date: string; time: string }[] {
  const total = days.reduce((n, d) => n + d.hours.length, 0);
  const pool = spots.slice(0, total);
  const out: { spot: T; date: string; time: string }[] = [];
  let waiting = days.filter((d) => d.hours.length).length;
  // Los días con más hueco eligen primero, y se llevan lo más importante con lo que tenga alrededor.
  for (const d of [...days].sort((a, b) => b.hours.length - a.hours.length)) {
    const seed = d.hours.length ? pool.shift() : undefined;
    if (!seed) continue;
    const day = [seed];
    // Mejor algo cada día que unos días llenos y otros sin nada.
    waiting -= 1;
    while (day.length < d.hours.length && pool.length > waiting) {
      const near = pool.reduce((best, s) => (far(seed, s) < far(seed, best) ? s : best));
      day.push(near);
      pool.splice(pool.indexOf(near), 1);
    }
    let here = base;
    for (const time of d.hours) {
      if (!day.length) break;
      const next = day.reduce((best, s) => (far(here, s) < far(here, best) ? s : best));
      day.splice(day.indexOf(next), 1);
      out.push({ spot: next, date: d.date, time });
      if (next.lat !== undefined) here = next;
    }
  }
  return out;
}

/* ---------- Apuntes ---------- */

export interface Wish {
  text: string;
  /** Lo que se busca en el mapa. */
  place: string;
  meal?: keyof typeof MEALS;
}
/** Cada línea de los apuntes es algo que hacer. */
export function readWishes(text = ''): Wish[] {
  // En una sola línea, las comas también separan.
  return text
    .split(/\n/.test(text.trim()) ? /[\n;]+/ : /[,;]+/)
    .map((l) => l.replace(/^\s*(?:[-*•·]|\d+[.)])\s*/, '').trim())
    .filter((l) => l.length > 1)
    .slice(0, 12)
    .map((l) => {
      const meal = /\bcen(a|ar|amos)\b/i.test(l) ? 'cena' : /\b(comer|comida|almorzar|tapas|restaurante)\b/i.test(l) ? 'comida' : undefined;
      const place = l
        .replace(/^(?:quiero |me gustaría )?(?:ver|visitar|ir|subir|entrar|pasear|cenar|comer|almorzar|desayunar|probar|tapas|cena|comida|visita|excursión|paseo)\b(?:\s+(?:a|al|en|por|de|del))?\s*/i, '')
        .replace(/^(?:el|la|los|las|un|una)\s+/i, '')
        .trim();
      return { text: l.charAt(0).toUpperCase() + l.slice(1), place: place || l, meal };
    });
}
const same = (a: string, b: string) => {
  const [x, y] = [fold(a), fold(b)];
  return x === y || (y.length > 5 && x.includes(y)) || (x.length > 5 && y.includes(x));
};

const match = (list: Sight[], name: string) => list.find((s) => fold(s.title) === fold(name)) ?? list.find((s) => same(s.title, name));

/* ---------- Lo que se guarda en el plan ---------- */

const row = (trip: Trip, p: Partial<Item> & Pick<Item, 'kind' | 'title'>): Item => ({
  id: uid(), tripId: trip.id, status: 'idea', currency: trip.currency, rate: 1, auto: true, createdAt: Date.now(), ...p,
});
const people = (n: number) => (n === 1 ? '1 persona' : `${n} personas`);

export function flightItems(trip: Trip, f: Flight): Item[] {
  const bags = [f.bags.cabin && 'maleta de cabina', f.bags.hold && 'maleta facturada'].filter(Boolean).join(' y ');
  const note = (l: Leg) =>
    [l.numbers, l.stops ? `${l.stops} ${l.stops === 1 ? 'escala' : 'escalas'}` : 'Directo', bags ? `Incluye ${bags}` : 'Solo bolso pequeño incluido'].join(' · ');
  const one = (l: Leg, extra: Partial<Item>) =>
    row(trip, {
      kind: 'vuelo', title: l.airlines, from: l.from, to: l.to, date: l.dep.slice(0, 10), time: l.dep.slice(11), endDate: l.arr.slice(0, 10), endTime: l.arr.slice(11), link: f.link,
      ...extra,
    });
  const price = { price: f.price, currency: f.currency, rate: f.rate };
  const total = `Precio de ${f.seller ?? 'Kiwi.com'} para ${people(trip.travellers)}${f.back ? ', ida y vuelta' : ''}, visto el ${dayShort(today())}`;
  return [one(f.out, { ...price, notes: [note(f.out), leftText(trip, f.out), total].filter(Boolean).join('\n') }), ...(f.back ? [one(f.back, { notes: `${note(f.back)}\nEl precio está en la ida` })] : [])];
}
/** Aviso cuando se llega lejos del destino: ese tramo no está en el precio ni en el tiempo. */
export const leftText = (trip: Trip, l: Leg) => ((l.left ?? 0) > 15 ? `Te deja a ${l.left} km de ${trip.destination.split(',')[0]}: falta ese último tramo` : '');
const RIDE: Record<Ride['mode'], string> = { tren: 'Tren', bus: 'Autobús', coche: 'Coche' };
export function rideItems(trip: Trip, r: Ride): Item[] {
  const m = (n: number) => money(n, trip.currency, 0);
  const changes = (l: Leg) => (l.stops ? `${l.stops} ${l.stops === 1 ? 'transbordo' : 'transbordos'}` : 'Directo');
  const note = (l: Leg) =>
    r.mode === 'coche'
      ? `${r.km.toLocaleString('es')} km. Hora orientativa, con descansos`
      : [l.numbers, changes(l)].filter(Boolean).join(' · ') + (r.reference ? '\nHorario de otra semana: aún no hay datos del día de tu viaje' : '');
  const one = (l: Leg, leg: 'ida' | 'vuelta', extra: Partial<Item>) =>
    row(trip, {
      kind: 'transporte', leg, title: l.airlines ? `${RIDE[r.mode]} de ${l.airlines}` : `${RIDE[r.mode]} a ${leg === 'ida' ? trip.destination.split(',')[0] : 'casa'}`,
      from: l.from, to: l.to, date: l.dep.slice(0, 10), time: l.dep.slice(11), endDate: l.arr.slice(0, 10), endTime: l.arr.slice(11), link: r.site, ...extra,
    });
  const total = `Precio estimado para ${people(trip.travellers)}${r.back ? ', ida y vuelta' : ''}: entre ${m(r.low)} y ${m(r.high)}${r.mode === 'coche' ? ', sin peajes' : ''}. Confírmalo antes de contar con él`;
  return [one(r.out, 'ida', { price: Math.round(r.price), notes: [note(r.out), leftText(trip, r.out), total].filter(Boolean).join('\n') }), ...(r.back ? [one(r.back, 'vuelta', { notes: `${note(r.back)}\nEl precio está en la ida` })] : [])];
}
export const stayNote = (s: Stay) =>
  [s.score > 0 && `${s.score.toLocaleString('es')}/10 (${s.reviews.toLocaleString('es')} opiniones)`, s.stars > 0 && `${s.stars} ${s.stars === 1 ? 'estrella' : 'estrellas'}`, ...s.perks]
    .filter(Boolean)
    .join(' · ');
export const stayItem = (trip: Trip, s: Stay): Item =>
  row(trip, {
    kind: 'alojamiento', title: s.name, place: s.area ? `${s.name}, ${s.area}` : s.name, lat: s.lat, lon: s.lon, date: s.from, endDate: s.to,
    price: s.price, currency: s.currency, rate: s.rate, link: s.link, notes: `${stayNote(s)}\nPrecio de ${s.seller} en trivago, visto el ${dayShort(today())}`,
  });

/** Cambia lo que puso la búsqueda anterior. Lo reservado o editado a mano ya no lleva la marca y no se toca. */
async function replace(trip: Trip, kinds: Kind[], items: Item[]) {
  if (!(await get('trips', trip.id))) return;
  const old = (await ofTrip('items', trip.id)).filter((i) => i.auto && i.status === 'idea' && kinds.includes(i.kind));
  await del('items', ...old.map((i) => i.id));
  await putAll('items', items);
}
const mine = async (tripId: string) => (await ofTrip('items', tripId)).filter((i) => !i.auto || i.status !== 'idea');

const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const HIKE_AT = '09:30';
const PEAK = /^(pico|cerro|monte|volcan|cordillera)\b|\|(montana|pico|cerro|volcan|cumbre|cordillera)\b/;
export const hikeItem = (trip: Trip, h: Hike, date?: string, endTime?: string): Item =>
  row(trip, {
    kind: 'actividad', title: hikeTitle(h), place: `Inicio de ${h.title}`, lat: h.lat, lon: h.lon, date, time: date && HIKE_AT, endTime, link: h.url,
    notes: `${hikeText(h)}\nMira el tiempo y el estado del camino antes de salir${date && h.lat > 35 && /-(11|12|01|02|03|04)-/.test(date) ? '. En esa época puede haber nieve o hielo en zonas altas' : ''}`,
  });

/** Mezcla la ciudad con los parajes: con «mucho» van primero; con «algo», uno de cada tres. */
export function blend<T>(city: T[], wild: T[], outdoors: Trip['outdoors']): T[] {
  if (!outdoors) return city;
  if (outdoors === 'mucho') return [...wild, ...city];
  const out: T[] = [];
  for (let c = 0, w = 0; c < city.length || w < wild.length; ) {
    out.push(...city.slice(c, c + 2), ...wild.slice(w, w + 1));
    c += 2;
    w += 1;
  }
  return out;
}
/** Días enteros que se dedican a una ruta, repartidos por el viaje y sin quitar sitio a los apuntes. */
export function hikeDays<D extends { hours: string[] }>(days: D[], perDay: number, hikes: Hike[], outdoors: Trip['outdoors'], asked = 0): { day: D; hike: Hike }[] {
  const free = days.filter((d) => d.hours.length >= perDay);
  const want = outdoors === 'mucho' ? free.length : outdoors === 'algo' && free.length ? Math.max(1, Math.round(free.length / 3)) : 0;
  // Las difíciles se enseñan, pero no se meten solas en el plan.
  const safe = hikes.filter((h) => h.hard !== 'difícil' && h.hours <= 7);
  const n = Math.max(0, Math.min(want, safe.length, free.length - Math.ceil(asked / perDay)));
  return safe.slice(0, n).map((hike, i) => ({ day: free[Math.floor(((i + 0.5) * free.length) / n)]!, hike }));
}

/** Los ratos en los que se puede hacer una actividad cada día. */
export function tourDays(dates: string[], from: Moment, to: Moment, busy: Item[]): TourDay[] {
  return dates.map((date) => ({
    date,
    from: Math.max(9 * 60, date === from.date && from.time ? mins(from.time) + (from.land ? 60 : 150) : 0),
    to: date === to.date && to.time ? mins(to.time) - (to.land ? 60 : 180) : 24 * 60,
    busy: busy
      .filter((i) => i.date === date && i.time && i.kind !== 'vuelo' && i.kind !== 'alojamiento' && !i.leg)
      .map((i): [number, number] => [mins(i.time!) - 15, (i.endTime && (i.endDate ?? i.date) === i.date ? mins(i.endTime) : mins(i.time!) + 90) + 15]),
  }));
}
export function tourItem(trip: Trip, t: Tour, p?: TourPick): Item {
  const n = trip.travellers;
  const each = p?.slot?.price ?? t.price;
  const euros = (x: number) => money(x, 'EUR');
  return row(trip, {
    kind: 'actividad', title: t.title, place: t.lat === undefined ? undefined : 'Punto de encuentro', lat: t.lat, lon: t.lon, link: tourLink(t, p?.date),
    date: p?.date, time: p?.time, endTime: p?.end, price: tourCost(t, n, p?.slot),
    notes: [
      t.free ? `Free tour: se reserva gratis y al final se paga la voluntad. Cuento ${euros(TIP)} por persona` : `${euros(each!)} por persona en GuruWalk, visto el ${dayShort(today())}`,
      p && !p.slot?.time && 'La hora es orientativa: elígela al reservar',
      t.open && 'Aún no han abierto las fechas de tu viaje: mira el horario y el precio más adelante',
      (p?.slot?.es ?? !t.foreign) ? '' : 'Puede que no sea en español',
      'Resérvala antes: hay plazas limitadas',
    ]
      .filter(Boolean)
      .join('\n'),
  });
}

interface Filled {
  plans: number;
  routes: number;
  /** Actividades con reserva, una por día. */
  picks: TourPick[];
}
/** Reparte apuntes y sitios por los días que dejan libres los vuelos y lo que ya hubiera en el plan. */
async function fillDays(trip: Trip, list: Sight[], wishes: (Wish & Spot)[], wild: Sight[] = [], hikes: Hike[] = [], tours: Tour[] = []): Promise<Filled> {
  const items = await ofTrip('items', trip.id);
  const own = await mine(trip.id);
  const b = bounds(trip, items);
  if (b.from.date < today()) b.from = { date: today() };
  const stay = items.find((i) => i.kind === 'alojamiento' && i.lat !== undefined);
  const base: Spot = stay ?? trip;
  const planned = (title: string) => own.some((i) => same(i.title, title));

  const meals = wishes.filter((w) => w.meal && !planned(w.text));
  const visits: (Spot & { item: Partial<Item> & Pick<Item, 'kind' | 'title'> })[] = [];
  const used = new Set<Sight>();
  const fromSight = (s: Sight, title = s.title) => {
    used.add(s);
    visits.push({ lat: s.lat, lon: s.lon, item: { kind: 'actividad', title, place: s.title, lat: s.lat, lon: s.lon, link: s.url, notes: s.description || undefined } });
  };
  for (const w of wishes) {
    if (w.meal || planned(w.text)) continue;
    const s = match([...list, ...wild].filter((x) => !used.has(x)), w.place);
    if (s) fromSight(s, w.text);
    else visits.push({ lat: w.lat, lon: w.lon, item: { kind: 'actividad', title: w.text, place: w.lat === undefined ? undefined : w.place, lat: w.lat, lon: w.lon, notes: 'De tus apuntes' } });
  }
  const asked = visits.length;
  const hours = HOURS[trip.level];
  const days = freeHours(hours, b.from, b.to, own);
  const walks = hikeDays(days, hours.length, hikes.filter((h) => !planned(hikeTitle(h))), trip.outdoors, asked);
  // Una cumbre no es una visita.
  // Al menos una actividad cada día, salvo los que ya tienen ruta o algo puesto a mano.
  const taken = new Set([...walks.map((w) => w.day.date), ...own.filter((i) => i.kind === 'actividad').map((i) => i.date)]);
  const picks = pickTours(tours.filter((t) => !planned(t.title)), tourDays(days.map((d) => d.date).filter((d) => !taken.has(d)), b.from, b.to, own));
  const booked = picks.map((p) => tourItem(trip, p.tour, p));
  if (booked.length) for (const d of freeHours(hours, b.from, b.to, [...own, ...booked])) days.find((x) => x.date === d.date)!.hours = d.hours;
  // Llegando tarde, aún da tiempo a un paseo.
  const late = b.from.time && mins(b.from.time) + (b.from.land ? 60 : 150);
  const arrival = days[0];
  if (trip.level === 'barato' && late && late <= 20.5 * 60 && arrival && arrival.date !== b.to.date && !arrival.hours.length && !booked.some((i) => i.date === arrival.date) && !taken.has(arrival.date))
    arrival.hours = [toTime(Math.ceil(late / 30) * 30)];
  const calm = wild.filter((s) => !PEAK.test(fold(`${s.title}|${s.description}`)));
  for (const s of blend(list, calm, trip.outdoors)) if (!used.has(s) && !planned(s.title)) fromSight(s);

  const rows: Item[] = [...booked];
  const placed = new Set<unknown>();
  for (const { day, hike } of walks) {
    const end = toTime(mins(HIKE_AT) + Math.round(hike.hours * 60) + 30);
    rows.push(hikeItem(trip, hike, day.date, end));
    // Tras una ruta corta aún da tiempo a algo cerca.
    const near = calm.filter((s) => !planned(s.title)).sort((x, y) => far(hike, x) - far(hike, y))[0];
    day.hours = [];
    if (near && end <= '15:00' && far(hike, near) < 15) {
      if (!used.has(near)) fromSight(near);
      const at = visits.findIndex((v) => v.lat === near.lat && v.lon === near.lon);
      const [v] = at >= asked ? visits.splice(at, 1) : [];
      if (v) rows.push(row(trip, { ...v.item, date: day.date, time: '16:30' }));
    }
  }
  const spread = (list: typeof visits, into: typeof days) => {
    for (const p of arrange(list, into, base)) {
      placed.add(p.spot);
      rows.push(row(trip, { ...p.spot.item, date: p.date, time: p.time }));
    }
  };
  if (trip.outdoors) {
    // Los parajes lejanos, en días enteros; el día de llegar o de irse, lo que quede a mano.
    const whole = (d: (typeof days)[number]) => d.hours.length >= hours.length;
    spread(visits, days.filter(whole));
    spread(visits.filter((v, i) => !placed.has(v) && (i < asked || far(v, trip) < 12)), days.filter((d) => !whole(d)));
  } else spread(visits, days);
  // Un apunte que no cabe no se pierde: queda sin día.
  for (const v of visits.slice(0, asked)) if (!placed.has(v)) rows.push(row(trip, v.item));
  const tables = freeHours(Object.values(MEALS), b.from, b.to, [...own, ...booked]).map((d) => (walks.some((w) => w.day.date === d.date) ? { ...d, hours: d.hours.filter((h) => h !== MEALS.comida) } : d));
  for (const w of meals) {
    const at = MEALS[w.meal!];
    const day = tables.find((d) => d.hours.includes(at));
    if (day) day.hours = day.hours.filter((h) => h !== at);
    rows.push(row(trip, { kind: 'comida', title: w.text, place: w.lat === undefined ? undefined : w.place, lat: w.lat, lon: w.lon, date: day?.date, time: day && at, notes: 'De tus apuntes' }));
  }
  await replace(trip, ['actividad', 'comida'], rows);
  return { plans: rows.length, routes: walks.length, picks };
}

async function locate(trip: Trip, wishes: Wish[], list: Sight[]): Promise<(Wish & Spot)[]> {
  const out: (Wish & Spot)[] = [];
  for (const w of wishes) {
    let at: Spot = {};
    if (w.meal || !match(list, w.place))
      try {
        const found = (await searchPlaces(`${w.place}, ${trip.destination}`, { lat: trip.lat!, lon: trip.lon! })).find((p) => distanceKm(p.lat, p.lon, trip.lat!, trip.lon!) < 80);
        if (found) at = { lat: found.lat, lon: found.lon };
      } catch {
        // Sin situar en el mapa también sirve.
      }
    out.push({ ...w, ...at });
  }
  return out;
}

/** Maleta según los días y el tiempo que suele hacer. Solo si aún no hay ninguna lista. */
async function pack(trip: Trip): Promise<Step> {
  if ((await ofTrip('checks', trip.id)).length) return { state: 'hecho', text: 'Ya tienes una lista empezada' };
  const w = trip.lat === undefined ? undefined : await weather(trip.lat, trip.lon!, trip.start, trip.end).catch(() => undefined);
  const days = w?.days ?? [];
  const max = days.length ? Math.max(...days.map((d) => d.max)) : undefined;
  const min = days.length ? Math.min(...days.map((d) => d.min)) : undefined;
  const wet = days.filter((d) => d.code >= 51 && d.code <= 99).length;
  const cold = min !== undefined && min <= 5;
  const groups = packingTemplates(trip).filter((t) => t.group !== 'Playa' && (t.group !== 'Frío' || cold));
  let n = 0;
  const at = Date.now();
  const rows = groups.flatMap((g) =>
    [...g.items, ...(g.group === 'Ropa' && wet > 0 ? ['Paraguas o chubasquero'] : []), ...(g.group === 'Ropa' && max !== undefined && max >= 26 ? ['Bañador', 'Gafas de sol y gorra'] : [])].map((text) => ({
      id: uid(), tripId: trip.id, text, group: g.group, done: false, createdAt: at + n++,
    })),
  );
  if (await get('trips', trip.id)) await putAll('checks', rows);
  const why = max === undefined ? '' : `, para entre ${min}° y ${max}°${wet > 0 ? ' y algo de lluvia' : ''}`;
  return { state: 'hecho', text: `${rows.length} cosas${why}` };
}

/* ---------- Presupuesto ---------- */

/** Tope por noche una vez elegido el vuelo: lo que sobra de la parte del vuelo se puede gastar en dormir mejor. */
export function stayCap(trip: Trip, flightCost: number | undefined, n: number): number | undefined {
  if (!trip.budget || !n) return undefined;
  const s = normalizeShares(sharesOf(trip));
  const rest = trip.budget * (1 - (s.vuelo + s.alojamiento) / 100);
  const left = trip.budget - rest - (flightCost ?? (trip.budget * s.vuelo) / 100);
  // En los niveles bajos no hace falta agotar el dinero solo porque lo haya.
  const base = (trip.budget * s.alojamiento) / 100;
  const cap = Math.min(left, base * (thrifty(trip.level) ? 1 : 1.5));
  return Math.max(cap / n, 0);
}

/* ---------- La búsqueda ---------- */

const WAIT: Record<StepId, Step> = {
  vuelo: { state: 'busca', text: 'Comparando avión, tren, autobús y coche' },
  alojamiento: { state: 'busca', text: 'Buscando alojamiento en trivago' },
  sitios: { state: 'busca', text: 'Buscando qué ver y repartiéndolo por días' },
  maleta: { state: 'busca', text: 'Mirando el tiempo para la maleta' },
};
const failed = (e: unknown): Step => ({ state: 'fallo', text: e instanceof NetError ? e.message : 'No se pudo completar' });

/** Trayecto en el que el avión no tiene sentido: el aeropuerto de salida está al lado del destino. */
async function closeBy(trip: Trip) {
  const a = await airport(trip.origin);
  return !!a && distanceKm(a.lat, a.lon, trip.lat!, trip.lon!) < 150;
}

/** De dónde se sale por tierra: la ciudad de Ajustes o, si el viaje sale de otro sitio, la del aeropuerto. */
export async function startPoint(trip: Trip): Promise<{ name: string; lat: number; lon: number } | undefined> {
  const s = await getSettings();
  if (s.base && (!trip.origin || trip.origin === s.origin)) return s.base;
  const a = await airport(trip.origin);
  return a && { name: a.city, lat: a.lat, lon: a.lon };
}

export interface Arrival {
  way: Way;
  cost: number;
  minutes: number;
  flight?: Flight;
  ride?: Ride;
}
const total = (o: { out: Leg; back?: Leg }) => o.out.minutes + (o.back?.minutes ?? 0);
/** La mejor opción de cada forma de llegar. */
export function arrivals(flights: Flight[], rides: Ride[]): Arrival[] {
  const f = flights[0];
  const out: Arrival[] = f ? [{ way: 'avion', cost: cost(f), minutes: total(f), flight: f }] : [];
  for (const mode of ['tren', 'bus', 'coche'] as const) {
    const r = rides.find((x) => x.mode === mode);
    if (r) out.push({ way: mode, cost: r.price, minutes: total(r), ride: r });
  }
  return out;
}
/** Lo que se ha pedido, si existe; si no, lo que mejor equilibra precio y tiempo. El coche solo se propone si no hay otra cosa: puede que no se tenga. */
export function pickArrival(trip: Pick<Trip, 'by' | 'level' | 'travellers' | 'end' | 'start'>, list: Arrival[], fx: number, cap?: number): Arrival | undefined {
  const asked = list.find((a) => a.way === trip.by);
  if (asked) return asked;
  const legs = trip.end && trip.end !== trip.start ? 2 : 1;
  const score = (a: Arrival) => wayScore({ cost: a.cost, minutes: a.minutes, legs, plane: a.way === 'avion', left: (a.flight ?? a.ride)!.out.left }, trip.level, trip.travellers, fx, cap);
  const open = list.filter((a) => a.way !== 'coche');
  return (open.length ? open : list).sort((a, b) => score(a) - score(b))[0];
}

/** Lo que el reparto del presupuesto deja para llegar. */
export function goCap(trip: Trip): number | undefined {
  const { vuelo } = normalizeShares(sharesOf(trip));
  return trip.budget && vuelo ? (trip.budget * vuelo) / 100 : undefined;
}

interface Ways {
  flights: Flight[];
  rides: Ride[];
  best?: Arrival;
  /** Por qué no hay nada que buscar. */
  none?: Step;
}
/** Busca cómo llegar y elige, sin tocar el plan. */
async function lookWays(trip: Trip): Promise<Ways> {
  const none = (state: Step['state'], text: string): Ways => ({ none: { state, text }, flights: [], rides: [] });
  const from = await startPoint(trip);
  if (!from) return none('falta', 'Falta el aeropuerto o la ciudad de salida');
  const km = distanceKm(from.lat, from.lon, trip.lat!, trip.lon!);
  if (km < 30) return none('hecho', 'Está al lado de casa');
  const end = trip.end !== trip.start ? trip.end : undefined;
  const cap = goCap(trip);
  let failure: unknown;
  const flying = async (): Promise<Flight[]> => {
    if (!trip.origin || !trip.airport || (await closeBy(trip))) return [];
    return findFlights({
      from: trip.origin, to: await airportsFor(trip.airport, trip.lat!, trip.lon!), start: trip.start!, end, adults: trip.travellers, level: trip.level, currency: trip.currency, cap,
    })
      .then((list) =>
        Promise.all(
          list.map(async (f) => {
            // Los traslados normales de aeropuerto ya se cuentan; aquí solo los que quedan lejos de verdad.
            const a = await airport(f.out.to);
            const km = a ? distanceKm(a.lat, a.lon, trip.lat!, trip.lon!) : 0;
            return km > 40 ? { ...f, out: { ...f.out, left: Math.round(km) } } : f;
          }),
        ),
      )
      .then(async (list) => {
        if (trip.level !== 'barato' || !list.some((f) => f.out.left)) return list;
        const fx = await rate('EUR', trip.currency).catch(() => 1);
        const real = (f: Flight) => cost(f) + lastStretch(f.out.left, trip.travellers, end ? 2 : 1) * fx;
        return [...list].sort((a, b) => real(a) - real(b));
      })
      .catch((e: unknown) => {
        failure = e;
        return [];
      });
  };
  const byLand = trip.by && trip.by !== 'avion';
  const riding = async (): Promise<Ride[]> => {
    if (km > (byLand ? 3000 : 1500)) return [];
    const r = await findRides({ from, to: { name: trip.destination.split(',')[0]!, lat: trip.lat!, lon: trip.lon! }, start: trip.start!, end, people: trip.travellers, currency: trip.currency }).catch(
      (error: unknown) => ({ rides: [] as Ride[], error }),
    );
    if (r.error) failure ??= r.error;
    return r.rides;
  };
  const [flights, rides] = await Promise.all([flying(), riding()]);
  const list = arrivals(flights, rides);
  const best = pickArrival(trip, list, list.length > 1 ? await rate('EUR', trip.currency).catch(() => 1) : 1, cap);
  if (!best && failure) throw failure;
  return { flights, rides, best };
}

type Going = { step: Step; flights: Flight[]; rides: Ride[]; way?: Way };
async function goStep(trip: Trip, seen?: Promise<Ways>): Promise<Going> {
  const none = (state: Step['state'], text: string): Going => ({ step: { state, text }, flights: [], rides: [] });
  if ((await mine(trip.id)).some((i) => (i.kind === 'vuelo' || i.kind === 'transporte') && i.date === trip.start)) return none('hecho', 'Ya tienes cómo llegar en tu plan');
  if (trip.start! < today()) return none('falta', 'El viaje ya ha empezado');
  const { flights, rides, best, none: why } = await (seen?.catch(() => lookWays(trip)) ?? lookWays(trip));
  if (why) return none(why.state, why.text);
  if (!best) {
    await replace(trip, ['vuelo', 'transporte'], []);
    return none('falta', 'No encuentro cómo llegar en esas fechas');
  }
  await replace(trip, ['vuelo', 'transporte'], best.flight ? flightItems(trip, best.flight) : rideItems(trip, best.ride!));
  const text = best.flight ? flightText(trip, best.flight) : rideText(trip, best.ride!);
  const missed = trip.by && trip.by !== best.way ? `No hay ${NAMES[trip.by]} para ese trayecto. ` : '';
  return { step: { state: missed ? 'falta' : 'hecho', text: missed + text }, flights: varied(flights, 6), rides, way: best.way };
}
const NAMES: Record<Way, string> = { avion: 'vuelos', tren: 'trenes', bus: 'autobuses', coche: 'carretera' };
const cost = (o: { price: number; rate: number }) => o.price * o.rate;
const flightText = (trip: Trip, f: Flight) => `Vuelo de ${f.out.airlines}, ${money(cost(f), trip.currency, 0)}`;
const rideText = (trip: Trip, r: Ride) => `${RIDE[r.mode]}${r.out.airlines ? ` de ${r.out.airlines}` : ''}, unos ${money(r.price, trip.currency, 0)}`;

const thumb = async (s: Stay): Promise<Stay> => {
  if (!s.thumb?.startsWith('data:')) return s;
  try {
    // Sin `fetch`: la política de seguridad de la página no deja leer así una imagen incrustada.
    const [head, data] = s.thumb.split(',') as [string, string];
    const raw = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const small = await shrink(new Blob([raw], { type: /:(.*?);/.exec(head)?.[1] }), 320, 0.7);
    return { ...s, thumb: await new Promise<string>((ok, no) => {
      const r = new FileReader();
      r.onload = () => ok(r.result as string);
      r.onerror = no;
      r.readAsDataURL(small);
    }) };
  } catch {
    return { ...s, thumb: undefined };
  }
};

/** Lo que se pregunta para dormir esas noches, sabiendo lo que cuesta llegar. */
export function stayQuery(trip: Trip, from: string, to: string, paid?: number): StayQuery {
  const n = daysBetween(from, to);
  const cap = stayCap(trip, paid, n);
  return {
    lat: trip.lat!, lon: trip.lon!, from, to, nights: n, adults: trip.travellers, level: trip.level, currency: trip.currency,
    cap: cap === undefined ? undefined : Math.max(cap, 1),
  };
}
const paidFor = (items: Item[]) => {
  const ways = items.filter((i) => (i.kind === 'vuelo' || i.leg) && i.price);
  return ways.length ? ways.reduce((s, i) => s + i.price! * (i.rate ?? 1), 0) : undefined;
};
/** Primera y última noche, según a qué hora se llega y se vuelve. */
function sleepSpan(trip: Trip, items: Item[]) {
  const b = bounds(trip, items);
  // Si se aterriza de madrugada, hay que dormir ya esa noche.
  const landed = b.from.time && b.from.time < '05:00' ? addDays(b.from.date, -1) : b.from.date;
  return { from: landed < today() ? today() : landed, to: b.to.date };
}

/** Empieza a preguntar por el alojamiento sin saber aún cómo se llega: casi siempre las noches son las del viaje. */
async function headStart(trip: Trip, memo: StayMemo) {
  if (!nights(trip) || trip.start! < today() || (await mine(trip.id)).some((i) => i.kind === 'alojamiento')) return;
  // El tope más alto que puede tocar: si luego es menor, sirve la misma lista.
  await findStays(stayQuery(trip, trip.start!, trip.end!, 0), memo);
}
async function stayStep(trip: Trip, memo?: StayMemo): Promise<{ step: Step; stays: Stay[] }> {
  const none = (state: Step['state'], text: string) => ({ step: { state, text }, stays: [] });
  const items = await ofTrip('items', trip.id);
  const own = await mine(trip.id);
  const { from, to } = sleepSpan(trip, items);
  if (nights(trip) === 0 || from >= to) return none('hecho', 'Vas y vuelves en el día');
  const gap = nightGaps({ ...trip, start: from, end: to }, own)[0];
  if (!gap) return none('hecho', 'Ya tienes dónde dormir en tu plan');
  const { list, over } = await findStays(stayQuery(trip, gap.from, gap.to, paidFor(items)), memo);
  if (!list.length) {
    await replace(trip, ['alojamiento'], []);
    return none('falta', 'trivago no tiene nada para esas fechas');
  }
  const stays = await Promise.all(list.slice(0, 6).map(thumb));
  await replace(trip, ['alojamiento'], [stayItem(trip, stays[0]!)]);
  const text = stayText(trip, stays[0]!);
  return { step: over ? { state: 'falta', text: `${text}. Es de lo más barato que hay y cuesta más de lo previsto para dormir` } : { state: 'hecho', text }, stays };
}
const stayText = (trip: Trip, s: Stay) => `${s.name}, ${money(cost(s), trip.currency, 0)}`;

const daysText = ({ plans, routes, picks }: Filled) => {
  const extra = [picks.length && (picks.length === 1 ? '1 actividad' : `${picks.length} actividades`), routes && `${routes === 1 ? '1 ruta' : `${routes} rutas`} de montaña`].filter(Boolean);
  return `${plans === 1 ? '1 plan' : `${plans} planes`} por días${extra.length ? `, con ${extra.join(' y ')}` : ''}`;
};

/* ---------- El precio antes de crear el viaje ---------- */

export interface Quote {
  way?: Way;
  go?: number;
  stay?: number;
  total: number;
}
const FRESH = 600000;
const quotes = new Map<string, { at: number; ways: Promise<Ways>; memo: StayMemo; got: Promise<Quote> }>();
/** Todo lo que cambia el precio de llegar y dormir. */
export const priceKey = (t: Trip) => JSON.stringify([t.lat, t.lon, t.start, t.end, t.origin, t.airport, t.travellers, t.level, t.budget, t.currency, t.by, t.shares]);
/**
 * Lo que costaría llegar y dormir, con la misma búsqueda que prepara el viaje. Lo encontrado se guarda un rato:
 * si el viaje se crea enseguida se usa eso mismo, y el precio que se vio es el que sale.
 */
export function quoteTrip(trip: Trip): Promise<Quote> {
  const key = priceKey(trip);
  const had = quotes.get(key);
  if (had && Date.now() - had.at < FRESH) return had.got;
  for (const [k, q] of quotes) if (Date.now() - q.at >= FRESH) quotes.delete(k);
  const memo: StayMemo = new Map();
  headStart(trip, memo).catch(() => undefined);
  const ways = lookWays(trip);
  const price = async (): Promise<Quote> => {
    const { best } = await ways;
    const items = best?.flight ? flightItems(trip, best.flight) : best?.ride ? rideItems(trip, best.ride) : [];
    const { from, to } = sleepSpan(trip, items);
    const bed = nights(trip) && from < to ? (await findStays(stayQuery(trip, from, to, paidFor(items)), memo)).list[0] : undefined;
    const stay = bed && cost(bed);
    return { way: best?.way, go: best?.cost, stay, total: (best?.cost ?? 0) + (stay ?? 0) };
  };
  const got = price();
  quotes.set(key, { at: Date.now(), ways, memo, got });
  got.catch(() => quotes.get(key)?.got === got && quotes.delete(key));
  return got;
}
/** Lo ya buscado para ese viaje. Solo sirve una vez: al buscar de nuevo se quieren precios nuevos. */
function takeQuote(trip: Trip) {
  const key = priceKey(trip);
  const q = quotes.get(key);
  quotes.delete(key);
  return q && Date.now() - q.at < FRESH ? q : undefined;
}

/** Lo que falta por saber para poder buscar. */
export function missingData(t: Trip, base = false): string[] {
  return [!t.start && 'las fechas', !t.origin && !base && 'tu aeropuerto de salida'].filter((x): x is string => !!x);
}

export async function planTrip(tripId: string): Promise<void> {
  if (running.has(tripId)) return;
  const steps = { ...WAIT };
  running.set(tripId, steps);
  const set = (id: StepId, s: Step) => {
    steps[id] = s;
    running.set(tripId, { ...steps });
    emit('searches');
  };
  emit('searches');
  let result: Search | undefined;
  try {
    if (navigator.onLine === false) throw new NetError('Sin conexión');
    let trip = await get('trips', tripId);
    if (!trip) return;
    // Un destino escrito a mano, sin elegirlo de la lista, aún no está situado.
    if (trip.lat === undefined || trip.lon === undefined) {
      const p = (await searchCities(trip.destination))[0];
      if (!p) throw new NetError(`No encuentro «${trip.destination}» en el mapa. Edita el viaje y elige el destino de la lista`);
      trip = { ...trip, lat: p.lat, lon: p.lon };
    }
    if (!trip.airport) trip = { ...trip, airport: (await nearestAirport(trip.lat!, trip.lon!))?.code };
    const cur = await get('trips', tripId);
    if (!cur) return;
    trip = { ...cur, lat: trip.lat, lon: trip.lon, airport: trip.airport };
    if (cur.lat !== trip.lat || cur.airport !== trip.airport) await put('trips', trip);
    const t = trip;
    result = { id: tripId, tripId, at: Date.now(), key: searchKey(t), steps, flights: [], stays: [], sights: [] };

    // Lo que se puso para otro destino u otras fechas ya no vale, aunque ahora no se encuentre nada.
    const prev = await get('searches', tripId);
    if (prev?.key && where(prev.key) !== where(result.key)) await replace(t, ['vuelo', 'transporte', 'alojamiento', 'actividad', 'comida'], []);

    const watching = videosFor(t.destination);
    const packing = pack(t).catch(failed).then((s) => set('maleta', s));
    if (!t.start) {
      const wait: Step = { state: 'falta', text: 'Faltan las fechas' };
      set('vuelo', wait);
      set('alojamiento', wait);
      set('sitios', { state: 'falta', text: 'Con fechas te los reparto por días' });
    } else if ((t.end ?? t.start) < today()) {
      const past: Step = { state: 'falta', text: 'Este viaje ya ha terminado' };
      for (const id of ['vuelo', 'alojamiento', 'sitios'] as const) set(id, past);
    } else {
      let dry = false;
      // Las rutas de un sitio no cambian de un día para otro: si ya se tienen, no se vuelven a pedir.
      const known = prev?.key && prev.hikes?.length && String(JSON.parse(prev.key).slice(1, 3)) === `${t.lat},${t.lon}` ? prev : undefined;
      const green = known
        ? Promise.resolve<[Sight[], Hike[]]>([known.wild ?? [], known.hikes!])
        : t.outdoors
        ? findNature({ lat: t.lat!, lon: t.lon! })
            .catch((): Sight[] => [])
            .then(async (wild): Promise<[Sight[], Hike[]]> => [wild, await findHikes({ lat: t.lat!, lon: t.lon! }, wild).catch(() => ((dry = true), []))])
        : Promise.resolve<[Sight[], Hike[]]>([[], []]);
      const spots = sights(t.lat!, t.lon!, t.destination).then(
        async (list) => ({ list, wishes: await locate(t, readWishes(t.wishes), list), error: undefined }),
        async (error: unknown) => ({ list: [] as Sight[], wishes: await locate(t, readWishes(t.wishes), []), error }),
      );
      // Buscando lo más barato, lo que se ahorra deja sitio para hacer algo cada día. Sin respuesta queda sin definir: no es lo mismo que no haber nada.
      const from = t.start < today() ? today() : t.start;
      const doing = t.level !== 'barato' ? undefined
        : findTours({ destination: t.destination, lat: t.lat!, lon: t.lon!, start: from, end: t.end ?? t.start, people: t.travellers, currency: t.currency }).catch(() => undefined);
      const seen = takeQuote(t);
      const memo: StayMemo = seen?.memo ?? new Map();
      headStart(t, memo).catch(() => undefined);
      // Primero cómo se llega: de su precio y su hora dependen el tope para dormir y la primera noche.
      await goStep(t, seen?.ways).then(({ step, flights, rides, way }) => {
        const r = result!;
        [r.flights, r.rides, r.way] = [flights, rides, way];
        r.flight = way === 'avion' ? flights[0]?.id : undefined;
        r.ride = rides.find((x) => x.mode === way)?.id;
        set('vuelo', step);
      }).catch((e: unknown) => set('vuelo', failed(e)));
      await stayStep(t, memo).then(({ step, stays }) => {
        result!.stays = stays;
        result!.stay = stays[0]?.id;
        set('alojamiento', step);
      }).catch((e: unknown) => set('alojamiento', failed(e)));
      const [{ list, wishes, error }, [wild, hikes]] = await Promise.all([spots, green]);
      [result.sights, result.wild, result.hikes, result.dry] = [list.slice(0, 40), wild, hikes, dry || undefined];
      const { done, tours } = await settle(t, await doing, (x) => fillDays(t, result!.sights, wishes, t.outdoors ? wild : [], t.outdoors ? hikes : [], x));
      result.tours = tours;
      set(
        'sitios',
        error && !done.plans ? failed(error)
        : !done.plans ? { state: 'falta', text: 'No he encontrado sitios destacados cerca' }
        : dry ? { state: 'falta', text: `${daysText(done)}. Faltan las rutas de montaña` }
        : { state: 'hecho', text: daysText(done) + (t.outdoors && !hikes.length ? '. No hay rutas señalizadas cerca' : '') },
      );
    }
    await packing;
    Object.assign(result, await watching);
  } catch (e) {
    for (const id of Object.keys(steps) as StepId[]) if (steps[id].state === 'busca') steps[id] = failed(e);
    result ??= { id: tripId, tripId, at: Date.now(), key: '', steps, flights: [], stays: [], sights: [] };
  } finally {
    running.delete(tripId);
    if (result && (await get('trips', tripId))) await put('searches', { ...result, steps: { ...steps } });
    else emit('searches');
  }
}

/* ---------- Cambiar de opción ---------- */

async function reload(tripId: string) {
  const [trip, s] = [await get('trips', tripId), await get('searches', tripId)];
  return trip && s && !running.has(tripId) ? { trip, s } : undefined;
}
/** Llena los días y confirma las actividades elegidas; si para ese día no queda sitio, entra otra. */
async function settle(trip: Trip, tours: Tour[] | undefined, fill: (tours?: Tour[]) => Promise<Filled>): Promise<{ done: Filled; tours?: Tour[] }> {
  let done = await fill(tours);
  for (let n = 0; n < 4 && tours && done.picks.length; n++) {
    const sure = await confirmTours(tours, done.picks, trip.travellers);
    if (!sure.changed) break;
    tours = sure.tours;
    // A la última, nada de pago sin confirmar.
    done = await fill(n === 3 ? sureOnly(tours) : tours);
  }
  return { done, tours };
}
/** Vuelve a repartir los días con lo que ya se encontró: los apuntes ya situados conservan su sitio. */
async function refill(trip: Trip, s: Search) {
  const placed = await ofTrip('items', trip.id);
  const wishes = readWishes(trip.wishes).map((w) => {
    const i = placed.find((x) => x.auto && x.title === w.text);
    return { ...w, lat: i?.lat, lon: i?.lon };
  });
  return settle(trip, s.tours, (tours) => fillDays(trip, s.sights, wishes, s.wild, s.hikes, tours));
}

const seeking = new Set<string>();
export const isSeeking = (tripId: string) => seeking.has(tripId);
/**
 * El servidor de rutas pasa ratos lleno. En vez de hacer esperar al resto, se insiste por detrás y, cuando
 * contesta, las rutas entran en el plan. Devuelve si se han encontrado.
 */
export async function seekHikes(tripId: string): Promise<boolean> {
  const r = await reload(tripId);
  if (!r?.s.dry || !r.trip.outdoors || r.trip.lat === undefined || seeking.has(tripId)) return false;
  const at = { lat: r.trip.lat, lon: r.trip.lon! };
  seeking.add(tripId);
  emit('searches');
  try {
    const wild = r.s.wild?.length ? r.s.wild : await findNature(at).catch((): Sight[] => []);
    const hikes = await findHikes(at, wild, 10);
    // Entretanto se puede haber cambiado el viaje o lanzado otra búsqueda.
    const now = await reload(tripId);
    if (!now?.s.dry || now.trip.lat !== at.lat || now.trip.lon !== at.lon) return false;
    const s: Search = { ...now.s, wild, hikes, dry: undefined };
    const { done, tours } = await refill(now.trip, s);
    await put('searches', { ...s, tours, steps: { ...s.steps, sitios: { state: 'hecho', text: daysText(done) + (hikes.length ? '' : '. No hay rutas señalizadas cerca') } } });
    return hikes.length > 0;
  } catch {
    return false;
  } finally {
    seeking.delete(tripId);
    emit('searches');
  }
}

export async function chooseFlight(tripId: string, id: string) {
  const r = await reload(tripId);
  const f = r?.s.flights.find((x) => x.id === id);
  if (r && f) await arrive(r.trip, r.s, flightItems(r.trip, f), { way: 'avion', flight: id, ride: undefined }, flightText(r.trip, f));
}
export async function chooseRide(tripId: string, id: string) {
  const r = await reload(tripId);
  const x = r?.s.rides?.find((o) => o.id === id);
  if (r && x) await arrive(r.trip, r.s, rideItems(r.trip, x), { way: x.mode, ride: id, flight: undefined }, rideText(r.trip, x));
}
async function arrive(trip: Trip, old: Search, items: Item[], patch: Partial<Search>, text: string) {
  const tripId = trip.id;
  const before = bounds(trip, await ofTrip('items', tripId));
  await replace(trip, ['vuelo', 'transporte'], items);
  const after = bounds(trip, await ofTrip('items', tripId));
  let s: Search = { ...old, ...patch, steps: { ...old.steps, vuelo: { state: 'hecho', text } } };
  await put('searches', s);
  // Si se llega o se vuelve otro día, las noches ya no son las mismas.
  if (s.stays.length && (before.from.date !== after.from.date || before.to.date !== after.to.date)) {
    running.set(tripId, { ...s.steps, alojamiento: WAIT.alojamiento });
    emit('searches');
    try {
      const { step, stays } = await stayStep(trip);
      s = { ...s, stays, stay: stays[0]?.id, steps: { ...s.steps, alojamiento: step } };
    } catch (e) {
      s = { ...s, steps: { ...s.steps, alojamiento: failed(e) } };
    }
    running.delete(tripId);
    await put('searches', s);
  }
  const { done, tours } = await refill(trip, s);
  const sitios: Step = s.steps.sitios.state === 'hecho' ? { state: 'hecho', text: daysText(done) } : s.steps.sitios;
  if (await get('trips', tripId)) await put('searches', { ...s, tours, steps: { ...s.steps, sitios } });
}
/** Añade una ruta al plan, sin día: lo pone quien viaja. */
export async function addHike(tripId: string, id: string) {
  const r = await reload(tripId);
  const h = r?.s.hikes?.find((x) => x.id === id);
  if (r && h) await put('items', { ...hikeItem(r.trip, h), auto: undefined });
}
export async function addWild(tripId: string, title: string) {
  const r = await reload(tripId);
  const s = r?.s.wild?.find((x) => x.title === title);
  if (r && s) await put('items', { ...row(r.trip, { kind: 'actividad', title: s.title, place: s.title, lat: s.lat, lon: s.lon, link: s.url, notes: s.description || undefined }), auto: undefined });
}
export async function addTour(tripId: string, id: string) {
  const r = await reload(tripId);
  const t = r?.s.tours?.find((x) => x.id === id);
  if (r && t) await put('items', { ...tourItem(r.trip, t), auto: undefined });
}
export async function chooseStay(tripId: string, id: string) {
  const r = await reload(tripId);
  const h = r?.s.stays.find((x) => x.id === id);
  if (!r || !h) return;
  await replace(r.trip, ['alojamiento'], [stayItem(r.trip, h)]);
  await put('searches', { ...r.s, stay: id, steps: { ...r.s.steps, alojamiento: { state: 'hecho', text: stayText(r.trip, h) } } });
}

/** Al reservar, el gasto pasa a contar y las búsquedas siguientes lo respetan. */
export async function markBooked(tripId: string, what: 'llegar' | 'alojamiento') {
  const items = (await ofTrip('items', tripId)).filter((i) => i.auto && (what === 'llegar' ? i.kind === 'vuelo' || !!i.leg : i.kind === what));
  await putAll('items', items.map((i) => ({ ...i, auto: undefined, status: 'reservado' as const })));
}

