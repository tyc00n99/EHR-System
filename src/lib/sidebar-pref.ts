/** The office sidebar's remembered state, read by the server so a reload never flashes it open. */
export const SIDEBAR_COOKIE = "evvora_sidebar";
export type DockPref = "docked" | "collapsed";
export function readDockPref(value: string | undefined): DockPref {
  return value === "collapsed" ? "collapsed" : "docked";
}
