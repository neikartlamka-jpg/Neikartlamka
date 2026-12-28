import { randomInt } from "node:crypto";
import type { AdminHomeSection, AdminHomepage, HomeSectionDraft } from "@toumun/contracts";
import { db } from "../../src/db";
import { buildQueuedExports } from "../../src/lib/exports";
import { newCustomer, ok, q, shop } from "../helpers";
import type { Ctx, Group } from "./framework";

/**
 * Core (reveal, notes, approvals, exports), Marketing (coupons, seller offers, special offers, adverts) and Website
 * (banners, homepage, collections, policy pages, help articles). Everything is made fresh and kept off the live site:
 * coupons, offers, adverts and banners start in the future and are finished or archived by the steps; the homepage,
 * the help-article order and shop 106's notifications are put back in teardown.
 */

const DAY = 86_400_000;
const ahead = (ms: number) => new Date(Date.now() + ms).toISOString();
const tag = () => String(randomInt(100_000, 999_999));
const draftOf = (s: AdminHomeSection): HomeSectionDraft => ({
  key: s.key,
  enabled: s.enabled,
  pinnedProductIds: s.pinned.map((p) => p.id),
  hiddenProductIds: s.hidden.map((p) => p.id),
  sellerIds: s.sellers.map((x) => x.id),
  limit: s.limit,
});

export const group: Group = {
  name: "core-marketing",

  async setup(c: Ctx) {
    const fx = c.fx;
    fx.startedAt = (await q<{ now: Date }>(`select now()`))[0]!.now;
    fx.tag = tag();
    fx.customer = await newCustomer();
    const grocer = await shop(101);
    fx.productId = grocer.variants[0]!.productId;
    // Shop 106 asks for a seller offer that the steps approve and then end (it starts in 10 days, so no price changes).
    const s106 = await shop(106);
    fx.s106 = s106;
    const promo = await ok<{ id: string }>(
      "promotions.create",
      { title: `Audit offer ${fx.tag}`, kind: "percent", value: 1_000, productIds: [s106.variants[0]!.productId], startsAt: ahead(10 * DAY), endsAt: ahead(12 * DAY) },
      s106.token,
    );
    fx.promotionId = promo.id;
    // A two-person request from the second admin (a commission rate for shop 106) for the owner to decide.
    const proposed = await ok<{ ruleId: string; approvalId: string }>(
      "admin.commission.propose",
      { rule: { scope: "seller", sellerId: s106.sellerId, percentBps: 900, validFrom: ahead(30 * DAY), note: "Audit coverage" }, reason: "Audit coverage request" },
      c.admin2.token,
    );
    fx.approvalId = proposed.approvalId;
    fx.ruleId = proposed.ruleId;
    // The homepage as published now, put back in teardown.
    fx.published = (await ok<AdminHomepage>("admin.homepage", {}, c.owner.token)).published.map(draftOf);
    // A policy page of our own (sorted last, nobody accepts it), so the real ones stay as they are.
    const [page] = await q<{ id: string }>(
      `insert into cms_pages (slug, title, body_md, published_at) values ($1, 'Audit coverage page', 'A page made by the audit coverage test.', now()) returning id`,
      [`zz-audit-coverage-${fx.tag}`],
    );
    fx.pageId = page!.id;
    fx.helpSorts = await q<{ id: string; sort: number }>(`select id, sort from help_articles where audience = 'customer'`);
  },

  steps: [
    // Core --------------------------------------------------------------------------------------------------------
    { path: "admin.reveal", input: (c) => ({ entityType: "customer", entityId: c.fx.customer.userId, field: "phone" }) },
    { path: "admin.notes.add", input: (c) => ({ entityType: "customer", entityId: c.fx.customer.userId, body: "Called the customer about the audit test" }) },
    { path: "admin.approvals.decide", input: (c) => ({ id: c.fx.approvalId, decision: "reject", note: "Not needed: audit coverage test" }) },
    {
      path: "admin.exports.create",
      input: () => ({ kind: "audit_log", format: "csv", params: { action: "pii.reveal" } }),
      after: async (out: { id: string }, c) => {
        c.fx.exportId = out.id;
        await buildQueuedExports(db, 20);
      },
    },
    { path: "admin.exports.download", input: (c) => ({ id: c.fx.exportId }) },

    // Marketing: coupons ------------------------------------------------------------------------------------------
    {
      path: "admin.couponSave",
      input: (c) => ({
        coupon: {
          code: `AUD${c.fx.tag}`,
          title: "Audit coverage coupon",
          type: "flat",
          value: 1_000,
          maxDiscountPaise: null,
          minOrderPaise: 0,
          fundedBy: "platform",
          scope: "all",
          categoryPath: null,
          storeId: null,
          limitTotal: null,
          limitPerUser: 1,
          limitPerPhone: null,
          limitPerDevice: null,
          validFrom: ahead(30 * DAY),
          validTo: null,
        },
      }),
      after: (out: { id: string }, c) => (c.fx.couponId = out.id),
    },
    { path: "admin.couponSetActive", input: (c) => ({ id: c.fx.couponId, active: false, reason: "Audit coverage pause" }) },
    { path: "admin.couponArchive", input: (c) => ({ id: c.fx.couponId, archived: true }) },

    // Marketing: a shop's own offer --------------------------------------------------------------------------------
    { path: "admin.promotionDecision", input: (c) => ({ id: c.fx.promotionId, decision: "approve" }) },
    { path: "admin.promotionEnd", input: (c) => ({ id: c.fx.promotionId, reason: "Audit coverage: ended early" }) },

    // Marketing: NEIKart special offers ---------------------------------------------------------------------------
    {
      path: "admin.offerSave",
      input: (c) => ({
        offer: {
          title: `Audit special offer ${c.fx.tag}`,
          kind: "percent",
          value: 1_000,
          maxDiscountPaise: null,
          target: "products",
          productIds: [c.fx.productId],
          categoryId: null,
          startsAt: ahead(10 * DAY),
          endsAt: ahead(12 * DAY),
        },
      }),
      after: (out: { id: string }, c) => (c.fx.offerId = out.id),
    },
    { path: "admin.offerSetStatus", input: (c) => ({ id: c.fx.offerId, action: "end", reason: "Audit coverage" }) },
    { path: "admin.offerArchive", input: (c) => ({ id: c.fx.offerId, archived: true }) },

    // Marketing: paid adverts -------------------------------------------------------------------------------------
    {
      path: "admin.adSave",
      input: (c) => ({
        ad: {
          kind: "featured_product",
          title: `Audit advert ${c.fx.tag}`,
          bannerId: null,
          productId: c.fx.productId,
          sellerId: null,
          brandId: null,
          startsAt: ahead(10 * DAY),
          endsAt: ahead(12 * DAY),
          pricePaise: 100_000,
          notes: null,
        },
      }),
      after: (out: { id: string }, c) => (c.fx.adId = out.id),
    },
    { path: "admin.adSetStatus", input: (c) => ({ id: c.fx.adId, action: "cancel", reason: "Audit coverage" }) },

    // Website: banners --------------------------------------------------------------------------------------------
    {
      path: "admin.bannerSave",
      input: (c) => ({
        banner: {
          title: `Audit banner ${c.fx.tag}`,
          subtitle: null,
          href: "/c/local",
          imageKey: null,
          alt: "Audit coverage banner",
          isSponsored: false,
          pincodes: [],
          localities: [],
          activeFrom: ahead(10 * DAY),
          activeTo: null,
        },
      }),
      after: (out: { id: string }, c) => (c.fx.bannerId = out.id),
    },
    // Only our banner moves (to the top); the others keep their places, and it is archived next.
    { path: "admin.bannerReorder", input: (c) => ({ ids: [c.fx.bannerId] }) },
    { path: "admin.bannerArchive", input: (c) => ({ id: c.fx.bannerId, archived: true }) },

    // Website: collections and the homepage -----------------------------------------------------------------------
    {
      path: "admin.collectionSave",
      input: (c) => ({
        collection: {
          title: `Audit collection ${c.fx.tag}`,
          slug: `audit-collection-${c.fx.tag}`,
          description: null,
          productIds: [c.fx.productId],
          isActive: true,
          startsAt: null,
          endsAt: null,
        },
      }),
      after: (out: { id: string }, c) => (c.fx.collectionId = out.id),
    },
    { path: "admin.collectionHomepage", input: (c) => ({ id: c.fx.collectionId, show: true }) },
    { path: "admin.homepageSaveDraft", input: (c) => ({ sections: c.fx.published }) },
    { path: "admin.homepageDiscardDraft", input: () => ({}) },
    { path: "admin.homepageResetDraft", input: () => ({}) },
    { path: "admin.homepagePublish", input: () => ({ note: "Audit coverage" }) },
    { path: "admin.collectionArchive", input: (c) => ({ id: c.fx.collectionId, archived: true }) },

    // Website: policy pages ---------------------------------------------------------------------------------------
    { path: "admin.pageSaveDraft", label: "draft to discard", input: (c) => ({ id: c.fx.pageId, title: "Audit coverage page", bodyMd: "A draft the next step throws away." }) },
    { path: "admin.pageDiscardDraft", input: (c) => ({ id: c.fx.pageId }) },
    { path: "admin.pageSaveDraft", label: "draft to publish", input: (c) => ({ id: c.fx.pageId, title: "Audit coverage page", bodyMd: "The second version of the audit coverage page." }) },
    {
      path: "admin.pagePublish",
      input: async (c) => {
        const [p] = await q<{ version: number }>(`select version from cms_pages where id = $1`, [c.fx.pageId]);
        return { id: c.fx.pageId, expectedVersion: p!.version, changeNote: "Audit coverage", requiresReaccept: false };
      },
    },

    // Website: help articles --------------------------------------------------------------------------------------
    {
      path: "admin.helpArticleSave",
      input: (c) => ({
        article: {
          audience: "customer",
          slug: `audit-article-${c.fx.tag}`,
          title: "Audit coverage article",
          category: "Orders",
          bodyMd: "An unpublished article made by the audit coverage test.",
          isPublished: false,
        },
      }),
      after: (out: { id: string }, c) => (c.fx.articleId = out.id),
    },
    { path: "admin.helpArticleReorder", input: (c) => ({ audience: "customer", ids: [c.fx.articleId] }) },
    { path: "admin.helpArticleArchive", input: (c) => ({ id: c.fx.articleId, archived: true }) },
  ],

  async teardown(c: Ctx) {
    const fx = c.fx;
    // The homepage exactly as it was published before this group (without our collection's section).
    if (fx.collectionId) await q(`delete from home_sections where key = $1`, [`collection:${fx.collectionId}`]);
    if (fx.published) {
      await ok("admin.homepageSaveDraft", { sections: fx.published }, c.owner.token);
      await ok("admin.homepagePublish", { note: "Audit coverage clean-up" }, c.owner.token);
    }
    // Help articles back in their old order.
    for (const h of (fx.helpSorts ?? []) as { id: string; sort: number }[]) await q(`update help_articles set sort = $1 where id = $2`, [h.sort, h.id]);
    // Shop 106: no trace of the offer or of the messages about it.
    if (fx.promotionId) await q(`delete from promotions where id = $1`, [fx.promotionId]);
    if (fx.s106)
      await q(
        `delete from notifications where created_at >= $1 and user_id = (select owner_user_id from sellers where id = $2) and title in ('Offer approved', 'Offer ended')`,
        [fx.startedAt, fx.s106.sellerId],
      );
    if (fx.ruleId) await q(`update commission_rules set status = 'retired' where id = $1 and status <> 'retired'`, [fx.ruleId]);
  },

  needsFlow: {},
};
