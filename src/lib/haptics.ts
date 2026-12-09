/**
 * A light "done" tap when a signature completes. On the web it is `navigator.vibrate(12)` (Android
 * Chrome; iOS Safari ignores it). Wrapped in the native app, it hands off to the platform instead:
 * Capacitor's Haptics plugin when installed, or a `haptic` WKScriptMessageHandler that the iOS shell
 * can answer with `UINotificationFeedbackGenerator().notificationOccurred(.success)`.
 */
type Kind = "success" | "error";

type NativeWindow = Window & {
  Capacitor?: { Plugins?: { Haptics?: { notification?: (o: { type: "SUCCESS" | "ERROR" }) => Promise<void> } } };
  webkit?: { messageHandlers?: { haptic?: { postMessage: (m: unknown) => void } } };
  EVVoraHaptics?: { notify: (kind: Kind) => void };
};

/** Override point for a native shell: set this before the page runs, and it takes every call. */
let custom: ((kind: Kind) => void) | null = null;
export function setHapticHandler(fn: ((kind: Kind) => void) | null) { custom = fn; }

export function haptic(kind: Kind = "success") {
  if (typeof window === "undefined") return;
  try {
    if (custom) return custom(kind);
    const w = window as NativeWindow;
    if (w.EVVoraHaptics) return w.EVVoraHaptics.notify(kind);
    const cap = w.Capacitor?.Plugins?.Haptics?.notification;
    if (cap) { void cap({ type: kind === "success" ? "SUCCESS" : "ERROR" }); return; }
    if (w.webkit?.messageHandlers?.haptic) { w.webkit.messageHandlers.haptic.postMessage({ type: kind }); return; }
    navigator.vibrate?.(kind === "success" ? 12 : [10, 40, 10]);
  } catch { /* a missing motor is not an error */ }
}
