"use client";

import { startTransition, useActionState, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cx } from "@/components/kit";
import { ExtractWorkspace, Kicker, ReviewCard, Tick, useReview } from "@/components/extractor/workspace";
import type { SourceTarget } from "@/components/extractor/source-viewer";
import { dateVariants, doubtFor, needlesFor, parseUsDate, usDate } from "@/lib/extract-review";
import { MN_COUNTIES } from "@/lib/mn-counties";
import { WAIVERS, type ActionState } from "@/lib/validation";
import { readIntakeFile, type IntakeReadState } from "../actions";

type Action = (prev: ActionState, fd: FormData) => Promise<ActionState>;

/** Every person field the form sends, as text. Dates are shown MM/DD/YYYY and sent ISO. */
const FIELDS = [
  "firstName", "lastName", "preferredName", "dob", "sexAtBirth", "pmi", "waiverProgram", "county", "serviceStartDate",
  "address1", "address2", "city", "state", "zip", "phone", "email",
  "caseManagerName", "caseManagerPhone", "caseManagerEmail",
  "guardianName", "guardianRelationship", "guardianPhone", "guardianEmail",
  "emergencyContactName", "emergencyContactRelationship", "emergencyContactPhone", "emergencyContactEmail",
] as const;
type Key = (typeof FIELDS)[number];
type Values = Record<Key, string>;
const DATES: Key[] = ["dob", "serviceStartDate"];

/** Which review card a server-side field error belongs to. */
const CARD_OF: Partial<Record<Key, string>> = {
  firstName: "name", lastName: "name", pmi: "pmi", dob: "dob", waiverProgram: "waiver", county: "waiver", city: "waiver",
  phone: "phone", caseManagerName: "caseManager", caseManagerPhone: "caseManager", caseManagerEmail: "caseManager",
};

function fromRead(rs: IntakeReadState): Values {
  const r = rs.read as unknown as Record<string, unknown> | undefined;
  const out = Object.fromEntries(FIELDS.map((k) => [k, ""])) as Values;
  if (!r) { out.state = "MN"; return out; }
  for (const k of FIELDS) {
    const v = r[k];
    if (v == null || v === "") continue;
    out[k] = k === "pmi" ? String(v).replace(/\D/g, "") : k === "state" ? String(v).toUpperCase().slice(0, 2) : DATES.includes(k) ? usDate(String(v)) || String(v) : String(v);
  }
  out.county = out.county.replace(/\s+county$/i, "");
  out.state ||= "MN";
  return out;
}

/**
 * A county referral packet in the split-pane review (Dec 12, 2026). The packet is read as soon as it is
 * chosen; the client's profile fills in on the right, and the diagnoses, medications and the packet
 * itself are offered as rows saved with the client. Accept all & save creates the client (the same
 * `createPerson` the plain form uses), so nothing about saving differs from typing it in by hand.
 */
export function ReferralReview({ file: initial, action, onClose, onSkip }: { file: File; action: Action; onClose: () => void; onSkip: (rs: IntakeReadState) => void }) {
  const [file, setFile] = useState(initial);
  const [rs, run, reading] = useActionState(readIntakeFile, {} as IntakeReadState);
  const read = (f: File) => { const fd = new FormData(); fd.append("file", f); startTransition(() => run(fd)); };
  const started = useRef<File | null>(null);
  useEffect(() => { if (started.current === file) return; started.current = file; read(file); });

  const [seen, setSeen] = useState<number | undefined>();
  const [v, setV] = useState<Values>(() => fromRead({}));
  const [sms, setSms] = useState(false);
  const [keep, setKeep] = useState({ diagnoses: true, medications: true, packet: true });
  const [more, setMore] = useState(false);
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
  const [saved, save, saving] = useActionState(action, {} as ActionState);
  const [serverErrorsFor, setServerErrorsFor] = useState<ActionState | null>(null);
  if (rs.readId !== seen) { setSeen(rs.readId); setV(fromRead(rs)); setConfirmed(new Set()); setServerErrorsFor(saved); }
  // Server errors count until the reviewer edits that card.
  const [cleared, setCleared] = useState<Set<string>>(new Set());
  const [savedSeen, setSavedSeen] = useState(saved);
  if (saved !== savedSeen) { setSavedSeen(saved); setCleared(new Set()); }
  const serverErrors = saved === serverErrorsFor ? {} : saved.errors ?? {};

  const waiting = reading || !rs.readId;
  const r = rs.read;
  const hints = r?.fieldHighlights;
  const doubts = r?.lowConfidenceFields;
  const dx = r?.diagnoses.filter((d) => d.description?.trim()) ?? [];
  const meds = r?.medications.filter((m) => m.trim()) ?? [];

  const set = (card: string, patch: Partial<Values>) => {
    setV((cur) => ({ ...cur, ...patch }));
    setConfirmed((c) => new Set(c).add(card));
    setCleared((c) => new Set(c).add(card));
  };
  const confirm = (id: string) => setConfirmed((c) => new Set(c).add(id));

  const serverFlag = (card: string) => {
    if (cleared.has(card)) return null;
    for (const [k, msg] of Object.entries(serverErrors)) if ((CARD_OF[k as Key] ?? "more") === card) return msg;
    return null;
  };
  const blocking = (id: string): string | null => {
    const s = serverFlag(id);
    if (s) return s;
    if (id === "name" && (!v.firstName.trim() || !v.lastName.trim())) return "Enter first and last name";
    if (id === "pmi" && !/^\d{8}$/.test(v.pmi)) return v.pmi ? "PMI is 8 digits" : "Not found";
    if (id === "dob" && !parseUsDate(v.dob)) return v.dob ? "Use MM/DD/YYYY" : "Not found";
    if (id === "waiver" && !(WAIVERS as readonly string[]).includes(v.waiverProgram)) return "Choose a waiver";
    if (id === "waiver" && !v.county.trim()) return "Enter the county";
    if (id === "caseManager" && !v.caseManagerName.trim()) return "Not found";
    if (id === "phone" && v.phone && !/^[0-9()\-.\s+]{7,20}$/.test(v.phone)) return "Check the number";
    return null;
  };
  const soft = (id: string): string | null => {
    if (confirmed.has(id)) return null;
    if (id === "waiver" && v.county && !MN_COUNTIES.some((c) => c.toLowerCase() === v.county.trim().toLowerCase())) return "Not a Minnesota county";
    return doubtFor(id, doubts) ?? (id === "waiver" ? doubtFor("county", doubts) : null);
  };
  const flagOf = (id: string) => blocking(id) ?? soft(id);

  const autoIds = [dx.length ? "diagnoses" : null, meds.length ? "medications" : null, rs.pendingPath ? "packet" : null].filter((x): x is string => Boolean(x));
  const ids = ["name", "pmi", "dob", "phone", "waiver", "caseManager", ...autoIds];
  const flagged = waiting ? [] : ids.filter((id) => !autoIds.includes(id) && flagOf(id)).concat(autoIds.filter((id) => !confirmed.has(id) && doubtFor(id, doubts)));
  const moreError = serverFlag("more");

  const targets = useMemo<SourceTarget[]>(() => {
    if (!r) return [];
    const name = [r.firstName, r.lastName].filter(Boolean).join(" ");
    const reversed = [r.lastName, r.firstName].filter(Boolean).join(", ");
    return [
      { id: "name", label: "Client name", ...needlesFor("name", hints, [reversed, name, r.lastName]) },
      { id: "pmi", label: "PMI", ...needlesFor("pmi", hints, [r.pmi]) },
      { id: "dob", label: "Date of birth", ...needlesFor("dob", hints, dateVariants(r.dob)) },
      { id: "phone", label: "Phone", ...needlesFor("phone", hints, [r.phone]) },
      { id: "waiver", label: "Waiver & residence", ...needlesFor("waiver", hints, [...(hints ?? []).filter((h) => h.field === "county").map((h) => h.text), r.waiverProgram, r.county]) },
      { id: "caseManager", label: "Case manager", ...needlesFor("caseManager", hints, [r.caseManagerName]) },
      { id: "diagnoses", label: "Diagnoses", ...needlesFor("diagnoses", hints, r.diagnoses.flatMap((d) => [d.code, d.description])) },
      { id: "medications", label: "Medications", ...needlesFor("medications", hints, r.medications) },
      { id: "packet", label: "Original file", needles: [], page: 1 },
    ];
  }, [r, hints]);

  const submit = () => {
    const firstBlock = ids.find((id) => blocking(id));
    if (firstBlock) return;
    setConfirmed(new Set(ids));
    const fd = new FormData();
    for (const k of FIELDS) fd.append(k, DATES.includes(k) ? parseUsDate(v[k]) ?? v[k] : k === "county" ? v.county.trim() : v[k]);
    fd.append("smsConsent", sms ? "true" : "false");
    fd.append("medicationSupport", "false");
    fd.append("intakeBundle", JSON.stringify({ diagnoses: dx.map((d) => ({ code: d.code, description: d.description })), medications: meds }));
    if (keep.diagnoses && dx.length) fd.append("saveDiagnoses", "true");
    if (keep.medications && meds.length) fd.append("saveMedications", "true");
    if (keep.packet && rs.pendingPath) {
      fd.append("savePacket", "true");
      fd.append("intakePacket", rs.pendingPath);
      fd.append("intakePacketName", rs.fileName ?? file.name);
      fd.append("intakeText", r?.text ?? "");
      fd.append("intakeSummary", r?.summary ?? "");
    }
    startTransition(() => save(fd));
  };
  const blockedMessage = !waiting && ids.some((id) => blocking(id)) ? "Fill in the highlighted fields to save." : undefined;
  const heading = [v.firstName, v.lastName].filter(Boolean).join(" ");
  const shim = (i: number) => ({ "--i": i } as CSSProperties);

  return (
    <ExtractWorkspace
      file={file}
      crumb="Clients / Document extraction"
      heading={heading}
      subheading={waiting ? "Reading the referral packet…" : r ? `${v.county ? `${v.county} County referral` : "Referral"} mapped to client intake` : "The packet could not be read. Type the client in by hand."}
      targets={targets}
      flagged={flagged}
      total={ids.length}
      waiting={waiting}
      error={(saved !== serverErrorsFor && saved.message) || (!waiting && !r ? rs.message : undefined) || (moreError ? `More from the packet: ${moreError}` : undefined)}
      saving={saving}
      autoFiles={Boolean(rs.pendingPath && keep.packet)}
      onReextract={() => read(file)}
      onUpload={(f) => setFile(f)}
      onSkip={() => onSkip(rs)}
      onSave={submit}
      onClose={onClose}
    >
      <section>
        <Kicker>Client profile</Kicker>
        <div className="grid gap-x-3.5 gap-y-2.5 sm:grid-cols-2">
          <ReviewCard id="name" label="Client name" index={0} flag={flagOf("name")} onConfirm={blocking("name") ? undefined : () => confirm("name")}>
            <span className="flex gap-2">
              <input className="xr-input xr-shim" style={shim(0)} value={v.firstName} onChange={(e) => set("name", { firstName: e.target.value })} placeholder="First" aria-label="First name" />
              <input className="xr-input xr-shim" style={shim(0)} value={v.lastName} onChange={(e) => set("name", { lastName: e.target.value })} placeholder="Last" aria-label="Last name" />
            </span>
          </ReviewCard>
          <ReviewCard id="pmi" label="Recipient PMI" index={1} flag={flagOf("pmi")} onConfirm={blocking("pmi") ? undefined : () => confirm("pmi")}>
            <input className="xr-input xr-shim xr-ident" style={shim(1)} inputMode="numeric" maxLength={8} value={v.pmi} onChange={(e) => set("pmi", { pmi: e.target.value.replace(/\D/g, "") })} placeholder="8 digits" aria-label="Recipient PMI" />
          </ReviewCard>
          <ReviewCard id="dob" label="Date of birth" index={2} flag={flagOf("dob")} onConfirm={blocking("dob") ? undefined : () => confirm("dob")}>
            <input className="xr-input xr-shim xr-num" style={shim(2)} value={v.dob} onChange={(e) => set("dob", { dob: e.target.value })} placeholder="MM/DD/YYYY" aria-label="Date of birth" />
          </ReviewCard>
          <ReviewCard id="phone" label="Mobile phone (used for signing code texts)" index={3} flag={flagOf("phone")} onConfirm={blocking("phone") ? undefined : () => confirm("phone")}>
            <input className="xr-input xr-shim xr-ident" style={shim(3)} type="tel" value={v.phone} onChange={(e) => set("phone", { phone: e.target.value })} placeholder="Not printed" aria-label="Mobile phone" />
            {v.phone && !waiting && (
              <label className="mt-1 flex items-center gap-1.5 text-[11.5px] text-[var(--xr-muted)]" onClick={(e) => e.stopPropagation()}>
                <input type="checkbox" checked={sms} onChange={(e) => setSms(e.target.checked)} className="size-3.5 accent-[#231F1D]" /> Agreed to receive texts
              </label>
            )}
          </ReviewCard>
          <ReviewCard id="waiver" label="Waiver & residence" index={4} full flag={flagOf("waiver")} onConfirm={blocking("waiver") ? undefined : () => confirm("waiver")}>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="xr-shim flex gap-1" style={shim(4)} role="radiogroup" aria-label="Waiver">
                {WAIVERS.map((w) => (
                  <button key={w} type="button" role="radio" aria-checked={v.waiverProgram === w} onClick={(e) => { e.stopPropagation(); set("waiver", { waiverProgram: w }); }}
                    className={cx("h-6 rounded-md px-2 text-[12px] font-semibold", v.waiverProgram === w ? "bg-[#231F1D] text-white" : "text-[var(--xr-muted)] hover:bg-[#F1EFEA]")}>{w}</button>
                ))}
              </span>
              <span className="flex min-w-[220px] flex-1 items-baseline gap-1">
                <input className="xr-input xr-shim min-w-[5ch] max-w-[16ch] flex-none [field-sizing:content]" style={shim(4)} value={v.city} onChange={(e) => set("waiver", { city: e.target.value })} placeholder="City" aria-label="City" />
                <span className="mr-1 font-semibold text-[var(--xr-ink)]">,</span>
                <input className="xr-input xr-shim min-w-[5ch] max-w-[16ch] flex-none [field-sizing:content]" style={shim(4)} value={v.county} onChange={(e) => set("waiver", { county: e.target.value })} placeholder="County" aria-label="County" />
                <span className="text-[13px] font-medium text-[var(--xr-muted)]">County</span>
              </span>
            </span>
          </ReviewCard>
          <ReviewCard id="caseManager" label="Case manager" index={5} full flag={flagOf("caseManager")} onConfirm={blocking("caseManager") ? undefined : () => confirm("caseManager")}>
            <span className="flex flex-wrap gap-x-3">
              <input className="xr-input xr-shim min-w-[10rem] flex-[2]" style={shim(5)} value={v.caseManagerName} onChange={(e) => set("caseManager", { caseManagerName: e.target.value })} placeholder="Name" aria-label="Case manager" />
              <input className="xr-input xr-shim xr-ident min-w-[8rem] flex-1" style={shim(5)} value={v.caseManagerPhone} onChange={(e) => set("caseManager", { caseManagerPhone: e.target.value })} placeholder="Phone" aria-label="Case manager phone" />
              <input className="xr-input xr-shim min-w-[10rem] flex-[1.5]" style={shim(5)} value={v.caseManagerEmail} onChange={(e) => set("caseManager", { caseManagerEmail: e.target.value })} placeholder="Email" aria-label="Case manager email" />
            </span>
          </ReviewCard>
        </div>
        {!waiting && (
          <div className="mt-2.5">
            <button type="button" onClick={() => setMore((m) => !m)} className={cx("text-[12.5px] font-medium hover:underline", moreError ? "text-[var(--xr-warn)]" : "text-[var(--xr-muted)]")} aria-expanded={more || Boolean(moreError)}>
              {more || moreError ? "Hide" : "Show"} address, guardian and emergency contact
            </button>
            {(more || moreError) && <More v={v} set={(p) => { setV((cur) => ({ ...cur, ...p })); setCleared((c) => new Set(c).add("more")); }} errors={serverErrors} />}
          </div>
        )}
      </section>

      {!waiting && autoIds.length > 0 && (
        <section>
          <Kicker>Auto-create on save</Kicker>
          <div className="grid gap-2">
            {dx.length > 0 && (
              <AutoRow id="diagnoses" on={keep.diagnoses} toggle={() => setKeep((k) => ({ ...k, diagnoses: !k.diagnoses }))} title={`Add ${dx.length} diagnos${dx.length === 1 ? "is" : "es"} to the client profile`}
                sub={dx.map((d) => [d.code, d.description].filter(Boolean).join(" ")).join(", ")} flag={confirmed.has("diagnoses") ? null : doubtFor("diagnoses", doubts)} onConfirm={() => confirm("diagnoses")} />
            )}
            {meds.length > 0 && (
              <AutoRow id="medications" on={keep.medications} toggle={() => setKeep((k) => ({ ...k, medications: !k.medications }))} title={`Add ${meds.length} medication${meds.length === 1 ? "" : "s"} to the MAR`}
                sub={meds.join(", ")} flag={confirmed.has("medications") ? null : doubtFor("medications", doubts)} onConfirm={() => confirm("medications")}
                note="Arrives with no times set and turns on medication support. Check each against the prescriber's order." />
            )}
            {rs.pendingPath && (
              <AutoRow id="packet" on={keep.packet} toggle={() => setKeep((k) => ({ ...k, packet: !k.packet }))} title="File the original referral under Documents" sub={rs.fileName ?? file.name} flag={null} mono />
            )}
          </div>
        </section>
      )}
      {blockedMessage && <p className="-mt-2 text-[12.5px] text-[var(--xr-warn)]">{blockedMessage}</p>}
    </ExtractWorkspace>
  );
}

function AutoRow({ id, on, toggle, title, sub, flag, onConfirm, note, mono }: { id: string; on: boolean; toggle: () => void; title: string; sub: string; flag: string | null; onConfirm?: () => void; note?: string; mono?: boolean }) {
  const { active, focus, hover } = useReview();
  return (
    <div data-field={id} onMouseEnter={() => hover(id)} onMouseLeave={() => hover(null)} onClick={() => focus(id, "form")} className={cx("xr-auto", active === id && "is-active", flag && "border-[rgba(217,119,6,0.45)] bg-[#FFFDF8]")}>
      <span className="flex min-w-0 items-center gap-2.5">
        <button type="button" role="checkbox" aria-checked={on} aria-label={title} onClick={(e) => { e.stopPropagation(); toggle(); }} className={cx("xr-box", !on && "is-off")}><Tick size={11} /></button>
        <span className="min-w-0">
          <span className="block text-[13.5px] font-semibold text-[var(--xr-ink)]">{title}</span>
          <span className={cx("block truncate text-[12.5px] text-[var(--xr-muted)]", mono && "xr-ident text-[12px]")} title={sub}>{sub}</span>
          {note && on && <span className="mt-0.5 block text-[11.5px] text-[var(--xr-muted)]">{note}</span>}
        </span>
      </span>
      {flag ? (
        <span className="flex shrink-0 items-center gap-2"><span className="text-[11.5px] font-semibold text-[var(--xr-warn)]">{flag}</span>{onConfirm && <button type="button" className="xr-confirm" onClick={(e) => { e.stopPropagation(); onConfirm(); }}>Confirm</button>}</span>
      ) : <span className="xr-check" aria-label="Verified"><Tick /></span>}
    </div>
  );
}

/** The rest of the intake, folded: nothing here is required, and it saves with the client. */
function More({ v, set, errors }: { v: Values; set: (p: Partial<Values>) => void; errors: Record<string, string> }) {
  const f = (k: Key, label: string, cls?: string) => (
    <label className={cx("block rounded-[10px] border border-[rgba(35,31,29,0.11)] px-3 py-2", errors[k] && "border-[rgba(217,119,6,0.55)] bg-[#FFFDF8]", cls)}>
      <span className="flex justify-between gap-2 text-[11.5px] font-medium text-[var(--xr-muted)]">{label}{errors[k] && <span className="font-semibold text-[var(--xr-warn)]">{errors[k]}</span>}</span>
      <input className="xr-input text-[13.5px]" value={v[k]} onChange={(e) => set({ [k]: k === "state" ? e.target.value.toUpperCase().slice(0, 2) : e.target.value } as Partial<Values>)} />
    </label>
  );
  const group = (title: string, kids: ReactNode) => <div className="mt-3"><div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--xr-muted)]">{title}</div><div className="grid gap-2 sm:grid-cols-4">{kids}</div></div>;
  return (
    <div>
      {group("Address", <>{f("address1", "Street", "sm:col-span-2")}{f("address2", "Apt / unit")}{f("zip", "ZIP")}{f("state", "State")}{f("email", "Email", "sm:col-span-2")}{f("preferredName", "Preferred name")}</>)}
      {group("Guardian", <>{f("guardianName", "Name")}{f("guardianRelationship", "Relationship")}{f("guardianPhone", "Phone")}{f("guardianEmail", "Email")}</>)}
      {group("Emergency contact", <>{f("emergencyContactName", "Name")}{f("emergencyContactRelationship", "Relationship")}{f("emergencyContactPhone", "Phone")}{f("emergencyContactEmail", "Email")}</>)}
    </div>
  );
}
