import { getCurrentUser } from "@/lib/auth";
import { transcribe } from "@/lib/transcribe";

/**
 * POST a short recording (audio/webm or audio/mp4) and get its words back as `{ text }`.
 * Signed-in people only. 501 with `fallback: true` means the server has no transcription key and
 * the browser should transcribe on its own. Nothing about the request is logged or cached.
 */
export async function POST(req: Request) {
  const user = await getCurrentUser();
  const audio = user ? await req.arrayBuffer() : new ArrayBuffer(0);
  const r = await transcribe({ user, audio, contentType: req.headers.get("content-type") ?? "" });
  const { status, ...body } = r;
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
