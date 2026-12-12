"use client";

import { type FormEvent, startTransition, useActionState, useRef, useState } from "react";
import s from "../login.module.css";
import { cancelTwoStepAction, confirmSetupAction, type TwoStepState, verifyTwoStepAction } from "./actions";

const TITLE = "mt-3 text-center font-display text-[27px] font-medium leading-[1.15] tracking-[-0.025em]";
const SUB = "mt-1.5 text-center text-[13.5px] leading-[1.45] text-[#6E6A75]";
const CTA = `${s.cta} mt-4 h-[44px] w-full rounded-[10px] border border-transparent text-[14px] font-medium text-white disabled:opacity-60`;
const QUIET = "text-[13px] font-[450] text-[#6E6A75] hover:text-[#17131D] hover:underline underline-offset-[3px]";
const FIELD = `${s.control} ${s.field} flex h-[42px] items-center rounded-[10px] border border-[#17131D]/[0.11] bg-white`;

function Shield() {
  return (
    <div className="mx-auto mt-5 grid size-[46px] place-items-center rounded-[14px] bg-[rgba(155,124,246,0.12)]">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#17131D" strokeWidth="1.6" strokeLinejoin="round" aria-hidden>
        <path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z" />
        <path d="M9 12l2 2 4-4" strokeLinecap="round" />
      </svg>
    </div>
  );
}

/** Six boxes drawn over one real input, so paste and the phone's code autofill just work. */
function CodeSlots({ value, onChange, invalid }: { value: string; onChange: (v: string) => void; invalid: boolean }) {
  const [focused, setFocused] = useState(true);
  const digits = value.padEnd(6, " ").slice(0, 6).split("");
  return (
    <div className="relative mx-auto mt-5 flex w-fit items-center gap-2">
      {digits.map((d, i) => (
        <div key={i} className="contents">
          {i === 3 && <div className="w-1.5" aria-hidden />}
          <div
            aria-hidden
            className={`grid h-[52px] w-[44px] place-items-center rounded-[10px] border bg-white text-[22px] text-[#17131D] transition-[border-color,box-shadow] duration-150 ${
              invalid ? "border-[#B8423A]/60" : focused && i === Math.min(value.length, 5) ? "border-[#17131D] shadow-[0_0_0_3px_rgba(155,124,246,0.16)]" : "border-[#17131D]/[0.13]"
            }`}
          >
            {d.trim()}
          </div>
        </div>
      ))}
      <input
        name="code"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        aria-label="6-digit code"
        className="own-focus absolute inset-0 h-full w-full cursor-text opacity-0"
      />
    </div>
  );
}

export function VerifyForm({ recoveryLeft }: { recoveryLeft: number }) {
  const [state, action, pending] = useActionState<TwoStepState, FormData>(verifyTwoStepAction, {});
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [local, setLocal] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const error = local ?? (pending ? null : state.message ?? null);

  const submit = (e?: FormEvent<HTMLFormElement>) => {
    e?.preventDefault();
    const fd = new FormData(formRef.current!);
    const v = String(fd.get("code") ?? "");
    if (!recovery && v.replace(/\D/g, "").length !== 6) { setLocal("Enter all 6 digits."); return; }
    if (recovery && v.replace(/[^A-Za-z0-9]/g, "").length !== 8) { setLocal("Recovery codes look like 7HQK-2MXP."); return; }
    setLocal(null);
    startTransition(() => action(fd));
  };

  return (
    <form ref={formRef} onSubmit={submit} noValidate className={`${s.stagger} ${s.d2}`}>
      <Shield />
      <div role="heading" aria-level={1} className={TITLE} style={{ color: "#17131D" }}>Two-step verification</div>
      <p className={SUB}>{recovery ? "Enter one of the recovery codes you saved. Each works once." : "Enter the 6-digit code from your authenticator app."}</p>

      {recovery ? (
        <div className={`${FIELD} mt-5`}>
          <input name="code" value={code} onChange={(e) => { setCode(e.target.value.toUpperCase()); setLocal(null); }} autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="7HQK-2MXP" aria-label="Recovery code"
            className="own-focus h-full w-full bg-transparent px-3 text-center font-mono text-[16px] tracking-[0.12em] text-[#17131D] outline-none placeholder:text-[#A9A5B0]" />
        </div>
      ) : (
        <CodeSlots value={code} invalid={!!error} onChange={(v) => { setCode(v); setLocal(null); if (v.length === 6) setTimeout(() => formRef.current?.requestSubmit(), 0); }} />
      )}

      <p role="alert" aria-live="polite" className="mt-3 min-h-[16px] text-center text-[12.5px] leading-4 text-[#B8423A]">{error}</p>

      <label className="mt-1 flex cursor-pointer select-none items-center gap-2 text-[13px] text-[#4A4651]">
        <input type="checkbox" name="trust" defaultChecked className={`${s.check} sr-only`} />
        <span className={`${s.box} grid size-4 place-items-center rounded-[5px] border border-[#17131D]/[0.22] bg-white`}>
          <svg className={s.tick} width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M2.5 6.3l2.3 2.2 4.7-5" /></svg>
        </span>
        Don&apos;t ask again on this computer for 30 days
      </label>

      <button type="submit" disabled={pending} className={CTA}>{pending ? "Checking…" : "Verify"}</button>

      <div className="mt-4 flex items-center justify-between">
        {recoveryLeft > 0 || recovery ? (
          <button type="button" className={QUIET} onClick={() => { setRecovery((v) => !v); setCode(""); setLocal(null); }}>
            {recovery ? "Use the app code" : "Use a recovery code"}
          </button>
        ) : <span className="text-[13px] text-[#6E6A75]">Lost your phone? Ask your administrator.</span>}
        <button type="button" className={QUIET} onClick={() => startTransition(() => cancelTwoStepAction())}>Back</button>
      </div>
    </form>
  );
}

export function SetupForm({ qr, secretKey, done }: { qr: string; secretKey: string; done?: boolean }) {
  const [state, action, pending] = useActionState<TwoStepState, FormData>(confirmSetupAction, {});
  const [code, setCode] = useState("");
  const [local, setLocal] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const error = local ?? (pending ? null : state.message ?? null);

  if (state.codes) return <RecoveryCodes codes={state.codes} next={state.next ?? "/"} />;
  if (done) return <Continue />;

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (code.length !== 6) { setLocal("Enter all 6 digits."); return; }
    setLocal(null);
    const fd = new FormData(e.currentTarget);
    startTransition(() => action(fd));
  };

  return (
    <form ref={formRef} onSubmit={submit} noValidate className={`${s.stagger} ${s.d2}`}>
      <div role="heading" aria-level={1} className={`${TITLE} mt-4`} style={{ color: "#17131D" }}>Set up two-step verification</div>
      <p className={SUB}>Admins and supervisors need this to open client records. It takes a minute, once.</p>

      <Step n={1}>Scan with Google Authenticator, Microsoft Authenticator or 1Password.</Step>
      <div className="flex items-center gap-4 rounded-[14px] border border-[#17131D]/[0.08] bg-white p-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- data URL QR code */}
        <img src={qr} alt="QR code for your authenticator app" width={132} height={132} className="size-[132px] shrink-0" />
        <div className="min-w-0">
          <div className="text-[12.5px] text-[#6E6A75]">Can&apos;t scan? Enter this key</div>
          <div className="mt-1.5 select-all break-words font-mono text-[13px] leading-[1.5] tracking-[0.04em] text-[#17131D]">{secretKey}</div>
        </div>
      </div>

      <Step n={2}>Enter the 6-digit code it shows.</Step>
      <CodeSlots value={code} invalid={!!error} onChange={(v) => { setCode(v); setLocal(null); }} />
      <p role="alert" aria-live="polite" className="mt-3 min-h-[16px] text-center text-[12.5px] leading-4 text-[#B8423A]">{error}</p>

      <button type="submit" disabled={pending} className={CTA}>{pending ? "Checking…" : "Turn on"}</button>
      <div className="mt-4 text-center">
        <button type="button" className={QUIET} onClick={() => startTransition(() => cancelTwoStepAction())}>Back to sign in</button>
      </div>
    </form>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <div className="mb-2.5 mt-5 flex gap-2.5 text-[13px] leading-[1.4] text-[#4A4651]">
      <span className="grid size-5 shrink-0 place-items-center rounded-full border border-[#17131D]/20 text-[11px]">{n}</span>
      {children}
    </div>
  );
}

function RecoveryCodes({ codes, next }: { codes: string[]; next: string }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = `EVVora recovery codes. Each works once.\n\n${codes.join("\n")}\n`;
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "evvora-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
    setSaved(true);
  };
  return (
    <div className={`${s.stagger} ${s.d2}`}>
      <div className="mx-auto mt-5 grid size-[46px] place-items-center rounded-[14px] bg-[#E8F3EC] text-[#2F6B4F]" aria-hidden>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
      </div>
      <div role="heading" aria-level={1} className={TITLE} style={{ color: "#17131D" }}>Two-step is on</div>
      <p className={SUB}>Save these recovery codes. Each one works once if you lose your phone. You won&apos;t see them again.</p>
      <div className="mt-4 grid grid-cols-2 gap-x-5 gap-y-1.5 rounded-[12px] bg-[#F6F6F7] px-5 py-4 font-mono text-[14.5px] tracking-[0.04em] text-[#17131D]">
        {codes.map((c) => <div key={c}>{c}</div>)}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" className={`${s.control} ${s.sso} ${s.press} h-[42px] rounded-[10px] border border-[#17131D]/[0.11] bg-white text-[13.5px] font-medium text-[#17131D]`}
          onClick={async () => { try { await navigator.clipboard.writeText(text); setCopied(true); setSaved(true); } catch { /* clipboard blocked */ } }}>
          {copied ? "Copied" : "Copy"}
        </button>
        <button type="button" onClick={download} className={`${s.control} ${s.sso} ${s.press} h-[42px] rounded-[10px] border border-[#17131D]/[0.11] bg-white text-[13.5px] font-medium text-[#17131D]`}>Download</button>
      </div>
      <label className="mt-4 flex cursor-pointer select-none items-center gap-2 text-[13px] text-[#4A4651]">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className={`${s.check} sr-only`} />
        <span className={`${s.box} grid size-4 place-items-center rounded-[5px] border border-[#17131D]/[0.22] bg-white`}>
          <svg className={s.tick} width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M2.5 6.3l2.3 2.2 4.7-5" /></svg>
        </span>
        I saved my recovery codes
      </label>
      <button type="button" disabled={!saved} onClick={() => window.location.assign(next)} className={CTA}>Continue to EVVora</button>
    </div>
  );
}

/** Reached only by reloading after setup: the codes were shown once and are gone. */
function Continue() {
  return (
    <div className="mt-6 text-center">
      <div role="heading" aria-level={1} className={TITLE} style={{ color: "#17131D" }}>Two-step is on</div>
      <button type="button" onClick={() => window.location.assign("/")} className={CTA}>Continue to EVVora</button>
    </div>
  );
}
