"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Download, Lock, RotateCcw } from "lucide-react";
import { lockAndExportPayroll, voidPayrollBatchAction } from "./actions";

const BTN = "inline-flex h-10 items-center gap-1.5 rounded-full px-5 text-[14px] font-medium transition-[background-color,transform] duration-150 active:scale-[0.97] disabled:opacity-50";

/** Approve, Lock & Export: locks the snapshot, then downloads the file from it. */
export function ApproveButton({ periodStart, provider, includeHeld, disabled, reason }: { periodStart: string; provider: string; includeHeld: boolean; disabled: boolean; reason?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={disabled || pending}
      title={disabled ? reason : undefined}
      onClick={() => start(async () => {
        const r = await lockAndExportPayroll(periodStart, provider, includeHeld);
        if (!r.ok) { toast.error(r.error); return; }
        toast.success(r.created ? "Payroll locked. Your file is downloading." : "This period was already locked. Downloading that snapshot.");
        const a = document.createElement("a");
        a.href = `/reports/payroll.csv?batchId=${r.batchId}`;
        a.download = "";
        a.click();
        router.refresh();
      })}
      className={`${BTN} bg-[#231F1D] text-white hover:bg-[#352F2C]`}
    >
      <Lock className="size-4" />{pending ? "Locking…" : "Approve, Lock & Export"}
    </button>
  );
}

export function RedownloadLink({ batchId }: { batchId: string }) {
  return <a href={`/reports/payroll.csv?batchId=${batchId}`} download className={`${BTN} h-9 bg-white px-4 text-[#1A1816] shadow-[0_0_0_1px_rgba(15,23,42,0.1)] hover:bg-[#F6F6F7]`}><Download className="size-4" />Re-download exact snapshot</a>;
}

export function VoidButton({ batchId }: { batchId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        if (!confirm("Void this export? It stays on record as void, and you can lock a fresh snapshot from the current notes. Anything already imported into payroll is not undone.")) return;
        start(async () => { const r = await voidPayrollBatchAction(batchId); if (!r.ok) toast.error(r.error ?? "Could not void."); else { toast.success("Export voided. Review and lock again."); router.refresh(); } });
      }}
      className={`${BTN} h-9 bg-white px-4 text-[#A62B2B] shadow-[0_0_0_1px_rgba(15,23,42,0.1)] hover:bg-[#FBF1F1]`}
    >
      <RotateCcw className="size-4" />{pending ? "Voiding…" : "Void & re-run"}
    </button>
  );
}
