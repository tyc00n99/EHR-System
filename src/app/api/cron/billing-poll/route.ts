import { forEachOrganization } from "@/db";
import { pollClaimStatus } from "@/billing/claims";
import { clearinghouseFromEnv } from "@/billing/clearinghouse";
import { fail, ok, requireCron } from "@/evv/api";

/**
 * Scheduled Waystar read: 999 and 277CA acknowledgments and 835 remittances move claims along. It
 * never sends a claim; claims leave only when a biller submits them. Answers counts, never PHI.
 * Scheduled in vercel.json; needs CRON_SECRET.
 */
export const maxDuration = 60;

export async function GET(req: Request) {
  try {
    requireCron(req);
    const adapter = clearinghouseFromEnv();
    if (!adapter.health().ok) return ok({ polled: { updated: 0, files: 0, skipped: "clearinghouse not configured" } });
    // One pass per agency, each bound to its own organisation.
    const runs = await forEachOrganization((orgId, db) => pollClaimStatus(db, orgId, { userId: null }, adapter));
    const done = runs.flatMap((r) => (r.result ? [r.result] : []));
    return ok({ polled: { agencies: runs.length, failed: runs.filter((r) => r.error).length, updated: done.reduce((n, r) => n + r.updated, 0), files: done.reduce((n, r) => n + r.files, 0), problems: done.reduce((n, r) => n + r.problems.length, 0) } });
  } catch (e) { return fail(e); }
}
