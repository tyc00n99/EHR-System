"use client";

import "./statutory-margin.css";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Phone, Plus } from "lucide-react";
import { toast } from "sonner";
import { CATEGORY_LABEL, countdown, MAARC_PHONE, NOTICE_METHODS, openCount, type IncidentCategory } from "@/lib/incidents";
import { addIncidentFollowUpNoteAction, logIncidentNoticeAction, reopenIncidentNoticeAction } from "../incident-actions";

export interface MarginNotice {
  id: string;
  title: string;
  channelHint: string;
  dueAt: string | null;
  loggedAt: string | null;
  loggedBy: string | null;
  method: string | null;
  referenceCode: string | null;
}

export interface MarginIncident {
  id: string;
  code: string;
  category: string;
  occurredAt: string;
  notices: MarginNotice[];
  followUps: { id: string; body: string; at: string; by: string }[];
}

const stamp = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });
const fmt = (iso: string) => `${stamp.format(new Date(iso))} CT`;

/** Ticks once a second, starting from the server's clock so the first paint matches. */
function useNow(start: number) {
  const [now, setNow] = useState(start);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

const INPUT = "own-focus h-10 w-full rounded-[10px] border border-line bg-white px-3 text-base text-text outline-none focus:border-clay sm:h-9 sm:text-[0.8125rem]";

/** The right margin beside a service record with a reported incident. Office staff log notices here. */
export function StatutoryMargin({ incident, now: serverNow, reporter, canLog }: { incident: MarginIncident; now: number; reporter: string; canLog: boolean }) {
  const router = useRouter();
  const now = useNow(serverNow);
  const [notices, setNotices] = useState(incident.notices);
  const [openForm, setOpenForm] = useState<string | null>(null);
  const [instant, setInstant] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [, start] = useTransition();
  const open = openCount(notices);

  function toggle(id: string, viaKeyboard = false) {
    setInstant(viaKeyboard);
    setOpenForm((cur) => (cur === id ? null : id));
  }

  function confirm(n: MarginNotice, method: string, referenceCode: string) {
    const before = notices;
    setPending(n.id);
    setNotices((list) => list.map((x) => (x.id === n.id ? { ...x, loggedAt: new Date().toISOString(), loggedBy: reporter, method, referenceCode: referenceCode || null } : x)));
    setOpenForm(null);
    start(async () => {
      const res = await logIncidentNoticeAction({ noticeId: n.id, referenceCode, method });
      setPending(null);
      if (!res.ok) { setNotices(before); toast.error(res.error); return; }
      router.refresh();
      toast.success(`${n.title.split(",")[0]} logged`, {
        action: {
          label: "Undo",
          onClick: () => {
            setNotices(before);
            void reopenIncidentNoticeAction({ noticeId: n.id }).then((u) => { if (!u.ok) toast.error(u.error); router.refresh(); });
          },
        },
      });
    });
  }

  return (
    <aside aria-label="Statutory requirements" className="sm-rail border-line-soft p-5 lg:border-l">
      <div className="sm-eyebrow">Statutory requirements</div>
      <div className="sm-heading mt-1.5">Required notices, <span className="sm-num">{incident.code}</span></div>
      <div className="sm-muted mt-1 flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground"><Phone className="size-3.5" aria-hidden /> MAARC Hotline, <a href={`tel:${MAARC_PHONE.replace(/-/g, "")}`} className="sm-num text-text underline-offset-2 hover:underline">{MAARC_PHONE}</a></div>
      <div className="sm-muted mt-0.5 text-[0.8125rem] text-muted-foreground">{CATEGORY_LABEL[incident.category as IncidentCategory] ?? "Incident"}, {fmt(incident.occurredAt)}</div>

      <ol className="mt-4 grid gap-2.5">
        {notices.map((n) => {
          const cd = n.dueAt ? countdown(new Date(n.dueAt), now) : null;
          const formOpen = openForm === n.id;
          return (
            <li key={n.id} className="sm-notice rounded-xl border border-line-soft bg-white p-3.5" data-pending={pending === n.id}>
              <div className="flex items-start gap-2.5">
                <span aria-hidden className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full ${n.loggedAt ? "bg-ok text-white" : "border border-line"}`}>{n.loggedAt && <Check className="size-3" />}</span>
                <div className="min-w-0 flex-1">
                  <div className="text-[0.875rem] font-medium text-text-strong">{n.title}</div>
                  {n.loggedAt ? (
                    <div className="sm-muted mt-0.5 text-[0.8125rem] text-muted-foreground">
                      Logged {fmt(n.loggedAt)}{n.method ? `, ${n.method}` : ""}{n.loggedBy ? `, ${n.loggedBy}` : ""}
                      {n.referenceCode && <div>Reference <span className="sm-num text-text">{n.referenceCode}</span></div>}
                    </div>
                  ) : (
                    <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-[0.8125rem]">
                      {cd && <span className={`sm-num font-medium ${cd.overdue ? "text-danger" : cd.urgent ? "text-clay-text" : "text-text"}`} aria-live="off">{cd.text}</span>}
                      <span className="sm-muted text-muted-foreground">{n.channelHint}</span>
                    </div>
                  )}
                </div>
              </div>

              {!n.loggedAt && canLog && (
                <>
                  <button
                    type="button"
                    onClick={(e) => toggle(n.id, e.detail === 0)}
                    aria-expanded={formOpen}
                    aria-controls={`notice-${n.id}`}
                    className="sm-press mt-2.5 h-8 rounded-lg border border-line bg-white px-3 text-[0.8125rem] font-medium text-text hover:bg-hover"
                  >
                    {formOpen ? "Cancel" : "Mark reported"}
                  </button>
                  <div id={`notice-${n.id}`} className="sm-expand" data-open={formOpen} data-instant={instant} inert={!formOpen}>
                    <div>
                      <LogForm reporter={reporter} onCancel={() => toggle(n.id, true)} onConfirm={(m, ref) => confirm(n, m, ref)} />
                    </div>
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ol>

      {open === 0 && canLog && <FollowUp incidentId={incident.id} />}
      {incident.followUps.length > 0 && (
        <div className="mt-4 grid gap-2">
          <div className="sm-eyebrow">Follow-up</div>
          {incident.followUps.map((f) => (
            <div key={f.id} className="text-[0.8125rem]">
              <div className="whitespace-pre-line text-text">{f.body}</div>
              <div className="sm-muted text-muted-foreground">{f.by}, {fmt(f.at)}</div>
            </div>
          ))}
        </div>
      )}

      <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-line-soft pt-4 text-[0.8125rem]">
        <div><dt className="sm-muted text-muted-foreground">Packet reference</dt><dd className="sm-num mt-0.5 font-medium text-text-strong">{incident.code}</dd></div>
        <div><dt className="sm-muted text-muted-foreground">Filing status</dt><dd className={`mt-0.5 font-medium ${open ? "text-clay-text" : "text-ok"}`}>{open ? `${open} notice${open === 1 ? "" : "s"} pending` : "Ready for export"}</dd></div>
      </dl>
    </aside>
  );
}

function LogForm({ reporter, onConfirm, onCancel }: { reporter: string; onConfirm: (method: string, ref: string) => void; onCancel: () => void }) {
  const [method, setMethod] = useState<string>(NOTICE_METHODS[0]);
  const [ref, setRef] = useState("");
  return (
    <form
      className="mt-3 grid gap-2.5"
      onSubmit={(e) => { e.preventDefault(); onConfirm(method, ref.trim()); setRef(""); }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}
    >
      <label className="grid gap-1 text-[0.8125rem] font-medium text-text">
        Reference #
        <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Optional" maxLength={80} className={`${INPUT} sm-num font-normal`} autoComplete="off" />
      </label>
      <fieldset className="grid gap-1">
        <legend className="text-[0.8125rem] font-medium text-text">How it was made</legend>
        <div className="mt-1 flex flex-wrap gap-1.5" role="radiogroup">
          {NOTICE_METHODS.map((m) => (
            <button key={m} type="button" role="radio" aria-checked={method === m} onClick={() => setMethod(m)}
              className={`sm-press h-8 rounded-full px-3 text-[0.8125rem] ${method === m ? "bg-primary text-primary-foreground" : "border border-line bg-white text-text hover:bg-hover"}`}>
              {m}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="sm-muted text-[0.8125rem] text-muted-foreground">Reporter: {reporter}</div>
      <button type="submit" className="sm-press h-9 rounded-lg bg-primary px-3 text-[0.8125rem] font-medium text-primary-foreground hover:bg-primary-hover">Confirm log</button>
    </form>
  );
}

function FollowUp({ incidentId }: { incidentId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [busy, start] = useTransition();
  return (
    <div className="mt-4">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="sm-press inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[0.8125rem] font-medium text-text hover:bg-hover">
        <Plus className="size-3.5" aria-hidden /> Add follow-up
      </button>
      <div className="sm-expand" data-open={open} inert={!open}>
        <div>
          <form className="mt-2 grid gap-2" onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const res = await addIncidentFollowUpNoteAction({ incidentId, body });
              if (!res.ok) { toast.error(res.error); return; }
              setBody(""); setOpen(false); toast.success("Follow-up added"); router.refresh();
            });
          }}>
            <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} placeholder="What happened after the reports" className="own-focus w-full rounded-[10px] border border-line bg-white px-3 py-2 text-base leading-normal text-text outline-none focus:border-clay sm:text-[0.8125rem]" />
            <button type="submit" disabled={busy || body.trim().length < 3} className="sm-press h-9 justify-self-start rounded-lg bg-primary px-3 text-[0.8125rem] font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50">Save follow-up</button>
          </form>
        </div>
      </div>
    </div>
  );
}
