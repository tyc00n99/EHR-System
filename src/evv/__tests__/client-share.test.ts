/**
 * Share summary (Dec 16, 2026): link tokens are stored only as hashes, PINs only as scrypt hashes,
 * five wrong PINs lock the link, the link email and the PIN text carry nothing about the client,
 * the Somali document is marked lang="so", expired and turned-off links refuse, a signature is the
 * hash of exactly what was shown, and one agency never sees another's links.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { eq } from "drizzle-orm";
import { createWorld, type World } from "./harness";
import * as schema from "@/db/schema";
import { runWithTenant } from "@/db/tenant";
import { assertZeroPhiEmail, ZeroPhiViolation } from "@/lib/zero-phi-email";
import {
  canonicalJson, linkEmail, shareLanguages, normalizeScopes, pinSms, sharePayload, shareState, triesLeft, type ShareData, type ShareRecipient,
} from "@/lib/client-share";

let w: World;
let share: typeof import("@/db/client-share");
let server: typeof import("@/lib/client-share-server");
let Doc: typeof import("@/components/share/share-document").ShareDocument;

before(async () => {
  w = await createWorld();
  (globalThis as unknown as { __ehrDb?: Promise<unknown> }).__ehrDb = Promise.resolve(w.sys);
  share = await import("@/db/client-share");
  server = await import("@/lib/client-share-server");
  Doc = (await import("@/components/share/share-document")).ShareDocument;
});

const RECIPIENT: ShareRecipient = { role: "case_manager", name: "Dana Ruiz", email: "dana@example.org", phone: "+16125550100", detail: "Hennepin County" };
const ALL = { units: true, goals: true, notes: true, signOff: true };
const DATA: ShareData = {
  agency: "Northstar Home Supports",
  client: { name: "Kevin Nguyen", firstName: "Kevin" },
  preparedOn: "2026-12-16",
  units: [{ service: "Individualized home supports with training", code: "H2014 UC U3", authorized: 1000, used: 400, left: 600, endDate: "2026-12-31", runsOutOn: null, pctUsed: 40 }],
  goals: [
    { title: "Cook one meal a week", status: "active", yesPct: 75, answers: 12 },
    { title: "Old goal", status: "discontinued", yesPct: null, answers: 0 },
  ],
  notes: { total: 20, signed: 18, verified: 19, from: "2026-09-17", to: "2026-12-16" },
};

const create = (t = w.a, db = w.db, now?: Date) =>
  share.createShareLink(db, { userId: t.adminUserId, organizationId: t.orgId }, { personId: t.personId, recipient: RECIPIENT, language: "en", scopes: ALL, now });

test("tokens are stored only as their SHA-256 and found only by the token itself", async () => {
  const { link, token } = await create();
  assert.equal(link.tokenHash, createHash("sha256").update(token).digest("hex"));
  assert.notEqual(link.tokenHash, token);
  assert.ok(server.shareTokenShape(token));
  const found = await share.findShareByToken(w.db, token);
  assert.equal(found?.id, link.id);
  assert.equal(await share.findShareByToken(w.db, link.tokenHash), null, "the stored hash is not a working token");
  const [audit] = await w.sys.select().from(schema.auditLog).where(eq(schema.auditLog.recordId, link.id));
  const after = audit.after as Record<string, unknown>;
  assert.equal(after.tokenHash, "[redacted]");
  assert.equal(after.pinHash, "[redacted]");
  assert.equal(after.pinEncrypted, "[redacted]");
});

test("PIN: hashed with scrypt, readable back only through the sealed copy, and five misses lock the link", async () => {
  const { link, pin } = await create();
  assert.match(pin, /^\d{4}$/);
  assert.ok(link.pinHash.startsWith("scrypt$"));
  assert.ok(!link.pinHash.includes(pin));
  assert.equal(share.revealPin(link), pin);

  const wrong = pin === "0000" ? "1111" : "0000";
  const now = new Date();
  let cur = link;
  for (let i = 1; i <= 4; i++) {
    const r = await share.attemptSharePin(w.db, cur, wrong, { now });
    assert.deepEqual(r, { ok: false, reason: "wrong", left: 5 - i });
    [cur] = await w.db.select().from(schema.clientShareLinks).where(eq(schema.clientShareLinks.id, link.id));
  }
  const fifth = await share.attemptSharePin(w.db, cur, wrong, { now });
  assert.equal(fifth.ok, false);
  assert.equal(fifth.ok === false && fifth.reason, "locked");
  [cur] = await w.db.select().from(schema.clientShareLinks).where(eq(schema.clientShareLinks.id, link.id));
  assert.equal(cur.failedPinAttempts, 5);
  assert.equal(cur.lockedUntil!.getTime() - now.getTime(), 15 * 60_000, "15 minutes, like the sign-in lockout");
  const during = await share.attemptSharePin(w.db, cur, pin, { now: new Date(now.getTime() + 60_000) });
  assert.equal(during.ok === false && during.reason, "locked", "the right PIN does not open a locked link");
  const after = await share.attemptSharePin(w.db, cur, pin, { now: new Date(now.getTime() + 16 * 60_000) });
  assert.deepEqual(after, { ok: true });
  [cur] = await w.db.select().from(schema.clientShareLinks).where(eq(schema.clientShareLinks.id, link.id));
  assert.equal(cur.failedPinAttempts, 0);
  assert.equal(cur.lockedUntil, null);
  const events = await w.db.select().from(schema.clientShareViews).where(eq(schema.clientShareViews.shareLinkId, link.id));
  assert.equal(events.filter((e) => e.eventType === "pin_failed").length, 5);
  assert.equal(events.filter((e) => e.eventType === "pin_verified").length, 1);
  assert.equal(triesLeft(0), 5);
  assert.equal(triesLeft(4), 1);
});

test("rotating the PIN retires the old one and clears a lock", async () => {
  const { link, pin } = await create();
  const { link: rotated, pin: next } = await share.rotateSharePin(w.db, { userId: w.a.adminUserId, organizationId: w.a.orgId }, link.id);
  assert.equal(rotated.failedPinAttempts, 0);
  if (next !== pin) assert.equal((await share.attemptSharePin(w.db, rotated, pin)).ok, false);
  const [cur] = await w.db.select().from(schema.clientShareLinks).where(eq(schema.clientShareLinks.id, link.id));
  assert.equal((await share.attemptSharePin(w.db, cur, next)).ok, true);
});

test("the link email and the PIN text carry nothing about the client", () => {
  const mail = linkEmail({ agency: DATA.agency, recipientName: RECIPIENT.name, url: "https://evvorahealth.com/share/abcDEF123", expires: "Dec 23, 2026", pinTexted: true });
  assert.doesNotThrow(() => assertZeroPhiEmail(mail.subject, mail.text, null, { clientNames: [DATA.client.name] }));
  assert.ok(!/Kevin|Nguyen|support plan|\b\d{8}\b/i.test(`${mail.subject}\n${mail.text}`));
  assert.ok(!/\b\d{4}\b/.test(mail.text.replace(/https?:\S+/, "").replace(/2026/g, "")), "the PIN is never in the email");
  for (const lang of ["en", "so"] as const) {
    const sms = pinSms(DATA.agency, "4821", lang);
    assert.doesNotThrow(() => assertZeroPhiEmail("", sms, null, { clientNames: [DATA.client.name] }));
    assert.ok(sms.includes("4821") && !sms.includes("Kevin"));
  }
  // The guard itself refuses a message that would describe care.
  assert.throws(() => assertZeroPhiEmail("Summary", "Kevin Nguyen's support plan progress", null, { clientNames: [DATA.client.name] }), ZeroPhiViolation);
});

test("the document follows the switches, and the Somali copy is marked lang=\"so\"", () => {
  const p = sharePayload(DATA, { units: false, goals: true, notes: false, signOff: false }, "so", RECIPIENT);
  assert.equal(p.units, undefined);
  assert.equal(p.notes, undefined);
  assert.deepEqual(p.goals?.map((g) => g.title), ["Cook one meal a week"], "stopped outcomes are not shared");
  const so = renderToStaticMarkup(createElement(Doc, { payload: p }));
  assert.match(so, /<article lang="so"/);
  assert.match(so, /Horumarka qorshaha taageerada/);
  assert.ok(!so.includes("4821"));
  const en = renderToStaticMarkup(createElement(Doc, { payload: sharePayload(DATA, ALL, "en", RECIPIENT) }));
  assert.match(en, /<article lang="en"/);
  assert.match(en, /Verified by SMS PIN\. No account needed\./, "the PIN stays hidden until Reveal");
  assert.match(renderToStaticMarkup(createElement(Doc, { payload: p, pin: "4821" })), /4821/);
  assert.deepEqual(normalizeScopes({ units: true, extra: true, goals: "yes" }), { units: true, goals: false, notes: false, signOff: false });
});

test("expired and turned-off links refuse the PIN and the signature", async () => {
  const past = new Date(Date.now() - 8 * 86_400_000);
  const { link: old, pin } = await create(w.a, w.db, past);
  assert.equal(shareState(old, new Date()), "expired");
  assert.deepEqual(await share.attemptSharePin(w.db, old, pin), { ok: false, reason: "gone" });
  await assert.rejects(share.signShare(w.db, old, { name: "Dana Ruiz", payload: sharePayload(DATA, ALL, "en", RECIPIENT) }));

  const { link, pin: pin2 } = await create();
  const revoked = await share.revokeShareLink(w.db, { userId: w.a.adminUserId, organizationId: w.a.orgId }, link.id);
  assert.equal(shareState(revoked, new Date()), "revoked");
  assert.deepEqual(await share.attemptSharePin(w.db, revoked, pin2), { ok: false, reason: "gone" });
  const restored = await share.restoreShareLink(w.db, { userId: w.a.adminUserId, organizationId: w.a.orgId }, link.id);
  assert.equal(shareState(restored, new Date()), "active", "Undo puts it back");
});

test("a signature is the SHA-256 of exactly the document shown, and cannot be repeated", async () => {
  const { link } = await create();
  const payload = sharePayload(DATA, ALL, "en", RECIPIENT);
  const { digest, link: signed } = await share.signShare(w.db, link, { name: "  Dana   Ruiz ", payload });
  assert.equal(digest, createHash("sha256").update(canonicalJson(payload)).digest("hex"));
  assert.equal(signed.signedByName, "Dana Ruiz");
  assert.ok(share.signatureIntact(signed));
  const reordered = JSON.parse(JSON.stringify({ signOff: payload.signOff, ...payload }));
  assert.equal(server.shareDigest(reordered), digest, "key order does not change the digest");
  const tampered = { ...signed, signedPayload: { ...(signed.signedPayload as object), notes: { ...payload.notes!, signed: 20 } } };
  assert.equal(share.signatureIntact(tampered), false);
  await assert.rejects(share.signShare(w.db, signed, { name: "Someone Else", payload }), /already signed/);
  const noSign = await create();
  await assert.rejects(share.signShare(w.db, noSign.link, { name: "Dana Ruiz", payload: sharePayload(DATA, { ...ALL, signOff: false }, "en", RECIPIENT) }), /not shared for sign-off/);
});

test("the PIN cookie only proves this link, and only until it runs out", () => {
  const h = "a".repeat(64);
  const v = server.signShareCookie(h, 1_000);
  assert.ok(server.verifyShareCookie(h, v, 2_000));
  assert.equal(server.verifyShareCookie("b".repeat(64), v, 2_000), false);
  assert.equal(server.verifyShareCookie(h, v, 1_000 + server.SHARE_COOKIE_MS + 1), false);
  assert.equal(server.verifyShareCookie(h, `${Number(v.split(".")[0]) + 999999}.${v.split(".")[1]}`, 2_000), false);
  assert.equal(server.verifyShareCookie(h, undefined), false);
});

test("one agency never sees another's links or their views", async () => {
  const { link, token } = await create();
  await share.recordShareView(w.db, link, "opened");
  const b = w.dbFor(w.b);
  assert.equal(await share.findShareByToken(b, token), null);
  assert.equal((await b.select().from(schema.clientShareLinks).where(eq(schema.clientShareLinks.id, link.id))).length, 0);
  assert.equal((await b.select().from(schema.clientShareViews).where(eq(schema.clientShareViews.shareLinkId, link.id))).length, 0);
  assert.equal((await w.sys.select().from(schema.clientShareLinks).where(eq(schema.clientShareLinks.id, link.id))).length, 1, "the system scope resolves the public link");
});

test("the live data reads the client's own record inside the agency", async () => {
  const data = await runWithTenant(w.a.orgId, () => share.loadShareData(w.db, w.a.personId, new Date("2026-06-01T17:00:00Z")));
  assert.ok(data);
  assert.equal(data!.units.length, 2);
  assert.equal(data!.notes.total, 0);
  assert.equal(await runWithTenant(w.b.orgId, () => share.loadShareData(w.dbFor(w.b), w.a.personId)), null);
});

test("no section numbers or licence numbers in the composer or the public page", () => {
  const files = [
    "src/app/(app)/clients/[id]/share-composer.tsx", "src/app/(share)/share/[token]/page.tsx", "src/app/(share)/share/[token]/share-forms.tsx",
    "src/components/share/share-document.tsx", "src/lib/client-share.ts",
  ];
  for (const f of files) {
    const text = readFileSync(path.join(process.cwd(), f), "utf8");
    assert.ok(!/245D|§|subd\./.test(text), `${f} prints a statute reference`);
    assert.ok(!text.includes("·"), `${f} uses a middot`);
  }
});

test("Somali is offered only when the client's or the recipient's record says Somali", () => {
  assert.deepEqual(shareLanguages("en", null), ["en"]);
  assert.deepEqual(shareLanguages("es", "hmn"), ["en"]);
  assert.deepEqual(shareLanguages(undefined, undefined), ["en"]);
  assert.deepEqual(shareLanguages("so", null), ["en", "so"]);
  assert.deepEqual(shareLanguages("en", "so"), ["en", "so"]);
});
