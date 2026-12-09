"use client";

import localFont from "next/font/local";
import { cx } from "@/components/kit";

// The printed note's face, so the preview reads like the page it becomes (Charter, as in the PDF).
const charter = localFont({ src: [{ path: "../../../../fonts/Charter-regular.ttf", weight: "400" }, { path: "../../../../fonts/Charter-bold.ttf", weight: "700" }] });

export interface LiveNoteData {
  org: string; npi: string | null; license: string | null;
  client: string; pmi: string; dob: string | null; waiver: string;
  agreement: string; location: string;
  service: string; code: string; ratio: string; delivery: string;
  date: string; inTime: string; outTime: string; hours: string;
  caregiver: string; renderingId: string;
  outcomes: { goal: string; method: string; text: string; status: string }[];
  narrative: string; level: string; supports: string[];
  meds: { time: string; name: string; dose: string; route: string; status: string; log: string }[];
  incident: { kind: "" | "none" | "report"; what: string; action: string; legalRep: string; caseManager: string };
  reason: string;
  focus: string | null;
}

const EMPTY = "italic text-[#9a9a9a]";
const H = "mt-4 mb-1 border-b border-black pb-0.5 text-[8.5px] font-bold uppercase tracking-[0.12em]";
const TH = "border-b border-[#bdbdbd] py-1 pr-2 text-left text-[7px] font-bold uppercase tracking-[0.08em]";
const TD = "border-b border-[#e2e2e2] py-1 pr-2 align-top text-[10px]";
const fmtTime = (t: string) => { if (!/^\d{2}:\d{2}$/.test(t)) return ""; const [h, m] = t.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const fmtDate = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : "");

/**
 * The note as it will print, drawn from the form as it is typed. It mirrors `notes-pdf.tsx` (the
 * Dec 9, 2026 Medicaid template): running header, masthead, billing table, five numbered sections and
 * the signature footer, in black on white. Change both together.
 */
export function LiveNote({ d }: { d: LiveNoteData }) {
  const lit = (key: string) => cx("rounded-sm transition-colors", d.focus === key && "bg-[#fff4c2] shadow-[0_0_0_3px_#fff4c2]");
  const row = (k: string, v: React.ReactNode) => (
    <div className="grid grid-cols-[96px_1fr] gap-2 border-b border-[#e2e2e2] py-[3px] last:border-0"><span className="pt-[1px] text-[7px] font-bold uppercase tracking-[0.08em]">{k}</span><span className="text-[10px] leading-snug">{v}</span></div>
  );
  const dos = fmtDate(d.date);
  return (
    <div className={cx(charter.className, "mx-auto w-full max-w-[680px] bg-white px-9 py-6 text-black shadow-[0_2px_14px_rgba(0,0,0,0.12)]")}>
      <div className="flex justify-between border-b border-[#bdbdbd] pb-1 text-[8px]">
        <span><b>RECIPIENT:</b> {d.client || "Client"} ({d.pmi || "PMI"})</span>
        <span><b>DOS:</b> {dos || "Date"}</span>
      </div>

      <div className="mt-3 flex items-end justify-between border-b-[1.5px] border-black pb-1.5">
        <div><div className="text-[19px] font-bold leading-none">Daily Service Note</div><div className="mt-1 text-[8px] uppercase tracking-[0.08em]">Home and Community-Based Service Record</div></div>
        <div className="text-right"><div className="text-[10px] font-bold">{d.org}</div><div className="text-[8px]">{[d.npi ? `NPI ${d.npi}` : "", d.license ? `245D License #${d.license}` : ""].filter(Boolean).join("   ")}</div></div>
      </div>

      <div className={cx("mt-2 grid grid-cols-2 gap-x-4 border-b border-[#bdbdbd] pb-1", lit("visit"))}>
        <div>
          {row("Recipient", d.client ? <><b>{d.client}</b>, PMI {d.pmi}<br />DOB {d.dob ? fmtDate(d.dob) : "Not recorded"}</> : <span className={EMPTY}>Choose the client</span>)}
          {row("Waiver, MMIS SA", d.agreement ? <>{d.waiver} waiver<br />{d.agreement}</> : "")}
          {row("Service", d.service ? <>{d.service}<br />HCPCS {d.code}, ratio {d.ratio}, {d.delivery}</> : <span className={EMPTY}>Choose the service</span>)}
          {row("Location", d.location)}
        </div>
        <div className="border-l border-[#e2e2e2] pl-3">
          {row("Date of service", dos ? <b>{dos}</b> : <span className={EMPTY}>Date</span>)}
          {row("Date, time of entry", "Recorded when saved")}
          {row("Start, stop", d.inTime && d.outTime ? <>{fmtTime(d.inTime)} to {fmtTime(d.outTime)}<br />{d.hours}</> : <span className={EMPTY}>Times</span>)}
          {row("Rendering staff", d.caregiver ? <>{d.caregiver}<br />{d.renderingId}</> : <span className={EMPTY}>Choose the caregiver</span>)}
        </div>
      </div>

      <div className={H}>1. Support plan outcomes, methods and response</div>
      <div className={lit("outcomes")}>
        {d.outcomes.length === 0 ? <p className={cx(EMPTY, "text-[10px]")}>No outcome marked yet</p> : (
          <table className="w-full border-collapse">
            <thead><tr><th className={TH}>Outcome</th><th className={TH}>Authorized method</th><th className={TH}>Individualized shift response</th><th className={TH}>Status</th></tr></thead>
            <tbody>{d.outcomes.map((o) => <tr key={o.goal}><td className={TD}>{o.goal}</td><td className={TD}>{o.method || "Not stated in the addendum"}</td><td className={TD}>{o.text || <span className={EMPTY}>Today&apos;s response</span>}</td><td className={TD}>{o.status}</td></tr>)}</tbody>
          </table>
        )}
      </div>

      <div className={H}>2. Progress narrative and supports delivered</div>
      <p className={cx("whitespace-pre-line text-[11px] leading-[1.5]", lit("narrative"))}>{d.narrative || <span className={EMPTY}>The narrative appears here as you type it.</span>}</p>
      <p className={cx("mt-1 text-[10px]", lit("narrative"))}><b>Level of assistance:</b> {d.level || <span className={EMPTY}>Not chosen</span>}</p>
      <p className={cx("mt-1 text-[10px]", lit("narrative"))}><b>Supports delivered:</b> {d.supports.length ? d.supports.join("; ") : <span className={EMPTY}>None chosen</span>}</p>

      <div className={H}>3. Medication administration record</div>
      <div className={lit("meds")}>
        {d.meds.length === 0 ? <p className="text-[10px]">No doses were scheduled on this date.</p> : (
          <table className="w-full border-collapse">
            <thead><tr>{["Time", "Medication", "Dose", "Route", "Status", "Log"].map((h) => <th key={h} className={TH}>{h}</th>)}</tr></thead>
            <tbody>{d.meds.map((m) => <tr key={`${m.name}${m.time}`}><td className={TD}>{fmtTime(m.time)}</td><td className={TD}>{m.name}</td><td className={TD}>{m.dose}</td><td className={TD}>{m.route}</td><td className={TD}>{m.status || <span className={EMPTY}>Not recorded</span>}</td><td className={TD}>{m.log}</td></tr>)}</tbody>
          </table>
        )}
      </div>

      <div className={H}>4. Incident and safety attestation</div>
      <div className={cx("text-[10px]", lit("incident"))}>
        {d.incident.kind === "" ? <span className={EMPTY}>Not attested yet</span> : d.incident.kind === "none" ? "No incident occurred during this service." : (
          <>
            <p><b>Incident:</b> {d.incident.what || <span className={EMPTY}>What happened</span>}</p>
            <p><b>Immediate action:</b> {d.incident.action || <span className={EMPTY}>What was done</span>}</p>
            <p><b>Legal representative notified:</b> {d.incident.legalRep || "Not recorded"}<span className="ml-3" /><b>Case manager notified:</b> {d.incident.caseManager || "Not recorded"}</p>
          </>
        )}
      </div>

      <div className={H}>5. Electronic visit verification and audit integrity</div>
      <p className={cx("text-[10px]", lit("reason"))}><b>Method:</b> Manual entry<span className="ml-3" /><b>Visit edit code:</b> {d.reason || <span className={EMPTY}>why it was entered manually</span>}</p>

      <div className="mt-4 grid grid-cols-2 gap-5">
        {[["Caregiver signature", d.caregiver ? `${d.caregiver}, ${d.renderingId}` : ""], ["Person served signature", d.client]].map(([who, name]) => (
          <div key={who}><div className="h-6 border-b border-black" /><div className="mt-0.5 text-[7px] font-bold uppercase tracking-[0.08em]">{who}</div><div className="text-[8.5px]">{name} Awaiting signature</div></div>
        ))}
      </div>
      <div className="mt-2 text-[7px] font-bold uppercase tracking-[0.08em]">Supervisor countersignature</div>
      <div className="text-[8.5px]">Required for a manual entry. Not yet countersigned.</div>

      <div className="mt-4 flex justify-between border-t border-[#bdbdbd] pt-1 text-[8px]"><span>Retain minimum 5 years — Confidential health service record</span><span>Page 1 of 1</span></div>
    </div>
  );
}
