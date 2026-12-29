import { distanceKm, fold } from './airports';
import { rate } from './api';
import { addDays, daysBetween } from './dates';
import { callTool } from './prices';
import type { Tour, TourSlot } from './types';

/**
 * Actividades de GuruWalk: free tours, en los que se paga la voluntad, y actividades baratas de pago.
 * Es un servicio público de solo lectura y sin clave: https://ai.guruwalk.com/docs/walkers
 */
const GURU = 'https://back.guruwalk.com/mcp';
const ask = async <T>(name: string, args: Record<string, unknown>) => (await callTool(GURU, 'GuruWalk', name, args)).structuredContent as T | undefined;

/** Euros por persona. Lo de pago no pasa de aquí: se trata de que el viaje suba solo un poco. */
export const TOUR_MAX = 25;
/** Lo que se cuenta por persona en un free tour: la media que dice GuruWalk que reciben los guías. */
export const TIP = 10;
/** Se consulta con cuántas personas se va y las fechas; nada más. */
export interface TourQuery {
  destination: string;
  lat: number;
  lon: number;
  start: string;
  end: string;
  people: number;
  currency: string;
}

/* ---------- Qué interesa ---------- */

// Lo que no es una actividad, o lo es a medias.
const SKIP = /traslado|transfer|aeropuerto|consigna|equipaje|wi-?fi|\be?sim\b|tarjeta|tourist card|\bpass\b|\bpases?\b|alquiler|aparcamiento|parking|hop.?on|autobus turistico|audioguia|audio.?tour|autoguiad|juego de pistas|escape|gymkana|\bapp\b/;
const THEMES = [
  /misterio|leyenda|fantasma|macabr|nocturn|de noche|oscur|crimen|destripador|oculta|brujas|terror/,
  /barco|barca|crucero|catamaran|kayak|\bvela\b|navega/,
  /flamenco|espectaculo|concierto|musical|teatro|\bopera\b|\bfado/,
  /bici|bike|segway|patinete/,
  /tapas|gastro|cata\b|catas|\bvinos?\b|paella|cocina|comida|cerveza|degustacion|bodega/,
  /museo|galeria|exposicion|oceanografic|acuario|zoo/,
  /catedral|iglesia|basilica|monasterio|capilla|mezquita|sinagoga|alhambra|palacio|castillo|torre\b|mirador/,
  /guerra|republica|civil|judi|sefarad|arte urbano|grafit|street art|alternativ/,
  /senderismo|trekking|excursion|parque natural/,
];
/** De qué va una actividad, para no repetir. El -1 es el paseo de siempre por el centro. */
export const themeOf = (title: string) => THEMES.findIndex((t) => t.test(fold(title)));
export const cleanTitle = (s: string) =>
  s.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '').replace(/\s+/g, ' ').replace(/\s+([.,:;])\s*/g, '$1 ').replace(/^[\s.,:;-]+|[\s.,:;-]+$/g, '').trim();

const each = (t: Pick<Tour, 'price' | 'rate'>) => (t.price ?? TIP) * t.rate;
/** Cuanto menos, mejor: lo que cuesta, en euros, más lo que le falta para tener buena nota y lo lejos que queda. */
export function tourScore(t: Pick<Tour, 'price' | 'rating' | 'reviews' | 'km'>) {
  const fair = (t.rating * t.reviews + 4.4 * 20) / (t.reviews + 20);
  return (t.price ?? TIP * 0.7) + (5 - fair) * 20 + Math.max(0, (t.km ?? 0) - 3) * 0.3;
}

/* ---------- Reparto ---------- */

export interface TourDay {
  date: string;
  /** Minutos desde medianoche entre los que se puede hacer algo. */
  from: number;
  to: number;
  /** Ratos ya ocupados. */
  busy: [number, number][];
}
export interface TourPick {
  tour: Tour;
  date: string;
  time: string;
  end: string;
  slot?: TourSlot;
}
const mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/** Para las entradas sin hora, o cuando aún no se sabe el horario. */
const ANY = ['11:00', '17:00', '12:30', '19:00', '10:00', '20:00'];

/** El primer pase que cabe ese día, mejor en español. */
export function fits(t: Tour, d: TourDay): { time: string; end: string; slot?: TourSlot } | undefined {
  const length = Math.min(t.minutes || 90, 600);
  const slots = t.days[d.date] ?? (t.open ? [{}] : []);
  const free = (time: string) => {
    const a = mins(time);
    return a >= d.from && a + length <= d.to && !d.busy.some(([x, y]) => a < y && a + length > x);
  };
  for (const slot of [...slots].sort((a, b) => +!!b.es - +!!a.es)) {
    const time = slot.time ? (free(slot.time) ? slot.time : undefined) : ANY.find(free);
    if (time) return { time, end: clock(Math.min(mins(time) + length, 1439)), slot };
  }
  return undefined;
}

/** Una actividad para cada día que se pueda, empezando por los días con menos donde elegir y sin repetir tema. Entre todas no pasan de lo que quede. */
export function pickTours(tours: Tour[], days: TourDay[], spend: { people: number; left?: number } = { people: 1 }): TourPick[] {
  let money = spend.left ?? Infinity;
  const left = days.map((d) => ({ d, n: tours.filter((t) => fits(t, d)).length })).filter((x) => x.n).sort((a, b) => a.n - b.n);
  const used = new Set<string>();
  const themes = new Map<number, number>();
  const out: TourPick[] = [];
  for (const { d } of left) {
    let best: { score: number; pick: TourPick } | undefined;
    for (const tour of tours) {
      const at = used.has(tour.id) ? undefined : fits(tour, d);
      if (!at || tourCost(tour, spend.people, at.slot) > money) continue;
      const other = (at.slot?.es ?? !tour.foreign) ? 0 : 8;
      // Tampoco apetece un paseo guiado cada día: poco a poco compensa pagar algo por cambiar.
      const walks = tour.free ? 6 * out.filter((p) => p.tour.free).length : 0;
      // El precio de ese día manda sobre el «desde».
      const score = tourScore({ ...tour, price: at.slot?.price ?? tour.price }) + other + walks + 15 * (themes.get(themeOf(tour.title)) ?? 0);
      if (!best || score < best.score) best = { score, pick: { tour, date: d.date, ...at } };
    }
    if (!best) continue;
    const { tour } = best.pick;
    money -= tourCost(tour, spend.people, best.pick.slot);
    used.add(tour.id);
    themes.set(themeOf(tour.title), (themes.get(themeOf(tour.title)) ?? 0) + 1);
    out.push(best.pick);
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** La página de reserva abierta en ese día. */
export function tourLink(t: Tour, date?: string) {
  if (!date) return t.url;
  const u = new URL(t.url);
  if (t.free) {
    u.searchParams.set('beginsAt', date);
    u.searchParams.set('endsAt', date);
  } else u.searchParams.set('date', date);
  return u.href;
}
export const tourCost = (t: Tour, people: number, slot?: TourSlot) => Math.round((slot?.price !== undefined ? slot.price * t.rate : each(t)) * people * 100) / 100;

/* ---------- GuruWalk ---------- */

interface Listing {
  type: 'free_tour' | 'product';
  id: number;
  name: string;
  rating?: number;
  reviews_count?: number;
  duration?: number | null;
  pricing_from?: { retail?: number; currency?: string } | null;
  booking_url: string;
}
interface Hub {
  place?: { name: string } | null;
  categories?: { id: string; hub_slug?: string }[];
  featured_products?: Listing[];
  products?: Listing[];
}
interface Session {
  date: string;
  start_time?: string;
  language?: string;
  languages?: string[];
  available?: boolean;
  available_seats?: number;
  pricing?: { currency?: string; rates?: { name: string; price: number }[] };
}
interface Dates {
  type: string;
  product_id: string | number;
  events?: Session[];
  days?: { date: string; available: boolean | null; price_from?: number }[];
}
interface Detail {
  type: string;
  product_id: string | number;
  images?: string[];
  available_languages?: string[];
  meeting_point_latitude?: number | null;
  meeting_point_longitude?: number | null;
  where?: { latitude?: number | null; longitude?: number | null } | null;
  place?: { name: string } | null;
}
/** Los únicos sitios de fotos que admite la política de seguridad de la página (vite.config.ts). */
const PHOTOS = /^https:\/\/(media\.guruwalk|cdn\.getyourguide)\.com\//;
const keyOf = (x: { type: string; product_id?: string | number; id?: number }) => `${x.type}-${x.product_id ?? x.id}`;
const item = (t: Pick<Tour, 'id'>) => {
  const [type, product_id] = t.id.split('-') as [string, string];
  return { type, product_id };
};

/** De todo lo que hay, lo que podría entrar en un viaje barato: buena nota, precio bajo y temas variados. */
export function shortlist(list: Listing[], max: number): Listing[] {
  const seen = new Set<string>();
  const ok = list.filter((l) => {
    const free = l.type === 'free_tour';
    const price = l.pricing_from?.retail;
    if (seen.has(keyOf(l)) || !l.booking_url?.startsWith('https://') || SKIP.test(fold(l.name))) return false;
    seen.add(keyOf(l));
    if (!free && !(price! > 0 && price! <= TOUR_MAX && (l.pricing_from?.currency ?? 'EUR') === 'EUR')) return false;
    return (l.rating ?? 0) >= 4.2 && (l.reviews_count ?? 0) >= 5 && (l.duration ?? 0) <= 330;
  });
  const themes = new Map<number, number>();
  const out: Listing[] = [];
  const score = (l: Listing) => tourScore({ price: l.type === 'free_tour' ? undefined : l.pricing_from!.retail, rating: l.rating!, reviews: l.reviews_count! }) + 4 * (themes.get(themeOf(l.name)) ?? 0);
  while (ok.length && out.length < max) {
    const best = ok.reduce((a, b) => (score(b) < score(a) ? b : a));
    ok.splice(ok.indexOf(best), 1);
    themes.set(themeOf(best.name), (themes.get(themeOf(best.name)) ?? 0) + 1);
    out.push(best);
  }
  return out;
}

const chunks = <T>(list: T[], n: number) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

export function readDates(r: Dates): { days: Record<string, TourSlot[]>; open: boolean } {
  const days: Record<string, TourSlot[]> = {};
  for (const e of r.events ?? []) {
    if (e.available === false || e.available_seats === 0) continue;
    const rates = e.pricing?.rates ?? [];
    const adult = rates.find((x) => /adult|general/i.test(x.name)) ?? rates[0];
    const said = e.language ? [e.language] : e.languages;
    const slot: TourSlot = { time: e.start_time?.slice(0, 5), price: adult?.price, es: said?.length ? said.includes('es') : undefined };
    (days[e.date] ??= []).push(slot);
  }
  for (const d of r.days ?? []) if (d.available) days[d.date] = [{ price: d.price_from }];
  // Las fechas de las actividades de pago se abren unas doce semanas antes.
  return { days, open: !!r.days?.length && r.days.every((d) => d.available === null) };
}

export async function findTours(q: TourQuery): Promise<Tour[]> {
  const where = { destination: q.destination.split(',')[0]!.trim(), language: 'es', start_date: q.start, end_date: q.end, how_many_adults: q.people };
  const first = await ask<Hub>('search_tours_activities_by_destination', where);
  if (!first?.place) return [];
  const hub = first.categories?.find((c) => c.id === 'free-tour')?.hub_slug;
  const more = await Promise.all([
    ...[2, 3].map((page) => ask<Hub>('search_tours_activities_by_destination', { ...where, page }).catch(() => undefined)),
    hub ? ask<Hub>('get_tours_activities_by_category', { vertical_id: 'free-tour', hub_slug: hub, language: 'es', how_many_adults: q.people }).catch(() => undefined) : undefined,
  ]);
  const n = daysBetween(q.start, q.end) + 1;
  const list = shortlist([first, ...more].flatMap((h) => h?.featured_products ?? h?.products ?? []), n > 7 ? 40 : 20);
  if (!list.length) return [];
  const fx = await rate('EUR', q.currency).catch(() => 1);
  const ids = list.map((l) => ({ type: l.type, product_id: String(l.id), language: 'es' }));
  const spans = Array.from({ length: Math.ceil(n / 5) }, (_, i) => {
    const from = addDays(q.start, i * 5);
    const to = addDays(from, 4);
    return { from_date: from, to_date: to < q.end ? to : q.end };
  });
  const participants = [{ type: 'adult', quantity: q.people }];
  const [dates, details] = await Promise.all([
    Promise.all(chunks(ids, 20).flatMap((part) => spans.map((s) => ask<{ results?: Dates[] }>('get_product_availability', { items: part.map((i) => ({ ...i, ...s, participants })) }).catch(() => undefined)))),
    Promise.all(chunks(ids, 10).map((part) => ask<{ results?: Detail[] }>('get_product_detail', { items: part.map((i) => ({ ...i, product_id: Number(i.product_id) })) }).catch(() => undefined))),
  ]);
  const about = new Map(details.flatMap((d) => d?.results ?? []).map((d) => [keyOf(d), d]));
  return list.flatMap((l): Tour[] => {
    const id = keyOf(l);
    const d = about.get(id);
    const lat = d?.meeting_point_latitude ?? d?.where?.latitude ?? undefined;
    const lon = d?.meeting_point_longitude ?? d?.where?.longitude ?? undefined;
    const placed = lat !== undefined && lon !== undefined;
    const km = placed ? distanceKm(q.lat, q.lon, lat, lon) : undefined;
    // GuruWalk devuelve la ciudad de nombre más parecido, aunque esté en la otra punta: manda la distancia.
    if (placed ? km! > 40 : fold(d?.place?.name ?? first.place!.name) !== fold(where.destination)) return [];
    const read = dates.flatMap((x) => x?.results ?? []).filter((x) => keyOf(x) === id).map(readDates);
    const days = Object.assign({}, ...read.map((x) => x.days)) as Tour['days'];
    const open = read.length > 0 && read.some((x) => x.open);
    if (!open && !Object.keys(days).length) return [];
    const free = l.type === 'free_tour';
    const talk = d?.available_languages ?? [];
    return [{
      id, free, title: cleanTitle(l.name), url: l.booking_url, rating: l.rating!, reviews: l.reviews_count!, minutes: l.duration ?? 0, price: free ? undefined : l.pricing_from!.retail,
      rate: fx, lat, lon, km, thumb: d?.images?.find((x) => PHOTOS.test(x)), foreign: (talk.length > 0 && !talk.includes('es')) || undefined, days, open: open || undefined,
    }];
  });
}

/** Solo lo que ya es seguro: los free tours, lo confirmado uno a uno y lo que aún no ha abierto fechas. */
export const sureOnly = (tours: Tour[]) =>
  tours.map((t) => (t.free || t.open ? t : { ...t, days: Object.fromEntries(Object.entries(t.days).map(([d, s]) => [d, s.filter((x) => x.sure)])) }));

/** Horas y precio exactos de lo elegido de pago: al buscar en bloque GuruWalk solo dice si hay plazas. */
export async function confirmTours(tours: Tour[], picks: TourPick[], people: number): Promise<{ tours: Tour[]; changed: boolean }> {
  const next = new Map(tours.map((t) => [t.id, t]));
  let changed = false;
  await Promise.all(
    picks
      .filter((p) => !p.tour.free && !p.tour.open && !p.slot?.sure)
      .map(async (p) => {
        const r = await ask<{ results?: Dates[] }>('get_product_availability', {
          items: [{ ...item(p.tour), from_date: p.date, to_date: p.date, language: 'es', participants: [{ type: 'adult', quantity: people }] }],
        }).catch(() => undefined);
        const got = r?.results?.[0]?.events;
        // Si no contesta, vale lo que ya se sabía.
        const slots = got ? (readDates({ ...r!.results![0]!, days: undefined }).days[p.date] ?? []) : (p.tour.days[p.date] ?? []);
        const cur = next.get(p.tour.id)!;
        const fair = slots.filter((s) => s.price === undefined || s.price <= TOUR_MAX * 1.2).map((s) => ({ ...s, sure: true }));
        next.set(cur.id, { ...cur, days: { ...cur.days, [p.date]: fair } });
        changed = true;
      }),
  );
  return { tours: [...next.values()], changed };
}
