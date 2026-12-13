import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isNativeApp, NATIVE_HOME, safeNext } from "@/lib/native-app";
import { oauthProviders } from "@/lib/oauth";
import s from "./login.module.css";
import { LoginForm } from "./login-form";
import { PasskeySignIn } from "./passkey-sign-in";
import { SsoButtons } from "./sso-buttons";
import { WebglDitherBg } from "./webgl-dither-bg";

export const metadata = { title: "Log in" };

// "Impeccable v2" (Dec 12, 2026): monochrome warm silver with a hint of EVVora lavender, a WebGL
// Bayer dither behind a frosted card. The hexes are the reference's own, not app theme tokens: this
// page is the doorway, and it keeps one look whatever the app theme does.

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; reset?: string; next?: string; reason?: string }> }) {
  const sp = await searchParams;
  const native = isNativeApp(await headers());
  const next = safeNext(sp.next);
  // Only a real session skips the form. With the login turned off you can still come here on
  // purpose and sign in as a supervisor or a caregiver to see the app the way they do.
  if (await getSessionUser()) redirect(next ?? (native ? NATIVE_HOME : "/"));
  const providers = oauthProviders().map((p) => ({ provider: p.provider, label: p.label }));

  return (
    <div className="relative min-h-[100dvh] bg-white">
      <WebglDitherBg />
      <main className="relative z-10 flex min-h-[100dvh] items-center justify-center px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))]">
        <div data-login-card className={`${s.card} w-[400px] max-w-[calc(100vw-32px)] rounded-[20px] p-[30px_28px_28px]`}>
          <div className={`${s.stagger} ${s.d1} flex flex-col items-center text-center`}>
            {/* eslint-disable-next-line @next/next/no-img-element -- static brand asset */}
            <img src="/evvora-wordmark.svg" alt="EVVora" width={84} height={22} className="h-[22px] w-auto" />
            <div className="mt-4 font-display text-[27px] font-medium leading-[1.15] tracking-[-0.025em]" style={{ color: "#17131D" }}>
              Welcome back
            </div>
          </div>

          <div className={`${s.stagger} ${s.d2} mt-6`}>
            {sp.reset === "1" && (
              <p role="status" className="mb-4 rounded-full bg-[#E9F5EE] px-3.5 py-1.5 text-center text-[13px] font-medium text-[#2F6B4F]">
                Your password is updated. Sign in with it here.
              </p>
            )}
            {(sp.reason === "timeout" || sp.reason === "locked") && (
              <p role="status" className="mb-4 rounded-[14px] bg-[#FCF6EC] px-3.5 py-2 text-center text-[13px] font-medium leading-[18px] text-[#9A5B13]">
                {sp.reason === "locked"
                  ? "Your shift session locked after 2 hours idle. Sign in to pick up where you left off; an open visit keeps running."
                  : "You were signed out after 30 minutes with no activity, to keep client records private."}
              </p>
            )}
            {sp.error && (
              <p role="alert" className="mb-4 rounded-full bg-[#B8423A]/[0.09] px-3.5 py-1.5 text-center text-[13px] font-medium text-[#B8423A]">
                {sp.error}
              </p>
            )}
            <PasskeySignIn next={next} placement="top" />
            {providers.length > 0 && (
              <>
                <SsoButtons providers={providers} />
                <div className="my-5 flex items-center gap-3 text-[11px] font-medium tracking-[0.12em] text-[#8C8794]">
                  <span className="h-px flex-1 bg-[#17131D]/[0.08]" />
                  OR
                  <span className="h-px flex-1 bg-[#17131D]/[0.08]" />
                </div>
              </>
            )}
          </div>

          <LoginForm next={next} />
          <PasskeySignIn next={next} placement="bottom" />
        </div>
      </main>
    </div>
  );
}
