"use client";

import { ArrowDown, ArrowRight, RefreshCw, Wand2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { DateInput } from "@/components/date-input";
import type { HhaxFixPlaybook, StaffFixField } from "@/evv/hhax-playbooks";
import type { ActionState } from "@/lib/validation";
import { fixCaregiverFieldAndRetryAction, fixClientAddressAndRetryAction, resubmitAction, syncCaregiverAndRetryVisitAction, syncVisitCodeFromAgreementAndRetryAction } from "./actions";
import { IDENT, KICKER, PRESS } from "./ui";

const primary = cx("inline-flex h-10 w-full items-center justify-center gap-2 rounded-[9px] bg-text text-[14px] font-semibold text-card hover:bg-black disabled:opacity-50", PRESS);
const secondary = cx("inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-[9px] border border-line bg-card text-[13.5px] font-medium text-text hover:bg-well", PRESS);
// 16px under 640px so iOS Safari never zooms into the field.
const input = "own-focus h-9 w-full min-w-0 rounded-[9px] border border-line bg-card px-3 text-[16px] text-text outline-none placeholder:text-hint focus:border-text sm:text-[13.5px]";

const STAFF_LABEL: Record<StaffFixField, { label: string; placeholder: string; type?: string; autoComplete?: string }> = {
  umpi: { label: "UMPI", placeholder: "A123456789" },
  dob: { label: "Date of birth", placeholder: "MM/DD/YYYY", type: "date" },
  firstName: { label: "First name", placeholder: "Legal first name" },
  lastName: { label: "Last name", placeholder: "Legal last name" },
  state: { label: "State", placeholder: "MN" },
  zip: { label: "ZIP code", placeholder: "55401" },
};

/**
 * The Suggested 1-Click Fix under a rejection (Dec 14, 2026): the playbook's plain-English title and
 * sentence, the raw HHAX code kept quietly for the biller, and the one action that clears it.
 * Inline fields stay inside the drawer, so ↑ ↓ through the queue still works afterwards.
 */
export function FixCard({ playbook, visitId, personId, canResubmit, canCorrect, formId }: {
  playbook: HhaxFixPlaybook;
  visitId: string;
  personId: string;
  canResubmit: boolean;
  canCorrect: boolean;
  /** The Appendix B form below, for `confirm_dhs_edit_codes`. */
  formId: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const run = (fn: () => Promise<ActionState>) => start(async () => {
    const r = await fn();
    setErrors(r.errors ?? {});
    if (r.ok) { toast.success(r.message ?? "Fixed and queued again."); router.refresh(); }
    else toast.error(r.message ?? "Could not apply the fix.");
  });
  const submitForm = (action: (id: string, fd: FormData) => Promise<ActionState>) => (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    run(() => action(visitId, fd));
  };

  let body: React.ReactNode = null;
  switch (playbook.fixKind) {
    case "sync_caregiver_and_retry":
      body = canResubmit && <button type="button" disabled={pending} onClick={() => run(() => syncCaregiverAndRetryVisitAction(visitId))} className={primary}><RefreshCw size={14} aria-hidden className={pending ? "animate-spin motion-reduce:animate-none" : undefined} />{pending ? "Syncing…" : playbook.ctaLabel}</button>;
      break;
    case "sync_agreement_code_retry":
      body = canCorrect && <button type="button" disabled={pending} onClick={() => run(() => syncVisitCodeFromAgreementAndRetryAction(visitId))} className={primary}><Wand2 size={14} aria-hidden />{pending ? "Matching…" : playbook.ctaLabel}</button>;
      break;
    case "retry_transient":
      body = canResubmit && <button type="button" disabled={pending} onClick={() => run(() => resubmitAction(visitId))} className={primary}><RefreshCw size={14} aria-hidden className={pending ? "animate-spin motion-reduce:animate-none" : undefined} />{pending ? "Retrying…" : playbook.ctaLabel}</button>;
      break;
    case "inline_staff_umpi": {
      const fields = playbook.fields?.length ? playbook.fields : (["umpi", "dob"] as StaffFixField[]);
      body = canResubmit && (
        <form onSubmit={submitForm(fixCaregiverFieldAndRetryAction)} className="grid gap-2.5">
          <div className="grid grid-cols-2 gap-2">
            {fields.map((f) => <Field key={f} name={f} {...STAFF_LABEL[f]} error={errors[f]} />)}
          </div>
          <button type="submit" disabled={pending} className={primary}>{pending ? "Saving…" : playbook.ctaLabel}</button>
        </form>
      );
      break;
    }
    case "inline_client_address":
      body = canResubmit && (
        <form onSubmit={submitForm(fixClientAddressAndRetryAction)} className="grid gap-2">
          <Field name="address1" label="Street address" placeholder="123 Main St" autoComplete="street-address" error={errors.address1} />
          <div className="grid grid-cols-[minmax(0,1fr)_64px_96px] gap-2">
            <Field name="city" label="City" placeholder="Minneapolis" error={errors.city} />
            <Field name="state" label="State" placeholder="MN" defaultValue="MN" error={errors.state} />
            <Field name="zip" label="ZIP" placeholder="55401" error={errors.zip} />
          </div>
          <button type="submit" disabled={pending} className={cx(primary, "mt-0.5")}>{pending ? "Saving…" : playbook.ctaLabel}</button>
        </form>
      );
      break;
    case "confirm_dhs_edit_codes":
      body = <button type="button" onClick={() => { const el = document.getElementById(formId); el?.scrollIntoView({ block: "center" }); el?.querySelector<HTMLElement>("button, select, input")?.focus(); }} className={secondary}><ArrowDown size={14} aria-hidden />{playbook.ctaLabel}</button>;
      break;
    case "open_evv_settings":
      body = <Link href={playbook.settingsHref ?? "/settings?tab=evv"} className={secondary}>{playbook.ctaLabel}<ArrowRight size={14} aria-hidden /></Link>;
      break;
    case "open_client_record":
      body = <Link href={`/clients/${personId}?tab=profile`} className={secondary}>{playbook.ctaLabel}<ArrowRight size={14} aria-hidden /></Link>;
      break;
  }

  return (
    <section aria-label="Suggested fix" className="mt-3 rounded-[11px] border border-line bg-card px-3.5 py-3">
      <div className="flex items-baseline justify-between gap-2">
        <div className={KICKER}>Suggested 1-Click Fix</div>
        <span className={cx("text-[12px] text-hint", IDENT)} title="HHAeXchange code">{playbook.code}</span>
      </div>
      <div className="mt-1 text-[14.5px] font-semibold text-text">{playbook.title}</div>
      <p className="mt-0.5 text-[13.5px] leading-snug text-muted-foreground">{playbook.explanation}</p>
      {body && <div className="mt-3">{body}</div>}
    </section>
  );
}

function Field({ name, label, placeholder, type = "text", autoComplete, defaultValue, error }: { name: string; label: string; placeholder: string; type?: string; autoComplete?: string; defaultValue?: string; error?: string }) {
  return (
    <label className="grid min-w-0 gap-1 text-[13px] font-medium text-text">
      {label}
      {type === "date" ? <DateInput name={name} aria-label={label} className="w-full min-w-0" /> : <input name={name} type={type} placeholder={placeholder} autoComplete={autoComplete ?? "off"} defaultValue={defaultValue} aria-invalid={error ? true : undefined} className={cx(input, error && "border-danger")} />}
      {error && <span className="text-[12px] font-normal text-danger">{error}</span>}
    </label>
  );
}
