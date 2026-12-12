import "server-only";
import type { NextRequest, NextResponse } from "next/server";

/** The WebAuthn ceremony token: httpOnly, only sent to the passkey routes, five minutes. */
export const WEBAUTHN_COOKIE = "ehr_wa";

export function setCeremony(res: NextResponse, token: string) {
  res.cookies.set(WEBAUTHN_COOKIE, token, { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/api/auth/passkey", maxAge: 5 * 60 });
  return res;
}
export const ceremonyOf = (req: NextRequest) => req.cookies.get(WEBAUTHN_COOKIE)?.value;
export function clearCeremony(res: NextResponse) {
  res.cookies.set(WEBAUTHN_COOKIE, "", { path: "/api/auth/passkey", maxAge: 0 });
  return res;
}
