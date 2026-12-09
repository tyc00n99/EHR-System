import type { NextRequest } from "next/server";
import { getDb } from "@/db";
import { failed, json, rpFor } from "@/lib/client-sign/http";
import { authenticationOptions } from "@/lib/client-sign/service";

/**
 * Public, scoped by the signing link's token. Answers with the note to review and either the
 * Face ID options, or `needsEnrollment` when this client has no passkey yet.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: token } = await params;
  const db = await getDb();
  const r = await authenticationOptions(db, token, rpFor(req), new Date());
  if (!r.ok) return failed(r);
  return json(r);
}
