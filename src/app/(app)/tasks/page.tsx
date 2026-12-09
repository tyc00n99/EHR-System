import Link from "next/link";
import { cx } from "@/components/kit";
import { requireAbility } from "@/lib/auth";
import { listAdminTasks, similarityTaskDetail, type AdminTask } from "@/db/task-queries";
import { userIdsForStaff } from "@/db/queries";
import { serviceShort } from "@/lib/note-fields";
import { HIT_PCT, overlapRanges, RULE_HITS, WINDOW } from "@/lib/note-similarity";
import { Marked } from "../visits/record/audit-protection";
import { TaskActions } from "./task-actions";

export const metadata = { title: "Admin tasks" };

const tz = "America/Chicago";
const shortDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: tz });
const wdDay = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: tz });
const at = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
const MONO = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";
const RULE = `Rule: ≥ ${RULE_HITS} of ${WINDOW} ≥ ${HIT_PCT}%`;

const SEVERITY: Record<string, { label: string; dot: string; text: string }> = {
  needs_review: { label: "Needs review", dot: "bg-warn", text: "text-warn" },
  blocker: { label: "Blocker", dot: "bg-danger", text: "text-danger" },
};

function stamp(t: AdminTask) {
  const created = `Auto-created ${wdDay.format(t.createdAt)} at ${at.format(t.createdAt)}`;
  const updated = t.updatedAt.getTime() - t.createdAt.getTime() > 60_000 && t.status === "open" ? ` | Updated ${shortDay.format(t.updatedAt)}` : "";
  return `${created}${updated} | ${RULE}`;
}

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ tab?: string; task?: string }> }) {
  await requireAbility("review");
  const sp = await searchParams;
  const all = await listAdminTasks();
  const tab = sp.tab === "resolved" ? "resolved" : "open";
  const open = all.filter((t) => t.status === "open");
  const resolved = all.filter((t) => t.status === "resolved");
  const list = tab === "open" ? open : resolved;
  const current = list.find((t) => t.id === sp.task) ?? list[0] ?? null;
  const detail = current?.kind === "note_similarity" ? await similarityTaskDetail(current) : null;
  const dmUser = detail?.staff ? (await userIdsForStaff([detail.staff.id])).get(detail.staff.id) : undefined;
  const href = (q: Record<string, string>) => `/tasks?${new URLSearchParams(q).toString()}`;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)]">
      <section className="min-w-0">
        <div className="flex items-baseline justify-between">
          <h1 className="text-[26px]">Admin tasks</h1>
          <span className="text-[13.5px] text-muted-foreground">Auto-monitored</span>
        </div>
        <div className="mt-4 flex gap-1.5">
          {([["open", "Open", open.length], ["resolved", "Resolved", resolved.length]] as const).map(([k, label, n]) => (
            <Link key={k} href={href({ tab: k })} className={cx("rounded-md px-3 py-1 text-[14px] font-medium", tab === k ? "bg-text-strong text-white" : "bg-[#f7f6f2] text-muted-foreground hover:text-text")}>{label} {n}</Link>
          ))}
        </div>
        <ul className="mt-4 grid gap-2.5">
          {list.length === 0 && <li className="rounded-xl bg-[#f7f6f2] px-4 py-6 text-[14px] text-muted-foreground">{tab === "open" ? "Nothing open. Audit protection is watching every signed note." : "No resolved tasks yet."}</li>}
          {list.map((t) => {
            const sev = SEVERITY[t.severity] ?? SEVERITY.needs_review;
            const on = current?.id === t.id;
            return (
              <li key={t.id}>
                <Link href={href({ tab, task: t.id })} className={cx("block rounded-xl border bg-white px-4 py-3 transition-colors", on ? "border-primary/50 border-l-[3px] border-l-primary bg-primary-soft/40" : "border-line-soft hover:border-line")}>
                  <div className="flex items-baseline gap-3">
                    <span className="min-w-0 flex-1 text-[15px] font-semibold text-text-strong">{t.title}</span>
                    {t.status === "open"
                      ? <span className={cx("flex shrink-0 items-center gap-1.5 text-[13px] font-medium", sev.text)}><span className={cx("size-2 rounded-full", sev.dot)} />{sev.label}</span>
                      : <span className="shrink-0 text-[13px] text-muted-foreground">Resolved {t.resolvedAt ? shortDay.format(t.resolvedAt) : ""}</span>}
                  </div>
                  <div className="mt-0.5 text-[14px] text-text">{t.summary}</div>
                  <div className="mt-1 text-[13px] text-muted-foreground">{stamp(t)}</div>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="min-w-0 rounded-2xl border border-line-soft bg-[#f7f6f2] p-6">
        {!current ? <p className="text-[14px] text-muted-foreground">Choose a task to see what triggered it.</p>
          : !detail || !detail.staff ? <p className="text-[14px] text-muted-foreground">This task&apos;s caregiver record is no longer available.</p>
          : (() => {
            const { staff: s, person, flaggedRow, window, flagged, baseline } = detail;
            const name = `${s.firstName} ${s.lastName}`;
            const hits = window.filter((w) => (w.pct ?? 0) >= HIT_PCT);
            const service = flaggedRow ? serviceShort(flaggedRow.serviceCode, flaggedRow.modifiers) : "";
            const flaggedDay = flaggedRow ? shortDay.format(flaggedRow.clockInAt) : "";
            const baselineDay = baseline ? shortDay.format(baseline.clockInAt) : "";
            return (
              <div className="flex h-full flex-col gap-5">
                <div className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-[12.5px] font-semibold uppercase tracking-[0.1em] text-warn">Admin escalation task</div>
                    <h2 className="mt-1 text-[21px]">{name}{s.title ? `, ${s.title}` : ""} — Note Similarity Pattern</h2>
                    <div className="mt-1 text-[14px] text-muted-foreground">Client: {person ? `${person.firstName} ${person.lastName}` : "Unknown"}{service ? ` (${service})` : ""} | Window: Last {WINDOW} completed visits</div>
                  </div>
                  <Link href={`/staff/${s.id}`} className="flex h-9 items-center rounded-lg border border-line bg-white px-3 text-[14px] font-medium text-text-strong hover:bg-hover">Open staff profile</Link>
                </div>

                <div className="flex items-center gap-4 rounded-xl border border-warn/50 border-l-[3px] border-l-warn bg-white px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-semibold text-text-strong">Rule Triggered: {RULE_HITS}+ visits within last {WINDOW} sessions ≥ {HIT_PCT}% similarity</div>
                    <div className="text-[14px] text-muted-foreground">{hits.length ? `Audit protection threshold crossed on ${hits.slice().reverse().map((h) => `${wdDay.format(h.clockInAt)} (${h.pct}%)`).join(" and ").replace(/ and (?=.* and )/g, ", ")}.` : "No note in the current window is at the threshold any more."}</div>
                  </div>
                  <span className={cx("text-[20px] font-semibold text-warn", MONO)}>{hits.length} / {WINDOW}</span>
                </div>

                <div>
                  <div className="text-[12.5px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">Rolling {WINDOW}-session similarity scores ({name})</div>
                  <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-7">
                    {window.map((w) => {
                      const hit = (w.pct ?? 0) >= HIT_PCT;
                      return (
                        <div key={w.id} className={cx("rounded-lg border px-2 py-2.5 text-center", hit ? "border-warn bg-white text-warn" : "border-line-soft bg-white text-text")}>
                          <div className="text-[13px]">{shortDay.format(w.clockInAt)}</div>
                          <div className={cx("text-[15px] font-semibold", MONO)}>{w.pct == null ? "n/a" : `${w.pct}%`}{hit ? " !" : ""}</div>
                        </div>
                      );
                    })}
                    {Array.from({ length: Math.max(0, WINDOW - window.length) }).map((_, i) => <div key={`e${i}`} className="rounded-lg border border-dashed border-line-soft" />)}
                  </div>
                </div>

                <div className="grid gap-5 rounded-xl border border-line-soft bg-white p-4 md:grid-cols-2">
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">{baselineDay ? `${baselineDay} baseline note` : "Baseline note"}</div>
                    <p className="mt-1.5 text-[14px] leading-6">{baseline?.text ? <Marked text={baseline.text} ranges={flagged?.text ? overlapRanges(baseline.text, flagged.text) : []} /> : <span className="text-muted-foreground">The matched note is not on file.</span>}</p>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-semibold uppercase tracking-[0.1em] text-warn">{flaggedDay} flagged note ({flaggedRow?.pct ?? 0}% overlap)</div>
                    <p className="mt-1.5 text-[14px] leading-6">{flagged?.text ? <Marked text={flagged.text} ranges={baseline?.text ? overlapRanges(flagged.text, baseline.text) : []} /> : <span className="text-muted-foreground">No narrative on file.</span>}</p>
                  </div>
                </div>

                <TaskActions
                  key={current.id}
                  taskId={current.id}
                  resolved={current.status === "resolved"}
                  note={current.resolutionNote ?? ""}
                  staffName={name}
                  messageHref={dmUser ? `/messages?dm=${dmUser}` : null}
                  returnLabel={flaggedRow && !flaggedRow.lockedAt ? (flaggedRow.returnedAt ? `${flaggedDay} note returned` : `Return ${flaggedDay} note for edit`) : null}
                  returned={Boolean(flaggedRow?.returnedAt)}
                />
              </div>
            );
          })()}
      </section>
    </div>
  );
}
