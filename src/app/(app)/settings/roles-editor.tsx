"use client";

import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ABILITIES, ABILITY_KEYS, DEFAULTS, ROLE_LABELS, resolveAbilities, type Ability } from "@/lib/abilities";
import { saveRoleAbilities } from "./actions";
import { useDirty } from "./dirty";
import { FormNote, GreenButton, QuietButton, SplitRow, cx } from "./ui";

type Grants = { supervisor: Ability[]; dsp: Ability[] };

/**
 * Settings → Roles (Sept 28, 2026; matrix look Dec 14, 2026): what a Supervisor and a Direct support
 * login may do, one tick per ability. Administrator is shown locked: an agency must never be able to
 * lock itself out. One Save writes everything through `saveRoleAbilities` (audited).
 */
export function RolesEditor({ overrides }: { overrides: { role: string; ability: string; allowed: boolean }[] }) {
  const router = useRouter();
  const loaded = useMemo<Grants>(() => ({ supervisor: resolveAbilities("supervisor", overrides), dsp: resolveAbilities("dsp", overrides) }), [overrides]);
  const [grants, setGrants] = useState<Grants>(loaded);
  const base = loaded;
  const [state, submit, pending] = useActionState(saveRoleAbilities, {});
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) { toast.success(state.message ?? "Roles saved."); router.refresh(); }
    else if (state.message && !state.errors) toast.error(state.message);
  }, [state, router]);

  const changes = (["supervisor", "dsp"] as const).reduce((n, r) => n + ABILITY_KEYS.filter((a) => base[r].includes(a) !== grants[r].includes(a)).length, 0);
  useDirty("roles", "Roles & Permissions", changes, () => form.current?.requestSubmit(), () => setGrants(base));

  const toggle = (role: "supervisor" | "dsp", key: Ability) => setGrants((g) => ({ ...g, [role]: g[role].includes(key) ? g[role].filter((k) => k !== key) : [...g[role], key] }));
  const total = ABILITY_KEYS.length;

  return (
    <form ref={form} action={submit}>
      <input type="hidden" name="grants" value={JSON.stringify(grants)} />
      <SplitRow id="roles-matrix" title="Role Abilities" description="Administrator retains every ability so an agency can never lock itself out." last wide>
        <div className="flex flex-wrap gap-2">
          <span className="inline-flex h-7 items-center rounded-full px-3 text-[13px] font-medium text-[var(--st-ink)] ring-1 ring-inset ring-[var(--st-line2)]">Admin <span className="st-mono ml-1">{total}/{total}</span></span>
          <span className="inline-flex h-7 items-center rounded-full bg-[var(--st-green-soft)] px-3 text-[13px] font-medium text-[var(--st-green)]">Supervisor <span className="st-mono ml-1">{grants.supervisor.length}/{total}</span></span>
          <span className="inline-flex h-7 items-center rounded-full px-3 text-[13px] font-medium text-[var(--st-ink)] ring-1 ring-inset ring-[var(--st-line2)]">Direct support <span className="st-mono ml-1">{grants.dsp.length}/{total}</span></span>
        </div>
        <div className="relative mt-4 overflow-x-auto">
          <div className="min-w-[520px]">
            <div className="grid grid-cols-[minmax(0,1fr)_84px_96px_96px] items-end gap-x-2 border-b border-[var(--st-line)] pb-2.5 text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[var(--st-ink2)]">
              <span>Ability</span><span className="text-center">Admin</span><span className="text-center">{ROLE_LABELS.supervisor}</span><span className="text-center">{ROLE_LABELS.dsp}</span>
            </div>
            {ABILITIES.map((a) => (
              <div key={a.key} className="grid grid-cols-[minmax(0,1fr)_84px_96px_96px] items-center gap-x-2 border-b border-[var(--st-line)] py-3">
                <div className="min-w-0">
                  <div className="text-[14.5px] font-medium text-[var(--st-ink)]">{a.label}</div>
                  <div className="max-w-[65ch] text-[13px] leading-[1.45] text-[var(--st-ink2)]">{a.description}</div>
                </div>
                <div className="flex justify-center" title="Administrators can do everything"><Tick on locked /></div>
                {(["supervisor", "dsp"] as const).map((role) => {
                  const on = grants[role].includes(a.key);
                  return (
                    <div key={role} className="flex justify-center">
                      <button type="button" role="checkbox" aria-checked={on} onClick={() => toggle(role, a.key)} aria-label={`${ROLE_LABELS[role]}: ${a.label}`} className="rounded-md p-1.5 transition-[background-color,transform] duration-150 hover:bg-[var(--st-canvas)] active:scale-[0.96]">
                        <Tick on={on} changed={base[role].includes(a.key) !== on} />
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <p className="mt-4 max-w-[65ch] text-[13px] text-[var(--st-ink2)]">Everyone with a caregiver record can clock in and write notes for their assigned clients, that is not a setting.</p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <GreenButton type="submit" disabled={pending}>{pending ? "Saving…" : "Save role changes"}</GreenButton>
          <QuietButton type="button" onClick={() => setGrants({ supervisor: [...DEFAULTS.supervisor], dsp: [...DEFAULTS.dsp] })}>Reset defaults</QuietButton>
          <FormNote state={state} />
        </div>
      </SplitRow>
    </form>
  );
}

function Tick({ on, locked, changed }: { on: boolean; locked?: boolean; changed?: boolean }) {
  return (
    <span className={cx("inline-flex size-[22px] items-center justify-center rounded-md border-[1.5px] transition-colors duration-150",
      on ? (locked ? "border-[var(--st-ink2)] bg-[var(--st-ink2)]" : "border-[var(--st-green)] bg-[var(--st-green)]") : "border-[var(--st-line2)] bg-[var(--st-sheet)]",
      changed && "ring-2 ring-[var(--st-warn-soft)] ring-offset-1")}>
      {on && <Check size={14} strokeWidth={2.5} className="text-white" />}
    </span>
  );
}
