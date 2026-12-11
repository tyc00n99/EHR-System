import { z } from "zod";
import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth";
import { baselinesFor, fingerprints } from "@/lib/audit-protection";
import { listAssignmentsForStaff } from "@/db/queries";

/**
 * Audit protection for the shift companion (Dec 11, 2026). Answers with fingerprints, never text,
 * of the caregiver's last seven notes for this client (the same baselines the record form uses),
 * each with its date. The phone caches them in IndexedDB and scores the draft itself, 500 ms after
 * the caregiver stops typing, so the nudge still works in a basement.
 */
const NIL = "00000000-0000-0000-0000-000000000000";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user?.staffId) return Response.json({ ok: false }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const url = new URL(req.url);
  const personId = z.uuid().safeParse(url.searchParams.get("personId"));
  if (!personId.success) return Response.json({ ok: false }, { status: 400 });
  if (!user.abilities.includes("edit_visits")) {
    const mine = (await listAssignmentsForStaff(user.staffId)).some((a) => a.assignment.active && a.person.id === personId.data);
    if (!mine) return Response.json({ ok: false }, { status: 403 });
  }
  const visitId = z.uuid().safeParse(url.searchParams.get("visitId"));
  const db = await getDb();
  const rows = await baselinesFor(db, { id: visitId.success ? visitId.data : NIL, staffId: user.staffId, personId: personId.data, clockInAt: new Date() });
  const same = rows.filter((r) => r.personId === personId.data);
  const prints = fingerprints(same);
  return Response.json(
    { ok: true, baselines: same.map((r, i) => ({ id: r.id, at: r.clockInAt.toISOString(), fp: prints[i].fp })) },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
