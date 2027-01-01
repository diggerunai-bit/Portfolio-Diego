import { ChevronRight, CirclePlay, Database, Download, ExternalLink, FolderArchive, Info, Plane, RefreshCw, ShieldCheck, Sparkles, SunMoon, SwatchBook, Upload, Wand2, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { testKey } from '../lib/agents';
import { MODELS } from '../lib/models';
import { currencies, currencyName } from '../lib/api';
import { exportBackup, importBackup } from '../lib/backup';
import { today } from '../lib/dates';
import { DESKTOP, DEVICE, shell } from '../lib/device';
import { all, saveSettings, useSettings } from '../lib/db';
import { addDemo } from '../lib/demo';
import { bytes, shareFile } from '../lib/media';
import type { Settings as SettingsData, Style, Theme } from '../lib/types';
import { AirportInput, CityInput, Confirm, Field, go, Oops, Page, Presence, Seg, Sheet, toast } from '../ui/base';
import { testYoutube } from '../lib/videos';
import { canInstall, install, isInstalled } from '../ui/install';
import { applyUpdate, BUILT, checkUpdate, useUpdate } from '../ui/update';

const PREVIEW: Record<Style, { name: string; theme: string }> = {
  portada: { name: 'Portada', theme: 'light' },
  pagina: { name: 'Página', theme: 'light' },
  salidas: { name: 'Salidas', theme: 'dark' },
};
const Lines = ({ rows }: { rows: [string, string, string][] }) => (
  <>
    {rows.map(([k, a, b]) => (
      <div key={b} className="ln">
        {a ? <span className="num" style={{ color: 'var(--accent)' }}>{a}</span> : <span className="dot" style={{ background: `var(--k-${k})` }} />}
        <span>{b}</span>
      </div>
    ))}
  </>
);
const Scenery = ({ h }: { h: number }) => (
  <svg viewBox="0 0 100 70" preserveAspectRatio="xMidYMid slice" style={{ display: 'block', width: '100%', height: h }}>
    <rect width="100" height="70" fill="#b794f6" />
    <circle cx="72" cy="20" r="6" fill="#ffffff" />
    <path d="M0 40Q30 26 58 36T100 30V70H0Z" fill="#9a6eea" />
    <path d="M0 54L14 44 26 52 40 40 54 52 70 42 84 52 100 44V70H0Z" fill="#5f2cc4" />
  </svg>
);

export function StylePicker({ value, onChange }: { value: Style; onChange: (s: Style) => void }) {
  return (
    <div className="styles" role="radiogroup" aria-label="Aspecto">
      {(Object.keys(PREVIEW) as Style[]).map((s) => (
        <button key={s} type="button" role="radio" className="style-opt" aria-checked={s === value} onClick={() => onChange(s)}>
          <span className="phone" data-style={s} data-theme={PREVIEW[s].theme} aria-hidden>
            <div className="mini">
              {s === 'portada' && (
                <>
                  <div className="pic">
                    <Scenery h={88} />
                    <div className="ttl" style={{ position: 'absolute', left: 8, bottom: 6, color: '#fff' }}>Lisboa</div>
                  </div>
                  <div style={{ paddingTop: 8, display: 'grid', gap: 4 }}>
                    {[['vuelo', 'Vuelo de ida'], ['alojamiento', 'Alfama'], ['actividad', 'Mirador']].map(([k, t]) => (
                      <div key={k} className="ln" style={{ background: 'var(--soft)', borderRadius: 6, border: 0, padding: '5px 6px' }}>
                        <span className="dot" style={{ background: `var(--k-${k})` }} /> {t}
                      </div>
                    ))}
                  </div>
                </>
              )}
              {s === 'pagina' && (
                <>
                  <div className="pic">
                    <Scenery h={34} />
                  </div>
                  <div style={{ fontSize: 17, margin: '-9px 0 3px', position: 'relative' }}>🚋</div>
                  <div className="ttl" style={{ marginBottom: 5 }}>Lisboa</div>
                  <div style={{ color: 'var(--ink-2)', marginBottom: 6 }}>5 – 10 jun</div>
                  <Lines rows={[['vuelo', '', 'Vuelo de ida'], ['alojamiento', '', 'Alfama'], ['actividad', '', 'Mirador'], ['comida', '', 'Mouraria']]} />
                </>
              )}
              {s === 'salidas' && (
                <>
                  <div className="num" style={{ color: 'var(--accent)', fontSize: 13, padding: '22px 0 4px' }}>MAD→LIS</div>
                  <div className="ttl" style={{ fontSize: 10, marginBottom: 8 }}>Lisboa</div>
                  <Lines rows={[['vuelo', '08:35', 'Vuelo'], ['alojamiento', '15:00', 'Alfama'], ['actividad', '19:30', 'Mirador'], ['comida', '21:00', 'Cena']]} />
                </>
              )}
            </div>
          </span>
          {PREVIEW[s].name}
        </button>
      ))}
    </div>
  );
}

const PAGES = { aspecto: 'Aspecto', ia: 'Asistentes de IA', youtube: 'Vídeos de YouTube', viajes: 'Para tus viajes', datos: 'Tus datos', version: 'Versión de la app', creditos: 'Créditos' } as const;
type SubPage = keyof typeof PAGES;
const isPage = (p?: string | null): p is SubPage => !!p && Object.hasOwn(PAGES, p);

export function SettingsScreen({ page, query }: { page?: string; query: URLSearchParams }) {
  const s = useSettings();
  // Direcciones de antes, que llevaban a un trozo de la página.
  const old = query.get('ver');
  useEffect(() => {
    if (isPage(old)) go(`/ajustes/${old}`, true);
  }, [old]);
  if (!s) return null;
  if (!isPage(page)) return <Menu s={s} />;
  return (
    <Page title={PAGES[page]} up="/ajustes">
      {page === 'aspecto' && <Look s={s} />}
      {page === 'ia' && <Ai s={s} />}
      {page === 'youtube' && <YoutubeForm saved={s.youtubeKey} />}
      {page === 'viajes' && <Mine s={s} />}
      {page === 'datos' && <Data />}
      {page === 'version' && <Version />}
      {page === 'creditos' && <Credits />}
    </Page>
  );
}

const Line = ({ to, icon: I, children, now, fresh }: { to: SubPage; icon: LucideIcon; children?: ReactNode; /** Cómo está ahora. */ now?: string; fresh?: boolean }) => (
  <a className="row" href={`#/ajustes/${to}`}>
    <span className="tile">
      <I size={18} aria-hidden />
    </span>
    <span className="what">
      <b>{children ?? PAGES[to]}</b>
    </span>
    {now && <span className={fresh ? 'tag accent' : 'now'}>{now}</span>}
    <ChevronRight size={18} />
  </a>
);

function Menu({ s }: { s: SettingsData }) {
  const fresh = useUpdate();
  return (
    <main className="screen">
      <header className="screen-head">
        <SecretTitle text={s.secret} />
      </header>
      {!isInstalled() && <InstallCard />}
      <div className="rows cards">
        <Line to="aspecto" icon={SwatchBook} now={PREVIEW[s.style].name} />
        <Line to="viajes" icon={Plane} now={[s.origin, s.currency].filter(Boolean).join(' · ')} />
      </div>
      <h2 className="list-title">Conexiones</h2>
      <div className="rows cards">
        <Line to="ia" icon={Sparkles} now={s.apiKey ? 'Conectados' : 'Sin clave'} />
        <Line to="youtube" icon={CirclePlay} now={s.youtubeKey ? 'Conectado' : 'Sin clave'} />
      </div>
      <h2 className="list-title">Bitácora</h2>
      <div className="rows cards">
        <Line to="datos" icon={Database}>
          Tus datos y copias
        </Line>
        <Line to="version" icon={RefreshCw} now={fresh ? 'Hay una nueva' : undefined} fresh={fresh} />
        <Line to="creditos" icon={Info} />
        <button type="button" className="row" onClick={() => void addDemo().then((id) => go(`/viaje/${id}`))}>
          <span className="tile">
            <Wand2 size={18} aria-hidden />
          </span>
          <span className="what">
            <b>Añadir el viaje de ejemplo</b>
          </span>
        </button>
      </div>
    </main>
  );
}

function Look({ s }: { s: SettingsData }) {
  return (
    <>
      <StylePicker value={s.style} onChange={(style) => void saveSettings({ style })} />
      <h2 className="list-title">
        <SunMoon size={15} aria-hidden /> Tema
      </h2>
      {s.style === 'salidas' ? (
        <p className="muted">Salidas es siempre oscuro, como el panel del aeropuerto.</p>
      ) : (
        <Seg<Theme>
          label="Tema"
          value={s.theme}
          options={[{ id: 'auto', label: 'Automático' }, { id: 'light', label: 'Claro' }, { id: 'dark', label: 'Oscuro' }]}
          onChange={(theme) => void saveSettings({ theme })}
        />
      )}
    </>
  );
}

function Ai({ s }: { s: SettingsData }) {
  return (
    <>
      <KeyForm saved={s.apiKey} />
      <div style={{ marginTop: 20 }}>
        <Field
          label="Modelo"
          hint={
            s.engine === 'auto'
              ? 'En cada pregunta usa lo más barato que la resuelva bien: Haiku para casi todo y Sonnet para itinerarios, visados y lo que pide más cuidado.'
              : 'Todas las preguntas irán a este modelo.'
          }
        >
          <select value={s.engine} onChange={(e) => void saveSettings({ engine: e.target.value })}>
            <option value="auto" label="Automático · Gasta lo mínimo" />
            {MODELS.map((m) => (
              <option key={m.id} value={m.id} label={`${m.name} · ${m.hint}`} />
            ))}
          </select>
        </Field>
      </div>
    </>
  );
}

function Mine({ s }: { s: SettingsData }) {
  return (
    <>
      <p className="muted" style={{ marginBottom: 18 }}>
        Con esto, los viajes nuevos y las búsquedas ya salen rellenos.
      </p>
      <div className="form">
        <Field label="Tu aeropuerto">
          <AirportInput code={s.origin} onChange={(a) => void saveSettings({ origin: a?.code })} />
        </Field>
        <Field label="Tu ciudad, para tren, bus y coche" hint="Si la dejas vacía uso la de tu aeropuerto.">
          <BaseCity base={s.base} />
        </Field>
        <Field label="Tu moneda">
          <select value={s.currency} onChange={(e) => void saveSettings({ currency: e.target.value })}>
            {currencies().map((c) => (
              <option key={c} value={c} label={`${c} · ${currencyName(c)}`} />
            ))}
          </select>
        </Field>
      </div>
    </>
  );
}

function Credits() {
  return (
    <>
      <p className="muted">
        Precios de vuelos de Kiwi.com y lastminute.com y de alojamiento de trivago y lastminute.com. Actividades de GuruWalk. Vídeos de YouTube. Horarios de tren y autobús de{' '}
        <a className="link" href="https://transitous.org/sources/" target="_blank" rel="noopener noreferrer">
          Transitous
        </a>
        . Mapas, carreteras y rutas de{' '}
        <a className="link" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
          OpenStreetMap
        </a>{' '}
        (
        <a className="link" href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener noreferrer">
          corregir el mapa
        </a>
        ), con servidores de FOSSGIS y Private.coffee. Tiempo de Open-Meteo (CC BY 4.0). Textos y fotos de Wikipedia y Wikivoyage (CC BY-SA). Cambio de moneda de{' '}
        <a className="link" href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer">
          Exchange Rate API
        </a>{' '}
        y Frankfurter. Aeropuertos de OurAirports.
      </p>
      <p className="muted" style={{ marginTop: 14 }}>
        App libre y sin ánimo de lucro.{' '}
        <a className="link" href="https://github.com/diggerunai-bit/Portfolio-Diego" target="_blank" rel="noopener noreferrer">
          Código y contacto
        </a>
      </p>
    </>
  );
}

/** Cinco toques seguidos en el título abren un hueco para una frase que solo está en este móvil. */
function SecretTitle({ text }: { text?: string }) {
  const taps = useRef<number[]>([]);
  const [mode, setMode] = useState<'ver' | 'escribir'>();
  const [draft, setDraft] = useState('');
  const write = () => {
    setDraft(text ?? '');
    setMode('escribir');
  };
  const tap = () => {
    const now = Date.now();
    taps.current = [...taps.current.filter((t) => now - t < 2000), now];
    if (taps.current.length < 5) return;
    taps.current = [];
    if (text) setMode('ver');
    else write();
  };
  return (
    <>
      <h1 onClick={tap} style={{ userSelect: 'none', WebkitUserSelect: 'none', touchAction: 'manipulation' }}>
        Ajustes
      </h1>
      <Presence>{mode && (
        <Sheet
          title="Secreto"
          onClose={() => setMode(undefined)}
          footer={
            mode === 'ver' ? (
              <button type="button" className="btn" onClick={write}>
                Cambiar
              </button>
            ) : (
              <button type="button" className="btn primary" onClick={() => void saveSettings({ secret: draft.trim() || undefined }).then(() => setMode(draft.trim() ? 'ver' : undefined))}>
                Guardar
              </button>
            )
          }
        >
          {mode === 'ver' ? (
            <p className="secret">{text}</p>
          ) : (
            <Field label="Tu frase" hint={`Solo se guarda en este ${DEVICE}. Déjalo vacío para borrarla.`}>
              <textarea value={draft} rows={3} maxLength={500} onChange={(e) => setDraft(e.target.value)} />
            </Field>
          )}
        </Sheet>
      )}</Presence>
    </>
  );
}

export function InstallCard() {
  const [, tick] = useState(0);
  useEffect(() => {
    const on = () => tick((n) => n + 1);
    addEventListener('beforeinstallprompt', on);
    return () => removeEventListener('beforeinstallprompt', on);
  }, []);
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return (
    <div className="card" style={{ marginBottom: 24 }}>
      <h3>Instala Bitácora en el móvil</h3>
      <p>
        {ios
          ? 'En Safari, toca Compartir y luego «Añadir a pantalla de inicio». Ábrela siempre desde ese icono: así el iPhone no borra tus fotos.'
          : canInstall()
            ? 'Tendrá su propio icono y se abrirá a pantalla completa, también sin conexión.'
            : 'En Chrome, abre el menú ⋮ y toca «Instalar aplicación» o «Añadir a pantalla de inicio».'}
      </p>
      {canInstall() && (
        <div className="row-btns">
          <button type="button" className="btn primary" onClick={() => void install().then(() => tick((n) => n + 1))}>
            Instalar
          </button>
        </div>
      )}
    </div>
  );
}

function KeyForm({ saved }: { saved?: string }) {
  const [key, set] = useState('');
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  if (saved)
    return (
      <div className="card">
        <p>
          Conectada con la clave que acaba en <b className="num">{saved.slice(-4)}</b>. Se guarda solo en este {DEVICE} y no sale en las copias de seguridad.
        </p>
        <div className="row-btns">
          <button
            type="button"
            className="btn sm"
            disabled={state.busy}
            onClick={async () => {
              setState({ busy: true });
              const e = await testKey(saved);
              setState({ error: e ?? undefined });
              if (!e) toast('La clave funciona');
            }}
          >
            {state.busy ? 'Probando…' : 'Probar'}
          </button>
          <button type="button" className="btn sm" onClick={() => void saveSettings({ apiKey: undefined })}>
            Quitar
          </button>
        </div>
        {state.error && <p className="failed">{state.error}</p>}
      </div>
    );
  return (
    <form
      className="card"
      onSubmit={async (e) => {
        e.preventDefault();
        const k = key.trim();
        if (!k) return;
        setState({ busy: true });
        const error = await testKey(k);
        setState({ error: error ?? undefined });
        if (error) return;
        await saveSettings({ apiKey: k });
        toast('Asistentes conectados');
      }}
    >
      <p>
        Sin clave, los asistentes preparan la pregunta y la abres en la app de Claude, con tu plan. Con una clave contestan aquí dentro y guardan cosas en tu viaje.
      </p>
      <p>Los planes Max, Ultra y Team incluyen crédito mensual para la clave:</p>
      <ol>
        <li>
          En el navegador, escribe <b>claude.ai/settings/billing</b>. En «API credits» (créditos de API), vincula tu consola de Claude.
        </li>
        <li>
          Crea una clave en esa misma consola:{' '}
          <a className="link" href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener noreferrer">
            abrir la consola <ExternalLink size={14} aria-hidden />
          </a>
        </li>
        <li>Pégala aquí abajo.</li>
      </ol>
      <p>
        Free y Pro no lo incluyen: hay que comprar saldo en la consola. Si dejas apagada la recarga automática, al acabarse el crédito los asistentes se paran y no se cobra nada más.
      </p>
      <Field label="Clave de Claude">
        <input
          type="password"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="sk-ant-…"
          value={key}
          onChange={(e) => {
            setState({});
            set(e.target.value);
          }}
        />
      </Field>
      <Oops text={state.error} />
      <button type="submit" className="btn primary" disabled={state.busy || !key.trim()}>
        {state.busy ? 'Comprobando…' : 'Conectar'}
      </button>
    </form>
  );
}

/** Opcional: con una clave gratuita de Google, los vídeos más vistos salen dentro de cada viaje. */
function YoutubeForm({ saved }: { saved?: string }) {
  const [key, set] = useState('');
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  const legal = (
    <p className="muted small">
      Al usarlo aceptas las{' '}
      <a className="link" href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer">
        condiciones de YouTube
      </a>{' '}
      y la{' '}
      <a className="link" href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">
        privacidad de Google
      </a>
      , que recibe el nombre del destino.
    </p>
  );
  if (saved)
    return (
      <div className="card">
        <p>
          Conectado con la clave que acaba en <b className="num">{saved.slice(-4)}</b>. Se guarda solo en este {DEVICE} y no sale en las copias de seguridad.
        </p>
        <div className="row-btns">
          <button type="button" className="btn sm" onClick={() => void saveSettings({ youtubeKey: undefined })}>
            Quitar
          </button>
        </div>
        {legal}
      </div>
    );
  return (
    <form
      className="card"
      onSubmit={async (e) => {
        e.preventDefault();
        const k = key.trim();
        if (!k) return;
        setState({ busy: true });
        const error = await testYoutube(k);
        setState({ error: error ?? undefined });
        if (error) return;
        await saveSettings({ youtubeKey: k });
        toast('YouTube conectado');
      }}
    >
      <p>Es opcional y gratis. Con una clave de Google, cada viaje enseña aquí dentro los vídeos con más visitas. Da para unas 100 búsquedas al día.</p>
      <ol>
        <li>
          Entra con tu cuenta de Google, crea un proyecto si te lo pide y toca «Habilitar»:{' '}
          <a className="link" href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener noreferrer">
            abrir YouTube Data API v3 <ExternalLink size={14} aria-hidden />
          </a>
        </li>
        <li>
          Toca «Crear credenciales» y elige «Clave de API»:{' '}
          <a className="link" href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer">
            abrir credenciales <ExternalLink size={14} aria-hidden />
          </a>
          . Si te deja restringirla, elige solo «YouTube Data API v3».
        </li>
        <li>Copia la clave y pégala aquí abajo.</li>
      </ol>
      <Field label="Clave de YouTube">
        <input
          type="password"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="AIza…"
          value={key}
          onChange={(e) => {
            setState({});
            set(e.target.value);
          }}
        />
      </Field>
      <Oops text={state.error} />
      <button type="submit" className="btn primary" disabled={state.busy || !key.trim()}>
        {state.busy ? 'Comprobando…' : 'Conectar YouTube'}
      </button>
      {legal}
    </form>
  );
}

function Data() {
  const [info, setInfo] = useState<{ usage: number; quota: number; safe: boolean }>();
  const [busy, setBusy] = useState<{ what: string; p: number }>();
  const [ready, setReady] = useState<Blob>();
  const [ask, setAsk] = useState<File>();
  const load = async () => {
    const e = await navigator.storage?.estimate?.();
    setInfo({ usage: e?.usage ?? 0, quota: e?.quota ?? 0, safe: (await navigator.storage?.persisted?.()) ?? false });
  };
  useEffect(() => void load(), []);
  const run = async (what: string, fn: (p: (n: number) => void) => Promise<void>) => {
    setBusy({ what, p: 0 });
    try {
      await fn((p) => setBusy({ what, p }));
    } catch (e) {
      toast(e instanceof Error ? e.message : 'No se ha podido completar');
    }
    setBusy(undefined);
    void load();
  };
  const restore = (f: File) =>
    run('Restaurando', async (p) => {
      const n = await importBackup(f, p);
      toast(n === 1 ? '1 viaje restaurado' : `${n} viajes restaurados`);
    });
  const make = (videos: boolean) => run('Preparando la copia', async (p) => {
      const { blob, lost } = await exportBackup(videos, p);
      setReady(blob);
      if (lost) toast(lost === 1 ? 'Un archivo no se ha podido leer y no va en la copia' : `${lost} archivos no se han podido leer y no van en la copia`);
    });
  const used = info && info.quota > 0 ? Math.min(1, info.usage / info.quota) : 0;
  return (
    <>
      <p className="muted">Todo se guarda en este {DEVICE}, sin cuenta ni nube. {DESKTOP ? 'Si se estropea, se pierde' : 'Si pierdes el móvil o desinstalas la app, se pierde'}: haz una copia de vez en cuando.{DESKTOP && ' Para traer los viajes del móvil, haz allí una copia en Ajustes, pásala a este ordenador y restáurala aquí.'}</p>
      {info && info.usage > 0 && (
        <div className="card" style={{ marginTop: 18 }}>
          <p>
            Ocupa <b className="num">{bytes(info.usage)}</b>
            {info.quota > 0 && ` de ${bytes(info.quota)} disponibles`}
          </p>
          <div className="bar">
            <i style={{ width: `${Math.max(1.5, used * 100)}%` }} />
          </div>
          {!info.safe && !DESKTOP && (
            <button
              type="button"
              className="btn sm"
              style={{ justifySelf: 'start' }}
              onClick={() =>
                void navigator.storage?.persist?.().then((ok) => {
                  toast(ok ? 'El sistema ya no borrará tus datos' : 'Instala la app para poder protegerlos');
                  void load();
                })
              }
            >
              <ShieldCheck size={16} /> Proteger del borrado automático
            </button>
          )}
        </div>
      )}
      <h2 className="list-title">Copia de seguridad</h2>
      {busy ? (
        <div style={{ display: 'grid', gap: 8 }} role="status">
          <span className="small muted">{busy.what}…</span>
          <div className="bar">
            <i style={{ width: `${busy.p * 100}%` }} />
          </div>
        </div>
      ) : ready ? (
        <div className="row-btns">
          {/* El menú de compartir exige un toque reciente, por eso va en un segundo paso. */}
          <button type="button" className="btn primary" onClick={() => void shareFile(ready, `bitacora-${today()}.zip`).then(() => setReady(undefined))}>
            <Download size={17} /> Guardar copia ({bytes(ready.size)})
          </button>
          <button type="button" className="btn quiet" onClick={() => setReady(undefined)}>
            Cancelar
          </button>
        </div>
      ) : (
        <div className="rows cards">
          <button type="button" className="row" onClick={() => void make(true)}>
            <span className="tile">
              <FolderArchive size={18} aria-hidden />
            </span>
            <span className="what">
              <b>Copia completa</b>
              <small>Viajes, fotos, vídeos y documentos</small>
            </span>
          </button>
          <button type="button" className="row" onClick={() => void make(false)}>
            <span className="tile">
              <Download size={18} aria-hidden />
            </span>
            <span className="what">
              <b>Copia sin vídeos</b>
              <small>Ocupa mucho menos</small>
            </span>
          </button>
          <label className="row">
            <span className="tile">
              <Upload size={18} aria-hidden />
            </span>
            <span className="what">
              <b>Restaurar</b>
              <small>Desde un archivo .zip de Bitácora</small>
            </span>
            <input
              type="file"
              accept=".zip,application/zip"
              className="sr"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void all('trips').then((t) => (t.length ? setAsk(f) : restore(f)));
              }}
            />
          </label>
        </div>
      )}
      <Presence>
        {ask && (
          <Confirm
            title="¿Restaurar esta copia?"
            text="Los viajes que también estén en la copia volverán a como estaban entonces. Los demás no cambian."
            action="Restaurar"
            onClose={() => setAsk(undefined)}
            onYes={() => void restore(ask)}
          />
        )}
      </Presence>
    </>
  );
}

/** Qué versión se está usando, y un botón para no tener que esperar al aviso. */
function Version() {
  const [said, setSaid] = useState<Awaited<ReturnType<typeof checkUpdate>> | 'mirando'>();
  const fresh = useUpdate();
  const there = fresh || said === 'nueva';
  if (DESKTOP)
    return (
      <div className="card">
        <p>
          Tienes la <b>{shell?.version}</b>, del {BUILT.toLocaleString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })}.
        </p>
        <p className="muted">La versión de ordenador no se actualiza sola: se instala la nueva encima y tus viajes se conservan.</p>
      </div>
    );
  return (
    <div className="card">
      <p>
        Tienes la del <b>{BUILT.toLocaleString('es-ES', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}</b>.
      </p>
      <p role="status" className={there ? undefined : 'muted'}>
        {there
          ? 'Hay una versión nueva, ya descargada.'
          : said === 'igual'
            ? 'Es la última.'
            : said === 'fallo'
              ? 'No he podido comprobar si hay otra. Mira si tienes conexión.'
              : 'La app se actualiza sola al abrirla. Aquí puedes comprobarlo sin esperar.'}
      </p>
      <div className="row-btns">
        {there ? (
          <button type="button" className="btn primary" onClick={applyUpdate}>
            Actualizar ahora
          </button>
        ) : (
          <button type="button" className="btn" disabled={said === 'mirando'} onClick={() => (setSaid('mirando'), void checkUpdate().then(setSaid))}>
            <RefreshCw size={17} className={said === 'mirando' ? 'spin' : undefined} /> {said === 'mirando' ? 'Buscando…' : 'Buscar versión nueva'}
          </button>
        )}
      </div>
    </div>
  );
}

/** Lo escrito vale cuando se elige una ciudad de la lista; vaciarlo la quita. */
function BaseCity({ base }: { base: SettingsData['base'] }) {
  const [name, setName] = useState(base?.name ?? '');
  return (
    <CityInput
      aria-label="Tu ciudad, para tren, bus y coche"
      value={name}
      placeholder="Ciudad o pueblo"
      onChange={(text, p) => {
        setName(p?.name ?? text);
        if (p) void saveSettings({ base: { name: p.name, lat: p.lat, lon: p.lon } });
        else if (!text) void saveSettings({ base: undefined });
      }}
    />
  );
}
