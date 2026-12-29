import { strToU8, zipSync } from 'fflate';
import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { claudeUrl, suggestion } from './handoff';
import { better, costOf, DIFFICULTIES, MODELS, ROUTES, sortQuestion } from './models';
import airportsJson from '../data/airports.json';

import { rank, type Airport } from './airports';
import { arrange, bounds, flightItems, freeHours, readWishes, searchKey, stayCap } from './autoplan';
import { wikiToMarkdown, yearBefore } from './api';
import { readZip } from './backup';
import { DEFAULT_SHARES, KINDS, LEVELS, missingNights, money, nightGaps, nightlyCap, normalizeShares, parseNumber, summarize } from './budget';
import { addDays, countdown, eachDay, phase, rangeLabel } from './dates';
import { toICS } from './ics';
import { activityLinks, flightLinks, foodLinks, stayLinks, transportLinks, type Query } from './links';
import { amount, rankFlights, rankStays, readReply, readStays } from './prices';
import type { Expense, Flight, Item, Leg, Stay, Trip } from './types';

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
