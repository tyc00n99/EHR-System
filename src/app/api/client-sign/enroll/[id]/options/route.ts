import type { NextRequest } from "next/server";
import { getDb } from "@/db";
import { failed, json, rpFor } from "@/lib/client-sign/http";
import { registrationOptions } from "@/lib/client-sign/service";

/** Public, scoped by the link's token: the options the client's phone needs to make a passkey. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: token } = await params;
  const db = await getDb();
  const r = await registrationOptions(db, token, rpFor(req), new Date());
  if (!r.ok) return failed(r);
  return json({ ok: true, options: r.options, firstName: r.firstName, agencyName: r.agencyName });
}
