import Link from "next/link";
import { ChevronDown, ChevronRight } from "lucide-react";
import { cx } from "@/components/kit";
import { MANUAL_LABEL, type CaregiverPayView, type ShiftPayRow } from "@/lib/caregiver-pay-view";
import { fmtMoney } from "@/lib/format";

/**
 * My Hub's shift-by-shift pay (Dec 14, 2026). Server-rendered, no client JS: held shifts are always
 * listed first, ready ones fold behind a toggle once the period has more than four shifts. Healthy rows
 * stay muted text; only a shift that needs the caregiver earns an amber pill and a one-tap action.
 */

const day = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const dayOf = (iso: string) => day.format(new Date(`${iso}T12:00:00Z`));
const hrs = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function PayStatusStrip({ view, showPay }: { view: CaregiverPayView; showPay: boolean }) {
  if (!view.rows.length) return null;
  const { ready, held } = view;
  const readyText = ready.count === 0 ? "None yet" : [plural(ready.count, "shift"), `${hrs(ready.hours)} hrs`, showPay ? fmtMoney(ready.pay) : null].filter(Boolean).join(", ");
  return (
    <div className="mt-3 space-y-2">
      <div className="flex items-baseline justify-between gap-3 text-[14px] tabular-nums">
        <span className="text-[#68625A]">Ready for payroll</span>
        <span className="text-right text-[#1A1816]">{readyText}</span>
      </div>
      {held.actionableCount > 0 && (
        <div className="flex items-center justify-between gap-3 text-[14px]">
          <span className="text-[#68625A]">Needs your action</span>
          <a href="#held-shifts" className="press inline-flex min-h-11 items-center rounded-full bg-[#FCF6EC] px-3 text-[13px] font-medium text-[#9A5B13] tabular-nums">
            {plural(held.actionableCount, "shift")}{showPay ? `, ${fmtMoney(held.actionablePay)} held` : " held"}
          </a>
        </div>
      )}
    </div>
  );
}

function Row({ r, showPay }: { r: ShiftPayRow; showPay: boolean }) {
  const amount = showPay && r.pay != null ? fmtMoney(r.pay) : null;
  return (
    <li className="flex min-h-[56px] items-start gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium text-[#68625A] tabular-nums">{dayOf(r.date)}</div>
        <div className="truncate text-[16px] font-semibold text-[#1A1816]">{r.clientName}</div>
        <div className="truncate text-[14px] text-[#68625A] tabular-nums">
          {r.hours == null ? "In progress" : `${hrs(r.hours)} hrs`}
          {r.overtimeHours > 0 && <span className="ml-1.5 rounded-[6px] bg-[#F6F6F7] px-1.5 py-0.5 text-[13px] text-[#1A1816]">+{hrs(r.overtimeHours)} OT</span>}
        </div>
        <div className="truncate text-[14px] text-[#68625A]">{r.serviceLabel}</div>
        {r.manual && <div className="mt-0.5 text-[13px] text-[#9A5B13]">{MANUAL_LABEL}</div>}
        {r.state !== "ready" && r.actionLabel && (
          r.actionHref ? (
            <Link href={r.actionHref} scroll={false} className={cx("press mt-2 inline-flex min-h-11 items-center gap-1 rounded-full px-3.5 text-[14px] font-medium",
              r.state === "in_progress" ? "bg-[#FBF1F1] text-[#A62B2B]" : "bg-[#FCF6EC] text-[#9A5B13]")}>
              {r.actionLabel}<ChevronRight aria-hidden className="size-4" />
            </Link>
          ) : (
            <div className="mt-1.5 text-[13px] text-[#9A5B13]">{r.actionLabel}</div>
          )
        )}
      </div>
      <div className="shrink-0 pt-[18px] text-right tabular-nums">
        {amount && <div className="text-[15px] font-semibold text-[#1A1816]">{amount}</div>}
        <div className={cx("text-[13px]", r.state === "ready" ? "text-[#68625A]" : "font-medium text-[#9A5B13]")}>{r.state === "ready" ? "Ready" : "Held"}</div>
      </div>
    </li>
  );
}

export function ShiftPayList({ view, showPay }: { view: CaregiverPayView; showPay: boolean }) {
  if (!view.rows.length) return <p className="mt-2 text-[15px] text-[#68625A]">No shifts in this pay period yet.</p>;
  const held = view.rows.filter((r) => r.state !== "ready");
  const ready = view.rows.filter((r) => r.state === "ready");
  const fold = view.rows.length > 4;
  return (
    <div className="mt-1">
      {held.length > 0 && (
        <ul id="held-shifts" className="scroll-mt-24 divide-y divide-[#F0EEEA]" aria-label="Shifts on hold">
          {held.map((r) => <Row key={r.visitId} r={r} showPay={showPay} />)}
        </ul>
      )}
      {ready.length > 0 && (fold ? (
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between text-[14px] font-medium text-[#1A1816] [&::-webkit-details-marker]:hidden">
            {`Show ${plural(ready.length, "ready shift")}`}
            <ChevronDown aria-hidden className="size-4 text-[#68625A] transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" />
          </summary>
          <ul className="divide-y divide-[#F0EEEA]" aria-label="Ready shifts">{ready.map((r) => <Row key={r.visitId} r={r} showPay={showPay} />)}</ul>
        </details>
      ) : (
        <ul className={cx("divide-y divide-[#F0EEEA]", held.length > 0 && "border-t border-[#F0EEEA]")} aria-label="Ready shifts">{ready.map((r) => <Row key={r.visitId} r={r} showPay={showPay} />)}</ul>
      ))}
    </div>
  );
}
