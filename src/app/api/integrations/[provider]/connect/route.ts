import { NextResponse, type NextRequest } from "next/server";
import { buildPayrollAuthorizeUrl, callbackPath, cookieName, discoveredPayrollConfig, isPayrollOAuthProvider } from "@/lib/payroll-oauth";
import { payrollIntegrationUser } from "../guard";

export const runtime = "nodejs";

/** Start connecting QuickBooks Online or Gusto: keep state + PKCE verifier in a short cookie, send the browser off. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const gate = await payrollIntegrationUser();
  if (!gate.ok) return gate.res;
  const { provider } = await ctx.params;
  if (!isPayrollOAuthProvider(provider)) return new NextResponse("Unknown payroll provider.", { status: 404 });
  const cfg = await discoveredPayrollConfig(provider);
  if (!cfg.configured) {
    return NextResponse.redirect(new URL("/settings?tab=pay&payrollError=" + encodeURIComponent("That payroll connection is not set up yet."), req.url));
  }
  const redirectUri = new URL(callbackPath(provider), req.url).toString();
  const { url, cookie } = buildPayrollAuthorizeUrl(cfg, redirectUri);
  const res = NextResponse.redirect(url);
  res.headers.set("Cache-Control", "no-store");
  res.cookies.set(cookieName(provider), cookie, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/integrations",
    maxAge: 600,
  });
  return res;
}
