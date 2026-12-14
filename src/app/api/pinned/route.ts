/**
 * The pinned reference pane's data (Dec 14, 2026). Read-only, never cached: `?type=client|staff|visit|claim&id=<uuid>`.
 * Answers only the facts a coordinator cross-checks; never an SSN, never a record the signed-in
 * person may not open. Each answer is logged as a PHI view, like opening the record.
 */
import { NextResponse, type NextRequest } from "next/server";
import { canViewPerson } from "@/db/queries";
import { pinnedClaim, pinnedClient, pinnedStaff, pinnedVisit } from "@/db/pinned-queries";
import { getCurrentUser } from "@/lib/auth";
import { mayUseApp } from "@/lib/platform/org-status";
import { logPhiAccess } from "@/lib/phi-log";
import { parsePinRef, pinAllowed } from "@/lib/pinned";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const answer = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !mayUseApp(user.organizationStatus, user.isPlatformAdmin)) return answer({ error: "Sign in again." }, 401);
  const ref = parsePinRef(req.nextUrl.searchParams.get("type"), req.nextUrl.searchParams.get("id"));
  if (!ref) return answer({ error: "Unknown record." }, 400);
  if (!pinAllowed(user.abilities, ref.type)) return answer({ error: "You cannot pin this record." }, 403);

  try {
    if (ref.type === "client") {
      if (!(await canViewPerson(user, ref.id))) return answer({ error: "Not found." }, 404);
      const snap = await pinnedClient(ref.id);
      if (!snap) return answer({ error: "Not found." }, 404);
      await logPhiAccess(user.id, "view", "people", ref.id, { source: "pinned" });
      return answer(snap);
    }
    if (ref.type === "staff") {
      const snap = await pinnedStaff(ref.id, user.organizationId, user.id);
      if (!snap) return answer({ error: "Not found." }, 404);
      await logPhiAccess(user.id, "view", "staff", ref.id, { source: "pinned" });
      return answer(snap);
    }
    if (ref.type === "claim") {
      const snap = await pinnedClaim(ref.id);
      if (!snap || !(await canViewPerson(user, snap.personId))) return answer({ error: "Not found." }, 404);
      await logPhiAccess(user.id, "view", "claims", snap.id, { source: "pinned" });
      return answer(snap);
    }
    const snap = await pinnedVisit(ref.id, user.organizationId);
    if (!snap || !(await canViewPerson(user, snap.personId))) return answer({ error: "Not found." }, 404);
    await logPhiAccess(user.id, "view", "visits", snap.id, { source: "pinned" });
    return answer(snap);
  } catch (e) {
    // The record's words never reach the log; the error class is enough to find it.
    console.error("pinned", ref.type, e instanceof Error ? e.name : "error");
    return answer({ error: "Could not load this record. Try Refresh." }, 500);
  }
}
