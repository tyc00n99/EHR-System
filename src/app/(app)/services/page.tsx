import { redirect } from "next/navigation";

/** The 245D services catalog lives in Settings now (Dec 14, 2026). */
export default function ServicesPage() {
  redirect("/settings?tab=services");
}
