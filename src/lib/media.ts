import exifr from 'exifr';
import { useEffect, useState } from 'react';
import { localDateTime } from './dates';
import { get, put, uid } from './db';
import type { Media, Trip } from './types';

const THUMB = 640;

function draw(src: CanvasImageSource, w: number, h: number, max: number, quality = 0.8): Promise<Blob | undefined> {
  const k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob((b) => r(b ?? undefined), 'image/jpeg', quality));
}

async function loadImage(blob: Blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/** Reduce una imagen para usarla de portada o enviarla a un asistente. */
export async function shrink(blob: Blob, max: number, quality = 0.85): Promise<Blob> {
  const img = await loadImage(blob);
  return (await draw(img, img.naturalWidth, img.naturalHeight, max, quality)) ?? blob;
}

function videoInfo(blob: Blob) {
  return new Promise<Pick<Media, 'thumb' | 'width' | 'height' | 'duration'>>((resolve) => {
    const url = URL.createObjectURL(blob);
    const v = document.createElement('video');
    const done = (r: Pick<Media, 'thumb' | 'width' | 'height' | 'duration'>) => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(r);
    };
    const size = () => ({
      width: v.videoWidth || undefined,
      height: v.videoHeight || undefined,
      duration: Number.isFinite(v.duration) ? v.duration : undefined,
    });
    // Un vídeo cuyo formato no se pueda leer se guarda igualmente, sin miniatura.
    const timer = setTimeout(() => done(size()), 8000);
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.onloadeddata = () => {
      v.currentTime = Math.min(0.5, (v.duration || 1) / 2);
    };
    v.onseeked = () =>
      void draw(v, v.videoWidth, v.videoHeight, THUMB)
        .catch(() => undefined)
        .then((thumb) => done({ ...size(), thumb }));
    v.onerror = () => done({});
    v.src = url;
  });
}

/**
 * Copia propia de un archivo elegido, para no depender del original. Los vídeos muy grandes no caben en memoria:
 * esos los copia el navegador al guardarlos (en modo privado, algunos solo guardan una referencia).
 */
export const ownCopy = async (f: Blob, type: string) =>
  f.size <= 128 * 1024 * 1024 ? new Blob([await f.arrayBuffer()], { type }) : f.slice(0, f.size, type);

export async function addMedia(trip: Trip, file: File): Promise<Media> {
  const video = file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(file.name);
  const row: Media = {
    id: uid(),
    tripId: trip.id,
    type: video ? 'video' : 'foto',
    mime: file.type || (video ? 'video/mp4' : 'image/jpeg'),
    name: file.name,
    takenAt: localDateTime(new Date(file.lastModified || Date.now())),
    size: file.size,
    createdAt: Date.now(),
  };
  if (video) Object.assign(row, await videoInfo(file));
  else {
    const exif = (await exifr.parse(file, { gps: true, pick: ['DateTimeOriginal', 'GPSLatitude', 'GPSLongitude', 'GPSLatitudeRef', 'GPSLongitudeRef'] }).catch(() => undefined)) as
      | { DateTimeOriginal?: Date; latitude?: number; longitude?: number }
      | undefined;
    if (exif?.DateTimeOriginal instanceof Date && !Number.isNaN(+exif.DateTimeOriginal))
      row.takenAt = localDateTime(exif.DateTimeOriginal);
    if (Number.isFinite(exif?.latitude) && Number.isFinite(exif?.longitude)) {
      row.lat = exif!.latitude;
      row.lon = exif!.longitude;
    }
    const img = await loadImage(file);
    row.width = img.naturalWidth;
    row.height = img.naturalHeight;
    row.thumb = await draw(img, img.naturalWidth, img.naturalHeight, THUMB);
  }
  // Primero el archivo y después la ficha: así nunca queda una ficha sin su archivo.
  await put('blobs', { id: row.id, blob: await ownCopy(file, row.mime) });
  await put('media', row);
  return row;
}

export async function setCover(trip: Trip, blob: Blob, credit?: string) {
  const id = trip.cover ?? uid();
  await put('blobs', { id, blob: await shrink(blob, 1600) });
  await put('trips', { ...((await get('trips', trip.id)) ?? trip), cover: id, coverCredit: credit });
}

/** URL temporal para un Blob; se libera al dejar de usarse. */
export function useBlobUrl(blob?: Blob) {
  const [url, set] = useState<string>();
  useEffect(() => {
    if (!blob) return set(undefined);
    const u = URL.createObjectURL(blob);
    set(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

const coverCache = new Map<string, Blob>();
export function useStoredUrl(id?: string, version?: unknown) {
  const [blob, set] = useState<Blob | undefined>(id ? coverCache.get(id) : undefined);
  useEffect(() => {
    let alive = true;
    if (!id) set(undefined);
    else
      void get('blobs', id).then((r) => {
        if (!alive) return;
        if (r) coverCache.set(id, r.blob);
        set(r?.blob);
      });
    return () => {
      alive = false;
    };
  }, [id, version]);
  return useBlobUrl(blob);
}

export const bytes = (n: number) =>
  n < 1024 * 1024
    ? `${Math.max(1, Math.round(n / 1024))} KB`
    : n < 1024 ** 3
      ? `${(n / 1024 ** 2).toFixed(n < 10 * 1024 ** 2 ? 1 : 0).replace('.', ',')} MB`
      : `${(n / 1024 ** 3).toFixed(1).replace('.', ',')} GB`;

export function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

/** Menú de compartir del móvil si admite archivos; si no, descarga. */
export async function shareFile(blob: Blob, name: string) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
    }
  }
  download(blob, name);
}
