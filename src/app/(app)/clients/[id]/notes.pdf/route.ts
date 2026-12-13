import { logPhiAccess } from "@/lib/phi-log";
import { notFound } from "next/navigation";
import { canViewPerson, getPerson, listVisits } from "@/db/queries";
import { requireUser } from "@/lib/auth";
import { buildNotesPdf, buildNotesPdfForVisits } from "./build";

import { pdfDisposition } from "@/lib/pdf-names";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const person = await getPerson(id);
  if (!person || !(await canViewPerson(user, id))) notFound();
  const sp = new URL(req.url).searchParams;
  const visitId = sp.get("visit");
  const from = sp.get("from"), to = sp.get("to");
  // ?ids= prints only the notes ticked on the Sessions tab, still limited to this client.
  const ids = new Set((sp.get("ids") ?? "").split(",").filter((s) => /^[0-9a-f-]{36}$/.test(s)));
  if (ids.size) {
    const picked = (await listVisits({ personId: id, limit: 5000 })).filter((r) => ids.has(r.visit.id));
    const built = await buildNotesPdfForVisits(picked);
    await logPhiAccess(user.id, "export", "visits", id, { personId: id, format: "pdf", notes: picked.length, visitIds: picked.map((r) => r.visit.id) });
    if (!built) return new Response("No finished notes in this selection.", { status: 404 });
    return new Response(new Uint8Array(built.buffer), { headers: { "Content-Type": "application/pdf", "Content-Disposition": pdfDisposition("attachment", built.name), "Cache-Control": "no-store" } });
  }
  const { buffer, name } = await buildNotesPdf(person, { code: sp.get("code"), visitId, from, to, staffId: /^[0-9a-f-]{36}$/.test(sp.get("staff") ?? "") ? sp.get("staff") : null });
  await logPhiAccess(user.id, "export", "visits", visitId ?? id, { personId: id, format: "pdf", from: from ?? undefined, to: to ?? undefined, ...(visitId ? { visitId } : {}) });
  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": pdfDisposition("attachment", name),
      "Cache-Control": "private, no-store",
    },
  });
}
