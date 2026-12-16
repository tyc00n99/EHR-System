/**
 * The Audit Readiness Matrix (Dec 16, 2026): the five pillars, overdue-first sorting, the readiness
 * figure, the zero-PHI upload request, who may write and Audit mode, the renewal + Undo roundtrip,
 * and the page's copy (no licence section numbers, no retired ink).
 */
import { createWorld, type World } from "./harness";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import { DEFAULTS } from "@/lib/abilities";
import {
  auditModeRefusal, bucketCounts, buildPillars, canWriteCompliance, inBucket, readiness, rowState, sidebarBadge, sortRows, uploadRequestText, type MatrixItem,
} from "@/lib/compliance-matrix";
import { assertZeroPhiEmail } from "@/lib/zero-phi-email";

const item = (key: string, status: MatrixItem["status"], days: number | null = null): MatrixItem => ({ key, label: key, status, due: null, days });
const row = (name: string, items: MatrixItem[], ok = 13, total = 13) => ({ name, pillars: buildPillars(items), fraction: { ok, total } });
const ALL_OK = ["background_study", "background_study_results", "application", "annual_training", "orientation"].map((k) => item(k, "ok"));

test("items fold into the five pillars in a fixed order, the worst item deciding each", () => {
  const p = buildPillars([...ALL_OK, item("maltreatment_reporting", "overdue", -13), item("cpr", "due_soon", 6), item("first_supervised_contact", "missing")]);
  assert.deepEqual(p.map((x) => x.key), ["background", "training", "cpr", "med", "orientation"]);
  const by = Object.fromEntries(p.map((x) => [x.key, x]));
  assert.equal(by.background.state, "ok");
  assert.equal(by.training.state, "late");
  assert.equal(by.training.chip, "13d late");
  assert.equal(by.cpr.state, "due");
  assert.equal(by.cpr.chip, "Due 6d");
  assert.equal(by.med.state, "none", "an unrecorded med certificate is not a failure");
  assert.equal(by.orientation.chip, "Missing");
  assert.equal(buildPillars([item("annual_training", "undocumented")])[1].chip, "No PDF");
});

test("rows sort overdue, then due soon, then all current, most urgent first", () => {
  const rows = [
    row("Ada", ALL_OK),
    row("Bo", [...ALL_OK, item("cpr", "due_soon", 20)]),
    row("Cy", [...ALL_OK, item("annual_training", "overdue", -3)]),
    row("Di", [...ALL_OK, item("cpr", "due_soon", 4)]),
    row("Ed", [...ALL_OK, item("annual_training", "overdue", -40)]),
  ];
  assert.deepEqual(sortRows(rows).map((r) => r.name), ["Ed", "Cy", "Di", "Bo", "Ada"]);
  assert.deepEqual(sortRows(rows).map((r) => rowState(r.pillars)), ["overdue", "overdue", "due", "due", "ok"]);
});

test("horizon buckets and readiness count the same rows the matrix shows", () => {
  const rows = [row("A", ALL_OK, 13, 13), row("B", [...ALL_OK, item("cpr", "due_soon", 9)], 13, 13), row("C", [...ALL_OK, item("cpr", "due_soon", 25)], 13, 13), row("D", [...ALL_OK, item("evaluation", "overdue", -1)], 12, 13)];
  assert.deepEqual(bucketCounts(rows), { all: 4, overdue: 1, next14: 1, current: 1 });
  assert.equal(inBucket(rows[2], "next14"), false, "due in 25 days is not in the next 14");
  const r = readiness(rows);
  assert.equal(r.label, "98.0%");
  assert.equal(readiness([{ fraction: { ok: 51, total: 52 } }]).label, "98.0%", "floored, never rounded up");
  assert.equal(readiness([{ fraction: { ok: 52, total: 53 } }]).label, "98.1%");
});

test("the sidebar badge reads late, then due, then all current", () => {
  assert.deepEqual(sidebarBadge(3, 5), { tone: "danger", text: "3 late" });
  assert.deepEqual(sidebarBadge(0, 2), { tone: "warn", text: "2 due" });
  assert.deepEqual(sidebarBadge(0, 0), { tone: "ok", text: "All current" });
});

test("the upload request names only the agency and where to sign in, and passes the zero-PHI guard", () => {
  const body = uploadRequestText("Sonder Homecare", "https://evvorahealth.com/");
  assert.equal(body, "Sonder Homecare: please upload a document to your EVVora account. Sign in at https://evvorahealth.com/me?upload=1");
  assert.doesNotThrow(() => assertZeroPhiEmail("", body, null, { clientNames: ["Kevin Nguyen", "Harold Lindqvist"] }));
  assert.ok(!/cpr|training|certificate|background|medication|pmi/i.test(body.replace(/https?:\S+/, "")));
  assert.equal(uploadRequestText("  ", "https://x.test"), "Your agency: please upload a document to your EVVora account. Sign in at https://x.test/me?upload=1");
});

test("only logins with both review and team access may write, and Audit mode refuses every write", () => {
  assert.equal(canWriteCompliance(DEFAULTS.admin), true);
  assert.equal(canWriteCompliance(DEFAULTS.dsp), false);
  assert.equal(canWriteCompliance(["review"]), false, "review alone cannot change a staff file");
  assert.equal(canWriteCompliance(["view_team"]), false);
  const fd = new FormData();
  fd.set("auditMode", "1");
  assert.match(auditModeRefusal(fd) ?? "", /read-only/);
  fd.set("auditMode", "0");
  assert.equal(auditModeRefusal(fd), null);
});

let w: World;
let rec: typeof import("@/lib/credential-record");
before(async () => {
  w = await createWorld();
  rec = await import("@/lib/credential-record");
});

test("a renewal recorded from the inspector, then undone, leaves the file as it was", async () => {
  const staffId = w.a.staffId;
  // A file the caregiver sent in from My Hub, not yet attached to anything.
  const [upload] = await w.db.insert(schema.staffDocuments).values({ staffId, category: "training_certificate", title: "CPR card (sent from My Hub)", fileName: "cpr.pdf", filePath: `staff/${staffId}/cpr.pdf`, mimeType: "application/pdf", sizeBytes: 10, uploadedBy: w.a.staffUserId }).returning();
  const fd = new FormData();
  fd.set("type", "cpr"); fd.set("title", "CPR"); fd.set("completedOn", "2026-12-10"); fd.set("expiresOn", "2028-12-10");
  fd.set("existingDocId", upload.id);
  const res = await rec.recordCredential(w.a.adminUserId, staffId, fd, w.db);
  assert.ok(res.ok, JSON.stringify(res));
  if (!res.ok) return;
  assert.equal(res.linkedDocId, upload.id);
  const [linked] = await w.db.select().from(schema.staffDocuments).where(eq(schema.staffDocuments.id, upload.id));
  assert.equal(linked.credentialId, res.credentialId);

  const undone = await rec.undoCredential(w.a.adminUserId, { credentialId: res.credentialId, linkedDocId: res.linkedDocId, staffId }, w.db);
  assert.deepEqual(undone, { ok: true });
  assert.equal((await w.db.select().from(schema.staffCredentials).where(eq(schema.staffCredentials.id, res.credentialId))).length, 0);
  const [after] = await w.db.select().from(schema.staffDocuments).where(eq(schema.staffDocuments.id, upload.id));
  assert.equal(after.credentialId, null, "the caregiver's own upload stays, unattached");
  const trail = await w.db.select().from(schema.auditLog).where(eq(schema.auditLog.recordId, res.credentialId));
  assert.deepEqual(trail.map((t) => t.action).sort(), ["delete", "insert"]);
  // Undo twice is refused rather than touching anything else.
  assert.equal((await rec.undoCredential(w.a.adminUserId, { credentialId: res.credentialId, linkedDocId: null, staffId }, w.db)).ok, false);
});

test("a renewal needs its paper, and another person's file cannot be borrowed", async () => {
  const fd = new FormData();
  fd.set("type", "annual_training"); fd.set("title", "Annual training"); fd.set("completedOn", "2026-12-10"); fd.set("instructor", "Pat Trainer");
  const none = await rec.recordCredential(w.a.adminUserId, w.a.staffId, fd, w.db);
  assert.equal(none.ok, false);
  const [theirs] = await w.db.insert(schema.staffDocuments).values({ staffId: w.a.secondStaffId, category: "training_certificate", title: "Theirs", fileName: "t.pdf", filePath: "staff/x/t.pdf", mimeType: "application/pdf", sizeBytes: 1, uploadedBy: w.a.adminUserId }).returning();
  fd.set("existingDocId", theirs.id);
  const borrowed = await rec.recordCredential(w.a.adminUserId, w.a.staffId, fd, w.db);
  assert.equal(borrowed.ok, false);
  if (!borrowed.ok) assert.match(borrowed.errors.file ?? "", /not available/);
});

test("the Compliance page carries no licence section numbers and no retired ink", () => {
  const dir = join(process.cwd(), "src/app/(app)/compliance");
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  for (const f of walk(dir)) {
    const s = readFileSync(f, "utf8");
    for (const bad of ["245D", "§", "#24573F", "transition: all", "transition-all", "ease-in ", "scale(0)", "✓", "✗"]) assert.ok(!s.includes(bad), `${f} contains ${bad}`);
  }
});
