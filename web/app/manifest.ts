import type { MetadataRoute } from "next";

export const dynamic = "force-dynamic";

export default function manifest(): MetadataRoute.Manifest {
  const appName = process.env.PI_WEB_APP_NAME?.trim() || "SeekBrain";
  return {
    id: "/",
    name: appName,
    short_name: appName,
    description: "SeekBrain scientific research workspace",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#141523",
    categories: ["developer", "productivity"],
    lang: "en",
    icons: [
      {
        src: "/brand/seekbrain-icon-192-v2.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/brand/seekbrain-icon-512-v2.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
