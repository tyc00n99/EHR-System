import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createWorld } from "./harness";
import * as schema from "@/db/schema";
import { matchByPmi, normalizePmi, parseCsv, readRoster } from "@/lib/migration/roster";
import { checksFor, planActivation, summarize, weeklyDates, type MigrationClient } from "@/lib/migration/readiness";
import { activateReadyClients, attestOrientations, importRoster, loadMigrationClients } from "@/lib/migration/server";

// Invented sample data, no real people.
const CSV = [
  "Client Name,PMI,DOB,Waiver,County,SA Number,Service Code,Modifiers,Authorized Units,Units Remaining,Rate,Start Date,End Date,Caregiver,Day,Start Time,End Time",
  "\"Lindstrom, Maya\",1234567,03/04/1975,CADI,Hennepin,SA-900,H2014,UC U3,1000,640,6.85,01/01/2026,12/31/2026,Care GiverA,Mon,9:00 AM,1:00 PM",
  "\"Lindstrom, Maya\",01234567,03/04/1975,CADI,Hennepin,SA-900,H2014,UC U3,1000,640,6.85,01/01/2026,12/31/2026,Care GiverA,Thu,9:00 AM,1:00 PM",
  "Ezra Pell,22334455,1988-11-02,DD,Ramsey,,,,,,,,,Care GiverA,Tue,10:00,14:00",
  "Nobody Here,,1990-01-01,BI,Anoka,,,,,,,,,,,,",
].join("\n");

test("a PMI exported without its leading zero is the same client", () => {
  assert.equal(normalizePmi("1234567"), "01234567");
  assert.equal(normalizePmi(" 01234567 "), "01234567");
  assert.equal(normalizePmi("123"), null);
  const read = readRoster(parseCsv(CSV));
  assert.equal(read.clients.length, 2, "the two rows for Maya are one client; the row with no PMI is skipped");
  assert.ok(read.problems.some((p) => /no 8-digit PMI/.test(p)));
  const maya = read.clients.find((c) => c.pmi === "01234567")!;
  assert.equal(maya.firstName, "Maya");
  assert.equal(maya.lastName, "Lindstrom");
  assert.equal(maya.shifts.length, 2);
  assert.equal(matchByPmi("1234567", read.clients)?.lastName, "Lindstrom", "a letter's PMI finds its client");
  assert.equal(matchByPmi("99999999", read.clients), null);
});

test("the remaining unit balance carries over as units already used", () => {
  const maya = readRoster(parseCsv(CSV)).clients.find((c) => c.pmi === "01234567")!;
  assert.equal(maya.agreements.length, 1, "the same agreement line on two rows is one authorization");
  assert.deepEqual(
    { units: maya.agreements[0].authorizedUnits, used: maya.agreements[0].priorUnitsUsed, mods: maya.agreements[0].modifiers },
    { units: 1000, used: 360, mods: ["UC", "U3"] },
  );
});

const base: MigrationClient = {
  id: "a", firstName: "A", lastName: "A", pmi: "00000001", status: "intake", waiver: "CADI", county: "Hennepin", city: null, phone: null,
  canText: false, activeAgreements: 1, assignments: [{ id: "x", staffId: "s", staffName: "S", oriented: true }], hasCode: true, hasPlan: true, pendingShifts: 2, importSource: "caretap",
};

test("only complete intake clients are planned for activation", () => {
  const clients: MigrationClient[] = [
    base,
    { ...base, id: "b", activeAgreements: 0 },
    { ...base, id: "c", assignments: [] },
    { ...base, id: "d", assignments: [{ id: "y", staffId: "s", staffName: "S", oriented: false }] },
    { ...base, id: "e", status: "active" },
  ];
  assert.deepEqual(planActivation(clients), ["a"]);
  assert.equal(checksFor(clients[2]).orientation, false, "no caregiver is not oriented");
  const s = summarize(clients);
  assert.equal(s.ready, 2);
  assert.equal(s.needsAction.length, 3);
  assert.equal(s.shiftsToStage, 2);
  assert.equal(s.pct, 40);
});

test("weekly dates start on the first matching weekday", () => {
  // 2026-12-14 is a Monday.
  assert.deepEqual(weeklyDates("2026-12-14", 4, 2), ["2026-12-17", "2026-12-24"]);
  assert.deepEqual(weeklyDates("2026-12-14", 1, 1), ["2026-12-14"]);
});

test("safe partial cutover: the ready client goes live with its visits, the one missing an authorization stays in intake", async () => {
  const w = await createWorld();
  const actor = { userId: w.a.adminUserId };
  const read = readRoster(parseCsv(CSV));
  const r = await importRoster(w.db, actor, { source: "caretap", clients: read.clients, today: "2026-12-12", now: new Date("2026-12-12T15:00:00Z") });
  assert.equal(r.created, 2);
  assert.equal(r.agreements, 1);
  assert.equal(r.shifts, 3);

  // Importing again changes nothing.
  const again = await importRoster(w.db, actor, { source: "caretap", clients: read.clients, today: "2026-12-12", now: new Date() });
  assert.deepEqual([again.created, again.matched, again.agreements, again.shifts], [0, 2, 0, 0]);

  let clients = await loadMigrationClients(w.db, { today: "2026-12-12", texting: false });
  assert.equal(clients.length, 2);
  assert.ok(clients.every((c) => c.status === "intake"));
  const [ag] = await w.db.select().from(schema.serviceAgreements).where(eq(schema.serviceAgreements.agreementNumber, "SA-900"));
  assert.equal(ag.priorUnitsUsed, 360);

  // Finish Maya: orientation, code, support plan. Ezra gets everything except an authorization.
  await attestOrientations(w.db, actor, clients.flatMap((c) => c.assignments.map((a) => a.id)), "2026-12-12");
  for (const c of clients) {
    await w.db.update(schema.people).set({ signatureCodeHash: "hash" }).where(eq(schema.people.id, c.id));
    await w.db.insert(schema.clientDocuments).values({ personId: c.id, category: "support_plan", title: "Support plan", fileName: "plan.pdf", filePath: `clients/${c.id}/plan.pdf`, mimeType: "application/pdf", sizeBytes: 10, uploadedBy: w.a.adminUserId });
  }
  clients = await loadMigrationClients(w.db, { today: "2026-12-12", texting: false });
  const maya = clients.find((c) => c.pmi === "01234567")!;
  const ezra = clients.find((c) => c.pmi === "22334455")!;
  assert.ok(checksFor(maya).plan, "a support plan filed under the legacy category counts");
  assert.deepEqual(planActivation(clients), [maya.id]);

  const out = await activateReadyClients(w.db, actor, { today: "2026-12-12", startOn: "2026-12-14", weeks: 2 });
  assert.deepEqual(out.activated, [maya.id]);
  assert.equal(out.shifts, 4, "Monday and Thursday for two weeks");

  const [mayaRow] = await w.db.select().from(schema.people).where(eq(schema.people.id, maya.id));
  const [ezraRow] = await w.db.select().from(schema.people).where(eq(schema.people.id, ezra.id));
  assert.equal(mayaRow.status, "active");
  assert.equal(mayaRow.serviceStartDate, "2026-12-14");
  assert.equal(ezraRow.status, "intake", "no authorization, so Ezra stays in intake");
  const ezraShifts = await w.db.select().from(schema.shifts).where(eq(schema.shifts.personId, ezra.id));
  assert.equal(ezraShifts.length, 0, "nothing is scheduled for a client still in intake");

  // Running it again neither re-activates nor double-books.
  const twice = await activateReadyClients(w.db, actor, { today: "2026-12-12", startOn: "2026-12-14", weeks: 2 });
  assert.deepEqual([twice.activated.length, twice.shifts], [0, 0]);

  const log = await w.db.select().from(schema.auditLog).where(eq(schema.auditLog.recordId, maya.id));
  assert.ok(log.length >= 2, "creating and activating the client are both in the audit log");
});
