"use client";

import { useMemo, useState } from "react";
import { cx } from "@/components/kit";
import type { PaidRow } from "@/billing/workspace";
import { CARD, Chip, Drawer, Fact, Inset, MONO, Row, Table, day, money, neighbours } from "./parts";

/** Paid: 835 remittances in the date range, one row per EFT or check, filterable by payer. */
export function PaidTab({ rows }: { rows: PaidRow[] }) {
  const payers = useMemo(() => [...new Set(rows.map((r) => r.payer))].sort(), [rows]);
  const [payer, setPayer] = useState("all");
  const [open, setOpen] = useState<string | null>(null);
  const shown = rows.filter((r) => payer === "all" || r.payer === payer);
  const row = shown.find((r) => r.id === open) ?? null;
  const nav = neighbours(shown, open, setOpen);
  return (
    <div className={cx("grid min-h-0 flex-1 items-start gap-[18px]", row ? "grid-cols-1 xl:grid-cols-[minmax(0,1fr)_416px]" : "grid-cols-1")}>
      <div className={cx(CARD, "min-w-0 p-3 sm:p-4")}>
        {payers.length > 1 && (
          <div className="mb-2 flex gap-2 overflow-x-auto pb-1">
            <Chip on={payer === "all"} onClick={() => setPayer("all")}>All Payers</Chip>
            {payers.map((p) => <Chip key={p} on={payer === p} onClick={() => setPayer(p)}>{p}</Chip>)}
          </div>
        )}
        {shown.length === 0 ? (
          <div className="px-3 py-10 text-center text-[13.5px] text-[#9ca3af]">No remittances in this range</div>
        ) : (
          <Table label="Remittances" head={[{ label: "Paid Date" }, { label: "EFT / Check #" }, { label: "Payer", className: "hidden sm:table-cell" }, { label: "Client / Claims", className: "hidden md:table-cell" }, { label: "Billed → Paid", align: "right" }, { label: "Status", className: "hidden sm:table-cell" }]}>
            {shown.map((r) => (
              <Row key={r.id} on={r.id === open} onOpen={() => setOpen(r.id)} label={`Remittance ${r.eft ?? ""}`}>
                <td className={cx(MONO, "whitespace-nowrap text-[#374151]")}>{r.paidDate ? day(r.paidDate) : "—"}</td>
                <td className={cx(MONO, "whitespace-nowrap text-[#111827]")}>{r.eft ?? "—"}</td>
                <td className="hidden whitespace-nowrap text-[#374151] sm:table-cell">{r.payer}</td>
                <td className="hidden md:table-cell">
                  <div className="truncate text-[#111827]">{r.claims.length === 1 ? r.claims[0].personName : `${new Set(r.claims.map((c) => c.personName)).size} clients`}</div>
                  <div className={cx(MONO, "text-[12px] text-[#9ca3af]")}>{r.claims.length} claim{r.claims.length === 1 ? "" : "s"}</div>
                </td>
                <td className={cx(MONO, "whitespace-nowrap text-right")}>
                  <span className="text-[#9ca3af]">{money(r.billedCents)} → </span><span className="text-[#111827]">{money(r.paidCents)}</span>
                </td>
                <td className="hidden text-[13px] text-[#9ca3af] sm:table-cell">Paid</td>
              </Row>
            ))}
          </Table>
        )}
      </div>
      {row && (
        <Drawer label="Remittance" kicker="835 remittance" tone="quiet" title={row.eft ? `EFT ${row.eft}` : "Remittance"}
          identity={`${row.payer}${row.paidDate ? ` | ${day(row.paidDate)}` : ""}`} onClose={() => setOpen(null)} {...nav}>
          <Inset title="Remittance">
            <Fact label="EFT / Check #"><span className={MONO}>{row.eft ?? "—"}</span></Fact>
            <Fact label="Payer">{row.payer}</Fact>
            <Fact label="Billed → Paid" strong><span className={MONO}>{money(row.billedCents)} → {money(row.paidCents)}</span></Fact>
          </Inset>
          <Inset title={`Claims (${row.claims.length})`}>
            {row.claims.map((c) => (
              <div key={c.pcn} className="flex items-baseline justify-between gap-4 py-[5px] text-[13.5px]">
                <span className="min-w-0"><span className="block truncate text-[#111827]">{c.personName}</span><span className={cx(MONO, "text-[12px] text-[#9ca3af]")}>{c.pcn}</span></span>
                <span className={cx(MONO, "shrink-0 text-[#111827]")}>{money(c.paidCents)}</span>
              </div>
            ))}
          </Inset>
        </Drawer>
      )}
    </div>
  );
}
