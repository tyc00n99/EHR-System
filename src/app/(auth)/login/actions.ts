"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signIn } from "@/lib/auth";
import { isNativeApp, NATIVE_HOME, safeNext } from "@/lib/native-app";
import type { ActionState } from "@/lib/validation";

export async function loginAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const email = String(fd.get("email") ?? "");
  const password = String(fd.get("password") ?? "");
  if (!email || !password) return { message: "Enter your email and password." };
  const result = await signIn(email, password);
  if (!result.ok) return { message: result.message };
  // A safe ?next= wins; otherwise the phone app lands on the shift clock and the web on home.
  redirect(safeNext(fd.get("next")) ?? (isNativeApp(await headers()) ? NATIVE_HOME : "/"));
}
