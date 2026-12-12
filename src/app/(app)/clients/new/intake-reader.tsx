"use client";

import { useState } from "react";
import { cx } from "@/components/kit";
import { Icon } from "@/components/icons";
import type { Person } from "@/db/schema";
import type { ActionState } from "@/lib/validation";
import type { IntakeReadState } from "../actions";
import { ReferralReview } from "./referral-review";
import { PersonForm } from "../person-form";
import { CheckCircle } from "@/components/check-circle";

/**
 * "Start from a referral packet": choose the county's referral, the CSSP or a prior provider's
 * record and the new-client form below fills in from it. Since Dec 12, 2026 the packet, its
 * diagnoses and its medications are offered as three ticked boxes and saved with the client in one
 * transaction, so nothing is retyped on the Profile or Medication tabs.
 */

type Action = (prev: ActionState, fd: FormData) => Promise<ActionState>;

const LABELS: Partial<Record<keyof Person, string>> = {
  firstName: "first name", lastName: "last name", preferredName: "preferred name", dob: "date of birth", sexAtBirth: "sex at birth", pmi: "PMI", waiverProgram: "waiver",
  county: "county", serviceStartDate: "service start", address1: "address", address2: "apt / unit", city: "city", state: "state", zip: "ZIP", phone: "phone", email: "email",
  caseManagerName: "case manager", caseManagerPhone: "case manager phone", caseManagerEmail: "case manager email",
  guardianName: "guardian", guardianRelationship: "guardian relationship", guardianPhone: "guardian phone", guardianEmail: "guardian email",
  emergencyContactName: "emergency contact", emergencyContactRelationship: "emergency contact relationship", emergencyContactPhone: "emergency contact phone", emergencyContactEmail: "emergency contact email",
};

export function IntakeReader({ action, aiReady }: { action: Action; aiReady: boolean }) {
  // Choosing a packet opens the split-pane review (Dec 12, 2026). Skip for now comes back here with
  // what it read, and the plain form below fills in from it as before.
  const [reviewing, setReviewing] = useState<File | null>(null);
  const [rs, setRs] = useState<IntakeReadState>({});
  const reading = false;
  const r = rs.read;
  const defaults: Partial<Person> = {};
  if (r) {
    for (const k of Object.keys(LABELS) as (keyof typeof LABELS)[]) {
      const v = (r as Record<string, unknown>)[k];
      if (v != null && v !== "") (defaults as Record<string, unknown>)[k] = k === "pmi" ? String(v).replace(/\D/g, "") : k === "state" ? String(v).toUpperCase().slice(0, 2) : v;
    }
  }
  const read = (f: File) => setReviewing(f);
  const filled = (Object.keys(defaults) as (keyof typeof LABELS)[]).map((k) => LABELS[k]).filter(Boolean);
  const dx = r?.diagnoses.filter((d) => d.description?.trim()) ?? [];
  const meds = r?.medications.filter((m) => m.trim()) ?? [];
  // Saved with the client in one step (Dec 12, 2026): the packet itself, its diagnoses and its medications.
  const bundle = r && (rs.pendingPath || dx.length || meds.length) ? (
    <div className="rounded-[14px] bg-[#FAFAF9] px-4 py-3.5 ring-1 ring-[#181615]/8">
      <div className="text-[13.5px] font-semibold text-[#1A1816]">Save extracted records in one step</div>
      <div className="mt-2 grid gap-1.5">
        {rs.pendingPath && <>
          <input type="hidden" name="intakePacket" value={rs.pendingPath} />
          <input type="hidden" name="intakePacketName" value={rs.fileName ?? "Referral packet"} />
          <input type="hidden" name="intakeText" value={r.text ?? ""} />
          <input type="hidden" name="intakeSummary" value={r.summary ?? ""} />
          <Bundle name="savePacket">File <b>{rs.fileName}</b> under <b>Documents</b></Bundle>
        </>}
        <input type="hidden" name="intakeBundle" value={JSON.stringify({ diagnoses: dx.map((d) => ({ code: d.code, description: d.description })), medications: meds })} />
        {dx.length > 0 && <Bundle name="saveDiagnoses">Add {dx.length} diagnos{dx.length === 1 ? "is" : "es"} to <b>Medical information</b> <span className="text-[#68625A]">({dx.map((d) => [d.code, d.description].filter(Boolean).join(" ")).join(", ")})</span></Bundle>}
        {meds.length > 0 && <Bundle name="saveMedications">Add {meds.length} medication{meds.length === 1 ? "" : "s"} to <b>Medication</b> <span className="text-[#68625A]">({meds.join(", ")})</span></Bundle>}
      </div>
      {meds.length > 0 && <p className="mt-2 text-[12.5px] text-[#68625A]">Medications arrive with no times set and turn on medication support. Confirm each against the prescriber&apos;s order.</p>}
    </div>
  ) : null;

  return (
    <div>
      {reviewing && <ReferralReview file={reviewing} action={action} onClose={() => setReviewing(null)} onSkip={(got) => { setReviewing(null); if (got.readId) setRs(got); }} />}
      {/* The packet is a drop zone, not the browser's bare "Choose File" control (Sept 29, 2026). */}
      <label
        onDragOver={(ev) => { if (aiReady) ev.preventDefault(); }}
        onDrop={(ev) => { ev.preventDefault(); const f = ev.dataTransfer.files?.[0]; if (f && aiReady && !reading) read(f); }}
        className={cx("flex items-center gap-4 rounded-xl border-2 border-dashed border-line bg-card-soft px-5 py-4 transition-colors", aiReady && !reading ? "cursor-pointer hover:border-primary hover:bg-primary-soft" : "opacity-70")}
      >
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-card text-primary shadow-[var(--shadow-sm)]"><Icon.doc size={20} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-text-strong">Start from a referral packet</span>
          <span className="mt-0.5 block text-[13.5px] text-muted-foreground">
            {aiReady ? "Drop the county referral, CSSP or a prior provider's record here, or click to choose. The form fills in; you check it." : "Document reading is off. An admin can turn it on with ANTHROPIC_API_KEY. Type the client in below."}
          </span>
        </span>
        {aiReady && <span className="hidden shrink-0 rounded-lg border border-line bg-card px-3 py-1.5 text-[13.5px] font-medium text-text-strong sm:block">Choose file</span>}
        <input
          type="file" accept=".pdf,image/*" aria-label="Referral packet" disabled={!aiReady || reading} className="sr-only"
          onChange={(ev) => { const f = ev.currentTarget.files?.[0]; ev.currentTarget.value = ""; if (f) read(f); }}
        />
      </label>
      <div className="mb-5">
        {reading && <p className="mt-2 flex items-center gap-2 text-[13.5px] text-primary"><span className="inline-block size-3.5 animate-spin rounded-full border-2 border-primary border-t-transparent" /> Reading {rs.fileName ?? "the document"}…</p>}
        {!reading && rs.readId && (r ? (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[12px] bg-ok-soft px-3.5 py-2.5 text-[13.5px] text-[#1A1816] ring-1 ring-[#2F6B4F]/15">
            <CheckCircle />
            <span><span className="font-semibold">Read {rs.fileName}</span><span className="text-[#46413C]">, {filled.length} field{filled.length === 1 ? "" : "s"} matched automatically</span></span>
            <span className="ml-auto text-[12.5px] font-medium text-ok">Check the fields, then save</span>
            {r.summary && <span className="basis-full text-[13px] text-[#46413C]">{r.summary}</span>}
            {r.notes && <span className="basis-full text-[13px] text-[#9A5B13]">Reviewer note: {r.notes}</span>}
          </div>
        ) : <div className="mt-3 rounded-lg bg-warn-soft px-3 py-2.5 text-[13.5px] text-warn">{rs.message}</div>)}
      </div>
      <PersonForm key={rs.readId ?? 0} action={action} defaults={defaults} cancelHref="/clients" top={bundle} submitLabel={bundle ? "Create client & save all records" : "Save client"} />
    </div>
  );
}

function Bundle({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-[13.5px] leading-snug text-[#1A1816]">
      <input type="checkbox" name={name} value="true" defaultChecked className="mt-[3px] size-4 shrink-0 accent-[#231F1D]" />
      <span className="[&_b]:font-semibold">{children}</span>
    </label>
  );
}
