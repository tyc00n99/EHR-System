"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { shareStrings, type ShareLang } from "@/lib/client-share";
import { signSharedSummary, submitSharePin } from "./actions";

/** The 4-digit PIN box. The page reloads itself once the PIN is right. */
export function PinGate({ token, lang }: { token: string; lang: ShareLang }) {
  const t = shareStrings(lang);
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const submit = (value: string) => start(async () => {
    const r = await submitSharePin(token, value);
    if (r.ok) { router.refresh(); return; }
    setError(r.error); setPin("");
  });
  return (
    <form lang={lang} className="shr-gate" onSubmit={(e) => { e.preventDefault(); submit(pin); }}>
      <p className="shr-p" style={{ margin: "0 auto" }}>{t.enterPin}</p>
      <label htmlFor="shr-pin" className="sr-only">{t.pinLabel}</label>
      <input id="shr-pin" className="shr-pininput mt-4" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={4} autoFocus
        value={pin} aria-invalid={error ? true : undefined} aria-describedby="shr-pin-msg"
        onChange={(e) => {
          const v = e.target.value.replace(/\D/g, "").slice(0, 4);
          setPin(v); setError(null);
          if (v.length === 4 && !pending) submit(v);
        }} />
      <p id="shr-pin-msg" className={error ? "shr-err mt-2" : "shr-sub mt-2"} aria-live="polite">{error ?? "\u00a0"}</p>
      <button type="submit" className="shr-btn shr-btn-primary mt-3" disabled={pending || pin.length !== 4}>{t.open}</button>
    </form>
  );
}

/** Approve & sign: a typed full name is the signature. */
export function SignForm({ token, lang }: { token: string; lang: ShareLang }) {
  const t = shareStrings(lang);
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end" onSubmit={(e) => {
      e.preventDefault();
      start(async () => {
        const r = await signSharedSummary(token, name);
        if (r.ok) router.refresh(); else setError(r.error);
      });
    }}>
      <label className="grid gap-1">
        <span className="shr-sub" style={{ marginTop: 0 }}>{t.yourName}</span>
        <input className="shr-field" autoComplete="name" value={name} onChange={(e) => { setName(e.target.value); setError(null); }} required minLength={2} maxLength={120} />
      </label>
      <button type="submit" className="shr-btn shr-btn-primary justify-center" disabled={pending || name.trim().length < 2}>{t.approve}</button>
      {error ? <p className="shr-err sm:col-span-2" aria-live="polite">{error}</p> : null}
    </form>
  );
}
