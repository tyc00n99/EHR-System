import "server-only";
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { canonicalJson, type SharePayload } from "@/lib/client-share";

/**
 * Share summary, server side (Dec 16, 2026). The link's token is 32 random bytes in the URL and
 * only its SHA-256 is stored, like password resets and onboarding links. The PIN is four digits,
 * stored as a scrypt hash (checked) and under the data key (so the coordinator can read it back,
 * audited). After a correct PIN the browser holds a short cookie signed with a key derived from the
 * data key, tied to this link's token hash.
 */

export const hashShareToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function mintShareToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashShareToken(token) };
}

/** Tokens are base64url, 43 characters. Anything else is refused before a lookup. */
export const shareTokenShape = (t: string) => /^[A-Za-z0-9_-]{40,64}$/.test(t);

export const newSharePin = () => String(randomInt(0, 10_000)).padStart(4, "0");
export const pinShape = (p: string) => /^\d{4}$/.test(p);

/** SHA-256 of the signed document in canonical form. The same document always gives the same digest. */
export const shareDigest = (payload: SharePayload) => createHash("sha256").update(canonicalJson(payload)).digest("hex");

function cookieKey(): Buffer {
  const raw = process.env.DATA_ENCRYPTION_KEY?.trim().replace(/^["']|["']$/g, "");
  if (!raw) throw new Error("DATA_ENCRYPTION_KEY is not set. See .env.example.");
  return createHash("sha256").update(`evvora-share-cookie:${raw}`).digest();
}

export const SHARE_COOKIE_MS = 30 * 60_000;
export const shareCookieName = (tokenHash: string) => `evvora_share_${tokenHash.slice(0, 16)}`;

/** `<expiry ms>.<hmac>`: proves this browser entered the right PIN for this link, until expiry. */
export function signShareCookie(tokenHash: string, now = Date.now()): string {
  const exp = now + SHARE_COOKIE_MS;
  return `${exp}.${createHmac("sha256", cookieKey()).update(`${tokenHash}|${exp}`).digest("base64url")}`;
}

export function verifyShareCookie(tokenHash: string, value: string | undefined, now = Date.now()): boolean {
  if (!value) return false;
  const [expRaw, mac] = value.split(".");
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp <= now || !mac) return false;
  const want = Buffer.from(createHmac("sha256", cookieKey()).update(`${tokenHash}|${exp}`).digest("base64url"));
  const got = Buffer.from(mac);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** A short one-way stamp of the visitor's network address, for the view log. Never the address. */
export const shareIpHash = (ip: string) => createHmac("sha256", cookieKey()).update(`ip|${ip}`).digest("hex").slice(0, 24);

export const shareUrl = (origin: string, token: string) => `${origin.replace(/\/$/, "")}/share/${token}`;
