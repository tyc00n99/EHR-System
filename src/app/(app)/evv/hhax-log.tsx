import { cx } from "@/components/kit";
import { AMBER, CARD, MONO, QUIET, RED } from "./ui";

export interface LogRow { id: string; at: string; sent: number; accepted: number; rejected: number; pending: number; action: string }

/**
 * HHAX Log (Dec 10, 2026): recent HHAeXchange v2 transactions, one row per transaction id, with how
 * many visits it carried and what came back. Ids and counts only, never a name or a PMI.
 */
export function HhaxLog({ rows }: { rows: LogRow[] }) {
  const th = "px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6b7280] first:rounded-l-[9px] last:rounded-r-[9px]";
  const td = "px-3 py-2.5";
  return (
    <section className={cx(CARD, "p-3 sm:p-4")}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-separate border-spacing-y-[3px] text-[13.5px]">
          <thead><tr className="bg-[#f6f5f1]"><th className={th}>Transaction ID</th><th className={th}>Timestamp</th><th className={cx(th, "text-right")}>Visits sent</th><th className={cx(th, "text-right")}>Accepted</th><th className={cx(th, "text-right")}>Rejected</th><th className={th}>Action</th></tr></thead>
          <tbody>
            {rows.length === 0 ? <tr><td colSpan={6} className="px-3 py-14 text-center text-[#6b7280]">No HHAX transactions in these dates.</td></tr> : rows.map((r) => (
              <tr key={r.id} className="hover:bg-[#fbfaf8]">
                <td className={cx(td, "font-semibold text-[#111827]", MONO)}>{r.id}</td>
                <td className={cx(td, "text-[#374151]", MONO)}>{r.at}</td>
                <td className={cx(td, "text-right text-[#374151]", MONO)}>{r.sent}</td>
                <td className={cx(td, "text-right", QUIET, MONO)}>{r.accepted}</td>
                <td className={cx(td, "text-right")}>{r.rejected ? <span className={cx("rounded-full px-2 py-0.5 text-[12.5px] font-semibold", RED, MONO)}>{r.rejected}</span> : <span className={cx(QUIET, MONO)}>0</span>}</td>
                <td className={td}>{r.pending ? <span className={cx("rounded-full px-2 py-0.5 text-[12.5px] font-medium", AMBER)}>Awaiting poll</span> : <span className="text-[#374151]">{r.action}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
