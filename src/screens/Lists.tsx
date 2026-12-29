import { File as FileIcon, FilePlus, FileText, Image as ImageIcon, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { del, get, ofTrip, put, putAll, uid, useLive } from '../lib/db';
import { bytes, ownCopy, shareFile, useStoredUrl } from '../lib/media';
import { packingTemplates } from '../lib/packing';
import type { Check, Doc, Note, Trip } from '../lib/types';
import { Empty, Field, Md, Sheet, Tick, toast } from '../ui/base';

/* ---------- Maleta ---------- */

export function PackingTab({ trip }: { trip: Trip }) {
  const checks = useLive(() => ofTrip('checks', trip.id), ['checks'], [trip.id]);
  const [text, setText] = useState('');
  const [group, setGroup] = useState('');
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
  return (
    <>
      {list.length > 0 && (
        <div style={{ display: 'grid', gap: 8, marginBottom: 18 }}>
          <span className="small muted">
            {done === list.length ? 'Todo listo' : `${done} de ${list.length} en la maleta`}
          </span>
          <div className="bar">
            <i style={{ width: `${(done / list.length) * 100}%` }} />
          </div>
        </div>
      )}
      <form
        className="input-btn"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input aria-label="Nueva cosa para la maleta" value={text} placeholder={`Añadir a ${target}`} enterKeyHint="done" onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn" aria-label="Añadir">
          <Plus size={19} />
        </button>
      </form>
      {templates.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <p className="small muted" style={{ marginBottom: 8 }}>
            {list.length ? 'Añadir otra lista' : 'Empieza con una lista ya hecha y quita lo que sobre'}
          </p>
          <div className="chips wrap">
            {templates.map((t) => (
              <button
                key={t.group}
                type="button"
                className="chip"
                onClick={() =>
                  void putAll('checks', t.items.map((x, n) => ({ id: uid(), tripId: trip.id, text: x, group: t.group, done: false, createdAt: Date.now() + n })))
                }
              >
                <Plus size={15} /> {t.group}
              </button>
            ))}
          </div>
        </div>
      )}
      {groups.map((g) => (
        <section key={g} className="section">
          <div className="section-head" style={{ marginBottom: 0 }}>
            <h2>{g}</h2>
            <button type="button" className="icon-btn" aria-label={`Añadir a ${g}`} onClick={() => { setGroup(g); document.querySelector<HTMLInputElement>('.tab-body form input')?.focus(); }}>
              <Plus size={18} />
            </button>
          </div>
          {list
            .filter((c) => c.group === g)
            .map((c) => (
              <CheckRow key={c.id} c={c} />
            ))}
        </section>
      ))}
    </>
  );
}
function CheckRow({ c }: { c: Check }) {
  return (
    <div className={`check${c.done ? ' done' : ''}`}>
      <Tick on={c.done} label={c.text} onChange={() => void put('checks', { ...c, done: !c.done })} />
      <span>{c.text}</span>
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
        </Empty>
      )}
      <div className="rows cards">
        {list.map((n) => (
          <button key={n.id} type="button" className="row" onClick={() => setOpen(n)}>
            <FileText size={19} />
            <span className="what">
              <b>{n.title}</b>
              <small>{n.body.replace(/[#*_>|`[\]-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 70)}</small>
            </span>
          </button>
        ))}
      </div>
      <button type="button" className="new" style={{ marginTop: 8 }} onClick={() => setOpen('new')}>
        <Plus size={18} /> Nueva nota
      </button>
      {open && <NoteSheet trip={trip} note={open === 'new' ? undefined : open} onClose={() => setOpen(undefined)} />}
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
  return (
    <Sheet
      title={editing ? (note ? 'Editar nota' : 'Nueva nota') : note!.title}
      onClose={onClose}
      footer={
        <>
          {note && (
            <button type="button" className="btn danger" onClick={() => { void del('notes', note.id); onClose(); toast('Nota eliminada', { label: 'Deshacer', run: () => void put('notes', note) }); }}>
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

/* ---------- Documentos ---------- */

export function DocsTab({ trip }: { trip: Trip }) {
  const docs = useLive(() => ofTrip('docs', trip.id), ['docs'], [trip.id]);
  const [open, setOpen] = useState<Doc>();
  if (!docs) return null;
  const add = async (files: File[]) => {
    try {
      for (const f of files) {
        const id = uid();
        await put('blobs', { id, blob: await ownCopy(f, f.type) });
        await put('docs', { id, tripId: trip.id, name: f.name, mime: f.type || 'application/octet-stream', size: f.size, createdAt: Date.now() });
      }
      toast(files.length === 1 ? 'Documento guardado' : `${files.length} documentos guardados`);
    } catch {
      toast('No se ha podido guardar. Comprueba el espacio libre del móvil.');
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
              </button>
            ))}
          </div>
          <div style={{ marginTop: 16 }}>{input('btn wide')}</div>
        </>
      )}
      {open && <DocSheet doc={open} onClose={() => setOpen(undefined)} />}
    </>
  );
}
function DocSheet({ doc, onClose }: { doc: Doc; onClose: () => void }) {
  const url = useStoredUrl(doc.id);
  const image = doc.mime.startsWith('image/');
  return (
    <Sheet
      title={doc.name}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className="btn danger"
            onClick={async () => {
              const blob = await get('blobs', doc.id);
              await del('docs', doc.id);
              await del('blobs', doc.id);
              onClose();
              toast('Documento eliminado', { label: 'Deshacer', run: () => void (blob && put('blobs', blob).then(() => put('docs', doc))) });
            }}
          >
            Eliminar
          </button>
          <button type="button" className="btn" onClick={() => void get('blobs', doc.id).then((r) => r && shareFile(r.blob, doc.name))}>
            Compartir
          </button>
          {url && !image && (
            <a className="btn primary" href={url} target="_blank" rel="noopener">
              Abrir
            </a>
          )}
        </>
      }
    >
      {image && url ? <img src={url} alt={doc.name} style={{ width: '100%', borderRadius: 8 }} /> : <p className="muted">{bytes(doc.size)} · Guardado en este móvil</p>}
    </Sheet>
  );
}
