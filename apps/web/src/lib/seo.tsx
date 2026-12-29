import { headers } from "next/headers";
import { mediaSrc } from "./media";
import { CONTACT } from "@toumun/domain";

/** The public site origin, without a trailing slash. Canonical URLs, the sitemap and JSON-LD use it. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(
  /\/$/,
  "",
);

export const SITE_NAME = "NEIKart";

/** "/p/rice" → "https://neikart.in/p/rice". */
export const absoluteUrl = (path: string) =>
  `${SITE_URL}${path.startsWith("/") ? path : `/${path}`}`;

/** Full-size image URL for structured data and social cards (search engines want absolute URLs). */
export const imageUrl = (key: string | null | undefined, size: 800 | 1600 = 800) => {
  const src = mediaSrc(key, size);
  return src ? (src.startsWith("http") ? src : absoluteUrl(src)) : null;
};

type Json = Record<string, unknown>;

/** A JSON-LD block. `<` is escaped so text from sellers can never close the script tag. */
export async function JsonLd({ data }: { data: Json | Json[] }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    // React writes script text as-is (no HTML escaping), so this stays valid JSON.
    <script type="application/ld+json" nonce={nonce}>
      {JSON.stringify(data).replace(/</g, "\\u003c")}
    </script>
  );
}

/** BreadcrumbList from the trail shown on the page (Home first). */
export function breadcrumbLd(trail: { name: string; href: string }[]): Json {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [{ name: "Home", href: "/" }, ...trail].map((b, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: b.name,
      item: absoluteUrl(b.href),
    })),
  };
}

/** The marketplace itself, for the home page. */
export function organizationLd(): Json[] {
  return [
    {
      "@context": "https://schema.org",
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: SITE_NAME,
      url: SITE_URL,
      logo: absoluteUrl("/brand/logo.png"),
      areaServed: { "@type": "City", name: "Churachandpur (Lamka), Manipur" },
      email: CONTACT.email,
      telephone: CONTACT.phone,
      address: {
        "@type": "PostalAddress",
        streetAddress: CONTACT.street,
        addressLocality: CONTACT.city,
        addressRegion: CONTACT.region,
        postalCode: CONTACT.pincode,
        addressCountry: "IN",
      },
      contactPoint: {
        "@type": "ContactPoint",
        contactType: "customer support",
        telephone: CONTACT.phone,
        email: CONTACT.email,
        areaServed: "IN",
      },
    },
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      name: SITE_NAME,
      url: SITE_URL,
      inLanguage: "en-IN",
      publisher: { "@id": `${SITE_URL}/#organization` },
      potentialAction: {
        "@type": "SearchAction",
        target: { "@type": "EntryPoint", urlTemplate: `${SITE_URL}/search?q={search_term_string}` },
        "query-input": "required name=search_term_string",
      },
    },
  ];
}

/** Paise → "123.45" for schema.org prices. */
export const ldPrice = (paise: number) => (paise / 100).toFixed(2);

interface ProductLdInput {
  id: string;
  slug: string;
  title: string;
  description: string;
  brand: string | null;
  images: { key: string }[];
  ratingAvg: number;
  ratingCount: number;
  variants: { id: string; pricePaise: number; available: number }[];
  store: { name: string; slug: string; isPlatformOwned: boolean };
  secondHand: unknown;
  reviews: { authorName: string; rating: number; body: string; createdAt: string }[];
}

/** schema.org Product with its offer(s) and, once it has ratings, aggregateRating and a few reviews. */
export function productLd(p: ProductLdInput): Json {
  const url = absoluteUrl(`/p/${p.slug}`);
  const prices = p.variants.map((v) => v.pricePaise);
  const inStock = p.variants.some((v) => v.available > 0);
  const seller = {
    "@type": "Organization",
    name: p.store.isPlatformOwned ? SITE_NAME : p.store.name,
    url: p.store.isPlatformOwned ? SITE_URL : absoluteUrl(`/s/${p.store.slug}`),
  };
  const common = {
    priceCurrency: "INR",
    availability: inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
    itemCondition: p.secondHand
      ? "https://schema.org/UsedCondition"
      : "https://schema.org/NewCondition",
    url,
    seller,
  };
  const offers =
    prices.length > 1 && Math.min(...prices) !== Math.max(...prices)
      ? {
          "@type": "AggregateOffer",
          lowPrice: ldPrice(Math.min(...prices)),
          highPrice: ldPrice(Math.max(...prices)),
          offerCount: prices.length,
          ...common,
        }
      : { "@type": "Offer", price: ldPrice(prices[0] ?? 0), ...common };
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    "@id": `${url}#product`,
    name: p.title,
    description: p.description.slice(0, 5000),
    sku: p.variants[0]?.id ?? p.id,
    url,
    image: p.images.map((i) => imageUrl(i.key, 1600)).filter(Boolean),
    ...(p.brand ? { brand: { "@type": "Brand", name: p.brand } } : {}),
    offers,
    ...(p.ratingCount > 0
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: p.ratingAvg.toFixed(1),
            reviewCount: p.ratingCount,
            bestRating: 5,
            worstRating: 1,
          },
          review: p.reviews.slice(0, 5).map((r) => ({
            "@type": "Review",
            author: { "@type": "Person", name: r.authorName },
            datePublished: r.createdAt.slice(0, 10),
            reviewBody: r.body,
            reviewRating: {
              "@type": "Rating",
              ratingValue: r.rating,
              bestRating: 5,
              worstRating: 1,
            },
          })),
        }
      : {}),
  };
}

interface ShopLdInput {
  slug: string;
  name: string;
  tagline: string | null;
  story: string | null;
  address: string;
  phone: string;
  locality: string;
  ratingAvg: number;
  ratingCount: number;
  logoImage: { key: string } | null;
  coverImage: { key: string } | null;
  hours: Record<string, [string, string] | null> | null;
}

const DAY_NAMES: Record<string, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

/** schema.org LocalBusiness (a Store) for a shop page. */
export function shopLd(s: ShopLdInput): Json {
  const url = absoluteUrl(`/s/${s.slug}`);
  const image = imageUrl((s.logoImage ?? s.coverImage)?.key, 800);
  return {
    "@context": "https://schema.org",
    "@type": "Store",
    "@id": `${url}#store`,
    name: s.name,
    url,
    ...(s.tagline || s.story ? { description: (s.tagline ?? s.story ?? "").slice(0, 500) } : {}),
    ...(image ? { image } : {}),
    telephone: s.phone,
    address: {
      "@type": "PostalAddress",
      streetAddress: s.address,
      addressLocality: `${s.locality}, Churachandpur`,
      addressRegion: "Manipur",
      addressCountry: "IN",
    },
    ...(s.hours
      ? {
          openingHoursSpecification: Object.entries(s.hours).flatMap(([d, h]) =>
            h && DAY_NAMES[d]
              ? [
                  {
                    "@type": "OpeningHoursSpecification",
                    dayOfWeek: DAY_NAMES[d],
                    opens: h[0],
                    closes: h[1],
                  },
                ]
              : [],
          ),
        }
      : {}),
    ...(s.ratingCount > 0
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: s.ratingAvg.toFixed(1),
            reviewCount: s.ratingCount,
            bestRating: 5,
          },
        }
      : {}),
    parentOrganization: { "@id": `${SITE_URL}/#organization` },
  };
}
