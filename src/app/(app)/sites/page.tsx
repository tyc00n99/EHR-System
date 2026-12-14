import { redirect } from "next/navigation";
import { requireAbility } from "@/lib/auth";

/** Sites & programs lives in Settings now (Dec 14, 2026); /sites/new and /sites/[id] stay where they are. */
export default async function SitesPage() {
  await requireAbility("manage_sites");
  redirect("/settings?tab=sites");
}
