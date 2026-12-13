import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import * as Network from "expo-network";
import { useQueryClient } from "@tanstack/react-query";
import { flushQueue, listQueue, subscribeQueue, type QueueRow } from "./offline-queue";
import { getActiveVisit, setActiveVisit } from "./shift";

/**
 * Keeps the offline queue moving: it flushes when the app opens, when it comes back to the
 * foreground, when the network returns, right after anything is queued, and every 30 seconds while
 * anything is waiting (backing off to 5 minutes while the agency cannot be reached).
 */

interface SyncValue {
  waiting: number;
  rejected: QueueRow[];
  online: boolean;
  syncing: boolean;
  flushNow(): Promise<void>;
}

const Ctx = createContext<SyncValue | null>(null);

export function SyncProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const qc = useQueryClient();
  const [rows, setRows] = useState<QueueRow[]>([]);
  const [online, setOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const delay = useRef(30_000);

  const refresh = useCallback(() => {
    listQueue().then(setRows).catch(() => {});
  }, []);

  const flushNow = useCallback(async () => {
    if (!enabled) return;
    setSyncing(true);
    try {
      const out = await flushQueue(async (res, op) => {
        if (op.type === "clock_in") {
          const v = await getActiveVisit();
          if (v && v.clockInEventId === op.clientEventId && !v.visitId) await setActiveVisit({ ...v, visitId: res.visitId });
        }
      });
      delay.current = out.offline ? Math.min(delay.current * 2, 5 * 60_000) : 30_000;
      if (out.sent > 0 || out.rejected > 0) {
        void qc.invalidateQueries({ queryKey: ["today"] });
        void qc.invalidateQueries({ queryKey: ["open-shifts"] });
      }
    } catch {
      delay.current = Math.min(delay.current * 2, 5 * 60_000);
    } finally {
      setSyncing(false);
      refresh();
    }
  }, [enabled, qc, refresh]);

  useEffect(() => {
    refresh();
    return subscribeQueue(refresh);
  }, [refresh]);

  // Anything newly queued goes out at once.
  const waiting = rows.filter((r) => r.status === "queued").length;
  const lastWaiting = useRef(0);
  useEffect(() => {
    if (enabled && waiting > lastWaiting.current) void flushNow();
    lastWaiting.current = waiting;
  }, [enabled, waiting, flushNow]);

  useEffect(() => {
    if (!enabled) return;
    void flushNow();
    const net = Network.addNetworkStateListener((s) => {
      const up = s.isConnected !== false && s.isInternetReachable !== false;
      setOnline(up);
      if (up) {
        delay.current = 30_000;
        void flushNow();
      }
    });
    const app = AppState.addEventListener("change", (st) => {
      if (st === "active") void flushNow();
    });
    return () => {
      net.remove();
      app.remove();
    };
  }, [enabled, flushNow]);

  useEffect(() => {
    if (!enabled || waiting === 0) return;
    const t = setTimeout(() => void flushNow(), delay.current);
    return () => clearTimeout(t);
  }, [enabled, waiting, rows, flushNow]);

  return (
    <Ctx.Provider value={{ waiting, rejected: rows.filter((r) => r.status === "rejected"), online, syncing, flushNow }}>
      {children}
    </Ctx.Provider>
  );
}

export function useSync(): SyncValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSync outside SyncProvider");
  return v;
}
