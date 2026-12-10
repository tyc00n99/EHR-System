"use client";

import { FilterMenu } from "@/components/filter-menu";
import { useState } from "react";
import { DownloadButton } from "@/components/download-button";
import { Field } from "@/components/kit";
import { DateRangePill } from "@/components/filter-pill";

export interface NotesReportClient { id: string; name: string; pmi: string; services: { code: string; label: string }[] }

/**
 * Progress-notes export picker. Builds the same PDF the client Notes tab downloads,
 * filtered to one service type and a date range, so the county gets exactly the notes it asked for.
 */
export function NotesReport({ clients, defaultFrom, defaultTo }: { clients: NotesReportClient[]; defaultFrom: string; defaultTo: string }) {
  const [clientId, setClientId] = useState(clients[0]?.id ?? "");
  const client = clients.find((c) => c.id === clientId);
  const [code, setCode] = useState("");
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(defaultTo);
  const presets = rangePresets(defaultTo);
  const url = clientId ? `/clients/${clientId}/notes.pdf?${new URLSearchParams({ ...(code ? { code } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) })}` : "#";
  return (
    <div className="grid gap-4 px-5 py-4 md:grid-cols-[1.6fr_1.8fr_auto_auto] md:items-end">
      <Field label="Client">
        <FilterMenu aria-label="Client" value={clientId} onChange={(v) => { setClientId(v); setCode(""); }} className="w-full" options={clients.map((c) => ({ value: c.id, label: c.name, hint: `PMI ${c.pmi}` }))} />
      </Field>
      <Field label="Service type">
        <FilterMenu aria-label="Service type" value={code} onChange={setCode} className="w-full" options={[{ value: "", label: "All services" }, ...(client?.services ?? []).map((s) => ({ value: s.code, label: s.label, hint: s.code }))]} />
      </Field>
      <Field label="Dates"><DateRangePill label="Dates" presets={presets} current={{ param: `from=${from}&to=${to}`, from, to }} onApply={(param) => { const q = new URLSearchParams(param); if (q.get("from") && q.get("to")) { setFrom(q.get("from")!); setTo(q.get("to")!); } }} /></Field>
      <DownloadButton href={url} icon="doc" className={clientId ? "" : "pointer-events-none opacity-50"}>Notes PDF</DownloadButton>
    </div>
  );
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** This month, last month, 30 and 90 days, counted back from `today` (an ISO date). */
function rangePresets(today: string) {
  const t = Date.parse(`${today}T00:00:00Z`), day = 86_400_000;
  const monthStart = `${today.slice(0, 7)}-01`;
  const lastEnd = iso(Date.parse(`${monthStart}T00:00:00Z`) - day);
  return [
    { label: "This month", short: "This month", param: `from=${monthStart}&to=${today}` },
    { label: "Last month", short: "Last month", param: `from=${lastEnd.slice(0, 7)}-01&to=${lastEnd}` },
    { label: "Last 30 days", short: "30d", param: `from=${iso(t - 29 * day)}&to=${today}` },
    { label: "Last 90 days", short: "90d", param: `from=${iso(t - 89 * day)}&to=${today}` },
  ];
}
