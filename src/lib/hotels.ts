import { distanceKm, fold } from './airports';
import { rate } from './api';
import { callTool, LASTMINUTE, safe } from './mcp';
import type { StayQuery } from './prices';
import type { Stay } from './types';

/*
 * Hoteles de lastminute.com, el segundo buscador de camas cuando se quiere lo más barato posible.
 * El precio del listado es orientativo y a veces no existe, así que se confirma habitación por habitación.
 */
const WHO = 'lastminute.com';
/** Si se atasca, no se le espera más: con trivago ya hay camas. */
const PATIENCE = 14000;

async function ask<T>(name: string, args: Record<string, unknown>, wait = PATIENCE): Promise<T> {
  return (await callTool(LASTMINUTE, WHO, name, args, wait)).structuredContent as T;
}

interface Named {
  id: string;
  name: string;
  country: string;
}
const places = new Map<string, Promise<string | undefined>>();
/** Su código para una ciudad: «Roma, Italia» no es la de Australia. */
function placeId(destination: string): Promise<string | undefined> {
  const had = places.get(destination);
  if (had) return had;
  const parts = destination.split(',').map((x) => x.trim());
  const [city, country] = [parts[0]!, fold(parts[parts.length - 1]!)];
  const got = (async () => {
    // Donde hay dos nombres oficiales suele conocer uno: «Donostia / San Sebastián».
    for (const name of city.split('/').map((x) => x.trim())) {
      if (name.length < 2) continue;
      const r = await ask<{ success?: boolean; id?: string; suggestions?: Named[] }>('resolve_destination_id', { lang: 'es', city_name: name });
      if (r.success && r.id) return r.id;
      const same = (r.suggestions ?? []).filter((x) => fold(x.name) === fold(name));
      const hit = same.find((x) => fold(x.country) === country) ?? same[0];
      if (hit) return hit.id;
    }
    return undefined;
  })();
  places.set(destination, got);
  got.catch(() => places.delete(destination));
  return got;
}

export interface Listed {
  internal_id_hotel: number;
  name: string;
  stars?: number;
  rating?: number;
  reviews?: number;
  image?: string;
  price_total: number;
}
export interface Room {
  rate_id: string;
  room_name: string;
  meal_plan?: string;
  price: number;
  currency: string;
  cancellation?: string;
}
interface Found {
  success?: boolean;
  search_id?: number;
  products_summary?: Listed[];
}
interface Rooms {
  success?: boolean;
  pricing_id?: string;
  room_options?: Room[];
}
/** Cuántos en cada habitación: 5 en 2 son «3;2». */
export const share = (adults: number, rooms: number) => Array.from({ length: rooms }, (_, i) => Math.floor(adults / rooms) + (i < adults % rooms ? 1 : 0)).join(';');

const WOMEN = /mujer|chicas|femenin|\b(female|women|ladies|girls)\b/i;
const MEN = /hombre|chicos|masculin|\b(male|men|boys)\b/i;
/** La habitación más barata que vale para cualquiera, y lo que costaría una solo para mujeres o solo para hombres si baja más. */
export function pickRoom(rooms: Room[]): { room: Room; only?: string } | undefined {
  const list = rooms.filter((r) => r.price > 0).sort((a, b) => a.price - b.price);
  const room = list.find((r) => !WOMEN.test(r.room_name) && !MEN.test(r.room_name));
  if (!room) return undefined;
  const less = list[0]!;
  return less.price < room.price - 1 ? { room, only: `Solo para ${WOMEN.test(less.room_name) ? 'mujeres' : 'hombres'} hay desde ${Math.round(less.price)} ${less.currency === 'EUR' ? '€' : less.currency}` } : { room };
}
const MEALS: Record<string, string> = { BED_BREAKFAST: 'Desayuno incluido', HALF_BOARD: 'Media pensión', FULL_BOARD: 'Pensión completa', ALL_INCLUSIVE: 'Todo incluido' };

const search = (place: string, q: Pick<StayQuery, 'from' | 'to' | 'adults'>, rooms: number) =>
  ask<Found>('search_only_hotel', { destination: place, date_from: q.from, date_to: q.to, adults: share(q.adults, rooms), lang: 'es', sort: 'price', max_results: 20 });
const roomsOf = (id: number, hotel: number, q: Pick<StayQuery, 'from' | 'to'>) => ask<Rooms>('select_hotel_options', { search_id: id, hotel_internal_id: hotel, date_from: q.from, date_to: q.to });

/** Precio por encima del que no baja nada de esa ciudad, sin confirmar. Solo sirve para comparar unas fechas con otras. */
export async function roughStay(q: Pick<StayQuery, 'from' | 'to' | 'adults' | 'name' | 'port'>, rooms: number): Promise<number | undefined> {
  const place = (await placeId(q.name!)) ?? q.port;
  const list = place ? ((await search(place, q, rooms)).products_summary ?? []) : [];
  // El más barato puede no existir: el tercero ya dice por dónde van los precios.
  return list.map((h) => h.price_total).sort((a, b) => a - b)[Math.min(2, list.length - 1)];
}

/** Los más baratos, con el precio confirmado. `gate`: alrededor de ese aeropuerto y no del destino. */
export async function findHotels(q: StayQuery, rooms: number, gate?: StayQuery['gate']): Promise<Stay[]> {
  const place = gate ? gate.code : ((q.name && (await placeId(q.name))) ?? q.port);
  if (!place) return [];
  const { search_id: id, products_summary = [] } = await search(place, q, rooms);
  if (!id) return [];
  const list = products_summary.filter((h) => h.price_total > 0).sort((a, b) => a.price_total - b.price_total);
  const [of, max] = gate ? [gate, 25] : [q, 40];
  const one = async (h: Listed): Promise<Stay | undefined> => {
    const [opts, more] = await Promise.all([
      roomsOf(id, h.internal_id_hotel, q),
      ask<{ latitude?: number; longitude?: number; area?: string }>('hotel_details', { hotel_id: h.internal_id_hotel, lang: 'es' }),
    ]);
    const got = pickRoom(opts.room_options ?? []);
    const { latitude: lat, longitude: lon } = more;
    if (!got || lat === undefined || lon === undefined || distanceKm(of.lat, of.lon, lat, lon) > max) return undefined;
    const { room, only } = got;
    return {
      id: `lm-${h.internal_id_hotel}`, name: h.name, area: more.area ?? '', price: room.price, currency: room.currency, rate: await rate(room.currency, q.currency), link: '', seller: WHO,
      stars: h.stars ?? 0, score: (h.rating ?? 0) / 10, reviews: h.reviews ?? 0,
      perks: [/^free/i.test(room.cancellation ?? '') ? 'Cancelación gratuita' : 'Sin cancelación', MEALS[room.meal_plan ?? '']].filter((x): x is string => !!x),
      lat, lon, km: distanceKm(q.lat, q.lon, lat, lon), from: q.from, to: q.to, thumb: safe(h.image),
      room: [room.room_name, only].filter(Boolean).join('. '), book: { place, hotel: h.internal_id_hotel, guests: share(q.adults, rooms) },
    };
  };
  const out: Stay[] = [];
  // De seis en seis, hasta que ninguno de los que quedan pueda bajar del mejor confirmado.
  for (let i = 0; i < Math.min(list.length, 18); i += 6) {
    const some = await Promise.all(list.slice(i, i + 6).map((h) => one(h).catch(() => undefined)));
    out.push(...some.filter((s): s is Stay => !!s));
    if (out.length && Math.min(...out.map((s) => s.price)) <= (list[i + 6]?.price_total ?? 0)) break;
  }
  return out;
}

/**
 * Prepara la reserva y da la página de pago de lastminute.com. Solo se llama cuando quien viaja lo pide. No se paga nada
 * ni se manda ningún dato suyo: los pone en esa página.
 */
export async function bookHotel(s: Stay): Promise<{ url: string; price: number }> {
  const { place, hotel, guests } = s.book!;
  const fail = () => new Error('lastminute.com ya no tiene esa cama a la venta. Busca otra vez');
  // Las búsquedas caducan: se repite para tener el precio de ahora.
  const { search_id: id } = await ask<Found>('search_only_hotel', { destination: place, date_from: s.from, date_to: s.to, adults: guests, lang: 'es', sort: 'price', max_results: 20 }, 30000);
  const opts = id ? await roomsOf(id, hotel, s) : undefined;
  const got = pickRoom(opts?.room_options ?? []);
  if (!got || !opts?.pricing_id) throw fail();
  const cart = await ask<{ cart_id?: string }>('create_cart', { pricing_id: opts.pricing_id, rate_id: got.room.rate_id, lang: 'es' }, 30000);
  const pay = cart.cart_id ? await ask<{ checkout_url?: string }>('create_checkout_link', { cart_id: cart.cart_id }, 30000) : undefined;
  const url = safe(pay?.checkout_url);
  if (!url || !/^([\w-]+\.)*lastminute\.com$/.test(new URL(url).hostname)) throw fail();
  return { url, price: got.room.price };
}
