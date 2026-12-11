import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { performClockIn, performClockOut } from "@/app/(app)/visits/clock-core";

/**
 * Replays one punch a phone queued while it had no signal (Dec 11, 2026). The phone sends its
 * queue one record at a time, oldest first, and deletes each record the moment this answers 200.
 *
 * 200 means the punch is recorded (or was already: retries are idempotent on `idempotencyKey`).
 * 409 with `retry: true` means "not yet" (a clock-out whose clock-in has not synced); the phone keeps
 * it and backs off. Any other 4xx is final: the phone keeps the record, shows the reason, and stops
 * retrying it. Nothing about the payload is logged.
 */
const Op = z.object({
  idempotencyKey: z.string().regex(/^[A-Za-z0-9-]{8,80}$/),
  action: z.enum(["clock_in", "clock_out", "draft_note"]),
  clientRecordedAt: z.string().datetime({ offset: true }),
  payload: z.record(z.string(), z.unknown()),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  accuracy: z.number().nullable().optional(),
});

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ ok: false, message: "Sign in again to sync this phone." }, { status: 401, headers: NO_STORE });
  let raw: unknown;
  try { raw = await req.json(); } catch { return Response.json({ ok: false, message: "Unreadable record." }, { status: 400, headers: NO_STORE }); }
  const parsed = Op.safeParse(raw);
  if (!parsed.success) return Response.json({ ok: false, message: "Unreadable record." }, { status: 400, headers: NO_STORE });
  const op = parsed.data;
  // Drafts are kept on the phone only; the server has nothing to do with them.
  if (op.action === "draft_note") return Response.json({ ok: true }, { headers: NO_STORE });

  const input = { ...op.payload, idempotencyKey: op.idempotencyKey, clientRecordedAt: op.clientRecordedAt, offline: true, lat: op.lat ?? null, lng: op.lng ?? null, accuracy: op.accuracy ?? null };
  const r = op.action === "clock_in" ? await performClockIn(user, input) : await performClockOut(user, input, { fromQueue: true });
  if (r.ok) {
    for (const p of ["/clock", "/me", "/", "/visits", "/scheduling"]) revalidatePath(p);
    return Response.json(r, { headers: NO_STORE });
  }
  return Response.json(r, { status: r.retry ? 409 : 422, headers: NO_STORE });
}
