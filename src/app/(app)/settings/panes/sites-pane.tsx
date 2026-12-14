import { ChevronRight, MapPin, Plus } from "lucide-react";
import Link from "next/link";
import { getServiceType } from "@/lib/services";
import { Pill, SplitRow } from "../ui";

const cx = (...p: (string | false | null | undefined)[]) => p.filter(Boolean).join(" ");

const TYPE_LABEL = { office: "Office", community_residential: "Community residential setting", day_services: "Day services facility", in_home: "In-home services" } as const;

type Site = { id: string; name: string; type: keyof typeof TYPE_LABEL; licenseNumber: string | null; address1: string | null; city: string | null; zip: string | null; programs: { id: string; name: string; serviceTypeId: string; active: boolean }[] };

const NEW_SITE = "inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--st-green)] px-3.5 text-[13.5px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[var(--st-green-hover)] active:scale-[0.97]";

/** Settings, Sites & programs (Dec 14, 2026): the old /sites page in the split sheet. Editing still opens /sites/[id]. */
export function SitesPane({ sites }: { sites: Site[] }) {
  const programs = sites.reduce((n, s) => n + s.programs.length, 0);
  return (
    <>
      <SplitRow id="sites-list" wide last title="Sites and programs" action={<Link href="/sites/new" className={NEW_SITE}><Plus size={15} /> New site</Link>}
        description={<>{sites.length} {sites.length === 1 ? "site" : "sites"}, {programs} {programs === 1 ? "program" : "programs"}.</>}>
        {sites.length === 0 ? (
          <div className="rounded-xl bg-[var(--st-canvas)] px-4 py-6 text-center ring-1 ring-inset ring-[var(--st-line)]">
            <div className="text-[14px] font-medium text-[var(--st-ink)]">No sites yet</div>
            <p className="mt-1 text-[13.5px] text-[var(--st-ink2)]">Add the office or setting your license covers, then the programs that run there.</p>
          </div>
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {sites.map((s) => (
              <div key={s.id} className="min-w-0 overflow-hidden rounded-xl ring-1 ring-inset ring-[var(--st-line)]">
                <Link href={`/sites/${s.id}`} className="group flex items-start gap-3 bg-[var(--st-canvas)] px-4 py-3 transition-[background-color] duration-150 hover:bg-[var(--st-rail)]">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14.5px] font-semibold text-[var(--st-ink)]">{s.name}</div>
                    <div className="mt-0.5 truncate text-[13px] text-[var(--st-ink2)]">{TYPE_LABEL[s.type]}{s.licenseNumber ? <>, License <span className="st-mono">{s.licenseNumber}</span></> : null}</div>
                    {s.address1 && <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[13px] text-[var(--st-ink2)]"><MapPin size={13} className="shrink-0 text-[var(--st-hint)]" /><span className="truncate">{s.address1}, {s.city} {s.zip}</span></div>}
                  </div>
                  <span className="mt-0.5 inline-flex shrink-0 items-center gap-0.5 text-[13px] font-medium text-[var(--st-ink2)] group-hover:text-[var(--st-ink)]">Manage <ChevronRight size={14} /></span>
                </Link>
                {s.programs.length === 0 ? <p className="px-4 py-3 text-[13px] text-[var(--st-ink2)]">No programs at this site.</p> : (
                  <ul>
                    {s.programs.map((p) => {
                      const t = getServiceType(p.serviceTypeId);
                      return (
                        <li key={p.id} className="flex items-center justify-between gap-3 border-t border-[var(--st-line)] px-4 py-2.5">
                          <div className="min-w-0">
                            <div className={cx("truncate text-[14px] font-medium", p.active ? "text-[var(--st-ink)]" : "text-[var(--st-hint)] line-through")}>{p.name}</div>
                            <div className="truncate text-[13px] text-[var(--st-ink2)]">{t.name}</div>
                          </div>
                          <Pill tone={t.category === "intensive" ? "ok" : "neutral"}>{t.category === "intensive" ? "Intensive" : "Basic"}</Pill>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}
      </SplitRow>
    </>
  );
}
