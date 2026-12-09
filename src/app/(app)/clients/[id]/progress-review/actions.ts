"use server";

import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { audited } from "@/db/audited";
import { getPerson } from "@/db/queries";
import { compileProgressReview, getProgressReview, signerForStaff, signerForUser } from "@/db/progress-review-queries";
import { requireAbility } from "@/lib/auth";
import { parseDraft, type ReviewKind } from "@/lib/progress-review";

const ISO = /^\d{4}-\d{2}-\d{2}$/;

type Result = { ok: true; id: string; message: string } | { ok: false; message: string };

function checkWindow(kind: string, start: string, end: string): kind is ReviewKind {
  return (kind === "semi_annual" || kind === "annual") && ISO.test(start) && ISO.test(end) && start <= end;
}

/**
 * Saves what the coordinator wrote. A draft for this window is updated in place; a finalized one
 * is never touched, so saving after finalizing starts a new draft (a revision) for the same dates.
 */
export async function saveProgressReview(personId: string, kind: string, start: string, end: string, rawDraft: unknown): Promise<Result> {
  const user = await requireAbility("manage_people");
  if (!checkWindow(kind, start, end)) return { ok: false, message: "Choose a start and end date for the review." };
  const person = await getPerson(personId);
  if (!person) return { ok: false, message: "Client not found." };
  const draft = parseDraft(rawDraft);
  const db = await getDb();
  const existing = await getProgressReview(personId, kind, start, end);
  const w = audited(db, { userId: user.id });
  if (existing && existing.status === "draft") {
    await w.update(schema.progressReviews, existing.id, { draft, authorUserId: user.id });
    revalidatePath(`/clients/${personId}/progress-review`);
    return { ok: true, id: existing.id, message: "Draft saved." };
  }
  const row = await w.insert(schema.progressReviews, { personId, kind, periodStart: start, periodEnd: end, status: "draft", draft, authorUserId: user.id });
  revalidatePath(`/clients/${personId}/progress-review`);
  return { ok: true, id: row.id, message: existing ? "Saved as a new draft. The finalized review is kept as it was." : "Draft saved." };
}

/**
 * Saves, then freezes: the compiled numbers and the signers are written into the row so the PDF
 * prints exactly what was reviewed, whatever notes change later.
 */
export async function finalizeProgressReview(personId: string, kind: string, start: string, end: string, rawDraft: unknown): Promise<Result> {
  const user = await requireAbility("manage_people");
  const saved = await saveProgressReview(personId, kind, start, end, rawDraft);
  if (!saved.ok) return saved;
  const person = await getPerson(personId);
  if (!person) return { ok: false, message: "Client not found." };
  const draft = parseDraft(rawDraft);
  const data = await compileProgressReview(personId, person.preferredName || person.firstName, start, end);
  const author = await signerForUser(user.id);
  const cosigner = draft.cosignStaffId && !(author?.roles.dc && author.roles.dm) ? await signerForStaff(draft.cosignStaffId) : null;
  const db = await getDb();
  await audited(db, { userId: user.id }).update(schema.progressReviews, saved.id, {
    status: "final",
    snapshot: { data, author, cosigner: cosigner && cosigner.roles.dm && cosigner.staffId !== author?.staffId ? cosigner : null },
    finalizedAt: new Date(),
    finalizedBy: user.id,
  });
  revalidatePath(`/clients/${personId}/progress-review`);
  revalidatePath(`/clients/${personId}`);
  return { ok: true, id: saved.id, message: "Review finalized." };
}
