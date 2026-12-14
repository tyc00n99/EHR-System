import { withCronHeartbeat } from "@/lib/cron-heartbeat";
import { pollAllAgencies } from "./poll";

/** Scheduled Waystar read (the work is in ./poll.ts). Heartbeat recorded under "billing-poll". */
export const maxDuration = 60;
export const GET = withCronHeartbeat("billing-poll", pollAllAgencies);
