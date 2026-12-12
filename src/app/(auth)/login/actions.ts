"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signIn } from "@/lib/auth";
import { isNativeApp, NATIVE_HOME, safeNext } from "@/lib/native-app";
import type { ActionState } from "@/lib/validation";

export async function loginAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  // "email" is the old field name; kept so a cached form or a password manager's replay still works.
  const identifier = String(fd.get("identifier") ?? fd.get("email") ?? "").trim();
  const password = String(fd.get("password") ?? "");
  if (!identifier || !password) return { message: "Enter your username and password." };
  const keepLoggedIn = fd.get("keepLoggedIn") === "on";
  const next = safeNext(fd.get("next"));
  const result = await signIn(identifier, password, { keepLoggedIn, next });
  if (!result.ok) return { message: result.message };
  if (result.twoStep) redirect("/login/two-step");
  // A safe ?next= wins; otherwise the phone app lands on the shift clock and the web on home.
  redirect(next ?? (isNativeApp(await headers()) ? NATIVE_HOME : "/"));
}
