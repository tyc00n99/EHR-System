/**
 * Migration 0062 against data shaped like production: a locked (billed) visit, a note version and
 * an addendum, all guarded by the insert-only and signed-note triggers from 0041. The first
 * production deploy of 0062 failed on exactly this ("note_versions rows are insert-only").
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

const FOLDER = `${process.cwd()}/drizzle`;

function foldersUpTo(lastIdx: number): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "evvora-mig-"));
  fs.cpSync(FOLDER, dir, { recursive: true });
  const journalPath = path.join(dir, "meta/_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as { entries: { idx: number }[] };
  journal.entries = journal.entries.filter((e) => e.idx <= lastIdx);
  fs.writeFileSync(journalPath, JSON.stringify(journal));
  return dir;
}

test("0062 backfills guarded rows (locked visits, note versions, addenda) and keeps the guards", async () => {
  const client = new PGlite();
  await client.waitReady;
  const before = foldersUpTo(61);
  try {
    await migrate(drizzle(client) as never, { migrationsFolder: before });

    const org = randomUUID();
    const visit = randomUUID();
    await client.query(`insert into organizations (id, name, tax_id) values ($1, 'Sample Agency', '000000000')`, [org]);
    // Foreign keys and the guards are off only while the fixture rows go in.
    await client.exec(`set session_replication_role = replica`);
    await client.query(
      `insert into visits (id, person_id, staff_id, service_agreement_id, provider_tax_id, pmi, service_code,
         rendering_id_type, rendering_id, place_of_service, clock_in_at, created_by, updated_by, locked_at)
       values ($1, $2, $2, $2, '000000000', '00000000', 'S5135', 'umpi', 'A000000000', '12', now(), $2, $2, now())`,
      [visit, randomUUID()],
    );
    await client.query(
      `insert into note_versions (visit_id, version_no, reason, snapshot, hash) values ($1, 1, 'signed', '{}', 'h')`,
      [visit],
    );
    await client.query(`insert into note_addenda (visit_id, body, author_id) values ($1, 'Late entry.', $2)`, [visit, randomUUID()]);
    await client.exec(`set session_replication_role = origin`);

    await migrate(drizzle(client) as never, { migrationsFolder: FOLDER });

    for (const table of ["visits", "note_versions", "note_addenda"]) {
      const r = await client.query<{ organization_id: string }>(`select organization_id from ${table}`);
      assert.equal(r.rows.length, 1, table);
      assert.equal(r.rows[0].organization_id, org, `${table} is stamped with the agency`);
    }

    // The guards are back on after the backfill.
    await assert.rejects(client.query(`update note_versions set reason = 'changed'`), /insert-only/);
    await assert.rejects(client.query(`update note_addenda set body = 'changed'`), /insert-only/);
    await assert.rejects(client.query(`update visits set pmi = '11111111' where id = $1`, [visit]), /locked/);
  } finally {
    fs.rmSync(before, { recursive: true, force: true });
    await client.close();
  }
});
