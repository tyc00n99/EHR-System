import { GROUP_LABELS, SERVICE_TYPES, WAIVER_NAMES, planningLabel, type ServiceCategory, type ServiceGroup } from "@/lib/services";
import { Pill, SplitRow } from "../ui";

const CATEGORIES: { key: ServiceCategory; id: string; title: string; blurb: string }[] = [
  { key: "basic", id: "services-basic", title: "Basic support services", blurb: "Assistance, supervision and care needed for health and welfare. Not directed toward training, treatment, habilitation or rehabilitation." },
  { key: "intensive", id: "services-intensive", title: "Intensive support services", blurb: "Assistance, supervision and care, plus services directed toward training, habilitation or rehabilitation." },
];

const GROUP_ORDER: ServiceGroup[] = ["respite", "in-home", "supervision", "community", "intervention", "residential", "day", "employment"];

/** Settings, 245D services (Dec 14, 2026): the reference catalog from src/lib/services.ts, read only. */
export function ServicesPane() {
  return (
    <>
      {CATEGORIES.map((cat, i) => {
        const items = SERVICE_TYPES.filter((s) => s.category === cat.key);
        return (
          <SplitRow key={cat.key} id={cat.id} wide last={i === CATEGORIES.length - 1} title={`${cat.title} (${items.length})`} description={cat.blurb}>
            <div className="overflow-hidden rounded-xl ring-1 ring-inset ring-[var(--st-line)]">
              <div className="hidden grid-cols-[minmax(0,1fr)_200px_190px] gap-4 bg-[var(--st-canvas)] px-4 py-2 text-[12px] font-semibold uppercase tracking-[0.05em] text-[var(--st-ink2)] md:grid">
                <span>Service</span><span>Waivers</span><span>Planning</span>
              </div>
              {GROUP_ORDER.map((g) => {
                const rows = items.filter((s) => s.group === g);
                if (!rows.length) return null;
                return (
                  <div key={g}>
                    <div className="border-t border-[var(--st-line)] px-4 pb-1 pt-3 text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--st-hint)]">{GROUP_LABELS[g]}</div>
                    {rows.map((s) => (
                      <div key={s.id} className="grid gap-2 px-4 py-2.5 md:grid-cols-[minmax(0,1fr)_200px_190px] md:items-start md:gap-4">
                        <div className="min-w-0">
                          <div className="text-[14px] font-medium text-[var(--st-ink)]">{s.name}</div>
                          {s.note && <p className="mt-0.5 max-w-[65ch] text-[13px] leading-[1.45] text-[var(--st-ink2)]">{s.note}</p>}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {s.waivers.length === 0 ? <span className="text-[13px] text-[var(--st-ink2)]">Non-waiver</span> : s.waivers.map((w) => (
                            <span key={w} title={WAIVER_NAMES[w]} className="st-mono rounded-md bg-[var(--st-canvas)] px-1.5 py-0.5 text-[12.5px] text-[var(--st-ink)] ring-1 ring-inset ring-[var(--st-line)]">{w}</span>
                          ))}
                        </div>
                        <div><Pill tone={s.planningTrack === "245D.071" ? "ok" : "neutral"}>{planningLabel(s.planningTrack)}</Pill></div>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </SplitRow>
        );
      })}
    </>
  );
}
