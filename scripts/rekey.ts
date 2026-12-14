/**
 * Re-encrypts every field-encrypted value under the current DATA_ENCRYPTION_KEY after a rotation
 * (docs/hipaa-dr-runbook.md, "Rotate DATA_ENCRYPTION_KEY").
 *
 *   DATA_ENCRYPTION_KEY=<new> DATA_ENCRYPTION_KEY_PREVIOUS=<old> npm run db:rekey            dry run: counts only
 *   DATA_ENCRYPTION_KEY=<new> DATA_ENCRYPTION_KEY_PREVIOUS=<old> npm run db:rekey -- --apply  writes
 *
 * Runs against DATABASE_URL (or local PGlite) as the system, across every agency. Re-runnable:
 * values already under the new key are skipped. Prints counts per column, never a value. A value
 * neither key opens is counted as unreadable and left untouched; investigate those before removing
 * the previous key.
 *
 * The plaintext never changes, so rows are updated directly rather than through `audited()`:
 * audit snapshots would otherwise copy ciphertext under the old key into the audit log.
 */
import Module from "node:module";

const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (request: unknown, ...rest: unknown[]) {
  if (request === "server-only") return {};
  return load.call(this, request, ...rest);
};

/** Every encrypted column. Add a column here when `encryptField` starts writing a new one. */
const COLUMNS: { table: string; column: string }[] = [
  { table: "staff", column: "ssn_encrypted" },
  { table: "people", column: "signature_code_encrypted" },
  { table: "users", column: "totp_secret_encrypted" },
  { table: "auth_challenges", column: "pending_secret_encrypted" },
  { table: "payroll_connections", column: "access_token_encrypted" },
  { table: "payroll_connections", column: "refresh_token_encrypted" },
  { table: "evv_events", column: "location_encrypted" },
];

async function main() {
  const apply = process.argv.includes("--apply");
  const { getDb, runAsSystem } = await import("../src/db");
  const { rekeyField } = await import("../src/lib/crypto");
  const { sql } = await import("drizzle-orm");
  const db = await getDb();
  const totals: Record<string, { checked: number; rekeyed: number; unreadable: number }> = {};
  await runAsSystem(async () => {
    for (const { table, column } of COLUMNS) {
      const t = sql.identifier(table), c = sql.identifier(column);
      const rows = (await db.execute(sql`select id, ${c} as v from ${t} where ${c} is not null`)) as unknown as { rows?: { id: string; v: string }[] } | { id: string; v: string }[];
      const list = Array.isArray(rows) ? rows : rows.rows ?? [];
      const tally = { checked: 0, rekeyed: 0, unreadable: 0 };
      for (const r of list) {
        tally.checked++;
        let next: string | null;
        try {
          next = rekeyField(r.v);
        } catch {
          tally.unreadable++;
          continue;
        }
        if (next === null) continue;
        tally.rekeyed++;
        // Compare-and-set, so a value rewritten by the app meanwhile is left alone.
        if (apply) await db.execute(sql`update ${t} set ${c} = ${next} where id = ${r.id} and ${c} = ${r.v}`);
      }
      totals[`${table}.${column}`] = tally;
    }
  });
  for (const [k, v] of Object.entries(totals)) console.log(`${k}: ${v.checked} checked, ${v.rekeyed} ${apply ? "re-encrypted" : "to re-encrypt"}, ${v.unreadable} unreadable`);
  const unreadable = Object.values(totals).reduce((n, v) => n + v.unreadable, 0);
  if (!apply) console.log("Dry run. Add --apply to write.");
  else if (unreadable === 0) console.log("Done. Run again to confirm 0 to re-encrypt, then remove DATA_ENCRYPTION_KEY_PREVIOUS.");
  else console.log("Some values open with neither key. Keep DATA_ENCRYPTION_KEY_PREVIOUS until they are explained.");
  process.exit(unreadable > 0 ? 2 : 0);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
