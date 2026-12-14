"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { DateInput } from "@/components/date-input";
import type { EvvLiveInRelationship, EvvPayer, EvvPolicy, EvvProviderIdentifier, EvvProviderProfile, EvvServiceRule } from "@/db/schema";
import { fmtDate, fmtDateTime } from "@/lib/format";
import type { ActionState } from "@/lib/validation";
import { addIdentifierAction, addLiveInAction, addPayerAction, addRuleAction, endLiveInAction, reconcileAction, retireRuleAction, runQueueAction, saveProviderAction, savePolicyAction, saveRescueAction, toggleIdentifierAction } from "../../evv/actions";
import { ConnStrip } from "../conn-strip";
import { useFormDirty } from "../dirty";
import type { ServiceStatus } from "../service-status";
import { F, FormNote, GreenButton, Pill, QuietButton, SelectInput, SplitRow, TextInput, Toggle, cx } from "../ui";

type Opt = { id: string; name: string };
export interface EvvSync { staffId: string; status: string; message: string | null; syncedAt: Date | null }
export interface EvvSubmissionRow { id: string; evvVisitId: string; visitVersion: number; operation: string; status: string; statusLabel: string; attemptCount: number; updatedAt: Date; rejectionMessage: string | null }

const SECTION = "EVV & HHAeXchange";

function useToast(state: ActionState, onOk?: () => void) {
  useEffect(() => { if (state.ok) { toast.success(state.message ?? "Saved."); onOk?.(); } else if (state.message && !state.errors) toast.error(state.message); }, [state, onOk]);
}

/**
 * EVV & HHAeXchange (Dec 14, 2026). Every write still goes through the EVV module's own audited
 * actions in evv/actions.ts; this pane only lays them out as split rows.
 */
export function EvvPane(p: { status: ServiceStatus; adapterKey: string; environment: string; submissionEnabled: boolean; profile: EvvProviderProfile; identifiers: EvvProviderIdentifier[]; payers: EvvPayer[]; policy: EvvPolicy; rules: EvvServiceRule[]; liveIns: EvvLiveInRelationship[]; people: Opt[]; staff: Opt[]; syncs: EvvSync[]; submissions: EvvSubmissionRow[]; readiness: string[]; sms: { ready: boolean; reason: string } }) {
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<ActionState>) => start(async () => { const r = await fn(); if (r.ok) toast.success(r.message ?? "Done."); else toast.error(r.message ?? "Failed."); });
  const staffName = (id: string) => p.staff.find((s) => s.id === id)?.name ?? "Caregiver";
  return (
    <>
      <SplitRow id="evv-connection" title="Aggregator Connection" description="How visits reach the Minnesota HHAeXchange aggregator, sent at clock-out and after every correction.">
        <ConnStrip service="evv" title="HHAeXchange EVV" initial={p.status}
          description={p.adapterKey === "mock" ? "Mock adapter: visits are queued and checked, nothing leaves the server." : "Minnesota HHAeXchange adapter, OAuth2 client credentials. Without credentials it fails closed."}
          meta={<>
            <span>Environment <span className="font-medium text-[var(--st-ink)]">{p.environment}</span></span>
            <span>Submission flag <span className="font-medium text-[var(--st-ink)]">{p.submissionEnabled ? "On" : "Off"}</span></span>
            <span>Production switch <span className="font-medium text-[var(--st-ink)]">{p.profile.productionEnabled ? "On" : "Off"}</span></span>
          </>}
          actions={<>
            <QuietButton type="button" disabled={pending} onClick={() => run(runQueueAction)}>Run queue</QuietButton>
            <QuietButton type="button" disabled={pending} onClick={() => run(reconcileAction)}>Reconcile now</QuietButton>
          </>}
          extra={
            <div className="mt-3 space-y-3 border-t border-black/5 pt-3 text-[13px]">
              {p.readiness.length > 0 && <ul className="space-y-1 text-[var(--st-warn)]">{p.readiness.map((r) => <li key={r}>{r}</li>)}</ul>}
              <div>
                <div className="font-medium text-[var(--st-ink)]">Caregivers sent</div>
                {p.syncs.length === 0 ? <p className="text-[var(--st-ink2)]">No caregiver has been sent yet.</p> : (
                  <ul className="mt-1 space-y-0.5">{p.syncs.slice(0, 8).map((c) => <li key={c.staffId} className="flex flex-wrap gap-x-2 text-[var(--st-ink2)]"><span className="text-[var(--st-ink)]">{staffName(c.staffId)}</span><span>{c.status === "synced" ? "Sent" : c.status === "blocked" ? "Waiting" : "Rejected"}</span>{c.syncedAt && <span className="st-mono">{fmtDateTime(c.syncedAt)}</span>}</li>)}</ul>
                )}
              </div>
              <div>
                <div className="font-medium text-[var(--st-ink)]">Recent submissions</div>
                {p.submissions.length === 0 ? <p className="text-[var(--st-ink2)]">Nothing has been queued yet.</p> : (
                  <ul className="mt-1 space-y-0.5">{p.submissions.slice(0, 6).map((s) => <li key={s.id} className="flex flex-wrap gap-x-2 text-[var(--st-ink2)]"><a href={`/evv?tab=queue&visit=${s.evvVisitId}`} className="font-medium text-[var(--st-green)] hover:underline">Visit v{s.visitVersion}, {s.operation}</a><span>{s.statusLabel}</span><span className="st-mono">{s.attemptCount} attempt{s.attemptCount === 1 ? "" : "s"}</span>{s.rejectionMessage && <span className="text-[var(--st-danger)]">{s.rejectionMessage}</span>}</li>)}</ul>
                )}
              </div>
            </div>
          } />
      </SplitRow>
      <ProviderRow profile={p.profile} />
      <PolicyRow policy={p.policy} />
      <RescueRow policy={p.policy} sms={p.sms} />
      <IdentifiersRow identifiers={p.identifiers} payers={p.payers} />
      <RulesRow rules={p.rules} liveIns={p.liveIns} people={p.people} staff={p.staff} />
    </>
  );
}

function ProviderRow({ profile }: { profile: EvvProviderProfile }) {
  const [state, action, pending] = useActionState(saveProviderAction, {});
  const { ref, formKey, markClean } = useFormDirty("evv-provider", SECTION);
  useToast(state, markClean);
  const [qualifier, setQualifier] = useState(profile.officeQualifier);
  const e = state.errors ?? {};
  return (
    <SplitRow id="evv-enrollment" title="Provider Enrollment" description="What DHS and the aggregator evaluate compliance against.">
      <form ref={ref} key={formKey} action={action} className="grid gap-4 sm:grid-cols-2">
        <F label="Legal provider name" error={e.legalName} className="sm:col-span-2"><TextInput name="legalName" defaultValue={profile.legalName} required /></F>
        <F label="Federal tax ID (EIN)" error={e.federalTaxId}><TextInput name="federalTaxId" defaultValue={profile.federalTaxId} placeholder="41-1234567" required className="st-mono" /></F>
        <F label="MN Medicaid provider ID" hint="MHCP provider number"><TextInput name="medicaidProviderId" defaultValue={profile.medicaidProviderId ?? ""} className="st-mono" /></F>
        <F label="Office identified by" hint="How HHAeXchange finds your office">
          <SelectInput name="officeQualifier" value={qualifier} onChange={(ev) => setQualifier(ev.target.value as typeof qualifier)}><option value="FederalTaxID">Federal tax ID (default)</option><option value="NPI">NPI</option><option value="UMPI">UMPI</option></SelectInput>
        </F>
        {qualifier !== "FederalTaxID" ? (
          <F label={`Office ${qualifier}`} error={e.officeIdentifier}><TextInput name="officeIdentifier" defaultValue={profile.officeIdentifier ?? ""} className="st-mono" /></F>
        ) : <input type="hidden" name="officeIdentifier" value={profile.officeIdentifier ?? ""} />}
        <F label="EVV system" className={qualifier === "FederalTaxID" ? "" : "sm:col-span-2"}><SelectInput name="evvSystem" defaultValue={profile.evvSystem}><option value="third_party">EVVora (third-party system)</option><option value="hhax_direct">HHAeXchange directly</option></SelectInput></F>
        <div className="sm:col-span-2"><Toggle name="productionEnabled" defaultChecked={profile.productionEnabled} title="Production submission" description="Only after sandbox testing and production credentials. The environment flag must also be on." /></div>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2"><GreenButton type="submit" disabled={pending}>{pending ? "Saving…" : "Save enrollment"}</GreenButton><FormNote state={state} /></div>
      </form>
    </SplitRow>
  );
}

const POLICY: { name: keyof EvvPolicy; label: string; hint?: string }[] = [
  { name: "geofenceMeters", label: "Home geofence (m)", hint: "Distance from the home that still counts as home" },
  { name: "maxAccuracyMeters", label: "Max GPS accuracy (m)", hint: "A vaguer fix cannot place the caregiver" },
  { name: "realTimeToleranceMinutes", label: "Real-time window (min)", hint: "Device-to-server delay still counted as real time" },
  { name: "maxFutureSkewMinutes", label: "Max future clock skew (min)" },
  { name: "minVisitMinutes", label: "Shortest plausible visit (min)" },
  { name: "maxVisitMinutes", label: "Longest plausible visit (min)" },
  { name: "submissionDeadlineDay", label: "Monthly deadline (day)", hint: "DHS: the 14th of the following month" },
  { name: "deadlineWarningDays", label: "Warn days before deadline" },
  { name: "maxSubmissionAttempts", label: "Max submission attempts" },
  { name: "ackTimeoutHours", label: "Acknowledgment timeout (h)" },
];

function PolicyRow({ policy }: { policy: EvvPolicy }) {
  const [state, action, pending] = useActionState(savePolicyAction, {});
  const { ref, formKey, markClean } = useFormDirty("evv-policy", SECTION);
  useToast(state, markClean);
  const e = state.errors ?? {};
  return (
    <SplitRow id="evv-tolerances" title="Minnesota Tolerances" description="Every tolerance the compliance engine applies, set from the DHS compliance policy.">
      <form ref={ref} key={formKey} action={action}>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {POLICY.map((f) => <F key={f.name} label={f.label} hint={f.hint} error={e[f.name]}><TextInput name={f.name} inputMode="numeric" defaultValue={String(policy[f.name] as number)} required className="st-mono" /></F>)}
        </div>
        <div className="mt-4 grid gap-2.5">
          <Toggle compact name="liveInNonRealTimeAllowed" defaultChecked={policy.liveInNonRealTimeAllowed} title="Live-in entries outside real time" description="Documented live-in caregivers may record daily entries after the fact." />
          <Toggle compact name="billingHoldOnNoncompliant" defaultChecked={policy.billingHoldOnNoncompliant} title="Hold billing on noncompliant visits" description="Off: they bill with a warning, per your claims-review process." />
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3"><GreenButton type="submit" disabled={pending}>{pending ? "Saving…" : "Save tolerances"}</GreenButton><FormNote state={state} /></div>
      </form>
    </SplitRow>
  );
}

/**
 * Caregiver rescue pings (Dec 14, 2026): the five-minute cron nudges a caregiver whose shift started
 * with no clock-in, or ended with the visit still open, so the punch is made live instead of being
 * fixed later as a manual edit that costs the month's MN DHS rate.
 */
function RescueRow({ policy, sms }: { policy: EvvPolicy; sms: { ready: boolean; reason: string } }) {
  const [state, action, pending] = useActionState(saveRescueAction, {});
  const { ref, formKey, markClean } = useFormDirty("evv-rescue", SECTION);
  useToast(state, markClean);
  const e = state.errors ?? {};
  return (
    <SplitRow id="evv-rescue" title="Caregiver Rescue Pings" description="Nudge a caregiver to punch live before a forgotten clock-in or clock-out becomes a manual edit. The push names no client, address or time.">
      <form ref={ref} key={formKey} action={action}>
        <Toggle compact name="rescuePingsEnabled" defaultChecked={policy.rescuePingsEnabled} title="Send rescue pings" description="A push to the caregiver app, once per shift, for a missed clock-in and again for a missed clock-out." />
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <F label="Missed clock-in after (min)" hint="Minutes past the shift start, 5 to 30. Pings stop 45 minutes in." error={e.lateClockInMinutes}><TextInput name="lateClockInMinutes" type="number" min={5} max={30} inputMode="numeric" defaultValue={String(policy.lateClockInMinutes)} required className="st-mono" /></F>
          <F label="Missed clock-out after (min)" hint="Minutes past the shift end, 5 to 30. Pings stop an hour after." error={e.lateClockOutMinutes}><TextInput name="lateClockOutMinutes" type="number" min={5} max={30} inputMode="numeric" defaultValue={String(policy.lateClockOutMinutes)} required className="st-mono" /></F>
        </div>
        <div className="mt-4">
          <Toggle compact name="rescueSmsFallback" defaultChecked={sms.ready && policy.rescueSmsFallback} disabled={!sms.ready} title="Also send a text"
            description={sms.ready ? "Only to caregivers who agreed to work texts on their staff record. The text names the agency and nothing else." : sms.reason} />
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3"><GreenButton type="submit" disabled={pending}>{pending ? "Saving…" : "Save rescue pings"}</GreenButton><FormNote state={state} /></div>
      </form>
    </SplitRow>
  );
}

function IdentifiersRow({ identifiers, payers }: { identifiers: EvvProviderIdentifier[]; payers: EvvPayer[] }) {
  const [idState, addId, idPending] = useActionState(addIdentifierAction, {});
  const [payState, addPayer, payPending] = useActionState(addPayerAction, {});
  useToast(idState); useToast(payState);
  const [pending, start] = useTransition();
  const kind = (k: string) => k === "mco" ? "MCO" : k === "medicaid_ffs" ? "Medicaid FFS" : "Other";
  return (
    <SplitRow id="evv-identifiers" title="Identifiers & Payers" description="Every NPI and UMPI on the tax ID, and the payers whose visits go to the aggregator.">
      <ul className="divide-y divide-[var(--st-line)] rounded-xl ring-1 ring-inset ring-[var(--st-line)]">
        {identifiers.length === 0 && <li className="px-4 py-3 text-[13.5px] text-[var(--st-ink2)]">No NPI or UMPI yet.</li>}
        {identifiers.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-[14px]">
            <Pill>{i.type.toUpperCase()}</Pill><span className="st-mono font-medium text-[var(--st-ink)]">{i.value}</span><span className="text-[var(--st-ink2)]">{i.label}</span>
            {!i.active && <Pill tone="warn">Inactive</Pill>}
            <button type="button" disabled={pending} onClick={() => start(async () => { const r = await toggleIdentifierAction(i.id, !i.active); if (!r.ok) toast.error(r.message ?? "Failed."); })} className="ml-auto text-[13px] font-medium text-[var(--st-green)] hover:underline">{i.active ? "Deactivate" : "Reactivate"}</button>
          </li>
        ))}
      </ul>
      <form action={addId} className="mt-3 grid gap-3 sm:grid-cols-[120px_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
        <F label="Type"><SelectInput name="type" defaultValue="npi"><option value="npi">NPI</option><option value="umpi">UMPI</option></SelectInput></F>
        <F label="Number" error={idState.errors?.value}><TextInput name="value" required className="st-mono" /></F>
        <F label="Label"><TextInput name="label" placeholder="Group NPI" /></F>
        <QuietButton type="submit" disabled={idPending} className="h-10">Add</QuietButton>
      </form>
      <ul className="mt-6 divide-y divide-[var(--st-line)] rounded-xl ring-1 ring-inset ring-[var(--st-line)]">
        {payers.length === 0 && <li className="px-4 py-3 text-[13.5px] text-[var(--st-ink2)]">No payers yet.</li>}
        {payers.map((py) => (
          <li key={py.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-[14px]">
            <span className="font-medium text-[var(--st-ink)]">{py.name}</span><Pill>{kind(py.kind)}</Pill>{py.isDefault && <Pill tone="ok">Default</Pill>}{!py.active && <Pill tone="warn">Inactive</Pill>}
            <span className="st-mono ml-auto text-[13px] text-[var(--st-ink2)]">{py.externalPayerId ?? "No aggregator ID"}</span>
          </li>
        ))}
      </ul>
      <form action={addPayer} className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1.4fr)_140px_minmax(0,1fr)_auto_auto] sm:items-end">
        <F label="Payer" error={payState.errors?.name}><TextInput name="name" required placeholder="Blue Plus, UCare" /></F>
        <F label="Kind"><SelectInput name="kind" defaultValue="mco"><option value="medicaid_ffs">Medicaid FFS</option><option value="mco">MCO</option><option value="other">Other</option></SelectInput></F>
        <F label="Aggregator payer ID"><TextInput name="externalPayerId" className="st-mono" /></F>
        <label className="flex h-10 items-center gap-2 text-[13.5px] text-[var(--st-ink)]"><input type="checkbox" name="isDefault" value="true" className="size-4 accent-[var(--st-green)]" /> Default</label>
        <QuietButton type="submit" disabled={payPending} className="h-10">Add payer</QuietButton>
      </form>
    </SplitRow>
  );
}

const UNIT: Record<string, string> = { fifteen_minute: "15-minute", hourly: "Hourly", daily: "Daily", per_visit: "Per visit" };

function RulesRow({ rules, liveIns, people, staff }: { rules: EvvServiceRule[]; liveIns: EvvLiveInRelationship[]; people: Opt[]; staff: Opt[] }) {
  const [state, action, pending] = useActionState(addRuleAction, {});
  const [adding, setAdding] = useState(false);
  const [supersedes, setSupersedes] = useState<EvvServiceRule | null>(null);
  const close = () => { setAdding(false); setSupersedes(null); };
  useToast(state, close);
  const [tPending, start] = useTransition();
  const [q, setQ] = useState("");
  const active = rules.filter((r) => r.active).sort((a, b) => a.serviceCode.localeCompare(b.serviceCode) || a.requiredModifiers.length - b.requiredModifiers.length);
  const shown = active.filter((r) => !q.trim() || `${r.serviceCode} ${r.requiredModifiers.join(" ")} ${r.label}`.toLowerCase().includes(q.trim().toLowerCase()));
  const e = state.errors ?? {};
  const [liState, liAction, liPending] = useActionState(addLiveInAction, {});
  useToast(liState);
  const name = (list: Opt[], id: string) => list.find((o) => o.id === id)?.name ?? "Unknown";
  return (
    <SplitRow id="evv-rules" title="Services Requiring EVV" description="The code and modifier combinations the state lists, and documented live-in caregivers." last>
      <div className="flex flex-wrap items-center gap-2">
        <TextInput value={q} onChange={(ev) => setQ(ev.target.value)} placeholder="Filter by code or service" aria-label="Filter service rules" className="h-9 max-w-xs flex-1" />
        <span className="st-mono text-[13px] text-[var(--st-ink2)]">{shown.length} of {active.length}</span>
        <QuietButton type="button" className="ml-auto" onClick={() => { setSupersedes(null); setAdding((v) => !v); }}>{adding ? "Close" : "Add rule"}</QuietButton>
      </div>
      {(adding || supersedes) && (
        <form action={action} className="st-pop mt-3 rounded-xl bg-[var(--st-canvas)] p-4 ring-1 ring-inset ring-[var(--st-line)]">
          <div className="mb-3 text-[14.5px] font-semibold text-[var(--st-ink)]">{supersedes ? `New version of ${supersedes.serviceCode} ${supersedes.requiredModifiers.join(" ")}` : "New rule"}</div>
          {supersedes && <input type="hidden" name="supersedesId" value={supersedes.id} />}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <F label="HCPCS code" error={e.serviceCode}><TextInput name="serviceCode" defaultValue={supersedes?.serviceCode ?? ""} required className="st-mono uppercase" /></F>
            <F label="Required modifiers" hint="Space separated"><TextInput name="requiredModifiers" defaultValue={supersedes?.requiredModifiers.join(" ") ?? ""} placeholder="UC U3" className="st-mono" /></F>
            <F label="Excluded modifiers"><TextInput name="excludedModifiers" defaultValue={supersedes?.excludedModifiers.join(" ") ?? ""} placeholder="UN" className="st-mono" /></F>
            <F label="Unit type"><SelectInput name="unitType" defaultValue={supersedes?.unitType ?? "fifteen_minute"}>{Object.entries(UNIT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectInput></F>
            <F label="Label" error={e.label} className="sm:col-span-2"><TextInput name="label" defaultValue={supersedes?.label ?? ""} required /></F>
            <F label="Effective from" error={e.effectiveFrom}><DateInput name="effectiveFrom" required /></F>
            <F label="Effective to"><DateInput name="effectiveTo" /></F>
            <F label="Source URL" className="sm:col-span-2"><TextInput name="sourceUrl" defaultValue={supersedes?.sourceUrl ?? ""} placeholder="https://mn.gov/dhs/" /></F>
            <F label="Source label" className="sm:col-span-2"><TextInput name="sourceLabel" defaultValue={supersedes?.sourceLabel ?? ""} placeholder="DHS bulletin, date" /></F>
          </div>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-[13.5px] text-[var(--st-ink)]">
            <label className="flex items-center gap-2"><input type="checkbox" name="requiresEvv" value="true" defaultChecked={supersedes?.requiresEvv ?? true} className="size-4 accent-[var(--st-green)]" /> Requires EVV</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="sharedCare" value="true" defaultChecked={supersedes?.sharedCare ?? false} className="size-4 accent-[var(--st-green)]" /> Shared care</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="allowAdditionalModifiers" value="true" defaultChecked={supersedes?.allowAdditionalModifiers ?? true} className="size-4 accent-[var(--st-green)]" /> Extra modifiers still match</label>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2"><GreenButton type="submit" disabled={pending}>{pending ? "Saving…" : "Save rule"}</GreenButton><QuietButton type="button" onClick={close}>Cancel</QuietButton><FormNote state={state} /></div>
        </form>
      )}
      <ul className="mt-3 divide-y divide-[var(--st-line)] rounded-xl ring-1 ring-inset ring-[var(--st-line)]">
        {shown.length === 0 && <li className="px-4 py-3 text-[13.5px] text-[var(--st-ink2)]">No rule matches.</li>}
        {shown.map((r) => (
          <li key={r.id} className="grid gap-x-3 gap-y-1 px-4 py-2.5 text-[14px] sm:grid-cols-[150px_minmax(0,1fr)_auto] sm:items-center">
            <span className="st-mono font-medium text-[var(--st-ink)]">{r.serviceCode} {r.requiredModifiers.join(" ")}{r.excludedModifiers.length ? <span className="font-normal text-[var(--st-ink2)]"> not {r.excludedModifiers.join(" ")}</span> : null}</span>
            <span className="min-w-0">
              <span className="text-[var(--st-ink)]">{r.label}</span>
              <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12.5px] text-[var(--st-ink2)]"><Pill>{UNIT[r.unitType]}</Pill>{r.sharedCare && <Pill>Shared care</Pill>}{!r.requiresEvv && <Pill tone="warn">Exempt</Pill>}<span>From <span className="st-mono">{fmtDate(r.effectiveFrom)}</span>, version <span className="st-mono">{r.version}</span></span></span>
            </span>
            <span className="flex gap-3 text-[13px]"><button type="button" onClick={() => { setAdding(false); setSupersedes(r); }} className="font-medium text-[var(--st-green)] hover:underline">New version</button><button type="button" disabled={tPending} onClick={() => { if (confirm(`Retire ${r.serviceCode} ${r.requiredModifiers.join(" ")}? Visits already classified keep their rule.`)) start(async () => { const x = await retireRuleAction(r.id); if (x.ok) toast.success(x.message); else toast.error(x.message ?? "Failed."); }); }} className="font-medium text-[var(--st-danger)] hover:underline">Retire</button></span>
          </li>
        ))}
      </ul>

      <div className="mt-7 text-[14.5px] font-semibold text-[var(--st-ink)]">Live-in caregivers</div>
      <p className="mt-1 max-w-[65ch] text-[13.5px] text-[var(--st-ink2)]">Only a documented, effective-dated relationship makes a visit exempt. A live-in claim without one is treated as a manual entry.</p>
      <ul className="mt-3 divide-y divide-[var(--st-line)] rounded-xl ring-1 ring-inset ring-[var(--st-line)]">
        {liveIns.length === 0 && <li className="px-4 py-3 text-[13.5px] text-[var(--st-ink2)]">None recorded.</li>}
        {liveIns.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-[14px]">
            <span className="font-medium text-[var(--st-ink)]">{name(staff, r.staffId)}</span><span className="text-[var(--st-ink2)]">lives with</span><span className="font-medium text-[var(--st-ink)]">{name(people, r.personId)}</span>
            <span className="st-mono text-[13px] text-[var(--st-ink2)]">{fmtDate(r.effectiveFrom)}{r.effectiveTo ? ` to ${fmtDate(r.effectiveTo)}` : ", open"}</span>
            {!r.effectiveTo && <button type="button" disabled={tPending} onClick={() => { const d = window.prompt("End date (YYYY-MM-DD)", new Date().toISOString().slice(0, 10)); if (d) start(async () => { const x = await endLiveInAction(r.id, d); if (x.ok) toast.success(x.message); else toast.error(x.message ?? "Failed."); }); }} className="ml-auto text-[13px] font-medium text-[var(--st-danger)] hover:underline">End</button>}
          </li>
        ))}
      </ul>
      <form action={liAction} className="mt-3 grid gap-3 rounded-xl bg-[var(--st-canvas)] p-4 ring-1 ring-inset ring-[var(--st-line)] sm:grid-cols-2 xl:grid-cols-4">
        <F label="Caregiver"><SelectInput name="staffId" required>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectInput></F>
        <F label="Client"><SelectInput name="personId" required>{people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</SelectInput></F>
        <F label="From"><DateInput name="effectiveFrom" required /></F>
        <F label="To"><DateInput name="effectiveTo" /></F>
        <F label="Documentation" hint="Where the signed live-in documentation is filed" className="sm:col-span-2" error={liState.errors?.documentationRef}><TextInput name="documentationRef" required placeholder="Personnel file, live-in attestation" /></F>
        <F label="Note"><TextInput name="note" /></F>
        <div className={cx("flex items-end")}><QuietButton type="submit" disabled={liPending} className="h-10 w-full">Record live-in</QuietButton></div>
      </form>
    </SplitRow>
  );
}
