"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import type { QueueRow } from "@/billing/workspace";
import { capToRemaining, excludeLine, includeLine } from "./actions";
import { Alert, CARD, Chip, Drawer, Fact, Inset, MONO, IDENT, PRIMARY, Pill, Row, TONAL, Table, day, dob, money, neighbours } from "./parts";

const ATTENTION = "attention";

/** Queue: unclaimed lines in the date range, held ones pinned on top, with the 837P inspector beside. */
export function QueueTab({ rows }: { rows: QueueRow[] }) {
  const attention = rows.filter((r) => r.attention).length;
  const codes = useMemo(() => [...new Set(rows.map((r) => r.code.split(" ")[0]))].sort(), [rows]);
  const [filter, setFilter] = useState<string>(attention ? ATTENTION : "all");
  const [open, setOpen] = useState<string | null>(null);
  const shown = rows.filter((r) => filter === "all" ? true : filter === ATTENTION ? r.attention : r.code.startsWith(filter));
  const row = shown.find((r) => r.id === open) ?? null;
  const nav = neighbours(shown, open, setOpen);

  return (
    <div className={cx("grid min-h-0 flex-1 items-start gap-[18px]", row ? "grid-cols-1 xl:grid-cols-[minmax(0,1fr)_416px]" : "grid-cols-1")}>
      <div className={cx(CARD, "min-w-0 p-3 sm:p-4")}>
        <div className="mb-2 flex gap-2 overflow-x-auto pb-1">
          <Chip on={filter === ATTENTION} onClick={() => setFilter(ATTENTION)} dot={attention > 0}>Needs attention ({attention})</Chip>
          <Chip on={filter === "all"} onClick={() => setFilter("all")}>All {rows.length}</Chip>
          {codes.map((c) => <Chip key={c} on={filter === c} onClick={() => setFilter(c)}><span className={IDENT}>{c}</span></Chip>)}
        </div>
        {shown.length === 0 ? (
          <div className="px-3 py-10 text-center text-[13.5px] text-[#8C857D]">{filter === ATTENTION ? "Nothing held" : "No lines in this range"}</div>
        ) : (
          <Table label="Claim queue" head={[{ label: "Date", className: "hidden sm:table-cell" }, { label: "Client" }, { label: "Service", className: "hidden md:table-cell" }, { label: "Units / Amount", align: "right" }, { label: "EVV", className: "hidden sm:table-cell" }, { label: "Status" }]}>
            {shown.map((r) => (
              <Row key={r.id} on={r.id === open} onOpen={() => setOpen(r.id)} label={`${r.personName} ${day(r.date)}`}>
                <td className={cx(MONO, "hidden whitespace-nowrap text-[#46413C] sm:table-cell")}>{day(r.date)}</td>
                <td className="min-w-0">
                  <div className="truncate font-medium text-[#1A1816]">{r.personName}</div>
                  <div className={cx(IDENT, "text-[12px] text-[#8C857D]")}><span className="sm:hidden">{day(r.date)} | </span>{r.pmi}</div>
                </td>
                <td className="hidden md:table-cell">
                  <div className="whitespace-nowrap text-[#1A1816]">{r.service}</div>
                  <div className={cx(IDENT, "text-[12px] text-[#8C857D]")}>{r.code}</div>
                </td>
                <td className={cx(MONO, "whitespace-nowrap text-right")}>
                  <div className="text-[#1A1816]">{money(r.amountCents)}</div>
                  <div className="text-[12px] text-[#8C857D]">{r.units} u</div>
                </td>
                <td className="hidden sm:table-cell"><Pill mark={r.evv} dot={r.evv.label === "Pending"} /></td>
                <td>{r.excluded ? <span className="text-[13px] text-[#8C857D]">Excluded</span> : <Pill mark={r.status} />}</td>
              </Row>
            ))}
          </Table>
        )}
      </div>
      {row && <Inspector row={row} onClose={() => setOpen(null)} {...nav} />}
    </div>
  );
}

function Inspector({ row, onClose, onPrev, onNext }: { row: QueueRow; onClose: () => void; onPrev: (() => void) | null; onNext: (() => void) | null }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const tone = row.status.tone === "danger" || row.evv.tone === "danger" ? "danger" : row.status.tone === "warn" || row.evv.tone === "warn" ? "warn" : "quiet";
  const toggle = () => start(async () => {
    const r = row.excluded ? await includeLine(row.visitId) : await excludeLine(row.visitId);
    if (r.ok) { toast.success(r.message); router.refresh(); } else toast.error(r.message);
  });
  const split = () => start(async () => {
    const r = await capToRemaining(row.visitId);
    if (r.ok) { toast.success(r.message); router.refresh(); } else toast.error(r.message);
  });
  return (
    <Drawer label="837P claim inspector" kicker={row.kicker} tone={tone} title={row.personName}
      identity={`PMI ${row.pmi} | DOB ${dob(row.dob)}${row.waiver ? ` | ${row.waiver}` : ""}`}
      onPrev={onPrev} onNext={onNext} onClose={onClose}
      actions={<>
        <button type="button" disabled={busy || !!row.claimId} onClick={toggle} className={cx(TONAL, "flex-1")}>{row.excluded ? "Include" : "Exclude"}</button>
        {row.splitUnits && !row.excluded && (
          <button type="button" disabled={busy} onClick={split} className={cx(TONAL, "flex-1")}>Split & bill {row.splitUnits} u</button>
        )}
        {row.fix
          ? <Link href={row.fix.href} className={cx(PRIMARY, "flex-[1.4]")}>{row.fix.label}</Link>
          : <Link href={`/visits?open=${row.visitId}`} className={cx(PRIMARY, "flex-[1.4]")}>Open Note →</Link>}
      </>}>
      {row.alert && <Alert tone={tone === "danger" ? "danger" : "warn"}>{row.alert}</Alert>}
      <Inset title="837P Claim Line">
        <Fact label="Service">{row.service} <span className={cx(IDENT, "text-[#68625A]")}>{row.code}</span></Fact>
        <Fact label="Place of Service">{row.placeOfService}</Fact>
        <Fact label="Rendering staff">{row.rendering}</Fact>
        <Fact label="Authorization"><span className={IDENT}>{row.agreement}</span></Fact>
        <Fact label="Units / Amount" strong><span className={MONO}>{row.units} u / {money(row.amountCents)}</span></Fact>
        <Fact label="Route">{row.route}</Fact>
      </Inset>
      <Inset title="Pre-Claim Checks">
        {row.checks.map((c) => <Fact key={c.label} label={c.label} tone={c.tone}>{c.value}</Fact>)}
      </Inset>
    </Drawer>
  );
}
