"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { completeTwoStep, TWO_STEP_COOKIE } from "@/lib/auth";
import { isNativeApp, NATIVE_HOME, safeNext } from "@/lib/native-app";
import { confirmSetup, findChallenge, verifyTwoStep } from "@/lib/staff-auth/service";

export interface TwoStepState { message?: string; codes?: string[]; next?: string }

async function waiting() {
  const db = await getDb();
  const ch = await findChallenge(db, (await cookies()).get(TWO_STEP_COOKIE)?.value, "mfa", new Date());
  return { db, ch };
}

async function landing(next: string | null) {
  return safeNext(next) ?? (isNativeApp(await headers()) ? NATIVE_HOME : "/");
}

/** A returning sign-in: app code or recovery code, then the session. */
export async function verifyTwoStepAction(_prev: TwoStepState, fd: FormData): Promise<TwoStepState> {
  const { db, ch } = await waiting();
  if (!ch) redirect("/login?error=" + encodeURIComponent("That sign-in expired. Sign in again."));
  const code = String(fd.get("code") ?? "").trim();
  if (!code) return { message: "Enter the code from your authenticator app." };
  const r = await verifyTwoStep(db, ch, code, new Date());
  if (!r.ok) {
    if (r.message.startsWith("Too many")) redirect("/login?error=" + encodeURIComponent(r.message));
    return { message: r.message };
  }
  await completeTwoStep(r.user.id, { keepLoggedIn: ch.keepLoggedIn, method: ch.method, trust: fd.get("trust") === "on", usedRecovery: r.usedRecovery, ua: (await headers()).get("user-agent") });
  redirect(await landing(ch.next));
}

/** First-time setup: the code proves the app has the secret. Returns the recovery codes, shown once. */
export async function confirmSetupAction(_prev: TwoStepState, fd: FormData): Promise<TwoStepState> {
  const { db, ch } = await waiting();
  if (!ch) redirect("/login?error=" + encodeURIComponent("That sign-in expired. Sign in again."));
  const code = String(fd.get("code") ?? "").trim();
  if (code.replace(/\D/g, "").length !== 6) return { message: "Enter the 6-digit code your app shows." };
  const r = await confirmSetup(db, ch, code, new Date());
  if (!r.ok) {
    if (r.message.startsWith("Too many")) redirect("/login?error=" + encodeURIComponent(r.message));
    return { message: r.message };
  }
  await completeTwoStep(r.user.id, { keepLoggedIn: ch.keepLoggedIn, method: ch.method, trust: false });
  return { codes: r.recoveryCodes, next: await landing(ch.next) };
}

export async function cancelTwoStepAction(): Promise<void> {
  (await cookies()).delete(TWO_STEP_COOKIE);
  redirect("/login");
}
