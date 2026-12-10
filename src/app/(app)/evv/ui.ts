/**
 * Shared look and row shape for the EVV module (Dec 10, 2026, the user's hairline-free spec):
 * warm-stone canvas, borderless white cards, tonal wells, and pills only on exceptions.
 * Client-safe: no database imports.
 */
export const CANVAS = "bg-[#f6f5f1]";
export const CARD = "rounded-[14px] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]";
export const WELL = "rounded-[11px] bg-[#f6f5f1]";
export const MONO = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";
export const KICKER = "text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6b7280]";
export const AMBER = "bg-[#fffbeb] text-[#b45309]";
export const RED = "bg-[#fef2f2] text-[#b91c1c]";
export const QUIET = "text-[#9ca3af]";

export type CaptureKind = "gps" | "manual" | "unverified";
export type SyncKind = "accepted" | "pending" | "rejected" | "unsent" | "none";

/** One visit as the EVV tables draw it. Only ids travel in URLs; names and PMI stay on the page. */
export interface EvvRow {
  id: string;
  day: string;
  time: string;
  dateIso: string;
  client: string;
  pmi: string;
  caregiver: string;
  staffId: string;
  service: string;
  code: string;
  serviceCode: string;
  capture: { kind: CaptureKind; text: string };
  sync: { kind: SyncKind; text: string };
  /** Needs a person: rejected, awaiting the aggregator, manual or edited, or not verified. */
  exception: boolean;
  /** The drawer's kicker: REJECTED 101057, PENDING POLL, MANUAL EDIT, NEEDS REVIEW. */
  kicker: string;
}
