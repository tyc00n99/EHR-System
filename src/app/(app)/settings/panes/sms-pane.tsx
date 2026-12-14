"use client";

import Link from "next/link";
import { useState } from "react";
import { ConnStrip } from "../conn-strip";
import type { ServiceStatus } from "../service-status";
import { Fact, Pill, SplitRow, TextInput } from "../ui";

export interface ConsentRow { id: string; name: string; hasMobile: boolean; consent: boolean }

/**
 * SMS Notifications (Dec 14, 2026). Twilio keys and the BAA flag are environment variables; the
 * message wording, the 7-day rotation and the intake text are fixed rules in lib/sms.ts and
 * lib/client-code.ts, shown here as they are. Consent is changed on each client record.
 */
export function SmsPane({ status, preview, rotationDays, baaSigned, keysSet, clients }: { status: ServiceStatus; preview: string; rotationDays: number; baaSigned: boolean; keysSet: boolean; clients: ConsentRow[] }) {
  const [q, setQ] = useState("");
  const shown = clients.filter((c) => !q.trim() || c.name.toLowerCase().includes(q.trim().toLowerCase()));
  const consenting = clients.filter((c) => c.consent && c.hasMobile).length;
  return (
    <>
      <SplitRow id="sms-connection" title="Twilio Connection" description="Texts a client their signing code. Nothing else is ever sent by text.">
        <ConnStrip service="sms" title="Twilio SMS" initial={status}
          description={status.tone === "ok" ? "Texting is on. Codes go only to clients who agreed and have a mobile number." : "Texting is off. Codes are read out from the client record and listed in the review queue."}
          meta={<>
            <span>API keys <span className="font-medium text-[var(--st-ink)]">{keysSet ? "Set" : "Missing"}</span></span>
            <span>BAA on file <span className="font-medium text-[var(--st-ink)]">{baaSigned ? "Yes" : "No"}</span></span>
            <span>Clients reachable <span className="st-mono font-medium text-[var(--st-ink)]">{consenting} of {clients.length}</span></span>
          </>} />
      </SplitRow>

      <SplitRow id="sms-policy" title="Delivery Policy" description="The only message EVVora sends, and when it goes out.">
        <div className="rounded-xl bg-[var(--st-canvas)] p-4 ring-1 ring-inset ring-[var(--st-line)]">
          <div className="text-[12px] font-semibold uppercase tracking-[0.05em] text-[var(--st-ink2)]">Message preview</div>
          <div className="mt-2 max-w-[42ch] rounded-2xl rounded-bl-md bg-[var(--st-sheet)] px-3.5 py-2.5 text-[14px] leading-[1.45] text-[var(--st-ink)] shadow-[0_1px_2px_rgba(26,24,22,0.06)] ring-1 ring-inset ring-[var(--st-line)]">{preview}</div>
          <p className="mt-2 text-[12.5px] text-[var(--st-ink2)]">Sample name and code. The real code is never stored in readable form outside the encrypted reference.</p>
        </div>
        <div className="mt-4">
          <Fact title="Code rotation" right={<Pill><span className="st-mono">Every {rotationDays} days</span></Pill>}>A weekly job replaces each active client&apos;s code and texts the new one. Without texting, codes are not rotated.</Fact>
          <Fact title="Text on intake" right={<Pill tone={status.tone === "ok" ? "ok" : "neutral"} dot>{status.tone === "ok" ? "On" : "Off"}</Pill>}>A new client gets their first code by text when texting is on and they agreed.</Fact>
          <Fact title="BAA gate" right={<Pill tone={baaSigned ? "ok" : "warn"} dot>{baaSigned ? "Signed" : "Required"}</Pill>}>Texting stays off until TWILIO_BAA_SIGNED is set in Vercel after the Twilio BAA is signed.</Fact>
        </div>
      </SplitRow>

      <SplitRow id="sms-consent" title="Client SMS Consent" description="Who can receive a code by text. Change consent on the client record, next to the phone number." last>
        <div className="flex flex-wrap items-center gap-2">
          <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter clients" aria-label="Filter clients" className="h-9 max-w-xs flex-1" />
          <span className="st-mono text-[13px] text-[var(--st-ink2)]">{consenting} reachable</span>
        </div>
        <ul className="mt-3 divide-y divide-[var(--st-line)] rounded-xl ring-1 ring-inset ring-[var(--st-line)]">
          {shown.length === 0 && <li className="px-4 py-3 text-[13.5px] text-[var(--st-ink2)]">{clients.length ? "No client matches." : "No active clients."}</li>}
          {shown.map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-4 py-2.5 text-[14px]">
              <Link href={`/clients/${c.id}?tab=profile`} className="min-w-0 flex-1 truncate font-medium text-[var(--st-ink)] hover:underline">{c.name}</Link>
              {!c.hasMobile ? <Pill tone="neutral">No mobile number</Pill> : c.consent ? <Pill tone="ok" dot>Agreed</Pill> : <Pill tone="warn" dot>No consent</Pill>}
            </li>
          ))}
        </ul>
      </SplitRow>
    </>
  );
}
