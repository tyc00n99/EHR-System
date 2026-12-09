/**
 * Lets a future EVVora iOS app (and its App Clip) use the same client passkeys as the website,
 * bound to this domain, so nobody enrols twice. Empty lists until APPLE_TEAM_ID and IOS_BUNDLE_ID
 * are set. Served as JSON with no file extension, as Apple requires.
 */
export const dynamic = "force-dynamic";

export function GET() {
  const team = process.env.APPLE_TEAM_ID?.trim();
  const bundle = process.env.IOS_BUNDLE_ID?.trim();
  const clip = process.env.IOS_APP_CLIP_BUNDLE_ID?.trim() || (bundle ? `${bundle}.Clip` : null);
  const app = team && bundle ? `${team}.${bundle}` : null;
  const appClip = team && clip ? `${team}.${clip}` : null;
  const body = {
    webcredentials: { apps: [app, appClip].filter(Boolean) },
    applinks: { details: app ? [{ appIDs: [app], components: [{ "/": "/sign/*" }] }] : [] },
    appclips: { apps: appClip ? [appClip] : [] },
  };
  return Response.json(body, { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" } });
}
