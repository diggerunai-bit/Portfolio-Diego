import { Check as CheckMark, CheckCheck, ChevronRight, CopyPlus, File as FileIcon, FilePlus, FileText, Image as ImageIcon, MoreHorizontal, Pencil, Plus, RotateCcw, Share2, Trash2, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { del, get, ofTrip, put, putAll, uid, useLive } from '../lib/db';
import { DESKTOP, DEVICE } from '../lib/device';
import { bytes, ownCopy, shareFile, useStoredUrl } from '../lib/media';
import { packingTemplates } from '../lib/packing';
import type { Check, Doc, Note, Trip } from '../lib/types';
import { Empty, Field, Md, MenuButton, Presence, Sheet, toast, type Entry } from '../ui/base';

/* ---------- Maleta ---------- */

export function PackingTab({ trip }: { trip: Trip }) {
  const checks = useLive(() => ofTrip('checks', trip.id), ['checks'], [trip.id]);
  const [text, setText] = useState('');
  const [group, setGroup] = useState('');
  const field = useRef<HTMLInputElement>(null);
  if (!checks) return null;
  const list = [...checks].sort((a, b) => a.createdAt - b.createdAt);
  const groups = [...new Set(list.map((c) => c.group))];
  const templates = packingTemplates(trip).filter((t) => !groups.includes(t.group));
  const done = list.filter((c) => c.done).length;
  const target = group || groups.at(-1) || 'Varios';
  const add = async () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    await put('checks', { id: uid(), tripId: trip.id, text: t, group: target, done: false, createdAt: Date.now() });
  };
  const addTo = (g: string) => {
    setGroup(g);
    field.current?.focus();
  };
  const back = (rows: Check[]) => ({ label: 'Deshacer', run: () => void putAll('checks', rows) });
  const mark = (rows: Check[], on: boolean) => void putAll('checks', rows.map((c) => ({ ...c, done: on }))).then(() => toast(on ? 'Todo marcado' : 'Todo desmarcado', back(rows)));
  const drop = (rows: Check[], text: string) => void del('checks', ...rows.map((c) => c.id)).then(() => toast(text, back(rows)));
  const lists = templates.map((t): Entry => ({
    label: t.group, hint: `${t.items.length} cosas`, icon: Plus, run: () =>
      void putAll('checks', t.items.map((x, n) => ({ id: uid(), tripId: trip.id, text: x, group: t.group, done: false, createdAt: Date.now() + n }))),
  }));
  return (
    <>
      {list.length > 0 && (
        <div className="bar-row">
          <div className="pack-top">
            <span className="small muted">{done === list.length ? 'Todo listo' : `${done} de ${list.length} en la maleta`}</span>
            <div className="bar">
              <i style={{ width: `${(done / list.length) * 100}%` }} />
            </div>
          </div>
          <MenuButton
            label="Opciones de la maleta"
            items={[
              lists.length > 0 && { label: 'Añadir otra lista', icon: Plus, items: lists },
              done < list.length && { label: 'Marcar todo', icon: CheckCheck, run: () => mark(list, true) },
              done > 0 && { label: 'Desmarcar todo', icon: RotateCcw, run: () => mark(list, false) },
              '-',
              { label: 'Vaciar la maleta', icon: Trash2, bad: true, run: () => drop(list, 'Maleta vacía') },
            ]}
          >
            <MoreHorizontal size={19} />
          </MenuButton>
        </div>
      )}
      <form
        className="input-btn"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input ref={field} aria-label="Nueva cosa para la maleta" value={text} placeholder={`Añadir a ${target}`} enterKeyHint="done" onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn square" aria-label="Añadir" disabled={!text.trim()}>
          <Plus size={19} />
        </button>
      </form>
      {list.length === 0 && templates.length > 0 && (
        <div style={{ marginTop: 18 }}>
          <p className="small muted" style={{ marginBottom: 10 }}>
            Empieza con una lista ya hecha y quita lo que sobre
          </p>
          <div className="chips wrap">
            {lists.map((t) => (
              <button key={(t as { label: string }).label} type="button" className="chip" onClick={(t as { run: () => void }).run}>
                <Plus size={15} /> {(t as { label: string }).label}
              </button>
            ))}
          </div>
        </div>
      )}
      {groups.map((g) => {
        const rows = list.filter((c) => c.group === g);
        const left = rows.filter((c) => !c.done).length;
        return (
          <section key={g} className="group">
            <div className="section-head">
              <h2>
                {g} <small>{left ? `${rows.length - left} de ${rows.length}` : 'Listo'}</small>
              </h2>
              <MenuButton
                label={`Opciones de ${g}`}
                title={g}
                items={[
                  { label: `Añadir a ${g}`, icon: Plus, run: () => addTo(g) },
                  left > 0 && { label: 'Marcar todo', icon: CheckCheck, run: () => mark(rows, true) },
                  left < rows.length && { label: 'Desmarcar todo', icon: RotateCcw, run: () => mark(rows, false) },
                  '-',
                  { label: 'Quitar esta lista', icon: Trash2, bad: true, run: () => drop(rows, `${g}: lista quitada`) },
                ]}
              >
                <MoreHorizontal size={19} />
              </MenuButton>
            </div>
            <div className="rows cards">
              {rows.map((c) => (
                <CheckRow key={c.id} c={c} />
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}
/** Se marca tocando en cualquier parte de la fila. */
function CheckRow({ c }: { c: Check }) {
  return (
    <div className={`check${c.done ? ' done' : ''}`}>
      <button type="button" className="check-main" role="checkbox" aria-checked={c.done} onClick={() => void put('checks', { ...c, done: !c.done })}>
        <i aria-hidden>
          <CheckMark size={14} strokeWidth={3} />
        </i>
        <span>{c.text}</span>
      </button>
      <button type="button" className="icon-btn" aria-label={`Quitar ${c.text}`} onClick={() => { void del('checks', c.id); toast('Quitado', { label: 'Deshacer', run: () => void put('checks', c) }); }}>
        <X size={16} />
      </button>
    </div>
  );
}

/* ---------- Notas ---------- */

export function NotesTab({ trip }: { trip: Trip }) {
  const notes = useLive(() => ofTrip('notes', trip.id), ['notes'], [trip.id]);
  const [open, setOpen] = useState<Note | 'new'>();
  if (!notes) return null;
  const list = [...notes].sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <>
      {list.length === 0 && (
        <Empty emoji="📝" title="Sin notas">
          <p>Apunta recomendaciones, teléfonos, frases útiles. Los asistentes también guardan aquí lo que les pidas.</p>
          <div className="row-btns">
            <button type="button" className="btn primary" onClick={() => setOpen('new')}>
              <Plus size={18} /> Nueva nota
            </button>
          </div>
        </Empty>
      )}
      <div className="rows cards">
        {list.map((n) => (
          <button key={n.id} type="button" className="row" onClick={() => setOpen(n)}>
            <FileText size={19} />
            <span className="what">
              <b>{n.title}</b>
              <small className="one">{n.body.replace(/[#*_>|`[\]-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120)}</small>
            </span>
            <ChevronRight size={18} />
          </button>
        ))}
      </div>
      {list.length > 0 && (
        <button type="button" className="new" onClick={() => setOpen('new')}>
          <Plus size={18} /> Nueva nota
        </button>
      )}
      <Presence>{open && <NoteSheet trip={trip} note={open === 'new' ? undefined : open} onClose={() => setOpen(undefined)} />}</Presence>
    </>
  );
}
function NoteSheet({ trip, note, onClose }: { trip: Trip; note?: Note; onClose: () => void }) {
  const [editing, setEditing] = useState(!note);
  const [title, setTitle] = useState(note?.title ?? '');
  const [body, setBody] = useState(note?.body ?? '');
  const save = () => {
    if (title.trim() || body.trim())
      void put('notes', {
        id: note?.id ?? uid(), tripId: trip.id, title: title.trim() || body.trim().split('\n')[0]!.slice(0, 60), body: body.trim(), updatedAt: Date.now(),
      });
    onClose();
  };
  const remove = () => {
    void del('notes', note!.id);
    onClose();
    toast('Nota eliminada', { label: 'Deshacer', run: () => void put('notes', note!) });
  };
  return (
    <Sheet
      title={editing ? (note ? 'Editar nota' : 'Nueva nota') : note!.title}
      onClose={onClose}
      menu={
        note && !editing
          ? [
              { label: 'Compartir', icon: Share2, run: () => shareText(note.title, note.body) },
              { label: 'Duplicar', icon: CopyPlus, run: () => (onClose(), void put('notes', { ...note, id: uid(), title: `${note.title} (copia)`, updatedAt: Date.now() }).then(() => toast('Nota duplicada'))) },
              '-',
              { label: 'Eliminar', icon: Trash2, bad: true, run: remove },
            ]
          : undefined
      }
      footer={
        <>
          {note && (
            <button type="button" className="btn danger" onClick={remove}>
              Eliminar
            </button>
          )}
          {editing ? (
            <button type="button" className="btn primary" onClick={save}>
              Guardar
            </button>
          ) : (
            <button type="button" className="btn primary" onClick={() => setEditing(true)}>
              Editar
            </button>
          )}
        </>
      }
    >
      {editing ? (
        <div className="form">
          <Field label="Título">
            <input value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label="Texto" hint="Admite formato sencillo: # título, - lista, **negrita**.">
            <textarea rows={12} value={body} onChange={(e) => setBody(e.target.value)} />
          </Field>
        </div>
      ) : (
        <Md>{note!.body}</Md>
      )}
    </Sheet>
  );
}

const shareText = (title: string, text: string) => {
  if (!DESKTOP && navigator.share) void navigator.share({ title, text }).catch(() => undefined);
  else void navigator.clipboard.writeText(text).then(() => toast('Copiada'), () => toast('No se pudo copiar'));
};

/* ---------- Documentos ---------- */

export function DocsTab({ trip }: { trip: Trip }) {
  const docs = useLive(() => ofTrip('docs', trip.id), ['docs'], [trip.id]);
  const [open, setOpen] = useState<Doc>();
  if (!docs) return null;
  const add = async (files: File[]) => {
    if (!files.length) return;
    try {
      for (const f of files) {
        const id = uid();
        await put('blobs', { id, blob: await ownCopy(f, f.type) });
        await put('docs', { id, tripId: trip.id, name: f.name, mime: f.type || 'application/octet-stream', size: f.size, createdAt: Date.now() });
      }
      toast(files.length === 1 ? 'Documento guardado' : `${files.length} documentos guardados`);
    } catch {
      toast(`No se ha podido guardar. Comprueba el espacio libre del ${DEVICE}.`);
    }
  };
  const input = (cls: string) => (
    <label className={cls} style={{ cursor: 'pointer' }}>
      <FilePlus size={18} /> Añadir documentos
      <input type="file" multiple className="sr" onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = ''; }} />
    </label>
  );
  return (
    <>
      {docs.length === 0 ? (
        <Empty emoji="🎫" title="Billetes y reservas a mano">
          <p>Guarda aquí tarjetas de embarque, reservas en PDF o el seguro. Se abren sin conexión.</p>
          <div className="row-btns">{input('btn primary')}</div>
        </Empty>
      ) : (
        <>
          <div className="rows cards">
            {[...docs].sort((a, b) => b.createdAt - a.createdAt).map((d) => (
              <button key={d.id} type="button" className="row" onClick={() => setOpen(d)}>
                {d.mime.startsWith('image/') ? <ImageIcon size={20} /> : <FileIcon size={20} />}
                <span className="what">
                  <b>{d.name}</b>
                  <small>{bytes(d.size)}</small>
                </span>
                <ChevronRight size={18} />
              </button>
            ))}
          </div>
          <div style={{ marginTop: 16 }}>{input('btn wide')}</div>
        </>
      )}
      <Presence>{open && <DocSheet doc={open} onClose={() => setOpen(undefined)} />}</Presence>
    </>
  );
}
function DocSheet({ doc, onClose }: { doc: Doc; onClose: () => void }) {
  const url = useStoredUrl(doc.id);
  const [name, setName] = useState<string>();
  const image = doc.mime.startsWith('image/');
  const renaming = name !== undefined;
  const share = () => void get('blobs', doc.id).then((r) => r && shareFile(r.blob, doc.name));
  const remove = async () => {
    const blob = await get('blobs', doc.id);
    await del('docs', doc.id);
    await del('blobs', doc.id);
    onClose();
    toast('Documento eliminado', { label: 'Deshacer', run: () => void (blob && put('blobs', blob).then(() => put('docs', doc))) });
  };
  return (
    <Sheet
      title={renaming ? 'Cambiar nombre' : doc.name}
      onClose={onClose}
      menu={
        renaming
          ? undefined
          : [
              { label: 'Compartir', icon: Share2, run: share },
              { label: 'Cambiar nombre', icon: Pencil, run: () => setName(doc.name) },
              '-',
              { label: 'Eliminar', icon: Trash2, bad: true, run: () => void remove() },
            ]
      }
      footer={
        renaming ? (
          <button type="button" className="btn primary" disabled={!name.trim()} onClick={() => (void put('docs', { ...doc, name: name.trim() }), onClose())}>
            Guardar
          </button>
        ) : (
          <>
            <button type="button" className="btn danger" onClick={() => void remove()}>
              Eliminar
            </button>
            <button type="button" className="btn" onClick={share}>
              Compartir
            </button>
            {url && !image && (
              <a className="btn primary" href={url} target="_blank" rel="noopener">
                Abrir
              </a>
            )}
          </>
        )
      }
    >
      {renaming ? (
        <Field label="Nombre">
          <input value={name} autoFocus onChange={(e) => setName(e.target.value)} />
        </Field>
      ) : image && url ? (
        <img src={url} alt={doc.name} className="doc-pic" />
      ) : (
        <p className="muted">{bytes(doc.size)} · Guardado en este {DEVICE}</p>
      )}
    </Sheet>
  );
}
