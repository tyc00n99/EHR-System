"use client";

import { useState } from "react";
import { Pause, Play } from "lucide-react";

const SOURCES = [
  { name: "GPS Clock‑in", detail: "Matched · 38 ft from home", dot: "#2F6B4F" },
  { name: "Client Face ID & PIN", detail: "Signed with private code", dot: "#050505" },
  { name: "245D Service Notes", detail: "97% unique · Linked to CSSP", dot: "#D94826" },
  { name: "Weekly MAR", detail: "Doses & initials recorded", dot: "#205496" },
  { name: "HHAeXchange v2", detail: "Accepted · Above 80% rule", dot: "#9A5B13" },
] as const;

const QUADRANTS = [
  { label: "EVV Compliance", value: "96.4%", meta: "Target ≥ 80%", badge: "On track" },
  { label: "Service Notes", value: "48 signed", meta: "14-day audit passed", badge: "Licensor-ready" },
  { label: "MN‑ITS 837P Batch", value: "$14,820", meta: "Submitted in 0:04.8", badge: "Waystar / CSV" },
  { label: "Payroll Prep", value: "0 held", meta: "Ready for Gusto & ADP", badge: "Verified hours" },
] as const;

export function HubDiagram() {
  const [paused, setPaused] = useState(false);

  return (
    <div className="relative grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
      {/* Left Stacked Connected Inputs (exact Notion "Slack / Jira / Ramp ->" column) */}
      <div className="lg:col-span-4 space-y-2.5">
        {SOURCES.map((src) => (
          <div
            key={src.name}
            className="flex items-center gap-3 rounded-xl border border-[#E6E5E3] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(5,5,5,0.03)]"
          >
            <span
              className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#F6F5F4]"
              aria-hidden="true"
            >
              <span className="size-2.5 rounded-full" style={{ backgroundColor: src.dot }} />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#050505] truncate">{src.name}</div>
              <div className="text-xs text-[#6B6B6B] truncate">{src.detail}</div>
            </div>
          </div>
        ))}
        <div className="flex items-center gap-2 pt-1 text-xs font-medium text-[#6B6B6B]">
          <span className="font-mono text-[#050505]">+</span>
          <span>County service agreements, authorizations &amp; 13 DHS staff files</span>
        </div>
      </div>

      {/* Center Dashed Connectors & EVVora Emblem (visible on lg+) */}
      <div className="hidden lg:flex lg:col-span-2 items-center justify-center relative h-[320px]" aria-hidden="true">
        <svg viewBox="0 0 180 320" className="h-full w-full" fill="none">
          {[32, 96, 160, 224, 288].map((y) => (
            <path
              key={y}
              d={`M 0 ${y} L 90 160`}
              stroke="#D3D2CF"
              strokeWidth="1.5"
              strokeDasharray="4 4"
            />
          ))}
          {[75, 160, 245].map((y) => (
            <path
              key={y}
              d={`M 90 160 L 180 ${y}`}
              stroke="#D3D2CF"
              strokeWidth="1.5"
              strokeDasharray="4 4"
            />
          ))}
        </svg>
        <div
          className={`absolute grid size-14 place-items-center rounded-full border border-[#050505] bg-white shadow-[0_6px_18px_rgba(5,5,5,0.08)] ${
            paused ? "" : "motion-safe:transition-transform motion-safe:duration-300"
          }`}
        >
          <span className="text-xs font-bold tracking-[-0.03em] text-[#050505]">EVV</span>
        </div>
      </div>

      {/* Right Agency OS Output Surface (exact Notion Company OS card) */}
      <div className="lg:col-span-6 relative rounded-2xl border border-[#E6E5E3] bg-white p-6 sm:p-8 shadow-[0_8px_28px_-14px_rgba(5,5,5,0.08)]">
        <div className="flex items-center justify-between gap-3 border-b border-[#F0EFED] pb-4 mb-6">
          <div>
            <div className="text-xs font-medium text-[#6B6B6B]">Connected Agency Record</div>
            <div className="notion-h3 text-2xl mt-0.5">Agency OS</div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F6F5F4] px-3 py-1 text-xs font-medium text-[#111111]">
            <span className={`size-1.5 rounded-full bg-[#2F6B4F] ${paused ? "" : "motion-safe:animate-pulse"}`} />
            245D Synced
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {QUADRANTS.map((q) => (
            <div key={q.label} className="rounded-xl bg-[#F6F5F4] p-4 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs text-[#6B6B6B]">
                <span className="font-medium text-[#111111]">{q.label}</span>
                <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-[#555555]">
                  {q.badge}
                </span>
              </div>
              <div className="notion-tnum font-mono text-2xl font-semibold text-[#050505]">{q.value}</div>
              <div className="text-xs text-[#6B6B6B]">{q.meta}</div>
            </div>
          ))}
        </div>

        {/* Circular Pause/Play button echoing Notion's interactive diagram corner control */}
        <button
          type="button"
          onClick={() => setPaused((prev) => !prev)}
          aria-pressed={paused}
          aria-label={paused ? "Resume status pulse" : "Pause status pulse"}
          className="notion-press absolute bottom-4 right-4 grid size-8 place-items-center rounded-full border border-[#E6E5E3] bg-white text-[#555555] hover:bg-[#F3F3F2] hover:text-[#050505]"
        >
          {paused ? <Play className="size-3.5" aria-hidden="true" /> : <Pause className="size-3.5" aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}
