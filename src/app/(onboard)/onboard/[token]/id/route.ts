import { schema } from "@/db";
import { cleanFileName, ID_MAX_BYTES, idTypeAllowed, isIdKind, type IdDocumentMeta } from "@/lib/onboarding-application";
import { openPacket, writer } from "@/lib/onboarding-gate";
import { packetView } from "@/lib/onboarding-server";
import { sniffIdType } from "@/lib/onboarding-files";
import { deleteFile, putFile } from "@/lib/storage";
import { runWithTenant } from "@/db/tenant";

/**
 * One ID upload from the public application (Dec 17, 2026): a driver's license, passport or Social
 * Security card. A route rather than a server action so the phone can show upload progress. The
 * bytes are checked against the declared type, encrypted, and stored under the packet; nothing
 * about the file or the applicant is logged.
 */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const json = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  const open = await openPacket(token);
  if ("error" in open) return json({ error: open.error }, 400);
  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    return json({ error: "That file could not be read. Try again." }, 400);
  }
  const kind = fd.get("kind");
  const f = fd.get("file");
  if (!isIdKind(kind)) return json({ error: "Choose which ID this is." }, 400);
  if (!(f instanceof File) || f.size === 0) return json({ error: "Choose a photo or PDF." }, 400);
  if (f.size > ID_MAX_BYTES) return json({ error: "That file is too large. Take the photo again, or send a smaller PDF." }, 413);
  if (!idTypeAllowed(f.type)) return json({ error: "Send a photo (JPEG, PNG, WebP or HEIC) or a PDF." }, 415);
  const bytes = new Uint8Array(await f.arrayBuffer());
  const type = sniffIdType(bytes, f.type);
  if (!type) return json({ error: "That file is not a photo or PDF. Try again." }, 415);
  const meta: IdDocumentMeta = {
    path: `onboarding/${open.packet.id}/id-${kind}-${crypto.randomUUID()}`,
    fileName: cleanFileName(f.name), contentType: type, sizeBytes: bytes.byteLength, uploadedAt: new Date().toISOString(),
  };
  const old = open.packet.idDocuments[kind];
  let view;
  try {
    view = await writer(open.org)(async (w, db) => {
      await putFile(meta.path, bytes, type, db, { encrypt: true });
      const p = await w.update(schema.staffOnboardingPackets, open.packet.id, { idDocuments: { ...open.packet.idDocuments, [kind]: meta } });
      return packetView(p);
    });
  } catch {
    return json({ error: "That file could not be saved right now. Try again." }, 500);
  }
  if (old) await runWithTenant(open.org, () => deleteFile(old.path));
  return json({ view });
}
