"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Icon } from "@/components/icons";
import { MarginSection } from "@/components/chart";
import { Rule } from "@/components/rule";
import { cx } from "@/components/kit";
import { revealClientCode, setClientCode } from "../actions";

/**
 * The client's signing code.
 *
 * The code is hidden until someone asks for it, because it is the control that stops a caregiver
 * signing a note on the client's behalf. Asking is allowed — the client forgets, and staff have to
 * read it out — but every look is written to the audit log, so "who saw this code" is answerable.
 */
export function ClientCodePanel({
  personId, hasCode, setAt, rotatesOn, notRotating, sentAt, sentTo, phone, consent, manage, layout, children,
}: {
  personId: string; hasCode: boolean; setAt: string | null; rotatesOn: string | null;
  /** Why the weekly job will not replace this code (texting off, no phone, no consent), when it will not. */
  notRotating?: string | null;
  sentAt: string | null; sentTo: string | null; phone: string | null; consent: boolean; manage: boolean;
  /** "line": the margin-labelled row. "row": one compact row for the Overview's Details list (Dec 9, 2026). */
  layout?: "line" | "row" | "card" | "verification";
  /** "verification": the Face ID row drawn under the signing code. */
  children?: React.ReactNode;
}) {
  const [code, setCode] = useState<string>();
  const [fresh, setFresh] = useState(false);
  const [pending, start] = useTransition();

  const generate = () => {
    if (hasCode && !confirm("Generate a new code? The old one stops working immediately.")) return;
    start(async () => {
      const r = await setClientCode(personId);
      if (r.code) { setCode(r.code); setFresh(true); }
      if (r.texted) toast.success("New code texted to the client.");
      else if (r.message) toast.message(r.message);
      if (r.referenceError) toast.error("The code works, but it could not be saved for later reference. Read it out now.");
    });
  };

  const reveal = () => {
    if (code) { setCode(undefined); setFresh(false); return; }
    start(async () => {
      const r = await revealClientCode(personId);
      if (r.code) setCode(r.code);
      else if (r.message) toast.error(r.message);
    });
  };

  const delivery = sentAt
    ? { tone: "ok" as const, text: `Texted to ${sentTo} on ${sentAt}.` }
    : !phone
      ? { tone: "warn" as const, text: "No mobile number on file, so this has to be read to the client." }
      : !consent
        ? { tone: "warn" as const, text: "The client has not agreed to receive texts, so this has to be read to them." }
        : { tone: "warn" as const, text: "Texting is not switched on yet, so this has to be read to the client." };

  const generateBtn = manage && (
    <button type="button" onClick={generate} disabled={pending} className="hover:underline disabled:opacity-60">{pending ? "Generating…" : hasCode ? "Generate a new code" : "Generate a code"}</button>
  );
  if (layout === "verification") {
    // "Client verification" (Dec 17, 2026, Overview 10-of-10 kit): New code in the card header, then two
    // balanced inset rows, the signing code and Face ID.
    const canText = Boolean(phone) && consent && !delivery.text.startsWith("Texting is not");
    const last = sentAt ? `Texted ${sentAt}` : setAt ? `Set ${setAt}` : null;
    return (
      <div>
        <div className="flex items-center justify-between gap-2">
          <div className="text-[14px] font-semibold text-text-strong">Client verification</div>
          {manage && (
            <button type="button" onClick={generate} disabled={pending} className={VERIFY_BUTTON}>
              {pending ? "Sending…" : !hasCode ? "Create code" : canText ? "Text new code" : "New code"}
            </button>
          )}
        </div>
        <div className="mt-3 space-y-2">
          <div className={VERIFY_ROW}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-text-strong">Signing code</div>
                {!hasCode ? (
                  <div className="mt-1 text-[13px] text-danger">Not set. Notes cannot be co-signed yet.</div>
                ) : (
                  <div className="mt-1 flex items-center gap-2.5 text-[13px]">
                    <span aria-label={code ? `Code ${code.split("").join(" ")}` : "Code hidden"} className={cx("tabular-nums", code ? "font-[family-name:var(--font-plex-mono)] font-medium tracking-[0.2em] text-text-strong" : "text-[15px] leading-none tracking-[0.3em] text-text-strong")}>{code ?? "••••"}</span>
                    {manage && (
                      <button type="button" onClick={reveal} disabled={pending} aria-pressed={Boolean(code)} className="client-press rounded-[6px] px-1 text-[12.5px] font-medium text-muted-foreground disabled:opacity-60 [@media(hover:hover)_and_(pointer:fine)]:hover:text-text-strong">
                        {code ? "Hide" : "Show"}
                      </button>
                    )}
                  </div>
                )}
              </div>
              {hasCode && last && <span className="shrink-0 whitespace-nowrap text-[12.5px] tabular-nums text-muted-foreground" title={notRotating ? `${notRotating}. ${delivery.text}` : delivery.text}>{last}</span>}
            </div>
            {fresh && <div className="mt-1 text-[12.5px] text-ok">New code. Give it to the person now.</div>}
          </div>
          {children && <div className={VERIFY_ROW}>{children}</div>}
        </div>
      </div>
    );
  }

  if (layout === "card") {
    // The Overview rail's "Visit signing code" card (Dec 12, 2026, mockup 02): masked code, one action, and when it last went out.
    const canText = Boolean(phone) && consent && !delivery.text.startsWith("Texting is not");
    const last = sentAt ? `Last texted ${sentAt}` : setAt ? `Set ${setAt}` : null;
    return (
      <div>
        <div className="flex items-center justify-between gap-2">
          <div className="text-[14px] font-semibold text-text-strong">Visit signing code</div>
          {manage && (
            <button type="button" onClick={generate} disabled={pending} className="inline-flex h-7 items-center rounded-[7px] bg-white px-2.5 text-[12.5px] font-semibold text-[#1A1816] ring-1 ring-[#181615]/12 transition-[background-color,transform] duration-150 hover:bg-[#F6F6F7] active:scale-[0.97] disabled:opacity-60">
              {pending ? "Sending…" : !hasCode ? "Create code" : canText ? "Text new code" : "New code"}
            </button>
          )}
        </div>
        {!hasCode ? (
          <p className="mt-2.5 text-[13px] text-danger">No code yet. This person cannot co-sign a note until one exists.</p>
        ) : (
          <div className="mt-2.5 flex items-center justify-between gap-3 text-[13px]">
            <span className="flex items-center gap-2">
              <span className={cx("tracking-[0.3em]", code ? "font-[family-name:var(--font-plex-mono)] font-medium text-text-strong" : "text-text-strong")}>{code ?? "• • • •"}</span>
              {manage && <button type="button" onClick={reveal} disabled={pending} className="text-[12.5px] text-muted-foreground hover:text-text-strong hover:underline disabled:opacity-60">{code ? "Hide" : "Show"}</button>}
            </span>
            {last && <span className="text-muted-foreground" title={notRotating ? `${notRotating}. ${delivery.text}` : delivery.text}>{last}</span>}
          </div>
        )}
        {fresh && <div className="mt-1 text-[13px] text-ok">New code. Give it to the person now.</div>}
      </div>
    );
  }

  if (layout === "row") {
    if (!hasCode) {
      return (
        <div className="text-[13px]">
          <span className="text-danger">No code yet</span>
          {manage && <button type="button" onClick={generate} disabled={pending} className="ml-2 font-medium text-primary hover:underline disabled:opacity-60">{pending ? "Generating…" : "Generate"}</button>}
        </div>
      );
    }
    return (
      <div className="text-[13px]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={cx("ident tracking-[0.2em]", code ? "font-medium text-primary" : "text-text-strong")}>{code ?? "••••••"}</span>
          {manage && <button type="button" onClick={reveal} disabled={pending} className="font-medium text-primary hover:underline disabled:opacity-60">{code ? "Hide" : "Show"}</button>}
          {manage && <button type="button" onClick={generate} disabled={pending} className="font-medium text-primary hover:underline disabled:opacity-60">{pending ? "Generating…" : "New code"}</button>}
        </div>
        <div className="mt-0.5 text-muted-foreground" title={notRotating ? `${notRotating}. ${delivery.text}` : delivery.text}>Set {setAt}{rotatesOn ? `, rotates ${rotatesOn}` : notRotating ? ", not rotating" : ""}</div>
        {fresh && <div className="mt-0.5 text-ok">New code. Give it to the person now.</div>}
      </div>
    );
  }

  if (layout === "line") {
    return (
      <MarginSection label="Signing code" labelAfter={<Rule name="code" />} action={generateBtn} note={hasCode ? <span className={delivery.tone === "ok" ? undefined : "text-warn"}>{delivery.text}</span> : undefined}>
        {!hasCode ? (
          <p className="py-2 text-[14px] text-muted-foreground">No signing code yet. Without one this person cannot sign a shift note.</p>
        ) : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-1.5">
            <span className={cx("ident inline-flex h-8 items-center rounded-md border px-3 text-[16px] tracking-[0.22em]", code ? "border-primary bg-primary-soft text-primary" : "border-line bg-panel text-text-strong")}>{code ?? "••••••"}</span>
            {manage && <button type="button" onClick={reveal} disabled={pending} className="inline-flex h-8 items-center rounded-md border border-line bg-card px-3 text-[13.5px] font-medium hover:bg-hover disabled:opacity-60">{code ? "Hide" : "Show"}</button>}
            <span className="ident text-[14px] text-muted-foreground">Set {setAt}{rotatesOn ? `, rotates ${rotatesOn}` : notRotating ? `, ${notRotating.toLowerCase()}` : ""}</span>
            {fresh && <span className="text-[13px] text-ok">New code. Give it to the person now.</span>}
          </div>
        )}
      </MarginSection>
    );
  }

  if (!hasCode) {
    return (
      <div>
        <p className="text-[13px] text-muted-foreground">No signing code yet. Without one this person cannot sign a shift note.</p>
        {manage && (
          <button type="button" onClick={generate} disabled={pending} className="mt-2 inline-flex h-8 items-center rounded-md bg-primary px-3 text-[13px] font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-60">
            {pending ? "Generating…" : "Generate a code"}
          </button>
        )}
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center gap-2">
        <span className={cx("ident flex h-9 flex-1 items-center justify-center rounded-md border text-[17px] tracking-[0.22em]", code ? "border-primary bg-primary-soft text-primary" : "border-line bg-panel text-hint")}>
          {code ?? "••••••"}
        </span>
        {manage && (
          <button
            type="button"
            onClick={reveal}
            disabled={pending}
            aria-label={code ? "Hide the signing code" : "Show the signing code"}
            className="flex size-9 shrink-0 items-center justify-center rounded-md border border-line text-muted-foreground hover:bg-hover hover:text-text-strong disabled:opacity-60"
          >
            <Icon.search size={15} />
          </button>
        )}
      </div>

      {fresh && <p className="mt-1.5 text-[13px] text-ok">New code. Give it to the person now.</p>}

      <dl className="mt-2.5 grid grid-cols-[78px_minmax(0,1fr)] gap-x-2 gap-y-1 text-[13px]">
        <dt className="text-muted-foreground">Set</dt>
        <dd className="ident m-0 text-text-strong">{setAt}</dd>
        {(rotatesOn || notRotating) && (<>
          <dt className="text-muted-foreground">Rotates</dt>
          <dd className="ident m-0 text-text-strong">{rotatesOn ?? notRotating}</dd>
        </>)}
      </dl>

      <p className={cx("mt-2 text-[13px]", delivery.tone === "ok" ? "text-muted-foreground" : "text-warn")}>{delivery.text}</p>

      {manage && (
        <button type="button" onClick={generate} disabled={pending} className="mt-2.5 inline-flex h-8 items-center rounded-md border border-line bg-card px-3 text-[13px] font-medium text-text-strong hover:bg-hover disabled:opacity-60">
          {pending ? "Generating…" : "Generate a new code"}
        </button>
      )}
    </div>
  );
}

const VERIFY_ROW = "rounded-[12px] bg-[#F9F8F6] px-3 py-2.5 ring-1 ring-[#181615]/[0.06]";
const VERIFY_BUTTON = "client-press inline-flex h-7 items-center rounded-[7px] bg-white px-2.5 text-[12.5px] font-semibold text-[#1A1816] ring-1 ring-[#181615]/12 disabled:opacity-60 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-[#F6F6F7]";
