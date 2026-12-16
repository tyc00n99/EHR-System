import "server-only";
import { headers } from "next/headers";
import { kioskToken, onboardingUrl } from "@/lib/onboarding-server";

/** The walk-in link's URL on this host. The QR is drawn from it by `RoundedQr`. */
export async function kioskLink(linkId: string) {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const url = onboardingUrl(`${proto}://${host}`, kioskToken(linkId).token);
  return { url };
}

