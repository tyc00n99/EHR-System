"use client";

import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { ShareDocument } from "@/components/share/share-document";
import {
  agoText, shareLanguages, sharePayload, shareDate, type LinkView, type ShareData, type ShareLang, type ShareRecipient, type ShareScopes,
} from "@/lib/client-share";
import {
  restoreShareAction, revealSharePin, revokeShareAction, rotateSharePinAction, saveShareSettings, sendShareLink,
} from "./share-actions";
import "@/components/share/share.css";

const SWITCHES: { key: keyof ShareScopes; name: string; hint: (d: ShareData) => string }[] = [
  { key: "units", name: "Service hours & units", hint: (d) => `${d.units.length} active ${d.units.length === 1 ? "authorization" : "authorizations"}, with the pace` },
  { key: "goals", name: "Support plan progress", hint: (d) => `${d.goals.filter((g) => g.status !== "discontinued").length} outcomes, last 90 days` },
  { key: "notes", name: "Signed visit notes", hint: (d) => `${d.notes.signed} signed, ${d.notes.total ? Math.round((d.notes.verified / d.notes.total) * 100) : 0}% location verified` },
  { key: "signOff", name: "Support plan sign-off", hint: () => "Lets the recipient approve and sign" },
];

const ROLE: Record<ShareRecipient["role"], string> = { case_manager: "Case manager", legal_guardian: "Legal guardian" };

/**
 * Share summary composer (Dec 16, 2026): who, which language and which sections on the left, the
 * document exactly as the recipient will read it on the right. Every change shows at once; a live,
 * unsigned link is kept in step on the server. The PIN is shown only after Reveal.
 */
export function ShareComposer({ personId, clientName, data, recipients, clientLanguage, initialLink, lastOpened, nowIso }: {
  personId: string;
  clientName: string;
  data: ShareData;
  recipients: ShareRecipient[];
  /** The client's preferred language from their record; with the recipient's, decides whether Somali is offered. */
  clientLanguage: string;
  initialLink: LinkView | null;
  lastOpened: string | null;
  nowIso: string;
}) {
  const startIdx = Math.max(0, initialLink ? recipients.findIndex((r) => r.name === initialLink.recipientName && r.role === initialLink.recipientRole) : 0);
  const [recipIdx, setRecipIdx] = useState(startIdx);
  const [chosenLang, setLang] = useState<ShareLang>(initialLink?.language ?? (recipients[startIdx]?.language === "so" ? "so" : "en"));
  const [scopes, setScopes] = useState<ShareScopes>(initialLink?.scopes ?? { units: true, goals: true, notes: true, signOff: true });
  const [link, setLink] = useState<LinkView | null>(initialLink);
  const [pin, setPin] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const recipient = recipients[recipIdx] ?? null;
  // Somali is offered only when the record says the client or this recipient reads it (Dec 16, 2026).
  const langs = shareLanguages(clientLanguage, recipient?.language);
  const lang: ShareLang = langs.includes(chosenLang) ? chosenLang : "en";
  const live = link && link.state !== "revoked" && link.state !== "expired" ? link : null;
  const editable = live && !live.signedAt ? live : null;
  const payload = useMemo(() => sharePayload(data, scopes, lang, { role: recipient?.role ?? "case_manager", name: recipient?.name ?? "Recipient" }), [data, scopes, lang, recipient]);
  const now = new Date(nowIso);

  const sync = (next: { recipient?: ShareRecipient | null; lang?: ShareLang; scopes?: ShareScopes }) => {
    if (!editable) return;
    const r = next.recipient ?? recipient;
    if (!r) return;
    start(async () => {
      const res = await saveShareSettings(personId, editable.id, { recipient: r, language: next.lang ?? lang, scopes: next.scopes ?? scopes });
      if (res.ok) setLink(res.link); else toast.error(res.error);
    });
  };

  const send = () => {
    if (!recipient) return;
    start(async () => {
      const res = await sendShareLink(personId, { recipient, language: lang, scopes });
      if (!res.ok) { toast.error(res.error); return; }
      setLink(res.link); setPin(res.pin); setShown(false); setUrl(res.url);
      const how = [res.emailed ? "link emailed" : null, res.texted ? "PIN texted" : null].filter(Boolean).join(", ");
      toast.success(how ? `Secure link sent (${how})` : "Secure link ready. Copy it and give the PIN separately.", res.previous.length ? {
        action: { label: "Undo", onClick: () => { void undoSend(res.link.id, res.previous); } },
      } : { action: { label: "Undo", onClick: () => { void undoSend(res.link.id, []); } } });
    });
  };

  const undoSend = async (id: string, previous: string[]) => {
    const r = await revokeShareAction(personId, id);
    let back: LinkView | null = r.ok ? r.link : null;
    for (const p of previous) { const x = await restoreShareAction(personId, p); if (x.ok) back = x.link; }
    setLink(back); setPin(null); setUrl(null);
  };

  const revoke = () => {
    if (!live) return;
    const id = live.id;
    start(async () => {
      const r = await revokeShareAction(personId, id);
      if (!r.ok) { toast.error(r.error); return; }
      setLink(r.link); setPin(null); setUrl(null);
      toast("Link turned off", { action: { label: "Undo", onClick: () => { void restoreShareAction(personId, id).then((x) => { if (x.ok) setLink(x.link); }); } } });
    });
  };

  const rotate = () => {
    if (!live) return;
    start(async () => {
      const r = await rotateSharePinAction(personId, live.id);
      if (!r.ok) { toast.error(r.error); return; }
      setLink(r.link); setPin(r.pin); setShown(false);
      toast.success(r.texted ? "New PIN texted. The old one no longer works." : "New PIN ready. The old one no longer works.");
    });
  };

  const reveal = () => {
    if (shown) { setShown(false); return; }
    if (pin) { setShown(true); return; }
    if (!live) return;
    start(async () => {
      const r = await revealSharePin(personId, live.id);
      if (!r.ok) { toast.error(r.error); return; }
      setPin(r.pin); setShown(true);
    });
  };

  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); toast.success(`${what} copied`); } catch { toast.error(`Could not copy the ${what.toLowerCase()}`); }
  };

  const status = !live
    ? link?.state === "revoked" ? "Link turned off" : link?.state === "expired" ? "Last link expired" : "Live preview, no login required"
    : live.signedAt ? `Signed by ${live.signedByName} ${agoText(new Date(live.signedAt), now)}`
    : lastOpened ? `Viewed ${agoText(new Date(lastOpened), now)}` : "Sent, not opened yet";

  return (
    <div className="shr-composer">
      <div className="shr-cbar">
        <div className="min-w-0">
          <div role="heading" aria-level={2} className="shr-ctitle">Share Client Summary: {clientName}</div>
          <p className="shr-cstatus" aria-live="polite">{status}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {live ? (
            <>
              <button type="button" className="shr-btn shr-btn-quiet" onClick={rotate} disabled={pending}>Rotate PIN</button>
              <button type="button" className="shr-btn shr-btn-quiet" onClick={revoke} disabled={pending}>Revoke</button>
            </>
          ) : null}
          <button type="button" className="shr-btn shr-btn-primary" onClick={send} disabled={pending || !recipient}>
            {live ? "Send a new link" : "Send secure link"}
          </button>
        </div>
      </div>

      <div className="shr-grid">
        <aside className="shr-rail" aria-label="Share settings">
          <div>
            <p className="shr-label" id="shr-recip-l">Recipient</p>
            <div className="shr-recips" role="radiogroup" aria-labelledby="shr-recip-l">
              {recipients.length === 0 ? (
                <p className="shr-recip-none">No case manager or legal guardian on file. Add one under Profile, then share.</p>
              ) : recipients.map((r, i) => (
                <button key={`${r.role}-${r.name}-${i}`} type="button" role="radio" aria-checked={i === recipIdx} className="shr-recip"
                  onClick={() => {
                    const allowed = shareLanguages(clientLanguage, r.language);
                    const nextLang: ShareLang = r.language === "so" ? "so" : allowed.includes(lang) ? lang : "en";
                    setRecipIdx(i); setLang(nextLang); sync({ recipient: r, lang: nextLang });
                  }}>
                  <div className="shr-recip-role">{ROLE[r.role]}</div>
                  <div className="shr-recip-name">{r.name}</div>
                  {r.detail ? <div className="shr-recip-role">{r.detail}</div> : null}
                </button>
              ))}
            </div>
          </div>

          {langs.length > 1 ? <div>
            <p className="shr-label" id="shr-lang-l">Language</p>
            <div className="shr-seg" role="radiogroup" aria-labelledby="shr-lang-l" data-value={lang}
              onKeyDown={(e) => {
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                e.preventDefault();
                const next: ShareLang = lang === "en" ? "so" : "en";
                setLang(next); sync({ lang: next });
              }}>
              <span className="shr-seg-thumb" aria-hidden />
              {(["en", "so"] as const).map((l) => (
                <button key={l} type="button" role="radio" aria-checked={lang === l} tabIndex={lang === l ? 0 : -1} lang={l}
                  onClick={() => { setLang(l); sync({ lang: l }); }}>{l === "en" ? "English" : "Soomaali"}</button>
              ))}
            </div>
          </div> : null}

          <div>
            <p className="shr-label">Sections to include</p>
            <div className="shr-switches">
              {SWITCHES.map((s) => (
                <button key={s.key} type="button" role="switch" aria-checked={scopes[s.key]} className="shr-sw"
                  onClick={() => { const next = { ...scopes, [s.key]: !scopes[s.key] }; setScopes(next); sync({ scopes: next }); }}>
                  <span className="shr-sw-text">
                    <span className="shr-sw-name block">{s.key === "notes" ? `Signed visit notes (${data.notes.signed})` : s.name}</span>
                    <span className="shr-sw-hint block">{s.hint(data)}</span>
                  </span>
                  <span className="shr-track" aria-hidden><span className="shr-knob" /></span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="shr-label">SMS PIN</p>
            {live ? (
              <>
                <div className="shr-pinbox">
                  <span className="shr-pinval" data-hidden={shown ? undefined : ""} aria-label={shown ? `PIN ${pin}` : "PIN hidden"}>{shown && pin ? pin : "••••"}</span>
                  <button type="button" className="shr-mini" onClick={reveal} disabled={pending}>{shown ? "Hide" : "Reveal"}</button>
                  {shown && pin ? <button type="button" className="shr-mini" onClick={() => void copy(pin, "PIN")}>Copy PIN</button> : null}
                </div>
                <p className="shr-statusline mt-1.5">Expires <b className="tabular-nums">{shareDate(live.expiresAt, "en")}</b>, 7d</p>
                {url ? (
                  <div className="mt-2 flex items-center gap-2">
                    <button type="button" className="shr-mini" onClick={() => void copy(url, "Link")}>Copy link</button>
                    <span className="shr-statusline">Shown once. Give the PIN separately.</span>
                  </div>
                ) : null}
              </>
            ) : (
              <p className="shr-statusline">A 4-digit PIN is made when you send. It goes by text, never in the email.</p>
            )}
            <p className="shr-statusline mt-2">{live ? (live.signedAt ? <>Sent, viewed, <b>signed</b></> : lastOpened ? <>Sent, <b>viewed</b>, not signed</> : <>Sent, not viewed</>) : "Not sent"}</p>
          </div>
        </aside>

        <div className="shr-canvas">
          <div key={lang} className="shr-arrive">
            <ShareDocument payload={payload} pin={shown ? pin : null} />
          </div>
        </div>
      </div>
    </div>
  );
}
