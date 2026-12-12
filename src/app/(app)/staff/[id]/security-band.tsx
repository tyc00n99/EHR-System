"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { fmtDateNum } from "@/lib/format";
import type { SecuritySummary } from "@/lib/staff-auth/service";
import { biometricLabel, cap, cancelled, registerNow, registerOptions, remember } from "@/lib/staff-auth/browser";
import { forgetTrustedAction, newRecoveryCodesAction, removePasskeyAction, resetTwoStepAction } from "../security-actions";
import { BTN_QUIET, Tag } from "./ui";

const BOX = "rounded-[12px] bg-[#F6F6F7] px-5 py-4 shadow-[0_1px_3px_rgba(15,23,42,0.04),0_0_0_1px_rgba(15,23,42,0.05)]";
const LINK = "text-[14px] font-medium text-clay-text hover:underline underline-offset-[3px] disabled:opacity-50";
const day = (iso: string) => fmtDateNum(iso.slice(0, 10));

/** Sign-in security on the staff record's Login tab (Dec 12, 2026). */
export function SecurityBand({ userId, staffId, firstName, isSelf, s }: { userId: string; staffId: string; firstName: string; isSelf: boolean; s: SecuritySummary }) {
  const [pending, start] = useTransition();
  const [codes, setCodes] = useState<string[] | null>(null);
  const run = (fn: () => Promise<{ ok: boolean; message: string; codes?: string[] }>) =>
    start(async () => {
      const r = await fn();
      if (r.ok) toast.success(r.message); else toast.error(r.message);
      if (r.ok && r.codes) setCodes(r.codes);
    });

  const addDevice = () => start(async () => {
    const word = biometricLabel();
    try {
      const o = await registerOptions();
      if (!o.ok || !o.options) { toast.error(o.message ?? "Couldn't start setup."); return; }
      const r = await registerNow(o.options);
      if (!r.ok) { toast.error(r.message ?? `${cap(word)} could not be set up.`); return; }
      remember(r.name ?? firstName);
      toast.success(`${cap(word)} is on for this device.`);
      window.location.reload();
    } catch (e) {
      if (!cancelled(e)) toast.error(`${cap(word)} could not be set up on this device.`);
    }
  });

  return (
    <div className={cx(BOX, "divide-y divide-[#EDEBEA] py-1")}>
      <Row
        title="Face ID and passkeys"
        body={s.passkeys.length === 0
          ? (isSelf ? "None yet. Add this device to skip the password next time." : `${firstName} hasn't set up Face ID. EVVora offers it after their next sign-in on a phone or Mac.`)
          : null}
        action={isSelf ? <button type="button" disabled={pending} onClick={addDevice} className={LINK}>Add this device</button> : null}
      >
        {s.passkeys.length > 0 && (
          <ul className="mt-1.5 space-y-1">
            {s.passkeys.map((k) => (
              <li key={k.id} className="flex items-center justify-between gap-3 text-[14px] text-[#46413C]">
                <span className="min-w-0">
                  <span className="font-medium text-[#1A1816]">{k.label ?? "Device"}</span>, added {day(k.createdAt)}{k.lastUsedAt ? `, last used ${day(k.lastUsedAt)}` : ""}
                </span>
                <button type="button" disabled={pending} className="shrink-0 text-[14px] font-medium text-[#A62B2B] hover:underline underline-offset-[3px]"
                  onClick={() => { if (confirm(`Remove ${k.label ?? "this device"}? It will sign in with the password again.`)) run(() => removePasskeyAction(userId, k.id, staffId)); }}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </Row>

      <Row
        title="Two-step verification"
        tag={s.twoStepOn ? <Tag tone="ok">On</Tag> : s.required ? <Tag tone="warn">Set up at next sign-in</Tag> : <Tag tone="muted">Off</Tag>}
        body={s.twoStepOn
          ? `Authenticator app since ${day(s.twoStepSince!)}. ${s.recoveryLeft} of 8 recovery codes left.`
          : s.required ? `Required for this role. ${firstName} sets it up the next time they sign in with a password.` : "Optional for caregivers. Face ID already counts as two steps."}
        action={
          <div className="flex flex-col items-end gap-1.5">
            {isSelf && s.twoStepOn && <button type="button" disabled={pending} onClick={() => { if (confirm("Make new recovery codes? The old ones stop working.")) run(() => newRecoveryCodesAction(userId, staffId)); }} className={LINK}>New recovery codes</button>}
            {!isSelf && s.twoStepOn && <button type="button" disabled={pending} onClick={() => { if (confirm(`Reset two-step for ${firstName}? Use this when they lost their phone. They set it up again at their next sign-in.`)) run(() => resetTwoStepAction(userId, staffId)); }} className={cx(LINK, "text-[#A62B2B]")}>Reset for a lost phone</button>}
          </div>
        }
      >
        {codes && (
          <div className="mt-3 rounded-[10px] bg-white p-4 shadow-[0_0_0_1px_rgba(15,23,42,0.06)]">
            <div className="text-[13.5px] text-[#68625A]">Save these now. You won&apos;t see them again.</div>
            <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-[14px] tracking-[0.04em] text-[#1A1816]">{codes.map((c) => <div key={c}>{c}</div>)}</div>
            <button type="button" className={cx(BTN_QUIET, "mt-3")} onClick={async () => { await navigator.clipboard.writeText(codes.join("\n")).catch(() => {}); toast.success("Copied."); }}>Copy</button>
          </div>
        )}
      </Row>

      <Row
        title="Trusted computers"
        body={s.trusted.length === 0
          ? "None. Every sign-in asks for the code."
          : `${s.trusted.length} ${s.trusted.length === 1 ? "computer skips" : "computers skip"} the code (${s.trusted.map((t) => t.label ?? "a browser").join(", ")}) until ${day(s.trusted.map((t) => t.expiresAt).sort().at(-1)!)}.`}
        action={s.trusted.length > 0 ? <button type="button" disabled={pending} onClick={() => run(() => forgetTrustedAction(userId, staffId))} className={LINK}>Forget all</button> : null}
      />
    </div>
  );
}

function Row({ title, tag, body, action, children }: { title: string; tag?: React.ReactNode; body?: string | null; action?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3.5">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-[15px] font-semibold text-[#1A1816]">{title}{tag}</div>
        {body && <div className="mt-0.5 text-[14px] text-[#68625A]">{body}</div>}
        {children}
      </div>
      {action && <div className="shrink-0 pt-0.5">{action}</div>}
    </div>
  );
}
