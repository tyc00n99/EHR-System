"use client";

import { useState } from "react";
import s from "./login.module.css";

type Provider = { provider: "google" | "microsoft"; label: string };

function GoogleMark() {
  return (
    <svg width="17" height="17" viewBox="0 0 48 48" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.1 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.8 6.1C12.3 13.4 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z" />
      <path fill="#FBBC05" d="M10.4 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.8-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.8l7.8-6.1z" />
      <path fill="#34A853" d="M24 48c6.1 0 11.2-2 15-5.5l-7.5-5.8c-2.1 1.4-4.7 2.2-7.5 2.2-6.3 0-11.7-3.9-13.6-9.6l-7.8 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}

function MicrosoftMark() {
  return (
    <svg width="15" height="15" viewBox="0 0 23 23" aria-hidden>
      <rect width="10" height="10" x="1" y="1" fill="#F25022" />
      <rect width="10" height="10" x="12" y="1" fill="#7FBA00" />
      <rect width="10" height="10" x="1" y="12" fill="#00A4EF" />
      <rect width="10" height="10" x="12" y="12" fill="#FFB900" />
    </svg>
  );
}

const MARKS = { google: <GoogleMark />, microsoft: <MicrosoftMark /> };

/** Google / Microsoft above the form. A click swaps the label for a spinner while the browser leaves. */
export function SsoButtons({ providers }: { providers: Provider[] }) {
  const [going, setGoing] = useState<string | null>(null);
  return (
    <div className={providers.length > 1 ? "grid grid-cols-2 gap-2.5" : "grid grid-cols-1"}>
      {providers.map((p) => {
        const busy = going === p.provider;
        return (
          <a
            key={p.provider}
            href={`/api/auth/${p.provider}`}
            onClick={() => setGoing(p.provider)}
            aria-busy={busy || undefined}
            className={`${s.control} ${s.sso} ${s.press} flex h-[42px] items-center justify-center rounded-[10px] border border-[#17131D]/[0.11] bg-white text-[13.5px] font-medium text-[#17131D]`}
          >
            <span className={s.swap}>
              <span className={`flex items-center gap-2 ${busy ? s.off : ""}`}>
                {MARKS[p.provider]}
                {p.label}
              </span>
              <span className={`flex items-center justify-center ${busy ? "" : s.off}`} aria-hidden={!busy}>
                <svg className={s.spin} width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.18" strokeWidth="2.5" />
                  <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
                </svg>
              </span>
            </span>
          </a>
        );
      })}
    </div>
  );
}
