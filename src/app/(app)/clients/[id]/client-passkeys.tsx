"use client";

/**
 * Face ID on the client record, beside the signing code: which phones can sign, a way to set up a
 * new one (a QR code the client scans with their own phone), and Revoke for a lost phone.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

export type PasskeyRow = { id: string; deviceLabel: string | null; createdAt: string; lastUsedAt: string | null };

const LINK = "font-medium text-primary hover:underline disabled:opacity-60";

export function ClientPasskeys({ personId, firstName, passkeys, manage }: { personId: string; firstName: string; passkeys: PasskeyRow[]; manage: boolean }) {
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
    </div>
  );
}
