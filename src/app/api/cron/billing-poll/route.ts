import { getDb } from "@/db";
import { pollClaimStatus } from "@/billing/claims";
import { clearinghouseFromEnv } from "@/billing/clearinghouse";
import { fail, ok, requireCron } from "@/evv/api";
import { defaultOrganizationId } from "@/evv/context";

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
    const db = await getDb();
    const r = await pollClaimStatus(db, await defaultOrganizationId(db), { userId: null }, adapter);
    return ok({ polled: { updated: r.updated, files: r.files, problems: r.problems.length } });
  } catch (e) { return fail(e); }
}
