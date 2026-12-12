import localFont from "next/font/local";

/**
 * The three handwritten signature faces for on-screen previews, served from this site (the CSP allows
 * fonts from self only). The PDF registers the same files through src/lib/pdf-fonts.ts.
 */
export const greatVibes = localFont({ src: "../../fonts/GreatVibes-Regular.ttf", display: "swap", weight: "400", preload: false });
export const dancingScript = localFont({ src: "../../fonts/DancingScript-SemiBold.woff2", display: "swap", weight: "600", preload: false });
export const caveat = localFont({ src: "../../fonts/Caveat-SemiBold.woff2", display: "swap", weight: "600", preload: false });
