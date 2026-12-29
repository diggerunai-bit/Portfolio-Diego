import { ArrowUpRight, ChevronDown, LocateFixed, Plus, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { airport, nearestAirport } from '../lib/airports';
import { LEVELS, LEVEL_LABEL, levelText, money, nightlyCap } from '../lib/budget';
import { dayLong, rangeLabel, today } from '../lib/dates';
import { all, useLive, useSettings } from '../lib/db';
import { activityLinks, essentialsLinks, flightLinks, foodLinks, landLinks, outdoorLinks, stayLinks, transportLinks, type Link, type Query } from '../lib/links';
import type { AgentId, Kind, Level, Trip } from '../lib/types';
import { AirportInput, CityInput, Empty, Field, go, NumberInput, toast, TripPicker } from '../ui/base';
import { draft } from './Agents';
import { Sights } from './Guide';
import { ItemSheet } from './ItemSheet';
import { sortTrips } from './Trips';

export function LinkRows({ links }: { links: Link[] }) {
  return (
    <div className="rows cards">
      {links.map((l) => (
        <a key={l.name} className="row" href={l.url} target="_blank" rel="noopener noreferrer">
          <span className="what">
            <b>{l.name}</b>
            <small>{l.hint}</small>
          </span>
          <ArrowUpRight size={19} />
        </a>
      ))}
    </div>
  );
}

const VIEWS = [
  ['vuelos', 'Vuelos'], ['tierra', 'Tren, bus y coche'], ['alojamiento', 'Alojamiento'], ['planes', 'Qué hacer'], ['aire', 'Aire libre'], ['comida', 'Comer'], ['transporte', 'Moverse'], ['util', 'Trámites'],
] as const;
type View = (typeof VIEWS)[number][0];
const SAVE: Record<View, Kind> = { vuelos: 'vuelo', tierra: 'transporte', aire: 'actividad', alojamiento: 'alojamiento', planes: 'actividad', comida: 'comida', transporte: 'transporte', util: 'otro' };

/** Tope por noche cuando el viaje no tiene presupuesto. Son filtros de búsqueda, no precios reales. */
const NIGHT: Record<Level, number | undefined> = { barato: undefined, mochilero: 40, medio: 90, comodo: 180, lujo: undefined };
/** Con presupuesto, cada nivel aprieta o suelta el tope que sale de tu reparto. */
const STRETCH: Record<Level, number | undefined> = { barato: undefined, mochilero: 0.5, medio: 0.8, comodo: 1.2, lujo: undefined };

interface Form {
  tripId?: string;
  origin?: string;
  to: string;
  lat?: number;
  lon?: number;
  dest?: string;
  start?: string;
  end?: string;
  adults: number;
  level: Level;
  night?: number;
}
let kept: { form: Form; view: View; open: boolean } | undefined;

const nightFor = (level: Level, trip?: Trip) => {
  const cap = trip && nightlyCap(trip);
  const k = STRETCH[level];
  return cap && k ? Math.max(5, Math.round((cap * k) / 5) * 5) : NIGHT[level];
};
const fromTrip = (t: Trip): Form => ({
  tripId: t.id, origin: t.origin, to: t.destination, lat: t.lat, lon: t.lon, dest: t.airport, start: t.start, end: t.end, adults: t.travellers, level: t.level,
  night: nightFor(t.level, t),
});

export function Explore({ query }: { query: URLSearchParams }) {
  const settings = useSettings();
  const trips = useLive(async () => (await all('trips')).sort(sortTrips), ['trips'], []);
  const [form, setForm] = useState<Form>(kept?.form ?? { to: '', adults: 1, level: 'medio', night: NIGHT.medio });
  const [view, setView] = useState<View>(kept?.view ?? 'vuelos');
  const [open, setOpen] = useState(kept?.open ?? true);
  const [cities, setCities] = useState<{ from?: string }>({});
  const [saving, setSaving] = useState(false);
  const wanted = query.get('viaje');
  const wantedView = query.get('ver');

  useEffect(() => {
    if (!trips) return;
    const t = trips.find((x) => x.id === wanted);
    if (t) {
      setForm(fromTrip(t));
      setOpen(false);
    }
    const v = VIEWS.find(([x]) => x === wantedView)?.[0];
    if (v) setView(v);
    // Se aplica al llegar desde un viaje, no cada vez que cambia la lista.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!trips, wanted, wantedView]);
  useEffect(() => {
    kept = { form, view, open };
  }, [form, view, open]);
  const origin = form.origin ?? settings?.origin;
  useEffect(() => {
    void airport(origin).then((a) => setCities({ from: a?.city }));
  }, [origin]);
  if (!settings || !trips) return null;

  const trip = trips.find((t) => t.id === form.tripId);
  const up = (p: Partial<Form>) => setForm((f) => ({ ...f, ...p }));
  const currency = trip?.currency ?? settings.currency;
  // Con el viaje ya empezado se busca desde hoy; si terminó, sin fechas.
  const now = today();
  const over = !!form.start && (form.end ?? form.start) < now;
  const start = over ? undefined : form.start && form.start < now ? now : form.start;
  const end = over ? undefined : form.end;
  const q: Query = {
    from: cities.from, fromCode: origin, to: form.to.trim(), toCode: form.dest, start, end: end !== start ? end : undefined,
    adults: form.adults || 1, currency, level: form.level, maxNight: form.night,
  };
  const ready = q.to.length > 1;
  const links = { vuelos: flightLinks, tierra: landLinks, aire: outdoorLinks, alojamiento: stayLinks, planes: activityLinks, comida: foodLinks, transporte: transportLinks, util: essentialsLinks }[view];
  const found = ready ? links(q) : [];

  const ask = () => {
    const when = !start ? '' : end && end !== start ? ` (fechas: ${rangeLabel(start, end)})` : ` el ${dayLong(start)}`;
    const who = q.adults === 1 ? 'para 1 persona' : `para ${q.adults} personas`;
    const max = form.night ? `, hasta ${money(form.night, currency)} por noche` : '';
    const level = levelText(form.level);
    const cheap = form.level === 'barato';
    const [agentId, text] = {
      vuelos: ['vuelos', `Busca vuelos ${origin ? `desde ${origin} ` : ''}a ${q.to}${when} ${who}. ${level}. ${cheap ? 'Dame primero lo más barato, contando el equipaje,' : 'Dame opciones baratas, equilibradas y cómodas,'} con precios actuales.`],
      tierra: ['vuelos', `¿Cómo voy ${cities.from ? `de ${cities.from} ` : ''}a ${q.to} sin avión${when} ${who}? ${level}. Compara tren, autobús, coche y coche compartido: precio, duración y dónde comprar.`],
      aire: ['actividades', `Rutas de montaña y planes al aire libre cerca de ${q.to}${when} ${who}. ${level}. Dime distancia, desnivel, dificultad, cómo llegar y qué mirar antes de ir.`],
      alojamiento: ['alojamiento', `Busca alojamiento en ${q.to}${when} ${who}${max}. ${level}. ${cheap ? 'Dime las opciones concretas más baratas y qué pegas tienen.' : 'Dime la mejor zona y opciones concretas de distinto precio.'}`],
      planes: ['actividades', `¿Qué hacer en ${q.to}${when}? ${level}. ${cheap ? 'Empieza por lo que es gratis,' : 'Mezcla planes gratis y de pago,'} y di qué hay que reservar.`],
      comida: ['actividades', `¿Dónde comer en ${q.to}? ${level}. Dame sitios concretos, qué pedir y precio por persona.`],
      transporte: ['local', `¿Cómo me muevo por ${q.to} y cómo voy del aeropuerto al centro? Compara precio y tiempo.`],
      util: ['local', `¿Qué necesito para viajar a ${q.to}${when}? Documentos, vacunas, dinero, enchufes y seguridad.`],
    }[view] as [AgentId, string];
    draft.text = text;
    go(`/asistentes/${agentId}${trip ? `?viaje=${trip.id}` : ''}`);
  };
  const near = () =>
    navigator.geolocation?.getCurrentPosition(
      ({ coords }) => {
        up({ tripId: undefined, to: 'Cerca de mí', lat: coords.latitude, lon: coords.longitude, dest: undefined });
        setView('planes');
        setOpen(false);
      },
      () => toast('No tengo permiso para ver tu ubicación'),
    );

  return (
    <main className="screen">
      <header className="screen-head">
        <h1>Buscar</h1>
        {trips.length > 0 && (
          <TripPicker
            trips={trips}
            value={form.tripId}
            none="Búsqueda libre"
            onChange={(id) => {
              const t = trips.find((x) => x.id === id);
              if (t) {
                setForm(fromTrip(t));
                setOpen(false);
              } else {
                up({ tripId: undefined });
                setOpen(true);
              }
            }}
          />
        )}
      </header>

      {!open ? (
        <button type="button" className="hint" onClick={() => setOpen(true)}>
          <span>{trip?.emoji ?? '📍'}</span>
          <span>
            <b>{form.to}</b>
            <br />
            <span className="muted small">
              {rangeLabel(form.start, form.end)} · {form.adults === 1 ? '1 viajero' : `${form.adults} viajeros`}
            </span>
          </span>
          <ChevronDown size={18} />
        </button>
      ) : (
        <div className="search-form">
          <Field label="Destino">
            <CityInput
              value={form.to}
              placeholder="Ciudad o región"
              onChange={(to, p) => {
                up(p ? { to, lat: p.lat, lon: p.lon, dest: undefined } : { to, lat: undefined, lon: undefined, dest: undefined });
                if (p) void nearestAirport(p.lat, p.lon).then((a) => a && up({ dest: a.code }));
              }}
            />
          </Field>
          <div className="cols">
            <Field label="Sales de">
              <AirportInput key={form.tripId ?? 'libre'} code={origin} onChange={(a) => up({ origin: a?.code })} />
            </Field>
            <Field label="Llegas a">
              <AirportInput key={form.dest ?? '-'} code={form.dest} onChange={(a) => up({ dest: a?.code })} />
            </Field>
            <Field label="Ida">
              <input type="date" value={form.start ?? ''} onChange={(e) => up({ start: e.target.value || undefined, end: form.end && e.target.value > form.end ? undefined : form.end })} />
            </Field>
            <Field label="Vuelta">
              <input type="date" value={form.end ?? ''} min={form.start} onChange={(e) => up({ end: e.target.value || undefined })} />
            </Field>
          </div>
          <Field label="Viajeros">
            <NumberInput value={form.adults} onChange={(n) => up({ adults: Math.max(1, Math.round(n ?? 1)) })} />
          </Field>
          {!trip && 'geolocation' in navigator && (
            <button type="button" className="btn quiet" style={{ justifySelf: 'start' }} onClick={near}>
              <LocateFixed size={17} /> Ver qué hay cerca de mí
            </button>
          )}
        </div>
      )}

      <div className="chips" role="tablist" aria-label="Qué buscar" style={{ marginTop: 18 }}>
        {VIEWS.map(([v, label]) => (
          <button key={v} type="button" role="tab" className="chip" aria-selected={v === view} onClick={() => setView(v)}>
            {label}
          </button>
        ))}
      </div>

      {!ready ? (
        <Empty emoji="🔎" title="Elige un destino">
          <p>Preparo las búsquedas en cada web con tus fechas y tu presupuesto ya puestos.</p>
        </Empty>
      ) : (
        <>
          {view !== 'util' && view !== 'transporte' && view !== 'tierra' && view !== 'aire' && (
            <div className="levels" role="radiogroup" aria-label="Presupuesto" style={{ marginTop: 16 }}>
              {LEVELS.map((l) => (
                <button key={l} type="button" role="radio" aria-checked={l === form.level} onClick={() => up({ level: l, night: nightFor(l, trip) })}>
                  {LEVEL_LABEL[l]}
                </button>
              ))}
            </div>
          )}
          {view === 'alojamiento' && (
            <div style={{ marginTop: 14 }}>
              <Field label={`Precio máximo por noche (${currency})`} hint={trip && nightlyCap(trip) ? `Tu reparto da para ${money(nightlyCap(trip)!, currency, 0)} por noche.` : undefined}>
                <NumberInput value={form.night} placeholder="Sin límite" onChange={(night) => up({ night })} />
              </Field>
            </div>
          )}
          <button type="button" className="hint" style={{ margin: '16px 0', background: 'var(--accent-soft)' }} onClick={ask}>
            <Sparkles size={19} style={{ color: 'var(--accent)' }} />
            <span>
              <b>Que lo busque un asistente</b>
              <br />
              <span className="muted small">Con tus fechas, tu nivel y tu presupuesto</span>
            </span>
            <ArrowUpRight size={18} />
          </button>
          {view === 'vuelos' && found.length === 0 && <p className="muted">Pon el aeropuerto de salida para preparar la búsqueda.</p>}
          {view === 'vuelos' && found.length === 1 && <p className="muted small" style={{ marginBottom: 10 }}>Con fechas y los dos aeropuertos aparecen también Skyscanner y Kayak.</p>}
          <LinkRows links={found} />
          {trip && (
            <button type="button" className="new" style={{ marginTop: 8 }} onClick={() => setSaving(true)}>
              <Plus size={18} /> Guardar en {trip.title} lo que has encontrado
            </button>
          )}
          {view === 'planes' && form.lat !== undefined && form.lon !== undefined && (
            <section className="section">
              <div className="section-head">
                <h2>Sitios que ver</h2>
              </div>
              <Sights lat={form.lat} lon={form.lon} trip={trip} />
            </section>
          )}
        </>
      )}
      {saving && trip && <ItemSheet trip={trip} preset={{ kind: SAVE[view], date: view === 'vuelos' || view === 'alojamiento' ? trip.start : undefined, endDate: view === 'alojamiento' ? trip.end : undefined }} onClose={() => setSaving(false)} />}
    </main>
  );
}
