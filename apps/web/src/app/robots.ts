import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/seo";

/** Shop pages are for everyone; anything personal (account, cart, checkout, orders) is not for crawlers. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/account",
        "/cart",
        "/checkout",
        "/orders",
        "/track/",
        "/invoice/",
        "/compare",
        "/design",
      ],
    },
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}
