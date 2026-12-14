import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { fmtDateTime } from "@/lib/format";

const REASON: Record<string, string> = {
  voided: "arrived after the visit was voided",
  closed: "arrived after the visit was already closed",
  edited_by_office: "arrived after the office edited the visit",
  signed_locked: "arrived after the note was signed and locked",
};

const secs = (ms: number | null) => (ms == null ? null : `${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, "0")}`);

/**
 * What the caregiver's phone sent that is not part of the note itself (Dec 14, 2026): voice clips
 * recorded during the visit, and any offline record the office's own change came before. The
 * caregiver's version is shown exactly as it arrived so the office can compare and correct; the
 * client's signing code is never stored, only whether one was entered.
 */
export async function PhoneRecords({ visitId, office }: { visitId: string; office: boolean }) {
  const db = await getDb();
  const [clips, conflicts] = await Promise.all([
    db.select().from(schema.visitVoiceClips).where(eq(schema.visitVoiceClips.visitId, visitId)).orderBy(asc(schema.visitVoiceClips.recordedAt)),
    office ? db.select().from(schema.mobileSyncConflicts).where(eq(schema.mobileSyncConflicts.visitId, visitId)).orderBy(asc(schema.mobileSyncConflicts.recordedAt)) : Promise.resolve([]),
  ]);
  if (clips.length === 0 && conflicts.length === 0) return null;
  return (
    <section className="space-y-3">
      <div className="text-[12.5px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">From the caregiver&apos;s phone</div>
      {clips.map((c) => (
        <div key={c.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line px-3 py-2">
          <div className="min-w-0 text-[13.5px]">
            Voice note, recorded {fmtDateTime(c.recordedAt)}
            {c.durationMs != null && <span className="tabular-nums text-muted-foreground">, {secs(c.durationMs)}</span>}
            {c.offline && <span className="text-muted-foreground">, saved offline</span>}
          </div>
          <audio controls preload="none" src={`/visits/${visitId}/voice/${c.id}`} className="h-9 max-w-full" />
        </div>
      ))}
      {conflicts.map((c) => {
        const p = c.payload as { narrative?: string; recordedAt?: string; signature?: { mode: string; reason?: string; codeEntered?: boolean }; gps?: { lat: number; lng: number; accuracy?: number | null } | null };
        return (
          <div key={c.id} className="rounded-xl bg-warn-soft px-3 py-2 text-[13.5px]">
            <div className="font-medium text-warn">
              {c.kind === "clock_out" ? "Clock-out" : "Note"} kept for review: it {REASON[c.reason] ?? "arrived after an office change"}. Nothing was overwritten.
            </div>
            <div className="mt-1 text-text">
              Recorded on the phone {fmtDateTime(c.recordedAt)}{c.offline ? ", offline" : ""}.
              {p.gps ? <span className="tabular-nums"> GPS {p.gps.lat.toFixed(5)}, {p.gps.lng.toFixed(5)}{p.gps.accuracy != null ? ` (within ${Math.round(p.gps.accuracy)} m)` : ""}.</span> : " No GPS fix."}
              {p.signature ? (p.signature.mode === "pin" ? " The client entered a signing code (not stored)." : ` Client unable to sign: ${p.signature.reason}`) : ""}
            </div>
            {p.narrative && <p className="mt-1 whitespace-pre-line text-text">{p.narrative}</p>}
            {c.resolvedAt && <div className="mt-1 text-muted-foreground">Reviewed {fmtDateTime(c.resolvedAt)}.</div>}
          </div>
        );
      })}
    </section>
  );
}
