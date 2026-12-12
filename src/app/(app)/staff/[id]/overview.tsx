import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cx } from "@/components/kit";
import { listActiveAgreementServicesForPeople } from "@/db/queries";
import type { Staff, StaffAvailability } from "@/db/schema";
import { fmtMoney } from "@/lib/format";
import { labelForCode } from "@/lib/hcpcs";
import type { PersonnelItem } from "@/lib/personnel-file";
import { shortService } from "@/lib/short-service";
import { minutesBetween } from "@/lib/units";
import { AboutSection } from "./about";
import { StaffAvailabilityButton } from "./availability-panel";
import { ManageAssignments } from "./manage-assignments";
import { NoteLink } from "./pay-controls";
import { SsnField } from "./ssn";
import { CHIP_ROW, Dot, EmptyLine, LINK, MONO, Rail, RailSection, Section, Tag, compactTime, dateIso } from "./ui";
import type { Schedule } from "../../clients/[id]/availability-editor";

/**
 * The staff Overview as a two-column dossier (Dec 9, 2026, Tycoon's spec): the caseload, the week
 * and the latest shifts on the left; a 340px rail with About, the 245D file at a glance and the
 * actions on the right. Nothing here writes on its own — every control opens an existing editor.
 */

type AssignmentRow = { id: string; active: boolean; orientedOn: string | null; personId: string; name: string; pmi: string; status: string };
type RecentVisit = { id: string; clockInAt: Date; clockOutAt: Date | null; status: string; clientSignedAt: Date | null; serviceCode: string; modifiers: string[]; personId: string; client: string };

const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const TZ = "America/Chicago";
const chiDay = (d: Date) => new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: TZ }).format(d).replace(",", "");
const ROW_ACTION = cx(CHIP_ROW, "flex h-11 w-full items-center justify-between gap-2 px-3.5 text-left text-[14px] font-medium text-[#1A1816] hover:bg-[#F2F1F0]");

export async function StaffOverview({ staff: s, assignments, candidates, availability, schedule, personnel, satisfied, required, recent, notesTotal, canManageStaff, viewPay, payReady }: {
  staff: Staff;
  assignments: AssignmentRow[];
  candidates: { id: string; name: string }[];
  availability: StaffAvailability[];
  schedule: Schedule;
  personnel: PersonnelItem[];
  satisfied: number;
  required: number;
  recent: RecentVisit[];
  notesTotal: number;
  canManageStaff: boolean;
  viewPay: boolean;
  payReady: number | null;
}) {
  const id = s.id;
  const active = assignments.filter((a) => a.active);
  // What each client is authorized for, from their current agreements, in the short service names.
  // One read for the whole caseload, not one per client.
  const agreements = await listActiveAgreementServicesForPeople(active.map((a) => a.personId));
  const serviceOf = new Map<string, string[]>();
  for (const g of agreements) {
    const names = serviceOf.get(g.personId) ?? [];
    const name = shortService(labelForCode(g.serviceCode, g.modifiers));
    if (!names.includes(name)) names.push(name);
    serviceOf.set(g.personId, names);
  }
  const flagged = personnel
    .filter((i) => (i.required && i.status !== "ok") || i.status === "due_soon")
    .sort((a, b) => (a.status === "due_soon" ? 1 : 0) - (b.status === "due_soon" ? 1 : 0) || (a.due ?? "9999").localeCompare(b.due ?? "9999"));
  const days = WEEK.map((_, d) => availability.filter((a) => a.weekday === d));

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-8">
        <Section title="Assigned clients" count={active.length} action={<ManageAssignments staffId={id} assignments={assignments} candidates={candidates} triggerClassName={LINK}>Manage caseload</ManageAssignments>}>
          {active.length === 0 ? (
            <EmptyLine>No clients assigned. {s.firstName} cannot clock in until someone is assigned and oriented.</EmptyLine>
          ) : (
            <ul className="space-y-2">
              {active.map((a) => {
                const svc = serviceOf.get(a.personId) ?? [];
                return (
                  <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[12px] bg-[#F6F6F7] px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-[15px] font-semibold text-[#1A1816]">{a.name}</div>
                      <div className="truncate text-[14px] text-[#68625A]">{svc.length ? svc.join(", ") : "No active authorization"}</div>
                    </div>
                    {a.orientedOn ? <Tag tone="ok">Oriented {dateIso(a.orientedOn)}</Tag> : <Tag tone="warn">Orientation pending</Tag>}
                    <Link href={`/clients/${a.personId}`} className="inline-flex items-center gap-0.5 text-[14px] text-[#68625A] hover:text-[#1A1816]">Open <ChevronRight className="size-3.5" aria-hidden /></Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        <Section title="Weekly schedule" action={<StaffAvailabilityButton staffId={id} schedule={schedule} hasAny={availability.length > 0} triggerClassName={LINK}>{availability.length ? "Edit availability" : "Add availability"}</StaffAvailabilityButton>}>
          {availability.length === 0 ? (
            <EmptyLine>No days recorded yet, so scheduling does not know when {s.firstName} is free.</EmptyLine>
          ) : (
            <ol className="grid grid-cols-[repeat(7,minmax(88px,1fr))] gap-1.5 overflow-x-auto pb-1 sm:grid-cols-7 sm:gap-2 sm:overflow-visible sm:pb-0">
              {days.map((w, d) => (
                <li key={d} className="min-w-0 rounded-[8px] bg-[#F6F6F7] px-1 py-2.5 text-center">
                  <div className="text-[13.5px] font-medium text-[#1A1816]">{WEEK[d]}</div>
                  {w.length === 0 ? <div className={cx("mt-1 text-[12.5px] text-[#8C857D]", MONO)}>Off</div>
                    : w.map((x) => <div key={x.id} className={cx("mt-1 truncate text-[12.5px] text-[#46413C]", MONO)}>{compactTime(x.startTime)}–{compactTime(x.endTime)}</div>)}
                </li>
              ))}
            </ol>
          )}
        </Section>

        <Section title="Recent shifts" action={notesTotal > 0 ? <Link href={`/staff/${id}?tab=visits`} className={LINK}>All {notesTotal} notes ›</Link> : undefined}>
          {recent.length === 0 ? (
            <EmptyLine>No shifts yet.</EmptyLine>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left">
                <tbody>
                  {recent.map((v) => {
                    const min = v.clockOutAt ? minutesBetween(v.clockInAt, v.clockOutAt) : null;
                    const sig = v.status === "in_progress" ? <Dot tone="accent">In progress</Dot> : v.status === "void" ? <Dot tone="muted">Void</Dot> : v.clientSignedAt ? <Dot tone="ok">Signed</Dot> : <Dot tone="warn">Unsigned</Dot>;
                    return (
                      <tr key={v.id} className="group">
                        <td className="whitespace-nowrap rounded-l-[8px] py-2.5 pl-3 pr-4 group-hover:bg-[#F6F6F7]"><NoteLink id={v.id} className={cx("text-[14px] text-[#1A1816] hover:underline", MONO)}>{chiDay(v.clockInAt)}</NoteLink></td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-[14px] font-medium text-[#1A1816] group-hover:bg-[#F6F6F7]">{v.client}</td>
                        <td className="w-full px-4 py-2.5 text-[14px] text-[#46413C] group-hover:bg-[#F6F6F7]">{shortService(labelForCode(v.serviceCode, v.modifiers))}</td>
                        <td className={cx("whitespace-nowrap px-4 py-2.5 text-right text-[14px] text-[#46413C] group-hover:bg-[#F6F6F7]", MONO)}>{min == null ? "open" : `${(min / 60).toFixed(1)} h`}</td>
                        <td className="whitespace-nowrap rounded-r-[8px] py-2.5 pl-4 pr-3 group-hover:bg-[#F6F6F7]">{sig}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      </div>

      <Rail label="About and actions">
        <AboutSection
          staffId={id}
          canEdit={canManageStaff}
          showPay={viewPay}
          ssn={viewPay ? <SsnField staffId={id} last4={s.ssnLast4} canReveal /> : undefined}
          v={{ firstName: s.firstName, lastName: s.lastName, dob: s.dob, gender: s.gender, npi: s.npi, umpi: s.umpi, active: s.active, title: s.title, hireDate: s.hireDate, phone: s.phone, email: s.email, address1: s.address1, address2: s.address2, city: s.city, state: s.state, zip: s.zip, payRate: s.payRate }}
        />

        <RailSection title="245D compliance" action={<Link href={`/staff/${id}?tab=compliance`} className={LINK}>Open file</Link>}>
          <div className={cx("text-[15px] font-semibold", satisfied < required ? "text-[#A62B2B]" : "text-[#1A1816]")}>{satisfied} of {required} required on file</div>
          {flagged.length > 0 && (
            <ul className="mt-2.5 space-y-1.5">
              {flagged.slice(0, 4).map((i) => {
                const bad = i.status !== "due_soon";
                const text = i.status === "missing" ? "Missing" : i.status === "undocumented" ? "No document" : i.status === "pending" ? "Pending" : i.due ? `${i.status === "overdue" ? "Overdue" : "Due"} ${dateIso(i.due)}` : "Due";
                return (
                  <li key={i.key}>
                    <Link href={`/staff/${id}?tab=compliance&item=${i.key}`} className={cx(CHIP_ROW, "flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-[#F2F1F0]")}>
                      <span className="min-w-0 truncate text-[14px] font-medium text-[#1A1816]">{i.label}</span>
                      <Tag tone={bad ? "danger" : "warn"}>{text}</Tag>
                    </Link>
                  </li>
                );
              })}
              {flagged.length > 4 && <li className="px-1 text-[13px] text-[#68625A]">and {flagged.length - 4} more in the file</li>}
            </ul>
          )}
        </RailSection>

        <RailSection title="Quick actions">
          <div className="space-y-1.5">
            <ManageAssignments staffId={id} assignments={assignments} candidates={candidates} triggerClassName={ROW_ACTION}>
              <span>Assign or orient client</span><ChevronRight className="size-4 text-[#8C857D]" aria-hidden />
            </ManageAssignments>
            <StaffAvailabilityButton staffId={id} schedule={schedule} hasAny={availability.length > 0} triggerClassName={ROW_ACTION}>
              <span>Edit weekly schedule</span><ChevronRight className="size-4 text-[#8C857D]" aria-hidden />
            </StaffAvailabilityButton>
            <Link href={`/staff/${id}?tab=compliance&item=annual_training&record=1`} className={ROW_ACTION}>
              <span>Record 245D training</span><ChevronRight className="size-4 text-[#8C857D]" aria-hidden />
            </Link>
            {viewPay && (
              <Link href={`/staff/${id}?tab=pay`} className={ROW_ACTION}>
                <span>Review pay period{payReady != null && <span className={cx("ml-1 font-normal text-[#68625A]", MONO)}>({fmtMoney(payReady)})</span>}</span><ChevronRight className="size-4 text-[#8C857D]" aria-hidden />
              </Link>
            )}
          </div>
        </RailSection>
      </Rail>
    </div>
  );
}
