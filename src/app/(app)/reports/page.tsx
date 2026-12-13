import Link from "next/link";
import { Card, PageHeader } from "@/components/kit";
import { listAgreementsWithUsage, listPeople } from "@/db/queries";
import { requireAbility } from "@/lib/auth";
import { labelForCode } from "@/lib/hcpcs";
import { recentPayPeriods } from "@/lib/pay-period";
import { getPayRules } from "@/db/pay-queries";
import { Icon } from "@/components/icons";
import { DownloadButton } from "@/components/download-button";
import { NotesReport, type NotesReportClient } from "./notes-report";

export const metadata = { title: "Reports" };

const chicago = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
/** Default window for the progress-notes picker: the last quarter, in Chicago dates. */
function defaultNoteRange() {
  const now = Date.now();
  return { todayLocal: chicago(new Date(now)), quarterStart: chicago(new Date(now - 91 * 86_400_000)) };
}

export default async function ReportsPage() {
  const user = await requireAbility("review");
  const viewPay = user.abilities.includes("view_pay");
  const periods = recentPayPeriods(6, await getPayRules()).reverse();
  const [people, agreements] = await Promise.all([listPeople(), listAgreementsWithUsage()]);
  const clients: NotesReportClient[] = people.filter((p) => p.status !== "discharged" || agreements.some((a) => a.agreement.personId === p.id)).map((p) => {
    const codes = new Map<string, string>();
    for (const a of agreements) if (a.agreement.personId === p.id) codes.set(a.agreement.serviceCode, labelForCode(a.agreement.serviceCode, a.agreement.modifiers));
    return { id: p.id, name: `${p.lastName}, ${p.firstName}`, pmi: p.pmi, services: [...codes.entries()].map(([code, label]) => ({ code, label })) };
  });
  const { todayLocal, quarterStart } = defaultNoteRange();
  const reports = [
    { key: "payroll", title: "Payroll hours", desc: "Review each pay period, then approve, lock and export it for ADP, Gusto, QuickBooks or a standard CSV. Ready hours only unless you include held visits.", file: "payroll" },
  ].filter(() => viewPay);
  return (
    <div>
      <PageHeader title="Reports" meta={<span>Progress notes for the county, the team roster, payroll by pay period. Claim-line exports live under Billing.</span>} />
      <Card title="Progress notes" description="Every note for one client, filtered by service type and date range. The same document the client's Notes tab downloads." className="mb-4">
        <NotesReport clients={clients} defaultFrom={quarterStart} defaultTo={todayLocal} />
      </Card>
      {user.abilities.includes("view_team") && (
        <Card title="Team roster" description="Every team member with their compliance count, the next item due and their caseload, as a CSV. The same rows the Team list shows." className="mb-4">
          <div className="flex flex-wrap items-center gap-2 px-5 py-3">
            <Link href="/staff/export.csv" className="inline-flex h-7 items-center gap-1 rounded-[var(--radius-btn)] border border-line px-2.5 text-[13px] font-medium text-text hover:bg-hover"><Icon.download size={13} />Active staff CSV</Link>
            <Link href="/staff/export.csv?filter=all" className="inline-flex h-7 items-center gap-1 rounded-[var(--radius-btn)] border border-line px-2.5 text-[13px] font-medium text-text hover:bg-hover"><Icon.download size={13} />Everyone CSV</Link>
          </div>
        </Card>
      )}
      <div className="grid gap-4">
        {reports.map((r) => (
          <Card key={r.key} title={r.title} description={r.desc}>
            <ul className="divide-y divide-line-soft">
              {periods.map((p, i) => (
                <li key={p.startDate} className="flex items-center justify-between gap-3 px-5 py-2.5">
                  <span className="text-[13px]">{i === 0 ? "Current period" : "Pay period"} <span className="ml-1 text-muted-foreground">{p.label}</span></span>
                  <span className="flex items-center gap-1">
                    <Link href={`/reports/payroll?period=${p.startDate}`} className="mr-1 inline-flex h-7 items-center rounded-[var(--radius-btn)] bg-primary px-2.5 text-[13px] font-medium text-primary-foreground hover:bg-primary-hover">Review &amp; export</Link>
                    <DownloadButton href={`/reports/${r.file}.pdf?period=${p.startDate}`} icon="doc" className="h-7 px-2.5 text-[13px]">PDF</DownloadButton>
                    <Link href={`/reports/${r.file}.csv?period=${p.startDate}`} className="inline-flex h-7 items-center gap-1 rounded-[var(--radius-btn)] border border-line px-2.5 text-[13px] font-medium text-text hover:bg-hover"><Icon.download size={13} />CSV</Link>
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </div>
  );
}
