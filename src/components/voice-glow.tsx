"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import VoiceBeam, { type VoiceBeamType } from "voice-glow";

/**
 * Voice glow (Dec 12, 2026, Tycoon's pick from libraries.dev): while someone is speaking into a
 * dictation control, a colourful glow rises from the bottom edge of the field the words will land
 * in, and grows with their voice. It shows only while the microphone is live and is gone at rest.
 *
 * `VoiceGlowScope` holds the live microphone stream; the dictation control inside it hands its
 * stream over with `useVoiceGlowStream`. `VoiceGlowTarget` draws the glow around the field. The
 * two are split because the mic button and the field are often siblings, not parent and child;
 * `VoiceGlowArea` is both at once for a field that holds its own mic button.
 */

interface Scope { stream: MediaStream | null; setStream: (s: MediaStream | null) => void }
const ScopeCtx = createContext<Scope | null>(null);

export function VoiceGlowScope({ children }: { children: ReactNode }) {
  const [stream, setStream] = useState<MediaStream | null>(null);
  return <ScopeCtx.Provider value={{ stream, setStream }}>{children}</ScopeCtx.Provider>;
}

/** True when a dictation control sits inside a glow scope (so it is worth metering the mic). */
export function useInVoiceGlow() { return useContext(ScopeCtx) !== null; }

/** Hand the live microphone stream to the surrounding glow; null (or unmounting) puts it out. */
export function useVoiceGlowStream(stream: MediaStream | null) {
  const set = useContext(ScopeCtx)?.setStream;
  useEffect(() => {
    if (!set) return;
    set(stream);
    return () => set(null);
  }, [set, stream]);
}

export function VoiceGlowTarget({ children, type = "default", borderRadius, className }: { children: ReactNode; type?: VoiceBeamType; borderRadius?: number; className?: string }) {
  const stream = useContext(ScopeCtx)?.stream ?? null;
  return (
    <VoiceBeam
      stream={stream}
      active={Boolean(stream)}
      idle={0}
      sensitivity={1.6}
      theme="light"
      colorVariant="colorful"
      type={type}
      borderRadius={borderRadius}
      className={className}
    >
      {children}
    </VoiceBeam>
  );
}

export function VoiceGlowArea(props: { children: ReactNode; type?: VoiceBeamType; borderRadius?: number; className?: string }) {
  return <VoiceGlowScope><VoiceGlowTarget {...props} /></VoiceGlowScope>;
}
