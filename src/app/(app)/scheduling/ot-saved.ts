"use client";

import { useSyncExternalStore } from "react";

/**
 * Overtime dollars saved by straight-time swaps in this browser tab (Dec 16, 2026), so the header
 * can say "0 OT shifts, $62.40 saved" right after a swap. Only a number per workweek is kept, in
 * sessionStorage: no names, no ids. Undo takes the amount back off.
 */
const KEY = "evvora.otSaved.v1";
const listeners = new Set<() => void>();
let cache: Record<string, number> | null = null;

function read(): Record<string, number> {
  if (cache) return cache;
  try { cache = JSON.parse(sessionStorage.getItem(KEY) ?? "{}") as Record<string, number>; } catch { cache = {}; }
  return cache!;
}

export function addOtSaved(week: string, dollars: number) {
  const next = { ...read() };
  next[week] = Math.max(0, Math.round(((next[week] ?? 0) + dollars) * 100) / 100);
  cache = next;
  try { sessionStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
  for (const l of listeners) l();
}

export function useOtSaved(week: string): number {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    () => read()[week] ?? 0,
    () => 0,
  );
}
