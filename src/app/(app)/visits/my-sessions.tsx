import Link from "next/link";
import { getPayRules } from "@/db/pay-queries";
import { listVisits, staffPeriodTotals } from "@/db/queries";
import { cx } from "@/components/kit";
import { currentPayPeriod } from "@/lib/pay-period";
import { ratioFor, serviceShort } from "@/lib/note-fields";
import { VisitSheet } from "./record/visit-sheet";

const SOFT = "bg-[#f8fafc]";
const MONO = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";
const time = (d: Date) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }).format(d);
const short = (d: Date) => time(d).replace(" AM", "a").replace(" PM", "p");
const dayLabel = (d: Date) => new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Chicago" }).format(d).replace(",", "");
const isToday = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(d) === new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());

/**
 * What a caregiver sees instead of the notes reader (user, Oct 8, 2026; restyled Dec 9, 2026): the
 * pay period's totals and only the notes that still need something from them. Signed notes are not
 * browsable here: a past note is exactly what could be pasted into a new one.
 */
export async function MySessions({ staffId, openVisit }: { staffId: string; openVisit: string | null }) {
  const period = currentPayPeriod(await getPayRules());
  const [totals, recent] = await Promise.all([
    staffPeriodTotals(staffId, period.start, period.end),
    listVisits({ staffId, limit: 100 }),
  ]);
  const needsAction = recent.filter(({ visit: v }) =>
    v.status === "in_progress" || v.returnedAt != null || (v.status === "completed" && !v.clientSignedAt),
  );
  const tiles = [
    { label: "Sessions", value: String(totals.visits) },
    { label: "Hours", value: `${(Math.round(totals.minutes / 6) / 10).toFixed(1)} h` },
    { label: "Units (15 min)", value: String(totals.units) },
  ];
  return (
    <div className="mx-auto w-full max-w-[1140px]">
      {openVisit && <VisitSheet id={openVisit} />}
      <header className="mb-6 flex items-start gap-4">
        <div className="mr-auto">
          <h1 className="text-[28px] leading-tight">My sessions</h1>
          <p className="mt-1 text-[15px] text-muted-foreground">Pay period: {period.label}</p>
        </div>
        <Link href="/clock" className="flex h-10 items-center rounded-lg bg-primary px-4 text-[14.5px] font-medium text-primary-foreground hover:bg-primary-hover">+ Start visit</Link>
      </header>

      <div className="mb-8 grid gap-3 sm:grid-cols-3">
        {tiles.map((t) => (
          <div key={t.label} className={cx("rounded-xl px-5 py-4", SOFT)}>
            <div className="text-[14.5px] text-muted-foreground">{t.label}</div>
            <div className={cx("mt-1 text-[28px] font-semibold text-text-strong", MONO)}>{t.value}</div>
          </div>
        ))}
      </div>

      <h2 className="mb-3 text-[16px] font-medium text-text-strong">Needs something from you</h2>
      {needsAction.length === 0 ? (
        <p className={cx("rounded-xl px-5 py-6 text-center text-[14.5px] text-muted-foreground", SOFT)}>Nothing waiting. Finished notes live with the office.</p>
      ) : (
        <ul className="grid gap-2">
          {needsAction.map(({ visit: v, personFirst, personLast }) => {
            const service = `${serviceShort(v.serviceCode, v.modifiers)}, ${ratioFor(v.modifiers)}`;
            const live = v.status === "in_progress";
            const when = live
              ? `Clocked in ${isToday(v.clockInAt) ? "today" : dayLabel(v.clockInAt)} at ${time(v.clockInAt)}`
              : `${dayLabel(v.clockInAt)}, ${short(v.clockInAt)}${v.clockOutAt ? ` – ${short(v.clockOutAt)}` : ""}`;
            return (
              <li key={v.id} className={cx("flex flex-wrap items-center gap-3 rounded-xl px-5 py-3.5", SOFT)}>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="text-[16px] font-semibold text-text-strong">{personFirst} {personLast}</span>
                    <span className="text-[14.5px] text-muted-foreground">{service}</span>
                  </div>
                  <div className={cx("mt-0.5 text-[14px] text-muted-foreground", MONO)}>{when}</div>
                </div>
                {live ? (
                  <>
                    <span className="rounded-full bg-ok-soft px-2.5 py-0.5 text-[13.5px] font-medium text-ok">In progress</span>
                    <Link href="/clock" className="flex h-9 items-center rounded-lg bg-primary px-3.5 text-[14px] font-medium text-primary-foreground hover:bg-primary-hover">Finish &amp; clock out</Link>
                  </>
                ) : v.returnedAt ? (
                  <>
                    <span className="rounded-full bg-danger-soft px-2.5 py-0.5 text-[13.5px] font-medium text-danger">Returned</span>
                    <Link href={`/visits?visit=${v.id}`} scroll={false} className="flex h-9 items-center rounded-lg border border-line bg-card px-3.5 text-[14px] font-medium hover:bg-hover">Fix note</Link>
                  </>
                ) : (
                  <>
                    <span className="rounded-full bg-warn-soft px-2.5 py-0.5 text-[13.5px] font-medium text-warn">Awaiting signature</span>
                    <Link href={`/visits?visit=${v.id}`} scroll={false} className="flex h-9 items-center rounded-lg border border-line bg-card px-3.5 text-[14px] font-medium hover:bg-hover">Get signature</Link>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-4 text-[14.5px] text-muted-foreground">Completed and signed notes are archived with the office. Every note is written fresh during the visit.</p>
    </div>
  );
}
