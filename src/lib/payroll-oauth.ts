/**
 * Payroll OAuth (Dec 12, 2026, Phase 2 foundation): connecting QuickBooks Online and Gusto, keeping
 * their tokens fresh, and revoking them on disconnect. Written against Intuit's App Assessment and
 * Gusto's production security review; `docs/payroll-integration-security.md` lists the controls.
 *
 * - Tokens are stored only as AES-256-GCM ciphertext (`encryptField`) and are redacted from audit
 *   snapshots. A token is decrypted in memory for one request and never logged, returned to a page,
 *   or written into an error.
 * - Sandbox/demo and production are separate configurations chosen by `QUICKBOOKS_ENV` / `GUSTO_ENV`;
 *   a connection records the environment it was made in and is refused in the other.
 * - Refresh happens when the access token has under five minutes left. Both providers rotate the
 *   refresh token, so the new access and refresh tokens are saved together in one audited update,
 *   under a row lock so two requests cannot spend the same single-use refresh token.
 * - A refused refresh (401 or `invalid_grant`) marks the connection `needs_reauth` and throws
 *   `PayrollReconnectError`, a message safe to show.
 *
 * Every function takes optional `deps` (database, fetch, clock) so the tests drive it on PGlite with
 * a fake provider; in the app they default to the real ones.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { audited, type Executor } from "@/db/audited";
import * as schema from "@/db/schema";
import { decryptField, encryptField } from "./crypto";

export type PayrollOAuthProvider = "quickbooks" | "gusto";
export type PayrollEnvironment = "sandbox" | "demo" | "production";
export const PAYROLL_OAUTH_PROVIDERS: PayrollOAuthProvider[] = ["quickbooks", "gusto"];
export const PAYROLL_OAUTH_LABEL: Record<PayrollOAuthProvider, string> = { quickbooks: "QuickBooks Online", gusto: "Gusto" };

export function isPayrollOAuthProvider(v: unknown): v is PayrollOAuthProvider {
  return v === "quickbooks" || v === "gusto";
}

export interface PayrollProviderConfig {
  provider: PayrollOAuthProvider;
  environment: PayrollEnvironment;
  configured: boolean;
  clientId: string;
  clientSecret: string;
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl: string;
  apiBase: string;
  scope: string;
}

const env = (k: string) => process.env[k]?.trim() ?? "";

/** Endpoints are the providers' published ones; only the environment switch comes from configuration. */
export function payrollProviderConfig(provider: PayrollOAuthProvider): PayrollProviderConfig {
  if (provider === "quickbooks") {
    const production = env("QUICKBOOKS_ENV") === "production";
    const clientId = env("QUICKBOOKS_CLIENT_ID"), clientSecret = env("QUICKBOOKS_CLIENT_SECRET");
    return {
      provider, environment: production ? "production" : "sandbox", configured: Boolean(clientId && clientSecret),
      clientId, clientSecret,
      authorizeUrl: "https://appcenter.intuit.com/connect/oauth2",
      tokenUrl: "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer",
      revokeUrl: "https://developer.api.intuit.com/v2/oauth2/tokens/revoke",
      apiBase: production ? "https://quickbooks.api.intuit.com" : "https://sandbox-quickbooks.api.intuit.com",
      scope: "com.intuit.quickbooks.accounting",
    };
  }
  const production = env("GUSTO_ENV") === "production";
  const base = production ? "https://api.gusto.com" : "https://api.gusto-demo.com";
  const clientId = env("GUSTO_CLIENT_ID"), clientSecret = env("GUSTO_CLIENT_SECRET");
  return {
    provider, environment: production ? "production" : "demo", configured: Boolean(clientId && clientSecret),
    clientId, clientSecret,
    authorizeUrl: `${base}/oauth/authorize`, tokenUrl: `${base}/oauth/token`, revokeUrl: `${base}/oauth/revoke`, apiBase: base,
    scope: "",
  };
}

export const callbackPath = (provider: PayrollOAuthProvider) => `/api/integrations/${provider}/callback`;
export const cookieName = (provider: PayrollOAuthProvider) => `payroll_oauth_${provider}`;

const b64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** State (32 random bytes, hex) and a PKCE pair. The cookie holds `state.verifier`. */
export function buildPayrollAuthorizeUrl(cfg: PayrollProviderConfig, redirectUri: string) {
  const state = randomBytes(32).toString("hex");
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const q = new URLSearchParams({ client_id: cfg.clientId, response_type: "code", redirect_uri: redirectUri, state, code_challenge: challenge, code_challenge_method: "S256" });
  if (cfg.scope) q.set("scope", cfg.scope);
  return { url: `${cfg.authorizeUrl}?${q}`, state, verifier, cookie: `${state}.${verifier}` };
}

/** Constant-time comparison of the returned `state` against the cookie's. Returns the verifier on a match. */
export function checkState(cookieValue: string | undefined | null, returned: string | null): { ok: true; verifier: string } | { ok: false } {
  const [kept, verifier] = (cookieValue ?? "").split(".");
  if (!kept || !verifier || !returned) return { ok: false };
  const a = Buffer.from(kept, "utf8"), b = Buffer.from(returned, "utf8");
  if (a.length !== b.length) return { ok: false };
  return timingSafeEqual(a, b) ? { ok: true, verifier } : { ok: false };
}

export class PayrollReconnectError extends Error {
  constructor(provider: PayrollOAuthProvider) {
    super(`${PAYROLL_OAUTH_LABEL[provider]} needs to be reconnected. Go to Settings, Pay and connect it again.`);
    this.name = "PayrollReconnectError";
  }
}

export interface PayrollDeps { db?: Executor; fetch?: typeof fetch; now?: () => Date; config?: PayrollProviderConfig }

async function resolve(deps: PayrollDeps = {}, provider: PayrollOAuthProvider) {
  const db = deps.db ?? ((await (await import("@/db")).getDb()) as Db);
  return { db, fetch: deps.fetch ?? fetch, now: deps.now ?? (() => new Date()), cfg: deps.config ?? payrollProviderConfig(provider) };
}

interface TokenResponse { access_token: string; refresh_token?: string; expires_in?: number; x_refresh_token_expires_in?: number; scope?: string }

/** The token endpoints: Intuit takes HTTP Basic client credentials, Gusto takes them in the body. */
async function tokenRequest(cfg: PayrollProviderConfig, f: typeof fetch, params: Record<string, string>): Promise<{ status: number; body: Record<string, unknown> }> {
  const body = new URLSearchParams(params);
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
  if (cfg.provider === "quickbooks") headers.Authorization = `Basic ${Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64")}`;
  else { body.set("client_id", cfg.clientId); body.set("client_secret", cfg.clientSecret); }
  const res = await f(cfg.tokenUrl, { method: "POST", headers, body: body.toString(), cache: "no-store" });
  let json: Record<string, unknown> = {};
  try { json = (await res.json()) as Record<string, unknown>; } catch { /* not JSON */ }
  return { status: res.status, body: json };
}

/** Only an OAuth error code (letters and underscores) ever reaches `last_error`; bodies can echo tokens. */
export function sanitizeOAuthError(status: number, body: Record<string, unknown>): string {
  const code = typeof body.error === "string" && /^[a-z_]{1,40}$/i.test(body.error) ? body.error : "request_failed";
  return `Token request refused (HTTP ${status}, ${code}).`;
}

function expiry(now: Date, seconds: unknown): Date | null {
  return typeof seconds === "number" && seconds > 0 ? new Date(now.getTime() + seconds * 1000) : null;
}

export async function exchangePayrollCode(provider: PayrollOAuthProvider, input: { code: string; verifier: string; redirectUri: string }, deps: PayrollDeps = {}): Promise<{ ok: true; tokens: TokenResponse } | { ok: false; error: string }> {
  const { fetch: f, cfg } = await resolve(deps, provider);
  const r = await tokenRequest(cfg, f, { grant_type: "authorization_code", code: input.code, redirect_uri: input.redirectUri, code_verifier: input.verifier });
  if (r.status !== 200 || typeof r.body.access_token !== "string") return { ok: false, error: sanitizeOAuthError(r.status, r.body) };
  return { ok: true, tokens: r.body as unknown as TokenResponse };
}

/** Gusto: the company the token belongs to, then its name. QuickBooks hands back `realmId` on the callback instead. */
export async function fetchGustoCompany(accessToken: string, deps: PayrollDeps = {}): Promise<{ id: string | null; name: string | null }> {
  const { fetch: f, cfg } = await resolve(deps, "gusto");
  const h = { Authorization: `Bearer ${accessToken}`, Accept: "application/json" };
  const info = await f(`${cfg.apiBase}/v1/token_info`, { headers: h, cache: "no-store" });
  if (!info.ok) return { id: null, name: null };
  const j = (await info.json()) as { resource?: { type?: string; uuid?: string } };
  const id = j.resource?.type === "Company" && j.resource.uuid ? j.resource.uuid : null;
  if (!id) return { id: null, name: null };
  const co = await f(`${cfg.apiBase}/v1/companies/${encodeURIComponent(id)}`, { headers: h, cache: "no-store" });
  const name = co.ok ? ((await co.json()) as { name?: string }).name ?? null : null;
  return { id, name };
}

/** Saves a fresh connection (or reconnects the existing row), tokens encrypted, through `audited`. */
export async function savePayrollConnection(provider: PayrollOAuthProvider, actorUserId: string | null, input: { tokens: TokenResponse; companyId: string | null; companyName: string | null }, deps: PayrollDeps = {}) {
  const { db, now, cfg } = await resolve(deps, provider);
  const t = now();
  const values = {
    provider, environment: cfg.environment, externalCompanyId: input.companyId, externalCompanyName: input.companyName,
    scopes: (input.tokens.scope ?? cfg.scope).split(/\s+/).filter(Boolean),
    accessTokenEncrypted: encryptField(input.tokens.access_token),
    refreshTokenEncrypted: input.tokens.refresh_token ? encryptField(input.tokens.refresh_token) : null,
    accessTokenExpiresAt: expiry(t, input.tokens.expires_in), refreshTokenExpiresAt: expiry(t, input.tokens.x_refresh_token_expires_in),
    status: "connected", connectedBy: actorUserId, connectedAt: t, disconnectedBy: null, disconnectedAt: null, lastError: null,
  };
  const w = audited(db, { userId: actorUserId });
  const [existing] = await db.select({ id: schema.payrollConnections.id }).from(schema.payrollConnections).where(eq(schema.payrollConnections.provider, provider)).limit(1);
  return existing ? w.update(schema.payrollConnections, existing.id, values) : w.insert(schema.payrollConnections, values);
}

const FIVE_MINUTES = 5 * 60_000;

/**
 * A usable access token for the provider, refreshed when under five minutes remain. Throws
 * `PayrollReconnectError` when there is no connection, it belongs to the other environment, or the
 * provider refuses the refresh.
 */
export async function getValidPayrollToken(provider: PayrollOAuthProvider, actorUserId: string | null, deps: PayrollDeps = {}): Promise<{ accessToken: string; companyId: string | null; apiBase: string }> {
  const { db, fetch: f, now, cfg } = await resolve(deps, provider);
  const c = schema.payrollConnections;
  // The row is locked for the refresh so two requests cannot spend the same single-use refresh token.
  // A refusal is recorded inside the transaction and thrown after it commits, so the record survives.
  type Outcome = { ok: true; accessToken: string; companyId: string | null } | { ok: false; refused: boolean };
  const outcome: Outcome = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(c).where(eq(c.provider, provider)).for("update").limit(1);
    if (!row || row.status !== "connected" || !row.accessTokenEncrypted || row.environment !== cfg.environment) return { ok: false, refused: true };
    const fresh = row.accessTokenExpiresAt && row.accessTokenExpiresAt.getTime() - now().getTime() > FIVE_MINUTES;
    if (fresh) return { ok: true, accessToken: decryptField(row.accessTokenEncrypted), companyId: row.externalCompanyId };

    const w = audited(tx, { userId: actorUserId });
    const refreshToken = row.refreshTokenEncrypted ? decryptField(row.refreshTokenEncrypted) : null;
    const r = refreshToken ? await tokenRequest(cfg, f, { grant_type: "refresh_token", refresh_token: refreshToken }) : { status: 401, body: { error: "invalid_grant" } as Record<string, unknown> };
    if (r.status !== 200 || typeof r.body.access_token !== "string") {
      const refused = r.status === 401 || r.status === 400 || r.body.error === "invalid_grant";
      await w.update(c, row.id, { lastError: sanitizeOAuthError(r.status, r.body), ...(refused ? { status: "needs_reauth" } : {}) });
      return { ok: false, refused };
    }
    const t = now();
    const body = r.body as unknown as TokenResponse;
    // Both providers rotate the refresh token: the new pair is saved in one update, or not at all.
    await w.update(c, row.id, {
      accessTokenEncrypted: encryptField(body.access_token),
      refreshTokenEncrypted: body.refresh_token ? encryptField(body.refresh_token) : row.refreshTokenEncrypted,
      accessTokenExpiresAt: expiry(t, body.expires_in),
      refreshTokenExpiresAt: expiry(t, body.x_refresh_token_expires_in) ?? row.refreshTokenExpiresAt,
      lastError: null,
    });
    return { ok: true, accessToken: body.access_token, companyId: row.externalCompanyId };
  });
  if (outcome.ok) return { accessToken: outcome.accessToken, companyId: outcome.companyId, apiBase: cfg.apiBase };
  if (outcome.refused) throw new PayrollReconnectError(provider);
  throw new Error(`${PAYROLL_OAUTH_LABEL[provider]} could not refresh its access just now. Try again in a minute.`);
}

/**
 * Disconnect: revoke at the provider (best effort, so an already-expired token still disconnects),
 * then null both tokens and record who and when, in one audited update.
 */
export async function revokeAndDisconnectPayroll(provider: PayrollOAuthProvider, actorUserId: string | null, deps: PayrollDeps = {}): Promise<{ revoked: boolean }> {
  const { db, fetch: f, now, cfg } = await resolve(deps, provider);
  const c = schema.payrollConnections;
  const [row] = await db.select().from(c).where(eq(c.provider, provider)).limit(1);
  if (!row) return { revoked: false };
  let revoked = false;
  const token = row.refreshTokenEncrypted ? decryptField(row.refreshTokenEncrypted) : row.accessTokenEncrypted ? decryptField(row.accessTokenEncrypted) : null;
  if (token && cfg.configured) {
    try {
      const res = provider === "quickbooks"
        ? await f(cfg.revokeUrl, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Basic ${Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64")}` }, body: JSON.stringify({ token }), cache: "no-store" })
        : await f(cfg.revokeUrl, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, token }).toString(), cache: "no-store" });
      revoked = res.ok;
    } catch { /* the network failed; the local wipe below still happens */ }
  }
  await audited(db, { userId: actorUserId }).update(c, row.id, {
    accessTokenEncrypted: null, refreshTokenEncrypted: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null,
    status: "disconnected", disconnectedBy: actorUserId, disconnectedAt: now(), lastError: revoked || !token ? null : "Revocation at the provider could not be confirmed; local tokens were deleted.",
  });
  return { revoked };
}
