/**
 * GET /api/health: for AWS App Runner / ECS / Cloud Run health checks and uptime monitors.
 * 200 when the database answers, 503 when it does not. No secrets, no PHI, no error text.
 */
import { NextResponse } from "next/server";
import { getDb, runAsSystem } from "@/db";
import { checkHealth } from "@/lib/health";

export const dynamic = "force-dynamic";

export async function GET() {
  const report = await runAsSystem(() => checkHealth(getDb));
  return NextResponse.json(report, { status: report.status === "ok" ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
