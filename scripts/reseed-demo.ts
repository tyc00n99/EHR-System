/**
 * Demo reseed for a hosted demo database. Only `npm run build:demo` runs it, never the production
 * build, and it does nothing unless ALLOW_DEMO_RESEED=1 and DEMO_RESEED are set and the deployment
 * is not production (src/lib/build-guards.ts). Each DEMO_RESEED value is
 * applied once: the audit log keeps a fingerprint of it, so later builds with the
 * same value leave the data alone. Delete the variable once the reseed has run.
 *
 * Keeps the organisation, the admin@example.com login (with its password), the
 * EVV configuration, payers, the pay schedule, roles, document types and the
 * audit log. Wipes every other table and every other login, then runs
 * `scripts/seed.ts` with SEED_REUSE=1.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { getDb, schema } from "../src/db/index";
import { demoReseedAllowed } from "../src/lib/build-guards";

if (existsSync(".env.local")) {
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const KEEP = new Set([
  "organizations", "users", "staff", "sessions", "audit_log",
  "role_abilities", "document_types", "cancellation_reasons", "pay_schedules",
  "payers", "billing_providers",
  "evv_provider_profiles", "evv_provider_identifiers", "evv_payers", "evv_policies", "evv_service_rules",
]);
const ADMIN = "admin@example.com";

type Row = Record<string, unknown>;
const rows = (r: unknown): Row[] => ((r as { rows?: Row[] }).rows ?? (r as Row[]));

async function main() {
  const allowed = demoReseedAllowed(process.env);
  if (!allowed.ok) { if (process.env.DEMO_RESEED || process.env.ALLOW_DEMO_RESEED) console.log(`[reseed-demo] skipped: ${allowed.reason}.`); return; }
  const token = process.env.DEMO_RESEED!.trim();
  const fingerprint = createHash("sha256").update(`demo-reseed:${token}`).digest("hex").slice(0, 16);
  const db = await getDb();

  const done = rows(await db.execute(sql`select id from audit_log where table_name = 'organizations' and after->>'demoReseedFingerprint' = ${fingerprint} limit 1`));
  if (done.length) { console.log("[reseed-demo] this DEMO_RESEED value was already applied; left alone."); return; }

  const [admin] = rows(await db.execute(sql`select id, staff_id from users where lower(email) = ${ADMIN} limit 1`));
  if (!admin) { console.error(`[reseed-demo] no ${ADMIN} login; nothing changed.`); return; }

  const tables = rows(await db.execute(sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`))
    .map((r) => String(r.table_name)).filter((t) => !KEEP.has(t));

  await db.transaction(async (tx) => {
    await tx.execute(sql.raw(`truncate table ${tables.map((t) => `"${t}"`).join(", ")}`));
    const goneUsers = sql`(select id from users where lower(email) <> ${ADMIN})`;
    const goneStaff = sql`(select id from staff where id is distinct from ${admin.staff_id})`;
    // Kept tables that point at a login or staff row about to go: clear the pointer.
    const fks = rows(await tx.execute(sql`
      select kcu.table_name, kcu.column_name, ccu.table_name as ref
      from information_schema.table_constraints tc
      join information_schema.key_column_usage kcu on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema
      join information_schema.constraint_column_usage ccu on ccu.constraint_name = tc.constraint_name and ccu.table_schema = tc.table_schema
      where tc.constraint_type = 'FOREIGN KEY' and tc.table_schema = 'public' and ccu.table_name in ('users', 'staff')`));
    for (const fk of fks) {
      const t = String(fk.table_name), c = String(fk.column_name);
      if (!KEEP.has(t) || t === "users" || t === "staff") continue;
      if (t === "sessions") { await tx.execute(sql`delete from sessions where user_id in ${goneUsers}`); continue; }
      await tx.execute(sql`update ${sql.identifier(t)} set ${sql.identifier(c)} = null where ${sql.identifier(c)} in ${fk.ref === "users" ? goneUsers : goneStaff}`);
    }
    await tx.execute(sql`delete from users where lower(email) <> ${ADMIN}`);
    await tx.execute(sql`delete from staff where id is distinct from ${admin.staff_id}`);
    // Recorded with the wipe: if the seed below fails, rerun with a new DEMO_RESEED value.
    await tx.insert(schema.auditLog).values({ actorUserId: null, action: "update", tableName: "organizations", recordId: null, after: { demoReseed: true, via: "build", demoReseedFingerprint: fingerprint } });
  });
  console.log(`[reseed-demo] wiped ${tables.length} tables and every login but ${ADMIN}.`);

  // Let go of the connection before the seed opens its own (PGlite allows one at a time).
  const client = (db as unknown as { $client?: { close?: () => Promise<void>; end?: () => Promise<void> } }).$client;
  await (client?.close?.() ?? client?.end?.());
  execFileSync("npx", ["tsx", "scripts/seed.ts"], { stdio: "inherit", env: { ...process.env, SEED_REUSE: "1" } });
  console.log("[reseed-demo] demo data loaded.");
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
