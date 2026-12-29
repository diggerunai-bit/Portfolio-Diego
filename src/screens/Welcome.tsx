import { useState } from 'react';
import { currencies, currencyName } from '../lib/api';
import { saveSettings } from '../lib/db';
import { addDemo } from '../lib/demo';
import type { Settings, Style } from '../lib/types';
import { AirportInput, Field, go } from '../ui/base';
import { StylePicker } from './Settings';

const ABOUT: Record<Style, string> = {
  portada: 'Tus fotos mandan. Portadas grandes y tarjetas.',
  pagina: 'Como una libreta. Blanco, listas y poco más.',
  salidas: 'Como el panel del aeropuerto. Oscuro, con horas y códigos en primer plano.',
};

export function Welcome({ settings }: { settings: Settings }) {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const finish = async (demo: boolean) => {
    setBusy(true);
    const id = demo ? await addDemo() : undefined;
    go(id ? `/viaje/${id}` : '/', true);
    await saveSettings({ ready: true });
  };
  return (
    <main className="welcome">
      {step === 0 ? (
        <>
          <header>
            <h1>¿Cómo quieres ver tus viajes?</h1>
            <p>Elige un aspecto. Puedes cambiarlo cuando quieras en Ajustes.</p>
          </header>
          <StylePicker value={settings.style} onChange={(style) => void saveSettings({ style })} />
          <p aria-live="polite">{ABOUT[settings.style]}</p>
          <span className="grow" />
          <button type="button" className="btn primary wide" onClick={() => setStep(1)}>
            Seguir
          </button>
        </>
      ) : (
        <>
          <header>
            <h1>¿Desde dónde sales?</h1>
            <p>Así las búsquedas de vuelos llegan ya rellenas.</p>
          </header>
          <div className="form">
            <Field label="Tu aeropuerto">
              <AirportInput code={settings.origin} onChange={(a) => void saveSettings({ origin: a?.code })} />
            </Field>
            <Field label="Tu moneda">
              <select value={settings.currency} onChange={(e) => void saveSettings({ currency: e.target.value })}>
                {currencies().map((c) => (
                  <option key={c} value={c} label={`${c} · ${currencyName(c)}`} />
                ))}
              </select>
            </Field>
          </div>
          <span className="grow" />
          <div style={{ display: 'grid', gap: 10 }}>
            <button type="button" className="btn primary wide" disabled={busy} onClick={() => void finish(false)}>
              Empezar
            </button>
            <button type="button" className="btn wide" disabled={busy} onClick={() => void finish(true)}>
              Empezar con un viaje de ejemplo
            </button>
          </div>
        </>
      )}
    </main>
  );
}
