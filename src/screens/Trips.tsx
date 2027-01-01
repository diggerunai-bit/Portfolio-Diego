import { MoreHorizontal, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { nearestAirport } from '../lib/airports';
import { currencies, currencyName, destinationPhoto, type Place } from '../lib/api';
import { LEVELS, LEVEL_LABEL } from '../lib/budget';
import { countdown, dayShort, phase, rangeLabel, today } from '../lib/dates';
import { all, get, put, uid, useLive, useSettings } from '../lib/db';
import { addDemo } from '../lib/demo';
import { planTrip } from '../lib/autoplan';
import { setCover } from '../lib/media';
import { Wants } from './Prepare';
import type { Level, Trip, Way } from '../lib/types';
import { AirportInput, CityInput, Cover, Empty, Field, Fold, go, MenuButton, NumberInput, Oops, Presence, Seg, Sheet, Stepper, toast, useOnce } from '../ui/base';
import { DatesField } from '../ui/Dates';
import { TripAsks, tripMenu } from './Trip';

export const sortTrips = (a: Trip, b: Trip) => (a.start ?? '9').localeCompare(b.start ?? '9') || a.createdAt - b.createdAt;

function Card({ trip, first }: { trip: Trip; first?: boolean }) {
  const style = useSettings()?.style;
  const pic =
    style === 'pagina' ? trip.emoji
    : style === 'salidas' ? (trip.start ? dayShort(trip.start) : '--')
    : <Cover trip={trip} />;
  const [ask, setAsk] = useState<'edit' | 'delete'>();
  return (
    <article className={`trip-card${first ? ' first' : ''}`} data-now={(!!trip.start && trip.start < today() && (trip.end ?? trip.start) >= today()) || undefined}>
      <a href={`#/viaje/${trip.id}`}>
        <span className="pic">{pic}</span>
        <span className="what">
          <b>{trip.title}</b>
          <small>
            {[trip.destination !== trip.title && trip.destination, style !== 'salidas' && rangeLabel(trip.start, trip.end)].filter(Boolean).join(' · ')}
          </small>
        </span>
        <span className="when">{countdown(trip.start, trip.end)}</span>
      </a>
      <MenuButton label={`Opciones de ${trip.title}`} title={trip.title} items={() => tripMenu(trip, setAsk)}>
        <MoreHorizontal size={19} />
      </MenuButton>
      <TripAsks trip={trip} ask={ask} onClose={() => setAsk(undefined)} />
    </article>
  );
}

export function Trips({ query }: { query: URLSearchParams }) {
  const trips = useLive(() => all('trips'), ['trips'], []);
  const [creating, setCreating] = useState(false);
  const wanted = query.has('nuevo');
  useEffect(() => {
    if (!wanted) return;
    setCreating(true);
    go('/', true);
  }, [wanted]);
  if (!trips) return null;
  const by = (p: ReturnType<typeof phase>[]) => trips.filter((t) => p.includes(phase(t.start, t.end))).sort(sortTrips);
  const now = by(['encurso', 'futuro']);
  const ideas = by(['sinfecha']);
  const past = by(['pasado']).reverse();
  return (
    <main className="screen">
      <header className="screen-head">
        <h1>Viajes</h1>
        <button type="button" className="icon-btn solid" onClick={() => setCreating(true)} aria-label="Nuevo viaje">
          <Plus size={22} />
        </button>
      </header>
      {trips.length === 0 && (
        <Empty emoji="🧳" title="¿Adónde vamos?">
          <p>Di adónde, cuándo y con cuánto dinero, y te busco cómo llegar, dónde dormir y qué ver.</p>
          <div className="row-btns">
            <button type="button" className="btn primary" onClick={() => setCreating(true)}>
              Crear viaje
            </button>
            <button type="button" className="btn" onClick={() => void addDemo().then((id) => go(`/viaje/${id}`))}>
              Ver un ejemplo
            </button>
          </div>
        </Empty>
      )}
      {now.length > 0 && (
        <div className="trips">
          {now.map((t, i) => (
            <Card key={t.id} trip={t} first={i === 0} />
          ))}
        </div>
      )}
      {ideas.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2>Sin fecha todavía</h2>
          </div>
          <div className="trips">
            {ideas.map((t) => (
              <Card key={t.id} trip={t} />
            ))}
          </div>
        </section>
      )}
      {past.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2>Ya viajados</h2>
          </div>
          <div className="trips">
            {past.map((t) => (
              <Card key={t.id} trip={t} />
            ))}
          </div>
        </section>
      )}
      <Presence>{creating && <TripSheet onClose={() => setCreating(false)} />}</Presence>
    </main>
  );
}

const BY: Record<Way, string> = { avion: 'Avión', tren: 'Tren', bus: 'Bus', coche: 'Coche' };
const lines = (text: string) => {
  const n = text.split('\n').filter((l) => l.trim()).length;
  return n === 1 ? '1 cosa' : `${n} cosas`;
};
const EMOJIS = ['🧳', '🏖️', '🏔️', '🏙️', '🏛️', '🌴', '🎿', '🚐', '🍝', '🎡', '🏝️', '🕌', '🗼', '🍣', '🌮', '🐘', '⛵', '🎒'];

export function TripSheet({ trip, onClose }: { trip?: Trip; onClose: () => void }) {
  const settings = useSettings();
  const [t, set] = useState<Partial<Trip>>(trip ?? { emoji: '🧳', travellers: 1, level: 'medio' });
  const [error, setError] = useState('');
  // Si se cambia de idea, vuelve el nivel que había.
  const [usual, setUsual] = useState<Level>(trip && trip.level !== 'barato' ? trip.level : 'medio');
  if (!settings) return null;
  const up = (p: Partial<Trip>) => set((x) => ({ ...x, ...p }));
  const cheap = t.level === 'barato';
  /** El viaje tal como quedaría: con esto se miran los precios y con esto se guarda. */
  const draft = {
    ...(trip ?? { id: '', createdAt: 0, origin: settings.origin }),
    ...t,
    currency: t.currency ?? settings.currency,
    level: t.level ?? 'medio',
    travellers: t.travellers || 1,
    end: t.end || t.start,
  } as Trip;

  const save = useOnce(async (search: boolean) => {
    const destination = t.destination?.trim();
    if (!destination) return setError('Escribe el destino para poder guardar el viaje.');
    if (t.start && t.end && t.end < t.start) return setError('La vuelta no puede ser antes de la ida.');
    const row: Trip = {
      ...draft,
      ...(trip ? {} : { id: uid(), createdAt: Date.now() }),
      title: t.title?.trim() || destination,
      destination,
      emoji: t.emoji || '🧳',
      wishes: t.wishes?.trim() || undefined,
    };
    await put('trips', row);
    onClose();
    if (!trip) {
      go(search ? `/viaje/${row.id}/preparar` : `/viaje/${row.id}`);
      if (search) void planTrip(row.id);
      // La foto y el aeropuerto llegan después; el viaje ya se puede usar.
      if (!search && row.lat !== undefined && row.lon !== undefined && !row.airport) {
        const a = await nearestAirport(row.lat, row.lon);
        const cur = await get('trips', row.id);
        if (a && cur) await put('trips', { ...cur, airport: a.code });
      }
      const p = await destinationPhoto(destination).catch(() => null);
      const cur = await get('trips', row.id);
      if (p && cur && !cur.cover) await setCover(cur, p.blob, p.credit).catch(() => undefined);
    } else toast('Viaje guardado');
  });

  return (
    <Sheet
      title={trip ? 'Editar viaje' : 'Nuevo viaje'}
      onClose={onClose}
      footer={
        trip ? (
          <button type="button" className="btn primary" onClick={() => save(false)}>
            Guardar
          </button>
        ) : (
          <>
            <button type="button" className="btn" onClick={() => save(false)}>
              Solo crear
            </button>
            <button type="button" className="btn primary" onClick={() => save(true)}>
              Crear y buscar todo
            </button>
          </>
        )
      }
    >
      <div className="form">
        <Field label="Destino">
          <CityInput
            value={t.destination ?? ''}
            placeholder="Ciudad, región o país"
            autoFocus={!trip}
            onChange={(destination, p?: Place) => {
              setError('');
              up(p ? { destination, lat: p.lat, lon: p.lon, airport: undefined } : { destination, lat: undefined, lon: undefined });
              if (p) void nearestAirport(p.lat, p.lon).then((a) => a && up({ airport: a.code }));
            }}
          />
        </Field>
        <Stepper label="Viajeros" value={t.travellers || 1} onChange={(travellers) => up({ travellers })} />
        <div className="field">
          <span className="field-label">Presupuesto</span>
          <Seg<'cifra' | 'barato'>
            label="Presupuesto"
            value={cheap ? 'barato' : 'cifra'}
            options={[{ id: 'cifra', label: 'Pongo una cifra' }, { id: 'barato', label: 'Lo más barato posible' }]}
            onChange={(v) => up({ level: v === 'barato' ? 'barato' : usual })}
          />
          {cheap && <span className="field-hint">Busco primero el vuelo más barato, mirando también otros aeropuertos a los que puedas ir por carretera, y luego la cama más barata. Si pones un tope, no lo paso nunca.</span>}
        </div>
        <div className="cols price">
          <Field label={cheap ? 'Tope (opcional)' : 'Presupuesto total'}>
            <NumberInput value={t.budget} placeholder="Sin límite" onChange={(budget) => up({ budget })} />
          </Field>
          <Field label="Moneda">
            <select value={t.currency ?? settings.currency} disabled={!!trip} onChange={(e) => up({ currency: e.target.value })}>
              {currencies(settings.currency).map((c) => (
                <option key={c} value={c} label={`${c} · ${currencyName(c)}`} />
              ))}
            </select>
          </Field>
        </div>
        {!cheap && (
          <div className="field">
            <span className="field-label">Cómo quieres viajar</span>
            <Seg<Level>
              label="Nivel"
              value={t.level ?? 'medio'}
              options={LEVELS.filter((id) => id !== 'barato').map((id) => ({ id, label: LEVEL_LABEL[id] }))}
              onChange={(level) => {
                setUsual(level);
                up({ level });
              }}
            />
          </div>
        )}
        {/* Después de lo que cambia el precio, para que el calendario ya lo tenga en cuenta. */}
        <DatesField
          trip={draft}
          ready={!!t.destination?.trim() && t.lat !== undefined && t.lon !== undefined}
          missing={t.destination?.trim() ? 'Elige el destino de la lista que sale al escribirlo y te digo qué días sale más barato.' : undefined}
          onChange={({ start, end }) => up({ start, end })}
        />
        <div className="folds">
          <Fold title={<>Cómo ir y qué planes <small>{[t.by ? BY[t.by] : 'Da igual', t.outdoors ? (t.outdoors === 'mucho' ? 'Naturaleza' : 'Mezcla') : 'Ciudad'].join(' · ')}</small></>}>
            <div className="form">
              <Wants value={t} onChange={up} />
            </div>
          </Fold>
          <Fold open={!!t.wishes} title={<>Apuntes: qué quieres hacer <small>{t.wishes?.trim() ? lines(t.wishes) : 'Opcional'}</small></>}>
            <Field label="Una cosa por línea" hint="Lo busco en el mapa y lo meto en el plan.">
              <textarea value={t.wishes ?? ''} rows={3} placeholder={'Ver el Coliseo\nCenar en Trastevere'} onChange={(e) => up({ wishes: e.target.value })} />
            </Field>
          </Fold>
          <Fold title={<>Aeropuertos <small>{`${t.origin ?? (trip ? '?' : (settings.origin ?? '?'))} → ${t.airport ?? '?'}`}</small></>}>
            <div className="cols">
              <Field label="De salida">
                <AirportInput code={t.origin ?? (trip ? undefined : settings.origin)} onChange={(a) => up({ origin: a?.code })} />
              </Field>
              <Field label="De destino">
                <AirportInput code={t.airport} onChange={(a) => up({ airport: a?.code })} />
              </Field>
            </div>
          </Fold>
          <Fold title={<>Nombre e icono <small>{`${t.emoji ?? '🧳'} ${t.title?.trim() || t.destination?.trim() || 'Sin nombre'}`}</small></>}>
            <div className="form">
              <Field label="Nombre del viaje (opcional)">
                <input value={t.title ?? ''} placeholder={t.destination || 'Luna de miel, Interrail…'} onChange={(e) => up({ title: e.target.value })} />
              </Field>
              <div className="chips wrap emojis" role="group" aria-label="Icono">
                {[...new Set([t.emoji ?? '🧳', ...EMOJIS])].map((e) => (
                  <button key={e} type="button" className="chip" aria-pressed={t.emoji === e} aria-label={`Icono ${e}`} onClick={() => up({ emoji: e })}>
                    {e}
                  </button>
                ))}
              </div>
            </div>
          </Fold>
        </div>
        <Oops text={error} />
      </div>
    </Sheet>
  );
}
