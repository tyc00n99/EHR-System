import "server-only";
import { createSign } from "node:crypto";

/**
 * Google Cloud service-account sign-in for multilingual dictation (Dec 14, 2026). No SDK: a signed
 * JWT is exchanged for a one-hour `cloud-platform` access token with Node's own crypto, and the token
 * is kept in memory for 50 minutes so a cold start costs one round trip and a warm one none.
 *
 * `GOOGLE_SERVICE_ACCOUNT_JSON` holds the key file, base64-encoded (raw JSON also works). Nothing here
 * is ever logged: not the key, not the token, not the audio and not the words. Errors name what is
 * wrong with the configuration, never its contents.
 */

type Env = Record<string, string | undefined>;

export interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri: string;
}

export class GcpConfigError extends Error {}

const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/cloud-platform";
const TOKEN_TTL_MS = 50 * 60 * 1000;

/** Base64 or raw JSON, surrounding whitespace and quotes tolerated. Throws GcpConfigError without echoing the input. */
export function parseServiceAccountJson(raw: string | undefined | null): ServiceAccount {
  let v = (raw ?? "").trim();
  if (!v) throw new GcpConfigError("GOOGLE_SERVICE_ACCOUNT_JSON is not set.");
  if (v.length > 1 && (v[0] === "'" || v[0] === '"') && v.at(-1) === v[0]) v = v.slice(1, -1).trim();
  let text = v;
  if (!v.startsWith("{")) {
    const compact = v.replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(compact)) throw new GcpConfigError("GOOGLE_SERVICE_ACCOUNT_JSON is neither JSON nor base64.");
    text = Buffer.from(compact.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8").trim();
  }
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new GcpConfigError("GOOGLE_SERVICE_ACCOUNT_JSON does not decode to valid JSON."); }
  if (!parsed || typeof parsed !== "object") throw new GcpConfigError("GOOGLE_SERVICE_ACCOUNT_JSON is not a key file object.");
  const o = parsed as Record<string, unknown>;
  const email = typeof o.client_email === "string" ? o.client_email.trim() : "";
  // Keys pasted through a shell often arrive with literal "\n" in place of newlines.
  const key = typeof o.private_key === "string" ? o.private_key.replace(/\\n/g, "\n") : "";
  if (!email) throw new GcpConfigError("The service account key file has no client_email.");
  if (!key.includes("PRIVATE KEY")) throw new GcpConfigError("The service account key file has no private_key.");
  const tokenUri = typeof o.token_uri === "string" && /^https:\/\//.test(o.token_uri) ? o.token_uri : DEFAULT_TOKEN_URI;
  return { client_email: email, private_key: key, token_uri: tokenUri };
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

/** The signed assertion for Google's token endpoint (RFC 7523). Exported for tests. */
export function signedJwt(sa: ServiceAccount, nowMs: number): string {
  const iat = Math.floor(nowMs / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: sa.token_uri, iat, exp: iat + 3600 }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${b64url(signer.sign(sa.private_key))}`;
}

export interface GcpConfig { project: string; region: string; account: ServiceAccount }

/** Project, region and key, or null when multilingual dictation is not configured. Throws on a malformed key. */
export function gcpConfig(env: Env = process.env): GcpConfig | null {
  const project = env.GOOGLE_CLOUD_PROJECT?.trim();
  if (!project || !env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()) return null;
  const region = env.CLOUD_ML_REGION?.trim() || "us-central1";
  return { project, region, account: parseServiceAccountJson(env.GOOGLE_SERVICE_ACCOUNT_JSON) };
}

let cache: { email: string; token: string; expires: number } | null = null;

/** Test hook: forget the cached token. */
export function resetGcpTokenCache() { cache = null; }

export async function gcpAccessToken(account: ServiceAccount, fetchImpl: typeof fetch = fetch, nowMs = Date.now()): Promise<string> {
  if (cache && cache.email === account.client_email && cache.expires > nowMs) return cache.token;
  const body = new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signedJwt(account, nowMs) });
  const res = await fetchImpl(account.token_uri, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  if (!res.ok) throw new GcpConfigError(`Google Cloud sign-in answered ${res.status}.`);
  const data = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
  if (!data?.access_token) throw new GcpConfigError("Google Cloud sign-in returned no token.");
  const ttl = Math.min(TOKEN_TTL_MS, Math.max(60_000, ((data.expires_in ?? 3600) - 300) * 1000));
  cache = { email: account.client_email, token: data.access_token, expires: nowMs + ttl };
  return data.access_token;
}
