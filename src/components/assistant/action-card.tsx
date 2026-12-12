"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Check, Lock } from "lucide-react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { executeApprovedAction } from "@/app/(app)/assistant/actions";
import type { AssistantActionProposal } from "@/lib/ai/assistant/types";

/**
 * Agent 2.0 action cards (Dec 12, 2026, Tycoon's mockups): a kicker, a title, a badge on the right,
 * the evidence, and a lock footer that says what the button does and that it is logged. Nothing
 * happens until the person presses the primary button; the server re-checks every rule then.
 * `onApproved` runs only after the server says it worked: the answer's Loona nods on it.
 */

const IDENT = "font-[family-name:var(--font-plex-mono),ui-monospace,monospace] [font-variant-numeric:tabular-nums_slashed-zero]";
const PRIMARY = "inline-flex h-8 items-center rounded-[8px] bg-[#231F1D] px-3.5 text-[13.5px] font-medium text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#352F2C] active:scale-[0.97] disabled:opacity-50";
const SECONDARY = "inline-flex h-8 items-center rounded-[8px] border border-[#E2E0DC] bg-white px-3 text-[13.5px] font-medium text-[#1A1816] transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#F6F6F7] active:scale-[0.97] disabled:opacity-50";

type Tone = "clay" | "danger" | "warn";
const KICKER: Record<Tone, string> = { clay: "text-[#B85A3F]", danger: "text-[#A62B2B]", warn: "text-[#9A5B13]" };
const BADGE: Record<Tone, string> = { clay: "bg-[#FCF6EC] text-[#9A5B13]", danger: "bg-[#FBF1F1] text-[#A62B2B]", warn: "bg-[#FCF6EC] text-[#9A5B13]" };

export function ActionCard({ action, onApproved }: { action: AssistantActionProposal; onApproved: () => void }) {
  const [state, setState] = useState<"open" | "busy" | "done" | "dismissed">("open");
  const [result, setResult] = useState<string | null>(null);

  const run = async (input: Parameters<typeof executeApprovedAction>[0]) => {
    setState("busy");
    try {
      const r = await executeApprovedAction(input);
      if (r.ok) { setState("done"); setResult(r.message); onApproved(); toast.success(r.message); }
      else { setState("open"); toast.error(r.message); }
    } catch {
      setState("open");
      toast.error("That did not go through. Nothing was changed.");
    }
  };

  if (state === "dismissed") return <p className="text-[13.5px] text-[#8C857D]">Dismissed. Nothing was changed.</p>;
  const busy = state === "busy";
  const done = state === "done";

  switch (action.kind) {
    case "cover_shift": {
      const n = action.eligible;
      return (
        <Shell tone="clay" kicker="Action card, open shift cover" title={`${action.client} (${action.service})`} sub={[action.when, action.place].filter(Boolean).join(", ")} badge={done ? null : "Awaiting approval"}
          lock="Guardrails re-checked on approval, logged to Audit" done={done ? result : null}
          buttons={<>
            <button type="button" className={SECONDARY} disabled={busy} onClick={() => setState("dismissed")}>Dismiss</button>
            {n > 0 && <button type="button" className={PRIMARY} disabled={busy} onClick={() => run({ kind: "cover_shift", confirmed: true, shiftId: action.shiftId })}>Offer to all {n} DSP{n === 1 ? "" : "s"}</button>}
          </>}>
          {action.candidates.length ? (
            <ul className="space-y-2">
              {action.candidates.map((c) => (
                <li key={c.staffId} className="grid grid-cols-[1fr_auto] items-center gap-3 rounded-[10px] border border-[#ECEAE6] px-3 py-2.5 sm:grid-cols-[minmax(0,1.4fr)_5rem_minmax(0,1fr)_auto]">
                  <span className="flex min-w-0 items-center gap-2.5 text-[14px] font-medium text-[#1A1816]"><span className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-[#EEF5F1] text-[#2F6B4F]"><Check className="size-3" strokeWidth={2.5} /></span><span className="truncate">{c.name}</span></span>
                  <span className="hidden text-[13.5px] text-[#46413C] [font-variant-numeric:tabular-nums] sm:block">{fmtHours(c.weekHours)}h / 40h</span>
                  <span className={cx("hidden text-[13.5px] sm:block", c.tight ? "text-[#9A5B13]" : c.away != null && c.away <= 15 ? "font-medium text-[#2F6B4F]" : "text-[#68625A]")}>{c.tight ?? (c.away != null ? `${c.away} min away` : "Drive time unknown")}</span>
                  <button type="button" className={SECONDARY} disabled={busy || done} onClick={() => run({ kind: "cover_shift", confirmed: true, shiftId: action.shiftId, staffId: c.staffId })}>Assign</button>
                </li>
              ))}
            </ul>
          ) : <p className="text-[14px] text-[#46413C]">Nobody on the care team is oriented, free and under 40 hours for this shift.</p>}
        </Shell>
      );
    }

    case "stage_corrected_claim":
      return (
        <Shell tone="danger" kicker={`835 denial fix, ${action.claimLabel}`} title={`Stage corrected claim, ${action.client} (${action.amount})`} badge={action.codes.length ? action.codes.join(" ") : "Denied"}
          lock="Stages in the Waystar queue, never auto-submits" done={done ? result : null}
          buttons={<>
            {action.appealHref && <Link href={action.appealHref} className={SECONDARY}>Appeal letter</Link>}
            <button type="button" className={PRIMARY} disabled={busy} onClick={() => run({ kind: "stage_corrected_claim", confirmed: true, claimId: action.claimId, remittanceClaimId: action.remittanceClaimId })}>Stage corrected claim</button>
          </>}>
          <p className="text-[14px] leading-6 text-[#46413C]">
            {action.matched && <>Matched <span className={cx(IDENT, "text-[13px] font-medium text-[#1A1816]")}>{action.matched}</span>. </>}{action.reason}
          </p>
        </Shell>
      );

    case "return_held_note":
      return <ReturnNote action={action} busy={busy} done={done ? result : null} onDismiss={() => setState("dismissed")} onReturn={(message) => run({ kind: "return_held_note", confirmed: true, visitId: action.visitId, message })} />;

    case "send_signing_codes": {
      const textable = action.clients.filter((c) => c.textable).length;
      const n = action.clients.length;
      return (
        <Shell tone="clay" kicker="Bulk action, visit signing codes" title={`Text visit signing codes (${n} client${n === 1 ? "" : "s"})`}
          sub={textable === n ? "Mobile numbers on file, ready to text" : `${textable} of ${n} can be texted; read the rest out from each record`} badge={done ? null : `${n} pending`}
          lock="Issues fresh 6-digit codes, logged to Audit" done={done ? result : null}
          buttons={<>
            <button type="button" className={SECONDARY} disabled={busy} onClick={() => setState("dismissed")}>Cancel</button>
            <button type="button" className={PRIMARY} disabled={busy} onClick={() => run({ kind: "send_signing_codes", confirmed: true, personIds: action.clients.map((c) => c.personId) })}>{textable === n ? `Send all ${n} SMS codes` : `Issue ${n} codes`}</button>
          </>}>
          <ul className="flex flex-wrap gap-2">
            {action.clients.map((c) => (
              <li key={c.personId} className="inline-flex items-center gap-2 rounded-[8px] border border-[#ECEAE6] px-2.5 py-1.5 text-[13.5px]">
                <span className="font-medium text-[#1A1816]">{c.name}</span>
                {c.phone && c.textable ? <span className={cx(IDENT, "text-[12.5px] text-[#68625A]")}>{fmtPhone(c.phone)}</span> : <span className="text-[12.5px] text-[#9A5B13]">{c.phone ? "no text consent" : "no mobile"}</span>}
              </li>
            ))}
          </ul>
        </Shell>
      );
    }

    case "send_message":
      return <SendMessage action={action} busy={busy} done={done ? result : null} onDismiss={() => setState("dismissed")} onSend={(body) => run({ kind: "send_message", confirmed: true, recipientUserId: action.recipientUserId, body })} />;
  }
}

function ReturnNote({ action, busy, done, onDismiss, onReturn }: { action: Extract<AssistantActionProposal, { kind: "return_held_note" }>; busy: boolean; done: string | null; onDismiss: () => void; onReturn: (message: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState(action.message);
  const n = action.problems.length;
  return (
    <Shell tone="warn" kicker={`Documentation review, ${action.client}`} title={`Return held note to ${action.caregiver} (${action.when})`} badge={n ? `${n} item${n === 1 ? "" : "s"} missing` : null}
      lock="Sends directly via EVVora Messages" done={done}
      buttons={<>
        <button type="button" className={SECONDARY} disabled={busy} onClick={() => (editing ? setEditing(false) : setEditing(true))}>{editing ? "Done editing" : "Edit message"}</button>
        <button type="button" className={SECONDARY} disabled={busy} onClick={onDismiss}>Dismiss</button>
        <button type="button" className={PRIMARY} disabled={busy || message.trim().length < 10} onClick={() => onReturn(message)}>Return to {action.caregiverFirst}</button>
      </>}>
      {n > 0 && <ul className="mb-3 flex flex-wrap gap-2">{action.problems.map((p) => <li key={p} className="rounded-[6px] bg-[#FCF6EC] px-2 py-1 text-[12.5px] font-medium text-[#9A5B13]">{p}</li>)}</ul>}
      {editing
        ? <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} aria-label="Message to the caregiver" className="own-focus block w-full resize-y rounded-[10px] border border-[#E2E0DC] bg-white px-3 py-2 text-[14px] leading-6 text-[#1A1816] outline-none focus:border-[#B85A3F]" />
        : <p className="rounded-[10px] border border-[#ECEAE6] bg-[#FAFAF9] px-3 py-2 text-[14px] leading-6 text-[#1A1816]">&ldquo;{message}&rdquo;</p>}
    </Shell>
  );
}

function SendMessage({ action, busy, done, onDismiss, onSend }: { action: Extract<AssistantActionProposal, { kind: "send_message" }>; busy: boolean; done: string | null; onDismiss: () => void; onSend: (body: string) => void }) {
  const [body, setBody] = useState(action.body);
  return (
    <Shell tone="clay" kicker="EVVora Messages" title={`Message to ${action.recipient}`} badge={null} lock="Sends in EVVora Messages, logged to Audit" done={done}
      buttons={<>
        <button type="button" className={SECONDARY} disabled={busy} onClick={onDismiss}>Dismiss</button>
        <button type="button" className={PRIMARY} disabled={busy || !body.trim()} onClick={() => onSend(body)}>Send message</button>
      </>}>
      <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} disabled={Boolean(done)} aria-label={`Message to ${action.recipient}`} className="own-focus block w-full resize-y rounded-[10px] border border-[#ECEAE6] bg-[#FAFAF9] px-3 py-2 text-[14px] leading-6 text-[#1A1816] outline-none focus:border-[#B85A3F] focus:bg-white" />
    </Shell>
  );
}

function Shell({ tone, kicker, title, sub, badge, lock, buttons, done, children }: { tone: Tone; kicker: string; title: string; sub?: string; badge: string | null; lock: string; buttons: ReactNode; done: string | null; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-[14px] border border-[#E7E5E1] bg-white shadow-[0_1px_2px_rgba(24,22,21,0.04)]">
      <header className="flex items-start gap-3 border-b border-[#F0EEEA] px-4 py-3.5">
        <div className="min-w-0 flex-1">
          <div className={cx("text-[11px] font-semibold uppercase tracking-[0.1em]", KICKER[tone])}>{kicker}</div>
          <div className="mt-1 text-[15.5px] font-semibold text-[#1A1816]">{title}</div>
          {sub && <div className="mt-0.5 text-[13.5px] text-[#68625A]">{sub}</div>}
        </div>
        {badge && <span className={cx("shrink-0 rounded-full px-2.5 py-1 text-[12px] font-semibold", BADGE[tone])}>{badge}</span>}
      </header>
      <div className="px-4 py-3.5">{children}</div>
      <footer className="flex flex-wrap items-center gap-2 border-t border-[#F0EEEA] bg-[#FAFAF9] px-4 py-2.5">
        {done
          ? <span className="flex items-center gap-2 text-[13.5px] font-medium text-[#2F6B4F]"><Check className="size-4" />{done}</span>
          : <>
            <span className="mr-auto flex items-center gap-1.5 text-[12.5px] text-[#68625A]"><Lock className="size-3.5" />{lock}</span>
            {buttons}
          </>}
      </footer>
    </section>
  );
}

const fmtHours = (h: number) => (Number.isInteger(h) ? String(h) : h.toFixed(1));
function fmtPhone(p: string) {
  const d = p.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p;
}
