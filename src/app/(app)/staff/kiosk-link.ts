import "server-only";
import QRCode from "qrcode";
import { headers } from "next/headers";
import { kioskToken, onboardingUrl } from "@/lib/onboarding-server";

/** The walk-in link's URL on this host, and its QR code as an SVG string. */
export async function kioskLink(linkId: string, size?: number) {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const url = onboardingUrl(`${proto}://${host}`, kioskToken(linkId).token);
  const qr = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M", width: size, color: { dark: "#1A1816", light: "#00000000" } });
  return { url, qr };
}

