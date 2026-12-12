/**
 * Browser side of staff Face ID. The device remembers only that it has a passkey and whose
 * (name and the word to show: "Face ID", "Touch ID"), so the login page can offer the button.
 * The passkey itself lives in the phone's keychain; nothing secret is kept here.
 */
import {
  browserSupportsWebAuthn,
  platformAuthenticatorIsAvailable,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";

const KEY = "evvora.passkey";
const DISMISS = "evvora.passkeyOffer.dismissed";
const OFFER_COOKIE = "ehr_pk_offer";

export interface Remembered { name: string; label: string }

/** The word for this device's biometric: Face ID on iPhone and iPad, Touch ID on a Mac. */
export function biometricLabel(): string {
  if (typeof navigator === "undefined") return "Face ID";
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "Face ID";
  if (/Macintosh/.test(ua)) return "Touch ID";
  if (/Windows/.test(ua)) return "Windows Hello";
  if (/Android/.test(ua)) return "fingerprint";
  return "a passkey";
}

export function remembered(): Remembered | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return v && typeof v.name === "string" ? { name: v.name, label: typeof v.label === "string" ? v.label : biometricLabel() } : null;
  } catch {
    return null;
  }
}
export function remember(name: string) {
  try { localStorage.setItem(KEY, JSON.stringify({ name, label: biometricLabel() })); window.dispatchEvent(new Event("evvora-passkey")); } catch { /* private mode */ }
}
export function forget() {
  try { localStorage.removeItem(KEY); window.dispatchEvent(new Event("evvora-passkey")); } catch { /* private mode */ }
}

export async function canUseBiometric(): Promise<boolean> {
  if (!browserSupportsWebAuthn()) return false;
  try { return await platformAuthenticatorIsAvailable(); } catch { return false; }
}

// ---------- the "use Face ID next time?" offer ----------

export function offerPending(): boolean {
  return typeof document !== "undefined" && document.cookie.split("; ").some((c) => c === `${OFFER_COOKIE}=1`);
}
export function clearOffer() {
  document.cookie = `${OFFER_COOKIE}=; Max-Age=0; path=/`;
}
export function dismissedRecently(): boolean {
  try { return Date.now() - Number(localStorage.getItem(DISMISS) ?? 0) < 30 * 86_400_000; } catch { return false; }
}
export function dismissOffer() {
  try { localStorage.setItem(DISMISS, String(Date.now())); } catch { /* private mode */ }
}

// ---------- ceremonies ----------

async function post<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined, credentials: "same-origin" });
  return r.json() as Promise<T>;
}

export const loginOptions = () => post<{ ok: boolean; options?: PublicKeyCredentialRequestOptionsJSON; message?: string }>("/api/auth/passkey/login/options");
export const registerOptions = () => post<{ ok: boolean; options?: PublicKeyCredentialCreationOptionsJSON; message?: string }>("/api/auth/passkey/register/options");

/** Call straight from the tap with options fetched beforehand: iPhone only shows Face ID from a tap. */
export async function signInNow(options: PublicKeyCredentialRequestOptionsJSON, next?: string | null) {
  const response = await startAuthentication({ optionsJSON: options });
  return post<{ ok: boolean; redirect?: string; name?: string | null; message?: string }>("/api/auth/passkey/login/verify", { response, next });
}

export async function registerNow(options: PublicKeyCredentialCreationOptionsJSON) {
  const response = await startRegistration({ optionsJSON: options });
  return post<{ ok: boolean; label?: string; name?: string; message?: string }>("/api/auth/passkey/register/verify", { response });
}

/** A cancelled system sheet is not an error worth showing. */
export const cancelled = (e: unknown) => e instanceof Error && (e.name === "NotAllowedError" || e.name === "AbortError");

/** "a passkey is on" reads wrong at the start of a sentence. */
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
