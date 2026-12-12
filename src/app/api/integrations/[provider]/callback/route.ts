import { NextResponse, type NextRequest } from "next/server";
import {
  callbackPath, checkState, cookieName, exchangePayrollCode, fetchGustoCompany, isPayrollOAuthProvider,
  payrollProviderConfig, savePayrollConnection,
} from "@/lib/payroll-oauth";
import { payrollIntegrationUser } from "../guard";

export const runtime = "nodejs";

/**
 * Finish connecting: check `state` against the cookie in constant time, clear the cookie, exchange the
 * code, find the company, and save the encrypted tokens. Errors go back to Settings as plain words;
 * nothing the provider sent is echoed.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const gate = await payrollIntegrationUser();
  if (!gate.ok) return gate.res;
  const { provider } = await ctx.params;
  if (!isPayrollOAuthProvider(provider)) return new NextResponse("Unknown payroll provider.", { status: 404 });

  const clear = (res: NextResponse) => {
    res.cookies.set(cookieName(provider), "", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/integrations", maxAge: 0 });
    res.headers.set("Cache-Control", "no-store");
    return res;
  };
  const fail = (message: string) => clear(NextResponse.redirect(new URL("/settings?tab=pay&payrollError=" + encodeURIComponent(message), req.url)));

  const q = req.nextUrl.searchParams;
  if (q.get("error")) return fail(q.get("error") === "access_denied" ? "The connection was cancelled." : "The provider did not complete the connection.");
  const cfg = payrollProviderConfig(provider);
  if (!cfg.configured) return fail("That payroll connection is not set up yet.");

  const checked = checkState(req.cookies.get(cookieName(provider))?.value, q.get("state"));
  const code = q.get("code");
  if (!checked.ok || !code) return fail("The connection could not be verified. Start again from Settings.");

  const redirectUri = new URL(callbackPath(provider), req.url).toString();
  const exchanged = await exchangePayrollCode(provider, { code, verifier: checked.verifier, redirectUri, actorUserId: gate.user.id });
  if (!exchanged.ok) return fail("The provider refused the connection. Start again from Settings.");

  let companyId: string | null = null;
  let companyName: string | null = null;
  if (provider === "quickbooks") {
    const realm = q.get("realmId");
    companyId = realm && /^\d{1,32}$/.test(realm) ? realm : null;
    if (!companyId) return fail("QuickBooks did not say which company was connected.");
  } else {
    const co = await fetchGustoCompany(exchanged.tokens.access_token);
    if (!co.id) return fail("Gusto did not say which company was connected.");
    companyId = co.id;
    companyName = co.name;
  }

  await savePayrollConnection(provider, gate.user.id, { tokens: exchanged.tokens, companyId, companyName });
  return clear(NextResponse.redirect(new URL(`/settings?tab=pay&payrollConnected=${provider}`, req.url)));
}
