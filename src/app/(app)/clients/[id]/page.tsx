import Link from "next/link";
import { notFound } from "next/navigation";

import { Send } from "lucide-react";
import { initialsOf, personTone } from "@/lib/person-palette";
import { ClientHeaderMenu } from "./header-menu";
import { ShareComposer } from "./share-composer";
import { getDb } from "@/db";
import { latestShareForPerson, loadShareData } from "@/db/client-share";
import { linkView, type ShareRecipient } from "@/lib/client-share";
import { Mail, Phone } from "@keyline-icons/react";
import { MessageSquare, Plus } from "lucide-react";
import { Badge, Card, Crumb, CrumbSep, Empty, LinkButton, Table, TabHeader, Td, Th, Thead, Tr, Notice } from "@/components/kit";
import { StatusPill, StickyDetailHeader } from "@/components/directory/directory-ui";
import { PinButton } from "@/components/pin-button";
import { ClientProfile } from "./client-profile";
import { ClientPhoto } from "./client-photo";
import { getClientProfile, listProfileHistory } from "@/db/profile-queries";
import { ActivityLibrary } from "./activity-library";
import { DEFAULT_ACTIVITIES } from "@/lib/templates";
import { getOrganization } from "@/db/queries";
import { canViewPerson, getPerson, listAgreementsForPerson, listAssignmentsForPerson, listClientDocuments, listDocumentTypes, listGoalsWithStats, listMedAdmins, listMedications, listStaff, countNotes, chartTabCounts, userIdsForStaff } from "@/db/queries";
import { CheckCircle } from "@/components/check-circle";
import { LifePlan } from "./life-plan";
import { listProgressReviews } from "@/db/progress-review-queries";
import { buildSessionTable } from "@/lib/session-table";
import { ClientNotesTab } from "./sessions-tab";
import { StatusControl } from "./status-control";
import { MedicationSupportToggle } from "./med-toggle";
import { Medical } from "./medical";
import { can, requireUser } from "@/lib/auth";
import { logPhiAccess } from "@/lib/phi-log";
import { buildDocumentChecklist, typeIdOf } from "@/lib/client-documents";
import { fmtDate, fmtHistoryAt, fmtMoney, fullName, isoDay, nowMs } from "@/lib/format";
import { labelForCode } from "@/lib/hcpcs";
import { AgreementArchiveButton, AgreementStatusButton } from "./agreement-status";
import { ClientCodePanel } from "./client-code";
import { ClientPasskeys } from "./client-passkeys";
import { listClientPasskeys } from "@/lib/client-sign/queries";
import { nextCodeRotation } from "@/lib/code-rotation";
import { smsConfigured } from "@/lib/sms";
import { ClientOverview } from "./overview";
import { DocumentsTab } from "./documents-tab";
import { CareTeamManager } from "./care-team-manager";
import { type AuthorizationItem } from "./authorizations-panel";
import { aiConfigured } from "@/lib/ai/extract-agreement";
import { VisitSheet } from "../../visits/record/visit-sheet";
import { AuditPacketDialog } from "./audit-packet-dialog";
import { getPayRules } from "@/db/pay-queries";
import { payPeriodContaining, shiftPayPeriod } from "@/lib/pay-period";

const SEX: Record<string, string> = { female: "Female", male: "Male", nonbinary: "Non-binary", other: "Other", undisclosed: "Undisclosed" };

const statusTone = { active: "ok", intake: "accent", discharged: "neutral" } as const;

/** The shape the authorization window reads, from an agreement row and its units used. */
function authItem(a: { id: string; agreementNumber: string; serviceCode: string; modifiers: string[]; authorizedUnits: number; unitRate: string; startDate: string; endDate: string; authorizingCounty: string; status: string; documentPath: string | null; documentName: string | null; priorUnitsUsed?: number; renewalRequestedOn?: string | null }, unitsUsed: number): AuthorizationItem {
  return { id: a.id, agreementNumber: a.agreementNumber, serviceCode: a.serviceCode, modifiers: a.modifiers, authorizedUnits: a.authorizedUnits, unitsUsed, unitRate: a.unitRate, startDate: a.startDate, endDate: a.endDate, authorizingCounty: a.authorizingCounty, status: a.status, documentPath: a.documentPath, documentName: a.documentName, priorUnitsUsed: a.priorUnitsUsed ?? 0, renewalRequestedOn: a.renewalRequestedOn ?? null };
}

/** Whole years between a date of birth and today, both ISO dates. */
function ageOn(dob: string | null, today: string): number | null {
  if (!dob) return null;
  const [y, m, d] = dob.slice(0, 10).split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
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
  return { title: person ? `${fullName(person)}, Clients` : "Client" };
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
  // Opening a chart is a PHI read; the tab is recorded, never anything on it.
  await logPhiAccess(user.id, "view", "people", id, { tab: rawTab.replace(/[^a-z_]/g, "").slice(0, 24) || "overview" });
  const manage = can(user, "manage_people");
  // Caregivers do not get the Notes tab: a past note is exactly what could be pasted into a new one (user, Oct 8, 2026).
  const seesNotes = can(user, "edit_visits");
  // Care team and authorizations left Profile for Overview (Dec 9, 2026); old `?tab=profile&section=…` links follow them.
  const movedSection = rawTab === "profile" && (sp.section === "authorizations" || sp.section === "careteam");
  const tab = (rawTab === "notes" && !seesNotes) || (rawTab === "share" && !manage) || movedSection ? "overview" : rawTab;
  // `?tab=authorizations` is the full agreement list (archived ones included); it sits under Overview.
  const navTab = tab === "authorizations" ? "overview" : tab;
  const aiReady = aiConfigured();
  const passkeys = await listClientPasskeys(id);
  // The MAR shows one week at a time (Sept 22, 2026, user's pick "D"): `?week=` is the Monday. Month
  // totals are for the month that Monday falls in.
  const todayIso = isoDay(0);
  const packetPresets = user.abilities.includes("review") ? await (async () => {
    const rules = await getPayRules();
    const cur = payPeriodContaining(todayIso, rules);
    const last = shiftPayPeriod(cur, -1, rules);
    return [
      { label: "Last pay period", from: last.startDate, to: last.endDate },
      { label: "Current pay period", from: cur.startDate, to: todayIso < cur.endDate ? todayIso : cur.endDate },
      { label: "Last 30 days", from: isoDay(-29), to: todayIso },
    ];
  })() : null;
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
  let vtError: string | undefined;
  const vt = tab === "notes" && seesNotes ? await buildSessionTable(sp, id).catch((e) => { console.error("sessions tab", e instanceof Error ? e.message : e); vtError = "Something went wrong reading this client's notes. Try again in a moment."; return null; }) : null;
  // Each tab's own lists load only when that tab is open; the badges come from one count query
  // (Dec 12, 2026: the chart used to read every tab's data on every visit).
  const needsDocs = tab === "overview" || tab === "files";
  const [agreements, documents, team, goals, meds, admins, docTypes, staffList, counts, noteCount, profile, org, history] = await Promise.all([
    listAgreementsForPerson(id),
    needsDocs ? listClientDocuments(id) : Promise.resolve([]),
    listAssignmentsForPerson(id),
    tab === "lifeplan" ? listGoalsWithStats(id, goalFrom, new Date()) : Promise.resolve([]),
    tab === "medical" ? listMedications(id) : Promise.resolve([]),
    tab === "medical" ? listMedAdmins(id, `${month}-01` < week ? `${month}-01` : week, monthEnd > weekEnd ? monthEnd : weekEnd) : Promise.resolve([]),
    needsDocs ? listDocumentTypes() : Promise.resolve([]),
    tab === "overview" && manage && user.abilities.includes("view_team") ? listStaff(true) : Promise.resolve([]),
    chartTabCounts(id),
    countNotes(id),
    getClientProfile(id),
    tab === "files" ? getOrganization() : Promise.resolve(null),
    tab === "profile" ? listProfileHistory(id, 500) : Promise.resolve([]),
  ]);
  // Programming's rail places the next semi-annual progress review from the newest finalized one.
  const lastFinalReview = tab === "lifeplan" ? (await listProgressReviews(id)).filter((r) => r.status === "final").sort((x, y) => y.periodEnd.localeCompare(x.periodEnd))[0] ?? null : null;
  // Share summary (Dec 16, 2026): the live record behind the document, and the newest link's state.
  const share = tab === "share" && manage ? await (async () => {
    const db = await getDb();
    const [data, latest] = await Promise.all([loadShareData(db, id), latestShareForPerson(db, id)]);
    return data ? { data, latest } : null;
  })() : null;
  const liveDocuments = documents.map((d) => d.doc).filter((d) => !d.archivedAt);
  const checklist = buildDocumentChecklist(liveDocuments, docTypes);
  const requiredTypeIds = new Set(checklist.map((i) => i.type.id));
  // The query string busts the browser cache when the photo is replaced.
  const photoSrc = person.photoPath ? `/clients/${id}/photo?v=${person.photoUpdatedAt?.getTime() ?? 0}` : null;
  const [my, mm] = month.split("-").map(Number);
  const monthLabel = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(my, mm - 1, 1)));
  const fmtShort = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
  const weekLabel = `${fmtShort(week)} – ${fmtShort(weekEnd)}, ${weekEnd.slice(0, 4)}`;
  const liveAgreements = agreements.filter((a) => !a.agreement.archivedAt);
  const archived = agreements.filter((a) => a.agreement.archivedAt);
  const active = liveAgreements.filter((a) => a.agreement.status === "active");
  const activeTeam = team.filter((t) => t.assignment.active);


  // Archived diagnoses leave the list and the count; they fold beneath it with Restore (Sept 29, 2026).
  const liveDx = profile.diagnoses.filter((d) => !d.archivedAt);
  const archivedDx = profile.diagnoses.filter((d) => d.archivedAt);
  // Who a summary can go to: the county case manager and anyone on file as a legal representative.
  const shareRecipients: ShareRecipient[] = [
    ...(person.caseManagerName ? [{ role: "case_manager" as const, name: person.caseManagerName, email: person.caseManagerEmail, phone: person.caseManagerPhone, detail: person.county ? (/county$/i.test(person.county) ? person.county : `${person.county} County`) : null }] : []),
    ...profile.contacts.filter((c) => c.isLegalRepresentative).map((c) => ({ role: "legal_guardian" as const, name: c.name, email: c.email, phone: c.phone, detail: c.relationship, language: c.preferredLanguage })),
    ...(person.guardianName && !profile.contacts.some((c) => c.isLegalRepresentative && c.name === person.guardianName)
      ? [{ role: "legal_guardian" as const, name: person.guardianName, email: person.guardianEmail, phone: person.guardianPhone, detail: null }] : []),
  ];
  // The Profile tab's badge counts intake sections still empty, the same six its callout lists.
  const profileOutstanding = [
    profile.contacts.length > 0, liveDx.length > 0, Boolean(person.caseManagerName),
    profile.funding.length > 0, profile.locations.length > 0, profile.availability.length > 0,
  ].filter((ok) => !ok).length;

  const callName = person.preferredName || person.firstName;
  // Text-only tabs (Dec 17, 2026, Overview 10-of-10 kit). Share summary left the strip for the header's Share button;
  // `?tab=share` still opens it.
  const tabs = [
    { key: "overview", label: "Overview" },
    { key: "lifeplan", label: "Programming", count: counts.goals },
    ...(seesNotes ? [{ key: "notes", label: "Notes", count: noteCount }] : []),
    { key: "files", label: "Documents", count: counts.docs },
    { key: "medical", label: "Medication", count: person.medicationSupport ? counts.meds || undefined : undefined },
    { key: "profile", label: "Profile", count: profileOutstanding || undefined },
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
  const home = profile.locations.find((l) => l.isDefault) ?? profile.locations[0] ?? null;
  const homeLine = home ? [home.city, [home.state, home.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ") : [person.city, [person.state, person.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const dmIds = navTab === "overview" ? await userIdsForStaff(activeTeam.map((t) => t.staff.id)) : new Map<string, string>();
  const missingCode = person.status === "active" && !person.signatureCodeHash;
  const missingAuth = person.status === "active" && active.length === 0;
  // When the weekly job will really replace the code, or why it will not (Dec 9, 2026: the record used to print set date + 7 days even when nothing would ever rotate it).
  const rotation = nextCodeRotation({ setAt: person.signatureCodeSetAt, active: person.status === "active", phone: person.phone, smsConsent: person.smsConsent }, smsConfigured());

  return (
    <div className="ux-scope ux-canvas">
      {openVisit && <VisitSheet id={openVisit} />}
      {newCode && (newCode === "texted" ? (
        <Notice tone="ok">Signing code texted to {person.firstName}. Staff never see it.</Notice>
      ) : (
        <Notice tone="warn"><span className="font-medium text-text-strong">Signing code {newCode}</span><span className="text-muted-foreground">, read it to {person.firstName} now, it is not shown again. {person.phone ? "Texting is off, so codes cannot be sent yet." : "Add a mobile number and future codes can be texted instead."}</span></Notice>
      ))}
      <StickyDetailHeader
        crumbs={<><Crumb href="/clients">Clients</Crumb><CrumbSep /><Crumb>{fullName(person)}</Crumb></>}
        avatar={<ClientPhoto personId={id} name={fullName(person)} initials={`${person.firstName[0]}${person.lastName[0]}`} src={photoSrc} manage={manage} size={44} tone={personTone(id, fullName(person))} quietBadge />}
        name={fullName(person)}
        titleClassName="font-display !text-[25px] !leading-[1.15]"
        badges={<>
          {manage ? <StatusControl personId={id} status={person.status} /> : <StatusPill tone={statusTone[person.status]} dot>{person.status}</StatusPill>}
          {/* On Overview these two sit in Needs attention with their fix; elsewhere the header keeps them. */}
          {missingCode && navTab !== "overview" && <StatusPill tone="danger" dot>No signing code</StatusPill>}
          {missingAuth && navTab !== "overview" && <StatusPill tone="danger" dot>No active auth</StatusPill>}
        </>}
        facts={
          // One line, middle dots between facts (Dec 17, 2026, Overview 10-of-10 kit; the app's
          // "no middots" rule is lifted on this header by Tycoon's request).
          <span className="tabular-nums">
            {[
              <span key="pmi">PMI <span className="font-[family-name:var(--font-plex-mono)] font-medium text-[#1A1816] [font-variant-numeric:tabular-nums]">{person.pmi}</span></span>,
              person.waiverProgram ? `${person.waiverProgram} Waiver` : null,
              [person.county ? `${person.county} County` : null, person.city ? `${person.city} ${person.state ?? ""}`.trimEnd() : null].filter(Boolean).join(", ") || null,
              person.serviceStartDate ? `Client since ${fmtDate(person.serviceStartDate)}` : null,
            ].filter(Boolean).map((f, i) => <span key={i}>{i > 0 && <span aria-hidden className="mx-1.5 text-[#B9B3AC]">·</span>}{f}</span>)}
          </span>
        }
        actions={<>
          <PinButton type="client" id={id} compact outline />
          {manage && (
            <Link href={`/clients/${id}?tab=share`} aria-current={tab === "share" ? "page" : undefined} className={HEADER_SECONDARY}>
              <Send className="size-3.5" aria-hidden="true" />
              <span>Share</span>
            </Link>
          )}
          {packetPresets && <AuditPacketDialog personId={id} presets={packetPresets} />}
          {user.abilities.includes("schedule") && person.status !== "discharged" && (
            <Link href={`/scheduling/new?personId=${id}`} className="client-press inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-[#231F1D] px-3 text-[13px] font-medium text-white [@media(hover:hover)_and_(pointer:fine)]:hover:bg-[#352F2C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              <Plus className="size-3.5" aria-hidden="true" />
              <span>Schedule visit</span>
            </Link>
          )}
          <ClientHeaderMenu personId={id} manage={manage} />
        </>}
        tabs={tabs}
        currentTab={navTab}
        tabBase={`/clients/${id}`}
      />
      <div className="flex flex-col gap-8 lg:flex-row lg:items-start">
      <div className="min-w-0 flex-1">

      {tab === "overview" && (
        <div>
          <ClientOverview
            personId={id} name={fullName(person)} callName={callName} status={person.status} hasCode={Boolean(person.signatureCodeHash)} manage={manage}
            defaultCounty={person.county} aiReady={aiReady} today={todayIso}
            agreements={active.map(({ agreement: a, unitsUsed }) => authItem(a, unitsUsed))}
            team={teamMembers} checklist={checklist} canBill={can(user, "billing")}
            renewal={{ agency: user.organizationName || "Our agency", client: { name: fullName(person), pmi: person.pmi, waiver: person.waiverProgram, county: person.county, caseManager: person.caseManagerName || null } }}
          />
          {manage && !person.medicationSupport && counts.meds === 0 && <div className="mt-4"><MedicationSupportToggle personId={id} on={false} manage /></div>}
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
            <Card title={`Archived, ${archived.length}`} description="Closed agreements kept for the record. They stay on the notes they were billed against and can be restored." className="mt-4">
              <Table>
                <Thead><Th>Agreement</Th><Th>Service</Th><Th>Units</Th><Th align="right">Rate</Th><Th>Dates</Th><Th>County</Th><Th>Status</Th><Th /></Thead>
                <tbody>{archived.map(({ agreement: a, unitsUsed }) => <Tr key={a.id} muted={a.status !== "active"}><Td strong><Link href={`/clients/${id}/agreements/${a.id}`} className="text-primary hover:underline">{a.agreementNumber}</Link>{a.documentPath && <a href={`/agreements/${a.id}/document`} target="_blank" rel="noreferrer" className="ml-2 text-[13px] font-normal text-muted-foreground hover:underline">PDF</a>}</Td><Td>{labelForCode(a.serviceCode, a.modifiers)}<div className="text-[13px] text-muted-foreground tabular-nums">{a.serviceCode} {a.modifiers.join(" ")}</div></Td><Td><span className="flex items-center gap-2"><Ring used={unitsUsed} total={a.authorizedUnits} size={26} /><span className="tabular-nums">{unitsUsed.toLocaleString()} / {a.authorizedUnits.toLocaleString()}</span></span></Td><Td align="right">{fmtMoney(a.unitRate)}</Td><Td className="text-muted-foreground">{fmtDate(a.startDate)} – {fmtDate(a.endDate)}</Td><Td>{a.authorizingCounty}</Td><Td><Badge tone={a.status === "active" ? "ok" : a.status === "cancelled" ? "danger" : "neutral"}>{a.status}</Badge></Td><Td align="right"><span className="flex justify-end gap-3">{manage && <AgreementArchiveButton id={a.id} personId={id} archived />}</span></Td></Tr>)}</tbody>
              </Table>
            </Card>
          )}
        </>
      )}

      {tab === "notes" && seesNotes && (
        <ClientNotesTab
          personId={id}
          clientFirst={person.preferredName || person.firstName}
          rows={vt?.rows ?? []}
          details={vt?.details ?? {}}
          periodOf={vt?.periodOf ?? {}}
          filters={vt?.filters ?? { client: [], staff: [], service: [], state: "", rangeParam: "", rangeLabel: "", from: "", to: "" }}
          options={{ staff: vt?.options.staff ?? [], services: vt?.options.services ?? [] }}
          presets={vt?.presets ?? []}
          counts={vt?.scopeCounts ?? { all: 0, unsigned: 0, returned: 0 }}
          today={todayIso}
          canCsv={can(user, "review")}
          canReturn={can(user, "edit_visits")}
          error={vtError}
        />
      )}

      {tab === "files" && (
        // No tab heading and no rail here (user, Dec 9, 2026): the toolbar carries Upload, and the
        // preview sheet needs the width the rail would take.
        <DocumentsTab personId={id} items={checklist} types={docTypes} others={liveDocuments.filter((d) => !requiredTypeIds.has(typeIdOf(d, docTypes) ?? ""))} archived={documents.map((d) => d.doc).filter((d) => Boolean(d.archivedAt))} uploaders={Object.fromEntries(documents.map((d) => [d.doc.id, d.uploaderFirst ? `${d.uploaderFirst} ${d.uploaderLast ?? ""}`.trim() : d.uploaderEmail]))} manage={manage} canEditTypes={user.abilities.includes("settings")} orgName={org?.name ?? ""} today={todayIso} />
      )}


      {tab === "lifeplan" && (
        <LifePlan now={nowMs()} progressTiming={{ lastFinalEnd: lastFinalReview?.periodEnd ?? null, serviceStart: person.serviceStartDate ?? null }} personId={id} personName={`${person.firstName} ${person.lastName}`} activities={(person.activityLibrary.length ? person.activityLibrary : DEFAULT_ACTIVITIES).map((a) => a.replace(/\{name\}/g, person.firstName))} manage={manage} days={goalDays} goals={goals.map((g) => ({ id: g.goal.id, title: g.goal.title, outcome: g.goal.outcome, supports: g.goal.supports, measurement: g.goal.measurement, description: g.goal.description, category: g.goal.category, createdAt: g.goal.createdAt, entries: g.entries, status: g.goal.status, startDate: g.goal.startDate, targetDate: g.goal.targetDate, questions: g.questions.map((q) => ({ id: q.question.id, prompt: q.question.prompt, active: q.question.active, yes: q.yes, no: q.no, na: q.na, thisMonth: q.thisMonth, lastMonth: q.lastMonth })), reviews: g.reviews.map((r) => ({ id: r.id, assessment: r.assessment, note: r.note, reviewedAt: r.reviewedAt, by: r.by })) }))} library={<ActivityLibrary personId={id} firstName={person.firstName} library={person.activityLibrary} defaults={DEFAULT_ACTIVITIES} manage={manage} />} />
      )}

      {tab === "medical" && (
        <>{/* With support on, the MAR's own toolbar carries Add and the off switch (user, Dec 9, 2026). */}
        {!person.medicationSupport && <TabHeader title="Medication" description={`${callName} does not receive medication support.`} actions={<MedicationSupportToggle personId={id} on={false} manage={manage} />} />}
        {person.medicationSupport && <Medical personId={id} week={week} weekLabel={weekLabel} month={month} monthLabel={monthLabel} prevHref={`/clients/${id}?tab=medical&week=${addDays(week, -7)}`} nextHref={`/clients/${id}?tab=medical&week=${addDays(week, 7)}`} thisWeekHref={week === mondayOf(todayIso) ? null : `/clients/${id}?tab=medical`} manage={manage} canRecord={Boolean(user.staffId) || manage} today={todayIso}
          meds={meds.map((m) => ({ id: m.id, name: m.name, dose: m.dose, route: m.route, frequency: m.frequency, times: m.times, instructions: m.instructions, prescriber: m.prescriber, startDate: m.startDate, endDate: m.endDate, active: m.active }))}
          admins={admins.map((a) => ({ medicationId: a.medicationId, date: a.scheduledDate, time: a.scheduledTime, status: a.status, note: a.note, by: a.by, byName: a.byName, at: a.updatedAt.toISOString() }))} />}</>
      )}

      {tab === "share" && share && (
        <ShareComposer personId={id} clientName={fullName(person)} data={share.data} nowIso={new Date().toISOString()}
          recipients={shareRecipients}
          clientLanguage={person.preferredLanguage}
          initialLink={share.latest ? linkView(share.latest.link) : null}
          lastOpened={share.latest?.lastOpened?.toISOString() ?? null} />
      )}

      {tab === "profile" && (
        <ClientProfile
          personId={id}
          manage={manage}
          editHref={`/clients/${id}/edit`}
          initialSection={typeof sp.section === "string" ? sp.section : undefined}
          contacts={profile.contacts.map((c) => ({ id: c.id, name: c.name, relationship: c.relationship, phone: c.phone, email: c.email, notes: c.notes, isPrimary: c.isPrimary, isLegalRepresentative: c.isLegalRepresentative, preferredLanguage: c.preferredLanguage }))}
          diagnoses={[...liveDx].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || (b.diagnosedOn ?? "").localeCompare(a.diagnosedOn ?? "")).map((d) => ({ id: d.id, icdCode: d.icdCode, description: d.description, diagnosedOn: d.diagnosedOn, isPrimary: d.isPrimary }))}
          archivedDiagnoses={archivedDx.map((d) => ({ id: d.id, icdCode: d.icdCode, description: d.description, archivedAt: d.archivedAt! }))}
          locations={profile.locations.map((l) => ({ id: l.id, type: l.type, label: l.label, address1: l.address1, address2: l.address2, city: l.city, state: l.state, zip: l.zip, posCode: l.posCode, isDefault: l.isDefault }))}
          funding={profile.funding.map((f) => ({ id: f.id, payer: f.payer, waiver: f.waiver, memberId: f.memberId, priority: f.priority, startDate: f.startDate, endDate: f.endDate, notes: f.notes }))}
          hasAvailability={profile.availability.length > 0}
          schedule={{
            startDate: profile.availability[0]?.startDate ?? isoDay(0),
            endDate: profile.availability[0]?.endDate ?? "",
            timeZone: profile.availability[0]?.timeZone ?? "America/Chicago",
            days: [0, 1, 2, 3, 4, 5, 6].map((d) =>
              profile.availability.filter((a) => a.weekday === d).sort((x, y) => x.startTime.localeCompare(y.startTime)).map((a) => ({ start: a.startTime, end: a.endTime })),
            ),
          }}
          demographics={{ legalName: `${person.firstName} ${person.lastName}`, dob: person.dob, age: ageOn(person.dob, todayIso), sex: person.sexAtBirth ? SEX[person.sexAtBirth] : null, phone: person.phone, pmi: person.pmi, admitted: person.serviceStartDate }}
          caseManager={{ name: person.caseManagerName, county: person.county, phone: person.caseManagerPhone, email: person.caseManagerEmail }}
          photo={manage ? <ClientPhoto personId={id} name={fullName(person)} initials={`${person.firstName[0]}${person.lastName[0]}`} src={photoSrc} manage size={36} /> : null}
          history={history.map((h) => ({ id: h.id, at: fmtHistoryAt(h.at), sortAt: h.at.getTime(), actor: h.actor, event: h.event }))}
        />
      )}

      </div>

      {/* Programming and Profile draw their own rail; Notes, Documents and Medication give the width to their table and sheet. */}
      {tab !== "lifeplan" && tab !== "notes" && tab !== "files" && tab !== "medical" && tab !== "profile" && tab !== "share" && (
        // The Overview rail is three cards (Dec 12, 2026, mockup 02): care team, the visit signing code, and where
        // visits happen with the county case manager. It replaced the Quick actions / Details list.
        <aside aria-label="Care team, signing code and location" className="w-full shrink-0 space-y-3 pb-16 lg:sticky lg:top-[140px] lg:w-[300px] lg:self-start">
          <RailCard>
            <div className="flex items-center justify-between gap-2">
              <div className="text-[14px] font-semibold text-text-strong">Care team <span className="font-normal text-muted-foreground">({teamMembers.length})</span></div>
              {manage && user.abilities.includes("view_team") && (
                <CareTeamManager personId={id} personName={fullName(person)} team={teamMembers} candidates={candidates} triggerClassName={RAIL_BUTTON}>+ Assign</CareTeamManager>
              )}
            </div>
            {teamMembers.length === 0 ? <p className="mt-2.5 text-[13px] text-muted-foreground">No caregivers assigned yet.</p> : (
              <ul className="mt-2.5 space-y-1">
                {teamMembers.map((t) => {
                  const dm = dmIds.get(t.staffId);
                  return (
                    <li key={t.assignmentId} className="group flex items-center gap-2.5 py-1">
                      {(() => { const tone = personTone(t.staffId, t.name); return <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full border text-[12px] font-semibold tracking-tight" style={{ background: tone.bg, color: tone.ink, borderColor: tone.border }}>{initialsOf(t.name)}</span>; })()}
                      <Link href={`/staff/${t.staffId}`} className="min-w-0 flex-1 truncate text-[13.5px] text-text-strong hover:underline">{t.name}</Link>
                      {dm && <Link href={`/messages?dm=${dm}`} aria-label={`Message ${t.name}`} className="hidden text-muted-foreground hover:text-text-strong group-hover:block group-focus-within:block"><MessageSquare className="size-3.5" /></Link>}
                      {t.orientedOn
                        ? <span title={`Oriented ${fmtDate(t.orientedOn)}`}><CheckCircle /></span>
                        : <span className="rounded-[6px] bg-warn-soft px-1.5 py-px text-[12px] font-medium text-warn">Pending</span>}
                    </li>
                  );
                })}
              </ul>
            )}
          </RailCard>

          <RailCard>
            {/* "Client verification" (Dec 17, 2026, Overview 10-of-10 kit): the two ways a client co-signs, as two inset rows. */}
            <ClientCodePanel layout="verification" personId={id} manage={manage} hasCode={Boolean(person.signatureCodeHash)} setAt={person.signatureCodeSetAt ? fmtDate(person.signatureCodeSetAt) : null} rotatesOn={rotation.on ? fmtDate(rotation.on) : null} notRotating={rotation.on ? null : rotation.reason} sentAt={person.signatureCodeSentAt ? fmtDate(person.signatureCodeSentAt) : null} sentTo={person.signatureCodeSentTo} phone={person.phone} consent={person.smsConsent}>
              <ClientPasskeys variant="inset" personId={id} firstName={person.preferredName || person.firstName} manage={manage} passkeys={passkeys.map((p) => ({ id: p.id, deviceLabel: p.deviceLabel, createdAt: fmtDate(p.createdAt), lastUsedAt: p.lastUsedAt ? fmtDate(p.lastUsedAt) : null }))} />
            </ClientCodePanel>
          </RailCard>

          <RailCard>
            <div className="text-[14px] font-semibold text-text-strong">Location &amp; case manager</div>
            <div className="mt-2.5 text-[13.5px] font-medium text-text-strong">{homeLine || <span className="font-normal text-muted-foreground">No address on file</span>}</div>
            {home && home.lat != null && home.lng != null
              ? <div className="mt-1 flex items-center gap-1.5 text-[13px] text-ok"><CheckCircle size={13} />GPS home pin ready for travel checks</div>
              : <Link href={`/clients/${id}?tab=profile&section=locations`} className="mt-1 block text-[13px] text-warn hover:underline">No GPS pin yet. Add the care location</Link>}
            <div className="mt-2 text-[13px] text-muted-foreground">
              Case manager: {person.caseManagerName ? <span className="font-medium text-text-strong">{person.caseManagerName}</span> : "not recorded"}{person.county ? `, ${person.county}` : ""}
            </div>
            {(person.caseManagerPhone || person.caseManagerEmail) && (
              <div className="mt-1 flex flex-wrap gap-x-3 text-[13px]">
                {person.caseManagerPhone && <a href={`tel:${person.caseManagerPhone}`} className="inline-flex items-center gap-1 text-primary hover:underline"><Phone className="size-3" aria-hidden="true" />{person.caseManagerPhone}</a>}
                {person.caseManagerEmail && <a href={`mailto:${person.caseManagerEmail}`} className="inline-flex min-w-0 items-center gap-1 truncate text-primary hover:underline"><Mail className="size-3 shrink-0" aria-hidden="true" /><span className="truncate">{person.caseManagerEmail}</span></a>}
              </div>
            )}
          </RailCard>
        </aside>
      )}
      </div>
    </div>
  );
}

function RailCard({ children }: { children: React.ReactNode }) {
  return <section className="rounded-2xl bg-card p-4 shadow-card">{children}</section>;
}

const HEADER_SECONDARY = "client-press inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-white px-3 text-[13px] font-medium text-text-strong ring-1 ring-[#181615]/12 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-panel aria-[current=page]:bg-panel";

const RAIL_BUTTON = "inline-flex h-7 items-center rounded-[7px] bg-white px-2.5 text-[12.5px] font-semibold text-[#1A1816] no-underline ring-1 ring-[#181615]/12 transition-[background-color,transform] duration-150 hover:bg-[#F6F6F7] hover:no-underline active:scale-[0.97]";

