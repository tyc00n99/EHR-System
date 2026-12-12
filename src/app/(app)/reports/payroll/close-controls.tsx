"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, Download, Lock, RefreshCw, RotateCcw } from "lucide-react";
import { Select } from "@/components/kit";
import { lockAndExportPayroll, pushPayrollToQuickBooks, setQuickBooksEmployeeAction, syncQuickBooksEmployeesAction, voidPayrollBatchAction } from "./actions";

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

export function RedownloadLink({ batchId, label = "Re-download exact snapshot" }: { batchId: string; label?: string }) {
  return <a href={`/reports/payroll.csv?batchId=${batchId}`} download className={`${BTN} h-9 bg-white px-4 text-[#1A1816] shadow-[0_0_0_1px_rgba(15,23,42,0.1)] hover:bg-[#F6F6F7]`}><Download className="size-4" />{label}</a>;
}

const VOID_TEXT = "Void this export? It stays on record as void, and you can lock a fresh snapshot from the current notes. Anything already imported into payroll is not undone.";
const VOID_QBO_TEXT = "Void this push? It stays on record as void, and you can lock and push a fresh snapshot. The entries already in QuickBooks are not removed: delete them under Time in QuickBooks before pushing again, or the hours will be there twice.";

export function VoidButton({ batchId, pushed = false }: { batchId: string; pushed?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        if (!confirm(pushed ? VOID_QBO_TEXT : VOID_TEXT)) return;
        start(async () => { const r = await voidPayrollBatchAction(batchId); if (!r.ok) toast.error(r.error ?? "Could not void."); else { toast.success("Export voided. Review and lock again."); router.refresh(); } });
      }}
      className={`${BTN} h-9 bg-white px-4 text-[#A62B2B] shadow-[0_0_0_1px_rgba(15,23,42,0.1)] hover:bg-[#FBF1F1]`}
    >
      <RotateCcw className="size-4" />{pending ? "Voiding…" : "Void & re-run"}
    </button>
  );
}

const QUIET = `${BTN} h-9 bg-white px-4 text-[#1A1816] shadow-[0_0_0_1px_rgba(15,23,42,0.1)] hover:bg-[#F6F6F7]`;

/** Sync QuickBooks roster / Sync employees: reads QuickBooks' employees and matches caregivers. */
export function SyncRosterButton({ label = "Sync QuickBooks roster", className }: { label?: string; className?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => start(async () => {
        const r = await syncQuickBooksEmployeesAction();
        if (r.ok) toast.success(r.message); else toast.error(r.error);
        router.refresh();
      })}
      className={className ?? QUIET}
    >
      <RefreshCw className={`size-4 ${pending ? "animate-spin" : ""}`} />{pending ? "Syncing…" : label}
    </button>
  );
}

/** Approve, Lock & Push to QuickBooks, and the Retry button: the same idempotent call. */
export function PushButton({ periodStart, includeHeld, disabled, reason, retry }: { periodStart: string; includeHeld: boolean; disabled?: boolean; reason?: string; retry?: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={disabled || pending}
      title={disabled ? reason : undefined}
      onClick={() => start(async () => {
        const r = await pushPayrollToQuickBooks(periodStart, includeHeld);
        if (!r.ok) toast.error(r.error);
        else if (r.complete) toast.success(r.message);
        else toast.warning(r.message);
        router.refresh();
      })}
      className={retry ? `${BTN} h-9 bg-[#231F1D] px-4 text-white hover:bg-[#352F2C]` : `${BTN} bg-[#231F1D] text-white hover:bg-[#352F2C]`}
    >
      {retry ? <RotateCcw className="size-4" /> : <Check className="size-4" />}
      {pending ? (retry ? "Retrying…" : "Pushing…") : retry ? `Retry failed lines (${retry} remaining)` : "Approve, Lock & Push to QuickBooks"}
    </button>
  );
}

/** Inline matching for a caregiver who is not yet matched to a QuickBooks employee. */
export function QboEmployeeSelect({ staffId, roster }: { staffId: string; roster: { id: string; name: string }[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Select
      aria-label="QuickBooks employee"
      value=""
      disabled={pending || roster.length === 0}
      onChange={(e) => {
        const id = e.target.value;
        if (!id) return;
        start(async () => {
          const r = await setQuickBooksEmployeeAction(staffId, id);
          if (!r.ok) toast.error(r.error ?? "Could not save the match.");
          else { toast.success("Matched."); router.refresh(); }
        });
      }}
      className="!h-8 !w-[230px] !border-[#E7C48F] !bg-[#FCF6EC] !text-[13px] !text-[#9A5B13]"
    >
      <option value="">{roster.length ? "Select QuickBooks employee..." : "Sync the roster first"}</option>
      {roster.map((r) => <option key={r.id} value={r.id}>{r.name} (#{r.id})</option>)}
    </Select>
  );
}
