"use client";

import { useRouter } from "next/navigation";
import { DateRangePill, type DatePreset } from "@/components/filter-pill";

/**
 * The date pill for pages that work one pay period at a time (Agency performance): the presets are
 * pay periods, and a range picked on the calendar lands on the pay period holding its first day.
 */
export function PeriodRangePill({ base, period, presets, align }: { base: string; period: { start: string; end: string; label: string }; presets: DatePreset[]; align?: "start" | "end" }) {
  const router = useRouter();
  return (
    <DateRangePill
      label={period.label}
      align={align}
      presets={presets}
      current={{ param: `period=${period.start}`, from: period.start, to: period.end }}
      onApply={(param) => { const q = new URLSearchParams(param); router.push(`${base}${base.includes("?") ? "&" : "?"}period=${q.get("period") ?? q.get("from") ?? period.start}`); }}
    />
  );
}
