import { airport, distanceKm, fold, nearestAirport } from './airports';
import { NetError, searchCities, searchPlaces, sights, weather } from './api';
import { money, nightGaps, nights, normalizeShares, sharesOf } from './budget';
import { addDays, dayShort, daysBetween, eachDay, today } from './dates';
import { del, emit, get, ofTrip, put, putAll, uid } from './db';
import { shrink } from './media';
import { packingTemplates } from './packing';
import { airportsFor, findFlights, findStays } from './prices';
import type { Flight, Item, Kind, Leg, Level, Search, Sight, Stay, Step, StepId, Trip } from './types';

/* Prepara un viaje entero: busca vuelo, alojamiento y sitios, y los reparte por días como ideas del plan. */

/** Búsquedas en marcha. Sobreviven a cambiar de pantalla; el resultado se guarda en `searches`. */
const running = new Map<string, Record<StepId, Step>>();
export const progressOf = (tripId: string) => running.get(tripId);

/** Datos que cambian el resultado. Si dejan de coincidir con los de la última búsqueda, conviene repetirla. */
export const searchKey = (t: Trip) =>
  JSON.stringify([t.destination, t.lat, t.lon, t.start, t.end, t.origin, t.airport, t.travellers, t.level, t.budget, t.wishes?.trim() || undefined]);

/** Solo destino, fechas y aeropuertos. */
const where = (key: string) => JSON.stringify((JSON.parse(key) as unknown[]).slice(0, 7));

/* ---------- Reparto por días ---------- */

interface Moment {
  date: string;
  time?: string;
}
const mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5);

/** Horas a las que empezar una visita. Son orientativas: no se conocen los horarios de cada sitio. */
const HOURS: Record<Level, string[]> = {
  mochilero: ['10:00', '12:00', '16:30', '18:30'],
  medio: ['10:00', '12:30', '17:00'],
  comodo: ['10:30', '12:30', '17:00'],
  lujo: ['11:00', '17:00'],
};
const MEALS = { comida: '14:00', cena: '20:30' };

/** Cuándo se llega y cuándo hay que irse, según los vuelos del plan. */
export function bounds(trip: Trip, items: Item[]): { from: Moment; to: Moment } {
  const flights = items.filter((i) => i.kind === 'vuelo' && i.date).sort((a, b) => `${a.date}${a.time ?? ''}`.localeCompare(`${b.date}${b.time ?? ''}`));
  const goes = flights.find((f) => daysBetween(trip.start!, f.date!) <= 1 && !(f.from === trip.airport && trip.airport));
  const last = flights.at(-1);
  const back = last && last !== goes && daysBetween(last.date!, trip.end!) <= 1 ? last : undefined;
  return {
    from: goes ? { date: goes.endDate ?? goes.date!, time: goes.endTime } : { date: trip.start! },
    to: back ? { date: back.date!, time: back.time } : { date: trip.end! },
  };
}

/** Horas libres de cada día: tras aterrizar se deja un rato, y antes de volver, tiempo para ir al aeropuerto. */
export function freeHours(hours: string[], from: Moment, to: Moment, busy: Item[] = []): { date: string; hours: string[] }[] {
  return eachDay(from.date, to.date).map((date) => {
    const taken = busy.filter((i) => i.date === date && i.time && i.kind !== 'vuelo' && i.kind !== 'alojamiento').map((i) => mins(i.time!));
    return {
      date,
      hours: hours.filter((h) => {
        const m = mins(h);
        if (date === from.date && from.time && m < mins(from.time) + 150) return false;
        if (date === to.date && to.time && m + 90 > mins(to.time) - 180) return false;
        return !taken.some((t) => Math.abs(t - m) < 90);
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
  // Los días con más hueco eligen primero, y se llevan lo más importante con lo que tenga alrededor.
  for (const d of [...days].sort((a, b) => b.hours.length - a.hours.length)) {
    const seed = d.hours.length ? pool.shift() : undefined;
    if (!seed) continue;
    const day = [seed];
    while (day.length < d.hours.length && pool.length) {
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
  const total = `Precio de Kiwi.com para ${people(trip.travellers)}${f.back ? ', ida y vuelta' : ''}, visto el ${dayShort(today())}`;
  return [one(f.out, { ...price, notes: `${note(f.out)}\n${total}` }), ...(f.back ? [one(f.back, { notes: `${note(f.back)}\nEl precio está en la ida` })] : [])];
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

/** Reparte apuntes y sitios por los días que dejan libres los vuelos y lo que ya hubiera en el plan. */
async function fillDays(trip: Trip, list: Sight[], wishes: (Wish & Spot)[]): Promise<number> {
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
    const s = match(list.filter((x) => !used.has(x)), w.place);
    if (s) fromSight(s, w.text);
    else visits.push({ lat: w.lat, lon: w.lon, item: { kind: 'actividad', title: w.text, place: w.lat === undefined ? undefined : w.place, lat: w.lat, lon: w.lon, notes: 'De tus apuntes' } });
  }
  const asked = visits.length;
  for (const s of list) if (!used.has(s) && !planned(s.title)) fromSight(s);

  const rows: Item[] = [];
  const placed = new Set<unknown>();
  const hours = HOURS[trip.level];
  const days = freeHours(hours, b.from, b.to, own);
  for (const p of arrange(visits, days, base)) {
    placed.add(p.spot);
    rows.push(row(trip, { ...p.spot.item, date: p.date, time: p.time }));
  }
  // Un apunte que no cabe no se pierde: queda sin día.
  for (const v of visits.slice(0, asked)) if (!placed.has(v)) rows.push(row(trip, v.item));
  const tables = freeHours(Object.values(MEALS), b.from, b.to, own);
  for (const w of meals) {
    const at = MEALS[w.meal!];
    const day = tables.find((d) => d.hours.includes(at));
    if (day) day.hours = day.hours.filter((h) => h !== at);
    rows.push(row(trip, { kind: 'comida', title: w.text, place: w.lat === undefined ? undefined : w.place, lat: w.lat, lon: w.lon, date: day?.date, time: day && at, notes: 'De tus apuntes' }));
  }
  await replace(trip, ['actividad', 'comida'], rows);
  return rows.length;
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
  const cap = Math.min(left, base * (trip.level === 'mochilero' ? 1 : 1.5));
  return Math.max(cap / n, 0);
}

/* ---------- La búsqueda ---------- */

const WAIT: Record<StepId, Step> = {
  vuelo: { state: 'busca', text: 'Buscando vuelos en Kiwi.com' },
  alojamiento: { state: 'busca', text: 'Buscando alojamiento en trivago' },
  sitios: { state: 'busca', text: 'Buscando qué ver y repartiéndolo por días' },
  maleta: { state: 'busca', text: 'Mirando el tiempo para la maleta' },
};
const failed = (e: unknown): Step => ({ state: 'fallo', text: e instanceof NetError ? e.message : 'No se pudo completar' });

/** Trayecto que se puede hacer sin avión: el aeropuerto de salida está al lado del destino. */
async function closeBy(trip: Trip) {
  const a = await airport(trip.origin);
  return !!a && distanceKm(a.lat, a.lon, trip.lat!, trip.lon!) < 150;
}

async function flightStep(trip: Trip): Promise<{ step: Step; flights: Flight[] }> {
  const none = (state: Step['state'], text: string) => ({ step: { state, text }, flights: [] });
  if ((await mine(trip.id)).some((i) => (i.kind === 'vuelo' || i.kind === 'transporte') && i.date === trip.start)) return none('hecho', 'Ya tienes cómo llegar en tu plan');
  if (trip.start! < today()) return none('falta', 'El viaje ya ha empezado');
  if (!trip.origin) return none('falta', 'Falta el aeropuerto de salida');
  if (!trip.airport) return none('falta', 'No hay ningún aeropuerto cerca del destino');
  if (await closeBy(trip)) return none('falta', 'Está cerca de tu aeropuerto: mejor en tren, autobús o coche');
  const share = trip.budget && (trip.budget * normalizeShares(sharesOf(trip)).vuelo) / 100;
  const flights = await findFlights({
    from: trip.origin, to: await airportsFor(trip.airport, trip.lat!, trip.lon!), start: trip.start!, end: trip.end !== trip.start ? trip.end : undefined,
    adults: trip.travellers, level: trip.level, currency: trip.currency, cap: share || undefined,
  });
  if (!flights.length) {
    await replace(trip, ['vuelo'], []);
    return none('falta', 'No hay vuelos para esas fechas en Kiwi.com');
  }
  await replace(trip, ['vuelo'], flightItems(trip, flights[0]!));
  return { step: { state: 'hecho', text: flightText(trip, flights[0]!) }, flights: flights.slice(0, 6) };
}
const cost = (o: { price: number; rate: number }) => o.price * o.rate;
const flightText = (trip: Trip, f: Flight) => `${f.out.airlines}, ${money(cost(f), trip.currency, 0)}`;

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

async function stayStep(trip: Trip): Promise<{ step: Step; stays: Stay[] }> {
  const none = (state: Step['state'], text: string) => ({ step: { state, text }, stays: [] });
  const items = await ofTrip('items', trip.id);
  const own = await mine(trip.id);
  const b = bounds(trip, items);
  // Si se aterriza de madrugada, hay que dormir ya esa noche.
  const landed = b.from.time && b.from.time < '05:00' ? addDays(b.from.date, -1) : b.from.date;
  const from = landed < today() ? today() : landed;
  if (nights(trip) === 0 || from >= b.to.date) return none('hecho', 'Vas y vuelves en el día');
  const gap = nightGaps({ ...trip, start: from, end: b.to.date }, own)[0];
  if (!gap) return none('hecho', 'Ya tienes dónde dormir en tu plan');
  const n = daysBetween(gap.from, gap.to);
  const flights = items.filter((i) => i.kind === 'vuelo' && i.price);
  const flightCost = flights.length ? flights.reduce((s, i) => s + i.price! * (i.rate ?? 1), 0) : undefined;
  const cap = stayCap(trip, flightCost, n);
  const { list, over } = await findStays({
    lat: trip.lat!, lon: trip.lon!, from: gap.from, to: gap.to, nights: n, adults: trip.travellers, level: trip.level, currency: trip.currency,
    cap: cap === undefined ? undefined : Math.max(cap, 1),
  });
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

const daysText = (n: number) => (n === 1 ? '1 plan repartido' : `${n} planes repartidos por días`);

/** Lo que falta por saber para poder buscar. */
export function missingData(t: Trip): string[] {
  return [!t.start && 'las fechas', !t.origin && 'tu aeropuerto de salida'].filter((x): x is string => !!x);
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
    if (prev?.key && where(prev.key) !== where(result.key)) await replace(t, ['vuelo', 'alojamiento', 'actividad', 'comida'], []);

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
      const spots = sights(t.lat!, t.lon!, t.destination).then(
        async (list) => ({ list, wishes: await locate(t, readWishes(t.wishes), list), error: undefined }),
        async (error: unknown) => ({ list: [] as Sight[], wishes: await locate(t, readWishes(t.wishes), []), error }),
      );
      // Primero el vuelo: de su precio y su hora de llegada dependen el tope y la primera noche.
      await flightStep(t).then(({ step, flights }) => {
        result!.flights = flights;
        result!.flight = flights[0]?.id;
        set('vuelo', step);
      }).catch((e: unknown) => set('vuelo', failed(e)));
      await stayStep(t).then(({ step, stays }) => {
        result!.stays = stays;
        result!.stay = stays[0]?.id;
        set('alojamiento', step);
      }).catch((e: unknown) => set('alojamiento', failed(e)));
      const { list, wishes, error } = await spots;
      result.sights = list.slice(0, 40);
      const n = await fillDays(t, list, wishes);
      set('sitios', error ? failed(error) : n ? { state: 'hecho', text: daysText(n) } : { state: 'falta', text: 'No he encontrado sitios destacados cerca' });
    }
    await packing;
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
/** Vuelve a repartir los días sin consultar a nadie: los apuntes ya situados conservan su sitio. */
async function refill(trip: Trip, s: Search) {
  const placed = await ofTrip('items', trip.id);
  const wishes = readWishes(trip.wishes).map((w) => {
    const i = placed.find((x) => x.auto && x.title === w.text);
    return { ...w, lat: i?.lat, lon: i?.lon };
  });
  await fillDays(trip, s.sights, wishes);
}

export async function chooseFlight(tripId: string, id: string) {
  const r = await reload(tripId);
  const f = r?.s.flights.find((x) => x.id === id);
  if (!r || !f) return;
  const before = bounds(r.trip, await ofTrip('items', tripId));
  await replace(r.trip, ['vuelo'], flightItems(r.trip, f));
  const after = bounds(r.trip, await ofTrip('items', tripId));
  let s: Search = { ...r.s, flight: id, steps: { ...r.s.steps, vuelo: { state: 'hecho', text: flightText(r.trip, f) } } };
  await put('searches', s);
  // Si se llega o se vuelve otro día, las noches ya no son las mismas.
  if (s.stays.length && (before.from.date !== after.from.date || before.to.date !== after.to.date)) {
    running.set(tripId, { ...s.steps, alojamiento: WAIT.alojamiento });
    emit('searches');
    try {
      const { step, stays } = await stayStep(r.trip);
      s = { ...s, stays, stay: stays[0]?.id, steps: { ...s.steps, alojamiento: step } };
    } catch (e) {
      s = { ...s, steps: { ...s.steps, alojamiento: failed(e) } };
    }
    running.delete(tripId);
    await put('searches', s);
  }
  await refill(r.trip, s);
}
export async function chooseStay(tripId: string, id: string) {
  const r = await reload(tripId);
  const h = r?.s.stays.find((x) => x.id === id);
  if (!r || !h) return;
  await replace(r.trip, ['alojamiento'], [stayItem(r.trip, h)]);
  await put('searches', { ...r.s, stay: id, steps: { ...r.s.steps, alojamiento: { state: 'hecho', text: stayText(r.trip, h) } } });
}

/** Al reservar, el gasto pasa a contar y las búsquedas siguientes lo respetan. */
export async function markBooked(tripId: string, kind: Kind) {
  const items = (await ofTrip('items', tripId)).filter((i) => i.auto && i.kind === kind);
  await putAll('items', items.map((i) => ({ ...i, auto: undefined, status: 'reservado' as const })));
}

