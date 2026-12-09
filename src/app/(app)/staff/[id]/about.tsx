"use client";

import { useActionState, useState, type ReactNode } from "react";
import { Button, FormError, Input } from "@/components/kit";
import { fmtMoney } from "@/lib/format";
import type { ActionState } from "@/lib/validation";
import { updateStaff } from "../actions";
import { LINK, RailRow, RailSection, dateIso } from "./ui";
import { DateInput } from "@/components/date-input";
import { JobTitleField } from "@/components/job-title-field";

export interface AboutValues {
  firstName: string; lastName: string; dob: string; gender: string; npi: string | null; umpi: string | null; active: boolean;
  title: string; hireDate: string; phone: string | null; email: string | null; address1: string; address2: string | null; city: string; state: string; zip: string; payRate: string;
}

/**
 * The About section edits in place: Edit swaps each value for a field on the same screen, Save
 * runs the same update as the full edit page (the fields not shown travel as hidden inputs, so
 * nothing is blanked), and Cancel puts the words back.
 */
export function AboutSection({ staffId, v, canEdit, showPay, ssn }: { staffId: string; v: AboutValues; canEdit: boolean; showPay: boolean; ssn?: ReactNode }) {
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState<ActionState, FormData>(updateStaff.bind(null, staffId), {});
  const e = state.errors ?? {};
  const label = "mb-1 block text-[13px] text-[#64748b]";
  const field = "h-9 w-full";
  const city = [v.city, v.state].filter(Boolean).join(", ");

  if (!editing) {
    return (
      <RailSection title="About" action={canEdit && <button type="button" onClick={() => setEditing(true)} className={LINK}>Edit</button>}>
        <dl>
          <RailRow label="Role">{v.title}</RailRow>
          <RailRow label="Started" mono>{dateIso(v.hireDate)}</RailRow>
          <RailRow label="Phone" mono>{v.phone || <span className="font-sans text-[#94a3b8]">Not added</span>}</RailRow>
          <RailRow label="Address"><span title={[v.address1, v.address2, `${city} ${v.zip}`].filter(Boolean).join(", ")}>{v.address1}{city ? <span className="block text-[13px] text-[#64748b]">{city} {v.zip}</span> : null}</span></RailRow>
          {showPay && <RailRow label="Base rate" mono>{fmtMoney(v.payRate)} / hr</RailRow>}
          {ssn && <RailRow label="SSN" mono>{ssn}</RailRow>}
        </dl>
      </RailSection>
    );
  }

  return (
    <RailSection title="About">
      <form action={action}>
        {(["firstName", "lastName", "dob", "gender"] as const).map((k) => <input key={k} type="hidden" name={k} value={v[k]} />)}
        {v.npi && <input type="hidden" name="npi" value={v.npi} />}
        {v.umpi && <input type="hidden" name="umpi" value={v.umpi} />}
        <input type="hidden" name="active" value={v.active ? "true" : "false"} />
        {!showPay && <input type="hidden" name="payRate" value={v.payRate} />}
        <FormError message={state.errors ? state.message : undefined} />
        <div className="grid gap-3 text-[14px]">
          <div><span className={label}>Role</span><JobTitleField defaultValue={v.title} required />{e.title && <p className="mt-1 text-[13px] text-danger">{e.title}</p>}</div>
          <div><span className={label}>Started</span><DateInput name="hireDate" defaultValue={v.hireDate} required className="w-full" />{e.hireDate && <p className="mt-1 text-[13px] text-danger">{e.hireDate}</p>}</div>
          <div><span className={label}>Phone</span><Input name="phone" type="tel" defaultValue={v.phone ?? ""} placeholder="612-555-0100" className={field} />{e.phone && <p className="mt-1 text-[13px] text-danger">{e.phone}</p>}</div>
          <div><span className={label}>Email</span><Input name="email" type="email" defaultValue={v.email ?? ""} className={field} />{e.email && <p className="mt-1 text-[13px] text-danger">{e.email}</p>}</div>
          <div>
            <span className={label}>Address</span>
            <div className="grid gap-2">
              <Input name="address1" defaultValue={v.address1} placeholder="Street" required className={field} />
              <Input name="address2" defaultValue={v.address2 ?? ""} placeholder="Apt, unit (optional)" className={field} />
              <div className="grid grid-cols-[1fr_56px_84px] gap-2"><Input name="city" defaultValue={v.city} placeholder="City" required className={field} /><Input name="state" defaultValue={v.state} maxLength={2} className={field} /><Input name="zip" defaultValue={v.zip} placeholder="ZIP" required className={field} /></div>
              {(e.address1 || e.city || e.state || e.zip) && <p className="text-[13px] text-danger">{e.address1 ?? e.city ?? e.state ?? e.zip}</p>}
            </div>
          </div>
          {showPay && <div><span className={label}>Base rate</span><div className="flex items-center gap-2"><span className="text-[#64748b]">$</span><Input name="payRate" type="number" step="0.01" min="0" defaultValue={v.payRate} required className="h-9 w-28 tabular-nums" /><span className="whitespace-nowrap text-[#64748b]">/ hr, from today</span></div>{e.payRate && <p className="mt-1 text-[13px] text-danger">{e.payRate}</p>}</div>}
        </div>
        <div className="mt-4 flex gap-2"><Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save"}</Button><Button type="button" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button></div>
      </form>
    </RailSection>
  );
}
