"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { SelectMenu } from "@/components/select-menu";
import type { DenialRow } from "@/billing/workspace";
import { payerChips } from "@/billing/mn-payers";
import { resendCorrected, resendNewClaim, resendRejected, resendVoid } from "./actions";
import { Alert, CARD, Chip, Drawer, Fact, Inset, MONO, IDENT, PRIMARY, Pill, Row, TONAL, Table, day, dob, longDay, money, neighbours } from "./parts";
import type { Mark } from "@/billing/workspace";

const VOID_BUTTON = PRIMARY.replace("bg-primary ", "bg-[#A62B2B] ").replace("hover:bg-primary-hover", "hover:bg-[#8E2323]").replace("text-primary-foreground", "text-white");

type Sort = "urgent" | "amount" | "newest";
const SORTS: { value: Sort; label: string }[] = [
  { value: "urgent", label: "Urgent cutoff" },
  { value: "amount", label: "Highest $" },
  { value: "newest", label: "Newest" },
];

/** Within 14 days of the appeal / timely-filing cutoff the badge turns amber, within 3 (or past it) red. */
export function cutoffMark(daysLeft: number | null): Mark | null {
  if (daysLeft == null) return null;
  if (daysLeft < 0) return { label: "Past cutoff", tone: "danger" };
  if (daysLeft <= 3) return { label: `${daysLeft}d left`, tone: "danger" };
  if (daysLeft <= 14) return { label: `${daysLeft}d left`, tone: "warn" };
  return { label: `${daysLeft}d left`, tone: "quiet" };
}

function sortRows(rows: DenialRow[], sort: Sort): DenialRow[] {
  const out = [...rows];
  if (sort === "amount") return out.sort((a, b) => b.deniedCents - a.deniedCents || b.date.localeCompare(a.date));
  if (sort === "newest") return out.sort((a, b) => (b.remitDate ?? b.date).localeCompare(a.remitDate ?? a.date) || b.date.localeCompare(a.date));
  const left = (r: DenialRow) => r.appealDaysLeft ?? Number.POSITIVE_INFINITY;
  return out.sort((a, b) => left(a) - left(b) || b.deniedCents - a.deniedCents);
}

/** Denials: claims a payer denied or short-paid, and claims Waystar rejected before adjudication. */
export function DenialsTab({ rows, canResend }: { rows: DenialRow[]; canResend: boolean }) {
  const [payer, setPayer] = useState("all");
  const [sort, setSort] = useState<Sort>("urgent");
  const [open, setOpen] = useState<string | null>(null);
  const chips = useMemo(() => payerChips(rows.map((r) => r.payer)), [rows]);
  const shown = useMemo(() => sortRows(rows.filter((r) => payer === "all" || r.payer === payer), sort), [rows, payer, sort]);
  const urgent = rows.filter((r) => r.appealDaysLeft != null && r.appealDaysLeft <= 14).length;
  const row = shown.find((r) => r.id === open) ?? null;
  const nav = neighbours(shown, open, setOpen);
  return (
    <div className={cx("grid min-h-0 flex-1 items-start gap-[18px]", row ? "grid-cols-1 xl:grid-cols-[minmax(0,1fr)_416px]" : "grid-cols-1")}>
      <div className={cx(CARD, "min-w-0 p-3 sm:p-4")}>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1">
            <Chip on={payer === "all"} onClick={() => setPayer("all")}>All Payers <span className={MONO}>({rows.length})</span></Chip>
            {chips.map((p) => <Chip key={p} on={payer === p} onClick={() => setPayer(p)}>{p} <span className={MONO}>({rows.filter((r) => r.payer === p).length})</span></Chip>)}
          </div>
          <div className="flex shrink-0 items-center gap-2 pb-1">
            {urgent > 0 && <Pill mark={{ label: `${urgent} near cutoff`, tone: "warn" }} dot />}
            <div className="w-[150px]"><SelectMenu value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort denials">
              {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </SelectMenu></div>
          </div>
        </div>
        {shown.length === 0 ? (
          <div className="px-3 py-10 text-center text-[13.5px] text-[#8C857D]">No denials</div>
        ) : (
          <Table label="Denied claims" head={[{ label: "Date", className: "hidden sm:table-cell" }, { label: "Client" }, { label: "Service / ICN", className: "hidden md:table-cell" }, { label: "Denied Amount", align: "right" }, { label: "CARC Code", className: "hidden sm:table-cell" }, { label: "Cutoff", className: "hidden lg:table-cell" }, { label: "Status" }]}>
            {shown.map((r) => {
              const cut = cutoffMark(r.appealDaysLeft);
              return (
                <Row key={r.id} on={r.id === open} onOpen={() => setOpen(r.id)} label={`${r.personName} ${day(r.date)}`}>
                  <td className={cx(MONO, "hidden whitespace-nowrap text-[#46413C] sm:table-cell")}>{day(r.date)}</td>
                  <td className="min-w-0">
                    <div className="truncate font-medium text-[#1A1816]">{r.personName}</div>
                    <div className={cx(IDENT, "text-[12px] text-[#8C857D]")}><span className="sm:hidden">{day(r.date)} | </span>{r.pmi}</div>
                  </td>
                  <td className="hidden md:table-cell">
                    <div className="whitespace-nowrap text-[#1A1816]">{r.service}{r.lines.length > 1 && <span className={cx(MONO, "text-[#8C857D]")}> ({r.lines.length} lines)</span>}</div>
                    <div className={cx(IDENT, "text-[12px] text-[#8C857D]")}>{r.icn ?? r.code}</div>
                  </td>
                  <td className={cx(MONO, "whitespace-nowrap text-right")}>
                    <div className="text-[#1A1816]">{money(r.deniedCents)}</div>
                    <div className="text-[12px] text-[#8C857D]">Paid {money(r.paidCents)}</div>
                  </td>
                  <td className="hidden sm:table-cell">
                    {r.carc ? <Pill mark={{ label: r.carc, tone: "danger" }} /> : <Pill mark={{ label: r.kind === "rejected" ? "Rejected" : "—", tone: r.kind === "rejected" ? "danger" : "quiet" }} />}
                  </td>
                  <td className="hidden lg:table-cell">
                    {cut ? <Pill mark={cut} className={MONO} /> : <span className="text-[13px] text-[#8C857D]">—</span>}
                    {r.appealCutoff && <div className={cx(MONO, "text-[12px] text-[#8C857D]")}>{day(r.appealCutoff)}</div>}
                  </td>
                  <td>
                    <Pill mark={r.status} />
                    {cut && cut.tone !== "quiet" && <div className="mt-1 lg:hidden"><Pill mark={cut} className={MONO} /></div>}
                  </td>
                </Row>
              );
            })}
          </Table>
        )}
      </div>
      {row && <DenialDrawer key={row.id} row={row} canResend={canResend} onClose={() => setOpen(null)} {...nav} />}
    </div>
  );
}

type FixKey = "agreement" | "rendering" | "units" | "modifier";
const FIX_KEYS: FixKey[] = ["agreement", "modifier", "units", "rendering"];
const FIX_LABEL: Record<FixKey, string> = { agreement: "Service Agreement #", modifier: "Modifiers", units: "Units", rendering: "Rendering ID" };

/** Fills units line by line in date order without passing `max`; null when it cannot keep every line above zero. */
function capLines(lines: DenialRow["lines"], max: number): Record<string, number> | null {
  let room = max;
  const out: Record<string, number> = {};
  for (const l of [...lines].sort((a, b) => a.date.localeCompare(b.date))) {
    const u = Math.min(l.units, room);
    if (u <= 0) return null;
    out[l.ref] = u;
    room -= u;
  }
  return out;
}

function DenialDrawer({ row, canResend, onClose, onPrev, onNext }: { row: DenialRow; canResend: boolean; onClose: () => void; onPrev: (() => void) | null; onNext: (() => void) | null }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const resubmit = row.kind === "rejected" && !row.icn;
  const [type, setType] = useState(resubmit ? "1" : row.posture === "APPEAL" ? "appeal" : row.newClaimFirst ? "new" : "7");
  const [confirmVoid, setConfirmVoid] = useState(false);
  const [agreement, setAgreement] = useState(row.agreementNumber);
  const [rendering, setRendering] = useState(row.renderingId);
  const [mods, setMods] = useState(row.modifiers.join(" "));
  const [lineUnits, setLineUnits] = useState<Record<string, string>>(() => Object.fromEntries(row.lines.map((l) => [l.ref, String(l.units)])));
  const s = row.suggestedFixes;
  const primary: FixKey = row.field && (FIX_KEYS as string[]).includes(row.field) ? (row.field as FixKey) : "agreement";
  const others = FIX_KEYS.filter((k) => k !== primary);
  const suggests = (k: FixKey) => (k === "agreement" ? !!s.currentAgreementNumber : k === "modifier" ? !!s.currentModifiers : k === "rendering" ? !!s.currentRenderingId : s.maxRemainingUnits != null);
  const [more, setMore] = useState(() => others.some(suggests));

  const codes = [row.carc, row.rarc].filter(Boolean).join(" / ");
  const kicker = row.kind === "rejected" ? "Waystar rejection" : `835 ${row.shortPaid ? "short pay" : "denial"}${codes ? ` — CARC ${row.carc}${row.rarc ? ` / RARC ${row.rarc}` : ""}` : ""}`;
  const canFix = (row.kind === "denied" && (!!row.icn || row.trueDenial)) || row.kind === "rejected";
  const types = resubmit
    ? [{ value: "1", label: "Corrected — Freq 1 (Waystar Resubmit)" }]
    : [
        ...(row.trueDenial ? [{ value: "new", label: "New claim — Freq 1 (new CLM01)" }] : []),
        { value: "7", label: row.trueDenial && row.newClaimFirst ? "Corrected — Freq 7 (DHS may hold up to 90 days)" : "Corrected — Freq 7 (REF*F8)" },
        ...(row.voidable ? [{ value: "8", label: "Void — Freq 8" }] : []),
        { value: "appeal", label: "Appeal" },
      ];
  const field = "h-9 w-[150px] rounded-[9px] bg-white px-2.5 text-right text-[16px] text-[#1A1816] outline-none focus:ring-2 focus:ring-[#B85A3F]/25 sm:text-[13.5px]";

  const parsedUnits = row.lines.map((l) => ({ ...l, next: Number(lineUnits[l.ref] || 0) }));
  const changedUnits = parsedUnits.filter((l) => l.next !== l.units);
  const unitsInvalid = parsedUnits.some((l) => !Number.isInteger(l.next) || l.next <= 0);
  const previewCents = parsedUnits.reduce((n, l) => n + (l.next !== l.units && row.rateCents != null ? l.next * row.rateCents : l.amountCents), 0);
  const sendCents = type === "8" ? row.billedCents : previewCents;

  const fixes = () => ({
    claimId: row.id, remittanceClaimId: row.remittanceClaimId,
    agreementNumber: agreement.trim() !== row.agreementNumber ? agreement.trim() : undefined,
    renderingId: rendering.trim() !== row.renderingId ? rendering.trim() : undefined,
    lineUnits: changedUnits.length ? Object.fromEntries(changedUnits.map((l) => [l.ref, l.next])) : undefined,
    modifiers: mods.trim() !== row.modifiers.join(" ") ? mods.trim().toUpperCase().split(/\s+/).filter(Boolean) : undefined,
  });
  const done = (r: { ok: boolean; message: string }) => { if (r.ok) { toast.success(r.message); onClose(); router.refresh(); } else toast.error(r.message); };
  const send = () => {
    if (type === "8" && !confirmVoid) { setConfirmVoid(true); return; }
    start(async () => {
      if (type === "8") done(await resendVoid({ claimId: row.id, remittanceClaimId: row.remittanceClaimId }));
      else if (type === "1") done(await resendRejected(fixes()));
      else if (type === "new") done(await resendNewClaim(fixes()));
      else done(await resendCorrected(fixes()));
    });
  };

  const apply = (k: FixKey) => {
    if (k === "agreement" && s.currentAgreementNumber) setAgreement(s.currentAgreementNumber);
    if (k === "modifier" && s.currentModifiers) setMods(s.currentModifiers.join(" "));
    if (k === "rendering" && s.currentRenderingId) setRendering(s.currentRenderingId);
    if (k === "units" && s.maxRemainingUnits != null) {
      const capped = capLines(row.lines, s.maxRemainingUnits);
      if (capped) setLineUnits(Object.fromEntries(Object.entries(capped).map(([ref, n]) => [ref, String(n)])));
    }
    toast.message("Filled from the current record. Review, then resend.");
  };

  const billedUnits = row.lines.reduce((n, l) => n + l.units, 0);
  const suggestion = (k: FixKey): { text: React.ReactNode; canApply: boolean } | null => {
    if (k === "agreement" && s.currentAgreementNumber) return { text: <>Client&apos;s active agreement is now <span className={IDENT}>{s.currentAgreementNumber}</span></>, canApply: agreement.trim() !== s.currentAgreementNumber };
    if (k === "modifier" && s.currentModifiers) return { text: <>Client&apos;s active agreement now uses <span className={IDENT}>{[row.code.split(" ")[0], ...s.currentModifiers].join(" ")}</span></>, canApply: mods.trim().toUpperCase() !== s.currentModifiers.join(" ") };
    if (k === "rendering" && s.currentRenderingId) return { text: <>Caregiver&apos;s {row.renderingType === "npi" ? "NPI" : "UMPI"} on file is now <span className={IDENT}>{s.currentRenderingId}</span></>, canApply: rendering.trim() !== s.currentRenderingId };
    if (k === "units" && s.maxRemainingUnits != null) {
      if (s.maxRemainingUnits <= 0) return { text: "No units left on the authorization. Ask the county for an addendum, or appeal.", canApply: false };
      const fits = s.maxRemainingUnits < billedUnits && !!capLines(row.lines, s.maxRemainingUnits);
      return { text: <>Authorization has <span className={MONO}>{s.maxRemainingUnits.toLocaleString("en-US")}</span> units left; billed <span className={MONO}>{billedUnits.toLocaleString("en-US")}</span></>, canApply: fits };
    }
    return null;
  };

  const renderField = (k: FixKey) => {
    const sug = suggestion(k);
    return (
      <div key={k} className="py-[5px]">
        {k === "units" && row.lines.length > 1 ? (
          <div>
            <div className="py-[5px] text-[13.5px] text-[#46413C]">Units by line</div>
            {row.lines.map((l) => (
              <FixField key={l.ref} label={day(l.date)} mono>
                <input aria-label={`Units on ${day(l.date)}`} inputMode="numeric" value={lineUnits[l.ref] ?? ""} onChange={(e) => setLineUnits((u) => ({ ...u, [l.ref]: e.target.value.replace(/\D/g, "") }))} className={cx(field, MONO)} />
              </FixField>
            ))}
          </div>
        ) : k === "units" ? (
          <FixField label="Units"><input aria-label="Units" inputMode="numeric" value={lineUnits[row.lines[0]?.ref] ?? ""} onChange={(e) => row.lines[0] && setLineUnits({ [row.lines[0].ref]: e.target.value.replace(/\D/g, "") })} className={cx(field, MONO)} /></FixField>
        ) : k === "agreement" ? (
          <FixField label={FIX_LABEL.agreement}><input aria-label={FIX_LABEL.agreement} value={agreement} onChange={(e) => setAgreement(e.target.value)} className={cx(field, IDENT)} /></FixField>
        ) : k === "modifier" ? (
          <FixField label={FIX_LABEL.modifier}><input aria-label={FIX_LABEL.modifier} value={mods} onChange={(e) => setMods(e.target.value)} className={cx(field, IDENT)} /></FixField>
        ) : (
          <FixField label={`Rendering ${row.renderingType === "npi" ? "NPI" : "UMPI"}`}><input aria-label="Rendering ID" value={rendering} onChange={(e) => setRendering(e.target.value)} className={cx(field, IDENT)} /></FixField>
        )}
        {sug && (
          <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 pb-1 text-right text-[12.5px] text-[#68625A]">
            <span>{sug.text}</span>
            {sug.canApply && (
              <button type="button" onClick={() => apply(k)}
                className="inline-flex h-6 items-center rounded-full bg-[#FDF2EE] px-2.5 text-[12.5px] font-medium text-[#8F3F29] transition-[background-color,transform] hover:bg-[#FBE7E0] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100">
                Apply
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  const disabled = !canResend || !canFix || type === "appeal" || busy || (type !== "8" && unitsInvalid);
  const buttonLabel = busy ? "Sending…" : type === "8" ? (confirmVoid ? "Confirm Void" : "Void Claim") : type === "1" ? "Resubmit" : type === "new" ? "Send New Claim" : "Resend Corrected";

  return (
    <Drawer label={row.kind === "rejected" ? "Waystar rejection" : "835 denial"} kicker={kicker} tone="danger" title={row.personName}
      identity={`PMI ${row.pmi} | DOB ${dob(row.dob)}${row.waiver ? ` | ${row.waiver}` : ""}`}
      onPrev={onPrev} onNext={onNext} onClose={onClose} pinClaimId={row.id}
      actions={<>
        {confirmVoid ? (
          <button type="button" onClick={() => setConfirmVoid(false)} className={cx(TONAL, "flex-1")}>Keep Claim</button>
        ) : (
          <a href={`/billing/denials/${row.id}/appeal`} target="_blank" rel="noopener" className={cx(TONAL, "flex-1")}>Draft Appeal</a>
        )}
        <button type="button" disabled={disabled} onClick={send} className={cx(type === "8" ? VOID_BUTTON : PRIMARY, "flex-[1.4]")}>
          {buttonLabel}{!busy && <span className={MONO}>&nbsp;({money(sendCents)})</span>}
        </button>
      </>}>
      <Alert tone="danger">{row.headline}</Alert>
      {confirmVoid && (
        <Alert tone="warn">Void this claim with the payer (Freq 8)? This cancels the claim using original ICN <span className={IDENT}>{row.icn}</span>. Its units go back on the authorization once the payer&apos;s 835 confirms the reversal.</Alert>
      )}
      <Inset title={row.kind === "rejected" ? "Waystar Rejection" : "Waystar 835 Remittance"}>
        <Fact label="ERA / EFT #"><span className={MONO}>{row.era ?? "—"}</span></Fact>
        <Fact label="Original ICN"><span className={IDENT}>{row.icn ?? "—"}</span></Fact>
        <Fact label="Payer">{row.payerName}</Fact>
        <Fact label="Service">{row.service} <span className={cx(IDENT, "text-[#68625A]")}>{row.code}</span></Fact>
        <Fact label="Billed → Paid" strong><span className={MONO}>{money(row.billedCents)} → {money(row.paidCents)}</span></Fact>
        {row.appealCutoff && (
          <Fact label="Appeal Cutoff" tone={(cutoffMark(row.appealDaysLeft)?.tone ?? "warn") === "danger" ? "danger" : "warn"}>
            <span className={MONO}>{longDay(row.appealCutoff)}{row.appealDaysLeft != null && ` (${row.appealDaysLeft < 0 ? "passed" : `${row.appealDaysLeft}d left`})`}</span>
          </Fact>
        )}
      </Inset>
      {canFix && (
        <Inset title={type === "8" ? "Void (837P Freq 8)" : type === "1" ? "Fix & Resubmit (837P Freq 1)" : type === "new" ? "Fix & Bill Again (837P Freq 1, new CLM01)" : "Fix & Resubmit (837P Freq 7)"}>
          {type === "8" ? (
            <p className="py-[5px] text-[13.5px] text-[#46413C]">A void sends the claim exactly as billed, citing the original ICN, and asks the payer to cancel it.</p>
          ) : (
            <>
              {renderField(primary)}
              <button type="button" aria-expanded={more} onClick={() => setMore((m) => !m)} className="py-1.5 text-[13px] font-medium text-[#8F3F29] hover:underline">
                {more ? "Hide other fields" : "Edit other fields"}
              </button>
              {more && others.map(renderField)}
            </>
          )}
          <FixField label="Submission Type">
            <div className="w-full min-w-0 sm:w-[240px]"><SelectMenu value={type} disabled={resubmit} onChange={(e) => { setType(e.target.value); setConfirmVoid(false); }} aria-label="Submission type">
              {types.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </SelectMenu></div>
          </FixField>
          <Fact label="HHAeXchange EVV" tone={row.evv.tone}>{row.evv.label}</Fact>
        </Inset>
      )}
    </Drawer>
  );
}

function FixField({ label, children, mono }: { label: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <label className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-[5px] text-[13.5px]">
      <span className={cx("shrink-0 text-[#46413C]", mono && MONO)}>{label}</span>{children}
    </label>
  );
}
