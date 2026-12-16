"use server";

import { cookies } from "next/headers";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { runWithTenant } from "@/db/tenant";
import { attemptSharePin, loadShareData, signShare } from "@/db/client-share";
import { sharePayload, shareStrings, normalizeScopes, type ShareLang } from "@/lib/client-share";
import { SHARE_COOKIE_MS, pinShape, shareCookieName, signShareCookie } from "@/lib/client-share-server";
import { checkRate, RATE_RULES, waitPhrase } from "@/lib/rate-limit";
import { pinPassed, resolveShare, visitorIp } from "./access";

/**
 * The recipient's side of Share summary (Dec 16, 2026). No login: the token, the PIN and then a
 * short signed cookie are the key. Every write runs inside the link's own agency and is audited
 * with no user. Answers never say whether a link exists beyond "expired or turned off".
 */

type Result = { ok: true } | { ok: false; error: string; locked?: boolean };

const langOf = (l: string): ShareLang => (l === "so" ? "so" : "en");

async function rate(): Promise<string | null> {
  const { ip } = await visitorIp();
  const r = await checkRate(RATE_RULES.shareIp, ip);
  return r.ok ? null : waitPhrase(r.retryAfterSec);
}

export async function submitSharePin(token: string, pin: string): Promise<Result> {
  const wait = await rate();
  const found = await resolveShare(token);
  const t = shareStrings(langOf(found?.link.language ?? "en"));
  if (wait) return { ok: false, error: t.lockedOut(wait) };
  if (!found || found.state === "revoked" || found.state === "expired") return { ok: false, error: t.gone };
  if (!pinShape(pin.trim())) return { ok: false, error: t.enterPin };
  const { link } = found;
  const db = await getDb();
  const { hash } = await visitorIp();
  const res = await runWithTenant(link.organizationId, () => attemptSharePin(db, link, pin.trim(), { ipHash: hash }));
  if (res.ok) {
    (await cookies()).set(shareCookieName(link.tokenHash), signShareCookie(link.tokenHash), {
      httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: `/share/${token}`, maxAge: SHARE_COOKIE_MS / 1000,
    });
    return { ok: true };
  }
  if (res.reason === "gone") return { ok: false, error: t.gone };
  if (res.reason === "locked") return { ok: false, error: t.lockedOut(waitPhrase(Math.ceil((res.until.getTime() - Date.now()) / 1000))), locked: true };
  return { ok: false, error: t.wrongPin(res.left) };
}

/** Approve & sign: stores the exact document shown with its SHA-256, then tells the coordinator. */
export async function signSharedSummary(token: string, name: string): Promise<Result> {
  const wait = await rate();
  const found = await resolveShare(token);
  const t = shareStrings(langOf(found?.link.language ?? "en"));
  if (wait) return { ok: false, error: t.lockedOut(wait) };
  if (!found || found.state !== "active") return { ok: false, error: t.gone };
  const { link } = found;
  if (!(await pinPassed(link))) return { ok: false, error: t.enterPin };
  const db = await getDb();
  const { hash } = await visitorIp();
  try {
    await runWithTenant(link.organizationId, async () => {
      const data = await loadShareData(db, link.personId);
      if (!data) throw new Error(t.gone);
      const payload = sharePayload(data, normalizeScopes(link.scopes), langOf(link.language), { role: link.recipientRole === "legal_guardian" ? "legal_guardian" : "case_manager", name: link.recipientName });
      await signShare(db, link, { name, payload, ipHash: hash });
      // The coordinator hears about it in the office's task list. No care details in the task.
      const w = audited(db, { userId: null, organizationId: link.organizationId });
      await w.insert(schema.adminTasks, {
        kind: "share_signed", severity: "needs_review", dedupeKey: `share_signed:${link.id}`, personId: link.personId,
        title: "Care summary signed",
        summary: `${name.trim()} (${link.recipientRole === "legal_guardian" ? "legal guardian" : "case manager"}) approved and signed the shared care summary.`,
      }).catch(() => null);
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : t.gone };
  }
}
