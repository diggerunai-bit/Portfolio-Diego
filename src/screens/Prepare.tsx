import { ArrowUpRight, Bus, CalendarDays, Car, Check, ChevronRight, CircleAlert, FileCheck, Luggage, Mountain, Plane, Play, Plus, RefreshCw, Sparkles, Ticket, TrainFront, UtensilsCrossed } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { addHike, addTour, addWild, arrivals, bedCost, chooseFlight, chooseRide, chooseStay, goCap, goPart, hopsCost, hopText, isSeeking, leftText, markBooked, missingData, planTrip, progressOf, roomFor, searchKey, seekHikes, startPoint, stayNote, within, type Arrival } from '../lib/autoplan';
import { money, summarize } from '../lib/budget';
import { dayShort, daysBetween, eachDay, localISO, today } from '../lib/dates';
import { get, ofTrip, put, useLive, useSettings } from '../lib/db';
import { cityOf, drivingRoute, rome2rio, sharedRide, tiktokQuery, tiktokUrl, youtubeQuery, youtubeUrl } from '../lib/links';
import { hikeText, hikeTitle } from '../lib/outdoors';
import { otherDates, worthMoving } from '../lib/calendar';
import { bookHotel } from '../lib/hotels';
import { earlyStarts } from '../lib/prices';
import { TIP, tourCost } from '../lib/tours';
import type { Flight, Hike, Hop, Item, Kind, Leg, Ride, Search, Sight, Stay, Step, StepId, Tour, Trip, Way } from '../lib/types';
import { reloadVideos } from '../lib/videos';
import { Fold, go, KindIcon, Pic, Seg, toast, useGrow } from '../ui/base';
import { NONE_NEAR, OtherButton } from '../ui/Dates';
import { draft } from './Agents';

/* Preparar: se apunta lo que se quiere hacer y la app busca cómo llegar, dónde dormir y qué ver, y rellena el plan. */

const hm = (min: number) => min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
const seenAt = (at: number) => {
  const d = new Date(at);
  const day = localISO(d);
  return `${day === today() ? 'hoy' : `el ${dayShort(day)}`} a las ${d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}`;
};
const cost = (o: { price: number; rate: number }) => o.price * o.rate;

const STEPS: [StepId, Kind | null, string][] = [
  ['vuelo', 'vuelo', 'Cómo llegar'], ['alojamiento', 'alojamiento', 'Alojamiento'], ['sitios', 'actividad', 'Qué ver'], ['maleta', null, 'Maleta'],
];

/** Preferencias que cambian lo que se busca. Se usan aquí y al crear el viaje. */
export function Wants({ value, onChange }: { value: Pick<Trip, 'by' | 'outdoors'>; onChange: (v: Pick<Trip, 'by' | 'outdoors'>) => void }) {
  return (
    <>
      <div className="field">
        <span className="field-label">Cómo ir</span>
        <Seg<Way | 'igual'>
          label="Cómo ir"
          value={value.by ?? 'igual'}
          options={[{ id: 'igual', label: 'Da igual' }, { id: 'avion', label: 'Avión' }, { id: 'tren', label: 'Tren' }, { id: 'bus', label: 'Bus' }, { id: 'coche', label: 'Coche' }]}
          onChange={(v) => onChange({ by: v === 'igual' ? undefined : v })}
        />
      </div>
      <div className="field">
        <span className="field-label">Qué planes</span>
        <Seg<'no' | 'algo' | 'mucho'>
          label="Qué planes"
          value={value.outdoors ?? 'no'}
          options={[{ id: 'no', label: 'Ciudad' }, { id: 'algo', label: 'Mezcla' }, { id: 'mucho', label: 'Naturaleza' }]}
          onChange={(v) => onChange({ outdoors: v === 'no' ? undefined : v })}
        />
      </div>
    </>
  );
}

export function PrepareTab({ trip, onEditTrip }: { trip: Trip; onEditTrip: () => void }) {
  const live = useLive(async () => ({ s: await get('searches', trip.id), run: progressOf(trip.id), seeking: isSeeking(trip.id) }), ['searches'], [trip.id]);
  const items = useLive(() => ofTrip('items', trip.id), ['items'], [trip.id]);
  const expenses = useLive(() => ofTrip('expenses', trip.id), ['expenses'], [trip.id]);
  const settings = useSettings();
  const [text, setText] = useState(trip.wishes ?? '');
  const box = useGrow(text);
  // Los apuntes también se cambian al editar el viaje: si aquí no hay nada a medias, se ponen al día.
  const known = useRef(trip.wishes ?? '');
  useEffect(() => {
    const now = trip.wishes ?? '';
    if (now === known.current) return;
    if (text.trim() === known.current) setText(now);
    known.current = now;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip.wishes]);
  const dry = !!live?.s?.dry && !live.run;
  const seek = () => void seekHikes(trip.id).then((ok) => ok && toast('Ya tengo las rutas de montaña'));
  // Las rutas que no llegaron se siguen buscando al terminar y cada vez que se vuelve aquí.
  useEffect(() => {
    if (dry) seek();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dry, trip.id]);
  if (!live || !items || !expenses) return null;
  const { s, run, seeking } = live;
  const over = !!trip.start && (trip.end ?? trip.start) < today();
  const missing = missingData(trip, !!settings?.base);

  const save = async () => {
    const cur = await get('trips', trip.id);
    if (cur && (cur.wishes ?? '') !== text.trim()) await put('trips', { ...cur, wishes: text.trim() || undefined });
  };
  const start = () => void save().then(() => planTrip(trip.id));
  const stale = !!s && !run && s.key !== searchKey({ ...trip, wishes: text });
  const steps = run ?? s?.steps;
  const beds = roomFor(trip, items, expenses, 'dormir');
  const bed = s?.stays.find((h) => h.id === s.stay);
  // Buscando lo más barato, se explica por qué la elegida no es la de precio más bajo.
  const lowerBed = bed && bed === s?.stays[0] && trip.level === 'barato' ? s.stays.filter((h) => cost(h) < cost(bed) - 0.5).sort((a, b) => cost(a) - cost(b))[0] : undefined;

  const form = (
    <div className="form">
      <label className="field">
        <span className="field-label">Apuntes</span>
        <textarea
          ref={box}
          aria-label="Qué quieres hacer en el viaje"
          rows={3}
          value={text}
          placeholder={'Lo que quieras hacer, una cosa por línea:\nVer el Coliseo\nCenar en Trastevere'}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void save()}
        />
      </label>
      <Wants value={trip} onChange={(v) => void get('trips', trip.id).then((cur) => cur && put('trips', { ...cur, ...v }))} />
    </div>
  );
  const button = (
    <button type="button" className="btn wide primary" style={{ marginTop: 16 }} onClick={start}>
      {s && <RefreshCw size={17} />}
      {s ? 'Buscar otra vez' : 'Buscar todo'}
    </button>
  );
  const notes = text.split('\n').filter((l) => l.trim()).length;
  const brief = [
    trip.by ? WAYS[trip.by].label : 'Como sea', { no: 'Ciudad', algo: 'Ciudad y naturaleza', mucho: 'Naturaleza' }[trip.outdoors ?? 'no'], notes > 0 && (notes === 1 ? '1 apunte' : `${notes} apuntes`),
  ].filter(Boolean).join(' · ');
  return (
    <>
      {missing.length > 0 && !over && !run && (
        <button type="button" className="hint" style={{ marginBottom: 16 }} onClick={onEditTrip}>
          <CalendarDays size={19} />
          <span>Para buscarlo todo {missing.length > 1 ? 'faltan' : trip.start ? 'falta' : 'faltan'} {missing.join(' y ')}</span>
          <ChevronRight size={18} />
        </button>
      )}
      {!run && !s && (
        <>
          {!over && (
            <p className="muted" style={{ marginBottom: 18 }}>
              Compara avión, tren, autobús y coche, busca dónde dormir dentro de tu presupuesto, elige qué ver, lo reparte por días y te hace la maleta.
            </p>
          )}
          {form}
          {over ? <p className="muted small" style={{ marginTop: 14 }}>Este viaje ya ha terminado.</p> : button}
        </>
      )}
      {!run && s && (
        <>
          {/* Con la búsqueda hecha, primero el resultado. Lo que se pidió queda plegado, a un toque. */}
          <Fold
            className="card"
            title={
              <>
                Lo que busco <small>{brief}</small>
              </>
            }
          >
            {form}
          </Fold>
          {!over && !stale && (
            <div className="bar-row" style={{ margin: '14px 0 0' }}>
              <span className="muted small">Vistos {seenAt(s.at)}</span>
              <button type="button" className="btn sm" onClick={start}>
                <RefreshCw size={16} /> Buscar otra vez
              </button>
            </div>
          )}
          {stale && !over && (
            <>
              <p className="muted small" style={{ marginTop: 14 }}>Has cambiado el viaje o los apuntes: busca otra vez para poner el plan al día.</p>
              {button}
            </>
          )}
        </>
      )}

      {run && steps && (
        <section className="searching" role="status" aria-label="Búsqueda en marcha">
          <h2>Buscando tu viaje</h2>
          <p className="muted small">Puedes seguir usando la app: esto continúa solo.</p>
          <div className="rows cards">
          {STEPS.map(([id, kind, label]) => (
            <StepRow key={id} kind={kind} label={label} step={steps[id]} />
          ))}
          </div>
        </section>
      )}

      {s && !run && (
        <div className="results">
          <Totals trip={trip} items={items} expenses={expenses} />
          {trip.level === 'barato' && !stale && <Nearby trip={trip} s={s} items={items} />}
          <Part trip={trip} kind="vuelo" match={(i) => i.kind === 'vuelo' || !!i.leg || (i.kind === 'transporte' && !i.hop && i.date === trip.start)} title="Cómo llegar" step={s.steps.vuelo} items={items} view="vuelos" dear={s.way || !s.flights.length && !s.rides?.length ? undefined : onEditTrip}>
            <Going trip={trip} s={s} room={roomFor(trip, items, expenses, 'llegar')} />
          </Part>
          <Part trip={trip} kind="alojamiento" match={(i) => i.kind === 'alojamiento'} title="Alojamiento" step={s.steps.alojamiento} items={items} view="alojamiento" dear={s.stay || !s.stays.length ? undefined : onEditTrip}>
            <Options
              list={s.stays}
              chosen={s.stay}
              row={(h, on) => <StayRow key={h.id} h={h} trip={trip} main={on} over={overBy(bedCost(h), beds)} onPick={on ? undefined : () => pick(chooseStay(trip.id, h.id))} />}
              book={(h) => {
                const booked = () => void markBooked(trip.id, 'alojamiento');
                return h.book ? <BookHotel key={h.id} h={h} trip={trip} onBooked={booked} /> : <Book link={h.link} where={`${h.seller} en trivago`} onBooked={booked} />;
              }}
            />
            {lowerBed && (
              <p className="muted small" style={{ marginTop: 10 }}>
                Hay una cama por {money(cost(lowerBed), trip.currency, 0)}, pero está a {Math.round(lowerBed.km)} km y lo que ahorras se va en transporte. Está en «Cambiar por otra opción».
              </p>
            )}
          </Part>
          {trip.level === 'barato' && trip.start && <Doing trip={trip} tours={s.tours} items={items} room={roomFor(trip, items, expenses, 'hacer')} onSearch={start} />}
          <Videos trip={trip} s={s} connected={!!settings?.youtubeKey} />
          {trip.outdoors && s.wild && <Outdoors trip={trip} hikes={s.hikes ?? []} wild={s.wild.slice(0, 8)} items={items} wait={s.dry ? (seeking ? 'busca' : 'falta') : undefined} onSeek={seek} />}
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
            Precios de Kiwi.com, lastminute.com y trivago. Cambian a menudo: confírmalos antes de pagar. Bitácora no reserva ni cobra. Las horas de las visitas son orientativas.
          </p>
        </div>
      )}
    </>
  );
}
/** Lo que se pasa del tope, cuando el tope no se puede pasar. */
const overBy = (price: number, room: number | undefined) => (within(price, room) ? undefined : price - Math.max(0, room!));
const pick = (p: Promise<void>) => void p.then(() => toast('Cambiado en tu plan'), () => toast('No se pudo cambiar'));

function StepRow({ kind, label, step }: { kind: Kind | null; label: string; step: Step }) {
  return (
    <div className="row">
      {kind ? <KindIcon kind={kind} /> : <span className="kind" data-kind="otro"><Luggage size={18} /></span>}
      <span className="what">
        <b>{label}</b>
        <small>{step.text}</small>
      </span>
      {step.state === 'busca' ? <span className="doing"><i /></span> : step.state === 'hecho' ? <Check size={19} className="pop-in good" aria-label="Hecho" /> : <CircleAlert size={19} className="pop-in warned" aria-label="Con avisos" />}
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
  const rides = items.filter((i) => i.leg || i.hop).reduce((n, i) => n + (i.price ?? 0) * (i.rate ?? 1), 0);
  // Arriba, la misma cifra que se vio al elegir las fechas. Las actividades van en su línea para que no parezca que ha subido.
  const doing = of('actividad');
  const fixed = of('vuelo') + of('alojamiento') + rides;
  if (!fixed && !doing) return null;
  const left = trip.budget ? trip.budget - sum.spent - sum.ideas : undefined;
  const days = Math.max(eachDay(trip.start, trip.end).length, 1);
  const m = (n: number) => money(n, trip.currency, 0);
  return (
    <section className="section card">
      <div className="money-hero" style={{ margin: 0 }}>
        <span className="muted small">{fixed ? 'Llegar y dormir' : 'Actividades'}</span>
        <strong className="num">{m(fixed || doing)}</strong>
      </div>
      {!!fixed && !!doing && <p>Con las actividades del plan, si las haces todas, {m(fixed + doing)}.</p>}
      {left !== undefined && (
        <>
          <div className={`meter${left < 0 ? ' bad' : ''}`}>
            <i style={{ width: `${Math.min(100, ((trip.budget! - left) / trip.budget!) * 100)}%` }} />
          </div>
          <p>
            {left < 0
              ? `Te pasas ${m(-left)} de tu presupuesto de ${m(trip.budget!)}.`
              : `De ${m(trip.budget!)} te quedan ${m(left)} para comer${doing ? ' y moverte' : ', moverte y actividades'}: ${m(left / days / trip.travellers)} al día${trip.travellers > 1 ? ' por persona' : ''}.`}
          </p>
        </>
      )}
    </section>
  );
}

/** Si el mismo viaje sale bastante más barato unos días antes o después. Solo si aún no hay nada comprado ni apuntado para un día. */
function Nearby({ trip, s, items }: { trip: Trip; s: Search; items: Item[] }) {
  const total = items.filter((i) => i.auto && (i.kind === 'vuelo' || i.kind === 'alojamiento' || i.leg || i.hop)).reduce((n, i) => n + (i.price ?? 0) * (i.rate ?? 1), 0);
  const free = !!s.way && !!s.stay && !!trip.start && trip.start > today() && !items.some((i) => !i.auto && i.date);
  const [looking, setLooking] = useState(false);
  useEffect(() => {
    // Con precios de hace días la comparación engañaría.
    if (!free || s.other !== undefined || Date.now() - s.at > 3600000) return;
    let live = true;
    setLooking(true);
    otherDates(trip, total)
      .then(async (x) => {
        const cur = await get('searches', trip.id);
        if (x !== undefined && cur?.at === s.at) await put('searches', { ...cur, other: x && { start: x.start, end: x.end, total: x.total } });
      })
      .catch(() => undefined)
      .finally(() => live && setLooking(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [free, s.at, s.other === undefined]);
  if (!free) return null;
  const { other } = s;
  if (other === undefined) return looking ? <p className="muted small" style={{ marginTop: 10 }}>Mirando si unos días antes o después sale más barato…</p> : null;
  if (!other || !worthMoving(total, other.total)) return <p className="muted small" style={{ marginTop: 10 }}>{NONE_NEAR}</p>;
  const move = async () => {
    const cur = await get('trips', trip.id);
    if (!cur) return;
    await put('trips', { ...cur, start: other.start, end: other.end });
    void planTrip(trip.id);
  };
  return <OtherButton other={other} save={total - other.total} currency={trip.currency} onUse={() => void move()} />;
}

/** Un apartado del resultado. Si lo del plan ya se reservó o se cambió a mano, deja de ofrecer opciones. */
function Part({ trip, kind, match, title, step, items, view, dear, children }: { trip: Trip; kind: Kind; match: (i: Item) => boolean; title: string; step: Step; items: Item[]; view: string; /** Hay opciones, pero ninguna cabe en el tope: se enseñan para poder decidir. */ dear?: () => void; children: ReactNode }) {
  const here = items.filter(match);
  const own = here.find((i) => !i.auto);
  const offers = here.some((i) => i.auto);
  return (
    <section className="section part" aria-label={title}>
      <div className="section-head">
        <h2>{title}</h2>
        {own && !offers && <span className={`tag${own.status === 'reservado' ? ' good' : ''}`}>{own.status === 'reservado' ? 'Reservado' : 'En tu plan'}</span>}
      </div>
      {offers && (step.state === 'fallo' ? <p className="muted small" style={{ marginBottom: 10 }}>{step.text}. Esto es de la búsqueda anterior.</p> : step.state === 'falta' && (
        <p className="warned small" style={{ marginBottom: 10 }}>
          {kind === 'alojamiento' && trip.level !== 'barato' ? 'Es de lo más barato que hay, pero cuesta más de lo previsto para dormir.' : `${step.text}.`}
        </p>
      ))}
      {offers ? children : own ? (
        <a className="hint" href={`#/viaje/${trip.id}/plan`}>
          <KindIcon kind={own.kind} />
          <span>{own.title}</span>
          <ChevronRight size={18} />
        </a>
      ) : dear ? (
        <>
          <p className="warned" style={{ marginBottom: 10 }}>{step.text}.</p>
          <div className="row-btns" style={{ marginBottom: 10 }}>
            <button type="button" className="btn sm" onClick={dear}>
              Cambiar el tope o las fechas
            </button>
          </div>
          {children}
        </>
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

const WAYS: Record<Way, { label: string; Icon: typeof Plane }> = {
  avion: { label: 'Avión', Icon: Plane }, tren: { label: 'Tren', Icon: TrainFront }, bus: { label: 'Autobús', Icon: Bus }, coche: { label: 'Coche', Icon: Car },
};
const changes = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : 'directo');

/** Compara las formas de llegar y enseña el detalle de la elegida. */
function Going({ trip, s, room }: { trip: Trip; s: Search; /** Lo que queda del tope para llegar. */ room?: number }) {
  const from = useLive(() => startPoint(trip), ['settings', 'trips'], [trip.id]);
  const rides = s.rides ?? [];
  // Las búsquedas antiguas no guardaban la forma. Sin ninguna, es que nada cabe en el tope: se enseña lo que hay.
  const picked = s.way ?? (s.flight ? 'avion' : undefined);
  const way = picked ?? (s.flights.length ? 'avion' : rides[0]?.mode ?? 'avion');
  const flight = s.flights.find((f) => f.id === s.flight);
  const ride = rides.find((r) => r.id === s.ride);
  // Cada fila enseña la opción elegida de esa forma o, si no se ha elegido, la mejor.
  const ways = arrivals(flight ? [flight] : s.flights, ride ? [ride, ...rides] : rides);
  const same = rides.filter((r) => r.mode === way);
  const lower = flight && flight === s.flights[0] && trip.level === 'barato' ? s.flights.filter((f) => cost(f) < cost(flight) - 0.5).sort((a, b) => cost(a) - cost(b))[0] : undefined;
  const cheap = trip.level === 'barato';
  const cap = cheap ? undefined : goCap(trip);
  const over = ways.filter((a) => cap && a.cost > cap * 1.02).length;
  const people = trip.travellers > 1 ? `para ${trip.travellers}` : 'ida y vuelta';
  // Buscando lo más barato, se explica por qué lo elegido no es lo de precio más bajo.
  const chosen = ways.find((a) => a.way === way);
  const less = cheap && picked && chosen
    ? ways.filter((a) => a.cost < chosen.cost && (a.way === 'coche' || ((a.flight ?? a.ride)!.out.left ?? 0) > 15)).sort((a, b) => a.cost - b.cost)[0]
    : undefined;
  return (
    <>
      {cap && ways.length > 0 && (
        <p className="muted small" style={{ marginBottom: 10 }}>
          Tu presupuesto deja unos {money(cap, trip.currency, 0)} para ir y volver.{over === ways.length ? ' Todo lo que hay se pasa.' : ''}
        </p>
      )}
      {ways.length > 1 && (
        <div className="ways" role="radiogroup" aria-label="Formas de llegar">
          {ways.map((a) => (
            <WayRow key={a.way} a={a} on={a.way === picked} trip={trip} cap={cap} over={overBy(a.cost, room)} onPick={() => pick(a.flight ? chooseFlight(trip.id, a.flight.id) : chooseRide(trip.id, a.ride!.id))} />
          ))}
        </div>
      )}
      {way === 'avion' && flight && lower && (
        <p className="muted small" style={{ margin: '10px 0' }}>
          {lower.apart && !hopsCost(lower)
            ? `Comprando la ida y la vuelta por separado serían ${money(cost(lower), trip.currency, 0)}: poco ahorro para dos compras.`
            : `Hay un billete de ${money(cost(lower), trip.currency, 0)}, pero con lo que cuesta ir a sus aeropuertos saldría por más.`}{' '}
          Está en «Cambiar por otra opción».
        </p>
      )}
      {less && (
        <p className="muted small" style={{ margin: '10px 0' }}>
          {less.way === 'coche'
            ? `En coche saldría por unos ${money(less.cost, trip.currency, 0)}, si tienes uno. No cuento peajes ni aparcamiento.`
            : `${WAYS[less.way].label} cuesta menos, pero te deja a ${(less.flight ?? less.ride)!.out.left} km y desde allí también se paga por llegar.`}
        </p>
      )}
      {way === 'avion' ? (
        <Options
          list={s.flights}
          chosen={s.flight}
          row={(f, on) => <FlightRow key={f.id} f={f} trip={trip} main={on} over={overBy(cost(f) + hopsCost(f), room)} onPick={on ? undefined : () => pick(chooseFlight(trip.id, f.id))} />}
          book={(f) => {
            const booked = () => void markBooked(trip.id, 'llegar');
            return f.apart ? <BookApart f={f} trip={trip} onBooked={booked} /> : <Book link={f.link} where={f.seller ?? 'Kiwi.com'} onBooked={booked} />;
          }}
        />
      ) : (
        <Options
          list={same}
          chosen={s.ride}
          row={(r, on) => <RideRow key={r.id} r={r} trip={trip} people={people} main={on} over={overBy(r.price + hopsCost(r), room)} onPick={on ? undefined : () => pick(chooseRide(trip.id, r.id))} />}
          book={(r) => {
            const car = r.mode === 'coche';
            const where = r.site ? new URL(r.site).hostname.replace(/^www\./, '') : 'Rome2Rio';
            return (
              <>
                <Book
                  link={car ? drivingRoute(from ?? { name: r.out.from }, trip) : (r.site ?? rome2rio(from?.name ?? r.out.from, trip.destination))}
                  where={car ? 'Google Maps' : where}
                  label={car ? 'Ver la ruta' : `Ver en ${where}`}
                  done={car ? 'Voy en coche' : undefined}
                  onBooked={() => void markBooked(trip.id, 'llegar')}
                />
                {r.mode !== 'tren' && (
                  <a className="link small" href={sharedRide(from?.name ?? r.out.from, trip)} target="_blank" rel="noopener noreferrer">
                    Coche compartido en BlaBlaCar
                  </a>
                )}
              </>
            );
          }}
        />
      )}
      {way === 'avion' && s.flights.length > 0 && (
        <a className="hint" href={`#/buscar?viaje=${trip.id}&ver=vuelos`} style={{ marginTop: 10 }}>
          <Plane size={19} />
          <span>Comparar también en Google Flights, Skyscanner y Kayak</span>
          <ChevronRight size={18} />
        </a>
      )}
      {rides.length > 0 && (
        <p className="muted small" style={{ marginTop: 10 }}>
          Sales de {from?.name ?? 'tu ciudad'} (
          <a className="link" href="#/ajustes/viajes">
            cambiar
          </a>
          ). Los precios de tren, autobús y coche son estimados con medias de España. Horarios de{' '}
          <a className="link" href="https://transitous.org/sources/" target="_blank" rel="noopener noreferrer">
            Transitous
          </a>
          ; puede faltar alguna compañía.
        </p>
      )}
    </>
  );
}
function WayRow({ a, on, trip, cap, over, onPick }: { a: Arrival; on: boolean; trip: Trip; cap?: number; over?: number; onPick: () => void }) {
  const extra = over ?? (cap && a.cost > cap * 1.02 ? a.cost - cap : 0);
  const { label, Icon } = WAYS[a.way];
  const o = a.flight ?? a.ride!;
  const stops = Math.max(o.out.stops, o.back?.stops ?? 0);
  return (
    <button type="button" role="radio" aria-checked={on} className="way" disabled={!!over && !on} onClick={() => !on && onPick()}>
      <Icon size={20} />
      <span className="what">
        <b>{label}</b>
        <small>
          {hm(o.out.minutes)}
          {a.way === 'avion' && ' de vuelo'}
          {a.way === 'coche' ? ` · ${a.ride!.km.toLocaleString('es')} km` : ` · ${changes(stops, a.way === 'avion' ? 'escala' : 'cambio', a.way === 'avion' ? 'escalas' : 'cambios')}`}
          {(o.out.left ?? 0) > 15 && ` · te deja a ${o.out.left} km`}
          {!!hopsCost(o) && ` · con ${money(hopsCost(o), trip.currency, 0)} de traslados`}
        </small>
      </span>
      <span className="price-tag">
        <b className="num">
          {a.ride && '≈ '}
          {money(a.cost, trip.currency, 0)}
        </b>
        {extra > 0 ? <small className="warned">{money(extra, trip.currency, 0)} de más</small> : a.ride && <small>estimado</small>}
      </span>
    </button>
  );
}
function RideRow({ r, trip, people, main, over, onPick }: { r: Ride; trip: Trip; people: string; main: boolean; over?: number; onPick?: () => void }) {
  const m = (n: number) => money(n, trip.currency, 0);
  return (
    <Pickable onPick={over ? undefined : onPick}>
      <span className="what">
        <b>{r.mode === 'coche' ? `En coche, ${r.km.toLocaleString('es')} km` : [...new Set([r.out.airlines, r.back?.airlines])].filter(Boolean).join(' y ')}</b>
        {[r.out, r.back].filter((l): l is Leg => !!l).map((l, i) => {
          const late = daysBetween(l.dep.slice(0, 10), l.arr.slice(0, 10));
          return (
            <small key={i}>
              <span className="num">
                {dayShort(l.dep.slice(0, 10))} · {l.dep.slice(11)} → {l.arr.slice(11)}
                {late ? ` (+${late})` : ''}
              </span>
              <br />
              {l.from} → {l.to}
              <br />
              {hm(l.minutes)}
              {r.mode === 'coche' ? ' con descansos' : ` · ${changes(l.stops, 'cambio', 'cambios')}`}
            </small>
          );
        })}
        {main && !hopsCost(r) && leftText(trip, r.out) && <small className="warned">{leftText(trip, r.out)}.</small>}
        {main && r.reference && <small className="warned">Horario de otra semana: aún no hay datos del día de tu viaje.</small>}
        {main && (
          <small>
            Entre {m(r.low)} y {m(r.high)}, estimado{r.mode === 'coche' ? ' en gasolina, sin peajes' : ''}
          </small>
        )}
        <Extras o={r} trip={trip} over={main ? undefined : over} />
      </span>
      <span className="price-tag">
        <b className="num">≈ {m(r.price)}</b>
        <small>{r.back || trip.travellers > 1 ? people : ''}</small>
      </span>
    </Pickable>
  );
}

function Outdoors({ trip, hikes, wild, items, wait, onSeek }: { trip: Trip; hikes: Hike[]; wild: Sight[]; items: Item[]; wait?: 'busca' | 'falta'; onSeek: () => void }) {
  const [all, setAll] = useState(false);
  const ofHike = (h: Hike) => items.find((i) => i.title === hikeTitle(h));
  const ofWild = (p: Sight) => items.find((i) => i.link === p.url || i.title === p.title);
  // Plegado se ve lo que ya está en el plan y un par de ideas más.
  const some = <T,>(list: T[], of: (x: T) => Item | undefined) => (all ? list : list.filter((x, n) => of(x)?.date || n < 3));
  const [h, w] = [some(hikes, ofHike), some(wild, ofWild)];
  const rest = hikes.length + wild.length - h.length - w.length;
  return (
    <section className="section" aria-label="Aire libre">
      <div className="section-head">
        <h2>Rutas y naturaleza</h2>
      </div>
      {wait === 'busca' && (
        <p className="muted small" role="status" style={{ marginBottom: 10 }}>
          El servidor de rutas de montaña está lleno. Sigo intentándolo: cuando conteste, las pongo en tu plan.
        </p>
      )}
      {wait === 'falta' && (
        <button type="button" className="hint" style={{ marginBottom: 10 }} onClick={onSeek}>
          <RefreshCw size={18} />
          <span>El servidor de rutas sigue lleno. Volver a intentarlo</span>
        </button>
      )}
      <div className="rows cards">
        {h.map((x) => (
          <OutRow key={x.id} title={x.title} text={hikeText(x)} url={x.url} item={ofHike(x)} onAdd={() => addHike(trip.id, x.id)} />
        ))}
        {w.map((x) => (
          <OutRow key={x.title} title={x.title} text={x.description || 'Paraje natural'} url={x.url} thumb={x.thumb} item={ofWild(x)} onAdd={() => addWild(trip.id, x.title)} />
        ))}
      </div>
      {(rest > 0 || all) && (
        <button type="button" className="link more" onClick={() => setAll(!all)}>
          {all ? 'Ver menos' : `Ver más ideas (${rest})`}
        </button>
      )}
      <a className="hint" href={`#/buscar?viaje=${trip.id}&ver=aire`} style={{ marginTop: 10 }}>
        <Mountain size={19} />
        <span>{hikes.length ? 'Más rutas en Wikiloc y otras webs' : 'Buscar rutas en Wikiloc y otras webs'}</span>
        <ChevronRight size={18} />
      </a>
      {hikes.length > 0 && (
        <p className="muted small" style={{ marginTop: 10 }}>
          Rutas señalizadas de OpenStreetMap. El desnivel, el tiempo y la dificultad son orientativos: mira la previsión y el estado del camino antes de salir. Las difíciles no se añaden solas.
        </p>
      )}
    </section>
  );
}
/** Con lo más barato posible, algo que hacer cada día: free tours y actividades de poco precio. */
function Doing({ trip, tours, items, room, onSearch }: { trip: Trip; tours?: Tour[]; items: Item[]; /** Lo que queda del tope para actividades. */ room?: number; onSearch: () => void }) {
  const [all, setAll] = useState(false);
  const of = (t: Tour) => items.find((i) => i.title === t.title);
  const when = (t: Tour) => `${of(t)?.date ?? '9'}${of(t)?.time ?? ''}`;
  const list = [...(tours ?? [])].sort((a, b) => when(a).localeCompare(when(b)));
  const inPlan = list.filter(of).length;
  const some = all ? list : list.slice(0, Math.max(inPlan, 2) + (inPlan ? 1 : 0));
  const m = (n: number) => money(n, trip.currency, 0);
  // Las que ya están en el plan gastan de lo que queda.
  const left = room === undefined ? undefined : room - items.filter((i) => i.kind === 'actividad' && i.auto && i.status === 'idea').reduce((n, i) => n + (i.price ?? 0) * (i.rate ?? 1), 0);
  const cost = (t: Tour) => (t.free ? `la voluntad, ≈ ${m(TIP * t.rate)}` : `${m((of(t)?.price ?? t.price! * t.rate * trip.travellers) / trip.travellers)}`) + (trip.travellers > 1 ? ' por persona' : '');
  return (
    <section className="section" aria-label="Actividades">
      <div className="section-head">
        <h2>Actividades</h2>
      </div>
      {!tours ? (
        <button type="button" className="hint" onClick={onSearch}>
          <Ticket size={19} />
          <span>Buscar al menos una actividad para cada día, gratis o barata</span>
          <ChevronRight size={18} />
        </button>
      ) : (
        <>
          {!tours.length && <p className="muted" style={{ marginBottom: 10 }}>GuruWalk no tiene actividades baratas aquí para esas fechas.{items.some((i) => i.kind === 'actividad' && i.date) && ' En tu plan tienes sitios que ver.'}</p>}
          <div className="rows cards">
            {some.map((t) => {
              const i = of(t);
              return (
                <OutRow
                  key={t.id}
                  title={t.title}
                  text={[`${t.rating.toLocaleString('es', { maximumFractionDigits: 1 })}/5 (${t.reviews.toLocaleString('es')})`, t.minutes > 0 && hm(t.minutes), cost(t), !i && !within(tourCost(t, trip.travellers), left) && 'se pasa de tu tope'].filter(Boolean).join(' · ')}
                  url={i?.link ?? t.url}
                  thumb={t.thumb}
                  icon={<Ticket size={20} />}
                  item={i}
                  onAdd={!i && !within(tourCost(t, trip.travellers), left) ? undefined : () => addTour(trip.id, t.id)}
                />
              );
            })}
          </div>
          {(list.length > some.length || all) && (
            <button type="button" className="link more" onClick={() => setAll(!all)}>
              {all ? 'Ver menos' : `Ver más actividades (${list.length - some.length})`}
            </button>
          )}
          <a className="hint" href={`#/buscar?viaje=${trip.id}&ver=planes`} style={{ marginTop: 10 }}>
            <Ticket size={19} />
            <span>Más actividades en Civitatis y otras webs</span>
            <ChevronRight size={18} />
          </a>
          {tours.length > 0 && (
            <p className="muted small" style={{ marginTop: 10 }}>
              Actividades de GuruWalk: toca una para reservarla. En los free tours pagas la voluntad; cuento {m(TIP * tours[0]!.rate)} por persona, más o menos lo habitual.
            </p>
          )}
        </>
      )}
    </section>
  );
}
/** Qué enseñan los vídeos con más visitas. Los datos de YouTube se enseñan tal cual, como piden sus normas. */
function Videos({ trip, s, connected }: { trip: Trip; s: Search; connected: boolean }) {
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const list = s.videos ?? [];
  const place = cityOf(trip.destination);
  const load = () => {
    setBusy(true);
    void reloadVideos(trip.id, trip.destination).finally(() => setBusy(false));
  };
  return (
    <section className="section" aria-label="Vídeos">
      <div className="section-head">
        <h2>Vídeos con más visitas</h2>
      </div>
      {list.length > 0 && (
        <>
          <p className="muted small" style={{ marginBottom: 10 }}>De YouTube, sobre {place}</p>
          <div className="rows cards">
            {(all ? list : list.slice(0, 4)).map((v) => (
              <a key={v.id} className="row video" href={`https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`} target="_blank" rel="noopener noreferrer">
                <span className="still"><Pic src={v.thumb} loading="lazy" other={<Play size={20} />} /></span>
                <span className="what">
                  <b>{v.title}</b>
                  <small>
                    {v.views.toLocaleString('es')} visualizaciones · {v.channel} · {v.year}
                  </small>
                </span>
              </a>
            ))}
          </div>
          {list.length > 4 && (
            <button type="button" className="link more" onClick={() => setAll(!all)}>
              {all ? 'Ver menos' : `Ver más vídeos (${list.length - 4})`}
            </button>
          )}
        </>
      )}
      {connected && s.videos && !list.length && <p className="muted" style={{ marginBottom: 10 }}>YouTube no tiene vídeos de {place}.</p>}
      {connected && s.videoError && <p className="warned small" style={{ marginBottom: 10 }}>{s.videoError}.</p>}
      <div className="hints" style={{ margin: list.length ? '10px 0 0' : 0 }}>
        {connected && !s.videos && (
          <button type="button" className="hint" disabled={busy} onClick={load}>
            <RefreshCw size={18} />
            <span>{busy ? 'Buscando vídeos…' : 'Ver aquí los vídeos de YouTube'}</span>
          </button>
        )}
        <a className="hint" href={youtubeUrl(youtubeQuery(trip.destination))} target="_blank" rel="noopener noreferrer">
          <Play size={19} />
          <span>YouTube: los más vistos de {place}</span>
          <ArrowUpRight size={18} />
        </a>
        <a className="hint" href={tiktokUrl(tiktokQuery(trip.destination))} target="_blank" rel="noopener noreferrer">
          <Play size={19} />
          <span>TikTok: qué hacer en {place}</span>
          <ArrowUpRight size={18} />
        </a>
        <button
          type="button"
          className="hint"
          onClick={() => {
            draft.text = `Busca vídeos de TikTok y YouTube con muchas visitas sobre qué hacer en ${place}. Dime qué sitios y planes recomiendan más, con el enlace a cada vídeo y sus visitas si las encuentras. No te inventes ningún vídeo.`;
            go(`/asistentes/actividades?viaje=${trip.id}`);
          }}
        >
          <Sparkles size={19} />
          <span>Que Claude mire qué recomiendan esos vídeos</span>
          <ChevronRight size={18} />
        </button>
      </div>
      <p className="muted small" style={{ marginTop: 10 }}>
        Si ves algo que te guste, escríbelo arriba, en Apuntes, y busca otra vez: lo meto en tu plan.
        {!connected && (
          <>
            {' '}
            Para ver los de YouTube aquí dentro,{' '}
            <a className="link" href="#/ajustes/youtube">
              conéctalo en Ajustes
            </a>
            .
          </>
        )}
      </p>
    </section>
  );
}
function OutRow({ title, text, url, thumb, item, icon = <Mountain size={20} />, onAdd }: { title: string; text: string; url: string; thumb?: string; item?: Item; icon?: ReactNode; /** Sin ella no se puede añadir. */ onAdd?: () => Promise<unknown> }) {
  return (
    <div className="row out">
      <span className="shot-small out-pic"><Pic src={thumb} loading="lazy" other={icon} /></span>
      <a className="what" href={url} target="_blank" rel="noopener noreferrer">
        <b>{title}</b>
        <small>{text}</small>
        {item && <small>En tu plan{item.date ? `, ${dayShort(item.date)}${item.time ? ` a las ${item.time}` : ''}` : ', sin día'}</small>}
      </a>
      {item ? (
        <span className="icon-btn">
          <Check size={19} role="img" aria-label="En tu plan" />
        </span>
      ) : onAdd && (
        <button type="button" className="icon-btn" aria-label={`Añadir ${title} al plan`} onClick={() => void onAdd().then(() => toast('Añadido al plan, sin día'))}>
          <Plus size={20} />
        </button>
      )}
    </div>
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
        <Fold className="more" title={`${main ? 'Cambiar por otra opción' : 'Ver lo que he encontrado'} (${rest.length})`}>
          <div className="rows cards">{rest.map((o) => row(o, false))}</div>
        </Fold>
      )}
    </>
  );
}
function Book({ link, where, label = 'Ver y reservar', done = 'Ya lo he reservado', onBooked }: { link: string; where: string; label?: string; done?: string; onBooked: () => void }) {
  return (
    <div className="row-btns">
      <a className="btn primary sm" href={link} target="_blank" rel="noopener noreferrer" aria-label={label.includes(where) ? label : `${label} en ${where}`}>
        {label} <ArrowUpRight size={16} />
      </a>
      <button type="button" className="btn sm" onClick={onBooked}>
        {done}
      </button>
    </div>
  );
}

/** Dos billetes sueltos: dos compras. */
function BookApart({ f, trip, onBooked }: { f: Flight; trip: Trip; onBooked: () => void }) {
  const b = f.apart!;
  return (
    <>
      <div className="row-btns">
        <a className="btn primary sm" href={f.link} target="_blank" rel="noopener noreferrer" aria-label={`Comprar la ida en ${b.first}`}>
          Comprar la ida <ArrowUpRight size={16} />
        </a>
        <a className="btn primary sm" href={b.link} target="_blank" rel="noopener noreferrer" aria-label={`Comprar la vuelta en ${b.seller}`}>
          Comprar la vuelta <ArrowUpRight size={16} />
        </a>
        <button type="button" className="btn sm" onClick={onBooked}>
          Ya los he comprado
        </button>
      </div>
      <p className="muted small" style={{ marginTop: 8 }}>
        Son dos compras{trip.travellers > 1 ? ' para todos' : ''}: mira que las dos sigan a este precio antes de pagar la primera. Si te cancelan una, la otra no se devuelve.
      </p>
    </>
  );
}
/**
 * lastminute.com no da enlaces a un hotel: hay que pedirle que prepare la reserva. Va en dos toques porque el iPhone no deja abrir
 * una página si se ha tardado en tenerla lista.
 */
function BookHotel({ h, trip, onBooked }: { h: Stay; trip: Trip; onBooked: () => void }) {
  const [at, set] = useState<{ busy?: boolean; url?: string; price?: number; error?: string }>({});
  const ask = () => {
    set({ busy: true });
    bookHotel(h).then(set, (e: unknown) => set({ error: e instanceof Error ? e.message : 'No se ha podido preparar' }));
  };
  const now = at.price !== undefined && Math.abs(at.price - h.price) > 0.5 ? at.price : undefined;
  return (
    <>
      <div className="row-btns">
        {at.url ? (
          <a className="btn primary sm" href={at.url} target="_blank" rel="noopener noreferrer">
            Reservar en lastminute.com <ArrowUpRight size={16} />
          </a>
        ) : (
          <button type="button" className="btn primary sm" disabled={at.busy} onClick={ask}>
            {at.busy ? 'Preparando la reserva…' : 'Preparar la reserva'}
          </button>
        )}
        <button type="button" className="btn sm" onClick={onBooked}>
          Ya lo he reservado
        </button>
      </div>
      <p className={at.error || now ? 'warned small' : 'muted small'} style={{ marginTop: 8 }} role="status">
        {at.error
          ? `${at.error}.`
          : now
            ? `Ojo: ahora cuesta ${money(now * h.rate, trip.currency)}.`
            : at.url
              ? 'Lista, al mismo precio. Se abre la página de pago con todo puesto.'
              : 'Es de lastminute.com. Al prepararla compruebo que sigue libre y a qué precio. No se paga nada todavía.'}
      </p>
    </>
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
/** Los traslados largos que pide lo barato, y si con ellos se pasa del tope. */
function Extras({ o, trip, over }: { o: { hops?: Hop[] }; trip: Trip; over?: number }) {
  return (
    <>
      {!!hopsCost(o) && <small>{hopText(o)}. Traslados: unos {money(hopsCost(o), trip.currency, 0)} más.</small>}
      {over !== undefined && <OverCap over={over} trip={trip} />}
    </>
  );
}
const OverCap = ({ over, trip }: { over: number; trip: Trip }) => <small className="warned">Se pasa {money(over, trip.currency, 0)} de tu tope.</small>;
function FlightRow({ f, trip, main, over, onPick }: { f: Flight; trip: Trip; main: boolean; over?: number; onPick?: () => void }) {
  const names = [...new Set([f.out.airlines, f.back?.airlines])].filter(Boolean).join(' y ');
  return (
    <Pickable onPick={over ? undefined : onPick}>
      <span className="what">
        <b>{names}</b>
        {[f.out, f.back].filter((l): l is Leg => !!l).map((l, i) => (
          <small key={i}>
            <span className="num">{legText(l)}</span>
            <br />
            {legMore(l)}
          </small>
        ))}
        {earlyStarts(f).map((t) => <small key={t} className="warned">{t}</small>)}
        {f.apart
          ? <small>Dos billetes sueltos: ida {money(goPart(f) * f.rate, trip.currency, 0)} en {f.apart.first} y vuelta {money(f.apart.price * f.apart.rate, trip.currency, 0)} en {f.apart.seller}</small>
          : !main && f.seller && <small>En {f.seller}</small>}
        {main && <small>{f.bags.hold ? 'Con maleta facturada' : f.bags.cabin ? 'Con maleta de cabina' : 'Solo bolso pequeño incluido'}</small>}
        <Extras o={f} trip={trip} over={main ? undefined : over} />
      </span>
      <Price o={f} trip={trip} more={trip.travellers > 1 ? `para ${trip.travellers}` : f.back ? 'ida y vuelta' : ''} />
    </Pickable>
  );
}
function StayRow({ h, trip, main, over, onPick }: { h: Stay; trip: Trip; main: boolean; over?: number; onPick?: () => void }) {
  const n = daysBetween(h.from, h.to);
  return (
    <Pickable onPick={over ? undefined : onPick}>
      <span className="shot-small"><Pic src={h.thumb} loading="lazy" other={<KindIcon kind="alojamiento" />} /></span>
      <span className="what">
        <b>{h.name}</b>
        <small>{main ? stayNote(h) : [h.score > 0 && `${h.score.toLocaleString('es')}/10`, h.stars > 0 && `${h.stars}★`].filter(Boolean).join(' · ')}</small>
        {main && h.room && <small>{h.room}</small>}
        {h.rooms && <small>{h.rooms === 1 ? '1 habitación' : `${h.rooms} habitaciones`} para {trip.travellers}</small>}
        <small>A {h.km < 10 ? h.km.toLocaleString('es', { maximumFractionDigits: 1 }) : Math.round(h.km)} km {h.near || h.extra ? `de ${trip.destination.split(',')[0]}${h.near ? `, cerca del aeropuerto ${h.near}` : ''}` : 'del centro'}</small>
        {h.extra && <small className="warned">Ir y venir cada día: unos {money(h.extra, trip.currency, 0)} más.</small>}
        {!main && over !== undefined && <OverCap over={over} trip={trip} />}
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
