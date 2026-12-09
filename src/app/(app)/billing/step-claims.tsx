"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { FilterMenu } from "@/components/filter-menu";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { ClaimView, WorkLine } from "@/billing/workbench";
import { downloadClaims } from "./actions";
import { SendSignLink } from "./step-blockers";
import { CARD, codeLine, day, dob, EYEBROW, hu, LINE, money, MONO, shortService, span, Status, SURFACE, TONE_TEXT, type Tone } from "./ui";

type Tab = "all" | "blockers" | "ready" | "submitted";

/** The scrub badge: icon + words, never colour alone. */
function scrubBadge(l: WorkLine, claims: ClaimView[]): { tone: Tone; text: string } {
  if (l.state === "claimed") {
    const c = claims.find((x) => x.visitIds.includes(l.visitId));
    return c?.status === "paid" ? { tone: "ok", text: "Paid" } : c?.status === "denied" ? { tone: "danger", text: "Denied" } : { tone: "accent", text: "Submitted" };
  }
  if (l.state === "ready") return { tone: "ok", text: `Ready (${l.points.filter((p) => p.state !== "fail").length}/6)` };
  if (l.kind === "signature") return { tone: "danger", text: "No client signature" };
  if (l.kind === "overlap") return { tone: "danger", text: "1:1 overlap" };
  if (l.kind === "cap") return { tone: "warn", text: `SA overrun (+${l.workedUnits - (l.authLeft ?? 0)} u)` };
  const f = l.points.find((p) => p.state === "fail");
  return { tone: "danger", text: f ? f.label : "Held" };
}

export function StepClaims({ lines, claims, payerName, periodLabel, reviewer }: { lines: WorkLine[]; claims: ClaimView[]; payerName: Record<string, string>; periodLabel: string; reviewer: string }) {
  const [tab, setTab] = useState<Tab>("all");
  const [payer, setPayer] = useState("");
  const [service, setService] = useState("");
  const [q, setQ] = useState("");
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [chosen, setChosen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(t.tagName) && !t.isContentEditable) { e.preventDefault(); search.current?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const services = useMemo(() => [...new Set(lines.map((l) => codeLine(l.serviceCode, l.modifiers)))].sort(), [lines]);
  const payers = useMemo(() => [...new Set(lines.map((l) => l.payerId).filter(Boolean) as string[])], [lines]);
  const base = lines.filter((l) => (!payer || l.payerId === payer) && (!service || codeLine(l.serviceCode, l.modifiers) === service) && (!q.trim() || `${l.personName} ${l.pmi}`.toLowerCase().includes(q.trim().toLowerCase())));
  const counts = { all: base.length, blockers: base.filter((l) => l.state === "hold").length, ready: base.filter((l) => l.state === "ready").length, submitted: base.filter((l) => l.state === "claimed").length };
  const shown = base.filter((l) => tab === "all" || (tab === "blockers" ? l.state === "hold" : tab === "ready" ? l.state === "ready" : l.state === "claimed"))
    .sort((a, b) => (a.state === b.state ? +new Date(b.clockInAt) - +new Date(a.clockInAt) : rank(a) - rank(b)));
  const ready = lines.filter((l) => l.state === "ready");
  const selected = ready.filter((l) => !excluded.has(l.visitId));
  const held = lines.filter((l) => l.state === "hold");
  const current = lines.find((l) => l.visitId === chosen) ?? shown[0] ?? null;
  const toggle = (id: string) => setExcluded((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOn = shown.filter((l) => l.state === "ready").every((l) => !excluded.has(l.visitId));

  const TABS: { key: Tab; label: string }[] = [{ key: "all", label: "All" }, { key: "blockers", label: "Blockers" }, { key: "ready", label: "Ready to bill" }, { key: "submitted", label: "Submitted" }];
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Claim status" className={cx("inline-flex rounded-xl border p-1", LINE, SURFACE)}>
          {TABS.map((t) => (
            <button key={t.key} role="tab" aria-selected={tab === t.key} type="button" onClick={() => setTab(t.key)} className={cx("h-8 rounded-lg px-3 text-[14px] font-medium", tab === t.key ? "bg-white text-text-strong shadow-sm" : "text-muted-foreground hover:text-text-strong")}>
              {t.label} <span className={cx(MONO, "ml-1 text-[13px]", t.key === "blockers" && counts.blockers ? TONE_TEXT.danger : "text-muted-foreground")}>{counts[t.key]}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <FilterMenu label="Payer" value={payer} onChange={setPayer} options={[{ value: "", label: "All payers" }, ...payers.map((p) => ({ value: p, label: payerName[p] ?? "Payer" }))]} />
          <FilterMenu label="Service" value={service} onChange={setService} options={[{ value: "", label: "All services" }, ...services.map((s) => ({ value: s, label: s }))]} />
          <label className={cx("inline-flex h-9 items-center gap-1.5 rounded-lg border bg-white px-3 text-[14px]", LINE)}>
            <span className={cx(MONO, "text-muted-foreground")} aria-hidden>/</span>
            <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter client or PMI…" aria-label="Filter client or PMI" className="w-44 bg-transparent outline-none placeholder:text-muted-foreground" />
          </label>
          <button type="button" disabled={!selected.length} onClick={() => setConfirm(true)} className="h-9 rounded-lg bg-primary px-4 text-[14px] font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50">Create 837P batch ({selected.length} ready)</button>
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className={cx(CARD, "flex min-w-0 flex-col overflow-hidden")}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-[14px]">
              <thead className={cx(SURFACE, "text-left")}>
                <tr className={cx("border-b", LINE)}>
                  <th className="w-10 px-3 py-2.5"><input type="checkbox" aria-label="Select every ready line" checked={allOn} onChange={() => setExcluded((s) => { const n = new Set(s); for (const l of shown) if (l.state === "ready") { if (allOn) n.add(l.visitId); else n.delete(l.visitId); } return n; })} className="size-4 accent-[#111827]" /></th>
                  {["Client / PMI", "Date of service", "Service & HCPCS"].map((h) => <th key={h} className={cx(EYEBROW, "whitespace-nowrap px-3 py-2.5 text-muted-foreground")}>{h}</th>)}
                  <th className={cx(EYEBROW, "whitespace-nowrap px-3 py-2.5 text-right text-muted-foreground")}>Hours / Units</th>
                  <th className={cx(EYEBROW, "px-3 py-2.5 text-right text-muted-foreground")}>Billed</th>
                  <th className={cx(EYEBROW, "px-3 py-2.5 text-muted-foreground")}>Pre-claim scrub</th>
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && <tr><td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">Nothing matches in {periodLabel}.</td></tr>}
                {shown.map((l) => {
                  const b = scrubBadge(l, claims);
                  const on = current?.visitId === l.visitId;
                  return (
                    <tr key={l.visitId} onClick={() => setChosen(l.visitId)} aria-selected={on} className={cx("cursor-pointer border-b align-top last:border-b-0", LINE, on ? "bg-[#f0f9ff]" : "hover:bg-[#fafaf8]")}>
                      <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" aria-label={`Include ${l.personName}, ${day(l.clockInAt)}`} disabled={l.state !== "ready"} checked={l.state === "ready" && !excluded.has(l.visitId)} onChange={() => toggle(l.visitId)} className="size-4 accent-[#111827] disabled:opacity-40" />
                      </td>
                      <td className="px-3 py-3"><div className="font-semibold text-text-strong">{l.personName}</div><div className={cx(MONO, "whitespace-nowrap text-[13px] text-muted-foreground")}>PMI {l.pmi}{l.waiver ? ` | ${l.waiver.toUpperCase()}` : ""}</div></td>
                      <td className="whitespace-nowrap px-3 py-3"><div>{day(l.clockInAt)}</div><div className="text-[13px] text-muted-foreground">{span(l.clockInAt, l.clockOutAt)}</div></td>
                      <td className="px-3 py-3"><div>{shortService(l.serviceCode, l.modifiers)}</div><div className={cx(MONO, "text-[13px] text-muted-foreground")}>{codeLine(l.serviceCode, l.modifiers)} | POS {l.placeOfService}</div></td>
                      <td className={cx(MONO, "whitespace-nowrap px-3 py-3 text-right")}>{hu(l.hours, l.units)}{l.units !== l.workedUnits && <div className="text-[13px] text-muted-foreground">worked {l.workedUnits} u</div>}</td>
                      <td className={cx(MONO, "px-3 py-3 text-right font-semibold")}>{money(l.amountCents)}</td>
                      <td className="whitespace-nowrap px-3 py-3"><Status tone={b.tone}>{b.text}</Status></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className={cx("mt-auto flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-[14px]", LINE, SURFACE)}>
            <span><b className="font-semibold">{selected.length} clean claim{selected.length === 1 ? "" : "s"} selected</b> <span className={MONO}>({selected.reduce((n, l) => n + l.units, 0)} units)</span></span>
            <span className={MONO}>Held by scrubber: <span className={cx("font-semibold", TONE_TEXT.danger)}>{money(held.reduce((n, l) => n + l.amountCents, 0))} ({held.length} line{held.length === 1 ? "" : "s"})</span> <span className="text-[#d1d5db]">|</span> Batch total: <b>{money(selected.reduce((n, l) => n + l.amountCents, 0))}</b></span>
          </div>
        </div>
        {current ? <Inspector l={current} claims={claims} excluded={excluded.has(current.visitId)} onExclude={() => toggle(current.visitId)} /> : <div className={cx(CARD, SURFACE, "p-6 text-[14px] text-muted-foreground")}>Choose a line to see its 6-point scrub.</div>}
      </div>
      {confirm && <BatchConfirm lines={selected} reviewer={reviewer} onClose={() => setConfirm(false)} />}
    </div>
  );
}

const rank = (l: WorkLine) => (l.state === "hold" ? 0 : l.state === "ready" ? 1 : 2);

function Inspector({ l, claims, excluded, onExclude }: { l: WorkLine; claims: ClaimView[]; excluded: boolean; onExclude: () => void }) {
  const path = usePathname();
  const sp = useSearchParams();
  const q = new URLSearchParams(sp);
  q.set("visit", l.visitId);
  const fails = l.points.filter((p) => p.state === "fail").length;
  const b = scrubBadge(l, claims);
  return (
    <aside className={cx(CARD, SURFACE, "flex flex-col gap-3 p-4 lg:sticky lg:top-3")} aria-label="Claim inspector">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className={cx(EYEBROW, l.state === "hold" ? TONE_TEXT.danger : l.state === "ready" ? TONE_TEXT.ok : "text-muted-foreground")}>
            {l.state === "hold" ? `Claim held — ${fails} blocker${fails === 1 ? "" : "s"}` : l.state === "ready" ? "Ready to bill" : b.text}
          </div>
          <div className="truncate text-[19px] font-semibold text-text-strong">{l.personName}</div>
          <div className={cx(MONO, "text-[13px] whitespace-nowrap text-muted-foreground")}>PMI {l.pmi} | DOB {dob(l.dob)} | {l.waiver ? l.waiver.toUpperCase() : "No waiver on file"}</div>
        </div>
        <Status tone={l.state === "hold" ? "danger" : l.state === "ready" ? "ok" : "accent"} className={MONO}>{money(l.amountCents)} {l.state === "hold" ? "held" : l.state === "ready" ? "ready" : "billed"}</Status>
      </div>
      <div className={cx(CARD, "px-3 py-2.5 text-[14px]")}>
        <div className="font-semibold text-text-strong">{day(l.clockInAt)}, {span(l.clockInAt, l.clockOutAt)} <span className={MONO}>({l.units} units)</span></div>
        <div className="text-[13px] text-muted-foreground">{shortService(l.serviceCode, l.modifiers)} (<span className={MONO}>{codeLine(l.serviceCode, l.modifiers)}</span>) | {l.staffName}</div>
      </div>
      <div className={cx(CARD, "px-3 py-2")}>
        <div className={cx(EYEBROW, "py-1 text-muted-foreground")}>6-point MN-ITS pre-claim scrubber</div>
        <ul>
          {l.points.map((p) => (
            <li key={p.key} className={cx("flex items-start justify-between gap-3 border-t py-2 first:border-t-0", LINE)}>
              <div className="min-w-0"><div className="text-[14px] font-semibold text-text-strong">{p.label}</div><div className={cx("text-[13px]", p.state === "fail" ? TONE_TEXT.danger : p.state === "warn" ? TONE_TEXT.warn : "text-muted-foreground")}>{p.detail}</div></div>
              <span className={cx("shrink-0 whitespace-nowrap text-[14px] font-semibold", p.state === "fail" ? TONE_TEXT.danger : p.state === "warn" ? TONE_TEXT.warn : TONE_TEXT.ok)}>{p.state === "fail" ? "✕ Fail" : p.state === "warn" ? "! Warn" : "✓ Pass"}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="mt-1 flex flex-col gap-2">
        {l.state === "hold" && l.kind === "signature" && <SendSignLink l={l} className="h-10 rounded-lg bg-[#111827] text-[14px] font-medium text-white hover:bg-black disabled:opacity-50" label={`Send Face ID sign link to ${l.personName.split(" ")[0]}`} />}
        <div className="grid grid-cols-2 gap-2">
          <Link href={`${path}?${q}`} className={cx("inline-flex h-9 items-center justify-center rounded-lg border bg-white text-[14px] font-medium hover:bg-[#f7f6f2]", LINE)}>Open service note</Link>
          <button type="button" disabled={l.state !== "ready"} onClick={onExclude} className={cx("h-9 rounded-lg border bg-white text-[14px] font-medium hover:bg-[#f7f6f2] disabled:opacity-50", LINE)}>{excluded ? "Include in batch" : "Exclude from batch"}</button>
        </div>
      </div>
      <div className="mt-auto flex justify-between text-[13px] text-muted-foreground"><span>Scrubbed again at export</span><span>HIPAA audit log active</span></div>
    </aside>
  );
}

function BatchConfirm({ lines, reviewer, onClose }: { lines: WorkLine[]; reviewer: string; onClose: () => void }) {
  const [attested, setAttested] = useState(false);
  const [pending, start] = useTransition();
  const total = lines.reduce((n, l) => n + l.amountCents, 0);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent overlayClassName="bg-black/20 supports-backdrop-filter:backdrop-blur-sm" className={cx("block w-[calc(100%-2rem)] p-0 sm:max-w-[520px]", CARD)}>
        <DialogTitle className="sr-only">Create 837P batch</DialogTitle>
        <div className="p-6">
          <div className="text-[19px] font-semibold text-text-strong">Create MN-ITS 837P batch</div>
          <p className="mt-1 text-[14px] text-muted-foreground"><span className={MONO}>{lines.length}</span> clean line{lines.length === 1 ? "" : "s"}, <span className={MONO}>{money(total)}</span>. Every line is scrubbed again at export; one that fails is left out.</p>
          <label className="mt-4 flex items-start gap-2 text-[14px]">
            <input type="checkbox" checked={attested} onChange={(e) => setAttested(e.target.checked)} className="mt-0.5 size-4 accent-[#111827]" />
            <span><b className="font-semibold">Reviewer attestation:</b> I confirmed these clean claims match verified EVV and signed 245D notes. ({reviewer})</span>
          </label>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={onClose} className={cx("h-9 rounded-lg border bg-white px-3 text-[14px] font-medium", LINE)}>Cancel</button>
            <button type="button" disabled={!attested || pending} className="h-9 rounded-lg bg-primary px-4 text-[14px] font-semibold text-primary-foreground disabled:opacity-50" onClick={() => start(async () => {
              const r = await downloadClaims(lines.map((l) => l.visitId), attested);
              if (!r.ok) { toast.error(r.problems[0] ?? "Nothing was exported"); return; }
              toast.success(r.message);
              if (r.batchId) { const a = document.createElement("a"); a.href = `/billing/batches/${r.batchId}/837`; a.click(); }
              onClose();
            })}>{pending ? "Generating…" : "Generate 837P file"}</button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
