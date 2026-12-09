"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { DHS_EDIT_REASONS } from "@/evv/dhs-codes";
import { readDenial } from "@/billing/carc";
import { signMethodLabel } from "@/billing/scrub";
import type { AuthorizationSummary } from "@/billing/claims";
import type { ClaimView, Evidence, WorkLine, Workbench } from "@/billing/workbench";
import { stageRebill } from "./actions";
import { TakeBack } from "./claim-run";
import { CARD, codeLine, day, dob, EYEBROW, LINE, longDate, money, MONO, Ring, shortService, span, Status, SURFACE, time, TONE_TEXT, type Tone } from "./ui";

export function StepRemittances({ lines, claims, agreements, evidence, payroll, readyCents, readyCount, heldCents, heldCount, reviewer, focus, today }: {
  lines: WorkLine[]; claims: ClaimView[]; agreements: AuthorizationSummary[]; evidence: Record<string, Evidence>; payroll: Workbench["payroll"];
  readyCents: number; readyCount: number; heldCents: number; heldCount: number; reviewer: string; focus: string | null; today: string;
}) {
  const denied = claims.filter((c) => c.status === "denied");
  const actionable = denied.filter((c) => !c.workup);
  const [chosen, setChosen] = useState<string | null>(focus && denied.some((c) => c.id === focus) ? focus : actionable[0]?.id ?? denied[0]?.id ?? null);
  const claimOf = (visitId: string) => claims.find((c) => c.visitIds.includes(visitId));
  const payHours = payroll.reduce((n, p) => n + p.hours, 0);
  const payCents = payroll.reduce((n, p) => n + p.grossCents, 0);

  // Ledger: one group per client and service agreement, newest visit first.
  const groups = new Map<string, WorkLine[]>();
  for (const l of lines) (groups.get(l.agreementId) ?? groups.set(l.agreementId, []).get(l.agreementId)!).push(l);
  const ordered = [...groups.entries()].sort((a, b) => a[1][0].personName.localeCompare(b[1][0].personName));
  const current = denied.find((c) => c.id === chosen) ?? null;
  const batches = [...new Map(claims.map((c) => [c.batchId, c])).values()];

  return (
    <div>
      <div className={cx(CARD, SURFACE, "mb-4 grid gap-3 px-5 py-3 sm:grid-cols-2 lg:grid-cols-4")}>
        <Summary label="Ready for MN-ITS 837P" value={`${money(readyCents)} (${readyCount} line${readyCount === 1 ? "" : "s"})`} tone="ok" />
        <Summary label="Held pre-claim" value={`${money(heldCents)} (${heldCount} blocker${heldCount === 1 ? "" : "s"})`} tone={heldCount ? "warn" : "neutral"} />
        <Summary label="Actionable 835 denials" value={`${money(actionable.reduce((n, c) => n + c.totalCents, 0))} (${actionable.length} claim${actionable.length === 1 ? "" : "s"})`} tone={actionable.length ? "danger" : "neutral"} />
        <Summary label="Verified staff payroll" value={`${payHours.toFixed(1)} h (${money(payCents)})`} tone="neutral" />
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex min-w-0 flex-col gap-3">
          {ordered.length === 0 && <div className={cx(CARD, "px-5 py-8 text-center text-[14px] text-muted-foreground")}>No completed visits in this period.</div>}
          {ordered.map(([agId, ls]) => <LedgerGroup key={agId} lines={ls} ag={agreements.find((a) => a.agreementId === agId)} claimOf={claimOf} chosen={chosen} onChoose={setChosen} today={today} />)}
          {batches.length > 0 && (
            <div className={cx(CARD, "overflow-hidden")}>
              <div className={cx("border-b px-4 py-2.5", LINE, SURFACE)}><span className={cx(EYEBROW, "text-muted-foreground")}>Files sent this period</span></div>
              <ul>
                {batches.map((b) => (
                  <li key={b.batchId} className={cx("flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-[14px] first:border-t-0", LINE)}>
                    <span>837P <span className={MONO}>#{b.controlNumber}</span>, {new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(new Date(b.sentAt))}, {b.method === "download" ? "downloaded for Waystar" : b.clearinghouse === "mock" ? "mock, not sent" : "sent to Waystar"}</span>
                    <span className="flex items-center gap-3"><a href={`/billing/batches/${b.batchId}/837`} className="text-[13px] font-medium text-primary hover:underline">Download file</a>{!claims.some((c) => c.batchId === b.batchId && c.status === "paid") && <TakeBack batchId={b.batchId} />}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        {current ? <Workup key={current.id} c={current} lines={lines} evidence={evidence} reviewer={reviewer} /> : (
          <aside className={cx(CARD, SURFACE, "p-5 text-[14px]")}>
            <div className={cx(EYEBROW, "text-muted-foreground")}>Denial workup</div>
            <p className="mt-2 text-muted-foreground">No denials in this period. Upload an 835 ERA from Waystar to post payments and denials onto these claims.</p>
          </aside>
        )}
      </div>
    </div>
  );
}

function Summary({ label, value, tone }: { label: string; value: string; tone: Tone }) {
  return <div><div className={cx(EYEBROW, "text-muted-foreground")}>{label}</div><div className={cx(MONO, "text-[17px] font-semibold", tone === "neutral" ? "text-text-strong" : TONE_TEXT[tone])}>{value}</div></div>;
}

function pace(ag: AuthorizationSummary, today: string) {
  const used = (ag.authorized - Math.max(0, ag.left)) / ag.authorized;
  const startMs = +new Date(`${ag.startDate}T12:00:00Z`), endMs = +new Date(`${ag.endDate}T12:00:00Z`);
  const elapsed = Math.max(0, Math.min(1, (+new Date(`${today}T12:00:00Z`) - startMs) / Math.max(1, endMs - startMs)));
  if (ag.left <= 0) return { label: "Used up", tone: "danger" as const };
  if (used > elapsed + 0.1) return { label: "Ahead of pace", tone: "warn" as const };
  if (used < elapsed - 0.25) return { label: "Under pace", tone: "accent" as const };
  return { label: "On pace", tone: "accent" as const };
}

function LedgerGroup({ lines, ag, claimOf, chosen, onChoose, today }: { today: string; lines: WorkLine[]; ag?: AuthorizationSummary; claimOf: (v: string) => ClaimView | undefined; chosen: string | null; onChoose: (id: string) => void }) {
  const f = lines[0];
  const p = ag ? pace(ag, today) : null;
  const usedPct = ag ? ((ag.authorized - Math.max(0, ag.left)) / ag.authorized) * 100 : 0;
  const sorted = [...lines].sort((a, b) => +new Date(b.clockInAt) - +new Date(a.clockInAt));
  return (
    <section className={cx(CARD, "overflow-hidden")}>
      <header className={cx("flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3", LINE, SURFACE)}>
        <div className="min-w-0">
          <div className="text-[16px] font-semibold text-text-strong">{f.personName} <span className={cx(MONO, "text-[13px] font-normal text-muted-foreground")}>| PMI {f.pmi} | DOB {dob(f.dob)}</span></div>
          <div className="text-[13px] text-muted-foreground">{f.waiver ? `${f.waiver.toUpperCase()} Waiver | ` : ""}MMIS SA #{f.agreementNumber} (through {longDate(f.agreementEnd)})</div>
        </div>
        {ag && <div className="flex items-center gap-2"><Ring percent={usedPct} tone={p?.tone === "danger" ? "danger" : p?.tone === "warn" ? "warn" : "accent"} /><div className="text-right"><div className={cx(MONO, "text-[14px] font-semibold")}>{Math.max(0, ag.left).toLocaleString()} u left</div><div className="text-[13px] text-muted-foreground">{p?.label}</div></div></div>}
      </header>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] table-fixed text-[14px]">
          <colgroup><col className="w-[36%]" /><col /><col className="w-[72px]" /><col className="w-[92px]" /><col className="w-[156px]" /></colgroup>
          <tbody>
            {sorted.map((l) => {
              const c = claimOf(l.visitId);
              const s = rowStatus(l, c);
              const denied = c?.status === "denied";
              const on = denied && chosen === c!.id;
              return (
                <tr key={l.visitId} onClick={denied ? () => onChoose(c!.id) : undefined} className={cx("border-b last:border-b-0", LINE, denied && "cursor-pointer", on ? "bg-[#fef2f2]" : denied ? "bg-[#fffafa] hover:bg-[#fef2f2]" : "")}>
                  <td className="truncate px-4 py-2.5"><b className="font-semibold">{day(l.clockInAt)}</b> <span className="text-muted-foreground">({span(l.clockInAt, l.clockOutAt)})</span></td>
                  <td className="truncate px-3 py-2.5">{shortService(l.serviceCode, l.modifiers)} <span className={cx(MONO, "text-muted-foreground")}>{codeLine(l.serviceCode, l.modifiers)}</span></td>
                  <td className={cx(MONO, "px-3 py-2.5 text-right")}>{l.units} u</td>
                  <td className={cx(MONO, "px-3 py-2.5 text-right font-semibold")}>{money(l.amountCents)}</td>
                  <td className="px-4 py-2.5 text-right">{denied ? <button type="button" aria-pressed={on} onClick={(e) => { e.stopPropagation(); onChoose(c!.id); }}><Status tone="danger">{s.text}</Status></button> : <Status tone={s.tone}>{s.text}</Status>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function rowStatus(l: WorkLine, c?: ClaimView): { tone: Tone; text: string } {
  if (c?.status === "denied") { const a = c.remit?.adjustments[0]; return { tone: "danger", text: a ? `Denied ${a.group}-${a.reason}` : "Denied" }; }
  if (c?.status === "paid") return { tone: "ok", text: "Paid" };
  if (c?.status === "rejected") return { tone: "danger", text: "Rejected" };
  if (c) return { tone: "accent", text: c.status === "accepted" ? "Accepted" : "Submitted" };
  if (l.state === "ready") return { tone: "ok", text: "Ready" };
  if (l.kind === "signature") return { tone: "danger", text: "Missing sig" };
  if (l.kind === "overlap") return { tone: "danger", text: "1:1 overlap" };
  if (l.kind === "cap") return { tone: "warn", text: `+${l.workedUnits - (l.authLeft ?? 0)} u over cap` };
  return { tone: "danger", text: "Held" };
}

function Workup({ c, lines, evidence, reviewer }: { c: ClaimView; lines: WorkLine[]; evidence: Record<string, Evidence>; reviewer: string }) {
  const path = usePathname();
  const sp = useSearchParams();
  const ev = c.visitIds.map((v) => evidence[v]).find(Boolean) ?? null;
  const line = lines.find((l) => c.visitIds.includes(l.visitId));
  const reading = readDenial(c.remit?.adjustments ?? [], c.remit?.remarks ?? [], ev ? { edited: ev.manualEntry || !!ev.lastEdit, editReason: ev.lastEdit?.reason ?? null, clientSigned: !!ev.clientSignedAt, clockedOut: !!ev.clockOutAt } : null);
  const [reason, setReason] = useState<string>(reading.suggestedReason ?? "");
  const [signed, setSigned] = useState(false);
  const [pending, start] = useTransition();
  const q = new URLSearchParams(sp);
  if (ev) q.set("visit", ev.visitId);
  const deniedCents = c.remit ? c.remit.chargedCents - c.remit.paidCents : c.totalCents;
  const verdict = { correctable: { tone: "ok" as Tone, text: "Correctable: rebill w/ a replacement 837P" }, appeal: { tone: "warn" as Tone, text: "Appeal, not a rebill" }, no_rebill: { tone: "danger" as Tone, text: "Do not rebill" }, review: { tone: "warn" as Tone, text: "Needs review before rebilling" } }[reading.verdict];
  return (
    <aside className={cx(CARD, SURFACE, "flex flex-col gap-3 p-4 lg:sticky lg:top-3")} aria-label="Denial workup">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className={cx(EYEBROW, TONE_TEXT.danger)}>Denial workup — {c.workup ? "staged" : "actionable"}</div>
          <div className="text-[19px] font-semibold text-text-strong">Claim <span className={cx(MONO, "break-all text-[16px]")}>#{c.pcn}</span></div>
          <div className="text-[13px] text-muted-foreground">{c.personName}{line ? <> | PMI <span className={MONO}>{line.pmi}</span> | DOB <span className={MONO}>{dob(line.dob)}</span>{line.waiver ? ` | ${line.waiver.toUpperCase()}` : ""}</> : null}</div>
          <div className="text-[13px] text-muted-foreground">Date of service <span className={MONO}>{longDate(c.firstDate)}</span></div>
        </div>
        <Status tone="danger" className={MONO}>{money(deniedCents)} denied</Status>
      </div>
      <div className={cx(CARD, "px-3 py-3 text-[14px]")}>
        <div className={cx(EYEBROW, "text-muted-foreground")}>Payer classification (835 ERA)</div>
        <ul className="mt-1 space-y-1">{reading.codes.length ? reading.codes.map((x) => <li key={x.code}><b className={cx(MONO, "font-semibold")}>{x.code}</b> {x.meaning}</li>) : <li className="text-muted-foreground">{c.statusMessage ?? "No codes on the remittance."}</li>}</ul>
        <p className="mt-2 text-text">{reading.cause}</p>
        <div className="mt-2"><Status tone={verdict.tone}>{verdict.text}</Status></div>
      </div>
      <div className={cx(CARD, "px-3 py-3 text-[14px]")}>
        <div className={cx(EYEBROW, "text-muted-foreground")}>Verified underlying evidence</div>
        {ev ? (
          <p className="mt-1 leading-relaxed">
            Clock-in {time(ev.clockInAt)}{ev.clockOutAt ? `, clock-out ${time(ev.clockOutAt)}` : ", no clock-out"}{ev.manualEntry ? " (entered or edited by hand)" : " (captured in real time)"}.
            {ev.lastEdit && <> Edited by {ev.lastEdit.by} on {day(ev.lastEdit.at)} at {time(ev.lastEdit.at)}: “{ev.lastEdit.reason}”.</>}
            {ev.clientSignedAt ? <> Signed by {c.personName.split(" ")[0]} at {time(ev.clientSignedAt)}{ev.clientSignMethod ? <> w/ {signMethodLabel(ev.clientSignMethod)}</> : null}.</> : <> No client signature on file.</>}
          </p>
        ) : <p className="mt-1 text-muted-foreground">The note behind this claim is outside this period.</p>}
      </div>
      <div className={cx(CARD, "px-3 py-3 text-[14px]")}>
        <div className={cx(EYEBROW, "text-muted-foreground")}>Corrected submission (human review required)</div>
        <label className="mt-2 flex items-center justify-between gap-3">
          <span>EVV edit reason</span>
          <select value={reason} onChange={(e) => setReason(e.target.value)} className={cx(MONO, "h-9 max-w-[220px] rounded-lg border bg-white px-2 text-[13px]", LINE)}>
            <option value="">None</option>
            {Object.entries(DHS_EDIT_REASONS).map(([k, v]) => <option key={k} value={k}>{k} – {v}</option>)}
          </select>
        </label>
        <div className="mt-2 flex items-center justify-between gap-3"><span>Claim frequency</span><span className={cx(MONO, "font-semibold")}>7 – Replacement 837P</span></div>
        <div className="mt-1 flex items-center justify-between gap-3"><span>Payer claim number</span><span className={MONO}>{c.payerClaimNumber ?? "not on the 835"}</span></div>
        <label className="mt-3 flex items-start gap-2">
          <input type="checkbox" checked={signed} onChange={(e) => setSigned(e.target.checked)} className="mt-0.5 size-4 accent-[#111827]" />
          <span>I reviewed the evidence and sign off on this corrected claim. ({reviewer})</span>
        </label>
      </div>
      {c.workup ? (
        <div className="rounded-lg border border-[#bbf7d0] bg-[#f0fdf4] px-3 py-2 text-[14px] text-[#166534]">✓ Replacement staged {day(c.workup.at)}{c.workup.dhsReasonCode ? ` w/ reason ${c.workup.dhsReasonCode}` : ""}. Enter it in Waystar from the preview above.</div>
      ) : (
        <button type="button" disabled={!signed || pending || reading.verdict === "no_rebill"} className="h-10 rounded-lg bg-[#111827] text-[14px] font-medium text-white hover:bg-black disabled:opacity-50" onClick={() => start(async () => {
          const r = await stageRebill({ claimId: c.id, remittanceClaimId: c.remit?.id ?? null, dhsReasonCode: (reason || null) as never, signedOff: signed as true });
          if (r.ok) toast.success(r.message); else toast.error(r.message);
        })}>{pending ? "Staging…" : reason ? `Attach Reason Code ${reason} & Stage Rebill` : "Stage Rebill"}</button>
      )}
      <div className="grid grid-cols-2 gap-2">
        <a href={`/billing/denials/${c.id}/appeal`} target="_blank" rel="noopener" className={cx("inline-flex h-9 items-center justify-center rounded-lg border bg-white text-[14px] font-medium hover:bg-[#f7f6f2]", LINE)}>Generate Appeal Letter</a>
        {ev ? <Link href={`${path}?${q}`} className={cx("inline-flex h-9 items-center justify-center rounded-lg border bg-white text-[14px] font-medium hover:bg-[#f7f6f2]", LINE)}>Open {day(ev.clockInAt).split(", ")[1]} note</Link> : <span />}
      </div>
      <div className="flex justify-between text-[13px] text-muted-foreground"><span>Human sign-off required before submit</span><span>Audit logged: {reviewer}</span></div>
    </aside>
  );
}
