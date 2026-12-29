import type { MetadataRoute } from "next";
import type { CategoryNode } from "@toumun/contracts";
import { api } from "@/lib/api";
import { absoluteUrl } from "@/lib/seo";

/** Rebuilt at most once an hour; search engines don't need fresher. */
export const revalidate = 3600;

const LEGAL = [
  "terms",
  "privacy",
  "returns",
  "shipping",
  "cancellation",
  "grievance",
  "ranking",
  "dark-patterns",
];
/** The API pages search 48 at a time and stops at offset 10,000, well under the 50,000-URL sitemap limit. */
const PAGE = 48;
const MAX_PAGES = 200;

function flatten(nodes: CategoryNode[]): CategoryNode[] {
  return nodes.flatMap((n) => [n, ...flatten(n.children)]);
}

async function allProducts(): Promise<{ slug: string }[]> {
  const out: { slug: string }[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < MAX_PAGES; i++) {
    const r = await api.catalog.search({ q: "", sort: "newest", limit: PAGE, cursor });
    out.push(...r.page.items.map((p) => ({ slug: p.slug })));
    if (!r.page.nextCursor) break;
    cursor = r.page.nextCursor;
  }
  return out;
}

/**
 * Public pages only: home, categories, shops and products. Account, cart, checkout and order pages are
 * private and stay out (robots.ts disallows them too). If the API is down, the static pages still go out.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const staticPages: MetadataRoute.Sitemap = [
    { url: absoluteUrl("/"), lastModified: now, changeFrequency: "daily", priority: 1 },
    { url: absoluteUrl("/categories"), changeFrequency: "weekly", priority: 0.8 },
    { url: absoluteUrl("/shops"), changeFrequency: "daily", priority: 0.8 },
    { url: absoluteUrl("/sell"), changeFrequency: "monthly", priority: 0.5 },
    { url: absoluteUrl("/help"), changeFrequency: "monthly", priority: 0.4 },
  ];

  const [categories, shops, products, legal] = await Promise.all([
    api.catalog
      .categories({})
      .then(flatten)
      .catch(() => []),
    api.catalog.stores({}).catch(() => []),
    allProducts().catch(() => []),
    // Only the policies that are published: an unpublished one is a "not found" page and has no place here.
    Promise.all(
      LEGAL.map((slug) =>
        api.content
          .page({ slug })
          .then(() => slug)
          .catch(() => null),
      ),
    ),
  ]);

  return [
    ...staticPages,
    ...legal
      .filter((slug): slug is string => slug !== null)
      .map((slug) => ({
        url: absoluteUrl(`/legal/${slug}`),
        changeFrequency: "yearly" as const,
        priority: 0.2,
      })),
    ...categories.map((c) => ({
      url: absoluteUrl(c.href),
      changeFrequency: "daily" as const,
      priority: 0.7,
    })),
    ...shops.map((s) => ({
      url: absoluteUrl(`/s/${s.slug}`),
      changeFrequency: "daily" as const,
      priority: 0.7,
    })),
    ...products.map((p) => ({
      url: absoluteUrl(`/p/${p.slug}`),
      changeFrequency: "weekly" as const,
      priority: 0.6,
    })),
  ];
}
