"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { SelectMenu } from "@/components/select-menu";
import type { DenialRow } from "@/billing/workspace";
import { resendCorrected } from "./actions";
import { Alert, CARD, Chip, Drawer, Fact, Inset, MONO, IDENT, PRIMARY, Pill, Row, TONAL, Table, day, dob, longDay, money, neighbours } from "./parts";

const PAYERS = ["MN-ITS", "UCare", "BluePlus", "Medica", "HealthPartners"];

/** Denials: claims a payer denied or short-paid, and claims Waystar rejected before adjudication. */
export function DenialsTab({ rows, canResend }: { rows: DenialRow[]; canResend: boolean }) {
  const [payer, setPayer] = useState("all");
  const [open, setOpen] = useState<string | null>(null);
  const present = useMemo(() => new Set(rows.map((r) => r.payer)), [rows]);
  const shown = rows.filter((r) => payer === "all" || r.payer === payer);
  const row = shown.find((r) => r.id === open) ?? null;
  const nav = neighbours(shown, open, setOpen);
  return (
    <div className={cx("grid min-h-0 flex-1 items-start gap-[18px]", row ? "grid-cols-1 xl:grid-cols-[minmax(0,1fr)_416px]" : "grid-cols-1")}>
      <div className={cx(CARD, "min-w-0 p-3 sm:p-4")}>
        <div className="mb-2 flex gap-2 overflow-x-auto pb-1">
          <Chip on={payer === "all"} onClick={() => setPayer("all")}>All Payers</Chip>
          {PAYERS.map((p) => <Chip key={p} on={payer === p} onClick={() => setPayer(p)}>{p}{present.has(p) ? ` (${rows.filter((r) => r.payer === p).length})` : ""}</Chip>)}
        </div>
        {shown.length === 0 ? (
          <div className="px-3 py-10 text-center text-[13.5px] text-[#8C857D]">No denials</div>
        ) : (
          <Table label="Denied claims" head={[{ label: "Date", className: "hidden sm:table-cell" }, { label: "Client" }, { label: "Service / ICN", className: "hidden md:table-cell" }, { label: "Denied Amount", align: "right" }, { label: "CARC Code", className: "hidden sm:table-cell" }, { label: "Status" }]}>
            {shown.map((r) => (
              <Row key={r.id} on={r.id === open} onOpen={() => setOpen(r.id)} label={`${r.personName} ${day(r.date)}`}>
                <td className={cx(MONO, "hidden whitespace-nowrap text-[#46413C] sm:table-cell")}>{day(r.date)}</td>
                <td className="min-w-0">
                  <div className="truncate font-medium text-[#1A1816]">{r.personName}</div>
                  <div className={cx(IDENT, "text-[12px] text-[#8C857D]")}><span className="sm:hidden">{day(r.date)} | </span>{r.pmi}</div>
                </td>
                <td className="hidden md:table-cell">
                  <div className="whitespace-nowrap text-[#1A1816]">{r.service}</div>
                  <div className={cx(IDENT, "text-[12px] text-[#8C857D]")}>{r.icn ?? r.code}</div>
                </td>
                <td className={cx(MONO, "whitespace-nowrap text-right")}>
                  <div className="text-[#1A1816]">{money(r.deniedCents)}</div>
                  <div className="text-[12px] text-[#8C857D]">Paid {money(r.paidCents)}</div>
                </td>
                <td className="hidden sm:table-cell">
                  {r.carc ? <Pill mark={{ label: r.carc, tone: "danger" }} /> : <Pill mark={{ label: r.kind === "rejected" ? "Rejected" : "—", tone: r.kind === "rejected" ? "danger" : "quiet" }} />}
                </td>
                <td><Pill mark={r.status} /></td>
              </Row>
            ))}
          </Table>
        )}
      </div>
      {row && <DenialDrawer key={row.id} row={row} canResend={canResend} onClose={() => setOpen(null)} {...nav} />}
    </div>
  );
}

const TYPES = [
  { value: "7", label: "Corrected — Freq 7 (REF*F8)" },
  { value: "8", label: "Void — Freq 8" },
  { value: "appeal", label: "Appeal" },
];

function DenialDrawer({ row, canResend, onClose, onPrev, onNext }: { row: DenialRow; canResend: boolean; onClose: () => void; onPrev: (() => void) | null; onNext: (() => void) | null }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [type, setType] = useState(row.posture === "APPEAL" ? "appeal" : "7");
  const [agreement, setAgreement] = useState(row.agreementNumber);
  const [rendering, setRendering] = useState(row.renderingId);
  const [units, setUnits] = useState(String(row.units));
  const [mods, setMods] = useState(row.modifiers.join(" "));
  const codes = [row.carc, row.rarc].filter(Boolean).join(" / ");
  const kicker = row.kind === "rejected" ? "Waystar rejection" : `835 ${row.shortPaid ? "short pay" : "denial"}${codes ? ` — CARC ${row.carc}${row.rarc ? ` / RARC ${row.rarc}` : ""}` : ""}`;
  const canFix = row.kind === "denied" && !!row.icn;
  const field = "h-9 w-[150px] rounded-[9px] bg-white px-2.5 text-right text-[13.5px] text-[#1A1816] outline-none focus:ring-2 focus:ring-[#B85A3F]/25";
  const resend = () => start(async () => {
    const r = await resendCorrected({
      claimId: row.id, remittanceClaimId: row.remittanceClaimId,
      agreementNumber: agreement !== row.agreementNumber ? agreement : undefined,
      renderingId: rendering !== row.renderingId ? rendering : undefined,
      units: Number(units) !== row.units ? Number(units) : undefined,
      modifiers: mods.trim() !== row.modifiers.join(" ") ? mods.trim().toUpperCase().split(/\s+/).filter(Boolean) : undefined,
    });
    if (r.ok) { toast.success(r.message); onClose(); router.refresh(); } else toast.error(r.message);
  });
  return (
    <Drawer label="835 denial" kicker={kicker} tone="danger" title={row.personName}
      identity={`PMI ${row.pmi} | DOB ${dob(row.dob)}${row.waiver ? ` | ${row.waiver}` : ""}`}
      onPrev={onPrev} onNext={onNext} onClose={onClose}
      actions={<>
        <a href={`/billing/denials/${row.id}/appeal`} target="_blank" rel="noopener" className={cx(TONAL, "flex-1")}>Draft Appeal</a>
        <button type="button" disabled={!canResend || !canFix || type !== "7" || busy} onClick={resend} className={cx(PRIMARY, "flex-[1.4]")}>
          {busy ? "Sending…" : <><span className="sm:hidden">Resend ({money(row.billedCents)})</span><span className="hidden sm:inline">Resend Corrected ({money(row.billedCents)})</span></>}
        </button>
      </>}>
      <Alert tone="danger">{row.headline}</Alert>
      <Inset title="Waystar 835 Remittance">
        <Fact label="ERA / EFT #"><span className={MONO}>{row.era ?? "—"}</span></Fact>
        <Fact label="Original ICN"><span className={IDENT}>{row.icn ?? "—"}</span></Fact>
        <Fact label="Payer">{row.payerName}</Fact>
        <Fact label="Service">{row.service} <span className={cx(IDENT, "text-[#68625A]")}>{row.code}</span></Fact>
        <Fact label="Billed → Paid" strong><span className={MONO}>{money(row.billedCents)} → {money(row.paidCents)}</span></Fact>
        {row.appealCutoff && <Fact label="Appeal Cutoff" tone="warn"><span className={MONO}>{longDay(row.appealCutoff)}</span></Fact>}
      </Inset>
      {canFix && (
        <Inset title="Fix & Resubmit (837P Freq 7)">
          {(row.field === "agreement" || row.field === null) && <FixField label="Service Agreement #"><input aria-label="Service Agreement #" value={agreement} onChange={(e) => setAgreement(e.target.value)} className={cx(field, MONO)} /></FixField>}
          {row.field === "rendering" && <FixField label="Rendering UMPI"><input aria-label="Rendering UMPI" value={rendering} onChange={(e) => setRendering(e.target.value)} className={cx(field, IDENT)} /></FixField>}
          {row.field === "units" && <FixField label="Units"><input aria-label="Units" inputMode="numeric" value={units} onChange={(e) => setUnits(e.target.value.replace(/\D/g, ""))} className={cx(field, MONO)} /></FixField>}
          {row.field === "modifier" && <FixField label="Modifier"><input aria-label="Modifier" value={mods} onChange={(e) => setMods(e.target.value)} className={cx(field, IDENT)} /></FixField>}
          <FixField label="Submission Type">
            <div className="w-full min-w-0 sm:w-[220px]"><SelectMenu value={type} onChange={(e) => setType(e.target.value)} aria-label="Submission type">
              {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </SelectMenu></div>
          </FixField>
          <Fact label="HHAeXchange EVV" tone={row.evv.tone}>{row.evv.label}</Fact>
        </Inset>
      )}
    </Drawer>
  );
}

function FixField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-[5px] text-[13.5px]">
      <span className="shrink-0 text-[#46413C]">{label}</span>{children}
    </label>
  );
}
