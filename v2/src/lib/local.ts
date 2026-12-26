// The phone's own copy: expressions, MP3s and ratings not yet sent. Works offline.
import type { Expression } from "./types";

export type PendingReview = {
  seq?: number;
  expression_id: string;
  rating: "again" | "learned";
  direction: "ja-pt" | "pt-ja";
  reviewed_at: string;
};

const DB_NAME = "caderno-v2";
let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore("expressions", { keyPath: "id" });
      db.createObjectStore("audio");
      db.createObjectStore("outbox", { keyPath: "seq", autoIncrement: true });
      db.createObjectStore("meta");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opening;
}

async function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = run(t.objectStore(store));
    t.oncomplete = () => resolve(req ? req.result : (undefined as T));
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const local = {
  allExpressions: () => tx<Expression[]>("expressions", "readonly", (s) => s.getAll()),
  putExpressions: (rows: Expression[]) => tx("expressions", "readwrite", (s) => { rows.forEach((r) => s.put(r)); }),
  deleteExpressions: (ids: string[]) => tx("expressions", "readwrite", (s) => { ids.forEach((id) => s.delete(id)); }),

  audio: (clipId: string) => tx<Blob | undefined>("audio", "readonly", (s) => s.get(clipId)),
  audioKeys: () => tx<IDBValidKey[]>("audio", "readonly", (s) => s.getAllKeys()) as Promise<string[]>,
  putAudio: (clipId: string, blob: Blob) => tx("audio", "readwrite", (s) => { s.put(blob, clipId); }),
  deleteAudio: (ids: string[]) => tx("audio", "readwrite", (s) => { ids.forEach((id) => s.delete(id)); }),

  outbox: () => tx<PendingReview[]>("outbox", "readonly", (s) => s.getAll()),
  queue: (r: PendingReview) => tx("outbox", "readwrite", (s) => { s.add(r); }),
  dequeue: (seq: number) => tx("outbox", "readwrite", (s) => { s.delete(seq); }),

  get: <T>(key: string) => tx<T | undefined>("meta", "readonly", (s) => s.get(key)),
  set: (key: string, value: unknown) => tx("meta", "readwrite", (s) => { s.put(value, key); }),

  /** On sign-out: another account must never see this one's data. */
  async clear() {
    const db = await open();
    await Promise.all(["expressions", "audio", "outbox", "meta"].map((n) =>
      new Promise<void>((res, rej) => { const t = db.transaction(n, "readwrite"); t.objectStore(n).clear(); t.oncomplete = () => res(); t.onerror = () => rej(t.error); })));
  },
};
