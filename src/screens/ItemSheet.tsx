import { CalendarDays, CircleCheck, CircleDashed, Copy, CopyPlus, ExternalLink, MapPin, Navigation, Pencil, Search, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { currencies, rate as fx, searchPlaces, type Place } from '../lib/api';
import { KINDS, KIND_ONE, money } from '../lib/budget';
import { addDays, dayLong, daysBetween } from '../lib/dates';
import { del, get, put, uid, useLive } from '../lib/db';
import { mapsRoute, mapsSearch } from '../lib/links';
import type { Item, Kind, Trip } from '../lib/types';
import { AirportInput, Field, KindIcon, NumberInput, Oops, Seg, Sheet, toast, useOnce, type Entry } from '../ui/base';
import { Status } from './Trip';

/** Campo de cambio de moneda compartido por el plan y los gastos. */
export function useRate(currency: string, base: string, initial?: number) {
  const [state, set] = useState<{ cur: string; rate?: number; failed?: boolean }>({ cur: currency, rate: currency === base ? 1 : initial });
  const load = (cur: string) => {
    if (cur === base) return set({ cur, rate: 1 });
    set({ cur });
    fx(cur, base).then(
      (r) => set((s) => (s.cur === cur ? { cur, rate: r } : s)),
      () => set((s) => (s.cur === cur ? { cur, failed: true } : s)),
    );
  };
  return { ...state, load, setRate: (r?: number) => set((s) => ({ ...s, rate: r })) };
}
export function RateField({ r, base, amount }: { r: ReturnType<typeof useRate>; base: string; amount?: number }) {
  if (r.cur === base) return null;
  return (
    <Field
      label={`Cambio: 1 ${r.cur} en ${base}`}
      hint={r.failed ? 'No se ha podido consultar. Escríbelo a mano.' : amount && r.rate ? `Son ${money(amount * r.rate, base)}` : undefined}
    >
      <NumberInput value={r.rate === undefined ? undefined : +r.rate.toPrecision(6)} placeholder={r.failed ? '0,00' : 'Consultando…'} onChange={r.setRate} />
    </Field>
  );
}

interface ItemProps {
  trip: Trip;
  item?: Item;
  preset?: Partial<Item>;
  /** Días del plan, para poder cambiarlo de día desde el menú. */
  days?: string[];
  onClose: () => void;
}
/** Lo que ya existe se enseña primero para leerlo, con el código y el sitio a mano. Editar está a un toque. */
export function ItemSheet(p: ItemProps) {
  const [editing, setEditing] = useState(!p.item);
  const live = useLive(async () => (p.item ? await get('items', p.item.id) : undefined), ['items'], [p.item?.id]);
  const item = live ?? p.item;
  return editing || !item ? <ItemForm {...p} item={item} /> : <ItemView {...p} item={item} onEdit={() => setEditing(true)} />;
}

const copy = (text: string) =>
  void (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(
    () => toast('Copiado'),
    () => toast('No se pudo copiar'),
  );
const remover = (item: Item, onClose: () => void) => () => {
  onClose();
  void del('items', item.id).then(() => toast('Eliminado del plan', { label: 'Deshacer', run: () => void put('items', item) }));
};

function ItemView({ trip, item, days = [], onEdit, onClose }: ItemProps & { item: Item; onEdit: () => void }) {
  // Desde que se toca es de la persona: otra búsqueda automática ya no lo cambia.
  const change = (p: Partial<Item>) => put('items', { ...item, auto: undefined, ...p });
  const move = (date?: string) => {
    const nights = item.date && item.endDate ? daysBetween(item.date, item.endDate) : 0;
    void change({ date, endDate: date && item.endDate ? addDays(date, nights) : undefined }).then(() => toast(date ? `Movido al ${dayLong(date).toLowerCase()}` : 'Se queda sin día'));
  };
  const toggle = () => void change({ status: item.status === 'idea' ? 'reservado' : 'idea' });
  const route = item.lat !== undefined && item.lon !== undefined ? mapsRoute(item.lat, item.lon) : item.place ? mapsSearch(`${item.place}, ${trip.destination}`) : undefined;
  const stay = item.kind === 'alojamiento';
  const journey = (item.kind === 'vuelo' || item.leg) && item.from && item.to;
  const price = (item.price ?? 0) * (item.rate ?? 1);
  const menu: Entry[] = [
    { label: 'Editar', icon: Pencil, run: onEdit },
    { label: item.status === 'idea' ? 'Marcar como reservado' : 'Dejarlo como idea', icon: item.status === 'idea' ? CircleCheck : CircleDashed, run: toggle },
    days.length > 0 && {
      label: 'Cambiar de día', icon: CalendarDays, items: [
        ...days.map((d): Entry => ({ label: dayLong(d), on: d === item.date, run: () => d !== item.date && move(d) })),
        '-',
        { label: 'Sin día', on: !item.date, run: () => item.date && move(undefined) },
      ],
    },
    { label: 'Duplicar', icon: CopyPlus, run: () => (onClose(), void put('items', { ...item, id: uid(), auto: undefined, createdAt: Date.now() }).then(() => toast('Duplicado'))) },
    '-',
    { label: 'Eliminar', icon: Trash2, bad: true, run: remover(item, onClose) },
  ];
  const when = [
    item.date && (item.endDate && item.endDate !== item.date ? `${dayLong(item.date)}${item.time ? `, ${item.time}` : ''}` : dayLong(item.date)),
    item.endDate && item.endDate !== item.date ? `${dayLong(item.endDate)}${item.endTime ? `, ${item.endTime}` : ''}` : undefined,
  ].filter((x): x is string => !!x);
  const hours = !when[1] && [item.time, item.endTime].filter(Boolean).join(' → ');
  return (
    <Sheet
      title={item.title}
      menu={menu}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onEdit}>
            <Pencil size={16} /> Editar
          </button>
          {item.link && item.status === 'idea' ? (
            <a className="btn primary" href={item.link} target="_blank" rel="noopener noreferrer">
              Abrir enlace <ExternalLink size={16} />
            </a>
          ) : route && item.status === 'reservado' ? (
            <a className="btn primary" href={route} target="_blank" rel="noopener noreferrer">
              <Navigation size={16} /> Cómo llegar
            </a>
          ) : item.status === 'idea' ? (
            <button type="button" className="btn primary" onClick={toggle}>
              Ya está reservado
            </button>
          ) : null}
        </>
      }
    >
      <div className="facts">
        <div className="fact-top">
          <KindIcon kind={item.kind} />
          <span className="muted">{KIND_ONE[item.kind]}</span>
          <Status s={item.status} />
          {price > 0 && <b className="num">{money(price, trip.currency)}</b>}
        </div>
        {journey && (
          <p className="fact-route num">
            {item.from} <span aria-hidden>→</span> {item.to}
          </p>
        )}
        <dl>
          {when[1] ? (
            <>
              <Fact name={stay ? 'Entrada' : 'Sale'}>{when[0]}</Fact>
              <Fact name={stay ? 'Salida' : 'Llega'}>{when[1]}</Fact>
            </>
          ) : (
            <>
              <Fact name="Día">{when[0] ?? 'Sin día asignado'}</Fact>
              {hours && (
                <Fact name="Hora">
                  <span className="num">{hours}</span>
                </Fact>
              )}
            </>
          )}
          {item.place && (
            <Fact name="Lugar">
              {item.place}
              {route && (
                <a className="link small" href={route} target="_blank" rel="noopener noreferrer">
                  {item.lat === undefined ? 'Buscar en el mapa' : 'Cómo llegar'}
                </a>
              )}
            </Fact>
          )}
          {item.currency && item.currency !== trip.currency && price > 0 && <Fact name="Precio">{money(item.price!, item.currency)}</Fact>}
          {item.code && (
            <Fact name="Reserva">
              <button type="button" className="code num" onClick={() => copy(item.code!)} aria-label={`Copiar el código ${item.code}`}>
                {item.code} <Copy size={15} aria-hidden />
              </button>
            </Fact>
          )}
          {item.link && (
            <Fact name="Enlace">
              <a className="link" href={item.link} target="_blank" rel="noopener noreferrer">
                {host(item.link)}
              </a>
            </Fact>
          )}
          {item.notes?.trim() && (
            <Fact name="Notas">
              <span className="pre">{item.notes.trim()}</span>
            </Fact>
          )}
        </dl>
      </div>
    </Sheet>
  );
}
const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);
const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

function ItemForm({ trip, item, preset, onClose }: ItemProps) {
  const [t, set] = useState<Partial<Item>>(
    item ?? { kind: 'actividad', status: 'idea', currency: trip.currency, from: trip.origin, to: trip.airport, ...preset },
  );
  const r = useRate(t.currency ?? trip.currency, trip.currency, item?.rate);
  const [places, setPlaces] = useState<Place[] | string>();
  const [error, setError] = useState('');
  const up = (p: Partial<Item>) => set((x) => ({ ...x, ...p }));
  const kind = t.kind as Kind;
  const flight = kind === 'vuelo';
  const stay = kind === 'alojamiento';
  const auto = flight && t.from && t.to ? `${t.from} → ${t.to}` : '';

  const leg = kind === 'transporte' ? t.leg : undefined;

  const save = useOnce(async () => {
    const title = t.title?.trim() || auto;
    if (!title) return setError('Ponle un nombre para poder guardarlo.');
    if (t.date && t.endDate && t.endDate < t.date) return setError(stay ? 'La salida no puede ser antes de la entrada.' : 'La llegada no puede ser antes de la salida.');
    if (t.price && !r.rate) return setError(`Falta el cambio de ${r.cur} a ${trip.currency}.`);
    const link = t.link?.trim();
    await put('items', {
      ...(item ?? { id: uid(), tripId: trip.id, createdAt: Date.now() }),
      ...t,
      kind,
      status: t.status ?? 'idea',
      title,
      rate: r.rate,
      link: link ? (/^https?:\/\//i.test(link) ? link : `https://${link}`) : undefined,
      leg,
      from: flight || leg ? t.from : undefined,
      to: flight || leg ? t.to : undefined,
      endDate: t.date ? t.endDate : undefined,
      // Desde que se edita es de la persona: otra búsqueda automática ya no lo cambia.
      auto: undefined,
    } as Item);
    onClose();
  });
  const find = async () => {
    const q = t.place?.trim() || t.title?.trim();
    if (!q) return;
    setPlaces('Buscando…');
    try {
      const near = trip.lat !== undefined && trip.lon !== undefined ? { lat: trip.lat, lon: trip.lon } : undefined;
      let found = await searchPlaces(q, near);
      if (!found.length) found = await searchPlaces(`${q}, ${trip.destination}`, near);
      setPlaces(found.length ? found : 'No aparece en el mapa. Prueba con la dirección.');
    } catch (e) {
      setPlaces(e instanceof Error ? e.message : 'No se pudo buscar');
    }
  };

  return (
    <Sheet
      title={item ? 'Editar' : `Añadir ${KIND_ONE[kind].toLowerCase()}`}
      onClose={onClose}
      footer={
        <>
          {item && (
            <button type="button" className="btn danger" onClick={remover(item, onClose)}>
              Eliminar
            </button>
          )}
          <button type="button" className="btn primary" onClick={() => save()}>
            Guardar
          </button>
        </>
      }
    >
      <div className="form">
        <div className="chips" role="radiogroup" aria-label="Tipo">
          {KINDS.map((k) => (
            <button key={k} type="button" role="radio" className="chip" aria-checked={k === kind} onClick={() => up({ kind: k })}>
              {KIND_ONE[k]}
            </button>
          ))}
        </div>
        {flight && (
          <div className="cols">
            <Field label="Desde">
              <AirportInput code={t.from} onChange={(a) => up({ from: a?.code })} />
            </Field>
            <Field label="Hasta">
              <AirportInput code={t.to} onChange={(a) => up({ to: a?.code })} />
            </Field>
          </div>
        )}
        <Field label={flight ? 'Vuelo' : stay ? 'Nombre del alojamiento' : 'Nombre'}>
          <input
            value={t.title ?? ''}
            placeholder={flight ? auto || 'IB1234' : ''}
            onChange={(e) => {
              setError('');
              up({ title: e.target.value });
            }}
          />
        </Field>
        <Seg label="Estado" value={t.status ?? 'idea'} options={[{ id: 'idea', label: 'Idea' }, { id: 'reservado', label: 'Reservado' }]} onChange={(status) => up({ status })} />
        <div className="cols">
          <Field label={stay ? 'Entrada' : flight ? 'Sale el' : 'Día'}>
            <input type="date" value={t.date ?? ''} onChange={(e) => up({ date: e.target.value || undefined })} />
          </Field>
          <Field label="Hora">
            <input type="time" value={t.time ?? ''} onChange={(e) => up({ time: e.target.value || undefined })} />
          </Field>
          <Field label={stay ? 'Salida' : flight ? 'Llega el' : 'Hasta el día'}>
            <input type="date" value={t.endDate ?? ''} min={t.date} disabled={!t.date} onChange={(e) => up({ endDate: e.target.value || undefined })} />
          </Field>
          <Field label="Hora">
            <input type="time" value={t.endTime ?? ''} onChange={(e) => up({ endTime: e.target.value || undefined })} />
          </Field>
        </div>
        <div className="cols price">
          <Field label="Precio total">
            <NumberInput value={t.price} placeholder="0" onChange={(price) => up({ price })} />
          </Field>
          <Field label="Moneda">
            <select
              value={t.currency ?? trip.currency}
              onChange={(e) => {
                up({ currency: e.target.value });
                r.load(e.target.value);
              }}
            >
              {currencies(trip.currency).map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
        </div>
        <RateField r={r} base={trip.currency} amount={t.price} />
        <div className="field">
          <label className="field-label" htmlFor="lugar">
            Lugar
          </label>
          <span className="input-btn">
            <input
              id="lugar"
              value={t.place ?? ''}
              placeholder="Dirección o nombre del sitio"
              onChange={(e) => up({ place: e.target.value, lat: undefined, lon: undefined })}
            />
            <button type="button" className="btn" onClick={() => void find()} aria-label="Buscar en el mapa">
              <Search size={18} />
            </button>
          </span>
          {t.lat !== undefined && t.lon !== undefined && (
            <span className="field-hint">
              <MapPin size={13} aria-hidden /> Situado en el mapa ·{' '}
              <a className="link" href={mapsRoute(t.lat, t.lon)} target="_blank" rel="noopener noreferrer">
                Cómo llegar
              </a>
            </span>
          )}
          {typeof places === 'string' && <span className="field-hint">{places}</span>}
          {Array.isArray(places) && (
            <div className="rows">
              {places.map((p, i) => (
                <button
                  key={i}
                  type="button"
                  className="row"
                  onClick={() => {
                    up({ place: p.name, lat: p.lat, lon: p.lon });
                    setPlaces(undefined);
                  }}
                >
                  <MapPin size={18} />
                  <span className="what">
                    <b>{p.name}</b>
                    <small>{p.detail}</small>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        <Field label="Localizador o código de reserva">
          <input value={t.code ?? ''} autoCapitalize="characters" autoCorrect="off" onChange={(e) => up({ code: e.target.value })} />
        </Field>
        <div className="field">
          <label className="field-label" htmlFor="enlace">
            Enlace
          </label>
          <span className="input-btn">
            <input id="enlace" type="url" inputMode="url" value={t.link ?? ''} placeholder="https://" onChange={(e) => up({ link: e.target.value })} />
            {item?.link && t.link === item.link && (
              <a className="btn" href={item.link} target="_blank" rel="noopener noreferrer" aria-label="Abrir enlace">
                <ExternalLink size={18} />
              </a>
            )}
          </span>
        </div>
        <Field label="Notas">
          <textarea value={t.notes ?? ''} onChange={(e) => up({ notes: e.target.value })} />
        </Field>
        <Oops text={error} />
      </div>
    </Sheet>
  );
}
