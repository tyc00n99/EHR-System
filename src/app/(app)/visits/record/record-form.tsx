"use client";

import { useActionState, useMemo, useRef, useState, useTransition } from "react";
import { Check, Circle, Loader2, Lock, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button, FormError, Input, Select, Textarea, cx } from "@/components/kit";
import { DateTimeInput } from "@/components/time-input";
import { ClientSignChooser } from "./client-sign-chooser";
import { AuditAlert, MarkedTextarea, useAuditProtection, type AuditBaseline } from "./audit-protection";
import { INTERACTION_LEVELS } from "@/lib/templates";
import { MED_STATUSES, OUTCOME_STATUSES, ampm, composeMedLog, medLogComplete, parseMedLog, routeLabel, type MedLog, type OutcomeStatus } from "@/lib/note-fields";
import { TimeInput } from "@/components/time-input";
import type { ActionState } from "@/lib/validation";
import { AssistantChat } from "@/components/assistant/assistant-chat";
import { Dictation } from "@/components/assistant/dictation";
import { acceptNote, cleanDictation, draftProgressReview, recordMedAdmin, returnNote, saveDocumentation, signVisitWithCode } from "../record-actions";

/**
 * The staff documentation form (Dec 9, 2026, the user's statute-backed mockup). Four numbered
 * sections, in the order a reviewer reads them: support plan outcomes with the plan's own method and
 * today's response, the progress narrative with the level of assistance and one support checklist,
 * the medication record, and an explicit incident attestation. A footer carries the entry time, the
 * staff signature and the client's code; a rail checks that everything required is there before the
 * record can be signed. No statute numbers appear here or on the PDF; the checks are named in plain words.
 */

export interface FormOutcome { id: string; title: string; outcome: string | null; method: string | null; status: OutcomeStatus | ""; response: string; questions: { id: string; prompt: string; response: string; note: string }[] }
export interface FormMed { id: string; name: string; dose: string; route: string; time: string; status: string; note: string }
export interface FormIncident { kind: "none" | "report" | "unknown"; what: string; action: string; legalRep: string; caseManager: string }

const SOFT = "bg-[#f8fafc]";
const MONO = "font-[family-name:var(--font-plex-mono)] [font-variant-numeric:tabular-nums]";
const LABEL = "text-[13px] font-semibold uppercase tracking-[0.08em] text-text-strong";

/** Section headings carry no statute numbers (Dec 9, 2026): plain words only, on screen and on paper. */
function SectionHead({ n, title }: { n: number; title: string }) {
  return <div className="mb-3"><span className={LABEL}>{n}. {title}</span></div>;
}

export function RecordForm({
  visitId, personId, personFirst, medDate, locked, lockedLabel, aiReady = false, completed, manual,
  supportOptions, skillsOptions, defaults, tasks, outcomes, meds, incident0, footer, evv, baselines = [], visitDay = "",
}: {
  visitId: string; personId: string; personFirst: string; medDate: string;
  locked: boolean; lockedLabel?: string | null; aiReady?: boolean; completed: boolean; manual: boolean;
  supportOptions: string[]; skillsOptions: string[];
  defaults: { interactionLevel: string; skills: string[]; activities: string[]; shiftNote: string; staffSigned: boolean };
  tasks: { code: string; label: string; completed: boolean }[];
  outcomes: FormOutcome[];
  meds: FormMed[];
  incident0: FormIncident;
  footer: { entry: string; staff: string; staffTitle: string; renderingId: string; clientSigned: string | null; clientSignMethod: string | null; clientName: string; unsignedReason: string | null; supervisor: string };
  evv: { items: { k: string; v: string; ok: boolean }[]; verified: number; postSignEdits: number };
  baselines?: AuditBaseline[]; visitDay?: string;
}) {
  const [pin, setPin] = useState("");
  const [state, submit, pending] = useActionState(async (prev: ActionState, fd: FormData) => {
    // Best-effort device location for the note history; never blocks the save.
    const fix = await new Promise<{ lat: number; lng: number } | null>((resolve) => {
      if (typeof navigator === "undefined" || !navigator.geolocation) return resolve(null);
      const t = setTimeout(() => resolve(null), 4000);
      navigator.geolocation.getCurrentPosition((p) => { clearTimeout(t); resolve({ lat: p.coords.latitude, lng: p.coords.longitude }); }, () => { clearTimeout(t); resolve(null); }, { maximumAge: 300000, timeout: 3500 });
    });
    if (fix) { fd.set("lat", String(fix.lat)); fd.set("lng", String(fix.lng)); }
    const r = await saveDocumentation(prev, fd);
    if (r.message && !r.errors && !/^Before signing|word for word|^Audit protection/.test(r.message)) {
      toast.success(r.message);
    } else if (r.message) toast.error(r.message);
    return r;
  }, {});

  const [interaction, setInteraction] = useState(defaults.interactionLevel);
  const [supports, setSupports] = useState<string[]>([...defaults.skills, ...defaults.activities]);
  const [note, setNote] = useState(defaults.shiftNote);
  const [status, setStatus] = useState<Record<string, OutcomeStatus | "">>(Object.fromEntries(outcomes.map((o) => [o.id, o.status])));
  const [response, setResponse] = useState<Record<string, string>>(Object.fromEntries(outcomes.map((o) => [o.id, o.response])));
  const [answers, setAnswers] = useState<Record<string, string>>(Object.fromEntries(outcomes.flatMap((o) => o.questions.map((q) => [q.id, q.response]))));
  const [medState, setMedState] = useState<Record<string, { status: string; note: string }>>(Object.fromEntries(meds.map((m) => [`${m.id}_${m.time}`, { status: m.status, note: m.note }])));
  const [incidentKind, setIncidentKind] = useState(incident0.kind);
  const [what, setWhat] = useState(incident0.what);
  const [action, setAction] = useState(incident0.action);
  const [drafting, startDraft] = useTransition();
  const [signing, startSign] = useTransition();
  const signWithPin = () => startSign(async () => {
    const r = await signVisitWithCode(visitId, pin);
    if (/recorded/i.test(r.message ?? "")) { toast.success(r.message!); setPin(""); } else toast.error(r.message ?? "The code did not go through.");
  });
  const [medPending, startMed] = useTransition();
  const [assistOpen, setAssistOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const e = state.errors ?? {};
  // Audit Protection: the narrative against the caregiver's recent notes, live.
  const audit = useAuditProtection(visitId, note, baselines);
  const [attestedFor, setAttestedFor] = useState<string | null>(null);
  const attested = audit.warn && attestedFor === note;
  const auditHold = audit.warn && !attested && !locked;

  const chosenSkills = supports.filter((s) => skillsOptions.includes(s));
  const chosenActivities = supports.filter((s) => !skillsOptions.includes(s));
  const addressed = outcomes.filter((o) => status[o.id] && status[o.id] !== "N/A");
  const factsFor = () => ({ interactionLevel: interaction || undefined, skills: chosenSkills, activities: chosenActivities, tasks: tasks.filter((t) => t.completed).map((t) => t.label), outcomes: addressed.map((o) => ({ title: o.title, line: `${status[o.id]}: ${response[o.id] ?? ""}` })), goalAnswers: outcomes.flatMap((o) => o.questions.filter((q) => answers[q.id]).map((q) => ({ prompt: q.prompt, response: answers[q.id], note: "" }))), text: note });
  const draft = () => startDraft(async () => {
    const f = factsFor();
    const r = await draftProgressReview(visitId, { interactionLevel: f.interactionLevel, skills: [...f.skills, ...f.activities], goalAnswers: f.goalAnswers, outcomes: f.outcomes, tasks: f.tasks, notes: note });
    if (r.text) { setNote(r.text); toast.success("Draft ready. Read it, fix anything wrong, then sign."); } else toast.error(r.message ?? "Could not draft.");
  });

  const recordMed = (m: FormMed, next: { status: string; note: string }) => startMed(async () => {
    if (!next.status) return;
    const fd = new FormData();
    fd.set("medicationId", m.id); fd.set("personId", personId); fd.set("scheduledDate", medDate); fd.set("scheduledTime", m.time); fd.set("status", next.status); fd.set("visitId", visitId);
    if (next.note.trim()) fd.set("note", next.note.trim().slice(0, 500));
    const r = await recordMedAdmin({}, fd);
    if (r.errors || (r.message && r.message !== "Recorded.")) toast.error(r.message ?? "Could not record the dose.");
  });

  // The audit readiness rail reads the form as it stands.
  const checks = useMemo(() => {
    const outcomesOk = outcomes.every((o) => status[o.id] && (status[o.id] === "N/A" || (response[o.id] ?? "").trim().length >= 10));
    const methodsOk = outcomes.every((o) => (o.method ?? "").trim());
    const marOk = meds.every((m) => { const s = medState[`${m.id}_${m.time}`]; return s?.status && (s.status === "given" || medLogComplete(parseMedLog(s.note))); });
    const incidentOk = incidentKind === "none" || (incidentKind === "report" && what.trim().length > 0 && action.trim().length > 0);
    return [
      { key: "ids", title: "Identifiers, times and entry date", ok: completed, need: true, detail: completed ? `Start and stop times with AM/PM, a separate entry date (${footer.entry}), staff title and ${footer.renderingId} locked.` : "The visit is still open. Times lock at clock-out." },
      { key: "clone", title: "Individualized response, no copy-forward", ok: outcomesOk && note.trim().length >= 40, need: true, detail: "Copy-forward is off. Each active outcome needs a status and today's own words; a response that repeats an earlier note is refused at signing." },
      { key: "method", title: "Support plan method alignment", ok: methodsOk, need: false, detail: outcomes.length ? (methodsOk ? "Outcomes and methods come straight from the current support plan addendum." : "One or more outcomes has no method in the addendum. Add it on the Programming tab.") : "No active outcomes in the support plan." },
      { key: "mar", title: "Medication record complete", ok: marOk, need: true, detail: meds.length ? "Every scheduled dose has a status and route, and any dose not administered says what happened, who was notified and when." : "No doses were scheduled for this date." },
      { key: "incident", title: "Affirmative incident check", ok: incidentOk, need: true, detail: "An explicit statement is required even when nothing happened. A reported incident records the immediate action and the 24-hour notifications." },
      { key: "assist", title: "Narrative and assistance", ok: Boolean(interaction) && note.trim().length > 0, need: true, detail: "A contemporaneous narrative in plain English and the level of assistance given." },
      { key: "super", title: "Supervisor countersignature", ok: true, need: false, detail: footer.supervisor },
    ];
  }, [outcomes, status, response, meds, medState, incidentKind, what, action, note, interaction, completed, footer.entry, footer.renderingId, footer.supervisor]);
  const ready = checks.every((c) => !c.need || c.ok);

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
      <form ref={formRef} action={submit} className="min-w-0 space-y-7">
        <input type="hidden" name="visitId" value={visitId} />
        {interaction && <input type="hidden" name="interactionLevel" value={interaction} />}
        {chosenSkills.map((s) => <input key={s} type="hidden" name="skills[]" value={s} />)}
        {chosenActivities.map((a) => <input key={a} type="hidden" name="activities[]" value={a} />)}
        <input type="hidden" name="incidentKind" value={incidentKind === "unknown" ? "" : incidentKind} />
        <FormError message={state.errors ? state.message : undefined} />
        {locked && lockedLabel && <div className="flex items-center gap-2 rounded-md bg-[#f8fafc] px-3 py-2 text-[13.5px] text-text"><Lock className="size-3.5 shrink-0" /> {lockedLabel}</div>}

        <fieldset disabled={locked} className="space-y-7">
          {/* 1. Outcomes */}
          <section>
            <SectionHead n={1} title="Support plan outcomes, methods and client response" />
            {outcomes.length === 0 && <p className={cx("rounded-lg px-4 py-3 text-[14px] text-muted-foreground", SOFT)}>No active outcomes in {personFirst}&apos;s support plan addendum.</p>}
            <div className="space-y-2.5">
              {outcomes.map((o, i) => (
                <div key={o.id} className="rounded-xl border border-line-soft px-4 py-3">
                  <input type="hidden" name={`goal_status_${o.id}`} value={status[o.id] ?? ""} />
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="min-w-0 flex-1 text-[15px] font-semibold text-text-strong">Outcome {i + 1}: {o.title}</span>
                    <div className="inline-flex overflow-hidden rounded-md border border-line text-[13.5px]" role="radiogroup" aria-label={`Status for ${o.title}`}>
                      {OUTCOME_STATUSES.map((s) => (
                        <button key={s} type="button" role="radio" aria-checked={status[o.id] === s} onClick={() => setStatus((c) => ({ ...c, [o.id]: c[o.id] === s ? "" : s }))} className={cx("border-r border-line px-3 py-1 last:border-r-0", status[o.id] === s ? "bg-text-strong font-medium text-white" : "bg-card text-muted-foreground hover:bg-hover")}>{s}</button>
                      ))}
                    </div>
                  </div>
                  <p className="mt-1.5 text-[14px] text-muted-foreground"><span className="font-semibold text-text">CSSP-A Method:</span> {o.method?.trim() || "No method recorded in the addendum."}</p>
                  <label className={cx("mt-2 flex items-start gap-2 rounded-lg px-3 py-2", SOFT)}>
                    <span className="shrink-0 pt-1 text-[14px] font-semibold text-text-strong">Today&apos;s response:</span>
                    <textarea
                      name={`goal_response_${o.id}`}
                      value={response[o.id] ?? ""}
                      onChange={(ev) => setResponse((c) => ({ ...c, [o.id]: ev.target.value }))}
                      rows={2}
                      autoComplete="off"
                      placeholder={status[o.id] === "N/A" ? "Optional: why this outcome did not apply today" : `What ${personFirst} did today toward this outcome`}
                      className="min-h-[2.5rem] flex-1 resize-y bg-transparent text-[14px] leading-6 outline-none placeholder:text-hint"
                    />
                  </label>
                  {o.questions.length > 0 && (
                    <div className="mt-2 grid gap-1.5">
                      {o.questions.map((q) => (
                        <div key={q.id} className="flex flex-wrap items-center gap-2 text-[13.5px]">
                          <input type="hidden" name={`goal_${q.id}`} value={answers[q.id] ?? ""} />
                          <span className="min-w-0 flex-1 text-muted-foreground">{q.prompt}</span>
                          {(["yes", "no", "na"] as const).map((v) => <button key={v} type="button" onClick={() => setAnswers((a) => ({ ...a, [q.id]: a[q.id] === v ? "" : v }))} className={cx("h-7 rounded-md border px-2.5 text-[13px] font-medium", answers[q.id] === v ? "border-text-strong bg-text-strong text-white" : "border-line bg-card text-text hover:bg-hover")}>{v === "na" ? "N/A" : v === "yes" ? "Yes" : "No"}</button>)}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* 2. Narrative and assistance */}
          <section className="border-t border-line-soft pt-6">
            {audit.warn && !locked ? (
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <span className={LABEL}>2. Contemporaneous progress narrative and assistance</span>
                <span className="text-[13px] font-semibold uppercase tracking-[0.08em] text-warn">Audit protection triggered</span>
              </div>
            ) : <SectionHead n={2} title="Contemporaneous progress narrative and assistance" />}
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="mr-auto text-[13.5px] text-muted-foreground">What {personFirst} did, the support given, and progress. Objective, past tense, in English.</span>
              {!locked && <Dictation onText={(t) => setNote((cur) => (cur.trim() ? `${cur.trimEnd()} ${t}` : t))} clean={aiReady ? (spoken) => cleanDictation(visitId, spoken) : undefined} />}
              {aiReady && <Button type="button" variant="secondary" onClick={draft} disabled={drafting} className="h-7 gap-1.5 text-[13px]">{drafting ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}{drafting ? "Drafting" : "Draft from what I marked"}</Button>}
            </div>
            <MarkedTextarea name="shiftNote" value={note} onChange={setNote} ranges={locked ? [] : audit.ranges} warn={audit.warn && !locked} placeholder={`${personFirst} …`} />
            {e.shiftNote && <div className="mt-1 text-[13px] text-danger">{e.shiftNote}</div>}
            {audit.warn && !locked && <AuditAlert pct={audit.pct} match={audit.match} note={note} personFirst={personFirst} visitDay={visitDay} />}
            {attested && <input type="hidden" name="similarityAttest" value="true" />}
            {aiReady && !locked && (
              <div className="mt-2 rounded-xl border border-line-soft">
                <button type="button" onClick={() => setAssistOpen((o) => !o)} aria-expanded={assistOpen} className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-[13.5px] font-medium text-text-strong">
                  <Sparkles className="size-3.5" />Assistant: improve, organize or check this note
                  <span className="ml-auto text-muted-foreground">{assistOpen ? "Hide" : "Open"}</span>
                </button>
                {assistOpen && (
                  <div className="border-t border-line-soft px-3.5 pb-3.5">
                    <AssistantChat compact context={{ visitId }} canSave={false} heading={`Help with ${personFirst}'s note`} contextLabel="this note" target={{ label: "Progress narrative", apply: setNote, facts: factsFor }}
                      suggestions={[
                        { label: "Draft from what I marked", prompt: "Draft the progress narrative for this note from what I marked. Use only those facts, and tell me what is missing." },
                        { label: "Improve the wording", prompt: "Improve the wording of my progress narrative. Keep every fact; make it clear, objective and professional." },
                        { label: "Check for missing details", prompt: "Check this note for details a reviewer would expect but that are missing, compared with what I marked. List them; do not draft yet." },
                      ]}
                    />
                  </div>
                )}
              </div>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <span className="text-[14px] font-semibold text-text-strong">Assistance:</span>
              <div className="inline-flex overflow-hidden rounded-md border border-line text-[13.5px]" role="radiogroup" aria-label="Level of assistance">
                {INTERACTION_LEVELS.map(([v, label, hint]) => (
                  <button key={v} type="button" role="radio" aria-checked={interaction === v} title={hint} onClick={() => setInteraction(v)} className={cx("border-r border-line px-3 py-1 last:border-r-0", interaction === v ? "bg-text-strong font-medium text-white" : "bg-card text-muted-foreground hover:bg-hover")}>{label}</button>
                ))}
              </div>
            </div>
            {supportOptions.length > 0 && (
              <div className="mt-3 grid gap-x-5 gap-y-1.5 sm:grid-cols-2">
                {supportOptions.map((s) => (
                  <label key={s} className="flex cursor-pointer items-start gap-2 text-[14px] text-text">
                    <input type="checkbox" checked={supports.includes(s)} onChange={() => setSupports((c) => (c.includes(s) ? c.filter((x) => x !== s) : [...c, s]))} className="mt-1 size-4 shrink-0 accent-[var(--text-strong)]" />
                    <span>{s}</span>
                  </label>
                ))}
              </div>
            )}
          </section>

          {/* 3. MAR */}
          <section className="border-t border-line-soft pt-6">
            <SectionHead n={3} title="Medication administration record (MAR)" />
            {meds.length === 0 ? <p className={cx("rounded-lg px-4 py-3 text-[14px] text-muted-foreground", SOFT)}>No doses scheduled on this date.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-[14px]">
                  <thead>
                    <tr className="text-[12.5px] uppercase tracking-[0.08em] text-muted-foreground">
                      {["Time", "Medication", "Dose", "Route", "Status", "Refusal / omission notification"].map((h) => <th key={h} className="border-b border-line-soft pb-2 pr-3 font-medium">{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {meds.map((m) => {
                      const k = `${m.id}_${m.time}`;
                      const cur = medState[k] ?? { status: "", note: "" };
                      const needsLog = cur.status && cur.status !== "given";
                      return (
                        <tr key={k} className="border-b border-line-soft align-top last:border-0">
                          <td className={cx("py-2 pr-3", MONO)}>{ampm(m.time)}</td>
                          <td className="py-2 pr-3 font-semibold text-text-strong">{m.name}</td>
                          <td className="py-2 pr-3">{m.dose}</td>
                          <td className="py-2 pr-3">{routeLabel(m.route)}</td>
                          <td className="py-2 pr-3">
                            <Select aria-label={`Status for ${m.name} at ${ampm(m.time)}`} value={cur.status} disabled={medPending} onChange={(ev) => { const next = { ...cur, status: ev.target.value }; setMedState((c) => ({ ...c, [k]: next })); if (next.status === "given" || medLogComplete(parseMedLog(next.note))) recordMed(m, next); }} className={cx("h-8 w-40 text-[14px]", cur.status === "given" ? "text-ok" : cur.status ? "text-warn" : "text-muted-foreground")}>
                              <option value="">Not recorded</option>
                              {MED_STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                            </Select>
                          </td>
                          <td className="py-2">
                            {needsLog ? (
                              <MedLogFields initial={parseMedLog(cur.note)} onChange={(l) => setMedState((c) => ({ ...c, [k]: { ...cur, note: composeMedLog(l) } }))} onCommit={(l) => { if (medLogComplete(l)) recordMed(m, { ...cur, note: composeMedLog(l) }); }} label={`${m.name} at ${ampm(m.time)}`} />
                            ) : <span className="text-muted-foreground">{cur.status === "given" ? "None required" : ""}</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 4. Incident */}
          <section className="border-t border-line-soft pt-6">
            <SectionHead n={4} title="Safety and incident attestation" />
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <label className="flex cursor-pointer items-center gap-2 text-[14.5px]"><input type="radio" name="incidentRadio" checked={incidentKind === "none"} onChange={() => setIncidentKind("none")} className="size-4 accent-[var(--text-strong)]" /><span className={incidentKind === "none" ? "font-semibold text-text-strong" : ""}>No incident occurred during this service</span></label>
              <label className="flex cursor-pointer items-center gap-2 text-[14.5px]"><input type="radio" name="incidentRadio" checked={incidentKind === "report"} onChange={() => setIncidentKind("report")} className="size-4 accent-[var(--text-strong)]" /><span className={incidentKind === "report" ? "font-semibold text-text-strong" : "text-muted-foreground"}>Report incident (24-hour case manager and legal representative log)</span></label>
              <span className="ml-auto text-[13.5px] text-muted-foreground">Audit edits: {evv.postSignEdits} post-signing</span>
            </div>
            {incidentKind === "report" && (
              <div className={cx("mt-3 grid gap-3 rounded-xl p-4 sm:grid-cols-2", SOFT)}>
                <label className="grid gap-1 text-[13.5px] font-medium sm:col-span-2">What happened<Textarea name="incidentWhat" value={what} onChange={(ev) => setWhat(ev.target.value)} className="min-h-16 font-normal" /></label>
                <label className="grid gap-1 text-[13.5px] font-medium sm:col-span-2">Immediate action taken<Textarea name="incidentAction" value={action} onChange={(ev) => setAction(ev.target.value)} className="min-h-14 font-normal" /></label>
                <div className="grid gap-1 text-[13.5px] font-medium">Legal representative notified<DateTimeInput name="incidentLegalRep" />{incident0.legalRep && <span className="text-[12.5px] font-normal text-muted-foreground">On file: {incident0.legalRep}</span>}</div>
                <div className="grid gap-1 text-[13.5px] font-medium">Case manager notified<DateTimeInput name="incidentCaseManager" />{incident0.caseManager && <span className="text-[12.5px] font-normal text-muted-foreground">On file: {incident0.caseManager}</span>}</div>
              </div>
            )}
          </section>

          {/* Footer: entry time, staff signature, client code, sign. */}
          <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-line bg-white pb-3 pt-4 text-[14px]">
            {auditHold && (
              <div className="flex w-full flex-wrap items-center gap-3">
                <span className="mr-auto text-[14px] text-muted-foreground">Edit the narrative or confirm unique visit details to unlock signature collection.</span>
                <Button type="button" variant="outline" onClick={() => setAttestedFor(note)}>Confirm reflects today&apos;s visit</Button>
              </div>
            )}
            {attested && <span className="w-full text-[13.5px] text-muted-foreground">You confirmed this narrative reflects today&apos;s visit. The confirmation is saved with your signature.</span>}
            <span className="text-muted-foreground">Entry timestamp: <span className={cx("font-semibold text-text-strong", MONO)}>{footer.entry}</span></span>
            <span className="text-muted-foreground">Staff signature: <span className="font-semibold text-text-strong">{footer.staff}, {footer.staffTitle}</span> <span className={MONO}>{footer.renderingId}</span></span>
            <span className="ml-auto flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">Client verification: {footer.clientSigned
                ? <span className="font-semibold text-ok">{footer.clientSignMethod === "passkey_biometric" ? "Face ID" : "PIN"}, {footer.clientSigned}</span>
                : completed
                  ? <a href="#client-verification" className="font-semibold text-text-strong underline-offset-2 hover:underline">Face ID QR or 6-digit PIN</a>
                  : <span className="font-semibold text-text-strong">at clock-out</span>}</span>
              {locked ? <span className="flex items-center gap-1.5 font-semibold text-text-strong"><Lock className="size-3.5" />{defaults.staffSigned ? "Signed and locked" : "Read only"}</span> : <>
              <Button type="submit" variant="outline" disabled={pending}>{pending ? "Saving" : "Save draft"}</Button>
              <Button type="submit" name="staffSign" value="true" disabled={pending || !ready || auditHold} title={auditHold ? "Edit the narrative or confirm it reflects today's visit" : ready ? undefined : "Complete the items on the readiness checklist first"} className="h-9 gap-1.5 bg-text-strong px-4 text-white hover:bg-text-strong/90"><Check className="size-4" />{defaults.staffSigned ? "Re-sign & lock record" : "Sign & lock record"}</Button>
              </>}
            </span>
          </div>
        </fieldset>
        {/* Outside the fieldset: the client still co-signs after the caregiver has signed and locked. */}
          {completed && !footer.clientSigned && (
            <div id="client-verification" className={cx("scroll-mt-4 rounded-xl px-4 py-3", SOFT)}>
              <div className="text-[14px] font-semibold text-text-strong">Client verification</div>
              <p className="text-[13.5px] text-muted-foreground">{footer.unsignedReason ? `Not signed at clock-out: ${footer.unsignedReason}.` : "Not signed yet."}</p>
              <ClientSignChooser visitId={visitId} clientName={footer.clientName} pin={
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-[13.5px] text-muted-foreground">Hand the phone to {footer.clientName}:</span>
                  <PinPair value={pin} onChange={setPin} />
                  <Button type="button" variant="outline" className="h-9" disabled={signing || pin.length !== 6} onClick={signWithPin}>Sign</Button>
                </span>
              } />
            </div>
          )}
          {manual && <p className="text-[13.5px] text-muted-foreground">This visit was entered manually, so a supervisor countersignature is required before it is billed.</p>}
      </form>

      {/* Audit readiness rail. */}
      <aside className={cx("h-fit rounded-xl p-5 xl:sticky xl:top-4", "bg-[#f7f6f2]")}>
        <div className="mb-3 text-[13px] font-semibold uppercase tracking-[0.1em] text-text-strong">Audit readiness</div>
        <ul className="divide-y divide-line-soft">
          {checks.map((c) => (
            <li key={c.key} className="py-3 first:pt-0">
              <div className="flex flex-wrap items-baseline gap-x-2">
                {c.ok ? <Check className="size-4 shrink-0 translate-y-0.5 text-ok" aria-label="Done" /> : <Circle className={cx("size-3.5 shrink-0 translate-y-0.5", c.need ? "text-warn" : "text-muted-foreground")} aria-label="Not yet" />}
                <span className="text-[14.5px] font-semibold text-text-strong">{c.title}</span>
              </div>
              <p className="mt-1 pl-6 text-[13.5px] leading-5 text-muted-foreground">{c.detail}</p>
            </li>
          ))}
        </ul>
        <div className="mt-4 rounded-lg border border-line-soft bg-card p-3.5">
          <div className="mb-2 text-[12.5px] font-semibold uppercase tracking-[0.08em] text-text-strong">EVV ({evv.verified} / 6 verified)</div>
          <ol className="grid grid-cols-2 gap-x-3 gap-y-1 text-[13px]">
            {evv.items.map((it, i) => (
              <li key={it.k} className={it.ok ? "text-text" : "text-warn"}>{i + 1}. {it.k}: <span className="font-semibold">{it.v}</span></li>
            ))}
          </ol>
        </div>
        <a href={`/visits/${visitId}/note.pdf`} target="_blank" rel="noreferrer" className="mt-4 flex h-10 items-center justify-center rounded-lg border border-line bg-card text-[14px] font-medium hover:bg-hover">Preview printable Medicaid PDF →</a>
      </aside>
    </div>
  );
}

/** The client's 6-digit code as two masked groups of three, so a bystander cannot read it off the screen. */
function PinPair({ value, onChange }: { value: string; onChange(v: string): void }) {
  const second = useRef<HTMLInputElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const a = value.slice(0, 3);
  const b = value.slice(3, 6);
  const box = cx("h-9 w-[4.5rem] text-center tracking-[0.35em] [-webkit-text-security:disc]", MONO);
  return (
    <span className="inline-flex items-center gap-1.5" role="group" aria-label="Client six-digit code">
      <Input ref={first} value={a} inputMode="numeric" autoComplete="off" aria-label="Code, first three digits" placeholder="•••" className={box}
        onChange={(ev) => { const d = ev.target.value.replace(/\D/g, "").slice(0, 6); onChange((d + b).slice(0, 6)); if (d.length >= 3) second.current?.focus(); }} />
      <span aria-hidden className="text-muted-foreground">+</span>
      <Input ref={second} value={b} inputMode="numeric" autoComplete="off" aria-label="Code, last three digits" placeholder="•••" className={box}
        onChange={(ev) => onChange((a + ev.target.value.replace(/\D/g, "")).slice(0, 6))}
        onKeyDown={(ev) => { if (ev.key === "Backspace" && !b) first.current?.focus(); }} />
    </span>
  );
}

const to24 = (t: string) => { const m = t.match(/^(\d{1,2}):(\d{2}) ([AP]M)$/); if (!m) return ""; const h = (Number(m[1]) % 12) + (m[3] === "PM" ? 12 : 0); return `${String(h).padStart(2, "0")}:${m[2]}`; };

/** Refusal / omission notification log for one dose: what happened, who was told, and when. */
function MedLogFields({ initial, onChange, onCommit, label }: { initial: MedLog; onChange(l: MedLog): void; onCommit(l: MedLog): void; label: string }) {
  // Kept here while it is typed: the stored note only holds "who" and "when" once both are given.
  const [value, setValue] = useState(initial);
  const set = (patch: Partial<MedLog>, commit = false) => { const next = { ...value, ...patch }; setValue(next); onChange(next); if (commit) onCommit(next); };
  const missing = !medLogComplete(value);
  return (
    <div className="grid min-w-[300px] gap-1.5">
      <Input aria-label={`What happened, ${label}`} value={value.what} onChange={(ev) => set({ what: ev.target.value })} onBlur={() => onCommit(value)} placeholder="Required: what happened" className={cx("h-8 text-[13.5px]", !value.what.trim() && "border-warn")} />
      <div className="flex gap-1.5">
        <Input aria-label={`Who was notified, ${label}`} value={value.who} onChange={(ev) => set({ who: ev.target.value })} onBlur={() => onCommit(value)} placeholder="Who was notified" className={cx("h-8 flex-1 text-[13.5px]", !value.who.trim() && "border-warn")} />
        <TimeInput aria-label={`When they were notified, ${label}`} value={to24(value.when)} onChange={(ev) => set({ when: ev.target.value ? ampm(ev.target.value) : "" }, true)} placeholder="When" className="w-32" />
      </div>
      {missing && <span className="text-[12.5px] text-warn">Say what happened, who was notified and when.</span>}
    </div>
  );
}

/** The supervisor's side: return a note with a reason, or accept one that was returned. */
export function ReviewLine({ visitId, approvedAt, returnedAt, returnedBy, returnReason, canApprove, hasNote }: { visitId: string; approvedAt: string | null; returnedAt: string | null; returnedBy: string | null; returnReason: string | null; canApprove: boolean; hasNote: boolean }) {
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<ActionState>) => start(async () => { const r = await fn(); if (r.errors || (r.message && /not|cannot|only|already|Say what/i.test(r.message))) toast.error(r.message ?? "Failed"); else toast.success(r.message ?? "Done"); });
  return (
    <section className={cx("flex flex-wrap items-center gap-2 rounded-xl px-4 py-3 text-[14px]", SOFT)}>
      <span className="font-semibold text-text-strong">Review</span>
      {returnedAt ? <span className="text-warn">Returned {returnedAt}{returnedBy ? ` by ${returnedBy}` : ""}{returnReason ? `: ${returnReason}` : ""}</span>
        : approvedAt ? <span className="text-muted-foreground">Accepted on submission</span>
        : <span className="text-muted-foreground">Accepted once the caregiver signs.</span>}
      {canApprove && hasNote && (returnedAt ? (
        <Button className="ml-auto h-8 text-[13px]" disabled={pending} onClick={() => run(() => acceptNote(visitId))}>Accept</Button>
      ) : approvedAt ? (
        <span className="ml-auto flex items-center gap-1.5">
          <Input value={reason} onChange={(ev) => setReason(ev.target.value)} placeholder="What needs fixing?" className="h-8 w-56 text-[13px]" />
          <Button variant="outline" className="h-8 text-[13px]" disabled={pending || reason.trim().length < 3} onClick={() => run(async () => { const r = await returnNote(visitId, reason); if (!r.errors) setReason(""); return r; })}>Return</Button>
        </span>
      ) : null)}
    </section>
  );
}
