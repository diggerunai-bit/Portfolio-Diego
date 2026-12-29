import { distanceKm, fold } from './airports';
import { NetError, natureArticles } from './api';
import type { Hike, Sight } from './types';

/*
 * Naturaleza cerca de un sitio: rutas señalizadas de OpenStreetMap y parajes con artículo en Wikipedia.
 * Las rutas salen del servidor Overpass de Private.coffee, abierto a cualquier proyecto.
 */
const OVERPASS = 'https://overpass.private.coffee/api/interpreter';
const RADIUS = 25;

interface Relation {
  id: number;
  tags: Record<string, string>;
  geometry?: { coordinates?: [number, number] };
  members?: { type: string; role: string; geometry?: { lat: number; lon: number }[] }[];
}
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/**
 * Es un servidor gratuito y a ratos está lleno: pide esperar diez segundos y volver a preguntar. Rechaza antes las
 * consultas que reservan mucha memoria, así que se pide poca y solo se sube si se queda corta.
 */
async function overpass(query: string, tries: number): Promise<Relation[]> {
  let big = false;
  for (let n = 0; ; n++) {
    let r: Response | undefined;
    const data = `[out:json][timeout:${big ? 20 : 8}][maxsize:${(big ? 64 : 16) * 1048576}];${query}`;
    try {
      r = await fetch(OVERPASS, { method: 'POST', body: new URLSearchParams({ data }), signal: AbortSignal.timeout(30000) });
    } catch {
      if (navigator.onLine === false) throw new NetError('Sin conexión');
    }
    if (r?.ok) {
      const d = (await r.json().catch(() => undefined)) as { elements?: Relation[]; remark?: string } | undefined;
      // Si se queda sin memoria o sin tiempo contesta igual, con la lista a medias y una nota.
      if (d?.elements && !d.remark?.includes('error')) return d.elements;
      big = !!d?.remark;
    }
    if (n + 1 >= tries) throw new NetError('El buscador de rutas está saturado, prueba en un rato');
    await wait(11000);
  }
}

type Pt = { lat: number; lon: number };
const gap = (a: Pt, b: Pt) => distanceKm(a.lat, a.lon, b.lat, b.lon);

/** Une los tramos de una ruta en una línea. Cada uno puede venir dibujado en cualquier sentido. */
export function trace(ways: Pt[][]): Pt[] {
  const line: Pt[] = [];
  ways.forEach((w, n) => {
    if (!w.length) return;
    let way = w;
    if (!line.length) {
      const next = ways[n + 1];
      if (next?.length) {
        const near = (p: Pt) => Math.min(gap(p, next[0]!), gap(p, next.at(-1)!));
        if (near(w[0]!) < near(w.at(-1)!)) way = [...w].reverse();
      }
    } else if (gap(line.at(-1)!, w.at(-1)!) < gap(line.at(-1)!, w[0]!)) way = [...w].reverse();
    line.push(...way);
  });
  return line;
}
export function sample(line: Pt[], n: number): Pt[] {
  if (line.length <= n) return line;
  const at = [0];
  for (let i = 1; i < line.length; i++) at.push(at[i - 1]! + gap(line[i - 1]!, line[i]!));
  const out: Pt[] = [];
  for (let k = 0, i = 0; k < n; k++) {
    const want = (at.at(-1)! * k) / (n - 1);
    while (i < line.length - 1 && at[i]! < want) i++;
    out.push(line[i]!);
  }
  return out;
}
/** Subida acumulada. Los vaivenes de pocos metros son ruido del mapa de alturas. */
export function climb(heights: number[]): number {
  let up = 0;
  let base = heights[0] ?? 0;
  for (const h of heights)
    if (h > base + 8) {
      up += h - base;
      base = h;
    } else if (h < base) base = h;
  return Math.round(up / 10) * 10;
}
async function heights(points: Pt[]): Promise<number[]> {
  const q = new URLSearchParams({ latitude: points.map((p) => p.lat.toFixed(5)).join(), longitude: points.map((p) => p.lon.toFixed(5)).join() });
  const r = await fetch(`https://api.open-meteo.com/v1/elevation?${q}`, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error();
  return ((await r.json()) as { elevation: number[] }).elevation;
}

/** Horas andando (4,5 km/h y una hora por cada 600 m de subida) y dificultad orientativa. Si no es circular se cuenta la vuelta por el mismo camino. */
export function effort(km: number, up: number | undefined, loop: boolean, scale = ''): Pick<Hike, 'hours' | 'hard'> {
  const far = loop ? km : km * 2;
  const total = far + (up ?? km * 25) / 100;
  const hours = far / 4.5 + (up ?? km * 25) / 600;
  const alpine = /demanding|alpine/.test(scale);
  return { hours: Math.round(hours * 2) / 2 || 0.5, hard: alpine || total > 22 ? 'difícil' : total > 12 ? 'media' : 'fácil' };
}

/** Deja las que se hacen en un día y prefiere las que tienen ficha, vuelven al punto de salida, suben algo y pasan junto a un paraje conocido. */
export function pickHikes(list: Relation[], from: Pt, max: number, wild: Pt[] = []): Relation[] {
  const seen = new Set<string>();
  const good = list
    .map((r) => {
      const [lon, lat] = r.geometry?.coordinates ?? [];
      return { r, km: Number(r.tags._len) / 1000, lat, lon };
    })
    .filter((x): x is { r: Relation; km: number; lat: number; lon: number } => x.lat !== undefined && x.lon !== undefined && x.km >= 3.5 && x.km <= (x.r.tags.roundtrip === 'yes' ? 20 : 13))
    .filter((x) => !/fixme|\?\?|\b(corrida|running|urban[oa]|marat[oó]n|city|stadt)\b/i.test(x.r.tags.name!) && !seen.has(fold(x.r.tags.name!)) && !!seen.add(fold(x.r.tags.name!)))
    .map((x) => {
      const t = x.r.tags;
      const up = Number(t.ascent) || 0;
      const score =
        gap(from, x) * 0.15 + Math.abs(x.km - 10) * 0.6 - (t.roundtrip === 'yes' ? 4 : 0) - (t.website || t.wikipedia || t.wikidata ? 5 : 0) - (t.ref ? 3 : 0) -
        (up > 250 && up < 1100 ? 3 : 0) - (wild.some((w) => gap(w, x) < 6) ? 3 : 0) + (gap(from, x) < 4 ? 4 : 0);
      return { ...x, score };
    });
  const out: typeof good = [];
  while (good.length && out.length < max) {
    // Que no salgan todas de la misma ladera.
    const now = (x: (typeof good)[number]) => x.score + out.filter((o) => gap(o, x) < 3).length * 4;
    const best = good.reduce((a, b) => (now(b) < now(a) ? b : a));
    good.splice(good.indexOf(best), 1);
    out.push(best);
  }
  return out.map((x) => x.r);
}

const web = (url?: string) => (url && /^https?:\/\//.test(url) ? url.replace(/^http:/, 'https:') : undefined);

export async function findHikes(from: Pt, wild: Pt[] = [], tries = 2, max = 8): Promise<Hike[]> {
  const all = await overpass(
    `relation["route"="hiking"]["name"](around:${RADIUS * 1000},${from.lat.toFixed(4)},${from.lon.toFixed(4)});convert item ::=::,::id=id(),::geom=center(geom()),_len=length();out geom 400;`,
    tries,
  );
  const best = pickHikes(all, from, max, wild);
  if (!best.length) return [];
  // El recorrido da el punto de salida, si es circular y el desnivel. Sin él, la ruta sigue sirviendo.
  const drawn = new Map<number, Pt[]>();
  try {
    for (const r of await overpass(`relation(id:${best.map((r) => r.id).join()});out geom;`, tries))
      drawn.set(r.id, trace((r.members ?? []).filter((m) => m.type === 'way' && !m.role.match(/alternative|excursion|approach|connection/)).map((m) => m.geometry ?? [])));
  } catch {
    // Se queda con el centro.
  }
  const ups = new Map<number, number>();
  const lines = [...drawn].filter(([, l]) => l.length > 1);
  for (let i = 0; i < lines.length; i += 3) {
    const part = lines.slice(i, i + 3).map(([id, l]) => [id, sample(l, 33)] as const);
    const h = await heights(part.flatMap(([, l]) => l)).catch(() => undefined);
    let k = 0;
    for (const [id, l] of part) {
      if (h) ups.set(id, climb(h.slice(k, k + l.length)));
      k += l.length;
    }
  }
  return best.map((r): Hike => {
    const t = r.tags;
    const line = drawn.get(r.id);
    const km = Math.round(Number(t._len) / 100) / 10;
    const [lon, lat] = r.geometry!.coordinates!;
    const start = line?.[0] ?? { lat, lon };
    const loop = t.roundtrip === 'yes' || (t.roundtrip !== 'no' && !!line && line.length > 1 && gap(line[0]!, line.at(-1)!) < 0.4);
    const said = Number(t.ascent);
    const up = said > 0 && said < 3000 ? Math.round(said / 10) * 10 : ups.get(r.id);
    return {
      id: String(r.id), title: t.name!, ref: t.ref, km, up, loop, ...effort(km, up, loop, t.sac_scale), lat: start.lat, lon: start.lon,
      url: web(t.website) ?? `https://hiking.waymarkedtrails.org/#route?id=${r.id}`,
    };
  });
}

/** Nombre en el plan, sin repetir «ruta» si ya lo lleva. */
export const hikeTitle = (h: Hike) => (/^(ruta|rota|senda|sendero|circular)\b/i.test(h.title) ? h.title : `Ruta: ${h.title}`);
/** «12,4 km circular · 560 m de subida · unas 4 h · dificultad media» */
export const hikeText = (h: Hike) =>
  [
    `${h.km.toLocaleString('es')} km ${h.loop ? 'circular' : 'de ida'}`, h.up !== undefined && `${h.up.toLocaleString('es')} m de subida`,
    `${h.hours === 1 ? '1 h' : `${h.hours.toLocaleString('es')} h`}${h.loop ? '' : ' con la vuelta'}`, h.hard,
  ]
    .filter(Boolean)
    .join(' · ');

const WILD =
  'parque (?:nacional|natural|regional|periurbano)|reserva|area protegida|espacio natural|paisaje protegido|monumento natural|geoparque|sierra|macizo|conjunto montanoso|montana|monte|pico|cerro|volcan|cordillera|cumbre|puerto de montana|lago|laguna|embalse|pantano|cascada|salto|catarata|canon|garganta|desfiladero|barranco|hoz|playa|cala|cabo|isla|islote|bosque|hayedo|pinar|mirador|cueva|gruta|glaciar|acantilado|dunas?|marismas?|humedal|manantial|via verde|zona volcanica';
const NOT_WILD =
  'municipio|localidad|poblacion|pueblo|pedania|aldea|barrio|barriada|freguesia|comarca|comuna|distrito|provincia|region|ciudad|batalla|desastre|incendio|accidente|combate|estacion|apeadero|metro|escuela|facultad|universidad|observatorio|radiotelescopio|iglesia|ermita|santuario|abadia|monasterio|convento|castillo|palacio|casa|torre|faro|picota|arte rupestre|arqueologic[oa]|yacimiento|empresa|hotel|urbanizacion|club|equipo|cementerio|hospital|presidio|vino|denominacion|jardin';
const KIND_OF = new RegExp(`\\b(?:(${WILD})|(?:${NOT_WILD}))\\b`);
/** Si es un paraje lo dice lo primero que aparece en su descripción: «embalse de la provincia…» sí, «localidad de la sierra…» no. Sin descripción decide el nombre. */
export const isWild = (title: string, description = '') => !!KIND_OF.exec(fold(description || title))?.[1] && !/^(batalla|desastre|estacion|observatorio|refugio)\b/.test(fold(title));
export async function findNature(from: Pt): Promise<Sight[]> {
  return natureArticles(from.lat, from.lon, isWild);
}
