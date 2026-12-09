import { notFound } from "next/navigation";
import { canViewPerson, getPerson } from "@/db/queries";
import { compileProgressReview, getProgressReview, getProgressReviewById, listDesignatedManagers, listProgressReviews, signerForUser } from "@/db/progress-review-queries";
import { requireAbility } from "@/lib/auth";
import { chicagoDate } from "@/lib/pay-period";
import { defaultWindow, parseDraft, type ReviewKind } from "@/lib/progress-review";
import { ProgressReviewEditor } from "./editor";

export const metadata = { title: "Progress review" };

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Programming → Progress review (Dec 9, 2026, Tycoon's mockup "final-3"). The numbers are compiled
 * fresh from the period's notes, MAR and outcome answers on every load; what the coordinator wrote
 * comes from the saved draft for the same window. `?review=<id>` opens a saved review's own window.
 */
export default async function ProgressReviewPage({ params, searchParams }: PageProps<"/clients/[id]/progress-review">) {
  const user = await requireAbility("manage_people");
  const { id } = await params;
  const sp = await searchParams;
  const person = await getPerson(id);
  if (!person || !(await canViewPerson(user, id))) notFound();

  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const byId = /^[0-9a-f-]{36}$/.test(one("review")) ? await getProgressReviewById(one("review")) : null;
  const fromRow = byId && byId.personId === id ? byId : null;

  const kind: ReviewKind = fromRow ? (fromRow.kind === "annual" ? "annual" : "semi_annual") : one("kind") === "annual" ? "annual" : "semi_annual";
  const today = chicagoDate(new Date());
  const fallback = defaultWindow(kind, today);
  let start = fromRow?.periodStart ?? (ISO.test(one("start")) ? one("start") : fallback.start);
  let end = fromRow?.periodEnd ?? (ISO.test(one("end")) ? one("end") : fallback.end);
  if (start > end) [start, end] = [end, start];

  const callName = person.preferredName || person.firstName;
  const [data, row, author, history] = await Promise.all([
    compileProgressReview(id, callName, start, end),
    fromRow ? Promise.resolve(fromRow) : getProgressReview(id, kind, start, end),
    signerForUser(user.id),
    listProgressReviews(id),
  ]);
  const managers = author && !(author.roles.dc && author.roles.dm) ? await listDesignatedManagers(author.staffId) : [];

  return (
    <ProgressReviewEditor
      key={`${kind}-${start}-${end}-${row?.id ?? "new"}-${row?.updatedAt?.toISOString() ?? ""}`}
      personId={id}
      clientName={`${person.firstName} ${person.lastName}`}
      kind={kind}
      start={start}
      end={end}
      data={data}
      saved={row ? { id: row.id, status: row.status === "final" ? "final" : "draft", finalizedAt: row.finalizedAt?.toISOString() ?? null, draft: parseDraft(row.draft) } : null}
      author={author ? { name: author.name, roles: author.roles } : { name: "You", roles: { dc: false, dm: false } }}
      managers={managers}
      history={history.map((h) => ({ id: h.id, kind: h.kind === "annual" ? "annual" : "semi_annual", start: h.periodStart, end: h.periodEnd, status: h.status === "final" ? "final" : "draft" }))}
    />
  );
}
