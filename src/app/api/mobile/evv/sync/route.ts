import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { json, problem, readBody, withCaregiver } from "@/lib/mobile/http";
import { syncBatch, syncBody } from "@/lib/mobile/sync";

/**
 * POST /api/mobile/evv/sync — `{ ops: [...] }`, the phone's queue oldest first (up to 50). Each op
 * is answered on its own (`applied`, `duplicate`, `retry`, `pending`, `rejected`); see
 * src/lib/mobile/sync.ts. A replay of the same `clientEventId` never acts twice.
 */
export async function POST(req: Request) {
  return withCaregiver(req, async (user) => {
    const body = syncBody.safeParse(await readBody(req));
    if (!body.success) return problem(400, "BAD_REQUEST", "Send { ops: [...] } with 1 to 50 records.");
    const results = await syncBatch(await getDb(), user, body.data.ops);
    if (results.some((r) => r.status === "applied")) for (const p of ["/clock", "/me", "/", "/visits", "/scheduling", "/evv"]) revalidatePath(p);
    return json({ results });
  });
}
