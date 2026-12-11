"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { QUEUE_EVENT, backoffMs, listQueued, removeQueued, updateQueued, type QueuedOp } from "@/lib/offline-shift-queue";

/**
 * Replays the phone's offline shift queue (Dec 11, 2026). Mounted once in the app shell. It flushes
 * on mount, when the phone comes back online, and when the app returns to the foreground: one
 * record at a time, oldest first, through `POST /api/visits/sync`, deleting each record the moment
 * the server answers 200. A "not yet" answer or a dropped connection backs off exponentially; a
 * refusal stays on the phone, marked, for the caregiver to see.
 */

export interface SyncState {
  online: boolean;
  syncing: boolean;
  /** Records still waiting, oldest first (refused ones included, flagged `failed`). */
  queue: QueuedOp[];
  ready: boolean;
  flush: () => Promise<void>;
}

const Ctx = createContext<SyncState>({ online: true, syncing: false, queue: [], ready: false, flush: async () => {} });

export function useOfflineSync() {
  return useContext(Ctx);
}

export function OfflineSyncProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [online, setOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [queue, setQueue] = useState<QueuedOp[]>([]);
  const [ready, setReady] = useState(false);
  const busy = useRef(false);
  const timer = useRef<number | null>(null);
  const flushRef = useRef<() => Promise<void>>(async () => {});

  const reload = useCallback(async () => {
    setQueue(await listQueued());
    setReady(true);
  }, []);

  const flush = useCallback(async () => {
    if (busy.current || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
    busy.current = true;
    if (timer.current) { window.clearTimeout(timer.current); timer.current = null; }
    let synced = 0;
    let wait: number | null = null;
    try {
      const ops = (await listQueued()).filter((o) => !o.failed && o.action !== "draft_note");
      if (ops.length) setSyncing(true);
      for (const op of ops) {
        if (op.nextAttemptAt && op.nextAttemptAt > Date.now()) { wait = op.nextAttemptAt - Date.now(); break; }
        let res: Response;
        try {
          res = await fetch("/api/visits/sync", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            cache: "no-store",
            body: JSON.stringify({ idempotencyKey: op.idempotencyKey, action: op.action, clientRecordedAt: op.clientRecordedAt, payload: op.payload, lat: op.lat, lng: op.lng, accuracy: op.accuracy }),
          });
        } catch {
          const next = { ...op, retryCount: op.retryCount + 1, lastError: "No signal", nextAttemptAt: Date.now() + backoffMs(op.retryCount) };
          await updateQueued(next);
          wait = next.nextAttemptAt - Date.now();
          break;
        }
        const body = (await res.json().catch(() => ({}))) as { message?: string; warning?: string };
        if (res.ok) {
          await removeQueued(op.idempotencyKey);
          synced++;
          if (body.warning) toast.warning(body.warning);
          continue;
        }
        if (res.status === 401) { await updateQueued({ ...op, lastError: body.message ?? "Sign in again to sync." }); break; }
        if (res.status === 409 || res.status >= 500) {
          // Not yet, or our side hiccupped: keep FIFO order and come back later.
          const next = { ...op, retryCount: op.retryCount + 1, lastError: body.message ?? "Waiting to sync", nextAttemptAt: Date.now() + backoffMs(op.retryCount) };
          await updateQueued(next);
          wait = next.nextAttemptAt - Date.now();
          break;
        }
        await updateQueued({ ...op, failed: true, lastError: body.message ?? "The agency could not accept this record." });
        toast.error(body.message ?? "A saved punch could not sync. Ask your supervisor.");
      }
    } finally {
      busy.current = false;
      setSyncing(false);
      await reload();
      if (synced) {
        toast.success(synced === 1 ? "Your saved shift synced." : `${synced} saved punches synced.`);
        router.refresh();
      }
      if (wait != null) timer.current = window.setTimeout(() => { void flushRef.current(); }, Math.max(1_000, wait));
    }
  }, [reload, router]);

  useEffect(() => { flushRef.current = flush; }, [flush]);

  useEffect(() => {
    const up = () => { setOnline(true); void flushRef.current(); };
    const down = () => setOnline(false);
    const vis = () => { if (document.visibilityState === "visible") void flushRef.current(); };
    const changed = () => { void reload(); };
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    document.addEventListener("visibilitychange", vis);
    window.addEventListener(QUEUE_EVENT, changed);
    const first = window.setTimeout(() => { setOnline(navigator.onLine); void reload().then(() => flushRef.current()); }, 0);
    return () => {
      window.clearTimeout(first);
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
      document.removeEventListener("visibilitychange", vis);
      window.removeEventListener(QUEUE_EVENT, changed);
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [reload]);

  const value = useMemo(() => ({ online, syncing, queue, ready, flush }), [online, syncing, queue, ready, flush]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
