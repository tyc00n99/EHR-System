"use client";

import Link from "next/link";
import { useActionState, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Icon } from "@/components/icons";
import { Badge, cx, Select } from "@/components/kit";
import { ArchiveDiagnosisButton, ArchivedDiagnoses, type ArchivedDiagnosis } from "./diagnosis-archive";
import { ProfileHistory, type HistoryRow } from "./profile-history";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { deleteProfileRow, saveProfileRow, type SectionKey } from "./profile-actions";
import { AvailabilityEditor, type Schedule } from "./availability-editor";
import type { ActionState } from "@/lib/validation";
import { DICTATION_LANGUAGES, dictationLanguage } from "@/lib/languages";

/**
 * The client Profile tab as a two-column dossier (Dec 9, 2026, Tycoon's spec): everything static
 * about the person readable on one page. Contacts, diagnoses, care locations and the week on the
 * left; demographics, case manager and funding in a soft summary rail on the right. Care team and
 * authorizations live on Overview only, the activity library on Programming only.
 */

export interface ContactRow { id: string; name: string; relationship: string; phone: string | null; email: string | null; notes: string | null; isPrimary: boolean; isLegalRepresentative: boolean; preferredLanguage: string }
export interface DiagnosisRow { id: string; icdCode: string; description: string; diagnosedOn: string | null; isPrimary: boolean }
export interface LocationRow { id: string; type: string; label: string | null; address1: string | null; address2: string | null; city: string | null; state: string | null; zip: string | null; posCode: string; isDefault: boolean }
export interface FundingRow { id: string; payer: string; waiver: string | null; memberId: string | null; priority: string; startDate: string; endDate: string | null; notes: string | null }

export interface ProfileProps {
  personId: string;
  manage: boolean;
  editHref: string;
  contacts: ContactRow[];
  diagnoses: DiagnosisRow[];
  archivedDiagnoses: ArchivedDiagnosis[];
  locations: LocationRow[];
  funding: FundingRow[];
  schedule: Schedule;
  hasAvailability: boolean;
  demographics: { legalName: string; dob: string; age: number | null; sex: string | null; phone: string | null; pmi: string; admitted: string | null };
  caseManager: { name: string | null; county: string | null; phone: string | null; email: string | null };
  photo: ReactNode;
  history: HistoryRow[];
  /** Scroll to this block on arrival (`?section=`), so links from the schedule still land somewhere useful. */
  initialSection?: string;
}

const MONO = "tabular-nums";
// Identifiers (PMI, Auth ID, HCPCS code, CARC/RARC) keep IBM Plex Mono; figures and dates read in Geist tabular.
const IDENT = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";
const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LOC_LABEL: Record<string, string> = { home: "Home", community: "Community", day_program: "Day program", residential: "Residential site", school: "School", telehealth: "Telehealth", other: "Other" };
const PRIORITY: Record<string, string> = { primary: "Primary", secondary: "Secondary", tertiary: "Tertiary" };

/** "with" → "w/", "without" → "w/o", Individualized home support → IHS: the house shorthand. */
export function shorthand(s: string) {
  return s
    .replace(/\bwithout\b/gi, "w/o")
    .replace(/\bwith\b/gi, "w/")
    .replace(/individuali[sz]ed home supports?/gi, "IHS");
}

const fmtMonthYear = (iso: string | null) => {
  if (!iso) return null;
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" }).format(d);
};
const fmtDay = (iso: string | null) => {
  if (!iso) return null;
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(d);
};
/** 08:00 → 8:00a, 13:00 → 1p, 21:30 → 9:30p. */
const shortTime = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  const ap = h >= 12 ? "p" : "a";
  if (h === 23 && m >= 59) return "12a";
  const hh = ((h + 11) % 12) + 1;
  return m ? `${hh}:${String(m).padStart(2, "0")}${ap}` : `${hh}${ap}`;
};
const fullTime = (t: string) => { const [h, m] = t.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")}${h >= 12 ? "p" : "a"}`; };

function Tag({ tone, children }: { tone: "primary" | "legal" | "muted"; children: ReactNode }) {
  return (
    <span className={cx(
      "inline-flex h-[20px] items-center rounded-[5px] px-1.5 text-[12.5px] font-medium leading-none",
      tone === "primary" && "bg-row-selected text-clay-text",
      tone === "legal" && "bg-[#fef3c7] text-[#9A5B13]",
      tone === "muted" && "bg-[#F2F1F0] text-[#46413C]",
    )}>{children}</span>
  );
}

function TextAction({ onClick, children, danger }: { onClick: () => void; children: ReactNode; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={cx("rounded px-1 text-[13px] font-medium text-[#68625A] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", danger ? "hover:text-danger" : "hover:text-[#1A1816]")}>
      {children}
    </button>
  );
}

function SectionHead({ id, title, count, action }: { id: string; title: string; count?: number; action?: ReactNode }) {
  return (
    <div id={`profile-${id}`} className="mb-2.5 flex scroll-mt-6 items-baseline gap-2">
      <div className="text-[16px] font-semibold text-[#1A1816]">{title}</div>
      {count !== undefined && count > 0 && <span className={cx("text-[13px] text-[#8C857D]", MONO)}>{count}</span>}
      {action && <div className="ml-auto">{action}</div>}
    </div>
  );
}

function AddLink({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded text-[13.5px] font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
      {children}
    </button>
  );
}

function EmptyLine({ children }: { children: ReactNode }) {
  return <p className="rounded-[9px] bg-[#F6F6F7] px-3.5 py-3 text-[14px] text-[#68625A]">{children}</p>;
}

function RailBlock({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="[&+&]:mt-6">
      <div className="mb-2 flex items-center">
        <div className="text-[12.5px] font-semibold uppercase tracking-[0.06em] text-[#68625A]">{title}</div>
        {action && <div className="ml-auto flex items-center gap-3">{action}</div>}
      </div>
      <dl className="grid gap-y-[7px]">{children}</dl>
    </div>
  );
}

function KV({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="flex min-w-0 items-baseline gap-3">
      <dt className="shrink-0 text-[14px] text-[#68625A]">{label}</dt>
      <dd className={cx("ml-auto min-w-0 break-words text-right text-[14px] font-medium text-[#1A1816] [overflow-wrap:anywhere]", mono && MONO)}>{children}</dd>
    </div>
  );
}

const muted = (s: string) => <span className="font-normal text-[#8C857D]">{s}</span>;

/**
 * The week as it reads: a window ending at midnight that the next day picks up at 00:00 is one
 * overnight shift ("9:30p–6a"), so the morning half is folded into the evening it belongs to.
 */
function displayWeek(days: Schedule["days"]) {
  const out = days.map((w) => [...w].sort((a, b) => a.start.localeCompare(b.start)).map((x) => ({ ...x })));
  for (let i = 0; i < 7; i++) {
    const last = out[i][out[i].length - 1];
    const next = out[(i + 1) % 7];
    if (last && /^23:5[89]/.test(last.end) && next[0]?.start.startsWith("00:00") && next[0] !== last) {
      last.end = next[0].end;
      next.shift();
    }
  }
  return out;
}

export function ClientProfile({ personId, manage, editHref, contacts, diagnoses, archivedDiagnoses, locations, funding, schedule, hasAvailability, demographics: d, caseManager: cm, photo, history, initialSection }: ProfileProps) {
  const [drawer, setDrawer] = useState<{ section: SectionKey; row: Record<string, unknown> | null } | null>(null);
  const [editingWeek, setEditingWeek] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const add = (section: SectionKey) => setDrawer({ section, row: null });
  const edit = (section: SectionKey, row: object) => setDrawer({ section, row: row as Record<string, unknown> });

  useEffect(() => {
    if (!initialSection) return;
    document.getElementById(`profile-${initialSection}`)?.scrollIntoView({ block: "start" });
  }, [initialSection]);

  // What intake still lacks. Nothing renders when the file is complete.
  const missing: { key: string; label: string; open?: () => void; href?: string }[] = [];
  if (contacts.length === 0) missing.push({ key: "contacts", label: "Emergency contact", open: () => add("contacts") });
  if (diagnoses.length === 0) missing.push({ key: "diagnoses", label: "Diagnosis", open: () => add("diagnoses") });
  if (!cm.name) missing.push({ key: "casemanager", label: "Case manager", href: editHref });
  if (funding.length === 0) missing.push({ key: "funding", label: "Funding source", open: () => add("funding") });
  if (locations.length === 0) missing.push({ key: "locations", label: "Care location", open: () => add("locations") });
  if (!hasAvailability) missing.push({ key: "availability", label: "Weekly availability", open: () => setEditingWeek(true) });

  return (
    <div className="grid gap-8 pb-24 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-8">
        {missing.length > 0 && (
          <div role="status" className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-[10px] bg-[#FCF6EC] px-4 py-3 text-[14px] text-[#92400e]">
            <span className="font-medium">Missing from intake:</span>
            {missing.map((m, i) => (
              <span key={m.key} className="inline-flex items-baseline">
                {manage && m.open ? (
                  <button type="button" onClick={m.open} className="font-medium text-[#9A5B13] underline decoration-[#fcd34d] underline-offset-2 hover:decoration-[#9A5B13]">{m.label}</button>
                ) : manage && m.href ? (
                  <Link href={m.href} className="font-medium text-[#9A5B13] underline decoration-[#fcd34d] underline-offset-2 hover:decoration-[#9A5B13]">{m.label}</Link>
                ) : <span>{m.label}</span>}
                {i < missing.length - 1 && <span aria-hidden="true">,</span>}
              </span>
            ))}
          </div>
        )}

        {/* Contacts */}
        <section>
          <SectionHead id="contacts" title="Contacts" count={contacts.length} action={manage && <AddLink onClick={() => add("contacts")}>+ Add contact</AddLink>} />
          {contacts.length === 0 ? <EmptyLine>No emergency contact on file. At least one is expected before services start.</EmptyLine> : (
            <div className="space-y-2">
              {contacts.map((c) => (
                <div key={c.id} className="flex items-start gap-3 rounded-[9px] bg-[#F6F6F7] px-3.5 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-[14.5px] font-semibold text-[#1A1816]">{c.name}</span>
                      <span className="text-[14px] text-[#68625A]">{c.relationship}</span>
                      {c.isPrimary && <Tag tone="primary">Primary</Tag>}
                      {c.isLegalRepresentative && <Tag tone="legal">Legal rep</Tag>}
                      {c.preferredLanguage !== "en" && <span className="text-[13.5px] text-[#68625A]">Reads {dictationLanguage(c.preferredLanguage).englishName}</span>}
                    </div>
                    {(c.phone || c.email) && (
                      <div className="mt-1 flex flex-wrap gap-x-5 gap-y-0.5 text-[14px] text-[#1A1816]">
                        {c.phone && <a href={`tel:${c.phone}`} className={cx("hover:underline", MONO)}>{c.phone}</a>}
                        {c.email && <a href={`mailto:${c.email}`} className="min-w-0 break-all hover:underline">{c.email}</a>}
                      </div>
                    )}
                    {c.notes && <div className="mt-1 text-[13.5px] text-[#68625A]">{c.notes}</div>}
                  </div>
                  {manage && (
                    <div className="flex shrink-0 items-center gap-1">
                      <TextAction onClick={() => edit("contacts", c)}>Edit</TextAction>
                      <DeleteButton personId={personId} section="contacts" id={c.id} />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Diagnoses */}
        <section>
          <SectionHead id="diagnoses" title="Diagnoses" count={diagnoses.length} action={manage && <AddLink onClick={() => add("diagnoses")}>+ Add diagnosis</AddLink>} />
          {diagnoses.length === 0 ? <EmptyLine>No diagnosis recorded. Payers ask for the ICD-10 code that justifies the service.</EmptyLine> : (
            <div>
              {diagnoses.map((dx) => (
                <div key={dx.id} className="group flex min-h-[38px] items-center gap-3 rounded-[8px] px-3 py-1.5 hover:bg-[#F6F6F7]">
                  <span className={cx("w-[74px] shrink-0 text-[14px] font-medium text-[#1A1816]", IDENT)}>{dx.icdCode}</span>
                  <span className="min-w-0 flex-1 text-[14.5px] text-[#1A1816]">{shorthand(dx.description)}</span>
                  {manage && (
                    <span className="flex shrink-0 items-center gap-0.5 opacity-100 transition-opacity lg:opacity-0 lg:group-focus-within:opacity-100 lg:group-hover:opacity-100">
                      <ArchiveDiagnosisButton personId={personId} id={dx.id} compact />
                      <TextAction onClick={() => edit("diagnoses", dx)}>Edit</TextAction>
                      <DeleteButton personId={personId} section="diagnoses" id={dx.id} />
                    </span>
                  )}
                  <span className={cx("hidden w-[72px] shrink-0 text-right text-[13px] text-[#68625A] sm:inline", MONO)}>{fmtMonthYear(dx.diagnosedOn) ?? ""}</span>
                  <span className="w-[60px] shrink-0 text-right">{dx.isPrimary && <Tag tone="primary">Primary</Tag>}</span>
                </div>
              ))}
            </div>
          )}
          {archivedDiagnoses.length > 0 && <div className="mt-2 px-3"><ArchivedDiagnoses personId={personId} manage={manage} items={archivedDiagnoses} /></div>}
        </section>

        {/* Care locations */}
        <section>
          <SectionHead id="locations" title="Care locations" count={locations.length} action={manage && <AddLink onClick={() => add("locations")}>+ Add location</AddLink>} />
          {locations.length === 0 ? <EmptyLine>No care location recorded, so notes fall back to the address on the record.</EmptyLine> : (
            <div className="space-y-2">
              {locations.map((l) => {
                const street = [l.address1, l.address2, [l.city, [l.state, l.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")].filter(Boolean).join(", ");
                return (
                  <div key={l.id} className="flex items-start gap-3 rounded-[9px] bg-[#F6F6F7] px-3.5 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-[14.5px] font-semibold text-[#1A1816]">{l.label || LOC_LABEL[l.type] || l.type}</span>
                        <span className={cx("text-[13px] text-[#68625A]", IDENT)}>POS {l.posCode}</span>
                        {l.isDefault && <Tag tone="primary">Default</Tag>}
                      </div>
                      <div className="mt-1 text-[14px] text-[#46413C]">{street || muted("No street address")}</div>
                    </div>
                    {manage && (
                      <div className="flex shrink-0 items-center gap-1">
                        <TextAction onClick={() => edit("locations", l)}>Edit</TextAction>
                        <DeleteButton personId={personId} section="locations" id={l.id} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Weekly availability */}
        <section>
          <SectionHead id="availability" title="Weekly availability" action={manage && <AddLink onClick={() => setEditingWeek(true)}>{hasAvailability ? "Edit availability" : "+ Add availability"}</AddLink>} />
          {!hasAvailability ? <EmptyLine>No availability recorded. Scheduling has no idea when this person is free.</EmptyLine> : (
            <>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-7">
                {displayWeek(schedule.days).map((windows, i) => (
                  <div key={i} className="rounded-[8px] bg-[#F6F6F7] px-2 py-2.5 text-center">
                    <div className="text-[13px] font-semibold text-[#1A1816]">{DAY_SHORT[i]}</div>
                    <div className={cx("mt-1.5 grid gap-0.5 text-[12.5px] text-[#46413C]", MONO)}>
                      {windows.length === 0 ? <span className="text-[#8C857D]">None</span> : windows.map((w, j) => (
                        <span key={j} title={`${fullTime(w.start)}–${fullTime(w.end)}`}>{shortTime(w.start)}–{shortTime(w.end)}</span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-[13px] text-[#68625A]">
                Central time. From <span className={MONO}>{fmtDay(schedule.startDate)}</span>{schedule.endDate ? <> to <span className={MONO}>{fmtDay(schedule.endDate)}</span></> : <> on</>}.
              </p>
            </>
          )}
        </section>
      </div>

      {/* Summary rail */}
      <aside className="order-first min-w-0 lg:order-none lg:sticky lg:top-4 lg:self-start">
        <div className="rounded-[12px] bg-[#F6F6F7] p-[18px] shadow-[0_1px_3px_rgba(15,23,42,0.04),0_0_0_1px_rgba(15,23,42,0.05)]">
          <RailBlock title="Demographics" action={manage && <Link href={editHref} className="text-[13.5px] font-medium text-primary hover:underline">Edit</Link>}>
            {photo && <div className="mb-1 flex items-center gap-3"><dt className="text-[14px] text-[#68625A]">Photo</dt><dd className="ml-auto">{photo}</dd></div>}
            <KV label="Legal name">{d.legalName}</KV>
            <KV label="DOB" mono>{fmtDay(d.dob)}{d.age !== null && ` (${d.age})`}</KV>
            <KV label="Sex at birth">{d.sex ?? muted("Not recorded")}</KV>
            <KV label="Phone" mono>{d.phone ? <a href={`tel:${d.phone}`} className="hover:underline">{d.phone}</a> : muted("Not recorded")}</KV>
            <KV label="PMI" mono>{d.pmi}</KV>
            <KV label="Admitted" mono>{fmtDay(d.admitted) ?? muted("Not recorded")}</KV>
          </RailBlock>

          <RailBlock title="Case manager" action={manage && cm.name && <Link href={editHref} className="text-[13.5px] font-medium text-primary hover:underline">Edit</Link>}>
            {cm.name ? (
              <>
                <KV label="Name">{cm.name}</KV>
                {cm.county && <KV label="County">{cm.county} County</KV>}
                <KV label="Phone" mono>{cm.phone ? <a href={`tel:${cm.phone}`} className="hover:underline">{cm.phone}</a> : muted("Not recorded")}</KV>
                <KV label="Email">{cm.email ? <a href={`mailto:${cm.email}`} className="hover:underline">{cm.email}</a> : muted("Not recorded")}</KV>
              </>
            ) : manage ? (
              <Link href={editHref} className="text-[14px] text-[#68625A] hover:text-primary hover:underline">Add case manager</Link>
            ) : <span className="text-[14px] text-[#8C857D]">No case manager recorded</span>}
          </RailBlock>

          <RailBlock title="Funding" action={manage && <AddLink onClick={() => add("funding")}>+ Add</AddLink>}>
            {funding.length === 0 ? <span className="text-[14px] text-[#8C857D]">No funding source recorded</span> : funding.map((f, i) => (
              <div key={f.id} className={cx("group grid gap-y-[7px]", i > 0 && "mt-3")}>
                <KV label="Payer">{f.payer}</KV>
                <KV label="Program">{f.waiver ? `${f.waiver} waiver` : "No waiver"} ({PRIORITY[f.priority] ?? f.priority})</KV>
                <KV label="Effective" mono>{fmtDay(f.startDate)} – {f.endDate ? fmtDay(f.endDate) : "open"}</KV>
                {f.memberId && <KV label="Member ID" mono>{f.memberId}</KV>}
                {manage && (
                  <div className="-mr-1 flex justify-end gap-1">
                    <TextAction onClick={() => edit("funding", f)}>Edit</TextAction>
                    <DeleteButton personId={personId} section="funding" id={f.id} />
                  </div>
                )}
              </div>
            ))}
          </RailBlock>

          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            className="mt-6 flex h-10 w-full items-center gap-2 rounded-[9px] bg-white px-3.5 text-left text-[14px] font-medium text-[#1A1816] shadow-[0_0_0_1px_rgba(15,23,42,0.06)] hover:bg-[#F2F1F0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span className="flex-1">Profile change history</span>
            <span className={cx("text-[13px] text-[#68625A]", MONO)}>{history.length}</span>
            <Icon.chevronRight size={14} className="text-[#8C857D]" />
          </button>
        </div>
      </aside>

      {editingWeek && <AvailabilityEditor personId={personId} initial={schedule} onDone={() => setEditingWeek(false)} />}

      {drawer && <ProfileDrawer personId={personId} section={drawer.section} row={drawer.row} onDone={() => setDrawer(null)} />}

      <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
        <SheetContent side="right" className="w-full overflow-y-auto p-0 data-[side=right]:sm:max-w-[760px]">
          <SheetTitle className="border-b border-line px-5 py-3.5 text-[15px] font-medium text-text-strong">Profile change history</SheetTitle>
          <div className="px-5 py-4">
            {history.length === 0 ? <p className="text-[14px] text-[#68625A]">Nothing has been recorded against this profile yet.</p> : <ProfileHistory rows={history} />}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

function DeleteButton({ personId, section, id }: { personId: string; section: SectionKey; id: string }) {
  const [confirming, setConfirming] = useState(false);
  const [, submit, pending] = useActionState(async (p: ActionState, fd: FormData) => {
    const r = await deleteProfileRow(p, fd);
    if (r.ok) toast.success("Removed.");
    else if (r.error) toast.error(r.error);
    return r;
  }, {});
  if (!confirming) {
    return <TextAction danger onClick={() => setConfirming(true)}>Remove</TextAction>;
  }
  return (
    <form action={submit} className="flex items-center gap-1.5">
      <input type="hidden" name="personId" value={personId} />
      <input type="hidden" name="section" value={section} />
      <input type="hidden" name="id" value={id} />
      <button type="submit" disabled={pending} className="h-7 rounded-md bg-danger px-2 text-[13px] font-medium text-white disabled:opacity-60">{pending ? "Removing…" : "Remove"}</button>
      <button type="button" onClick={() => setConfirming(false)} className="h-7 px-1.5 text-[13px] text-muted-foreground hover:text-text-strong">Cancel</button>
    </form>
  );
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const FORMS: Record<SectionKey, { title: string; fields: FieldSpec[] }> = {
  contacts: {
    title: "contact",
    fields: [
      { name: "name", label: "Contact name", required: true },
      { name: "relationship", label: "Relationship", required: true, placeholder: "Mother, sister, guardian…" },
      { name: "phone", label: "Phone number", half: true },
      { name: "email", label: "Email", half: true, type: "email" },
      { name: "preferredLanguage", label: "Preferred language", type: "select", options: DICTATION_LANGUAGES.map((l) => [l.code, l.englishName]) },
      { name: "isPrimary", label: "Call this person first", type: "checkbox" },
      { name: "isLegalRepresentative", label: "Legal representative", type: "checkbox" },
      { name: "notes", label: "Notes", type: "textarea" },
    ],
  },
  funding: {
    title: "funding source",
    fields: [
      { name: "payer", label: "Payer", required: true, placeholder: "Minnesota Health Care Programs (MA)" },
      { name: "waiver", label: "Waiver program", type: "select", options: [["", "Not a waiver"], ["CADI", "CADI"], ["BI", "BI"], ["DD", "DD"], ["EW", "EW"], ["CFSS", "CFSS"], ["CAC", "CAC"]] },
      { name: "memberId", label: "Member ID", half: true },
      { name: "priority", label: "Priority", half: true, type: "select", options: [["primary", "Primary"], ["secondary", "Secondary"], ["tertiary", "Tertiary"]] },
      { name: "startDate", label: "Effective from", required: true, half: true, type: "date" },
      { name: "endDate", label: "Through", half: true, type: "date" },
      { name: "notes", label: "Notes", type: "textarea" },
    ],
  },
  locations: {
    title: "care location",
    fields: [
      { name: "type", label: "Location type", required: true, type: "select", options: [["home", "Home"], ["community", "Community"], ["day_program", "Day program"], ["residential", "Residential site"], ["school", "School"], ["telehealth", "Telehealth"], ["other", "Other"]] },
      { name: "posCode", label: "Place of service", required: true, half: true, placeholder: "12" },
      { name: "label", label: "Name", half: true, placeholder: "Grandma's house" },
      { name: "address1", label: "Street address" },
      { name: "address2", label: "Street address 2" },
      { name: "city", label: "City", half: true },
      { name: "zip", label: "ZIP code", half: true },
      { name: "state", label: "State", half: true, placeholder: "MN" },
      { name: "isDefault", label: "Use this by default", type: "checkbox" },
    ],
  },
  availability: {
    title: "availability",
    fields: [
      { name: "weekday", label: "Day", required: true, type: "select", options: DAYS.map((d, i) => [String(i), d]) },
      { name: "startTime", label: "From", required: true, half: true, type: "time" },
      { name: "endTime", label: "Until", required: true, half: true, type: "time" },
      { name: "notes", label: "Notes", type: "textarea", placeholder: "Prefers mornings, day program until 2pm…" },
    ],
  },
  diagnoses: {
    title: "diagnosis",
    fields: [
      { name: "icdCode", label: "ICD-10 code", required: true, half: true, placeholder: "F84.0" },
      { name: "diagnosedOn", label: "Diagnosed on", half: true, type: "date" },
      { name: "description", label: "Description", required: true },
      { name: "isPrimary", label: "Primary diagnosis", type: "checkbox" },
    ],
  },
};

interface FieldSpec {
  name: string;
  label: string;
  required?: boolean;
  half?: boolean;
  placeholder?: string;
  type?: "text" | "email" | "date" | "time" | "select" | "checkbox" | "textarea";
  options?: [string, string][];
}

function ProfileDrawer({ personId, section, row, onDone }: { personId: string; section: SectionKey; row: Record<string, unknown> | null; onDone: () => void }) {
  const spec = FORMS[section];
  const editing = Boolean(row?.id);
  const [state, submit, pending] = useActionState(async (p: ActionState, fd: FormData) => {
    const r = await saveProfileRow(p, fd);
    if (r.ok) { toast.success(editing ? "Saved." : `Added the ${spec.title}.`); onDone(); }
    else if (r.error) toast.error(r.error);
    return r;
  }, {});

  useEffect(() => { if (state.errors) toast.error("Check the highlighted fields."); }, [state.errors]);

  const value = (n: string) => {
    const v = row?.[n];
    if (v == null) return n === "preferredLanguage" ? "en" : "";
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return String(v);
  };

  return (
    <Sheet open onOpenChange={(o) => { if (!o) onDone(); }}>
      <SheetContent side="right" showCloseButton={false} className="w-full overflow-y-auto p-0 data-[side=right]:sm:max-w-[640px]">
        <SheetTitle className="sr-only">{editing ? `Edit ${spec.title}` : `Add ${spec.title}`}</SheetTitle>
        <form action={submit} className="flex min-h-full flex-col">
          <div className="flex items-center gap-3 border-b border-line px-5 py-3.5">
            <div className="text-[15px] font-medium text-text-strong">{editing ? `Edit ${spec.title}` : `Add ${spec.title}`}</div>
            <button type="button" onClick={onDone} aria-label="Close" className="ml-auto text-muted-foreground hover:text-text-strong"><Icon.plus size={16} className="rotate-45" /></button>
          </div>

          <input type="hidden" name="personId" value={personId} />
          <input type="hidden" name="section" value={section} />
          {editing && <input type="hidden" name="id" value={String(row!.id)} />}

          <div className="grid grid-cols-2 gap-x-3 gap-y-3 px-5 py-4">
            {spec.fields.map((f) => (
              <div key={f.name} className={f.half ? "col-span-1" : "col-span-2"}>
                {f.type === "checkbox" ? (
                  <label className="flex items-center gap-2 text-[13px] text-text">
                    <input type="checkbox" name={f.name} value="true" defaultChecked={value(f.name) === "true"} className="size-4 rounded border-line accent-[var(--primary)]" />
                    {f.label}
                  </label>
                ) : (
                  <>
                    <label htmlFor={`f-${f.name}`} className="mb-1 block text-[13px] text-text">
                      {f.label}{f.required && <span className="text-danger"> *</span>}
                    </label>
                    {f.type === "select" ? (
                      <Select id={`f-${f.name}`} name={f.name} defaultValue={value(f.name)}>
                        {(f.options ?? []).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </Select>
                    ) : f.type === "textarea" ? (
                      <textarea id={`f-${f.name}`} name={f.name} rows={4} defaultValue={value(f.name)} placeholder={f.placeholder} className="w-full [field-sizing:content] min-h-24 rounded-md border border-line bg-card px-2 py-1.5 text-[13px] text-text placeholder:text-hint" />
                    ) : (
                      <input id={`f-${f.name}`} name={f.name} type={f.type ?? "text"} defaultValue={value(f.name)} placeholder={f.placeholder} className="h-8 w-full rounded-md border border-line bg-card px-2 text-[13px] text-text placeholder:text-hint" />
                    )}
                    {state.errors?.[f.name] && <p className="mt-1 text-[13px] text-danger">{state.errors[f.name]}</p>}
                  </>
                )}
              </div>
            ))}
          </div>

          <div className="mt-auto flex items-center gap-4 border-t border-line px-5 py-3.5">
            <button type="submit" disabled={pending} className="inline-flex h-8 items-center rounded-md bg-primary px-3.5 text-[13px] font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-60">{pending ? "Saving…" : "Save"}</button>
            <button type="button" onClick={onDone} className="text-[13px] text-muted-foreground hover:text-text-strong">Cancel</button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}

/** Small helper so pages can build chips without importing Badge everywhere. */
export function Chip({ tone, children }: { tone: "ok" | "warn" | "danger" | "neutral" | "accent"; children: ReactNode }) {
  return <Badge tone={tone}>{children}</Badge>;
}
