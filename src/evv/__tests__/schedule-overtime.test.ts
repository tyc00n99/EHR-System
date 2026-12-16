import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  addedOvertime, attributeOvertime, bestMatch, coverCost, fmtMoney, fmtMoneyShort, otPremium, rankCover, shiftCost, summarizeOvertime,
  type OtShift, type RankInput,
} from "../../lib/schedule-overtime";

const H = 3_600_000;
const week = "2026-12-13";
const shift = (id: string, staffId: string, startH: number, hours: number): OtShift => ({ id, staffId, week, startMs: startH * H, hours });
const FORTY = { weeklyHours: 40, multiplier: 1.5 };

test("the shift that crosses the weekly line carries the overtime, in start order", () => {
  // 4 x 9h = 36h, then an 8h shift: 4h of it is past 40.
  const list = [shift("a", "s1", 0, 9), shift("b", "s1", 24, 9), shift("c", "s1", 48, 9), shift("d", "s1", 72, 9), shift("e", "s1", 96, 8)];
  const out = attributeOvertime(list.reverse(), FORTY, () => 20);
  assert.equal(out.size, 1);
  assert.deepEqual(out.get("e"), { overtimeHours: 4, preventableOtCost: 40 });
});

test("every shift wholly past the line is overtime; under the line nothing is", () => {
  const list = [shift("a", "s1", 0, 40), shift("b", "s1", 50, 3), shift("c", "s2", 0, 39)];
  const out = attributeOvertime(list, FORTY, () => 18);
  assert.equal(out.get("a"), undefined);
  assert.deepEqual(out.get("b"), { overtimeHours: 3, preventableOtCost: 27 });
  assert.equal(out.get("c"), undefined);
});

test("the agency's own line and multiplier are used, not a fixed 40 and 1.5", () => {
  const list = [shift("a", "s1", 0, 45), shift("b", "s1", 50, 5)];
  const mn = attributeOvertime(list, { weeklyHours: 48, multiplier: 1.5 }, () => 20);
  assert.deepEqual(mn.get("b"), { overtimeHours: 2, preventableOtCost: 20 });
  const doubled = attributeOvertime(list, { weeklyHours: 48, multiplier: 2 }, () => 20);
  assert.equal(doubled.get("b")?.preventableOtCost, 40);
});

test("weeks and caregivers are counted apart, and exempt caregivers carry none", () => {
  const list = [shift("a", "s1", 0, 30), { ...shift("b", "s1", 200, 30), week: "2026-12-20" }, shift("c", "s2", 0, 50)];
  const out = attributeOvertime(list, FORTY, () => 20, (id) => id === "s2");
  assert.equal(out.size, 0);
});

test("preventableOtCost across rates: hours x rate x (multiplier - 1), to the cent", () => {
  assert.equal(otPremium(4, 15.6, 1.5), 31.2);
  assert.equal(otPremium(2.25, 19.37, 1.5), 21.79);
  assert.equal(otPremium(3, 0, 1.5), 0);
  assert.equal(otPremium(3, 20, 1), 0);
  const out = attributeOvertime([shift("a", "s1", 0, 38), shift("b", "s1", 40, 6)], FORTY, () => 20.8);
  assert.equal(out.get("b")?.preventableOtCost, 41.6);
});

test("added overtime and cost do not depend on the order shifts were booked", () => {
  assert.equal(addedOvertime(36, 8, 40), 4);
  assert.equal(addedOvertime(44, 8, 40), 8);
  assert.equal(addedOvertime(20, 8, 40), 0);
  assert.equal(shiftCost(8, 20, 36, FORTY), 200); // 160 + 4h x 10 premium
  assert.equal(shiftCost(8, 20, 36, FORTY, true), 160);
});

test("cover savings: overtime premium avoided plus the rate difference", () => {
  const c = coverCost({ hours: 8, rules: FORTY, source: { rate: 20, weekHoursBefore: 36, exempt: false }, candidate: { rate: 19, weekHoursBefore: 30, exempt: false } });
  assert.equal(c.sourceOtHours, 4);
  assert.equal(c.candidateOtHours, 0);
  assert.equal(c.straightTime, true);
  assert.equal(c.savingsDollars, 48); // 200 - 152
  const worse = coverCost({ hours: 8, rules: FORTY, source: { rate: 18, weekHoursBefore: 10, exempt: false }, candidate: { rate: 20, weekHoursBefore: 38, exempt: false } });
  assert.equal(worse.straightTime, false);
  assert.equal(worse.savingsDollars, -76); // 144 - (160 + 6h x 10)
});

const cand = (o: Partial<RankInput> & { name: string }): RankInput => ({ staffId: o.name, weekHours: 30, tight: null, compliant: true, straightTime: true, savingsDollars: 0, ...o });

test("in overtime: compliant straight-time savers first, biggest saving first", () => {
  const ranked = rankCover([
    cand({ name: "Low hours", weekHours: 10, savingsDollars: 5 }),
    cand({ name: "Big saver", weekHours: 32, savingsDollars: 62.4 }),
    cand({ name: "Not compliant", weekHours: 5, savingsDollars: 90, compliant: false }),
    cand({ name: "Overtime too", weekHours: 38, savingsDollars: 80, straightTime: false }),
  ], true);
  assert.deepEqual(ranked.map((c) => c.name), ["Big saver", "Low hours", "Overtime too", "Not compliant"]);
  assert.equal(bestMatch(ranked, true)?.name, "Big saver");
});

test("out of overtime: the old order (travel, then fewest weekly hours) and no best match", () => {
  const ranked = rankCover([
    cand({ name: "Tight", weekHours: 2, tight: "Finishes 10 AM, ~24 min away", savingsDollars: 9 }),
    cand({ name: "B", weekHours: 20, savingsDollars: 30 }),
    cand({ name: "A", weekHours: 12, savingsDollars: 1 }),
  ], false);
  assert.deepEqual(ranked.map((c) => c.name), ["A", "B", "Tight"]);
  assert.equal(bestMatch(ranked, false), null);
  assert.equal(bestMatch([cand({ name: "Nobody saves", savingsDollars: -3 })], true), null);
});

test("week summary and money formats", () => {
  assert.deepEqual(summarizeOvertime([{ overtimeHours: 4, preventableOtCost: 62.4 }, { overtimeHours: 0, preventableOtCost: 0 }, { overtimeHours: 1.5, preventableOtCost: 15 }]), { otShiftCount: 2, recoverableOtDollars: 77.4, otHours: 5.5 });
  assert.equal(fmtMoney(62.4), "$62.40");
  assert.equal(fmtMoney(1234.5), "$1,234.50");
  assert.equal(fmtMoneyShort(62.4), "$62");
});

test("schedule screens print no licence section numbers or statute citations", () => {
  for (const f of ["point-ask.tsx", "schedule-grid.tsx", "schedule-toolbar.tsx"]) {
    const src = readFileSync(new URL(`../../app/(app)/scheduling/${f}`, import.meta.url), "utf8");
    // Comments may explain the rules; strings a person reads may not.
    const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    assert.doesNotMatch(code, /245D|§|subd\./, f);
    assert.doesNotMatch(code, /✓/, f);
  }
});
