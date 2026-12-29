const DAY = 86400000;
const toUTC = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const pad = (n: number) => String(n).padStart(2, '0');

export const localISO = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const localDateTime = (d: Date) => `${localISO(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const today = () => localISO(new Date());
export const addDays = (iso: string, n: number) => new Date(toUTC(iso) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((toUTC(b) - toUTC(a)) / DAY);

export function eachDay(start?: string, end?: string): string[] {
  if (!start) return [];
  const n = Math.min(Math.max(daysBetween(start, end || start), 0), 365);
  return Array.from({ length: n + 1 }, (_, i) => addDays(start, i));
}

const fmt = (iso: string, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('es', { ...o, timeZone: 'UTC' }).format(toUTC(iso));

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const dayLong = (iso: string) => cap(fmt(iso, { weekday: 'long', day: 'numeric', month: 'long' }));
export const dayShort = (iso: string) => fmt(iso, { day: 'numeric', month: 'short' }).replace('.', '');
export const weekday = (iso: string) => cap(fmt(iso, { weekday: 'short' }).replace('.', ''));

export function rangeLabel(start?: string, end?: string): string {
  if (!start) return 'Sin fechas';
  if (!end || end === start) return `${dayShort(start)} ${start.slice(0, 4)}`;
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  const sameMonth = sameYear && start.slice(5, 7) === end.slice(5, 7);
  const a = sameMonth ? String(+start.slice(8, 10)) : sameYear ? dayShort(start) : `${dayShort(start)} ${start.slice(0, 4)}`;
  return `${a} – ${dayShort(end)} ${end.slice(0, 4)}`;
}

export type Phase = 'sinfecha' | 'futuro' | 'encurso' | 'pasado';
export function phase(start?: string, end?: string, now = today()): Phase {
  if (!start) return 'sinfecha';
  if (now < start) return 'futuro';
  return now > (end || start) ? 'pasado' : 'encurso';
}

export function countdown(start?: string, end?: string, now = today()): string {
  switch (phase(start, end, now)) {
    case 'sinfecha':
      return 'Sin fechas';
    case 'futuro': {
      const n = daysBetween(now, start!);
      return n === 1 ? 'Mañana' : `Faltan ${n} días`;
    }
    case 'encurso':
      return `Día ${daysBetween(start!, now) + 1} de ${daysBetween(start!, end || start!) + 1}`;
    case 'pasado': {
      const n = daysBetween(end || start!, now);
      if (n < 31) return n === 1 ? 'Ayer' : `Hace ${n} días`;
      if (n < 365) return n < 61 ? 'Hace 1 mes' : `Hace ${Math.floor(n / 30.4)} meses`;
      return n < 730 ? 'Hace 1 año' : `Hace ${Math.floor(n / 365)} años`;
    }
  }
}
