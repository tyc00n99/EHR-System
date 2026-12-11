"use server";

import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requireUser } from "@/lib/auth";

/**
 * Marks the first-run onboarding as seen for the signed-in login. Bookkeeping on the login row
 * (like the lockout counter), not PHI, so it is a plain update rather than an audited one.
 */
export async function finishOnboarding(): Promise<void> {
  const user = await requireUser();
  const db = await getDb();
  await db.update(schema.users).set({ onboardedAt: new Date() }).where(eq(schema.users.id, user.id));
}

/** The real counts the "found" screen fills in, read for the signed-in login only. */
export async function loadOnboardingCounts() {
  const user = await requireUser();
  const { onboardingCounts } = await import("@/db/onboarding-queries");
  return onboardingCounts(user);
}
