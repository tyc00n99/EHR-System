/**
 * The DHS audit packet's assembler (Dec 14, 2026): valid PDF out, Bates numbers running across
 * merged parts, images on their own page, and a bad attachment replaced by a page naming it.
 * pdf-lib only: the React pages are exercised by the route.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PDFDocument, PDFRawStream, decodePDFRawStream, PDFArray, PDFRef, type PDFPage } from "pdf-lib";
import { assemblePacket, batesLabel, footerText, isPdf } from "../../lib/audit-packet-assemble";
import { credentialSnapshot } from "../../lib/audit-packet-facts";
import { auditPacketDocName } from "../../lib/pdf-names";
import { sanitizePhiMeta } from "../../lib/phi-audit";

async function pdfOf(pages: number): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  for (let i = 0; i < pages; i++) d.addPage([612, 792]);
  return d.save();
}
// A 1x1 PNG.
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));

/** The text drawn on a page, read back out of its content streams (Helvetica text is hex-encoded). */
function pageText(doc: PDFDocument, page: PDFPage): string {
  const contents = page.node.Contents();
  const refs = contents instanceof PDFArray ? contents.asArray() : [contents];
  let out = "";
  for (const r of refs) {
    const obj = r instanceof PDFRef ? doc.context.lookup(r) : r;
    if (!(obj instanceof PDFRawStream)) continue;
    const raw = Buffer.from(decodePDFRawStream(obj).decode()).toString("latin1");
    for (const m of raw.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) out += Buffer.from(m[1], "hex").toString("latin1") + "\n";
    for (const m of raw.matchAll(/\(((?:[^()\\]|\\.)*)\)\s*Tj/g)) out += m[1] + "\n";
  }
  return out;
}

test("merged parts come out as one valid PDF with a Bates number on every page", async () => {
  const p = await assemblePacket([
    { kind: "pdf", section: "1", label: "Cover", bytes: await pdfOf(1) },
    { kind: "pdf", section: "3", label: "Notes", bytes: await pdfOf(3) },
    { kind: "image", section: "4", label: "Scanned agreement", bytes: PNG, contentType: "image/png" },
    { kind: "pdf", section: "5", label: "Credentials", bytes: await pdfOf(2) },
  ], { title: "DHS audit packet - Test Client - Sep 1 to Sep 30, 2026", author: "Agency", now: new Date("2026-10-01T12:00:00Z") });
  assert.ok(isPdf(p.bytes));
  assert.equal(p.pageCount, 7);
  assert.equal(p.firstBates, "EVV-0001"); assert.equal(p.lastBates, "EVV-0007");
  assert.match(p.sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(p.sections.map((s) => [s.section, s.firstPage, s.pages]), [["1", 1, 1], ["3", 2, 3], ["4", 5, 1], ["5", 6, 2]]);
  const doc = await PDFDocument.load(p.bytes);
  assert.equal(doc.getPageCount(), 7);
  doc.getPages().forEach((pg, i) => assert.ok(pageText(doc, pg).includes(footerText(i + 1, 7, "EVV")), `page ${i + 1} stamped`));
  assert.equal(footerText(3, 7, "EVV"), "Page 3 of 7, Bates EVV-0003");
  assert.ok(!footerText(1, 1, "EVV").includes("·"), "no middot");
});

test("a damaged, non-PDF or missing attachment becomes one page that names it, and the export still finishes", async () => {
  const p = await assemblePacket([
    { kind: "pdf", section: "2", label: "Table", bytes: await pdfOf(1) },
    { kind: "pdf", section: "4", label: "Service agreement 230180457", bytes: Uint8Array.from(Buffer.from("%PDF-1.7\nthis is not really a pdf")) },
    { kind: "pdf", section: "4", label: "Support plan.docx", bytes: Uint8Array.from(Buffer.from("PK\u0003\u0004 word file")) },
    { kind: "missing", section: "4", label: "Service agreement 99", reason: "No signed agreement document is on file for this authorization." },
    { kind: "image", section: "4", label: "Broken photo", bytes: Uint8Array.from([1, 2, 3]), contentType: "image/jpeg" },
  ], { title: "t", author: "a" });
  assert.equal(p.pageCount, 5);
  assert.deepEqual(p.sections.map((s) => s.fallback), [false, true, true, true, true]);
  const doc = await PDFDocument.load(p.bytes);
  assert.ok(pageText(doc, doc.getPage(1)).includes("File: Service agreement 230180457"));
  assert.ok(pageText(doc, doc.getPage(2)).includes("The stored file is not a PDF."));
  assert.ok(pageText(doc, doc.getPage(4)).includes(footerText(5, 5, "EVV")));
});

test("an empty packet still prints a page rather than an invalid file", async () => {
  const p = await assemblePacket([], { title: "t", author: "a" });
  assert.equal(p.pageCount, 1);
  assert.ok(isPdf(p.bytes));
  assert.equal(batesLabel("EVV", 12), "EVV-0012");
});

test("credentials are read on the dates of service, medication only where a shift covered doses", () => {
  const lines = credentialSnapshot({
    dates: ["2026-09-02", "2026-09-20"], medDates: ["2026-09-20"], hireDate: "2025-01-01", clientOrientedOn: "2026-09-10",
    credentials: [
      { type: "background_study_results", completedOn: "2025-01-05", expiresOn: null },
      { type: "orientation", completedOn: "2025-01-06", expiresOn: null },
      { type: "annual_training", completedOn: "2025-09-10", expiresOn: null },
      { type: "medication_admin", completedOn: "2026-03-01", expiresOn: "2027-03-01" },
    ],
  });
  const by = Object.fromEntries(lines.map((l) => [l.label, l]));
  assert.equal(by["NetStudy 2.0 clearance"].status, "ok");
  assert.equal(by["Medication administration"].status, "ok");
  assert.equal(by["Medication administration"].detail, "Valid on the date of service");
  // Training lapsed 2026-09-10, so the 20th is a gap; orientation to the client came after the 2nd.
  assert.equal(by["Annual training"].status, "gap");
  assert.equal(by["Annual training"].detail, "Not valid on 1 of 2 dates of service, first 2026-09-20");
  assert.equal(by["Orientation to this client"].detail, "Not valid on 1 of 2 dates of service, first 2026-09-02");
  const none = credentialSnapshot({ dates: ["2026-09-02"], medDates: [], hireDate: "2026-01-01", clientOrientedOn: null, credentials: [] });
  assert.equal(none.find((l) => l.label === "Medication administration")?.status, "not_needed");
  for (const l of [...lines, ...none]) assert.ok(!l.detail.includes("·"));
});

test("the export's audit entry keeps the file's digest and manifest, and the file name is plain words", () => {
  const sha = "a".repeat(40) + "0123456789012345678901ab";
  const meta = sanitizePhiMeta({ sha256: sha, manifest: "0123456789ABCDEF", from: "2026-09-01", visits: 14, client: "Harold Lindqvist" });
  assert.equal(meta.sha256, sha); assert.equal(meta.manifest, "0123456789ABCDEF"); assert.equal(meta.visits, 14);
  assert.equal(meta.client, undefined, "a name never reaches the log");
  assert.equal(sanitizePhiMeta({ pmi: "12345678" }).pmi, undefined);
  assert.equal(auditPacketDocName({ client: "Harold Lindqvist", from: "2026-09-01", to: "2026-09-30" }), "DHS audit packet - Harold Lindqvist - Sep 1 to Sep 30, 2026");
});
