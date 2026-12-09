import Link from "next/link";
import { cookies } from "next/headers";
import { getOrganization, listAgreementsWithUsage } from "@/db/queries";
import { requireAbility } from "@/lib/auth";
import { codeWithModifiers, serviceShort } from "@/lib/note-fields";
import { scheduleColors } from "@/lib/schedule-colors";
import { Icon } from "@/components/icons";
import { listCancellationReasons } from "../actions";
import { CalendarSettings, CancellationReasons, EventTypes, OrientationSetting, SettingsRow } from "./settings-panels";

export const metadata = { title: "Schedule settings" };

/**
 * Schedule settings as one stacked sheet (Dec 9, 2026, the user's mockup): a "‹ Schedule" pill and
 * the title with Save changes, then three groups down one column. Calendar hours and days, the
 * authorized event types (read from the clients' active service agreements, not editable here),
 * the cancellation reasons as removable chips, and the eligibility guardrail switch.
 */
export default async function ScheduleSettingsPage() {
  await requireAbility("schedule");
  const [org, agreements, reasons, jar] = await Promise.all([getOrganization(), listAgreementsWithUsage(), listCancellationReasons(), cookies()]);

  const byKey = new Map<string, { code: string; modifiers: string[]; label: string; clients: Set<string> }>();
  for (const a of agreements) {
    if (a.agreement.status !== "active") continue;
    const key = codeWithModifiers(a.agreement.serviceCode, a.agreement.modifiers);
    if (!byKey.has(key)) byKey.set(key, { code: a.agreement.serviceCode, modifiers: a.agreement.modifiers, label: serviceShort(a.agreement.serviceCode, a.agreement.modifiers, { ratio: true }), clients: new Set() });
    byKey.get(key)!.clients.add(a.agreement.personId);
  }
  const services = [...byKey.values()]
    .map((s) => ({ code: s.code, key: codeWithModifiers(s.code, s.modifiers), label: s.label, clients: s.clients.size }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const colors = scheduleColors(services);
  const view = jar.get("ehr.schedule.view")?.value;

  return (
    <div className="mx-auto w-full max-w-[1060px] px-6 py-6">
      <header className="mb-6 flex items-center gap-4">
        <Link href="/scheduling" className="flex h-10 items-center gap-1 rounded-lg bg-[#f8fafc] px-3.5 text-[14.5px] font-medium text-text-strong hover:bg-hover">
          <Icon.chevronLeft size={15} />Schedule
        </Link>
        <h1 className="mr-auto text-[28px] leading-none">Schedule settings</h1>
        <button form="calendar-settings" className="flex h-10 items-center rounded-lg bg-primary px-4 text-[14.5px] font-medium text-primary-foreground hover:bg-primary-hover">Save changes</button>
      </header>

      <SettingsRow title="Calendar hours & days" hint="Default visible window on weekly grids">
        <CalendarSettings
          startHour={org?.scheduleStartHour ?? 6}
          endHour={org?.scheduleEndHour ?? 21}
          days={org?.scheduleDays ?? [0, 1, 2, 3, 4, 5, 6]}
          defaultView={view === "daily" || view === "monthly" ? view : "weekly"}
        />
      </SettingsRow>

      <SettingsRow title="Authorized event types" hint="Colors and labels derived from active authorizations. Read only.">
        <EventTypes services={services.map((x) => ({ ...x, color: colors.get(x.key) }))} />
      </SettingsRow>

      <SettingsRow title="Cancellation reasons" hint="Shown when canceling a shift">
        <CancellationReasons reasons={reasons.map((r) => ({ id: r.id, label: r.label, active: r.active }))} />
      </SettingsRow>

      <SettingsRow title="Eligibility guardrail" hint="Checked on every shift before it publishes" last>
        <OrientationSetting blocks={org?.orientationBlocksScheduling ?? true} />
      </SettingsRow>

    </div>
  );
}
