import QRCode from "qrcode";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { getSessionUser, TWO_STEP_COOKIE } from "@/lib/auth";
import { findChallenge, pendingSecret, userFor } from "@/lib/staff-auth/service";
import { groupSecret, otpauthUri } from "@/lib/totp";
import s from "../login.module.css";
import { WebglDitherBg } from "../webgl-dither-bg";
import { SetupForm, VerifyForm } from "./two-step-forms";

export const metadata = { title: "Two-step verification" };
export const dynamic = "force-dynamic";

/**
 * The second step after a right password (Dec 12, 2026). Admins and supervisors always come here;
 * the first time, they set up an authenticator app and get recovery codes. Same card and
 * background as /login.
 */
export default async function TwoStepPage() {
  const db = await getDb();
  const ch = await findChallenge(db, (await cookies()).get(TWO_STEP_COOKIE)?.value, "mfa", new Date());
  // Setup just finished: the action set the session and the page re-renders. Keep the same form
  // mounted so the recovery codes it is showing stay on screen.
  if (!ch && (await getSessionUser())) return <Shell><SetupForm qr="" secretKey="" done /></Shell>;
  if (!ch) redirect("/login?error=" + encodeURIComponent("That sign-in expired. Sign in again."));
  const user = await userFor(db, ch);
  if (!user) redirect("/login?error=" + encodeURIComponent("That sign-in expired. Sign in again."));

  let setup: { qr: string; key: string } | null = null;
  if (!user.totpEnabledAt) {
    let secret: string;
    try {
      secret = await pendingSecret(db, ch);
    } catch {
      // The authenticator secret is stored encrypted; without a working DATA_ENCRYPTION_KEY it can't be.
      redirect("/login?error=" + encodeURIComponent("Two-step can't be set up right now: the server's encryption key is missing. Contact support."));
    }
    const qr = await QRCode.toDataURL(otpauthUri(secret, user.email), { margin: 1, width: 300, errorCorrectionLevel: "M", color: { dark: "#17131D", light: "#ffffff" } });
    setup = { qr, key: groupSecret(secret) };
  }

  return <Shell>{setup ? <SetupForm qr={setup.qr} secretKey={setup.key} /> : <VerifyForm recoveryLeft={user.totpRecoveryHashes?.length ?? 0} />}</Shell>;
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-h-[100dvh] bg-white">
      <WebglDitherBg />
      <main className="relative z-10 flex min-h-[100dvh] items-center justify-center px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))]">
        <div data-login-card className={`${s.card} w-[420px] max-w-[calc(100vw-32px)] rounded-[20px] p-[30px_28px_28px]`}>
          <div className={`${s.stagger} ${s.d1} flex flex-col items-center text-center`}>
            {/* eslint-disable-next-line @next/next/no-img-element -- static brand asset */}
            <img src="/evvora-wordmark.svg" alt="EVVora" width={84} height={22} className="h-[22px] w-auto" />
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
