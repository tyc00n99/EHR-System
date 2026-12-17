import { logPhiAccess } from "@/lib/phi-log";
import { requireAbility } from "@/lib/auth";
import { buildVisitTable } from "@/lib/visit-table";
import { matchesNoteQuery } from "@/lib/notes-filter";

const esc = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export async function GET(req: Request) {
  const user = await requireAbility("review");
  const sp = new URL(req.url).searchParams;
  // ?ids= narrows the export to the rows ticked in the table; the range, filters and search match the list.
  const ids = new Set((sp.get("ids") ?? "").split(",").filter((s) => /^[0-9a-f-]{36}$/.test(s)));
  const vt = await buildVisitTable({ sp: Object.fromEntries(sp), personId: sp.get("person") || undefined, limit: 5000 });
  const range = vt.range;
  const shownIds = new Set(vt.rows.filter((r) => matchesNoteQuery(r, vt.q)).map((r) => r.id));
  const rows = vt.visits.filter((r) => shownIds.has(r.visit.id) && (!ids.size || ids.has(r.visit.id)));
  const header = ["visit_id", "status", "client", "pmi", "staff", "rendering_id_type", "rendering_id", "service_code", "modifiers", "place_of_service", "clock_in", "clock_out", "minutes", "units", "manual_entry", "manual_reason", "client_signed_at", "unsigned_reason", "evv_status", "clock_in_lat", "clock_in_lng", "clock_out_lat", "clock_out_lng", "shift_note"];
  const lines = rows.map(({ visit: v, personFirst, personLast, staffFirst, staffLast }) => [v.id, v.status, `${personFirst} ${personLast}`, v.pmi, `${staffFirst} ${staffLast}`, v.renderingIdType, v.renderingId, v.serviceCode, v.modifiers.join(" "), v.placeOfService, v.clockInAt.toISOString(), v.clockOutAt?.toISOString() ?? "", v.clockOutAt ? Math.round((v.clockOutAt.getTime() - v.clockInAt.getTime()) / 60000) : "", v.units, v.manualEntry ? "yes" : "no", v.manualEntryReason ?? "", v.clientSignedAt?.toISOString() ?? "", v.clientUnsignedReason ?? "", v.evvStatus, v.clockInLat ?? "", v.clockInLng ?? "", v.clockOutLat ?? "", v.clockOutLng ?? "", v.shiftNote ?? ""].map(esc).join(","));
  const csv = [header.join(","), ...lines].join("\r\n");
  await logPhiAccess(user.id, "export", "visits", null, { report: "visits", format: "csv", from: range.from, to: range.to, rows: rows.length, selected: ids.size > 0 });
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="visits-${range.slug}.csv"`, "Cache-Control": "private, no-store" } });
}
