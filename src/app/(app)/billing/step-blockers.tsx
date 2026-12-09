"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DHS_EDIT_REASONS } from "@/evv/dhs-codes";
import type { Check } from "@/billing/rules";
import type { AuthorizationSummary } from "@/billing/claims";
import type { ClaimView, WorkLine, Workbench } from "@/billing/workbench";
import { describeCarc, describeRarc } from "@/billing/carc";
import { capToRemaining, downloadClaims, logSignLink, sendClaims, trimOverlap } from "./actions";
import { CARD, codeLine, day, EYEBROW, Figure, LINE, money, MONO, Ring, shortService, span, Status, SURFACE, time, TONE_TEXT } from "./ui";

const first = (name: string) => name.split(" ")[0];

/** "?visit=…" fixes open over this page; keep the step and period. */
function useFixHref() {
  const path = usePathname();
  const sp = useSearchParams();
  return (fix: string) => {
    if (!fix.startsWith("?")) return fix;
    const q = new URLSearchParams(sp);
    for (const [k, v] of new URLSearchParams(fix.slice(1))) q.set(k, v);
    return `${path}?${q}`;
  };
}

export function StepBlockers({ lines, setup, claims, evv, payroll, agreements, periodStart, periodLabel, reviewer, canTrim, clearinghouse }: {
  lines: WorkLine[]; setup: Check[]; claims: ClaimView[]; evv: Workbench["evv"]; payroll: Workbench["payroll"]; agreements: AuthorizationSummary[];
  periodStart: string; periodLabel: string; reviewer: string; canTrim: boolean; clearinghouse: { key: string; connected: boolean };
}) {
  const held = lines.filter((l) => l.state === "hold").sort((a, b) => order(a) - order(b));
  const ready = lines.filter((l) => l.state === "ready");
  const denied = claims.filter((c) => c.status === "denied" && !c.workup);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_390px]">
      <div className="flex min-w-0 flex-col gap-3">
        {setup.length > 0 && <SetupCard checks={setup} />}
        {held.length === 0 && setup.length === 0 && (
          <div className={cx(CARD, "px-5 py-8 text-center")}>
            <div className="text-[16px] font-semibold text-text-strong">Nothing held in {periodLabel}</div>
            <p className="mt-1 text-[14px] text-muted-foreground">Every completed note passed the 6-point pre-claim scrub. Review the clean claims in Step 2.</p>
          </div>
        )}
        {held.map((l) => l.kind === "signature" ? <SignatureCard key={l.visitId} l={l} /> : l.kind === "overlap" ? <OverlapCard key={l.visitId} l={l} evv={evv} canTrim={canTrim} /> : l.kind === "cap" ? <CapCard key={l.visitId} l={l} ag={agreements.find((a) => a.agreementId === l.agreementId)} /> : <OtherCard key={l.visitId} l={l} />)}
        {denied.length > 0 && <DenialStrip c={denied[0]} more={denied.length - 1} />}
      </div>
      <Rail ready={ready} held={held} evv={evv} payroll={payroll} periodStart={periodStart} periodLabel={periodLabel} reviewer={reviewer} clearinghouse={clearinghouse} />
    </div>
  );
}

const order = (l: WorkLine) => ({ signature: 0, overlap: 1, cap: 2, other: 3 })[l.kind ?? "other"];

function Shell({ tone, children }: { tone: "danger" | "warn"; children: React.ReactNode }) {
  return <article className={cx(CARD, "border-l-[3px] px-5 py-4", tone === "danger" ? "border-l-[#b91c1c]" : "border-l-[#b45309]")}>{children}</article>;
}

function Head({ l, badge, sub, held }: { l: WorkLine; badge: React.ReactNode; sub: string; held: number }) {
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">{badge}<span className="text-[13px] text-muted-foreground">{sub}</span></div>
        <span className={cx(MONO, "text-[17px] font-semibold", TONE_TEXT.danger)}>{money(held)} held</span>
      </div>
      <div className="mt-1.5 text-[15px] font-semibold text-text-strong">
        {l.personName} <span className="font-normal text-muted-foreground">(PMI <span className={MONO}>{l.pmi}</span>)</span>
        <span className="mx-2 text-[#d1d5db]">|</span>{day(l.clockInAt)}, {span(l.clockInAt, l.clockOutAt)}
        <span className="mx-2 text-[#d1d5db]">|</span>{shortService(l.serviceCode, l.modifiers)} <span className="font-normal">(<span className={MONO}>{codeLine(l.serviceCode, l.modifiers)}, {l.workedUnits} u</span>)</span>
      </div>
    </>
  );
}

function Why({ children }: { children: React.ReactNode }) {
  return <div className={cx("mt-3 rounded-lg border px-3 py-2.5 text-[14px] leading-relaxed text-text", LINE, SURFACE)}>{children}</div>;
}

function Foot({ note, children }: { note: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
      <span className="text-[13px] text-muted-foreground">{note}</span>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

const BTN = cx("inline-flex h-9 items-center justify-center rounded-lg border bg-white px-3 text-[14px] font-medium text-text-strong hover:bg-[#f7f6f2] disabled:opacity-50", LINE);
const BTN_DARK = "inline-flex h-9 items-center justify-center rounded-lg bg-[#111827] px-3 text-[14px] font-medium text-white hover:bg-black disabled:opacity-50";

const realTime = (l: WorkLine) => l.evv.recorded && !l.evv.manual && !l.evv.corrected && !l.manualEntry;

export function SendSignLink({ l, className = BTN_DARK, label }: { l: Pick<WorkLine, "visitId" | "personName">; className?: string; label?: string }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" disabled={pending} className={className} onClick={() => start(async () => {
      const res = await fetch(`/api/client-sign/visit/${l.visitId}/start`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: true }) });
      const r = await res.json().catch(() => ({ ok: false, message: "Could not create the link." }));
      if (!r.ok) { toast.error(r.message ?? "Could not create the link."); return; }
      await logSignLink(l.visitId, !!r.texted?.sent);
      if (r.texted?.sent) toast.success(`Signing link texted to ${first(l.personName)}. It works for 5 minutes.`);
      else toast.message(`Link ready for ${first(l.personName)}`, { description: `${r.texted?.reason ?? "Texting is off."} Copy the link and share it while you are with them; it works for 5 minutes.`, action: { label: "Copy link", onClick: () => navigator.clipboard.writeText(r.signUrl) }, duration: 20_000 });
    })}>{pending ? "Creating link…" : label ?? `Send Face ID link to ${first(l.personName)}`}</button>
  );
}

function SignatureCard({ l }: { l: WorkLine }) {
  const fix = useFixHref();
  const caregiverSigned = !l.checks.some((c) => c.id === "caregiver_signature");
  return (
    <Shell tone="danger">
      <Head l={l} held={l.amountCents} badge={<Status tone="danger">Missing Client Signature</Status>} sub="245D / MA Condition of Payment" />
      <Why>
        <b className="font-semibold">Status:</b>{" "}
        {realTime(l)
          ? <>Real-time GPS EVV passed. It <b className="font-semibold">counts toward your DHS EVV threshold even while unsigned</b>, so collecting the signature later does not lower your EVV score.</>
          : l.evv.recorded ? <>EVV was entered or edited by hand, so it is confirmed but not real-time. The signature is a separate billing hold.</> : <>No EVV record is linked to this note yet.</>}
        {" "}{caregiverSigned ? `${l.staffName} signed;` : `${l.staffName} has not signed either;`} collecting {first(l.personName)}&apos;s Face ID or PIN clears billing.
      </Why>
      <Foot note={<>Caregiver: {l.staffName} (<span className={MONO}>{l.renderingIdType.toUpperCase()} {l.renderingId || "missing"}</span>)</>}>
        <Link href={fix(`?visit=${l.visitId}`)} className={BTN}>View {day(l.clockInAt).split(", ")[1]} note</Link>
        <SendSignLink l={l} />
      </Foot>
    </Shell>
  );
}

function trimPlan(l: WorkLine) {
  const o = l.overlaps[0];
  if (!o || !l.clockOutAt) return null;
  const inA = +new Date(l.clockInAt), outA = +new Date(l.clockOutAt), oStart = +new Date(o.at), oEnd = o.end ? +new Date(o.end) : null;
  if (oStart <= inA && oEnd && oEnd > inA && oEnd < outA) return { edge: "start" as const, at: new Date(oEnd), minutes: Math.round((oEnd - inA) / 60000), other: o };
  if (oStart > inA && oStart < outA) return { edge: "end" as const, at: new Date(oStart), minutes: Math.round((Math.min(outA, oEnd ?? outA) - oStart) / 60000), other: o };
  return null;
}

function impact(l: WorkLine, evv: Workbench["evv"]) {
  const before = evv.percent;
  const loses = evv.compliantVisitIds.includes(l.visitId);
  const after = evv.total ? Math.round(((evv.realTime - (loses ? 1 : 0)) / evv.total) * 1000) / 10 : null;
  return { before, after, loses };
}

function OverlapCard({ l, evv, canTrim }: { l: WorkLine; evv: Workbench["evv"]; canTrim: boolean }) {
  const fix = useFixHref();
  const plan = trimPlan(l);
  const im = impact(l, evv);
  const [open, setOpen] = useState(false);
  return (
    <Shell tone="danger">
      <Head l={l} held={l.amountCents} badge={<Status tone="danger">Overlapping 1:1 Shift Time</Status>} sub="Impossible-Day Edit & EVV Impact" />
      <Why>
        <b className="font-semibold">Why held:</b> {l.staffName} is also on {l.overlaps[0]?.personName ?? "another client"}&apos;s 1:1 visit
        {l.overlaps[0]?.end ? <> ending {time(l.overlaps[0].end)}</> : null}{plan ? <> ({plan.minutes}-min overlap)</> : null}.
        {plan && <> Trimming {plan.edge === "start" ? "clock-in" : "clock-out"} creates an edited visit (<span className={MONO}>{im.before ?? "–"}% → {im.after ?? "–"}%</span> vs <span className={MONO}>{evv.threshold}%</span> DHS target{im.loses ? "" : "; no change, this visit is already not real-time"}).</>}
      </Why>
      <Foot note="Requires EVV edit reason code + supervisor countersignature">
        {l.overlaps[0] && <Link href={fix(`?visit=${l.overlaps[0].visitId}`)} className={BTN}>Compare 2 shifts</Link>}
        {plan && <button type="button" className={BTN_DARK} disabled={!canTrim} title={canTrim ? undefined : "A supervisor or administrator countersigns time edits"} onClick={() => setOpen(true)}>Trim {plan.edge} to {time(plan.at)}</button>}
      </Foot>
      {open && plan && <TrimDialog l={l} plan={plan} im={im} threshold={evv.threshold} onClose={() => setOpen(false)} />}
    </Shell>
  );
}

function TrimDialog({ l, plan, im, threshold, onClose }: { l: WorkLine; plan: NonNullable<ReturnType<typeof trimPlan>>; im: ReturnType<typeof impact>; threshold: number; onClose: () => void }) {
  const [pending, start] = useTransition();
  const [code, setCode] = useState<string>("211");
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent overlayClassName="bg-black/20 supports-backdrop-filter:backdrop-blur-sm" className={cx("block max-h-[calc(100vh-3rem)] w-[calc(100%-2rem)] overflow-y-auto p-0 sm:max-w-[560px]", CARD)}>
        <DialogTitle className="sr-only">Trim overlapping time</DialogTitle>
        <form className="p-6" onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          start(async () => {
            const r = await trimOverlap({ visitId: l.visitId, edge: plan.edge, at: plan.at.toISOString(), dhsReasonCode: code as never, explanation: String(fd.get("explanation") ?? ""), password: String(fd.get("password") ?? "") });
            if (r.ok) { toast.success(r.message); onClose(); } else toast.error(r.message);
          });
        }}>
          <div className="text-[19px] font-semibold text-text-strong">Trim {plan.edge === "start" ? "clock-in" : "clock-out"} to {time(plan.at)}</div>
          <p className="mt-1 text-[14px] text-muted-foreground">{l.personName}, {day(l.clockInAt)}, {span(l.clockInAt, l.clockOutAt)}. Removes {plan.minutes} minutes that overlap {plan.other.personName}&apos;s visit.</p>
          <div className={cx("mt-4 rounded-lg border px-3 py-2.5 text-[14px]", LINE, SURFACE)}>
            <div className={EYEBROW}>EVV impact preview</div>
            <div className="mt-1">Real-time capture <span className={cx(MONO, "font-semibold")}>{im.before ?? "–"}% → {im.after ?? "–"}%</span> vs <span className={MONO}>{threshold}%</span> DHS minimum. The visit is still submitted to HHAeXchange as an edited visit.</div>
          </div>
          <label className="mt-4 block text-[14px] font-medium text-text-strong">EVV edit reason code</label>
          <select value={code} onChange={(e) => setCode(e.target.value)} className={cx("mt-1 h-10 w-full rounded-lg border bg-white px-2 text-[14px]", LINE)}>
            {Object.entries(DHS_EDIT_REASONS).map(([k, v]) => <option key={k} value={k}>{k} – {v}</option>)}
          </select>
          <label className="mt-3 block text-[14px] font-medium text-text-strong">What happened</label>
          <textarea name="explanation" required minLength={10} rows={2} className={cx("mt-1 w-full rounded-lg border px-3 py-2 text-[14px]", LINE)} placeholder="Caregiver stayed on the earlier visit until 1:30 PM." />
          <label className="mt-3 block text-[14px] font-medium text-text-strong">Supervisor countersignature</label>
          <input name="password" type="password" required autoComplete="current-password" className={cx("mt-1 h-10 w-full rounded-lg border px-3 text-[14px]", LINE)} placeholder="Your password" />
          <p className="mt-1 text-[13px] text-muted-foreground">Recorded in the audit log w/ the before and after times.</p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={onClose} className={BTN}>Cancel</button>
            <button type="submit" disabled={pending} className={BTN_DARK}>{pending ? "Saving…" : "Countersign & trim"}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CapCard({ l, ag }: { l: WorkLine; ag?: AuthorizationSummary }) {
  const [pending, start] = useTransition();
  const left = l.authLeft ?? 0;
  const cappedCents = left * l.rateCents;
  const used = ag ? ((ag.authorized - Math.max(0, ag.left)) / ag.authorized) * 100 : 100;
  return (
    <Shell tone="warn">
      <div className="flex gap-3">
        <Ring percent={used} tone="warn" />
        <div className="min-w-0 flex-1">
          <Head l={l} held={l.amountCents} badge={<Status tone="warn">SA Cap Overrun ({left} u left on SA #{l.agreementNumber})</Status>} sub="" />
        </div>
      </div>
      <Why>
        <b className="font-semibold">Why held:</b> Billing {l.workedUnits} u would trigger a CO-151 unit cap denial. Keep the full {(l.workedUnits / 4).toFixed(1)} h on caregiver payroll and cap the claim at {left} authorized units (<span className={MONO}>{money(cappedCents)}</span>).
      </Why>
      <Foot note={`Caregiver payroll stays ${(l.workedUnits / 4).toFixed(1)} h regardless of SA billing cap`}>
        <Link href={`/clients/${l.personId}?tab=overview`} className={BTN}>Request SA addendum</Link>
        <button type="button" disabled={pending} className={BTN_DARK} onClick={() => start(async () => { const r = await capToRemaining(l.visitId); if (r.ok) toast.success(r.message); else toast.error(r.message); })}>{pending ? "Splitting…" : `Split & bill ${left} u (${money(cappedCents)})`}</button>
      </Foot>
    </Shell>
  );
}

function OtherCard({ l }: { l: WorkLine }) {
  const fix = useFixHref();
  const failing = l.points.filter((p) => p.state === "fail");
  const blocks = l.checks.filter((c) => c.severity === "block");
  return (
    <Shell tone="danger">
      <Head l={l} held={l.amountCents} badge={<Status tone="danger">{failing.length === 1 ? failing[0].label : `${failing.length} scrub points failed`}</Status>} sub={`${6 - failing.length} of 6 pass`} />
      <Why>
        <ul className="space-y-1">
          {blocks.map((c, i) => <li key={i} className="flex flex-wrap items-baseline justify-between gap-2"><span>{c.message}</span>{c.fix && <Link href={fix(c.fix)} className="text-[13px] font-medium text-primary hover:underline">{c.fixLabel}</Link>}</li>)}
        </ul>
      </Why>
      <Foot note={<>Caregiver: {l.staffName}</>}>
        <Link href={fix(`?visit=${l.visitId}`)} className={BTN}>Open service note</Link>
      </Foot>
    </Shell>
  );
}

function SetupCard({ checks }: { checks: Check[] }) {
  return (
    <Shell tone="danger">
      <div className="flex items-center gap-2"><Status tone="danger">Billing setup</Status><span className="text-[13px] text-muted-foreground">Holds every claim until fixed</span></div>
      <Why><ul className="space-y-1">{checks.map((c) => <li key={c.id} className="flex flex-wrap justify-between gap-2"><span>{c.message}</span>{c.fix && <Link href={c.fix} className="text-[13px] font-medium text-primary hover:underline">{c.fixLabel}</Link>}</li>)}</ul></Why>
    </Shell>
  );
}

function DenialStrip({ c, more }: { c: ClaimView; more: number }) {
  const sp = useSearchParams();
  const q = new URLSearchParams(sp);
  q.set("step", "3");
  q.set("claim", c.id);
  const carc = c.remit?.adjustments[0];
  const rarc = c.remit?.remarks[0];
  return (
    <div className="mt-auto flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#fecaca] bg-[#fef2f2] px-4 py-3">
      <div className="min-w-0 text-[14px] text-[#7f1d1d]">
        <div className="flex flex-wrap items-center gap-2"><Status tone="danger">Actionable 835 Denial</Status><span className="font-semibold text-[#111827]">Claim #{c.pcn}, {c.personName} ({day(c.firstDate + "T18:00:00Z")}, <span className={MONO}>{money(c.totalCents)}</span>)</span>{more > 0 && <span>and {more} more</span>}</div>
        <div className="mt-1">
          {carc ? <><b className="font-semibold">CARC {carc.group}-{carc.reason}{rarc ? ` / RARC ${rarc}` : ""}:</b> {describeCarc(carc.reason)}{rarc ? `. ${describeRarc(rarc)}` : ""}.</> : c.statusMessage}
        </div>
      </div>
      <Link href={`/billing?${q}`} className={BTN_DARK}>Workup & Rebill →</Link>
    </div>
  );
}

function Rail({ ready, held, evv, payroll, periodStart, periodLabel, reviewer, clearinghouse }: {
  ready: WorkLine[]; held: WorkLine[]; evv: Workbench["evv"]; payroll: Workbench["payroll"]; periodStart: string; periodLabel: string; reviewer: string; clearinghouse: { key: string; connected: boolean };
}) {
  const [attested, setAttested] = useState(false);
  const [pending, start] = useTransition();
  const units = ready.reduce((n, l) => n + l.units, 0);
  const total = ready.reduce((n, l) => n + l.amountCents, 0);
  const heldCents = held.reduce((n, l) => n + l.amountCents, 0);
  const payHours = payroll.reduce((n, p) => n + p.hours, 0);
  const ids = ready.map((l) => l.visitId);
  const pct = evv.percent;
  const meets = pct != null && pct >= evv.threshold;
  return (
    <aside className={cx(CARD, SURFACE, "flex flex-col gap-3 p-4 lg:sticky lg:top-3")}>
      <div>
        <div className={cx(EYEBROW, "text-muted-foreground")}>Ready batch — MN-ITS 837P</div>
        <div className="text-[19px] font-semibold text-text-strong">{periodLabel} Export</div>
      </div>
      <div className={cx(CARD, "px-4 py-2")}>
        <Figure label="Verified clean claims" value={`${ready.length} line${ready.length === 1 ? "" : "s"}`} />
        <Figure label="Total billable units" value={`${units} units (${(units / 4).toFixed(1)} h)`} />
        <Figure label="Auto-held by scrubber" value={`${held.length} line${held.length === 1 ? "" : "s"} (${money(heldCents)})`} tone={held.length ? "danger" : undefined} />
        <div className={cx("mt-1 border-t pt-1", LINE)}><Figure label="Clean batch total" value={money(total)} tone="ok" strong /></div>
      </div>
      <div className={cx(CARD, "px-4 py-3")}>
        <div className="flex items-baseline justify-between gap-2">
          <span className={cx(EYEBROW, "text-muted-foreground")}>MN DHS EVV score</span>
          <span className={cx(MONO, "whitespace-nowrap text-[17px] font-semibold", meets ? TONE_TEXT.ok : TONE_TEXT.danger)}>{pct == null ? "No visits" : `${pct}%`}</span>
        </div>
        <div className="relative mt-2 h-2 rounded-full bg-[#e5e7eb]" role="img" aria-label={`${pct ?? 0}% real-time, minimum ${evv.threshold}%`}>
          <div className={cx("h-2 rounded-full", meets ? "bg-[#15803d]" : "bg-[#b91c1c]")} style={{ width: `${Math.min(100, pct ?? 0)}%` }} />
          <div className="absolute -top-1 h-4 w-0.5 bg-[#111827]" style={{ left: `${evv.threshold}%` }} />
        </div>
        <div className="mt-1 flex justify-between text-[13px] text-muted-foreground"><span><span className={MONO}>{evv.realTime} / {evv.total}</span> real-time visits</span><span className="whitespace-nowrap">{evv.threshold}% minimum</span></div>
        <div className={cx("mt-2 border-t pt-2 text-[13px] text-text", LINE)}>
          <div className="flex justify-between"><span>HHAeXchange submission</span><span className={cx(MONO, "font-medium")}>{evv.submitted} / {evv.required} accepted</span></div>
          <p className="mt-1 text-muted-foreground">Submit 100% of visits, edited and noncompliant ones included, by <b className="font-semibold text-text-strong">{new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${evv.deadline}T12:00:00Z`))}</b>. Never withhold a visit to protect the score.</p>
        </div>
      </div>
      <div className={cx(CARD, "px-4 py-3")}>
        <div className={cx(EYEBROW, "text-muted-foreground")}>Paired caregiver payroll ({payHours.toFixed(1)} h)</div>
        {payroll.length === 0 ? <p className="mt-1 text-[14px] text-muted-foreground">No completed visits.</p> : payroll.map((p) => (
          <div key={p.staffId} className="flex items-baseline justify-between gap-2 py-0.5 text-[14px]">
            <span className="min-w-0 truncate">{p.name}{p.title ? `, ${abbrTitle(p.title)}` : ""}</span>
            <span className={cx(MONO, "whitespace-nowrap")}>{p.hours.toFixed(1)} h <span className="text-[#d1d5db]">|</span> {money(p.grossCents)}</span>
          </div>
        ))}
        <p className="mt-1 text-[13px] text-muted-foreground">From verified clock times. SA billing caps never reduce pay.</p>
      </div>
      <label className={cx(CARD, "flex cursor-pointer items-start gap-2 px-4 py-3 text-[14px]")}>
        <input type="checkbox" checked={attested} onChange={(e) => setAttested(e.target.checked)} className="mt-0.5 size-4 accent-[#111827]" />
        <span><b className="font-semibold">Reviewer attestation:</b> I confirmed all {ready.length} clean claims match verified EVV and signed 245D notes. ({reviewer})</span>
      </label>
      <button type="button" disabled={!attested || !ids.length || pending} className="h-10 rounded-lg bg-primary text-[15px] font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50" onClick={() => start(async () => {
        const r = await downloadClaims(ids, attested);
        if (!r.ok) { toast.error(r.problems[0] ?? "Nothing was exported", { description: r.problems.slice(1).join(" ") }); return; }
        toast.success(r.message);
        if (r.batchId) { const a = document.createElement("a"); a.href = `/billing/batches/${r.batchId}/837`; a.click(); }
      })}>{pending ? "Generating…" : `Generate MN-ITS 837P File (${money(total)})`}</button>
      {clearinghouse.connected && clearinghouse.key !== "mock" && (
        <button type="button" disabled={!attested || !ids.length || pending} className={BTN} onClick={() => start(async () => { const r = await sendClaims(ids, attested); if (r.ok) toast.success(r.message); else toast.error(r.problems[0]); })}>Send to Waystar</button>
      )}
      <a aria-disabled={!attested} href={attested ? `/billing/payroll.csv?period=${periodStart}` : undefined} onClick={(e) => { if (!attested) { e.preventDefault(); toast.message("Tick the reviewer attestation first."); } }} className={cx(BTN, "h-10", !attested && "opacity-50")}>Download Payroll CSV ({payHours.toFixed(1)} h)</a>
      <div className="flex justify-between text-[13px] text-muted-foreground"><span>HIPAA audit log: {reviewer}</span><span>Zero PHI in URLs</span></div>
    </aside>
  );
}

function abbrTitle(t: string) {
  if (/coordinator and manager|dc\/dm/i.test(t)) return "DC/DM";
  if (/direct support/i.test(t)) return "DSP";
  if (/coordinator/i.test(t)) return "DC";
  if (/manager/i.test(t)) return "DM";
  return t;
}
export { abbrTitle };
