import * as SQLite from "expo-sqlite";
import { api, ApiError } from "./api";
import { queueKey } from "./secure";
import type { QueuedOp, SyncOp, SyncResult } from "./types";
import { clipExists, deleteAllClips, deleteClip } from "./voice-files";

/**
 * The offline shift queue. Every Clock In, Clock Out and service note is written here first, with
 * a `clientEventId` minted on the phone and the device's own time, then sent to
 * `/api/mobile/evv/sync` oldest first. The server answers each record on its own and never acts
 * twice on the same event id, so a lost response or a double tap is safe to resend.
 *
 * The database is SQLCipher (`useSQLCipher` in app.json), keyed by a random 256-bit key kept in the
 * keychain: narratives and signing codes are PHI and never sit on the phone in the clear. A record
 * leaves the queue only once the agency has it (applied or duplicate); a refused one is kept, marked
 * with the agency's reason, so the caregiver sees it rather than losing it. A `conflict` (the office
 * voided, closed or edited the visit while the phone was offline) is kept by the agency for review
 * and stays here as a quiet "kept for office review" line until dismissed.
 *
 * Writes are durable: `synchronous = FULL` means a record is on disk before `enqueue` resolves,
 * so the app can tell the caregiver it is saved even if the battery dies the next second.
 *
 * Voice notes go strictly behind everything else: a clip is uploaded only once every earlier record
 * has reached the agency and its visit is no longer open on the phone, so it always lands after the
 * visit's clock-out. Its audio file is deleted as soon as the agency confirms it.
 */

export interface QueueRow {
  clientEventId: string;
  type: QueuedOp["type"];
  op: QueuedOp;
  createdAt: string;
  attempts: number;
  status: "queued" | "rejected" | "conflict";
  message: string | null;
}

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;
const listeners = new Set<() => void>();

function db(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const key = await queueKey();
      const d = await SQLite.openDatabaseAsync("evvora-queue.db");
      // The key must be the first statement on a SQLCipher database. It is hex from our own
      // generator, so it cannot carry a quote.
      await d.execAsync(`PRAGMA key = "x'${key}'";`);
      await d.execAsync(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = FULL;
        CREATE TABLE IF NOT EXISTS ops (
          client_event_id TEXT PRIMARY KEY NOT NULL,
          type TEXT NOT NULL,
          payload TEXT NOT NULL,
          created_at TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'queued',
          message TEXT
        );
        CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
      `);
      return d;
    })().catch((e) => {
      dbPromise = null;
      throw e;
    });
  }
  return dbPromise;
}

function changed() {
  for (const fn of listeners) fn();
}

/** Re-render on any change to the queue (banner, active visit). */
export function subscribeQueue(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function enqueue(op: QueuedOp): Promise<void> {
  const d = await db();
  await d.runAsync(
    "INSERT OR IGNORE INTO ops (client_event_id, type, payload, created_at) VALUES (?, ?, ?, ?)",
    op.clientEventId, op.type, JSON.stringify(op), new Date().toISOString(),
  );
  changed();
}

type Row = { client_event_id: string; type: string; payload: string; created_at: string; attempts: number; status: string; message: string | null };
const toRow = (r: Row): QueueRow => ({
  clientEventId: r.client_event_id,
  type: r.type as QueuedOp["type"],
  op: JSON.parse(r.payload) as QueuedOp,
  createdAt: r.created_at,
  attempts: r.attempts,
  status: r.status === "rejected" ? "rejected" : r.status === "conflict" ? "conflict" : "queued",
  message: r.message,
});

export async function listQueue(): Promise<QueueRow[]> {
  const d = await db();
  const rows = await d.getAllAsync<Row>("SELECT * FROM ops ORDER BY created_at, rowid");
  return rows.map(toRow);
}

/** Clears a refused or office-review line the caregiver has read. A voice clip's audio goes with it. */
export async function dismissRejected(clientEventId: string): Promise<void> {
  const d = await db();
  const r = await d.getFirstAsync<Row>("SELECT * FROM ops WHERE client_event_id = ? AND status IN ('rejected', 'conflict')", clientEventId);
  if (!r) return;
  const op = toRow(r).op;
  if (op.type === "voice_note") deleteClip(op.fileUri);
  await d.runAsync("DELETE FROM ops WHERE client_event_id = ?", clientEventId);
  changed();
}

/* ---------- small encrypted key/value store (the visit in progress, the note draft) ---------- */

export async function kvGet<T>(key: string): Promise<T | null> {
  const d = await db();
  const r = await d.getFirstAsync<{ value: string }>("SELECT value FROM kv WHERE key = ?", key);
  if (!r) return null;
  try {
    return JSON.parse(r.value) as T;
  } catch {
    return null;
  }
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  const d = await db();
  if (value === null || value === undefined) await d.runAsync("DELETE FROM kv WHERE key = ?", key);
  else await d.runAsync("INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)", key, JSON.stringify(value));
  changed();
}

/** Signing out wipes everything this caregiver left on the phone, sent or not. */
export async function wipeQueue(): Promise<void> {
  const d = await db();
  await d.execAsync("DELETE FROM ops; DELETE FROM kv;");
  deleteAllClips();
  changed();
}

/* ---------- flushing ---------- */

export interface FlushOutcome {
  sent: number;
  remaining: number;
  rejected: number;
  conflicts: number;
  /** No network: the request never reached the agency. */
  offline: boolean;
  /** Any failed request (offline, rate-limited, server error): the caller backs off. */
  failed: boolean;
  results: SyncResult[];
}

let flushing: Promise<FlushOutcome> | null = null;

/**
 * Sends the queue oldest first, at most 50 records a request. Stops at the first `retry` or
 * `pending` answer so records never apply out of order. One flush at a time.
 */
export function flushQueue(onApplied?: (r: Extract<SyncResult, { status: "applied" | "duplicate" }>, op: QueuedOp) => Promise<void> | void): Promise<FlushOutcome> {
  if (!flushing) {
    flushing = run(onApplied).finally(() => {
      flushing = null;
    });
  }
  return flushing;
}

type Applied = Extract<SyncResult, { status: "applied" | "duplicate" }>;

async function run(onApplied?: Parameters<typeof flushQueue>[0]): Promise<FlushOutcome> {
  const d = await db();
  const out: FlushOutcome = { sent: 0, remaining: 0, rejected: 0, conflicts: 0, offline: false, failed: false, results: [] };
  let stop = false;
  for (let round = 0; round < 10 && !stop; round++) {
    const rows = (await d.getAllAsync<Row>("SELECT * FROM ops WHERE status = 'queued' AND type != 'voice_note' ORDER BY created_at, rowid LIMIT 50")).map(toRow);
    if (rows.length === 0) break;
    let results: SyncResult[];
    try {
      // A record that waited more than a minute on the phone counts as offline for the EVV audit
      // trail, whatever the network said when it was written.
      const now = Date.now();
      results = (await api.sync(rows.map((r) => ({ ...(r.op as SyncOp), offline: r.op.offline || now - new Date(r.op.recordedAt).getTime() > 60_000 })))).results;
    } catch (e) {
      out.failed = true;
      out.offline = e instanceof ApiError && e.offline;
      await d.runAsync(`UPDATE ops SET attempts = attempts + 1 WHERE status = 'queued' AND client_event_id IN (${rows.map(() => "?").join(",")})`, ...rows.map((r) => r.clientEventId));
      stop = true;
      break;
    }
    out.results.push(...results);
    for (const res of results) {
      const row = rows.find((r) => r.clientEventId === res.clientEventId);
      if (!row) continue;
      if (await settle(d, row, res, onApplied, out)) stop = true;
    }
    changed();
    if (rows.length < 50) break;
  }

  // Voice notes, only once nothing earlier is still waiting (so each lands behind its clock-out).
  if (!stop) {
    const ahead = await d.getFirstAsync<{ n: number }>("SELECT count(*) AS n FROM ops WHERE status = 'queued' AND type != 'voice_note'");
    const active = await kvGet<{ clockInEventId: string | null; visitId: string | null }>("active_visit").catch(() => null);
    if ((ahead?.n ?? 0) === 0) {
      const clips = (await d.getAllAsync<Row>("SELECT * FROM ops WHERE status = 'queued' AND type = 'voice_note' ORDER BY created_at, rowid")).map(toRow);
      for (const row of clips) {
        const op = row.op as Extract<QueuedOp, { type: "voice_note" }>;
        // The visit is still open on this phone: its clock-out has not been queued yet.
        if (active && ((op.clockInEventId && op.clockInEventId === active.clockInEventId) || (op.visitId && op.visitId === active.visitId))) break;
        if (!clipExists(op.fileUri)) {
          await d.runAsync("UPDATE ops SET status = 'rejected', message = ? WHERE client_event_id = ?",
            "The recording is no longer on this phone, so it could not be sent. Tell the office if the note mattered.", row.clientEventId);
          out.rejected++;
          continue;
        }
        let res: SyncResult;
        try {
          res = (await api.voice(op)).result;
        } catch (e) {
          out.failed = true;
          out.offline = e instanceof ApiError && e.offline;
          await d.runAsync("UPDATE ops SET attempts = attempts + 1 WHERE client_event_id = ?", row.clientEventId);
          break;
        }
        out.results.push(res);
        if (await settle(d, row, res, onApplied, out)) break;
      }
    }
  }

  const left = await d.getFirstAsync<{ n: number }>("SELECT count(*) AS n FROM ops WHERE status = 'queued'");
  out.remaining = left?.n ?? 0;
  changed();
  return out;
}

/** Applies one answer from the agency to its row. Returns true when the flush must stop here. */
async function settle(d: SQLite.SQLiteDatabase, row: QueueRow, res: SyncResult, onApplied: Parameters<typeof flushQueue>[0], out: FlushOutcome): Promise<boolean> {
  if (res.status === "applied" || res.status === "duplicate") {
    await onApplied?.(res as Applied, row.op);
    if (row.op.type === "voice_note") deleteClip(row.op.fileUri);
    await d.runAsync("DELETE FROM ops WHERE client_event_id = ?", row.clientEventId);
    out.sent++;
    return false;
  }
  if (res.status === "conflict") {
    // The agency kept it for the office. Nothing to resend; the line stays until dismissed.
    await d.runAsync("UPDATE ops SET status = 'conflict', message = ? WHERE client_event_id = ?", res.message, row.clientEventId);
    out.conflicts++;
    return false;
  }
  if (res.status === "rejected") {
    await d.runAsync("UPDATE ops SET status = 'rejected', message = ? WHERE client_event_id = ?", res.message, row.clientEventId);
    out.rejected++;
    if (row.type === "clock_in") {
      // Its note, clock-out and voice notes can never land now; hold them for the office instead of retrying forever.
      await d.runAsync(
        "UPDATE ops SET status = 'rejected', message = ? WHERE status = 'queued' AND json_extract(payload, '$.clockInEventId') = ?",
        "The clock-in for this visit was refused, so this record was not sent. Tell the office.", row.clientEventId,
      );
    }
    return false;
  }
  await d.runAsync("UPDATE ops SET attempts = attempts + 1, message = ? WHERE client_event_id = ?", "message" in res ? res.message : null, row.clientEventId);
  return true;
}
