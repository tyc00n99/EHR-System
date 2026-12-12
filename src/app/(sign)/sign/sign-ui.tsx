"use client";

/**
 * The client's side of passkey signing. Plain white, one dark button, words a client reads once.
 * The face or fingerprint check happens inside the phone; this page only ever sees the phone's
 * signed answer.
 */
import { useEffect, useState } from "react";
import { Check, Loader2, ScanFace, ShieldCheck } from "lucide-react";
import { SignatureStylePicker } from "@/components/signature/signature-style-picker";
import { signatureStyleOf, type SignatureStyle } from "@/lib/signature-styles";
import { platformAuthenticatorIsAvailable, startAuthentication, startRegistration, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";

type Summary = { firstName: string; agencyName: string; date: string; start: string; stop: string; hours: string; service: string; caregiver: string; narrative: string; fullName: string; signatureStyle: SignatureStyle; record: string };

const BTN = "flex h-[52px] w-full items-center justify-center gap-2 rounded-[14px] bg-[#111] text-[16px] font-medium text-white transition active:scale-[0.99] disabled:opacity-50";

function deviceLabel(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android phone";
  if (/Macintosh/.test(ua)) return "Mac";
  return "Phone";
}

/** WebAuthn errors in words: the one people actually hit is cancelling the Face ID sheet. */
function says(e: unknown): string {
  const name = (e as { name?: string })?.name;
  if (name === "NotAllowedError") return "Face ID was cancelled or timed out. Tap the button to try again.";
  if (name === "InvalidStateError") return "This phone is already set up.";
  return "Something went wrong on this phone. Try again.";
}

async function call<T>(url: string, init?: RequestInit): Promise<{ ok: true } & T | { ok: false; message: string }> {
  try {
    const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
    return await res.json();
  } catch {
    return { ok: false, message: "No connection. Check your signal and try again." };
  }
}

function Shell({ eyebrow, title, children }: { eyebrow?: string; title: string; children: React.ReactNode }) {
  return (
    <div>
      {eyebrow && <div className="text-[13px] font-medium text-[#68625A]">{eyebrow}</div>}
      <h1 className="mt-1 text-[26px] font-semibold leading-[1.2] tracking-[-0.02em] text-[#111]">{title}</h1>
      <div className="mt-5">{children}</div>
    </div>
  );
}

function Done({ title, body, next }: { title: string; body: string; next?: string | null }) {
  return (
    <div className="pt-10 text-center">
      <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-[#ecfdf3] text-[#067647]"><Check className="size-7" strokeWidth={2.5} /></div>
      <h1 className="mt-5 text-[24px] font-semibold tracking-[-0.02em]">{title}</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-[#4b5563]">{body}</p>
      {/* Signed on the caregiver's phone at clock-out: one tap hands it back to them. */}
      {next && <a href={next} className={`${BTN} mt-6`}>Hand the phone back</a>}
    </div>
  );
}


function Problem({ message }: { message: string }) {
  return <p role="alert" className="mt-3 text-[14px] leading-snug text-[#b42318]">{message}</p>;
}

function Privacy() {
  return (
    <p className="mt-4 flex items-start gap-2 text-[13px] leading-snug text-[#68625A]">
      <ShieldCheck className="mt-px size-4 shrink-0" /> Your face and fingerprint stay on your phone. We only receive a secure yes from it.
    </p>
  );
}

// ---------- enroll ----------

export function EnrollFlow({ token }: { token: string }) {
  const [state, setState] = useState<"loading" | "ready" | "working" | "done" | "dead">("loading");
  const [info, setInfo] = useState<{ firstName: string; agencyName: string; options: PublicKeyCredentialCreationOptionsJSON } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [noPlatform, setNoPlatform] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      const [r, platform] = await Promise.all([
        call<{ firstName: string; agencyName: string; options: PublicKeyCredentialCreationOptionsJSON }>(`/api/client-sign/enroll/${token}/options`),
        platformAuthenticatorIsAvailable().catch(() => false),
      ]);
      if (!live) return;
      if (!r.ok) { setError(r.message); setState("dead"); return; }
      setInfo(r);
      setNoPlatform(!platform);
      setState("ready");
    })();
    return () => { live = false; };
  }, [token]);

  // iPhone Safari only shows Face ID straight from a tap, so the options are fetched ahead of time
  // (on load, and again after any failure) rather than between the tap and the prompt.
  async function refresh() {
    const fresh = await call<{ firstName: string; agencyName: string; options: PublicKeyCredentialCreationOptionsJSON }>(`/api/client-sign/enroll/${token}/options`);
    if (!fresh.ok) { setError(fresh.message); setState("dead"); return; }
    setInfo(fresh);
    setState("ready");
  }

  async function enable() {
    if (!info) return;
    setError(null);
    setState("working");
    try {
      const response = await startRegistration({ optionsJSON: info.options });
      const v = await call(`/api/client-sign/enroll/${token}/verify`, { method: "POST", body: JSON.stringify({ response, deviceLabel: deviceLabel() }) });
      if (!v.ok) { setError(v.message); await refresh(); return; }
      setState("done");
    } catch (e) {
      setError(says(e));
      await refresh();
    }
  }

  if (state === "done") return <Done title="You're set up" body={`Next time a visit ends, ${info?.agencyName ?? "your agency"} will ask you to confirm it with Face ID or Touch ID on this phone. You can close this page.`} />;
  if (state === "loading") return <div className="flex justify-center pt-20 text-[#68625A]"><Loader2 className="size-6 animate-spin" /></div>;
  if (state === "dead") return <Shell title="This link can't be used"><p className="text-[15px] text-[#4b5563]">{error}</p><p className="mt-2 text-[15px] text-[#4b5563]">Ask your agency for a new one.</p></Shell>;

  return (
    <Shell eyebrow={info!.agencyName} title={`Hi ${info!.firstName}, set up Face ID to verify your home care visits`}>
      <p className="text-[15px] leading-relaxed text-[#46413C]">After each visit, you&apos;ll read the visit note on this phone and confirm it with Face ID or Touch ID. It takes a second, and nobody else can do it for you.</p>
      <Privacy />
      {noPlatform && <p className="mt-4 text-[14px] text-[#92400e]">This browser may not support Face ID or Touch ID. If nothing happens, open this link in Safari on iPhone or Chrome on Android.</p>}
      <div className="mt-8">
        <button type="button" onClick={enable} disabled={state === "working"} className={BTN}>
          {state === "working" ? <Loader2 className="size-5 animate-spin" /> : <ScanFace className="size-5" />} Enable Face ID / Touch ID
        </button>
        {error && <Problem message={error} />}
      </div>
    </Shell>
  );
}

// ---------- sign ----------

type SignStart =
  | { ok: true; needsEnrollment: false; options: PublicKeyCredentialRequestOptionsJSON; summary: Summary }
  | { ok: true; needsEnrollment: true; summary: Summary; hasCode: boolean };

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="text-[14px] text-[#68625A]">{label}</dt>
      <dd className="text-right text-[15px] font-medium text-[#111]">{value}</dd>
    </div>
  );
}

function Review({ s }: { s: Summary }) {
  return (
    <>
      <dl className="divide-y divide-[#f1f1f1] border-y border-[#ececec]">
        <Row label="Service" value={s.service} />
        <Row label="Date" value={s.date} />
        <Row label="Start" value={s.start} />
        <Row label="Stop" value={s.stop} />
        <Row label="Hours" value={s.hours} />
        <Row label="Caregiver" value={s.caregiver} />
      </dl>
      <div className="mt-5">
        <div className="text-[13px] font-medium text-[#68625A]">Visit note</div>
        <p className="mt-1.5 whitespace-pre-line text-[15px] leading-relaxed text-[#111]">{s.narrative || "No note was written."}</p>
      </div>
      <p className="mt-6 text-[13.5px] leading-relaxed text-[#4b5563]">
        By signing, I confirm that I received the services above on this date, at these times, and that this record is accurate. I understand it supports a Medical Assistance (Medicaid) claim, and that signing a record I know is false can be fraud.
      </p>
    </>
  );
}

export function SignFlow({ token, next }: { token: string; next?: string | null }) {
  const [state, setState] = useState<"loading" | "ready" | "working" | "done" | "dead">("loading");
  const [data, setData] = useState<SignStart | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [regOptions, setRegOptions] = useState<PublicKeyCredentialCreationOptionsJSON | null>(null);
  // null until the client picks: their saved style shows until then.
  const [style, setStyle] = useState<SignatureStyle | null>(null);

  async function load() {
    const r = await call<Omit<SignStart, "ok">>(`/api/client-sign/visit/${token}/options`);
    if (!r.ok) { setError(r.message); setState("dead"); return null; }
    setData(r as SignStart);
    setState("ready");
    return r as SignStart;
  }

  useEffect(() => {
    let live = true;
    call<Omit<SignStart, "ok">>(`/api/client-sign/visit/${token}/options`).then((r) => {
      if (!live) return;
      if (!r.ok) { setError(r.message); setState("dead"); return; }
      setData(r as SignStart);
      setState("ready");
    });
    return () => { live = false; };
  }, [token]);

  // Face ID only appears straight from a tap on iPhone, so nothing is fetched between the tap and
  // the prompt: options are loaded ahead of time and reloaded after each failure.
  async function signNow() {
    if (!data || data.needsEnrollment) return;
    setError(null);
    setState("working");
    try {
      const response = await startAuthentication({ optionsJSON: data.options });
      const v = await call(`/api/client-sign/visit/${token}/verify`, { method: "POST", body: JSON.stringify({ response, signatureStyle: style ?? data.summary.signatureStyle }) });
      if (!v.ok) { setError(v.message); await load(); return; }
      setState("done");
    } catch (e) {
      setError(says(e));
      await load();
    }
  }

  async function checkCode() {
    setError(null);
    setState("working");
    const o = await call<{ options: PublicKeyCredentialCreationOptionsJSON }>(`/api/client-sign/visit/${token}/enroll`, { method: "POST", body: JSON.stringify({ step: "options", pin: code }) });
    if (!o.ok) { setError(o.message); setState("ready"); return; }
    setRegOptions(o.options);
    setState("ready");
  }

  async function enroll() {
    if (!regOptions) return;
    setError(null);
    setState("working");
    try {
      const response = await startRegistration({ optionsJSON: regOptions });
      const v = await call(`/api/client-sign/visit/${token}/enroll`, { method: "POST", body: JSON.stringify({ step: "verify", response, deviceLabel: deviceLabel() }) });
      setRegOptions(null);
      setCode("");
      if (!v.ok) { setError(v.message); setState("ready"); return; }
      await load();
    } catch (e) {
      setError(says(e));
      setRegOptions(null);
      setState("ready");
    }
  }

  if (state === "loading") return <div className="flex justify-center pt-20 text-[#68625A]"><Loader2 className="size-6 animate-spin" /></div>;
  if (state === "dead") return <Shell title="This link can't be used"><p className="text-[15px] text-[#4b5563]">{error}</p></Shell>;
  const s = data!.summary;
  if (state === "done") return <Done title={`Thank you, ${s.firstName}`} body={next ? "Your visit is signed." : "Your visit is signed. You can close this page."} next={next} />;

  return (
    <Shell eyebrow={s.agencyName} title="Review and sign your visit">
      <Review s={s} />
      <div className="mt-7">
        {data!.needsEnrollment ? (
          data!.hasCode ? (
            regOptions ? (
              <div>
                <p className="text-[15px] font-medium text-[#111]">Code accepted</p>
                <p className="mt-1 text-[14px] leading-snug text-[#4b5563]">Now turn on Face ID for this phone. You&apos;ll sign right after.</p>
                <button type="button" onClick={enroll} disabled={state === "working"} className={`${BTN} mt-3`}>
                  {state === "working" ? <Loader2 className="size-5 animate-spin" /> : <ScanFace className="size-5" />} Enable Face ID / Touch ID
                </button>
              </div>
            ) : (
              <div>
                <p className="text-[15px] font-medium text-[#111]">Face ID isn&apos;t set up on this phone yet</p>
                <p className="mt-1 text-[14px] leading-snug text-[#4b5563]">Enter your 6-digit signing code once. After that, you&apos;ll just use Face ID.</p>
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  aria-label="6-digit signing code"
                  placeholder="••••••"
                  className="mt-3 h-[52px] w-full rounded-[14px] border border-[#d9d9d9] text-center text-[22px] tracking-[0.5em] outline-none focus:border-[#111]"
                />
                <button type="button" onClick={checkCode} disabled={state === "working" || code.length !== 6} className={`${BTN} mt-3`}>
                  {state === "working" ? <Loader2 className="size-5 animate-spin" /> : null} Continue
                </button>
              </div>
            )
          ) : (
            <p className="text-[15px] leading-snug text-[#4b5563]">Face ID isn&apos;t set up for you yet. Sign on your caregiver&apos;s phone with your code instead, or ask your agency to set up Face ID.</p>
          )
        ) : (
          <>
          <div className="mb-6">
            <div className="text-[15px] font-medium text-[#111]">Your signature style</div>
            <p className="mt-1 mb-3 text-[14px] leading-snug text-[#4b5563]">This is how your name is stamped on the note. We&apos;ll remember it for next time.</p>
            <SignatureStylePicker name={s.fullName} value={style ?? signatureStyleOf(s.signatureStyle)} onChange={setStyle} disabled={state === "working"} method="Face ID" record={s.record} />
          </div>
          <button type="button" onClick={signNow} disabled={state === "working"} className={BTN}>
            {state === "working" ? <Loader2 className="size-5 animate-spin" /> : <ScanFace className="size-5" />} Sign with Face ID
          </button>
          </>
        )}
        {error && <Problem message={error} />}
        <Privacy />
        <p className="mt-3 text-[13px] text-[#68625A]">Something wrong? Don&apos;t sign. Tell your caregiver or call {s.agencyName}.</p>
      </div>
    </Shell>
  );
}
