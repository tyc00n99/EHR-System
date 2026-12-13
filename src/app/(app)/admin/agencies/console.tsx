"use client";

import { useActionState, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button, Checkbox, Field, Input, Select } from "@/components/kit";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { createAgencyAction, createCustomerAction, grantPlatformAdminAction, reissueInviteAction, setAgencyStatusAction, startSubscriptionAction, type CreateAgencyState } from "./actions";

/** A link shown once, with a Copy button. Only its hash is stored, so it cannot be shown again. */
function OneTimeLink({ link }: { link: string }) {
  return (
    <div className="mt-3 rounded-lg border border-line bg-panel p-3">
      <div className="mb-2 text-[13px] text-muted-foreground">Email is not set up, so copy this invite link and send it yourself. It works once, for 7 days, and will not be shown again.</div>
      <div className="flex items-center gap-2">
        <Input readOnly value={link} onFocus={(e) => e.currentTarget.select()} className="font-[family-name:var(--font-plex-mono)] text-[13px]" />
        <Button type="button" variant="secondary" onClick={() => navigator.clipboard.writeText(link).then(() => toast.success("Invite link copied."))}>Copy</Button>
      </div>
    </div>
  );
}

export function CreateAgency({ stripeOn, emailOn }: { stripeOn: boolean; emailOn: boolean }) {
  const [open, setOpen] = useState(false);
  // Each finished agency bumps the round, which remounts the form with a clean state.
  const [round, setRound] = useState(0);
  return (
    <>
      <Button onClick={() => setOpen(true)}>+ Create agency</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-none md:w-[640px]">
          <DialogHeader>
            <DialogTitle>Create agency</DialogTitle>
            <DialogDescription>The agency, its Minnesota EVV defaults, a biweekly pay schedule and its first admin are created together. If any step fails, nothing is saved.</DialogDescription>
          </DialogHeader>
          <CreateAgencyForm key={round} stripeOn={stripeOn} emailOn={emailOn} onCancel={() => setOpen(false)} onDone={() => { setOpen(false); setRound((r) => r + 1); }} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function CreateAgencyForm({ stripeOn, emailOn, onCancel, onDone }: { stripeOn: boolean; emailOn: boolean; onCancel: () => void; onDone: () => void }) {
  const [state, action, pending] = useActionState<CreateAgencyState, FormData>(createAgencyAction, {});
  if (state.ok) return <Created state={state} onClose={onDone} />;
  return (
    <form action={action} className="grid gap-4 md:grid-cols-6">
      <Field label="Legal name" className="md:col-span-6"><Input name="name" required autoFocus placeholder="Northstar Home Supports LLC" /></Field>
      <Field label="EIN" className="md:col-span-2"><Input name="taxId" required inputMode="numeric" placeholder="12-3456789" /></Field>
      <Field label="NPI" className="md:col-span-2"><Input name="npi" inputMode="numeric" placeholder="10 digits" /></Field>
      <Field label="UMPI" className="md:col-span-2"><Input name="umpi" placeholder="Optional" /></Field>
      <Field label="Street address" className="md:col-span-6"><Input name="address1" /></Field>
      <Field label="City" className="md:col-span-3"><Input name="city" /></Field>
      <Field label="State" className="md:col-span-1"><Input value="MN" readOnly disabled /></Field>
      <Field label="ZIP" className="md:col-span-2"><Input name="zip" inputMode="numeric" /></Field>
      <Field label="First admin's email" className="md:col-span-4" hint={emailOn ? "We email a set-password link." : "Email is off: you will get a link to copy."}><Input name="adminEmail" type="email" required /></Field>
      <Field label="Username" className="md:col-span-2" hint="Optional"><Input name="adminUsername" autoComplete="off" /></Field>
      <Field label="Bill per" className="md:col-span-3">
        <Select name="billingMetric" defaultValue="active_clients">
          <option value="active_clients">Active client</option>
          <option value="active_caregivers">Active caregiver</option>
        </Select>
      </Field>
      <Field label="Free trial" className="md:col-span-3">
        <Select name="trialDays" defaultValue="0">
          <option value="0">No trial</option>
          <option value="14">14 days</option>
          <option value="30">30 days</option>
          <option value="60">60 days</option>
        </Select>
      </Field>
      <div className="md:col-span-6">
        <Checkbox name="createStripe" defaultChecked={stripeOn} disabled={!stripeOn} label={stripeOn ? "Create the Stripe customer now" : "Stripe customer (Stripe is not configured)"} className="px-0" />
      </div>
      {state.message && <div className="text-[13px] text-danger md:col-span-6">{state.message}</div>}
      <div className="flex justify-end gap-2 md:col-span-6">
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button type="submit" disabled={pending}>{pending ? "Creating…" : "Create agency"}</Button>
      </div>
    </form>
  );
}

function Created({ state, onClose }: { state: CreateAgencyState; onClose: () => void }) {
  return (
    <div>
      <p className="text-[14px]">
        <strong>{state.agencyName}</strong> is ready.{" "}
        {state.emailed ? <>An invite went to {state.adminEmail}.</> : <>The first admin is {state.adminEmail}.</>}
        {state.stripe === "created" && " The Stripe customer is created; start the subscription from the list."}
        {state.stripe === "failed" && " Stripe refused the customer; try again from the list."}
      </p>
      {state.inviteLink && <OneTimeLink link={state.inviteLink} />}
      <div className="mt-4 flex justify-end"><Button onClick={onClose}>Done</Button></div>
    </div>
  );
}

type Row = { id: string; name: string; status: string; hasCustomer: boolean; hasSubscription: boolean; pendingAdminId: string | null };

export function AgencyActions({ agency, isOwn, stripeOn }: { agency: Row; isOwn: boolean; stripeOn: boolean }) {
  const [pending, start] = useTransition();
  const [link, setLink] = useState<string | null>(null);
  const run = (fn: () => Promise<{ ok: boolean; message?: string }>, done: string) =>
    start(async () => {
      const r = await fn();
      if (r.ok) toast.success(r.message ?? done);
      else toast.error(r.message ?? "That did not work.");
    });
  const suspended = agency.status === "suspended";
  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {stripeOn && !agency.hasCustomer && <Button variant="secondary" disabled={pending} onClick={() => run(() => createCustomerAction(agency.id), "Stripe customer created.")}>Stripe customer</Button>}
      {stripeOn && agency.hasCustomer && !agency.hasSubscription && <Button variant="secondary" disabled={pending} onClick={() => run(() => startSubscriptionAction(agency.id), "Subscription started.")}>Start subscription</Button>}
      {agency.pendingAdminId && (
        <Button
          variant="secondary"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await reissueInviteAction(agency.pendingAdminId!);
              if (!r.ok) toast.error(r.message ?? "Could not make a new invite.");
              else if (r.emailed) toast.success("A new invite was emailed. Earlier links no longer work.");
              else setLink(r.link ?? null);
            })
          }
        >
          New invite
        </Button>
      )}
      {!isOwn && (
        <Button
          variant={suspended ? "secondary" : "ghost"}
          disabled={pending}
          onClick={() => {
            if (!suspended && !window.confirm(`Suspend ${agency.name}? Every login there stops at the "Account suspended" screen until you reactivate it.`)) return;
            run(() => setAgencyStatusAction(agency.id, suspended ? "active" : "suspended"), suspended ? "Reactivated." : "Suspended.");
          }}
        >
          {suspended ? "Reactivate" : "Suspend"}
        </Button>
      )}
      <Dialog open={link !== null} onOpenChange={(o) => { if (!o) setLink(null); }}>
        <DialogContent className="sm:max-w-none md:w-[560px]">
          <DialogHeader><DialogTitle>New invite for {agency.name}</DialogTitle></DialogHeader>
          {link && <OneTimeLink link={link} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function PlatformAccess() {
  const [email, setEmail] = useState("");
  const [pending, start] = useTransition();
  const submit = (on: boolean) =>
    start(async () => {
      const r = await grantPlatformAdminAction(email, on);
      if (r.ok) { toast.success(on ? "Platform access granted." : "Platform access removed."); setEmail(""); }
      else toast.error(r.message ?? "That did not work.");
    });
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field label="Login email" className="min-w-60 flex-1"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Button disabled={pending || !email} onClick={() => submit(true)}>Grant</Button>
      <Button variant="ghost" disabled={pending || !email} onClick={() => submit(false)}>Remove</Button>
    </div>
  );
}
