/**
 * Agency performance's Money Left on the Table radar and caregiver self-onboarding rules (Dec 14, 2026).
 */
import "./harness";
import assert from "node:assert/strict";
import { test } from "node:test";
import { expiringUnusedUnits, preventableOvertime, radarTotals, rankRadar } from "@/lib/revenue-radar";
import { lockedTotals, compareVisit, type RateLine } from "@/lib/rate-snapshot";
import { ACK_ENGLISH, fmtDuration, linkState, medianCompletionHours, nextStep, progressCount, routingValid, ssnValid } from "@/lib/onboarding";

test("unused units on an authorization ending within 30 days are valued at its rate", () => {
  const rows = expiringUnusedUnits([
    { id: "a1", personId: "p1", personName: "Hal L.", serviceCode: "H2014", modifiers: ["UC"], endDate: "2026-12-30", authorizedUnits: 400, usedUnits: 200, bookedUnits: 50, unitRate: 6.85 },
    { id: "a2", personId: "p2", personName: "Maren B.", serviceCode: "H2015", modifiers: [], endDate: "2027-03-01", authorizedUnits: 400, usedUnits: 0, bookedUnits: 0, unitRate: 6.85 },
    { id: "a3", personId: "p3", personName: "Devon K.", serviceCode: "H2015", modifiers: [], endDate: "2026-12-20", authorizedUnits: 100, usedUnits: 100, bookedUnits: 0, unitRate: 6.85 },
  ], "2026-12-14");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].recoverable, 150 * 6.85);
  assert.match(rows[0].href, /personId=p1&agreementId=a1/);
  assert.ok(!rows[0].detail.includes("·"));
});

test("preventable overtime uses the agency's line, not 40, and skips exempt staff", () => {
  const rules = { weeklyHours: 48, multiplier: 1.5 };
  const rows = preventableOvertime([
    { staffId: "s1", name: "Amara O.", payRate: 20, hours: 52, exempt: false },
    { staffId: "s2", name: "Elena R.", payRate: 20, hours: 45, exempt: false },
    { staffId: "s3", name: "Sam N.", payRate: 20, hours: 60, exempt: true },
  ], rules, "2026-12-13");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].recoverable, 4 * 20 * 0.5);
  const all = rankRadar([...rows]);
  assert.equal(radarTotals(all).all, 40);
});

test("revenue and labor come only from the locked snapshot: a raise changes nothing already earned", () => {
  const line: RateLine = { units: 16, minutes: 240, unitRate: 6.85, payRate: 20, currentUnitRate: 7.1, currentPayRate: 23, locked: true };
  const t = lockedTotals([line]);
  assert.equal(t.revenue, 109.6);
  assert.equal(t.labor, 80);
  const c = compareVisit(line);
  assert.equal(c.locked.margin, 29.6);
  assert.equal(c.current.margin, 21.6);
  assert.equal(c.difference, -8);
});

test("onboarding progress, links and the median", () => {
  const p = { idDoneAt: new Date(), credentialsDoneAt: new Date(), ackSignedAt: null, payDoneAt: null };
  assert.equal(progressCount(p), 2);
  assert.equal(nextStep(p), "ack");
  const now = new Date("2026-12-14T12:00:00Z");
  assert.equal(linkState({ expiresAt: "2026-12-15T00:00:00Z", revokedAt: null }, now), "active");
  assert.equal(linkState({ expiresAt: "2026-12-14T00:00:00Z", revokedAt: null }, now), "expired");
  assert.equal(linkState({ expiresAt: "2026-12-20T00:00:00Z", revokedAt: now }, now), "revoked");
  const m = medianCompletionHours([
    { openedAt: "2026-12-10T10:00:00Z", submittedAt: "2026-12-10T11:00:00Z" },
    { openedAt: "2026-12-10T10:00:00Z", submittedAt: "2026-12-10T13:00:00Z" },
    { openedAt: "2026-12-10T10:00:00Z", submittedAt: "2026-12-10T20:00:00Z" },
    { openedAt: null, submittedAt: "2026-12-10T20:00:00Z" },
  ]);
  assert.equal(m, 3);
  assert.equal(fmtDuration(2.4), "2.4 hrs");
  assert.equal(fmtDuration(0.5), "30 min");
});

test("routing and SSN checks", () => {
  assert.ok(routingValid("091000019"));
  assert.ok(!routingValid("091000018"));
  assert.ok(!routingValid("12345"));
  assert.ok(ssnValid("123456789"));
  assert.ok(!ssnValid("000123456"));
  assert.ok(!ssnValid("123006789"));
});

test("the anti-fraud statement is the 256B.4912 wording, verbatim", () => {
  assert.equal(ACK_ENGLISH, "It is a federal crime to provide materially false information on service billings for medical assistance or services provided under a federally approved waiver plan as authorized under Minnesota Statutes, sections 256B.0913, 256B.0915, 256B.092 and 256B.49.");
});
