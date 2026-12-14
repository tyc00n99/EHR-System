import { redirect } from "next/navigation";
import { requireAbility } from "@/lib/auth";

/**
 * Admin tasks moved into Compliance as Note Audit Flags (Dec 14, 2026). Old links and bookmarks
 * (`/tasks?task=…&tab=resolved`) keep working: their task and tab ride along to the new view.
 */
export default async function TasksPage({ searchParams }: { searchParams: Promise<{ tab?: string; task?: string }> }) {
  await requireAbility("review");
  const sp = await searchParams;
  const q = new URLSearchParams({ view: "notes" });
  if (sp.tab === "resolved") q.set("tab", "resolved");
  if (typeof sp.task === "string" && /^[0-9a-f-]{36}$/i.test(sp.task)) q.set("task", sp.task);
  redirect(`/compliance?${q}`);
}
