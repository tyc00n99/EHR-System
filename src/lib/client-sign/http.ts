import "server-only";
import QRCode from "qrcode";
import { NextResponse, type NextRequest } from "next/server";
import { relyingParty } from "./config";
import type { Fail } from "./service";

export const NO_STORE = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } as const;

export function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export function failed(f: Fail) {
  return json({ ok: false, message: f.message }, f.status);
}

/** The relying party for this request; the request's own origin only counts in development. */
export function rpFor(req: NextRequest) {
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") ?? req.nextUrl.protocol.replace(":", "");
  return relyingParty(host ? `${proto}://${host}` : req.nextUrl.origin);
}

/** A QR code for a link, as a data URL (the CSP allows data: images). */
export function qrFor(url: string): Promise<string> {
  return QRCode.toDataURL(url, { margin: 1, width: 360, errorCorrectionLevel: "M", color: { dark: "#111111", light: "#ffffff" } });
}

/** Reads a JSON body without throwing on junk. */
export async function body(req: NextRequest): Promise<Record<string, unknown>> {
  try {
    const b = await req.json();
    return b && typeof b === "object" ? (b as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
