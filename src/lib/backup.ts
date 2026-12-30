import { inflateSync, strToU8, Zip, ZipPassThrough } from 'fflate';
import { all, db, emit, get, TRIP_STORES, type Store } from './db';
import type { Media } from './types';

const STORES: Store[] = ['trips', ...TRIP_STORES, 'chats'];
type Dump = { app: 'bitacora'; version: 1; exportedAt: string } & Partial<Record<Store, Record<string, unknown>[]>>;

/**
 * Copia completa en un .zip. La clave de IA y los ajustes del dispositivo no se incluyen.
 * `lost` cuenta los archivos que no se han podido leer: uno dañado no debe impedir salvar el resto.
 */
export async function exportBackup(withVideos: boolean, progress: (p: number) => void): Promise<{ blob: Blob; lost: number }> {
  const dump: Dump = { app: 'bitacora', version: 1, exportedAt: new Date().toISOString() };
  for (const s of STORES) dump[s] = (await all(s)) as unknown as Record<string, unknown>[];

  const files: { id: string; mime: string }[] = [];
  const thumbs: [string, Blob][] = [];
  for (const m of dump.media as unknown as Media[]) {
    if (withVideos || m.type === 'foto') files.push({ id: m.id, mime: m.mime });
    if (m.thumb) thumbs.push([m.id, m.thumb]);
  }
  if (!withVideos) dump.media = dump.media!.filter((m) => m.type === 'foto');
  dump.media = dump.media!.map(({ thumb: _thumb, ...m }) => m);
  for (const d of dump.docs!) files.push({ id: d.id as string, mime: d.mime as string });
  for (const t of dump.trips!) if (t.cover) files.push({ id: t.cover as string, mime: 'image/jpeg' });

  let total = 0;
  for (const f of files) total += (await get('blobs', f.id))?.blob.size ?? 0;
  if (total > 3.9 * 1024 ** 3) throw new Error('La copia pasaría de 4 GB. Prueba a exportarla sin vídeos.');

  let lost = 0;
  const parts: BlobPart[] = [];
  let fail: Error | undefined;
  const zip = new Zip((err, chunk) => {
    if (err) fail = err;
    else parts.push(chunk as unknown as BlobPart);
  });
  const add = (name: string, data: Uint8Array) => {
    const f = new ZipPassThrough(name);
    zip.add(f);
    f.push(data, true);
  };
  add('datos.json', strToU8(JSON.stringify(dump)));
  const kept = new Set((dump.media as { id: string }[]).map((m) => m.id));
  for (const [id, b] of thumbs) {
    // Sin su miniatura, la foto se sigue viendo: una que no se pueda leer no cuenta como perdida.
    const data = kept.has(id) && (await b.arrayBuffer().catch(() => undefined));
    if (data) add(`miniaturas/${id}`, new Uint8Array(data));
  }
  for (const [i, f] of files.entries()) {
    const row = await get('blobs', f.id);
    const readable = !!row && (await row.blob.slice(0, 1).arrayBuffer().then(() => true, () => false));
    if (!readable) lost++;
    else {
      const z = new ZipPassThrough(`archivos/${f.id}`);
      zip.add(z);
      // Por trozos, para no cargar un vídeo entero en memoria.
      const step = 4 * 1024 * 1024;
      for (let at = 0; at < row.blob.size; at += step)
        z.push(new Uint8Array(await row.blob.slice(at, at + step).arrayBuffer()), at + step >= row.blob.size);
      if (!row.blob.size) z.push(new Uint8Array(), true);
    }
    // Vacía lo acumulado en un Blob, que el navegador puede llevar a disco.
    if (parts.length > 32) parts.splice(0, parts.length, new Blob(parts));
    progress((i + 1) / files.length);
  }
  zip.end();
  if (fail) throw fail;
  return { blob: new Blob(parts, { type: 'application/zip' }), lost };
}

/**
 * Lee un .zip por su índice final y devuelve trozos del propio archivo, sin cargarlo en memoria.
 * No se puede leer en orden: un PDF o un .docx guardado dentro puede contener las mismas marcas que usa el zip.
 */
export async function readZip(file: Blob): Promise<Map<string, Blob>> {
  const bad = () => new Error('Este archivo no es una copia de Bitácora');
  const view = async (from: number, to: number) => new DataView(await file.slice(from, to).arrayBuffer());
  const tailAt = Math.max(0, file.size - 65557);
  const tail = await view(tailAt, file.size);
  let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw bad();
  const count = tail.getUint16(e + 10, true);
  const size = tail.getUint32(e + 12, true);
  const start = tail.getUint32(e + 16, true);
  const dir = await view(start, start + size);
  const found = new Map<string, Blob>();
  for (let i = 0, p = 0; i < count; i++) {
    if (dir.getUint32(p, true) !== 0x02014b50) throw bad();
    const method = dir.getUint16(p + 10, true);
    const packed = dir.getUint32(p + 20, true);
    const nameLen = dir.getUint16(p + 28, true);
    const at = dir.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(dir.buffer, p + 46, nameLen));
    p += 46 + nameLen + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
    const head = await view(at, at + 30);
    const from = at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    const body = file.slice(from, from + packed);
    if (method === 0) found.set(name, body);
    else if (method === 8)
      found.set(name, new Blob([inflateSync(new Uint8Array(await body.arrayBuffer())) as unknown as BlobPart]));
    else throw bad();
  }
  return found;
}

/** Restaura una copia. Añade o actualiza; no borra lo que ya hay en el móvil. */
export async function importBackup(file: File, progress: (p: number) => void): Promise<number> {
  const found = await readZip(file);
  progress(0.2);
  const json = found.get('datos.json');
  const dump = json ? (JSON.parse(await json.text()) as Dump) : undefined;
  if (dump?.app !== 'bitacora') throw new Error('Este archivo no es una copia de Bitácora');

  const mimes = new Map<string, string>();
  for (const r of [...(dump.media ?? []), ...(dump.docs ?? [])]) mimes.set(r.id as string, r.mime as string);
  for (const m of dump.media ?? []) {
    const t = found.get(`miniaturas/${m.id as string}`);
    if (t) m.thumb = new Blob([t], { type: 'image/jpeg' });
  }
  const d = await db();
  let n = 0;
  for (const [name, blob] of found) {
    progress(0.2 + (0.75 * ++n) / found.size);
    if (!name.startsWith('archivos/')) continue;
    const id = name.slice(9);
    await d.put('blobs', { id, blob: new Blob([blob], { type: mimes.get(id) ?? 'image/jpeg' }) });
  }
  for (const s of STORES) {
    const tx = d.transaction(s, 'readwrite');
    for (const row of dump[s] ?? []) if (typeof row.id === 'string') void tx.store.put(row as never);
    await tx.done;
    emit(s);
  }
  emit('blobs');
  progress(1);
  return dump.trips?.length ?? 0;
}
