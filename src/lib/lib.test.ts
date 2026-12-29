import { strToU8, zipSync } from 'fflate';
import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { claudeUrl, suggestion } from './handoff';
import { better, costOf, DIFFICULTIES, MODELS, ROUTES, sortQuestion } from './models';
import airportsJson from '../data/airports.json';
import { parseNumber } from '../ui/base';
import { rank, type Airport } from './airports';
import { wikiToMarkdown, yearBefore } from './api';
import { readZip } from './backup';
import { DEFAULT_SHARES, KINDS, LEVELS, missingNights, money, nightlyCap, normalizeShares, summarize } from './budget';
import { addDays, countdown, eachDay, phase, rangeLabel } from './dates';
import { toICS } from './ics';
import { activityLinks, flightLinks, foodLinks, stayLinks, transportLinks, type Query } from './links';
import type { Expense, Item, Trip } from './types';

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
