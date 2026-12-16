"use client";

import "./onboarding-strip.css";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Check, Copy, Loader2, Maximize2, X } from "lucide-react";
import { toast } from "sonner";
import { cx, Input } from "@/components/kit";
import { DateInput } from "@/components/date-input";
import { RoundedQr } from "@/components/rounded-qr";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { fmtDuration, onboardingLanguage } from "@/lib/onboarding";
import { rowProgress } from "@/lib/onboarding-strip";
import type { PipelineRow } from "@/lib/onboarding-server";
import {
  approveOnboardingPacket, declineOnboardingPacket, kioskInvite, packetSummary, resendOnboardingInvite, revokeOnboardingLink, sendOnboardingInvite,
  type InviteSent, type PacketSummary,
} from "./onboarding-actions";
import { StripActions, StripSummary, type StripPanel } from "./onboarding-strip-view";

/**
 * Mobile self-onboarding on the Team page (Dec 16, 2026, Tycoon's "Scan to join" spec): one 44px
 * strip in place of the two tall cards. Send invite and Review open inline under it; Scan to join
 * opens the walk-in pass, whose QR is the real matrix drawn as rounded dots.
 */

const fmtDay = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric" }).format(new Date(iso));
const shortUrl = (url: string) => url.replace(/^https?:\/\//, "");

export function OnboardingStrip({ rows, medianHours, kioskUrl, orgName, canManage, today }: {
  rows: PipelineRow[];
  medianHours: number | null;
  kioskUrl: string | null;
  orgName: string;
  canManage: boolean;
  today: string;
}) {
  const router = useRouter();
  const [panel, setPanel] = useState<StripPanel>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [kiosk, setKiosk] = useState(false);
  const [approving, setApproving] = useState<PipelineRow | null>(null);
  const [busy, start] = useTransition();
  const anchor = useRef<HTMLDivElement>(null);
  const focusScan = () => anchor.current?.querySelector<HTMLElement>("[data-scan-to-join]")?.focus();

  // Esc and a click outside close the pass. Esc hands focus back to Scan to join.
  useEffect(() => {
    if (!qrOpen) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setQrOpen(false);
      focusScan();
    };
    const down = (e: PointerEvent) => { if (anchor.current && !anchor.current.contains(e.target as Node)) setQrOpen(false); };
    document.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", down);
    return () => { document.removeEventListener("keydown", key, true); document.removeEventListener("pointerdown", down); };
  }, [qrOpen]);

  function toggle(p: Exclude<StripPanel, null>) {
    setQrOpen(false);
    setPanel((cur) => (cur === p ? null : p));
  }

  function createKiosk() {
    start(async () => {
      const r = await kioskInvite();
      if ("error" in r) { toast.error(r.error); return; }
      router.refresh();
    });
  }

  return (
    <section className="onbx onbx-strip mb-4 rounded-[11px] border border-[#ECEBE9] bg-[#FAFAF9] px-4 py-2" aria-label="Mobile self-onboarding">
      <div className="flex min-h-[28px] flex-wrap items-center justify-between gap-2.5">
        <StripSummary rows={rows} />
        {canManage && (
          <div ref={anchor} className="relative">
            <StripActions count={rows.length} panel={panel} qrOpen={qrOpen}
              onInvite={() => toggle("invite")}
              onReview={() => toggle("review")}
              onScan={() => { setPanel(null); setQrOpen((o) => !o); }} />
            <PassPopover open={qrOpen} url={kioskUrl} busy={busy} onCreate={createKiosk}
              onClose={() => { setQrOpen(false); focusScan(); }}
              onKiosk={() => { setQrOpen(false); setKiosk(true); }} />
          </div>
        )}
      </div>

      {canManage && (
        <div id="onbx-invite" className="onbx-expand" data-open={panel === "invite"} inert={panel !== "invite"}>
          <div><InviteForm open={panel === "invite"} onDone={() => router.refresh()} /></div>
        </div>
      )}
      {rows.length > 0 && (
        <div id="onbx-review" className="onbx-expand" data-open={panel === "review"} inert={panel !== "review"}>
          <div>
            <ul className="mt-2.5 divide-y divide-[#ECEBE9] border-t border-[#ECEBE9] pt-1">
              {rows.map((r) => <ReviewRow key={r.packetId ?? r.linkId} row={r} canManage={canManage} onApprove={() => setApproving(r)} onChanged={() => router.refresh()} />)}
            </ul>
            {medianHours !== null && (
              <p className="onbx-muted pb-1 pt-1.5 text-[12px] text-[#8C857D]">Median time to finish a packet: <span className="tabular-nums">{fmtDuration(medianHours)}</span></p>
            )}
          </div>
        </div>
      )}

      {kioskUrl && <KioskWindow open={kiosk} onOpenChange={setKiosk} url={kioskUrl} orgName={orgName} />}
      {approving?.packetId && <ApproveDialog packetId={approving.packetId} today={today} onClose={(done) => { setApproving(null); if (done) router.refresh(); }} />}
    </section>
  );
}

function PassPopover({ open, url, busy, onCreate, onClose, onKiosk }: {
  open: boolean; url: string | null; busy: boolean; onCreate: () => void; onClose: () => void; onKiosk: () => void;
}) {
  return (
    <div id="onbx-pass" role="dialog" aria-label="Walk-in onboarding pass" aria-hidden={!open} inert={!open} data-open={open}
      className="onbx-pop onbx-strip absolute right-0 top-[calc(100%+8px)] z-40 w-[312px] max-w-[calc(100vw-2.5rem)] rounded-[16px] border border-[#ECEBE9] bg-white p-4 shadow-[0_2px_6px_rgba(24,22,21,0.06),0_18px_40px_rgba(24,22,21,0.14)]">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-[0.875rem] font-semibold text-[#1A1816]">Walk-in onboarding pass</div>
          <div className="onbx-muted text-[0.75rem] text-[#68625A]">New hires scan with camera to start on their phone</div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close (Esc)" title="Close (Esc)"
          className="onbx-press -mr-1 -mt-1 grid size-7 shrink-0 place-items-center rounded-full text-[#8C857D] hover:text-[#1A1816]"><X className="size-4" /></button>
      </div>
      {url ? (
        <>
          <div className="mt-3.5 flex flex-col items-center rounded-[14px] border border-[#F2F1F0] bg-[#FAFAF9] px-5 py-4">
            <div className="rounded-[12px] bg-white p-3 shadow-[0_1px_3px_rgba(24,22,21,0.06),0_0_0_1px_rgba(24,22,21,0.04)]">
              <RoundedQr value={url} label="Walk-in onboarding QR code" className="block size-[168px]" />
            </div>
            <div className="onbx-copy onbx-muted mt-2.5 max-w-full break-all text-center text-[12px] tabular-nums text-[#68625A]">{shortUrl(url)}</div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <CopyButton url={url} />
            <button type="button" onClick={onKiosk} className="onbx-press flex h-9 items-center justify-center gap-1.5 rounded-[9px] bg-[#231F1D] text-[0.8125rem] font-medium text-white">
              <Maximize2 className="size-3.5" />Desk Kiosk
            </button>
          </div>
        </>
      ) : (
        <div className="mt-3.5 rounded-[14px] bg-[#FAFAF9] px-4 py-5 text-center">
          <p className="onbx-muted text-[0.8125rem] text-[#68625A]">The walk-in pass is one QR code anyone can scan to start their own packet. It stays the same for a year.</p>
          <button type="button" onClick={onCreate} disabled={busy} className="onbx-press mt-3 inline-flex h-9 items-center gap-1.5 rounded-[9px] bg-[#231F1D] px-3.5 text-[0.8125rem] font-medium text-white">
            {busy && <Loader2 className="size-3.5 animate-spin" />}Create the walk-in pass
          </button>
        </div>
      )}
    </div>
  );
}

function CopyButton({ url }: { url: string }) {
  const [copied, setCopied] = useState(0);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(0), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <button type="button" aria-live="polite"
      onClick={() => {
        void navigator.clipboard.writeText(url).then(
          () => { setCopied((n) => n + 1); toast.success("Walk-in link copied. Anyone who opens it starts their own packet."); },
          () => toast.error("Could not copy. Select the link and copy it."),
        );
      }}
      className="onbx-btn flex h-9 items-center justify-center gap-1.5 rounded-[9px] border border-[#ECEBE9] bg-white text-[0.8125rem] font-medium text-[#1A1816]">
      {copied ? (
        <span key={copied} className="onbx-swap inline-flex items-center gap-1.5 text-[#24573F]"><Check className="size-3.5" strokeWidth={2.4} />Copied</span>
      ) : (
        <span className="inline-flex items-center gap-1.5"><Copy className="size-3.5" />Copy link</span>
      )}
    </button>
  );
}

function KioskWindow({ open, onOpenChange, url, orgName }: { open: boolean; onOpenChange: (o: boolean) => void; url: string; orgName: string }) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className="onbx onbx-backdrop fixed inset-0 z-50" />
        <DialogPrimitive.Popup className="onbx onbx-modal fixed inset-0 z-50 m-auto flex h-fit w-[min(100%-2rem,440px)] flex-col items-center rounded-[20px] border border-[#ECEBE9] bg-white p-7 text-center shadow-[0_24px_60px_rgba(24,22,21,0.22)] outline-none">
          <div className="flex w-full items-center justify-between gap-3">
            <span className="truncate text-[0.8125rem] font-medium text-[#68625A]">{orgName}</span>
            <DialogPrimitive.Close className="onbx-btn shrink-0 rounded-[7px] border border-[#ECEBE9] px-2.5 py-1 text-[12px] font-medium text-[#68625A]">Esc</DialogPrimitive.Close>
          </div>
          <DialogPrimitive.Title render={<div />} className="mt-5 font-display text-[1.5rem] leading-tight text-[#1A1816]" style={{ color: "#1A1816" }}>Scan to begin onboarding</DialogPrimitive.Title>
          <DialogPrimitive.Description className="onbx-muted mt-1 text-[0.8125rem] text-[#68625A]">Point your phone camera here to start on your own device. English, Soomaali, Hmoob, Español.</DialogPrimitive.Description>
          <div className="mt-5 rounded-[18px] border border-[#ECEBE9] bg-white p-5 shadow-[0_2px_10px_rgba(24,22,21,0.05)]">
            <RoundedQr value={url} label="Walk-in onboarding QR code" className="block size-[min(64vw,260px)]" />
          </div>
          <div className="onbx-copy mt-4 max-w-full break-all rounded-full bg-[#F6F5F3] px-3 py-1 text-[12px] tabular-nums text-[#68625A]">{shortUrl(url)}</div>
          <Link href="/staff/kiosk" target="_blank" className="mt-4 text-[0.8125rem] font-medium text-[#8F3F29] hover:underline">Open full screen for the front desk</Link>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function InviteForm({ open, onDone }: { open: boolean; onDone: () => void }) {
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [sent, setSent] = useState<InviteSent | null>(null);
  const [busy, start] = useTransition();
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) nameRef.current?.focus({ preventScroll: true }); }, [open]);
  return (
    <div className="mt-2.5 border-t border-[#ECEBE9] pt-2.5">
      <form className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await sendOnboardingInvite({ name, contact });
            if ("error" in r) { toast.error(r.error); return; }
            setSent(r);
            if (r.delivered) toast.success(r.delivered === "sms" ? `Invite texted to ${name}.` : `Invite emailed to ${name}.`);
            setName(""); setContact("");
            onDone();
          });
        }}>
        <input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} required autoComplete="off" aria-label="Full name" placeholder="Full name (e.g. Fatima Nur)"
          className="onbx-field h-9 min-w-[180px] flex-1 rounded-[8px] border border-[#ECEBE9] bg-white px-2.5 text-base text-[#1A1816] outline-none placeholder:text-[#8C857D] focus:border-[#B85A3F] sm:text-[0.8125rem]" />
        <input value={contact} onChange={(e) => setContact(e.target.value)} required autoComplete="off" aria-label="Phone or email" placeholder="Phone or email"
          className="onbx-field h-9 min-w-[180px] flex-1 rounded-[8px] border border-[#ECEBE9] bg-white px-2.5 text-base text-[#1A1816] outline-none placeholder:text-[#8C857D] focus:border-[#B85A3F] sm:text-[0.8125rem]" />
        <button type="submit" disabled={busy} className="onbx-press inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[#231F1D] px-3.5 text-[0.8125rem] font-medium text-white">
          {busy && <Loader2 className="size-3.5 animate-spin" />}Send SMS / email link
        </button>
      </form>
      {sent && !sent.delivered && <LinkOnce sent={sent} />}
    </div>
  );
}

/** Shown when the link could not be texted or emailed: the URL is never stored, so this is the one copy. */
function LinkOnce({ sent }: { sent: InviteSent }) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-[9px] bg-white px-3 py-2 text-[12.5px]">
      <span className="text-[#9A5B13]">{sent.reason ?? "Not sent."} Copy the link and send it yourself; EVVora shows it only this once.</span>
      <span className="onbx-copy min-w-0 flex-1 break-all tabular-nums text-[#1A1816]">{sent.url}</span>
      <button type="button" onClick={() => { void navigator.clipboard.writeText(sent.url).then(() => toast.success("Link copied.")); }}
        className="onbx-btn inline-flex h-7 items-center gap-1 rounded-[7px] border border-[#ECEBE9] bg-white px-2.5 font-medium text-[#1A1816]"><Copy className="size-3.5" />Copy</button>
    </div>
  );
}

function ReviewRow({ row: r, canManage, onApprove, onChanged }: { row: PipelineRow; canManage: boolean; onApprove: () => void; onChanged: () => void }) {
  const [busy, start] = useTransition();
  const { pct, step } = rowProgress(r);
  const lang = r.language ? onboardingLanguage(r.language) : null;
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2 text-[0.8125rem]">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-[#1A1816]">{r.name}</span>
          {lang && <span className="rounded-[5px] bg-[#F1EFEC] px-1.5 py-px text-[12px] font-semibold tracking-[0.04em] text-[#68625A]" title={lang.nativeLabel}>{lang.badge}</span>}
          <span className="onbx-muted text-[12px] text-[#8C857D]">{r.kind === "kiosk" ? "Walk-in" : "Sent"} {fmtDay(r.createdAt)}</span>
        </div>
        <div className="onbx-muted text-[12px] text-[#68625A]">{step}</div>
      </div>
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2" aria-label={`${pct}% done`}>
          <div className="h-1.5 w-20 overflow-hidden rounded-full bg-[#ECEBE9]">
            <div className="onbx-bar h-full rounded-full bg-[#24573F]" style={{ transform: `scaleX(${Math.max(0.05, pct / 100)})` }} />
          </div>
          <span className="w-9 text-right text-[12px] font-medium tabular-nums text-[#1A1816]">{pct}%</span>
        </div>
        {canManage && r.status === "submitted" && r.packetId ? (
          <button type="button" onClick={onApprove} className="onbx-press inline-flex h-7 items-center gap-1.5 rounded-full bg-[#231F1D] px-3 text-[12.5px] font-semibold text-white">
            <Check className="size-3.5" strokeWidth={2.5} />Approve & Activate
          </button>
        ) : canManage && r.kind === "personal" ? (
          <>
            <button type="button" disabled={busy} className="onbx-press inline-flex items-center gap-1 font-medium text-[#8F3F29] hover:underline"
              onClick={() => start(async () => {
                const x = await resendOnboardingInvite(r.linkId);
                if ("error" in x) { toast.error(x.error); return; }
                if (x.delivered) toast.success(`New link texted to ${r.name}. The old one no longer works.`);
                else toast.message(`New link for ${r.name}. The old one no longer works.`, {
                  description: x.reason, duration: 15000,
                  action: { label: "Copy link", onClick: () => { void navigator.clipboard.writeText(x.url); } },
                });
                onChanged();
              })}>
              {busy && <Loader2 className="size-3 animate-spin" />}Resend →
            </button>
            <button type="button" aria-label={`Turn off ${r.name}'s link`} title="Turn off this link" disabled={busy}
              onClick={() => start(async () => { const x = await revokeOnboardingLink(r.linkId); if ("error" in x) toast.error(x.error); else { toast.success("Link turned off."); onChanged(); } })}
              className="onbx-press grid size-7 place-items-center rounded-full text-[#8C857D] hover:bg-white hover:text-[#1A1816]"><X className="size-3.5" /></button>
          </>
        ) : null}
      </div>
    </li>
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
