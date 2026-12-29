import { ArrowLeft, ArrowUp, ChevronRight, Copy, ExternalLink, FileText, Globe, KeyRound, Paperclip, Square, Trash2, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { agent, AGENTS, canImprove, canRetry, dropChat, improve, liveChat, newChat, openChat, retry, send, stopChat, undoAction, type Attachment, type Live } from '../lib/agents';
import { all, get, put, useLive, useSettings } from '../lib/db';
import { claudeUrl, handoffText, suggestion } from '../lib/handoff';
import { shrink } from '../lib/media';
import { modelName } from '../lib/models';
import type { AgentId, ChatTurn } from '../lib/types';
import { Empty, go, Md, Sheet, toast, TripPicker } from '../ui/base';
import { sortTrips } from './Trips';

/** Pregunta preparada desde otra pantalla. */
export const draft: { text: string } = { text: '' };

const usd = (n: number) => (n < 0.01 ? 'menos de 0,01 $' : `${n.toFixed(2).replace('.', ',')} $`);

export function Agents({ query }: { query: URLSearchParams }) {
  const data = useLive(async () => ({ trips: (await all('trips')).sort(sortTrips), chats: (await all('chats')).sort((a, b) => b.updatedAt - a.updatedAt) }), ['trips', 'chats'], []);
  const settings = useSettings();
  const [trip, setTrip] = useState<string | undefined>(query.get('viaje') ?? undefined);
  if (!data || !settings) return null;
  const title = (id?: string) => data.trips.find((t) => t.id === id)?.title;
  return (
    <main className="screen">
      <header className="screen-head">
        <h1>Asistentes</h1>
        {data.trips.length > 0 && <TripPicker trips={data.trips} value={trip} onChange={setTrip} />}
      </header>
      {!settings.apiKey && (
        <div className="card" style={{ marginBottom: 20 }}>
          <h3>Pregunta con tu plan de Claude</h3>
          <p>Elige un asistente y escribe. Bitácora prepara la pregunta con los datos de tu viaje y la abres en la app de Claude.</p>
          <p>Para que contesten aquí dentro y guarden cosas en tu viaje hace falta una clave, que se paga aparte.</p>
          <div className="row-btns">
            <a className="btn sm" href="#/ajustes?ver=ia">
              <KeyRound size={16} /> Conectar una clave
            </a>
          </div>
        </div>
      )}
      <div className="rows cards">
        {AGENTS.map((a) => (
          <a key={a.id} className="row" href={`#/asistentes/${a.id}${trip ? `?viaje=${trip}` : ''}`}>
            <span className="big" aria-hidden>
              {a.emoji}
            </span>
            <span className="what">
              <b>{a.name}</b>
              <small>{a.role}</small>
            </span>
            <ChevronRight size={18} />
          </a>
        ))}
      </div>
      {data.chats.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2>Conversaciones</h2>
          </div>
          <div className="rows">
            {data.chats.map((c) => (
              <a key={c.id} className="row" href={`#/chat/${c.id}`}>
                <span aria-hidden>{agent(c.agent).emoji}</span>
                <span className="what">
                  <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.turns[0]?.text ?? 'Conversación'}</b>
                  <small>{[agent(c.agent).name, title(c.tripId)].filter(Boolean).join(' · ')}</small>
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Eliminar conversación"
                  onClick={(e) => {
                    e.preventDefault();
                    void dropChat(c.id);
                    toast('Conversación eliminada', { label: 'Deshacer', run: () => void put('chats', c) });
                  }}
                >
                  <Trash2 size={17} />
                </button>
              </a>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}

const toBase64 = (b: Blob) =>
  new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok((r.result as string).split(',')[1]!);
    r.onerror = () => no(r.error);
    r.readAsDataURL(b);
  });

export function ChatScreen({ id, agentId, tripId }: { id?: string; agentId?: AgentId; tripId?: string }) {
  const settings = useSettings();
  const [l, setLive] = useState<Live | null>();
  const [, repaint] = useState(0);
  const [text, setText] = useState(() => {
    const t = draft.text;
    draft.text = '';
    return t;
  });
  const [files, setFiles] = useState<Attachment[]>([]);
  const [outside, setOutside] = useState<string>();
  const log = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    let alive = true;
    void (id ? Promise.resolve(liveChat(id)?.chat ?? get('chats', id)) : newChat(agentId ?? 'planificador', tripId)).then((c) => alive && setLive(c ? openChat(c) : null));
    return () => {
      alive = false;
    };
  }, [id, agentId, tripId]);
  // El motor avisa por el almacén `chats` cada vez que llega texto.
  useLive(async () => repaint((n) => n + 1), ['chats'], [l]);
  const trip = useLive(async () => (l?.chat.tripId ? await get('trips', l.chat.tripId) : undefined), ['trips', 'chats'], [l]);
  useLayoutEffect(() => {
    if (stick.current) log.current?.scrollTo({ top: log.current.scrollHeight });
  });

  if (l === null)
    return (
      <main className="screen">
        <Empty emoji="💬" title="Esta conversación ya no existe">
          <a className="btn" href="#/asistentes">
            Volver a asistentes
          </a>
        </Empty>
      </main>
    );
  if (!l || !settings) return null;
  const { chat } = l;
  const a = agent(chat.agent);

  const submit = async (value = text) => {
    const t = value.trim() || (files.length ? 'Lee este archivo y dime qué contiene.' : '');
    if (!t || l.busy) return;
    if (!settings.apiKey) return setOutside(t);
    setText('');
    setFiles([]);
    stick.current = true;
    const run = send(l, t, files);
    if (!id) go(`/chat/${chat.id}`, true);
    await run;
  };
  const attach = async (list: File[]) => {
    for (const f of list) {
      try {
        if (f.type === 'application/pdf') {
          if (f.size > 12 * 1024 * 1024) toast('El PDF pesa más de 12 MB');
          else {
            const data = await toBase64(f);
            setFiles((x) => [...x, { name: f.name, mime: 'application/pdf', data }]);
          }
        } else if (f.type.startsWith('image/')) {
          const data = await toBase64(await shrink(f, 1568));
          setFiles((x) => [...x, { name: f.name, mime: 'image/jpeg', data }]);
        } else toast('Solo se pueden enviar fotos y PDF');
      } catch {
        toast('No se pudo leer ese archivo');
      }
    }
  };

  return (
    <main className="chat">
      <header className="chat-head">
        <a className="icon-btn" href="#/asistentes" aria-label="Volver a asistentes">
          <ArrowLeft size={21} />
        </a>
        <span className="who">
          <b>
            {a.emoji} {a.name}
          </b>
          <small>{[trip ? trip.title : 'Sin viaje', chat.cost > 0 && `aprox. ${usd(chat.cost)}`].filter(Boolean).join(' · ')}</small>
        </span>
      </header>
      <div
        className="chat-log"
        ref={log}
        onScroll={(e) => {
          const t = e.currentTarget;
          stick.current = t.scrollHeight - t.scrollTop - t.clientHeight < 80;
        }}
      >
        {chat.turns.length === 0 && (
          <div>
            <h2>{a.role}</h2>
            <p className="muted" style={{ marginTop: 6 }}>
              {trip ? `Conozco tu viaje a ${trip.destination}: fechas, plan y presupuesto.` : 'Elige un viaje en Asistentes si quieres que lo tenga en cuenta.'}
            </p>
            <div className="starters" style={{ marginTop: 18 }}>
              {a.starters.map((s) => (
                <button key={s} type="button" onClick={() => void submit(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {chat.turns.map((t, i) =>
          t.role === 'user' ? (
            <div key={i} className="msg-user">
              {t.attachments?.map((f, n) => (
                <small key={n}>
                  <FileText size={14} /> {f}
                </small>
              ))}
              {t.text}
            </div>
          ) : (
            <Reply key={i} t={t} live={l} last={i === chat.turns.length - 1} />
          ),
        )}
      </div>
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {files.length > 0 && (
          <div className="files">
            {files.map((f, n) => (
              <button key={n} type="button" className="chip" aria-label={`Quitar ${f.name}`} onClick={() => setFiles(files.filter((_, k) => k !== n))}>
                {f.name.slice(0, 24)} <X size={14} />
              </button>
            ))}
          </div>
        )}
        <div className="composer-row">
          {settings.apiKey && (
            <label className="icon-btn" style={{ cursor: 'pointer' }} aria-label="Adjuntar foto o PDF">
              <Paperclip size={20} />
              <input type="file" accept="image/*,application/pdf" multiple className="sr" onChange={(e) => { void attach([...(e.target.files ?? [])]); e.target.value = ''; }} />
            </label>
          )}
          <textarea aria-label="Mensaje" rows={1} value={text} placeholder={`Pregunta a ${a.name}`} onChange={(e) => setText(e.target.value)} />
          {l.busy ? (
            <button type="button" className="icon-btn solid" aria-label="Detener" onClick={() => stopChat(chat.id)}>
              <Square size={16} fill="currentColor" />
            </button>
          ) : (
            <button type="submit" className="icon-btn solid" aria-label="Enviar" disabled={!text.trim() && !files.length}>
              <ArrowUp size={21} />
            </button>
          )}
        </div>
      </form>
      {outside && <AskClaude agentId={chat.agent} question={outside} tripId={chat.tripId} onClose={() => setOutside(undefined)} />}
    </main>
  );
}

function AskClaude({ agentId, question, tripId, onClose }: { agentId: AgentId; question: string; tripId?: string; onClose: () => void }) {
  const [text, setText] = useState<string>();
  useEffect(() => {
    let alive = true;
    void handoffText(agentId, question, tripId).then((t) => alive && setText(t));
    return () => {
      alive = false;
    };
  }, [agentId, question, tripId]);
  if (!text) return null;
  const tip = suggestion(question);
  // Se copia siempre: si Claude se abre sin la pregunta escrita, basta con pegarla.
  const copy = () =>
    void (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(
      () => toast('Pregunta copiada'),
      () => toast('No se pudo copiar. Mantén pulsado el texto para copiarlo.'),
    );
  return (
    <Sheet
      title="Preguntar en Claude"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={copy}>
            <Copy size={17} /> Solo copiar
          </button>
          <a className="btn primary" href={claudeUrl(text)} target="_blank" rel="noopener noreferrer" onClick={copy}>
            Abrir Claude <ExternalLink size={16} aria-hidden />
          </a>
        </>
      }
    >
      <ol className="steps">
        <li>
          Toca <b>Abrir Claude</b>. La pregunta se copia sola.
        </li>
        <li>
          Si no aparece escrita, mantén pulsado el cuadro de texto y toca <b>Pegar</b>.
        </li>
        <li>
          Para gastar menos en esta, toca el nombre del modelo y elige <b>{tip.model}</b> con esfuerzo <b>{tip.effort}</b>.
        </li>
      </ol>
      <h3 style={{ margin: '20px 0 8px' }}>Lo que se envía</h3>
      <p className="handoff">{text}</p>
    </Sheet>
  );
}

function Reply({ t, live, last }: { t: ChatTurn; live: Live; last: boolean }) {
  const busy = live.busy && last;
  return (
    <div className="msg-bot">
      {t.text && <Md>{t.text}</Md>}
      {t.actions?.map((x, i) => (
        <div key={i} className={`action${x.undone ? ' undone' : ''}`}>
          <span>{x.label}</span>
          {x.undo && !x.undone && !busy && (
            <button type="button" onClick={() => void undoAction(live.chat, x)}>
              Deshacer
            </button>
          )}
        </div>
      ))}
      {!!t.sources?.length && (
        <details className="sources">
          <summary>
            <Globe size={15} /> {t.sources.length === 1 ? '1 fuente' : `${t.sources.length} fuentes`}
          </summary>
          {t.sources.map((s) => (
            <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer">
              {s.title}
            </a>
          ))}
        </details>
      )}
      {busy && live.status && (
        <p className="doing" role="status">
          <i /> {live.status}
        </p>
      )}
      {!busy && !t.text && !t.error && !t.actions?.length && <p className="muted">Respuesta interrumpida.</p>}
      {t.error && (
        <p className="failed" role="alert">
          {t.error}
        </p>
      )}
      {!busy && t.by && (
        <div className="by">
          <small>{[modelName(t.by.model), t.by.effort === 'low' ? 'esfuerzo bajo' : 'esfuerzo medio', !!t.cost && usd(t.cost)].filter(Boolean).join(' · ')}</small>
          {last && canImprove(live) && (
            <button
              type="button"
              onClick={() =>
                void improve(live).then((e) => {
                  if (e) toast(e);
                })
              }
            >
              Repetir con un modelo mejor
            </button>
          )}
        </div>
      )}
      {t.error && last && canRetry(live) && (
        <button type="button" className="btn sm" style={{ justifySelf: 'start' }} onClick={() => void retry(live)}>
          Reintentar
        </button>
      )}
    </div>
  );
}
