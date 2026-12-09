/**
 * Relying-party settings for client passkeys. The rpID must stay the production domain for good:
 * a passkey is bound to it, and the future iOS / Android apps (and an App Clip) reuse the same
 * credentials through the .well-known association files.
 */
export const PRODUCTION_ORIGIN = "https://evvorahealth.com";

export interface RelyingParty {
  rpID: string;
  rpName: string;
  origin: string;
}

/**
 * `requestOrigin` is only used in development when WEBAUTHN_ORIGIN is not set, so `npm run dev`
 * on any port works. Production never trusts the request: it uses the env or the live domain.
 */
export function relyingParty(requestOrigin?: string | null): RelyingParty {
  const env = process.env;
  const prod = env.NODE_ENV === "production";
  const origin = (env.WEBAUTHN_ORIGIN?.trim() || (prod ? PRODUCTION_ORIGIN : requestOrigin || "http://localhost:3000")).replace(/\/+$/, "");
  const rpID = env.WEBAUTHN_RP_ID?.trim() || new URL(origin).hostname;
  return { rpID, rpName: env.WEBAUTHN_RP_NAME?.trim() || "EVVora", origin };
}

export const ENROLL_TTL_MS = 10 * 60_000;
export const SIGN_TTL_MS = 5 * 60_000;
/** Wrong signing-code attempts allowed when a client sets up Face ID from a signing link. */
export const MAX_PIN_ATTEMPTS = 5;
