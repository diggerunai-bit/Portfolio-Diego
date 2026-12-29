import {
  ArrowLeft, ArrowRight, BedDouble, CalendarDays, CalendarPlus, ChevronRight, Compass, FileText, Image as ImageIcon, Images, ListChecks, Map as MapIcon,
  ListTodo, MapPin, MoreHorizontal, NotebookPen, MessageCircle, Pencil, Plane, Plus, Share2, Trash2, Users, Wallet,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LEVEL_LABEL, missingNights, money, summarize } from '../lib/budget';
import { countdown, dayLong, dayShort, eachDay, phase, rangeLabel, today } from '../lib/dates';
import { deleteTrip, get, ofTrip, put, useLive, useSettings } from '../lib/db';
import { toICS } from '../lib/ics';
import { setCover, shareFile } from '../lib/media';
import type { Item, Trip } from '../lib/types';
import { Confirm, Cover, Empty, go, KindIcon, Sheet, toast } from '../ui/base';
import { GuideTab } from './Guide';
import { ItemSheet } from './ItemSheet';
import { DocsTab, NotesTab, PackingTab } from './Lists';
import { MapTab } from './MapTab';
import { MoneyTab } from './Money';
import { PhotosTab } from './Photos';
import { PrepareTab } from './Prepare';
import { TripSheet } from './Trips';

const TABS = [
  ['plan', 'Plan', CalendarDays], ['preparar', 'Preparar', ListTodo], ['gastos', 'Gastos', Wallet], ['fotos', 'Fotos', Images], ['mapa', 'Mapa', MapIcon], ['guia', 'Guía', Compass],
  ['maleta', 'Maleta', ListChecks], ['notas', 'Notas', NotebookPen], ['documentos', 'Documentos', FileText],
] as const;
type Tab = (typeof TABS)[number][0];

export function TripScreen({ id, tab: raw }: { id: string; tab?: string }) {
  const trip = useLive(async () => (await get('trips', id)) ?? null, ['trips'], [id]);
  const [sheet, setSheet] = useState<'menu' | 'edit' | 'delete'>();
  if (trip === undefined) return null;
  if (trip === null)
    return (
      <main className="screen">
        <Empty emoji="🧭" title="Este viaje ya no existe">
          <a className="btn" href="#/">
            Volver a mis viajes
          </a>
        </Empty>
      </main>
    );
  const tab: Tab = TABS.find(([t]) => t === raw)?.[0] ?? 'plan';
  const edit = () => setSheet('edit');
  return (
    <main key={trip.id}>
      <Header trip={trip} onMenu={() => setSheet('menu')} onEdit={edit} />
      <TabBar id={trip.id} tab={tab} />
      <div className="tab-body">
        {tab === 'plan' && <PlanTab trip={trip} onEditTrip={edit} />}
        {tab === 'preparar' && <PrepareTab trip={trip} onEditTrip={edit} />}
        {tab === 'gastos' && <MoneyTab trip={trip} onEditTrip={edit} />}
        {tab === 'fotos' && <PhotosTab trip={trip} />}
        {tab === 'mapa' && <MapTab trip={trip} />}
        {tab === 'guia' && <GuideTab trip={trip} />}
        {tab === 'maleta' && <PackingTab trip={trip} />}
        {tab === 'notas' && <NotesTab trip={trip} />}
        {tab === 'documentos' && <DocsTab trip={trip} />}
      </div>
      {tab === 'plan' && (
        <a className="ask" href={`#/asistentes?viaje=${trip.id}`} aria-label="Preguntar a un asistente sobre este viaje">
          <MessageCircle size={23} />
        </a>
      )}
      {sheet === 'menu' && <Menu trip={trip} onClose={() => setSheet(undefined)} open={setSheet} />}
      {sheet === 'edit' && <TripSheet trip={trip} onClose={() => setSheet(undefined)} />}
      {sheet === 'delete' && (
        <Confirm
          title="¿Eliminar este viaje?"
          text={`Se borrarán «${trip.title}» y todo lo que contiene: plan, gastos, fotos, vídeos y documentos. No se puede deshacer.`}
          action="Eliminar viaje"
          onClose={() => setSheet(undefined)}
          onYes={() => {
            go('/', true);
            void deleteTrip(trip.id).then(() => toast('Viaje eliminado'));
          }}
        />
      )}
    </main>
  );
}

function TabBar({ id, tab }: { id: string; tab: Tab }) {
  const ref = useRef<HTMLElement>(null);
  const first = useRef(true);
  // Se mira antes de cambiar: el apartado nuevo llega vacío, la página se encoge un instante y la posición ya no es la buena.
  const before = scrollY;
  useEffect(() => {
    const nav = ref.current!;
    const cur = nav.querySelector<HTMLElement>('[aria-current]');
    if (cur) nav.scrollTo({ left: cur.offsetLeft - nav.clientWidth / 2 + cur.offsetWidth / 2, behavior: 'smooth' });
    // Al cambiar de apartado se empieza por arriba, sin volver a enseñar la portada si ya se había pasado.
    if (first.current) first.current = false;
    else {
      const top = (nav.nextElementSibling as HTMLElement).offsetTop - nav.offsetHeight;
      if (before > top) scrollTo(0, top);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);
  return (
    <nav className="trip-tabs" ref={ref} aria-label="Apartados del viaje">
      {TABS.map(([t, label, Icon]) => (
        <a
          key={t}
          href={`#/viaje/${id}/${t}`}
          aria-current={t === tab ? 'page' : undefined}
          onClick={(e) => {
            // Cambiar de apartado no debe llenar el historial: «atrás» vuelve a la lista de viajes.
            e.preventDefault();
            go(`/viaje/${id}/${t}`, true);
          }}
        >
          <Icon size={17} aria-hidden /> {label}
        </a>
      ))}
    </nav>
  );
}

function Header({ trip, onMenu, onEdit }: { trip: Trip; onMenu: () => void; onEdit: () => void }) {
  const style = useSettings()?.style;
  const sum = useLive(async () => summarize(trip, await ofTrip('items', trip.id), await ofTrip('expenses', trip.id)), ['items', 'expenses', 'trips'], [trip]);
  const bar = (
    <div className="trip-bar">
      <a className="icon-btn" href="#/" aria-label="Volver a viajes">
        <ArrowLeft size={21} />
      </a>
      <button type="button" className="icon-btn" onClick={onMenu} aria-label="Opciones del viaje">
        <MoreHorizontal size={21} />
      </button>
    </div>
  );
  const credit = trip.cover && trip.coverCredit && (
    <a className="credit" href={trip.coverCredit} target="_blank" rel="noopener noreferrer">
      Foto: Wikipedia
    </a>
  );
  const left = sum?.left;
  const budget = left === undefined ? 'Sin límite' : `${money(Math.abs(left), trip.currency, 0)}`;
  const budgetLabel = left === undefined ? 'Presupuesto' : left < 0 ? 'De más' : 'Te quedan';

  if (style === 'salidas')
    return (
      <header className="trip-head">
        {bar}
        <div className="route">
          <span>{trip.origin ?? '---'}</span>
          <ArrowRight size={30} aria-hidden />
          <span>{trip.airport ?? '---'}</span>
        </div>
        <div className="trip-title">
          <h1>{trip.title}</h1>
          {trip.destination !== trip.title && <p className="muted">{trip.destination}</p>}
        </div>
        <div className="board">
          <button type="button" onClick={onEdit}>
            <small>Fechas</small>
            <b>{trip.start ? (trip.end && trip.end !== trip.start ? `${dayShort(trip.start)}–${dayShort(trip.end)}` : dayShort(trip.start)) : '--'}</b>
          </button>
          <div>
            <small>Estado</small>
            <b>{countdown(trip.start, trip.end)}</b>
          </div>
          <button type="button" onClick={onEdit}>
            <small>{budgetLabel}</small>
            <b>{budget}</b>
          </button>
        </div>
      </header>
    );

  if (style === 'pagina')
    return (
      <header className="trip-head">
        {bar}
        <div className="pic">
          <Cover trip={trip} />
          {credit}
        </div>
        <span className="trip-emoji" aria-hidden>
          {trip.emoji}
        </span>
        <div className="trip-title">
          <h1>{trip.title}</h1>
        </div>
        <div className="props">
          <Prop icon={<CalendarDays size={16} />} name="Fechas" onClick={onEdit}>
            {rangeLabel(trip.start, trip.end)} {trip.start && <span className="tag" style={{ marginLeft: 4 }}>{countdown(trip.start, trip.end)}</span>}
          </Prop>
          <Prop icon={<MapPin size={16} />} name="Destino" onClick={onEdit}>
            {trip.destination}
          </Prop>
          <Prop icon={<Wallet size={16} />} name={budgetLabel} onClick={onEdit}>
            <span className="num">{budget}</span>
          </Prop>
          <Prop icon={<Users size={16} />} name="Viajeros" onClick={onEdit}>
            {trip.travellers} <span className="tag" style={{ marginLeft: 4 }}>{LEVEL_LABEL[trip.level]}</span>
          </Prop>
        </div>
      </header>
    );

  return (
    <>
      <header className="trip-head">
        {bar}
        <div className="pic">
          <Cover trip={trip} />
          {credit}
        </div>
        <div className="trip-title">
          <h1>{trip.title}</h1>
          <p>{[trip.destination !== trip.title && trip.destination, rangeLabel(trip.start, trip.end)].filter(Boolean).join(' · ')}</p>
        </div>
      </header>
      <div className="stats">
        <div>
          <b>{countdown(trip.start, trip.end)}</b>
          <small>{trip.travellers === 1 ? '1 viajero' : `${trip.travellers} viajeros`}</small>
        </div>
        <button type="button" onClick={onEdit}>
          <b>{budget}</b>
          <small>{budgetLabel}</small>
        </button>
        <button type="button" onClick={onEdit}>
          <b>{LEVEL_LABEL[trip.level]}</b>
          <small>Nivel</small>
        </button>
      </div>
    </>
  );
}
function Prop({ icon, name, onClick, children }: { icon: ReactNode; name: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick}>
      <span className="k">
        {icon} {name}
      </span>
      <span>{children}</span>
    </button>
  );
}

function planText(trip: Trip, items: Item[]): string {
  const out = [`${trip.emoji} ${trip.title}`, rangeLabel(trip.start, trip.end), ''];
  const sorted = [...items].sort(byTime);
  for (const d of [...new Set(sorted.map((i) => i.date))].sort((a, b) => (a ?? '9').localeCompare(b ?? '9'))) {
    out.push(d ? dayLong(d) : 'Sin fecha');
    for (const i of sorted.filter((x) => x.date === d)) out.push(`- ${i.time ? `${i.time} ` : ''}${i.title}${i.place ? ` (${i.place})` : ''}`);
    out.push('');
  }
  return out.join('\n').trim();
}

function Menu({ trip, onClose, open }: { trip: Trip; onClose: () => void; open: (s: 'edit' | 'delete') => void }) {
  const safeName = trip.title.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'viaje';
  return (
    <Sheet title={trip.title} onClose={onClose}>
      <div className="menu">
        <button type="button" onClick={() => open('edit')}>
          <Pencil size={20} /> Editar viaje
        </button>
        <label>
          <ImageIcon size={20} /> Cambiar portada
          <input
            type="file"
            accept="image/*"
            className="sr"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void setCover(trip, f).then(() => toast('Portada cambiada'), () => toast('No se pudo leer esa imagen'));
              onClose();
            }}
          />
        </label>
        <button
          type="button"
          onClick={() => {
            void ofTrip('items', trip.id).then((items) => shareFile(new Blob([toICS(trip, items)], { type: 'text/calendar' }), `${safeName}.ics`));
            onClose();
          }}
        >
          <CalendarPlus size={20} /> Pasar al calendario
        </button>
        <button
          type="button"
          onClick={() => {
            void ofTrip('items', trip.id).then(async (items) => {
              const text = planText(trip, items);
              if (navigator.share) await navigator.share({ title: trip.title, text }).catch(() => undefined);
              else await navigator.clipboard.writeText(text).then(() => toast('Plan copiado'), () => toast('No se pudo copiar'));
            });
            onClose();
          }}
        >
          <Share2 size={20} /> Compartir el plan
        </button>
        <button type="button" className="bad" onClick={() => open('delete')}>
          <Trash2 size={20} /> Eliminar viaje
        </button>
      </div>
    </Sheet>
  );
}

/* ---------- Plan ---------- */

const byTime = (a: Item, b: Item) => (a.time ?? '99').localeCompare(b.time ?? '99') || a.createdAt - b.createdAt;

function PlanItem({ item, trip, onOpen }: { item: Item; trip: Trip; onOpen: () => void }) {
  const board = useSettings()?.style === 'salidas';
  // El lugar solo se añade si dice algo que no esté ya en el nombre.
  const place = item.place && !item.title.includes(item.place) ? item.place.replace(`${item.title}, `, '') : undefined;
  const until = item.endTime && !board && `hasta ${item.endTime}`;
  // Las estaciones tienen nombres largos: la hora de llegada va antes para que no se corte.
  const more = [item.leg && until, (item.kind === 'vuelo' || item.leg) && item.from && item.to && item.title !== `${item.from} → ${item.to}` && `${item.from} → ${item.to}`, place, !item.leg && until]
    .filter(Boolean)
    .join(' · ');
  return (
    <button type="button" className="item" onClick={onOpen}>
      {board ? <span className="lead">{item.time ?? '--:--'}</span> : <KindIcon kind={item.kind} />}
      <span className="what">
        <b>{item.title}</b>
        {(more || (!board && item.time)) && (
          <small>
            {!board && item.time && <span className="num">{item.time}</span>}
            {!board && item.time && more && ' · '}
            {more}
          </small>
        )}
      </span>
      <span className="end">
        {item.price !== undefined && item.price > 0 && <span className="num">{money(item.price * (item.rate ?? 1), trip.currency)}</span>}
        <span className={`tag${item.status === 'reservado' ? ' good' : ''}`}>{item.status === 'reservado' ? 'Reservado' : 'Idea'}</span>
      </span>
    </button>
  );
}

function PlanTab({ trip, onEditTrip }: { trip: Trip; onEditTrip: () => void }) {
  const items = useLive(() => ofTrip('items', trip.id), ['items'], [trip.id]);
  const search = useLive(async () => (await get('searches', trip.id)) ?? null, ['searches'], [trip.id]);
  const [sheet, setSheet] = useState<{ item?: Item; preset?: Partial<Item> }>();
  const now = today();
  const scrolled = useRef(false);
  useEffect(() => {
    if (!items || scrolled.current) return;
    scrolled.current = true;
    if (phase(trip.start, trip.end) === 'encurso' && now !== trip.start)
      document.getElementById(`dia-${now}`)?.scrollIntoView({ block: 'start' });
  }, [items, trip, now]);
  if (!items) return null;

  const inRange = eachDay(trip.start, trip.end);
  const days = [...new Set([...inRange, ...items.map((i) => i.date).filter((d): d is string => !!d)])].sort();
  const loose = items.filter((i) => !i.date).sort(byTime);
  const missing = phase(trip.start, trip.end) === 'pasado' ? 0 : missingNights(trip, items);
  const noFlight = trip.start && phase(trip.start, trip.end) === 'futuro' && !items.some((i) => i.kind === 'vuelo' || i.kind === 'transporte');

  return (
    <>
      <div className="hints">
        {search === null && !trip.demo && phase(trip.start, trip.end) === 'futuro' && (
          <a className="hint" href={`#/viaje/${trip.id}/preparar`}>
            <ListTodo size={19} />
            <span>Buscar cómo llegar, dónde dormir y qué ver</span>
            <ChevronRight size={18} />
          </a>
        )}
        {!trip.start && (
          <button type="button" className="hint" onClick={onEditTrip}>
            <CalendarDays size={19} />
            <span>Pon fechas para ver el plan por días</span>
            <ChevronRight size={18} />
          </button>
        )}
        {noFlight && (
          <a className="hint" href={`#/buscar?viaje=${trip.id}&ver=vuelos`}>
            <Plane size={19} />
            <span>Falta decidir cómo llegar</span>
            <ChevronRight size={18} />
          </a>
        )}
        {missing > 0 && (
          <a className="hint" href={`#/buscar?viaje=${trip.id}&ver=alojamiento`}>
            <BedDouble size={19} />
            <span>{missing === 1 ? 'Falta alojamiento para 1 noche' : `Falta alojamiento para ${missing} noches`}</span>
            <ChevronRight size={18} />
          </a>
        )}
      </div>

      {days.map((d) => {
        const list = items.filter((i) => i.date === d).sort(byTime);
        const stay = items.find((i) => i.kind === 'alojamiento' && i.date && i.endDate && i.date < d && d < i.endDate);
        const n = inRange.indexOf(d) + 1;
        return (
          <section key={d} id={`dia-${d}`} className={`day${d === now ? ' now' : ''}`}>
            <div className="day-head">
              <h3>
                {dayLong(d)}
                <small>{d === now ? 'Hoy' : n > 0 ? `Día ${n}` : ''}</small>
              </h3>
              <button type="button" className="icon-btn" aria-label={`Añadir al ${dayLong(d)}`} onClick={() => setSheet({ preset: { date: d } })}>
                <Plus size={19} />
              </button>
            </div>
            {list.length === 0 && <p className="nothing">Día libre</p>}
            {list.map((i) => (
              <PlanItem key={i.id} item={i} trip={trip} onOpen={() => setSheet({ item: i })} />
            ))}
            {stay && (
              <p className="stay">
                <BedDouble size={15} aria-hidden /> Duermes en {stay.title}
              </p>
            )}
          </section>
        );
      })}

      {(loose.length > 0 || days.length === 0) && (
        <section className="day">
          <div className="day-head">
            <h3>Sin día asignado</h3>
          </div>
          {loose.map((i) => (
            <PlanItem key={i.id} item={i} trip={trip} onOpen={() => setSheet({ item: i })} />
          ))}
        </section>
      )}
      <button type="button" className="new" style={{ marginTop: 14 }} onClick={() => setSheet({})}>
        <Plus size={18} /> Añadir vuelo, hotel, actividad…
      </button>
      {sheet && <ItemSheet trip={trip} {...sheet} onClose={() => setSheet(undefined)} />}
    </>
  );
}

export async function saveIdea(trip: Trip, preset: Partial<Item>) {
  const row: Item = {
    id: crypto.randomUUID(), tripId: trip.id, kind: 'actividad', title: '', status: 'idea', currency: trip.currency, rate: 1, createdAt: Date.now(), ...preset,
  };
  await put('items', row);
  toast(`Añadido a ${trip.title}`);
}
