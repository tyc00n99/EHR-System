/**
 * The phone's offline shift queue (Dec 11, 2026). Punches recorded with no signal wait here in
 * IndexedDB, never in localStorage, until `OfflineSyncProvider` replays them to `/api/visits/sync`.
 * Each record is deleted the moment the server confirms it, so nothing about a visit stays on the
 * phone longer than it has to.
 *
 * Three stores in `evvora_offline_shifts_v1`:
 *  - `ops`: queued mutations, FIFO by `seq`, keyed by their `idempotencyKey`.
 *  - `drafts`: the in-progress shift note and outcome toggles, saved every few seconds so closing
 *    the app mid-shift loses nothing. Cleared at clock-out.
 *  - `prints`: Audit protection fingerprints (hashes, never note text) per client, for offline scoring.
 *
 * Browser-only; every function resolves to a harmless default when IndexedDB is unavailable.
 */

export type ShiftAction = "clock_in" | "clock_out" | "draft_note";

export interface QueuedOp {
  idempotencyKey: string;
  seq: number;
  action: ShiftAction;
  payload: Record<string, unknown>;
  clientRecordedAt: string;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  retryCount: number;
  lastError: string | null;
  /** Set when the server refused the record outright: it stays for the caregiver to see, and is not retried. */
  failed?: boolean;
  nextAttemptAt?: number;
  /** Enough to draw the shift while its clock-in is still on the phone. Never sent to the server. */
  display?: { personName: string; serviceLabel: string; serviceCode: string; modifiers: string[]; personId: string };
}

export interface ShiftDraft {
  /** The visit id, or `key:<clockInKey>` for a shift whose clock-in has not synced. */
  id: string;
  note: string;
  outcomes: Record<string, string>;
  placeOfService: string;
  savedAt: string;
}

const DB_NAME = "evvora_offline_shifts_v1";
const VERSION = 1;
export const QUEUE_EVENT = "evvora:offline-queue";

let opening: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (opening) return opening;
  opening = new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("ops")) db.createObjectStore("ops", { keyPath: "idempotencyKey" }).createIndex("seq", "seq");
      if (!db.objectStoreNames.contains("drafts")) db.createObjectStore("drafts", { keyPath: "id" });
      if (!db.objectStoreNames.contains("prints")) db.createObjectStore("prints", { keyPath: "personId" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { opening = null; resolve(null); };
    req.onblocked = () => resolve(null);
  });
  return opening;
}

function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return open().then((db) => new Promise<T | undefined>((resolve) => {
    if (!db) return resolve(undefined);
    let result: T | undefined;
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    if (req) req.onsuccess = () => { result = req.result; };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => resolve(undefined);
    tx.onabort = () => resolve(undefined);
  }));
}

const notify = () => { if (typeof window !== "undefined") window.dispatchEvent(new Event(QUEUE_EVENT)); };

export function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Adds a punch to the end of the queue. */
export async function enqueue(op: Omit<QueuedOp, "seq" | "retryCount" | "lastError">): Promise<QueuedOp> {
  const row: QueuedOp = { ...op, seq: Date.now() + Math.random() / 1000, retryCount: 0, lastError: null };
  await run("ops", "readwrite", (s) => s.put(row));
  notify();
  return row;
}

/** Oldest first. */
export async function listQueued(): Promise<QueuedOp[]> {
  const rows = (await run<QueuedOp[]>("ops", "readonly", (s) => s.getAll())) ?? [];
  return rows.sort((a, b) => a.seq - b.seq);
}

export async function updateQueued(op: QueuedOp): Promise<void> {
  await run("ops", "readwrite", (s) => s.put(op));
  notify();
}

/** Called the moment the server confirms a record. */
export async function removeQueued(key: string): Promise<void> {
  await run("ops", "readwrite", (s) => s.delete(key));
  notify();
}

export async function saveDraft(d: ShiftDraft): Promise<void> {
  await run("drafts", "readwrite", (s) => s.put(d));
}

export async function loadDraft(id: string): Promise<ShiftDraft | null> {
  return (await run<ShiftDraft>("drafts", "readonly", (s) => s.get(id))) ?? null;
}

export async function clearDraft(id: string): Promise<void> {
  await run("drafts", "readwrite", (s) => s.delete(id));
}

export interface CachedPrints { personId: string; savedAt: string; baselines: { id: string; at: string; fp: { shingles: number[]; terms: [number, number][] } }[] }

export async function savePrints(p: CachedPrints): Promise<void> {
  await run("prints", "readwrite", (s) => s.put(p));
}

export async function loadPrints(personId: string): Promise<CachedPrints | null> {
  return (await run<CachedPrints>("prints", "readonly", (s) => s.get(personId))) ?? null;
}

/** Exponential backoff with jitter: 2 s, 4 s, 8 s … capped at five minutes. */
export function backoffMs(retryCount: number): number {
  const base = Math.min(300_000, 2_000 * 2 ** Math.min(retryCount, 8));
  return base / 2 + Math.random() * (base / 2);
}

/** A fetch or server-action failure that means "no signal", as opposed to an answer. */
export function isNetworkError(e: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return e instanceof TypeError || (e instanceof Error && /fetch|network|load failed|timed? ?out|connection/i.test(e.message));
}
