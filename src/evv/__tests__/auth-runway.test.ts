import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld } from "./harness";
import * as schema from "@/db/schema";
import { fromLocalInput } from "../../lib/format";
import { evaluateAgreementRunway, overrunMessage, recommendedRenewalUnits, seriesDates, shiftUnits, unitsAndHours } from "../../lib/auth-runway";
import { agreementRunway, scheduledUnitsFor } from "../../lib/auth-runway-server";
import { unitsFor } from "../units";

// Authorization runway (Dec 14, 2026): scheduling refuses to book care past the authorized units.

const agreement = { authorizedUnits: 1000, priorUnitsUsed: 100, startDate: "2026-07-01", endDate: "2027-06-30", unitMinutes: 15 };
const at = (day: string, hhmm: string) => fromLocalInput(`${day}T${hhmm}`);

test("a normal series leaves room and reads ok", () => {
  const r = evaluateAgreementRunway({ agreement, completedUnits: 300, scheduledUnits: 100, proposedUnits: 64, today: "2026-12-14" });
  assert.equal(r.usedUnits, 400);
  assert.equal(r.committedUnits, 500);
  assert.equal(r.remainingBeforeProposed, 500);
  assert.equal(r.remainingAfterProposed, 436);
  assert.equal(r.exceedsUnits, false);
  assert.equal(r.shortfallUnits, 0);
  assert.equal(r.utilizationPct, 56.4);
  assert.equal(r.daysUntilExpiry, 198);
  assert.equal(r.tone, "ok");
});

test("landing exactly on the cap is allowed, one unit over is not", () => {
  const exact = evaluateAgreementRunway({ agreement, completedUnits: 800, scheduledUnits: 84, proposedUnits: 16, today: "2026-12-14" });
  assert.equal(exact.remainingAfterProposed, 0);
  assert.equal(exact.exceedsUnits, false);
  assert.equal(exact.utilizationPct, 100);
  assert.equal(exact.tone, "warn");
  const over = evaluateAgreementRunway({ agreement, completedUnits: 800, scheduledUnits: 84, proposedUnits: 17, today: "2026-12-14" });
  assert.equal(over.exceedsUnits, true);
  assert.equal(over.shortfallUnits, 1);
  assert.equal(over.tone, "danger");
});

test("a multi-week repeating series that overruns names the exact numbers", () => {
  // Mon/Wed/Fri, 4 hours, 12 weeks from Mon Dec 14: 36 shifts of 16 units = 576 units.
  const dates = seriesDates({ date: "2026-12-14", weekdays: [1, 3, 5], repeatWeeks: 12, endDate: agreement.endDate });
  assert.equal(dates.length, 36);
  const units = dates.reduce((n, d) => n + shiftUnits(at(d, "08:00"), at(d, "12:00")), 0);
  assert.equal(units, 576);
  const r = evaluateAgreementRunway({ agreement, completedUnits: 400, scheduledUnits: 100, proposedUnits: units, today: "2026-12-14" });
  assert.equal(r.remainingBeforeProposed, 400);
  assert.equal(r.shortfallUnits, 176);
  assert.equal(overrunMessage(r, true), "This series adds 576 units (144 hrs), exceeding this authorization by 176 units (44 hrs). Reduce weeks or hours, or confirm the override to schedule unbillable care.");
});

test("series dates stop at the agreement end and never land before the start date", () => {
  assert.deepEqual(seriesDates({ date: "2026-12-16", weekdays: [1, 3], repeatWeeks: 2, endDate: "2026-12-22" }), ["2026-12-16", "2026-12-21"]);
  assert.deepEqual(seriesDates({ date: "2026-12-16", weekdays: [], repeatWeeks: 1, endDate: "2027-01-01" }), ["2026-12-16"]);
});

test("an expired or nearly expired agreement is danger; a month out is warn", () => {
  assert.equal(evaluateAgreementRunway({ agreement: { ...agreement, endDate: "2026-12-01" }, completedUnits: 0, scheduledUnits: 0, proposedUnits: 0, today: "2026-12-14" }).daysUntilExpiry, -13);
  assert.equal(evaluateAgreementRunway({ agreement: { ...agreement, endDate: "2026-12-01" }, completedUnits: 0, scheduledUnits: 0, proposedUnits: 0, today: "2026-12-14" }).tone, "danger");
  assert.equal(evaluateAgreementRunway({ agreement: { ...agreement, endDate: "2026-12-21" }, completedUnits: 0, scheduledUnits: 0, proposedUnits: 0, today: "2026-12-14" }).tone, "danger");
  assert.equal(evaluateAgreementRunway({ agreement: { ...agreement, endDate: "2027-01-10" }, completedUnits: 0, scheduledUnits: 0, proposedUnits: 0, today: "2026-12-14" }).tone, "warn");
  // No units left before anything new is booked is danger too.
  assert.equal(evaluateAgreementRunway({ agreement, completedUnits: 900, scheduledUnits: 0, proposedUnits: 0, today: "2026-12-14" }).tone, "danger");
});

test("shift units match the EVV visit's 15-minute rounding", () => {
  for (const [a, b] of [["08:00", "12:00"], ["08:00", "08:07"], ["08:00", "08:08"], ["09:10", "11:53"], ["22:00", "23:59"]]) {
    const s = at("2026-12-14", a), e = at("2026-12-14", b);
    assert.equal(shiftUnits(s, e), unitsFor("fifteen_minute", s, e), `${a}-${b}`);
  }
  assert.equal(unitsAndHours(142), "142 units (35.5 hrs)");
});

test("renewal recommendation is the burn rate over a full period plus 10%", () => {
  // 100 units over the first 10 days of a 100-day period: 10/day, 1000 + 10% = 1100.
  assert.equal(recommendedRenewalUnits({ startDate: "2026-01-01", endDate: "2026-04-10", usedUnits: 100 }, "2026-01-10"), 1100);
  assert.equal(recommendedRenewalUnits({ startDate: "2026-01-01", endDate: "2026-04-10", usedUnits: 0 }, "2026-01-10"), null);
});

test("already-booked future shifts count; past, cancelled and excluded ones do not", async () => {
  const w = await createWorld();
  const now = new Date("2026-12-14T15:00:00Z");
  const add = (day: string, from: string, to: string, status: "scheduled" | "cancelled" | "in_progress" = "scheduled") =>
    w.db.insert(schema.shifts).values({ personId: w.a.personId, staffId: w.a.staffId, serviceAgreementId: w.a.agreementId, startAt: at(day, from), endAt: at(day, to), status }).returning();
  const [[future]] = await Promise.all([
    add("2026-12-16", "08:00", "12:00"),            // 16 units, counts
    add("2026-12-17", "08:00", "10:00", "cancelled"), // cancelled, skipped
    add("2026-12-10", "08:00", "12:00"),            // ended before now: a missed visit, skipped
    add("2026-12-14", "08:00", "10:30", "in_progress"), // 10 units, counts
  ]);
  assert.equal(await scheduledUnitsFor(w.db, w.a.agreementId, 15, now), 26);
  assert.equal(await scheduledUnitsFor(w.db, w.a.agreementId, 15, now, [future.id]), 10);
  const r = await agreementRunway(w.a.agreementId, [{ startAt: at("2026-12-18", "08:00"), endAt: at("2026-12-18", "09:00") }], { db: w.db, now });
  assert.equal(r?.scheduledUnits, 26);
  assert.equal(r?.proposedUnits, 4);
  assert.equal(r?.remainingAfterProposed, 1000 - 26 - 4);
});

test("renewal draft carries the record's figures and no middots", async () => {
  const { buildRenewalDraft, renewalDue } = await import("../../lib/renewal-draft");
  const a = { agreementNumber: "SA-77210-A", serviceCode: "H2014", modifiers: ["UC", "U3"], serviceLabel: "IHS w/ training", startDate: "2026-07-01", endDate: "2026-12-31", authorizedUnits: 1000, unitsUsed: 900, scheduledUnits: 64 };
  const d = buildRenewalDraft({ agency: "Northstar", today: "2026-12-14", client: { name: "Kevin Nguyen", pmi: "12345678", waiver: "CADI", county: "Hennepin", caseManager: "Pat Lee" }, agreement: a });
  const row = (k: string) => d.rows.find((r) => r.label === k)?.value;
  assert.equal(row("PMI #"), "12345678");
  assert.equal(row("Service"), "IHS w/ training (H2014 UC U3)");
  assert.equal(row("Units used"), "900 units (225 hrs)");
  assert.equal(row("Units scheduled"), "64 units (16 hrs)");
  assert.equal(d.dailyBurn, 5.4); // 900 units over 167 days
  assert.ok(d.recommendedUnits && d.recommendedUnits >= Math.round(900 / 167 * 184 * 1.1));
  assert.match(d.subject, /PMI 12345678/);
  assert.ok(!/·/.test(d.body));
  assert.equal(buildRenewalDraft({ agency: "N", today: "2026-12-14", client: { name: "K", pmi: "1", waiver: null, county: null, caseManager: null }, agreement: a, requestedUnits: 1200 }).requestedUnits, 1200);
  assert.equal(renewalDue(a, "2026-12-14"), true); // ends within 45 days
  assert.equal(renewalDue({ ...a, endDate: "2027-06-30", unitsUsed: 100 }, "2026-12-14"), false);
});
