import type { Expense, Item, Kind, Level, Trip } from './types';
import { addDays, daysBetween } from './dates';

export const KINDS: Kind[] = ['vuelo', 'alojamiento', 'transporte', 'comida', 'actividad', 'otro'];
export const KIND_LABEL: Record<Kind, string> = {
  vuelo: 'Vuelos',
  alojamiento: 'Alojamiento',
  transporte: 'Transporte',
  comida: 'Comida',
  actividad: 'Actividades',
  otro: 'Otros',
};
export const KIND_ONE: Record<Kind, string> = {
  vuelo: 'Vuelo',
  alojamiento: 'Alojamiento',
  transporte: 'Transporte',
  comida: 'Comida',
  actividad: 'Actividad',
  otro: 'Otro',
};

export const LEVELS: Level[] = ['barato', 'mochilero', 'medio', 'comodo', 'lujo'];
export const LEVEL_LABEL: Record<Level, string> = {
  barato: 'Lo más barato',
  mochilero: 'Mochilero',
  medio: 'Medio',
  comodo: 'Cómodo',
  lujo: 'Lujo',
};

/** El nivel dicho en una frase, para los asistentes. */
export const levelText = (l: Level) => (l === 'barato' ? 'Quiero gastar lo mínimo posible' : `Nivel ${LEVEL_LABEL[l].toLowerCase()}`);
export const thrifty = (l: Level) => l === 'barato' || l === 'mochilero';

/** Reparto orientativo del presupuesto (%). Es un punto de partida que se puede ajustar en cada viaje. */
export const DEFAULT_SHARES: Record<Level, Record<Kind, number>> = {
  barato: { vuelo: 36, alojamiento: 26, transporte: 8, comida: 19, actividad: 4, otro: 7 },
  mochilero: { vuelo: 32, alojamiento: 22, transporte: 10, comida: 20, actividad: 9, otro: 7 },
  medio: { vuelo: 28, alojamiento: 32, transporte: 8, comida: 18, actividad: 9, otro: 5 },
  comodo: { vuelo: 25, alojamiento: 38, transporte: 7, comida: 17, actividad: 9, otro: 4 },
  lujo: { vuelo: 22, alojamiento: 45, transporte: 6, comida: 15, actividad: 9, otro: 3 },
};

export const sharesOf = (t: Trip) => t.shares ?? DEFAULT_SHARES[t.level];

/** Escala un reparto para que sume 100. */
export function normalizeShares(s: Record<Kind, number>): Record<Kind, number> {
  const sum = KINDS.reduce((a, k) => a + Math.max(0, s[k]), 0) || 1;
  return Object.fromEntries(KINDS.map((k) => [k, (Math.max(0, s[k]) / sum) * 100])) as Record<Kind, number>;
}

export interface Line {
  kind: Kind;
  spent: number;
  ideas: number;
  cap?: number;
}
export interface Summary {
  lines: Line[];
  spent: number;
  ideas: number;
  left?: number;
}

/** Gastado = reservas confirmadas + gastos apuntados. Las ideas se cuentan aparte. */
export function summarize(trip: Trip, items: Item[], expenses: Expense[]): Summary {
  const shares = normalizeShares(sharesOf(trip));
  // Si se llega en tren, autobús o coche, lo previsto para vuelos es para eso.
  if (!trip.shares && items.some((i) => i.leg && i.kind === 'transporte') && !items.some((i) => i.kind === 'vuelo'))
    [shares.transporte, shares.vuelo] = [shares.transporte + shares.vuelo, 0];
  const lines = KINDS.map((kind): Line => {
    let spent = 0;
    let ideas = 0;
    for (const i of items) {
      if (i.kind !== kind || !i.price) continue;
      const v = i.price * (i.rate ?? 1);
      if (i.status === 'reservado') spent += v;
      else ideas += v;
    }
    for (const e of expenses) if (e.kind === kind) spent += e.amount * e.rate;
    return { kind, spent, ideas, cap: trip.budget ? (trip.budget * shares[kind]) / 100 : undefined };
  });
  const spent = lines.reduce((a, l) => a + l.spent, 0);
  const ideas = lines.reduce((a, l) => a + l.ideas, 0);
  return { lines, spent, ideas, left: trip.budget ? trip.budget - spent : undefined };
}

export const nights = (t: Pick<Trip, 'start' | 'end'>) => (t.start && t.end ? Math.max(daysBetween(t.start, t.end), 0) : 0);

/** Tope de precio por noche para el alojamiento según el presupuesto del viaje. */
export function nightlyCap(t: Trip): number | undefined {
  const n = nights(t);
  if (!t.budget || !n) return undefined;
  return (t.budget * normalizeShares(sharesOf(t)).alojamiento) / 100 / n;
}

/** Tramos de noches seguidas sin alojamiento reservado ni previsto. */
export function nightGaps(t: Trip, items: Item[]): { from: string; to: string }[] {
  if (!t.start || !t.end) return [];
  const stays = items.filter((i) => i.kind === 'alojamiento' && i.date);
  const gaps: { from: string; to: string }[] = [];
  for (let n = 0; n < nights(t); n++) {
    const covered = stays.some((s) => {
      const from = daysBetween(t.start!, s.date!);
      const to = s.endDate ? daysBetween(t.start!, s.endDate) : from + 1;
      return n >= from && n < to;
    });
    if (covered) continue;
    const from = addDays(t.start, n);
    const last = gaps.at(-1);
    if (last?.to === from) last.to = addDays(from, 1);
    else gaps.push({ from, to: addDays(from, 1) });
  }
  return gaps;
}
export const missingNights = (t: Trip, items: Item[]) => nightGaps(t, items).reduce((n, g) => n + daysBetween(g.from, g.to), 0);

/** "1.200", "1.200,50", "1200.5" y "12,5" se entienden como los escribiría cualquiera. */
export function parseNumber(raw: string): number | undefined {
  let s = raw.trim();
  if (!s) return undefined;
  if (s.includes(',')) s = s.replaceAll('.', '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replaceAll('.', '');
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

export function money(v: number, currency: string, digits?: number): string {
  try {
    // Con céntimos solo si los hay. Sin indicar decimales, cada moneda usa los suyos (el yen no tiene).
    const d = digits ?? (Number.isInteger(Math.round(v * 100) / 100) ? 0 : undefined);
    return new Intl.NumberFormat('es-ES', {
      style: 'currency',
      currency,
      minimumFractionDigits: d,
      maximumFractionDigits: d,
      useGrouping: 'always' as never,
    }).format(v);
  } catch {
    return `${Math.round(v)} ${currency}`;
  }
}
