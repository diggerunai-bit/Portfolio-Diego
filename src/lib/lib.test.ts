import { strToU8, zipSync } from 'fflate';
import type Anthropic from '@anthropic-ai/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { claudeUrl, suggestion } from './handoff';
import { better, costOf, DIFFICULTIES, MODELS, ROUTES, sortQuestion } from './models';
import airportsJson from '../data/airports.json';

import { rank, type Airport } from './airports';
import { bestFirst, stayItem, arrange, arrivals, blend, bounds, flightItems, freeHours, hikeDays, hikeItem, hopText, leftText, pickArrival, priceKey, readWishes, rideItems, roomFor, searchKey, shown, stayCap, stayQuery, tourDays, tourItem, within } from './autoplan';
import { wikiToMarkdown, yearBefore } from './api';
import { readZip } from './backup';
import { DEFAULT_SHARES, KINDS, LEVELS, missingNights, money, nightGaps, nightlyCap, normalizeShares, parseNumber, summarize } from './budget';
import { addDays, countdown, daysBetween, eachDay, phase, rangeLabel, today } from './dates';
import { toICS } from './ics';
import { activityLinks, flightLinks, foodLinks, landLinks, outdoorLinks, stayLinks, transportLinks, type Query } from './links';
import { climb, effort, hikeText, isWild, pickHikes, sample, trace } from './outdoors';
import { airlineName } from './airlines';
import { gradeOf, monthPrices, nextMonth, weeksOf, worthMoving } from './calendar';
import { bookHotel, pickRoom, share } from './hotels';
import { amount, apart, cheapest, commute, earlyStarts, findCheapest, findFlights, findStays, rankFlights, rankStays, readLastminute, readStays, settled, varied, type StayMemo } from './prices';
import { readReply } from './mcp';
import { findVideos, readVideos, testYoutube } from './videos';
import { cleanTitle, confirmTours, findTours, fits, pickTours, readDates, shortlist, sureOnly, themeOf, tourCost, tourLink, type TourDay } from './tours';
import { byRoad, cityCodes, hopCost, reach, sides } from './reach';
import { estimate, lastStretch, rankTrips, readItinerary, referenceDay, type Itinerary } from './routes';
import type { Expense, Flight, Hike, Item, Leg, Ride, Stay, Tour, Trip } from './types';

const trip: Trip = {
  id: 't', title: 'Lisboa', emoji: '🚋', destination: 'Lisboa', start: '2027-03-01', end: '2027-03-06', currency: 'EUR', budget: 1000, level: 'medio', travellers: 2, createdAt: 0,
};
const item = (p: Partial<Item>): Item => ({ id: Math.random().toString(), tripId: 't', kind: 'actividad', title: 'x', status: 'reservado', currency: 'EUR', rate: 1, createdAt: 0, ...p });

describe('fechas', () => {
  it('suma días cruzando meses y cambios de hora', () => {
    expect(addDays('2027-02-27', 3)).toBe('2027-03-02');
    expect(addDays('2027-03-27', 2)).toBe('2027-03-29');
    expect(eachDay('2027-03-27', '2027-03-30')).toHaveLength(4);
  });
  it('retrocede un año sin mover el día', () => {
    expect(yearBefore('2027-02-27')).toBe('2026-02-27');
    expect(yearBefore('2028-02-29')).toBe('2027-03-01');
    expect(yearBefore('2028-12-31')).toBe('2027-12-31');
  });
  it('sabe en qué punto está el viaje', () => {
    expect(phase('2027-03-01', '2027-03-06', '2027-03-06')).toBe('encurso');
    expect(phase('2027-03-01', '2027-03-06', '2027-03-07')).toBe('pasado');
    expect(countdown('2027-03-01', '2027-03-06', '2027-02-28')).toBe('Mañana');
    expect(countdown('2027-03-01', '2027-03-06', '2027-03-03')).toBe('Día 3 de 6');
    expect(countdown('2027-03-01', '2027-03-06', '2027-05-01')).toBe('Hace 1 mes');
  });
  it('abrevia los rangos', () => {
    expect(rangeLabel('2027-03-01', '2027-03-06')).toBe('1 – 6 mar 2027');
    expect(rangeLabel('2027-02-27', '2027-03-06')).toBe('27 feb – 6 mar 2027');
    expect(rangeLabel()).toBe('Sin fechas');
  });
});

describe('presupuesto', () => {
  it('los repartos suman 100', () => {
    for (const l of LEVELS) expect(KINDS.reduce((a, k) => a + DEFAULT_SHARES[l][k], 0)).toBe(100);
    const n = normalizeShares({ vuelo: 1, alojamiento: 1, transporte: 0, comida: 0, actividad: 0, otro: 0 });
    expect(n.vuelo).toBe(50);
  });
  it('separa lo reservado de las ideas y convierte moneda', () => {
    const expense: Expense = { id: 'e', tripId: 't', kind: 'comida', title: '', amount: 100, currency: 'USD', rate: 0.9, date: '2027-03-01', createdAt: 0 };
    const s = summarize(trip, [item({ price: 50 }), item({ price: 200, currency: 'USD', rate: 0.9, status: 'idea' })], [expense]);
    expect(s.spent).toBeCloseTo(140);
    expect(s.ideas).toBeCloseTo(180);
    expect(s.left).toBeCloseTo(860);
  });
  it('escribe importes con céntimos solo si los hay', () => {
    const t = (v: number, c = 'EUR') => money(v, c).replace(/\s/g, ' ');
    expect(t(1500)).toBe('1.500 €');
    expect(t(168.75)).toBe('168,75 €');
    expect(t(0.1 + 0.2 + 0.7)).toBe('1 €');
    expect(t(1234.5, 'JPY')).toMatch(/^1\.23[45] JPY|¥$/);
  });
  it('calcula el tope por noche y las noches sin cubrir', () => {
    expect(nightlyCap(trip)).toBeCloseTo(64);
    expect(missingNights(trip, [])).toBe(5);
    expect(missingNights(trip, [item({ kind: 'alojamiento', date: '2027-03-01', endDate: '2027-03-04' })])).toBe(2);
    expect(missingNights(trip, [item({ kind: 'alojamiento', date: '2027-02-27', endDate: '2027-03-10' })])).toBe(0);
  });
});

describe('números escritos a mano', () => {
  it.each([['1.200', 1200], ['1.200,50', 1200.5], ['1200.5', 1200.5], ['12,5', 12.5], ['1.234.567', 1234567], ['0.90', 0.9], ['', undefined], ['.', undefined]])('%s', (a, b) => {
    expect(parseNumber(a)).toBe(b);
  });
});

describe('enlaces de búsqueda', () => {
  const q: Query = { from: 'Madrid', fromCode: 'MAD', to: 'Nueva York', toCode: 'JFK', start: '2027-03-01', end: '2027-03-06', adults: 2, currency: 'EUR', level: 'medio', maxNight: 80 };
  it('llevan fechas, viajeros y códigos', () => {
    const [g, s, k] = flightLinks(q);
    expect(new URL(g!.url).searchParams.get('q')).toBe('flights from MAD to JFK on 2027-03-01 through 2027-03-06 for 2 adults');
    expect(s!.url).toContain('/vuelos/mad/jfk/270301/270306/');
    expect(k!.url).toBe('https://www.kayak.es/flights/MAD-JFK/2027-03-01/2027-03-06/2adults?sort=price_a');
  });
  it('sin fechas ni códigos solo queda Google Flights', () => {
    expect(flightLinks({ ...q, toCode: undefined }).map((l) => l.name)).toEqual(['Google Flights']);
    expect(flightLinks({ ...q, from: undefined, fromCode: undefined })).toEqual([]);
  });
  it('el alojamiento lleva el tope de precio', () => {
    const b = new URL(stayLinks(q).find((l) => l.name === 'Booking')!.url);
    expect(b.searchParams.get('nflt')).toBe('price=EUR-min-80-1');
    expect(b.searchParams.get('ss')).toBe('Nueva York');
    expect(stayLinks({ ...q, level: 'mochilero' })[0]!.name).toBe('Hostels');
  });
  it('todas son direcciones https válidas en todos los niveles', () => {
    for (const level of LEVELS)
      for (const f of [flightLinks, stayLinks, activityLinks, foodLinks, transportLinks])
        for (const l of f({ ...q, level, to: 'São Paulo & co' })) expect(new URL(l.url).protocol).toBe('https:');
  });
});

describe('aeropuertos', () => {
  const all = (airportsJson as unknown as [string, string, string, string, number, number, number][]).map(
    ([code, name, city, country, lat, lon, large]): Airport => ({ code, name, city, country, lat, lon, large: large === 1 }),
  );
  it.each([['madrid', 'MAD'], ['Londres', 'LHR'], ['nueva york', 'JFK'], ['LIS', 'LIS'], ['Tokio', 'HND'], ['málaga', 'AGP'], ['roma', 'FCO']])('%s', (text, code) => {
    expect(rank(all, text).map((a) => a.code)).toContain(code);
  });
});

describe('calendario', () => {
  it('genera eventos válidos', () => {
    const ics = toICS(trip, [
      item({ id: 'a', title: 'Cena, con vistas; y vino', date: '2027-03-01', time: '21:00', endTime: '00:30', notes: 'Uno\nDos' }),
      item({ id: 'b', kind: 'alojamiento', title: 'Hotel', date: '2027-03-01', endDate: '2027-03-06' }),
      item({ id: 'c', title: 'Sin día' }),
    ]);
    expect(ics).toContain('SUMMARY:Cena\\, con vistas\\; y vino');
    expect(ics).toContain('DTEND:20270302T003000');
    expect(ics).toContain('DTEND;VALUE=DATE:20270306');
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(3);
    for (const l of ics.split('\r\n')) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
  });
});

describe('copias', () => {
  it('lee zips con y sin compresión, aunque dentro haya marcas de zip', async () => {
    const tricky = new Uint8Array([0x50, 0x4b, 7, 8, 0x50, 0x4b, 1, 2, 0x50, 0x4b, 5, 6, 9]);
    for (const level of [0, 6] as const) {
      const z = await readZip(new Blob([zipSync({ 'datos.json': strToU8('{"a":"ñ"}'), 'archivos/x': tricky }, { level }) as unknown as BlobPart]));
      expect(await z.get('datos.json')!.text()).toBe('{"a":"ñ"}');
      expect(new Uint8Array(await z.get('archivos/x')!.arrayBuffer())).toEqual(tricky);
    }
    await expect(readZip(new Blob(['hola']))).rejects.toThrow('no es una copia');
  });
});

describe('guías', () => {
  it('convierte títulos y quita apartados vacíos', () => {
    expect(wikiToMarkdown('Intro.\n\n== Llegar ==\n\n=== En avión ===\nHay aeropuerto.\n\n== Dormir ==\n\n\n== Comer ==\nBien.\n\n== Vacío ==')).toBe(
      'Intro.\n\n### En avión\n\nHay aeropuerto.\n\n## Comer\n\nBien.',
    );
  });
});

describe('modelo automático', () => {
  const sort = async (reply: unknown) => {
    const client = { messages: { create: async () => { if (reply instanceof Error) throw reply; return reply; } } } as unknown as Anthropic;
    return sortQuestion(client, { agent: 'vuelos', text: 'Hola', files: 0 }, new AbortController().signal);
  };
  const said = (text: string) => ({ model: 'claude-haiku-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 700, output_tokens: 10 } });

  it('usa el nivel que decide Haiku y cuenta lo que cuesta', async () => {
    const r = await sort(said('{"nivel":"compleja"}'));
    expect(r.level).toBe('compleja');
    expect(r.cost).toBeCloseTo(0.000075, 9);
  });
  it('si no se entiende o falla, la trata como una consulta', async () => {
    for (const x of [said('hola'), said('{"nivel":"otra"}'), new Error('sin red')]) expect((await sort(x)).level).toBe('consulta');
  });
  it('cada nivel cuesta igual o más que el anterior', () => {
    const price = DIFFICULTIES.map((l) => MODELS.find((m) => m.id === ROUTES[l].model)!.out);
    expect(price).toEqual([...price].sort((a, b) => a - b));
  });
  it('repetir sube un escalón y se acaba en el más capaz', () => {
    expect(better('claude-haiku-5-5')?.model).toBe('claude-sonnet-5-6');
    expect(better('claude-sonnet-5-6')?.model).toBe('claude-opus-5-6');
    expect(better('claude-opus-5-6')).toBeUndefined();
  });
  it('calcula el coste con caché, búsquedas y conversaciones largas', () => {
    expect(costOf('claude-sonnet-5-6', { input_tokens: 1000, cache_read_input_tokens: 10000, output_tokens: 1000 })).toBeCloseTo(0.013, 9);
    expect(costOf('claude-haiku-5-5', { input_tokens: 200_000, output_tokens: 1000 })).toBeCloseTo(0.1025, 9);
    expect(costOf('claude-haiku-5-5', { input_tokens: 0, output_tokens: 0, server_tool_use: { web_search_requests: 3, web_fetch_requests: 0 } })).toBeCloseTo(0.03, 9);
  });
});

describe('preguntar en la app de Claude', () => {
  it('codifica la pregunta y, si es larguísima, abre un chat vacío', () => {
    const url = claudeUrl('¿Qué veo en Lisboa?\n1 + 1 & más');
    expect(url).not.toMatch(/[+ ]/);
    expect(new URL(url).searchParams.get('q')).toBe('¿Qué veo en Lisboa?\n1 + 1 & más');
    expect(claudeUrl('ñ'.repeat(5000))).toBe('https://claude.ai/new');
  });
  it('recomienda Sonnet solo para lo difícil', () => {
    for (const q of ['Hazme un itinerario día a día', '¿Me llega el presupuesto?', '¿Necesito visado o vacunas?']) expect(suggestion(q).model).toBe('Sonnet');
    for (const q of ['Frases útiles con pronunciación', 'Planes gratis', '¿En qué zona me alojo?']) expect(suggestion(q).model).toBe('Haiku');
  });
});

describe('búsqueda automática', () => {
  const leg = (p: Partial<Leg>): Leg => ({ from: 'MAD', to: 'LIS', dep: '2027-03-01T10:00', arr: '2027-03-01T10:20', minutes: 80, stops: 0, airlines: 'Iberia', numbers: 'IB1', ...p });
  const flight = (id: string, price: number, out: Partial<Leg> = {}, back: Partial<Leg> = {}): Flight => ({
    id, price, currency: 'EUR', rate: 1, link: 'https://kiwi.com/u/x', bags: { small: 2, cabin: 0, hold: 0 },
    out: leg(out), back: leg({ from: 'LIS', to: 'MAD', dep: '2027-03-06T18:00', arr: '2027-03-06T20:15', ...back }),
  });
  const stay = (id: string, p: Partial<Stay>): Stay => ({
    id, name: id, area: 'Lisboa', stars: 3, score: 8, reviews: 2000, seller: 'x', perks: [], lat: 38.7, lon: -9.1, km: 1, from: '', to: '', price: 400, currency: 'EUR', rate: 1, link: 'https://t', ...p,
  });

  it('lee los apuntes línea a línea y sabe cuáles son de comer', () => {
    expect(readWishes('- ver el Coliseo\n2) Cenar en Trastevere\n\nmuseo del Fado')).toEqual([
      { text: 'Ver el Coliseo', place: 'Coliseo', meal: undefined },
      { text: 'Cenar en Trastevere', place: 'Trastevere', meal: 'cena' },
      { text: 'Museo del Fado', place: 'museo del Fado', meal: undefined },
    ]);
    expect(readWishes('Coliseo, comer pasta, Vaticano').map((w) => w.place)).toEqual(['Coliseo', 'pasta', 'Vaticano']);
    expect(readWishes(undefined)).toEqual([]);
  });
  it('entiende la respuesta como JSON o como eventos', () => {
    expect(readReply('{"result":{"isError":false}}')).toEqual({ isError: false });
    expect(readReply('event: message\ndata: {"id":1,"result":{"isError":true}}\n\n')).toEqual({ isError: true });
    expect(readReply('event: ping\n\n')).toBeUndefined();
  });
  it('lee precios escritos', () => {
    expect(['71 €', '1.286 €', '1.286,50 €', 'US$1.200', '900 MXN'].map(amount)).toEqual([71, 1286, 1286.5, 1200, 900]);
  });
  it('se queda con la oferta más barata que puede reservar cualquiera', () => {
    const deal = (p: string, id = 'roomOnly', url = 'https://www.trivago.es/x') => ({ advertiser: p, price_per_stay: p, currency: 'EUR', deal_url: url, price_attributes: [{ id, name: id }] });
    const h = { accommodation_id: '1-2', accommodation_name: 'Casa', review_rating: '8.3', review_count: '4,321', latitude: 1, longitude: 1 };
    const r = readStays(
      {
        structuredContent: { accommodations: [
          { ...h, deals: [deal('300 €'), deal('250 €', 'trivagoMemberExclusive'), deal('280 €', 'freeCancellation'), deal('10 €', 'x', 'javascript:alert(1)')] },
          { ...h, accommodation_id: '3', deals: [] },
        ] },
        content: [{ type: 'text', text: 'Photo of Casa (accommodation_id: 1-2)' }, { type: 'image', data: 'AAAA', mimeType: 'image/webp' }],
      },
      { lat: 1, lon: 1, from: 'a', to: 'b' }, 1,
    );
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ price: 280, seller: '280 €', perks: ['freeCancellation'], score: 8.3, reviews: 4321, km: 0, thumb: 'data:image/webp;base64,AAAA' });
  });
  it('elige el vuelo según el nivel: barato o cómodo', () => {
    const list = [flight('madrugón', 100, { dep: '2027-03-01T06:00' }, { arr: '2027-03-06T23:50' }), flight('bueno', 115), flight('escala', 95, { minutes: 700, stops: 2 })];
    expect(rankFlights(list, 'mochilero')[0]!.id).toBe('madrugón');
    expect(rankFlights(list, 'medio')[0]!.id).toBe('bueno');
    expect(rankFlights(list, 'lujo')[0]!.id).toBe('bueno');
    expect(rankFlights([flight('caro', 150), flight('largo', 100, { minutes: 200 })], 'lujo')[0]!.id).toBe('caro');
    expect(rankFlights([flight('caro', 150), flight('largo', 100, { minutes: 200 })], 'lujo', 100)[0]!.id).toBe('largo');
  });
  it('avisa de los vuelos que salen de madrugada', () => {
    expect(earlyStarts(flight('bien', 100, { dep: '2027-03-01T07:00' }, { dep: '2027-03-06T12:00' }))).toEqual([]);
    expect(earlyStarts(flight('pronto', 100, { dep: '2027-03-01T10:00' }, { dep: '2027-03-06T06:00' }))).toEqual(['La vuelta sale a las 06:00: hay que estar en el aeropuerto sobre las 04:00.']);
    expect(earlyStarts(flight('noche', 100, { dep: '2027-03-01T00:30' }, { dep: '2027-03-06T12:00' }))).toEqual(['La ida sale a las 00:30: hay que estar en el aeropuerto sobre las 22:30 del día anterior.']);
  });
  it('no se deja engañar por una nota alta con pocas opiniones ni por un sitio lejano', () => {
    const list = [stay('pocas', { score: 10, reviews: 2 }), stay('buena', { score: 9 }), stay('lejos', { score: 9, km: 15 }), stay('cara', { score: 9.2, price: 900 })];
    expect(rankStays(list, 'medio')[0]!.id).toBe('buena');
    expect(rankStays(list, 'lujo')[0]!.id).toBe('buena');
  });
  it('lo que sobra del vuelo se puede gastar en dormir, pero no lo que falta', () => {
    const base = stayCap(trip, undefined, 5)!;
    expect(stayCap(trip, 100, 5)!).toBeGreaterThan(base);
    expect(stayCap(trip, 500, 5)!).toBeLessThan(base);
    expect(stayCap(trip, 5000, 5)).toBe(0);
    expect(stayCap({ ...trip, budget: undefined }, 100, 5)).toBeUndefined();
  });
  it('unos apuntes vacíos no cuentan como un cambio', () => {
    expect(searchKey({ ...trip, wishes: '' })).toBe(searchKey(trip));
    expect(searchKey({ ...trip, wishes: 'Coliseo' })).not.toBe(searchKey(trip));
  });
  it('cuenta los tramos de noches sin alojamiento', () => {
    expect(nightGaps(trip, [item({ kind: 'alojamiento', date: '2027-03-03', endDate: '2027-03-04' })])).toEqual([{ from: '2027-03-01', to: '2027-03-03' }, { from: '2027-03-04', to: '2027-03-06' }]);
  });
  it('no pone visitas antes de aterrizar ni cuando ya hay que volver', () => {
    const t = { ...trip, origin: 'MAD', airport: 'LIS' };
    const b = bounds(t, flightItems(t, flight('x', 100, { dep: '2027-03-01T13:00', arr: '2027-03-01T13:20' }, { dep: '2027-03-06T15:30' })));
    expect(b).toEqual({ from: { date: '2027-03-01', time: '13:20' }, to: { date: '2027-03-06', time: '15:30' } });
    const days = freeHours(['10:00', '12:30', '17:00'], b.from, b.to, [item({ date: '2027-03-02', time: '12:00' })]);
    expect(days.map((d) => d.hours)).toEqual([['17:00'], ['10:00', '17:00'], ['10:00', '12:30', '17:00'], ['10:00', '12:30', '17:00'], ['10:00', '12:30', '17:00'], ['10:00']]);
  });
  it('con un vuelo que llega al día siguiente, el viaje empieza ese día', () => {
    const t = { ...trip, origin: 'MAD', airport: 'HND' };
    expect(bounds(t, flightItems(t, flight('x', 100, { arr: '2027-03-02T14:25' }))).from).toEqual({ date: '2027-03-02', time: '14:25' });
  });
  it('junta en el mismo día lo que está cerca, sin repetir ni perder nada', () => {
    const at = (n: string, lat: number, lon: number) => ({ n, lat, lon });
    const spots = [at('A1', 0, 0), at('B1', 1, 1), at('A2', 0, 0.01), at('B2', 1, 1.01), at('A3', 0.01, 0), at('sobra', 5, 5)];
    const r = arrange(spots, [{ date: 'd1', hours: ['10:00', '12:00', '17:00'] }, { date: 'd2', hours: ['10:00', '12:00'] }], { lat: 0, lon: 0 });
    const by = (d: string) => r.filter((x) => x.date === d).map((x) => x.spot.n).sort();
    expect(by('d1')).toEqual(['A1', 'A2', 'A3']);
    expect(by('d2')).toEqual(['B1', 'B2']);
    expect(new Set(r.map((x) => x.date + x.time)).size).toBe(5);
  });
});

const leg = (p: Partial<Leg> = {}): Leg => ({ from: 'A', to: 'B', dep: '2027-03-01T09:00', arr: '2027-03-01T12:00', minutes: 180, stops: 0, airlines: '', numbers: '', ...p });
const ride = (mode: Ride['mode'], price: number, out: Partial<Leg> = {}, back?: Partial<Leg>): Ride => ({
  id: mode, mode, km: 400, price, low: price * 0.7, high: price * 1.5, out: leg(out), back: leg({ dep: '2027-03-06T17:00', arr: '2027-03-06T20:00', ...back }),
});

describe('llegar sin avión', () => {
  const stop = (name: string, lat: number, lon: number, tz = 'Europe/Madrid') => ({ name, lat, lon, tz });
  const [sol, atocha, granada, gran] = [stop('Sol', 40.417, -3.703), stop('Atocha', 40.406, -3.689), stop('Granada', 37.184, -3.609), stop('Gran Vía', 37.176, -3.598)];
  const trainTrip: Itinerary = {
    legs: [
      { mode: 'WALK', from: sol, to: sol, startTime: '2027-01-20T05:58:00Z', endTime: '2027-01-20T06:08:00Z' },
      { mode: 'REGIONAL_RAIL', from: sol, to: atocha, startTime: '2027-01-20T06:08:00Z', endTime: '2027-01-20T06:12:00Z', agencyName: 'Renfe Cercanias', displayName: 'C3' },
      { mode: 'HIGHSPEED_RAIL', from: atocha, to: granada, startTime: '2027-01-20T06:20:00Z', endTime: '2027-01-20T09:54:00Z', agencyName: 'RENFE OPERADORA', agencyUrl: 'http://www.renfe.com', displayName: 'AVE 02076' },
      { mode: 'BUS', from: granada, to: gran, startTime: '2027-01-20T10:00:00Z', endTime: '2027-01-20T10:05:00Z', agencyName: 'TranspRober', displayName: '21' },
    ],
  };
  it('lee un trayecto de estación a estación, en hora local y sin contar el metro', () => {
    expect(readItinerary(trainTrip)).toMatchObject({
      from: 'Atocha', to: 'Granada', dep: '2027-01-20T07:20', arr: '2027-01-20T10:54', minutes: 214, stops: 0, airlines: 'Renfe', numbers: 'AVE 02076', site: 'https://www.renfe.com',
    });
    expect(readItinerary({ legs: [trainTrip.legs[0]!] })).toBeUndefined();
  });
  it('arregla los nombres que llegan en mayúsculas', () => {
    const t = readItinerary({ legs: [{ ...trainTrip.legs[2]!, from: { ...atocha, name: 'MADRID-CHAMARTIN' }, agencyName: 'OUIGO Espana' }] })!;
    expect([t.from, t.to, t.airlines]).toEqual(['Madrid-Chamartin', 'Granada', 'Ouigo']);
  });
  it('respeta el huso de cada estación', () => {
    const t = readItinerary({ legs: [{ mode: 'COACH', from: atocha, to: stop('Lisboa', 38.7, -9.1, 'Europe/Lisbon'), startTime: '2027-01-20T08:00:00Z', endTime: '2027-01-20T15:55:00Z', agencyName: 'FlixBus-eu' }] })!;
    expect([t.dep.slice(11), t.arr.slice(11), t.minutes, t.airlines]).toEqual(['09:00', '15:55', 475, 'FlixBus']);
  });
  it('prefiere salidas directas y a buena hora', () => {
    const list = [leg({ dep: '2027-03-01T05:10', arr: '2027-03-01T08:10' }), leg({ stops: 2 }), leg()];
    expect(rankTrips(list)[0]).toBe(list[2]);
    // A la vuelta, mejor no irse a primera hora.
    const [early, late] = [leg({ dep: '2027-03-06T07:30', arr: '2027-03-06T10:30' }), leg({ dep: '2027-03-06T16:30', arr: '2027-03-06T19:30' })];
    expect(rankTrips([early, late], true)[0]).toBe(late);
  });
  it('evita las paradas lejanas y avisa del último tramo', () => {
    const [near, away] = [{ ...leg({ minutes: 200 }), off: 3 }, { ...leg({ minutes: 170 }), off: 45 }];
    expect(rankTrips([away, near])[0]).toBe(near);
    expect(leftText({ ...trip, destination: 'Potes, Cantabria' }, leg({ left: 38 }))).toBe('Te deja a 38 km de Potes: falta ese último tramo');
    expect(leftText(trip, leg({ left: 6 }))).toBe('');
    expect(rideItems(trip, ride('bus', 50, { left: 38 }))[0]!.notes).toMatch(/Te deja a 38 km/);
  });
  it('estima el precio por persona, y el coche entre todos', () => {
    expect(estimate('tren', 400, 1, 1).price).toBeCloseTo(40);
    expect(estimate('bus', 400, 2, 2).price).toBeCloseTo(120);
    expect(estimate('coche', 400, 4, 2).price).toBeCloseTo(80);
    expect(estimate('coche', 400, 6, 1).price).toBeCloseTo(80);
    expect(estimate('bus', 20, 1, 1).price).toBe(5);
  });
  it('para fechas lejanas usa el mismo día de la semana', () => {
    // 2027-06-05 es sábado, como 2027-01-09.
    expect(referenceDay('2027-06-05', '2026-12-29')).toBe('2027-01-09');
    expect(referenceDay('2027-01-02', '2026-12-29')).toBeUndefined();
  });
  it('elige según el nivel, respeta lo pedido y no da por hecho que hay coche', () => {
    const plane = { ...ride('tren', 0), id: 'f', price: 160, currency: 'EUR', rate: 1, link: '', out: leg({ minutes: 65 }), back: leg({ minutes: 65 }), bags: { small: 1, cabin: 0, hold: 0 } } as unknown as Flight;
    const list = arrivals([plane], [ride('tren', 180, { minutes: 155 }, { minutes: 155 }), ride('bus', 110, { minutes: 290 }, { minutes: 290 }), ride('coche', 80, { minutes: 270 }, { minutes: 270 })]);
    expect(list.map((a) => a.way)).toEqual(['avion', 'tren', 'bus', 'coche']);
    const pick = (p: Partial<Trip>, cap?: number) => pickArrival({ ...trip, ...p }, list, 1, cap)?.way;
    expect(pick({ level: 'mochilero' })).toBe('bus');
    expect(pick({ level: 'lujo' })).toBe('tren');
    expect([pick({}), pick({}, 120)]).toEqual(['tren', 'bus']);
    expect(pick({ by: 'coche' })).toBe('coche');
    expect(pickArrival({ ...trip, by: 'tren' }, list.filter((a) => a.way === 'coche'), 1)?.way).toBe('coche');
    expect(pickArrival(trip, [], 1)).toBeUndefined();
  });
  it('apunta ida y vuelta con el precio una sola vez y ajusta las horas libres', () => {
    const items = rideItems(trip, ride('tren', 120.4, { airlines: 'Renfe', numbers: 'AVE 1' }));
    expect(items.map((i) => [i.kind, i.leg, i.title, i.price])).toEqual([['transporte', 'ida', 'Tren de Renfe', 120], ['transporte', 'vuelta', 'Tren a casa', undefined]]);
    expect(items[0]!.notes).toMatch(/estimado.*entre 84.*y 181/s);
    const b = bounds(trip, items);
    expect(b).toEqual({ from: { date: '2027-03-01', time: '12:00', land: true }, to: { date: '2027-03-06', time: '17:00', land: true } });
    const days = freeHours(['10:00', '12:30', '14:00', '17:00'], b.from, b.to);
    expect([days[0]!.hours, days.at(-1)!.hours]).toEqual([['14:00', '17:00'], ['10:00', '12:30', '14:00']]);
  });
  it('lo previsto para vuelos paga el tren', () => {
    const s = summarize(trip, rideItems(trip, ride('tren', 120)), []);
    const cap = (k: string) => s.lines.find((l) => l.kind === k)!.cap!;
    expect(cap('vuelo')).toBe(0);
    expect(cap('transporte')).toBeGreaterThan(120);
    expect(s.lines.reduce((n, l) => n + l.cap!, 0)).toBeCloseTo(1000);
  });
  it('las búsquedas guardadas de antes siguen valiendo', () => {
    expect(searchKey(trip)).toBe(searchKey({ ...trip, by: undefined, outdoors: undefined }));
    expect(searchKey({ ...trip, by: 'bus' })).not.toBe(searchKey(trip));
    expect(searchKey({ ...trip, outdoors: 'algo' })).not.toBe(searchKey(trip));
  });
});

describe('aire libre', () => {
  const hike = (title: string, p: Partial<Hike> = {}): Hike => ({ id: title, title, km: 10, up: 300, loop: true, hours: 3, hard: 'fácil', lat: 37.1, lon: -3.5, url: 'https://x', ...p });
  const rel = (id: number, name: string, km: number, tags: Record<string, string> = {}, lat = 37.1, lon = -3.5) => ({ id, tags: { name, _len: String(km * 1000), ...tags }, geometry: { coordinates: [lon, lat] as [number, number] } });
  it('se queda con rutas de un día, sin repetir ni colar lo que no es montaña', () => {
    const list = [rel(1, 'GR 7', 700), rel(2, 'Paseo', 1), rel(3, 'fixme', 9), rel(4, 'Los Cahorros', 10, { roundtrip: 'yes', ref: 'PR-A 283' }), rel(5, 'Los cahorros', 10), rel(6, 'Pista de Corrida', 10), rel(7, 'Vereda de la Estrella', 10.4, {}, 37.13, -3.39), rel(8, 'Lineal larga', 18)];
    expect(pickHikes(list, { lat: 37.17, lon: -3.6 }, 8).map((r) => r.id)).toEqual([4, 7]);
  });
  it('calcula horas y dificultad, con la vuelta si no es circular', () => {
    expect(effort(9, 300, true)).toEqual({ hours: 2.5, hard: 'fácil' });
    expect(effort(10.4, 1279, false)).toEqual({ hours: 7, hard: 'difícil' });
    expect(effort(6, 100, true, 'demanding_mountain_hiking').hard).toBe('difícil');
    expect(hikeText(hike('x', { km: 12.4, up: 560, hours: 4, hard: 'media' }))).toBe('12,4 km circular · 560 m de subida · 4 h · media');
  });
  it('une los tramos aunque vengan al revés y suma solo las subidas de verdad', () => {
    const p = (lon: number) => ({ lat: 0, lon });
    expect(trace([[p(1), p(0)], [p(1), p(2)], [p(3), p(2)]]).map((x) => x.lon)).toEqual([0, 1, 1, 2, 2, 3]);
    expect(sample([p(0), p(0.1), p(0.2), p(1), p(2)], 3).map((x) => x.lon)).toEqual([0, 1, 2]);
    expect(climb([100, 103, 99, 150, 140, 200])).toBe(110);
  });
  it('distingue un paraje de un pueblo con nombre de monte', () => {
    expect(isWild('Embalse de Béznar', 'Embalse en la Provincia de Granada')).toBe(true);
    expect(isWild('Cabo de la Roca')).toBe(true);
    expect(isWild('Güéjar Sierra', 'municipio de la provincia de Granada')).toBe(false);
    expect(isWild('Batalla del cabo de la Roca')).toBe(false);
    expect(isWild('Sierra Elvira (Atarfe)', 'localidad de la provincia de Granada, España')).toBe(false);
  });
  it('reparte las rutas en días enteros, sin las difíciles y dejando sitio a los apuntes', () => {
    const days = [{ d: 1, hours: ['17:00'] }, ...[2, 3, 4, 5].map((d) => ({ d, hours: ['10:00', '12:00', '17:00'] }))];
    const list = [hike('dura', { hard: 'difícil' }), hike('a'), hike('b'), hike('c'), hike('d'), hike('e')];
    const plan = (o: Trip['outdoors'], asked = 0) => hikeDays(days, 3, list, o, asked).map((x) => `${x.day.d}${x.hike.title}`);
    expect(plan(undefined)).toEqual([]);
    expect(plan('algo')).toEqual(['4a']);
    expect(plan('mucho')).toEqual(['2a', '3b', '4c', '5d']);
    expect(plan('mucho', 5)).toEqual(['3a', '5b']);
    expect(hikeDays([], 3, list, 'mucho')).toEqual([]);
  });
  it('mezcla ciudad y parajes según lo elegido', () => {
    expect(blend(['c1', 'c2', 'c3'], ['n1', 'n2'], 'algo')).toEqual(['c1', 'c2', 'n1', 'c3', 'n2']);
    expect(blend(['c1'], ['n1'], 'mucho')).toEqual(['n1', 'c1']);
    expect(blend(['c1'], ['n1'], undefined)).toEqual(['c1']);
  });
  it('avisa del hielo solo en los meses fríos', () => {
    expect(hikeItem(trip, hike('x'), '2027-01-10').notes).toMatch(/nieve/);
    expect(hikeItem(trip, hike('x'), '2027-07-10').notes).not.toMatch(/nieve/);
  });
  it('los enlaces llevan origen, destino, fecha y personas', () => {
    const q: Query = { from: 'Madrid', to: 'Granada', start: '2027-03-01', adults: 2, currency: 'EUR', level: 'medio' };
    expect(landLinks(q).find((l) => l.name === 'BlaBlaCar')!.url).toMatch(/fn=Madrid&tn=Granada&db=2027-03-01&seats=2/);
    expect(landLinks({ ...q, from: undefined }).map((l) => l.name)).toEqual(['Alquiler de coche']);
    expect(outdoorLinks(q).every((l) => l.url.startsWith('https://') && /Granada/.test(l.url))).toBe(true);
  });
});

describe('lo más barato posible', () => {
  afterEach(() => vi.unstubAllGlobals());
  const near = { minutes: 65 };
  const leg = (p: Partial<Leg> = {}): Leg => ({ from: 'A', to: 'B', dep: '2027-03-01T10:00', arr: '2027-03-01T12:00', minutes: 120, stops: 0, airlines: '', numbers: '', ...p });
  const fly = (id: string, price: number, p: Partial<Leg> = {}): Flight => ({ id, price, currency: 'EUR', rate: 1, link: '', out: leg(p), back: leg(p), bags: { small: 1, cabin: 0, hold: 0 } });
  const ride = (mode: Ride['mode'], price: number, p: Partial<Leg> = {}): Ride => ({ id: mode, mode, out: leg(p), back: leg(p), km: 400, price, low: price, high: price });

  it('en vuelos solo mira el precio y, a igualdad, el más corto', () => {
    const list = [fly('cómodo', 101, near), fly('largo', 100, { minutes: 1900, dep: '2027-03-01T03:00' }), fly('corto', 100, { minutes: 300 })];
    expect(rankFlights(list, 'barato').map((f) => f.id)).toEqual(['corto', 'largo', 'cómodo']);
  });
  it('elige lo que menos cueste contando el último tramo, y no da por hecho que hay coche', () => {
    const pick = (f: Flight, ...r: Ride[]) => pickArrival({ ...trip, level: 'barato' }, arrivals([f], r), 1)?.way;
    expect(pick(fly('f', 90, near), ride('bus', 95, { minutes: 700 }), ride('coche', 40))).toBe('avion');
    expect(pick(fly('f', 90, { ...near, left: 72 }), ride('bus', 95, { minutes: 700 }))).toBe('bus');
    expect(lastStretch(72, 2, 2)).toBeCloseTo(44.8);
    expect(lastStretch(12, 2, 2)).toBe(0);
    expect(lastStretch(undefined, 2, 2)).toBe(0);
  });
  /** Un trivago de mentira: enseña dos de los que caben en el tope, sin orden, como el de verdad. */
  const trivago = (hotels: { id: string; night: number; rooms: number }[]) => {
    const asked: { rooms: number; max?: number }[] = [];
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
      const a = (JSON.parse(init.body as string) as { params: { arguments: { rooms: number; price_range?: { maxPrice: number } } } }).params.arguments;
      asked.push({ rooms: a.rooms, max: a.price_range?.maxPrice });
      const fit = hotels.filter((h) => h.rooms === a.rooms && h.night <= (a.price_range?.maxPrice ?? Infinity)).slice(0, 2);
      const accommodations = fit.map((h) => ({
        accommodation_id: h.id, accommodation_name: h.id, latitude: 1, longitude: 1, review_rating: '8',
        deals: [{ advertiser: 'x', currency: 'EUR', price_per_stay: `${h.night * 3} €`, deal_url: 'https://x.es' }],
      }));
      return new Response(JSON.stringify({ result: { structuredContent: { accommodations } } }));
    });
    return asked;
  };
  const q = { lat: 1, lon: 1, from: '2027-03-01', to: '2027-03-04', nights: 3, currency: 'EUR', level: 'barato' as const };
  it('baja el tope hasta dar con el alojamiento más barato', async () => {
    const asked = trivago([180, 120, 90, 60, 41].map((night) => ({ id: `h${night}`, night, rooms: 1 })));
    const r = await findStays({ ...q, adults: 2 });
    expect(r.list.map((s) => s.price / 3)).toEqual([41, 60, 90, 120, 180]);
    expect(asked.map((a) => a.max)).toEqual([undefined, 120, 90, 60, 41]);
    expect([r.over, r.list[0]!.rooms]).toEqual([false, undefined]);
  });
  it('para cuatro compara una habitación con dos', async () => {
    trivago([{ id: 'dos', night: 90, rooms: 2 }, { id: 'juntos', night: 60, rooms: 1 }, { id: 'ambos', night: 100, rooms: 1 }, { id: 'ambos', night: 95, rooms: 2 }]);
    const { list } = await findStays({ ...q, adults: 4 });
    expect(list.map((s) => [s.id, s.price / 3, s.rooms])).toEqual([['juntos', 60, 1], ['dos', 90, undefined], ['ambos', 95, undefined]]);
  });
  it('no repite a trivago lo que ya se le preguntó mientras se buscaba cómo llegar', async () => {
    const memo: StayMemo = new Map();
    const asked = trivago([120, 60].map((night) => ({ id: `h${night}`, night, rooms: 1 })));
    await findStays({ ...q, adults: 2, cap: 200 }, memo);
    const n = asked.length;
    expect((await findStays({ ...q, adults: 2, cap: 100 }, memo)).list[0]!.id).toBe('h60');
    expect(asked).toHaveLength(n);
    // Con otra llegada son otras noches: se pregunta de nuevo.
    await findStays({ ...q, from: '2027-03-02', nights: 2, adults: 2 }, memo);
    expect(asked.length).toBeGreaterThan(n);
    // Un fallo no se queda guardado.
    vi.stubGlobal('fetch', async () => new Response('', { status: 429 }));
    const other: StayMemo = new Map();
    await expect(findStays({ ...q, adults: 2 }, other)).rejects.toThrow(/saturado/);
    trivago([{ id: 'x', night: 50, rooms: 1 }]);
    expect((await findStays({ ...q, adults: 2 }, other)).list).toHaveLength(1);
  });
  it('avisa si trivago no contesta y no pregunta de más si no hay nada', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 429 }));
    await expect(findStays({ ...q, adults: 2 })).rejects.toThrow(/saturado/);
    const asked = trivago([]);
    expect((await findStays({ ...q, adults: 2 })).list).toEqual([]);
    expect(asked).toHaveLength(1);
  });
  const port = (code: string, lat: number, lon: number, country = 'ES') => ({ code, name: code, city: code, country, lat, lon, large: true });
  it('solo cuenta los aeropuertos a los que se llega por carretera', () => {
    const list = [port('AGP', 36.7, -4.5), port('PMI', 39.5, 2.7), port('MLN', 35.3, -2.9), port('LGW', 51.1, -0.2, 'GB'), port('LEJ', 40, 0), port('NADA', 41, 0)];
    const table = {
      distances: [[0, 135e3, 275e3, 142e3, 200e3, 320e3, null]], durations: [[0, 6800, 27000, 6500, 9000, 11000, null]],
      destinations: [0, 200, 20, 157000, 20, 20, 20].map((distance) => ({ distance })),
    };
    // Fuera: con ferri, sin carretera, al otro lado del canal, demasiado lejos y sin camino.
    expect(byRoad(list, table, 300, 'ES')).toEqual([['AGP', 135]]);
    expect(byRoad(list.slice(3, 4), { distances: [[0, 50e3]], durations: [[0, 4000]] }, 300, 'GB')).toEqual([['LGW', 50]]);
  });
  it('si el servidor de carreteras no contesta, valen los de alrededor; y uno entre medias cuenta en un solo lado', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 500 }));
    const madrid = await reach({ lat: 40.42, lon: -3.7 }, 300, 'MAD');
    expect([...madrid.keys()]).toEqual(['MAD']);
    expect(madrid.get('MAD')).toBeLessThan(20);
    const { home, there } = await sides({ lat: 41.65, lon: -0.88 }, { lat: 41.39, lon: 2.17 }, 'ZAZ', 'BCN');
    expect([[...home.keys()][0], [...there.keys()][0]]).toEqual(['ZAZ', 'BCN']);
    expect([...home.keys()].filter((c) => there.has(c))).toEqual([]);
  });
  it('estima lo que cuesta ir a un aeropuerto lejano y agrupa los de una ciudad', () => {
    expect([hopCost(18, 2), hopCost(100, 1), hopCost(100, 2)]).toEqual([0, 12, 24]);
    expect(cityCodes(['LHR', 'STN', 'SOU', 'LTN'])).toEqual(['LON', 'SOU']);
  });
  it('pregunta por capas en los dos buscadores: desde casa, desde cerca y desde todos', async () => {
    const asked: { url: string; a: Record<string, unknown> }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      asked.push({ url, a: JSON.parse(init.body as string).params.arguments });
      return new Response(JSON.stringify({ result: { structuredContent: { itineraries: [], flights: [] } } }));
    });
    const both = { home: new Map([['GRX', 18], ['AGP', 135], ['SVQ', 252]]), there: new Map([['FCO', 30], ['CIA', 15], ['PSR', 200]]) };
    expect(await findCheapest({ start: '2027-04-20', end: '2027-04-24', adults: 1, currency: 'EUR' }, both)).toEqual([]);
    const of = (who: string, loose = false) => asked.filter((x) => x.url.includes(who) && loose === !(x.a.returnDate ?? x.a.end_date));
    const [kiwi, last] = [of('kiwi'), of('lastminute')];
    expect(kiwi.map(({ a }) => [a.flyFrom, a.flyTo, a.sort])).toEqual([['GRX', 'FCO,CIA', 'price'], ['GRX,AGP,SVQ', 'FCO,CIA,PSR', 'price']]);
    expect(last.map(({ a }) => `${a.departure}-${a.arrival}`)).toEqual(['GRX-ROM', 'GRX-PSR', 'AGP-ROM', 'AGP-PSR', 'SVQ-ROM', 'SVQ-PSR']);
    // Y los billetes sueltos de ida y de vuelta.
    expect(of('kiwi', true).map(({ a }) => [a.flyFrom, a.flyTo, a.departureDate])).toEqual([
      ['GRX', 'FCO,CIA', '20/04/2027'], ['GRX,AGP,SVQ', 'FCO,CIA,PSR', '20/04/2027'], ['FCO,CIA', 'GRX', '24/04/2027'], ['FCO,CIA,PSR', 'GRX,AGP,SVQ', '24/04/2027'],
    ]);
    expect(of('lastminute', true).map(({ a }) => `${a.departure}-${a.arrival} ${a.start_date}`)).toEqual(['GRX-ROM 2027-04-20', 'GRX-PSR 2027-04-20', 'ROM-GRX 2027-04-24', 'PSR-GRX 2027-04-24']);
    vi.stubGlobal('fetch', async () => new Response('', { status: 500 }));
    await expect(findCheapest({ start: '2027-04-20', adults: 1, currency: 'EUR' }, both)).rejects.toThrow(/Kiwi/);
  });

  const hop = (part: 'sale' | 'llega' | 'va' | 'vuelve', from: string, to: string, km: number, price: number) => ({ part, from, to, km, price });
  const roma: Trip = { ...trip, destination: 'Roma, Italia', level: 'barato', airport: 'FCO', budget: 300, start: '2027-04-20', end: '2027-04-24', lat: 41.89, lon: 12.51 };
  const lejos: Flight = {
    ...fly('x', 56), out: leg({ from: 'AGP', to: 'PSR', dep: '2027-04-20T07:10', arr: '2027-04-20T09:50' }), back: leg({ from: 'PSR', to: 'SVQ', dep: '2027-04-24T18:00', arr: '2027-04-24T20:45' }),
    hops: [hop('sale', 'Granada', 'aeropuerto de Málaga', 135, 15), hop('llega', 'aeropuerto de Pescara', 'Roma', 200, 20), hop('va', 'Roma', 'aeropuerto de Pescara', 200, 20), hop('vuelve', 'aeropuerto de Sevilla', 'Granada', 252, 24)],
  };
  it('los traslados largos van en el precio, en el plan y en las horas libres', () => {
    expect(arrivals([lejos], [])[0]!.cost).toBe(135);
    expect(hopText(lejos)).toBe('Sales de Málaga (135 km), llegas a Pescara (200 km) y vuelves a Sevilla (252 km)');
    const items = flightItems(roma, lejos);
    expect(items.filter((i) => i.hop).map((i) => [i.title, i.date!.slice(8), i.time, i.price])).toEqual([
      ['Ir al aeropuerto de Málaga', '20', '03:14', 15], ['Ir a Roma', '20', '10:20', 20], ['Ir al aeropuerto de Pescara', '24', '13:09', 20], ['Volver a casa', '24', '21:15', 24],
    ]);
    expect(items.find((i) => i.hop)!.notes).toMatch(/sale a las 07:10/);
    expect(items.find((i) => i.hop)!.kind).toBe('transporte');
    // Se cuenta desde que se llega a Roma, no desde que se aterriza, y hasta que hay que salir de allí.
    expect(bounds(roma, items)).toMatchObject({ from: { time: '13:11', land: true }, to: { time: '13:09', land: true } });
  });
  it('el traslado normal a la ciudad decide entre dos vuelos, pero no engorda el precio', () => {
    const near = { ...fly('ryanair', 87), hops: [{ ...hop('llega', 'aeropuerto de Beauvais', 'París', 86, 11), usual: true }] };
    expect(arrivals([near], [])[0]!.cost).toBe(87);
    expect([hopText(near), flightItems(roma, near).filter((i) => i.hop)]).toEqual(['', []]);
    // El tope se mira con el precio que se enseña.
    expect(pickArrival(roma, arrivals([near], []), 1, 87)?.cost).toBe(87);
    expect(pickArrival(roma, arrivals([near], [ride('bus', 92, { minutes: 700 })]), 1)?.way).toBe('bus');
    // El billete más barato siempre está a mano, aunque no compense.
    const many = [...'abcdefgh'].map((x, i) => ({ ...fly(x, 90 + i), out: leg({ airlines: x }) }));
    expect(shown([...many, fly('mínimo', 40)]).map((f) => f.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'mínimo']);
  });
  it('dormir junto a un aeropuerto lejano solo compensa si ahorra más de lo que cuesta ir y venir', () => {
    const q = { lat: 45.46, lon: 9.19, nights: 4, adults: 1, gate: { code: 'BGY', name: 'Milan Bergamo', lat: 45.67, lon: 9.7 } };
    expect(commute({ lat: 45.5, lon: 9.2 }, q)).toBe(0);
    const beside = commute({ lat: 45.67, lon: 9.69 }, q);
    expect(beside).toBeGreaterThan(25);
    expect(commute({ lat: 45.67, lon: 9.69 }, { ...q, nights: 2 })).toBeLessThan(2);
    expect(commute({ lat: 45.67, lon: 9.69 }, { ...q, adults: 2 })).toBeCloseTo(beside * 2);
  });
  it('mira camas en el destino por su nombre y alrededor del aeropuerto, y descarta las de otro sitio', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
      const { name, arguments: a } = JSON.parse(init.body as string).params;
      if (!name.startsWith('trivago')) return new Response('', { status: 500 });
      asked.push(a.query ?? `${name.includes('radius')} ${a.latitude}`);
      const h = (id: string, lat: number, lon: number, price: number) => ({ accommodation_id: id, accommodation_name: id, latitude: lat, longitude: lon, deals: [{ advertiser: 'x', currency: 'EUR', price_per_stay: `${price} €`, deal_url: 'https://x.es' }] });
      const accommodations = a.query === 'Milán, Italia' ? [h('nombre', 45.5, 9.2, 91), h('otro milán', 5, 5, 10)] : a.query === 'BGY' ? [h('aeropuerto', 45.67, 9.69, 80)] : a.latitude === 45.46 ? [h('centro', 45.46, 9.19, 150)] : [];
      return new Response(JSON.stringify({ result: { structuredContent: { accommodations } } }));
    });
    const milan = { ...roma, destination: 'Milán, Italia', lat: 45.46, lon: 9.19 };
    const q = stayQuery(milan, '2027-04-20', '2027-04-24', 40, { code: 'BGY', name: 'Milan Bergamo', lat: 45.67, lon: 9.7 });
    expect(q.cap).toBeUndefined();
    const { list } = await findStays(q);
    expect(list.map((s) => [s.id, s.near, !!s.extra])).toEqual([['nombre', undefined, false], ['aeropuerto', 'Milan Bergamo', true], ['centro', undefined, false]]);
    expect(new Set(asked)).toEqual(new Set(['true 45.46', 'Milán, Italia', 'true 45.67', 'Milan Bergamo airport', 'BGY']));
    // En los demás niveles se pregunta como siempre.
    expect(stayQuery({ ...milan, level: 'medio' }, '2027-04-20', '2027-04-24', 40)).not.toHaveProperty('name');
  });
  it('dos billetes sueltos solo si mejoran, contando los traslados, y cada uno con su precio y su enlace', () => {
    const at = { home: new Map([['GRX', 18], ['AGP', 135]]), there: new Map([['FCO', 30], ['CIA', 15]]) };
    const one = (id: string, price: number, from: string, to: string, dep: string, seller: string): Flight => ({ ...fly(id, price), back: undefined, seller, link: `https://${id}.es`, out: leg({ numbers: id, from, to, dep, arr: dep.replace('T1', 'T2') }) });
    const out = [one('a', 40, 'GRX', 'FCO', '2027-04-20T10:00', 'Kiwi.com'), one('b', 35, 'AGP', 'FCO', '2027-04-20T11:00', 'lastminute.com')];
    const back = [one('c', 25, 'FCO', 'GRX', '2027-04-24T10:00', 'lastminute.com'), one('d', 20, 'FCO', 'GRX', '2027-04-20T12:00', 'Kiwi.com')];
    const whole = (price: number) => [{ ...fly('w', price), out: leg({ from: 'GRX', to: 'FCO' }), back: leg({ from: 'FCO', to: 'GRX' }) }];
    // El de Málaga cuesta menos, pero hay que ir; y no se puede volver antes de llegar.
    const [best] = apart(out, back, at, 1, 1, whole(80));
    expect([best!.id, best!.price, best!.seller, best!.back!.dep]).toEqual(['a+c', 65, 'Kiwi.com y lastminute.com', '2027-04-24T10:00']);
    expect(apart(out, back, at, 1, 1, whole(65))).toEqual([]);
    const items = flightItems(roma, best!);
    expect(items.map((i) => [i.price, i.link, i.date])).toEqual([[40, 'https://a.es', '2027-04-20'], [25, 'https://c.es', '2027-04-24']]);
    expect(items[1]!.notes).toMatch(/lastminute\.com/);
  });
  it('no manda a otro aeropuerto por menos de lo que puede fallar la estimación, y respeta el tope', () => {
    const usual = (id: string, price: number): Flight => ({ ...fly(id, price), hops: [] });
    const far = { ...fly('valencia', 120), hops: [hop('vuelve', 'aeropuerto de Valencia', 'Madrid', 352, 64)] };
    expect(bestFirst([far, usual('madrid', 195)]).map((f) => f.id)).toEqual(['madrid', 'valencia']);
    expect(bestFirst([usual('madrid', 230), far]).map((f) => f.id)).toEqual(['valencia', 'madrid']);
    expect(bestFirst([usual('madrid', 195), far], 190).map((f) => f.id)).toEqual(['valencia', 'madrid']);
    // Dos compras tienen que ahorrar algo más que calderilla.
    const two = { ...usual('sueltos', 192), apart: { price: 90, currency: 'EUR', rate: 1, link: 'https://x.es', seller: 'x', first: 'y' } };
    expect(bestFirst([two, usual('madrid', 195)], undefined, 10)[0]!.id).toBe('madrid');
    expect(bestFirst([two, usual('madrid', 210)], undefined, 10)[0]!.id).toBe('sueltos');
  });
  it('reparte a la gente por habitaciones y no ofrece las que son solo para mujeres o para hombres', () => {
    expect([share(5, 2), share(4, 1), share(3, 3)]).toEqual(['3;2', '4', '1;1;1']);
    const r = (room_name: string, price: number) => ({ rate_id: room_name, room_name, price, currency: 'EUR' });
    expect(pickRoom([r('Mixta, 8 camas', 88), r('Dormitorio compartido, solo para mujeres', 77.4)])).toEqual({ room: r('Mixta, 8 camas', 88), only: 'Solo para mujeres hay desde 77 €' });
    expect(pickRoom([r('Female dorm', 60)])).toBeUndefined();
    expect(pickRoom([r('Doble', 90), r('Doble con vistas', 120)])).toEqual({ room: r('Doble', 90) });
  });
  it('confirma el precio de cada hotel de lastminute.com y se queda la cama más barata de los dos buscadores', async () => {
    const booked: string[] = [];
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
      const { name, arguments: a } = JSON.parse(init.body as string).params;
      const say = (structuredContent: object) => new Response(JSON.stringify({ result: { structuredContent } }));
      if (name.startsWith('trivago')) return say({ accommodations: [{ accommodation_id: 't1', accommodation_name: 'Hotel Colón', latitude: 41.9, longitude: 12.5, deals: [{ advertiser: 'x', currency: 'EUR', price_per_stay: '120 €', deal_url: 'https://x.es' }] }] });
      if (name === 'resolve_destination_id') return say({ success: false, suggestions: [{ id: '9', name: 'Roma', country: 'Australia' }, { id: '131028', name: 'Roma', country: 'Italia' }] });
      if (name === 'search_only_hotel') return say(a.destination === '131028' ? { search_id: 7, products_summary: [[1, 60], [2, 80], [3, 110], [4, 300]].map(([id, price]) => ({ internal_id_hotel: id, name: id === 3 ? 'Colon Hotel Roma' : `H${id}`, price_total: price, rating: 82, reviews: 10 })) } : {});
      if (name === 'hotel_details') return say(a.hotel_id === 2 ? { latitude: 41.89, longitude: 12.51 } : { latitude: 41.9, longitude: 12.5 });
      // El primero ya no existe y el segundo sale más caro de lo que decía.
      if (name === 'select_hotel_options') return say({ pricing_id: `p${a.hotel_internal_id}`, room_options: a.hotel_internal_id === 1 ? [] : [{ rate_id: 'r', room_name: 'Doble', price: { 2: 95, 3: 110 }[a.hotel_internal_id as number] ?? 300, currency: 'EUR' }] });
      booked.push(`${name} ${JSON.stringify(a)}`);
      return say(name === 'create_cart' ? { cart_id: 'c' } : { checkout_url: 'https://secure.lastminute.com/hdp/checkout/carts/1' });
    });
    const { list } = await findStays(stayQuery(roma, '2027-04-20', '2027-04-24', 0));
    // El mismo hotel en los dos sitios sale una vez, con el precio más bajo.
    expect(list.map((s) => [s.name, s.price, s.seller])).toEqual([['H2', 95, 'lastminute.com'], ['Colon Hotel Roma', 110, 'lastminute.com'], ['H4', 300, 'lastminute.com']]);
    expect(list[0]).toMatchObject({ score: 8.2, link: '', book: { place: '131028', hotel: 2, guests: '2' } });
    expect(stayItem(roma, list[0]!)).toMatchObject({ link: undefined, price: 95 });
    expect(await bookHotel(list[0]!)).toEqual({ url: 'https://secure.lastminute.com/hdp/checkout/carts/1', price: 95 });
    expect(booked).toEqual(['create_cart {"pricing_id":"p2","rate_id":"r","lang":"es"}', 'create_checkout_link {"cart_id":"c"}']);
    // Una página de pago de otro sitio no se abre.
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
      const { name } = JSON.parse(init.body as string).params;
      return new Response(JSON.stringify({ result: { structuredContent: { search_id: 7, pricing_id: 'p', room_options: [{ rate_id: 'r', room_name: 'Doble', price: 95, currency: 'EUR' }], cart_id: 'c', checkout_url: 'https://lastminute.com.malo.es/x', ok: name } } }));
    });
    await expect(bookHotel(list[0]!)).rejects.toThrow(/ya no tiene/);
  });
  it('avisa de otras fechas solo si se ahorra de verdad', () => {
    expect([worthMoving(100, 91), worthMoving(100, 90), worthMoving(600, 575), worthMoving(600, 570)]).toEqual([false, true, false, true]);
  });
  it('el tope no se pasa: cuenta lo tuyo, lo ya elegido y los gastos', () => {
    const item = (p: Partial<Item>): Item => ({ id: 'i', tripId: 't', kind: 'otro', title: '', status: 'idea', auto: true, createdAt: 0, ...p });
    const items = [item({ kind: 'vuelo', price: 50, rate: 2 }), item({ kind: 'transporte', hop: 'llegar', price: 10 }), item({ kind: 'alojamiento', price: 80 }), item({ kind: 'transporte', hop: 'dormir', price: 5 }), item({ kind: 'actividad', price: 20 }), item({ kind: 'comida', price: 30, auto: undefined })];
    const spent = [{ id: 'e', tripId: 't', kind: 'otro', title: '', amount: 7, currency: 'EUR', rate: 1, date: '' }] as Expense[];
    const left = (what: 'todo' | 'llegar' | 'dormir' | 'hacer') => roomFor(roma, items, spent, what);
    expect([left('todo'), left('llegar'), left('dormir'), left('hacer')]).toEqual([263, 178, 153, 68]);
    // Lo ya reservado cuenta siempre.
    expect(roomFor(roma, [item({ kind: 'vuelo', price: 100, status: 'reservado' })], [], 'llegar')).toBe(200);
    expect([roomFor({ ...roma, budget: undefined }, items, spent, 'todo'), roomFor({ ...roma, level: 'medio' }, items, spent, 'todo')]).toEqual([undefined, undefined]);
    expect([within(100.4, 100), within(101, 100), within(1e9, undefined)]).toEqual([true, false, true]);
  });
  it('lo que se pasa del tope no se elige, ni aunque se haya pedido ir así', () => {
    const list = arrivals([fly('f', 90, near)], [ride('bus', 60, { minutes: 700 })]);
    const pick = (cap?: number, by?: Trip['by']) => pickArrival({ ...roma, by }, list, 1, cap)?.way;
    expect([pick(undefined, 'avion'), pick(80, 'avion'), pick(80), pick(50)]).toEqual(['avion', 'bus', 'bus', undefined]);
  });
  it('en Buscar enseña albergues y ordena por precio sin poner tope', () => {
    const l = stayLinks({ to: 'Lisboa', adults: 1, currency: 'EUR', level: 'barato' });
    expect(l[0]!.name).toBe('Hostels');
    expect(l[1]!.url).toContain('order=price');
    expect(l[1]!.url).not.toContain('min-');
  });
});

describe('actividades', () => {
  afterEach(() => vi.unstubAllGlobals());
  const day = (date: string, p: Partial<TourDay> = {}): TourDay => ({ date, from: 540, to: 1440, busy: [], ...p });
  const tour = (id: string, title: string, days: Tour['days'], p: Partial<Tour> = {}): Tour => ({
    id, free: p.price === undefined, title, url: `https://www.guruwalk.com/walks/${id}?ref=x`, rating: 4.8, reviews: 900, minutes: 120, rate: 1, days, ...p,
  });
  const at = (...times: string[]) => times.map((time) => ({ time, es: true }));

  it('reconoce temas, limpia títulos y descarta lo que no es una actividad', () => {
    expect(['Paseo en barca por la Albufera', 'Espectáculo Flamenco', 'Free Tour esencial'].map(themeOf)).toEqual([1, 2, -1]);
    expect(cleanTitle('⭐TOUR ÚNICO .Los Imprescindibles 🏆 ')).toBe('TOUR ÚNICO. Los Imprescindibles');
    const l = (id: number, name: string, retail?: number, p = {}) => ({ type: retail === undefined ? 'free_tour' as const : 'product' as const, id, name, rating: 4.7, reviews_count: 300, duration: 90, booking_url: 'https://x.es', pricing_from: retail === undefined ? null : { retail, currency: 'EUR' }, ...p });
    const r = shortlist([l(1, 'Free tour centro'), l(1, 'Free tour centro'), l(2, 'Traslado al aeropuerto', 9), l(3, 'Paseo en barco', 8), l(4, 'Excursión cara', 90), l(5, 'Mala nota', 5, { rating: 3.2 }), l(6, 'Valencia Tourist Card', 17), l(7, 'Museo', 6, { duration: 1440 })], 10);
    expect(r.map((x) => x.id).sort()).toEqual([1, 3]);
  });
  it('pone una por día, sin repetir y a horas que caben entre la llegada y la vuelta', () => {
    const tours = [
      tour('centro', 'Free tour esencial', { d1: at('10:30', '17:00'), d2: at('10:30'), d3: at('10:30') }),
      tour('centro2', 'Free tour centro histórico', { d1: at('11:00'), d2: at('11:00'), d3: at('11:00') }),
      tour('barca', 'Paseo en barca', { d2: [{ price: 8 }], d3: [{ price: 8 }] }, { price: 8, minutes: 60 }),
      tour('show', 'Espectáculo de flamenco', { d1: at('20:00'), d2: at('20:00') }, { price: 20, minutes: 60 }),
    ];
    const r = pickTours(tours, [day('d1', { from: 15 * 60 }), day('d2'), day('d3', { to: 14 * 60 })]);
    expect(r.map((p) => p.date)).toEqual(['d1', 'd2', 'd3']);
    expect(new Set(r.map((p) => p.tour.id)).size).toBe(3);
    expect(r[0]!.time >= '15:00' && r[2]!.end <= '14:00').toBe(true);
    // Antes que repetir paseo, algo de precio parecido; pero no se paga el doble por variar.
    expect(r.map((p) => p.tour.id).sort()).toEqual(['barca', 'centro', 'centro2']);
    expect(pickTours(tours, [day('d9')])).toEqual([]);
    const temas = ['misterios', 'arte urbano', 'guerra civil', 'bici'].map((x, n) => tour(`f${n}`, `Free tour ${x}`, { d1: at('10:00'), d2: at('10:00'), d3: at('10:00'), d4: at('10:00') }));
    const mix = pickTours([...temas, tour('show', 'Espectáculo de flamenco', { d1: at('20:00'), d2: at('20:00'), d3: at('20:00'), d4: at('20:00') }, { price: 16 })], ['d1', 'd2', 'd3', 'd4'].map((d) => day(d)));
    expect(mix.filter((p) => !p.tour.free)).toHaveLength(0);
    // Cuenta lo que vale ese día, no el «desde».
    const dear = [tour('a', 'Paseo en barca', { d1: [{ time: '10:00', price: 24 }] }, { price: 9 }), tour('b', 'Cata de vinos', { d1: [{ time: '10:00', price: 14 }] }, { price: 14 })];
    expect(pickTours(dear, [day('d1')])[0]!.tour.id).toBe('b');
    // Entre todas no pasan de lo que quede del tope; con justo para una, solo una.
    const paid = ['Kayak', 'Cata de vinos'].map((n, i) => tour(`p${i}`, n, { d1: at('10:00'), d2: at('10:00') }, { price: 15 }));
    const spend = (left?: number, people = 1) => pickTours(paid, [day('d1'), day('d2')], { people, left }).length;
    expect([spend(), spend(30), spend(29), spend(29, 2)]).toEqual([2, 2, 1, 0]);
    expect(sureOnly([dear[0]!, tour('c', 'Free tour', { d1: at('10:00') })]).map((t) => t.days.d1!.length)).toEqual([0, 1]);
  });
  it('respeta lo ocupado, prefiere español y pone hora a las entradas sin horario', () => {
    expect(fits(tour('a', 'x', { d1: at('10:30', '12:30') }), day('d1', { busy: [[600, 720]] }))?.time).toBe('12:30');
    expect(fits(tour('a', 'x', { d1: [{ time: '10:00', es: false }, { time: '12:00', es: true }] }), day('d1'))?.time).toBe('12:00');
    expect(fits(tour('a', 'x', { d1: [{ price: 6 }] }), day('d1', { from: 16 * 60 }))).toMatchObject({ time: '17:00', end: '19:00' });
    expect(fits(tour('a', 'x', {}, { open: true }), day('d1'))?.time).toBe('11:00');
    expect(tourDays(['2027-03-01', '2027-03-02'], { date: '2027-03-01', time: '12:00' }, { date: '2027-03-02', time: '18:00', land: true }, [item({ kind: 'actividad', date: '2027-03-02', time: '10:00', endTime: '13:00' })]).map((d) => [d.from, d.to, d.busy])).toEqual([
      [870, 1440, []], [540, 1020, [[585, 795]]],
    ]);
  });
  it('lee las sesiones: agotadas fuera, precio de adulto e idioma', () => {
    const r = readDates({ type: 'product', product_id: 1, events: [
      { date: 'd1', start_time: '11:00', available: true, available_seats: 9, languages: ['en'], pricing: { rates: [{ name: 'Niños', price: 3 }, { name: 'Adultos', price: 8 }] } },
      { date: 'd1', start_time: '12:00', available: true, available_seats: 0 }, { date: 'd2', start_time: '12:00', available: false },
    ] });
    expect(r).toEqual({ days: { d1: [{ time: '11:00', price: 8, es: false }] }, open: false });
    expect(readDates({ type: 'product', product_id: 1, days: [{ date: 'd1', available: null }] })).toEqual({ days: {}, open: true });
    expect(readDates({ type: 'product', product_id: 1, days: [{ date: 'd1', available: true, price_from: 7 }, { date: 'd2', available: false }] })).toEqual({ days: { d1: [{ price: 7 }] }, open: false });
  });
  it('apunta el precio del grupo, cuenta la voluntad y abre la reserva en ese día', () => {
    const free = tour('free_tour-1', 'Free tour', { '2027-03-02': at('10:30') });
    const paid = tour('product-2', 'Barca', { '2027-03-02': [{ price: 8 }] }, { price: 7, rate: 1.1 });
    expect([tourCost(free, 2), tourCost(paid, 2), tourCost(paid, 2, { price: 8 })]).toEqual([20, 15.4, 17.6]);
    expect(tourLink(free, '2027-03-02')).toContain('ref=x&beginsAt=2027-03-02&endsAt=2027-03-02');
    expect(tourLink(paid, '2027-03-02')).toContain('ref=x&date=2027-03-02');
    const i = tourItem(trip, free, { tour: free, date: '2027-03-02', time: '10:30', end: '12:30', slot: { time: '10:30', es: true } });
    expect(i).toMatchObject({ kind: 'actividad', date: '2027-03-02', time: '10:30', endTime: '12:30', price: 20, auto: true, status: 'idea' });
    expect(i.notes).toMatch(/voluntad.*10/);
    expect(i.notes).not.toMatch(/orientativa|español/);
    expect(tourItem(trip, paid, { tour: paid, date: '2027-03-02', time: '11:00', end: '13:00', slot: { price: 8 } }).notes).toMatch(/8\s€ por persona[\s\S]*orientativa/);
  });

  /** GuruWalk de mentira: contesta según la herramienta. */
  const guru = (answers: Record<string, (a: Record<string, unknown>) => unknown>) => {
    const asked: { name: string; args: Record<string, unknown> }[] = [];
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
      const p = (JSON.parse(init.body as string) as { params: { name: string; arguments: Record<string, unknown> } }).params;
      asked.push({ name: p.name, args: p.arguments });
      return new Response(JSON.stringify({ result: { structuredContent: answers[p.name]?.(p.arguments) } }));
    });
    return asked;
  };
  const q = { destination: 'Potes', lat: 43.15, lon: -4.62, start: '2027-03-01', end: '2027-03-08', people: 2, currency: 'EUR' };
  const listing = { type: 'product', id: 5, name: 'Cata de vinos', rating: 4.6, reviews_count: 50, duration: 60, pricing_from: { retail: 21, currency: 'EUR' }, booking_url: 'https://www.guruwalk.com/walks/p5?ref=x' };
  const where = (latitude: number | null, longitude: number | null, name = 'Pals') => ({ results: [{ type: 'product', product_id: 5, where: { latitude, longitude }, place: { name } }] });
  it('no se cree una ciudad de nombre parecido', async () => {
    const base = { search_tours_activities_by_destination: () => ({ place: { name: 'Pals' }, featured_products: [listing] }), get_product_availability: () => ({ results: [{ type: 'product', product_id: '5', days: [{ date: '2027-03-02', available: true, price_from: 21 }] }] }) };
    guru({ ...base, get_product_detail: () => where(41.97, 3.15) });
    expect(await findTours(q)).toEqual([]);
    guru({ ...base, get_product_detail: () => where(null, null) });
    expect(await findTours(q)).toEqual([]);
    const asked = guru({ ...base, get_product_detail: () => where(43.16, -4.6, 'Potes') });
    expect((await findTours(q)).map((t) => [t.id, t.price, Object.keys(t.days)])).toEqual([['product-5', 21, ['2027-03-02']]]);
    // Ocho días son dos tramos: solo deja pedir cinco de golpe.
    expect(asked.filter((a) => a.name === 'get_product_availability').map((a) => (a.args.items as { from_date: string; to_date: string }[])[0]).map((i) => [i!.from_date, i!.to_date])).toEqual([['2027-03-01', '2027-03-05'], ['2027-03-06', '2027-03-08']]);
    guru({ search_tours_activities_by_destination: () => ({ place: null }) });
    expect(await findTours(q)).toEqual([]);
  });
  it('confirma lo de pago y quita el día que ya no tiene plazas', async () => {
    const paid = tour('product-5', 'Cata', { d1: [{ price: 21 }] }, { price: 21 });
    const pick = { tour: paid, date: 'd1', time: '11:00', end: '13:00', slot: { price: 21 } };
    guru({ get_product_availability: () => ({ results: [{ type: 'product', product_id: '5', events: [{ date: 'd1', start_time: '18:00', available: true, pricing: { rates: [{ name: 'Adultos', price: 22 }] } }] }] }) });
    const sure = await confirmTours([paid], [pick], 2);
    expect([sure.changed, sure.tours[0]!.days.d1]).toEqual([true, [{ time: '18:00', price: 22, es: undefined, sure: true }]]);
    guru({ get_product_availability: () => ({ results: [{ type: 'product', product_id: '5', events: [] }] }) });
    expect((await confirmTours([paid], [pick], 2)).tours[0]!.days.d1).toEqual([]);
    vi.stubGlobal('fetch', async () => { throw new Error('sin red'); });
    expect((await confirmTours([paid], [pick], 2)).tours[0]!.days.d1).toEqual([{ price: 21, sure: true }]);
    expect((await confirmTours([paid], [{ ...pick, slot: { price: 21, sure: true } }], 2)).changed).toBe(false);
  });
  it('no deja días vacíos si hay pocos sitios', () => {
    const spots = [1, 2, 3, 4, 5].map((n) => ({ lat: n, lon: n }));
    const r = arrange(spots, ['d1', 'd2', 'd3'].map((date) => ({ date, hours: ['10:00', '12:00', '17:00'] })), { lat: 0, lon: 0 });
    expect(new Set(r.map((x) => x.date)).size).toBe(3);
    expect(r).toHaveLength(5);
  });
});

describe('vuelos de varios buscadores', () => {
  afterEach(() => vi.unstubAllGlobals());
  const q = { from: 'MAD', to: ['CIA', 'FCO'], start: '2027-03-10', end: '2027-03-14', adults: 2, level: 'barato' as const, currency: 'EUR' };
  const seg = (n: string, from: string, to: string, day: string) => ({ from, to, departure: `${day}T10:00:00+01:00`, arrival: `${day}T12:30:00+01:00`, duration_minutes: 150, stops: 0, flights: [n], cabin_bag_included: true, checked_bag_included: false });
  const lm = (id: string, price: number, n = 'FR9676', to = 'CIA') => ({
    proposal_id: id, airlines: [n.slice(0, 2)], total_price: price, currency: 'EUR', website_link: `https://www.es.lastminute.com/${id}`, legs: [seg(n, 'MAD', to, '2027-03-10'), seg(n, to, 'MAD', '2027-03-14')],
  });
  const kw = (id: string, price: number, n = 'FR9676', to = 'CIA') => {
    const side = (from: string, dest: string, day: string) => ({
      from, to: dest, departureTime: `${day}T10:00:00`, arrivalTime: `${day}T12:30:00`, durationSeconds: 9000, stops: 0, segments: [{ carrier: n.slice(0, 2), carrierName: 'Ryanair', flightNumber: n }],
    });
    return { id, price, bookingUrl: `https://kiwi.com/u/${id}`, outbound: side('MAD', to, '2027-03-10'), inbound: side(to, 'MAD', '2027-03-14') };
  };
  type Ask = (who: 'kiwi' | 'lastminute', args: Record<string, unknown>) => unknown;
  const asked: { who: string; args: Record<string, unknown> }[] = [];
  const serve = (reply: Ask) => {
    asked.length = 0;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const who = url.includes('lastminute') ? 'lastminute' : 'kiwi';
      const args = JSON.parse(init.body as string).params.arguments;
      asked.push({ who, args });
      const s = reply(who, args);
      return s === undefined ? new Response('', { status: 500 }) : new Response(JSON.stringify({ result: { structuredContent: s } }));
    });
  };

  it('lee los de lastminute.com con la hora de cada aeropuerto y el nombre de la aerolínea', () => {
    const [f, ...rest] = readLastminute({ flights: [lm('a', 120, 'VY6100'), { ...lm('b', 50), website_link: 'javascript:alert(1)' }, { ...lm('c', 50), legs: [lm('c', 1).legs[0]!] }] }, q, () => 1);
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ price: 120, seller: 'lastminute.com', link: 'https://www.es.lastminute.com/a', bags: { small: 2, cabin: 2, hold: 0 }, out: { dep: '2027-03-10T10:00', arr: '2027-03-10T12:30', airlines: 'Vueling', numbers: 'VY6100' } });
    expect(readLastminute(undefined, q, () => 1)).toEqual([]);
    expect(airlineName('??')).toBe('Aerolínea ??');
  });

  it('del mismo vuelo se queda el más barato, lo venda quien lo venda', () => {
    const one = readLastminute({ flights: [lm('a', 90), lm('b', 70, 'IB100')] }, q, () => 1);
    const other = one.map((f) => ({ ...f, id: `k${f.id}`, seller: 'Kiwi.com', price: 80 }));
    expect(cheapest([...other, ...one]).map((f) => `${f.seller} ${f.price}`)).toEqual(['Kiwi.com 80', 'lastminute.com 70']);
  });

  it('pregunta a los dos a la vez, en todos los aeropuertos', async () => {
    serve((who, a) => (who === 'kiwi' ? { itineraries: [kw('k', 100)] } : { success: true, flights: a.arrival === 'CIA' ? [lm('a', 88)] : [lm('f', 95, 'IB100', 'FCO')] }));
    const list = await findFlights(q);
    expect(list.map((f) => [f.seller, f.price, f.out.to])).toEqual([['lastminute.com', 88, 'CIA'], ['lastminute.com', 95, 'FCO']]); // El de Kiwi.com era el mismo, a 100.
    expect(asked.filter((x) => x.who === 'lastminute').map((x) => x.args.arrival)).toEqual(['CIA', 'FCO']);
    expect(asked[asked.length - 1]!.args).toMatchObject({ start_date: '2027-03-10', end_date: '2027-03-14', adults: 2, sort: 'price' });
  });

  it('si uno falla vale el otro, y solo avisa si no contesta ninguno', async () => {
    serve((who) => (who === 'kiwi' ? undefined : { success: true, flights: [lm('a', 88)] }));
    expect((await findFlights(q)).map((f) => f.price)).toEqual([88]);
    serve((who) => (who === 'kiwi' ? { itineraries: [kw('k', 100)] } : undefined));
    expect((await findFlights(q)).map((f) => f.seller)).toEqual(['Kiwi.com']);
    serve((who) => (who === 'kiwi' ? undefined : { success: false, error: 'HTTP 422' }));
    await expect(findFlights(q)).rejects.toThrow(/Kiwi/);
    serve((who) => (who === 'kiwi' ? { itineraries: [] } : { success: false, error: 'HTTP 422' }));
    expect(await findFlights(q)).toEqual([]);
  });

  it('en vuelos largos no pierde tiempo con aeropuertos pequeños', async () => {
    serve((who) => (who === 'kiwi' ? { itineraries: [] } : { success: true, flights: [] }));
    await findFlights({ ...q, to: ['JFK', 'LGA', 'EWR', 'HPN', 'ISP'] });
    expect(asked.filter((x) => x.who === 'lastminute').map((x) => x.args.arrival)).toEqual(['JFK', 'LGA', 'EWR']);
    expect(asked.find((x) => x.who === 'kiwi')!.args.flyTo).toMatch(/HPN/);
  });
});

describe('variedad de vuelos', () => {
  const fly = (id: string, airlines: string): Flight => ({ id, price: 1, currency: 'EUR', rate: 1, link: '', bags: { small: 1, cabin: 0, hold: 0 }, out: { from: 'A', to: 'B', dep: '', arr: '', minutes: 1, stops: 0, airlines, numbers: '' } });
  it('no llena la lista con una sola aerolínea si hay más, y conserva el orden', () => {
    const list = [...'abcdef'].map((x) => fly(x, 'Iberia')).concat(fly('g', 'Delta'), fly('h', 'KLM'));
    expect(varied(list, 5).map((f) => f.id)).toEqual(['a', 'b', 'c', 'g', 'h']);
    expect(varied(list.slice(0, 6), 5).map((f) => f.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});

describe('vídeos', () => {
  afterEach(() => vi.unstubAllGlobals());
  const video = (id: string, title: string, views: number, url = `https://i.ytimg.com/vi/${id}/mq.jpg`) => ({ id, snippet: { title, channelTitle: 'Canal', publishedAt: '2025-04-01T10:00:00Z', thumbnails: { medium: { url } } }, statistics: { viewCount: String(views) } });

  it('ordena por visitas y deja fuera los que no hablan del sitio', () => {
    const list = readVideos([video('a', 'Qué ver en CÁDIZ', 10), video('b', 'Un éxito mundial', 9e8), video('c', 'Cadiz en 3 días', 500), video('d', 'Cádiz barato', 50, 'https://malo.example/x.jpg')], 'Cádiz, Andalucía');
    expect(list.map((v) => [v.id, v.views])).toEqual([['c', 500], ['d', 50], ['a', 10]]);
    expect(list[1]!.thumb).toBeUndefined();
    expect(list[0]).toMatchObject({ title: 'Cadiz en 3 días', channel: 'Canal', year: 2025 });
    // Con muy pocos que lo nombren, mejor enseñar lo que diga YouTube.
    expect(readVideos([video('a', 'Kioto', 1), video('b', 'Japan travel', 5)], 'Kioto')).toHaveLength(2);
  });

  it('pide los más vistos y explica qué pasa si la clave no vale', async () => {
    const urls: URL[] = [];
    vi.stubGlobal('fetch', async (u: string) => {
      urls.push(new URL(u));
      return new Response(JSON.stringify(u.includes('/search') ? { items: [{ id: { videoId: 'a' } }, { id: {} }] } : { items: [video('a', 'Qué ver en Cádiz', 7)] }));
    });
    expect((await findVideos('Cádiz, Andalucía', 'K')).map((v) => v.id)).toEqual(['a']);
    expect(Object.fromEntries(urls[0]!.searchParams)).toMatchObject({ q: 'qué ver en Cádiz', order: 'viewCount', type: 'video', key: 'K' });
    expect(urls[1]!.searchParams.get('id')).toBe('a');
    const fail = (status: number, reason: string) => vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: { message: reason } }), { status }));
    for (const [status, reason, text] of [[400, 'API key not valid. Please pass a valid API key.', /no reconoce/], [403, 'SERVICE_DISABLED', /habilitar/], [403, 'API_KEY_HTTP_REFERRER_BLOCKED', /restricción/], [403, 'quotaExceeded', /límite/], [500, 'x', /500/]] as const) {
      fail(status, reason);
      expect(await testYoutube('K')).toMatch(text);
    }
  });

  it('enlaza las búsquedas ya hechas en YouTube y TikTok', () => {
    const links = activityLinks({ to: 'San Sebastián, País Vasco', adults: 2, currency: 'EUR', level: 'barato' } as Query);
    expect(links[0]!.url).toBe('https://www.youtube.com/results?search_query=qu%C3%A9%20ver%20en%20San%20Sebasti%C3%A1n&sp=CAM%253D');
    expect(links[1]!.url).toBe('https://www.tiktok.com/search?q=qu%C3%A9%20hacer%20en%20San%20Sebasti%C3%A1n');
  });
});

describe('primera respuesta de trivago', () => {
  const after = (ms: number, n: number) => new Promise<number>((ok) => setTimeout(() => ok(n), ms));
  it('si llega despacio es que estaba a medias: se repite y vale la segunda', async () => {
    let n = 0;
    expect(await settled(() => after(20, ++n), 10)).toBe(2);
    n = 0;
    expect(await settled(() => after(0, ++n), 500)).toBe(1);
    expect(n).toBe(1);
  });
  it('si al repetir falla, se queda con lo que había', async () => {
    let n = 0;
    expect(await settled(() => (n++ ? Promise.reject(new Error()) : after(20, 7)), 10)).toBe(7);
  });
});

describe('calendario con precios', () => {
  afterEach(() => vi.unstubAllGlobals());
  const month = nextMonth(today().slice(0, 7), 3);
  const base = { trip: { id: '', title: '', destination: 'Roma, Italia', lat: 41.89, lon: 12.48, origin: 'MAD', airport: 'FCO', travellers: 2, level: 'medio', currency: 'EUR', emoji: '', createdAt: 0 } as Trip, nights: 4 };
  const hotels = (...prices: number[]) => ({ accommodations: prices.map((n, i) => ({ accommodation_id: `h${i}`, accommodation_name: `Hotel ${i}`, review_rating: '8', review_count: '900', latitude: 41.89, longitude: 12.48, deals: [{ advertiser: 'X', price_per_stay: `${n} €`, currency: 'EUR', deal_url: 'https://x.es' }] })) });
  type Args = Record<string, string & number>;
  const serve = (reply: (name: string, a: Args) => unknown) => {
    const asked: { name: string; a: Args }[] = [];
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
      const { name, arguments: a } = JSON.parse(init.body as string).params;
      asked.push({ name, a });
      const s = reply(name, a);
      return s === undefined ? new Response('', { status: 500 }) : new Response(JSON.stringify({ result: { structuredContent: s } }));
    });
    return asked;
  };
  it('semanas enteras de lunes a domingo, sin las pasadas', () => {
    expect(weeksOf('2027-04', '2026-12-29').map((w) => `${w.from} ${w.to}`)).toEqual(['2027-03-29 2027-04-04', '2027-04-05 2027-04-11', '2027-04-12 2027-04-18', '2027-04-19 2027-04-25', '2027-04-26 2027-05-02']);
    expect(weeksOf('2027-04', '2027-04-14').map((w) => w.from)).toEqual(['2027-04-14', '2027-04-19', '2027-04-26']);
    expect([nextMonth('2026-12'), nextMonth('2027-01', -1), nextMonth('2027-11', 3)]).toEqual(['2027-01', '2026-12', '2028-02']);
  });

  it('reparte los días de baratos a caros, y si apenas cambian son todos normales', () => {
    const p = Object.fromEntries([10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map((n, i) => [`d${i}`, n]));
    expect(Object.values(gradeOf(p)).join('')).toBe('0011223344');
    expect(Object.values(gradeOf({ a: 100, b: 102, c: 104 }))).toEqual([2, 2, 2]);
    // Un 12 % más no es caro, aunque sea lo más caro del mes.
    expect(Object.values(gradeOf({ a: 100, b: 101, c: 103, d: 106, e: 112 }))).toEqual([0, 1, 1, 1, 2]);
    expect(gradeOf({})).toEqual({});
  });

  it('suma el vuelo de cada día y el alojamiento que elegiría la app esa semana', async () => {
    const parts: number[] = [];
    const asked = serve((name, a) => {
      if (name !== 'search-flight') return hotels(420, 400, 410, 600);
      const day = (a.departureDate as string).split('/').reverse().join('-');
      const trip = (d: string, price: number, n = 4) => ({ price, outbound: { departureTime: `${d}T08:00:00` }, inbound: { departureTime: `${addDays(d, n)}T20:00:00` } });
      const last = (a.departureDateTo as string).split('/').reverse().join('-');
      // Un día suelto es una segunda pregunta por los que no cabían entre los quince.
      if (day === last) return { itineraries: [trip(day, 400)] };
      // El segundo vuelve otro día: no vale. El resto rellena hasta quince con la misma salida.
      return { itineraries: [trip(day, 100 + +day.slice(8)), trip(day, 5, 5), ...Array.from({ length: 13 }, () => trip(addDays(day, 7), 300))] };
    });
    const r = await monthPrices(base, month, (p) => parts.push(Object.keys(p.price).length));
    expect([r.covers, r.source]).toEqual(['todo', 'Kiwi.com y trivago']);
    // Primero lo que ya se sabe; al final, todos los días.
    expect(parts[0]).toBe(14);
    expect(Object.keys(r.price)).toHaveLength(daysBetween(r.weeks[0]!.from, r.weeks[r.weeks.length - 1]!.to) + 1);
    const n = asked.length;
    await monthPrices(base, month);
    expect(asked).toHaveLength(n);
    const first = r.weeks[0]!;
    expect(first.mean).toBeCloseTo(eachDay(first.from, first.to).reduce((n, d) => n + r.price[d]!, 0) / 7);
    const thursday = addDays(first.to, -3);
    expect(first.price).toBe(Math.min(...eachDay(first.from, first.to).flatMap((d) => (r.price[d] ? [r.price[d]!] : []))));
    // En nivel medio no cuenta la cama más barata que haya, sino el de en medio de los tres mejores.
    expect(first.price! - 410).toBeGreaterThan(100);
    expect(first.price! - 410).toBeLessThanOrEqual(400);
    expect(asked.filter((x) => x.name !== 'search-flight').map((x) => x.a.arrival as string)).toContain(thursday);
    const fly = asked.find((x) => x.name === 'search-flight')!.a;
    expect((+(fly.fly_days as string) + 4) % 7).toBe(+(fly.ret_fly_days as string));
  });

  it('por tierra o cerca de casa solo cuenta el alojamiento, y sin nada avisa', async () => {
    const asked = serve((name, a) => (name === 'search-flight' ? undefined : hotels(+(a.arrival as string).slice(8) + 100, 500)));
    const r = await monthPrices({ ...base, trip: { ...base.trip, by: 'tren', level: 'barato' } }, month);
    expect([r.covers, r.source, r.weeks[0]!.day]).toEqual(['dormir', 'trivago', undefined]);
    expect(asked.some((x) => x.name === 'search-flight')).toBe(false);
    expect(r.weeks[1]!.price).toBe(100 + +addDays(r.weeks[1]!.to, -3).slice(8));
    serve(() => undefined);
    await expect(monthPrices({ ...base, nights: 9 }, month)).rejects.toThrow(/error|responde/);
    // Un fallo no se recuerda.
    serve((name, a) => (name === 'search-flight' ? { itineraries: [{ price: 50, outbound: { departureTime: `${(a.departureDate as string).split('/').reverse().join('-')}T08:00` }, inbound: { departureTime: `${addDays((a.departureDate as string).split('/').reverse().join('-'), 9)}T08:00` } }] } : undefined));
    expect((await monthPrices({ ...base, nights: 9 }, month)).covers).toBe('vuelo');
  });

  it('con presupuesto busca alojamiento con el mismo tope que el viaje', async () => {
    const asked = serve((name) => (name === 'search-flight' ? undefined : hotels(200, 210, 220, 230, 240, 250, 260)));
    const trip = { ...base.trip, by: 'tren', budget: 900 } as Trip;
    await monthPrices({ trip, nights: 4 }, month);
    const tops = asked.map((x) => (x.a.price_range as unknown as { maxPrice: number }).maxPrice);
    expect(Math.max(...tops)).toBe(Math.round(stayCap(trip, 0, 4)!));
    // Otro nivel u otro presupuesto es otro precio; el nombre o los apuntes, no.
    expect(priceKey({ ...trip, budget: 500 })).not.toBe(priceKey(trip));
    expect(priceKey({ ...trip, level: 'barato' })).not.toBe(priceKey(trip));
    expect(priceKey({ ...trip, title: 'Otro', wishes: 'Coliseo' })).toBe(priceKey(trip));
  });
});
