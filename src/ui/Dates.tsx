import { CalendarDays, ChevronLeft, ChevronRight, Minus, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { priceKey, quoteTrip, type Quote } from '../lib/autoplan';
import { LEVEL_LABEL, money } from '../lib/budget';
import { cheapestDay, monthPrices, nextMonth, otherDates, type DateQuery, type Grade, type MonthPrices, type OtherDates } from '../lib/calendar';
import { addDays, cap, dayLong, dayShort, daysBetween, eachDay, rangeLabel, today, weekday } from '../lib/dates';
import { NetError } from '../lib/api';
import type { Trip, Way } from '../lib/types';
import { Presence, Seg, Sheet } from './base';

type Range = { start?: string; end?: string };
type Mode = 'flexibles' | 'exactas';
const MARK = ['€', '€', '€€', '€€€', '€€€'] as const;
const WORD = ['muy barato', 'barato', 'precio normal', 'caro', 'muy caro'] as const;
const monthName = (m: string, year = true) =>
  new Intl.DateTimeFormat('es', { month: 'long', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1, 1));
const nightsText = (n: number) => (n === 1 ? '1 noche' : `${n} noches`);
const COVERS = { todo: 'vuelo y alojamiento', vuelo: 'solo el vuelo', dormir: 'solo el alojamiento' } as const;

function usePrices(q: DateQuery | undefined, month: string) {
  const key = JSON.stringify([q && priceKey({ ...q.trip, start: undefined, end: undefined }), q?.nights, month]);
  const [got, set] = useState<{ key: string; data?: MonthPrices; error?: string }>();
  const [again, retry] = useState(0);
  useEffect(() => {
    if (!q || month < today().slice(0, 7)) return;
    let live = true;
    // Al pasar meses o sumar noches deprisa solo se pregunta por lo último.
    const t = setTimeout(() => {
      monthPrices(q, month, (data) => live && set({ key, data })).then(
        (data) => live && set({ key, data }),
        (e: unknown) => live && set({ key, error: e instanceof NetError ? e.message : 'No he podido mirar los precios' }),
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, again]);
  return { ...(got?.key === key ? got : undefined), retry: () => (set(undefined), retry((n) => n + 1)) };
}

/** Lo que cuesta de verdad ese viaje: es la misma búsqueda que lo prepara, y al crearlo se aprovecha. */
function useQuote(trip: Trip | undefined) {
  const key = trip?.start && trip.start >= today() && trip.end! > trip.start ? priceKey(trip) : undefined;
  const [got, set] = useState<{ key: string; quote?: Quote }>();
  useEffect(() => {
    if (!key) return;
    let live = true;
    // Al cambiar de día o escribir el presupuesto solo se pregunta por lo último.
    const t = setTimeout(() => {
      quoteTrip(trip!).then(
        (quote) => live && set({ key, quote }),
        () => live && set({ key }),
      );
    }, 600);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { asked: !!key, done: got?.key === key, quote: got?.key === key ? got?.quote : undefined };
}
const GO: Record<Way, string> = { avion: 'vuelo', tren: 'tren', bus: 'autobús', coche: 'coche' };
function QuoteText({ trip }: { trip: Trip | undefined }) {
  const { asked, done, quote } = useQuote(trip);
  if (!asked) return null;
  if (!done) return <>Mirando lo que cuesta ir esos días…</>;
  const show = (n: number) => money(n, trip!.currency, 0);
  const parts = [
    quote?.go !== undefined && `${GO[quote.way!]} ${show(quote.go)}`, quote?.stay !== undefined && `alojamiento ${show(quote.stay)}`, quote?.hops && `traslados unos ${show(quote.hops)}`,
  ].filter(Boolean);
  const known = quote?.go !== undefined && quote.stay !== undefined;
  if (!parts.length) return <>No he podido mirar el precio de esos días. Saldrá al buscar el viaje.</>;
  return (
    <>
      {parts.length > 1 && <b>{show(quote!.total)}: </b>}
      {parts.join(' + ')}
      {quote!.note && `. ${quote!.note}`}
      {quote!.over ? <span className="warned">. Te pasas {show(quote!.over)} de tu tope: lo que no quepa no lo pondré en el plan</span> : known && trip!.level === 'barato' && '. Las actividades van aparte'}
      {!known && (quote!.go === undefined ? '. Falta el precio de llegar' : '. Falta el precio de dormir')}
    </>
  );
}

/** Con lo más barato posible, si moviendo el viaje unos días se ahorra de verdad. */
function useOther(trip: Trip): { asked: boolean; done: boolean; other?: OtherDates | null } {
  const key = trip.level === 'barato' && trip.start && trip.start > today() && trip.end! > trip.start ? priceKey(trip) : undefined;
  const [got, set] = useState<{ key: string; other?: OtherDates | null }>();
  useEffect(() => {
    if (!key) return;
    let live = true;
    const t = setTimeout(() => {
      // Primero el precio de esos días, que es lo que se está esperando.
      quoteTrip(trip).then((q) => (live && q.go !== undefined && q.stay !== undefined ? otherDates(trip, q.total) : undefined)).then(
        (other) => live && set({ key, other }),
        () => live && set({ key }),
      );
    }, 700);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { asked: !!key, done: got?.key === key, other: got?.key === key ? got?.other : undefined };
}
function Cheaper({ trip, onUse }: { trip: Trip; onUse: (r: Range) => void }) {
  const { asked, done, other } = useOther(trip);
  if (!asked) return null;
  if (!done) return <span className="field-hint">Mirando si unos días antes o después sale más barato…</span>;
  if (other) return <OtherButton other={other} save={other.save} currency={trip.currency} onUse={() => onUse({ start: other.start, end: other.end })} />;
  return other === null ? <span className="field-hint">{NONE_NEAR}</span> : null;
}
export const NONE_NEAR = 'He mirado tres días antes y después: no sale más barato.';
export const OtherButton = ({ other, save, currency, onUse }: { other: Pick<OtherDates, 'start' | 'end' | 'total'>; save: number; currency: string; onUse: () => void }) => (
  <button type="button" className="hint cheaper" onClick={onUse}>
    <CalendarDays size={19} />
    <span>
      <b>{money(save, currency, 0)} menos</b> del {dayShort(other.start)} al {dayShort(other.end)}
      <small>{money(other.total, currency, 0)} en total, con las mismas noches. Toca para cambiar</small>
    </span>
    <ChevronRight size={18} />
  </button>
);

/** Botón con las fechas del viaje. Abre un calendario que dice qué días y semanas sale más barato. */
export function DatesField({ trip, ready, missing, onChange }: { trip: Trip; /** Ya se sabe dónde está el destino. */ ready: boolean; missing?: string; onChange: (r: Range) => void }) {
  const [open, setOpen] = useState(false);
  // Al abrir un viaje para cambiarle el nombre no hace falta preguntar precios.
  const [picked, setPicked] = useState(false);
  const { start, end } = trip;
  const n = start && end ? daysBetween(start, end) : 0;
  return (
    <div className="field">
      <span className="field-label">Fechas</span>
      <button type="button" className="dates-btn" onClick={() => setOpen(true)}>
        <CalendarDays size={19} />
        <span>{start ? `${rangeLabel(start, end)}${n ? ` · ${nightsText(n)}` : ''}` : 'Elegir fechas'}</span>
        <ChevronRight size={18} />
      </button>
      {!start && <span className="field-hint">Te enseño qué días y semanas sale más barato.</span>}
      {picked && ready && !open && (
        <span className="field-hint" aria-live="polite">
          <QuoteText trip={trip} />
        </span>
      )}
      {picked && ready && !open && <Cheaper trip={trip} onUse={onChange} />}
      <Presence>{open && <DatesSheet trip={trip} ready={ready} missing={missing} onClose={() => setOpen(false)} onChange={(r) => (setPicked(!!r.start), onChange(r))} />}</Presence>
    </div>
  );
}

function DatesSheet({ trip, ready, missing, onClose, onChange }: { trip: Trip; ready: boolean; missing?: string; onClose: () => void; onChange: (r: Range) => void }) {
  const { start: from, end: to } = trip;
  const now = today();
  const [{ start, end }, setRange] = useState<Range>({ start: from, end: to });
  const [nights, setNights] = useState(Math.max(1, from && to ? daysBetween(from, to) : 4));
  const [mode, setMode] = useState<Mode>(from && (from < now || from === to) ? 'exactas' : 'flexibles');
  const [month, setMonth] = useState((from ?? addDays(now, 30)).slice(0, 7));
  const flexible = mode === 'flexibles';
  const q = ready ? { trip, nights } : undefined;
  const { data, error, retry } = usePrices(q, month);
  const past = month < now.slice(0, 7);
  const busy = !!q && !past && !data && !error;

  const leave = (day: string) => setRange({ start: day, end: addDays(day, nights) });
  const tap = (day: string) => {
    if (flexible) return leave(day);
    if (!start || end || day < start) return setRange({ start: day });
    setRange({ start, end: day });
    setNights(Math.max(1, daysBetween(start, day)));
  };
  const stay = (n: number) => {
    setNights(n);
    if (start) setRange({ start, end: addDays(start, n) });
  };
  const [dir, setDir] = useState<'derecha' | 'izquierda'>();
  const jump = (n: number) => (setDir(n > 0 ? 'derecha' : 'izquierda'), setMonth((m) => nextMonth(m, n)));
  const best = data && !data.partial ? cheapestDay(data, month) : undefined;
  const people = `${trip.travellers === 1 ? 'para 1 persona' : `para ${trip.travellers} personas`}, ${trip.level === 'barato' ? 'lo más barato posible' : `nivel ${LEVEL_LABEL[trip.level].toLowerCase()}`}`;
  const show = (n: number) => money(n, trip.currency, 0);
  // Se puede apuntar un viaje de hace años, pero no buscar precios para él.
  const months = [...new Set([...Array.from({ length: flexible ? 18 : 78 }, (_, i) => nextMonth(now.slice(0, 7), i - (flexible ? 0 : 60))), month])].sort();

  return (
    <Sheet
      title="Fechas"
      onClose={onClose}
      footer={
        <>
          <p className="dates-sum" aria-live="polite">
            {!start ? 'Toca un día para empezar' : !end ? `Sales el ${dayShort(start)}. Toca el día de vuelta` : (
              <>
                <b>
                  {end > start ? `${weekday(start)} ${dayShort(start)} – ${weekday(end).toLowerCase()} ${dayShort(end)}` : `${weekday(start)} ${dayShort(start)}, solo ese día`}
                </b>
                {end > start && ` · ${nightsText(daysBetween(start, end))}`}
                {ready && end > start && start >= now && (
                  <span className="dates-cost">
                    <QuoteText trip={{ ...trip, start, end }} />
                  </span>
                )}
              </>
            )}
          </p>
          {start && (
            <button type="button" className="btn" onClick={() => (onChange({}), onClose())}>
              Sin fechas
            </button>
          )}
          <button type="button" className="btn primary" disabled={!start} onClick={() => (onChange({ start, end: end ?? start }), onClose())}>
            Listo
          </button>
        </>
      }
    >
      <Seg<Mode>
        label="Tipo de fechas"
        value={mode}
        options={[{ id: 'flexibles', label: 'Fechas flexibles' }, { id: 'exactas', label: 'Fechas exactas' }]}
        onChange={(m) => {
          setMode(m);
          if (m === 'flexibles') {
            if (start && start >= now) setRange({ start, end: addDays(start, nights) });
            else setRange({});
            if (past) setMonth(now.slice(0, 7));
          }
        }}
      />
      {flexible ? (
        <div className="stepper">
          <span>¿Cuántas noches?</span>
          <button type="button" className="icon-btn" aria-label="Una noche menos" disabled={nights < 2} onClick={() => stay(nights - 1)}>
            <Minus size={18} />
          </button>
          <b aria-live="polite">{nightsText(nights)}</b>
          <button type="button" className="icon-btn" aria-label="Una noche más" disabled={nights > 59} onClick={() => stay(nights + 1)}>
            <Plus size={18} />
          </button>
        </div>
      ) : (
        <p className="muted small" style={{ margin: '12px 0 4px' }}>Toca el día de ida y luego el de vuelta.</p>
      )}

      <div className="cal-head">
        <button type="button" className="icon-btn" aria-label="Mes anterior" disabled={month <= months[0]!} onClick={() => jump(-1)}>
          <ChevronLeft size={20} />
        </button>
        <select aria-label="Mes" value={month} onChange={(e) => (setDir(undefined), setMonth(e.target.value))}>
          {months.map((m) => (
            <option key={m} value={m}>
              {cap(monthName(m))}
            </option>
          ))}
        </select>
        <button type="button" className="icon-btn" aria-label="Mes siguiente" disabled={month >= months[months.length - 1]!} onClick={() => jump(1)}>
          <ChevronRight size={20} />
        </button>
      </div>
      <Grid key={month} dir={dir} month={month} now={now} start={start} end={end} grade={data?.grade} all={!flexible} onTap={tap} />

      {data && (
        <p className="cal-key">
          <span className="g0">€</span> barato <span className="g2">€€</span> normal <span className="g4">€€€</span> caro
        </p>
      )}
      <p className="muted small cal-note" aria-live="polite">
        {!q
          ? (missing ?? 'Elige antes el destino y te digo qué días sale más barato.')
          : past
            ? 'De los meses pasados no hay precios.'
            : busy
              ? 'Mirando precios de cada día…'
              : error
                ? `${error}. Puedes elegir las fechas igual.`
                : `El color es el precio de salir ese día y estar ${nightsText(nights)}, contando ${COVERS[data!.covers]}.${data!.partial ? ' Termino de mirar el resto…' : !trip.origin ? ' Pon tu aeropuerto de salida para contar también el vuelo.' : ''}`}
        {error && (
          <>
            {' '}
            <button type="button" className="link" onClick={retry}>
              Probar otra vez
            </button>
          </>
        )}
      </p>
      {flexible && best && (
        <button type="button" className="btn best" onClick={() => leave(best)}>
          Elegir lo más barato de {monthName(month, false)}: {weekday(best).toLowerCase()} {+best.slice(8)}
        </button>
      )}
      {data && !data.partial && <Weeks nights={nights} people={people} data={data} start={start} show={show} onPick={(day) => {
        leave(day);
        if (!day.startsWith(month)) setMonth(day.slice(0, 7));
      }} />}
    </Sheet>
  );
}

function Grid({ month, dir, now, start, end, grade, all, onTap }: Range & { month: string; dir?: string; now: string; grade?: Record<string, Grade>; all: boolean; onTap: (day: string) => void }) {
  const days = eachDay(`${month}-01`, addDays(`${nextMonth(month)}-01`, -1));
  const lead = (new Date(`${days[0]}T00:00:00Z`).getUTCDay() + 6) % 7;
  return (
    <div className="cal tab-in" data-dir={dir} role="group" aria-label={cap(monthName(month))}>
      {['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((d) => (
        <span key={d} className="cal-dow" aria-hidden>
          {d}
        </span>
      ))}
      {days.map((d, i) => {
        const g = grade?.[d];
        const edge = d === start ? 'salida' : d === end ? 'vuelta' : '';
        const inside = !!start && !!end && d > start && d < end;
        return (
          <button
            key={d}
            type="button"
            className={['cal-day', g !== undefined && `g${g}`, edge && 'edge', inside && 'in', d === now && 'now'].filter(Boolean).join(' ')}
            style={i ? undefined : { gridColumnStart: lead + 1 }}
            disabled={!all && d < now}
            aria-pressed={!!edge || inside}
            aria-label={[dayLong(d), edge, g !== undefined && WORD[g]].filter(Boolean).join(', ')}
            onClick={() => onTap(d)}
          >
            {+d.slice(8)}
            <small aria-hidden>{g === undefined ? '' : MARK[g]}</small>
          </button>
        );
      })}
    </div>
  );
}

function Weeks({ data: { weeks, covers, source }, nights, people, start, show, onPick }: { data: MonthPrices; nights: number; people: string; start?: string; show: (n: number) => string; onPick: (day: string) => void }) {
  const known = weeks.filter((w) => w.mean).sort((a, b) => a.mean! - b.mean!);
  if (known.length < 2) return null;
  const [low, high] = [known[0]!, known[known.length - 1]!];
  const differ = high.mean! > low.mean! * 1.05;
  return (
    <section className="cal-weeks" aria-label="Semanas">
      <h3>Por semanas</h3>
      <div className="rows cards">
        {weeks.filter((w) => w.mean).map((w) => {
          const day = w.day ?? w.from;
          const tag = !differ ? '' : w === low ? 'La más barata' : w === high ? 'La más cara' : '';
          const each = w.day ? 'De media' : 'La semana';
          return (
            <button key={w.from} type="button" className="row week" aria-pressed={!!start && start >= w.from && start <= w.to} onClick={() => onPick(day)}>
              <span className="what">
                <b>
                  {dayShort(w.from)} – {dayShort(w.to)}
                </b>
                <small>{w.day ? `Mejor salir el ${weekday(day).toLowerCase()} ${+day.slice(8)}` : 'Cualquier día'}</small>
              </span>
              <span className="price-tag">
                <b>{show(w.mean!)}</b>
                <small className={!tag ? undefined : w === low ? 'cheap' : 'dear'}>{tag || each}</small>
              </span>
            </button>
          );
        })}
      </div>
      <p className="muted small" style={{ marginTop: 10 }}>
        {covers === 'dormir' ? 'Precio' : 'Precio medio de salir esa semana'} {people}, {nightsText(nights)}, contando {COVERS[covers]}. Son precios orientativos de {source}: al tocar un día busco el suyo y te digo el total.
      </p>
    </section>
  );
}
