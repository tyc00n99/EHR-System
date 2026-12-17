"use client";

import Link from "next/link";
import { createContext, useActionState, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { MoreHorizontal, Pencil, Trash2, Archive, SquarePen } from "lucide-react";
import { Icon } from "@/components/icons";
import { Badge, cx, Input, Select, Textarea } from "@/components/kit";
import { DateInput } from "@/components/date-input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ArchivedDiagnoses, type ArchivedDiagnosis } from "./diagnosis-archive";
import { ProfileHistory, type HistoryRow } from "./profile-history";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { deleteProfileRow, saveCaseManager, saveDemographics, saveProfileRow, setDiagnosisArchived, type SectionKey } from "./profile-actions";
import { AvailabilityEditor, type Schedule } from "./availability-editor";
import type { ActionState } from "@/lib/validation";
import { DICTATION_LANGUAGES, dictationLanguage } from "@/lib/languages";
import "./profile.css";

/**
 * The client Profile tab (Dec 17, 2026, Tycoon's Profile 10-of-10 kit): white bordered cards on
 * both sides, contacts (with the county case manager among them), diagnoses, care locations and
 * the week on the left; demographics, funding and the change history on the right. Everything is
 * edited in place, one card at a time; the record never leaves the screen. Care team and
 * authorizations live on Overview, the activity library on Programming, the photo on the header.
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
  demographics: { firstName: string; lastName: string; dob: string; age: number | null; sex: string | null; sexKey: string | null; phone: string | null; pmi: string; admitted: string | null };
  caseManager: { name: string | null; county: string | null; phone: string | null; email: string | null; waiver: string | null };
  history: HistoryRow[];
  /** Scroll to this block on arrival (`?section=`), so links from the schedule still land somewhere useful. */
  initialSection?: string;
}

const NUM = "tabular-nums";
// Identifiers (PMI, Member ID, ICD-10, POS) keep IBM Plex Mono; figures and dates read in the UI face with tabular figures.
const IDENT = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";
const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LOC_LABEL: Record<string, string> = { home: "Home", community: "Community", day_program: "Day program", residential: "Residential site", school: "School", telehealth: "Telehealth", other: "Other" };
const LOC_TYPES = Object.entries(LOC_LABEL);
const PRIORITY: Record<string, string> = { primary: "Primary", secondary: "Secondary", tertiary: "Tertiary" };
const WAIVERS = ["CADI", "BI", "DD", "EW", "CFSS", "CAC"];
const SEXES: [string, string][] = [["female", "Female"], ["male", "Male"], ["nonbinary", "Non-binary"], ["other", "Other"], ["undisclosed", "Undisclosed"]];

/** "with" → "w/", "without" → "w/o", Individualized home support → IHS: the house shorthand. */
export function shorthand(s: string) {
  return s
    .replace(/\bwithout\b/gi, "w/o")
    .replace(/\bwith\b/gi, "w/")
    .replace(/individuali[sz]ed home supports?/gi, "IHS");
}

/** Every phone on the tab reads (612) 555-0144; anything that is not a US number is left as typed. */
export function fmtPhone(s: string | null) {
  if (!s) return null;
  const d = s.replace(/\D/g, "");
  const ten = d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
  return ten.length === 10 ? `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}` : s;
}

const asDate = (iso: string | null) => {
  if (!iso) return null;
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};
const fmtMonthYear = (iso: string | null) => { const d = asDate(iso); return d ? new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" }).format(d) : null; };
const fmtDay = (iso: string | null) => { const d = asDate(iso); return d ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(d) : null; };
/** 06:00 → 6 AM, 21:30 → 9:30 PM, 23:59 → 12 AM. */
const clock = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  if (h === 23 && m >= 59) return "12\u00a0AM";
  const hh = ((h + 11) % 12) + 1;
  return `${hh}${m ? `:${String(m).padStart(2, "0")}` : ""}\u00a0${h >= 12 ? "PM" : "AM"}`;
};

/**
 * The week as it reads: a window ending at midnight that the next day picks up at 00:00 is one
 * overnight shift ("9:30 PM–6 AM"), so the morning half is folded into the evening it belongs to.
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

/* ─── One inline editor at a time ─────────────────────────────────────────────────────────────── */

interface EditorCtx {
  open: string | null;
  /** Opens an editor, closing the one that is open; asks first when it holds unsaved changes. */
  request: (key: string) => void;
  close: () => void;
  markDirty: () => void;
}
const Editors = createContext<EditorCtx>({ open: null, request: () => {}, close: () => {}, markDirty: () => {} });
const useEditors = () => useContext(Editors);

/* ─── Small pieces ───────────────────────────────────────────────────────────────────────────── */

function Tag({ tone, children }: { tone: "ok" | "legal" | "case" | "muted" | "danger"; children: ReactNode }) {
  return (
    <span className={cx(
      "inline-flex h-[22px] items-center rounded-[6px] px-2 text-[12.5px] font-medium leading-none",
      tone === "ok" && "bg-[#EBF4EF] text-[#2F6B4F]",
      tone === "legal" && "bg-[#FCF3E3] text-[#9A5B13]",
      tone === "case" && "bg-[#EEEBFA] text-[#4B3C8F]",
      tone === "danger" && "bg-[#FBF1F1] text-[#A62B2B]",
      tone === "muted" && "bg-[#F2F1F0] text-[#46413C]",
    )}>{children}</span>
  );
}

function Card({ id, title, count, action, children, className }: { id: string; title: string; count?: number; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section id={`profile-${id}`} aria-labelledby={`profile-${id}-title`} className={cx("pf-card scroll-mt-6 px-4 py-4 sm:px-6 sm:py-5", className)}>
      <div className="mb-3 flex min-h-[30px] items-center gap-2">
        <div role="heading" aria-level={2} id={`profile-${id}-title`} className="text-[17px] font-semibold text-[#1A1816]">{title}</div>
        {count !== undefined && count > 0 && <span className={cx("inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-[6px] bg-[#F2F1F0] px-1.5 text-[12.5px] font-medium text-[#46413C]", NUM)}>{count}</span>}
        {action && <div className="ml-auto flex items-center gap-2">{action}</div>}
      </div>
      {children}
    </section>
  );
}

function CardButton({ onClick, children, label }: { onClick: () => void; children: ReactNode; label?: string }) {
  return <button type="button" onClick={onClick} aria-label={label} className="pf-btn focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">{children}</button>;
}

function EmptyLine({ children }: { children: ReactNode }) {
  return <p className="rounded-[10px] bg-[#FAF8F5] px-3.5 py-3 text-[14px] text-[#68625A]">{children}</p>;
}

/** Click to copy. The icon sits to the left of the value and shows on hover, so values stay flush. */
function CopyValue({ value, label, children, className }: { value: string; label: string; children?: ReactNode; className?: string }) {
  const copy = () => navigator.clipboard.writeText(value).then(() => toast.success("Copied", { description: `${label} copied to the clipboard.`, duration: 1600 }), () => toast.error("Could not copy."));
  return (
    <button type="button" onClick={copy} aria-label={`Copy ${label}`} title={`Copy ${label}`} className={cx("pf-copy pf-press relative inline-flex min-w-0 items-center rounded-[4px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", className)}>
      <Icon.copy size={13} aria-hidden className="pf-copy-icon absolute -left-[18px] text-[#8C857D]" />
      <span className="pf-copy-text min-w-0 [overflow-wrap:anywhere]">{children ?? value}</span>
    </button>
  );
}

/** Row actions: a quiet Edit that appears on hover (fine pointers) beside a ⋯ menu that always holds Edit and Remove. */
function RowActions({ name, onEdit, onRemove, extra, showEdit = "hover" }: { name: string; onEdit?: () => void; onRemove?: () => void; extra?: { label: string; icon: ReactNode; run: () => void }[]; showEdit?: "hover" | "always" }) {
  if (!onEdit && !onRemove && !extra?.length) return null;
  return (
    <div className="flex shrink-0 items-center gap-1">
      {onEdit && (
        <button type="button" onClick={onEdit} className={cx("pf-btn pf-btn-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", showEdit === "hover" && "pf-reveal")}>Edit</button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger aria-label={`More actions for ${name}`} className="pf-press inline-flex size-7 items-center justify-center rounded-[7px] text-[#68625A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary data-[popup-open]:bg-[#F2F1F0] [@media(hover:hover)_and_(pointer:fine)]:hover:bg-[#F2F1F0]">
          <MoreHorizontal className="size-4" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={4} className="w-auto min-w-40 !origin-top-right text-[13px]">
          {onEdit && <DropdownMenuItem onClick={onEdit}><Pencil className="size-4" aria-hidden /> Edit</DropdownMenuItem>}
          {extra?.map((x) => <DropdownMenuItem key={x.label} onClick={x.run}>{x.icon} {x.label}</DropdownMenuItem>)}
          {onRemove && <DropdownMenuItem variant="destructive" onClick={onRemove}><Trash2 className="size-4" aria-hidden /> Remove</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/* ─── The tab ────────────────────────────────────────────────────────────────────────────────── */

export function ClientProfile(props: ProfileProps) {
  const { personId, manage, editHref, contacts, diagnoses, archivedDiagnoses, locations, funding, schedule, hasAvailability, demographics: d, caseManager: cm, history, initialSection } = props;
  const [open, setOpen] = useState<string | null>(null);
  const dirty = useRef(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const request = useCallback((key: string) => {
    if (open && open !== key && dirty.current && !window.confirm("Discard the changes you have not saved?")) return;
    dirty.current = false;
    setOpen(key);
  }, [open]);
  const close = useCallback(() => { dirty.current = false; setOpen(null); }, []);
  const markDirty = useCallback(() => { dirty.current = true; }, []);

  useEffect(() => {
    if (!initialSection) return;
    document.getElementById(`profile-${initialSection}`)?.scrollIntoView({ block: "start" });
  }, [initialSection]);

  // Removing a row offers Undo: the row is written back as it was, through the same audited save.
  const remove = useCallback(async (section: SectionKey, id: string, label: string, restore: Record<string, string | boolean | null>) => {
    const fd = new FormData();
    fd.set("personId", personId); fd.set("section", section); fd.set("id", id);
    const r = await deleteProfileRow({}, fd);
    if (!r.ok) { toast.error(r.error ?? "Could not remove that."); return; }
    toast.success(`Removed ${label}.`, {
      duration: 6000,
      action: {
        label: "Undo",
        onClick: async () => {
          const back = new FormData();
          back.set("personId", personId); back.set("section", section);
          for (const [k, v] of Object.entries(restore)) if (v !== null && v !== "") back.set(k, typeof v === "boolean" ? String(v) : v);
          const u = await saveProfileRow({}, back);
          if (u.ok) toast.success(`Restored ${label}.`); else toast.error(u.error ?? "Could not restore it.");
        },
      },
    });
  }, [personId]);

  // What intake still lacks. Nothing renders when the file is complete.
  const missing: { key: string; label: string; target: string }[] = [];
  if (contacts.length === 0) missing.push({ key: "contacts", label: "Emergency contact", target: "contact:new" });
  if (diagnoses.length === 0) missing.push({ key: "diagnoses", label: "Diagnosis", target: "diagnosis:new" });
  if (!cm.name) missing.push({ key: "casemanager", label: "Case manager", target: "casemanager" });
  if (funding.length === 0) missing.push({ key: "funding", label: "Funding source", target: "funding:new" });
  if (locations.length === 0) missing.push({ key: "locations", label: "Care location", target: "location:new" });
  if (!hasAvailability) missing.push({ key: "availability", label: "Weekly availability", target: "availability" });

  // The county case manager sits among the contacts, right after the primary contact.
  type Entry = { kind: "contact"; c: ContactRow } | { kind: "casemanager" };
  // A contact row that repeats the case manager (older records copied it in) folds into that one entry.
  const sameAsCm = (c: ContactRow) => Boolean(cm.name) && c.name.trim().toLowerCase() === cm.name!.trim().toLowerCase();
  const entries: Entry[] = contacts.filter((c) => !sameAsCm(c)).map((c) => ({ kind: "contact" as const, c }));
  if (cm.name) entries.splice(entries.length && entries[0].kind === "contact" && entries[0].c.isPrimary ? 1 : 0, 0, { kind: "casemanager" });

  return (
    <Editors.Provider value={{ open, request, close, markDirty }}>
      <div className="grid gap-5 pb-24 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          {missing.length > 0 && (
            <div role="status" className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-[12px] border border-[#F1DFC0] bg-[#FCF6EC] px-4 py-3 text-[14px] text-[#92400e]">
              <span className="font-medium">Missing from intake:</span>
              {missing.map((m, i) => (
                <span key={m.key} className="inline-flex items-baseline">
                  {manage ? (
                    <button type="button" onClick={() => request(m.target)} className="font-medium text-[#9A5B13] underline decoration-[#fcd34d] underline-offset-2 hover:decoration-[#9A5B13]">{m.label}</button>
                  ) : <span>{m.label}</span>}
                  {i < missing.length - 1 && <span aria-hidden="true">,</span>}
                </span>
              ))}
            </div>
          )}

          {/* Contacts */}
          <Card id="contacts" title="Contacts" count={entries.length} action={manage && <CardButton onClick={() => request("contact:new")}>+ Add contact</CardButton>}>
            {open === "contact:new" && <div className="mb-3"><ContactEditor personId={personId} row={null} /></div>}
            {open === "casemanager" && !cm.name && <div className="mb-3"><CaseManagerEditor personId={personId} cm={cm} /></div>}
            {entries.length === 0 ? (open !== "contact:new" && <EmptyLine>No emergency contact on file. At least one is expected before services start.</EmptyLine>) : (
              <div className="divide-y divide-[#EEECE9]">
                {entries.map((e) => e.kind === "casemanager" ? (
                  <div key="casemanager" className="py-3 first:pt-0 last:pb-0">
                    {open === "casemanager" ? <CaseManagerEditor personId={personId} cm={cm} /> : (
                      <ContactLine
                        name={cm.name!}
                        role={["County case manager", cm.county ? (/county$/i.test(cm.county) ? cm.county : `${cm.county} County`) : null].filter(Boolean).join(" · ")}
                        tags={<Tag tone="case">Case manager</Tag>}
                        phone={cm.phone} email={cm.email}
                        note={`${cm.waiver ? `${cm.waiver} Waiver case manager` : "Case manager"} · Also shown on Overview.`}
                        actions={manage && <RowActions name={cm.name!} onEdit={() => request("casemanager")} extra={[{ label: "Edit client", icon: <SquarePen className="size-4" aria-hidden />, run: () => { window.location.href = editHref; } }]} />}
                      />
                    )}
                  </div>
                ) : (
                  <div key={e.c.id} className="py-3 first:pt-0 last:pb-0">
                    {open === `contact:${e.c.id}` ? <ContactEditor personId={personId} row={e.c} /> : (
                      <ContactLine
                        name={e.c.name}
                        role={e.c.relationship}
                        tags={<>
                          {e.c.isPrimary && <Tag tone="ok">Primary</Tag>}
                          {e.c.isLegalRepresentative && <Tag tone="legal">Legal rep</Tag>}
                          {e.c.preferredLanguage !== "en" && <Tag tone="muted">Reads {dictationLanguage(e.c.preferredLanguage).englishName}</Tag>}
                        </>}
                        phone={e.c.phone} email={e.c.email} note={e.c.notes}
                        actions={manage && <RowActions name={e.c.name} onEdit={() => request(`contact:${e.c.id}`)} onRemove={() => remove("contacts", e.c.id, e.c.name, { name: e.c.name, relationship: e.c.relationship, phone: e.c.phone, email: e.c.email, notes: e.c.notes, preferredLanguage: e.c.preferredLanguage, isPrimary: e.c.isPrimary, isLegalRepresentative: e.c.isLegalRepresentative })} />}
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Diagnoses */}
          <Card id="diagnoses" title="Diagnoses" count={diagnoses.length} action={manage && <CardButton onClick={() => request("diagnosis:new")}>+ Add diagnosis</CardButton>}>
            {open === "diagnosis:new" && <div className="mb-3"><DiagnosisEditor personId={personId} row={null} /></div>}
            {diagnoses.length === 0 ? (open !== "diagnosis:new" && <EmptyLine>No diagnosis recorded. Payers ask for the ICD-10 code that justifies the service.</EmptyLine>) : (
              <div className="divide-y divide-[#EEECE9]">
                {diagnoses.map((dx) => (
                  <div key={dx.id} className="py-2.5 first:pt-0 last:pb-0">
                    {open === `diagnosis:${dx.id}` ? <DiagnosisEditor personId={personId} row={dx} /> : (
                      <div className="pf-row flex min-h-[36px] items-center gap-3">
                        <span className={cx("inline-flex h-[26px] min-w-[64px] shrink-0 items-center justify-center rounded-[6px] border border-line bg-[#FAF8F5] px-2 text-[13px] font-medium text-[#1A1816]", IDENT)}>{dx.icdCode}</span>
                        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-[14.5px] font-medium text-[#1A1816]">{shorthand(dx.description)}</span>
                          {dx.isPrimary && <Tag tone="ok">Primary</Tag>}
                        </span>
                        <span className={cx("hidden w-[76px] shrink-0 text-right text-[13px] text-[#68625A] sm:inline", NUM)}>{fmtMonthYear(dx.diagnosedOn) ?? ""}</span>
                        {manage && <RowActions name={dx.icdCode} onEdit={() => request(`diagnosis:${dx.id}`)}
                          extra={[{ label: "Archive", icon: <Archive className="size-4" aria-hidden />, run: async () => { const r = await setDiagnosisArchived(personId, dx.id, true); if (r.error) toast.error(r.error); else toast.success(r.message ?? "Archived."); } }]}
                          onRemove={() => remove("diagnoses", dx.id, dx.icdCode, { icdCode: dx.icdCode, description: dx.description, diagnosedOn: dx.diagnosedOn, isPrimary: dx.isPrimary })} />}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            {archivedDiagnoses.length > 0 && <div className="mt-3 border-t border-[#EEECE9] pt-3"><ArchivedDiagnoses personId={personId} manage={manage} items={archivedDiagnoses} /></div>}
          </Card>

          {/* Care locations */}
          <Card id="locations" title="Care locations" count={locations.length} action={manage && <CardButton onClick={() => request("location:new")}>+ Add location</CardButton>}>
            {open === "location:new" && <div className="mb-3"><LocationEditor personId={personId} row={null} /></div>}
            {locations.length === 0 ? (open !== "location:new" && <EmptyLine>No care location recorded, so notes fall back to the address on the record.</EmptyLine>) : (
              <div className="divide-y divide-[#EEECE9]">
                {locations.map((l) => {
                  const street = [l.address1, l.address2, [l.city, [l.state, l.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")].filter(Boolean).join(", ");
                  const name = l.label || LOC_LABEL[l.type] || l.type;
                  return (
                    <div key={l.id} className="py-3 first:pt-0 last:pb-0">
                      {open === `location:${l.id}` ? <LocationEditor personId={personId} row={l} /> : (
                        <div className="pf-row flex items-start gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="text-[15px] font-semibold text-[#1A1816]">{name}</span>
                              <span className={cx("inline-flex h-[22px] items-center rounded-[6px] border border-line bg-[#FAF8F5] px-1.5 text-[12.5px] text-[#1A1816]", IDENT)}>POS {l.posCode}</span>
                              {l.isDefault && <Tag tone="muted">Default</Tag>}
                            </div>
                            <div className="mt-1 text-[14px] text-[#46413C]">{street || <span className="text-[#8C857D]">No street address</span>}</div>
                          </div>
                          {manage && <RowActions name={name} onEdit={() => request(`location:${l.id}`)} onRemove={() => remove("locations", l.id, name, { type: l.type, label: l.label, posCode: l.posCode, address1: l.address1, address2: l.address2, city: l.city, state: l.state, zip: l.zip, isDefault: l.isDefault })} />}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Weekly availability */}
          <Card id="availability" title="Weekly availability" action={manage && open !== "availability" && <CardButton onClick={() => request("availability")}>{hasAvailability ? "Edit availability" : "+ Add availability"}</CardButton>}>
            {open === "availability" ? (
              <AvailabilityEditor personId={personId} initial={schedule} inline onDone={close} onDirty={markDirty} />
            ) : !hasAvailability ? <EmptyLine>No availability recorded. Scheduling has no idea when this person is free.</EmptyLine> : (
              <>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
                  {displayWeek(schedule.days).map((windows, i) => (
                    <div key={i} className={cx("rounded-[10px] border px-2 py-2.5 text-center", windows.length ? "border-line bg-white" : "border-dashed border-[#E4E0DA] bg-[#FAF8F5]")}>
                      <div className="flex items-center justify-center gap-1.5 text-[13px] font-semibold text-[#1A1816]">
                        {windows.length > 0 && <span aria-hidden className="size-1.5 rounded-full bg-[#2F6B4F]" />}
                        {DAY_SHORT[i]}
                      </div>
                      <div className={cx("mt-1 grid gap-0.5 text-[13px] text-[#46413C]", NUM)}>
                        {windows.length === 0 ? <span className="text-[#8C857D]">Unavailable</span> : windows.map((w, j) => (
                          <span key={j} className="whitespace-nowrap">{clock(w.start)}–{clock(w.end)}</span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                <p className={cx("mt-3 text-[13px] text-[#68625A]", NUM)}>
                  Central Time (CT) · Active since {fmtDay(schedule.startDate)}{schedule.endDate ? ` · Through ${fmtDay(schedule.endDate)}` : ""}
                </p>
              </>
            )}
          </Card>
        </div>

        {/* Right rail */}
        <aside className="order-first min-w-0 space-y-5 lg:order-none lg:sticky lg:top-4 lg:self-start">
          <Card id="demographics" title="Demographics" action={manage && (open === "demographics"
            ? <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#2F6B4F]"><span aria-hidden className="size-1.5 rounded-full bg-[#2F6B4F]" />Editing</span>
            : <>
              <CardButton onClick={() => request("demographics")}>Edit</CardButton>
              <DropdownMenu>
                <DropdownMenuTrigger aria-label="More demographics actions" className="pf-btn pf-btn-icon"><MoreHorizontal className="size-4" aria-hidden /></DropdownMenuTrigger>
                <DropdownMenuContent align="end" sideOffset={4} className="w-auto min-w-40 !origin-top-right text-[13px]">
                  <DropdownMenuItem render={<Link href={editHref} />}><SquarePen className="size-4" aria-hidden /> Edit client</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>)}>
            {open === "demographics" ? <DemographicsEditor personId={personId} d={d} /> : (
              <dl className="grid gap-y-2.5">
                <KV label="Legal name">{d.firstName} {d.lastName}</KV>
                <KV label="DOB"><span className={NUM}>{fmtDay(d.dob)}{d.age !== null && ` (${d.age})`}</span></KV>
                <KV label="Sex at birth">{d.sex ?? <Muted>Not recorded</Muted>}</KV>
                <KV label="Phone">{d.phone ? <CopyValue value={fmtPhone(d.phone)!} label="phone number" className={NUM} /> : <Muted>Not recorded</Muted>}</KV>
                <KV label="PMI"><CopyValue value={d.pmi} label="PMI" className={IDENT} /></KV>
                <KV label="Admitted"><span className={NUM}>{fmtDay(d.admitted) ?? <Muted>Not recorded</Muted>}</span></KV>
              </dl>
            )}
          </Card>

          <Card id="funding" title="Funding" action={manage && <CardButton onClick={() => request("funding:new")}>+ Add</CardButton>}>
            {open === "funding:new" && <div className="mb-3"><FundingEditor personId={personId} row={null} /></div>}
            {funding.length === 0 ? (open !== "funding:new" && <p className="text-[14px] text-[#8C857D]">No funding source recorded. Add the payer behind these authorizations so claims know where to go.</p>) : (
              <div className="space-y-3">
                {funding.map((f) => open === `funding:${f.id}` ? <FundingEditor key={f.id} personId={personId} row={f} /> : (
                  <div key={f.id} className="pf-row rounded-[12px] border border-line bg-[#FCFBFA] px-4 py-3">
                    <div className="mb-2 flex items-start gap-2">
                      <span className="min-w-0 text-[15px] font-semibold text-[#1A1816] [overflow-wrap:anywhere]">{f.payer}</span>
                      <Tag tone={f.priority === "primary" ? "ok" : "muted"}>{PRIORITY[f.priority] ?? f.priority}</Tag>
                      {manage && <div className="ml-auto"><RowActions name={f.payer} showEdit="always" onEdit={() => request(`funding:${f.id}`)} onRemove={() => remove("funding", f.id, f.payer, { payer: f.payer, waiver: f.waiver, memberId: f.memberId, priority: f.priority, startDate: f.startDate, endDate: f.endDate, notes: f.notes })} /></div>}
                    </div>
                    <dl className="grid gap-y-2">
                      <KV label="Program">{f.waiver ? `${f.waiver} Waiver` : "No waiver"}</KV>
                      <KV label="Effective"><span className={NUM}>{fmtDay(f.startDate)} – {f.endDate ? fmtDay(f.endDate) : "Present"}</span></KV>
                      {f.memberId && <KV label="Member ID"><CopyValue value={f.memberId} label="member ID" className={IDENT} /></KV>}
                    </dl>
                    {f.notes && <p className="mt-2 text-[13px] text-[#68625A]">{f.notes}</p>}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            className="pf-card pf-press flex h-[52px] w-full items-center gap-2 px-4 text-left sm:px-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary [@media(hover:hover)_and_(pointer:fine)]:hover:bg-[#FCFBFA]"
          >
            <span className="flex-1 text-[15px] font-semibold text-[#1A1816]">Profile change history</span>
            <span className={cx("text-[14px] text-[#68625A]", NUM)}>{history.length}</span>
            <Icon.chevronRight size={15} className="text-[#8C857D]" />
          </button>
        </aside>

        <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
          <SheetContent side="right" className="w-full overflow-y-auto p-0 data-[side=right]:sm:max-w-[760px]">
            <SheetTitle className="border-b border-line px-5 py-3.5 text-[15px] font-medium text-text-strong">Profile change history <span className={cx("ml-1 text-[#68625A]", NUM)}>{history.length}</span></SheetTitle>
            <div className="px-5 py-4">
              {history.length === 0 ? <p className="text-[14px] text-[#68625A]">Nothing has been recorded against this profile yet.</p> : <ProfileHistory rows={history} />}
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </Editors.Provider>
  );
}

const Muted = ({ children }: { children: ReactNode }) => <span className="font-normal text-[#8C857D]">{children}</span>;

function KV({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline gap-3">
      <dt className="shrink-0 text-[14px] text-[#68625A]">{label}</dt>
      <dd className="ml-auto min-w-0 break-words text-right text-[14px] font-medium text-[#1A1816] [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function ContactLine({ name, role, tags, phone, email, note, actions }: { name: string; role: string; tags: ReactNode; phone: string | null; email: string | null; note: string | null; actions: ReactNode }) {
  return (
    <div className="pf-row flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[15px] font-semibold text-[#1A1816]">{name}</span>
          {role && <span className="text-[14px] text-[#68625A]">{role}</span>}
          {tags}
        </div>
        {(phone || email) && (
          <div className="mt-1 flex flex-wrap items-center gap-x-6 gap-y-0.5 text-[14px] text-[#1A1816]">
            {phone && <CopyValue value={fmtPhone(phone)!} label="phone number" className={NUM} />}
            {email && <CopyValue value={email} label="email" />}
          </div>
        )}
        {note && <div className="mt-1 text-[13px] text-[#68625A]">{note}</div>}
      </div>
      {actions}
    </div>
  );
}

/* ─── Inline editors ─────────────────────────────────────────────────────────────────────────── */

/**
 * The shared inset: #FAF8F5, labelled fields, Cancel and a dark Save, Escape to cancel. Saving runs
 * the existing audited server action, so the change lands in Profile change history.
 */
function InlineEditor({ title, action, saveLabel, footerNote, children, hidden }: {
  title?: string;
  action: (p: ActionState, fd: FormData) => Promise<ActionState>;
  saveLabel: string;
  footerNote?: string;
  children: (errors: Record<string, string> | undefined) => ReactNode;
  hidden: Record<string, string>;
}) {
  const { close, markDirty } = useEditors();
  const root = useRef<HTMLFormElement>(null);
  const [state, submit, pending] = useActionState(async (p: ActionState, fd: FormData) => {
    const r = await action(p, fd);
    if (r.ok) { toast.success(r.message ?? "Saved."); close(); }
    else if (r.error) toast.error(r.error);
    else if (r.errors) toast.error(Object.values(r.errors)[0] ?? "Check the highlighted fields.");
    return r;
  }, {});

  // Focus the first field when the editor opens.
  useEffect(() => { root.current?.querySelector<HTMLElement>("input:not([type=hidden]), textarea")?.focus(); }, []);

  return (
    <form
      ref={root}
      action={submit}
      onChange={markDirty}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); close(); } }}
      className="pf-inset rounded-[12px] border border-[#E9E5DF] bg-[#FAF8F5] p-4"
    >
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {title && <div className="mb-3 flex items-center gap-1.5 text-[13.5px] font-medium text-[#2F6B4F]"><span aria-hidden className="size-1.5 rounded-full bg-[#2F6B4F]" />{title}</div>}
      {children(state.errors)}
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#E9E5DF] pt-3">
        <span className="text-[13px] text-[#8C857D]">{footerNote ?? "Esc to cancel"}</span>
        <button type="button" onClick={close} className="pf-btn ml-auto h-8">Cancel</button>
        <button type="submit" disabled={pending} className="pf-btn pf-btn-dark h-8 px-3.5 disabled:opacity-60">{pending ? "Saving…" : saveLabel}</button>
      </div>
    </form>
  );
}

function F({ label, name, error, children, wide, required }: { label: string; name: string; error?: string; children: ReactNode; wide?: boolean; required?: boolean }) {
  return (
    <div className={cx("min-w-0", wide && "sm:col-span-2")}>
      <label htmlFor={`pf-${name}`} className="mb-1 block text-[13px] font-medium text-[#46413C]">{label}{required && <span className="text-danger"> *</span>}</label>
      {children}
      {error && <p className="mt-1 text-[13px] text-danger">{error}</p>}
    </div>
  );
}

const FIELD = "h-9 w-full bg-white text-base sm:text-[14px]";

/** A flag that toggles like a tag; writes "true" into a hidden input. */
function Toggle({ name, label, defaultOn, tone }: { name: string; label: string; defaultOn: boolean; tone: "ok" | "legal" }) {
  const { markDirty } = useEditors();
  const [on, setOn] = useState(defaultOn);
  return (
    <>
      {on && <input type="hidden" name={name} value="true" />}
      <button
        type="button"
        aria-pressed={on}
        onClick={() => { setOn((v) => !v); markDirty(); }}
        className={cx("pf-press inline-flex h-8 items-center rounded-full border px-3 text-[13px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
          !on && "border-line bg-white text-[#46413C]",
          on && tone === "ok" && "border-[#BFD9CB] bg-[#EBF4EF] text-[#2F6B4F]",
          on && tone === "legal" && "border-[#EED7AE] bg-[#FCF3E3] text-[#9A5B13]")}
      >{label}</button>
    </>
  );
}

function ContactEditor({ personId, row }: { personId: string; row: ContactRow | null }) {
  const { markDirty } = useEditors();
  return (
    <InlineEditor title={row ? `Editing ${row.name}` : "New contact"} action={saveProfileRow} saveLabel={row ? "Save contact" : "Add contact"}
      hidden={{ personId, section: "contacts", ...(row ? { id: row.id } : {}) }}>
      {(err) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Name" name="name" error={err?.name} required><Input id="pf-name" name="name" defaultValue={row?.name ?? ""} className={FIELD} /></F>
          <F label="Role / relationship" name="relationship" error={err?.relationship} required><Input id="pf-relationship" name="relationship" defaultValue={row?.relationship ?? ""} placeholder="Mother, sister, guardian…" className={FIELD} /></F>
          <F label="Phone" name="phone" error={err?.phone}><Input id="pf-phone" name="phone" type="tel" inputMode="tel" defaultValue={fmtPhone(row?.phone ?? null) ?? ""} className={cx(FIELD, NUM)} /></F>
          <F label="Email" name="email" error={err?.email}><Input id="pf-email" name="email" type="email" defaultValue={row?.email ?? ""} className={FIELD} /></F>
          <F label="Contact note" name="notes" error={err?.notes} wide><Input id="pf-notes" name="notes" defaultValue={row?.notes ?? ""} className={FIELD} /></F>
          <F label="Reads in" name="preferredLanguage">
            <Select id="pf-preferredLanguage" name="preferredLanguage" defaultValue={row?.preferredLanguage ?? "en"} onChange={markDirty} className={FIELD}>
              {DICTATION_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.englishName}</option>)}
            </Select>
          </F>
          <div className="min-w-0 sm:col-span-2">
            <div className="mb-1 text-[13px] font-medium text-[#46413C]">Flags</div>
            <div className="flex flex-wrap gap-2">
              <Toggle name="isPrimary" label="Primary" defaultOn={row?.isPrimary ?? false} tone="ok" />
              <Toggle name="isLegalRepresentative" label="Legal rep" defaultOn={row?.isLegalRepresentative ?? false} tone="legal" />
            </div>
          </div>
        </div>
      )}
    </InlineEditor>
  );
}

function CaseManagerEditor({ personId, cm }: { personId: string; cm: ProfileProps["caseManager"] }) {
  return (
    <InlineEditor title={cm.name ? `Editing ${cm.name}` : "County case manager"} action={saveCaseManager} saveLabel="Save case manager" footerNote="Also updates Overview" hidden={{ personId }}>
      {(err) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Name" name="caseManagerName" error={err?.caseManagerName} required wide><Input id="pf-caseManagerName" name="caseManagerName" defaultValue={cm.name ?? ""} className={FIELD} /></F>
          <F label="Phone" name="caseManagerPhone" error={err?.caseManagerPhone}><Input id="pf-caseManagerPhone" name="caseManagerPhone" type="tel" inputMode="tel" defaultValue={fmtPhone(cm.phone) ?? ""} className={cx(FIELD, NUM)} /></F>
          <F label="Email" name="caseManagerEmail" error={err?.caseManagerEmail}><Input id="pf-caseManagerEmail" name="caseManagerEmail" type="email" defaultValue={cm.email ?? ""} className={FIELD} /></F>
        </div>
      )}
    </InlineEditor>
  );
}

function DiagnosisEditor({ personId, row }: { personId: string; row: DiagnosisRow | null }) {
  const { markDirty } = useEditors();
  return (
    <InlineEditor title={row ? `Editing ${row.icdCode}` : "New diagnosis"} action={saveProfileRow} saveLabel={row ? "Save diagnosis" : "Add diagnosis"}
      hidden={{ personId, section: "diagnoses", ...(row ? { id: row.id } : {}) }}>
      {(err) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="ICD-10 code" name="icdCode" error={err?.icdCode} required><Input id="pf-icdCode" name="icdCode" defaultValue={row?.icdCode ?? ""} placeholder="F84.0" className={cx(FIELD, IDENT)} /></F>
          <F label="Onset" name="diagnosedOn" error={err?.diagnosedOn}><DateInput id="pf-diagnosedOn" name="diagnosedOn" defaultValue={row?.diagnosedOn ?? ""} onChange={markDirty} className="w-full" /></F>
          <F label="Description" name="description" error={err?.description} required wide><Input id="pf-description" name="description" defaultValue={row?.description ?? ""} className={FIELD} /></F>
          <div className="sm:col-span-2"><Toggle name="isPrimary" label="Primary diagnosis" defaultOn={row?.isPrimary ?? false} tone="ok" /></div>
        </div>
      )}
    </InlineEditor>
  );
}

function LocationEditor({ personId, row }: { personId: string; row: LocationRow | null }) {
  const { markDirty } = useEditors();
  return (
    <InlineEditor title={row ? `Editing ${row.label || LOC_LABEL[row.type] || "location"}` : "New care location"} action={saveProfileRow} saveLabel={row ? "Save location" : "Add location"}
      hidden={{ personId, section: "locations", ...(row ? { id: row.id } : {}) }}>
      {(err) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Location type" name="type" error={err?.type} required>
            <Select id="pf-type" name="type" defaultValue={row?.type ?? "home"} onChange={markDirty} className={FIELD}>
              {LOC_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          </F>
          <F label="Place of service" name="posCode" error={err?.posCode} required><Input id="pf-posCode" name="posCode" inputMode="numeric" defaultValue={row?.posCode ?? "12"} className={cx(FIELD, IDENT)} /></F>
          <F label="Name" name="label" error={err?.label} wide><Input id="pf-label" name="label" defaultValue={row?.label ?? ""} placeholder="Grandma’s house" className={FIELD} /></F>
          <F label="Street address" name="address1" error={err?.address1}><Input id="pf-address1" name="address1" defaultValue={row?.address1 ?? ""} className={FIELD} /></F>
          <F label="Apt, suite" name="address2" error={err?.address2}><Input id="pf-address2" name="address2" defaultValue={row?.address2 ?? ""} className={FIELD} /></F>
          <F label="City" name="city" error={err?.city}><Input id="pf-city" name="city" defaultValue={row?.city ?? ""} className={FIELD} /></F>
          <div className="grid grid-cols-2 gap-3">
            <F label="State" name="state" error={err?.state}><Input id="pf-state" name="state" defaultValue={row?.state ?? "MN"} maxLength={2} className={FIELD} /></F>
            <F label="ZIP" name="zip" error={err?.zip}><Input id="pf-zip" name="zip" inputMode="numeric" defaultValue={row?.zip ?? ""} className={cx(FIELD, NUM)} /></F>
          </div>
          <div className="sm:col-span-2"><Toggle name="isDefault" label="Default location" defaultOn={row?.isDefault ?? false} tone="ok" /></div>
        </div>
      )}
    </InlineEditor>
  );
}

function FundingEditor({ personId, row }: { personId: string; row: FundingRow | null }) {
  const { markDirty } = useEditors();
  return (
    <InlineEditor title={row ? `Editing ${row.payer}` : "New funding source"} action={saveProfileRow} saveLabel={row ? "Save" : "Add"}
      hidden={{ personId, section: "funding", ...(row ? { id: row.id } : {}) }}>
      {(err) => (
        <div className="grid gap-3">
          <F label="Payer" name="payer" error={err?.payer} required><Input id="pf-payer" name="payer" defaultValue={row?.payer ?? ""} placeholder="Minnesota Health Care Programs" className={FIELD} /></F>
          <div className="grid grid-cols-2 gap-3">
            <F label="Program" name="waiver" error={err?.waiver}>
              <Select id="pf-waiver" name="waiver" defaultValue={row?.waiver ?? ""} onChange={markDirty} className={FIELD}>
                <option value="">No waiver</option>
                {WAIVERS.map((w) => <option key={w} value={w}>{w} Waiver</option>)}
              </Select>
            </F>
            <F label="Priority" name="priority" error={err?.priority}>
              <Select id="pf-priority" name="priority" defaultValue={row?.priority ?? "primary"} onChange={markDirty} className={FIELD}>
                {Object.entries(PRIORITY).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </F>
          </div>
          <F label="Member ID" name="memberId" error={err?.memberId}><Input id="pf-memberId" name="memberId" defaultValue={row?.memberId ?? ""} className={cx(FIELD, IDENT)} /></F>
          <div className="grid grid-cols-2 gap-3">
            <F label="Effective" name="startDate" error={err?.startDate} required><DateInput id="pf-startDate" name="startDate" defaultValue={row?.startDate ?? ""} onChange={markDirty} className="w-full" /></F>
            <F label="Through" name="endDate" error={err?.endDate}><DateInput id="pf-endDate" name="endDate" defaultValue={row?.endDate ?? ""} onChange={markDirty} className="w-full" /></F>
          </div>
          <F label="Note" name="notes" error={err?.notes}><Textarea id="pf-notes-f" name="notes" rows={2} defaultValue={row?.notes ?? ""} className="min-h-16 bg-white text-base sm:text-[14px]" /></F>
        </div>
      )}
    </InlineEditor>
  );
}

function Row({ label, name, children, error }: { label: string; name: string; children: ReactNode; error?: string }) {
  return (
    <div className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-x-3">
      <label htmlFor={`pf-${name}`} className="text-[13.5px] text-[#68625A]">{label}</label>
      {children}
      {error && <p className="col-start-2 mt-1 text-[13px] text-danger">{error}</p>}
    </div>
  );
}

function DemographicsEditor({ personId, d }: { personId: string; d: ProfileProps["demographics"] }) {
  const { markDirty } = useEditors();
  return (
    <InlineEditor action={saveDemographics} saveLabel="Save" footerNote="Updates header" hidden={{ personId }}>
      {(err) => (
        <div className="grid gap-2.5">
          <Row label="First name" name="firstName" error={err?.firstName}><Input id="pf-firstName" name="firstName" defaultValue={d.firstName} className={FIELD} /></Row>
          <Row label="Last name" name="lastName" error={err?.lastName}><Input id="pf-lastName" name="lastName" defaultValue={d.lastName} className={FIELD} /></Row>
          <Row label="DOB" name="dob" error={err?.dob}><DateInput id="pf-dob" name="dob" required defaultValue={d.dob} onChange={markDirty} className="w-full" /></Row>
          <Row label="Sex at birth" name="sexAtBirth" error={err?.sexAtBirth}>
            <Select id="pf-sexAtBirth" name="sexAtBirth" defaultValue={d.sexKey ?? ""} onChange={markDirty} className={FIELD}>
              <option value="">Not recorded</option>
              {SEXES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          </Row>
          <Row label="Phone" name="phone" error={err?.phone}><Input id="pf-phone-d" name="phone" type="tel" inputMode="tel" defaultValue={fmtPhone(d.phone) ?? ""} className={cx(FIELD, NUM)} /></Row>
          <Row label="PMI" name="pmi" error={err?.pmi}><Input id="pf-pmi" name="pmi" inputMode="numeric" maxLength={8} defaultValue={d.pmi} className={cx(FIELD, IDENT)} /></Row>
          <Row label="Admitted" name="serviceStartDate" error={err?.serviceStartDate}><DateInput id="pf-serviceStartDate" name="serviceStartDate" defaultValue={d.admitted ?? ""} onChange={markDirty} className="w-full" /></Row>
        </div>
      )}
    </InlineEditor>
  );
}

/** Small helper so pages can build chips without importing Badge everywhere. */
export function Chip({ tone, children }: { tone: "ok" | "warn" | "danger" | "neutral" | "accent"; children: ReactNode }) {
  return <Badge tone={tone}>{children}</Badge>;
}
