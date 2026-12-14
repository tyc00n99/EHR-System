/**
 * The shape every connectivity probe answers with (Dec 14, 2026). A probe is read-only: it may sign
 * in or list a folder, but it never uploads, posts a record or sends a message, and nothing in the
 * result carries a secret, a token or a client detail.
 *
 *  - `live`: a request really went to the service; `latencyMs` is the measured round trip.
 *  - `mock`: the mock adapter is selected, so nothing left the server.
 *  - `local`: configuration was read and something is missing, so no connection was attempted.
 */
export type ProbeMode = "live" | "mock" | "local";
export type ProbeStatus = "ok" | "warn" | "fail";

export interface ProbeCheck { label: string; ok: boolean; /** Not a failure, but not ready either (the live flag off). */ warn?: boolean }

export interface ProbeResult {
  ok: boolean;
  status: ProbeStatus;
  mode: ProbeMode;
  /** Only for `live`. */
  latencyMs: number | null;
  summary: string;
  checks: ProbeCheck[];
}

/** Every remote probe gives up after this long. */
export const PROBE_TIMEOUT_MS = 8_000;

export function probeStatus(checks: ProbeCheck[]): ProbeStatus {
  if (checks.some((c) => !c.ok && !c.warn)) return "fail";
  if (checks.some((c) => !c.ok)) return "warn";
  return "ok";
}

/** One plain line from an error, with anything that looks like a credential cut out. */
export function plainError(e: unknown, fallback: string): string {
  const raw = e instanceof Error ? e.message : typeof e === "string" ? e : fallback;
  return raw
    .replace(/(password|secret|token|authorization|client_secret)\s*[=:]\s*\S+/gi, "$1 hidden")
    .replace(/Bearer\s+\S+/gi, "Bearer hidden")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200) || fallback;
}

/** Rejects with a TimeoutError after `ms`, and hands a late value to `onLate` (to close a socket). */
export function withTimeout<T>(p: Promise<T>, ms: number, onLate?: (value: T) => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settled = false;
  const late = p.then((v) => { if (settled) onLate?.(v); return v; });
  late.catch(() => undefined);
  return Promise.race([
    late,
    new Promise<T>((_, reject) => { timer = setTimeout(() => { settled = true; reject(Object.assign(new Error(`No answer within ${Math.round(ms / 1000)} seconds`), { name: "TimeoutError" })); }, ms); }),
  ]).finally(() => { settled = true; clearTimeout(timer); });
}

export const isTimeout = (e: unknown) => e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
