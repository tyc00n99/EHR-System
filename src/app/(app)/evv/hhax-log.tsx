"use client";

import { Fragment, useState } from "react";
import { ChevronRight } from "lucide-react";
import { cx } from "@/components/kit";
import { Pill } from "./evv-table";
import { CARD, IDENT, MONO } from "./ui";

export interface LogRow {
  id: string;
  at: string;
  endpoint: string;
  sent: number;
  accepted: number;
  rejected: number;
  pending: number;
  action: string;
  /** Non-PHI detail: counts by status and the aggregator's rejection codes. */
  detail: { statuses: { label: string; count: number }[]; codes: string[]; attempts: number };
}

export interface Pipeline {
  adapter: string;
  environment: string;
  configured: boolean;
  submissionEnabled: boolean;
  problems: number;
  blocked: number;
  awaiting: number;
}

/**
 * HHAX Log (Dec 14, 2026, Option 2): a pipeline strip over the HHAeXchange MN v2 transaction ledger.
 * Ids, endpoints, counts and codes only, never a name or a PMI.
 */
export function HhaxLog({ rows, pipeline, rangeLabel }: { rows: LogRow[]; pipeline: Pipeline; rangeLabel: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const live = pipeline.configured && pipeline.submissionEnabled;
  const th = "h-9 px-3 text-left text-[12px] font-semibold text-muted-foreground";
  const td = "px-3 py-3";
  return (
    <div className="grid gap-[18px]">
      <section className={cx(CARD, "flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3.5 text-[13.5px]")}>
        <span className="inline-flex items-center gap-2 font-semibold text-text">
          <span aria-hidden className={cx("size-1.5 rounded-full", live ? "bg-ok" : "bg-warn")} />HHAeXchange MN v2 Pipeline
        </span>
        <span className="text-muted-foreground">{pipeline.adapter}{pipeline.environment ? `, ${pipeline.environment}` : ""}</span>
        <span className="text-muted-foreground">{pipeline.configured ? "OAuth credentials ready" : "OAuth credentials not set"}</span>
        {!pipeline.submissionEnabled && <span className="text-muted-foreground">Sending is off</span>}
        <span className={cx("text-muted-foreground", MONO)}>{pipeline.blocked} blocked batch{pipeline.blocked === 1 ? "" : "es"}</span>
        <span className="ml-auto">{pipeline.awaiting ? <Pill tone="warn"><span className={MONO}>{pipeline.awaiting} awaiting poll</span></Pill> : <Pill tone="quiet">Nothing awaiting poll</Pill>}</span>
      </section>

      <section className={cx(CARD, "p-5")}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[17px] font-semibold text-text">HHAeXchange v2 Transaction Ledger</h2>
            <p className="mt-0.5 text-[13px] text-muted-foreground">Batch IDs, timestamps and aggregator outcomes only. Client names and PMIs are left out of transmission logs.</p>
          </div>
          <span className={cx("text-[13px] text-muted-foreground", MONO)}>Period {rangeLabel}</span>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-[13.5px]">
            <thead>
              <tr className="border-b border-line">
                <th className={th}>Transaction ID</th><th className={th}>Timestamp</th><th className={th}>Endpoint</th>
                <th className={cx(th, "text-right")}>Sent</th><th className={cx(th, "text-right")}>Accepted</th><th className={cx(th, "text-right")}>Rejected</th><th className={th}>Outcome</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? <tr><td colSpan={7} className="px-3 py-14 text-center text-muted-foreground">No HHAX transactions in these dates.</td></tr> : rows.map((r) => {
                const on = open === r.id;
                return (
                  <Fragment key={r.id}>
                    <tr onClick={() => setOpen(on ? null : r.id)} aria-expanded={on} className="cursor-pointer border-b border-line transition-colors duration-150 hover:bg-well">
                      <td className={cx(td, "font-semibold text-text")}><span className="inline-flex items-center gap-1.5"><ChevronRight size={13} aria-hidden className={cx("text-hint transition-transform duration-150", on && "rotate-90")} /><span className={IDENT}>{r.id}</span></span></td>
                      <td className={cx(td, "text-text", MONO)}>{r.at}</td>
                      <td className={cx(td, "text-muted-foreground", IDENT)}>{r.endpoint}</td>
                      <td className={cx(td, "text-right text-text", MONO)}>{r.sent}</td>
                      <td className={cx(td, "text-right", r.accepted ? "text-ok" : "text-hint", MONO)}>{r.accepted}</td>
                      <td className={cx(td, "text-right")}>{r.rejected ? <span className={cx("rounded-full bg-danger-soft px-2 py-0.5 text-[12.5px] font-semibold text-danger", MONO)}>{r.rejected}</span> : <span className={cx("text-hint", MONO)}>0</span>}</td>
                      <td className={td}>{r.pending ? <Pill tone="warn">Awaiting poll</Pill> : <Pill tone="quiet">{r.action}</Pill>}</td>
                    </tr>
                    {on && (
                      <tr className="border-b border-line bg-well">
                        <td colSpan={7} className="px-3 py-3 pl-9 text-[13px] text-muted-foreground">
                          <div className="flex flex-wrap gap-x-6 gap-y-1">
                            {r.detail.statuses.map((x) => <span key={x.label}>{x.label}: <b className={cx("font-semibold text-text", MONO)}>{x.count}</b></span>)}
                            <span>Attempts: <b className={cx("font-semibold text-text", MONO)}>{r.detail.attempts}</b></span>
                            {r.detail.codes.length > 0 && <span>Rejection codes: <b className={cx("font-semibold text-text", IDENT)}>{r.detail.codes.join(", ")}</b></span>}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
