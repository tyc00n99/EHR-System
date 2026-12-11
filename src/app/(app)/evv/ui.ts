/**
 * Shared look and row shape for the EVV module (Dec 10, 2026, the user's hairline-free spec):
 * warm-stone canvas, borderless white cards, tonal wells, and pills only on exceptions.
 * Client-safe: no database imports.
 */
export const CANVAS = "bg-background";
export const CARD = "rounded-[14px] bg-white shadow-card";
export const WELL = "rounded-[11px] bg-[#F6F6F7]";
export const MONO = "tabular-nums";
// Identifiers (PMI, Auth ID, HCPCS code, CARC/RARC) keep IBM Plex Mono; figures and dates read in Geist tabular.
export const IDENT = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";
export const KICKER = "text-[11px] font-semibold uppercase tracking-[0.08em] text-[#68625A]";
export const AMBER = "bg-[#FCF6EC] text-[#9A5B13]";
export const RED = "bg-[#FBF1F1] text-[#A62B2B]";
export const QUIET = "text-[#8C857D]";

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
