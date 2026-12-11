"use client";

import { useEffect, useRef, useState, useSyncExternalStore, useTransition, type ComponentType } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight, Banknote, Check, ChevronLeft, Clock3, Eye, FileText, Lock, MapPin, NotebookPen,
  PenLine, Pill, ScrollText, Send, Settings2, Sparkles, UserRound, Users, WifiOff, Wallet,
} from "lucide-react";
import type { OnboardingCounts } from "@/db/onboarding-queries";
import { finishOnboarding, loadOnboardingCounts } from "./actions";

/*
 * First-run onboarding, dark like the Claude app's (Tycoon's pick). Colours are set here rather than
 * from theme tokens because the app has one light theme and this is the only dark surface.
 *
 * First-run onboarding, modelled on the Claude app's (Dec 11, 2026, Tycoon's recording):
 * progress dashes, a serif headline, one moving picture, and a single Next button.
 * Office logins get four screens, caregivers three. Shown once per login (users.onboarded_at)
 * and again from the account menu (`?tour=1`).
 */

type Icon = ComponentType<{ className?: string; strokeWidth?: number }>;
type Kind = "office" | "caregiver";

function subscribeMotion(cb: () => void) {
  const m = window.matchMedia("(prefers-reduced-motion: reduce)");
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
}
function useReducedMotion() {
  return useSyncExternalStore(subscribeMotion, () => window.matchMedia("(prefers-reduced-motion: reduce)").matches, () => false);
}

/* ------------------------------------------------------------------ clock */

const angleOf = (i: number, n: number) => 40 + (i * 360) / n;

interface Beat { icon: Icon; label: string; need?: string }

/** A clock face whose hand sweeps round; each check lights as the hand passes its icon. */
function ClockScene({ beats }: { beats: Beat[] }) {
  const reduced = useReducedMotion();
  const handRef = useRef<HTMLDivElement>(null);
  const trailRef = useRef<HTMLDivElement>(null);
  const n = beats.length;
  const angles = beats.map((_, i) => angleOf(i, n));
  const [lit, setLit] = useState(0);

  useEffect(() => {
    if (reduced) return;
    let raf = 0;
    let last = -1;
    const start = performance.now();
    const PERIOD = 2400 * n;
    const marks = Array.from({ length: n }, (_, i) => angleOf(i, n));
    const tick = (now: number) => {
      const a = (((now - start) / PERIOD) * 360 + marks[0] - 12) % 360;
      const rot = `rotate(${a}deg)`;
      if (handRef.current) handRef.current.style.transform = rot;
      if (trailRef.current) trailRef.current.style.transform = rot;
      // The lit beat is the last icon the hand has passed.
      let i = n - 1;
      for (let k = 0; k < n; k++) if (a >= marks[k]) i = k;
      if (i !== last) { last = i; setLit(i); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [reduced, n]);

  const still = `rotate(${angles[0] + 6}deg)`;
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6">
      <div className="relative size-[232px] shrink-0 rounded-full bg-[radial-gradient(circle,#232120_58%,#2c2421_100%)] shadow-[0_0_0_1px_rgba(255,255,255,.07)] md:size-[208px]" aria-hidden>
        {Array.from({ length: 12 }, (_, i) => (
          <span key={i} className="absolute inset-0" style={{ transform: `rotate(${i * 30}deg)` }}>
            <span className="absolute left-1/2 top-2 h-[7px] w-[1.5px] -translate-x-1/2 rounded bg-white/15" />
          </span>
        ))}
        <div ref={trailRef} className="absolute inset-0 rounded-full" style={{ background: "conic-gradient(from -50deg, transparent 0deg, rgba(214,120,90,.22) 50deg, transparent 50.5deg)", transform: still }} />
        <div ref={handRef} className="absolute inset-0" style={{ transform: still }}>
          <span className="absolute bottom-1/2 left-1/2 h-[40%] w-[2px] -translate-x-1/2 rounded-full bg-[#D6785A]" />
        </div>
        <span className="absolute left-1/2 top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#D6785A]" />
        {beats.map((b, i) => {
          const r = (angles[i] * Math.PI) / 180;
          const Ic = b.icon;
          return (
            <span
              key={b.label}
              className={`absolute grid size-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-xl bg-[#2c2a28] text-[#d9d4ce] transition-[box-shadow,color] duration-300 ${i === lit ? "text-[#F0A385] shadow-[0_0_0_2px_#D6785A,0_0_0_7px_rgba(214,120,90,.16)]" : "shadow-[0_0_0_1px_rgba(255,255,255,.09)]"}`}
              style={{ left: `${(50 + 43 * Math.sin(r)).toFixed(2)}%`, top: `${(50 - 43 * Math.cos(r)).toFixed(2)}%` }}
            >
              <Ic className="size-[17px]" strokeWidth={1.8} />
            </span>
          );
        })}
      </div>
      <ul className="flex flex-col items-center gap-2">
        {beats.map((b, i) => {
          const Ic = b.icon;
          return (
            <li key={b.label} className={`flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[13.5px] transition-[background-color,box-shadow] duration-300 ${i === lit ? "bg-[#3a2a24] shadow-[inset_0_0_0_1px_rgba(214,120,90,.45)]" : "bg-[#262422]"}`}>
              <Ic className="size-[15px] text-[#a8a29a]" strokeWidth={1.8} />
              {b.label}
              {b.need ? (
                <span className="flex items-center gap-1 text-[12px] text-[#E8B36A]"><span className="size-1.5 rounded-full bg-[#E8B36A]" />{b.need}</span>
              ) : (
                <Check className="size-3.5 text-[#7CC79F]" strokeWidth={2.4} />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ found */

interface Cell { icon: Icon; noun: [string, string]; count: number | null | undefined }

/** Four tiles that go Waiting, Searching, Found, and fill in the agency's real counts. */
function FoundScene({ cells }: { cells: Cell[] }) {
  const reduced = useReducedMotion();
  const [step, setStep] = useState(0);
  const done = reduced ? cells.length : step;
  useEffect(() => {
    if (reduced) return;
    const timers = cells.map((_, i) => setTimeout(() => setStep(i + 1), 750 + i * 850));
    return () => timers.forEach(clearTimeout);
  }, [reduced, cells]);

  return (
    <div className="flex flex-1 flex-col justify-center">
      <div className="grid grid-cols-2 gap-2.5 rounded-[22px] bg-[#211f1e] p-2.5">
        {cells.map((c, i) => {
          const Ic = c.icon;
          const state = i < done && c.count !== undefined ? "found" : i <= done ? "searching" : "waiting";
          const label = state === "found" && typeof c.count === "number" ? `${c.count.toLocaleString()} ${c.count === 1 ? c.noun[0] : c.noun[1]}` : c.noun[1][0].toUpperCase() + c.noun[1].slice(1);
          return (
            <div key={c.noun[1]} className={`flex h-[116px] flex-col rounded-2xl p-3.5 transition-[background-color,box-shadow,opacity] duration-500 ${state === "waiting" ? "opacity-40" : "bg-[#2a2826] shadow-[0_0_0_1px_rgba(255,255,255,.06)]"}`}>
              <span className="grid size-9 place-items-center rounded-[10px] bg-[#3a2a24] text-[#F0A385]"><Ic className="size-[18px]" strokeWidth={1.8} /></span>
              <span className="mt-auto text-[14.5px] font-medium [font-variant-numeric:tabular-nums]">{label}</span>
              <span className={`flex items-center gap-1 text-[12.5px] ${state === "found" ? "text-[#7CC79F]" : state === "searching" ? "text-[#F0A385]" : "text-[#8a847c]"}`}>
                {state === "found" ? <><Check className="size-3" strokeWidth={2.6} /> Found</> : state === "searching" ? <><span className="size-2.5 animate-spin rounded-full border-[1.5px] border-current border-t-transparent" /> Searching</> : "Waiting"}
              </span>
            </div>
          );
        })}
      </div>
      <p className="mt-4 text-center text-[12.5px] text-[#7d776f]">These are your agency&apos;s own numbers, read just now.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ list */

interface Fact { icon: Icon; title: string; body: string }

function FactsScene({ facts }: { facts: Fact[] }) {
  return (
    <div className="flex flex-1 flex-col justify-center">
      <ul className="rounded-[20px] bg-[#242220] px-1 py-1.5 shadow-[0_0_0_1px_rgba(255,255,255,.07)]">
        {facts.map((f, i) => {
          const Ic = f.icon;
          return (
            <li key={f.title} className="onb-rise flex gap-3 px-3 py-2.5" style={{ animationDelay: `${120 + i * 110}ms` }}>
              <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-[#2f2d2a] text-[#d9d4ce]"><Ic className="size-[15px]" strokeWidth={1.8} /></span>
              <span className="min-w-0">
                <span className="block text-[14px] font-medium">{f.title}</span>
                <span className="block text-[12.5px] leading-snug text-[#a8a29a]">{f.body}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ start */

export interface Choice { icon: Icon; title: string; body: string; href: string | null }

function StartScene({ choices, picked, onPick }: { choices: Choice[]; picked: number; onPick: (i: number) => void }) {
  return (
    <div className="flex flex-1 flex-col justify-center">
      <div role="radiogroup" aria-label="Where to start" className="rounded-[20px] bg-[#242220] p-1 shadow-[0_0_0_1px_rgba(255,255,255,.07)]">
        {choices.map((c, i) => {
          const Ic = c.icon;
          const on = i === picked;
          return (
            <button
              key={c.title}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onPick(i)}
              className={`onb-rise flex w-full gap-3 rounded-2xl px-3 py-3 text-left transition-colors ${on ? "bg-[#33282a] shadow-[inset_3px_0_0_#D6785A]" : "hover:bg-white/5"}`}
              style={{ animationDelay: `${100 + i * 90}ms` }}
            >
              <span className={`grid size-8 shrink-0 place-items-center rounded-[9px] ${on ? "bg-[#3a2a24] text-[#F0A385]" : "bg-[#2f2d2a] text-[#d9d4ce]"}`}><Ic className="size-4" strokeWidth={1.8} /></span>
              <span className="min-w-0">
                <span className="block text-[14.5px] font-medium">{c.title}</span>
                <span className="block text-[12.5px] leading-snug text-[#a8a29a]">{c.body}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ frame */

interface Screen { title: string; sub: string; body: React.ReactNode; cta?: string }

export function Onboarding({ firstRun, kind, firstName, abilities }: { firstRun: boolean; kind: Kind; firstName: string | null; abilities: string[] }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const touring = params.get("tour") === "1";
  const [dismissed, setDismissed] = useState(false);
  const open = !dismissed && (firstRun || touring);
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState(0);
  const [counts, setCounts] = useState<OnboardingCounts | null>(null);
  const [, start] = useTransition();
  const has = (a: string) => abilities.includes(a);

  useEffect(() => {
    if (!open || counts) return;
    let live = true;
    loadOnboardingCounts().then((c) => { if (live) setCounts(c); }).catch(() => {});
    return () => { live = false; };
  }, [open, counts]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [open]);

  if (!open) return null;

  const hi = firstName ? `, ${firstName}` : "";
  const v = (n: number | null | undefined) => (counts ? n : undefined);

  const choices: Choice[] = kind === "office"
    ? [
        ...(has("manage_people") ? [{ icon: UserRound, title: "Add your first client", body: "Or drop in a referral packet and the fields fill in.", href: "/clients/new" }] : []),
        ...(has("manage_staff") ? [{ icon: Users, title: "Add a caregiver", body: "Their personnel file and login start here.", href: "/staff/new" }] : []),
        ...(has("all_clients") ? [{ icon: FileText, title: "Check authorizations", body: "Units used and end dates for every client.", href: "/agreements" }] : []),
        { icon: ArrowRight, title: "Just look around", body: "Go straight to Home.", href: null },
      ]
    : [
        { icon: Clock3, title: "Start a shift", body: "Clock in with a client you are assigned to.", href: "/clock" },
        { icon: Wallet, title: "See My Hub", body: "Your hours this pay period and upcoming shifts.", href: "/me" },
        { icon: ArrowRight, title: "Just look around", body: "Go straight to Home.", href: null },
      ];

  const screens: Screen[] = kind === "office"
    ? [
        {
          title: "Your agency, watched around the clock",
          sub: "EVVora checks every visit as it happens, and stops to ask you only when something needs your OK.",
          body: <ClockScene beats={OFFICE_BEATS} />,
        },
        {
          title: "Everything for your agency in one place",
          sub: "Clients, caregivers, notes and claims share one record, so nothing is typed twice.",
          body: (
            <FoundScene
              cells={[
                { icon: UserRound, noun: ["client", "clients"], count: v(counts?.clients) },
                { icon: Users, noun: ["team member", "team members"], count: v(counts?.team) },
                { icon: NotebookPen, noun: ["note", "notes"], count: v(counts?.notes) },
                { icon: Banknote, noun: ["claim", "claims"], count: v(counts?.claims) },
              ]}
            />
          ),
        },
        {
          title: "How EVVora handles your clients’ data",
          sub: "Health records deserve plain answers.",
          body: <FactsScene facts={OFFICE_FACTS} />,
        },
        { title: "Where would you like to start?", sub: "You can do all of these later from Home.", body: <StartScene choices={choices} picked={picked} onPick={setPicked} />, cta: "Get started" },
      ]
    : [
        {
          title: "Your shift, from clock\u2011in to signed note",
          sub: "Clock in, write the note, and hand the phone to your client to sign. It works even with no signal.",
          body: <ClockScene beats={CAREGIVER_BEATS} />,
        },
        { title: "What EVVora records, and what it never does", sub: "Plain answers about your phone and your clients.", body: <FactsScene facts={CAREGIVER_FACTS} /> },
        {
          title: `Ready when you are${hi}`,
          sub: counts?.myClients ? (counts.myClients === 1 ? "You are on one client’s care team." : `You are on ${counts.myClients} clients’ care teams.`) : "Pick where to begin. Everything is a tap away later.",
          body: <StartScene choices={choices} picked={picked} onPick={setPicked} />,
          cta: "Get started",
        },
      ];

  const last = step === screens.length - 1;
  const s = screens[step];

  function close(href: string | null) {
    setDismissed(true);
    start(async () => { await finishOnboarding().catch(() => {}); });
    if (href) router.push(href);
    else if (touring) router.replace(pathname);
  }

  return (
    <div className="fixed inset-0 z-[80] flex bg-[#1a1918] text-[#f3f0ec] md:items-center md:justify-center md:bg-[rgba(20,19,18,.62)] md:backdrop-blur-md" onKeyDown={(e) => { if (e.key === "Escape") close(null); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="onb-title" className="relative flex h-dvh w-full flex-col bg-[#1a1918] px-5 pb-[max(env(safe-area-inset-bottom),20px)] pt-[max(env(safe-area-inset-top),18px)] md:h-[700px] md:max-h-[calc(100dvh-48px)] md:w-[460px] md:rounded-[28px] md:px-7 md:pb-7 md:pt-6 md:shadow-[0_0_0_1px_rgba(255,255,255,.08),0_30px_80px_rgba(0,0,0,.45)]">
        <div className="relative flex h-9 shrink-0 items-center justify-center">
          {step > 0 && (
            <button type="button" onClick={() => setStep(step - 1)} aria-label="Back" className="absolute left-0 grid size-8 place-items-center rounded-full bg-white/8 text-[#a8a29a] transition-colors hover:text-white">
              <ChevronLeft className="size-4" />
            </button>
          )}
          <div className="flex gap-1.5" aria-label={`Step ${step + 1} of ${screens.length}`}>
            {screens.map((_, i) => (
              <span key={i} className={`h-[3px] rounded-full transition-all duration-300 ${i === step ? "w-6 bg-[#f3f0ec]" : i < step ? "w-4 bg-white/40" : "w-4 bg-white/15"}`} />
            ))}
          </div>
          {!last && (
            <button type="button" onClick={() => close(null)} className="absolute right-0 text-[13.5px] text-[#a8a29a] transition-colors hover:text-white">Skip</button>
          )}
        </div>

        <div key={step} className="onb-step flex min-h-0 flex-1 flex-col">
          <h1 id="onb-title" style={{ color: "#f6f3ef" }} className="mx-auto mt-5 max-w-[340px] text-balance text-center font-display text-[29px] font-medium text-[#f6f3ef] leading-[1.12] tracking-[-0.01em]">{s.title}</h1>
          <p className="mx-auto mt-2.5 max-w-[360px] text-pretty text-center text-[14.5px] leading-relaxed text-[#a8a29a]">{s.sub}</p>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto py-5">{s.body}</div>
        </div>

        <button
          type="button"
          autoFocus
          onClick={() => (last ? close(choices[picked]?.href ?? null) : setStep(step + 1))}
          className="own-focus h-[52px] shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white/20 bg-[#f6f3ef] text-[16px] font-medium text-[#1a1918] transition-[background-color,transform] duration-150 hover:bg-white active:scale-[0.98]"
        >
          {s.cta ?? "Next"}
        </button>
      </div>
    </div>
  );
}

const OFFICE_BEATS: Beat[] = [
  { icon: PenLine, label: "Found an unsigned note", need: "Needs your OK" },
  { icon: MapPin, label: "Verified a clock-in" },
  { icon: Send, label: "Sent visits to HHAeXchange" },
  { icon: Banknote, label: "Matched a remittance" },
];

const CAREGIVER_BEATS: Beat[] = [
  { icon: MapPin, label: "Clocked in with GPS" },
  { icon: Pill, label: "Medications recorded" },
  { icon: NotebookPen, label: "Note written", need: "Client signs next" },
];

const OFFICE_FACTS: Fact[] = [
  { icon: Lock, title: "Sensitive fields are encrypted", body: "Social Security numbers, signing codes and EVV locations." },
  { icon: ScrollText, title: "Every change is on the record", body: "Who opened, edited or exported what, in the audit log." },
  { icon: Sparkles, title: "EVVora AI drafts, you decide", body: "It never saves, signs or sends anything on its own." },
  { icon: Eye, title: "People see only their clients", body: "Caregivers see the clients they are assigned to." },
  { icon: Settings2, title: "Your controls", body: "Change what each role can do in Settings, under Roles." },
];

const CAREGIVER_FACTS: Fact[] = [
  { icon: MapPin, title: "Location at clock-in and clock-out only", body: "EVVora never tracks you between visits." },
  { icon: Lock, title: "Only your client can sign", body: "With their own code or Face ID. Nobody signs for them." },
  { icon: WifiOff, title: "Works with no signal", body: "Your clock-in is saved on the phone and sent when you are back online." },
  { icon: Eye, title: "You see only your clients", body: "The people you are assigned and oriented to." },
];
