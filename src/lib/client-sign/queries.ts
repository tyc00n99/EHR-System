import "server-only";
import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { clientPasskeys } from "@/db/schema";

/** The phones that can sign for a client. Never selects the public key into a page. */
export async function listClientPasskeys(personId: string) {
  const db = await getDb();
  return db
    .select({ id: clientPasskeys.id, deviceLabel: clientPasskeys.deviceLabel, createdAt: clientPasskeys.createdAt, lastUsedAt: clientPasskeys.lastUsedAt })
    .from(clientPasskeys)
    .where(and(eq(clientPasskeys.personId, personId), isNull(clientPasskeys.revokedAt)))
    .orderBy(desc(clientPasskeys.createdAt));
}
