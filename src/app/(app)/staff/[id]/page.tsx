import Link from "next/link";
import { notFound } from "next/navigation";
import { SquarePen } from "@keyline-icons/react";
import { Crumb, CrumbSep } from "@/components/kit";
import { PersonAvatar, StatusPill, StickyDetailHeader } from "@/components/directory/directory-ui";
import { countVisitsForStaff, getStaff, getUserForStaff, listAssignmentsForStaff, listCredentials, listPeople, listRecentLogins, listStaffAvailability, listStaffDocuments, listVisits } from "@/db/queries";
import { listLocationPoints } from "@/db/profile-queries";
import { requireAbility } from "@/lib/auth";
import { fmtDateTime, fullName, isoDay } from "@/lib/format";
import { aiConfigured } from "@/lib/ai/extract-agreement";
import { buildPersonnelFile, personnelSummary } from "@/lib/personnel-file";
import { STAFF_DOCUMENT_CATEGORIES } from "@/lib/staff-documents";
import { buildStaffNotesTable } from "@/lib/session-table";
import { emailConfigured } from "@/lib/email";
import { PersonnelFile } from "./personnel-file";
import { StaffOverview } from "./overview";
import { PayTab, payEstimate } from "./pay-tab";
import { StaffNotesTab, type ClientInfo } from "./notes-tab";
import { getDb } from "@/db";
import { LoginTab } from "./login-tab";
import { securitySummary } from "@/lib/staff-auth/service";
import { IDENT, dateIso } from "./ui";

export async function generateMetadata({ params }: PageProps<"/staff/[id]">) {
  const { id } = await params;
  const s = await getStaff(id);
  return { title: s ? `${s.firstName} ${s.lastName}, Team` : "Team member" };
}

/**
 * A team member's record (Dec 9, 2026, Tycoon's redesign): one header across five tabs. Overview
 * and Pay carry their own 340px right rail; Compliance, Notes and Login use the full width.
 */
export default async function StaffPage({ params, searchParams }: PageProps<"/staff/[id]">) {
  const user = await requireAbility("view_team");
  const { id } = await params;
  const sp = await searchParams;
  const viewPay = user.abilities.includes("view_pay");
  const canManageStaff = user.abilities.includes("manage_staff");
  // A tab that no longer exists, or one this person may not open, lands on Overview.
  const allowed = ["overview", "compliance", "visits", ...(viewPay ? ["pay"] : []), ...(canManageStaff ? ["login"] : [])];
  const tab = typeof sp.tab === "string" && allowed.includes(sp.tab) ? sp.tab : "overview";
  const s = await getStaff(id);
  if (!s) notFound();
  const [login, assignments, credentials, documents, notesTotal] = await Promise.all([
    getUserForStaff(id),
    listAssignmentsForStaff(id),
    listCredentials(id),
    listStaffDocuments(id),
    countVisitsForStaff(id),
  ]);
  const todayIso = new Date().toISOString().slice(0, 10);
  const personnel = buildPersonnelFile(s.hireDate, credentials, documents, todayIso);
  const ps = personnelSummary(personnel);
  const name = `${s.firstName} ${s.lastName}`;

  const assignmentRows = assignments.map((a) => ({
    id: a.assignment.id,
    active: a.assignment.active,
    orientedOn: a.assignment.orientedOn,
    personId: a.person.id,
    name: fullName(a.person),
    pmi: a.person.pmi,
    status: a.person.status,
  }));

  const tabs = [
    { key: "overview", label: "Overview" },
    { key: "compliance", label: "Compliance", count: ps.open || undefined },
    { key: "visits", label: "Notes", count: notesTotal || undefined },
    ...(viewPay ? [{ key: "pay", label: "Pay" }] : []),
    ...(canManageStaff ? [{ key: "login", label: "Login" }] : []),
  ];

  return (
    <div className="ux-scope ux-canvas">
      <StickyDetailHeader
        crumbs={<><Crumb href="/staff">Team</Crumb><CrumbSep /><Crumb>{name}</Crumb></>}
        avatar={<PersonAvatar name={name} size={40} />}
        name={name}
        badges={<StatusPill tone={s.active ? "ok" : "neutral"} dot>{s.active ? "Active" : "Inactive"}</StatusPill>}
        facts={<span className="flex flex-wrap items-center gap-x-4 gap-y-0.5">
          <span>{s.title}</span>
          <span>Hired <span className="text-[#1A1816]">{dateIso(s.hireDate)}</span></span>
          {(s.npi || s.umpi) && <span className={IDENT}>{s.npi ? `NPI ${s.npi}` : `UMPI ${s.umpi}`}</span>}
          {(login?.email || s.email) && <span>{login?.email ?? s.email}</span>}
        </span>}
        actions={
          canManageStaff ? (
            <Link href={`/staff/${id}/edit`} className="inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-primary px-3.5 text-[14px] font-medium text-white hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              <SquarePen className="size-3.5" aria-hidden="true" />
              <span>Edit</span>
            </Link>
          ) : undefined
        }
        tabs={tabs}
        currentTab={tab}
        tabBase={`/staff/${id}`}
      />

      {tab === "overview" && await overviewBody()}
      {tab === "compliance" && (
        <PersonnelFile
          staffId={id}
          items={personnel}
          aiReady={aiConfigured()}
          staffName={name}
          categories={[...STAFF_DOCUMENT_CATEGORIES]}
          mimeOf={Object.fromEntries(documents.map((d) => [d.id, d.mimeType]))}
          otherDocs={documents.filter((d) => !d.credentialId).map((d) => ({ id: d.id, title: d.title, category: STAFF_DOCUMENT_CATEGORIES.find((c) => c.value === d.category)?.label ?? d.category, mime: d.mimeType, createdAt: d.createdAt.toISOString().slice(0, 10), note: d.note }))}
        />
      )}
      {tab === "visits" && await notesBody()}
      {tab === "pay" && viewPay && <PayTab staff={s} sp={sp} canEditPay={canManageStaff} />}
      {tab === "login" && canManageStaff && (
        <LoginTab
          staffId={id}
          firstName={s.firstName}
          login={login ? { id: login.id, email: login.email, username: login.username, role: login.role, active: login.active, createdAt: dateIso(login.createdAt.toISOString()) } : null}
          defaultEmail={s.email ?? ""}
          isSelf={login?.id === user.id}
          signIns={login ? (await listRecentLogins(login.id)).map((r) => fmtDateTime(r.at)) : []}
          emailReady={emailConfigured()}
          security={login ? await securitySummary(await getDb(), login.id, new Date()) : null}
        />
      )}
    </div>
  );

  async function overviewBody() {
    const [availability, people, recent, payReady] = await Promise.all([
      listStaffAvailability(id),
      listPeople(),
      listVisits({ staffId: id, limit: 5 }),
      viewPay ? payEstimate(s!) : Promise.resolve(null),
    ]);
    const assignedIds = new Set(assignments.filter((a) => a.assignment.active).map((a) => a.person.id));
    const candidates = people.filter((p) => p.status !== "discharged" && !assignedIds.has(p.id)).map((p) => ({ id: p.id, name: `${p.lastName}, ${p.firstName}` }));
    const schedule = {
      startDate: availability[0]?.startDate ?? isoDay(0),
      endDate: availability[0]?.endDate ?? "",
      timeZone: availability[0]?.timeZone ?? "America/Chicago",
      days: [0, 1, 2, 3, 4, 5, 6].map((d) => availability.filter((a) => a.weekday === d).map((a) => ({ start: a.startTime, end: a.endTime }))),
    };
    return (
      <StaffOverview
        staff={s!}
        assignments={assignmentRows}
        candidates={candidates}
        availability={availability}
        schedule={schedule}
        personnel={personnel}
        satisfied={ps.satisfied}
        required={ps.total}
        recent={recent.map((r) => ({ id: r.visit.id, clockInAt: r.visit.clockInAt, clockOutAt: r.visit.clockOutAt, status: r.visit.status, clientSignedAt: r.visit.clientSignedAt, serviceCode: r.visit.serviceCode, modifiers: r.visit.modifiers, personId: r.visit.personId, client: `${r.personFirst} ${r.personLast}` }))}
        notesTotal={notesTotal}
        canManageStaff={canManageStaff}
        viewPay={viewPay}
        payReady={payReady}
      />
    );
  }

  async function notesBody() {
    let error: string | undefined;
    const vt = await buildStaffNotesTable(sp, id).catch((e) => { console.error("staff notes tab", e instanceof Error ? e.message : e); error = "Something went wrong reading these notes. Try again in a moment."; return null; });
    const personIds = [...new Set((vt?.rows ?? []).map((r) => r.personId))];
    const [people, homes] = await Promise.all([listPeople(), listLocationPoints(personIds)]);
    const clients: Record<string, ClientInfo> = {};
    for (const p of people) if (personIds.includes(p.id)) clients[p.id] = { name: `${p.firstName} ${p.lastName}`, first: p.preferredName || p.firstName, pmi: p.pmi, waiver: p.waiverProgram };
    return (
      <StaffNotesTab
        staffId={id}
        rows={vt?.rows ?? []}
        details={vt?.details ?? {}}
        periodOf={vt?.periodOf ?? {}}
        clients={clients}
        filters={vt?.filters ?? { client: [], staff: [], service: [], state: "", rangeParam: "", rangeLabel: "", from: "", to: "" }}
        options={{ clients: vt?.options.clients ?? [], services: vt?.options.services ?? [] }}
        presets={vt?.presets ?? []}
        preset={vt?.preset ?? null}
        unsignedAny={vt?.unsignedAny ?? 0}
        homes={homes}
        canExport={user.abilities.includes("edit_visits")}
        error={error}
      />
    );
  }
}
