import { Check, ExternalLink, Landmark, Plus } from 'lucide-react';
import { useState } from 'react';
import { guide, sights, sky, useAsync, weather } from '../lib/api';
import { dayShort, weekday } from '../lib/dates';
import { essentialsLinks } from '../lib/links';
import type { Sight, Trip } from '../lib/types';
import { Loading, Md, Pic } from '../ui/base';
import { LinkRows } from './Explore';
import { saveIdea } from './Trip';

const WEATHER_NOTE = {
  prevision: 'Previsión',
  historico: 'Aún es pronto para la previsión. Esto es lo que hizo en esas fechas el último año',
  pasado: 'El tiempo que hizo',
};

export function Weather({ trip }: { trip: Trip }) {
  const has = trip.lat !== undefined && trip.lon !== undefined;
  const w = useAsync(() => weather(trip.lat!, trip.lon!, trip.start, trip.end), has ? `${trip.lat},${trip.lon},${trip.start},${trip.end}` : undefined);
  if (!has) return null;
  return (
    <section>
      <div className="section-head">
        <h2>El tiempo</h2>
      </div>
      {!w.data && <Loading what="el tiempo" like="tiempo" error={w.error} retry={w.retry} />}
      {w.data && (
        <>
          <p className="muted small" style={{ marginBottom: 10 }}>
            {WEATHER_NOTE[w.data.kind]}
          </p>
          <div className="weather">
            {w.data.days.map((d) => {
              const [icon, label] = sky(d.code);
              return (
                <div key={d.date}>
                  <small>{w.data!.kind === 'prevision' ? `${weekday(d.date)} ${+d.date.slice(8)}` : dayShort(d.date)}</small>
                  <span className="ico" role="img" aria-label={label}>
                    {icon}
                  </span>
                  <b className="num">{d.max}°</b>
                  <small className="num">{d.min}°</small>
                  <small className="num">{w.data!.kind === 'prevision' ? `${d.rain} %` : `${d.rain} mm`}</small>
                </div>
              );
            })}
          </div>
          <p className="muted small" style={{ marginTop: 8 }}>
            Datos de{' '}
            <a className="link" href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">
              Open-Meteo
            </a>
          </p>
        </>
      )}
    </section>
  );
}

export function Sights({ lat, lon, trip }: { lat: number; lon: number; trip?: Trip }) {
  const s = useAsync(() => sights(lat, lon, trip?.destination), `${lat.toFixed(3)},${lon.toFixed(3)}`);
  const [n, more] = useState(8);
  const [added, setAdded] = useState<string[]>([]);
  if (!s.data) return <Loading what="los sitios cercanos" error={s.error} retry={s.retry} />;
  if (!s.data.length) return <p className="muted">No hay sitios destacados cerca de aquí en Wikipedia.</p>;
  const add = (x: Sight) => {
    if (!trip) return;
    setAdded((a) => [...a, x.title]);
    void saveIdea(trip, { title: x.title, place: x.title, lat: x.lat, lon: x.lon, link: x.url }).catch(() => setAdded((a) => a.filter((t) => t !== x.title)));
  };
  return (
    <>
      <div className="sights">
        {s.data.slice(0, n).map((x) => (
          <div key={x.title} className="sight">
            <span className="thumb"><Pic src={x.thumb} loading="lazy" other={<Landmark size={24} />} /></span>
            <a href={x.url} target="_blank" rel="noopener noreferrer">
              <b>{x.title}</b>
              <small>{x.description}</small>
            </a>
            {trip && (
              <button type="button" className="icon-btn" disabled={added.includes(x.title)} aria-label={`Añadir ${x.title} al plan`} onClick={() => add(x)}>
                {added.includes(x.title) ? <Check size={20} className="pop-in" /> : <Plus size={20} />}
              </button>
            )}
          </div>
        ))}
      </div>
      {n < s.data.length && (
        <button type="button" className="btn wide" style={{ marginTop: 12 }} onClick={() => more(n + 12)}>
          Ver más
        </button>
      )}
      <p className="muted small" style={{ marginTop: 10 }}>
        Los más citados en Wikipedia a menos de 10 km
      </p>
    </>
  );
}

export function GuideTab({ trip }: { trip: Trip }) {
  const g = useAsync(() => guide(trip.destination), trip.destination);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Weather trip={trip} />
      {trip.lat !== undefined && trip.lon !== undefined && (
        <section className="section">
          <div className="section-head">
            <h2>Qué ver</h2>
          </div>
          <Sights lat={trip.lat} lon={trip.lon} trip={trip} />
        </section>
      )}
      <section className="section">
        <div className="section-head">
          <h2>Sobre {trip.destination}</h2>
        </div>
        {g.data === undefined ? (
          <Loading what="la guía" like="texto" error={g.error} retry={g.retry} />
        ) : g.data === null ? (
          <p className="muted">No hay guía de este destino. Pregunta al guía local desde Asistentes.</p>
        ) : (
          <>
            <div className={open || g.data.text.length < 700 ? '' : 'clip'}>
              <Md>{g.data.text}</Md>
            </div>
            <div className="row-btns" style={{ marginTop: 12 }}>
              {!open && g.data.text.length >= 700 && (
                <button type="button" className="btn sm" onClick={() => setOpen(true)}>
                  Seguir leyendo
                </button>
              )}
              <a className="btn sm" href={g.data.url} target="_blank" rel="noopener noreferrer">
                {g.data.source} (CC BY-SA) <ExternalLink size={14} />
              </a>
            </div>
          </>
        )}
      </section>
      <section className="section">
        <div className="section-head">
          <h2>Antes de salir</h2>
        </div>
        <LinkRows links={essentialsLinks({ to: trip.destination, adults: trip.travellers, currency: trip.currency, level: trip.level })} />
      </section>
    </>
  );
}
