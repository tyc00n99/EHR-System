"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { RefreshCw } from "lucide-react";
import { cx } from "@/components/kit";
import type { SentRow } from "@/billing/workspace";
import { pollWaystar } from "./actions";
import { CARD, Drawer, Fact, Inset, MONO, IDENT, Pill, Row, TONAL, Table, day, money, neighbours, stamp } from "./parts";

const SOURCE: Record<string, string> = { submit: "Submitted", corrected: "Corrected (Freq 7)", "999": "999", "277CA": "277CA", "835": "835" };

/** Sent: claims in flight (sent, 999 accepted, awaiting 277CA, payer accepted), whatever the dates. */
export function SentTab({ rows, canPoll }: { rows: SentRow[]; canPoll: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const [polling, start] = useTransition();
  const row = rows.find((r) => r.id === open) ?? null;
  const nav = neighbours(rows, open, setOpen);
  return (
    <div className={cx("grid min-h-0 flex-1 items-start gap-[18px]", row ? "grid-cols-1 xl:grid-cols-[minmax(0,1fr)_416px]" : "grid-cols-1")}>
      <div className={cx(CARD, "min-w-0 p-3 sm:p-4")}>
        <div className="mb-2 flex justify-end">
          <button type="button" disabled={!canPoll || polling} className={TONAL}
            onClick={() => start(async () => { const r = await pollWaystar(); if (r.ok) toast.success(r.message); else toast.error(r.message); router.refresh(); })}>
            <RefreshCw size={14} aria-hidden className={polling ? "animate-spin" : ""} />Poll Waystar
          </button>
        </div>
        {rows.length === 0 ? (
          <div className="px-3 py-10 text-center text-[13.5px] text-[#8C857D]">Nothing in flight</div>
        ) : (
          <Table label="Claims in flight" head={[{ label: "Sent", className: "hidden sm:table-cell" }, { label: "Client" }, { label: "Service", className: "hidden md:table-cell" }, { label: "Amount", align: "right" }, { label: "Payer", className: "hidden sm:table-cell" }, { label: "Status" }]}>
            {rows.map((r) => (
              <Row key={r.id} on={r.id === open} onOpen={() => setOpen(r.id)} label={`${r.personName} ${r.batchTag}`}>
                <td className="hidden whitespace-nowrap sm:table-cell">
                  <div className={cx(MONO, "text-[#46413C]")}>{day(r.sentAt)}</div>
                  <div className={cx(IDENT, "text-[12px] text-[#8C857D]")}>{r.batchTag}</div>
                </td>
                <td className="min-w-0">
                  <div className="truncate font-medium text-[#1A1816]">{r.personName}</div>
                  <div className={cx(IDENT, "text-[12px] text-[#8C857D]")}><span className="sm:hidden">{day(r.sentAt)} | </span>{r.pmi}</div>
                </td>
                <td className="hidden md:table-cell">
                  <div className="whitespace-nowrap text-[#1A1816]">{r.service}</div>
                  <div className={cx(IDENT, "text-[12px] text-[#8C857D]")}>{r.code}</div>
                </td>
                <td className={cx(MONO, "whitespace-nowrap text-right text-[#1A1816]")}>{money(r.totalCents)}</td>
                <td className="hidden whitespace-nowrap text-[#46413C] sm:table-cell">{r.payer}</td>
                <td><Pill mark={r.stage} dot={r.awaiting277} /></td>
              </Row>
            ))}
          </Table>
        )}
      </div>
      {row && (
        <Drawer label="Claim in flight" kicker={`Sent ${row.batchTag}`} tone={row.awaiting277 ? "warn" : "quiet"} title={row.personName}
          identity={`PMI ${row.pmi} | ${row.payer}`} onClose={() => setOpen(null)} {...nav} pinClaimId={row.id}
          actions={<button type="button" disabled={!canPoll || polling} className={cx(TONAL, "flex-1")}
            onClick={() => start(async () => { const r = await pollWaystar(); if (r.ok) toast.success(r.message); else toast.error(r.message); router.refresh(); })}>Poll Waystar</button>}>
          <Inset title="Waystar Submission">
            <Fact label="Waystar batch ID"><span className={IDENT}>{row.externalId ?? row.batchTag}</span></Fact>
            <Fact label="Submitted"><span className={MONO}>{stamp(row.sentAt)}</span></Fact>
            <Fact label="CLM01"><span className={MONO}>{row.pcn}</span></Fact>
            {row.icn && <Fact label="Payer ICN"><span className={IDENT}>{row.icn}</span></Fact>}
            <Fact label="Frequency"><span className={MONO}>{row.frequency}</span></Fact>
            <Fact label="Dates of service"><span className={MONO}>{day(row.firstDate)}{row.lastDate !== row.firstDate ? ` – ${day(row.lastDate)}` : ""}</span></Fact>
            <Fact label="Lines / Amount" strong><span className={MONO}>{row.lines} / {money(row.totalCents)}</span></Fact>
          </Inset>
          <Inset title="999 / 277CA Trail">
            {row.trail.length === 0 ? <div className="py-1 text-[13.5px] text-[#8C857D]">No acknowledgments yet</div> : row.trail.map((t, i) => (
              <div key={i} className="flex items-baseline justify-between gap-4 py-[5px] text-[13.5px]">
                <span className="min-w-0">
                  <span className="font-medium text-[#1A1816]">{SOURCE[t.source] ?? t.source}</span> <span className="text-[#68625A]">{t.status.replaceAll("_", " ")}</span>
                  {t.message && <span className="block truncate text-[12.5px] text-[#68625A]">{t.message}</span>}
                </span>
                <span className={cx(MONO, "shrink-0 text-[12.5px] text-[#8C857D]")}>{stamp(t.at)}</span>
              </div>
            ))}
          </Inset>
        </Drawer>
      )}
    </div>
  );
}
