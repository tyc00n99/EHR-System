import type { CapacitorConfig } from "@capacitor/cli";

/**
 * EVVora caregiver app: a native shell that carries the hosted web app, so the store download
 * and the website are always the same product.
 *
 * It opens on /clock (a signed-out caregiver is sent to /login first). Set CAP_SERVER_URL before
 * `npx cap sync` to point a build at a preview or a local dev server. Production must stay on
 * evvorahealth.com: client Face ID passkeys are bound to that domain.
 *
 * The web app recognises the shell by "EVVoraApp" in the user agent (src/lib/native-app.ts) and
 * never shows it the marketing site.
 */
const config: CapacitorConfig = {
  appId: "com.evvora.caregiver",
  appName: "EVVora",
  webDir: "www",
  appendUserAgent: "EVVoraApp/1.0 Capacitor",
  backgroundColor: "#FFFFFF",
  server: {
    url: process.env.CAP_SERVER_URL ?? "https://evvorahealth.com/clock",
    cleartext: false,
  },
  ios: {
    // The page pads itself with env(safe-area-inset-*), so the webview must not inset it again.
    contentInset: "never",
    backgroundColor: "#FFFFFF",
  },
  android: {
    backgroundColor: "#FFFFFF",
  },
  plugins: {
    // Android 15+ (API 35–37) is always edge-to-edge: Capacitor passes the bar heights to the page
    // as env(safe-area-inset-*) and --safe-area-inset-* variables, and the page pads with them.
    SystemBars: {
      insetsHandling: "css",
      initialViewportFitValueHint: "cover",
      style: "LIGHT",
    },
    // Dark icons on white. overlaysWebView and backgroundColor only take effect below Android 15.
    StatusBar: {
      overlaysWebView: false,
      style: "LIGHT",
      backgroundColor: "#FFFFFF",
    },
  },
};

export default config;
