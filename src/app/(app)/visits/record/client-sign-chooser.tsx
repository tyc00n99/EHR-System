"use client";

/**
 * How the client co-signs a finished note: Face ID on the client's own phone (a QR code or a
 * texted link), or their private 6-digit code entered on this phone.
 *
 * Motion follows the Dec 9, 2026 spec: entry is instant and quiet, the one focal moment is the
 * signed receipt. Only transform, opacity, border-color and stroke-dashoffset animate (classes
 * `sig-*` in globals.css), and reduced motion drops every travel, scale and shake.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import { Dialog as SheetPrimitive } from "@base-ui/react/dialog";
import { Copy, Delete, Loader2, MessageSquare, RefreshCw, ScanFace } from "lucide-react";
import { toast } from "sonner";
import { cx } from "@/components/kit";
import { haptic } from "@/lib/haptics";

type Link = { signUrl: string; expiresAt: string; hasPasskey: boolean };
type Mode = "faceid" | "pin";
export type SignedInfo = { at: string; method: "faceid" | "pin" };

const BTN = "inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-line bg-white px-3 text-[13px] font-medium text-text-strong hover:bg-[#F6F6F7] disabled:opacity-60";
const INK = "#1A1816";

/** Matches Tailwind's `sm` breakpoint: under 640px the phone gets the sheet and the touch pad. */
function usePhone() {
  return useSyncExternalStore(
    (cb) => { const m = window.matchMedia("(max-width: 639.98px)"); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); },
    () => window.matchMedia("(max-width: 639.98px)").matches,
    () => false,
  );
}

const fmtSigned = (d: Date) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d) + " CT";

export function ClientSignChooser({
  visitId, clientName, signWithCode, signed,
}: {
  visitId: string;
  clientName?: string | null;
  /** The existing server action, unchanged: checks the code and records the signature. */
  signWithCode: (code: string) => Promise<{ ok: boolean; message?: string }>;
  /** Already signed when the page loaded: shows the receipt with no animation. */
  signed?: SignedInfo | null;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("faceid");
  const [done, setDone] = useState<(SignedInfo & { live: boolean }) | null>(signed ? { ...signed, live: false } : null);
  const who = clientName || "The client";

  const finish = useCallback((info: SignedInfo) => {
    setDone({ ...info, live: true });
    haptic("success");
    // Let the receipt land before the page re-reads the note.
    window.setTimeout(() => router.refresh(), 700);
  }, [router]);

  if (done) return <Receipt who={who} info={done} />;

  return (
    <div className="mt-2 w-full">
      <div role="tablist" aria-label="How the client signs" className="relative grid h-9 w-full max-w-[360px] grid-cols-2 rounded-[9px] border border-line bg-[#F6F6F7] p-0.5">
        <span aria-hidden className="sig-thumb pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-[7px] bg-white shadow-[0_1px_2px_rgba(17,24,39,0.08)]" style={{ transform: mode === "pin" ? "translateX(100%)" : "translateX(0)" }} />
        {(["faceid", "pin"] as const).map((m) => (
          <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={cx("relative z-[1] rounded-[7px] text-[13px] font-medium", mode === m ? "text-text-strong" : "text-muted-foreground hover:text-text")}>
            {m === "faceid" ? "Face ID (client's phone)" : "6-digit code"}
          </button>
        ))}
      </div>
      {/* Both panels share one stable minimum height, so switching tabs never moves the page. */}
      <div className="mt-3 min-h-[176px]">
        {mode === "faceid"
          ? <FaceIdPanel visitId={visitId} who={who} onSigned={(at) => finish({ at, method: "faceid" })} />
          : <PinPanel who={who} signWithCode={signWithCode} onSigned={(at) => finish({ at, method: "pin" })} />}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------- */
/* Receipt: the one focal moment.                                                                 */

function Receipt({ who, info }: { who: string; info: SignedInfo & { live: boolean } }) {
  const when = fmtSigned(new Date(info.at));
  const text = info.method === "faceid" ? `Signed ${when} — Face ID` : `Signed ${when} w/ PIN`;
  return (
    <div className={cx("mt-2 flex min-h-11 items-center gap-3 rounded-[10px] border border-[#a7f3d0] bg-[#EBF4EF] px-4 py-2.5", info.live && "sig-receipt")} role="status">
      <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-text-strong">{who}</span>
      <span className="relative inline-flex size-5 shrink-0 items-center justify-center">
        {info.live && <span aria-hidden className="sig-badge-ring absolute inset-0 rounded-full bg-[var(--sig-ok)]" />}
        <span className={cx("relative inline-flex size-5 items-center justify-center rounded-full bg-[var(--sig-ok)]", info.live && "sig-badge")}>
          <svg viewBox="0 0 12 12" className="size-3" aria-hidden><path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={info.live ? "sig-check" : undefined} /></svg>
        </span>
      </span>
      <span className="shrink-0 text-[13.5px] font-medium text-[var(--sig-ok)]">{text}</span>
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------- */
/* Face ID: a crisp vector QR, revealed in 220 ms.                                                */

function QrSvg({ url, size, dim, pill, revealKey }: { url: string; size: number; dim?: boolean; pill?: ReactNode; revealKey: string }) {
  const { n, path } = useMemo(() => {
    const q = QRCode.create(url, { errorCorrectionLevel: "M" });
    const m = q.modules;
    let d = "";
    for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; x++) if (m.get(x, y)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    return { n: m.size + 8, path: d }; // 4-module white quiet zone on every side
  }, [url]);
  const B = "absolute size-3.5 border-[#1A1816]";
  return (
    <div key={revealKey} className="relative shrink-0 p-1.5" style={{ width: size + 12, height: size + 12 }}>
      <span aria-hidden className={cx(B, "sig-br-tl left-0 top-0 border-l border-t")} />
      <span aria-hidden className={cx(B, "sig-br-tr right-0 top-0 border-r border-t")} />
      <span aria-hidden className={cx(B, "sig-br-bl bottom-0 left-0 border-b border-l")} />
      <span aria-hidden className={cx(B, "sig-br-br bottom-0 right-0 border-b border-r")} />
      <div className="sig-qr-in relative">
        <svg viewBox={`0 0 ${n} ${n}`} width={size} height={size} shapeRendering="crispEdges" role="img" aria-label="QR code for the client to scan" className="sig-dim block bg-white" style={{ opacity: dim ? 0.22 : 1 }}>
          <rect width={n} height={n} fill="#ffffff" />
          <path d={path} fill={INK} />
        </svg>
        {pill && <div className="absolute inset-0 flex items-center justify-center">{pill}</div>}
      </div>
    </div>
  );
}

function FaceIdPanel({ visitId, who, onSigned }: { visitId: string; who: string; onSigned: (at: string) => void }) {
  const phone = usePhone();
  const [link, setLink] = useState<Link | null>(null);
  const [busy, setBusy] = useState<null | "make" | "text">(null);
  const [opened, setOpened] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [sheet, setSheet] = useState(false);
  const stopped = useRef(false);
  const signedRef = useRef(onSigned);
  useEffect(() => { signedRef.current = onSigned; }, [onSigned]);

  async function make(text = false) {
    setBusy(text ? "text" : "make");
    try {
      const res = await fetch(`/api/client-sign/visit/${visitId}/start`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
      const j = await res.json();
      if (!res.ok || !j.ok) { toast.error(j.message ?? "Could not make a signing link."); return; }
      setLink({ signUrl: j.signUrl, expiresAt: j.expiresAt, hasPasskey: j.hasPasskey });
      setOpened(false);
      setNow(Date.now());
      if (!text && phone) setSheet(true);
      if (text && j.texted?.sent) toast.success(`Link texted to ${who}.`);
      else if (text) toast.message(j.texted?.reason ?? "The link was not texted.");
    } catch {
      toast.error("Could not reach EVVora. Check the connection.");
    } finally {
      setBusy(null);
    }
  }

  // Poll while a live link is out; flip to signed the moment the client finishes.
  useEffect(() => {
    if (!link) return;
    stopped.current = false;
    const tick = async () => {
      setNow(Date.now());
      try {
        const res = await fetch(`/api/client-sign/visit/${visitId}/status`, { cache: "no-store" });
        const j = await res.json();
        if (stopped.current || !j.ok) return;
        if (j.signed) { stopped.current = true; signedRef.current(j.signedAt ?? new Date().toISOString()); return; }
        if (j.opened) setOpened(true); // sticky: once the phone has it, it stays "opened"
      } catch { /* keep polling */ }
    };
    const id = window.setInterval(tick, 2000);
    return () => { stopped.current = true; window.clearInterval(id); };
  }, [link, visitId]);

  const copy = () => link && navigator.clipboard.writeText(link.signUrl).then(() => toast.success("Link copied."), () => toast.error("Could not copy."));

  if (!link) {
    return (
      <div className="space-y-3 text-[13.5px]">
        <p className="max-w-[56ch] text-muted-foreground">{who} signs on their own phone w/ Face ID or Touch ID. Show a QR code to scan, or text the link.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => make(false)} disabled={busy !== null} className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-[#1A1816] px-3 text-[13px] font-medium text-white hover:bg-black disabled:opacity-60">
            {busy === "make" ? <Loader2 className="size-3.5 animate-spin" /> : <ScanFace className="size-3.5" />} Show QR code
          </button>
          <button type="button" onClick={() => make(true)} disabled={busy !== null} className={BTN}>
            {busy === "text" ? <Loader2 className="size-3.5 animate-spin" /> : <MessageSquare className="size-3.5" />} Text link
          </button>
        </div>
      </div>
    );
  }

  const left = Math.max(0, Math.round((new Date(link.expiresAt).getTime() - now) / 1000));
  const expired = left === 0;
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  const status = expired ? "This link expired." : opened ? `${who} opened the link. Waiting for Face ID.` : `Ready to scan — expires in ${clock}`;
  const pill = opened && !expired ? (
    <span className="sig-pill rounded-full border border-line bg-white/90 px-2.5 py-1 text-[12.5px] font-medium text-text-strong shadow-[0_1px_2px_rgba(17,24,39,0.08)] backdrop-blur-sm">Opened link</span>
  ) : null;

  return (
    <>
      <div className="flex flex-wrap items-start gap-5 text-[13.5px]">
        {/* Desktop: the QR sits inline. Phone: a small preview that opens the sheet. */}
        <div className="hidden sm:block">
          <QrSvg url={link.signUrl} size={148} dim={opened || expired} pill={pill} revealKey={link.signUrl} />
        </div>
        <div className="min-w-0 flex-1 space-y-2 pt-1">
          <p className="font-semibold text-text-strong">{opened ? `${who} opened the signing sheet` : `Ask ${who} to scan w/ their phone camera`}</p>
          <p className="flex items-center gap-2 text-muted-foreground" aria-live="polite">
            {!expired && <span aria-hidden className={cx("size-1.5 rounded-full", opened ? "bg-[#9A5B13]" : "bg-primary")} />}
            <span className="tabular-nums">{status}</span>
          </p>
          {!link.hasPasskey && !expired && <p className="max-w-[56ch] text-muted-foreground">Face ID is not set up for {who} yet. Their phone asks for their 6-digit code once, then Face ID from then on.</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            {!expired && <button type="button" onClick={() => setSheet(true)} className={cx(BTN, "sm:hidden")}><ScanFace className="size-3.5" /> Show QR code</button>}
            {!expired && <button type="button" onClick={copy} className={BTN}><Copy className="size-3.5" /> Copy link</button>}
            <button type="button" onClick={() => make(true)} disabled={busy !== null} className={BTN}>
              {busy === "text" ? <Loader2 className="size-3.5 animate-spin" /> : <MessageSquare className="size-3.5" />} Text link
            </button>
            <button type="button" onClick={() => make(false)} disabled={busy !== null} className={BTN}>
              <RefreshCw className="size-3.5" /> {opened ? "Cancel and make new QR" : "New QR"}
            </button>
          </div>
        </div>
      </div>

      {/* Phone: a bottom sheet (a nested dialog, portaled, so the record behind it stays put).
          260 ms ease-out up, 180 ms on the drawer curve down; no blur anywhere. */}
      <SheetPrimitive.Root open={sheet} onOpenChange={setSheet}>
        <SheetPrimitive.Portal>
          <SheetPrimitive.Backdrop forceRender className="fixed inset-0 z-50 bg-[#1A1816]/30 transition-opacity duration-[260ms] ease-[var(--sig-out)] data-[ending-style]:opacity-0 data-[ending-style]:duration-[180ms] data-[ending-style]:ease-[var(--sig-in)] data-[starting-style]:opacity-0 sm:hidden" />
          <SheetPrimitive.Popup aria-label="Scan to sign w/ Face ID" className="fixed inset-x-0 bottom-0 z-50 rounded-t-[18px] border-t border-line bg-white px-5 pb-[max(20px,env(safe-area-inset-bottom))] pt-2.5 outline-none transition-transform duration-[260ms] ease-[var(--sig-out)] data-[ending-style]:translate-y-full data-[ending-style]:duration-[180ms] data-[ending-style]:ease-[var(--sig-in)] data-[starting-style]:translate-y-full sm:hidden">
            <div aria-hidden className="mx-auto mb-3 h-1 w-9 rounded-full bg-[#ECEBE9]" />
            <div className="flex items-start justify-between gap-3">
              <div>
                <SheetPrimitive.Title className="text-[16px] font-semibold text-text-strong">Scan to sign w/ Face ID</SheetPrimitive.Title>
                <div className="text-[13px] text-muted-foreground">Hold the phone steady at arm&apos;s length</div>
              </div>
              <SheetPrimitive.Close className={BTN}>Done</SheetPrimitive.Close>
            </div>
            <div className="mt-4 flex justify-center">
              <QrSvg url={link.signUrl} size={208} dim={opened || expired} pill={pill} revealKey={`sheet-${link.signUrl}`} />
            </div>
            <p className="mt-3 text-center text-[13px] text-muted-foreground tabular-nums">{status}</p>
            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <button type="button" onClick={copy} disabled={expired} className="h-11 rounded-[10px] border border-line bg-white text-[14px] font-medium text-text-strong disabled:opacity-60">Copy link</button>
              <button type="button" onClick={() => make(true)} disabled={busy !== null} className="h-11 rounded-[10px] bg-[#1A1816] text-[14px] font-medium text-white disabled:opacity-60">Text link</button>
            </div>
          </SheetPrimitive.Popup>
        </SheetPrimitive.Portal>
      </SheetPrimitive.Root>
    </>
  );
}

/* ---------------------------------------------------------------------------------------------- */
/* 6-digit code: direct 3+3 entry, 350 ms flash then mask, verify in place.                       */

const FLASH_MS = 350;
type PinState = "entry" | "verifying" | "error" | "ok";

function PinPanel({ who, signWithCode, onSigned }: { who: string; signWithCode: (code: string) => Promise<{ ok: boolean; message?: string }>; onSigned: (at: string) => void }) {
  const phone = usePhone();
  const [digits, setDigits] = useState<string[]>([]);
  const [shown, setShown] = useState<Set<number>>(new Set()); // slots inside their 350 ms flash
  const [reveal, setReveal] = useState(false);
  const [state, setState] = useState<PinState>("entry");
  const [message, setMessage] = useState("");
  const [shakeKey, setShakeKey] = useState(0);
  const uid = useId();
  const slotId = (i: number) => `${uid}-slot-${i}`;
  // Slots are found by id, not refs, so handlers built during render stay pure.
  const focusSlot = (i: number) => (document.getElementById(slotId(i)) as HTMLInputElement | null)?.focus();
  // Pending flash/finish timers, cleared on unmount (a stable array, not a ref, so render stays pure).
  const [timers] = useState<number[]>(() => []);

  useEffect(() => () => timers.forEach((t) => window.clearTimeout(t)), [timers]);
  // Focus follows the next empty slot once React has drawn it (moving it earlier lets the old
  // render's onFocus bounce it back).
  const first = slotId(0);
  const filled = digits.length;
  useEffect(() => {
    if (phone) return;
    (document.getElementById(first.replace(/-0$/, `-${Math.min(filled, 5)}`)) as HTMLInputElement | null)?.focus();
  }, [phone, first, filled]);

  const flash = (i: number) => {
    setShown((s) => new Set(s).add(i));
    timers.push(window.setTimeout(() => setShown((s) => { const n = new Set(s); n.delete(i); return n; }), FLASH_MS));
  };

  const submit = async (code: string) => {
    setState("verifying");
    const r = await signWithCode(code);
    if (r.ok) {
      setState("ok");
      // Emerald cascade (25 ms stagger, 125 ms cap), then the receipt.
      timers.push(window.setTimeout(() => onSigned(new Date().toISOString()), 125 + 240));
      return;
    }
    setState("error");
    setMessage(/not correct/i.test(r.message ?? "") ? "Code didn't match — try again" : (r.message ?? "Code didn't match — try again"));
    setShakeKey((k) => k + 1);
    haptic("error");
    if (!phone) window.setTimeout(() => focusSlot(0), 0);
  };

  /** Puts digits in from `at`; a fresh keystroke after a mismatch starts over. */
  const put = (incoming: string, at: number) => {
    if (state === "verifying" || state === "ok") return;
    const clean = incoming.replace(/\D/g, "");
    if (!clean) return;
    const base = state === "error" ? [] : digits.slice(0, at);
    const start = state === "error" ? 0 : at;
    if (state === "error") { setState("entry"); setMessage(""); }
    const next = [...base, ...clean.split("")].slice(0, 6);
    setDigits(next);
    for (let i = start; i < next.length; i++) flash(i);
    if (next.length === 6) void submit(next.join(""));
  };

  const back = () => {
    if (state === "verifying" || state === "ok") return;
    if (state === "error") { setState("entry"); setMessage(""); setDigits([]); if (!phone) focusSlot(0); return; }
    const next = digits.slice(0, -1);
    setDigits(next);
  };

  const clear = () => { if (state === "verifying" || state === "ok") return; setDigits([]); setState("entry"); setMessage(""); if (!phone) focusSlot(0); };

  const glyph = (i: number) => {
    const d = digits[i];
    if (!d) return "";
    return reveal || shown.has(i) ? d : "●";
  };

  const slotClass = (i: number) => cx(
    "sig-slot flex h-12 w-10 items-center justify-center rounded-[9px] border bg-white text-[20px] font-semibold tabular-nums outline-none sm:h-11",
    state === "error" ? "border-[var(--sig-bad)] text-[var(--sig-bad)]"
      : state === "ok" ? "border-[var(--sig-ok)] text-[var(--sig-ok)]"
      : cx("text-[#1A1816]", i === digits.length && state === "entry" ? "border-[#1A1816]" : digits[i] ? "border-[#8C857D]" : "border-line"),
  );
  const slotStyle = (i: number) => (state === "ok" ? { transitionDelay: `${Math.min(i * 25, 125)}ms` } : undefined);
  const glyphNode = (i: number) => {
    const g = glyph(i);
    return g ? <span key={`${i}-${digits[i]}-${g === "●" ? "m" : "d"}`} className={cx(g === "●" ? "text-[14px]" : "sig-settle")}>{g}</span> : null;
  };

  const slots = [0, 1, 2, 3, 4, 5].map((i) => (
    <span key={i} className={cx("contents")}>
      {i === 3 && <span aria-hidden className="w-2.5" />}
      {phone ? (
        <span tabIndex={-1} aria-hidden className={slotClass(i)} style={slotStyle(i)}>{glyphNode(i)}</span>
      ) : (
        <span className="relative">
          <input
            id={slotId(i)}
            value=""
            onChange={(e) => put(e.target.value, i)}
            onKeyDown={(e) => {
              if (e.key === "Backspace") { e.preventDefault(); back(); }
              else if (e.key === "ArrowLeft") { e.preventDefault(); focusSlot(Math.max(0, i - 1)); }
              else if (e.key === "ArrowRight") { e.preventDefault(); focusSlot(Math.min(digits.length, i + 1, 5)); }
            }}
            onPaste={(e) => { e.preventDefault(); put(e.clipboardData.getData("text"), Math.min(i, digits.length)); }}
            onFocus={() => { if (i > digits.length) focusSlot(Math.min(digits.length, 5)); }}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            disabled={state === "verifying" || state === "ok"}
            aria-label={`Digit ${i + 1} of 6`}
            className={cx(slotClass(i), "caret-transparent text-transparent focus:border-[#1A1816] focus:ring-2 focus:ring-[#1A1816]/10 own-focus")}
            style={slotStyle(i)}
          />
          <span aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center text-[20px] font-semibold tabular-nums" style={{ color: state === "error" ? "var(--sig-bad)" : state === "ok" ? "var(--sig-ok)" : "#1A1816" }}>{glyphNode(i)}</span>
        </span>
      )}
    </span>
  ));

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-3 sm:justify-start">
        <span className="text-[13.5px] text-muted-foreground">{phone ? `Hand the phone to ${who}` : `${who} types their code`}</span>
        <button type="button" onClick={() => setReveal((r) => !r)} aria-pressed={reveal} className="h-7 rounded-[7px] border border-line bg-white px-2.5 text-[12.5px] font-medium text-text-strong hover:bg-[#F6F6F7]">{reveal ? "Hide" : "Show"}</button>
      </div>

      <div className="relative w-fit">
        <div key={shakeKey} className={cx("flex items-center gap-2", state === "error" && shakeKey > 0 && "sig-shake")} role="group" aria-label="Client six-digit code">
          {slots}
        </div>
        {/* 2px hairline under the slots while the code is checked in place. */}
        <div aria-hidden className="mt-2 h-0.5 w-full overflow-hidden rounded-full" style={{ opacity: state === "verifying" ? 1 : 0, transition: "opacity 120ms" }}>
          {state === "verifying" && <div className="sig-glide h-full w-1/3 bg-[#1A1816]" />}
        </div>
      </div>

      <p className={cx("min-h-5 text-[13.5px]", state === "error" ? "text-[var(--sig-bad)]" : "text-muted-foreground")} aria-live="polite">
        {state === "verifying" ? "Verifying code in place…" : state === "error" ? message : state === "ok" ? "Code matched." : ""}
      </p>

      {phone && (
        <div className="grid grid-cols-3 gap-2 rounded-[12px] bg-[#F6F6F7] p-2">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((k) => (
            <button key={k} type="button" onClick={() => put(k, digits.length)} className="h-12 rounded-[9px] border border-line bg-white text-[18px] font-semibold text-text-strong active:bg-[#F2F1F0]">{k}</button>
          ))}
          <button type="button" onClick={clear} className="h-12 rounded-[9px] border border-line bg-white text-[14px] font-medium text-muted-foreground active:bg-[#F2F1F0]">Clear</button>
          <button type="button" onClick={() => put("0", digits.length)} className="h-12 rounded-[9px] border border-line bg-white text-[18px] font-semibold text-text-strong active:bg-[#F2F1F0]">0</button>
          <button type="button" onClick={back} aria-label="Delete last digit" className="flex h-12 items-center justify-center rounded-[9px] border border-line bg-white text-text-strong active:bg-[#F2F1F0]"><Delete className="size-5" /></button>
        </div>
      )}
    </div>
  );
}
