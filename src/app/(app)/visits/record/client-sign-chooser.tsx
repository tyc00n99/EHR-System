"use client";

/**
 * How the client co-signs a finished note: Face ID on the client's own phone (a QR code or a
 * texted link), or their private 6-digit code typed on this phone. The code path is the existing
 * one, passed in as `pin`, so it works exactly as before.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Loader2, MessageSquare, RefreshCw, ScanFace } from "lucide-react";
import { toast } from "sonner";
import { cx } from "@/components/kit";

type Link = { signUrl: string; qrDataUrl: string; expiresAt: string; hasPasskey: boolean };

const TAB = "h-8 rounded-[7px] px-3 text-[13px] font-medium transition-colors";

export function ClientSignChooser({ visitId, clientName, pin }: { visitId: string; clientName?: string | null; pin: ReactNode }) {
  const [mode, setMode] = useState<"faceid" | "pin">("faceid");
  return (
    <div className="mt-1 w-full">
      <div role="tablist" aria-label="How the client signs" className="inline-flex rounded-[9px] bg-panel p-0.5">
        <button type="button" role="tab" aria-selected={mode === "faceid"} onClick={() => setMode("faceid")} className={cx(TAB, mode === "faceid" ? "bg-white text-text-strong shadow-sm" : "text-muted-foreground hover:text-text")}>
          Face ID (client&apos;s phone)
        </button>
        <button type="button" role="tab" aria-selected={mode === "pin"} onClick={() => setMode("pin")} className={cx(TAB, mode === "pin" ? "bg-white text-text-strong shadow-sm" : "text-muted-foreground hover:text-text")}>
          6-digit code
        </button>
      </div>
      <div className="mt-3">{mode === "faceid" ? <FaceIdPanel visitId={visitId} clientName={clientName} /> : pin}</div>
    </div>
  );
}

function FaceIdPanel({ visitId, clientName }: { visitId: string; clientName?: string | null }) {
  const router = useRouter();
  const [link, setLink] = useState<Link | null>(null);
  const [busy, setBusy] = useState<null | "make" | "text">(null);
  const [signed, setSigned] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const who = clientName || "The client";
  const stopped = useRef(false);

  async function make(text = false) {
    setBusy(text ? "text" : "make");
    try {
      const res = await fetch(`/api/client-sign/visit/${visitId}/start`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
      const j = await res.json();
      if (!res.ok || !j.ok) { toast.error(j.message ?? "Could not make a signing link."); return; }
      setLink(j);
      setNow(Date.now());
      if (text && j.texted?.sent) toast.success(`Link texted to ${who}.`);
      else if (text) toast.message(j.texted?.reason ?? "The link was not texted.");
    } catch {
      toast.error("Could not reach EVVora. Check the connection.");
    } finally {
      setBusy(null);
    }
  }

  // Poll while a live link is on screen; flip to signed the moment the client finishes.
  useEffect(() => {
    if (!link || signed) return;
    stopped.current = false;
    const tick = async () => {
      setNow(Date.now());
      try {
        const res = await fetch(`/api/client-sign/visit/${visitId}/status`, { cache: "no-store" });
        const j = await res.json();
        if (!stopped.current && j.ok && j.signed) {
          setSigned(true);
          router.refresh();
        }
      } catch { /* keep polling */ }
    };
    const id = window.setInterval(tick, 2000);
    return () => { stopped.current = true; window.clearInterval(id); };
  }, [link, signed, visitId, router]);

  if (signed) {
    return (
      <div className="flex items-center gap-2 text-[13.5px] font-medium text-ok">
        <Check className="size-4" /> Signed by {who} via Face ID
      </div>
    );
  }

  if (!link) {
    return (
      <div className="space-y-2 text-[13px]">
        <p className="text-muted-foreground">{who} signs on their own phone with Face ID or Touch ID. Show them a QR code to scan, or text them the link.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => make(false)} disabled={busy !== null} className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-[#111] px-3 font-medium text-white hover:bg-black disabled:opacity-60">
            {busy === "make" ? <Loader2 className="size-3.5 animate-spin" /> : <ScanFace className="size-3.5" />} Show QR code
          </button>
          <button type="button" onClick={() => make(true)} disabled={busy !== null} className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-line px-3 font-medium hover:bg-hover disabled:opacity-60">
            {busy === "text" ? <Loader2 className="size-3.5 animate-spin" /> : <MessageSquare className="size-3.5" />} Text link
          </button>
        </div>
      </div>
    );
  }

  const left = Math.max(0, Math.round((new Date(link.expiresAt).getTime() - now) / 1000));
  const expired = left === 0;
  return (
    <div className="flex flex-wrap items-start gap-4 text-[13px]">
      {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL made on the server */}
      <img src={link.qrDataUrl} alt="QR code for the client to scan" width={168} height={168} className={cx("rounded-[10px] border border-line", expired && "opacity-30")} />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="font-medium text-text-strong">{expired ? "This link expired." : `Ask ${who} to scan this with their phone's camera.`}</p>
        {!link.hasPasskey && !expired && <p className="text-muted-foreground">Face ID is not set up for {who} yet. Their phone asks for their 6-digit code once, then Face ID from then on.</p>}
        {!expired && (
          <p className="flex items-center gap-1.5 text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Waiting for {who} to sign · {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")} left
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {!expired && (
            <button type="button" onClick={() => navigator.clipboard.writeText(link.signUrl).then(() => toast.success("Link copied."), () => toast.error("Could not copy."))} className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-line px-3 font-medium hover:bg-hover">
              <Copy className="size-3.5" /> Copy link
            </button>
          )}
          <button type="button" onClick={() => make(true)} disabled={busy !== null} className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-line px-3 font-medium hover:bg-hover disabled:opacity-60">
            {busy === "text" ? <Loader2 className="size-3.5 animate-spin" /> : <MessageSquare className="size-3.5" />} Text link
          </button>
          <button type="button" onClick={() => make(false)} disabled={busy !== null} className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-line px-3 font-medium hover:bg-hover disabled:opacity-60">
            <RefreshCw className="size-3.5" /> New link
          </button>
        </div>
      </div>
    </div>
  );
}
