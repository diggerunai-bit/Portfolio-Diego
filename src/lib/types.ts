export type Kind = 'vuelo' | 'alojamiento' | 'transporte' | 'actividad' | 'comida' | 'otro';
/** `barato`: gastar lo mínimo posible, sin mirar comodidad ni tiempo. */
export type Level = 'barato' | 'mochilero' | 'medio' | 'comodo' | 'lujo';
export type Style = 'pagina' | 'portada' | 'salidas';
export type Theme = 'auto' | 'light' | 'dark';
export type AgentId = 'planificador' | 'vuelos' | 'alojamiento' | 'actividades' | 'presupuesto' | 'local';

export interface Trip {
  id: string;
  title: string;
  emoji: string;
  destination: string;
  lat?: number;
  lon?: number;
  start?: string;
  end?: string;
  currency: string;
  budget?: number;
  level: Level;
  travellers: number;
  /** Aeropuertos IATA de salida y llegada. */
  origin?: string;
  airport?: string;
  /** Id en el almacén `blobs`. */
  cover?: string;
  coverCredit?: string;
  /** Apuntes de lo que se quiere hacer, una cosa por línea. La búsqueda automática los mete en el plan. */
  wishes?: string;
  /** Cómo se prefiere llegar. Sin elegir, la app propone lo que más conviene. */
  by?: Way;
  /** Cuánta montaña y aire libre meter en el plan. */
  outdoors?: 'algo' | 'mucho';
  /** Reparto del presupuesto en % por categoría, si se ha ajustado a mano. */
  shares?: Record<Kind, number>;
  demo?: boolean;
  createdAt: number;
}

export interface Item {
  id: string;
  tripId: string;
  kind: Kind;
  title: string;
  date?: string;
  endDate?: string;
  time?: string;
  endTime?: string;
  place?: string;
  lat?: number;
  lon?: number;
  price?: number;
  currency?: string;
  /** Unidades de la moneda del viaje por cada unidad de `currency`. */
  rate?: number;
  status: 'idea' | 'reservado';
  code?: string;
  link?: string;
  notes?: string;
  from?: string;
  to?: string;
  /** Lo puso la búsqueda automática y nadie lo ha tocado: otra búsqueda puede cambiarlo. */
  auto?: boolean;
  /** Trayecto de ida o de vuelta en tren, autobús o coche. */
  leg?: 'ida' | 'vuelta';
  /** Traslado que hace falta para coger el vuelo barato («llegar») o por dormir lejos («dormir»). */
  hop?: 'llegar' | 'dormir';
  createdAt: number;
}

/* ---------- Búsqueda automática ---------- */

export interface Leg {
  from: string;
  to: string;
  /** Hora local, AAAA-MM-DDTHH:mm. */
  dep: string;
  arr: string;
  minutes: number;
  stops: number;
  airlines: string;
  numbers: string;
  /** Kilómetros que quedan desde donde se llega hasta el destino. */
  left?: number;
}
/** Traslado largo por carretera, porque el vuelo o el trayecto barato no sale de casa o no llega al destino. */
export interface Hop {
  /** A coger el vuelo, del aeropuerto al destino, del destino al de vuelta y del último a casa. */
  part: 'sale' | 'llega' | 'va' | 'vuelve';
  from: string;
  to: string;
  km: number;
  /** Estimado para todos, en la moneda del viaje. */
  price: number;
  /** El de cualquier viaje a esa ciudad: sirve para comparar vuelos, pero no se suma al precio. */
  usual?: boolean;
}
interface Offer {
  id: string;
  /** Precio total para todos los viajeros, en `currency`. */
  price: number;
  currency: string;
  rate: number;
  link: string;
}
export interface Flight extends Offer {
  out: Leg;
  back?: Leg;
  /** Quién lo vende. En búsquedas antiguas falta: era Kiwi.com. */
  seller?: string;
  bags: { small: number; cabin: number; hold: number };
  /** Solo buscando lo más barato. */
  hops?: Hop[];
  /** Son dos billetes sueltos. Esto es la vuelta; `price` y `link` de arriba son el total y la ida. */
  apart?: { price: number; currency: string; rate: number; link: string; seller: string; /** Quién vende la ida. */ first: string };
}
export type Way = 'avion' | 'tren' | 'bus' | 'coche';
/** Ida y vuelta sin avión. */
export interface Ride {
  id: string;
  mode: Exclude<Way, 'avion'>;
  out: Leg;
  back?: Leg;
  km: number;
  /** Estimación para todos los viajeros, en la moneda del viaje. */
  price: number;
  low: number;
  high: number;
  hops?: Hop[];
  /** Web de la compañía. */
  site?: string;
  /** El horario es el de otra semana: el de la fecha del viaje aún no se ha publicado. */
  reference?: boolean;
}
export interface Hike {
  id: string;
  title: string;
  ref?: string;
  km: number;
  /** Metros de subida. */
  up?: number;
  loop: boolean;
  hours: number;
  hard: 'fácil' | 'media' | 'difícil';
  /** Punto de salida. */
  lat: number;
  lon: number;
  url: string;
}
export interface Stay extends Offer {
  name: string;
  area: string;
  stars: number;
  score: number;
  reviews: number;
  seller: string;
  perks: string[];
  lat: number;
  lon: number;
  km: number;
  from: string;
  to: string;
  thumb?: string;
  /** Habitaciones, si no son las de siempre (una para cada dos). */
  rooms?: number;
  /** Aeropuerto junto al que está, si no es en el destino. */
  near?: string;
  /** Qué habitación es, cuando el buscador lo dice. */
  room?: string;
  /** Sin enlace directo: la reserva se prepara en lastminute.com cuando se pide. */
  book?: { place: string; hotel: number; guests: string };
  /** Lo que costaría, más o menos, ir y venir al destino por dormir lejos. En la moneda del viaje. */
  extra?: number;
}
export interface Sight {
  title: string;
  description: string;
  lat: number;
  lon: number;
  thumb?: string;
  url: string;
}
export interface TourSlot {
  /** Sin hora: una entrada para cualquier momento del día, o aún no se sabe. */
  time?: string;
  /** Euros por persona ese día. */
  price?: number;
  /** Si es en español, cuando se sabe. */
  es?: boolean;
  /** Hora y precio ya confirmados uno a uno. */
  sure?: boolean;
}
/** Una actividad que se puede reservar. */
export interface Tour {
  id: string;
  /** Free tour: se paga la voluntad. */
  free: boolean;
  title: string;
  url: string;
  rating: number;
  reviews: number;
  minutes: number;
  /** Euros por persona, «desde». */
  price?: number;
  /** Unidades de la moneda del viaje por euro. */
  rate: number;
  lat?: number;
  lon?: number;
  /** Del centro del destino. */
  km?: number;
  thumb?: string;
  /** No consta que sea en español. */
  foreign?: boolean;
  days: Record<string, TourSlot[]>;
  /** Todavía no se han abierto las fechas del viaje. */
  open?: boolean;
}
export interface Video {
  id: string;
  title: string;
  channel: string;
  year: number;
  views: number;
  thumb?: string;
}
export type StepId = 'vuelo' | 'alojamiento' | 'sitios' | 'maleta';
export interface Step {
  state: 'busca' | 'hecho' | 'falta' | 'fallo';
  text: string;
}
/** Último resultado de la búsqueda automática de un viaje. */
export interface Search {
  id: string;
  tripId: string;
  at: number;
  /** Datos del viaje con los que se buscó, para avisar si han cambiado. */
  key: string;
  steps: Record<StepId, Step>;
  flights: Flight[];
  flight?: string;
  rides?: Ride[];
  ride?: string;
  /** Cómo se va: con el vuelo o con el trayecto elegido. */
  way?: Way;
  stays: Stay[];
  stay?: string;
  sights: Sight[];
  wild?: Sight[];
  hikes?: Hike[];
  /** Actividades que se pueden reservar. Se buscan cuando se quiere lo más barato posible. */
  tours?: Tour[];
  /** Los más vistos de YouTube sobre el destino, si hay clave. Se guardan 30 días como mucho. */
  videos?: Video[];
  videosAt?: number;
  videoError?: string;
  /** Las mismas noches moviendo el viaje unos días, si sale bastante más barato. `null`: se ha mirado y no hay nada mejor. */
  other?: { start: string; end: string; total: number } | null;
  /** Las rutas no llegaron porque el servidor estaba lleno: se siguen buscando. */
  dry?: boolean;
}

export interface Expense {
  id: string;
  tripId: string;
  kind: Kind;
  title: string;
  amount: number;
  currency: string;
  rate: number;
  date: string;
  createdAt: number;
}

export interface Media {
  id: string;
  tripId: string;
  type: 'foto' | 'video';
  thumb?: Blob;
  mime: string;
  name: string;
  caption?: string;
  /** Fecha y hora local en que se tomó: AAAA-MM-DDTHH:mm. */
  takenAt: string;
  lat?: number;
  lon?: number;
  width?: number;
  height?: number;
  duration?: number;
  size: number;
  createdAt: number;
}

export interface Journal {
  id: string;
  tripId: string;
  date: string;
  text: string;
}

export interface Doc {
  id: string;
  tripId: string;
  name: string;
  mime: string;
  size: number;
  createdAt: number;
}

export interface Check {
  id: string;
  tripId: string;
  text: string;
  group: string;
  done: boolean;
  createdAt: number;
}

export interface Note {
  id: string;
  tripId: string;
  title: string;
  body: string;
  updatedAt: number;
}

export interface BlobRow {
  id: string;
  blob: Blob;
}

export interface Settings {
  id: 'app';
  ready: boolean;
  style: Style;
  theme: Theme;
  currency: string;
  origin?: string;
  apiKey?: string;
  /** Clave gratuita de YouTube para ver aquí los vídeos con más visitas. */
  youtubeKey?: string;
  /** `auto` elige modelo y esfuerzo en cada pregunta; si no, el modelo fijo. */
  engine: string;
  /** Ciudad de la que se sale en tren, autobús o coche, si no es la del aeropuerto. */
  base?: { name: string; lat: number; lon: number };
  /** Texto que solo se ve al tocar cinco veces el título de Ajustes. No sale del móvil ni entra en las copias. */
  secret?: string;
}

/** Modelo y esfuerzo con los que se atiende un mensaje. */
export interface Route {
  model: string;
  effort: 'low' | 'medium';
}

/** Cambio hecho por un asistente, con lo necesario para deshacerlo. */
export interface AgentAction {
  label: string;
  undo: { store: 'items' | 'expenses' | 'checks' | 'notes'; ids: string[] } | { trip: Trip } | null;
  undone?: boolean;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
  searches?: string[];
  sources?: { url: string; title: string }[];
  actions?: AgentAction[];
  attachments?: string[];
  error?: string;
  /** Quién ha respondido y cuánto ha costado, en dólares. */
  by?: Route;
  cost?: number;
  /** Mensajes que tenía `Chat.api` antes de este turno. */
  from?: number;
}

export interface Chat {
  id: string;
  agent: AgentId;
  tripId?: string;
  /** Fijos durante toda la conversación: la API rechaza un historial cuyo principio cambia. */
  system: string;
  toolsVersion: number;
  dropThinking?: boolean;
  api: unknown[];
  turns: ChatTurn[];
  cost: number;
  updatedAt: number;
}
