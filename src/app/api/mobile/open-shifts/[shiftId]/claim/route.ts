import { revalidatePath } from "next/cache";
import { json, problem, withCaregiver } from "@/lib/mobile/http";
import { claimShiftFor } from "@/lib/mobile/open-shifts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/mobile/open-shifts/{shiftId}/claim — first claim wins. Refused when the caregiver is
 * not oriented, clashes with another shift, or would pass 40 hours that workweek.
 */
export async function POST(req: Request, { params }: { params: Promise<{ shiftId: string }> }) {
  const { shiftId } = await params;
  if (!UUID.test(shiftId)) return problem(404, "NOT_FOUND", "Shift not found.");
  return withCaregiver(req, async (user) => {
    const r = await claimShiftFor({ userId: user.id, staffId: user.staffId }, shiftId);
    if (!r.ok) return problem(r.code === "TAKEN" || r.code === "CLOSED" ? 409 : r.code === "NOT_OFFERED" ? 404 : 422, r.code, r.message);
    revalidatePath("/scheduling");
    return json(r);
  });
}
