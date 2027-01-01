import {
  ArrowLeft, ArrowRight, BedDouble, CalendarDays, CalendarPlus, ChevronRight, CircleCheck, Copy, Image as ImageIcon, ImageOff, ImagePlus, LayoutGrid, ListTodo,
  MapPin, MessageCircle, MoreHorizontal, Pencil, Plane, Plus, Search, Share2, Trash2, Type, Users, Wallet,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { destinationPhoto } from '../lib/api';
import { DESKTOP, useWide } from '../lib/device';
import { KINDS, KIND_ONE, LEVEL_LABEL, missingNights, money, summarize } from '../lib/budget';
import { countdown, dayLong, dayShort, eachDay, phase, rangeLabel, today } from '../lib/dates';
import { copyTrip, del, deleteTrip, get, ofTrip, put, useLive, useSettings } from '../lib/db';
import { toICS } from '../lib/ics';
import { setCover, shareFile } from '../lib/media';
import type { Item, Kind, Trip } from '../lib/types';
import { back, Confirm, Cover, Empty, go, KIND_ICON, KindIcon, MenuButton, Presence, SubNav, toast, type Entry } from '../ui/base';
import { useSide, useThumb } from '../ui/motion';
import { GuideTab } from './Guide';
import { ItemSheet } from './ItemSheet';
import { DocsTab, NotesTab, PackingTab } from './Lists';
import { MapTab } from './MapTab';
import { MoneyTab } from './Money';
import { PhotosTab } from './Photos';
import { PrepareTab } from './Prepare';
import { TripSheet } from './Trips';

/** Apartados de un viaje y, dentro de cada uno, sus pantallas. La primera es la que se abre al tocarlo. */
const GROUPS = [
  ['Plan', [['plan', 'Días'], ['mapa', 'Mapa']]],
  ['Preparar', [['preparar', 'Búsqueda'], ['guia', 'Guía'], ['maleta', 'Maleta']]],
  ['Gastos', [['gastos', 'Resumen'], ['movimientos', 'Movimientos'], ['cambio', 'Cambio']]],
  ['Fotos', [['fotos', 'Diario'], ['album', 'Álbum']]],
  ['Papeles', [['notas', 'Notas'], ['documentos', 'Documentos']]],
] as const;
type Tab = (typeof GROUPS)[number][1][number][0];
const TABS: Tab[] = GROUPS.flatMap(([, subs]) => subs.map(([t]) => t as Tab));

type TripAsk = 'edit' | 'delete';
/** Lo que se puede hacer con un viaje entero. Es el mismo menú en la lista y dentro del viaje. */
export function tripMenu(trip: Trip, ask: (s: TripAsk) => void, inside?: Entry[]): Entry[] {
  const name = trip.title.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'viaje';
  const paint = (p: Promise<unknown>) => void p.then(() => toast('Portada cambiada'), () => toast('No se pudo leer esa imagen'));
  return [
    { label: 'Editar viaje', icon: Pencil, run: () => ask('edit') },
    ...(inside ?? []),
    {
      label: 'Portada', icon: ImageIcon, items: [
        { label: 'Elegir una foto', icon: ImagePlus, file: { accept: 'image/*', run: ([f]) => paint(setCover(trip, f!)) } },
        {
          label: `Foto de ${trip.destination}`, hint: 'La de Wikipedia', icon: Search, run: () =>
            void destinationPhoto(trip.destination).then((p) => (p ? paint(setCover(trip, p.blob, p.credit)) : toast('No hay foto de ese destino')), () => toast('No he podido buscarla. Mira si tienes conexión.')),
        },
        !!trip.cover && {
          label: 'Quitar la foto', icon: ImageOff, run: () =>
            void get('trips', trip.id).then((cur) => cur && put('trips', { ...cur, cover: undefined, coverCredit: undefined })).then(() => del('blobs', trip.cover!)),
        },
      ],
    },
    {
      label: 'Compartir', icon: Share2, items: [
        {
          label: 'El plan, como texto', icon: Type, run: () =>
            void ofTrip('items', trip.id).then(async (items) => {
              const text = planText(trip, items);
              if (!DESKTOP && navigator.share) await navigator.share({ title: trip.title, text }).catch(() => undefined);
              else await navigator.clipboard.writeText(text).then(() => toast('Plan copiado'), () => toast('No se pudo copiar'));
            }),
        },
        { label: 'Pasar al calendario', icon: CalendarPlus, run: () => void ofTrip('items', trip.id).then((items) => shareFile(new Blob([toICS(trip, items)], { type: 'text/calendar' }), `${name}.ics`)) },
      ],
    },
    '-',
    { label: 'Duplicar viaje', icon: Copy, run: () => void copyTrip(trip.id).then((id) => id && toast('Viaje duplicado, sin fechas', { label: 'Abrir', run: () => go(`/viaje/${id}`) })) },
    { label: 'Eliminar viaje', icon: Trash2, bad: true, run: () => ask('delete') },
  ];
}
/** Hojas que abre ese menú. */
export function TripAsks({ trip, ask, onClose }: { trip: Trip; ask?: TripAsk; onClose: () => void }) {
  return (
    <Presence>
      {ask === 'edit' ? (
        <TripSheet trip={trip} onClose={onClose} />
      ) : ask === 'delete' ? (
        <Confirm
          title="¿Eliminar este viaje?"
          text={`Se borrarán «${trip.title}» y todo lo que contiene: plan, gastos, fotos, vídeos y documentos. No se puede deshacer.`}
          action="Eliminar viaje"
          onClose={onClose}
          onYes={() => {
            if (location.hash.startsWith(`#/viaje/${trip.id}`)) back('/');
            void deleteTrip(trip.id).then(() => toast('Viaje eliminado'));
          }}
        />
      ) : null}
    </Presence>
  );
}

export function TripScreen({ id, tab: raw }: { id: string; tab?: string }) {
  const trip = useLive(async () => (await get('trips', id)) ?? null, ['trips'], [id]);
  const [ask, setAsk] = useState<TripAsk>();
  const main = useRef<HTMLElement>(null);
  const wide = useWide();
  const tab: Tab = TABS.find((t) => t === raw) ?? 'plan';
  // El apartado nuevo entra por el lado hacia el que se va.
  const dir = useSide(TABS.indexOf(tab));
  // Al pasar del título, la barra de arriba lo recoge.
  const here = !!trip;
  useLayoutEffect(() => {
    const title = main.current?.querySelector('.trip-title h1');
    if (!title) return;
    const o = new IntersectionObserver(([e]) => main.current?.toggleAttribute('data-stuck', !e!.isIntersecting && e!.boundingClientRect.top < 100), { rootMargin: '-56px 0px 0px 0px' });
    o.observe(title);
    return () => o.disconnect();
  });
  if (trip === undefined) return null;
  if (trip === null)
    return (
      <main className="screen">
        <Empty emoji="🧭" title="Este viaje ya no existe">
          <button type="button" className="btn" onClick={() => back('/')}>
            Volver a mis viajes
          </button>
        </Empty>
      </main>
    );
  const edit = () => setAsk('edit');
  const days = eachDay(trip.start, trip.end);
  const inside: Entry[] = [
    {
      label: 'Ir a', icon: LayoutGrid, items: GROUPS.flatMap(([, subs], i): Entry[] => [
        i > 0 && '-', ...subs.map(([t, label]): Entry => ({ label: t === 'preparar' ? 'Buscar viaje' : t === 'plan' ? 'Plan por días' : label, on: t === tab, run: () => go(`/viaje/${id}/${t}`, true) })),
      ]),
    },
    tab === 'plan' && days.length > 2 && {
      label: 'Ir a un día', icon: CalendarDays, items: days.map((d): Entry => ({ label: dayLong(d), hint: d === today() ? 'Hoy' : undefined, run: () => document.getElementById(`dia-${d}`)?.scrollIntoView({ behavior: 'smooth' }) })),
    },
  ];
  return (
    <main ref={main} className="trip" data-ready={here || undefined}>
      <div className="trip-bar">
        <button type="button" className="icon-btn" onClick={() => back('/')} aria-label="Volver a viajes">
          <ArrowLeft size={21} />
        </button>
        <b aria-hidden>{trip.title}</b>
        <a className="icon-btn" href={`#/asistentes?viaje=${trip.id}`} aria-label="Preguntar a un asistente sobre este viaje">
          <MessageCircle size={20} />
        </a>
        <MenuButton label="Opciones del viaje" items={tripMenu(trip, setAsk, inside)}>
          <MoreHorizontal size={21} />
        </MenuButton>
      </div>
      <Header trip={trip} onEdit={edit} />
      <TabBar id={trip.id} tab={tab} />
      <div className="tab-body" data-tab={tab}>
        <div key={tab} className="tab-in" data-dir={dir}>
          {tab === 'plan' && (
            <div className="plan">
              <div>
                <PlanTab trip={trip} onEditTrip={edit} />
              </div>
              {wide && (
                <aside className="plan-map" aria-label="Mapa del plan">
                  <MapTab trip={trip} beside />
                </aside>
              )}
            </div>
          )}
          {tab === 'preparar' && <PrepareTab trip={trip} onEditTrip={edit} />}
          {(tab === 'gastos' || tab === 'movimientos' || tab === 'cambio') && <MoneyTab trip={trip} view={tab} onEditTrip={edit} />}
          {(tab === 'fotos' || tab === 'album') && <PhotosTab trip={trip} view={tab} />}
          {tab === 'mapa' && <MapTab trip={trip} />}
          {tab === 'guia' && <GuideTab trip={trip} />}
          {tab === 'maleta' && <PackingTab trip={trip} />}
          {tab === 'notas' && <NotesTab trip={trip} />}
          {tab === 'documentos' && <DocsTab trip={trip} />}
        </div>
      </div>
      <TripAsks trip={trip} ask={ask} onClose={() => setAsk(undefined)} />
    </main>
  );
}

function TabBar({ id, tab }: { id: string; tab: Tab }) {
  const [group, subs] = GROUPS.find(([, s]) => s.some(([t]) => t === tab))!;
  const ref = useThumb<HTMLElement>('[aria-current]', group);
  const sub = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  // Se mira antes de cambiar: el apartado nuevo llega vacío, la página se encoge un instante y la posición ya no es la buena.
  const before = scrollY;
  /** Dónde queda la página con las pestañas arriba del todo y el apartado empezando justo debajo. */
  const top = () => sub.current!.offsetTop - ref.current!.offsetHeight - (document.querySelector<HTMLElement>('.trip-bar')?.offsetHeight ?? 0);
  useEffect(() => {
    // Al cambiar de apartado se empieza por arriba, sin volver a enseñar la portada si ya se había pasado.
    if (first.current) first.current = false;
    else if (before > top()) scrollTo(0, top());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);
  // Cambiar de apartado no debe llenar el historial: «atrás» vuelve a la lista de viajes.
  const open = (t: string) => {
    if (t !== tab) go(`/viaje/${id}/${t}`, true);
    else scrollTo({ top: scrollY > top() + 4 ? top() : 0, behavior: 'smooth' });
  };
  return (
    <>
      <nav className="trip-tabs" ref={ref} aria-label="Apartados del viaje">
        {GROUPS.map(([label, [[t]]]) => (
          <a
            key={t}
            href={`#/viaje/${id}/${t}`}
            aria-current={label === group ? 'page' : undefined}
            onClick={(e) => {
              e.preventDefault();
              open(t);
            }}
          >
            {label}
          </a>
        ))}
      </nav>
      <div className="sub" ref={sub}>
        <SubNav key={group} label={group} value={tab} options={subs.map(([t, label]) => ({ id: t, label, href: `#/viaje/${id}/${t}`, onClick: () => open(t) }))} />
      </div>
    </>
  );
}

function Header({ trip, onEdit }: { trip: Trip; onEdit: () => void }) {
  const style = useSettings()?.style;
  const sum = useLive(async () => summarize(trip, await ofTrip('items', trip.id), await ofTrip('expenses', trip.id)), ['items', 'expenses', 'trips'], [trip]);
  const credit = trip.cover && trip.coverCredit && (
    <a className="credit" href={trip.coverCredit} target="_blank" rel="noopener noreferrer">
      Foto: Wikipedia
    </a>
  );
  const left = sum?.left;
  const budget = !sum ? '…' : left === undefined ? 'Sin límite' : money(Math.abs(left), trip.currency, 0);
  const budgetLabel = left === undefined ? 'Presupuesto' : left < 0 ? 'De más' : 'Te quedan';

  if (style === 'salidas')
    return (
      <header className="trip-head">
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
          <button type="button" onClick={onEdit}>
            <small>Estado</small>
            <b>{countdown(trip.start, trip.end)}</b>
          </button>
          <button type="button" onClick={() => go(`/viaje/${trip.id}/gastos`, true)}>
            <small>{budgetLabel}</small>
            <b>{budget}</b>
          </button>
        </div>
      </header>
    );

  if (style === 'pagina')
    return (
      <header className="trip-head">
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
            {rangeLabel(trip.start, trip.end)} {trip.start && <span className="tag">{countdown(trip.start, trip.end)}</span>}
          </Prop>
          <Prop icon={<MapPin size={16} />} name="Destino" onClick={onEdit}>
            {trip.destination}
          </Prop>
          <Prop icon={<Wallet size={16} />} name={budgetLabel} onClick={() => go(`/viaje/${trip.id}/gastos`, true)}>
            <span className="num">{budget}</span>
          </Prop>
          <Prop icon={<Users size={16} />} name="Viajeros" onClick={onEdit}>
            {trip.travellers} <span className="tag">{LEVEL_LABEL[trip.level]}</span>
          </Prop>
        </div>
      </header>
    );

  return (
    <header className="trip-head">
      <div className="pic">
        <Cover trip={trip} />
        {credit}
        <div className="trip-title">
          <h1>{trip.title}</h1>
          <p>{[trip.destination !== trip.title && trip.destination, rangeLabel(trip.start, trip.end)].filter(Boolean).join(' · ')}</p>
        </div>
      </div>
      <div className="stats">
        <button type="button" onClick={onEdit}>
          <b>{countdown(trip.start, trip.end)}</b>
          <small>{trip.travellers === 1 ? '1 viajero' : `${trip.travellers} viajeros`}</small>
        </button>
        <button type="button" onClick={() => go(`/viaje/${trip.id}/gastos`, true)}>
          <b>{budget}</b>
          <small>{budgetLabel}</small>
        </button>
        <button type="button" onClick={onEdit}>
          <b>{LEVEL_LABEL[trip.level]}</b>
          <small>Nivel</small>
        </button>
      </div>
    </header>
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

/* ---------- Plan ---------- */

const byTime = (a: Item, b: Item) => (a.time ?? '99').localeCompare(b.time ?? '99') || a.createdAt - b.createdAt;

/** Lo reservado se marca con un visto pequeño; lo que hay que ver de un vistazo es lo que aún es una idea. */
export const Status = ({ s }: { s: Item['status'] }) =>
  s === 'reservado' ? (
    <span className="ok">
      <CircleCheck size={16} aria-hidden />
      <span className="sr">Reservado</span>
    </span>
  ) : (
    <span className="tag">Idea</span>
  );

/** «Añadir» pregunta primero qué es, y el formulario ya sale con lo suyo. */
const kindMenu = (onPick: (kind: Kind) => void): Entry[] => KINDS.map((k) => ({ label: KIND_ONE[k], icon: KIND_ICON[k], run: () => onPick(k) }));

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
        {!!item.price && <span className="num">{money(item.price * (item.rate ?? 1), trip.currency)}</span>}
        <Status s={item.status} />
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

  const plan = (list: Item[]) => (
    <div className="items">
      {list.map((i) => (
        <PlanItem key={i.id} item={i} trip={trip} onOpen={() => setSheet({ item: i })} />
      ))}
    </div>
  );
  const todo = [
    search === null && !trip.demo && phase(trip.start, trip.end) === 'futuro' && (
      <a key="buscar" className="hint" href={`#/viaje/${trip.id}/preparar`} onClick={(e) => (e.preventDefault(), go(`/viaje/${trip.id}/preparar`, true))}>
        <ListTodo size={19} />
        <span>Buscar cómo llegar, dónde dormir y qué ver</span>
        <ChevronRight size={18} />
      </a>
    ),
    !trip.start && (
      <button key="fechas" type="button" className="hint" onClick={onEditTrip}>
        <CalendarDays size={19} />
        <span>Pon fechas para ver el plan por días</span>
        <ChevronRight size={18} />
      </button>
    ),
    noFlight && (
      <a key="llegar" className="hint" href={`#/buscar?viaje=${trip.id}&ver=vuelos`}>
        <Plane size={19} />
        <span>Falta decidir cómo llegar</span>
        <ChevronRight size={18} />
      </a>
    ),
    missing > 0 && (
      <a key="dormir" className="hint" href={`#/buscar?viaje=${trip.id}&ver=alojamiento`}>
        <BedDouble size={19} />
        <span>{missing === 1 ? 'Falta alojamiento para 1 noche' : `Falta alojamiento para ${missing} noches`}</span>
        <ChevronRight size={18} />
      </a>
    ),
  ].filter(Boolean);
  return (
    <>
      {todo.length > 0 && <div className="hints">{todo}</div>}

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
              <MenuButton label={`Añadir al ${dayLong(d)}`} title={dayLong(d)} items={kindMenu((kind) => setSheet({ preset: { date: d, kind } }))}>
                <Plus size={19} />
              </MenuButton>
            </div>
            {list.length ? plan(list) : <p className="nothing">Día libre</p>}
            {stay && (
              <p className="stay">
                <BedDouble size={15} aria-hidden /> Duermes en {stay.title}
              </p>
            )}
          </section>
        );
      })}

      {loose.length > 0 && (
        <section className="day">
          <div className="day-head">
            <h3>Sin día asignado</h3>
          </div>
          {plan(loose)}
        </section>
      )}
      <MenuButton label="Añadir vuelo, hotel, actividad…" title="¿Qué quieres añadir?" className="new" items={kindMenu((kind) => setSheet({ preset: { kind } }))}>
        <Plus size={18} /> Añadir vuelo, hotel, actividad…
      </MenuButton>
      <Presence>{sheet && <ItemSheet trip={trip} {...sheet} days={days} onClose={() => setSheet(undefined)} />}</Presence>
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
