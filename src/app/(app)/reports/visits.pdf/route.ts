import { logPhiAccess } from "@/lib/phi-log";
import { requireAbility } from "@/lib/auth";
import { buildVisitTable } from "@/lib/visit-table";
import { matchesNoteQuery } from "@/lib/notes-filter";
import { buildNotesPdfForVisits } from "../../clients/[id]/notes.pdf/build";
import { pdfDisposition } from "@/lib/pdf-names";

// A pay period of notes is many pages; give the render room.
export const maxDuration = 60;

/**
 * The Notes list's Export PDF: the printed Daily Service Notes themselves, one per page in date order,
 * for the visits whose ids are passed (the table's selection) or every completed note in the range
 * (Sept 29, 2026, user: "I want to see the PDF of all the session notes, not a table"). The CSV stays
 * the table for anyone who wants one.
 */
export async function GET(req: Request) {
  const user = await requireAbility("review");
  const sp = new URL(req.url).searchParams;
  const ids = new Set((sp.get("ids") ?? "").split(",").filter((s) => /^[0-9a-f-]{36}$/.test(s)));
  // The Notes list's "Export filtered PDF (N)" (Dec 17, 2026): the very same range clamp, column
  // filters, flags and "/" search the table applies, so the file holds exactly the rows on screen.
  const vt = await buildVisitTable({ sp: Object.fromEntries(sp), personId: sp.get("person") || undefined, limit: 5000 });
  const shownIds = new Set(vt.rows.filter((r) => matchesNoteQuery(r, vt.q)).map((r) => r.id));
  const filtered = vt.visits.filter((r) => shownIds.has(r.visit.id));
  const picked = ids.size ? filtered.filter((r) => ids.has(r.visit.id)) : filtered;
  const range = vt.range;
  // Ticked rows are named by the notes they hold; a whole range by the range that was chosen.
  const built = await buildNotesPdfForVisits(picked, ids.size ? undefined : { from: range.from, to: range.to });
  if (!built) return new Response("No finished notes in this selection.", { status: 404 });
  await logPhiAccess(user.id, "export", "visits", null, { report: "visits", format: "pdf", from: range.from, to: range.to, notes: picked.length, visitIds: picked.map((r) => r.visit.id) });
  return new Response(new Uint8Array(built.buffer), { headers: { "Content-Type": "application/pdf", "Content-Disposition": pdfDisposition("attachment", built.name), "Cache-Control": "no-store" } });
}
