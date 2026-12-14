"use client";

import { Camera, Check, FileText, Loader2, Plus, X } from "lucide-react";
import { useRef, useState, useTransition, type ReactNode } from "react";
import { ACK_ENGLISH, ONBOARDING_LANGUAGES, STEPS, isOnboardingLang, onboardingText, type OnboardingStep } from "@/lib/onboarding";
import type { PacketView } from "@/lib/onboarding-server";
import { DateInput } from "@/components/date-input";
import {
  addCredentialFile, chooseLanguage, removeCredentialFile, saveCredentials, savePay, saveIdentity, signAcknowledgment, submitPacket, uploadId, type IdFields,
} from "./actions";

/**
 * The caregiver's phone flow (Dec 14, 2026): language on tap one, then the ID photo (read and
 * filled in for them to check), credentials, the billing integrity statement, W-4 and direct
 * deposit, and Send. Each step saves on Continue, so closing the page loses nothing.
 */

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
const INPUT = "own-focus block h-12 w-full rounded-[12px] bg-[#F6F6F7] px-3.5 text-[16px] text-[#1A1816] outline-none ring-1 ring-transparent transition-shadow duration-150 ease-out focus:bg-white focus:ring-[#231F1D]/25 placeholder:text-[#8C857D]";
const PRIMARY = "tap-press flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#231F1D] text-[16px] font-semibold text-white transition-opacity duration-150 ease-out disabled:opacity-40";
const QUIET = "tap-press flex h-12 items-center justify-center rounded-full px-5 text-[15px] font-medium text-[#68625A]";

/** Phone photos are shrunk on the phone (longest side 1800px, JPEG) so they fit one upload. */
async function shrink(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 1_200_000) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

/** A row of equal buttons for a short choice: the app never shows the system's own drop-down list. */
function Choice({ value, onPick, options }: { value: string; onPick: (v: string) => void; options: [string, string][] }) {
  return (
    <div role="radiogroup" className="grid gap-1.5 rounded-[14px] bg-[#F6F6F7] p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map(([k, label]) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} onClick={() => onPick(k)}
          className={cx("tap-press h-10 rounded-[10px] text-[15px] font-medium transition-colors duration-200 ease-out", value === k ? "bg-white text-[#1A1816] shadow-[0_1px_2px_rgba(24,22,21,0.08)]" : "text-[#68625A]")}>{label}</button>
      ))}
    </div>
  );
}

function Field({ label, children, group }: { label: string; children: ReactNode; group?: boolean }) {
  const head = <span className="mb-1.5 block text-[13.5px] font-medium text-[#68625A]">{label}</span>;
  return group ? <div role="group" aria-label={label}>{head}{children}</div> : <label className="block">{head}{children}</label>;
}

export function OnboardFlow({ token: initialToken, agency, linkLanguage, initial }: {
  token: string;
  agency: string;
  linkLanguage: string | null;
  initial: PacketView | null;
}) {
  const [token, setToken] = useState(initialToken);
  const [view, setView] = useState<PacketView | null>(initial);
  const [lang, setLang] = useState(isOnboardingLang(initial?.language) ? initial!.language! : isOnboardingLang(linkLanguage) ? linkLanguage : "en");
  const [step, setStep] = useState<OnboardingStep | "lang" | "review" | "done">(() => {
    if (!initial?.language) return "lang";
    if (initial.submitted) return "done";
    return STEPS.find((s) => !initial.done[s]) ?? "review";
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const t = onboardingText(lang);

  function run<T>(fn: () => Promise<T | { error: string }>, then: (r: T) => void) {
    setError(null);
    start(async () => {
      const r = await fn();
      if (r && typeof r === "object" && "error" in r) { setError((r as { error: string }).error); return; }
      then(r as T);
    });
  }
  const advance = (v: PacketView) => { setView(v); setStep(STEPS.find((s) => !v.done[s]) ?? "review"); window.scrollTo({ top: 0 }); };

  const idx = STEPS.indexOf(step as OnboardingStep);

  return (
    <div>
      <p className="text-[13px] font-medium uppercase tracking-[0.06em] text-[#8C857D]">{agency}</p>
      {step !== "lang" && step !== "done" && (
        <div className="mt-4">
          <div className="flex gap-1.5" aria-label={`${t.step} ${Math.max(1, idx + 1)} ${t.of} 4`}>
            {STEPS.map((s, i) => (
              <span key={s} className={cx("onb-seg h-1.5 flex-1 rounded-full", view?.done[s] ? "bg-[#2F6B4F]" : i === idx ? "bg-[#231F1D]" : "bg-[#ECEAE6]")} />
            ))}
          </div>
          {idx >= 0 && <p className="mt-2 text-[13px] tabular-nums text-[#68625A]">{t.step} {idx + 1} {t.of} 4</p>}
        </div>
      )}

      {error && <p role="alert" className="mt-5 rounded-[12px] bg-[#FBF1F1] px-4 py-3 text-[14.5px] text-[#A62B2B]">{error}</p>}

      {step === "lang" && (
        <section className="mt-8">
          <h1 className="font-display text-[30px] leading-tight">{t.welcome}</h1>
          <p className="mt-2 text-[16px] text-[#68625A]">{t.choose}</p>
          <div className="mt-6 grid gap-2.5">
            {ONBOARDING_LANGUAGES.map((l) => (
              <button key={l.code} type="button" disabled={busy}
                onClick={() => { setLang(l.code); run(() => chooseLanguage(token, l.code), (r: { token: string; view: PacketView }) => { setToken(r.token); if (r.token !== token) window.history.replaceState(null, "", `/onboard/${r.token}`); advance(r.view); }); }}
                className={cx("tap-press flex h-14 items-center justify-between rounded-[16px] px-5 text-left text-[17px] font-semibold ring-1 transition-colors duration-150 ease-out", lang === l.code ? "bg-[#231F1D] text-white ring-[#231F1D]" : "bg-white text-[#1A1816] ring-[#E7E4DF]")}>
                {l.nativeLabel}
                {busy && lang === l.code ? <Loader2 className="size-4 animate-spin" /> : <span className={cx("text-[12px] font-semibold tracking-[0.06em]", lang === l.code ? "text-white/70" : "text-[#8C857D]")}>{l.badge}</span>}
              </button>
            ))}
          </div>
        </section>
      )}

      {step === "id" && view && <IdStep token={token} t={t} view={view} busy={busy} run={run} onDone={advance} setError={setError} />}
      {step === "credentials" && view && <CredentialStep token={token} t={t} view={view} busy={busy} run={run} onView={setView} onDone={advance} onBack={() => setStep("id")} />}
      {step === "ack" && view && <AckStep token={token} t={t} view={view} busy={busy} run={run} onDone={advance} onBack={() => setStep("credentials")} />}
      {step === "pay" && view && <PayStep token={token} t={t} view={view} busy={busy} run={run} onDone={advance} onBack={() => setStep("ack")} />}

      {step === "review" && view && (
        <section className="mt-8">
          <h1 className="font-display text-[28px] leading-tight">{t.submit}</h1>
          <ul className="mt-5 space-y-2">
            {[t.idTitle, t.credTitle, t.ackTitle, t.payTitle].map((label, i) => (
              <li key={label}>
                <button type="button" onClick={() => setStep(STEPS[i])} className="tap-press flex w-full items-center gap-3 rounded-[14px] bg-[#F6F6F7] px-4 py-3.5 text-left text-[15.5px]">
                  <span className="grid size-6 place-items-center rounded-full bg-[#2F6B4F] text-white"><Check className="size-3.5" strokeWidth={3} /></span>{label}
                </button>
              </li>
            ))}
          </ul>
          <button type="button" disabled={busy} className={cx(PRIMARY, "mt-7")} onClick={() => run(() => submitPacket(token), (r: { view: PacketView }) => { setView(r.view); setStep("done"); })}>
            {busy && <Loader2 className="size-4 animate-spin" />}{t.submit}
          </button>
        </section>
      )}

      {step === "done" && (
        <section className="mt-20 text-center">
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-[#EBF4EF] text-[#2F6B4F]"><Check className="size-7" strokeWidth={2.5} /></span>
          <h1 className="mt-5 font-display text-[28px]">{t.doneTitle}</h1>
          <p className="mt-2 text-[16px] leading-relaxed text-[#68625A]">{t.doneBody}</p>
        </section>
      )}
    </div>
  );
}

type T = ReturnType<typeof onboardingText>;
type Run = <R>(fn: () => Promise<R | { error: string }>, then: (r: R) => void) => void;

function IdStep({ token, t, view, busy, run, onDone, setError }: { token: string; t: T; view: PacketView; busy: boolean; run: Run; onDone: (v: PacketView) => void; setError: (e: string | null) => void }) {
  const [f, setF] = useState({ firstName: view.firstName, lastName: view.lastName, dob: view.dob, gender: view.gender, address1: view.address1, city: view.city, state: view.state || "MN", zip: view.zip, phone: view.phone, email: view.email });
  const [hasId, setHasId] = useState(view.hasId);
  const [reading, startReading] = useTransition();
  const [note, setNote] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));

  function pick(file: File | undefined) {
    if (!file) return;
    setError(null);
    startReading(async () => {
      const fd = new FormData();
      fd.set("file", await shrink(file));
      const r = await uploadId(token, fd);
      if ("error" in r) { setError(r.error); return; }
      setHasId(true);
      setNote(r.warning ?? null);
      const filled = Object.fromEntries(Object.entries(r.fields).filter(([, v]) => v)) as Partial<IdFields>;
      setF((s) => ({ ...s, ...filled }));
    });
  }

  return (
    <section className="mt-6">
      <h1 className="font-display text-[28px] leading-tight">{t.idTitle}</h1>
      <p className="mt-1.5 text-[15px] leading-relaxed text-[#68625A]">{t.idHelp}</p>
      <input ref={input} type="file" accept="image/*,application/pdf" capture="environment" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
      <button type="button" onClick={() => input.current?.click()} disabled={reading}
        className={cx("tap-press mt-5 flex h-28 w-full flex-col items-center justify-center gap-2 rounded-[18px] text-[15px] font-medium ring-1", hasId ? "bg-[#EBF4EF] text-[#2F6B4F] ring-[#2F6B4F]/20" : "bg-[#F6F6F7] text-[#1A1816] ring-[#E7E4DF]")}>
        {reading ? <><Loader2 className="size-6 animate-spin" />{t.reading}</> : hasId ? <><Check className="size-6" />{t.takePhoto}</> : <><Camera className="size-6" />{t.takePhoto}</>}
      </button>
      {note && <p className="mt-3 rounded-[12px] bg-[#FCF6EC] px-4 py-3 text-[14px] text-[#9A5B13]">{note}</p>}
      <div className="mt-6 grid grid-cols-2 gap-3">
        <Field label={t.firstName}><input className={INPUT} value={f.firstName} onChange={set("firstName")} autoComplete="given-name" /></Field>
        <Field label={t.lastName}><input className={INPUT} value={f.lastName} onChange={set("lastName")} autoComplete="family-name" /></Field>
        <div className="col-span-2"><Field label={t.dob} group><DateInput value={f.dob} onChange={set("dob")} aria-label={t.dob} /></Field></div>
        <div className="col-span-2">
          <Field label={t.gender} group>
            <Choice value={f.gender} onPick={(v) => setF((s) => ({ ...s, gender: v }))} options={[["female", t.female], ["male", t.male], ["other", t.other]]} />
          </Field>
        </div>
        <div className="col-span-2"><Field label={t.address}><input className={INPUT} value={f.address1} onChange={set("address1")} autoComplete="address-line1" /></Field></div>
        <Field label={t.city}><input className={INPUT} value={f.city} onChange={set("city")} autoComplete="address-level2" /></Field>
        <div className="grid grid-cols-[64px_1fr] gap-2">
          <Field label={t.state}><input className={INPUT} value={f.state} onChange={set("state")} maxLength={2} /></Field>
          <Field label={t.zip}><input className={INPUT} value={f.zip} onChange={set("zip")} inputMode="numeric" maxLength={5} autoComplete="postal-code" /></Field>
        </div>
        <div className="col-span-2"><Field label={t.phone}><input className={INPUT} value={f.phone} onChange={set("phone")} type="tel" autoComplete="tel" /></Field></div>
        <div className="col-span-2"><Field label={t.email}><input className={INPUT} value={f.email} onChange={set("email")} type="email" autoComplete="email" /></Field></div>
      </div>
      <button type="button" disabled={busy || reading || !hasId} className={cx(PRIMARY, "mt-7")}
        onClick={() => run(() => saveIdentity(token, { ...f, gender: f.gender as "female" }), (r: { view: PacketView }) => onDone(r.view))}>
        {busy && <Loader2 className="size-4 animate-spin" />}{t.continue}
      </button>
    </section>
  );
}

function CredentialStep({ token, t, view, busy, run, onView, onDone, onBack }: { token: string; t: T; view: PacketView; busy: boolean; run: Run; onView: (v: PacketView) => void; onDone: (v: PacketView) => void; onBack: () => void }) {
  const [date, setDate] = useState(view.netstudySubmittedOn);
  const netstudy = useRef<HTMLInputElement>(null);
  const other = useRef<HTMLInputElement>(null);
  function add(file: File | undefined, kind: "netstudy" | "credential") {
    if (!file) return;
    run(async () => {
      const fd = new FormData();
      fd.set("file", await shrink(file));
      fd.set("kind", kind);
      fd.set("label", file.name.replace(/\.\w+$/, ""));
      return addCredentialFile(token, fd);
    }, (r: { view: PacketView }) => onView(r.view));
  }
  const hasNetstudy = view.files.some((f) => f.kind === "netstudy");
  return (
    <section className="mt-6">
      <h1 className="font-display text-[28px] leading-tight">{t.credTitle}</h1>
      <p className="mt-1.5 text-[15px] leading-relaxed text-[#68625A]">{t.credHelp}</p>
      <input ref={netstudy} type="file" accept="image/*,application/pdf" hidden onChange={(e) => { add(e.target.files?.[0], "netstudy"); e.target.value = ""; }} />
      <input ref={other} type="file" accept="image/*,application/pdf" hidden onChange={(e) => { add(e.target.files?.[0], "credential"); e.target.value = ""; }} />
      <ul className="mt-5 space-y-2">
        {view.files.map((f) => (
          <li key={f.path} className="flex items-center gap-3 rounded-[14px] bg-[#F6F6F7] px-4 py-3">
            <FileText className="size-4 shrink-0 text-[#68625A]" />
            <span className="min-w-0 flex-1 truncate text-[15px]">{f.label}</span>
            <button type="button" aria-label="Remove" disabled={busy} onClick={() => run(() => removeCredentialFile(token, f.path), (r: { view: PacketView }) => onView(r.view))} className="tap-press grid size-8 place-items-center rounded-full text-[#68625A]"><X className="size-4" /></button>
          </li>
        ))}
      </ul>
      <div className="mt-3 grid gap-2">
        {!hasNetstudy && <button type="button" disabled={busy} onClick={() => netstudy.current?.click()} className="tap-press flex h-12 items-center justify-center gap-2 rounded-[14px] text-[15px] font-medium ring-1 ring-[#E7E4DF]"><Plus className="size-4" />NETStudy 2.0</button>}
        <button type="button" disabled={busy} onClick={() => other.current?.click()} className="tap-press flex h-12 items-center justify-center gap-2 rounded-[14px] text-[15px] font-medium ring-1 ring-[#E7E4DF]"><Plus className="size-4" />{t.addFile}</button>
      </div>
      <div className="mt-6"><Field label={t.netstudyDate} group><DateInput value={date} onChange={(e) => setDate(e.target.value)} aria-label={t.netstudyDate} /></Field></div>
      <div className="mt-7 flex gap-2">
        <button type="button" onClick={onBack} className={QUIET}>{t.back}</button>
        <button type="button" disabled={busy || !hasNetstudy} className={PRIMARY} onClick={() => run(() => saveCredentials(token, date), (r: { view: PacketView }) => onDone(r.view))}>
          {busy && <Loader2 className="size-4 animate-spin" />}{t.continue}
        </button>
      </div>
    </section>
  );
}

function AckStep({ token, t, view, busy, run, onDone, onBack }: { token: string; t: T; view: PacketView; busy: boolean; run: Run; onDone: (v: PacketView) => void; onBack: () => void }) {
  const [name, setName] = useState(view.ackSignedName ?? "");
  return (
    <section className="mt-6">
      <h1 className="font-display text-[28px] leading-tight">{t.ackTitle}</h1>
      <p className="mt-1.5 text-[15px] leading-relaxed text-[#68625A]">{t.ackHelp}</p>
      <div className="mt-5 rounded-[16px] bg-[#F6F6F7] px-4 py-4">
        <p className="text-[12px] font-semibold uppercase tracking-[0.05em] text-[#8C857D]">{t.ackEnglish}</p>
        <p lang="en" className="mt-1.5 text-[15.5px] leading-relaxed">{ACK_ENGLISH}</p>
      </div>
      {view.ackTranslation && (
        <div className="mt-2.5 rounded-[16px] px-4 py-4 ring-1 ring-[#E7E4DF]">
          <p className="text-[12px] font-semibold uppercase tracking-[0.05em] text-[#8C857D]">{t.ackReference}</p>
          <p lang={view.language ?? undefined} className="mt-1.5 text-[15.5px] leading-relaxed">{view.ackTranslation}</p>
        </div>
      )}
      <div className="mt-6"><Field label={t.signName}><input className={cx(INPUT, "font-[family-name:var(--font-signature,inherit)]")} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field></div>
      <div className="mt-7 flex gap-2">
        <button type="button" onClick={onBack} className={QUIET}>{t.back}</button>
        <button type="button" disabled={busy || name.trim().length < 3} className={PRIMARY} onClick={() => run(() => signAcknowledgment(token, name), (r: { view: PacketView }) => onDone(r.view))}>
          {busy && <Loader2 className="size-4 animate-spin" />}{t.sign}
        </button>
      </div>
    </section>
  );
}

function PayStep({ token, t, view, busy, run, onDone, onBack }: { token: string; t: T; view: PacketView; busy: boolean; run: Run; onDone: (v: PacketView) => void; onBack: () => void }) {
  const w = view.w4;
  const [f, setF] = useState({
    ssn: "", filingStatus: (w?.filingStatus ?? "single") as "single" | "married_joint" | "head", multipleJobs: w?.multipleJobs ?? false,
    dependentsAmount: String(w?.dependentsAmount ?? 0), otherIncome: String(w?.otherIncome ?? 0), deductions: String(w?.deductions ?? 0), extraWithholding: String(w?.extraWithholding ?? 0),
    routing: "", account: "", accountType: (view.bankAccountType as "checking" | "savings") ?? "checking",
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <section className="mt-6">
      <h1 className="font-display text-[28px] leading-tight">{t.payTitle}</h1>
      <div className="mt-5 grid gap-3">
        <Field label={t.ssn}><input className={INPUT} value={f.ssn} onChange={set("ssn")} inputMode="numeric" autoComplete="off" placeholder={view.ssnLast4 ? `•••-••-${view.ssnLast4}` : "123-45-6789"} /></Field>
        <Field label={t.filing} group>
          <div role="radiogroup" className="grid gap-2">
            {([["single", t.single], ["married_joint", t.marriedJoint], ["head", t.head]] as const).map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={f.filingStatus === k} onClick={() => setF((s) => ({ ...s, filingStatus: k }))}
                className={cx("tap-press flex min-h-12 items-center gap-3 rounded-[12px] px-3.5 py-2.5 text-left text-[15px] ring-1 transition-colors duration-150 ease-out", f.filingStatus === k ? "bg-white ring-[#231F1D]" : "bg-[#F6F6F7] ring-transparent")}>
                <span className={cx("grid size-[18px] shrink-0 place-items-center rounded-full ring-1", f.filingStatus === k ? "bg-[#231F1D] ring-[#231F1D]" : "ring-[#C9C4BC]")}>{f.filingStatus === k && <span className="size-1.5 rounded-full bg-white" />}</span>
                {label}
              </button>
            ))}
          </div>
        </Field>
        <label className="flex items-start gap-3 rounded-[12px] bg-[#F6F6F7] px-3.5 py-3 text-[15px]">
          <input type="checkbox" className="mt-1 size-4 accent-[#231F1D]" checked={f.multipleJobs} onChange={(e) => setF((s) => ({ ...s, multipleJobs: e.target.checked }))} />
          {t.multipleJobs}
        </label>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t.dependents}><input className={cx(INPUT, "tabular-nums")} value={f.dependentsAmount} onChange={set("dependentsAmount")} inputMode="decimal" /></Field>
          <Field label={t.otherIncome}><input className={cx(INPUT, "tabular-nums")} value={f.otherIncome} onChange={set("otherIncome")} inputMode="decimal" /></Field>
          <Field label={t.deductions}><input className={cx(INPUT, "tabular-nums")} value={f.deductions} onChange={set("deductions")} inputMode="decimal" /></Field>
          <Field label={t.extra}><input className={cx(INPUT, "tabular-nums")} value={f.extraWithholding} onChange={set("extraWithholding")} inputMode="decimal" /></Field>
        </div>
        <Field label={t.routing}><input className={cx(INPUT, "tabular-nums")} value={f.routing} onChange={set("routing")} inputMode="numeric" maxLength={9} autoComplete="off" placeholder={view.bankRoutingLast4 ? `•••••${view.bankRoutingLast4}` : ""} /></Field>
        <Field label={t.account}><input className={cx(INPUT, "tabular-nums")} value={f.account} onChange={set("account")} inputMode="numeric" autoComplete="off" placeholder={view.bankAccountLast4 ? `••••${view.bankAccountLast4}` : ""} /></Field>
        <div className="grid grid-cols-2 gap-2 rounded-full bg-[#F6F6F7] p-1">
          {(["checking", "savings"] as const).map((k) => (
            <button key={k} type="button" onClick={() => setF((s) => ({ ...s, accountType: k }))} aria-pressed={f.accountType === k}
              className={cx("tap-press h-10 rounded-full text-[15px] font-medium transition-colors duration-200 ease-out", f.accountType === k ? "bg-white text-[#1A1816] shadow-[0_1px_2px_rgba(24,22,21,0.08)]" : "text-[#68625A]")}>{k === "checking" ? t.checking : t.savings}</button>
          ))}
        </div>
      </div>
      <div className="mt-7 flex gap-2">
        <button type="button" onClick={onBack} className={QUIET}>{t.back}</button>
        <button type="button" disabled={busy || !f.ssn || !f.routing || !f.account} className={PRIMARY}
          onClick={() => run(() => savePay(token, f), (r: { view: PacketView }) => onDone(r.view))}>
          {busy && <Loader2 className="size-4 animate-spin" />}{t.continue}
        </button>
      </div>
    </section>
  );
}
