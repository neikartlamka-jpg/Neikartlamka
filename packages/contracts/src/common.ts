import { z } from "zod";

export const Uuid = z.uuid();
export const Paise = z.number().int().nonnegative();
export const Slug = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9-]+$/);

export const LngLat = z.object({
  lng: z.number().min(-180).max(180),
  lat: z.number().min(-90).max(90),
});

/**
 * Where the customer is: a map point, plus the pincode and locality when known, so shops that deliver
 * to chosen pincodes or localities (not a radius) are judged by the address.
 */
export const CustomerPoint = LngLat.extend({
  pincode: z
    .string()
    .regex(/^[1-9]\d{5}$/)
    .optional(),
  locality: z.string().trim().min(1).max(80).optional(),
});

/** Optional delivery point for every catalogue read: what the customer sees depends on where they are. */
export const WithPoint = z.object({ point: CustomerPoint.optional() }).strict();

/** A stored photo. `blurhash` (product photos uploaded since 25 Dec) is a tiny placeholder drawn while it loads. */
export const Image = z.object({
  key: z.string(),
  alt: z.string(),
  blurhash: z.string().max(100).nullable().optional(),
});
export type Image = z.infer<typeof Image>;
export const ImageRef = Image.nullable();

/** A live, admin-approved seller offer (phase1plan.md 8.2 Promotions). The price beside it is already the offer price. */
export const OfferInfo = z.object({
  title: z.string(),
  /** The shop's normal price before the offer. */
  unitPriceBeforePaise: Paise,
  /** The offer's real end date (no countdowns, no invented deadlines). */
  endsAt: z.string(),
});
export type OfferInfo = z.infer<typeof OfferInfo>;

export const ProductCard = z.object({
  id: Uuid,
  slug: z.string(),
  title: z.string(),
  image: ImageRef,
  /** What it costs now, after any seller offer. */
  pricePaise: Paise,
  mrpPaise: Paise,
  discountPercent: z.number().int(),
  offer: OfferInfo.nullable().default(null),
  ratingAvg: z.number(),
  ratingCount: z.number().int(),
  store: z.object({
    name: z.string(),
    slug: z.string(),
    locality: z.string(),
    isPlatformOwned: z.boolean(),
  }),
  /** True only for a paid advert (it then carries adId). Never from the old products.is_sponsored flag. */
  isSponsored: z.boolean(),
  /** A paid placement (admin Marketing → Advertisements): views and clicks are counted against it. Always shown with "Sponsored". */
  adId: Uuid.optional(),
  inStock: z.boolean(),
  variantCount: z.number().int(),
  defaultVariantId: Uuid,
  distanceM: z.number().nullable(),
  isSecondHand: z.boolean(),
  /** Category ltree path, so "Compare" can keep to one category. */
  categoryPath: z.string().optional(),
});
export type ProductCard = z.infer<typeof ProductCard>;

export const StoreCard = z.object({
  id: Uuid,
  slug: z.string(),
  name: z.string(),
  ownerName: z.string(),
  tagline: z.string().nullable(),
  locality: z.string(),
  sinceYear: z.number().int().nullable(),
  ratingAvg: z.number(),
  ratingCount: z.number().int(),
  distanceM: z.number().nullable(),
  /** The fee checkout will charge from this shop at the customer's point: the admin's rule, else the shop's own fee (9.7). */
  deliveryFeePaise: Paise,
  freeDeliveryAbovePaise: Paise.nullable(),
  prepMinutes: z.number().int(),
  isOpen: z.boolean(),
  coverImage: ImageRef,
  /** The shop's square logo, if it has uploaded one. */
  logoImage: ImageRef.default(null),
  /** Up to three best-selling product photos, so a shop card shows what it sells. */
  previews: z.array(z.object({ key: z.string(), alt: z.string() })).max(3),
  productCount: z.number().int(),
  /** Shared estimate from @toumun/domain: "30–40 min" or "Tomorrow, 8–9 am". */
  etaShort: z.string(),
  /** The platform's own store (client's "Own store"), run by staff. Shown as "Sold by NEIKart". */
  isPlatformOwned: z.boolean(),
  whatsappPhone: z.string().nullable(),
  /** A paid "Featured shop" placement: the card shows "Sponsored". */
  isSponsored: z.boolean().optional(),
  adId: Uuid.optional(),
});
export type StoreCard = z.infer<typeof StoreCard>;

export const CategoryNode = z.object({
  id: Uuid,
  slug: z.string(),
  name: z.string(),
  path: z.string(),
  href: z.string(),
  image: ImageRef,
  get children() {
    return z.array(CategoryNode);
  },
});
export type CategoryNode = {
  id: string;
  slug: string;
  name: string;
  path: string;
  href: string;
  image: z.infer<typeof ImageRef>;
  children: CategoryNode[];
};

export const Page = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable(), total: z.number().int() });

export const SortOption = z.enum([
  "relevance",
  "nearest",
  "price_asc",
  "price_desc",
  "rating",
  "newest",
  "popular",
]);
export type SortOption = z.infer<typeof SortOption>;
