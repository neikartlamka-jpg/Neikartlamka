import { oc } from "@orpc/contract";
import { z } from "zod";
import {
  CategoryNode,
  Image,
  ImageRef,
  LngLat,
  OfferInfo,
  Page,
  Paise,
  ProductCard,
  SortOption,
  StoreCard,
  Uuid,
  WithPoint,
} from "./common";

const Filters = z
  .object({
    minPrice: Paise.optional(),
    maxPrice: Paise.optional(),
    storeSlugs: z.array(z.string()).max(20).optional(),
    minRating: z.number().min(1).max(5).optional(),
    origin: z.array(z.string()).max(10).optional(),
    inStock: z.boolean().optional(),
    /** Brand slugs (multi-select). */
    brands: z.array(z.string().max(80)).max(20).optional(),
    /** "New / Second hand" filter (phase1plan.md 9.11). */
    condition: z.enum(["new", "second_hand"]).optional(),
    /** In stock at a shop that is open and can still deliver today (same estimate as the cards). */
    deliveryToday: z.boolean().optional(),
  })
  .strict();
export type ListingFiltersInput = z.infer<typeof Filters>;

const Facets = z.object({
  stores: z.array(z.object({ slug: z.string(), name: z.string(), count: z.number().int() })),
  brands: z.array(z.object({ slug: z.string(), name: z.string(), count: z.number().int() })),
  /** How many matching products are in stock, and how many are new / second hand. */
  availability: z.object({
    inStock: z.number().int(),
    newCount: z.number().int(),
    secondHandCount: z.number().int(),
  }),
  origins: z.array(z.object({ value: z.string(), count: z.number().int() })),
  price: z.object({ min: Paise, max: Paise }),
});

const Breadcrumb = z.object({ name: z.string(), href: z.string() });

export const ProductDetail = z.object({
  id: Uuid,
  slug: z.string(),
  title: z.string(),
  brand: z.string().nullable(),
  brandSlug: z.string().nullable().default(null),
  description: z.string(),
  highlights: z.array(z.string()),
  images: z.array(Image),
  breadcrumbs: z.array(Breadcrumb),
  category: z.object({ name: z.string(), path: z.string(), returnWindowDays: z.number().int() }),
  ratingAvg: z.number(),
  ratingCount: z.number().int(),
  soldCount: z.number().int(),
  /** @deprecated Always false: a product page is never a paid placement, so it never says "Sponsored". Kept so older app builds still parse. */
  isSponsored: z.boolean(),
  countryOfOrigin: z.string(),
  hsnCode: z.string().nullable(),
  gstRateBps: z.number().int(),
  legal: z.record(z.string(), z.string()),
  attrs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  optionAxes: z.array(z.object({ name: z.string(), values: z.array(z.string()) })),
  variants: z.array(
    z.object({
      id: Uuid,
      options: z.record(z.string(), z.string()),
      /** What it costs now, after any seller offer. */
      pricePaise: Paise,
      mrpPaise: Paise,
      offer: OfferInfo.nullable().default(null),
      available: z.number().int(),
      /** Lowest price in the last 30 days — shown whenever a price drop is shown (E-Commerce Rules 2026). */
      lowest30dPaise: Paise,
    }),
  ),
  store: StoreCard.extend({
    sellerLegalName: z.string(),
    gstin: z.string().nullable(),
    msmeNo: z.string().nullable(),
    address: z.string(),
    phone: z.string(),
  }),
  delivery: z.object({
    deliverable: z.boolean(),
    /** "Today, in 30–40 minutes", "Tomorrow, 8–9 am", or for a made-to-order item "Made to order: ready in 12 days, then delivered". */
    etaText: z.string(),
    /** The fee checkout will charge from this shop at the customer's point (admin rules, phase1plan.md 9.7). */
    feePaise: Paise,
    freeAbovePaise: Paise.nullable(),
    /** Made to order: days the seller needs before it can be delivered. Null for an item in stock. */
    madeToOrderDays: z.number().int().positive().nullable().default(null),
  }),
  reviews: z.array(
    z.object({
      id: Uuid,
      authorName: z.string(),
      rating: z.number().int(),
      body: z.string(),
      createdAt: z.string(),
      sellerReply: z.string().nullable(),
      /** Written against a delivered order item ("Verified purchase"). */
      verified: z.boolean().default(false),
      edited: z.boolean().default(false),
      /** Photo ids, served by the API at GET /reviews/photo/:id (hidden photos are left out). */
      photos: z.array(Uuid).default([]),
    }),
  ),
  ratingBreakdown: z.array(z.number().int()).length(5),
  related: z.array(ProductCard),
  /** Other items from the same shop (newest clients show a "More from this shop" rail). */
  fromStore: z.array(ProductCard).default([]),
  /** Present only for a used/second-hand listing (phase1plan.md 9.11). Null for a new item. */
  secondHand: z
    .object({
      condition: z.enum(["like_new", "good", "fair", "for_parts"]),
      conditionNote: z.string().nullable(),
      priceWhenNewPaise: Paise.nullable(),
      hasBillAndBox: z.boolean(),
      /** How old it is, as the seller wrote it. Null when not given. */
      usedAge: z.string().nullable().default(null),
      /** Warranty left, as the seller wrote it. Null when none. */
      warrantyLeft: z.string().nullable().default(null),
    })
    .nullable(),
});
export type ProductDetail = z.infer<typeof ProductDetail>;

export const BrandItem = z.object({
  id: Uuid,
  name: z.string(),
  slug: z.string(),
  productCount: z.number().int(),
});
export type BrandItem = z.infer<typeof BrandItem>;

/** One column of the /compare table. */
export const CompareItem = z.object({
  id: Uuid,
  slug: z.string(),
  title: z.string(),
  brand: z.string().nullable(),
  image: ImageRef,
  category: z.object({ name: z.string(), path: z.string() }),
  pricePaise: Paise,
  mrpPaise: Paise,
  discountPercent: z.number().int(),
  ratingAvg: z.number(),
  ratingCount: z.number().int(),
  inStock: z.boolean(),
  defaultVariantId: Uuid,
  store: z.object({
    name: z.string(),
    slug: z.string(),
    locality: z.string(),
    isPlatformOwned: z.boolean(),
    ratingAvg: z.number(),
  }),
  /** "New" or the second-hand condition label. */
  condition: z.string(),
  countryOfOrigin: z.string(),
  returnWindowDays: z.number().int(),
  delivery: z.object({ deliverable: z.boolean(), etaText: z.string(), feePaise: Paise }),
  attrs: z.record(z.string(), z.string()),
  highlights: z.array(z.string()),
});
export type CompareItem = z.infer<typeof CompareItem>;

/** A home promotional banner (admin-managed). `isSponsored` banners must carry a visible "Sponsored" label. */
export const HomeBanner = z.object({
  title: z.string(),
  subtitle: z.string().nullable(),
  href: z.string(),
  image: ImageRef,
  isSponsored: z.boolean(),
  /** A paid banner (admin Marketing → Advertisements): views and clicks are counted. */
  adId: Uuid.optional(),
});
export type HomeBanner = z.infer<typeof HomeBanner>;

/** Most home banners returned at once (the set is browsed by hand, never on a timer). */
export const HOME_BANNERS_MAX = 8;

/** "Latest products" (new arrivals) leaves second-hand items out (phase1plan.md 9.11). Web and apps send these filters. */
export const LATEST_PRODUCTS_FILTERS = { condition: "new" } as const satisfies ListingFiltersInput;

/**
 * One block of the home page, in the order the admin's homepage manager published (phase2plan.md 4.10). Only
 * switched-on blocks are listed. Clients draw each kind with their own design and copy; unknown kinds are skipped.
 * `sectionKey` names the `sections` row that fills a product block (null when the client loads it itself).
 */
export const HomeLayoutBlock = z.object({
  key: z.string(),
  kind: z.string(),
  sectionKey: z.string().nullable(),
  /** Collections only: the collection's own title (other blocks use the app's translated heading). */
  title: z.string().nullable(),
  /** new_arrivals: items the team pinned to the front, and items to leave out of later pages. */
  pinned: z.array(ProductCard).default([]),
  hiddenIds: z.array(Uuid).default([]),
});
export type HomeLayoutBlock = z.infer<typeof HomeLayoutBlock>;

/** The approved home page (phase 1), used when a client gets no layout (older API) — keep in step with the API default. */
export const DEFAULT_HOME_LAYOUT_KINDS = [
  "categories",
  "hero",
  "banners",
  "recommended",
  "made_in_lamka",
  "shops_near",
  "recently_viewed",
  "buy_again",
  "new_arrivals",
  "customer_support",
] as const;

export const catalogContract = {
  home: oc.input(
    WithPoint.extend({
      /** A signed homepage-draft preview token from the admin panel (shows the unpublished layout). */
      preview: z.string().max(400).optional(),
    }).strict(),
  ).output(
    z.object({
      /** The blocks to draw, in order. Empty → draw DEFAULT_HOME_LAYOUT_KINDS. */
      layout: z.array(HomeLayoutBlock).default([]),
      /** Only when a preview token was sent: "ok" = this is the draft, "expired" = bad or old link (published shown). */
      preview: z.enum(["ok", "expired"]).optional(),
      /** The active home banners in the admin's order (phase1plan.md Home: banner set). Empty hides the set. */
      banners: z.array(HomeBanner).max(HOME_BANNERS_MAX).default([]),
      /** @deprecated Older app builds read one banner. Always `banners[0] ?? null`; read `banners` instead. */
      banner: HomeBanner.nullable(),
      /** What we can honestly promise this address right now. */
      promise: z.object({
        etaText: z.string(),
        etaShort: z.string(),
        deliveringNow: z.boolean(),
        shopsOpen: z.number().int(),
        shopsTotal: z.number().int(),
        products: z.number().int(),
      }),
      /** Live platform offers (real coupons, never invented urgency). */
      offers: z.array(z.object({ code: z.string(), title: z.string(), detail: z.string() })),
      categories: z.array(CategoryNode),
      shopsNear: z.array(StoreCard),
      /** Top-rated approved shops (verified, good ratings). Empty hides the row. */
      trustedSellers: z.array(StoreCard).default([]),
      sections: z.array(
        z.object({
          key: z.string(),
          title: z.string(),
          href: z.string(),
          products: z.array(ProductCard),
        }),
      ),
    }),
  ),
  categories: oc.input(z.object({}).strict()).output(z.array(CategoryNode)),
  category: oc
    .input(
      WithPoint.extend({
        path: z.array(z.string().max(60)).min(1).max(4),
        filters: Filters.optional(),
        sort: SortOption.default("relevance"),
        cursor: z.string().max(64).optional(),
        limit: z.number().int().min(1).max(48).default(24),
      }).strict(),
    )
    .output(
      z.object({
        category: z.object({ name: z.string(), path: z.string(), href: z.string() }),
        breadcrumbs: z.array(Breadcrumb),
        children: z.array(CategoryNode),
        facets: Facets,
        page: Page(ProductCard),
      }),
    ),
  search: oc
    .input(
      WithPoint.extend({
        /** Empty query browses everything (used by "see all" links). */
        q: z.string().trim().max(80).default(""),
        filters: Filters.optional(),
        sort: SortOption.default("relevance"),
        cursor: z.string().max(64).optional(),
        limit: z.number().int().min(1).max(48).default(24),
      }).strict(),
    )
    .output(
      z.object({ facets: Facets, page: Page(ProductCard), didYouMean: z.string().nullable() }),
    ),
  suggest: oc.input(z.object({ q: z.string().trim().min(1).max(80) }).strict()).output(
    z.object({
      products: z.array(z.object({ title: z.string(), slug: z.string() })),
      categories: z.array(z.object({ name: z.string(), href: z.string() })),
      stores: z.array(z.object({ name: z.string(), slug: z.string() })),
    }),
  ),
  product: oc.input(WithPoint.extend({ slug: z.string().max(120) }).strict()).output(ProductDetail),
  store: oc
    .input(
      WithPoint.extend({
        slug: z.string().max(120),
        cursor: z.string().max(64).optional(),
      }).strict(),
    )
    .output(
      z.object({
        store: StoreCard.extend({
          story: z.string().nullable(),
          address: z.string(),
          phone: z.string(),
          sellerLegalName: z.string(),
          gstin: z.string().nullable(),
          hours: z.record(z.string(), z.tuple([z.string(), z.string()]).nullable()).nullable(),
        }),
        page: Page(ProductCard),
        /** The whole shop grouped by category, for the menu-style shop page. */
        sections: z.array(
          z.object({ name: z.string(), slug: z.string(), items: z.array(ProductCard) }),
        ),
      }),
    ),
  stores: oc.input(WithPoint).output(z.array(StoreCard)),
  /** Brands with live products, for filters and the seller's brand picker. */
  brands: oc
    .input(z.object({ q: z.string().trim().max(80).default("") }).strict())
    .output(z.array(BrandItem)),
  /** Side-by-side data for up to 4 products (the /compare page). Unknown or hidden ids are skipped. */
  compare: oc
    .input(WithPoint.extend({ ids: z.array(Uuid).min(1).max(4) }).strict())
    .output(z.object({ items: z.array(CompareItem), sameCategory: z.boolean() })),
};

export const locationContract = {
  localities: oc.input(z.object({}).strict()).output(
    z.array(
      z.object({
        id: Uuid,
        name: z.string(),
        pincode: z.string(),
        point: LngLat,
        serviceable: z.boolean(),
      }),
    ),
  ),
  resolvePincode: oc.input(z.object({ pincode: z.string().regex(/^[1-9]\d{5}$/) }).strict()).output(
    z
      .object({
        pincode: z.string(),
        locality: z.string(),
        district: z.string(),
        state: z.string(),
        point: LngLat,
        serviceable: z.boolean(),
      })
      .nullable(),
  ),
};
