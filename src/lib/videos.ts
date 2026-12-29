import { fold } from './airports';
import { NetError } from './api';
import { all, get, getSettings, put } from './db';
import { cityOf, youtubeQuery } from './links';
import type { Video } from './types';

/*
 * Vídeos sobre un destino. YouTube deja buscar por visitas con una clave gratuita que pone cada persona.
 * TikTok no deja: su buscador solo está abierto a investigadores, así que se enlaza la búsqueda ya hecha.
 * Las normas de YouTube piden enseñar sus datos tal cual, sin sumas ni puntuaciones, y no guardarlos más de 30 días.
 */
const API = 'https://www.googleapis.com/youtube/v3';
const MONTH = 30 * 86400000;

const REASONS: [RegExp, string][] = [
  [/API_KEY_INVALID|keyInvalid|API key not valid|API key expired/i, 'YouTube no reconoce la clave: cópiala entera otra vez'],
  [/SERVICE_DISABLED|accessNotConfigured/i, 'Falta habilitar «YouTube Data API v3» en tu consola de Google. Si lo acabas de hacer, espera unos minutos'],
  [/API_KEY_SERVICE_BLOCKED|REFERRER_BLOCKED|ipRefererBlocked/i, 'La clave tiene una restricción que no deja usarla aquí: permite «YouTube Data API v3» y la web de esta app'],
  [/quota|rateLimit/i, 'Has llegado al límite gratis de YouTube por hoy. Mañana vuelve a funcionar'],
];
async function ask<T>(path: string, params: Record<string, string>): Promise<T> {
  let r: Response;
  let text: string;
  try {
    r = await fetch(`${API}/${path}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(12000) });
    text = await r.text();
  } catch {
    throw new NetError(navigator.onLine === false ? 'Sin conexión' : 'YouTube no responde ahora');
  }
  if (!r.ok) throw new NetError(REASONS.find(([x]) => x.test(text))?.[1] ?? `YouTube respondió con un error (${r.status})`);
  return JSON.parse(text) as T;
}

interface YoutubeVideo {
  id: string;
  snippet: { title: string; channelTitle: string; publishedAt: string; thumbnails?: Record<string, { url: string }> };
  statistics?: { viewCount?: string };
}
export function readVideos(items: YoutubeVideo[], destination: string): Video[] {
  const name = fold(cityOf(destination));
  const list = items
    .map((v) => ({
      id: v.id, title: v.snippet.title, channel: v.snippet.channelTitle, year: +v.snippet.publishedAt.slice(0, 4), views: +(v.statistics?.viewCount ?? 0),
      thumb: [v.snippet.thumbnails?.medium?.url, v.snippet.thumbnails?.default?.url].find((u) => u?.startsWith('https://i.ytimg.com/')),
    }))
    .filter((v) => v.views > 0)
    .sort((a, b) => b.views - a.views);
  // Al ordenar por visitas se cuelan vídeos famosos que solo nombran el sitio de pasada.
  const about = list.filter((v) => fold(v.title).includes(name));
  return (about.length > 2 ? about : list).slice(0, 8);
}
export async function findVideos(destination: string, key: string): Promise<Video[]> {
  const found = await ask<{ items?: { id?: { videoId?: string } }[] }>('search', {
    part: 'snippet', type: 'video', order: 'viewCount', maxResults: '25', relevanceLanguage: 'es', q: youtubeQuery(destination), key,
  });
  const ids = (found.items ?? []).flatMap((i) => i.id?.videoId ?? []);
  if (!ids.length) return [];
  return readVideos((await ask<{ items?: YoutubeVideo[] }>('videos', { part: 'snippet,statistics', id: ids.join(), key })).items ?? [], destination);
}
/** `null` si la clave vale; si no, qué pasa. */
export const testYoutube = (key: string): Promise<string | null> =>
  ask('videos', { part: 'id', chart: 'mostPopular', maxResults: '1', key }).then(() => null, (e: unknown) => (e instanceof NetError ? e.message : 'No se pudo comprobar la clave'));

/** Con clave, los vídeos o por qué no se pueden ver; sin ella, nada. */
export async function videosFor(destination: string): Promise<{ videos?: Video[]; videoError?: string; videosAt?: number }> {
  const { youtubeKey } = await getSettings();
  if (!youtubeKey) return {};
  return findVideos(destination, youtubeKey).then(
    (videos) => ({ videos, videosAt: Date.now() }),
    (e: unknown) => ({ videoError: e instanceof NetError ? e.message : 'YouTube ha respondido algo que no se entiende' }),
  );
}
export async function reloadVideos(tripId: string, destination: string) {
  const got = await videosFor(destination);
  const s = await get('searches', tripId);
  if (s) await put('searches', { ...s, videos: undefined, videoError: undefined, videosAt: undefined, ...got });
}
export async function dropOldVideos() {
  for (const s of await all('searches')) if (s.videos && Date.now() - (s.videosAt ?? 0) > MONTH) await put('searches', { ...s, videos: undefined, videosAt: undefined });
}
