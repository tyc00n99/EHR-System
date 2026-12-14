/**
 * Shared look and row shape for the EVV module (Dec 14, 2026, Option 2 "Operational Triage" on the
 * Option 1W tokens): an alabaster canvas, white hairline cards, Forest Green for what is healthy,
 * and pills only on exceptions. Client-safe: no database imports.
 */
export const CANVAS = "bg-well";
export const CARD = "rounded-[14px] border border-line bg-card";
export const WELL = "rounded-[11px] bg-well";
export const MONO = "tabular-nums";
// Identifiers (PMI, Auth ID, HCPCS code, CARC/RARC) keep IBM Plex Mono; figures and dates read in Geist tabular.
export const IDENT = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";
export const KICKER = "text-[12px] font-semibold uppercase tracking-[0.08em] text-muted-foreground";
export const AMBER = "bg-warn-soft text-warn";
export const RED = "bg-danger-soft text-danger";
export const GREEN = "bg-ok-soft text-ok";
export const QUIET = "text-hint";
/** Subtle press feedback for every EVV button and tile. */
export const PRESS = "evv-press";
export const DHS_MIN = 80;

export type CaptureKind = "gps" | "clockin" | "manual" | "edited" | "unverified";
export type SyncKind = "accepted" | "pending" | "rejected" | "unsent" | "open" | "none";

/** One visit as the EVV tables draw it. Only ids travel in URLs; names and PMI stay on the page. */
export interface EvvRow {
  id: string;
  day: string;
  time: string;
  dateIso: string;
  client: string;
  personId: string;
  pmi: string;
  caregiver: string;
  staffId: string;
  service: string;
  code: string;
  serviceCode: string;
  capture: { kind: CaptureKind; text: string };
  sync: { kind: SyncKind; text: string };
  /** Clocked in, not yet clocked out: a live shift, never closed from the office by default. */
  open: boolean;
  /** Needs a person: open, rejected, awaiting the aggregator, manual or edited, or not verified. */
  exception: boolean;
  /** The drawer's kicker: REJECTED 101057, OPEN CLOCK-IN, PENDING POLL, MANUAL EDIT, NEEDS REVIEW. */
  kicker: string;
}

/** The filters the workbench and the queue share. Keys travel in `?view=`. */
export type RowView = "all" | "needs" | "open" | "rejected" | "manual" | "pending";
export const ROW_VIEWS: RowView[] = ["all", "needs", "open", "rejected", "manual", "pending"];
export const isRowView = (v: unknown): v is RowView => typeof v === "string" && (ROW_VIEWS as string[]).includes(v);

export function matchesView(r: EvvRow, view: RowView): boolean {
  switch (view) {
    case "needs": return r.exception;
    case "open": return r.open;
    case "rejected": return r.sync.kind === "rejected";
    case "manual": return r.capture.kind === "manual" || r.capture.kind === "edited";
    case "pending": return r.sync.kind === "pending";
    default: return true;
  }
}

/** Real-time percent if `n` more completed visits joined the denominator as noncompliant. */
export function pctIfClosed(verified: number, complete: number, n: number): number | null {
  const d = complete + n;
  return d === 0 ? null : Math.round((verified / d) * 1000) / 10;
}

export const fmtPct = (v: number | null) => (v == null ? "—" : `${v.toFixed(1)}%`);
