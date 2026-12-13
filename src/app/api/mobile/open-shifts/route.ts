import { json, withCaregiver } from "@/lib/mobile/http";
import { openShiftsFor } from "@/lib/mobile/open-shifts";

/** GET /api/mobile/open-shifts — open shifts offered to this caregiver, soonest first. */
export async function GET(req: Request) {
  return withCaregiver(req, async (user) => json({ shifts: await openShiftsFor(user.staffId) }));
}
