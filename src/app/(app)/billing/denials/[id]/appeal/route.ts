import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { claimLines, claims, organizations, payers, people, remittanceClaims, visits } from "@/db/schema";
import { readDenial } from "@/billing/carc";
import { billingEvent } from "@/billing/events";
import { toCents } from "@/billing/money";
import { signMethodLabel } from "@/billing/scrub";
import { defaultOrganizationId } from "@/evv/context";
import { requireAbility } from "@/lib/auth";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const when = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(d);
const date = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" }).format(new Date(`${iso}T12:00:00Z`));

/**
 * A draft appeal letter for a denied claim, built only from what EVVora holds: the 835 codes, the
 * visit's clock times and edits, and the client's signature. A person reviews, signs and sends it.
 * PHI: billing ability only, never cached; the claim id in the URL is not PHI.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireAbility("billing");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  const db = await getDb();
  const orgId = await defaultOrganizationId(db);
  const [c] = await db
    .select({ claim: claims, first: people.firstName, last: people.lastName, pmi: people.pmi, dob: people.dob })
    .from(claims).innerJoin(people, eq(claims.personId, people.id))
    .where(and(eq(claims.id, id), eq(claims.organizationId, orgId)));
  if (!c) return new Response("Not found", { status: 404 });
  const [[org], [rc], cl] = await Promise.all([
    db.select().from(organizations).where(eq(organizations.id, orgId)),
    db.select().from(remittanceClaims).where(eq(remittanceClaims.claimId, id)).orderBy(desc(remittanceClaims.createdAt)).limit(1),
    db.select({ date: claimLines.serviceDate, code: claimLines.serviceCode, mods: claimLines.modifiers, units: claimLines.units, amount: claimLines.amount, v: visits })
      .from(claimLines).innerJoin(visits, eq(claimLines.visitId, visits.id)).where(eq(claimLines.claimId, id)),
  ]);
  const [payer] = c.claim.payerId ? await db.select({ name: payers.name, profileKey: payers.profileKey }).from(payers).where(eq(payers.id, c.claim.payerId)) : [];
  const isMco = !!payer && payer.profileKey !== "mhcp-ffs";
  const v = cl[0]?.v;
  const reading = readDenial(rc?.adjustments ?? [], rc?.remarks ?? [], v ? { edited: v.manualEntry, editReason: v.manualEntryReason, clientSigned: !!v.clientSignedAt, clockedOut: !!v.clockOutAt } : null);
  await billingEvent(db, { userId: user.id }, { orgId, action: "denial.appeal", claimId: id, reason: "Appeal letter drafted" });

  const rows = cl.map((l) => `<tr><td>${esc(date(l.date))}</td><td>${esc([l.code, ...l.mods].join(" "))}</td><td class="r">${l.units}</td><td class="r">$${(toCents(l.amount) / 100).toFixed(2)}</td></tr>`).join("");
  const evidence = cl.map((l) => {
    const out = l.v.clockOutAt ? `, clock-out ${esc(when(l.v.clockOutAt))}` : "";
    const how = l.v.manualEntry ? `, entered by hand (${esc(l.v.manualEntryReason ?? "reason on file")})` : ", captured in real time";
    const sig = l.v.clientSignedAt ? `; signed by the client at ${esc(when(l.v.clientSignedAt))} w/ ${esc(signMethodLabel(l.v.clientSignMethod))}` : "; no client signature on file";
    return `<li>${esc(date(l.date))}: clock-in ${esc(when(l.v.clockInAt))}${out}${how}${sig}.</li>`;
  }).join("");
  const addr = [org?.address1, org?.city, org?.state, org?.zip].filter(Boolean).join(", ");
  const codes = reading.codes.map((x) => `${esc(x.code)} (${esc(x.meaning)})`).join("; ") || "none on the remittance";

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Appeal draft</title><meta name="robots" content="noindex">
<style>body{font:15px/1.6 Georgia,serif;max-width:720px;margin:40px auto;padding:0 24px;color:#111}h1{font-size:20px}table{border-collapse:collapse;width:100%;margin:12px 0}td,th{border-bottom:1px solid #ECEBE9;padding:6px 4px;text-align:left}.r{text-align:right;font-variant-numeric:tabular-nums}.note{font:13px system-ui,sans-serif;background:#FCF6EC;border:1px solid #fde68a;padding:8px 12px;border-radius:8px}@media print{.note{display:none}}</style></head><body>
<p class="note">Draft. Read it against the note, edit what is needed, then sign and send it to the payer. Nothing was sent.</p>
<p>${esc(org?.name ?? "")}<br>${esc(addr)}</p>
<p>${esc(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric", year: "numeric" }).format(new Date()))}</p>
<p>${isMco ? `${esc(payer!.name)}<br>Provider Appeals<br>[Reviewer: appeals address from the plan&#39;s provider manual]` : "Minnesota Department of Human Services<br>MHCP Provider Appeals"}</p>
<h1>Request for reconsideration of a denied claim</h1>
<p><b>Member:</b> ${esc(c.first)} ${esc(c.last)}, PMI ${esc(c.pmi ?? "")}, DOB ${c.dob ? esc(date(c.dob)) : ""}<br>
<b>Claim:</b> ${esc(c.claim.patientControlNumber)}${rc?.payerClaimNumber ? `, payer claim number ${esc(rc.payerClaimNumber)}` : ""}<br>
<b>Denial codes:</b> ${codes}</p>
<table><thead><tr><th>Date of service</th><th>Service</th><th class="r">Units</th><th class="r">Billed</th></tr></thead><tbody>${rows}</tbody></table>
<p>We ask that this claim be reconsidered. The services were delivered as documented, and the electronic visit verification and service record support the claim:</p>
<ul>${evidence}</ul>
<p>${esc(reading.cause)}</p>
<p>[Reviewer: add anything the payer will need that is not above, such as the service agreement letter or the corrected authorization number.]</p>
<p>The signed service note and the EVV record are available on request.</p>
<p>Sincerely,<br><br>______________________________<br>${esc(user.staffName ?? "")}<br>${esc(org?.name ?? "")}</p>
</body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
