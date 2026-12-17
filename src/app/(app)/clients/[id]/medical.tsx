"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { ChevronLeft, ChevronRight, MoreHorizontal, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button, Field, FormError, Input, Select, Textarea, cx } from "@/components/kit";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { ActionState } from "@/lib/validation";
import { createMedication, deleteMedication, setMedicationActive, updateMedication } from "../goal-actions";
import { recordMedAdmin, undoMedAdmin } from "../../visits/record-actions";
import { setMedicationSupport } from "../actions";
import { DateInput } from "@/components/date-input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export interface MedView { id: string; name: string; dose: string; route: string; frequency: string; times: string[]; instructions: string | null; prescriber: string | null; startDate: string; endDate: string | null; active: boolean }
export interface AdminView { medicationId: string; date: string; time: string; status: "given" | "refused" | "held" | "missed"; note: string | null; by: string; byName: string; at?: string | null }

type Status = AdminView["status"];
const STATUSES = ["given", "refused", "held", "missed"] as const;
const LETTER: Record<Status, string> = { given: "G", refused: "R", held: "H", missed: "M" };
const LABEL: Record<Status, string> = { given: "Given", refused: "Refused", held: "Held", missed: "Missed" };
/** What each mark means, shown from the legend on hover or tap (user, Sept 29, 2026). */
const MEANING: Record<Status | "unrecorded", { title: string; body: string }> = {
  given: { title: "Given", body: "The dose was given as scheduled." },
  refused: { title: "Refused", body: "The person said no. Offer again if the instructions allow, and note what they said." },
  held: { title: "Held", body: "Staff did not give the dose on purpose, because the instructions say to skip it in this situation \u2014 for example \u201chold if blood sugar under 70\u201d or a prescriber\u2019s order. Note the reason, such as the reading." },
  missed: { title: "Missed", body: "The dose was due and was not given, and nobody decided to skip it. This is a medication error: tell the supervisor." },
  unrecorded: { title: "Unrecorded", body: "The dose was due and nothing has been charted yet. Record what happened \u2014 given, refused, held, or missed." },
};
/** Tile tints (user's spec, Dec 9, 2026). */
const TILE: Record<Status, string> = {
  given: "bg-[#EBF4EF] text-[#2F6B4F]",
  refused: "bg-[#fef3c7] text-[#9A5B13]",
  held: "bg-[#fef9c3] text-[#a16207]",
  missed: "bg-[#ffe4e6] text-[#be123c]",
};
const INK: Record<Status, string> = { given: "text-[#2F6B4F]", refused: "text-[#9A5B13]", held: "text-[#a16207]", missed: "text-[#be123c]" };
const DOT: Record<Status, string> = { given: "bg-[#2F6B4F]", refused: "bg-[#9A5B13]", held: "bg-[#a16207]", missed: "bg-[#be123c]" };
/** Status buttons in the inspector: Given wears the selected-slot sage, the rest their tile tint. */
const CHOSEN: Record<Status, string> = { given: "border-[#196148] bg-[#E3F1EB] text-[#196148]", refused: cx(TILE.refused, "border-current"), held: cx(TILE.held, "border-current"), missed: cx(TILE.missed, "border-current") };
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONO = "tabular-nums";
/** Press feedback for anything clickable on this tab; still under reduced motion. */
const PRESS = "active:scale-[0.98] motion-reduce:active:scale-100";
/** Hover tints only where a real pointer hovers. */
const HOVER_FINE = "[@media(hover:hover)_and_(pointer:fine)]";

const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysInMonth = (month: string) => { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const fmtUtc = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...o, timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
/** "22:15" → "10:15 PM": the one way a scheduled time is written on this tab (Dec 17, 2026). */
const longTime = (t: string) => { const [h, m] = t.split(":").map(Number); if (Number.isNaN(h)) return t; return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`; };
/** House shorthand everywhere on this tab: "with" is w/, "without" is w/o (user, Dec 9, 2026). */
const shorthand = (s: string) => s.replace(/\bwithout\b/gi, "w/o").replace(/\bwith\b/gi, "w/").replace(/\bindividualized home supports?\b/gi, "IHS");
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
/** "Oral, twice daily w/ meals": the route, then the frequency as a phrase rather than a label. */
const regimen = (m: MedView) => {
  const f = shorthand(m.frequency.trim());
  const phrase = /^[A-Z][a-z]/.test(f) ? f[0].toLowerCase() + f.slice(1) : f;
  return [cap(m.route), phrase].filter(Boolean).join(", ");
};
/** "Dec 14–17", or "Dec 17" for one day: the dates are always inside one month here. */
const dayRange = (from: string, to: string) => {
  const mon = fmtUtc(from, { month: "short" });
  return from === to ? `${mon} ${Number(from.slice(8))}` : `${mon} ${Number(from.slice(8))}\u2013${Number(to.slice(8))}`;
};

type Pick = { med: MedView; date?: string; time?: string; current?: AdminView };
type Slot = { med: MedView; time: string; date: string };

/**
 * The MAR (Dec 17, 2026, Tycoon's 10-of-10 kit): one week framed in a white bordered card like
 * Overview, Programming and Notes. A past dose nobody charted is an amber dashed ring, today's is a
 * neutral dashed ring in the rose-tinted today column, the future is a quiet dash. Clicking a dose
 * opens the inspector beside the grid; after Record dose the selection moves on to the next dose
 * still unrecorded, with an Undo toast, so several missed days are charted in a row.
 */
export function Medical({ personId, meds, admins, week, weekLabel, month, monthLabel, prevHref, nextHref, thisWeekHref, manage, canRecord, today }: { personId: string; meds: MedView[]; admins: AdminView[]; week: string; weekLabel: string; month: string; monthLabel: string; prevHref: string; nextHref: string; thisWeekHref: string | null; manage: boolean; canRecord: boolean; today: string }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const [pick, setPick] = useState<Pick | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<MedView | null>(null);
  const [showRetired, setShowRetired] = useState(false);
  const [pending, start] = useTransition();
  const active = meds.filter((m) => m.active);
  const retired = meds.filter((m) => !m.active);
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;
  // Month to date when this is the current month, the whole month when it is past.
  const last = today < monthEnd ? today : monthEnd;
  const current = today >= monthStart && today <= monthEnd;
  const scopeLabel = today < monthStart ? monthLabel.split(" ")[0] : current ? `${fmtUtc(monthStart, { month: "short" })} 1\u2013${Number(today.slice(8))}` : fmtUtc(monthStart, { month: "short" });
  const inScope = admins.filter((a) => a.date >= monthStart && a.date <= last);
  const stats = inScope.reduce((a, x) => ((a[x.status] = (a[x.status] ?? 0) + 1), a), {} as Record<Status, number>);

  const scheduled = (m: MedView, date: string) => date >= m.startDate && (m.endDate == null || date <= m.endDate);
  const adminAt = (medId: string, date: string, time: string) => admins.find((x) => x.medicationId === medId && x.date === date && x.time === time);
  /** Doses asked for in scope so far (through today), for the "n/N" column. */
  const dueInScope = (m: MedView) => { let n = 0; for (let d = monthStart; d <= last; d = addDays(d, 1)) if (scheduled(m, d)) n++; return n; };

  // Doses due in scope, through today, that nobody has charted. This is what reconciles "9/17" with
  // "0 missed": the gap is unrecorded doses, which the footer now names (Dec 17, 2026).
  const unrecordedDates: string[] = [];
  if (today >= monthStart) {
    for (const m of active) for (const t of m.times) for (let d = monthStart; d <= last; d = addDays(d, 1)) {
      if (scheduled(m, d) && !adminAt(m.id, d, t)) unrecordedDates.push(d);
    }
  }
  unrecordedDates.sort();

  /** Every dose in this week that is due by today and not charted, row by row (med, then time), then by day. */
  const openSlots: Slot[] = active.flatMap((m) => m.times.flatMap((t) => days.filter((d) => d <= today && scheduled(m, d) && !adminAt(m.id, d, t)).map((d) => ({ med: m, time: t, date: d }))));
  /** The next dose to chart after this one: later days of the same row first, then the next rows, then wrap round. */
  const nextSlot = (medId: string, time: string, date: string): Slot | null => {
    const rest = openSlots.filter((s) => !(s.med.id === medId && s.time === time && s.date === date));
    const rowKey = (s: { medId: string; time: string }) => active.findIndex((m) => m.id === s.medId) * 100 + (active.find((m) => m.id === s.medId)?.times.indexOf(s.time) ?? 0);
    const here = rowKey({ medId, time });
    const after = rest.find((s) => { const k = rowKey({ medId: s.med.id, time: s.time }); return k > here || (k === here && s.date > date); });
    return after ?? rest[0] ?? null;
  };

  // Keep the sheet in step with the record after a save re-renders the page.
  const livePick = pick && pick.date && pick.time ? { ...pick, current: adminAt(pick.med.id, pick.date, pick.time) } : pick;

  const record = (status: Status, note: string) => {
    if (!livePick?.date || !livePick.time) return;
    const { med, date, time } = livePick;
    const previous = livePick.current ? { status: livePick.current.status, note: livePick.current.note } : null;
    start(async () => {
      const fd = new FormData(); fd.set("medicationId", med.id); fd.set("personId", personId); fd.set("scheduledDate", date); fd.set("scheduledTime", time); fd.set("status", status); if (note) fd.set("note", note);
      const r = await recordMedAdmin({}, fd);
      if (r.errors || r.message !== "Recorded.") { toast.error(r.message ?? "The dose could not be saved."); return; }
      // A new entry moves on to the next unrecorded dose; an update stays put so it can be read back.
      if (!previous) { const next = nextSlot(med.id, time, date); if (next) setPick({ med: next.med, date: next.date, time: next.time }); }
      const when = `${fmtUtc(date, { weekday: "short", month: "short", day: "numeric" })}, ${longTime(time)}`;
      toast.success(`${med.name} ${previous ? "updated" : `marked ${LABEL[status].toLowerCase()}`}`, {
        description: when,
        action: {
          label: "Undo",
          onClick: () => start(async () => {
            const u = await undoMedAdmin({ medicationId: med.id, personId, scheduledDate: date, scheduledTime: time, previous });
            if (!u.ok) toast.error(u.message ?? "That could not be undone.");
            else setPick({ med, date, time });
          }),
        },
      });
    });
  };
  const discontinue = (m: MedView) => { if (confirm(`Discontinue ${m.name}?`)) start(async () => { await setMedicationActive(m.id, personId, false); setPick(null); }); };
  const supportOff = () => { if (confirm("Turn off medication support? The MAR is kept and comes back when support is turned on again.")) start(async () => { const r = await setMedicationSupport(personId, false); toast.success(r.message ?? "Updated"); }); };

  return (
    // The MAR sits centred at its own width; opening a dose widens the frame by the inspector's width, so the
    // grid slides left and the inspector grows in beside it — the Documents tab's motion (user, Dec 9, 2026).
    <div className={cx("mx-auto w-full min-w-0 transition-[max-width] duration-300 ease-out motion-reduce:transition-none", livePick ? "lg:max-w-[1282px]" : "lg:max-w-[900px]")}>
    <div className={cx("grid items-start gap-6 [overflow-x:clip] lg:transition-[grid-template-columns,column-gap] lg:duration-300 lg:ease-out motion-reduce:lg:transition-none", livePick ? "lg:grid-cols-[minmax(0,1fr)_390px]" : "lg:grid-cols-[minmax(0,1fr)_0px] lg:gap-x-0")}>
      <div className="min-w-0">
        {/* One toolbar row: the week in a bordered pill, the legend, then the quiet menu and a secondary Add. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="flex h-10 items-center gap-0.5 rounded-[10px] border border-line bg-white px-1">
            <a href={prevHref} aria-label="Previous week" className={cx("grid size-8 place-items-center rounded-md text-[#46413C] transition-[transform,background-color] duration-150", PRESS, `${HOVER_FINE}:hover:bg-[#F6F6F7]`)}><ChevronLeft className="size-4" /></a>
            <span className={cx("whitespace-nowrap px-1 text-[14px] font-semibold text-text-strong", MONO)}>{weekLabel}</span>
            <a href={nextHref} aria-label="Next week" className={cx("grid size-8 place-items-center rounded-md text-[#46413C] transition-[transform,background-color] duration-150", PRESS, `${HOVER_FINE}:hover:bg-[#F6F6F7]`)}><ChevronRight className="size-4" /></a>
            {thisWeekHref && <a href={thisWeekHref} className={cx("ml-1 mr-1.5 text-[13px] text-[#68625A]", `${HOVER_FINE}:hover:text-text-strong`)}>This week</a>}
          </div>
          {/* The legend takes its own line until the screen has room for it beside the week. */}
          <div className="order-last flex basis-full flex-wrap items-center gap-x-3.5 gap-y-2 text-[13px] text-[#68625A] min-[1700px]:order-none min-[1700px]:basis-auto">
            {([...STATUSES, "unrecorded"] as const).map((s) => (
              <Popover key={s}>
                <PopoverTrigger openOnHover delay={120} render={<button type="button" aria-label={`What ${s} means`} className={cx("flex cursor-help items-center gap-1.5 rounded-md", `${HOVER_FINE}:hover:text-text-strong`)} />}>
                  {s === "unrecorded" ? <span aria-hidden className="inline-block size-[18px] rounded-full border border-dashed border-[rgba(180,83,9,0.48)] bg-[#FFFBF2]" /> : <Tile status={s} small />}
                  {MEANING[s].title}
                </PopoverTrigger>
                <PopoverContent align="center" className="w-72 p-4 text-left">
                  <div className="text-[13.5px] font-semibold text-text-strong">{MEANING[s].title}</div>
                  <p className="mt-1.5 text-[13px] leading-5 text-text">{MEANING[s].body}</p>
                </PopoverContent>
              </Popover>
            ))}
          </div>
          {manage && (
            <div className="ml-auto flex items-center gap-2">
              <DropdownMenu>
                <DropdownMenuTrigger render={<button type="button" aria-label="More medication options" className={cx("grid size-9 place-items-center rounded-[8px] border border-line bg-white text-[#68625A] transition-[transform,background-color] duration-150", PRESS, `${HOVER_FINE}:hover:bg-[#F6F6F7]`)} />}><MoreHorizontal className="size-4" /></DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-auto min-w-56">
                  <DropdownMenuItem disabled={pending} onClick={supportOff}>Turn off medication support</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {/* Secondary on purpose: Record dose is the one dark button on this tab. */}
              <button type="button" onClick={() => setAdding(true)} className={cx("inline-flex h-9 items-center gap-1 rounded-[8px] border border-line bg-white px-3 text-[13.5px] font-medium text-text-strong transition-[transform,background-color] duration-150", PRESS, `${HOVER_FINE}:hover:bg-[#F6F6F7]`)}><Plus className="size-3.5" />Add med</button>
            </div>
          )}
        </div>

        <div className="mt-4 overflow-hidden rounded-[10px] border border-line bg-white">
          {active.length === 0 ? <p className="px-5 py-12 text-center text-[13.5px] text-[#68625A]">No active medications. {manage ? "Add one to start the MAR." : ""}</p> : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[13.5px]">
                <thead>
                  <tr className="text-[12.5px] font-medium text-[#68625A]">
                    <th className="sticky left-0 z-[1] bg-white py-3 pl-5 pr-4 text-left font-medium">Medication</th>
                    <th className="px-2 py-3 text-left font-medium">Time</th>
                    {days.map((d, i) => (
                      <th key={d} className={cx("w-14 px-1 py-3 text-center font-medium leading-tight", d === today && "border-b-2 border-[#EFB7B2] bg-[#FDF4F3] text-[#B42318]")}>
                        {DOW[i]}<br /><span className={cx("text-[14px] font-semibold", MONO, d === today ? "text-[#B42318]" : "text-text-strong")}>{Number(d.slice(8))}</span>
                      </th>
                    ))}
                    <th className={cx("whitespace-nowrap py-3 pl-4 pr-5 text-right font-medium", MONO)}>{scopeLabel}</th>
                  </tr>
                </thead>
                <tbody>
                  {active.flatMap((m) => m.times.length === 0 ? [
                    // Saved from a referral packet with no schedule (Dec 12, 2026): shown so it is not lost, with the way to set its times.
                    <tr key={`${m.id}-none`} className="border-t border-line">
                      <td className="sticky left-0 z-[1] min-w-[160px] max-w-[320px] bg-white py-4 pl-5 pr-4 sm:min-w-[190px] align-top">
                        <button type="button" onClick={() => setPick({ med: m })} className="text-left">
                          <span className={cx("font-semibold text-text-strong", `${HOVER_FINE}:hover:underline`)}>{m.name}</span> <span className="text-[#68625A]">{m.dose}</span>
                        </button>
                        <div className="mt-0.5 text-[13px] text-[#68625A]">{regimen(m)}</div>
                      </td>
                      <td colSpan={days.length + 2} className="px-2 py-4 align-top text-[13px] text-[#9A5B13]">
                        No times set yet. <button type="button" onClick={() => setPick({ med: m })} className="font-medium underline-offset-2 hover:underline">Open the order to set them</button>
                      </td>
                    </tr>,
                  ] : m.times.map((t, ti) => {
                    const given = inScope.filter((a) => a.medicationId === m.id && a.time === t && a.status === "given").length;
                    const due = dueInScope(m);
                    const ratio = due ? given / due : 1;
                    return (
                      <tr key={`${m.id}-${t}`} className={cx("group", ti === 0 && "border-t border-line")}>
                        {ti === 0 && (
                          <td rowSpan={m.times.length} className="sticky left-0 z-[1] min-w-[160px] max-w-[320px] bg-white py-4 pl-5 pr-4 sm:min-w-[190px] align-middle">
                            <button type="button" onClick={() => setPick({ med: m })} className="text-left">
                              <span className={cx("font-semibold text-text-strong", `${HOVER_FINE}:hover:underline`)}>{m.name}</span> <span className="text-[#68625A]">{m.dose}</span>
                            </button>
                            <div className="mt-0.5 text-[13px] text-[#68625A]">{regimen(m)}</div>
                          </td>
                        )}
                        <td className={cx("whitespace-nowrap px-2 py-3 align-middle text-[13.5px] text-text", MONO)}>{longTime(t)}</td>
                        {days.map((d) => {
                          const a = adminAt(m.id, d, t);
                          const future = d > today, off = !scheduled(m, d);
                          const picked = livePick?.date === d && livePick.time === t && livePick.med.id === m.id;
                          const dayName = fmtUtc(d, { weekday: "long", month: "short", day: "numeric" });
                          return (
                            <td key={d} className={cx("px-1 py-3 text-center align-middle", d === today && "bg-[#FDF4F3]")}>
                              {a ? (
                                <button type="button" onClick={() => setPick({ med: m, date: d, time: t, current: a })} aria-pressed={picked} aria-label={`${m.name} ${dayName} at ${longTime(t)}: ${LABEL[a.status]}, ${a.byName}`} title={`${LABEL[a.status]}, ${a.byName}${a.note ? `: ${a.note}` : ""}`} className={cx("mx-auto block rounded-full transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#196148]/50", PRESS)}>
                                  <Tile status={a.status} picked={picked} />
                                  <span className={cx("mt-1 block text-[12px] leading-none", MONO, picked ? "text-[#196148]" : "text-[#8C857D]")}>{a.status === "missed" ? "\u2014" : a.by}</span>
                                </button>
                              ) : off ? <span className="inline-block h-8" /> : future ? (
                                <span className="inline-block h-8 leading-8 text-[#C9C4BE]"><span aria-hidden>{"\u2014"}</span><span className="sr-only">Not yet due</span></span>
                              ) : (
                                <button type="button" disabled={!canRecord} onClick={() => setPick({ med: m, date: d, time: t })} aria-pressed={picked} aria-label={`Record ${m.name}, ${dayName} at ${longTime(t)}${d < today ? ", unrecorded" : ", due today"}`}
                                  className={cx("mx-auto grid size-8 place-items-center rounded-full transition-[transform,background-color,border-color,color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#196148]/50 disabled:cursor-default", PRESS,
                                    picked ? "border-2 border-solid border-[#196148] bg-[#E3F1EB] text-[#196148]"
                                      : d < today ? cx("border border-dashed border-[rgba(180,83,9,0.48)] bg-[#FFFBF2] text-[#B45309]", `${HOVER_FINE}:hover:border-solid`)
                                        : cx("border border-dashed border-[#B8B2AA] bg-white text-[#68625A]", `${HOVER_FINE}:hover:border-solid ${HOVER_FINE}:hover:text-text-strong`))}>
                                  <Plus className="size-3.5" strokeWidth={2.25} />
                                </button>
                              )}
                            </td>
                          );
                        })}
                        <td className={cx("whitespace-nowrap py-3 pl-4 pr-5 text-right align-middle text-[13.5px] font-medium", MONO, ratio < 0.5 ? "text-[#be123c]" : ratio < 0.75 ? "text-[#B45309]" : "text-text")}>{given}/{due}</td>
                      </tr>
                    );
                  }))}
                </tbody>
              </table>
            </div>
          )}

          {/* Reconciled with the n/N column: whatever is neither given, refused, held nor missed is named as unrecorded. */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line bg-[#FAF9F7] px-5 py-3 text-[13.5px] text-[#68625A]">
            <span className={cx("font-semibold text-text-strong", MONO)}>{scopeLabel}</span>
            <Sep /><span><b className={cx("font-semibold text-text-strong", MONO)}>{stats.given ?? 0}</b> given</span>
            <Sep /><span className={(stats.refused ?? 0) > 0 ? "text-[#9A5B13]" : undefined}><b className={cx("font-semibold", MONO, (stats.refused ?? 0) > 0 ? "" : "text-text-strong")}>{stats.refused ?? 0}</b> refused</span>
            <Sep /><span><b className={cx("font-semibold text-text-strong", MONO)}>{stats.held ?? 0}</b> held</span>
            <Sep /><span className={(stats.missed ?? 0) > 0 ? "text-[#be123c]" : undefined}><b className={cx("font-semibold", MONO, (stats.missed ?? 0) > 0 ? "" : "text-text-strong")}>{stats.missed ?? 0}</b> missed</span>
            {unrecordedDates.length > 0 && (
              <span className={cx("ml-auto font-medium text-[#B45309]", MONO)}>{unrecordedDates.length} unrecorded ({dayRange(unrecordedDates[0], unrecordedDates[unrecordedDates.length - 1])})</span>
            )}
          </div>
        </div>

        {retired.length > 0 && (
          <div className="mt-3 flex justify-end">
            <button type="button" onClick={() => setShowRetired((v) => !v)} aria-expanded={showRetired} className={cx("text-[13px] text-[#68625A]", `${HOVER_FINE}:hover:text-text-strong`)}>Discontinued (<span className={MONO}>{retired.length}</span>)</button>
          </div>
        )}

        {showRetired && retired.length > 0 && (
          <ul className="mt-2 space-y-1">
            {retired.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-4 rounded-[8px] px-2 py-2 text-[13.5px] hover:bg-[#F6F6F7]">
                <span><span className="font-medium text-text-strong">{m.name}</span> <span className="text-[#68625A]">{m.dose}</span><span className="ml-3 text-[13px] text-[#68625A]">{regimen(m)}{m.endDate ? `, ended ${fmtUtc(m.endDate, { month: "short", day: "numeric", year: "numeric" })}` : ""}</span></span>
                {manage && <span className="flex gap-4 text-[13px]">
                  <button disabled={pending} onClick={() => start(() => setMedicationActive(m.id, personId, true))} className="text-clay-text hover:underline">Reactivate</button>
                  <button
                    disabled={pending}
                    onClick={() => {
                      if (!confirm(`Delete ${m.name} from this record? This is for a medication added by mistake \u2014 it cannot be undone.`)) return;
                      start(async () => { const r = await deleteMedication(m.id, personId); if (!r.ok && r.error) alert(r.error); });
                    }}
                    className="text-[#be123c] hover:underline"
                  >Delete</button>
                </span>}
              </li>
            ))}
          </ul>
        )}
      </div>

      {livePick && (
        <DoseSheet
          key={`${livePick.med.id}-${livePick.date ?? ""}-${livePick.time ?? ""}-${livePick.current?.status ?? ""}-${livePick.current?.note ?? ""}`}
          pick={livePick} pending={pending} today={today} canRecord={canRecord && Boolean(livePick.date && livePick.date <= today)} manage={manage}
          onRecord={record} onClose={() => setPick(null)} onEdit={() => setEditing(livePick.med)} onDiscontinue={() => discontinue(livePick.med)}
        />
      )}

      </div>
      {manage && (adding || editing) && (
        <Dialog open onOpenChange={(o) => { if (!o) { setAdding(false); setEditing(null); } }}>
          <DialogContent showCloseButton className="block max-h-[calc(100vh-3rem)] w-[calc(100%-2rem)] overflow-y-auto p-0 sm:max-w-[880px]">
            <DialogTitle className="sr-only">{editing ? `Edit ${editing.name}` : "Add a medication"}</DialogTitle>
            <MedicationForm key={editing?.id ?? "new"} personId={personId} med={editing} onDone={() => { setAdding(false); setEditing(null); }} />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

const Sep = () => <span aria-hidden className="text-[#C9C4BE]">·</span>;

/** One MAR mark: the letter a paper MAR uses, on its status tint. */
function Tile({ status, small, picked }: { status: Status; small?: boolean; picked?: boolean }) {
  return <span className={cx("inline-grid place-items-center rounded-full font-semibold", MONO, small ? "size-[18px] text-[12px]" : "size-8 text-[13px]", TILE[status], picked && "ring-2 ring-[#196148] ring-offset-2")}>{LETTER[status]}</span>;
}

/**
 * The dose inspector (Dec 9, 2026; polished Dec 17): the dose on top with its state, status and note,
 * then the standing order underneath. Opened from a medication's name it shows the order only.
 */
function DoseSheet({ pick, pending, today, canRecord, manage, onRecord, onClose, onEdit, onDiscontinue }: { pick: Pick; pending: boolean; today: string; canRecord: boolean; manage: boolean; onRecord: (s: Status, note: string) => void; onClose: () => void; onEdit: () => void; onDiscontinue: () => void }) {
  const { med, date, time, current } = pick;
  // A dose nobody has charted starts on Given, the common case, so one press records it.
  const [status, setStatus] = useState<Status | null>(current?.status ?? (date && date <= today ? "given" : null));
  const [note, setNote] = useState(current?.note ?? "");
  const needsNote = status != null && status !== "given";
  const noteMissing = needsNote && !note.trim();
  const changed = status != null && (status !== current?.status || note.trim() !== (current?.note ?? ""));
  const recordedAt = current?.at ? new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }).format(new Date(current.at)) : null;
  const pastDays = date && !current && date < today ? daysBetween(date, today) : 0;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <aside aria-label={`${med.name} dose and order`} className="w-full shrink-0 rounded-[10px] border border-line bg-white p-5 lg:sticky lg:top-4 lg:w-[390px] lg:min-w-[390px]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[17px] font-semibold text-text-strong">{med.name} <span className="font-normal text-[#68625A]">{med.dose}</span></div>
          <div className={cx("mt-0.5 text-[13px] text-[#68625A]", MONO)}>
            {date && time ? `${fmtUtc(date, { weekday: "short", month: "short", day: "numeric" })} at ${longTime(time)} · ${cap(med.route.toLowerCase())}` : regimen(med)}
          </div>
          {date && time && (
            <div className="mt-2">
              {current ? <span className={cx("inline-flex items-center gap-1.5 text-[13px] font-medium", INK[current.status])}><span className={cx("size-1.5 rounded-full", DOT[current.status])} />{LABEL[current.status]}</span>
                : pastDays > 0 ? <span className={cx("inline-flex rounded-md bg-[#FEF3E2] px-2 py-0.5 text-[12.5px] font-medium text-[#B45309]", MONO)}>Unrecorded · {pastDays}d past</span>
                  : date === today ? <span className="inline-flex rounded-md bg-[#F6F6F7] px-2 py-0.5 text-[12.5px] font-medium text-text">Due today</span>
                    : <span className="inline-flex rounded-md bg-[#F6F6F7] px-2 py-0.5 text-[12.5px] font-medium text-[#68625A]">Not yet due</span>}
            </div>
          )}
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className={cx("grid size-8 shrink-0 place-items-center rounded-md text-[#68625A] transition-[transform,background-color] duration-150", PRESS, `${HOVER_FINE}:hover:bg-[#F6F6F7] ${HOVER_FINE}:hover:text-text-strong`)}><X className="size-4" /></button>
      </div>

      {date && time && (
        <div className="mt-4">
          <div role="radiogroup" aria-label="Dose status" className="grid grid-cols-4 gap-2">
            {STATUSES.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={status === s} disabled={!canRecord || pending} onClick={() => setStatus(s)}
                className={cx("h-10 rounded-[8px] border text-[13.5px] font-medium transition-[transform,background-color,border-color,color] duration-150 disabled:cursor-default", PRESS, status === s ? CHOSEN[s] : cx("border-line text-text", `${HOVER_FINE}:hover:bg-[#F6F6F7]`))}>
                {LABEL[s]}
              </button>
            ))}
          </div>
          <label className="mt-4 block">
            <span className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[#68625A]">Administration note{needsNote && <span className="text-[#be123c]"> *</span>}</span>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} disabled={!canRecord || pending} aria-required={needsNote} aria-invalid={noteMissing || undefined}
              placeholder={needsNote ? "Required: reason refused, held, or missed\u2026" : "Optional administration note (e.g., taken with water)\u2026"}
              className="mt-1.5 min-h-20 text-base sm:text-[13.5px]" />
          </label>
          {noteMissing && canRecord && <p className="mt-1.5 text-[12.5px] text-[#B45309]">Add the reason to record a {LABEL[status!].toLowerCase()} dose.</p>}
          <div className="mt-3 flex items-center justify-between gap-3">
            <span className="text-[13px] text-[#68625A]">{current ? <>Recorded by {current.byName}{recordedAt ? <> at <span className={MONO}>{recordedAt}</span></> : ""}</> : canRecord ? "Not recorded yet" : "Not yet due"}</span>
            {canRecord && <button type="button" disabled={!changed || noteMissing || pending} onClick={() => status && onRecord(status, note.trim())}
              className={cx("inline-flex h-10 shrink-0 items-center rounded-[8px] bg-primary px-4 text-[13.5px] font-medium text-white transition-[transform,background-color,opacity] duration-150 disabled:opacity-50", PRESS, `${HOVER_FINE}:hover:bg-primary-hover`)}>{pending ? "Saving\u2026" : current ? "Update entry" : "Record dose"}</button>}
          </div>
        </div>
      )}

      <div className="mt-5 rounded-[10px] border border-line bg-[#FAF9F7] p-4">
        <div className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[#68625A]">Order instructions</div>
        <p className="mt-1.5 text-[13.5px] leading-5 text-text">{med.instructions ? shorthand(med.instructions) : <span className="text-[#8C857D]">No instructions on the order.</span>}</p>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-[13px]">
          <div><dt className="text-[#68625A]">Prescriber</dt><dd className="mt-0.5 font-medium text-text-strong">{med.prescriber || "Not recorded"}</dd></div>
          <div><dt className="text-[#68625A]">Schedule</dt><dd className={cx("mt-0.5 font-medium text-text-strong", MONO)}>{med.times.length ? med.times.map(longTime).join(", ") : "No times set"}</dd></div>
        </dl>
      </div>

      {manage && (
        <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-[13.5px]">
          <button type="button" onClick={onEdit} className={cx("font-medium text-text-strong", `${HOVER_FINE}:hover:underline`)}>Edit order</button>
          <button type="button" disabled={pending} onClick={onDiscontinue} className={cx("text-[#8C857D] transition-colors duration-150", `${HOVER_FINE}:hover:text-[#be123c]`)}>Discontinue</button>
        </div>
      )}
    </aside>
  );
}

/** One form for adding and editing (Sept 24, 2026): the fields are the same, the action differs. */
function MedicationForm({ personId, med, onDone }: { personId: string; med: MedView | null; onDone: () => void }) {
  const [state, submit, pending] = useActionState(async (p: ActionState, fd: FormData) => {
    const r = med ? await updateMedication(med.id, personId, p, fd) : await createMedication(personId, p, fd);
    if (r.message && !r.errors) { toast.success(r.message); onDone(); }
    return r;
  }, {});
  const e = state.errors ?? {};
  return (
    <form action={submit} className="p-6">
      <div className="mb-4 text-[17px] font-semibold text-text-strong">{med ? `Edit ${med.name}` : "Add a medication"}</div>
      {med && <p className="-mt-3 mb-4 text-[13px] text-muted-foreground">Doses already recorded on the MAR stay as they are. If the medication is being replaced rather than changed, discontinue it and add the new one so the history stays honest.</p>}
      <FormError message={state.errors ? state.message : undefined} />
      <div className="grid gap-3 md:grid-cols-6">
        <Field label="Medication" error={e.name} className="md:col-span-2"><Input name="name" defaultValue={med?.name ?? ""} placeholder="Metformin" required /></Field>
        <Field label="Dose" error={e.dose} className="md:col-span-1"><Input name="dose" defaultValue={med?.dose ?? ""} placeholder="500 mg" required /></Field>
        <Field label="Route" error={e.route} className="md:col-span-1"><Select name="route" defaultValue={med?.route ?? "oral"}><option value="oral">Oral</option><option value="topical">Topical</option><option value="inhaled">Inhaled</option><option value="injection">Injection</option><option value="other">Other</option></Select></Field>
        <Field label="Frequency" error={e.frequency} className="md:col-span-2"><Input name="frequency" defaultValue={med?.frequency ?? ""} placeholder="Twice daily w/ food" required /></Field>
        <Field label="Scheduled times" error={e.times} hint="24-hour, comma-separated: 08:00, 20:00" className="md:col-span-2"><Input name="times" defaultValue={med?.times.join(", ") ?? ""} placeholder="08:00, 20:00" required /></Field>
        <Field label="Prescriber" error={e.prescriber} className="md:col-span-2"><Input name="prescriber" defaultValue={med?.prescriber ?? ""} /></Field>
        <Field label="Start" error={e.startDate} className="md:col-span-1"><DateInput name="startDate" defaultValue={med?.startDate ?? ""} required /></Field>
        <Field label="End" error={e.endDate} className="md:col-span-1"><DateInput name="endDate" defaultValue={med?.endDate ?? ""} /></Field>
        <Field label="Instructions for staff" error={e.instructions} className="md:col-span-6"><Textarea name="instructions" defaultValue={med?.instructions ?? ""} className="min-h-12" placeholder="Give with breakfast. Hold if blood sugar under 70." /></Field>
      </div>
      <div className="mt-5 flex gap-2"><Button type="submit" disabled={pending}>{pending ? "Saving…" : med ? "Save changes" : "Add medication"}</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
    </form>
  );
}
