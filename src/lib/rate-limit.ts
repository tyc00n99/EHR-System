/**
 * Distributed rate limiting (Dec 14, 2026).
 *
 * The old limiter was a `Map` per serverless instance, so on Vercel every cold instance started
 * with a full bucket and a determined caller simply got spread across instances. This one keeps a
 * sliding-window counter in Postgres (`rate_limits`), shared by every instance, with one atomic
 * upsert per check: no Redis, no second vendor.
 *
 * Sliding window counter: the current fixed window's count plus the previous window's count
 * weighted by how much of it still overlaps the last `windowMs`. Attempts are counted even when
 * refused, so hammering a login only lengthens the wait.
 *
 * Two in-process layers sit in front of the table:
 *  - a fast path: the same counter kept in memory. It is a lower bound on the shared count, so when
 *    it already says "too many" the database is not asked;
 *  - a fail-safe: if the database cannot be reached the in-memory answer is used, so an outage
 *    neither locks everyone out nor switches limiting off on this instance.
 *
 * Keys are a rule name plus a SHA-256 of the subject (IP, user id, identifier): no address, email
 * or id is stored in the clear. Responses say only "too many" and when to retry; never PHI.
 */
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Db } from "@/db";

export interface RateRule {
  /** Short, stable name; part of the stored key. */
  name: string;
  limit: number;
  windowMs: number;
}

/** The limits, in one place. */
export const RATE_RULES = {
  /** Sign-in from one network address: web, phone app, unlock. */
  authIp: { name: "auth-ip", limit: 10, windowMs: 5 * 60_000 },
  /** Sign-in attempts against one identifier (email or username), from anywhere. */
  authIdentifier: { name: "auth-id", limit: 10, windowMs: 5 * 60_000 },
  /** Face ID unlock attempts against one session token. */
  unlockSession: { name: "unlock-session", limit: 10, windowMs: 5 * 60_000 },
  /** Password-reset requests from one network address, and for one email. */
  resetIp: { name: "reset-ip", limit: 5, windowMs: 15 * 60_000 },
  resetIdentifier: { name: "reset-id", limit: 3, windowMs: 15 * 60_000 },
  /** Cost-bearing AI and speech-to-text calls, per signed-in user. */
  aiUser: { name: "ai-user", limit: 30, windowMs: 60_000 },
  /** The EVV JSON API, per signed-in user. */
  evvUser: { name: "evv-user", limit: 30, windowMs: 60_000 },
  /** The caregiver app's API, per signed-in user (sync, today, offers). */
  mobileUser: { name: "mobile-user", limit: 60, windowMs: 60_000 },
  /** The public caregiver onboarding pages, per network address (each save, autosave included, is one hit). */
  onboardIp: { name: "onboard-ip", limit: 300, windowMs: 10 * 60_000 },
  /** ID reads on the public onboarding page, per packet. */
  onboardRead: { name: "onboard-read", limit: 6, windowMs: 60 * 60_000 },
  /** The public share-summary page, per network address (opens, PIN tries, sign-off). */
  shareIp: { name: "share-ip", limit: 60, windowMs: 10 * 60_000 },
} satisfies Record<string, RateRule>;

export type RateResult = { ok: true; remaining: number } | { ok: false; retryAfterSec: number };

export function rateKey(rule: RateRule, subject: string): string {
  return `${rule.name}:${createHash("sha256").update(subject.trim().toLowerCase()).digest("hex").slice(0, 40)}`;
}

/* ---------- the arithmetic, shared by both layers ---------- */

interface Window { windowStart: number; count: number; prevCount: number }

/** Rolls a stored window forward to the window holding `now` and adds one attempt. */
export function advance(prev: Window | undefined, now: number, windowMs: number): Window {
  const start = Math.floor(now / windowMs) * windowMs;
  if (!prev) return { windowStart: start, count: 1, prevCount: 0 };
  if (prev.windowStart === start) return { windowStart: start, count: prev.count + 1, prevCount: prev.prevCount };
  if (prev.windowStart === start - windowMs) return { windowStart: start, count: 1, prevCount: prev.count };
  return { windowStart: start, count: 1, prevCount: 0 };
}

/** The verdict for a window that already includes this attempt. */
export function verdict(w: Window, now: number, rule: RateRule): RateResult {
  const elapsed = Math.max(0, now - w.windowStart);
  const weight = Math.max(0, 1 - elapsed / rule.windowMs);
  const estimate = w.prevCount * weight + w.count;
  if (estimate <= rule.limit) return { ok: true, remaining: Math.max(0, Math.floor(rule.limit - estimate)) };
  // When does the estimate fall back to the limit? Either the previous window's weight decays
  // enough, or (if this window alone is over) at the next window boundary and its decay after it.
  let waitMs: number;
  if (w.count > rule.limit) {
    const toNext = rule.windowMs - elapsed;
    const decay = rule.windowMs * (1 - rule.limit / w.count);
    waitMs = toNext + Math.max(0, decay);
  } else {
    waitMs = rule.windowMs * (1 - (rule.limit - w.count) / Math.max(1, w.prevCount)) - elapsed;
  }
  return { ok: false, retryAfterSec: Math.max(1, Math.ceil(waitMs / 1000)) };
}

/* ---------- in-memory layer ---------- */

const g = globalThis as unknown as { __evvoraRateMem?: Map<string, Window> };
const mem = (g.__evvoraRateMem ??= new Map());

function checkMemory(key: string, rule: RateRule, now: number): RateResult {
  const w = advance(mem.get(key), now, rule.windowMs);
  if (mem.size > 20_000) mem.clear();
  mem.set(key, w);
  return verdict(w, now, rule);
}

/** For tests: forget the in-memory layer. */
export function resetMemoryRateLimits(): void {
  mem.clear();
}

/* ---------- shared (Postgres / PGlite) layer ---------- */

const rowsOf = (r: unknown): Record<string, unknown>[] => ((r as { rows?: Record<string, unknown>[] }).rows ?? (r as Record<string, unknown>[]));

async function checkShared(db: Db, key: string, rule: RateRule, now: number): Promise<RateResult> {
  const start = Math.floor(now / rule.windowMs) * rule.windowMs;
  const expires = new Date(start + 2 * rule.windowMs);
  // One statement, atomic under concurrency: the row lock taken by ON CONFLICT serialises callers.
  const res = await db.execute(sql`
    insert into rate_limits (key, window_start, count, prev_count, expires_at)
    values (${key}, ${start}, 1, 0, ${expires.toISOString()}::timestamptz)
    on conflict (key) do update set
      prev_count = case
        when rate_limits.window_start = excluded.window_start then rate_limits.prev_count
        when rate_limits.window_start = excluded.window_start - ${rule.windowMs} then rate_limits.count
        else 0 end,
      count = case when rate_limits.window_start = excluded.window_start then rate_limits.count + 1 else 1 end,
      window_start = excluded.window_start,
      expires_at = excluded.expires_at
    returning window_start, count, prev_count`);
  const row = rowsOf(res)[0];
  const w: Window = { windowStart: Number(row.window_start), count: Number(row.count), prevCount: Number(row.prev_count) };
  // Mirror the shared count locally so the fast path knows about other instances' attempts.
  mem.set(key, w);
  if (Math.random() < 0.01) void db.execute(sql`delete from rate_limits where expires_at < now()`).catch(() => undefined);
  return verdict(w, now, rule);
}

export interface RateOptions {
  /** Defaults to the shared database, read as the system. */
  db?: Db;
  now?: number;
  /** Skip the database (tests of the in-memory layer). */
  memoryOnly?: boolean;
}

/**
 * Counts one attempt for `subject` under `rule` and says whether it may go ahead. Never throws:
 * a database failure falls back to this instance's own count.
 */
export async function checkRate(rule: RateRule, subject: string, opts: RateOptions = {}): Promise<RateResult> {
  const now = opts.now ?? Date.now();
  const key = rateKey(rule, subject);
  const local = mem.get(key);
  // Fast path: this instance alone already saw too many. Still counts the attempt.
  if (local) {
    const peek = verdict(advance(local, now, rule.windowMs), now, rule);
    if (!peek.ok) return checkMemory(key, rule, now);
  }
  if (opts.memoryOnly) return checkMemory(key, rule, now);
  try {
    if (opts.db) return await checkShared(opts.db, key, rule, now);
    const { getDb, runAsSystem } = await import("@/db");
    const db = await getDb();
    return await runAsSystem(() => checkShared(db, key, rule, now));
  } catch {
    console.error("[rate-limit] shared counter unavailable; using this instance's count");
    return checkMemory(key, rule, now);
  }
}

/** Checks every rule in order and returns the first refusal (each check counts an attempt). */
export async function checkRates(checks: [RateRule, string | null | undefined][], opts: RateOptions = {}): Promise<RateResult> {
  let last: RateResult = { ok: true, remaining: Infinity };
  for (const [rule, subject] of checks) {
    if (!subject) continue;
    const r = await checkRate(rule, subject, opts);
    if (!r.ok) return r;
    last = { ok: true, remaining: Math.min(last.ok ? last.remaining : 0, r.remaining) };
  }
  return last;
}

/** The caller's network address, as Vercel and most proxies report it. */
export function clientIp(headers: Headers): string {
  const fwd = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || headers.get("x-real-ip")?.trim() || "unknown";
}

/** The 429 every JSON route answers: a code, a sentence, Retry-After. No PHI. */
export function tooManyRequests(retryAfterSec: number, message = "Too many requests. Try again shortly."): Response {
  return Response.json(
    { error: { code: "RATE_LIMITED", message, retryAfterSeconds: retryAfterSec } },
    { status: 429, headers: { "Retry-After": String(retryAfterSec), "cache-control": "no-store" } },
  );
}

/** "Try again in 3 minutes" for form messages. */
export function waitPhrase(retryAfterSec: number): string {
  if (retryAfterSec < 60) return `${retryAfterSec} second${retryAfterSec === 1 ? "" : "s"}`;
  const m = Math.ceil(retryAfterSec / 60);
  return `${m} minute${m === 1 ? "" : "s"}`;
}
