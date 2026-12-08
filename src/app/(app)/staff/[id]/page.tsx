import Link from "next/link";
import { notFound } from "next/navigation";
import { Calendar, Mail, Phone, ShieldCheck, SquarePen, Users } from "@keyline-icons/react";
import { Badge, Card, Crumb, CrumbSep, Empty, Table, Td, Th, Thead, Tr } from "@/components/kit";
import { InspectorAction, InspectorRail, InspectorRow, InspectorSection, PersonAvatar, StatusPill, StickyDetailHeader } from "@/components/directory/directory-ui";
import { getStaff, getUserForStaff, listAssignmentsForStaff, listCredentials, listPeople, listRecentLogins, listStaffAvailability, listStaffDocuments, listVisits } from "@/db/queries";
import { requireAbility } from "@/lib/auth";
import { fmtDate, fmtDateTime, fullName, isoDay } from "@/lib/format";
import { DeleteDocument, DocumentForm, LoginPanel } from "./panels";
import { DocumentTextChip } from "@/components/document-text-chip";
import { PersonnelFile } from "./personnel-file";
import { StaffAvailabilityButton } from "./availability-panel";
import { ManageAssignments } from "./manage-assignments";
import { AvailabilityList } from "@/components/availability-cards";
import { aiConfigured } from "@/lib/ai/extract-agreement";
import { buildPersonnelFile, personnelSummary } from "@/lib/personnel-file";
import { STAFF_DOCUMENT_CATEGORIES } from "@/lib/staff-documents";
import { SsnField } from "./ssn";
import { AboutSection } from "./about";
import { VisitsTable } from "../../visits/visits-table";
import { buildVisitTable } from "@/lib/visit-table";
import { Plain, Rows } from "./plain";
import { PayTab } from "./pay-tab";
import { cn } from "@/lib/utils";

export async function generateMetadata({ params }: PageProps<"/staff/[id]">) {
  const { id } = await params;
  const s = await getStaff(id);
  return { title: s ? `${s.firstName} ${s.lastName} · Team` : "Team member" };
}

export default async function StaffPage({ params, searchParams }: PageProps<"/staff/[id]">) {
  const user = await requireAbility("view_team");
  const { id } = await params;
  const sp = await searchParams;
  // A tab that no longer exists (the old Clients tab, bookmarked) lands on Overview, not on nothing.
  const KNOWN_TABS = ["overview", "compliance", "visits", "pay", "login"];
  const tab = typeof sp.tab === "string" && KNOWN_TABS.includes(sp.tab) ? sp.tab : "overview";
  const clientFilter = typeof sp.client === "string" ? sp.client : "";
  const codeFilter = typeof sp.code === "string" ? sp.code : "";
  const s = await getStaff(id);
  if (!s) notFound();
  const [login, assignments, credentials, visits, people, documents] = await Promise.all([
    getUserForStaff(id),
    listAssignmentsForStaff(id),
    listCredentials(id),
    listVisits({ staffId: id, limit: 25, personId: clientFilter || undefined, serviceCode: codeFilter || undefined }),
    listPeople(),
    listStaffDocuments(id),
  ]);
  // The filter options come from everything this person has ever written, not from the filtered page.
  const vt = tab === "visits" ? await buildVisitTable({ sp, staffId: id }) : null;
  const todayIso = new Date().toISOString().slice(0, 10);
  const personnel = buildPersonnelFile(s.hireDate, credentials, documents, todayIso);
  const ps = personnelSummary(personnel);
  const recentLogins = login ? await listRecentLogins(login.id) : [];
  const availability = await listStaffAvailability(id);
  const schedule = {
    startDate: availability[0]?.startDate ?? isoDay(0),
    endDate: availability[0]?.endDate ?? "",
    timeZone: availability[0]?.timeZone ?? "America/Chicago",
    days: [0, 1, 2, 3, 4, 5, 6].map((d) => availability.filter((a) => a.weekday === d).map((a) => ({ start: a.startTime, end: a.endTime }))),
  };
  const categoryLabel = (v: string) => STAFF_DOCUMENT_CATEGORIES.find((c) => c.value === v)?.label ?? v;
  const fmtSize = (n: number) => (n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const flaggedTrainings = personnel
    .filter((i) => (i.required && i.status !== "ok") || i.status === "due_soon")
    .sort((a, b) => {
      const aDueSoon = a.status === "due_soon" ? 1 : 0;
      const bDueSoon = b.status === "due_soon" ? 1 : 0;
      if (aDueSoon !== bDueSoon) return aDueSoon - bDueSoon;
      return (a.due ?? "9999").localeCompare(b.due ?? "9999");
    });
  const activeAssignments = assignments.filter((a) => a.assignment.active);
  const assignedIds = new Set(activeAssignments.map((a) => a.person.id));
  const unassigned = people.filter((p) => p.status !== "discharged" && !assignedIds.has(p.id));
  const canManageStaff = user.abilities.includes("manage_staff");

  const assignmentRows = assignments.map((a) => ({
    id: a.assignment.id,
    active: a.assignment.active,
    orientedOn: a.assignment.orientedOn,
    personId: a.person.id,
    name: fullName(a.person),
    pmi: a.person.pmi,
    status: a.person.status,
  }));
  const assignmentCandidates = unassigned.map((p) => ({ id: p.id, name: `${p.lastName}, ${p.firstName}` }));

  const tabs = [
    { key: "overview", label: "Overview" },
    { key: "compliance", label: "Compliance", count: ps.open || undefined },
    { key: "visits", label: "Notes", count: visits.length },
    ...(user.abilities.includes("view_pay") ? [{ key: "pay", label: "Pay" }] : []),
    ...(canManageStaff ? [{ key: "login", label: "Login" }] : []),
  ];

  return (
    <div className="ux-scope ux-canvas">
      <StickyDetailHeader
        crumbs={<><Crumb href="/staff">Team</Crumb><CrumbSep /><Crumb>{s.firstName} {s.lastName}</Crumb></>}
        avatar={<PersonAvatar name={`${s.firstName} ${s.lastName}`} size={40} />}
        name={`${s.firstName} ${s.lastName}`}
        badges={<StatusPill tone={s.active ? "ok" : "neutral"} dot>{s.active ? "Active" : "Inactive"}</StatusPill>}
        facts={<>
          <span>{s.title}</span>
          <span aria-hidden="true">·</span>
          <span>Hired {fmtDate(s.hireDate)}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{s.npi ? `NPI ${s.npi}` : `UMPI ${s.umpi}`}</span>
          {login && <><span aria-hidden="true">·</span><span>{login.email}</span></>}
        </>}
        actions={
          canManageStaff ? (
            <Link
              href={`/staff/${id}/edit`}
              className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-primary px-3 text-[13px] font-medium text-primary-foreground hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <SquarePen className="size-3.5" aria-hidden="true" />
              <span>Edit</span>
            </Link>
          ) : undefined
        }
        tabs={tabs}
        currentTab={tab}
        tabBase={`/staff/${id}`}
      />

      <div className="flex flex-col gap-8 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">
          {tab === "overview" && (
            <div className="grid gap-4 xl:grid-cols-2">
              <div className="space-y-4">
                <AboutSection staffId={id} canEdit={canManageStaff} ssn={user.abilities.includes("view_pay") ? <SsnField staffId={id} last4={s.ssnLast4} canReveal /> : undefined} v={{ firstName: s.firstName, lastName: s.lastName, dob: s.dob, gender: s.gender, npi: s.npi, umpi: s.umpi, active: s.active, title: s.title, hireDate: s.hireDate, phone: s.phone, email: s.email, address1: s.address1, address2: s.address2, city: s.city, state: s.state, zip: s.zip, payRate: s.payRate }} />
                <Plain title="Clients" action={<ManageAssignments staffId={id} assignments={assignmentRows} candidates={assignmentCandidates} />}>
                  {activeAssignments.length === 0 ? <p className="text-[15px] text-muted-foreground">No clients yet.</p> : (
                    <ul className="space-y-1.5 text-[15px]">{activeAssignments.map((a) => <li key={a.assignment.id}><Link href={`/clients/${a.person.id}`} className="font-medium text-text-strong hover:underline">{fullName(a.person)}</Link>{a.assignment.orientedOn ? <span className="ux-muted"> · since {fmtDate(a.assignment.orientedOn)}</span> : <span className="text-warn"> · orientation pending</span>}</li>)}</ul>
                  )}
                </Plain>
              </div>
              <div>
                <Plain title="Works" action={user.abilities.includes("view_team") && <StaffAvailabilityButton staffId={id} schedule={schedule} hasAny={availability.length > 0} />}>
                  {availability.length > 0 ? <AvailabilityList rows={availability} /> : <p className="text-[14.5px] text-muted-foreground">No days recorded yet, so scheduling does not know when {s.firstName} is free.</p>}
                </Plain>
              </div>
            </div>
          )}

          {tab === "compliance" && (
            <div className="space-y-4">
              <PersonnelFile staffId={id} items={personnel} aiReady={aiConfigured()} staffName={`${s.firstName} ${s.lastName}`} documents={documents.map((d) => ({ id: d.id, title: d.title, fileName: d.fileName, credentialId: d.credentialId, createdAt: d.createdAt.toISOString().slice(0, 10) }))} />
              <Card title="Documents" description="The rest of the personnel file: employment and tax forms, policy acknowledgments, anything not tied to one item above">
                {documents.filter((d) => !d.credentialId).length === 0 ? <Empty icon="doc" title="No other documents filed" /> : (
                  <Table><Thead><Th>Document</Th><Th>Category</Th><Th>Filed</Th><Th align="right">Size</Th><Th /></Thead><tbody>{documents.filter((d) => !d.credentialId).map((d) => <Tr key={d.id}><Td strong><a href={`/staff/${id}/documents/${d.id}`} target="_blank" rel="noopener" className="hover:underline">{d.title}</a><div className="text-[13px] font-normal text-muted-foreground">{d.fileName}{d.note ? ` · ${d.note}` : ""}</div></Td><Td className="text-muted-foreground">{categoryLabel(d.category)}</Td><Td className="text-muted-foreground">{fmtDate(d.createdAt.toISOString().slice(0, 10))}</Td><Td align="right" className="ident text-muted-foreground">{fmtSize(d.sizeBytes)}</Td><Td align="right"><span className="inline-flex items-center gap-2"><DocumentTextChip kind="staff" id={d.id} ownerId={id} hasText={Boolean(d.extractedText)} summary={d.extractionSummary} aiReady={aiConfigured()} /><DeleteDocument id={d.id} staffId={id} /></span></Td></Tr>)}</tbody></Table>
                )}
                <div className="border-t border-line-soft bg-sidebar px-5 py-4"><div className="mb-3 text-[13px] font-medium text-text-strong">File a document</div><DocumentForm staffId={id} categories={[...STAFF_DOCUMENT_CATEGORIES]} /></div>
              </Card>
            </div>
          )}

          {tab === "visits" && vt && (
            <div>
              <VisitsTable search={false} rows={vt.rows} filters={vt.filters} options={vt.options} presets={vt.presets} base={{ path: `/staff/${id}`, keep: { tab: "visits" } }} exportCsv={user.abilities.includes("edit_visits") ? `/reports/visits.csv?${vt.range.param}&staff=${id}` : undefined} exportPdf={user.abilities.includes("edit_visits") ? `/reports/visits.pdf?${vt.range.param}&staff=${id}` : undefined} />
            </div>
          )}

          {tab === "pay" && user.abilities.includes("view_pay") && (
            <PayTab staff={s} sp={sp} canEditPay={canManageStaff} />
          )}

          {tab === "login" && canManageStaff && (
            <div className="max-w-5xl">
              {login ? (<>
                <Plain title="Login">
                  <Rows rows={[
                    ["Email", login.email],
                    ["Can do", login.role === "admin" ? <>Everything <span className="text-muted-foreground">(admin, including pay rates)</span></> : login.role === "supervisor" ? <>Clients and notes <span className="text-muted-foreground">(supervisor)</span></> : <>Their own clients and notes <span className="text-muted-foreground">(caregiver)</span></>],
                    ["Status", <Badge key="st" tone={login.active ? "ok" : "neutral"}>{login.active ? "Active" : "Turned off"}</Badge>],
                  ]} />
                </Plain>
                <Plain title="Recent sign-ins">
                  {recentLogins.length === 0 ? <p className="text-[15px] text-muted-foreground">Has not signed in yet.</p> : <ul className="space-y-1 text-[15px]">{recentLogins.map((r, i) => <li key={i}>{fmtDateTime(r.at)}</li>)}</ul>}
                </Plain>
                <Plain title="Change">
                  <div className="max-w-md"><LoginPanel staffId={id} login={login} defaultEmail={s.email ?? ""} isSelf={login?.id === user.id} /></div>
                </Plain>
              </>) : (
                <Plain title="Login"><div className="max-w-md"><LoginPanel staffId={id} login={login} defaultEmail={s.email ?? ""} isSelf={false} /></div></Plain>
              )}
            </div>
          )}
        </div>

        <InspectorRail>
          <InspectorSection
            title="245D compliance"
            action={<Link href={`/staff/${id}?tab=compliance`} className="text-primary hover:underline">Open file</Link>}
          >
            <div className="space-y-2">
              <div className="text-[13px] font-medium text-[#0f172a] tabular-nums">
                {ps.satisfied} of {ps.total} on file
              </div>

              {flaggedTrainings.length > 0 && (
                <ul className="divide-y divide-[#f1f5f9] text-[13px]">
                  {flaggedTrainings.map((item) => {
                    const isOpen = item.status !== "due_soon";
                    const dueLabel =
                      item.status === "missing"
                        ? "Missing"
                        : item.status === "undocumented"
                          ? "No document"
                          : item.status === "pending"
                            ? "Pending"
                            : item.status === "overdue"
                              ? item.due
                                ? `Overdue · ${fmtDate(item.due)}`
                                : "Overdue"
                              : item.due
                                ? fmtDate(item.due)
                                : "Upcoming";
                    return (
                      <li key={item.key} className="flex items-baseline justify-between gap-2 py-2 first:pt-1 last:pb-0">
                        <span className="min-w-0 truncate font-medium text-[#0f172a]">{item.label}</span>
                        <span
                          className={cn(
                            "shrink-0 text-[12px] tabular-nums",
                            isOpen ? "font-medium text-[#b42318]" : "ux-subtle",
                          )}
                        >
                          {dueLabel}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </InspectorSection>

          <InspectorSection title="Actions">
            <div className="space-y-0.5">
              <ManageAssignments
                staffId={id}
                assignments={assignmentRows}
                candidates={assignmentCandidates}
                triggerClassName="-mx-2 flex h-8 w-[calc(100%+1rem)] items-center justify-between gap-2 rounded-[6px] px-2 text-[13.5px] font-medium text-[#0f172a] transition-colors hover:bg-[#f1f5f9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Users className="size-4 shrink-0 text-[#64748b]" aria-hidden="true" />
                  <span className="truncate">Assign client</span>
                </span>
                <span className="ux-subtle shrink-0 text-[12.5px] font-normal tabular-nums">{activeAssignments.length}</span>
              </ManageAssignments>

              <StaffAvailabilityButton
                staffId={id}
                schedule={schedule}
                hasAny={availability.length > 0}
                triggerClassName="-mx-2 flex h-8 w-[calc(100%+1rem)] items-center justify-between gap-2 rounded-[6px] px-2 text-[13.5px] font-medium text-[#0f172a] transition-colors hover:bg-[#f1f5f9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Calendar className="size-4 shrink-0 text-[#64748b]" aria-hidden="true" />
                  <span className="truncate">
                    {availability.length > 0 ? "Edit availability" : "Set availability"}
                  </span>
                </span>
              </StaffAvailabilityButton>

              <InspectorAction
                href={`/staff/${id}?tab=compliance`}
                icon={<ShieldCheck className="size-4" aria-hidden="true" />}
                label="245D file"
              />

              {canManageStaff && (
                <InspectorAction
                  href={`/staff/${id}/edit`}
                  icon={<SquarePen className="size-4" aria-hidden="true" />}
                  label="Edit profile"
                />
              )}
            </div>
          </InspectorSection>

          <InspectorSection title="Details">
            <dl>
              <InspectorRow label="Phone">
                {s.phone ? (
                  <a href={`tel:${s.phone}`} className="inline-flex items-center gap-1 text-primary hover:underline">
                    <Phone className="size-3" aria-hidden="true" />
                    <span>{s.phone}</span>
                  </a>
                ) : (
                  <span className="ux-muted">—</span>
                )}
              </InspectorRow>
              <InspectorRow label="Email">
                {s.email || login?.email ? (
                  <a href={`mailto:${s.email || login?.email}`} className="inline-flex max-w-full items-center gap-1 text-primary hover:underline">
                    <Mail className="size-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">{s.email || login?.email}</span>
                  </a>
                ) : (
                  <span className="ux-muted">—</span>
                )}
              </InspectorRow>
              <InspectorRow label="Access">
                {login ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span>{login.role === "dsp" ? "Caregiver" : login.role === "admin" ? "Admin" : "Supervisor"}</span>
                    <StatusPill tone={login.active ? "ok" : "neutral"}>
                      {login.active ? "Enabled" : "Off"}
                    </StatusPill>
                  </span>
                ) : (
                  <span className="ux-muted">No login</span>
                )}
              </InspectorRow>
              <InspectorRow label={s.npi ? "NPI" : "UMPI"}>
                <span className="font-mono tabular-nums">{s.npi ?? s.umpi ?? "—"}</span>
              </InspectorRow>
            </dl>
          </InspectorSection>
        </InspectorRail>
      </div>
    </div>
  );
}
