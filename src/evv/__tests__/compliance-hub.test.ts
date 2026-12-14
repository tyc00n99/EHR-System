import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientDocument, DocumentType, StaffCredential, StaffDocument } from "../../db/schema";
import { buildDocumentChecklist } from "../../lib/client-documents";
import { cellMatches, cellText, clientCell, cprCell, daysUntil, docsFraction, fileFraction, hubCounts, packetCsv, personnelCell } from "../../lib/compliance-hub";
import { buildPersonnelFile } from "../../lib/personnel-file";

const TODAY = "2026-12-14";
const at = new Date("2026-01-01T12:00:00Z");
let n = 0;
const cred = (p: Partial<StaffCredential>): StaffCredential => ({
  id: `c${++n}`, organizationId: "o", staffId: "s1", type: "application", completedOn: "2026-01-05", expiresOn: null, hours: null, instructor: null,
  renewMonths: null, note: null, createdAt: at, updatedAt: at, ...p,
} as StaffCredential);
const doc = (credentialId: string, title = "file", fileName = "file.pdf"): StaffDocument => ({ id: `d${++n}`, staffId: "s1", credentialId, title, fileName, createdAt: at } as StaffDocument);

test("days until a due date are signed whole days", () => {
  assert.equal(daysUntil("2026-12-24", TODAY), 10);
  assert.equal(daysUntil("2026-12-10", TODAY), -4);
  assert.equal(daysUntil(null, TODAY), null);
});

test("every cell reads as an icon plus a short word, never colour alone", () => {
  assert.equal(cellText({ status: "ok", days: null }), "OK");
  assert.equal(cellText({ status: "due_soon", days: 24 }), "Due 24d");
  assert.equal(cellText({ status: "overdue", days: -4 }), "4d late");
  assert.equal(cellText({ status: "missing", days: null }), "Miss");
  assert.equal(cellText({ status: "undocumented", days: null }), "No PDF");
  assert.equal(cellText({ status: "pending", days: null }), "Wait");
  for (const t of ["OK", "Due 24d", "4d late", "Miss", "No PDF", "Wait"]) assert.ok(!/[·|]/.test(t));
});

test("a recorded item without its paper is undocumented, and the hub counts it as No PDF", () => {
  const malt = cred({ type: "maltreatment_reporting", completedOn: "2026-06-01" });
  const bg = cred({ type: "background_study", completedOn: "2026-01-02" });
  const items = buildPersonnelFile("2026-01-01", [malt, bg], [doc(bg.id)], TODAY);
  const m = items.find((i) => i.key === "maltreatment_reporting")!;
  assert.equal(personnelCell(m, TODAY).status, "undocumented");
  const results = personnelCell(items.find((i) => i.key === "background_study_results")!, TODAY);
  assert.equal(results.status, "pending", "submitted but no determination waits");
  const counts = hubCounts([{ items }], [], 2);
  assert.ok(counts.netstudy.noPdf >= 1);
  assert.equal(counts.netstudy.wait, 1);
  assert.equal(counts.flags.open, 2);
  const f = fileFraction(items);
  assert.equal(f.total, 13);
  assert.ok(f.ok < 13);
});

test("filters pick the cells they name", () => {
  assert.ok(cellMatches({ status: "overdue" }, "late"));
  assert.ok(cellMatches({ status: "missing" }, "late"));
  assert.ok(!cellMatches({ status: "undocumented" }, "late"));
  assert.ok(cellMatches({ status: "undocumented" }, "undocumented"));
  assert.ok(cellMatches({ status: "due_soon" }, "due30"));
  assert.ok(cellMatches({ status: "ok" }, "all"));
});

test("CPR comes from a cpr row or an 'other' row titled CPR, and never reads red when absent", () => {
  assert.equal(cprCell([], [], TODAY).status, "none");
  const other = cred({ type: "other", completedOn: "2025-01-01", expiresOn: "2026-12-26" });
  assert.equal(cprCell([other], [doc(other.id, "CPR / First Aid (Heartsaver)")], TODAY).status, "due_soon");
  assert.equal(cprCell([other], [doc(other.id, "CPR / First Aid (Heartsaver)")], TODAY).days, 12);
  assert.equal(cprCell([other], [doc(other.id, "Auto insurance card")], TODAY).status, "none", "an unrelated other row is not CPR");
  const cpr = cred({ type: "cpr", completedOn: "2025-01-01", expiresOn: "2026-12-01" });
  assert.equal(cprCell([cpr], [], TODAY).status, "undocumented");
  assert.equal(cprCell([cpr], [doc(cpr.id)], TODAY).status, "overdue");
});

test("client cells and readiness follow the document checklist", () => {
  const types = [
    { id: "t1", key: "support_plan", label: "Support plan", required: true, active: true, renewMonths: 12, sortOrder: 1 },
    { id: "t2", key: "iapp", label: "IAPP", required: true, active: true, renewMonths: 12, sortOrder: 2 },
    { id: "t3", key: "rights", label: "Rights notice", required: true, active: true, renewMonths: null, sortOrder: 3 },
  ] as DocumentType[];
  const docs = [
    { id: "x1", personId: "p", documentTypeId: "t1", category: "other", effectiveOn: "2025-12-01", fileName: "cssp.pdf", createdAt: at },
    { id: "x2", personId: "p", documentTypeId: "t2", category: "other", effectiveOn: "2026-01-01", fileName: "iapp.pdf", createdAt: at },
  ] as ClientDocument[];
  const checklist = buildDocumentChecklist(docs, types, TODAY);
  const cells = checklist.map((i) => clientCell(i, TODAY));
  assert.deepEqual(cells.map((c) => c.status), ["overdue", "due_soon", "missing"]);
  assert.equal(cells[0].pdf, "cssp.pdf");
  assert.deepEqual(docsFraction(checklist), { ok: 1, total: 3 });
  const counts = hubCounts([], [{ checklist }], 0);
  assert.deepEqual(counts.clients, { overdue: 1, missing: 1, soon: 1 });
  assert.deepEqual(counts.readiness, { ok: 1, total: 3, pct: 33 });
  assert.equal(hubCounts([], [], 0).readiness.pct, 100);
});

test("the packet CSV quotes what needs quoting", () => {
  const csv = packetCsv([{ section: "Staff", name: "Okafor, Amara", id: "", item: "Annual training", status: "Overdue", due: "2026-12-10", detail: 'Said "late"', file: "" }]);
  assert.match(csv, /^Section,Name,Identifier,Item,Status,Due,Detail,File\r\n/);
  assert.match(csv, /"Okafor, Amara"/);
  assert.match(csv, /"Said ""late"""/);
});

test("3A-1 tiers: red beats amber beats green, meters sort good to bad", async () => {
  const { staffTier, meterTicks, exceptions, exceptionLabel } = await import("../../lib/compliance-hub");
  const c = (status: string, days: number | null = null, label = "Item") => ({ status, days, label }) as never;
  assert.equal(staffTier([c("ok"), c("ok")]), "green");
  assert.equal(staffTier([c("ok"), c("due_soon")]), "amber");
  assert.equal(staffTier([c("pending"), c("undocumented")]), "red");
  assert.deepEqual(meterTicks([c("overdue"), c("ok"), c("due_soon")]), ["ok", "due", "late"]);
  const ex = exceptions([c("due_soon", 20), c("overdue", -4), c("ok"), c("missing")]) as { status: string }[];
  assert.deepEqual(ex.map((e) => e.status), ["overdue", "missing", "due_soon"]);
  assert.equal(exceptionLabel(c("overdue", -4, "CPR")), "CPR, 4d late");
  assert.equal(exceptionLabel(c("due_soon", 12, "Annual training")), "Annual training, due 12d");
});
