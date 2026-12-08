import Link from "next/link";
import { notFound } from "next/navigation";

import { Icon } from "@/components/icons";
import { FileText, LayoutGrid, NotebookPen, Pill, Target, UserRound } from "lucide-react";
import { FileText as KeylineFileText, Mail, Phone, Plus, SquarePen, Users } from "@keyline-icons/react";
import { Badge, Card, Crumb, CrumbSep, Empty, LinkButton, Table, TabHeader, Td, Th, Thead, Tr, cx, Notice } from "@/components/kit";
import { InspectorAction, InspectorRail, InspectorRow, InspectorSection, StatusPill, StickyDetailHeader } from "@/components/directory/directory-ui";
import { MarginSection, UnitBar } from "@/components/chart";
import { ClientProfile, type Entity, type Field, type Section } from "./client-profile";
import { ClientPhoto } from "./client-photo";
import { ProfileHistory } from "./profile-history";
import { getClientProfile, listProfileHistory } from "@/db/profile-queries";
import { ActivityLibrary } from "./activity-library";
import { DEFAULT_ACTIVITIES } from "@/lib/templates";
import { getOrganization } from "@/db/queries";
import { canViewPerson, getPerson, listAgreementsForPerson, listAssignmentsForPerson, listClientDocuments, listDocumentTypes, listGoalsWithStats, listMedAdmins, listMedications, listStaff, countNotes } from "@/db/queries";
import { LifePlan } from "./life-plan";
import { VisitsTable } from "../../visits/visits-table";
import { buildVisitTable } from "@/lib/visit-table";
import { StatusControl } from "./status-control";
import { MedicationSupportToggle } from "./med-toggle";
import { Medical } from "./medical";
import { can, requireUser } from "@/lib/auth";
import { buildDocumentChecklist, checklistSummary, typeIdOf } from "@/lib/client-documents";
import { fmtDate, fmtHistoryAt, fmtLongDate, fmtMoney, fullName, isoDay } from "@/lib/format";
import { labelForCode } from "@/lib/hcpcs";
import { AgreementArchiveButton, AgreementStatusButton } from "./agreement-status";
import { ClientCodePanel } from "./client-code";
import { CODE_ROTATION_DAYS } from "@/lib/client-code";
import { DocumentsTab } from "./documents-tab";
import { CareTeamManager } from "./care-team-manager";
import { ArchiveDiagnosisButton, ArchivedDiagnoses } from "./diagnosis-archive";
import { AuthorizationOpener, AuthorizationsPanel, type AuthorizationItem } from "./authorizations-panel";
import { aiConfigured } from "@/lib/ai/extract-agreement";
import { VisitSheet } from "../../visits/record/visit-sheet";

const SEX: Record<string, string> = { female: "Female", male: "Male", nonbinary: "Non-binary", other: "Other", undisclosed: "Undisclosed" };

const statusTone = { active: "ok", intake: "accent", discharged: "neutral" } as const;

/** The shape the authorization window reads, from an agreement row and its units used. */
function authItem(a: { id: string; agreementNumber: string; serviceCode: string; modifiers: string[]; authorizedUnits: number; unitRate: string; startDate: string; endDate: string; authorizingCounty: string; status: string; documentPath: string | null; documentName: string | null }, unitsUsed: number): AuthorizationItem {
  return { id: a.id, agreementNumber: a.agreementNumber, serviceCode: a.serviceCode, modifiers: a.modifiers, authorizedUnits: a.authorizedUnits, unitsUsed, unitRate: a.unitRate, startDate: a.startDate, endDate: a.endDate, authorizingCounty: a.authorizingCounty, status: a.status, documentPath: a.documentPath, documentName: a.documentName };
}

function daysAgo(n: number) { const d = new Date(); d.setDate(d.getDate() - n); return d; }


function Ring({ used, total, size = 40 }: { used: number; total: number; size?: number }) {
  const p = total > 0 ? Math.min(100, Math.max(0, Math.round((used / total) * 100))) : 0;
  const r = (size - 5) / 2, c = 2 * Math.PI * r;
  const color = p >= 90 ? "var(--danger)" : p >= 75 ? "var(--warn)" : "var(--primary)";
  return <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0" aria-label={`${p}% used`}><circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--gray-200)" strokeWidth="4" /><circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth="4" strokeDasharray={`${(p / 100) * c} ${c}`} strokeLinecap="round" transform={`rotate(-90 ${size / 2} ${size / 2})`} /></svg>;
}


export async function generateMetadata({ params }: PageProps<"/clients/[id]">) {
  const { id } = await params;
  const person = await getPerson(id);
  return { title: person ? `${fullName(person)} · Clients` : "Client" };
}

export default async function ClientPage({ params, searchParams }: PageProps<"/clients/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const rawTab = typeof sp.tab === "string" ? sp.tab : "overview";
  const openVisit = typeof sp.visit === "string" ? sp.visit : null;
  const newCode = typeof sp.code === "string" ? sp.code : null;
  const person = await getPerson(id);
  if (!person || !(await canViewPerson(user, id))) notFound();
  const manage = can(user, "manage_people");
  // Caregivers do not get the Sessions tab: a past note is exactly what could be pasted into a new one (user, Oct 8, 2026).
  const seesNotes = can(user, "edit_visits");
  const tab = rawTab === "notes" && !seesNotes ? "overview" : rawTab;
  const aiReady = aiConfigured();
  // The MAR shows one week at a time (Sept 22, 2026, user's pick "D"): `?week=` is the Monday. Month
  // totals are for the month that Monday falls in.
  const todayIso = isoDay(0);
  const mondayOf = (iso: string) => { const d = new Date(`${iso}T12:00:00Z`); const back = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - back); return d.toISOString().slice(0, 10); };
  const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const week = mondayOf(typeof sp.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.week) ? sp.week : todayIso);
  const weekEnd = addDays(week, 6);
  const month = week.slice(0, 7);
  // How far back the Programming tab counts answers; a quick picker in its margin sets it (2026-09-19).
  const goalDays = [30, 60, 90, 180, 365].includes(Number(sp.days)) ? Number(sp.days) : 90;
  const goalFrom = daysAgo(goalDays);
  const [my0, mm0] = month.split("-").map(Number);
  const monthEnd = `${month}-${String(new Date(Date.UTC(my0, mm0, 0)).getUTCDate()).padStart(2, "0")}`;
  const vt = tab === "notes" && seesNotes ? await buildVisitTable({ sp, personId: id, defaultParam: `from=${isoDay(-90)}&to=${isoDay(0)}` }) : null;
  const [agreements, documents, team, goals, meds, admins, docTypes, staffList] = await Promise.all([
    listAgreementsForPerson(id),
    listClientDocuments(id),
    listAssignmentsForPerson(id),
    listGoalsWithStats(id, goalFrom, new Date()),
    listMedications(id),
    listMedAdmins(id, `${month}-01` < week ? `${month}-01` : week, monthEnd > weekEnd ? monthEnd : weekEnd),
    listDocumentTypes(),
    manage && user.abilities.includes("view_team") ? listStaff(true) : Promise.resolve([]),
  ]);
  const liveDocuments = documents.map((d) => d.doc).filter((d) => !d.archivedAt);
  const checklist = buildDocumentChecklist(liveDocuments, docTypes);
  const requiredTypeIds = new Set(checklist.map((i) => i.type.id));
  const noteCount = await countNotes(id);
  const profile = await getClientProfile(id);
  const org = await getOrganization();
  // The query string busts the browser cache when the photo is replaced.
  const photoSrc = person.photoPath ? `/clients/${id}/photo?v=${person.photoUpdatedAt?.getTime() ?? 0}` : null;
  const history = tab === "profile" ? await listProfileHistory(id, 500) : [];
  const [my, mm] = month.split("-").map(Number);
  const monthLabel = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(my, mm - 1, 1)));
  const fmtShort = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
  const weekLabel = `Week of ${fmtShort(week)} – ${week.slice(0, 7) === weekEnd.slice(0, 7) ? weekEnd.slice(8).replace(/^0/, "") : fmtShort(weekEnd)}, ${weekEnd.slice(0, 4)}`;
  const address = [person.address1, person.address2, person.city && `${person.city}, ${person.state} ${person.zip ?? ""}`.trim()].filter(Boolean).join(", ");
  const liveAgreements = agreements.filter((a) => !a.agreement.archivedAt);
  const archived = agreements.filter((a) => a.agreement.archivedAt);
  const active = liveAgreements.filter((a) => a.agreement.status === "active");
  const activeTeam = team.filter((t) => t.assignment.active);


  // Everything the Profile tab is a checklist of, built once so the tab badge and the section list
  // agree about what is still missing.
  const posLabel: Record<string, string> = { home: "Home", community: "Community", day_program: "Day program", residential: "Residential site", school: "School", telehealth: "Telehealth", other: "Other" };
  const hhmm = (t: string) => { const [h, m] = t.split(":").map(Number); const ap = h >= 12 ? "PM" : "AM"; return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${ap}`; };
  // Archived diagnoses leave the list and the count; they fold beneath it with Restore (Sept 29, 2026).
  const liveDx = profile.diagnoses.filter((d) => !d.archivedAt);
  const archivedDx = profile.diagnoses.filter((d) => d.archivedAt);
  const profileSections: Section[] = [
    { key: "contacts", label: "Emergency contacts", count: profile.contacts.length, done: profile.contacts.length > 0, editable: "contacts", addLabel: "Add contact" },
    { key: "careteam", label: "Care team", count: activeTeam.length, done: activeTeam.length > 0 && activeTeam.every((t) => t.assignment.orientedOn), alert: activeTeam.some((t) => !t.assignment.orientedOn) },
    { key: "diagnoses", label: "Medical information", count: liveDx.length, done: liveDx.length > 0, editable: "diagnoses", addLabel: "Add diagnosis" },
    { key: "casemanager", label: "Referring Agency", count: person.caseManagerName ? 1 : 0, done: Boolean(person.caseManagerName) },
    { key: "funding", label: "Funding sources", count: profile.funding.length, done: profile.funding.length > 0, editable: "funding", addLabel: "Add funding source" },
    { key: "locations", label: "Care locations", count: profile.locations.length, done: profile.locations.length > 0, editable: "locations", addLabel: "Add care location" },
    { key: "authorizations", label: "Authorizations", count: active.length, done: active.length > 0, alert: person.status === "active" && active.length === 0 },
    { key: "availability", label: "Availability", count: profile.availability.length, done: profile.availability.length > 0, editable: "availability", addLabel: "Add availability" },
    { key: "history", label: "Profile history", count: 0, done: false },
  ];
  const profileOutstanding = profileSections.filter((s) => !s.done && s.key !== "history").length;

  const callName = person.preferredName || person.firstName;
  const tabs = [
    { key: "overview", label: "Overview", icon: <LayoutGrid className="size-[18px]" /> },
    { key: "lifeplan", label: "Programming", icon: <Target className="size-[18px]" />, count: goals.filter((g) => g.goal.status === "active").length },
    ...(seesNotes ? [{ key: "notes", label: "Sessions", icon: <NotebookPen className="size-[18px]" />, count: noteCount }] : []),
    { key: "files", label: "Documents", icon: <FileText className="size-[18px]" />, count: liveDocuments.length },
    { key: "medical", label: "Medication", icon: <Pill className="size-[18px]" />, count: person.medicationSupport ? meds.filter((m) => m.active).length || undefined : undefined },
    { key: "profile", label: "Profile", icon: <UserRound className="size-[18px]" />, count: profileOutstanding || undefined },
  ];

  const candidates = staffList
    .filter((s) => !activeTeam.some((t) => t.staff.id === s.id))
    .map((s) => ({ id: s.id, name: `${s.firstName} ${s.lastName}` }));
  const teamMembers = activeTeam.map((t) => ({
    assignmentId: t.assignment.id,
    staffId: t.staff.id,
    name: `${t.staff.firstName} ${t.staff.lastName}`,
    title: t.staff.title,
    orientedOn: t.assignment.orientedOn,
  }));
  const primaryContact = profile.contacts.find((c) => c.isPrimary) ?? profile.contacts[0] ?? null;
  const primaryFunding = profile.funding.find((f) => f.priority === "primary") ?? profile.funding[0] ?? null;
  const missingCode = person.status === "active" && !person.signatureCodeHash;
  const missingAuth = person.status === "active" && active.length === 0;

  return (
    <div className="ux-scope ux-canvas">
      {openVisit && <VisitSheet id={openVisit} />}
      {newCode && (newCode === "texted" ? (
        <Notice tone="ok">Signing code texted to {person.firstName}. Staff never see it.</Notice>
      ) : (
        <Notice tone="warn"><span className="font-medium text-text-strong">Signing code {newCode}</span><span className="text-muted-foreground"> · read it to {person.firstName} now, it is not shown again. {person.phone ? "Texting is off, so codes cannot be sent yet." : "Add a mobile number and future codes can be texted instead."}</span></Notice>
      ))}
      <StickyDetailHeader
        crumbs={<><Crumb href="/clients">Clients</Crumb><CrumbSep /><Crumb>{fullName(person)}</Crumb></>}
        avatar={<ClientPhoto personId={id} name={fullName(person)} initials={`${person.firstName[0]}${person.lastName[0]}`} src={photoSrc} manage={manage} size={40} />}
        name={fullName(person)}
        badges={<>
          {manage ? <StatusControl personId={id} status={person.status} /> : <StatusPill tone={statusTone[person.status]} dot>{person.status}</StatusPill>}
          {missingCode && <StatusPill tone="danger" dot>No signing code</StatusPill>}
          {missingAuth && <StatusPill tone="danger" dot>No active auth</StatusPill>}
        </>}
        facts={<>
          <span>PMI <span className="font-mono font-medium text-[#0f172a] tabular-nums">{person.pmi}</span></span>
          <span aria-hidden="true">·</span>
          <span>{person.waiverProgram}</span>
          <span aria-hidden="true">·</span>
          <span>{person.county} County</span>
          {person.serviceStartDate && <><span aria-hidden="true">·</span><span>Client since {fmtDate(person.serviceStartDate)}</span></>}
        </>}
        actions={<>
          {seesNotes && (
            <Link href={`/clients/${id}?tab=notes`} className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[#e5e7eb] bg-white px-3 text-[13px] font-medium text-[#334155] hover:bg-[#f8fafc] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              <KeylineFileText className="size-3.5" aria-hidden="true" />
              <span>Sessions</span>
            </Link>
          )}
          {manage && (
            <Link href={`/clients/${id}/edit`} className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-primary px-3 text-[13px] font-medium text-primary-foreground hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              <SquarePen className="size-3.5" aria-hidden="true" />
              <span>Edit</span>
            </Link>
          )}
        </>}
        tabs={tabs}
        currentTab={tab}
        tabBase={`/clients/${id}`}
      />
      <div className="flex flex-col gap-8 lg:flex-row lg:items-start">
      <div className="min-w-0 flex-1">

      {tab === "overview" && (
        <div>
          <TabHeader title="Overview" description={`What ${callName} is authorized for, who supports ${callName}, and how notes get signed.`} />
          <AuthorizationsPanel personId={id} manage={manage} defaultCounty={person.county} aiReady={aiReady} items={active.map(({ agreement: a, unitsUsed }) => authItem(a, unitsUsed))} />
          <MarginSection label="Care team" action={<Link href={`/clients/${id}?tab=profile&section=careteam`} className="hover:underline">All →</Link>}>
            {activeTeam.length === 0 ? <p className="py-2 text-[14px] text-muted-foreground">No caregivers assigned yet.</p> : (
              <div className="grid gap-x-10 md:grid-cols-2">
                {activeTeam.map((t) => (
                  <div key={t.assignment.id} className="flex items-center justify-between gap-3 border-b border-line-soft py-2 text-[14px]">
                    <Link href={`/staff/${t.staff.id}`} className="min-w-0 truncate font-medium text-text-strong hover:underline">{t.staff.firstName} {t.staff.lastName}</Link>
                    <span className="shrink-0 text-[13px] text-muted-foreground">{t.staff.title}{!t.assignment.orientedOn && <span className="text-warn"> · orientation due</span>}</span>
                  </div>
                ))}
              </div>
            )}
          </MarginSection>
          {manage && <ClientCodePanel layout="line" personId={id} manage={manage} hasCode={Boolean(person.signatureCodeHash)} setAt={person.signatureCodeSetAt ? fmtDate(person.signatureCodeSetAt) : null} rotatesOn={person.signatureCodeSetAt ? fmtDate(new Date(person.signatureCodeSetAt.getTime() + CODE_ROTATION_DAYS * 86_400_000)) : null} sentAt={person.signatureCodeSentAt ? fmtDate(person.signatureCodeSentAt) : null} sentTo={person.signatureCodeSentTo} phone={person.phone} consent={person.smsConsent} />}
          {manage && !person.medicationSupport && meds.length === 0 && <div className="mt-4"><MedicationSupportToggle personId={id} on={false} manage /></div>}
        </div>
      )}

      {tab === "authorizations" && (
        <>
          <Card title="Service agreements" description="Current authorizations. Click one to view or edit units, dates, and rate; archive the ones from earlier years once they are closed." actions={manage && <LinkButton href={`/clients/${id}/agreements/new`} variant="primary">New agreement</LinkButton>}>
            {liveAgreements.length === 0 ? <Empty icon="doc" title={archived.length ? "Every agreement is archived" : "No service agreements yet"} /> : (
              <Table>
                <Thead><Th>Agreement</Th><Th>Service</Th><Th>Units</Th><Th align="right">Rate</Th><Th>Dates</Th><Th>County</Th><Th>Status</Th><Th /></Thead>
                <tbody>{liveAgreements.map(({ agreement: a, unitsUsed }) => <Tr key={a.id} muted={a.status !== "active"}><Td strong><Link href={`/clients/${id}/agreements/${a.id}`} className="text-primary hover:underline">{a.agreementNumber}</Link>{a.documentPath && <a href={`/agreements/${a.id}/document`} target="_blank" rel="noreferrer" className="ml-2 text-[13px] font-normal text-muted-foreground hover:underline">PDF</a>}</Td><Td>{labelForCode(a.serviceCode, a.modifiers)}<div className="text-[13px] text-muted-foreground tabular-nums">{a.serviceCode} {a.modifiers.join(" ")}</div></Td><Td><span className="flex items-center gap-2"><Ring used={unitsUsed} total={a.authorizedUnits} size={26} /><span className="tabular-nums">{unitsUsed.toLocaleString()} / {a.authorizedUnits.toLocaleString()}</span></span></Td><Td align="right">{fmtMoney(a.unitRate)}</Td><Td className="text-muted-foreground">{fmtDate(a.startDate)} – {fmtDate(a.endDate)}</Td><Td>{a.authorizingCounty}</Td><Td><Badge tone={a.status === "active" ? "ok" : a.status === "cancelled" ? "danger" : "neutral"}>{a.status}</Badge></Td><Td align="right"><span className="flex justify-end gap-3">{manage && <Link href={`/clients/${id}/agreements/${a.id}`} className="text-[13px] font-medium text-primary hover:underline">Edit</Link>}{manage && <AgreementStatusButton id={a.id} personId={id} status={a.status} />}{manage && a.status !== "active" && <AgreementArchiveButton id={a.id} personId={id} archived={false} />}</span></Td></Tr>)}</tbody>
              </Table>
            )}
          </Card>
          {archived.length > 0 && (
            <Card title={`Archived · ${archived.length}`} description="Closed agreements kept for the record. They stay on the notes they were billed against and can be restored." className="mt-4">
              <Table>
                <Thead><Th>Agreement</Th><Th>Service</Th><Th>Units</Th><Th align="right">Rate</Th><Th>Dates</Th><Th>County</Th><Th>Status</Th><Th /></Thead>
                <tbody>{archived.map(({ agreement: a, unitsUsed }) => <Tr key={a.id} muted={a.status !== "active"}><Td strong><Link href={`/clients/${id}/agreements/${a.id}`} className="text-primary hover:underline">{a.agreementNumber}</Link>{a.documentPath && <a href={`/agreements/${a.id}/document`} target="_blank" rel="noreferrer" className="ml-2 text-[13px] font-normal text-muted-foreground hover:underline">PDF</a>}</Td><Td>{labelForCode(a.serviceCode, a.modifiers)}<div className="text-[13px] text-muted-foreground tabular-nums">{a.serviceCode} {a.modifiers.join(" ")}</div></Td><Td><span className="flex items-center gap-2"><Ring used={unitsUsed} total={a.authorizedUnits} size={26} /><span className="tabular-nums">{unitsUsed.toLocaleString()} / {a.authorizedUnits.toLocaleString()}</span></span></Td><Td align="right">{fmtMoney(a.unitRate)}</Td><Td className="text-muted-foreground">{fmtDate(a.startDate)} – {fmtDate(a.endDate)}</Td><Td>{a.authorizingCounty}</Td><Td><Badge tone={a.status === "active" ? "ok" : a.status === "cancelled" ? "danger" : "neutral"}>{a.status}</Badge></Td><Td align="right"><span className="flex justify-end gap-3">{manage && <AgreementArchiveButton id={a.id} personId={id} archived />}</span></Td></Tr>)}</tbody>
              </Table>
            </Card>
          )}
        </>
      )}

      {tab === "notes" && vt && (
        <div>
          <TabHeader title="Sessions" description={`Every note written for ${callName}, newest first. Open a row to read the note.`} />
          <VisitsTable search={false} rows={vt.rows} filters={vt.filters} options={vt.options} presets={vt.presets} base={{ path: `/clients/${id}`, keep: { tab: "notes" } }} showClient={false} exportPdf={`/clients/${id}/notes.pdf?from=${vt.range.from}&to=${vt.range.to}${vt.single.staff ? `&staff=${vt.single.staff}` : ""}${vt.single.service ? `&code=${vt.single.service}` : ""}`} />
        </div>
      )}

      {tab === "files" && (
        <><TabHeader title="Documents" description="The paperwork the record must hold, what is due for renewal, and everything else on file." />
        <DocumentsTab personId={id} items={checklist} types={docTypes} others={liveDocuments.filter((d) => !requiredTypeIds.has(typeIdOf(d, docTypes) ?? ""))} archived={documents.map((d) => d.doc).filter((d) => Boolean(d.archivedAt))} summary={checklistSummary(checklist)} manage={manage} canEditTypes={user.abilities.includes("settings")} orgName={org.name} aiReady={aiReady} /></>
      )}


      {tab === "lifeplan" && (
        <LifePlan personId={id} manage={manage} rangeLabel={goalDays === 365 ? "in the last year" : `in the last ${goalDays} days`} days={goalDays} goals={goals.map((g) => ({ id: g.goal.id, title: g.goal.title, outcome: g.goal.outcome, supports: g.goal.supports, measurement: g.goal.measurement, description: g.goal.description, category: g.goal.category, createdAt: g.goal.createdAt, entries: g.entries, status: g.goal.status, startDate: g.goal.startDate, targetDate: g.goal.targetDate, questions: g.questions.map((q) => ({ id: q.question.id, prompt: q.question.prompt, active: q.question.active, yes: q.yes, no: q.no, na: q.na, thisMonth: q.thisMonth, lastMonth: q.lastMonth })), reviews: g.reviews.map((r) => ({ id: r.id, assessment: r.assessment, note: r.note, reviewedAt: r.reviewedAt, by: r.by })) }))} library={<ActivityLibrary personId={id} firstName={person.firstName} library={person.activityLibrary} defaults={DEFAULT_ACTIVITIES} manage={manage} />} />
      )}

      {tab === "medical" && (
        <><TabHeader title="Medication" description={person.medicationSupport ? "The week's administration record. Click a dose to record it." : `${callName} does not receive medication support.`} actions={<MedicationSupportToggle personId={id} on={person.medicationSupport} manage={manage} />} />
        {person.medicationSupport && <Medical personId={id} week={week} weekLabel={weekLabel} month={month} monthLabel={monthLabel} prevHref={`/clients/${id}?tab=medical&week=${addDays(week, -7)}`} nextHref={`/clients/${id}?tab=medical&week=${addDays(week, 7)}`} thisWeekHref={week === mondayOf(todayIso) ? null : `/clients/${id}?tab=medical`} manage={manage} canRecord={Boolean(user.staffId) || manage} today={todayIso}
          meds={meds.map((m) => ({ id: m.id, name: m.name, dose: m.dose, route: m.route, frequency: m.frequency, times: m.times, instructions: m.instructions, prescriber: m.prescriber, startDate: m.startDate, endDate: m.endDate, active: m.active }))}
          admins={admins.map((a) => ({ medicationId: a.medicationId, date: a.scheduledDate, time: a.scheduledTime, status: a.status, note: a.note, by: a.by, byName: a.byName }))} />}</>
      )}

      {tab === "profile" && (
        <><TabHeader title="Profile" description="Contacts, care team, funding and the rest of the administrative record." />
        <ClientProfile
          personId={id}
          manage={manage}
          editHref={`/clients/${id}/edit`}
          initialSection={typeof sp.section === "string" ? sp.section : undefined}
          schedule={{
            startDate: profile.availability[0]?.startDate ?? isoDay(0),
            endDate: profile.availability[0]?.endDate ?? "",
            timeZone: profile.availability[0]?.timeZone ?? "America/Chicago",
            days: [0, 1, 2, 3, 4, 5, 6].map((d) =>
              profile.availability.filter((a) => a.weekday === d).map((a) => ({ start: a.startTime, end: a.endTime })),
            ),
          }}
          avatarNode={<ClientPhoto personId={id} name={fullName(person)} initials={`${person.firstName[0]}${person.lastName[0]}`} src={photoSrc} manage={false} size={52} />}
          general={[
            // The reference's five rows, in its order: no phone, no email, no PMI, no waiver.
            // Those live in the banner and in Funding sources, so nothing is lost by leaving
            // them out of a card whose job is "who is this person".
            { label: "Full name", value: fullName(person), avatar: true },
            { icon: "calendar", label: "Date of birth", value: fmtLongDate(person.dob) },
            { icon: "user", label: "Sex at birth", value: person.sexAtBirth ? SEX[person.sexAtBirth] : <span className="font-normal text-hint">Not recorded</span> },
            { icon: "pin", label: "Address", value: address || <span className="font-normal text-hint">Not recorded</span> },
            { icon: "building", label: "Departments", value: org.name },
          ] satisfies Field[]}
          sections={profileSections}
          blanks={{
            contacts: "No emergency contact on file. At least one is expected before services start.",
            careteam: "Nobody is assigned to this person yet, so no one can clock in.",
            diagnoses: "No diagnosis recorded. Payers ask for the ICD-10 code that justifies the service.",
            casemanager: "No case manager recorded.",
            funding: "No funding source recorded. Add the payer behind these authorizations so claims know where to go.",
            locations: "No care location recorded, so notes fall back to the address on the record.",
            authorizations: "No active authorization. Notes cannot be recorded or billed.",
            availability: profile.availability.length ? "" : "No availability recorded. Scheduling has no idea when this person is free.",
            history: history.length ? "" : "Nothing has been recorded against this profile yet.",
          }}
          entities={{
            contacts: profile.contacts.map((c) => ({
              id: c.id,
              raw: { id: c.id, name: c.name, relationship: c.relationship, phone: c.phone, email: c.email, notes: c.notes, isPrimary: c.isPrimary, isLegalRepresentative: c.isLegalRepresentative },
              fields: [
                { icon: "user", label: "Contact name", value: c.name },
                { icon: "tag", label: "Relationship", value: c.relationship },
                { icon: "phone", label: "Phone number", value: c.phone ? <a href={`tel:${c.phone}`} className="hover:underline">{c.phone}</a> : <span className="italic text-hint">Not recorded</span> },
                { icon: "mail", label: "Email", value: c.email ? <a href={`mailto:${c.email}`} className="hover:underline">{c.email}</a> : <span className="italic text-hint">Not recorded</span> },
              ],
              chips: c.isLegalRepresentative ? <Badge tone="warn">Legal representative</Badge> : null,
            })),
            careteam: activeTeam.map((t) => ({
              id: t.assignment.id,
              fields: [
                { icon: "staff", label: "Caregiver", value: <Link href={`/staff/${t.staff.id}`} className="text-primary hover:underline">{t.staff.firstName} {t.staff.lastName}</Link> },
                { icon: "check", label: "Oriented", value: t.assignment.orientedOn ? <span>{fmtDate(t.assignment.orientedOn)}</span> : <span className="italic text-hint">Not recorded</span> },
              ],
              chips: t.assignment.orientedOn ? <Badge tone="ok">Cleared to work</Badge> : <Badge tone="danger">Blocks clock-in</Badge>,
            })),
            diagnoses: liveDx.map((d) => ({
              id: d.id,
              raw: { id: d.id, icdCode: d.icdCode, description: d.description, diagnosedOn: d.diagnosedOn, isPrimary: d.isPrimary },
              fields: [
                { icon: "code", label: "ICD-10", value: <span className="ident">{d.icdCode}</span> },
                { icon: "doc", label: "Description", value: d.description },
                { icon: "calendar", label: "Diagnosed", value: d.diagnosedOn ? <span>{fmtDate(d.diagnosedOn)}</span> : <span className="italic text-hint">Not recorded</span> },
              ],
              chips: d.isPrimary ? <Badge tone="accent">Primary</Badge> : null,
              actions: manage ? <ArchiveDiagnosisButton personId={id} id={d.id} /> : null,
            })),
            casemanager: person.caseManagerName ? [{
              id: "cm",
              fields: [
                { icon: "user", label: "Case manager", value: person.caseManagerName },
                { icon: "phone", label: "Phone", value: person.caseManagerPhone ? <span>{person.caseManagerPhone}</span> : <span className="italic text-hint">Not recorded</span> },
                { icon: "mail", label: "Email", value: person.caseManagerEmail ?? <span className="italic text-hint">Not recorded</span> },
                { icon: "building", label: "County", value: `${person.county} County` },
              ],
            }] : [],
            funding: profile.funding.map((f) => ({
              id: f.id,
              raw: { id: f.id, payer: f.payer, waiver: f.waiver, memberId: f.memberId, priority: f.priority, startDate: f.startDate, endDate: f.endDate, notes: f.notes },
              fields: [
                { icon: "money", label: "Payer", value: f.payer },
                { icon: "id", label: "Member ID", value: f.memberId ? <span className="ident">{f.memberId}</span> : <span className="italic text-hint">Not recorded</span> },
                { icon: "calendar", label: "Effective", value: <span>{fmtDate(f.startDate)}{f.endDate ? ` – ${fmtDate(f.endDate)}` : " – open"}</span> },
              ],
              chips: <>{f.waiver && <Badge tone="neutral">{f.waiver}</Badge>}<Badge tone={f.priority === "primary" ? "accent" : "neutral"}>{f.priority}</Badge></>,
            })),
            locations: profile.locations.map((l) => ({
              id: l.id,
              raw: { id: l.id, type: l.type, label: l.label, address1: l.address1, address2: l.address2, city: l.city, state: l.state, zip: l.zip, posCode: l.posCode, isDefault: l.isDefault },
              fields: [
                { icon: "sites", label: "Location type", value: `${posLabel[l.type] ?? l.type} (${l.posCode})` },
                { icon: "pin", label: "Address", value: [l.address1, l.address2, [l.city, l.state, l.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ") || <span className="italic text-hint">Not recorded</span> },
              ],
              chips: l.isDefault ? <Badge tone="accent">Default</Badge> : null,
            })),
            authorizations: active.map(({ agreement: a, unitsUsed }) => ({
              id: a.id,
              fields: [
                { icon: "doc", label: "Service", value: manage ? <AuthorizationOpener personId={id} item={authItem(a, unitsUsed)} defaultCounty={person.county} aiReady={aiReady}>{labelForCode(a.serviceCode, a.modifiers)}</AuthorizationOpener> : labelForCode(a.serviceCode, a.modifiers) },
                { icon: "units", label: "Units", value: <><span className="ident">{(a.authorizedUnits - unitsUsed).toLocaleString()}</span> of <span className="ident">{a.authorizedUnits.toLocaleString()}</span> left<UnitBar used={unitsUsed} total={a.authorizedUnits} code={a.serviceCode} /></> },
                { icon: "calendar", label: "Dates · rate", value: <><span>{fmtDate(a.startDate)} – {fmtDate(a.endDate)}</span><div className="ident text-[13px] text-muted-foreground">{fmtMoney(a.unitRate)} / unit</div></> },
              ],
            })),
            availability: [],
          } satisfies Record<string, Entity[]>}
          extras={{
            careteam: manage && user.abilities.includes("view_team") ? <CareTeamManager personId={id} personName={`${person.preferredName || person.firstName} ${person.lastName}`} team={activeTeam.map((t) => ({ assignmentId: t.assignment.id, staffId: t.staff.id, name: `${t.staff.firstName} ${t.staff.lastName}`, title: t.staff.title, orientedOn: t.assignment.orientedOn }))} candidates={staffList.filter((s) => !activeTeam.some((t) => t.staff.id === s.id)).map((s) => ({ id: s.id, name: `${s.firstName} ${s.lastName}` }))} /> : null,
            diagnoses: meds.some((m) => m.active) || archivedDx.length > 0 ? (
              <div className="grid gap-3">
                {meds.some((m) => m.active) && <Link href={`/clients/${id}?tab=medical`} className="text-[13px] font-medium text-primary hover:underline">{meds.filter((m) => m.active).length} active medication{meds.filter((m) => m.active).length === 1 ? "" : "s"} on the MAR →</Link>}
                <ArchivedDiagnoses personId={id} manage={manage} items={archivedDx.map((d) => ({ id: d.id, icdCode: d.icdCode, description: d.description, archivedAt: d.archivedAt! }))} />
              </div>
            ) : null,
            authorizations: manage ? <AuthorizationOpener personId={id} defaultCounty={person.county} aiReady={aiReady} className="text-[13px] font-medium">Add an authorization, or upload the DHS letter →</AuthorizationOpener> : null,
            availability: profile.availability.length > 0 ? (
              <div>
                <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px]">
                  <Icon.calendar size={17} className="text-muted-foreground" />
                  <span className="text-muted-foreground">From</span>
                  <span className="ident font-medium text-text-strong">{fmtDate(profile.availability[0].startDate)}</span>
                  <span className="text-muted-foreground">to</span>
                  <span className="ident font-medium text-text-strong">{profile.availability[0].endDate ? fmtDate(profile.availability[0].endDate) : "open"}</span>
                  <span className="ml-2 text-muted-foreground">Last updated</span>
                  <span className="ident text-muted-foreground">{fmtDate(profile.availability[0].updatedAt)}</span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
                  {[0, 1, 2, 3, 4, 5, 6].map((d) => {
                    const windows = profile.availability.filter((a) => a.weekday === d);
                    return (
                      <div key={d} className={cx("rounded-lg border px-3 py-2.5 text-center", windows.length ? "border-line bg-card" : "border-line-soft bg-panel")}>
                        <div className="text-[13px] font-semibold uppercase tracking-[0.08em] text-text-strong">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d]}</div>
                        <div className="mt-2 border-t border-line-soft pt-2 text-[13px]">
                          {windows.length === 0
                            ? <span className="text-hint">Unavailable</span>
                            : windows.map((w) => <div key={w.id} className="ident text-text-strong">{hhmm(w.startTime)} – {hhmm(w.endTime)}</div>)}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="mt-3 text-[13px] text-muted-foreground">Times shown in Central Time — Minnesota.</p>
              </div>
            ) : null,
            history: history.length > 0 ? (
              <ProfileHistory rows={history.map((h) => ({ id: h.id, at: fmtHistoryAt(h.at), sortAt: h.at.getTime(), actor: h.actor, event: h.event }))} />
            ) : null,
          }}
        /></>
      )}

      </div>

      <InspectorRail>
        <InspectorSection title="Actions">
          <div className="space-y-0.5">
            {manage && user.abilities.includes("view_team") && (
              <CareTeamManager
                personId={id}
                personName={fullName(person)}
                team={teamMembers}
                candidates={candidates}
                triggerClassName="-mx-2 flex h-8 w-[calc(100%+1rem)] items-center justify-between gap-2 rounded-[6px] px-2 text-[13.5px] font-medium text-[#0f172a] transition-colors hover:bg-[#f1f5f9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Users className="size-4 shrink-0 text-[#64748b]" aria-hidden="true" />
                  <span className="truncate">Manage care team</span>
                </span>
                <span className="ux-subtle shrink-0 text-[12.5px] font-normal tabular-nums">{activeTeam.length}</span>
              </CareTeamManager>
            )}
            {manage && (
              <AuthorizationOpener
                personId={id}
                defaultCounty={person.county}
                aiReady={aiReady}
                className="-mx-2 flex h-8 w-[calc(100%+1rem)] items-center justify-between gap-2 rounded-[6px] px-2 text-[13.5px] font-medium text-[#0f172a] no-underline transition-colors hover:bg-[#f1f5f9] hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Plus className="size-4 shrink-0 text-[#64748b]" aria-hidden="true" />
                  <span className="truncate">Add authorization</span>
                </span>
                <span className="ux-subtle shrink-0 text-[12.5px] font-normal tabular-nums">{active.length}</span>
              </AuthorizationOpener>
            )}
            <InspectorAction
              href={`/clients/${id}?tab=files`}
              icon={<KeylineFileText className="size-4" aria-hidden="true" />}
              label="Documents"
              meta={liveDocuments.length}
            />
            {manage && (
              <InspectorAction
                href={`/clients/${id}/edit`}
                icon={<SquarePen className="size-4" aria-hidden="true" />}
                label="Edit record"
              />
            )}
          </div>
        </InspectorSection>

        <InspectorSection title="Details" action={<Link href={`/clients/${id}?tab=profile`} className="text-primary hover:underline">Profile</Link>}>
          <dl>
            <InspectorRow label="DOB"><span className="tabular-nums">{fmtDate(person.dob)}</span></InspectorRow>
            <InspectorRow label="Phone">
              {person.phone ? (
                <a href={`tel:${person.phone}`} className="inline-flex items-center gap-1 text-primary hover:underline">
                  <Phone className="size-3" aria-hidden="true" />
                  <span>{person.phone}</span>
                </a>
              ) : (
                <span className="ux-muted">—</span>
              )}
            </InspectorRow>
            <InspectorRow label="Address">{address || <span className="ux-muted">—</span>}</InspectorRow>
            <InspectorRow label="Emergency">
              {primaryContact ? (
                <span>
                  {primaryContact.name}
                  {primaryContact.phone && (
                    <>
                      {" · "}
                      <a href={`tel:${primaryContact.phone}`} className="text-primary hover:underline">{primaryContact.phone}</a>
                    </>
                  )}
                </span>
              ) : (
                <span className="ux-muted">—</span>
              )}
            </InspectorRow>
            <InspectorRow label="Case mgr">
              {person.caseManagerName ? (
                <span>
                  {person.caseManagerName}
                  {person.caseManagerEmail && (
                    <a href={`mailto:${person.caseManagerEmail}`} className="mt-0.5 flex items-center gap-1 truncate text-[12.5px] text-primary hover:underline">
                      <Mail className="size-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{person.caseManagerEmail}</span>
                    </a>
                  )}
                </span>
              ) : (
                <span className="ux-muted">—</span>
              )}
            </InspectorRow>
            <InspectorRow label="Funding">
              {primaryFunding ? `${primaryFunding.payer}${primaryFunding.waiver ? ` · ${primaryFunding.waiver}` : ""}` : person.waiverProgram}
            </InspectorRow>
          </dl>
        </InspectorSection>
      </InspectorRail>
      </div>
    </div>
  );
}
