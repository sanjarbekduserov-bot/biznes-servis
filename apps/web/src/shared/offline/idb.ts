// Kichik IndexedDB yordamchisi (bog'liqliksiz). Brauzer xotirasi bo'lmasa (shaxsiy rejim) —
// xotiradagi zaxira ishlatiladi: ilova baribir ishlaydi, faqat oflayn navbat sahifa yangilanganda yo'qoladi.
const DB = 'biznes';
const VERSION = 1;
export type Store = 'products' | 'outbox' | 'review' | 'kv';

let dbp: Promise<IDBDatabase | null> | null = null;
const mem = new Map<string, Map<string, unknown>>();

function open(): Promise<IDBDatabase | null> {
  dbp ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of ['products', 'outbox', 'review', 'kv']) {
          if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbp;
}

function memStore(s: Store) {
  let m = mem.get(s);
  if (!m) { m = new Map(); mem.set(s, m); }
  return m;
}

async function tx<T>(s: Store, mode: IDBTransactionMode, fn: (st: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  if (!db) throw new Error('no-idb');
  return new Promise((resolve, reject) => {
    const t = db.transaction(s, mode);
    const r = fn(t.objectStore(s));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function put<T>(s: Store, key: string, value: T): Promise<void> {
  try { await tx(s, 'readwrite', (st) => st.put(value, key)); } catch { memStore(s).set(key, value); }
}
export async function get<T>(s: Store, key: string): Promise<T | undefined> {
  try { return await tx<T>(s, 'readonly', (st) => st.get(key) as IDBRequest<T>); } catch { return memStore(s).get(key) as T | undefined; }
}
export async function del(s: Store, key: string): Promise<void> {
  try { await tx(s, 'readwrite', (st) => st.delete(key)); } catch { memStore(s).delete(key); }
}
export async function all<T>(s: Store): Promise<T[]> {
  try { return await tx<T[]>(s, 'readonly', (st) => st.getAll() as IDBRequest<T[]>); } catch { return [...memStore(s).values()] as T[]; }
}
export async function clear(s: Store): Promise<void> {
  try { await tx(s, 'readwrite', (st) => st.clear()); } catch { memStore(s).clear(); }
}
