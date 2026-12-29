import { addDays } from './dates';
import type { Item, Trip } from './types';

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
/** Las líneas de un .ics no pueden pasar de 75 bytes. */
function fold(line: string): string {
  const enc = new TextEncoder();
  let out = '';
  let n = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (n + b > 73) {
      out += '\r\n ';
      n = 1;
    }
    out += ch;
    n += b;
  }
  return out;
}

export function toICS(trip: Trip, items: Item[], stamp = new Date()): string {
  const d = (iso: string) => iso.replaceAll('-', '');
  const t = (iso: string, h: string) => `${d(iso)}T${h.replace(':', '')}00`;
  const now = stamp.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Bitacora//ES', 'CALSCALE:GREGORIAN'];
  const event = (id: string, title: string, when: string[], more: [string, string | undefined][] = []) => {
    out.push('BEGIN:VEVENT', `UID:${id}@bitacora`, `DTSTAMP:${now}`, ...when, `SUMMARY:${esc(title)}`);
    for (const [k, v] of more) if (v) out.push(`${k}:${k === 'URL' ? v : esc(v)}`);
    out.push('END:VEVENT');
  };
  if (trip.start)
    event(trip.id, `${trip.emoji} ${trip.title}`, [
      `DTSTART;VALUE=DATE:${d(trip.start)}`,
      `DTEND;VALUE=DATE:${d(addDays(trip.end || trip.start, 1))}`,
    ]);
  for (const i of items) {
    if (!i.date) continue;
    let when: string[];
    if (i.time) {
      const endDate = i.endTime ? (i.endDate ?? (i.endTime < i.time ? addDays(i.date, 1) : i.date)) : undefined;
      when = [`DTSTART:${t(i.date, i.time)}`, ...(endDate ? [`DTEND:${t(endDate, i.endTime!)}`] : [])];
    } else {
      const last = i.endDate && i.endDate > i.date ? i.endDate : i.date;
      // El día de salida de un alojamiento no se ocupa.
      const end = i.kind === 'alojamiento' && last > i.date ? last : addDays(last, 1);
      when = [`DTSTART;VALUE=DATE:${d(i.date)}`, `DTEND;VALUE=DATE:${d(end)}`];
    }
    event(i.id, i.title, when, [
      ['LOCATION', i.place],
      ['DESCRIPTION', [i.code && `Localizador: ${i.code}`, i.notes].filter(Boolean).join('\n') || undefined],
      ['URL', i.link],
    ]);
  }
  out.push('END:VCALENDAR');
  return out.map(fold).join('\r\n') + '\r\n';
}
