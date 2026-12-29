import { Plus } from 'lucide-react';
import { useState } from 'react';
import { nearestAirport } from '../lib/airports';
import { currencies, currencyName, destinationPhoto, type Place } from '../lib/api';
import { LEVELS, LEVEL_LABEL } from '../lib/budget';
import { countdown, dayShort, phase, rangeLabel } from '../lib/dates';
import { all, get, put, uid, useLive, useSettings } from '../lib/db';
import { addDemo } from '../lib/demo';
import { planTrip } from '../lib/autoplan';
import { cityOf } from '../lib/links';
import { setCover } from '../lib/media';
import { Wants } from './Prepare';
import type { Level, Trip } from '../lib/types';
import { AirportInput, CityInput, Cover, Empty, Field, go, NumberInput, Seg, Sheet, toast } from '../ui/base';
import { DatesField } from '../ui/Dates';

export const sortTrips = (a: Trip, b: Trip) => (a.start ?? '9').localeCompare(b.start ?? '9') || a.createdAt - b.createdAt;

function Card({ trip, first }: { trip: Trip; first?: boolean }) {
  const style = useSettings()?.style;
  const pic =
    style === 'pagina' ? trip.emoji
    : style === 'salidas' ? (trip.start ? dayShort(trip.start) : '--')
    : <Cover trip={trip} />;
  return (
    <a className={`trip-card${first ? ' first' : ''}`} href={`#/viaje/${trip.id}`}>
      <span className="pic">{pic}</span>
      <span className="what">
        <b>{trip.title}</b>
        <small>
          {[trip.destination !== trip.title && trip.destination, style !== 'salidas' && rangeLabel(trip.start, trip.end)].filter(Boolean).join(' · ')}
        </small>
      </span>
      <span className="when">{countdown(trip.start, trip.end)}</span>
    </a>
  );
}

export function Trips() {
  const trips = useLive(() => all('trips'), ['trips'], []);
  const [creating, setCreating] = useState(false);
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
      {creating && <TripSheet onClose={() => setCreating(false)} />}
    </main>
  );
}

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

  const save = async (search = false) => {
    const destination = t.destination?.trim();
    if (!destination) return setError('Escribe el destino para poder guardar el viaje.');
    if (t.start && t.end && t.end < t.start) return setError('La vuelta no puede ser antes de la ida.');
    const row: Trip = {
      ...(trip ?? { id: uid(), createdAt: Date.now(), origin: settings.origin }),
      ...t,
      title: t.title?.trim() || destination,
      destination,
      emoji: t.emoji || '🧳',
      currency: t.currency ?? settings.currency,
      level: t.level ?? 'medio',
      travellers: t.travellers || 1,
      end: t.end || t.start,
      wishes: t.wishes?.trim() || undefined,
    } as Trip;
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
  };

  return (
    <Sheet
      title={trip ? 'Editar viaje' : 'Nuevo viaje'}
      onClose={onClose}
      footer={
        trip ? (
          <button type="button" className="btn primary" onClick={() => void save()}>
            Guardar
          </button>
        ) : (
          <>
            <button type="button" className="btn" onClick={() => void save()}>
              Solo crear
            </button>
            <button type="button" className="btn primary" onClick={() => void save(true)}>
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
        <Field label="Viajeros">
          <NumberInput value={t.travellers} onChange={(n) => up({ travellers: n && Math.max(1, Math.round(n)) })} />
        </Field>
        <DatesField
          start={t.start}
          end={t.end}
          onChange={({ start, end }) => up({ start, end })}
          query={
            t.lat !== undefined && t.lon !== undefined && t.destination
              ? {
                  name: cityOf(t.destination), lat: t.lat, lon: t.lon, origin: t.origin ?? (trip ? undefined : settings.origin), airport: t.airport,
                  adults: Math.min(t.travellers || 1, 9), level: t.level ?? 'medio', currency: t.currency ?? settings.currency, by: t.by,
                }
              : undefined
          }
          missing={t.destination?.trim() ? 'Elige el destino de la lista que sale al escribirlo y te digo qué días sale más barato.' : undefined}
        />
        <div className="field">
          <span className="field-label">Presupuesto</span>
          <Seg<'cifra' | 'barato'>
            label="Presupuesto"
            value={cheap ? 'barato' : 'cifra'}
            options={[{ id: 'cifra', label: 'Pongo una cifra' }, { id: 'barato', label: 'Lo más barato posible' }]}
            onChange={(v) => up({ level: v === 'barato' ? 'barato' : usual })}
          />
          {cheap && <span className="field-hint">Busco lo que menos cueste para llegar y dormir, aunque sea menos cómodo, y al menos una actividad al día, gratis o barata.</span>}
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
        <Wants value={t} onChange={up} />
        <div className="cols">
          <Field label="Aeropuerto de salida">
            <AirportInput code={t.origin ?? (trip ? undefined : settings.origin)} onChange={(a) => up({ origin: a?.code })} />
          </Field>
          <Field label="Aeropuerto de destino">
            <AirportInput key={t.airport} code={t.airport} onChange={(a) => up({ airport: a?.code })} />
          </Field>
        </div>
        <Field label="Apuntes: qué quieres hacer (opcional)" hint="Una cosa por línea. Lo busco en el mapa y lo meto en el plan.">
          <textarea value={t.wishes ?? ''} rows={3} placeholder={'Ver el Coliseo\nCenar en Trastevere'} onChange={(e) => up({ wishes: e.target.value })} />
        </Field>
        <Field label="Nombre del viaje (opcional)">
          <input value={t.title ?? ''} placeholder={t.destination || 'Luna de miel, Interrail…'} onChange={(e) => up({ title: e.target.value })} />
        </Field>
        <div className="chips" role="group" aria-label="Icono">
          {[...new Set([t.emoji ?? '🧳', ...EMOJIS])].map((e) => (
            <button key={e} type="button" className="chip" aria-pressed={t.emoji === e} aria-label={`Icono ${e}`} onClick={() => up({ emoji: e })}>
              {e}
            </button>
          ))}
        </div>
        {error && (
          <p className="failed" role="alert">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  );
}
