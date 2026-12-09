/**
 * Digital Asset Links for a future EVVora Android app: lets it use the website's client passkeys
 * (get_login_creds) and open /sign links. An empty list until ANDROID_PACKAGE_NAME and
 * ANDROID_SHA256_FINGERPRINT (comma-separated for more than one signing key) are set.
 */
export const dynamic = "force-dynamic";

export function GET() {
  const pkg = process.env.ANDROID_PACKAGE_NAME?.trim();
  const prints = (process.env.ANDROID_SHA256_FINGERPRINT ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const body = pkg && prints.length
    ? [{ relation: ["delegate_permission/common.get_login_creds", "delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: pkg, sha256_cert_fingerprints: prints } }]
    : [];
  return Response.json(body, { headers: { "Cache-Control": "public, max-age=3600" } });
}
