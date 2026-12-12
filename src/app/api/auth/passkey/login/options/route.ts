import type { NextRequest } from "next/server";
import { getDb } from "@/db";
import { json, rpFor } from "@/lib/client-sign/http";
import { passkeyLoginOptions } from "@/lib/staff-auth/service";
import { setCeremony } from "@/lib/staff-auth/http";

export const runtime = "nodejs";

/** Options for "Sign in with Face ID": any passkey on the device, no username needed. */
export async function POST(req: NextRequest) {
  const { options, token } = await passkeyLoginOptions(await getDb(), rpFor(req), new Date());
  return setCeremony(json({ ok: true, options }), token);
}
