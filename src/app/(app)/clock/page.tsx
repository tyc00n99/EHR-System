import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { getOpenVisitForStaff, listClockableAgreements } from "@/db/queries";
import { defaultOrganizationId } from "@/evv/context";
import { requireUser } from "@/lib/auth";
import { hasActivePasskey } from "@/lib/client-sign/service";
import { labelForCode } from "@/lib/hcpcs";
import { shortService } from "@/lib/short-service";
import { plannedTasksFor } from "../visits/clock-core";
import { ClockPanel, type ClientOption, type OpenShift } from "./clock-panel";

export const metadata = { title: "Shift" };

/**
 * The mobile shift companion (Dec 11, 2026): a one-tap clock-in, the live shift with its outcomes,
 * then the note and the client's confirmation at clock-out. `?personId=` preselects the client when
 * the caregiver taps Start shift from My Hub or Today.
 */
export default async function ClockPage({ searchParams }: PageProps<"/clock">) {
  const user = await requireUser();
  const sp = await searchParams;
  if (!user.staffId) {
    return (
      <div className="mx-auto w-full max-w-[460px] rounded-[16px] bg-white p-5 shadow-[var(--shadow-card)]">
        <h2>Shift</h2>
        <p className="mt-2 text-[14px] text-muted-foreground">Your login is not linked to a staff record, so you cannot record visits. Ask an administrator to link it.</p>
      </div>
    );
  }
  const office = user.abilities.includes("edit_visits");
  const [open, agreements] = await Promise.all([getOpenVisitForStaff(user.staffId), listClockableAgreements(office ? undefined : user.staffId)]);
  const personIds = [...new Set([...agreements.map((a) => a.person.id), ...(open ? [open.person.id] : [])])];
  const db = await getDb();
  const orgId = await defaultOrganizationId(db);
  const [planned, passkeys, evvRow] = await Promise.all([
    plannedTasksFor(personIds),
    Promise.all(personIds.map(async (id) => [id, await hasActivePasskey(db, orgId, id).catch(() => false)] as const)),
    open ? db.select({ id: schema.evvVisits.id }).from(schema.evvVisits).where(eq(schema.evvVisits.id, open.visit.id)).limit(1).then((r) => r[0] ?? null) : Promise.resolve(null),
  ]);
  const passkey = new Map(passkeys);
  const svc = (code: string, modifiers: string[]) => ({ code: [code, ...modifiers].join(" "), label: shortService(labelForCode(code, modifiers)) });

  const clients = new Map<string, ClientOption>();
  for (const a of agreements) {
    const c = clients.get(a.person.id) ?? {
      personId: a.person.id,
      name: `${a.person.firstName} ${a.person.lastName}`,
      first: a.person.preferredName || a.person.firstName,
      oriented: office || Boolean(a.orientedOn),
      hasPasskey: passkey.get(a.person.id) ?? false,
      tasks: planned.get(a.person.id) ?? [],
      agreements: [],
    };
    c.agreements.push({ id: a.agreement.id, ...svc(a.agreement.serviceCode, a.agreement.modifiers) });
    clients.set(a.person.id, c);
  }

  const shift: OpenShift | null = open ? {
    id: open.visit.id,
    personId: open.person.id,
    name: `${open.person.firstName} ${open.person.lastName}`,
    first: open.person.preferredName || open.person.firstName,
    ...svc(open.visit.serviceCode, open.visit.modifiers),
    clockInAt: open.visit.clockInAt.toISOString(),
    placeOfService: open.visit.placeOfService,
    tasks: open.visit.tasks,
    evvLinked: Boolean(evvRow),
    gpsPending: open.visit.gpsPending,
    hasPasskey: passkey.get(open.person.id) ?? false,
  } : null;

  const want = typeof sp.personId === "string" ? sp.personId : null;
  return (
    <div className="mx-auto w-full max-w-[460px]">
      <ClockPanel open={shift} clients={[...clients.values()]} preselect={want && clients.has(want) ? want : null} isDsp={!office} />
    </div>
  );
}
