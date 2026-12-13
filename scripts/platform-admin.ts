/**
 * Grant or remove EVVora platform-admin rights (the founder console at /admin/agencies).
 *
 *   npm run db:platform-admin -- you@evvorahealth.com          grant
 *   npm run db:platform-admin -- you@evvorahealth.com --remove remove
 *
 * Runs against DATABASE_URL (or local PGlite). The only ways to grant this are this script and an
 * existing platform admin in the console; no agency Settings screen can. Audited.
 */
import Module from "node:module";

const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (request: unknown, ...rest: unknown[]) {
  if (request === "server-only") return {};
  return load.call(this, request, ...rest);
};

async function main() {
  const email = process.argv[2];
  const remove = process.argv.includes("--remove");
  if (!email || email.startsWith("--")) {
    console.error("Usage: npm run db:platform-admin -- <email> [--remove]");
    process.exit(1);
  }
  const { getDb, runAsSystem, schema } = await import("../src/db");
  const { audited } = await import("../src/db/audited");
  const { sql } = await import("drizzle-orm");
  const db = await getDb();
  await runAsSystem(async () => {
    const [u] = await db.select({ id: schema.users.id, org: schema.users.organizationId }).from(schema.users).where(sql`lower(${schema.users.email}) = ${email.trim().toLowerCase()}`).limit(1);
    if (!u) throw new Error("No login uses that email.");
    await audited(db, { userId: null, organizationId: u.org }).update(schema.users, u.id, { isPlatformAdmin: !remove });
  });
  console.log(remove ? "Platform access removed." : "Platform access granted. Sign in again and open /admin/agencies.");
  process.exit(0);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
