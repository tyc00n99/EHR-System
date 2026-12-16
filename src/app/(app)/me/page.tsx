import Link from "next/link";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { cx } from "@/components/kit";
import { getOvertimeRules, getPayRules, listEvvFlagsForVisits, listPayNotes, listPayRates } from "@/db/pay-queries";
import { getStaff, listAssignmentsForStaff, listCredentials, listShifts } from "@/db/queries";
import { requireUser } from "@/lib/auth";
import { evaluateCompliance, type ComplianceItem } from "@/lib/credentials";
import { labelForCode } from "@/lib/hcpcs";
import { computePay, workweekStart } from "@/lib/pay";
import { chicagoDate, recentPayPeriods } from "@/lib/pay-period";
import { caregiverShiftPayRows } from "@/lib/caregiver-pay-view";
import { VisitSheet } from "../visits/record/visit-sheet";
import { PayStatusStrip, ShiftPayList } from "./pay-breakdown";
import { fmtDate, fmtMoney, fromLocalInput } from "@/lib/format";
import { shortService } from "@/lib/short-service";
import { PasswordForm } from "./password-form";
import { SignatureStyleCard } from "./signature-style-card";
import { UploadCard } from "./upload-card";
import { signatureStyleOf } from "@/lib/signature-styles";

export const metadata = { title: "My Hub" };

/**
 * My Hub (Dec 11, 2026): the caregiver's own page on the phone, Option 1W. Who you are, this pay
 * period's hours against the 80-hour line, the next shifts with a one-tap Start, and only the
 * compliance items that need you at the top. Healthy items stay quiet muted text, never green.
 * Desktop splits into two columns; the phone flows down above the tab bar.
 */

const ROLE = { admin: "Administrator", supervisor: "Supervisor", dsp: "DSP" } as const;
const IDENT = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";
const CARD = "rounded-[16px] bg-white shadow-[var(--shadow-card)]";
const INSET = "rounded-[16px] bg-[#F6F6F7]";
const LABEL = "text-[12px] font-semibold uppercase tracking-[0.08em] text-[#68625A]";
const CAP_HOURS = 80;
const DAY_MS = 86_400_000;
/** How many earlier pay periods a caregiver can step back to. */
const PERIODS_BACK = 4;

const hm = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "America/Chicago" });
const dayLabel = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Chicago" });
const short = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const sd = (iso: string) => short.format(new Date(`${iso}T12:00:00Z`));
const hrs = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

const RANK: Record<ComplianceItem["status"], number> = { overdue: 0, missing: 1, due_soon: 2, ok: 3 };

function dueText(i: ComplianceItem, today: string): string {
  if (i.status === "missing") return "Missing";
  if (!i.due) return i.status === "ok" ? "Current" : "Due";
  const days = Math.round((Date.parse(`${i.due}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / DAY_MS);
  if (i.status === "overdue") return days === 0 ? "Due today" : `Overdue ${Math.abs(days)}d`;
  if (i.status === "due_soon") return days === 0 ? "Due today" : `Due in ${days}d`;
  return "Current";
}

function Pill({ tone, children }: { tone: "warn" | "danger" | "quiet"; children: React.ReactNode }) {
  if (tone === "quiet") return <span className="shrink-0 text-[14px] text-[#68625A] tabular-nums">{children}</span>;
  return <span className={cx("inline-flex h-7 shrink-0 items-center rounded-full px-2.5 text-[13px] font-medium tabular-nums", tone === "warn" ? "bg-[#FCF6EC] text-[#9A5B13]" : "bg-[#FBF1F1] text-[#A62B2B]")}>{children}</span>;
}

export default async function MePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const user = await requireUser();
  const s = user.staffId ? await getStaff(user.staffId) : null;
  const name = user.staffName ?? user.email;
  const initials = name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  const today = chicagoDate(new Date());

  if (!s) {
    return (
      <div className="mx-auto w-full max-w-[460px] space-y-5">
        <h1 className="font-display text-[28px] font-medium text-[#1A1816]">{name}</h1>
        <p className="text-[15px] text-[#68625A]">This login is not linked to a staff record, so there are no shifts or pay to show.</p>
        <details className={cx(CARD, "group p-4")}><summary className="flex min-h-12 cursor-pointer list-none items-center justify-between text-[15px] font-semibold">Change password<ChevronDown className="size-4 transition-transform group-open:rotate-180" /></summary><div className="mt-3"><PasswordForm /></div></details>
      </div>
    );
  }

  const [credentials, assignments, rules, ot, rateRows] = await Promise.all([listCredentials(s.id), listAssignmentsForStaff(s.id), getPayRules(), getOvertimeRules(), listPayRates(s.id)]);
  // ?period= picks one of the current and last few periods; anything else falls back to the current one.
  const periods = recentPayPeriods(PERIODS_BACK + 1, rules);
  const wanted = typeof sp.period === "string" ? sp.period : "";
  const found = periods.findIndex((p) => p.startDate <= wanted && wanted <= p.endDate);
  const periodIndex = found >= 0 ? found : periods.length - 1;
  const period = periods[periodIndex];
  const isCurrent = periodIndex === periods.length - 1;
  const periodHref = (i: number) => (i === periods.length - 1 ? "/me" : `/me?period=${periods[i].startDate}`);
  const openVisit = typeof sp.visit === "string" ? sp.visit : null;
  const notes = await listPayNotes(s.id, fromLocalInput(`${workweekStart(period.startDate, ot.workweekStartDay)}T00:00`), period.end);
  const rates = rateRows.length ? rateRows.map((r) => ({ rate: Number(r.rate), effectiveFrom: r.effectiveFrom })) : [{ rate: Number(s.payRate ?? 0), effectiveFrom: s.hireDate }];
  const pay = computePay({ notes, period, rates, rules: ot, exempt: s.overtimeExempt });
  const worked = pay.total.hours;
  const rateKnown = rates.some((r) => r.rate > 0);
  const showPay = rateKnown && pay.total.pay > 0;
  const evv = await listEvvFlagsForVisits(s.id, pay.lines.map((l) => l.note.id));
  const view = caregiverShiftPayRows(pay, { evvByVisitId: evv, noteHref: (id) => `${periodHref(periodIndex)}${isCurrent ? "?" : "&"}visit=${id}` });
  const remaining = Math.max(0, CAP_HOURS - worked);

  const now = new Date();
  const shifts = (await listShifts(new Date(now.getTime() - 12 * 3_600_000), new Date(now.getTime() + 14 * DAY_MS), { staffId: s.id }))
    .filter((r) => (r.shift.status === "scheduled" || r.shift.status === "in_progress") && r.shift.endAt.getTime() > now.getTime())
    .slice(0, 6);

  const active = assignments.filter((a) => a.assignment.active);
  const items = evaluateCompliance(s.hireDate, credentials).sort((a, b) => RANK[a.status] - RANK[b.status]);
  const orientations = active.map((a) => ({ id: a.assignment.id, label: `${a.person.preferredName || a.person.firstName} ${a.person.lastName} Orientation`, done: Boolean(a.assignment.orientedOn), on: a.assignment.orientedOn }));
  const exceptions = items.filter((i) => i.status !== "ok").length + orientations.filter((o) => !o.done).length;
  const idLabel = s.npi ? "NPI" : "UMPI";
  const idValue = s.npi ?? s.umpi;

  const header = (
    <header className="flex items-center gap-3.5">
      <span aria-hidden className="flex size-14 shrink-0 items-center justify-center rounded-full bg-[#231F1D] text-[18px] font-semibold text-white">{initials}</span>
      <div className="min-w-0">
        <h1 className="truncate font-display text-[28px] font-medium leading-[1.1] tracking-[-0.01em] text-[#1A1816]">{name}</h1>
        <div className="mt-1 flex items-center gap-2 text-[14px] text-[#68625A]">
          <span>{ROLE[user.role]}</span>
          {idValue && <span className={cx(IDENT, "rounded-[6px] bg-[#F6F6F7] px-2 py-0.5 text-[13px] font-medium text-[#1A1816]")}>{idLabel} {idValue}</span>}
        </div>
      </div>
    </header>
  );

  const payCard = (
    <section className={cx(INSET, "px-5 py-4")} aria-label="Pay period">
      <div className="flex items-center justify-between gap-2">
        <span className={LABEL}>Pay period</span>
        <span className="flex items-center gap-0.5 text-[14px] text-[#68625A] tabular-nums">
          {periodIndex > 0 ? <Link href={periodHref(periodIndex - 1)} aria-label="Previous pay period" className="press -my-2 inline-flex size-11 items-center justify-center rounded-full text-[#1A1816]"><ChevronLeft aria-hidden className="size-4" /></Link> : <span aria-hidden className="inline-flex size-11 items-center justify-center text-[#C9C4BD]"><ChevronLeft className="size-4" /></span>}
          <span className="whitespace-nowrap">{sd(period.startDate)} – {sd(period.endDate)}</span>
          {!isCurrent ? <Link href={periodHref(periodIndex + 1)} aria-label="Next pay period" className="press -my-2 inline-flex size-11 items-center justify-center rounded-full text-[#1A1816]"><ChevronRight aria-hidden className="size-4" /></Link> : <span aria-hidden className="inline-flex size-11 items-center justify-center text-[#C9C4BD]"><ChevronRight className="size-4" /></span>}
        </span>
      </div>
      {!isCurrent && <div className="-mt-1 text-right"><Link href="/me" className="text-[13px] font-medium text-[#8F3F29] underline-offset-2 hover:underline">Back to current</Link></div>}
      <div className="mt-2 flex items-baseline justify-between gap-3">
        <span className="text-[34px] font-semibold leading-none tracking-[-0.02em] text-[#1A1816] tabular-nums">{hrs(worked)} hrs</span>
        {showPay && <span className="text-[15px] font-semibold text-[#1A1816] tabular-nums">{fmtMoney(pay.total.pay)} est.</span>}
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-white" role="progressbar" aria-valuemin={0} aria-valuemax={CAP_HOURS} aria-valuenow={Math.round(worked * 10) / 10} aria-label="Hours toward the 80-hour line">
        <div className="h-full origin-left rounded-full bg-[#231F1D]" style={{ transform: `scaleX(${Math.min(1, worked / CAP_HOURS)})` }} />
      </div>
      <p className="mt-2 text-[13px] text-[#68625A] tabular-nums">{remaining > 0 ? `${hrs(remaining)} hrs remaining before ${CAP_HOURS.toFixed(1)} hr cap` : `At or past the ${CAP_HOURS.toFixed(1)} hr cap`}</p>
      <PayStatusStrip view={view} showPay={rateKnown} />
    </section>
  );

  const payShiftsCard = (
    <section className={cx(CARD, "px-4 py-4")} aria-label="Shifts this pay period">
      <div className={LABEL}>Shifts this pay period</div>
      <ShiftPayList view={view} showPay={rateKnown} />
    </section>
  );

  const shiftsCard = (
    <section className={cx(CARD, "px-4 py-4")} aria-label="Upcoming shifts">
      <div className={LABEL}>Upcoming shifts</div>
      {shifts.length === 0 ? (
        <p className="mt-2 text-[15px] text-[#68625A]">Nothing scheduled in the next two weeks.</p>
      ) : (
        <ul className="mt-1">
          {shifts.map((r) => {
            const isToday = chicagoDate(r.shift.startAt) === today;
            const svc = shortService(labelForCode(r.serviceCode, r.modifiers));
            return (
              <li key={r.shift.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2 text-[13px] tabular-nums">
                    <span className={cx("font-semibold uppercase tracking-[0.06em]", isToday ? "text-[#8F3F29]" : "text-[#68625A]")}>{isToday ? "Today" : dayLabel.format(r.shift.startAt)}</span>
                    <span className="text-[#1A1816]">{hm.format(r.shift.startAt)} – {hm.format(r.shift.endAt)}</span>
                  </div>
                  <div className="mt-0.5 truncate text-[16px] font-semibold text-[#1A1816]">{r.personFirst} {r.personLast}</div>
                  <div className="truncate text-[14px] text-[#68625A]">{svc}</div>
                </div>
                {isToday && (
                  <Link href={`/clock?personId=${r.shift.personId}`} className="press dsp-cta inline-flex h-11 shrink-0 items-center rounded-[12px] px-4 text-[15px] font-semibold">
                    {r.shift.status === "in_progress" ? "Open shift" : "Start shift"}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );

  const complianceCard = (
    <section className={cx(CARD, "px-4 py-4")} aria-label="My compliance">
      <div className={LABEL}>My compliance</div>
      <ul className="mt-1">
        {items.map((i) => (
          <li key={i.type} className="flex min-h-11 items-center justify-between gap-3 py-1.5">
            <span className="min-w-0 text-[15px] text-[#1A1816]">{i.label}</span>
            <Pill tone={i.status === "ok" ? "quiet" : i.status === "due_soon" ? "warn" : "danger"}>{dueText(i, today)}</Pill>
          </li>
        ))}
        {orientations.map((o) => (
          <li key={o.id} className="flex min-h-11 items-center justify-between gap-3 py-1.5">
            <span className="min-w-0 text-[15px] text-[#1A1816]">{o.label}</span>
            <Pill tone={o.done ? "quiet" : "warn"}>{o.done ? "Signed" : "Pending"}</Pill>
          </li>
        ))}
      </ul>
      <p className="mt-2 flex items-center gap-2 text-[13px] text-[#68625A]">
        {exceptions === 0 && <span aria-hidden className="size-1.5 rounded-full bg-[#2F6B4F]" />}
        {exceptions === 0
          ? active.length ? `All ${active.length} assigned ${active.length === 1 ? "client" : "clients"} up to date` : "Everything is up to date"
          : `${exceptions} ${exceptions === 1 ? "item needs" : "items need"} your attention. Your supervisor records these.`}
      </p>
    </section>
  );

  const fields: [string, React.ReactNode][] = [
    [idLabel, idValue ? <span className={IDENT}>{idValue}</span> : "Not on file"],
    ["Phone", s.phone || "Not on file"],
    ["Email", s.email || user.email],
    ["Address", [s.address1, s.address2, `${s.city}, ${s.state} ${s.zip}`].filter(Boolean).join(", ")],
    ["Hired", <span key="h" className="tabular-nums">{fmtDate(s.hireDate)}</span>],
    ["Born", <span key="b" className="tabular-nums">{fmtDate(s.dob)}</span>],
  ];
  const profileCard = (
    <details className={cx(CARD, "group px-4 py-1")}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between text-[15px] font-semibold text-[#1A1816] [&::-webkit-details-marker]:hidden">
        Profile and security
        <ChevronDown aria-hidden className="size-4 text-[#68625A] transition-transform duration-200 group-open:rotate-180" />
      </summary>
      <dl className="pb-2">
        {fields.map(([k, v]) => (
          <div key={k} className="grid grid-cols-[96px_1fr] gap-3 py-2 text-[15px]">
            <dt className="text-[#68625A]">{k}</dt><dd className="min-w-0 break-words text-[#1A1816]">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="pb-3 text-[13px] text-[#68625A]">Ask an administrator to change these.</p>
      <div className="mb-4 rounded-[14px] bg-[#F6F6F7] p-4">
        <div className="mb-3 text-[15px] font-semibold text-[#1A1816]">Change password</div>
        <PasswordForm />
      </div>
    </details>
  );

  return (
    <div className="mx-auto w-full max-w-[460px] lg:max-w-[980px]">
      {header}
      <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start lg:gap-6">
        <div className="grid min-w-0 grid-cols-1 gap-4">{payCard}{payShiftsCard}{shiftsCard}</div>
        <div className="grid min-w-0 grid-cols-1 gap-4">{complianceCard}<UploadCard open={sp.upload === "1"} options={items.filter((i) => i.status !== "ok").map((i) => ({ type: i.type, label: i.label }))} />{profileCard}</div>
      </div>
      <div className="mt-4 lg:mt-6"><SignatureStyleCard name={`${s.firstName} ${s.lastName}`} initial={signatureStyleOf(s.signatureStyle)} /></div>
      <p className="mt-6 text-center text-[12px] text-[#8C857D]">Estimated gross pay before taxes and deductions. Final pay is confirmed on your payroll stub.</p>
      {openVisit && <VisitSheet id={openVisit} />}
    </div>
  );
}
