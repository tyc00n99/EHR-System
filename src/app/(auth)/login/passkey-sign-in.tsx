"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { canUseBiometric, cancelled, forget, loginOptions, remember, remembered, signInNow } from "@/lib/staff-auth/browser";
import s from "./login.module.css";

function FaceIdGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
      <path d="M9 9.5v1M15 9.5v1M12 9.5V13h-1M9.5 16c1.5 1 3.5 1 5 0" />
    </svg>
  );
}

const subscribe = (cb: () => void) => { window.addEventListener("evvora-passkey", cb); window.addEventListener("storage", cb); return () => { window.removeEventListener("evvora-passkey", cb); window.removeEventListener("storage", cb); }; };
let snap: string | null = null;
const read = () => { const r = remembered(); const v = r ? JSON.stringify(r) : null; if (v !== snap) snap = v; return snap; };

/**
 * "Sign in with Face ID" (Dec 12, 2026). On a device that has a staff passkey it leads the card;
 * on one that could have one, a quiet link sits under the form. Options are fetched ahead of the
 * tap because iPhone only shows Face ID straight from a tap.
 */
export function PasskeySignIn({ next, placement }: { next: string | null; placement: "top" | "bottom" }) {
  const saved = useSyncExternalStore(subscribe, read, () => null);
  const who = saved ? (JSON.parse(saved) as { name: string; label: string }) : null;
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = useRef<PublicKeyCredentialRequestOptionsJSON | null>(null);
  const fetchedAt = useRef(0);

  const show = placement === "top" ? !!who && available : !who && available;

  const prefetch = async () => {
    try {
      const r = await loginOptions();
      if (r.ok && r.options) { options.current = r.options; fetchedAt.current = Date.now(); }
    } catch { /* offline: the tap will try again */ }
  };

  useEffect(() => {
    let live = true;
    canUseBiometric().then((ok) => { if (live) setAvailable(ok); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (show) void prefetch();
  }, [show]);

  if (!show) return null;

  const go = async () => {
    setError(null);
    setBusy(true);
    try {
      if (!options.current || Date.now() - fetchedAt.current > 4 * 60_000) await prefetch();
      if (!options.current) { setError("Couldn't reach EVVora. Check your connection."); return; }
      const opts = options.current;
      options.current = null;
      const r = await signInNow(opts, next);
      if (r.ok && r.redirect) {
        if (r.name) remember(r.name);
        window.location.assign(r.redirect);
        return;
      }
      if (r.message?.includes("isn't set up")) forget();
      setError(r.message ?? "Face ID didn't work. Use your password.");
      void prefetch();
    } catch (e) {
      if (!cancelled(e)) setError("Face ID didn't work. Use your password.");
      void prefetch();
    } finally {
      setBusy(false);
    }
  };

  const label = who?.label ?? "Face ID";

  if (placement === "bottom") {
    return (
      <div className="mt-4 text-center">
        <button type="button" onClick={go} disabled={busy} className={`${s.forgot} inline-flex items-center gap-1.5 text-[13px] font-[450] text-[#6E6A75]`}>
          <FaceIdGlyph /> {busy ? "Waiting for Face ID…" : `Sign in with ${label === "a passkey" ? "a passkey" : label}`}
        </button>
        {error && <p role="alert" className="mt-1.5 text-[12.5px] text-[#B8423A]">{error}</p>}
      </div>
    );
  }

  return (
    <div data-passkey-ready className="mb-5">
      <button type="button" onClick={go} disabled={busy} className={`${s.cta} h-[44px] w-full rounded-[10px] border border-transparent text-[14px] font-medium text-white`}>
        <span className="inline-flex items-center justify-center gap-2.5"><FaceIdGlyph />{busy ? `Waiting for ${label}…` : `Sign in with ${label}`}</span>
      </button>
      <p className="mt-2 text-center text-[13px] text-[#6E6A75]">{who!.name} on this device</p>
      {error && <p role="alert" className="mt-1.5 text-center text-[12.5px] text-[#B8423A]">{error}</p>}
    </div>
  );
}
