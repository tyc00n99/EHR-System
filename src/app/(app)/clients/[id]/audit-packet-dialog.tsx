"use client";

import { useEffect, useState, useTransition } from "react";
import { ShieldCheck } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DateInput } from "@/components/date-input";
import { DownloadButton } from "@/components/download-button";
import { Field, Select } from "@/components/kit";
import { auditPacketCodes, auditPacketPreflight, type PacketPreflight } from "./audit-packet-actions";

export interface PacketPreset { label: string; from: string; to: string }

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function preflightLine(p: Extract<PacketPreflight, { ok: true }>) {
  return [
    plural(p.notes, "note"),
    `${p.evvAccepted} EVV accepted`,
    plural(p.agreementPdfs, "agreement PDF"),
    plural(p.planDocs, "245D plan doc"),
    plural(p.caregivers, "caregiver"),
  ].join(", ");
}

/** "DHS Audit Packet": pick a range (and optionally a service), see what the binder will hold, then download it. */
export function AuditPacketDialog({ personId, presets }: { personId: string; presets: PacketPreset[] }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(presets[0]?.from ?? "");
  const [to, setTo] = useState(presets[0]?.to ?? "");
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [check, setCheck] = useState<{ key: string; result: PacketPreflight } | null>(null);
  const [, start] = useTransition();
  const key = `${from}|${to}|${code}`;

  // Runs only when the dialog is open or its inputs change; every state change lands in the async callback.
  useEffect(() => {
    if (!open) return;
    let live = true;
    if (codes === null) auditPacketCodes(personId).then((c) => { if (live) setCodes(c); });
    const t = setTimeout(() => {
      start(async () => {
        const result = await auditPacketPreflight(personId, from, to, code || null);
        if (live) setCheck({ key, result });
      });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [open, personId, from, to, code, key, codes]);

  const current = check?.key === key ? check.result : null;
  const href = `/clients/${personId}/audit-packet.pdf?${new URLSearchParams({ from, to, ...(code ? { code } : {}) })}`;
  const ready = current?.ok === true && current.notes > 0;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-white px-3 text-[13px] font-medium text-text-strong ring-1 ring-[#181615]/12 transition-[background-color,transform] duration-150 hover:bg-panel active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100">
        <ShieldCheck className="size-3.5" aria-hidden="true" />
        <span>DHS Audit Packet</span>
      </DialogTrigger>
      <DialogContent className="sm:max-w-none w-[min(92vw,560px)] motion-reduce:animate-none">
        <DialogHeader>
          <DialogTitle>DHS Audit Packet</DialogTitle>
          <DialogDescription>One PDF for a reviewer: claims with EVV evidence, every note, the agreements and plan documents, and caregiver credentials, each page Bates numbered.</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Date range">
          {presets.map((p) => {
            const on = p.from === from && p.to === to;
            return (
              <button key={p.label} type="button" onClick={() => { setFrom(p.from); setTo(p.to); }} aria-pressed={on}
                className={`h-7 rounded-full px-3 text-[13px] font-medium transition-[background-color,color,transform] duration-150 active:scale-[0.97] motion-reduce:active:scale-100 ${on ? "bg-[#231F1D] text-white" : "bg-panel text-text hover:bg-hover"}`}>
                {p.label}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="From"><DateInput value={from} onChange={(e) => setFrom(e.target.value)} required /></Field>
          <Field label="To"><DateInput value={to} onChange={(e) => setTo(e.target.value)} required /></Field>
          <Field label="Service code" className="col-span-2" hint="Leave on All services for the whole record.">
            <Select value={code} onChange={(e) => setCode(e.target.value)}>
              <option value="">All services</option>
              {(codes ?? []).map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </Field>
        </div>

        <div className="rounded-[10px] bg-panel px-3.5 py-3 text-[13px] leading-5" aria-live="polite">
          {!current ? (
            <span className="text-muted-foreground">Checking what the packet will hold…</span>
          ) : !current.ok ? (
            <span className="text-danger">{current.message}</span>
          ) : (
            <>
              <div className="[font-variant-numeric:tabular-nums] text-text-strong">{current.notes === 0 ? "No completed notes in this range." : preflightLine(current)}</div>
              {(current.blocking > 0 || current.flagged > 0) && (
                <div className="mt-1 [font-variant-numeric:tabular-nums] text-warn">
                  {[current.blocking > 0 && plural(current.blocking, "note") + " held by the Audit Shield", current.flagged > 0 && `${current.flagged} flagged for review`].filter(Boolean).join(", ")}. They are included and marked in the packet.
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex justify-end gap-2">
          {ready ? <DownloadButton href={href}>Download packet</DownloadButton>
            : <button type="button" disabled className="h-9 rounded-[8px] bg-[#231F1D]/40 px-4 text-[13px] font-medium text-white">Download packet</button>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
