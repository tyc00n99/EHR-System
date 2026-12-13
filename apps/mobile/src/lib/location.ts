import { useEffect, useState } from "react";
import * as Location from "expo-location";
import type { Gps } from "./types";

/**
 * Location is read only while a clock screen is open and at the moment of a punch. The app never
 * asks for background location and never tracks a caregiver between visits.
 */

export type GpsState =
  | { status: "asking" }
  | { status: "denied" }
  | { status: "searching" }
  | { status: "fix"; gps: Gps; at: number };

/** Live position while the screen that calls this is mounted. */
export function useLiveGps(active = true): GpsState {
  const [state, setState] = useState<GpsState>({ status: "asking" });
  useEffect(() => {
    if (!active) return;
    let sub: Location.LocationSubscription | null = null;
    let cancelled = false;
    (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (cancelled) return;
      if (perm.status !== "granted") {
        setState({ status: "denied" });
        return;
      }
      setState({ status: "searching" });
      sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 5000, distanceInterval: 10 },
        (p) => setState({ status: "fix", at: p.timestamp, gps: { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy ?? null } }),
      );
      if (cancelled) sub.remove();
    })().catch(() => setState({ status: "denied" }));
    return () => {
      cancelled = true;
      sub?.remove();
    };
  }, [active]);
  return state;
}

/** A fix for the punch itself: the live one if it is fresh, otherwise one quick read (never blocks long). */
export async function punchFix(live: GpsState): Promise<Gps | null> {
  if (live.status === "fix" && Date.now() - live.at < 60_000) return live.gps;
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (perm.status !== "granted") return null;
    const p = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<null>((r) => setTimeout(() => r(null), 8000)),
    ]);
    return p ? { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy ?? null } : null;
  } catch {
    return null;
  }
}
