import { withCronHeartbeat } from "@/lib/cron-heartbeat";
import { pollAllAgencies } from "../billing-poll/poll";

/** Older schedule name for the Waystar read; same work as billing-poll, its own heartbeat. */
export const maxDuration = 60;
export const GET = withCronHeartbeat("claims", pollAllAgencies);
