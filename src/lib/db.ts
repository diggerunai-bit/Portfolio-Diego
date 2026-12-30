import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import type { BlobRow, Chat, Check, Doc, Expense, Item, Journal, Media, Note, Search, Settings, Trip } from './types';

interface Schema extends DBSchema {
  trips: { key: string; value: Trip };
  items: { key: string; value: Item; indexes: { tripId: string } };
  expenses: { key: string; value: Expense; indexes: { tripId: string } };
  media: { key: string; value: Media; indexes: { tripId: string } };
  journal: { key: string; value: Journal; indexes: { tripId: string } };
  docs: { key: string; value: Doc; indexes: { tripId: string } };
  checks: { key: string; value: Check; indexes: { tripId: string } };
  notes: { key: string; value: Note; indexes: { tripId: string } };
  searches: { key: string; value: Search; indexes: { tripId: string } };
  chats: { key: string; value: Chat };
  blobs: { key: string; value: BlobRow };
  settings: { key: string; value: Settings };
}

export type Rows = {
  trips: Trip;
  items: Item;
  expenses: Expense;
  media: Media;
  journal: Journal;
  docs: Doc;
  checks: Check;
  notes: Note;
  searches: Search;
  chats: Chat;
  blobs: BlobRow;
  settings: Settings;
};
export type Store = keyof Rows;
export type TripStore = 'items' | 'expenses' | 'media' | 'journal' | 'docs' | 'checks' | 'notes' | 'searches';
export const TRIP_STORES: TripStore[] = ['items', 'expenses', 'media', 'journal', 'docs', 'checks', 'notes', 'searches'];

let handle: Promise<IDBPDatabase<Schema>> | undefined;
export const db = () =>
  (handle ??= openDB<Schema>('bitacora', 2, {
    // Crea solo lo que falte: sirve para un móvil nuevo y para uno que ya tenía datos.
    upgrade(d) {
      const has = (s: Store) => d.objectStoreNames.contains(s);
      for (const s of TRIP_STORES) if (!has(s)) d.createObjectStore(s, { keyPath: 'id' }).createIndex('tripId', 'tripId');
      for (const s of ['trips', 'chats', 'blobs', 'settings'] as const) if (!has(s)) d.createObjectStore(s, { keyPath: 'id' });
    },
    // Otra pestaña con una versión más nueva necesita que esta suelte los datos.
    blocking: () => location.reload(),
  }));

export const uid = () => crypto.randomUUID();

const bus = new EventTarget();
export const emit = (store: Store) => bus.dispatchEvent(new Event(store));

export async function put<S extends Store>(store: S, row: Rows[S]) {
  await (await db()).put(store, row as never);
  emit(store);
}
export async function putAll<S extends Store>(store: S, rows: Rows[S][]) {
  if (!rows.length) return;
  const tx = (await db()).transaction(store, 'readwrite');
  for (const r of rows) void tx.store.put(r as never);
  await tx.done;
  emit(store);
}
export async function del(store: Store, ...ids: string[]) {
  const tx = (await db()).transaction(store, 'readwrite');
  for (const id of ids) void tx.store.delete(id);
  await tx.done;
  emit(store);
}
export const get = async <S extends Store>(store: S, id: string) =>
  (await (await db()).get(store, id)) as Rows[S] | undefined;
export const all = async <S extends Store>(store: S) => (await (await db()).getAll(store)) as unknown as Rows[S][];
export const ofTrip = async <S extends TripStore>(store: S, tripId: string) =>
  (await (await db()).getAllFromIndex(store, 'tripId' as never, tripId as never)) as unknown as Rows[S][];

/** Consultas de la pantalla que aún no han traído su primer dato. */
let waiting = 0;
/** Espera a que lo recién pintado tenga ya sus datos, para no enseñar una pantalla vacía. Nunca más de un instante. */
export async function settled(max = 300) {
  const until = performance.now() + max;
  let calm = 0;
  // Dos veces seguidas en calma: al llegar un dato se pinta algo que puede pedir otro.
  while (calm < 2 && performance.now() < until) {
    await new Promise((r) => setTimeout(r, 4));
    calm = waiting ? 0 : calm + 1;
  }
}
/** Cuenta como pendiente lo que tarde en llegar la primera vez. */
export function useWaiting(ready: boolean) {
  useLayoutEffect(() => {
    if (ready) return;
    waiting++;
    return () => void waiting--;
  }, [ready]);
}

/** Consulta que se repite sola cuando cambia alguno de los almacenes indicados. */
export function useLive<T>(query: () => Promise<T>, stores: Store[], deps: unknown[]): T | undefined {
  const [value, set] = useState<T>();
  const [got, setGot] = useState(false);
  useWaiting(got);
  useEffect(() => {
    let alive = true;
    let turn = 0;
    const run = () => {
      const mine = ++turn;
      void query().then((v) => {
        if (!alive || mine !== turn) return;
        set(() => v);
        setGot(true);
      });
    };
    run();
    for (const s of stores) bus.addEventListener(s, run);
    return () => {
      alive = false;
      for (const s of stores) bus.removeEventListener(s, run);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return value;
}

export async function deleteTrip(id: string) {
  const trip = await get('trips', id);
  const blobs = [...(await ofTrip('media', id)), ...(await ofTrip('docs', id))].map((r) => r.id);
  if (trip?.cover) blobs.push(trip.cover);
  for (const s of TRIP_STORES) await del(s, ...(await ofTrip(s, id)).map((r) => r.id));
  await del('chats', ...(await all('chats')).filter((c) => c.tripId === id).map((c) => c.id));
  await del('blobs', ...blobs);
  await del('trips', id);
}

/** Otro viaje igual: mismo plan, sin días ni reservas, para repetirlo o cambiarlo sin tocar el primero. */
export async function copyTrip(id: string): Promise<string | undefined> {
  const trip = await get('trips', id);
  if (!trip) return;
  const tripId = uid();
  const at = Date.now();
  const cover = trip.cover && (await get('blobs', trip.cover));
  const row: Trip = { ...trip, id: tripId, title: `${trip.title} (copia)`, start: undefined, end: undefined, demo: undefined, cover: undefined, createdAt: at };
  if (cover) await put('blobs', { id: (row.cover = uid()), blob: cover.blob });
  const same = <T extends { id: string; tripId: string }>(r: T): T => ({ ...r, id: uid(), tripId });
  await putAll('items', (await ofTrip('items', id)).map((i) => ({ ...same(i), date: undefined, endDate: undefined, status: 'idea', code: undefined, auto: undefined, createdAt: at + (i.createdAt - trip.createdAt) })));
  await putAll('checks', (await ofTrip('checks', id)).map((c) => ({ ...same(c), done: false })));
  await putAll('notes', (await ofTrip('notes', id)).map(same));
  await put('trips', row);
  return tripId;
}

export const DEFAULTS: Settings = {
  id: 'app',
  ready: false,
  style: 'portada',
  theme: 'auto',
  currency: 'EUR',
  engine: 'auto',
};
export const getSettings = async (): Promise<Settings> => ({ ...DEFAULTS, ...(await get('settings', 'app')) });
export const saveSettings = async (patch: Partial<Settings>) =>
  put('settings', { ...(await getSettings()), ...patch, id: 'app' });

/* Los ajustes deciden cómo se pinta todo: se tienen a mano desde el principio para que nada salga primero con otro aspecto. */
let now: Settings | undefined;
const watchers = new Set<() => void>();
const reread = () =>
  getSettings().then((s) => {
    now = s;
    watchers.forEach((f) => f());
  });
bus.addEventListener('settings', () => void reread());
export const useSettings = () =>
  useSyncExternalStore((f) => {
    watchers.add(f);
    if (!now) void reread();
    return () => void watchers.delete(f);
  }, () => now);
