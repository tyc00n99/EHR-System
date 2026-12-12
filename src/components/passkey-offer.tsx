"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { PublicKeyCredentialCreationOptionsJSON } from "@simplewebauthn/browser";
import { biometricLabel, cap, canUseBiometric, cancelled, clearOffer, dismissedRecently, dismissOffer, offerPending, registerNow, registerOptions, remember, remembered } from "@/lib/staff-auth/browser";

/**
 * "Use Face ID next time?" (Dec 12, 2026). Shown once, right after a password or Google sign-in,
 * on a device that has Face ID / Touch ID and no EVVora passkey yet. "Not now" keeps it away for
 * 30 days on this device. The setup options are fetched when the sheet opens, so the tap goes
 * straight to the system prompt (iPhone requires that).
 */
export function PasskeyOffer({ suppress }: { suppress: boolean }) {
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState("Face ID");
  const [busy, setBusy] = useState(false);
  const options = useRef<PublicKeyCredentialCreationOptionsJSON | null>(null);

  useEffect(() => {
    if (suppress || !offerPending()) return;
    clearOffer();
    if (remembered() || dismissedRecently()) return;
    let live = true;
    (async () => {
      if (!(await canUseBiometric())) return;
      const r = await registerOptions().catch(() => null);
      if (!live || !r?.ok || !r.options) return;
      options.current = r.options;
      setWord(biometricLabel());
      setOpen(true);
    })();
    return () => { live = false; };
  }, [suppress]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { dismissOffer(); setOpen(false); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;

  const turnOn = async () => {
    setBusy(true);
    try {
      let opts = options.current;
      if (!opts) { const r = await registerOptions(); opts = r.options ?? null; }
      if (!opts) { toast.error("Couldn't reach EVVora. Try again from your Login tab."); return; }
      options.current = null;
      const r = await registerNow(opts);
      if (!r.ok) { toast.error(r.message ?? `${cap(word)} could not be set up.`); return; }
      remember(r.name ?? "You");
      setOpen(false);
      toast.success(`${cap(word)} is on. Next time, tap Sign in with ${word}.`);
    } catch (e) {
      if (!cancelled(e)) toast.error(`${cap(word)} could not be set up on this device.`);
    } finally {
      setBusy(false);
    }
  };
  const notNow = () => { dismissOffer(); setOpen(false); };

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-[rgba(23,19,29,0.28)] md:items-center" onClick={notNow}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pk-offer-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full rounded-t-[26px] bg-white px-6 pb-[max(1.75rem,env(safe-area-inset-bottom))] pt-3 text-center shadow-[0_-10px_40px_rgba(23,19,29,0.12)] md:w-[400px] md:rounded-[20px] md:pt-7 md:shadow-[0_26px_68px_-22px_rgba(23,19,29,0.3)]"
        style={{ animation: "pkIn 240ms cubic-bezier(0.23,1,0.32,1) both" }}
      >
        <style>{`@keyframes pkIn{from{transform:translateY(16px);opacity:0}to{transform:none;opacity:1}}@media (prefers-reduced-motion:reduce){[role=dialog]{animation:none!important}}`}</style>
        <div className="mx-auto mb-4 h-[5px] w-9 rounded-full bg-[#E2E0E5] md:hidden" aria-hidden />
        <div className="mx-auto grid size-[72px] place-items-center rounded-[20px] bg-[rgba(155,124,246,0.12)] text-[#5D3EC2]" aria-hidden>
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
            <path d="M9 9.5v1M15 9.5v1M12 9.5V13h-1M9.5 16c1.5 1 3.5 1 5 0" />
          </svg>
        </div>
        <div id="pk-offer-title" role="heading" aria-level={2} className="mt-3 font-display text-[23px] font-medium tracking-[-0.02em] text-[#17131D]">
          Use {word} next time?
        </div>
        <p className="mx-auto mt-1.5 max-w-[300px] text-[13.5px] leading-[1.45] text-[#6E6A75]">
          Skip the password. {word} stays on this device; EVVora never sees your face or fingerprint.
        </p>
        <button type="button" onClick={turnOn} disabled={busy} className="mt-5 h-[46px] w-full rounded-[12px] bg-[#231F1D] text-[14.5px] font-medium text-white transition-transform active:scale-[0.97] disabled:opacity-60">
          {busy ? "Waiting…" : `Turn on ${word}`}
        </button>
        <button type="button" onClick={notNow} className="mt-3 h-9 w-full text-[13.5px] text-[#6E6A75] hover:text-[#17131D]">Not now</button>
      </div>
    </div>
  );
}
