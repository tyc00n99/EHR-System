import { withTenantRead } from "@/db";
import { NotesTable } from "./notes-table";
import { MySessions } from "./my-sessions";
import { VisitSheet } from "./record/visit-sheet";
import { getPerson } from "@/db/queries";
import { can, requireUser } from "@/lib/auth";
import { fullName, nowMs } from "@/lib/format";
import { chicagoDate, currentPayPeriod, shiftPayPeriod } from "@/lib/pay-period";
import { clampVisitRange, resolveVisitRange } from "@/lib/visit-range";
import { buildVisitTable } from "@/lib/visit-table";

export const metadata = { title: "Notes" };

const isoChicago = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(d);

/**
 * Notes (Dec 10, 2026, the user's two mockups): the client Sessions tab's audit table at agency
 * scale, with exception-only highlighting and the real Daily Service Note in a sheet on the right.
 * Caregivers without `edit_visits` get My sessions instead: totals and only the notes that still
 * need them, never a browsable archive.
 */
export default async function VisitsPage({ searchParams }: PageProps<"/visits">) {
  const user = await requireUser();
  const sp = await searchParams;
  if (!user.abilities.includes("edit_visits") && user.staffId) {
    return <MySessions staffId={user.staffId} openVisit={typeof sp.visit === "string" ? sp.visit : null} />;
  }
  const personId = typeof sp.person === "string" ? sp.person : undefined;
  // Both reads at once, in one scoped transaction (Dec 16, 2026).
  const [person, vt] = await withTenantRead(user.organizationId, () => Promise.all([
    personId ? getPerson(personId) : null,
    buildVisitTable({ sp, personId, staffId: user.abilities.includes("edit_visits") ? undefined : (user.staffId ?? undefined) }),
  ]));
  const openVisit = typeof sp.visit === "string" ? sp.visit : null;

  const cur = currentPayPeriod(vt.rules), last = shiftPayPeriod(cur, -1, vt.rules);
  const today = chicagoDate(new Date());
  const ago = (n: number) => isoChicago(new Date(nowMs() - n * 86_400_000));
  // Presets end at today at most (Dec 17, 2026): the current pay period reads up to today, never past it.
  const clampLabel = (param: string) => clampVisitRange(resolveVisitRange(new URLSearchParams(param), vt.rules, today), vt.rules, today).label;
  const presets = [
    { key: "current", label: "Current pay period", short: "Pay period", hint: clampLabel(`period=${cur.startDate}`), param: `period=${cur.startDate}` },
    { key: "last", label: "Last pay period", short: "Last period", hint: last.label, param: `period=${last.startDate}` },
    { key: "30", label: "Last 30 days", short: "30d", hint: "", param: `from=${ago(29)}&to=${today}` },
    { key: "90", label: "Last 90 days", short: "90d", hint: "", param: `from=${ago(89)}&to=${today}` },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:-mb-24">
      {openVisit && <VisitSheet id={openVisit} />}
      <NotesTable
        title={person ? `Notes for ${fullName(person)}` : "Notes"}
        subtitle="Session documentation, EVV verification status, and printable Medicaid records"
        rows={vt.rows}
        filters={{ rangeParam: vt.range.param, rangeLabel: vt.range.label, from: vt.range.from, to: vt.range.to, clients: vt.filters.client, caregivers: vt.filters.staff, services: vt.filters.service, attention: sp.attention === "1" || sp.state === "attention", unsigned: sp.unsigned === "1" || sp.state === "unsigned", state: ["returned", "manual", "open"].includes(String(sp.state ?? "")) ? String(sp.state) : "", q: vt.q }}
        counts={vt.scopeCounts}
        options={vt.options}
        presets={presets}
        today={today}
        canReturn={can(user, "edit_visits")}
        canExport={can(user, "review")}
        canManual={can(user, "edit_visits") && (user.role === "admin" || user.role === "supervisor")}
        initialOpen={typeof sp.open === "string" ? sp.open : null}
      />
    </div>
  );
}
