"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Check, Copy, Loader2, Maximize2, Plus, QrCode, X } from "lucide-react";
import { toast } from "sonner";
import { cx, Input } from "@/components/kit";
import { DateInput } from "@/components/date-input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { LINK_DAYS, ONBOARDING_LANGUAGES, STEPS, fmtDuration, onboardingLanguage, type OnboardingLang } from "@/lib/onboarding";
import type { PipelineRow } from "@/lib/onboarding-server";
import {
  approveOnboardingPacket, createOnboardingInvite, declineOnboardingPacket, kioskInvite, packetSummary, revokeOnboardingLink, type PacketSummary,
} from "./onboarding-actions";

/**
 * Active Mobile Self-Onboarding Links (Dec 14, 2026): the strip above the Team table. One row per
 * caregiver on their way in, a four-segment bar for ID, credentials, statement and pay, and Approve
 * & Activate once a packet is sent. Beside it, the walk-in QR card for the office desk.
 */

const STEP_LABEL = { id: "ID", credentials: "Credentials", ack: "Statement", pay: "W-4 and deposit" } as const;
const fmtDay = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric" }).format(new Date(iso));

export function OnboardingStrip({ rows, medianHours, kioskUrl, kioskQr, canManage, today }: {
  rows: PipelineRow[];
  medianHours: number | null;
  kioskUrl: string | null;
  kioskQr: string | null;
  canManage: boolean;
  today: string;
}) {
  const router = useRouter();
  const [inviting, setInviting] = useState(false);
  const [approving, setApproving] = useState<PipelineRow | null>(null);
  const [busy, start] = useTransition();
  const submitted = rows.filter((r) => r.status === "submitted").length;

  function copyKiosk() {
    start(async () => {
      const r = kioskUrl ? { url: kioskUrl } : await kioskInvite();
      if ("error" in r) { toast.error(r.error); return; }
      await navigator.clipboard.writeText(r.url).catch(() => undefined);
      toast.success("Walk-in link copied. Anyone who opens it starts their own packet.");
      if (!kioskUrl) router.refresh();
    });
  }

  return (
    <section className="mb-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]" aria-label="Mobile self-onboarding">
      <div className="rounded-[16px] bg-white p-5 shadow-card">
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
          <div className="min-w-0">
            <h2 role="heading" aria-level={2} className="text-[15px] font-semibold text-[#1A1816]">Active Mobile Self-Onboarding Links</h2>
            <p className="mt-0.5 text-[13px] text-[#68625A]">
              <span className="tabular-nums">{rows.length}</span> in progress{submitted > 0 && <>, <span className="tabular-nums font-medium text-[#1A1816]">{submitted}</span> ready to approve</>}
              {medianHours !== null && <>. Median completion <span className="tabular-nums font-medium text-[#1A1816]">{fmtDuration(medianHours)}</span></>}
            </p>
          </div>
          {canManage && (
            <div className="ml-auto flex flex-wrap gap-2">
              <button type="button" onClick={copyKiosk} disabled={busy} className="ux-btn tap-press">
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Copy className="size-4" />}Copy generic invite URL
              </button>
              <button type="button" onClick={() => setInviting(true)} className="ux-btn ux-btn-primary tap-press"><Plus className="size-4" />New mobile invite</button>
            </div>
          )}
        </div>

        {rows.length === 0 ? (
          <p className="mt-5 rounded-[12px] bg-[#F6F6F7] px-4 py-3.5 text-[13.5px] text-[#68625A]">No one is onboarding right now. Send a mobile invite, or put the walk-in QR code on the office desk.</p>
        ) : (
          <ul className="mt-4 space-y-1">
            {rows.map((r) => (
              <li key={r.packetId ?? r.linkId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 rounded-[12px] px-3 py-2.5 hover:bg-[#F6F6F7] sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto]">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-[14px] font-medium text-[#1A1816]">{r.name}</span>
                  {r.language && <span className="shrink-0 rounded-[5px] bg-[#F6F6F7] px-1.5 py-px text-[10.5px] font-semibold tracking-[0.05em] text-[#68625A]" title={onboardingLanguage(r.language).nativeLabel}>{onboardingLanguage(r.language).badge}</span>}
                  {r.kind === "kiosk" && <span className="shrink-0 text-[12px] text-[#8C857D]">Walk-in</span>}
                </div>
                <div className="order-3 col-span-2 flex min-w-0 items-center gap-3 sm:order-none sm:col-span-1">
                  <div className="flex w-full max-w-[220px] gap-1" aria-label={`${STEPS.filter((s) => r.done[s]).length} of 4 steps done`}>
                    {STEPS.map((s) => <span key={s} title={STEP_LABEL[s]} className={cx("onb-seg h-1.5 flex-1 rounded-full", r.done[s] ? "bg-[#2F6B4F]" : "bg-[#ECEAE6]")} />)}
                  </div>
                  <span className="shrink-0 text-[12.5px] tabular-nums text-[#68625A]">
                    {r.status === "waiting" ? "Not opened" : r.status === "submitted" ? "Ready" : `${STEPS.filter((s) => r.done[s]).length} of 4`}
                  </span>
                </div>
                <div className="flex items-center justify-end gap-2">
                  {r.status === "submitted" && canManage ? (
                    <button type="button" onClick={() => setApproving(r)} className="tap-press inline-flex h-8 items-center gap-1.5 rounded-full bg-[#231F1D] px-3.5 text-[13px] font-semibold text-white">
                      <Check className="size-3.5" strokeWidth={2.5} />Approve & Activate
                    </button>
                  ) : (
                    <span className="text-[12.5px] tabular-nums text-[#8C857D]">Ends {fmtDay(r.expiresAt)}</span>
                  )}
                  {canManage && r.kind === "personal" && r.status !== "submitted" && (
                    <button type="button" aria-label={`Turn off ${r.name}'s link`} title="Turn off this link"
                      onClick={() => start(async () => { const x = await revokeOnboardingLink(r.linkId); if ("error" in x) toast.error(x.error); else { toast.success("Link turned off."); router.refresh(); } })}
                      className="tap-press grid size-7 place-items-center rounded-full text-[#8C857D] hover:bg-white hover:text-[#1A1816]"><X className="size-3.5" /></button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <WalkInCard url={kioskUrl} qr={kioskQr} canManage={canManage} busy={busy} onCreate={copyKiosk} />

      {inviting && <InviteDialog onClose={() => { setInviting(false); router.refresh(); }} />}
      {approving?.packetId && <ApproveDialog packetId={approving.packetId} today={today} onClose={(done) => { setApproving(null); if (done) router.refresh(); }} />}
    </section>
  );
}

function WalkInCard({ url, qr, canManage, busy, onCreate }: { url: string | null; qr: string | null; canManage: boolean; busy: boolean; onCreate: () => void }) {
  return (
    <div className="flex flex-col rounded-[16px] bg-white p-5 shadow-card">
      <h2 role="heading" aria-level={2} className="text-[15px] font-semibold text-[#1A1816]">Walk-In Office QR</h2>
      <p className="mt-0.5 text-[13px] text-[#68625A]">New hires scan it at the desk and start on their own phone.</p>
      <div className="mt-4 grid flex-1 place-items-center rounded-[12px] bg-[#F6F6F7] p-4">
        {qr ? <div className="size-[140px] [&>svg]:size-full" aria-label="Walk-in onboarding QR code" role="img" dangerouslySetInnerHTML={{ __html: qr }} />
          : <span className="grid size-[140px] place-items-center text-[#C9C4BC]"><QrCode className="size-14" strokeWidth={1.4} /></span>}
      </div>
      {url ? (
        <Link href="/staff/kiosk" target="_blank" className="ux-btn tap-press mt-3 justify-center"><Maximize2 className="size-4" />Open Desk Kiosk View</Link>
      ) : canManage ? (
        <button type="button" onClick={onCreate} disabled={busy} className="ux-btn tap-press mt-3 justify-center">Create the walk-in QR</button>
      ) : null}
    </div>
  );
}

function InviteDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [lang, setLang] = useState<OnboardingLang>("en");
  const [days, setDays] = useState<number>(7);
  const [made, setMade] = useState<{ url: string; expiresAt: string } | null>(null);
  const [busy, start] = useTransition();
  const langIdx = ONBOARDING_LANGUAGES.findIndex((l) => l.code === lang);
  const dayIdx = LINK_DAYS.indexOf(days as (typeof LINK_DAYS)[number]);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="w-[min(94vw,460px)] sm:max-w-none">
        <DialogTitle>New mobile invite</DialogTitle>
        <DialogDescription>A private link the caregiver opens on their phone. It opens in the language you pick; they can change it on the first screen.</DialogDescription>
        {made ? (
          <div className="mt-2 space-y-3">
            <div className="rounded-[12px] bg-[#EBF4EF] px-4 py-3">
              <p className="text-[13px] font-medium text-[#2F6B4F]">Link ready. It works until {fmtDay(made.expiresAt)}.</p>
              <p className="mt-1 break-all text-[12.5px] text-[#1A1816]">{made.url}</p>
            </div>
            <p className="text-[12.5px] text-[#68625A]">Text it to the caregiver yourself. EVVora shows it only this once.</p>
            <div className="flex justify-end gap-2">
              <button type="button" className="ux-btn tap-press" onClick={onClose}>Done</button>
              <button type="button" className="ux-btn ux-btn-primary tap-press" onClick={() => { void navigator.clipboard.writeText(made.url).then(() => toast.success("Link copied.")); }}><Copy className="size-4" />Copy link</button>
            </div>
          </div>
        ) : (
          <div className="mt-2 space-y-4">
            <label className="block text-[13px] font-medium text-[#68625A]">Caregiver name (for your list)<Input className="mt-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="Fadumo Hassan" /></label>
            <label className="block text-[13px] font-medium text-[#68625A]">Mobile phone (optional)<Input className="mt-1" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></label>
            <div>
              <p className="mb-1.5 text-[13px] font-medium text-[#68625A]">Language</p>
              <Segmented options={ONBOARDING_LANGUAGES.map((l) => ({ key: l.code, label: l.nativeLabel }))} index={langIdx} onPick={(k) => setLang(k as OnboardingLang)} />
            </div>
            <div>
              <p className="mb-1.5 text-[13px] font-medium text-[#68625A]">Link stays open</p>
              <Segmented options={LINK_DAYS.map((d) => ({ key: String(d), label: `${d} days` }))} index={dayIdx} onPick={(k) => setDays(Number(k))} />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" className="ux-btn tap-press" onClick={onClose}>Cancel</button>
              <button type="button" disabled={busy} className="ux-btn ux-btn-primary tap-press"
                onClick={() => start(async () => { const r = await createOnboardingInvite({ inviteeName: name, inviteePhone: phone, language: lang, days }); if ("error" in r) toast.error(r.error); else setMade(r); })}>
                {busy && <Loader2 className="size-4 animate-spin" />}Create link
              </button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A segmented control whose white thumb glides to the chosen option. */
function Segmented({ options, index, onPick }: { options: { key: string; label: string }[]; index: number; onPick: (k: string) => void }) {
  return (
    <div role="radiogroup" className="relative grid rounded-full bg-[#F6F6F7] p-[3px]" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      <span aria-hidden className="seg-glide" style={{ width: `calc((100% - 6px) / ${options.length})`, transform: `translateX(calc(${Math.max(0, index)} * 100% + 3px))` }} />
      {options.map((o, i) => (
        <button key={o.key} type="button" role="radio" aria-checked={i === index} onClick={() => onPick(o.key)}
          className={cx("tap-press relative z-[1] h-8 truncate rounded-full px-2 text-[13px] font-medium", i === index ? "text-[#1A1816]" : "text-[#68625A]")}>{o.label}</button>
      ))}
    </div>
  );
}

function ApproveDialog({ packetId, today, onClose }: { packetId: string; today: string; onClose: (done: boolean) => void }) {
  const [summary, setSummary] = useState<PacketSummary | null | undefined>(undefined);
  const [title, setTitle] = useState("Direct support professional");
  const [hireDate, setHireDate] = useState(today);
  const [payRate, setPayRate] = useState("");
  const [idKind, setIdKind] = useState<"npi" | "umpi">("umpi");
  const [idNumber, setIdNumber] = useState("");
  const [busy, start] = useTransition();
  useEffect(() => {
    let live = true;
    void packetSummary(packetId).then((r) => { if (live) setSummary(r); }, () => { if (live) setSummary(null); });
    return () => { live = false; };
  }, [packetId]);
  const s = summary;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(false); }}>
      <DialogContent className="w-[min(94vw,560px)] sm:max-w-none">
        <DialogTitle>Approve & Activate</DialogTitle>
        <DialogDescription>Creates the team member from their packet and files every document in their personnel record.</DialogDescription>
        {s === undefined ? (
          <p className="flex items-center gap-2 py-6 text-[13.5px] text-[#68625A]"><Loader2 className="size-4 animate-spin" />Opening the packet</p>
        ) : s === null ? (
          <p className="py-6 text-[13.5px] text-[#A62B2B]">That packet was not found.</p>
        ) : (
          <div className="mt-1 space-y-4">
            <dl className="grid grid-cols-[120px_minmax(0,1fr)] gap-x-3 gap-y-1.5 rounded-[12px] bg-[#F6F6F7] px-4 py-3 text-[13.5px]">
              <dt className="text-[#68625A]">Name</dt><dd className="font-medium">{s.name}</dd>
              <dt className="text-[#68625A]">Born</dt><dd className="tabular-nums">{s.dob}</dd>
              <dt className="text-[#68625A]">Address</dt><dd>{s.address}</dd>
              <dt className="text-[#68625A]">Phone</dt><dd className="tabular-nums">{s.phone}</dd>
              <dt className="text-[#68625A]">Language</dt><dd>{onboardingLanguage(s.language).nativeLabel}</dd>
              <dt className="text-[#68625A]">SSN</dt><dd className="tabular-nums">ends in {s.ssnLast4}</dd>
              <dt className="text-[#68625A]">Deposit</dt><dd className="tabular-nums">{s.bankType} ending {s.bankLast4}</dd>
              <dt className="text-[#68625A]">NETStudy 2.0</dt><dd className="tabular-nums">submitted {s.netstudySubmittedOn}</dd>
              <dt className="text-[#68625A]">Statement</dt><dd>signed by {s.ackSignedName}</dd>
              <dt className="text-[#68625A]">Files</dt><dd>{s.files.join(", ")}</dd>
            </dl>
            <div className="grid grid-cols-2 gap-3">
              <label className="col-span-2 block text-[13px] font-medium text-[#68625A]">Job title<Input className="mt-1" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
              <div className="text-[13px] font-medium text-[#68625A]">Hire date<DateInput className="mt-1" value={hireDate} onChange={(e) => setHireDate(e.target.value)} aria-label="Hire date" /></div>
              <label className="block text-[13px] font-medium text-[#68625A]">Pay rate (per hour)<Input className="mt-1 tabular-nums" value={payRate} onChange={(e) => setPayRate(e.target.value)} inputMode="decimal" placeholder="18.50" /></label>
              <div className="col-span-2">
                <p className="mb-1.5 text-[13px] font-medium text-[#68625A]">Rendering provider ID</p>
                <div className="grid grid-cols-[140px_minmax(0,1fr)] gap-2">
                  <Segmented options={[{ key: "umpi", label: "UMPI" }, { key: "npi", label: "NPI" }]} index={idKind === "umpi" ? 0 : 1} onPick={(k) => setIdKind(k as "npi" | "umpi")} />
                  <Input value={idNumber} onChange={(e) => setIdNumber(e.target.value)} placeholder={idKind === "npi" ? "10 digits" : "10 characters"} className="tabular-nums" />
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <button type="button" disabled={busy} className="tap-press text-[13px] font-medium text-[#A62B2B]"
                onClick={() => start(async () => { const r = await declineOnboardingPacket(packetId); if ("error" in r) toast.error(r.error); else { toast.success("Packet declined."); onClose(true); } })}>Decline packet</button>
              <div className="flex gap-2">
                <button type="button" className="ux-btn tap-press" onClick={() => onClose(false)}>Cancel</button>
                <button type="button" disabled={busy} className="ux-btn ux-btn-primary tap-press"
                  onClick={() => start(async () => {
                    const r = await approveOnboardingPacket({ packetId, title, hireDate, payRate, idKind, idNumber });
                    if ("error" in r) { toast.error(r.error); return; }
                    toast.success(`${s.name} is on the team.`);
                    onClose(true);
                  })}>
                  {busy && <Loader2 className="size-4 animate-spin" />}Approve & Activate
                </button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
