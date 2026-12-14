/**
 * Impossible travel between one caregiver's consecutive visits (Dec 14, 2026). Pure and
 * deterministic: the billing scrubber and the DHS audit packet call it with the same inputs and get
 * the same answer.
 *
 * Two visits are compared when the second one starts at or after the first one ends (visits that
 * share minutes are `caregiver_overlap`'s job, not this one). The distance runs from the first
 * visit's clock-out fix to the second visit's clock-in fix. Each fix's own accuracy is subtracted
 * from that distance, the same conservative reading `classifyLocation` gives the geofence, so a
 * noisy fix can only make travel look shorter, never longer.
 *
 * Missing GPS, protected addresses and IVR or FOB punches carry no coordinates and are skipped:
 * a missing fix is an EVV problem, already reported by the EVV rules.
 */
import { haversineMeters } from "./geo";

export interface TravelFix { lat: number; lng: number; accuracy?: number | null }

export interface TravelVisit {
  visitId: string;
  personId: string;
  personName: string;
  clockInAt: Date;
  clockOutAt: Date | null;
  clockInCoords?: TravelFix | null;
  clockOutCoords?: TravelFix | null;
  /** The EVV location state of each fix; "protected_address" is never compared. */
  clockInLocationState?: string | null;
  clockOutLocationState?: string | null;
  sharedCare?: boolean;
}

export interface TravelOptions {
  /** Hops shorter than this, after accuracy is subtracted, are never flagged. */
  minDistanceMiles?: number;
  /** Implied speed above this warns. */
  warnMph?: number;
  /** Implied speed above this holds the claim. */
  blockMph?: number;
  /** A hop of at least `minDistanceMiles` inside this many minutes holds the claim whatever the speed works out to. */
  instantGapMinutes?: number;
}

export const TRAVEL_DEFAULTS: Required<TravelOptions> = { minDistanceMiles: 2, warnMph: 65, blockMph: 90, instantGapMinutes: 1 };

export interface TravelConflict {
  otherVisitId: string;
  otherPersonName: string;
  /** "after": this visit's clock-in follows the other's clock-out. "before": this visit's clock-out precedes the other's clock-in. */
  direction: "after" | "before";
  miles: number;
  gapMinutes: number;
  impliedMph: number;
  severity: "warn" | "block";
}

const METERS_PER_MILE = 1609.344;
/** Two shared-care visits this close together are the same place. */
const SAME_PLACE_METERS = 150;

const usable = (c: TravelFix | null | undefined, state: string | null | undefined): c is TravelFix =>
  Boolean(c && state !== "protected_address" && Number.isFinite(c.lat) && Number.isFinite(c.lng) && Math.abs(c.lat) <= 90 && Math.abs(c.lng) <= 180);

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Conflicts for one caregiver's visits, keyed by visit id. Both visits of an implausible hop carry
 * it; when a visit has more than one, the worse one (block before warn, then the higher speed) wins.
 */
export function detectImpossibleTravel(visits: TravelVisit[], options: TravelOptions = {}): Map<string, TravelConflict> {
  const o = { ...TRAVEL_DEFAULTS, ...options };
  const out = new Map<string, TravelConflict>();
  const keep = (id: string, c: TravelConflict) => {
    const had = out.get(id);
    if (!had || (c.severity === "block" && had.severity === "warn") || (c.severity === had.severity && c.impliedMph > had.impliedMph)) out.set(id, c);
  };
  const sorted = [...visits].sort((a, b) => +a.clockInAt - +b.clockInAt || a.visitId.localeCompare(b.visitId));
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1], next = sorted[i];
    if (!prev.clockOutAt || +next.clockInAt < +prev.clockOutAt) continue;
    if (!usable(prev.clockOutCoords, prev.clockOutLocationState) || !usable(next.clockInCoords, next.clockInLocationState)) continue;
    const raw = haversineMeters(prev.clockOutCoords, next.clockInCoords);
    if (prev.sharedCare && next.sharedCare && raw <= SAME_PLACE_METERS) continue;
    const effective = Math.max(0, raw - (prev.clockOutCoords.accuracy ?? 0) - (next.clockInCoords.accuracy ?? 0));
    const miles = effective / METERS_PER_MILE;
    if (miles < o.minDistanceMiles) continue;
    const gapMinutes = (+next.clockInAt - +prev.clockOutAt) / 60_000;
    // A zero gap has no speed; a minute of floor keeps the number finite and still absurd.
    const impliedMph = miles / (Math.max(gapMinutes, 1 / 60) / 60);
    const severity = gapMinutes <= o.instantGapMinutes || impliedMph > o.blockMph ? "block" : impliedMph > o.warnMph ? "warn" : null;
    if (!severity) continue;
    const base = { miles: round1(miles), gapMinutes: Math.round(gapMinutes), impliedMph: Math.round(impliedMph), severity } as const;
    keep(next.visitId, { ...base, otherVisitId: prev.visitId, otherPersonName: prev.personName, direction: "after" });
    keep(prev.visitId, { ...base, otherVisitId: next.visitId, otherPersonName: next.personName, direction: "before" });
  }
  return out;
}

/** One plain sentence for a conflict, from the point of view of the visit it is attached to. */
export function travelMessage(c: TravelConflict): string {
  const first = c.otherPersonName.split(" ")[0] || c.otherPersonName;
  const gap = `${c.gapMinutes} min`;
  return c.direction === "after"
    ? `Clocked in ${c.miles} mi from ${first}'s clock-out in ${gap} (~${c.impliedMph} mph)`
    : `Clocked out ${c.miles} mi from ${first}'s next clock-in ${gap} later (~${c.impliedMph} mph)`;
}
