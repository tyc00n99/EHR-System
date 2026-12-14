import { redirect } from "next/navigation";

/** `/payroll` is a short door to the Payroll page; the period carries over. */
export default async function PayrollShortcut({ searchParams }: PageProps<"/payroll">) {
  const sp = await searchParams;
  const period = typeof sp.period === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.period) ? `?period=${sp.period}` : "";
  redirect(`/reports/payroll${period}`);
}
