"use client";

import { type FormEvent, type KeyboardEvent, startTransition, useActionState, useRef, useState } from "react";
import { loginAction } from "./actions";
import s from "./login.module.css";

const LABEL = "mb-1.5 block text-[13px] font-medium text-[#17131D]";
const FIELD = `${s.control} ${s.field} flex h-[42px] items-center rounded-[10px] border border-[#17131D]/[0.11] bg-white`;
const INPUT = "own-focus h-full w-full min-w-0 bg-transparent px-3 text-[14px] text-[#17131D] outline-none placeholder:text-[#A9A5B0] max-sm:text-[16px]";

function Eye({ off }: { off?: boolean }) {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {off ? (
        <>
          <path d="M3 3l18 18" />
          <path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c6 0 9.5 7 9.5 7a17 17 0 0 1-2.9 3.7M6.6 6.6C3.9 8.4 2.5 12 2.5 12s3.5 7 9.5 7a9.7 9.7 0 0 0 5.4-1.6" />
          <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
        </>
      ) : (
        <>
          <path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z" />
          <circle cx="12" cy="12" r="3" />
        </>
      )}
    </svg>
  );
}

export function LoginForm({ next }: { next?: string | null }) {
  const [state, action, pending] = useActionState(loginAction, {});
  const [password, setPassword] = useState("");
  const [reveal, setReveal] = useState(false);
  const [caps, setCaps] = useState(false);
  const [missing, setMissing] = useState<string | null>(null);
  const idRef = useRef<HTMLInputElement>(null);
  const pwRef = useRef<HTMLInputElement>(null);

  // Submitted by hand (not the form's action prop) so a wrong password does not reset the form and
  // wipe the username; missing fields are caught here and focused instead of a browser bubble.
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const id = idRef.current?.value.trim() ?? "";
    if (!id) { setMissing("Enter your username or email."); idRef.current?.focus(); return; }
    if (!pwRef.current?.value) { setMissing("Enter your password."); pwRef.current?.focus(); return; }
    setMissing(null);
    const fd = new FormData(e.currentTarget);
    startTransition(() => action(fd));
  };
  const readCaps = (e: KeyboardEvent<HTMLInputElement>) => setCaps(e.getModifierState("CapsLock"));
  const error = missing ?? (pending ? null : state.message ?? null);

  return (
    <form method="post" onSubmit={onSubmit} noValidate>
      {next && <input type="hidden" name="next" value={next} />}

      <div className={`${s.stagger} ${s.d3} space-y-3.5`}>
        <div>
          <label htmlFor="login-identifier" className={LABEL}>Username</label>
          <div className={FIELD}>
            <input
              ref={idRef}
              id="login-identifier"
              name="identifier"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="mustafa.ali"
              autoFocus
              aria-invalid={missing?.includes("username") || undefined}
              onInput={() => missing && setMissing(null)}
              className={INPUT}
            />
          </div>
        </div>

        <div>
          <label htmlFor="login-password" className={LABEL}>Password</label>
          <div className={FIELD}>
            <input
              ref={pwRef}
              id="login-password"
              name="password"
              type={reveal ? "text" : "password"}
              autoComplete="current-password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => { setPassword(e.target.value); if (missing) setMissing(null); }}
              onKeyDown={readCaps}
              onKeyUp={readCaps}
              onBlur={() => setCaps(false)}
              aria-invalid={missing?.includes("password") || undefined}
              className={`${INPUT} ${!reveal && password ? s.dots : ""}`}
            />
            <span
              aria-hidden={!caps}
              className={`${s.caps} mr-1 shrink-0 rounded-[5px] bg-[rgba(155,124,246,0.13)] px-1.5 py-[2px] text-[10px] font-semibold tracking-[0.08em] text-[#5D3EC2] ${caps ? "opacity-100" : "pointer-events-none translate-y-0.5 opacity-0"}`}
            >
              CAPS
            </span>
            <button
              type="button"
              onClick={() => setReveal((v) => !v)}
              aria-label={reveal ? "Hide password" : "Show password"}
              aria-pressed={reveal}
              className={`${s.eye} own-focus mr-1 grid size-8 shrink-0 place-items-center rounded-[8px] text-[#8C8794] hover:text-[#17131D] focus-visible:shadow-[0_0_0_2px_rgba(155,124,246,0.35)]`}
            >
              <span className={s.swap}>
                <span className={`grid place-items-center ${reveal ? s.off : ""}`}><Eye /></span>
                <span className={`grid place-items-center ${reveal ? "" : s.off}`}><Eye off /></span>
              </span>
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 pt-0.5">
          <label className="flex cursor-pointer select-none items-center gap-2 text-[13px] text-[#4A4651]">
            <input type="checkbox" name="keepLoggedIn" defaultChecked className={`${s.check} sr-only`} />
            <span className={`${s.box} grid size-4 place-items-center rounded-[5px] border border-[#17131D]/[0.22] bg-white`}>
              <svg className={s.tick} width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M2.5 6.3l2.3 2.2 4.7-5" />
              </svg>
            </span>
            Keep me logged in
          </label>
          <a href="/forgot" className={`${s.forgot} text-[13px] font-[450] text-[#6E6A75]`}>Forgot password?</a>
        </div>
      </div>

      <div className={`${s.stagger} ${s.d4}`}>
        <p role="alert" aria-live="polite" className="mt-3 min-h-[16px] text-[12.5px] leading-4 text-[#B8423A]">
          {error}
        </p>
        <button
          type="submit"
          disabled={pending}
          className={`${s.cta} ${s.pwCta} mt-2 h-[44px] w-full rounded-[10px] border border-transparent text-[14px] font-medium text-white`}
        >
          <span className={s.swap}>
            <span className={pending ? s.off : ""}>Sign in</span>
            <span className={`flex items-center justify-center gap-2 ${pending ? "" : s.off}`} aria-hidden={!pending}>
              <svg className={s.spin} width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
                <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
                <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
              </svg>
              Signing in…
            </span>
          </span>
        </button>
      </div>
    </form>
  );
}
