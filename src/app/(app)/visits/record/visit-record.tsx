import Link from "next/link";
import { ExternalLink, FileDown, FileWarning, Lock, X } from "lucide-react";
import { Notice } from "@/components/kit";
import { getVisitRecord } from "@/db/queries";
import { requireUser } from "@/lib/auth";
import { aiConfigured } from "@/lib/ai/extract-agreement";
import { fmtDate, fmtDateTime, fullName } from "@/lib/format";
import { minutesBetween } from "@/lib/units";
import { activitiesFor, skillsFor } from "@/lib/templates";
import { codeWithModifiers, deliveryFor, evvElements, parseIncident, parseOutcomeEntry, placeLabel, ratioFor, serviceShort } from "@/lib/note-fields";
import { RecordForm, ReviewLine } from "./record-form";
import { CloseSheetButton } from "./close-button";
import { Addenda } from "./addenda";
import { PhoneRecords } from "./phone-records";
import { getDb } from "@/db";
import { baselinesFor, fingerprints } from "@/lib/audit-protection";
import { loadIncidentForVisit } from "@/db/incidents";
import { canLogNotices, openCount, pillText } from "@/lib/incidents";
import { nowMs } from "@/lib/format";
import { StatutoryMargin, type MarginIncident } from "./statutory-margin";

const time = new Intl.DateTimeFormat("en-US", { timeStyle: "short", timeZone: "America/Chicago" });
const day = new Intl.DateTimeFormat("en-US", { month: "2-digit", day: "2-digit", year: "numeric", timeZone: "America/Chicago" });
const chicagoDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" });
const MONO = "tabular-nums";
// Identifiers (PMI, Auth ID, HCPCS code, CARC/RARC) keep IBM Plex Mono; figures and dates read in Geist tabular.
const IDENT = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";

/** The six EVV elements as the rail names them. */
const evvLabel = (k: string, idType: string) => (k === "Client" ? "Client PMI" : k === "Staff" ? `Staff ${idType.toUpperCase()}` : k);

function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 px-4 py-3">
      <div className="text-[12.5px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{label}</div>
      <div className="mt-1 text-[14px] leading-5 text-text">{children}</div>
    </div>
  );
}

/** Server-rendered body of the service record. Used inside the slide-over and on /visits/[id]. */
export async function VisitRecord({ id, inSheet }: { id: string; inSheet?: boolean }) {
  const user = await requireUser();
  const r = await getVisitRecord(id);
  if (!r) return <div className="p-6 text-muted-foreground">Note not found.</div>;
  if (!user.abilities.includes("edit_visits") && r.visit.staffId !== user.staffId) return <div className="p-6 text-muted-foreground">This visit belongs to another caregiver.</div>;
  const { visit: v, person, staff: s, agreement, edits } = r;
  const minutes = v.clockOutAt ? minutesBetween(v.clockInAt, v.clockOutAt) : null;
  const serviceTypeId = r.program?.serviceTypeId ?? null;
  const office = user.abilities.includes("edit_visits");
  const billingLocked = Boolean(v.lockedAt);
  // Sign & lock (Dec 9, 2026): a signed record is read-only until the office returns it.
  const signedLocked = !billingLocked && Boolean(v.staffSignedAt) && !v.returnedAt;
  const locked = v.status === "void" || billingLocked || signedLocked;
  const medDate = chicagoDay.format(v.clockInAt);
  const evv = evvElements(v);
  const evvValues: Record<string, string> = {
    Service: v.serviceCode,
    Client: v.pmi,
    Date: day.format(v.clockInAt),
    Location: v.clockInLat != null ? `POS ${v.placeOfService} GPS` : "Missing",
    Staff: `${v.renderingIdType.toUpperCase()} ${v.renderingId}`,
    Times: v.clockOutAt ? `${time.format(v.clockInAt)}–${time.format(v.clockOutAt)}` : "Open",
  };
  const postSignEdits = v.staffSignedAt ? edits.filter((e) => e.edit.editedAt > v.staffSignedAt!).length : 0;
  const incident = parseIncident(v.incidentNote);
  const supportOptions = [...new Set([...skillsFor(serviceTypeId), ...activitiesFor(person.firstName, person.activityLibrary), ...v.skills, ...v.activities])];
  const meds = r.meds.flatMap((m) => m.times.map((t) => {
    const a = r.admins.find((x) => x.medicationId === m.id && x.scheduledTime === t);
    return { id: m.id, name: m.name, dose: m.dose, route: m.route, time: t, status: a?.status ?? "", note: a?.note ?? "" };
  })).sort((a, b) => a.time.localeCompare(b.time) || a.name.localeCompare(b.name));
  const supervisor = v.manualEntry
    ? (v.manualEvidenceAt ? `Countersigned ${fmtDateTime(v.manualEvidenceAt)}. Required because this visit was entered manually.` : "Required: this visit was entered manually and has not been countersigned yet.")
    : "Not required. Real-time EVV captured this visit.";

  // Audit Protection: hashed fingerprints of the caregiver's recent notes, never their text.
  const baselines = locked ? [] : fingerprints(await baselinesFor(await getDb(), v));

  // Statutory requirements margin: shown to the office only, and only once the note reports an incident.
  const inc = office ? await loadIncidentForVisit(await getDb(), v.id) : null;
  const margin: MarginIncident | null = inc && {
    id: inc.report.id,
    code: inc.report.incidentCode,
    category: inc.report.category,
    occurredAt: inc.report.occurredAt.toISOString(),
    notices: inc.notices.map((n) => ({ id: n.id, title: n.title, channelHint: n.channelHint, dueAt: n.dueAt?.toISOString() ?? null, loggedAt: n.loggedAt?.toISOString() ?? null, loggedBy: n.loggedByName, method: n.method, referenceCode: n.referenceCode })),
    followUps: inc.followUps.map((f) => ({ id: f.id, body: f.body, at: f.at.toISOString(), by: f.by })),
  };
  const openNotices = margin ? openCount(margin.notices) : 0;

  return (
    <div className="flex min-h-full flex-col bg-white">
      <div className="sm-header sticky top-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line-soft bg-white/95 px-5 py-3 backdrop-blur">
        <div className="min-w-[12rem] flex-1">
          <div className="text-[12.5px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">Service record</div>
          <div className="truncate text-[17px] font-semibold text-text-strong">{fullName(person)}, {serviceShort(v.serviceCode, v.modifiers)}</div>
        </div>
        <span className="hidden text-[13px] text-muted-foreground sm:inline">{v.status === "void" ? "Voided" : v.returnedAt ? "Returned" : v.staffSignedAt ? "Staff signed" : v.shiftNote ? "Draft" : "No note yet"}{v.manualEntry ? ", manual entry" : ""}</span>
        {margin && (
          <span role="status" className={`sm-num order-last inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] font-medium sm:order-none ${openNotices ? "bg-primary-soft text-clay-text" : "bg-ok-soft text-ok"}`}>
            <span aria-hidden className={`size-1.5 rounded-full ${openNotices ? "bg-[var(--accent-clay)]" : "bg-ok"}`} />{pillText(openNotices)}
          </span>
        )}
        <a href={`/visits/${v.id}/note.pdf`} target="_blank" rel="noreferrer" className="flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] text-text hover:bg-hover"><FileDown className="size-3.5" /> PDF</a>
        {margin && <a href={`/visits/${v.id}/incident.pdf`} target="_blank" rel="noreferrer" className="flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] text-text hover:bg-hover"><FileWarning className="size-3.5" /> Download incident PDF</a>}
        {inSheet && <Link href={`/visits/${v.id}`} className="flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] text-text hover:bg-hover"><ExternalLink className="size-3.5" /> Full page</Link>}
        {inSheet && <CloseSheetButton><X className="size-4" /></CloseSheetButton>}
      </div>

      <div className={margin ? "grid flex-1 lg:grid-cols-[minmax(0,1fr)_330px]" : "contents"}>
      <div className="grid min-w-0 content-start gap-6 px-5 py-5">
        {/* Locked MMIS and EVV summary: everything a claim is built from, read-only here. */}
        <section className="overflow-hidden rounded-xl bg-[#F6F6F7]">
          <div className="flex items-center gap-2 px-4 pt-3 text-[12.5px] font-semibold uppercase tracking-[0.1em] text-text-strong"><Lock className="size-3.5" /> MMIS and EVV summary</div>
          <div className="grid divide-line-soft sm:grid-cols-2 sm:divide-x xl:grid-cols-4">
            <Cell label="Recipient">
              <div className="font-semibold text-text-strong">{fullName(person)}</div>
              <div>PMI <span className={IDENT}>{v.pmi}</span></div>
              <div>DOB <span className={MONO}>{fmtDate(person.dob)}</span></div>
              <div>Waiver {person.waiverProgram}</div>
            </Cell>
            <Cell label="Authorized service">
              <div className="font-semibold text-text-strong">{serviceShort(v.serviceCode, v.modifiers)}</div>
              <div><span className={IDENT}>{codeWithModifiers(v.serviceCode, v.modifiers)}</span>, {ratioFor(v.modifiers)}</div>
              <div>SA <span className={IDENT}>{agreement.agreementNumber}</span></div>
              <div><span className={MONO}>{fmtDate(agreement.startDate)}</span> to <span className={MONO}>{fmtDate(agreement.endDate)}</span></div>
            </Cell>
            <Cell label="Date, time and units">
              <div className="font-semibold text-text-strong"><span className={MONO}>{day.format(v.clockInAt)}</span></div>
              <div className={MONO}>{time.format(v.clockInAt)} to {v.clockOutAt ? time.format(v.clockOutAt) : "in progress"}</div>
              <div>{minutes != null ? <><span className={MONO}>{(minutes / 60).toFixed(2)}</span> h, <span className={MONO}>{v.units}</span> units (15 min)</> : "Units count at clock-out"}</div>
              <div>{deliveryFor(v.modifiers)}</div>
            </Cell>
            <Cell label="Setting and EVV">
              <div className="font-semibold text-text-strong">{placeLabel(v.placeOfService)}</div>
              <div>POS <span className={MONO}>{v.placeOfService}</span></div>
              <div className={evv.verified === 6 ? "text-ok" : "text-warn"}>EVV {evv.verified} of 6 verified</div>
              <div>{s.firstName} {s.lastName}, <span className={MONO}>{v.renderingIdType.toUpperCase()} {v.renderingId}</span></div>
            </Cell>
          </div>
        </section>

        {billingLocked && <Notice tone="warn"><span className="text-[13.5px]"><span className="font-medium text-text-strong">Approved for billing {fmtDateTime(v.lockedAt)}.</span> This note can no longer be changed. Anything to add or correct goes in an addendum below.</span></Notice>}

        <RecordForm
          visitId={v.id}
          personId={person.id}
          personFirst={person.preferredName || person.firstName}
          medDate={medDate}
          locked={locked}
          lockedLabel={billingLocked ? null : v.status === "void" ? "Voided. Read only." : `Signed and locked ${fmtDateTime(v.staffSignedAt)}. Add an addendum below, or ask the office to return the note to change it.`}
          aiReady={aiConfigured() && (office || v.staffId === user.staffId)}
          completed={v.status === "completed"}
          manual={v.manualEntry}
          supportOptions={supportOptions}
          skillsOptions={skillsFor(serviceTypeId)}
          defaults={{ interactionLevel: v.interactionLevel ?? "", skills: v.skills, activities: v.activities, shiftNote: v.shiftNote ?? "", staffSigned: Boolean(v.staffSignedAt) }}
          tasks={v.tasks}
          outcomes={r.activeGoals.map((g) => {
            const entry = r.entries.find((x) => x.goalId === g.id);
            const parsed = parseOutcomeEntry(entry?.body);
            return {
              id: g.id, title: g.title, outcome: g.outcome, method: g.supports,
              status: parsed.status, response: parsed.text,
              questions: r.questions.filter((x) => x.goal.id === g.id).map(({ q }) => ({ id: q.id, prompt: q.prompt, response: r.responses.find((x) => x.questionId === q.id)?.response ?? "", note: r.responses.find((x) => x.questionId === q.id)?.note ?? "" })),
            };
          })}
          meds={meds}
          incident0={{ kind: incident.kind, ...incident.report }}
          incidentCode={margin?.code}
          footer={{
            entry: fmtDateTime(v.noteSavedAt ?? v.staffSignedAt ?? new Date()),
            staff: `${s.firstName} ${s.lastName}`,
            staffTitle: s.title,
            renderingId: `${v.renderingIdType.toUpperCase()} ${v.renderingId}`,
            clientSigned: v.clientSignedAt ? fmtDateTime(v.clientSignedAt) : null,
            clientSignedAt: v.clientSignedAt ? v.clientSignedAt.toISOString() : null,
            clientSignMethod: v.clientSignMethod,
            clientName: person.preferredName || person.firstName,
            unsignedReason: v.clientUnsignedReason,
            supervisor,
          }}
          baselines={baselines}
          visitDay={new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" }).format(v.clockInAt)}
          evv={{ items: evv.items.map((i) => ({ ...i, k: evvLabel(i.k, v.renderingIdType), v: i.ok ? evvValues[i.k] : "Missing" })), verified: evv.verified, postSignEdits }}
        />

        <ReviewLine visitId={v.id} approvedAt={v.approvedAt ? fmtDateTime(v.approvedAt) : null} returnedAt={v.returnedAt ? fmtDateTime(v.returnedAt) : null} returnedBy={r.returnedByName} returnReason={v.returnReason} canApprove={office && !billingLocked} hasNote={Boolean(v.shiftNote)} />

        <PhoneRecords visitId={v.id} office={office} />

        <Addenda visitId={v.id} canAdd={v.status !== "void" && (office || v.staffId === user.staffId)} items={r.addenda.map((a) => ({ id: a.id, body: a.body, author: a.name, at: fmtDateTime(a.createdAt) }))} />

        {(v.manualEntry || edits.length > 0) && (
          <section className="text-[13.5px] text-muted-foreground">
            {v.manualEntry && <div>Manual entry: {v.manualEntryReason}</div>}
            {edits.length > 0 && <div>{edits.length} edit{edits.length === 1 ? "" : "s"} on file, {postSignEdits} after signing.</div>}
          </section>
        )}
      </div>
      {margin && (
        <StatutoryMargin
          key={margin.notices.map((n) => n.loggedAt ?? "-").join("|") + margin.followUps.length}
          incident={margin}
          now={nowMs()}
          reporter={user.staffName ?? user.email}
          canLog={canLogNotices(user.abilities)}
        />
      )}
      </div>
    </div>
  );
}
