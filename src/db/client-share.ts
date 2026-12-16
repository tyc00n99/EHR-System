/**
 * Share summary links (Dec 16, 2026). A coordinator shares a read-only care summary with a county
 * case manager or a legal guardian: a link (token hashed), a four-digit PIN (hashed, plus an
 * encrypted copy for Reveal), the chosen sections and language, a seven-day expiry. The recipient
 * opens it without an account, enters the PIN, and may approve and sign it.
 *
 * Every link write goes through `audited`. View events are bookkeeping and are inserted directly.
 * Functions take the executor, so the public page can run them inside the link's agency scope and
 * the tests can drive them with a bound handle.
 */
import { and, desc, eq, gte, isNotNull, lte, sql } from "drizzle-orm";
import { audited, type Actor, type Executor } from "./audited";
import { clientShareLinks, clientShareViews, organizations, people, visits } from "./schema";
import { hashPassword, verifyPassword } from "@/lib/password";
import { decryptField, encryptField } from "@/lib/crypto";
import { lockDurationMs } from "@/lib/lockout";
import {
  DEFAULT_SCOPES, GOAL_WINDOW_DAYS, NOTE_WINDOW_DAYS, SHARE_DAYS, PIN_TRIES, canonicalJson, shareState, triesLeft,
  type SharePayload, type ShareData, type ShareLang, type ShareRecipient, type ShareScopes,
} from "@/lib/client-share";
import { hashShareToken, mintShareToken, newSharePin, shareDigest } from "@/lib/client-share-server";

export type ShareLinkRow = typeof clientShareLinks.$inferSelect;
export type ShareEvent = "opened" | "pin_verified" | "pin_failed" | "pdf_downloaded" | "signed";

const DAY = 86_400_000;

export interface CreateShareInput {
  personId: string;
  recipient: ShareRecipient;
  language: ShareLang;
  scopes: ShareScopes;
  now?: Date;
}

/** A new link. The token and the PIN are returned once; only their hashes (and the PIN's sealed copy) are kept. */
export async function createShareLink(db: Executor, actor: Actor & { userId: string }, input: CreateShareInput): Promise<{ link: ShareLinkRow; token: string; pin: string }> {
  const now = input.now ?? new Date();
  const { token, hash } = mintShareToken();
  const pin = newSharePin();
  const link = await audited(db, actor).insert(clientShareLinks, {
    personId: input.personId,
    createdByUserId: actor.userId,
    tokenHash: hash,
    pinHash: await hashPassword(pin),
    pinEncrypted: sealPin(pin),
    recipientRole: input.recipient.role,
    recipientName: input.recipient.name.trim(),
    recipientEmail: input.recipient.email?.trim() || null,
    recipientPhone: input.recipient.phone?.trim() || null,
    language: input.language,
    scopes: input.scopes ?? DEFAULT_SCOPES,
    expiresAt: new Date(now.getTime() + SHARE_DAYS * DAY),
  });
  return { link, token, pin };
}

/** The sealed PIN copy is a convenience for Reveal; a broken data key must not stop the share. */
function sealPin(pin: string): string | null {
  try { return encryptField(pin); } catch { return null; }
}

export function revealPin(link: Pick<ShareLinkRow, "pinEncrypted">): string | null {
  if (!link.pinEncrypted) return null;
  try { return decryptField(link.pinEncrypted); } catch { return null; }
}

/** A fresh PIN; clears the lock and the miss count, since the old PIN no longer works anyway. */
export async function rotateSharePin(db: Executor, actor: Actor, linkId: string, now = new Date()): Promise<{ link: ShareLinkRow; pin: string }> {
  const pin = newSharePin();
  const link = await audited(db, actor).update(clientShareLinks, linkId, {
    pinHash: await hashPassword(pin), pinEncrypted: sealPin(pin), failedPinAttempts: 0, lockedUntil: null, pinRotatedAt: now,
  });
  return { link, pin };
}

/** Settings the coordinator can change on a live link: who it is for, the language and the sections. */
export async function updateShareLink(db: Executor, actor: Actor, linkId: string, input: { recipient: ShareRecipient; language: ShareLang; scopes: ShareScopes }): Promise<ShareLinkRow> {
  const [cur] = await db.select({ signedAt: clientShareLinks.signedAt }).from(clientShareLinks).where(eq(clientShareLinks.id, linkId)).limit(1);
  if (!cur) throw new Error("Share link not found.");
  if (cur.signedAt) throw new Error("This summary was already signed. Send a new link to share a changed one.");
  return audited(db, actor).update(clientShareLinks, linkId, {
    recipientRole: input.recipient.role, recipientName: input.recipient.name.trim(),
    recipientEmail: input.recipient.email?.trim() || null, recipientPhone: input.recipient.phone?.trim() || null,
    language: input.language, scopes: input.scopes,
  });
}

export async function revokeShareLink(db: Executor, actor: Actor, linkId: string, now = new Date()): Promise<ShareLinkRow> {
  return audited(db, actor).update(clientShareLinks, linkId, { revokedAt: now });
}

/** Undo for a revoke. Expiry still applies. */
export async function restoreShareLink(db: Executor, actor: Actor, linkId: string): Promise<ShareLinkRow> {
  return audited(db, actor).update(clientShareLinks, linkId, { revokedAt: null });
}

/** Look a link up by its URL token. The caller runs this as the system: the visitor has no session. */
export async function findShareByToken(db: Executor, token: string): Promise<ShareLinkRow | null> {
  const [row] = await db.select().from(clientShareLinks).where(eq(clientShareLinks.tokenHash, hashShareToken(token))).limit(1);
  return row ?? null;
}

export async function recordShareView(db: Executor, link: Pick<ShareLinkRow, "id" | "organizationId">, eventType: ShareEvent, opts: { ipHash?: string | null; viewerLabel?: string | null } = {}): Promise<void> {
  await db.insert(clientShareViews).values({
    organizationId: link.organizationId, shareLinkId: link.id, eventType, ipHash: opts.ipHash ?? null, viewerLabel: opts.viewerLabel?.slice(0, 120) ?? null,
  });
}

export type PinResult =
  | { ok: true }
  | { ok: false; reason: "wrong"; left: number }
  | { ok: false; reason: "locked"; until: Date }
  | { ok: false; reason: "gone" };

/**
 * One PIN attempt. Five misses lock the link for 15 minutes (the sign-in lockout's schedule: each
 * further miss doubles the wait). A correct PIN resets the count.
 */
export async function attemptSharePin(db: Executor, link: ShareLinkRow, pin: string, opts: { now?: Date; ipHash?: string | null } = {}): Promise<PinResult> {
  const now = opts.now ?? new Date();
  const state = shareState(link, now);
  if (state === "revoked" || state === "expired") return { ok: false, reason: "gone" };
  if (state === "locked") return { ok: false, reason: "locked", until: link.lockedUntil! };
  const w = audited(db, { userId: null, organizationId: link.organizationId });
  if (await verifyPassword(pin, link.pinHash)) {
    if (link.failedPinAttempts > 0 || link.lockedUntil) await w.update(clientShareLinks, link.id, { failedPinAttempts: 0, lockedUntil: null });
    await recordShareView(db, link, "pin_verified", { ipHash: opts.ipHash });
    return { ok: true };
  }
  const failures = link.failedPinAttempts + 1;
  const lockMs = lockDurationMs(failures);
  const lockedUntil = lockMs > 0 ? new Date(now.getTime() + lockMs) : null;
  await w.update(clientShareLinks, link.id, { failedPinAttempts: failures, lockedUntil });
  await recordShareView(db, link, "pin_failed", { ipHash: opts.ipHash });
  if (lockedUntil) return { ok: false, reason: "locked", until: lockedUntil };
  return { ok: false, reason: "wrong", left: Math.min(PIN_TRIES, triesLeft(failures)) };
}

/**
 * The recipient approves the summary. The exact document they saw is stored with its SHA-256, so a
 * later change to the record never changes what was signed. Once signed, a link cannot be re-signed.
 */
export async function signShare(db: Executor, link: ShareLinkRow, input: { name: string; payload: SharePayload; now?: Date; ipHash?: string | null }): Promise<{ digest: string; link: ShareLinkRow }> {
  const now = input.now ?? new Date();
  if (shareState(link, now) !== "active") throw new Error("This link is no longer active.");
  if (link.signedAt) throw new Error("This summary was already signed.");
  if (!input.payload.signOff) throw new Error("This summary was not shared for sign-off.");
  const name = input.name.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 120) throw new Error("Type your full name to sign.");
  const digest = shareDigest(input.payload);
  const updated = await audited(db, { userId: null, organizationId: link.organizationId }).update(clientShareLinks, link.id, {
    signedAt: now, signedByName: name, signedDigest: digest, signedPayload: input.payload as unknown as Record<string, unknown>,
  });
  await recordShareView(db, link, "signed", { ipHash: input.ipHash, viewerLabel: name });
  return { digest, link: updated };
}

/** Whether a stored signature still matches the document stored beside it. */
export function signatureIntact(link: Pick<ShareLinkRow, "signedDigest" | "signedPayload">): boolean {
  if (!link.signedDigest || !link.signedPayload) return false;
  return shareDigest(link.signedPayload as unknown as SharePayload) === link.signedDigest;
}

export { canonicalJson };

/** The newest link for a client and what has happened on it, for the composer's status line. */
export async function latestShareForPerson(db: Executor, personId: string) {
  const [link] = await db.select().from(clientShareLinks).where(eq(clientShareLinks.personId, personId)).orderBy(desc(clientShareLinks.createdAt)).limit(1);
  if (!link) return null;
  const views = await db.select({ eventType: clientShareViews.eventType, createdAt: clientShareViews.createdAt }).from(clientShareViews)
    .where(eq(clientShareViews.shareLinkId, link.id)).orderBy(desc(clientShareViews.createdAt)).limit(50);
  const lastOpened = views.find((v) => v.eventType === "opened" || v.eventType === "pin_verified")?.createdAt ?? null;
  return { link, lastOpened, opens: views.filter((v) => v.eventType === "pin_verified").length };
}

/* ---------- the live data behind the document ---------- */

const iso = (d: Date) => d.toISOString().slice(0, 10);
const chicagoDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(d);

/**
 * Everything the summary can show, read now from the record. Runs inside the client's agency scope
 * (the composer's request, or the public page's `runWithTenant`). The switches filter it later.
 */
export async function loadShareData(db: Executor, personId: string, now = new Date()): Promise<ShareData | null> {
  const [p] = await db.select({ firstName: people.firstName, lastName: people.lastName, preferredName: people.preferredName, organizationId: people.organizationId })
    .from(people).where(eq(people.id, personId)).limit(1);
  if (!p) return null;
  const [org] = await db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, p.organizationId)).limit(1);
  const today = chicagoDay(now);
  const { listAgreementsForPerson, listGoalsWithStats } = await import("./queries");
  const { authorizationPace } = await import("@/lib/auth-pace");
  const { labelForCode } = await import("@/lib/hcpcs");

  const agreements = await listAgreementsForPerson(personId);
  const units = agreements
    .filter((r) => r.agreement.status === "active" && !r.agreement.archivedAt && r.agreement.endDate >= today)
    .map((r) => {
      const a = r.agreement;
      const pace = authorizationPace({ startDate: a.startDate, endDate: a.endDate, authorizedUnits: a.authorizedUnits, unitsUsed: r.unitsUsed }, today);
      return {
        service: labelForCode(a.serviceCode, a.modifiers ?? []),
        code: [a.serviceCode, ...(a.modifiers ?? [])].join(" "),
        authorized: a.authorizedUnits,
        used: r.unitsUsed,
        left: Math.max(0, a.authorizedUnits - r.unitsUsed),
        endDate: a.endDate,
        runsOutOn: pace.runsOutOn,
        pctUsed: a.authorizedUnits > 0 ? Math.round((r.unitsUsed / a.authorizedUnits) * 100) : 0,
      };
    });

  const goalRows = await listGoalsWithStats(personId, new Date(now.getTime() - GOAL_WINDOW_DAYS * DAY), now);
  const goals = goalRows.map((g) => {
    const yes = g.questions.reduce((s, q) => s + q.yes, 0);
    const no = g.questions.reduce((s, q) => s + q.no, 0);
    return { title: g.goal.title, status: g.goal.status, yesPct: yes + no > 0 ? Math.round((yes / (yes + no)) * 100) : null, answers: yes + no };
  });

  const from = new Date(now.getTime() - NOTE_WINDOW_DAYS * DAY);
  const [n] = await db.select({
    total: sql<number>`count(*)::int`,
    signed: sql<number>`count(${visits.clientSignedAt})::int`,
    verified: sql<number>`count(*) filter (where ${visits.clockInLat} is not null and ${visits.clockOutLat} is not null and not ${visits.manualEntry})::int`,
  }).from(visits).where(and(eq(visits.personId, personId), eq(visits.status, "completed"), gte(visits.clockInAt, from), lte(visits.clockInAt, now)));

  return {
    agency: org?.name ?? "Your agency",
    client: { name: `${p.preferredName || p.firstName} ${p.lastName}`, firstName: p.preferredName || p.firstName },
    preparedOn: today,
    units,
    goals,
    notes: { total: n?.total ?? 0, signed: n?.signed ?? 0, verified: n?.verified ?? 0, from: iso(from), to: today },
  };
}

/** Completed, client-signed notes inside the summary's window: what the PDF download holds. */
export async function signedNoteIds(db: Executor, personId: string, now = new Date()): Promise<string[]> {
  const from = new Date(now.getTime() - NOTE_WINDOW_DAYS * DAY);
  const rows = await db.select({ id: visits.id }).from(visits)
    .where(and(eq(visits.personId, personId), eq(visits.status, "completed"), isNotNull(visits.clientSignedAt), gte(visits.clockInAt, from), lte(visits.clockInAt, now)))
    .orderBy(visits.clockInAt);
  return rows.map((r) => r.id);
}
