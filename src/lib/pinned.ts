/**
 * Pin-to-side (Dec 14, 2026): the rules behind the pinned reference pane, kept pure so the pane,
 * the API route and the tests read the same numbers.
 *
 * What the browser keeps is only an opaque reference, `{ type, id }`, and a width in pixels, in
 * sessionStorage. Never a name, PMI or note text: the pane fetches those from `/api/pinned` every
 * time it opens and holds them in memory only.
 */

export const PIN_TYPES = ["client", "staff", "visit", "claim"] as const;
export type PinType = (typeof PIN_TYPES)[number];
export interface PinRef { type: PinType; id: string }

export const PIN_STORAGE_KEY = "evvora.pin.v1";
export const PIN_WIDTH_KEY = "evvora.pinWidth.v1";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A pin reference from untrusted input (query string, storage, `?pin=client:<id>`), or null. */
export function parsePinRef(type: unknown, id: unknown): PinRef | null {
  if (typeof type !== "string" || typeof id !== "string") return null;
  if (!(PIN_TYPES as readonly string[]).includes(type)) return null;
  if (!UUID.test(id)) return null;
  return { type: type as PinType, id: id.toLowerCase() };
}

/** `client:<uuid>` (the `?pin=` deep link) to a reference. */
export function parsePinParam(v: string | null | undefined): PinRef | null {
  if (!v) return null;
  const i = v.indexOf(":");
  return i < 0 ? null : parsePinRef(v.slice(0, i), v.slice(i + 1));
}

/** What sessionStorage held, re-validated: anything else in it (a name, a stale shape) is dropped. */
export function readStoredPin(raw: string | null): PinRef | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { type?: unknown; id?: unknown };
    return v && typeof v === "object" ? parsePinRef(v.type, v.id) : null;
  } catch { return null; }
}

/** Exactly the two keys that may be stored, nothing else. */
export const storedPin = (ref: PinRef) => JSON.stringify({ type: ref.type, id: ref.id });

export const samePin = (a: PinRef | null, b: PinRef | null) => Boolean(a && b && a.type === b.type && a.id === b.id);

/**
 * Who may open which card. A client card needs the whole caseload or the review queue (and the
 * route still asks `canViewPerson`); a caregiver card needs the team; a visit card needs note review.
 */
export function pinAllowed(abilities: readonly string[], type: PinType): boolean {
  if (type === "client") return abilities.includes("all_clients") || abilities.includes("review");
  if (type === "staff") return abilities.includes("view_team");
  if (type === "claim") return abilities.includes("billing");
  return abilities.includes("review") || abilities.includes("edit_visits");
}

/* ---------- width ----------
   `viewport` below is the workspace beside the sidebar (the window less the sidebar), which the
   pane and the page share; percentages of the whole window crushed the page when the sidebar was docked. */

export const PIN_MIN_PX = 320;
export const PIN_MAX_FRACTION = 0.52;
export const PIN_DEFAULT_FRACTION = 0.38;
/** The dock opens at 364px (1A workspace kit, Dec 14, 2026), never wider than the bounds allow. */
export const PIN_DEFAULT_PX = 364;
export const PIN_SNAPS = [0.34, 0.42, 0.5] as const;
/** Dragged narrower than this, the pane lets go. */
export const PIN_UNPIN_PX = 240;
/** An outward flick (the pane narrowing) faster than this, in px/ms, unpins. */
export const PIN_FLICK_PX_PER_MS = 1.1;
/** How far ahead a release is projected, so a gentle throw lands on the next snap. */
const PROJECT_MS = 120;

export function pinBounds(viewport: number) {
  const max = Math.max(PIN_MIN_PX, Math.round(viewport * PIN_MAX_FRACTION));
  return { min: Math.min(PIN_MIN_PX, max), max };
}

export function defaultPinWidth(viewport: number) {
  const { min, max } = pinBounds(viewport);
  return Math.round(Math.min(max, Math.max(min, PIN_DEFAULT_PX)));
}

export function clampPinWidth(px: number, viewport: number): number {
  const { min, max } = pinBounds(viewport);
  if (!Number.isFinite(px)) return defaultPinWidth(viewport);
  return Math.round(Math.min(max, Math.max(min, px)));
}

/** Apple's rubber band: the further past the edge, the less each pixel moves it. */
export function rubberBand(overshoot: number, dimension: number, c = 0.55): number {
  if (overshoot <= 0) return 0;
  return (1 - 1 / ((overshoot * c) / dimension + 1)) * dimension;
}

/** The width drawn while dragging: 1:1 inside the bounds, resisting progressively past them. */
export function dragWidth(raw: number, viewport: number): number {
  const { min, max } = pinBounds(viewport);
  if (raw > max) return max + rubberBand(raw - max, viewport * 0.25);
  if (raw < min) return min - rubberBand(min - raw, min);
  return raw;
}

export type PinSettle = { kind: "unpin" } | { kind: "snap"; widthPx: number };

/**
 * Where a released drag settles. `raw` is the width the pointer asked for (before the rubber band);
 * `velocity` is the width's rate of change in px/ms (negative = the pane narrowing, the outward flick).
 */
export function settlePin(raw: number, velocity: number, viewport: number): PinSettle {
  if (raw < PIN_UNPIN_PX) return { kind: "unpin" };
  if (velocity <= -PIN_FLICK_PX_PER_MS && raw < viewport * PIN_SNAPS[1]) return { kind: "unpin" };
  const projected = raw + velocity * PROJECT_MS;
  const snaps = [...new Set(PIN_SNAPS.map((f) => clampPinWidth(viewport * f, viewport)))];
  let best = snaps[0];
  for (const s of snaps) if (Math.abs(s - projected) < Math.abs(best - projected)) best = s;
  return { kind: "snap", widthPx: best };
}

/** Velocity from recent pointer samples (newest last), in px/ms of pane width. */
export function widthVelocity(samples: { t: number; w: number }[], windowMs = 80): number {
  if (samples.length < 2) return 0;
  const last = samples[samples.length - 1];
  let first = samples[0];
  for (const s of samples) if (last.t - s.t <= windowMs) { first = s; break; }
  const dt = last.t - first.t;
  return dt > 0 ? (last.w - first.w) / dt : 0;
}

/* ---------- the snapshot /api/pinned answers ---------- */

export interface PinnedAgreement { id: string; agreementNumber: string; code: string; endDate: string; authorizedUnits: number; unitsLeft: number; used: number; elapsed: number; paceTone: "ok" | "hot" | "low" | "neutral"; paceLabel: string }
export interface PinnedAlert { title: string; detail: string; href: string; severity: "danger" | "warn" | "accent" }
export interface PinnedCredential { key: string; label: string; status: string; due: string | null }
export interface PinnedShift { id: string; startAt: string; endAt: string; client: string; code: string; status: string }
export interface PinnedCheck { message: string; severity: string }

export type PinnedSnapshot =
  | {
    type: "client"; id: string; title: string; href: string;
    status: string; pmi: string; dob: string | null; waiver: string | null; county: string | null;
    agreements: PinnedAgreement[];
    goals: { id: string; title: string; area: string }[];
    coverage: { payer: string; memberId: string | null; waiver: string | null } | null;
    alerts: PinnedAlert[];
  }
  | {
    type: "staff"; id: string; title: string; href: string;
    active: boolean; jobTitle: string; renderingId: string | null;
    credentials: PinnedCredential[]; openItems: number;
    evvPercent: number | null; evvVisits: number; evvMonth: string;
    shifts: PinnedShift[];
  }
  | {
    type: "visit"; id: string; title: string; href: string;
    personId: string; pmi: string; caregiver: string; staffId: string;
    code: string; modifiers: string[]; clockInAt: string | null; clockOutAt: string | null; units: number; status: string;
    evv: { compliance: string | null; submission: string | null; evvmsid: string | null; externalId: string | null } | null;
    narrative: string | null; similarityPct: number | null;
    billing: { state: string; checks: PinnedCheck[] } | null;
  }
  | {
    type: "claim"; id: string; title: string; href: string;
    personId: string; pmi: string; pcn: string; payer: string | null;
    status: string; statusMessage: string | null; frequency: string; ackStage: string | null;
    total: string; paid: string | null; payerClaimNumber: string | null; sentAt: string;
    lines: { lineNumber: number; serviceDate: string; code: string; units: number; amount: string; visitId: string }[];
  };

const AREA: Record<string, string> = { health: "Health & safety", safety: "Health & safety", behavioral: "Health & safety", daily_living: "Daily living & home", nutrition: "Daily living & home", homemaking: "Daily living & home", social: "Community & relationships", community: "Community & relationships", communication: "Community & relationships", family: "Community & relationships", employment: "Work" };
export const areaLabel = (category: string) => AREA[category] ?? "Other";

/** The first sentences of a narrative, never more than `max` characters, cut at a word. */
export function snippet(text: string | null | undefined, max = 280): string | null {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 20)).trimEnd()}…`;
}
