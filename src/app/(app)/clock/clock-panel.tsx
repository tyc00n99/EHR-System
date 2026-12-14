"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Select, cx } from "@/components/kit";
import { useOfflineSync } from "@/components/offline-sync-provider";
import { VoiceDictationBar } from "@/components/voice-dictation-bar";
import { VoiceGlowScope, VoiceGlowTarget } from "@/components/voice-glow";
import { haptic } from "@/lib/haptics";
import { bestMatch, NUDGE_PCT, type Fingerprint } from "@/lib/note-similarity";
import { clearDraft, enqueue, isNetworkError, loadDraft, loadPrints, newKey, saveDraft, savePrints, type QueuedOp } from "@/lib/offline-shift-queue";
import type { VisitTask } from "@/db/schema";
import { clockIn, clockOut } from "../visits/actions";
import { ClientVerification, type Verification } from "./client-verification";

/**
 * The mobile shift companion (Dec 11, 2026), Option 1W. Three states, decided from the server's
 * open visit and the phone's offline queue together:
 *  - idle: one tap clocks in (client, service and setting preselected);
 *  - on shift: the live timer, the setting, and the support plan outcomes (step 1), then the note,
 *    dictation, Audit protection and the client's confirmation (step 2);
 *  - saved on device: a clock-out waiting for signal.
 * Every punch is idempotent and timestamped on the phone; without signal it goes to IndexedDB and
 * `OfflineSyncProvider` replays it. GPS is read when the caregiver taps, never tracked, and never
 * blocks: with no fix the punch is saved and flagged for location review.
 */

type Status = NonNullable<VisitTask["status"]>;
export interface ClientOption {
  personId: string; name: string; first: string; oriented: boolean; hasPasskey: boolean;
  tasks: VisitTask[];
  agreements: { id: string; code: string; label: string }[];
}
export interface OpenShift {
  id: string; personId: string; name: string; first: string; code: string; label: string;
  clockInAt: string; placeOfService: string; tasks: VisitTask[]; evvLinked: boolean; gpsPending: boolean; hasPasskey: boolean;
}
/** The shift as the panel draws it: from the server, or from a clock-in still on the phone. */
interface Shift extends OpenShift { local: boolean; clockInKey: string | null }

const PLACES = [{ code: "12", label: "Home", tag: "12" }, { code: "99", label: "Community", tag: "99" }];
const IDENT = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";
const CARD = "rounded-[16px] bg-white shadow-[var(--shadow-card)]";
const INSET = "rounded-[16px] bg-[#F6F6F7]";
const CTA = "press dsp-cta flex h-[50px] w-full items-center justify-center gap-2 rounded-[14px] text-[16px] font-semibold disabled:opacity-60";
const fmtTime = (iso: string) => new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", timeZone: "America/Chicago" }).format(new Date(iso));
const fmtDay = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" }).format(new Date(iso));

/* ---------- GPS: read on demand, never tracked ---------- */

type Fix = { lat: number; lng: number; accuracy: number; at: number };
type GpsState = { kind: "idle" | "checking" | "off" } | { kind: "ok"; fix: Fix };

function readFix(timeout: number): Promise<Fix> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) return reject(new Error("unsupported"));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: Date.now() }),
      reject,
      { enableHighAccuracy: true, timeout, maximumAge: 15_000 },
    );
  });
}

function useGps() {
  const [state, setState] = useState<GpsState>({ kind: "idle" });
  const last = useRef<Fix | null>(null);
  const check = async () => {
    setState({ kind: "checking" });
    try { const fix = await readFix(12_000); last.current = fix; setState({ kind: "ok", fix }); return fix; }
    catch { setState({ kind: "off" }); return null; }
  };
  // One passive read when the screen opens, so the strip says whether the phone can place you.
  useEffect(() => { const t = window.setTimeout(() => { void check(); }, 0); return () => window.clearTimeout(t); }, []);
  /** The fix for a punch: a fresh read, else one from the last two minutes, else none (flagged for review). */
  const punch = async (): Promise<Fix | null> => {
    try { const fix = await readFix(8_000); last.current = fix; setState({ kind: "ok", fix }); return fix; }
    catch { return last.current && Date.now() - last.current.at < 120_000 ? last.current : null; }
  };
  return { state, check, punch };
}

/* ---------- readiness strip ---------- */

function Dot({ tone }: { tone: "ok" | "warn" | "muted" }) {
  return <span aria-hidden className={cx("size-1.5 shrink-0 rounded-full", tone === "ok" ? "bg-[#2F6B4F]" : tone === "warn" ? "bg-[#9A5B13]" : "bg-[#8C857D]")} />;
}
const PILL = "inline-flex h-8 items-center gap-1.5 rounded-full bg-[#F6F6F7] px-3 text-[13px] font-medium text-[#1A1816]";

function SyncPill({ label }: { label?: string }) {
  const { online, syncing, queue } = useOfflineSync();
  const waiting = queue.filter((q) => q.action !== "draft_note");
  const failed = waiting.some((q) => q.failed);
  const text = label ?? (syncing ? "Syncing…" : failed ? "Sync needs attention" : waiting.length ? `${waiting.length} ${waiting.length === 1 ? "shift" : "punches"} queued` : online ? "Offline ready" : "Offline, saving here");
  const tone = syncing ? "muted" : failed || waiting.length ? "warn" : online ? "ok" : "warn";
  return <span className={cx(PILL, "min-w-[118px]")} role="status"><Dot tone={tone} />{text}</span>;
}

function GpsPill({ gps }: { gps: ReturnType<typeof useGps> }) {
  const s = gps.state;
  const text = s.kind === "ok" ? `GPS ${Math.round(s.fix.accuracy)} m` : s.kind === "checking" ? "GPS…" : s.kind === "off" ? "GPS off" : "GPS";
  return (
    <button type="button" onClick={() => void gps.check()} disabled={s.kind === "checking"} aria-label={`${text}. Check location again`} className={cx(PILL, "press min-w-[86px] justify-center tabular-nums text-[#68625A]", s.kind === "ok" && s.fix.accuracy > 200 && "text-[#9A5B13]")}>
      {text}
    </button>
  );
}

function Strip({ gps, syncLabel }: { gps: ReturnType<typeof useGps>; syncLabel?: string }) {
  return <div className="flex h-8 items-center justify-between gap-2"><SyncPill label={syncLabel} /><GpsPill gps={gps} /></div>;
}

/* ---------- pieces ---------- */

function Segmented({ value, onChange, label }: { value: string; onChange: (code: string) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-[12px] bg-[#F6F6F7] p-1">
      {PLACES.map((p) => (
        <button key={p.code} type="button" role="radio" aria-checked={value === p.code} onClick={() => { onChange(p.code); }}
          className={cx("press h-11 flex-1 rounded-[10px] text-[15px] font-medium tabular-nums", value === p.code ? "bg-white text-[#1A1816] shadow-[var(--shadow-card)]" : "text-[#68625A]")}>
          {p.label} ({p.tag})
        </button>
      ))}
    </div>
  );
}

const NEXT: Record<Status, Status> = { planned: "met", met: "partial", partial: "not_met", not_met: "planned" };
const STATUS_LABEL: Record<Status, string> = { planned: "Planned", met: "Met", partial: "Partial", not_met: "Not met" };
const STATUS_CHIP: Record<Status, string> = {
  planned: "bg-transparent text-[#8C857D]",
  met: "bg-[#F6F6F7] text-[#68625A]",
  partial: "bg-[#FCF6EC] text-[#9A5B13]",
  not_met: "bg-[#FBF1F1] text-[#A62B2B]",
};

function Outcomes({ tasks, value, onChange, readOnly }: { tasks: VisitTask[]; value: Record<string, Status>; onChange?: (code: string, s: Status) => void; readOnly?: boolean }) {
  if (!tasks.length) return null;
  return (
    <section className={cx(CARD, "px-4 pb-2 pt-4")} aria-label="245D shift outcomes">
      <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#68625A]">245D shift outcomes</div>
      <ul className="mt-1.5">
        {tasks.map((t) => {
          const s = value[t.code] ?? "planned";
          const done = s === "met" || s === "partial";
          return (
            <li key={t.code}>
              <button type="button" disabled={readOnly} onClick={() => { onChange?.(t.code, NEXT[s]); }}
                aria-label={`${t.label}: ${STATUS_LABEL[s]}${readOnly ? "" : ". Tap to change"}`}
                className="press flex min-h-12 w-full items-center gap-3 rounded-[10px] py-1.5 text-left disabled:active:scale-100">
                <span aria-hidden className={cx("flex size-[22px] shrink-0 items-center justify-center rounded-[6px] transition-colors duration-150", done ? "bg-[#231F1D] text-white" : "bg-[#F6F6F7] text-transparent")}><Check className="size-3.5" strokeWidth={3} /></span>
                <span className="min-w-0 flex-1 text-[15px] leading-snug text-[#1A1816]">{t.label}</span>
                <span className={cx("inline-flex h-7 w-[72px] shrink-0 items-center justify-center rounded-full text-[13px] font-medium transition-colors duration-150", STATUS_CHIP[s])}>{STATUS_LABEL[s]}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function useClock(since: string) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  const s = Math.max(0, Math.floor((now - new Date(since).getTime()) / 1000));
  return `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function Heading({ name, code, label }: { name: string; code: string; label: string }) {
  return (
    <div>
      <h1 className="font-display text-[25px] font-medium leading-[1.15] tracking-[-0.01em] text-[#1A1816]">{name}</h1>
      <div className="mt-1.5 flex min-w-0 items-center gap-2">
        <span className={cx(IDENT, "rounded-[6px] bg-[#F6F6F7] px-2 py-0.5 text-[13px] font-medium text-[#1A1816]")}>{code}</span>
        <span className="truncate text-[14px] text-[#68625A]">{label}</span>
      </div>
    </div>
  );
}

/* ---------- the panel ---------- */

export function ClockPanel({ open, clients, preselect, isDsp }: { open: OpenShift | null; clients: ClientOption[]; preselect: string | null; isDsp: boolean }) {
  const { queue, ready } = useOfflineSync();
  const gps = useGps();
  const ops = queue.filter((q) => !q.failed && q.action !== "draft_note");
  const failed = queue.filter((q) => q.failed);

  // A clock-out waiting on the phone closes the shift as far as this screen is concerned.
  const pendingOut = ops.find((q) => q.action === "clock_out");
  const localIn = [...ops].reverse().find((q) => q.action === "clock_in" && !ops.some((o) => o.action === "clock_out" && o.payload.clockInKey === q.idempotencyKey));

  let shift: Shift | null = null;
  if (open && !(pendingOut && pendingOut.payload.visitId === open.id)) shift = { ...open, local: false, clockInKey: null };
  else if (!open && localIn?.display) {
    const c = clients.find((x) => x.personId === localIn.display!.personId);
    shift = {
      id: `key:${localIn.idempotencyKey}`, personId: localIn.display.personId, name: localIn.display.personName, first: c?.first ?? localIn.display.personName.split(" ")[0],
      code: [localIn.display.serviceCode, ...localIn.display.modifiers].join(" "), label: localIn.display.serviceLabel,
      clockInAt: localIn.clientRecordedAt, placeOfService: String(localIn.payload.placeOfService ?? "12"), tasks: c?.tasks ?? [],
      evvLinked: false, gpsPending: localIn.lat == null, hasPasskey: false, local: true, clockInKey: localIn.idempotencyKey,
    };
  }

  return (
    <div className="pb-4">
      {failed.length > 0 && <FailedOps ops={failed} />}
      {shift ? <ActiveShift key={shift.id} shift={shift} gps={gps} />
        : pendingOut && ready ? <SavedOnDevice op={pendingOut} gps={gps} />
        : <ClockIn clients={clients} preselect={preselect} isDsp={isDsp} gps={gps} />}
    </div>
  );
}

function FailedOps({ ops }: { ops: QueuedOp[] }) {
  return (
    <div role="alert" className="mb-4 rounded-[14px] bg-[#FBF1F1] px-4 py-3 text-[14px] text-[#A62B2B]">
      <div className="font-semibold">A saved punch could not sync</div>
      {ops.map((o) => <p key={o.idempotencyKey} className="mt-1 leading-snug">{o.display?.personName ? `${o.display.personName}: ` : ""}{o.lastError}</p>)}
      <p className="mt-1 leading-snug">It stays on this phone. Show this to your supervisor so they can enter the visit.</p>
    </div>
  );
}

function SavedOnDevice({ op, gps }: { op: QueuedOp; gps: ReturnType<typeof useGps> }) {
  const { flush, online } = useOfflineSync();
  return (
    <div className="space-y-5">
      <Strip gps={gps} />
      <div className={cx(INSET, "px-5 py-6")}>
        <div className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.08em] text-[#68625A]"><Dot tone="warn" /> Saved on device</div>
        <h1 className="mt-2 font-display text-[25px] font-medium leading-[1.15] text-[#1A1816]">Will auto-sync when signal returns</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-[#68625A]">
          Clocked out at <span className="tabular-nums text-[#1A1816]">{fmtTime(op.clientRecordedAt)}</span>. That time is what the agency records, whenever this phone reconnects. You can close the app.
        </p>
      </div>
      <button type="button" onClick={() => void flush()} disabled={!online} className={cx(CTA)}>{online ? "Sync now" : "Waiting for signal"}</button>
    </div>
  );
}

/* ---------- idle: one-tap clock-in ---------- */

function ClockIn({ clients, preselect, isDsp, gps }: { clients: ClientOption[]; preselect: string | null; isDsp: boolean; gps: ReturnType<typeof useGps> }) {
  const router = useRouter();
  const [personId, setPersonId] = useState(preselect ?? clients[0]?.personId ?? "");
  const client = clients.find((c) => c.personId === personId) ?? clients[0];
  const [agreementId, setAgreementId] = useState(client?.agreements[0]?.id ?? "");
  const agreement = client?.agreements.find((a) => a.id === agreementId) ?? client?.agreements[0];
  const [place, setPlace] = useState("12");
  const [busy, setBusy] = useState<"locating" | "sending" | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!client || !agreement) {
    return (
      <div className="space-y-5">
        <Strip gps={gps} />
        <div className={cx(INSET, "px-5 py-6")}>
          <h1 className="font-display text-[25px] font-medium text-[#1A1816]">Nothing to clock against</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-[#68625A]">{isDsp ? "You have no assigned clients with an active service agreement today. Ask your supervisor to assign you." : "No client has an active service agreement today. A supervisor needs to add one first."}</p>
        </div>
      </div>
    );
  }

  const go = async () => {
    setError(null);
    setBusy("locating");
    const key = newKey();
    const at = new Date().toISOString();
    const fix = await gps.punch();
    setBusy("sending");
    const payload = { personId: client.personId, serviceAgreementId: agreement.id, placeOfService: place };
    const display = { personId: client.personId, personName: client.name, serviceLabel: agreement.label, serviceCode: agreement.code.split(" ")[0], modifiers: agreement.code.split(" ").slice(1) };
    const save = async () => {
      await enqueue({ idempotencyKey: key, action: "clock_in", payload, clientRecordedAt: at, lat: fix?.lat ?? null, lng: fix?.lng ?? null, accuracy: fix?.accuracy ?? null, display });
      haptic("success");
      toast.success("Saved on device. It will auto-sync when signal returns.");
    };
    try {
      if (!navigator.onLine) { await save(); return; }
      const r = await clockIn({ ...payload, lat: fix?.lat ?? null, lng: fix?.lng ?? null, accuracy: fix?.accuracy ?? null, idempotencyKey: key });
      if (r.ok) { haptic("success"); if (r.warning) toast.warning(r.warning); if (r.authWarning) toast.warning(r.authWarning, { duration: 12000 }); router.refresh(); return; }
      if (r.retry) { await save(); return; }
      setError(r.message);
      haptic("error");
    } catch (e) {
      if (isNetworkError(e)) await save();
      else setError("Could not clock in. Try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      <Strip gps={gps} />
      <div>
        <div className="text-[13px] font-semibold uppercase tracking-[0.08em] text-[#68625A]">Start shift</div>
        <h1 className="mt-1 font-display text-[25px] font-medium leading-[1.15] tracking-[-0.01em] text-[#1A1816]">{client.name}</h1>
      </div>
      {(clients.length > 1 || client.agreements.length > 1) && (
        <div className="grid min-w-0 grid-cols-1 gap-3">
          {clients.length > 1 && (
            <label className="block min-w-0"><span className="mb-1.5 block text-[13px] font-medium text-[#68625A]">Client</span>
              <Select value={personId} onChange={(e) => { const id = e.target.value; setPersonId(id); setAgreementId(clients.find((c) => c.personId === id)?.agreements[0]?.id ?? ""); }} className="h-12 min-w-0 max-w-full rounded-[12px] text-base sm:text-sm">
                {clients.map((c) => <option key={c.personId} value={c.personId}>{c.name}</option>)}
              </Select>
            </label>
          )}
          {client.agreements.length > 1 && (
            <label className="block min-w-0"><span className="mb-1.5 block text-[13px] font-medium text-[#68625A]">Service</span>
              <Select value={agreement.id} onChange={(e) => setAgreementId(e.target.value)} className="h-12 min-w-0 max-w-full rounded-[12px] text-base sm:text-sm">
                {client.agreements.map((a) => <option key={a.id} value={a.id}>{a.code}, {a.label}</option>)}
              </Select>
            </label>
          )}
        </div>
      )}
      {client.agreements.length === 1 && (
        <div className="-mt-3 flex min-w-0 items-center gap-2">
          <span className={cx(IDENT, "rounded-[6px] bg-[#F6F6F7] px-2 py-0.5 text-[13px] font-medium text-[#1A1816]")}>{agreement.code}</span>
          <span className="truncate text-[14px] text-[#68625A]">{agreement.label}</span>
        </div>
      )}
      <Segmented value={place} onChange={setPlace} label="Where the visit happens" />
      <Outcomes tasks={client.tasks} value={{}} readOnly />
      {!client.oriented && (
        <div className="rounded-[14px] bg-[#FCF6EC] px-4 py-3 text-[14px] leading-snug text-[#9A5B13]">
          <div className="font-semibold">Orientation needed first</div>
          Your supervisor has not recorded your orientation to {client.first}&apos;s support plan. It is required before unsupervised contact.
        </div>
      )}
      <div className="h-5 text-[14px] text-[#A62B2B]" role="alert">{error}</div>
      <button type="button" onClick={() => void go()} disabled={Boolean(busy) || !client.oriented} className={CTA}>
        {busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : null}
        {busy === "locating" ? "Checking location…" : busy === "sending" ? "Clocking in…" : "Clock in"}
      </button>
      <p className="text-center text-[13px] text-[#68625A]">Location is read once at clock-in and once at clock-out for EVV. Never in between.</p>
    </div>
  );
}

/* ---------- on shift ---------- */

function ActiveShift({ shift, gps }: { shift: Shift; gps: ReturnType<typeof useGps> }) {
  const router = useRouter();
  const { online } = useOfflineSync();
  const elapsed = useClock(shift.clockInAt);
  const [step, setStep] = useState<"shift" | "document">("shift");
  const [dir, setDir] = useState<"in" | "back">("in");
  const [place, setPlace] = useState(PLACES.some((p) => p.code === shift.placeOfService) ? shift.placeOfService : "99");
  const [outcomes, setOutcomes] = useState<Record<string, Status>>(() => Object.fromEntries(shift.tasks.map((t) => [t.code, t.status ?? (t.completed ? "met" : "planned")])));
  const [note, setNote] = useState("");
  const faceIdReady = shift.hasPasskey && online && !shift.local;
  const [verify, setVerify] = useState<Verification>({ mode: faceIdReady ? "faceid" : "pin", code: "", unable: false, reason: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draftState, setDraftState] = useState<"none" | "saved">("none");
  const dirty = useRef(false);
  const latest = useRef({ note, outcomes, place });
  useEffect(() => { latest.current = { note, outcomes, place }; }, [note, outcomes, place]);

  // Bring back what was written before the app was closed.
  useEffect(() => {
    let live = true;
    void loadDraft(shift.id).then((d) => {
      if (!live || !d) return;
      if (d.note) setNote(d.note);
      if (d.outcomes && Object.keys(d.outcomes).length) setOutcomes((o) => ({ ...o, ...(d.outcomes as Record<string, Status>) }));
      if (d.placeOfService) setPlace(d.placeOfService);
      setDraftState("saved");
    });
    return () => { live = false; };
  }, [shift.id]);

  // Every three seconds, anything changed is written to the phone.
  useEffect(() => {
    const t = window.setInterval(() => {
      if (!dirty.current) return;
      dirty.current = false;
      const { note: n, outcomes: o, place: p } = latest.current;
      void saveDraft({ id: shift.id, note: n, outcomes: o, placeOfService: p, savedAt: new Date().toISOString() }).then(() => setDraftState("saved"));
    }, 3000);
    return () => window.clearInterval(t);
  }, [shift.id]);
  const touch = () => { dirty.current = true; };

  const similarity = useSimilarity(shift.personId, shift.local ? null : shift.id, note);
  const toDocument = () => { setDir("in"); setStep("document"); };
  const toShift = () => { setDir("back"); setStep("shift"); };

  const finish = async () => {
    setError(null);
    if (!note.trim()) { setError("Write the shift note before clocking out."); return; }
    if (verify.unable && verify.reason.trim().length < 5) { setError(`Say why ${shift.first} could not sign.`); return; }
    const mode = verify.unable ? "unable" : verify.mode === "faceid" && faceIdReady ? "faceid" : "pin";
    if (mode === "pin" && !/^\d{6}$/.test(verify.code)) { setError(`${shift.first} enters their 6-digit code.`); return; }
    setBusy(true);
    const key = newKey();
    const at = new Date().toISOString();
    const fix = await gps.punch();
    const signature = mode === "unable" ? { mode, reason: verify.reason.trim() } as const : mode === "pin" ? { mode, code: verify.code } as const : { mode } as const;
    const payload = { ...(shift.local ? { clockInKey: shift.clockInKey! } : { visitId: shift.id }), placeOfService: place, outcomes, shiftNote: note.trim(), signature };
    const display = { personId: shift.personId, personName: shift.name, serviceLabel: shift.label, serviceCode: shift.code.split(" ")[0], modifiers: shift.code.split(" ").slice(1) };
    const save = async () => {
      await enqueue({ idempotencyKey: key, action: "clock_out", payload, clientRecordedAt: at, lat: fix?.lat ?? null, lng: fix?.lng ?? null, accuracy: fix?.accuracy ?? null, display });
      await clearDraft(shift.id);
      haptic("success");
      toast.success("Saved on device. It will auto-sync when signal returns.");
    };
    try {
      if (!navigator.onLine) { await save(); return; }
      // A shift that started offline is found by its clock-in key; if that clock-in has not synced yet, this waits behind it in the queue.
      const r = await clockOut({ ...payload, lat: fix?.lat ?? null, lng: fix?.lng ?? null, accuracy: fix?.accuracy ?? null, idempotencyKey: key });
      if (!r.ok) {
        if (r.retry) { await save(); return; }
        setError(r.message); haptic("error"); return;
      }
      await clearDraft(shift.id);
      haptic("success");
      if (r.warning) toast.warning(r.warning);
      if (mode === "faceid") {
        // The visit is closed; the client confirms it with their passkey on this phone.
        const res = await fetch(`/api/client-sign/visit/${r.visitId}/start`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).then((x) => x.json()).catch(() => null) as { ok?: boolean; signUrl?: string } | null;
        if (res?.ok && res.signUrl) { router.push(`${new URL(res.signUrl).pathname}?next=${encodeURIComponent(`/visits/${r.visitId}?done=1`)}`); return; }
        toast.message(`Clocked out. ${shift.first} can sign from the note.`);
      }
      router.push(`/visits/${r.visitId}?done=1`);
    } catch (e) {
      if (isNetworkError(e)) await save();
      else setError("Could not clock out. Try again.");
    } finally {
      setBusy(false);
    }
  };

  if (step === "shift") {
    return (
      <div key="shift" className={cx("flex min-h-[calc(100dvh-180px)] flex-col gap-5", dir === "back" && "dsp-step-back")}>
        <Strip gps={gps} />
        <Heading name={shift.name} code={shift.code} label={shift.label} />
        <section className={cx(INSET, "h-[148px] px-5 py-4")} aria-label="Shift in progress">
          <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#68625A]">Shift in progress</div>
          <div className="mt-1 text-[40px] font-semibold leading-none tracking-[-0.02em] text-[#1A1816] tabular-nums" aria-live="off">{elapsed}</div>
          <div className="mt-3 flex items-center justify-between gap-2 text-[14px]">
            <span className="text-[#68625A]">Started <span className="tabular-nums">{fmtTime(shift.clockInAt)}</span></span>
            <span className="font-semibold text-[#1A1816]">{shift.local ? "Saved on device" : shift.evvLinked ? "HHAX Linked" : "EVV pending"}</span>
          </div>
        </section>
        <Segmented value={place} onChange={(c) => { setPlace(c); touch(); }} label="Place of service" />
        <Outcomes tasks={shift.tasks} value={outcomes} onChange={(code, s) => { setOutcomes((o) => ({ ...o, [code]: s })); touch(); }} />
        {shift.gpsPending && <p className="rounded-[12px] bg-[#FCF6EC] px-4 py-2.5 text-[13px] text-[#9A5B13]">No GPS fix at clock-in. The visit is saved and flagged for location review.</p>}
        <div className="sticky bottom-[calc(76px+env(safe-area-inset-bottom))] mt-auto pt-2 md:bottom-4">
          <button type="button" onClick={toDocument} className={CTA}>Clock out &amp; document</button>
        </div>
      </div>
    );
  }

  const flagged = similarity && similarity.pct >= NUDGE_PCT;
  return (
    <div key="document" className="dsp-step-in flex flex-col gap-4">
      <div className="flex h-8 items-center justify-between">
        <button type="button" onClick={toShift} className="press -ml-2 inline-flex h-10 items-center gap-1 rounded-[10px] px-2 text-[15px] font-medium text-[#68625A]"><ChevronLeft className="size-5" aria-hidden />Back</button>
        <SyncPill label={draftState === "saved" ? (online ? "Synced draft" : "Draft on phone") : online ? "Offline ready" : "Offline, saving here"} />
      </div>
      <h1 className="font-display text-[25px] font-medium leading-[1.15] tracking-[-0.01em] text-[#1A1816]">Document &amp; Sign Off</h1>
      <VoiceGlowScope>
      <VoiceDictationBar personId={shift.personId} clientFirst={shift.first} disabled={busy} onInsert={(t) => { setNote((n) => (n.trim() ? `${n.trim()} ${t}` : t)); touch(); }} />
      <label className="block">
        <span className="sr-only">Shift note</span>
        <VoiceGlowTarget type="mobile" borderRadius={16}>
        <textarea value={note} onChange={(e) => { setNote(e.target.value); touch(); }}
          placeholder={`What ${shift.first} did today, the support you gave, how ${shift.first} responded, and anything the next shift needs to know.`}
          className="h-[168px] w-full resize-none rounded-[16px] bg-[#F6F6F7] px-4 py-3.5 text-base leading-relaxed text-[#1A1816] placeholder:text-[#8C857D] focus:outline-none focus:ring-2 focus:ring-[#B85A3F]/35 sm:text-sm sm:leading-relaxed" />
        </VoiceGlowTarget>
      </label>
      </VoiceGlowScope>
      {/* Reserved height: the nudge fades in and out without moving anything below it. */}
      <div className="h-[64px]" aria-live="polite">
        <div className={cx("dsp-fade flex h-full items-center rounded-[14px] px-4 text-[14px] leading-snug", flagged ? "bg-[#FCF6EC] text-[#9A5B13] opacity-100" : "opacity-0")}>
          {flagged && <p><span className="font-semibold">Audit protection:</span> Close match to your {fmtDay(similarity!.at)} visit. Add one specific detail from today.</p>}
        </div>
      </div>
      <section className={cx(CARD, "p-4")} aria-label="Client verification">
        <ClientVerification value={verify} onChange={setVerify} firstName={shift.first} faceIdReady={faceIdReady}
          faceIdNote={shift.local ? "Face ID needs this shift to sync first. Use the code." : !online ? "Face ID needs signal. Use the code." : !shift.hasPasskey ? `${shift.first} has no Face ID set up yet. Use the code.` : undefined} />
        <div className="mt-3 h-5 truncate text-[14px] text-[#A62B2B]" role="alert">{error}</div>
        <button type="button" onClick={() => void finish()} disabled={busy} className={cx(CTA, "mt-1")}>
          {busy && <Loader2 className="size-5 animate-spin" aria-hidden />}
          {busy ? "Clocking out…" : !verify.unable && verify.mode === "faceid" && faceIdReady ? "Verify Face ID & Clock Out" : "Clock Out"}
        </button>
        <button type="button" onClick={() => setVerify((v) => ({ ...v, unable: !v.unable }))} className="press mt-2 flex h-11 w-full items-center justify-center rounded-[10px] text-[14px] text-[#68625A]">
          {verify.unable ? `${shift.first} can sign after all` : "Client unable to sign"}
        </button>
      </section>
      <p className="flex items-center justify-center gap-2 text-[13px] text-[#68625A]"><Dot tone="ok" /> Basement-safe offline queue ready</p>
    </div>
  );
}

/* ---------- Audit protection, scored on the phone ---------- */

type Baseline = { id: string; at: string; fp: Fingerprint };

function useSimilarity(personId: string, visitId: string | null, text: string) {
  const [baselines, setBaselines] = useState<Baseline[]>([]);
  const [result, setResult] = useState<{ pct: number; at: string } | null>(null);
  useEffect(() => {
    let live = true;
    const q = new URLSearchParams({ personId, ...(visitId ? { visitId } : {}) });
    fetch(`/api/visits/similarity?${q}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("unavailable"))))
      .then(async (j: { baselines: Baseline[] }) => {
        if (!live) return;
        setBaselines(j.baselines);
        await savePrints({ personId, savedAt: new Date().toISOString(), baselines: j.baselines });
      })
      .catch(async () => { const cached = await loadPrints(personId); if (live && cached) setBaselines(cached.baselines); });
    return () => { live = false; };
  }, [personId, visitId]);
  // 500 ms after the caregiver stops typing.
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (!text.trim() || !baselines.length) { setResult(null); return; }
      const best = bestMatch(text, baselines);
      setResult(best ? { pct: best.pct, at: best.match.at } : null);
    }, 500);
    return () => window.clearTimeout(t);
  }, [text, baselines]);
  return useMemo(() => result, [result]);
}
