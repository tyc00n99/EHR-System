import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "EVVora",
    short_name: "EVVora",
    description: "Clock in and out, record tasks and write the note.",
    start_url: "/clock",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    // The Vora mark on a full-bleed ink square (Dec 14, 2026). The mark sits inside the maskable
    // safe zone, so the same file serves as the maskable icon.
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
