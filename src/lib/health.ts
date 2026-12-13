import { sql } from "drizzle-orm";
import type { Db } from "@/db";

export interface HealthReport {
  status: "ok" | "degraded";
  database: "ok" | "unreachable";
  /** Milliseconds the database round trip took, or null when it failed. */
  databaseMs: number | null;
}

/**
 * The container health check (Dec 13, 2026): one `select 1`, nothing else. The answer names no
 * host, version, error text or record, so it is safe to expose to a load balancer.
 */
export async function checkHealth(db: () => Promise<Db>, timeoutMs = 3000): Promise<HealthReport> {
  const started = Date.now();
  try {
    const handle = await db();
    await Promise.race([
      handle.execute(sql`select 1`),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), timeoutMs)),
    ]);
    return { status: "ok", database: "ok", databaseMs: Date.now() - started };
  } catch {
    return { status: "degraded", database: "unreachable", databaseMs: null };
  }
}
