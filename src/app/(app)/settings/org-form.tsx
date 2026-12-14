"use client";

import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import type { Organization } from "@/db/schema";
import { updateOrganization } from "./actions";
import { useFormDirty } from "./dirty";
import { CopyButton, F, Fact, FormNote, GreenButton, Pill, SplitRow, TextInput, cx } from "./ui";

/** NPI check digit (Luhn over "80840" + the first nine digits), as CMS defines it. */
export function npiValid(npi: string): boolean {
  if (!/^\d{10}$/.test(npi)) return false;
  const digits = `80840${npi}`.split("").map(Number);
  let sum = 0;
  for (let i = digits.length - 1, dbl = false; i >= 0; i--, dbl = !dbl) {
    let d = digits[i];
    if (dbl) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

const EIN = /^\d{2}-?\d{7}$/;

/**
 * Settings → Organization (Dec 14, 2026): license holder identity and the office address in one
 * form, saved through `updateOrganization` (Zod-checked, audited), then the data-protection facts.
 */
export function OrgForm({ org, sessionHours }: { org: Organization; sessionHours: number }) {
  const [state, submit, pending] = useActionState(updateOrganization, {});
  const { ref, formKey, markClean } = useFormDirty("organization", "Organization");
  useEffect(() => { if (state.message && !state.errors) { toast.success("Organization saved."); markClean(); } }, [state, markClean]);
  const e = state.errors ?? {};
  return (
    <form ref={ref} key={formKey} action={submit}>
      <OrgFields org={org} errors={e} />
      <SplitRow id="org-location" title="Office Location" description="Physical agency address printed on progress notes and billing headers.">
        <div className="grid gap-4 sm:grid-cols-6">
          <F label="Street address" error={e.address1} className="sm:col-span-4"><TextInput name="address1" defaultValue={org.address1 ?? ""} autoComplete="address-line1" /></F>
          <F label="Suite or unit" error={e.address2} className="sm:col-span-2"><TextInput name="address2" defaultValue={org.address2 ?? ""} autoComplete="address-line2" /></F>
          <F label="City" error={e.city} className="sm:col-span-3"><TextInput name="city" defaultValue={org.city ?? ""} autoComplete="address-level2" /></F>
          <F label="State" error={e.state} className="sm:col-span-1"><TextInput name="state" defaultValue={org.state ?? "MN"} maxLength={2} className="uppercase" /></F>
          <F label="ZIP code" error={e.zip} className="sm:col-span-2"><TextInput name="zip" defaultValue={org.zip ?? ""} inputMode="numeric" className="st-mono" /></F>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-[var(--st-line)] pt-5">
          <GreenButton type="submit" disabled={pending}>{pending ? "Saving…" : "Save organization"}</GreenButton>
          <FormNote state={state} />
        </div>
      </SplitRow>
      <SplitRow id="org-security" title="Data Protection" description="HIPAA and Minnesota 245D safeguards enforced across the workspace." last>
        <Fact title="Staff SSN encryption at rest" right={<Pill tone="ok">AES-256-GCM</Pill>}>Every 9-digit SSN is sealed with AES-256-GCM before storage and revealed only under audit.</Fact>
        <Fact title="Immutable audit trail" right={<Pill tone="ok">Active</Pill>}>Every write to a client, staff, billing, or visit record captures actor, before, and after snapshots.</Fact>
        <Fact title="Least-privilege file serving" right={<Pill tone="ok">Enforced</Pill>}>Client documents are served only to assigned caregivers and authorized office staff.</Fact>
        <Fact title="Session expiration" right={<span className="st-mono text-[14px] font-medium text-[var(--st-ink)]">{sessionHours} hours</span>}>Sessions end automatically {sessionHours} hours after sign-in, and office sessions sooner when idle.</Fact>
      </SplitRow>
    </form>
  );
}

function OrgFields({ org, errors: e }: { org: Organization; errors: Record<string, string> }) {
  const [taxId, setTaxId] = useState(org.taxId);
  const [npi, setNpi] = useState(org.npi ?? "");
  const [umpi, setUmpi] = useState(org.umpi ?? "");
  const [license, setLicense] = useState(org.licenseNumber ?? "");
  const einOk = EIN.test(taxId.trim());
  const npiOk = npiValid(npi.trim());
  return (
    <SplitRow id="org-identity" title="License Holder Identity" description="Submitted on MN-ITS 837P claims and HHAeXchange EVV batches.">
      <div className="grid gap-4 sm:grid-cols-6">
        <F label="Organization name" error={e.name} className="sm:col-span-6"><TextInput name="name" defaultValue={org.name} required autoComplete="organization" /></F>
        <F label="Tax ID (EIN)" error={e.taxId} className="sm:col-span-2" action={<CopyButton value={taxId} label="Tax ID" />}
          hint={taxId ? <span className={einOk ? "text-[var(--st-green)]" : "text-[var(--st-warn)]"}>{einOk ? "Valid format" : "Use 41-1234567"}</span> : undefined}>
          <TextInput name="taxId" value={taxId} onChange={(ev) => setTaxId(ev.target.value)} required inputMode="numeric" className="st-mono" />
        </F>
        <F label="NPI" error={e.npi} className="sm:col-span-2" action={<CopyButton value={npi} label="NPI" />}
          hint={npi ? <span className={npiOk ? "text-[var(--st-green)]" : "text-[var(--st-warn)]"}>{npiOk ? "Luhn verified" : npi.length === 10 ? "Check digit does not match" : "10 digits"}</span> : "Optional"}>
          <TextInput name="npi" value={npi} onChange={(ev) => setNpi(ev.target.value.replace(/\D/g, "").slice(0, 10))} inputMode="numeric" className="st-mono" />
        </F>
        <F label="UMPI" error={e.umpi} className="sm:col-span-2" action={<CopyButton value={umpi} label="UMPI" />} hint="MN MHCP ID">
          <TextInput name="umpi" value={umpi} onChange={(ev) => setUmpi(ev.target.value.toUpperCase())} className="st-mono uppercase" />
        </F>
        <F label="245D license number" error={e.licenseNumber} className="sm:col-span-3" action={<CopyButton value={license} label="245D license number" />}>
          <TextInput name="licenseNumber" value={license} onChange={(ev) => setLicense(ev.target.value)} className="st-mono" />
        </F>
        <F label="Agency phone" error={e.phone} className="sm:col-span-3"><TextInput name="phone" type="tel" defaultValue={org.phone ?? ""} className={cx("st-mono")} autoComplete="tel" /></F>
      </div>
    </SplitRow>
  );
}
