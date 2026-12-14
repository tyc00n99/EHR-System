import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { api, ApiError, onAuthFailure, setToken } from "./api";
import { kvGet, kvSet, wipeQueue } from "./offline-queue";
import { lastPushToken, registerForPush } from "./push";
import { clearSession, hasFaceIdUnlock, loadSession, readUnlockSecret, saveSession } from "./secure";
import type { Profile } from "./types";
import { CAREGIVER_SESSION_MS, localLockState } from "./idle-policy";

/** Last touch anywhere in the app (the root view reports every touch). */
let lastActiveAt = Date.now();
export function noteActivity() {
  lastActiveAt = Date.now();
}

/**
 * Who is signed in. The shift token lasts 12 hours (the server's limit for caregivers); after 2
 * hours idle the server locks it, and the phone applies the same two limits itself (idle-policy.ts,
 * tested against the server's policy) so a phone with no signal still locks on time. It also locks
 * after 5 minutes in the background or on a cold start. Unlocking is Face ID / Touch ID, which releases a secret the server checks;
 * a lock never loses the visit in progress, which lives on the server and in the encrypted queue.
 */

type Status = "loading" | "signed_out" | "locked" | "ready";

interface SessionValue {
  status: Status;
  profile: Profile | null;
  faceId: boolean;
  signIn(identifier: string, password: string): Promise<{ twoStep: string } | null>;
  verifyTwoStep(challenge: string, code: string): Promise<void>;
  unlock(): Promise<"ok" | "cancelled" | "signed_out">;
  signOut(): Promise<void>;
  /** Back to the password screen, keeping anything still waiting to send. */
  switchToPassword(): Promise<void>;
}

const Ctx = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [faceId, setFaceId] = useState(false);
  const token = useRef<string | null>(null);
  const backgroundAt = useRef<number | null>(null);
  const signedInAt = useRef<number | null>(null);

  /**
   * An expired or revoked session keeps the unsent queue: the caregiver signs in again and it
   * sends. Only an explicit sign-out, or a different caregiver signing in on this phone, wipes it.
   */
  const forget = useCallback(async (wipe = false) => {
    token.current = null;
    signedInAt.current = null;
    setToken(null);
    await clearSession();
    if (wipe) await wipeQueue().catch(() => {});
    setProfile(null);
    setStatus("signed_out");
  }, []);

  useEffect(() => {
    (async () => {
      const s = await loadSession();
      if (!s) return setStatus("signed_out");
      token.current = s.token;
      signedInAt.current = new Date(s.expiresAt).getTime() - CAREGIVER_SESSION_MS;
      setToken(s.token);
      setProfile(s.profile);
      setFaceId(await hasFaceIdUnlock());
      setStatus("locked");
    })().catch(() => setStatus("signed_out"));
  }, []);

  useEffect(() => {
    onAuthFailure((kind) => {
      if (kind === "locked") setStatus((s) => (s === "ready" ? "locked" : s));
      else void forget();
    });
  }, [forget]);

  useEffect(() => {
    const check = () => {
      if (signedInAt.current == null) return;
      const st = localLockState({ signedInAt: signedInAt.current, lastActiveAt, backgroundedAt: backgroundAt.current }, Date.now());
      // 12 hours are up: back to the password screen. Unsent records stay and go after sign-in.
      if (st === "expired") void forget(false);
      else if (st === "locked") setStatus((s) => (s === "ready" ? "locked" : s));
    };
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "background") backgroundAt.current = Date.now();
      if (next === "active") {
        check();
        backgroundAt.current = null;
      }
    });
    const timer = setInterval(check, 60_000);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, [forget]);

  const finish = useCallback(async (r: { token: string; unlockSecret: string; expiresAt: string; profile: Profile }) => {
    const owner = await kvGet<string>("owner").catch(() => null);
    if (owner && owner !== r.profile.staffId) await wipeQueue().catch(() => {});
    await kvSet("owner", r.profile.staffId).catch(() => {});
    const { faceId: on } = await saveSession(r);
    token.current = r.token;
    signedInAt.current = new Date(r.expiresAt).getTime() - CAREGIVER_SESSION_MS;
    noteActivity();
    setToken(r.token);
    setProfile(r.profile);
    setFaceId(on);
    setStatus("ready");
    void registerForPush();
  }, []);

  const value = useMemo<SessionValue>(() => ({
    status,
    profile,
    faceId,
    async signIn(identifier, password) {
      const r = await api.login({ identifier, password });
      if ("twoStep" in r) return { twoStep: r.challenge };
      await finish(r);
      return null;
    },
    async verifyTwoStep(challenge, code) {
      const r = await api.login({ challenge, code });
      if ("twoStep" in r) throw new ApiError(400, "TWO_STEP", "Enter the code from your authenticator app.");
      await finish(r);
    },
    async unlock() {
      const secret = await readUnlockSecret();
      if (!secret || !token.current) return "cancelled";
      try {
        await api.unlock(token.current, secret);
      } catch (e) {
        // Face ID passed on this phone. With no signal the shift goes on; the server checks again
        // on the next request that reaches it.
        if (!(e instanceof ApiError && e.offline)) {
          await forget();
          return "signed_out";
        }
      }
      noteActivity();
      setStatus("ready");
      void registerForPush();
      return "ok";
    },
    async signOut() {
      await api.logout(lastPushToken() ?? undefined).catch(() => {});
      await forget(true);
    },
    async switchToPassword() {
      await forget(false);
    },
  }), [status, profile, faceId, finish, forget]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}
