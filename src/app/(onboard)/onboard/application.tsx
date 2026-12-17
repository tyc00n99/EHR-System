"use client";

import "./application.css";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ACK_ENGLISH } from "@/lib/onboarding";
import {
  APPLICATION_STEPS, DAYS, ID_KINDS, ID_MAX_BYTES, PRESETS, START_HOURS, TARGET_HOURS, applyPreset, availabilitySummary, compactHour,
  disclosureLine, documentsLine, emptyDraft, emptyResidence, endOptions, formatUsPhone, idTypeAllowed, setStart, shortDate, validateAbout,
  validateAvailability, validateDocuments, validateSignature, type ApplicationDraft, type ApplicationStep, type IdKind, type Signature,
} from "@/lib/onboarding-application";
import type { PacketView } from "@/lib/onboarding-server";
import { removeIdDocument, saveApplication, submitApplication } from "./actions";

/**
 * The applicant's onboarding application (Dec 17, 2026), English only, on their own phone. Four
 * steps and a celebration. Answers save as they are typed; Continue checks the step on the server.
 * Built to the "onboarding QR and portal" mockup.
 */

type StepNo = 1 | 2 | 3 | 4 | 5;
type StepError = { message: string; field?: string } | null;
type IdFiles = PacketView["idFiles"];

const STEP_OF: Record<ApplicationStep, StepNo> = { about: 1, availability: 2, documents: 3, sign: 4 };

function startStep(v: PacketView | null): StepNo {
  if (!v) return 1;
  if (v.submitted) return 5;
  const open = APPLICATION_STEPS.find((s) => s !== "sign" && !v.done[s]);
  return open ? STEP_OF[open] : 4;
}

/** Large photos are scaled down on the phone so they fit the upload limit; PDFs and HEIC go as they are. */
async function shrink(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 1_500_000) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.86));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

/* ------------------------------------------------------------------ small pieces */

const Check = ({ size = 12, width = 2.1, className }: { size?: number; width?: number; className?: string }) => (
  <svg className={className} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3.5 8.5 6.5 11.5 12.5 4.5" /></svg>
);
const Cross = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><path d="M4 4l8 8M12 4l-8 8" /></svg>
);

function Label({ htmlFor, children, tight }: { htmlFor?: string; children: ReactNode; tight?: boolean }) {
  return <label htmlFor={htmlFor} className={`block text-[0.75rem] font-medium text-[#68625A] ${tight ? "mb-1" : "mb-1.5"}`}>{children}</label>;
}

function ErrorBanner({ error }: { error: StepError }) {
  if (!error) return null;
  return (
    <div role="alert" className="mb-3 flex items-center gap-2 rounded-xl border border-[#F0D5D5] bg-[#FBF1F1] px-3.5 py-2.5 text-[0.8125rem] font-medium text-[#A62B2B]">
      <svg className="shrink-0" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="8" cy="8" r="6" /><path d="M8 5v3.5M8 11h.01" /></svg>
      <span>{error.message}</span>
    </div>
  );
}

function YesNo({ value, onChange, name }: { value: boolean | null; onChange: (v: boolean) => void; name: string }) {
  const on = "ev-btn h-10 rounded-xl border border-[#CFE4D8] bg-[#EBF4EF] text-[0.8125rem] font-semibold text-[#2F6B4F]";
  const off = "ev-btn ev-btn-outline h-10 rounded-xl border border-[#ECEBE9] bg-white text-[0.8125rem] font-medium text-[#68625A]";
  return (
    <div className="mt-2.5 grid grid-cols-2 gap-2" role="group" aria-label={name}>
      <button type="button" aria-pressed={value === false} onClick={() => onChange(false)} className={value === false ? on : off}>No</button>
      <button type="button" aria-pressed={value === true} onClick={() => onChange(true)} className={value === true ? on : off}>Yes</button>
    </div>
  );
}

/* ------------------------------------------------------------------ the flow */

export function OnboardApplication({ token: initialToken, agency, initial }: { token: string; agency: string; initial: PacketView | null }) {
  const [step, setStep] = useState<StepNo>(() => startStep(initial));
  const [enterKey, setEnterKey] = useState(0);
  const [draft, setDraftState] = useState<ApplicationDraft>(() => initial?.draft ?? emptyDraft());
  const [idFiles, setIdFiles] = useState<IdFiles>(() => initial?.idFiles ?? {});
  const [error, setError] = useState<StepError>(null);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "idle">(initial ? "saved" : "idle");
  const [busy, setBusy] = useState(false);
  const [sigMode, setSigMode] = useState<"draw" | "type">("draw");
  const [typedSig, setTypedSig] = useState("");
  const [hasDrawn, setHasDrawn] = useState(false);
  const [uploading, setUploading] = useState<{ kind: IdKind; pct: number } | null>(null);
  const [submittedPhone, setSubmittedPhone] = useState(initial?.draft.phone ?? "");

  const tokenRef = useRef(initialToken);
  const draftRef = useRef(draft);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const dirty = useRef(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const pickKind = useRef<IdKind | null>(null);

  const today = useTodayChicago();

  /** One request at a time, in order: a kiosk's first save mints the token every later call uses. */
  const enqueue = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.current.then(fn, fn);
    chain.current = next.catch(() => undefined);
    return next;
  }, []);

  const adoptToken = useCallback((t: string) => {
    if (t === tokenRef.current) return;
    tokenRef.current = t;
    window.history.replaceState(null, "", `/onboard/${t}`);
  }, []);

  const flush = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (!dirty.current) return chain.current;
    dirty.current = false;
    return enqueue(async () => {
      const r = await saveApplication(tokenRef.current, { draft: draftRef.current });
      if ("error" in r) { setSaveState("idle"); return; }
      adoptToken(r.token);
      setSaveState(dirty.current ? "saving" : "saved");
    });
  }, [adoptToken, enqueue]);

  function update(patch: Partial<ApplicationDraft>) {
    const next = { ...draftRef.current, ...patch };
    draftRef.current = next;
    setDraftState(next);
    setError(null);
    dirty.current = true;
    setSaveState("saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flush(); }, 900);
  }

  // Save what is typed before the tab goes away.
  useEffect(() => {
    const away = () => { if (document.visibilityState === "hidden") void flush(); };
    document.addEventListener("visibilitychange", away);
    return () => document.removeEventListener("visibilitychange", away);
  }, [flush]);

  function go(n: StepNo) {
    setError(null);
    setStep(n);
    setEnterKey((k) => k + 1);
    window.scrollTo({ top: 0 });
  }

  function focusField(field?: string) {
    if (!field) return;
    setTimeout(() => document.getElementById(`ev-${field}`)?.focus(), 20);
  }

  async function advance(from: ApplicationStep, to: StepNo) {
    const d = draftRef.current;
    const ids = Object.keys(idFiles) as IdKind[];
    const local = from === "about" ? validateAbout(d, today) : from === "availability" ? validateAvailability(d) : validateDocuments(d, ids, today);
    if (!local.ok) { setError({ message: local.message, field: local.field }); focusField(local.field); return; }
    setBusy(true);
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    dirty.current = false;
    const r = await enqueue(() => saveApplication(tokenRef.current, { draft: draftRef.current, complete: from }));
    setBusy(false);
    if ("error" in r) { setError({ message: r.error, field: r.field }); focusField(r.field); return; }
    adoptToken(r.token);
    setIdFiles(r.view.idFiles);
    setSaveState("saved");
    go(to);
  }

  async function submit() {
    const d = draftRef.current;
    const sig: Signature | null = sigMode === "draw"
      ? (hasDrawn && canvasRef.current ? { type: "draw", data: canvasRef.current.toDataURL("image/png") } : null)
      : { type: "type", data: typedSig || `${d.firstName} ${d.lastName}`.trim() };
    const ids = Object.keys(idFiles) as IdKind[];
    const pre = [validateAbout(d, today), validateAvailability(d), validateDocuments(d, ids, today)];
    const bad = pre.findIndex((c) => !c.ok);
    if (bad >= 0) {
      const c = pre[bad] as { message: string };
      setError({ message: bad === 0 ? "Complete About you before submitting." : bad === 1 ? "Complete Your availability before submitting." : c.message });
      return;
    }
    const sc = validateSignature(sig);
    if (!sc.ok) { setError({ message: sc.message, field: sc.field }); focusField(sc.field); return; }
    setBusy(true);
    await flush();
    const r = await enqueue(() => submitApplication(tokenRef.current, { draft: draftRef.current, signature: sig }));
    setBusy(false);
    if ("error" in r) {
      setError({ message: r.error, field: r.field });
      if (r.step && r.step !== "sign") go(STEP_OF[r.step]);
      return;
    }
    setSubmittedPhone(d.phone);
    go(5);
  }

  /* ---------------- IDs */

  function pickFile(kind: IdKind) {
    pickKind.current = kind;
    fileInput.current?.click();
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const kind = pickKind.current;
    const raw = e.target.files?.[0];
    e.target.value = "";
    if (!kind || !raw) return;
    setError(null);
    if (!idTypeAllowed(raw.type)) { setError({ message: "Send a photo (JPEG, PNG, WebP or HEIC) or a PDF." }); return; }
    const file = await shrink(raw);
    if (file.size > ID_MAX_BYTES) { setError({ message: "That file is too large. Take the photo again, or send a smaller PDF." }); return; }
    await flush();
    setUploading({ kind, pct: 0 });
    const fd = new FormData();
    fd.set("kind", kind);
    fd.set("file", file);
    const result = await enqueue(() => new Promise<{ view?: PacketView; error?: string }>((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `/onboard/${tokenRef.current}/id`);
      xhr.upload.onprogress = (ev) => { if (ev.lengthComputable) setUploading({ kind, pct: Math.round((ev.loaded / ev.total) * 100) }); };
      xhr.onload = () => {
        try { resolve(JSON.parse(xhr.responseText)); } catch { resolve({ error: "That file could not be saved right now. Try again." }); }
      };
      xhr.onerror = () => resolve({ error: "No connection. Check your signal and try again." });
      xhr.send(fd);
    }));
    setUploading(null);
    if (result.error || !result.view) { setError({ message: result.error ?? "That file could not be saved right now. Try again." }); return; }
    setIdFiles(result.view.idFiles);
    setSaveState("saved");
  }

  async function removeId(kind: IdKind) {
    setError(null);
    const r = await enqueue(() => removeIdDocument(tokenRef.current, kind));
    if ("error" in r) { setError({ message: r.error }); return; }
    setIdFiles(r.view.idFiles);
  }

  /* ---------------- render */

  const stepLabel = step <= 4 ? `Step ${step} of 4` : "Complete";
  const enter = enterKey > 0 ? "ev-step-enter " : "";

  return (
    <div className="evapp flex min-h-dvh flex-col">
      <div className="ev-chrome sticky top-0 z-20 border-b border-[#ECEBE9]/80 pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-[52px] w-full max-w-[560px] items-center justify-between px-5">
          <span className="ev-wordmark truncate text-[1.0625rem] leading-none">{agency}</span>
          <div className="flex shrink-0 items-center gap-2.5">
            {step <= 4 && saveState !== "idle" && (
              saveState === "saving"
                ? <span className="text-[0.75rem] font-medium text-[#8C857D]">Saving...</span>
                : <span className="inline-flex items-center gap-1 text-[0.75rem] font-medium text-[#2F6B4F]"><Check />Saved</span>
            )}
            <span className="ev-num text-[0.75rem] font-medium text-[#68625A]" aria-live="polite">{stepLabel}</span>
          </div>
        </div>
        <div className="h-[2px] w-full overflow-hidden bg-[#F2F1F0]">
          <div className="ev-progress h-full bg-[#2F6B4F]" style={{ transform: `scaleX(${Math.min(step, 4) / 4})` }} />
        </div>
      </div>

      <input ref={fileInput} type="file" accept="image/*,.pdf,application/pdf" className="hidden" onChange={onFile} tabIndex={-1} aria-hidden />

      <main className="mx-auto flex w-full max-w-[560px] flex-1 flex-col">
        {step === 1 && (
          <>
            <div key={`s1-${enterKey}`} className={`${enter}flex-1 px-5 pb-5 pt-6`}>
              <h1 className="ev-serif ev-h1">Welcome to {agency}</h1>
              <p className="ev-p mt-2 text-[0.875rem] text-[#68625A]">Takes about 4 minutes. All fields are required unless marked optional.</p>
              <div className="mt-6 space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div><Label htmlFor="ev-firstName">First name</Label>
                    <input id="ev-firstName" type="text" autoComplete="given-name" className="ev-input h-11 w-full px-3.5" value={draft.firstName} onChange={(e) => update({ firstName: e.target.value })} /></div>
                  <div><Label htmlFor="ev-lastName">Last name</Label>
                    <input id="ev-lastName" type="text" autoComplete="family-name" className="ev-input h-11 w-full px-3.5" value={draft.lastName} onChange={(e) => update({ lastName: e.target.value })} /></div>
                </div>
                <div><Label htmlFor="ev-dob">Date of birth</Label>
                  <input id="ev-dob" type="date" autoComplete="bday" className="ev-input ev-num h-11 w-full px-3.5" value={draft.dob} max={today} onChange={(e) => update({ dob: e.target.value })} /></div>
                <div><Label htmlFor="ev-phone">Mobile phone</Label>
                  <input id="ev-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="(612) 555-0100" className="ev-input ev-num h-11 w-full px-3.5" value={draft.phone} onChange={(e) => update({ phone: formatUsPhone(e.target.value) })} /></div>
                <div><Label htmlFor="ev-email">Email address</Label>
                  <input id="ev-email" type="email" autoComplete="email" className="ev-input h-11 w-full px-3.5" value={draft.email} onChange={(e) => update({ email: e.target.value })} /></div>
                <div><Label htmlFor="ev-address1">Home address</Label>
                  <input id="ev-address1" type="text" autoComplete="street-address" className="ev-input h-11 w-full px-3.5" value={draft.address1} onChange={(e) => update({ address1: e.target.value })} /></div>
                <div className="grid grid-cols-5 gap-3">
                  <div className="col-span-3"><Label htmlFor="ev-city">City</Label>
                    <input id="ev-city" type="text" autoComplete="address-level2" className="ev-input h-11 w-full px-3.5" value={draft.city} onChange={(e) => update({ city: e.target.value })} /></div>
                  <div className="col-span-2"><Label htmlFor="ev-zip">ZIP code</Label>
                    <input id="ev-zip" type="text" inputMode="numeric" autoComplete="postal-code" className="ev-input ev-num h-11 w-full px-3.5" value={draft.zip} onChange={(e) => update({ zip: e.target.value.replace(/\D/g, "").slice(0, 5) })} /></div>
                </div>
              </div>
            </div>
            <Footer>
              <ErrorBanner error={error} />
              <button type="button" disabled={busy} onClick={() => void advance("about", 2)} className="ev-btn ev-btn-primary h-12 w-full rounded-xl bg-[#231F1D] text-[0.9375rem] font-semibold text-white">Continue</button>
              <div className="mt-3 flex items-center justify-center gap-1.5 text-[0.75rem] text-[#8C857D]">
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="3.5" y="7" width="9" height="6.5" rx="1.5" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" /></svg>
                <span>Private and encrypted</span>
              </div>
            </Footer>
          </>
        )}

        {step === 2 && (
          <>
            <div key={`s2-${enterKey}`} className={`${enter}flex-1 px-5 pb-5 pt-6`}>
              <h1 className="ev-serif ev-h1">Your availability</h1>
              <p className="ev-p mt-2 text-[0.875rem] text-[#68625A]">Choose the dates and times you are free to work. Your office assigns your role and shifts.</p>
              <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div><Label htmlFor="ev-earliestStartDate">Earliest start date</Label>
                  <input id="ev-earliestStartDate" type="date" min={today} className="ev-input ev-num h-11 w-full px-3.5" value={draft.earliestStartDate} onChange={(e) => update({ earliestStartDate: e.target.value })} /></div>
                <div><Label htmlFor="ev-targetHours">Target hours</Label>
                  <select id="ev-targetHours" className="ev-input h-11 w-full px-3.5" value={draft.targetHours} onChange={(e) => update({ targetHours: e.target.value })}>
                    <option value="" disabled>Choose</option>
                    {TARGET_HOURS.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select></div>
              </div>
              <Week draft={draft} update={update} />
              <div className="mt-5 flex items-center justify-between gap-3 rounded-2xl border border-[#ECEBE9] bg-[#FAFAF9] p-3.5">
                <span id="ev-license-label" className="text-[0.8125rem] font-medium leading-snug text-[#1A1816]">Valid MN driver&apos;s license &amp; insured vehicle</span>
                <button type="button" role="switch" aria-checked={draft.hasValidLicenseAndVehicle} aria-labelledby="ev-license-label" className="ev-switch"
                  onClick={() => update({ hasValidLicenseAndVehicle: !draft.hasValidLicenseAndVehicle })}><span className="ev-switch-thumb" /></button>
              </div>
              <div className="mt-4">
                <Label htmlFor="ev-umpiOrNpi">MN UMPI / NPI <span className="font-normal text-[#8C857D]">(optional)</span></Label>
                <input id="ev-umpiOrNpi" type="text" autoCapitalize="characters" autoComplete="off" placeholder="Leave blank if you do not have one yet" className="ev-input ev-num h-11 w-full px-3.5"
                  value={draft.umpiOrNpi} onChange={(e) => update({ umpiOrNpi: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10) })} />
              </div>
            </div>
            <Footer>
              <ErrorBanner error={error} />
              <div className="grid grid-cols-3 gap-2.5">
                <button type="button" onClick={() => go(1)} className="ev-btn ev-btn-outline col-span-1 h-12 rounded-xl border border-[#ECEBE9] bg-white text-[0.875rem] font-medium text-[#1A1816]">Back</button>
                <button type="button" disabled={busy} onClick={() => void advance("availability", 3)} className="ev-btn ev-btn-primary col-span-2 h-12 rounded-xl bg-[#231F1D] text-[0.9375rem] font-semibold text-white">Continue</button>
              </div>
            </Footer>
          </>
        )}

        {step === 3 && (
          <>
            <div key={`s3-${enterKey}`} className={`${enter}flex-1 px-5 pb-5 pt-6`}>
              <h1 className="ev-serif ev-h1">Documents &amp; consent</h1>
              <p className="ev-p mt-2 text-[0.875rem] text-[#68625A]">Upload two forms of ID and complete your background study disclosures.</p>
              <div className="mt-6 space-y-3">
                <IdCard idFiles={idFiles} uploading={uploading} onPick={pickFile} onRemove={(k) => void removeId(k)} />
                <Disclosures agency={agency} draft={draft} update={update} />
              </div>
            </div>
            <Footer>
              <ErrorBanner error={error} />
              <div className="grid grid-cols-3 gap-2.5">
                <button type="button" onClick={() => go(2)} className="ev-btn ev-btn-outline col-span-1 h-12 rounded-xl border border-[#ECEBE9] bg-white text-[0.875rem] font-medium text-[#1A1816]">Back</button>
                <button type="button" disabled={busy || !!uploading} onClick={() => void advance("documents", 4)} className="ev-btn ev-btn-primary col-span-2 h-12 rounded-xl bg-[#231F1D] text-[0.9375rem] font-semibold text-white">Continue</button>
              </div>
            </Footer>
          </>
        )}

        {step === 4 && (
          <>
            <div key={`s4-${enterKey}`} className={`${enter}flex-1 px-5 pb-5 pt-6`}>
              <h1 className="ev-serif ev-h1">Review &amp; sign</h1>
              <p className="ev-p mt-2 text-[0.875rem] text-[#68625A]">Confirm your details and sign below to send your application.</p>
              <Review draft={draft} idFiles={idFiles} onEdit={(n) => go(n)} />
              <div className="mt-5">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[0.75rem] font-medium text-[#68625A]">Electronic signature</span>
                  <div className="flex items-center gap-2">
                    <div className="ev-seg" role="radiogroup" aria-label="Signature method">
                      <button type="button" role="radio" aria-checked={sigMode === "draw"} className="ev-seg-btn" onClick={() => { setError(null); setSigMode("draw"); }}>Draw</button>
                      <button type="button" role="radio" aria-checked={sigMode === "type"} className="ev-seg-btn" onClick={() => { setError(null); setSigMode("type"); setHasDrawn(false); if (!typedSig) setTypedSig(`${draft.firstName} ${draft.lastName}`.trim()); }}>Type</button>
                    </div>
                    {sigMode === "draw" && (
                      <button type="button" className="ev-btn px-1.5 py-0.5 text-[0.75rem] font-medium text-[#68625A] hover:text-[#1A1816]" onClick={() => { clearCanvas(canvasRef.current); setHasDrawn(false); }}>Clear</button>
                    )}
                  </div>
                </div>
                {sigMode === "draw" ? (
                  <SignaturePad canvasRef={canvasRef} hasDrawn={hasDrawn} onDraw={() => { setHasDrawn(true); setError(null); }} />
                ) : (
                  <input id="ev-typedSignature" type="text" autoComplete="name" placeholder="Type your full legal name" aria-label="Type your full legal name"
                    className="ev-input ev-sig-type h-14 w-full px-4 text-[1.5rem]" value={typedSig} onChange={(e) => { setTypedSig(e.target.value); setError(null); }} />
                )}
                <p className="ev-p mt-3 text-[0.75rem] text-[#8C857D]">By signing, you confirm your answers are true and acknowledge: {ACK_ENGLISH}</p>
              </div>
            </div>
            <Footer>
              <ErrorBanner error={error} />
              <div className="grid grid-cols-3 gap-2.5">
                <button type="button" onClick={() => go(3)} className="ev-btn ev-btn-outline col-span-1 h-12 rounded-xl border border-[#ECEBE9] bg-white text-[0.875rem] font-medium text-[#1A1816]">Back</button>
                <button type="button" disabled={busy} onClick={() => void submit()} className="ev-btn ev-btn-ok col-span-2 h-12 rounded-xl bg-[#2F6B4F] text-[0.9375rem] font-semibold text-white">Submit application</button>
              </div>
            </Footer>
          </>
        )}

        {step === 5 && <Received agency={agency} first={draft.firstName} phone={submittedPhone || draft.phone} />}
      </main>
    </div>
  );
}

/** Today's Chicago date, YYYY-MM-DD, fixed for the page's life. */
function useTodayChicago(): string {
  const [today] = useState(() => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()));
  return today;
}

function Footer({ children }: { children: ReactNode }) {
  return <div className="border-t border-[#F2F1F0] bg-white px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3">{children}</div>;
}

/* ------------------------------------------------------------------ step 2: the week */

function Week({ draft, update }: { draft: ApplicationDraft; update: (p: Partial<ApplicationDraft>) => void }) {
  const week = draft.weeklyAvailability;
  const sum = availabilitySummary(week);
  const setDay = (i: number, next: ApplicationDraft["weeklyAvailability"][number]) => update({ weeklyAvailability: week.map((d, j) => (j === i ? next : d)) });
  return (
    <div className="mt-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[0.75rem] font-medium text-[#68625A]">Weekly hours</span>
        <div className="flex flex-wrap items-center gap-1">
          {PRESETS.map((p) => (
            <button key={p.key} type="button" onClick={() => update({ weeklyAvailability: applyPreset(p.key) })}
              className="ev-btn ev-btn-outline h-8 rounded-full border border-[#ECEBE9] bg-white px-2.5 text-[0.6875rem] font-medium text-[#68625A]">{p.label}</button>
          ))}
        </div>
      </div>
      <div className="divide-y divide-[#F2F1F0] overflow-hidden rounded-2xl border border-[#ECEBE9] bg-white">
        {DAYS.map((meta, i) => {
          const d = week.find((w) => w.day === meta.key) ?? { day: meta.key, enabled: false, startHour: 8, endHour: 16 };
          const idx = week.findIndex((w) => w.day === meta.key);
          return (
            <div key={meta.key} className="flex items-center justify-between gap-2 px-3 py-2">
              <button type="button" aria-pressed={d.enabled} aria-label={`${meta.label} available`} onClick={() => setDay(idx >= 0 ? idx : i, { ...d, enabled: !d.enabled })}
                className={`ev-btn h-10 w-[52px] shrink-0 rounded-full border text-[0.75rem] font-semibold ${d.enabled ? "border-[#CFE4D8] bg-[#EBF4EF] text-[#2F6B4F]" : "border-transparent bg-[#F4F3F1] text-[#8C857D]"}`}>{meta.label}</button>
              {d.enabled ? (
                <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
                  <select aria-label={`${meta.label} start time`} className="ev-input ev-num h-10 min-w-0 px-2 font-medium" value={d.startHour}
                    onChange={(e) => setDay(idx, setStart(d, Number(e.target.value)))}>
                    {START_HOURS.map((h) => <option key={h} value={h}>{compactHour(h)}</option>)}
                  </select>
                  <span className="shrink-0 select-none text-[0.75rem] text-[#8C857D]">–</span>
                  <select aria-label={`${meta.label} end time`} className="ev-input ev-num h-10 min-w-0 px-2 font-medium" value={d.endHour}
                    onChange={(e) => setDay(idx, { ...d, endHour: Number(e.target.value) })}>
                    {endOptions(d.startHour).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
              ) : (
                <span className="pr-1 text-[0.8125rem] text-[#8C857D]">Unavailable</span>
              )}
            </div>
          );
        })}
      </div>
      {sum.dayCount > 0
        ? <div className="ev-num mt-2 text-[0.75rem] font-medium text-[#2F6B4F]">{sum.dayCount} {sum.dayCount === 1 ? "day" : "days"} selected · {sum.totalHours} hrs/wk open</div>
        : <div className="mt-2 text-[0.75rem] text-[#8C857D]">Select at least one day</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ step 3 */

function IdCard({ idFiles, uploading, onPick, onRemove }: { idFiles: IdFiles; uploading: { kind: IdKind; pct: number } | null; onPick: (k: IdKind) => void; onRemove: (k: IdKind) => void }) {
  const count = Object.keys(idFiles).length;
  const ready = count >= 2;
  return (
    <div className="rounded-2xl border border-[#ECEBE9] bg-white p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-[0.875rem] font-semibold text-[#1A1816]">Two forms of ID</div>
          <div className="mt-0.5 text-[0.75rem] text-[#68625A]">Upload any two: Driver&apos;s license, U.S. Passport, or Social Security card.</div>
        </div>
        <span className={`ev-num shrink-0 rounded-full px-2.5 py-0.5 text-[0.6875rem] font-semibold ${ready ? "border border-[#CFE4D8] bg-[#EBF4EF] text-[#2F6B4F]" : "bg-[#FDF2EE] text-[#8F3F29]"}`}>
          {count} of 2 {ready ? "ready" : "· Required"}
        </span>
      </div>
      <div className="mt-2.5 divide-y divide-[#F2F1F0] border-t border-[#F2F1F0]">
        {ID_KINDS.map((k) => {
          const f = idFiles[k.key];
          const up = uploading?.kind === k.key ? uploading : null;
          return (
            <div key={k.key} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[0.8125rem] font-semibold text-[#1A1816]">
                  {f && <Check size={14} className="shrink-0 text-[#2F6B4F]" />}
                  <span>{k.label}</span>
                </div>
                {up ? (
                  <div className="mt-1.5 flex items-center gap-2" aria-live="polite">
                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-[#F2F1F0]"><div className="ev-upload-bar h-full bg-[#2F6B4F]" style={{ transform: `scaleX(${Math.max(0.04, up.pct / 100)})` }} /></div>
                    <span className="ev-num text-[0.6875rem] text-[#68625A]">{up.pct}%</span>
                  </div>
                ) : f ? (
                  <div className="mt-0.5 truncate text-[0.75rem] font-medium text-[#2F6B4F]">{f.fileName}</div>
                ) : (
                  <div className="mt-0.5 text-[0.75rem] text-[#68625A]">{k.desc}</div>
                )}
              </div>
              {f ? (
                <button type="button" disabled={!!uploading} onClick={() => onRemove(k.key)} className="ev-btn h-8 shrink-0 rounded-lg px-2.5 text-[0.75rem] font-medium text-[#68625A] hover:bg-[#F4F3F1] hover:text-[#1A1816]">Remove</button>
              ) : (
                <button type="button" disabled={!!uploading} onClick={() => onPick(k.key)} aria-label={`Upload ${k.label}`}
                  className="ev-btn ev-btn-outline h-9 shrink-0 rounded-lg border border-[#ECEBE9] bg-white px-3 text-[0.75rem] font-medium text-[#1A1816]">Upload</button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Disclosures({ agency, draft, update }: { agency: string; draft: ApplicationDraft; update: (p: Partial<ApplicationDraft>) => void }) {
  const names = draft.otherNames.length ? draft.otherNames : [""];
  const homes = draft.priorStateResidences.length ? draft.priorStateResidences : [emptyResidence()];
  const setHome = (i: number, patch: Partial<ApplicationDraft["priorStateResidences"][number]>) =>
    update({ priorStateResidences: homes.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  return (
    <div className="rounded-2xl border border-[#ECEBE9] bg-[#FAFAF9] p-4">
      <div className="text-[0.875rem] font-semibold text-[#1A1816]">Background Study Authorization</div>
      <p className="ev-p mt-1.5 text-[0.8125rem] text-[#68625A]">I authorize {agency} to submit a Minnesota Department of Human Services (NETStudy 2.0) background study and verify my employment eligibility.</p>

      <div className="mt-3.5 border-t border-[#ECEBE9] pt-3.5">
        <div className="text-[0.8125rem] font-semibold text-[#1A1816]">Have you ever been known by another name?</div>
        <div className="mt-0.5 text-[0.75rem] text-[#68625A]">Maiden name, former legal name, or alias.</div>
        <YesNo name="Known by another name" value={draft.knownByOtherName} onChange={(v) => {
          update({ knownByOtherName: v, otherNames: names });
          if (v) setTimeout(() => { const el = document.getElementById("ev-otherName-0") as HTMLInputElement | null; if (el && !el.value) el.focus(); }, 80);
        }} />
        <div className="ev-accordion" data-open={draft.knownByOtherName === true} inert={draft.knownByOtherName !== true}>
          <div>
            <div className="space-y-2 pt-3">
              {names.map((n, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input id={`ev-otherName-${i}`} type="text" aria-label={`Other name ${i + 1}`} placeholder="e.g., Maya Ali" className="ev-input h-11 w-full px-3.5" value={n}
                    onChange={(e) => update({ otherNames: names.map((x, j) => (j === i ? e.target.value : x)) })} />
                  {names.length > 1 && (
                    <button type="button" aria-label="Remove other name" onClick={() => update({ otherNames: names.filter((_, j) => j !== i) })}
                      className="ev-btn ev-btn-ghost inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-[#ECEBE9] bg-white text-[#68625A]"><Cross /></button>
                  )}
                </div>
              ))}
              {names.length < 6 && (
                <button type="button" onClick={() => { update({ otherNames: [...names, ""] }); setTimeout(() => document.getElementById(`ev-otherName-${names.length}`)?.focus(), 20); }}
                  className="ev-btn py-1 text-[0.8125rem] font-medium text-[#8F3F29] hover:text-[#6E2F1E]">+ Add another name</button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-3.5 border-t border-[#ECEBE9] pt-3.5">
        <div className="text-[0.8125rem] font-semibold text-[#1A1816]">Have you lived in another state in the last 5 years?</div>
        <div className="mt-0.5 text-[0.75rem] text-[#68625A]">Required for multi-state background verification.</div>
        <YesNo name="Lived in another state in the last 5 years" value={draft.livedOutOfState5Yrs} onChange={(v) => {
          update({ livedOutOfState5Yrs: v, priorStateResidences: homes });
          if (v) setTimeout(() => { const el = document.getElementById("ev-prior-addr-0") as HTMLInputElement | null; if (el && !el.value) el.focus(); }, 80);
        }} />
        <div className="ev-accordion" data-open={draft.livedOutOfState5Yrs === true} inert={draft.livedOutOfState5Yrs !== true}>
          <div>
            <div className="space-y-2.5 pt-3">
              {homes.map((r, i) => (
                <div key={i} className="space-y-2.5 rounded-xl border border-[#ECEBE9] bg-white p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="ev-num text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-[#8C857D]">Out-of-state address {i + 1}</span>
                    {homes.length > 1 && (
                      <button type="button" aria-label="Remove out-of-state address" onClick={() => update({ priorStateResidences: homes.filter((_, j) => j !== i) })}
                        className="ev-btn ev-btn-ghost inline-flex size-7 items-center justify-center rounded-lg text-[#68625A]"><Cross size={13} /></button>
                    )}
                  </div>
                  <div>
                    <Label htmlFor={`ev-prior-addr-${i}`} tight>Street address &amp; city</Label>
                    <input id={`ev-prior-addr-${i}`} type="text" placeholder="e.g., 410 Oak St, Madison" className="ev-input h-11 w-full px-3.5" value={r.address} onChange={(e) => setHome(i, { address: e.target.value })} />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div><Label htmlFor={`ev-prior-state-${i}`} tight>State</Label>
                      <input id={`ev-prior-state-${i}`} type="text" maxLength={2} autoCapitalize="characters" placeholder="WI" className="ev-input h-11 w-full px-3 uppercase" value={r.stateCode}
                        onChange={(e) => setHome(i, { stateCode: e.target.value.replace(/[^a-zA-Z]/g, "").toUpperCase().slice(0, 2) })} /></div>
                    <div><Label htmlFor={`ev-prior-from-${i}`} tight>From year</Label>
                      <input id={`ev-prior-from-${i}`} type="text" inputMode="numeric" maxLength={4} placeholder="2021" className="ev-input ev-num h-11 w-full px-3" value={r.fromYear}
                        onChange={(e) => setHome(i, { fromYear: e.target.value.replace(/\D/g, "").slice(0, 4) })} /></div>
                    <div><Label htmlFor={`ev-prior-to-${i}`} tight>To year</Label>
                      <input id={`ev-prior-to-${i}`} type="text" inputMode="numeric" maxLength={4} placeholder="2024" className="ev-input ev-num h-11 w-full px-3" value={r.toYear}
                        onChange={(e) => setHome(i, { toYear: e.target.value.replace(/\D/g, "").slice(0, 4) })} /></div>
                  </div>
                </div>
              ))}
              {homes.length < 6 && (
                <button type="button" onClick={() => { update({ priorStateResidences: [...homes, emptyResidence()] }); setTimeout(() => document.getElementById(`ev-prior-addr-${homes.length}`)?.focus(), 20); }}
                  className="ev-btn py-1 text-[0.8125rem] font-medium text-[#8F3F29] hover:text-[#6E2F1E]">+ Add another address</button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-3.5 border-t border-[#ECEBE9] pt-3.5">
        <button type="button" role="checkbox" aria-checked={draft.bgStudyConsent} onClick={() => update({ bgStudyConsent: !draft.bgStudyConsent })}
          className="ev-check flex w-full cursor-pointer items-center gap-2.5 rounded-lg py-1 text-left">
          <span className={`inline-flex size-5 shrink-0 items-center justify-center rounded-md ${draft.bgStudyConsent ? "bg-[#2F6B4F] text-white" : "border border-[#C9C4BC] bg-white"}`}>
            {draft.bgStudyConsent && <Check width={2.2} />}
          </span>
          <span className="text-[0.8125rem] font-medium text-[#1A1816]">I agree and authorize this background study</span>
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ step 4 */

function Edit({ n, what, onEdit }: { n: StepNo; what: string; onEdit: (n: StepNo) => void }) {
  return <button type="button" onClick={() => onEdit(n)} aria-label={`Edit ${what}`} className="ev-btn ev-btn-link shrink-0 rounded-md px-2 py-1 text-[0.75rem] font-medium text-[#8F3F29]">Edit</button>;
}
function Kicker({ children }: { children: ReactNode }) {
  return <div className="text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-[#8C857D]">{children}</div>;
}

function Review({ draft, idFiles, onEdit }: { draft: ApplicationDraft; idFiles: IdFiles; onEdit: (n: StepNo) => void }) {
  const ids = Object.keys(idFiles) as IdKind[];
  const docs = documentsLine(ids);
  const disc = disclosureLine(draft);
  const avail = availabilitySummary(draft.weeklyAvailability);
  const name = `${draft.firstName} ${draft.lastName}`.trim() || "Applicant";
  return (
    <div className="mt-5 divide-y divide-[#ECEBE9] rounded-2xl border border-[#ECEBE9] bg-[#FAFAF9]">
      <div className="flex items-start justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <Kicker>About you</Kicker>
          <div className="mt-0.5 truncate text-[0.8125rem] font-medium text-[#1A1816]">{name}</div>
          <div className="ev-num truncate text-[0.75rem] text-[#68625A]"><span className="whitespace-nowrap">{draft.phone}</span> · {draft.city}</div>
        </div>
        <Edit onEdit={onEdit} n={1} what="About you" />
      </div>
      <div className="flex items-start justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <Kicker>Availability</Kicker>
          <div className="ev-num mt-0.5 truncate text-[0.8125rem] font-medium text-[#1A1816]">Starts {shortDate(draft.earliestStartDate)} · {draft.targetHours}</div>
          <div className="ev-num truncate text-[0.75rem] text-[#68625A]">{avail.compactLine}{draft.hasValidLicenseAndVehicle ? " · Insured driver" : ""}</div>
        </div>
        <Edit onEdit={onEdit} n={2} what="Availability" />
      </div>
      <div className="flex items-start justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <Kicker>Documents &amp; consent</Kicker>
          <div className={`mt-0.5 truncate text-[0.8125rem] font-medium ${docs.ready ? "text-[#1A1816]" : "text-[#9A5B13]"}`}>{docs.text}</div>
          <div className={`text-[0.75rem] ${draft.bgStudyConsent ? "text-[#2F6B4F]" : "text-[#A62B2B]"}`}>{draft.bgStudyConsent ? "Background study authorized" : "Authorization needed"}</div>
          <div className={`ev-num mt-0.5 truncate text-[0.75rem] ${disc.warn ? "text-[#9A5B13]" : "text-[#68625A]"}`}>{disc.text}</div>
        </div>
        <Edit onEdit={onEdit} n={3} what="Documents and consent" />
      </div>
    </div>
  );
}

function clearCanvas(c: HTMLCanvasElement | null) {
  if (!c) return;
  const ctx = c.getContext("2d");
  ctx?.save();
  ctx?.setTransform(1, 0, 0, 1, 0, 0);
  ctx?.clearRect(0, 0, c.width, c.height);
  ctx?.restore();
}

/** A HiDPI drawing pad. Strokes are drawn straight to the canvas; nothing re-renders while drawing. */
function SignaturePad({ canvasRef, hasDrawn, onDraw }: { canvasRef: React.RefObject<HTMLCanvasElement | null>; hasDrawn: boolean; onDraw: () => void }) {
  // The latest callback, read by the listeners, so the pad is set up once and never resized mid-signature.
  const drawRef = useRef(onDraw);
  useEffect(() => { drawRef.current = onDraw; });
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.max(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(rect.width, 280) * dpr;
    canvas.height = 128 * dpr;
    const ctx = canvas.getContext("2d")!;
    ctx.scale(dpr, dpr);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = 2.1;
    ctx.strokeStyle = "#1A1816";
    let drawing = false, lastX = 0, lastY = 0;
    const pos = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const down = (e: PointerEvent) => {
      drawing = true;
      canvas.setPointerCapture(e.pointerId);
      const p = pos(e);
      lastX = p.x; lastY = p.y;
      ctx.beginPath(); ctx.moveTo(lastX, lastY); ctx.lineTo(lastX + 0.1, lastY + 0.1); ctx.stroke();
      drawRef.current();
    };
    const move = (e: PointerEvent) => {
      if (!drawing) return;
      const p = pos(e);
      const mx = (lastX + p.x) / 2, my = (lastY + p.y) / 2;
      ctx.beginPath(); ctx.moveTo(lastX, lastY); ctx.quadraticCurveTo(lastX, lastY, mx, my); ctx.stroke();
      lastX = p.x; lastY = p.y;
    };
    const up = () => { drawing = false; };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    return () => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
    };
  }, [canvasRef]);
  return (
    <div className="relative overflow-hidden rounded-2xl border border-[#ECEBE9] bg-white">
      <canvas ref={canvasRef} className="ev-sig-pad block h-[128px] w-full" role="img" aria-label="Signature pad. Sign with your finger or mouse." />
      <div className="pointer-events-none absolute inset-x-5 bottom-7 border-b border-dashed border-[#ECEBE9]" />
      <div className={`pointer-events-none absolute inset-x-0 bottom-2 text-center text-[0.75rem] text-[#8C857D] transition-opacity duration-150 ${hasDrawn ? "opacity-0" : ""}`}>Sign with your finger or mouse</div>
    </div>
  );
}

/* ------------------------------------------------------------------ step 5 */

const BURST = [
  { tx: "-58px", ty: "-36px", rot: "-35deg", bg: "#2F6B4F", w: 7, h: 7, r: "999px", delay: "60ms" },
  { tx: "54px", ty: "-40px", rot: "42deg", bg: "#B85A3F", w: 8, h: 5, r: "2px", delay: "80ms" },
  { tx: "-40px", ty: "-64px", rot: "-60deg", bg: "#D4A15E", w: 6, h: 6, r: "999px", delay: "70ms" },
  { tx: "38px", ty: "-66px", rot: "70deg", bg: "#84B69C", w: 8, h: 5, r: "2px", delay: "95ms" },
  { tx: "0px", ty: "-72px", rot: "18deg", bg: "#2F6B4F", w: 6, h: 9, r: "2px", delay: "65ms" },
  { tx: "-72px", ty: "-6px", rot: "-25deg", bg: "#B85A3F", w: 7, h: 5, r: "2px", delay: "100ms" },
  { tx: "72px", ty: "-8px", rot: "30deg", bg: "#D4A15E", w: 6, h: 6, r: "999px", delay: "90ms" },
  { tx: "-64px", ty: "28px", rot: "50deg", bg: "#84B69C", w: 6, h: 6, r: "999px", delay: "110ms" },
  { tx: "64px", ty: "26px", rot: "-45deg", bg: "#2F6B4F", w: 8, h: 5, r: "2px", delay: "105ms" },
  { tx: "-36px", ty: "50px", rot: "65deg", bg: "#D4A15E", w: 7, h: 5, r: "2px", delay: "120ms" },
  { tx: "38px", ty: "48px", rot: "-55deg", bg: "#B85A3F", w: 6, h: 6, r: "999px", delay: "115ms" },
  { tx: "-20px", ty: "-52px", rot: "35deg", bg: "#84B69C", w: 6, h: 8, r: "2px", delay: "85ms" },
  { tx: "22px", ty: "-50px", rot: "-40deg", bg: "#2F6B4F", w: 6, h: 6, r: "999px", delay: "95ms" },
  { tx: "2px", ty: "56px", rot: "22deg", bg: "#84B69C", w: 7, h: 5, r: "2px", delay: "125ms" },
];

function Received({ agency, first, phone }: { agency: string; first: string; phone: string }) {
  const steps = ["Background study queued", "Office verifies your two IDs", "Shift link sent by text"];
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
      <div className="relative flex size-16 items-center justify-center">
        {BURST.map((b, i) => (
          <span key={i} aria-hidden className="ev-confetti-dot" style={{
            ["--tx" as string]: b.tx, ["--ty" as string]: b.ty, ["--rot" as string]: b.rot, ["--delay" as string]: b.delay,
            width: b.w, height: b.h, borderRadius: b.r, background: b.bg, marginLeft: -b.w / 2, marginTop: -b.h / 2,
          }} />
        ))}
        <span aria-hidden className="ev-celebrate-ring absolute inset-0 rounded-full border-2 border-[#2F6B4F]" />
        <span className="ev-celebrate-badge relative inline-flex size-16 items-center justify-center rounded-full border border-[#CFE4D8] bg-[#EBF4EF] text-[#2F6B4F]">
          <svg width="26" height="26" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path className="ev-celebrate-check" d="M3.5 8.5 6.5 11.5 12.5 4.5" /></svg>
        </span>
      </div>
      <h1 className="ev-stagger-1 ev-serif ev-h1-done mt-6">Application received</h1>
      <p className="ev-stagger-2 ev-p mt-2.5 max-w-[300px] text-[0.875rem] text-[#68625A]">
        Thank you, {first || "there"}. {agency} has your application and will text next steps to{" "}
        <span className="ev-num whitespace-nowrap font-medium text-[#1A1816]">{phone || "your phone"}</span>.
      </p>
      <div className="ev-stagger-3 mt-7 w-full max-w-[420px] space-y-3 rounded-2xl border border-[#ECEBE9] bg-[#FAFAF9] p-4 text-left">
        <div className="text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-[#8C857D]">What happens next</div>
        {steps.map((s, i) => (
          <div key={s} className="flex items-center gap-2.5 text-[0.8125rem] text-[#1A1816]">
            <span className={`ev-num inline-flex size-5 items-center justify-center rounded-full text-[0.6875rem] font-semibold ${i === 0 ? "bg-[#EBF4EF] text-[#2F6B4F]" : "bg-[#F4F3F1] text-[#68625A]"}`}>{i + 1}</span>
            <span>{s}</span>
          </div>
        ))}
      </div>
      <p className="ev-stagger-4 mt-7 text-[0.8125rem] text-[#8C857D]">You can safely close this tab.</p>
    </div>
  );
}
