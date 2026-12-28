import { oc } from "@orpc/contract";
import { z } from "zod";
import { Uuid } from "./common";
import { MarketingHistoryEntry, PickedProduct } from "./admin-marketing";

/**
 * Website management (phase2plan.md 4.10): home banners, the homepage manager, collections, policy pages with
 * versions, and help articles. Spread into adminContract (admin.ts). Every procedure needs `marketing.manage`;
 * every change is audited.
 */

const When = z.iso.datetime({ offset: true });
const Reason = z.string().trim().min(3).max(500);
const Search = z.string().trim().max(80).optional();
/** Links inside the site ("/c/local") or to a secure page elsewhere. */
const Href = z
  .string()
  .trim()
  .max(300)
  .refine((v) => /^\/(?![/\\])[^\s]*$/.test(v) || /^https:\/\/[^\s]+$/.test(v), "Use a link that starts with / or https://");
const Slug = z
  .string()
  .trim()
  .min(2)
  .max(60)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lower-case letters, digits and single dashes");
const Pincode = z.string().regex(/^[1-9]\d{5}$/, "A pincode is 6 digits");

// Banners -------------------------------------------------------------------------------------------------------

/** Banner photos: at least this size, about 3 : 1, and under the size budget (checked when uploading). */
export const BANNER_IMAGE = { minWidth: 1200, minHeight: 400, ratio: 3, maxBytes: 3 * 1024 * 1024 } as const;
export const BANNER_STATES = ["live", "scheduled", "ended", "archived"] as const;
export type BannerState = (typeof BANNER_STATES)[number];

export const BannerInput = z
  .object({
    title: z.string().trim().min(3).max(70),
    subtitle: z.string().trim().max(140).nullable(),
    href: Href,
    /** From POST /upload/image?kind=banner. A banner without a photo shows as a text banner. */
    imageKey: z
      .string()
      .regex(/^u\/[0-9a-f-]{36}$/)
      .nullable(),
    /** Describes the photo for people who can't see it. Required. */
    alt: z.string().trim().min(5).max(160),
    isSponsored: z.boolean(),
    /** Empty: everyone. Otherwise only customers delivering to these pincodes or localities see it. */
    pincodes: z.array(Pincode).max(50),
    localities: z.array(z.string().trim().min(2).max(80)).max(50),
    activeFrom: When,
    activeTo: When.nullable(),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (b.activeTo && new Date(b.activeTo) <= new Date(b.activeFrom))
      ctx.addIssue({ code: "custom", path: ["activeTo"], message: "The end must be after the start" });
  });
export type BannerInput = z.infer<typeof BannerInput>;

export const AdminBannerRow = z.object({
  id: Uuid,
  title: z.string(),
  subtitle: z.string().nullable(),
  href: z.string(),
  imageKey: z.string().nullable(),
  alt: z.string(),
  isSponsored: z.boolean(),
  /** A live advert uses this banner: it always shows "Sponsored". */
  hasLiveAd: z.boolean(),
  pincodes: z.array(z.string()),
  localities: z.array(z.string()),
  activeFrom: z.string(),
  activeTo: z.string().nullable(),
  sort: z.number().int(),
  state: z.enum(BANNER_STATES),
  archivedAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type AdminBannerRow = z.infer<typeof AdminBannerRow>;

// Homepage ------------------------------------------------------------------------------------------------------

/**
 * Homepage blocks. The first ten are the client's list; hero, made_in_lamka, shops_near and buy_again are parts of
 * the approved home page that can be moved or switched off too. `collection` sections show one collection.
 */
export const HOME_BLOCK_KINDS = [
  "hero",
  "banners",
  "categories",
  "featured_products",
  "best_selling",
  "new_arrivals",
  "special_offers",
  "recommended",
  "trusted_sellers",
  "recently_viewed",
  "customer_support",
  "made_in_lamka",
  "shops_near",
  "buy_again",
  "collection",
] as const;
export type HomeBlockKind = (typeof HOME_BLOCK_KINDS)[number];
/** Sections whose products fill themselves; the team can pin items to the front or hide items. */
export const HOME_AUTO_KINDS = ["best_selling", "new_arrivals", "recommended", "special_offers"] as const;

export const HomeSectionDraft = z
  .object({
    key: z.string().min(2).max(80),
    enabled: z.boolean(),
    /** Products picked by hand (featured) or pinned to the front (automatic sections). */
    pinnedProductIds: z.array(Uuid).max(24),
    hiddenProductIds: z.array(Uuid).max(100),
    /** Trusted sellers: chosen shops, in order. */
    sellerIds: z.array(Uuid).max(12),
    /** How many items the row shows (4–24). */
    limit: z.number().int().min(4).max(24),
  })
  .strict();
export type HomeSectionDraft = z.infer<typeof HomeSectionDraft>;

export const AdminHomeSection = z.object({
  id: Uuid,
  key: z.string(),
  kind: z.enum(HOME_BLOCK_KINDS),
  /** Internal name (the site shows its own translated heading). */
  title: z.string(),
  enabled: z.boolean(),
  position: z.number().int(),
  limit: z.number().int(),
  pinned: z.array(PickedProduct),
  hidden: z.array(PickedProduct),
  sellers: z.array(z.object({ id: Uuid, name: z.string(), locality: z.string() })),
  /** For collection sections. */
  collection: z.object({ id: Uuid, title: z.string(), slug: z.string() }).nullable(),
});
export type AdminHomeSection = z.infer<typeof AdminHomeSection>;

export const AdminHomepage = z.object({
  /** What the site shows now, in order. */
  published: z.array(AdminHomeSection),
  /** Unpublished changes, in order; null when there are none. */
  draft: z.array(AdminHomeSection).nullable(),
  draftUpdatedAt: z.string().nullable(),
  draftUpdatedBy: z.string().nullable(),
  publishedAt: z.string().nullable(),
  history: z.array(MarketingHistoryEntry),
});
export type AdminHomepage = z.infer<typeof AdminHomepage>;

// Collections ---------------------------------------------------------------------------------------------------

export const CollectionInput = z
  .object({
    title: z.string().trim().min(3).max(60),
    slug: Slug,
    description: z.string().trim().max(200).nullable(),
    productIds: z.array(Uuid).min(1).max(60),
    isActive: z.boolean(),
    startsAt: When.nullable(),
    endsAt: When.nullable(),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (c.startsAt && c.endsAt && new Date(c.endsAt) <= new Date(c.startsAt))
      ctx.addIssue({ code: "custom", path: ["endsAt"], message: "The end must be after the start" });
  });
export type CollectionInput = z.infer<typeof CollectionInput>;

export const AdminCollectionRow = z.object({
  id: Uuid,
  title: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  isActive: z.boolean(),
  startsAt: z.string().nullable(),
  endsAt: z.string().nullable(),
  archivedAt: z.string().nullable(),
  productCount: z.number().int(),
  preview: z.array(PickedProduct),
  /** It has a homepage section (and whether that section is switched on). */
  onHomepage: z.enum(["no", "on", "off"]),
  updatedAt: z.string(),
});
export type AdminCollectionRow = z.infer<typeof AdminCollectionRow>;

export const AdminCollectionDetail = AdminCollectionRow.extend({
  products: z.array(PickedProduct),
  history: z.array(MarketingHistoryEntry),
});
export type AdminCollectionDetail = z.infer<typeof AdminCollectionDetail>;

// Pages & policies ----------------------------------------------------------------------------------------------

export const AdminPageRow = z.object({
  id: Uuid,
  slug: z.string(),
  title: z.string(),
  version: z.number().int(),
  publishedAt: z.string().nullable(),
  /** False while the page is still the developers' draft (Terms until the client's text is published). */
  inForce: z.boolean(),
  hasDraft: z.boolean(),
  draftUpdatedAt: z.string().nullable(),
  versions: z.number().int(),
  href: z.string(),
});
export type AdminPageRow = z.infer<typeof AdminPageRow>;

export const AdminPageVersion = z.object({
  version: z.number().int(),
  title: z.string(),
  changeNote: z.string().nullable(),
  requiresReaccept: z.boolean(),
  publishedBy: z.string().nullable(),
  publishedAt: z.string(),
});

export const AdminPageDetail = AdminPageRow.extend({
  bodyMd: z.string(),
  draftTitle: z.string().nullable(),
  draftBodyMd: z.string().nullable(),
  draftUpdatedBy: z.string().nullable(),
  /** Pages people accept (terms, privacy, seller and rider terms) can ask everyone to accept again. */
  acceptable: z.boolean(),
  /**
   * Whether the person looking may publish it: pages people accept (Terms, Privacy, seller and rider terms) need the
   * owner (settings.manage), since a new version can make everyone accept again. Drafts can still be edited.
   */
  mayPublish: z.boolean().default(true),
  versionList: z.array(AdminPageVersion),
  history: z.array(MarketingHistoryEntry),
});
export type AdminPageDetail = z.infer<typeof AdminPageDetail>;

const Markdown = z.string().max(100_000);

// Help articles -------------------------------------------------------------------------------------------------

export const HELP_AUDIENCES = ["customer", "seller"] as const;
export type HelpAudience = (typeof HELP_AUDIENCES)[number];
export const HELP_STATES = ["published", "draft", "archived"] as const;

export const HelpArticleInput = z
  .object({
    audience: z.enum(HELP_AUDIENCES),
    slug: Slug,
    title: z.string().trim().min(5).max(120),
    category: z.string().trim().min(2).max(40),
    bodyMd: z.string().trim().min(20).max(20_000),
    isPublished: z.boolean(),
  })
  .strict();
export type HelpArticleInput = z.infer<typeof HelpArticleInput>;

export const AdminHelpArticle = z.object({
  id: Uuid,
  audience: z.enum(HELP_AUDIENCES),
  slug: z.string(),
  title: z.string(),
  category: z.string(),
  bodyMd: z.string(),
  sort: z.number().int(),
  isPublished: z.boolean(),
  publishedAt: z.string().nullable(),
  archivedAt: z.string().nullable(),
  updatedAt: z.string(),
  href: z.string().nullable(),
});
export type AdminHelpArticle = z.infer<typeof AdminHelpArticle>;

const Counts = <T extends readonly [string, ...string[]]>(keys: T) => z.record(z.enum(keys), z.number().int());

// Contract ------------------------------------------------------------------------------------------------------

export const adminWebsiteContract = {
  banners: oc
    .input(z.object({ state: z.enum(BANNER_STATES).optional() }).strict())
    .output(z.object({ items: z.array(AdminBannerRow), counts: Counts(BANNER_STATES) })),
  bannerSave: oc.input(z.object({ id: Uuid.optional(), banner: BannerInput }).strict()).output(AdminBannerRow),
  bannerArchive: oc.input(z.object({ id: Uuid, archived: z.boolean() }).strict()).output(AdminBannerRow),
  /** The order banners show in (ids of live and scheduled banners, first to last). */
  bannerReorder: oc.input(z.object({ ids: z.array(Uuid).min(1).max(50) }).strict()).output(z.object({ ok: z.literal(true) })),

  homepage: oc.input(z.object({}).strict()).output(AdminHomepage),
  /** Saves the whole draft layout (order = array order). Nothing changes on the site until it is published. */
  homepageSaveDraft: oc
    .input(z.object({ sections: z.array(HomeSectionDraft).min(1).max(40) }).strict())
    .output(AdminHomepage),
  homepageDiscardDraft: oc.input(z.object({}).strict()).output(AdminHomepage),
  homepagePublish: oc.input(z.object({ note: z.string().trim().max(300).optional() }).strict()).output(AdminHomepage),
  /** Puts back the approved default order and switches (as a draft, to preview and publish). */
  homepageResetDraft: oc.input(z.object({}).strict()).output(AdminHomepage),
  /** A short-lived signed link that shows the draft on the real site (phone and desktop preview). */
  homepagePreviewLink: oc.input(z.object({}).strict()).output(z.object({ token: z.string(), expiresAt: z.string() })),

  collections: oc
    .input(z.object({ archived: z.boolean().default(false), q: Search }).strict())
    .output(z.array(AdminCollectionRow)),
  collection: oc.input(z.object({ id: Uuid }).strict()).output(AdminCollectionDetail),
  collectionSave: oc
    .input(z.object({ id: Uuid.optional(), collection: CollectionInput }).strict())
    .output(AdminCollectionRow),
  collectionArchive: oc.input(z.object({ id: Uuid, archived: z.boolean() }).strict()).output(AdminCollectionRow),
  /** Adds the collection to the homepage draft as its own section (or takes it off). */
  collectionHomepage: oc.input(z.object({ id: Uuid, show: z.boolean() }).strict()).output(AdminHomepage),

  pages: oc.input(z.object({}).strict()).output(z.array(AdminPageRow)),
  page: oc.input(z.object({ id: Uuid }).strict()).output(AdminPageDetail),
  pageVersion: oc
    .input(z.object({ id: Uuid, version: z.number().int().min(1) }).strict())
    .output(AdminPageVersion.extend({ bodyMd: z.string() })),
  pageSaveDraft: oc
    .input(z.object({ id: Uuid, title: z.string().trim().min(2).max(120), bodyMd: Markdown.min(20) }).strict())
    .output(AdminPageDetail),
  pageDiscardDraft: oc.input(z.object({ id: Uuid }).strict()).output(AdminPageDetail),
  /** Publishes the draft as the next version; every version is kept. `expectedVersion` stops two people publishing over each other. */
  pagePublish: oc
    .input(
      z
        .object({ id: Uuid, expectedVersion: z.number().int().min(1), changeNote: Reason, requiresReaccept: z.boolean() })
        .strict(),
    )
    .output(AdminPageDetail),

  helpArticles: oc
    .input(z.object({ audience: z.enum(HELP_AUDIENCES).optional(), state: z.enum(HELP_STATES).optional(), q: Search }).strict())
    .output(
      z.object({ items: z.array(AdminHelpArticle), counts: Counts(HELP_STATES), categories: z.array(z.string()) }),
    ),
  helpArticleSave: oc
    .input(z.object({ id: Uuid.optional(), article: HelpArticleInput }).strict())
    .output(AdminHelpArticle),
  helpArticleArchive: oc.input(z.object({ id: Uuid, archived: z.boolean() }).strict()).output(AdminHelpArticle),
  /** Order inside one audience (ids first to last). */
  helpArticleReorder: oc
    .input(z.object({ audience: z.enum(HELP_AUDIENCES), ids: z.array(Uuid).min(1).max(200) }).strict())
    .output(z.object({ ok: z.literal(true) })),
};
