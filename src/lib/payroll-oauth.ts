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
 * - QuickBooks endpoints are read from Intuit's OpenID discovery document and cached for a day
 *   (`discoveredPayrollConfig`); the published URLs below are the fallback when it cannot be read.
 * - Every QuickBooks response's `intuit_tid` header is captured. A failed token or API call writes it
 *   into `last_error` through `audited`, so it lands in `audit_log` too, for Intuit support to trace.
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
import { assertZeroPhiPayload } from "./payroll-phi-guard";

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

// Intuit's OpenID discovery documents, one per environment. Read once a day; on failure the published
// URLs in `payrollProviderConfig` are used and the read is retried after five minutes.
export const INTUIT_DISCOVERY_URL: Record<"sandbox" | "production", string> = {
  production: "https://developer.api.intuit.com/.well-known/openid_configuration",
  sandbox: "https://developer.api.intuit.com/.well-known/openid_sandbox_configuration",
};
const DISCOVERY_TTL = 24 * 60 * 60_000, DISCOVERY_RETRY = 5 * 60_000;
type IntuitEndpoints = { authorizeUrl: string; tokenUrl: string; revokeUrl: string; source: "discovery" | "fallback" };
const discoveryCache = new Map<string, { until: number; endpoints: IntuitEndpoints }>();
export function resetIntuitDiscoveryCache() { discoveryCache.clear(); }

/** Only an https URL on an intuit.com host is accepted from the document. */
function intuitUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && (u.hostname === "intuit.com" || u.hostname.endsWith(".intuit.com")) ? u.toString() : null;
  } catch { return null; }
}

export async function intuitEndpoints(environment: "sandbox" | "production", f: typeof fetch = fetch, now = Date.now()): Promise<IntuitEndpoints> {
  const hit = discoveryCache.get(environment);
  if (hit && hit.until > now) return hit.endpoints;
  const fb = payrollProviderConfig("quickbooks");
  const fallback: IntuitEndpoints = { authorizeUrl: fb.authorizeUrl, tokenUrl: fb.tokenUrl, revokeUrl: fb.revokeUrl, source: "fallback" };
  let endpoints = fallback;
  try {
    const res = await f(INTUIT_DISCOVERY_URL[environment], { headers: { Accept: "application/json" }, cache: "no-store" });
    if (res.ok) {
      const d = (await res.json()) as Record<string, unknown>;
      const a = intuitUrl(d.authorization_endpoint), t = intuitUrl(d.token_endpoint), r = intuitUrl(d.revocation_endpoint);
      if (a && t && r) endpoints = { authorizeUrl: a, tokenUrl: t, revokeUrl: r, source: "discovery" };
    }
  } catch { /* network failure: fall back */ }
  discoveryCache.set(environment, { until: now + (endpoints.source === "discovery" ? DISCOVERY_TTL : DISCOVERY_RETRY), endpoints });
  return endpoints;
}

/** The provider's configuration with QuickBooks' endpoints taken from Intuit's discovery document. */
export async function discoveredPayrollConfig(provider: PayrollOAuthProvider, f: typeof fetch = fetch): Promise<PayrollProviderConfig> {
  const cfg = payrollProviderConfig(provider);
  if (provider !== "quickbooks") return cfg;
  const e = await intuitEndpoints(cfg.environment === "production" ? "production" : "sandbox", f);
  return { ...cfg, authorizeUrl: e.authorizeUrl, tokenUrl: e.tokenUrl, revokeUrl: e.revokeUrl };
}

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
  const f = deps.fetch ?? fetch;
  return { db, fetch: f, now: deps.now ?? (() => new Date()), cfg: deps.config ?? (await discoveredPayrollConfig(provider, f)) };
}

interface TokenResponse { access_token: string; refresh_token?: string; expires_in?: number; x_refresh_token_expires_in?: number; scope?: string }

/** The token endpoints: Intuit takes HTTP Basic client credentials, Gusto takes them in the body. */
async function tokenRequest(cfg: PayrollProviderConfig, f: typeof fetch, params: Record<string, string>): Promise<{ status: number; body: Record<string, unknown>; tid: string | null }> {
  const body = new URLSearchParams(params);
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
  if (cfg.provider === "quickbooks") headers.Authorization = `Basic ${Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64")}`;
  else { body.set("client_id", cfg.clientId); body.set("client_secret", cfg.clientSecret); }
  const res = await f(cfg.tokenUrl, { method: "POST", headers, body: body.toString(), cache: "no-store" });
  let json: Record<string, unknown> = {};
  try { json = (await res.json()) as Record<string, unknown>; } catch { /* not JSON */ }
  return { status: res.status, body: json, tid: cfg.provider === "quickbooks" ? intuitTid(res) : null };
}

/** Intuit's transaction id for a response, kept only if it looks like one (it goes into `last_error`). */
export function intuitTid(res: Response): string | null {
  const v = res.headers.get("intuit_tid")?.trim();
  return v && /^[A-Za-z0-9-]{1,80}$/.test(v) ? v : null;
}

/** Only an OAuth error code (letters and underscores) ever reaches `last_error`; bodies can echo tokens. */
export function sanitizeOAuthError(status: number, body: Record<string, unknown>, tid?: string | null): string {
  const code = typeof body.error === "string" && /^[a-z_]{1,40}$/i.test(body.error) ? body.error : "request_failed";
  return `Token request refused (HTTP ${status}, ${code}${tid ? `, intuit_tid ${tid}` : ""}).`;
}

function expiry(now: Date, seconds: unknown): Date | null {
  return typeof seconds === "number" && seconds > 0 ? new Date(now.getTime() + seconds * 1000) : null;
}

/**
 * Writes a sanitized failure into `last_error` through `audited` (so it is in `audit_log` too). With no
 * connection row yet (a first connect that failed), a disconnected row is created to hold it.
 */
async function recordPayrollFailure(db: Executor, provider: PayrollOAuthProvider, environment: PayrollEnvironment, actorUserId: string | null, message: string) {
  const c = schema.payrollConnections;
  const w = audited(db, { userId: actorUserId });
  const [row] = await db.select({ id: c.id }).from(c).where(eq(c.provider, provider)).limit(1);
  if (row) await w.update(c, row.id, { lastError: message });
  else await w.insert(c, { provider, environment, status: "disconnected", lastError: message });
}

export async function exchangePayrollCode(provider: PayrollOAuthProvider, input: { code: string; verifier: string; redirectUri: string; actorUserId?: string | null }, deps: PayrollDeps = {}): Promise<{ ok: true; tokens: TokenResponse } | { ok: false; error: string }> {
  const { db, fetch: f, cfg } = await resolve(deps, provider);
  const r = await tokenRequest(cfg, f, { grant_type: "authorization_code", code: input.code, redirect_uri: input.redirectUri, code_verifier: input.verifier });
  if (r.status !== 200 || typeof r.body.access_token !== "string") {
    const error = sanitizeOAuthError(r.status, r.body, r.tid);
    await recordPayrollFailure(db, provider, cfg.environment, input.actorUserId ?? null, error);
    return { ok: false, error };
  }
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
    const r = refreshToken ? await tokenRequest(cfg, f, { grant_type: "refresh_token", refresh_token: refreshToken }) : { status: 401, body: { error: "invalid_grant" } as Record<string, unknown>, tid: null };
    if (r.status !== 200 || typeof r.body.access_token !== "string") {
      const refused = r.status === 401 || r.status === 400 || r.body.error === "invalid_grant";
      await w.update(c, row.id, { lastError: sanitizeOAuthError(r.status, r.body, r.tid), ...(refused ? { status: "needs_reauth" } : {}) });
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
  let revoked = false, revokeTid: string | null = null;
  const token = row.refreshTokenEncrypted ? decryptField(row.refreshTokenEncrypted) : row.accessTokenEncrypted ? decryptField(row.accessTokenEncrypted) : null;
  if (token && cfg.configured) {
    try {
      const res = provider === "quickbooks"
        ? await f(cfg.revokeUrl, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Basic ${Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64")}` }, body: JSON.stringify({ token }), cache: "no-store" })
        : await f(cfg.revokeUrl, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, token }).toString(), cache: "no-store" });
      revoked = res.ok;
      if (!revoked && provider === "quickbooks") revokeTid = intuitTid(res);
    } catch { /* the network failed; the local wipe below still happens */ }
  }
  await audited(db, { userId: actorUserId }).update(c, row.id, {
    accessTokenEncrypted: null, refreshTokenEncrypted: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null,
    status: "disconnected", disconnectedBy: actorUserId, disconnectedAt: now(), lastError: revoked || !token ? null : `Revocation at the provider could not be confirmed${revokeTid ? ` (intuit_tid ${revokeTid})` : ""}; local tokens were deleted.`,
  });
  return { revoked };
}

export interface QuickBooksApiResult { ok: boolean; status: number; intuitTid: string | null; body: unknown }

/**
 * One QuickBooks Online accounting API call for the connected company
 * (`{apiBase}/v3/company/{realmId}/{path}`). Every response's `intuit_tid` is returned; a failure
 * (non-2xx or no response) writes it into `last_error` through `audited`, so it is in `audit_log`
 * as well. A 401 marks the connection `needs_reauth`. Bodies are never written anywhere.
 */
export async function quickBooksApiRequest(path: string, init: { method?: string; body?: unknown } = {}, actorUserId: string | null = null, deps: PayrollDeps = {}): Promise<QuickBooksApiResult> {
  // Every body leaves through the zero-PHI guard, before a token is even fetched.
  if (init.body !== undefined) assertZeroPhiPayload(init.body);
  const r = await resolve(deps, "quickbooks");
  const token = await getValidPayrollToken("quickbooks", actorUserId, { ...deps, db: r.db, fetch: r.fetch, now: r.now, config: r.cfg });
  if (!token.companyId || !/^\d{1,20}$/.test(token.companyId)) throw new PayrollReconnectError("quickbooks");
  const url = `${token.apiBase}/v3/company/${token.companyId}/${path.replace(/^\/+/, "")}`;
  let res: Response | null = null;
  try {
    res = await r.fetch(url, {
      method: init.method ?? "GET",
      headers: { Authorization: `Bearer ${token.accessToken}`, Accept: "application/json", ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
    });
  } catch { /* no response; recorded below */ }
  const tid = res ? intuitTid(res) : null;
  let body: unknown = null;
  if (res) { try { body = await res.json(); } catch { /* not JSON */ } }
  if (res?.ok) return { ok: true, status: res.status, intuitTid: tid, body };

  const status = res?.status ?? 0;
  const c = schema.payrollConnections;
  const message = `QuickBooks API request failed (${status ? `HTTP ${status}` : "no response"}${tid ? `, intuit_tid ${tid}` : ""}).`;
  await recordPayrollFailure(r.db, "quickbooks", r.cfg.environment, actorUserId, message);
  if (status === 401) {
    const [row] = await r.db.select({ id: c.id }).from(c).where(eq(c.provider, "quickbooks")).limit(1);
    if (row) await audited(r.db, { userId: actorUserId }).update(c, row.id, { status: "needs_reauth" });
  }
  console.warn("[payroll] QuickBooks API request failed", { status, intuitTid: tid });
  return { ok: false, status, intuitTid: tid, body };
}
