import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { expect } from "vitest";
import { app } from "../../src/app";
import { localityId, newCustomer, newPhone, ok, q } from "../helpers";
import type { Ctx, Group } from "./framework";

/** Sellers and catalogue admin (phase2plan.md 4.2, 4.3): every change on a fresh shop, category, brand or product. */

async function upload(token: string): Promise<string> {
  const img = await sharp({ create: { width: 500, height: 500, channels: 3, background: "#5a7" } }).jpeg().toBuffer();
  const form = new FormData();
  form.set("file", new File([new Uint8Array(img)], "p.jpg", { type: "image/jpeg" }));
  const r = await app.request("/upload/image", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: form });
  expect(r.status, await r.clone().text()).toBe(200);
  return ((await r.json()) as { key: string }).key;
}

/** A seller waiting for review (no shop yet), owned by a fresh customer. */
async function applicant(name: string): Promise<string> {
  const c = await newCustomer();
  const [s] = await q<{ id: string }>(
    `insert into sellers (owner_user_id, legal_name, display_name, business_type, status) values ($1, $2, $2, 'individual', 'kyc_pending') returning id`,
    [c.userId, name],
  );
  return s!.id;
}

/** A product waiting for review in the audit shop, like a seller's new listing. */
async function pendingProduct(c: Ctx, title: string): Promise<string> {
  const [p] = await q<{ id: string }>(
    `insert into products (store_id, category_id, title, slug, status) values ($1, $2, $3, $4, 'pending_review') returning id`,
    [c.fx.storeId, c.fx.categoryId, title, `audit-${randomUUID().slice(0, 8)}`],
  );
  return p!.id;
}

const tag = randomUUID().slice(0, 6);

export const group: Group = {
  name: "sellers-catalog",
  async setup(c) {
    const [cat] = await q<{ id: string }>(
      `select c.id from categories c where c.is_active
         and not exists (select 1 from categories a where a.path @> c.path and (a.is_second_hand or a.requires_legal_metrology)) order by c.depth desc, c.slug limit 1`,
    );
    const [grocery] = await q<{ id: string }>(`select id from categories where slug = 'grocery' and parent_id is null`);
    c.fx.categoryId = cat!.id;
    c.fx.groceryId = grocery!.id;
    c.fx.phone = newPhone();
    c.fx.shopName = `Audit Coverage Stores ${tag}`;
    c.fx.applicantA = await applicant(`Audit Applicant A ${tag}`);
    c.fx.applicantB = await applicant(`Audit Applicant B ${tag}`);
    const [f] = await q<{ value: { productIds: string[] } | null }>(`select value from settings where key = 'home_featured'`);
    c.fx.featuredBefore = f?.value?.productIds ?? null;
  },
  steps: [
    // Sellers ------------------------------------------------------------------------------------------------------
    {
      path: "admin.sellerAdmin.register",
      input: async (c) => ({
        ownerPhone: c.fx.phone,
        ownerName: "Audit Owner",
        business: { legalName: "Audit Owner", displayName: c.fx.shopName, businessType: "individual", pan: "ABCPA1234K", panHolderName: "Audit Owner" },
        shop: { name: c.fx.shopName, ownerName: "Audit Owner", phone: c.fx.phone, contactEmail: "audit-shop@example.com", line1: "Shop 3, Tedim Road", localityId: await localityId(), deliveryRadiusM: 3000, prepMinutes: 20 },
        payout: { method: "upi", holderName: "Audit Owner", upiId: "auditowner@upi" },
      }),
      async after(out: { sellerId: string }, c) {
        c.fx.sellerId = out.sellerId;
        // Approval needs the shopkeeper's own sign-in and papers (covered in admin-sellers-catalog.test.ts); here the shop is made live directly.
        const [s] = await q<{ id: string }>(`select id from stores where seller_id = $1`, [out.sellerId]);
        c.fx.storeId = s!.id;
        await q(`update sellers set status = 'active', approved_at = now() where id = $1`, [out.sellerId]);
      },
    },
    { path: "admin.sellerAction", input: (c) => ({ id: c.fx.applicantA, action: "request_changes", note: "Upload a clearer PAN photo." }) },
    { path: "admin.sellerAdmin.decide", input: (c) => ({ id: c.fx.applicantB, decision: "reject", reasons: ["pan_unclear"] }) },
    { path: "admin.sellerAdmin.viewAsSeller", input: (c) => ({ id: c.fx.sellerId }) },
    { path: "admin.sellerAdmin.suspend", input: (c) => ({ id: c.fx.sellerId, reason: "Audit coverage check", confirmName: c.fx.shopName }) },
    { path: "admin.sellerAdmin.reactivate", input: (c) => ({ id: c.fx.sellerId, note: "Checked" }) },

    // Category tree and attributes ---------------------------------------------------------------------------------
    {
      path: "admin.catalog.saveCategory",
      input: (c) => ({
        parentId: c.fx.groceryId,
        name: `Audit pickles ${tag}`,
        slug: `audit-cat-${tag}`,
        imageKey: null,
        defaultHsn: null,
        defaultGstRateBps: 500,
        returnWindowDays: 7,
        requiresLegalMetrology: false,
        isSecondHand: false,
        isActive: true,
      }),
      after: (out: { id: string }, c) => (c.fx.newCategoryId = out.id),
    },
    { path: "admin.catalog.moveCategory", input: (c) => ({ id: c.fx.newCategoryId, parentId: c.fx.groceryId, index: 0 }) },
    {
      path: "admin.catalog.saveAttribute",
      input: () => ({ code: `audit_${tag.replace(/-/g, "")}`, name: "Audit spice level", type: "enum", unit: null, isVariantAxis: false, isFilterable: true, options: ["Mild", "Hot"] }),
      after: (out: { id: string }, c) => (c.fx.attributeId = out.id),
    },
    { path: "admin.catalog.setCategoryAttributes", input: (c) => ({ categoryId: c.fx.newCategoryId, items: [{ attributeId: c.fx.attributeId, required: false }] }) },
    { path: "admin.catalog.removeAttribute", input: (c) => ({ id: c.fx.attributeId }) },
    { path: "admin.catalog.deleteCategory", input: (c) => ({ id: c.fx.newCategoryId }) },

    // Brands -------------------------------------------------------------------------------------------------------
    {
      path: "admin.catalog.createBrand",
      label: "the brand",
      input: () => ({ name: `Audit Spice ${tag}`, logoKey: null }),
      after: (out: { id: string }, c) => (c.fx.brandId = out.id),
    },
    {
      path: "admin.catalog.createBrand",
      label: "a duplicate to merge",
      input: () => ({ name: `Audit Spyce ${tag}`, logoKey: null }),
      after: (out: { id: string }, c) => (c.fx.twinId = out.id),
    },
    { path: "admin.catalog.setBrandLogo", input: async (c) => ({ id: c.fx.brandId, logoKey: await upload(c.owner.token) }) },
    { path: "catalogAdmin.renameBrand", input: (c) => ({ id: c.fx.brandId, name: `Audit Spice House ${tag}` }) },
    { path: "catalogAdmin.mergeBrands", input: (c) => ({ fromId: c.fx.twinId, intoId: c.fx.brandId }) },

    // Prohibited keywords ------------------------------------------------------------------------------------------
    {
      path: "admin.catalog.saveProhibited",
      input: () => ({ keyword: `auditword${tag.replace(/-/g, "")}`, scope: "all", reason: "Audit coverage check" }),
      after: (out: { id: string }, c) => (c.fx.prohibitedId = out.id),
    },
    { path: "admin.catalog.removeProhibited", input: (c) => ({ id: c.fx.prohibitedId }) },

    // Products -----------------------------------------------------------------------------------------------------
    {
      path: "admin.catalog.saveProduct",
      input: async (c) => ({
        storeId: c.fx.storeId,
        title: `Audit bamboo tray ${tag}`,
        categoryId: c.fx.categoryId,
        imageKeys: [await upload(c.owner.token)],
        variants: [{ pricePaise: 50_000, mrpPaise: 60_000, onHand: 3 }],
        note: "Shop asked by phone",
      }),
      after: (out: { id: string }, c) => (c.fx.liveProductId = out.id),
    },
    { path: "admin.catalog.hide", input: (c) => ({ id: c.fx.liveProductId, reason: "Audit coverage check" }) },
    { path: "admin.catalog.restore", input: (c) => ({ id: c.fx.liveProductId }) },
    { path: "admin.productDecision", input: async (c) => ({ id: await pendingProduct(c, `Audit queue item A ${tag}`), decision: "approve" }) },
    { path: "admin.catalog.decide", input: async (c) => ({ id: await pendingProduct(c, `Audit queue item B ${tag}`), decision: "reject", reason: "Photos are blurry." }) },
    {
      path: "admin.catalog.bulkDecide",
      input: async (c) => ({ ids: [await pendingProduct(c, `Audit queue item C ${tag}`), await pendingProduct(c, `Audit queue item D ${tag}`)], decision: "reject", reason: "Photos are blurry." }),
      // The decisions run one by one after the answer; wait until the job is done.
      async settle(out: { jobId: string }, c) {
        for (let i = 0; i < 100; i++) {
          const st = await ok<{ state: string; skipped: unknown[] }>("admin.catalog.bulkStatus", { jobId: out.jobId }, c.owner.token);
          if (st.state === "done") {
            expect(st.skipped).toEqual([]);
            return;
          }
          await new Promise((r) => setTimeout(r, 50));
        }
        throw new Error("bulk decision did not finish");
      },
    },
    { path: "catalogAdmin.setFeatured", label: "set", input: (c) => ({ productIds: [c.fx.liveProductId] }) },
    // Put the homepage's featured list back for later files (this is a change too, so it is audited).
    { path: "catalogAdmin.setFeatured", label: "put back", input: (c) => ({ productIds: c.fx.featuredBefore ?? [] }) },
  ],
  async teardown(c) {
    if (c.fx.featuredBefore === null) await q(`delete from settings where key = 'home_featured'`);
    // The audit shop stays out of customers' sight for the files that run after this one.
    if (c.fx.storeId) await q(`update products set status = 'archived' where store_id = $1 and status <> 'archived'`, [c.fx.storeId]);
  },
  needsFlow: {},
};
