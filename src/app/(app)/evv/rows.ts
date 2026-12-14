import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import { schema } from "@/db";
import type { EvvCtx } from "@/evv/context";
import type { reviewQueue } from "@/evv/review";
import { serviceShort } from "@/lib/note-fields";
import type { EvvRow } from "./ui";

type Item = Awaited<ReturnType<typeof reviewQueue>>["items"][number];
type Names = { person: Record<string, string>; staff: Record<string, string> };

const TZ = "America/Chicago";
const dayFmt = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const timeFmt = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const REJECTED = ["rejected", "correction_required", "permanently_failed"];
const AWAITING = ["submitted", "transmitting", "retry_scheduled", "blocked"];
const ACCEPTED = ["accepted", "accepted_with_warning"];

export interface LatestSubmission { status: string; transactionId: string | null; vendorRejectionCode: string | null; rejectionMessage: string | null }

/** The newest submission for each visit: its transaction id and any rejection code. Read only. */
export async function latestSubmissions(ctx: EvvCtx, ids: string[]): Promise<Record<string, LatestSubmission>> {
  if (!ids.length) return {};
  const s = schema.evvSubmissions;
  const rows = await ctx.db.select({ visit: s.evvVisitId, status: s.status, transactionId: s.transactionId, vendorRejectionCode: s.vendorRejectionCode, rejectionMessage: s.rejectionMessage })
    .from(s).where(and(eq(s.organizationId, ctx.orgId), inArray(s.evvVisitId, ids))).orderBy(desc(s.createdAt));
  const out: Record<string, LatestSubmission> = {};
  for (const r of rows) if (!out[r.visit]) out[r.visit] = r;
  return out;
}

/** Turn queue items into table rows. Exception-only colour is decided here, once. */
export function toRows(items: Item[], names: Names, subs: Record<string, LatestSubmission>): EvvRow[] {
  return items.filter((v) => v.status !== "voided").map((v) => {
    const sub = subs[v.id];
    const st = v.submissionStatus ?? "";
    const manual = v.manualEntry || v.corrected;
    const unverified = ["NONCOMPLIANT", "INCOMPLETE", "PENDING_REVIEW"].includes(v.complianceStatus) || v.exceptions.some((e) => e.status === "open");
    const rejected = REJECTED.includes(st);
    const pending = AWAITING.includes(st);
    const tx = sub?.transactionId ?? v.externalReferenceId;
    const open = v.status === "in_progress" || (Boolean(v.clockInAt) && !v.clockOutAt && v.status !== "completed");
    const sync: EvvRow["sync"] = open ? { kind: "open", text: "Open clock-in" }
      : rejected ? { kind: "rejected", text: `Rejected${sub?.vendorRejectionCode ? ` ${sub.vendorRejectionCode}` : ""}` }
      : pending ? { kind: "pending", text: `Pending${tx ? ` ${tx}` : ""}` }
      : ACCEPTED.includes(st) ? { kind: "accepted", text: "Accepted" }
      : st === "queued" ? { kind: "unsent", text: "Queued" }
      : { kind: "none", text: v.evvRequired ? "Not sent" : "Not required" };
    const code = v.editReasonCode ? ` (${v.editReasonCode})` : "";
    const capture: EvvRow["capture"] = open ? { kind: "clockin", text: "Clock-in only" }
      : v.manualEntry ? { kind: "manual", text: `Manual${code}` }
      : v.corrected ? { kind: "edited", text: `Edited${code}` }
      : unverified && v.status === "completed" ? { kind: "unverified", text: "Unverified" }
      : { kind: "gps", text: "GPS" };
    const kicker = open ? "Open clock-in" : rejected ? `Rejected${sub?.vendorRejectionCode ? ` ${sub.vendorRejectionCode}` : ""}` : pending ? "Pending poll" : manual ? "Manual edit" : "Needs review";
    return {
      id: v.id,
      day: v.serviceDate ? dayFmt.format(new Date(`${v.serviceDate}T12:00:00Z`)) : "No date",
      time: `${v.clockInAt ? timeFmt.format(v.clockInAt) : "—"} – ${v.clockOutAt ? timeFmt.format(v.clockOutAt) : open ? "Active" : "—"}`,
      dateIso: v.serviceDate ?? "",
      client: names.person[v.personId] ?? "Client",
      personId: v.personId,
      pmi: v.memberId,
      caregiver: names.staff[v.staffId] ?? "Caregiver",
      staffId: v.staffId,
      service: serviceShort(v.serviceCode, v.modifiers),
      code: [v.serviceCode, ...v.modifiers].join(" "),
      serviceCode: v.serviceCode,
      capture, sync,
      open,
      exception: v.evvRequired && (open || rejected || pending || manual || unverified),
      kicker,
    };
  });
}
