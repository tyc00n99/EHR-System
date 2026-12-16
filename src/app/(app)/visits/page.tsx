import { LinkButton } from "@/components/kit";
import { withTenantRead } from "@/db";
import { NotesTable } from "./notes-table";
import { MySessions } from "./my-sessions";
import { VisitSheet } from "./record/visit-sheet";
import { getPerson } from "@/db/queries";
import { can, requireUser } from "@/lib/auth";
import { fullName, nowMs } from "@/lib/format";
import { currentPayPeriod, shiftPayPeriod } from "@/lib/pay-period";
import { shortService } from "@/lib/short-service";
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
  const today = isoChicago(new Date());
  const ago = isoChicago(new Date(nowMs() - 29 * 86_400_000));
  const presets = [
    { key: "current", label: "Current pay period", short: "Pay period", hint: cur.label, param: `period=${cur.startDate}` },
    { key: "last", label: "Last pay period", short: "Last period", hint: last.label, param: `period=${last.startDate}` },
    { key: "30", label: "Last 30 days", short: "30d", hint: "", param: `from=${ago}&to=${today}` },
    { key: "90", label: "Last 90 days", short: "90d", hint: "", param: `from=${isoChicago(new Date(nowMs() - 89 * 86_400_000))}&to=${today}` },
  ];

  const single = (xs: string[]) => (xs.length === 1 ? xs[0] : "");
  const service = single(vt.filters.service), staffId = single(vt.filters.staff);
  const exportQ = new URLSearchParams(vt.range.param);
  if (service) exportQ.set("service", service);
  if (staffId) exportQ.set("staff", staffId);
  if (vt.filters.state) exportQ.set("state", vt.filters.state);
  if (personId) exportQ.set("person", personId);

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:-mb-24">
      {openVisit && <VisitSheet id={openVisit} />}
      <header className="mb-4 flex flex-wrap items-start gap-3">
        <div className="mr-auto min-w-0">
          <h1 className="text-[24px] leading-tight">{person ? `Notes for ${fullName(person)}` : "Notes"}</h1>
          <p className="mt-0.5 text-[14px] text-muted-foreground">Session documentation, EVV verification status, and printable Medicaid records</p>
        </div>
        {can(user, "review") && <a href={`/reports/visits.pdf?${exportQ}`} className="inline-flex h-10 items-center rounded-lg border border-[#e7e5df] bg-white px-4 text-[14px] font-medium text-text-strong hover:bg-[#F6F6F7]">Export filtered PDF</a>}
        {can(user, "edit_visits") && (user.role === "admin" || user.role === "supervisor") && <LinkButton href="/visits/new" variant="primary" className="h-10">+ Manual note</LinkButton>}
      </header>
      <NotesTable
        rows={vt.rows}
        filters={{ service, staff: staffId, state: vt.filters.state, rangeParam: vt.range.param, rangeLabel: vt.range.label, from: vt.range.from, to: vt.range.to }}
        counts={vt.scopeCounts}
        services={vt.options.services.map((o) => ({ value: o.value, label: `${shortService(o.label)} (${o.value})` }))}
        staff={vt.options.staff.map((o) => ({ value: o.value, label: o.label }))}
        presets={presets}
        canReturn={can(user, "edit_visits")}
        canExport={can(user, "review")}
        initialOpen={typeof sp.open === "string" ? sp.open : null}
      />
    </div>
  );
}
