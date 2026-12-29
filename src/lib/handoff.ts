import { agent } from './agents';
import { KIND_LABEL, KIND_ONE, levelText, money, nightlyCap, nights, summarize } from './budget';
import { dayLong, today } from './dates';
import { get, ofTrip } from './db';
import type { AgentId, Expense, Item, Trip } from './types';

/* Preguntar en la app de Claude: gasta el plan de la persona, sin clave. Una app externa no puede hacerlo por su cuenta. */

const day = (d: string) => `${dayLong(d).toLowerCase()} de ${d.slice(0, 4)}`;

function tripText(t: Trip, items: Item[], expenses: Expense[]): string {
  const s = summarize(t, items, expenses);
  const cap = nightlyCap(t);
  const n = nights(t);
  const m = (x: number) => money(x, t.currency);
  const facts = [
    `Destino: ${t.destination}`,
    t.start && t.end ? `Fechas: del ${day(t.start)} al ${day(t.end)}${n ? ` (${n} ${n === 1 ? 'noche' : 'noches'})` : ''}` : 'Fechas: sin decidir',
    `Viajeros: ${t.travellers}`,
    levelText(t.level),
    t.origin && `Salgo de: ${t.origin}`,
    t.budget !== undefined && `Presupuesto total: ${m(t.budget)}. Gastado o reservado: ${m(s.spent)}. En ideas: ${m(s.ideas)}`,
    t.by && `Prefiero ir en: ${t.by === 'avion' ? 'avión' : t.by === 'bus' ? 'autobús' : t.by}`,
    t.outdoors && (t.outdoors === 'mucho' ? 'Quiero sobre todo montaña y aire libre' : 'Quiero algo de montaña y aire libre'),
    t.wishes && `Quiero hacer: ${t.wishes.split(/\n+/).join('; ')}`,
    cap !== undefined && `Tope orientativo por noche: ${m(Math.round(cap))}`,
  ];
  const spent = s.lines.filter((l) => l.spent > 0).map((l) => `${KIND_LABEL[l.kind].toLowerCase()} ${m(l.spent)}`);
  const plan = [...items]
    .sort((a, b) => `${a.date ?? '9'}${a.time ?? ''}`.localeCompare(`${b.date ?? '9'}${b.time ?? ''}`))
    .map((i) =>
      [
        [i.date ? `${i.date}${i.endDate && i.endDate !== i.date ? ` a ${i.endDate}` : ''}` : 'sin fecha', i.time].filter(Boolean).join(' '),
        `${KIND_ONE[i.kind].toLowerCase()}: ${i.title}`,
        i.from && i.to ? `${i.from} → ${i.to}` : i.place,
        i.price !== undefined && money(i.price, i.currency ?? t.currency),
        i.status === 'idea' ? 'idea' : 'reservado',
      ]
        .filter(Boolean)
        .join(' · '),
    );
  return [
    'Mi viaje:',
    ...facts.filter(Boolean).map((x) => `- ${x}`),
    spent.length > 0 && `- Gasto por categoría: ${spent.join(', ')}`,
    plan.length > 0 && `\nMi plan hasta ahora:\n${plan.map((x) => `- ${x}`).join('\n')}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/** Mensaje completo, en texto normal, para pegar en Claude. No lleva localizadores, notas, documentos ni fotos. */
export async function handoffText(agentId: AgentId, question: string, tripId?: string): Promise<string> {
  const t = tripId ? await get('trips', tripId) : undefined;
  const trip = t && tripText(t, await ofTrip('items', t.id), await ofTrip('expenses', t.id));
  return [
    question.trim(),
    `Hoy es ${day(today())}.`,
    trip,
    `Cómo quiero que respondas:
- ${agent(agentId).prompt.replace(/ \(consulta ver_viaje\)/, '')}
- En español de España, empezando por la respuesta y corto, para leerlo en el móvil.
- ${t?.level === 'barato' ? 'Dame primero lo que menos cueste en total, contando equipaje, tasas y traslados, y avísame de las pegas. Incluye al menos una actividad al día, gratis o barata.' : 'Si comparas opciones, dame varios presupuestos.'}
- Busca en la web los precios, horarios y requisitos, di de cuándo es el dato y enlaza la fuente. No inventes nada; si no lo encuentras, dilo.`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Enlaces demasiado largos fallan en algunos navegadores: entonces se abre un chat vacío y se pega. */
export function claudeUrl(text: string): string {
  const url = `https://claude.ai/new?q=${encodeURIComponent(text)}`;
  return url.length <= 8000 ? url : 'https://claude.ai/new';
}

const HARD = /itinerario|d[ií]a a d[ií]a|\bruta|organi[zc]|planific|revis|rehac|presupuesto|recort|visado|visa\b|vacuna|requisito|pasaporte|segur[oai]|salud|médic/i;
/** Qué elegir en la app de Claude para gastar menos. Se decide aquí, sin consultar a ningún modelo. */
export const suggestion = (question: string) =>
  HARD.test(question) ? { model: 'Sonnet', effort: 'medio (Medium)' } : { model: 'Haiku', effort: 'bajo (Low)' };
