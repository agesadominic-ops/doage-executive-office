import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "DOAGE Executive Office",
    short_name: "DOAGE",
    description: "AI-powered executive office and chief of staff",
    start_url: "/today",
    scope: "/",
    display: "standalone",
    background_color: "#0E1A2B",
    theme_color: "#0E1A2B",
    icons: [
      { src: "/brand/app-icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/app-icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/brand/app-icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
