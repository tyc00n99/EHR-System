import { NextResponse } from "next/server";
import { getCurrentUser, type CurrentUser } from "@/lib/auth";

/** Connecting a payroll account needs a signed-in person with both `settings` and `view_pay`. */
export async function payrollIntegrationUser(): Promise<{ ok: true; user: CurrentUser } | { ok: false; res: NextResponse }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, res: new NextResponse("Sign in first.", { status: 401 }) };
  if (!user.abilities.includes("settings") || !user.abilities.includes("view_pay")) {
    return { ok: false, res: new NextResponse("You do not have permission to connect payroll accounts.", { status: 403 }) };
  }
  return { ok: true, user };
}
