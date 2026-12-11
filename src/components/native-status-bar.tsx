"use client";

import { useEffect } from "react";

type StatusBarBridge = {
  setOverlaysWebView?: (o: { overlay: boolean }) => Promise<void>;
  setStyle?: (o: { style: string }) => Promise<void>;
  setBackgroundColor?: (o: { color: string }) => Promise<void>;
};
type CapacitorBridge = { isNativePlatform?: () => boolean; Plugins?: { StatusBar?: StatusBarBridge } };

/**
 * Dark status-bar icons on white inside the phone app. capacitor.config.ts sets the same values at
 * launch; this re-applies them once the page loads, in case a page in between changed them. A plain
 * browser has no Capacitor bridge, so nothing runs there. Android 15+ ignores the overlay and colour
 * calls (it is always edge-to-edge); the page pads itself with the safe-area insets instead.
 */
export function NativeStatusBar() {
  useEffect(() => {
    const cap = (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor;
    if (!cap?.isNativePlatform?.()) return;
    const bar = cap.Plugins?.StatusBar;
    if (!bar) return;
    // "LIGHT" is the style for a light background: dark text and icons.
    void Promise.allSettled([
      bar.setOverlaysWebView?.({ overlay: false }),
      bar.setStyle?.({ style: "LIGHT" }),
      bar.setBackgroundColor?.({ color: "#FFFFFF" }),
    ]);
  }, []);
  return null;
}
