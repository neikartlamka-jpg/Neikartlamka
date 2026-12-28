import type { MetadataRoute } from "next";
import { createTranslator } from "@toumun/i18n";

/** Lets phones add NEIKart to the home screen with the right name, colour and icon. */
export default function manifest(): MetadataRoute.Manifest {
  const t = createTranslator();
  return {
    name: t("web.meta.siteTitle"),
    short_name: "NEIKart",
    description: t("web.meta.manifestDescription"),
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#022a6d",
    lang: "en-IN",
    categories: ["shopping", "food"],
    icons: [
      { src: "/brand/mark-192.webp", sizes: "192x192", type: "image/webp" },
      { src: "/brand/mark-512.png", sizes: "512x512", type: "image/png" },
      { src: "/brand/mark-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
