import { getDb } from "@/db";
import { getOrganization } from "@/db/queries";
import { aiConfigured } from "@/lib/ai/extract-agreement";
import { requireAbility } from "@/lib/auth";
import { loadMigrationClients } from "@/lib/migration/server";
import { MIGRATION_SOURCES, type MigrationSource } from "@/lib/migration/roster";
import { smsConfigured } from "@/lib/sms";
import { Playbook } from "./playbook";

export const metadata = { title: "Agency migration" };

/**
 * Switch an agency to EVVora (Dec 12, 2026, Tycoon's combo mockup): a four-step playbook on the
 * canvas and a triage drawer for the clients still missing something. Everything on screen is read
 * fresh from the database on every render, so a fix in the drawer moves the playbook's numbers.
 */
export default async function MigratePage() {
  await requireAbility("manage_people");
  const db = await getDb();
  const org = await getOrganization();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());
  const texting = smsConfigured();
  const clients = await loadMigrationClients(db, { today, texting });
  const source = (MIGRATION_SOURCES.some((s) => s.key === org.migrationSource) ? org.migrationSource : "caretap") as MigrationSource;
  return (
    <Playbook
      agencyName={org.name}
      source={source}
      cutover={org.migrationCutover ?? null}
      today={today}
      clients={clients}
      aiReady={aiConfigured()}
      texting={texting}
    />
  );
}
