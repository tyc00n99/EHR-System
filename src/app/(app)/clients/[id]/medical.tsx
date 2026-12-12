"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { ChevronLeft, ChevronRight, MoreHorizontal, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button, Field, FormError, Input, Select, Textarea, cx } from "@/components/kit";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { ActionState } from "@/lib/validation";
import { createMedication, deleteMedication, setMedicationActive, updateMedication } from "../goal-actions";
import { recordMedAdmin } from "../../visits/record-actions";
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
const MEANING: Record<Status, { title: string; body: string }> = {
  given: { title: "Given", body: "The dose was given as scheduled." },
  refused: { title: "Refused", body: "The person said no. Offer again if the instructions allow, and note what they said." },
  held: { title: "Held", body: "Staff did not give the dose on purpose, because the instructions say to skip it in this situation — for example \"hold if blood sugar under 70\" or a prescriber's order. Note the reason, such as the reading." },
  missed: { title: "Missed", body: "The dose was due and was not given, and nobody decided to skip it. This is a medication error: tell the supervisor." },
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
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONO = "tabular-nums";

const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysInMonth = (month: string) => { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const fmtUtc = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...o, timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
/** "08:30" → "8:30a", "22:15" → "10:15p". */
const shortTime = (t: string) => { const [h, m] = t.split(":").map(Number); if (Number.isNaN(h)) return t; return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, "0")}${h >= 12 ? "p" : "a"}`; };
/** "22:15" → "10:15 PM". */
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

type Pick = { med: MedView; date?: string; time?: string; current?: AdminView };

/**
 * The MAR as a paper MAR, drawn with almost no lines (user, Dec 9, 2026): one week on a white
 * canvas, no card frame, no header band and no rules between rows; today is the only tinted column.
 * Clicking a dose, or a medication's name, opens the dose & order sheet beside the grid, where the
 * dose is recorded and the order is edited or discontinued.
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
  const monthEnd = `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;
  // Month to date when this is the current month, the whole month when it is past.
  const last = today < monthEnd ? today : monthEnd;
  const current = today >= `${month}-01` && today <= monthEnd;
  const scopeLabel = today < `${month}-01` ? monthLabel.split(" ")[0] : current ? `${fmtUtc(`${month}-01`, { month: "short" })} 1–${Number(today.slice(8))}` : fmtUtc(`${month}-01`, { month: "short" });
  const inScope = admins.filter((a) => a.date >= `${month}-01` && a.date <= last);
  const stats = inScope.reduce((a, x) => ((a[x.status] = (a[x.status] ?? 0) + 1), a), {} as Record<Status, number>);

  const scheduled = (m: MedView, date: string) => date >= m.startDate && (m.endDate == null || date <= m.endDate);
  /** Doses asked for in scope so far (through today), for the "n/N" column. */
  const dueInScope = (m: MedView) => { let n = 0; for (let d = `${month}-01`; d <= last; d = addDays(d, 1)) if (scheduled(m, d)) n++; return n; };
  // Keep the sheet in step with the record after a save re-renders the page.
  const livePick = pick && pick.date && pick.time ? { ...pick, current: admins.find((x) => x.medicationId === pick.med.id && x.date === pick.date && x.time === pick.time) } : pick;

  const record = (status: Status, note: string) => {
    if (!pick?.date || !pick.time) return;
    const { med, date, time } = pick;
    start(async () => {
      const fd = new FormData(); fd.set("medicationId", med.id); fd.set("personId", personId); fd.set("scheduledDate", date); fd.set("scheduledTime", time); fd.set("status", status); if (note) fd.set("note", note);
      const r = await recordMedAdmin({}, fd); if (r.errors) toast.error(r.message ?? "Failed"); else toast.success(r.message ?? "Recorded");
    });
  };
  const discontinue = (m: MedView) => { if (confirm(`Discontinue ${m.name}?`)) start(async () => { await setMedicationActive(m.id, personId, false); setPick(null); }); };
  const supportOff = () => { if (confirm("Turn off medication support? The MAR is kept and comes back when support is turned on again.")) start(async () => { const r = await setMedicationSupport(personId, false); toast.success(r.message ?? "Updated"); }); };

  return (
    // The MAR sits centred at its own width; opening a dose widens the frame by the sheet's width, so the
    // grid slides left and the sheet grows in beside it, both animated — the Documents tab's motion (user, Dec 9, 2026).
    <div className={cx("mx-auto w-full transition-[max-width] duration-300 ease-out", livePick ? "lg:max-w-[1282px]" : "lg:max-w-[860px]")}>
    <div className={cx("grid items-start gap-8 [overflow-x:clip] lg:transition-[grid-template-columns,column-gap] lg:duration-300 lg:ease-out", livePick ? "lg:grid-cols-[minmax(0,1fr)_390px]" : "lg:grid-cols-[minmax(0,1fr)_0px] lg:gap-x-0")}>
      <div className="min-w-0">
        {/* One toolbar row: week, legend, then the quiet menu and Add. */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div className="flex items-center gap-1">
            <a href={prevHref} aria-label="Previous week" className="grid size-7 place-items-center rounded-md text-[#46413C] hover:bg-[#F6F6F7] hover:text-text-strong"><ChevronLeft className="size-4" /></a>
            <span className="px-1 text-[14px] font-semibold text-text-strong [font-variant-numeric:tabular-nums]">{weekLabel}</span>
            <a href={nextHref} aria-label="Next week" className="grid size-7 place-items-center rounded-md text-[#46413C] hover:bg-[#F6F6F7] hover:text-text-strong"><ChevronRight className="size-4" /></a>
            {thisWeekHref && <a href={thisWeekHref} className="ml-2 text-[13px] text-[#68625A] hover:text-text-strong hover:underline">This week</a>}
          </div>
          <div className="mx-auto flex flex-wrap items-center gap-4 text-[13px] text-[#68625A]">
            {STATUSES.map((s) => (
              <Popover key={s}>
                <PopoverTrigger openOnHover delay={120} render={<button type="button" aria-label={`What ${s} means`} className="flex cursor-help items-center gap-1.5 rounded-md hover:text-text-strong" />}>
                  <Tile status={s} small />{LABEL[s]}
                </PopoverTrigger>
                <PopoverContent align="center" className="w-72 p-4 text-left">
                  <div className="text-[13.5px] font-semibold text-text-strong">{MEANING[s].title}</div>
                  <p className="mt-1.5 text-[13px] leading-5 text-text">{MEANING[s].body}</p>
                </PopoverContent>
              </Popover>
            ))}
          </div>
          {manage && (
            <div className="flex items-center gap-2">
              <DropdownMenu>
                <DropdownMenuTrigger render={<button type="button" aria-label="More medication options" className="grid size-8 place-items-center rounded-md text-[#68625A] hover:bg-[#F6F6F7] hover:text-text-strong" />}><MoreHorizontal className="size-4" /></DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-auto min-w-56">
                  <DropdownMenuItem disabled={pending} onClick={supportOff}>Turn off medication support</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <button type="button" onClick={() => setAdding(true)} className="inline-flex h-8 items-center gap-1 rounded-[8px] bg-primary px-3 text-[13px] font-medium text-white hover:bg-primary-hover"><Plus className="size-3.5" />Add med</button>
            </div>
          )}
        </div>

        {active.length === 0 ? <p className="py-12 text-center text-[13.5px] text-[#68625A]">No active medications. {manage ? "Add one to start the MAR." : ""}</p> : (
          <div className="mt-5 overflow-x-auto">
            <table className="w-full border-collapse bg-white text-[13.5px]">
              <thead>
                <tr className="text-[12.5px] font-medium text-[#68625A]">
                  <th className="py-2 pr-4 text-left font-medium">Medication</th>
                  <th className="px-2 py-2 text-left font-medium">Time</th>
                  {days.map((d, i) => (
                    <th key={d} className={cx("w-12 rounded-t-lg px-1 py-2 text-center font-medium leading-tight", d === today && "bg-row-selected text-clay-text")}>
                      {DOW[i]}<br /><span className={cx("text-[13.5px] font-semibold [font-variant-numeric:tabular-nums]", d === today ? "text-clay-text" : "text-text-strong")}>{Number(d.slice(8))}</span>
                    </th>
                  ))}
                  <th className="whitespace-nowrap py-2 pl-4 text-right font-medium">{scopeLabel}</th>
                </tr>
              </thead>
              <tbody>
                {active.flatMap((m) => m.times.length === 0 ? [
                  // Saved from a referral packet with no schedule (Dec 12, 2026): shown so it is not lost, with the way to set its times.
                  <tr key={`${m.id}-none`}>
                    <td className="min-w-[190px] max-w-[320px] py-3 pr-4 align-top">
                      <button type="button" onClick={() => setPick({ med: m })} className="text-left">
                        <span className="font-semibold text-text-strong hover:underline">{m.name}</span> <span className="text-[#68625A]">{m.dose}</span>
                      </button>
                      <div className="mt-0.5 text-[13px] text-[#68625A]">{regimen(m)}</div>
                    </td>
                    <td colSpan={days.length + 2} className="px-2 py-3 align-top text-[13px] text-[#9A5B13]">
                      No times set yet. <button type="button" onClick={() => setPick({ med: m })} className="font-medium underline-offset-2 hover:underline">Open the order to set them</button>
                    </td>
                  </tr>,
                ] : m.times.map((t, ti) => {
                  const given = inScope.filter((a) => a.medicationId === m.id && a.time === t && a.status === "given").length;
                  const due = dueInScope(m);
                  const ratio = due ? given / due : 1;
                  const lastRow = ti === m.times.length - 1;
                  return (
                    <tr key={`${m.id}-${t}`} className="group">
                      {ti === 0 && (
                        <td rowSpan={m.times.length} className="min-w-[190px] max-w-[320px] py-3 pr-4 align-top">
                          <button type="button" onClick={() => setPick({ med: m })} className="text-left">
                            <span className="font-semibold text-text-strong hover:underline">{m.name}</span> <span className="text-[#68625A]">{m.dose}</span>
                          </button>
                          <div className="mt-0.5 text-[13px] text-[#68625A]">{regimen(m)}</div>
                        </td>
                      )}
                      <td className={cx("whitespace-nowrap px-2 py-3 align-top text-[13px] text-text group-hover:bg-[#F6F6F7]", MONO)}>{shortTime(t)}</td>
                      {days.map((d) => {
                        const a = admins.find((x) => x.medicationId === m.id && x.date === d && x.time === t);
                        const future = d > today, off = !scheduled(m, d);
                        const picked = livePick?.date === d && livePick.time === t && livePick.med.id === m.id;
                        return (
                          <td key={d} className={cx("px-1 py-2 text-center align-top", d === today ? "bg-row-selected" : "group-hover:bg-[#F6F6F7]", d === today && lastRow && m === active[active.length - 1] && "rounded-b-lg")}>
                            {a ? (
                              <button type="button" onClick={() => setPick({ med: m, date: d, time: t, current: a })} title={`${LABEL[a.status]}, ${a.byName}${a.note ? `: ${a.note}` : ""}`} className="mx-auto block rounded-[8px] focus-visible:outline-none">
                                <Tile status={a.status} picked={picked} />
                                <span className={cx("mt-1 block text-[10.5px] leading-none", MONO, picked ? "text-clay-text" : "text-[#8C857D]")}>{a.status === "missed" ? "—" : a.by}</span>
                              </button>
                            ) : off ? <span className="inline-block h-6" /> : future ? (
                              <span className="inline-block h-6 w-7 leading-6 text-[#D9D6D2]">|</span>
                            ) : (
                              <button type="button" disabled={!canRecord} onClick={() => setPick({ med: m, date: d, time: t })} aria-label={`Record ${m.name} ${d} at ${shortTime(t)}`} title="Not recorded. Click to record."
                                className={cx("mx-auto grid h-6 w-7 place-items-center rounded-[7px] border border-dashed text-[#8C857D] hover:border-ring hover:text-clay-text disabled:cursor-default disabled:hover:border-[#D9D6D2] disabled:hover:text-[#8C857D]", picked ? "border-ring text-clay-text" : "border-[#D9D6D2]")}>
                                <Plus className="size-3" />
                              </button>
                            )}
                          </td>
                        );
                      })}
                      <td className={cx("whitespace-nowrap py-3 pl-4 text-right align-top text-[13px] group-hover:bg-[#F6F6F7]", MONO, ratio < 0.5 ? "text-[#be123c]" : ratio < 0.75 ? "text-[#9A5B13]" : "text-text")}>{given}/{due}</td>
                    </tr>
                  );
                }))}
              </tbody>
            </table>
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13.5px] text-[#68625A]">
          <span className="font-medium text-text-strong">{scopeLabel}</span>
          <span><b className="font-semibold text-text-strong [font-variant-numeric:tabular-nums]">{stats.given ?? 0}</b> given</span>
          <span className={(stats.refused ?? 0) > 0 ? "text-[#9A5B13]" : undefined}><b className="font-semibold [font-variant-numeric:tabular-nums]">{stats.refused ?? 0}</b> refused</span>
          <span><b className="font-semibold text-text-strong [font-variant-numeric:tabular-nums]">{stats.held ?? 0}</b> held</span>
          <span className={(stats.missed ?? 0) > 0 ? "text-[#be123c]" : undefined}><b className="font-semibold [font-variant-numeric:tabular-nums]">{stats.missed ?? 0}</b> missed</span>
          {retired.length > 0 && <button type="button" onClick={() => setShowRetired((v) => !v)} aria-expanded={showRetired} className="ml-auto hover:text-text-strong hover:underline">Discontinued ({retired.length})</button>}
        </div>

        {showRetired && retired.length > 0 && (
          <ul className="mt-3 space-y-1">
            {retired.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-4 rounded-[8px] px-2 py-2 text-[13.5px] hover:bg-[#F6F6F7]">
                <span><span className="font-medium text-text-strong">{m.name}</span> <span className="text-[#68625A]">{m.dose}</span><span className="ml-3 text-[13px] text-[#68625A]">{regimen(m)}{m.endDate ? `, ended ${fmtUtc(m.endDate, { month: "short", day: "numeric", year: "numeric" })}` : ""}</span></span>
                {manage && <span className="flex gap-4 text-[13px]">
                  <button disabled={pending} onClick={() => start(() => setMedicationActive(m.id, personId, true))} className="text-clay-text hover:underline">Reactivate</button>
                  <button
                    disabled={pending}
                    onClick={() => {
                      if (!confirm(`Delete ${m.name} from this record? This is for a medication added by mistake — it cannot be undone.`)) return;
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
          pick={livePick} pending={pending} canRecord={canRecord && Boolean(livePick.date && livePick.date <= today)} manage={manage}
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

/** One MAR mark: the letter a paper MAR uses, on its status tint. */
function Tile({ status, small, picked }: { status: Status; small?: boolean; picked?: boolean }) {
  return <span className={cx("inline-grid place-items-center rounded-[7px] font-semibold", MONO, small ? "h-[18px] w-[20px] text-[11px]" : "h-6 w-7 text-[12px]", TILE[status], picked && "ring-2 ring-ring ring-offset-1")}>{LETTER[status]}</span>;
}

/**
 * The dose & order sheet (Dec 9, 2026, from the user's mockup): the dose on top with its status and
 * note, then the standing order underneath. Opened from a medication's name it shows the order only.
 */
function DoseSheet({ pick, pending, canRecord, manage, onRecord, onClose, onEdit, onDiscontinue }: { pick: Pick; pending: boolean; canRecord: boolean; manage: boolean; onRecord: (s: Status, note: string) => void; onClose: () => void; onEdit: () => void; onDiscontinue: () => void }) {
  const { med, date, time, current } = pick;
  const [status, setStatus] = useState<Status | null>(current?.status ?? null);
  const [note, setNote] = useState(current?.note ?? "");
  const changed = status != null && (status !== current?.status || note.trim() !== (current?.note ?? ""));
  const recordedAt = current?.at ? new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }).format(new Date(current.at)) : null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <aside aria-label={`${med.name} dose and order`} className="w-full shrink-0 rounded-2xl border border-[#ECEBE9] bg-white p-5 shadow-[0_8px_24px_-12px_rgba(15,23,42,0.18)] lg:sticky lg:top-4 lg:w-[390px] lg:min-w-[390px]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[17px] font-semibold text-text-strong">{med.name} {med.dose}</span>
            {current && <span className={cx("inline-flex items-center gap-1.5 text-[13px] font-medium", INK[current.status])}><span className={cx("size-1.5 rounded-full", DOT[current.status])} />{LABEL[current.status]}</span>}
          </div>
          <div className="mt-0.5 text-[13px] text-[#68625A]">
            {date && time ? `${fmtUtc(date, { weekday: "short", month: "short", day: "numeric" })} at ${longTime(time)}, ${med.route.toLowerCase()}` : regimen(med)}
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="grid size-7 shrink-0 place-items-center rounded-md text-[#68625A] hover:bg-[#F6F6F7] hover:text-text-strong"><X className="size-4" /></button>
      </div>

      {date && time && (
        <div className="mt-4">
          <div role="radiogroup" aria-label="Dose status" className="grid grid-cols-4 gap-2">
            {STATUSES.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={status === s} disabled={!canRecord || pending} onClick={() => setStatus(s)}
                className={cx("h-9 rounded-[8px] border text-[13.5px] font-medium transition-colors disabled:cursor-default", status === s ? cx(TILE[s], "border-current") : "border-[#ECEBE9] text-text hover:bg-[#F6F6F7]")}>
                {LABEL[s]}
              </button>
            ))}
          </div>
          <label className="mt-4 block">
            <span className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[#68625A]">Administration note</span>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} disabled={!canRecord || pending} placeholder="Why refused, held or late" className="mt-1.5 min-h-20 text-[13.5px]" />
          </label>
          <div className="mt-3 flex items-center justify-between gap-3">
            <span className="text-[13px] text-[#68625A]">{current ? <>Recorded by {current.byName}{recordedAt ? ` at ${recordedAt}` : ""}</> : canRecord ? "Not recorded yet" : "Not yet due"}</span>
            {canRecord && <button type="button" disabled={!changed || pending} onClick={() => status && onRecord(status, note.trim())}
              className="inline-flex h-8 shrink-0 items-center rounded-[8px] bg-primary px-3 text-[13px] font-medium text-white hover:bg-primary-hover disabled:opacity-50">{pending ? "Saving…" : current ? "Update entry" : "Record dose"}</button>}
          </div>
        </div>
      )}

      <div className="mt-5 rounded-xl border border-[#ECEBE9] p-4">
        <div className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[#68625A]">Order instructions</div>
        <p className="mt-1.5 text-[13.5px] leading-5 text-text">{med.instructions ? shorthand(med.instructions) : <span className="text-[#8C857D]">No instructions on the order.</span>}</p>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-[13px]">
          <div><dt className="text-[#68625A]">Prescriber</dt><dd className="mt-0.5 font-medium text-text-strong">{med.prescriber || "Not recorded"}</dd></div>
          <div><dt className="text-[#68625A]">Schedule</dt><dd className={cx("mt-0.5 font-medium text-text-strong", MONO)}>{med.times.map(shortTime).join("  ")}</dd></div>
        </dl>
      </div>

      {manage && (
        <div className="mt-4 flex items-center justify-between text-[13.5px]">
          <button type="button" onClick={onEdit} className="font-medium text-text-strong hover:underline">Edit order</button>
          <button type="button" disabled={pending} onClick={onDiscontinue} className="text-[#68625A] hover:text-[#be123c] hover:underline">Discontinue</button>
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
