"use client";

import { createContext, useCallback, useContext, useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, Check, Copy } from "lucide-react";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";

interface DemoContextValue {
  openDemo: (note?: string) => void;
}

const DemoContext = createContext<DemoContextValue>({
  openDemo: () => {},
});

export function useDemoDialog() {
  return useContext(DemoContext);
}

const AGENCY_SIZES = ["Under 10", "10 to 25", "26 to 60", "More than 60"] as const;

export function DemoDialogProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [agency, setAgency] = useState("");
  const [size, setSize] = useState<string>("10 to 25");
  const [contextNote, setContextNote] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [submitted, setSubmitted] = useState(false);
  const [copied, setCopied] = useState(false);

  const openDemo = useCallback((note?: string) => {
    setError("");
    setSubmitted(false);
    setContextNote(note ?? "");
    setOpen(true);
  }, []);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleanName = name.trim();
    const cleanEmail = email.trim();
    const cleanAgency = agency.trim();
    if (!cleanName || !cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError("Enter your name and a valid work email so we can reply with times.");
      return;
    }
    setError("");
    const lines = [
      `Name: ${cleanName}`,
      `Email: ${cleanEmail}`,
      `Agency: ${cleanAgency || "Not specified"}`,
      `Staff and clients: ${size}`,
      contextNote ? `Focus: ${contextNote}` : null,
      "",
      "I'd like a walkthrough of EVVora.",
    ].filter(Boolean);
    const subject = `EVVora walkthrough${cleanAgency ? `, ${cleanAgency}` : ""}`;
    const href = `mailto:demo@evvora.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join("\n"))}`;
    setSubmitted(true);
    window.location.href = href;
  };

  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText("demo@evvora.com");
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable; mailto draft stays available.
    }
  };

  return (
    <DemoContext.Provider value={{ openDemo }}>
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title={submitted ? "Draft ready for demo@evvora.com" : "Request a walkthrough"}
          description={
            submitted
              ? "Your email app should open with your agency details prefilled. You can also copy demo@evvora.com below."
              : "A 20-minute live demo on your own 245D service codes. Implementation is $0."
          }
          className="evvora-marketing !max-w-[460px] !rounded-[22px] !border-[#E6E5E3] !bg-white !text-[#050505]"
        >
          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="demo-name" className="block text-[13px] font-medium text-[#111111]">
                Your name
              </label>
              <input
                id="demo-name"
                name="name"
                type="text"
                required
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Danielle W."
                className="w-full rounded-[10px] border border-[#E6E5E3] bg-white px-3 py-2 text-base sm:text-sm text-[#050505] placeholder:text-[#9B9A97] focus:border-[#050505] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="demo-email" className="block text-[13px] font-medium text-[#111111]">
                Work email
              </label>
              <input
                id="demo-email"
                name="email"
                type="email"
                required
                autoComplete="email"
                inputMode="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="danielle@northstarsupports.org"
                className="w-full rounded-[10px] border border-[#E6E5E3] bg-white px-3 py-2 text-base sm:text-sm text-[#050505] placeholder:text-[#9B9A97] focus:border-[#050505] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="demo-agency" className="block text-[13px] font-medium text-[#111111]">
                  Agency
                </label>
                <input
                  id="demo-agency"
                  name="agency"
                  type="text"
                  autoComplete="organization"
                  value={agency}
                  onChange={(e) => setAgency(e.target.value)}
                  placeholder="Northstar Home Supports"
                  className="w-full rounded-[10px] border border-[#E6E5E3] bg-white px-3 py-2 text-base sm:text-sm text-[#050505] placeholder:text-[#9B9A97] focus:border-[#050505] focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="demo-size" className="block text-[13px] font-medium text-[#111111]">
                  Staff and clients
                </label>
                <select
                  id="demo-size"
                  name="size"
                  value={size}
                  onChange={(e) => setSize(e.target.value)}
                  className="w-full rounded-[10px] border border-[#E6E5E3] bg-white px-3 py-2 text-base sm:text-sm text-[#050505] focus:border-[#050505] focus:outline-none"
                >
                  {AGENCY_SIZES.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {error ? (
              <p role="alert" className="rounded-[10px] bg-[#FBF1F1] px-3 py-2 text-[13px] font-medium text-[#A62B2B]">
                {error}
              </p>
            ) : null}

            <div className="pt-1 space-y-2.5">
              <Button type="submit" variant="primary" size="md" className="w-full !rounded-full !bg-[#050505] !border-[#050505] !text-white hover:!bg-[#232323]">
                Request a walkthrough
                <ArrowRight className="size-4" aria-hidden="true" />
              </Button>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6B6B6B]">
                <span>Opens an email to demo@evvora.com with your details filled in.</span>
                <button
                  type="button"
                  onClick={copyAddress}
                  className="notion-press inline-flex items-center gap-1 rounded-full bg-[#F3F3F2] px-2.5 py-1 font-medium text-[#111111] hover:bg-[#E7E6E4]"
                >
                  {copied ? (
                    <>
                      <Check className="size-3.5 text-[#2F6B4F]" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-3.5 text-[#555555]" aria-hidden="true" />
                      <span>Copy email</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </DemoContext.Provider>
  );
}
