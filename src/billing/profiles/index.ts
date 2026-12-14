import { MHCP_FFS_V1, MHCP_FFS_V2 } from "./mhcp-ffs";
import { MN_MCOS, UCARE_V0 } from "./mn-mco";
import type { PayerProfile } from "./types";

export type { PayerProfile } from "./types";
export { MN_MCOS, mcoForName } from "./mn-mco";

/** Every profile version ever used. Never delete one: claim versions point at them. */
const PROFILES: PayerProfile[] = [MHCP_FFS_V1, MHCP_FFS_V2, UCARE_V0, ...MN_MCOS];

export const DEFAULT_PROFILE = MHCP_FFS_V2;

export function payerProfile(key: string, version: string): PayerProfile {
  const p = PROFILES.find((x) => x.key === key && x.version === version);
  if (!p) throw new Error(`Unknown payer profile ${key}@${version}`);
  return p;
}

/** The newest version of a profile key, for screens that only need its labels. */
export function latestProfile(key: string): PayerProfile | null {
  return PROFILES.filter((p) => p.key === key).at(-1) ?? null;
}
