"use client";

import { useSyncExternalStore } from "react";

/** The shift being composed in the drawer, so the grid can draw it in its cell before it is published. */
export interface DraftShift { personId: string; staffId: string; staffName: string; date: string; time: string; blocked: boolean }

let draft: DraftShift | null = null;
const subs = new Set<() => void>();

export function setDraftShift(next: DraftShift | null) {
  if (JSON.stringify(next) === JSON.stringify(draft)) return;
  draft = next;
  subs.forEach((f) => f());
}

export function useDraftShift(): DraftShift | null {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => draft, () => null);
}
