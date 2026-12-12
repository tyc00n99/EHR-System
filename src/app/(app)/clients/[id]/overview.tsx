import Link from "next/link";
import { ChevronDown, MessageSquare } from "lucide-react";
import { MarginSection } from "@/components/chart";
import { cx } from "@/components/kit";
import { listShifts, listVisits, userIdsForStaff } from "@/db/queries";
import { authorizationPace } from "@/lib/auth-pace";
import type { ChecklistItem } from "@/lib/client-documents";
import { labelForCode } from "@/lib/hcpcs";
import { nowMs } from "@/lib/format";
import { AuthorizationsPanel, type AuthorizationItem } from "./authorizations-panel";
import { MarkOrientedButton } from "./mark-oriented";
import { CheckCircle } from "@/components/check-circle";

/*
 * The client Overview (Dec 9, 2026, the user's "balanced" pick of three mockups): Needs attention,
 * Today and next, Authorizations with pace, and the care team with each person's last visit. The
 * cards say what needs doing rather than listing data. Bullets in Needs attention are plain ink on
 * purpose (user: "I just don't want too much colors going on"); colour is kept for off-pace
 * authorizations and the live "clocked in" state.
 */

const TZ = "America/Chicago";
const time = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(d).replace(" AM", "a").replace(" PM", "p");
const dayKey = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);
const shortDay = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric" }).format(d);
const shortDate = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "short", day: "numeric" }).format(d);
const isoShort = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${iso}T12:00:00Z`));

function when(d: Date, now: number) {
  const today = dayKey(new Date(now));
  const tomorrow = dayKey(new Date(now + 86_400_000));
  const k = dayKey(d);
  const prefix = k === today ? (Number(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(d)) >= 17 ? "Tonight" : "Today") : k === tomorrow ? "Tomorrow" : shortDay(d);
  return `${prefix}, ${time(d)}`;
}

function ago(d: Date, now: number) {
  const days = Math.floor((now - d.getTime()) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

interface Attention { rank: number; title: string; count?: number; detail?: string; due?: string; action: string; href: string; list?: { when: string; who: string; what: string; href: string }[]; orient?: { assignmentId: string; name: string } }

export async function ClientOverview({
  personId, name, callName, status, hasCode, manage, defaultCounty, aiReady, today, agreements, team, checklist, teamManager,
}: {
  personId: string; name: string; callName: string; status: string; hasCode: boolean; manage: boolean; defaultCounty: string; aiReady: boolean; today: string;
  agreements: AuthorizationItem[];
  team: { assignmentId: string; staffId: string; name: string; title: string | null; orientedOn: string | null }[];
  checklist: ChecklistItem[];
  /** The care-team window's trigger, when this person may change assignments. */
  teamManager?: React.ReactNode;
}) {
  const now = nowMs();
  const [recent, shifts, userIds] = await Promise.all([
    listVisits({ personId, from: new Date(now - 120 * 86_400_000), limit: 500 }),
    listShifts(new Date(now - 14 * 86_400_000), new Date(now + 30 * 86_400_000), { personId }),
    userIdsForStaff(team.map((t) => t.staffId)),
  ]);

  const onShift = recent.find((v) => v.visit.status === "in_progress");
  const latest = recent.find((v) => v.visit.status === "completed");
  const next = shifts.filter((s) => s.shift.status === "scheduled" && s.shift.startAt.getTime() > now).sort((a, b) => a.shift.startAt.getTime() - b.shift.startAt.getTime())[0];
  const missed = shifts.filter((s) => s.shift.status === "missed" || (s.shift.status === "scheduled" && s.shift.endAt.getTime() < now && !s.visitId));

  // Last visit and last missed shift per caregiver, for the care team rows.
  const lastVisit = new Map<string, Date>();
  for (const v of recent) if (v.visit.status !== "void" && !lastVisit.has(v.visit.staffId)) lastVisit.set(v.visit.staffId, v.visit.clockInAt);
  const lastMissed = new Map<string, Date>();
  for (const s of missed) if (!lastMissed.has(s.shift.staffId) || lastMissed.get(s.shift.staffId)! < s.shift.startAt) lastMissed.set(s.shift.staffId, s.shift.startAt);

  /* ---------- Needs attention: everything wrong with this record, most urgent first ---------- */
  const items: Attention[] = [];
  if (missed.length) {
    // One line for every missed visit; opening it lists each one with a link to resolve it on the schedule.
    const byDate = [...missed].sort((a, b) => b.shift.startAt.getTime() - a.shift.startAt.getTime());
    const latestMiss = byDate[0], oldestMiss = byDate[byDate.length - 1];
    items.push({
      rank: 0,
      title: byDate.length === 1 ? "Missed visit" : "Missed visits",
      count: byDate.length,
      detail: byDate.length === 1 ? shortDay(latestMiss.shift.startAt) : `${shortDate(oldestMiss.shift.startAt)} – ${shortDate(latestMiss.shift.startAt)}`,
      due: `latest ${ago(latestMiss.shift.startAt, now)}`,
      action: "Schedule",
      href: `/scheduling/new?personId=${personId}`,
      list: byDate.map((m) => ({
        when: `${shortDay(m.shift.startAt)}, ${time(m.shift.startAt)}–${time(m.shift.endAt)}`,
        who: `${m.staffFirst} ${m.staffLast}`,
        what: labelForCode(m.serviceCode, m.modifiers),
        href: `/scheduling?week=${m.shift.startAt.toISOString().slice(0, 10)}&shift=${m.shift.id}`,
      })),
    });
  }
  if (onShift && now - onShift.visit.clockInAt.getTime() > 12 * 3_600_000) {
    items.push({ rank: 0, title: "Still clocked in", detail: `${onShift.staffFirst} since ${shortDay(onShift.visit.clockInAt)} at ${time(onShift.visit.clockInAt)}`, due: "probably a missed clock-out", action: "Fix", href: `/clients/${personId}?visit=${onShift.visit.id}` });
  }
  if (status === "active" && !hasCode) items.push({ rank: 0, title: "No signing code", detail: `${callName} cannot co-sign a note until one exists`, action: "Generate", href: `/clients/${personId}?tab=profile` });
  if (status === "active" && agreements.length === 0) items.push({ rank: 0, title: "No active authorization", detail: "Notes cannot be recorded until one exists", action: "Add authorization", href: `/clients/${personId}?tab=overview#authorizations` });
  const returned = recent.filter((v) => v.visit.status === "completed" && v.visit.returnedAt);
  if (returned.length) items.push({ rank: 1, title: returned.length === 1 ? "Note returned for correction" : `${returned.length} notes returned for correction`, detail: returned.length === 1 ? `${returned[0].staffFirst}, ${shortDay(returned[0].visit.clockInAt)}` : undefined, action: "Review", href: `/clients/${personId}?tab=notes` });
  const unsigned = recent.filter((v) => v.visit.status === "completed" && !v.visit.clientSignedAt && !v.visit.clientUnsignedReason && now - v.visit.clockInAt.getTime() < 30 * 86_400_000);
  if (unsigned.length) items.push({ rank: 1, title: unsigned.length === 1 ? `Note waiting for ${callName}'s signature` : `${unsigned.length} notes waiting for ${callName}'s signature`, detail: `oldest ${shortDay(unsigned[unsigned.length - 1].visit.clockInAt)}`, action: "View", href: `/clients/${personId}?tab=notes` });
  for (const a of agreements) {
    const pace = authorizationPace(a, today);
    const left = Math.max(0, a.authorizedUnits - a.unitsUsed);
    const low = left > 0 && (left < 4 || left / Math.max(1, a.authorizedUnits) <= 0.15);
    if (low) items.push({ rank: 0, title: `${labelForCode(a.serviceCode, a.modifiers)} authorization low`, detail: `${left.toLocaleString("en-US")} unit${left === 1 ? "" : "s"} left on current agreement (${[a.serviceCode, ...a.modifiers].join(" ")})`, action: "View authorization", href: `/clients/${personId}?tab=overview#authorizations` });
    else if (pace.tone === "hot" && pace.runsOutOn) items.push({ rank: 1, title: `${labelForCode(a.serviceCode, a.modifiers)} runs out early`, detail: `about ${isoShort(pace.runsOutOn)} at this pace`, due: "ask the county for more", action: "View authorization", href: `/clients/${personId}?tab=overview#authorizations` });
    else if (pace.label === "All units used") items.push({ rank: 0, title: `${labelForCode(a.serviceCode, a.modifiers)} has no units left`, due: `authorized through ${isoShort(a.endDate)}`, action: "View authorization", href: `/clients/${personId}?tab=overview#authorizations` });
    else if (a.endDate >= today && a.endDate <= isoAdd(today, 60)) items.push({ rank: 2, title: `${labelForCode(a.serviceCode, a.modifiers)} authorization ends`, due: isoShort(a.endDate), action: "Renew", href: `/clients/${personId}?tab=overview#authorizations` });
  }
  for (const c of checklist) {
    if (c.status === "overdue") items.push({ rank: 1, title: `${c.type.label} renewal overdue`, due: c.renewBy ? `was due ${isoShort(c.renewBy)}` : undefined, action: "Upload PDF", href: `/clients/${personId}?tab=files` });
    else if (c.status === "due_soon") items.push({ rank: 2, title: `${c.type.label} needs renewing`, due: c.renewBy ? `by ${isoShort(c.renewBy)}` : undefined, action: "Upload PDF", href: `/clients/${personId}?tab=files` });
    else if (c.status === "missing" && c.type.required) items.push({ rank: 2, title: `${c.type.label} not on file`, action: "Upload PDF", href: `/clients/${personId}?tab=files` });
  }
  for (const t of team) if (!t.orientedOn) items.push({ rank: 1, title: `${t.name} orientation pending`, detail: "Orientation & training, required before EVV clock-in", action: "Mark oriented", href: `/staff/${t.staffId}`, orient: manage ? { assignmentId: t.assignmentId, name: t.name } : undefined });
  items.sort((a, b) => a.rank - b.rank);
  const shown = items.slice(0, 3);

  return (
    // Room under the last card so the page does not end hard against the window edge (user, Dec 9).
    <div className="pb-24">
      {items.length > 0 && (
        <MarginSection
          label="Needs attention"
          labelAfter={<span className={cx("ident inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[12px] font-semibold", items[0].rank === 0 ? "bg-danger-soft text-danger" : "bg-panel text-text-strong")}>{shown.length}</span>}
        >
          <ul className="-mt-1">
            {shown.map((it, i) => {
              const dot = <span className={cx("size-2 translate-y-[-1px] rounded-full", it.rank === 0 ? "bg-danger" : it.rank === 1 ? "bg-warn" : "bg-gray-400")} aria-hidden="true" />;
              const text = (
                <span className="min-w-0 text-[14px]">
                  <span className="font-medium text-text-strong">{it.title}</span>
                  {it.count != null && <span className="ident ml-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-danger-soft px-1.5 align-[1px] text-[12px] font-semibold text-danger">{it.count}</span>}
                  {it.detail && <span className="text-muted-foreground">, {it.detail}</span>}
                  {it.due && <span className="block text-[13px] text-muted-foreground md:hidden">{it.due}</span>}
                </span>
              );
              const due = <span className={cx("hidden whitespace-nowrap text-[13px] md:block", it.rank === 0 ? "font-medium text-danger" : "text-muted-foreground")}>{it.due}</span>;
              const row = "grid grid-cols-[8px_minmax(0,1fr)_auto] items-baseline gap-x-3 py-2.5 md:grid-cols-[8px_minmax(0,1fr)_auto_auto]";
              if (it.list) return (
                <li key={i} className="border-t border-line-soft first:border-t-0">
                  <details className="group">
                    <summary className={cx(row, "cursor-pointer list-none [&::-webkit-details-marker]:hidden")}>
                      {dot}{text}{due}
                      <span className="inline-flex items-center gap-1 whitespace-nowrap text-[13.5px] font-medium text-primary">
                        <span className="group-open:hidden">Show</span><span className="hidden group-open:inline">Hide</span>
                        <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
                      </span>
                    </summary>
                    <ul className="mb-2.5 ml-5 rounded-xl border border-line-soft bg-panel/60">
                      {it.list.map((m, j) => (
                        <li key={j} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 border-t border-line-soft px-3.5 py-2 text-[13.5px] first:border-t-0 md:grid-cols-[minmax(215px,auto)_minmax(0,1fr)_auto]">
                          <span className="whitespace-nowrap font-medium text-text-strong">{m.when}</span>
                          <span className="col-start-1 min-w-0 truncate text-muted-foreground md:col-start-auto">{m.who}, {m.what}</span>
                          <Link href={m.href} className="col-start-2 row-start-1 whitespace-nowrap font-medium text-primary hover:underline md:col-start-auto md:row-start-auto">Resolve</Link>
                        </li>
                      ))}
                    </ul>
                  </details>
                </li>
              );
              return (
                <li key={i} className={cx(row, "border-t border-line-soft first:border-t-0")}>
                  {dot}{text}{due}
                  {it.orient
                    ? <MarkOrientedButton assignmentId={it.orient.assignmentId} personId={personId} name={it.orient.name} className={ACTION} />
                    : it.href.endsWith("#authorizations")
                      // Same page: a plain hash link, so the browser scrolls and the card can mark itself.
                      ? <a href="#authorizations" className={ACTION}>{it.action}<span aria-hidden>&nbsp;→</span></a>
                      : <Link href={it.href} className={ACTION}>{it.action}</Link>}
                </li>
              );
            })}
          </ul>
        </MarginSection>
      )}

      <MarginSection label="Today and next" action={<Link href={`/scheduling?q=${encodeURIComponent(name)}`} className="hover:underline">Schedule →</Link>}>
        <div className="-mx-5 grid border-t border-line-soft md:grid-cols-[1fr_1fr_1.3fr]">
          <div className="px-5 py-3.5">
            <Eyebrow live={Boolean(onShift)}>{onShift ? "On shift now" : "On shift"}</Eyebrow>
            {onShift ? (
              <>
                <div className="mt-1.5 text-[15px] font-semibold text-text-strong">{onShift.staffFirst} {onShift.staffLast}</div>
                <div className="text-[13px] text-muted-foreground">{labelForCode(onShift.visit.serviceCode, onShift.visit.modifiers)}</div>
                <span className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-ok-soft px-2.5 py-0.5 text-[12.5px] font-medium text-ok"><CheckCircle />Clocked in {time(onShift.visit.clockInAt)}{onShift.visit.clockInLat != null ? ", GPS verified" : ""}</span>
              </>
            ) : <div className="mt-1.5 text-[14px] text-muted-foreground">No one is with {callName} right now.</div>}
          </div>
          <div className="border-t border-line-soft px-5 py-3.5 md:border-l md:border-t-0">
            <Eyebrow>Next visit</Eyebrow>
            {next ? (
              <>
                <div className="mt-1.5 text-[15px] font-semibold text-text-strong">{when(next.shift.startAt, now)}</div>
                <div className="text-[13px] text-muted-foreground">{next.staffFirst} {next.staffLast}, {labelForCode(next.serviceCode, next.modifiers)}, until {time(next.shift.endAt)}</div>
              </>
            ) : <div className="mt-1.5 text-[14px] text-muted-foreground">Nothing scheduled in the next 30 days.</div>}
          </div>
          <div className="border-t border-line-soft px-5 py-3.5 md:border-l md:border-t-0">
            <Eyebrow>Latest note</Eyebrow>
            {latest ? (
              <>
                <div className="mt-1.5 text-[14.5px] font-semibold text-text-strong">{shortDay(latest.visit.clockInAt)}, {latest.staffFirst} {latest.staffLast}</div>
                {latest.visit.shiftNote && <p className="mt-1 line-clamp-2 text-[13.5px] text-text">{latest.visit.shiftNote}</p>}
                <div className="mt-2 flex flex-wrap items-center gap-3 text-[13px]">
                  <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-medium", latest.visit.clientSignedAt ? "bg-ok-soft text-ok" : "bg-panel text-muted-foreground")}>{latest.visit.clientSignedAt && <CheckCircle />}{latest.visit.clientSignedAt ? `Signed by ${callName}` : "Awaiting signature"}</span>
                  <Link href={`/clients/${personId}?note=${latest.visit.id}`} scroll={false} className="font-medium text-primary hover:underline">Open note</Link>
                </div>
              </>
            ) : <div className="mt-1.5 text-[14px] text-muted-foreground">No notes yet.</div>}
          </div>
        </div>
      </MarginSection>

      <AuthorizationsPanel personId={personId} manage={manage} defaultCounty={defaultCounty} aiReady={aiReady} items={agreements} today={today} />

      <MarginSection label="Care team" action={teamManager ?? <Link href={`/clients/${personId}?tab=profile&section=careteam`} className="hover:underline">All →</Link>}>
        {team.length === 0 ? <p className="py-2 text-[14px] text-muted-foreground">No caregivers assigned yet.</p> : (
          <div className="-mx-5 grid border-t border-line-soft md:grid-cols-3">
            {team.map((t, i) => {
              const last = lastVisit.get(t.staffId);
              const miss = lastMissed.get(t.staffId);
              const live = onShift?.visit.staffId === t.staffId;
              const dm = userIds.get(t.staffId);
              const initials = t.name.split(" ").map((w) => w[0]).slice(0, 2).join("");
              return (
                <div key={t.assignmentId} className={cx("flex items-start gap-3 px-5 py-3.5", i > 0 && "border-t border-line-soft md:border-t-0", i % 3 !== 0 && "md:border-l")}>
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-[12.5px] font-semibold text-primary">{initials}</span>
                  <div className="min-w-0 flex-1">
                    <Link href={`/staff/${t.staffId}`} className="block truncate text-[14px] font-medium text-text-strong hover:underline">{t.name}</Link>
                    <div className="truncate text-[13px] text-muted-foreground">{t.title}</div>
                    <div className="mt-1 text-[13px] text-text">
                      {live ? <><span className="mr-1 inline-block size-1.5 -translate-y-px rounded-full bg-ok" />On shift now</>
                        : last ? `Last visit ${shortDate(last)}` : "No visits yet"}
                      {miss && (!last || miss > last) && <span className="text-muted-foreground">, missed {shortDate(miss)}</span>}
                      {t.orientedOn ? <span className="ml-1.5 inline-flex translate-y-[2px]" title="Oriented"><CheckCircle /></span> : <span className="text-[#9A5B13]">, orientation pending</span>}
                    </div>
                  </div>
                  {dm && <Link href={`/messages?dm=${dm}`} aria-label={`Message ${t.name}`} title={`Message ${t.name}`} className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-line text-muted-foreground hover:bg-hover hover:text-text-strong"><MessageSquare className="size-4" /></Link>}
                </div>
              );
            })}
          </div>
        )}
      </MarginSection>
    </div>
  );
}

const ACTION = "inline-flex h-7 items-center whitespace-nowrap rounded-[7px] bg-white px-2.5 text-[12.5px] font-semibold text-[#1A1816] ring-1 ring-[#181615]/12 transition-[background-color,transform] duration-150 hover:bg-[#F6F6F7] active:scale-[0.97] disabled:opacity-60";

function Eyebrow({ children, live }: { children: React.ReactNode; live?: boolean }) {
  return (
    <div className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
      {live && <span className="size-1.5 rounded-full bg-ok shadow-[0_0_0_3px_var(--ok-soft)]" />}
      {children}
    </div>
  );
}

function isoAdd(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
