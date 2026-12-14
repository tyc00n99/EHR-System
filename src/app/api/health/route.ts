/**
 * GET /api/health: for AWS App Runner / ECS / Cloud Run health checks and uptime monitors.
 * 200 when the database answers, 503 when it does not. No secrets, no PHI, no error text.
 * `crons` lists each scheduled job's last run, status and consecutive failures (names, times and
 * counts only); a failing job does not turn the endpoint 503, because the app itself is still up.
 */
import { NextResponse } from "next/server";
import { getDb, runAsSystem } from "@/db";
import { checkHealth } from "@/lib/health";
import { cronHealth } from "@/lib/cron-heartbeat";

export const dynamic = "force-dynamic";

export async function GET() {
  const report = await runAsSystem(() => checkHealth(getDb));
  const crons = report.status === "ok"
    ? await runAsSystem(async () => cronHealth(await getDb())).then(
        (rows) => rows.map(({ name, lastStartedAt, status, httpStatus, consecutiveFailures, overdue }) => ({ name, lastRunAt: lastStartedAt, status, httpStatus, consecutiveFailures, overdue })),
        () => null,
      )
    : null;
  return NextResponse.json({ ...report, crons }, { status: report.status === "ok" ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
