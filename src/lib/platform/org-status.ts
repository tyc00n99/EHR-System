/**
 * Agency status rules (Dec 13, 2026). Pure, so tests and both sign-in paths share one answer.
 * Only `suspended` blocks the app; `past_due` keeps working so a late card never strands a shift.
 */
export type OrganizationStatus = "active" | "trial" | "past_due" | "suspended";

export const SUPPORT_EMAIL = "support@evvorahealth.com";
export const SUSPENDED_MESSAGE = `Account suspended — contact ${SUPPORT_EMAIL}`;

/** Whether a login of an agency in this status may use the app. Platform admins always may (to fix it). */
export function mayUseApp(status: OrganizationStatus | null | undefined, isPlatformAdmin = false): boolean {
  return isPlatformAdmin || status !== "suspended";
}
