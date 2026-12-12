/**
 * Drive-time estimates for the schedule (Dec 12, 2026). Straight-line distance between two points
 * times a 1.3 road factor, at ~30 mph for short hops (8 road miles or less) and ~40 mph beyond,
 * never under 5 minutes. Pure and offline: no address or name leaves the server, and nothing is
 * charged per lookup. It is an estimate, shown as "~N min", never a route.
 */

export interface Point { lat: number; lng: number }

export const ROAD_FACTOR = 1.3;
const EARTH_MILES = 3958.8;

/** Great-circle distance in miles. */
export function haversineMiles(a: Point, b: Point): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Estimated road miles between two points. */
export function roadMiles(a: Point, b: Point): number {
  return haversineMiles(a, b) * ROAD_FACTOR;
}

/** Estimated minutes to drive between two points, rounded up, at least 5. */
export function driveMinutes(a: Point, b: Point): number {
  const miles = roadMiles(a, b);
  const mph = miles <= 8 ? 30 : 40;
  return Math.max(5, Math.ceil((miles / mph) * 60));
}

/** Drive time between two optional points; null when either is unknown. */
export function driveBetween(a: Point | null | undefined, b: Point | null | undefined): number | null {
  return a && b ? driveMinutes(a, b) : null;
}

/** True when the time between two visits is shorter than the drive between them. */
export function tightGap(gapMins: number, driveMins: number | null): boolean {
  return driveMins != null && driveMins > gapMins;
}
