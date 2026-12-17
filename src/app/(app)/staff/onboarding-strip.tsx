"use client";

import "./onboarding-strip.css";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Check, Copy, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { cx, Input, Select } from "@/components/kit";
import { endsNextDay, fullHour } from "@/lib/onboarding-application";
import { DateInput } from "@/components/date-input";
import { RoundedQr } from "@/components/rounded-qr";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { fmtDuration } from "@/lib/onboarding";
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
          <StripActions count={rows.length} panel={panel} qrOpen={qrOpen}
            onInvite={() => toggle("invite")}
            onReview={() => toggle("review")}
            onScan={() => { setPanel(null); setQrOpen(true); }} />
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

      {canManage && <ScanModal open={qrOpen} onOpenChange={setQrOpen} url={kioskUrl} orgName={orgName} busy={busy} onCreate={createKiosk}
        onKiosk={() => { setQrOpen(false); setKiosk(true); }} />}
      {kioskUrl && <KioskOverlay open={kiosk} onOpenChange={setKiosk} url={kioskUrl} orgName={orgName} />}
      {approving?.packetId && <ApproveDialog packetId={approving.packetId} today={today} onClose={(done) => { setApproving(null); if (done) router.refresh(); }} />}
    </section>
  );
}

const ICON = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
const CloseIcon = () => <svg {...ICON} strokeWidth={1.8}><path d="M4 4l8 8M12 4l-8 8" /></svg>;
const OpenIcon = () => <svg {...ICON} width={14} height={14} strokeWidth={1.8}><path d="M5 11 11 5M6 5h5v5" /></svg>;
const ExpandIcon = () => <svg {...ICON} width={14} height={14} strokeWidth={1.8}><path d="M10 2.5h3.5V6M6 13.5H2.5V10M13.5 2.5 9.25 6.75M2.5 13.5l4.25-4.25" /></svg>;

/**
 * Scan to join (Dec 17, 2026, Tycoon's "onboarding QR and portal" mockup): a centred card over a
 * frosted page. The QR is the only way the link is shown; no URL text and no copy control, so a
 * stranger at the counter cannot read it off the screen.
 */
function ScanModal({ open, onOpenChange, url, orgName, busy, onCreate, onKiosk }: {
  open: boolean; onOpenChange: (o: boolean) => void; url: string | null; orgName: string; busy: boolean; onCreate: () => void; onKiosk: () => void;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className="onbx onbx-scrim fixed inset-0 z-50" />
        <DialogPrimitive.Popup aria-describedby="onbx-scan-sub"
          className="onbx onbx-card fixed inset-0 z-50 m-auto h-fit w-[calc(100%-2rem)] max-w-[388px] rounded-[24px] bg-white px-7 pb-6 pt-5 outline-none">
          <div className="flex items-center justify-between gap-3">
            <span className="truncate text-[0.8125rem] font-medium text-[#8C857D]">{orgName}</span>
            <DialogPrimitive.Close aria-label="Close" className="onbx-press onbx-ghost -mr-2 grid size-9 shrink-0 place-items-center rounded-full text-[#68625A]"><CloseIcon /></DialogPrimitive.Close>
          </div>
          <DialogPrimitive.Title render={<div />} className="onbx-serif mt-2 text-center text-[1.5rem] leading-[1.15] text-[#1A1816]">Scan to begin onboarding</DialogPrimitive.Title>
          <DialogPrimitive.Description id="onbx-scan-sub" className="onbx-muted mx-auto mt-2 max-w-[270px] text-center text-[0.875rem] leading-snug text-[#68625A]">
            Point your phone camera here to start on your own device.
          </DialogPrimitive.Description>
          {url ? (
            <>
              <div className="my-6 flex justify-center">
                <RoundedQr value={url} label="Onboarding QR code" className="block size-[212px]" />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <a href={url} target="_blank" rel="noopener noreferrer"
                  className="onbx-btn inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[#ECEBE9] bg-white text-[0.8125rem] font-medium text-[#1A1816]"><OpenIcon />Open link</a>
                <button type="button" onClick={onKiosk}
                  className="onbx-press onbx-dark inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#231F1D] text-[0.8125rem] font-medium text-white"><ExpandIcon />Full-screen kiosk</button>
              </div>
            </>
          ) : (
            <div className="mt-6 rounded-2xl bg-[#FAFAF9] px-4 py-5 text-center">
              <p className="onbx-muted text-[0.8125rem] text-[#68625A]">The walk-in code is one QR anyone can scan to start their own application. It stays the same for a year.</p>
              <button type="button" onClick={onCreate} disabled={busy} className="onbx-press onbx-dark mt-3 inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#231F1D] px-4 text-[0.8125rem] font-medium text-white">
                {busy && <Loader2 className="size-3.5 animate-spin" />}Create the walk-in code
              </button>
            </div>
          )}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** The front-desk view: full-bleed white, one large code, nothing else a stranger could read. */
function KioskOverlay({ open, onOpenChange, url, orgName }: { open: boolean; onOpenChange: (o: boolean) => void; url: string; orgName: string }) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Popup className="onbx onbx-kiosk fixed inset-0 z-[60] flex flex-col bg-white outline-none">
          <KioskBody url={url} orgName={orgName}
            close={<DialogPrimitive.Close className="onbx-btn inline-flex h-9 items-center gap-1.5 rounded-full border border-[#ECEBE9] bg-white px-3.5 text-[0.8125rem] font-medium text-[#1A1816]"><CloseIcon />Exit kiosk</DialogPrimitive.Close>}
            title={(t) => <DialogPrimitive.Title render={<div />} className="onbx-serif mt-3 text-[2.25rem] leading-[1.08] text-[#1A1816] sm:text-[2.625rem]">{t}</DialogPrimitive.Title>} />
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function KioskBody({ url, orgName, close, title }: { url: string; orgName: string; close: ReactNode; title?: (t: string) => ReactNode }) {
  const heading = "Scan to begin onboarding";
  return (
    <>
      <div className="flex justify-end gap-2 p-4 sm:p-6">
        <a href={url} target="_blank" rel="noopener noreferrer"
          className="onbx-btn inline-flex h-9 items-center gap-1.5 rounded-full border border-[#ECEBE9] bg-white px-3.5 text-[0.8125rem] font-medium text-[#1A1816]"><OpenIcon />Open link</a>
        {close}
      </div>
      <div className="flex flex-1 flex-col items-center justify-center px-6 pb-16 text-center">
        <p className="text-[0.75rem] font-semibold uppercase tracking-[0.08em] text-[#8C857D]">{orgName}</p>
        {title ? title(heading) : <h1 className="onbx-serif mt-3 text-[2.25rem] leading-[1.08] text-[#1A1816] sm:text-[2.625rem]">{heading}</h1>}
        <p className="onbx-muted mt-3 max-w-[380px] text-[1rem] text-[#68625A]">Open your phone camera and point it at the code below.</p>
        <div className="my-10"><RoundedQr value={url} label="Onboarding QR code" className="block size-[272px]" /></div>
      </div>
    </>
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
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2 text-[0.8125rem]">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-[#1A1816]">{r.name}</span>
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

const GENDERS = [
  { value: "female", label: "Female" }, { value: "male", label: "Male" }, { value: "nonbinary", label: "Nonbinary" },
  { value: "other", label: "Other" }, { value: "undisclosed", label: "Prefer not to say" },
] as const;
const DAY_SHORT: Record<string, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };
const fmtStamp = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <><dt className="text-[#68625A]">{label}</dt><dd className="min-w-0 break-words">{children}</dd></>;
}

function ApproveDialog({ packetId, today, onClose }: { packetId: string; today: string; onClose: (done: boolean) => void }) {
  const [summary, setSummary] = useState<PacketSummary | null | undefined>(undefined);
  const [title, setTitle] = useState("Direct support professional");
  const [hireDate, setHireDate] = useState(today);
  const [payRate, setPayRate] = useState("");
  const [idKind, setIdKind] = useState<"npi" | "umpi" | null>(null);
  const [idNumber, setIdNumber] = useState<string | null>(null);
  const [gender, setGender] = useState("");
  const [ssn, setSsn] = useState("");
  const [busy, start] = useTransition();
  useEffect(() => {
    let live = true;
    void packetSummary(packetId).then((r) => { if (live) setSummary(r); }, () => { if (live) setSummary(null); });
    return () => { live = false; };
  }, [packetId]);
  const s = summary;
  // The applicant's own UMPI / NPI fills the field until the office types over it.
  const kind = idKind ?? s?.umpiOrNpiKind ?? "umpi";
  const number = idNumber ?? s?.umpiOrNpi ?? "";
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(false); }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] w-[min(94vw,600px)] overflow-y-auto sm:max-w-none">
        <DialogTitle>Approve & Activate</DialogTitle>
        <DialogDescription>Creates the team member from their application and files both IDs in their personnel record.</DialogDescription>
        {s === undefined ? (
          <p className="flex items-center gap-2 py-6 text-[13.5px] text-[#68625A]"><Loader2 className="size-4 animate-spin" />Opening the application</p>
        ) : s === null ? (
          <p className="py-6 text-[13.5px] text-[#A62B2B]">That application was not found.</p>
        ) : (
          <div className="mt-1 space-y-4">
            <dl className="grid grid-cols-[130px_minmax(0,1fr)] gap-x-3 gap-y-1.5 rounded-[12px] bg-[#F6F6F7] px-4 py-3 text-[13.5px]">
              <Row label="Name"><span className="font-medium">{s.name}</span></Row>
              <Row label="Born"><span className="tabular-nums">{s.dob}</span></Row>
              <Row label="Address">{s.address}</Row>
              <Row label="Phone"><span className="tabular-nums">{s.phone}</span>{s.email ? `, ${s.email}` : ""}</Row>
              {s.formVersion >= 2 ? (
                <>
                  <Row label="Can start"><span className="tabular-nums">{s.earliestStartDate ?? "Not given"}</span>{s.targetHours ? `, ${s.targetHours}` : ""}</Row>
                  <Row label="Weekly hours">
                    {s.weeklyAvailability?.some((d) => d.enabled) ? (
                      <ul className="space-y-0.5 tabular-nums">
                        {s.weeklyAvailability.filter((d) => d.enabled).map((d) => (
                          <li key={d.day}>{DAY_SHORT[d.day] ?? d.day} {fullHour(d.startHour)} to {fullHour(d.endHour)}{endsNextDay(d.startHour, d.endHour) ? " (next day)" : ""}</li>
                        ))}
                        {s.availabilityLine && <li className="text-[#68625A]">{s.availabilityLine.totalHours} hrs/wk open</li>}
                      </ul>
                    ) : "None given"}
                  </Row>
                  <Row label="Driver">{s.hasValidLicenseAndVehicle ? "Valid MN license and insured vehicle" : "No vehicle listed"}</Row>
                  <Row label="UMPI / NPI"><span className="tabular-nums">{s.umpiOrNpi ? `${s.umpiOrNpi} (${s.umpiOrNpiKind === "npi" ? "NPI" : "UMPI"})` : "Not given"}</span></Row>
                  <Row label="IDs">
                    {s.ids.length ? (
                      <span className="flex flex-wrap gap-x-3 gap-y-1">
                        {s.ids.map((d) => <a key={d.kind} href={d.href} target="_blank" rel="noopener noreferrer" className="font-medium text-[#8F3F29] hover:underline">{d.label}</a>)}
                      </span>
                    ) : "None uploaded"}
                  </Row>
                  <Row label="Other names">{s.knownByOtherName ? s.otherNames.filter(Boolean).join(", ") || "Yes, none listed" : "None"}</Row>
                  <Row label="Lived elsewhere">
                    {s.livedOutOfState5Yrs && s.priorStateResidences.length ? (
                      <ul className="space-y-0.5">{s.priorStateResidences.map((r, i) => <li key={i}>{r.address}, {r.stateCode} <span className="tabular-nums">{r.fromYear} to {r.toYear}</span></li>)}</ul>
                    ) : "Minnesota only, last 5 years"}
                  </Row>
                  <Row label="Background study">{s.bgStudyConsentAt ? `Authorized ${fmtStamp(s.bgStudyConsentAt)}` : "Not authorized"}</Row>
                  <Row label="Signed">{s.signedAt ? `${s.signatureType === "draw" ? "Drawn" : "Typed"} signature, ${fmtStamp(s.signedAt)}` : "Not signed"}</Row>
                </>
              ) : (
                <>
                  <Row label="SSN"><span className="tabular-nums">ends in {s.ssnLast4}</span></Row>
                  <Row label="NETStudy 2.0"><span className="tabular-nums">submitted {s.netstudySubmittedOn}</span></Row>
                  <Row label="Statement">signed by {s.ackSignedName}</Row>
                  <Row label="Files">{s.files.join(", ")}</Row>
                </>
              )}
            </dl>
            <div className="grid grid-cols-2 gap-3">
              <label className="col-span-2 block text-[13px] font-medium text-[#68625A]">Job title<Input className="mt-1" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
              <div className="text-[13px] font-medium text-[#68625A]">Hire date<DateInput className="mt-1" value={hireDate} onChange={(e) => setHireDate(e.target.value)} aria-label="Hire date" /></div>
              <label className="block text-[13px] font-medium text-[#68625A]">Pay rate (per hour)<Input className="mt-1 tabular-nums" value={payRate} onChange={(e) => setPayRate(e.target.value)} inputMode="decimal" placeholder="18.50" /></label>
              {s.needsGender && (
                <label className="block text-[13px] font-medium text-[#68625A]">Gender (as on their ID)
                  <Select className="mt-1" value={gender} onChange={(e) => setGender(e.target.value)}>
                    <option value="">Choose</option>
                    {GENDERS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
                  </Select>
                </label>
              )}
              {s.needsSsn && (
                <label className="block text-[13px] font-medium text-[#68625A]">Social Security number
                  <Input className="mt-1 tabular-nums" value={ssn} onChange={(e) => setSsn(e.target.value)} inputMode="numeric" autoComplete="off" placeholder="From their SSN card" />
                </label>
              )}
              <div className="col-span-2">
                <p className="mb-1.5 text-[13px] font-medium text-[#68625A]">Rendering provider ID</p>
                <div className="grid grid-cols-[140px_minmax(0,1fr)] gap-2">
                  <Segmented options={[{ key: "umpi", label: "UMPI" }, { key: "npi", label: "NPI" }]} index={kind === "umpi" ? 0 : 1} onPick={(k) => setIdKind(k as "npi" | "umpi")} />
                  <Input value={number} onChange={(e) => setIdNumber(e.target.value)} placeholder={kind === "npi" ? "10 digits" : "10 characters"} className="tabular-nums" />
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <button type="button" disabled={busy} className="tap-press text-[13px] font-medium text-[#A62B2B]"
                onClick={() => start(async () => { const r = await declineOnboardingPacket(packetId); if ("error" in r) toast.error(r.error); else { toast.success("Application declined."); onClose(true); } })}>Decline application</button>
              <div className="flex gap-2">
                <button type="button" className="ux-btn tap-press" onClick={() => onClose(false)}>Cancel</button>
                <button type="button" disabled={busy} className="ux-btn ux-btn-primary tap-press"
                  onClick={() => start(async () => {
                    const r = await approveOnboardingPacket({
                      packetId, title, hireDate, payRate, idKind: kind, idNumber: number,
                      gender: s.needsGender && gender ? (gender as (typeof GENDERS)[number]["value"]) : undefined,
                      ssn: s.needsSsn ? ssn : undefined,
                    });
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
