import { forEachOrganization } from "@/db";
import { adapterFromEnv } from "@/evv/adapters";
import { fail, ok, requireCron } from "@/evv/api";
import { makeCtx } from "@/evv/context";
import { reconcile } from "@/evv/reconciliation";
import { withCronHeartbeat } from "@/lib/cron-heartbeat";

/** Reconciles acknowledgments, stuck submissions and the monthly deadline. Needs CRON_SECRET. */
export const maxDuration = 60;

/** Heartbeat: one cron_runs row per run (counts only), alert after two failures in a row. */
export const GET = withCronHeartbeat("evv-reconcile", run);

async function run(req: Request) {
  try {
    requireCron(req);
    // One pass per agency; each context is bound to its organisation (row-level security).
    const adapter = adapterFromEnv();
    const runs = await forEachOrganization((orgId, db) => reconcile(makeCtx(db, orgId, null), adapter));
    return ok({ agencies: runs.map((r) => ({ ok: !r.error, ...(r.error ? { error: r.error } : r.result) })) });
  } catch (e) { return fail(e); }
}
