import Constants from "expo-constants";
import type { LoginResponse, OpenShift, QueuedOp, SyncOp, SyncResult, Today } from "./types";

/** The agency server. Production is evvorahealth.com; `extra.apiUrl` in app.json points a dev build elsewhere. */
export const API_URL: string = ((Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ?? "https://evvorahealth.com").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
  /** No network, DNS failure or timeout: the request never reached the agency. */
  get offline() {
    return this.status === 0;
  }
}

let currentToken: string | null = null;
let onAuthProblem: ((kind: "signed_out" | "locked") => void) | null = null;

export function setToken(t: string | null) {
  currentToken = t;
}
export function onAuthFailure(fn: (kind: "signed_out" | "locked") => void) {
  onAuthProblem = fn;
}

async function call<T>(path: string, init: { method?: string; body?: unknown; form?: FormData; auth?: boolean; timeoutMs?: number } = {}): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), init.timeoutMs ?? 15_000);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: init.method ?? (init.body === undefined && !init.form ? "GET" : "POST"),
      headers: {
        accept: "application/json",
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
        ...(init.auth !== false && currentToken ? { authorization: `Bearer ${currentToken}` } : {}),
      },
      body: init.form ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
      signal: ctl.signal,
    });
  } catch {
    throw new ApiError(0, "OFFLINE", "No connection to the agency.");
  } finally {
    clearTimeout(timer);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } } & T;
  if (!res.ok) {
    const code = data.error?.code ?? "ERROR";
    if (init.auth !== false && res.status === 401) onAuthProblem?.("signed_out");
    if (init.auth !== false && res.status === 423 && code === "LOCKED") onAuthProblem?.("locked");
    throw new ApiError(res.status, code, data.error?.message ?? "Something went wrong. Try again.");
  }
  return data;
}

export const api = {
  login: (body: { identifier: string; password: string } | { challenge: string; code: string }) =>
    call<LoginResponse>("/api/mobile/auth/login", { body, auth: false }),
  unlock: (token: string, unlockSecret: string) => {
    setToken(token);
    return call<{ ok: true }>("/api/mobile/auth/unlock", { body: { unlockSecret } });
  },
  logout: (expoPushToken?: string) => call<{ ok: true }>("/api/mobile/auth/logout", { body: { expoPushToken } }),
  today: () => call<Today>("/api/mobile/today"),
  sync: (ops: SyncOp[]) => call<{ results: SyncResult[] }>("/api/mobile/evv/sync", { body: { ops }, timeoutMs: 30_000 }),
  /** One voice note as multipart: the audio file plus the event fields. Idempotent on clientEventId. */
  voice: (op: Extract<QueuedOp, { type: "voice_note" }>) => {
    const form = new FormData();
    form.append("clientEventId", op.clientEventId);
    form.append("recordedAt", op.recordedAt);
    form.append("offline", op.offline ? "true" : "false");
    form.append("durationMs", String(Math.round(op.durationMs)));
    if (op.visitId) form.append("visitId", op.visitId);
    else if (op.clockInEventId) form.append("clockInEventId", op.clockInEventId);
    // React Native's FormData takes a { uri, name, type } descriptor for a file on disk.
    form.append("file", { uri: op.fileUri, name: `${op.clientEventId}.m4a`, type: op.mimeType } as unknown as Blob);
    return call<{ result: SyncResult }>("/api/mobile/evv/voice", { form, timeoutMs: 60_000 });
  },
  pushToken: (expoPushToken: string, platform: "ios" | "android") => call<{ ok: true }>("/api/mobile/push-token", { body: { expoPushToken, platform } }),
  openShifts: () => call<{ shifts: OpenShift[] }>("/api/mobile/open-shifts"),
  claim: (shiftId: string) => call<{ ok: true }>(`/api/mobile/open-shifts/${shiftId}/claim`, { body: {} }),
};
