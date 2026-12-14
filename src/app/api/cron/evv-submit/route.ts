import { forEachOrganization } from "@/db";
import { adapterFromEnv } from "@/evv/adapters";
import { fail, ok, requireCron } from "@/evv/api";
import { makeCtx } from "@/evv/context";
import { processQueue } from "@/evv/submission";
import { withCronHeartbeat } from "@/lib/cron-heartbeat";

/** Drains the EVV submission queue. Scheduled in vercel.json; needs CRON_SECRET. */
export const maxDuration = 60;

/** Heartbeat: one cron_runs row per run (counts only), alert after two failures in a row. */
export const GET = withCronHeartbeat("evv-submit", run);

async function run(req: Request) {
  try {
    requireCron(req);
    // One pass per agency; each context is bound to its organisation (row-level security).
    const adapter = adapterFromEnv();
    const runs = await forEachOrganization((orgId, db) => processQueue(makeCtx(db, orgId, null), adapter));
    return ok({ agencies: runs.map((r) => ({ ok: !r.error, ...(r.error ? { error: r.error } : r.result) })) });
  } catch (e) { return fail(e); }
}
