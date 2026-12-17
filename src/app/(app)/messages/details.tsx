"use client";

/**
 * The ⓘ Details sheet beside a conversation (Dec 10, 2026). For a client's care team: the
 * client (name, PMI | waiver), Open Chart and Schedule, who is on the team with their shift
 * today, and the documents shared in the channel. For a person: their role, the clients you share,
 * their next shifts and the files you exchanged. Loaded when opened, through the same checks as
 * the conversation itself.
 */
import { Loader2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useSyncExternalStore } from "react";
import { cx } from "@/components/kit";
import type { ConversationDetails } from "@/db/message-queries";
import type { Attachment } from "./bubbles";
import { Face } from "./chat-bits";
import { cachedDetails, latestDetails, loadDetails, paneVersion, subscribePanes } from "./pane-cache";
import type { ChatTarget } from "./target";

const initialsOf = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-4 rounded-[14px] bg-[var(--imsg-rail)] px-3.5 py-3">
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--imsg-muted)]">{title}</div>
      {children}
    </section>
  );
}

export function DetailsSheet({ target, version, onClose, onView, onMessage }: {
  target: ChatTarget;
  /** Bumped when the conversation changes, so a new file shows up. */
  version: string;
  onClose: () => void;
  onView: (a: Attachment) => void;
  onMessage?: (userId: string) => void;
}) {
  // From the browser's memory when it is there (the last copy shows while a newer one loads).
  const v = useSyncExternalStore(subscribePanes, paneVersion, () => 0);
  const key = `${target.kind}:${target.id}:${version}`;
  useEffect(() => { void loadDetails(target, version); }, [key, target, version]);
  const exact = cachedDetails(key, v);
  const d: ConversationDetails | null = exact !== undefined ? exact : latestDetails(target, v) ?? null;
  const loading = exact === undefined && latestDetails(target, v) === undefined;

  const btn = "inline-flex h-8 items-center rounded-full bg-[var(--imsg-stone)] px-3.5 text-[13px] font-medium text-[var(--imsg-ink)] hover:bg-[var(--imsg-in)]";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 justify-end px-4 pt-4">
        <button type="button" onClick={onClose} aria-label="Close details" className="grid size-8 place-items-center rounded-full bg-[var(--imsg-stone)] text-[var(--imsg-ink)] hover:bg-[var(--imsg-in)]"><X className="size-4" /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6">
        {loading ? (
          <p className="flex items-center justify-center gap-2 py-10 text-[13px] text-[var(--imsg-muted)]"><Loader2 className="size-4 animate-spin" /> Loading</p>
        ) : !d ? (
          <p className="py-10 text-center text-[13px] text-[var(--imsg-muted)]">Nothing more to show here.</p>
        ) : (
          <>
            <div className="flex flex-col items-center text-center">
              <Face initials={initialsOf(d.name)} size={56} />
              <p className="mt-2.5 text-[16px] font-semibold text-[var(--imsg-ink)]">{d.name}</p>
              {d.kind === "client" && <p className="mt-0.5 font-[family-name:var(--font-plex-mono)] text-[12px] text-[var(--imsg-muted)]">PMI {d.pmi}{d.waiver ? ` | ${d.waiver}` : ""}</p>}
              {d.kind === "person" && <p className="mt-0.5 text-[12.5px] text-[var(--imsg-muted)]">{d.role}</p>}
              {d.kind === "client" && (
                <div className="mt-3 flex gap-2">
                  <Link href={`/clients/${d.personId}`} className={btn}>Open Chart</Link>
                  <Link href={`/scheduling/new?client=${d.personId}`} className={btn}>Schedule</Link>
                </div>
              )}
            </div>

            {d.kind === "client" && (
              <Section title={`Care team (${d.team.length})`}>
                {d.team.length === 0 && <p className="text-[13px] text-[var(--imsg-muted)]">Nobody is assigned yet.</p>}
                <ul className="space-y-1.5">
                  {d.team.map((m) => (
                    <li key={m.name} className="flex items-center justify-between gap-2 text-[13px]">
                      {m.userId && onMessage
                        ? <button type="button" onClick={() => onMessage(m.userId!)} className="min-w-0 truncate text-left font-semibold text-[var(--imsg-ink)] hover:underline">{m.name}</button>
                        : <span className="min-w-0 truncate font-semibold text-[var(--imsg-ink)]">{m.name}</span>}
                      <span className={cx("min-w-0 max-w-[55%] truncate text-right", m.on ? "font-medium text-[var(--imsg-blue)]" : "text-[var(--imsg-muted)]")}>{m.status || m.role}</span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
            {d.kind === "channel" && (
              <Section title={`Members (${d.members.length})`}>
                <ul className="space-y-1.5">
                  {d.members.map((m) => (
                    <li key={m.name} className="flex items-center justify-between gap-2 text-[13px]">
                      <span className="min-w-0 truncate font-semibold text-[var(--imsg-ink)]">{m.name}</span>
                      <span className="min-w-0 max-w-[55%] truncate text-right text-[var(--imsg-muted)]" title={m.role}>{m.role}</span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
            {d.kind === "person" && (
              <>
                <Section title="Assigned clients">
                  {d.clients.length ? <ul className="space-y-1 text-[13px] text-[var(--imsg-ink)]">{d.clients.map((c) => <li key={c}>{c}</li>)}</ul> : <p className="text-[13px] text-[var(--imsg-muted)]">None you share.</p>}
                </Section>
                {d.shifts.length > 0 && (
                  <Section title="Next shifts">
                    <ul className="space-y-1.5">{d.shifts.map((s, i) => <li key={i} className="text-[13px]"><span className="font-semibold text-[var(--imsg-ink)]">{s.client}</span><span className="block font-[family-name:var(--font-plex-mono)] text-[11.5px] text-[var(--imsg-muted)]">{s.label}</span></li>)}</ul>
                  </Section>
                )}
              </>
            )}
            <Section title={d.kind === "person" ? "Shared files" : "Shared documents"}>
              {d.files.length === 0 && <p className="text-[13px] text-[var(--imsg-muted)]">Nothing shared yet.</p>}
              <ul className="space-y-1.5">
                {d.files.map((f) => (
                  <li key={f.id} className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="min-w-0 truncate text-[var(--imsg-ink)]">{f.fileName}</span>
                    <button type="button" onClick={() => onView(f)} className="shrink-0 font-medium text-[var(--imsg-blue)] hover:underline">View</button>
                  </li>
                ))}
              </ul>
            </Section>
          </>
        )}
      </div>
    </div>
  );
}
