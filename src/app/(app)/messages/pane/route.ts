import { conversationDetails } from "@/db/message-queries";
import { getCurrentUser } from "@/lib/auth";
import { nowMs } from "@/lib/format";
import { loadView } from "../load";
import { readTarget } from "../target";

/**
 * One conversation, or its Details, for the Messages screen to switch to without a page render
 * (Dec 17, 2026). A plain GET, not a server action: server actions run one at a time and each one
 * re-renders the page, which is what made switching slow. The query holds ids only, never a name.
 * Same checks as the page: `loadView` and `conversationDetails` return null for anything `me`
 * may not open. Never cached outside this person's browser memory.
 */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Signed out" }, { status: 401, headers: NO_STORE });
  const url = new URL(req.url);
  const target = readTarget({ kind: url.searchParams.get("kind"), id: url.searchParams.get("id") });
  if (!target) return Response.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
  const me = { userId: user.id, role: user.role, abilities: user.abilities, staffId: user.staffId };
  if (url.searchParams.get("part") === "details") {
    const details = await conversationDetails(me, target).catch(() => null);
    return Response.json({ details }, { headers: NO_STORE });
  }
  const view = await loadView(me, target).catch(() => null);
  return Response.json({ view, now: nowMs() }, { headers: NO_STORE });
}

const NO_STORE = { "Cache-Control": "private, no-store" };
