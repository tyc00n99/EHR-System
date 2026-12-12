import "server-only";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { zipCentroid } from "@/lib/mn-zip-centroids";
import type { Point } from "@/lib/travel";

/**
 * Where a client is served and where a caregiver starts from, for drive-time estimates
 * (Dec 12, 2026). Filled lazily the first time a schedule needs it and kept on the row:
 *  - a client: the median of their last verified EVV clock-ins (GPS, not manual), else their ZIP's centroid;
 *  - a caregiver: their home ZIP's centroid.
 * Every lookup is local. No name, address or coordinate is sent to any outside service.
 */
export async function travelPoints(ids: { personIds: string[]; staffIds: string[] }, actorUserId: string) {
  const db = await getDb();
  const { people, staff, visits } = schema;
  const people_ = new Map<string, Point>();
  const staff_ = new Map<string, Point>();
  const personIds = [...new Set(ids.personIds)], staffIds = [...new Set(ids.staffIds)];
  const w = audited(db, { userId: actorUserId });

  if (personIds.length) {
    const rows = await db.select({ id: people.id, lat: people.lat, lng: people.lng, zip: people.zip }).from(people).where(inArray(people.id, personIds));
    for (const r of rows) {
      if (r.lat != null && r.lng != null) { people_.set(r.id, { lat: r.lat, lng: r.lng }); continue; }
      const gps = await db.select({ lat: visits.clockInLat, lng: visits.clockInLng }).from(visits)
        .where(and(eq(visits.personId, r.id), eq(visits.manualEntry, false), isNotNull(visits.clockInLat), isNotNull(visits.clockInLng)))
        .orderBy(desc(visits.clockInAt)).limit(9);
      const p = gps.length ? median(gps as Point[]) : zipCentroid(r.zip);
      if (!p) continue;
      people_.set(r.id, p);
      await w.update(people, r.id, { lat: p.lat, lng: p.lng }).catch(() => undefined);
    }
  }
  if (staffIds.length) {
    const rows = await db.select({ id: staff.id, lat: staff.lat, lng: staff.lng, zip: staff.zip }).from(staff).where(inArray(staff.id, staffIds));
    for (const r of rows) {
      if (r.lat != null && r.lng != null) { staff_.set(r.id, { lat: r.lat, lng: r.lng }); continue; }
      const p = zipCentroid(r.zip);
      if (!p) continue;
      staff_.set(r.id, p);
      await w.update(staff, r.id, { lat: p.lat, lng: p.lng }).catch(() => undefined);
    }
  }
  return { people: people_, staff: staff_ };
}

/** Coordinate-wise median: one stray GPS fix cannot drag the point across town. */
function median(points: Point[]): Point {
  const mid = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  return { lat: mid(points.map((p) => p.lat)), lng: mid(points.map((p) => p.lng)) };
}
