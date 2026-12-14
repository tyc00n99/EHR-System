"use client";

import { Dialog } from "@base-ui/react/dialog";
import { MapPin, Plus } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { SERVICE_TYPES } from "@/lib/services";
import { createSiteInSettings, toggleProgram } from "../../sites/actions";
import { F, GreenButton, Pill, QuietButton, SelectInput, TextInput, cx } from "../ui";

const TYPE_LABEL = { office: "Office", community_residential: "Community residential setting", day_services: "Day services facility", in_home: "In-home services" } as const;

type Site = { id: string; name: string; type: keyof typeof TYPE_LABEL; licenseNumber: string | null; address1: string | null; city: string | null; zip: string | null; programs: { id: string; name: string; serviceTypeId: string; active: boolean }[] };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Settings, Sites & programs (Dec 14, 2026, Tycoon's screenshot 2): one row per site, its summary in a
 * 220px column and its programs in a card beside it. Pause and Resume act in place with an Undo toast;
 * New site opens a drawer over the page; Manage still opens /sites/[id].
 */
export function SitesPane({ sites, clients }: { sites: Site[]; clients: Record<string, string[]> }) {
  const programs = sites.flatMap((s) => s.programs);
  const active = programs.filter((p) => p.active).length;
  return (
    <section id="sites-list" className="scroll-mt-24">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--st-line)] py-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="st-mono inline-flex h-8 items-center rounded-full px-3 text-[14px] text-[var(--st-ink)] ring-1 ring-inset ring-[var(--st-line2)]">{plural(sites.length, "site")}</span>
          {programs.length > 0 && <span className="st-mono inline-flex h-8 items-center rounded-full bg-[var(--st-green-soft)] px-3 text-[14px] text-[var(--st-green)] ring-1 ring-inset ring-[var(--st-ok-ring)]">{active} of {programs.length} {programs.length === 1 ? "program" : "programs"} active</span>}
        </div>
        <NewSiteDrawer />
      </div>
      {sites.length === 0 ? (
        <div className="mt-6 rounded-xl bg-[var(--st-canvas)] px-4 py-6 text-center ring-1 ring-inset ring-[var(--st-line)]">
          <div className="text-[14px] font-medium text-[var(--st-ink)]">No sites yet</div>
          <p className="mx-auto mt-1 max-w-[65ch] text-[13.5px] text-[var(--st-ink2)]">Add the office or setting your license covers, then the programs that run there.</p>
        </div>
      ) : sites.map((s, i) => <SiteRow key={s.id} site={s} clients={clients[s.id] ?? []} last={i === sites.length - 1} />)}
    </section>
  );
}

function SiteRow({ site: s, clients, last }: { site: Site; clients: string[]; last: boolean }) {
  const shown = clients.slice(0, 3).join(", ") + (clients.length > 3 ? `, +${clients.length - 3}` : "");
  return (
    <div className={cx("grid gap-4 py-6 md:grid-cols-[220px_minmax(0,1fr)] md:gap-8", !last && "border-b border-[var(--st-line)]")}>
      <div className="min-w-0">
        <div className="text-[16px] font-semibold text-[var(--st-ink)]">{s.name}</div>
        <div className="mt-1 text-[14px] text-[var(--st-ink2)]">{TYPE_LABEL[s.type]}</div>
        {s.licenseNumber && <div className="mt-1 text-[14px] text-[var(--st-hint)]">License <span className="st-mono text-[var(--st-ink)]">{s.licenseNumber}</span></div>}
        <div className="mt-2">
          <span className="st-mono inline-flex min-h-6 items-center rounded-full bg-[var(--st-canvas)] px-2.5 py-0.5 text-[13px] text-[var(--st-ink2)] ring-1 ring-inset ring-[var(--st-line)]">
            {clients.length ? `${plural(clients.length, "active client")} (${shown})` : "No active clients"}
          </span>
        </div>
        {s.address1 && <div className="mt-2.5 flex items-start gap-1.5 text-[14px] text-[var(--st-ink2)]"><MapPin size={15} aria-hidden className="mt-[3px] shrink-0 text-[var(--st-hint)]" /><span>{s.address1}{s.city ? `, ${s.city}` : ""}{s.zip ? ` ${s.zip}` : ""}</span></div>}
        <Link href={`/sites/${s.id}`} className="mt-3 inline-block text-[14px] font-medium text-[var(--st-green)] underline-offset-2 hover:underline">Manage site details</Link>
      </div>
      <div className="min-w-0 self-start overflow-hidden rounded-xl bg-[var(--st-canvas)] ring-1 ring-inset ring-[var(--st-line)]">
        {s.programs.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <p className="text-[14px] text-[var(--st-ink2)]">No programs at this site yet.</p>
            <Link href={`/sites/${s.id}`} className="text-[14px] font-medium text-[var(--st-green)]">Add a program</Link>
          </div>
        ) : s.programs.map((p, i) => <ProgramRow key={p.id} program={p} siteId={s.id} first={i === 0} />)}
      </div>
    </div>
  );
}

function ProgramRow({ program: p, siteId, first }: { program: Site["programs"][number]; siteId: string; first: boolean }) {
  const [pending, start] = useTransition();
  const t = SERVICE_TYPES.find((x) => x.id === p.serviceTypeId);
  const set = (active: boolean, undoable: boolean) => start(async () => {
    try {
      await toggleProgram(p.id, siteId, active);
      if (undoable) toast(active ? `${p.name} resumed` : `${p.name} paused`, { action: { label: "Undo", onClick: () => set(!active, false) } });
    } catch {
      toast.error("That did not save. Try again.");
    }
  });
  return (
    <div className={cx("flex items-center justify-between gap-3 px-5 py-3.5", !first && "border-t border-[var(--st-line)]")}>
      <div className="min-w-0">
        <div className={cx("text-[15px] font-semibold", p.active ? "text-[var(--st-ink)]" : "text-[var(--st-hint)]")}>{p.name}</div>
        {t && t.name !== p.name && <div className="mt-0.5 text-[14px] text-[var(--st-ink2)]">{t.name}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {!p.active && <Pill tone="warn">Paused</Pill>}
        {t && <Pill tone={t.category === "intensive" ? "ok" : "neutral"}>{t.category === "intensive" ? "Intensive" : "Basic"}</Pill>}
        <QuietButton type="button" disabled={pending} onClick={() => set(!p.active, true)} className="st-press h-8 px-3" aria-label={`${p.active ? "Pause" : "Resume"} ${p.name}`}>{p.active ? "Pause" : "Resume"}</QuietButton>
      </div>
    </div>
  );
}

const SITE_TYPES = Object.keys(TYPE_LABEL) as (keyof typeof TYPE_LABEL)[];

function NewSiteDrawer() {
  const [open, setOpen] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const submit = (fd: FormData) => start(async () => {
    const r = await createSiteInSettings(fd);
    if (r.ok) { setErrors({}); setOpen(false); toast.success(`${String(fd.get("name") ?? "Site")} added`); return; }
    setErrors(r.errors ?? { _: r.message ?? "That did not save." });
  });
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) setErrors({}); }}>
      <Dialog.Trigger render={<GreenButton type="button" className="st-press" />}><Plus size={16} aria-hidden /> New site</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="st-veil fixed inset-0 z-50 bg-[rgba(26,24,22,0.28)]" />
        <Dialog.Popup className="st-drawer fixed inset-y-0 right-0 z-50 flex w-full max-w-[460px] flex-col bg-[var(--st-sheet)] shadow-[-16px_0_40px_rgba(26,24,22,0.12)] outline-none">
          <form action={submit} className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-start justify-between gap-4 border-b border-[var(--st-line)] px-6 pb-4 pt-5">
              <div>
                <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--st-green)]">245D site</div>
                <Dialog.Title className="mt-1 text-[20px] font-semibold text-[var(--st-ink)]">New site and program</Dialog.Title>
              </div>
              <Dialog.Close render={<button type="button" className="st-press h-8 rounded-lg px-2.5 text-[13px] text-[var(--st-ink2)] ring-1 ring-inset ring-[var(--st-line2)]" />}>Esc</Dialog.Close>
            </div>
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
              <F label="Site name" error={errors.name}><TextInput name="name" required autoFocus /></F>
              <F label="Setting classification" error={errors.type}>
                <SelectInput name="type" defaultValue="in_home">{SITE_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}</SelectInput>
              </F>
              <F label="245D site license number" error={errors.licenseNumber}><TextInput name="licenseNumber" className="st-mono" /></F>
              <F label="Street address" error={errors.address1}><TextInput name="address1" autoComplete="street-address" /></F>
              <div className="grid grid-cols-[minmax(0,1fr)_72px_110px] gap-3">
                <F label="City" error={errors.city}><TextInput name="city" /></F>
                <F label="State" error={errors.state}><TextInput name="state" defaultValue="MN" maxLength={2} /></F>
                <F label="ZIP" error={errors.zip}><TextInput name="zip" inputMode="numeric" className="st-mono" /></F>
              </div>
              <F label="Initial 245D program" hint="Optional. More programs can be added from the site later." error={errors.serviceTypeId}>
                <SelectInput name="serviceTypeId" defaultValue="">
                  <option value="">None for now</option>
                  {SERVICE_TYPES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </SelectInput>
              </F>
              {errors._ && <p className="text-[13px] text-[var(--st-danger)]">{errors._}</p>}
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-[var(--st-line)] bg-[var(--st-canvas)] px-6 py-4">
              <Dialog.Close render={<QuietButton type="button" className="st-press" />}>Cancel</Dialog.Close>
              <GreenButton type="submit" disabled={pending} className="st-press">{pending ? "Saving…" : "Save site"}</GreenButton>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
