"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { setPayrollExternalId } from "@/app/(app)/staff/pay-actions";
import { cx } from "@/components/kit";

/**
 * A caregiver's payroll ID, edited in place (Dec 12, 2026). `inline` is the always-open box the payroll
 * close page shows on a row that is missing its ADP File #; otherwise it reads as text with an Edit link.
 */
export function PayrollIdField({ staffId, value, label, canEdit, inline = false, className }: { staffId: string; value: string | null; label: string; canEdit: boolean; inline?: boolean; className?: string }) {
  const router = useRouter();
  const [editing, setEditing] = useState(inline);
  const [draft, setDraft] = useState(value ?? "");
  const [pending, start] = useTransition();
  if (!canEdit) return <span className={className}>{value || <span className="text-[#9A5B13]">Not set</span>}</span>;
  const save = () => start(async () => {
    const r = await setPayrollExternalId(staffId, draft);
    if (r.error) { toast.error(r.error); return; }
    toast.success(r.message ?? "Saved.");
    if (!inline) setEditing(false);
    router.refresh();
  });
  if (!editing) {
    return (
      <span className={cx("inline-flex items-center gap-2", className)}>
        <span>{value || <span className="text-[#9A5B13]">Not set</span>}</span>
        <button type="button" onClick={() => setEditing(true)} className="text-[13px] font-medium text-clay-text hover:underline">{value ? "Edit" : "Add"}</button>
      </span>
    );
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); save(); }} className={cx("inline-flex items-center gap-1.5", className)}>
      <input value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={label} placeholder={label} maxLength={40} className="h-8 w-[130px] rounded-[8px] border border-line bg-white px-2 text-[13.5px] outline-none focus:border-[var(--accent-clay,#B85A3F)]" />
      <button type="submit" disabled={pending || draft.trim() === (value ?? "")} className="h-8 rounded-[8px] bg-primary px-2.5 text-[13px] font-medium text-white disabled:opacity-40">{pending ? "…" : "Save"}</button>
      {!inline && <button type="button" onClick={() => { setDraft(value ?? ""); setEditing(false); }} className="text-[13px] text-muted-foreground hover:underline">Cancel</button>}
    </form>
  );
}
