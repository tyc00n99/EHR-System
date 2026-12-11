import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { DEFAULT_THEME, THEME_BOOT } from "@/components/theme-switcher";
import { cn } from "@/lib/utils";
import { NativeStatusBar } from "@/components/native-status-bar";

// The interface face is Geist (Dec 9, 2026, user's pick over Inter, Libre Franklin and Public Sans).
const geist = localFont({
  variable: "--font-geist",
  display: "swap",
  src: [
    { path: "../fonts/Geist-variable.woff2", weight: "100 900", style: "normal" },
    { path: "../fonts/Geist-variable-italic.woff2", weight: "100 900", style: "italic" },
  ],
});

// Headings are Newsreader (Type B, Dec 11, 2026), a variable serif with an optical-size axis, so a
// 32px title and a 24px drawer name each get the cut drawn for their size. Served from src/fonts
// like Geist and Plex Mono: the build never reaches a font CDN.
const newsreader = localFont({
  variable: "--font-newsreader",
  display: "swap",
  adjustFontFallback: "Times New Roman",
  src: [{ path: "../fonts/Newsreader-variable.woff2", weight: "200 800", style: "normal" }],
});

const ibmPlexMono = localFont({
  variable: "--font-plex-mono",
  src: [
    { path: "../fonts/IBMPlexMono-400.woff2", weight: "400", style: "normal" },
    { path: "../fonts/IBMPlexMono-500.woff2", weight: "500", style: "normal" },
  ],
});

export const metadata: Metadata = {
  title: { default: "EVVora", template: "%s | EVVora" },
  description: "Electronic health record for Minnesota 245D-licensed providers",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "default", title: "EVVora" },
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning data-theme={DEFAULT_THEME} className={cn("h-full", geist.variable, newsreader.variable, ibmPlexMono.variable)}>
      <body className="min-h-full">
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
        <NativeStatusBar />
        {children}
      </body>
    </html>
  );
}
