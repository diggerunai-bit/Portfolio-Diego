import { ImagePlus, Play, Share2, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { dayLong, eachDay, today } from '../lib/dates';
import { del, get, ofTrip, put, useLive } from '../lib/db';
import { addMedia, setCover, shareFile, useBlobUrl } from '../lib/media';
import type { Media, Trip } from '../lib/types';
import { Confirm, Empty, Sheet, toast } from '../ui/base';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function Shot({ m, onOpen }: { m: Media; onOpen: () => void }) {
  const url = useBlobUrl(m.thumb);
  return (
    <button type="button" className="shot" onClick={onOpen} aria-label={`${m.type === 'video' ? 'Vídeo' : 'Foto'}${m.caption ? `: ${m.caption}` : ''}`}>
      {url ? <img src={url} alt="" /> : <span className="noimg">{m.type === 'video' ? <Play size={26} /> : <ImagePlus size={24} />}</span>}
      {m.type === 'video' && (
        <span className="play num">
          <Play size={11} fill="currentColor" /> {m.duration ? clock(m.duration) : 'Vídeo'}
        </span>
      )}
    </button>
  );
}

export function PhotosTab({ trip }: { trip: Trip }) {
  const data = useLive(async () => ({ media: await ofTrip('media', trip.id), journal: await ofTrip('journal', trip.id) }), ['media', 'journal'], [trip.id]);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [open, setOpen] = useState<string>();
  const [diary, setDiary] = useState<string>();
  if (!data) return null;

  const add = async (files: File[]) => {
    if (!files.length) return;
    // Pide al sistema que no borre los datos de la app cuando falte espacio.
    void navigator.storage?.persist?.();
    let failed = 0;
    let full = false;
    setProgress({ done: 0, total: files.length });
    for (const [i, f] of files.entries()) {
      try {
        await addMedia(trip, f);
      } catch (e) {
        failed++;
        if (e instanceof DOMException && e.name === 'QuotaExceededError') {
          full = true;
          break;
        }
      }
      setProgress({ done: i + 1, total: files.length });
    }
    setProgress(undefined);
    if (full) toast('No queda espacio en el móvil para guardar más');
    else if (failed) toast(failed === 1 ? 'Un archivo no se pudo leer' : `${failed} archivos no se pudieron leer`);
    else toast(files.length === 1 ? 'Guardada' : `${files.length} archivos guardados`);
  };

  const media = [...data.media].sort((a, b) => a.takenAt.localeCompare(b.takenAt));
  const now = today();
  const days = [
    ...new Set([...media.map((m) => m.takenAt.slice(0, 10)), ...data.journal.map((j) => j.date), ...eachDay(trip.start, trip.end).filter((d) => d <= now)]),
  ].sort();
  const adder = (label: string, cls: string) => (
    <label className={cls} style={{ cursor: 'pointer' }}>
      <ImagePlus size={18} /> {label}
      <input
        type="file"
        multiple
        accept="image/*,video/*"
        className="sr"
        onChange={(e) => {
          void add([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
    </label>
  );

  return (
    <>
      {progress ? (
        <div style={{ display: 'grid', gap: 8 }}>
          <span className="small muted">
            Guardando {progress.done} de {progress.total}…
          </span>
          <div className="bar">
            <i style={{ width: `${(progress.done / progress.total) * 100}%` }} />
          </div>
        </div>
      ) : (
        media.length + days.length > 0 && adder('Añadir fotos o vídeos', 'btn wide')
      )}
      {media.length === 0 && days.length === 0 && !progress && (
        <Empty emoji="📷" title="Aún no hay fotos">
          <p>Se guardan en este móvil, en orden y por días. No se suben a ningún sitio.</p>
          <div className="row-btns">{adder('Añadir fotos o vídeos', 'btn primary')}</div>
        </Empty>
      )}
      {days.map((d) => {
        const shots = media.filter((m) => m.takenAt.startsWith(d));
        const text = data.journal.find((j) => j.date === d)?.text;
        return (
          <section key={d} className="section">
            <div className="section-head" style={{ marginBottom: 0 }}>
              <h2>{dayLong(d)}</h2>
            </div>
            <button type="button" className={`diary${text ? '' : ' blank'}`} onClick={() => setDiary(d)}>
              {text || 'Escribe cómo fue el día'}
            </button>
            {shots.length > 0 && (
              <div className={`grid${shots.length >= 3 ? ' lead' : ''}`}>
                {shots.map((m) => (
                  <Shot key={m.id} m={m} onOpen={() => setOpen(m.id)} />
                ))}
              </div>
            )}
          </section>
        );
      })}
      {diary && <DiarySheet trip={trip} date={diary} text={data.journal.find((j) => j.date === diary)?.text ?? ''} onClose={() => setDiary(undefined)} />}
      {open && media.length > 0 && <Viewer media={media} start={open} trip={trip} onClose={() => setOpen(undefined)} />}
    </>
  );
}

function DiarySheet({ trip, date, text: initial, onClose }: { trip: Trip; date: string; text: string; onClose: () => void }) {
  const [text, set] = useState(initial);
  const id = `${trip.id}:${date}`;
  return (
    <Sheet
      title={dayLong(date)}
      onClose={onClose}
      footer={
        <button
          type="button"
          className="btn primary"
          onClick={() => {
            void (text.trim() ? put('journal', { id, tripId: trip.id, date, text: text.trim() }) : del('journal', id));
            onClose();
          }}
        >
          Guardar
        </button>
      }
    >
      <textarea aria-label="Diario del día" autoFocus rows={9} value={text} placeholder="Qué hiciste, qué comiste, a quién conociste…" onChange={(e) => set(e.target.value)} />
    </Sheet>
  );
}

function Slide({ m, near, active }: { m: Media; near: boolean; active: boolean }) {
  const [blob, set] = useState<Blob>();
  const thumb = useBlobUrl(m.thumb);
  const url = useBlobUrl(blob);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!near) return set(undefined);
    let alive = true;
    void get('blobs', m.id).then((r) => alive && set(r?.blob));
    return () => {
      alive = false;
    };
  }, [near, m.id]);
  useEffect(() => {
    if (!active) video.current?.pause();
  }, [active]);
  if (m.type === 'video') return <div>{url && <video ref={video} src={url} poster={thumb} controls playsInline preload="metadata" />}</div>;
  return <div>{(url || thumb) && <img src={url ?? thumb} alt={m.caption ?? ''} />}</div>;
}

export function Viewer({ media, start, trip, onClose }: { media: Media[]; start: string; trip?: Trip; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [i, setI] = useState(() => Math.max(0, media.findIndex((m) => m.id === start)));
  const [asking, setAsking] = useState(false);
  const m = media[Math.min(i, media.length - 1)]!;
  useEffect(() => {
    if (!ref.current!.open) ref.current!.showModal();
    stage.current!.scrollTo({ left: i * stage.current!.clientWidth });
    // Solo al abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const step = (n: number) => stage.current!.scrollBy({ left: n * stage.current!.clientWidth, behavior: 'smooth' });
  const close = () => {
    // El pie de foto se guarda al salir del campo.
    (document.activeElement as HTMLElement | null)?.blur();
    onClose();
  };
  const original = async () => (await get('blobs', m.id))?.blob;
  return (
    <dialog
      ref={ref}
      className="viewer"
      aria-label="Fotos del viaje"
      onCancel={(e) => {
        e.preventDefault();
        if (!asking) close();
      }}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).tagName === 'INPUT') {
          if (e.key === 'Enter') (e.target as HTMLElement).blur();
          return;
        }
        if (e.key === 'ArrowRight') step(1);
        if (e.key === 'ArrowLeft') step(-1);
      }}
    >
      <div className="viewer-bar">
        <button type="button" className="icon-btn" onClick={close} aria-label="Cerrar">
          <X size={22} />
        </button>
        <span className="num">
          {i + 1} de {media.length}
        </span>
        <span style={{ display: 'flex' }}>
          <button type="button" className="icon-btn" aria-label="Compartir o guardar" onClick={() => void original().then((b) => b && shareFile(b, m.name))}>
            <Share2 size={20} />
          </button>
          <button type="button" className="icon-btn" aria-label="Eliminar" onClick={() => setAsking(true)}>
            <Trash2 size={20} />
          </button>
        </span>
      </div>
      <div
        className="viewer-stage"
        ref={stage}
        onScroll={(e) => {
          const n = Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth);
          if (n !== i && n >= 0 && n < media.length) setI(n);
        }}
      >
        {media.map((x, n) => (
          <Slide key={x.id} m={x} near={Math.abs(n - i) <= 1} active={n === i} />
        ))}
      </div>
      <div className="viewer-foot">
        <input
          key={m.id}
          aria-label="Pie de foto"
          defaultValue={m.caption}
          placeholder="Añade un pie de foto"
          enterKeyHint="done"
          onBlur={(e) => {
            const caption = e.target.value.trim() || undefined;
            if (caption !== m.caption) void put('media', { ...m, caption });
          }}
        />
        {trip && m.type === 'foto' && (
          <button type="button" className="btn quiet sm" style={{ color: '#fff', marginTop: 6 }} onClick={() => void original().then((b) => b && setCover(trip, b)).then(() => toast('Portada cambiada'))}>
            Usar como portada
          </button>
        )}
      </div>
      {asking && (
        <Confirm
          title={m.type === 'video' ? '¿Eliminar este vídeo?' : '¿Eliminar esta foto?'}
          text="Se borrará de Bitácora. Si también está en la galería del móvil, allí se queda."
          action="Eliminar"
          onClose={() => setAsking(false)}
          onYes={() => {
            void del('media', m.id).then(() => del('blobs', m.id));
            if (media.length <= 1) onClose();
            else if (i >= media.length - 1) setI(media.length - 2);
          }}
        />
      )}
    </dialog>
  );
}
