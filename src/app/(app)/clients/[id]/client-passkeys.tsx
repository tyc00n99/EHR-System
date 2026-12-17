"use client";

/**
 * Face ID on the client record, beside the signing code: which phones can sign, a way to set up a
 * new one (a QR code the client scans with their own phone), and Revoke for a lost phone.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ScanFace } from "lucide-react";
import { cx } from "@/components/kit";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

export type PasskeyRow = { id: string; deviceLabel: string | null; createdAt: string; lastUsedAt: string | null };

const LINK = "font-medium text-primary hover:underline disabled:opacity-60";

export function ClientPasskeys({ personId, firstName, passkeys, manage, variant }: { personId: string; firstName: string; passkeys: PasskeyRow[]; manage: boolean;
  /** "inset": the Face ID row of the Overview's Client verification card (Dec 17, 2026). */
  variant?: "inset" }) {
  const router = useRouter();
  const [enroll, setEnroll] = useState<{ enrollUrl: string; qrDataUrl: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function start() {
    setBusy("new");
    try {
      const res = await fetch("/api/client-sign/enroll/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ personId }) });
      const j = await res.json();
      if (!res.ok || !j.ok) toast.error(j.message ?? "Could not make a setup link.");
      else setEnroll(j);
    } finally {
      setBusy(null);
    }
  }

  async function revoke(passkeyId: string) {
    setBusy(passkeyId);
    try {
      const res = await fetch("/api/client-sign/passkeys/revoke", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ personId, passkeyId }) });
      const j = await res.json();
      if (!res.ok || !j.ok) toast.error(j.message ?? "Could not revoke.");
      else { toast.success("That phone can no longer sign."); router.refresh(); }
    } finally {
      setBusy(null);
    }
  }

  const dialog = (
      <Dialog open={enroll !== null} onOpenChange={(o) => { if (!o) { setEnroll(null); router.refresh(); } }}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogTitle>Set up Face ID for {firstName}</DialogTitle>
          {enroll ? (
            <div className="space-y-3 text-[13.5px]">
              <p className="text-muted-foreground">Ask {firstName} to scan this with the camera on their own phone, then tap Enable. The link works for 10 minutes and only once.</p>
              {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL made on the server */}
              <img src={enroll.qrDataUrl} alt="QR code for the client to scan" width={240} height={240} className="mx-auto rounded-[12px] border border-line" />
              <button type="button" onClick={() => navigator.clipboard.writeText(enroll.enrollUrl).then(() => toast.success("Link copied."), () => toast.error("Could not copy."))} className={LINK}>Copy link</button>
              <p className="text-muted-foreground">Face ID stays on {firstName}&apos;s phone. EVVora never receives a face or fingerprint.</p>
            </div>
          ) : (
            <Loader2 className="size-5 animate-spin" />
          )}
        </DialogContent>
      </Dialog>
  );

  if (variant === "inset") {
    const on = passkeys.length > 0;
    return (
      <div>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[12.5px] font-medium text-text-strong">Face ID</div>
            <div className={cx("mt-1 flex items-center gap-1.5 text-[13px]", on ? "text-text-strong" : "text-muted-foreground")}>
              <ScanFace className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{on ? `On ${passkeys.length === 1 ? passkeys[0].deviceLabel ?? "a phone" : `${passkeys.length} phones`}` : "Not set up"}</span>
            </div>
          </div>
          {manage && (
            <button type="button" onClick={start} disabled={busy !== null} className="client-press inline-flex h-7 shrink-0 items-center rounded-[7px] bg-white px-2.5 text-[12.5px] font-semibold text-[#1A1816] ring-1 ring-[#181615]/12 disabled:opacity-60 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-[#F6F6F7]">
              {busy === "new" ? "Making link…" : on ? "Add a phone" : "Set up Face ID"}
            </button>
          )}
        </div>
        {on && (
          <ul className="mt-1.5 space-y-0.5 text-[12.5px] text-muted-foreground">
            {passkeys.map((p) => (
              <li key={p.id} className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate tabular-nums">{p.deviceLabel ?? "Phone"}, since {p.createdAt}</span>
                {manage && <button type="button" onClick={() => revoke(p.id)} disabled={busy !== null} className={LINK}>{busy === p.id ? "Revoking…" : "Revoke"}</button>}
              </li>
            ))}
          </ul>
        )}
        {dialog}
      </div>
    );
  }

  return (
    <div className="text-[13px]">
      {passkeys.length === 0 ? (
        <div className="text-muted-foreground">Not set up</div>
      ) : (
        <ul className="space-y-1">
          {passkeys.map((p) => (
            <li key={p.id} className="flex flex-wrap items-baseline gap-x-3">
              <span className="text-text-strong">Active on {p.deviceLabel ?? "a phone"}</span>
              {manage && <button type="button" onClick={() => revoke(p.id)} disabled={busy !== null} className={LINK}>{busy === p.id ? "Revoking…" : "Revoke"}</button>}
              <span className="w-full text-muted-foreground">Since {p.createdAt}{p.lastUsedAt ? `, last signed ${p.lastUsedAt}` : ""}</span>
            </li>
          ))}
        </ul>
      )}
      {manage && (
        <button type="button" onClick={start} disabled={busy !== null} className={`${LINK} mt-1`}>
          {busy === "new" ? "Making link…" : passkeys.length ? "Enroll new device" : "Set up Face ID"}
        </button>
      )}
      {dialog}
    </div>
  );
}
