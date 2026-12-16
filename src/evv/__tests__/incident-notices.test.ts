/**
 * Statutory requirements margin (Dec 16, 2026): a note saved with an incident opens one incident
 * report with its required notices, the 24-hour window is counted from the visit, logging can be
 * undone exactly, only office roles may log, and one agency never sees another's incidents.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { before, test } from "node:test";
import { eq } from "drizzle-orm";
import { createWorld, type World } from "./harness";
import * as schema from "@/db/schema";
import { resolveAbilities } from "@/lib/abilities";
import { formatIncident, NO_INCIDENT } from "@/lib/note-fields";
import {
  canLogNotices, countdown, inferCategory, nextIncidentCode, noticeDueAt, openCount, parseNoteTime, pillText, reportsIncident,
} from "@/lib/incidents";

let w: World;
let inc: typeof import("@/db/incidents");

before(async () => {
  w = await createWorld();
  (globalThis as unknown as { __ehrDb?: Promise<unknown> }).__ehrDb = Promise.resolve(w.sys);
  inc = await import("@/db/incidents");
});

async function visitWith(incidentNote: string, db = w.db, t = w.a) {
  const out = new Date("2026-12-15T21:00:00Z");
  const [v] = await db.insert(schema.visits).values({
    personId: t.personId, staffId: t.staffId, serviceAgreementId: t.agreementId, providerTaxId: "41-0000001", pmi: "10000000", serviceCode: "H2014", modifiers: ["UC"],
    renderingIdType: "npi", renderingId: "1111111111", placeOfService: "12", units: 8, status: "completed",
    clockInAt: new Date(out.getTime() - 2 * 3_600_000), clockOutAt: out, createdBy: t.staffUserId, updatedBy: t.staffUserId, shiftNote: "Short.", incidentNote,
  }).returning();
  return v;
}

const report = (what: string, legalRep = "") => formatIncident({ what, action: "Applied ice and called the nurse line.", legalRep, caseManager: "" });

test("pure rules: what counts as an incident, codes, categories, note times", () => {
  assert.equal(reportsIncident("report", "Fell in the kitchen"), true);
  for (const none of ["None", "n/a", "No incidents.", "  "]) assert.equal(reportsIncident("report", none), false, none);
  assert.equal(reportsIncident("none", "Fell"), false);
  assert.equal(nextIncidentCode(2026, []), "INC-2026-001");
  assert.equal(nextIncidentCode(2026, ["INC-2026-001", "INC-2026-007"]), "INC-2026-008", "gaps are never reused");
  assert.equal(inferCategory("Staff used a manual restraint hold"), "eumr");
  assert.equal(inferCategory("Gave the evening dose twice by mistake, wrong dose"), "medication_error");
  const t = parseNoteTime("12/15/2026 3:30 PM CT");
  assert.equal(t?.toISOString(), "2026-12-15T21:30:00.000Z", "December is CST, UTC-6");
  assert.equal(parseNoteTime("not yet"), null);
});

test("24-hour window and the countdown", () => {
  const at = new Date("2026-12-15T21:00:00Z");
  assert.equal(noticeDueAt(at).toISOString(), "2026-12-16T21:00:00.000Z");
  const due = noticeDueAt(at);
  assert.deepEqual(countdown(due, due.getTime() - (5 * 3600 + 7 * 60 + 9) * 1000), { text: "05:07:09", overdue: false, urgent: false });
  assert.equal(countdown(due, due.getTime() - 3 * 3600_000).urgent, true);
  const late = countdown(due, due.getTime() + 90 * 60_000);
  assert.equal(late.overdue, true);
  assert.equal(late.text, "Overdue by 1h 30m");
  assert.equal(pillText(1), "1 required notice open");
  assert.equal(pillText(2), "2 required notices open");
  assert.equal(pillText(0), "All required notices logged");
});

test("saving a note with an incident opens one report with its notices; saving again does not duplicate", async () => {
  const v = await visitWith(report("Slipped on the bathroom floor, bruised left hip."));
  const r1 = await inc.syncIncidentForVisit(w.db, { userId: w.a.adminUserId }, v.id);
  assert.ok(r1);
  assert.match(r1.incidentCode, /^INC-2026-\d{3}$/);
  assert.equal(r1.category, "serious_injury");
  const notices = await w.db.select().from(schema.incidentNotices).where(eq(schema.incidentNotices.incidentId, r1.id));
  const maarc = notices.find((n) => n.noticeType === "maarc");
  assert.ok(maarc);
  assert.equal(maarc.dueAt?.toISOString(), "2026-12-16T21:00:00.000Z", "due 24 hours after clock-out");
  assert.ok(notices.some((n) => n.noticeType === "legal_rep"));
  assert.ok(notices.some((n) => n.noticeType === "case_manager"));

  const r2 = await inc.syncIncidentForVisit(w.db, { userId: w.a.adminUserId }, v.id);
  assert.equal(r2?.id, r1.id);
  const all = await w.db.select().from(schema.incidentReports).where(eq(schema.incidentReports.visitId, v.id));
  assert.equal(all.length, 1);
  const audit = await w.sys.select().from(schema.auditLog).where(eq(schema.auditLog.tableName, "incident_reports"));
  assert.ok(audit.some((a) => a.recordId === r1.id), "the report was written through audited");
});

test("a note without an incident opens nothing", async () => {
  const v1 = await visitWith(NO_INCIDENT);
  const v2 = await visitWith(report("None"));
  assert.equal(await inc.syncIncidentForVisit(w.db, { userId: w.a.adminUserId }, v1.id), null);
  assert.equal(await inc.syncIncidentForVisit(w.db, { userId: w.a.adminUserId }, v2.id), null);
});

test("a notification already recorded on the note arrives logged", async () => {
  const v = await visitWith(report("Fell in the yard.", "12/15/2026 4:10 PM CT"));
  const r = await inc.syncIncidentForVisit(w.db, { userId: w.a.adminUserId }, v.id);
  const view = await inc.loadIncidentForVisit(w.db, v.id);
  const rep = view!.notices.find((n) => n.noticeType === "legal_rep")!;
  assert.equal(rep.loggedAt?.toISOString(), "2026-12-15T22:10:00.000Z");
  assert.equal(openCount(view!.notices), view!.notices.length - 1);
  assert.ok(r);
});

test("log then Undo puts the notice back exactly", async () => {
  const v = await visitWith(report("Bumped head on a cabinet."));
  await inc.syncIncidentForVisit(w.db, { userId: w.a.adminUserId }, v.id);
  const view = await inc.loadIncidentForVisit(w.db, v.id);
  const maarc = view!.notices.find((n) => n.noticeType === "maarc")!;
  const logged = await inc.logNotice(w.db, { userId: w.a.adminUserId }, { noticeId: maarc.id, method: "Phone call", referenceCode: "MA-55120" });
  assert.ok(logged.ok);
  assert.equal(logged.notice.referenceCode, "MA-55120");
  assert.equal(logged.notice.loggedByUserId, w.a.adminUserId);
  const again = await inc.logNotice(w.db, { userId: w.a.adminUserId }, { noticeId: maarc.id, method: "Phone call" });
  assert.equal(again.ok, false, "a logged notice cannot be logged twice");

  const undone = await inc.reopenNotice(w.db, { userId: w.a.adminUserId }, maarc.id);
  assert.ok(undone.ok);
  assert.equal(undone.notice.loggedAt, null);
  assert.equal(undone.notice.referenceCode, null);
  assert.equal(undone.notice.method, null);
});

test("logging every notice moves the report to all logged; follow-ups attach", async () => {
  const v = await visitWith(report("Refused meds and threw the cup."));
  const r = await inc.syncIncidentForVisit(w.db, { userId: w.a.adminUserId }, v.id);
  const view = await inc.loadIncidentForVisit(w.db, v.id);
  let last;
  for (const n of view!.notices.filter((x) => !x.loggedAt)) last = await inc.logNotice(w.db, { userId: w.a.adminUserId }, { noticeId: n.id, method: "Online report" });
  assert.ok(last?.ok);
  assert.equal(last.status, "all_logged");
  const f = await inc.addFollowUp(w.db, { userId: w.a.adminUserId }, r!.id, "Guardian visited the next morning.");
  assert.ok(f.ok);
  const after = await inc.loadIncidentForVisit(w.db, v.id);
  assert.equal(after!.followUps.length, 1);
});

test("only office roles may log notices", () => {
  assert.equal(canLogNotices(resolveAbilities("dsp", [])), false);
  assert.equal(canLogNotices(resolveAbilities("supervisor", [])), true);
  assert.equal(canLogNotices(resolveAbilities("admin", [])), true);
});

test("one agency never sees another's incidents", async () => {
  const v = await visitWith(report("Fell from bed."));
  const r = await inc.syncIncidentForVisit(w.db, { userId: w.a.adminUserId }, v.id);
  const b = w.dbFor(w.b);
  assert.equal((await b.select().from(schema.incidentReports).where(eq(schema.incidentReports.id, r!.id))).length, 0);
  assert.equal((await b.select().from(schema.incidentNotices).where(eq(schema.incidentNotices.incidentId, r!.id))).length, 0);
  assert.equal(await inc.loadIncidentForVisit(b, v.id), null);
  const mine = await b.select().from(schema.incidentReports);
  assert.ok(mine.every((x) => x.organizationId === w.b.orgId));
});

test("the margin and the packet print no statute numbers", () => {
  const root = path.resolve(__dirname, "../../..");
  for (const f of ["src/app/(app)/visits/record/statutory-margin.tsx", "src/app/(app)/visits/[id]/incident.pdf/route.ts", "src/app/(app)/visits/[id]/incident.pdf/incident-pdf.tsx", "src/lib/incidents.ts"]) {
    const text = readFileSync(path.join(root, f), "utf8");
    assert.ok(!/245D/.test(text), `${f} mentions 245D`);
    assert.ok(!text.includes("§"), `${f} has a section sign`);
    assert.ok(!/\bsubd\./i.test(text), `${f} cites a subdivision`);
  }
});
