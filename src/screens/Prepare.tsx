import { ArrowUpRight, CalendarDays, Check, ChevronRight, CircleAlert, Luggage, RefreshCw, TrainFront, UtensilsCrossed, FileCheck } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { chooseFlight, chooseStay, markBooked, missingData, planTrip, progressOf, searchKey, stayNote } from '../lib/autoplan';
import { money, summarize } from '../lib/budget';
import { dayShort, daysBetween, eachDay, localISO, today } from '../lib/dates';
import { get, ofTrip, put, useLive } from '../lib/db';
import type { Flight, Item, Kind, Leg, Stay, Step, StepId, Trip } from '../lib/types';
import { KindIcon, toast } from '../ui/base';

/* Preparar: se apunta lo que se quiere hacer y la app busca vuelo, alojamiento y sitios, y rellena el plan. */

const hm = (min: number) => `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
const seenAt = (at: number) => {
  const d = new Date(at);
  const day = localISO(d);
  return `${day === today() ? 'hoy' : `el ${dayShort(day)}`} a las ${d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}`;
};
const cost = (o: { price: number; rate: number }) => o.price * o.rate;

const STEPS: [StepId, Kind | null, string][] = [
  ['vuelo', 'vuelo', 'Vuelo'], ['alojamiento', 'alojamiento', 'Alojamiento'], ['sitios', 'actividad', 'Qué ver'], ['maleta', null, 'Maleta'],
];

export function PrepareTab({ trip, onEditTrip }: { trip: Trip; onEditTrip: () => void }) {
  const live = useLive(async () => ({ s: await get('searches', trip.id), run: progressOf(trip.id) }), ['searches'], [trip.id]);
  const items = useLive(() => ofTrip('items', trip.id), ['items'], [trip.id]);
  const expenses = useLive(() => ofTrip('expenses', trip.id), ['expenses'], [trip.id]);
  const box = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(trip.wishes ?? '');
  if (!live || !items || !expenses) return null;
  const { s, run } = live;
  const over = !!trip.start && (trip.end ?? trip.start) < today();
  const missing = missingData(trip);

  const save = async () => {
    const cur = await get('trips', trip.id);
    if (cur && (cur.wishes ?? '') !== text.trim()) await put('trips', { ...cur, wishes: text.trim() || undefined });
  };
  const start = () => void save().then(() => planTrip(trip.id));
  const stale = !!s && !run && s.key !== searchKey({ ...trip, wishes: text });
  const steps = run ?? s?.steps;

  return (
    <>
      <section>
        <div className="section-head">
          <h2>Apuntes</h2>
        </div>
        <textarea
          ref={box}
          aria-label="Qué quieres hacer en el viaje"
          rows={4}
          value={text}
          placeholder={'Lo que quieras hacer, una cosa por línea:\nVer el Coliseo\nCenar en Trastevere'}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void save()}
        />
        {missing.length > 0 && !over && (
          <button type="button" className="hint" style={{ marginTop: 10 }} onClick={onEditTrip}>
            <CalendarDays size={19} />
            <span>Para buscarlo todo {missing.length > 1 ? 'faltan' : trip.start ? 'falta' : 'faltan'} {missing.join(' y ')}</span>
            <ChevronRight size={18} />
          </button>
        )}
        {!over && (
          <button type="button" className={`btn wide${s && !stale ? '' : ' primary'}`} style={{ marginTop: 10 }} disabled={!!run} onClick={start}>
            {s && !run && <RefreshCw size={17} />}
            {run ? 'Buscando…' : s ? 'Buscar otra vez' : 'Buscar todo'}
          </button>
        )}
        {!steps && (
          <p className="muted small" style={{ marginTop: 10 }}>
            {over ? 'Este viaje ya ha terminado.' : 'Busca vuelo y alojamiento dentro de tu presupuesto, elige qué ver, lo reparte por días y te hace la maleta.'}
          </p>
        )}
        {stale && <p className="muted small" style={{ marginTop: 10 }}>Has cambiado el viaje o los apuntes: busca otra vez para poner el plan al día.</p>}
      </section>

      {run && steps && (
        <section className="section rows" role="status" aria-label="Búsqueda en marcha">
          {STEPS.map(([id, kind, label]) => (
            <StepRow key={id} kind={kind} label={label} step={steps[id]} />
          ))}
        </section>
      )}

      {s && !run && (
        <>
          <Totals trip={trip} items={items} expenses={expenses} />
          <Part trip={trip} kind="vuelo" title="Vuelo" step={s.steps.vuelo} items={items} view="vuelos">
            <Options
              list={s.flights}
              chosen={s.flight}
              row={(f, on) => <FlightRow key={f.id} f={f} trip={trip} main={on} onPick={on ? undefined : () => pick(chooseFlight(trip.id, f.id))} />}
              book={(f) => <Book link={f.link} where="Kiwi.com" onBooked={() => void markBooked(trip.id, 'vuelo')} />}
            />
          </Part>
          <Part trip={trip} kind="alojamiento" title="Alojamiento" step={s.steps.alojamiento} items={items} view="alojamiento">
            <Options
              list={s.stays}
              chosen={s.stay}
              row={(h, on) => <StayRow key={h.id} h={h} trip={trip} main={on} onPick={on ? undefined : () => pick(chooseStay(trip.id, h.id))} />}
              book={(h) => <Book link={h.link} where={`${h.seller} en trivago`} onBooked={() => void markBooked(trip.id, 'alojamiento')} />}
            />
          </Part>
          <section className="section">
            <div className="section-head">
              <h2>Lo demás</h2>
            </div>
            <div className="rows cards">
              <Go href={`#/viaje/${trip.id}/plan`} icon={<KindIcon kind="actividad" />} title="Qué ver" text={s.steps.sitios.text} bad={s.steps.sitios.state !== 'hecho'} />
              <Go href={`#/viaje/${trip.id}/maleta`} icon={<span className="kind" data-kind="otro"><Luggage size={18} /></span>} title="Maleta" text={s.steps.maleta.text} bad={s.steps.maleta.state !== 'hecho'} />
              <Go href={`#/buscar?viaje=${trip.id}&ver=comida`} icon={<span className="kind" data-kind="comida"><UtensilsCrossed size={18} /></span>} title="Comer" text="Sitios de tu nivel cerca" />
              <Go href={`#/buscar?viaje=${trip.id}&ver=transporte`} icon={<span className="kind" data-kind="transporte"><TrainFront size={18} /></span>} title="Moverse" text="Del aeropuerto al centro, tren, coche" />
              <Go href={`#/buscar?viaje=${trip.id}&ver=util`} icon={<span className="kind" data-kind="otro"><FileCheck size={18} /></span>} title="Trámites" text="Visados, vacunas, seguro y datos" />
            </div>
          </section>
          <p className="muted small" style={{ marginTop: 16 }}>
            Precios de Kiwi.com y trivago vistos {seenAt(s.at)}. Cambian a menudo: confírmalos antes de pagar. Bitácora no reserva ni cobra. Las horas de las visitas son orientativas.
          </p>
        </>
      )}
    </>
  );
}
const pick = (p: Promise<void>) => void p.then(() => toast('Cambiado en tu plan'), () => toast('No se pudo cambiar'));

function StepRow({ kind, label, step }: { kind: Kind | null; label: string; step: Step }) {
  return (
    <div className="row">
      {kind ? <KindIcon kind={kind} /> : <span className="kind" data-kind="otro"><Luggage size={18} /></span>}
      <span className="what">
        <b>{label}</b>
        <small>{step.text}</small>
      </span>
      {step.state === 'busca' ? <span className="doing"><i /></span> : step.state === 'hecho' ? <Check size={19} aria-label="Hecho" /> : <CircleAlert size={19} aria-label="Con avisos" />}
    </div>
  );
}
function Go({ href, icon, title, text, bad }: { href: string; icon: ReactNode; title: string; text: string; bad?: boolean }) {
  return (
    <a className="row" href={href}>
      {icon}
      <span className="what">
        <b>{title}</b>
        <small className={bad ? 'warned' : undefined}>{text}</small>
      </span>
      <ChevronRight size={18} />
    </a>
  );
}

function Totals({ trip, items, expenses }: { trip: Trip; items: Item[]; expenses: Parameters<typeof summarize>[2] }) {
  const sum = summarize(trip, items, expenses);
  const of = (k: Kind) => sum.lines.filter((l) => l.kind === k).reduce((n, l) => n + l.spent + l.ideas, 0);
  const fixed = of('vuelo') + of('alojamiento');
  if (!fixed) return null;
  const left = trip.budget === undefined ? undefined : trip.budget - sum.spent - sum.ideas;
  const days = Math.max(eachDay(trip.start, trip.end).length, 1);
  const m = (n: number) => money(n, trip.currency, 0);
  return (
    <section className="section card">
      <div className="money-hero" style={{ margin: 0 }}>
        <span className="muted small">Vuelo y alojamiento</span>
        <strong className="num">{m(fixed)}</strong>
      </div>
      {left !== undefined && (
        <>
          <div className={`meter${left < 0 ? ' bad' : ''}`}>
            <i style={{ width: `${Math.min(100, ((trip.budget! - left) / trip.budget!) * 100)}%` }} />
          </div>
          <p>
            {left < 0
              ? `Te pasas ${m(-left)} de tu presupuesto de ${m(trip.budget!)}.`
              : `De ${m(trip.budget!)} te quedan ${m(left)} para comer, moverte y actividades: ${m(left / days / trip.travellers)} al día${trip.travellers > 1 ? ' por persona' : ''}.`}
          </p>
        </>
      )}
    </section>
  );
}

/** Un apartado del resultado. Si lo del plan ya se reservó o se cambió a mano, deja de ofrecer opciones. */
function Part({ trip, kind, title, step, items, view, children }: { trip: Trip; kind: Kind; title: string; step: Step; items: Item[]; view: string; children: ReactNode }) {
  const here = items.filter((i) => i.kind === kind);
  const own = here.find((i) => !i.auto);
  const offers = here.some((i) => i.auto);
  return (
    <section className="section" aria-label={title}>
      <div className="section-head">
        <h2>{title}</h2>
        {own && !offers && <span className={`tag${own.status === 'reservado' ? ' good' : ''}`}>{own.status === 'reservado' ? 'Reservado' : 'En tu plan'}</span>}
      </div>
      {offers && (step.state === 'fallo' ? <p className="muted small" style={{ marginBottom: 10 }}>{step.text}. Esto es de la búsqueda anterior.</p> : step.state === 'falta' && <p className="warned small" style={{ marginBottom: 10 }}>Es de lo más barato que hay, pero cuesta más de lo previsto para dormir.</p>)}
      {offers ? children : own ? (
        <a className="hint" href={`#/viaje/${trip.id}/plan`}>
          <KindIcon kind={kind} />
          <span>{own.title}</span>
          <ChevronRight size={18} />
        </a>
      ) : (
        <>
          <p className="muted" style={{ marginBottom: 10 }}>{step.text}.</p>
          <a className="btn sm" href={`#/buscar?viaje=${trip.id}&ver=${view}`}>
            Buscar en otras webs
          </a>
        </>
      )}
    </section>
  );
}

function Options<T extends { id: string }>({ list, chosen, row, book }: { list: T[]; chosen?: string; row: (o: T, on: boolean) => ReactNode; book: (o: T) => ReactNode }) {
  const main = list.find((o) => o.id === chosen);
  const rest = list.filter((o) => o !== main);
  return (
    <>
      {main && (
        <div className="offer">
          {row(main, true)}
          {book(main)}
        </div>
      )}
      {rest.length > 0 && (
        <details className="sources more">
          <summary>
            Cambiar por otra opción ({rest.length})
          </summary>
          <div className="rows cards">{rest.map((o) => row(o, false))}</div>
        </details>
      )}
    </>
  );
}
function Book({ link, where, onBooked }: { link: string; where: string; onBooked: () => void }) {
  return (
    <div className="row-btns">
      <a className="btn primary sm" href={link} target="_blank" rel="noopener noreferrer" aria-label={`Ver y reservar en ${where}`}>
        Ver y reservar <ArrowUpRight size={16} />
      </a>
      <button type="button" className="btn sm" onClick={onBooked}>
        Ya lo he reservado
      </button>
    </div>
  );
}

const legText = (l: Leg) => {
  const late = daysBetween(l.dep.slice(0, 10), l.arr.slice(0, 10));
  return `${l.from} ${l.dep.slice(11)} → ${l.to} ${l.arr.slice(11)}${late ? ` (+${late})` : ''}`;
};
const legMore = (l: Leg) => `${dayShort(l.dep.slice(0, 10))} · ${hm(l.minutes)} · ${l.stops ? `${l.stops} ${l.stops === 1 ? 'escala' : 'escalas'}` : 'directo'}`;

function Pickable({ onPick, children }: { onPick?: () => void; children: ReactNode }) {
  return onPick ? (
    <button type="button" className="row option" onClick={onPick}>
      {children}
    </button>
  ) : (
    <div className="option">{children}</div>
  );
}
function FlightRow({ f, trip, main, onPick }: { f: Flight; trip: Trip; main: boolean; onPick?: () => void }) {
  const names = [...new Set([f.out.airlines, f.back?.airlines])].filter(Boolean).join(' y ');
  return (
    <Pickable onPick={onPick}>
      <span className="what">
        <b>{names}</b>
        {[f.out, f.back].filter((l): l is Leg => !!l).map((l, i) => (
          <small key={i}>
            <span className="num">{legText(l)}</span>
            <br />
            {legMore(l)}
          </small>
        ))}
        {main && <small>{f.bags.hold ? 'Con maleta facturada' : f.bags.cabin ? 'Con maleta de cabina' : 'Solo bolso pequeño incluido'}</small>}
      </span>
      <Price o={f} trip={trip} more={trip.travellers > 1 ? `para ${trip.travellers}` : f.back ? 'ida y vuelta' : ''} />
    </Pickable>
  );
}
function StayRow({ h, trip, main, onPick }: { h: Stay; trip: Trip; main: boolean; onPick?: () => void }) {
  const n = daysBetween(h.from, h.to);
  const [lost, setLost] = useState(false);
  return (
    <Pickable onPick={onPick}>
      <span className="shot-small">{h.thumb && !lost ? <img src={h.thumb} alt="" loading="lazy" onError={() => setLost(true)} /> : <KindIcon kind="alojamiento" />}</span>
      <span className="what">
        <b>{h.name}</b>
        <small>{main ? stayNote(h) : [h.score > 0 && `${h.score.toLocaleString('es')}/10`, h.stars > 0 && `${h.stars}★`].filter(Boolean).join(' · ')}</small>
        <small>A {h.km < 10 ? h.km.toLocaleString('es', { maximumFractionDigits: 1 }) : Math.round(h.km)} km del centro</small>
      </span>
      <Price o={h} trip={trip} more={`${money(cost(h) / n, trip.currency, 0)} la noche`} />
    </Pickable>
  );
}
const Price = ({ o, trip, more }: { o: { price: number; rate: number }; trip: Trip; more: string }) => (
  <span className="price-tag">
    <b className="num">{money(cost(o), trip.currency, 0)}</b>
    <small>{more}</small>
  </span>
);
