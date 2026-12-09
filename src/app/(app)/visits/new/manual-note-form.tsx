"use client";

import { useActionState, useMemo, useState, useTransition } from "react";
import { Button, Card, Field, FormError, Input, LinkButton, Select, Textarea, cx } from "@/components/kit";
import { MED_STATUSES, MED_STATUS_LABEL, OUTCOME_STATUSES, routeLabel, type OutcomeStatus } from "@/lib/note-fields";
import { DateInput } from "@/components/date-input";
import { DateTimeInput, TimeInput } from "@/components/time-input";
import { INTERACTION_LEVELS } from "@/lib/templates";
import { PLACES_OF_SERVICE, type ActionState } from "@/lib/validation";
import { computeUnits } from "@/lib/units";
import { MANUAL_REASONS, shiftMinutes, type ManualContext } from "@/lib/manual-note";
import { LiveNote, type LiveNoteData } from "./live-note";
import { createManualNote, manualNoteContext } from "../actions";

interface AgreementOption { id: string; personId: string; personName: string; waiver: string; label: string; service: string; code: string; ratio: string; delivery: string; sa: string }
interface StaffOption { id: string; name: string; display: string; renderingId: string }

const SEG = (on: boolean) => cx("px-3 py-1.5 text-[13.5px] font-medium", on ? "bg-text-strong text-white" : "bg-card text-text hover:bg-hover");
const CITE = "font-[family-name:var(--font-plex-mono)] text-[12.5px] font-normal text-muted-foreground";

/**
 * "Enter a note manually" (Sept 29, 2026). The user picked layout "2" for the form, then asked for "3"'s live
 * note beside it: the form runs down the left in the printed note's order, and the right side is the note
 * as it will print, redrawn on every keystroke with the section being edited lit. Last on the form comes
 * what happened — why electronic visit verification did not capture the visit. Only an administrator or
 * supervisor who did not work the visit can use it, and nobody signs for anyone: the caregiver and the
 * client each sign later themselves.
 */
export function ManualNoteForm({ agreements, staff, initial, today, org }: { agreements: AgreementOption[]; staff: StaffOption[]; initial: ManualContext | null; today: string; org: { name: string; npi: string | null; license: string | null } }) {
  const [state, submit, pending] = useActionState(createManualNote, {} as ActionState);
  const e = state.errors ?? {};
  const people = useMemo(() => Array.from(new Map(agreements.map((a) => [a.personId, a.personName])).entries()), [agreements]);
  const [personId, setPersonId] = useState(people[0]?.[0] ?? "");
  const options = agreements.filter((a) => a.personId === personId);
  const [agreementId, setAgreementId] = useState(options[0]?.id ?? "");
  const [staffId, setStaffId] = useState("");
  const [date, setDate] = useState(today);
  const [inTime, setIn] = useState(""), [outTime, setOut] = useState("");
  const [ctx, setCtx] = useState<ManualContext | null>(initial);
  const [loading, startLoad] = useTransition();
  const [pos, setPos] = useState(initial?.locations[0]?.posCode ?? "12");
  // A new client brings their own addresses, outcomes and medications; the address choices follow.
  const load = (agreement: string, day: string) => startLoad(async () => {
    const r = await manualNoteContext(agreement, day);
    const next = "error" in r ? null : r;
    setCtx(next);
    setInLocation(next?.locations[0]?.id ?? "typed");
    setOutLocation(next?.locations[0]?.id ?? "typed");
    if (next?.locations[0]) setPos(next.locations[0].posCode);
  });

  const [narrative, setNarrative] = useState("");
  const [supports, setSupports] = useState<string[]>([]);
  const [level, setLevel] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<Record<string, OutcomeStatus>>({});
  const [response, setResponse] = useState<Record<string, string>>({});
  const [meds, setMeds] = useState<Record<string, string>>({});
  const [medLog, setMedLog] = useState<Record<string, string>>({});
  const [incidentKind, setIncidentKind] = useState<"" | "none" | "report">("");
  const [incidentWhat, setIncidentWhat] = useState("");
  const [incidentAction, setIncidentAction] = useState("");
  const [inLocation, setInLocation] = useState(initial?.locations[0]?.id ?? "typed");
  const [outSame, setOutSame] = useState(true);
  const [outLocation, setOutLocation] = useState(initial?.locations[0]?.id ?? "typed");
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [focus, setFocus] = useState<string | null>(null);
  const toggle = (list: string[], set: (v: string[]) => void, v: string) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const resetDoc = () => { setSupports([]); setAnswers({}); setStatus({}); setResponse({}); setMeds({}); setMedLog({}); };
  const skillSet = new Set(ctx?.skills ?? []);
  const supportOptions = [...new Set([...(ctx?.skills ?? []), ...(ctx?.activities ?? [])])];

  const minutes = /^\d{2}:\d{2}$/.test(inTime) && /^\d{2}:\d{2}$/.test(outTime) && inTime !== outTime ? shiftMinutes(inTime, outTime) : 0;
  const units = minutes ? computeUnits(new Date(0), new Date(minutes * 60_000), ctx?.unitMinutes ?? 15) : 0;
  const overnight = minutes > 0 && outTime <= inTime;
  const hoursShort = minutes ? `${(minutes / 60).toFixed(2)} hours, ${units} unit${units === 1 ? "" : "s"} (15 min)` : "";
  const locations = ctx?.locations ?? [];
  const agreement = agreements.find((a) => a.id === agreementId);
  const caregiver = staff.find((s) => s.id === staffId);

  // The live note reads the form's state; nothing here is saved until Save note.
  const place0 = locations.find((l) => l.id === inLocation);
  const live: LiveNoteData = {
    org: org.name, npi: org.npi, license: org.license,
    client: ctx?.personName ?? "", pmi: ctx?.pmi ?? "", dob: ctx?.dob ?? null, waiver: agreement?.waiver ?? "",
    agreement: agreement?.sa ?? "",
    location: `${PLACES_OF_SERVICE.find((p) => p.code === pos)?.label ?? "On site"}, POS ${pos}${place0 ? `, ${place0.address}` : ""}`,
    service: agreement?.service ?? "", code: agreement?.code ?? "", ratio: agreement?.ratio ?? "", delivery: agreement?.delivery ?? "",
    date, inTime, outTime, hours: hoursShort,
    caregiver: caregiver?.display ?? "", renderingId: caregiver?.renderingId ?? "",
    outcomes: (ctx?.goals ?? []).filter((g) => status[g.id] || g.questions.some((q) => answers[q.id])).map((g) => ({ goal: g.title, method: g.method ?? "", text: response[g.id] ?? "", status: status[g.id] ?? "Addressed" })),
    narrative, level: INTERACTION_LEVELS.find(([v]) => v === level)?.[1] ?? "", supports,
    meds: (ctx?.meds ?? []).map((m) => { const k = `${m.id}_${m.time}`; return { time: m.time, name: m.name, dose: m.dose, route: routeLabel(m.route), status: meds[k] ? MED_STATUS_LABEL[meds[k]] : "", log: meds[k] && meds[k] !== "given" ? medLog[k] ?? "" : "" }; }),
    incident: { kind: incidentKind, what: incidentWhat, action: incidentAction, legalRep: "", caseManager: "" },
    reason: [MANUAL_REASONS.find(([k]) => k === reason)?.[1], details].filter(Boolean).join(", "),
    focus,
  };
  // Whatever part of the form has the pointer or focus lights the same part of the note.
  const zone = (key: string) => ({ onFocusCapture: () => setFocus(key), onPointerDownCapture: () => setFocus(key) });

  const place = (which: "in" | "out", value: string, set: (v: string) => void) => (
    <div className="grid gap-2">
      <Select name={`${which}Location`} value={value} onChange={(ev) => { set(ev.target.value); const l = locations.find((x) => x.id === ev.target.value); if (l && which === "in") setPos(l.posCode); }}>
        {locations.map((l) => <option key={l.id} value={l.id}>{l.label}: {l.address}</option>)}
        <option value="typed">Type an address…</option>
      </Select>
      {value === "typed" && <Input name={`${which}Address`} placeholder="Street, city, state and ZIP" autoComplete="off" />}
    </div>
  );

  return (
    <form action={submit} className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      {supports.filter((x) => skillSet.has(x)).map((x) => <input key={x} type="hidden" name="skills[]" value={x} />)}
      {supports.filter((x) => !skillSet.has(x)).map((x) => <input key={x} type="hidden" name="activities[]" value={x} />)}
      {Object.entries(answers).map(([k, v]) => <input key={k} type="hidden" name={`goal_${k}`} value={v} />)}
      {Object.entries(status).map(([k, v]) => <input key={k} type="hidden" name={`goal_status_${k}`} value={v} />)}
      {Object.entries(meds).map(([k, v]) => <input key={k} type="hidden" name={`med_${k}`} value={v} />)}
      <input type="hidden" name="interactionLevel" value={level} />
      <input type="hidden" name="incidentKind" value={incidentKind} />

      <div className={cx("grid gap-5", loading && "opacity-60")}>
        <FormError message={state.message} />
        <div {...zone("visit")}>
          <Card padded title="The visit">
            <div className="grid grid-cols-2 gap-x-4 gap-y-4">
              <Field label="Client" error={e.personId}>
                <Select name="personId" value={personId} onChange={(ev) => { const p = ev.target.value; setPersonId(p); const a = agreements.find((x) => x.personId === p)?.id ?? ""; setAgreementId(a); resetDoc(); if (a) load(a, date); }}>
                  {people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </Select>
              </Field>
              <Field label="Caregiver" error={e.staffId} hint="Who worked the visit. Not you.">
                <Select name="staffId" value={staffId} onChange={(ev) => setStaffId(ev.target.value)}><option value="">Choose…</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
              </Field>
              <Field label="Service" error={e.serviceAgreementId} className="col-span-2">
                <Select name="serviceAgreementId" value={agreementId} onChange={(ev) => { setAgreementId(ev.target.value); load(ev.target.value, date); }}>{options.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</Select>
              </Field>
              <Field label="Date" error={e.date}><DateInput name="date" value={date} onChange={(ev) => { setDate(ev.target.value); if (agreementId && ev.target.value) load(agreementId, ev.target.value); }} required /></Field>
              <Field label="Clock in and out" error={e.inTime || e.outTime} hint={minutes ? `${hoursShort}${overnight ? ", ends the next day" : ""}` : "Hours and units work out from the times"}>
                <div className="flex gap-2"><TimeInput name="inTime" value={inTime} onChange={(ev) => setIn(ev.target.value)} required aria-label="Clock in" /><TimeInput name="outTime" value={outTime} onChange={(ev) => setOut(ev.target.value)} required aria-label="Clock out" /></div>
              </Field>
              <Field label="Setting" error={e.placeOfService} className="col-span-2">
                <Select name="placeOfService" value={pos} onChange={(ev) => setPos(ev.target.value)}>{PLACES_OF_SERVICE.map((p) => <option key={p.code} value={p.code}>{p.label}, POS {p.code}</option>)}</Select>
              </Field>
              <Field label="Clock-in location" error={e.inLocation} className="col-span-2" hint="The address on file, or type the one the visit happened at.">{place("in", inLocation, setInLocation)}</Field>
              <Field label="Clock-out location" error={e.outLocation} className="col-span-2">
                <label className="flex h-9 items-center gap-2 text-[14px]"><input type="checkbox" name="outSame" checked={outSame} onChange={(ev) => setOutSame(ev.target.checked)} className="size-4 accent-[var(--primary)]" />Same as clock-in</label>
                {!outSame && place("out", outLocation, setOutLocation)}
              </Field>
            </div>
          </Card>
        </div>

        <div {...zone("outcomes")}>
          <Card padded title="1. Support plan outcomes, methods and client response" titleAfter={<span className={cx(CITE, "ml-auto")}>§ 245D.071 Subd. 4</span>} description="Copy-forward is off. Mark the outcomes worked on and write today's own response.">
            {!ctx || ctx.goals.length === 0 ? <p className="text-[14px] text-muted-foreground">No active outcomes for this client.</p> : (
              <div className="grid gap-3">
                {ctx.goals.map((goal, i) => (
                  <div key={goal.id} className="rounded-xl border border-line-soft px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 flex-1 text-[14.5px] font-semibold text-text-strong">Outcome {i + 1}: {goal.title}</span>
                      <div className="inline-flex overflow-hidden rounded-md border border-line" role="radiogroup" aria-label={`Status for ${goal.title}`}>
                        {OUTCOME_STATUSES.map((st) => <button key={st} type="button" role="radio" aria-checked={status[goal.id] === st} onClick={() => setStatus((c) => { const n = { ...c }; if (n[goal.id] === st) delete n[goal.id]; else n[goal.id] = st; return n; })} className={cx(SEG(status[goal.id] === st), "border-r border-line py-1 text-[13px] last:border-r-0")}>{st}</button>)}
                      </div>
                    </div>
                    <p className="mt-1.5 text-[13.5px] text-muted-foreground"><span className="font-semibold text-text">CSSP-A Method:</span> {goal.method?.trim() || "No method recorded in the addendum."}</p>
                    {status[goal.id] && (
                      <>
                        <Textarea name={`goal_response_${goal.id}`} value={response[goal.id] ?? ""} onChange={(ev) => setResponse((c) => ({ ...c, [goal.id]: ev.target.value }))} className="mt-2 min-h-16 bg-[#f8fafc]" placeholder={status[goal.id] === "N/A" ? "Optional: why it did not apply today" : `What ${ctx.first} did today toward this outcome`} />
                        {e[`goal_response_${goal.id}`] && <p className="mt-1 text-[13px] text-danger">{e[`goal_response_${goal.id}`]}</p>}
                      </>
                    )}
                    {goal.questions.map((q) => (
                      <div key={q.id} className="mt-2 flex items-center gap-2 text-[13.5px]">
                        <span className="min-w-0 flex-1 text-muted-foreground">{q.prompt}</span>
                        {(["yes", "no"] as const).map((r) => <button key={r} type="button" onClick={() => setAnswers((a) => { const n = { ...a }; if (n[q.id] === r) delete n[q.id]; else n[q.id] = r; return n; })} className={cx("h-7 rounded-md border px-2.5 text-[13px] font-medium", answers[q.id] === r ? "border-text-strong bg-text-strong text-white" : "border-line text-text hover:bg-hover")}>{r === "yes" ? "Yes" : "No"}</button>)}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <div {...zone("narrative")}>
          <Card padded title="2. Contemporaneous progress narrative and assistance" titleAfter={<span className={cx(CITE, "ml-auto")}>MN Rules 9505.2175</span>}>
            <Textarea name="shiftNote" value={narrative} onChange={(ev) => setNarrative(ev.target.value)} className="min-h-32" placeholder={`What ${ctx?.first ?? "the client"} did, the support given, and progress. Objective, past tense.`} required />
            {e.shiftNote && <p className="mt-1 text-[13px] text-danger">{e.shiftNote}</p>}
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <span className="text-[14px] font-semibold text-text-strong">Assistance:</span>
              <div className="inline-flex overflow-hidden rounded-lg border border-line">{INTERACTION_LEVELS.map(([v, label, hint]) => <button key={v} type="button" title={hint} onClick={() => setLevel(level === v ? "" : v)} className={cx(SEG(level === v), "border-r border-line last:border-r-0")}>{label}</button>)}</div>
            </div>
            {supportOptions.length > 0 && (
              <div className="mt-3 grid gap-x-5 gap-y-1.5 sm:grid-cols-2">
                {supportOptions.map((x) => (
                  <label key={x} className="flex cursor-pointer items-start gap-2 text-[14px]"><input type="checkbox" checked={supports.includes(x)} onChange={() => toggle(supports, setSupports, x)} className="mt-1 size-4 shrink-0 accent-[var(--text-strong)]" /><span>{x}</span></label>
                ))}
              </div>
            )}
          </Card>
        </div>

        <div {...zone("meds")}>
          <Card padded title="3. Medication administration record" titleAfter={<span className={cx(CITE, "ml-auto")}>§ 245D.05 Subd. 2</span>}>
            {!ctx || ctx.meds.length === 0 ? <p className="text-[14px] text-muted-foreground">No medications scheduled that day.</p> : (
              <div className="grid gap-3">
                {ctx.meds.map((m) => { const k = `${m.id}_${m.time}`; const off = meds[k] && meds[k] !== "given"; return (
                  <div key={k} className="grid gap-2">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[14px]">
                      <span className="w-20 font-[family-name:var(--font-plex-mono)]">{m.time}</span>
                      <span className="min-w-0 flex-1"><span className="font-semibold text-text-strong">{m.name}</span>, {m.dose}, {routeLabel(m.route)}</span>
                      <div className="inline-flex overflow-hidden rounded-md border border-line">
                        {MED_STATUSES.map(([v, label]) => <button key={v} type="button" onClick={() => setMeds((st) => { const n = { ...st }; if (n[k] === v) delete n[k]; else n[k] = v; return n; })} className={cx(SEG(meds[k] === v), "border-r border-line py-1 text-[13px] last:border-r-0")}>{label}</button>)}
                      </div>
                    </div>
                    {off && <><Input name={`mednote_${k}`} value={medLog[k] ?? ""} onChange={(ev) => setMedLog((c) => ({ ...c, [k]: ev.target.value }))} placeholder="Required: refusal, adverse reaction or who was notified" />{e[`mednote_${k}`] && <p className="text-[13px] text-danger">{e[`mednote_${k}`]}</p>}</>}
                  </div>
                ); })}
              </div>
            )}
          </Card>
        </div>

        <div {...zone("incident")}>
          <Card padded title="4. Safety and incident attestation" titleAfter={<span className={cx(CITE, "ml-auto")}>§ 245D.06 Subd. 1</span>}>
            <div className="grid gap-2 text-[14px]">
              <label className="flex cursor-pointer items-center gap-2"><input type="radio" name="incidentRadio" checked={incidentKind === "none"} onChange={() => setIncidentKind("none")} className="size-4 accent-[var(--text-strong)]" />No incident occurred during this service</label>
              <label className="flex cursor-pointer items-center gap-2"><input type="radio" name="incidentRadio" checked={incidentKind === "report"} onChange={() => setIncidentKind("report")} className="size-4 accent-[var(--text-strong)]" />Report incident (24-hour case manager and legal representative log)</label>
            </div>
            {e.incidentKind && <p className="mt-1 text-[13px] text-danger">{e.incidentKind}</p>}
            {incidentKind === "report" && (
              <div className="mt-3 grid gap-3 rounded-xl bg-[#f8fafc] p-4 sm:grid-cols-2">
                <Field label="What happened" error={e.incidentWhat} className="sm:col-span-2"><Textarea name="incidentWhat" value={incidentWhat} onChange={(ev) => setIncidentWhat(ev.target.value)} className="min-h-16" /></Field>
                <Field label="Immediate action taken" error={e.incidentAction} className="sm:col-span-2"><Textarea name="incidentAction" value={incidentAction} onChange={(ev) => setIncidentAction(ev.target.value)} className="min-h-14" /></Field>
                <Field label="Legal representative notified"><DateTimeInput name="incidentLegalRep" /></Field>
                <Field label="Case manager notified"><DateTimeInput name="incidentCaseManager" /></Field>
              </div>
            )}
          </Card>
        </div>
        <Card padded title="Signatures">
          {/* Nobody signs for anyone here (user, Sept 29, 2026): the signing code proves the client was there,
              so an office user never types it or explains it away. Both signatures wait for the people themselves. */}
          <p className="text-[13.5px] text-muted-foreground">The caregiver signs from their notes, and the client signs with their own code on the caregiver&apos;s phone at the next visit. Until both have, the note shows as unsigned and its pay is on hold.</p>
        </Card>

        {/* Last, what happened (user, Sept 29, 2026): a manual note is the exception to EVV, so it says why. */}
        <div {...zone("reason")}>
          <Card padded title="Why this note is entered manually" description="This visit was not captured by electronic visit verification. It will be marked as a manual entry, sent to the aggregator with this reason, and kept on the record.">
            <div className="grid gap-4">
              <Field label="What happened" error={e.reasonCategory}>
                <Select name="reasonCategory" value={reason} onChange={(ev) => setReason(ev.target.value)}><option value="">Choose…</option>{MANUAL_REASONS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</Select>
              </Field>
              <Field label="Details" error={e.reasonDetails} hint="What went wrong, and how the times were confirmed (a call with the guardian, a text, the paper log).">
                <Textarea name="reasonDetails" value={details} onChange={(ev) => setDetails(ev.target.value)} className="min-h-20" required />
              </Field>
            </div>
          </Card>
        </div>

        <div className="flex items-center gap-3 pb-4">
          <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save note"}</Button>
          <LinkButton href="/visits" variant="ghost">Cancel</LinkButton>
        </div>
      </div>

      {/* The note as it will print, pinned beside the form while it scrolls. */}
      <aside aria-label="Live preview of the note" className="rounded-xl bg-[#eef1f4] p-5 lg:sticky lg:top-0 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto">
        <div className="mb-3 text-center text-[13px] text-muted-foreground">Live preview of the note that will print</div>
        <LiveNote d={live} />
      </aside>
    </form>
  );
}
