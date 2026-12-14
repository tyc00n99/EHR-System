"use client";

/**
 * Loona (the loon mark, Dec 12, 2026) was retired for Vora on Dec 14, 2026. These aliases keep any
 * import of the old names working; new code imports from ./vora-mark.
 */
import { VoraMark, useVoraNod, type VoraState } from "./vora-mark";

export type LoonaState = VoraState;

export function LoonaMark({ size, state, dark, className }: { size?: number; state?: VoraState; optical?: "sm" | "lg"; dark?: boolean; className?: string }) {
  return <VoraMark size={size} state={state} reverse={dark} className={className} />;
}

export const useLoonaNod = useVoraNod;
