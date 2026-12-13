import "server-only";
import { notFound } from "next/navigation";
import { requireUser, type CurrentUser } from "@/lib/auth";

/**
 * The founder console's door. A signed-out visitor goes to /login (requireUser); a signed-in login
 * that is not EVVora platform staff gets a plain 404, so the console's existence is not advertised
 * to agency admins.
 */
export async function requirePlatformAdmin(): Promise<CurrentUser & { isPlatformAdmin: true }> {
  const user = await requireUser();
  if (!user.isPlatformAdmin) notFound();
  return user as CurrentUser & { isPlatformAdmin: true };
}
