import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requireUser } from "@/lib/auth";
import { serviceTypeLabel } from "@/lib/hcpcs";
import { ClaimButton } from "./claim-button";

export const metadata = { title: "Open shift" };

/**
 * A first-to-claim shift offer, as the caregiver it was sent to sees it (Dec 12, 2026). Only a
 * caregiver the offer names can open it; the office sees who claimed it on the schedule.
 */
export default async function OfferPage({ params }: PageProps<"/offers/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await getDb();
  const { shiftOffers, shifts, people, serviceAgreements } = schema;
  const [row] = await db
    .select({ offer: shiftOffers, startAt: shifts.startAt, endAt: shifts.endAt, pf: people.firstName, pl: people.lastName, code: serviceAgreements.serviceCode, mods: serviceAgreements.modifiers })
    .from(shiftOffers).innerJoin(shifts, eq(shifts.id, shiftOffers.shiftId)).innerJoin(people, eq(people.id, shifts.personId)).innerJoin(serviceAgreements, eq(serviceAgreements.id, shifts.serviceAgreementId))
    .where(eq(shiftOffers.id, id)).limit(1);
  if (!row || !user.staffId || !row.offer.offeredStaffIds.includes(user.staffId)) notFound();

  const tz = "America/Chicago";
  const day = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: tz }).format(row.startAt);
  const t = (d: Date) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }).format(d);
  const o = row.offer;
  const mine = o.claimedByStaffId === user.staffId;
  const closed = o.status !== "open" || o.expiresAt <= new Date();

  return (
    <div className="mx-auto w-full max-w-md px-4 py-10">
      <div className="rounded-2xl bg-white p-6 shadow-card">
        <div className="text-[12px] font-semibold uppercase tracking-[0.06em] text-muted">Open shift</div>
        <h1 className="mt-1 text-[26px]">{row.pf} {row.pl}</h1>
        <p className="mt-2 text-[15px] text-text">{day}</p>
        <p className="text-[15px] text-text [font-variant-numeric:tabular-nums]">{t(row.startAt)}–{t(row.endAt)}, {serviceTypeLabel(row.code, row.mods)}</p>
        <div className="mt-6">
          {mine ? <p className="text-[15px] font-semibold text-ok">This shift is yours.</p>
            : o.status === "claimed" ? <p className="text-[15px] text-muted">Someone else claimed this shift first.</p>
            : closed ? <p className="text-[15px] text-muted">This offer has closed.</p>
            : <ClaimButton offerId={o.id} />}
        </div>
        <Link href="/" className="mt-6 inline-block text-[14px] text-clay-text underline-offset-2 hover:underline">Back to today</Link>
      </div>
    </div>
  );
}
