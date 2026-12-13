import { json, withCaregiver } from "@/lib/mobile/http";
import { mobileToday } from "@/lib/mobile/today";

/** GET /api/mobile/today — today's and tomorrow's shifts, assigned clients, and any open visit. */
export async function GET(req: Request) {
  return withCaregiver(req, async (user) => json(await mobileToday(user.staffId)));
}
