/**
 * Audited writes. Every insert, update, and delete against a PHI table goes
 * through here so the audit row is written in the same transaction as the
 * change. Nothing else in the app should call db.insert/update/delete directly.
 */
import { eq, getTableName, sql, type InferInsertModel, type InferSelectModel } from "drizzle-orm";
import type { PgTable, PgUpdateSetSource } from "drizzle-orm/pg-core";
import type { Db } from "./index";

/** A database or an open transaction. Nested calls become savepoints. */
export type Executor = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];
import { auditLog, users } from "./schema";
import { invalidateShell } from "@/lib/shell-tag";
import { sanitizePhiMeta, type PhiAccessAction, type PhiMeta } from "@/lib/phi-audit";

type TableWithId = PgTable & { id: PgTable["_"]["columns"][string] };

export interface Actor {
  userId: string | null;
  /**
   * The agency the change belongs to. Optional: audit rows otherwise take the transaction's tenant
   * (organization_id defaults to app.current_org_id). Pass it where the scope is the system.
   */
  organizationId?: string;
}

/** Fields that never belong in the audit log's before/after snapshot. */
const REDACT = new Set(["passwordHash", "ssnEncrypted", "signatureCodeHash", "signatureCodeEncrypted", "locationEncrypted", "totpSecretEncrypted", "totpRecoveryHashes", "pendingSecretEncrypted", "accessTokenEncrypted", "refreshTokenEncrypted", "pinHash", "pinEncrypted", "tokenHash", "signedPayload"]);

function snapshot(row: Record<string, unknown> | undefined) {
  if (!row) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[k] = REDACT.has(k) ? "[redacted]" : v;
  return out;
}

/** The agency a row belongs to, read off the row itself (`organization_id`, or `org_id` on the signing tables). */
function orgOf(row: unknown): string | undefined {
  const r = row as { organizationId?: unknown; orgId?: unknown } | undefined;
  const v = r?.organizationId ?? r?.orgId;
  return typeof v === "string" ? v : undefined;
}

/** As orgOf, and for sign-in rows (sessions, passkeys) that carry only a user: that user's agency. */
async function orgFor(db: Executor, actor: Actor, row: unknown): Promise<string | undefined> {
  const direct = actor.organizationId ?? orgOf(row);
  if (direct) return direct;
  const userId = (row as { userId?: unknown } | undefined)?.userId ?? actor.userId;
  if (typeof userId !== "string") return undefined;
  const [u] = await db.select({ organizationId: users.organizationId }).from(users).where(eq(users.id, userId)).limit(1);
  return u?.organizationId;
}

/** Only set when known; otherwise the column default (the transaction's tenant) applies. */
const orgField = (id: string | undefined) => (id ? { organizationId: id } : {});

export function audited(db: Executor, actor: Actor) {
  return {
    async insert<T extends TableWithId>(table: T, values: InferInsertModel<T>): Promise<InferSelectModel<T>> {
      let org: string | undefined;
      const out = await db.transaction(async (tx) => {
        const [row] = (await tx.insert(table).values(values as never).returning()) as InferSelectModel<T>[];
        org = await orgFor(tx, actor, row);
        await tx.insert(auditLog).values({
          actorUserId: actor.userId,
          ...orgField(org),
          action: "insert",
          tableName: getTableName(table),
          recordId: String((row as { id: unknown }).id),
          before: null,
          after: snapshot(row as Record<string, unknown>),
        });
        return row;
      });
      invalidateShell(org);
      return out;
    },

    async update<T extends TableWithId>(
      table: T,
      id: string,
      values: PgUpdateSetSource<T>,
    ): Promise<InferSelectModel<T>> {
      let org: string | undefined;
      const out = await db.transaction(async (tx) => {
        const [before] = (await tx.select().from(table as PgTable).where(eq(table.id, id))) as InferSelectModel<T>[];
        if (!before) throw new Error(`${getTableName(table)} ${id} not found`);
        const [after] = (await tx
          .update(table)
          .set({ ...(values as object), updatedAt: sql`now()` } as never)
          .where(eq(table.id, id))
          .returning()) as InferSelectModel<T>[];
        await tx.insert(auditLog).values({
          actorUserId: actor.userId,
          ...orgField((org = await orgFor(tx, actor, after))),
          action: "update",
          tableName: getTableName(table),
          recordId: id,
          before: snapshot(before as Record<string, unknown>),
          after: snapshot(after as Record<string, unknown>),
        });
        return after;
      });
      invalidateShell(org);
      return out;
    },

    async delete<T extends TableWithId>(table: T, id: string): Promise<void> {
      let org: string | undefined;
      await db.transaction(async (tx) => {
        const [before] = (await tx.select().from(table as PgTable).where(eq(table.id, id))) as InferSelectModel<T>[];
        if (!before) throw new Error(`${getTableName(table)} ${id} not found`);
        await tx.delete(table).where(eq(table.id, id));
        await tx.insert(auditLog).values({
          actorUserId: actor.userId,
          ...orgField((org = await orgFor(tx, actor, before))),
          action: "delete",
          tableName: getTableName(table),
          recordId: id,
          before: snapshot(before as Record<string, unknown>),
          after: null,
        });
      });
      invalidateShell(org);
    },

    /** Record a non-row event such as login, logout, or revealing a protected field. */
    async event(action: "login" | "logout" | "reveal" | "approve", recordId: string | null, tableName = "users", after?: Record<string, unknown>): Promise<void> {
      // Sign-in events run before a tenant is in scope; the actor's own login names the agency.
      const org = await orgFor(db, actor, undefined);
      await db.insert(auditLog).values({
        actorUserId: actor.userId,
        ...orgField(org),
        action,
        tableName,
        recordId,
        after: after ?? null,
      });
    },

    /**
     * Record that PHI was read ("view": a chart, a note, a file) or left the app ("export": a PDF
     * or CSV download). Only ids, counts and short codes reach the log (src/lib/phi-audit.ts).
     * Never throws: an audit write that fails is logged without PHI and the read goes on.
     */
    async phiAccess(input: { action: PhiAccessAction; resource: string; recordId: string | null; meta?: PhiMeta }): Promise<void> {
      try {
        const org = await orgFor(db, actor, undefined);
        await db.insert(auditLog).values({
          actorUserId: actor.userId,
          ...orgField(org),
          action: input.action,
          tableName: input.resource,
          recordId: input.recordId,
          after: sanitizePhiMeta(input.meta),
        });
      } catch (err) {
        console.error("[audit] phi access not recorded", input.action, input.resource, err instanceof Error ? err.message : "error");
      }
    },
  };
}

export type Audited = ReturnType<typeof audited>;
