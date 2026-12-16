import type { NextConfig } from "next";
import { NATIVE_HOME, NATIVE_UA_PATTERN } from "./src/lib/native-app";

/** Route areas that hold, or will hold, PDF routes (route.ts) and pages whose actions render PDFs. */
const PDF_ROUTE_GLOBS = ["/clients/**", "/reports/**", "/visits/**", "/staff/**", "/incidents/**", "/billing/**", "/me/**", "/payroll/**", "/share/**"];
/** The font files @react-pdf reads at render time, resolved from the project root. */
const PDF_FONT_FILES = ["./src/fonts/**/*"];

const nextConfig: NextConfig = {
  // Container builds (Dockerfile sets BUILD_STANDALONE=1) emit a self-contained server in
  // .next/standalone. Vercel and local dev keep the default output.
  ...(process.env.BUILD_STANDALONE === "1" ? { output: "standalone" as const } : {}),
  serverExternalPackages: ["@electric-sql/pglite", "ssh2", "ssh2-sftp-client"],
  // Server actions refuse a request body over 1 MB by default, which silently failed every upload
  // form (client documents, personnel file, photos) past that. 4 MB is just under Vercel's hard cap
  // on a single request; Messages goes further by uploading in parts (messages/upload/route.ts).
  //
  // staleTimes (Dec 16, 2026): the client router keeps a visited page for 30s and a prefetched one
  // (sidebar hover, idle warm-up) for 180s, so switching back to a tab is instant. Every server
  // action that writes calls revalidatePath / revalidateTag (audited() drops the shell tag on every
  // write), and either one empties this whole client cache, so an edit always shows on the next view.
  experimental: { serverActions: { bodySizeLimit: "4mb" }, staleTimes: { dynamic: 30, static: 180 } },
  // Bottom-left so the dev indicator never sits on the corner hub (Sept 20, 2026).
  devIndicators: { position: "bottom-left" },
  // PDF routes load font files from disk at render time (src/lib/pdf-fonts.ts), so the fonts must be
  // traced into every serverless bundle that can draw a PDF. Keys are picomatch route globs, so a new
  // PDF route under any of these areas is covered without editing this file; anything elsewhere fails
  // src/evv/__tests__/pdf-tracing.test.ts until its area is added to PDF_ROUTE_GLOBS.
  outputFileTracingIncludes: Object.fromEntries(PDF_ROUTE_GLOBS.map((glob) => [glob, PDF_FONT_FILES])),
  // Defence in depth for a PHI app: no framing by other sites, no MIME sniffing, no plugins, forms
  // and navigations only to ourselves, workers only from our own files (pdf.js), no referrers leaking
  // record URLs. Next's own inline scripts need 'unsafe-inline'; development needs 'unsafe-eval' for HMR.
  async headers() {
    const dev = process.env.NODE_ENV !== "production";
    const csp = [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "worker-src 'self' blob:",
      "frame-src 'self' blob:",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; ");
    return [{
      source: "/(.*)",
      headers: [
        { key: "Content-Security-Policy", value: csp },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(self), geolocation=(self), microphone=(self), payment=()" },
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
      ],
    }];
  },
  // The phone app (mobile/, user agent contains "EVVoraApp") never shows the marketing site: App
  // Review rejects a store app that opens on pricing and "Book a demo". "/" and every public page
  // send it to /clock, which sends a signed-out caregiver to /login. See src/lib/native-app.ts.
  async redirects() {
    const native = [{ type: "header" as const, key: "user-agent", value: `.*(?:${NATIVE_UA_PATTERN}).*` }];
    return ["/", "/clinical", "/practice", "/pricing", "/questions", "/site/:path*"].map((source) => ({
      source,
      has: native,
      destination: NATIVE_HOME,
      permanent: false,
    }));
  },
  async rewrites() {
    // Wherever a login is required, a visitor with no session cookie gets the product website at "/"
    // instead of being bounced to /login. Signed-in staff still land on the app's home. Open-access
    // development keeps "/" as the app, since everyone there is signed in as the first admin.
    const loginRequired = process.env.NODE_ENV === "production" || process.env.REQUIRE_LOGIN === "1";
    return {
      beforeFiles: loginRequired
        ? [{ source: "/", missing: [{ type: "cookie" as const, key: "ehr_session" }], destination: "/site/index.html" }]
        : [],
      afterFiles: [
        { source: "/notes", destination: "/visits" },
        { source: "/notes/:path*", destination: "/visits/:path*" },
        // Marketing pages: each nav tab is its own static page under public/site/.
        { source: "/clinical", destination: "/site/clinical.html" },
        { source: "/practice", destination: "/site/practice.html" },
        { source: "/pricing", destination: "/site/pricing.html" },
        { source: "/questions", destination: "/site/questions.html" },
      ],
      fallback: [],
    };
  },
};

export default nextConfig;
