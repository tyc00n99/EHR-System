import { redirect } from "next/navigation";
import { requireAbility } from "@/lib/auth";

/** The audit log lives in Settings now (Dec 14, 2026). */
export default async function AuditPage() {
  await requireAbility("settings");
  redirect("/settings?tab=audit");
}
