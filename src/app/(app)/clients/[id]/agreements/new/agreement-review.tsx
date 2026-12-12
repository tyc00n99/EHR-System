"use client";

import { startTransition, useActionState, useEffect, useMemo, useRef, useState, useTransition, type CSSProperties } from "react";
import { cx } from "@/components/kit";
import { ExtractWorkspace, FieldStatus, Kicker, ReviewCard, useReview } from "@/components/extractor/workspace";
import type { SourceTarget } from "@/components/extractor/source-viewer";
import { dateVariants, doubtFor, needlesFor, parseCodeMods, parseUsDate, usDate } from "@/lib/extract-review";
import { labelForCode, SERVICE_CODES } from "@/lib/hcpcs";
import { MN_COUNTIES } from "@/lib/mn-counties";
import { nameMatchesClient } from "@/lib/name-match";
import type { ActionState } from "@/lib/validation";
import type { ExtractState } from "../../../actions";

type Extract = (p: ExtractState, fd: FormData) => Promise<ExtractState>;
type Save = (payload: string) => Promise<ActionState>;

interface Line { include: boolean; codeMods: string; units: string; rate: string; startDate: string | null; endDate: string | null; status: string | null; description: string | null }
interface Values { agreementNumber: string; county: string; start: string; end: string; caseManager: string; caseManagerPhone: string; lines: Line[] }

const money = (n: number | null) => (n == null ? "" : n.toFixed(2));
const withoutCounty = (s: string) => s.replace(/\s+county$/i, "").trim();

function fromRead(ex: ExtractState): Values {
  const x = ex.extracted;
  return {
    agreementNumber: x?.agreementNumber ?? "",
    county: withoutCounty(x?.county ?? ""),
    start: usDate(x?.effectiveDate),
    end: usDate(x?.throughDate),
    caseManager: x?.caseManagerName ?? "",
    caseManagerPhone: x?.caseManagerPhone ?? "",
    lines: (x?.lines ?? []).map((l) => ({
      include: !l.status || /approv/i.test(l.status),
      codeMods: [l.procedureCode ?? "", ...l.modifiers].filter(Boolean).join(" ").toUpperCase(),
      units: l.quantity != null ? String(l.quantity) : "",
      rate: money(l.ratePerUnit),
      startDate: l.startDate, endDate: l.endDate, status: l.status, description: l.description,
    })),
  };
}

/**
 * A DHS service agreement in the split-pane review (Dec 12, 2026). The letter is read as soon as it is
 * chosen; every value lands in a card with a green check, and only what the reader doubted, or what
 * disagrees with the client's record, turns amber with a Confirm. Accept all & save writes one
 * authorization per kept service line and files the letter under Documents.
 */
export function AgreementReview({ file: initial, extract, save, onClose, onSaved, onSkip, preread }: {
  file: File; extract: Extract; save: Save; onClose: () => void; onSaved: (message?: string) => void; onSkip: (ex: ExtractState) => void;
  /** A read already done for this file (the migration's bulk drop matches letters by PMI first), so it is not read twice. */
  preread?: ExtractState;
}) {
  const [file, setFile] = useState(initial);
  const [ex, run, reading] = useActionState(extract, preread ?? ({} as ExtractState));
  const read = (f: File) => { const fd = new FormData(); fd.append("document", f); startTransition(() => run(fd)); };
  // Read each chosen file once, as soon as it is chosen.
  const started = useRef<File | null>(preread ? initial : null);
  useEffect(() => { if (started.current === file) return; started.current = file; read(file); });

  // A read fills the values once; edits after that are the reviewer's.
  const [seen, setSeen] = useState<number | undefined>();
  const [v, setV] = useState<Values>(() => fromRead({}));
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  if (ex.readId !== seen) { setSeen(ex.readId); setV(fromRead(ex)); setConfirmed(new Set()); setErrors({}); }

  const [saving, startSave] = useTransition();
  const [message, setMessage] = useState<string>();
  const waiting = reading || !ex.readId;
  const x = ex.extracted;
  const hints = x?.fieldHighlights;
  const doubts = x?.lowConfidenceFields;

  const edit = (id: string, patch: Partial<Values>) => { setV((cur) => ({ ...cur, ...patch })); setConfirmed((c) => new Set(c).add(id)); setErrors((e) => { const n = { ...e }; delete n[id]; return n; }); };
  const editLine = (i: number, patch: Partial<Line>) => { const id = `line:${i}`; setV((cur) => ({ ...cur, lines: cur.lines.map((l, k) => (k === i ? { ...l, ...patch } : l)) })); setConfirmed((c) => new Set(c).add(id)); setErrors((e) => { const n = { ...e }; delete n[id]; return n; }); };
  const confirm = (id: string) => setConfirmed((c) => new Set(c).add(id));

  // Problems that block saving (nothing to confirm), and doubts a click can clear.
  const client = ex.client;
  const blocking = (id: string): string | null => {
    if (errors[id]) return errors[id];
    if (id === "agreementNumber" && !v.agreementNumber.trim()) return "Not found";
    if (id === "county" && !v.county.trim()) return "Not found";
    if (id === "period" && (!parseUsDate(v.start) || !parseUsDate(v.end))) return "Check the dates";
    if (id === "period" && (parseUsDate(v.end) ?? "") < (parseUsDate(v.start) ?? "")) return "Ends before it starts";
    const m = id.match(/^line:(\d+)$/);
    if (m) {
      const l = v.lines[+m[1]];
      if (!l?.include) return null;
      const { code } = parseCodeMods(l.codeMods);
      if (!/^[A-Z]\d{4}$/.test(code)) return "Enter a code";
      if (!(Number(l.units) > 0)) return "Enter units";
      if (!(Number(l.rate) > 0)) return "Enter a rate";
    }
    return null;
  };
  const soft = (id: string): string | null => {
    if (confirmed.has(id)) return null;
    if (id === "recipientName" && client && nameMatchesClient(x?.recipientName, client.firstName, client.lastName) === false) return "Not this client's name";
    if (id === "pmi" && client && x?.pmi && x.pmi.replace(/\D/g, "") !== client.pmi) return `Record has ${client.pmi}`;
    if (id === "county" && !MN_COUNTIES.some((c) => c.toLowerCase() === v.county.trim().toLowerCase())) return "Not a Minnesota county";
    const m = id.match(/^line:(\d+)$/);
    if (m) {
      const l = v.lines[+m[1]];
      if (!l?.include) return null;
      const { code, modifiers } = parseCodeMods(l.codeMods);
      if (!SERVICE_CODES.some((s) => s.code === code)) return "Not on the service list";
      void modifiers;
    }
    return doubtFor(id, doubts);
  };
  const flagOf = (id: string) => blocking(id) ?? soft(id);

  const lineIds = v.lines.map((_, i) => `line:${i}`);
  const ids = ["recipientName", "pmi", "agreementNumber", "county", "period", "caseManager", ...lineIds];
  const flagged = waiting ? [] : ids.filter((id) => flagOf(id) && !(id.startsWith("line:") && !v.lines[+id.slice(5)]?.include));

  const targets = useMemo<SourceTarget[]>(() => {
    if (!x) return [];
    const list: SourceTarget[] = [
      { id: "recipientName", label: "Client name", ...needlesFor("recipientName", hints, [x.recipientName])},
      { id: "pmi", label: "Recipient PMI", ...needlesFor("pmi", hints, [x.pmi])},
      { id: "agreementNumber", label: "Agreement number", ...needlesFor("agreementNumber", hints, [x.agreementNumber])},
      { id: "county", label: "County", ...needlesFor("county", hints, [x.county])},
      { id: "period", label: "Effective period", ...needlesFor("period", hints, dateVariants(x.effectiveDate))},
      { id: "caseManager", label: "Case manager", ...needlesFor("caseManager", hints, [x.caseManagerName])},
      ...x.lines.map((l, i) => ({ id: `line:${i}`, label: `Line ${l.lineNumber ?? i + 1}`, ...needlesFor(`line:${i}`, hints, [[l.procedureCode, ...l.modifiers].filter(Boolean).join(" "), l.procedureCode])})),
    ];
    return list;
  }, [x, hints]);

  const submit = () => {
    const firstBlock = ids.find((id) => blocking(id) && !(id.startsWith("line:") && !v.lines[+id.slice(5)]?.include));
    if (firstBlock) { setMessage("Fill in the highlighted fields before saving."); return; }
    if (!ex.documentPath) { setMessage("The letter was not stored. Upload it again."); return; }
    const kept = v.lines.map((l, i) => ({ l, i })).filter(({ l }) => l.include);
    if (!kept.length) { setMessage("Keep at least one service line."); return; }
    setConfirmed(new Set(ids));
    const payload = {
      documentPath: ex.documentPath, documentName: ex.documentName ?? file.name,
      agreementNumber: v.agreementNumber.trim(), county: withoutCounty(v.county), startDate: parseUsDate(v.start) ?? "", endDate: parseUsDate(v.end) ?? "",
      caseManagerName: v.caseManager.trim(), caseManagerPhone: v.caseManagerPhone.trim(),
      lines: kept.map(({ l }) => { const { code, modifiers } = parseCodeMods(l.codeMods); return { serviceCode: code, modifiers, authorizedUnits: Number(l.units), unitRate: Number(l.rate), startDate: l.startDate, endDate: l.endDate }; }),
    };
    setMessage(undefined);
    startSave(async () => {
      const r = await save(JSON.stringify(payload));
      if (r.ok) { onSaved(r.message); return; }
      // Errors for kept lines come back indexed by position among the kept ones.
      const mapped: Record<string, string> = {};
      for (const [k, msg] of Object.entries(r.errors ?? {})) {
        const m = k.match(/^line:(\d+)$/) ?? k.match(/^lines\.(\d+)/);
        mapped[m ? `line:${kept[+m[1]]?.i ?? 0}` : k === "startDate" || k === "endDate" ? "period" : k] = msg;
      }
      setErrors(mapped);
      setConfirmed((c) => { const n = new Set(c); Object.keys(mapped).forEach((k) => n.delete(k)); return n; });
      setMessage(r.message ?? "The agreement could not be saved.");
    });
  };

  const name = client ? `${client.firstName} ${client.lastName}` : "";
  const total = 6 + v.lines.filter((l) => l.include).length;

  return (
    <ExtractWorkspace
      file={file}
      crumb="Clients / Document extraction"
      heading={name}
      subheading={waiting ? "Reading the DHS service agreement…" : x ? "Minnesota DHS service agreement mapped to the client chart" : "The letter could not be read. Type the details in by hand."}
      targets={targets}
      flagged={flagged}
      total={total}
      waiting={waiting}
      error={message ?? (!waiting && !x ? ex.message : undefined)}
      saving={saving}
      onReextract={() => read(file)}
      onUpload={(f) => setFile(f)}
      onSkip={() => onSkip(ex)}
      onSave={submit}
      onClose={onClose}
    >
      <section>
        <Kicker>Agreement details</Kicker>
        <div className="grid gap-x-3.5 gap-y-2.5 sm:grid-cols-2">
          <ReviewCard id="recipientName" label="Client name" index={0} flag={flagOf("recipientName")} onConfirm={() => confirm("recipientName")}>
            <input className="xr-input xr-shim" readOnly value={x?.recipientName ?? ""} placeholder="Not printed" aria-label="Client name on the letter" />
          </ReviewCard>
          <ReviewCard id="pmi" label="Recipient PMI" index={1} flag={flagOf("pmi")} onConfirm={() => confirm("pmi")}>
            <input className="xr-input xr-shim xr-ident" readOnly value={x?.pmi ?? ""} placeholder="Not printed" aria-label="Recipient PMI on the letter" />
          </ReviewCard>
          <ReviewCard id="agreementNumber" label="Agreement number" index={2} flag={flagOf("agreementNumber")} onConfirm={blocking("agreementNumber") ? undefined : () => confirm("agreementNumber")}>
            <input className="xr-input xr-shim xr-ident" value={v.agreementNumber} onChange={(e) => edit("agreementNumber", { agreementNumber: e.target.value })} placeholder="Agreement number" aria-label="Agreement number" />
          </ReviewCard>
          <ReviewCard id="county" label="County & waiver" index={3} flag={flagOf("county")} onConfirm={blocking("county") ? undefined : () => confirm("county")}>
            <span className="flex items-baseline gap-1.5">
              <input className="xr-input xr-shim min-w-0 flex-1" value={v.county} onChange={(e) => edit("county", { county: e.target.value })} placeholder="County" aria-label="Authorizing county" />
              {x?.waiverProgram && <span className="xr-shim shrink-0 text-[14px] font-semibold text-[var(--xr-ink)]">/ {x.waiverProgram} waiver</span>}
            </span>
          </ReviewCard>
          <ReviewCard id="period" label="Effective period" index={4} flag={flagOf("period")} onConfirm={blocking("period") ? undefined : () => confirm("period")}>
            <span className="xr-num flex items-baseline gap-2">
              <input className="xr-input xr-shim xr-ident w-[11ch] flex-none" value={v.start} onChange={(e) => edit("period", { start: e.target.value })} placeholder="MM/DD/YYYY" aria-label="Start date" />
              <span className="text-[13px] text-[var(--xr-muted)]">to</span>
              <input className="xr-input xr-shim xr-ident w-[11ch] flex-none" value={v.end} onChange={(e) => edit("period", { end: e.target.value })} placeholder="MM/DD/YYYY" aria-label="End date" />
            </span>
          </ReviewCard>
          <ReviewCard id="caseManager" label="Case manager" index={5} flag={flagOf("caseManager")} onConfirm={() => confirm("caseManager")}>
            <input className="xr-input xr-shim" value={v.caseManager} onChange={(e) => edit("caseManager", { caseManager: e.target.value })} placeholder="Not printed" aria-label="Case manager" />
          </ReviewCard>
        </div>
        {!waiting && client?.caseManagerName && v.caseManager.trim() && v.caseManager.trim() !== client.caseManagerName && (
          <p className="mt-2 text-[12px] text-[var(--xr-muted)]">Saving also updates the case manager on the record (now {client.caseManagerName}).</p>
        )}
      </section>

      <section>
        <Kicker>Authorized service lines</Kicker>
        <div className="overflow-hidden rounded-[11px] border border-[rgba(35,31,29,0.11)]">
          <div className={cx(LINE_COLS, "border-b border-[var(--xr-line)] bg-[var(--xr-rail)] px-3 py-2 text-[11.5px] font-semibold text-[var(--xr-muted)]")}>
            <span>Service type</span><span>Code & mod</span><span className="text-right">Units</span><span className="text-right">Unit rate</span>
          </div>
          {waiting && !v.lines.length ? (
            [0, 1].map((i) => <div key={i} className={cx(LINE_COLS, "border-b border-[var(--xr-line)] px-3 py-3 last:border-b-0")}>{[0, 1, 2, 3].map((k) => <span key={k} className="xr-shim h-4 rounded" style={{ "--i": 6 + i * 4 + k } as CSSProperties}>&nbsp;</span>)}</div>)
          ) : v.lines.length === 0 ? (
            <p className="px-3 py-3 text-[13px] text-[var(--xr-muted)]">No service lines were found on the letter.</p>
          ) : v.lines.map((l, i) => (
            <LineRow key={i} i={i} line={l} flag={l.include ? flagOf(`line:${i}`) : null} block={Boolean(blocking(`line:${i}`))} onConfirm={() => confirm(`line:${i}`)} onEdit={(p) => editLine(i, p)} />
          ))}
        </div>
        {!waiting && v.lines.some((l) => !l.include) && <p className="mt-2 text-[12px] text-[var(--xr-muted)]">Unticked lines are not saved. Lines the county did not approve start unticked.</p>}
      </section>
    </ExtractWorkspace>
  );
}

const LINE_COLS = "grid grid-cols-[1.25fr_1.45fr_0.62fr_0.62fr] gap-2";

function LineRow({ i, line: l, flag, block, onConfirm, onEdit }: { i: number; line: Line; flag: string | null; block: boolean; onConfirm: () => void; onEdit: (p: Partial<Line>) => void }) {
  const { active, focus, hover, waiting } = useReview();
  const id = `line:${i}`;
  const { code, modifiers } = parseCodeMods(l.codeMods);
  const label = code ? labelForCode(code, modifiers) : l.description ?? "Service";
  return (
    <div
      data-field={id}
      onClick={() => focus(id, "form")}
      onFocusCapture={() => { if (active !== id) focus(id, "form"); }}
      onMouseEnter={() => hover(id)}
      onMouseLeave={() => hover(null)}
      className={cx("xr-row", LINE_COLS, !waiting && flag && "is-flag", active === id && "is-active", !l.include && "opacity-55")}
    >
      <span className="flex min-w-0 items-center gap-2">
        <input type="checkbox" checked={l.include} onChange={(e) => onEdit({ include: e.target.checked })} onClick={(e) => e.stopPropagation()} aria-label={`Save line ${i + 1}`} className="size-4 shrink-0 accent-[#231F1D]" />
        <span className="xr-shim min-w-0 truncate font-semibold text-[var(--xr-ink)]" style={{ "--i": 6 + i } as CSSProperties} title={l.description ?? undefined}>{label}</span>
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className={cx("xr-cell", flag && "is-flag")}><input className="xr-input xr-shim xr-ident w-[9ch] text-[13px]" value={l.codeMods} onChange={(e) => onEdit({ codeMods: e.target.value.toUpperCase() })} aria-label={`Line ${i + 1} code and modifiers`} /></span>
        {!waiting && <FieldStatus flag={flag} onConfirm={block ? undefined : onConfirm} />}
      </span>
      <span className="flex items-baseline justify-end gap-1"><span className="xr-cell"><input className="xr-input xr-shim xr-num w-[6ch] text-right text-[13.5px] font-medium" inputMode="numeric" value={l.units} onChange={(e) => onEdit({ units: e.target.value.replace(/[^\d]/g, "") })} aria-label={`Line ${i + 1} units`} /></span><span className="text-[12px] text-[var(--xr-muted)]">units</span></span>
      <span className="flex items-baseline justify-end gap-0.5"><span className="text-[13px] text-[var(--xr-muted)]">$</span><span className="xr-cell"><input className="xr-input xr-shim xr-num w-[6ch] text-right text-[13.5px] font-medium" inputMode="decimal" value={l.rate} onChange={(e) => onEdit({ rate: e.target.value.replace(/[^\d.]/g, "") })} aria-label={`Line ${i + 1} unit rate`} /></span></span>
    </div>
  );
}
