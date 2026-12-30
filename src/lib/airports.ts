export interface Airport {
  code: string;
  name: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  large: boolean;
}
type Row = [string, string, string, string, number, number, number];

/** Nombres en español que no coinciden con los del listado, que está en inglés. */
const ALIAS: Record<string, string> = {
  londres: 'london', 'nueva york': 'new york', roma: 'rome', milan: 'milan', venecia: 'venice', florencia: 'florence',
  napoles: 'naples', turin: 'turin', lisboa: 'lisbon', oporto: 'porto', bruselas: 'brussels', amberes: 'antwerp',
  ginebra: 'geneva', zurich: 'zurich', basilea: 'basel', viena: 'vienna', praga: 'prague', varsovia: 'warsaw',
  cracovia: 'krakow', atenas: 'athens', estocolmo: 'stockholm', copenhague: 'copenhagen', moscu: 'moscow',
  'san petersburgo': 'saint petersburg', estambul: 'istanbul', 'el cairo': 'cairo', marrakech: 'marrakech',
  tokio: 'tokyo', pekin: 'beijing', seul: 'seoul', 'nueva delhi': 'delhi', bombay: 'mumbai', singapur: 'singapore',
  bangkok: 'bangkok', munich: 'munich', colonia: 'cologne', hamburgo: 'hamburg', berlin: 'berlin', edimburgo: 'edinburgh',
  dublin: 'dublin', niza: 'nice', marsella: 'marseille', burdeos: 'bordeaux', ibiza: 'ibiza', 'la habana': 'havana',
  'ciudad de mexico': 'mexico city', filadelfia: 'philadelphia', 'los angeles': 'los angeles', cerdena: 'cagliari',
  reikiavik: 'reykjavik', bucarest: 'bucharest', belgrado: 'belgrade', sofia: 'sofia', budapest: 'budapest',
  'ciudad del cabo': 'cape town', argel: 'algiers', tunez: 'tunis', dubai: 'dubai', yakarta: 'jakarta', sidney: 'sydney',
};

/** Cómo se dice en español la ciudad de cada aeropuerto: el listado la trae en inglés o con el pueblo donde está la pista. */
const SPANISH: Record<string, string> = {
  algiers: 'Argel', amsterdam: 'Ámsterdam', antwerp: 'Amberes', athens: 'Atenas', beijing: 'Pekín', beirut: 'Beirut', belgrade: 'Belgrado', berlin: 'Berlín',
  bologna: 'Bolonia', brussels: 'Bruselas', bucharest: 'Bucarest', cairo: 'El Cairo', 'cape town': 'Ciudad del Cabo', copenhagen: 'Copenhague', damascus: 'Damasco',
  dublin: 'Dublín', 'dusseldorf': 'Düsseldorf', edinburgh: 'Edimburgo', florence: 'Florencia', 'frankfurt am main': 'Fráncfort', geneva: 'Ginebra', genova: 'Génova',
  genoa: 'Génova', gothenburg: 'Gotemburgo', hamburg: 'Hamburgo', hannover: 'Hannover', havana: 'La Habana', heraklion: 'Heraclión', istanbul: 'Estambul', jakarta: 'Yakarta',
  jerusalem: 'Jerusalén', krakow: 'Cracovia', leipzig: 'Leipzig', lisbon: 'Lisboa', london: 'Londres', luxembourg: 'Luxemburgo', lyon: 'Lyon', marrakech: 'Marrakech',
  marrakesh: 'Marrakech', marseille: 'Marsella', 'mexico city': 'Ciudad de México', milan: 'Milán', moscow: 'Moscú', mumbai: 'Bombay', munich: 'Múnich', naples: 'Nápoles',
  napoli: 'Nápoles', 'new delhi': 'Nueva Delhi', delhi: 'Nueva Delhi', 'new orleans': 'Nueva Orleans', 'new york': 'Nueva York', nice: 'Niza', nuremberg: 'Núremberg',
  paris: 'París', philadelphia: 'Filadelfia', porto: 'Oporto', prague: 'Praga', reykjavik: 'Reikiavik', rome: 'Roma', 'saint petersburg': 'San Petersburgo',
  'st. petersburg': 'San Petersburgo', 'san bartolome': 'Lanzarote', seoul: 'Seúl', singapore: 'Singapur', stockholm: 'Estocolmo', strasbourg: 'Estrasburgo', sydney: 'Sídney',
  thessaloniki: 'Salónica', tokyo: 'Tokio', tunis: 'Túnez', turin: 'Turín', torino: 'Turín', venice: 'Venecia', verona: 'Verona', vienna: 'Viena', warsaw: 'Varsovia',
  zurich: 'Zúrich', dubai: 'Dubái', bangkok: 'Bangkok', casablanca: 'Casablanca', 'gran canaria island': 'Gran Canaria', 'el matorral': 'Fuerteventura',
};
const SPANISH_CODE: Record<string, string> = {
  BRU: 'Bruselas', CRL: 'Bruselas (Charleroi)', BOD: 'Burdeos', BSL: 'Basilea', MLH: 'Basilea', CGN: 'Colonia', GLA: 'Glasgow', IBZ: 'Ibiza', IST: 'Estambul', SAW: 'Estambul',
  ISL: 'Estambul', KBP: 'Kiev', LCA: 'Lárnaca', MLA: 'Malta', TLS: 'Toulouse', VRN: 'Verona', TSF: 'Venecia (Treviso)', CIA: 'Roma (Ciampino)', BVA: 'París (Beauvais)',
  EWR: 'Nueva York (Newark)', PMI: 'Palma', FMO: 'Münster', HHN: 'Fráncfort (Hahn)',
};
export const cityName = (a: Pick<Airport, 'code' | 'city'>): string => SPANISH_CODE[a.code] ?? SPANISH[fold(a.city)] ?? a.city;

export const fold = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

let list: Promise<Airport[]> | undefined;
export const airports = () =>
  (list ??= import('../data/airports.json').then((m) =>
    (m.default as unknown as Row[]).map(([code, name, city, country, lat, lon, large]) => ({
      code, name, city, country, lat, lon, large: large === 1,
    })),
  ));

export function rank(all: Airport[], text: string, limit = 8): Airport[] {
  const q = fold(text);
  if (q.length < 2) return [];
  const alias = ALIAS[q] ?? Object.entries(ALIAS).find(([k]) => q.length > 2 && k.startsWith(q))?.[1];
  const score = (a: Airport) => {
    const city = fold(a.city);
    const name = fold(a.name);
    const spanish = fold(cityName(a));
    if (a.code.toLowerCase() === q) return 100;
    let s = 0;
    if (alias && city.startsWith(alias)) s = 80;
    else if (city === q || spanish === q) s = 85;
    else if (city.startsWith(q) || spanish.startsWith(q)) s = 70;
    else if (alias && name.includes(alias)) s = 55;
    else if (name.includes(q)) s = 50;
    return s && s + (a.large ? 10 : 0);
  };
  return all
    .map((a) => [score(a), a] as const)
    .filter(([s]) => s > 0)
    .sort((x, y) => y[0] - x[0] || x[1].code.localeCompare(y[1].code))
    .slice(0, limit)
    .map(([, a]) => a);
}
export const searchAirports = async (text: string, limit?: number) => rank(await airports(), text, limit);
export const airport = async (code?: string) => (code ? (await airports()).find((a) => a.code === code) : undefined);

export function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number) {
  const r = Math.PI / 180;
  const h =
    Math.sin(((bLat - aLat) * r) / 2) ** 2 +
    Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(((bLon - aLon) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** El aeropuerto más útil cerca de un punto: prefiere uno grande aunque haya otro pequeño más próximo. */
export async function nearestAirport(lat: number, lon: number): Promise<Airport | undefined> {
  const near = (await airports())
    .map((a) => ({ a, d: distanceKm(lat, lon, a.lat, a.lon) }))
    .filter((x) => x.d < 200)
    .sort((x, y) => x.d + (x.a.large ? 0 : 60) - (y.d + (y.a.large ? 0 : 60)));
  return near[0]?.a;
}
