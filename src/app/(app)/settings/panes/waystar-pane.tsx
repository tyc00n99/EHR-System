"use client";

import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import type { ActionState } from "@/lib/validation";
import { ConnStrip } from "../conn-strip";
import { useFormDirty } from "../dirty";
import type { ServiceStatus } from "../service-status";
import { saveBillingProviderAction, saveMcoBillingAction, savePayerRouteAction } from "../waystar-actions";
import { F, Fact, FormNote, GreenButton, Pill, QuietButton, SplitRow, TextInput, Toggle } from "../ui";

export interface WaystarEnv { mock: boolean; environment: string; host: string | null; port: number | null; inboundDir: string | null; outboundDir: string | null; submitterId: string; receiverId: string; submissionEnabled: boolean; credentialsSet: boolean }
export interface WaystarProvider { legalName: string; npi: string | null; taxonomy: string | null; payToAddress1: string | null; payToCity: string | null; payToState: string | null; payToZip: string | null }
export interface McoBilling { on: boolean; plans: { id: string; name: string; active: boolean }[] }
export interface WaystarPayerRow { id: string; name: string; kind: string; rowPayerId: string | null; routed: string; verified: boolean; profileFound: boolean }

const SECTION = "Waystar Billing";

function useToast(state: ActionState, onOk?: () => void) {
  useEffect(() => { if (state.ok) { toast.success(state.message ?? "Saved."); onOk?.(); } else if (state.message && !state.errors) toast.error(state.message); }, [state, onOk]);
}

const Env = ({ label, value }: { label: string; value: string | null }) => (
  <F label={label} hint="Set in Vercel">
    <div className="st-mono flex h-10 items-center rounded-lg bg-[var(--st-canvas)] px-3 text-[14px] text-[var(--st-ink)] ring-1 ring-inset ring-[var(--st-line)]">{value || <span className="text-[var(--st-hint)]">Not set</span>}</div>
  </F>
);

/**
 * Waystar Billing (Dec 14, 2026). The SFTP endpoint, credentials and live switch are environment
 * variables, shown read-only so nothing secret is ever sent to the browser; the billing provider and
 * the payer routes are the agency's own rows and save through audited actions.
 */
export function WaystarPane({ status, env, provider, payers, mco }: { status: ServiceStatus; env: WaystarEnv; provider: WaystarProvider; payers: WaystarPayerRow[]; mco: McoBilling }) {
  return (
    <>
      <SplitRow id="waystar-connection" title="SFTP Connection" description="837P claims go out over SFTP; 999, 277CA and 835 files come back every 3 hours.">
        <ConnStrip service="waystar" title="Waystar Clearinghouse" initial={status}
          description={env.mock ? "Mock clearinghouse: claims are built and checked, nothing leaves the server." : "Live Waystar SFTP adapter. It fails closed until every setting is present and live transmission is on."}
          meta={<>
            <span>Environment <span className="font-medium text-[var(--st-ink)]">{env.environment}</span></span>
            <span>Credentials <span className="font-medium text-[var(--st-ink)]">{env.credentialsSet ? "Set" : "Missing"}</span></span>
            <span>Live transmission <span className="font-medium text-[var(--st-ink)]">{env.submissionEnabled ? "On" : "Off"}</span></span>
          </>} />
      </SplitRow>

      <SplitRow id="waystar-provider" title="Endpoint & Billing Provider" description="The SFTP endpoint comes from Vercel. Taxonomy and pay-to address print on every 837P.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Env label="SFTP host" value={env.host} />
          <Env label="Port" value={env.port ? String(env.port) : null} />
          <Env label="Submitter ID" value={env.submitterId || null} />
          <Env label="Receiver ID" value={env.receiverId || null} />
          <Env label="Inbound folder (claims out)" value={env.inboundDir} />
          <Env label="Outbound folder (responses back)" value={env.outboundDir} />
        </div>
        <div className="mt-4">
          <Fact title="Live transmission" right={<Pill tone={env.submissionEnabled ? "ok" : "neutral"} dot>{env.submissionEnabled ? "On" : "Off"}</Pill>}>
            Switched with CLAIMS_SUBMISSION_ENABLED in Vercel, so turning it on is a deliberate deploy, never a stray click.
          </Fact>
        </div>
        <ProviderForm provider={provider} />
      </SplitRow>

      <SplitRow id="waystar-mco" title="Payers" description="Disability waivers (BI, CAC, CADI, DD) and Alternative Care always bill MN DHS through MN-ITS, even when the client has an MCO card.">
        <McoBillingForm mco={mco} />
      </SplitRow>

      <SplitRow id="waystar-payers" title="Payer Routing Table" description="Each payer's Waystar payer ID. Empty uses the ID set in Vercel for that payer; with neither, claims to it are held." last>
        <div className="overflow-hidden rounded-xl ring-1 ring-inset ring-[var(--st-line)]">
          <div className="hidden grid-cols-[minmax(0,1fr)_200px_150px] gap-3 bg-[var(--st-canvas)] px-4 py-2 text-[12px] font-semibold uppercase tracking-[0.05em] text-[var(--st-ink2)] md:grid">
            <span>Payer</span><span>Waystar payer ID</span><span>Status</span>
          </div>
          <ul className="divide-y divide-[var(--st-line)]">
            {payers.length === 0 && <li className="px-4 py-3 text-[13.5px] text-[var(--st-ink2)]">No payers yet. They are created with the first claim run.</li>}
            {payers.map((p) => <PayerRow key={p.id} payer={p} />)}
          </ul>
        </div>
      </SplitRow>
    </>
  );
}

function ProviderForm({ provider }: { provider: WaystarProvider }) {
  const [state, action, pending] = useActionState(saveBillingProviderAction, {});
  const { ref, formKey, markClean } = useFormDirty("waystar-provider", SECTION);
  useToast(state, markClean);
  const e = state.errors ?? {};
  return (
    <form ref={ref} key={formKey} action={action} className="mt-5 grid gap-4 border-t border-[var(--st-line)] pt-5 sm:grid-cols-2">
      <div className="sm:col-span-2 text-[14px] text-[var(--st-ink2)]">Billing provider <span className="font-medium text-[var(--st-ink)]">{provider.legalName}</span>{provider.npi && <>, NPI <span className="st-mono text-[var(--st-ink)]">{provider.npi}</span></>}</div>
      <F label="Taxonomy code" error={e.taxonomy} hint="253Z00000X for in-home supportive care"><TextInput name="taxonomy" defaultValue={provider.taxonomy ?? ""} placeholder="253Z00000X" className="st-mono uppercase" /></F>
      <F label="Pay-to street" error={e.payToAddress1} hint="Only when payments go somewhere else"><TextInput name="payToAddress1" defaultValue={provider.payToAddress1 ?? ""} /></F>
      <F label="Pay-to city" error={e.payToCity}><TextInput name="payToCity" defaultValue={provider.payToCity ?? ""} /></F>
      <div className="grid grid-cols-2 gap-4">
        <F label="State" error={e.payToState}><TextInput name="payToState" defaultValue={provider.payToState ?? ""} maxLength={2} placeholder="MN" className="uppercase" /></F>
        <F label="ZIP" error={e.payToZip}><TextInput name="payToZip" inputMode="numeric" defaultValue={provider.payToZip ?? ""} className="st-mono" /></F>
      </div>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2"><GreenButton type="submit" disabled={pending}>{pending ? "Saving…" : "Save billing provider"}</GreenButton><FormNote state={state} /></div>
    </form>
  );
}

function PayerRow({ payer }: { payer: WaystarPayerRow }) {
  const [state, action, pending] = useActionState(savePayerRouteAction, {});
  const { ref, formKey, markClean } = useFormDirty(`waystar-payer-${payer.id}`, SECTION);
  useToast(state, markClean);
  const badge = !payer.routed ? <Pill tone="danger" dot>Blocked</Pill> : payer.verified ? <Pill tone="ok" dot>Verified</Pill> : <Pill tone="warn" dot>Needs guide check</Pill>;
  return (
    <li className="px-4 py-3">
      <form ref={ref} key={formKey} action={action} className="grid gap-3 md:grid-cols-[minmax(0,1fr)_200px_150px] md:items-center">
        <input type="hidden" name="payerId" value={payer.id} />
        <div className="min-w-0">
          <div className="text-[14px] font-medium text-[var(--st-ink)]">{payer.name}</div>
          <div className="text-[12.5px] text-[var(--st-ink2)]">{payer.kind === "mco" ? "Managed care" : payer.kind === "medicaid_ffs" ? "MN-ITS fee for service" : "Other"}{!payer.rowPayerId && payer.routed ? <>, using <span className="st-mono">{payer.routed}</span> from Vercel</> : ""}</div>
        </div>
        <div className="flex items-center gap-2">
          <TextInput name="clearinghousePayerId" defaultValue={payer.rowPayerId ?? ""} placeholder={payer.routed || "Payer ID"} aria-label={`${payer.name} Waystar payer ID`} className="st-mono h-9 uppercase" />
          <QuietButton type="submit" disabled={pending} className="h-9 px-2.5">Save</QuietButton>
        </div>
        <div className="flex items-center gap-2">{badge}<FormNote state={state} /></div>
      </form>
    </li>
  );
}

function McoBillingForm({ mco }: { mco: McoBilling }) {
  const [state, action, pending] = useActionState(saveMcoBillingAction, {});
  const { ref, formKey, markClean } = useFormDirty("waystar-mco", SECTION);
  useToast(state, markClean);
  const [on, setOn] = useState(mco.on);
  return (
    <form ref={ref} key={formKey} action={action} className="grid gap-3"
      onChange={(e) => { const t = e.target as unknown as HTMLInputElement; if (t.name === "mcoEwBilling") setOn(t.checked); }}>
      <Toggle name="mcoEwBilling" defaultChecked={mco.on} title="Bill Minnesota MCOs directly for Elderly Waiver (MSHO / MSC+)"
        description="Leave this off unless the agency is contracted with a health plan for Elderly Waiver. Off, every claim bills MN DHS." />
      {on && (
        <div className="grid gap-2 sm:grid-cols-2">
          {mco.plans.map((p) => <Toggle key={p.id} compact name={`mco_${p.id}`} defaultChecked={p.active} title={p.name} />)}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3"><GreenButton type="submit" disabled={pending}>{pending ? "Saving…" : "Save payers"}</GreenButton><FormNote state={state} /></div>
    </form>
  );
}
