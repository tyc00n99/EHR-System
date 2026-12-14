import { Badge, Card, Empty, Notice, PageHeader, Table, Td, Th, Thead, Tr, type Tone } from "@/components/kit";
import { getDb, runAsSystem } from "@/db";
import { listAgencies } from "@/lib/platform/agencies";
import { requirePlatformAdmin } from "@/lib/platform/guard";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { cronHealth, type CronHealthRow } from "@/lib/cron-heartbeat";
import { emailConfigured } from "@/lib/email";
import { stripeConfigured, stripeCustomerUrl } from "@/lib/stripe";
import { AgencyActions, CreateAgency, PlatformAccess } from "./console";

export const metadata = { title: "Agencies" };

const STATUS: Record<string, { label: string; tone: Tone }> = {
  active: { label: "Active", tone: "ok" },
  trial: { label: "Trial", tone: "accent" },
  past_due: { label: "Past due", tone: "warn" },
  suspended: { label: "Suspended", tone: "danger" },
};

/**
 * The founder console (Dec 13, 2026): every agency on this EVVora deployment, with counts and
 * billing state, and the "Create agency" workflow. Platform admins only; anyone else gets a 404.
 * Reads run as the system (across agencies) and return counts, never a client's name.
 */
export default async function AgenciesPage() {
  const me = await requirePlatformAdmin();
  const db = await getDb();
  const [agencies, crons] = await Promise.all([
    runAsSystem(() => listAgencies(db)),
    runAsSystem(() => cronHealth(db)).catch(() => null),
  ]);
  const stripeOn = stripeConfigured();
  return (
    <div>
      <PageHeader
        title="Agencies"
        meta={<span>{agencies.length} {agencies.length === 1 ? "agency" : "agencies"} on EVVora. Counts only; open an agency by signing in as its admin.</span>}
        actions={<CreateAgency stripeOn={stripeOn} emailOn={emailConfigured()} />}
      />
      {!stripeOn && <Notice tone="warn">Stripe is not configured, so agencies are created without billing. Set STRIPE_SECRET_KEY and the price ids in Vercel to bill them.</Notice>}
      <Card>
        {agencies.length === 0 ? (
          <Empty icon="sites" title="No agencies yet" />
        ) : (
          <Table>
            <Thead>
              <Th>Agency</Th>
              <Th>EIN / NPI</Th>
              <Th>Status</Th>
              <Th align="right">Active clients</Th>
              <Th align="right">Active caregivers</Th>
              <Th>Stripe</Th>
              <Th>Created</Th>
              <Th />
            </Thead>
            <tbody>
              {agencies.map((a) => {
                const st = STATUS[a.status] ?? STATUS.active;
                const billed = a.billingMetric === "active_caregivers" ? "caregivers" : "clients";
                return (
                  <Tr key={a.id}>
                    <Td strong wrap>
                      <div>{a.name}</div>
                      <div className="text-[13px] font-normal text-muted-foreground">
                        {a.admins[0] ? <>{a.admins[0].email}{a.admins[0].neverSignedIn ? ", invite pending" : ""}</> : "No admin login"}
                      </div>
                    </Td>
                    <Td className="tabular-nums">
                      <div>{a.taxId}</div>
                      <div className="text-[13px] text-muted-foreground">{a.npi ? `NPI ${a.npi}` : a.umpi ? `UMPI ${a.umpi}` : "No NPI"}</div>
                    </Td>
                    <Td>
                      <Badge tone={st.tone}>{st.label}</Badge>
                      {a.status === "suspended" && <div className="mt-1 text-[13px] text-muted-foreground">{a.suspendedReason === "manual" ? "By EVVora" : "Billing"}</div>}
                      {a.status === "trial" && a.trialEndsAt && <div className="mt-1 text-[13px] text-muted-foreground">Ends {fmtDate(a.trialEndsAt)}</div>}
                    </Td>
                    <Td align="right" className="tabular-nums">{a.activeClients}</Td>
                    <Td align="right" className="tabular-nums">{a.activeCaregivers}</Td>
                    <Td>
                      {a.stripeCustomerId ? (
                        <>
                          <a className="font-medium text-clay-text hover:underline" href={stripeCustomerUrl(a.stripeCustomerId)} target="_blank" rel="noreferrer">Customer ↗</a>
                          <div className="text-[13px] text-muted-foreground">{a.stripeSubscriptionStatus ? `${a.stripeSubscriptionStatus.replace("_", " ")}, per active ${billed}` : `No subscription, per active ${billed}`}</div>
                        </>
                      ) : (
                        <span className="text-muted-foreground">Not set up</span>
                      )}
                    </Td>
                    <Td className="tabular-nums">{fmtDate(a.createdAt)}</Td>
                    <Td align="right">
                      <AgencyActions
                        agency={{ id: a.id, name: a.name, status: a.status, hasCustomer: Boolean(a.stripeCustomerId), hasSubscription: Boolean(a.stripeSubscriptionId), pendingAdminId: a.admins.find((x) => x.neverSignedIn)?.id ?? null }}
                        isOwn={a.id === me.organizationId}
                        stripeOn={stripeOn}
                      />
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
      <CronPanel rows={crons} />
      <div className="mt-6 max-w-xl">
        <Card title="Platform access" description="Logins that can open this console. Never granted from an agency's own Settings." padded>
          <PlatformAccess />
        </Card>
      </div>
    </div>
  );
}

const CRON_STATUS: Record<CronHealthRow["status"], { label: string; tone: Tone }> = {
  ok: { label: "OK", tone: "ok" },
  failed: { label: "Failed", tone: "danger" },
  running: { label: "Running", tone: "accent" },
  never: { label: "No runs yet", tone: "neutral" },
};

function every(min: number): string {
  if (min === 0) return "Not scheduled";
  if (min < 60) return `Every ${min} min`;
  if (min < 1440) return `Every ${min / 60} h`;
  return min === 1440 ? "Daily" : "Weekly";
}

/** System & Cron Health: names, times, HTTP status and failure counts. Nothing about any agency. */
function CronPanel({ rows }: { rows: CronHealthRow[] | null }) {
  return (
    <div className="mt-6">
      <Card title="System & Cron Health" description="Each scheduled job's last run. Two failures in a row send one alert to OPS_ALERT_WEBHOOK_URL or OPS_ALERT_EMAIL.">
        {!rows ? (
          <div className="px-5 py-4 text-muted-foreground">Run history could not be read.</div>
        ) : (
          <Table>
            <Thead>
              <Th>Job</Th>
              <Th>Schedule</Th>
              <Th>Last run</Th>
              <Th>Status</Th>
              <Th align="right">HTTP</Th>
              <Th align="right">Failures in a row</Th>
            </Thead>
            <tbody>
              {rows.map((r) => {
                const st = CRON_STATUS[r.status];
                return (
                  <Tr key={r.name}>
                    <Td strong wrap>
                      <div>{r.label}</div>
                      <div className="text-[13px] font-normal text-muted-foreground">{r.name}</div>
                    </Td>
                    <Td>{every(r.everyMinutes)}</Td>
                    <Td>
                      {r.lastStartedAt ? fmtDateTime(r.lastStartedAt) : "Never"}
                      {r.overdue && <div className="text-[13px] text-warn">Overdue</div>}
                    </Td>
                    <Td><Badge tone={st.tone}>{st.label}</Badge></Td>
                    <Td align="right">{r.httpStatus ?? ""}</Td>
                    <Td align="right">{r.consecutiveFailures > 0 ? <span className={r.consecutiveFailures >= 2 ? "text-danger" : undefined}>{r.consecutiveFailures}</span> : 0}</Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
